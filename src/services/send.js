// Resevwa Goud: the person types the dollars the family should get in Haiti. We say how many USDT to buy
// in Binance, how many we offer, at what price, and how many gourdes arrive. The only fee they see is the
// flat Resevwa Goud fee (0.5 USDT). The 0.5% sits inside the amount to buy.
import { q } from '../db.js';
import { config, isMock } from '../config.js';
import { bad } from '../errors.js';
import { senderPrice, bankRate, refreshBands } from '../bands.js';
import { CHAIN_INFO } from '../networks.js';
import * as wallet from './wallet.js';

const up2 = (x) => Math.ceil(x * 100 - 1e-9) / 100;
// A card purchase inside Binance Wallet: 96.12 USDT for 100 dollars, seen on 2 Dec 2026 (BINANCE_CARD_RATE).
const CARD = Number(process.env.BINANCE_CARD_RATE || 0.961);

export async function quote(usdIn, user) {
  const usd = Number(usdIn);
  if (!(usd >= 5 && usd <= 5000)) throw bad('Write the dollars: from 5 to 5,000.', 'USD');
  await refreshBands();
  const bank = bankRate(), familyHtg = Math.round(usd * bank);
  const feeRate = Number(config.feeRate), minFlat = Number(config.diasporaFlat);
  const binanceFee = Number(CHAIN_INFO[config.escrowNetwork]?.binance_fee ?? 0.3);
  const down2 = (x) => Math.floor(x * 100 + 1e-9) / 100;
  const fee05 = (p) => Math.floor(p * feeRate * 1e6) / 1e6;
  // "$100 = $100": the person pays exactly the dollars the family gets (plus SENDER_EXTRA_PCT, 0 today).
  // What those dollars buy on the card, after the Binance withdraw fee, is what this send holds here.
  const extra = Math.max(0, Number(config.senderExtraPct) || 0) / 100;
  const target = up2(usd * (1 + extra));
  const fits = down2(down2(target * CARD) - binanceFee);
  let price = senderPrice();
  let post = up2(familyHtg / price);                               // USDT we offer
  if (extra > 0) {                                                 // the extra dollars all go into a lower price for the buyer
    const plus = down2(usd * extra * CARD);
    price = Math.max(1, Math.floor((familyHtg / (post + plus)) * 100) / 100);
    post = up2(familyHtg / price);
  }
  // Ayiti P2P keeps what is left after the offer and its 0.5%: about 0.5 to 0.9 USDT. Never shown as a fee.
  const left = Math.floor((fits - post - fee05(post)) * 1e6) / 1e6;
  const round = left >= minFlat;                                   // false only if the bank rate jumped: then old way
  const flat = round ? left : minFlat;
  const hold = round ? fits : up2(post + fee05(post) + flat);  // flat = fits - offer - 0.5%, so this adds up exactly
  let have = 0, maxPost = null;
  if (user?.id) {
    have = Number(await wallet.available({ query: q }, user.id, 'USDT')) || 0;
    // The biggest exchange this person can make now: their ID level limit, and 100 USDT until 5 exchanges are done.
    const lim = (await q('SELECT max_order_htg FROM tier_limits WHERE tier=$1', [Math.max(1, user.tier || 0)])).rows[0];
    const done = (await q(`SELECT COUNT(*)::int AS n FROM orders WHERE seller_id=$1 AND state='COMPLETED'`, [user.id])).rows[0].n;
    maxPost = Math.min(Number(lim?.max_order_htg || Infinity) / price, done < 5 ? config.newSellerCapUsdt : Infinity);
  }
  const need = Math.max(0, hold - have);
  let buy = need > 0 ? up2(need + binanceFee) : 0;       // USDT to have in Binance (covers its withdrawal fee)
  let card = buy > 0 ? up2(buy / CARD) : 0;              // dollars on the card in Binance, all fees included
  if (round && have <= 1e-9) { buy = down2(target * CARD); card = target; } // nothing here yet: exactly $100 for $100
  const maxUsd = maxPost != null && Number.isFinite(maxPost) ? Math.floor((Math.floor(maxPost * 100) / 100) * price / bank) : null;
  return {
    usd, bank: Number(bank.toFixed(4)), price, family_htg: familyHtg,
    post_usdt: post.toFixed(2), hold_usdt: hold.toFixed(2), fee_usdt: flat.toFixed(2), flat_usdt: flat.toFixed(6),
    have_usdt: have.toFixed(2), max_usd: maxUsd, over_limit: maxPost != null && post > maxPost + 1e-9,
    buy_usdt: buy.toFixed(2), card_usd: card.toFixed(2), total_usd: (buy > 0 ? card : 0).toFixed(2), binance_fee: binanceFee, network: CHAIN_INFO[config.escrowNetwork]?.binance || config.escrowNetwork,
  };
}

// The one-time gas gift for the deposit.
export async function gas(user) {
  if (user.tier < 1) throw bad('Finish your ID check first.', 'TIER');
  if (!user.wallet_addr) throw bad('Connect your wallet first.', 'WALLET');
  if (isMock() || config.escrowMode !== 'EVM') return { sent: false, reason: 'TEST' };
  // Claim first, so two taps cannot send twice.
  const claim = await q('UPDATE users SET gas_sent_at=now() WHERE id=$1 AND gas_sent_at IS NULL RETURNING id', [user.id]);
  if (!claim.rowCount) return { sent: false, reason: 'ALREADY' };
  const evm = await import('../escrow-evm.js');
  let r;
  try { r = await evm.dripGas(user.wallet_addr, config.gasDrip); }
  catch (e) { await q('UPDATE users SET gas_sent_at=NULL WHERE id=$1', [user.id]); throw e; }
  if (!r.sent) await q('UPDATE users SET gas_sent_at=NULL WHERE id=$1', [user.id]); // nothing sent: they can ask again later
  return r;
}
