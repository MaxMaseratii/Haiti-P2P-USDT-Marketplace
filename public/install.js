// "Put Ayiti P2P on your screen": a small card that walks a person through adding the site to
// their phone like an app. Android gets one button when the phone allows it; otherwise both
// Android and iPhone get three numbered steps with the exact words they will see on their phone.
(() => {
  const SHARE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M8 7l4-4 4 4"/><path d="M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8"/></svg>';
  const DOTS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const isPhone = isIos || /Android/.test(ua) || matchMedia('(pointer:coarse)').matches;
  const inApp = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const glyph = (svg) => { const s = document.createElement('span'); s.className = 'inst-gl'; s.innerHTML = svg; return s; };

  // The three steps, with the words the phone itself shows (they depend on the phone's language).
  const STEPS = {
    ios: () => [
      [tx3({ en: 'Open this page in Safari', fr: 'Ouvrez cette page dans Safari', ht: 'Louvri paj sa a nan Safari' }), null],
      [tx3({ en: 'Tap the Share button at the bottom', fr: 'Touchez le bouton Partager en bas', ht: 'Peze bouton Pataje anba a' }), SHARE],
      [tx3({ en: 'Tap "Add to Home Screen", then "Add"', fr: 'Touchez « Sur l\'écran d\'accueil », puis « Ajouter »', ht: 'Peze "Add to Home Screen" (Sur l\'écran d\'accueil), epi "Add"' }), null],
    ],
    android: () => [
      [tx3({ en: 'Open this page in Chrome', fr: 'Ouvrez cette page dans Chrome', ht: 'Louvri paj sa a nan Chrome' }), null],
      [tx3({ en: 'Tap the three dots at the top right', fr: 'Touchez les trois points en haut à droite', ht: 'Peze twa pwen yo anwo adwat' }), DOTS],
      [tx3({ en: 'Tap "Install app" or "Add to Home screen"', fr: 'Touchez « Installer l\'application » ou « Ajouter à l\'écran d\'accueil »', ht: 'Peze "Install app" oswa "Add to Home screen" (Ajouter à l\'écran d\'accueil)' }), null],
    ],
  };

  function card(asked) {
    document.querySelector('.inst')?.remove();
    let tab = isIos ? 'ios' : 'android';
    const list = h('ol', { class: 'inst-steps' });
    const tabs = h('div', { class: 'inst-tabs', role: 'tablist' });
    const paint = () => {
      tabs.replaceChildren(...[['android', 'Android'], ['ios', 'iPhone']].map(([k, name]) =>
        h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), class: k === tab ? 'on' : '', onclick: () => { tab = k; paint(); } }, name)));
      list.replaceChildren(...STEPS[tab]().map(([text, svg], i) =>
        h('li', {}, h('b', {}, String(i + 1)), h('span', {}, text), ...(svg ? [glyph(svg)] : []))));
    };
    paint();
    const close = (later) => { if (later) set('inst_later', String(Date.now())); box.remove(); };
    const oneTap = window.__install ? h('button', { type: 'button', class: 'btn inst-go', onclick: async () => {
      const ev = window.__install; if (!ev) return;
      ev.prompt(); const r = await ev.userChoice.catch(() => null); window.__install = null;
      if (r && r.outcome === 'accepted') close(false); else oneTap.remove();   // said no: the steps are still there
    } }, tx3({ en: 'Install now', fr: 'Installer maintenant', ht: 'Enstale kounye a' })) : null;
    const box = h('div', { class: 'inst' + (asked ? ' asked' : ''), role: 'dialog', 'aria-label': tx3({ en: 'Install the app', fr: 'Installer l\'application', ht: 'Enstale aplikasyon an' }) },
      h('button', { type: 'button', class: 'inst-x', 'aria-label': tx3({ en: 'Close', fr: 'Fermer', ht: 'Fèmen' }), onclick: () => close(true) }, '×'),
      h('div', { class: 'inst-top' },
        h('img', { src: 'img/brand/icon-192.png', alt: '', width: '52', height: '52' }),
        h('div', {},
          h('b', {}, tx3({ en: 'Put Ayiti P2P on your screen', fr: 'Mettez Ayiti P2P sur votre écran', ht: 'Mete Ayiti P2P sou ekran telefòn ou' })),
          h('span', {}, tx3({ en: 'It opens like an app, with one tap. Free. Nothing to download from a store.', fr: 'Elle s\'ouvre comme une application, d\'un seul geste. Gratuit. Rien à télécharger depuis un magasin.', ht: 'Li louvri tankou yon aplikasyon, ak yon sèl peze. Gratis. Pa gen anyen pou telechaje nan yon magazen.' })))),
      ...(oneTap ? [oneTap, h('div', { class: 'inst-or' }, tx3({ en: 'or do it by hand', fr: 'ou faites-le à la main', ht: 'oswa fè l alamen' }))] : []),
      tabs, list,
      h('button', { type: 'button', class: 'inst-later', onclick: () => close(true) }, tx3({ en: 'Later', fr: 'Plus tard', ht: 'Pita' })));
    document.body.append(box);
  }

  // Anyone can open the guide whenever they like (the link in the footer does).
  window.installGuide = () => card(true);

  // By itself it shows once, on a phone, a few seconds in: never inside the installed app, and
  // not again for two weeks after "Later".
  const quiet = () => inApp() || get('installed') === '1' || Date.now() - Number(get('inst_later') || 0) < 14 * 864e5;
  if (isPhone && !quiet()) setTimeout(() => { if (!quiet() && !document.querySelector('.modal, .inst')) card(false); }, 6000);
})();
