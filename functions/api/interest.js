// /api/interest : counts taps on a feature that is not built yet, so the admin can see demand before building it.
// POST {town, feature, key} from the page: one row per tap (key is what the tap was about, e.g. a school).
// GET ?town=&feature=  with the moderator key (x-agorri-mod = MOD_TOKEN): taps and distinct browsers, per key.
// It stores no name, email or address: a salted hash of the browser id and of the network address, for counting
// distinct people and for a daily cap. Tables are created on first use.
import { getSalt } from '../../lib/salt.js';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
async function hash(s, salt) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + '|' + s)); return [...new Uint8Array(d)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join(''); }
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
export const FEATURES = ['school-rides'];
export const TAPS_A_DAY = 40; // per network address
export const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS interest_taps (id INTEGER PRIMARY KEY AUTOINCREMENT, town TEXT NOT NULL, feature TEXT NOT NULL, key TEXT NOT NULL, step TEXT NOT NULL, author TEXT NOT NULL, ip TEXT, at TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS interest_town ON interest_taps (town, feature, key)',
];
const STEPS = ['open', 'apply']; // open: opened the card's "how it will work"; apply: tapped "Apply" / "Tell me when it opens"

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.DB) return json({ error: 'Not connected yet.' }, 503);
  for (const s of SCHEMA) await env.DB.prepare(s).run();
  const url = new URL(request.url);
  const tn = s => clean(s, 60).toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (request.method === 'GET') {
    const mod = !!env.MOD_TOKEN && env.MOD_TOKEN.length >= 16 && same(request.headers.get('x-agorri-mod') || '', env.MOD_TOKEN);
    if (!mod) return json({ error: 'Admins only.' }, 403);
    const town = tn(url.searchParams.get('town')), feature = clean(url.searchParams.get('feature'), 40);
    if (!town || !FEATURES.includes(feature)) return json({ error: 'Bad request.' }, 400);
    const rows = (await env.DB.prepare('SELECT key, step, COUNT(*) AS taps, COUNT(DISTINCT author) AS people, MAX(at) AS last FROM interest_taps WHERE town = ? AND feature = ? GROUP BY key, step ORDER BY key').bind(town, feature).all()).results || [];
    const tot = await env.DB.prepare("SELECT COUNT(*) AS taps, COUNT(DISTINCT author) AS people, COUNT(DISTINCT CASE WHEN step = 'apply' THEN author END) AS applied, MIN(at) AS first, MAX(at) AS last FROM interest_taps WHERE town = ? AND feature = ?").bind(town, feature).first();
    const by = {};
    rows.forEach(r => { const k = by[r.key] || (by[r.key] = { key: r.key, taps: 0, open: 0, apply: 0, people: 0, last: '' }); k.taps += r.taps; k[r.step] = r.people; k.people = Math.max(k.people, r.people); if (r.last > k.last) k.last = r.last; });
    return json({ town, feature, taps: (tot && tot.taps) || 0, people: (tot && tot.people) || 0, applied: (tot && tot.applied) || 0, first: (tot && tot.first) || null, last: (tot && tot.last) || null, keys: Object.values(by).sort((a, b) => b.people - a.people || a.key.localeCompare(b.key)) });
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== url.host) return json({ error: 'Cross-site requests are not allowed.' }, 403);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'Bad request.' }, 400); }
  const town = tn(b.town), feature = clean(b.feature, 40), key = clean(b.key, 80).toLowerCase().replace(/[^a-z0-9-]/g, '') || 'any', step = STEPS.includes(b.step) ? b.step : 'open';
  if (!town || !FEATURES.includes(feature)) return json({ error: 'Bad request.' }, 400);
  if (/bot|crawl|spider|headless|lighthouse|preview|monitor|curl|wget|python/i.test(request.headers.get('user-agent') || '')) return json({ ok: true });
  const salt = await getSalt(env);
  const author = await hash(clean(request.headers.get('x-agorri-client'), 64) || 'anon', salt);
  const ip = await hash(request.headers.get('cf-connecting-ip') || 'unknown', salt);
  const now = new Date(), dayAgo = new Date(now - 864e5).toISOString();
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM interest_taps WHERE ip = ? AND at > ?').bind(ip, dayAgo).first();
  if (((n && n.n) || 0) >= TAPS_A_DAY) return json({ ok: true, capped: true });
  // the same browser tapping the same thing again within a day is one tap
  const dup = await env.DB.prepare('SELECT 1 AS x FROM interest_taps WHERE town = ? AND feature = ? AND key = ? AND step = ? AND author = ? AND at > ?').bind(town, feature, key, step, author, dayAgo).first();
  if (!dup) await env.DB.prepare('INSERT INTO interest_taps (town, feature, key, step, author, ip, at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(town, feature, key, step, author, ip, now.toISOString()).run();
  return json({ ok: true });
}
