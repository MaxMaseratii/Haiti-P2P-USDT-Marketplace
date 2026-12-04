// Integration test: the real app against the real contract on a local test chain (ganache).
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
const DB = 'haiti_evm_' + process.pid;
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
  esc = await dep('P2PEscrow', W.owner, addr('operator'), addr('arbiter'), addr('fee'));
  usdt = await dep('MockNoReturnToken', W.owner);  // USDT style: transfer returns nothing
  if (DEC !== 6) await (await usdt.setDecimals(DEC)).wait();

  Object.assign(process.env, {
    DATABASE_URL: base.toString(), ESCROW_MODE: 'EVM', WORKER_INTERVAL_SEC: '3600', FEE_RATE: '0.005',
    DUAL_AGENT_HTG: '100000000', LOCK_FEE_USDT: '0', COVER_FEE: 'off', DISPUTE_WAIT_MIN: '0', EVM_RPC_URL: `http://127.0.0.1:${srv.address().port}`, EVM_CHAIN_ID: '1337',
    EVM_ESCROW_ADDRESS: await esc.getAddress(), EVM_CONFIRMATIONS: '0', OPERATOR_PRIVATE_KEY: KEYS.operator,
    TOKEN_USDT: await usdt.getAddress(), UPLOAD_DIR: fs.mkdtempSync('/tmp/p2p-evm-up-'),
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

let adId, pmS;

test('setup: wallet links need a signature, one wallet per account', { skip: SKIP }, async () => {
  const conf = await (await fetch(url + '/api/config')).json();
  assert.equal(conf.chain.decimals, DEC, 'the app tells the browser how many decimals the token has');
  assert.equal(conf.chain.label, 'Arbitrum One'); assert.equal(conf.chain.gas, 'ETH');
  await signup('admin', '+50930000001', 'Admin Person', 'ADMIN');
  await signup('seller', '+50937000001', 'Jean Seller');
  await signup('buyer', '+50937000002', 'Marie Buyer');
  await signup('stranger', '+50937000003', 'Paul Stranger');
  await kyc('seller'); await kyc('buyer');
  await pool.query(`UPDATE users SET tier=3 WHERE id = ANY($1)`, [[id('seller'), id('buyer')]]); // roomy limits: this test is about the chain
  pmS = await ok('POST', '/payment-methods', { type: 'MONCASH', account_name: 'Jean Seller', account_ref: '37111111' }, tk('seller'));
  await ok('POST', '/payment-methods', { type: 'MONCASH', account_name: 'Marie Buyer', account_ref: '37222222' }, tk('buyer'));
  // no signature, wrong signer, someone else's wallet
  assert.equal((await call('PUT', '/me/wallet-address', { wallet_addr: addr('seller') }, tk('seller'))).status, 400);
  assert.equal((await linkWallet('seller', 'stranger')).status, 400, 'signed by another wallet');
  assert.equal((await linkWallet('seller')).status, 200);
  assert.equal((await linkWallet('buyer')).status, 200);
  // the fake deposit route is closed on a real chain
  assert.equal((await call('POST', '/wallet/dev-deposit', { asset: 'USDT', amount: '5' }, tk('seller'))).status, 403);
  // an order or ad needs a linked wallet
  assert.equal((await call('POST', '/orders', { ad_id: '00000000-0000-0000-0000-000000000009', amount: '1' }, tk('stranger'))).status, 409, 'no such ad');
});

test('deposit on chain shows up in the database once. Withdraw is mirrored.', { skip: SKIP }, async () => {
  await deposit('seller', 100);
  assert.deepEqual(await dbBal('seller'), { a: '100.000000', l: '0.000000' });
  await sync(); await sync();
  assert.equal((await dbBal('seller')).a, '100.000000', 'no double credit');
  // the seller account now holds USDT on this wallet: another account cannot take the wallet, even with its signature
  const { message } = await ok('GET', '/me/wallet-link-message', null, tk('stranger'));
  const sig = await new ethers.Wallet(KEYS.seller).signMessage(message); // seller wallet signs for the stranger account
  assert.equal((await call('PUT', '/me/wallet-address', { wallet_addr: addr('seller'), signature: sig }, tk('stranger'))).status, 409, 'wallet already belongs to the seller account');
  const r = await reconcile();
  assert.equal(r.ok, true, JSON.stringify(r));
  // a deposit from an unlinked wallet waits and is never credited to anyone else
  await deposit('stranger', 7);
  assert.equal((await pool.query(`SELECT COUNT(*)::int n FROM chain_events WHERE NOT applied`)).rows[0].n, 1);
  assert.equal((await reconcile()).ok, false, 'books differ while a deposit is unclaimed. That is the alarm.');
  assert.equal((await linkWallet('stranger')).status, 200);
  await sync();
  assert.equal((await dbBal('stranger')).a, '7.000000');
  assert.equal((await reconcile()).ok, true);
});

test('SELL ad reserves on chain. Seller cannot withdraw the reserve, only the free part', { skip: SKIP }, async () => {
  const a = await ok('POST', '/ads', { side: 'SELL', pay_type: 'MONCASH', price_htg: '140', amount: '50', min_order_htg: '100', max_order_htg: '10000', payment_method_id: pmS.id }, tk('seller'));
  adId = a.id;
  assert.equal(await chainResv('seller'), '50.250000');
  assert.equal(await chainAvail('seller'), '49.750000');
  const e = esc.connect(W.seller), t = await usdt.getAddress();
  await reverts(e.withdraw(t, units(49.76)), 'not enough free balance');
  await (await e.withdraw(t, units(9.75))).wait();
  await sync();
  assert.deepEqual(await dbBal('seller'), { a: '40.000000', l: '50.250000' });
  assert.equal((await reconcile()).ok, true);
  // the seller cannot create an ad bigger than what the contract holds
  const big = await call('POST', '/ads', { side: 'SELL', pay_type: 'MONCASH', price_htg: '140', amount: '500', min_order_htg: '100', max_order_htg: '10000', payment_method_id: pmS.id }, tk('seller'));
  assert.equal(big.status, 400);
});

test('trade: lock on chain, buyer claims, seller signs release, buyer withdraws', { skip: SKIP }, async () => {
  config.lockFee = '0.25'; // the buyer pays a flat lock fee in this trade
  const o = await ok('POST', '/orders', { ad_id: adId, amount: '10' }, tk('buyer'));
  config.lockFee = '0';
  assert.equal(o.lock_fee, '0.250000');
  const lk = await esc.orders(ethers.id(o.id));
  assert.equal(lk.amount, units(9.75), 'chain pays the buyer amount minus the lock fee');
  assert.equal(lk.fee, units(0.3), 'chain pays the fee wallet the seller fee plus the lock fee');
  assert.equal(o.state, 'AWAITING_PAYMENT');
  const co = await esc.orders(ethers.id(o.id));
  assert.equal(co.status, 1n); assert.equal(co.claimed, false);
  assert.equal(await chainResv('seller'), '40.200000'); // 50.25 - 10.05
  await ok('POST', `/orders/${o.id}/paid`, {}, tk('buyer'));
  assert.equal((await esc.orders(ethers.id(o.id))).claimed, true, 'chain knows the buyer claimed');
  // the app key cannot cancel it on chain any more
  await reverts(esc.connect(W.operator).refund(ethers.id(o.id), false), 'already claimed');
  // release needs the seller's signature (no arbiter key on this server)
  assert.equal((await call('POST', `/orders/${o.id}/confirm`, {}, tk('seller'))).status, 400);
  const forged = await sellerSig(o.id, 'buyer'); // signed by the buyer wallet
  assert.equal((await call('POST', `/orders/${o.id}/confirm`, forged, tk('seller'))).status, 400, 'not the seller wallet');
  const good = await sellerSig(o.id);
  const done = await ok('POST', `/orders/${o.id}/confirm`, good, tk('seller'));
  assert.equal(done.state, 'COMPLETED');
  assert.equal(await chainAvail('buyer'), '9.750000');
  assert.equal(await chainAvail('fee'), '0.300000');
  assert.equal((await esc.orders(ethers.id(o.id))).status, 2n);
  assert.deepEqual(await dbBal('buyer'), { a: '9.750000', l: '0.000000' });
  assert.equal((await reconcile()).ok, true);
  // buyer takes the USDT out to their own wallet
  await (await esc.connect(W.buyer).withdraw(await usdt.getAddress(), units(9.75))).wait();
  assert.equal(await usdt.balanceOf(addr('buyer')), units(9.75));
  await sync();
  assert.deepEqual(await dbBal('buyer'), { a: '0.000000', l: '0.000000' });
  assert.equal((await reconcile()).ok, true);
});

test('buyer cancels: chain refunds, reserve is restored on chain to match the ad', { skip: SKIP }, async () => {
  const o = await ok('POST', '/orders', { ad_id: adId, amount: '5' }, tk('buyer'));
  assert.equal(await chainResv('seller'), '35.175000'); // 40.2 - 5.025
  const c = await ok('POST', `/orders/${o.id}/cancel`, {}, tk('buyer'));
  assert.equal(c.state, 'REFUNDED');
  assert.equal((await esc.orders(ethers.id(o.id))).status, 3n);
  assert.equal(await chainResv('seller'), '40.200000', 'back in the reserve');
  const ad = (await pool.query('SELECT reserved::text r FROM ads WHERE id=$1', [adId])).rows[0];
  assert.equal(ad.r, '40.200000');
  assert.equal((await reconcile()).ok, true);
});

test('closing the ad frees the reserve on chain', { skip: SKIP }, async () => {
  await ok('POST', `/ads/${adId}/status`, { status: 'CLOSED' }, tk('seller'));
  assert.equal(await chainResv('seller'), '0.000000');
  assert.equal(await chainAvail('seller'), '80.200000'); // 40 free + 40.2 freed
  assert.equal((await dbBal('seller')).l, '0.000000');
  assert.equal((await reconcile()).ok, true);
});

test('disputes: seller wins by arbiter refund, buyer wins by arbiter release', { skip: SKIP }, async () => {
  const mk = async (amount) => {
    const a = await ok('POST', '/ads', { side: 'SELL', pay_type: 'MONCASH', price_htg: '140', amount: String(amount), min_order_htg: '100', max_order_htg: '10000', payment_method_id: pmS.id }, tk('seller'));
    const o = await ok('POST', '/orders', { ad_id: a.id, amount: String(amount) }, tk('buyer'));
    await ok('POST', `/orders/${o.id}/paid`, {}, tk('buyer'));
    await ok('POST', `/orders/${o.id}/dispute`, { reason: 'seller says no money arrived' }, tk('buyer'));
    return { a, o };
  };
  const decide = async (oid, decision) => {
    const d = (await ok('GET', '/staff/disputes', null, tk('admin'))).find((x) => x.order_id === oid);
    return ok('POST', `/staff/disputes/${d.id}/vote`, { decision, note: 'checked the statement' }, tk('admin'));
  };

  // 1) buyer wins, but this server has NO arbiter key: the order waits for an arbiter on chain
  const one = await mk(10);
  await reverts(esc.connect(W.operator).refund(ethers.id(one.o.id), false), 'already claimed');
  await decide(one.o.id, 'BUYER');
  assert.equal(await state(one.o.id), 'RELEASING', 'waiting for the arbiter. Nothing was released.');
  assert.equal((await esc.orders(ethers.id(one.o.id))).status, 1n);
  await reverts(esc.connect(W.operator).release(ethers.id(one.o.id)), 'not allowed');
  await reverts(esc.connect(W.buyer).release(ethers.id(one.o.id)), 'not allowed');
  await (await esc.connect(W.arbiter).release(ethers.id(one.o.id))).wait(); // staff signs from their own wallet
  await tick();                                                              // the worker sees it on chain
  assert.equal(await state(one.o.id), 'COMPLETED');
  assert.equal(await chainAvail('buyer'), '10.000000');
  assert.equal((await reconcile()).ok, true);

  // 2) seller wins, with an arbiter key configured on the server
  config.arbiterKey = KEYS.arbiter; evm.resetEvm(); await evm.initEvm();
  const two = await mk(20);
  await decide(two.o.id, 'SELLER');
  assert.equal(await state(two.o.id), 'REFUNDED');
  assert.equal((await esc.orders(ethers.id(two.o.id))).status, 3n);
  assert.equal((await reconcile()).ok, true);

  // close ads and finish with equal books
  for (const x of [one.a, two.a]) await ok('POST', `/ads/${x.id}/status`, { status: 'CLOSED' }, tk('seller'));
  await tick();
  assert.equal(await chainResv('seller'), '0.000000');
  const r = await reconcile();
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('gasless withdraw: buyer signs in the app, app key pays gas, fee goes to the platform, books stay equal', { skip: SKIP }, async () => {
  config.withdrawFee = '0.25';
  assert.equal(await chainAvail('buyer'), '10.000000');
  const to = addr('stranger');
  const before = await usdt.balanceOf(to);
  const ethBefore = await provider.getBalance(addr('buyer'));
  const feeBefore = await chainAvail('fee');
  // too small: must be above the 0.25 USDT fee
  assert.equal((await call('GET', `/wallet/withdraw-typed-data?asset=USDT&amount=0.25&to=${to}`, null, tk('buyer'))).status, 400);
  const td = await ok('GET', `/wallet/withdraw-typed-data?asset=USDT&amount=10&to=${to}`, null, tk('buyer'));
  assert.equal(td.fee, '0.25');
  const sig = await new ethers.Wallet(KEYS.buyer).signTypedData(td.domain, td.types, td.value);
  // someone else's signature is refused
  const wrong = await new ethers.Wallet(KEYS.seller).signTypedData(td.domain, td.types, td.value);
  assert.equal((await call('POST', '/wallet/withdraw-gasless', { asset: 'USDT', amount: '10', to, deadline: td.value.deadline, signature: wrong }, tk('buyer'))).status, 400);
  config.withdrawFee = '0.30'; // the live cost moved after the person signed: the signed fee still wins
  const r = await ok('POST', '/wallet/withdraw-gasless', { asset: 'USDT', amount: '10', to, deadline: td.value.deadline, signature: sig }, tk('buyer'));
  config.withdrawFee = '0.25';
  assert.equal(r.receive, '9.75');
  assert.equal(await usdt.balanceOf(to) - before, units(9.75));
  assert.equal(await provider.getBalance(addr('buyer')), ethBefore, 'buyer paid no gas');
  assert.equal(Number(await chainAvail('fee')) - Number(feeBefore), 0.25);
  await sync();
  assert.deepEqual(await dbBal('buyer'), { a: '0.000000', l: '0.000000' });
  // the same signature cannot be sent again
  assert.equal((await call('POST', '/wallet/withdraw-gasless', { asset: 'USDT', amount: '10', to, deadline: td.value.deadline, signature: sig }, tk('buyer'))).status, 400);
  const rc = await reconcile();
  assert.equal(rc.ok, true, JSON.stringify(rc));  const st = await evm.chainStatus();
  assert.equal(st.paused, false); assert.equal(st.app_wallet_matches, true); assert.ok(Number(st.fees_waiting.USDT) >= 0.25);
});

test('several named wallets: change wallet during an order, the order still finishes, each wallet keeps its own USDT', { skip: SKIP }, async () => {
  const link2 = async (key, w, name) => {
    const { message } = await ok('GET', '/me/wallet-link-message', null, tk(key));
    const sig = await new ethers.Wallet(KEYS[w]).signMessage(message);
    return call('PUT', '/me/wallet-address', { wallet_addr: addr(w), signature: sig, name }, tk(key));
  };
  await deposit('seller', 30);
  const a = await ok('POST', '/ads', { side: 'SELL', pay_type: 'MONCASH', price_htg: '140', amount: '20', min_order_htg: '100', max_order_htg: '10000', payment_method_id: pmS.id }, tk('seller'));
  const o = await ok('POST', '/orders', { ad_id: a.id, amount: '10' }, tk('buyer'));
  assert.equal(o.state, 'AWAITING_PAYMENT');
  assert.equal(await chainResv('seller'), '10.050000', 'the rest of the ad stays held under the old wallet');
  // both change wallet in the middle of the order, and give it a name
  assert.equal((await link2('seller', 'seller2', 'Binance')).status, 200);
  assert.equal((await link2('buyer', 'buyer2', 'Coinbase')).status, 200);
  const ws = await ok('GET', '/me/wallets', null, tk('seller'));
  assert.deepEqual(ws.map((w) => [w.name, w.active]), [['Wallet 1', false], ['Binance', true]]);
  assert.equal(ws[0].busy.orders, 1, 'the old wallet still has the open order');
  // the reserve does not move to the new wallet
  await ok('POST', '/admin/run-timers', {}, tk('admin'));
  assert.equal(await chainResv('seller'), '10.050000');
  assert.equal(await chainResv('seller2'), '0.000000');
  // a deposit into the new wallet is credited to the same account
  const before = Number((await dbBal('seller')).a);
  await deposit('seller2', 5);
  assert.equal(Number((await dbBal('seller')).a), before + 5);
  await ok('POST', `/orders/${o.id}/paid`, {}, tk('buyer'));
  // the release is signed by the wallet the order was locked with, not the new one
  const td = await ok('GET', `/orders/${o.id}/release-typed-data`, null, tk('seller'));
  assert.equal(td.signer.toLowerCase(), addr('seller').toLowerCase());
  assert.equal(td.signer_name, 'Wallet 1');
  const wrong = await new ethers.Wallet(KEYS.seller2).signTypedData(td.domain, td.types, td.value);
  assert.equal((await call('POST', `/orders/${o.id}/confirm`, { sig: wrong, deadline: td.deadline }, tk('seller'))).status, 400);
  assert.equal((await ok('POST', `/orders/${o.id}/confirm`, await sellerSig(o.id), tk('seller'))).state, 'COMPLETED');
  // the USDT went to the buyer wallet that was in use when it locked
  assert.equal(await chainAvail('buyer'), '10.000000');
  assert.equal((await esc.available(await usdt.getAddress(), addr('buyer2'))), 0n);
  // withdraw: the wallet in use now is empty, so it says which wallet to switch to; the old wallet works
  const to = addr('stranger');
  const short = await call('GET', `/wallet/withdraw-typed-data?asset=USDT&amount=5&to=${to}`, null, tk('buyer'));
  assert.equal(short.status, 400); assert.equal(short.body.code, 'WALLET_SHORT');
  const td2 = await ok('GET', `/wallet/withdraw-typed-data?asset=USDT&amount=5&to=${to}&from=${addr('buyer')}`, null, tk('buyer'));
  const sig = await new ethers.Wallet(KEYS.buyer).signTypedData(td2.domain, td2.types, td2.value);
  await ok('POST', '/wallet/withdraw-gasless', { asset: 'USDT', amount: '5', to, deadline: td2.value.deadline, signature: sig, from: addr('buyer') }, tk('buyer'));
  await sync();
  assert.equal(await chainAvail('buyer'), '5.000000');
  // someone else's wallet cannot be used as "from"
  assert.equal((await call('GET', `/wallet/withdraw-typed-data?asset=USDT&amount=2&to=${to}&from=${addr('seller')}`, null, tk('buyer'))).body.code, 'NOT_LINKED');
  // rename and switch back
  await ok('PUT', `/me/wallets/${addr('seller')}`, { name: 'MetaMask', use: true }, tk('seller'));
  assert.deepEqual((await ok('GET', '/me/wallets', null, tk('seller'))).map((w) => [w.name, w.active]), [['MetaMask', true], ['Binance', false]]);
  // a wallet with USDT or an open ad cannot be removed
  const rm = await call('DELETE', `/me/wallets/${addr('seller2')}`, null, tk('seller'));
  assert.equal(rm.status, 409); assert.equal(rm.body.code, 'WALLET_HAS_FUNDS');
  assert.equal((await call('DELETE', `/me/wallets/${addr('seller')}`, null, tk('seller'))).status, 409);
  // an empty wallet can be removed; the account goes back to the other one
  await ok('DELETE', `/me/wallets/${addr('buyer2')}`, null, tk('buyer'));
  assert.equal((await ok('GET', '/me', null, tk('buyer'))).user.wallet_addr.toLowerCase(), addr('buyer').toLowerCase());
  const rc = await reconcile();
  assert.equal(rc.ok, true, JSON.stringify(rc));
});

test('the last wallet cannot be removed: add another one first', { skip: SKIP }, async () => {
  const list = await ok('GET', '/me/wallets', null, tk('buyer'));
  assert.equal(list.length, 1);
  const rm = await call('DELETE', `/me/wallets/${list[0].addr}`, null, tk('buyer'));
  assert.equal(rm.status, 409); assert.equal(rm.body.code, 'WALLET_LAST');
});
