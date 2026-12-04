/* Resevwa Goud Ayiti: the guided path for anyone who wants gourdes in Haiti (people abroad and people in Haiti
   without an Entrepreneur account). One step at a time:
     1. ID check  2. Where the gourdes go  3. How many dollars  4. Binance (create or open, buy USDT with a card)
     5. Bring the USDT here  6. Publish the ad (the app sets the price)  -> live: Entrepreneurs see it first, then everyone.
   The page remembers the step (this phone), so coming back from Binance lands on the same step.
   Text in English, French and Kreyòl (tx3 from home.js). Uses the helpers from app.js and dash.js. */

const BINANCE_REF = 'https://www.binance.com/register?ref=68156610';
const SKEY = 'sendFlow';
const sGet = () => { try { return JSON.parse(localStorage.getItem(SKEY) || '{}') || {}; } catch { return {}; } };
const sSet = (v) => { try { const cur = sGet(); localStorage.setItem(SKEY, JSON.stringify({ t0: Date.now(), ...cur, ...v, at: Date.now() })); } catch {} }; // t0 = when this exchange was started
const sClear = () => { try { localStorage.removeItem(SKEY); } catch {} };
const T3 = (en, ht, fr) => tx3({ en, ht, fr: fr || en });

// Read the wallet's USDT on the chain, straight from a public server (no login, no gas).
async function chainCall(method, params) {
  const url = (CHAIN_ADD[Number(cfg.chain.chain_id)] || {}).rpc;
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await r.json()).result;
}
async function walletUsdt(addr) {
  if (!cfg.chain || !addr) return 0;
  const data = '0x70a08231' + addr.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const res = await chainCall('eth_call', [{ to: cfg.chain.tokens.USDT, data }, 'latest']);
  return Number(BigInt(res || '0x0') * 1000000n / (10n ** BigInt(cfg.chain.decimals))) / 1e6;
}

// The answer of the calculator: one total (all fees inside), what arrives, and the bank rate. Used on the Tablo and in the steps.
function quoteNodes(q, v, acc) {
  const line = (a, b, cls) => h('div', { class: 'sq-line ' + (cls || '') }, h('span', {}, a), h('b', {}, b));
  return [
    Number(q.buy_usdt) > 0
      ? h('div', { class: 'sq-hero' }, h('small', {}, T3('You will need', 'Wap bezwen', 'Il vous faut')), h('b', {}, '$' + money(q.total_usd, 2)),
        h('small', {}, T3(`to buy ${q.buy_usdt} USDT on Binance and get $${money(v, 0)} in gourdes in Haiti`, `pou w achte ${q.buy_usdt} USDT sou Binance pou w jwenn $${money(v, 0)} an goud Ayiti`, `pour acheter ${q.buy_usdt} USDT sur Binance et recevoir ${money(v, 0)} $ en gourdes en Haïti`)))
      : h('div', { class: 'sq-hero ok' }, h('small', {}, T3('You already have the USDT here', 'Ou gen USDT a deja isit', 'Vous avez déjà les USDT ici')), h('b', {}, q.have_usdt + ' USDT')),
    line(T3('Amount arriving on ', 'Montan k ap rive sou ', 'Montant qui arrive sur ') + acc, '$' + money(v, 2) + ' (' + money(q.family_htg, 0) + ' ' + T3('gourdes', 'goud', 'gourdes') + ')', 'sq-pos'),
    line(T3('Central bank rate', 'To Bank Santral', 'Taux de la Banque centrale'), T3('1 dollar = ', '1 dola = ', '1 dollar = ') + q.bank + ' ' + T3('gourdes', 'goud', 'gourdes')),
    q.over_limit ? h('p', { class: 'warn-note' }, T3(`Your first 5 exchanges: up to $${q.max_usd} each time. After that you can do more.`, `5 premye echanj ou yo: jiska $${q.max_usd} chak fwa. Apre sa ou ka fè plis.`, `Vos 5 premiers échanges : jusqu'à ${q.max_usd} $ à chaque fois. Ensuite vous pouvez faire plus.`)) : null,
  ].filter(Boolean);
}

// Tablo, first thing: the calculator. Type the amount, see the total, start.
// The calculator. On the dashboard it starts the flow; on the Get gourdes page it just works out the number,
// because the steps are right under it. It also shows the other way out: an agent who pays more than Resevwa Goud.
function sendCalcCard(opts) {
  const inFlow = !!(opts && opts.inFlow);
  const st = sGet();
  const inp = h('input', { inputmode: 'decimal', value: st.usd || '100', class: 'sbig', 'aria-label': 'USD' });
  const out = h('div', { class: 'squote' });
  let timer, last = null;
  const paint = async () => {
    const v = Number(inp.value);
    if (!(v >= 5)) { last = null; out.replaceChildren(h('p', { class: 'mute' }, T3('From 5 dollars.', 'Apati 5 dola.', 'À partir de 5 dollars.'))); return; }
    try { const q = await api('GET', '/send/quote?usd=' + v); last = q; out.replaceChildren(...quoteNodes(q, v, 'NatCash / MonCash')); }
    catch (e) { last = null; out.replaceChildren(h('p', { class: 'warn-note' }, e.message)); }
  };
  inp.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(paint, 350); });
  paint();
  // Is an agent paying more than the Resevwa Goud price right now? Then say so: the person sells straight
  // to that agent and the gourdes still land in the account they pick.
  const alt = h('div', { class: 'cc-alt', hidden: true });
  api('GET', '/public/ads?side=BUY').then((ads) => {
    const best = (ads || []).filter((a) => Number(a.remaining) > 0)[0];
    const sp = Number((cfg.bands && cfg.bands.sender) || 138);
    if (!best || Number(best.price_htg) <= sp) return;
    alt.hidden = false;
    alt.replaceChildren(
      h('b', {}, T3(`Someone is buying at ${money(best.price_htg, 0)} HTG right now`, `Gen yon moun k ap achte a ${money(best.price_htg, 0)} goud kounye a`, `Quelqu'un achète à ${money(best.price_htg, 0)} HTG en ce moment`)),
      h('span', {}, T3('That is more than this price. Sell straight to them and the gourdes go to the account you choose.',
        'Sa plis pase pri sa a. Vann li dirèkteman epi goud yo ale nan kont ou chwazi a.',
        'C\'est plus que ce prix. Vendez-lui directement et les gourdes vont sur le compte que vous choisissez.')),
      h('small', {}, T3('Here the price is fixed and guaranteed. With an agent you take their price and it can take longer. If they do not pay, your USDT comes back to you.',
        'Isit la pri a fiks epi garanti. Ak yon ajan, se pri pa l ou pran epi li ka pran plis tan. Si li pa peye, USDT ou tounen ba ou.',
        'Ici le prix est fixe et garanti. Avec un agent, vous prenez son prix et cela peut prendre plus de temps. S\'il ne paie pas, vos USDT vous reviennent.')),
      h('button', { type: 'button', class: 'btn alt sm', onclick: () => { marketSide = 'BUY'; go('market'); } },
        T3('See the buyers', 'Gade achtè yo', 'Voir les acheteurs')));
  }).catch(() => {});
  return h('div', { class: 'card calc-card' },
    h('div', { class: 'cc-l' }, inFlow ? null : h('h2', {}, T3('Change dollars to gourdes in Haiti', 'Chanje dola pou goud ann Ayiti', 'Changez vos dollars en gourdes en Haïti')),
      h('label', {}, T3('Enter the amount you need to receive in Haiti', 'Antre kantite ou bezwen resevwa Ayiti', 'Entrez le montant à recevoir en Haïti')),
      h('div', { class: 'susd' }, h('span', {}, '$'), inp),
      h('div', { class: 'schips' }, ...[50, 100, 200, 500].map((n) => h('button', { type: 'button', class: 'schip', onclick: () => { inp.value = n; paint(); } }, '$' + n)))),
    h('div', { class: 'cc-r' }, out, alt,
      inFlow ? null : h('button', { type: 'button', class: 'btn big-btn good', onclick: () => { if (last && !last.over_limit) { const cur = sGet(); sSet({ usd: Number(inp.value), step: cur.pm ? (Number(last.buy_usdt) > 0 ? 'binance' : 'post') : 'where' }); } go('send'); } },
        T3('Start', 'Kòmanse', 'Commencer'), ' →'),
      h('small', { class: 'mute' }, T3(`Fee: $${Number(cfg.diaspora_flat || 0.5).toFixed(2)} per exchange, already inside the total.`, `Frè: $${Number(cfg.diaspora_flat || 0.5).toFixed(2)} pa echanj, li deja nan total la.`, `Frais : ${Number(cfg.diaspora_flat || 0.5).toFixed(2)} $ par échange, déjà dans le total.`))));
}

// Is a send waiting to be finished? The dashboard shows a "Continue" card.
function sendResumeCard(orders, ads) {
  const s = sGet();
  if (!s.step || s.step === 'live' || Date.now() - (s.at || 0) > 7 * 864e5) return null;
  // Already done another way? A sale finished since this was started, or an ad of mine is live: nothing to "continue".
  const since = s.t0 || Date.now() - 864e5;
  const sold = (orders || []).some((o) => me && o.seller_id === me.user.id && o.state === 'COMPLETED' && new Date(o.created_at).getTime() >= since - 6e4);
  const liveAd = (ads || []).some((a) => a.status === 'ACTIVE' && a.side === 'SELL');
  if (sold) { sClear(); return null; }
  if (liveAd) return null;
  const names = { where: T3('Where the gourdes go', 'Ki kote goud yo ale', 'Où vont les gourdes'), amount: T3('How many dollars', 'Konbyen dola', 'Combien de dollars'),
    binance: T3('Buy the USDT in Binance', 'Achte USDT nan Binance', 'Acheter les USDT sur Binance'), deposit: T3('Bring the USDT here', 'Mete USDT a isit', 'Mettre les USDT ici'), post: T3('Publish', 'Pibliye', 'Publier') };
  const card = h('div', { class: 'card sresume' },
    h('button', { type: 'button', class: 'sr-go', onclick: () => go('send') },
      h('span', { class: 'sr-ic' }, icon('send')),
      h('span', { class: 'sr-t' }, h('b', {}, T3('Continue your exchange', 'Kontinye echanj ou', 'Continuez votre échange') + (s.usd ? ' · $' + s.usd : '')),
        h('small', {}, T3('Next step: ', 'Pwochen etap: ', 'Étape suivante : ') + (names[s.step] || ''))),
      h('span', { class: 'ftgo' }, '›')),
    h('button', { type: 'button', class: 'sr-x', title: T3('I do not need this', 'Mwen pa bezwen sa', 'Je n\'en ai pas besoin'), 'aria-label': T3('Remove', 'Retire', 'Retirer'), onclick: () => { sClear(); card.remove(); } }, '✕'));
  return card;
}

async function sendView(app) {
  const u = me.user, st = sGet();
  const pms = (me.payment_methods || []).filter((p) => p.verified && p.active !== false);
  if (st.pm && !pms.some((p) => p.id === st.pm)) delete st.pm;
  let quote = null;
  const steps = [
    ['id', T3('ID', 'ID', 'ID')], ['where', T3('Account', 'Kont', 'Compte')], ['amount', T3('Amount', 'Kantite', 'Montant')],
    ['binance', 'Binance'], ['deposit', T3('Deposit', 'Depo', 'Dépôt')], ['post', T3('Publish', 'Pibliye', 'Publier')]];
  const order = steps.map((s) => s[0]);
  const body = h('div', { class: 'swiz' });
  const bar = h('div', { class: 'ssteps' });
  const head = pageHead(T3('Change dollars to gourdes in Haiti', 'Chanje dola pou goud ann Ayiti', 'Changez vos dollars en gourdes en Haïti'),
    T3(`Type the dollars your family should receive. The fee is $${Number(cfg.diaspora_flat || 0.5).toFixed(2)} per exchange, already inside the total. Then follow the steps.`,
      `Ekri konbyen dola fanmi an dwe resevwa. Frè a se $${Number(cfg.diaspora_flat || 0.5).toFixed(2)} pa echanj, li deja nan total la. Apre sa swiv etap yo.`,
      `Écrivez les dollars que la famille doit recevoir. Les frais sont de ${Number(cfg.diaspora_flat || 0.5).toFixed(2)} $ par échange, déjà dans le total. Puis suivez les étapes.`), backHome());
  // The calculator sits on top, so anyone can work out the number before starting the steps.
  app.append(head, sendCalcCard({ inFlow: true }), bar, body);

  const firstStep = () => {
    if (u.tier < 1) return 'id';
    if (!st.pm) return 'where';
    if (!st.usd) return 'amount';
    return order.includes(st.step) && st.step !== 'id' ? st.step : 'binance';
  };
  let cur = st.step === 'live' && st.ad ? 'live' : firstStep();
  if (cur !== 'id' && u.tier < 1) cur = 'id';

  const paintBar = () => bar.replaceChildren(...steps.map(([k, label], i) => {
    const done = order.indexOf(k) < order.indexOf(cur) || (k === 'id' && u.tier >= 1) || cur === 'live';
    return h('button', { type: 'button', class: 'sstep' + (k === cur ? ' on' : '') + (done ? ' ok' : ''), disabled: k === 'id' && u.tier >= 1,
      onclick: () => { if (k === 'id' || (k !== 'where' && !st.pm) || (['binance', 'deposit', 'post'].includes(k) && !st.usd)) return; show(k); } },
      h('i', {}, done ? '✓' : String(i + 1)), h('span', {}, label));
  }));
  const card = (...kids) => h('div', { class: 'card scard' }, ...kids);
  const next = (k) => h('button', { type: 'button', class: 'btn big-btn', onclick: () => show(k) }, T3('Continue', 'Kontinye', 'Continuer'), ' →');
  const getQuote = async () => { quote = await api('GET', '/send/quote?usd=' + encodeURIComponent(st.usd)); return quote; };

  async function show(k) {
    cur = k; if (k !== 'live') sSet({ step: k }); paintBar(); body.replaceChildren();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try { await (VIEWS[k] || VIEWS.where)(); } catch (e) { toast(e.message, true); }
  }

  const VIEWS = {
    // ---- 1. ID check ----
    id: async () => {
      body.append(card(h('h2', {}, T3('First, check your ID', 'Anvan, verifye idantite w', 'D\'abord, vérifiez votre identité')),
        h('p', {}, T3('Once. A photo of you and a short video. It keeps scammers out, so nobody can take your money.',
          'Yon sèl fwa. Yon foto ou ak yon ti videyo. Sa anpeche vòlè antre, konsa pèsonn pa ka pran lajan w.',
          'Une seule fois. Une photo de vous et une courte vidéo. Cela empêche les arnaqueurs d\'entrer.')),
        h('button', { type: 'button', class: 'btn big-btn', onclick: () => { sSet({ step: 'where' }); go('profile'); } }, icon('id'), ' ', T3('Check my ID', 'Verifye ID mwen', 'Vérifier mon identité'))));
    },
    // ---- 2. Where the gourdes go ----
    where: async () => {
      const list = h('div', { class: 'spms' }, ...pms.map((p) => h('button', { type: 'button', class: 'spm' + (st.pm === p.id ? ' on' : ''), onclick: () => { st.pm = p.id; st.pmType = p.type; sSet({ pm: p.id, pmType: p.type }); show('amount'); } },
        accLogo(p), h('span', { class: 'om' }, h('b', {}, (PAY_NAME[p.type] || p.type) + (p.bank_name ? ' · ' + p.bank_name : '')), h('small', {}, p.account_name + ' · ' + p.account_ref + (p.linked ? ' · ' + T3('family', 'fanmi', 'famille') : ''))),
        h('span', { class: 'ftgo' }, '›'))));
      const type = { v: 'NATCASH' };
      const chips = h('div', { class: 'schips' }, ...['NATCASH', 'MONCASH', 'BANK'].map((x) => h('button', { type: 'button', class: 'schip' + (x === type.v ? ' on' : ''), onclick: (e) => {
        if (x === 'BANK') { sSet({ step: 'where' }); return go('receive'); }
        type.v = x; chips.querySelectorAll('.schip').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } }, PAY_NAME[x] || x)));
      const num = h('input', { inputmode: 'tel', placeholder: '3712 3456' });
      const add = h('button', { type: 'button', class: 'btn', onclick: act(async () => {
        const ref = num.value.replace(/\D/g, '');
        if (ref.length < 8) throw new Error(T3('Write the 8-digit phone number of the account.', 'Ekri 8 chif nimewo kont lan.', 'Écrivez les 8 chiffres du numéro du compte.'));
        const pm = await api('POST', '/payment-methods', { type: type.v, account_name: u.full_name, account_ref: ref });
        me = await api('GET', '/me');
        if (pm.verified === false) toast(T3('Saved. The name must match your ID.', 'Anrejistre. Non an dwe menm ak ID ou.', 'Enregistré. Le nom doit correspondre à votre identité.'));
        st.pm = pm.id; st.pmType = type.v; sSet({ pm: pm.id, pmType: type.v }); route();
      }) }, T3('Add this account', 'Ajoute kont sa a', 'Ajouter ce compte'));
      body.append(card(h('h2', {}, T3('Add the account that receives the gourdes', 'Ajoute kont pou resevwa goud la', 'Ajoutez le compte qui reçoit les gourdes')),
        pms.length ? h('div', {}, h('p', { class: 'mute small' }, T3('Or pick one you already have:', 'Oswa chwazi youn ou genyen deja:', 'Ou choisissez-en un que vous avez déjà :')), list) : null,
        h('div', { class: 'sadd' }, chips,
          h('label', {}, me.user.is_agent ? T3('Agent number or phone number (in your name)', 'Nimewo ajan oswa nimewo telefòn (nan non w)', 'Numéro d\'agent ou de téléphone (à votre nom)') : T3('Phone number of the account (in your name)', 'Nimewo kont lan (nan non w)', 'Numéro du compte (à votre nom)')), num, add),
        h('p', { class: 'mute small' }, T3('For a family member\'s account: ', 'Pou kont yon moun nan fanmi w: ', 'Pour le compte d\'un proche : '),
          h('a', { href: '#linked' }, T3('add an extra account', 'ajoute yon lòt kont', 'ajoutez un compte en plus')), '.')));
    },
    // ---- 3. How many dollars ----
    amount: async () => {
      const inp = h('input', { inputmode: 'decimal', value: st.usd || '100', class: 'sbig' });
      const out = h('div', { class: 'squote' });
      let timer;
      const paint = async () => {
        const v = Number(inp.value);
        if (!(v >= 5)) { out.replaceChildren(h('p', { class: 'mute' }, T3('From 5 dollars.', 'Apati 5 dola.', 'À partir de 5 dollars.'))); return; }
        try {
          const q = await api('GET', '/send/quote?usd=' + v); quote = q;
          out.replaceChildren(...quoteNodes(q, v, PAY_NAME[st.pmType] || 'NatCash'));
        } catch (e) { out.replaceChildren(h('p', { class: 'warn-note' }, e.message)); }
      };
      inp.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(paint, 350); });
      const quick = h('div', { class: 'schips' }, ...[50, 100, 200, 500].map((n) => h('button', { type: 'button', class: 'schip', onclick: () => { inp.value = n; paint(); } }, '$' + n)));
      body.append(card(h('h2', {}, T3('Enter the amount you need to receive in Haiti', 'Antre kantite ou bezwen resevwa Ayiti', 'Entrez le montant à recevoir en Haïti')),
        h('div', { class: 'susd' }, h('span', {}, '$'), inp), quick, out,
        h('button', { type: 'button', class: 'btn big-btn', onclick: act(async () => {
          if (!quote || quote.over_limit) throw new Error(quote && quote.over_limit ? T3('Lower the amount to your limit.', 'Bese kantite a jiska limit ou.', 'Baissez le montant jusqu\'à votre limite.') : T3('Write the dollars.', 'Ekri kantite dola a.', 'Écrivez les dollars.'));
          st.usd = Number(inp.value); sSet({ usd: st.usd });
          show(Number(quote.buy_usdt) > 0 ? 'binance' : 'post');
        }) }, T3('Continue', 'Kontinye', 'Continuer'), ' →')));
      paint();
    },
    // ---- 4. Binance ----
    binance: async () => {
      const q = quote || await getQuote();
      const choice = h('div', { class: 'sbtns' },
        h('a', { class: 'btn big-btn', href: BINANCE_REF, target: '_blank', rel: 'noopener', onclick: () => sSet({ binance: 'new' }) }, T3('Create my Binance account', 'Kreye kont Binance mwen', 'Créer mon compte Binance')),
        h('a', { class: 'btn alt big-btn', href: 'https://www.binance.com/en/buy-sell-crypto', target: '_blank', rel: 'noopener', onclick: () => sSet({ binance: 'have' }) }, T3('I have Binance: open it', 'Mwen gen Binance: louvri l', 'J\'ai Binance : l\'ouvrir')));
      const li = (en, ht, fr) => h('li', {}, T3(en, ht, fr));
      const B = (x) => h('b', { class: 'nt' }, x);
      body.append(card(h('h2', {}, T3(`Exchange $${money(q.total_usd, 2)} into USDT on Binance`, `Echanje $${money(q.total_usd, 2)} an USDT sou Binance`, `Échangez ${money(q.total_usd, 2)} $ en USDT sur Binance`)),
        h('p', { class: 'mute' }, T3('Binance is the cheapest way to change your dollars into USDT with a card.', 'Binance se fason ki pi bon mache pou chanje dola w an USDT ak yon kat.', 'Binance est le moyen le moins cher de changer vos dollars en USDT avec une carte.')),
        choice,
        h('ol', { class: 'wsteps' },
          li('New on Binance: sign up and check your ID there (Binance asks for it).', 'Nouvo sou Binance: enskri epi verifye ID ou la (Binance mande l).', 'Nouveau sur Binance : inscrivez-vous et vérifiez votre identité (Binance le demande).'),
          h('li', {}, T3('In Binance, press ', 'Nan Binance, peze ', 'Dans Binance, appuyez sur '), B('Wallet'), T3(' on top, then ', ' anlè a, epi ', ' en haut, puis '), B('Receive'), '.'),
          h('li', {}, T3('Press ', 'Peze ', 'Appuyez sur '), B('Buy with Card'), '.'),
          h('li', {}, T3('Choose ', 'Chwazi ', 'Choisissez '), B('BNB Smart Chain'), T3(', then press your address.', ', epi peze adrès ou a.', ', puis appuyez sur votre adresse.')),
          h('li', {}, B('Spend'), ': USD ', B('$' + money(q.total_usd, 2)), '. ', B('Receive'), ': USDT. ', T3(`It must show ${q.buy_usdt} USDT or more.`, `Li dwe montre ${q.buy_usdt} USDT oswa plis.`, `Il doit afficher ${q.buy_usdt} USDT ou plus.`)),
          h('li', {}, T3('Press ', 'Peze ', 'Appuyez sur '), B('Connect Route'), T3('. Network must say ', '. Network dwe di ', '. Network doit indiquer '), B('BNB Smart Chain (BEP20)'), T3('. Press ', '. Peze ', '. Appuyez sur '), B('OK'), '.'),
          h('li', {}, T3('Press ', 'Peze ', 'Appuyez sur '), B('Pay with'), T3(', choose ', ', chwazi ', ', choisissez '), B('Apple Pay'), T3(' or ', ' oswa ', ' ou '), B('Card (VISA/Mastercard)'), T3(', then ', ', epi ', ', puis '), B('Confirm'), T3(', then ', ', epi ', ', puis '), B('Continue'), '.'),
          li('The USDT lands in your wallet. Nothing to move, no address to type.', 'USDT a tonbe dirèk nan wallet ou. Pa gen anyen pou deplase, pa gen adrès pou ekri.', 'Les USDT arrivent dans votre wallet. Rien à déplacer, aucune adresse à écrire.'),
          li('Come back here. This page remembers where you stopped.', 'Tounen isit. Paj sa a sonje kote w te rive.', 'Revenez ici. Cette page se souvient de votre étape.')),
        h('button', { type: 'button', class: 'btn big-btn good', onclick: () => show('deposit') }, T3('I have the USDT', 'Mwen gen USDT a', 'J\'ai les USDT'), ' →')));
    },
    // ---- 5. Bring the USDT here ----
    deposit: async () => {
      const q = quote || await getQuote();
      const need = Math.max(0, Number(q.hold_usdt) - Number(q.have_usdt));
      const addr = u.wallet_addr;
      const net = (cfg.chain && cfg.chain.binance) || 'BNB Smart Chain (BEP20)';
      if (!addr) {
        body.append(card(h('h2', {}, T3('Connect your wallet', 'Konekte wallet ou', 'Connectez votre wallet')),
          h('p', {}, T3('The USDT goes from Binance to your own wallet, then into Ayiti P2P. Binance Wallet is the easiest: it is inside the Binance app.',
            'USDT a soti nan Binance al nan pwòp wallet ou, apre sa li antre nan Ayiti P2P. Binance Wallet pi fasil: li anndan aplikasyon Binance lan.',
            'Les USDT vont de Binance à votre propre wallet, puis dans Ayiti P2P. Binance Wallet est le plus simple : il est dans l\'app Binance.')),
          h('button', { type: 'button', class: 'btn big-btn', onclick: () => connectWallet(async () => { me = await api('GET', '/me'); route(); }) }, icon('wallet'), ' ', T3('Connect my wallet', 'Konekte wallet mwen', 'Connecter mon wallet'))));
        return;
      }
      // The deposit is confirmed inside the wallet. This browser has no wallet in it: open the same step inside Binance.
      const inWallet = !!(binanceProvider() || window.ethereum);
      const status = h('div', { class: 'swait' }, h('span', { class: 'livedot' }), ' ', T3('Waiting for the USDT…', 'N ap tann USDT a…', 'En attente des USDT…'));
      const go2 = h('button', { type: 'button', class: 'btn big-btn good', disabled: true }, T3('Put it in my Ayiti P2P account', 'Mete l nan kont Ayiti P2P mwen', 'Le mettre sur mon compte Ayiti P2P'));
      let have = 0, stop = false;
      const check = async () => {
        if (stop || !document.body.contains(status)) return;
        try {
          have = await walletUsdt(addr);
          const ok = have + 1e-9 >= need;
          status.replaceChildren(ok ? h('b', { class: 'sq-pos' }, '✓ ' + T3('Arrived: ', 'Li rive: ', 'Arrivé : ') + have.toFixed(2) + ' USDT')
            : h('span', {}, h('span', { class: 'livedot' }), ' ' + T3('In your wallet: ', 'Nan wallet ou: ', 'Dans votre wallet : ') + have.toFixed(2) + ' / ' + need.toFixed(2) + ' USDT'));
          go2.disabled = !ok;
        } catch (e) { /* try again */ }
        setTimeout(check, 10000);
      };
      go2.onclick = act(async () => {
        go2.disabled = true;
        await api('POST', '/wallet/gas').catch(() => null); // a tiny bit of gas, one time, so the deposit works
        const amt = Math.floor(have * 1e6) / 1e6;
        await chainDeposit('USDT', String(amt));
        stop = true;
        status.replaceChildren(h('span', { class: 'livedot' }), ' ' + T3('Deposit sent. It shows in your account in about a minute…', 'Depo a pati. L ap parèt nan kont ou nan apeprè yon minit…', 'Dépôt envoyé. Il apparaît sur votre compte dans environ une minute…'));
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 6000));
          me = await api('GET', '/me');
          const avail = Number((me.wallet.find((w) => w.asset === 'USDT') || {}).available || 0);
          if (avail + 1e-9 >= Number(q.hold_usdt)) { quote = null; return show('post'); }
        }
        toast(T3('Still on the way. Open this page again in a minute.', 'Li toujou sou wout. Louvri paj la ankò nan yon minit.', 'Toujours en route. Rouvrez la page dans une minute.'));
      });
      // Which wallet is open here? Say it before the button. A wrong wallet is caught here, not after a red error.
      const mine = (walletName(addr) || T3('Your wallet', 'Wallet ou', 'Votre wallet')) + ' ' + shortAddr(addr);
      const wline = h('div', { class: 'swallet' });
      const wrongBox = h('div', { class: 'swrong', hidden: true });
      const showWallet = async () => {
        let p = null;
        try { p = walletProvider(); } catch (e) { p = binanceProvider(); }
        if (!p) return;
        let acc = null;
        try { acc = ((await p.request({ method: 'eth_accounts' })) || [])[0] || null; } catch (e) { /* not connected yet */ }
        const nm = p.isBinance || (window.binancew3w && p === window.binancew3w.ethereum) ? 'Binance Wallet' : p.isMetaMask ? 'MetaMask' : T3('Another wallet', 'Yon lòt wallet', 'Un autre wallet');
        if (!acc) { wline.replaceChildren(T3('Wallet: ', 'Wallet: ', 'Wallet : '), h('b', {}, mine)); return; }
        const linked = sameAddr(addr, acc) || (me.wallets || []).some((w) => sameAddr(w.addr, acc));
        if (linked) { wline.className = 'swallet sq-pos'; wline.replaceChildren('✓ ', T3('Wallet: ', 'Wallet: ', 'Wallet : '), h('b', {}, (walletName(acc) || nm) + ' ' + shortAddr(acc))); return; }
        wline.className = 'swallet warn-txt';
        wline.replaceChildren('✗ ', T3('Wrong wallet', 'Move wallet', 'Mauvais wallet'));
        go2.style.display = 'none';
        wrongBox.hidden = false;
        wrongBox.replaceChildren(
          h('p', {}, T3(`This browser has ${nm} ${shortAddr(acc)}. Your account uses ${mine}.`, `Navigatè sa a gen ${nm} ${shortAddr(acc)}. Kont ou a itilize ${mine}.`, `Ce navigateur a ${nm} ${shortAddr(acc)}. Votre compte utilise ${mine}.`)),
          h('p', {}, h('b', {}, T3('Do this step in Binance Wallet, on your phone.', 'Fè etap sa a nan Binance Wallet, sou telefòn ou.', 'Faites cette étape dans Binance Wallet, sur votre téléphone.'))),
          h('button', { type: 'button', class: 'btn big-btn good', onclick: () => binanceOpen() }, T3('Finish in Binance Wallet', 'Fini nan Binance Wallet', 'Finir dans Binance Wallet')));
      };
      showWallet();
      // A code to scan: Binance fills the address by itself. No typing, no mistake.
      let qrBox = null;
      try { const qr = qrcode(0, 'M'); qr.addData(addr); qr.make();
        qrBox = h('div', { class: 'sqr' }, h('img', { src: qr.createDataURL(6, 12), alt: 'QR' }),
          h('small', {}, T3('Your wallet · ', 'Wallet ou · ', 'Votre wallet · '), h('b', { class: 'nt' }, net)));
      } catch (e) { /* no code: the address below still works */ }
      body.append(card(h('h2', {}, T3('Bring the USDT here', 'Mete USDT a isit', 'Mettez les USDT ici')),
        h('p', {}, T3('Bought in Binance Wallet? The USDT is already in your wallet. Just press the green button.', 'Ou achte nan Binance Wallet? USDT a deja nan wallet ou. Jis peze bouton vèt la.', 'Acheté dans Binance Wallet ? Les USDT sont déjà dans votre wallet. Appuyez sur le bouton vert.')),
        status, inWallet ? wline : null, wrongBox, inWallet ? go2 : h('button', { type: 'button', class: 'btn big-btn good', onclick: () => binanceOpen() }, T3('Finish in Binance Wallet', 'Fini nan Binance Wallet', 'Finir dans Binance Wallet')),
        h('p', { class: 'mute small' }, T3('Your wallet asks you to confirm two times: allow, then confirm. The first time, your wallet gets a tiny bit of gas from us.',
          'Wallet ou ap mande w konfime de fwa: otorize, epi konfime. Premye fwa a, wallet ou jwenn yon ti gaz nan men nou.',
          'Votre wallet demande deux confirmations : autoriser, puis confirmer. La première fois, votre wallet reçoit un peu de gaz de notre part.')),
        h('details', { class: 'sexch' }, h('summary', {}, T3('Other ways: my USDT is in Binance Exchange', 'Lòt fason: USDT mwen nan Binance Exchange', 'Autres façons : mes USDT sont sur Binance Exchange')),
        h('ol', { class: 'wsteps' },
          h('li', {}, T3('In Binance, press ', 'Nan Binance, peze ', 'Dans Binance, appuyez sur '), h('b', {}, 'Assets → USDT → Withdraw'), '.'),
          h('li', {}, T3('Press the scan icon and scan this code. The address fills by itself.', 'Peze ikòn eskane a epi eskane kòd sa a. Adrès la antre poukont li.', 'Appuyez sur l\'icône scanner et scannez ce code. L\'adresse se remplit toute seule.'),
            qrBox,
            h('span', { class: 'mute small' }, T3('On one phone only? Copy it: ', 'Yon sèl telefòn? Kopye l: ', 'Un seul téléphone ? Copiez-la : ')), h('span', { class: 'addr sm' }, h('code', {}, addr), copyBtn(addr))),
          h('li', {}, T3('Network: ', 'Rezo: ', 'Réseau : '), h('b', { class: 'nt' }, net), '. ', h('span', { class: 'warn-txt' }, T3('Only this one.', 'Sèlman sa a.', 'Seulement celui-ci.'))),
          h('li', {}, T3('Amount: ', 'Kantite: ', 'Montant : '), h('b', {}, q.buy_usdt + ' USDT'), '. ' + T3('Confirm.', 'Konfime.', 'Confirmez.'))))));
      check();
    },
    // ---- 6. Send ----
    post: async () => {
      const q = await getQuote();
      const pm = pms.find((p) => p.id === st.pm);
      if (!pm) return show('where');
      if (Number(q.buy_usdt) > 0) {
        body.append(card(h('h2', {}, T3('The USDT is not in your account yet', 'USDT a poko nan kont ou', 'Les USDT ne sont pas encore sur votre compte')),
          h('p', {}, T3(`You have ${q.have_usdt} USDT. You need ${q.hold_usdt}.`, `Ou gen ${q.have_usdt} USDT. Ou bezwen ${q.hold_usdt}.`, `Vous avez ${q.have_usdt} USDT. Il faut ${q.hold_usdt}.`)), next('binance')));
        return;
      }
      const line = (a, b, cls) => h('div', { class: 'sq-line ' + (cls || '') }, h('span', {}, a), h('b', {}, b));
      const acc = PAY_NAME[pm.type] || pm.type;
      // Before publishing: one payment, or faster in parts. The person must pick one.
      let split = null, pubBtn;
      const opt = (val, title, text) => h('button', { type: 'button', class: 'ssplit', 'data-v': String(val), onclick: () => {
        split = val; splitBox.querySelectorAll('.ssplit').forEach((b) => b.classList.toggle('on', b.dataset.v === String(val))); pubBtn.disabled = false; } },
        h('b', {}, title), h('span', {}, text));
      const splitBox = h('div', { class: 'ssplit-box' },
        opt(true, T3('⚡ Fast: in parts', '⚡ Rapid: an plizyè pati', '⚡ Rapide : en plusieurs parts'),
          T3('Several people can pay a part (up to 5 parts). It arrives faster. You confirm each part when it arrives.',
            'Plizyè moun ka peye yon pati (jiska 5 pati). Li rive pi vit. Ou konfime chak pati lè l rive.',
            'Plusieurs personnes peuvent payer une part (jusqu\'à 5 parts). C\'est plus rapide. Vous confirmez chaque part à son arrivée.')),
        opt(false, T3('💯 All at once', '💯 Tout an yon sèl kou', '💯 Tout en une fois'),
          T3('One person pays the whole amount in one payment. It can take a little longer. You confirm once.',
            'Yon sèl moun peye tout kòb la an yon sèl fwa. Li ka pran yon ti tan plis. Ou konfime yon sèl fwa.',
            'Une seule personne paie tout en un seul paiement. Cela peut prendre un peu plus de temps. Vous confirmez une fois.')));
      body.append(card(h('h2', {}, T3('Check and publish', 'Verifye epi pibliye', 'Vérifiez et publiez')),
        line(T3('Receiving account', 'Kont ki ap resevwa', 'Compte qui reçoit'), acc + ' · ' + pm.account_ref),
        line(T3('Name', 'Non', 'Nom'), pm.account_name),
        line(acc + T3(' receives', ' ap resevwa', ' reçoit'), '$' + money(q.usd, 2) + ' (' + money(q.family_htg, 0) + ' ' + T3('gourdes', 'goud', 'gourdes') + ')', 'sq-pos'),
        h('h3', { class: 'ssplit-t' }, T3('How should the gourdes arrive?', 'Kijan ou vle goud yo rive?', 'Comment les gourdes doivent arriver ?')),
        splitBox,
        pubBtn = h('button', { type: 'button', class: 'btn big-btn good', disabled: true, onclick: act(async () => {
          if (split == null) return toast(T3('Pick how the gourdes arrive first.', 'Chwazi kijan goud yo ap rive anvan.', 'Choisissez d\'abord comment les gourdes arrivent.'));
          const ad = await api('POST', '/ads', { side: 'SELL', asset: 'USDT', usd: q.usd, amount: q.post_usdt, payment_method_id: pm.id, pay_type: pm.type, allow_split: split });
          sSet({ step: 'live', ad: ad.id, look: ad.first_look_min || 0 });
          st.ad = ad.id; st.look = ad.first_look_min || 0; show('live');
        }) }, icon('megaphone'), ' ', T3('Publish my ad', 'Pibliye anons mwen', 'Publier mon annonce'))));
    },
    // ---- live ----
    live: async () => {
      const s = sGet();
      body.append(card(h('div', { class: 'sdone' }, h('div', { class: 'kicon' }, '✓'),
        h('h2', {}, T3('Your ad is live', 'Anons ou an liy', 'Votre annonce est en ligne')),
        h('p', {}, s.look ? T3(`Entrepreneurs see it first for ${s.look} minutes, then everyone.`, `Antreprenè yo wè l an premye pandan ${s.look} minit, apre sa tout moun.`, `Les entrepreneurs le voient d'abord pendant ${s.look} minutes, puis tout le monde.`)
          : T3('Everyone can see it now.', 'Tout moun ka wè l kounye a.', 'Tout le monde peut le voir maintenant.')),
        h('p', {}, T3('When someone takes your ad, you get a message. They pay the gourdes to your account. When the gourdes arrive, confirm it in the order. That is all.',
          'Lè yon moun pran anons ou, ou resevwa yon mesaj. Li peye goud yo sou kont ou. Lè goud yo rive, konfime sa nan lòd la. Se tout.',
          'Quand quelqu\'un prend votre annonce, vous recevez un message. Il paie les gourdes sur votre compte. Quand elles arrivent, confirmez-le dans la commande.')),
        h('p', { class: 'mute' }, T3('If you chose parts, each part is its own order. Check the gourdes and confirm each one.',
          'Si w te chwazi an pati, chak pati se yon lòd apa. Verifye goud yo epi konfime chak grenn.',
          'Si vous avez choisi en parts, chaque part est une commande. Vérifiez les gourdes et confirmez chacune.')),
        h('div', { class: 'sbtns' },
          h('button', { type: 'button', class: 'btn', onclick: () => go('ads') }, T3('See my ad', 'Wè anons mwen', 'Voir mon annonce')),
          h('button', { type: 'button', class: 'btn alt', onclick: () => { sClear(); route(); } }, T3('New exchange', 'Nouvo echanj', 'Nouvel échange'))))));
    },
  };
  paintBar();
  await show(cur);
}

// ---------- quick questions after signup ----------
function surveyGate() {
  if (document.querySelector('.survey-gate')) return;
  const u = me.user;
  const co = h('input', { value: u.addr_country || (String(u.phone).startsWith('+509') ? 'Haiti' : ''), placeholder: T3('Country', 'Peyi', 'Pays'), autocomplete: 'country-name' });
  const ci = h('input', { value: u.addr_city || '', placeholder: T3('City', 'Vil', 'Ville'), autocomplete: 'address-level2' });
  let sent = null, withC = null;
  const COS = ['Western Union', 'MoneyGram', 'CAM', 'Unitransfer', 'Remitly', 'Ria', 'Sendwave', 'Boss Revolution', 'Other'];
  const fee = h('input', { inputmode: 'decimal', placeholder: '8' });
  const more = h('div', { class: 'hidden' },
    h('label', {}, T3('Which company?', 'Ki konpayi?', 'Quelle société ?')),
    h('div', { class: 'schips' }, ...COS.map((c) => h('button', { type: 'button', class: 'schip', onclick: (e) => { withC = c; e.currentTarget.parentNode.querySelectorAll('.schip').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } }, c === 'Other' ? T3('Other', 'Lòt', 'Autre') : c))),
    h('label', {}, T3('Fee you usually pay to send 100 dollars', 'Frè ou konn peye pou voye 100 dola', 'Frais payés d\'habitude pour envoyer 100 dollars')),
    h('div', { class: 'susd sm' }, h('span', {}, '$'), fee));
  const yn = h('div', { class: 'schips' }, ...[[true, T3('Yes', 'Wi', 'Oui')], [false, T3('No', 'Non', 'Non')]].map(([v, l]) => h('button', { type: 'button', class: 'schip', onclick: (e) => {
    sent = v; yn.querySelectorAll('.schip').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); more.classList.toggle('hidden', !v); } }, l)));
  // MonCash / NatCash agents: asked from the start. They have an agent number, not a phone number.
  let agent = !!u.is_agent, agNet = u.agent_net || null;
  const agCode = h('input', { value: u.agent_code || '', placeholder: T3('Agent number', 'Nimewo ajan', 'Numéro d\'agent'), inputmode: 'numeric', maxlength: 12 });
  const agNets = h('div', { class: 'schips' }, ...[['MONCASH', 'MonCash'], ['NATCASH', 'NatCash'], ['BOTH', T3('Both', 'Tou de', 'Les deux')]].map(([v, l]) => h('button', { type: 'button', class: 'schip' + (agNet === v ? ' on' : ''), onclick: (e) => { agNet = v; agNets.querySelectorAll('.schip').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } }, l)));
  const agMore = h('div', { class: agent ? '' : 'hidden' }, agNets, h('label', {}, T3('Your agent number', 'Nimewo ajan ou', 'Votre numéro d\'agent')), agCode,
    h('p', { class: 'mute small' }, T3(`Agents with an Entrepreneur account: ${(cfg.bands && cfg.bands.agent_month) || 3} USDT a month. First month free.`, `Ajan ki gen kont Antreprenè: ${(cfg.bands && cfg.bands.agent_month) || 3} USDT pa mwa. Premye mwa a gratis.`, `Agents avec un compte Entrepreneur : ${(cfg.bands && cfg.bands.agent_month) || 3} USDT par mois. Premier mois gratuit.`)));
  const agYn = h('div', { class: 'schips' }, ...[[true, T3('Yes', 'Wi', 'Oui')], [false, T3('No', 'Non', 'Non')]].map(([v, l]) => h('button', { type: 'button', class: 'schip' + (u.survey_ok && agent === v ? ' on' : ''), onclick: (e) => {
    agent = v; agYn.querySelectorAll('.schip').forEach((b) => b.classList.toggle('on', b === e.currentTarget)); agMore.classList.toggle('hidden', !v); } }, l)));
  const back = h('div', { class: 'modal-back survey-gate' });
  back.append(h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
    h('h2', {}, T3('Welcome! A few quick questions', 'Byenveni! Kèk ti kesyon', 'Bienvenue ! Quelques petites questions')),
    h('label', {}, T3('Where do you live?', 'Ki kote ou rete?', 'Où habitez-vous ?')), h('div', { class: 'srow2' }, co, ci),
    h('label', {}, T3('Did you send money to Haiti before?', 'Èske w konn voye lajan Ayiti deja?', 'Avez-vous déjà envoyé de l\'argent en Haïti ?')), yn, more,
    h('div', { class: 'agask' },
      h('b', {}, icon('shield'), ' ', T3('Are you a MonCash or NatCash agent?', 'Èske w se yon ajan MonCash oswa NatCash?', 'Êtes-vous agent MonCash ou NatCash ?')),
      h('p', {}, T3('Agents get more: buy USDT from 135 gourdes, post buy and sell ads, and see offers from abroad first.', 'Ajan yo jwenn plis: achte USDT apati 135 goud, pibliye anons Achte ak Vann, epi wè òf ki soti lòt bò dlo an premye.', 'Les agents ont plus : acheter des USDT à partir de 135 gourdes, publier des annonces, et voir d\'abord les offres de l\'étranger.')),
      agYn, agMore),
    h('div', { class: 'modal-actions' }, h('button', { class: 'btn big-btn', onclick: act(async () => {
      if (sent === null) throw new Error(T3('Answer yes or no.', 'Reponn wi oswa non.', 'Répondez oui ou non.'));
      await api('PUT', '/me/survey', { country: co.value, city: ci.value, sent_before: sent, sent_with: withC, sent_fee_100: fee.value || null, is_agent: agent, agent_net: agNet, agent_code: agCode.value });
      back.remove(); me = await api('GET', '/me'); route();
    }) }, T3('Start', 'Kòmanse', 'Commencer')))));
  document.body.append(back);
}

// The two kinds of agent, side by side: what each one needs and what each one gets. Only agents post Vann / Achte ads.
function agentLevels(mineKind) {
  const min = (cfg.bands && cfg.bands.overseas_min) || 250, am = (cfg.bands && cfg.bands.agent_month) || 3, bm = (cfg.bands && cfg.bands.business_month) || 2;
  const col = (kind, ic, title, sub, need, get) => h('div', { class: 'aglv' + (mineKind === kind ? ' on' : '') },
    h('div', { class: 'aglv-h' }, h('span', { class: 'aglv-ic' }, icon(ic)), h('div', {}, h('b', {}, title), h('small', {}, sub)), mineKind === kind ? h('span', { class: 'aglv-me' }, '✓ ' + T3('You', 'Ou menm', 'Vous')) : null),
    h('span', { class: 'aglv-l' }, T3('What you need', 'Sa ou bezwen', 'Ce qu\'il faut')), h('ul', {}, need.map((x) => h('li', {}, x))),
    h('span', { class: 'aglv-l' }, T3('What you get', 'Sa ou jwenn', 'Ce que vous obtenez')), h('ul', { class: 'get' }, get.map((x) => h('li', {}, x))));
  return h('div', { class: 'aglvs' },
    col('HAITI', 'shield', T3('National Agent', 'Ajan Nasyonal', 'Agent National'), T3('MonCash / NatCash agent in Haiti. You bring the gourdes to the market.', 'Ajan MonCash / NatCash ann Ayiti. Se ou ki pote goud yo nan mache a.', 'Agent MonCash / NatCash en Haïti. Vous apportez les gourdes au marché.'),
      [T3('Your MonCash or NatCash agent number', 'Nimewo ajan MonCash oswa NatCash ou', 'Votre numéro d\'agent MonCash ou NatCash'),
        T3('A document that proves you are an agent', 'Yon dokiman ki pwouve ou se yon ajan', 'Un document qui prouve que vous êtes agent'),
        T3('ID check done', 'Verifikasyon idantite fèt', 'Vérification d\'identité faite'),
        T3(`Entrepreneur account: free the first month, then ${am} USDT a month`, `Kont Antreprenè: gratis premye mwa a, apre sa ${am} USDT pa mwa`, `Compte Entrepreneur : gratuit le premier mois, puis ${am} USDT par mois`)],
      [T3('Buy USDT from 135 gourdes', 'Achte USDT apati 135 goud', 'Acheter des USDT à partir de 135 gourdes'),
        T3('Post your own buy and sell ads', 'Pibliye pwòp anons Achte ak Vann ou', 'Publier vos annonces d\'achat et de vente'),
        T3('See new offers from abroad before everyone', 'Wè nouvo òf ki soti lòt bò dlo anvan tout moun', 'Voir les nouvelles offres de l\'étranger avant tout le monde'),
        T3('Receive gourdes on your agent number', 'Resevwa goud sou nimewo ajan ou', 'Recevoir les gourdes sur votre numéro d\'agent'),
        T3('"National Agent" badge on your page', 'Badj "Ajan Nasyonal" sou paj ou', 'Badge « Agent National » sur votre page')]),
    col('OVERSEAS', 'globe', T3('International Agent', 'Ajan Entènasyonal', 'Agent International'), T3('You live outside Haiti. You bring the USDT to the market.', 'Ou rete andeyò Ayiti. Se ou ki pote USDT a nan mache a.', 'Vous vivez hors d\'Haïti. Vous apportez les USDT au marché.'),
      [T3('You live outside Haiti', 'Ou rete andeyò Ayiti', 'Vous vivez hors d\'Haïti'),
        T3('ID check done', 'Verifikasyon idantite fèt', 'Vérification d\'identité faite'),
        T3('The team approves you before your ads go live', 'Ekip la apwouve w anvan anons ou yo parèt', 'L\'équipe vous approuve avant la mise en ligne de vos annonces'),
        T3(`At least ${min} USDT in your account, all the time`, `Omwen ${min} USDT nan kont ou, tout tan`, `Au moins ${min} USDT sur votre compte, tout le temps`),
        T3(`Entrepreneur account: free the first month, then ${am} USDT a month`, `Kont Antreprenè: gratis premye mwa a, apre sa ${am} USDT pa mwa`, `Compte Entrepreneur : gratuit le premier mois, puis ${am} USDT par mois`)],
      [T3('Post your own sell and buy ads', 'Pibliye pwòp anons Vann ak Achte ou', 'Publier vos annonces de vente et d\'achat'),
        T3('Sell to National Agents who buy every day', 'Vann bay Ajan Nasyonal k ap achte chak jou', 'Vendre aux Agents Nationaux qui achètent chaque jour'),
        T3('Buy USDT from 135 gourdes too', 'Achte USDT apati 135 goud tou', 'Acheter aussi des USDT à partir de 135 gourdes'),
        T3('"International Agent" badge on your page', 'Badj "Ajan Entènasyonal" sou paj ou', 'Badge « Agent International » sur votre page')]));
}

// Apply to be an agent. A National Agent sends the document that proves it; an International Agent
// applies from outside Haiti. Either way the owner decides, and nothing is unlocked before that.
function agentModal() {
  const u = me.user, biz = me.biz || {};
  const abroad = !!(u.addr_country && !/^(haiti|ha[iï]ti|ayiti)$/i.test(String(u.addr_country).trim()));
  let on = !!u.is_agent, net = u.agent_net || null, doc = null;
  const code = h('input', { value: u.agent_code || '', placeholder: T3('Agent number', 'Nimewo ajan', 'Numéro d\'agent'), inputmode: 'numeric', maxlength: 12 });
  const nets = h('div', { class: 'schips' }, ...[['MONCASH', 'MonCash'], ['NATCASH', 'NatCash'], ['BOTH', T3('Both', 'Tou de', 'Les deux')]].map(([v, l]) =>
    h('button', { type: 'button', class: 'schip' + (net === v ? ' on' : ''), onclick: (e) => { net = v; nets.querySelectorAll('.schip').forEach((x) => x.classList.toggle('on', x === e.currentTarget)); } }, l)));
  // The proof: an agent card, a contract, or a photo of the agent screen.
  const file = h('input', { type: 'file', accept: 'image/*,application/pdf', hidden: true });
  const docNote = h('p', { class: 'mute small' }, u.agent_has_doc
    ? T3('A document is already on file. Add a new one only if it changed.', 'Gen yon dokiman deja. Ajoute yon lòt sèlman si li chanje.', 'Un document est déjà au dossier. N\'en ajoutez un que s\'il a changé.')
    : T3('Your agent card, your contract, or a photo of your agent screen.', 'Kat ajan ou, kontra ou, oswa yon foto ekran ajan ou.', 'Votre carte d\'agent, votre contrat, ou une photo de votre écran agent.'));
  const pick = h('button', { type: 'button', class: 'hb-chip strong', onclick: () => file.click() },
    T3('Add the document', 'Ajoute dokiman an', 'Ajouter le document'));
  file.addEventListener('change', () => {
    const f = file.files[0]; if (!f) return;
    if (f.size > 4000000) return toast(T3('Too big. Try a smaller photo.', 'Twò gwo. Eseye yon foto pi piti.', 'Trop gros. Essayez une photo plus petite.'), true);
    const rd = new FileReader();
    rd.onload = () => { doc = rd.result; pick.replaceChildren('✓ ' + (f.name || '').slice(0, 28)); };
    rd.readAsDataURL(f);
  });
  const more = h('div', { class: on ? '' : 'hidden' }, nets,
    h('label', {}, T3('Your agent number', 'Nimewo ajan ou', 'Votre numéro d\'agent')), code,
    h('label', {}, T3('Proof that you are an agent', 'Prèv ou se yon ajan', 'Preuve que vous êtes agent')), file, pick, docNote);
  const yn = h('div', { class: 'schips' }, ...[[true, T3('Yes', 'Wi', 'Oui')], [false, T3('No', 'Non', 'Non')]].map(([v, l]) =>
    h('button', { type: 'button', class: 'schip' + (on === v ? ' on' : ''), onclick: (e) => { on = v; yn.querySelectorAll('.schip').forEach((x) => x.classList.toggle('on', x === e.currentTarget)); more.classList.toggle('hidden', !v); } }, l)));
  const fees = cfg.bands || {};
  const state = biz.agent_status === 'PENDING' ? h('p', { class: 'aglv-state ok' }, T3('Your application is with the team. We tell you as soon as it is decided.', 'Aplikasyon ou nan men ekip la. N ap di w kou yo deside.', 'Votre demande est avec l\'équipe. Nous vous prévenons dès que c\'est décidé.'))
    : biz.agent_status === 'REJECTED' ? h('p', { class: 'aglv-state warn' }, T3('Not approved: ', 'Pa apwouve: ', 'Non approuvé : ') + (biz.agent_note || ''))
      : biz.agent_status === 'APPROVED' ? h('p', { class: 'aglv-state ok' }, '✓ ' + T3('You are an approved agent.', 'Ou se yon ajan apwouve.', 'Vous êtes un agent approuvé.')) : null;
  const apply = async (body) => { await api('PUT', '/me/agent', body); me = await api('GET', '/me'); route(); };
  const actions = [{ label: T3('Send my application', 'Voye aplikasyon m', 'Envoyer ma demande'), run: async () => {
    if (!on && abroad) return apply({ overseas: true, doc: doc || undefined });
    await apply({ is_agent: on, agent_net: net, agent_code: code.value, doc: doc || undefined });
  } }, { label: T3('Cancel', 'Anile', 'Annuler'), cls: 'alt' }];
  modal(T3('Become an agent', 'Vin yon ajan', 'Devenir agent'), h('div', {}, state,
    h('p', { class: 'mute small' }, T3('The team checks every agent by hand before the ads go live.', 'Ekip la tcheke chak ajan alamen anvan anons yo parèt.', 'L\'équipe vérifie chaque agent à la main avant la mise en ligne des annonces.')),
    h('label', {}, T3('Are you a MonCash or NatCash agent?', 'Èske w se yon ajan MonCash oswa NatCash?', 'Êtes-vous agent MonCash ou NatCash ?')), yn, more,
    !on && abroad ? h('p', { class: 'mute small' }, T3(`You live outside Haiti, so you can apply as an International Agent. Keep at least ${fees.overseas_min || 250} USDT in your account.`,
      `Ou rete andeyò Ayiti, kidonk ou ka aplike kòm Ajan Entènasyonal. Kenbe omwen ${fees.overseas_min || 250} USDT nan kont ou.`,
      `Vous vivez hors d'Haïti, vous pouvez donc postuler comme Agent International. Gardez au moins ${fees.overseas_min || 250} USDT sur votre compte.`)) : null,
    h('p', { class: 'mute small' }, T3(`Agent month: ${fees.agent_month || 3} USDT. First month free.`, `Mwa ajan: ${fees.agent_month || 3} USDT. Premye mwa a gratis.`, `Mois agent : ${fees.agent_month || 3} USDT. Premier mois gratuit.`))),
    actions);
}

const agentLink = () => h('button', { type: 'button', class: 'linkbtn', onclick: agentModal },
  (me.biz || {}).agent_status === 'PENDING' ? T3('Agent application: waiting for the team ›', 'Aplikasyon ajan: n ap tann ekip la ›', 'Demande d\'agent : en attente ›')
  : (me.biz || {}).agent_status === 'REJECTED' ? T3('Agent application: not approved ›', 'Aplikasyon ajan: pa apwouve ›', 'Demande d\'agent : non approuvée ›')
  : me.user.is_agent
  ? T3('Agent ', 'Ajan ', 'Agent ') + (me.user.agent_net === 'BOTH' ? 'MonCash + NatCash' : me.user.agent_net === 'MONCASH' ? 'MonCash' : 'NatCash') + ' · ' + me.user.agent_code + ' ›'
  : T3('Are you a MonCash / NatCash agent? ›', 'Ou se yon ajan MonCash / NatCash? ›', 'Agent MonCash / NatCash ? ›'));

// ---------- Entrepreneur account (free; 2 USDT a month, 3 for agents, after the first month and a deal) ----------
function bizCard() {
  const u = me.user, b = me.biz || {};
  const until = (d) => new Date(d).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  if (!b.is) return h('div', { class: 'card bizcard' },
    h('div', { class: 'bz-h' }, h('span', { class: 'bz-ic' }, icon('building')), h('div', {}, h('h2', {}, T3('Entrepreneur account', 'Kont Antreprenè', 'Compte Entrepreneur')),
      h('p', {}, T3('Buy and sell USDT for a living. You see new offers from abroad first, at the best price, and post your own Vann and Achte ads.',
        'Achte ak vann USDT pou w fè lavi w. Ou wè nouvo òf ki soti aletranje an premye, nan pi bon pri, epi ou poste pwòp anons Vann ak Achte ou.',
        'Achetez et vendez des USDT pour en vivre. Vous voyez d\'abord les nouvelles offres de l\'étranger, au meilleur prix, et publiez vos annonces.')))),
    h('p', { class: 'mute' }, T3('Buy and sell ads are for agents. There are two kinds:', 'Anons Achte ak Vann se pou ajan. Gen de kalite:', 'Les annonces d\'achat et de vente sont pour les agents. Il y en a deux sortes :')), agentLevels(null),
    h('ul', { class: 'affsteps' }, h('li', {}, T3('Free to open. First month free.', 'Gratis pou louvri. Premye mwa a gratis.', 'Gratuit à l\'ouverture. Premier mois gratuit.')),
      h('li', {}, T3(`Then ${b.fee || (u.is_agent ? '3' : '2')} USDT a month, only after your first deal, taken automatically from your balance.`, `Apre sa ${b.fee || (u.is_agent ? '3' : '2')} USDT pa mwa, sèlman apre premye zafè w, li retire otomatikman nan balans ou.`, `Ensuite ${b.fee || '2,5'} USDT par mois, seulement après votre première affaire, pris automatiquement sur votre solde.`))),
    h('button', { type: 'button', class: 'btn good', onclick: act(async () => {
      if (u.tier < 1) { toast(T3('Check your ID first.', 'Verifye ID ou anvan.', 'Vérifiez d\'abord votre identité.'), true); return go('profile'); }
      await api('POST', '/me/book', { book: 'ENTREPRENEUR' }); me = await api('GET', '/me'); toast(T3('Your Entrepreneur account is open.', 'Kont Antreprenè w la louvri.', 'Votre compte Entrepreneur est ouvert.')); route();
    }) }, icon('building'), ' ', T3('Open my Entrepreneur account', 'Louvri kont Antreprenè mwen', 'Ouvrir mon compte Entrepreneur')), h('div', { class: 'bz-agent' }, agentLink()));
  const state = b.owes ? h('p', { class: 'warn-note' }, T3(`Your free month is over. The ${b.fee} USDT for the next 30 days is taken by itself from your next purchase.`, `Mwa gratis ou fini. ${b.fee} USDT pou 30 pwochen jou yo ap retire pou kont li nan pwochen acha w.`, `Votre mois gratuit est fini. Les ${b.fee} USDT des 30 prochains jours sont pris tout seuls sur votre prochain achat.`))
    : b.paid_until && new Date(b.paid_until) > new Date() ? h('p', { class: 'mute' }, T3('Paid until ', 'Peye jiska ', 'Payé jusqu\'au ') + until(b.paid_until))
      : h('p', { class: 'mute' }, T3('Free until ', 'Gratis jiska ', 'Gratuit jusqu\'au ') + until(b.free_until) + (b.deals ? '' : T3(' (and until your first deal)', ' (epi jiskaske w fè premye zafè w)', ' (et jusqu\'à votre première affaire)')));
  const howPay = h('p', { class: 'mute small' }, T3(`After the free month and your first deal, ${b.fee} USDT a month is taken automatically from your balance, inside your next purchase. Nothing to do.`,
    `Apre mwa gratis la epi premye zafè w, ${b.fee} USDT pa mwa ap retire otomatikman nan balans ou, nan pwochen acha w. Ou pa bezwen fè anyen.`,
    `Après le mois gratuit et votre première affaire, ${b.fee} USDT par mois sont pris automatiquement sur votre solde, dans votre prochain achat. Rien à faire.`));
  const lvl = b.agent_kind === 'HAITI' ? h('p', { class: 'aglv-state ok' }, '✓ ', T3('You are a National Agent. You can post buy and sell ads.', 'Ou se yon Ajan Nasyonal. Ou ka pibliye anons Achte ak Vann.', 'Vous êtes Agent National. Vous pouvez publier des annonces.'))
    : b.agent_kind === 'OVERSEAS' ? h('p', { class: 'aglv-state ok' }, '✓ ', T3(`You are an International Agent. Keep at least ${b.overseas_min} USDT in your account to post ads.`, `Ou se yon Ajan Entènasyonal. Kenbe omwen ${b.overseas_min} USDT nan kont ou pou w pibliye anons.`, `Vous êtes Agent International. Gardez au moins ${b.overseas_min} USDT sur votre compte pour publier.`))
      : b.agent_status === 'PENDING' ? h('p', { class: 'aglv-state ok' }, T3('Your agent application is with the team. Ads go live as soon as it is approved.', 'Aplikasyon ajan ou nan men ekip la. Anons yo ap parèt kou li apwouve.', 'Votre demande d\'agent est avec l\'équipe. Les annonces seront en ligne dès l\'approbation.'))
        : h('div', { class: 'aglv-state warn' }, h('b', {}, b.agent_status === 'REJECTED'
          ? T3('Not approved: ', 'Pa apwouve: ', 'Non approuvé : ') + (b.agent_note || '')
          : T3('To post buy and sell ads you must be an approved agent.', 'Pou w pibliye anons Achte ak Vann, ou dwe yon ajan apwouve.', 'Pour publier des annonces, vous devez être un agent approuvé.')),
          h('button', { type: 'button', class: 'btn good sm', onclick: agentModal }, T3('Apply to be an agent', 'Aplike pou vin ajan', 'Postuler comme agent')));
  return h('div', { class: 'card bizcard on' }, lvl,
    h('div', { class: 'bz-h' }, h('span', { class: 'bz-ic' }, icon('building')), h('div', {}, h('h2', {}, T3('Entrepreneur', 'Antreprenè', 'Entrepreneur')), state)),
    h('details', { class: 'bz-more' }, h('summary', {}, T3('Profit calculator and monthly fee', 'Kalkilatè benefis ak frè pa mwa', 'Calculateur de bénéfice et frais mensuels')), profitCalc(), howPay), h('div', { class: 'bz-agent' }, agentLink()));
}

// What an Entrepreneur keeps: buy USDT from a send (about 135), sell it on the market (140 to 145).
function profitCalc() {
  const fee = Number(cfg.fee_rate || 0.005), lock = Number(cfg.lock_fee || 0.25);
  const buyP = h('input', { inputmode: 'decimal', value: String((cfg.bands && cfg.bands.sender) || 135) });
  const sellP = h('input', { inputmode: 'decimal', value: '140' });
  const amt = h('input', { inputmode: 'decimal', value: '100' });
  const out = h('div', { class: 'sq-line sq-pos' });
  const paint = () => {
    const n = Number(amt.value) || 0, a = Number(buyP.value) || 0, b = Number(sellP.value) || 0;
    // Buying: you pay n × buy price in gourdes and get n − lock fee USDT. Selling it: the 0.5% sits inside what you lock.
    const canSell = Math.max(0, (n - lock) / (1 + fee));
    const htg = canSell * b - n * a;
    out.replaceChildren(h('span', {}, T3('You keep', 'Ou rete ak', 'Vous gardez')), h('b', {}, money(htg, 0) + ' HTG'));
  };
  [buyP, sellP, amt].forEach((x) => x.addEventListener('input', paint)); paint();
  return h('div', { class: 'pcalc' }, h('b', {}, T3('Profit calculator', 'Kalkilatè benefis', 'Calculateur de bénéfice')),
    h('div', { class: 'pcrow' }, h('label', {}, 'USDT', amt), h('label', {}, T3('Buy at', 'Achte a', 'Acheter à'), buyP), h('label', {}, T3('Sell at', 'Vann a', 'Vendre à'), sellP)),
    out, h('p', { class: 'mute small' }, T3(`The lock fee (${lock} USDT) is the only fee you see. Everything else is inside the number.`, `Frè kadnasman (${lock} USDT) se sèl frè ou wè. Tout lòt bagay deja nan chif la.`, `Les frais de verrouillage (${lock} USDT) sont les seuls que vous voyez. Le reste est déjà compté.`)));
}
