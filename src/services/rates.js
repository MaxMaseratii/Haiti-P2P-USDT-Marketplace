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
  let fx = { EUR: 0.92, GBP: 0.79, DOP: 60, CLP: 950, CAD: 1.38, BRL: 5.4, MXN: 18.5 };
  try {
    const r = await fetch('https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,DOP,CLP,CAD,BRL,MXN', { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (j && j.rates) fx = { ...fx, ...j.rates };
  } catch { /* keep the fallback crosses */ }
  const row = (code, name, perUsd, country) => ({ code, name, country, per_usd: perUsd, htg: Math.round((usd / perUsd) * 10000) / 10000 });
  cache = {
    usd,
    as_of: new Date().toISOString(),
    source: 'Dollar: Bank of the Republic of Haiti reference. Other money is shown against the dollar.',
    // The typical price of 1 USDT in gourdes on the street (not an official rate): people pay more than the bank gives for a dollar.
    usdt_band: [143, 145],
    rows: [
      { code: 'USD', name: 'US dollar', country: 'Haiti / USA', per_usd: 1, htg: usd },
      row('EUR', 'Euro', fx.EUR, 'France'),
      row('CAD', 'Canadian dollar', fx.CAD, 'Canada'),
      row('BRL', 'Brazilian real', fx.BRL, 'Brazil'),
      row('DOP', 'Dominican peso', fx.DOP, 'Dominican Republic'),
      row('MXN', 'Mexican peso', fx.MXN, 'Mexico'),
      row('CLP', 'Chilean peso', fx.CLP, 'Chile'),
      row('GBP', 'Pound sterling', fx.GBP, 'United Kingdom'),
    ],
  };
  at = Date.now();
  return cache;
}
