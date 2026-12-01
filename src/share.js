// Share links: ayitip2p.com/a/<ad id>
// People post this link on WhatsApp, Facebook, X, Telegram, TikTok... The page has the preview tags those apps
// read (title, text, picture), then sends the visitor straight to the ad inside the app (/#ad/<id>).
import { config } from './config.js';
import * as ads from './services/ads.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v, d = 2) => Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const usd = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
const PAY = { MONCASH: 'MonCash', NATCASH: 'NatCash', BANK: 'Bank' };
const shortName = (n) => { const [first, ...rest] = String(n || '').trim().split(/\s+/); return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first; };
// Link-preview robots (they read the tags, they are not people opening the link).
const BOT = /bot|crawl|spider|preview|facebookexternalhit|facebookcatalog|whatsapp|telegram|slack|discord|embedly|vkshare|pinterest|linkedin|skype|google-structured|quora/i;

export const siteUrl = () => config.siteUrl;

// The words shown in the preview card. Kreyòl first (the people we serve), English after.
export function shareText(a) {
  const name = a.public_name ? a.owner_name : shortName(a.owner_name);
  const pays = [...new Set((a.pay_names && a.pay_names.length ? a.pay_names : (a.pay_types || [a.pay_type])).map((p) => PAY[p] || p))].join(', ');
  const amt = `${usd(a.remaining)} ${a.asset}`, price = `${money(a.price_htg)} HTG`;
  const title = a.side === 'SELL'
    ? `${name} gen ${amt} pou vann @ ${price} · Ayiti P2P`
    : `${name} bezwen achte ${amt} @ ${price} · Ayiti P2P`;
  const lock = a.side !== 'SELL' ? '' : a.lock_mode === 'MATCH'
    ? ' Vandè a kadnase USDT a lè w kòmande. Peye sèlman apre li kadnase.'
    : ' USDT a deja kadnase. Ou peye sèlman andedan kòmand lan.';
  const desc = `Peman pa ${pays}.` + lock
    + (a.side === 'SELL' ? ` / Buy ${amt} at ${price}. Pay with ${pays}.` : ` / Sell ${amt} at ${price}. Paid by ${pays}.`);
  return { title, desc };
}

export async function shareLinkPage(req, res) {
  const site = siteUrl();
  const a = await ads.getPublicAd(req.params.id).catch(() => null);
  const target = a ? `/#ad/${a.id}` : '/#welcome';
  if (a && a.open && !BOT.test(String(req.headers['user-agent'] || ''))) ads.countLinkView(a.id).catch(() => {});
  const { title, desc } = a && a.open ? shareText(a)
    : { title: 'Ayiti P2P · Achte ak vann USDT ak MonCash, NatCash, bank', desc: 'Anons sa a pa la ankò. Gade lòt anons yo sou Ayiti P2P. / This ad is gone. See the other ads on Ayiti P2P.' };
  const url = `${site}/a/${a ? a.id : esc(req.params.id)}`;
  const img = `${site}/img/share.jpg`;
  res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=120' });
  res.send(`<!doctype html>
<html lang="ht">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Ayiti P2P">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Ayiti P2P">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(img)}">
<meta http-equiv="refresh" content="0;url=${esc(target)}">
<style>body{font-family:Arial,sans-serif;background:#0f6b4f;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center}a{color:#fff;font-weight:700}</style>
</head>
<body><p>Ap louvri Ayiti P2P… / Opening Ayiti P2P…<br><br><a href="${esc(target)}">Klike la a / Click here</a></p></body>
</html>`);
}
