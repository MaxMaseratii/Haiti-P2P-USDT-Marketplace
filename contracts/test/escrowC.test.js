// Option C contract: the seller signs every lock, the buyer signs "I paid", a deadline releases, an independent arbiter decides disputes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ganache from 'ganache';
import { ethers } from 'ethers';

const C = JSON.parse(fs.readFileSync(new URL('../build/contracts.json', import.meta.url), 'utf8'));
const keys = Array.from({ length: 8 }, () => ethers.Wallet.createRandom().privateKey);
let provider, W, esc, usdc, srv, tk, domain;
const [OWNER, OP, ARB, FEE, SELLER, BUYER, STRANGER, ARB2] = [0, 1, 2, 3, 4, 5, 6, 7];
const WINDOW = 12 * 3600;
const U = (n) => BigInt(Math.round(n * 1e6));
const as = (c, i) => c.connect(W[i]);
const a = (i) => W[i].address;
const bad = async (p, msg) => assert.rejects(p, (e) => String(e.message + (e.reason || '') + (e.info?.error?.message || '')).includes(msg), msg);
const later = async (sec) => { await provider.send('evm_increaseTime', [sec]); await provider.send('evm_mine', []); };
const now = async () => (await provider.getBlock('latest')).timestamp;

const T = {
  Lock: [{ name: 'orderId', type: 'bytes32' }, { name: 'buyer', type: 'address' }, { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint256' }, { name: 'fee', type: 'uint256' }, { name: 'fromReserved', type: 'bool' }, { name: 'deadline', type: 'uint256' }],
  Claim: [{ name: 'orderId', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }],
  Dispute: [{ name: 'orderId', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }],
  Release: [{ name: 'orderId', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }],
};
const sign = async (i, kind, value) => ethers.Signature.from(await W[i].signTypedData(domain, { [kind]: T[kind] }, value));

async function lock(oid, { amount = 100, fee = 0.5, signer = SELLER, buyer = BUYER, fromReserved = false } = {}) {
  const deadline = (await now()) + 3600;
  const v = { orderId: oid, buyer: a(buyer), token: tk, amount: U(amount), fee: U(fee), fromReserved, deadline };
  const s = await sign(signer, 'Lock', v);
  return (await as(esc, OP).lockWithSig(oid, a(SELLER), a(BUYER), tk, U(amount), U(fee), fromReserved, deadline, s.v, s.r, s.s)).wait();
}
async function claimSig(oid, signer = BUYER) {
  const deadline = (await now()) + 3600;
  const s = await sign(signer, 'Claim', { orderId: oid, deadline });
  return (await as(esc, OP).claimWithSig(oid, deadline, s.v, s.r, s.s)).wait();
}
async function disputeSig(oid, signer = SELLER) {
  const deadline = (await now()) + 3600;
  const s = await sign(signer, 'Dispute', { orderId: oid, deadline });
  return (await as(esc, OP).disputeWithSig(oid, deadline, s.v, s.r, s.s)).wait();
}

before(async () => {
  srv = ganache.server({ logging: { quiet: true }, chain: { chainId: 1337 },
    wallet: { accounts: keys.map((k) => ({ secretKey: k, balance: '0x' + (10n ** 21n).toString(16) })) } });
  await srv.listen(0);
  provider = new ethers.JsonRpcProvider(`http://127.0.0.1:${srv.address().port}`, 1337, { staticNetwork: true, pollingInterval: 50, cacheTimeout: -1, batchMaxCount: 1 });
  W = keys.map((k) => new ethers.Wallet(k, provider));
  const deploy = async (name, ...args) => { const c = await new ethers.ContractFactory(C[name].abi, C[name].bytecode, W[OWNER]).deploy(...args); await c.waitForDeployment(); return c; };
  esc = await deploy('P2PEscrowC', a(OP), a(ARB), a(FEE), WINDOW);
  usdc = await deploy('MockToken', 'USDC');
  tk = await usdc.getAddress();
  domain = { name: 'P2PEscrow', version: '1', chainId: 1337, verifyingContract: await esc.getAddress() };
  for (const i of [SELLER, BUYER]) {
    await (await usdc.mint(a(i), U(10000))).wait();
    await (await as(usdc, i).approve(await esc.getAddress(), U(10000))).wait();
  }
  await (await as(esc, SELLER).deposit(tk, U(2000))).wait();
});
after(async () => { provider.destroy(); await srv.close(); });

const avail = (i) => esc.available(tk, a(i));

test('only the seller signature locks: not the operator, not another signer, not a changed buyer', async () => {
  const oid = ethers.id('c-lock');
  await bad(lock(oid, { signer: STRANGER }), 'bad signature');
  await bad(lock(oid, { signer: OP }), 'bad signature');
  // signed for one buyer, sent for another: refused
  const deadline = (await now()) + 3600;
  const s = await sign(SELLER, 'Lock', { orderId: oid, buyer: a(STRANGER), token: tk, amount: U(100), fee: U(0.5), fromReserved: false, deadline });
  await bad(as(esc, OP).lockWithSig(oid, a(SELLER), a(BUYER), tk, U(100), U(0.5), false, deadline, s.v, s.r, s.s), 'bad signature');
  await lock(oid);
  assert.equal((await esc.orders(oid)).status, 1n);
});

test('happy path: buyer signs "I paid", seller releases; the operator can neither claim nor release', async () => {
  const oid = ethers.id('c-happy');
  await lock(oid);
  await bad(claimSig(oid, OP), 'not the buyer');
  await bad(as(esc, OP).claim(oid), 'not the buyer');
  await claimSig(oid);
  await bad(as(esc, OP).release(oid), 'not allowed');
  await bad(as(esc, ARB).release(oid), 'not allowed'); // arbiter only acts on disputes
  const b0 = await avail(BUYER), f0 = await avail(FEE);
  await (await as(esc, SELLER).release(oid)).wait();
  assert.equal(await avail(BUYER) - b0, U(100));
  assert.equal(await avail(FEE) - f0, U(0.5));
});

test('seller says nothing: finish() pays the buyer after the deadline, not before', async () => {
  const oid = ethers.id('c-finish');
  await lock(oid);
  await bad(as(esc, STRANGER).finish(oid), 'not finishable');   // not claimed yet
  await claimSig(oid);
  await bad(as(esc, STRANGER).finish(oid), 'too early');
  await later(WINDOW + 5);
  const b0 = await avail(BUYER);
  await (await as(esc, STRANGER).finish(oid)).wait();           // anyone can send it; the result is fixed
  assert.equal(await avail(BUYER) - b0, U(100));
});

test('dispute before the deadline stops finish(); only the arbiter decides, and only disputed orders', async () => {
  const oid = ethers.id('c-dispute');
  await lock(oid);
  await bad(disputeSig(oid), 'not claimed');
  await claimSig(oid);
  await bad(disputeSig(oid, STRANGER), 'not allowed');
  await disputeSig(oid);
  await bad(disputeSig(oid), 'already disputed');
  await later(WINDOW + 5);
  await bad(as(esc, STRANGER).finish(oid), 'not finishable');
  await bad(as(esc, OP).refund(oid, false), 'buyer already claimed payment');
  await bad(as(esc, ARB).refund(oid, true), 'arbiter refunds to free balance');
  const s0 = await avail(SELLER);
  await (await as(esc, ARB).refund(oid, false)).wait();
  assert.equal(await avail(SELLER) - s0, U(100.5));
});

test('a dispute after the deadline is too late', async () => {
  const oid = ethers.id('c-late');
  await lock(oid);
  await claimSig(oid);
  await later(WINDOW + 5);
  await bad(disputeSig(oid), 'too late');
});

test('buyer never pays: operator cancels back into the ad, or the seller takes it back alone after 2 hours', async () => {
  const o1 = ethers.id('c-cancel'), o2 = ethers.id('c-self');
  await (await as(esc, OP).reserve(a(SELLER), tk, U(100.5))).wait();
  await lock(o1, { fromReserved: true });
  await (await as(esc, OP).refund(o1, true)).wait();
  assert.equal(await esc.reserved(tk, a(SELLER)), U(100.5));
  await lock(o2);
  await bad(as(esc, SELLER).refund(o2, false), 'too early');
  await later(2 * 3600 + 5);
  await (await as(esc, SELLER).refund(o2, false)).wait();
  // the seller can always take an ad reserve back without the app
  await (await as(esc, SELLER).unreserveSelf(tk, U(100.5))).wait();
  assert.equal(await esc.reserved(tk, a(SELLER)), 0n);
  await bad(as(esc, STRANGER).refund(ethers.id('c-happy'), false), 'not locked');
});

test('a new arbiter takes over only 30 days after it is announced', async () => {
  await bad(as(esc, STRANGER).announceArbiter(a(ARB2)), 'not owner');
  await (await as(esc, OWNER).announceArbiter(a(ARB2))).wait();
  await bad(as(esc, STRANGER).activateArbiter(), 'not yet');
  await later(30 * 86400 + 5);
  await (await as(esc, STRANGER).activateArbiter()).wait();
  assert.equal(await esc.arbiter(), a(ARB2));
});
