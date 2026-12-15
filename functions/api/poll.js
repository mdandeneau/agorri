// /api/poll : Support or Oppose on a decision Agorri tracks (an issue in data/<town>/record.json), one answer per browser.
// Anyone can answer. An answer from an address-checked resident (talk_residents) also counts as a verified resident's, with
// their ward when the check found one; answers given before the check are upgraded by /api/verify when it succeeds.
// Results are feedback from participants, not a vote of the town. Small counts are never sent: a group's split shows only
// from SHOW_AT answers, and a ward's only from WARD_AT verified answers, so a handful of neighbors can't be told apart.
// GET ?town=&id=  ->  tallies.  POST {town, id, choice: "s" | "o" | ""}  ("" takes your answer back).
import { getSalt } from '../../lib/salt.js';

export const SHOW_AT = 25;
export const WARD_AT = 10;
const CHOICES = ['s', 'o'];
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
async function hash(s, salt) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + '|' + s)); return [...new Uint8Array(d)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join(''); }
export const SCHEMA = 'CREATE TABLE IF NOT EXISTS poll_votes (pid TEXT NOT NULL, town TEXT NOT NULL, author TEXT NOT NULL, choice TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, ward INTEGER, at TEXT NOT NULL, PRIMARY KEY (pid, author))';
const INDEX = 'CREATE INDEX IF NOT EXISTS poll_votes_town_pid ON poll_votes (town, pid)';

// the town and the issue, both from the site's own files
async function place(env, request, town, id) {
  try {
    const reg = await (await env.ASSETS.fetch(new URL('/towns.json', request.url))).json();
    const t = (reg.towns || []).find(x => x.id === town && x.status === 'live');
    if (!t || !t.files || !t.files.record) return null;
    const rec = await (await env.ASSETS.fetch(new URL('/' + t.files.record.replace(/^\//, ''), request.url))).json();
    const issue = (rec.issues || []).find(x => x.id === id);
    return issue ? { t, issue } : null;
  } catch (e) { return null; }
}
const group = (s, o) => { const n = s + o; return n >= SHOW_AT ? { shown: true, s, o } : { shown: false }; };
async function tally(env, town, pid, me, wards) {
  const r = await env.DB.prepare('SELECT choice, verified, ward, COUNT(*) AS n FROM poll_votes WHERE town = ? AND pid = ? GROUP BY choice, verified, ward').bind(town, pid).all();
  const all = { s: 0, o: 0 }, ver = { s: 0, o: 0 }, byWard = {};
  (r.results || []).forEach(x => {
    if (!CHOICES.includes(x.choice)) return;
    all[x.choice] += x.n;
    if (x.verified) { ver[x.choice] += x.n; if (x.ward) { const w = (byWard[x.ward] = byWard[x.ward] || { s: 0, o: 0 }); w[x.choice] += x.n; } }
  });
  const out = { all: group(all.s, all.o), verified: group(ver.s, ver.o), showAt: SHOW_AT, wardAt: WARD_AT, wards: [] };
  // A hidden ward must not be recoverable by subtracting the shown wards from the verified total: the hidden wards together
  // hold either no answers, or at least WARD_AT answers spread over two or more wards. Until then the next smallest ward is
  // hidden too.
  const W = []; for (let w = 1; w <= (wards || 0); w++) { const x = byWard[w] || { s: 0, o: 0 }; W.push({ ward: w, s: x.s, o: x.o, n: x.s + x.o, hide: x.s + x.o < WARD_AT }); }
  const safe = () => { const H = W.filter(x => x.hide); const sum = H.reduce((a, x) => a + x.n, 0); return sum === 0 || (H.filter(x => x.n > 0).length >= 2 && sum >= WARD_AT); };
  while (!safe()) { const next = W.filter(x => !x.hide).sort((a, b) => a.n - b.n)[0]; if (!next) break; next.hide = true; }
  W.forEach(x => out.wards.push(x.hide ? { ward: x.ward, shown: false } : { ward: x.ward, shown: true, s: x.s, o: x.o }));
  let mine = null, res = null;
  if (me) {
    mine = await env.DB.prepare('SELECT choice FROM poll_votes WHERE pid = ? AND author = ?').bind(pid, me).first();
    try { res = await env.DB.prepare('SELECT ward FROM talk_residents WHERE author = ? AND town = ?').bind(me, town).first(); }
    catch (e) { try { res = await env.DB.prepare('SELECT 1 AS x FROM talk_residents WHERE author = ? AND town = ?').bind(me, town).first(); } catch (e2) {} }
  }
  out.mine = mine ? mine.choice : null;
  out.me = { verified: !!res, ward: (res && res.ward) || null };
  return out;
}
async function residentOf(env, me, town) {
  try { return await env.DB.prepare('SELECT ward FROM talk_residents WHERE author = ? AND town = ?').bind(me, town).first(); }
  catch (e) { try { const r = await env.DB.prepare('SELECT 1 AS x FROM talk_residents WHERE author = ? AND town = ?').bind(me, town).first(); return r ? { ward: null } : null; } catch (e2) { return null; } }
}

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.DB) return json({ error: 'Not connected yet.' }, 503);
  await env.DB.prepare(SCHEMA).run(); await env.DB.prepare(INDEX).run();
  const url = new URL(request.url);
  const salt = await getSalt(env);
  const cid = clean(request.headers.get('x-agorri-client'), 64);
  const me = cid ? await hash(cid, salt) : null;
  if (request.method === 'GET') {
    const town = clean(url.searchParams.get('town'), 40).toLowerCase(), id = clean(url.searchParams.get('id'), 80);
    const p = await place(env, request, town, id);
    if (!p) return json({ error: 'Unknown decision.' }, 404);
    return json({ id, ...(await tally(env, town, id, me, p.t.wards)) });
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== url.host) return json({ error: 'Cross-site requests are not allowed.' }, 403);
  if (!me) return json({ error: 'Missing browser id.' }, 400);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'Bad request.' }, 400); }
  const town = clean(b.town, 40).toLowerCase(), id = clean(b.id, 80), choice = clean(b.choice, 2);
  if (choice && !CHOICES.includes(choice)) return json({ error: 'Choose Support or Oppose.' }, 400);
  const p = await place(env, request, town, id);
  if (!p) return json({ error: 'Unknown decision.' }, 404);
  if (!choice) await env.DB.prepare('DELETE FROM poll_votes WHERE pid = ? AND author = ?').bind(id, me).run();
  else {
    const r = await residentOf(env, me, town);
    await env.DB.prepare('INSERT INTO poll_votes (pid, town, author, choice, verified, ward, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(pid, author) DO UPDATE SET choice = excluded.choice, verified = excluded.verified, ward = excluded.ward, at = excluded.at')
      .bind(id, town, me, choice, r ? 1 : 0, (r && r.ward) || null, new Date().toISOString()).run();
  }
  return json({ id, ...(await tally(env, town, id, me, p.t.wards)) });
}
