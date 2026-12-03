// Buyers who do not pay.
//  - On every order the buyer pays the network fee twice. One part pays this order's network cost,
//    the other part goes into the cover fund when the order finishes.
//  - When a buyer does not pay (time runs out, or they cancel after the USDT was locked), the seller gets
//    one network fee back from the cover fund, as fee credit (it pays their next platform fee).
//    The fund pays only what it holds: it never goes below zero.
//  - Too many unpaid orders in a short time pause buying for a while.
import { config, isMock } from '../config.js';
import * as evm from '../escrow-evm.js';
import * as notes from './notes.js';

const fix = (n) => (Math.round(Number(n) * 1e6) / 1e6).toFixed(6);

// What the buyer pays: the network fee, plus the same again for the cover fund.
export async function buyerFee() {
  let net = evm.isFixed(config.lockFee) ? Number(config.lockFee) : 0;
  if (!evm.isFixed(config.lockFee) && !isMock()) net = Number(await evm.liveNetworkFee('lock'));
  const cover = config.coverFee ? net : 0;
  return { net: fix(net), cover: fix(cover), total: fix(net + cover) };
}

export async function balance(c) {
  return Number((await c.query(`SELECT COALESCE(SUM(CASE kind WHEN 'IN' THEN amount ELSE -amount END), 0)::text AS b FROM cover_fund`)).rows[0].b);
}

// A finished order: its cover part goes into the fund (once).
export async function collect(c, o) {
  if (!(Number(o.cover_fee) > 0)) return;
  await c.query(`INSERT INTO cover_fund (order_id, kind, amount) VALUES ($1,'IN',$2) ON CONFLICT (order_id, kind) DO NOTHING`, [o.id, o.cover_fee]);
}

// The buyer did not pay: mark it, pay the seller from the fund, count the buyer's strikes.
export async function noShow(c, o, how) {
  await c.query('UPDATE orders SET no_pay_fault=true WHERE id=$1', [o.id]);
  // One payout at a time, so two at once cannot take the same money.
  await c.query("SELECT pg_advisory_xact_lock(hashtext('cover_fund'))");
  const pay = Number(o.cover_fee) > 0 ? Number(o.cover_fee) : 0;
  let paid = 0;
  if (pay > 0 && (await balance(c)) + 1e-9 >= pay) {
    const r = await c.query(`INSERT INTO cover_fund (order_id, kind, user_id, amount) VALUES ($1,'OUT',$2,$3) ON CONFLICT (order_id, kind) DO NOTHING`, [o.id, o.seller_id, fix(pay)]);
    if (r.rowCount) {
      paid = pay;
      await c.query('UPDATE users SET fee_credit = fee_credit + $2::numeric WHERE id=$1', [o.seller_id, fix(pay)]);
      await c.query('UPDATE orders SET cover_paid=$2 WHERE id=$1', [o.id, fix(pay)]);
    }
  }
  await notes.add(c, o.seller_id, 'NO_PAY', `The buyer did not pay for ${Number(o.amount)} ${o.asset}. Your ${o.asset} is back.`
    + (paid ? ` You got ${paid.toFixed(2)} USDT fee credit for the network cost. It pays your next fee.` : ''), 'order/' + o.id);

  const n = Number((await c.query(
    `SELECT count(*)::int AS n FROM orders WHERE buyer_id=$1 AND no_pay_fault AND created_at > now() - make_interval(hours => $2)`,
    [o.buyer_id, config.buyerStrikeHours])).rows[0].n);
  if (n >= config.buyerStrikeMax) {
    const until = (await c.query(`UPDATE users SET buyer_blocked_until = now() + make_interval(hours => $2) WHERE id=$1 RETURNING buyer_blocked_until`,
      [o.buyer_id, config.buyerBanHours])).rows[0].buyer_blocked_until;
    await notes.add(c, o.buyer_id, 'BUYER_PAUSED', `You did not pay ${n} orders in ${config.buyerStrikeHours} hours. You cannot buy until ${new Date(until).toISOString().slice(0, 16).replace('T', ' ')} (UTC).`, 'orders');
  } else {
    await notes.add(c, o.buyer_id, 'NO_PAY', `${how} This counts against you: ${n} of ${config.buyerStrikeMax}. At ${config.buyerStrikeMax} in ${config.buyerStrikeHours} hours, buying stops for ${config.buyerBanHours} hours.`, 'order/' + o.id);
  }
  return { paid, strikes: n };
}

// Is this person paused from buying? Returns the end time, or null.
export function pausedUntil(u) {
  return u && u.buyer_blocked_until && new Date(u.buyer_blocked_until) > new Date() ? new Date(u.buyer_blocked_until) : null;
}
