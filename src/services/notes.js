// Notifications: the bell in the app and the new-ad emails.
// - Personal notes (a buyer took your ad, the seller locked, the seller did not lock...) are rows in `notifications`.
// - New ads are not copied to every person: the bell counts the ads posted since the person last opened it.
// - New-ad emails go out from the worker, at most one email per person every ALERT_COOLDOWN_MIN minutes.
//   Every email has a one-click link to stop them. People can also switch them off in Profile.
import crypto from 'node:crypto';
import { q } from '../db.js';
import { config } from '../config.js';
import { sendEmail, sendSms, mailReady } from '../sms.js';

// Add a personal note. `c` is an open transaction or null.
export async function add(c, userId, kind, body, link = null) {
  const run = c ? c.query.bind(c) : q;
  await run('INSERT INTO notifications (user_id, kind, body, link) VALUES ($1,$2,$3,$4)', [userId, kind, body, link]);
}

// A note that matters right now (a buyer is waiting): also send it by SMS or email. Never fails the caller.
export async function urgent(userId, kind, body, link) {
  try { await add(null, userId, kind, body, link); } catch (e) { console.error('note', e.message); }
  try {
    const u = (await q('SELECT phone, email FROM users WHERE id=$1', [userId])).rows[0];
    if (u) await sendSms(u.phone, 'Ayiti P2P: ' + body + (link ? ' ' + config.siteUrl + '/#' + link : ''), u.email || undefined);
  } catch (e) { console.error('urgent note', e.message); }
}

const ADS_SINCE = `a.status='ACTIVE' AND a.remaining > 0 AND a.user_id <> $1 AND a.created_at > COALESCE($2, now() - interval '3 days')`;

export async function list(user) {
  const { state } = await import('./entrepreneur.js');
  const first = (await state(user)).active; // new Resevwa Goud offers: Entrepreneurs first
  const [notes, ads, count] = await Promise.all([
    q('SELECT id, kind, body, link, created_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30', [user.id]),
    q(`SELECT a.id, a.side, a.asset, a.price_htg, a.remaining, a.lock_mode, a.pay_types, a.created_at, COALESCE(u.display_name, u.full_name) AS owner_name
         FROM ads a JOIN users u ON u.id=a.user_id
        WHERE a.status='ACTIVE' AND a.remaining > 0 AND a.user_id <> $1 AND NOT u.banned AND (a.public_at <= now() OR $2) ORDER BY a.created_at DESC LIMIT 10`, [user.id, first]),
    unread(user),
  ]);
  return {
    notes: notes.rows,
    ads: ads.rows.map((a) => ({ ...a, owner_name: shortName(a.owner_name), is_new: !user.notes_seen_at || new Date(a.created_at) > new Date(user.notes_seen_at) })),
    unread: count,
    ad_alerts: user.ad_alerts !== false,
    email: !!user.email,
  };
}

export async function unread(user) {
  const seen = user.notes_seen_at || null;
  const r = (await q(
    `SELECT (SELECT COUNT(*) FROM notifications WHERE user_id=$1 AND created_at > COALESCE($2, '-infinity'::timestamptz))::int AS notes,
            (SELECT COUNT(*) FROM ads a JOIN users u ON u.id=a.user_id WHERE ${ADS_SINCE} AND NOT u.banned)::int AS ads`, [user.id, seen])).rows[0];
  return r.notes + r.ads;
}

export async function seen(user) {
  await q('UPDATE users SET notes_seen_at=now() WHERE id=$1', [user.id]);
  return { ok: true };
}

export async function setAlerts(user, on) {
  await q('UPDATE users SET ad_alerts=$2 WHERE id=$1', [user.id, !!on]);
  return { ok: true, ad_alerts: !!on };
}

// The one-click "stop these emails" link. The key is random per person (no login needed to stop emails).
export async function stopByKey(key) {
  if (!/^[0-9a-f]{32}$/.test(String(key || ''))) return false;
  return (await q('UPDATE users SET ad_alerts=false WHERE alert_key=$1', [key])).rowCount > 0;
}

function shortName(n) {
  const [first, ...rest] = String(n || '').trim().split(/\s+/);
  return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first;
}
const money = (v, d = 2) => Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const PAY = { MONCASH: 'MonCash', NATCASH: 'NatCash', BANK: 'Bank' };

function adLine(a) {
  const what = a.side === 'SELL' ? 'Vann / Sells' : 'Achte / Buys';
  const pays = (a.pay_types || []).map((p) => PAY[p] || p).join(', ');
  const lock = a.side === 'SELL' ? (a.lock_mode === 'MATCH' ? ' · kadnase lè w kòmande / locks when you order' : ' · deja kadnase / already locked') : '';
  return `• ${shortName(a.owner_name)}: ${what} ${money(a.remaining)} ${a.asset} @ ${money(a.price_htg)} HTG · ${pays}${lock}` + (a.id ? `\n  ${config.siteUrl}/a/${a.id}` : '');
}

// Worker job: email people the ads posted since their last email. Safe to run often.
export async function sendAdAlerts() {
  if (!mailReady()) return { alerts: 0 };
  const people = (await q(
    `SELECT u.id, u.email, u.alert_key, COALESCE(u.alerts_sent_at, u.created_at) AS since
       FROM users u
      WHERE u.ad_alerts AND u.email IS NOT NULL AND NOT u.banned AND u.closed_at IS NULL AND u.role = 'USER'
        AND (u.alerts_sent_at IS NULL OR u.alerts_sent_at < now() - make_interval(mins => $1))
        AND EXISTS (SELECT 1 FROM ads a JOIN users o ON o.id=a.user_id
                     WHERE a.status='ACTIVE' AND a.remaining > 0 AND a.user_id <> u.id AND NOT o.banned
                       AND a.public_at <= now() AND a.public_at > GREATEST(COALESCE(u.alerts_sent_at, u.created_at), now() - interval '1 day'))
      ORDER BY u.alerts_sent_at NULLS FIRST LIMIT $2`, [config.alertCooldownMin, config.alertEmailsPerTick])).rows;
  let sent = 0;
  for (const p of people) {
    const ads = (await q(
      `SELECT a.id, a.side, a.asset, a.price_htg, a.remaining, a.pay_types, a.lock_mode, COALESCE(o.display_name, o.full_name) AS owner_name
         FROM ads a JOIN users o ON o.id=a.user_id
        WHERE a.status='ACTIVE' AND a.remaining > 0 AND a.user_id <> $1 AND NOT o.banned AND a.public_at <= now() AND a.public_at > GREATEST($2::timestamptz, now() - interval '1 day')
        ORDER BY a.created_at DESC LIMIT 10`, [p.id, p.since])).rows;
    // Mark first: a failing email must not be sent again every round.
    let key = p.alert_key;
    if (!key) { key = crypto.randomBytes(16).toString('hex'); await q('UPDATE users SET alert_key=$2 WHERE id=$1 AND alert_key IS NULL', [p.id, key]); key = (await q('SELECT alert_key FROM users WHERE id=$1', [p.id])).rows[0].alert_key; }
    await q('UPDATE users SET alerts_sent_at=now() WHERE id=$1', [p.id]);
    if (!ads.length) continue;
    const site = config.siteUrl;
    const n = ads.length;
    const text = [
      `${n} nouvo anons sou Ayiti P2P · ${n} new ad${n > 1 ? 's' : ''} on Ayiti P2P · ${n} nouvelle${n > 1 ? 's' : ''} annonce${n > 1 ? 's' : ''}`,
      '',
      ...ads.map(adLine),
      '',
      `Gade yo / See them / Voir: ${site}/#market`,
      '',
      'Pa janm peye anvan USDT a kadnase nan app la. / Never pay before the USDT is locked in the app.',
      '',
      `Pa vle resevwa imèl sa yo ankò? / Stop these emails / Ne plus recevoir: ${site}/api/alerts/off?k=${key}`,
    ].join('\n');
    try { await sendEmail(p.email, `Ayiti P2P · ${n} nouvo anons / new ad${n > 1 ? 's' : ''}`, text); sent++; }
    catch (e) { console.error('ad alert email', e.message); }
  }
  return { alerts: sent };
}
