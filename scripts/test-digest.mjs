// Offline tests for the weekly email (/api/digest, lib/digest.js and the Sunday send in /api/notify). Run: node scripts/test-digest.mjs
import fs from 'node:fs'; import path from 'node:path';
import * as dg from '../functions/api/digest.js';
import * as fol from '../functions/api/follow.js';
import { buildDigest, digestSections, runDigest, normStreet, isDigestRun, digestWeek, schoolsOf, markRun, digestReady } from '../lib/digest.js';
import { loadTownData, subIds } from '../lib/follow.js';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { DatabaseSync } = await import('node:sqlite'); const sdb = new DatabaseSync(':memory:');
sdb.exec(fs.readFileSync(path.join(ROOT, 'migrations/setup-all.sql'), 'utf8'));
const D1 = { prepare(sql) { let a = []; const st = { bind(...x) { a = x; return st; }, async all() { return { results: sdb.prepare(sql).all(...a) }; }, async first() { return sdb.prepare(sql).get(...a) ?? null; }, async run() { sdb.prepare(sql).run(...a); return { success: true }; } }; return st; } };
let ok = 0, bad = 0; const t = (n, c) => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n); };
const sent = []; globalThis.fetch = async (u, init) => { sent.push({ u: String(u), body: JSON.parse(init.body) }); return new Response('{"id":"x"}', { status: 200 }); };

// ---- a small fake town; "today" is Sunday, Dec 20, 2026 ----
const TODAY = '2026-12-20';
const record = { town: { body: 'City Council' }, next_council_meeting: { date: '2026-12-21', items: [{ item: 'Public hearing on the capital plan' }, { item: 'Third reading of the sewer ordinance' }] },
  meetings_ahead: [{ date: '2026-12-22', time: '6:00 PM', body: 'Fire Commission', title: 'The FY28 fire budget is presented.' }, { date: '2027-02-01', time: '7 PM', body: 'Far Away Board', title: 'Not this week' }],
  board_meetings: [{ body: 'Zoning Board of Adjustment', date: '2026-12-22', headline: 'Legal notice for Dec 22: seven petitions', items: [{ address: '413 Islington St', request: 'Replace the outbuilding with two attached garages.', decision: null }] },
    { body: 'Planning Board', date: '2026-12-17', headline: 'Agenda for Dec 17', items: [{ address: '921 Islington Street', request: 'Amended site plan.', decision: 'Approved' }, { address: '50 Whidden St', request: 'Wetland permit.', decision: null }] }],
  issues: [{ id: 'garage', title: 'Parking garage', status: 'Under review', next: 'Dec 21: public hearing' }, { id: 'done', title: 'Old thing', status: 'Adopted Nov 2', next: 'Starts Jan 1' }, { id: 'quiet', title: 'Quiet thing', status: 'In study', next: 'No date set' }],
  council_meetings: [{ body: 'City Council', date: '2026-12-14', decisions: [{ title: 'Approved the school meals pilot', outcome: 'passed 8-0' }] }, { body: 'City Council', date: '2026-11-16', decisions: [{ title: 'Too old to list', outcome: 'passed' }] }] };
const local = { events: [{ date: '2026-12-23', time: '6 pm', title: 'Candlelight Stroll', venue: 'Strawbery Banke', url: 'https://example.org/stroll' }, { date: '2026-11-01', title: 'Long gone' }],
  notices: [{ date: '2026-12-19', until: '2026-12-24', kind: 'Road closure', title: 'Islington Street closed at Bartlett', detail: 'Water main work.' }, { date: '2026-12-01', until: '2026-12-02', kind: 'Parking', title: 'Old parking notice', detail: '' }],
  housing: { sales: [{ addr: '737 Islington St', price: 375000, date: '2026-12-10' }, { addr: '2 Truman Place', price: 859000, date: '2026-12-11' }] } };
const schools = { districts: [{ name: 'Test District', upcoming: [{ date: '2027-01-05', time: '6:30 pm', title: 'School Board meeting: initial FY28 budget presentation', venue: 'City Hall' }, { date: '2026-12-22', time: '9 am', title: 'School Board Facilities Committee', venue: 'City Hall' }],
  issues: [{ title: 'Next year\'s school budget is starting', open: true, next: 'Jan 5: first budget presentation' }, { title: 'Closed matter', status: 'Done' }],
  schools: [{ name: 'Dondero Elementary School', short: 'Dondero', events: [{ date: '2026-12-22', time: '6 pm', title: 'Winter concert' }, { date: '2027-03-01', title: 'Too far out' }] }, { name: 'Little Harbour Elementary School' }] }] };
const construction = { projects: [{ id: 'isl-303', name: '303 Islington St', address: '303 Islington St', match: ['303 Islington St'], kind: 'Apartments', what: 'Seven apartments.' }] };
const files = () => ({ '/towns.json': { towns: [{ id: 'testtown', name: 'Testtown', status: 'live' }, { id: 'paused', name: 'Paused', status: 'live', paused: { since: '2026-11-01' } }, { id: 'valley', name: 'The Valley', status: 'live', subtowns: [{ id: 'north', name: 'North', of: 'conway' }, { id: 'conway', name: 'Conway' }, { id: 'bartlett', name: 'Bartlett' }] }] }, '/data/testtown/record.json': record, '/data/testtown/local.json': local, '/data/testtown/schools.json': schools, '/data/testtown/construction.json': construction,
  '/data/valley/record-conway.json': { town: { name: 'Conway', body: 'Board of Selectmen' }, next_council_meeting: { date: '2026-12-22', items: [{ item: 'Budget hearing' }] }, issues: [{ id: 'cap', title: 'School tax cap', status: 'In progress', next: 'Jan 12: deliberative session' }] },
  '/data/valley/record-bartlett.json': { town: { name: 'Bartlett', body: 'Board of Selectmen' }, council_meetings: [{ date: '2026-12-15', decisions: [{ title: 'Set the plowing contract', outcome: 'passed 3-0' }] }], issues: [] } });
const load = async p => { const f = files()[p]; return f ? JSON.parse(JSON.stringify(f)) : null; };
const ASSETS = { fetch: async req => { const f = files()[new URL(req.url).pathname]; return f ? new Response(JSON.stringify(f), { status: 200 }) : new Response('', { status: 404 }); } };
const ENV = { DB: D1, TALK_SALT: 's', RESEND_API_KEY: 're_test', ASSETS };
const KEY = 'k'.repeat(30), KEY2 = 'z'.repeat(30), KEY3 = 'q'.repeat(30);
const call = (body, env = ENV, headers = {}) => dg.onRequest({ request: new Request('https://agorri.com/api/digest', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': headers.ip || '1.1.1.1', ...headers }, body: JSON.stringify(body) }), env });
const get = (q, init = {}) => dg.onRequest({ request: new Request('https://agorri.com/api/digest?' + q, init), env: ENV });
const J = async r => r.json();

// ---- what goes in it ----
t('streets match across spellings', normStreet('921 Islington Street') === 'islington st' && normStreet('Islington St.') === 'islington st' && normStreet('  islington ') === 'islington');
const data = await loadTownData(load, 'testtown');
const base = { today: TODAY, site: 'https://agorri.com', town: 'testtown', townName: 'Testtown', manage: 'https://agorri.com/m', stop: 'https://agorri.com/u' };
let S = digestSections(data, base); const sec = n => S.find(s => s.title === n);
t('this week: the council, a commission, a board and a school committee, in date order', sec('Being decided this week') && sec('Being decided this week').items.length === 4 && sec('Being decided this week').items[0].t.startsWith('City Council') && !JSON.stringify(S).includes('Far Away'));
t('decided last week, and nothing older', sec('Decided last week').items.length === 1 && !JSON.stringify(S).includes('Too old'));
t('still open leaves out what is adopted or has no date', sec('Still open').items.length === 1 && sec('Still open').items[0].href === '#issue-garage');
t('no street section unless a street was given', !S.some(s => /^On /.test(s.title)));
t('schools without a chosen school: the open decision and the next board date', sec('Schools') && sec('Schools').items.some(i => /budget is starting/.test(i.t)) && sec('Schools').items.some(i => /^Next: School Board meeting/.test(i.t)));
t('around town and notices', sec('Around town').items.length === 1 && sec('Roads, parking and service notices').items.length === 1);
S = digestSections(data, { ...base, street: 'Islington Street', school: 'dondero-elementary-school' });
const st = S.find(s => s.title === 'On Islington Street');
t('the street section finds board cases, a project, a sale and a notice', st && st.items.length === 5 && st.items.some(i => /413 Islington St/.test(i.t)) && st.items.some(i => /sold for \$375,000/.test(i.t)) && !JSON.stringify(st).includes('Whidden') && !JSON.stringify(st).includes('Truman'));
t('a chosen school leads its own section with its events', S.some(s => s.title === 'Dondero and the School Board' && s.items[0].t.startsWith('Winter concert') && !JSON.stringify(s).includes('Too far out')));
S = digestSections(data, { ...base, street: 'Nowhere Lane' });
t('a street with nothing says so', S.find(s => s.title === 'On Nowhere Lane').note === 'Nothing new on Nowhere Lane in the record this week.');
let m = buildDigest(data, { ...base, street: 'Islington Street' });
t('the email has a subject, links to the site and both footer links', /^Testtown this week: City Council/.test(m.subject) && m.html.includes('https://agorri.com/testtown#issue-garage') && m.html.includes('https://agorri.com/m') && m.html.includes('https://agorri.com/u') && m.text.includes('Stop this email: https://agorri.com/u') && m.count > 5);
t('nothing odd in the text', !/undefined|NaN|\[object|null/.test(m.html + m.text));
t('an empty week counts zero', buildDigest({ records: [{}] }, base).count === 0);
t('school slugs number a repeated name', schoolsOf({ schools: { districts: [{ schools: [{ name: 'A School' }, { name: 'A School' }] }] } }).map(x => x.slug).join() === 'a-school,a-school-2');
t('the send is Sunday, late runs included, with Monday morning as the catch-up', isDigestRun(new Date('2026-12-20T11:35:00Z')) && isDigestRun(new Date('2026-12-20T22:35:00Z')) && isDigestRun(new Date('2026-12-21T11:35:00Z')) && !isDigestRun(new Date('2026-12-21T22:35:00Z')) && !isDigestRun(new Date('2026-12-19T11:35:00Z')));
t('a late Sunday run and the Monday catch-up belong to the same week', digestWeek(new Date('2026-12-21T02:44:00Z')) === '2026-12-20' && digestWeek(new Date('2026-12-21T11:35:00Z')) === '2026-12-20');

const VT = (await load('/towns.json')).towns.find(x => x.id === 'valley'); const vd = await loadTownData(load, 'valley', subIds(VT)); const VS = digestSections(vd, { ...base, town: 'valley', townName: 'The Valley' });
t('a region reads every town\'s record and says whose it is', subIds(VT).join() === 'conway,bartlett' && vd.records.length === 2 && JSON.stringify(VS).includes('Conway: Board of Selectmen, Tue, Dec 22') && JSON.stringify(VS).includes('Bartlett: Board of Selectmen') && JSON.stringify(VS).includes('Conway: School tax cap'));

// ---- signing up ----
let r0 = await call({ action: 'start', key: KEY, town: 'testtown', email: 'early@example.com' });
t('no sign-up while the mail run has not been heard from', r0.status === 503 && (await J(await call({ action: 'status', key: KEY, town: 'testtown' }))).ready === false && sent.length === 0);
t('nor an email sign-up from a star', (await fol.onRequest({ request: new Request('https://agorri.com/api/follow', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'start', key: KEY, town: 'testtown', email: 'early@example.com', refs: [] }) }), env: ENV })).status === 503 && sent.length === 0);
await markRun(D1, new Date(Date.now() - 80 * 3600e3));
t('a run from four days ago does not count', (await digestReady(ENV)) === false);
await markRun(D1);
t('a fresh run switches it on, and only with the mail key', (await digestReady(ENV)) === true && (await digestReady({ DB: D1 })) === false && (await J(await call({ action: 'status', key: KEY, town: 'testtown' }))).ready === true && sdb.prepare("SELECT COUNT(*) AS n FROM mail_log WHERE kind = 'run'").get().n === 1);
let r = await call({ action: 'start', key: KEY, town: 'testtown', email: 'nope' });
t('bad email refused', r.status === 400);
r = await call({ action: 'start', key: KEY, town: 'paused', email: 'a@example.com' });
t('a paused town has no weekly email', r.status === 400);
r = await call({ action: 'start', key: KEY, town: 'testtown', email: 'a@example.com' }, { ...ENV, RESEND_API_KEY: '' });
t('without email settings it says so and stores nothing', r.status === 503 && sdb.prepare('SELECT COUNT(*) AS n FROM mail_digest').get().n === 0);
r = await call({ action: 'start', key: KEY, town: 'testtown', email: 'Ann@Example.com', street: '12 Islington <b>Street</b>', school: 'Dondero-Elementary-School!' });
let j = await J(r);
t('sign-up answers pending and masks the address', r.status === 200 && j.status === 'pending' && j.email === 'a***n@example.com');
t('one confirmation email went out, and only that', sent.length === 1 && sent[0].body.to[0] === 'ann@example.com' && /Confirm the weekly email for Testtown/.test(sent[0].body.subject));
t('street and school are cleaned', j.street === '12 Islington b Street /b' && j.school === 'dondero-elementary-school');
j = await J(await call({ action: 'status', key: KEY, town: 'testtown' }));
t('status is pending for the browser that signed up', j.status === 'pending');
t('another browser sees nothing', (await J(await call({ action: 'status', key: KEY2, town: 'testtown' }))).status === 'none');
const row = () => sdb.prepare('SELECT * FROM mail_digest WHERE town = ?').get('testtown');
t('nothing is sent on Sunday before confirming', (await runDigest(ENV, { load, site: 'https://agorri.com', now: new Date('2026-12-20T11:35:00Z'), send: async () => true })).subscribers === 0);

// ---- confirming sends the week so far ----
r = await get('confirm=' + row().confirm_token); let html = await r.text();
t('the link confirms and says the first issue is coming', r.status === 200 && /You’re subscribed/.test(html) && /on its way/.test(html) && row().confirmed === 1);
t('the first issue was sent, with unsubscribe headers', sent.length === 2 && /^Testtown this week/.test(sent[1].body.subject) && /List-Unsubscribe/.test(JSON.stringify(sent[1].body.headers || {})) && sent[1].body.text.includes('You\'re in.'));
r = await get('confirm=' + row().confirm_token);
t('tapping the link twice sends nothing more', sent.length === 2 && r.status === 200);
t('a made-up link is refused', /expired/.test(await (await get('confirm=nope')).text()));
j = await J(await call({ action: 'status', key: KEY, town: 'testtown' }));
t('status is on', j.status === 'on' && j.school === 'dondero-elementary-school');

// ---- changing street and school ----
j = await J(await call({ action: 'prefs', key: KEY, town: 'testtown', street: 'Whidden St', school: '' }));
t('the browser that signed up can change them', j.street === 'Whidden St' && j.school === '' && row().street === 'Whidden St' && row().school === null);
t('another browser cannot', (await call({ action: 'prefs', key: KEY2, town: 'testtown', street: 'Elsewhere' })).status === 404 && row().street === 'Whidden St');
const tok = sdb.prepare('SELECT token FROM mail_subscribers WHERE email = ?').get('ann@example.com').token;
html = await (await get('m=' + tok + '&town=testtown')).text();
t('the manage page shows the street and lists the schools', /value="Whidden St"/.test(html) && /Dondero Elementary School/.test(html) && /Little Harbour/.test(html));
const fd = new URLSearchParams({ street: 'Islington Street', school: 'little-harbour-elementary-school' });
html = await (await get('m=' + tok + '&town=testtown', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: fd.toString() })).text();
t('saving on the manage page works', /Saved/.test(html) && row().street === 'Islington Street' && row().school === 'little-harbour-elementary-school');
t('a wrong token gets nothing', /Not subscribed/.test(await (await get('m=wrong&town=testtown')).text()));

// ---- a second sign-up for the same address from a browser we do not know ----
r = await call({ action: 'start', key: KEY2, town: 'testtown', email: 'ann@example.com', street: 'Hijack Rd' }); j = await J(r);
t('it changes nothing and reveals nothing', j.already === true && j.street === '' && row().street === 'Islington Street' && sent.length === 2);

// ---- the Sunday send ----
t('the first issue counts as that week\'s email', /^\d{4}-\d\d-\d\d$/.test(row().last_sent || ''));
sdb.prepare("UPDATE mail_digest SET last_sent = '2026-12-13'").run();   // as if that was the week before, whatever today's date is
const mails = []; const send = async (to, msg, h) => { mails.push({ to, msg, h }); return true; };
let rep = await runDigest(ENV, { load, site: 'https://agorri.com', now: new Date('2026-12-20T11:35:00Z'), dry: true, send });
t('a dry run previews and sends nothing', rep.sent === 1 && rep.preview[0].to === 'a***@example.com' && mails.length === 0 && row().last_sent === '2026-12-13');
rep = await runDigest(ENV, { load, site: 'https://agorri.com', now: new Date('2026-12-20T11:35:00Z'), send });
t('Sunday sends one email with the reader\'s street', rep.sent === 1 && mails.length === 1 && mails[0].to === 'ann@example.com' && mails[0].msg.html.includes('On Islington Street') && /u=/.test(mails[0].h['List-Unsubscribe']) && row().last_sent === '2026-12-20');
rep = await runDigest(ENV, { load, site: 'https://agorri.com', now: new Date('2026-12-20T15:00:00Z'), send });
t('never twice in a day', rep.subscribers === 0 && mails.length === 1);
rep = await runDigest(ENV, { load, site: 'https://agorri.com', now: new Date('2026-12-21T11:35:00Z'), send });
t('the Monday catch-up sends nothing to people who had Sunday\'s email', rep.subscribers === 0 && rep.sent === 0);
rep = await runDigest(ENV, { load, site: 'https://agorri.com', now: new Date('2026-12-27T11:35:00Z'), send });
t('the next Sunday sends again', rep.sent === 1 && mails.length === 2);
const keep = files()['/data/testtown/record.json']; const emptyLoad = async p => p === '/towns.json' ? files()[p] : p === '/data/testtown/record.json' ? {} : null;
rep = await runDigest(ENV, { load: emptyLoad, site: 'https://agorri.com', now: new Date('2027-01-03T11:35:00Z'), send });
t('an empty week sends nothing', rep.empty === 1 && rep.sent === 0 && mails.length === 2 && !!keep);

// ---- a browser already confirmed for starred items signs up without a second email ----
const before = sent.length;
await fol.onRequest({ request: new Request('https://agorri.com/api/follow', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'start', key: KEY3, town: 'testtown', email: 'bo@example.com', refs: [] }) }), env: ENV });
const dev = sdb.prepare('SELECT confirm_token FROM mail_devices').get();
await fol.onRequest({ request: new Request('https://agorri.com/api/follow?confirm=' + dev.confirm_token), env: ENV });
const mid = sent.length;
j = await J(await call({ action: 'start', key: KEY3, town: 'testtown', email: 'bo@example.com', school: 'dondero-elementary-school' }));
t('a confirmed browser is signed up at once, with no second confirmation', j.status === 'on' && sent.length === mid && mid === before + 1 && j.school === 'dondero-elementary-school');

// ---- stopping ----
html = await (await get('u=' + tok + '&town=testtown')).text();
t('the stop link asks first', /Stop the weekly email\?/.test(html) && !!row());
html = await (await get('u=' + tok + '&town=testtown', { method: 'POST' })).text();
t('then stops, and only the weekly email', /Stopped/.test(html) && sdb.prepare("SELECT COUNT(*) AS n FROM mail_digest g JOIN mail_subscribers s ON s.id = g.sub_id WHERE s.email = 'ann@example.com'").get().n === 0);
j = await J(await call({ action: 'stop', key: KEY3, town: 'testtown' }));
t('the page can stop it too', j.status === 'none' && (await J(await call({ action: 'status', key: KEY3, town: 'testtown' }))).status === 'none');
sdb.prepare("UPDATE mail_subscribers SET status = 'stopped' WHERE email = 'bo@example.com'").run();
await call({ action: 'start', key: 'n'.repeat(30), town: 'testtown', email: 'cy@example.com' }, ENV, { ip: '2.2.2.2' });
sdb.prepare("UPDATE mail_digest SET confirmed = 1 WHERE sub_id = (SELECT id FROM mail_subscribers WHERE email = 'cy@example.com')").run();
sdb.prepare("UPDATE mail_subscribers SET status = 'stopped' WHERE email = 'cy@example.com'").run();
rep = await runDigest(ENV, { load, site: 'https://agorri.com', now: new Date('2027-01-10T11:35:00Z'), send });
t('an address that stopped all Agorri email gets no weekly email', rep.subscribers === 0);

// ---- limits ----
let last = null; for (let k = 0; k < 9; k++) last = await call({ action: 'start', key: 'r'.repeat(29) + k, town: 'testtown', email: `x${k}@example.com` }, ENV, { ip: '9.9.9.9' });
t('nine sign-ups from one place in a day: the ninth is refused', last.status === 429);
t('cross-site posts refused', (await call({ action: 'status', key: KEY, town: 'testtown' }, ENV, { origin: 'https://evil.example' })).status === 403);
t('a bad key is refused', (await call({ action: 'status', key: 'short', town: 'testtown' })).status === 400);

// ---- the real data builds a clean email ----
const realLoad = async p => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8')); } catch (e) { return null; } };
const towns = await realLoad('/towns.json');
for (const T of towns.towns.filter(x => (x.status || 'live') === 'live' && !x.paused && x.kind !== 'State')) {
  const d = await loadTownData(realLoad, T.id, subIds(T));
  const first = (schoolsOf(d)[0] || {}).slug || '';
  const e = buildDigest(d, { ...base, town: T.id, townName: T.name, today: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()), street: 'Islington Street', school: first });
  t(`${T.id}: builds without stray text (${e.count} items)`, !/undefined|NaN|\[object|>null<|: null/.test(e.html + e.text) && typeof e.subject === 'string' && e.subject.length <= 110);
}
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
