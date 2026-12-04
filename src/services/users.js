import crypto from 'node:crypto';
import { NETWORKS, validAddress, validBinanceUid } from '../networks.js';
import { tx, q } from '../db.js';
import { bad, conflict, forbidden, notFound, HttpError } from '../errors.js';
import * as notes from './notes.js';
import * as referrals from './referrals.js';
import { checkPhone } from '../auth.js';
import { isBlocked, screenUser, addBlock } from './screening.js';
import { namesMatch } from './names.js';
import { isMock, config } from '../config.js';
import * as evm from '../escrow-evm.js';
import { publicMin, publicMax, isHaiti } from '../bands.js';

export async function signup({ phone, full_name, email = null, accept_terms = false, ref = null, country = null }) {
  checkPhone(phone);
  if (accept_terms !== true) throw bad('You must read and accept the Terms and Conditions to create an account.', 'TERMS');
  if (!full_name || full_name.trim().length < 3) throw bad('Enter your full name as on your ID.', 'NAME');
  const co = String(country || '').trim().slice(0, 60);
  // The phone country is the registration. Haiti can buy and sell. Anywhere else only sends, until they choose Entrepreneur.
  const book = co ? (isHaiti(co) ? 'PUBLIC' : 'DIASPORA') : (String(phone).startsWith('+509') ? 'PUBLIC' : 'DIASPORA');
  return tx(async (c) => {
    if (await isBlocked(c, 'PHONE', phone)) throw forbidden('This phone is blocked.');
    if (await isBlocked(c, 'NAME', full_name.trim().toLowerCase())) throw forbidden('This name is blocked.');
    const ex = await c.query('SELECT 1 FROM users WHERE phone=$1', [phone]);
    if (ex.rowCount) throw conflict('Phone already has an account.', 'EXISTS');
    // Owner phones (ADMIN_PHONES) become ADMIN with full limits. They still must prove the phone with the SMS code.
    const isAdmin = config.adminPhones.includes(phone);
    if (email && (await c.query('SELECT 1 FROM users WHERE lower(email)=lower($1)', [email])).rowCount) throw conflict('This email is already used by another account.', 'EMAIL_USED');
    const r = await c.query('INSERT INTO users (phone, full_name, role, tier, email, terms_version, terms_at, addr_country, book) VALUES ($1,$2,$3,$4,$5,$6,now(),$7,$8) RETURNING *',
      [phone, full_name.trim(), isAdmin ? 'ADMIN' : 'USER', isAdmin ? 3 : 0, email, config.termsVersion, co || null, book]);
    if (isAdmin) // owner accounts skip the ID queue: their ID check is approved right away
      await c.query(`INSERT INTO kyc (user_id, status, id_doc_ref, name_on_id, reviewed_at) VALUES ($1,'APPROVED','owner',$2,now())`, [r.rows[0].id, full_name.trim()]);
    await screenUser(c, r.rows[0].id, full_name);
    if (ref && !isAdmin) await referrals.attach(c, r.rows[0].id, ref); // invited by a friend (a wrong code is ignored)
    return (await c.query('SELECT * FROM users WHERE id=$1', [r.rows[0].id])).rows[0];
  });
}

export async function findByPhone(phone) {
  const r = await q('SELECT * FROM users WHERE phone=$1', [phone]);
  return r.rows[0];
}

export const publicUser = (u) => ({
  id: u.id, phone: u.phone, full_name: u.full_name, role: u.role, tier: u.tier,
  strikes: u.strikes, wallet_addr: u.wallet_addr,
  binance_uid: u.binance_uid || null, payout_network: u.payout_network || null, payout_addr: u.payout_addr || null,
  display_name: u.display_name || null, bio: u.bio || null, has_avatar: !!u.avatar_mime, has_cover: !!u.cover_mime, email: u.email || null, has_password: !!u.pw_hash,
  business_status: u.business_status || null, business_name: u.business_name || null, business_type: u.business_type || null, business_reg: u.business_reg || null,
  book: u.book === 'DIASPORA' || u.book === 'ENTREPRENEUR' ? u.book : 'PUBLIC',
  business_paid_until: u.business_paid_until || null,
  wholesale: !!(u.business_status === 'APPROVED' && u.business_paid_until && new Date(u.business_paid_until) > new Date()),
  department: u.department || null, area: u.area || null, response_min: u.response_min || null,
  terms_ok: u.terms_version === config.termsVersion,
  ad_alerts: u.ad_alerts !== false,
  addr_country: u.addr_country || null, addr_city: u.addr_city || null, birth_date: u.birth_date ? new Date(u.birth_date).toISOString().slice(0, 10) : null,
  about_ok: aboutOk(u),
  is_agent: !!u.is_agent, agent_net: u.agent_net || null, agent_code: u.agent_code || null,
  agent_status: u.agent_status || null, agent_note: u.agent_note || null, agent_has_doc: !!u.agent_doc,
  survey_ok: !!(u.survey_at || u.role === 'ADMIN' || u.role === 'STAFF'),
  sent_before: u.sent_before ?? null, sent_with: u.sent_with || null, sent_fee_100: u.sent_fee_100 ?? null,
  entrepreneur: u.book === 'ENTREPRENEUR' || u.business_status === 'APPROVED', entrepreneur_at: u.entrepreneur_at || null,
  away_from: u.away_from || null, away_until: u.away_until || null,
});

// Open or close the Entrepreneur account. Opening is free and instant; the first month is free.
export async function setBook(user, book) {
  if (!['DIASPORA', 'PUBLIC', 'ENTREPRENEUR'].includes(book)) throw bad('Pick Entrepreneur or personal.');
  if (book === 'ENTREPRENEUR' && user.tier < 1) throw bad('Finish your ID check first. Then you can open an Entrepreneur account.', 'TIER');
  const next = book === 'ENTREPRENEUR' ? 'ENTREPRENEUR' : (user.addr_country ? (isHaiti(user.addr_country) ? 'PUBLIC' : 'DIASPORA') : (String(user.phone).startsWith('+509') ? 'PUBLIC' : 'DIASPORA'));
  await q(`UPDATE users SET book=$2, entrepreneur_at = CASE WHEN $2='ENTREPRENEUR' THEN COALESCE(entrepreneur_at, now()) ELSE entrepreneur_at END WHERE id=$1`, [user.id, next]);
  return { book: next };
}

// The quick questions right after signup: where you live, and how you sent money to Haiti before.
export const SEND_COMPANIES = ['Western Union', 'MoneyGram', 'CAM', 'Unitransfer', 'Remitly', 'Ria', 'Sendwave', 'Boss Revolution', 'Other'];
function agentFields({ is_agent, agent_net, agent_code }) {
  if (!is_agent) return { is_agent: false, agent_net: null, agent_code: null };
  const net = ['MONCASH', 'NATCASH', 'BOTH'].includes(agent_net) ? agent_net : null;
  const code = String(agent_code || '').trim();
  if (!net) throw bad('Say if you are a MonCash agent, a NatCash agent, or both.', 'AGENT');
  if (!/^\d{4,12}$/.test(code)) throw bad('Write your agent number: digits only, 4 to 12 numbers.', 'AGENT');
  return { is_agent: true, agent_net: net, agent_code: code };
}
// The document that proves someone really is a MonCash / NatCash agent: a photo or a PDF.
function agentDoc(doc) {
  if (!doc) return null;
  const buf = Buffer.from(String(doc).replace(/^data:[^,]*,/, ''), 'base64');
  if (!buf.length) return null;
  if (buf.length > 4000000) throw bad('The document is too big. Try a smaller photo.', 'TOO_BIG');
  const mime = buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png'
    : buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff ? 'image/jpeg'
      : buf.subarray(0, 4).toString() === '%PDF' ? 'application/pdf'
        : buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
  if (!mime) throw bad('Send a photo (PNG, JPG, WEBP) or a PDF.', 'FILE_TYPE');
  return { buf, mime };
}

// Say you are a MonCash / NatCash agent, or ask to be an International Agent. Either way the owner decides.
// Nothing an agent can do is unlocked until it is approved.
export async function setAgent(user, body) {
  const b = body || {};
  // Saying "I am not an agent" clears everything, including a pending application.
  if (!b.is_agent && !b.overseas) {
    await q(`UPDATE users SET is_agent=false, agent_net=null, agent_code=null, agent_status=null, agent_doc=null,
             agent_doc_mime=null, agent_note=null, agent_applied_at=null WHERE id=$1`, [user.id]);
    return { ok: true, is_agent: false, agent_status: null };
  }
  // Changing the number or the document sends the application back to the queue, so nothing slips through unchecked.
  if (b.overseas) {
    // An International Agent has no MonCash agent number: living outside Haiti and holding the minimum is the proof.
    if (!user.addr_country || /^(haiti|ha[iï]ti|ayiti)$/i.test(String(user.addr_country).trim()))
      throw bad('International Agents live outside Haiti. In Haiti, apply as a National Agent with your MonCash or NatCash agent number.', 'AGENT');
    const d0 = agentDoc(b.doc);
    await q(`UPDATE users SET is_agent=false, agent_net=null, agent_code=null, agent_status='PENDING', agent_note=null,
             agent_doc=$2, agent_doc_mime=$3, agent_applied_at=now() WHERE id=$1`, [user.id, d0 ? d0.buf : null, d0 ? d0.mime : null]);
    return { ok: true, agent_status: 'PENDING' };
  }
  const ag = agentFields(b);
  const doc = agentDoc(b.doc);
  // A new National Agent must send the proof. Someone replacing a rejected one may keep the document already on file.
  if (!doc && !(await q('SELECT 1 FROM users WHERE id=$1 AND agent_doc IS NOT NULL', [user.id])).rowCount)
    throw bad('Add a document that proves you are a MonCash or NatCash agent: your agent card, your contract, or a photo of your agent screen.', 'AGENT_DOC');
  await q(`UPDATE users SET is_agent=$2, agent_net=$3, agent_code=$4, agent_status='PENDING', agent_note=null, agent_applied_at=now()
           ${doc ? ', agent_doc=$5, agent_doc_mime=$6' : ''} WHERE id=$1`,
    doc ? [user.id, ag.is_agent, ag.agent_net, ag.agent_code, doc.buf, doc.mime] : [user.id, ag.is_agent, ag.agent_net, ag.agent_code]);
  return { ok: true, ...ag, agent_status: 'PENDING' };
}

// ---------- the owner's queue ----------
export async function listAgents(status = 'PENDING') {
  return (await q(`SELECT u.id, u.full_name, u.display_name, u.phone, u.email, u.addr_country, u.addr_city, u.book, u.business_status,
            u.is_agent, u.agent_net, u.agent_code, u.agent_status, u.agent_note, u.agent_applied_at, u.agent_decided_at,
            (u.agent_doc IS NOT NULL) AS has_doc, u.agent_doc_mime,
            (SELECT COALESCE(SUM(available + locked), 0)::text FROM wallet_balances w WHERE w.user_id=u.id) AS holdings,
            (SELECT COUNT(*)::int FROM orders o WHERE (o.buyer_id=u.id OR o.seller_id=u.id) AND o.state='COMPLETED') AS trades
     FROM users u WHERE u.agent_status=$1 ORDER BY u.agent_applied_at NULLS LAST, u.created_at`, [status])).rows;
}

export async function agentDocFile(userId) {
  const r = (await q('SELECT agent_doc, agent_doc_mime FROM users WHERE id=$1 AND agent_doc IS NOT NULL', [userId])).rows[0];
  if (!r) throw notFound();
  return { data: r.agent_doc, mime: r.agent_doc_mime };
}

export async function decideAgent(staff, userId, approve, note) {
  return tx(async (c) => {
    const u = (await c.query('SELECT * FROM users WHERE id=$1 FOR UPDATE', [userId])).rows[0];
    if (!u) throw notFound();
    if (u.agent_status !== 'PENDING') throw conflict(`Already decided: ${u.agent_status || 'no application'}.`, 'AGENT_DONE');
    if (u.id === staff.id) throw forbidden('You cannot decide your own agent application.');
    const why = String(note || '').trim().slice(0, 300);
    if (!approve && why.length < 3) throw bad('Say why, so the person can fix it and apply again.');
    await c.query(`UPDATE users SET agent_status=$2, agent_note=$3, agent_decided_at=now(), agent_decided_by=$4 WHERE id=$1`,
      [userId, approve ? 'APPROVED' : 'REJECTED', approve ? null : why, staff.id]);
    const { add } = await import('./notes.js');
    await add(c, userId, 'AGENT', approve
      ? 'You are an approved agent. You can post buy and sell ads now.'
      : 'Your agent application was not approved: ' + why, 'profile');
    return { ok: true, agent_status: approve ? 'APPROVED' : 'REJECTED' };
  });
}

export async function setSurvey(user, { country, city, sent_before, sent_with, sent_fee_100, is_agent, agent_net, agent_code }) {
  const co = String(country || '').trim(), ci = String(city || '').trim();
  if (co.length < 2 || co.length > 60) throw bad('Write your country.', 'SURVEY');
  if (ci.length < 2 || ci.length > 60) throw bad('Write your city.', 'SURVEY');
  if (typeof sent_before !== 'boolean') throw bad('Did you send money to Haiti before? Yes or no.', 'SURVEY');
  const w = sent_before && sent_with ? String(sent_with).trim().slice(0, 40) : null;
  const f = sent_before && sent_fee_100 !== undefined && sent_fee_100 !== null && String(sent_fee_100).trim() !== '' ? Number(sent_fee_100) : null;
  if (f !== null && !(f >= 0 && f <= 100)) throw bad('The fee for 100 dollars: a number from 0 to 100.', 'SURVEY');
  const book = user.book === 'ENTREPRENEUR' ? 'ENTREPRENEUR' : (isHaiti(co) ? 'PUBLIC' : 'DIASPORA');
  // MonCash / NatCash agents work with an agent number, not a phone number.
  const ag = agentFields({ is_agent, agent_net, agent_code });
  await q(`UPDATE users SET addr_country=$2, addr_city=$3, sent_before=$4, sent_with=$5, sent_fee_100=$6, survey_at=now(), book=$7, is_agent=$8, agent_net=$9, agent_code=$10 WHERE id=$1`,
    [user.id, co, ci, sent_before, w, f, book, ag.is_agent, ag.agent_net, ag.agent_code]);
  return { ok: true, book };
}

export async function acceptTerms(user) {
  await q('UPDATE users SET terms_version=$2, terms_at=now() WHERE id=$1', [user.id, config.termsVersion]);
  return { ok: true };
}

// ---------- business profile ----------
export const DEPARTMENTS = ['Ouest', 'Nord', 'Nord-Est', 'Nord-Ouest', 'Artibonite', 'Centre', 'Sud', 'Sud-Est', "Grand'Anse", 'Nippes', 'Diaspora'];
export const RESPONSE_MINS = [5, 10, 15, 30, 60];
const MAX_POSTERS = 6;

function imageFrom(dataUrl, maxKb, what) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw bad(what + ' must be a JPG, PNG or WEBP image.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > maxKb * 1024) throw bad(what + ' is too big.');
  return { buf, mime: m[1] };
}

export async function addPoster(user, { image }) {
  const { buf, mime } = imageFrom(image, 600, 'Poster');
  const n = Number((await q('SELECT COUNT(*) FROM user_photos WHERE user_id=$1', [user.id])).rows[0].count);
  if (n >= MAX_POSTERS) throw conflict(`You can show up to ${MAX_POSTERS} posters. Remove one first.`, 'MAX');
  const r = await q('INSERT INTO user_photos (user_id, mime, size, data) VALUES ($1,$2,$3,$4) RETURNING id', [user.id, mime, buf.length, buf]);
  return { id: r.rows[0].id };
}
export async function removePoster(user, id) {
  const r = await q('DELETE FROM user_photos WHERE id=$1 AND user_id=$2', [id, user.id]);
  if (!r.rowCount) throw notFound();
  return { ok: true };
}
export async function getPoster(id) {
  return (await q('SELECT mime, data FROM user_photos WHERE id=$1', [id])).rows[0];
}

// Real numbers only. Used on ads, the public profile and order pages.
export const STATS_SQL = (u) => `
  (SELECT COUNT(*)::int FROM orders o WHERE (o.seller_id=${u}.id OR o.buyer_id=${u}.id) AND o.state='COMPLETED') AS trades,
  (SELECT COALESCE(ROUND(SUM(o.amount))::int, 0) FROM orders o WHERE (o.seller_id=${u}.id OR o.buyer_id=${u}.id) AND o.state='COMPLETED') AS volume,
  (SELECT ROUND(AVG(stars),2)::text FROM ratings WHERE rated_id=${u}.id) AS rating,
  (SELECT COUNT(*)::int FROM ratings WHERE rated_id=${u}.id) AS ratings_count,
  EXISTS (SELECT 1 FROM kyc k WHERE k.user_id=${u}.id AND k.status='APPROVED') AS id_verified,
  (SELECT CASE WHEN good + bad = 0 THEN NULL ELSE ROUND(100.0 * good / (good + bad))::int END FROM (
     SELECT COUNT(*) FILTER (WHERE o.state='COMPLETED' AND NOT (o.seller_id=${u}.id AND COALESCE(d.status::text,'')='RESOLVED_BUYER')) AS good,
            COUNT(*) FILTER (WHERE (o.seller_id=${u}.id AND d.status='RESOLVED_BUYER') OR (o.buyer_id=${u}.id AND d.status='RESOLVED_SELLER')
                                OR (o.buyer_id=${u}.id AND d.id IS NULL AND o.state IN ('REFUNDED','CANCELLED_TIMEOUT') AND NOT o.no_lock_fault)
                                OR (o.seller_id=${u}.id AND o.no_lock_fault)) AS bad
       FROM orders o LEFT JOIN disputes d ON d.order_id=o.id
      WHERE (o.seller_id=${u}.id OR o.buyer_id=${u}.id) AND o.state IN ('COMPLETED','REFUNDED','CANCELLED_TIMEOUT')) x) AS completion_pct,
  (SELECT ROUND(AVG(EXTRACT(EPOCH FROM (c.created_at - p.created_at)) / 60))::int
     FROM orders o JOIN order_events p ON p.order_id=o.id AND p.to_state='PAID_CLAIMED'
                   JOIN order_events c ON c.order_id=o.id AND c.to_state='COMPLETED'
    WHERE o.seller_id=${u}.id) AS avg_release_min,
  (SELECT COUNT(*)::int FROM disputes d JOIN orders o ON o.id=d.order_id WHERE o.seller_id=${u}.id OR o.buyer_id=${u}.id) AS disputes,
  (SELECT COUNT(*)::int FROM orders o WHERE o.seller_id=${u}.id AND o.no_lock_fault) AS no_locks,
  (SELECT COALESCE(array_agg(p.id ORDER BY p.created_at), '{}') FROM user_photos p WHERE p.user_id=${u}.id) AS posters`;

// The public business page: anyone can look before they buy.
export async function publicProfile(id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw notFound('Profile not found.');
  const u = (await q(
    `SELECT u.id, COALESCE(u.display_name, u.full_name) AS name, (u.display_name IS NOT NULL) AS public_name, (u.business_status='APPROVED') AS is_business, u.business_type, (CASE WHEN NOT (u.book='ENTREPRENEUR' OR u.business_status='APPROVED') OR u.agent_status <> 'APPROVED' THEN NULL WHEN u.is_agent AND u.agent_code IS NOT NULL THEN 'HAITI' WHEN u.addr_country IS NOT NULL AND u.addr_country !~* '^(haiti|ha[iï]ti|ayiti)$' THEN 'OVERSEAS' END) AS agent_kind,  u.bio, u.department, u.area, u.response_min,
            (u.avatar_mime IS NOT NULL) AS has_avatar, (u.cover_mime IS NOT NULL) AS has_cover, u.created_at AS member_since, ${STATS_SQL('u')}
       FROM users u WHERE u.id=$1 AND u.banned=false AND u.closed_at IS NULL`, [id])).rows[0];
  if (!u) throw notFound('Profile not found.');
  const [reviews, ads] = await Promise.all([
    q(`SELECT r.stars, r.comment, r.created_at, COALESCE(x.display_name, split_part(x.full_name, ' ', 1)) AS by_name
         FROM ratings r JOIN users x ON x.id=r.rater_id WHERE r.rated_id=$1 ORDER BY r.created_at DESC LIMIT 12`, [id]),
    q(`SELECT id, side, asset, price_htg, remaining, min_order_htg, max_order_htg, pay_type, pay_types, lock_mode FROM ads
        WHERE user_id=$1 AND status='ACTIVE' AND remaining > 0 ORDER BY created_at DESC`, [id]),
  ]);
  return { ...u, reviews: reviews.rows, ads: ads.rows };
}

const NO_CONTACT = /(https?:|www\.|@|\+?\d[\d\s().-]{6,}\d)/i;
export const hasContact = (s) => NO_CONTACT.test(String(s || ''));
// Country, city and date of birth of the person. Every buyer gives them before the first order.
export const aboutOk = (u) => !!(u && u.addr_country && u.addr_city && u.birth_date);
export async function setAbout(user, { country, city, birth_date }) {
  const co = String(country || '').trim(), ci = String(city || '').trim(), bd = String(birth_date || '').trim();
  if (co.length < 2 || co.length > 60) throw bad('Write your country.', 'ABOUT');
  if (ci.length < 2 || ci.length > 60) throw bad('Write your city.', 'ABOUT');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bd) || Number.isNaN(Date.parse(bd + 'T00:00:00Z'))) throw bad('Write your date of birth.', 'ABOUT');
  const d = new Date(bd + 'T00:00:00Z'), now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) age--;
  if (age < 18) throw bad('You must be 18 or older.', 'ABOUT');
  if (age > 110) throw bad('Check your date of birth.', 'ABOUT');
  const book = user.book === 'ENTREPRENEUR' ? 'ENTREPRENEUR' : (isHaiti(co) ? 'PUBLIC' : 'DIASPORA');
  await q('UPDATE users SET addr_country=$2, addr_city=$3, birth_date=$4, book=$5 WHERE id=$1', [user.id, co, ci, bd, book]);
  return { ok: true, addr_country: co, addr_city: ci, birth_date: bd, book };
}

export async function setProfile(user, { display_name, bio, avatar, cover, department, area, response_min }) {
  const dn = String(display_name ?? '').trim(), b = String(bio ?? '').trim(), ar = String(area ?? '').trim();
  if (dn && (dn.length < 2 || dn.length > 70)) throw bad('Public name must be 2 to 70 letters.');
  if (b.length > 300) throw bad('About text is too long (max 300).');
  if (ar.length > 60) throw bad('Area is too long (max 60).');
  if (NO_CONTACT.test(dn) || NO_CONTACT.test(b) || NO_CONTACT.test(ar)) throw bad('No links, emails or phone numbers in your profile. Keep trades in the app.');
  // Stop look-alike names: nobody may use the platform's name or another approved business's name.
  if (dn) {
    const flat = dn.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (/ayitip2p|admin|support|moderat|official|ofisyel|binance|moncash|natcash/.test(flat))
      throw bad('This public name is not allowed. Choose another one.', 'NAME_TAKEN');
    const taken = (await q(`SELECT 1 FROM users WHERE id<>$1 AND business_status='APPROVED' AND regexp_replace(lower(COALESCE(business_name, display_name, '')), '[^a-z0-9]', '', 'g') = $2 LIMIT 1`, [user.id, flat])).rowCount;
    if (taken && user.business_status !== 'APPROVED') throw bad('A Commercial Seller already uses this name. Choose another one.', 'NAME_TAKEN');
  }
  const dep = department ? String(department) : null;
  if (dep && !DEPARTMENTS.includes(dep)) throw bad('Pick your department from the list.');
  if (dep === 'Diaspora' && ar.length < 2) throw bad('Write your city and country, for example: London, UK.');
  const rm = response_min == null || response_min === '' ? null : Number(response_min);
  if (rm != null && !RESPONSE_MINS.includes(rm)) throw bad('Pick a response time from the list.');
  let buf = null, mime = null;
  if (avatar) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(avatar));
    if (!m) throw bad('Photo must be a JPG, PNG or WEBP image.');
    buf = Buffer.from(m[2], 'base64'); mime = m[1];
    if (buf.length > 200 * 1024) throw bad('Photo is too big.');
  }
  // Cover (background) photo for the business page: wide, made smaller in the browser first.
  if (cover) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(cover));
    if (!m) throw bad('Cover photo must be a JPG, PNG or WEBP image.');
    const cb = Buffer.from(m[2], 'base64');
    if (cb.length > 450 * 1024) throw bad('Cover photo is too big.');
    await q('UPDATE users SET cover=$2, cover_mime=$3 WHERE id=$1', [user.id, cb, m[1]]);
  }
  if (cover === null) await q('UPDATE users SET cover=NULL, cover_mime=NULL WHERE id=$1', [user.id]);
  if (avatar === null) await q('UPDATE users SET avatar=NULL, avatar_mime=NULL WHERE id=$1', [user.id]);
  else if (buf) await q('UPDATE users SET avatar=$2, avatar_mime=$3 WHERE id=$1', [user.id, buf, mime]);
  await q('UPDATE users SET display_name=$2, bio=$3, department=$4, area=$5, response_min=$6 WHERE id=$1', [user.id, dn || null, b || null, dep, ar || null, rm]);
  return { ok: true };
}
// Only the profile photo (anyone can add one; the rest of the profile stays as it is). null removes it.
export async function setPhoto(user, avatar) {
  if (avatar === null) { await q('UPDATE users SET avatar=NULL, avatar_mime=NULL WHERE id=$1', [user.id]); return { ok: true, has_avatar: false }; }
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(avatar || ''));
  if (!m) throw bad('Photo must be a JPG, PNG or WEBP image.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 200 * 1024) throw bad('Photo is too big.');
  await q('UPDATE users SET avatar=$2, avatar_mime=$3 WHERE id=$1', [user.id, buf, m[1]]);
  return { ok: true, has_avatar: true };
}
export async function getCover(id) {
  return (await q('SELECT cover, cover_mime FROM users WHERE id=$1 AND cover IS NOT NULL', [id])).rows[0];
}
export async function getAvatar(id) {
  const r = await q('SELECT avatar, avatar_mime FROM users WHERE id=$1 AND avatar IS NOT NULL', [id]);
  return r.rows[0];
}

export const BANKS = ['Sogebank', 'Unibank', 'BNC', 'BUH', 'Capital Bank', 'Sogebel', 'Other'];

// Link a wallet (proven by a signature) and use it. Old wallets stay linked: the contract keeps USDT per address,
// so their USDT and their open orders stay reachable. A person can change wallet any time, even during an order.
export async function setWallet(user, addr, signature, name) {
  if (!addr || addr.length < 20) throw bad('Wallet address looks wrong.');
  // On a real chain deposits are credited to the account that owns the wallet, so the user must prove it.
  const proven = !isMock();
  if (proven) addr = evm.verifyWalletLink(user.id, addr, signature);
  const label = cleanName(name);
  return tx(async (c) => {
    if (await isBlocked(c, 'WALLET', addr)) throw forbidden('This wallet is blocked.');
    await claimWallet(c, user, addr, proven);
    const mine = (await c.query('SELECT name FROM user_wallets WHERE lower(addr)=lower($1) AND user_id=$2', [addr, user.id])).rows[0];
    if (!mine) {
      const n = (await c.query('SELECT COUNT(*)::int AS n FROM user_wallets WHERE user_id=$1', [user.id])).rows[0].n;
      if (n >= MAX_WALLETS) throw bad(`You can link up to ${MAX_WALLETS} wallets. Remove one you do not use first.`, 'WALLET_LIMIT');
      // The wallet used before this feature is kept as "Wallet 1".
      if (user.wallet_addr && user.wallet_addr.toLowerCase() !== addr.toLowerCase())
        await c.query(`INSERT INTO user_wallets (addr, user_id, name) VALUES ($1,$2,'Wallet 1') ON CONFLICT DO NOTHING`, [user.wallet_addr, user.id]);
      const count = (await c.query('SELECT COUNT(*)::int AS n FROM user_wallets WHERE user_id=$1', [user.id])).rows[0].n;
      await c.query('INSERT INTO user_wallets (addr, user_id, name) VALUES ($1,$2,$3)', [addr, user.id, label || `Wallet ${count + 1}`]);
    } else if (label) await c.query('UPDATE user_wallets SET name=$3 WHERE lower(addr)=lower($1) AND user_id=$2', [addr, user.id, label]);
    try { await c.query('UPDATE users SET wallet_addr=$2 WHERE id=$1', [user.id, addr]); }
    catch (e) { if (e.code === '23505') throw new HttpError(409, 'This wallet is already linked to another account.', 'WALLET_TAKEN'); throw e; }
    return { ok: true, addr };
  });
}

const MAX_WALLETS = 10;
const cleanName = (n) => String(n || '').replace(/[<>]/g, '').trim().slice(0, 30);

// My wallets: name, which one is in use, and (on a real chain) the USDT each one holds in the contract.
export async function listWallets(user) {
  const active = (user.wallet_addr || '').toLowerCase();
  const rows = (await q('SELECT addr, name, created_at FROM user_wallets WHERE user_id=$1 ORDER BY created_at', [user.id])).rows;
  if (user.wallet_addr && !rows.some((r) => r.addr.toLowerCase() === active)) rows.unshift({ addr: user.wallet_addr, name: 'Wallet 1' });
  const out = [];
  for (const r of rows) {
    let balances = null;
    if (!isMock()) { try { balances = await evm.chainBalances(r.addr); } catch { balances = null; } }
    const busy = await walletBusy(user.id, r.addr);
    out.push({ addr: r.addr, name: r.name || 'Wallet', active: r.addr.toLowerCase() === active, balances, busy });
  }
  return out;
}

async function mineOrThrow(user, addr) {
  const r = (await q('SELECT addr FROM user_wallets WHERE lower(addr)=lower($1) AND user_id=$2', [String(addr || ''), user.id])).rows[0];
  if (r) return r.addr;
  if (user.wallet_addr && user.wallet_addr.toLowerCase() === String(addr || '').toLowerCase()) {
    await q(`INSERT INTO user_wallets (addr, user_id, name) VALUES ($1,$2,'Wallet 1') ON CONFLICT DO NOTHING`, [user.wallet_addr, user.id]);
    return user.wallet_addr;
  }
  throw notFound('This wallet is not linked to your account.');
}

export async function renameWallet(user, addr, name) {
  const a = await mineOrThrow(user, addr);
  const label = cleanName(name);
  if (!label) throw bad('Give the wallet a name, like "Binance" or "MetaMask".');
  await q('UPDATE user_wallets SET name=$3 WHERE lower(addr)=lower($1) AND user_id=$2', [a, user.id, label]);
  return { ok: true };
}

// Use another linked wallet from now on (new ads, new orders, deposits shown). No signature needed: it was proven when linked.
export async function useWallet(user, addr) {
  const a = await mineOrThrow(user, addr);
  await q('UPDATE users SET wallet_addr=$2 WHERE id=$1', [user.id, a]);
  return { ok: true };
}

// What still uses this wallet: an open order locked with it, or an open ad holding USDT under it.
async function walletBusy(userId, addr) {
  const orders = (await q(`SELECT COUNT(*)::int AS n FROM orders WHERE (buyer_id=$1 OR seller_id=$1) AND state <> ALL($3::order_state[])
      AND (lower(seller_addr)=lower($2) OR lower(buyer_addr)=lower($2)
           OR (seller_addr IS NULL AND buyer_addr IS NULL AND lower($2) = (SELECT lower(wallet_addr) FROM users WHERE id=$1)))`,
    [userId, addr, ['COMPLETED', 'REFUNDED', 'CANCELLED_TIMEOUT']])).rows[0].n;
  const ads = (await q(`SELECT COUNT(*)::int AS n FROM ads a JOIN users u ON u.id=a.user_id WHERE a.user_id=$1 AND a.side='SELL'
      AND a.status IN ('ACTIVE','PAUSED') AND a.reserved > 0 AND lower(COALESCE(a.wallet_addr, u.wallet_addr))=lower($2)`, [userId, addr])).rows[0].n;
  return { orders, ads };
}

// Remove a wallet from the account. Only when nothing is left on it: no USDT in the contract, no open order, no ad.
export async function removeWallet(user, addr) {
  const a = await mineOrThrow(user, addr);
  // An account always keeps one wallet: add another one first, then remove this one.
  const n = (await q('SELECT COUNT(*)::int AS n FROM user_wallets WHERE user_id=$1', [user.id])).rows[0].n;
  if (n < 2) throw new HttpError(409, 'Add another wallet first, then you can remove this one.', 'WALLET_LAST');
  const busy = await walletBusy(user.id, a);
  if (busy.orders) throw new HttpError(409, 'An order still uses this wallet. Finish it first, then remove the wallet.', 'WALLET_BUSY');
  if (busy.ads) throw new HttpError(409, 'An ad holds USDT in this wallet. Stop the ad first, then remove the wallet.', 'WALLET_BUSY');
  if (!isMock()) {
    const b = await evm.chainBalances(a);
    if (Object.values(b).some((x) => Number(x.available) > 0 || Number(x.reserved) > 0))
      throw new HttpError(409, 'This wallet still has USDT in Ayiti P2P. Withdraw it first (switch to this wallet in your app, then Withdraw).', 'WALLET_HAS_FUNDS');
  }
  await tx(async (c) => {
    await c.query('DELETE FROM user_wallets WHERE lower(addr)=lower($1) AND user_id=$2', [a, user.id]);
    if (user.wallet_addr && user.wallet_addr.toLowerCase() === a.toLowerCase()) {
      const next = (await c.query('SELECT addr FROM user_wallets WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [user.id])).rows[0];
      await c.query('UPDATE users SET wallet_addr=$2 WHERE id=$1', [user.id, next ? next.addr : null]);
    }
  });
  return { ok: true };
}

const maskPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length > 4 ? '•••• ' + d.slice(-4) : '••••'; };

// The wallet is already tied to another account. Explain it clearly, and when the person has just proven (by signing)
// that the wallet is theirs, move it to this account if the other account has nothing running on it.
export async function claimWallet(c, user, addr, proven) {
  const other = (await c.query(`SELECT id, phone, banned FROM users WHERE id<>$2 AND (lower(wallet_addr)=lower($1)
      OR id IN (SELECT user_id FROM user_wallets WHERE lower(addr)=lower($1))) FOR UPDATE`, [addr, user.id])).rows[0];
  if (!other) return;
  // The platform fee wallet: the contract keeps the fees under this address. It can never be a trading wallet,
  // or fees and personal USDT would mix in the contract.
  if (other.id === config.platformUserId)
    throw new HttpError(409, 'This wallet receives the Ayiti P2P platform fees, so it cannot be your trading wallet. Use another wallet (in MetaMask: tap the account name at the top, then "Add account").', 'FEE_WALLET');
  if (other.banned) throw new HttpError(403, 'This wallet belongs to a blocked account. Contact support.', 'WALLET_BLOCKED');
  const where = `the account with phone ${maskPhone(other.phone)}`;
  if (!proven) throw new HttpError(409, `This wallet is already linked to ${where}.`, 'WALLET_TAKEN');
  const busy = (await c.query(
    `SELECT EXISTS (SELECT 1 FROM wallet_balances WHERE user_id=$1 AND (available > 0 OR locked > 0))
         OR EXISTS (SELECT 1 FROM orders WHERE (buyer_id=$1 OR seller_id=$1) AND state <> ALL($2::order_state[]))
         OR EXISTS (SELECT 1 FROM ads WHERE user_id=$1 AND status IN ('ACTIVE','PAUSED') AND reserved > 0) AS busy`,
    [other.id, ['COMPLETED', 'REFUNDED', 'CANCELLED_TIMEOUT']])).rows[0].busy;
  if (busy) throw new HttpError(409, `This wallet is linked to ${where}, and that account still has USDT, an open order or a locked ad. Log in to that account, finish or withdraw, then try again.`, 'WALLET_TAKEN');
  await c.query('DELETE FROM user_wallets WHERE lower(addr)=lower($1) AND user_id=$2', [addr, other.id]);
  await c.query('UPDATE users SET wallet_addr=NULL WHERE id=$1 AND lower(wallet_addr)=lower($2)', [other.id, addr]);
  await notes.add(c, other.id, 'WALLET_MOVED', `Your USDT wallet ${addr.slice(0, 6)}…${addr.slice(-4)} was moved to another Ayiti P2P account. The owner of the wallet signed to prove it. If this was not you, contact support.`, null);
}

// ---- KYC (manual review in the MVP) ----
// ---- ID check: ID photos + a short video where the person says their name, phone and a code ----
export const ID_TYPES = { NATIONAL_ID: 'National ID card (CIN)', PASSPORT: 'Passport', DRIVER_LICENSE: "Driver's license" };
// FACE1-3: three pictures the app takes by itself during the live video (straight, head left, head right).
const KYC_MAX = { FRONT: 8 * 1024 * 1024, BACK: 8 * 1024 * 1024, VIDEO: 25 * 1024 * 1024, FACE1: 2 * 1024 * 1024, FACE2: 2 * 1024 * 1024, FACE3: 2 * 1024 * 1024, SELFIE: 4 * 1024 * 1024 };

// What kind of file is this, from its first bytes (never trust the name).
function sniff(buf) {
  const b = buf.subarray(0, 16);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') return b.subarray(8, 10).toString('latin1') === 'qt' ? 'video/quicktime' : 'video/mp4';
  return null;
}

const newChallenge = () => Array.from(crypto.randomBytes(4), (x) => x % 10).join(' ');

export async function kycState(user) {
  let ch = (await q('SELECT kyc_challenge FROM users WHERE id=$1', [user.id])).rows[0].kyc_challenge;
  if (!ch) { ch = newChallenge(); await q('UPDATE users SET kyc_challenge=$2 WHERE id=$1', [user.id, ch]); }
  const last = (await q('SELECT id, status, auto_status, id_type, name_on_id, created_at, reviewed_at FROM kyc WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [user.id])).rows[0] || null;
  const drafts = (await q('SELECT kind, mime, size FROM kyc_files WHERE user_id=$1 AND kyc_id IS NULL', [user.id])).rows;
  return { challenge: ch, phone: user.phone, full_name: user.full_name, last, drafts, id_types: ID_TYPES,
    script: `My name is ${user.full_name}. My code is ${ch}.` };
}

export async function addKycFile(user, kind, buf) {
  if (!KYC_MAX[kind]) throw bad('Kind must be FRONT, BACK, SELFIE, VIDEO or FACE1-3.');
  if (!Buffer.isBuffer(buf) || buf.length < 100) throw bad('The file is empty.');
  if (buf.length > KYC_MAX[kind]) throw bad(kind === 'VIDEO' ? 'Video is too big (max 25 MB). Keep it short, about 10 seconds.' : 'Photo is too big (max 8 MB).');
  const mime = sniff(buf);
  if (kind === 'VIDEO' ? !mime?.startsWith('video/') : !mime?.startsWith('image/')) throw bad(kind === 'VIDEO' ? 'That is not a video (MP4, MOV or WEBM).' : 'That is not a photo (JPG, PNG or WEBP).');
  await q(`INSERT INTO kyc_files (user_id, kind, mime, size, data) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (user_id, kind) WHERE kyc_id IS NULL DO UPDATE SET mime=EXCLUDED.mime, size=EXCLUDED.size, data=EXCLUDED.data, created_at=now()`,
    [user.id, kind, mime, buf.length, buf]);
  return { kind, mime, size: buf.length };
}

export async function submitKyc(user, { id_type, name_on_id, id_number }) {
  if (!ID_TYPES[id_type]) throw bad('Pick your ID: National ID card, passport or driver\'s license.');
  name_on_id = String(name_on_id || '').trim(); id_number = String(id_number || '').trim();
  if (name_on_id.length < 3) throw bad('Write your name exactly as it is on the ID.');
  if (id_number.length < 4 || id_number.length > 40) throw bad('Write the number on your ID.');
  return tx(async (c) => {
    if ((await c.query(`SELECT 1 FROM kyc WHERE user_id=$1 AND status IN ('PENDING','APPROVED')`, [user.id])).rowCount) throw conflict('Your ID is already sent or approved.');
    const have = new Set((await c.query('SELECT kind FROM kyc_files WHERE user_id=$1 AND kyc_id IS NULL', [user.id])).rows.map((r) => r.kind));
    const need = id_type === 'PASSPORT' ? ['FRONT', 'VIDEO'] : ['FRONT', 'BACK', 'VIDEO'];
    const miss = need.filter((k) => !have.has(k));
    if (miss.length) throw bad('Still missing: ' + miss.map((k) => ({ FRONT: 'photo of the front', BACK: 'photo of the back', VIDEO: 'your video' }[k])).join(', ') + '.');
    await screenUser(c, user.id, name_on_id);
    const ch = (await c.query('SELECT kyc_challenge FROM users WHERE id=$1', [user.id])).rows[0].kyc_challenge;
    const k = (await c.query(`INSERT INTO kyc (user_id, name_on_id, id_doc_ref, id_type, id_number, challenge, auto_status) VALUES ($1,$2,'files',$3,$4,$5,'QUEUED') RETURNING *`,
      [user.id, name_on_id, id_type, id_number, ch])).rows[0];
    await c.query('UPDATE kyc_files SET kyc_id=$2 WHERE user_id=$1 AND kyc_id IS NULL', [user.id, k.id]);
    await c.query('UPDATE users SET kyc_challenge=NULL WHERE id=$1', [user.id]); // a new code next time
    return k;
  });
}

export async function kycFile(kycId, kind) {
  const f = (await q('SELECT mime, data FROM kyc_files WHERE kyc_id=$1 AND kind=$2 ORDER BY created_at DESC LIMIT 1', [kycId, kind])).rows[0];
  if (!f) throw notFound();
  return f;
}

export async function listKyc(status = 'PENDING') {
  const r = await q(
    `SELECT k.id, k.user_id, k.status, k.name_on_id, k.id_type, k.id_number, k.challenge, k.created_at, k.auto_status, k.auto_result, k.auto_at,
            u.phone, u.full_name, (SELECT array_agg(DISTINCT f.kind) FROM kyc_files f WHERE f.kyc_id=k.id) AS files
     FROM kyc k JOIN users u ON u.id=k.user_id WHERE k.status=$1 ORDER BY k.created_at`, [status]);
  return r.rows;
}

// useIdName: the staff member checked the ID and the names differ (a middle name, a typo).
// Approve anyway and change the account name to the name on the ID, so later checks (payment accounts) use the real name.
export async function decideKyc(staff, id, approve, { useIdName = false } = {}) {
  return tx(async (c) => {
    const k = (await c.query('SELECT * FROM kyc WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!k) throw notFound();
    if (k.status !== 'PENDING') throw conflict(`Already decided: this ID is ${k.status === 'APPROVED' ? 'approved' : 'rejected'}${k.reviewed_by === config.platformUserId ? ' (by the automatic ID check)' : ''}.`, 'ALREADY_DECIDED');
    if (k.user_id === staff.id) throw forbidden('You cannot decide your own ID check.');
    const u = (await c.query('SELECT * FROM users WHERE id=$1', [k.user_id])).rows[0];
    if (approve && !namesMatch(k.name_on_id, u.full_name)) {
      if (!useIdName)
        throw bad(`Not approved: the name on the ID ("${k.name_on_id}") is not the account name ("${u.full_name}"). If the ID is good, press "Approve + use ID name".`, 'NAME_MISMATCH');
      const idName = String(k.name_on_id || '').trim();
      if (idName.length < 3) throw bad('The name on the ID is too short to use.');
      await c.query('UPDATE users SET full_name=$2 WHERE id=$1', [u.id, idName]);
      u.full_name = idName;
    }
    await c.query(`UPDATE kyc SET status=$2, reviewed_by=$3, reviewed_at=now() WHERE id=$1`,
      [id, approve ? 'APPROVED' : 'REJECTED', staff.id]);
    if (approve && u.tier < 1) await c.query('UPDATE users SET tier=1 WHERE id=$1', [u.id]);
    // Payment accounts added before the ID was approved get checked now.
    if (approve) {
      for (const pm of (await c.query('SELECT id, account_name FROM payment_methods WHERE user_id=$1 AND NOT verified', [u.id])).rows)
        if (namesMatch(k.name_on_id, pm.account_name)) await c.query('UPDATE payment_methods SET verified=true WHERE id=$1', [pm.id]);
    }
    return { id, status: approve ? 'APPROVED' : 'REJECTED' };
  });
}

// ---- Payment methods ----
export async function addPaymentMethod(user, { type, account_name, account_ref, bank_name }) {
  if (!['MONCASH', 'NATCASH', 'BANK'].includes(type)) throw bad('Type must be MONCASH, NATCASH or BANK.');
  if (!account_name || !account_ref) throw bad('Need account name and account number.');
  bank_name = type === 'BANK' ? String(bank_name || '').trim() : null;
  if (type === 'BANK' && (bank_name.length < 2 || bank_name.length > 40)) throw bad('Say which bank this account is in.');
  return tx(async (c) => {
    if (await isBlocked(c, 'PAY_ACCOUNT', account_ref)) throw forbidden('This payment account is blocked.');
    const k = (await c.query(
      `SELECT name_on_id FROM kyc WHERE user_id=$1 AND status='APPROVED' ORDER BY created_at DESC LIMIT 1`, [user.id])).rows[0];
    // Name on the payment account must match the ID. No match, not verified.
    const verified = !!k && namesMatch(k.name_on_id, account_name);
    // Removed earlier by the same person: bring it back instead of refusing.
    const back = await c.query(`UPDATE payment_methods SET active=true, account_name=$3, bank_name=$4, verified=$5
      WHERE user_id=$1 AND type=$2 AND account_ref=$6 AND NOT active AND NOT is_receiver RETURNING *`, [user.id, type, account_name.trim(), bank_name, verified, account_ref.trim()]);
    if (back.rowCount) return back.rows[0];
    try {
      const r = await c.query(
        `INSERT INTO payment_methods (user_id, type, account_name, account_ref, verified, bank_name)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [user.id, type, account_name.trim(), account_ref.trim(), verified, bank_name]);
      return r.rows[0];
    } catch (e) {
      if (e.code === '23505') throw conflict('This payment account is already used.', 'DUP_ACCOUNT');
      throw e;
    }
  });
}

export async function myPaymentMethods(userId) {
  return (await q('SELECT * FROM payment_methods WHERE user_id=$1 ORDER BY created_at', [userId])).rows;
}

// The person removes one of their own accounts. Not while an open order or a live ad still uses it.
export async function removePaymentMethod(user, id) {
  return tx(async (c) => {
    const pm = (await c.query('SELECT * FROM payment_methods WHERE id=$1 AND user_id=$2 AND NOT is_receiver FOR UPDATE', [id, user.id])).rows[0];
    if (!pm) throw notFound();
    const open = (await c.query(`SELECT 1 FROM orders WHERE payment_method_id=$1
      AND state NOT IN ('COMPLETED','REFUNDED','CANCELLED_TIMEOUT') LIMIT 1`, [id])).rowCount;
    if (open) throw bad('An open order uses this account. Wait until it is finished.');
    const ad = (await c.query(`SELECT 1 FROM ads WHERE status <> 'CLOSED' AND (payment_method_id=$1 OR $1 = ANY(pay_methods)) LIMIT 1`, [id])).rowCount;
    if (ad) throw bad('One of your ads uses this account. Close that ad first (Ads).');
    await c.query('UPDATE payment_methods SET active=false WHERE id=$1', [id]);
    await c.query(`UPDATE account_links SET status='ENDED' WHERE payment_method_id=$1 AND status IN ('ACTIVE','UNPAID')`, [id]);
    return { ok: true };
  });
}

export async function setPaymentVerified(id, verified) {
  const r = await q('UPDATE payment_methods SET verified=$2 WHERE id=$1 RETURNING *', [id, !!verified]);
  if (!r.rowCount) throw notFound();
  return r.rows[0];
}

// ---- Staff tools ----
export async function setBanned(userId, banned, reason) {
  return tx(async (c) => {
    const r = await c.query('UPDATE users SET banned=$2 WHERE id=$1 RETURNING *', [userId, !!banned]);
    if (!r.rowCount) throw notFound();
    if (banned) await banAndBlock(c, r.rows[0], reason || 'Banned by staff');
    return r.rows[0];
  });
}

export async function banAndBlock(c, user, reason) {
  await c.query('UPDATE users SET banned=true WHERE id=$1', [user.id]);
  await addBlock(c, 'PHONE', user.phone, reason);
  await addBlock(c, 'WALLET', user.wallet_addr, reason);
  const pms = await c.query('SELECT account_ref FROM payment_methods WHERE user_id=$1', [user.id]);
  for (const p of pms.rows) await addBlock(c, 'PAY_ACCOUNT', p.account_ref, reason);
}

// Where the person wants to receive crypto: a Binance UID (internal transfer, no network fee) and/or a wallet on a network.
export async function setPayout(user, { binance_uid, network, address }) {
  const uid = String(binance_uid ?? '').trim(), addr = String(address ?? '').trim();
  if (uid && !validBinanceUid(uid)) throw bad('Binance UID is a number with 6 to 12 digits. Find it in Binance under Profile.');
  if (addr || network) {
    if (!NETWORKS[network]) throw bad('Pick a network.');
    if (!validAddress(network, addr)) throw bad(`That is not a valid ${NETWORKS[network].label} address. Check it carefully.`);
  }
  if (!uid && !addr) throw bad('Add a Binance UID or a wallet address.');
  await q('UPDATE users SET binance_uid=$2, payout_network=$3, payout_addr=$4 WHERE id=$1', [user.id, uid || null, addr ? network : null, addr || null]);
  return { ok: true };
}

// The person closes their own account. Only when nothing is open and no crypto is left.
export async function closeAccount(user) {
  return tx(async (c) => {
    const open = (await c.query(`SELECT 1 FROM orders WHERE (buyer_id=$1 OR seller_id=$1) AND state IN ('ORDER_CREATED','AWAITING_PAYMENT','PAID_CLAIMED','DISPUTED','RELEASING','REFUNDING') LIMIT 1`, [user.id])).rowCount;
    if (open) throw conflict('You still have an open order. Finish it first.', 'OPEN_ORDER');
    if ((await c.query(`SELECT 1 FROM ads WHERE user_id=$1 AND status <> 'CLOSED' LIMIT 1`, [user.id])).rowCount) throw conflict('Close your ads first (My ads).', 'OPEN_AD');
    const bal = (await c.query('SELECT COALESCE(SUM(available + locked),0)::numeric AS b FROM wallet_balances WHERE user_id=$1', [user.id])).rows[0].b;
    if (Number(bal) > 0) throw conflict('Withdraw all your crypto first (Withdraw).', 'BALANCE');
    await c.query(`UPDATE account_links SET status='ENDED' WHERE (owner_id=$1 OR member_id=$1) AND status <> 'ENDED'`, [user.id]);
    await c.query('UPDATE users SET closed_at=now() WHERE id=$1', [user.id]);
    return { ok: true };
  });
}
