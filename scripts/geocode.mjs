// Geocodes the addresses on the site for the map: board cases, new construction, home sales, schools, parks, police and
// fire stations, and event venues with a street address. Uses the U.S. Census Bureau's batch geocoder (free, no key)
// and writes data/<town>/geo.json: { as_of, source, points: { "<street>|<city>": [lat, lon] }, missed: { key: date } }.
// Only new addresses are sent; a miss is retried after 14 days. Run by .github/workflows/geocode.yml, or by hand:
//   node scripts/geocode.mjs            (every live town)
//   node scripts/geocode.mjs --dry      (list what it would send, without calling the geocoder)
// The page keys points the same way (index.html geoKey), so keep geoKey() here and there in step.
import fs from 'node:fs'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const DRY = process.argv.includes('--dry');
const TODAY = new Date().toISOString().slice(0, 10);
const BATCH = 'https://geocoding.geo.census.gov/geocoder/locations/addressbatch';

export function norm(s) {
  return String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'ave').replace(/\broad\b/g, 'rd')
    .replace(/\bcourt\b/g, 'ct').replace(/\blane\b/g, 'ln').replace(/\bboulevard\b/g, 'blvd').replace(/\bdrive\b/g, 'dr').replace(/\bsquare\b/g, 'sq').replace(/\s+/g, ' ').trim();
}
// "94 Langdon St and 98 Cornwall St" -> the first; "210 West Rd, Units 11 and 12" -> "210 West Rd"
export function street(a) { return String(a || '').replace(/\s*\(.*$/, '').split(',')[0].split(/\s+(?:and|&)\s+/i)[0].replace(/\s+(?:units?|apt|suite|ste|#)\s*[\w-]+.*$/i, '').trim(); }
export function geoKey(a, city) { return norm(street(a)) + '|' + norm(city); }
// the city written in an address ("170 Court Street, Portsmouth, NH 03801"), else the default
export function cityOf(a, def) { const p = String(a || '').replace(/\([^)]*\)/g, '').split(',').map(s => s.trim()); const c = p[1] || ''; return c && /^[A-Za-z][A-Za-z .'-]*$/.test(c) && !/^(units?|apt|suite|ste|map|tax|lot|nh|ca|new hampshire|california)\b/i.test(c) ? c : def; }
const hasNumber = a => /^\d+[a-z]?\s+\S+/i.test(street(a)) && !/^0\s/.test(street(a));
const VENUE = /(\d+[A-Za-z]?\s+(?:[A-Z][\w'.-]*\s+){0,4}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Way|Pl|Place|Ct|Court|Blvd|Sq|Square|Hwy|Highway|Pkwy|Ter|Terrace|Cir|Circle|Pike|Plaza|Row)\b\.?)/;

export function collect(townId) {
  const reg = read('towns.json'); const t = reg.towns.find(x => x.id === townId); const f = t.files || {}; const out = new Map();
  const state = t.state || 'NH'; const subName = id => ((t.subtowns || []).find(s => s.id === id) || {}).name || t.name;
  const add = (a, city, why) => { if (!a || !hasNumber(a)) return; const c = cityOf(a, city || t.name); const k = geoKey(a, c); if (!out.has(k)) out.set(k, { street: street(a), city: c, state, why }); };
  const recFiles = f.records ? [...new Set(Object.values(f.records))] : f.record ? [f.record] : [];
  for (const rf of recFiles) { let R; try { R = read(rf); } catch (e) { continue; } const city = (R.town && R.town.name) || t.name;
    (R.board_meetings || []).forEach(m => (m.items || []).forEach(i => add(i.address, city, 'case'))); }
  const opt = k => { try { return f[k] ? read(f[k]) : null; } catch (e) { return null; } };
  const C = opt('construction'); if (C) (C.projects || []).forEach(p => add(p.address, p.town ? subName(p.town) : t.name, 'project'));
  const L = opt('local'); if (L) {
    const H = L.housing || {}; (H.sales || []).forEach(s => add(s.addr, s.town || t.name, 'sale'));
    (L.events || []).forEach(e => { const m = String(e.venue || '').match(VENUE); if (m) add(m[1], e.town || t.name, 'event'); });
    const SF = L.safety || {}; ['police', 'fire'].forEach(k => { const d = SF[k]; if (!d) return; add(d.address, t.name, k); (d.stations || []).forEach(s => add(s.address, t.name, k)); });
  }
  const P = opt('parks'); if (P) (P.facilities || []).forEach(x => add(x.address, x.town || t.name, 'park'));
  const GV = opt('gov'); if (GV) (GV.buildings || []).forEach(x => { if (typeof x.lat !== 'number') add(x.address, x.town || t.name, 'gov'); });
  const S = opt('schools'); if (S) (S.districts || []).forEach(d => (d.schools || []).forEach(x => add(x.address, x.town || t.name, 'school')));
  return { town: t, list: out };
}

function csvRow(line) { const out = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; }
export function parseBatch(text) {
  const got = {};
  for (const line of String(text).split(/\r?\n/)) { if (!line.trim()) continue; const r = csvRow(line); const id = r[0], match = r[2], ll = r[5];
    if (match === 'Match' && ll && /^-?\d/.test(ll)) { const [lon, lat] = ll.split(',').map(Number); if (isFinite(lat) && isFinite(lon)) got[id] = [Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6]; } }
  return got;
}
async function geocode(rows) {
  const got = {};
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const csv = chunk.map((r, j) => [i + j, r.street, r.city, r.state, ''].map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n');
    const fd = new FormData(); fd.append('addressFile', new Blob([csv], { type: 'text/csv' }), 'addresses.csv'); fd.append('benchmark', 'Public_AR_Current');
    let text = '';
    for (let tries = 0; tries < 3 && !text; tries++) { try { const r = await fetch(BATCH, { method: 'POST', body: fd }); if (r.ok) text = await r.text(); else await new Promise(s => setTimeout(s, 5000)); } catch (e) { await new Promise(s => setTimeout(s, 5000)); } }
    if (!text) { console.log(`  geocoder did not answer for ${chunk.length} addresses; they wait for the next run`); continue; }
    const g = parseBatch(text); for (const id in g) got[+id] = g[id];
  }
  return got;
}

async function main() {
  const reg = read('towns.json');
  for (const t of reg.towns.filter(x => x.status === 'live' && x.kind !== 'State')) {
    const file = path.join(ROOT, 'data', t.id, 'geo.json');
    let G = { as_of: TODAY, source: { label: 'U.S. Census Bureau Geocoder', url: 'https://geocoding.geo.census.gov/geocoder/' }, note: 'Street addresses on the site, matched to map points by the Census Bureau geocoder. Written by scripts/geocode.mjs.', points: {}, missed: {} };
    try { G = { ...G, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) {}
    const { list } = collect(t.id);
    const stale = d => !d || (Date.parse(TODAY) - Date.parse(d)) / 864e5 >= 14;
    const keys = [...list.keys()].filter(k => !G.points[k] && stale(G.missed[k]));
    console.log(`${t.id}: ${list.size} addresses, ${Object.keys(G.points).length} already placed, ${keys.length} to look up`);
    if (DRY) { keys.slice(0, 15).forEach(k => console.log('  ' + JSON.stringify(list.get(k)))); continue; }
    if (keys.length) {
      const rows = keys.map(k => list.get(k)); const got = await geocode(rows); let n = 0;
      keys.forEach((k, i) => { if (got[i]) { G.points[k] = got[i]; delete G.missed[k]; n++; } else G.missed[k] = TODAY; });
      console.log(`  placed ${n}, missed ${keys.length - n}`);
      G.as_of = TODAY;
    }
    const sortObj = o => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]));
    fs.writeFileSync(file, JSON.stringify({ as_of: G.as_of, source: G.source, note: G.note, points: sortObj(G.points), missed: sortObj(G.missed) }, null, 1) + '\n');
  }
}
if (import.meta.url === 'file://' + process.argv[1]) main().catch(e => { console.error(e); process.exit(1); });
