import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';

const ADMIN_URL = process.env.TEST_ADMIN_URL || 'postgres://postgres:postgres@localhost:5432/postgres';
const DB = 'haiti_match_' + process.pid;
const base = new URL(ADMIN_URL);
base.pathname = '/' + DB;

process.env.DATABASE_URL = base.toString();
process.env.ESCROW_MODE = 'MOCK';
process.env.DUAL_AGENT_HTG = '1000';      // every test order needs two agents
process.env.WORKER_INTERVAL_SEC = '3600';
process.env.FEE_RATE = '0.005';
process.env.DISPUTE_WAIT_MIN = '0';   // tests open disputes right after "I paid"; one test below checks the wait
process.env.LOCK_FEE_USDT = '0';   // one test below turns the buyer lock fee on
process.env.COVER_FEE = 'off';     // the cover-fund test turns it on
process.env.API_RATE_LIMIT = '100000';
process.env.ADMIN_PHONES = '+50937000777';
process.env.ADMIN_LOGIN_CODE = '482913';
process.env.UPLOAD_DIR = fs.mkdtempSync('/tmp/p2p-uploads-');
process.env.MAX_UPLOAD_BYTES = '200000';

let server, url, pool;
const U = {}; // name -> { token, id }

async function call(method, path, body, token) {
  const r = await fetch(url + '/api' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} -> ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const tk = (n) => U[n].token;

before(async () => {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
  await admin.query(`CREATE DATABASE ${DB}`);
  await admin.end();
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query(fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));

  const { buildApp } = await import('../src/app.js');
  server = buildApp().listen(0);
  url = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  server?.close();
  const db = (await import('../src/db.js')).pool;
  await db.end();
  await pool.end();
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await admin.end();
});

async function signup(key, phone, name, role) {
  const r = await ok('POST', '/auth/signup', { accept_terms: true, phone, full_name: name });
  U[key] = { token: r.token, id: r.user.id, name };
  if (role) await pool.query('UPDATE users SET role=$2, tier=3 WHERE id=$1', [U[key].id, role]);
}
// Fake ID photo (PNG bytes) and fake video (WEBM bytes): enough for the type check.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(400, 2)]);
const upload = (kind, buf, token) => fetch(`${url}/api/kyc/file/${kind}`, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/octet-stream' }, body: buf });
async function kyc(key) {
  for (const [kind, buf] of [['FRONT', PNG], ['BACK', PNG], ['VIDEO', WEBM]]) assert.equal((await upload(kind, buf, tk(key))).status, 200);
  const k = await ok('POST', '/kyc', { id_type: 'NATIONAL_ID', name_on_id: U[key].name, id_number: '001-234-567-8' }, tk(key));
  await ok('POST', `/staff/kyc/${k.id}/decision`, { approve: true }, tk('admin'));
  await ok('PUT', '/me/about', { country: 'Haiti', city: 'Port-au-Prince', birth_date: '1990-01-15' }, tk(key));
  await ok('POST', '/me/book', { book: 'ENTREPRENEUR' }, tk(key));
  // Vann / Achte ads are for agents, and every agent is approved by hand.
  await ok('PUT', '/me/agent', { is_agent: true, agent_net: 'MONCASH', agent_code: '4012345', doc: 'data:image/png;base64,' + PNG.toString('base64') }, tk(key));
  await ok('POST', `/staff/agents/${U[key].id}/decision`, { approve: true }, tk('admin'));
}
const bal = async (key, asset = 'USDT') =>
  (await pool.query('SELECT available::text a, locked::text l FROM wallet_balances WHERE user_id=$1 AND asset=$2', [U[key].id, asset])).rows[0];
const order = async (id) => (await pool.query('SELECT * FROM orders WHERE id=$1', [id])).rows[0];
const ad = async (id) => (await pool.query('SELECT * FROM ads WHERE id=$1', [id])).rows[0];


let pmS, pmB;

test('lock-on-match: post a sell ad with no USDT; nothing is locked until a buyer orders', async () => {
  await signup('admin', '+50930000001', 'Admin Person', 'ADMIN');
  await signup('seller', '+50937000001', 'Jean Seller');
  await signup('buyer', '+50937000002', 'Marie Buyer');
  await kyc('seller'); await kyc('buyer');
  pmS = await ok('POST', '/payment-methods', { type: 'MONCASH', account_name: 'Jean Seller', account_ref: '37111111' }, tk('seller'));
  pmB = await ok('POST', '/payment-methods', { type: 'MONCASH', account_name: 'Marie Buyer', account_ref: '37222222' }, tk('buyer'));

  // a normal sell ad still needs the USDT now
  assert.equal((await call('POST', '/ads', { side: 'SELL', price_htg: '140', amount: '50', payment_method_ids: [pmS.id] }, tk('seller'))).status, 400, 'no balance, lock-now ad refused');
  const a = await ok('POST', '/ads', { side: 'SELL', lock_mode: 'MATCH', price_htg: '140', amount: '50', payment_method_ids: [pmS.id] }, tk('seller'));
  assert.equal(a.lock_mode, 'MATCH');
  assert.equal(a.reserved, '0.000000');
  const list = await ok('GET', '/ads?side=SELL', null, tk('buyer'));
  assert.equal(list[0].lock_mode, 'MATCH');
  const pub = await ok('GET', '/public/ads?side=SELL');
  assert.equal(pub[0].lock_mode, 'MATCH');
  assert.equal(pub[0].no_locks, 0);
  assert.equal((await call('POST', '/ads', { side: 'BUY', lock_mode: 'SOMETIMES', price_htg: '140', amount: '50', pay_types: ['MONCASH'] }, tk('buyer'))).status, 400);
});

test('lock-on-match: buyer orders, order waits for the seller; buyer cannot pay yet; seller deposits and locks', async () => {
  const sms = await import('../src/sms.js');
  const texts = []; sms.setSender(async (phone, text) => { texts.push({ phone, text }); });
  const a = (await ok('GET', '/ads?side=SELL', null, tk('buyer')))[0];
  const o = await ok('POST', '/orders', { ad_id: a.id, amount: '10', pay_type: 'MONCASH' }, tk('buyer'));
  assert.equal(o.state, 'ORDER_CREATED', 'waits for the seller to lock');
  const deadline = (new Date(o.state_deadline) - Date.now()) / 60000;
  assert.ok(deadline > 25 && deadline <= 30, 'seller has 30 minutes');
  assert.ok(texts.some((t) => t.phone === '+50937000001' && /The buyer gave you 30 minutes/.test(t.text)), 'seller is told by SMS / email');
  const sn = await ok('GET', '/notes', null, tk('seller'));
  assert.ok(sn.notes.some((n) => n.kind === 'MATCH_LOCK' && n.link === 'order/' + o.id));
  assert.equal((await call('POST', `/orders/${o.id}/paid`, null, tk('buyer'))).status, 409, 'buyer cannot press paid before the lock');
  assert.equal((await call('POST', `/orders/${o.id}/lock`, null, tk('buyer'))).status, 404, 'only the seller locks');

  const short = await call('POST', `/orders/${o.id}/lock`, null, tk('seller'));
  assert.equal(short.status, 400);
  assert.equal(short.body.code, 'BALANCE');
  assert.match(short.body.error, /Deposit 10\.05 more/);

  await ok('POST', '/wallet/dev-deposit', { asset: 'USDT', amount: '100' }, tk('seller'));
  const locked = await ok('POST', `/orders/${o.id}/lock`, null, tk('seller'));
  assert.equal(locked.state, 'AWAITING_PAYMENT');
  assert.deepEqual(await bal('seller'), { a: '89.950000', l: '10.050000' }, 'only this order is locked: amount + 0.5% fee');
  const bn = await ok('GET', '/notes', null, tk('buyer'));
  assert.ok(bn.notes.some((n) => n.kind === 'LOCKED'));

  await ok('POST', `/orders/${o.id}/paid`, null, tk('buyer'));
  const done = await ok('POST', `/orders/${o.id}/confirm`, null, tk('seller'));
  assert.equal(done.state, 'COMPLETED');
  assert.equal((await bal('buyer')).a, '10.000000');
  assert.equal((await ad(a.id)).remaining, '40.000000');
  assert.equal((await ad(a.id)).reserved, '0.000000');
});

test('lock-on-match: seller who already has the balance is locked at once', async () => {
  const a = (await ok('GET', '/ads?side=SELL', null, tk('buyer')))[0];
  const o = await ok('POST', '/orders', { ad_id: a.id, amount: '10', pay_type: 'MONCASH' }, tk('buyer'));
  assert.equal(o.state, 'AWAITING_PAYMENT');
  // buyer cancels before paying: the USDT goes back to the seller's free balance, the ad gets its amount back
  await ok('POST', `/orders/${o.id}/cancel`, null, tk('buyer'));
  assert.deepEqual(await bal('seller'), { a: '89.950000', l: '0.000000' });
  assert.equal((await ad(a.id)).remaining, '40.000000');
});

test('lock-on-match: seller does not lock in time: cancelled, marked, buyer can review, 3 misses pause the ads', async () => {
  const { runTimers } = await import('../src/services/orders.js');
  await pool.query('UPDATE wallet_balances SET available=0 WHERE user_id=$1', [U.seller.id]);
  const a = (await ok('GET', '/ads?side=SELL', null, tk('buyer')))[0];
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const o = await ok('POST', '/orders', { ad_id: a.id, amount: '10', pay_type: 'MONCASH' }, tk('buyer'));
    assert.equal(o.state, 'ORDER_CREATED');
    await pool.query(`UPDATE orders SET state_deadline = now() - interval '1 minute' WHERE id=$1`, [o.id]);
    const r = await runTimers();
    assert.equal(r.lockCancelled, 1);
    const x = await order(o.id);
    assert.equal(x.state, 'CANCELLED_TIMEOUT');
    assert.equal(x.no_lock_fault, true);
    ids.push(o.id);
    if (i === 0) {
      assert.equal((await ad(a.id)).remaining, '40.000000', 'the amount goes back to the ad');
      await ok('POST', `/orders/${o.id}/rate`, { stars: 1, comment: 'Did not lock' }, tk('buyer'));
      assert.equal((await call('POST', `/orders/${o.id}/rate`, { stars: 5 }, tk('seller'))).status, 409, 'the seller cannot rate this one');
    }
  }
  const p = await ok('GET', `/public/profile/${U.seller.id}`);
  assert.equal(p.no_locks, 3);
  assert.ok(p.completion_pct < 100, 'misses lower the seller completion rate');
  const b = await ok('GET', `/public/profile/${U.buyer.id}`);
  assert.equal(b.completion_pct, 50, 'the buyer is not blamed for the 3 misses (1 done, 1 own cancel)');
  assert.equal((await ad(a.id)).status, 'PAUSED', 'after 3 misses the lock-on-match ads pause');
  const again = await call('POST', '/ads', { side: 'SELL', lock_mode: 'MATCH', price_htg: '140', amount: '50', payment_method_ids: [pmS.id] }, tk('seller'));
  assert.equal(again.status, 403);
  assert.equal(again.body.code, 'MATCH_BANNED');
  const bn = await ok('GET', '/notes', null, tk('buyer'));
  assert.ok(bn.notes.some((n) => n.kind === 'NO_LOCK'));
  // lock-now ads still work
  await ok('POST', '/wallet/dev-deposit', { asset: 'USDT', amount: '100' }, tk('seller'));
  await ok('POST', '/ads', { side: 'SELL', price_htg: '141', amount: '20', payment_method_ids: [pmS.id] }, tk('seller'));
});

test('new ads: the bell counts them, emails go out once per cooldown with a stop link that works', async () => {
  const sms = await import('../src/sms.js');
  const mails = []; sms.setMailer(async (to, subject, text) => { mails.push({ to, subject, text }); });
  const { sendAdAlerts } = await import('../src/services/notes.js');
  await signup('watcher', '+50937000009', 'Rose Watcher');
  await pool.query(`UPDATE users SET email='rose@example.com' WHERE id=$1`, [U.watcher.id]);
  await pool.query(`UPDATE users SET email='marie@example.com' WHERE id=$1`, [U.buyer.id]);
  await pool.query(`UPDATE users SET email='jean@example.com' WHERE id=$1`, [U.seller.id]);

  await ok('POST', '/ads', { side: 'SELL', price_htg: '142', amount: '20', payment_method_ids: [pmS.id] }, tk('seller'));
  const c1 = await ok('GET', '/notes/count', null, tk('watcher'));
  assert.ok(c1.unread >= 1, 'new ads show on the bell');
  await ok('POST', '/notes/seen', null, tk('watcher'));
  assert.equal((await ok('GET', '/notes/count', null, tk('watcher'))).unread, 0);

  const r = await sendAdAlerts();
  assert.ok(r.alerts >= 2);
  const rose = mails.find((m) => m.to === 'rose@example.com');
  assert.ok(rose, 'everyone with an email gets new ads');
  assert.match(rose.text, /142\.00 HTG/);
  assert.ok(mails.some((m) => m.to === 'marie@example.com'));
  assert.ok(!mails.some((m) => m.to === 'jean@example.com' && /Jean S\.: Vann/.test(m.text)), 'nobody gets their own ad');
  assert.equal((await sendAdAlerts()).alerts, 0, 'not again inside the cooldown');

  // a new ad from someone else wakes the bell
  await ok('POST', '/ads', { side: 'BUY', price_htg: '139', amount: '30', pay_types: ['MONCASH', 'NATCASH'] }, tk('buyer'));
  assert.equal((await ok('GET', '/notes/count', null, tk('watcher'))).unread, 1);

  // one click on the email link stops the emails
  const key = /alerts\/off\?k=([0-9a-f]{32})/.exec(rose.text)[1];
  const page = await fetch(url + '/api/alerts/off?k=' + key);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /You will not get new-ad emails/);
  await pool.query(`UPDATE users SET alerts_sent_at = now() - interval '2 hours'`);
  mails.length = 0;
  await sendAdAlerts();
  assert.ok(!mails.some((m) => m.to === 'rose@example.com'), 'stopped');
  assert.ok(mails.some((m) => m.to === 'jean@example.com' && /139\.00 HTG/.test(m.text)));
  // switch back on in the app
  await ok('PUT', '/me/alerts', { on: true }, tk('watcher'));
  assert.equal((await ok('GET', '/me', null, tk('watcher'))).user.ad_alerts, true);
  assert.equal((await fetch(url + '/api/alerts/off?k=nothex')).status, 200);
});

test('lock-on-match: buyer can stop waiting before the lock (no penalty for the seller); a paused ad cannot resume during a ban', async () => {
  // The banned seller cannot switch the paused lock-on-match ad back on.
  const paused = (await ok('GET', '/my/ads', null, tk('seller'))).find((x) => x.lock_mode === 'MATCH');
  const r = await call('POST', `/ads/${paused.id}/status`, { status: 'ACTIVE' }, tk('seller'));
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'MATCH_BANNED');

  // The watcher posts a lock-on-match ad with no USDT. Marie orders, then cancels before it is locked.
  await kyc('watcher');
  const pmW = await ok('POST', '/payment-methods', { type: 'MONCASH', account_name: 'Rose Watcher', account_ref: '37999999' }, tk('watcher'));
  const a = await ok('POST', '/ads', { side: 'SELL', lock_mode: 'MATCH', price_htg: '141', amount: '40', payment_method_ids: [pmW.id] }, tk('watcher'));
  const o = await ok('POST', '/orders', { ad_id: a.id, amount: '10', pay_type: 'MONCASH' }, tk('buyer'));
  assert.equal(o.state, 'ORDER_CREATED');
  const v = await ok('GET', `/orders/${o.id}`, null, tk('buyer'));
  assert.equal(v.lock_mode, 'MATCH');
  assert.equal(v.lock_need, '10.05');
  const list = await ok('GET', '/orders', null, tk('watcher'));
  assert.equal(list.find((x) => x.id === o.id).lock_mode, 'MATCH');

  const c = await ok('POST', `/orders/${o.id}/cancel`, null, tk('buyer'));
  assert.equal(c.state, 'CANCELLED_TIMEOUT');
  assert.equal(c.no_lock_fault, false, 'not the seller\'s fault');
  assert.equal((await ad(a.id)).remaining, '40.000000');
  const wn = await ok('GET', '/notes', null, tk('watcher'));
  assert.ok(wn.notes.some((n) => n.kind === 'BUYER_LEFT'));
  assert.equal((await ok('GET', `/public/profile/${U.watcher.id}`)).no_locks, 0);
  // already cancelled: cannot cancel again
  assert.equal((await call('POST', `/orders/${o.id}/cancel`, null, tk('buyer'))).status, 409);
});

test('share links: /a/<id> shows a preview card for social apps, opens the ad, and counts real visits', async () => {
  const a = await ok('POST', '/ads', { side: 'SELL', lock_mode: 'MATCH', price_htg: '140', amount: '25', payment_method_ids: [pmB.id] }, tk('buyer'));
  const pub = await ok('GET', '/public/ad/' + a.id);
  assert.equal(pub.id, a.id);
  assert.equal(pub.open, true);
  assert.equal(pub.owner_name, 'Marie B.', 'short name, like the market');
  assert.equal(pub.posters, undefined);
  assert.equal(pub.lock_mode, 'MATCH');
  assert.equal((await call('GET', '/public/ad/00000000-0000-0000-0000-000000000000')).status, 404);
  assert.equal((await ok('GET', '/config')).site_url, 'https://ayitip2p.com');

  // A link-preview robot reads the tags. It is not counted as a visit.
  const bot = await fetch(url + '/a/' + a.id, { headers: { 'user-agent': 'facebookexternalhit/1.1' } });
  assert.equal(bot.status, 200);
  const html = await bot.text();
  assert.match(html, /<meta property="og:title" content="Marie B\. gen 25 USDT pou vann @ 140\.00 HTG · Ayiti P2P">/);
  assert.match(html, /og:image" content="https:\/\/ayitip2p\.com\/img\/share\.jpg"/);
  assert.match(html, /og:url" content="https:\/\/ayitip2p\.com\/a\//);
  assert.match(html, /kadnase USDT a lè w kòmande/);
  assert.match(html, new RegExp(`http-equiv="refresh" content="0;url=/#ad/${a.id}"`));
  assert.equal((await ad(a.id)).link_views, 0);
  // A person opens it: counted.
  await fetch(url + '/a/' + a.id, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone)' } });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await ad(a.id)).link_views, 1);
  assert.equal((await ok('GET', '/my/ads', null, tk('buyer'))).find((x) => x.id === a.id).link_views, 1);

  // Names in the page are made safe.
  await pool.query(`UPDATE users SET display_name='<b>"Bad"</b>' WHERE id=$1`, [U.buyer.id]);
  const safe = await (await fetch(url + '/a/' + a.id, { headers: { 'user-agent': 'Twitterbot' } })).text();
  assert.ok(!safe.includes('<b>"Bad"'));
  assert.match(safe, /&lt;b&gt;&quot;Bad&quot;&lt;\/b&gt;/);
  await pool.query(`UPDATE users SET display_name=NULL WHERE id=$1`, [U.buyer.id]);

  // Closed ad or unknown id: the link still works and goes to the home page.
  await ok('POST', `/ads/${a.id}/status`, { status: 'CLOSED' }, tk('buyer'));
  const gone = await (await fetch(url + '/a/' + a.id, { headers: { 'user-agent': 'WhatsApp/2.23' } })).text();
  assert.match(gone, /Anons sa a pa la ankò/);
  assert.equal((await ok('GET', '/public/ad/' + a.id)).open, false);
  const junk = await fetch(url + '/a/not-an-id');
  assert.equal(junk.status, 200);
  assert.match(await junk.text(), /url=\/#welcome/);
});

test('new-ad emails link each ad to its share page', async () => {
  const sms = await import('../src/sms.js');
  const mails = []; sms.setMailer(async (to, subject, text) => { mails.push({ to, text }); });
  const { sendAdAlerts } = await import('../src/services/notes.js');
  await pool.query(`UPDATE users SET alerts_sent_at = now() - interval '2 hours'`);
  const a = await ok('POST', '/ads', { side: 'BUY', price_htg: '140', amount: '15', pay_types: ['NATCASH'] }, tk('watcher'));
  await sendAdAlerts();
  const m = mails.find((x) => x.to === 'jean@example.com');
  assert.ok(m);
  assert.ok(m.text.includes('https://ayitip2p.com/a/' + a.id));
});

test('wallet already in another account: clear reason, and a proven owner can move it', async () => {
  const users = await import('../src/services/users.js');
  const { tx } = await import('../src/db.js');
  const W1 = '0x' + 'a1'.repeat(20), W2 = '0x' + 'b2'.repeat(20), FEE = '0x' + 'fe'.repeat(20);
  const me = { id: U.seller.id };
  // Test mode (nothing proven): never moves, says which account by the last 4 digits of its phone.
  await pool.query('UPDATE users SET wallet_addr=$2 WHERE id=$1', [U.watcher.id, W1]);
  const r = await call('PUT', '/me/wallet-address', { wallet_addr: W1 }, tk('seller'));
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'WALLET_TAKEN');
  assert.match(r.body.error, /account with phone •••• \d{4}\./);
  // Proven by signature (real chain): moved when the other account has nothing running on it.
  await tx((c) => users.claimWallet(c, me, W1, true));
  assert.equal((await pool.query('SELECT wallet_addr FROM users WHERE id=$1', [U.watcher.id])).rows[0].wallet_addr, null);
  assert.ok((await ok('GET', '/notes', null, tk('watcher'))).notes.some((n) => n.kind === 'WALLET_MOVED'));
  // ...but not while that account still has USDT in it.
  await pool.query('UPDATE users SET wallet_addr=$2 WHERE id=$1', [U.buyer.id, W2]);
  const busy = await tx((c) => users.claimWallet(c, me, W2, true)).catch((e) => e);
  assert.equal(busy.code, 'WALLET_TAKEN');
  assert.match(busy.message, /still has USDT, an open order or a locked ad/);
  // The platform fee wallet can never become a trading wallet.
  await pool.query(`UPDATE users SET wallet_addr=$1 WHERE id='00000000-0000-0000-0000-000000000001'`, [FEE]);
  const fee = await tx((c) => users.claimWallet(c, me, FEE, true)).catch((e) => e);
  assert.equal(fee.code, 'FEE_WALLET');
  assert.equal((await call('PUT', '/me/wallet-address', { wallet_addr: FEE }, tk('seller'))).body.code, 'FEE_WALLET');
});

test('edit an ad: price, amount, limits, payment ways; not while someone is in an order; locked amount stays', async () => {
  const a = await ok('POST', '/ads', { side: 'SELL', lock_mode: 'MATCH', price_htg: '140', amount: '30', payment_method_ids: [pmB.id] }, tk('buyer'));
  const e = await ok('PUT', '/ads/' + a.id, { price_htg: '145', amount: '40', min_order_htg: '1000', max_order_htg: '', payment_method_ids: [pmB.id] }, tk('buyer'));
  assert.equal(e.price_htg, '145.00');
  assert.equal(e.remaining, '40.000000');
  assert.equal(e.total_amount, '40.000000');
  assert.equal(e.min_order_htg, '1000.00');
  assert.ok(e.pay_names.length >= 1);
  assert.equal((await call('PUT', '/ads/' + a.id, { price_htg: '150' }, tk('watcher'))).status, 404, 'only the owner');
  // Someone orders: the ad cannot change until the order is finished.
  await pool.query(`UPDATE orders SET created_at = created_at - interval '30 days', updated_at = updated_at - interval '30 days' WHERE buyer_id=$1 OR seller_id=$1`, [U.seller.id]);
  const o = await ok('POST', '/orders', { ad_id: a.id, amount: '10', pay_type: e.pay_types[0] }, tk('seller'));
  const busy = await call('PUT', '/ads/' + a.id, { price_htg: '145', amount: '60' }, tk('buyer'));
  assert.equal(busy.status, 409); assert.equal(busy.body.code, 'AD_BUSY');
  assert.equal((await ok('PUT', '/ads/' + a.id, { price_htg: '145' }, tk('buyer'))).price_htg, '145.00', 'price can change while an order is open');
  assert.equal(Number((await pool.query('SELECT price_htg FROM orders WHERE id=$1', [o.id])).rows[0].price_htg), 145, 'the open order keeps its own price');
  await ok('POST', `/orders/${o.id}/cancel`, null, tk('seller'));
  await ok('PUT', '/ads/' + a.id, { price_htg: '145' }, tk('buyer'));
  assert.equal((await ad(a.id)).remaining, '40.000000', 'cancel gave the amount back');
  // A buy ad: change how you pay.
  const bAd = await ok('POST', '/ads', { side: 'BUY', price_htg: '140', amount: '20', pay_types: ['MONCASH'] }, tk('watcher'));
  assert.deepEqual((await ok('PUT', '/ads/' + bAd.id, { pay_types: ['NATCASH', 'BANK'] }, tk('watcher'))).pay_types, ['NATCASH', 'BANK']);
  // A "lock now" sell ad: its amount is locked; the price can change.
  await ok('POST', '/wallet/dev-deposit', { asset: 'USDT', amount: '50' }, tk('buyer'));
  const n = await ok('POST', '/ads', { side: 'SELL', price_htg: '141', amount: '20', payment_method_ids: [pmB.id] }, tk('buyer'));
  const lk = await call('PUT', '/ads/' + n.id, { amount: '25' }, tk('buyer'));
  assert.equal(lk.status, 400); assert.equal(lk.body.code, 'LOCKED_AMOUNT');
  assert.equal((await ok('PUT', '/ads/' + n.id, { price_htg: '142' }, tk('buyer'))).price_htg, '142.00');
});

test('split switch: an ad sold "all at once" refuses a part, accepts the whole; the switch can be edited', async () => {
  const a = await ok('POST', '/ads', { side: 'SELL', lock_mode: 'MATCH', price_htg: '140', amount: '30', allow_split: false, payment_method_ids: [pmB.id] }, tk('buyer'));
  assert.equal(a.allow_split, false);
  assert.equal((await ad(a.id)).allow_split, false);
  const part = await call('POST', '/orders', { ad_id: a.id, amount: '10', pay_type: 'MONCASH' }, tk('seller'));
  assert.equal(part.status, 400); assert.equal(part.body.code, 'NO_SPLIT');
  const all = await ok('POST', '/orders', { ad_id: a.id, amount: '30', pay_type: 'MONCASH' }, tk('seller'));
  assert.equal(all.amount, '30.000000');
  await ok('POST', `/orders/${all.id}/cancel`, null, tk('seller'));
  // Turn splitting on: a part is allowed again.
  assert.equal((await ok('PUT', '/ads/' + a.id, { allow_split: true }, tk('buyer'))).allow_split, true);
  const part2 = await ok('POST', '/orders', { ad_id: a.id, amount: '10', pay_type: 'MONCASH' }, tk('seller'));
  await ok('POST', `/orders/${part2.id}/cancel`, null, tk('seller'));
  // Default is split allowed.
  assert.equal((await ok('POST', '/ads', { side: 'BUY', price_htg: '140', amount: '20', pay_types: ['MONCASH'] }, tk('watcher'))).allow_split, true);
});

test('buy USDT with a card (Transak): server-only calls, token kept, link for the person wallet', async () => {
  const { config } = await import('../src/config.js');
  const onramp = await import('../src/services/onramp.js');
  const calls = [];
  onramp.setFetch(async (u, o) => {
    calls.push({ u: String(u), h: o.headers, b: JSON.parse(o.body) });
    if (String(u).includes('refresh-token')) return { ok: true, status: 200, json: async () => ({ data: { accessToken: 'TOK', expiresAt: Math.floor(Date.now() / 1000) + 7 * 86400 } }) };
    return { ok: true, status: 200, json: async () => ({ data: { widgetUrl: 'https://global-stg.transak.com/?sessionId=abc' } }) };
  });
  assert.equal((await call('POST', '/onramp/transak', { amount: '100' }, tk('seller'))).body.code, 'ONRAMP_OFF');
  config.transakSecret = 'SECRET';
  const W = '0x' + 'c3'.repeat(20);
  await pool.query('UPDATE users SET wallet_addr=$2 WHERE id=$1', [U.seller.id, W]);
  const r = await ok('POST', '/onramp/transak', { amount: '100', fiat: 'EUR' }, tk('seller'));
  assert.equal(r.url, 'https://global-stg.transak.com/?sessionId=abc');
  assert.equal(r.test, true);
  await ok('POST', '/onramp/transak', { amount: '50' }, tk('seller'));
  assert.equal(calls.filter((c) => c.u.includes('refresh-token')).length, 1, 'the 7-day token is kept, not asked every time');
  assert.equal(calls[0].h['api-secret'], 'SECRET');
  const s = calls[1];
  assert.match(s.u, /api-gateway-stg\.transak\.com\/api\/v2\/auth\/session/);
  assert.equal(s.h['access-token'], 'TOK');
  assert.equal(s.h['x-api-key'], '3ae78fa2-bfff-4ea6-a763-8ef500ef4d62');
  assert.ok(s.h['x-user-ip']);
  assert.equal(s.b.widgetParams.walletAddress, W);
  assert.equal(s.b.widgetParams.network, 'arbitrum');
  assert.equal(s.b.widgetParams.cryptoCurrencyCode, 'USDT');
  assert.equal(s.b.widgetParams.fiatCurrency, 'EUR');
  assert.equal(s.b.widgetParams.defaultFiatAmount, 100);
  assert.equal(s.b.widgetParams.referrerDomain, 'ayitip2p.com');
  // No wallet: a clear answer.
  assert.equal((await call('POST', '/onramp/transak', {}, tk('watcher'))).body.code, 'WALLET');
  config.transakSecret = '';
});

test('owner as seller pays no platform fee when OWNER_NO_FEE=on; everyone else still pays 0.5%', async () => {
  const { config } = await import('../src/config.js'); config.ownerNoFee = true;
  await signup('owner', '+50937000555', 'Owner Seller');
  await kyc('owner');
  await pool.query("UPDATE users SET role='ADMIN', tier=3 WHERE id=$1", [U.owner.id]);
  // each buyer may have only one open order, so each order below uses its own buyer
  for (const [k, ph, nm] of [['fb1', '+50937000561', 'Buyer One'], ['fb2', '+50937000562', 'Buyer Two'], ['fb3', '+50937000563', 'Buyer Three']]) { await signup(k, ph, nm); await kyc(k); }
  const fee = async (id) => Number((await pool.query('SELECT fee_amount::text f FROM orders WHERE id=$1', [id])).rows[0].f);
  const pm = await ok('POST', '/payment-methods', { type: 'MONCASH', account_name: 'Owner Seller', account_ref: '37555555' }, tk('owner'));
  const ad = await ok('POST', '/ads', { side: 'SELL', lock_mode: 'MATCH', price_htg: '140', amount: '50', payment_method_ids: [pm.id] }, tk('owner'));
  assert.equal(Number(ad.fee_rate), 0, 'owner ad has no fee rate');
  const o = await ok('POST', '/orders', { ad_id: ad.id, amount: '20', pay_type: 'MONCASH' }, tk('fb1'));
  assert.equal(await fee(o.id), 0, 'owner pays no seller fee');
  // an old ad of the owner (made when the fee was 0.5%) is also free for him
  await pool.query('UPDATE ads SET fee_rate=0.005 WHERE id=$1', [ad.id]);
  const o2 = await ok('POST', '/orders', { ad_id: ad.id, amount: '10', pay_type: 'MONCASH' }, tk('fb2'));
  assert.equal(await fee(o2.id), 0, 'old owner ad is free for him too');
  // a normal seller still pays 0.5%: 10 USDT -> 0.05
  const sellerAd = (await pool.query("SELECT id FROM ads WHERE user_id=$1 AND status='ACTIVE' AND side='SELL' LIMIT 1", [U.seller.id])).rows[0];
  assert.ok(sellerAd, 'the normal seller has an ad');
  const o3 = await ok('POST', '/orders', { ad_id: sellerAd.id, amount: '10', pay_type: 'MONCASH' }, tk('fb3'));
  assert.equal(await fee(o3.id), 0.05, 'normal seller still pays 0.5%');
  config.ownerNoFee = false;
  // switch off (the default): the owner pays the fee like everyone
  const o4 = await ok('POST', '/ads', { side: 'SELL', lock_mode: 'MATCH', price_htg: '140', amount: '50', payment_method_ids: [pm.id] }, tk('owner'));
  assert.equal(Number(o4.fee_rate), 0.005, 'owner ad has the normal fee when the switch is off');
});
