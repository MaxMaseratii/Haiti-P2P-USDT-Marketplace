// Online / Offline and reservations.
// A seller can be offline for a time. Their ads stay visible, nobody can order, but people can RESERVE an amount.
// When the seller is back online, each person who reserved gets a notification and can start the order.
// A reservation is a soft hold: it only reduces what other people can take from the ad. It never moves money.
import { tx, q } from '../db.js';
import { config } from '../config.js';
import { bad, conflict, forbidden, notFound } from '../errors.js';
import { checkUserCanTrade } from './limits.js';
import * as notes from './notes.js';

// SQL: is this user offline right now, and until when.
export const OFFLINE_SQL = (u) => `(${u}.away_until IS NOT NULL AND ${u}.away_until > now() AND COALESCE(${u}.away_from, now()) <= now())`;
export const AWAY_COLS = (u) => `${OFFLINE_SQL(u)} AS owner_offline, CASE WHEN ${OFFLINE_SQL(u)} THEN ${u}.away_until END AS owner_back_at`;
export const isOffline = (u) => !!(u.away_until && new Date(u.away_until) > new Date() && (!u.away_from || new Date(u.away_from) <= new Date()));

const MAX_DAYS = 14;
const when = (v, name) => { const d = new Date(v); if (isNaN(d)) throw bad(`${name} is not a date and time.`); return d; };

// Seller: go offline from a time to a time (from can be empty = now), or come back online now.
export async function setAway(user, { online, from, until }) {
  if (online) {
    await q('UPDATE users SET away_from=NULL, away_until=NULL WHERE id=$1', [user.id]);
    const n = await notifyOnline(user.id);
    return { offline: false, notified: n };
  }
  const end = when(until, 'End time'), start = from ? when(from, 'Start time') : new Date();
  if (end <= new Date()) throw bad('The end time must be in the future.');
  if (end <= start) throw bad('The end time must be after the start time.');
  if (end - Date.now() > MAX_DAYS * 864e5) throw bad(`You can be offline at most ${MAX_DAYS} days at a time.`);
  await q('UPDATE users SET away_from=$2, away_until=$3 WHERE id=$1', [user.id, start.toISOString(), end.toISOString()]);
  return { offline: start <= new Date(), away_from: start.toISOString(), away_until: end.toISOString() };
}

// Tell the people who reserved that the seller is online. Runs when the seller presses Online and from the worker.
export async function notifyOnline(ownerId = null) {
  return tx(async (c) => {
    const r = await c.query(
      `SELECT r.id, r.user_id, r.amount, r.want_at, a.id AS ad_id, a.asset, COALESCE(NULLIF(u.display_name,''), u.full_name) AS owner_name
       FROM reservations r JOIN ads a ON a.id=r.ad_id JOIN users u ON u.id=a.user_id
       WHERE r.state='WAITING' AND r.expires_at > now() AND NOT ${OFFLINE_SQL('u')} AND ($1::uuid IS NULL OR u.id=$1) FOR UPDATE OF r SKIP LOCKED`, [ownerId]);
    for (const x of r.rows) {
      const hold = `now() + interval '${Number(config.reserveHoldHours)} hours'`;
      await c.query(`UPDATE reservations SET state='NOTIFIED', notified_at=now(), expires_at=GREATEST(${hold}, COALESCE(want_at + interval '2 hours', ${hold})) WHERE id=$1`, [x.id]);
      await notes.add(c, x.user_id, 'RESERVATION', `${x.owner_name} is online. Start your reserved order: ${Number(x.amount)} ${x.asset}`, 'ad/' + x.ad_id);
    }
    return r.rowCount;
  });
}

// Worker: old reservations end, closed ads release theirs, and people are told when the seller is back (also when the time ran out by itself).
export async function tick() {
  await q(`UPDATE reservations SET state='EXPIRED' WHERE state IN ('WAITING','NOTIFIED') AND expires_at <= now()`);
  await q(`UPDATE reservations SET state='EXPIRED' WHERE state IN ('WAITING','NOTIFIED') AND ad_id IN (SELECT id FROM ads WHERE status='CLOSED' OR remaining <= 0)`);
  return notifyOnline(null);
}

// How much of an ad other people have reserved (for the order check).
export async function reservedByOthers(c, adId, userId) {
  const r = await c.query(`SELECT COALESCE(SUM(amount),0)::text AS s FROM reservations WHERE ad_id=$1 AND user_id<>$2 AND state IN ('WAITING','NOTIFIED') AND expires_at > now()`, [adId, userId]);
  return Number(r.rows[0].s);
}
// When a person orders, their own reservation on that ad is used up.
export async function use(c, adId, userId, orderId) {
  await c.query(`UPDATE reservations SET state='USED', order_id=$3 WHERE ad_id=$1 AND user_id=$2 AND state IN ('WAITING','NOTIFIED')`, [adId, userId, orderId]);
}

// Buyer: reserve an amount of an ad whose owner is offline.
export async function reserve(user, adId, { amount, want_at }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(adId || ''))) throw notFound();
  if (!/^\d{1,10}(\.\d{1,6})?$/.test(String(amount)) || Number(amount) <= 0) throw bad('Amount must be a number above 0 (at most 6 decimals).');
  return tx(async (c) => {
    const ad = (await c.query('SELECT * FROM ads WHERE id=$1 FOR UPDATE', [adId])).rows[0];
    if (!ad || ad.status !== 'ACTIVE' || Number(ad.remaining) <= 0) throw conflict('This ad is not available.', 'AD_GONE');
    if (ad.user_id === user.id) throw bad('You cannot reserve your own ad.');
    const owner = (await c.query('SELECT * FROM users WHERE id=$1', [ad.user_id])).rows[0];
    if (owner.banned) throw conflict('This ad is not available.', 'AD_GONE');
    if (!isOffline(owner)) throw conflict('The seller is online now. You can order right away.', 'ONLINE');
    const amt = Number(amount), others = await reservedByOthers(c, ad.id, user.id), free = Number(ad.remaining) - others;
    if (amt > free + 1e-9) throw bad(`Only ${free} ${ad.asset} is free to reserve.`, 'TOO_BIG');
    const total = amt * Number(ad.price_htg), takesAll = Math.abs(amt - Number(ad.remaining)) < 1e-9;
    if (ad.allow_split === false) { if (!takesAll) throw bad(`This ad is sold all at once. Reserve all ${Number(ad.remaining)} ${ad.asset}.`, 'NO_SPLIT'); }
    else if ((total < Number(ad.min_order_htg) && !takesAll) || total > Number(ad.max_order_htg)) throw bad(`Reserve between ${ad.min_order_htg} and ${ad.max_order_htg} HTG.`, 'RANGE');
    await checkUserCanTrade(c, user, total, { asSeller: ad.side === 'BUY', amount });
    let want = null;
    if (want_at) { want = when(want_at, 'The time'); if (want <= new Date() || want - Date.now() > MAX_DAYS * 864e5) throw bad('Pick a time in the next 14 days.'); }
    const n = (await c.query(`SELECT COUNT(*)::int n FROM reservations WHERE user_id=$1 AND state IN ('WAITING','NOTIFIED') AND ad_id<>$2`, [user.id, ad.id])).rows[0].n;
    if (n >= 5) throw conflict('You already have 5 reservations. Cancel one first.', 'LIMIT');
    await c.query(`UPDATE reservations SET state='CANCELLED' WHERE ad_id=$1 AND user_id=$2 AND state IN ('WAITING','NOTIFIED')`, [ad.id, user.id]);
    const ends = new Date(Math.min(Date.now() + Number(config.reserveWaitHours) * 36e5, new Date(owner.away_until).getTime() + Number(config.reserveHoldHours) * 36e5 + 864e5));
    const r = await c.query(`INSERT INTO reservations (ad_id, user_id, amount, want_at, expires_at) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [ad.id, user.id, String(amount), want, ends.toISOString()]);
    await notes.add(c, ad.user_id, 'RESERVATION', `${Number(amount)} ${ad.asset} reserved on your ad. We tell them when you are online.`, 'ads');
    return { id: r.rows[0].id, amount: String(amount), back_at: owner.away_until };
  });
}

export async function cancel(user, id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) throw notFound();
  const r = await q(`UPDATE reservations SET state='CANCELLED' WHERE id=$1 AND user_id=$2 AND state IN ('WAITING','NOTIFIED') RETURNING id`, [id, user.id]);
  if (!r.rowCount) throw notFound();
  return { ok: true };
}

// My reservations (as the person who reserved).
export async function mine(user) {
  return (await q(
    `SELECT r.id, r.amount, r.want_at, r.state, r.expires_at, r.created_at, a.id AS ad_id, a.asset, a.price_htg, a.side, COALESCE(NULLIF(u.display_name,''), u.full_name) AS owner_name, ${AWAY_COLS('u')}
     FROM reservations r JOIN ads a ON a.id=r.ad_id JOIN users u ON u.id=a.user_id
     WHERE r.user_id=$1 AND r.state IN ('WAITING','NOTIFIED') AND r.expires_at > now() ORDER BY r.created_at DESC`, [user.id])).rows;
}
// Reservations on my ads (as the seller).
export async function onMyAds(user) {
  return (await q(
    `SELECT r.id, r.amount, r.want_at, r.state, r.created_at, a.id AS ad_id, a.asset, a.price_htg, COALESCE(NULLIF(u.display_name,''), split_part(u.full_name,' ',1)) AS who
     FROM reservations r JOIN ads a ON a.id=r.ad_id JOIN users u ON u.id=r.user_id
     WHERE a.user_id=$1 AND r.state IN ('WAITING','NOTIFIED') AND r.expires_at > now() ORDER BY r.created_at`, [user.id])).rows;
}
