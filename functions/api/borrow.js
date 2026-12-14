// /api/borrow : "Borrow your neighbor's ___", the lending board on the Local page.
// GET ?town=              open listings (30 days at most), newest first. `mine` marks this browser's own.
// POST {action, town, key, ...} from the page. `key` is the browser's email-updates key (/api/follow): a listing's
// replies go to the email confirmed for it, and a message's reply-to is the sender's, so the page never shows an address.
//   post    {kind: 'ask' | 'offer', item, note?, area?}   an address-checked resident with a confirmed email
//   close   {id}                                           the poster's own listing
//   message {id, text}                                     emails the poster through Agorri (lib/relay.js); only a log row
//                                                          is kept, for rate limits and the poster's "stop this sender" link
//   report  {id, reason}                                   anyone; three reports hide a listing until a person looks
// GET ?close=TOKEN closes a listing (the link in the poster's emails). GET ?block=TOKEN stops that sender messaging
// that poster again (the link at the bottom of each message).
// Lending only: no money, sales or services (Talk's "Buy, sell, free" is for those). Needs DB; sending needs RESEND_API_KEY.
import { getSalt } from '../../lib/salt.js';
import { ensureSchema, clean, hash, randomToken, page, esc } from '../../lib/follow.js';
import { confirmedEmail, emailOf, checkPublic, checkMessage, relay } from '../../lib/relay.js';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS borrow_items (id INTEGER PRIMARY KEY AUTOINCREMENT, town TEXT NOT NULL, author TEXT NOT NULL, sub_id INTEGER NOT NULL, kind TEXT NOT NULL, item TEXT NOT NULL, note TEXT, area TEXT, status TEXT NOT NULL DEFAULT 'open', hidden INTEGER NOT NULL DEFAULT 0, reports INTEGER NOT NULL DEFAULT 0, msgs INTEGER NOT NULL DEFAULT 0, token TEXT NOT NULL UNIQUE, ip TEXT, created TEXT NOT NULL, closed TEXT)`,
  `CREATE INDEX IF NOT EXISTS borrow_town ON borrow_items (town, status, created)`,
  `CREATE TABLE IF NOT EXISTS borrow_log (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER, author TEXT, ip TEXT, kind TEXT NOT NULL, token TEXT, reason TEXT, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS borrow_blocks (sub_id INTEGER NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (sub_id, author))`,
];
export const DAYS = 30, HIDE_AT = 3, MAX_OPEN = 6, POSTS_A_DAY = 3, MSGS_A_DAY = 8;
const KINDS = ['ask', 'offer'];
const REASONS = ['Not a lending post', 'Selling or advertising', 'Harassment', 'Personal information', 'Something else'];

// "a ladder", "my tile saw", "Your kayak." -> "ladder", "tile saw", "kayak"
export function cleanItem(s) { return clean(s, 80).replace(/\s+/g, ' ').replace(/^(?:(?:a|an|the|my|your|some|any)\s+)+/i, '').replace(/[.!?]+$/, '').trim().slice(0, 60); }

async function residentOf(env, author, town) { return env.DB.prepare('SELECT username FROM talk_residents WHERE author = ? AND town = ?').bind(author, town).first(); }
async function count(env, sql, ...a) { const r = await env.DB.prepare(sql).bind(...a).first(); return (r && r.n) || 0; }
async function townName(env, request, id) {
  try { const reg = await (await env.ASSETS.fetch(new URL('/towns.json', request.url))).json(); const t = (reg.towns || []).find(x => x.id === id); if (t) return t.name; } catch (e) {}
  return id.charAt(0).toUpperCase() + id.slice(1);
}

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.DB) return json({ error: 'The borrow board is not connected yet.' }, 503);
  for (const s of SCHEMA) await env.DB.prepare(s).run();
  await ensureSchema(env.DB);
  const salt = await getSalt(env);
  const url = new URL(request.url);
  const now = new Date(), nowIso = now.toISOString(), dayAgo = new Date(now - 864e5).toISOString(), since = new Date(now - DAYS * 864e5).toISOString();
  const author = await hash(clean(request.headers.get('x-agorri-client'), 64) || 'anon', salt);
  const ip = await hash(request.headers.get('cf-connecting-ip') || 'unknown', salt);
  const home = url.origin + '/';

  // ---- links from emails ----
  const ct = url.searchParams.get('close'), bt = url.searchParams.get('block');
  if (request.method === 'GET' && (ct || bt)) {
    if (ct) {
      const it = await env.DB.prepare('SELECT id, town, item, status FROM borrow_items WHERE token = ?').bind(clean(ct, 80)).first();
      if (!it) return page('That link has expired', '<p>The listing is gone.</p>', home);
      if (it.status === 'open') await env.DB.prepare("UPDATE borrow_items SET status = 'closed', closed = ? WHERE id = ?").bind(nowIso, it.id).run();
      return page('Listing closed', `<p>Your listing for <b>${esc(it.item)}</b> is closed, and no more messages will come for it.</p>`, home + it.town + '#borrow');
    }
    const m = await env.DB.prepare("SELECT l.author, i.sub_id, i.town FROM borrow_log l JOIN borrow_items i ON i.id = l.item_id WHERE l.token = ? AND l.kind = 'message'").bind(clean(bt, 80)).first();
    if (!m) return page('That link has expired', '<p>Nothing to stop.</p>', home);
    await env.DB.prepare('INSERT OR IGNORE INTO borrow_blocks (sub_id, author, at) VALUES (?, ?, ?)').bind(m.sub_id, m.author, nowIso).run();
    return page('Stopped', '<p>That neighbor can no longer message you through the borrow board. Nothing else changes.</p>', home + m.town + '#borrow');
  }

  if (request.method === 'GET') {
    const town = clean(url.searchParams.get('town'), 60).toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!town) return json({ error: 'Bad request.' }, 400);
    const rows = (await env.DB.prepare(`SELECT i.id, i.kind, i.item, i.note, i.area, i.created, i.author, r.username FROM borrow_items i LEFT JOIN talk_residents r ON r.author = i.author AND r.town = i.town
      JOIN mail_subscribers s ON s.id = i.sub_id WHERE i.town = ? AND i.status = 'open' AND i.hidden = 0 AND i.created > ? AND s.status != 'stopped' ORDER BY i.created DESC LIMIT 60`).bind(town, since).all()).results || [];
    return json({ town, days: DAYS, items: rows.map(x => ({ id: x.id, kind: x.kind, item: x.item, note: x.note || '', area: x.area || '', by: x.username || 'A neighbor', at: x.created, mine: x.author === author })) });
  }

  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== url.host) return json({ error: 'Cross-site requests are not allowed.' }, 403);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'Bad request.' }, 400); }
  const town = clean(b.town, 60).toLowerCase().replace(/[^a-z0-9-]/g, '');
  const act = String(b.action || '');
  const id = parseInt(b.id, 10) || 0;
  if (!town) return json({ error: 'Bad request.' }, 400);

  if (act === 'report') {
    const it = await env.DB.prepare('SELECT id, reports FROM borrow_items WHERE id = ? AND town = ?').bind(id, town).first();
    if (!it) return json({ error: 'That listing is gone.' }, 404);
    const reason = REASONS.includes(b.reason) ? b.reason : 'Something else';
    if (await count(env, "SELECT COUNT(*) AS n FROM borrow_log WHERE ip = ? AND kind = 'report' AND at > ?", ip, dayAgo) >= 20) return json({ error: 'Too many reports from here today.' }, 429);
    if (await count(env, "SELECT COUNT(*) AS n FROM borrow_log WHERE item_id = ? AND (ip = ? OR author = ?) AND kind = 'report'", id, ip, author)) return json({ ok: true, already: true });
    await env.DB.prepare("INSERT INTO borrow_log (item_id, author, ip, kind, reason, at) VALUES (?, ?, ?, 'report', ?, ?)").bind(id, author, ip, reason, nowIso).run();
    await env.DB.prepare('UPDATE borrow_items SET reports = reports + 1, hidden = CASE WHEN reports + 1 >= ? THEN 1 ELSE hidden END WHERE id = ?').bind(HIDE_AT, id).run();
    return json({ ok: true });
  }

  // everything else needs an address-checked resident with a confirmed email on this browser
  const res = await residentOf(env, author, town);
  if (!res) return json({ error: 'Check your address first. The borrow board is for residents.', need: 'verify' }, 403);
  const key = clean(b.key, 80);
  const mine = /^[A-Za-z0-9_-]{20,80}$/.test(key) ? await confirmedEmail(env, await hash('mailkey|' + key, salt)) : null;
  if (!mine) return json({ error: 'Confirm your email first. Neighbors answer by email through Agorri, and your address stays hidden.', need: 'email' }, 403);

  if (act === 'post') {
    const kind = KINDS.includes(b.kind) ? b.kind : '';
    const item = cleanItem(b.item), note = clean(b.note, 300).replace(/\s+/g, ' '), area = clean(b.area, 40).replace(/\s+/g, ' ');
    if (!kind) return json({ error: 'Bad request.' }, 400);
    if (item.length < 2) return json({ error: 'Say what you want to borrow or lend.' }, 400);
    const bad = checkPublic(item + ' ' + note + ' ' + area);
    if (bad) return json({ error: bad }, 400);
    if (/\$\s?\d|\b(?:for sale|price|rent(?:al)? fee|per (?:day|hour|night)|venmo|cash app|paypal)\b/i.test(item + ' ' + note)) return json({ error: 'The borrow board is for lending between neighbors, free. To sell something, use Buy, sell, free in Talk.' }, 400);
    if (await count(env, "SELECT COUNT(*) AS n FROM borrow_items WHERE author = ? AND town = ? AND status = 'open' AND created > ?", author, town, since) >= MAX_OPEN) return json({ error: `You have ${MAX_OPEN} open listings. Close one first.` }, 429);
    if (await count(env, "SELECT COUNT(*) AS n FROM borrow_log WHERE (author = ? OR ip = ?) AND kind = 'post' AND at > ?", author, ip, dayAgo) >= POSTS_A_DAY) return json({ error: `That's ${POSTS_A_DAY} listings today. Try again tomorrow.` }, 429);
    const row = await env.DB.prepare("INSERT INTO borrow_items (town, author, sub_id, kind, item, note, area, token, ip, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id").bind(town, author, mine.sub_id, kind, item, note, area, randomToken(), ip, nowIso).first();
    await env.DB.prepare("INSERT INTO borrow_log (item_id, author, ip, kind, at) VALUES (?, ?, ?, 'post', ?)").bind(row.id, author, ip, nowIso).run();
    return json({ ok: true, item: { id: row.id, kind, item, note, area, by: res.username, at: nowIso, mine: true } });
  }

  if (act === 'close') {
    const r = await env.DB.prepare("UPDATE borrow_items SET status = 'closed', closed = ? WHERE id = ? AND town = ? AND author = ? AND status = 'open'").bind(nowIso, id, town, author).run();
    return json({ ok: !!(r && r.meta && r.meta.changes) });
  }

  if (act === 'message') {
    const it = await env.DB.prepare("SELECT id, kind, item, sub_id, author, token, msgs FROM borrow_items WHERE id = ? AND town = ? AND status = 'open' AND hidden = 0 AND created > ?").bind(id, town, since).first();
    if (!it) return json({ error: 'That listing is closed or gone.' }, 404);
    if (it.author === author || it.sub_id === mine.sub_id) return json({ error: 'That is your own listing.' }, 400);
    const text = clean(b.text, 900).replace(/\r/g, '');
    const bad = checkMessage(text);
    if (bad) return json({ error: bad }, 400);
    if (await count(env, 'SELECT COUNT(*) AS n FROM borrow_blocks WHERE sub_id = ? AND author = ?', it.sub_id, author)) return json({ error: 'This neighbor isn’t taking messages from you.' }, 403);
    if (await count(env, "SELECT COUNT(*) AS n FROM borrow_log WHERE item_id = ? AND author = ? AND kind = 'message'", id, author)) return json({ error: 'You already messaged them about this. Their reply comes to your email.' }, 429);
    if (await count(env, "SELECT COUNT(*) AS n FROM borrow_log WHERE (author = ? OR ip = ?) AND kind = 'message' AND at > ?", author, ip, dayAgo) >= MSGS_A_DAY) return json({ error: 'That’s enough messages for today. Try again tomorrow.' }, 429);
    if (it.msgs >= 25) return json({ error: 'This listing has had a lot of messages. Try another one.' }, 429);
    const to = await emailOf(env, it.sub_id);
    if (!to) return json({ error: 'This neighbor isn’t taking messages right now.' }, 410);
    if (!env.RESEND_API_KEY) return json({ error: 'Messages aren’t switched on yet.' }, 503);
    const token = randomToken(), site = url.origin, tn = await townName(env, request, town);
    const sent = await relay(env, {
      to, replyTo: mine.email,
      subject: it.kind === 'ask' ? `${res.username} answered your borrow request: ${it.item}` : `${res.username} would like to borrow your ${it.item}`,
      heading: it.kind === 'ask' ? `${res.username} can help with your request to borrow ${it.item}` : `${res.username} would like to borrow your ${it.item}`,
      quote: text,
      lines: [`${res.username} checked their address in ${tn} on Agorri.`, 'Reply to this email to answer. Your reply goes straight to them, and they will see your email address. If you would rather not, you don’t have to reply.', 'Borrowing on Agorri is free, between neighbors. Meet on a porch or in a public place, and check items together.'],
      links: [['Close this listing', `${site}/api/borrow?close=${it.token}`], [`Stop ${res.username} from messaging you`, `${site}/api/borrow?block=${token}`]],
    });
    if (sent !== true) return json({ error: 'We couldn’t send that just now. Try again later.' }, 502);
    await env.DB.prepare("INSERT INTO borrow_log (item_id, author, ip, kind, token, at) VALUES (?, ?, ?, 'message', ?, ?)").bind(id, author, ip, token, nowIso).run();
    await env.DB.prepare('UPDATE borrow_items SET msgs = msgs + 1 WHERE id = ?').bind(id).run();
    return json({ ok: true });
  }
  return json({ error: 'Unknown action.' }, 400);
}
