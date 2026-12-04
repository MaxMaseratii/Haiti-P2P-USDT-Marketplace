/* Home page for visitors (logged out). Uses h(), lang, cfg from app.js.
   All text is in English, French and Kreyòl. Kreyòl uses the same words as MonCash and NatCash
   (kont, tranzaksyon, verifye idantite w, kòd OTP, voye lajan). Have a native speaker review before launch. */
const HL = () => (['en', 'fr', 'ht'].includes(lang) ? lang : 'en');
const tx3 = (o) => o[HL()] || o.en;

// ---------- the old way vs the new way ----------
// Agencies shown on the home page. Free for now, built like ad space: `featured` = the big place on top,
// `until` = last day of the place, for when these places are sold. No agent kind is shown: a visitor only needs to know the agency is verified.
// To add one: its account id, its poster in img/agency/, one line about it.
// Every agency poster goes through scripts/poster.py first: the WhatsApp number and the
// agency's own website are blurred out and replaced with "Jwenn yo sou ayitip2p.com". The board
// sends people to the agency's page here, where the money is locked. A phone number sends them
// outside, where nothing protects them.
const AGENCIES = [
  { id: '966ecfdd-9ce3-49fc-a50a-4543a7544c6a', name: 'VastoriaX', img: 'img/agency/vastoriax.jpg', until: null,
    line: { en: 'Buys and sells USDT. Based in Ouanaminthe. Fast answers.', fr: 'Achète et vend des USDT. Basée à Ouanaminthe. Réponses rapides.', ht: 'Achte ak vann USDT. Li baze Wanament. Li reponn rapid.' } },
].filter((a) => !a.until || new Date(a.until) >= new Date());
// Our own posters ride the same board as the agencies. Somebody flipping through to see
// who trades here also learns what the app does, why it is safe, and how to join.
const PROMOS = [
  { img: 'img/promo/gourdes.jpg', go: 'live', ic: 'swap',
    tag: { en: 'What you can do', fr: 'Ce que vous pouvez faire', ht: 'Sa ou ka fè' },
    title: { en: 'Turn dollars into gourdes', fr: 'Transformez vos dollars en gourdes', ht: 'Fè dola w tounen goud' },
    line: { en: 'A verified person buys your USDT. The gourdes land on MonCash, NatCash or in a bank account in Haiti, the same day.',
      fr: 'Une personne vérifiée achète vos USDT. Les gourdes arrivent sur MonCash, NatCash ou sur un compte bancaire en Haïti, le jour même.',
      ht: 'Yon moun verifye achte USDT ou. Goud yo rive sou MonCash, NatCash oswa nan yon kont labank ann Ayiti, menm jou a.' },
    cta: { en: 'See today\'s prices', fr: 'Voir les prix du jour', ht: 'Gade pri jodi a' } },
  { img: 'img/promo/locked.jpg', go: 'rule', ic: 'lock',
    tag: { en: 'Why it is safe', fr: 'Pourquoi c\'est sûr', ht: 'Poukisa li an sekirite' },
    title: { en: 'The seller locks the money first', fr: 'Le vendeur verrouille l\'argent d\'abord', ht: 'Vandè a kadnase lajan an anvan' },
    line: { en: 'Nobody pays before the USDT is locked. If the exchange breaks, the money goes back. We never hold your gourdes.',
      fr: 'Personne ne paie avant que les USDT soient verrouillés. Si l\'échange casse, l\'argent revient. Nous ne gardons jamais vos gourdes.',
      ht: 'Pèsonn pa peye anvan USDT a kadnase. Si echanj lan kase, lajan an tounen. Nou pa janm kenbe goud ou.' },
    cta: { en: 'See how it works', fr: 'Voir comment ça marche', ht: 'Gade kijan li mache' } },
  { img: 'img/promo/agent.jpg', go: 'join', ic: 'building',
    tag: { en: 'Join us', fr: 'Rejoignez-nous', ht: 'Vin jwenn nou' },
    title: { en: 'Become an agent', fr: 'Devenez agent', ht: 'Vin yon ajan' },
    line: { en: 'Buy and sell every day, with your own public page and your prices on the board. The team approves every agent by hand.',
      fr: 'Achetez et vendez chaque jour, avec votre page publique et vos prix sur le tableau. L\'équipe approuve chaque agent à la main.',
      ht: 'Achte ak vann chak jou, ak pwòp paj piblik ou ak pri ou sou tablo a. Ekip la apwouve chak ajan alamen.' },
    cta: { en: 'Open your account', fr: 'Ouvrez votre compte', ht: 'Louvri kont ou' } },
];
// Where a card sends you: the live board at the top, a section further down, or the sign-up form.
const jump = (id) => () => (id === 'live' && typeof goLive === 'function'
  ? goLive()
  : document.getElementById(id === 'live' ? 'market' : id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
// Where Haitians live. Two rows of ten that drift in opposite directions; tapping one shows that country's
// money against the gourde today, so the section answers a real question instead of just listing names.
const PLACES = [
  [{ n: 'New York' }, { n: 'Boston' }, { n: 'Florida' }, { n: 'Atlanta' }, { n: 'New Jersey' }, { n: 'Chicago' },
    { n: 'Montréal', cur: 'CAD' }, { n: 'Toronto', cur: 'CAD' },
    { n: { en: 'France', fr: 'France', ht: 'Lafrans' }, cur: 'EUR' }, { n: 'Guyane', cur: 'EUR' }],
  [{ n: { en: 'Dominican Republic', fr: 'Rép. dominicaine', ht: 'Dominikani' }, cur: 'DOP' },
    { n: 'Bahamas' }, { n: { en: 'Turks and Caicos', fr: 'Turks-et-Caïcos', ht: 'Tiks ak Kayikòs' } },
    { n: { en: 'Jamaica', fr: 'Jamaïque', ht: 'Jamayik' } }, { n: { en: 'Cuba', fr: 'Cuba', ht: 'Kiba' } },
    { n: { en: 'Chile', fr: 'Chili', ht: 'Chili' }, cur: 'CLP' },
    { n: { en: 'Brazil', fr: 'Brésil', ht: 'Brezil' }, cur: 'BRL' },
    { n: { en: 'Mexico', fr: 'Mexique', ht: 'Meksik' }, cur: 'MXN' },
    { n: { en: 'Ecuador', fr: 'Équateur', ht: 'Ekwatè' } }, { n: { en: 'Panama', fr: 'Panama', ht: 'Panama' } }],
];
const placeName = (p) => (typeof p.n === 'string' ? p.n : tx3(p.n));

// The two drifting rows. Tapping a place calls back with it.
function placeRows(onPick) {
  const box = h('div', { class: 'ww-rows' });
  const rows = PLACES.map((list, i) => {
    const chip = (p) => h('button', { type: 'button', class: 'ww-chip', onclick: (e) => {
      box.querySelectorAll('.ww-chip').forEach((c) => c.classList.toggle('on', c.textContent === e.currentTarget.textContent));
      onPick(p);
    } }, placeName(p));
    // The list is drawn twice so the drift loops with no gap.
    return h('div', { class: 'ww-row' + (i ? ' r2' : '') }, list.map(chip), list.map(chip));
  });
  box.replaceChildren(...rows);
  return box;
}

function agencyCard(a) {
  return h('a', { class: 'agx-card', href: '#u/' + a.id },
    h('img', { src: a.img, alt: a.name, loading: 'lazy', decoding: 'async', width: '900', height: '900' }),
    h('div', { class: 'agx-b' },
      h('span', { class: 'agx-tag' }, icon('shield'), ' ', tx3({ en: 'Verified agency', fr: 'Agence vérifiée', ht: 'Ajans verifye' })),
      h('h3', { class: 'nt' }, a.name),
      h('p', {}, tx3(a.line))));
}
// One of our own posters, built like an agency card so the board flips as one thing.
function promoCard(p) {
  return h('button', { type: 'button', class: 'agx-card', onclick: jump(p.go) },
    h('img', { src: p.img, alt: '', loading: 'lazy', decoding: 'async', width: '900', height: '900' }),
    h('div', { class: 'agx-b' },
      h('span', { class: 'agx-tag' }, icon(p.ic), ' ', tx3(p.tag)),
      h('h3', {}, tx3(p.title)),
      h('p', {}, tx3(p.line)),
      h('span', { class: 'btn xbtn' }, tx3(p.cta) + ' →')));
}
// The last card invites the next agency. Free while we grow; the same place can be sold later.
function agencySlot() {
  return h('button', { type: 'button', class: 'agx-card agx-slot', onclick: () => document.getElementById('join')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) },
    h('span', { class: 'agx-slotart' }, icon('building')),
    h('div', { class: 'agx-b' },
      h('span', { class: 'agx-tag' }, tx3({ en: 'Open place', fr: 'Place libre', ht: 'Plas lib' })),
      h('h3', { class: 'nt' }, tx3({ en: 'Your agency here', fr: 'Votre agence ici', ht: 'Ajans ou an isit' })),
      h('p', {}, tx3({ en: 'Free while we grow. Open your account and send us your poster.', fr: 'Gratuit pendant notre croissance. Ouvrez votre compte et envoyez-nous votre affiche.', ht: 'Gratis pandan n ap grandi. Louvri kont ou epi voye afich ou ban nou.' })),
      h('span', { class: 'btn xbtn' }, tx3({ en: 'Get the place', fr: 'Prendre la place', ht: 'Pran plas la' }) + ' →')));
}
// One board. The cards flip by themselves; arrows and dots to drive it by hand.
function agencyBoard() {
  const all = [...AGENCIES.map(agencyCard), ...PROMOS.map(promoCard), agencySlot()];
  const track = h('div', { class: 'agb-track' }, all);
  const dots = h('div', { class: 'agb-dots' });
  let at = 0, timer = null;
  const show = (n) => {
    at = (n + all.length) % all.length;
    track.style.transform = 'translateX(-' + (at * 100) + '%)';
    [...dots.children].forEach((d, k) => d.classList.toggle('on', k === at));
  };
  const restart = () => { clearInterval(timer); if (all.length > 1) timer = setInterval(() => show(at + 1), 7000); };
  const step = (n) => { show(n); restart(); };
  dots.replaceChildren(...all.map((_, k) => h('button', { type: 'button', 'aria-label': String(k + 1), onclick: () => step(k) })));
  const box = h('div', { class: 'agb' + (all.length > 1 ? '' : ' one') },
    h('div', { class: 'agb-win' }, track),
    h('div', { class: 'agb-nav' },
      h('button', { type: 'button', class: 'agb-arrow', 'aria-label': 'Previous', onclick: () => step(at - 1) }, '‹'),
      dots,
      h('button', { type: 'button', class: 'agb-arrow', 'aria-label': 'Next', onclick: () => step(at + 1) }, '›')));
  show(0); restart();
  return box;
}

// Haiti itself, department by department, in the order people recite them. Two places each,
// every one of them real: a Haitian should find their own department and know the picture.
const AYITI = (() => {
  const D = [
    [{ en: 'Ouest', fr: 'Ouest', ht: 'Lwès' },
      ['lwes', { en: 'The Iron Market, Port-au-Prince', fr: 'Le Marché en Fer, Port-au-Prince', ht: 'Mache an Fè, Pòtoprens' }],
      ['lwes2', { en: 'The pines above Kenscoff', fr: 'Les pins au-dessus de Kenscoff', ht: 'Pye bwa pen anwo Kenskòf' }]],
    [{ en: 'Nord', fr: 'Nord', ht: 'Nò' },
      ['no', { en: 'The Citadelle, Milot', fr: 'La Citadelle, Milot', ht: 'Sitadèl la, Milo' }],
      ['no2', { en: 'Sans-Souci Palace, Milot', fr: 'Le Palais Sans-Souci, Milot', ht: 'Palè Sanssouci, Milo' }]],
    [{ en: 'Nord-Est', fr: 'Nord-Est', ht: 'Nòdès' },
      ['nodes', { en: 'The bay at Fort-Liberté', fr: 'La baie de Fort-Liberté', ht: 'Bè Fò Libète a' }],
      ['nodes2', { en: 'The arch and the fountain, Fort-Liberté', fr: 'L\'arc et la fontaine, Fort-Liberté', ht: 'Ak la ak fontèn nan, Fò Libète' }]],
    [{ en: 'Nord-Ouest', fr: 'Nord-Ouest', ht: 'Nòdwès' },
      ['nodwes', { en: 'Tortuga Island', fr: 'L\'Île de la Tortue', ht: 'Latòti' }],
      ['nodwes2', { en: 'The bay at Môle Saint-Nicolas', fr: 'La baie du Môle Saint-Nicolas', ht: 'Bè Mòl Sen Nikola a' }]],
    [{ en: 'Artibonite', fr: 'Artibonite', ht: 'Latibonit' },
      ['latibonit', { en: 'The rice valley', fr: 'La vallée du riz', ht: 'Plenn diri a' }],
      ['latibonit2', { en: 'The square at Gonaïves', fr: 'La place des Gonaïves', ht: 'Plas Gonayiv la' }]],
    [{ en: 'Centre', fr: 'Centre', ht: 'Sant' },
      ['sant', { en: 'Bassin Zim, Hinche', fr: 'Bassin Zim, Hinche', ht: 'Basen Zim, Ench' }],
      ['sant2', { en: 'Lake Péligre', fr: 'Le lac de Péligre', ht: 'Lak Peligr' }]],
    [{ en: 'Grand\'Anse', fr: 'Grand\'Anse', ht: 'Grandans' },
      ['grandans', { en: 'The coast at Jérémie', fr: 'La côte de Jérémie', ht: 'Kòt Jeremi a' }],
      ['grandans2', { en: 'The town of Jérémie', fr: 'La ville de Jérémie', ht: 'Vil Jeremi' }]],
    [{ en: 'Nippes', fr: 'Nippes', ht: 'Nip' },
      ['nip', { en: 'Lake Miragoâne', fr: 'Le lac Miragoâne', ht: 'Lak Miragwàn' }],
      ['nip2', { en: 'Baradères Bay', fr: 'La baie des Baradères', ht: 'Bè Baradè a' }]],
    [{ en: 'Sud', fr: 'Sud', ht: 'Sid' },
      ['sid', { en: 'Île-à-Vache', fr: 'Île-à-Vache', ht: 'Ilavach' }],
      ['sid2', { en: 'Saut-Mathurine, Camp-Perrin', fr: 'Saut-Mathurine, Camp-Perrin', ht: 'So Matirin, Kanperen' }]],
    [{ en: 'Sud-Est', fr: 'Sud-Est', ht: 'Sidès' },
      ['sides', { en: 'Bassin Bleu, Jacmel', fr: 'Bassin Bleu, Jacmel', ht: 'Basen Ble, Jakmèl' }],
      ['sides2', { en: 'The old houses of Jacmel', fr: 'Les vieilles maisons de Jacmel', ht: 'Vye kay Jakmèl yo' }]],
  ];
  // Flatten to one picture per entry, but keep the two of a department next to each other.
  return D.flatMap(([dept, ...shots]) => shots.map(([file, place]) => [file, dept, place]));
})();
// One row, drawn twice so the drift loops with no gap. Still and swipeable on a touch screen.
function ayitiBand() {
  const tile = ([file, dept, place]) => h('figure', { class: 'ayt-tile' },
    h('img', { src: 'img/ayiti/' + file + '.jpg', alt: '', loading: 'lazy', decoding: 'async', width: '900', height: '600' }),
    h('figcaption', {}, h('b', {}, tx3(dept)), h('span', {}, tx3(place))));
  return h('div', { class: 'ayt-rail' }, h('div', { class: 'ayt-row' }, ...AYITI.map(tile), ...AYITI.map(tile)));
}

function oldWay() {
  const C = {
    old: { en: 'The old way', fr: 'Avant', ht: 'Ansyen fason an' },
    oldT: { en: 'Asking in every WhatsApp group', fr: 'Demander dans chaque groupe WhatsApp', ht: 'Mande nan tout gwoup WhatsApp' },
    m1: { en: 'Who has USDT? I need 100.', fr: 'Qui a des USDT ? J\'en veux 100.', ht: 'Kiyès ki gen USDT? M bezwen 100.' },
    m2: { en: 'Me. Send 14,000 HTG MonCash first, then I send.', fr: 'Moi. Envoie 14 000 HTG MonCash d\'abord, j\'envoie après.', ht: 'Mwen. Voye 14 000 goud MonCash anvan, m a voye.' },
    m3: { en: 'Sent ✓✓', fr: 'Envoyé ✓✓', ht: 'M voye l ✓✓' },
    m4: { en: 'Hello? Did you send the USDT?', fr: 'Allô ? Tu as envoyé les USDT ?', ht: 'Alo? Ou voye USDT a?' },
    m5: { en: 'Please answer…', fr: 'Réponds s\'il te plaît…', ht: 'Tanpri reponn…' },
    sys: { en: 'Seen. No answer. Number blocked.', fr: 'Vu. Pas de réponse. Numéro bloqué.', ht: 'Li wè mesaj la. Li pa reponn. Li bloke w.' },
    end: { en: 'Money gone. Nobody to call. Nothing to do.', fr: 'Argent perdu. Personne à appeler.', ht: 'Lajan an ale. Pa gen moun pou rele.' },
    neu: { en: 'With Ayiti P2P', fr: 'Avec Ayiti P2P', ht: 'Ak Ayiti P2P' },
    neuT: { en: 'We lock the crypto before you pay', fr: 'Nous verrouillons la crypto avant que vous payiez', ht: 'Nou kadnase kripto a anvan ou peye' },
    l1: [{ en: 'Real people only. ', fr: 'Que des vraies personnes. ', ht: 'Moun reyèl sèlman. ' }, { en: 'Every seller showed their ID and a video, and confirmed their phone with an OTP code.', fr: 'Chaque vendeur a montré sa pièce d\'identité et une vidéo, et confirmé son téléphone avec un code OTP.', ht: 'Chak vandè montre pyès idantite yo ak yon videyo, epi yo konfime telefòn yo ak yon kòd OTP.' }],
    l2: [{ en: 'The crypto is locked first. ', fr: 'La crypto est verrouillée d\'abord. ', ht: 'Kripto a kadnase anvan. ' }, { en: 'The seller cannot take it back while you pay.', fr: 'Le vendeur ne peut pas la reprendre pendant que vous payez.', ht: 'Vandè a pa ka repran l pandan w ap peye.' }],
    l3: [{ en: 'Unlocked only when the money arrives. ', fr: 'Libérée seulement quand l\'argent arrive. ', ht: 'Nou dekadnase l sèlman lè lajan an rive. ' }, { en: 'The seller confirms they received your gourdes, then the crypto goes to you.', fr: 'Le vendeur confirme avoir reçu vos gourdes, puis la crypto vient à vous.', ht: 'Vandè a konfime li resevwa goud ou yo, epi kripto a ale jwenn ou.' }],
    l4: [{ en: 'A problem? ', fr: 'Un problème ? ', ht: 'Gen pwoblèm? ' }, { en: 'Our team checks the proof and decides. The crypto stays locked until then.', fr: 'Notre équipe vérifie les preuves et décide. La crypto reste verrouillée jusque-là.', ht: 'Ekip nou an gade prèv yo epi deside. Kripto a rete kadnase jiskaske sa fini.' }],
    l5: [{ en: 'Ratings for everyone. ', fr: 'Des notes pour tous. ', ht: 'Tout moun gen nòt. ' }, { en: 'See each trader\'s finished trades and how fast they confirm.', fr: 'Voyez les échanges de chaque personne et sa rapidité.', ht: 'Ou wè konbyen tranzaksyon chak moun fè ak vitès yo.' }],
    neuEnd: { en: 'No more blind trust. No more begging in groups.', fr: 'Fini la confiance aveugle.', ht: 'Pa bezwen fè moun konfyans avèg ankò.' },
  };
  const msg = (who, text, cls = '') => h('div', { class: 'wa ' + cls }, h('b', {}, who), text);
  const li = (pair) => h('li', {}, h('b', {}, tx3(pair[0])), tx3(pair[1]));
  return h('div', { class: 'ow-grid' },
    h('div', { class: 'ow-card bad' }, h('div', { class: 'ow-tag' }, tx3(C.old)), h('h3', {}, tx3(C.oldT)),
      h('div', { class: 'wa-chat' }, msg('You', tx3(C.m1), 'me'), msg('+509 •••• ••••', tx3(C.m2)), msg('You', tx3(C.m3), 'me'), msg('You', tx3(C.m4), 'me'), msg('You', tx3(C.m5), 'me'), h('div', { class: 'wa-sys' }, tx3(C.sys))),
      h('p', { class: 'ow-end' }, tx3(C.end))),
    h('div', { class: 'ow-card good' }, h('div', { class: 'ow-tag' }, tx3(C.neu)), h('h3', {}, tx3(C.neuT)),
      h('ul', { class: 'ow-list' }, li(C.l1), li(C.l2), li(C.l3), li(C.l4), li(C.l5)),
      h('p', { class: 'ow-end ok' }, tx3(C.neuEnd))));
}

// ---------- real screens from the app, in phone frames ----------
function appShots(sec) {
  const L = HL();
  const shot = (name, title, cap) => h('figure', { class: 'ashot' },
    h('div', { class: 'aframe' }, h('img', { src: `img/app/${name}-${L}.jpg`, alt: tx3(title), loading: 'lazy', decoding: 'async', width: '390', height: '844' })),
    h('figcaption', {}, h('b', {}, tx3(title)), h('span', {}, tx3(cap))));
  return sec('screens', { en: 'The app', fr: 'L\'application', ht: 'Aplikasyon an' },
    { en: 'Everything you need to swap crypto, in one place.', fr: 'Tout ce qu\'il faut pour échanger de la crypto, au même endroit.', ht: 'Tout sa ou bezwen pou chanje kripto, yon sèl kote.' },
    { en: 'Ayiti P2P connects buyers and sellers of USDT/USDC. You see the prices, check the people, swap, and follow all your orders in one app.',
      fr: 'Ayiti P2P met en relation les acheteurs et les vendeurs d\'USDT/USDC. Vous voyez les prix, vérifiez les personnes, échangez et suivez toutes vos commandes dans une seule application.',
      ht: 'Ayiti P2P se yon platfòm ki mete achtè ak vandè USDT/USDC an kontak. Ou ka wè pri yo, verifye moun yo, fè echanj epi swiv tout kòmand ou yo nan yon sèl aplikasyon.' },
    h('div', { class: 'ashots' },
      shot('home', { en: 'Your account', fr: 'Votre compte', ht: 'Kont ou' }, { en: 'Balance, buy, sell and transaction history.', fr: 'Solde, achat, vente et historique.', ht: 'Balans, achte, vann ak istwa tranzaksyon.' }),
      shot('market', { en: 'MarketPlace', fr: 'MarketPlace', ht: 'MarketPlace' }, { en: 'The best prices first.', fr: 'Les meilleurs prix d\'abord.', ht: 'Pi bon pri yo an premye.' }),
      shot('order', { en: 'Orders', fr: 'Commandes', ht: 'Kòmand' }, { en: 'Chat, payment and clear steps.', fr: 'Chat, paiement et étapes claires.', ht: 'Chat, peman ak etap tranzaksyon klè.' }),
      shot('id', { en: 'Verification', fr: 'Vérification', ht: 'Verifikasyon' }, { en: 'ID photos and a live video.', fr: 'Photos de la pièce et vidéo en direct.', ht: 'Foto ID ak videyo an dirèk.' })));
}

// Haiti behind the phone. The picture names itself and says where it is, and tapping it
// pushes the phone out of the way so the whole thing can be seen.
function heroBackdrop() {
  const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', width: '900', height: '600' });
  const dept = h('b', {}), place = h('span', {});
  const hint = h('i', {});
  let at = -1, open = false;
  const show = (i) => {
    at = (i + AYITI.length) % AYITI.length;
    const [file, d, pl] = AYITI[at];
    img.src = 'img/ayiti/' + file + '.jpg';
    dept.textContent = tx3(d);
    place.textContent = tx3(pl);
  };
  const toggle = () => {
    open = !open;
    box.classList.toggle('bgfull', open);
    box.closest('.xh-slides')?.classList.toggle('bgfull', open);
    hint.textContent = tx3(open
      ? { en: 'Tap to put the phone back', fr: 'Touchez pour revenir au téléphone', ht: 'Peze pou telefòn nan tounen' }
      : { en: 'Tap to see it whole', fr: 'Touchez pour voir en entier', ht: 'Peze pou wè l nèt' });
  };
  const box = h('div', { class: 'xh-bg' }, img,
    h('div', { class: 'xh-bgcap' }, dept, place, hint));
  // The phone sits on top of the picture, so a click anywhere over the panel opens it —
  // anywhere except the arrows and the dots, which still do their own job.
  box.arm = (panel) => panel.addEventListener('click', (e) => { if (!e.target.closest('button,a')) toggle(); });
  show(0);
  hint.textContent = tx3({ en: 'Tap to see it whole', fr: 'Touchez pour voir en entier', ht: 'Peze pou wè l nèt' });
  box.next = () => show(at + 1);
  return box;
}

// ---------- hero: one idea per slide, swipe left / right ----------
function heroSlides() {
  const L = HL();
  const S = [
    ['market', '1', { en: 'Pick a verified seller', fr: 'Choisissez un vendeur vérifié', ht: 'Chwazi yon vandè verifye' },
      { en: 'Best price first. Every seller showed their ID and a live video.', fr: 'Meilleur prix d\'abord. Chaque vendeur a montré sa pièce et une vidéo.', ht: 'Pi bon pri an premye. Chak vandè montre pyès idantite yo ak yon videyo an dirèk.' }, ['shield', 'ID'], { en: 'seller verified', fr: 'vendeur vérifié', ht: 'vandè verifye' }],
    ['order', '2', { en: 'The crypto is locked before you pay', fr: 'La crypto est verrouillée avant de payer', ht: 'Kripto a kadnase anvan ou peye' },
      { en: 'Then you pay the seller by MonCash, NatCash or bank. The seller cannot take the crypto back.', fr: 'Puis vous payez par MonCash, NatCash ou banque. Le vendeur ne peut pas reprendre la crypto.', ht: 'Apre sa ou peye vandè a pa MonCash, NatCash oswa labank. Vandè a pa ka repran kripto a.' }, ['lock', '20 USDT'], { en: 'locked for you', fr: 'verrouillés pour vous', ht: 'kadnase pou ou' }],
    ['home', '3', { en: 'The money arrives, the crypto is yours', fr: 'L\'argent arrive, la crypto est à vous', ht: 'Lajan an rive, kripto a pou ou' },
      { en: 'The seller confirms and the USDT lands in your account. Like a bank app, in your pocket.', fr: 'Le vendeur confirme et les USDT arrivent sur votre compte. Comme une appli bancaire.', ht: 'Vandè a konfime, epi USDT a tonbe nan kont ou. Tankou yon aplikasyon labank, nan pòch ou.' }, ['bolt', '5 min'], { en: 'released after payment', fr: 'libéré après paiement', ht: 'dekadnase apre peman' }],
    ['profile', '4', { en: 'Check the seller before you buy', fr: 'Vérifiez le vendeur avant d\'acheter', ht: 'Gade vandè a anvan ou achte' },
      { en: 'Real reviews, finished trades, response time and business posters.', fr: 'Vrais avis, échanges terminés, délai de réponse et affiches.', ht: 'Vrè revi, echanj ki fini, tan pou reponn ak afich biznis.' }, ['star', '5.0'], { en: 'from real trades', fr: 'de vrais échanges', ht: 'soti nan vrè echanj' }],
    ['id', '5', { en: 'Your ID, checked inside the app', fr: 'Votre pièce, vérifiée dans l\'appli', ht: 'Pyès ou, verifye nan aplikasyon an' },
      { en: 'Photos and a live video with the app camera. Only our team sees them.', fr: 'Photos et vidéo en direct avec la caméra de l\'appli. Seule notre équipe les voit.', ht: 'Foto ak videyo an dirèk ak kamera aplikasyon an. Se ekip nou an sèlman ki wè yo.' }, ['id', 'ID'], { en: '+ live video', fr: '+ vidéo en direct', ht: '+ videyo an dirèk' }],
  ];
  const track = h('div', { class: 'xs-track', tabindex: '0', 'aria-label': tx3({ en: 'How it works, slide by slide', fr: 'Comment ça marche', ht: 'Kijan li mache, youn apre lòt' }) },
    S.map(([img, n, title, text, chipB, chipS], i) => h('div', { class: 'xs-slide', 'data-i': i },
      h('div', { class: 'xs-phone' }, h('div', { class: 'xphone' }, h('img', { src: `img/app/${img}-${L}.jpg`, alt: tx3(title), loading: i ? 'lazy' : 'eager', ...(i ? {} : { fetchpriority: 'high' }) })),
        h('div', { class: 'xchip' }, h('b', {}, icon(chipB[0]), ' ' + chipB[1]), h('small', {}, tx3(chipS)))),
      h('div', { class: 'xs-cap' }, h('span', { class: 'xs-n' }, n), h('div', {}, h('b', {}, tx3(title)), h('p', {}, tx3(text)))))));
  const bg = heroBackdrop();
  const dots = h('div', { class: 'xs-dots' }, S.map((_, i) => h('button', { type: 'button', 'aria-label': String(i + 1), onclick: () => goTo(i, true) })));
  let cur = 0, timer = null, user = false;
  const goTo = (i, byUser) => { cur = (i + S.length) % S.length; track.scrollTo({ left: cur * track.clientWidth, behavior: 'smooth' }); bg.next(); if (byUser) { user = true; stop(); } };
  const paint = () => [...dots.children].forEach((d, i) => d.classList.toggle('on', i === cur));
  track.addEventListener('scroll', () => { const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth)); if (i !== cur) { cur = i; paint(); } }, { passive: true });
  ['pointerdown', 'touchstart', 'wheel'].forEach((ev) => track.addEventListener(ev, () => { user = true; stop(); }, { passive: true }));
  track.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') goTo(cur + 1, true); if (e.key === 'ArrowLeft') goTo(cur - 1, true); });
  const stop = () => { clearInterval(timer); timer = null; };
  const start = () => { if (user || timer || matchMedia('(prefers-reduced-motion: reduce)').matches) return; timer = setInterval(() => { if (!track.isConnected) return stop(); goTo(cur + 1); }, 5500); };
  paint(); setTimeout(start, 1200);
  const panel = h('div', { class: 'xh-slides' },
    h('div', { class: 'xh-glow' }), bg, track,
    h('div', { class: 'xs-nav' },
      h('button', { type: 'button', class: 'xs-arrow', 'aria-label': '‹', onclick: () => goTo(cur - 1, true) }, '‹'), dots,
      h('button', { type: 'button', class: 'xs-arrow', 'aria-label': '›', onclick: () => goTo(cur + 1, true) }, '›')),
    h('div', { class: 'xs-hint' }, tx3({ en: '← swipe →', fr: '← glissez →', ht: '← glise →' })));
  bg.arm(panel);
  return panel;
}

// ---------- the Live MarketPlace: sellers and buyers, side by side ----------
function liveMarketArt() {
  const L = HL();
  const side = (img, cls, title, text) => h('figure', { class: 'lm-side ' + cls },
    h('div', { class: 'aframe' }, h('img', { src: `img/app/${img}-${L}.jpg`, alt: tx3(title), loading: 'lazy', width: '390', height: '844' })),
    h('figcaption', {}, h('b', {}, tx3(title)), h('span', {}, tx3(text))));
  return h('div', { class: 'lm' },
    side('live-sellers', 'sell', { en: 'Sellers', fr: 'Vendeurs', ht: 'Vandè yo' }, { en: 'You buy USDT: lowest price first', fr: 'Vous achetez des USDT : prix le plus bas d\'abord', ht: 'Ou achte USDT: pi ba pri an premye' }),
    h('div', { class: 'lm-mid' }, h('img', { src: 'img/brand/usdt.png', alt: 'USDT', width: '56', height: '56' }), h('div', { class: 'lm-swap' }, icon('swap')),
      h('div', { class: 'lm-g' }, 'G'), h('small', {}, tx3({ en: 'Live', fr: 'En direct', ht: 'Live' }))),
    side('live-buyers', 'buy', { en: 'Buyers', fr: 'Acheteurs', ht: 'Achtè yo' }, { en: 'You sell USDT: highest price first', fr: 'Vous vendez des USDT : prix le plus haut d\'abord', ht: 'Ou vann USDT: pi wo pri an premye' }));
}

// ---------- page ----------
function homeView(app, loginCard, quickTest, adsBox) {
  const go2 = (id) => () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const sec = (id, kicker, title, sub, ...body) => h('section', { class: 'hsec', id }, h('div', { class: 'hkick' }, tx3(kicker)), h('h2', { class: 'htitle' }, tx3(title)), sub ? h('p', { class: 'hsub' }, tx3(sub)) : null, ...body);
  const feat = (ic, title, text) => h('div', { class: 'feat' }, h('div', { class: 'feat-ic' }, icon(ic)), h('h3', {}, tx3(title)), h('p', {}, tx3(text)));
  const fee = (Number(cfg.fee_rate || 0.005) * 100).toFixed(1);
  const join = { en: 'Create your free account', fr: 'Créez votre compte gratuit', ht: 'Kreye kont ou gratis' };
  const L = HL();

  app.append(...[
    // ---------- 01. the promise ----------
    h('section', { class: 'xhero' },
      h('div', { class: 'xh-in' },
        h('div', { class: 'xh-text' },
          h('div', { class: 'xh-pill' }, tx3({ en: 'Buy USDT/USDC with peace of mind · MonCash · NatCash · Bank transfer', fr: 'Achetez des USDT/USDC en toute tranquillité · MonCash · NatCash · Virement bancaire', ht: 'Achte USDT/USDC ak trankilite · MonCash · NatCash · Transfè bank' })),
          h('h1', {}, tx3({ en: 'Buy and sell USDT fast, ', fr: 'Achetez et vendez des USDT vite, ', ht: 'Achte/Vann USDT rapid, vit ' }), h('em', {}, tx3({ en: 'with full confidence, stress-free.', fr: 'en toute confiance, sans stress.', ht: 'ak tout konfyans, san kè sote.' }))),
          h('p', { class: 'xh-lead' }, tx3({
            en: 'We check that every seller really has the crypto they are selling in their account, so we can lock it. When the buyer chooses how much to buy, we lock that amount in the seller\'s account so it cannot be withdrawn, before the buyer pays for the USDT in gourdes. The buyer pays the seller by MonCash, NatCash or bank and confirms the payment. The seller checks that the money arrived. When everyone has confirmed, Ayiti P2P unlocks the USDT and it goes to the buyer.',
            fr: 'Nous vérifions que chaque vendeur a vraiment sur son compte la crypto qu\'il vend, pour pouvoir la verrouiller. Quand l\'acheteur choisit combien il achète, nous verrouillons ce montant sur le compte du vendeur pour qu\'il ne puisse pas le retirer, avant que l\'acheteur paie les USDT en gourdes. L\'acheteur paie le vendeur par MonCash, NatCash ou banque et confirme le paiement. Le vendeur vérifie que l\'argent est arrivé. Quand tout le monde a confirmé, Ayiti P2P libère les USDT vers l\'acheteur.',
            ht: 'Nou verifye ke chak vandè gen kantite kripto l ap vann lan disponib sou kont li, pou nou ka kadnase l. Lè achtè a chwazi kantite l ap achte a, nou kadnase kantite sa a sou kont vandè a pou l pa ka retire l, anvan achtè a peye USDT a an goud. Achtè a peye vandè a pa MonCash, NatCash oswa labank, epi li konfime li fè peman an. Vandè a verifye peman an rive. Lè tout moun konfime, Ayiti P2P dekadnase USDT a, epi li al jwenn achtè a.' })),
          h('p', { class: 'xh-sat' }, tx3({ en: 'Everyone satisfied, in complete safety.', fr: 'Tout le monde satisfait, en toute sécurité.', ht: 'Tout moun satisfè, an sekirite.' })),
          h('div', { class: 'xh-cta' },
            h('button', { class: 'btn xbtn', onclick: go2('join') }, tx3(join) + ' →'),
            h('button', { class: 'btn xghost', onclick: go2('guide') }, icon('play'), ' ' + tx3({ en: 'See how the process works', fr: 'Voir comment fonctionne le processus', ht: 'Gade kijan pwosesis la mache' }))),
          h('button', { type: 'button', class: 'livebtn xlive', onclick: () => (typeof goLive === 'function' ? goLive() : go2('market')()) }, h('span', { class: 'livedot' }), h('span', {}, 'Live MarketPlace'),
            h('small', {}, tx3({ en: 'See today\'s prices', fr: 'Voir les prix du jour', ht: 'Gade pri jodi a' })))),
        heroSlides())),

    // ---------- 02. how you pay + what protects you ----------
    h('section', { class: 'xstrip' },
      h('div', { class: 'xs-pay' }, h('small', {}, tx3({ en: 'Pay with', fr: 'Payez avec', ht: 'Peye ak' })),
        ...['MONCASH', 'NATCASH'].map((k) => (cfg.pay_logos || {})[k] ? h('img', { src: cfg.pay_logos[k], alt: k }) : h('b', {}, k)),
        ...['sogebank', 'unibank', 'bnc'].map((k) => h('img', { src: `img/bank/${k}-sq.png`, alt: k, class: 'bk' }))),
      h('div', { class: 'xs-trust' },
        [['lock', { en: 'Crypto locked', fr: 'Crypto verrouillée', ht: 'Kripto kadnase' }, { en: 'to protect the buyer against fraud', fr: 'pour protéger l\'acheteur contre la fraude', ht: 'pou pwoteje achtè a kont fwod' }],
          ['id', { en: 'ID + video', fr: 'Pièce + vidéo', ht: 'ID + videyo' }, { en: 'identity check for every user', fr: 'vérification de chaque utilisateur', ht: 'idantifikasyon pou tout itilizatè' }],
          ['headset', { en: 'Customer service', fr: 'Service client', ht: 'Sèvis kliyantèl' }, { en: 'solves problems fast', fr: 'règle les problèmes vite', ht: 'rezoud pwoblèm rapid vit' }]]
          .map(([ic, a, b]) => h('div', {}, h('i', {}, icon(ic)), h('span', {}, h('b', {}, tx3(a)), h('small', {}, tx3(b))))))),

    // ---------- 02b. the guided films, with a voice: buy USDT, or get gourdes in Haiti ----------
    sec('guide', { en: 'Watch and listen', fr: 'Regardez et écoutez', ht: 'Gade epi koute' },
      { en: 'How to do it, step by step.', fr: 'Comment faire, étape par étape.', ht: 'Kijan pou w fè l, etap pa etap.' },
      { en: 'Two short films with a voice. From creating your account to the end. Press the big button to start.',
        fr: 'Deux courts films avec une voix. De la création du compte jusqu\'à la fin. Appuyez sur le grand bouton pour commencer.',
        ht: 'De ti fim ak yon vwa. Depi lè w kreye kont ou jiska lafen. Peze gwo bouton an pou kòmanse.' },
      typeof guideFilm === 'function' ? guideFilm() : null,
      h('div', { style: 'height:22px' }),
      h('div', { class: 'x3' }, [
        ['01', 'user', { en: 'Choose', fr: 'Choisir', ht: 'Chwazi' }, { en: 'A verified seller', fr: 'Un vendeur vérifié', ht: 'Yon vandè verifye' }, { en: 'Pick the best price on the MarketPlace, from a seller whose ID is checked.', fr: 'Choisissez le meilleur prix sur la MarketPlace, chez un vendeur vérifié.', ht: 'Chwazi pi bon pri a nan MarketPlace la, ak yon vandè ki verifye idantite l.' }],
        ['02', 'lock', { en: 'Lock', fr: 'Verrouiller', ht: 'Kadnase' }, { en: 'The crypto is locked', fr: 'La crypto est bloquée', ht: 'Kripto a bloke' }, { en: 'We lock the amount you want in the seller\'s account, before you pay.', fr: 'Nous verrouillons le montant voulu sur le compte du vendeur, avant votre paiement.', ht: 'Nou kadnase kantite ou vle a sou kont vandè a, anvan ou peye.' }],
        ['03', 'check', { en: 'Receive', fr: 'Recevoir', ht: 'Resevwa' }, { en: 'The crypto is released', fr: 'La crypto est libérée', ht: 'Kripto a lage' }, { en: 'You pay, the seller confirms the money arrived, and we unlock the USDT to you.', fr: 'Vous payez, le vendeur confirme la réception, et nous vous libérons les USDT.', ht: 'Ou peye, vandè a konfime lajan an rive, epi nou dekadnase USDT a ba ou.' }],
      ].map(([n, ic, a, b, c]) => h('div', { class: 'x3-card' }, h('div', { class: 'x3-top' }, h('span', { class: 'x3-n' }, n), h('i', {}, icon(ic))), h('h3', {}, tx3(a)), h('b', {}, tx3(b)), h('p', {}, tx3(c))))),
      h('p', { class: 'x3-more' }, h('button', { class: 'btn xbtn', onclick: go2('join') }, tx3(join) + ' →'))),
    // ---------- 02c. the agencies space. Free for now; built like ad space so it can be paid later:
    // one big "featured" place on top, then smaller places, by kind of agent. An empty place invites the next agency. ----------
    sec('agencies', { en: 'On Ayiti P2P', fr: 'Sur Ayiti P2P', ht: 'Sou Ayiti P2P' },
      { en: 'The best agencies exchange here.', fr: 'Les meilleures agences échangent ici.', ht: 'Pi bon ajans yo ap fè echanj isit la.' },
      { en: 'Every agency passed the ID check and has a public page with its prices, its finished exchanges and what customers said. Keep flipping to see what you can do here.',
        fr: 'Chaque agence a passé la vérification d\'identité et possède une page publique avec ses prix, ses échanges terminés et les avis des clients. Continuez pour voir ce que vous pouvez faire ici.',
        ht: 'Chak ajans pase verifikasyon idantite a epi li gen yon paj piblik ak pri yo, echanj yo fini ak sa kliyan yo di. Kontinye vire pou w wè sa ou ka fè isit la.' },
      agencyBoard()),

    // ---------- 03. the app ----------
    appShots(sec),

    // ---------- 04. the problem ----------
    sec('problem', { en: 'The problem we solve', fr: 'Le problème que nous réglons', ht: 'Pwoblèm nou rezoud' },
      { en: 'Stop sending money to people you don\'t know and praying they send the crypto.', fr: 'N\'envoyez plus d\'argent à des inconnus en priant pour recevoir la crypto.', ht: 'Pa voye lajan bay moun ou pa konnen, epi priye pou li voye kripto a.' },
      { en: 'Today, to buy crypto in Haiti you ask in every WhatsApp group, send MonCash first, and hope. Too many people never get their crypto, and the seller stops answering.',
        fr: 'Aujourd\'hui, pour acheter de la crypto en Haïti, on demande dans chaque groupe WhatsApp, on envoie MonCash d\'abord, et on espère. Trop de gens ne reçoivent jamais leur crypto.',
        ht: 'Jodi a, pou achte kripto ann Ayiti, ou mande nan tout gwoup WhatsApp, ou voye MonCash anvan, epi ou espere. Twòp moun pa janm resevwa kripto yo, epi vandè a pa reponn ankò.' },
      filmWhy(), h('div', { style: 'height:20px' }), oldWay(),
      h('div', { class: 'xdiff' }, h('i', {}, icon('shield')), h('div', {},
        h('h3', {}, tx3({ en: 'With Ayiti P2P, things are different.', fr: 'Avec Ayiti P2P, c\'est différent.', ht: 'Ak Ayiti P2P, bagay yo diferan.' })),
        h('p', {}, tx3({ en: 'You don\'t need to trade on WhatsApp, or send money in advance to someone you don\'t know. The seller\'s crypto stays locked while the buyer pays. Every swap follows an order, with proof and clear rules to handle problems.',
          fr: 'Plus besoin d\'échanger sur WhatsApp ni d\'envoyer de l\'argent d\'avance à un inconnu. La crypto du vendeur reste verrouillée pendant que l\'acheteur paie. Chaque échange suit une commande, avec des preuves et des règles claires en cas de problème.',
          ht: 'Ou pa bezwen fè echanj sou WhatsApp, ni voye lajan davans bay yon moun ou pa konnen. Kripto vandè a rete kadnase pandan achtè a ap fè peman an. Chak echanj swiv yon kòmand, epi gen prèv ak règ klè pou jere pwoblèm.' }))))),

    // ---------- 05. the safety message ----------
    h('section', { class: 'xrule', id: 'rule' },
      h('div', { class: 'xr-ic' }, icon('shield')),
      h('div', {},
        h('div', { class: 'xr-kick' }, tx3({ en: 'Safety message', fr: 'Message de sécurité', ht: 'Mesaj sekirite' })),
        h('p', { class: 'xr-intro' }, tx3({ en: 'If someone really has USDT, they can sell it on Ayiti P2P, where the crypto is locked before you pay.', fr: 'Si quelqu\'un a vraiment des USDT, il peut les vendre sur Ayiti P2P, où la crypto est verrouillée avant que vous payiez.', ht: 'Si yon moun gen vrè USDT, li ka vann li sou Ayiti P2P, kote kripto a kadnase anvan ou peye.' })),
        h('h2', {}, tx3({ en: 'Never send your money outside an order.', fr: 'N\'envoyez jamais votre argent hors d\'une commande.', ht: 'Pa janm voye lajan w deyò yon kòmand.' })),
        h('p', {}, tx3({ en: 'If someone asks you to send MonCash, NatCash or bank money on WhatsApp or anywhere else, before an Ayiti P2P order is created and the crypto is locked, don\'t do it.',
          fr: 'Si quelqu\'un vous demande d\'envoyer du MonCash, du NatCash ou de l\'argent par banque sur WhatsApp ou ailleurs, avant qu\'une commande Ayiti P2P soit créée et la crypto verrouillée, ne le faites pas.',
          ht: 'Si yon moun mande w voye MonCash, NatCash oswa lajan labank sou WhatsApp oswa lòt kote, anvan yon kòmand Ayiti P2P fin kreye epi kripto a fin kadnase, pa fè sa.' })),
        h('p', { class: 'xr-final' }, tx3({ en: 'Don\'t let anyone rush you. Never pay outside an order.', fr: 'Ne laissez personne vous presser. Ne payez jamais hors d\'une commande.', ht: 'Pa kite pèsonn prese w. Pa janm peye deyò yon kòmand.' })))),

    // ---------- 07. how we lock the crypto: rules and what if ----------
    sec('lock', { en: 'How we lock the crypto', fr: 'Comment nous verrouillons la crypto', ht: 'Kijan nou kadnase kripto a' },
      { en: 'Both sides are protected. The crypto stays locked until the rules are met.', fr: 'Les deux côtés sont protégés. La crypto reste bloquée tant que les conditions ne sont pas remplies.', ht: 'Toude bò yo pwoteje. Kripto a rete kadnase jiskaske kondisyon yo respekte.' }, null,
      h('div', { class: 'feats' },
        feat('lock', { en: 'The seller\'s crypto is locked', fr: 'La crypto du vendeur est verrouillée', ht: 'Kripto vandè a kadnase' }, { en: 'When a swap starts, we lock the seller\'s USDT. The seller cannot touch it, and neither can you, until the swap ends.', fr: 'Au début de l\'échange, nous verrouillons les USDT du vendeur. Personne n\'y touche jusqu\'à la fin.', ht: 'Lè yon echanj kòmanse, nou kadnase USDT vandè a. Ni vandè a, ni ou menm pa ka manyen l jiskaske echanj lan fini.' }),
        feat('send', { en: 'You pay the seller directly', fr: 'Vous payez le vendeur directement', ht: 'Ou peye vandè a dirèk' }, { en: 'Gourdes go straight from your MonCash, NatCash or bank to the seller. We never hold gourdes.', fr: 'Les gourdes vont directement de votre MonCash, NatCash ou banque au vendeur. Nous ne gardons jamais de gourdes.', ht: 'Goud yo soti nan MonCash, NatCash oswa labank ou dirèk bay vandè a. Nou pa janm kenbe goud.' }),
        feat('check', { en: 'Both confirm, then we unlock', fr: 'Les deux confirment, puis on libère', ht: 'Toude konfime, epi nou dekadnase' }, { en: 'You confirm you sent it. The seller confirms it arrived. Then the USDT is unlocked and goes to your wallet.', fr: 'Vous confirmez l\'envoi. Le vendeur confirme la réception. Puis les USDT sont libérés vers votre portefeuille.', ht: 'Ou konfime ou voye l. Vandè a konfime li rive. Epi USDT a dekadnase, li ale sou kont ou.' }),
        feat('clock', { en: 'A time limit for each step', fr: 'Un délai pour chaque étape', ht: 'Gen tan pou chak etap' }, { en: 'Every step has a clock. A clock never unlocks crypto to anyone by itself.', fr: 'Chaque étape a un délai. Un délai ne libère jamais la crypto tout seul.', ht: 'Chak etap gen yon tan. Tan an pa janm dekadnase kripto bay pèsonn pou kont li.' }),
        feat('receipt', { en: 'Proof, not promises', fr: 'Des preuves, pas des promesses', ht: 'Prèv, pa pwomès' }, { en: 'Chat, payment code and receipts stay in the order. In a dispute, both sides upload proof and our team decides.', fr: 'Chat, code et reçus restent dans la commande. En litige, l\'équipe décide sur preuves.', ht: 'Chat, kòd peman ak resi yo rete nan kòmand lan. Si gen diskisyon, toude bò voye prèv, epi ekip la deside.' }),
        feat('ban', { en: 'Scammers get banned', fr: 'Les arnaqueurs sont bannis', ht: 'Vòlè yo bloke' }, { en: 'Fake proof or no-shows bring strikes and bans. Banned phones, names and accounts cannot come back.', fr: 'Fausses preuves ou absences : avertissements et bannissement.', ht: 'Fo prèv oswa moun ki disparèt jwenn sanksyon epi yo bloke. Telefòn, non ak kont ki bloke pa ka tounen.' }))),

    // ---------- 09. the live market ----------
    sec('market', { en: 'Ayiti P2P - Live MarketPlace', fr: 'Ayiti P2P - Live MarketPlace', ht: 'Ayiti P2P - Live MarketPlace' },
      { en: 'See the prices. Choose the seller. Swap.', fr: 'Voyez les prix. Choisissez le vendeur. Échangez.', ht: 'Gade pri yo. Chwazi vandè a. Fè echanj lan.' },
      { en: 'Live exchange rate, in gourdes (HTG) for 1 USDT. Sellers: lowest price first. Buyers: highest price first. Every trader is verified, with the amount available and how to pay.',
        fr: 'Taux de change en direct, en gourdes (HTG) pour 1 USDT. Vendeurs : prix le plus bas d\'abord. Acheteurs : prix le plus haut d\'abord. Chaque personne est vérifiée, avec le montant disponible et les moyens de paiement.',
        ht: 'To dechanj live, an goud (HTG) pou 1 USDT. Vandè yo: pi ba pri an premye. Achtè yo: pi wo pri an premye. Chak moun verifye, ak kantite ki disponib ak fason pou peye.' },
      liveMarketArt(), adsBox),

    // ---------- 10. check the seller before you buy ----------
    sec('trust', { en: 'Check the seller before you buy', fr: 'Vérifiez le vendeur avant d\'acheter', ht: 'Gade vandè a anvan ou achte' },
      { en: 'Know who you are trading with.', fr: 'Sachez avec qui vous échangez.', ht: 'Konnen ak kiyès w ap fè echanj.' },
      { en: 'Every seller has a public page you can open before any order.', fr: 'Chaque vendeur a une page publique à consulter avant toute commande.', ht: 'Chak vandè gen yon paj piblik ou ka gade anvan nenpòt kòmand.' },
      h('div', { class: 'xbiz' },
        h('div', { class: 'xbiz-list' }, [
          ['shield', { en: 'ID verified', fr: 'Identité vérifiée', ht: 'ID verifye' }, { en: 'Photo ID and a live video, checked before the first trade.', fr: 'Pièce d\'identité et vidéo, vérifiées avant le premier échange.', ht: 'Foto ID ak yon videyo an dirèk, verifye anvan premye echanj lan.' }],
          ['check', { en: 'Trades done', fr: 'Échanges terminés', ht: 'Echanj ki fini' }, { en: 'How many swaps they finished, and what share they completed.', fr: 'Combien d\'échanges terminés, et quelle part réussie.', ht: 'Konbyen echanj li fini, ak ki pousantaj li konplete.' }],
          ['star', { en: 'Rating and customer feedback', fr: 'Note et avis des clients', ht: 'Nòt ak feedback kliyan yo' }, { en: 'Only people who finished a trade with them can leave a review.', fr: 'Seules les personnes ayant fini un échange peuvent noter.', ht: 'Se sèlman moun ki fin fè yon echanj avè l ki ka ba l nòt.' }],
          ['clock', { en: 'Response and release time', fr: 'Délai de réponse et de libération', ht: 'Tan pou reponn ak dekadnase' }, { en: 'How fast they usually answer and unlock the crypto.', fr: 'À quelle vitesse ils répondent et libèrent la crypto.', ht: 'Konbyen tan li pran anjeneral pou reponn ak dekadnase kripto a.' }],
          ['building', { en: 'Commercial Seller badge', fr: 'Badge Vendeur commercial', ht: 'Badj Vandè Komèsyal' }, { en: 'For businesses checked by our team.', fr: 'Pour les commerces vérifiés par notre équipe.', ht: 'Pou biznis ekip nou an verifye.' }],
        ].map(([ic, t1, t2]) => h('div', { class: 'xbiz-item' }, h('span', {}, icon(ic)), h('div', {}, h('b', {}, tx3(t1)), h('p', {}, tx3(t2)))))),
        h('div', { class: 'aframe xbiz-shot' }, h('img', { src: `img/app/profile-${L}.jpg`, alt: '', loading: 'lazy', width: '390', height: '844' })))),

    // ---------- 11. for sellers: personal sellers and Commercial Sellers ----------
    sec('sellers', { en: 'For sellers', fr: 'Pour les vendeurs', ht: 'Pou vandè yo' }, { en: 'Your business, in a real shop window.', fr: 'Votre commerce, dans une vraie vitrine.', ht: 'Biznis ou, nan yon vrè vitrin.' },
      { en: 'Every seller can build a beautiful, trusted profile for their business: your posters, a profile photo and a cover photo, where you are, how fast you answer, and the badges you get for good service.', fr: 'Chaque vendeur peut créer un beau profil de confiance pour son commerce : affiches, photo de profil et de couverture, où vous êtes, votre délai de réponse, et les badges reçus pour un bon service.', ht: 'Tout vandè ka kreye yon bèl pwofil konfyans pou biznis yo. Mete afich ou, foto pwofil ak foto kouvèti, kote w ap viv, tan ou pran pou reponn, ak badj ou resevwa pou bon sèvis.' },
      h('div', { class: 'types' }, [
        ['users', { en: 'Buyers', fr: 'Acheteurs', ht: 'Achtè' }, { en: 'Buy USDT/USDC from verified sellers. Pay by MonCash, NatCash or bank.', fr: 'Achetez des USDT/USDC à des vendeurs vérifiés. Payez par MonCash, NatCash ou banque.', ht: 'Achte USDT/USDC nan men vandè verifye. Peye pa MonCash, NatCash oswa labank.' }],
        ['user', { en: 'Sellers', fr: 'Vendeurs', ht: 'Vandè' }, { en: 'Any verified account can sell: post an ad, set your price and how you get paid.', fr: 'Tout compte vérifié peut vendre : publiez une annonce, fixez votre prix et vos moyens de paiement.', ht: 'Nenpòt kont verifye ka vann: mete yon anons, chwazi pri w ak fason yo ka peye w.' }],
        ['building', { en: 'Commercial Sellers', fr: 'Vendeurs commerciaux', ht: 'Vandè Komèsyal' }, { en: 'For businesses: your business name and the Commercial Seller badge on the MarketPlace, after our team checks the business.', fr: 'Pour les commerces : votre nom commercial et le badge Vendeur commercial, après vérification par notre équipe.', ht: 'Pou biznis yo: non biznis ou ak badj Vandè Komèsyal sou MarketPlace la, apre ekip nou an verifye biznis la.' }],
      ].map(([ic, a, b], i) => h('div', { class: 'type' + (i === 2 ? ' pro' : '') }, h('i', {}, icon(ic)), h('h3', {}, tx3(a)), h('p', {}, tx3(b)))))),

    // ---------- 12. from anywhere ----------
    sec('anywhere', { en: 'From anywhere in the world', fr: 'De partout dans le monde', ht: 'Nenpòt kote sou latè' },
      { en: 'Your dollars become gourdes at the best price: the official central bank rate.',
        fr: 'Vos dollars deviennent des gourdes au meilleur prix : le taux officiel de la banque centrale.',
        ht: 'Dola ou transfòme an goud a meyè pri: pri ofisyèl bank santral la.' },
      { en: 'You pay 100 dollars, the family receives 100 dollars in gourdes, at the central bank rate of the day.',
        fr: 'Vous payez 100 dollars, la famille reçoit 100 dollars en gourdes, au taux de la banque centrale du jour.',
        ht: 'Ou peye 100 dola, fanmi an resevwa 100 dola an goud, nan pri bank santral la jou sa a.' },
      (() => {
        const step1 = h('b', {}, tx3({ en: 'You hold USDT', fr: 'Vous avez des USDT', ht: 'Ou gen USDT' }));
        const step1sub = h('small', {}, tx3({ en: 'Any country, any phone', fr: 'Tout pays, tout téléphone', ht: 'Nenpòt peyi, nenpòt telefòn' }));
        const rate = h('p', { class: 'ww-rate' }, tx3({ en: 'Tap a place to see its money against the gourde today.', fr: 'Touchez un lieu pour voir sa monnaie face à la gourde aujourd\'hui.', ht: 'Peze yon kote pou wè lajan li fas ak goud jodi a.' }));
        let board = null;
        api('GET', '/rates').then((b) => { board = b; }).catch(() => {});
        const pick = (p) => {
          const nm = placeName(p);
          step1.textContent = tx3({ en: 'You hold USDT in ' + nm, fr: 'Vous avez des USDT à ' + nm, ht: 'Ou gen USDT nan ' + nm });
          step1sub.textContent = tx3({ en: 'The gourdes land in Haiti the same day', fr: 'Les gourdes arrivent en Haïti le jour même', ht: 'Goud yo rive ann Ayiti menm jou a' });
          const row = board && p.cur && (board.rows || []).find((r) => r.code === p.cur);
          const bank = board ? board.usd : (cfg.bands && cfg.bands.bank);
          // Some money is worth less than a gourde each, so show a round thousand instead of "0.14".
          const mult = row.htg < 1 ? 1000 : 1, unit = money(mult, 0) + ' ' + row.code, val = money(row.htg * mult, 2);
          if (row) rate.textContent = tx3({
            en: `From ${nm}: ${unit} = ${val} gourdes today. 1 US dollar = ${money(bank, 2)} gourdes.`,
            fr: `Depuis ${nm} : ${unit} = ${val} gourdes aujourd'hui. 1 dollar US = ${money(bank, 2)} gourdes.`,
            ht: `Soti ${nm}: ${unit} = ${val} goud jodi a. 1 dola ameriken = ${money(bank, 2)} goud.` });
          else if (bank) rate.textContent = tx3({
            en: `From ${nm}: 1 US dollar = ${money(bank, 2)} gourdes today, the central bank rate.`,
            fr: `Depuis ${nm} : 1 dollar US = ${money(bank, 2)} gourdes aujourd'hui, le taux de la banque centrale.`,
            ht: `Soti ${nm}: 1 dola ameriken = ${money(bank, 2)} goud jodi a, pri bank santral la.` });
        };
        return h('div', { class: 'ww' },
          h('div', { class: 'ww-flow' }, [
            ['send', null, null],
            ['lock', { en: 'It gets locked', fr: 'Ils sont verrouillés', ht: 'Li kadnase' },
              { en: 'Nobody can run off with it. If the exchange breaks, it comes back to you.', fr: 'Personne ne peut partir avec. Si l\'échange casse, ils vous reviennent.', ht: 'Pèsonn pa ka sove avè l. Si echanj lan kase, li tounen ba ou.' }],
            ['coins', { en: 'Gourdes land', fr: 'Les gourdes arrivent', ht: 'Goud yo rive' }, { en: 'MonCash, NatCash or bank', fr: 'MonCash, NatCash ou banque', ht: 'MonCash, NatCash oswa labank' }],
          ].map(([ic, a1, b1], i) => h('div', { class: 'ww-node' },
            h('span', { class: 'ww-ic' }, icon(ic)),
            a1 ? h('b', {}, tx3(a1)) : step1, b1 ? h('small', {}, tx3(b1)) : step1sub,
            h('span', { class: 'ww-n' }, String(i + 1))))),
          placeRows(pick), rate);
      })(),
      h('div', { class: 'ww-facts' }, [
        [{ en: 'One ID check', fr: 'Une seule vérification', ht: 'Yon sèl verifikasyon' },
          { en: 'Any country, any phone number. The same check for everyone, except countries under sanctions.', fr: 'Tout pays, tout numéro. La même vérification pour tous, sauf les pays sous sanctions.', ht: 'Nenpòt peyi, nenpòt nimewo. Menm verifikasyon pou tout moun, sof peyi ki anba sanksyon.' }],
        [{ en: 'Your account, or family', fr: 'Votre compte, ou la famille', ht: 'Kont ou, oswa fanmi' },
          { en: 'The gourdes arrive in your own Haitian account, or a relative\'s, if they are verified here and agree.', fr: 'Les gourdes arrivent sur votre compte haïtien, ou celui d\'un proche vérifié ici et d\'accord.', ht: 'Goud yo rive nan pwòp kont ayisyen ou, oswa pou yon fanmi ki verifye isit la epi ki dakò.' }],
        [{ en: 'We never hold gourdes', fr: 'Nous ne gardons jamais de gourdes', ht: 'Nou pa janm kenbe goud' },
          { en: 'Your USDT stays locked until the gourdes land. The money never passes through us.', fr: 'Vos USDT restent verrouillés jusqu\'à l\'arrivée des gourdes. L\'argent ne passe jamais par nous.', ht: 'USDT ou rete kadnase jiskaske goud yo rive. Lajan an pa janm pase nan men nou.' }],
      ].map(([t1, t2]) => h('div', { class: 'ww-fact' }, h('b', {}, tx3(t1)), h('p', {}, tx3(t2)))))),
    // ---------- 12b. Haiti, the reason any of this exists ----------
    h('section', { class: 'ayt' },
      h('div', { class: 'ayt-head' },
        h('div', { class: 'hkick' }, 'Ayiti'),
        h('h2', { class: 'htitle' }, tx3({ en: 'Ten departments. One country.', fr: 'Dix départements. Un seul pays.', ht: 'Dis depatman. Yon sèl peyi.' })),
        h('p', {}, tx3({ en: 'Wherever your people are, the gourdes reach them. Every exchange here ends in somebody\'s hand in Haiti.', fr: 'Où que soient les vôtres, les gourdes arrivent. Chaque échange ici finit dans la main de quelqu\'un en Haïti.', ht: 'Nenpòt kote moun ou yo ye, goud yo rive jwenn yo. Chak echanj isit la fini nan men yon moun ann Ayiti.' }))),
      ayitiBand()),

    // ---------- 13. create your account ----------
    h('section', { class: 'xjoin', id: 'join' },
      h('div', { class: 'xj-why' },
        h('div', { class: 'hkick' }, tx3({ en: 'Free · 3 minutes to start', fr: 'Gratuit · 3 minutes pour commencer', ht: 'Gratis · 3 minit pou kòmanse' })),
        h('h2', { class: 'htitle' }, tx3({ en: 'Ready for your first swap?', fr: 'Prêt pour votre premier échange ?', ht: 'Pare pou fè premye echanj ou?' })),
        h('ul', { class: 'xj-list' },
          h('li', {}, h('b', {}, '1'), h('span', {}, tx3({ en: 'Enter your phone, your email and a password.', fr: 'Entrez votre téléphone, votre e-mail et un mot de passe.', ht: 'Antre telefòn ou, imèl ou ak yon modpas.' }))),
          h('li', {}, h('b', {}, '2'), h('span', {}, tx3({ en: 'Verify your identity with a photo of your ID and a live video.', fr: 'Vérifiez votre identité avec une photo de votre pièce et une vidéo en direct.', ht: 'Verifye idantite w ak yon foto ID ak yon videyo an dirèk.' }))),
          h('li', {}, h('b', {}, '3'), h('span', {}, tx3({ en: 'Start buying or selling with other verified users.', fr: 'Commencez à acheter ou vendre avec d\'autres utilisateurs vérifiés.', ht: 'Kòmanse achte oswa vann ak lòt itilizatè verifye.' })))),
        h('p', { class: 'xj-note' }, icon('shield'), ' ', tx3({ en: 'Only our team can see your verification documents, under our access and data protection rules.', fr: 'Seule notre équipe peut voir vos documents, selon nos règles d\'accès et de protection des données.', ht: 'Se ekip nou an sèlman ki ka wè dokiman verifikasyon ou yo, dapre règleman aksè ak pwoteksyon done nou yo.' }))),
      h('div', { class: 'xj-card' }, loginCard)),
    quickTest,

    // ---------- 14. questions ----------
    sec('faq', { en: 'Questions', fr: 'Questions', ht: 'Kesyon' }, { en: 'Good to know', fr: 'Bon à savoir', ht: 'Bon pou w konnen' }, null,
      h('div', { class: 'faq' }, [
        [{ en: 'What is USDT?', fr: 'C\'est quoi l\'USDT ?', ht: 'Kisa USDT ye?' }, { en: 'USDT is a digital dollar. 1 USDT is made to stay worth about 1 US dollar. You can keep it, send it anywhere, or swap it for gourdes.', fr: 'L\'USDT est un dollar numérique. 1 USDT vaut environ 1 dollar américain.', ht: 'USDT se yon dola dijital. 1 USDT fèt pou vo apeprè 1 dola ameriken. Ou ka kenbe l, voye l nenpòt kote, oswa chanje l pou goud.' }],
        [{ en: 'How much does it cost to buy or sell USDT?', fr: 'Quels sont les frais pour acheter ou vendre ?', ht: 'Ki frè pou achte oswa vann USDT?' }, { en: `Signing up is free. Sellers pay ${fee}% per swap. That is Ayiti P2P's fee. Buyers pay the real network cost to lock the order, usually a few cents. Taking crypto out costs the real network cost too, and the amount is shown before you confirm. A trader's profit is the difference in price.`, fr: `Inscription gratuite. Les vendeurs paient ${fee} % par échange. C'est les frais d'Ayiti P2P. Les acheteurs paient le vrai coût du réseau pour verrouiller, en général quelques centimes. Un retrait coûte aussi le vrai coût du réseau, affiché avant de confirmer. Le gain d'un commerçant est la différence de prix.`, ht: `Enskri gratis. Vandè yo peye ${fee}% sou chak echanj. Se frè Ayiti P2P. Achtè yo peye vrè pri rezo a pou kadnase, anjeneral kèk santim. Retire kripto koute vrè pri rezo a tou, epi kantite a parèt anvan ou konfime. Benefis yon komèsan se diferans pri a.` }],
        [{ en: 'Do you hold my gourdes?', fr: 'Gardez-vous mes gourdes ?', ht: 'Èske nou kenbe goud mwen?' }, { en: 'No. Gourdes always go directly between the two people. We only lock the crypto during a swap.', fr: 'Non. Les gourdes vont directement d\'une personne à l\'autre. Nous verrouillons seulement la crypto.', ht: 'Non. Goud yo toujou ale dirèk ant de moun yo. Nou sèlman kadnase kripto a pandan echanj lan.' }],
        [{ en: 'I sent the money but the seller does not confirm?', fr: 'J\'ai envoyé l\'argent mais le vendeur ne confirme pas ?', ht: 'E si mwen voye lajan men vandè a pa konfime?' }, { en: 'The crypto stays locked. If the seller does not answer in time, a dispute opens by itself. Upload your receipt. Our team checks it and, if you paid, unlocks the crypto to you.', fr: 'La crypto reste verrouillée. Si le vendeur ne répond pas à temps, un litige s\'ouvre tout seul. Envoyez votre reçu : l\'équipe vérifie et, si vous avez payé, vous libère la crypto.', ht: 'Kripto a rete kadnase. Si vandè a pa reponn atan, yon diskisyon louvri pou kont li. Voye resi w. Ekip la tcheke, epi si ou te peye, li dekadnase kripto a ba ou.' }],
        [{ en: 'What if a payment is late?', fr: 'Et si un paiement est en retard ?', ht: 'Ki sa k rive si gen yon peman ki pran reta?' }, { en: 'It happens: MonCash, NatCash or a bank can be slow, or send the money back. The seller can give more time, and the crypto stays locked. Keep your SMS receipt and transaction number. If the money never arrives, open a dispute.', fr: 'Cela arrive : MonCash, NatCash ou une banque peut être lent ou renvoyer l\'argent. Le vendeur peut donner plus de temps, la crypto reste verrouillée. Gardez votre reçu SMS.', ht: 'Sa rive: pafwa MonCash, NatCash oswa yon bank lan, oswa li retounen lajan an. Vandè a ka bay plis tan, epi kripto a rete kadnase. Kenbe resi SMS ou ak nimewo tranzaksyon an. Si lajan an pa janm rive, louvri yon diskisyon.' }],
        [{ en: 'Who settles a dispute?', fr: 'Qui règle un litige ?', ht: 'Kiyès ki rezoud yon diskisyon?' }, { en: 'The Ayiti P2P team, based on the proof from both sides. Big orders need two team members to agree.', fr: 'L\'équipe Ayiti P2P, sur les preuves des deux côtés. Les grosses commandes demandent l\'accord de deux membres.', ht: 'Ekip Ayiti P2P la, dapre prèv toude bò yo. Gwo kòmand bezwen de manm ekip la dakò.' }],
        [{ en: 'Can Ayiti P2P cancel a swap?', fr: 'Ayiti P2P peut-il annuler un échange ?', ht: 'Èske Ayiti P2P ka anile yon tranzaksyon?' }, { en: 'Not after the buyer has paid. Then only a dispute decision can move the crypto.', fr: 'Pas après le paiement de l\'acheteur. Ensuite, seule une décision de litige peut déplacer la crypto.', ht: 'Pa apre achtè a fin peye. Apre sa, se sèlman yon desizyon diskisyon ki ka deplase kripto a.' }],
        [{ en: 'Can I use someone else\'s MonCash or NatCash account?', fr: 'Puis-je utiliser le MonCash ou NatCash de quelqu\'un d\'autre ?', ht: 'Èske mwen ka itilize kont MonCash oswa NatCash yon lòt moun?' }, { en: 'Only if that person also has a verified Ayiti P2P account and agrees to link it to yours (Linked accounts). Otherwise, the name on the payment account must match your ID.', fr: 'Seulement si cette personne a aussi un compte Ayiti P2P vérifié et accepte de le lier au vôtre. Sinon, le nom du compte doit correspondre à votre pièce.', ht: 'Sèlman si moun sa a gen yon kont Ayiti P2P verifye tou, epi li dakò konekte kont li ak pa w (Kont konekte). Sinon, non sou kont peman an dwe menm ak non sou ID ou.' }],
        [{ en: 'What is a Commercial Seller?', fr: 'C\'est quoi un Vendeur commercial ?', ht: 'Kisa yon Vandè Komèsyal ye?' }, { en: 'A business that buys and sells USDT on Ayiti P2P. After our team checks it, its business name and the Commercial Seller badge show on the MarketPlace.', fr: 'Un commerce qui achète et vend des USDT sur Ayiti P2P. Après vérification, son nom commercial et le badge apparaissent sur la MarketPlace.', ht: 'Yon biznis k ap achte ak vann USDT sou Ayiti P2P. Apre ekip nou an verifye l, non biznis la ak badj Vandè Komèsyal la parèt sou MarketPlace la.' }],
        [{ en: 'Why do you ask for my ID and a video?', fr: 'Pourquoi une pièce d\'identité et une vidéo ?', ht: 'Poukisa nou mande pyès idantite m ak yon videyo?' }, { en: 'So everybody here is a real person. Only our team sees it.', fr: 'Pour que tout le monde soit une vraie personne. Seule notre équipe la voit.', ht: 'Pou tout moun isit la se moun reyèl. Se ekip nou an sèlman ki wè l.' }],
        [{ en: 'Can I use it outside Haiti?', fr: 'Puis-je l\'utiliser hors d\'Haïti ?', ht: 'Èske m ka sèvi ak li andeyò Ayiti?' }, { en: 'Yes. Anyone, with any phone number, can open an account after the ID check.', fr: 'Oui. Tout le monde peut ouvrir un compte après la vérification.', ht: 'Wi. Nenpòt moun, ak nenpòt nimewo, ka louvri yon kont apre verifikasyon idantite a.' }],
        [{ en: 'What if the buyer cancels?', fr: 'Et si l\'acheteur annule ?', ht: 'E si achtè a anile?' }, { en: 'The buyer can cancel before pressing "I paid". The crypto is unlocked back to the seller. A seller can never cancel an order.', fr: 'L\'acheteur peut annuler avant de toucher « J\'ai payé ». La crypto retourne au vendeur. Un vendeur ne peut jamais annuler.', ht: 'Achtè a ka anile anvan li peze "Mwen peye". Kripto a dekadnase epi li retounen sou kont vandè a. Yon vandè pa janm ka anile yon kòmand.' }],
        [{ en: 'What if the buyer never pays?', fr: 'Et si l\'acheteur ne paie pas ?', ht: 'E si achtè a pa peye?' }, { en: 'The buyer has 30 minutes to pay. If not, the order is cancelled by itself and the crypto goes back to the seller.', fr: 'L\'acheteur a 30 minutes pour payer. Sinon, la commande s\'annule toute seule et la crypto retourne au vendeur.', ht: 'Achtè a gen 30 minit pou peye. Si li pa peye, kòmand lan anile pou kont li, epi kripto a retounen bay vandè a.' }],
      ].map(([q, a]) => h('details', {}, h('summary', {}, tx3(q)), h('p', {}, tx3(a)))))),

    // ---------- 15. last call ----------
    h('section', { class: 'hfinal' },
      h('h2', {}, tx3({ en: 'Swap crypto in Haiti without fear.', fr: 'Échangez de la crypto en Haïti sans crainte.', ht: 'Fè echanj kripto ann Ayiti san pè.' })),
      h('p', {}, tx3({ en: 'Buy or sell USDT/USDC with verified people. Follow your orders and use the Ayiti P2P protection.', fr: 'Achetez ou vendez des USDT/USDC avec des personnes vérifiées. Suivez vos commandes et profitez de la protection Ayiti P2P.', ht: 'Achte oswa vann USDT/USDC ak moun verifye. Swiv kòmand ou yo epi itilize pwoteksyon Ayiti P2P.' })),
      h('button', { class: 'btn', onclick: go2('join') }, tx3(join) + ' →'),
      h('small', {}, tx3({ en: 'Free · Signing up takes a few minutes.', fr: 'Gratuit · L\'inscription prend quelques minutes.', ht: 'Gratis · Enskripsyon an pran kèk minit.' }))),
    h('footer', { class: 'hfoot' }, h('span', {}, '© ' + new Date().getFullYear() + ' Ayiti P2P'), h('a', { href: '#', onclick: (e) => { e.preventDefault(); window.installGuide && window.installGuide(); } }, tx3({ en: 'Install the app', fr: 'Installer l\'application', ht: 'Enstale aplikasyon an' })), h('a', { href: '#safety' }, tx3({ en: 'Safety', fr: 'Sécurité', ht: 'Sekirite' })),
      h('span', { class: 'mute' }, tx3({ en: 'Crypto prices move. Only swap what you can afford.', fr: 'Le prix de la crypto bouge.', ht: 'Pri kripto a ka chanje. Pa riske lajan ou pa ka pèdi.' }))),
    h('div', { class: 'hfoot' }, legalLinks()),
    h('p', { class: 'tm', style: 'margin:0 auto 24px;padding:0 16px;text-align:center' }, tx3({ en: 'MonCash, NatCash, Binance, MetaMask, Trust Wallet, Brave and the bank names and logos belong to their owners. They are shown only to say which payment methods and wallets people use. Ayiti P2P is not part of, or approved by, these companies.',
      fr: 'MonCash, NatCash, Binance, MetaMask, Trust Wallet, Brave et les noms et logos des banques appartiennent à leurs propriétaires. Ils servent seulement à montrer les moyens de paiement et les portefeuilles utilisés. Ayiti P2P n\'est ni lié ni approuvé par ces entreprises.',
      ht: 'MonCash, NatCash, Binance, MetaMask, Trust Wallet, Brave ak non ak logo bank yo se pou mèt yo. Nou montre yo sèlman pou di ki fason moun peye ak ki wallet yo itilize. Ayiti P2P pa fè pati konpayi sa yo, e yo pa apwouve l.' }))].filter(Boolean));
}
