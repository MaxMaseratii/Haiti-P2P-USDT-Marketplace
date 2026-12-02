// Owner insights: who uses Ayiti P2P, where they spend time, what they look for, and who to nudge.
// The app sends small page events (page shown, time on page, a few clicks). No personal data in them:
// a random visitor id, the page name, and for logged-in people their user id.
import { q } from '../db.js';
import { config } from '../config.js';
import { bad } from '../errors.js';

const KINDS = new Set(['view', 'time', 'act', 'land']);
const clean = (s, n = 60) => String(s || '').replace(/[^\w\-./:@ ]/g, '').slice(0, n);

export async function track(userId, body) {
  const list = Array.isArray(body?.e) ? body.e.slice(0, 25) : [];
  const anon = clean(body?.a, 40) || null;
  const rows = list.filter((e) => e && KINDS.has(e.k)).map((e) => {
    let data = null;
    if (e.d && typeof e.d === 'object') { data = {}; for (const [k, v] of Object.entries(e.d).slice(0, 8)) data[clean(k, 20)] = typeof v === 'number' ? v : clean(v, 120); }
    return [userId || null, anon, e.k, clean(e.p, 40) || null, Math.max(0, Math.min(1800000, Math.round(Number(e.ms) || 0))) || null, data ? JSON.stringify(data) : null];
  });
  for (const r of rows) await q('INSERT INTO track_events (user_id, anon, kind, page, ms, data) VALUES ($1,$2,$3,$4,$5,$6)', r);
  return { ok: true, n: rows.length };
}

// Server-side signal: an amount someone checked in the Resevwa Goud calculator.
export function calc(userId, usd) {
  const n = Number(usd); if (!(n > 0)) return;
  q('INSERT INTO track_events (user_id, kind, page, data) VALUES ($1,$2,$3,$4)', [userId || null, 'calc', 'send', JSON.stringify({ usd: n })]).catch(() => {});
}

const NOT_ME = `u.id <> '${config.platformUserId}' AND u.role = 'USER'`;
// Groups of people to nudge, with the reminder they get. Each is a SQL filter on users u.
export const GROUPS = {
  no_id: { title: 'Signed up, no ID check yet', hint: 'More than 1 day ago. They cannot exchange without it.',
    sql: `u.tier < 1 AND u.created_at < now() - interval '1 day'`,
    msg: { ht: 'Ou fèk louvri kont ou. Verifye ID ou (2 minit) pou w ka kòmanse echanj ou.', fr: 'Votre compte est ouvert. Vérifiez votre identité (2 minutes) pour commencer.', en: 'Your account is open. Check your ID (2 minutes) to start exchanging.' }, link: 'profile' },
  no_pay: { title: 'ID checked, no payment account', hint: 'They need MonCash, NatCash or a bank to get gourdes.',
    sql: `u.tier >= 1 AND NOT EXISTS (SELECT 1 FROM payment_methods p WHERE p.user_id=u.id AND p.active)`,
    msg: { ht: 'Ajoute kont MonCash, NatCash oswa labank ou pou w resevwa goud.', fr: 'Ajoutez votre compte MonCash, NatCash ou bancaire pour recevoir des gourdes.', en: 'Add your MonCash, NatCash or bank account to receive gourdes.' }, link: 'receive' },
  calc_no_post: { title: 'Checked the calculator, never posted', hint: 'They looked at an amount in Resevwa Goud in the last 14 days but have no ad.',
    sql: `EXISTS (SELECT 1 FROM track_events t WHERE t.user_id=u.id AND t.kind='calc' AND t.at > now() - interval '14 days') AND NOT EXISTS (SELECT 1 FROM ads a WHERE a.user_id=u.id)`,
    msg: { ht: 'Ou te kalkile konbyen fanmi w ap resevwa. Fini echanj lan: ou depanse $100, fanmi w resevwa $100.', fr: 'Vous avez calculé ce que votre famille recevrait. Terminez l\'échange : vous dépensez 100 $, elle reçoit 100 $.', en: 'You checked what your family would get. Finish the exchange: you spend $100, they get $100.' }, link: 'send' },
  ent_idle: { title: 'Entrepreneurs with USDT and no live ad', hint: 'At least 10 USDT available, nothing posted.',
    sql: `(u.book='ENTREPRENEUR' OR u.business_status='APPROVED') AND (SELECT COALESCE(SUM(w.available),0) FROM wallet_balances w WHERE w.user_id=u.id) >= 10
          AND NOT EXISTS (SELECT 1 FROM ads a WHERE a.user_id=u.id AND a.status='ACTIVE')`,
    msg: { ht: 'Ou gen USDT ki ap dòmi. Poste yon anons pou w touche sou echanj yo.', fr: 'Vos USDT dorment. Publiez une annonce pour gagner sur les échanges.', en: 'Your USDT is sleeping. Post an ad and earn on exchanges.' }, link: 'ads' },
  ent_no_ad: { title: 'Entrepreneurs who never posted', hint: 'Opened an Entrepreneur account, never posted an ad.',
    sql: `(u.book='ENTREPRENEUR' OR u.business_status='APPROVED') AND NOT EXISTS (SELECT 1 FROM ads a WHERE a.user_id=u.id)`,
    msg: { ht: 'Kont Antreprenè w la pare. Poste premye anons ou: premye mwa a gratis.', fr: 'Votre compte Entrepreneur est prêt. Publiez votre première annonce : le premier mois est gratuit.', en: 'Your Entrepreneur account is ready. Post your first ad: the first month is free.' }, link: 'ads' },
  no_order: { title: 'Ready, never exchanged', hint: 'ID checked and a payment account, no order yet.',
    sql: `u.tier >= 1 AND EXISTS (SELECT 1 FROM payment_methods p WHERE p.user_id=u.id AND p.active)
          AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.buyer_id=u.id OR o.seller_id=u.id)`,
    msg: { ht: 'Tout bagay pare. Fè premye echanj ou jodi a sou Ayiti P2P.', fr: 'Tout est prêt. Faites votre premier échange aujourd\'hui sur Ayiti P2P.', en: 'Everything is ready. Make your first exchange today on Ayiti P2P.' }, link: 'market' },
  asleep: { title: 'Gone quiet', hint: 'Not seen in 14 days.',
    sql: `u.last_seen_at < now() - interval '14 days'`,
    msg: { ht: 'Nou sonje w! Gade pri jodi a sou MarketPlace la.', fr: 'Vous nous manquez ! Regardez les prix du jour sur le MarketPlace.', en: 'We miss you! Check today\'s prices on the MarketPlace.' }, link: 'market' },
};
const RECENT_NUDGE = `NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id=u.id AND n.kind='NUDGE' AND n.created_at > now() - interval '3 days')`;

export async function nudge(admin, group, message) {
  const g = GROUPS[group]; if (!g) throw bad('Unknown group.');
  const custom = String(message || '').trim().slice(0, 300);
  const rows = (await q(`SELECT u.id, u.addr_country FROM users u WHERE ${NOT_ME} AND NOT u.banned AND u.closed_at IS NULL AND ${g.sql} AND ${RECENT_NUDGE} LIMIT 1000`)).rows;
  const { add } = await import('./notes.js');
  for (const r of rows) await add(null, r.id, 'NUDGE', custom || g.msg.ht, g.link);
  return { sent: rows.length };
}

const one = async (sql, a = []) => (await q(sql, a)).rows[0];
const all = async (sql, a = []) => (await q(sql, a)).rows;

export async function insights() {
  const U = `FROM users u WHERE ${NOT_ME}`;
  const [users, money, ads, survey, funnel] = await Promise.all([
    one(`SELECT COUNT(*)::int total,
        COUNT(*) FILTER (WHERE u.created_at >= current_date)::int d_today,
        COUNT(*) FILTER (WHERE u.created_at >= date_trunc('week', now()))::int d_week,
        COUNT(*) FILTER (WHERE u.created_at >= date_trunc('month', now()))::int d_month,
        COUNT(*) FILTER (WHERE u.created_at > now() - interval '7 days' AND u.created_at <= now())::int last7,
        COUNT(*) FILTER (WHERE u.created_at > now() - interval '14 days' AND u.created_at <= now() - interval '7 days')::int prev7,
        COUNT(*) FILTER (WHERE u.tier >= 1)::int verified,
        COUNT(*) FILTER (WHERE u.book='ENTREPRENEUR' OR u.business_status='APPROVED')::int entrepreneurs,
        COUNT(*) FILTER (WHERE u.is_agent)::int agents,
        COUNT(*) FILTER (WHERE u.book='DIASPORA')::int diaspora,
        COUNT(*) FILTER (WHERE u.last_seen_at > now() - interval '15 minutes')::int online,
        COUNT(*) FILTER (WHERE u.last_seen_at > now() - interval '1 day')::int active_1d,
        COUNT(*) FILTER (WHERE u.last_seen_at > now() - interval '7 days')::int active_7d,
        COUNT(*) FILTER (WHERE u.last_seen_at > now() - interval '30 days')::int active_30d,
        COUNT(*) FILTER (WHERE u.referred_by IS NOT NULL)::int referred ${U}`),
    one(`SELECT COUNT(*) FILTER (WHERE updated_at >= current_date)::int n_today, COALESCE(SUM(amount) FILTER (WHERE updated_at >= current_date),0)::float usd_today,
        COUNT(*) FILTER (WHERE updated_at > now() - interval '7 days')::int n_7d, COALESCE(SUM(amount) FILTER (WHERE updated_at > now() - interval '7 days'),0)::float usd_7d,
        COUNT(*) FILTER (WHERE updated_at > now() - interval '30 days')::int n_30d, COALESCE(SUM(amount) FILTER (WHERE updated_at > now() - interval '30 days'),0)::float usd_30d,
        COALESCE(SUM(total_htg) FILTER (WHERE updated_at > now() - interval '30 days'),0)::float htg_30d,
        COUNT(*)::int n_all, COALESCE(SUM(amount),0)::float usd_all, COALESCE(AVG(amount),0)::float avg_usd,
        COALESCE(SUM(fee_amount + lock_fee) FILTER (WHERE updated_at > now() - interval '30 days'),0)::float fees_30d
        FROM orders WHERE state='COMPLETED'`).catch(() => one(`SELECT 0 n_today`)),
    one(`SELECT COUNT(*) FILTER (WHERE status='ACTIVE' AND side='SELL')::int sell, COUNT(*) FILTER (WHERE status='ACTIVE' AND side='BUY')::int buy,
        COUNT(*) FILTER (WHERE status='ACTIVE' AND sender)::int sender, COALESCE(SUM(remaining) FILTER (WHERE status='ACTIVE' AND side='SELL'),0)::float sell_usdt,
        MIN(price_htg) FILTER (WHERE status='ACTIVE' AND side='SELL' AND remaining > 0)::float best_sell,
        MAX(price_htg) FILTER (WHERE status='ACTIVE' AND side='BUY' AND remaining > 0)::float best_buy,
        COUNT(*) FILTER (WHERE created_at > now() - interval '7 days')::int new_7d FROM ads`),
    one(`SELECT COUNT(*) FILTER (WHERE u.sent_before)::int yes, COUNT(*) FILTER (WHERE u.sent_before = false)::int no,
        ROUND(AVG(u.sent_fee_100) FILTER (WHERE u.sent_fee_100 IS NOT NULL), 2)::float avg_fee, COUNT(u.sent_fee_100)::int fee_n ${U}`),
    one(`SELECT COUNT(*)::int signed,
        COUNT(*) FILTER (WHERE u.survey_at IS NOT NULL OR u.addr_country IS NOT NULL)::int about,
        COUNT(*) FILTER (WHERE u.tier >= 1)::int id_ok,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM payment_methods p WHERE p.user_id=u.id AND p.active))::int pay,
        COUNT(*) FILTER (WHERE u.wallet_addr IS NOT NULL)::int wallet,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM ads a WHERE a.user_id=u.id) OR EXISTS (SELECT 1 FROM orders o WHERE o.buyer_id=u.id OR o.seller_id=u.id))::int started,
        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM orders o WHERE (o.buyer_id=u.id OR o.seller_id=u.id) AND o.state='COMPLETED'))::int done ${U}`),
  ]);
  const [signups, activity, countries, cities, companies, pages, calcs, sources, refTop, filters, hours] = await Promise.all([
    all(`SELECT to_char(d, 'MM-DD') AS day, (SELECT COUNT(*)::int FROM users u WHERE ${NOT_ME} AND u.created_at::date = d::date) n
         FROM generate_series(current_date - 29, current_date, interval '1 day') d ORDER BY d`),
    all(`SELECT to_char(d, 'MM-DD') AS day, (SELECT COUNT(DISTINCT COALESCE(t.user_id::text, t.anon))::int FROM track_events t WHERE t.at::date = d::date) n
         FROM generate_series(current_date - 29, current_date, interval '1 day') d ORDER BY d`),
    all(`SELECT COALESCE(NULLIF(trim(u.addr_country),''), '—') k, COUNT(*)::int n ${U} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`),
    all(`SELECT COALESCE(NULLIF(trim(u.addr_city),''), '—') || COALESCE(', ' || NULLIF(trim(u.addr_country),''), '') k, COUNT(*)::int n ${U} AND u.addr_city IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 10`),
    all(`SELECT u.sent_with k, COUNT(*)::int n, ROUND(AVG(u.sent_fee_100), 2)::float fee ${U} AND u.sent_with IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 8`),
    all(`SELECT page k, COUNT(*) FILTER (WHERE kind='view')::int views, COUNT(DISTINCT COALESCE(user_id::text, anon))::int people,
         ROUND(AVG(ms) FILTER (WHERE kind='time') / 1000.0)::int avg_s, ROUND(SUM(ms) FILTER (WHERE kind='time') / 60000.0)::int total_min
         FROM track_events WHERE at > now() - interval '30 days' AND kind IN ('view','time') AND page IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 14`),
    all(`SELECT CASE WHEN v < 50 THEN 'under $50' WHEN v < 100 THEN '$50–99' WHEN v < 200 THEN '$100–199' WHEN v < 500 THEN '$200–499' ELSE '$500+' END k, COUNT(*)::int n, MIN(v) lo
         FROM (SELECT (data->>'usd')::numeric v FROM track_events WHERE kind='calc' AND at > now() - interval '30 days') x GROUP BY 1 ORDER BY lo`),
    all(`SELECT COALESCE(NULLIF(data->>'src',''), NULLIF(data->>'ref',''), 'direct') k, COUNT(*)::int n FROM track_events WHERE kind='land' AND at > now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 10`),
    all(`SELECT COALESCE(u.display_name, u.full_name) who, u.ref_clicks clicks, (SELECT COUNT(*)::int FROM users f WHERE f.referred_by=u.id) joined
         FROM users u WHERE u.ref_code IS NOT NULL ORDER BY joined DESC, clicks DESC LIMIT 8`),
    all(`SELECT data->>'v' k, COUNT(*)::int n FROM track_events WHERE kind='act' AND data->>'a'='mk_filter' AND at > now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 6`),
    all(`SELECT EXTRACT(hour FROM at AT TIME ZONE 'America/Port-au-Prince')::int h, COUNT(*)::int n FROM track_events WHERE kind='view' AND at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`),
  ]);
  const groups = [];
  for (const [id, g] of Object.entries(GROUPS)) {
    const base = `${U} AND NOT u.banned AND u.closed_at IS NULL AND ${g.sql}`;
    const n = (await one(`SELECT COUNT(*)::int n ${base}`)).n;
    const ready = (await one(`SELECT COUNT(*)::int n ${base} AND ${RECENT_NUDGE}`)).n;
    const sample = n ? await all(`SELECT COALESCE(u.display_name, u.full_name) who, u.phone, u.addr_country country, u.created_at, u.last_seen_at ${base} ORDER BY u.created_at DESC LIMIT 6`) : [];
    groups.push({ id, title: g.title, hint: g.hint, n, ready, msg: g.msg.ht, sample });
  }
  // Plain-language ideas for ads, from the numbers above.
  const ideas = [];
  const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
  if (countries[0] && countries[0].k !== '—') ideas.push(`Most people live in ${countries[0].k} (${pct(countries[0].n, users.total)}%). Aim ads there first${countries[1] && countries[1].k !== '—' ? `, then ${countries[1].k}` : ''}.`);
  if (survey.avg_fee) ideas.push(`People told us they pay about $${survey.avg_fee} to send $100 today. With Ayiti P2P they spend $100 and the family gets $100: say "save $${survey.avg_fee} on every $100".`);
  if (companies[0]) ideas.push(`Most used before: ${companies[0].k}${companies[0].fee ? ` (they paid about $${companies[0].fee} per $100)` : ''}. Compare to it in the ads.`);
  const topCalc = [...calcs].sort((a, b) => b.n - a.n)[0];
  if (topCalc) ideas.push(`The amount people check most is ${topCalc.k}. Show that amount in the ads.`);
  if (funnel.signed && funnel.id_ok < funnel.signed * 0.6) ideas.push(`${funnel.signed - funnel.id_ok} people signed up but did not check their ID. A short "2 minutes" ID video would help.`);
  if (ads.sell === 0) ideas.push('No sell ad is live: buyers find nothing. Nudge Entrepreneurs to post.');
  if (users.prev7 && users.last7 < users.prev7) ideas.push(`Sign-ups slowed: ${users.last7} this past week vs ${users.prev7} the week before. Time for a new ad.`);
  else if (users.last7 > users.prev7) ideas.push(`Sign-ups grew: ${users.last7} this past week vs ${users.prev7} the week before. Keep the same ads running.`);
  const best = [...hours].sort((a, b) => b.n - a.n)[0];
  if (best) ideas.push(`People are most active around ${best.h}:00 (Haiti time). Post ads just before.`);
  return { at: new Date(), users, money, ads, survey, funnel, signups, activity, countries, cities, companies, pages, calcs, sources, refTop, filters, hours, groups, ideas };
}
