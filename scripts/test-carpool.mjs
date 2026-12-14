// Offline tests for the school carpool (/api/carpool). Run: node scripts/test-carpool.mjs
import fs from 'node:fs'; import path from 'node:path';
import * as cp from '../functions/api/carpool.js';
import { hash } from '../lib/follow.js';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { DatabaseSync } = await import('node:sqlite'); const sdb = new DatabaseSync(':memory:');
sdb.exec(fs.readFileSync(path.join(ROOT, 'migrations/setup-all.sql'), 'utf8'));
const D1 = { prepare(sql) { let a = []; const st = { bind(...x) { a = x; return st; }, async all() { return { results: sdb.prepare(sql).all(...a) }; }, async first() { return sdb.prepare(sql).get(...a) ?? null; }, async run() { const i = sdb.prepare(sql).run(...a); return { success: true, meta: { changes: i.changes } }; } }; return st; } };
let ok = 0, bad = 0; const t = (n, c) => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n); };
const sent = []; globalThis.fetch = async (u, init) => { sent.push({ u: String(u), body: JSON.parse(init.body) }); return new Response('{"id":"x"}', { status: 200 }); };
const FILES = { '/towns.json': { towns: [{ id: 'testtown', name: 'Testtown', files: { schools: 'data/testtown/schools.json' } }] },
  '/data/testtown/schools.json': { districts: [{ name: 'Testtown School District', schools: [{ name: 'Elm Street School' }, { name: 'Testtown High School' }] }, { name: 'Testtown Community College', schools: [{ name: 'Main Campus' }] }] } };
const MOD = 'm'.repeat(24);
const ENV = { DB: D1, TALK_SALT: 's', RESEND_API_KEY: 're_test', MOD_TOKEN: MOD, ASSETS: { fetch: async u => new Response(JSON.stringify(FILES[new URL(u).pathname] || {}), { status: FILES[new URL(u).pathname] ? 200 : 404 }) } };
const SITE = 'https://agorri.com';
const post = (body, cid, o = {}) => cp.onRequest({ request: new Request(SITE + '/api/carpool', { method: 'POST', headers: { 'content-type': 'application/json', 'x-agorri-client': cid, 'cf-connecting-ip': o.ip || '1.1.1.1', ...(o.mod ? { 'x-agorri-mod': o.mod } : {}), ...(o.origin ? { origin: o.origin } : {}) }, body: JSON.stringify({ town: 'testtown', ...body }) }), env: ENV });
const get = (cid, o = {}) => cp.onRequest({ request: new Request(SITE + '/api/carpool?' + (o.q || 'town=testtown'), { headers: { 'x-agorri-client': cid, ...(o.mod ? { 'x-agorri-mod': o.mod } : {}) } }), env: ENV });
const now = new Date().toISOString();
const KEY = c => (c + 'k').repeat(12).slice(0, 30);
async function resident(cid, email, confirmed = 1) {
  sdb.prepare('INSERT INTO talk_residents (author, town, addr, username, method, at) VALUES (?, ?, ?, ?, ?, ?)').run(await hash(cid, 's'), 'testtown', 'addr-' + cid, 'user_' + cid, 'census', now);
  const s = sdb.prepare("INSERT INTO mail_subscribers (email, token, status, created) VALUES (?, ?, 'active', ?) RETURNING id").get(email, 'tok-' + cid, now);
  sdb.prepare('INSERT INTO mail_devices (key_hash, sub_id, confirmed, confirm_token, created) VALUES (?, ?, ?, ?, ?)').run(await hash('mailkey|' + KEY(cid), 's'), s.id, confirmed, 'ct-' + cid, now);
}
const ALL = Object.fromEntries(cp.ATTEST.map(k => [k, true]));
const join = (cid, first, last, school = 'Elm Street School', attest = ALL, area = '') => post({ action: 'join', key: KEY(cid), school, first, last, area, attest }, cid);
await get('x'); // creates the tables

let r = await join('a', 'Ann', 'Smith');
t('joining needs an address check', r.status === 403 && (await r.json()).need === 'verify');
await resident('a', 'ann@example.com', 0);
r = await join('a', 'Ann', 'Smith');
t('and a confirmed email', r.status === 403 && (await r.json()).need === 'email');
sdb.prepare('UPDATE mail_devices SET confirmed = 1').run();
r = await join('a', 'Ann', 'Smith', 'Some Other School');
t('only schools in the town’s own list', r.status === 400);
r = await join('a', 'Ann', 'Smith', 'Main Campus');
t('colleges are left out', r.status === 400);
r = await join('a', 'Ann', 'Smith', 'Elm Street School', { ...ALL, license: false });
t('every attestation must be checked', r.status === 400);
r = await join('a', 'Ann', 'Smith', 'Elm Street School', ALL, 'South End'); let j = await r.json();
t('a resident with a confirmed email asks to join, and waits', r.status === 200 && j.member.status === 'pending' && j.member.name === 'Ann S.');
const A = j.member.id;
const row = sdb.prepare('SELECT * FROM pool_members WHERE id = ?').get(A);
t('only the first name and last initial are kept', row.first === 'Ann' && row.initial === 'S' && !JSON.stringify(row).includes('Smith'));
t('the attestations are recorded with their time', JSON.parse(row.attested).license === true && !!JSON.parse(row.attested).at);
r = await join('a', 'Ann', 'Smith');
t('joining twice is refused', r.status === 409);
r = await post({ action: 'ride', key: KEY('a'), school: 'Elm Street School', kind: 'offer', dir: 'to', days: ['Mon'] }, 'a');
t('a family waiting for approval can’t post rides', r.status === 403);

// the first families: an admin approves them
r = await post({ action: 'approve', id: A }, 'a');
t('only an admin approves', r.status === 403);
sent.length = 0;
r = await post({ action: 'approve', id: A }, 'admin', { mod: MOD });
t('the admin approves the first family, who gets an email', r.status === 200 && sent.length === 1 && sent[0].body.to[0] === 'ann@example.com' && /Elm Street School carpool/.test(sent[0].body.subject));
await resident('b', 'bo@example.com'); r = await join('b', 'Bo', 'Jones'); const B = (await r.json()).member.id;
await post({ action: 'approve', id: B }, 'admin', { mod: MOD });

// then the community: two vouches from approved members at the same school
await resident('c', 'cy@example.com'); r = await join('c', 'Cy', 'Lee', 'Elm Street School', ALL, 'West End'); const C = (await r.json()).member.id;
await resident('h', 'hal@example.com'); r = await join('h', 'Hal', 'Ng', 'Testtown High School'); const H = (await r.json()).member.id; await post({ action: 'approve', id: H }, 'admin', { mod: MOD });
r = await post({ action: 'vouch', key: KEY('h'), id: C }, 'h');
t('members at another school can’t vouch', r.status === 403);
r = await post({ action: 'vouch', key: KEY('c'), id: C }, 'c');
t('nobody vouches for themselves', r.status === 403 || r.status === 400);
r = await post({ action: 'vouch', key: KEY('a'), id: C }, 'a'); j = await r.json();
t('one vouch is not enough', j.vouches === 1 && !j.approved);
r = await post({ action: 'vouch', key: KEY('a'), id: C }, 'a'); j = await r.json();
t('the same member vouching twice counts once', j.vouches === 1);
sent.length = 0;
r = await post({ action: 'vouch', key: KEY('b'), id: C }, 'b'); j = await r.json();
t('two vouches approve the family, who gets an email', j.vouches === 2 && j.approved && sent.length === 1 && sent[0].body.to[0] === 'cy@example.com');

// what members see, and what others don't
r = await get('a'); j = await r.json(); const E = j.at['Elm Street School'];
t('members see the other families as first name and last initial', E && E.members.map(m => m.name).sort().join() === 'Ann S.,Bo J.,Cy L.');
t('no email address or last name anywhere', !JSON.stringify(j).includes('@') && !/Smith|Jones|Lee\b/.test(JSON.stringify(j)));
r = await get('zz'); j = await r.json();
t('someone who is not a member sees only how many families each school has', Object.keys(j.at).length === 0 && j.schools.find(s => s.school === 'Elm Street School').members === 3);

// rides
r = await post({ action: 'ride', key: KEY('a'), school: 'Elm Street School', kind: 'offer', dir: 'to', days: [] }, 'a');
t('a ride needs a day', r.status === 400);
r = await post({ action: 'ride', key: KEY('a'), school: 'Elm Street School', kind: 'offer', dir: 'to', days: ['Mon'], note: '$5 a ride' }, 'a');
t('no money changes hands', r.status === 400);
r = await post({ action: 'ride', key: KEY('a'), school: 'Elm Street School', kind: 'offer', dir: 'to', days: ['Mon'], note: 'Text 603-555-0101' }, 'a');
t('no phone numbers in posts', r.status === 400);
r = await post({ action: 'ride', key: KEY('a'), school: 'Elm Street School', kind: 'offer', dir: 'to', days: ['Thu', 'Mon', 'Mon', 'Sat'], time: '8:05 AM', area: 'South End', seats: 9 }, 'a'); j = await r.json();
t('a member posts a ride: days in order, seats capped', r.status === 200 && j.ride.days.join() === 'Mon,Thu' && j.ride.seats === 6);
const R1 = j.ride.id;

// messages
r = await post({ action: 'message', key: KEY('a'), id: R1, text: 'Is this still open for Monday?' }, 'a');
t('nobody messages their own post', r.status === 400);
r = await post({ action: 'message', key: KEY('h'), id: R1, text: 'Could my son ride on Mondays?' }, 'h');
t('members of other schools can’t message', r.status === 403);
sent.length = 0;
r = await post({ action: 'message', key: KEY('c'), id: R1, text: 'We live nearby. Could Mondays work for us too?' }, 'c');
const m = sent[0] && sent[0].body;
t('a member’s message goes to the poster by email, with the sender as reply-to', r.status === 200 && m && m.to[0] === 'ann@example.com' && m.reply_to === 'cy@example.com' && /Cy L\./.test(m.subject));
t('the message is not stored', !JSON.stringify(sdb.prepare('SELECT * FROM pool_log').all()).includes('nearby'));
r = await post({ action: 'message', key: KEY('c'), id: R1, text: 'Following up on Mondays.' }, 'c');
t('one message per post per member', r.status === 429);
const block = m.text.match(/block=(\w+)/)[1];
r = await get('x', { q: 'block=' + block });
t('the poster can stop that member messaging them', r.status === 200 && /Stopped/.test(await r.text()));
r = await post({ action: 'ride', key: KEY('a'), school: 'Elm Street School', kind: 'need', dir: 'from', days: ['Fri'] }, 'a'); const R2 = (await r.json()).ride.id;
r = await post({ action: 'message', key: KEY('c'), id: R2, text: 'I can do Friday pickups.' }, 'c');
t('a stopped member can’t message them again', r.status === 403);

// reports suspend a member until an admin looks
await resident('d', 'dee@example.com'); r = await join('d', 'Dee', 'Ray'); const Dm = (await r.json()).member.id; await post({ action: 'approve', id: Dm }, 'admin', { mod: MOD });
r = await post({ action: 'ride', key: KEY('d'), school: 'Elm Street School', kind: 'offer', dir: 'both', days: ['Tue'] }, 'd');
await post({ action: 'report', key: KEY('a'), id: Dm, reason: 'Asked for money' }, 'a');
await post({ action: 'report', key: KEY('a'), id: Dm, reason: 'Asked for money' }, 'a');
t('one member reporting twice counts once', sdb.prepare('SELECT status, reports FROM pool_members WHERE id = ?').get(Dm).status === 'approved');
await post({ action: 'report', key: KEY('b'), id: Dm, reason: 'Unsafe driving or behavior' }, 'b');
t('two members reporting suspend them', sdb.prepare('SELECT status FROM pool_members WHERE id = ?').get(Dm).status === 'suspended');
r = await get('a'); j = await r.json();
t('a suspended member and their rides drop out of view', !j.at['Elm Street School'].members.some(x => x.name === 'Dee R.') && !j.at['Elm Street School'].rides.some(x => x.by === 'Dee R.'));
r = await get('admin', { mod: MOD }); j = await r.json();
t('the admin sees them for review', j.admin.some(x => x.id === Dm && x.status === 'suspended' && x.reports === 2));
await post({ action: 'reinstate', id: Dm }, 'admin', { mod: MOD });
t('the admin can reinstate them', sdb.prepare('SELECT status, reports FROM pool_members WHERE id = ?').get(Dm).reports === 0);
await post({ action: 'remove', id: Dm }, 'admin', { mod: MOD });
r = await join('d', 'Dee', 'Ray');
t('or remove them, for good', r.status === 403);

// leaving
r = await post({ action: 'leave', key: KEY('a'), school: 'Elm Street School' }, 'a');
t('a member can leave, and their rides close', (await r.json()).ok && sdb.prepare("SELECT COUNT(*) n FROM pool_rides WHERE member_id = ? AND status = 'open'").get(A).n === 0);
r = await post({ action: 'join', key: KEY('a'), school: 'Elm Street School', first: 'Ann', last: 'Smith', attest: ALL }, 'a', { origin: 'https://evil.example' });
t('cross-site posts refused', r.status === 403);

console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
