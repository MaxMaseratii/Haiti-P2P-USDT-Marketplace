import * as providers from './providers.js';
import * as links from './links.js';
import crypto from 'node:crypto';
import { tx, q } from '../db.js';
import { config, isMock, isMockSms } from '../config.js';
import { escrow } from '../escrow.js';
import * as biz from './entrepreneur.js';
import { bad, conflict, forbidden, notFound } from '../errors.js';
import * as wallet from './wallet.js';
import { checkUserCanTrade } from './limits.js';
import { banAndBlock } from './users.js';
import * as referrals from './referrals.js';
import * as reservations from './reservations.js';
import * as evm from '../escrow-evm.js';
import * as notes from './notes.js';
import { matchBan } from './ads.js';
import * as cover from './cover.js';
import { NETWORKS } from '../networks.js';

const mins = (m) => new Date(Date.now() + m * 60000);
const hours = (h) => new Date(Date.now() + h * 3600000);
const FINAL = ['COMPLETED', 'REFUNDED', 'CANCELLED_TIMEOUT'];
export const isFinal = (s) => FINAL.includes(s);

// ---------- state change helper (the DB trigger checks the move is legal and logs it) ----------
export async function setState(c, id, from, to, { actor = null, note = null, set = {} } = {}) {
  await c.query(`SELECT set_config('app.actor',$1,true), set_config('app.note',$2,true)`, [actor || '', note || '']);
  const cols = Object.keys(set);
  const sets = ['state=$3', ...cols.map((k, i) => `${k}=$${i + 4}`)];
  const r = await c.query(
    `UPDATE orders SET ${sets.join(', ')} WHERE id=$1 AND state = ANY($2::order_state[]) RETURNING *`,
    [id, Array.isArray(from) ? from : [from], to, ...cols.map((k) => set[k])]);
  if (!r.rowCount) throw conflict('The order changed. Reload and try again.', 'STATE_CHANGED');
  if (to === 'REFUNDED' || to === 'CANCELLED_TIMEOUT') await referrals.giveBackCredit(c, r.rows[0]);
  return r.rows[0];
}

async function lockOrder(c, id) {
  const o = (await c.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id])).rows[0];
  if (!o) throw notFound('Order not found.');
  return o;
}

// ---------- create ----------
export async function createOrder(user, { ad_id, amount, payment_method_id, pay_type, lock_minutes, payout_where }) {
  if (!/^\d{1,10}(\.\d{1,6})?$/.test(String(amount)) || Number(amount) <= 0) throw bad('Amount must be a number above 0 (at most 6 decimals).');
  if (!/^[0-9a-f-]{36}$/i.test(String(ad_id || ''))) throw conflict('This ad is not available.', 'AD_GONE');
  const amt = String(amount);

  const orderId = await tx(async (c) => {
    const ad = (await c.query('SELECT * FROM ads WHERE id=$1 FOR UPDATE', [ad_id])).rows[0];
    if (!ad || ad.status !== 'ACTIVE') throw conflict('This ad is not available.', 'AD_GONE');
    if (ad.user_id === user.id) throw bad('You cannot trade with your own ad.');
    const owner = (await c.query('SELECT * FROM users WHERE id=$1', [ad.user_id])).rows[0];
    if (owner.banned || (owner.suspended_until && new Date(owner.suspended_until) > new Date()))
      throw conflict('This ad is not available.', 'AD_GONE');
    // A new Resevwa Goud offer: Entrepreneurs first, then everyone.
    if (ad.public_at && new Date(ad.public_at) > new Date() && !(await biz.state(user, c)).active)
      throw forbidden('Entrepreneurs see this offer first. It opens to everyone at ' + new Date(ad.public_at).toISOString().slice(11, 16) + ' (UTC).', 'FIRST_LOOK');
    // A person's buy ad (no Entrepreneur account) is filled by Entrepreneurs only.
    if (ad.personal && !biz.isEntrepreneur(user)) throw forbidden('This buy ad is for Entrepreneurs to fill. Open an Entrepreneur account to sell USDT to it.', 'ENTREPRENEUR_SELLERS');
    // People outside Haiti send gourdes home; they do not buy USDT here, unless they open an Entrepreneur account.
    if (user.book === 'DIASPORA' && ad.side === 'SELL' && !biz.isEntrepreneur(user)) throw forbidden('People outside Haiti use Resevwa Goud to send gourdes home. To buy USDT too, open an Entrepreneur account.', 'SELL_ONLY');

    // The owner is away (Offline): nobody can order, but people can reserve and are told when the owner is back.
    if (reservations.isOffline(owner)) throw conflict('The seller is offline until ' + new Date(owner.away_until).toISOString().slice(0, 16).replace('T', ' ') + ' (UTC). You can reserve now and we tell you when they are online.', 'OWNER_OFFLINE');
    // Amounts other people reserved are kept for them.
    const reservedOthers = await reservations.reservedByOthers(c, ad.id, user.id);
    if (reservedOthers > 0 && Number(amount) > Number(ad.remaining) - reservedOthers + 1e-9)
      throw bad(`${reservedOthers} ${ad.asset} of this ad is reserved by others for now. You can take up to ${Math.max(0, Number(ad.remaining) - reservedOthers)} ${ad.asset}.`, 'RESERVED');

    const sellerId = ad.side === 'SELL' ? ad.user_id : user.id;
    const buyerId = ad.side === 'SELL' ? user.id : ad.user_id;

    if (Number(amt) > Number(ad.remaining)) throw bad('Not enough left in this ad.', 'TOO_BIG');
    const total = (await c.query('SELECT round($1::numeric * $2::numeric, 2)::text AS t', [amt, ad.price_htg])).rows[0].t;
    // Taking everything that is left is always allowed, even below the minimum (so an ad never gets stuck).
    const takesAll = Number(amt) === Number(ad.remaining);
    // The owner can say "all at once": one person must take everything that is left (no split, no limits to check).
    if (ad.allow_split === false) {
      if (!takesAll) throw bad(`This ad is sold all at once. Take all ${Number(ad.remaining)} ${ad.asset}.`, 'NO_SPLIT');
    } else if ((Number(total) < Number(ad.min_order_htg) && !takesAll) || Number(total) > Number(ad.max_order_htg))
      throw bad(`Order must be between ${ad.min_order_htg} and ${ad.max_order_htg} HTG.`, 'RANGE');
    // The buyer pays the real network cost of locking and releasing (a set LOCK_FEE_USDT replaces it), twice:
    // one part pays this order, the other goes into the cover fund for sellers whose buyer does not pay.
    // It comes out of the USDT they get. It is not a flat fee, so a small resale can still profit.
    const bf = await cover.buyerFee();
    const lockFee = bf.total, coverFee = bf.cover;
    if (Number(amt) <= Number(lockFee) * 2) throw bad(`Order is too small. The buyer lock fee is ${Number(lockFee)} ${ad.asset}.`, 'RANGE');

    // Payment account the buyer will pay into.
    const accepted = ad.pay_types || [ad.pay_type];
    let pmId = ad.payment_method_id;
    if (ad.side === 'SELL') {
      // The buyer picks how to pay (MonCash, NatCash or bank) among the seller's accounts on this ad.
      const ids = ad.pay_methods || [ad.payment_method_id];
      const pms = (await c.query('SELECT id, type FROM payment_methods WHERE id = ANY($1::uuid[]) AND verified AND active', [ids])).rows;
      const pick = pay_type ? pms.find((p) => p.type === pay_type) : pms.find((p) => p.id === ad.payment_method_id) || pms[0];
      if (!pick) throw bad(pay_type ? `This seller does not take ${pay_type}.` : 'This ad has no payment account.');
      pmId = pick.id;
    } else {
      const ok = await links.usableAccountIds(c, user.id);
      const pm = ok.includes(payment_method_id) ? (await c.query('SELECT * FROM payment_methods WHERE id=$1', [payment_method_id])).rows[0] : null;
      if (!pm || !pm.active) throw bad('Pick the payment account where you want to be paid.');
      if (!pm.verified) throw forbidden('That payment account is not verified. The name must match your ID.');
      if (!accepted.includes(pm.type)) throw bad(`This buyer pays by ${accepted.join(', ')}.`);
      pmId = pm.id;
    }

    const buyer = buyerId === user.id ? user : owner;
    const seller = sellerId === user.id ? user : owner;
    // A buyer who left too many orders unpaid cannot buy for a while.
    const paused = cover.pausedUntil((await c.query('SELECT buyer_blocked_until FROM users WHERE id=$1', [buyerId])).rows[0]);
    if (paused) {
      if (buyerId !== user.id) throw conflict('This ad is not available.', 'AD_GONE');
      throw forbidden(`You did not pay ${config.buyerStrikeMax} orders in ${config.buyerStrikeHours} hours. You can buy again at ${paused.toISOString().slice(0, 16).replace('T', ' ')} (UTC).`, 'BUYER_PAUSED');
    }
    // Real chain: the released USDT lands on the buyer's own signed wallet (see escrow-evm buyerAddr).
    // The seller of a lock-on-match ad may connect later, when locking (sellerLock checks it).
    const matchAd = ad.side === 'SELL' && ad.lock_mode === 'MATCH';
    if (!isMock() && !buyer.wallet_addr)
      throw bad(buyer.id === user.id ? 'Connect your wallet first: the USDT goes to your own wallet. Binance Wallet works. It takes one minute.' : 'This buyer cannot trade right now. Try another ad.', buyer.id === user.id ? 'BUYER_WALLET' : 'AD_GONE');
    if (!isMock() && !seller.wallet_addr && !matchAd)
      throw bad(seller.id === user.id ? 'Connect your wallet first (Deposit page).' : 'This seller cannot trade right now. Try another ad.', seller.id === user.id ? 'WALLET' : 'AD_GONE');
    await checkUserCanTrade(c, buyer, Number(total), { asSeller: false, amount: amt });
    await checkUserCanTrade(c, seller, Number(total), { asSeller: true, amount: amt });

    // Fee comes from the seller, in USDT/USDC. The last order of an ad takes the leftover reserve.
    const isLast = amt === ad.remaining || Number(amt) === Number(ad.remaining);
    // Lock-on-match SELL ads hold nothing yet: the seller locks per order, like a buy ad.
    const match = ad.side === 'SELL' && ad.lock_mode === 'MATCH';
    // Option C: the seller signs every lock, so every order waits for the seller like a lock-on-match order.
    const sellerSigns = match || evm.optionC();
    let lockMin = sellerSigns ? config.matchLockMin : config.lockTimeoutMin;
    // The buyer picks the time. An old page that sends nothing gets the default.
    if (sellerSigns && lock_minutes != null && lock_minutes !== '') {
      const n = Number(lock_minutes);
      if (![15, 30, 60, 120].includes(n)) throw bad('Choose how long the seller has to put the USDT on hold: 15, 30, 60 or 120 minutes.');
      lockMin = n;
    }
    let where = String(payout_where || '').trim().slice(0, 160);
    if (!where && ad.side === 'BUY') {
      const recv = (await c.query('SELECT binance_uid, payout_addr, payout_network FROM users WHERE id=$1', [buyerId])).rows[0] || {};
      where = [recv.binance_uid ? 'Binance UID: ' + recv.binance_uid : '', recv.payout_addr ? (NETWORKS[recv.payout_network]?.label || recv.payout_network || 'Address') + ': ' + recv.payout_addr : ''].filter(Boolean).join(' · ').slice(0, 160);
    }
    // Optional: where the buyer wants to send the USDT after it arrives in their wallet (shown with a "send" button).
    let fee;
    if (ad.side === 'SELL' && !match && isLast) {
      fee = (await c.query('SELECT ($1::numeric - $2::numeric)::text AS f', [ad.reserved, amt])).rows[0].f;
    } else {
      // A Resevwa Goud taken in parts: each part pays its 0.5%. The flat part is held back and
      // comes out with the last part (that one takes everything still reserved).
      const flatNow = ad.sender && ad.allow_split !== false && ad.side === 'SELL' && !match ? 0 : (ad.flat_fee || 0);
      fee = (await c.query('SELECT (trunc($1::numeric * $2::numeric, 6) + COALESCE($3::numeric, 0))::text AS f', [amt, ad.fee_rate, flatNow])).rows[0].f;
    }
    // OWNER_NO_FEE=on: the owner pays no platform fee when he is the seller (his own ads, his own test trades).
    if (config.ownerNoFee && (await c.query('SELECT role FROM users WHERE id=$1', [sellerId])).rows[0]?.role === 'ADMIN' && !(ad.side === 'SELL' && !match && isLast)) fee = '0';
    if (Number(fee) < 0) throw conflict('Ad reserve is off. Contact support.', 'RESERVE');
    // Affiliate credit pays the seller fee: the order simply has a lower fee.
    const creditUsed = await referrals.useCredit(c, sellerId, fee);
    if (Number(creditUsed) > 0) fee = (await c.query('SELECT ($1::numeric - $2::numeric)::text AS f', [fee, creditUsed])).rows[0].f;
    // Entrepreneur month: after the free month and a first deal, it is taken from the next purchase (inside the lock fee).
    let bizFee = '0', lockFeeAll = lockFee;
    if (biz.isEntrepreneur(buyer)) {
      const bs = await biz.state(buyer, c);
      const pending = (await c.query(`SELECT 1 FROM orders WHERE buyer_id=$1 AND biz_fee > 0 AND state <> ALL($2::order_state[])`, [buyerId, FINAL])).rowCount;
      if (bs.owes && !pending && Number(amt) > Number(lockFee) + Number(biz.monthFee(buyer)) * 2) {
        bizFee = String(biz.monthFee(buyer));
        lockFeeAll = (await c.query('SELECT ($1::numeric + $2::numeric)::text AS f', [lockFee, bizFee])).rows[0].f;
      }
    }

    if (match) {
      // The seller locks after the buyer orders (they may still need to deposit). Nothing to check yet.
      if (await matchBan(sellerId, c)) throw conflict('This ad is not available.', 'AD_GONE');
    } else if (ad.side === 'SELL') {
      const ok = await c.query(`SELECT ($1::numeric + $2::numeric <= $3::numeric) AS ok`, [amt, fee, ad.reserved]);
      if (!ok.rows[0].ok) throw conflict('Ad reserve is too low. Contact support.', 'RESERVE');
    } else {
      const need = (await c.query('SELECT ($1::numeric + $2::numeric)::text AS n', [amt, fee])).rows[0].n;
      const bal = await wallet.available(c, sellerId, ad.asset);
      if (Number(bal) < Number(need)) throw bad('Not enough balance to lock for this order.', 'BALANCE');
    }

    const ref = crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
    const o = (await c.query(
      `INSERT INTO orders (ad_id, buyer_id, seller_id, asset, amount, price_htg, total_htg, fee_amount,
                           payment_method_id, pay_reference, state_deadline, lock_fee, payout_where, fee_credit_used, biz_fee, cover_fee)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [ad.id, buyerId, sellerId, ad.asset, amt, ad.price_htg, total, fee, pmId, ref, mins(lockMin), lockFeeAll, where || null, creditUsed, bizFee, coverFee])).rows[0];

    await reservations.use(c, ad.id, user.id, o.id);
    const newRemaining = (await c.query('SELECT ($1::numeric - $2::numeric)::text AS r', [ad.remaining, amt])).rows[0].r;
    await c.query(
      `UPDATE ads SET remaining=$2::numeric,
              reserved = CASE WHEN side='SELL' AND lock_mode='NOW' THEN reserved - ($3::numeric + $4::numeric) ELSE reserved END,
              status = CASE WHEN $2::numeric = 0 THEN 'SOLD_OUT'::ad_status ELSE status END
       WHERE id=$1`, [ad.id, newRemaining, amt, fee]);
    // The credit-paid part of the fee is not needed by this order: free it from the ad's reserve.
    if (Number(creditUsed) > 0 && ad.side === 'SELL' && !match) {
      await c.query('UPDATE ads SET reserved = reserved - $2::numeric WHERE id=$1', [ad.id, creditUsed]);
      await wallet.unlock(c, sellerId, ad.asset, creditUsed);
    }

    await c.query(`INSERT INTO escrow_txs (order_id, kind) VALUES ($1,'LOCK')`, [o.id]);
    await c.query(`INSERT INTO order_events (order_id, actor_id, note) VALUES ($1,$2,'Order created')`, [o.id, user.id]);
    if (match) {
      await c.query(`INSERT INTO chat_messages (order_id, sender_id, body) VALUES ($1,NULL,$2)`, [o.id,
        `The USDT is not on hold yet. The seller has ${lockMin} minutes, chosen by the buyer, to transfer it so it can be held. The buyer must not pay before the app says it is on hold. You do not both need to be here at the same time.`]);
    } else if (sellerSigns) {
      await c.query(`INSERT INTO chat_messages (order_id, sender_id, body) VALUES ($1,NULL,$2)`, [o.id,
        `The seller has ${lockMin} minutes to approve the lock in their own wallet. The buyer must not pay before the app says the ${ad.asset} is locked.`]);
    }
    return { id: o.id, match, sellerSigns, sellerId, asset: ad.asset, lockMin, creditUsed };
  });

  // Lock on the chain (or the mock). Then the order moves to AWAITING_PAYMENT.
  // Lock-on-match: lock now if the seller already has the balance; if not, tell the seller to lock.
  await confirmLock(orderId.id);
  // The credit-paid part left the ad's reserve: match it on the chain (after the lock, which takes from the reserve).
  if (Number(orderId.creditUsed) > 0) { try { await escrow.syncReserve(orderId.sellerId, orderId.asset); } catch (e) { console.error('reserve sync', e.message); } }
  const o = await getOrderRaw(orderId.id);
  if (orderId.match && o.state === 'ORDER_CREATED') {
    const need = (Number(o.amount) + Number(o.fee_amount)).toFixed(2);
    await notes.urgent(orderId.sellerId, 'MATCH_LOCK',
      `Someone is interested in ${Number(o.amount)} ${o.asset}. This money is not available yet. Please transfer ${need} ${o.asset} so it can be held. The buyer gave you ${orderId.lockMin} minutes.`, 'order/' + o.id);
  } else if (orderId.sellerSigns && o.state === 'ORDER_CREATED' && o.seller_id !== user.id) {
    await notes.urgent(orderId.sellerId, 'LOCK_SIGN',
      `A buyer wants ${Number(o.amount)} ${o.asset} from your ad. Open the order and approve the lock in your wallet within ${orderId.lockMin} minutes.`, 'order/' + o.id);
  }
  return o;
}

// The seller presses "Lock now": a lock-on-match ad (after a deposit, or to retry), or, with Option C, any order:
// the seller signs this exact lock in their own wallet and the app only sends it.
export async function sellerLock(user, orderId, { sig, deadline, pay_by } = {}) {
  const o = await getOrderRaw(orderId);
  if (!o || o.seller_id !== user.id) throw notFound('Order not found.');
  if (o.state !== 'ORDER_CREATED') throw conflict('This order is already locked or closed.', 'STATE');
  if (!isMock() && !user.wallet_addr) throw bad('Connect your wallet first (Binance Wallet works), then deposit the USDT and press Lock.', 'WALLET');
  const ad = (await q('SELECT side, lock_mode FROM ads WHERE id=$1', [o.ad_id])).rows[0];
  const fromReserve = ad.side === 'SELL' && ad.lock_mode !== 'MATCH';
  if (!fromReserve) {
    const need = Number(o.amount) + Number(o.fee_amount);
    const have = Number(await wallet.available({ query: (...a) => q(...a) }, user.id, o.asset));
    if (have < need) throw bad(`You need ${need.toFixed(2)} ${o.asset} available to lock. You have ${have.toFixed(2)}. Deposit ${(need - have).toFixed(2)} more, then press Lock again.`, 'BALANCE');
    // The contract keeps USDT per wallet: one of the seller's wallets must hold all of it.
    if (!isMock() && !(await evm.sellerWalletFor(user.id, o.asset, need.toFixed(6))))
      throw bad(`Your ${o.asset} is split between your wallets. One wallet must have ${need.toFixed(2)} ${o.asset}. Withdraw from one and deposit into the other, then press Lock again.`, 'WALLET_SPLIT');
  } else if (!evm.optionC()) throw conflict('This order locks by itself.', 'STATE');
  if (evm.optionC()) {
    if (isMock()) await q(`UPDATE orders SET lock_sig='mock', lock_deadline=$2 WHERE id=$1`, [orderId, Math.floor(Date.now() / 1000) + 3600]);
    else {
      if (!sig) throw bad('Approve the lock in your wallet.', 'SIG');
      // The pay-by time must leave the buyer the whole pay time (it came from our own typed data a moment ago).
      const payBy = Number(pay_by), now = await evm.chainNow();
      if (!Number.isInteger(payBy) || payBy < now + (config.payGraceMin + config.claimBufferMin + 5) * 60 || payBy > now + 6 * 3600)
        throw bad('This approval is too old. Press again.', 'SIG');
      const { who, plan } = await evm.verifyOrderSig(o, 'lock', sig, Number(deadline), payBy);
      if (who.toLowerCase() !== plan.signer.toLowerCase())
        throw bad(`Sign with the wallet that holds the ${o.asset}: ${plan.signer.slice(0, 6)}…${plan.signer.slice(-4)}.`, 'SIG');
      await q('UPDATE orders SET lock_sig=$2, lock_deadline=$3, seller_addr=$4, lock_pay_by=$5 WHERE id=$1', [orderId, sig, Number(deadline), plan.signer, payBy]);
    }
  }
  await confirmLock(orderId);
  const after = await getOrderRaw(orderId);
  if (after.state === 'ORDER_CREATED') throw conflict('The lock did not go through yet. Try again in a minute.', 'LOCK_PENDING');
  return after;
}

export async function confirmLock(orderId) {
  const o0 = (await q('SELECT * FROM orders WHERE id=$1', [orderId])).rows[0];
  if (!o0 || o0.state !== 'ORDER_CREATED') return;
  // Option C: nothing is locked without the seller's own signature.
  if (evm.optionC() && !o0.lock_sig) return;
  const ad0 = (await q('SELECT side, lock_mode FROM ads WHERE id=$1', [o0.ad_id])).rows[0];
  const match0 = ad0.side === 'SELL' && ad0.lock_mode === 'MATCH';
  if (match0) {
    // Lock-on-match: wait (until the deadline) for the seller to have the balance. No chain call before that.
    const need = Number(o0.amount) + Number(o0.fee_amount);
    const have = Number((await q('SELECT available FROM wallet_balances WHERE user_id=$1 AND asset=$2', [o0.seller_id, o0.asset])).rows[0]?.available || 0);
    if (have < need) return;
  }
  let txHash;
  try { ({ txHash } = await escrow.lock(o0)); }
  catch (e) { console.error('lock failed', orderId, e.message); await q(`UPDATE escrow_txs SET attempts = attempts + 1 WHERE order_id=$1 AND kind='LOCK'`, [orderId]); return; }

  await tx(async (c) => {
    const o = await lockOrder(c, orderId);
    if (o.state !== 'ORDER_CREATED') return;
    const ad = (await c.query('SELECT * FROM ads WHERE id=$1', [o.ad_id])).rows[0];
    if (ad.side === 'BUY' || ad.lock_mode === 'MATCH') {
      const need = (await c.query('SELECT ($1::numeric + $2::numeric)::text AS n', [o.amount, o.fee_amount])).rows[0].n;
      try { await wallet.lock(c, o.seller_id, o.asset, need); }
      catch {
        await c.query(`UPDATE escrow_txs SET status='FAILED' WHERE order_id=$1 AND kind='LOCK'`, [orderId]);
        await cancelNoLock(c, o, 'Seller balance too low to lock', ad.lock_mode === 'MATCH');
        return;
      }
    }
    await c.query(`UPDATE escrow_txs SET status='CONFIRMED', tx_hash=$2, confirmed_at=now() WHERE order_id=$1 AND kind='LOCK'`, [orderId, txHash]);
    // Option C on a chain: the buyer's pay time ends before the chain's pay-by time (grace + time to reach the chain).
    const payEnd = o.lock_pay_by ? new Date(Number(o.lock_pay_by) * 1000 - (config.payGraceMin + config.claimBufferMin) * 60000) : mins(config.payWindowMin);
    await setState(c, orderId, 'ORDER_CREATED', 'AWAITING_PAYMENT', { note: 'USDT locked', set: { state_deadline: payEnd } });
    if (ad.side === 'SELL' && ad.lock_mode === 'MATCH') {
      await notes.add(c, o.buyer_id, 'LOCKED', `The amount is available and on hold. Please send the gourdes by NatCash, MonCash or bank, the method on this order. Then confirm that you sent it. A photo of the receipt is optional.`, 'order/' + o.id);
      await c.query(`INSERT INTO chat_messages (order_id, sender_id, body) VALUES ($1,NULL,$2)`, [o.id, `The ${o.asset} is on hold. Buyer: send the gourdes now, then confirm you sent them.`]);
    }
  });
}

// ---------- put funds / ad stock back ----------
async function restoreAd(c, o, fundsLocked) {
  const ad = (await c.query('SELECT * FROM ads WHERE id=$1 FOR UPDATE', [o.ad_id])).rows[0];
  const back = (await c.query('SELECT ($1::numeric + $2::numeric)::text AS n', [o.amount, o.fee_amount])).rows[0].n;
  const adOpen = ad.status !== 'CLOSED';
  // Buy ads and lock-on-match sell ads lock per order; normal sell ads keep a reserve for the whole ad.
  const perOrder = ad.side === 'BUY' || ad.lock_mode === 'MATCH';
  if (adOpen) {
    await c.query(
      `UPDATE ads SET remaining = remaining + $2::numeric,
              reserved = CASE WHEN side='SELL' AND lock_mode='NOW' THEN reserved + $3::numeric ELSE reserved END,
              status = CASE WHEN status='SOLD_OUT' THEN 'ACTIVE'::ad_status ELSE status END
       WHERE id=$1`, [ad.id, o.amount, back]);
  }
  // SELL: if the ad is open, the money stays reserved for the ad. Otherwise it goes back to the seller.
  // BUY: money was locked per order, so it goes back to the seller.
  const toSeller = perOrder ? fundsLocked : !adOpen;
  if (toSeller) await wallet.unlock(c, o.seller_id, o.asset, back);
}

// `fault` = a lock-on-match seller did not lock for the buyer: it is marked on the order (and their profile),
// the buyer can leave a review, and too many misses pause their lock-on-match ads.
async function cancelNoLock(c, o, note, fault = false) {
  await restoreAd(c, o, false);
  await setState(c, o.id, 'ORDER_CREATED', 'CANCELLED_TIMEOUT', { note, set: fault ? { no_lock_fault: true } : {} });
  if (!fault) return;
  await notes.add(c, o.buyer_id, 'NO_LOCK', `The seller did not lock the ${o.asset} in time. The order is cancelled. You paid nothing. You can leave a review.`, 'order/' + o.id);
  await notes.add(c, o.seller_id, 'NO_LOCK', `You did not lock ${Number(o.amount)} ${o.asset} in time. The order is cancelled and it shows on your profile.`, 'order/' + o.id);
  if (await matchBan(o.seller_id, c)) {
    const r = await c.query(`UPDATE ads SET status='PAUSED' WHERE user_id=$1 AND side='SELL' AND lock_mode='MATCH' AND status='ACTIVE'`, [o.seller_id]);
    if (r.rowCount) await notes.add(c, o.seller_id, 'MATCH_PAUSED', `You missed ${config.matchStrikeMax} locks. Your lock-on-match ads are paused for ${config.matchBanDays} days. Ads that lock now still work.`, 'ads');
  }
}

// ---------- buyer actions ----------
export async function markPaid(user, orderId, { sig, deadline } = {}) {
  const C = evm.optionC();
  const o = await tx(async (c) => {
    const o = await lockOrder(c, orderId);
    if (o.buyer_id !== user.id) throw forbidden('Only the buyer can do this.');
    if (o.state !== 'AWAITING_PAYMENT') throw conflict('Order is not waiting for payment.', 'STATE');
    const limit = new Date(o.state_deadline).getTime() + config.payGraceMin * 60000;
    if (Date.now() > limit) throw conflict('Payment time is over.', 'LATE');
    // Option C: the buyer signs "I paid" in their own wallet. Then a deadline runs: if the seller neither releases
    // nor opens a dispute before it, the USDT goes to the buyer by itself.
    let set = { state_deadline: mins(config.sellerReplyMin), paid_at: new Date() };
    if (C) {
      if (!isMock()) {
        if (!sig) throw bad('Confirm "I have paid" in your wallet.', 'SIG');
        const { who } = await evm.verifyOrderSig(o, 'claim', sig, Number(deadline));
        if (!o.buyer_addr || who.toLowerCase() !== o.buyer_addr.toLowerCase()) throw bad('Sign with the wallet that receives the USDT on this order.', 'SIG');
      }
      const at = new Date(Date.now() + evm.releaseWindowSec() * 1000);
      set = { ...set, state_deadline: at, auto_release_at: at, claim_sig: isMock() ? 'mock' : sig, claim_deadline: isMock() ? null : Number(deadline) };
    }
    await setState(c, orderId, 'AWAITING_PAYMENT', 'PAID_CLAIMED', { actor: user.id, note: 'Buyer says paid', set });
    return (await c.query('SELECT * FROM orders WHERE id=$1', [orderId])).rows[0];
  });
  // Tell the chain, so the app key cannot cancel this order any more. If this fails the app still never
  // cancels a PAID order (the database blocks it). The contract rule is a second lock.
  try { await escrow.claimed(o); if (C) await q('UPDATE orders SET claimed_chain=true WHERE id=$1', [orderId]); }
  catch (e) { console.error('claim on chain failed', orderId, e.message); }
  // Paid into a linked account? Ask its owner to check and confirm.
  try { await links.notifyMember(o); } catch (e) { console.error('link notify failed', e.message); }
  try {
    await notes.urgent(o.seller_id, 'PAID', C
      ? `The buyer confirmed the gourdes were sent. Check NatCash, MonCash or the bank, then release. If the money did not arrive, open a dispute before ${new Date(o.auto_release_at).toISOString().slice(0, 16).replace('T', ' ')} (UTC): after that the USDT goes to the buyer by itself.`
      : `The buyer confirmed the gourdes were sent. Check NatCash, MonCash or the bank. When you confirm you received them, the USDT on hold is released.`, 'order/' + o.id);
  } catch (e) { console.error('paid note failed', e.message); }
  delete o.receiver_token_hash;
  return o;
}

export async function buyerCancel(user, orderId) {
  await tx(async (c) => {
    const o = await lockOrder(c, orderId);
    if (o.buyer_id !== user.id) throw forbidden('Only the buyer can cancel. Sellers cannot cancel.');
    // Lock on match: the buyer may stop waiting before the seller locks. Nothing was locked, nothing to return.
    if (o.state === 'ORDER_CREATED') {
      const ad = (await c.query('SELECT lock_mode FROM ads WHERE id=$1', [o.ad_id])).rows[0];
      if (ad?.lock_mode !== 'MATCH') throw conflict('The USDT is being locked. Try again in a moment.', 'STATE');
      await cancelNoLock(c, o, 'Buyer cancelled before the seller locked');
      await notes.add(c, o.seller_id, 'BUYER_LEFT', `The buyer cancelled the ${Number(o.amount)} ${o.asset} order before you locked. No penalty.`, 'order/' + o.id);
      return;
    }
    if (o.state !== 'AWAITING_PAYMENT') throw conflict('You can only cancel before you press "I paid".', 'STATE');
    await beginRefund(c, o, 'BUYER_CANCEL', user.id, 'Buyer cancelled');
    await cover.noShow(c, o, 'You cancelled after the USDT was locked.');
    return true;
  }).then((refund) => refund && confirmRefund(orderId));
  return getOrderRaw(orderId);
}

// ---------- seller action ----------
export async function sellerConfirm(user, orderId, { sig, deadline } = {}) {
  await tx(async (c) => {
    const o = await lockOrder(c, orderId);
    if (o.seller_id !== user.id) throw forbidden('Only the seller can confirm.');
    if (o.state !== 'PAID_CLAIMED') throw conflict('Nothing to confirm yet.', 'STATE');
    let extra = {};
    if (!isMock()) {
      // On a real chain the seller approves the release with a wallet signature (no gas needed).
      if (sig) {
        // The wallet the order was locked with signs, even if the seller uses another wallet now.
        evm.verifyReleaseSig(o, await evm.orderSeller(o), sig, Number(deadline));
        extra = { release_sig: sig, release_deadline: Number(deadline) };
      } else if (!config.arbiterKey) throw bad('Sign the release with your wallet.', 'SIG');
    }
    await beginRelease(c, o, user.id, 'Seller confirmed money received', extra);
  });
  await confirmRelease(orderId);
  return getOrderRaw(orderId);
}

// ---------- release / refund ----------
export async function beginRelease(c, o, actor, note, extra = {}) {
  await setState(c, o.id, ['PAID_CLAIMED', 'DISPUTED'], 'RELEASING', { actor, note, set: { state_deadline: null, ...extra } });
  await c.query(`INSERT INTO escrow_txs (order_id, kind) VALUES ($1,'RELEASE')`, [o.id]);
}

export async function beginRefund(c, o, reason, actor, note) {
  await setState(c, o.id, ['AWAITING_PAYMENT', 'DISPUTED'], 'REFUNDING', {
    actor, note, set: { refund_reason: reason, state_deadline: null } });
  await c.query(`INSERT INTO escrow_txs (order_id, kind) VALUES ($1,'REFUND')`, [o.id]);
}

export async function confirmRelease(orderId) {
  const o0 = (await q('SELECT * FROM orders WHERE id=$1', [orderId])).rows[0];
  if (!o0 || o0.state !== 'RELEASING') return;
  let txHash;
  try { ({ txHash } = await escrow.release(o0)); }
  catch (e) { console.error('release failed', orderId, e.message); await q(`UPDATE escrow_txs SET attempts = attempts + 1 WHERE order_id=$1 AND kind='RELEASE'`, [orderId]); return; }
  await tx(async (c) => {
    const o = await lockOrder(c, orderId);
    if (o.state !== 'RELEASING') return;
    const total = (await c.query('SELECT ($1::numeric + $2::numeric)::text AS n', [o.amount, o.fee_amount])).rows[0].n;
    await wallet.burnLocked(c, o.seller_id, o.asset, total);
    // Buyer gets the amount minus the lock fee. The platform gets the seller fee plus the lock fee.
    const lf = o.lock_fee || '0';
    const toBuyer = (await c.query('SELECT ($1::numeric - $2::numeric)::text AS n, ($3::numeric + $2::numeric)::text AS f', [o.amount, lf, o.fee_amount])).rows[0];
    await wallet.credit(c, o.buyer_id, o.asset, toBuyer.n);
    if (Number(o.fee_credit_used) > 0) await notes.add(c, o.seller_id, 'REFERRAL', `Your affiliate credit paid ${Number(o.fee_credit_used).toFixed(2)} USDT of your fee on this order.`, 'order/' + o.id);
    if (Number(o.biz_fee) > 0) {
      await c.query(`UPDATE users SET business_paid_until = GREATEST(COALESCE(business_paid_until, now()), now()) + interval '30 days' WHERE id=$1`, [o.buyer_id]);
      await notes.add(c, o.buyer_id, 'BIZ_FEE', `Your Entrepreneur month (${Number(o.biz_fee).toFixed(2)} USDT) was taken from this purchase. Thank you!`, 'order/' + o.id);
    }
    if (Number(toBuyer.f) > 0) await wallet.credit(c, config.platformUserId, o.asset, toBuyer.f);
    await cover.collect(c, o);
    await c.query(`UPDATE escrow_txs SET status='CONFIRMED', tx_hash=$2, confirmed_at=now() WHERE order_id=$1 AND kind='RELEASE'`, [orderId, txHash]);
    const dest = o.payout_where ? ' It goes to: ' + o.payout_where + '.' : '';
    await setState(c, orderId, 'RELEASING', 'COMPLETED', { note: 'USDT released to the buyer.' + dest });
    await referrals.rewardFirstOrder(c, o); // inviter reward on a first finished order (a ledger row only; never blocks the release)
    await notes.add(c, o.buyer_id, 'LOCKED', `The USDT is in your Ayiti P2P account.${o.payout_where ? ' Open the order and press "Send" to move it to: ' + o.payout_where + '.' : ''}`, 'order/' + o.id);
  });
}

export async function confirmRefund(orderId) {
  const o0 = (await q('SELECT * FROM orders WHERE id=$1', [orderId])).rows[0];
  if (!o0 || o0.state !== 'REFUNDING') return;
  let txHash;
  try { ({ txHash } = await escrow.refund(o0)); }
  catch (e) { console.error('refund failed', orderId, e.message); await q(`UPDATE escrow_txs SET attempts = attempts + 1 WHERE order_id=$1 AND kind='REFUND'`, [orderId]); return; }
  await tx(async (c) => {
    const o = await lockOrder(c, orderId);
    if (o.state !== 'REFUNDING') return;
    await restoreAd(c, o, true);
    await c.query(`UPDATE escrow_txs SET status='CONFIRMED', tx_hash=$2, confirmed_at=now() WHERE order_id=$1 AND kind='REFUND'`, [orderId, txHash]);
    await setState(c, orderId, 'REFUNDING', 'REFUNDED', { note: 'USDT returned to seller' });
  });
  // If the ad is still open the money goes back into its reserve (chain: reserve again).
  try { await escrow.syncReserve(o0.seller_id, o0.asset); } catch (e) { console.error('reserve sync', e.message); }
}

// ---------- disputes (opening) ----------
export async function openDispute(user, orderId, reason, { sig, deadline } = {}) {
  if (!reason || reason.trim().length < 5) throw bad('Say what is wrong (at least a few words).');
  const C = evm.optionC();
  return tx(async (c) => {
    const o = await lockOrder(c, orderId);
    if (o.buyer_id !== user.id && o.seller_id !== user.id) throw forbidden();
    if (o.state !== 'PAID_CLAIMED') throw conflict('You can only open a dispute after "I paid".', 'STATE');
    // MonCash / NatCash / bank payments can be slow. Give the money time to arrive before anyone can open a dispute.
    const paidAt = o.paid_at ? new Date(o.paid_at).getTime() : 0;
    const waitLeft = Math.ceil((paidAt + config.disputeWaitMin * 60000 - Date.now()) / 60000);
    if (waitLeft > 0) throw conflict(`Wait ${waitLeft} more minutes. MonCash, NatCash and bank payments can take a little time to arrive.`, 'TOO_SOON');
    if (o.delay_until && new Date(o.delay_until) > new Date()) throw conflict('The seller asked for more time because of a possible payment network delay. You can open a dispute after ' + new Date(o.delay_until).toISOString().slice(11, 16) + ' UTC if the money still has not arrived.', 'DELAY_HOLD');
    const pt = (await c.query('SELECT type FROM payment_methods WHERE id=$1', [o.payment_method_id])).rows[0]?.type;
    if (pt && await providers.isDown(pt) && !C) throw conflict('This payment service has a known problem right now. Disputes wait until it is fixed. The crypto stays locked and safe.', 'PROVIDER_DOWN');
    if (C) {
      // Option C: the dispute must be on the chain before the automatic release time, signed by the person who opens it.
      if (o.auto_release_at && new Date(o.auto_release_at) <= new Date()) throw conflict('Too late: the automatic release time has passed.', 'TOO_LATE');
      if (!isMock()) {
        if (!sig) throw bad('Confirm the dispute in your wallet.', 'SIG');
        const { who } = await evm.verifyOrderSig(o, 'dispute', sig, Number(deadline));
        const mine = user.id === o.seller_id ? o.seller_addr : o.buyer_addr;
        if (!mine || who.toLowerCase() !== mine.toLowerCase()) throw bad('Sign with the wallet used on this order.', 'SIG');
        if (!o.claimed_chain) { await escrow.claimed(o); await c.query('UPDATE orders SET claimed_chain=true WHERE id=$1', [o.id]); }
        await escrow.dispute(o, sig, Number(deadline));
      }
    }
    return createDispute(c, o, user.id, reason.trim());
  });
}

export async function createDispute(c, o, openedBy, reason) {
  await setState(c, o.id, 'PAID_CLAIMED', 'DISPUTED', {
    actor: openedBy, note: reason, set: { state_deadline: hours(config.evidenceHours) } });
  const d = (await c.query(
    `INSERT INTO disputes (order_id, opened_by, reason, evidence_due) VALUES ($1,$2,$3,$4) RETURNING *`,
    [o.id, openedBy, reason, hours(config.evidenceHours)])).rows[0];
  await c.query(`INSERT INTO chat_messages (order_id, sender_id, body) VALUES ($1,NULL,$2)`,
    [o.id, 'A dispute was opened. Upload your proof within ' + config.evidenceHours + ' hours. A staff agent will decide.']);
  return d;
}

// ---------- reading ----------
export async function getOrderRaw(id) {
  return (await q('SELECT * FROM orders WHERE id=$1', [id])).rows[0];
}

export async function getOrderView(user, id) {
  const o = await getOrderRaw(id);
  if (!o) throw notFound('Order not found.');
  const staff = ['AGENT', 'ADMIN'].includes(user.role);
  const party = o.buyer_id === user.id || o.seller_id === user.id;
  if (!party && !staff) throw notFound('Order not found.');

  const [buyer, seller, pm, events, escrowTxs, dispute, adRow] = await Promise.all([
    q('SELECT id, COALESCE(display_name, full_name) AS full_name, tier, (business_status = \'APPROVED\') AS is_business, (avatar_mime IS NOT NULL) AS has_avatar, bio FROM users WHERE id=$1', [o.buyer_id]),
    q('SELECT id, COALESCE(display_name, full_name) AS full_name, tier, (business_status = \'APPROVED\') AS is_business, (avatar_mime IS NOT NULL) AS has_avatar, bio FROM users WHERE id=$1', [o.seller_id]),
    q(`SELECT type, account_name, account_ref, bank_name, (user_id <> $2) AS is_receiver FROM payment_methods WHERE id=$1`, [o.payment_method_id, o.seller_id]),
    q('SELECT created_at, from_state, to_state, note, actor_id FROM order_events WHERE order_id=$1 ORDER BY id', [id]),
    q('SELECT kind, status, tx_hash, attempts, created_at, confirmed_at FROM escrow_txs WHERE order_id=$1 ORDER BY created_at', [id]),
    q('SELECT * FROM disputes WHERE order_id=$1', [id]),
    q('SELECT sender FROM ads WHERE id=$1', [o.ad_id]),
  ]);
  const showPay = ['AWAITING_PAYMENT', 'PAID_CLAIMED', 'DISPUTED'].includes(o.state) || isFinal(o.state) || o.state === 'RELEASING' || o.state === 'REFUNDING';
  let evidence = [];
  if (dispute.rows[0]) evidence = (await q(
    `SELECT id, kind, file_ref, orig_name, mime, created_at, uploaded_by FROM evidence WHERE dispute_id=$1 ORDER BY created_at`,
    [dispute.rows[0].id])).rows.map((e) => ({ ...e, by: e.uploaded_by === o.buyer_id ? 'BUYER' : 'SELLER', uploaded_by: undefined }));
  return {
    order: { ...o, receiver_token_hash: undefined, sender: !!adRow.rows[0]?.sender }, evidence,
    role: o.buyer_id === user.id ? 'BUYER' : o.seller_id === user.id ? 'SELLER' : 'STAFF',
    buyer: buyer.rows[0], seller: seller.rows[0],
    payment: showPay ? pm.rows[0] : null,
    events: events.rows, escrow: escrowTxs.rows, dispute: dispute.rows[0] || null,
    server_time: new Date().toISOString(),
    lock_mode: (await q('SELECT lock_mode FROM ads WHERE id=$1', [o.ad_id])).rows[0]?.lock_mode || 'NOW',
    lock_need: (Math.ceil((Number(o.amount) + Number(o.fee_amount || 0)) * 100 - 1e-6) / 100).toFixed(2),
    grace_min: config.payGraceMin,
    option_c: evm.optionC(),
    dispute_wait_min: config.disputeWaitMin,
    provider_down: pm.rows[0] ? await providers.isDown(pm.rows[0].type) : false,
    my_report: (await q('SELECT kind, status, created_at FROM order_reports WHERE order_id=$1 AND reporter_id=$2 ORDER BY created_at DESC LIMIT 1', [id, user.id])).rows[0] || null,
  };
}

export async function myOrders(userId) {
  return (await q(
    `SELECT o.id, o.ad_id, o.buyer_id, o.seller_id, o.asset, o.amount, o.price_htg, o.total_htg, o.state, o.state_deadline, o.created_at, a.lock_mode
     FROM orders o LEFT JOIN ads a ON a.id=o.ad_id WHERE o.buyer_id=$1 OR o.seller_id=$1 ORDER BY o.created_at DESC LIMIT 100`, [userId])).rows;
}

// ---------- chat ----------
const BAD_CHAT = /(https?:\/\/|www\.|\.(com|net|org|io|me)\b|\+?509|\b[34]\d{3}[\s-]?\d{4}\b|whatsapp|telegram)/i;

export async function postChat(user, orderId, body) {
  const text = String(body || '').trim();
  if (!text) throw bad('Message is empty.');
  if (text.length > 1000) throw bad('Message is too long.');
  const o = await getOrderRaw(orderId);
  if (!o) throw notFound('Order not found.');
  const staff = ['AGENT', 'ADMIN'].includes(user.role);
  const party = o.buyer_id === user.id || o.seller_id === user.id;
  if (!party && !staff) throw notFound('Order not found.');
  if (isFinal(o.state) && !staff) throw conflict('This order is closed.', 'CLOSED');
  // No links or phone numbers before the order is done: stops off-platform scams.
  if (!staff && BAD_CHAT.test(text)) throw bad('No links, phone numbers or other apps in chat. Keep the deal on the platform.', 'CHAT_RULE');
  const r = await q('INSERT INTO chat_messages (order_id, sender_id, body) VALUES ($1,$2,$3) RETURNING id, created_at', [orderId, user.id, text]);
  return r.rows[0];
}

export async function getChat(user, orderId) {
  const o = await getOrderRaw(orderId);
  if (!o) throw notFound('Order not found.');
  const staff = ['AGENT', 'ADMIN'].includes(user.role);
  if (o.buyer_id !== user.id && o.seller_id !== user.id && !staff) throw notFound('Order not found.');
  return (await q('SELECT id, sender_id, body, created_at FROM chat_messages WHERE order_id=$1 ORDER BY id', [orderId])).rows;
}

export async function rate(user, orderId, stars, comment) {
  const s = Number(stars);
  const note = String(comment || '').trim().slice(0, 200) || null;
  if (note && BAD_CHAT.test(note)) throw bad('No links, phone numbers or other apps in reviews.', 'CHAT_RULE');
  if (!Number.isInteger(s) || s < 1 || s > 5) throw bad('Stars must be 1 to 5.');
  const o = await getOrderRaw(orderId);
  if (!o || (o.buyer_id !== user.id && o.seller_id !== user.id)) throw notFound('Order not found.');
  // The buyer may also review a seller who did not lock in time (lock-on-match ads).
  const noLockReview = o.state === 'CANCELLED_TIMEOUT' && o.no_lock_fault && o.buyer_id === user.id;
  if (o.state !== 'COMPLETED' && !noLockReview) throw conflict('You can rate after the order is completed.');
  const rated = o.buyer_id === user.id ? o.seller_id : o.buyer_id;
  try {
    await q('INSERT INTO ratings (order_id, rater_id, rated_id, stars, comment) VALUES ($1,$2,$3,$4,$5)', [orderId, user.id, rated, s, note]);
  } catch (e) { if (e.code === '23505') throw conflict('You already rated this order.'); throw e; }
  return { ok: true };
}

// ---------- timers ----------
export async function runTimers() {
  const done = { lockCancelled: 0, refunded: 0, autoDisputed: 0, retried: 0 };

  // 1. Lock never confirmed in time: cancel. Nothing was moved.
  for (const { id } of (await q(`SELECT id FROM orders WHERE state='ORDER_CREATED' AND state_deadline < now()`)).rows) {
    await tx(async (c) => {
      const o = await lockOrder(c, id);
      if (o.state !== 'ORDER_CREATED') return;
      await c.query(`UPDATE escrow_txs SET status='FAILED' WHERE order_id=$1 AND kind='LOCK' AND status='SENT'`, [id]);
      const ad = (await c.query('SELECT side, lock_mode FROM ads WHERE id=$1', [o.ad_id])).rows[0];
      if ((ad.side === 'SELL' && ad.lock_mode === 'MATCH') || (evm.optionC() && !o.lock_sig)) await cancelNoLock(c, o, 'Seller did not lock the USDT in time', true);
      else await cancelNoLock(c, o, 'Lock was not confirmed in time');
      done.lockCancelled++;
    }).catch((e) => console.error('timer lock', id, e.message));
  }

  // 1b. Payment time almost over: remind the buyer once.
  for (const { id, buyer_id } of (await q(
    `UPDATE orders SET pay_reminded=true WHERE state='AWAITING_PAYMENT' AND NOT pay_reminded
       AND state_deadline > now() AND state_deadline <= now() + make_interval(mins => $1) RETURNING id, buyer_id`, [config.payReminderMin])).rows) {
    await notes.urgent(buyer_id, 'PAY_SOON', `Less than ${config.payReminderMin} minutes left to pay. Pay now and press "I have paid". After the time is up, do not pay: the order is cancelled.`, 'order/' + id);
  }

  // 2. Buyer never paid: refund after the window + grace.
  // Option C on a chain: wait until the chain's pay-by time has passed, so no late "I paid" can still arrive.
  for (const { id } of (await q(
    `SELECT id FROM orders WHERE state='AWAITING_PAYMENT'
       AND CASE WHEN lock_pay_by IS NOT NULL THEN to_timestamp(lock_pay_by + 60) < now()
                ELSE state_deadline + make_interval(mins => $1) < now() END`, [config.payGraceMin])).rows) {
    try {
      await tx(async (c) => {
        const o = await lockOrder(c, id);
        if (o.state !== 'AWAITING_PAYMENT') return;
        await beginRefund(c, o, 'PAY_TIMEOUT', null, 'Payment window ended');
        await cover.noShow(c, o, 'You did not pay in time. The order is cancelled.');
      });
      await confirmRefund(id);
      done.refunded++;
    } catch (e) { console.error('timer refund', id, e.message); }
  }

  // 3. Seller silent after "I paid": open a dispute. Never auto-release.
  //    While MonCash / NatCash / banks have a known problem, wait instead (nobody is punished for the provider's problem).
  const down = new Set((await providers.alerts()).map((a) => a.provider));
  if (evm.optionC() && !isMock()) {
    try { Object.assign(done, await syncFromChain()); } catch (e) { console.error('chain sync', e.message); }
  }
  if (evm.optionC()) {
    // Option C: "I paid" not on the chain yet (the first send failed): send it again.
    for (const o of (await q(`SELECT * FROM orders WHERE state='PAID_CLAIMED' AND claim_sig IS NOT NULL AND NOT claimed_chain`)).rows) {
      try { await escrow.claimed(o); await q('UPDATE orders SET claimed_chain=true WHERE id=$1', [o.id]); } catch (e) { console.error('claim retry', o.id, e.message); }
    }
    // The release time passed and nobody opened a dispute: the USDT goes to the buyer.
    // On a chain its own clock decides (finish() would fail before that).
    const cnow = isMock() ? Date.now() / 1000 : await evm.chainNow();
    for (const { id } of (await q(`SELECT id FROM orders WHERE state='PAID_CLAIMED' AND claimed_chain AND auto_release_at < to_timestamp($1)`, [cnow])).rows) {
      try {
        await tx(async (c) => {
          const o = await lockOrder(c, id);
          if (o.state !== 'PAID_CLAIMED') return;
          await beginRelease(c, o, null, 'No dispute before the release time: released by itself', { release_by: 'DEADLINE' });
        });
        await confirmRelease(id);
        done.autoReleased = (done.autoReleased || 0) + 1;
      } catch (e) { console.error('timer auto-release', id, e.message); }
    }
  } else for (const { id, ptype } of (await q(`SELECT o.id, p.type AS ptype FROM orders o JOIN payment_methods p ON p.id=o.payment_method_id
                                         WHERE o.state='PAID_CLAIMED' AND o.state_deadline < now()`)).rows) {
    if (down.has(ptype)) { await q(`UPDATE orders SET state_deadline = now() + interval '30 minutes' WHERE id=$1 AND state='PAID_CLAIMED'`, [id]); continue; }
    await tx(async (c) => {
      const o = await lockOrder(c, id);
      if (o.state !== 'PAID_CLAIMED') return;
      await createDispute(c, o, null, 'Seller did not answer in time');
      done.autoDisputed++;
    }).catch((e) => console.error('timer dispute', id, e.message));
  }

  // 4. Release / refund that did not finish: try again.
  for (const { id } of (await q(`SELECT id FROM orders WHERE state='RELEASING'`)).rows) { await confirmRelease(id); done.retried++; }
  for (const { id } of (await q(`SELECT id FROM orders WHERE state='REFUNDING'`)).rows) { await confirmRefund(id); done.retried++; }
  // Locks that were not confirmed yet (the first try failed): try again.
  for (const { id } of (await q(`SELECT id FROM orders WHERE state='ORDER_CREATED'`)).rows) { await confirmLock(id); }
  // 5. Real chain: read deposits and withdrawals, keep ad reserves equal on chain.
  try { await escrow.tick(); } catch (e) { console.error('chain tick', String(e.shortMessage || e.message).replace(/\/v2\/[A-Za-z0-9_-]+/g, '/v2/***').slice(0, 300)); }
  try { Object.assign(done, await links.renew()); } catch (e) { console.error('link renew', e.message); }
  return done;
}


// ---------- Option C: keep the database in step with the chain ----------
// People can act straight on the chain, without the app: the buyer can say "I paid", either side can open a dispute,
// the seller can release or (after the pay-by time) take the money back. The chain decides; the app follows it and tells people.
// The dispute judge decided on the chain: close the open dispute the same way.
async function closeDisputeFromChain(c, o, status) {
  if (o.state !== 'DISPUTED') return;
  await c.query(`UPDATE disputes SET status=$2, decision_note='Decided on the chain by the dispute key', decided_at=now() WHERE order_id=$1 AND status='OPEN'`, [o.id, status]);
}
export async function syncFromChain() {
  const out = { chainClaimed: 0, chainDisputed: 0, chainReleased: 0, chainRefunded: 0 };
  const rows = (await q(`SELECT * FROM orders WHERE state IN ('AWAITING_PAYMENT','PAID_CLAIMED','DISPUTED') AND lock_sig IS NOT NULL`)).rows;
  for (const o of rows) {
    let ch; try { ch = await evm.chainView(o); } catch (e) { console.error('chain read', o.id, e.message); continue; }
    const releaseAt = ch.claimedAt ? new Date((ch.claimedAt + evm.releaseWindowSec()) * 1000) : null;
    try {
      if (ch.status === 2) {                      // released on the chain (by the seller's own wallet)
        await tx(async (c) => { const x = await lockOrder(c, o.id); if (['PAID_CLAIMED', 'DISPUTED'].includes(x.state)) { await closeDisputeFromChain(c, x, 'RESOLVED_BUYER'); await beginRelease(c, x, null, 'Released on the chain'); } });
        await confirmRelease(o.id); out.chainReleased++;
      } else if (ch.status === 3) {               // refunded on the chain (seller after the pay-by time, or the dispute firm)
        await tx(async (c) => { const x = await lockOrder(c, o.id); if (['AWAITING_PAYMENT', 'DISPUTED'].includes(x.state)) { await closeDisputeFromChain(c, x, 'RESOLVED_SELLER'); await beginRefund(c, x, x.state === 'DISPUTED' ? 'DISPUTE_SELLER_WINS' : 'PAY_TIMEOUT', null, 'Returned to the seller on the chain'); } });
        await confirmRefund(o.id); out.chainRefunded++;
      } else if (ch.status === 1 && ch.claimedAt) {
        await tx(async (c) => {
          const x = await lockOrder(c, o.id);
          if (x.state === 'AWAITING_PAYMENT') {
            await setState(c, o.id, 'AWAITING_PAYMENT', 'PAID_CLAIMED', { note: 'Buyer said "I paid" on the chain',
              set: { paid_at: new Date(ch.claimedAt * 1000), claimed_chain: true, auto_release_at: releaseAt, state_deadline: releaseAt } });
            await notes.add(c, x.seller_id, 'PAID', `The buyer says the gourdes were sent. Check NatCash, MonCash or the bank, then release. If the money did not arrive, open a dispute before ${releaseAt.toISOString().slice(0, 16).replace('T', ' ')} (UTC): after that the USDT goes to the buyer by itself.`, 'order/' + o.id);
            out.chainClaimed++;
          } else if (x.state === 'PAID_CLAIMED' && (!x.claimed_chain || +new Date(x.auto_release_at) !== +releaseAt)) {
            // The release time the chain really uses.
            await c.query('UPDATE orders SET claimed_chain=true, auto_release_at=$2, state_deadline=$2 WHERE id=$1', [o.id, releaseAt]);
          }
          if (ch.disputed && (await lockOrder(c, o.id)).state === 'PAID_CLAIMED') {
            await createDispute(c, await lockOrder(c, o.id), null, 'A dispute was opened on the chain');
            out.chainDisputed++;
          }
        });
      }
    } catch (e) { console.error('chain sync', o.id, e.message); }
  }
  return out;
}

// ---------- seller: "I will check within X minutes" ----------
export const ETA_MINS = [5, 10, 15, 30, 60];
export async function setEta(user, orderId, minutes) {
  const m = Number(minutes);
  if (!ETA_MINS.includes(m)) throw bad('Pick 5, 10, 15, 30 or 60 minutes.');
  return tx(async (c) => {
    const o = await lockOrder(c, orderId);
    if (o.seller_id !== user.id) throw forbidden('Only the seller can do this.');
    if (!['AWAITING_PAYMENT', 'PAID_CLAIMED'].includes(o.state)) throw conflict('This order is not open.', 'STATE');
    await c.query('UPDATE orders SET seller_eta_min=$2, seller_eta_at=now() WHERE id=$1', [orderId, m]);
    await c.query(`INSERT INTO chat_messages (order_id, sender_id, body) VALUES ($1,NULL,$2)`, [orderId,
      `Vandè a ap tcheke epi dekadnase nan ${m} minit apre ou peye. / The seller will check and release within ${m} minutes after you pay.`]);
    return { ok: true, seller_eta_min: m };
  });
}

// ---------- seller: "the money is not in my account yet" (MonCash / NatCash / bank delay) ----------
export async function payDelay(user, orderId) {
  return tx(async (c) => {
    const o = await lockOrder(c, orderId);
    if (o.seller_id !== user.id) throw forbidden('Only the seller can do this.');
    if (o.state !== 'PAID_CLAIMED') throw conflict('This is only for after the buyer pressed "I paid".', 'STATE');
    const paidAt = new Date(o.paid_at || o.updated_at).getTime();
    let cap = paidAt + config.delayMaxHours * 3600000;
    // Option C: the release time on the chain does not move. The extra time ends 30 minutes before it.
    if (o.auto_release_at) cap = Math.min(cap, new Date(o.auto_release_at).getTime() - 30 * 60000);
    const from = Math.max(Date.now(), new Date(o.state_deadline || Date.now()).getTime());
    const until = Math.min(from + config.delayHoldMin * 60000, cap);
    if (until <= Date.now() + 60000) throw conflict(`The waiting time is already at the maximum (${config.delayMaxHours} hours after the payment). If the money still has not arrived, open a dispute.`, 'DELAY_MAX');
    const u = new Date(until);
    await c.query(o.auto_release_at ? 'UPDATE orders SET delay_until=$2, delay_count = delay_count + 1 WHERE id=$1'
      : 'UPDATE orders SET delay_until=$2, state_deadline=$2, delay_count = delay_count + 1 WHERE id=$1', [orderId, u]);
    await c.query(`INSERT INTO order_events (order_id, actor_id, note) VALUES ($1,$2,$3)`,
      [orderId, user.id, 'Seller: money not in account yet, possible payment network delay']);
    await c.query(`INSERT INTO chat_messages (order_id, sender_id, body) VALUES ($1,NULL,$2)`, [orderId,
      `Vandè a poko wè lajan an nan kont li. Pafwa MonCash, NatCash oswa bank montre "voye" anvan lajan an rive. Nou bay plis tan jiska ${u.toISOString().slice(11, 16)} UTC. Achtè: kenbe resi a (SMS ak nimewo tranzaksyon an). Kripto a rete kadnase. / The seller does not see the money yet. Sometimes MonCash, NatCash or banks show "sent" before the money arrives. We added time until ${u.toISOString().slice(11, 16)} UTC. Buyer: keep your receipt (SMS and transaction number). The crypto stays locked.`]);
    return { ok: true, delay_until: u };
  });
}

// ---------- after the trade: the payment was reversed, or another problem ----------
export async function report(user, orderId, { kind, note }) {
  const k = ['REVERSED', 'OTHER'].includes(kind) ? kind : null;
  if (!k) throw bad('Pick what happened.');
  const text = String(note || '').trim();
  if (text.length < 5) throw bad('Say what happened (a few words).');
  const o = await getOrderRaw(orderId);
  if (!o || (o.buyer_id !== user.id && o.seller_id !== user.id)) throw notFound('Order not found.');
  if (o.state !== 'COMPLETED') throw conflict('Use a dispute while the order is open. This report is for finished orders.', 'STATE');
  if (Date.now() - new Date(o.updated_at).getTime() > 60 * 86400000) throw conflict('This order is too old to report here.', 'OLD');
  await q('INSERT INTO order_reports (order_id, reporter_id, kind, note) VALUES ($1,$2,$3,$4)', [orderId, user.id, k, text.slice(0, 1000)]);
  return { ok: true };
}
