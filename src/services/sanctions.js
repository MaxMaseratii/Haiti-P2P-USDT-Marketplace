// Official sanctions lists, downloaded every day: UN, US (OFAC), UK and Canada.
// Every user is checked at sign-up, at the ID check, and again after each download.
// A match freezes the account and puts it in the staff "screening" queue; staff clear false matches.
import { q, tx } from '../db.js';
import { normName } from './names.js';

const env = (k, d) => process.env[k] || d;
export const SOURCES = [
  { id: 'UN', label: 'UN Security Council', url: () => env('SANCTIONS_UN_URL', 'https://scsanctions.un.org/resources/xml/en/consolidated.xml'), parse: (t) => parseUn(t) },
  { id: 'OFAC', label: 'US Treasury OFAC (SDN)', url: () => env('SANCTIONS_OFAC_URL', 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV'), alt: 'https://www.treasury.gov/ofac/downloads/sdn.csv', parse: (t) => parseOfac(t, 1) },
  { id: 'OFAC_ALT', label: 'US Treasury OFAC (other names)', url: () => env('SANCTIONS_OFAC_ALT_URL', 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/ALT.CSV'), alt: 'https://www.treasury.gov/ofac/downloads/alt.csv', parse: (t) => parseOfac(t, 3) },
  { id: 'UK', label: 'UK Sanctions List (FCDO)', url: () => env('SANCTIONS_UK_URL', 'https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.csv'), parse: (t) => parseUk(t) },
  { id: 'CA', label: 'Canada (SEMA)', url: () => env('SANCTIONS_CA_URL', 'https://www.international.gc.ca/world-monde/assets/office_docs/international_relations-relations_internationales/sanctions/sema-lmes.xml'), parse: (t) => parseCa(t) },
];

// ---------- parsers (tolerant: a list we cannot read is reported, never half-loaded) ----------
export function csvRows(text) {
  const rows = []; let row = [], cell = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const clean = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&apos;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const isName = (s) => s && s !== '-0-' && /[A-Za-z]/.test(s);
// "CHERIZIER, Jimmy" -> "Jimmy CHERIZIER"; the token check ignores order anyway.
const flip = (s) => (s.includes(',') ? s.split(',').reverse().map((x) => x.trim()).join(' ') : s);

// OFAC SDN.CSV: ent_num, name, type, program, ...  ALT.CSV: ent_num, alt_num, alt_type, alt_name, ...
export function parseOfac(text, col) {
  return csvRows(text).map((r) => clean(r[col])).filter(isName).map(flip);
}
// UN consolidated XML: <INDIVIDUAL> FIRST_NAME..FOURTH_NAME + <ALIAS_NAME>; <ENTITY> FIRST_NAME + <ALIAS_NAME>.
export function parseUn(text) {
  const out = [];
  for (const m of text.matchAll(/<(INDIVIDUAL|ENTITY)>([\s\S]*?)<\/\1>/g)) {
    const b = m[2], tag = (t) => clean((b.match(new RegExp(`<${t}>([^<]*)</${t}>`)) || [])[1]);
    out.push([tag('FIRST_NAME'), tag('SECOND_NAME'), tag('THIRD_NAME'), tag('FOURTH_NAME')].filter(Boolean).join(' '));
    for (const a of b.matchAll(/<ALIAS_NAME>([^<]*)<\/ALIAS_NAME>/g)) out.push(clean(a[1]));
  }
  return out.filter(isName);
}
// UK list CSV: a header row with "Name 1" … "Name 6" (Name 6 = surname or the full name of an entity).
export function parseUk(text) {
  const rows = csvRows(text.replace(/^﻿/, ''));
  const h = rows.findIndex((r) => r.some((c) => /^name\s*6$/i.test(clean(c))));
  if (h < 0) return [];
  const idx = [1, 2, 3, 4, 5, 6].map((n) => rows[h].findIndex((c) => new RegExp(`^name\\s*${n}$`, 'i').test(clean(c))));
  return rows.slice(h + 1).map((r) => idx.filter((i) => i >= 0).map((i) => clean(r[i])).filter(Boolean).join(' ')).filter(isName);
}
// Canada SEMA XML: <record> with <GivenName>, <LastName>, <EntityOrShip>, <Aliases>.
export function parseCa(text) {
  const out = [];
  for (const m of text.matchAll(/<record>([\s\S]*?)<\/record>/gi)) {
    const b = m[1], tag = (t) => clean((b.match(new RegExp(`<${t}>([^<]*)</${t}>`, 'i')) || [])[1]);
    const person = [tag('GivenName'), tag('LastName')].filter(Boolean).join(' ');
    if (person) out.push(person);
    if (tag('EntityOrShip')) out.push(tag('EntityOrShip'));
    for (const a of tag('Aliases').split(/[;,]/)) if (a.trim()) out.push(a.trim());
  }
  return out.filter(isName);
}

// ---------- matching ----------
// A match = the same words in any order (Jimmy Cherizier = CHERIZIER, Jimmy), or every word of a
// listed name of 2+ words found in the person's name (a middle name does not hide a listed person).
const words = (s) => normName(s).split(' ').filter((w) => w.length > 1);
export function matches(personName, listedNorms) {
  const mine = new Set(words(personName));
  if (mine.size < 2) return null;
  for (const n of listedNorms) {
    const theirs = n.split(' ').filter((w) => w.length > 1);
    if (theirs.length < 2) continue;
    if (theirs.every((w) => mine.has(w))) return n;
  }
  return null;
}

// Index by word so a check looks only at listed names sharing a rare word with the person.
let index = null;
async function loadIndex() {
  if (index) return index;
  const rows = (await q('SELECT source, norm FROM sanctions_names')).rows;
  const byWord = new Map();
  for (const r of rows) for (const w of new Set(r.norm.split(' ').filter((x) => x.length > 1))) {
    if (!byWord.has(w)) byWord.set(w, []);
    byWord.get(w).push(r);
  }
  index = { byWord, size: rows.length };
  return index;
}
export const resetIndex = () => { index = null; };

export async function check(personName) {
  const ix = await loadIndex();
  if (!ix.size) return null;
  const cands = new Map();
  for (const w of new Set(words(personName))) for (const r of ix.byWord.get(w) || []) cands.set(r.source + '|' + r.norm, r);
  for (const r of cands.values()) if (matches(personName, [r.norm])) return { source: r.source, norm: r.norm };
  return null;
}

// Record a hit and freeze the account, unless staff already cleared this same match.
export async function screenOne(c, userId, name) {
  const hit = await check(name);
  if (!hit) return false;
  const seen = (await c.query('SELECT 1 FROM screening_hits WHERE user_id=$1 AND matched_name=$2', [userId, hit.norm])).rowCount;
  if (seen) return false; // already in the queue, or cleared by staff after review
  await c.query('INSERT INTO screening_hits (user_id, list_name, matched_name) VALUES ($1,$2,$3)', [userId, hit.source, hit.norm]);
  await c.query("UPDATE users SET banned = true WHERE id=$1 AND role = 'USER'", [userId]);
  return true;
}

// ---------- daily download ----------
export async function refresh({ fetcher = fetch } = {}) {
  const report = [];
  for (const s of SOURCES) {
    try {
      let text = null, why = '';
      for (const u of [s.url(), s.alt].filter(Boolean)) { // the official address, then the older one
        try {
          const res = await fetcher(u, { headers: { 'user-agent': 'AyitiP2P-screening/1.0' }, redirect: 'follow' });
          if (res.ok) { text = await res.text(); break; }
          why = 'HTTP ' + res.status;
        } catch (e) { why = e.message; }
      }
      if (text == null) throw new Error(why || 'download failed');
      const names = [...new Set(s.parse(text).map((n) => normName(n)).filter((n) => n.includes(' ')))];
      if (names.length < 20) throw new Error(`only ${names.length} names read: the file format may have changed`);
      await tx(async (c) => {
        await c.query('DELETE FROM sanctions_names WHERE source=$1', [s.id]);
        for (let i = 0; i < names.length; i += 1000) {
          const part = names.slice(i, i + 1000);
          await c.query('INSERT INTO sanctions_names (source, norm) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [s.id, part]);
        }
        await c.query(`INSERT INTO sanctions_sources (source, label, names, ok_at, error) VALUES ($1,$2,$3,now(),NULL)
          ON CONFLICT (source) DO UPDATE SET label=$2, names=$3, ok_at=now(), error=NULL`, [s.id, s.label, names.length]);
      });
      report.push({ source: s.id, names: names.length });
    } catch (e) {
      await q(`INSERT INTO sanctions_sources (source, label, names, error, error_at) VALUES ($1,$2,0,$3,now())
        ON CONFLICT (source) DO UPDATE SET error=$3, error_at=now()`, [s.id, s.label, String(e.message).slice(0, 300)]);
      report.push({ source: s.id, error: e.message });
    }
  }
  resetIndex();
  return report;
}

// After a download: check every account again (names on the account and on the approved ID).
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

// Once a day (and 2 minutes after start): download, then re-check everyone.
let last = 0, running = false;
export async function dailyTick(force = false) {
  if (running || (!force && Date.now() - last < 24 * 3600 * 1000)) return null;
  running = true;
  try {
    const report = await refresh();
    last = Date.now();
    const total = (await q('SELECT COUNT(*)::int n FROM sanctions_names')).rows[0].n;
    const re = total ? await rescreenAll() : { checked: 0, hits: 0 };
    return { report, total, ...re };
  } finally { running = false; }
}
