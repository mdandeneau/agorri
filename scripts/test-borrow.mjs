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
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'tile saw' }, 'cA'); const idA2 = (await r.json()).item.id;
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
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'kayak' }, 'cA'); const idK = (await r.json()).item.id;
for (const ip of ['2.2.2.2', '2.2.2.2', '3.3.3.3', '4.4.4.4']) await post({ action: 'report', id: idK, reason: 'Selling or advertising' }, 'c' + ip, ip);
r = await get('town=testtown'); j = await r.json();
t('three reports (one per person) hide a listing', !j.items.some(x => x.id === idK) && sdb.prepare('SELECT reports FROM borrow_items WHERE id = ?').get(idK).reports === 3);

// limits
r = await post({ action: 'post', key: KA, kind: 'offer', item: 'snowshoes' }, 'cA');
t('three listings a day at most', r.status === 429);
r = await post({ action: 'post', key: KA, kind: 'ask', item: 'ladder' }, 'cA', '9.9.9.9', { origin: 'https://evil.example' });
t('cross-site posts refused', r.status === 403);

// a poster who stops all Agorri email drops off the board
sdb.prepare("INSERT INTO borrow_items (town, author, sub_id, kind, item, token, created) VALUES ('testtown', 'zz', ?, 'offer', 'canoe', 'tk-canoe', ?)").run(subA, now);
r = await get('town=testtown'); t('a listing shows while its poster takes email', (await r.json()).items.some(x => x.item === 'canoe'));
sdb.prepare("UPDATE mail_subscribers SET status = 'stopped' WHERE id = ?").run(subA);
r = await get('town=testtown'); t('and leaves the board once they stop all email', !(await r.json()).items.some(x => x.item === 'canoe'));

console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
