import { NETWORKS, CHAIN_INFO } from './networks.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const LOGO_DIR = fileURLToPath(new URL('../public/img/pay/', import.meta.url));
let logoCache = null, logoAt = 0;
function payLogos() {
  if (logoCache && Date.now() - logoAt < 60000) return logoCache;
  const out = {};
  try { for (const f of fs.readdirSync(LOGO_DIR)) { const m = /^(moncash|natcash|bank)\.(png|svg|webp|jpg)$/i.exec(f); if (m) out[m[1].toUpperCase()] = 'img/pay/' + f; } } catch {}
  logoCache = out; logoAt = Date.now(); return out;
}
import express from 'express';
import { q, tx } from './db.js';
import { config, isMock, isMockSms } from './config.js';
import * as evm from './escrow-evm.js';
import { auth, needRole, makeToken, checkPhone } from './auth.js';
import * as otp from './services/otp.js';
import { bad, forbidden, notFound, HttpError } from './errors.js';
import crypto from 'node:crypto';
import * as users from './services/users.js';
import * as wallet from './services/wallet.js';
import * as ads from './services/ads.js';
import * as notes from './services/notes.js';
import * as onramp from './services/onramp.js';
import * as links from './services/links.js';
import * as orders from './services/orders.js';
import * as disputes from './services/disputes.js';
import { addBlock } from './services/screening.js';
import * as providers from './services/providers.js';
import * as idcheck from './services/idcheck.js';
import * as help from './services/help.js';
import * as pw from './services/password.js';
import * as biz from './services/business.js';
import * as rates from './services/rates.js';
import * as referrals from './services/referrals.js';
import * as reservations from './services/reservations.js';
import * as bands from './bands.js';
import * as biz2 from './services/entrepreneur.js';
import * as sendq from './services/send.js';
import { readToken } from './auth.js';
import * as insights from './services/insights.js';
import * as cover from './services/cover.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((v) => { if (v !== undefined) res.json(v); }).catch(next);

export const api = express.Router();

api.get('/config', wrap(async () => {
  const live = await bands.refreshBands();
  return {
  escrow_mode: config.escrowMode,
  pay_window_min: config.payWindowMin,
  pay_grace_min: config.payGraceMin,
  fee_rate: config.feeRate,
  owner_no_fee: config.ownerNoFee,
  diaspora_flat: config.diasporaFlat,
  mock_otp: isMockSms() ? '000000' : null,
  code_channel: config.smsProvider === 'email' ? 'email' : 'sms',
  network: config.escrowNetwork,
  // Official logo files, if you add them to public/img/pay/ (moncash.png, natcash.png, bank.png). Otherwise the name is shown.
  pay_logos: payLogos(),
  link_fee: config.linkFeeUsdt,
  networks: Object.entries(NETWORKS).map(([k, v]) => ({ id: k, label: v.label, fee: v.fee, auto: k === config.escrowNetwork })),
  withdraw_fee: isMock() ? (config.withdrawFee || '0') : await evm.liveNetworkFee('withdraw'),
  personal_buy_max: config.personalBuyMax,
  // What the buyer pays per order: the network fee, plus the same again for the cover fund (see services/cover.js).
  ...(await (async () => { const f = await cover.buyerFee(); return { lock_fee: String(Number(f.total)), network_fee: String(Number(f.net)), cover_fee: String(Number(f.cover)) }; })()),
  buyer_strikes: { max: config.buyerStrikeMax, hours: config.buyerStrikeHours, pause_hours: config.buyerBanHours },
  option_c: evm.optionC(), release_window_hours: evm.releaseWindowSec() / 3600,
  bands: { diaspora: live.diaspora, public: live.public, agent_buy: live.agent_buy, casual_sell: live.casual_sell, overseas_min: config.overseasAgentMin, casual_sell_max: config.casualSellMax, bank: live.bank, swap: live.swap, sender: live.sender, business_month: config.businessMonth, agent_month: config.agentMonth },
  match_lock_min: config.matchLockMin,
  site_url: config.siteUrl,
  onramp: onramp.ready() ? { provider: 'transak', test: config.transakEnv === 'STAGING' } : null,
  chain: isMock() ? null : { chain_id: config.evmChainId, contract: config.evmContract, app_wallet: evm.appWalletAddress(),
    tokens: { USDT: config.tokenUsdt, USDC: config.tokenUsdc || null }, decimals: evm.tokenDecimals(),
    label: NETWORKS[config.escrowNetwork]?.label || config.escrowNetwork, ...(CHAIN_INFO[config.escrowNetwork] || {}) },
  terms_version: config.termsVersion,
  departments: users.DEPARTMENTS,
  response_mins: users.RESPONSE_MINS,
  provider_alerts: await providers.alerts(),
  };
}));

api.get('/rates', wrap(async () => {
  const b = await rates.board();
  const live = await bands.refreshBands();
  return { ...b, diaspora: live.diaspora, public: live.public, swap: live.swap };
}));

// ---------- auth ----------
// Ask for a code. Sign up: phone + email. Log in: phone OR email (whichever the person remembers).
api.post('/auth/request-code', otp.ipLimit, wrap(async (req) => {
  const { email, mode } = req.body || {};
  const phone = await whoIs(req.body || {});
  if (mode === 'login' && !(await users.findByPhone(phone))) throw new HttpError(404, 'No account with this phone yet. Create a free account first.', 'NO_ACCOUNT');
  if (mode === 'signup' && (await users.findByPhone(phone))) throw new HttpError(409, 'This phone already has an account. Log in instead.', 'EXISTS');
  return otp.requestCode(phone, mode === 'login' ? undefined : email);
}));
// Log in with an email: find the phone of that account.
async function whoIs({ phone, login }) {
  const v = String(login ?? phone ?? '').trim();
  if (v.includes('@')) {
    const u = (await q('SELECT phone FROM users WHERE lower(email)=lower($1)', [v])).rows[0];
    if (!u) throw new HttpError(404, 'No account with this email yet. Create a free account first.', 'NO_ACCOUNT');
    return u.phone;
  }
  const p = v.replace(/[\s()\-.]/g, '').replace(/^00/, '+');
  checkPhone(p);
  return p;
}

// Signup proves the phone is yours with an SMS code (in test mode the code is not checked).
api.post('/auth/signup', wrap(async (req) => {
  const { full_name, code, accept_terms, password } = req.body || {};
  if (password !== undefined) pw.check(password);
  if (String(req.body?.phone || '').includes('@')) throw bad('Write your phone number here, with the country code.', 'PHONE');
  const phone = await whoIs({ phone: req.body?.phone });
  if (accept_terms !== true) throw bad('You must read and accept the Terms and Conditions to create an account.', 'TERMS');
  const owner = config.adminPhones.includes(phone);
  let proof = null;
  if (!isMockSms() || code !== undefined || owner) proof = await otp.verifyCode(phone, code, owner);
  // Email codes: the email that got the code becomes the account's email.
  const u = await users.signup({ phone, full_name, email: proof?.email || null, accept_terms: true, ref: req.body?.ref, country: req.body?.country });
  if (password) await pw.set(u.id, password);
  await deviceCheck(u, req);
  return { token: makeToken(u.id), user: users.publicUser({ ...u, pw_hash: password ? 'x' : null }) };
}));

api.post('/auth/login', wrap(async (req) => {
  const { code, password } = req.body || {};
  const phone = await whoIs(req.body || {});
  const known = await users.findByPhone(phone);
  if (password !== undefined && password !== '') {
    if (!known) throw new HttpError(404, 'No account with this phone yet. Create a free account first.', 'NO_ACCOUNT');
    await pw.login(known, password); // phone or email + password
    // Staff and owner accounts: a password alone is not enough. The email code is needed too.
    if (known.role !== 'USER') {
      if (!code) {
        // Send a code only if none is waiting already, so the person never gets a pile of different codes.
        if (!(await otp.hasOpenCode(phone))) { try { await otp.requestCode(phone); } catch (e) { if (e.code !== 'OTP_WAIT') throw e; } }
        throw new HttpError(400, 'Staff accounts need the email code too. We sent it to your email. Type it, then press Log in again.', 'NEED_CODE');
      }
      await otp.verifyCode(phone, code, true);
    }
  } else await otp.verifyCode(phone, code, config.adminPhones.includes(phone) || (known && known.role !== 'USER'));
  const u = known;
  if (!u) throw new HttpError(404, 'No account with this phone yet. Create a free account first.', 'NO_ACCOUNT');
  if (u.closed_at) throw forbidden('This account is closed.', 'CLOSED');
  if (u.banned) throw forbidden('Account is frozen or banned.');
  await deviceCheck(u, req);
  // A stolen staff login is worth far more than a stolen customer login, so it dies in 12 hours.
  return { token: makeToken(u.id, u.role === 'USER' ? 7 : 0.5), user: users.publicUser(u) };
}));

// A login from a new kind of device (another phone, computer or browser) sends an alert by SMS/email and
// in the bell, so a stolen account is noticed fast. The first device of an account is just remembered.
function deviceName(req) {
  const ua = String(req.headers['user-agent'] || '');
  const os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'App';
  return os + ' · ' + br;
}
async function deviceCheck(u, req) {
  try {
    const dev = deviceName(req);
    const known = (await q('SELECT device FROM login_devices WHERE user_id=$1', [u.id])).rows.map((r) => r.device);
    await q(`INSERT INTO login_devices (user_id, device) VALUES ($1,$2) ON CONFLICT (user_id, device) DO UPDATE SET last_at=now()`, [u.id, dev]);
    if (known.length && !known.includes(dev))
      await notes.urgent(u.id, 'NEW_DEVICE', `New login on ${dev}. If this was not you, change your password now and write to support. We never ask for your code.`, 'profile');
  } catch (e) { console.error('device check', e.message); }
}

// Forgot the password: the email code proves it is you, then the new password is saved and you are logged in.
api.post('/auth/reset-password', otp.ipLimit, wrap(async (req) => {
  const { code, password } = req.body || {};
  pw.check(password);
  const phone = await whoIs(req.body || {});
  const u = await users.findByPhone(phone);
  if (!u) throw new HttpError(404, 'No account with this phone yet. Create a free account first.', 'NO_ACCOUNT');
  await otp.verifyCode(phone, code, config.adminPhones.includes(phone) || u.role !== 'USER');
  if (u.closed_at) throw forbidden('This account is closed.', 'CLOSED');
  if (u.banned) throw forbidden('Account is frozen or banned.');
  await pw.set(u.id, password);
  await deviceCheck(u, req);
  return { token: makeToken(u.id, u.role === 'USER' ? 7 : 0.5), user: users.publicUser({ ...u, pw_hash: 'x' }) };
}));

// The market is public to look at (so the home page can show live ads). Names are shortened.
api.get('/public/ads', wrap(async (req) => (await ads.listAds({ side: req.query.side === 'BUY' ? 'BUY' : 'SELL', business: req.query.business === '1' })).map((a) => {
  const [first, ...rest] = String(a.owner_name).trim().split(/\s+/);
  return { side: a.side, asset: a.asset, price_htg: a.price_htg, remaining: a.remaining, min_order_htg: a.min_order_htg,
    max_order_htg: a.max_order_htg, pay_type: a.pay_type, pay_types: a.pay_types || [a.pay_type], trades: a.trades, rating: a.rating,
    lock_mode: a.lock_mode, funded: !!a.funded, no_locks: a.no_locks, owner_offline: !!a.owner_offline, owner_back_at: a.owner_back_at || null,
    id_verified: a.id_verified, has_avatar: a.has_avatar, is_business: a.is_business, business_type: a.business_type, agent_kind: a.agent_kind || null, id: a.owner_id, completion_pct: a.completion_pct, avg_release_min: a.avg_release_min,
    owner: a.public_name ? a.owner_name : rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first };
})));

// One ad, for a shared link. Same short name as the market. Works logged in or not.
api.get('/public/ad/:id', wrap(async (req) => {
  const a = await ads.getPublicAd(req.params.id);
  if (!a) throw notFound('This ad does not exist.');
  const { owner_name, public_name, posters, ...rest } = a;
  return { ...rest, pay_types: a.pay_types || [a.pay_type], owner_name: public_name ? owner_name : shortName(owner_name) };
}));

// Public business pages: anyone can look at a trader before buying. Personal names are shortened (Jean B.).
const shortName = (n) => { const [first, ...rest] = String(n).trim().split(/\s+/); return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first; };
api.get('/public/profile/:id', wrap(async (req) => {
  const p = await users.publicProfile(req.params.id);
  return { ...p, name: p.public_name ? p.name : shortName(p.name) };
}));
api.get('/public/poster/:id', wrap(async (req, res) => {
  const a = /^[0-9a-f-]{36}$/.test(req.params.id) ? await users.getPoster(req.params.id) : null;
  if (!a) { res.status(404).end(); return; }
  res.set('Content-Type', a.mime).set('Cache-Control', 'public, max-age=3600').send(a.data);
}));

// Profile pictures are public (they are shown on ads).
api.get('/avatar/:id', wrap(async (req, res) => {
  const a = /^[0-9a-f-]{36}$/.test(req.params.id) ? await users.getAvatar(req.params.id) : null;
  if (!a) { res.status(404).end(); return; }
  res.set('Content-Type', a.avatar_mime).set('Cache-Control', 'public, max-age=300').send(a.avatar);
}));

api.get('/cover/:id', wrap(async (req, res) => {
  const a = /^[0-9a-f-]{36}$/.test(req.params.id) ? await users.getCover(req.params.id) : null;
  if (!a) { res.status(404).end(); return; }
  res.set('Content-Type', a.cover_mime).set('Cache-Control', 'public, max-age=300').send(a.cover);
}));

// Page events for the owner insights (logged in or not). Small, and never fails the page.
api.post('/t', wrap(async (req) => {
  const h = req.headers.authorization || '', tk = h.startsWith('Bearer ') ? readToken(h.slice(7)) : null;
  return insights.track(tk ? tk.uid : null, req.body || {});
}));

// Help: anyone can write to the team (logged in or not). Logged in = we know who it is.
api.get('/help/image/:key', async (req, res, next) => {
  try {
    const f = await help.image(req.params.key);
    res.set({ 'Content-Type': f.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.send(f.data);
  } catch (e) { next(e); }
});
api.post('/help/ask', otp.ipLimit, wrap(async (req) => {
  const h = req.headers.authorization || '', tk = h.startsWith('Bearer ') ? readToken(h.slice(7)) : null;
  const user = tk ? (await q('SELECT * FROM users WHERE id=$1 AND NOT banned AND (tokens_after IS NULL OR tokens_after <= to_timestamp($2::double precision / 1000))', [tk.uid, Number(tk.iat) || 0])).rows[0] : null;
  return help.ask(user || null, req.body || {});
}));

// One click in a new-ad email stops those emails (no login needed: the link has a random key per person).
api.get('/alerts/off', wrap(async (req, res) => {
  const done = await notes.stopByKey(req.query.k);
  res.type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ayiti P2P</title>
<body style="font-family:Arial,sans-serif;max-width:520px;margin:15vh auto;padding:0 16px;line-height:1.5;color:#14211c">
<h2>${done ? 'Ou p ap resevwa imèl nouvo anons ankò. · You will not get new-ad emails any more.' : 'Lyen sa a pa bon. · This link is not valid.'}</h2>
<p>${done ? 'Ou ka limen yo ankò nan Pwofil. · You can switch them back on in Profile.' : ''}</p><p><a href="/#home">Ayiti P2P</a></p></body>`);
}));

// Everything below needs login.
// Someone opened an invite link (?ref=CODE): count it for the inviter's dashboard. The page sends it once per browser.
api.post('/ref/click', wrap(async (req) => {
  const code = String(req.body?.code || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toUpperCase();
  if (code) await q('UPDATE users SET ref_clicks = ref_clicks + 1 WHERE ref_code=$1', [code]);
  return { ok: true };
}));

// Wallet-app handoff: the page opened inside Binance Wallet trades a one-time code for a login (10 minutes, one use).
api.post('/auth/handoff/redeem', wrap(async (req) => {
  const code = String(req.body?.code || '');
  if (!/^[a-f0-9]{48}$/.test(code)) throw bad('This link is not valid any more. Log in.', 'HANDOFF');
  const r = await q(`UPDATE login_handoffs SET used_at=now() WHERE code=$1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`, [code]);
  if (!r.rowCount) throw bad('This link is not valid any more. Log in.', 'HANDOFF');
  return { token: makeToken(r.rows[0].user_id) };
}));

// The send calculator on the public page (no login): no balance is counted.
api.get('/quote', wrap(async (req) => { insights.calc(null, req.query.usd); return sendq.quote(req.query.usd, null); }));

api.use(auth);

// ---------- notifications (the bell) and new-ad emails ----------
api.get('/notes', wrap(async (req) => notes.list(req.user)));
api.get('/notes/count', wrap(async (req) => ({ unread: await notes.unread(req.user) })));
api.post('/notes/seen', wrap(async (req) => notes.seen(req.user)));
api.put('/me/alerts', wrap(async (req) => notes.setAlerts(req.user, req.body?.on === true)));

api.post('/me/away', wrap(async (req) => reservations.setAway(req.user, req.body || {})));
api.get('/reservations', wrap(async (req) => reservations.mine(req.user)));
api.get('/reservations/on-my-ads', wrap(async (req) => reservations.onMyAds(req.user)));
api.post('/ads/:id/reserve', wrap(async (req) => reservations.reserve(req.user, req.params.id, req.body || {})));
api.delete('/reservations/:id', wrap(async (req) => reservations.cancel(req.user, req.params.id)));
api.get('/referral', wrap(async (req) => referrals.mine(req.user)));
api.post('/referral/join', wrap(async (req) => referrals.join(req.user)));
api.get('/me', wrap(async (req) => ({
  user: users.publicUser(req.user),
  biz: await biz2.state(req.user),
  wallet: await wallet.balances({ query: q }, req.user.id),
  wallets: (await q('SELECT addr, name FROM user_wallets WHERE user_id=$1 ORDER BY created_at', [req.user.id])).rows
    .map((w) => ({ ...w, active: !!req.user.wallet_addr && w.addr.toLowerCase() === req.user.wallet_addr.toLowerCase() })),
  payment_methods: [...(await users.myPaymentMethods(req.user.id)).filter((p) => !p.is_receiver && p.active !== false), ...(await links.linkedAccounts(req.user.id))],
})));
// Gasless withdraw on the real chain: get the message to sign, then send the signature. The app pays the gas.
api.get('/wallet/withdraw-typed-data', wrap(async (req) => {
  if (isMock()) throw bad('Only needed on a real chain.');
  const asset = String(req.query.asset || 'USDT').toUpperCase();
  if (!['USDT', 'USDC'].includes(asset)) throw bad('Asset must be USDT or USDC.');
  return evm.withdrawPrep(req.user.id, asset, req.query.amount, req.query.to, req.query.from);
}));
api.post('/wallet/withdraw-gasless', wrap(async (req) => {
  if (isMock()) throw bad('Only needed on a real chain.');
  const b = req.body || {}, asset = String(b.asset || 'USDT').toUpperCase();
  if (!['USDT', 'USDC'].includes(asset)) throw bad('Asset must be USDT or USDC.');
  return evm.relayWithdraw(req.user.id, asset, String(b.amount), b.to, Number(b.deadline), String(b.signature || ''), b.from);
}));
api.get('/me/wallet-link-message', wrap(async (req) => ({ message: evm.linkMessage(req.user.id) })));
api.put('/me/wallet-address', wrap(async (req) => users.setWallet(req.user, req.body?.wallet_addr, req.body?.signature, req.body?.name)));
// Several wallets: list them, rename one, pick the one to use, remove one that is empty.
api.get('/me/wallets', wrap(async (req) => users.listWallets(req.user)));
api.put('/me/wallets/:addr', wrap(async (req) => {
  const b = req.body || {};
  if (b.name !== undefined) await users.renameWallet(req.user, req.params.addr, b.name);
  if (b.use === true) await users.useWallet(req.user, req.params.addr);
  return { ok: true };
}));
api.delete('/me/wallets/:addr', wrap(async (req) => users.removeWallet(req.user, req.params.addr)));

// ---------- KYC + payment accounts ----------
api.get('/kyc/me', wrap(async (req) => users.kycState(req.user)));
api.post('/kyc/file/:kind', wrap(async (req) => users.addKycFile(req.user, String(req.params.kind).toUpperCase(), req.body)));
api.post('/kyc', wrap(async (req) => users.submitKyc(req.user, req.body || {})));
api.get('/links', wrap(async (req) => links.list(req.user)));
api.post('/links', wrap(async (req) => links.invite(req.user, req.body || {})));
api.post('/links/:id/accept', wrap(async (req) => links.accept(req.user, req.params.id, req.body || {})));
api.post('/links/:id/end', wrap(async (req) => links.end(req.user, req.params.id)));
// one-time fee for an extra receiving account (real money): get the message to sign, then send the signature
api.get('/links/:id/pay-typed-data', wrap(async (req) => links.payPrep(req.user, req.params.id)));
api.post('/links/:id/pay', wrap(async (req) => links.pay(req.user, req.params.id, req.body || {})));
api.get('/links/to-check', wrap(async (req) => links.toCheck(req.user)));
api.post('/links/to-check/:orderId', wrap(async (req) => links.answer(req.user, req.params.orderId, req.body?.received === true)));
api.post('/onramp/transak', wrap(async (req) => onramp.widgetUrl(req.user, req.ip, req.body || {})));
api.put('/me/payout', wrap(async (req) => users.setPayout(req.user, req.body || {})));
api.post('/me/close', wrap(async (req) => users.closeAccount(req.user)));
api.get('/help/mine', wrap(async (req) => help.mine(req.user)));
api.post('/me/password', wrap(async (req) => pw.change(req.user, req.body || {})));
// Commercial Sellers (businesses): apply, see the status, go back to a personal account.
api.post('/me/business', wrap(async (req) => biz.apply(req.user, req.body || {})));
api.post('/me/business/fee', wrap(async (req) => biz.payMonth(req.user)));
api.post('/me/book', wrap(async (req) => users.setBook(req.user, req.body?.book)));
api.delete('/me/business', wrap(async (req) => biz.leave(req.user)));
// Make the one-time code. Staff accounts do not get one: they log in the normal way (password and email code).
api.post('/auth/handoff', wrap(async (req) => {
  if (['ADMIN', 'AGENT'].includes(req.user.role)) throw forbidden('Staff accounts log in inside the wallet app the normal way.', 'HANDOFF_STAFF');
  const code = crypto.randomBytes(24).toString('hex');
  await q(`DELETE FROM login_handoffs WHERE expires_at < now() - interval '1 day'`);
  await q(`INSERT INTO login_handoffs (code, user_id, expires_at) VALUES ($1,$2, now() + interval '10 minutes')`, [code, req.user.id]);
  return { code };
}));
api.put('/me/survey', wrap(async (req) => users.setSurvey(req.user, req.body || {})));
api.put('/me/agent', wrap(async (req) => users.setAgent(req.user, req.body || {})));
api.get('/send/quote', wrap(async (req) => { insights.calc(req.user.id, req.query.usd); return sendq.quote(req.query.usd, req.user); }));
api.post('/wallet/gas', wrap(async (req) => sendq.gas(req.user)));
api.put('/me/about', wrap(async (req) => users.setAbout(req.user, req.body || {})));
api.put('/me/photo', wrap(async (req) => users.setPhoto(req.user, req.body?.avatar)));
api.put('/me/profile', wrap(async (req) => users.setProfile(req.user, req.body || {})));
api.post('/me/accept-terms', wrap(async (req) => users.acceptTerms(req.user)));
api.post('/me/posters', wrap(async (req) => users.addPoster(req.user, req.body || {})));
api.delete('/me/posters/:id', wrap(async (req) => users.removePoster(req.user, req.params.id)));
api.post('/payment-methods', wrap(async (req) => users.addPaymentMethod(req.user, req.body || {})));
api.get('/payment-methods', wrap(async (req) => users.myPaymentMethods(req.user.id)));
api.post('/payment-methods/:id/remove', wrap(async (req) => users.removePaymentMethod(req.user, req.params.id)));

// ---------- wallet (mock only) ----------
api.post('/wallet/dev-deposit', wrap(async (req) => {
  if (!isMock()) throw forbidden('Fake deposits only work in MOCK mode.');
  const { asset = 'USDT', amount } = req.body || {};
  if (!['USDT', 'USDC'].includes(asset) || !/^\d+(\.\d+)?$/.test(String(amount)) || Number(amount) <= 0) throw bad('Bad asset or amount.');
  if (Number(amount) > 100000) throw bad('Max 100000 per fake deposit.');
  await tx((c) => wallet.credit(c, req.user.id, asset, String(amount)));
  return wallet.balances({ query: q }, req.user.id);
}));

// ---------- ads ----------
api.get('/ads', wrap(async (req) => ads.listAds(req.query, req.user)));
api.get('/my/ads', wrap(async (req) => ads.myAds(req.user.id)));
api.post('/ads', wrap(async (req) => ads.createAd(req.user, req.body || {})));
api.put('/ads/:id', wrap(async (req) => ads.updateAd(req.user, req.params.id, req.body || {})));
api.post('/ads/:id/status', wrap(async (req) => ads.setAdStatus(req.user, req.params.id, req.body?.status)));

// ---------- orders ----------
api.post('/orders', wrap(async (req) => orders.createOrder(req.user, req.body || {})));
api.get('/orders', wrap(async (req) => orders.myOrders(req.user.id)));
api.get('/orders/:id', wrap(async (req) => orders.getOrderView(req.user, req.params.id)));
api.post('/orders/:id/paid', wrap(async (req) => orders.markPaid(req.user, req.params.id, req.body || {})));
api.post('/orders/:id/cancel', wrap(async (req) => orders.buyerCancel(req.user, req.params.id)));
api.post('/orders/:id/lock', wrap(async (req) => orders.sellerLock(req.user, req.params.id, req.body || {})));
// Option C: what the seller (lock), the buyer ("I paid") or either person (dispute) signs in their wallet.
api.get('/orders/:id/typed-data/:kind', wrap(async (req) => {
  if (isMock()) throw bad('Only needed on a real chain.');
  const kind = req.params.kind;
  if (!['lock', 'claim', 'dispute'].includes(kind)) throw bad('Unknown signature.');
  const o = await orders.getOrderRaw(req.params.id);
  if (!o || (o.buyer_id !== req.user.id && o.seller_id !== req.user.id)) throw notFound('Order not found.');
  if (kind === 'lock' && o.seller_id !== req.user.id) throw forbidden('Only the seller locks.');
  if (kind === 'claim' && o.buyer_id !== req.user.id) throw forbidden('Only the buyer says "I paid".');
  // Long enough for the app to send it again if the network is busy.
  const now = await evm.chainNow();   // the chain's clock judges these times
  const deadline = now + (kind === 'lock' ? 3 * 86400 : 7 * 86400);
  // Lock: the buyer may say "I paid" until the pay time ends, plus the grace time, plus a little time to reach the chain.
  const payBy = kind === 'lock' ? now + (config.payWindowMin + config.payGraceMin + config.claimBufferMin + 10) * 60 : undefined;
  const t = await evm.orderTypedData(o, kind, deadline, payBy);
  const signer = kind === 'lock' ? t.signer : kind === 'claim' ? o.buyer_addr : (o.seller_id === req.user.id ? o.seller_addr : o.buyer_addr);
  const name = signer ? (await q('SELECT name FROM user_wallets WHERE lower(addr)=lower($1)', [signer])).rows[0]?.name || null : null;
  return { domain: t.domain, types: t.types, primaryType: t.primaryType, value: t.value, deadline, pay_by: payBy, signer, signer_name: name };
}));
api.get('/orders/:id/release-typed-data', wrap(async (req) => {
  if (isMock()) throw bad('Only needed on a real chain.');
  const o = await orders.getOrderRaw(req.params.id);
  if (o.seller_id !== req.user.id) throw forbidden('Only the seller can release.');
  const deadline = Math.floor(Date.now() / 1000) + 3 * 86400; // the seller signs this
  // The wallet that must sign: the one the order was locked with (maybe not the wallet in use now).
  const signer = await evm.orderSeller(o);
  const name = (await q('SELECT name FROM user_wallets WHERE lower(addr)=lower($1)', [signer])).rows[0]?.name || null;
  return { ...evm.releaseTypedData(o, deadline), deadline, signer, signer_name: name };
}));
api.post('/orders/:id/confirm', wrap(async (req) => orders.sellerConfirm(req.user, req.params.id, req.body || {})));
api.post('/orders/:id/dispute', wrap(async (req) => orders.openDispute(req.user, req.params.id, req.body?.reason, req.body || {})));
api.get('/orders/:id/chat', wrap(async (req) => orders.getChat(req.user, req.params.id)));
api.post('/orders/:id/chat', wrap(async (req) => orders.postChat(req.user, req.params.id, req.body?.body)));
api.post('/orders/:id/rate', wrap(async (req) => orders.rate(req.user, req.params.id, req.body?.stars, req.body?.comment)));
api.post('/orders/:id/eta', wrap(async (req) => orders.setEta(req.user, req.params.id, req.body?.minutes)));
api.post('/orders/:id/delay', wrap(async (req) => orders.payDelay(req.user, req.params.id)));
api.post('/orders/:id/report', wrap(async (req) => orders.report(req.user, req.params.id, req.body || {})));
api.post('/orders/:id/evidence', wrap(async (req) => disputes.addEvidence(req.user, req.params.id, req.body || {})));
api.post('/orders/:id/evidence/upload', wrap(async (req) => disputes.addUpload(req.user, req.params.id, req.body || {})));
api.get('/evidence/:id/file', async (req, res, next) => {
  try {
    const f = await disputes.openUpload(req.user, req.params.id);
    res.set({ 'Content-Type': f.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.send(f.data);
  } catch (e) { next(e); }
});

// ---------- staff ----------
// Every change a staff member makes is written down: who, what, on which record, from where, and
// whether it worked. If an account is ever stolen or misused, this is how we find out what it did.
const realIp = (req) => { const cf = String(req.headers['cf-connecting-ip'] || '').trim(); return /^[0-9a-f.:]{3,45}$/i.test(cf) ? cf : (req.ip || 'x'); };
const staffLog = (req, res, next) => {
  if (req.method === 'GET' || req.method === 'OPTIONS') return next();
  res.on('finish', () => {
    q(`INSERT INTO staff_actions (staff_id, role, method, path, status, ip) VALUES ($1,$2,$3,$4,$5,$6)`,
      [req.user.id, req.user.role, req.method, (req.baseUrl + req.path).slice(0, 300), res.statusCode, realIp(req).slice(0, 45)])
      .catch((e) => console.error('staff log', e.message));
  });
  next();
};
const staff = express.Router();
staff.use(needRole('AGENT', 'ADMIN'), staffLog);
staff.get('/kyc', wrap(async (req) => users.listKyc(req.query.status || 'PENDING')));
staff.get('/kyc/:id/file/:kind', wrap(async (req, res) => {
  const f = await users.kycFile(req.params.id, String(req.params.kind).toUpperCase());
  res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; sandbox" }).send(f.data);
}));
staff.get('/agents', wrap(async (req) => users.listAgents(req.query.status || 'PENDING')));
staff.get('/agents/:id/doc', wrap(async (req, res) => {
  const f = await users.agentDocFile(req.params.id);
  res.set({ 'Content-Type': f.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox" }).send(f.data);
}));
staff.post('/agents/:id/decision', wrap(async (req) => users.decideAgent(req.user, req.params.id, !!req.body?.approve, req.body?.note)));
staff.post('/kyc/:id/recheck', wrap(async (req) => idcheck.recheck(req.params.id)));
staff.post('/kyc/:id/decision', wrap(async (req) => users.decideKyc(req.user, req.params.id, !!req.body?.approve, { useIdName: req.body?.use_id_name === true })));
staff.post('/payment-methods/:id/verify', wrap(async (req) => users.setPaymentVerified(req.params.id, req.body?.verified !== false)));
staff.get('/disputes', wrap(async (req) => disputes.queue(req.query.status || 'OPEN')));
staff.get('/disputes/:id', wrap(async (req) => disputes.detail(req.params.id)));
staff.post('/disputes/:id/vote', wrap(async (req) => disputes.vote(req.user, req.params.id, req.body || {})));
staff.get('/screening-hits', wrap(async () => (await q(
  `SELECT h.*, u.phone, u.full_name FROM screening_hits h JOIN users u ON u.id=h.user_id WHERE NOT h.resolved ORDER BY h.created_at`)).rows));
api.use('/staff', staff);

const admin = express.Router();
admin.use(needRole('ADMIN'), staffLog);
admin.get('/staff-actions', wrap(async () => (await q(`SELECT a.created_at, u.full_name AS staff, a.role, a.method, a.path, a.status, a.ip FROM staff_actions a JOIN users u ON u.id=a.staff_id ORDER BY a.created_at DESC LIMIT 300`)).rows));
admin.get('/referrals', wrap(async () => referrals.listForOwner()));
admin.post('/referrals/:referrerId/paid', wrap(async (req) => referrals.markPaid(req.user, req.params.referrerId)));
// Commercial Seller requests
admin.get('/business', wrap(async (req) => biz.list(String(req.query.status || 'PENDING').toUpperCase())));
admin.post('/business/:id', wrap(async (req) => biz.decide(req.user, req.params.id, req.body || {})));
// help messages from users
admin.get('/help', wrap(async (req) => help.list(String(req.query.status || 'OPEN').toUpperCase())));
admin.post('/help/:id/reply', wrap(async (req) => help.reply(req.user, req.params.id, req.body?.reply)));
admin.post('/help/:id/close', wrap(async (req) => help.close(req.params.id)));
// automatic ID check: on/off switch, what the robot approved, undo
admin.get('/idcheck', wrap(async () => ({ ...(await idcheck.settings()), recent: await idcheck.recentAuto(20) })));
admin.post('/idcheck', wrap(async (req) => idcheck.setSettings({ auto_approve: !!req.body?.auto_approve })));
admin.post('/idcheck/run', wrap(async () => ({ done: await idcheck.runQueue(1) })));
admin.post('/kyc/:id/undo', wrap(async (req) => idcheck.undoAuto(req.user, req.params.id)));
admin.get('/limits', wrap(async () => (await q('SELECT * FROM tier_limits ORDER BY tier')).rows));
admin.put('/limits/:tier', wrap(async (req) => {
  const { max_order_htg, max_daily_htg, max_open_orders } = req.body || {};
  const r = await q(
    `UPDATE tier_limits SET max_order_htg=$2, max_daily_htg=$3, max_open_orders=$4 WHERE tier=$1 RETURNING *`,
    [req.params.tier, max_order_htg, max_daily_htg, max_open_orders]);
  if (!r.rowCount) throw notFound();
  return r.rows[0];
}));
admin.get('/users', wrap(async (req) => (await q(
  `SELECT u.id, u.phone, u.full_name, u.display_name, u.role, u.tier, u.banned, u.strikes, u.created_at,
          (SELECT COUNT(*)::int FROM orders o WHERE o.buyer_id=u.id OR o.seller_id=u.id) AS orders
     FROM users u WHERE u.id <> $2 AND ($1 = '' OR u.phone ILIKE '%' || $1 || '%' OR u.full_name ILIKE '%' || $1 || '%' OR u.display_name ILIKE '%' || $1 || '%')
    ORDER BY u.created_at DESC LIMIT 100`, [String(req.query.q || '').trim().slice(0, 60), config.platformUserId])).rows));
admin.post('/users/:id/ban', wrap(async (req) => {
  const t = (await q('SELECT role FROM users WHERE id=$1', [req.params.id])).rows[0];
  if (!t) throw notFound();
  if (req.params.id === req.user.id || req.params.id === config.platformUserId || t.role === 'ADMIN') throw forbidden('You cannot ban this account.'); await users.setBanned(req.params.id, true, req.body?.reason); return { ok: true }; }));
admin.post('/users/:id/unban', wrap(async (req) => { await users.setBanned(req.params.id, false); return { ok: true }; }));
admin.post('/users/:id/tier', wrap(async (req) => {
  const t = Number(req.body?.tier);
  if (![0, 1, 2, 3].includes(t)) throw bad('Tier must be 0 to 3.');
  await q('UPDATE users SET tier=$2 WHERE id=$1', [req.params.id, t]);
  return { ok: true };
}));
admin.get('/blocklist', wrap(async () => (await q('SELECT * FROM blocklist ORDER BY created_at DESC LIMIT 500')).rows));
admin.post('/blocklist', wrap(async (req) => {
  const { kind, value, reason } = req.body || {};
  if (!['PHONE', 'WALLET', 'PAY_ACCOUNT', 'NAME'].includes(kind) || !value) throw bad('Need kind and value.');
  await tx((c) => addBlock(c, kind, value, reason));
  return { ok: true };
}));
admin.post('/screening-hits/:id/resolve', wrap(async (req) => {
  const clear = !!req.body?.clear;
  await tx(async (c) => {
    const h = (await c.query('UPDATE screening_hits SET resolved=true, resolved_by=$2 WHERE id=$1 RETURNING *', [req.params.id, req.user.id])).rows[0];
    if (!h) throw notFound();
    if (clear) await c.query('UPDATE users SET banned=false WHERE id=$1', [h.user_id]); // cleared after review
  });
  return { ok: true };
}));
// Sanctions lists: what was downloaded, when, and any error; "refresh now" downloads and re-checks everyone.
admin.get('/sanctions', wrap(async () => {
  const s = await import('./services/sanctions.js');
  return { sources: await s.status(), open_hits: (await q('SELECT COUNT(*)::int n FROM screening_hits WHERE NOT resolved')).rows[0].n };
}));
admin.post('/sanctions/refresh', wrap(async () => { const s = await import('./services/sanctions.js'); return (await s.dailyTick(true)) || { busy: true }; }));
admin.get('/reconcile', wrap(async () => (isMock() ? { mock: true } : evm.reconcile())));
admin.get('/chain-status', wrap(async () => (isMock() ? { mock: true } : evm.chainStatus())));
// ---- owner dashboard (maxmaserati.com/admin) ----
const started = new Date();
admin.get('/overview', wrap(async () => {
  const one = async (sql, a = []) => (await q(sql, a)).rows[0];
  const [u, o, money, wal, ads, disp] = await Promise.all([
    one(`SELECT COUNT(*) FILTER (WHERE id <> $1)::int total, COUNT(*) FILTER (WHERE tier >= 1 AND id <> $1)::int verified,
                COUNT(*) FILTER (WHERE created_at > now() - interval '7 days' AND id <> $1)::int new_7d, COUNT(*) FILTER (WHERE banned)::int banned,
                (SELECT COUNT(*)::int FROM kyc WHERE status='PENDING') kyc_pending FROM users`, [config.platformUserId]),
    one(`SELECT COUNT(*) FILTER (WHERE state IN ('ORDER_CREATED','AWAITING_PAYMENT','PAID_CLAIMED','DISPUTED','RELEASING','REFUNDING'))::int open,
                COUNT(*) FILTER (WHERE state='PAID_CLAIMED')::int waiting_release,
                COUNT(*) FILTER (WHERE state='COMPLETED' AND updated_at > now() - interval '1 day')::int done_24h,
                COUNT(*) FILTER (WHERE state='COMPLETED' AND updated_at > now() - interval '7 days')::int done_7d,
                COUNT(*) FILTER (WHERE state='COMPLETED')::int done_all FROM orders`),
    one(`SELECT COALESCE(SUM(total_htg) FILTER (WHERE updated_at > now() - interval '7 days'),0)::text htg_7d,
                COALESCE(SUM(amount) FILTER (WHERE updated_at > now() - interval '7 days'),0)::text usd_7d,
                COALESCE(SUM(total_htg),0)::text htg_all, COALESCE(SUM(amount),0)::text usd_all FROM orders WHERE state='COMPLETED'`),
    one(`SELECT COALESCE(SUM(locked) FILTER (WHERE user_id <> $1),0)::text locked, COALESCE(SUM(available) FILTER (WHERE user_id <> $1),0)::text available,
                COALESCE(SUM(available) FILTER (WHERE user_id = $1),0)::text fees FROM wallet_balances`, [config.platformUserId]),
    one(`SELECT COUNT(*) FILTER (WHERE status='ACTIVE' AND side='SELL')::int sell, COUNT(*) FILTER (WHERE status='ACTIVE' AND side='BUY')::int buy,
                (SELECT MIN(price_htg)::text FROM ads WHERE status='ACTIVE' AND side='SELL' AND remaining > 0) best_sell,
                (SELECT MAX(price_htg)::text FROM ads WHERE status='ACTIVE' AND side='BUY' AND remaining > 0) best_buy FROM ads`),
    one(`SELECT COUNT(*) FILTER (WHERE status='OPEN')::int open, COUNT(*)::int total FROM disputes`)]);
  const daily = (await q(`SELECT to_char(d, 'YYYY-MM-DD') AS day, COALESCE(SUM(o.total_htg),0)::text AS htg, COUNT(o.id)::int AS n
      FROM generate_series(current_date - 29, current_date, interval '1 day') d
      LEFT JOIN orders o ON o.state='COMPLETED' AND o.updated_at::date = d::date GROUP BY d ORDER BY d`)).rows;
  return { users: u, orders: o, volume: money, wallets: wal, ads, disputes: disp, daily,
    server: { escrow_mode: config.escrowMode, sms: config.smsProvider, network: config.escrowNetwork,
      fee_rate: config.feeRate, commit: (process.env.RENDER_GIT_COMMIT || '').slice(0, 7) || null, started_at: started, owner_code_set: /^\d{6}$/.test(config.adminLoginCode) } };
}));
admin.get('/insights', wrap(async () => insights.insights()));
admin.get('/growth', wrap(async () => { const g = await import('./owner/growth-plan.js'); return { market: g.market, plan: g.plan }; }));
admin.post('/nudge', wrap(async (req) => insights.nudge(req.user, req.body?.group, req.body?.message)));
admin.get('/orders', wrap(async (req) => (await q(
  `SELECT o.id, o.state, o.asset, o.amount::text, o.total_htg::text, o.price_htg::text, o.created_at, o.updated_at, o.pay_reference,
          COALESCE(b.display_name, b.full_name) buyer, COALESCE(s.display_name, s.full_name) seller, pm.type pay_type
     FROM orders o JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id LEFT JOIN payment_methods pm ON pm.id=o.payment_method_id
    WHERE ($1 = '' OR o.state::text = $1) ORDER BY o.created_at DESC LIMIT 200`, [String(req.query.state || '')])).rows));
admin.get('/ads', wrap(async () => (await q(
  `SELECT a.id, a.side, a.asset, a.price_htg::text, a.remaining::text, a.total_amount::text, a.status, a.created_at,
          COALESCE(a.pay_types, ARRAY[a.pay_type::text]) pay_types, COALESCE(u.display_name, u.full_name) owner, u.phone
     FROM ads a JOIN users u ON u.id=a.user_id WHERE a.status <> 'CLOSED' ORDER BY a.side, a.price_htg LIMIT 300`)).rows));
admin.post('/ads/:id/status', wrap(async (req) => ads.setAdStatus(req.user, req.params.id, req.body?.status)));
admin.post('/run-timers', wrap(async () => orders.runTimers()));
// MonCash / NatCash / bank outage switch, and reports about finished orders (for example a reversed payment).
admin.get('/providers', wrap(async () => (await q('SELECT provider, down, note, updated_at FROM provider_status ORDER BY provider')).rows));
admin.post('/providers', wrap(async (req) => providers.set(req.user, req.body || {})));
admin.get('/reports', wrap(async () => (await q(
  `SELECT r.id, r.order_id, r.kind, r.note, r.status, r.created_at, COALESCE(u.display_name, u.full_name) AS reporter, u.phone,
          o.amount, o.asset, o.total_htg, o.buyer_id, o.seller_id
     FROM order_reports r JOIN users u ON u.id=r.reporter_id JOIN orders o ON o.id=r.order_id
    ORDER BY (r.status='OPEN') DESC, r.created_at DESC LIMIT 200`)).rows));
admin.post('/reports/:id/close', wrap(async (req) => { await q(`UPDATE order_reports SET status='CLOSED' WHERE id=$1`, [req.params.id]); return { ok: true }; }));
api.use('/admin', admin);
