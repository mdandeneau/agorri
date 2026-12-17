// Offline tests for the borrow board (/api/borrow) and its email relay (lib/relay.js). Run: node scripts/test-borrow.mjs
import fs from 'node:fs'; import path from 'node:path';
import * as bor from '../functions/api/borrow.js';
import { hash } from '../lib/follow.js';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { DatabaseSync } = await import('node:sqlite'); const sdb = new DatabaseSync(':memory:');
sdb.exec(fs.readFileSync(path.join(ROOT, 'migrations/setup-all.sql'), 'utf8'));
const D1 = { prepare(sql) { let a = []; const st = { bind(...x) { a = x; return st; }, async all() { return { results: sdb.prepare(sql).all(...a) }; }, async first() { return sdb.prepare(sql).get(...a) ?? null; }, async run() { const i = sdb.prepare(sql).run(...a); return { success: true, meta: { changes: i.changes } }; } }; return st; } };
let ok = 0, bad = 0; const t = (n, c) => { c ? ok++ : bad++; console.log((c ? 'PASS ' : 'FAIL ') + n); };
const sent = []; globalThis.fetch = async (u, init) => { sent.push({ u: String(u), body: JSON.parse(init.body) }); return new Response('{"id":"x"}', { status: 200 }); };
const ENV = { DB: D1, TALK_SALT: 's', RESEND_API_KEY: 're_test', ASSETS: { fetch: async () => new Response(JSON.stringify({ towns: [{ id: 'testtown', name: 'Testtown', state: 'NH' }] })) } };
const SITE = 'https://agorri.com';
let ipN = 1;
const post = (body, cid, ip = '1.1.1.1', headers = {}) => bor.onRequest({ request: new Request(SITE + '/api/borrow', { method: 'POST', headers: { 'content-type': 'application/json', 'x-agorri-client': cid, 'cf-connecting-ip': ip, ...headers }, body: JSON.stringify({ town: 'testtown', ...body }) }), env: ENV });
const get = (q, cid = 'c-none') => bor.onRequest({ request: new Request(SITE + '/api/borrow?' + q, { headers: { 'x-agorri-client': cid } }), env: ENV });
const now = new Date().toISOString();
const JPG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(400, 7)]).toString('base64');
const AV = { days: [6, 0], from: '09:00', to: '17:00' };
const OFFER = { photo: JPG, note: 'A 7-inch wet tile saw with a stand.', avail: AV };

// two residents: A posts, B answers. Each has an address check (talk_residents) and a confirmed email (mail_devices).
async function resident(cid, name, email, key, confirmed = 1) {
  sdb.prepare('INSERT INTO talk_residents (author, town, addr, username, method, at) VALUES (?, ?, ?, ?, ?, ?)').run(await hash(cid, 's'), 'testtown', 'addr-' + cid, name, 'census', now);
  const s = sdb.prepare("INSERT INTO mail_subscribers (email, token, status, created) VALUES (?, ?, 'active', ?) RETURNING id").get(email, 'tok-' + cid, now);
  sdb.prepare('INSERT INTO mail_devices (key_hash, sub_id, confirmed, confirm_token, created) VALUES (?, ?, ?, ?, ?)').run(await hash('mailkey|' + key, 's'), s.id, confirmed, 'ct-' + cid, now);
  return s.id;
}
await bor.onRequest({ request: new Request(SITE + '/api/borrow?town=testtown'), env: ENV }); // creates the tables
const KA = 'a'.repeat(30), KB = 'b'.repeat(30), KC = 'c'.repeat(30);

t('cleans the blank: "a ladder." -> ladder', bor.cleanItem('a ladder.') === 'ladder' && bor.cleanItem('my tile saw') === 'tile saw' && bor.cleanItem('Your kayak!') === 'kayak');
let r = await post({ action: 'post', key: KA, kind: 'ask', item: 'ladder' }, 'cA');
t('posting needs an address check first', r.status === 403 && (await r.json()).need === 'verify');
const subA = await resident('cA', 'south_end_sam', 'sam@example.com', KA);
r = await post({ action: 'post', key: 'x'.repeat(30), kind: 'ask', item: 'ladder' }, 'cA');
t('posting needs a confirmed email on this browser', r.status === 403 && (await r.json()).need === 'email');
await resident('cC', 'unconfirmed_carl', 'carl@example.com', KC, 0);
r = await post({ action: 'post', key: KC, kind: 'ask', item: 'ladder' }, 'cC');
t('an email waiting for its confirmation link is not enough', r.status === 403);
r = await post({ action: 'post', key: KA, kind: 'ask', item: 'Ladder', note: 'Call me at 603-555-0101' }, 'cA');
t('no phone numbers in a listing', r.status === 400 && /phone/.test((await r.json()).error));
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'pressure washer', note: '$20 a day' }, 'cA');
t('no money: lending only', r.status === 400 && /free/.test((await r.json()).error));
r = await post({ action: 'post', key: KA, kind: 'ask', item: ' ' }, 'cA');
t('the blank needs filling in', r.status === 400);
r = await post({ action: 'post', key: KA, kind: 'ask', item: 'an extension ladder', note: 'For a gutter this Saturday.', area: 'South End' }, 'cA'); let j = await r.json();
t('a resident with a confirmed email posts', r.status === 200 && j.ok && j.item.item === 'extension ladder' && j.item.by === 'south_end_sam');
const idA = j.item.id;
r = await get('town=testtown', 'cA'); j = await r.json();
t('the list shows it, marked as mine for the poster', j.items.length === 1 && j.items[0].mine === true && j.items[0].area === 'South End');
r = await get('town=testtown', 'cB'); j = await r.json();
t('and not as mine for anyone else, with no email anywhere', j.items[0].mine === false && !JSON.stringify(j).includes('@'));

// messages
await resident('cB', 'maple_street_mo', 'mo@example.com', KB);
r = await post({ action: 'message', key: KA, id: idA, text: 'I can lend you mine on Saturday.' }, 'cA');
t('nobody messages their own listing', r.status === 400);
r = await post({ action: 'message', key: KB, id: idA, text: 'hi' }, 'cB');
t('a message needs a few words', r.status === 400);
r = await post({ action: 'message', key: KB, id: idA, text: 'See www.spam.example for ladders' }, 'cB');
t('no links in messages', r.status === 400);
sent.length = 0;
r = await post({ action: 'message', key: KB, id: idA, text: 'I have a 24-foot ladder you can borrow Saturday morning.' }, 'cB');
const m = sent[0] && sent[0].body;
t('a message is emailed to the poster with the sender as reply-to', r.status === 200 && m && m.to[0] === 'sam@example.com' && m.reply_to === 'mo@example.com' && /maple_street_mo/.test(m.subject) && /24-foot ladder/.test(m.text));
t('the email links to close the listing and to stop that sender', /\/api\/borrow\?close=/.test(m.text) && /\/api\/borrow\?block=/.test(m.text));
t('the message text is not stored', !JSON.stringify(sdb.prepare('SELECT * FROM borrow_log').all()).includes('24-foot'));
r = await post({ action: 'message', key: KB, id: idA, text: 'Following up about the ladder.' }, 'cB');
t('one message per listing per neighbor: replies continue by email', r.status === 429);

// the poster stops a sender, from the link in the email
const block = m.text.match(/block=(\w+)/)[1];
r = await get('block=' + block);
t('the stop link works', r.status === 200 && /Stopped/.test(await r.text()));
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'tile saw', ...OFFER }, 'cA'); const idA2 = (await r.json()).item.id;
r = await post({ action: 'message', key: KB, id: idA2, text: 'Could I borrow the tile saw next week?' }, 'cB');
t('a stopped sender can no longer message that poster', r.status === 403);

// closing
r = await post({ action: 'close', key: KB, id: idA2 }, 'cB');
t('only the poster can close a listing', (await r.json()).ok === false);
r = await post({ action: 'close', key: KA, id: idA2 }, 'cA');
t('the poster closes it', (await r.json()).ok === true);
const close = m.text.match(/close=(\w+)/)[1];
r = await get('close=' + close);
t('the close link in the email closes the first listing', r.status === 200 && /closed/.test(await r.text()));
r = await get('town=testtown'); j = await r.json();
t('closed listings leave the board', j.items.length === 0);

// reports: three people hide a listing
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'kayak', ...OFFER }, 'cA'); const idK = (await r.json()).item.id;
for (const ip of ['2.2.2.2', '2.2.2.2', '3.3.3.3', '4.4.4.4']) await post({ action: 'report', id: idK, reason: 'Selling or advertising' }, 'c' + ip, ip);
r = await get('town=testtown'); j = await r.json();
t('three reports (one per person) hide a listing', !j.items.some(x => x.id === idK) && sdb.prepare('SELECT reports FROM borrow_items WHERE id = ?').get(idK).reports === 3);

// limits
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'snowshoes', ...OFFER }, 'cA');
t('three listings a day at most', r.status === 429);
r = await post({ action: 'post', key: KA, kind: 'ask', item: 'ladder' }, 'cA', '9.9.9.9', { origin: 'https://evil.example' });
t('cross-site posts refused', r.status === 403);

// a poster who stops all Agorri email drops off the board
sdb.prepare("INSERT INTO borrow_items (town, author, sub_id, kind, item, token, created) VALUES ('testtown', 'zz', ?, 'offer', 'canoe', 'tk-canoe', ?)").run(subA, now);
r = await get('town=testtown'); t('a listing shows while its poster takes email', (await r.json()).items.some(x => x.item === 'canoe'));
sdb.prepare("UPDATE mail_subscribers SET status = 'stopped' WHERE id = ?").run(subA);
r = await get('town=testtown'); t('and leaves the board once they stop all email', !(await r.json()).items.some(x => x.item === 'canoe'));

// ---- lending: a picture, a description and pickup times; then the loan and whether it came back ----
sdb.prepare("UPDATE mail_subscribers SET status = 'active' WHERE id = ?").run(subA);
sdb.prepare('DELETE FROM borrow_log').run(); sdb.prepare('DELETE FROM borrow_blocks').run();
const KD = 'd'.repeat(30), KE = 'e'.repeat(30);
await resident('cD', 'dennett_dana', 'dana@example.com', KD); await resident('cE', 'elwyn_eli', 'eli@example.com', KE);
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'cordless drill', note: 'An 18V drill with two batteries.', avail: AV }, 'cA');
t('something to lend needs a photo', r.status === 400 && /photo/i.test((await r.json()).error));
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'cordless drill', photo: JPG, avail: AV }, 'cA');
t('and a short description', r.status === 400 && /description/i.test((await r.json()).error));
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'cordless drill', photo: JPG, note: 'An 18V drill with two batteries.', avail: { days: [], from: '09:00', to: '17:00' } }, 'cA');
t('and the days and hours it can be borrowed', r.status === 400 && /when it can be borrowed/i.test((await r.json()).error));
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'cordless drill', photo: 'data:image/jpeg;base64,' + Buffer.alloc(400, 65).toString('base64'), note: 'An 18V drill with two batteries.', avail: AV }, 'cA');
t('a file that is not a picture is refused', r.status === 400 && /not a photo/.test((await r.json()).error));
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'cordless drill', photo: 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF]), Buffer.alloc(bor.PHOTO_MAX + 10, 1)]).toString('base64'), note: 'An 18V drill with two batteries.', avail: AV }, 'cA');
t('and so is one that is too large', r.status === 400 && /too large/.test((await r.json()).error));
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'cordless drill', photo: JPG, note: 'An 18V drill with two batteries.', avail: { ...AV, start: '2026-12-20', end: '2027-01-31' }, area: 'South End' }, 'cA'); j = await r.json();
t('with all three it posts, and says when it can be picked up', r.status === 200 && /^\/api\/borrow\?photo=\d+$/.test(j.item.photo) && /^Weekends, 9 am to 5 pm \(from 2026-12-20 until 2027-01-31\)$/.test(j.item.availText));
const idD = j.item.id, photoUrl = j.item.photo;
t('pickup times read plainly', bor.availText({ days: [1, 2, 3, 4, 5], from: '17:30', to: '20:00' }) === 'Weekdays, 5:30 pm to 8 pm' && bor.availText({ days: [0, 4, 5, 6], from: '10:00', to: '14:00' }) === 'Thu to Sun, 10 am to 2 pm' && bor.availText({ days: [2, 6], from: '10:00', to: '14:00' }) === 'Tue, Sat, 10 am to 2 pm' && bor.availText({ days: [0, 1, 2, 3, 4, 5, 6], from: '08:00', to: '12:00' }) === 'Every day, 8 am to 12 pm');
r = await get(photoUrl.split('?')[1]); const img = new Uint8Array(await r.arrayBuffer());
t('the picture is served as an image', r.status === 200 && r.headers.get('content-type') === 'image/jpeg' && img[0] === 0xFF && img[1] === 0xD8 && img.length === 404);
r = await post({ action: 'post', key: KB, kind: 'ask', item: 'wheelbarrow' }, 'cB');
t('a request to borrow still needs no photo', r.status === 200);
sent.length = 0;
r = await post({ action: 'message', key: KD, id: idD, text: 'Could I borrow the drill to hang some shelves?', want: 'Sat Dec 19, morning' }, 'cD');
t('asking to borrow emails the lender, with when it is wanted', r.status === 200 && /dennett_dana would like to borrow your cordless drill/.test(sent[0].body.subject) && /When they would like it: Sat Dec 19, morning/.test(sent[0].body.text));
t('who asked is kept, the message is not', sdb.prepare('SELECT name, want FROM borrow_reqs WHERE item_id = ?').get(idD).name === 'dennett_dana' && !JSON.stringify(sdb.prepare('SELECT * FROM borrow_reqs').all()).includes('shelves'));
r = await get('town=testtown', 'cA'); j = await r.json();
const rq = j.me && j.me.reqs.find(x => x.item_id === idD);
t('the lender sees who asked for which item', !!rq && rq.name === 'dennett_dana' && rq.want === 'Sat Dec 19, morning' && rq.flags === 0 && !JSON.stringify(j).includes('@'));
r = await get('town=testtown', 'cE'); j = await r.json();
t('nobody else sees the requests', !j.me);
r = await post({ action: 'lend', key: KE, id: idD, req: rq.id }, 'cE');
t('only the lender can record a loan', r.status === 404);
r = await post({ action: 'lend', key: KA, id: idD, req: 99999 }, 'cA');
t('and only to someone who asked', r.status === 400);
r = await post({ action: 'lend', key: KA, id: idD, req: rq.id }, 'cA'); j = await r.json(); const loan1 = j.loan;
t('the lender marks it lent', r.status === 200 && loan1 > 0);
r = await get('town=testtown', 'cE'); j = await r.json();
t('the board shows it is out on loan', j.items.find(x => x.id === idD).out === true);
r = await post({ action: 'flag', key: KA, loan: loan1 }, 'cA');
t('a loan cannot be reported as not returned straight away', r.status === 409);
sdb.prepare('UPDATE borrow_loans SET at = ? WHERE id = ?').run(new Date(Date.now() - 3 * 864e5).toISOString(), loan1);
r = await post({ action: 'flag', key: KE, loan: loan1 }, 'cE');
t('only the lender can report it', r.status === 404);
sent.length = 0;
r = await post({ action: 'flag', key: KA, loan: loan1, note: 'Lent for the weekend, two weeks ago.' }, 'cA');
t('after a few days the lender can report it, and the borrower is told by email', r.status === 200 && sent.length === 1 && sent[0].body.to[0] === 'dana@example.com' && sent[0].body.reply_to === 'sam@example.com' && /has not come back/.test(sent[0].body.subject));
r = await get('town=testtown', 'cD'); j = await r.json();
t('the borrower sees it on their own side, and is not paused by one report', j.me.borrowed[0].status === 'flagged' && j.me.paused === false);
r = await get('town=testtown', 'cE'); j = await r.json();
t('the report is not public', !JSON.stringify(j).includes('flag') && !JSON.stringify(j).includes('dennett_dana'));
// a second lender
r = await post({ action: 'post', key: KE, kind: 'offer', item: 'hand truck', photo: JPG, note: 'A folding hand truck, holds 300 pounds.', avail: AV }, 'cE', '6.6.6.6'); const idE = (await r.json()).item.id;
sent.length = 0;
r = await post({ action: 'message', key: KD, id: idE, text: 'Could I borrow the hand truck on Sunday?' }, 'cD');
t('with one report they can still ask, and the lender gets a neutral note', r.status === 200 && /one neighbor has reported/.test(sent[0].body.text));
r = await get('town=testtown', 'cE'); j = await r.json(); const rq2 = j.me.reqs[0];
t('the lender sees that note beside the request', rq2.flags === 1);
r = await post({ action: 'lend', key: KE, id: idE, req: rq2.id, due: '2026-01-02' }, 'cE'); const loan2 = (await r.json()).loan;
r = await post({ action: 'flag', key: KE, loan: loan2 }, 'cE');
t('a loan past its due date can be reported', r.status === 200);
r = await post({ action: 'post', key: KB, kind: 'offer', item: 'tent', photo: JPG, note: 'A four-person dome tent with a fly.', avail: AV }, 'cB', '5.5.5.5'); const idT = (await r.json()).item.id;
r = await post({ action: 'message', key: KD, id: idT, text: 'Could I borrow the tent next weekend?' }, 'cD'); j = await r.json();
t('two reports from different lenders pause their borrow requests', r.status === 403 && j.paused === true);
r = await get('town=testtown&admin=1', 'cX');
t('the admin list needs the moderator key', r.status === 403);
ENV.MOD_TOKEN = 'm'.repeat(20);
r = await bor.onRequest({ request: new Request(SITE + '/api/borrow?town=testtown&admin=1', { headers: { 'x-agorri-mod': ENV.MOD_TOKEN } }), env: ENV }); j = await r.json();
t('an admin sees open reports and who is paused', r.status === 200 && j.flags.length === 2 && j.flags.every(f => f.borrower === 'dennett_dana' && f.paused) && j.stats.flagged === 2 && j.stats.paused === 1);
r = await post({ action: 'returned', key: KA, loan: loan1 }, 'cA');
t('the lender marks it returned, which clears the report', r.status === 200 && sdb.prepare('SELECT status FROM borrow_loans WHERE id = ?').get(loan1).status === 'returned' && sdb.prepare('SELECT lent FROM borrow_items WHERE id = ?').get(idD).lent === 0);
r = await post({ action: 'message', key: KD, id: idT, text: 'Could I borrow the tent next weekend?' }, 'cD');
t('and their requests work again', r.status === 200);
r = await post({ action: 'adminclear', loan: loan2, town: 'testtown' }, 'cX');
t('clearing a report as admin needs the key', r.status === 403);
r = await post({ action: 'adminclear', loan: loan2, town: 'testtown' }, 'cX', '7.7.7.7', { 'x-agorri-mod': ENV.MOD_TOKEN });
t('an admin clears a report', r.status === 200 && (await r.json()).ok === true && sdb.prepare('SELECT status FROM borrow_loans WHERE id = ?').get(loan2).status === 'cleared');
r = await post({ action: 'close', key: KA, id: idD }, 'cA');
r = await get(photoUrl.split('?')[1]);
t('closing a listing removes its picture', r.status === 404 && sdb.prepare('SELECT COUNT(*) AS n FROM borrow_photos WHERE item_id = ?').get(idD).n === 0);

console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
