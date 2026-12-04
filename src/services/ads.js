import { STATS_SQL } from './users.js';
import * as links from './links.js';
import { tx, q } from '../db.js';
import { config, isMock } from '../config.js';
import { escrow } from '../escrow.js';
import { bad, forbidden, notFound, conflict, HttpError } from '../errors.js';
import * as wallet from './wallet.js';
import { AWAY_COLS } from './reservations.js';
import { requireAbout } from './limits.js';
import { senderPrice, checkEntrepreneurPrice, checkCasualSellPrice } from '../bands.js';
import * as biz from './entrepreneur.js';
import * as sendq from './send.js';

const num = (v, name, dec = 2, max = 1e9) => {
  if (typeof v !== 'string' && typeof v !== 'number') throw bad(`${name} is missing.`);
  const s = String(v).trim();
  if (!new RegExp(`^\\d{1,12}(\\.\\d{1,${dec}})?$`).test(s) || Number(s) <= 0) throw bad(`${name} must be a number above 0 (at most ${dec} decimals).`);
  if (Number(s) > max) throw bad(`${name} is too big.`);
  return s;
};

export async function createAd(user, b) {
  if (user.tier < 1) throw forbidden('Finish the ID check first.');
  requireAbout(user);
  const side = b.side;
  if (!['SELL', 'BUY'].includes(side)) throw bad('Side must be SELL or BUY.');
  // Three kinds of post:
  //   Resevwa Goud (sender) - outside Haiti, no agent account. The app sets the price. Gourdes go to a Haitian account.
  //   Casual sell ad       - in Haiti, no agent account. One at a time, CASUAL_SELL_MAX every 30 days, 142 to 145, USDT locked now.
  //   Agent ad             - National or International Agent. Sell and buy, no limit, 135 to 145, may lock on match.
  // Buy ads stay with agents: sending gourdes needs float, and that float is what keeps the market alive.
  const isBiz = biz.isEntrepreneur(user);
  if (isBiz) await biz.requireActive(user);
  const kind = biz.agentKind(user);
  if (side === 'BUY' && !kind) throw forbidden('Buy ads are for National Agents and International Agents. Buy USDT from a seller on the MarketPlace.', 'AGENTS_ONLY');
  if (kind) await biz.requireAgent(user);
  const personal = false;
  const sender = !kind && side === 'SELL' && (user.book === 'DIASPORA' || !blank0(b.usd));
  const casual = !kind && side === 'SELL' && !sender;
  const asset = b.asset || 'USDT';
  // SELL ads: NOW = the USDT is locked when the ad is posted. MATCH = post now, lock when a buyer orders.
  const lockMode = side === 'SELL' && b.lock_mode === 'MATCH' && !sender && !casual ? 'MATCH' : 'NOW';
  // May the ad be split between several people? false = one person takes everything that is left.
  // Resevwa Goud: the person picks "all at once" (default) or "fast, in parts" (up to 5 parts).
  const allowSplit = sender ? (b.allow_split === true || b.allow_split === 'true') : (b.allow_split !== false && b.allow_split !== 'false');
  if (b.lock_mode && !['NOW', 'MATCH'].includes(b.lock_mode)) throw bad('Lock mode must be NOW or MATCH.');
  if (lockMode === 'MATCH') {
    const ban = await matchBan(user.id);
    if (ban) throw new HttpError(403, `You did not lock the USDT ${ban.count} times for buyers. Lock-on-match ads come back on ${ban.until.toISOString().slice(0, 10)}. You can still post ads that lock now.`, 'MATCH_BANNED');
  }
  if (!['USDT', 'USDC'].includes(asset)) throw bad('Asset must be USDT or USDC.');
  // An ad can accept several payment types. Old callers send one pay_type / payment_method_id.
  const TYPES = ['MONCASH', 'NATCASH', 'BANK'];
  let types = [...new Set([].concat(b.pay_types || b.pay_type || []))];
  const pmIds = [...new Set([].concat(b.payment_method_ids || b.payment_method_id || []))];
  // Resevwa Goud with the dollars the family gets: the app sets the offer, the price and the small part
  // Ayiti P2P keeps, so the person pays exactly those dollars ($100 = $100). Old callers send an amount.
  const sq = sender && !blank0(b.usd) ? await sendq.quote(b.usd, user) : null;
  const price = sq ? String(sq.price) : sender ? String(senderPrice()) : num(b.price_htg, 'Price', 2, 1e6);
  if (casual) checkCasualSellPrice(price);
  else if (!sender) checkEntrepreneurPrice(side, price);
  const amount = sq ? sq.post_usdt : num(b.amount, 'Amount', 6, 1e7);
  // A casual seller: one ad at a time, and a 30-day limit. Past that they are running a business, so they become an agent.
  if (casual) {
    const open = (await q(`SELECT 1 FROM ads WHERE user_id=$1 AND side='SELL' AND NOT sender AND status <> 'CLOSED' LIMIT 1`, [user.id])).rowCount;
    if (open) throw conflict('You already have a sell ad. Change it or close it first. Agents post as many as they want.', 'ONE_SELL_AD');
    const used = Number((await q(`SELECT COALESCE(SUM(total_amount), 0)::text AS n FROM ads
       WHERE user_id=$1 AND side='SELL' AND NOT sender AND created_at > now() - interval '30 days'`, [user.id])).rows[0].n);
    if (used + Number(amount) > config.casualSellMax) {
      throw bad(`You can post up to ${config.casualSellMax} ${asset} in sell ads every 30 days. You already posted ${used}. Become an agent for no limit.`, 'RANGE');
    }
  }
  // Smallest and biggest order are optional: empty = from 500 HTG (or less for a tiny ad) up to the whole ad.
  const wholeHtg = Math.floor(Number(amount) * Number(price));
  const blank = (v) => v === undefined || v === null || String(v).trim() === '';
  // A Resevwa Goud offer is taken whole, by one person.
  const minHtg = sender ? String(Math.max(1, allowSplit ? Math.min(wholeHtg, Math.max(500, Math.ceil(wholeHtg / 5))) : wholeHtg)) : blank(b.min_order_htg) ? String(Math.max(1, Math.min(500, wholeHtg))) : num(b.min_order_htg, 'Minimum order');
  const maxHtg = sender ? String(Math.max(1, wholeHtg)) : blank(b.max_order_htg) ? String(Math.max(Number(minHtg), wholeHtg)) : num(b.max_order_htg, 'Maximum order');
  if (Number(maxHtg) < Number(minHtg)) throw bad('Maximum order must be at least the minimum.');
  // The whole ad must be worth at least one minimum order, or nobody could ever take it.
  if (Number(amount) * Number(price) < Number(minHtg)) throw bad(`The whole ad is worth ${(Number(amount) * Number(price)).toFixed(0)} HTG. Make the minimum order lower than that, or the amount bigger.`, 'RANGE');

  const ad = await tx(async (c) => {
    let pmIds2 = null;
    if (side === 'SELL') {
      if (!isMock() && !user.wallet_addr) throw bad('Link your wallet first (Deposit page).', 'WALLET');
      if (!pmIds.length) throw bad('Pick at least one of your payment accounts.');
      const usable = await links.usableAccountIds(c, user.id);
      const unverified = (await c.query('SELECT 1 FROM payment_methods WHERE id = ANY($1::uuid[]) AND user_id=$2 AND NOT verified', [pmIds, user.id])).rowCount;
      if (unverified) throw forbidden('A payment account is not verified. The name must match your ID.');
      if (pmIds.some((id) => !usable.includes(id))) throw bad('Pick your own or your linked payment accounts.');
      const pms = (await c.query('SELECT * FROM payment_methods WHERE id = ANY($1::uuid[])', [pmIds])).rows;
      if (pms.some((p) => !p.verified)) throw forbidden('A payment account is not verified. The name must match your ID.');
      pmIds2 = pmIds; types = [...new Set(pms.map((p) => p.type))];
    }
    if (!types.length || types.some((t) => !TYPES.includes(t))) throw bad('Pick how you get paid: MONCASH, NATCASH or BANK.');
    const feeRate = config.ownerNoFee && user.role === 'ADMIN' ? '0' : config.feeRate;   // OWNER_NO_FEE=on: the owner pays no platform fee on his own ads
    const flat = sq ? sq.flat_usdt : sender ? config.diasporaFlat : '0';
    // SELL ads hold the seller's USDT now: amount + 0.5%. A Resevwa Goud send also holds its one flat fee (0.5 USDT).
    // Entrepreneurs see a new Resevwa Goud offer first, then everyone.
    const look = sender ? await biz.firstLookMinutes(c) : { minutes: 0 };
    const reserve = side === 'SELL' && lockMode === 'NOW'
      ? (await c.query('SELECT ($1::numeric + trunc($1::numeric * $2::numeric, 6) + $3::numeric)::text AS r', [amount, feeRate, flat])).rows[0].r
      : '0';
    if (side === 'SELL' && lockMode === 'NOW') await wallet.lock(c, user.id, asset, reserve);
    const r = await c.query(
      `INSERT INTO ads (user_id, side, asset, price_htg, total_amount, remaining, min_order_htg, max_order_htg,
                        pay_type, payment_method_id, fee_rate, flat_fee, reserved, pay_types, pay_methods, lock_mode, wallet_addr, allow_split, sender, public_at, personal)
       VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, now() + make_interval(mins => $19), $20) RETURNING *`,
      [user.id, side, asset, price, amount, minHtg, maxHtg, types[0], pmIds2 ? pmIds2[0] : null, feeRate, flat, reserve, types, pmIds2, lockMode,
        side === 'SELL' && lockMode === 'NOW' ? user.wallet_addr || null : null, allowSplit, sender, look.minutes, personal]);
    if (sender && look.minutes > 0) await biz.announce(c, r.rows[0], look.minutes);
    const names = (await c.query(`SELECT ${PAY_NAMES('a')} FROM ads a WHERE a.id=$1`, [r.rows[0].id])).rows[0].pay_names;
    return { ...r.rows[0], pay_names: names, first_look_min: look.minutes };
  });
  // Real chain: hold the same amount in the contract so the seller cannot withdraw it while the ad is open.
  if (side === 'SELL' && lockMode === 'NOW') {
    try { await escrow.syncReserve(user.id, asset); }
    catch (e) {
      console.error('reserve failed, closing ad', e.message);
      await setAdStatus(user, ad.id, 'CLOSED').catch(() => {});
      throw conflict('Could not hold the funds on chain. The USDT must be in the wallet you use now (Profile, My wallets). Check your deposit has arrived and try again.', 'RESERVE_FAILED');
    }
  }
  return ad;
}

export async function listAds({ side, asset, pay_type, min_htg, business } = {}, viewer) {
  const where = [`a.status='ACTIVE'`, 'a.remaining > 0', 'u.banned = false', '(u.suspended_until IS NULL OR u.suspended_until < now())'];
  const args = [];
  const add = (sql, v) => { args.push(v); where.push(sql.replace('?', '$' + args.length)); };
  if (side && !['SELL', 'BUY'].includes(side)) side = 'SELL';
  if (side) add('a.side = ?', side);
  if (asset && ['USDT', 'USDC'].includes(asset)) add('a.asset = ?', asset);
  if (pay_type && ['MONCASH', 'NATCASH', 'BANK'].includes(pay_type)) add('? = ANY(a.pay_types)', pay_type);
  if (min_htg && /^\d{1,12}(\.\d{1,2})?$/.test(String(min_htg))) add('a.max_order_htg >= ?', min_htg);
  if (business) where.push("u.business_status = 'APPROVED'"); // Commercial Sellers only
  // New Resevwa Goud offers: agents in good standing see them first, then everyone. This is the wholesale shelf:
  // agents buy there and resell on the public board, so only agents get the head start.
  if (!(biz.agentKind(viewer || {}) && (await biz.state(viewer || {})).active)) {
    if (viewer?.id) { args.push(viewer.id); where.push(`(a.public_at <= now() OR a.user_id = $${args.length})`); }
    else where.push('a.public_at <= now()');
  }
  // Best price first: buyers want the lowest SELL price, sellers want the highest BUY price.
  // Best price first. At the same price an agent comes before anyone else.
  const agentFirst = `(CASE WHEN (u.is_agent AND u.agent_code IS NOT NULL) OR (u.addr_country IS NOT NULL AND u.addr_country !~* '^(haiti|ha[iï]ti|ayiti)$') THEN 0 ELSE 1 END)`;
  const order = (side === 'BUY' ? 'a.price_htg DESC, ' : 'a.price_htg ASC, ') + agentFirst;
  const r = await q(
    `SELECT a.id, a.side, a.asset, a.price_htg, a.remaining, a.min_order_htg, a.max_order_htg, a.pay_type, a.pay_types, a.created_at, a.lock_mode, a.allow_split, a.sender, a.public_at, (a.side='SELL' AND a.lock_mode='MATCH' AND COALESCE((SELECT wb.available FROM wallet_balances wb WHERE wb.user_id=u.id AND wb.asset=a.asset), 0) >= a.remaining * (1 + a.fee_rate)) AS funded, ${PAY_NAMES('a')},
            u.id AS owner_id, COALESCE(u.display_name, u.full_name) AS owner_name, (u.display_name IS NOT NULL) AS public_name, (u.business_status='APPROVED') AS is_business, u.business_type, (CASE WHEN NOT (u.book='ENTREPRENEUR' OR u.business_status='APPROVED') THEN NULL WHEN u.is_agent AND u.agent_code IS NOT NULL THEN 'HAITI' WHEN u.addr_country IS NOT NULL AND u.addr_country !~* '^(haiti|ha[iï]ti|ayiti)$' THEN 'OVERSEAS' END) AS agent_kind,  (u.avatar_mime IS NOT NULL) AS has_avatar, u.bio,
            u.created_at AS member_since, u.department, u.area, u.response_min, ${AWAY_COLS('u')}, ${STATS_SQL('u')}
     FROM ads a JOIN users u ON u.id=a.user_id
     WHERE ${where.join(' AND ')} ORDER BY ${order}, a.created_at LIMIT 100`, args);
  return r.rows;
}

// One ad, for a shared link (/a/:id). Also returns ads that are paused or closed, so the page can say so.
export async function getPublicAd(id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return null;
  const r = await q(
    `SELECT a.id, a.side, a.asset, a.price_htg, a.remaining, a.min_order_htg, a.max_order_htg, a.pay_type, a.pay_types, a.created_at, a.lock_mode, a.allow_split, a.status, a.sender, a.public_at, (a.side='SELL' AND a.lock_mode='MATCH' AND COALESCE((SELECT wb.available FROM wallet_balances wb WHERE wb.user_id=u.id AND wb.asset=a.asset), 0) >= a.remaining * (1 + a.fee_rate)) AS funded, ${PAY_NAMES('a')},
            (a.status='ACTIVE' AND a.remaining > 0 AND NOT u.banned AND (u.suspended_until IS NULL OR u.suspended_until < now()) AND u.closed_at IS NULL) AS open,
            u.id AS owner_id, COALESCE(u.display_name, u.full_name) AS owner_name, (u.display_name IS NOT NULL) AS public_name, (u.business_status='APPROVED') AS is_business, u.business_type, (CASE WHEN NOT (u.book='ENTREPRENEUR' OR u.business_status='APPROVED') THEN NULL WHEN u.is_agent AND u.agent_code IS NOT NULL THEN 'HAITI' WHEN u.addr_country IS NOT NULL AND u.addr_country !~* '^(haiti|ha[iï]ti|ayiti)$' THEN 'OVERSEAS' END) AS agent_kind,  (u.avatar_mime IS NOT NULL) AS has_avatar, u.bio,
            u.created_at AS member_since, u.department, u.area, u.response_min, ${AWAY_COLS('u')}, ${STATS_SQL('u')}
     FROM ads a JOIN users u ON u.id=a.user_id WHERE a.id=$1`, [id]);
  return r.rows[0] || null;
}

// Someone opened a shared link (not a link-preview robot).
export async function countLinkView(id) {
  await q('UPDATE ads SET link_views = link_views + 1 WHERE id=$1', [id]);
}

// The names of the accounts a sell ad pays into, for showing and sharing: MonCash, NatCash, Sogebank... (never numbers).
const PAY_NAMES = (a) => `(SELECT array_agg(DISTINCT COALESCE(NULLIF(pm.bank_name, ''), pm.type::text)) FROM payment_methods pm WHERE pm.id = ANY(${a}.pay_methods)) AS pay_names`;

export async function myAds(userId) {
  return (await q(`SELECT a.*, ${PAY_NAMES('a')} FROM ads a WHERE a.user_id=$1 ORDER BY a.created_at DESC`, [userId])).rows;
}

// Change an ad while nobody is in an order on it: price, order limits, how you get paid,
// and the amount (not for "lock now" sell ads: their USDT is already locked; close and post again for that).
const blank0 = (v) => v === undefined || v === null || String(v).trim() === '';
export async function updateAd(user, id, b) {
  return tx(async (c) => {
    const ad = (await c.query('SELECT * FROM ads WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!ad || ad.user_id !== user.id) throw notFound();
    if (ad.status === 'CLOSED') throw conflict('This ad is closed. Post a new one.');
    const open = (await c.query(`SELECT 1 FROM orders WHERE ad_id=$1 AND state <> ALL($2::order_state[]) LIMIT 1`, [id, ['COMPLETED', 'REFUNDED', 'CANCELLED_TIMEOUT']])).rowCount;
    // Orders keep the price they started with, so the price, limits and split switch can change any time.
    // The amount and the payment accounts are tied to the open order: those wait until it is finished.
    const touchesOrder = (!blank0(b.amount) && Number(b.amount) !== Number(ad.remaining)) || b.payment_method_ids || b.pay_types;
    if (open && touchesOrder) throw conflict('Someone is in an order on this ad. You can change the price now; the amount and payment accounts when the order is finished.', 'AD_BUSY');
    const blank = (v) => v === undefined || v === null || String(v).trim() === '';
    const price = blank(b.price_htg) ? ad.price_htg : num(b.price_htg, 'Price', 2, 1e6);
    if (!blank(b.price_htg) && ad.sender && Number(b.price_htg) !== Number(ad.price_htg)) throw bad('A Resevwa Goud price is set by the app. Close this one and send again to get today\'s price.', 'SENDER_PRICE');
    // A casual ad keeps the casual band when it is edited; an agent's ad keeps the agent band.
    if (!blank(b.price_htg) && !ad.sender) {
      if (biz.agentKind(user)) checkEntrepreneurPrice(ad.side, price); else checkCasualSellPrice(price);
    }
    const fixedAmount = ad.side === 'SELL' && ad.lock_mode !== 'MATCH';
    let remaining = ad.remaining;
    if (!blank(b.amount) && Number(b.amount) !== Number(ad.remaining)) {
      if (fixedAmount) throw bad('The USDT of this ad is already locked. To change the amount, close it and post a new one.', 'LOCKED_AMOUNT');
      remaining = num(b.amount, 'Amount', 6, 1e7);
    }
    const whole = Math.floor(Number(remaining) * Number(price));
    const minHtg = blank(b.min_order_htg) ? String(Math.max(1, Math.min(500, whole))) : num(b.min_order_htg, 'Minimum order');
    let maxHtg = blank(b.max_order_htg) ? String(Math.max(Number(minHtg), whole)) : num(b.max_order_htg, 'Maximum order');
    if (Number(maxHtg) < Number(minHtg)) throw bad('Maximum order must be at least the minimum.');
    // The biggest order can never be more than the whole ad (the form sends the old number when the amount or price goes down).
    if (Number(maxHtg) > whole && whole >= Number(minHtg)) maxHtg = String(whole);
    if (whole < Number(minHtg)) throw bad(`The whole ad is worth ${whole} HTG. Make the minimum order lower than that, or the amount bigger.`, 'RANGE');
    let types = ad.pay_types, methods = ad.pay_methods, first = ad.payment_method_id, firstType = ad.pay_type;
    if (ad.side === 'SELL' && b.payment_method_ids) {
      const ids = [...new Set([].concat(b.payment_method_ids))];
      if (!ids.length) throw bad('Pick at least one of your payment accounts.');
      const usable = await links.usableAccountIds(c, user.id);
      if (ids.some((x) => !usable.includes(x))) throw bad('Pick your own or your linked payment accounts.');
      const pms = (await c.query('SELECT * FROM payment_methods WHERE id = ANY($1::uuid[])', [ids])).rows;
      if (pms.length !== ids.length || pms.some((p) => !p.verified)) throw forbidden('A payment account is not verified. The name must match your ID.');
      methods = ids; types = [...new Set(pms.map((p) => p.type))]; first = ids[0]; firstType = types[0];
    }
    if (ad.side === 'BUY' && b.pay_types) {
      types = [...new Set([].concat(b.pay_types))];
      if (!types.length || types.some((x) => !['MONCASH', 'NATCASH', 'BANK'].includes(x))) throw bad('Pick how you pay: MONCASH, NATCASH or BANK.');
      firstType = types[0];
    }
    const allowSplit = b.allow_split === undefined ? ad.allow_split : (b.allow_split !== false && b.allow_split !== 'false');
    const r = await c.query(
      `UPDATE ads SET price_htg=$2, remaining=$3, total_amount = total_amount + ($3::numeric - remaining), min_order_htg=$4, max_order_htg=$5,
              pay_types=$6, pay_methods=$7, payment_method_id=$8, pay_type=$9, allow_split=$10 WHERE id=$1 RETURNING *`,
      [id, price, remaining, minHtg, maxHtg, types, methods, first, firstType, allowSplit]);
    const names = (await c.query(`SELECT ${PAY_NAMES('a')} FROM ads a WHERE a.id=$1`, [id])).rows[0].pay_names;
    return { ...r.rows[0], pay_names: names };
  });
}

export async function setAdStatus(user, id, status) {
  if (!['PAUSED', 'ACTIVE', 'CLOSED'].includes(status)) throw bad('Bad status.');
  const closed = await tx(async (c) => {
    const ad = (await c.query('SELECT * FROM ads WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!ad || (ad.user_id !== user.id && user.role !== 'ADMIN')) throw notFound(); // the admin may stop any ad
    if (ad.status === 'CLOSED') throw conflict('Ad is closed.');
    if (status === 'ACTIVE' && ad.remaining === '0.000000') throw conflict('Nothing left to sell.');
    // Turning a Vann / Achte ad back on asks the same as posting one: an agent, and for International Agents the minimum in the account.
    if (status === 'ACTIVE' && !ad.sender && user.id === ad.user_id && biz.agentKind(user)) await biz.requireAgent(user, c);
    if (status === 'ACTIVE' && ad.side === 'SELL' && ad.lock_mode === 'MATCH') {
      const ban = await matchBan(ad.user_id, c);
      if (ban) throw new HttpError(403, `You missed ${ban.count} locks. You can resume this ad after ${new Date(ban.until).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}. Ads that lock now still work.`, 'MATCH_BANNED');
    }
    if (status === 'CLOSED') {
      // Give back the USDT that is not inside an open order.
      if (ad.side === 'SELL' && Number(ad.reserved) > 0) await wallet.unlock(c, ad.user_id, ad.asset, ad.reserved);
      const r = await c.query(`UPDATE ads SET status='CLOSED', remaining=0, reserved=0 WHERE id=$1 RETURNING *`, [id]);
      return r.rows[0];
    }
    const r = await c.query('UPDATE ads SET status=$2 WHERE id=$1 RETURNING *', [id, status]);
    return r.rows[0];
  });
  if (status === 'CLOSED' && closed.side === 'SELL') {
    try { await escrow.syncReserve(closed.user_id, closed.asset); } catch (e) { console.error('reserve sync', e.message); } // the worker retries
  }
  return closed;
}

// A seller who did not lock for buyers MATCH_STRIKE_MAX times in MATCH_STRIKE_DAYS days cannot post or run
// lock-on-match ads until MATCH_BAN_DAYS days after the last miss. Returns null when they may.
export async function matchBan(userId, c = null) {
  const run = c ? c.query.bind(c) : q;
  const r = (await run(
    `SELECT COUNT(*)::int AS n, MAX(updated_at) AS last FROM orders
      WHERE seller_id=$1 AND no_lock_fault AND updated_at > now() - make_interval(days => $2)`,
    [userId, config.matchStrikeDays])).rows[0];
  if (r.n < config.matchStrikeMax) return null;
  const until = new Date(new Date(r.last).getTime() + config.matchBanDays * 86400000);
  return until > new Date() ? { count: r.n, until } : null;
}

// A sold-out ad whose orders are all finished has nothing left to do: close it by itself,
// so the person does not have to tidy up. (An order that is refunded puts the ad back to ACTIVE first, so it is not closed.)
export async function closeFinishedAds() {
  const rows = (await q(`SELECT a.id, a.user_id FROM ads a WHERE a.status='SOLD_OUT' AND a.remaining = 0
      AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.ad_id=a.id AND o.state NOT IN ('COMPLETED','REFUNDED','CANCELLED_TIMEOUT')) LIMIT 50`)).rows;
  let n = 0;
  for (const r of rows) {
    try { await setAdStatus({ id: r.user_id, role: 'USER' }, r.id, 'CLOSED'); n++; } catch (e) { console.error('auto close ad', r.id, e.message); }
  }
  return n;
}
