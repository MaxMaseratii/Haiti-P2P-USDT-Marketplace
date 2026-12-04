/* The logged-in dashboard: like a bank app. One page with everything (balance, quick actions, orders, ads, security),
   and one simple page for each action: Depo, Resevwa, Retrè, Anons, extra accounts.
   Text is written in English here; i18n-app.js shows it in Kreyòl or French. Uses the helpers from app.js. */

const FINAL = ['COMPLETED', 'REFUNDED', 'CANCELLED_TIMEOUT'];
const short = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');
const hideBal = () => { try { return localStorage.getItem('hideBal') === '1'; } catch { return false; } };
const balOf = (asset) => me.wallet.find((w) => w.asset === asset) || { available: '0', locked: '0' };

async function copyText(v) {
  try { await navigator.clipboard.writeText(v); } catch {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = v; document.body.append(ta); ta.select(); try { document.execCommand('copy'); } catch {} ta.remove();
  }
  toast(t('Copied.'));
}
const copyBtn = (v) => h('button', { type: 'button', class: 'cbtn', title: t('Copy'), 'aria-label': t('Copy'), onclick: () => copyText(v) }, icon('copy'));
const backHome = () => h('button', { type: 'button', class: 'btn alt sm', onclick: () => go('home') }, icon('arrow-l'), h('span', {}, 'Dashboard'));
const dcard = (title, sub, right, ...body) => h('div', { class: 'card dcard' },
  h('div', { class: 'dch' }, h('div', {}, h('h2', {}, title), sub ? h('p', {}, sub) : null), right || null), ...body);
const empty = (ic, text, ...btns) => h('div', { class: 'dempty' }, icon(ic), h('p', {}, text), btns.length ? h('div', { class: 'gactions' }, ...btns) : null);
const tokenMark = (asset) => asset === 'USDT' ? h('span', { class: 'dtok' }, h('img', { src: 'img/brand/usdt.png', alt: '' })) : h('span', { class: 'dtok c' }, asset);

// One order line: what, when, how much, where it stands.
function orderLine(o) {
  const buy = o.buyer_id === me.user.id, role = buy ? 'BUYER' : 'SELLER';
  const turn = (turnText(o.state, role, o.lock_mode) || '').startsWith('Your');
  return h('button', { type: 'button', class: 'oline' + (turn ? ' turn' : ''), onclick: () => go('order/' + o.id) },
    h('span', { class: 'oic ' + (buy ? 'in' : 'out') }, icon(buy ? 'arrow-d' : 'arrow-u')),
    h('span', { class: 'om' }, h('b', {}, h('span', {}, buy ? 'Bought' : 'Sold'), ' ' + usd2(o.amount) + ' ' + o.asset),
      h('small', {}, new Date(o.created_at).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' · #' + String(o.id).slice(0, 6).toUpperCase())),
    h('span', { class: 'oa' }, h('b', {}, money(o.total_htg, 0) + ' HTG'), statePill(o.state, role, o.lock_mode)));
}

// ---------- the dashboard ----------
async function accountHome(app) {
  const u = me.user, first = (u.display_name || u.full_name).split(' ')[0];
  const [orders, sells, buys, myAds, links, check] = await Promise.all([api('GET', '/orders').catch(() => []), api('GET', '/ads?side=SELL').catch(() => []),
    api('GET', '/ads?side=BUY').catch(() => []), api('GET', '/my/ads').catch(() => []), api('GET', '/links').catch(() => ({ mine: [] })), toCheckCard()]);
  const bestSell = sells.length ? Number(sells[0].price_htg) : null, bestBuy = buys.length ? Number(buys[0].price_htg) : null;
  const sum = (k) => me.wallet.reduce((a, w) => a + Number(w[k] || 0), 0);
  const avail = sum('available'), locked = sum('locked'), total = avail + locked;
  const hide = hideBal(), mask = (txt) => (hide ? '•••••' : txt);
  const usdt = balOf('USDT'), usdc = balOf('USDC');

  // Balance card, like a bank card.
  const bal = h('div', { class: 'card dbal' },
    h('div', { class: 'dbal-top' }, h('span', { class: 'eyebrow' }, 'Total balance'),
      h('div', { class: 'dbal-r' }, u.tier >= 1 ? h('span', { class: 'dstat ok' }, h('i'), 'ID verified') : h('span', { class: 'dstat warn' }, h('i'), 'ID not checked yet'),
        h('button', { type: 'button', class: 'eye', title: t(hide ? 'Show' : 'Hide'), onclick: () => { try { localStorage.setItem('hideBal', hide ? '0' : '1'); } catch {} route(); } }, icon(hide ? 'eyeoff' : 'eye')))),
    h('div', { class: 'dbal-v' }, mask(money(total)), h('small', {}, ' USD')),
    h('div', { class: 'dbal-s' }, bestBuy ? h('span', {}, '≈ ' + mask(money(total * bestBuy, 0)) + ' HTG · ', h('span', {}, 'at the best selling price now')) : h('span', {}, 'USDT + USDC, 1 = 1 US dollar')),
    h('div', { class: 'dbal-a' },
      h('div', {}, h('span', {}, 'USDT'), h('b', {}, mask(money(usdt.available)))),
      h('div', {}, h('span', {}, 'USDC'), h('b', {}, mask(money(usdc.available)))),
      h('div', {}, h('span', {}, icon('lock'), ' ', h('span', {}, 'Locked (kadnase)')), h('b', {}, mask(money(locked)))),
      h('div', {}, h('span', {}, 'Available'), h('b', {}, mask(money(avail))))));

  // One row of equal buttons: money in and out, then the market. Same size, same line.
  const postAd = (side) => () => { window.__adForm = true; window.__adSide = side; go('ads'); };
  const qa = (ic, label, fn) => h('button', { type: 'button', class: 'dqa', onclick: fn }, h('span', { class: 'dqi' }, icon(ic)), h('span', { class: 'dql' }, label));
  const quick = h('div', { class: 'dqas' }, ...(u.entrepreneur ? [
    qa('download', 'Deposit', () => go('deposit')),
    qa('inbox', 'Receive', () => go('receive')),
    qa('upload', 'Withdraw', () => go('withdraw')),
    qa('coins', t('Sell USDT'), postAd('SELL')),
    qa('plus', t('Buy USDT'), postAd('BUY')),
    qa('megaphone', t('Ads'), () => go('ads')),
    qa('chart', 'MarketPlace', () => { window.__mkAll = true; go('market'); }),
    qa('users', t('Affiliate'), () => go('invite')),
  ] : [
    qa('send', t('Get gourdes'), () => go('send')),
    qa('download', 'Deposit', () => go('deposit')),
    qa('upload', 'Withdraw', () => go('withdraw')),
    qa('bank', t('Payment accounts'), () => go('receive')),
    u.book === 'DIASPORA' ? qa('receipt', t('My exchanges'), () => go('ads')) : qa('plus', t('Buy USDT'), () => { marketSide = 'SELL'; go('market'); }),
    qa('chart', 'MarketPlace', () => go('market')),
    qa('building', t('Entrepreneur'), () => go('profile/business')),
    qa('users', t('Affiliate'), () => go('invite')),
  ]));

  // My orders, right on the dashboard: the ones waiting for me first.
  const isTurn = (o) => (o.buyer_id === u.id && o.state === 'AWAITING_PAYMENT') || (o.seller_id === u.id && o.state === 'PAID_CLAIMED');
  const open = orders.filter((o) => !FINAL.includes(o.state)).sort((a, b) => isTurn(b) - isTurn(a));
  let tab = open.length ? 'open' : 'all';
  const olist = h('div', { class: 'olist' });
  const seg = h('div', { class: 'dseg' });
  const paintOrders = () => {
    const rows = tab === 'open' ? open : tab === 'done' ? orders.filter((o) => FINAL.includes(o.state)) : orders;
    seg.replaceChildren(...[['open', 'Active', open.length], ['done', 'Finished'], ['all', 'All', orders.length]].map(([k, label, n]) =>
      h('button', { type: 'button', class: k === tab ? 'on' : '', onclick: () => { tab = k; paintOrders(); } }, h('span', {}, label), n ? h('em', {}, String(n)) : null)));
    olist.replaceChildren(...(rows.length ? rows.slice(0, 6).map(orderLine)
      : [u.entrepreneur ? empty('receipt', tab === 'open' ? 'No order in progress.' : 'No orders yet. Press Buy or Sell to start.',
        h('button', { class: 'btn sm', onclick: () => { marketSide = 'SELL'; go('market'); } }, 'Buy'), h('button', { class: 'btn alt sm', onclick: () => { marketSide = 'BUY'; go('market'); } }, 'Sell'))
        : empty('receipt', tab === 'open' ? 'No order in progress.' : 'No exchange yet.', h('button', { class: 'btn sm', onclick: () => go('send') }, icon('send'), ' ', h('span', {}, 'Get gourdes in Haiti')))]));
  };
  paintOrders();
  const ordersCard = dcard('My orders', open.filter(isTurn).length ? null : 'Your purchases and sales, the newest first.',
    orders.length > 6 || orders.length ? h('button', { type: 'button', class: 'linkbtn', onclick: () => go('orders') }, 'See all') : null, seg, olist);
  if (open.filter(isTurn).length) ordersCard.querySelector('.dch > div').append(h('p', { class: 'dturn' }, icon('bolt'), ' ', h('span', {}, 'An order is waiting for you.')));

  // An order in progress is the first thing on the page: nobody has to look for it.
  const nowCard = open.length ? h('div', { class: 'card dnow' + (open.some(isTurn) ? ' turn' : '') },
    h('div', { class: 'dnow-h' }, h('span', { class: 'livedot' }), ' ', h('b', {}, t('An order is in progress'))),
    h('div', { class: 'olist' }, open.slice(0, 3).map(orderLine)),
    h('button', { type: 'button', class: 'btn good big-btn', onclick: () => go('order/' + open[0].id) }, t('Open the order'), ' →')) : null;

  // Buyers waiting now: a person with USDT sells straight to one of them, without posting anything.
  const waiting = buys.filter((a) => a.owner_id !== u.id).slice(0, 3);
  const buyersCard = waiting.length ? h('div', { class: 'card dcard' },
    h('div', { class: 'dch' }, h('div', {}, h('h2', {}, t('Buyers waiting now')), h('p', {}, t('Have USDT? Sell to one of them now. No ad to post.'))),
      h('a', { href: '#market', onclick: (e) => { e.preventDefault(); marketSide = 'BUY'; go('market'); } }, h('span', {}, 'See all'), ' →')),
    h('div', { class: 'olist' }, waiting.map((a) => h('div', { class: 'rline' },
      avatarEl(a.owner_id, a.owner_name, a.has_avatar),
      h('span', { class: 'om', style: 'flex:1;display:flex;flex-direction:column' }, h('b', {}, a.owner_name), h('small', {}, t('Buys') + ' ' + usd2(a.remaining) + ' ' + a.asset + ' · ' + money(a.price_htg) + ' HTG')),
      h('button', { type: 'button', class: 'btn good sm', onclick: () => takeAd(a) }, t('Sell USDT')))))) : null;

  // My ads.
  const live = myAds.filter((a) => a.status !== 'CLOSED');
  const adsCard = dcard('My ads', live.length ? null : 'Sell or buy at your own price.', h('button', { type: 'button', class: 'linkbtn', onclick: () => go('ads') }, 'See all'),
    live.length ? h('div', { class: 'alist' }, live.slice(0, 3).map((a) => h('button', { type: 'button', class: 'aline', onclick: () => go('ads') },
      h('span', { class: 'aside ' + (a.side === 'SELL' ? 'out' : 'in') }, a.side === 'SELL' ? 'Sell' : 'Buy'),
      h('span', { class: 'om' }, h('b', {}, usd2(a.remaining) + ' ' + a.asset), h('small', {}, money(a.price_htg) + ' HTG')),
      h('span', { class: 'pill ' + (a.status === 'ACTIVE' ? 'good' : 'warn') }, a.status === 'ACTIVE' ? 'Active' : 'Paused')))) : null,
    live.length ? null : h('p', { class: 'mute small' }, t('Use "Sell USDT/USDC" or "Buy USDT/USDC" above to post one.')));

  const pms = me.payment_methods.filter((p) => !p.linked && p.verified);
  // What is left to do: only the steps not done yet. When all is done, the card goes away.
  const todo = [
    [u.tier >= 1, 'id', t('Check my ID'), t('Once, 2 minutes.'), () => go('profile')],
    [!!u.about_ok, 'user', t('About you'), t('Country, city, date of birth.'), () => aboutModal(() => route())],
    [pms.length > 0, 'bank', t('Add where you receive gourdes'), 'MonCash / NatCash / ' + t('Bank'), () => go('receive')],
    [!!u.wallet_addr, 'wallet', t('Connect my wallet'), t('Binance Wallet is the easiest.'), () => go('deposit')],
    [!!u.has_password, 'lock', t('Add a password'), t('Log in faster.'), () => go('profile/password')],
    [!!u.has_avatar, 'camera', t('Add my photo'), t('People trust a real face.'), () => go('profile')],
    ...(u.entrepreneur ? [[!!u.display_name && !!u.bio, 'building', t('Finish my business profile'), t('Buyers check it before they exchange.'), () => go('profile/business')]] : []),
  ];
  const left = todo.filter((x) => !x[0]);
  const todoCard = left.length ? h('div', { class: 'card dtodo' },
    h('div', { class: 'dtodo-h' }, h('b', {}, t('Left to do')), h('span', { class: 'dtodo-n' }, (todo.length - left.length) + ' / ' + todo.length),
      h('div', { class: 'meter-bar' }, h('i', { style: 'width:' + Math.round(100 * (todo.length - left.length) / todo.length) + '%' }))),
    h('div', { class: 'dtodo-l' }, left.map(([, ic, title, sub, fn]) => h('button', { type: 'button', class: 'dtask', onclick: fn },
      h('span', { class: 'dtask-i' }, icon(ic)), h('span', { class: 'om' }, h('b', {}, title), h('small', {}, sub)), h('span', { class: 'ftgo' }, '›'))))) : null;

  // Tablo: balance, one row of buttons, what is left to do, then orders, ads and the calculator.
  // "Continue your exchange" only when there is really one to continue. A live ad of mine shows in its place.
  const resume = sendResumeCard(orders, myAds.filter((a) => a.user_id === u.id || a.user_id === undefined));
  const liveSell = live.filter((a) => a.status === 'ACTIVE');
  const adNow = !resume && liveSell.length ? h('button', { type: 'button', class: 'card sresume', onclick: () => go('ads') },
    h('span', { class: 'sr-go' }, h('span', { class: 'sr-ic' }, icon('megaphone')),
      h('span', { class: 'sr-t' }, h('b', {}, t('Your ad is live') + ' · ' + usd2(liveSell[0].remaining) + ' ' + liveSell[0].asset),
        h('small', {}, money(liveSell[0].price_htg) + ' HTG · ' + t('We tell you when someone orders.'))),
      h('span', { class: 'ftgo' }, '›'))) : null;
  app.append(
    Object.assign(pageHead(h('span', {}, h('span', {}, 'Hello'), ', ' + first)), { className: 'phead home' }),
    ...(check ? [check] : []),
    ...(nowCard ? [nowCard] : []),
    bal, quick,
    ...(resume ? [resume] : []), ...(adNow ? [adNow] : []),
    ...(todoCard ? [todoCard] : []),
    u.entrepreneur ? h('div', { class: 'dgrid' }, h('div', { class: 'dcol' }, ordersCard, adsCard), h('div', { class: 'dcol' }, sendCalcCard(), bizCard()))
      : h('div', { class: 'dgrid even' }, h('div', { class: 'dcol' }, sendCalcCard(), buyersCard), h('div', { class: 'dcol' }, ordersCard)));
}

// ---------- all my orders ----------
async function ordersView(app) {
  const list = await api('GET', '/orders');
  app.append(pageHead('My orders', 'Every purchase and sale, the newest first.', backHome()),
    h('div', { class: 'card dcard' }, list.length ? h('div', { class: 'olist' }, list.map(orderLine))
      : empty('receipt', 'No orders yet. Press Buy or Sell to start.', h('button', { class: 'btn sm', onclick: () => go('market') }, 'Open the MarketPlace'))));
}

// ---------- Depo: put crypto in to sell ----------
async function depositView(app) {
  const u = me.user, chain = cfg.chain;
  const sendOnly = u.book === 'DIASPORA';
  const asset = h('select', {}, h('option', {}, 'USDT'), h('option', {}, 'USDC'));
  const amt = h('input', { inputmode: 'decimal', placeholder: '100' });
  const step = (n, title, sub, ...body) => h('div', { class: 'card dcard dstep' }, h('div', { class: 'dch' }, h('div', { class: 'dsn' }, String(n)), h('div', {}, h('h2', {}, title), sub ? h('p', {}, sub) : null)), ...body);
  const walletBox = u.wallet_addr
    ? h('div', {},
      binanceSwitch(route),
      h('div', { class: 'addr' }, h('span', { class: 'dstat ok' }, h('i'), 'Connected'), h('code', {}, u.wallet_addr), copyBtn(u.wallet_addr)),
      chain ? h('button', { class: 'btn alt sm', onclick: () => changeWallet(route) }, 'Change wallet') : null)
    : h('div', {},
      binanceSwitch(route),
      h('p', { class: 'mute' }, t('Or use another wallet, such as MetaMask, Trust Wallet or Brave, on Arbitrum. You sign once. It costs nothing.')),
      h('button', { class: 'btn alt', onclick: () => connectWallet(route) }, icon('wallet'), ' ', h('span', {}, 'Connect another wallet')));
  app.append(
    pageHead(sendOnly ? 'Swap for your family' : 'Deposit to sell', sendOnly ? 'Buy the USDT in Binance with your card. Withdraw on Arbitrum only, then deposit it here.' : 'Put USDT or USDC in your Ayiti P2P account. Then post an ad to sell it.', backHome()),
    h('div', { class: 'dgrid' },
      h('div', { class: 'dcol' },
        cfg.onramp ? buyCardBox() : changeMoneyBox(),
        step(1, 'Connect my wallet', 'The wallet you send from.', walletBox),
        step(2, 'Transfer from your wallet to your Ayiti P2P account', 'Choose USDT or USDC and how much.',
          h('div', { class: 'row' }, h('div', {}, h('label', {}, 'Asset'), asset), h('div', {}, h('label', {}, 'Amount'), amt)),
          h('button', { class: 'btn', onclick: act(async () => {
            if (!(Number(amt.value) > 0)) throw new Error(t('Type an amount.'));
            if (chain) { if (!u.wallet_addr) throw new Error(t('Connect your wallet first.')); await chainDeposit(asset.value, amt.value); }
            else { await api('POST', '/wallet/dev-deposit', { asset: asset.value, amount: amt.value }); toast(t('Test deposit added.')); }
            me = await api('GET', '/me'); route();
          }) }, icon('download'), ' ', h('span', {}, 'Deposit')),
          h('p', { class: 'mute small' }, 'Your wallet asks you to confirm two times: allow, then send. The network cost is a few cents in ETH on Arbitrum.'),
          h('div', { class: 'warn-note' }, 'Only on the Arbitrum One network. Never send from another network: the money can be lost.')),
        step(3, 'Post an ad', 'When the deposit shows in your balance, sell at your price.',
          h('button', { class: 'btn alt', onclick: () => { window.__adForm = true; go('ads'); } }, icon('megaphone'), ' ', h('span', {}, 'Post an ad')))),
      h('div', { class: 'dcol' }, balancesCard(),
        dcard('Network', null, null, kv([['Network', 'Arbitrum One'], ['Tokens', 'USDT · USDC'],
          ...(chain ? [['Contract', h('span', { class: 'addr sm' }, h('code', {}, short(chain.contract)), copyBtn(chain.contract))]] : [])]),
          h('p', { class: 'mute small' }, 'Your crypto is held by a public smart contract. You can always take it back with Withdraw.')))));
}

function balancesCard() {
  const hide = hideBal(), mask = (x) => (hide ? '•••••' : x);
  return dcard('My balance', null, null, h('div', { class: 'blist' }, ['USDT', 'USDC'].map((a) => {
    const b = balOf(a);
    return h('div', { class: 'bline' }, tokenMark(a), h('span', { class: 'om' }, h('b', {}, a), h('small', {}, h('span', {}, 'Locked'), ': ' + mask(money(b.locked)))),
      h('span', { class: 'oa' }, h('b', {}, mask(money(b.available))), h('small', {}, 'Available')));
  })));
}

// ---------- Resevwa: where I receive money (crypto and gourdes), to see and copy ----------
async function receiveView(app) {
  const u = me.user, nets = cfg.networks || [];
  const netName = (id) => (nets.find((n) => n.id === id) || {}).label || id;
  const line = (logo, title, value, sub) => h('div', { class: 'rline' }, logo, h('span', { class: 'om' }, h('small', {}, title), h('b', { class: 'mono' }, value), sub ? h('small', {}, sub) : null), copyBtn(value));
  const img = (src) => h('span', { class: 'acclogo' }, h('img', { src, alt: '' }));
  const crypto = h('div', {});
  const paintCrypto = (edit) => {
    const none = (logo, title, sub) => h('div', { class: 'rline' }, logo, h('span', { class: 'om' }, h('small', {}, title), h('b', { class: 'mute' }, 'Not saved yet'), sub ? h('small', {}, sub) : null),
      h('button', { type: 'button', class: 'btn alt sm', onclick: () => paintCrypto(true) }, icon('plus'), ' ', h('span', {}, 'Add')));
    const rows = [
      u.binance_uid ? line(img('img/brand/binance.png'), 'Binance UID', u.binance_uid, 'Binance to Binance: no network fee.') : none(img('img/brand/binance.png'), 'Binance UID', 'Binance to Binance: no network fee.'),
      u.payout_addr ? line(tokenMark('USDT'), h('span', {}, h('span', {}, 'Address on'), ' ' + netName(u.payout_network)), u.payout_addr) : none(tokenMark('USDT'), 'Arbitrum One address (or another network)'),
      u.wallet_addr ? line(icon('wallet'), 'My connected wallet (Arbitrum One)', u.wallet_addr) : null].filter(Boolean);
    crypto.replaceChildren(dcard('Crypto: USDT / USDC', 'Where you receive your crypto.',
      h('button', { type: 'button', class: 'btn alt sm', onclick: () => paintCrypto(!edit) }, icon('pencil'), ' ', h('span', {}, edit ? 'Close' : 'Edit')),
      rows.length ? h('div', { class: 'rlist' }, rows) : empty('wallet', 'Nothing saved yet. Add your Binance UID or a wallet address.'),
      edit ? payoutForm() : null));
  };
  paintCrypto(false);
  const pms = me.payment_methods.filter((p) => !p.linked);
  const linked = me.payment_methods.filter((p) => p.linked);
  const gourdes = dcard('Gourdes: MonCash, NatCash, Bank', 'Buyers pay you into these accounts. The name must match your ID.',
    h('button', { type: 'button', class: 'btn alt sm', onclick: () => go('profile/pay') }, icon('plus'), ' ', h('span', {}, 'Add')),
    pms.length ? h('div', { class: 'rlist' }, pms.map((p) => h('div', { class: 'rline' }, accLogo(p),
      h('span', { class: 'om' }, h('small', {}, p.bank_name || PAY_NAME[p.type] || p.type), h('b', { class: 'mono' }, p.account_ref), h('small', {}, p.account_name)),
      h('span', { class: 'pill ' + (p.verified ? 'good' : 'warn') }, p.verified ? 'verified' : 'name does not match ID'),
      copyBtn(p.account_ref),
      h('button', { type: 'button', class: 'cbtn', title: t('Remove'), 'aria-label': t('Remove'), onclick: () => removeAccount(p) }, icon('trash')))))
      : empty('bank', 'None yet. Add one after your ID check is approved.', h('button', { class: 'btn sm', onclick: () => go('profile/pay') }, 'Add account')));
  const extra = dcard('Add extra accounts to receive', 'Accounts of other verified people, when one account is not enough.',
    h('button', { type: 'button', class: 'linkbtn', onclick: () => go('linked') }, 'Open'),
    linked.length ? h('div', { class: 'rlist' }, linked.map((p) => h('div', { class: 'rline' }, accLogo(p),
      h('span', { class: 'om' }, h('small', {}, p.bank_name || PAY_NAME[p.type] || p.type), h('b', { class: 'mono' }, p.account_ref), h('small', {}, p.account_name)), copyBtn(p.account_ref))))
      : h('p', { class: 'mute' }, h('span', {}, 'One-time fee per extra account:'), ' ' + (cfg.link_fee || '2.50') + ' USDT.'));
  app.append(pageHead('Receive', 'Your saved accounts. Copy them, change them or add more.', backHome()),
    h('div', { class: 'dgrid even' }, h('div', { class: 'dcol' }, crypto), h('div', { class: 'dcol' }, gourdes, extra)));
}

function removeAccount(p) {
  modal(t('Remove this account?'), h('p', {}, (p.bank_name || PAY_NAME[p.type] || p.type) + ' · ' + p.account_ref),
    [{ label: t('Keep') }, { label: t('Remove'), cls: 'danger', run: async () => { await api('POST', `/payment-methods/${p.id}/remove`); me = await api('GET', '/me'); toast(t('Removed.')); route(); } }]);
}

// Binance UID and/or a wallet on a network (the form).
function payoutForm() {
  const u = me.user, nets = cfg.networks || [];
  const uid = h('input', { inputmode: 'numeric', placeholder: 'Binance UID, for example 123456789', value: u.binance_uid || '' });
  const net = h('select', {}, nets.map((n) => h('option', { value: n.id, selected: n.id === (u.payout_network || cfg.network) }, n.label)));
  const addr = h('input', { placeholder: 'Wallet address on that network', value: u.payout_addr || '' });
  const hint = h('div', { class: 'mute small' });
  const paint = () => { const n = nets.find((x) => x.id === net.value) || {}; hint.textContent = (n.fee || '') + (n.auto ? '. Automatic payouts work on this network.' : '. Saved for staff payouts. Not automatic yet.'); };
  net.addEventListener('change', paint); paint();
  return h('div', { class: 'dform' },
    h('label', { class: 'withlogo' }, h('img', { src: 'img/brand/binance.png', alt: '' }), 'Binance UID'), uid,
    h('label', {}, 'Or a wallet: choose the network'), net, hint,
    h('label', {}, 'Wallet address'), addr,
    h('div', { class: 'warn-note', style: 'margin-top:10px' }, 'Be careful. If you pick the wrong network, the money can be lost forever. Always check the network and the address.'),
    h('button', { class: 'btn', onclick: act(async () => { await api('PUT', '/me/payout', { binance_uid: uid.value, network: addr.value ? net.value : undefined, address: addr.value }); me = await api('GET', '/me'); toast(t('Saved.')); route(); }) }, 'Save'));
}

// ---------- Retrè: take crypto out ----------
async function withdrawView(app) {
  const u = me.user, chain = cfg.chain, fee = Number(cfg.withdraw_fee || 1);
  const asset = h('select', {}, h('option', {}, 'USDT'), h('option', {}, 'USDC'));
  const amt = h('input', { inputmode: 'decimal', placeholder: '0.00' });
  const saved = u.payout_network === cfg.network && u.payout_addr ? u.payout_addr : '';
  // Coming from an order with "send it to …": prefill that address and the amount.
  let pre = null; try { pre = JSON.parse(sessionStorage.getItem('sendTo') || 'null'); sessionStorage.removeItem('sendTo'); } catch {}
  const to = h('input', { placeholder: '0x… (Arbitrum One)', value: (pre && pre.to) || saved || u.wallet_addr || '' });
  if (pre && pre.amount) setTimeout(() => { amt.value = pre.amount; asset.value = pre.asset || 'USDT'; upd(); }, 0);
  const out = h('b', {}, '—');
  const upd = () => { const v = Number(amt.value || 0); out.textContent = v > fee ? usd2(v - fee) + ' ' + asset.value : '—'; };
  amt.addEventListener('input', upd); asset.addEventListener('change', upd);
  const pick = (label, v) => v ? h('button', { type: 'button', class: 'chipbtn', onclick: () => { to.value = v; } }, h('span', {}, label), ' ' + short(v)) : null;
  app.append(pageHead('Withdraw', 'Send USDT or USDC from your Ayiti P2P account to your wallet or to Binance.', backHome()),
    h('div', { class: 'dgrid' },
      h('div', { class: 'dcol' }, dcard('Withdraw', null, null,
        h('div', { class: 'row' }, h('div', {}, h('label', {}, 'Asset'), asset),
          h('div', {}, h('label', {}, 'Amount'), h('div', { class: 'maxwrap' }, amt, h('button', { type: 'button', class: 'maxbtn', onclick: () => { amt.value = String(Math.floor(Number(balOf(asset.value).available) * 100) / 100); upd(); } }, 'Max')))),
        h('label', {}, 'Send to (Arbitrum One address)'), to,
        h('div', { class: 'chips' }, pick('My wallet', u.wallet_addr), saved && saved !== u.wallet_addr ? pick('Saved address', saved) : null),
        h('p', { class: 'mute small' }, 'To send to Binance: in Binance, choose Deposit, USDT, network Arbitrum One, and paste that address here.'),
        h('div', { class: 'sumbox' }, kv([['Withdraw fee (you need no BNB)', fee + ' USDT/USDC'], ['You receive', out]])),
        h('button', { class: 'btn', onclick: act(async () => {
          if (!(Number(amt.value) > fee)) throw new Error(t('The amount must be bigger than the network fee.'));
          if (!chain) throw new Error(t('Test mode: withdrawals are not live here.'));
          await chainWithdraw(asset.value, amt.value, to.value.trim()); me = await api('GET', '/me'); route();
        }) }, icon('upload'), ' ', h('span', {}, 'Withdraw')),
        h('p', { class: 'mute small' }, 'You only sign in your wallet. You need no ETH.'),
        h('p', { class: 'mute small' }, t('The USDT leaves from the wallet open in your app now. To take USDT from another of your wallets, switch to it in your app first.')),
        h('div', { class: 'warn-note' }, 'Check the address two times. A transfer on the blockchain cannot be undone.'))),
      h('div', { class: 'dcol' }, balancesCard(), walletCard(route),
        dcard('Receive', 'Your saved Binance UID and addresses.', null, h('button', { class: 'btn alt full', onclick: () => go('receive') }, icon('inbox'), ' ', h('span', {}, 'See my accounts'))))));
}

// ---------- A buy ad for a person without an Entrepreneur account ----------
function personalBuyCard() {
  const band = (cfg.bands && cfg.bands.personal) || [135, 145];
  const lo = band[0], hi = band[1];
  const amount = h('input', { inputmode: 'decimal', value: '50' });
  const price = h('input', { inputmode: 'decimal', value: String(lo) });
  const worth = h('p', { class: 'mute small' });
  const paint = () => { const v = Number(amount.value) * Number(price.value); worth.textContent = v > 0 ? tf('You will pay {n} gourdes.', { n: money(v, 0) }) : ''; };
  amount.addEventListener('input', paint); price.addEventListener('input', paint); paint();
  const ticks = h('div', { class: 'ticks' }, ['MONCASH', 'NATCASH', 'BANK'].map((tp) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', value: tp, checked: tp !== 'BANK' }), h('span', {}, h('b', {}, PAY_NAME[tp])))));
  return h('div', { class: 'card dcard' },
    h('div', { class: 'dch' }, h('div', {}, h('h2', {}, t('Post a buy ad')), h('p', {}, t('Post the price you want, from 135 gourdes. Everyone sees it. A person with USDT, in Haiti or abroad, sells to you directly.')))),
    h('div', { class: 'row' },
      h('div', {}, h('label', {}, t('How many USDT?')), amount, h('p', { class: 'mute small' }, tf('Up to {n} USDT.', { n: cfg.personal_buy_max || 500 }))),
      h('div', {}, h('label', {}, t('Your price (gourdes for 1 USDT)')), price, h('p', { class: 'mute small' }, tf('From {lo} to {hi} gourdes.', { lo, hi })))),
    worth,
    h('label', {}, t('I can pay with (tick all you want)')), ticks,
    h('p', { class: 'mute small' }, t('One buy ad at a time. The USDT arrives in your Ayiti P2P account. To post more ads, open an Entrepreneur account.')),
    h('div', { class: 'gactions' }, h('button', { class: 'btn good', onclick: act(async () => {
      if (me.user.tier < 1) return modal(t('Verify your ID first'), h('p', {}, t('Everyone who trades checks their ID once. It takes 3 minutes: photos of your ID and a short video.')),
        [{ label: t('Cancel') }, { label: t('Verify my ID'), cls: 'good', run: () => go('profile') }]);
      const pay = [...ticks.querySelectorAll('input:checked')].map((x) => x.value);
      if (!pay.length) throw new Error(t('Tick at least one payment method.'));
      const made = await api('POST', '/ads', { side: 'BUY', asset: 'USDT', amount: amount.value, price_htg: price.value, pay_types: pay });
      toast(t('Ad posted.')); me = await api('GET', '/me'); await route();
      if (made && made.id) shareAd(made, t('Your ad is live. Share it on your social media so more people see it.'));
    }) }, icon('megaphone'), ' ', h('span', {}, t('Post my buy ad')))));
}

// ---------- Anons: post an ad, see my ads ----------
async function adsView(app) {
  if (!me.user.entrepreneur) {
    const mine = await api('GET', '/my/ads').catch(() => []);
    window.__adForm = false;
    // In Haiti, without an Entrepreneur account: one buy ad, 135 to 145. Everyone sees it and can sell to it.
    if (me.user.book !== 'DIASPORA') return app.append(
      pageHead(t('My ads'), t('Buy USDT at your price when nobody sells at it.')),
      mine.length ? adsHub(mine) : null,
      mine.some((a) => a.side === 'BUY' && a.status !== 'CLOSED') ? null : personalBuyCard());
    return app.append(
      pageHead('My exchanges', 'Each exchange, the newest first.', h('button', { class: 'btn sm', onclick: () => go('send') }, icon('send'), ' ', h('span', {}, 'New exchange'))),
      mine.length ? adsHub(mine) : h('div', { class: 'card dcard' }, empty('send', 'No exchange yet.', h('button', { class: 'btn', onclick: () => go('send') }, icon('send'), ' ', h('span', {}, 'Get gourdes in Haiti')))));
  }
  let loadErr = null;
  const band = cfg.bands || { diaspora: [134, 136], public: [140, 145], bank: null };
  const dLo = band.diaspora[0], dHi = band.diaspora[1], pLo = band.public[0], pHi = band.public[1];
  const commercial = me.user.business_status === 'APPROVED';
  const sendOnly = me.user.book === 'DIASPORA';
  const mine = await api('GET', '/my/ads').catch((e) => { loadErr = e; console.error('my ads', e); return []; });
  const f = {};
  const pms = (me.payment_methods || []).filter((p) => p.verified && p.active !== false);
  const tick = (value, label, sub) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', value, checked: true }), h('span', {}, h('b', {}, label), sub ? h('small', { class: 'mute' }, ' ' + sub) : null));
  let side = window.__adSide === 'BUY' ? 'BUY' : 'SELL'; window.__adSide = null;
  // The steps to finish before posting, right on this page (each one with its own button).
  const readyBox = h('div', {});
  const paintReady = () => readyBox.replaceChildren(readySteps(side, () => { window.__adForm = true; route(); }));
  const sideSeg = h('div', { class: 'seg' });
  // Selling USDT: the buyer sends the gourdes to one of these accounts. No account yet? Add it right here, in a window.
  const pmTick = (p) => tick(p.id, p.bank_name || PAY_NAME[p.type], `${p.account_ref} · ${p.account_name}` + (p.linked ? ' (extra)' : ''));
  const sellTicks = h('div', { class: 'ticks' }, pms.map(pmTick));
  const addAccTxt = h('span', {});
  const addAccBtn = h('button', { type: 'button', class: 'btn alt sm addaccbtn', onclick: () => addPayAccount((list) => { list.forEach((p) => { pms.push(p); sellTicks.append(pmTick(p)); }); paintPms(); }) },
    icon('plus'), ' ', addAccTxt);
  const noAcc = h('p', { class: 'mute small' }, t('Where should buyers send your gourdes? Add the account that gets the money.'));
  const paintPms = () => { noAcc.classList.toggle('hidden', pms.length > 0); addAccTxt.textContent = t(pms.length ? 'Add another payment method' : 'Add a payment method to receive the amount in gourdes'); };
  const sellBox = h('div', {}, h('label', {}, 'I accept payment in (tick all you want)'), noAcc, sellTicks, addAccBtn);
  paintPms();
  // Buying USDT: the address or UID they type is where it goes. No connected wallet.
  const recvUid = h('input', { placeholder: t('Binance UID, or any other UID'), value: me.user.binance_uid || '' });
  const recvAddr = h('input', { placeholder: t('Binance, Coinbase, or any USDT address'), value: me.user.payout_network === cfg.network ? me.user.payout_addr || '' : '' });
  const buyBox = h('div', { class: 'hidden' }, h('label', {}, 'I can pay with (tick all you want)'),
    h('div', { class: 'ticks' }, ['MONCASH', 'NATCASH', 'BANK'].map((tp) => tick(tp, PAY_NAME[tp]))),
    h('div', { class: 'recvbox' }, h('label', {}, t('Where do you want to receive the USDT?')),
      h('p', { class: 'mute small' }, t('Write any address or UID. You do not connect a wallet. Only someone selling USDT does.')),
      recvUid, recvAddr,
      // Say the network plainly: an address on the wrong network can lose the money.
      h('div', { class: 'warn-note', style: 'margin-top:8px' }, h('b', {}, t('Network:') + ' ' + ((cfg.chain && cfg.chain.label) || cfg.network)), ' ',
        t('The address must be on this network. In Binance: Deposit, USDT, then pick this network and copy the address.'))));
  // Sell ads: lock the USDT now, or post fast and lock when a buyer orders.
  let lockMode = 'NOW';
  const lockSeg = h('div', { class: 'lockpick' });
  const feeTxt = h('span', {});
  const feeOnly = h('div', {}); // only the fee the person pays: sellers see the fee, buyers see the lock fee
  // Entrepreneurs see one fee only: the lock fee when they buy. The 0.5% on a sale sits inside the amount they lock.
  const paintFee = () => feeOnly.replaceChildren(sendOnly || side === 'SELL' ? null
    : Number(cfg.lock_fee) > 0 ? h('p', {}, icon('receipt'), ' ', h('span', {}, 'Lock fee'), `: ${cfg.lock_fee} USDT`) : '');
  const paintLock = () => {
    const opt = (v, title, sub) => h('button', { type: 'button', class: 'lockopt' + (lockMode === v ? ' on' : ''), onclick: () => { lockMode = v; paintLock(); } },
      h('b', {}, t(title)), h('small', {}, t(sub)));
    lockSeg.replaceChildren(h('label', {}, t('When do you lock the USDT?')),
      h('div', { class: 'lockopts' },
        opt('NOW', 'Lock now (more trust)', cfg.option_c ? 'Your USDT is set aside for this ad when you post. For each order you approve the lock in your wallet, then the buyer pays.' : 'Your USDT is locked when you post. Buyers see "USDT locked" and can pay right away.'),
        opt('MATCH', 'Lock when a buyer orders (faster)', `Post without USDT. When a buyer orders you have ${cfg.match_lock_min || 30} minutes to deposit and lock. If you miss it, the buyer can review you, and 3 misses in 30 days pauses these ads for 7 days.`)));
    feeTxt.textContent = sendOnly ? t('Your family receives the exact dollars. You do not need to look at fees.') : side === 'BUY' ? t('Buy ads lock nothing. The seller locks for each order.') : lockMode === 'MATCH' ? t('Nothing is locked now. You lock for each order.') : t('Sell ads lock your USDT now.');
  };
  const paintSide = () => {
    if (sendOnly && side === 'BUY') side = 'SELL';
    sellBox.classList.toggle('hidden', side !== 'SELL'); lockSeg.classList.toggle('hidden', side !== 'SELL' || sendOnly); paintLock();
    paintReady(); paintFee();
    sideSeg.replaceChildren(h('button', { type: 'button', class: 'sell' + (side === 'SELL' ? ' on' : ''), onclick: () => { side = 'SELL'; paintSide(); } }, sendOnly ? t('I swap USDT for my family') : 'I sell USDT/USDC (I get HTG)'),
      sendOnly ? null : h('button', { type: 'button', class: 'buy' + (side === 'BUY' ? ' on' : ''), onclick: () => { side = 'BUY'; paintSide(); } }, 'I buy USDT/USDC (I pay HTG)'));
    sellBox.classList.toggle('hidden', side !== 'SELL'); buyBox.classList.toggle('hidden', side !== 'BUY');
  };
  paintSide();
  const inp = (key, ph) => (f[key] = h('input', { inputmode: 'decimal', placeholder: ph || '' }));
  const assetSel = (f.asset = h('select', {}, h('option', {}, 'USDT'), h('option', {}, 'USDC')));
  const worth = h('div', { class: 'mute small' });
  // May the ad be split? The fee is a percent of what is sold, so the total fee is the same either way.
  const splitBox = h('input', { type: 'checkbox', checked: true });
  const splitNote = h('small', { class: 'mute' });
  const paintSplit = () => {
    const n = Number(f.amount && f.amount.value || 0);
    splitNote.textContent = splitBox.checked
      ? t('Different people can each take a part, like 50 of 200. The fee is the same: a percent of what you sell.')
      : t('One person must take everything.') + (n ? ' (' + usd2(n) + ')' : '');
  };
  splitBox.addEventListener('change', paintSplit);
  if (sendOnly) splitBox.checked = false;
  const splitRow = h('label', { class: 'tick splitrow' + (sendOnly ? ' hidden' : '') }, splitBox, h('span', {}, h('b', {}, t('Allow split orders')), ' ', splitNote));
  paintSplit();
  const readForm = () => {
    const b = { side, asset: assetSel.value, price_htg: f.price_htg.value, amount: f.amount.value, min_order_htg: f.min_order_htg.value, max_order_htg: f.max_order_htg.value, allow_split: splitBox.checked };
    if (side === 'SELL') { b.payment_method_ids = [...sellBox.querySelectorAll('input:checked')].map((x) => x.value); b.lock_mode = lockMode; }
    else b.pay_types = [...buyBox.querySelectorAll('input:checked')].map((x) => x.value);
    return b;
  };
  const postIt = async () => {
    const b = readForm();
    if (side === 'BUY') {
      const uid = recvUid.value.trim(), addr = recvAddr.value.trim();
      const oldAddr = me.user.payout_network === cfg.network ? me.user.payout_addr || '' : '';
      if ((uid || addr) && (uid !== (me.user.binance_uid || '') || addr !== oldAddr))
        await api('PUT', '/me/payout', { binance_uid: uid || me.user.binance_uid || '', network: addr ? cfg.network : undefined, address: addr || undefined });
    }
    let made;
    try { made = await api('POST', '/ads', b); }
    catch (e) {
      if (side === 'SELL' && e.code === 'BALANCE') return noUsdt(b);
      if (e.code === 'WALLET') return modal(t('Connect your wallet first'), h('p', {}, t('To sell USDT, your wallet must be connected. It takes one minute on the Deposit page.')),
        [{ label: t('Cancel') }, { label: t('Go to Deposit'), cls: 'good', run: () => go('deposit') }]);
      throw e;
    }
    toast(t('Ad posted.')); window.__adForm = false; me = await api('GET', '/me'); await route();
    // Right away: share it, so more people see it than only the ones already on the site.
    if (made && made.id) shareAd(made, t('Your ad is live. Share it on your social media so more people see it.'));
  };
  // Accounts exist but none ticked: pick them in a window.
  const pickAccounts = () => {
    const box = h('div', { class: 'ticks' }, pms.map((p) => tick(p.id, p.bank_name || PAY_NAME[p.type], `${p.account_ref} · ${p.account_name}`)));
    modal(t('Where should buyers send your gourdes?'), h('div', {}, h('p', { class: 'mute' }, t('Tick the accounts that get the money. Buyers pay you there.')), box),
      [{ label: t('Cancel') }, { label: t('Use these and post'), cls: 'good', run: async () => {
        const ids = [...box.querySelectorAll('input:checked')].map((x) => x.value);
        if (!ids.length) throw new Error(t('Tick at least one account.'));
        sellBox.querySelectorAll('input').forEach((x) => { x.checked = ids.includes(x.value); });
        await postIt();
      } }]);
  };
  // "Lock now" but the USDT is not in the wallet yet: deposit, or post now and lock when a buyer orders.
  const noUsdt = (b) => {
    const flat = sendOnly ? Number(cfg.diaspora_flat != null ? cfg.diaspora_flat : 0.5) : 0;
    const need = Number(b.amount) * (1 + (cfg.owner_no_fee && me.user.role === 'ADMIN' ? 0 : Number(cfg.fee_rate || 0))) + flat;
    const have = Number(((me.wallet || []).find((x) => x.asset === b.asset) || {}).available || 0);
    modal(t('Your USDT is not in your wallet yet'), h('div', {},
      h('p', {}, sendOnly ? t('Buy it in Binance with your card. Withdraw on Arbitrum only. Then deposit and post. Your family receives the exact dollars.') : t('A "Lock now" ad locks the USDT when you post.')),
      h('div', { class: 'kv' }, kv([[t('You need'), usd2(need) + ' ' + b.asset], [t('You have'), usd2(have) + ' ' + b.asset]])),
      sendOnly ? null : h('p', { class: 'mute' }, t('Deposit the USDT first, or post now and lock it when a buyer orders.'))),
      [{ label: t('Cancel') },
       { label: t('Deposit USDT'), cls: 'alt', run: () => go('deposit') },
       { label: t('Post now, lock when a buyer orders'), cls: 'good', run: async () => { lockMode = 'MATCH'; paintLock(); await postIt(); } }]);
  };
  const goal = h('input', { inputmode: 'decimal', value: '100', 'aria-label': t('Family should receive') });
  const guide = h('div', { class: 'mk-out' });
  const form = h('div', { class: 'card dcard' + (window.__adForm || !mine.length ? '' : ' hidden'), id: 'ofform' },
    h('div', { class: 'dch' }, h('div', {}, h('h2', {}, sendOnly ? 'Swap for your family' : 'Post an ad'), h('p', {}, sendOnly ? 'Type the dollars. We set the price. Your family receives the gourdes.' : 'Your price, your amount. Buyers or sellers come to you.'))),
    readyBox,
    sideSeg,
    sendOnly ? h('div', { class: 'sendguide' }, h('label', {}, 'How many dollars should your family receive?'), h('div', { class: 'mk-box' }, goal, h('em', {}, 'USD')), guide) : null,
    h('div', { class: 'row' + (sendOnly ? ' hidden' : '') },
      h('div', {}, h('label', {}, 'Asset'), assetSel),
      h('div', {}, h('label', {}, 'Price (HTG for 1)'), inp('price_htg', me.user.book === 'DIASPORA' ? String(dLo) : '140'),
        h('p', { class: 'mute small' }, me.user.book === 'DIASPORA'
          ? tf('Diaspora: {lo} to {hi} gourdes. Today’s bank rate is {bank}. Your family receives the exact dollars.', { lo: dLo, hi: dHi, bank: band.bank ? nfmt(band.bank) : '—' })
          : tf('Sell ads: your price, up to {hi} gourdes. Buy ads: from {s} to {hi}.', { hi: pHi, s: (cfg.bands && cfg.bands.sender) || 135 }))),
      h('div', { class: sendOnly ? 'hidden' : '' }, h('label', {}, 'Amount'), inp('amount', '100'))),
    worth,
    sendOnly ? null : h('div', { class: 'feebox' },
        h('p', { class: 'mute small' }, tf('Offers from abroad come in at {s}. You see them first, then everyone. You sell at your price, up to {phi}.', { s: (cfg.bands && cfg.bands.sender) || 135, phi: pHi }))),
    h('div', { class: 'gactions' },
      sendOnly ? h('button', { type: 'button', class: 'btn alt sm', onclick: act(async () => { await api('POST', '/me/book', { book: 'ENTREPRENEUR' }); me = await api('GET', '/me'); toast(t('Entrepreneur: you can buy and sell.')); route(); }) }, t('I am an entrepreneur')) : null,
      me.user.book === 'ENTREPRENEUR' ? h('button', { type: 'button', class: 'btn alt sm', onclick: act(async () => { await api('POST', '/me/book', { book: 'DIASPORA' }); me = await api('GET', '/me'); toast(t('You only send to your family.')); route(); }) }, t('I only send to my family')) : null),
    sellBox, buyBox, lockSeg, splitRow,
    h('details', { class: 'dmore' + (sendOnly ? ' hidden' : '') }, h('summary', {}, h('span', {}, 'Smallest and biggest order'), ' ', h('em', {}, 'Optional')),
      h('p', { class: 'mute small' }, 'Leave empty: people can take from 500 HTG up to the whole ad.'),
      h('div', { class: 'row' },
        h('div', {}, h('label', {}, 'Smallest order (HTG)'), inp('min_order_htg', '500')),
        h('div', {}, h('label', {}, 'Biggest order (HTG)'), inp('max_order_htg')))),
    h('div', { class: 'feebox' }, h('p', {}, icon('lock'), ' ', feeTxt), feeOnly),
    h('div', { class: 'gactions' },
      h('button', { class: 'btn', onclick: act(async () => {
        const b = readForm();
        if (me.user.tier < 1) return modal(t('Verify your ID first'), h('p', {}, t('Everyone who trades checks their ID once. It takes 3 minutes: photos of your ID and a short video.')),
          [{ label: t('Cancel') }, { label: t('Verify my ID'), cls: 'good', run: () => go('profile') }]);
        if (side === 'SELL' && cfg.chain && !me.user.wallet_addr) return connectWallet(() => { window.__adForm = true; route(); });
        // Selling with no account to receive the gourdes: open the window to add one, then post.
        if (side === 'SELL' && !pms.length) return addPayAccount((list) => { list.forEach((p) => { pms.push(p); sellTicks.append(pmTick(p)); }); paintPms(); act(postIt)(); }, true);
        if (side === 'SELL' && !b.payment_method_ids.length) return pickAccounts();
        if (!(b.payment_method_ids || b.pay_types).length) throw new Error(t('Tick at least one payment method.'));
        await postIt();
      }) }, icon('megaphone'), ' ', h('span', {}, sendOnly ? 'Post this swap' : 'Post an ad')),
      mine.length ? h('button', { class: 'btn alt', onclick: () => { form.classList.add('hidden'); window.__adForm = false; } }, 'Cancel') : null));
  const updWorth = () => { const v = Number(f.price_htg.value) * Number(f.amount.value); worth.textContent = v > 0 ? '= ' + money(v, 0) + ' HTG' : ''; };
  f.price_htg.addEventListener('input', updWorth); f.amount.addEventListener('input', updWorth);
  if (sendOnly) {
    f.price_htg.value = String(dLo);
    const syncSend = () => {
      const bankRate = Number(band.bank) || 131;
      const flat = Number(cfg.diaspora_flat != null ? cfg.diaspora_flat : 0.5);
      const fee = Number(cfg.fee_rate || 0.005);
      const target = Number(goal.value || 0);
      const want = Number((cfg.bands && cfg.bands.swap) || 135);
      const price = Math.min(dHi, Math.max(want, dLo));
      if (!(target > 0)) {
        guide.replaceChildren(h('p', { class: 'mute small' }, t('Type the dollars your family should receive.')));
        return;
      }
      const family = Math.round(target * bankRate);
      const sellable = Math.ceil((family / price) * 100) / 100;
      const buy = Math.ceil((sellable * (1 + fee) + flat + 0.01) * 100) / 100;
      const dollars = Math.ceil((buy * 200 / 196.25) * 100) / 100;
      const htg = Math.round(sellable * price);
      f.price_htg.value = String(price);
      f.amount.value = String(sellable);
      assetSel.value = 'USDT';
      guide.replaceChildren(
        h('div', { class: 'mk-line mk-lg mk-pos' }, h('span', {}, t('Exchange in Binance')), h('b', {}, '$' + nfmt(dollars, 2))),
        h('div', { class: 'mk-line mk-lg' }, h('span', {}, t('You receive')), h('b', {}, nfmt(buy, 2) + ' USDT')),
        h('div', { class: 'mk-line mk-lg' }, h('span', {}, t('We swap')), h('b', {}, nfmt(sellable, 2) + ' USDT')),
        h('div', { class: 'mk-line mk-lg' }, h('span', {}, t('The price is set at')), h('b', {}, nfmt(price, 0) + ' ' + t('gourdes'))),
        h('div', { class: 'mk-line mk-lg mk-pos' }, h('span', {}, t('Your family receives')), h('b', {}, nfmt(htg, 0) + ' ' + t('gourdes'))),
        h('div', { class: 'mk-line' }, h('span', {}, t('On')), h('b', {}, 'NatCash ' + t('or') + ' MonCash')),
        h('div', { class: 'mk-line mk-lg mk-pos' }, h('span', {}, t('That is')), h('b', {}, '$' + nfmt(target, 2))),
        h('p', { class: 'mute small' }, tf('Exchange {d} dollars in Binance. You receive {n} USDT. Withdraw on BNB Smart Chain (BEP20) only, then deposit it here.', { d: nfmt(dollars, 2), n: nfmt(buy, 2) })),
        h('p', { class: 'mute small' }, tf('We swap {n} USDT at {price} gourdes. Your family receives {htg} gourdes on NatCash or MonCash. That is {usd} dollars at the bank rate.', { n: nfmt(sellable, 2), price: nfmt(price, 0), htg: nfmt(htg, 0), usd: nfmt(target, 2) })));
      updWorth();
    };
    goal.addEventListener('input', syncSend);
    f.price_htg.addEventListener('input', syncSend);
    syncSend();
  }
  window.__adForm = false;

  const openForm = () => { form.classList.remove('hidden'); form.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  app.append(...[
    pageHead(sendOnly ? 'Swap for your family' : 'Ads', sendOnly ? 'Check your ID, buy the USDT, then post the swap.' : 'Post an ad and see your ads.', h('button', { class: 'btn sm', onclick: openForm }, icon('plus'), ' ', h('span', {}, sendOnly ? 'Post this swap' : 'Post an ad'))),
    loadErr ? h('div', { class: 'card dcard' }, h('b', {}, t('We could not load your ads.')), h('p', { class: 'mute' }, loadErr.message || ''),
      h('button', { class: 'btn', type: 'button', onclick: () => route() }, t('Try again'))) : null,
    await awayCard(),
    adsStats(mine || []),
    adsHub(mine || []),
    form].filter(Boolean)); // append(null) would print the word "null"
}

// ---------- Online / Offline: go away for a time, people can still see the ads and reserve ----------
async function awayCard() {
  const u = me.user, now = Date.now();
  const until = u.away_until ? new Date(u.away_until).getTime() : 0, from = u.away_from ? new Date(u.away_from).getTime() : 0;
  const off = until > now && from <= now, planned = until > now && from > now;
  let resv = [];
  try { resv = await api('GET', '/reservations/on-my-ads'); } catch {}
  const fmt = (v) => new Date(v).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const back = act(async () => { const r = await api('POST', '/me/away', { online: true }); me = await api('GET', '/me'); toast(r.notified ? t('You are online. We told the people who reserved.') : t('You are online.')); route(); });
  const pad = (n) => String(n).padStart(2, '0');
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const goOffline = () => {
    const fr = h('input', { type: 'datetime-local', value: local(new Date()), min: local(new Date()) });
    const to = h('input', { type: 'datetime-local', value: local(new Date(now + 8 * 3600e3)), min: local(new Date()) });
    modal(t('Availability - Online/Offline'), h('div', {},
      h('p', { class: 'mute' }, t('People can still see your ads and reserve an amount, but nobody can buy until you are back.')),
      h('label', {}, t('Offline')), fr, h('label', {}, t('Online')), to,
      h('p', { class: 'mute small' }, t('Times are in your phone time zone. At most 14 days.'))),
      [{ label: t('Cancel') }, { label: t('Go offline'), cls: 'good', run: async () => {
        await api('POST', '/me/away', { from: new Date(fr.value).toISOString(), until: new Date(to.value).toISOString() });
        me = await api('GET', '/me'); toast(t('You are offline.')); route(); } }]);
  };
  const head = off ? h('div', { class: 'awaystate off' }, icon('moon'), h('div', {}, h('b', {}, t('You are offline')), h('span', { class: 'mute' }, ' ', h('span', {}, 'until'), ' ' + fmt(until))))
    : planned ? h('div', { class: 'awaystate off' }, icon('moon'), h('div', {}, h('b', {}, t('Offline planned')), h('span', { class: 'mute' }, ` ${fmt(from)} → ${fmt(until)}`)))
    : h('div', { class: 'awaystate on' }, icon('bolt'), h('div', {}, h('b', {}, t('You are online')), h('span', { class: 'mute' }, ' ' + t('Buyers can order now.'))));
  return h('div', { class: 'card dcard awaycard' + (off || planned ? ' isoff' : '') },
    head,
    h('div', { class: 'awaybtns' }, off || planned ? h('button', { class: 'btn good sm', onclick: back }, t('I am online now')) : h('button', { class: 'btn alt sm', onclick: goOffline }, icon('moon'), ' ', h('span', {}, t('Go offline')))),
    resv.length ? h('div', { class: 'resvlist' }, h('b', {}, t('Reserved on your ads')),
      resv.map((x) => h('div', { class: 'resvrow' }, h('span', {}, x.who), h('b', { class: 'nt' }, ` ${usd(x.amount)} ${x.asset}`),
        h('span', { class: 'mute small' }, ' ≈ ' + money(Number(x.amount) * Number(x.price_htg), 0) + ' HTG' + (x.want_at ? ' · ' + fmt(x.want_at) : ''))))) : null);
}

// ---------- My ads hub: see, sort, change, share ----------
// A few real numbers on top, like an exchange dashboard.
function adsStats(all) {
  const live = all.filter((a) => a.status === 'ACTIVE'), left = live.reduce((n, a) => n + Number(a.remaining || 0), 0), views = all.reduce((n, a) => n + Number(a.link_views || 0), 0);
  const st = (lab, val, sub) => h('div', { class: 'mk-st' }, h('small', {}, t(lab)), h('b', {}, val), sub ? h('span', {}, t(sub)) : null);
  return h('div', { class: 'mk-stats ofstats' }, st('Open ads', String(all.filter((a) => a.status !== 'CLOSED').length)), st('Active now', String(live.length)),
    st('Still for sale', usd2(left) + ' USDT/USDC'), st('People who opened your link', String(views)));
}
// Like the Files app: pick the view (cards, list, table), the order, and which ads to show. The choice is remembered.
const AD_PREF_KEY = 'adsHub';
const adPrefs = () => { try { return { view: 'grid', sort: 'new', show: 'open', ...JSON.parse(localStorage.getItem(AD_PREF_KEY) || '{}') }; } catch { return { view: 'grid', sort: 'new', show: 'open' }; } };
const saveAdPrefs = (p) => { try { localStorage.setItem(AD_PREF_KEY, JSON.stringify(p)); } catch {} };
const adStatusPill = (a) => h('span', { class: 'pill ' + (a.status === 'ACTIVE' ? 'good' : a.status === 'PAUSED' ? 'warn' : '') }, a.status === 'ACTIVE' ? 'Active' : a.status === 'PAUSED' ? 'Paused' : 'Closed');
const adSidePill = (a) => h('span', { class: 'aside ' + (a.side === 'SELL' ? 'out' : 'in') }, a.side === 'SELL' ? 'Sell' : 'Buy');
const adPays = (a) => [...new Set((a.pay_names && a.pay_names.length ? a.pay_names : (a.pay_types || [a.pay_type])).map((x) => PAY_NAME[x] || x))].join(', ');
const adSetStatus = (a, status) => act(async () => { await api('POST', `/ads/${a.id}/status`, { status }); me = await api('GET', '/me'); route(); });
const adCloseAsk = (a) => modal(t('Close this ad?'), h('p', {}, t('What is left goes back to your available balance.')), [{ label: t('Keep') }, { label: t('Close'), cls: 'danger', run: adSetStatus(a, 'CLOSED') }]);

// One bad ad must never blank the whole list: show a plain row for it instead.
const safeRow = (fn) => (a) => { try { return fn(a); } catch (e) { console.error('ad row', e); return h('button', { type: 'button', class: 'ofrow', onclick: () => adDetails(a) }, h('b', {}, money(Number(a.price_htg) || 0) + ' HTG'), h('span', { class: 'ara' }, String(a.remaining || '') + ' ' + (a.asset || '')), h('span', { class: 'mute' }, '›')); } };
function adsHub(all) {
  const pref = adPrefs();
  const body = h('div', {});
  const SORTS = { new: 'Newest first', old: 'Oldest first', priceHi: 'Price: high to low', priceLo: 'Price: low to high', amount: 'Biggest amount', views: 'Most link opens' };
  const SHOWS = { open: 'Open ads', SELL: 'I sell', BUY: 'I buy', PAUSED: 'Paused', CLOSED: 'Closed', all: 'All' };
  const VIEWS = [['grid', 'grid', 'Cards'], ['list', 'list', 'List'], ['table', 'columns', 'Table']];
  const sortSel = h('select', { class: 'hubsel', 'aria-label': t('Order') }, Object.entries(SORTS).map(([k, v]) => h('option', { value: k, selected: pref.sort === k }, v)));
  const seg = h('div', { class: 'viewseg', role: 'group', 'aria-label': t('View') });
  const chips = h('div', { class: 'hubchips' });
  const paintChips = () => chips.replaceChildren(...Object.entries(SHOWS).map(([k, v]) => {
    const n = filtered(k).length;
    return h('button', { type: 'button', class: 'chip' + (pref.show === k ? ' on' : ''), onclick: () => { pref.show = k; saveAdPrefs(pref); paint(); } }, h('span', {}, v), h('em', {}, String(n)));
  }));
  const paintSeg = () => seg.replaceChildren(...VIEWS.map(([k, ic, label]) => h('button', { type: 'button', class: pref.view === k ? 'on' : '', title: t(label), 'aria-label': t(label), 'aria-pressed': String(pref.view === k), onclick: () => { pref.view = k; saveAdPrefs(pref); paint(); } }, icon(ic))));
  function filtered(show) {
    return all.filter((a) => show === 'all' ? true : show === 'open' ? a.status !== 'CLOSED' : show === 'SELL' || show === 'BUY' ? a.side === show && a.status !== 'CLOSED' : a.status === show);
  }
  function sorted(list) {
    const by = { new: (a, b) => new Date(b.created_at) - new Date(a.created_at), old: (a, b) => new Date(a.created_at) - new Date(b.created_at),
      priceHi: (a, b) => b.price_htg - a.price_htg, priceLo: (a, b) => a.price_htg - b.price_htg, amount: (a, b) => b.remaining - a.remaining, views: (a, b) => (b.link_views || 0) - (a.link_views || 0) }[pref.sort];
    return [...list].sort(by);
  }
  sortSel.addEventListener('change', () => { pref.sort = sortSel.value; saveAdPrefs(pref); paint(); });

  // A card is a plain box (not a button), so the Edit button inside it is a real, separate button on every phone.
  const guardTap = (fn) => (e) => { try { if (e && e.stopPropagation) e.stopPropagation(); fn(); } catch (err) { toast((err && err.name ? err.name + ': ' : '') + (err && err.message || err), true); } };
  const cardView = (a) => h('div', { role: 'button', tabindex: '0', class: 'oftile' + (a.status === 'CLOSED' ? ' off' : ''), onclick: guardTap(() => adDetails(a)) },
    h('div', { class: 'oftop' }, adSidePill(a), h('b', {}, a.asset), adStatusPill(a)),
    h('div', { class: 'ofprice' }, money(a.price_htg), h('small', {}, ' HTG')),
    h('div', { class: 'ofline' }, h('span', {}, usd2(a.remaining) + ' ' + a.asset), h('span', { class: 'mute' }, ' · ' + adPays(a))),
    h('div', { class: 'offoot mute small' }, a.side === 'SELL' ? (a.lock_mode === 'MATCH' ? t('Locks when a buyer orders') : t('USDT locked')) : t('Buy ad'),
      a.link_views ? h('span', {}, ' · ', icon('eye'), ' ' + a.link_views) : null),
    a.status !== 'CLOSED' ? h('div', { class: 'ofbtns' },
      h('button', { type: 'button', class: 'btn sm good', onclick: guardTap(() => editAd(a)) }, icon('edit'), ' ', h('span', {}, t('Edit'))),
      h('button', { type: 'button', class: 'btn sm alt', onclick: guardTap(() => adDetails(a)) }, h('span', {}, t('See details')))) : h('span', { class: 'ofopen' }, t('See and change'), ' ›'));
  const listView = (a) => h('button', { type: 'button', class: 'ofrow' + (a.status === 'CLOSED' ? ' off' : ''), onclick: guardTap(() => adDetails(a)) },
    adSidePill(a), h('b', { class: 'arp' }, money(a.price_htg) + ' HTG'), h('span', { class: 'ara' }, usd2(a.remaining) + ' ' + a.asset),
    h('span', { class: 'mute arpay' }, adPays(a)), adStatusPill(a), h('span', { class: 'mute' }, '›'));
  const tableView = (list) => h('div', { class: 'tablewrap' }, h('table', { class: 'oftable' },
    h('thead', {}, h('tr', {}, ['Type', 'Price', 'Left', t('For all of it'), 'Payment', 'Lock', 'Opens', 'Status', ''].map((x) => h('th', {}, x)))),
    h('tbody', {}, list.map(safeRow((a) => h('tr', { class: a.status === 'CLOSED' ? 'off' : '', onclick: () => adDetails(a) },
      h('td', {}, adSidePill(a)), h('td', {}, h('b', {}, money(a.price_htg)), ' HTG'), h('td', {}, usd2(a.remaining) + ' ' + a.asset),
      h('td', {}, adTotal(a)), h('td', {}, adPays(a)),
      h('td', {}, a.side === 'SELL' ? (a.lock_mode === 'MATCH' ? t('When a buyer orders') : t('Now')) : '—'), h('td', {}, String(a.link_views || 0)),
      h('td', {}, adStatusPill(a)), h('td', {}, h('span', { class: 'linkbtn' }, t('Open')))))))));
  function paint() {
    paintChips(); paintSeg();
    const list = sorted(filtered(pref.show));
    body.replaceChildren(!list.length ? h('div', { class: 'mk-empty' }, icon('megaphone'), h('b', {}, t('No ads here.')), h('span', {}, t('Post an ad at your price. Earn on every exchange.')),
        h('button', { class: 'btn', type: 'button', onclick: () => { const f = document.querySelector('.ofform, form'); window.__adForm = true; route(); } }, icon('plus'), ' ', h('span', {}, t('Post an ad'))))
      : pref.view === 'table' ? tableView(list)
      : pref.view === 'list' ? h('div', { class: 'oflist' }, list.map(safeRow(listView)))
      : h('div', { class: 'ofgrid' }, list.map(safeRow(cardView))));
  }
  paint();
  return h('div', { class: 'card dcard ofshub' },
    h('div', { class: 'dch' }, h('div', {}, h('h2', {}, 'My ads'), h('p', {}, t('Tap an ad to see everything about it and change it.')))),
    h('div', { class: 'hubbar' }, chips, h('div', { class: 'hubtools' }, sortSel, seg)),
    body);
}

// Everything about one ad, and every action on it, in one window.
function adDetails(a) {
  const sell = a.side === 'SELL';
  const accts = (me.payment_methods || []).filter((p) => (a.pay_methods || []).includes(p.id));
  const open = a.status !== 'CLOSED';
  modal((sell ? t('Sell') : t('Buy')) + ' ' + a.asset + ' · ' + money(a.price_htg) + ' HTG', h('div', { class: 'ofdetail' },
    h('div', { class: 'oftop' }, adSidePill(a), adStatusPill(a), h('span', { class: 'mute small' }, new Date(a.created_at).toLocaleDateString())),
    kv([
      ['Price', money(a.price_htg) + ' HTG ' + t('for 1') + ' ' + a.asset],
      ['Left', usd2(a.remaining) + ' ' + a.asset + '  (≈ ' + money(Number(a.remaining) * Number(a.price_htg), 0) + ' HTG)'],
      [t('For all of it'), adTotal(a)],
      sell ? ['Lock', a.lock_mode === 'MATCH' ? t('When a buyer orders') : usd2(a.reserved) + ' ' + a.asset + ' ' + t('locked now')] : null,
      ['People who opened your link', String(a.link_views || 0)],
    ]),
    h('div', {}, h('label', {}, sell ? t('I get paid in') : t('I can pay with')),
      sell && accts.length ? h('div', { class: 'acclist' }, accts.map((p) => h('div', { class: 'accrow' }, payBadge(p.type), p.bank_name ? h('b', {}, p.bank_name) : null, h('span', { class: 'mute' }, ' ' + p.account_ref))))
        : h('p', {}, adPays(a)))),
    open ? [
      { label: t('Close ad'), cls: 'alt dangertxt', run: () => setTimeout(() => adCloseAsk(a), 0) },
      a.status === 'ACTIVE' ? { label: t('Pause'), cls: 'alt', run: adSetStatus(a, 'PAUSED') } : { label: t('Resume'), cls: 'alt', run: adSetStatus(a, 'ACTIVE') },
      { label: t('Share'), cls: 'alt', run: () => setTimeout(() => shareAd(a), 0) },
      { label: t('Edit'), cls: 'good', run: () => setTimeout(() => editAd(a), 0) },
    ] : [{ label: t('Close') }]);
}

// ---------- extra accounts to receive (another verified person's MonCash/NatCash/bank) ----------
async function payLink(l, fee) {
  const account = await eth();
  const td = await api('GET', `/links/${l.id}/pay-typed-data`);
  const data = { domain: td.domain, types: { EIP712Domain: [
    { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
    ...td.types }, primaryType: 'Withdraw', message: td.value };
  const signature = await walletProvider().request({ method: 'eth_signTypedData_v4', params: [account, JSON.stringify(data)] });
  await api('POST', `/links/${l.id}/pay`, { deadline: td.value.deadline, signature });
  toast(t('Paid. The account is active.'));
}
async function linkedView(app) {
  const d = await api('GET', '/links');
  const fee = d.fee, ph = h('input', { inputmode: 'tel', placeholder: '+509 3700 1234' });
  const own = me.payment_methods.filter((p) => !p.linked && p.verified);
  const pay = (p) => `${p.bank_name || PAY_NAME[p.type] || ''} ${p.account_ref || ''}`.trim();
  const endBtn = (l, label) => h('button', { class: 'btn alt sm', onclick: () => modal(t(label) + '?', h('p', {}, t('The account cannot be used for new orders after this.')),
    [{ label: t('Keep') }, { label: t(label), cls: 'danger', run: async () => { await api('POST', `/links/${l.id}/end`); me = await api('GET', '/me'); route(); } }]) }, label);
  const stat = (l) => l.status === 'ACTIVE' ? h('span', { class: 'pill good' }, 'active') : l.status === 'UNPAID' ? h('span', { class: 'pill warn' }, 'to pay') : h('span', { class: 'pill warn' }, 'waiting');
  app.append(
    pageHead('Add extra accounts to receive', 'Receive gourdes into more MonCash, NatCash or bank accounts. For example when one account is full.', backHome()),
    h('div', { class: 'dgrid' },
      h('div', { class: 'dcol' },
        dcard('My extra accounts', null, null,
          d.mine.length ? h('div', { class: 'rlist' }, d.mine.map((l) => h('div', { class: 'rline' }, h('span', { class: 'acclogo none' }, icon('user')),
            h('span', { class: 'om' }, h('b', {}, l.member_name),
              h('small', {}, l.status === 'ACTIVE' ? pay(l) : l.status === 'UNPAID' ? t('They accepted. Pay the one-time fee to start using it.') : t('Waiting for them to accept'))),
            stat(l),
            l.status === 'UNPAID' ? h('button', { class: 'btn sm', onclick: act(async () => { await payLink(l, fee); me = await api('GET', '/me'); route(); }) }, h('span', {}, 'Pay'), ' ' + fee + ' USDT') : null,
            endBtn(l, l.status === 'ACTIVE' ? 'Remove' : 'Cancel'))))
            : empty('link', 'None yet.'),
          h('h3', { class: 'ct' }, 'Ask someone'),
          h('label', {}, 'Their phone number (they must already have a verified account)'), ph,
          h('button', { class: 'btn', onclick: act(async () => { await api('POST', '/links', { phone: ph.value }); toast(t('Asked. They will see it in their app.')); route(); }) }, icon('send'), ' ', h('span', {}, 'Send request'))),
        d.asked.length ? dcard('People asking to use your account', null, null,
          h('div', { class: 'rlist' }, d.asked.map((l) => {
            if (l.status !== 'PENDING') return h('div', { class: 'rline' }, h('span', { class: 'acclogo none' }, icon('user')), h('span', { class: 'om' }, h('b', {}, l.owner_name), h('small', {}, h('span', {}, 'Uses your'), ' ' + pay(l))), stat(l), endBtn(l, 'Stop sharing'));
            const sel = h('select', {}, own.map((p) => h('option', { value: p.id }, accLabel(p))));
            return h('div', { class: 'rline wrap' }, h('span', { class: 'acclogo none' }, icon('user')),
              h('span', { class: 'om' }, h('b', {}, l.owner_name), h('small', {}, l.owner_phone + ' · ', h('span', {}, 'wants to receive gourdes into one of your accounts. You will confirm each payment.')),
                own.length ? sel : h('small', {}, 'Add a verified account in Profile first.')),
              h('button', { class: 'btn good sm', onclick: act(async () => { if (!own.length) throw new Error(t('Add a verified account in Profile first.')); await api('POST', `/links/${l.id}/accept`, { payment_method_id: sel.value }); route(); }) }, 'Accept'),
              endBtn(l, 'Refuse'));
          }))) : null),
      h('div', { class: 'dcol' },
        dcard('How it works', null, null,
          h('ol', { class: 'gsteps' },
            h('li', {}, 'The other person opens their own Ayiti P2P account and finishes the ID check.'),
            h('li', {}, 'You ask them here, with their phone number.'),
            h('li', {}, 'They accept in their app and choose which of their accounts to share.'),
            h('li', {}, 'When a buyer pays into that account, the owner confirms in their app that the gourdes arrived.'))),
        dcard('Price', null, null,
          h('div', { class: 'dprice1' }, h('b', {}, fee + ' USDT'), h('span', {}, 'one time, per extra account')),
          h('p', { class: 'mute small' }, 'Not monthly. Your own accounts are always free.')))));
}

// A window to add where the gourdes arrive: tick one or more (MonCash, NatCash, bank) and write each number.
// The name must match the ID. onSaved(accounts) runs with the accounts that are ready to use.
// `posting` = we are in the middle of posting an ad.
function addPayAccount(onSaved, posting) {
  const nm = h('input', { value: me.user.full_name });
  const bank = bankPicker();
  const rows = ['MONCASH', 'NATCASH', 'BANK'].map((tp) => {
    const box = h('input', { type: 'checkbox' });
    const nr = h('input', { inputmode: 'numeric', placeholder: tp === 'BANK' ? t('Bank account number') : t('Phone number') });
    const more = h('div', { class: 'pmore hidden' }, tp === 'BANK' ? h('div', {}, h('label', {}, t('Which bank?')), bank.el) : null, nr);
    const card = h('div', { class: 'pmrow' }, h('label', { class: 'pmhead' }, box, payBadge(tp)), more);
    box.addEventListener('change', () => { more.classList.toggle('hidden', !box.checked); card.classList.toggle('on', box.checked); if (box.checked) nr.focus(); });
    return { tp, box, nr, card };
  });
  modal(t('Add a payment method to receive the amount in gourdes'), h('div', { class: 'addaccmodal' },
    h('p', { class: 'mute' }, posting ? t('You sell USDT, so the buyer pays you in gourdes. Tick every way you accept (one or more) and write the number. Then we post your ad.')
      : t('Tick every way you accept (one or more) and write the number.')),
    h('div', { class: 'pmrows' }, rows.map((r) => r.card)),
    h('label', {}, t('Name on the accounts')), nm,
    h('p', { class: 'mute small' }, t('The name must match your ID. Your USDT stays in your wallet: this is only where the gourdes arrive.'))),
    [{ label: t('Cancel') }, { label: posting ? t('Save and post my ad') : t('Save'), cls: 'good', run: async () => {
      const picked = rows.filter((r) => r.box.checked);
      if (!picked.length) throw new Error(t('Tick at least one: MonCash, NatCash or bank.'));
      const empty = picked.find((r) => !r.nr.value.trim());
      if (empty) { empty.nr.focus(); throw new Error(t('Write the number for') + ' ' + (empty.tp === 'BANK' ? bank.value() : PAY_NAME[empty.tp]) + '.'); }
      const ok = [];
      for (const r of picked) {
        const a = await api('POST', '/payment-methods', { type: r.tp, account_name: nm.value.trim(), account_ref: r.nr.value.trim(), bank_name: r.tp === 'BANK' ? bank.value() : undefined });
        if (a.verified) ok.push(a);
      }
      me = await api('GET', '/me');
      if (ok.length < picked.length) toast(t('Saved, but the name does not match your ID yet. Staff must approve it.'), true);
      else toast(t('Account saved.'));
      if (ok.length) setTimeout(() => onSaved(ok), 0);
    } }]);
}

// ---------- steps before selling ----------
// What is still missing before this person can post a sell ad. Shown at the top of the ad form and on the dashboard.
function sellSteps(side = 'SELL') {
  const u = me.user;
  const pms = (me.payment_methods || []).filter((p) => p.verified && p.active !== false);
  const usdt = (me.wallet || []).reduce((a, w) => a + Number(w.available || 0), 0);
  const steps = [{ k: 'id', done: u.tier >= 1, title: 'Verify your ID', sub: 'Everyone does it once. Photos of your ID and a short video. About 3 minutes.', btn: 'Verify my ID' }];
  if (side === 'SELL') {
    steps.push({ k: 'pay', done: pms.length > 0, title: 'Add a payment method to receive the amount in gourdes',
      sub: pms.length ? pms.map((p) => (p.bank_name || PAY_NAME[p.type]) + ' ' + p.account_ref).join(', ') : 'MonCash, NatCash or bank. Buyers send your gourdes there.', btn: 'Add' });
    if (cfg.chain) steps.push({ k: 'wallet', done: !!u.wallet_addr, title: 'Connect your USDT wallet',
      sub: u.wallet_addr ? short(u.wallet_addr) : (u.book === 'DIASPORA' ? 'Buy USDT in Binance with your card, then deposit it here.' : 'MetaMask, Trust Wallet or Brave, on Arbitrum. You sign once to prove it is yours. Free.'), btn: 'Connect my wallet' });
    steps.push({ k: 'usdt', done: usdt > 0, optional: true, title: 'Put USDT in your Ayiti P2P account',
      sub: usdt > 0 ? usd2(usdt) + ' ' + t('ready to sell') : (u.book === 'DIASPORA' ? 'Buy USDT in Binance with your card. Withdraw on Arbitrum only. Then deposit it here.' : 'Needed for "Lock now" ads. Not needed if you choose "Lock when a buyer orders".'), btn: 'Deposit USDT' });
  }
  return steps;
}
const sellMissing = () => sellSteps('SELL').filter((x) => !x.done && !x.optional);

function readySteps(side, refresh, home) {
  const steps = sellSteps(side);
  const need = steps.filter((x) => !x.optional), done = need.filter((x) => x.done).length;
  if (done === need.length && !home) {
    // All set: one short green line, and the optional deposit if the wallet is empty.
    const opt = steps.find((x) => x.optional && !x.done);
    return h('div', { class: 'readyok' }, icon('check'), h('span', {}, h('b', {}, t(side === 'SELL' ? 'Ready to sell' : 'Ready to post'))),
      opt ? h('button', { type: 'button', class: 'linkbtn', onclick: () => go('deposit') }, t('Deposit USDT')) : null);
  }
  const run = {
    id: () => go('profile'),
    pay: () => addPayAccount(refresh),
    wallet: () => connectWallet(refresh),
    usdt: () => go('deposit'),
  };
  return h('div', { class: 'readysteps' },
    h('div', { class: 'rshead' }, h('b', {}, t(home ? 'Get ready to sell USDT' : 'Before you post')), h('span', { class: 'mute' }, `${done} / ${need.length}`)),
    h('div', { class: 'rsbar' }, h('i', { style: `width:${Math.round(100 * done / need.length)}%` })),
    steps.map((x, i) => h('div', { class: 'rstep' + (x.done ? ' done' : '') + (x.optional ? ' opt' : '') },
      h('span', { class: 'rsn' }, x.done ? icon('check') : String(i + 1)),
      h('span', { class: 'rst' }, h('b', {}, t(x.title)), x.optional && !x.done ? h('em', { class: 'rsopt' }, t('Optional')) : null, h('small', {}, t(x.sub))),
      x.done ? (x.k === 'pay' ? h('button', { type: 'button', class: 'linkbtn', onclick: run.pay }, '+ ', h('span', {}, t('Add another'))) : null)
        : h('button', { type: 'button', class: 'btn sm ' + (x.optional ? 'alt' : 'good'), onclick: run[x.k] }, t(x.btn)))));
}

function binanceOn() {
  return localStorage.getItem('ayiti_wallet') === 'binance' && !!(me && me.user && me.user.wallet_addr);
}
function binanceSwitch(refresh) {
  const on = binanceOn();
  return h('button', { type: 'button', class: 'bntog' + (on ? ' on' : ''), onclick: act(() => (on ? binanceOff(refresh) : connectBinance(refresh))) },
    h('img', { src: 'img/brand/binance.png', alt: '' }),
    h('span', { class: 'bnt' },
      h('b', {}, t('Binance Wallet')),
      h('small', {}, t('Cheaper than Transak. On 200 dollars you get 196.02 USDT. Transak gives 183.'))),
    h('span', { class: 'switch' + (on ? ' on' : ''), 'aria-hidden': 'true' }, h('i')));
}
function binanceOff(refresh) {
  localStorage.removeItem('ayiti_wallet');
  toast(t('Binance Wallet is off. Your address stays until you connect another wallet.'));
  refresh();
}
async function connectBinance(refresh, name) {
  if (!cfg.chain) return toast(t('Test mode: no real wallet here.'), true);
  const p = binanceProvider();
  if (!p) return binanceOpen();
  try {
    await linkWalletWithSignature(p, name || 'Binance');
    localStorage.setItem('ayiti_wallet', 'binance');
    toast(t('Binance Wallet linked.'));
    me = await api('GET', '/me');
    refresh();
  } catch (e) { return walletProblem(e, refresh); }
}
function binanceChoice() {
  return localStorage.getItem('ayiti_binance_site') || 'auto';
}
// Binance is not one website. The address changes with the country: en-GB, fr, binance.us, and so on.
function binanceBase() {
  const pick = binanceChoice();
  const lang = (navigator.language || 'en').replace('_', '-');
  if (pick === 'us' || (pick === 'auto' && lang === 'en-US')) return 'https://www.binance.us';
  if (pick === 'gb' || (pick === 'auto' && /^en-GB$/i.test(lang))) return 'https://www.binance.com/en-GB';
  if (pick === 'fr' || (pick === 'auto' && /^fr/i.test(lang))) return 'https://www.binance.com/fr';
  if (pick === 'com') return 'https://www.binance.com/en';
  const short = lang.split('-')[0].toLowerCase();
  return 'https://www.binance.com/' + (short && short !== 'en' ? short : 'en');
}
function binanceBuyUrl() {
  const base = binanceBase();
  if (base.indexOf('binance.us') >= 0) return 'https://www.binance.us/';
  return base + '/crypto/buy/USD/USDT';
}
// Opens the Binance app browser. The country website path /cedefi/dapp-browser crashes ("something went wrong").
function binanceSitePicker(redraw) {
  const sites = [['auto', t('My country')], ['gb', 'United Kingdom'], ['fr', 'France'], ['us', 'United States'], ['com', 'Binance.com']];
  return h('div', { class: 'chips' }, sites.map(([id, label]) =>
    h('button', { type: 'button', class: 'chip' + (binanceChoice() === id ? ' on' : ''), onclick: () => { localStorage.setItem('ayiti_binance_site', id); redraw(); } }, label)));
}
// The address to open inside Binance: it logs that browser in by itself (a code that works once, 3 minutes)
// and brings the exchange in progress, so the person only presses the confirmations.
async function binanceTarget() {
  const base = (cfg.site_url || location.origin).replace(/\/$/, '');
  // A plain address, no "?" and no "#": the Binance link format breaks on those. The server turns /bw/... into the connect page.
  let code = '-', flow = '';
  try { const r = await api('POST', '/auth/handoff'); if (r && r.code) code = r.code; } catch (e) { /* staff, or offline: they log in there */ }
  try { const s = localStorage.getItem('sendFlow'); if (s) flow = btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); } catch {}
  if (!/^[A-Za-z0-9_-]+$/.test(code)) code = '-';
  return base + '/bw/' + code + (flow && flow.length < 1500 ? '/' + flow : '');
}
async function binanceOpen() {
  // No jump into the app: that showed a dark page people could not read. The person copies the link and pastes it in Binance Wallet.
  const url = await binanceTarget();
  const cp = h('button', { type: 'button', class: 'btn good big-btn' }, icon('copy'), ' ', h('span', {}, t('Copy the link')));
  cp.onclick = async () => { await copyText(url); cp.replaceChildren('✓ ' + t('Copied. Now open Binance.')); };
  const st = (title, text, extra) => h('li', {}, h('b', {}, title), text ? h('span', {}, ' ' + text) : null, extra || null);
  return modal(t('Finish in Binance Wallet'), h('div', { class: 'walletnote' },
    h('p', {}, t('Your wallet is inside the Binance app. This step is done there. It takes 1 minute.')),
    h('ol', { class: 'steps bwsteps' },
      st(t('Copy the link.'), '', cp),
      st(t('Open the Binance app.'), t('Tap Wallet at the bottom, then the Wallet tab at the top (not Exchange).')),
      st(t('Tap the search bar and paste the link.'), t('Then open it.')),
      st(t('Finish there.'), t('You are already logged in. Press the green button and confirm in your wallet.'))),
    h('p', { class: 'mute small' }, t('Paste does not work? Type this in the search bar:') + ' ', h('b', {}, 'ayitip2p.com'))),
    [{ label: t('Close') }]);
}

// The page that opens inside the Binance app: one job, connect the wallet, then carry on.
async function binanceConnectView(app) {
  const u = me.user, p = binanceProvider() || window.ethereum || null;
  const next = () => { let s = {}; try { s = JSON.parse(localStorage.getItem('sendFlow') || '{}') || {}; } catch {} go(s.step && s.step !== 'live' ? 'send' : 'home'); };
  const status = h('p', { class: 'mute' });
  const box = h('div', { class: 'card scard bwcard' }, h('img', { class: 'bwlogo', src: 'img/brand/binance.png', alt: '' }),
    h('h2', {}, t('Connect Binance Wallet')));
  app.append(box);
  if (u.wallet_addr && p) {
    try { localStorage.setItem('ayiti_wallet', binanceProvider() ? 'binance' : ''); if (!binanceProvider()) localStorage.removeItem('ayiti_wallet'); } catch {}
    box.append(h('p', { class: 'sq-pos' }, h('b', {}, '✓ ' + t('Your wallet is connected') + ' · ' + short(u.wallet_addr))),
      h('p', { class: 'mute' }, t('It stays connected. You do not need to do this again.')),
      h('button', { class: 'btn big-btn good', onclick: next }, t('Continue'), ' →'));
    return;
  }
  if (!p) {
    box.append(h('p', {}, t('This page works inside the Binance app. Copy the link and paste it there.')),
      h('button', { class: 'btn big-btn good', onclick: () => binanceOpen() }, t('Finish in Binance Wallet')));
    return;
  }
  const btn = h('button', { class: 'btn big-btn good' }, t('Connect my wallet'));
  const run = act(async () => {
    btn.disabled = true; status.textContent = t('Confirm in Binance: connect, then sign once. It is free.');
    try {
      await linkWalletWithSignature(p, 'Binance');
      if (binanceProvider()) localStorage.setItem('ayiti_wallet', 'binance'); else localStorage.removeItem('ayiti_wallet');
      me = await api('GET', '/me'); toast(t('Binance Wallet linked.')); route();
    } catch (e) { btn.disabled = false; status.textContent = ''; throw e; }
  });
  btn.onclick = run;
  box.append(h('p', {}, t('Press the button, then confirm two times in Binance: connect, and sign. It is free and you do it once.')), btn, status);
}

// Several wallets per account, each with a name. The one "in use" gets new deposits, ads and orders.
// Old wallets stay linked: the contract keeps USDT per wallet, so their USDT and open orders stay safe.
let walletChanging = false;
function changeWallet(refresh) {
  return modal(t('My wallets'), walletCard(refresh), [{ label: t('Close') }]);
}
// Ask a name, then link the wallet open in the app (Binance Wallet or another one).
// A wallet app button: its logo when the file is there (img/brand/<id>.png), or a coloured letter.
const WALLET_APPS = [['metamask', 'MetaMask', '#f6851b'], ['trust', 'Trust Wallet', '#3375bb'], ['brave', 'Brave Wallet', '#fb542b'], ['other', 'Another wallet', '#64748b']];
function walletLogo(id, label, color) {
  const fallback = h('span', { class: 'wlogo', style: 'background:' + color }, id === 'other' ? '+' : label[0]);
  if (id === 'other') return fallback;
  const img = h('img', { class: 'wlogo', src: 'img/brand/' + id + '.png', alt: '' });
  img.addEventListener('error', () => img.replaceWith(fallback));
  return img;
}
// "Add another wallet": pick the app. Binance Wallet is the cheapest for fees, said once here.
function pickWallet(refresh) {
  return modal(t('Add another wallet'), h('div', { class: 'walletnote' },
    h('div', { class: 'wapps' }, WALLET_APPS.map(([id, label, color]) => h('button', { type: 'button', class: 'wapp', onclick: () => { document.querySelectorAll('.modal-back').forEach((x) => x.remove()); addWallet('other', refresh, id === 'other' ? '' : label); } },
      walletLogo(id, label, color), h('b', { class: id === 'other' ? '' : 'nt' }, id === 'other' ? t(label) : label)))),
    h('p', { class: 'mute small' }, t('Binance Wallet is the cheapest for fees.'))),
    [{ label: t('Close') }]);
}
function addWallet(kind, refresh, preset) {
  if (!cfg.chain) return toast(t('Test mode: no real wallet here.'), true);
  const name = h('input', { maxlength: '30', value: kind === 'binance' ? 'Binance' : (preset != null ? preset : 'MetaMask'), placeholder: t('Name, like Binance or MetaMask') });
  return modal(t('Add a wallet'), h('div', { class: 'walletnote' },
    h('label', {}, t('Name of this wallet')), name,
    h('ol', { class: 'wsteps' },
      h('li', {}, t('In your wallet app, choose the wallet or account you want to add.')),
      h('li', {}, t('Press Continue and sign once. It is free.')))),
    [{ label: t('Close') }, { label: t('Continue'), cls: kind === 'binance' ? 'binbtn' : 'good', run: () => {
      const n = name.value.trim();
      walletChanging = true;
      setTimeout(() => Promise.resolve(kind === 'binance' ? connectBinance(refresh, n) : connectWallet(refresh, n)).finally(() => { walletChanging = false; }), 0);
    } }]);
}
function renameWallet(w, refresh) {
  const name = h('input', { maxlength: '30', value: w.name || '' });
  return modal(t('Rename wallet'), h('div', {}, h('label', {}, t('Name of this wallet')), name, h('p', { class: 'mute small nt' }, w.addr)),
    [{ label: t('Close') }, { label: t('Save'), cls: 'good', run: async () => {
      await api('PUT', '/me/wallets/' + w.addr, { name: name.value });
      me = await api('GET', '/me'); refresh(); } }]);
}
function removeWallet(w, refresh) {
  return modal(t('Remove this wallet?'), h('div', {}, h('p', {}, h('b', { class: 'nt' }, w.name), ' ', h('code', { class: 'nt' }, short(w.addr))),
    h('p', { class: 'mute' }, t('You can add it again later. It must have no USDT, no open order and no ad.'))),
    [{ label: t('Close') }, { label: t('Remove'), cls: 'bad', run: async () => {
      try { await api('DELETE', '/me/wallets/' + w.addr); }
      catch (e) { setTimeout(() => walletProblem(e, refresh), 0); return; }
      toast(t('Wallet removed.')); me = await api('GET', '/me'); refresh(); } }]);
}
// "My wallets": each linked wallet with its name, the one in use, and what it holds. Add, rename, use, remove.
function walletCard(refresh) {
  const redraw = () => { (refresh || route)(); document.querySelectorAll('.modal-back').forEach((x) => x.remove()); };
  const box = h('div', { class: 'mw-list' }, h('p', { class: 'mute' }, t('Loading…')));
  // The add buttons are drawn when the list is known: no "Add Binance Wallet" when a Binance wallet is already here.
  const addBox = h('div', { class: 'mw-add' });
  const paintAdd = (list) => addBox.replaceChildren(...(!cfg.chain ? [h('p', { class: 'mute small' }, t('Test mode: no real wallet here.'))] : [
    list.some((w) => /binance/i.test(w.name || '')) ? null
      : h('button', { class: 'btn binbtn', onclick: () => addWallet('binance', redraw) }, h('img', { class: 'wlogo sm', src: 'img/brand/binance.png', alt: '' }), h('span', {}, t('Add Binance Wallet'))),
    h('button', { class: 'btn alt', onclick: () => pickWallet(redraw) }, '+ ', h('span', {}, t('Add another wallet')))].filter(Boolean)));
  const card = h('div', { class: 'card mw-card' }, h('h3', { class: 'ct' }, icon('wallet'), ' ', t('My wallets')),
    h('p', { class: 'mute small' }, t('Link several wallets and give each a name. The one "In use" gets new deposits, ads and orders. Your other wallets stay linked: their USDT and orders are safe.')),
    box,
    addBox,
    h('p', { class: 'mute small' }, t('Network: Arbitrum One.')));
  (async () => {
    const list = await api('GET', '/me/wallets').catch(() => []);
    paintAdd(list);
    if (!list.length) return box.replaceChildren(h('p', { class: 'mute' }, t('No wallet yet. Binance Wallet is the easiest.')));
    box.replaceChildren(...list.map((w) => {
      const bal = w.balances ? Object.entries(w.balances).filter(([, b]) => Number(b.available) > 0 || Number(b.reserved) > 0)
        .map(([as, b]) => `${usd2(Number(b.available) + Number(b.reserved))} ${as}`).join(' · ') : '';
      const busy = w.busy && (w.busy.orders || w.busy.ads);
      return h('div', { class: 'mw-row' + (w.active ? ' on' : '') },
        h('div', { class: 'mw-top' }, h('b', { class: 'nt' }, w.name), w.active ? h('span', { class: 'pill good' }, t('In use')) : null),
        h('div', { class: 'addr' }, h('code', { class: 'nt' }, short(w.addr)), copyBtn(w.addr), bal ? h('span', { class: 'mw-bal nt' }, bal) : null),
        busy ? h('p', { class: 'mute small' }, w.busy.orders ? t('An open order uses this wallet.') : t('An ad holds USDT in this wallet.')) : null,
        h('div', { class: 'mw-btns' },
          !w.active ? h('button', { class: 'btn good sm', onclick: act(async () => { await api('PUT', '/me/wallets/' + w.addr, { use: true }); toast(t('Now using') + ' ' + w.name); me = await api('GET', '/me'); redraw(); }) }, t('Use this wallet')) : null,
          h('button', { class: 'btn alt sm', onclick: () => renameWallet(w, redraw) }, t('Rename')),
          !busy && list.length > 1 ? h('button', { class: 'btn alt sm', onclick: () => removeWallet(w, redraw) }, t('Remove')) : null));
    }), ...(list.length === 1 ? [h('p', { class: 'mute small' }, t('To remove a wallet, add another one first. Fees you owe are taken from your next purchase, whichever wallet you use.'))] : []));
  })();
  return card;
}

// Open this page inside Brave. On a phone the official link opens the Brave app. On a computer it opens the Brave download page.
function braveHref(pageUrl) {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'brave://open-url?url=' + encodeURIComponent(pageUrl);
  if (/Android/i.test(ua)) {
    const rest = pageUrl.replace(/^https?:\/\//, '').replace(/#/g, '%23');
    return 'intent://' + rest + '#Intent;scheme=https;package=com.brave.browser;S.browser_fallback_url=' + encodeURIComponent('https://play.google.com/store/apps/details?id=com.brave.browser') + ';end';
  }
  return 'https://brave.com/download/';
}

// Connect the USDT wallet. On a phone without a wallet app in the browser, explain how to open the site inside the wallet app.
function connectWallet(refresh, name) {
  if (!cfg.chain) return toast(t('Test mode: no real wallet here.'), true);
  if (!window.ethereum) {
    const here = (cfg.site_url || location.origin).replace(/^https?:\/\//, '') + '/#ads';
    const page = 'https://' + here;
    const brave = braveHref(page);
    const mark = (src) => h('img', { class: 'wmark', src, alt: '' });
    return modal(t('Connect your USDT wallet'), h('div', { class: 'walletnote' },
      binanceSwitch(refresh),
      h('p', {}, t('Or open Ayiti P2P inside MetaMask, Trust Wallet or Brave, then press Connect my wallet.')),
      h('div', { class: 'walletapps' },
        h('a', { class: 'shareapp', href: 'https://metamask.app.link/dapp/' + here, target: '_blank', rel: 'noopener' }, mark('img/brand/metamask.svg'), h('span', {}, t('Open in MetaMask'))),
        h('a', { class: 'shareapp', href: 'https://link.trustwallet.com/open_url?coin_id=60&url=' + encodeURIComponent(page), target: '_blank', rel: 'noopener' }, mark('img/brand/trustwallet.svg'), h('span', {}, t('Open in Trust Wallet'))),
        h('a', Object.assign({ class: 'shareapp', href: brave }, brave.startsWith('http') ? { target: '_blank', rel: 'noopener' } : {}), mark('img/brand/brave.svg'), h('span', {}, t('Open in Brave')))),
      h('p', { class: 'mute small' }, t('On a computer: install the MetaMask extension, or open this page in Brave. Use the Arbitrum One network.'))),
      [{ label: t('Close') }]);
  }
  return (async () => {
    try {
      localStorage.removeItem('ayiti_wallet');
      await linkWalletWithSignature(undefined, name);
    }
    catch (e) { return walletProblem(e, refresh); }
    toast(t('Wallet linked.')); me = await api('GET', '/me'); refresh();
  })();
}

// When the wallet cannot be linked: say why in plain words, and what to do, in a window (not a quick message).
function walletProblem(e, refresh) {
  const again = { label: t('Try again'), cls: 'good', run: () => setTimeout(() => connectWallet(refresh), 0) };
  if (e.code === 'FEE_WALLET') return modal(t('Use another wallet'), h('div', { class: 'walletnote' },
    h('p', {}, t('This wallet receives the Ayiti P2P platform fees. It cannot also be your trading wallet: the fees and your own USDT would mix.')),
    h('p', {}, h('b', {}, t('Make a second account in MetaMask (free, 1 minute):'))),
    h('ol', { class: 'wsteps' },
      h('li', {}, t('Open MetaMask.')),
      h('li', {}, t('Tap the account name at the top ("Account 1").')),
      h('li', {}, t('Tap "Add account", then "Create". You get "Account 2".')),
      h('li', {}, t('Keep "Account 2" selected, come back here and press "Try again".'))),
    h('p', { class: 'mute small' }, t('Send your USDT to Account 2 (on Arbitrum) when you want to trade with it.'))),
    [{ label: t('Close') }, again]);
  if (e.code === 'WALLET_TAKEN' || e.code === 'WALLET_BLOCKED') return modal(t('This wallet is in another account'), h('div', { class: 'walletnote' },
    h('p', {}, e.message),
    h('p', { class: 'mute' }, t('One wallet = one Ayiti P2P account. You can also pick another wallet (in MetaMask: "Add account") and press "Try again".'))),
    [{ label: t('Close') }, again]);
  if (e.code === 'SAME_WALLET') return modal(t('This is the same wallet'), h('div', { class: 'walletnote' },
    h('p', {}, t('Your wallet app gave the wallet you already use. First choose the other account in your wallet app, then try again.')),
    h('ol', { class: 'wsteps' },
      h('li', {}, t('Binance: tap the wallet name at the top and pick the other wallet.')),
      h('li', {}, t('MetaMask: tap the account name at the top and pick the other account.')),
      h('li', {}, t('Come back here and press "Change wallet" again.')))),
    [{ label: t('Close') }]);
  if (e.code === 'WALLET_HAS_FUNDS') return modal(t('Withdraw first'), h('div', { class: 'walletnote' }, h('p', {}, t(e.message))),
    [{ label: t('Close') }, { label: t('Withdraw'), cls: 'good', run: () => go('withdraw') }]);
  if (e.code === 'WALLET_BUSY') return modal(t('Finish first'), h('div', { class: 'walletnote' }, h('p', {}, t(e.message))),
    [{ label: t('Close') }, { label: t('My orders'), cls: 'good', run: () => go('orders') }]);
  if (e.code === 4001 || /reject|denied/i.test(e.message || '')) return toast(t('You cancelled in the wallet. Press "Connect my wallet" again when ready.'), true);
  return toast(e.message || String(e), true);
}

// Change an ad (price, amount, order limits, how you get paid) while nobody is in an order on it.
function editAd(a) {
  const sell = a.side === 'SELL', locked = sell && a.lock_mode !== 'MATCH';
  const f = {
    price: h('input', { inputmode: 'decimal', value: Number(a.price_htg) }),
    amount: h('input', { inputmode: 'decimal', value: Number(a.remaining), disabled: locked }),
    min: h('input', { inputmode: 'numeric', value: Number(a.min_order_htg) }),
    max: h('input', { inputmode: 'numeric', value: Number(a.max_order_htg) }),
  };
  const splitEdit = h('input', { type: 'checkbox', checked: a.allow_split !== false });
  const pms = (me.payment_methods || []).filter((p) => p.verified && p.active !== false);
  const cur = new Set(a.pay_methods || []), curT = new Set(a.pay_types || [a.pay_type]);
  const tickRow = (value, label, sub, on) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', value, checked: on }), h('span', {}, h('b', {}, label), sub ? h('small', { class: 'mute' }, ' ' + sub) : null));
  const ticks = h('div', { class: 'ticks' }, sell
    ? pms.map((p) => tickRow(p.id, p.bank_name || PAY_NAME[p.type], p.account_ref, cur.has(p.id)))
    : ['MONCASH', 'NATCASH', 'BANK'].map((tp) => tickRow(tp, PAY_NAME[tp], '', curT.has(tp))));
  const more = sell ? h('button', { type: 'button', class: 'linkbtn', onclick: () => addPayAccount((list) => list.forEach((p) => ticks.append(tickRow(p.id, p.bank_name || PAY_NAME[p.type], p.account_ref, true)))) }, '+ ', h('span', {}, t('Add another payment method'))) : null;
  modal(t('Change your ad'), h('div', { class: 'addaccmodal' },
    h('label', {}, t('Price (HTG for 1)')), f.price,
    h('div', { class: 'pricechips' }, [143, 144, 145].map((n) => h('button', { type: 'button', class: 'chip', onclick: () => { f.price.value = n; } }, String(n))), h('small', { class: 'mute' }, ' ' + t('Usual price for 1 USDT'))),
    h('label', {}, t('Amount') + ' (' + a.asset + ')'), f.amount,
    locked ? h('p', { class: 'mute small' }, t('The USDT of this ad is already locked. To change the amount, close it and post a new one.')) : null,
    h('div', { class: 'row2' }, h('div', {}, h('label', {}, t('Smallest order (HTG)')), f.min), h('div', {}, h('label', {}, t('Biggest order (HTG)')), f.max)),
    h('label', { class: 'tick splitrow' }, splitEdit, h('span', {}, h('b', {}, t('Allow split orders')), ' ', h('small', { class: 'mute' }, t('Off = one person must take everything.')))),
    h('label', {}, sell ? t('I get paid in') : t('I can pay with')), ticks, more,
    h('p', { class: 'mute small' }, t('You can change an ad when nobody is in an order on it.'))),
    [{ label: t('Cancel') }, { label: t('Save changes'), cls: 'good', run: async () => {
      const picked = [...ticks.querySelectorAll('input:checked')].map((x) => x.value);
      const b = { price_htg: f.price.value, min_order_htg: f.min.value, max_order_htg: f.max.value, allow_split: splitEdit.checked };
      if (!locked && Number(f.amount.value) !== Number(a.remaining)) b.amount = f.amount.value;
      // Send the payment ways only when they were changed, so a price change never gets stuck on them.
      const before = sell ? [...cur] : [...curT];
      const same = picked.length === before.length && picked.every((x) => before.includes(x));
      if (picked.length && !same) { if (sell) b.payment_method_ids = picked; else b.pay_types = picked; }
      await api('PUT', '/ads/' + a.id, b);
      toast(t('Ad updated.')); me = await api('GET', '/me'); route();
    } }]);
}

// No USDT yet? Buy it with a card, without leaving Ayiti P2P. Transak (licensed) checks the ID, takes the card,
// and sends USDT on Arbitrum to the person's own wallet. Then step 2 (Deposit) puts it in the Ayiti P2P account.
function buyCardBox() {
  const amt = h('input', { inputmode: 'numeric', placeholder: '100' });
  const fiat = h('select', {}, ['USD', 'EUR', 'CAD', 'GBP'].map((c) => h('option', { value: c }, c)));
  const go2 = async () => {
    if (!me.user.wallet_addr) return connectWallet(() => route());
    // Open the tab first (phones block tabs opened after a wait), then send it to Transak.
    const w = window.open('about:blank', '_blank');
    try {
      const r = await api('POST', '/onramp/transak', { amount: amt.value, fiat: fiat.value });
      if (w) w.location.href = r.url; else location.href = r.url;
    } catch (e) { if (w) w.close(); throw e; }
  };
  return h('div', { class: 'card dcard buycard' },
    h('div', { class: 'dch' }, h('div', { class: 'dsn' }, icon('card')), h('div', {}, h('h2', {}, t('No USDT yet? Buy it with a card')),
      h('p', {}, t('Visa, Mastercard, Apple Pay or Google Pay, in dollars or euros. The USDT comes to your own wallet in a few minutes. Then press "Deposit" below.')))),
    cfg.onramp.test ? h('div', { class: 'warn-note' }, t('Test mode: only test cards work for now. No real money.')) : null,
    h('div', { class: 'row' }, h('div', {}, h('label', {}, t('I pay')), amt), h('div', {}, h('label', {}, t('Currency')), fiat)),
    h('button', { class: 'btn good', onclick: act(go2) }, icon('card'), ' ', h('span', {}, t('Buy USDT with a card'))),
    h('p', { class: 'mute small' }, t('Service by Transak, a licensed company. They check your ID and handle the card. Ayiti P2P never sees your card.')));
}

// ---------- change any money into USDT, with a licensed company ----------
// Ayiti P2P sends people to the company's own site (external link). The company checks the ID, takes the card or
// bank payment and sends USDT to the person's own wallet. Ayiti P2P never touches that money.
const RAMPS = [
  { id: 'binance', name: 'Binance', url: '', pays: 'Binance account', price: 'about 4 dollars', get: '196.02 USDT', note: 'on 200 dollars', color: '#F0B90B', best: true },
  { id: 'transak', name: 'Transak', url: 'https://transak.com/buy', pays: 'Card, bank, Apple Pay, Google Pay', price: 'about 17 dollars', get: '183 USDT', note: 'on 200 dollars', color: '#1461db' },
  { id: 'ramp', name: 'Ramp', url: 'https://ramp.network/buy', pays: 'Card, bank, Apple Pay, Google Pay', price: 'about 2.9%', get: 'about 97 USDT', note: 'typical, on 100', color: '#21bf73' },
  { id: 'moonpay', name: 'MoonPay', url: 'https://www.moonpay.com/buy', pays: 'Card, bank, Apple Pay, Google Pay', price: 'about 4.5%', get: 'about 95 USDT', note: 'typical, on 100', color: '#7d00ff' },
];
function changeMoneyBox() {
  return h('div', { class: 'card dcard buycard' },
    h('div', { class: 'dch' }, h('div', { class: 'dsn' }, icon('card')), h('div', {}, h('h2', {}, t('No USDT yet? Change your money into USDT')),
      h('p', {}, t('See the prices first. Then pick a company, follow the steps, and you go to their page.')))),
    h('button', { class: 'btn good', onclick: rampPicker }, icon('card'), ' ', h('span', {}, t('See prices'))));
}
function rampPicker() {
  const card = (r) => h('button', { type: 'button', class: 'rampcard' + (r.best ? ' best' : ''), onclick: () => setTimeout(() => rampGo(r), 0) },
    h('span', { class: 'rampdot', style: 'background:' + r.color }, r.name[0]),
    h('span', { class: 'rampt' }, h('b', {}, r.name), h('small', { class: 'mute' }, r.pays)),
    h('span', { class: 'rampt' }, h('b', { class: 'rampprice' }, r.get), h('small', { class: 'mute' }, r.price + ' · ' + r.note)));
  modal(t('Prices to change 200 dollars into USDT'), h('div', { class: 'rampbox' },
    binanceSwitch(() => route()),
    h('p', {}, t('A real check: 200 dollars. Binance returned 196.02 USDT. Transak would have returned 183. Binance is cheaper than Transak and the other card companies. Prices move. The company shows the exact price before you pay.')),
    h('div', { class: 'ramplist' }, RAMPS.map(card)),
    h('p', { class: 'mute small' }, t('These companies are not Ayiti P2P. They check your ID. Ayiti P2P never sees your card or bank.'))),
    [{ label: t('Close') }]);
}
function rampGo(r) {
  const w = me.user.wallet_addr;
  const addr = w ? h('div', { class: 'addr' }, h('code', {}, w), copyBtn(w)) : null;
  const openUrl = r.id === 'binance' ? binanceBuyUrl() : r.url;
  modal(t('You are going to') + ' ' + r.name, h('div', { class: 'rampbox' },
    r.id === 'binance' ? h('p', {}, t('Binance has a different website for each country. This opens yours.')) : h('p', {}, t('You leave Ayiti P2P for a moment. On their site:')),
    r.id === 'binance' ? binanceSitePicker(() => rampGo(r)) : null,
    r.id === 'binance' ? h('p', { class: 'mute small' }, openUrl) : null,
    h('ol', { class: 'wsteps' }, r.id === 'binance'
      ? [
        h('li', {}, t('Buy USDT in Binance. On 200 dollars you keep about 196.02. A card company such as Transak would leave you about 183.')),
        h('li', {}, h('b', {}, t('Withdraw on Arbitrum only.')), ' ', t('Another network can lose the money.')),
        cfg.chain && cfg.chain.binance_fee ? h('li', {}, t('In Binance, the network is called:'), ' ', h('b', { class: 'nt' }, cfg.chain.binance), '. ', t('Binance fee:'), ' ', h('b', { class: 'nt' }, cfg.chain.binance_fee + ' USDT')) : null,
        h('li', {}, w ? t('Paste this wallet address:') : t('Turn on Binance Wallet here first, so the address is yours.'), addr),
        h('li', {}, t('Come back and press Deposit to put the USDT in your Ayiti P2P account.')),
      ].filter(Boolean)
      : [
        h('li', {}, t('Choose to buy USDT (or USDC).')),
        h('li', {}, h('b', {}, t('Network: Arbitrum.')), ' ', t('Never another network: the money can be lost.')),
        h('li', {}, w ? t('Paste your wallet address (copy it here):') : t('Give the address of your own wallet. Turn on Binance Wallet, or connect MetaMask.'), addr),
        h('li', {}, t('Pay. The USDT comes to your wallet, usually in a few minutes.')),
        h('li', {}, t('Come back here and press "Deposit" to put it in your Ayiti P2P account.')),
      ]),
    h('p', { class: 'mute small' }, t('This link opens their own website. Ayiti P2P is not part of the payment.'))),
    [{ label: t('Cancel') },
     w ? null : { label: t('Connect my wallet'), cls: 'alt', run: () => setTimeout(() => connectWallet(() => route()), 0) },
     { label: t('Go to') + ' ' + r.name + ' ›', cls: 'good', run: () => { window.open(openUrl, '_blank', 'noopener'); } }].filter(Boolean));
}

// ---------- the 4 big choices on the dashboard ----------
// 1-2: take an ad (customers). 3-4: post an ad and earn on every exchange (agents).
function fourTiles() {
  const tile = (cls, ic, title, sub, fn) => h('button', { type: 'button', class: 'ftile ' + cls, onclick: fn },
    h('span', { class: 'fti' }, icon(ic)), h('span', { class: 'ftt' }, h('b', {}, t(title)), h('small', {}, t(sub))), h('span', { class: 'ftgo' }, '›'));
  const postAd = (side) => () => { window.__adForm = true; window.__adSide = side; go('ads'); };
  const u = (me && me.user) || {};
  // Entrepreneurs: Vann and Achte (their own ads) on top. Everyone else: Resevwa Goud, simple.
  if (u.entrepreneur) return h('div', { class: 'ftiles compact' },
    tile('t3', 'megaphone', 'Sell USDT', 'Your ad, your price, up to 145.', postAd('SELL')),
    tile('t4', 'plus', 'Buy USDT', 'Your ad, your price.', postAd('BUY')),
    tile('t1', 'chart', 'MarketPlace', 'New offers show to you first.', () => { window.__mkAll = true; go('market'); }),
    tile('t2', 'send', 'Get gourdes in Haiti', 'Exchange your USDT for gourdes.', () => go('send')));
  return h('div', { class: 'ftiles compact' },
    u.tier >= 1 ? null : tile('t3', 'id', 'Check my ID', 'Once, 2 minutes.', () => go('profile')),
    u.book === 'DIASPORA' ? null : tile('t2', 'arrow-d', 'Buy USDT', 'Pay with NatCash, MonCash or bank.', () => { marketSide = 'SELL'; go('market'); }),
    tile('t4', 'building', 'Entrepreneur account', 'Buy and sell USDT for a living. Free to open.', () => go('profile/business')));
}

// To get gourdes you give USDT. Not in your account yet? Two clear ways, shown only when you are about to pay.
function needUsdt(asset, need, have) {
  const miss = Math.max(0, need - have);
  modal(t('First, put the USDT in your account'), h('div', { class: 'rampbox' },
    h('p', {}, t('To get gourdes, you give USDT. Ayiti P2P keeps it locked and safe until you receive the gourdes, then sends it to the buyer.')),
    h('div', { class: 'kv' }, kv([[t('You need'), usd2(need) + ' ' + asset], [t('You have'), usd2(have) + ' ' + asset], [t('Missing'), usd2(miss) + ' ' + asset]])),
    h('div', { class: 'ramplist' },
      h('button', { type: 'button', class: 'rampcard', onclick: () => setTimeout(() => rampPicker(), 0) },
        h('span', { class: 'rampdot', style: 'background:#0f6b4f' }, '$'), h('span', { class: 'rampt' }, h('b', {}, t('I have dollars, euros or another money')), h('small', { class: 'mute' }, t('Change it into USDT with a card or bank (about 5 to 15 minutes).'))), h('span', { class: 'mute' }, '›')),
      h('button', { type: 'button', class: 'rampcard', onclick: () => setTimeout(() => go('deposit'), 0) },
        h('span', { class: 'rampdot', style: 'background:#26a17b' }, '₮'), h('span', { class: 'rampt' }, h('b', {}, t('I already have USDT in a wallet or Binance')), h('small', { class: 'mute' }, t('Send it to your Ayiti P2P account (Deposit).'))), h('span', { class: 'mute' }, '›')))),
    [{ label: t('Close') }]);
}
