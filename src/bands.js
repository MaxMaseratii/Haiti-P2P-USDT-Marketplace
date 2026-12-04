import { bad } from './errors.js';
import { config } from './config.js';
import * as rates from './services/rates.js';

// Three places to stand, so the USDT price cannot climb until the market breaks.
// Diaspora (people who already hold USDT): from today's fee-cover price up to 136.
// That floor follows the bank rate each day, so the family receives the exact dollars.
// The ceiling stays at 136. It does not follow the street.
// Commercial Sellers pay 5 USDT for 30 days and see that low book first. They resell higher.
// Entrepreneurs sell to the public from 140 to 145.
export const diasporaMax = 136;
export const publicMin = Number(process.env.PUBLIC_MIN_HTG || 140); // Entrepreneurs sell to the public from 140 to 145
export const publicMax = 145;
// A diaspora swap does not choose a price. It is 135, inside the book above.
export const diasporaSwap = 135;

// Binance convert is about 1.725%. The Ayiti fee is 0.5%. Both sit inside the dollars.
// 1.01725 * 1.005 = 1.02233625. Round the bank rate up so the family is not short.
export const COVER = 1.01725 * 1.005;

const FALLBACK_BANK = 130.8406;

export function floorFromBank(bank) {
  const b = Number(bank);
  const rate = b >= 100 && b <= 170 ? b : FALLBACK_BANK;
  const n = Math.ceil(rate * COVER - 1e-9);
  return Math.min(diasporaMax, n);
}

let liveBank = FALLBACK_BANK;
let liveMin = floorFromBank(liveBank);

export function snapshot() {
  return {
    bank: liveBank,
    diasporaMin: liveMin,
    diasporaMax,
    publicMin,
    publicMax,
    diaspora: [liveMin, diasporaMax],
    public: [publicMin, publicMax],
    personal: [config.senderPrice, publicMax],
    agent_buy: [config.senderPrice, publicMax],
    casual_sell: [casualSellMin, publicMax],
    swap: senderPrice(),
    sender: senderPrice(),
  };
}

export async function refreshBands() {
  try {
    const b = await rates.board();
    if (b && Number(b.usd) > 0) {
      liveBank = Number(b.usd);
      liveMin = floorFromBank(liveBank);
    }
  } catch { /* keep the last rate */ }
  return snapshot();
}

// Resevwa Goud price for 1 USDT: 135 (SENDER_PRICE_HTG). If the daily bank rate needs more so the family gets
// the full dollars, it goes up with the bank rate. It never follows the street.
// "Spend $100, the family gets $100": the Resevwa Goud price pays for the Binance card cost and our fees.
// 100 dollars on a card gives 100 x CARD USDT; our fees take 0.5% + 0.5 + 0.01. What is left must be worth
// 100 dollars at the bank rate. It follows the bank rate every day and never goes under SENDER_PRICE_HTG.
const CARD = Number(process.env.BINANCE_CARD_RATE || 0.961);
export const MATCH = Number(process.env.SENDER_MATCH || 0) || 1.005 / (CARD - 0.0051);
export const senderPrice = () => Math.max(config.senderPrice, Math.ceil(liveBank * MATCH - 1e-9));
export const bankRate = () => liveBank;

export const bandFor = (user) => (user?.book === 'DIASPORA'
  ? { name: 'DIASPORA', min: liveMin, max: diasporaMax }
  : { name: 'PUBLIC', min: publicMin, max: publicMax });

export const isHaiti = (country) => /^(haiti|ha[iï]ti|ayiti)$/i.test(String(country || '').trim());

export const seesWholesale = (user) => !!(user && user.business_status === 'APPROVED'
  && user.business_paid_until && new Date(user.business_paid_until) > new Date());

// Agents post on the public prices. A SELL ad: up to 145. A BUY ad: from 135 to 145.
export function checkEntrepreneurPrice(side, price) {
  // Sell ads: any price, never above 145. Buy ads: from 135 up to 145.
  const n = Number(price);
  if (n > publicMax) throw bad(`The price cannot be above ${publicMax} gourdes for 1 USDT.`, 'PRICE_BAND');
  if (side === 'BUY' && n < config.senderPrice) throw bad(`A buy ad must be between ${config.senderPrice} and ${publicMax} gourdes for 1 USDT.`, 'PRICE_BAND');
}

// A buy ad from a person without an Entrepreneur account: from 135 (SENDER_PRICE_HTG) up to 145.
// 135 is fixed here: it does not climb with the bank rate like the Resevwa Goud price does.
// Everyone sees it, so a person outside Haiti who holds USDT can sell straight to it, without posting anything.
export const personalBuyMin = () => config.senderPrice;
export function checkPersonalBuyPrice(price) {
  const n = Number(price), lo = personalBuyMin();
  if (!(n >= lo && n <= publicMax)) throw bad(`Your buy price must be between ${lo} and ${publicMax} gourdes for 1 USDT.`, 'PRICE_BAND');
}

// Anyone in Haiti may post a sell ad, but never below the agents' floor + 2.
// That gap is the agents' edge: they can always be the cheapest on the board, so they keep turning stock over.
export const casualSellMin = Number(process.env.CASUAL_SELL_MIN_HTG || 142);
export function checkCasualSellPrice(price) {
  const n = Number(price);
  if (!(n >= casualSellMin && n <= publicMax)) throw bad(`Your sell price must be between ${casualSellMin} and ${publicMax} gourdes for 1 USDT. Agents can go lower.`, 'PRICE_BAND');
}

export function checkPrice(user, price) {
  const b = bandFor(user);
  const n = Number(price);
  if (n < b.min || n > b.max) {
    const who = b.name === 'DIASPORA' ? 'A diaspora ad' : 'A public ad';
    throw bad(`${who} must be between ${b.min} and ${b.max} gourdes for 1 USDT.`, 'PRICE_BAND');
  }
}
