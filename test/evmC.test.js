// Integration test for Option C: the real app against P2PEscrowC on a local test chain (ganache).
// The seller signs the lock, the buyer signs "I paid", the order releases by itself after the window, disputes stop that.
// Needs: cd contracts && npm install && npm run build   (the test skips itself if that is missing)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import pg from 'pg';
import { ethers } from 'ethers';

const require = createRequire(import.meta.url);
const built = new URL('../contracts/build/contracts.json', import.meta.url);
let ganache;
try { ganache = require('../contracts/node_modules/ganache'); } catch { /* skipped below */ }
const SKIP = !ganache || !fs.existsSync(built) ? 'contracts not built (cd contracts && npm install && npm run build)' : false;

const ADMIN_URL = process.env.TEST_ADMIN_URL || 'postgres://postgres:postgres@localhost:5432/postgres';
const DB = 'haiti_evmc_' + process.pid;
const base = new URL(ADMIN_URL); base.pathname = '/' + DB;
const KEYS = Object.fromEntries(['owner', 'operator', 'arbiter', 'fee', 'seller', 'buyer', 'stranger', 'seller2', 'buyer2'].map((n) => [n, ethers.Wallet.createRandom().privateKey]));

let srv, provider, pool, server, url, esc, usdt, C, W, evm, config;
const U = {};
const id = (k) => U[k].id;
const addr = (k) => new ethers.Wallet(KEYS[k]).address;

async function call(method, path, body, token) {
  const r = await fetch(url + '/api' + path, { method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} -> ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const tk = (n) => U[n].token;
const DEC = Number(process.env.EVM_TEST_DEC || 6); // EVM_TEST_DEC=18 runs everything as on BNB Chain
const units = (n) => ethers.parseUnits(String(n), DEC);
const dbBal = async (k) => (await pool.query(`SELECT available::text a, locked::text l FROM wallet_balances WHERE user_id=$1 AND asset='USDT'`, [id(k)])).rows[0] || { a: '0.000000', l: '0.000000' };
const fmt = (n) => Number(ethers.formatUnits(n, DEC)).toFixed(6);
const chainAvail = async (k) => fmt(await esc.available(await usdt.getAddress(), addr(k)));
const chainResv = async (k) => fmt(await esc.reserved(await usdt.getAddress(), addr(k)));
const reverts = (p, text) => assert.rejects(p, (e) => String(e.message + (e.reason || '') + (e.info?.error?.message || '')).includes(text), text);
const reconcile = async () => (await ok('GET', '/admin/reconcile', null, tk('admin')))[0];
const tick = () => ok('POST', '/admin/run-timers', {}, tk('admin'));
const sync = () => evm.scanChain();

async function deposit(who, amt) {
  const t = usdt.connect(W[who]), e = esc.connect(W[who]);
  await (await t.mint(addr(who), units(amt))).wait();
  await (await t.approve(await esc.getAddress(), units(amt))).wait();
  await (await e.deposit(await usdt.getAddress(), units(amt))).wait();
  await sync();
}
async function signup(key, phone, name, role) {
  const r = await ok('POST', '/auth/signup', { accept_terms: true, phone, full_name: name });
  U[key] = { token: r.token, id: r.user.id, name };
  if (role) await pool.query('UPDATE users SET role=$2, tier=3 WHERE id=$1', [id(key), role]);
}
async function linkWallet(key, signer = key, walletOf = key) {
  const { message } = await ok('GET', '/me/wallet-link-message', null, tk(key));
  const sig = await new ethers.Wallet(KEYS[signer]).signMessage(message);
  return call('PUT', '/me/wallet-address', { wallet_addr: addr(walletOf), signature: sig }, tk(key));
}
async function kyc(key) {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
  const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(400, 2)]);
  for (const [kind, buf] of [['FRONT', PNG], ['VIDEO', WEBM]])
    await fetch(`${url}/api/kyc/file/${kind}`, { method: 'POST', headers: { authorization: 'Bearer ' + tk(key), 'content-type': 'application/octet-stream' }, body: buf });
  const k = await ok('POST', '/kyc', { id_type: 'PASSPORT', name_on_id: U[key].name, id_number: 'HT' + key.length + '0001' }, tk(key));
  await ok('POST', `/staff/kyc/${k.id}/decision`, { approve: true }, tk('admin'));
  await ok('PUT', '/me/about', { country: 'Haiti', city: 'Port-au-Prince', birth_date: '1990-01-15' }, tk(key));
  await ok('POST', '/me/book', { book: 'ENTREPRENEUR' }, tk(key));
  // Vann / Achte ads are for agents, and every agent is approved by hand.
  await ok('PUT', '/me/agent', { is_agent: true, agent_net: 'MONCASH', agent_code: '4012345', doc: 'data:image/png;base64,' + PNG.toString('base64') }, tk(key));
  await ok('POST', `/staff/agents/${U[key].id}/decision`, { approve: true }, tk('admin'));
}
async function sellerSig(orderId, who = 'seller') {
  const td = await ok('GET', `/orders/${orderId}/release-typed-data`, null, tk('seller'));
  const sig = await new ethers.Wallet(KEYS[who]).signTypedData(td.domain, td.types, td.value);
  return { sig, deadline: td.deadline };
}
const state = async (oid) => (await pool.query('SELECT state FROM orders WHERE id=$1', [oid])).rows[0].state;

before(async () => {
  if (SKIP) return;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect(); await admin.query(`DROP DATABASE IF EXISTS ${DB}`); await admin.query(`CREATE DATABASE ${DB}`); await admin.end();
  pool = new pg.Pool({ connectionString: base.toString() });
  await pool.query(fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));

  // ganache.server() needs a native web-socket module that has no build for new Node versions.
  // So run ganache in-process and put a tiny HTTP JSON-RPC bridge in front of it.
  const chain = ganache.provider({ logging: { quiet: true }, chain: { chainId: 1337 },
    wallet: { accounts: Object.values(KEYS).map((k) => ({ secretKey: k, balance: '0x' + (10n ** 21n).toString(16) })) } });
  const http = await import('node:http');
  const one = async (m) => { try { return { jsonrpc: '2.0', id: m.id, result: await chain.request({ method: m.method, params: m.params || [] }) }; }
    catch (e) { return { jsonrpc: '2.0', id: m.id, error: { code: e.code || -32000, message: e.message, data: e.data } }; } };
  srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', async () => {
    const m = JSON.parse(b); const out = Array.isArray(m) ? await Promise.all(m.map(one)) : await one(m);
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out)); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  srv.chain = chain;
  provider = new ethers.JsonRpcProvider(`http://127.0.0.1:${srv.address().port}`, 1337, { staticNetwork: true, pollingInterval: 50, cacheTimeout: -1, batchMaxCount: 1 });
  W = Object.fromEntries(Object.entries(KEYS).map(([n, k]) => [n, new ethers.Wallet(k, provider)]));
  C = JSON.parse(fs.readFileSync(built, 'utf8'));
  const dep = async (name, signer, ...a) => { const c = await new ethers.ContractFactory(C[name].abi, C[name].bytecode, signer).deploy(...a); await c.waitForDeployment(); return c; };
  esc = await dep('P2PEscrowC', W.owner, addr('operator'), addr('arbiter'), addr('fee'), 12n * 3600n);
  usdt = await dep('MockNoReturnToken', W.owner);  // USDT style: transfer returns nothing
  if (DEC !== 6) await (await usdt.setDecimals(DEC)).wait();

  Object.assign(process.env, {
    DATABASE_URL: base.toString(), ESCROW_MODE: 'EVM', WORKER_INTERVAL_SEC: '3600', FEE_RATE: '0.005',
    DUAL_AGENT_HTG: '100000000', LOCK_FEE_USDT: '0', COVER_FEE: 'off', DISPUTE_WAIT_MIN: '0', EVM_RPC_URL: `http://127.0.0.1:${srv.address().port}`, EVM_CHAIN_ID: '1337',
    EVM_ESCROW_ADDRESS: await esc.getAddress(), EVM_CONFIRMATIONS: '0', OPERATOR_PRIVATE_KEY: KEYS.operator,
    TOKEN_USDT: await usdt.getAddress(), UPLOAD_DIR: fs.mkdtempSync('/tmp/p2p-evmc-up-'), OPTION_C: 'auto',
  });
  ({ config } = await import('../src/config.js'));
  evm = await import('../src/escrow-evm.js');
  await evm.initEvm();
  const { buildApp } = await import('../src/app.js');
  server = buildApp().listen(0);
  url = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (SKIP) return;
  server?.close(); evm?.resetEvm();
  await (await import('../src/db.js')).pool.end(); await pool.end();
  provider.destroy(); await new Promise((r) => srv.close(r)); await srv.chain.disconnect();
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect(); await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`); await admin.end();
});


const sign = async (oid, kind, who, token) => {
  const td = await ok('GET', `/orders/${oid}/typed-data/${kind}`, null, tk(token || who));
  return { sig: await new ethers.Wallet(KEYS[who]).signTypedData(td.domain, td.types, td.value), deadline: td.deadline, pay_by: td.pay_by };
};
const later = async (sec) => { await srv.chain.request({ method: 'evm_increaseTime', params: [sec] }); await srv.chain.request({ method: 'evm_mine', params: [] }); };
let adId;

test('option C setup: the app sees the Option C contract', { skip: SKIP }, async () => {
  const conf = await (await fetch(url + '/api/config')).json();
  assert.equal(conf.option_c, true); assert.equal(conf.release_window_hours, 12);
  await signup('admin', '+50930000101', 'Admin Person', 'ADMIN');
  await signup('seller', '+50937000101', 'Jean Seller');
  await signup('buyer', '+50937000102', 'Marie Buyer');
  await kyc('seller'); await kyc('buyer');
  await pool.query(`UPDATE users SET tier=3 WHERE id = ANY($1)`, [[id('seller'), id('buyer')]]);
  const pm = await ok('POST', '/payment-methods', { type: 'MONCASH', account_name: 'Jean Seller', account_ref: '37111101' }, tk('seller'));
  await ok('POST', '/payment-methods', { type: 'MONCASH', account_name: 'Marie Buyer', account_ref: '37222202' }, tk('buyer'));
  assert.equal((await linkWallet('seller')).status, 200);
  assert.equal((await linkWallet('buyer')).status, 200);
  await deposit('seller', 100);
  adId = (await ok('POST', '/ads', { side: 'SELL', pay_type: 'MONCASH', price_htg: '140', amount: '50', min_order_htg: '100', max_order_htg: '10000', payment_method_id: pm.id }, tk('seller'))).id;
  assert.equal(await chainResv('seller'), '50.250000');
});

test('option C: nothing locks without the seller; the buyer signs "I paid"; no dispute = released by itself', { skip: SKIP }, async () => {
  const o = await ok('POST', '/orders', { ad_id: adId, amount: '10' }, tk('buyer'));
  assert.equal(o.state, 'ORDER_CREATED', 'waits for the seller');
  assert.equal((await esc.orders(ethers.id(o.id))).status, 0n);
  assert.equal((await call('POST', `/orders/${o.id}/paid`, null, tk('buyer'))).status, 409, 'cannot pay before the lock');
  assert.equal((await call('POST', `/orders/${o.id}/lock`, {}, tk('seller'))).status, 400, 'no signature');
  // a signature from another wallet is refused
  const td = await ok('GET', `/orders/${o.id}/typed-data/lock`, null, tk('seller'));
  const wrong = await new ethers.Wallet(KEYS.stranger).signTypedData(td.domain, td.types, td.value);
  assert.equal((await call('POST', `/orders/${o.id}/lock`, { sig: wrong, deadline: td.deadline }, tk('seller'))).status, 400);
  await ok('POST', `/orders/${o.id}/lock`, await sign(o.id, 'lock', 'seller'), tk('seller'));
  assert.equal(await state(o.id), 'AWAITING_PAYMENT');
  const lk = await esc.orders(ethers.id(o.id));
  assert.equal(lk.status, 1n); assert.equal(lk.seller, addr('seller')); assert.equal(lk.buyer, addr('buyer'));
  // "I paid" needs the buyer's own signature
  assert.equal((await call('POST', `/orders/${o.id}/paid`, {}, tk('buyer'))).status, 400);
  await ok('POST', `/orders/${o.id}/paid`, await sign(o.id, 'claim', 'buyer'), tk('buyer'));
  const row = (await pool.query('SELECT state, claimed_chain, auto_release_at FROM orders WHERE id=$1', [o.id])).rows[0];
  assert.equal(row.state, 'PAID_CLAIMED'); assert.equal(row.claimed_chain, true);
  assert.ok(new Date(row.auto_release_at) > new Date(Date.now() + 11.9 * 3600e3));
  assert.ok((await esc.orders(ethers.id(o.id))).claimedAt > 0n);
  // the seller says nothing: after the window the app finishes it for the buyer
  await tick();
  assert.equal(await state(o.id), 'PAID_CLAIMED', 'not before the release time');
  await later(12 * 3600 + 30);
  await pool.query(`UPDATE orders SET auto_release_at = now() - interval '1 minute' WHERE id=$1`, [o.id]);
  await tick();
  assert.equal(await state(o.id), 'COMPLETED');
  assert.equal((await esc.orders(ethers.id(o.id))).status, 2n);
  assert.equal((await dbBal('buyer')).a, '10.000000');
  assert.equal(await chainAvail('buyer'), '10.000000');
  assert.equal((await reconcile()).ok, true);
});

test('option C: a seller dispute before the release time stops the automatic release', { skip: SKIP }, async () => {
  const o = await ok('POST', '/orders', { ad_id: adId, amount: '10' }, tk('buyer'));
  await ok('POST', `/orders/${o.id}/lock`, await sign(o.id, 'lock', 'seller'), tk('seller'));
  await ok('POST', `/orders/${o.id}/paid`, await sign(o.id, 'claim', 'buyer'), tk('buyer'));
  assert.equal((await call('POST', `/orders/${o.id}/dispute`, { reason: 'The money never arrived in my MonCash.' }, tk('seller'))).status, 400, 'needs the seller signature');
  await ok('POST', `/orders/${o.id}/dispute`, { reason: 'The money never arrived in my MonCash.', ...(await sign(o.id, 'dispute', 'seller')) }, tk('seller'));
  assert.equal(await state(o.id), 'DISPUTED');
  assert.equal((await esc.orders(ethers.id(o.id))).disputed, true);
  await later(12 * 3600 + 30);
  await tick();
  assert.equal(await state(o.id), 'DISPUTED', 'still waiting for the dispute firm');
  await reverts(esc.connect(W.stranger).finish(ethers.id(o.id)), 'not finishable');
});

test('option C: the buyer cancels before paying: the USDT goes back into the ad', { skip: SKIP }, async () => {
  const o = await ok('POST', '/orders', { ad_id: adId, amount: '10' }, tk('buyer'));
  await ok('POST', `/orders/${o.id}/lock`, await sign(o.id, 'lock', 'seller'), tk('seller'));
  const r0 = await chainResv('seller');
  await ok('POST', `/orders/${o.id}/cancel`, null, tk('buyer'));
  assert.equal(await state(o.id), 'REFUNDED');
  assert.equal((await esc.orders(ethers.id(o.id))).status, 3n);
  assert.equal((Number(await chainResv('seller')) - Number(r0)).toFixed(2), '10.05');
  assert.equal((await reconcile()).ok, true);
});

test('option C: the buyer says "I paid" straight on the chain: the app follows and warns the seller; a release from the seller wallet finishes it', { skip: SKIP }, async () => {
  const o = await ok('POST', '/orders', { ad_id: adId, amount: '5' }, tk('buyer'));
  await ok('POST', `/orders/${o.id}/lock`, await sign(o.id, 'lock', 'seller'), tk('seller'));
  await (await esc.connect(W.buyer).claim(ethers.id(o.id))).wait();   // no app involved
  await tick();
  const row = (await pool.query('SELECT state, claimed_chain, auto_release_at FROM orders WHERE id=$1', [o.id])).rows[0];
  assert.equal(row.state, 'PAID_CLAIMED'); assert.equal(row.claimed_chain, true);
  const lk = await esc.orders(ethers.id(o.id));
  assert.equal(+new Date(row.auto_release_at), (Number(lk.claimedAt) + 12 * 3600) * 1000, 'the release time the chain uses');
  assert.equal((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND kind='PAID' AND link=$2`, [id('seller'), 'order/' + o.id])).rows[0].n, 1, 'the seller is told');
  await (await esc.connect(W.seller).release(ethers.id(o.id))).wait();  // straight from the seller wallet
  await tick();
  assert.equal(await state(o.id), 'COMPLETED');
  assert.equal((await reconcile()).ok, true);
});

test('option C: the dispute judge decides straight on the chain (own wallet): the app follows both ways', { skip: SKIP }, async () => {
  for (const toBuyer of [false, true]) {
    const o = await ok('POST', '/orders', { ad_id: adId, amount: '5' }, tk('buyer'));
    await ok('POST', `/orders/${o.id}/lock`, await sign(o.id, 'lock', 'seller'), tk('seller'));
    await ok('POST', `/orders/${o.id}/paid`, await sign(o.id, 'claim', 'buyer'), tk('buyer'));
    await ok('POST', `/orders/${o.id}/dispute`, { reason: 'The money never arrived in my MonCash.', ...(await sign(o.id, 'dispute', 'seller')) }, tk('seller'));
    const b0 = Number((await dbBal('buyer')).a);
    const e = esc.connect(W.arbiter);
    await (await (toBuyer ? e.release(ethers.id(o.id)) : e.refund(ethers.id(o.id), false))).wait();
    await tick();
    assert.equal(await state(o.id), toBuyer ? 'COMPLETED' : 'REFUNDED');
    assert.equal((await pool.query('SELECT status FROM disputes WHERE order_id=$1', [o.id])).rows[0].status, toBuyer ? 'RESOLVED_BUYER' : 'RESOLVED_SELLER');
    assert.equal((Number((await dbBal('buyer')).a) - b0).toFixed(2), toBuyer ? '5.00' : '0.00');
    assert.equal((await reconcile()).ok, true);
  }
});
