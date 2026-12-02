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
      const ins = await c.query(`INSERT INTO referral_rewards (referrer_id, referred_id, order_id, amount, asset) VALUES ($1,$2,$3,$4,$5)
                                 ON CONFLICT (referred_id) DO NOTHING RETURNING id`, [u.referred_by, who, order.id, config.referralReward, order.asset || 'USDT']);
      if (ins.rowCount) await notes.add(c, u.referred_by, 'REFERRAL', `Someone you invited finished their first order. You earned ${config.referralReward} USDT.`, 'invite');
    }
    await c.query('RELEASE SAVEPOINT referral');
  } catch (e) {
    console.error('referral reward', order.id, e.message);
    await c.query('ROLLBACK TO SAVEPOINT referral');
  }
}

// What the person sees: link, friends who joined (and how far each got), what they earned, and whether they can withdraw.
export async function mine(user) {
  const reward = config.referralReward, minW = config.referralMinWithdraw, minOrder = config.referralMinOrder;
  const have = (await q('SELECT ref_code FROM users WHERE id=$1', [user.id])).rows[0]?.ref_code;
  if (!have) return { enrolled: false, reward, min_withdraw: minW, min_order: minOrder };
  const friends = (await q(`SELECT u.created_at, u.tier, COALESCE(NULLIF(u.display_name,''), split_part(u.full_name,' ',1)) AS who,
                                   r.amount, r.status, r.created_at AS rewarded_at
                            FROM users u LEFT JOIN referral_rewards r ON r.referred_id=u.id
                            WHERE u.referred_by=$1 ORDER BY u.created_at DESC LIMIT 200`, [user.id])).rows
    .map((f) => ({ who: f.who, joined_at: f.created_at, id_ok: f.tier >= 1, first_order: !!f.status, amount: f.amount, status: f.status }));
  const sum = (st) => friends.filter((x) => x.status && (!st || x.status === st)).reduce((a, x) => a + Number(x.amount), 0);
  const available = sum('EARNED'), requested = sum('REQUESTED'), paid = sum('PAID');
  return { enrolled: true, code: have, reward, min_withdraw: minW, min_order: minOrder,
    joined: friends.length, first_orders: friends.filter((x) => x.first_order).length,
    earned_total: (available + requested + paid).toFixed(2), available: available.toFixed(2), requested: requested.toFixed(2), paid_total: paid.toFixed(2),
    can_withdraw: available >= Number(minW) - 1e-9, friends };
}

// Joining the affiliate program = getting a personal code.
export async function join(user) { await codeFor(user.id); return mine(user); }

// The inviter asks to be paid. All their EARNED rewards become REQUESTED (needs the minimum and a place to send it).
export async function withdraw(user) {
  const me = (await q('SELECT binance_uid, payout_addr FROM users WHERE id=$1', [user.id])).rows[0] || {};
  if (!me.binance_uid && !me.payout_addr) throw bad('Add your Binance UID or a wallet address in your profile first. We send the money there.');
  const r = await q(`WITH due AS (SELECT id FROM referral_rewards WHERE referrer_id=$1 AND status='EARNED' FOR UPDATE)
                     UPDATE referral_rewards SET status='REQUESTED', requested_at=now() WHERE id IN (SELECT id FROM due)
                     AND (SELECT COALESCE(SUM(amount),0) FROM referral_rewards WHERE referrer_id=$1 AND status='EARNED') >= $2 RETURNING amount`, [user.id, config.referralMinWithdraw]);
  if (!r.rowCount) throw bad(`You can withdraw from ${config.referralMinWithdraw} USDT.`);
  return { ok: true, amount: r.rows.reduce((a, x) => a + Number(x.amount), 0).toFixed(2) };
}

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
