// Entrepreneur (Biznis) accounts: people in Haiti (or anywhere) who buy and sell USDT for a living.
// Opening one is free. The first month is free. After the first month, once they have made a deal,
// they pay BUSINESS_MONTH_USDT (2; agents 3) for each 30 days. Until it is paid they keep using Resevwa Goud and the
// general market, but they do not see new Resevwa Goud offers first and cannot post Vann / Achte ads.
import { q } from '../db.js';
import { config } from '../config.js';
import { bad } from '../errors.js';

// The month price: both kinds of agent pay AGENT_MONTH_USDT (3). An Entrepreneur who is neither pays BUSINESS_MONTH_USDT (2).
export const monthFee = (u) => (agentKind(u) ? config.agentMonth : config.businessMonth);

export const isEntrepreneur = (u) => !!(u && (u.book === 'ENTREPRENEUR' || u.business_status === 'APPROVED'));

// Two kinds of Entrepreneur can post Vann / Achte ads. Nobody else can.
//   HAITI    = National Agent: a MonCash / NatCash agent. The gourde provider: buys USDT low, sells it higher to the public.
//   OVERSEAS = International Agent: an Entrepreneur outside Haiti. The USDT provider. Keeps OVERSEAS_AGENT_MIN_USDT in the account.
const inHaiti = (country) => /^(haiti|ha[iï]ti|ayiti)$/i.test(String(country || '').trim());
export function agentKind(u) {
  if (!isEntrepreneur(u)) return null;
  // Every agent is approved by hand, so nothing is unlocked before that.
  if (u.agent_status === 'APPROVED') {
    if (u.is_agent && u.agent_code) return 'HAITI';
    if (u.addr_country && !inHaiti(u.addr_country)) return 'OVERSEAS';
  }
  return u.role === 'ADMIN' ? 'HAITI' : null; // the owner can always test
}
export async function holdings(userId, c = null) {
  const run = c ? (s, a) => c.query(s, a) : q;
  return Number((await run('SELECT COALESCE(SUM(available + locked), 0)::text AS n FROM wallet_balances WHERE user_id=$1', [userId])).rows[0].n);
}
// May this person post a Vann / Achte ad? Says why not in plain words.
export async function requireAgent(user, c = null) {
  const kind = agentKind(user);
  if (!kind) {
    if (user.agent_status === 'PENDING') throw bad('Your agent application is with the team. We tell you as soon as it is decided.', 'AGENT_PENDING');
    if (user.agent_status === 'REJECTED') throw bad('Your agent application was not approved: ' + (user.agent_note || 'ask the team why') + '. You can fix it and apply again in Profile.', 'AGENT_REJECTED');
    throw bad('Buy and sell ads are for approved agents. Apply in Profile, Entrepreneur: National Agents send their MonCash or NatCash agent document, International Agents apply from outside Haiti.', 'AGENTS_ONLY');
  }
  if (kind === 'OVERSEAS' && user.role !== 'ADMIN') {
    const have = await holdings(user.id, c);
    if (have < config.overseasAgentMin) throw bad(`An International Agent keeps at least ${config.overseasAgentMin} USDT in the account. You have ${have.toFixed(2)}. Deposit the rest, then post your ad.`, 'OVERSEAS_MIN');
  }
  return kind;
}
// An International Agent whose account went under the minimum: the ads are paused until it is back.
export async function pauseUnderMin() {
  const rows = (await q(`SELECT DISTINCT u.id FROM users u JOIN ads a ON a.user_id=u.id AND a.status='ACTIVE' AND NOT a.sender AND NOT a.personal
      WHERE (u.book='ENTREPRENEUR' OR u.business_status='APPROVED') AND u.role='USER' AND NOT (u.is_agent AND u.agent_code IS NOT NULL)
        AND u.addr_country IS NOT NULL AND u.addr_country !~* '^(haiti|ha[iï]ti|ayiti)$'
        AND (SELECT COALESCE(SUM(available + locked), 0) FROM wallet_balances w WHERE w.user_id=u.id) < $1 LIMIT 50`, [config.overseasAgentMin])).rows;
  if (!rows.length) return 0;
  const { add } = await import('./notes.js');
  const { tx } = await import('../db.js');
  for (const r of rows) {
    await tx(async (c) => {
      await c.query(`UPDATE ads SET status='PAUSED' WHERE user_id=$1 AND status='ACTIVE' AND NOT sender AND NOT personal`, [r.id]);
      await add(c, r.id, 'ADS_PAUSED', `Your ads are paused: your account is under ${config.overseasAgentMin} USDT. Deposit more and turn them back on.`, 'ads');
    });
  }
  return rows.length;
}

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
  return { is: true, active: !owes || grace, owes, grace, due, free_until: freeUntil, paid_until: paidUntil, deals, fee: monthFee(user), auto: true, agent_kind: agentKind(user), agent_status: user.agent_status || null, agent_note: user.agent_note || null, overseas_min: config.overseasAgentMin };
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
