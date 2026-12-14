// GET /api/feed?town=<id> : merges the official sources in that town's feeds file (towns.json files.feeds) into one feed.
// Source types: rss, atom, bluesky, links (a homepage), x (X accounts via a scheduled Apify task; see README),
// reddit (a subreddit's top posts of the week) and bsky-search (Bluesky posts that mention the town), both tagged "social"
// with score and comment counts for Layout 12's "Talked about" column. `only` (a pattern) keeps items that match it.
// Sources tagged "safety" (police and fire), "news" (the local paper), "business" or "parks" keep the tag so the page can show them in the right place.
// Each source also passes along its level (City, County, State, Federal) and kind (official or candidate), and is capped at `max`
// items (default 6 for official accounts, 12 for tagged news-style sources) so a chatty account on one platform cannot crowd out the rest.
// Cached for 1 minute per town at Cloudflare's edge so each upstream site sees at most ~60 requests an hour.
const TTL = 60;
const CAP = src => Math.max(1, Math.min(15, src.max || (src.tag ? 12 : 6)));
const onlyRe = src => { try { return src.only ? new RegExp(src.only, 'i') : null; } catch (e) { return null; } };
const meta = (src, items) => items.filter(i => { const re = onlyRe(src); return !re || re.test((i.quote || '') + ' ' + (i.gist || '')); }).map(i => ({ ...i, ...(src.tag ? { tag: src.tag } : {}), ...(src.level ? { level: src.level } : {}), ...(src.kind ? { kind: src.kind } : {}), ...(src.person ? { person: src.person } : {}), ...(src.need ? { need: src.need } : {}) }));

const decode = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#0?39;|&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n))
  .replace(/&amp;/g, '&');
const strip = s => decode(decode(s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const tag = (b, n) => { const m = b.match(new RegExp('<' + n + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + n + '>', 'i')); return m ? m[1] : ''; };
const iso = s => { const d = new Date(s); return isNaN(d) ? null : d.toISOString(); };

export function parseRSS(xml, src) {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].slice(0, 15).map(m => {
    const b = m[0];
    return { who: src.who, platform: src.platform, when: iso(strip(tag(b, 'pubDate'))), quote: strip(tag(b, 'title')),
      gist: strip(tag(b, 'description')).slice(0, 220), url: strip(tag(b, 'link')), source: src.id };
  }).filter(x => x.when && x.quote).slice(0, CAP(src));
}
export function parseAtom(xml, src) {
  return [...xml.matchAll(/<entry[\s>][\s\S]*?<\/entry>/gi)].slice(0, 10).map(m => {
    const b = m[0];
    const href = (b.match(/<link[^>]*href="([^"]+)"/i) || [])[1] || '';
    return { who: src.who, platform: src.platform, when: iso(strip(tag(b, 'published')) || strip(tag(b, 'updated'))),
      quote: strip(tag(b, 'title')), gist: '', url: decode(href), source: src.id };
  }).filter(x => x.when && x.quote).slice(0, CAP(src));
}
export function parseBluesky(json, src) {
  return (json.feed || []).filter(f => !f.reason && f.post && f.post.record).map(f => {
    const p = f.post;
    return { who: src.who, platform: 'Bluesky', when: iso(p.record.createdAt), quote: String(p.record.text || '').slice(0, 500), gist: '',
      url: 'https://bsky.app/profile/' + ((p.author && p.author.handle) || src.actor) + '/post/' + p.uri.split('/').pop(),
      person: src.person, images: (p.embed && p.embed.images) ? p.embed.images.length : 0, source: src.id };
  }).filter(x => x.when).slice(0, CAP(src));
}

// type "links": a news homepage with no feed. Reads <a href> links whose URL matches src.match (with year, month, day groups),
// keeps the longest text per URL, and dates each item from its URL (page order kept within a day).
export function parseLinks(html, src) {
  const re = new RegExp(src.match), skip = src.skip ? new RegExp(src.skip, 'i') : null, seen = new Map();
  for (const m of html.matchAll(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    let url = decode(m[1]); try { url = new URL(url, src.url).toString(); } catch (e) { continue; }
    const d = url.match(re); if (!d) continue;
    const title = strip(m[2]); if (title.length < 12 || (skip && skip.test(title))) continue;
    const prev = seen.get(url); if (!prev) seen.set(url, { title, date: d[1] + '-' + d[2] + '-' + d[3], n: seen.size }); else if (title.length > prev.title.length) prev.title = title;
  }
  return [...seen.entries()].sort((a, b) => b[1].date.localeCompare(a[1].date) || a[1].n - b[1].n).slice(0, CAP(src))
    .map(([url, x], i) => ({ who: src.who, platform: src.platform, when: new Date(Date.parse(x.date + 'T16:00:00Z') - i * 1000).toISOString(), quote: x.title, gist: '', url, source: src.id }));
}

// type "x": posts from X (Twitter) accounts, read from a scheduled Apify task's latest results (X has no free API).
// One task covers every handle; env APIFY_TOKEN and APIFY_X_TASK (the task id) must be set. Items are matched to src.handle.
let xCache = { at: 0, items: null };
async function apifyX(env) {
  if (!env || !env.APIFY_TOKEN || !env.APIFY_X_TASK) return [];
  if (xCache.items && Date.now() - xCache.at < 10 * 60e3) return xCache.items;
  const u = 'https://api.apify.com/v2/actor-tasks/' + encodeURIComponent(env.APIFY_X_TASK) + '/runs/last/dataset/items?status=SUCCEEDED&clean=true&limit=1000&token=' + encodeURIComponent(env.APIFY_TOKEN);
  const r = await fetch(u, { headers: { 'user-agent': 'Agorri civic feed (agorri.com)' } });
  if (!r.ok) throw new Error('apify ' + r.status);
  const items = await r.json();
  xCache = { at: Date.now(), items: Array.isArray(items) ? items : [] };
  return xCache.items;
}
export function parseX(items, src) {
  const want = String(src.handle || '').replace(/^@/, '').toLowerCase();
  const pick = (...v) => v.find(x => x != null && x !== '');
  return (items || []).map(t => {
    const a = t.author || t.user || {};
    const handle = String(pick(a.userName, a.username, a.screen_name, t.username, t.screen_name, '') || '').replace(/^@/, '').toLowerCase();
    const id = pick(t.id, t.id_str, t.tweetId);
    const text = String(pick(t.text, t.full_text, t.fullText, '') || '');
    const when = iso(pick(t.createdAt, t.created_at, t.date, ''));
    const url = pick(t.url, t.twitterUrl, handle && id ? `https://x.com/${handle}/status/${id}` : '');
    const isReply = !!(t.isReply || t.inReplyToId || t.in_reply_to_status_id_str);
    const isRT = !!(t.isRetweet || t.retweeted_tweet || t.retweetedTweet || /^RT @/.test(text));
    return { handle, text, when, url, isReply, isRT, images: ((t.extendedEntities || t.extended_entities || {}).media || t.media || []).length || 0 };
  }).filter(x => x.handle === want && x.when && x.text && x.url && !x.isReply && !x.isRT)
    .sort((a, b) => b.when.localeCompare(a.when)).slice(0, CAP(src))
    .map(x => ({ who: src.who, platform: 'X', when: x.when, quote: decode(x.text).replace(/\s*https:\/\/t\.co\/\w+$/, '').slice(0, 500), gist: '', url: x.url, images: x.images, source: src.id }));
}

// type "reddit": a subreddit's top posts of the past week: title, score and comment count, linked to the post on Reddit.
// With REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET set it uses Reddit's API (an app-only token); otherwise the public JSON.
// Adult, pinned and removed posts are left out.
const UA = 'web:agorri-civic-feed:1.0 (agorri.com)';
const SOCIAL_SKIP = /\b(fuck|shit|cunt|bitch|nigg|fag|retard|whore|slut)/i;
let rdTok = { t: '', exp: 0 };
async function redditToken(env) {
  if (!env || !env.REDDIT_CLIENT_ID || !env.REDDIT_CLIENT_SECRET) return '';
  if (rdTok.t && Date.now() < rdTok.exp) return rdTok.t;
  const r = await fetch('https://www.reddit.com/api/v1/access_token', { method: 'POST', headers: { authorization: 'Basic ' + btoa(env.REDDIT_CLIENT_ID + ':' + env.REDDIT_CLIENT_SECRET), 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA }, body: 'grant_type=client_credentials' });
  if (!r.ok) throw new Error('reddit token ' + r.status);
  const j = await r.json(); rdTok = { t: j.access_token || '', exp: Date.now() + ((j.expires_in || 3600) - 60) * 1000 }; return rdTok.t;
}
export function parseReddit(json, src) {
  return (((json && json.data && json.data.children) || []).map(c => c && c.data)).filter(d => d && d.title && d.permalink && !d.over_18 && !d.stickied && !d.removed_by_category && !SOCIAL_SKIP.test(d.title))
    .map(d => ({ who: 'r/' + (d.subreddit || src.sub), platform: 'Reddit', when: new Date((d.created_utc || 0) * 1000).toISOString(), quote: decode(d.title).slice(0, 300), gist: '', url: 'https://www.reddit.com' + d.permalink, score: d.score || 0, comments: d.num_comments || 0, source: src.id }))
    .filter(x => x.when > '2000').slice(0, Math.max(CAP(src), 25));
}
// Reddit's Atom feed: titles and links in Reddit's top order, without counts (rank keeps that order)
export function parseRedditFeed(xml, src) {
  return [...xml.matchAll(/<entry[\s>][\s\S]*?<\/entry>/gi)].map((m, i) => {
    const b = m[0]; const href = (b.match(/<link[^>]*href="([^"]+)"/i) || [])[1] || '';
    return { who: 'r/' + src.sub, platform: 'Reddit', when: iso(strip(tag(b, 'published')) || strip(tag(b, 'updated'))), quote: strip(tag(b, 'title')).slice(0, 300), gist: '', url: decode(href), score: null, comments: null, rank: i + 1, source: src.id };
  }).filter(x => x.when && x.quote && /^https:\/\/www\.reddit\.com\//.test(x.url) && !SOCIAL_SKIP.test(x.quote)).slice(0, 25);
}
// type "bsky-search": the most-liked Bluesky posts of the past week that match src.q. With BSKY_HANDLE and BSKY_APP_PASSWORD
// set it searches as that account (Bluesky can require a signed-in search); otherwise the public endpoint.
let bsTok = { t: '', exp: 0 };
async function bskyToken(env) {
  if (!env || !env.BSKY_HANDLE || !env.BSKY_APP_PASSWORD) return '';
  if (bsTok.t && Date.now() < bsTok.exp) return bsTok.t;
  const r = await fetch('https://bsky.social/xrpc/com.atproto.server.createSession', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ identifier: env.BSKY_HANDLE, password: env.BSKY_APP_PASSWORD }) });
  if (!r.ok) throw new Error('bluesky session ' + r.status);
  const j = await r.json(); bsTok = { t: j.accessJwt || '', exp: Date.now() + 50 * 60e3 }; return bsTok.t;
}
export function parseBskySearch(json, src) {
  return (json.posts || []).filter(p => p && p.record && p.record.text && p.uri && !SOCIAL_SKIP.test(p.record.text) && !(p.labels || []).some(l => /porn|sexual|nudity|gore/.test(l.val || ''))).map(p => ({
    who: (p.author && (p.author.displayName || p.author.handle)) || 'Bluesky', platform: 'Bluesky', when: iso(p.record.createdAt || p.indexedAt), quote: String(p.record.text).slice(0, 500), gist: '',
    url: 'https://bsky.app/profile/' + ((p.author && p.author.handle) || '') + '/post/' + String(p.uri).split('/').pop(), score: (p.likeCount || 0) + (p.repostCount || 0), comments: p.replyCount || 0, source: src.id })).filter(x => x.when).slice(0, Math.max(CAP(src), 25));
}

async function fetchSource(src, env) {
  if (src.type === 'reddit') {
    const tok = await redditToken(env).catch(() => '');
    const u = (tok ? 'https://oauth.reddit.com/r/' : 'https://www.reddit.com/r/') + encodeURIComponent(src.sub) + (tok ? '/top' : '/top.json') + '?t=week&limit=50&raw_json=1';
    const r = await fetch(u, { headers: { 'user-agent': UA, accept: 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, cf: { cacheTtl: 900, cacheEverything: true } });
    if (r.ok) return parseReddit(await r.json(), src);
    if (tok) throw new Error(src.id + ' ' + r.status);
    // without an app key Reddit may refuse the JSON; its top-of-the-week feed still lists the posts in Reddit's own order
    const f = await fetch('https://www.reddit.com/r/' + encodeURIComponent(src.sub) + '/top/.rss?t=week&limit=25', { headers: { 'user-agent': UA }, cf: { cacheTtl: 900, cacheEverything: true } });
    if (!f.ok) throw new Error(src.id + ' ' + r.status + '/' + f.status);
    return parseRedditFeed(await f.text(), src);
  }
  if (src.type === 'bsky-search') {
    const tok = await bskyToken(env).catch(() => '');
    const since = new Date(Date.now() - 7 * 864e5).toISOString();
    const u = (tok ? 'https://bsky.social' : 'https://public.api.bsky.app') + '/xrpc/app.bsky.feed.searchPosts?sort=top&limit=40&lang=en&since=' + encodeURIComponent(since) + '&q=' + encodeURIComponent(src.q);
    const r = await fetch(u, { headers: { 'user-agent': UA, ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, cf: { cacheTtl: 900, cacheEverything: true } });
    if (!r.ok) throw new Error(src.id + ' ' + r.status);
    return parseBskySearch(await r.json(), src);
  }
  if (src.type === 'x') return parseX(await apifyX(env), src);
  const init = { headers: { 'user-agent': 'Agorri civic feed (agorri.com)' }, cf: { cacheTtl: TTL, cacheEverything: true } };
  if (src.type === 'bluesky') {
    const r = await fetch('https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=' + encodeURIComponent(src.actor) + '&limit=15&filter=posts_no_replies', init);
    if (!r.ok) throw new Error(src.id + ' ' + r.status);
    return parseBluesky(await r.json(), src);
  }
  const r = await fetch(src.url, init);
  if (!r.ok) throw new Error(src.id + ' ' + r.status);
  const xml = await r.text();
  return src.type === 'atom' ? parseAtom(xml, src) : src.type === 'links' ? parseLinks(xml, src) : parseRSS(xml, src);
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  const want = (new URL(request.url).searchParams.get('town') || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
  let feedsPath = '/feeds.json', town = want || 'default';
  try {
    const reg = await (await env.ASSETS.fetch(new URL('/towns.json', request.url))).json();
    const t = (reg.towns || []).find(x => x.id === (want || reg.default));
    if (want && !t) return new Response(JSON.stringify({ error: 'unknown town' }), { status: 404, headers: { 'content-type': 'application/json' } });
    if (t) { town = t.id; if (t.files && t.files.feeds) feedsPath = '/' + t.files.feeds.replace(/^\//, ''); }
  } catch (e) { /* no registry: fall back to /feeds.json */ }
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(new URL('/api/feed?town=' + town, request.url).toString());
  if (cache) { const hit = await cache.match(key); if (hit) return hit; }
  const cfg = await (await env.ASSETS.fetch(new URL(feedsPath, request.url))).json();
  const results = await Promise.allSettled((cfg.sources || []).map(s => fetchSource(s, env).then(items => meta(s, items))));
  const all = results.flatMap(r => r.status === 'fulfilled' ? r.value : []).sort((a, b) => b.when.localeCompare(a.when));
  // social posts ride outside the cap, so a busy week of officials' posts can't push out what people are talking about
  const items = all.filter(i => i.tag !== 'social').slice(0, 160).concat(all.filter(i => i.tag === 'social').slice(0, 80)).sort((a, b) => b.when.localeCompare(a.when));
  const errors = results.map((r, i) => r.status === 'rejected' ? (cfg.sources[i].id) : null).filter(Boolean);
  // why each failed source failed (an upstream status like "social-r-nashua 403/403"), for fixing feeds
  const why = Object.fromEntries(results.map((r, i) => r.status === 'rejected' ? [cfg.sources[i].id, String((r.reason && r.reason.message) || r.reason).slice(0, 120)] : null).filter(Boolean));
  const res = new Response(JSON.stringify({ town, updated: new Date().toISOString(), items, errors, why }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=' + TTL } });
  if (cache) context.waitUntil(cache.put(key, res.clone()));
  return res;
}
