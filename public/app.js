'use strict';
// ---------- tiny helpers ----------
const $ = (s) => document.querySelector(s);
try { const r = new URLSearchParams(location.search).get('ref'); if (r) { const c = r.replace(/[^A-Za-z0-9]/g, '').slice(0, 12); localStorage.setItem('ref', c);
  if (!localStorage.getItem('refClick:' + c)) { localStorage.setItem('refClick:' + c, '1'); fetch('/api/ref/click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c }) }).catch(() => {}); } } } catch {} // invited by a friend: count the click once
let lang = (() => { try { return localStorage.getItem('lang'); } catch { return null; } })() || 'ht'; // Kreyòl first: this is for Haiti
const t = (s) => (window.I18N[lang] && window.I18N[lang][s]) || s;
const tf = (s, map) => Object.entries(map || {}).reduce((a, [k, v]) => a.split('{' + k + '}').join(String(v)), t(s));
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}
const money = (v, d = 2) => Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const usd = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 6 });
const usd2 = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });

let toastTimer;
function toast(msg, err) {
  const el = $('#toast'); el.textContent = msg; el.className = 'toast' + (err ? ' err' : ''); el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (el.hidden = true), 4500);
}

let token = localStorage.getItem('token') || null;
let me = null, cfg = {};
async function api(method, path, body) {
  const r = await fetch('/api' + path, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && token) { logout(); }
    throw Object.assign(new Error(j.error || 'Error ' + r.status), { code: j.code });
  }
  return j;
}
// What a buyer pays for the whole ad. No range: one clear number.
const adTotal = (a) => money(Number(a.remaining) * Number(a.price_htg), 0) + ' HTG' + (a.allow_split === false ? ' · ' + t('All at once') : '');
const act = (fn) => async () => { try { await fn(); } catch (e) { if (e && e.code === 'ABOUT_MISSING') aboutModal(); else toast(e.message, true); } };

// Every buyer gives country, city and date of birth once, before the first order.
function aboutModal(after) {
  const u = (me && me.user) || {};
  const co = h('input', { value: u.addr_country || '', maxlength: 60, placeholder: t('Country, e.g. Haiti'), autocomplete: 'country-name' });
  const ci = h('input', { value: u.addr_city || '', maxlength: 60, placeholder: t('City, e.g. Delmas'), autocomplete: 'address-level2' });
  const maxD = new Date(); maxD.setFullYear(maxD.getFullYear() - 18);
  const bd = h('input', { type: 'date', value: u.birth_date || '', max: maxD.toISOString().slice(0, 10) });
  modal(t('About you'), h('div', {},
    h('p', { class: 'mute' }, t('Before you buy or sell, we need to know you a little. Write it once.')),
    h('label', {}, t('Country')), co, h('label', {}, t('City')), ci, h('label', {}, t('Date of birth')), bd),
    [{ label: t('Cancel') }, { label: t('Save'), cls: 'good', run: async () => {
      await api('PUT', '/me/about', { country: co.value, city: ci.value, birth_date: bd.value });
      me = await api('GET', '/me'); toast(t('Saved. Now you can continue.')); if (after) after(); else route(); } }]);
}

function logout() { token = null; localStorage.removeItem('token'); me = null; route(); }

// ---------- router ----------
let timer = null;
const stopTimer = () => { clearInterval(timer); timer = null; };
// Go to a page. Same page again = redraw it (fresh data).
function go(hash) { if (location.hash.slice(1) === hash) route(); else location.hash = hash; }
window.addEventListener('hashchange', route);
$('#lang').value = lang;
$('#lang').addEventListener('change', (e) => { lang = e.target.value; localStorage.setItem('lang', lang); window.HelpBot && HelpBot.reset(); route(); });

// ---------- page events for the owner insights (page shown, time on it, a few clicks) ----------
// A random visitor id, the page name, and the logged-in person. Sent in small batches; never blocks the app.
const TK = { q: [], page: null, since: 0, timer: null };
const tkAnon = (() => { try { let a = localStorage.getItem('tkA'); if (!a) { a = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('tkA', a); } return a; } catch { return 'x'; } })();
function tkFlush(beacon) {
  if (!TK.q.length) return;
  const body = JSON.stringify({ a: tkAnon, e: TK.q.splice(0, 25) });
  try {
    if (beacon && navigator.sendBeacon && !token) { navigator.sendBeacon('/api/t', new Blob([body], { type: 'application/json' })); return; }
    fetch('/api/t', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body }).catch(() => {});
  } catch {}
}
function track(k, p, d, ms) { TK.q.push({ k, p, d, ms }); clearTimeout(TK.timer); if (TK.q.length >= 10) tkFlush(); else TK.timer = setTimeout(tkFlush, 8000); }
window.track = track;
function tkPage(name) {
  const now = Date.now();
  if (TK.page && TK.page !== name && !document.hidden) track('time', TK.page, null, now - TK.since);
  if (TK.page !== name) { TK.page = name; TK.since = now; track('view', name); }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (TK.page) track('time', TK.page, null, Date.now() - TK.since); tkFlush(true); }
  else TK.since = Date.now();
});
// Where the visitor came from: once per browser session.
try {
  if (!sessionStorage.getItem('tkL')) {
    sessionStorage.setItem('tkL', '1');
    const qs = new URLSearchParams(location.search), r = document.referrer ? new URL(document.referrer).hostname : '';
    track('land', 'site', { src: qs.get('utm_source') || (r && r !== location.hostname ? r : ''), ref: qs.get('ref') ? 'affiliate' : '', camp: qs.get('utm_campaign') || '' });
  }
} catch {}

async function route() {
  stopTimer();
  tkPage((location.hash || '#home').slice(1).split('/')[0] || 'home');
  // Each draw gets its own box. If a newer draw starts, the old one writes into a box nobody sees.
  const app = h('div', { class: 'view' }); $('#app').replaceChildren(app);
  if (!cfg.escrow_mode) cfg = await fetch('/api/config').then((r) => r.json()).catch(() => ({}));
  // Opened from the "Open in Binance" button: ?h= is a one-time code that logs this browser in, ?s= carries the exchange in progress.
  if (!window.__handoff) {
    window.__handoff = true;
    try {
      const qs = new URLSearchParams(location.search), hc = qs.get('h'), sv = qs.get('s');
      if (sv) { try { localStorage.setItem('sendFlow', atob(sv)); } catch {} }
      if (hc) {
        const r = await fetch('/api/auth/handoff/redeem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: hc }) }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
        if (r && r.token) { token = r.token; localStorage.setItem('token', token); me = null; }
      }
      if (hc || sv) history.replaceState(null, '', location.pathname + location.hash);
    } catch {}
  }
  window.__chain = cfg.chain || null; // the network name is swapped into the texts (i18n-app.js)
  const ban = $('#banner');
  const alerts = cfg.provider_alerts || [];
  ban.hidden = !alerts.length;
  if (alerts.length) ban.textContent = '⚠️ ' + alerts.map((x) => PAY_NAME[x.provider] || x.provider).join(', ') + ': ' + t('known problem right now. Payments can arrive late. Disputes wait, and your crypto stays locked.') + (alerts[0].note ? ' ' + alerts[0].note : '');
  if (location.hash.startsWith('#legal')) { if (token && !me) { try { me = await api('GET', '/me'); } catch {} } renderNav(); return legalView(app, location.hash.split('/')[1]); }
  if (location.hash === '#welcome') { if (token && !me) { try { me = await api('GET', '/me'); } catch {} } renderNav(); return authView(app); } // the public home page, also for logged-in people
  if (location.hash.startsWith('#u/')) { // public business profile: works logged in or not
    if (token && !me) { try { me = await api('GET', '/me'); } catch {} }
    renderNav();
    try { return await publicProfileView(app, location.hash.split('/')[1]); } catch (e) { return app.append(h('div', { class: 'card' }, h('p', {}, e.message))); }
  }
  if (location.hash.startsWith('#ad/')) { // a shared ad link: works logged in or not
    if (token && !me) { try { me = await api('GET', '/me'); } catch {} }
    renderNav();
    try { return await sharedAdView(app, location.hash.split('/')[1]); } catch (e) { return app.append(h('div', { class: 'card' }, h('p', {}, e.message))); }
  }
  if (!token && location.hash === '#safety') { renderNav(); return safetyView(app); }
  if (location.hash === '#login') { if (token) return go('home'); renderNav(); return loginView(app); }
  if (!token && location.hash === '#bw') { try { sessionStorage.setItem('afterLogin', 'bw'); } catch {} }
  if (!token) { renderNav(); return authView(app); }
  try { const m = await api('GET', '/me'); me = m; } catch { return; }
  renderNav();
  if (me.user.terms_ok === false && !document.querySelector('.terms-gate')) termsGate();
  else if (me.user.survey_ok === false) surveyGate(); // 3 quick questions, once, right after signup
  const [view, arg] = (location.hash.slice(1) || 'home').split('/');
  const views = { market: marketView, ads: adsView, orders: ordersView, order: orderView, wallet: depositView, deposit: depositView, receive: receiveView, withdraw: withdrawView, profile: profileView, staff: staffView, admin: adminView, dispute: disputeView, safety: safetyView, linked: linkedView, home: accountHome, notes: notesView, invite: inviteView, send: sendView, bw: binanceConnectView };
  try { await (views[view] || marketView)(app, arg); } catch (e) { toast(e.message, true); }
}

// Where each page sits in the dashboard: [menu key, icon, English title (translated by i18n-app.js)].
const PAGES = {
  home: ['home', 'grid', 'Dashboard'], market: ['market', 'chart', 'MarketPlace'], ads: ['ads', 'megaphone', 'Ads'], send: ['send', 'send', 'Dollars to gourdes'],
  orders: ['home', 'receipt', 'My orders'], order: ['home', 'receipt', 'Order'],
  deposit: ['home', 'download', 'Deposit to sell'], receive: ['home', 'inbox', 'Receive'], withdraw: ['home', 'upload', 'Withdraw'],
  profile: ['profile', 'user', 'My account'], 'profile/account': ['profile', 'user', 'My account'], 'profile/business': ['profile/business', 'building', 'Business profile'],
  'profile/pay': ['profile/pay', 'bank', 'Payment accounts'], 'profile/password': ['profile/password', 'lock', 'Password'],
  linked: ['linked', 'link', 'Add extra accounts to receive'], safety: ['safety', 'shield', 'Safety'], notes: ['notes', 'bell', 'Notifications'], ad: ['market', 'chart', 'MarketPlace'],
  invite: ['invite', 'users', 'Affiliate'], staff: ['staff', 'scale', 'Staff'], admin: ['admin', 'gear', 'Admin'], dispute: ['staff', 'scale', 'Dispute'],
};
const isPublicHash = () => { const x = location.hash; return x === '#welcome' || x === '#login' || x.startsWith('#u/') || (!token && x.startsWith('#ad/')) || (!token && x.startsWith('#legal')); };
// The Live MarketPlace: logged in = the real market page. Not logged in = the live market on the home page.
function goLive() {
  if (token) return go('market');
  const j = () => document.getElementById('market')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (location.hash === '#welcome' || !location.hash) j(); else { location.hash = 'welcome'; setTimeout(j, 600); }
}
const liveBtn = () => h('button', { type: 'button', class: 'livebtn', onclick: goLive }, h('span', { class: 'livedot' }), h('span', {}, 'Live MarketPlace'));

// The same small print under every page: copyright, legal links, and whose names and logos these are.
function paintFoot() {
  const f = $('#foot'); if (!f) return;
  const L = ({ ht: ['Tout dwa rezève.', 'Ayiti P2P se yon mache moun-ak-moun. Moun yo peye youn lòt dirèkteman; USDT a rete kadnase nan yon kontra piblik jiskaske goud yo rive. Ayiti P2P pa yon bank. Non ak logo Binance, MetaMask, Trust Wallet, Brave, MonCash, NatCash ak bank yo se pou mèt yo; nou montre yo sèlman pou di ki aplikasyon ak ki mwayen peman moun itilize. Ayiti P2P pa fè pati konpayi sa yo, ni yo pa apwouve l. Kripto gen risk.'],
    fr: ['Tous droits réservés.', 'Ayiti P2P est une place de marché de pair à pair. Les personnes se paient directement ; les USDT restent verrouillés dans un contrat public jusqu\'à l\'arrivée des gourdes. Ayiti P2P n\'est pas une banque. Les noms et logos Binance, MetaMask, Trust Wallet, Brave, MonCash, NatCash et ceux des banques appartiennent à leurs propriétaires ; ils sont affichés seulement pour indiquer les applications et moyens de paiement utilisés. Ayiti P2P ne fait pas partie de ces sociétés et n\'est pas approuvé par elles. La crypto comporte des risques.'] })[lang]
    || ['All rights reserved.', 'Ayiti P2P is a peer-to-peer marketplace. People pay each other directly; the USDT stays locked in a public smart contract until the gourdes arrive. Ayiti P2P is not a bank. The Binance, MetaMask, Trust Wallet, Brave, MonCash, NatCash and bank names and logos belong to their owners; they are shown only to say which apps and payment methods people use. Ayiti P2P is not part of, or approved by, these companies. Crypto carries risk.'];
  f.replaceChildren(
    h('div', { class: 'sf-top nt' }, h('span', {}, '© ' + new Date().getFullYear() + ' Ayiti P2P. ' + L[0]), typeof legalLinks === 'function' ? legalLinks() : null),
    h('p', { class: 'sf-fine nt' }, L[1]));
}
function renderNav() {
  paintFoot();
  const nav = $('#nav'); nav.replaceChildren();
  const dash = !!token && !isPublicHash();
  document.body.classList.toggle('in', !!token);
  document.body.classList.toggle('dash', dash);
  // The logo always opens the public home page (with the Live MarketPlace). The dashboard has its own menu.
  const brand = document.querySelector('header .brand'); if (brand) brand.setAttribute('href', '#welcome');
  const acct = $('#acct'); acct.replaceChildren();
  const side = $('#side'); side.replaceChildren();
  const tabs = $('#tabs');
  if (!token) {
    tabs.replaceChildren();
    nav.append(liveBtn());
    acct.append(
      h('a', { class: 'btn sm joinbtn', href: '#welcome', onclick: (e) => { e.preventDefault(); const j = () => document.getElementById('join')?.scrollIntoView({ behavior: 'smooth' }); if (location.hash === '#welcome') j(); else { location.hash = 'welcome'; setTimeout(j, 500); } } }, t('Create account')),
      h('button', { type: 'button', class: 'mebtn', title: t('Log in'), 'aria-label': t('Log in'), onclick: () => go('login') }, icon('user')));
    return;
  }
  const hash = location.hash.slice(1) || 'home';
  const [view, sub] = hash.split('/');
  const page = PAGES[view + '/' + sub] || PAGES[view] || PAGES.home;
  const curKey = page[0];
  const u = me?.user || {};
  const nm = u.display_name || u.full_name || '';
  const staff = ['AGENT', 'ADMIN'].includes(u.role);
  const face = (cls) => u.has_avatar ? h('img', { class: cls, src: '/api/avatar/' + u.id + '?v=1', alt: '' }) : h('span', { class: cls }, (nm.trim()[0] || '?').toUpperCase());

  // ---- the account menu (person button) ----
  const menu = h('div', { class: 'amenu', hidden: true });
  const row = (ic, label, fn) => h('button', { type: 'button', class: 'amrow', onclick: () => { menu.hidden = true; fn(); } }, icon(ic), h('span', {}, t(label)));
  menu.append(
    h('div', { class: 'amhead' }, h('b', {}, nm), h('small', {}, u.phone || ''),
      h('div', { class: 'ambadges' }, h('span', { class: 'pill ' + (u.tier >= 1 ? 'good' : 'warn') }, u.tier >= 1 ? t('ID verified') : t('ID not checked yet')),
        u.entrepreneur ? h('span', { class: 'pill biz' }, t('Entrepreneur')) : null)),
    row('grid', 'Dashboard', () => go('home')),
    row('user', 'My account', () => go('profile')),
    row('bank', 'Payment accounts', () => go('profile/pay')),
    row('lock', 'Password', () => go('profile/password')),
    row('users', 'Affiliate', () => go('invite')),
    row('globe', 'Home page', () => go('welcome')),
    h('div', { class: 'amsep' }),
    row('logout', 'Log out', logout));
  const chip = h('button', { type: 'button', class: 'uchip', 'aria-label': t('My account'), onclick: (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; } },
    face('uav'), h('span', { class: 'ucopy' }, h('b', {}, nm.split(' ')[0]), h('small', {}, u.tier >= 1 ? t('ID verified') : t('ID not checked yet'))));
  if (!window.__amClose) { window.__amClose = true; document.addEventListener('click', (e) => { const m = document.querySelector('.amenu'); if (m && !m.hidden && !e.target.closest('.amenu')) m.hidden = true; }); }

  if (!dash) {
    // Logged in, on the public home page: a clear way back to the dashboard.
    nav.append(liveBtn());
    acct.append(h('button', { type: 'button', class: 'btn sm joinbtn', onclick: () => go('home') }, icon('grid'), ' ' + t('My dashboard')), bellBtn(), chip, menu);
    tabs.replaceChildren();
    return;
  }

  // ---- top bar: where you are + help + you ----
  nav.append(h('div', { class: 'crumb' }, h('span', {}, t(u.entrepreneur ? 'Entrepreneur account' : 'Personal account')), h('i', {}, '/'), h('b', {}, t(page[2]))));
  acct.append(
    bellBtn(),
    h('button', { type: 'button', class: 'ibtn', title: t('Help'), 'aria-label': t('Help'), onclick: () => window.HelpBot && HelpBot.open() }, icon('help')),
    chip, menu);

  // ---- the side menu (computer) ----
  const item = (key, ic, label, fn) => h('button', { type: 'button', class: curKey === key ? 'on' : '', title: t(label), onclick: fn || (() => go(key)) }, icon(ic), h('span', {}, t(label)));
  // The menu can shrink to icons. Staff and admin start with it open; your choice is remembered.
  let mini = null; try { mini = localStorage.getItem('sideMini'); } catch {}
  const isMini = mini == null ? !(staff || u.role === 'ADMIN') : mini === '1';
  document.body.classList.toggle('side-mini', isMini);
  side.append(
    h('button', { type: 'button', class: 'stoggle', title: t(isMini ? 'Open the menu' : 'Shrink the menu'), 'aria-label': t(isMini ? 'Open the menu' : 'Shrink the menu'),
      onclick: () => { try { localStorage.setItem('sideMini', isMini ? '0' : '1'); } catch {} route(); } }, isMini ? '»' : '«'),
    h('a', { class: 'sbrand', href: '#welcome', title: t('Home page') }, h('span', { class: 'logo' }, h('svg', {})), h('span', {}, 'Ayiti P2P', h('small', {}, 'P2P · USDT · USDC'))),
    h('div', { class: 'slabel' }, t('Menu')),
    h('nav', { class: 'snav' },
      item('home', 'grid', 'Dashboard'),
      item('send', 'send', 'Dollars to gourdes'),
      item('market', 'chart', 'MarketPlace'),
      item('ads', 'megaphone', u.entrepreneur ? 'Ads' : 'My exchanges')),
    h('div', { class: 'slabel' }, t('Account')),
    h('nav', { class: 'snav' },
      item('profile', 'user', 'My account'),
      item('profile/business', 'building', u.entrepreneur ? 'Business profile' : 'Entrepreneur account'),
      item('profile/pay', 'bank', 'Payment accounts'),
      item('linked', 'link', 'Add extra accounts to receive'),
      item('invite', 'users', 'Affiliate'),
      item('profile/password', 'lock', 'Password')),
    h('div', { class: 'slabel' }, t('Help')),
    h('nav', { class: 'snav' },
      item('safety', 'shield', 'Safety'),
      item('help', 'help', 'Help', () => window.HelpBot && HelpBot.open()),
      item('legal', 'doc', 'Legal', () => go('legal/terms')),
      ...(staff ? [item('staff', 'scale', 'Staff')] : []),
      ...(u.role === 'ADMIN' ? [item('admin', 'gear', 'Admin')] : [])),
    h('div', { class: 'sfoot' },
      h('div', { class: 'smini' }, face('uav'), h('div', {}, h('b', {}, nm), h('small', {}, h('span', {}, u.entrepreneur ? 'Entrepreneur' : 'Personal account'), ' · ', h('span', {}, u.tier >= 1 ? 'ID verified' : 'ID not checked yet')))),
      h('button', { type: 'button', class: 'slogout', onclick: logout }, icon('logout'), h('span', {}, t('Log out')))));
  // Same logo mark as the header.
  const mark = document.querySelector('header .brand .logo svg'); if (mark) side.querySelector('.sbrand .logo').replaceChildren(mark.cloneNode(true));

  // ---- phone: a bank-app style bar at the bottom ----
  tabs.replaceChildren(...(u.entrepreneur ? [['home', 'grid', 'Dashboard'], ['market', 'chart', 'MarketPlace'], ['ads', 'megaphone', 'Ads'], ['profile', 'user', 'Profile']]
    : [['home', 'grid', 'Dashboard'], ['send', 'send', 'Exchange'], ['market', 'chart', 'MarketPlace'], ['profile', 'user', 'Profile']])
    .map(([k, ic, label]) => h('button', { class: curKey === k || (k === 'profile' && String(curKey).startsWith('profile')) ? 'on' : '', onclick: () => go(k) }, h('span', { class: 'ti' }, icon(ic)), h('span', {}, t(label)))));
}

// ---------- notifications (the bell) ----------
// The number counts personal notes (a buyer took your ad, the seller locked...) and new ads since you last looked.
let bellCount = 0, bellTimer = null;
function bellBtn() {
  const n = h('span', { class: 'bellnum' + (bellCount ? '' : ' hidden') }, bellCount > 99 ? '99+' : String(bellCount));
  const b = h('button', { type: 'button', class: 'ibtn bell', id: 'bell', title: t('Notifications'), 'aria-label': t('Notifications'), onclick: () => go('notes') }, icon('bell'), n);
  if (!bellTimer) { bellTimer = setInterval(pollBell, 60000); setTimeout(pollBell, 800); }
  return b;
}
async function pollBell() {
  if (!token) { clearInterval(bellTimer); bellTimer = null; return; }
  if (document.hidden) return;
  try {
    const r = await api('GET', '/notes/count');
    bellCount = r.unread || 0;
    const el = document.querySelector('#bell .bellnum');
    if (el) { el.textContent = bellCount > 99 ? '99+' : String(bellCount); el.classList.toggle('hidden', !bellCount); }
  } catch {}
}
const ago = (d) => {
  const m = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  return m < 1 ? t('just now') : m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d';
};
async function notesView(app) {
  const r = await api('GET', '/notes');
  const NOTE_IC = { MATCH_LOCK: 'lock', LOCKED: 'check', NO_LOCK: 'warn', MATCH_PAUSED: 'ban', BUYER_LEFT: 'undo' };
  const alerts = h('input', { type: 'checkbox', checked: r.ad_alerts });
  alerts.addEventListener('change', act(async () => { await api('PUT', '/me/alerts', { on: alerts.checked }); toast(alerts.checked ? t('New-ad emails are on.') : t('New-ad emails are off.')); }));
  app.append(
    pageHead(t('Notifications'), t('Your orders and the newest ads.')),
    h('div', { class: 'card dcard' }, h('h3', { class: 'ct' }, t('For you')),
      r.notes.length ? h('div', { class: 'notes' }, r.notes.map((x) => h('button', { type: 'button', class: 'note', onclick: () => x.link && go(x.link) },
        h('span', { class: 'nic' }, icon(NOTE_IC[x.kind] || 'bell')), h('span', { class: 'nbody' }, x.body), h('small', { class: 'mute' }, ago(x.created_at)))))
        : h('p', { class: 'mute' }, t('Nothing yet. When someone takes your ad or an order changes, it shows here.'))),
    h('div', { class: 'card dcard' }, h('h3', { class: 'ct' }, t('New ads')),
      r.ads.length ? h('div', { class: 'notes' }, r.ads.map((a) => h('button', { type: 'button', class: 'note' + (a.is_new ? ' new' : ''), onclick: () => { marketSide = a.side; go('market'); } },
        h('span', { class: 'nic ' + (a.side === 'SELL' ? 'sell' : 'buy') }, icon('megaphone')),
        h('span', { class: 'nbody' }, h('b', {}, a.owner_name), ' ', a.side === 'SELL' ? t('sells') : t('buys'), ` ${usd2(a.remaining)} ${a.asset} @ ${money(a.price_htg)} HTG`,
          a.side === 'SELL' ? h('span', { class: 'badge ' + (a.lock_mode === 'MATCH' ? 'warnb' : 'ok') }, a.lock_mode === 'MATCH' ? t('Locks when you order') : t(cfg.option_c ? 'USDT set aside' : 'USDT locked')) : null,
          a.is_new ? h('span', { class: 'pill good' }, t('New')) : null),
        h('small', { class: 'mute' }, ago(a.created_at)))))
        : h('p', { class: 'mute' }, t('No ads right now.'))),
    h('div', { class: 'card dcard' }, h('label', { class: 'tick' }, alerts, h('span', {}, h('b', {}, t('Email me when someone posts an ad')),
      h('small', { class: 'mute' }, ' ' + (r.email ? t('At most one email every 30 minutes. Every email has a link to stop them.') : t('Add an email in My account to get these.')))))));
  try { await api('POST', '/notes/seen'); bellCount = 0; const el = document.querySelector('#bell .bellnum'); if (el) el.classList.add('hidden'); } catch {}
}

// Page title row, like a bank app: title, one line under it, and buttons on the right.
const pageHead = (title, sub, ...actions) => h('div', { class: 'phead' }, h('div', {}, h('h1', {}, title), sub ? h('p', {}, sub) : null), actions.length ? h('div', { class: 'pactions' }, ...actions) : null);

// ---------- auth ----------
// Phone with a country list, so nobody has to know the "+" format. Anyone anywhere can open an account
// (blocked countries are refused by the server). A leading 0 is dropped: 07415 991172 in the UK = +44 7415 991172.
const COUNTRIES = [['HT', 'Haiti', '509'], ['US', 'USA / Canada', '1'], ['DO', 'Dominican Republic', '1'], ['FR', 'France', '33'], ['GB', 'United Kingdom', '44'],
  ['CL', 'Chile', '56'], ['BR', 'Brazil', '55'], ['MX', 'Mexico', '52'], ['BS', 'Bahamas', '1'], ['TC', 'Turks and Caicos', '1'], ['JM', 'Jamaica', '1'],
  ['GP', 'Guadeloupe', '590'], ['MQ', 'Martinique', '596'], ['GF', 'French Guiana', '594'], ['BE', 'Belgium', '32'], ['CH', 'Switzerland', '41'],
  ['ES', 'Spain', '34'], ['DE', 'Germany', '49'], ['IT', 'Italy', '39'], ['NL', 'Netherlands', '31'], ['PT', 'Portugal', '351'], ['IE', 'Ireland', '353'],
  ['PA', 'Panama', '507'], ['CO', 'Colombia', '57'], ['AR', 'Argentina', '54'], ['EC', 'Ecuador', '593'], ['PE', 'Peru', '51'], ['VE', 'Venezuela', '58'],
  ['SN', 'Senegal', '221'], ['CI', "Côte d'Ivoire", '225'], ['NG', 'Nigeria', '234'], ['GH', 'Ghana', '233'], ['ZA', 'South Africa', '27'],
  ['AE', 'United Arab Emirates', '971'], ['IL', 'Israel', '972'], ['IN', 'India', '91'], ['PH', 'Philippines', '63'], ['CN', 'China', '86'],
  ['JP', 'Japan', '81'], ['AU', 'Australia', '61'], ['SE', 'Sweden', '46'], ['NO', 'Norway', '47'], ['DK', 'Denmark', '45']];
function phoneField() {
  const region = (() => { try { return (navigator.language || '').split('-')[1]?.toUpperCase(); } catch { return null; } })();
  const pick = COUNTRIES.find((c) => c[0] === region && c[0] !== 'US') || COUNTRIES[0];
  const sel = h('select', { class: 'cc', 'aria-label': 'Country' }, COUNTRIES.map(([k, n, c]) => h('option', { value: k, selected: k === pick[0] }, `${n} +${c}`)),
    h('option', { value: 'OTHER' }, t('Other country (type the full number with +)')));
  const num = h('input', { inputmode: 'tel', autocomplete: 'tel-national', placeholder: '3700 1234' });
  const hint = () => { num.placeholder = sel.value === 'OTHER' ? '+...' : sel.value === 'HT' ? '3700 1234' : sel.value === 'GB' ? '7415 991172' : t('Phone number'); };
  sel.onchange = hint; hint();
  return {
    el: h('div', { class: 'phonebox' }, sel, num),
    country() {
      const row = COUNTRIES.find((x) => x[0] === sel.value);
      return row ? row[1] : '';
    },
    value() {
      let v = num.value.replace(/[\s()\-.]/g, '').replace(/^00/, '+');
      if (v.startsWith('+') || sel.value === 'OTHER') return v.startsWith('+') ? v : '+' + v;
      const c = COUNTRIES.find((x) => x[0] === sel.value)[2];
      if (v.startsWith(c) && v.length > c.length + 7) v = v.slice(c.length); // they typed the country code without +
      if (c !== '39') v = v.replace(/^0+/, '');
      return '+' + c + v;
    },
  };
}

// The sign-in card: create an account, or log in with a password (or an email code). Used on the home page and on #login.
function authCard(startMode = 'signup') {
  const phoneF = phoneField();
  const loginIn = h('input', { placeholder: '+509 3700 1234  /  you@gmail.com', autocomplete: 'username' });
  const nm2 = nameFields();
  const byEmail = cfg.code_channel === 'email';
  const email = h('input', { type: 'email', placeholder: 'you@gmail.com', autocomplete: 'email' });
  const code = h('input', { placeholder: byEmail ? 'Email code' : 'SMS code', inputmode: 'numeric', autocomplete: 'one-time-code' });
  const pwNew = pwInput('new-password'), pwIn = pwInput('current-password'), pwReset = pwInput('new-password');
  const done = (r) => { token = r.token; localStorage.setItem('token', token); me = null; let back = null; try { back = sessionStorage.getItem('afterLogin'); sessionStorage.removeItem('afterLogin'); } catch {} go(back || 'home'); };
  let mode = startMode, how = 'pw'; // log in: 'pw' password, 'code' email code, 'reset' forgot password
  const agree = h('input', { type: 'checkbox', class: 'chk' });
  const agreeBox = h('label', { class: 'agree' }, agree, h('span', {}, 'I am 18 or older. I read and accept the ', h('a', { href: '#legal/terms', target: '_blank' }, 'Terms and Conditions'), ' and the ', h('a', { href: '#legal/privacy', target: '_blank' }, 'Privacy Policy'),
    '. I understand Ayiti P2P is only a facilitator: I pay and receive gourdes directly with the other person, and I only pay inside an order after the crypto is locked.'));
  // Wrong tab or no password yet? Move the person to the right place instead of a dead end.
  const steer = (e) => {
    if (e.code === 'NO_ACCOUNT') { mode = 'signup'; paint(); toast(t('No account yet. Create your free account here.')); return true; }
    if (e.code === 'EXISTS' || e.code === 'EMAIL_USED') { const p = phoneF.value(); mode = 'login'; how = 'pw'; paint(); if (e.code === 'EXISTS') loginIn.value = p; toast(t('You already have an account. Log in here.')); return true; }
    if (e.code === 'NO_PASSWORD' || e.code === 'PW_LOCKED') { how = 'code'; paint(); toast(t(e.message)); return true; }
    if (e.code === 'NEED_CODE') { how = 'pw2'; paint(); toast(t(e.message)); code.focus(); return true; } // staff: password + email code
    return false;
  };
  const sendCode = h('button', { class: 'btn alt', type: 'button', onclick: act(async () => {
    if (mode === 'signup' && !agree.checked) throw new Error('Tick the box to accept the Terms and Conditions first.');
    if (mode === 'signup' && byEmail && !email.value.trim()) throw new Error(t('Write your email: your code goes there.'));
    if (mode === 'login' && !loginIn.value.trim()) throw new Error(t('Write your phone or your email.'));
    try {
      const r = await api('POST', '/auth/request-code', mode === 'signup' ? { mode, phone: phoneF.value(), email: byEmail ? email.value.trim() : undefined } : { mode: 'login', login: loginIn.value.trim() });
      toast(r.to ? `Code sent to ${r.to}. Check your email (and spam).` : 'Code sent. It works for ' + r.expires_in_min + ' minutes.');
      code.focus();
    } catch (e) { if (!steer(e)) throw e; }
  }) }, 'Send code');
  const goBtn = h('button', { class: 'btn big-btn', type: 'button', onclick: act(async () => {
    try {
      if (mode === 'signup') {
        if (!agree.checked) throw new Error('Tick the box to accept the Terms and Conditions first.');
        if (!nm2.ready()) throw new Error(t('Write your family name and your given names, like on your ID.'));
        if (pwNew.value().length < 8) throw new Error(t('Choose a password: at least 8 characters, with letters and numbers.'));
        done(await api('POST', '/auth/signup', { phone: phoneF.value(), full_name: nm2.value(), email: byEmail ? email.value.trim() : undefined, code: code.value.trim() || undefined, accept_terms: true, password: pwNew.value(), country: phoneF.country(), ref: (() => { try { return localStorage.getItem('ref') || undefined; } catch { return undefined; } })() }));
      } else if (how === 'pw' || how === 'pw2') done(await api('POST', '/auth/login', { login: loginIn.value.trim(), password: pwIn.value(), code: how === 'pw2' ? code.value.trim() : undefined }));
      else if (how === 'code') done(await api('POST', '/auth/login', { login: loginIn.value.trim(), code: code.value.trim() }));
      else done(await api('POST', '/auth/reset-password', { login: loginIn.value.trim(), code: code.value.trim(), password: pwReset.value() }));
    } catch (e) { if (!steer(e)) throw e; }
  }) });
  const fPhone = h('div', {}, h('label', {}, 'Phone (with country code)'), phoneF.el);
  const fLogin = h('div', {}, h('label', {}, t('Phone or email')), loginIn);
  const fName = nm2.el;
  const fEmail = byEmail ? h('div', {}, h('label', {}, 'Email. Your code goes there.'), email) : null;
  const fPwNew = h('div', {}, h('label', {}, t('Choose a password')), pwNew.el, h('div', { class: 'mute small' }, t('At least 8 characters, with letters and numbers.')));
  const fPwIn = h('div', {}, h('label', {}, t('Password')), pwIn.el);
  const fPwReset = h('div', {}, h('label', {}, t('New password')), pwReset.el);
  const fCode = h('div', {}, h('label', {}, 'Code'), h('div', { class: 'codebox' }, code, sendCode));
  const linkCode = h('button', { type: 'button', class: 'linkbtn', onclick: () => { how = how === 'code' ? 'pw' : 'code'; paint(); } });
  const linkReset = h('button', { type: 'button', class: 'linkbtn', onclick: () => { how = how === 'reset' ? 'pw' : 'reset'; paint(); } });
  const links = h('div', { class: 'authlinks' }, linkCode, linkReset);
  const note = h('p', { class: 'mute small' });
  const tabS = h('button', { type: 'button' }, 'Create account'), tabL = h('button', { type: 'button' }, 'Log in');
  const show = (el, on) => el && el.classList.toggle('hidden', !on);
  const paint = () => {
    const su = mode === 'signup';
    tabS.classList.toggle('on', su); tabL.classList.toggle('on', !su);
    show(fName, su); show(fEmail, su); show(agreeBox, su); show(fPhone, su); show(fPwNew, su); show(fLogin, !su); show(links, !su);
    show(fPwIn, !su && (how === 'pw' || how === 'pw2')); show(fPwReset, !su && how === 'reset'); show(fCode, su || how !== 'pw');
    linkCode.textContent = t(how === 'code' ? 'Log in with my password' : 'Log in with a code instead');
    linkReset.textContent = t(how === 'reset' ? 'Back to my password' : 'I forgot my password');
    goBtn.textContent = t(su ? 'Create my free account' : how === 'reset' ? 'Save my new password' : 'Log in');
    note.textContent = su ? (byEmail ? 'We send a code to your email. Then you verify your ID with photos and a short video, right in the app.' : 'We send a code by SMS. Then you verify your ID with photos and a short video, right in the app.')
      : how === 'pw' ? t('Log in with your phone or email and your password.')
      : how === 'reset' ? t('We send a code to the email on your account. Then choose a new password.')
      : (byEmail ? t('Enter your phone or your email. The code goes to the email on your account.') : 'Enter your phone. We send you a code by SMS.');
  };
  tabS.onclick = () => { mode = 'signup'; paint(); }; tabL.onclick = () => { mode = 'login'; how = 'pw'; paint(); };
  [pwIn.input, pwReset.input, code].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter' && mode === 'login') goBtn.click(); }));
  const card = h('div', { class: 'card logincard' },
    h('div', { class: 'authtabs' }, tabS, tabL),
    fPhone, fLogin, fName, fEmail, fPwNew, fPwIn, agreeBox, fCode, fPwReset,
    goBtn, links, note);
  paint();
  return card;
}
// Password box with show / hide.
function pwInput(auto) {
  const input = h('input', { type: 'password', autocomplete: auto, minlength: 8, maxlength: 128 });
  const eye = h('button', { type: 'button', class: 'pweye', 'aria-label': 'Show password', onclick: () => { const on = input.type === 'password'; input.type = on ? 'text' : 'password'; eye.replaceChildren(icon(on ? 'eyeoff' : 'eye')); } }, icon('eye'));
  return { el: h('div', { class: 'pwbox' }, input, eye), input, value: () => input.value };
}

function authView(app) {
  const adsBox = h('div');
  // Logged in and looking at the public home page: show a way back to the account instead of the login form.
  const card = token && me ? h('div', { class: 'card logincard' }, h('h2', {}, (me.user.display_name || me.user.full_name).split(' ')[0]),
    h('p', { class: 'mute' }, lang === 'ht' ? 'Ou konekte deja.' : lang === 'fr' ? 'Vous êtes déjà connecté.' : 'You are already logged in.'),
    h('button', { class: 'btn big-btn', onclick: () => go('home') }, lang === 'ht' ? 'Ale nan kont mwen' : lang === 'fr' ? 'Aller à mon compte' : 'Go to my account')) : authCard('signup');
  homeView(app, card, null, adsBox);
  publicAds(adsBox);
}
// #login: just the card, in "log in" mode (the person icon at the top goes here).
function loginView(app) {
  app.append(h('div', { class: 'loginpage' },
    h('h1', {}, t('Log in to Ayiti P2P')),
    authCard('login'),
    h('p', { class: 'mute small center' }, t('No account yet?'), ' ', h('a', { href: '#welcome', onclick: (e) => { e.preventDefault(); location.hash = 'welcome'; setTimeout(() => document.getElementById('join')?.scrollIntoView({ behavior: 'smooth' }), 400); } }, t('Create your free account')))));
}

// Home page for visitors: live ads from sellers, with different prices. Read only.
async function publicAds(app) {
  const wrap = h('div', { class: 'card' });
  app.append(wrap);
  const need = () => { document.getElementById('join')?.scrollIntoView({ behavior: 'smooth' }); toast('Create a free account or log in to trade.'); };
  const list = (title, ads, verb, cls) => h('div', {}, h('h3', {}, title),
    ads.length ? h('div', { class: 'ofrs' }, ads.map((a) => h('div', { class: 'ofr' },
      h('div', { class: 'who' }, avatarEl(a.id, a.owner, a.has_avatar),
        h('div', {}, h('strong', {}, a.owner), h('div', { class: 'mute' }, whoLine(a)), repBadges(a))),
      h('div', {}, h('div', { class: 'lab' }, 'Price'), h('div', { class: 'price' }, money(a.price_htg), h('small', {}, ' HTG'))),
      h('div', {}, h('div', { class: 'lab' }, 'Available · Limits'), h('div', {}, usd(a.remaining) + ' ' + a.asset),
        h('div', { class: 'mute' }, adTotal(a)), payChips(a), lockBadge(a)),
      h('button', { class: 'btn sm ' + cls, onclick: need }, verb)))) : h('p', { class: 'mute' }, 'No ads yet.'));
  try {
    const [sell, buy] = await Promise.all([api('GET', '/public/ads?side=SELL'), api('GET', '/public/ads?side=BUY')]);
    wrap.append(list('Buy USDT (sellers, lowest price first)', sell, t('Buy USDT'), 'good'), list('Sell USDT (buyers, highest price first)', buy, t('Sell USDT'), 'danger'));
  } catch (e) { wrap.append(h('p', { class: 'mute' }, 'Could not load ads.')); }
}

// ---------- share an ad ----------
// Every ad has a short link: ayitip2p.com/a/<id>. On WhatsApp, Facebook, X or Telegram it shows a preview card,
// and a click opens the ad here. People share their own ads (or any ad) so more buyers and sellers see them.
const adLink = (a) => (cfg.site_url || location.origin) + '/a/' + a.id;
function shareMsg(a, mine) {
  const L = typeof lang !== 'undefined' ? lang : 'en';
  // Personal names go out short (Jean B.), like on the public market. Business names stay whole.
  const full = String(a.owner_name || a.owner || '').trim(), parts = full.split(/\s+/);
  const name = a.public_name || parts.length < 2 ? full : `${parts[0]} ${parts[parts.length - 1][0]}.`;
  const amt = `${usd2(a.remaining)} ${a.asset}`, price = `${money(a.price_htg)} HTG`;
  // MonCash, NatCash, Sogebank...: the real bank names when we know them.
  const pays = [...new Set((a.pay_names && a.pay_names.length ? a.pay_names : (a.pay_types || [a.pay_type])).map((x) => PAY_NAME[x] || x))].join(', ');
  const W = {
    ht: { sell: mine ? `Mwen gen ${amt} pou vann @ ${price} sou Ayiti P2P.` : `${name} gen ${amt} pou vann @ ${price} sou Ayiti P2P.`,
          buy: mine ? `Mwen bezwen achte ${amt} @ ${price} sou Ayiti P2P.` : `${name} bezwen achte ${amt} @ ${price} sou Ayiti P2P.`,
          payS: `Peman pa ${pays}.`, payB: `Peman pa ${pays}.`, now: '', match: '', go: 'Kòmande la a' },
    fr: { sell: mine ? `Je vends ${amt} à ${price} sur Ayiti P2P.` : `${name} vend ${amt} à ${price} sur Ayiti P2P.`,
          buy: mine ? `J'achète ${amt} à ${price} sur Ayiti P2P.` : `${name} achète ${amt} à ${price} sur Ayiti P2P.`,
          payS: `Payez avec ${pays}.`, payB: `Paiement par ${pays}.`, now: 'Les USDT sont déjà verrouillés : vous payez sans risque.', match: 'Les USDT sont verrouillés à la commande. Payez seulement après.', go: 'Commandez ici' },
    en: { sell: mine ? `I'm selling ${amt} at ${price} on Ayiti P2P.` : `${name} is selling ${amt} at ${price} on Ayiti P2P.`,
          buy: mine ? `I'm buying ${amt} at ${price} on Ayiti P2P.` : `${name} is buying ${amt} at ${price} on Ayiti P2P.`,
          payS: `Pay with ${pays}.`, payB: `Paid by ${pays}.`, now: 'The USDT is already locked: you pay safely.', match: 'The USDT is locked when you order. Pay only after that.', go: 'Order here' },
  }[L] || null;
  const w = W || { sell: '', buy: '' };
  const lines = a.side === 'SELL' ? [w.sell, w.payS, a.lock_mode === 'MATCH' ? w.match : w.now] : [w.buy, w.payB];
  return { text: lines.filter(Boolean).join(' '), go: w.go };
}
function shareAd(a, intro) {
  const url = adLink(a);
  const mine = !!(me && me.user && (a.owner_id || a.user_id) === me.user.id);
  const m = shareMsg(a, mine);
  const box = h('textarea', { class: 'sharetext', rows: 4 });
  box.value = `${m.text}\n👉 ${m.go}: ${url}`;
  const msg = () => box.value, plain = () => box.value.replace(url, '').replace(/\n?👉[^\n]*:\s*$/, '').trim();
  const enc = encodeURIComponent;
  const copy = async (txt, ok) => { try { await navigator.clipboard.writeText(txt); toast(ok); } catch { box.select(); document.execCommand && document.execCommand('copy'); toast(ok); } };
  const app = (cls, label, href) => h('a', { class: 'shareapp ' + cls, href, target: '_blank', rel: 'noopener' }, h('span', { class: 'sdot' }), h('span', {}, label));
  const linkRow = h('div', { class: 'sharelink' }, h('input', { value: url, readonly: true, onclick: (e) => e.target.select() }),
    h('button', { type: 'button', class: 'btn sm', onclick: () => copy(url, t('Link copied.')) }, icon('copy'), ' ', h('span', {}, t('Copy link'))));
  const body = h('div', { class: 'sharebox' },
    intro ? h('p', { class: 'shareintro' }, intro) : null,
    h('p', { class: 'mute' }, t('Post this on your social media. People who click it land on this ad on Ayiti P2P.')),
    box,
    h('div', { class: 'shareapps' },
      app('wa', 'WhatsApp', 'https://wa.me/?text=' + enc(msg())),
      app('fb', 'Facebook', 'https://www.facebook.com/sharer/sharer.php?u=' + enc(url)),
      app('x', 'X', 'https://twitter.com/intent/tweet?text=' + enc(plain()) + '&url=' + enc(url)),
      app('tg', 'Telegram', 'https://t.me/share/url?url=' + enc(url) + '&text=' + enc(plain())),
      h('button', { type: 'button', class: 'shareapp ig', onclick: () => copy(msg(), t('Text copied. Paste it in your Instagram or TikTok post, story or bio.')) }, h('span', { class: 'sdot' }), h('span', {}, 'Instagram / TikTok')),
      navigator.share ? h('button', { type: 'button', class: 'shareapp more', onclick: () => navigator.share({ title: 'Ayiti P2P', text: plain(), url }).catch(() => {}) }, icon('share'), h('span', {}, t('Other apps'))) : null),
    linkRow);
  // The links use the text as it is when clicked (people can edit it first).
  box.addEventListener('input', () => {
    const [wa, , x, tg] = body.querySelectorAll('a.shareapp');
    wa.href = 'https://wa.me/?text=' + enc(msg());
    x.href = 'https://twitter.com/intent/tweet?text=' + enc(plain()) + '&url=' + enc(url);
    tg.href = 'https://t.me/share/url?url=' + enc(url) + '&text=' + enc(plain());
  });
  modal(t('Share this ad'), body, [{ label: t('Close') }]);
}

// A shared link (ayitip2p.com/a/<id> opens #ad/<id>). Logged in: straight to the order screen.
// Not logged in: the ad, and a way to sign up or log in that comes back to this ad.
async function sharedAdView(app, id) {
  const a = await api('GET', '/public/ad/' + id);
  const gone = !a.open;
  if (!gone && token && me && a.owner_id !== me.user.id) return takeAd(a);
  const P = Number(a.price_htg), pays = (a.pay_types || [a.pay_type]);
  const later = (hash) => () => {
    try { sessionStorage.setItem('afterLogin', 'ad/' + a.id); } catch {}
    if (hash === 'login') return go('login');
    location.hash = 'welcome'; setTimeout(() => document.getElementById('join')?.scrollIntoView({ behavior: 'smooth' }), 600);
  };
  const sell = a.side === 'SELL';
  app.append(h('div', { class: 'card narrow sharedad' },
    h('div', { class: 'sadtop' }, h('span', { class: 'aside ' + (sell ? 'out' : 'in') }, sell ? t('Sells') : t('Buys')), h('b', {}, a.asset),
      gone ? h('span', { class: 'pill' }, t('No longer available')) : h('span', { class: 'pill good' }, t('Open'))),
    h('div', { class: 'tcard' }, avatarEl(a.owner_id, a.owner_name, a.has_avatar),
      h('div', {}, h('b', {}, a.owner_name, a.id_verified ? h('span', { class: 'vtick', title: 'ID verified' }, '✓') : null), h('div', { class: 'mute' }, whoLine(a)), repBadges(a),
        h('a', { href: '#u/' + a.owner_id, class: 'plink' }, t('See full profile and reviews ›')))),
    h('div', { class: 'sadprice' }, h('div', { class: 'lab' }, t('Price')), h('div', { class: 'price' }, money(P), h('small', {}, ' HTG')), h('div', { class: 'mute' }, h('span', {}, t('for 1')), ' ' + a.asset)),
    h('div', { class: 'kv' }, kv([[t('Available'), `${usd2(a.remaining)} ${a.asset}  (≈ ${money(Number(a.remaining) * P, 0)} HTG)`],
      [t('For all of it'), adTotal(a)], [sell ? t('Seller accepts') : t('Buyer pays with'), pays.map((x) => PAY_NAME[x] || x).join(', ')]])),
    payChips(a), lockBadge(a),
    gone ? h('p', { class: 'mute' }, t('This ad is closed or sold out. See the other ads on the MarketPlace.')) : scamRule(true),
    h('div', { class: 'gactions' },
      gone ? h('button', { class: 'btn', onclick: () => (token ? go('market') : goLive()) }, t('See all ads'))
        : token && me && a.owner_id === me.user.id ? [h('button', { class: 'btn', onclick: () => shareAd(a) }, icon('share'), ' ', h('span', {}, t('Share this ad'))), h('button', { class: 'btn alt', onclick: () => go('ads') }, t('My ads'))]
        : [h('button', { class: 'btn ' + (sell ? 'good' : 'danger'), onclick: later('welcome') }, sell ? t('Create a free account to buy') : t('Create a free account to sell')),
           h('button', { class: 'btn alt', onclick: later('login') }, t('Log in'))]),
    !gone && !token ? h('p', { class: 'mute center' }, t('After you log in, you come right back to this ad.')) : null,
    !gone ? h('button', { type: 'button', class: 'linkbtn sharebtn', onclick: () => shareAd(a) }, icon('share'), ' ', h('span', {}, t('Share this ad'))) : null));
}

// ---------- market ----------
let marketSide = 'SELL'; // SELL ads = you buy USDT
const nfmt = (n, d = 2) => Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });

// What Binance takes to send USDT out on the network the app runs on (BNB Chain 0.01, Arbitrum about 0.30).
const binanceFee = () => Number((cfg.chain && cfg.chain.binance_fee != null) ? cfg.chain.binance_fee : 0.3);

// ---------- MarketPlace: the bank rate in a corner, filters, and the ads. Nothing else. ----------
// Where each rate can be checked: the central bank of that country.
const CENTRAL_BANKS = { USD: 'https://www.brh.ht/taux-du-jour/', EUR: 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html',
  CAD: 'https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/', BRL: 'https://www.bcb.gov.br/en/financialstability/fxrates', DOP: 'https://www.bancentral.gov.do/a/d/2538-mercado-cambiario',
  MXN: 'https://www.banxico.org.mx/tipcamb/main.do?page=tip&idioma=en', CLP: 'https://si3.bcentral.cl/indicadoressiete/secure/indicadoresdiarios.aspx', GBP: 'https://www.bankofengland.co.uk/boeapps/database/Rates.asp' };
function bankRateChip() {
  const el = h('details', { class: 'brate' }, h('summary', {}, icon('bank'), h('span', {}, t('Bank rate (BRH)')), h('b', { class: 'nt' }, '…')));
  api('GET', '/rates').then((b) => {
    const ext = (code, kids) => h('a', { href: CENTRAL_BANKS[code], target: '_blank', rel: 'noopener', title: t('Check it at the central bank') }, ...kids, ' ↗');
    el.replaceChildren(
      h('summary', {}, icon('bank'), h('span', {}, t('Bank rate (BRH)')), h('b', { class: 'nt' }, '1 USD = ' + nfmt(b.usd) + ' HTG')),
      h('div', { class: 'brate-pop' },
        ext('USD', [h('b', {}, t('Bank of the Republic of Haiti')), h('span', { class: 'nt' }, ' · 1 USD = ' + nfmt(b.usd, 4) + ' HTG')]),
        ...b.rows.filter((r) => r.code !== 'USD' && CENTRAL_BANKS[r.code]).map((r) => ext(r.code, [h('b', {}, r.country), h('span', { class: 'nt' }, ' · 1 USD = ' + nfmt(r.per_usd, r.per_usd > 100 ? 0 : 2) + ' ' + r.code)])),
        h('small', { class: 'mute' }, t('Tap a line to check it at that central bank.')),
        h('button', { type: 'button', class: 'btn alt sm', onclick: () => { el.open = false; } }, t('Close'))));
  }).catch(() => {});
  // A tap anywhere else closes it too.
  document.addEventListener('click', (e) => { if (el.open && document.body.contains(el) && !el.contains(e.target)) el.open = false; });
  return el;
}

async function marketView(app) {
  const u = me.user;
  const asset = h('select', { 'aria-label': 'USDT / USDC' }, h('option', { value: '' }, 'USDT + USDC'), h('option', {}, 'USDT'), h('option', {}, 'USDC'));
  const pay = h('select', { 'aria-label': t('Payment') }, h('option', { value: '' }, t('All payment types')), h('option', { value: 'MONCASH' }, 'MonCash'), h('option', { value: 'NATCASH' }, 'NatCash'), h('option', { value: 'BANK' }, t('Bank')));
  const box = h('div', { class: 'mk-list' });
  const stamp = h('span', { class: 'mk-stamp' }, '');
  // One list. Each ad says what it is. The filter keeps one kind: '' = all, SELL = ads that sell USDT, BUY = ads that buy USDT.
  // People abroad without an Entrepreneur account do not buy USDT here: they start on the buyers.
  const noBuy = u.book === 'DIASPORA' && !u.entrepreneur;
  let kind = marketSide === 'BUY' || noBuy ? 'BUY' : (window.__mkAll ? '' : 'SELL'); window.__mkAll = false;
  const seg = h('div', { class: 'mk-kinds' });
  const paintSeg = () => seg.replaceChildren(...[['', 'All ads'], ['SELL', 'Sellers'], ['BUY', 'Buyers']].map(([k, label]) =>
    h('button', { type: 'button', class: 'schip' + (k === kind ? ' on' : ''), onclick: () => { kind = k; if (k) marketSide = k; track('act', 'market', { a: 'mk_filter', v: k || 'ALL' }); paintSeg(); load(); } }, t(label))));
  const adRow = (a) => {
    const sell = a.side === 'SELL';
    const act1 = a.owner_id === u.id ? h('span', { class: 'mute' }, t('your ad'))
      : (sell && u.book === 'DIASPORA' && !u.entrepreneur) ? null
      : a.owner_offline ? h('button', { class: 'btn sm alt', onclick: () => takeAd(a) }, t('Reserve'))
      : h('button', { class: 'btn sm ' + (sell ? 'good' : 'danger'), onclick: () => takeAd(a) }, sell ? t('Buy USDT') : t('Sell USDT'));
    return h('div', { class: 'mk-row' },
      h('div', { class: 'mk-who link', title: t('See profile'), onclick: () => go('u/' + a.owner_id) }, avatarEl(a.owner_id, a.owner_name, a.has_avatar),
        h('div', {}, h('strong', {}, a.owner_name, a.id_verified ? h('span', { class: 'vtick', title: 'ID verified' }, '✓') : null), h('div', { class: 'mute small' }, whoLine(a)), repBadges(a))),
      h('div', { class: 'mk-price' }, h('span', { class: 'mk-tag ' + (sell ? 'sell' : 'buy') }, sell ? t('Sells USDT') : t('Buys USDT')), h('b', {}, money(a.price_htg), h('i', {}, ' HTG'))),
      h('div', { class: 'mk-avail' }, h('small', {}, t('Available')),
        h('b', {}, usd(a.remaining) + ' ' + a.asset), h('span', { class: 'mute small' }, ' = ' + adTotal(a))),
      h('div', { class: 'mk-pay' }, payChips(a), lockBadge(a), offlineBadge(a)),
      h('div', { class: 'mk-act' }, act1,
        h('button', { type: 'button', class: 'ibtn sm', title: t('Share this ad'), 'aria-label': t('Share this ad'), onclick: () => shareAd(a) }, icon('share'))));
  };
  const loadRaw = async () => {
    const get = (side) => { const qs = new URLSearchParams({ side }); if (asset.value) qs.set('asset', asset.value); if (pay.value) qs.set('pay_type', pay.value); return api('GET', '/ads?' + qs).then((r) => r.map((x) => ({ ...x, side }))); };
    const [sells, buys] = await Promise.all([kind === 'BUY' ? [] : get('SELL'), kind === 'SELL' ? [] : get('BUY')]);
    sells.sort((x, y) => x.price_htg - y.price_htg); buys.sort((x, y) => y.price_htg - x.price_htg);
    const ads = [...sells, ...buys];
    box.replaceChildren(ads.length ? h('div', {}, h('div', { class: 'mk-th' }, [t('Trader'), t('Price'), t('Available · Limits'), t('Payment'), ''].map((x) => h('span', {}, x))), ads.map(adRow))
      : h('div', { class: 'mk-empty' }, icon('megaphone'), h('b', {}, t('No ads right now.')), h('span', {}, t('New ads show here by themselves.'))));
    stamp.textContent = t('Updated') + ' ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };
  const load = act(loadRaw);
  [asset, pay].forEach((s) => s.addEventListener('change', load));
  paintSeg();
  app.append(h('div', { class: 'mk' },
    h('div', { class: 'mk-top' }, h('div', { class: 'mk-title' }, h('h2', {}, t('MarketPlace')), h('span', { class: 'mk-live' }, h('i', { class: 'livedot' }), 'LIVE'), stamp), bankRateChip()),
    h('div', { class: 'mk-main card' },
      h('div', { class: 'mk-filters' }, seg, h('div', { class: 'mk-sel' }, asset, pay)),
      scamRule(true), box)));
  load();
  // Keep the market alive: refresh every 20 seconds while this page is open.
  const timer = setInterval(() => { if (!document.body.contains(box)) clearInterval(timer); else if (!document.hidden) loadRaw().catch(() => {}); }, 20000);
}

// Trust badges for a trader. Real numbers only: a new trader is shown as new, never with a made-up score.
// Where the seller is. Outside Haiti shows the city and country they wrote (London, UK), not "Diaspora".
function placeText(a) {
  if (a.department === 'Diaspora') return a.area || L3({ en: 'Outside Haiti', fr: 'Hors d\'Haïti', ht: 'Andeyò Ayiti' });
  return (a.area ? a.area + ', ' : '') + a.department;
}
function repBadges(a, noLoc) {
  const out = [];
  const trades = a.trades || 0, pct = a.completion_pct;
  const b = (cls, ic, text) => h('span', { class: 'badge ' + cls }, ic ? icon(ic) : null, h('span', {}, text));
  if (a.agent_kind === 'HAITI') out.push(b('biz', 'shield', t('National Agent')));
  else if (a.agent_kind === 'OVERSEAS') out.push(b('biz', 'globe', t('International Agent')));
  if (a.is_business) out.push(b('biz', 'building', t('Commercial Seller')));
  if (trades >= 50 && pct >= 97) out.push(b('top', 'award', t('Top seller')));
  else if (trades >= 10 && pct >= 95) out.push(b('top', 'star', t('Trusted trader')));
  if (a.id_verified) out.push(b('ok', 'shield', t('ID verified')));
  if ((a.response_min && a.response_min <= 10) || (a.avg_release_min != null && a.avg_release_min <= 10)) out.push(b('fast', 'bolt', t('Fast')));
  if (trades > 0 && pct != null) out.push(b('', null, pct + '% completed'));
  if (a.avg_release_min != null) out.push(b('', 'clock', 'releases in ~' + (a.avg_release_min < 1 ? '1' : a.avg_release_min) + ' min'));
  else if (a.response_min) out.push(b('', 'clock', (({ ht: 'reponn nan ~', fr: 'répond en ~' })[lang] || 'replies in ~') + a.response_min + ' min'));
  if (a.department && !noLoc) out.push(b('loc', 'pin', placeText(a)));
  if (!trades) out.push(h('span', { class: 'badge new' }, 'New trader'));
  if (a.no_locks > 0) out.push(b('warnb', 'warn', a.no_locks + ' ' + t(a.no_locks === 1 ? 'missed lock' : 'missed locks')));
  return h('div', { class: 'badges' }, out);
}
// Sell ads: is the USDT already locked, or does the seller lock it after you order?
function lockBadge(a) {
  if (a.side !== 'SELL') return null;
  // The seller's USDT is already in their account: it locks by itself the moment you order.
  if (a.lock_mode === 'MATCH' && a.funded) return h('span', { class: 'badge softok', title: t(cfg.option_c ? 'The USDT is in the seller\'s account. The seller approves the lock after you order. Pay only when the order says it is locked.' : 'The USDT is in the seller\'s account. It locks by itself when you order.') }, h('i', { class: 'livedot' }), h('span', {}, t('Money available, ready to lock')));
  return a.lock_mode === 'MATCH'
    ? h('span', { class: 'badge warnb', title: t('The seller locks the USDT after you order. Pay only when the order says it is locked.') }, icon('clock'), h('span', {}, t('Locks when you order')))
    : h('span', { class: 'badge ok', title: t(cfg.option_c ? 'The USDT is set aside for this ad. The seller approves the lock after you order. Pay only when the order says it is locked.' : 'The USDT is already locked. You can pay as soon as you order.') }, icon('lock'), h('span', {}, t(cfg.option_c ? 'USDT set aside' : 'USDT locked')));
}
const whoLine = (a) => `${a.trades} trade${a.trades === 1 ? '' : 's'}` + (a.rating ? ` · ${a.rating}★` : '');

// The golden rule. Shown on the market, before buying, and on the order page.
function scamRule(compact) {
  return h('div', { class: 'scamrule' + (compact ? ' sm' : '') }, h('div', { class: 'sr-ic' }, '🛡️'),
    h('div', {}, h('b', {}, 'Buy only from people selling on Ayiti P2P.'),
      h('span', {}, ' Someone who really has USDT or USDC will lock it here. Never send your hard-earned money to anyone outside an order. Pay only after the app shows the crypto is locked.')));
}

// ---------- public business profile: anyone can check a trader before buying ----------
const SLA = (n) => n < 60 ? n + ' min' : (n / 60) + ' h';
function lightbox(src) {
  const back = h('div', { class: 'modal-back lb', onclick: () => back.remove() }, h('img', { src, alt: '' }), h('button', { class: 'lbx', onclick: () => back.remove() }, '✕'));
  document.body.append(back);
}
async function publicProfileView(app, id) {
  const p = await api('GET', '/public/profile/' + id);
  const mine = me && me.user.id === p.id;
  const since = new Date(p.member_since).toLocaleDateString([], { month: 'long', year: 'numeric' });
  const stat = (big, lab) => h('div', { class: 'pst' }, h('b', {}, big), h('span', {}, lab));
  const stars = (n) => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));
  const adRow = (ad) => {
    const full = { ...ad, owner_id: p.id, owner_name: p.name, has_avatar: p.has_avatar, bio: p.bio, member_since: p.member_since, trades: p.trades, rating: p.rating,
      completion_pct: p.completion_pct, avg_release_min: p.avg_release_min, id_verified: p.id_verified, is_business: p.is_business, agent_kind: p.agent_kind, department: p.department, area: p.area, response_min: p.response_min };
    return h('div', { class: 'pad' },
      h('div', {}, h('div', { class: 'lab' }, ad.side === 'SELL' ? t('Sells') : t('Buys')), h('div', { class: 'price' }, money(ad.price_htg), h('small', {}, ' HTG'))),
      h('div', {}, h('div', {}, usd(ad.remaining) + ' ' + ad.asset), h('div', { class: 'mute' }, adTotal(ad)), payChips(ad)),
      mine ? h('span', { class: 'mute' }, 'your ad') : token && me ? h('button', { class: 'btn sm ' + (ad.side === 'SELL' ? 'good' : 'danger'), onclick: () => takeAd(full) }, ad.side === 'SELL' ? t('Buy USDT') : t('Sell USDT'))
        : h('button', { class: 'btn sm good', onclick: () => go('welcome') }, t('Create my free account')));
  };
  app.append(h('div', { class: 'pprof' },
    h('div', { class: 'back', onclick: () => history.length > 1 ? history.back() : go('market') }, '← ' + t('Back')),
    // Like a poster: a cover on top (their own picture, or the house colours), the name big, the proof right under.
    p.has_cover ? h('div', { class: 'pp-cover' }, h('img', { src: '/api/cover/' + p.id, alt: '' })) : h('div', { class: 'pp-cover brand' }, h('span', {}, p.is_business || p.entrepreneur ? t('Entrepreneur') : 'Ayiti P2P')),
    h('div', { class: 'card pp-head oncover' },
      h('div', { class: 'pp-av' }, avatarEl(p.id, p.name, p.has_avatar, 'xl'), p.id_verified ? h('span', { class: 'pp-tick', title: 'ID verified' }, '✓') : null),
      h('div', { class: 'pp-id' },
        h('h1', {}, p.name.split(' · ')[0]),
        p.name.includes(' · ') ? h('div', { class: 'pp-role' }, p.name.split(' · ').slice(1).join(' · ')) : null,
        repBadges(p, true),
        h('div', { class: 'pp-meta' },
          p.department ? h('span', {}, (p.department === 'Diaspora' ? '🌍 ' : '📍 ') + placeText(p)) : null,
          p.response_min ? h('span', {}, '⏱ ' + t('Replies in about') + ' ' + SLA(p.response_min)) : null,
          h('span', {}, '📅 ' + t('Member since') + ' ' + since)),
        p.bio ? h('p', { class: 'pp-bio' }, p.bio) : null,
        mine ? h('button', { class: 'btn alt sm', onclick: () => go('profile') }, '✏️ ' + t('Edit my profile')) : null)),
    h('div', { class: 'pst-grid pstrip' },
      stat(p.trades, t('Trades done')),
      stat(p.completion_pct != null ? p.completion_pct + '%' : '—', t('Completion')),
      stat(p.avg_release_min != null ? '~' + Math.max(1, p.avg_release_min) + ' min' : '—', t('Average release')),
      stat(p.rating ? Number(p.rating).toFixed(1) + '★' : '—', `${p.ratings_count} ${t('reviews')}`),
      stat(p.volume ? usd2(p.volume) : '0', t('USDT traded'))),
    h('div', { class: 'card' }, h('h3', { class: 'ct' }, t('Active ads')), p.ads.length ? h('div', { class: 'pads' }, p.ads.map(adRow)) : h('p', { class: 'mute' }, t('No active ads right now.'))),
    scamRule(),
    h('div', { class: 'card' }, h('h3', { class: 'ct' }, t('Reviews')), p.reviews.length ? h('div', { class: 'reviews' }, p.reviews.map((rv) => h('div', { class: 'rev' },
      h('div', { class: 'rev-top' }, h('span', { class: 'stars' }, stars(rv.stars)), h('b', {}, rv.by_name), h('span', { class: 'mute' }, new Date(rv.created_at).toLocaleDateString())),
      rv.comment ? h('p', {}, rv.comment) : null))) : h('p', { class: 'mute' }, t('No reviews yet. Reviews come from real, finished trades only.')))));
}


function safetyView(app) {
  const step = (n, title, text) => h('div', { class: 'sstep' }, h('div', { class: 'snum' }, n), h('div', {}, h('b', {}, title), h('div', { class: 'mute' }, text)));
  app.append(h('div', { class: 'card narrow2' },
    h('h2', {}, 'How your money stays safe'),
    h('p', { class: 'mute' }, 'Short and simple. This is how every trade works here.'),
    step(1, 'The seller\'s crypto is locked first', 'Before a buyer pays anything, we lock the seller\'s USDT. The seller cannot take it back.'),
    step(2, 'The buyer pays the seller directly', 'Gourdes go from the buyer to the seller by MonCash, NatCash or bank. We never hold gourdes.'),
    step(3, 'The seller checks, then releases', 'The seller looks at their own account. Only when the money is there, they press release.'),
    step(4, 'Problem? Staff decide', 'If something is wrong, open a dispute. Both sides upload proof. A staff agent decides. Big orders need two agents.'),
    h('h3', {}, 'Rules that protect you'),
    h('ul', { class: 'rules' },
      h('li', {}, 'Only real, ID-checked people can trade. The name on the payment account must match the ID.'),
      h('li', {}, 'The platform never releases crypto by itself. A timer alone never sends money.'),
      h('li', {}, 'If the seller goes quiet, a dispute opens automatically.'),
      h('li', {}, 'Every message and proof is kept, so staff can see what happened.'),
      h('li', {}, 'Fake proof or scams mean a ban.')),
    scamRule(),
    h('h3', {}, 'Stay safe yourself'),
    h('ul', { class: 'rules' },
      h('li', {}, 'MonCash or NatCash slow? A payment can show "sent" before it arrives, or come back later. Sellers: press "Not in my account yet" instead of fighting. Buyers: keep your SMS receipt and transaction number.'),
      h('li', {}, 'Never pay outside the order. Never share your PIN or password.'),
      h('li', {}, 'Sellers: never release because of a screenshot. Look at your own account.'),
      h('li', {}, 'Buyers: write the payment code in the note, and pay the exact amount.')),
    h('button', { class: 'btn big-btn', onclick: () => go('market') }, 'Go to the market')));
}

// Banks on the BRH list (Banque de la République d'Haïti), with their official logos.
const BANKS = [['Sogebank', 'sogebank'], ['Unibank', 'unibank'], ['BNC', 'bnc'], ['BUH', 'buh'], ['Capital Bank', 'capital'], ['Sogebel', 'sogebel'], ['BPH', 'bph'], ['BNDA', null], ['Other', null]];
// Official bank links, opened in a new tab so the person can pay from their own bank. Checked against each bank's own site.
// No Haitian bank offers an API, so Ayiti P2P cannot connect to a bank account: the person stays in their own bank and we never see a login.
// 'login' = the bank's online-banking page. 'site' = the bank's home page (the login is on it). Banks with no checked link have no button.
const BANK_LINKS = {
  sogebank: { url: 'https://www.sogebanking.com/', kind: 'login' },
  sogebel: { url: 'https://www.sogebelonline.com/ibanking/', kind: 'login' },
  unibank: { url: 'https://www.unibankhaiti.com/', kind: 'site' },
  'capital bank': { url: 'https://www.capitalbankhaiti.com/', kind: 'site' },
};
const bankLink = (name) => BANK_LINKS[String(name || '').trim().toLowerCase()] || null;
const bankLogo = (name) => { const b = BANKS.find(([n]) => n.toLowerCase() === String(name || '').trim().toLowerCase()); return b && b[1] ? 'img/bank/' + b[1] + '.png' : null; };
// Small logo for an account: the bank's logo, or MonCash / NatCash.
function accLogo(p) {
  const src = p.type === 'BANK' ? (bankLogo(p.bank_name) || '').replace('.png', '-sq.png') || null : (cfg.pay_logos || {})[p.type];
  return src ? h('img', { class: 'acclogo' + (p.type === 'BANK' ? ' bank' : ''), src, alt: '' }) : h('span', { class: 'acclogo none' }, p.type === 'BANK' ? '🏦' : '•');
}
// Bank picker: a grid of bank logos. Returns the element and a function that gives the chosen name.
function bankPicker() {
  let cur = 'Sogebank';
  const other = h('input', { placeholder: 'Bank name', class: 'hidden' });
  const grid = h('div', { class: 'bgrid' });
  grid.append(...BANKS.map(([n, k]) => h('button', { type: 'button', class: 'btile' + (n === cur ? ' on' : ''), 'data-n': n, onclick: () => {
    cur = n; [...grid.children].forEach((c) => c.classList.toggle('on', c.dataset.n === n)); other.classList.toggle('hidden', n !== 'Other'); if (n === 'Other') other.focus();
  } }, k ? h('img', { src: 'img/bank/' + k + '.png', alt: n }) : h('b', {}, n === 'Other' ? 'Other bank' : n), h('small', {}, n === 'Other' ? '' : n))));
  return { el: h('div', {}, grid, other), value: () => (cur === 'Other' ? other.value.trim() : cur) };
}

const PAY_NAME = { MONCASH: 'MonCash', NATCASH: 'NatCash', BANK: 'Bank' };
// Payment badge: the official logo if the file is on the server, otherwise the name. Same clean white badge for all.
const payBadge = (p) => h('span', { class: 'paybadge' }, (cfg.pay_logos || {})[p] ? h('img', { src: cfg.pay_logos[p], alt: '' }) : p === 'BANK' ? h('span', { class: 'pbi' }, '🏦') : null, h('b', {}, PAY_NAME[p] || p));
const payChips = (a) => h('div', { class: 'paychips' }, (a.pay_types || [a.pay_type]).map(payBadge));

const accLabel = (p) => (p.linked ? p.account_name + ' (extra) · ' : '') + `${p.bank_name || PAY_NAME[p.type] || p.type} · ${p.account_ref}` + (p.linked ? '' : ` · ${p.account_name}`);

// Seller is offline: ads stay visible, nobody can order, but people can reserve an amount and a time.
const backAt = (v) => new Date(v).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const offlineBadge = (a) => a.owner_offline ? h('span', { class: 'offbadge' }, icon('moon'), ' ', h('span', {}, 'Offline until'), ' ' + backAt(a.owner_back_at)) : null;
async function reserveView(a) {
  const P = Number(a.price_htg);
  let mineR = [];
  try { mineR = (await api('GET', '/reservations')).filter((x) => x.ad_id === a.id); } catch {}
  const amount = h('input', { inputmode: 'decimal', placeholder: a.asset + ' ' + t('Amount') });
  const sum = h('div', { class: 'mute' });
  const pad = (n) => String(n).padStart(2, '0');
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const backD = new Date(a.owner_back_at);
  const at = h('input', { type: 'datetime-local', value: local(new Date(backD.getTime() + 30 * 60000)), min: local(new Date()) });
  amount.addEventListener('input', () => { const v = Number(amount.value || 0); sum.textContent = v ? `≈ ${money(v * P, 0)} HTG` : ''; });
  const cur = mineR[0];
  const body = [h('div', { class: 'backrow' }, h('button', { class: 'back', onclick: () => location.hash.startsWith('#ad/') ? go('market') : route() }, '← Back to market')),
    h('h2', {}, `${a.side === 'SELL' ? t('Buy USDT') : t('Sell USDT')} @ ${money(a.price_htg)} HTG`),
    h('div', { class: 'alertbar info' }, icon('moon'), ' ', h('b', {}, a.owner_name), ' ', h('span', {}, 'is offline until'), ' ', h('b', { class: 'nt' }, backAt(a.owner_back_at)), '. ',
      h('span', {}, 'You can reserve an amount now. When the seller is online we send you a notification and you start the order.')),
    h('div', { class: 'kv' }, kv([['Available', `${usd(a.remaining)} ${a.asset}`], [t('For all of it'), adTotal(a)]])),
    cur ? h('div', { class: 'alertbar good' }, icon('check'), ' ', h('span', {}, 'You reserved'), ' ', h('b', { class: 'nt' }, `${usd(cur.amount)} ${a.asset}`), cur.want_at ? [' · ', backAt(cur.want_at)] : null, ' ',
      h('button', { class: 'linkbtn', onclick: act(async () => { await api('DELETE', '/reservations/' + cur.id); toast(t('Reservation cancelled')); reserveView(a); }) }, t('Cancel reservation'))) : null,
    h('label', {}, t('How much do you want to reserve?')), amount, sum,
    h('label', {}, t('When do you want to do it?')), at,
    h('p', { class: 'mute small' }, t('Your reservation only keeps this amount for you. No money moves until you start the order.')),
    h('button', { class: 'btn big-btn', onclick: act(async () => {
      if (!Number(amount.value)) throw new Error(t('Write how much to reserve.'));
      await api('POST', `/ads/${a.id}/reserve`, { amount: String(Number(amount.value)), want_at: at.value ? new Date(at.value).toISOString() : undefined });
      toast(t('Reserved. We tell you when the seller is online.')); reserveView(a);
    }) }, t('Reserve'))];
  $('#app').replaceChildren(h('div', { class: 'card narrow' }, body));
}
function takeAd(a) {
  if (a.owner_offline && a.owner_id !== me.user.id) return reserveView(a);
  const P = Number(a.price_htg);
  // If what is left is worth less than the minimum, the next person takes all of it (the ad never gets stuck).
  const noSplit = a.allow_split === false;
  const rest = Number(a.remaining) * P, tail = noSplit || rest < Number(a.min_order_htg);
  const minH = tail ? rest : Number(a.min_order_htg), maxH = tail ? rest : Math.min(Number(a.max_order_htg), Math.floor(rest));
  const LF = Number(cfg.lock_fee || 0);
  // People can type the amount in gourdes (most natural) or in USDT. We always send USDT to the server.
  let unit = 'HTG';
  const amount = h('input', { inputmode: 'decimal', placeholder: 'Amount', value: tail ? rest.toFixed(2) : '' });
  if (tail) amount.readOnly = true;
  const unitSeg = h('div', { class: 'seg unitseg' }, ['HTG', a.asset].map((u2, i) => h('button', { type: 'button', class: i ? '' : 'on', onclick: (e) => {
    const v = Number(amount.value || 0);
    if (u2 !== unit && v) amount.value = u2 === 'HTG' ? (v * P).toFixed(2) : (v / P).toFixed(2);
    unit = u2; unitSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); upd();
  } }, u2 === 'HTG' ? 'Gourdes (HTG)' : u2)));
  const total = h('div', { class: 'mk-lg' }, '0 HTG'), other = h('div', { class: 'mute' }), feeLine = h('div', { class: 'feeline' });
  // USDT with 2 decimals, nudged to stay inside the order limits.
  const usdtOf = () => {
    if (tail) return Number(a.remaining);
    const v = Number(amount.value || 0); let u2 = Math.round((unit === 'HTG' ? v / P : v) * 100) / 100;
    if (u2 && u2 * P < minH - 0.005) u2 = Math.round((u2 + 0.01) * 100) / 100;
    if (u2 * P > maxH + 0.005) u2 = Math.round((u2 - 0.01) * 100) / 100;
    return u2;
  };
  const upd = () => {
    const u2 = usdtOf(), htg = u2 * P;
    total.textContent = (a.side === 'SELL' ? '' : '') + money(htg) + ' HTG';
    other.textContent = `= ${usd2(u2)} ${a.asset}` + (htg && (htg < minH - 0.01 || htg > maxH + 0.01) ? `  ·  must be ${money(minH, 0)} – ${money(maxH, 0)} HTG` : '');
    other.classList.toggle('badtxt', !!htg && (htg < minH - 0.01 || htg > maxH + 0.01));
    // Who pays what: the buyer pays the lock fee, the seller pays the platform fee.
    const sellFee = cfg.owner_no_fee && me && me.user && me.user.role === 'ADMIN' ? 0 : Math.trunc(u2 * Number(cfg.fee_rate || 0) * 1e6) / 1e6;
    feeLine.replaceChildren(!u2 ? '' : a.side === 'SELL'
      ? h('span', {}, h('b', {}, `You get: ${usd2(Math.max(0, u2 - LF))} ${a.asset}`), ' ', h('span', { class: 'mute' }, `(${usd2(u2)} − ${usd2(LF)} `, h('span', {}, 'Lock fee'), ')'))
      : h('span', {}, h('b', {}, `You lock: ${usd2(u2 + sellFee)} ${a.asset}`)));
  };
  amount.addEventListener('input', upd); upd();
  // Came from "the seller is online": fill in what was reserved.
  if (!tail) api('GET', '/reservations').then((rs) => { const r = rs.find((x) => x.ad_id === a.id && x.state === 'NOTIFIED'); if (r && !amount.value) { amount.value = unit === 'HTG' ? (Number(r.amount) * P).toFixed(2) : Number(r.amount).toFixed(2); upd(); } }).catch(() => {});
  const types = a.pay_types || [a.pay_type];
  // Buying from a seller: choose how you pay. Selling to a buyer: choose which of your accounts gets paid.
  let payWith = types[0];
  const paySeg = h('div', { class: 'seg payseg' }, types.map((tp, i) => h('button', { class: i ? '' : 'on', onclick: (e) => {
    payWith = tp; paySeg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } }, payBadge(tp))));
  const mine = (me.payment_methods || []).filter((p) => types.includes(p.type) && p.verified && p.active !== false);
  const addType = h('select', {}, types.map((tp) => h('option', { value: tp }, PAY_NAME[tp] || tp)));
  const pm = h('select', {}, mine.map((p) => h('option', { value: p.id }, accLabel(p))));
  const nm = h('input', { value: me.user.full_name }), nr = h('input', { inputmode: 'numeric', placeholder: 'Phone number or bank account number' });
  const bank = bankPicker(), bankRow = h('div', { class: addType.value === 'BANK' ? '' : 'hidden' }, h('label', {}, 'Which bank?'), bank.el);
  addType.addEventListener('change', () => bankRow.classList.toggle('hidden', addType.value !== 'BANK'));
  const addBox = h('div', { class: 'addacc' + (mine.length ? ' hidden' : '') },
    h('p', { class: 'mute' }, mine.length ? 'Add another account.' : `You have no ${types.map((x) => PAY_NAME[x]).join(' / ')} account yet. Add one. The name must match your ID.`),
    h('label', {}, 'Type'), addType, bankRow,
    h('label', {}, 'Name on the account'), nm, h('label', {}, 'Number'), nr,
    h('button', { class: 'btn alt sm', onclick: act(async () => {
      const r = await api('POST', '/payment-methods', { type: addType.value, account_name: nm.value.trim(), account_ref: nr.value.trim(), bank_name: addType.value === 'BANK' ? bank.value() : undefined });
      me = await api('GET', '/me');
      if (!r.verified) { toast('Saved, but the name does not match your ID yet. Staff must approve it.', true); }
      takeAd(a);
    }) }, 'Save account'));
  const body = [h('div', { class: 'backrow' }, h('button', { class: 'back', onclick: () => location.hash.startsWith('#ad/') ? go('market') : route() }, '← Back to market'),
      h('button', { type: 'button', class: 'linkbtn sharebtn', onclick: () => shareAd(a) }, icon('share'), ' ', h('span', {}, t('Share this ad')))),
    h('h2', {}, `${a.side === 'SELL' ? t('Buy USDT') : t('Sell USDT')} @ ${money(a.price_htg)} HTG`),
    h('div', { class: 'tcard' }, avatarEl(a.owner_id, a.owner_name, a.has_avatar),
      h('div', {}, h('b', {}, a.owner_name), h('div', { class: 'mute' }, whoLine(a) + ' · member since ' + new Date(a.member_since).toLocaleDateString([], { month: 'short', year: 'numeric' })), a.bio ? h('div', { class: 'bio' }, a.bio) : null, repBadges(a),
        h('a', { href: '#u/' + a.owner_id, class: 'plink' }, 'See full profile and reviews ›'))),
    scamRule(true),
    a.side === 'SELL' && a.lock_mode === 'MATCH' ? h('div', { class: 'alertbar info' }, '⏳ ', h('b', {}, t('The USDT is not on hold yet.')),
      ' ', t('You do not both need to be here. You choose how long the seller has to transfer it. Do not pay until this page says it is on hold.')) : null,
    h('div', { class: 'kv' }, kv([['Available', `${usd(a.remaining)} ${a.asset}  (≈ ${money(Number(a.remaining) * P, 0)} HTG)`],
      [t('For all of it'), adTotal(a)], [a.side === 'SELL' ? 'Seller accepts' : 'Buyer pays with', types.map((x) => PAY_NAME[x]).join(', ')]])),
    h('label', {}, 'How much?'), unitSeg, amount,
    noSplit ? h('div', { class: 'alertbar info' }, h('b', {}, t('All at once.')), ' ', t('This ad is not split. You take all of it:'), ' ', h('b', { class: 'nt' }, `${usd(a.remaining)} ${a.asset}`)) :
    tail ? h('div', { class: 'mute' }, `Only ${usd(a.remaining)} ${a.asset} is left. You take all of it.`) : h('div', { class: 'mute' }, `From ${money(minH, 0)} to ${money(maxH, 0)} HTG.`),
    h('div', { class: 'sumbox' }, h('div', { class: 'mute' }, a.side === 'SELL' ? 'You pay' : 'You receive'), total, other, feeLine)];
  if (a.side === 'SELL') body.push(h('label', {}, 'How will you pay?'), paySeg);
  const lockFor = h('select', {}, [['15', '15 minutes'], ['30', '30 minutes'], ['60', '1 hour'], ['120', '2 hours']].map(([v, l]) => h('option', { value: v }, l)));
  lockFor.value = '30';
  if (a.side === 'SELL' && a.lock_mode === 'MATCH') body.push(h('label', {}, t('How long does the seller have to put the USDT on hold?')), lockFor,
    h('p', { class: 'mute' }, t('You set this. If they do not transfer it in time, the order stops and you pay nothing.')));
  const destVal = h('input', { placeholder: t('Optional: a Binance or Coinbase USDT address (Arbitrum)') });
  if (a.side === 'SELL') body.push(h('label', {}, t('Where should the USDT go after?')), destVal,
    h('p', { class: 'mute' }, t('The USDT arrives first in your own wallet (Binance Wallet or MetaMask). Write an address here and you send it there with one tap when the trade is done.')));
  if (a.side === 'BUY') {
    body.push(h('label', {}, 'Where should the buyer send the gourdes?'), h('p', { class: 'mute' }, 'One of your accounts, or an extra account (see "Add extra accounts to receive").'), mine.length ? pm : null,
      mine.length ? h('button', { class: 'linkbtn', onclick: () => addBox.classList.toggle('hidden') }, '+ Add another number or account') : null, addBox);
  }
  body.push(h('button', { class: 'btn big-btn', onclick: act(async () => {
    if (a.side === 'BUY' && !mine.length) throw new Error('Add a payment account first.');
    // Getting gourdes: the USDT is locked from your Ayiti P2P account. Not there yet? Show how, only now.
    if (a.side === 'BUY') {
      const need = tail ? Number(a.remaining) : usdtOf();
      const have = Number(((me.wallet || []).find((w) => w.asset === a.asset) || {}).available || 0);
      if (have < need) return needUsdt(a.asset, need, have);
    }
    const where = destVal.value.trim();
    let o;
    try {
      o = await api('POST', '/orders', { ad_id: a.id, amount: tail ? String(a.remaining) : usdtOf().toFixed(2), payment_method_id: a.side === 'BUY' ? pm.value : undefined, pay_type: a.side === 'SELL' ? payWith : undefined, lock_minutes: a.lock_mode === 'MATCH' ? Number(lockFor.value) : undefined, payout_where: a.side === 'SELL' ? where : undefined });
    } catch (e) {
      // The USDT is released to the buyer's own wallet (it signs to take it out). Binance Wallet first.
      if (e.code === 'OWNER_OFFLINE') { const fresh = await api('GET', '/public/ad/' + a.id).catch(() => null); if (fresh && fresh.owner_offline) return reserveView(fresh); }
      if (e.code === 'BUYER_WALLET') return modal(t('Connect your wallet first'), h('div', { class: 'walletnote' },
        h('p', {}, t('The USDT you buy goes to your own wallet. Binance Wallet is the easiest: turn it on, sign once, then press "Continue" again.')),
        typeof binanceSwitch === 'function' ? binanceSwitch(() => {}) : null),
        [{ label: t('Close') }, { label: t('Connect another wallet'), cls: 'alt', run: () => setTimeout(() => connectWallet(() => {}), 0) }]);
      throw e;
    }
    go('order/' + o.id);
  }) }, 'Continue'));
  body.push(h('p', { class: 'mute center' }, a.lock_mode === 'MATCH' ? 'You do not both need to be here. Pay only after the page says the USDT is on hold.' : 'We lock the seller\'s USDT before you pay. ', a.lock_mode === 'MATCH' ? null : h('a', { href: '#safety' }, 'How it works')));
  $('#app').replaceChildren(h('div', { class: 'card narrow' }, body));
}

// ---------- orders ----------
const STATE_TEXT = {
  ORDER_CREATED: ['Locking the USDT', ''], AWAITING_PAYMENT: ['Waiting for the buyer to pay', 'warn'],
  PAID_CLAIMED: ['Buyer says paid. Seller must check', 'warn'], DISPUTED: ['In dispute. A staff agent decides', 'bad'],
  RELEASING: ['Sending USDT', ''], COMPLETED: ['Done', 'good'], REFUNDING: ['Returning USDT', ''],
  REFUNDED: ['Refunded to seller', ''], CANCELLED_TIMEOUT: ['Cancelled', ''],
};
// Status label. With a role it speaks to that person: "Your turn" vs "Waiting for…".
const MY_TURN = { BUYER: { AWAITING_PAYMENT: 'Your turn: pay' }, SELLER: { PAID_CLAIMED: 'Your turn: check and release', AWAITING_PAYMENT: 'Waiting for payment' } };
// Lock on match: while the seller has not locked yet, the seller must act and the buyer must wait (not pay).
const MATCH_WAIT = { SELLER: 'Your turn: transfer the USDT so it can be held', BUYER: 'Waiting for the seller. You do not both need to be here. Do not pay yet' };
const turnText = (s, role, lockMode) => (s === 'ORDER_CREATED' && lockMode === 'MATCH' && MATCH_WAIT[role]) || (role && MY_TURN[role] && MY_TURN[role][s]);
const statePill = (s, role, lockMode) => {
  const mine = turnText(s, role, lockMode);
  return h('span', { class: 'pill ' + (mine && mine.startsWith('Your') ? 'good' : STATE_TEXT[s][1]) }, mine || t(STATE_TEXT[s][0]));
};

function stepper(s) {
  const at = { ORDER_CREATED: 0, AWAITING_PAYMENT: 1, PAID_CLAIMED: 2, DISPUTED: 2, RELEASING: 3, COMPLETED: 4, REFUNDING: 3, REFUNDED: 4, CANCELLED_TIMEOUT: 4 }[s];
  const bad = ['DISPUTED', 'REFUNDING', 'REFUNDED', 'CANCELLED_TIMEOUT'].includes(s);
  const names = ['Locked', 'Pay', 'Seller checks', 'Release', 'Done'];
  return h('div', { class: 'steps' }, names.map((n, i) => h('div', { class: 'step' + (i < at ? ' done' : i === at ? (bad ? ' bad' : ' now') : '') }, i === 3 && ['REFUNDING', 'REFUNDED'].includes(s) ? 'Refund' : n)));
}

// New or changed terms: the person must accept them before using the app again. No way around it.
function termsGate() {
  const agree = h('input', { type: 'checkbox', class: 'chk' });
  const back = h('div', { class: 'modal-back terms-gate' });
  back.append(h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
    h('h2', {}, 'Our terms changed'), h('p', { class: 'mute' }, 'Please read and accept the Terms and Conditions to keep using Ayiti P2P.'),
    h('p', {}, h('a', { href: '#legal/terms', target: '_blank' }, '📄 Read the Terms and Conditions'), ' · ', h('a', { href: '#legal/privacy', target: '_blank' }, 'Privacy Policy')),
    h('label', { class: 'agree' }, agree, h('span', {}, 'I read and accept the Terms and Conditions. I understand Ayiti P2P is only a facilitator.')),
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn alt', onclick: logout }, t('Log out')),
      h('button', { class: 'btn', onclick: act(async () => {
        if (!agree.checked) throw new Error('Tick the box to accept.');
        await api('POST', '/me/accept-terms'); back.remove(); me = await api('GET', '/me');
      }) }, 'I accept'))));
  document.body.append(back);
}

// Small pop-up window used instead of the browser's plain confirm/prompt boxes.
function modal(title, body, actions) {
  const back = h('div', { class: 'modal-back' });
  const close = () => back.remove();
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
    h('button', { type: 'button', class: 'modal-x', 'aria-label': t('Close'), onclick: () => close() }, '×'), h('h2', {}, title), body,
    h('div', { class: 'modal-actions' }, actions.map((a) => h('button', { class: 'btn ' + (a.cls || 'alt'),
      onclick: act(async () => { if (a.run && (await a.run()) === false) return; close(); }) }, a.label))));
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  back.append(box); document.body.append(back);
  return close;
}

async function orderView(app, id) {
  const left = h('div', { class: 'col' }), right = h('div', { class: 'col' });
  app.append(h('div', { class: 'order-grid' }, left, right));
  let busy = false, lastView = null, sig = '', n = 0;
  const draw = async () => {
    if (busy) return; busy = true;
    try {
      const v = await api('GET', '/orders/' + id); lastView = v;
      const chat = await api('GET', `/orders/${id}/chat`);
      // Redraw only when something changed, so typing in a box is never wiped.
      const next = v.order.updated_at + '|' + v.events.length + '|' + chat.length + '|' + (v.dispute ? v.dispute.status : '') + '|' + v.evidence.length;
      if (next !== sig) { sig = next; renderOrder(left, v); renderChat(right, v, chat); }
    } catch (e) { toast(e.message, true); } finally { busy = false; }
  };
  await draw();
  const t0 = setInterval(() => { if (!app.isConnected) return clearInterval(t0); tickClock(lastView); if (++n % 4 === 0) draw(); }, 1000);
  timer = t0;
}

function tickClock(v) {
  const el = $('#clock'); if (!el || !v || !v.order.state_deadline) return;
  const skew = Date.now() - new Date(v.server_time).getTime();
  const end = new Date(v.order.state_deadline).getTime() + skew;
  const left = Math.round((end - Date.now()) / 1000);
  let txt = left >= 0 ? (left >= 3600 ? `${Math.floor(left / 3600)}h ${Math.floor(left % 3600 / 60)}m` : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`) : 'time is up';
  if (left < 0 && v.order.state === 'AWAITING_PAYMENT') {
    const g = Math.round((end + v.grace_min * 60000 - Date.now()) / 1000);
    txt = g > 0 ? `grace ${Math.floor(g / 60)}:${String(g % 60).padStart(2, '0')}` : 'refund soon';
    // Time is up: the buyer must not pay any more. The server refuses "I have paid" too.
    const pb = $('#paidbtn');
    if (pb && g <= 0 && !pb.disabled) { pb.disabled = true; pb.textContent = t('Time is up. Do not pay.'); pb.classList.replace('good', 'danger'); }
  }
  el.textContent = txt;
}

// Profile picture if the person has one, otherwise their first letter.
function avatarEl(id, name, has, cls = '') {
  const l = (name || '?').trim()[0].toUpperCase();
  const d = h('div', { class: 'avatar ' + cls }, l);
  if (has && id) { const img = h('img', { src: '/api/avatar/' + id + (window.__av && me && me.user.id === id ? '?v=' + window.__av : ''), alt: '' }); img.onerror = () => img.remove(); d.append(img); }
  return d;
}
const initial = (name) => (name || '?').trim()[0].toUpperCase();
const hm = (d) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const kv = (rows) => h('div', { class: 'kv' }, rows.filter(Boolean).map(([k, v]) => h('div', { class: 'kvrow' }, h('span', {}, k), h('b', {}, v))));

// ----- dispute window: reason, details, documents -----
const REASONS = {
  BUYER: ['I paid, but the seller did not release', 'The seller says they did not receive my payment', 'The seller asks for more money or wants to leave the app', 'Other'],
  SELLER: ['I did not receive the money', 'The amount I received is wrong', 'The payment came from a different name', 'Other'],
};
const DOC_KINDS = [['RECEIPT', 'Payment receipt'], ['STATEMENT', 'Account statement'], ['CHAT_EXPORT', 'Chat screenshot'], ['OTHER', 'Other document']];
const toB64 = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); });

async function uploadFiles(orderId, files, kind) {
  for (const f of files) await api('POST', `/orders/${orderId}/evidence/upload`, { kind, filename: f.name, data: await toB64(f) });
}

function filePicker() {
  const input = h('input', { type: 'file', multiple: true, accept: 'image/png,image/jpeg,image/webp,application/pdf', class: 'hidden' });
  const list = h('div', { class: 'files' });
  const box = h('label', { class: 'drop' }, input, h('div', { class: 'drop-ic' }, '⬆'), h('b', {}, 'Add photos or PDF'), h('span', { class: 'mute' }, 'PNG, JPG, WEBP or PDF. Up to 4 MB each.'));
  input.addEventListener('change', () => list.replaceChildren(...[...input.files].map((f) => h('div', { class: 'file' }, '📎 ' + f.name))));
  return { el: h('div', {}, box, list), files: () => [...input.files] };
}

function openDisputeWindow(v) {
  const o = v.order;
  const reason = h('select', {}, REASONS[v.role].map((r) => h('option', {}, r)));
  const text = h('textarea', { rows: 4, placeholder: 'Tell us what happened. Be clear and honest. Say the time, the amount and what you did.' });
  const kind = h('select', {}, DOC_KINDS.map(([k, l]) => h('option', { value: k }, l)));
  const pick = filePicker();
  modal('Open a dispute', h('div', {},
    h('p', { class: 'mute' }, 'A staff agent will read both sides and the proof, then decide. The crypto stays locked until then. Fake proof means a ban.'),
    h('label', {}, 'What is the problem?'), reason,
    h('label', {}, 'Details'), text,
    h('label', {}, 'Proof (you can also add it later)'), kind, pick.el),
  [{ label: 'Cancel' }, { label: 'Submit dispute', cls: 'danger', run: async () => {
    if (text.value.trim().length < 10) throw new Error('Write at least a few words about what happened.');
    await api('POST', `/orders/${o.id}/dispute`, { reason: `${reason.value}: ${text.value.trim()}`, ...(await signOrder(o.id, 'dispute')) });
    if (pick.files().length) await uploadFiles(o.id, pick.files(), kind.value).catch((e) => toast('Dispute opened, but a file failed: ' + e.message, true));
    toast('Dispute opened. A staff agent will review it.'); route();
  } }]);
}

function openReleaseWindow(v) {
  const o = v.order;
  modal('Unlock the crypto?', h('div', {},
    h('p', {}, 'Open your ', h('b', {}, v.payment ? v.payment.type : 'payment'), ' app or bank and look at your account. Only release when you can see the money.'),
    kv([['Amount to receive', money(o.total_htg) + ' HTG'], ['From', v.buyer.full_name], ['Payment note code', o.pay_reference]]),
    h('p', { class: 'warn-note' }, 'Once unlocked, it cannot be undone. Never unlock because of a screenshot alone. Look at your own account.'),
    h('p', { class: 'mute small' }, t('Ayiti P2P never calls or messages you to ask for a code or to unlock. The only site is ayitip2p.com.'))),
  [{ label: 'Not yet' }, { label: 'Yes, I received it. Unlock.', cls: 'good', run: async () => {
    await api('POST', `/orders/${o.id}/confirm`, cfg.chain ? await signRelease(o.id) : undefined); route();
  } }]);
}

function openCancelWindow(v) {
  modal('Cancel this order?', h('p', {}, 'Only cancel if you have NOT sent any money. If you already paid, press "I have paid" or open a dispute instead.'),
    [{ label: 'Keep order' }, { label: 'Yes, cancel', cls: 'danger', run: async () => { await api('POST', `/orders/${v.order.id}/cancel`); route(); } }]);
}

// Seller: "I will check within X minutes". Buyer: sees the promise.
function etaBox(v) {
  const o = v.order;
  if (!['AWAITING_PAYMENT', 'PAID_CLAIMED'].includes(o.state)) return null;
  if (v.role === 'BUYER') return o.seller_eta_min ? h('div', { class: 'etabar' }, '⏱ ', h('b', {}, `The seller will check and release within ${SLA(o.seller_eta_min)}`), ' after you pay.') : null;
  if (v.role !== 'SELLER') return null;
  return h('div', { class: 'card etacard' }, h('b', {}, '⏱ Tell the buyer how fast you will check'), h('p', { class: 'mute small' }, 'Buyers feel safe when they know. Keep your promise: it builds your rating.'),
    h('div', { class: 'chips' }, [5, 10, 15, 30, 60].map((m) => h('button', { class: 'chip' + (o.seller_eta_min === m ? ' on' : ''), onclick: act(async () => { await api('POST', `/orders/${o.id}/eta`, { minutes: m }); toast('The buyer can see it.'); route(); }) }, SLA(m)))));
}

// Before a dispute: rule out a slow MonCash / NatCash / bank first.
function preDispute(v) {
  const o = v.order, buyer = v.role === 'BUYER';
  if (v.provider_down) return modal('Disputes are paused for now', h('p', {}, (PAY_NAME[v.payment?.type] || 'This payment service') + ' has a known problem right now. Payments can arrive late. The crypto stays locked and safe. You can open a dispute when the service works again.'), [{ label: 'OK' }]);
  const paidAt = o.paid_at ? new Date(o.paid_at).getTime() : Date.now();
  const left = Math.ceil((paidAt + (v.dispute_wait_min || 0) * 60000 - Date.now()) / 60000);
  if (left > 0) return modal('Give the payment a little time', h('div', {}, h('p', {}, `MonCash, NatCash and bank payments can take some minutes to arrive. You can open a dispute in ${left} minute${left === 1 ? '' : 's'}.`),
    h('p', { class: 'mute' }, buyer ? 'Meanwhile, keep your receipt (the SMS and the transaction number) and chat with the seller here.' : 'Meanwhile, refresh your MonCash, NatCash or bank app and check your SMS messages.')), [{ label: 'OK' }]);
  if (o.delay_until && new Date(o.delay_until) > new Date()) return modal('Payment delay check is on', h('p', {}, `The seller asked for more time because the money may be delayed. You can open a dispute after ${hm(o.delay_until)} if it still has not arrived.`), [{ label: 'OK' }]);
  const items = buyer
    ? ['I have the receipt: the SMS or screenshot with the transaction number.', 'The money left my account (it was not reversed or refused).', 'I sent the exact amount to the account shown in this order.', 'I checked that MonCash / NatCash / my bank is working normally today.']
    : ['I refreshed my MonCash / NatCash / bank app and checked my SMS.', 'I looked for the code ' + o.pay_reference + ' and the exact amount.', 'I checked that MonCash / NatCash / my bank is working normally today.', 'I understand: if the money arrives later, I must unlock the crypto.'];
  const boxes = items.map((x) => { const c = h('input', { type: 'checkbox', class: 'chk' }); return [c, h('label', { class: 'agree' }, c, h('span', {}, x))]; });
  modal('Before you open a dispute', h('div', {},
    h('p', { class: 'mute' }, 'Sometimes MonCash or NatCash shows the money as sent, but it arrives later, or it goes back to the sender. Many problems fix themselves. Check these first:'),
    ...boxes.map((b) => b[1]),
    !buyer ? h('p', { class: 'mute small' }, 'Not sure yet? Press "Not in my account yet" instead: it gives the payment more time and keeps the crypto locked.') : null),
  [{ label: 'Cancel' }, { label: 'Continue to the dispute', cls: 'danger', run: async () => {
    if (!boxes.every((b) => b[0].checked)) throw new Error('Tick every box first.');
    openDisputeWindow(v);
  } }]);
}

function openDelayWindow(v) {
  modal('Money not in your account yet?', h('div', {},
    h('p', {}, 'Sometimes MonCash, NatCash or a bank shows "sent" before the money really arrives. Press the button to give the payment more time. The crypto stays locked, and nobody can open a dispute during this time.'),
    h('p', { class: 'mute' }, 'Each press adds 2 hours, up to 24 hours after the buyer paid. If the money arrives, unlock the crypto right away.')),
  [{ label: 'Cancel' }, { label: 'Give the payment more time', cls: 'good', run: async () => { await api('POST', `/orders/${v.order.id}/delay`); toast('More time added. The buyer can see it.'); route(); } }]);
}

function openReportWindow(v) {
  const kind = h('select', {}, h('option', { value: 'REVERSED' }, 'The payment was sent back (reversed)'), h('option', { value: 'OTHER' }, 'Another problem'));
  const note = h('textarea', { rows: 4, placeholder: 'What happened? When? Which transaction number?' });
  modal('Report a problem', h('div', {}, h('label', {}, 'What happened?'), kind, h('label', {}, 'Details'), note),
    [{ label: 'Cancel' }, { label: 'Send report', cls: 'danger', run: async () => { await api('POST', `/orders/${v.order.id}/report`, { kind: kind.value, note: note.value }); toast('Report sent. Our team will look at it.'); route(); } }]);
}

// Stars and a short review after a finished trade.
function rateBox(o) {
  let stars = 0;
  const row = h('div', { class: 'rate' });
  const comment = h('input', { placeholder: 'A short review (optional): fast, honest, friendly…', maxlength: 200 });
  const paint = () => row.replaceChildren(...[1, 2, 3, 4, 5].map((n) => h('button', { class: 'star' + (n <= stars ? ' on' : ''), onclick: () => { stars = n; paint(); } }, '★')));
  paint();
  return h('div', { class: 'ratebox' }, row, comment, h('button', { class: 'btn sm', onclick: act(async () => {
    if (!stars) throw new Error('Pick 1 to 5 stars.');
    await api('POST', `/orders/${o.id}/rate`, { stars, comment: comment.value }); toast('Thanks for your review.'); route();
  }) }, 'Send review'));
}

// ----- what the person should do now -----
function guide(v) {
  const o = v.order, r = v.role, s = o.state, buyer = r === 'BUYER', seller = r === 'SELLER';
  const dispBtn = h('button', { class: 'btn alt sm', onclick: () => preDispute(v) }, buyer ? 'Problem? Open a dispute' : 'Not received? Open a dispute');
  const delayBtn = h('button', { class: 'btn alt sm', onclick: () => openDelayWindow(v) }, '⏳ Not in my account yet');
  if (r === 'STAFF') return { tone: '', title: 'Staff view', text: 'You are reading this order as staff.', actions: [] };
  if (buyer && s === 'AWAITING_PAYMENT') return { tone: 'go', title: `Pay ${money(o.total_htg)} HTG now`, steps: [
      `Open your ${v.payment ? (v.payment.bank_name || PAY_NAME[v.payment.type] || v.payment.type) : 'payment'} app or bank.`, `Send exactly ${money(o.total_htg)} HTG to the account below.`,
      `Write the code ${o.pay_reference} in the payment note.`, 'Come back and press "I have paid".',
      t('Pay before the time is up. After that, do NOT pay: the order is cancelled and it counts against you.')],
    actions: [h('button', { class: 'btn good', id: 'paidbtn', onclick: act(async () => { await api('POST', `/orders/${o.id}/paid`, await signOrder(o.id, 'claim')); route(); }) }, 'I have paid'),
      h('button', { class: 'btn alt', onclick: () => openCancelWindow(v) }, 'Cancel order')] };
  if (seller && s === 'AWAITING_PAYMENT') return { tone: 'wait', title: 'Waiting for the buyer to pay', text: `Your USDT is locked and safe. The buyer must send ${money(o.total_htg)} HTG to your account. Do not release anything yet.`, actions: [] };
  if (buyer && s === 'PAID_CLAIMED' && v.option_c && o.auto_release_at) return { tone: 'wait', title: 'Waiting for the seller to confirm', text: tf('The seller is checking their account. If the seller neither releases nor opens a dispute before {t}, the USDT comes to you by itself.', { t: new Date(o.auto_release_at).toLocaleString() }), actions: [dispBtn] };
  if (buyer && s === 'PAID_CLAIMED') return { tone: 'wait', title: 'Waiting for the seller to confirm', text: 'The seller is checking their account. When they confirm, the USDT comes to you. If they do not answer in time, a dispute opens by itself.', actions: [dispBtn] };
  if (seller && s === 'PAID_CLAIMED' && v.payment && v.payment.is_receiver) return { tone: o.receiver_said === 'RECEIVED' ? 'go' : 'wait',
    title: o.receiver_said === 'RECEIVED' ? `${v.payment.account_name} got the money ✓` : o.receiver_said === 'NOT_RECEIVED' ? `${v.payment.account_name} says it did NOT arrive` : `Waiting for ${v.payment.account_name} to confirm`,
    text: o.receiver_said === 'RECEIVED' ? 'The account owner confirmed in the app. Unlock the crypto to finish.' : o.receiver_said === 'NOT_RECEIVED' ? 'Check with them. If the money never came, open a dispute. Do not unlock.' : `${v.payment.account_name} owns the receiving account. We asked them to check and confirm in the app. You can also check with them and unlock yourself.`,
    actions: [h('button', { class: 'btn good', onclick: () => openReleaseWindow(v) }, 'Unlock the crypto'), dispBtn] };
  if (seller && s === 'PAID_CLAIMED') return { tone: 'go', title: `Did ${money(o.total_htg)} HTG arrive in your account?`, text: `Check your ${v.payment ? (v.payment.bank_name || PAY_NAME[v.payment.type] || v.payment.type) : 'payment'} app or bank. Look for the code ${o.pay_reference}. Release only if you see the money.`
      + (v.option_c && o.auto_release_at ? ' ' + tf('If the money did not arrive, open a dispute before {t}. After that the USDT goes to the buyer by itself.', { t: new Date(o.auto_release_at).toLocaleString() }) : ''),
    actions: [h('button', { class: 'btn good', onclick: () => openReleaseWindow(v) }, 'Yes, I received it. Unlock the crypto'), delayBtn, dispBtn] };
  if (s === 'DISPUTED') return { tone: 'bad', title: 'Dispute open. A staff agent is deciding', text: 'Add your proof below. Keep chatting here, politely. Do not send money outside the app.', actions: [] };
  if (s === 'RELEASING') return { tone: 'wait', title: 'Sending the USDT', text: 'This takes a moment.', actions: [] };
  if (s === 'REFUNDING') return { tone: 'wait', title: 'Returning the USDT to the seller', text: 'This takes a moment.', actions: [] };
  if (s === 'COMPLETED') {
    // The buyer asked to send the USDT somewhere (Binance, Coinbase…): one button, the address already filled in.
    const addr = buyer && o.payout_where && (String(o.payout_where).match(/0x[a-fA-F0-9]{40}/) || [])[0];
    const send = buyer && o.payout_where ? h('button', { class: 'btn good', onclick: () => {
      try { sessionStorage.setItem('sendTo', JSON.stringify({ to: addr || '', amount: String(Number(o.amount) - Number(o.lock_fee || 0)), asset: o.asset })); } catch {}
      go('withdraw'); } }, h('span', {}, 'Send it to'), h('span', { class: 'nt' }, ' ' + (addr ? short(addr) : o.payout_where))) : null;
    return { tone: 'done', title: buyer ? 'Done. The USDT is yours' : 'Done. Trade complete', text: buyer && o.payout_where ? t('The USDT is in your Ayiti P2P account. Press the button to send it where you asked.') : 'Thank you. Please rate the other person.', actions: send ? [send] : [], rate: true };
  }
  if (s === 'REFUNDED' && o.no_pay_fault) return { tone: '', title: 'Order closed', text: buyer
      ? t('You did not pay in time, or you cancelled after the USDT was locked. This counts against you: 3 times in 24 hours stops buying for 24 hours.')
      : t('The buyer did not pay. Your USDT is back.') + (Number(o.cover_paid) > 0 ? ' ' + tf('You got {n} USDT fee credit for the network cost. It pays your next fee.', { n: usd2(o.cover_paid) }) : ''), actions: [] };
  if (s === 'REFUNDED') return { tone: '', title: 'Order closed', text: 'The USDT went back to the seller. No money moved.', actions: [] };
  if (s === 'CANCELLED_TIMEOUT' && o.no_lock_fault) return { tone: '', title: 'Order cancelled', text: buyer
      ? 'The seller did not lock the USDT in time. You paid nothing. You can leave a review so others know.'
      : 'You did not lock the USDT in time. This counts against you: the buyer can review you, and 3 misses in 30 days pauses your "lock when a buyer orders" ads for 7 days.', actions: [], rate: buyer };
  if (s === 'CANCELLED_TIMEOUT') return { tone: '', title: 'Order cancelled', text: 'The lock did not finish in time. Nothing was charged.', actions: [] };
  // Lock on match: the seller posted without locking. Now a buyer is waiting.
  if (s === 'ORDER_CREATED' && v.lock_mode === 'MATCH' && seller) {
    // The seller has not locked yet. Binance first: connect Binance Wallet, buy USDT there (cheapest), deposit, lock.
    const need = Number(v.lock_need);
    const have = Number(((me.wallet || []).find((w) => w.asset === o.asset) || {}).available || 0);
    const linked = !cfg.chain || !!me.user.wallet_addr, enough = have >= need; // test mode needs no wallet
    const lockBtn = h('button', { class: 'btn good', onclick: act(async () => { await api('POST', `/orders/${o.id}/lock`, await signOrder(o.id, 'lock')); toast('Locked. The buyer can pay now.'); route(); }) }, 'Lock it now');
    const tick = (done) => done ? h('b', { class: 'nt good-tick' }, '✓ ') : null;
    const bin = typeof RAMPS !== 'undefined' && RAMPS.find((r) => r.id === 'binance');
    // Only what is left to do. Steps already done are not shown again.
    return { tone: 'go', title: `Lock ${v.lock_need} ${o.asset} now`, steps: [
        `A buyer wants ${usd(o.amount)} ${o.asset} from your ad.`,
        !linked ? 'Connect Binance Wallet (or another wallet).' : null,
        linked && !enough ? tf('You need {n} {a} in your account. You have {h}. Add the rest, then lock.', { n: v.lock_need, a: o.asset, h: usd2(have) }) : null,
        linked && enough ? t('Press "Lock it now" and confirm in your wallet. The buyer pays only after it is locked.') : null,
        'If time runs out, the order is cancelled and it counts against you.'].filter(Boolean),
      actions: [
        !linked && typeof binanceSwitch === 'function' ? binanceSwitch(route) : null,
        !linked ? h('button', { class: 'btn alt', onclick: () => connectWallet(route) }, t('Connect another wallet')) : null,
        linked && !enough ? h('button', { class: 'btn good', onclick: () => go('deposit') }, 'Deposit USDT') : null,
        linked && !enough && bin ? h('button', { class: 'btn binbtn', onclick: () => rampGo(bin) }, t('Buy USDT on Binance')) : null,
        linked && enough ? lockBtn : null].filter(Boolean) };
  }
  if (s === 'ORDER_CREATED' && v.lock_mode === 'MATCH' && buyer) return { tone: 'wait', title: 'Waiting for the seller to lock the USDT', text: 'Do NOT pay yet. The seller must lock the USDT first. We will tell you (here and by message) the moment it is locked. If they do not lock in time, the order is cancelled and you can review them.',
    actions: [h('button', { class: 'btn alt', onclick: () => openCancelWindow(v) }, 'Cancel order')] };
  // Option C: every lock is signed by the seller in their own wallet.
  if (s === 'ORDER_CREATED' && v.option_c && seller) return { tone: 'go', title: t('Approve the lock in your wallet'), text: tf('A buyer wants {n} {a}. Your wallet asks you to approve this exact lock. Nothing moves without your approval. The buyer pays only after it is locked.', { n: usd(o.amount), a: o.asset }),
    actions: [h('button', { class: 'btn good', onclick: act(async () => { await api('POST', `/orders/${o.id}/lock`, await signOrder(o.id, 'lock')); toast('Locked. The buyer can pay now.'); route(); }) }, t('Approve the lock'))] };
  if (s === 'ORDER_CREATED' && v.option_c && buyer) return { tone: 'wait', title: t('Waiting for the seller to approve the lock'), text: t('Do NOT pay yet. The seller approves the lock in their own wallet. We tell you the moment it is locked. If they do not approve in time, the order is cancelled.'),
    actions: [h('button', { class: 'btn alt', onclick: () => openCancelWindow(v) }, 'Cancel order')] };
  return { tone: 'wait', title: 'Locking the USDT', text: 'One moment.', actions: [] };
}

// Buyer helpers on the pay card: open the bank, copy the number and the amount. No bank login ever happens here.
function payHelp(pm, o) {
  const link = pm.type === 'BANK' ? bankLink(pm.bank_name) : null;
  const cp = (label, val) => h('button', { type: 'button', class: 'btn alt sm', onclick: () => { copyText(val); } }, icon('copy'), ' ', h('span', {}, label));
  return h('div', { class: 'payhelp' },
    link ? h('a', { class: 'btn good full', href: link.url, target: '_blank', rel: 'noopener noreferrer' }, icon('bank'), ' ',
      h('span', {}, 'Open'), h('span', { class: 'nt' }, ' ' + pm.bank_name + ' '), h('span', {}, link.kind === 'login' ? 'online banking' : 'website')) : null,
    h('div', { class: 'payhelp-copy' }, cp('Copy account number', pm.account_ref), cp('Copy amount', String(Number(o.total_htg).toFixed(2)))),
    h('p', { class: 'mute small' }, link
      ? 'Your bank opens in a new tab. Pay there, then come back here and press "I have paid". Never type your bank password on Ayiti P2P: we cannot connect to your bank.'
      : 'Open your own app or bank, pay, then come back here and press "I have paid". Never type your bank password on Ayiti P2P.'));
}
function renderOrder(col, v) {
  const o = v.order, r = v.role, other = r === 'BUYER' ? v.seller : v.buyer;
  const g = guide(v);
  const rate = g.rate && r !== 'STAFF' ? rateBox(o) : null;
  const pay = v.payment && ['AWAITING_PAYMENT', 'PAID_CLAIMED', 'DISPUTED'].includes(o.state) ? h('div', { class: 'card ' + (r === 'BUYER' && o.state === 'AWAITING_PAYMENT' ? 'payto' : '') },
    h('h3', { class: 'ct' }, r === 'BUYER' ? 'Pay to this account' : v.payment.is_receiver ? 'Paid into a linked account' : 'Your receiving account'),
    h('div', { class: 'payhead' }, accLogo(v.payment), h('b', {}, v.payment.bank_name || PAY_NAME[v.payment.type] || v.payment.type)),
    r === 'BUYER' && o.state === 'AWAITING_PAYMENT' ? h('div', { class: 'safepay' }, '✅ ', h('b', {}, `${usd(o.amount)} ${o.asset} is locked.`), ' It is safe to pay now. Pay only this account, only inside this order.') : null,
    v.payment.is_receiver && r === 'BUYER' ? h('p', { class: 'mute' }, `This account belongs to ${v.payment.account_name}, a verified user linked to the seller. Pay exactly this account.`) : null,
    kv([v.payment.bank_name ? ['Bank', v.payment.bank_name] : null, [v.payment.type === 'BANK' ? 'Account number' : (PAY_NAME[v.payment.type] || v.payment.type) + ' number', v.payment.account_ref], ['Account name', v.payment.account_name], ['Amount', money(o.total_htg) + ' HTG']]),
    r === 'BUYER' && o.state === 'AWAITING_PAYMENT' ? payHelp(v.payment, o) : null,
    h('div', { class: 'mute', style: 'margin-top:10px' }, r === 'BUYER' ? 'Write this code in the payment note:' : 'The buyer must write this code in the note:'),
    h('div', { class: 'code' }, o.pay_reference, h('button', { onclick: () => { navigator.clipboard?.writeText(o.pay_reference); toast('Code copied.'); } }, 'Copy'))) : null;

  const dispute = v.dispute ? disputePanel(v, o) : null;
  col.replaceChildren(...[
    h('div', { class: 'card' },
      h('div', { class: 'ohead' },
        h('div', {}, h('div', { class: 'mute' }, r === 'BUYER' ? 'You buy' : r === 'SELLER' ? 'You sell' : 'Order'), h('div', { class: 'mk-lg' }, usd(o.amount) + ' ' + o.asset)),
        h('div', { class: 'timer' }, h('div', { class: 'lab' }, t('Time left')), h('div', { class: 'tnum', id: 'clock' }, '–'))),
      stepper(o.state),
      // The payment code, big, for both people: the buyer writes it in the payment note, the seller looks for it.
      ['AWAITING_PAYMENT', 'PAID_CLAIMED', 'DISPUTED'].includes(o.state) && o.pay_reference && r !== 'STAFF' ? h('div', { class: 'paycode' },
        h('span', {}, t(r === 'BUYER' ? 'Write this code in your payment note' : 'The buyer writes this code in the payment note')),
        h('b', { class: 'nt' }, o.pay_reference),
        h('button', { type: 'button', class: 'btn alt sm', onclick: () => { navigator.clipboard?.writeText(o.pay_reference); toast('Code copied.'); } }, 'Copy')) : null,
      h('div', { class: 'cp' }, avatarEl(other.id, other.full_name, other.has_avatar),
        h('div', {}, h('b', {}, other.full_name), h('div', { class: 'mute' }, r === 'BUYER' ? 'Seller' : 'Buyer', ' · ID checked ✓')), statePill(o.state, r, v.lock_mode))),
    v.provider_down && ['AWAITING_PAYMENT', 'PAID_CLAIMED', 'DISPUTED'].includes(o.state) ? h('div', { class: 'alertbar' }, '⚠️ ', h('b', {}, (PAY_NAME[v.payment?.type] || 'This payment service') + ' has a known problem right now.'), ' Payments can arrive late or come back. Timers wait and disputes are paused. The crypto stays locked.') : null,
    o.delay_until && new Date(o.delay_until) > new Date() && o.state === 'PAID_CLAIMED' ? h('div', { class: 'alertbar info' }, '⏳ ', h('b', {}, 'Possible payment delay.'), ` The seller does not see the money yet. We gave more time until ${hm(o.delay_until)}. Buyer: keep your receipt and transaction number. Disputes open after that time if the money still has not arrived.`) : null,
    etaBox(v),
    h('div', { class: 'card guide ' + g.tone },
      h('h2', {}, g.title),
      g.steps ? h('ol', { class: 'gsteps' }, g.steps.map((x) => h('li', {}, x))) : h('p', { class: 'gtext' }, g.text),
      rate, h('div', { class: 'gactions' }, g.actions)),
    o.state === 'ORDER_CREATED' && v.lock_mode === 'MATCH'
      ? h('div', { class: 'alertbar' }, '⏳ ', h('b', {}, 'Not locked yet.'), r === 'BUYER' ? ' Do not send any money until this page says the USDT is locked.' : ' Lock the USDT before the timer ends.')
    : ['ORDER_CREATED', 'AWAITING_PAYMENT', 'PAID_CLAIMED', 'DISPUTED', 'RELEASING'].includes(o.state)
      ? h('div', { class: 'escrow' }, h('b', {}, '🔒 ' + usd(o.amount) + ' ' + o.asset + ' is locked'), h('span', {}, v.option_c ? t('Only the seller can release it. If the seller does nothing after "I paid", it goes to the buyer at the release time. Disputes go to the dispute team.') : 'Nobody can touch it until the seller confirms the money arrived, the order is cancelled, or our team decides.')) : null,
    pay, dispute,
    o.state === 'COMPLETED' && r !== 'STAFF' ? h('div', { class: 'card' }, h('h3', { class: 'ct' }, 'A problem after the trade?'),
      v.my_report ? h('p', { class: 'mute' }, `You reported this order (${new Date(v.my_report.created_at).toLocaleString()}). Our team is looking at it.`)
        : [h('p', { class: 'mute' }, 'For example MonCash, NatCash or the bank sent the money back after the crypto was unlocked. Tell us: we can block the person and help you.'),
          h('button', { class: 'btn alt sm', onclick: () => openReportWindow(v) }, 'Report a problem')]) : null,
    h('div', { class: 'card' }, h('h3', { class: 'ct' }, 'Order details'),
      // Resevwa Goud: the person who pays the dollars sees no rate and no fee, only what the family must receive.
      kv(o.sender && r === 'SELLER'
        ? [[t('Family receives'), money(o.total_htg) + ' HTG' + (cfg.bands?.bank ? ' (≈ $' + money(Number(o.total_htg) / Number(cfg.bands.bank), 0) + ')' : '')],
          [t('Check before you confirm'), t('the exact gourdes arrived in the account')], ['Order number', o.id.slice(0, 8).toUpperCase()]]
        : [['Price', money(o.price_htg) + ' HTG per ' + o.asset], ['You ' + (r === 'SELLER' ? 'sell' : 'buy'), usd(o.amount) + ' ' + o.asset], ['Total', money(o.total_htg) + ' HTG'],
        ...(o.payout_where ? [['USDT goes to', o.payout_where]] : []),
        ...(Number(o.lock_fee) > 0 && r !== 'SELLER' ? [['Lock fee', usd(o.lock_fee) + ' ' + o.asset], ['Buyer gets', usd(Number(o.amount) - Number(o.lock_fee)) + ' ' + o.asset]] : []),
        ['Order number', o.id.slice(0, 8).toUpperCase()]])),
    h('details', { class: 'card' }, h('summary', {}, 'History'), h('div', { class: 'timeline' },
      v.events.map((e) => h('div', {}, hm(e.created_at) + '  ' + (e.to_state || '').replaceAll('_', ' ').toLowerCase() + (e.note ? ' · ' + e.note : '')),
      v.escrow.map((x) => h('div', {}, `escrow ${x.kind.toLowerCase()}: ${x.status.toLowerCase()}` + (x.tx_hash ? ' ' + x.tx_hash.slice(0, 14) + '…' : '')))))),
  ].filter(Boolean));
  tickClock(v);
}

function disputePanel(v, o) {
  const d = v.dispute, open = d.status === 'OPEN', party = v.role !== 'STAFF';
  const status = open ? ['In review', 'bad'] : d.status === 'RESOLVED_BUYER' ? ['Decided for the buyer', 'good'] : ['Decided for the seller', 'good'];
  const kind = h('select', {}, DOC_KINDS.map(([k, l]) => h('option', { value: k }, l)));
  const pick = filePicker();
  return h('div', { class: 'card dispute' },
    h('div', { class: 'dhead' }, h('h3', { class: 'ct' }, 'Dispute'), h('span', { class: 'pill ' + status[1] }, status[0])),
    h('div', { class: 'quote' }, d.reason),
    open ? h('p', { class: 'mute' }, 'Proof must be added before ', h('b', {}, new Date(d.evidence_due).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })), '.') : null,
    h('h3', { class: 'ct' }, 'Documents (' + v.evidence.length + ')'),
    v.evidence.length ? h('div', { class: 'docs' }, v.evidence.map((e) => h('div', { class: 'doc' },
      h('span', { class: 'chip' }, (DOC_KINDS.find((k) => k[0] === e.kind) || [0, e.kind])[1]),
      e.file_ref.startsWith('upload:') ? h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); act(() => openProof(e.id))(); } }, '📎 ' + (e.orig_name || 'file')) : h('span', {}, e.file_ref),
      h('span', { class: 'mute' }, h('span', {}, e.by === v.role ? 'You' : e.by === 'BUYER' ? 'Buyer' : 'Seller'), ' · ' + hm(e.created_at))))) : h('p', { class: 'mute' }, 'No documents yet.'),
    open && party ? h('div', {}, h('label', {}, 'Add proof'), kind, pick.el,
      h('button', { class: 'btn sm', onclick: act(async () => {
        if (!pick.files().length) throw new Error('Pick a file first.');
        await uploadFiles(o.id, pick.files(), kind.value); toast('Proof added.'); route();
      }) }, 'Upload'),
      h('p', { class: 'mute' }, 'Tip: a receipt screenshot alone may not be enough. Add your own account statement too.')) : null,
    d.decision_note ? h('div', { class: 'quote ok' }, h('b', {}, 'Decision: '), d.decision_note) : null);
}

// Open a stored proof file. It needs the login token, so fetch it and show it as a blob.
async function openProof(id) {
  const r = await fetch('/api/evidence/' + id + '/file', { headers: { authorization: 'Bearer ' + token } });
  if (!r.ok) throw new Error('Could not open the file.');
  window.open(URL.createObjectURL(await r.blob()), '_blank', 'noopener');
}
const proofLine = (e, who) => h('div', {}, `${e.kind} (${who}): `, e.file_ref.startsWith('upload:')
  ? h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); act(() => openProof(e.id))(); } }, e.orig_name || 'file')
  : e.file_ref);

// ----- chat: one place for buyer and seller -----
function renderChat(col, v, msgs) {
  const o = v.order, other = v.role === 'BUYER' ? v.seller : v.buyer;
  const name = (id) => (id === v.buyer.id ? v.buyer : v.seller).full_name;
  const closed = ['COMPLETED', 'REFUNDED', 'CANCELLED_TIMEOUT'].includes(o.state) && v.role !== 'STAFF';
  const log = h('div', { class: 'chatlog' }, msgs.length ? msgs.map((m) => m.sender_id === null
    ? h('div', { class: 'sysmsg' }, m.body)
    : h('div', { class: 'bub ' + (m.sender_id === me.user.id ? 'me' : '') }, h('div', { class: 'bt' }, m.body), h('div', { class: 'bm' }, m.sender_id === me.user.id ? h('span', {}, 'You') : name(m.sender_id).split(' ')[0], ' · ' + hm(m.created_at))))
    : [h('div', { class: 'sysmsg' }, 'Say hello. Keep all talk here, where staff can see it if there is a problem.')]);
  const input = h('input', { placeholder: 'Write a message…', maxlength: 500 });
  const sendText = async (text) => { if (!text.trim()) return; await api('POST', `/orders/${o.id}/chat`, { body: text }); input.value = ''; route(); };
  const send = act(() => sendText(input.value));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
  const quick = v.role === 'BUYER' ? ['I have paid. Please check.', 'Thank you!', 'Please confirm when you see it.'] : v.role === 'SELLER' ? ['Checking now.', 'I do not see it yet.', 'Received. Thank you!'] : [];
  col.replaceChildren(h('div', { class: 'card chat' },
    h('div', { class: 'chead' }, avatarEl(other.id, other.full_name, other.has_avatar), h('div', {}, h('b', {}, other.full_name), h('div', { class: 'mute' }, 'Order chat'))),
    log,
    closed ? h('p', { class: 'mute', style: 'text-align:center' }, 'This chat is closed.') : [
      quick.length ? h('div', { class: 'quick' }, quick.map((q) => h('button', { onclick: act(() => sendText(q)) }, q))) : null,
      v.role === 'STAFF' ? h('p', { class: 'mute' }, 'Staff can read but not write here.') : h('div', { class: 'compose' }, input, h('button', { class: 'btn sm', onclick: send }, t('Send')))],
    h('div', { class: 'safe' }, '🔒 Stay in the app. No links or phone numbers. Never pay outside the order.')));
  log.scrollTop = log.scrollHeight;
}

// ---------- real chain helpers (ESCROW_MODE=EVM) ----------
const pad = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');
// USDT/USDC have 6 decimals, but 18 on BNB Chain. The server tells us which.
const toUnits = (v) => { const d = Number((cfg.chain && cfg.chain.decimals) || 6); const [i, f = ''] = String(v).split('.'); return BigInt(i + f.padEnd(d, '0').slice(0, d)); };
// The wallet that signs. The Binance switch uses Binance only (window.binancew3w), never MetaMask by mistake.
function binanceProvider() {
  const w3 = window.binancew3w && window.binancew3w.ethereum;
  if (w3) return w3;
  const list = window.ethereum && window.ethereum.providers;
  if (Array.isArray(list)) {
    const hit = list.find((p) => p && p.isBinance);
    if (hit) return hit;
  }
  if (window.ethereum && window.ethereum.isBinance) return window.ethereum;
  return null;
}
function walletProvider() {
  if (localStorage.getItem('ayiti_wallet') === 'binance') {
    const b = binanceProvider();
    if (b) return b;
    const err = new Error(t('Open Ayiti P2P inside Binance Wallet, then turn the Binance switch on.'));
    err.code = 'BINANCE_APP';
    throw err;
  }
  return window.ethereum || null;
}
const CHAIN_ADD = {
  56: { name: 'BNB Smart Chain', gas: 'BNB', rpc: 'https://bsc-dataseed.binance.org', explorer: 'https://bscscan.com' },
  137: { name: 'Polygon', gas: 'POL', rpc: 'https://polygon-rpc.com', explorer: 'https://polygonscan.com' },
  10: { name: 'Optimism', gas: 'ETH', rpc: 'https://mainnet.optimism.io', explorer: 'https://optimistic.etherscan.io' },
  42161: { name: 'Arbitrum One', gas: 'ETH', rpc: 'https://arb1.arbitrum.io/rpc', explorer: 'https://arbiscan.io' },
};
async function eth(provider) {
  const p = provider || walletProvider();
  if (!p) { // a normal browser (Safari, Chrome): no wallet here. Show the one-tap way into Binance Wallet.
    if (typeof binanceOpen === 'function') binanceOpen();
    throw new Error(t('This browser has no wallet. Follow the steps in the box to finish in Binance Wallet.'));
  }
  const [account] = await p.request({ method: 'eth_requestAccounts' });
  const want = '0x' + Number(cfg.chain.chain_id).toString(16);
  const hex = (x) => '0x' + BigInt(x).toString(16); // some wallets answer 0x0a, others 0xa
  if (hex(await p.request({ method: 'eth_chainId' })) !== hex(want)) {
    try { await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex(want) }] }); }
    catch (e) { // the network is not in the wallet yet: add it, then switch
      const info = CHAIN_ADD[Number(cfg.chain.chain_id)];
      if (!info || !(e.code === 4902 || /unrecognized|not added|unknown chain/i.test(e.message || ''))) throw e;
      await p.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex(want), chainName: info.name, nativeCurrency: { name: info.gas, symbol: info.gas, decimals: 18 }, rpcUrls: [info.rpc], blockExplorerUrls: [info.explorer] }] });
    }
  }
  return account;
}
const sameAddr = (x, y) => !!x && !!y && String(x).toLowerCase() === String(y).toLowerCase();
const shortAddr = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');
const walletName = (a) => ((me.wallets || []).find((w) => sameAddr(w.addr, a)) || {}).name;
// Link the wallet open in the app (it signs once), or switch to it when it is already one of mine.
async function linkWalletWithSignature(provider, name) {
  const p = provider || walletProvider();
  const account = await eth(p);
  if (sameAddr(me.user.wallet_addr, account) && typeof walletChanging !== 'undefined' && walletChanging)
    throw Object.assign(new Error('Same wallet'), { code: 'SAME_WALLET' });
  if ((me.wallets || []).some((w) => sameAddr(w.addr, account))) {   // already linked: no new signature needed
    await api('PUT', '/me/wallets/' + account, name ? { name, use: true } : { use: true });
    return;
  }
  const { message } = await api('GET', '/me/wallet-link-message');
  const hex = '0x' + [...new TextEncoder().encode(message)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const signature = await p.request({ method: 'personal_sign', params: [hex, account] });
  await api('PUT', '/me/wallet-address', { wallet_addr: account, signature, name: name || undefined });
}
async function signRelease(orderId) {
  const account = await eth();
  const td = await api('GET', `/orders/${orderId}/release-typed-data`);
  // The order was locked with one of my wallets. That wallet signs, even if I use another one now.
  if (td.signer && !sameAddr(td.signer, account))
    throw new Error(t('Switch your wallet app to this wallet, then press again:') + ' ' + (td.signer_name || walletName(td.signer) || 'Wallet') + ' (' + shortAddr(td.signer) + ')');
  const data = { domain: td.domain, types: { EIP712Domain: [
    { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
    ...td.types }, primaryType: 'Release', message: td.value };
  const sig = await walletProvider().request({ method: 'eth_signTypedData_v4', params: [account, JSON.stringify(data)] });
  return { sig, deadline: td.deadline };
}
// Option C: the seller signs the lock, the buyer signs "I paid", either person signs a dispute, in their own wallet.
// Returns {} in test mode or when Option C is off (nothing to sign).
async function signOrder(orderId, kind) {
  if (!cfg.chain || !cfg.option_c) return {};
  const account = await eth();
  const td = await api('GET', `/orders/${orderId}/typed-data/${kind}`);
  if (td.signer && !sameAddr(td.signer, account))
    throw new Error(t('Switch your wallet app to this wallet, then press again:') + ' ' + (td.signer_name || walletName(td.signer) || 'Wallet') + ' (' + shortAddr(td.signer) + ')');
  const data = { domain: td.domain, types: { EIP712Domain: [
    { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
    ...td.types }, primaryType: td.primaryType, message: td.value };
  const sig = await walletProvider().request({ method: 'eth_signTypedData_v4', params: [account, JSON.stringify(data)] });
  return { sig, deadline: td.deadline, pay_by: td.pay_by };
}
async function chainDeposit(asset, amount) {
  const account = await eth(); const token = cfg.chain.tokens[asset]; const v = toUnits(amount).toString(16);
  // A deposit from a wallet that is not linked would not show in the account. Link it first.
  if (!sameAddr(me.user.wallet_addr, account) && !(me.wallets || []).some((w) => sameAddr(w.addr, account)))
    throw new Error(t('The wallet open in your app is not linked yet. Go to Profile, My wallets, and press "Add a wallet" first.') + ' (' + shortAddr(account) + ')');
  const send = (to, data) => walletProvider().request({ method: 'eth_sendTransaction', params: [{ from: account, to, data }] });
  await send(token, '0x095ea7b3' + pad(cfg.chain.contract) + pad(v));            // approve(escrow, amount)
  toast('Approved. Now confirm the deposit in your wallet.');
  await send(cfg.chain.contract, '0x47e7ef24' + pad(token) + pad(v));             // deposit(token, amount)
  toast('Deposit sent. It shows here after a few blocks.');
}
// Gasless withdraw: you sign in your wallet (free), the app sends it and pays the network cost.
// A small flat fee (cfg.withdraw_fee) is taken from the amount. You need no ETH.
async function chainWithdraw(asset, amount, to) {
  const account = await eth();
  // The USDT leaves from the wallet open in the app now (it signs). It must be one of my linked wallets.
  const td = await api('GET', `/wallet/withdraw-typed-data?asset=${encodeURIComponent(asset)}&amount=${encodeURIComponent(amount)}&to=${encodeURIComponent(to)}&from=${encodeURIComponent(account)}`);
  const data = { domain: td.domain, types: { EIP712Domain: [
    { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
    ...td.types }, primaryType: 'Withdraw', message: td.value };
  const signature = await walletProvider().request({ method: 'eth_signTypedData_v4', params: [account, JSON.stringify(data)] });
  const r = await api('POST', '/wallet/withdraw-gasless', { asset, amount, to, deadline: td.value.deadline, signature, from: account });
  toast(`Sent. ${r.receive} ${asset} is on the way. Your balance updates after a few blocks.`);
}


// ---------- profile ----------
// Shrink a chosen photo to a small square JPEG in the browser, so uploads stay tiny.
function shrinkPhoto(file) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
      const m = Math.min(img.width, img.height), sx = (img.width - m) / 2, sy = (img.height - m) / 2;
      c.getContext('2d').drawImage(img, sx, sy, m, m, 0, 0, S, S); URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => no(new Error('Could not read that picture.')); img.src = url;
  });
}

// ---------- ID check: phone, ID type, photos, name + number, a short video, send ----------
// Send a photo or video as raw bytes, with a progress bar.
function sendFile(kind, blob, onProgress) {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/kyc/file/' + kind);
    x.setRequestHeader('authorization', 'Bearer ' + token); x.setRequestHeader('content-type', 'application/octet-stream');
    x.upload.onprogress = (e) => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} x.status < 300 ? ok(j) : no(new Error(j.error || 'Upload failed.')); };
    x.onerror = () => no(new Error('Upload failed. Check your internet and try again.'));
    x.send(blob);
  });
}
// Make an ID photo smaller (max 1600 px) but still sharp enough to read.
function shrinkId(file) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? ok(b) : no(new Error('Could not read that photo.'))), 'image/jpeg', 0.9);
    };
    img.onerror = () => no(new Error('Could not read that photo. Use JPG or PNG.')); img.src = url;
  });
}

// Face pictures for the automatic ID check, taken from a video (when the live pictures are missing,
// or the person uploaded a video): jump to 3 moments and keep a still picture of each.
async function framesFromVideo(blob, have = {}) {
  const out = { ...have };
  try {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = URL.createObjectURL(blob);
    await new Promise((ok) => { v.onloadeddata = ok; v.onerror = ok; setTimeout(ok, 5000); });
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null;
    const at = [2, 5, 8].map((t, i) => (dur ? Math.min(t, dur * [0.2, 0.5, 0.8][i]) : t));
    for (let i = 0; i < 3; i++) {
      const kind = 'FACE' + (i + 1); if (out[kind]) continue;
      await new Promise((ok) => { v.onseeked = ok; v.currentTime = at[i]; setTimeout(ok, 3000); });
      if (!v.videoWidth) continue;
      const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas');
      c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.88)); if (b && b.size > 2000) out[kind] = b;
    }
    URL.revokeObjectURL(v.src);
  } catch {}
  return out;
}

// Live camera inside the app: shows the back camera, the person presses the button, we keep the picture.
function cameraShot(label, face) {
  return new Promise((resolve, reject) => {
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: face ? 'user' : 'environment' }, width: { ideal: face ? 1280 : 1920 }, height: { ideal: face ? 960 : 1080 } }, audio: false }).then((stream) => {
      const v = h('video', { autoplay: true, muted: true, playsinline: true }); v.srcObject = stream;
      const stop = () => stream.getTracks().forEach((tr) => tr.stop());
      const back = h('div', { class: 'modal-back camback' });
      const done = (blob) => { stop(); back.remove(); resolve(blob); };
      const shoot = h('button', { class: 'btn big-btn', type: 'button', onclick: () => {
        const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
        if (!c.width) return; c.getContext('2d').drawImage(v, 0, 0); c.toBlob((b) => done(b), 'image/jpeg', 0.92);
      } }, '📸 ' + t('Take the photo'));
      back.append(h('div', { class: 'modal cam' }, h('h2', {}, label), h('p', { class: 'mute small' }, face ? t('Look at the camera. Good light on your face. No glasses or hat.') : t('Fill the frame with the ID. All 4 corners visible. No light reflection.')),
        h('div', { class: 'camview' + (face ? ' selfie' : '') }, v, h('div', { class: face ? 'camface' : 'camguide' })), shoot, h('button', { class: 'btn alt', type: 'button', onclick: () => done(null) }, t('Cancel'))));
      document.body.append(back);
    }).catch(() => reject(new Error('Camera blocked. Allow the camera for this site, then try again.')));
  });
}

async function idCheckCard() {
  const st = await api('GET', '/kyc/me');
  if (st.last && st.last.status === 'PENDING') return h('div', { class: 'card kyc' }, h('div', { class: 'kdone' }, h('div', { class: 'kicon' }, '⏳'),
    h('div', {}, h('h2', {}, 'We are checking your ID'), h('p', { class: 'mute' }, ['QUEUED', 'RUNNING'].includes(st.last.auto_status)
      ? t('Our system is checking your photos and video now. It usually takes a few minutes. Open this page again soon.')
      : `Sent ${new Date(st.last.created_at).toLocaleString()}. A staff member looks at your photos and video, usually within a few hours. You can trade as soon as it is approved.`))));
  const have = new Set(st.drafts.map((d) => d.kind));
  let idType = null;
  const card = h('div', { class: 'card kyc' });
  const step = (n, title, sub, body, done) => h('div', { class: 'kstep' + (done ? ' ok' : '') }, h('div', { class: 'knum' }, done ? '✓' : n),
    h('div', { class: 'kbody' }, h('h3', {}, title), sub ? h('p', { class: 'mute' }, sub) : null, body));
  // photo tile
  const photoTile = (kind, label, face) => {
    // The photo is taken with the camera, inside the app. No gallery, no old pictures.
    const camOk = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    const input = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'hidden' });
    const status = h('div', { class: 'mute' }, have.has(kind) ? '✓ Uploaded. Tap to take it again.' : 'Tap to open the camera');
    if (face) input.setAttribute('capture', 'user');
    const tile = h(camOk ? 'button' : 'label', { type: camOk ? 'button' : undefined, class: 'ptile' + (have.has(kind) ? ' ok' : '') }, camOk ? null : input, h('div', { class: 'pic' }, face ? '🤳' : '📷'), h('b', {}, label), status);
    const useBlob = (raw) => act(async () => {
      const blob = await shrinkId(raw);
      tile.querySelector('.pic').replaceChildren(h('img', { src: URL.createObjectURL(blob), alt: '' }));
      status.textContent = 'Uploading…';
      await sendFile(kind, blob, (p) => { status.textContent = 'Uploading ' + Math.round(p * 100) + '%'; });
      have.add(kind); tile.classList.add('ok'); status.textContent = '✓ Uploaded. Tap to take it again.'; paint();
    });
    if (camOk) tile.addEventListener('click', act(async () => { const b = await cameraShot(label, face); if (b) await useBlob(b)(); }));
    else input.addEventListener('change', () => input.files[0] && useBlob(input.files[0])());
    return tile;
  };
  const front = photoTile('FRONT', 'Front of the ID'), back = photoTile('BACK', 'Back of the ID');
  const selfie = photoTile('SELFIE', t('Your face, now'), true);
  const types = h('div', { class: 'idtypes' }, Object.entries(st.id_types).map(([k, label]) => h('button', { type: 'button', class: 'idt', onclick: (e) => {
    idType = k; types.querySelectorAll('.idt').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); paint();
  } }, h('span', {}, { NATIONAL_ID: '🪪', PASSPORT: '🛂', DRIVER_LICENSE: '🚗' }[k]), label)));
  const nameIn = nameFields(), numIn = h('input', { placeholder: 'The number printed on your ID' });

  // ---- video ----
  const vStatus = h('div', { class: 'mute' }, have.has('VIDEO') ? '✓ Video uploaded. You can record again.' : '');
  const vBox = h('div', { class: 'vbox hidden' });
  const vFile = h('input', { type: 'file', accept: 'video/*', capture: 'user', class: 'hidden' });
  const uploadVideo = async (blob) => {
    vStatus.textContent = 'Uploading video…';
    await sendFile('VIDEO', blob, (p) => { vStatus.textContent = 'Uploading video ' + Math.round(p * 100) + '%'; });
    have.add('VIDEO'); vStatus.textContent = '✓ Video uploaded. You can record again.'; paint();
  };
  vFile.addEventListener('change', act(async () => {
    const f = vFile.files[0]; if (!f) return;
    vBox.classList.remove('hidden'); vBox.replaceChildren(h('video', { src: URL.createObjectURL(f), controls: true, playsinline: true }));
    await uploadVideo(f);
    const fr = await framesFromVideo(f);
    for (const kind of ['FACE1', 'FACE2', 'FACE3']) if (fr[kind]) await sendFile(kind, fr[kind]).catch(() => {});
  }));
  const canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  // The full-screen face check (public/liveness.js) checks the light, finds the face, asks for a turn each way and the reading.
  // If the face check cannot run on this phone, the phone's own camera records instead, so nobody is stuck.
  const nativeCamera = (err) => { if (err) console.warn('face check failed:', err.message); toast(t('We open your phone camera instead. Record the video and read the sentence.')); try { vFile.click(); } catch {}
    vBox.classList.remove('hidden'); vBox.replaceChildren(h('button', { class: 'btn big-btn', type: 'button', onclick: () => vFile.click() }, '🎥 ' + t('Open the phone camera'))); };
  const record = () => {
    try {
      livenessCapture({
        script: st.script,
        onCancel: (err) => { if (err) toast(err.message); },
        onFail: nativeCamera,
        // Not wrapped in act(): act() drops the arguments, and this needs the video, the photos and the seconds.
        onDone: async (blob, faces, secs) => {
          try {
            vBox.classList.remove('hidden'); vBox.replaceChildren(h('video', { src: URL.createObjectURL(blob), controls: true, playsinline: true }));
            if (secs < 5) throw new Error('Too short. Follow the steps on the screen and say the whole sentence.');
            await uploadVideo(blob);
            const all = Object.keys(faces).length >= 3 ? faces : await framesFromVideo(blob, faces);
            for (const kind of ['FACE1', 'FACE2', 'FACE3']) if (all[kind]) await sendFile(kind, all[kind]).catch(() => {});
          } catch (e) { toast(e.message + (e.name === 'TypeError' ? ' [video]' : ''), true); }
        },
      });
    } catch (e) { document.querySelectorAll('.lv').forEach((n) => n.remove()); document.body.classList.remove('lv-open'); nativeCamera(e); }
  };

  const send = h('button', { class: 'btn big-btn', type: 'button', onclick: act(async () => {
    if (!idType) throw new Error('Pick your ID type (step 2).');
    if (!nameIn.ready()) throw new Error(t('Write your family name and your given names, like on your ID.'));
    await api('POST', '/kyc', { id_type: idType, name_on_id: nameIn.value(), id_number: numIn.value });
    toast('Sent. We will check it soon.'); route();
  }) }, 'Send for review');
  const checklist = h('div', { class: 'mute center' });
  function paint() {
    const needBack = idType && idType !== 'PASSPORT';
    back.classList.toggle('hidden', !needBack);
    const miss = [];
    if (!idType) miss.push('ID type'); if (!have.has('FRONT')) miss.push('front photo'); if (needBack && !have.has('BACK')) miss.push('back photo'); if (!have.has('SELFIE')) miss.push('live photo'); if (!have.has('VIDEO')) miss.push('video');
    checklist.textContent = miss.length ? 'Still needed: ' + miss.join(', ') + '.' : 'All ready. Press Send.';
    send.disabled = miss.length > 0;
    card.querySelectorAll('[data-k]').forEach((el) => el.classList.toggle('ok', { type: !!idType, photos: have.has('FRONT') && (!needBack || have.has('BACK')), selfie: have.has('SELFIE'), video: have.has('VIDEO') }[el.dataset.k]));
  }
  const s2 = step(2, 'Choose your ID', 'Use a real, valid ID with your photo.', types); s2.dataset.k = 'type';
  const s3 = step(3, 'Take photos of your ID', 'With the camera in the app. Put the ID on a table: all 4 corners visible, no light reflection, text easy to read. Passport: one photo of the page with your picture.', h('div', { class: 'ptiles' }, front, back)); s3.dataset.k = 'photos';
  const sSelf = step(5, t('Take a live photo'), t('With the front camera, now. Look at the camera, good light.'), h('div', { class: 'ptiles' }, selfie)); sSelf.dataset.k = 'selfie';
  const s5 = step(6, 'Record a short video', canRecord ? t('About 10 seconds. Turn your head to one side, then the other. Then say this out loud:') : 'Look at the camera. Hold your ID next to your face. Read this sentence out loud:',
    h('div', {}, h('div', { class: 'script' }, '"' + st.script + '"'),
      h('div', { class: 'gactions' }, canRecord ? h('button', { class: 'btn', type: 'button', onclick: record }, '🎥 Record now') : h('label', { class: 'btn filebtn' }, vFile, '🎥 Record a video')),
      vBox, vStatus)); s5.dataset.k = 'video';
  card.append(...[
    h('h2', {}, 'Verify your identity'),
    h('p', { class: 'mute' }, 'Everybody who trades here is a real, checked person. This keeps scammers out. It takes about 3 minutes.'),
    st.last && st.last.status === 'REJECTED' ? h('p', { class: 'warn-note' }, 'Your last ID was not accepted. Please try again with clear photos and a clear video.') : null,
    step(1, 'Account confirmed', `${st.phone} — you confirmed your account with a code when you signed up.`, null, true),
    s2, s3,
    step(4, 'Your name and ID number', 'Exactly as written on the ID.', h('div', {}, nameIn.el, h('label', {}, 'ID number'), numIn)),
    sSelf,
    s5,
    h('div', { class: 'kfoot' }, checklist, send),
    h('p', { class: 'mute center' }, '🔒 Only our staff can see your ID and video. We never show them to other users.')].filter(Boolean));
  paint();
  return card;
}


// Haitian IDs write the FAMILY name first (Nom), then the given names (Prénoms). So we ask in that same order.
// The saved name is "given family" (so greetings say the first name); names are compared with the order ignored.
function nameFields() {
  const fam = h('input', { autocomplete: 'family-name', placeholder: 'ETIENNE' }), giv = h('input', { autocomplete: 'given-name', placeholder: 'Bachelin Max' });
  const el = h('div', { class: 'namefields' },
    h('div', {}, h('label', {}, t('Family name (first line on your ID)')), fam),
    h('div', {}, h('label', {}, t('Given names (second line on your ID)')), giv),
    h('small', { class: 'mute' }, t('Write them like your ID. Order does not matter to us.')));
  return { el, value: () => `${giv.value.trim()} ${fam.value.trim()}`.trim(), ready: () => !!(fam.value.trim() && giv.value.trim()), fam, giv };
}
// ---------- account home: like a mobile bank app ----------
const L3 = (o) => o[lang] || o.en;
// Payments into my account that I must check (when I lent my account to someone).
async function toCheckCard() {
  const list = await api('GET', '/links/to-check').catch(() => []);
  if (!list.length) return null;
  return h('div', { class: 'card guide go' }, h('h2', {}, 'Check your account'),
    h('p', { class: 'mute' }, 'Someone you linked your account to is waiting. Look at your account, then answer.'),
    h('div', { class: 'accs' }, list.map((o) => h('div', { class: 'acc' },
      h('div', {}, h('b', {}, money(o.total_htg) + ' HTG'), h('div', { class: 'mute' }, `${o.bank_name || PAY_NAME[o.type]} ${o.account_ref} · from ${o.payer} · code ${o.pay_reference} · for ${o.trader}`),
        o.receiver_said ? h('div', { class: 'mute' }, 'You said: ' + (o.receiver_said === 'RECEIVED' ? 'received ✓' : 'not received')) : null),
      h('div', { class: 'gactions', style: 'flex:none' },
        h('button', { class: 'btn good sm', onclick: act(async () => { await api('POST', `/links/to-check/${o.id}`, { received: true }); route(); }) }, 'It arrived'),
        h('button', { class: 'btn alt sm', onclick: act(async () => { await api('POST', `/links/to-check/${o.id}`, { received: false }); route(); }) }, 'Not yet'))))));
}
// Make a poster smaller (max 1280 px) so it loads fast on a phone, but stays sharp.
function shrinkPoster(file) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      let q = 0.85, d = c.toDataURL('image/jpeg', q);
      while (d.length > 780000 && q > 0.4) { q -= 0.1; d = c.toDataURL('image/jpeg', q); }
      ok(d);
    };
    img.onerror = () => no(new Error('Could not read that picture.')); img.src = url;
  });
}

// "My business profile": what buyers see before they trade with you.
// A wide cover photo (3:1), cut to the middle and made smaller before upload.
function shrinkCover(file) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const W = 1500, H = 500, c = document.createElement('canvas'); c.width = W; c.height = H;
      const k = Math.max(W / img.width, H / img.height), w = W / k, hh = H / k;
      c.getContext('2d').drawImage(img, (img.width - w) / 2, (img.height - hh) / 2, w, hh, 0, 0, W, H); URL.revokeObjectURL(url);
      let q = 0.82, d = c.toDataURL('image/jpeg', q); while (d.length > 560000 && q > 0.4) { q -= 0.1; d = c.toDataURL('image/jpeg', q); }
      ok(d);
    };
    img.onerror = () => no(new Error('Could not read that picture.')); img.src = url;
  });
}

async function businessCard(u) {
  let photo, rmin = u.response_min || null;
  // The name people see: the business name, the person's own name, or both ("Deal509 · Marie Joseph").
  const SEP = ' · ';
  // "Deal509 · CEO: Marie Joseph": the business, then the person's role and name.
  const dn0 = u.display_name || '', cut0 = dn0.indexOf(SEP);
  const both0 = cut0 > 0 && dn0.endsWith(u.full_name);
  let nameMode = !dn0 ? 'mine' : both0 ? 'both' : 'biz';
  const role0 = both0 ? dn0.slice(cut0 + SEP.length, dn0.length - u.full_name.length).replace(/:\s*$/, '').trim() : 'CEO';
  const pub = h('input', { value: both0 ? dn0.slice(0, cut0) : dn0, placeholder: 'Deal509', maxlength: 40 });
  const ROLES = ['CEO', L3({ en: 'Owner', fr: 'Propriétaire', ht: 'Pwopriyetè' }), L3({ en: 'Manager', fr: 'Gérant', ht: 'Manadjè' }), L3({ en: 'Agent', fr: 'Agent', ht: 'Ajan' })];
  const role = h('select', {}, h('option', { value: '' }, L3({ en: 'No title', fr: 'Sans titre', ht: 'San tit' })), [...new Set([...ROLES, role0].filter(Boolean))].map((r) => h('option', { value: r }, r)));
  role.value = role0;
  const roleRow = h('div', {}, h('label', {}, L3({ en: 'Your title', fr: 'Votre titre', ht: 'Tit ou' })), role);
  const nameChips = h('div', { class: 'schips' });
  const namePrev = h('p', { class: 'mute small nt' });
  const shownName = () => { const b = pub.value.trim(); return nameMode === 'mine' || !b ? '' : nameMode === 'both' ? b + SEP + (role.value ? role.value + ': ' : '') + u.full_name : b; };
  const paintName = () => {
    nameChips.replaceChildren(...[['biz', 'Business name'], ['mine', 'My name'], ['both', 'Both']].map(([k, l]) => h('button', { type: 'button', class: 'schip' + (k === nameMode ? ' on' : ''), onclick: () => { nameMode = k; paintName(); } }, t(l))));
    pub.classList.toggle('hidden', nameMode === 'mine'); roleRow.classList.toggle('hidden', nameMode !== 'both');
    namePrev.textContent = L3({ en: 'People see: ', fr: 'Les gens voient : ', ht: 'Moun yo wè: ' }) + (shownName() || u.full_name);
  };
  role.addEventListener('change', () => paintName());
  pub.addEventListener('input', () => paintName());
  const bio = h('textarea', { rows: 3, maxlength: 300, placeholder: 'Tell buyers why to trade with you: your hours, how fast you answer, your experience. No phone numbers or links.' }, u.bio || '');
  const OUT = L3({ en: '🌍 Outside Haiti', fr: '🌍 Hors d\'Haïti', ht: '🌍 Andeyò Ayiti' });
  const dep = h('select', {}, h('option', { value: '' }, '—'), (cfg.departments || []).map((d) => h('option', { value: d, selected: d === u.department }, d === 'Diaspora' ? OUT : d)));
  const area = h('input', { value: u.area || '', maxlength: 60 });
  const areaLbl = h('label', {});
  const paintArea = () => { const out = dep.value === 'Diaspora';
    areaLbl.textContent = out ? L3({ en: 'City and country', fr: 'Ville et pays', ht: 'Vil ak peyi' }) : t('City or area');
    area.placeholder = out ? L3({ en: 'e.g. London, UK · Miami, USA · Paris, France', fr: 'ex. Londres, Royaume-Uni · Miami, USA · Paris, France', ht: 'egzanp London, UK · Miami, USA · Pari, Frans' }) : t('City or area, e.g. Delmas, Cap-Haïtien, Miami'); };
  dep.addEventListener('change', paintArea); paintArea();
  const face = h('div', { class: 'avwrap' }, avatarEl(u.id, u.display_name || u.full_name, u.has_avatar, 'xl'));
  let cover; // undefined = no change, data URL = new, null = remove
  const coverBox = h('div', { class: 'coverbox' + (u.has_cover ? ' has' : '') }, u.has_cover ? h('img', { src: '/api/cover/' + u.id + '?v=' + Date.now(), alt: '' }) : h('span', {}, t('Your cover photo: your shop, your logo, your city')));
  const coverIn = h('input', { type: 'file', accept: 'image/*', class: 'hidden' });
  coverIn.addEventListener('change', act(async () => { if (!coverIn.files[0]) return; cover = await shrinkCover(coverIn.files[0]); coverBox.className = 'coverbox has'; coverBox.replaceChildren(h('img', { src: cover, alt: '' })); paintMeter(); }));
  const pick = (capture) => { const f = h('input', { type: 'file', accept: 'image/*', class: 'hidden', ...(capture ? { capture: 'user' } : {}) });
    f.addEventListener('change', act(async () => { if (!f.files[0]) return; photo = await shrinkPhoto(f.files[0]); face.replaceChildren(h('div', { class: 'avatar xl' }, h('img', { src: photo, alt: '' }))); paintMeter(); })); return f; };
  const chips = h('div', { class: 'chips' }, (cfg.response_mins || [5, 10, 15, 30, 60]).map((m) => h('button', { type: 'button', class: 'chip' + (m === rmin ? ' on' : ''), onclick: (e) => {
    rmin = rmin === m ? null : m; chips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', Number(c.dataset.m) === rmin)); paintMeter(); }, 'data-m': m }, SLA(m))));
  const meter = h('div', { class: 'meter' }), tips = h('div', { class: 'mute small nt' });
  function paintMeter() {
    const items = [[u.has_avatar || !!photo, { en: 'a profile photo', fr: 'une photo de profil', ht: 'yon foto pwofil' }], [(u.has_cover && cover !== null) || !!cover, { en: 'a cover photo', fr: 'une photo de couverture', ht: 'yon foto kouvèti' }], [nameMode === 'mine' || !!pub.value.trim(), { en: 'a public name', fr: 'un nom public', ht: 'yon non piblik' }],
      [bio.value.trim().length >= 20, { en: 'a few words about you', fr: 'quelques mots sur vous', ht: 'kèk mo sou ou' }], [!!dep.value, { en: 'your area', fr: 'votre zone', ht: 'zòn ou' }],
      [!!rmin, { en: 'your response time', fr: 'votre délai de réponse', ht: 'tan ou pran pou reponn' }]];
    const done = items.filter((x) => x[0]).length, pct = Math.round(100 * done / items.length);
    meter.replaceChildren(h('div', { class: 'meter-bar' }, h('i', { style: `width:${pct}%` })), h('b', {}, pct + '%'));
    const miss = items.filter((x) => !x[0]).map((x) => L3(x[1]));
    tips.textContent = miss.length ? L3({ en: 'Add ', fr: 'Ajoutez ', ht: 'Mete ' }) + miss.join(', ') + L3({ en: ' to get more buyers.', fr: ' pour avoir plus d\'acheteurs.', ht: ' pou w jwenn plis achtè.' })
      : L3({ en: 'Your profile is complete. Buyers love that.', fr: 'Votre profil est complet. Les acheteurs adorent.', ht: 'Pwofil ou konplè. Achtè yo renmen sa.' });
  }
  [pub, bio, dep, area].forEach((x) => x.addEventListener('input', paintMeter));
  paintName(); paintMeter();
  return h('div', { class: 'card bizcard' },
    h('div', { class: 'bc-top' }, h('div', {}, h('h3', { class: 'ct' }, 'My business profile'), h('p', { class: 'mute' }, 'This is your shop window. Buyers check it before they trade.')),
      h('button', { class: 'btn alt sm', onclick: () => go('u/' + u.id) }, '👁 ' + t('See my public page'))),
    meter, tips,
    h('label', {}, t('Cover photo (background)')), h('p', { class: 'mute small' }, t('One picture only. It is the background of your page.')), coverBox,
    h('div', { class: 'gactions' }, h('label', { class: 'btn alt sm filebtn' }, coverIn, t('Choose a cover photo')),
      h('button', { class: 'btn alt sm', type: 'button', onclick: () => { cover = null; coverBox.className = 'coverbox'; coverBox.replaceChildren(h('span', {}, t('No cover photo'))); paintMeter(); } }, t('Remove'))),
    h('div', { class: 'facebox' }, face, h('div', {},
      h('b', {}, '📸 ' + t('Profile photo')),
      h('p', { class: 'mute small' }, t('Your face or your business logo. People trust a real face: profiles with a photo get more orders.')),
      h('div', { class: 'gactions' }, h('label', { class: 'btn sm filebtn' }, pick(true), 'Take a selfie'), h('label', { class: 'btn alt sm filebtn' }, pick(false), 'Choose a photo')))),
    h('label', {}, t('Name people see')), nameChips, pub, roleRow, namePrev,
    h('label', {}, 'About you'), bio,
    h('div', { class: 'row' }, h('div', {}, h('label', {}, L3({ en: 'Department or country', fr: 'Département ou pays', ht: 'Depatman oswa peyi' })), dep), h('div', {}, areaLbl, area)),
    h('label', {}, 'How fast do you usually answer an order?'), chips,
    h('button', { class: 'btn big-btn', onclick: act(async () => {
      await api('PUT', '/me/profile', { display_name: shownName(), bio: bio.value, avatar: photo, ...(cover !== undefined ? { cover } : {}), department: dep.value || null, area: area.value, response_min: rmin });
      me = await api('GET', '/me'); toast('Profile saved.'); route();
    }) }, 'Save my profile'),
    u.business_status === 'APPROVED' ? h('div', { class: 'feebox' },
      h('p', {}, tf('Pay {fee} USDT a month to see the diaspora prices, {lo} to {hi}, before everyone else.', { fee: (cfg.bands && cfg.bands.business_month) || 5, lo: (cfg.bands && cfg.bands.diaspora && cfg.bands.diaspora[0]) || 134, hi: (cfg.bands && cfg.bands.diaspora && cfg.bands.diaspora[1]) || 136 })),
      h('p', { class: 'mute small' }, u.wholesale ? t('Paid until') + ' ' + new Date(u.business_paid_until).toLocaleDateString() : t('Not paid this month.')),
      h('button', { class: 'btn', type: 'button', onclick: act(async () => { await api('POST', '/me/business/fee', {}); me = await api('GET', '/me'); toast(t('Paid. You can see the diaspora prices.')); route(); }) }, t('Pay 5 USDT for 30 days'))) : null);
}

// ---------- my account: one clear page with 4 parts ----------
const BIZ_TYPES = [['EXCHANGE', 'Exchange business (kanbis)'], ['SHOP', 'Shop or store'], ['SERVICES', 'Services'], ['OTHER', 'Other business']];
async function profileView(app, part) {
  const u = me.user;
  part = ['account', 'business', 'pay', 'password'].includes(part) ? part : 'account';
  const tabs = [['account', 'user', 'My account'], ['business', 'building', 'Business profile'], ['pay', 'bank', 'Payment accounts'], ['password', 'lock', 'Password']];
  // Anyone can add their photo: tap the picture.
  const photoIn = h('input', { type: 'file', accept: 'image/*', class: 'hidden' });
  photoIn.addEventListener('change', act(async () => {
    if (!photoIn.files[0]) return;
    await api('PUT', '/me/photo', { avatar: await shrinkPhoto(photoIn.files[0]) });
    window.__av = Date.now(); me = await api('GET', '/me'); toast(t('Photo saved.')); route();
  }));
  const head = h('div', { class: 'card pfcard' },
    h('div', { class: 'pfhead' }, h('label', { class: 'avwrap avedit', title: t('Change my photo') }, photoIn, avatarEl(u.id, u.display_name || u.full_name, u.has_avatar, 'xl'), h('span', { class: 'avcam' }, icon('camera'))),
      h('div', {}, h('h2', {}, u.display_name || u.full_name), h('div', { class: 'mute' }, u.display_name ? t('ID name') + ': ' + u.full_name : u.phone),
        h('div', { class: 'pfpills' }, h('span', { class: 'pill ' + (u.tier >= 1 ? 'good' : 'warn') }, u.tier >= 1 ? t('ID verified') : t('ID not checked yet')),
          h('span', { class: 'pill' }, h('span', {}, t('Level')), ' ' + u.tier),
          u.business_status === 'APPROVED' ? h('span', { class: 'pill biz' }, icon('building'), ' ' + t('Commercial Seller')) : null,
          u.strikes ? h('span', { class: 'pill bad' }, u.strikes + ' strike(s)') : null))),
    h('div', { class: 'pftabs' }, tabs.map(([k, ic, label]) => h('button', { type: 'button', class: k === part ? 'on' : '', onclick: () => go('profile/' + k) }, icon(ic), h('span', {}, t(label))))));
  app.append(head);
  if (part === 'account') {
    app.append(
      ...(u.tier < 1 ? [await idCheckCard()] : []),
      walletCard(route),
      h('div', { class: 'card' }, h('h3', { class: 'ct' }, t('My account')),
        kv([[t('Name on my ID'), u.full_name], [t('Phone'), u.phone], [t('Email'), u.email || '—'], [t('Level'), String(u.tier)],
          [t('ID check'), u.tier >= 1 ? t('Done') : t('Not done yet')], [t('Account type'), u.business_status === 'APPROVED' ? t('Commercial Seller') : t('Personal (buy and sell)')]]),
        u.email ? h('label', { class: 'tick alerttick' }, (() => { const c = h('input', { type: 'checkbox', checked: u.ad_alerts !== false });
            c.addEventListener('change', act(async () => { await api('PUT', '/me/alerts', { on: c.checked }); me.user.ad_alerts = c.checked; toast(c.checked ? t('New-ad emails are on.') : t('New-ad emails are off.')); })); return c; })(),
          h('span', {}, h('b', {}, t('Email me when someone posts an ad')), h('small', { class: 'mute' }, ' ' + t('At most one email every 30 minutes.')))) : null,
        h('div', { class: 'pflinks' },
          h('button', { class: 'mrow', onclick: () => go('notes') }, icon('bell'), h('b', {}, t('Notifications')), h('span', { class: 'mute' }, '›')),
          h('button', { class: 'mrow', onclick: () => go('receive') }, icon('inbox'), h('b', {}, t('Receive')), h('span', { class: 'mute' }, '›')),
          h('button', { class: 'mrow', onclick: () => go('linked') }, icon('link'), h('b', {}, t('Add extra accounts to receive')), h('span', { class: 'mute' }, '›')),
          h('button', { class: 'mrow', onclick: () => go('safety') }, icon('shield'), h('b', {}, t('Safety')), h('span', { class: 'mute' }, '›')),
          h('button', { class: 'mrow', onclick: () => go('legal/terms') }, icon('doc'), h('b', {}, t('Legal')), h('span', { class: 'mute' }, '›')),
          h('button', { class: 'mrow', onclick: logout }, icon('logout'), h('b', {}, t('Log out')), h('span', {}, '')))));
  }
  // Entrepreneur account first (free); then, for Entrepreneurs, the business profile and the checked-business badge.
  if (part === 'business') app.append(bizCard(), ...(u.entrepreneur ? [await businessCard(u), commercialCard(u)] : []));
  if (part === 'pay') app.append(payCard(u));
  if (part === 'password') app.append(passwordCard(u));
}

// Commercial Seller (Vandè Komèsyal): a business account, checked by the owner, with its own badge on the market.
function commercialCard(u) {
  const st = u.business_status;
  const card = h('div', { class: 'card bizapply' }, h('h3', { class: 'ct' }, icon('building'), ' ', t('Commercial Seller')));
  const info = h('ul', { class: 'ticks' },
    h('li', {}, t('Your business name on the MarketPlace, with the Commercial Seller badge.')),
    h('li', {}, t('Buyers can choose to see only Commercial Sellers.')),
    h('li', {}, t('Our team checks every business before it gets the badge.')));
  if (st === 'APPROVED') {
    card.append(h('p', {}, h('span', { class: 'pill biz' }, t('Approved')), ' ', h('b', {}, u.business_name)),
      kv([[t('Kind of business'), t((BIZ_TYPES.find((x) => x[0] === u.business_type) || [0, u.business_type])[1])], [t('Registration'), u.business_reg || '—']]),
      h('div', { class: 'gactions' }, h('button', { class: 'btn alt sm', onclick: () => { card.replaceWith(bizForm(u)); } }, t('Change details')),
        h('button', { class: 'btn alt sm', onclick: act(async () => { if (!confirm(t('Go back to a personal account? You lose the badge.'))) return; await api('DELETE', '/me/business'); me = await api('GET', '/me'); route(); }) }, t('Back to a personal account'))));
    return card;
  }
  if (st === 'PENDING') {
    card.append(h('p', {}, h('span', { class: 'pill warn' }, t('Waiting for our check')), ' ', h('b', {}, u.business_name)),
      h('p', { class: 'mute' }, t('We check your request, usually within 24 hours. You get an email with the answer.')),
      h('button', { class: 'btn alt sm', onclick: act(async () => { await api('DELETE', '/me/business'); me = await api('GET', '/me'); route(); }) }, t('Cancel my request')));
    return card;
  }
  card.append(h('p', { class: 'mute' }, t('Do you run a business that buys and sells USDT? Become a Commercial Seller.')), info);
  if (st === 'REJECTED') card.append(h('p', { class: 'warnline' }, t('Your last request was not approved. Check your email for the reason, fix it and ask again.')));
  if (u.tier < 1) { card.append(h('p', { class: 'mute' }, t('First finish your ID check (in My account). Then you can ask.'))); return card; }
  card.append(h('button', { class: 'btn', onclick: () => card.replaceWith(bizForm(u)) }, t('Ask to become a Commercial Seller')));
  return card;
}
function bizForm(u) {
  const name = h('input', { value: u.business_name || u.display_name || '', maxlength: 60, placeholder: 'Deal509' });
  const type = h('select', {}, BIZ_TYPES.map(([k, l]) => h('option', { value: k, selected: k === u.business_type }, t(l))));
  const reg = h('input', { value: u.business_reg || '', maxlength: 40, placeholder: t('Patent, NIF or other number (optional)') });
  const note = h('textarea', { rows: 3, maxlength: 300, placeholder: t('What does your business do? Since when? (optional)') });
  return h('div', { class: 'card bizapply' }, h('h3', { class: 'ct' }, icon('building'), ' ', t('Commercial Seller')),
    h('label', {}, t('Business name')), name, h('label', {}, t('Kind of business')), type, h('label', {}, t('Registration number')), reg, h('label', {}, t('About the business')), note,
    h('p', { class: 'mute small' }, t('No phone numbers, emails or links. Trades happen inside the app.')),
    h('div', { class: 'gactions' }, h('button', { class: 'btn', onclick: act(async () => {
      await api('POST', '/me/business', { business_name: name.value, business_type: type.value, business_reg: reg.value, note: note.value });
      me = await api('GET', '/me'); toast(t('Request sent. We check it and answer by email.')); route();
    }) }, t('Send my request')), h('button', { class: 'btn alt', onclick: () => route() }, t('Cancel'))));
}

function passwordCard(u) {
  const cur = pwInput('current-password'), n1 = pwInput('new-password'), n2 = pwInput('new-password');
  return h('div', { class: 'card' }, h('h3', { class: 'ct' }, icon('lock'), ' ', t(u.has_password ? 'Change my password' : 'Add a password')),
    h('p', { class: 'mute' }, t(u.has_password ? 'You log in with your phone or email and this password. You can always log in with an email code too.' : 'Add a password to log in faster: phone or email + password. The email code still works.')),
    u.has_password ? h('div', {}, h('label', {}, t('Current password')), cur.el) : null,
    h('label', {}, t('New password')), n1.el, h('label', {}, t('Type it again')), n2.el,
    h('p', { class: 'mute small' }, t('At least 8 characters, with letters and numbers.')),
    h('button', { class: 'btn', onclick: act(async () => {
      if (n1.value() !== n2.value()) throw new Error(t('The two passwords are not the same.'));
      const r = await api('POST', '/me/password', { password: n1.value(), current: u.has_password ? cur.value() : undefined });
      if (r.token) { token = r.token; localStorage.setItem('token', token); } // other phones are logged out, this one stays in
      me = await api('GET', '/me'); toast(t('Password saved.')); route();
    }) }, t('Save password')));
}

function payCard(u) {
  const type = h('select', {}, h('option', {}, 'MONCASH'), h('option', {}, 'NATCASH'), h('option', {}, 'BANK'));
  const bank = bankPicker(), bankRow = h('div', { class: 'hidden' }, h('label', {}, 'Which bank?'), bank.el);
  type.addEventListener('change', () => bankRow.classList.toggle('hidden', type.value !== 'BANK'));
  const an = h('input', { placeholder: 'Name on the account (must match your ID)' });
  const ar = h('input', { placeholder: 'Phone number or bank account number' });
  const methods = me.payment_methods.filter((p) => !p.linked);
  return h('div', { class: 'card' }, h('h3', { class: 'ct' }, 'My payment accounts'),
      h('p', { class: 'mute' }, 'You can add MonCash, NatCash and bank accounts, and as many numbers as you want. The name on each one must match your ID.'),
      methods.length ? h('div', { class: 'accs' }, methods.map((p) => h('div', { class: 'acc' },
        h('div', { class: 'accrow' }, accLogo(p), h('div', {}, h('b', {}, p.bank_name ? p.bank_name : PAY_NAME[p.type] || p.type), h('div', { class: 'mute' }, `${p.type === 'BANK' ? 'Account' : PAY_NAME[p.type] || p.type} ${p.account_ref} · ${p.account_name}`))),
        h('div', { class: 'gactions', style: 'flex:none' }, h('span', { class: 'pill ' + (p.verified ? 'good' : 'warn') }, p.verified ? 'verified' : 'name does not match ID'),
          copyBtn(p.account_ref), h('button', { type: 'button', class: 'cbtn', title: t('Remove'), 'aria-label': t('Remove'), onclick: () => removeAccount(p) }, icon('trash'))))))
        : h('p', { class: 'mute' }, 'None yet. Add one after your ID check is approved.'),
      h('h3', { class: 'ct', style: 'margin-top:16px' }, 'Add an account'),
      h('label', {}, 'Type'), type, bankRow, h('label', {}, 'Name on the account'), an, h('label', {}, 'Number'), ar,
      h('button', { class: 'btn', style: 'margin-top:12px', onclick: act(async () => { await api('POST', '/payment-methods', { type: type.value, account_name: an.value, account_ref: ar.value, bank_name: type.value === 'BANK' ? bank.value() : undefined }); me = await api('GET', '/me'); route(); }) }, 'Add account'));
}

// ---------- staff ----------
const ID_NAME = { NATIONAL_ID: 'National ID card', PASSPORT: 'Passport', DRIVER_LICENSE: "Driver's license" };
// What the automatic ID check saw (green = passed, red = needs a human look).
function robotBox(k) {
  const r = k.auto_result || {}, st = k.auto_status;
  if (!st || st === 'QUEUED' || st === 'RUNNING') return h('div', { class: 'robot' }, h('b', {}, icon('bot'), ' Automatic check: ' + (st === 'RUNNING' ? 'running now…' : 'waiting in line (about 1 minute)')));
  return h('div', { class: 'robot' }, h('b', {}, icon('bot'), ' Automatic check: ' + (r.pass ? 'everything passed' : 'needs you')), r.note ? h('div', { class: 'mute' }, r.note) : null,
    h('ul', {}, (r.checks || []).map((c) => h('li', { class: c.ok ? 'ok' : c.blocking ? 'no' : 'mk-soft' }, (c.ok ? '✓ ' : c.blocking ? '✗ ' : '• ') + c.label + (c.detail ? ' — ' + c.detail : '')))),
    h('button', { class: 'btn alt small', type: 'button', onclick: act(async () => { await api('POST', `/staff/kyc/${k.id}/recheck`); toast('Checking again…'); route(); }) }, 'Check again'));
}
// One ID check for staff: details, photos, the video, and what the person had to say.
function kycReview(k) {
  const media = h('div', { class: 'kmedia' });
  ['FRONT', 'BACK', 'VIDEO'].filter((x) => (k.files || []).includes(x)).forEach((kind) => {
    const slot = h('div', { class: 'kslot' }, h('div', { class: 'mute' }, { FRONT: 'Front', BACK: 'Back', VIDEO: 'Video' }[kind]), h('div', { class: 'mute' }, 'Loading…'));
    media.append(slot);
    fetch(`/api/staff/kyc/${k.id}/file/${kind}`, { headers: { authorization: 'Bearer ' + token } }).then((r) => r.blob()).then((b) => {
      const src = URL.createObjectURL(b);
      slot.lastChild.replaceWith(kind === 'VIDEO' ? h('video', { src, controls: true, playsinline: true }) : h('a', { href: src, target: '_blank' }, h('img', { src, alt: kind })));
    }).catch(() => { slot.lastChild.textContent = 'Could not load.'; });
  });
  const same = String(k.name_on_id).trim().toLowerCase() === String(k.full_name).trim().toLowerCase();
  return h('div', { class: 'kitem' },
    kv([['Account name', k.full_name], ['Name on ID', k.name_on_id + (same ? ' ✓' : ' ⚠ different')], ['ID', (ID_NAME[k.id_type] || k.id_type || 'old form') + (k.id_number ? ' · ' + k.id_number : '')],
      ['Phone', k.phone], k.challenge ? ['Must say', `"My name is ${k.full_name}. My phone number is ${k.phone}. My code is ${k.challenge}."`] : null, ['Sent', new Date(k.created_at).toLocaleString()]]),
    media, robotBox(k),
    h('p', { class: 'mute' }, 'Check: the face in the video is the face on the ID · they say the right name, phone and code · the ID looks real and not expired.'),
    h('div', { class: 'gactions' }, h('button', { class: 'btn good', onclick: act(async () => { await api('POST', `/staff/kyc/${k.id}/decision`, { approve: true }); route(); }) }, 'Approve'),
      h('button', { class: 'btn danger', onclick: act(async () => { await api('POST', `/staff/kyc/${k.id}/decision`, { approve: false }); route(); }) }, 'Reject')));
}

// One agent application: who they are, what they claim, and the document they sent.
function agentReview(a) {
  const note = h('input', { placeholder: 'Why not? The person sees this.' });
  const shot = h('div', { class: 'kfiles' });
  if (a.has_doc) {
    const open = h('button', { class: 'btn alt small', type: 'button' }, 'Show the document');
    open.onclick = () => fetch(`/api/staff/agents/${a.id}/doc`, { headers: { authorization: 'Bearer ' + token } }).then((r) => r.blob())
      .then((b) => { const u = URL.createObjectURL(b); shot.replaceChildren(/pdf/.test(a.agent_doc_mime || '')
        ? h('a', { href: u, target: '_blank', rel: 'noopener', class: 'btn alt small' }, 'Open the PDF')
        : h('img', { src: u, alt: '', style: 'max-width:100%;border-radius:10px' })); })
      .catch(() => toast('Could not load the document.', true));
    shot.append(open);
  } else shot.append(h('p', { class: 'warn-note' }, 'No document sent.'));
  const kind = a.is_agent && a.agent_code ? 'National Agent' : 'International Agent';
  const decide = (approve) => act(async () => {
    await api('POST', `/staff/agents/${a.id}/decision`, { approve, note: note.value });
    toast(approve ? 'Approved.' : 'Turned down.'); route();
  });
  return h('div', { class: 'kitem' },
    h('h3', {}, a.display_name || a.full_name, ' · ', h('span', { class: 'chip' }, kind)),
    h('div', { class: 'mute' }, [a.phone, a.email, a.addr_city, a.addr_country].filter(Boolean).join(' · ')),
    h('div', { class: 'mute' }, a.is_agent
      ? `${a.agent_net || '?'} agent number ${a.agent_code || '—'}`
      : `Holds ${Number(a.holdings || 0).toFixed(2)} USDT · needs ${(cfg.bands && cfg.bands.overseas_min) || 250}`),
    h('div', { class: 'mute' }, `${a.trades} finished trades · applied ${a.agent_applied_at ? new Date(a.agent_applied_at).toLocaleString() : '—'}`),
    shot, note,
    h('div', { class: 'gactions' },
      h('button', { class: 'btn good', onclick: decide(true) }, 'Approve'),
      h('button', { class: 'btn danger', onclick: decide(false) }, 'Turn down')));
}

async function staffView(app) {
  const [kyc, disputes, hits, agents] = await Promise.all([api('GET', '/staff/kyc'), api('GET', '/staff/disputes'), api('GET', '/staff/screening-hits'),
    api('GET', '/staff/agents').catch(() => [])]);
  app.append(
    h('div', { class: 'card scroll' }, h('h2', {}, 'Disputes waiting'), disputes.length ? h('table', {},
      h('thead', {}, h('tr', {}, ['Opened', 'Reason', 'HTG', 'Votes', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, disputes.map((d) => h('tr', {}, h('td', {}, new Date(d.created_at).toLocaleString()), h('td', {}, d.reason), h('td', {}, money(d.total_htg)), h('td', {}, d.votes),
        h('td', {}, h('button', { class: 'btn', onclick: () => go('dispute/' + d.id) }, 'Open')))))) : h('p', { class: 'mute' }, 'Queue is empty.')),
    h('div', { class: 'card' }, h('h2', {}, 'Agents waiting'),
      agents.length ? h('div', { class: 'kreview' }, agents.map(agentReview)) : h('p', { class: 'mute' }, 'None waiting.')),
    h('div', { class: 'card' }, h('h2', {}, 'ID checks waiting'), kyc.length ? h('div', { class: 'kreview' }, kyc.map(kycReview)) : h('p', { class: 'mute' }, 'None waiting.')),
    h('div', { class: 'card' }, h('h2', {}, 'Sanctions hits'), hits.length ? h('table', {}, h('tbody', {}, hits.map((x) => h('tr', {}, h('td', {}, x.phone), h('td', {}, x.full_name), h('td', {}, 'matched ' + x.matched_name),
      h('td', {}, me.user.role === 'ADMIN' ? [h('button', { class: 'btn good', onclick: act(async () => { await api('POST', `/admin/screening-hits/${x.id}/resolve`, { clear: true }); route(); }) }, 'Cleared'),
        h('button', { class: 'btn danger', onclick: act(async () => { await api('POST', `/admin/screening-hits/${x.id}/resolve`, { clear: false }); route(); }) }, 'Confirm hit')] : 'Admin decides'))))) : h('p', { class: 'mute' }, 'No open hits.')));
}

async function disputeView(app, id) {
  const d = await api('GET', '/staff/disputes/' + id);
  const note = h('textarea', { rows: 3, placeholder: 'Why? Name, amount, time and reference match? Did you check the seller statement?' });
  const fake = h('input', { type: 'checkbox', style: 'width:auto' }); const pen = h('input', { type: 'checkbox', checked: true, style: 'width:auto' });
  const vote = (decision) => act(async () => {
    const r = await api('POST', `/staff/disputes/${id}/vote`, { decision, note: note.value, fake_proof: fake.checked, penalize: pen.checked });
    toast(r.resolved ? 'Decided: ' + r.decision : r.needs_admin ? 'Agents disagree. An admin must decide.' : `Vote saved. Need ${r.need} matching votes.`); go('staff');
  });
  app.append(h('div', { class: 'card' }, h('h2', {}, 'Dispute'), h('p', {}, d.dispute.reason),
    h('div', { class: 'mute' }, `Order ${usd(d.order.amount)} ${d.order.asset} · ${money(d.order.total_htg)} HTG · reference ${d.order.pay_reference}`),
    h('button', { class: 'btn alt', onclick: () => go('order/' + d.order.id) }, 'Open order page')),
    h('div', { class: 'card' }, h('h3', {}, 'Checklist'), h('ul', {}, ['Name on the payment matches the buyer ID and the seller account', 'Amount matches exactly', 'Time is inside the payment window', 'Reference code is in the payment note', 'Receipt matches the SELLER own statement (a screenshot alone is not enough)', 'No pressure to move off the platform'].map((x) => h('li', {}, x)))),
    h('div', { class: 'card' }, h('h3', {}, 'Proof'), d.evidence.length ? d.evidence.map((e) => proofLine(e, e.uploaded_by === d.order.buyer_id ? 'buyer' : 'seller')) : h('p', { class: 'mute' }, 'No proof uploaded.')),
    h('div', { class: 'card' }, h('h3', {}, 'Chat'), d.chat.map((m) => h('div', { class: 'mute' }, (m.sender_id === d.order.buyer_id ? 'Buyer: ' : m.sender_id === d.order.seller_id ? 'Seller: ' : 'System: ') + m.body))),
    h('div', { class: 'card' }, h('h3', {}, 'Your vote'), d.votes.length ? h('p', { class: 'mute' }, d.votes.length + ' vote(s) so far.') : null, note,
      h('label', {}, fake, ' Fake or edited proof (immediate ban)'),
      h('label', {}, pen, ' Give the losing side a strike'),
      h('button', { class: 'btn good', onclick: vote('BUYER') }, 'Buyer wins: release USDT'), h('button', { class: 'btn danger', onclick: vote('SELLER') }, 'Seller wins: refund USDT')));
}

// ---------- admin ----------
// Admin: find people by phone or name, then change tier, ban or unban.
function usersCard() {
  const search = h('input', { placeholder: 'Search phone or name' }), list = h('div', { class: 'ulist' });
  const load = act(async () => {
    const rows = await api('GET', '/admin/users?q=' + encodeURIComponent(search.value.trim()));
    list.replaceChildren(...(rows.length ? rows.map((u) => {
      const tier = h('select', {}, [0, 1, 2, 3].map((n) => h('option', { selected: n === u.tier }, n)));
      return h('div', { class: 'urow' },
        h('div', {}, h('b', {}, u.display_name || u.full_name), h('div', { class: 'mute' }, `${u.phone} · ${u.role} · ${u.orders} orders` + (u.strikes ? ` · ${u.strikes} strike(s)` : '')),
          u.banned ? h('span', { class: 'pill bad' }, 'banned') : null),
        h('div', { class: 'gactions' }, h('span', { class: 'mute' }, 'Tier'), tier,
          h('button', { class: 'btn alt sm', onclick: act(async () => { await api('POST', `/admin/users/${u.id}/tier`, { tier: Number(tier.value) }); toast('Tier set.'); }) }, 'Save tier'),
          u.banned ? h('button', { class: 'btn alt sm', onclick: act(async () => { await api('POST', `/admin/users/${u.id}/unban`); load(); }) }, 'Unban')
            : h('button', { class: 'btn danger sm', onclick: () => modal('Ban ' + u.full_name + '?', h('p', {}, 'They cannot log in or trade. Their phone is blocked.'),
              [{ label: 'No' }, { label: 'Ban', cls: 'danger', run: async () => { await api('POST', `/admin/users/${u.id}/ban`, { reason: 'Admin ban' }); load(); } }]) }, 'Ban')));
    }) : [h('p', { class: 'mute' }, 'Nobody found.')]));
  });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') load(); });
  load();
  return h('div', { class: 'card' }, h('h2', {}, 'Users'), h('div', { class: 'compose', style: 'padding:0 0 10px' }, search, h('button', { class: 'btn sm', onclick: load }, 'Search')), list);
}

// MonCash / NatCash / bank outage switch. While ON: a banner shows, disputes on those orders wait,
// and the "seller silent" timer does not open disputes.
function providersCard(rows) {
  const st = Object.fromEntries(rows.map((x) => [x.provider, x]));
  return h('div', { class: 'card' }, h('h2', {}, 'Payment services status'),
    h('p', { class: 'mute' }, 'Turn ON when MonCash, NatCash or banks have problems (payments late or sent back). Everyone sees a warning, disputes wait, and nobody gets punished for the service\'s problem.'),
    ...['MONCASH', 'NATCASH', 'BANK'].map((k) => {
      const cur = st[k] || {}, note = h('input', { value: cur.note || '', placeholder: 'Short note users will see (optional)' });
      return h('div', { class: 'prov' + (cur.down ? ' down' : '') },
        h('div', { class: 'prov-name' }, h('b', {}, PAY_NAME[k]), h('span', { class: 'pill ' + (cur.down ? 'bad' : 'good') }, cur.down ? 'PROBLEM' : 'Working')), note,
        h('button', { class: 'btn sm ' + (cur.down ? 'good' : 'danger'), onclick: act(async () => { await api('POST', '/admin/providers', { provider: k, down: !cur.down, note: note.value }); toast('Saved.'); cfg = {}; route(); }) },
          cur.down ? 'Mark as working again' : 'Mark as having problems'));
    }));
}
function reportsCard(rows) {
  return h('div', { class: 'card scroll' }, h('h2', {}, 'Reports after trades'), rows.length ? h('table', {},
    h('thead', {}, h('tr', {}, ['When', 'By', 'Kind', 'Order', 'Details', ''].map((x) => h('th', {}, x)))),
    h('tbody', {}, rows.map((x) => h('tr', { class: x.status === 'OPEN' ? '' : 'mute' }, h('td', {}, new Date(x.created_at).toLocaleString()), h('td', {}, x.reporter + ' · ' + x.phone),
      h('td', {}, x.kind === 'REVERSED' ? 'Payment reversed' : 'Other'), h('td', {}, h('a', { href: '#order/' + x.order_id }, `${usd(x.amount)} ${x.asset} · ${money(x.total_htg, 0)} HTG`)),
      h('td', {}, x.note), h('td', {}, x.status === 'OPEN' ? h('button', { class: 'btn alt sm', onclick: act(async () => { await api('POST', `/admin/reports/${x.id}/close`); route(); }) }, 'Close') : 'closed'))))) : h('p', { class: 'mute' }, 'No reports.'));
}


// Affiliate: a personal link. A friend joins with it and finishes a first order: the inviter earns fee credit (it pays their 0.5% fee; it cannot be withdrawn).
async function inviteView(app) {
  let r = await api('GET', '/referral');
  const mint = (n) => h('span', {}, n + ' USDT');
  if (!r.enrolled) {
    return app.append(h('div', { class: 'card' }, h('h2', {}, t('Affiliate')),
      h('p', {}, h('span', {}, 'Invite friends and earn. When a friend joins with your link and finishes their first order, you earn'), ' ', h('b', {}, r.reward + ' USDT'), '.'),
      h('ul', { class: 'affsteps' }, h('li', {}, t('You get a personal link')), h('li', {}, t('Friends sign up with your link')), h('li', {}, t('You see every friend and what you earn')),
        h('li', {}, t('The money goes into your account by itself and pays your 0.5% fee'))),
      h('button', { class: 'btn good', onclick: act(async () => { await api('POST', '/referral/join'); route(); }) }, icon('users'), ' ', h('span', {}, t('Join the affiliate program')))));
  }
  const url = location.origin + '/?ref=' + r.code, enc = encodeURIComponent;
  const text = ({ ht: 'Vin jwenn mwen sou Ayiti P2P: achte ak vann USDT an sekirite ak MonCash ak NatCash.', fr: 'Rejoignez-moi sur Ayiti P2P : achetez et vendez des USDT en toute sécurité avec MonCash et NatCash.' })[lang] || 'Join me on Ayiti P2P: buy and sell USDT safely with MonCash and NatCash.';
  const copy = async (txt, ok) => { try { await navigator.clipboard.writeText(txt); toast(ok); } catch { toast(txt); } };
  const stat = (n, label, cls) => h('div', { class: 'invstat ' + (cls || '') }, h('b', {}, n), h('span', {}, t(label)));
  const stateOf = (f) => f.status ? t('Earned') : f.id_ok ? t('ID checked') : t('Joined');
  app.append(
    h('div', { class: 'card' }, h('h2', {}, t('Affiliate')),
      h('p', {}, h('span', {}, 'Share your link. When a friend joins and finishes their first order, you earn'), ' ', h('b', {}, r.reward + ' USDT'), '.'),
      h('div', { class: 'sharelink' }, h('input', { value: url, readonly: true, onclick: (e) => e.target.select() }),
        h('button', { type: 'button', class: 'btn sm', onclick: () => copy(url, t('Link copied.')) }, icon('copy'), ' ', h('span', {}, t('Copy link')))),
      h('div', { class: 'shareapps' },
        h('a', { class: 'shareapp wa', href: 'https://wa.me/?text=' + enc(text + ' ' + url), target: '_blank', rel: 'noopener' }, h('span', { class: 'sdot' }), h('span', {}, 'WhatsApp')),
        h('a', { class: 'shareapp fb', href: 'https://www.facebook.com/sharer/sharer.php?u=' + enc(url), target: '_blank', rel: 'noopener' }, h('span', { class: 'sdot' }), h('span', {}, 'Facebook')),
        h('a', { class: 'shareapp tg', href: 'https://t.me/share/url?url=' + enc(url) + '&text=' + enc(text), target: '_blank', rel: 'noopener' }, h('span', { class: 'sdot' }), h('span', {}, 'Telegram')),
        navigator.share ? h('button', { type: 'button', class: 'shareapp more', onclick: () => navigator.share({ title: 'Ayiti P2P', text, url }).catch(() => {}) }, icon('share'), h('span', {}, t('More'))) : null),
      h('p', { class: 'mute small' }, h('span', {}, 'Your code'), ': ' + r.code)),
    affKit(url),
    h('div', { class: 'card' }, h('h3', { class: 'ct' }, t('Your money')),
      h('div', { class: 'invstats' }, stat(r.credit + ' USDT', 'Your credit now', 'good'), stat(r.credit_used + ' USDT', 'Used for your fees'), stat(r.earned_total + ' USDT', 'You earned in all')),
      h('p', { class: 'mute small' }, t('It goes into your account by itself. You see it grow. It pays your 0.5% fee when you sell. You cannot withdraw it.'))),
    h('div', { class: 'card' }, h('h3', { class: 'ct' }, t('Your friends')),
      h('div', { class: 'invstats' }, stat(String(r.clicks || 0), 'Opened your link'), stat(String(r.joined), 'Friends joined'), stat(String(r.first_orders), 'First orders done')),
      r.friends.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, [t('Friend'), t('Joined'), t('Status'), t('You earn')].map((x) => h('th', {}, x)))),
        h('tbody', {}, r.friends.map((x) => h('tr', {}, h('td', {}, x.who), h('td', {}, new Date(x.joined_at).toLocaleDateString()), h('td', {}, stateOf(x)), h('td', {}, x.amount ? x.amount + ' USDT' : '—'))))))
        : h('p', { class: 'mute' }, t('No friend yet. Share your link!')),
      h('p', { class: 'mute small' }, h('span', {}, 'The reward counts when your friend has a checked ID and finishes a first order of at least'), ' ' + r.min_order + ' USDT.')));
}

// ---------- Affiliate kit: videos and pictures to share, the person's link added by itself ----------
const AFF_VIDEOS = [
  ['ad', { ht: 'Ou depanse $100, fanmi w resevwa $100', fr: 'Vous dépensez 100 $, votre famille reçoit 100 $', en: 'You spend $100, your family gets $100' }, {
    ht: 'Ou depanse $100, fanmi w resevwa $100 an goud, sou MonCash, NatCash oswa labank. Prèske zewo frè. Epi echanj ou a bay yon jèn Ayisyen travay. Louvri kont ou gratis:',
    fr: 'Vous dépensez 100 $, votre famille reçoit 100 $ en gourdes, sur MonCash, NatCash ou à la banque. Presque zéro frais. Et votre échange donne du travail à un jeune Haïtien. Ouvrez votre compte gratuit :',
    en: 'You spend $100, your family gets $100 in gourdes, on MonCash, NatCash or the bank. Almost zero fees. And your exchange gives a young Haitian a job. Open your free account:' }],
  ['how', { ht: 'Kijan l mache: resevwa goud Ayiti', fr: 'Comment ça marche : recevoir des gourdes', en: 'How it works: get gourdes in Haiti' }, {
    ht: 'Men kijan Ayiti P2P mache, an 6 etap senp. Fanmi w resevwa goud la dirèk, epi USDT a kadnase pandan tout echanj la. Eseye l:',
    fr: 'Voici comment marche Ayiti P2P, en 6 étapes simples. Votre famille reçoit les gourdes directement, et les USDT restent verrouillés pendant tout l\'échange. Essayez :',
    en: 'Here is how Ayiti P2P works, in 6 simple steps. Your family gets the gourdes directly, and the USDT stays locked during the whole exchange. Try it:' }],
  ['buy', { ht: 'Kijan pou achte USDT', fr: 'Comment acheter des USDT', en: 'How to buy USDT' }, {
    ht: 'Ou bezwen USDT? Achte l ak MonCash, NatCash oswa labank, sou Ayiti P2P. Pa gen pri ou vle a? Poste pwòp anons ou. Kòmanse la:',
    fr: 'Besoin de USDT ? Achetez-les avec MonCash, NatCash ou la banque, sur Ayiti P2P. Pas le prix que vous voulez ? Publiez votre propre annonce. Commencez ici :',
    en: 'Need USDT? Buy it with MonCash, NatCash or the bank, on Ayiti P2P. Not the price you want? Post your own ad. Start here:' }],
];
const AFF_PICS = [['post-ht-100', 'Post'], ['post-fr-100', 'Post'], ['post-en-100', 'Post'], ['post-ht-travay', 'Post'], ['post-ht-kadnase', 'Post'], ['post-ht-marketplace', 'Post'], ['post-ht-antreprene', 'Post'],
  ['story-resevwa', 'Story / Status'], ['story-achte', 'Story / Status'], ['link-preview', 'Link preview'], ['facebook-cover', 'Facebook cover'], ['x-header', 'X header'],
  ['logo-profile', 'Logo'], ['logo-icon', 'Logo'], ['logo-dark', 'Logo'], ['logo-light', 'Logo'], ['brand-board', 'Brand board']];
const kitL = (o) => o[lang] || o.en;
const kitKey = (id) => 'affText:' + id + ':' + lang;
const kitText = (id, def) => { try { return localStorage.getItem(kitKey(id)) || def; } catch { return def; } };
// Share the file itself when the phone can (WhatsApp, Instagram, TikTok...), else open WhatsApp with the words and the link.
async function kitShare(fileUrl, name, words, link) {
  const text = words.trim() + '\n' + link;
  try {
    if (navigator.canShare) {
      const blob = await (await fetch(fileUrl)).blob();
      const file = new File([blob], name, { type: blob.type });
      if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text }); return; }
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast(t('Words and link copied. Download the file, then paste the words.')); } catch { toast(text); }
}
function kitDownload(fileUrl, name) { const a = h('a', { href: fileUrl, download: name }); document.body.append(a); a.click(); a.remove(); }

function affKit(link) {
  const copy = async (txt) => { try { await navigator.clipboard.writeText(txt); toast(t('Words and link copied.')); } catch { toast(txt); } };
  const vids = h('div', { class: 'kvids' }, AFF_VIDEOS.map(([id, title, words]) => {
    const file = `vid/${id}_${lang === 'ht' || lang === 'fr' ? lang : 'en'}.mp4`, poster = file.replace('.mp4', '.jpg'), name = `AyitiP2P_${id}_${lang}.mp4`;
    const ta = h('textarea', { rows: 4, maxlength: 600 }, kitText(id, kitL(words)));
    ta.addEventListener('input', () => { try { localStorage.setItem(kitKey(id), ta.value); } catch {} });
    return h('div', { class: 'kvid' },
      h('video', { src: file, poster, controls: true, playsinline: true, preload: 'none' }),
      h('div', { class: 'kvid-b' },
        h('b', {}, kitL(title)),
        h('label', {}, t('Your words (you can change them)')), ta,
        h('div', { class: 'klink' }, icon('link'), ' ', h('span', {}, link)),
        h('div', { class: 'gactions' },
          h('button', { type: 'button', class: 'btn sm good', onclick: act(() => kitShare(file, name, ta.value, link)) }, icon('share'), ' ', h('span', {}, t('Share'))),
          h('button', { type: 'button', class: 'btn sm alt', onclick: () => kitDownload(file, name) }, icon('download'), ' ', h('span', {}, t('Download'))),
          h('button', { type: 'button', class: 'btn sm alt', onclick: () => copy(ta.value.trim() + '\n' + link) }, icon('copy'), ' ', h('span', {}, t('Copy words'))),
          h('button', { type: 'button', class: 'linkbtn', onclick: () => { ta.value = kitL(words); try { localStorage.removeItem(kitKey(id)); } catch {} } }, t('Reset'))))); }));
  const picWords = h('textarea', { rows: 3, maxlength: 600 }, kitText('pics', kitL(AFF_VIDEOS[0][2])));
  picWords.addEventListener('input', () => { try { localStorage.setItem(kitKey('pics'), picWords.value); } catch {} });
  const pics = h('div', { class: 'kpics' }, AFF_PICS.map(([id, kind]) => h('div', { class: 'kpic' },
    h('img', { src: `kit/${id}.thumb.jpg`, alt: '', loading: 'lazy' }),
    h('small', {}, t(kind)),
    h('div', { class: 'kpic-a' },
      h('button', { type: 'button', class: 'ibtn', title: t('Share'), onclick: act(() => kitShare(`kit/${id}.png`, `AyitiP2P_${id}.png`, picWords.value, link)) }, icon('share')),
      h('button', { type: 'button', class: 'ibtn', title: t('Download'), onclick: () => kitDownload(`kit/${id}.png`, `AyitiP2P_${id}.png`) }, icon('download'))))));
  return h('div', { class: 'card affkit' },
    h('h3', { class: 'ct' }, t('Videos to share')),
    h('p', { class: 'mute small' }, t('Press Share: the video goes out with your words and your link. Your link is added by itself.')),
    vids,
    h('h3', { class: 'ct kt2' }, t('Pictures and logos')),
    h('label', {}, t('Your words for the pictures')), picWords,
    pics,
    h('a', { class: 'btn alt sm', href: 'kit/AyitiP2P_Brand_Kit.zip', download: 'AyitiP2P_Brand_Kit.zip' }, icon('download'), ' ', h('span', {}, t('Download the whole kit (zip, full size)'))));
}

// Owner: affiliate people who pressed Withdraw.
async function referralsCard() {
  const rows = await api('GET', '/admin/referrals');
  const total = rows.reduce((a, x) => a + Number(x.amount), 0).toFixed(2);
  return h('div', { class: 'card scroll' }, h('h2', {}, 'Affiliate withdrawals, old requests (' + rows.length + ' · ' + total + ' USDT)'),
    h('p', { class: 'mute small' }, 'Send each one from the Fees wallet, then press Sent. Nothing moves by itself.'),
    rows.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Person', 'Amount', 'Send to', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, rows.map((x) => h('tr', {}, h('td', {}, x.referrer, h('div', { class: 'mute small' }, x.referrer_phone)), h('td', {}, x.amount + ' USDT (' + x.rewards + ')'),
        h('td', { class: 'small' }, [x.binance_uid ? 'Binance UID ' + x.binance_uid : '', x.payout_addr ? (x.payout_network || '') + ' ' + x.payout_addr : ''].filter(Boolean).join(' · ') || x.wallet_addr || 'No wallet yet'),
        h('td', {}, h('button', { class: 'btn good', onclick: act(async () => { await api('POST', `/admin/referrals/${x.referrer_id}/paid`); route(); }) }, 'Sent')))))) : h('p', { class: 'mute' }, 'Nobody is waiting.'));
}

// ---------- Owner insights: who uses the app, where they spend time, what they look for, who to nudge ----------
async function adminView(app, part) {
  part = ['insights', 'nudge', 'growth', 'settings'].includes(part) ? part : 'insights';
  app.append(h('div', { class: 'ins-head' },
    h('div', {}, h('h1', {}, 'Owner dashboard'), h('p', { class: 'mute' }, 'Live numbers from Ayiti P2P. Use them to decide your next ads.')),
    h('div', { class: 'ins-tabs' }, [['insights', 'chart', 'Insights'], ['nudge', 'bell', 'Nudge people'], ['growth', 'megaphone', 'Growth plan'], ['settings', 'gear', 'Settings']].map(([k, ic, l]) =>
      h('button', { type: 'button', class: k === part ? 'on' : '', onclick: () => go('admin/' + k) }, icon(ic), h('span', {}, l))))));
  if (part === 'settings') return adminSettings(app);
  if (part === 'growth') return app.append(growthBody(await api('GET', '/admin/growth')));
  const d = await api('GET', '/admin/insights');
  if (part === 'nudge') return app.append(nudgeCards(d));
  return app.append(insightsBody(d));
}
// ---------- Admin > Growth plan: the market-share calculator + the plan (content comes from an ADMIN-only route) ----------
function growthBody(g) {
  const M = g.market;
  const usd = (n) => n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? '$' + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : n >= 1e4 ? '$' + Math.round(n / 1e3) + 'K' : '$' + Math.round(n).toLocaleString('en-US');
  const cnt = (n) => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : Math.round(n).toLocaleString('en-US');
  let market = (M.years[1] || M.years[0]).usd;
  const SHARES = [1, 5, 10, 20, 30, 40, 50];
  const ctl = {};
  const slider = (id, label, min, max, step, val, fmt, note) => {
    const out = h('output', {});
    const el = h('input', { type: 'range', min, max, step, value: val, id: 'gr-' + id });
    ctl[id] = { el, out, fmt };
    el.addEventListener('input', paint);
    return h('div', { class: 'gr-inp' }, h('label', { for: 'gr-' + id }, h('span', {}, label), out), el, note ? h('small', {}, note) : null);
  };
  const v = (id) => Number(ctl[id].el.value);
  const model = (pct) => {
    const vol = market * pct / 100, cap = v('cap'), ag = v('agents') / 100;
    const transfers = vol / v('avg'), senders = transfers / v('freq'), entre = Math.ceil(vol / 12 / cap);
    const dFee = vol * v('take') / 100, rFee = vol * v('resell') / 100 * 0.005, subs = entre * 12 * (ag * 3 + (1 - ag) * 2);
    return { vol, transfers, senders, entre, dFee, rFee, subs, total: dFee + rFee + subs, entreProfit: vol * v('margin') / 100 };
  };
  const share = h('input', { type: 'range', min: 0.5, max: 60, step: 0.5, value: 20, class: 'gr-share' });
  share.addEventListener('input', paint);
  const big = h('b', { class: 'gr-big' });
  const presets = h('div', { class: 'gr-pre' }, SHARES.map((p) => h('button', { type: 'button', 'data-p': p, onclick: () => { share.value = p; paint(); } }, p + '%')));
  const years = h('div', { class: 'gr-seg' }, M.years.map((y) => h('button', { type: 'button', 'data-m': y.usd, title: y.src, onclick: () => { market = y.usd; paint(); } }, y.label)));
  const title = h('h3', {}), fig = h('div', { class: 'gr-fig' }), kpis = h('div', { class: 'gr-kpis' }), rows = h('div', { class: 'gr-rows' }), tbl = h('table', { class: 'gr-tbl' });
  const inputs = h('div', { class: 'gr-inputs' },
    h('div', { class: 'gr-inp' }, h('label', {}, h('span', {}, 'Money sent to Haiti each year')), years, h('small', {}, M.years.map((y) => y.src).join(' · '))),
    slider('avg', 'Average exchange', 100, 300, 5, M.avg, (x) => '$' + x, 'Reported: $160 (Aug 2025) to $227 (US, 2025).'),
    slider('freq', 'Exchanges per person a year', 6, 24, 1, M.freq, (x) => x, 'Haitians in the US: about 16 a year.'),
    slider('take', 'Ayiti P2P keeps on a diaspora exchange', 0.5, 2, 0.05, M.take, (x) => x.toFixed(2) + '%', 'Today: 0.5% + the part kept from $100 = $100.'),
    slider('resell', 'USDT the Entrepreneurs resell in the app', 0, 100, 5, M.resell, (x) => x + '%', 'Each resale pays 0.5% again.'),
    slider('cap', 'Volume one Entrepreneur handles a month', 500, 30000, 500, M.cap, (x) => usd(x), '$3,000 = about one $100 exchange a day. Most people in Haiti cannot hold more gourdes than that.'),
    slider('agents', 'Entrepreneurs who are agents', 0, 100, 5, M.agents, (x) => x + '%', 'Agents pay $3 a month, others $2.'),
    slider('margin', 'Entrepreneur profit per dollar', 0.5, 5, 0.1, M.margin, (x) => x.toFixed(1) + '%', 'Buy about 138, resell 142, minus 0.5%.'));
  function chart() {
    const W = Math.max(300, fig.clientWidth || 640), H = 300, L = 60, R = 16, T = 22, B = 30, s = Number(share.value);
    const yMax = Math.max(1, Math.ceil(model(60).total / 5e6) * 5e6);
    const x = (p) => L + p / 60 * (W - L - R), y = (n) => T + (1 - n / yMax) * (H - T - B);
    let d = `M${x(0)},${y(0)}`; for (let p = 0; p <= 60; p += 1) d += ` L${x(p).toFixed(1)},${y(model(p).total).toFixed(1)}`; d += ` L${x(60)},${y(0)} Z`;
    const m = model(s), cx = x(s), cy = y(m.total), end = cx > W - 150;
    const ticks = [0, 1, 2, 3, 4].map((i) => yMax / 4 * i);
    fig.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Yearly income by market share">`
      + `<rect x="${x(20)}" y="${T}" width="${x(50) - x(20)}" height="${H - T - B}" fill="#e6f5c8"/><text x="${(x(20) + x(50)) / 2}" y="${T + 16}" text-anchor="middle" fill="#0F6B4F" font-size="13" font-weight="600">Goal: 20–50%</text>`
      + ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="#dfe7e3"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end" font-size="12" fill="#5b6b64">${usd(t)}</text>`).join('')
      + [0, 10, 20, 30, 40, 50, 60].map((p) => `<text x="${x(p)}" y="${H - 8}" text-anchor="middle" font-size="12" fill="#5b6b64">${p}%</text>`).join('')
      + `<path d="${d}" fill="#0F6B4F" opacity=".9"/><line x1="${cx}" x2="${cx}" y1="${cy}" y2="${y(0)}" stroke="#D21034" stroke-width="2" stroke-dasharray="4 4"/>`
      + `<circle cx="${cx}" cy="${cy}" r="7" fill="#D21034" stroke="#fff" stroke-width="3"/><text x="${cx + (end ? -12 : 12)}" y="${Math.max(T + 34, cy - 10)}" text-anchor="${end ? 'end' : 'start'}" font-size="14" font-weight="700" fill="currentColor">${usd(m.total)} a year</text></svg>`;
  }
  function paint() {
    const s = Number(share.value), m = model(s);
    big.textContent = s + '%';
    presets.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.p) === s));
    years.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.m) === market));
    Object.values(ctl).forEach((c) => { c.out.textContent = c.fmt(Number(c.el.value)); });
    title.textContent = `At ${s}% you earn about ${usd(m.total)} a year, ${usd(m.total / 12)} a month`;
    kpis.replaceChildren(...[[usd(m.total / 12), 'your income a month', 'main'], [usd(m.vol / 12), 'exchanged a month'], [cnt(m.senders), 'diaspora users needed'],
      [cnt(m.transfers / 12), 'exchanges a month'], [m.entre.toLocaleString('en-US'), 'Entrepreneurs needed (jobs)'], [usd(m.entreProfit / 12), 'Entrepreneurs earn a month']]
      .map(([b, l, c]) => h('div', { class: 'gr-kpi ' + (c || '') }, h('b', {}, b), h('span', {}, l))));
    const parts = [['Diaspora exchanges', m.dFee, '#0F6B4F'], ['Entrepreneur resales (0.5%)', m.rFee, '#00209F'], ['Monthly Entrepreneur fees', m.subs, '#D21034']];
    const pm = Math.max(1, ...parts.map((p) => p[1]));
    rows.replaceChildren(h('small', { class: 'mute' }, 'Where your yearly income comes from'), ...parts.map(([l, n, c]) => h('div', { class: 'gr-row' }, h('span', {}, l), h('i', { style: `width:${Math.max(2, 100 * n / pm)}%;background:${c}` }), h('em', {}, usd(n)))));
    const list = [...new Set([...SHARES, s])].sort((a, b) => a - b);
    tbl.replaceChildren(h('thead', {}, h('tr', {}, ['Share', 'Exchanged / yr', 'Users', 'Exchanges / mo', 'Entrepreneurs', 'Income / yr', 'Income / mo'].map((x) => h('th', {}, x)))),
      h('tbody', {}, list.map((p) => { const r = model(p); return h('tr', { class: (p >= 20 && p <= 50 ? 'goal ' : '') + (p === s ? 'now' : '') },
        [p + '%', usd(r.vol), cnt(r.senders), cnt(r.transfers / 12), r.entre.toLocaleString('en-US'), usd(r.total), usd(r.total / 12)].map((x) => h('td', {}, x))); })));
    chart();
  }
  // The plan: simple blocks with **bold**.
  const rich = (t) => String(t).split('**').map((x, i) => (i % 2 ? h('b', {}, x) : x));
  const block = (b) => b.h2 ? h('h2', {}, b.h2) : b.p ? h('p', {}, ...rich(b.p))
    : b.ul ? h('ul', {}, b.ul.map((x) => h('li', {}, ...rich(x)))) : b.ol ? h('ol', {}, b.ol.map((x) => h('li', {}, ...rich(x))))
    : b.table ? h('div', { class: 'scroll' }, h('table', { class: 'gr-tbl' }, h('thead', {}, h('tr', {}, b.table[0].map((x) => h('th', {}, x)))), h('tbody', {}, b.table.slice(1).map((r) => h('tr', {}, r.map((x) => h('td', {}, x)))))))
    : b.phases ? h('div', { class: 'gr-phases' }, b.phases.map((ph, i) => h('div', { class: 'gr-ph' + (i === b.phases.length - 1 ? ' main' : '') },
      h('b', {}, ph.name), h('small', {}, ph.when), h('ul', {}, ph.lines.map((l) => h('li', {}, l))), ph.gate ? h('div', { class: 'gr-gate' }, '◆ Gate: ' + ph.gate) : null)))
    : null;
  const calc = h('div', { class: 'card gr-card', id: 'gr-calc' },
    h('div', { class: 'gr-top' }, h('div', {}, h('h2', {}, 'Market share calculator'), h('p', { class: 'mute' }, 'Move the slider: income, users and Entrepreneurs needed all follow.')), big),
    share, presets,
    h('div', { class: 'gr-grid' }, h('div', {}, title, h('p', { class: 'mute small' }, 'Green zone = goal (20–50%). The red dot = the share you picked.'), fig), h('div', {}, kpis, rows)),
    h('h3', {}, 'Change the numbers'), inputs,
    h('h3', {}, 'Every share at a glance'), h('div', { class: 'scroll' }, tbl),
    h('p', { class: 'mute small' }, 'Income does not subtract costs (servers, affiliate rewards, ads). Lock and withdraw fees only cover the network cost.'));
  const planCard = h('div', { class: 'card gr-card gr-plan', id: 'gr-plan' }, h('h2', {}, 'Growth plan: 5–10% of the diaspora exchange'), ...g.plan.map(block),
    h('h2', {}, 'Sources'), h('ul', {}, M.sources.map(([t, u]) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener' }, t)))));
  const jump = h('div', { class: 'gr-jump' },
    h('button', { type: 'button', class: 'btn alt sm', onclick: () => document.getElementById('gr-calc').scrollIntoView({ behavior: 'smooth' }) }, 'Market share calculator'),
    h('button', { type: 'button', class: 'btn alt sm', onclick: () => document.getElementById('gr-plan').scrollIntoView({ behavior: 'smooth' }) }, 'Growth plan'));
  const wrap = h('div', { class: 'ins gr' }, jump, calc, planCard);
  setTimeout(paint, 0);
  window.addEventListener('resize', () => { if (document.body.contains(fig)) chart(); });
  return wrap;
}
const nf0 = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const nf2 = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
// A small bar chart drawn with plain boxes (works on any phone).
function bars(rows, { key = 'k', val = 'n', color = '#0F6B4F', fmt = nf0, vertical = false } = {}) {
  const max = Math.max(1, ...rows.map((r) => Number(r[val]) || 0));
  if (vertical) return h('div', { class: 'vbars' }, rows.map((r) => h('div', { class: 'vb', title: r[key] + ': ' + fmt(r[val]) },
    h('i', { style: `height:${Math.max(2, (100 * (Number(r[val]) || 0)) / max)}%;background:${color}` }), h('small', {}, r[key]))));
  return h('div', { class: 'hbars' }, rows.length ? rows.map((r) => h('div', { class: 'hb' },
    h('span', { class: 'hb-k' }, r[key]), h('span', { class: 'hb-t' }, h('i', { style: `width:${(100 * (Number(r[val]) || 0)) / max}%;background:${color}` })), h('b', {}, fmt(r[val]))))
    : [h('p', { class: 'mute small' }, 'No data yet.')]);
}
function kpi(label, value, sub, tone) {
  return h('div', { class: 'kpi ' + (tone || '') }, h('span', {}, label), h('b', {}, value), sub ? h('small', {}, sub) : null);
}
function insightsBody(d) {
  const u = d.users, m = d.money, a = d.ads, f = d.funnel;
  const trend = u.prev7 ? Math.round((100 * (u.last7 - u.prev7)) / u.prev7) : null;
  const sec = (title, sub, ...kids) => h('div', { class: 'card ins-card' }, h('div', { class: 'ins-ch' }, h('h3', {}, title), sub ? h('p', { class: 'mute small' }, sub) : null), ...kids);
  const steps = [['Signed up', f.signed], ['Answered "About you"', f.about], ['ID checked', f.id_ok], ['Payment account', f.pay], ['Wallet connected', f.wallet], ['Posted or ordered', f.started], ['Finished an exchange', f.done]];
  const funnel = h('div', { class: 'funnel' }, steps.map(([l, n], i) => h('div', { class: 'fn' },
    h('div', { class: 'fn-l' }, h('span', {}, l), h('b', {}, nf0(n)), i ? h('small', {}, f.signed ? Math.round((100 * n) / f.signed) + '%' : '') : null),
    h('div', { class: 'fn-t' }, h('i', { style: `width:${f.signed ? (100 * n) / f.signed : 0}%` })))));
  const pages = h('div', { class: 'scroll' }, h('table', { class: 'ins-t' }, h('thead', {}, h('tr', {}, ['Page', 'Views', 'People', 'Avg time', 'Total time'].map((x) => h('th', {}, x)))),
    h('tbody', {}, d.pages.length ? d.pages.map((p) => h('tr', {}, h('td', {}, h('b', {}, PAGE_NAMES[p.k] || p.k)), h('td', {}, nf0(p.views)), h('td', {}, nf0(p.people)),
      h('td', {}, p.avg_s ? (p.avg_s >= 60 ? Math.floor(p.avg_s / 60) + ' min ' + (p.avg_s % 60) + ' s' : p.avg_s + ' s') : '—'), h('td', {}, p.total_min ? nf0(p.total_min) + ' min' : '—'))) : [h('tr', {}, h('td', { colspan: 5, class: 'mute' }, 'Page data starts now. Come back tomorrow.'))])));
  return h('div', { class: 'ins' },
    d.ideas.length ? h('div', { class: 'card ins-ideas' }, h('div', { class: 'ins-ch' }, h('h3', {}, icon('bolt'), ' Ideas for your next ads'), h('p', { class: 'mute small' }, 'Written from today\'s numbers.')),
      h('ul', {}, d.ideas.map((x) => h('li', {}, x)))) : null,
    h('div', { class: 'kpis' },
      kpi('Users', nf0(u.total), nf0(u.verified) + ' ID checked'),
      kpi('New today', nf0(u.d_today), nf0(u.d_week) + ' this week · ' + nf0(u.d_month) + ' this month', 'good'),
      kpi('Last 7 days', nf0(u.last7), trend == null ? 'new users' : (trend >= 0 ? '▲ ' : '▼ ') + Math.abs(trend) + '% vs week before', trend != null && trend < 0 ? 'bad' : 'good'),
      kpi('Online now', nf0(u.online), nf0(u.active_1d) + ' today · ' + nf0(u.active_7d) + ' this week'),
      kpi('Exchanges done', nf0(m.n_30d) + ' / 30 d', nf0(m.n_today) + ' today · ' + nf0(m.n_7d) + ' in 7 d'),
      kpi('Volume 30 d', nf2(m.usd_30d) + ' USDT', nf0(m.htg_30d) + ' HTG · avg ' + nf2(m.avg_usd) + ' USDT'),
      kpi('Fees earned 30 d', nf2(m.fees_30d) + ' USDT', 'all time volume ' + nf2(m.usd_all) + ' USDT', 'good'),
      kpi('Live ads', nf0(a.sell) + ' sell · ' + nf0(a.buy) + ' buy', (a.best_sell ? 'best sell ' + a.best_sell : 'no seller') + (a.best_buy ? ' · best buy ' + a.best_buy : ''), a.sell ? '' : 'bad'),
      kpi('Who they are', nf0(u.diaspora) + ' diaspora', nf0(u.entrepreneurs) + ' Entrepreneurs · ' + nf0(u.agents) + ' agents'),
      kpi('Affiliates', nf0(u.referred) + ' joined by a link', d.refTop[0] ? 'top: ' + d.refTop[0].who + ' (' + d.refTop[0].joined + ')' : '')),
    h('div', { class: 'ins-grid' },
      sec('New users, last 30 days', nf0(d.signups.reduce((x, r) => x + r.n, 0)) + ' in all', bars(d.signups.map((r) => ({ k: r.day.slice(3), n: r.n })), { vertical: true })),
      sec('People using the app each day', 'Visitors and members, last 30 days', bars(d.activity.map((r) => ({ k: r.day.slice(3), n: r.n })), { vertical: true, color: '#5FD4A0' }))),
    sec('Where people get stuck', 'From sign-up to a finished exchange. The biggest drop is where to help first.', funnel),
    h('div', { class: 'ins-grid' },
      sec('Where they live', 'Country they gave', bars(d.countries)),
      sec('Top cities', null, bars(d.cities, { color: '#00209F' }))),
    sec('Where they spend time', 'Last 30 days', pages),
    h('div', { class: 'ins-grid' },
      sec('What they look for', 'Amounts checked in the Resevwa Goud calculator, 30 days', bars(d.calcs, { color: '#D21034' })),
      sec('Busiest hours', 'Haiti time, page views over 30 days', bars(Array.from({ length: 24 }, (_, i) => ({ k: String(i), n: (d.hours.find((x) => x.h === i) || {}).n || 0 })), { vertical: true, color: '#0F6B4F' }))),
    h('div', { class: 'ins-grid' },
      sec('How they sent money before', (d.survey.yes || 0) + ' yes · ' + (d.survey.no || 0) + ' no' + (d.survey.avg_fee ? ' · they paid about $' + d.survey.avg_fee + ' per $100' : ''),
        bars(d.companies.map((c) => ({ k: c.k + (c.fee ? ' · $' + c.fee : ''), n: c.n })), { color: '#7a5cff' })),
      sec('Where visitors come from', 'First visit, 30 days', bars(d.sources))),
    h('div', { class: 'ins-grid' },
      sec('Best affiliates', null, bars(d.refTop.map((r) => ({ k: r.who + ' · ' + r.clicks + ' clicks', n: r.joined })), { color: '#0F6B4F' })),
      sec('MarketPlace filters used', null, bars(d.filters.map((r) => ({ k: ({ ALL: 'All ads', SELL: 'Sellers', BUY: 'Buyers' })[r.k] || r.k, n: r.n })), { color: '#5FD4A0' }))),
    h('p', { class: 'mute small' }, 'Updated ' + new Date(d.at).toLocaleString() + '. Page data counts from the day this dashboard went live.'));
}
const PAGE_NAMES = { home: 'Tablo (dashboard)', market: 'MarketPlace', send: 'Resevwa Goud', ads: 'Ads', orders: 'Orders', order: 'One order', profile: 'Profile', invite: 'Affiliate', deposit: 'Deposit', withdraw: 'Withdraw', receive: 'Payment accounts', welcome: 'Home page (public)', notes: 'Notifications', u: 'Public profile', ad: 'Shared ad', legal: 'Legal', safety: 'Safety', admin: 'Admin', staff: 'Staff', linked: 'Extra accounts', bw: 'Binance connect' };
function nudgeCards(d) {
  return h('div', { class: 'ins' },
    h('div', { class: 'card ins-ideas' }, h('div', { class: 'ins-ch' }, h('h3', {}, icon('bell'), ' Nudge people'),
      h('p', { class: 'mute small' }, 'Each group gets a note in the app bell. Change the words if you want. Nobody gets more than one reminder every 3 days.'))),
    ...d.groups.map((g) => {
      const msg = h('textarea', { rows: 3, maxlength: 300 }, g.msg);
      return h('div', { class: 'card ins-card ng' },
        h('div', { class: 'ng-h' }, h('div', {}, h('h3', {}, g.title), h('p', { class: 'mute small' }, g.hint)), h('b', { class: 'ng-n' }, nf0(g.n))),
        g.sample.length ? h('div', { class: 'ng-s' }, g.sample.map((x) => h('span', { class: 'pill' }, x.who + (x.country ? ' · ' + x.country : '')))) : null,
        g.n ? h('div', {}, h('label', {}, 'Message (Kreyòl)'), msg,
          h('div', { class: 'gactions' }, h('button', { type: 'button', class: 'btn good', disabled: !g.ready, onclick: act(async () => {
            const r = await api('POST', '/admin/nudge', { group: g.id, message: msg.value }); toast('Sent to ' + r.sent + ' people.'); route(); }) }, icon('bell'), ' ', h('span', {}, 'Send to ' + nf0(g.ready) + ' people')),
          g.ready < g.n ? h('small', { class: 'mute' }, (g.n - g.ready) + ' got a reminder in the last 3 days') : null)) : h('p', { class: 'mute small' }, 'Nobody in this group. 👍'));
    }));
}

// Official sanctions lists: what is loaded, when, and any download error. Matches go to Staff > Sanctions hits.
async function sanctionsCard() {
  const d = await api('GET', '/admin/sanctions').catch(() => ({ sources: [], open_hits: 0 }));
  const when = (t) => (t ? new Date(t).toLocaleString() : '—');
  return h('div', { class: 'card scroll' }, h('h2', {}, 'Sanctions lists (UN, US, UK, Canada)'),
    h('p', { class: 'mute' }, 'Downloaded every day. Every user is checked at sign-up, at the ID check and after each download. A match freezes the account until you clear it in Staff. Open matches: ' + d.open_hits + '.'),
    d.sources.length ? h('table', {}, h('thead', {}, h('tr', {}, ['List', 'Names', 'Last download', 'Problem'].map((x) => h('th', {}, x)))),
      h('tbody', {}, d.sources.map((x) => h('tr', {}, h('td', {}, x.label || x.source), h('td', {}, Number(x.names || 0).toLocaleString('en-US')), h('td', {}, when(x.ok_at)),
        h('td', { class: x.error ? 'bad' : 'mute' }, x.error ? x.error + ' (' + when(x.error_at) + ')' : 'OK')))))
      : h('p', { class: 'mute' }, 'Not downloaded yet: it starts 2 minutes after the server starts.'),
    h('div', { class: 'gactions' }, h('button', { class: 'btn alt', onclick: act(async () => { toast('Downloading the lists… this can take a minute.'); await api('POST', '/admin/sanctions/refresh'); route(); }) }, 'Download now')));
}
async function adminSettings(app) {
  const [limits, block, provs, reps] = await Promise.all([api('GET', '/admin/limits'), api('GET', '/admin/blocklist'), api('GET', '/admin/providers'), api('GET', '/admin/reports')]);
  app.append(await sanctionsCard(), providersCard(provs), reportsCard(reps), await referralsCard());
  const rows = limits.map((l) => {
    const a = h('input', { value: l.max_order_htg }), b = h('input', { value: l.max_daily_htg }), c = h('input', { value: l.max_open_orders });
    return h('tr', {}, h('td', {}, 'Tier ' + l.tier), h('td', {}, a), h('td', {}, b), h('td', {}, c),
      h('td', {}, h('button', { class: 'btn alt', onclick: act(async () => { await api('PUT', '/admin/limits/' + l.tier, { max_order_htg: a.value, max_daily_htg: b.value, max_open_orders: c.value }); toast('Saved.'); }) }, 'Save')));
  });
  const kind = h('select', {}, ['PHONE', 'WALLET', 'PAY_ACCOUNT', 'NAME'].map((k) => h('option', {}, k))); const val = h('input', { placeholder: 'Value' });
  app.append(
    h('div', { class: 'card scroll' }, h('h2', {}, 'Limits (starting guesses, tune after the pilot)'), h('table', {}, h('thead', {}, h('tr', {}, ['Tier', 'Max per order (HTG)', 'Max per day (HTG)', 'Open orders', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows))),
    usersCard(),
    h('div', { class: 'card scroll' }, h('h2', {}, 'Blocklist'), h('div', { class: 'row' }, kind, val),
      h('button', { class: 'btn', onclick: act(async () => { await api('POST', '/admin/blocklist', { kind: kind.value, value: val.value.trim(), reason: 'Admin' }); route(); }) }, 'Add'),
      h('table', {}, h('tbody', {}, block.map((x) => h('tr', {}, h('td', {}, x.kind), h('td', {}, x.value), h('td', {}, x.reason || ''))))),
      h('button', { class: 'btn alt', onclick: act(async () => { const r = await api('POST', '/admin/run-timers'); toast('Timers ran: ' + JSON.stringify(r)); }) }, 'Run timers now')));
}

route();
