/* The guided films on the home page: one for buying USDT, one for getting gourdes in Haiti.
   Each film is a row of very simple phone screens with a voice that explains every step (Kreyòl, Français, English),
   from creating the account to the end. Big text, big buttons, one thing per screen.
   One voice file per film and language (vid/guide/<film>_<lang>.mp3). CUES says at what second each step starts.
   No voice file, or the sound is blocked? The film still plays by itself with the text.
   Uses h(), icon() from app.js and HL() from home.js. */
(() => {
  const P = (a) => a[{ en: 0, fr: 1, ht: 2 }[typeof HL === 'function' ? HL() : 'ht']] || a[0]; // [en, fr, ht]
  const acct = [
    ['head', ['Create my account', 'Créer mon compte', 'Kreye kont mwen']],
    ['field', ['Phone', 'Téléphone', 'Telefòn'], '+509 37 00 12 34'],
    ['field', ['Email', 'E-mail', 'Imèl'], 'marie@email.com'],
    ['field', ['Password', 'Mot de passe', 'Modpas'], '••••••••'],
    ['btn', ['Create my account', 'Créer mon compte', 'Kreye kont mwen']]];
  const idCheck = [
    ['head', ['Check my ID', 'Vérifier mon identité', 'Verifye idantite m']],
    ['big', 'id', ['A photo of your ID', 'Une photo de votre pièce', 'Yon foto pyès idantite w']],
    ['big', 'video', ['A short video', 'Une courte vidéo', 'Yon ti videyo']],
    ['ok', ['Only once', 'Une seule fois', 'Yon sèl fwa']]];
  const FILMS = {
    buy: { title: ['Buy USDT', 'Acheter des USDT', 'Achte USDT'], steps: [
      { say: ['Welcome to Ayiti P2P. Step one: create your account. It is free. Enter your phone number, your email and a password.',
        'Bienvenue sur Ayiti P2P. Première étape : créez votre compte. C\'est gratuit. Entrez votre numéro de téléphone, votre e-mail et un mot de passe.',
        'Byenveni sou Ayiti P2P. Premye etap: kreye kont ou. Li gratis. Antre nimewo telefòn ou, imèl ou, ak yon modpas.'], scene: acct },
      { say: ['Step two: check your ID. Take a photo of your ID, then make a short video with your phone. You do this only once.',
        'Deuxième étape : vérifiez votre identité. Prenez une photo de votre pièce d\'identité, puis faites une courte vidéo avec votre téléphone. Vous le faites une seule fois.',
        'Dezyèm etap: verifye idantite w. Pran yon foto pyès idantite w, epi fè yon ti videyo ak telefòn ou. Ou fè sa yon sèl fwa.'], scene: idCheck },
      { say: ['Step three: connect your Binance Wallet. This is where your USDT will arrive.',
        'Troisième étape : connectez votre Binance Wallet. C\'est là que vos USDT vont arriver.',
        'Twazyèm etap: konekte Binance Wallet ou. Se la USDT ou a pral rive.'], scene: [
        ['head', ['My wallet', 'Mon wallet', 'Wallet mwen']],
        ['row', 'img/brand/binance.png', 'Binance Wallet', ['Connect', 'Connecter', 'Konekte'], true],
        ['ok', ['Connected', 'Connecté', 'Konekte']]] },
      { say: ['Step four: go to the MarketPlace and choose a seller. The best price is always on top.',
        'Quatrième étape : allez dans le MarketPlace et choisissez un vendeur. Le meilleur prix est toujours en haut.',
        'Katriyèm etap: ale nan MarketPlace, epi chwazi yon vandè. Pi bon pri a toujou anlè.'], scene: [
        ['head', ['MarketPlace', 'MarketPlace', 'MarketPlace']],
        ['row', null, 'Jean · ★ 4.9', '139 HTG', true],
        ['row', null, 'Marie · ★ 4.8', '140 HTG'],
        ['row', null, 'Paul · ★ 4.7', '141 HTG']] },
      { say: ['Step five: type how many gourdes you want to change. Right away, we lock the seller\'s USDT. The seller cannot touch it anymore.',
        'Cinquième étape : écrivez combien de gourdes vous voulez changer. Tout de suite, nous verrouillons les USDT du vendeur. Il ne peut plus y toucher.',
        'Senkyèm etap: ekri konbyen goud ou vle chanje. Touswit, nou kadnase USDT vandè a. Li pa ka manyen l ankò.'], scene: [
        ['head', ['How much?', 'Combien ?', 'Konbyen?']],
        ['field', ['Gourdes', 'Gourdes', 'Goud'], '13,900 HTG'],
        ['note', ['= 100 USDT', '= 100 USDT', '= 100 USDT']],
        ['big', 'lock', ['The seller\'s USDT is locked', 'Les USDT du vendeur sont verrouillés', 'USDT vandè a kadnase']]] },
      { say: ['Step six: pay the seller with MonCash, NatCash or your bank. Then press the button: I paid.',
        'Sixième étape : payez le vendeur avec MonCash, NatCash ou votre banque. Ensuite, appuyez sur le bouton : J\'ai payé.',
        'Sizyèm etap: peye vandè a ak MonCash, NatCash, oswa labank. Apre sa, peze bouton: Mwen peye.'], scene: [
        ['head', ['Pay the seller', 'Payer le vendeur', 'Peye vandè a']],
        ['chips', ['MonCash', 'NatCash', ['Bank', 'Banque', 'Labank']]],
        ['note', ['13,900 HTG → Jean', '13 900 HTG → Jean', '13,900 HTG → Jean']],
        ['btn', ['I paid', 'J\'ai payé', 'Mwen peye']]] },
      { say: ['Last step: the seller checks the money and confirms. The USDT arrives in your wallet. That is all.',
        'Dernière étape : le vendeur vérifie l\'argent et confirme. Les USDT arrivent dans votre wallet. C\'est tout.',
        'Dènye etap: vandè a tcheke lajan an, epi li konfime. USDT a rive nan wallet ou. Se fini.'], scene: [
        ['head', ['Done', 'Terminé', 'Fini']],
        ['big', 'check', ['100 USDT in your wallet', '100 USDT dans votre wallet', '100 USDT nan wallet ou']],
        ['stars']] }] },
    gourdes: { title: ['Get gourdes in Haiti', 'Recevoir des gourdes en Haïti', 'Resevwa goud ann Ayiti'], steps: [
      { say: ['You have dollars and you want gourdes to arrive in Haiti? Here is how. Step one: create your account. It is free. Enter your phone number, your email and a password.',
        'Vous avez des dollars et vous voulez que des gourdes arrivent en Haïti ? Voici comment. Première étape : créez votre compte. C\'est gratuit. Entrez votre numéro de téléphone, votre e-mail et un mot de passe.',
        'Ou gen dola, epi ou vle goud rive ann Ayiti? Men kijan. Premye etap: kreye kont ou. Li gratis. Antre nimewo telefòn ou, imèl ou, ak yon modpas.'], scene: acct },
      { say: ['Step two: check your ID. A photo of your ID and a short video. Only once.',
        'Deuxième étape : vérifiez votre identité. Une photo de votre pièce et une courte vidéo. Une seule fois.',
        'Dezyèm etap: verifye idantite w. Yon foto pyès idantite w, ak yon ti videyo. Yon sèl fwa.'], scene: idCheck },
      { say: ['Step three: choose the account that receives the gourdes. MonCash, NatCash, or a bank account in Haiti.',
        'Troisième étape : choisissez le compte qui reçoit les gourdes. MonCash, NatCash, ou un compte bancaire en Haïti.',
        'Twazyèm etap: chwazi kont k ap resevwa goud yo. MonCash, NatCash, oswa yon kont labank ann Ayiti.'], scene: [
        ['head', ['Where do the gourdes go?', 'Où vont les gourdes ?', 'Ki kote goud yo prale?']],
        ['row', 'img/brand/moncash-emblem.png', 'MonCash', '+509 37 00 12 34', true],
        ['row', null, 'NatCash', ''],
        ['row', null, ['Bank', 'Banque', 'Labank'], '']] },
      { say: ['Step four: type how many dollars you want to change. You see right away how many gourdes will arrive.',
        'Quatrième étape : écrivez combien de dollars vous voulez changer. Vous voyez tout de suite combien de gourdes vont arriver.',
        'Katriyèm etap: ekri konbyen dola ou vle chanje. Ou wè touswit konbyen goud k ap rive.'], scene: [
        ['head', ['How many dollars?', 'Combien de dollars ?', 'Konbyen dola?']],
        ['field', ['Dollars', 'Dollars', 'Dola'], '$100'],
        ['big', 'coins', ['≈ 13,400 gourdes arrive', '≈ 13 400 gourdes arrivent', '≈ 13,400 goud ap rive']]] },
      { say: ['Step five: in the Binance app, buy USDT with your bank card. USDT is a digital dollar.',
        'Cinquième étape : dans l\'application Binance, achetez des USDT avec votre carte bancaire. L\'USDT est un dollar numérique.',
        'Senkyèm etap: nan aplikasyon Binance lan, achte USDT ak kat labank ou. USDT se dola dijital.'], scene: [
        ['head', ['Binance', 'Binance', 'Binance']],
        ['big', 'card', ['Buy USDT with your card', 'Acheter des USDT par carte', 'Achte USDT ak kat ou']],
        ['note', ['1 USDT = 1 digital dollar', '1 USDT = 1 dollar numérique', '1 USDT = 1 dola dijital']]] },
      { say: ['Step six: open Ayiti P2P inside Binance Wallet. Press the green button, confirm, and publish your exchange.',
        'Sixième étape : ouvrez Ayiti P2P dans Binance Wallet. Appuyez sur le bouton vert, confirmez, et publiez votre échange.',
        'Sizyèm etap: louvri Ayiti P2P anndan Binance Wallet. Peze bouton vèt la, konfime, epi pibliye echanj ou a.'], scene: [
        ['head', ['Ayiti P2P · Binance Wallet', 'Ayiti P2P · Binance Wallet', 'Ayiti P2P · Binance Wallet']],
        ['btn', ['Put it in my account', 'Mettre sur mon compte', 'Mete l nan kont mwen']],
        ['ok', ['Published', 'Publié', 'Pibliye']]] },
      { say: ['Last step: a verified person pays the gourdes into the account you chose. When the gourdes arrive, you confirm. That is all.',
        'Dernière étape : une personne vérifiée paie les gourdes sur le compte que vous avez choisi. Quand les gourdes arrivent, vous confirmez. C\'est tout.',
        'Dènye etap: yon moun verifye peye goud yo nan kont ou te chwazi a. Lè goud yo rive, ou konfime. Se fini.'], scene: [
        ['head', ['The gourdes arrived', 'Les gourdes sont arrivées', 'Goud yo rive']],
        ['big', 'check', ['13,400 HTG in MonCash', '13 400 HTG sur MonCash', '13,400 HTG nan MonCash']],
        ['btn', ['I received it', 'Je l\'ai reçu', 'Mwen resevwa l']]] }] } };

  // Second each step starts at, in each voice file. Filled from the real sound files.
  const CUES = {buy_ht: [0, 11.15, 21.8, 28.34, 35.42, 44.14, 52.87], buy_fr: [0, 10.7, 21.54, 28.1, 35.26, 44.27, 52.91], buy_en: [0, 10.48, 20.07, 26.48, 33.64, 43.39, 51.51], gourdes_ht: [0, 13.12, 21.46, 30.12, 37.28, 46.25, 55.59], gourdes_fr: [0, 13.26, 21.32, 29.66, 37.51, 46.96, 56.7], gourdes_en: [0, 12.22, 19.51, 27.23, 34.28, 42.49, 51.62]};
  const TX = {
    kick: ['Watch and listen', 'Regardez et écoutez', 'Gade epi koute'],
    play: ['Play with voice', 'Lancer avec la voix', 'Jwe ak vwa a'], pause: ['Pause', 'Pause', 'Poz'],
    back: ['Back', 'Retour', 'Tounen'], next: ['Next', 'Suivant', 'Pwochen'], again: ['Watch again', 'Revoir', 'Gade ankò'],
    step: ['Step', 'Étape', 'Etap'], ex: ['Example', 'Exemple', 'Egzanp'] };

  function drawScene(scene) {
    let i = 0, tapped = false;
    const el = (node) => { node.style.animationDelay = (0.15 + 0.28 * i++) + 's'; return node; };
    const tap = () => { if (tapped) return null; tapped = true; return h('span', { class: 'gf-tap' }); };
    return scene.map((s) => {
      const txt = (v) => (Array.isArray(v) ? P(v) : v);
      if (s[0] === 'head') return el(h('div', { class: 'gf-head' }, txt(s[1])));
      if (s[0] === 'field') return el(h('div', { class: 'gf-field' }, h('small', {}, txt(s[1])), h('b', {}, s[2])));
      if (s[0] === 'btn') return el(h('div', { class: 'gf-btn' }, txt(s[1]), tap()));
      if (s[0] === 'big') return el(h('div', { class: 'gf-big' + (s[1] === 'lock' || s[1] === 'check' ? ' good' : '') }, h('i', {}, icon(s[1])), h('b', {}, txt(s[2]))));
      if (s[0] === 'ok') return el(h('div', { class: 'gf-ok' }, '✓ ' + txt(s[1])));
      if (s[0] === 'note') return el(h('div', { class: 'gf-note' }, txt(s[1])));
      if (s[0] === 'chips') return el(h('div', { class: 'gf-chips' }, s[1].map((c, k) => h('span', { class: k === 0 ? 'on' : '' }, txt(c)))));
      if (s[0] === 'stars') return el(h('div', { class: 'gf-stars' }, '★★★★★'));
      if (s[0] === 'row') return el(h('div', { class: 'gf-row' + (s[4] ? ' on' : '') }, s[1] ? h('img', { src: s[1], alt: '' }) : h('i', {}, icon('user')),
        h('b', {}, txt(s[2])), h('span', {}, txt(s[3])), s[4] ? tap() : null));
      return null;
    });
  }

  window.guideFilm = () => {
    const lang = typeof HL === 'function' ? HL() : 'ht';
    let kind = 'buy', n = 0, playing = false, timer = null, audio = null, hasSound = false;
    const screen = h('div', { class: 'gf-screen' }), cap = h('p', { class: 'gf-cap' }), count = h('span', { class: 'gf-count' });
    const dots = h('div', { class: 'gf-dots' });
    const playBtn = h('button', { type: 'button', class: 'btn good gf-play' });
    const steps = () => FILMS[kind].steps, cues = () => (CUES[kind + '_' + lang] || null);
    const paintPlay = () => playBtn.replaceChildren(playing ? '❚❚' : icon('play'), ' ', h('span', {}, P(playing ? TX.pause : (n === steps().length - 1 && !playing && ended ? TX.again : TX.play))));
    let ended = false;
    const show = (k) => {
      n = Math.max(0, Math.min(steps().length - 1, k));
      screen.replaceChildren(h('span', { class: 'gf-ex' }, P(TX.ex)), ...drawScene(steps()[n].scene));
      cap.textContent = P(steps()[n].say);
      count.textContent = P(TX.step) + ' ' + (n + 1) + ' / ' + steps().length;
      [...dots.children].forEach((d, i) => d.classList.toggle('on', i === n));
    };
    const stop = () => { playing = false; clearTimeout(timer); if (audio) audio.pause(); paintPlay(); };
    // Without sound: each step stays long enough to read it.
    const tick = () => { clearTimeout(timer); if (!playing || hasSound) return;
      timer = setTimeout(() => { if (n < steps().length - 1) { show(n + 1); tick(); } else { ended = true; stop(); } }, 2500 + P(steps()[n].say).length * 55); };
    const load = () => {
      if (audio) { audio.pause(); audio = null; }
      hasSound = false;
      const c = cues(); if (!c) return;
      audio = new Audio('vid/guide/' + kind + '_' + lang + '.mp3'); audio.preload = 'none';
      audio.addEventListener('timeupdate', () => { if (!playing) return; let k = 0; for (let i = 0; i < c.length; i++) if (audio.currentTime + 0.05 >= c[i]) k = i; if (k !== n) show(k); });
      audio.addEventListener('ended', () => { ended = true; stop(); });
      audio.addEventListener('error', () => { hasSound = false; if (playing) tick(); });
    };
    const start = () => {
      if (ended) { ended = false; show(0); if (audio) audio.currentTime = 0; }
      playing = true; paintPlay();
      const c = cues();
      if (audio && c) {
        hasSound = true;
        try { if (Math.abs(audio.currentTime - c[n]) > 0.4 && !(audio.currentTime > c[n] && (n === c.length - 1 || audio.currentTime < c[n + 1]))) audio.currentTime = c[n]; } catch (e) { /* not loaded yet */ }
        const p = audio.play(); if (p && p.catch) p.catch(() => { hasSound = false; tick(); });
      } else tick();
    };
    const jump = (k) => { ended = false; show(k); const c = cues(); if (audio && c && hasSound) { try { audio.currentTime = c[n]; } catch (e) {} } tick(); };
    playBtn.onclick = () => (playing ? stop() : start());
    const tabs = h('div', { class: 'gf-tabs' });
    const pick = (k) => { stop(); kind = k; ended = false; load();
      tabs.replaceChildren(...Object.keys(FILMS).map((id) => h('button', { type: 'button', class: id === kind ? 'on' : '', onclick: () => pick(id) }, P(FILMS[id].title))));
      dots.replaceChildren(...steps().map((_, i) => h('button', { type: 'button', 'aria-label': P(TX.step) + ' ' + (i + 1), onclick: () => jump(i) })));
      show(0); paintPlay(); };
    const box = h('div', { class: 'gfilm nt' }, tabs,
      h('div', { class: 'gf-body' },
        h('div', { class: 'gf-phone' }, screen),
        h('div', { class: 'gf-side' }, count, cap, dots,
          h('div', { class: 'gf-ctl' },
            h('button', { type: 'button', class: 'btn alt', onclick: () => jump(n - 1) }, '← ', h('span', {}, P(TX.back))),
            playBtn,
            h('button', { type: 'button', class: 'btn alt', onclick: () => jump(n + 1) }, h('span', {}, P(TX.next)), ' →')))));
    pick('buy');
    return box;
  };
})();
