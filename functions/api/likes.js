// /api/likes : a "Like" on any item on the site (an issue, a board case, a notice, an event, a meeting, a decision...).
// One like per browser per item, using the same salted browser hash as Talk, Views and Today's question. It stores no
// name, no email and no address: only the town, the item's type and id, the hashed browser and the time. Tables are
// created on first use.
//   GET  /api/likes?town=<id>[&place=<id>]   -> { counts: [{t, id, n}], mine: [{t, id}] }  (mine needs x-agorri-client)
//   POST /api/likes {town, place?, t, id, on}  -> { on, n }
import { getSalt } from '../../lib/salt.js';

const TYPES = new Set(['town', 'issue', 'meeting', 'bmeeting', 'decision', 'post', 'news', 'event', 'idea', 'candidate', 'race', 'park', 'project', 'program', 'parknote', 'business', 'notice', 'case', 'official', 'person', 'game', 'school', 'budget', 'housing', 'question', 'election', 'feature', 'market', 'congregation', 'help', 'alert', 'tender']);
const PER_TOWN_CAP = 3000; // likes one browser can hold in one place
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|monitor|curl|wget|python|scrapy/i;
const json = (o, status = 200, cache = 'no-store') => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache } });
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
async function hash(s, salt) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + '|' + s)); return [...new Uint8Array(d)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join(''); }
export const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS item_likes (town TEXT NOT NULL, ref_t TEXT NOT NULL, ref_id TEXT NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (town, ref_t, ref_id, author))',
  'CREATE INDEX IF NOT EXISTS item_likes_author ON item_likes (author, town)',
];
async function townKey(env, request, town, place) {
  try {
    const reg = await (await env.ASSETS.fetch(new URL('/towns.json', request.url))).json();
    const t = (reg.towns || []).find(x => x.id === town && x.status === 'live'); if (!t) return null;
    if (!place) return town;
    return (t.subtowns || []).some(x => x.id === place && !x.of) ? town + '/' + place : null;
  } catch (e) { return null; }
}

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.DB) return json({ error: 'Not connected yet.' }, 503);
  for (const s of SCHEMA) await env.DB.prepare(s).run();
  const url = new URL(request.url);
  const cid = clean(request.headers.get('x-agorri-client'), 64);
  if (request.method === 'GET') {
    const key = await townKey(env, request, clean(url.searchParams.get('town'), 40).toLowerCase(), clean(url.searchParams.get('place'), 40).toLowerCase());
    if (!key) return json({ error: 'Unknown town.' }, 404);
    const r = await env.DB.prepare('SELECT ref_t AS t, ref_id AS id, COUNT(*) AS n FROM item_likes WHERE town = ? GROUP BY ref_t, ref_id').bind(key).all();
    let mine = [];
    if (cid) { const me = await hash(cid, await getSalt(env)); const m = await env.DB.prepare('SELECT ref_t AS t, ref_id AS id FROM item_likes WHERE town = ? AND author = ?').bind(key, me).all(); mine = (m.results || []).map(x => ({ t: x.t, id: x.id })); }
    return json({ town: key, counts: (r.results || []).map(x => ({ t: x.t, id: x.id, n: x.n })), mine });
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== url.host) return json({ error: 'Cross-site requests are not allowed.' }, 403);
  if (!cid) return json({ error: 'Missing browser id.' }, 400);
  if (BOT.test(request.headers.get('user-agent') || '')) return json({ error: 'Not counted.' }, 403);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'Bad request.' }, 400); }
  const t = clean(b && b.t, 20), id = clean(b && b.id, 200), on = !!(b && b.on);
  if (!TYPES.has(t) || !id) return json({ error: 'Unknown item.' }, 400);
  const key = await townKey(env, request, clean(b && b.town, 40).toLowerCase(), clean(b && b.place, 40).toLowerCase());
  if (!key) return json({ error: 'Unknown town.' }, 404);
  const me = await hash(cid, await getSalt(env));
  if (on) {
    const used = await env.DB.prepare('SELECT COUNT(*) AS n FROM item_likes WHERE author = ? AND town = ?').bind(me, key).first();
    if (used && used.n >= PER_TOWN_CAP) return json({ error: 'Too many likes from this browser.' }, 429);
    await env.DB.prepare('INSERT OR IGNORE INTO item_likes (town, ref_t, ref_id, author, at) VALUES (?, ?, ?, ?, ?)').bind(key, t, id, me, new Date().toISOString()).run();
  } else {
    await env.DB.prepare('DELETE FROM item_likes WHERE town = ? AND ref_t = ? AND ref_id = ? AND author = ?').bind(key, t, id, me).run();
  }
  const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM item_likes WHERE town = ? AND ref_t = ? AND ref_id = ?').bind(key, t, id).first();
  return json({ on, n: (c && c.n) || 0 });
}
