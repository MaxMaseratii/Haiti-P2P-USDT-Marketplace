// Official sanctions lists, downloaded every day: UN, US (OFAC), UK and Canada.
// Every user is checked at sign-up, at the ID check, and again after each download.
// A match freezes the account and puts it in the staff "screening" queue; staff clear false matches.
//
// Memory: the server is small and the ID robot already uses most of it. So a list is never held whole:
// it is read piece by piece as it downloads, names go to the database in batches, and the name check
// runs inside the database. Nothing big stays in memory.
import { q, tx } from '../db.js';
import { normName } from './names.js';

const env = (k, d) => process.env[k] || d;
export const SOURCES = [
  { id: 'UN', label: 'UN Security Council', url: () => env('SANCTIONS_UN_URL', 'https://scsanctions.un.org/resources/xml/en/consolidated.xml'), make: (emit) => unReader(emit) },
  { id: 'OFAC', label: 'US Treasury OFAC (SDN)', url: () => env('SANCTIONS_OFAC_URL', 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV'), alt: 'https://www.treasury.gov/ofac/downloads/sdn.csv', make: (emit) => ofacReader(emit, 1) },
  { id: 'OFAC_ALT', label: 'US Treasury OFAC (other names)', url: () => env('SANCTIONS_OFAC_ALT_URL', 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/ALT.CSV'), alt: 'https://www.treasury.gov/ofac/downloads/alt.csv', make: (emit) => ofacReader(emit, 3) },
  { id: 'UK', label: 'UK Sanctions List (FCDO)', url: () => env('SANCTIONS_UK_URL', 'https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.csv'), make: (emit) => ukReader(emit) },
  { id: 'CA', label: 'Canada (SEMA)', url: () => env('SANCTIONS_CA_URL', 'https://www.international.gc.ca/world-monde/assets/office_docs/international_relations-relations_internationales/sanctions/sema-lmes.xml'), make: (emit) => caReader(emit) },
];
const MAX_BYTES = 80 * 1024 * 1024; // a list bigger than this is refused (protects the server)

// ---------- piece-by-piece readers ----------
const clean = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&apos;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const isName = (s) => s && s !== '-0-' && /[A-Za-z]/.test(s);
const flip = (s) => (s.includes(',') ? s.split(',').reverse().map((x) => x.trim()).join(' ') : s); // "CHERIZIER, Jimmy" -> "Jimmy CHERIZIER"

// CSV that arrives in pieces: calls onRow(cells) for each full row (quotes and commas inside cells kept).
export function csvReader(onRow) {
  let row = [], cell = '', inQ = false, pendQ = false, pendCR = false;
  const push = (text) => {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (pendCR) { pendCR = false; if (ch === '\n') continue; }
      if (pendQ) { pendQ = false; if (ch === '"') { cell += '"'; continue; } inQ = false; }
      if (inQ) { if (ch === '"') pendQ = true; else cell += ch; continue; }
      if (ch === '"') inQ = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r') pendCR = true; row.push(cell); onRow(row); row = []; cell = ''; }
      else cell += ch;
    }
  };
  const end = () => { if (pendQ) inQ = false; if (cell || row.length) { row.push(cell); onRow(row); row = []; cell = ''; } };
  return { push, end };
}
// XML that arrives in pieces: calls onBlock(inner) for each <tag>…</tag>, keeping only the unfinished tail.
function xmlReader(tags, onBlock) {
  const re = new RegExp(`<(${tags})>([\\s\\S]*?)</\\1>`, 'gi');
  let buf = '';
  const push = (text) => {
    buf += text;
    let last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(buf))) { onBlock(m[1].toUpperCase(), m[2]); last = re.lastIndex; }
    if (last) buf = buf.slice(last);
    else if (buf.length > 4 * 1024 * 1024) buf = buf.slice(-1024 * 1024); // no record in 4 MB: drop old text
  };
  return { push, end: () => push('') };
}
const tagOf = (b, t) => clean((b.match(new RegExp(`<${t}>([^<]*)</${t}>`, 'i')) || [])[1]);

// OFAC SDN.CSV: ent_num, name, type, …   ALT.CSV: ent_num, alt_num, alt_type, alt_name, …
const ofacReader = (emit, col) => csvReader((r) => { const n = clean(r[col]); if (isName(n)) emit(flip(n)); });
// UN XML: <INDIVIDUAL> FIRST_NAME…FOURTH_NAME + <ALIAS_NAME>; <ENTITY> FIRST_NAME + <ALIAS_NAME>.
const unReader = (emit) => xmlReader('INDIVIDUAL|ENTITY', (_, b) => {
  emit([tagOf(b, 'FIRST_NAME'), tagOf(b, 'SECOND_NAME'), tagOf(b, 'THIRD_NAME'), tagOf(b, 'FOURTH_NAME')].filter(Boolean).join(' '));
  for (const a of b.matchAll(/<ALIAS_NAME>([^<]*)<\/ALIAS_NAME>/gi)) emit(clean(a[1]));
});
// UK list CSV: a header row with "Name 1" … "Name 6" (Name 6 = surname or an entity's full name), maybe after a date line.
function ukReader(emit) {
  let idx = null;
  return csvReader((r) => {
    if (!idx) {
      if (r.some((c) => /^name\s*6$/i.test(clean(c)))) idx = [1, 2, 3, 4, 5, 6].map((n) => r.findIndex((c) => new RegExp(`^name\\s*${n}$`, 'i').test(clean(c)))).filter((i) => i >= 0);
      return;
    }
    emit(idx.map((i) => clean(r[i])).filter(Boolean).join(' '));
  });
}
// Canada XML: <record> with <GivenName>, <LastName>, <EntityOrShip>, <Aliases>.
// Canada XML: tags are two-language names like <GivenName-Prenom>, <LastName-NomDeFamille>, <EntityOrShip-EntiteOuNavire>,
// <Aliases-Alias> (older files used the short English names). Match the start of the tag name.
const caTags = (b, t) => [...b.matchAll(new RegExp(`<${t}[A-Za-z-]*>([^<]*)</${t}[A-Za-z-]*>`, 'gi'))].map((m) => clean(m[1])).filter(Boolean);
const caReader = (emit) => xmlReader('record', (_, b) => {
  emit([caTags(b, 'GivenName')[0], caTags(b, 'LastName')[0]].filter(Boolean).join(' '));
  for (const a of caTags(b, 'Aliases')) for (const x of a.split(/[;,]/)) emit(x.trim());
  for (const e of caTags(b, 'EntityOrShip')) emit(e);
});

// Whole-text helpers (used by the tests): same readers, fed at once.
const collect = (make, text) => { const out = []; const r = make((n) => { if (isName(n)) out.push(n); }); r.push(text); r.end(); return out; };
export const parseOfac = (text, col) => collect((e) => ofacReader(e, col), text);
export const parseUn = (text) => collect(unReader, text);
export const parseUk = (text) => collect(ukReader, String(text).replace(/^﻿/, ''));
export const parseCa = (text) => collect(caReader, text);
export function csvRows(text) { const rows = []; const r = csvReader((x) => rows.push(x)); r.push(text); r.end(); return rows; }

// ---------- matching ----------
// A match = every word of a listed name (2+ words) is in the person's name, in any order:
// "Jimmy Cherizier" = "CHERIZIER, Jimmy", and a middle name does not hide a listed person.
const words = (s) => normName(s).split(' ').filter(Boolean);
export function matches(personName, listedNorms) {
  const mine = new Set(words(personName));
  if (mine.size < 2) return null;
  for (const n of listedNorms) {
    const theirs = n.split(' ').filter(Boolean);
    if (theirs.length >= 2 && theirs.every((w) => mine.has(w))) return n;
  }
  return null;
}
// The same rule, run inside the database (nothing loaded in memory).
export async function check(personName) {
  const mine = [...new Set(words(personName))];
  if (mine.length < 2) return null;
  const r = await q(`SELECT source, norm FROM sanctions_names
    WHERE string_to_array(norm, ' ') <@ $1::text[] AND cardinality(string_to_array(norm, ' ')) >= 2
    AND source NOT LIKE '%~new' LIMIT 1`, [mine]);
  return r.rows[0] || null;
}
export const resetIndex = () => {}; // kept for older callers; the check reads the database directly

// Record a hit and freeze the account, unless staff already reviewed this same match.
export async function screenOne(c, userId, name) {
  const hit = await check(name);
  if (!hit) return false;
  const seen = (await c.query('SELECT 1 FROM screening_hits WHERE user_id=$1 AND matched_name=$2', [userId, hit.norm])).rowCount;
  if (seen) return false;
  await c.query('INSERT INTO screening_hits (user_id, list_name, matched_name) VALUES ($1,$2,$3)', [userId, hit.source, hit.norm]);
  await c.query("UPDATE users SET banned = true WHERE id=$1 AND role = 'USER'", [userId]);
  return true;
}

// ---------- daily download (streamed) ----------
async function loadOne(s, fetcher) {
  const tmp = s.id + '~new';
  await q('DELETE FROM sanctions_names WHERE source=$1', [tmp]);
  let why = '';
  for (const u of [s.url(), s.alt].filter(Boolean)) {
    let res;
    try { res = await fetcher(u, { headers: { 'user-agent': 'AyitiP2P-screening/1.0' }, redirect: 'follow' }); }
    catch (e) { why = e.message; continue; }
    if (!res.ok) { why = 'HTTP ' + res.status; continue; }
    let batch = [], count = 0, bytes = 0;
    const flush = async () => {
      if (!batch.length) return;
      const part = batch; batch = [];
      await q('INSERT INTO sanctions_names (source, norm) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [tmp, part]);
    };
    const reader = s.make((n) => { if (!isName(n)) return; const v = normName(n); if (v.includes(' ')) { batch.push(v); count++; } });
    const dec = new TextDecoder('utf-8');
    if (res.body && typeof res.body.getReader === 'function') {
      const rd = res.body.getReader();
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        bytes += value.length;
        if (bytes > MAX_BYTES) { await rd.cancel().catch(() => {}); throw new Error('list too big'); }
        reader.push(dec.decode(value, { stream: true }).replace(/^﻿/, ''));
        if (batch.length >= 500) await flush();
      }
      reader.push(dec.decode());
    } else reader.push(String(await res.text()).replace(/^﻿/, ''));
    reader.end();
    await flush();
    return count;
  }
  throw new Error(why || 'download failed');
}

export async function refresh({ fetcher = fetch } = {}) {
  const report = [];
  for (const s of SOURCES) {
    const tmp = s.id + '~new';
    try {
      const count = await loadOne(s, fetcher);
      const kept = (await q('SELECT COUNT(*)::int n FROM sanctions_names WHERE source=$1', [tmp])).rows[0].n;
      if (kept < 20) throw new Error(`only ${kept} names read (${count} seen): the file format may have changed`);
      await tx(async (c) => { // swap the new list in at once: the old one stays until the new one is complete
        await c.query('DELETE FROM sanctions_names WHERE source=$1', [s.id]);
        await c.query('UPDATE sanctions_names SET source=$1 WHERE source=$2', [s.id, tmp]);
        await c.query(`INSERT INTO sanctions_sources (source, label, names, ok_at, error) VALUES ($1,$2,$3,now(),NULL)
          ON CONFLICT (source) DO UPDATE SET label=$2, names=$3, ok_at=now(), error=NULL`, [s.id, s.label, kept]);
      });
      report.push({ source: s.id, names: kept });
    } catch (e) {
      await q('DELETE FROM sanctions_names WHERE source=$1', [tmp]).catch(() => {});
      await q(`INSERT INTO sanctions_sources (source, label, names, error, error_at) VALUES ($1,$2,0,$3,now())
        ON CONFLICT (source) DO UPDATE SET error=$3, error_at=now()`, [s.id, s.label, String(e.message).slice(0, 300)]);
      report.push({ source: s.id, error: e.message });
    }
  }
  return report;
}

// After a download: check every account again (the account name and the name on the approved ID).
export async function rescreenAll() {
  const users = (await q(`SELECT u.id, u.full_name, k.name_on_id FROM users u LEFT JOIN kyc k ON k.user_id=u.id
    WHERE u.role='USER' AND NOT u.banned`)).rows;
  let hits = 0;
  for (const u of users) {
    for (const n of [u.full_name, u.name_on_id]) {
      if (n && await tx((c) => screenOne(c, u.id, n))) { hits++; break; }
    }
  }
  return { checked: users.length, hits };
}

export async function status() {
  return (await q('SELECT source, label, names, ok_at, error, error_at FROM sanctions_sources ORDER BY source')).rows;
}

// Once a day (first run a few minutes after start): download, then re-check everyone.
let last = 0, running = false;
export async function dailyTick(force = false) {
  if (running || (!force && Date.now() - last < 24 * 3600 * 1000)) return null;
  running = true;
  try {
    const report = await refresh();
    last = Date.now();
    const total = (await q("SELECT COUNT(*)::int n FROM sanctions_names WHERE source NOT LIKE '%~new'")).rows[0].n;
    const re = total ? await rescreenAll() : { checked: 0, hits: 0 };
    return { report, total, ...re };
  } finally { running = false; }
}
