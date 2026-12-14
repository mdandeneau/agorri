// Offline tests for scripts/geocode.mjs, and that the page keys map points the same way. Run: node scripts/test-geocode.mjs
import fs from 'node:fs'; import path from 'node:path';
import { geoKey, street, cityOf, parseBatch, collect } from './geocode.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
let ok = 0, bad = 0; const t = (n, c) => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n); };

t('street: the first of two addresses', street('94 Langdon St and 98 Cornwall St') === '94 Langdon St');
t('street: units and parentheses dropped', street('210 West Rd, Units 11 and 12') === '210 West Rd' && street('43 Tamworth Road (Map 202, Lot 1)') === '43 Tamworth Road');
t('city: read from the address, else the default', cityOf('170 Court Street, Portsmouth, NH 03801', 'X') === 'Portsmouth' && cityOf('131 Kearsarge Rd, North Conway', 'Conway') === 'North Conway' && cityOf('210 West Rd, Units 11 and 12', 'Portsmouth') === 'Portsmouth');
t('key: street words shortened the way the page does', geoKey('134 Pleasant Street', 'Portsmouth') === geoKey('134 Pleasant St', 'portsmouth'));
const CSV = `"0","134 Pleasant St, Portsmouth, NH, ","Match","Exact","134 PLEASANT ST, PORTSMOUTH, NH, 03801","-70.756393,43.074421","1234","L"\n"1","0 Melbourne St, Portsmouth, NH, ","No_Match"\n"2","x","Tie"`;
const g = parseBatch(CSV);
t('batch: a match becomes [lat, lon]; misses and ties are left out', g[0] && g[0][0] === 43.074421 && g[0][1] === -70.756393 && !g[1] && !g[2]);
const c = collect('portsmouth');
t('collects board cases, sales, schools, parks and stations', [...c.list.values()].some(v => v.why === 'case') && [...c.list.values()].some(v => v.why === 'sale') && [...c.list.values()].some(v => v.why === 'fire'));
t('vacant lots ("0 Melbourne St") are not sent', ![...c.list.values()].some(v => /^0\s/.test(v.street)));

// the page's own key functions (index.html) must agree with the script's
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const grab = re => { const m = html.match(re); if (!m) throw new Error('not found: ' + re); return m[0]; };
const src = [grab(/function cnNorm\(s\)\{[^\n]*?\}/), grab(/const geoStreet=[^\n]*?;\n/), grab(/const geoCity=[^\n]*?\};\n/)].join('\n');
const page = new Function(src + '\nreturn (a, c) => cnNorm(geoStreet(a)) + "|" + cnNorm(geoCity(a, c));')();
const samples = [['134 Pleasant Street', 'Portsmouth'], ['170 Court Street, Portsmouth, NH 03801', 'Portsmouth'], ['77 Northbrook Cir Unit E37, Conway', 'Mount Washington Valley'], ['58 Humphrey’s Court', 'Portsmouth'], ['650 Borthwick Ave and 100 Coakley Rd', 'Portsmouth']];
t('the page and the script make the same keys', samples.every(([a, c0]) => page(a, c0) === geoKey(a, cityOf(a, c0))));

console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
