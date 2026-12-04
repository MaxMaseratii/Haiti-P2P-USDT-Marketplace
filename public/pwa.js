// Lets a phone add Ayiti P2P to its home screen like an app.
if ('serviceWorker' in navigator) window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
// Android Chrome offers its own install box. Keep hold of it so our own button can open it later.
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__install = e; });
window.addEventListener('appinstalled', () => { window.__install = null; try { localStorage.setItem('installed', '1'); } catch {} document.querySelector('.inst')?.remove(); });
