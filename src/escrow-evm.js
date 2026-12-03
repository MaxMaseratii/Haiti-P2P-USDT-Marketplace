import { CHAIN_INFO } from './networks.js';
import { ethers } from 'ethers';
import { q, tx } from './db.js';
import { config } from './config.js';
import * as wallet from './services/wallet.js';
import { bad } from './errors.js';

// Smart-contract escrow adapter (contracts/src/P2PEscrow.sol). UNAUDITED.
//
// The database stays the book for the app. The chain holds the money. Three rules keep them equal:
//  1. A Deposited / Withdrawn event on the chain changes the user's free balance in the database.
//  2. chain "reserved" for a user = the sum of reserved on their open SELL ads (syncReserve).
//  3. Every lock, release and refund on the chain is paired with the same move in the database.
// reconcile() compares the two. Run it often. A mismatch means stop and look.

const ABI = [
  'function owner() view returns (address)',
  'function feeRecipient() view returns (address)',
  'function operator() view returns (address)',
  'function arbiter() view returns (address)',
  'function paused() view returns (bool)',
  'function available(address token, address user) view returns (uint256)',
  'function reserved(address token, address user) view returns (uint256)',
  'function orders(bytes32) view returns (address token, address seller, address buyer, uint128 amount, uint128 fee, uint64 lockedAt, bool claimed, uint8 status)',
  'function reserve(address user, address token, uint256 amount)',
  'function unreserve(address user, address token, uint256 amount)',
  'function lock(bytes32 orderId, address seller, address buyer, address token, uint256 amount, uint256 fee, bool fromReserved)',
  'function markClaimed(bytes32 orderId)',
  'function release(bytes32 orderId)',
  'function releaseWithSig(bytes32 orderId, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function refund(bytes32 orderId, bool toReserved)',
  'event Deposited(address indexed token, address indexed user, uint256 amount)',
  'event Withdrawn(address indexed token, address indexed user, uint256 amount)',
  'event WithdrawFee(address indexed token, address indexed user, uint256 fee)',
  'function nonces(address) view returns (uint256)',
  'function withdrawWithSig(address user, address token, uint256 amount, address to, uint256 fee, uint256 maxFee, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
];
// Option C contract (contracts/src/P2PEscrowC.sol): the seller signs the lock, the buyer signs "I paid",
// a deadline releases, the arbiter decides only disputes. Same names as above where they mean the same thing.
const ABI_C = [
  ...ABI.filter((f) => !/function (orders|lock|markClaimed)\(/.test(f)),
  'function orders(bytes32) view returns (address token, address seller, address buyer, uint128 amount, uint128 fee, uint64 lockedAt, uint64 claimedAt, uint64 payBy, bool disputed, uint8 status)',
  'function releaseWindow() view returns (uint256)',
  'function lockWithSig(bytes32 orderId, address seller, address buyer, address token, uint256 amount, uint256 fee, bool fromReserved, uint256 payBy, uint256 deadline, bytes sig)',
  'function claimWithSig(bytes32 orderId, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function disputeWithSig(bytes32 orderId, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function finish(bytes32 orderId)',
  'function pendingArbiter() view returns (address)',
  'function pendingArbiterAt() view returns (uint64)',
  'function depositCap(address token) view returns (uint256)',
];
let kindC = false, windowSec = 0;
// Is Option C on? Test mode: only when OPTION_C=on. Real chain: when the contract is P2PEscrowC (or OPTION_C=on).
export const optionC = () => (config.escrowMode === 'MOCK' ? config.optionC === 'on' : (config.optionC === 'on' || (config.optionC !== 'off' && kindC)));
export const releaseWindowSec = () => (config.escrowMode === 'MOCK' || !windowSec ? config.releaseWindowHours * 3600 : windowSec);
const ERC20 = ['function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)'];
const LOCKED = 1n, RELEASED = 2n, REFUNDED = 3n;

let ctx = null;
function get() {
  if (ctx) return ctx;
  for (const k of ['evmRpcUrl', 'evmChainId', 'evmContract', 'operatorKey', 'tokenUsdt'])
    if (!config[k]) throw new Error(`EVM escrow is not set up: ${k} is missing. See README.`);
  const provider = new ethers.JsonRpcProvider(config.evmRpcUrl, config.evmChainId,
    { staticNetwork: true, cacheTimeout: -1, pollingInterval: 1000 });
  const operator = new ethers.Wallet(config.operatorKey, provider);
  const arbiter = config.arbiterKey ? new ethers.Wallet(config.arbiterKey, provider) : null;
  const base = new ethers.Contract(config.evmContract, kindC ? ABI_C : ABI, provider);
  const tokens = { USDT: config.tokenUsdt, ...(config.tokenUsdc ? { USDC: config.tokenUsdc } : {}) };
  const assetOf = Object.fromEntries(Object.entries(tokens).map(([a, t]) => [t.toLowerCase(), a]));
  ctx = { provider, operator, arbiter, base, op: base.connect(operator), arb: arbiter ? base.connect(arbiter) : null, tokens, assetOf };
  return ctx;
}
export const appWalletAddress = () => (ctx ? ctx.operator.address : null);
export const resetEvm = () => { ctx?.provider.destroy(); ctx = null; kindC = false; windowSec = 0; logsProv?.destroy(); logsProv = null; span = 2000; };

// Send one transaction at a time so nonces never collide.
let queue = Promise.resolve();
const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };
const send = (contract, fn, ...args) => serial(async () => {
  const t = await contract[fn](...args);
  const r = await t.wait(1);
  if (!r || r.status !== 1) throw new Error(`${fn} failed on chain`);
  return r.hash;
});

export const tokenDecimals = () => dec;
const oid = (order) => ethers.id(order.id);
let dec = 6;
const units = (s) => ethers.parseUnits(String(s), dec);
const human = (n) => ethers.formatUnits(n, dec);
const tokenOf = (asset) => {
  const t = get().tokens[asset];
  if (!t) throw new Error('No token address for ' + asset);
  return t;
};

// The real network cost, in USDT, of one escrow transaction. Cached so a withdraw
// signed now still matches when it is sent a minute later. Rounded up to the cent.
// A set LOCK_FEE_USDT or WITHDRAW_FEE_USDT replaces this.
let gasCache = { at: 0, one: 0 };
async function oneTxUsdt() {
  const now = Date.now();
  if (gasCache.one && now - gasCache.at < 15 * 60 * 1000) return gasCache.one;
  const { provider } = get();
  const fee = await provider.getFeeData();
  const price = fee.maxFeePerGas ?? fee.gasPrice;
  if (!price) throw new Error('no gas price');
  const native = Number(ethers.formatEther(200000n * price));
  const id = config.evmChainId;
  const symbol = (id === 56 || id === 97) ? 'BNBUSDT' : id === 137 ? 'POLUSDT' : 'ETHUSDT';
  const fallback = symbol === 'BNBUSDT' ? 600 : symbol === 'POLUSDT' ? 0.4 : 2500;
  let usd = fallback;
  try {
    const r = await fetch('https://api.binance.com/api/v3/ticker/price?symbol=' + symbol, { signal: AbortSignal.timeout(4000) });
    const n = Number((await r.json()).price);
    if (n > 0) usd = n;
  } catch { /* the fallback price still gets the fee within a few cents */ }
  const one = native * usd;
  gasCache = { at: now, one: Number.isFinite(one) && one > 0 ? one : 0.01 };
  return gasCache.one;
}
// A fee set on the server (any number, 0 too) wins over the live network cost. Empty = live cost.
export const isFixed = (v) => v != null && String(v).trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;
function asCents(n) {
  const x = Math.ceil(Number(n) * 100 - 1e-8) / 100;
  return x.toFixed(2);
}
export async function liveNetworkFee(kind) {
  const fixed = kind === 'lock' ? config.lockFee : config.withdrawFee;
  if (isFixed(fixed)) return asCents(fixed);
  const txs = kind === 'lock' ? 2 : 1;
  const cap = kind === 'lock' ? 0.5 : 0.25;
  try {
    const raw = (await oneTxUsdt()) * txs;
    return asCents(Math.min(cap, Math.max(0.01, raw)));
  } catch {
    return kind === 'lock' ? '0.02' : '0.01';
  }
}
async function addrOf(userId) {
  const a = (await q('SELECT wallet_addr FROM users WHERE id=$1', [userId])).rows[0]?.wallet_addr;
  if (!a) throw new Error('User has no linked wallet');
  return a;
}
// The escrow contract credits the released USDT to the buyer's address INSIDE the contract. Only that address
// can take it out (it must sign). So the buyer must be a wallet the buyer proved they own (signed link):
//  - never a pasted exchange address (Binance/Coinbase deposit addresses cannot sign: the USDT would be stuck),
//  - never the platform operator (that would make Ayiti P2P hold customer money).
// "payout_where" stays on the order as where to send it next; the buyer sends it there with one signature.
async function buyerAddr(order) {
  return addrOf(order.buyer_id);
}
const chainOrder = (order) => get().base.orders(oid(order));

// ---------- several wallets per account ----------
// The contract keeps USDT per address. An account can link several wallets. users.wallet_addr is the one in use now;
// the others stay linked, so USDT and orders under them stay reachable (the person switches wallet in their app to sign).
export async function walletsOf(userId) {
  return (await q(`SELECT addr FROM user_wallets WHERE user_id=$1
                   UNION SELECT wallet_addr FROM users WHERE id=$1 AND wallet_addr IS NOT NULL`, [userId])).rows.map((r) => r.addr);
}
export async function ownsWallet(userId, addr) {
  if (!addr) return false;
  return (await walletsOf(userId)).some((a) => a.toLowerCase() === String(addr).toLowerCase());
}
// Free and held (reserved) USDT/USDC of one address, read from the contract.
export async function chainBalances(addr) {
  const { base, tokens } = get();
  const out = {};
  for (const [asset, t] of Object.entries(tokens)) {
    out[asset] = { available: human(await base.available(t, addr)), reserved: human(await base.reserved(t, addr)) };
  }
  return out;
}
// Which of the seller's wallets pays for a lock from free balance: the one in use if it has enough, else another one.
export async function sellerWalletFor(userId, asset, total) {
  const { base } = get();
  const token = tokenOf(asset), need = units(total);
  const active = (await q('SELECT wallet_addr FROM users WHERE id=$1', [userId])).rows[0]?.wallet_addr;
  const list = await walletsOf(userId);
  list.sort((a, b) => (a === active ? -1 : b === active ? 1 : 0));
  for (const a of list) if ((await base.available(token, a)) >= need) return a;
  return null;
}
// The wallet that must sign the release: the seller address the order was locked with.
export async function orderSeller(order) {
  if (order.seller_addr) return order.seller_addr;
  const o = await chainOrder(order);
  return o.status === 0n ? addrOf(order.seller_id) : o.seller;
}

// ---------- start up ----------
export async function initEvm() {
  const { provider, tokens } = get();
  const net = await provider.getNetwork();
  if (Number(net.chainId) !== config.evmChainId) throw new Error('RPC chain id does not match EVM_CHAIN_ID');
  if ((await provider.getCode(config.evmContract)) === '0x') throw new Error('No contract at EVM_ESCROW_ADDRESS');
  // Which contract is it? P2PEscrowC has releaseWindow(). Rebuild the contract object with the right list of functions.
  try {
    windowSec = Number(await new ethers.Contract(config.evmContract, ['function releaseWindow() view returns (uint256)'], provider).releaseWindow());
    kindC = windowSec > 0;
  } catch { kindC = false; windowSec = 0; }
  if (kindC) {
    const c = get();
    c.base = new ethers.Contract(config.evmContract, ABI_C, c.provider);
    c.op = c.base.connect(c.operator); c.arb = c.arbiter ? c.base.connect(c.arbiter) : null;
  }
  const found = [];
  for (const [asset, t] of Object.entries(tokens)) {
    const d = Number(await new ethers.Contract(t, ERC20, provider).decimals());
    if (d !== 6 && d !== 18) throw new Error(`${asset} has ${d} decimals. Only 6 or 18 are supported.`);
    found.push(d);
  }
  if (new Set(found).size > 1) throw new Error('USDT and USDC on this chain must use the same number of decimals.');
  if (found.length) dec = found[0];
  // One database = one contract. Never mix test-mode (fake) balances or another contract's books with this one.
  const bound = (await q(`SELECT value FROM chain_state WHERE key='escrow_contract'`)).rows[0]?.value;
  if (bound && bound.toLowerCase() !== config.evmContract.toLowerCase()) {
    // Moving to a new contract (for example Arbitrum -> BNB Chain) is allowed only when the owner names the old
    // contract in ESCROW_MOVE_FROM and the books hold no money: no balance, no ad holding USDT, no order in progress.
    const from = String(process.env.ESCROW_MOVE_FROM || '').toLowerCase();
    if (from !== bound.toLowerCase())
      throw new Error(`This database belongs to another contract (${bound}). To move to ${config.evmContract}, set ESCROW_MOVE_FROM=${bound} (only works when nobody holds money), or use a new, empty database.`);
    const held = (await q(`SELECT (SELECT COUNT(*) FROM wallet_balances WHERE available > 0 OR locked > 0)
      + (SELECT COUNT(*) FROM ads WHERE status='ACTIVE' AND reserved > 0)
      + (SELECT COUNT(*) FROM orders WHERE state NOT IN ('COMPLETED','REFUNDED','CANCELLED_TIMEOUT')) AS n`)).rows[0].n;
    if (Number(held) > 0) throw new Error(`Cannot move from ${bound}: ${held} balances, ads or orders still hold money there. Let people withdraw first.`);
    await q(`UPDATE chain_state SET value=$1 WHERE key='escrow_contract'`, [config.evmContract]);
    await q(`INSERT INTO chain_state (key, value) VALUES ('escrow_moved_from', $1) ON CONFLICT (key) DO UPDATE SET value=$1`, [bound]);
    console.log(`Escrow moved from ${bound} to ${config.evmContract}. Nobody held money.`);
  }
  if (!bound) {
    const used = (await q(`SELECT (SELECT COUNT(*) FROM wallet_balances WHERE available > 0 OR locked > 0)
      + (SELECT COUNT(*) FROM orders) AS n`)).rows[0].n;
    if (Number(used) > 0) throw new Error('This database already has test-mode balances or orders. Real mode needs a new, empty database (Render: create a new PostgreSQL and point DATABASE_URL to it).');
    await q(`INSERT INTO chain_state (key, value) VALUES ('escrow_contract', $1) ON CONFLICT (key) DO NOTHING`, [config.evmContract]);
  }
  // Fees land on the contract under feeRecipient. Tie that address to the platform account.
  const fr = await get().base.feeRecipient();
  await q('UPDATE users SET wallet_addr=NULL WHERE lower(wallet_addr)=lower($1) AND id<>$2', [fr, config.platformUserId]);
  await q('UPDATE users SET wallet_addr=$1 WHERE id=$2', [fr, config.platformUserId]);
  await q('DELETE FROM user_wallets WHERE lower(addr)=lower($1) AND user_id<>$2', [fr, config.platformUserId]);
  await q(`INSERT INTO user_wallets (addr, user_id, name) VALUES ($1,$2,'Fees') ON CONFLICT DO NOTHING`, [fr, config.platformUserId]);
}

// ---------- wallet link proof ----------
export const linkMessage = (userId) => `Link this wallet to my Ayiti P2P account ${userId}`;
export function verifyWalletLink(userId, addr, signature) {
  let a;
  try { a = ethers.getAddress(addr); } catch { throw bad('Wallet address looks wrong.'); }
  if (!signature) throw bad('Sign the message with your wallet to prove it is yours.', 'SIG');
  let who;
  try { who = ethers.verifyMessage(linkMessage(userId), signature); } catch { throw bad('Bad signature.', 'SIG'); }
  if (who !== a) throw bad('The signature does not match this wallet.', 'SIG');
  return a;
}

// ---------- seller release approval (EIP-712) ----------
export function releaseTypedData(order, deadline) {
  return {
    domain: { name: 'P2PEscrow', version: '1', chainId: config.evmChainId, verifyingContract: config.evmContract },
    types: { Release: [{ name: 'orderId', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }] },
    value: { orderId: oid(order), deadline },
  };
}
export function verifyReleaseSig(order, sellerAddr, sig, deadline) {
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(deadline) || deadline < now + 60 || deadline > now + 7 * 86400)
    throw bad('Signature deadline must be between 1 minute and 7 days from now.', 'SIG');
  const t = releaseTypedData(order, deadline);
  let who;
  try { who = ethers.verifyTypedData(t.domain, t.types, t.value, sig); } catch { throw bad('Bad signature.', 'SIG'); }
  if (who.toLowerCase() !== sellerAddr.toLowerCase()) throw bad('The signature is not from the seller wallet.', 'SIG');
}

// The chain's own clock: the contract judges every time limit by it.
export async function chainNow() {
  if (config.escrowMode === 'MOCK') return Math.floor(Date.now() / 1000);
  return (await get().provider.getBlock('latest')).timestamp;
}
// The order as the chain sees it (Option C), for keeping the database in step.
export async function chainView(order) {
  const o = await chainOrder(order);
  return { status: Number(o.status), claimedAt: Number(o.claimedAt || 0n), disputed: !!o.disputed, payBy: Number(o.payBy || 0n) };
}

// ---------- Option C signatures (EIP-712): seller lock, buyer "I paid", a dispute ----------
const domainC = () => ({ name: 'P2PEscrow', version: '1', chainId: config.evmChainId, verifyingContract: config.evmContract });
const LOCK_T = { Lock: [{ name: 'orderId', type: 'bytes32' }, { name: 'buyer', type: 'address' }, { name: 'token', type: 'address' },
  { name: 'amount', type: 'uint256' }, { name: 'fee', type: 'uint256' }, { name: 'fromReserved', type: 'bool' }, { name: 'payBy', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] };
const CLAIM_T = { Claim: [{ name: 'orderId', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }] };
const DISPUTE_T = { Dispute: [{ name: 'orderId', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }] };
// What the seller locks: the buyer gets the amount minus the buyer lock fee; the fee wallet gets the seller fee plus it.
async function lockPlan(order) {
  const ad = (await q('SELECT side, lock_mode, wallet_addr FROM ads WHERE id=$1', [order.ad_id])).rows[0];
  const fromReserved = ad.side === 'SELL' && ad.lock_mode !== 'MATCH';
  const total = human(units(order.amount) + units(order.fee_amount));
  const seller = fromReserved ? (ad.wallet_addr || await addrOf(order.seller_id))
    : (await sellerWalletFor(order.seller_id, order.asset, total)) || await addrOf(order.seller_id);
  return { seller, buyer: await buyerAddr(order), fromReserved, token: tokenOf(order.asset),
    amount: units(order.amount) - units(order.lock_fee || '0'), fee: units(order.fee_amount) + units(order.lock_fee || '0') };
}
export async function orderTypedData(order, kind, deadline, payBy) {
  if (kind === 'lock') {
    const p = await lockPlan(order);
    return { domain: domainC(), types: LOCK_T, primaryType: 'Lock', signer: p.seller,
      value: { orderId: oid(order), buyer: p.buyer, token: p.token, amount: p.amount.toString(), fee: p.fee.toString(), fromReserved: p.fromReserved, payBy, deadline } };
  }
  const types = kind === 'claim' ? CLAIM_T : DISPUTE_T;
  return { domain: domainC(), types, primaryType: kind === 'claim' ? 'Claim' : 'Dispute', value: { orderId: oid(order), deadline } };
}
// Check a signature. Returns the wallet that signed (the caller checks it is the right person).
export async function verifyOrderSig(order, kind, sig, deadline, payBy) {
  const now = Math.max(Math.floor(Date.now() / 1000), await chainNow());
  if (!Number.isInteger(deadline) || deadline < now + 60 || deadline > now + 14 * 86400) throw bad('This signature expired. Try again.', 'SIG');
  const t = await orderTypedData(order, kind, deadline, payBy);
  let who; try { who = ethers.verifyTypedData(t.domain, t.types, t.value, sig); } catch { throw bad('Bad signature.', 'SIG'); }
  return { who, plan: t };
}

// ---------- gasless withdraw (EIP-712). The user signs, the app key sends and pays the gas. ----------
const W_TYPES = { Withdraw: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }, { name: 'to', type: 'address' },
  { name: 'maxFee', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] };
const wDomain = () => ({ name: 'P2PEscrow', version: '1', chainId: config.evmChainId, verifyingContract: config.evmContract });
// The fee each withdraw was signed with, by wallet + nonce. The live cost can change between
// signing and sending; sending must use the exact fee the person signed, or the signature fails.
const signedFee = new Map();
async function checkWithdraw(asset, amount, to, signedKey) {
  let dest; try { dest = ethers.getAddress(String(to || '').trim()); } catch { throw bad('Wallet address looks wrong.'); }
  if (!/^\d+(\.\d{1,6})?$/.test(String(amount)) || Number(amount) <= 0) throw bad('Amount must be a number above 0.');
  const kept = signedKey && signedFee.get(signedKey);
  const feeStr = kept && Date.now() - kept.at < 3600 * 1000 ? kept.fee : await liveNetworkFee('withdraw');
  const fee = units(feeStr);
  if (units(amount) <= fee) throw bad(`The amount must be more than the ${feeStr} ${asset} network fee.`);
  return { dest, fee, feeStr };
}
export async function feeRecipient() { return get().base.feeRecipient(); }
// Which wallet the USDT leaves from: the one the person signs with (it must be one of theirs, with enough free USDT).
async function withdrawFrom(userId, asset, amount, from) {
  const { base } = get();
  let user;
  if (from) {
    try { user = ethers.getAddress(String(from)); } catch { throw bad('Wallet address looks wrong.'); }
    if (!(await ownsWallet(userId, user))) throw bad('This wallet is not linked to your account. Link it first (Profile, My wallets).', 'NOT_LINKED');
  } else user = await addrOf(userId);
  const free = await base.available(tokenOf(asset), user);
  if (free < units(amount)) {
    throw bad(`This wallet (${user.slice(0, 6)}…${user.slice(-4)}) has only ${Number(human(free)).toFixed(2)} ${asset} free. In your wallet app, switch to the wallet that has the ${asset}, then try again.`, 'WALLET_SHORT');
  }
  return user;
}
export async function withdrawPrep(userId, asset, amount, to, from) {
  const { base } = get();
  const { dest, fee, feeStr } = await checkWithdraw(asset, amount, to);
  const user = await withdrawFrom(userId, asset, amount, from);
  const nonce = await base.nonces(user);
  const now = Date.now();
  for (const [k, v] of signedFee) if (now - v.at > 3600 * 1000) signedFee.delete(k);
  signedFee.set(user.toLowerCase() + ':' + nonce.toString(), { fee: feeStr, at: now });
  const deadline = Math.floor(Date.now() / 1000) + 15 * 60;
  return { domain: wDomain(), types: W_TYPES, primaryType: 'Withdraw', fee: feeStr,
    value: { token: tokenOf(asset), amount: units(amount).toString(), to: dest, maxFee: fee.toString(), nonce: nonce.toString(), deadline } };
}
export async function relayWithdraw(userId, asset, amount, to, deadline, signature, from) {
  const { op, base } = get();
  const user = await withdrawFrom(userId, asset, amount, from);
  const signedKey = user.toLowerCase() + ':' + (await base.nonces(user)).toString();
  const { dest, fee, feeStr } = await checkWithdraw(asset, amount, to, signedKey);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(deadline) || deadline < now || deadline > now + 3600) throw bad('This withdraw request expired. Try again.');
  const free = (await q('SELECT available FROM wallet_balances WHERE user_id=$1 AND asset=$2', [userId, asset])).rows[0]?.available || '0';
  if (units(free) < units(amount)) throw bad('Not enough balance.');
  const value = { token: tokenOf(asset), amount: units(amount), to: dest, maxFee: fee, nonce: await base.nonces(user), deadline };
  let who; try { who = ethers.verifyTypedData(wDomain(), W_TYPES, value, signature); } catch { throw bad('Bad signature.', 'SIG'); }
  if (who.toLowerCase() !== user.toLowerCase()) throw bad('The signature does not match this wallet.', 'SIG');
  const sg = ethers.Signature.from(signature);
  const txHash = await send(op, 'withdrawWithSig', user, value.token, value.amount, dest, fee, fee, BigInt(deadline), sg.v, sg.r, sg.s);
  return { txHash, fee: feeStr, receive: human(value.amount - fee) };
}

// ---------- order moves (safe to repeat) ----------
export const adapter = {
  async lock(order) {
    const { op } = get();
    if (kindC) return lockC(order);
    const co = await chainOrder(order);
    if (co.status === LOCKED) {
      await q('UPDATE orders SET seller_addr=$2, buyer_addr=$3 WHERE id=$1 AND seller_addr IS NULL', [order.id, co.seller, co.buyer]);
      return { txHash: 'chain:already-locked' };
    }
    if (co.status !== 0n) throw new Error('Order is already finished on chain');
    const ad = (await q('SELECT side, lock_mode, wallet_addr FROM ads WHERE id=$1', [order.ad_id])).rows[0];
    // fromReserved: only normal SELL ads hold a reserve (under the wallet the ad was posted with).
    // Buy ads and lock-on-match ads lock from the free deposit of one of the seller's wallets.
    const fromReserved = ad.side === 'SELL' && ad.lock_mode !== 'MATCH';
    const total = human(units(order.amount) + units(order.fee_amount));
    const seller = fromReserved ? (ad.wallet_addr || await addrOf(order.seller_id))
      : (await sellerWalletFor(order.seller_id, order.asset, total)) || await addrOf(order.seller_id);
    const buyer = await buyerAddr(order);
    const txHash = await send(op, 'lock', oid(order), seller, buyer,
      // The chain pays the buyer "amount" and the fee wallet "fee". The buyer's lock fee moves from one to the other.
      tokenOf(order.asset), units(order.amount) - units(order.lock_fee || '0'), units(order.fee_amount) + units(order.lock_fee || '0'), fromReserved);
    await q('UPDATE orders SET seller_addr=$2, buyer_addr=$3 WHERE id=$1', [order.id, seller, buyer]);
    return { txHash };
  },

  // Buyer pressed "I paid". After this the app key can no longer cancel the order on chain.
  async claimed(order) {
    const { op } = get();
    const o = await chainOrder(order);
    if (kindC) {
      if (o.status !== LOCKED || o.claimedAt > 0n) return true;
      if (!order.claim_sig) throw new Error('No buyer signature for "I paid"');
      const s = ethers.Signature.from(order.claim_sig);
      await send(op, 'claimWithSig', oid(order), BigInt(order.claim_deadline), s.v, s.r, s.s);
      return true;
    }
    if (o.status === LOCKED && !o.claimed) await send(op, 'markClaimed', oid(order));
  },

  async release(order) {
    const { op, arb } = get();
    const o = await chainOrder(order);
    if (o.status === RELEASED) return { txHash: 'chain:already-released' };
    if (o.status !== LOCKED) throw new Error('Order is not locked on chain');
    // Option C: the deadline passed with no dispute. Anyone may finish; the money can only go to the buyer.
    if (kindC && order.release_by === 'DEADLINE') return { txHash: await send(op, 'finish', oid(order)) };
    if (order.release_sig && Number(order.release_deadline) > Math.floor(Date.now() / 1000)) {
      const s = ethers.Signature.from(order.release_sig);
      return { txHash: await send(op, 'releaseWithSig', oid(order), BigInt(order.release_deadline), s.v, s.r, s.s) };
    }
    if (arb) return { txHash: await send(arb, 'release', oid(order)) };
    // No signature and no arbiter key here: an arbiter can call release() from their own wallet.
    // The worker will see it on chain and finish the order in the database.
    throw new Error('Waiting for the seller signature or an arbiter release');
  },

  async refund(order) {
    const { op, arb } = get();
    const o = await chainOrder(order);
    if (o.status === REFUNDED) return { txHash: 'chain:already-refunded' };
    if (o.status !== LOCKED) throw new Error('Order is not locked on chain');
    if (order.refund_reason !== 'DISPUTE_SELLER_WINS') return { txHash: await send(op, 'refund', oid(order), false) };
    if (arb) return { txHash: await send(arb, 'refund', oid(order), false) };
    throw new Error('Waiting for an arbiter refund');
  },

  // Option C: open a dispute on the chain with the signature of the person who opens it.
  async dispute(order, sig, deadline) {
    const { op } = get();
    if (!kindC) return null;
    const o = await chainOrder(order);
    if (o.disputed) return 'chain:already-disputed';
    const s = ethers.Signature.from(sig);
    return send(op, 'disputeWithSig', oid(order), BigInt(deadline), s.v, s.r, s.s);
  },

  // Keep chain "reserved" equal to the open SELL ads' reserve in the database.
  // One reserve per wallet: each SELL ad holds its USDT under the wallet it was posted with.
  async syncReserve(userId, asset) {
    const { op, base } = get();
    // A lock in flight is using the reserve right now. Try again later.
    if ((await q(`SELECT 1 FROM orders o JOIN ads a ON a.id=o.ad_id WHERE o.seller_id=$1 AND o.asset=$2 AND o.state='ORDER_CREATED'
                    AND a.side='SELL' AND a.lock_mode='NOW' LIMIT 1`, [userId, asset])).rowCount) return;
    const rows = (await q(
      `SELECT COALESCE(a.wallet_addr, u.wallet_addr) AS addr,
              COALESCE(SUM(a.reserved) FILTER (WHERE a.status<>'CLOSED'),0)::text AS s
         FROM ads a JOIN users u ON u.id=a.user_id
        WHERE a.user_id=$1 AND a.asset=$2 AND a.side='SELL'
        GROUP BY 1`, [userId, asset])).rows;
    const token = tokenOf(asset);
    for (const r of rows) {
      if (!r.addr) continue;
      const target = units(r.s);
      const cur = await base.reserved(token, r.addr);
      if (target > cur) await send(op, 'reserve', r.addr, token, target - cur);
      else if (target < cur) await send(op, 'unreserve', r.addr, token, cur - target);
    }
  },

  async syncAllReserves() {
    for (const r of (await q(`SELECT DISTINCT user_id, asset FROM ads WHERE side='SELL'`)).rows) {
      try { await this.syncReserve(r.user_id, r.asset); } catch (e) { console.error('reserve sync', r.user_id, e.message); }
    }
  },

  // Reading the chain and keeping reserves right are separate jobs: one failing must not stop the other.
  async tick() {
    let err = null;
    try { await scanChain(); } catch (e) { err = e; }
    await this.syncAllReserves();
    if (err) throw err;
  },
};

// Option C lock: only with the seller's signature on this exact order.
async function lockC(order) {
  const { op } = get();
  const co = await chainOrder(order);
  if (co.status === LOCKED) {
    await q('UPDATE orders SET seller_addr=$2, buyer_addr=$3 WHERE id=$1', [order.id, co.seller, co.buyer]);
    return { txHash: 'chain:already-locked' };
  }
  if (co.status !== 0n) throw new Error('Order is already finished on chain');
  if (!order.lock_sig) throw new Error('Waiting for the seller to sign the lock');
  const p = await lockPlan(order);
  const s = ethers.Signature.from(order.lock_sig);
  const txHash = await send(op, 'lockWithSig', oid(order), p.seller, p.buyer, p.token, p.amount, p.fee, p.fromReserved,
    BigInt(order.lock_pay_by), BigInt(order.lock_deadline), s.serialized);
  await q('UPDATE orders SET seller_addr=$2, buyer_addr=$3 WHERE id=$1', [order.id, p.seller, p.buyer]);
  return { txHash };
}

// ---------- deposits and withdrawals ----------
const getState = async (k) => (await q('SELECT value FROM chain_state WHERE key=$1', [k])).rows[0]?.value;
const setState = (k, v) => q(`INSERT INTO chain_state (key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2`, [k, String(v)]);

// For the owner dashboard: is the contract healthy, does the app wallet have gas, how much fee is waiting.
export async function chainStatus() {
  const { provider, operator, base, tokens } = get();
  const [owner, op, arb, feeTo, paused, eth] = await Promise.all([base.owner(), base.operator(), base.arbiter(), base.feeRecipient(), base.paused(), provider.getBalance(operator.address)]);
  const fees = {};
  for (const [asset, t] of Object.entries(tokens)) fees[asset] = human(await base.available(t, feeTo));
  const ethLeft = Number(ethers.formatEther(eth));
  const optC = kindC ? { option_c: true, deposit_cap: Object.fromEntries(await Promise.all(Object.entries(tokens).map(async ([k, t]) => [k, human(await base.depositCap(t))]))), release_window_hours: windowSec / 3600, pending_arbiter: await base.pendingArbiter(), pending_arbiter_at: Number(await base.pendingArbiterAt()) } : { option_c: false };
  return { ...optC, chain_id: config.evmChainId, contract: config.evmContract, owner, arbiter: arb, fee_wallet: feeTo, paused,
    app_wallet: operator.address, app_wallet_matches: op.toLowerCase() === operator.address.toLowerCase(),
    app_wallet_eth: ethLeft.toFixed(6), app_wallet_low: ethLeft < 0.0008, fees_waiting: fees,
    explorer: (() => { const b = (CHAIN_INFO[config.escrowNetwork]?.explorer || {})[config.evmChainId]; return b ? b + '/address/' + config.evmContract : null; })() };
}

// Reading old blocks ("logs"): the Alchemy free plan only allows 10 blocks per request, and Arbitrum makes
// about 4 blocks a second. So logs are read from the free public Arbitrum server in big steps, one request
// for all 3 event kinds. If a server refuses, the step gets smaller, and at 10 blocks the main server is tried too.
const PUBLIC_LOGS = { 42161: 'https://arb1.arbitrum.io/rpc', 421614: 'https://sepolia-rollup.arbitrum.io/rpc', 56: 'https://bsc-rpc.publicnode.com' };
let logsProv = null, span = 2000;
function logReaders() {
  const { provider } = get();
  const url = config.evmLogsRpcUrl || PUBLIC_LOGS[config.evmChainId];
  if (!url || url === config.evmRpcUrl) return [provider];
  logsProv ||= new ethers.JsonRpcProvider(url, config.evmChainId, { staticNetwork: true, cacheTimeout: -1 });
  return [logsProv, provider];
}
async function readLogs(from, to) {
  const { base } = get();
  const topics = [['Deposited', 'Withdrawn', 'WithdrawFee'].map((n) => base.interface.getEvent(n).topicHash)];
  const filter = { address: config.evmContract, topics, fromBlock: from, toBlock: to };
  let last;
  for (const [i, p] of logReaders().entries()) {
    if (i > 0 && to - from > 9) break; // the main (Alchemy) server only for small steps
    try { return await p.getLogs(filter); } catch (e) { last = e; }
  }
  throw last;
}

export async function scanChain() {
  const { provider, base, assetOf } = get();
  const head = await provider.getBlockNumber();
  const safe = head - config.evmConfirmations;
  // One "last block read" per network and contract: moving to another chain starts from that chain's EVM_START_BLOCK.
  const key = `last_block:${config.evmChainId}:${String(config.evmContract).toLowerCase()}`;
  let last = await getState(key);
  if (last === undefined && config.evmChainId === 42161) last = await getState('last_block'); // before this change: one key, Arbitrum
  let from = last === undefined ? config.evmStartBlock : Number(last) + 1;
  for (let steps = 0; from <= safe && steps < 40; steps++) {
    const to = Math.min(from + span - 1, safe);
    let raw;
    try { raw = await readLogs(from, to); }
    catch (e) {
      if (span > 10) { span = Math.max(10, Math.floor(span / 4)); continue; } // smaller step, try again
      throw e;
    }
    if (span < 2000 && to - from + 1 === span) span = Math.min(2000, span * 2); // it worked: bigger steps again
    const logs = raw.map((l) => { const p = base.interface.parseLog(l); return p && { name: p.name, args: p.args, transactionHash: l.transactionHash, index: l.index, blockNumber: l.blockNumber }; }).filter(Boolean);
    const feeTo = logs.some((l) => l.name === 'WithdrawFee') ? await base.feeRecipient() : null;
    for (const l of logs) {
      const token = l.args.token.toLowerCase();
      if (!assetOf[token]) continue; // a token we do not trade
      // A gasless withdraw fee stays in the contract, credited to feeRecipient (the platform account).
      const isFee = l.name === 'WithdrawFee';
      if (isFee && l.args.fee === 0n) continue;
      await q(
        `INSERT INTO chain_events (tx_hash, log_index, block_number, kind, token, address, amount)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        [l.transactionHash, l.index, l.blockNumber, isFee || l.name === 'Deposited' ? 'DEPOSIT' : 'WITHDRAW', token,
          isFee ? feeTo : l.args.user, human(isFee ? l.args.fee : l.args.amount)]);
    }
    await setState(key, to);
    from = to + 1;
  }
  return applyEvents();
}

// Credit or debit the user whose linked wallet matches. Events for unknown wallets wait.
export async function applyEvents() {
  const { assetOf } = get();
  let n = 0;
  for (const e of (await q('SELECT * FROM chain_events WHERE NOT applied ORDER BY block_number, log_index')).rows) {
    const u = (await q(`SELECT user_id AS id FROM user_wallets WHERE lower(addr)=lower($1)
                        UNION SELECT id FROM users WHERE lower(wallet_addr)=lower($1) LIMIT 1`, [e.address])).rows[0];
    if (!u) continue;
    try {
      await tx(async (c) => {
        const fresh = (await c.query('SELECT applied FROM chain_events WHERE id=$1 FOR UPDATE', [e.id])).rows[0];
        if (fresh.applied) return;
        const asset = assetOf[e.token];
        if (e.kind === 'DEPOSIT') await wallet.credit(c, u.id, asset, e.amount);
        else await wallet.debit(c, u.id, asset, e.amount);
        await c.query('UPDATE chain_events SET applied=true, error=NULL WHERE id=$1', [e.id]);
        n++;
      });
    } catch (err) {
      await q('UPDATE chain_events SET error=$2 WHERE id=$1', [e.id, err.message]);
      console.error('chain event not applied', e.id, err.message);
    }
  }
  return n;
}

// ---------- books check ----------
// For each asset: tokens held by the contract must equal everything the database says users own.
export async function reconcile() {
  const { provider, tokens } = get();
  const out = [];
  for (const [asset, t] of Object.entries(tokens)) {
    const chain = await new ethers.Contract(t, ERC20, provider).balanceOf(config.evmContract);
    const db = (await q(`SELECT COALESCE(SUM(available + locked),0)::text AS s FROM wallet_balances WHERE asset=$1`, [asset])).rows[0].s;
    const pending = (await q(`SELECT COUNT(*)::int AS n FROM chain_events WHERE NOT applied`)).rows[0].n;
    out.push({ asset, chain: human(chain), db, ok: units(db) === chain, unapplied_events: pending });
  }
  return out;
}

// One small gift of gas: a checked person's wallet with no gas coin gets a tiny amount (GAS_DRIP_BNB) from the app wallet,
// so the Deposit (allow + send) works the first time. It costs the app a fraction of a cent on BNB Chain.
export async function dripGas(addr, amount) {
  const { provider, operator } = get();
  const want = ethers.parseEther(String(amount));
  const have = await provider.getBalance(addr);
  if (have >= want) return { sent: false, reason: 'HAS_GAS' };
  const mine = await provider.getBalance(operator.address);
  if (mine < ethers.parseEther('0.003')) return { sent: false, reason: 'APP_LOW' }; // keep enough for locks and releases
  const tx = await operator.sendTransaction({ to: addr, value: want - have });
  await tx.wait(1);
  return { sent: true, tx: tx.hash };
}
