// Buy USDT with a card, inside Ayiti P2P, through Transak (a licensed company: it checks the buyer's ID,
// takes the card payment and the card risk, and sends USDT on Arbitrum straight to the buyer's own wallet).
// Ayiti P2P never touches the card money. After the purchase the person deposits the USDT like any other.
//
// Transak rules: every call comes from this server (never the browser), with x-api-key, an access token made
// with the API secret (lasts 7 days), and the buyer's IP in x-user-ip. Transak also allowlists our server IPs.
import { CHAIN_INFO } from '../networks.js';
import { config } from '../config.js';
import { bad, HttpError } from '../errors.js';

const KEYS = { STAGING: '3ae78fa2-bfff-4ea6-a763-8ef500ef4d62', PRODUCTION: '3004a870-758a-43e2-b9f0-fa6ca961e1a3' };
const URLS = {
  STAGING: { token: 'https://api-stg.transak.com/partners/api/v2/refresh-token', session: 'https://api-gateway-stg.transak.com/api/v2/auth/session' },
  PRODUCTION: { token: 'https://api.transak.com/partners/api/v2/refresh-token', session: 'https://api-gateway.transak.com/api/v2/auth/session' },
};
const env = () => config.transakEnv;
const apiKey = () => config.transakKey || KEYS[env()];
export const ready = () => !!config.transakSecret;

let tok = { value: null, until: 0, env: null };
let fetcher = (...a) => fetch(...a);
export const setFetch = (fn) => { fetcher = fn; tok = { value: null, until: 0, env: null }; }; // for tests

async function accessToken() {
  if (tok.value && tok.env === env() && Date.now() < tok.until) return tok.value;
  const r = await fetcher(URLS[env()].token, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey(), 'api-secret': config.transakSecret },
    body: JSON.stringify({ apiKey: apiKey() }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j?.data?.accessToken) throw new HttpError(502, 'The card payment service is not answering. Try again later.', 'ONRAMP_DOWN');
  // The token lasts 7 days. Keep it until 1 hour before it ends (expiresAt is in seconds).
  const exp = Number(j.data.expiresAt) > 1e12 ? Number(j.data.expiresAt) : Number(j.data.expiresAt) * 1000;
  tok = { value: j.data.accessToken, until: (exp || Date.now() + 6 * 864e5) - 3600e3, env: env() };
  return tok.value;
}

// A one-time link (5 minutes) to Transak's buy page, ready for this person: USDT, the escrow network, their wallet.
export async function widgetUrl(user, ip, b = {}) {
  if (!ready()) throw new HttpError(503, 'Buying with a card is not switched on yet.', 'ONRAMP_OFF');
  if (!user.wallet_addr) throw bad('Connect your wallet first. The USDT goes to your own wallet.', 'WALLET');
  const amount = Number(b.amount);
  const fiat = /^[A-Z]{3}$/.test(String(b.fiat || '')) ? b.fiat : 'USD';
  const site = config.siteUrl;
  const widgetParams = {
    apiKey: apiKey(),
    referrerDomain: new URL(site).hostname,
    productsAvailed: 'BUY',
    cryptoCurrencyCode: 'USDT',
    network: (CHAIN_INFO[config.escrowNetwork] || CHAIN_INFO.ARBITRUM).transak,
    walletAddress: user.wallet_addr,
    disableWalletAddressForm: true,
    fiatCurrency: fiat,
    ...(amount >= 1 && amount <= 100000 ? { defaultFiatAmount: Math.round(amount) } : {}),
    ...(user.email ? { email: user.email } : {}),
    partnerCustomerId: user.id,
    redirectURL: site + '/#deposit',
    themeColor: '0f6b4f',
  };
  const send = async (token) => fetcher(URLS[env()].session, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey(), 'access-token': token, 'x-user-ip': String(ip || '') },
    body: JSON.stringify({ widgetParams }),
  });
  let r = await send(await accessToken());
  if (r.status === 401) { tok = { value: null, until: 0, env: null }; r = await send(await accessToken()); } // old token: get a new one once
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j?.data?.widgetUrl) {
    console.error('transak session', r.status, JSON.stringify(j).slice(0, 300));
    throw new HttpError(502, 'The card payment service is not answering. Try again later.', 'ONRAMP_DOWN');
  }
  return { url: j.data.widgetUrl, test: env() === 'STAGING' };
}
