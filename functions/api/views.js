// /api/views : counts when someone opens a record page, and lists the most opened records of the last days.
// A record is an issue, a decision or a meeting. One count per browser per record per day, using the same salted
// browser hash as Talk and Today's question. To blunt someone clearing their browser and reloading, one network
// address adds at most IP_CAP counts to a record in a day; the address is kept only as a salted hash and dropped
// after the day ends. It stores no name and no home address, and only the record ids it is given. The page turns ids
// back into titles from its own data, so nothing one visitor sends is ever shown to another. Tables are created on
// first use.
import { getSalt } from '../../lib/salt.js';

const TYPES = new Set(['issue', 'decision', 'meeting']);
const DAY_CAP = 150; // counted views per browser per day
const IP_CAP = 5;    // counted views of one record from one network address per day (a household or an office)
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|monitor|curl|wget|python|scrapy/i;
const json = (o, status = 200, cache = 'no-store') => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache } });
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
async function hash(s, salt) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + '|' + s)); return [...new Uint8Array(d)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join(''); }
export const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS view_counts (town TEXT NOT NULL, ref_t TEXT NOT NULL, ref_id TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (town, ref_t, ref_id, day))',
  'CREATE TABLE IF NOT EXISTS view_seen (author TEXT NOT NULL, town TEXT NOT NULL, ref_t TEXT NOT NULL, ref_id TEXT NOT NULL, day TEXT NOT NULL, ip TEXT, PRIMARY KEY (author, town, ref_t, ref_id, day))',
];
const dayOf = d => d.toISOString().slice(0, 10); // days are counted in UTC
const addDays = (day, n) => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return dayOf(d); };
// The key counts are kept under: the town id, or "town/place" for one town inside a region (towns.json "subtowns").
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
  const today = dayOf(new Date());
  if (request.method === 'GET') {
    const key = await townKey(env, request, clean(url.searchParams.get('town'), 40).toLowerCase(), clean(url.searchParams.get('place'), 40).toLowerCase());
    if (!key) return json({ error: 'Unknown town.' }, 404);
    const days = Math.min(31, Math.max(1, parseInt(url.searchParams.get('days'), 10) || 7));
    const limit = Math.min(30, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 10));
    const since = addDays(today, -(days - 1));
    const r = await env.DB.prepare('SELECT ref_t AS t, ref_id AS id, SUM(n) AS n FROM view_counts WHERE town = ? AND day >= ? GROUP BY ref_t, ref_id ORDER BY SUM(n) DESC, MAX(day) DESC, ref_id ASC LIMIT ?').bind(key, since, limit).all();
    const tot = await env.DB.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM view_counts WHERE town = ? AND day >= ?').bind(key, since).first();
    return json({ town: key, days, since, total: (tot && tot.n) || 0, items: (r.results || []).map(x => ({ t: x.t, id: x.id, n: x.n })) }, 200, 'public, max-age=120');
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== url.host) return json({ error: 'Cross-site requests are not allowed.' }, 403);
  const cid = clean(request.headers.get('x-agorri-client'), 64);
  if (!cid) return json({ error: 'Missing browser id.' }, 400);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'Bad request.' }, 400); }
  const t = clean(b && b.t, 20), id = clean(b && b.id, 200);
  if (!TYPES.has(t) || !id) return json({ error: 'Unknown record.' }, 400);
  const key = await townKey(env, request, clean(b && b.town, 40).toLowerCase(), clean(b && b.place, 40).toLowerCase());
  if (!key) return json({ error: 'Unknown town.' }, 404);
  if (BOT.test(request.headers.get('user-agent') || '')) return json({ counted: false });
  const salt = await getSalt(env);
  const me = await hash(cid, salt), ip = await hash(request.headers.get('cf-connecting-ip') || 'unknown', salt);
  const used = await env.DB.prepare('SELECT COUNT(*) AS n FROM view_seen WHERE author = ? AND day = ?').bind(me, today).first();
  if (used && used.n >= DAY_CAP) return json({ counted: false });
  const same = await env.DB.prepare('SELECT COUNT(*) AS n FROM view_seen WHERE ip = ? AND town = ? AND ref_t = ? AND ref_id = ? AND day = ?').bind(ip, key, t, id, today).first();
  if (same && same.n >= IP_CAP) return json({ counted: false });
  const ins = await env.DB.prepare('INSERT OR IGNORE INTO view_seen (author, town, ref_t, ref_id, day, ip) VALUES (?, ?, ?, ?, ?, ?)').bind(me, key, t, id, today, ip).run();
  const fresh = !!(ins && ins.meta && ins.meta.changes);
  if (fresh) await env.DB.prepare('INSERT INTO view_counts (town, ref_t, ref_id, day, n) VALUES (?, ?, ?, ?, 1) ON CONFLICT(town, ref_t, ref_id, day) DO UPDATE SET n = n + 1').bind(key, t, id, today).run();
  // "seen" rows only stop double counting within a day; older ones are dropped
  if (Math.random() < 0.05) await env.DB.prepare('DELETE FROM view_seen WHERE day < ?').bind(today).run();
  return json({ counted: fresh });
}
