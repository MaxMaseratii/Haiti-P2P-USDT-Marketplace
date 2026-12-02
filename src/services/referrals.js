// Affiliate: invite link -> new person signs up -> their FIRST finished order -> the inviter earns REFERRAL_REWARD_USDT.
// Rewards are a ledger (referral_rewards). Nothing here moves escrow money: the owner pays the EARNED rewards from the fees wallet and marks them PAID.
import crypto from 'node:crypto';
import { q } from '../db.js';
import { config } from '../config.js';
import { bad, notFound } from '../errors.js';
import * as notes from './notes.js';

const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O/1/I/L: easy to read and type
const newCode = () => Array.from(crypto.randomBytes(7), (x) => ALPHA[x % ALPHA.length]).join('');
const clean = (s) => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);

// The person's own code. Made the first time it is needed.
export async function codeFor(userId) {
  const cur = (await q('SELECT ref_code FROM users WHERE id=$1', [userId])).rows[0]?.ref_code;
  if (cur) return cur;
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    const r = await q('UPDATE users SET ref_code=$2 WHERE id=$1 AND ref_code IS NULL AND NOT EXISTS (SELECT 1 FROM users WHERE ref_code=$2) RETURNING ref_code', [userId, code]);
    if (r.rowCount) return r.rows[0].ref_code;
    const again = (await q('SELECT ref_code FROM users WHERE id=$1', [userId])).rows[0]?.ref_code; if (again) return again;
  }
  throw bad('Could not make your link. Try again.');
}

// At signup: remember who invited this person. A wrong code is ignored (it must never block a signup).
export async function attach(c, newUserId, code) {
  const k = clean(code); if (!k) return;
  const r = await c.query('SELECT id FROM users WHERE ref_code=$1 AND id<>$2 AND id<>$3', [k, newUserId, config.platformUserId]);
  if (r.rowCount) await c.query('UPDATE users SET referred_by=$2 WHERE id=$1 AND referred_by IS NULL', [newUserId, r.rows[0].id]);
}

// Called inside the transaction that completes an order, for the buyer and for the seller.
// Pays only if: this person was invited, their ID check is approved, this is their first finished order, the order is big enough,
// and the other side of the order is not the inviter (no trading with yourself).
export async function rewardFirstOrder(c, order) {
  await c.query('SAVEPOINT referral');
  try {
    for (const [who, other] of [[order.buyer_id, order.seller_id], [order.seller_id, order.buyer_id]]) {
      const u = (await c.query('SELECT id, referred_by, tier FROM users WHERE id=$1', [who])).rows[0];
      if (!u || !u.referred_by || u.referred_by === other || u.tier < 1) continue;
      if (Number(order.amount) < Number(config.referralMinOrder)) continue;
      const before = await c.query(`SELECT 1 FROM orders WHERE state='COMPLETED' AND id<>$1 AND (buyer_id=$2 OR seller_id=$2) LIMIT 1`, [order.id, who]);
      if (before.rowCount) continue;
      // The reward goes straight into the inviter's account as fee credit (it pays their 0.5% fee; it cannot be withdrawn).
      const ins = await c.query(`INSERT INTO referral_rewards (referrer_id, referred_id, order_id, amount, asset, status) VALUES ($1,$2,$3,$4,$5,'CREDITED')
                                 ON CONFLICT (referred_id) DO NOTHING RETURNING id`, [u.referred_by, who, order.id, config.referralReward, order.asset || 'USDT']);
      if (ins.rowCount) {
        await c.query('UPDATE users SET fee_credit = fee_credit + $2::numeric WHERE id=$1', [u.referred_by, config.referralReward]);
        await notes.add(c, u.referred_by, 'REFERRAL', `Someone you invited finished their first order. You earned ${config.referralReward} USDT. It is in your account and pays your fee.`, 'invite');
      }
    }
    await c.query('RELEASE SAVEPOINT referral');
  } catch (e) {
    console.error('referral reward', order.id, e.message);
    await c.query('ROLLBACK TO SAVEPOINT referral');
  }
}

// Called when an order is created, for the seller: the credit pays (part of) the seller fee, so the order's fee
// is lower. Nothing moves on the chain except the lower fee itself. Returns how much credit was used.
export async function useCredit(c, sellerId, fee) {
  const f = Number(fee);
  if (!(f > 0)) return '0';
  const r = (await c.query('SELECT fee_credit::text AS c FROM users WHERE id=$1 FOR UPDATE', [sellerId])).rows[0];
  if (!r || !(Number(r.c) > 0)) return '0';
  const use = (await c.query('SELECT LEAST($1::numeric, $2::numeric)::text AS u', [r.c, fee])).rows[0].u;
  await c.query('UPDATE users SET fee_credit = fee_credit - $2::numeric, fee_credit_used = fee_credit_used + $2::numeric WHERE id=$1', [sellerId, use]);
  return use;
}
// The order was refunded or cancelled: the credit it used comes back.
export async function giveBackCredit(c, order) {
  if (!(Number(order.fee_credit_used) > 0)) return;
  await c.query('UPDATE users SET fee_credit = fee_credit + $2::numeric, fee_credit_used = GREATEST(0, fee_credit_used - $2::numeric) WHERE id=$1', [order.seller_id, order.fee_credit_used]);
}

// (old) Called inside the release transaction, for the seller. The seller pays the 0.5% fee; the fee credit pays it back, up to the credit they have.
// Returns how much was given back (0 if none). The caller moves the money (seller gets it, the platform keeps the rest of the fee).
export async function feeRebate(c, sellerId, fee) {
  const f = Number(fee);
  if (!(f > 0)) return '0';
  const r = (await c.query('SELECT fee_credit::text AS c FROM users WHERE id=$1 FOR UPDATE', [sellerId])).rows[0];
  if (!r || !(Number(r.c) > 0)) return '0';
  const use = (await c.query('SELECT LEAST($1::numeric, $2::numeric)::text AS u', [r.c, fee])).rows[0].u;
  await c.query('UPDATE users SET fee_credit = fee_credit - $2::numeric, fee_credit_used = fee_credit_used + $2::numeric WHERE id=$1', [sellerId, use]);
  return use;
}

// What the person sees: link, friends who joined (and how far each got), what they earned, and whether they can withdraw.
export async function mine(user) {
  const reward = config.referralReward, minOrder = config.referralMinOrder;
  const have = (await q('SELECT ref_code FROM users WHERE id=$1', [user.id])).rows[0]?.ref_code;
  if (!have) return { enrolled: false, reward, min_order: minOrder };
  const friends = (await q(`SELECT u.created_at, u.tier, COALESCE(NULLIF(u.display_name,''), split_part(u.full_name,' ',1)) AS who,
                                   r.amount, r.status, r.created_at AS rewarded_at
                            FROM users u LEFT JOIN referral_rewards r ON r.referred_id=u.id
                            WHERE u.referred_by=$1 ORDER BY u.created_at DESC LIMIT 200`, [user.id])).rows
    .map((f) => ({ who: f.who, joined_at: f.created_at, id_ok: f.tier >= 1, first_order: !!f.status, amount: f.amount, status: f.status }));
  const sum = (st) => friends.filter((x) => x.status && (!st || x.status === st)).reduce((a, x) => a + Number(x.amount), 0);
  const bal = (await q('SELECT fee_credit::text AS c, fee_credit_used::text AS u, ref_clicks FROM users WHERE id=$1', [user.id])).rows[0];
  return { enrolled: true, code: have, reward, min_order: minOrder, clicks: Number(bal.ref_clicks || 0),
    joined: friends.length, first_orders: friends.filter((x) => x.first_order).length,
    earned_total: sum().toFixed(2), credit: Number(bal.c).toFixed(2), credit_used: Number(bal.u).toFixed(2), friends };
}

// Joining the affiliate program = getting a personal code.
export async function join(user) { await codeFor(user.id); return mine(user); }

// Owner: people who pressed Withdraw. One row per person, with where to send the money.
export async function listForOwner() {
  return (await q(`SELECT a.id AS referrer_id, COALESCE(NULLIF(a.display_name,''), a.full_name) AS referrer, a.phone AS referrer_phone,
                          a.payout_network, a.payout_addr, a.binance_uid, a.wallet_addr, SUM(r.amount)::text AS amount, COUNT(*)::int AS rewards, MIN(r.requested_at) AS requested_at
                   FROM referral_rewards r JOIN users a ON a.id=r.referrer_id WHERE r.status='REQUESTED'
                   GROUP BY a.id ORDER BY MIN(r.requested_at) LIMIT 200`)).rows.map((x) => ({ ...x, amount: Number(x.amount).toFixed(2) }));
}
export async function markPaid(admin, referrerId) {
  const r = await q(`UPDATE referral_rewards SET status='PAID', paid_at=now(), paid_by=$2 WHERE referrer_id=$1 AND status='REQUESTED' RETURNING amount`, [referrerId, admin.id]);
  if (!r.rowCount) throw notFound('Nothing to pay for this person, or already paid.');
  const total = r.rows.reduce((a, x) => a + Number(x.amount), 0).toFixed(2);
  await notes.add(null, referrerId, 'REFERRAL', `We sent your affiliate money: ${total} USDT.`, 'invite');
  return { ok: true, amount: total };
}
