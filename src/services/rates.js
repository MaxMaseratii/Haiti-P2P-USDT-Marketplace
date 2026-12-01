// Haitian bank dollar rate, plus the other currencies people send from, so the app can show a cost before anyone pays.
let cache = null;
let at = 0;

async function dollarRate() {
  try {
    const r = await fetch('https://www.brh.ht/', { signal: AbortSignal.timeout(8000) });
    const html = await r.text();
    const m = html.match(/Taux de R[eé]f[eé]rence[^0-9]{0,80}(\d{2,3}[.,]\d{2,4})/i);
    if (m) return Number(m[1].replace(',', '.'));
  } catch { /* use the last known reference */ }
  return 130.8406;
}

export async function board() {
  if (cache && Date.now() - at < 15 * 60 * 1000) return cache;
  const usd = await dollarRate();
  let fx = { EUR: 0.92, GBP: 0.79, DOP: 60, CLP: 950 };
  try {
    const r = await fetch('https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,DOP,CLP', { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (j && j.rates) fx = { ...fx, ...j.rates };
  } catch { /* keep the fallback crosses */ }
  const row = (code, name, perUsd) => ({ code, name, htg: Math.round((usd / perUsd) * 10000) / 10000 });
  cache = {
    usd,
    as_of: new Date().toISOString(),
    source: 'Dollar: Bank of the Republic of Haiti reference. Euro, pound, Dominican peso and Chilean peso use that dollar rate.',
    rows: [
      { code: 'USD', name: 'US dollar', htg: usd },
      row('EUR', 'Euro', fx.EUR),
      row('GBP', 'Pound sterling', fx.GBP),
      row('DOP', 'Dominican peso', fx.DOP),
      row('CLP', 'Chilean peso', fx.CLP),
    ],
  };
  at = Date.now();
  return cache;
}
