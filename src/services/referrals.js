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

// What the person sees: link, how many joined, how many finished a first order, what they earned.
export async function mine(user) {
  const code = await codeFor(user.id);
  const joined = (await q('SELECT COUNT(*)::int n FROM users WHERE referred_by=$1', [user.id])).rows[0].n;
  const rows = (await q(`SELECT r.amount, r.asset, r.status, r.created_at, COALESCE(u.display_name, split_part(u.full_name,' ',1)) AS who
                         FROM referral_rewards r JOIN users u ON u.id=r.referred_id WHERE r.referrer_id=$1 ORDER BY r.created_at DESC LIMIT 50`, [user.id])).rows;
  const sum = (st) => (rows.filter((x) => !st || x.status === st).reduce((a, x) => a + Number(x.amount), 0)).toFixed(2);
  return { code, joined, first_orders: rows.length, reward: config.referralReward, min_order: config.referralMinOrder,
    earned_total: sum(), earned_unpaid: sum('EARNED'), paid_total: sum('PAID'), rewards: rows };
}

// Owner: rewards waiting to be paid, with where to send them.
export async function listForOwner(status = 'EARNED') {
  return (await q(`SELECT r.id, r.amount, r.asset, r.status, r.created_at, r.paid_at,
                          COALESCE(a.display_name, a.full_name) AS referrer, a.phone AS referrer_phone, a.payout_network, a.payout_addr, a.binance_uid, a.wallet_addr,
                          COALESCE(b.display_name, b.full_name) AS referred
                   FROM referral_rewards r JOIN users a ON a.id=r.referrer_id JOIN users b ON b.id=r.referred_id
                   WHERE r.status=$1 ORDER BY r.created_at LIMIT 200`, [status === 'PAID' ? 'PAID' : 'EARNED'])).rows;
}
export async function markPaid(admin, id) {
  const r = await q(`UPDATE referral_rewards SET status='PAID', paid_at=now(), paid_by=$2 WHERE id=$1 AND status='EARNED' RETURNING referrer_id, amount`, [id, admin.id]);
  if (!r.rowCount) throw notFound('Reward not found or already paid.');
  await notes.add(null, r.rows[0].referrer_id, 'REFERRAL', `We sent your invite reward: ${r.rows[0].amount} USDT.`, 'invite');
  return { ok: true };
}
