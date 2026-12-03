// Help: the in-app helper answers common questions by itself (in the browser). When it cannot,
// the person writes to the team here. The owner answers from the admin page; the answer shows in the app
// and goes by email when we have one. Each new message also emails the owner, so nothing waits.
import crypto from 'node:crypto';
import { q } from '../db.js';
import { config } from '../config.js';
import { bad, notFound } from '../errors.js';
import { sendEmail } from '../sms.js';

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const ownerEmail = () => String(process.env.ADMIN_EMAIL || '').split(',')[0].trim();
const mail = (to, subject, text) => (to ? sendEmail(to, subject, text).catch((e) => console.error('help email', e.message)) : null);

// A picture of the screen where the person is stuck (PNG, JPG or WEBP, made small in the browser first).
function readImage(image) {
  if (!image) return null;
  const buf = Buffer.from(String(image).replace(/^data:[^,]*,/, ''), 'base64');
  if (!buf.length) return null;
  if (buf.length > 1500000) throw bad('The picture is too big. Try a smaller one.', 'TOO_BIG');
  const mime = buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png'
    : buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff ? 'image/jpeg'
    : buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
  if (!mime) throw bad('Only PNG, JPG or WEBP pictures.', 'FILE_TYPE');
  return { buf, mime, key: crypto.randomBytes(24).toString('base64url') };
}
const imageUrl = (key) => (key ? `${String(config.siteUrl || 'https://ayitip2p.com').replace(/\/$/, '')}/api/help/image/${key}` : null);

export async function ask(user, { message, contact, lang, page, image }) {
  const img = readImage(image);
  message = String(message || '').trim(); contact = String(contact || '').trim().slice(0, 120);
  if (message.length < 5) throw bad('Write your question (a few words).');
  if (message.length > 1500) throw bad('Message is too long (max 1500).');
  if (!user && !EMAIL_RE.test(contact)) throw bad('Write your email so we can answer you.', 'EMAIL');
  const open = (await q(`SELECT COUNT(*)::int n FROM support_tickets WHERE (user_id=$1 OR ($1 IS NULL AND contact=$2)) AND created_at > now() - interval '1 hour'`, [user?.id || null, contact])).rows[0].n;
  if (open >= 5) throw bad('You already sent several messages. Our team will answer soon.');
  const t = (await q(`INSERT INTO support_tickets (user_id, contact, lang, message, page, image, image_mime, image_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, created_at`,
    [user?.id || null, user ? (user.email || user.phone) : contact, ['ht', 'fr', 'en'].includes(lang) ? lang : 'en', message, String(page || '').slice(0, 60),
      img ? img.buf : null, img ? img.mime : null, img ? img.key : null])).rows[0];
  mail(ownerEmail(), 'Ayiti P2P: new help message', `From: ${user ? user.full_name + ' ' + user.phone : contact}\n\n${message}${img ? '\n\nPicture of the screen: ' + imageUrl(img.key) : ''}\n\nAnswer it in your admin page, Ayiti P2P tab, "Help messages".`);
  return { id: t.id, created_at: t.created_at, image: !!img };
}

export async function mine(user) {
  return (await q(`SELECT id, message, reply, status, created_at, replied_at, (image_key IS NOT NULL) AS has_image FROM support_tickets WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20`, [user.id])).rows;
}

export async function list(status = 'OPEN') {
  // The picture itself is not in the list (too heavy): each row carries a link to it.
  const rows = (await q(`SELECT t.id, t.user_id, t.contact, t.lang, t.message, t.page, t.reply, t.replied_by, t.replied_at, t.status, t.created_at, t.image_key,
                          u.full_name, u.phone, u.email FROM support_tickets t LEFT JOIN users u ON u.id=t.user_id
                   WHERE ($1='ALL' OR t.status=$1) ORDER BY t.created_at DESC LIMIT 100`, [status])).rows;
  return rows.map(({ image_key, ...r }) => ({ ...r, image_url: imageUrl(image_key) }));
}

// The picture opens only with its long random key (in the owner's email and admin list).
export async function image(key) {
  const r = (await q('SELECT image, image_mime FROM support_tickets WHERE image_key=$1 AND image IS NOT NULL', [String(key || '')])).rows[0];
  if (!r) throw notFound();
  return { data: r.image, mime: r.image_mime };
}

const SIGN = { ht: '\n\nEkip Ayiti P2P\nhttps://ayitip2p.com', fr: '\n\nL\'équipe Ayiti P2P\nhttps://ayitip2p.com', en: '\n\nThe Ayiti P2P team\nhttps://ayitip2p.com' };
const SUBJ = { ht: 'Ayiti P2P: repons pou kesyon ou', fr: 'Ayiti P2P : réponse à votre question', en: 'Ayiti P2P: answer to your question' };
export async function reply(staff, id, text) {
  text = String(text || '').trim();
  if (text.length < 2) throw bad('Write the answer.');
  const t = (await q(`UPDATE support_tickets SET reply=$2, status='ANSWERED', replied_at=now(), replied_by=$3 WHERE id=$1 RETURNING *`, [id, text, staff.id])).rows[0];
  if (!t) throw notFound();
  const to = t.user_id ? (await q('SELECT email FROM users WHERE id=$1', [t.user_id])).rows[0]?.email : (EMAIL_RE.test(t.contact) ? t.contact : null);
  mail(to, SUBJ[t.lang] || SUBJ.en, `${text}\n\n— ${t.message.slice(0, 300)}${SIGN[t.lang] || SIGN.en}`);
  return { id, status: 'ANSWERED', emailed: !!to };
}

export async function close(id) {
  const r = await q(`UPDATE support_tickets SET status='CLOSED' WHERE id=$1 RETURNING id`, [id]);
  if (!r.rowCount) throw notFound();
  return { id, status: 'CLOSED' };
}
