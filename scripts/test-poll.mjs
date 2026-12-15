// Offline tests for /api/poll (Support / Oppose with verified-resident and ward tallies) and the ward step of /api/verify.
// Run: node scripts/test-poll.mjs
import * as poll from '../functions/api/poll.js';
import * as verify from '../functions/api/verify.js';
import { wardOf } from '../lib/address.js';
import fs from 'node:fs';
const { DatabaseSync } = await import('node:sqlite'); const sdb = new DatabaseSync(':memory:');
sdb.exec(fs.readFileSync(new URL('../migrations/setup-all.sql', import.meta.url), 'utf8'));
const D1 = { prepare(sql) { let a = []; const st = { bind(...x) { a = x; return st; }, async all() { return { results: sdb.prepare(sql).all(...a) }; }, async first() { return sdb.prepare(sql).get(...a) ?? null; }, async run() { sdb.prepare(sql).run(...a); return { success: true }; } }; return st; } };
const root = new URL('../', import.meta.url);
const ASSETS = { async fetch(u) { const p = new URL(u).pathname.slice(1); try { return new Response(fs.readFileSync(new URL(p, root))); } catch (e) { return new Response('nf', { status: 404 }); } } };
const ENV = { DB: D1, TALK_SALT: 's', ASSETS };
let ok = 0, bad = 0; const t = (n, c) => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n); };
// the Census geocoder, mocked: every Portsmouth address matches; the house number picks the ward (1 Junkins Ave -> Ward 4)
let wardCalls = 0;
globalThis.fetch = async u => {
  u = String(u); const a = decodeURIComponent(new URL(u).searchParams.get('address') || '').toUpperCase();
  if (u.includes('Voting%20Districts') || u.includes('Voting Districts')) { wardCalls++; const n = +(a.match(/^\d+/) || [1])[0]; return new Response(JSON.stringify({ result: { addressMatches: [{ geographies: { 'Voting Districts': [{ NAME: 'PORTSMOUTH WARD ' + (n === 1 ? 4 : (n % 5) + 1) }] } }] } })); }
  if (a.includes('DOVER')) return new Response(JSON.stringify({ result: { addressMatches: [{ matchedAddress: '1 MAIN ST, DOVER, NH, 03820', geographies: { 'County Subdivisions': [{ NAME: 'Dover city', BASENAME: 'Dover', STATE: '33' }] } }] } }));
  const n = (a.match(/^\d+/) || ['1'])[0];
  return new Response(JSON.stringify({ result: { addressMatches: [{ matchedAddress: n + ' JUNKINS AVE, PORTSMOUTH, NH, 03801', geographies: { 'County Subdivisions': [{ NAME: 'Portsmouth city', BASENAME: 'Portsmouth', STATE: '33' }] } }] } }));
};
const call = (mod, path, method, body, cid = 'c1', headers = {}) => mod.onRequest({ request: new Request('https://agorri.com' + path, { method, headers: { 'content-type': 'application/json', 'x-agorri-client': cid, ...headers }, body: body ? JSON.stringify(body) : undefined }), env: ENV });
const vote = (choice, cid, id = 'parking') => call(poll, '/api/poll', 'POST', { town: 'portsmouth', id, choice }, cid);
const get = (cid = 'c1', id = 'parking') => call(poll, `/api/poll?town=portsmouth&id=${id}`, 'GET', null, cid);

t('wardOf reads the ward from a voting district name', wardOf({ result: { addressMatches: [{ geographies: { 'Voting Districts': [{ NAME: 'PORTSMOUTH WARD 3' }] } }] } }, 'Portsmouth', 5) === 3);
t('wardOf ignores another place and an out-of-range ward', wardOf({ result: { addressMatches: [{ geographies: { 'Voting Districts': [{ NAME: 'DOVER WARD 3' }, { NAME: 'PORTSMOUTH WARD 9' }] } }] } }, 'Portsmouth', 5) === null);

let r = await get(); let j = await r.json();
t('empty poll: nothing shown, five wards listed', r.status === 200 && j.all.shown === false && j.verified.shown === false && j.wards.length === 5 && j.mine === null);
r = await vote('s', 'c1'); j = await r.json();
t('anyone can answer; small counts are never sent', j.mine === 's' && j.all.shown === false && !('s' in j.all) && j.me.verified === false);
r = await vote('o', 'c1'); j = await r.json();
t('changing your answer replaces it', j.mine === 'o' && sdb.prepare("SELECT COUNT(*) AS n FROM poll_votes WHERE author != ''").get().n === 1);
r = await vote('', 'c1'); j = await r.json();
t('an empty choice takes the answer back', j.mine === null && sdb.prepare('SELECT COUNT(*) AS n FROM poll_votes').get().n === 0);
t('unknown decision refused', (await vote('s', 'c1', 'nope')).status === 404);
t('bad choice refused', (await vote('maybe', 'c1')).status === 400);
t('cross-site refused', (await call(poll, '/api/poll', 'POST', { town: 'portsmouth', id: 'parking', choice: 's' }, 'c1', { origin: 'https://evil.example' })).status === 403);
t('missing browser id refused', (await vote('s', '')).status === 400);

// verify: the preview step stores nothing and returns the ward
r = await call(verify, '/api/verify', 'POST', { town: 'portsmouth', address: '1 Junkins Ave', preview: true }, 'v0'); j = await r.json();
t('preview returns the match and ward without a username', r.status === 200 && j.preview === true && j.ward === 4 && /JUNKINS/.test(j.matched));
t('preview stores nothing', sdb.prepare('SELECT COUNT(*) AS n FROM talk_residents').get().n === 0);
r = await call(verify, '/api/verify', 'POST', { town: 'portsmouth', address: '1 Main St, Dover, NH', preview: true }, 'v0');
t('preview still refuses an address outside town', r.status === 400);

// a vote before the check is upgraded by the check
await vote('s', 'early');
r = await call(verify, '/api/verify', 'POST', { town: 'portsmouth', address: '1 Junkins Ave', username: 'early_bird' }, 'early'); j = await r.json();
t('verify keeps the ward', r.status === 200 && j.ward === 4);
r = await get('early'); j = await r.json();
t('an earlier answer now counts as a verified resident in that ward', j.me.verified === true && j.me.ward === 4 && sdb.prepare("SELECT verified, ward FROM poll_votes WHERE pid='parking'").get().ward === 4);
r = await call(verify, '/api/verify?town=portsmouth', 'GET', null, 'early'); j = await r.json();
t('GET verify reports the ward', j.resident && j.resident.ward === 4);
t('the address itself is never stored', !JSON.stringify(sdb.prepare('SELECT * FROM talk_residents').all()).toUpperCase().includes('JUNKINS'));

// thresholds: 24 answers hide the split, the 25th shows it; a ward shows from 10 verified answers
for (let k = 0; k < 23; k++) await vote(k % 3 ? 's' : 'o', 'r' + k);
r = await get(); j = await r.json();
t('24 answers: still hidden', j.all.shown === false);
await vote('o', 'r23'); r = await get(); j = await r.json();
t('25 answers: the split shows', j.all.shown === true && j.all.s + j.all.o === 25);
t('verified split still hidden with one verified answer', j.verified.shown === false);
for (let k = 0; k < 12; k++) await call(verify, '/api/verify', 'POST', { town: 'portsmouth', address: (k + 10) * 5 + 2 + ' Junkins Ave', username: 'res_' + k }, 'w' + k);
for (let k = 0; k < 12; k++) await vote(k < 8 ? 's' : 'o', 'w' + k);
r = await get(); j = await r.json();
t('one ward with answers and the rest under the floor: all hidden, so none can be found by subtraction', j.wards.every(w => w.shown === false && !('s' in w)));
for (let k = 0; k < 12; k++) await call(verify, '/api/verify', 'POST', { town: 'portsmouth', address: (k + 10) * 5 + 3 + ' Junkins Ave', username: 'resb_' + k }, 'x' + k);
for (let k = 0; k < 12; k++) await vote(k < 4 ? 's' : 'o', 'x' + k);
r = await get(); j = await r.json();
const w3 = j.wards.find(w => w.ward === 3), w4 = j.wards.find(w => w.ward === 4);
t('two wards over the floor show their splits', w3 && w3.shown === true && w3.s + w3.o === 12 && w4 && w4.shown === true && w4.s === 5 && w4.o === 8);
t('wards under the floor stay hidden', j.wards.filter(w => w.ward !== 3 && w.ward !== 4).every(w => w.shown === false && !('s' in w)));
t('ward lookups only for places that list wards', wardCalls > 0);
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
