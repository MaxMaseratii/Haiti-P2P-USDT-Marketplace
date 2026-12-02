// Entrepreneur (Biznis) accounts: people in Haiti (or anywhere) who buy and sell USDT for a living.
// Opening one is free. The first month is free. After the first month, once they have made a deal,
// they pay BUSINESS_MONTH_USDT (2; agents 3) for each 30 days. Until it is paid they keep using Resevwa Goud and the
// general market, but they do not see new Resevwa Goud offers first and cannot post Vann / Achte ads.
import { q } from '../db.js';
import { config } from '../config.js';
import { bad } from '../errors.js';

// The month price: MonCash / NatCash agents pay AGENT_MONTH_USDT (3), other Entrepreneurs BUSINESS_MONTH_USDT (2).
export const monthFee = (u) => (u && u.is_agent ? config.agentMonth : config.businessMonth);

export const isEntrepreneur = (u) => !!(u && (u.book === 'ENTREPRENEUR' || u.business_status === 'APPROVED'));

export async function state(user, c = null) {
  if (!isEntrepreneur(user)) return { is: false, active: false };
  const run = c ? (s, a) => c.query(s, a) : q;
  const since = new Date(user.entrepreneur_at || user.business_at || user.created_at);
  const freeUntil = new Date(since.getTime() + 30 * 864e5);
  const deals = (await run(`SELECT COUNT(*)::int AS n FROM orders WHERE state='COMPLETED' AND (buyer_id=$1 OR seller_id=$1)`, [user.id])).rows[0].n;
  const paidUntil = user.business_paid_until ? new Date(user.business_paid_until) : null;
  const paid = !!(paidUntil && paidUntil > new Date());
  const owes = !paid && new Date() > freeUntil && deals > 0;
  // It is taken by itself from the next purchase. 7 days of grace so that purchase can happen.
  const due = new Date(Math.max(freeUntil.getTime(), paidUntil ? paidUntil.getTime() : 0));
  const grace = owes && Date.now() < due.getTime() + 7 * 864e5;
  return { is: true, active: !owes || grace, owes, grace, due, free_until: freeUntil, paid_until: paidUntil, deals, fee: monthFee(user), auto: true };
}

export async function requireActive(user, c = null) {
  const s = await state(user, c);
  if (!s.is) throw bad('Buy and sell ads are for Entrepreneur accounts. To get gourdes in Haiti, use Resevwa Goud.', 'ENTREPRENEUR_ONLY');
  if (s.owes && !s.grace) throw bad(`Your free month is over. Pay ${monthFee(user)} USDT for the next 30 days to keep posting ads (Profile, Entrepreneur).`, 'BIZ_FEE');
  return s;
}

// How long Entrepreneurs see a new Resevwa Goud offer before everyone: 30 minutes when 3 or more are around
// (seen in the last 2 hours and not offline), 10 minutes with 1 or 2, none when nobody is around.
export async function firstLookMinutes(c = null) {
  const run = c ? (s, a) => c.query(s, a) : q;
  const n = (await run(`SELECT COUNT(*)::int AS n FROM users u
     WHERE (u.book='ENTREPRENEUR' OR u.business_status='APPROVED') AND NOT u.banned AND u.closed_at IS NULL
       AND u.last_seen_at > now() - interval '2 hours'
       AND NOT (u.away_until IS NOT NULL AND u.away_until > now() AND (u.away_from IS NULL OR u.away_from <= now()))`)).rows[0].n;
  return { available: n, minutes: n >= 3 ? config.firstLookMin : n >= 1 ? config.firstLookShortMin : 0 };
}

// Tell the Entrepreneurs who are around: a new offer, and they see it first.
export async function announce(c, ad, minutes) {
  const rows = (await c.query(`SELECT id FROM users u WHERE (u.book='ENTREPRENEUR' OR u.business_status='APPROVED') AND NOT u.banned
       AND u.closed_at IS NULL AND u.id <> $1 AND u.last_seen_at > now() - interval '24 hours' LIMIT 200`, [ad.user_id])).rows;
  const { add } = await import('./notes.js');
  for (const r of rows) await add(c, r.id, 'FIRST_LOOK', `New offer: ${Number(ad.remaining).toFixed(2)} ${ad.asset} at ${Number(ad.price_htg)} HTG. You see it first for ${minutes} minutes.`, 'ad/' + ad.id);
}
