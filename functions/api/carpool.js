// /api/carpool : the school carpool (beta), on the Schools page. Parents and guardians at the same school share
// drop-offs and pickups. Members only, and nothing about any child is collected or shown.
//
// Who can join: an address-checked resident (/api/verify) with a confirmed email (/api/follow), who attests to having a
// child enrolled at that school this year, a valid driver's license and an insured car, and to the rules. Agorri checks
// none of those documents; the community does. A family is approved by two vouches from approved members at the same
// school, or by an admin (the Talk moderator key, MOD_TOKEN), who approves the first families at each school.
// Members see each other as first name and last initial, with an optional neighborhood: no address, no email, no phone.
// Two reports from members suspend a member until an admin looks.
//
// GET ?town=   schools with member counts; this browser's memberships; for schools where it is approved: members,
//              families waiting for vouches, and open ride posts. With the moderator key: every family, for review.
// POST {action, town, key, ...}   join {school, first, last, area?, attest{...}} · vouch {id} · ride {school, kind, dir,
//   days[], time?, area?, seats?, note?} · close {id} · message {id, text} (emails the poster through Agorri,
//   lib/relay.js) · report {id, reason} · leave {school} · admin: approve {id}, remove {id}, reinstate {id}
// GET ?block=TOKEN (the link in each relayed message) stops that sender messaging that member.
import { getSalt } from '../../lib/salt.js';
import { ensureSchema, clean, hash, randomToken, page, esc, sendMail } from '../../lib/follow.js';
import { confirmedEmail, emailOf, checkPublic, checkMessage, relay } from '../../lib/relay.js';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS pool_members (id INTEGER PRIMARY KEY AUTOINCREMENT, town TEXT NOT NULL, school TEXT NOT NULL, author TEXT NOT NULL, sub_id INTEGER NOT NULL, first TEXT NOT NULL, initial TEXT NOT NULL, area TEXT, status TEXT NOT NULL DEFAULT 'pending', attested TEXT NOT NULL, created TEXT NOT NULL, approved TEXT, approved_by TEXT, reports INTEGER NOT NULL DEFAULT 0, ip TEXT, UNIQUE (town, school, author))`,
  `CREATE TABLE IF NOT EXISTS pool_vouches (member_id INTEGER NOT NULL, by_id INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (member_id, by_id))`,
  `CREATE TABLE IF NOT EXISTS pool_reports (member_id INTEGER NOT NULL, by_id INTEGER NOT NULL, reason TEXT, at TEXT NOT NULL, PRIMARY KEY (member_id, by_id))`,
  `CREATE TABLE IF NOT EXISTS pool_rides (id INTEGER PRIMARY KEY AUTOINCREMENT, town TEXT NOT NULL, school TEXT NOT NULL, member_id INTEGER NOT NULL, kind TEXT NOT NULL, dir TEXT NOT NULL, days TEXT NOT NULL, time TEXT, area TEXT, seats INTEGER, note TEXT, status TEXT NOT NULL DEFAULT 'open', created TEXT NOT NULL, closed TEXT)`,
  `CREATE TABLE IF NOT EXISTS pool_log (id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER, ride_id INTEGER, author TEXT, ip TEXT, kind TEXT NOT NULL, token TEXT, at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS pool_blocks (member_id INTEGER NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (member_id, author))`,
];
export const VOUCHES = 2, SUSPEND_AT = 2, MAX_SCHOOLS = 3, RIDES_OPEN = 6, MSGS_A_DAY = 10;
export const ATTEST = ['child', 'license', 'seats', 'nopay', 'checks'];
const KINDS = ['offer', 'need'], DIRS = ['to', 'from', 'both'], DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const REASONS = ['Not a parent at this school', 'Unsafe driving or behavior', 'Asked for money', 'Harassment', 'Something else'];

function same(a, b) { if (!a || !b || a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }
const isAdmin = (request, env) => !!env.MOD_TOKEN && env.MOD_TOKEN.length >= 16 && same(request.headers.get('x-agorri-mod') || '', env.MOD_TOKEN);
const nameOf = m => `${m.first} ${m.initial}.`;
async function count(env, sql, ...a) { const r = await env.DB.prepare(sql).bind(...a).first(); return (r && r.n) || 0; }

// the town's schools, from its own schools.json (colleges left out)
export async function schoolsOf(env, request, town) {
  try {
    const reg = await (await env.ASSETS.fetch(new URL('/towns.json', request.url))).json();
    const t = (reg.towns || []).find(x => x.id === town); if (!t || !t.files || !t.files.schools) return { name: '', list: [] };
    const sj = await (await env.ASSETS.fetch(new URL('/' + t.files.schools, request.url))).json();
    const list = []; for (const d of sj.districts || []) { if (/college/i.test(d.name || '')) continue; for (const s of d.schools || []) if (s.name && !list.includes(s.name)) list.push(s.name); }
    return { name: t.name, list };
  } catch (e) { return { name: '', list: [] }; }
}
const cleanName = s => clean(s, 40).replace(/[^\p{L}\p{M}' .-]/gu, '').replace(/\s+/g, ' ').trim();

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.DB) return json({ error: 'The carpool is not connected yet.' }, 503);
  for (const s of SCHEMA) await env.DB.prepare(s).run();
  await ensureSchema(env.DB);
  const salt = await getSalt(env);
  const url = new URL(request.url);
  const nowIso = new Date().toISOString(), dayAgo = new Date(Date.now() - 864e5).toISOString();
  const author = await hash(clean(request.headers.get('x-agorri-client'), 64) || 'anon', salt);
  const ip = await hash(request.headers.get('cf-connecting-ip') || 'unknown', salt);
  const admin = isAdmin(request, env);

  const bt = url.searchParams.get('block');
  if (request.method === 'GET' && bt) {
    const l = await env.DB.prepare("SELECT l.author, r.member_id, r.town FROM pool_log l JOIN pool_rides r ON r.id = l.ride_id WHERE l.token = ? AND l.kind = 'message'").bind(clean(bt, 80)).first();
    if (!l) return page('That link has expired', '<p>Nothing to stop.</p>', url.origin + '/');
    await env.DB.prepare('INSERT OR IGNORE INTO pool_blocks (member_id, author, at) VALUES (?, ?, ?)').bind(l.member_id, l.author, nowIso).run();
    return page('Stopped', '<p>That member can no longer message you through the carpool. If something was wrong, report them on the carpool page so an admin looks.</p>', url.origin + '/' + l.town + '#carpool');
  }

  if (request.method === 'GET') {
    const town = clean(url.searchParams.get('town'), 60).toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!town) return json({ error: 'Bad request.' }, 400);
    const counts = (await env.DB.prepare("SELECT school, COUNT(*) AS n FROM pool_members WHERE town = ? AND status = 'approved' GROUP BY school").bind(town).all()).results || [];
    const vc = async id => count(env, 'SELECT COUNT(*) AS n FROM pool_vouches WHERE member_id = ?', id);
    const mine = (await env.DB.prepare("SELECT id, school, first, initial, area, status FROM pool_members WHERE town = ? AND author = ? AND status != 'left'").bind(town, author).all()).results || [];
    const me = []; for (const m of mine) me.push({ id: m.id, school: m.school, name: nameOf(m), area: m.area || '', status: m.status === 'removed' ? 'removed' : m.status, vouches: await vc(m.id) });
    const at = {};
    for (const m of mine.filter(x => x.status === 'approved')) {
      const mem = (await env.DB.prepare("SELECT id, first, initial, area, author FROM pool_members WHERE town = ? AND school = ? AND status = 'approved' ORDER BY first").bind(town, m.school).all()).results || [];
      const pend = (await env.DB.prepare("SELECT id, first, initial, area, created FROM pool_members WHERE town = ? AND school = ? AND status = 'pending' ORDER BY created").bind(town, m.school).all()).results || [];
      const P = []; for (const p of pend) P.push({ id: p.id, name: nameOf(p), area: p.area || '', since: p.created, vouches: await vc(p.id), vouched: !!(await count(env, 'SELECT COUNT(*) AS n FROM pool_vouches WHERE member_id = ? AND by_id = ?', p.id, m.id)) });
      const rides = (await env.DB.prepare("SELECT r.id, r.kind, r.dir, r.days, r.time, r.area, r.seats, r.note, r.created, r.member_id, p.first, p.initial FROM pool_rides r JOIN pool_members p ON p.id = r.member_id WHERE r.town = ? AND r.school = ? AND r.status = 'open' AND p.status = 'approved' ORDER BY r.created DESC LIMIT 60").bind(town, m.school).all()).results || [];
      at[m.school] = { members: mem.map(x => ({ id: x.id, name: nameOf(x), area: x.area || '', me: x.author === author })), pending: P,
        rides: rides.map(r => ({ id: r.id, kind: r.kind, dir: r.dir, days: String(r.days || '').split(',').filter(Boolean), time: r.time || '', area: r.area || '', seats: r.seats || null, note: r.note || '', by: nameOf(r), at: r.created, mine: r.member_id === m.id })) };
    }
    const out = { town, vouches: VOUCHES, schools: counts.map(c => ({ school: c.school, members: c.n })), me, at };
    if (admin) { const A = (await env.DB.prepare("SELECT id, school, first, initial, area, status, reports, created, approved_by FROM pool_members WHERE town = ? AND status IN ('pending','approved','suspended') ORDER BY status, created").bind(town).all()).results || [];
      out.admin = []; for (const a of A) out.admin.push({ id: a.id, school: a.school, name: nameOf(a), area: a.area || '', status: a.status, reports: a.reports, since: a.created, by: a.approved_by || '', vouches: await vc(a.id) }); }
    return json(out);
  }

  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== url.host) return json({ error: 'Cross-site requests are not allowed.' }, 403);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'Bad request.' }, 400); }
  const town = clean(b.town, 60).toLowerCase().replace(/[^a-z0-9-]/g, '');
  const act = String(b.action || ''), id = parseInt(b.id, 10) || 0;
  if (!town) return json({ error: 'Bad request.' }, 400);
  const site = url.origin;
  const memberById = i => env.DB.prepare('SELECT * FROM pool_members WHERE id = ? AND town = ?').bind(i, town).first();
  const approvedAt = school => env.DB.prepare("SELECT * FROM pool_members WHERE town = ? AND school = ? AND author = ? AND status = 'approved'").bind(town, school, author).first();
  const welcome = async (m, how) => { const to = await emailOf(env, m.sub_id); if (!to) return;
    await sendMail(env, to, { subject: `You're in the ${m.school} carpool`, html: `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#050505;max-width:600px"><p style="font-size:17px;font-weight:700;margin:0 0 10px">You're in the ${esc(m.school)} carpool (beta)</p><p>${esc(how)} You can now see the other families, post a ride you can give or need, and message members about their posts.</p><p><a href="${esc(site + '/' + town + '#carpool')}">Open the carpool</a></p><p style="font-size:13px;color:#65676B">Each family decides who drives their child. Agorri does not check licenses, insurance or enrollment.</p></div>`, text: `You're in the ${m.school} carpool (beta). ${how}\n${site}/${town}#carpool` }); };

  // ---- admin: the Talk moderator key ----
  if (act === 'approve' || act === 'remove' || act === 'reinstate') {
    if (!admin) return json({ error: 'Only an admin can do that.' }, 403);
    const m = await memberById(id); if (!m) return json({ error: 'Not found.' }, 404);
    if (act === 'remove') { await env.DB.prepare("UPDATE pool_members SET status = 'removed' WHERE id = ?").bind(id).run(); await env.DB.prepare("UPDATE pool_rides SET status = 'closed', closed = ? WHERE member_id = ? AND status = 'open'").bind(nowIso, id).run(); return json({ ok: true, status: 'removed' }); }
    await env.DB.prepare("UPDATE pool_members SET status = 'approved', approved = COALESCE(approved, ?), approved_by = COALESCE(approved_by, 'admin'), reports = CASE WHEN ? = 'reinstate' THEN 0 ELSE reports END WHERE id = ?").bind(nowIso, act, id).run();
    if (act === 'reinstate') await env.DB.prepare('DELETE FROM pool_reports WHERE member_id = ?').bind(id).run();
    if (m.status === 'pending') await welcome(m, 'An Agorri admin approved your family.');
    return json({ ok: true, status: 'approved' });
  }

  // ---- everything else: an address-checked resident with a confirmed email ----
  const res = await env.DB.prepare('SELECT username FROM talk_residents WHERE author = ? AND town = ?').bind(author, town).first();
  if (!res) return json({ error: 'Check your address first. The carpool is for residents.', need: 'verify' }, 403);
  const key = clean(b.key, 80);
  const mail = /^[A-Za-z0-9_-]{20,80}$/.test(key) ? await confirmedEmail(env, await hash('mailkey|' + key, salt)) : null;
  if (!mail) return json({ error: 'Confirm your email first. Members reach each other by email through Agorri, and your address stays hidden.', need: 'email' }, 403);

  if (act === 'join') {
    const S = await schoolsOf(env, request, town); const school = clean(b.school, 120);
    if (!S.list.includes(school)) return json({ error: 'Pick your child’s school from the list.' }, 400);
    const a = b.attest || {}; if (!ATTEST.every(k => a[k] === true)) return json({ error: 'Check every box to join. They are the rules every family agrees to.' }, 400);
    const first = cleanName(b.first), last = cleanName(b.last), area = clean(b.area, 40).replace(/\s+/g, ' ');
    if (first.length < 1 || !last) return json({ error: 'Add your first and last name. Members see your first name and last initial only.' }, 400);
    const bad = checkPublic(area); if (bad) return json({ error: bad }, 400);
    const ex = await env.DB.prepare('SELECT id, status FROM pool_members WHERE town = ? AND school = ? AND author = ?').bind(town, school, author).first();
    if (ex && ex.status === 'removed') return json({ error: 'An admin removed this account from that school’s carpool.' }, 403);
    if (ex && ex.status !== 'left') return json({ error: 'You already asked to join that school’s carpool.' }, 409);
    if (!ex && await count(env, "SELECT COUNT(*) AS n FROM pool_members WHERE town = ? AND author = ? AND status != 'left'", town, author) >= MAX_SCHOOLS) return json({ error: `${MAX_SCHOOLS} schools at most.` }, 429);
    if (await count(env, "SELECT COUNT(*) AS n FROM pool_log WHERE ip = ? AND kind = 'join' AND at > ?", ip, dayAgo) >= 6) return json({ error: 'Too many requests from here today.' }, 429);
    const attested = JSON.stringify({ at: nowIso, ...Object.fromEntries(ATTEST.map(k => [k, true])) });
    let mid;
    if (ex) { await env.DB.prepare("UPDATE pool_members SET status = 'pending', sub_id = ?, first = ?, initial = ?, area = ?, attested = ?, created = ?, approved = NULL, approved_by = NULL, reports = 0 WHERE id = ?").bind(mail.sub_id, first, last[0].toUpperCase(), area, attested, nowIso, ex.id).run(); mid = ex.id; await env.DB.prepare('DELETE FROM pool_vouches WHERE member_id = ?').bind(mid).run(); }
    else mid = (await env.DB.prepare('INSERT INTO pool_members (town, school, author, sub_id, first, initial, area, attested, created, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id').bind(town, school, author, mail.sub_id, first, last[0].toUpperCase(), area, attested, nowIso, ip).first()).id;
    await env.DB.prepare("INSERT INTO pool_log (member_id, author, ip, kind, at) VALUES (?, ?, ?, 'join', ?)").bind(mid, author, ip, nowIso).run();
    return json({ ok: true, member: { id: mid, school, name: `${first} ${last[0].toUpperCase()}.`, status: 'pending', vouches: 0 } });
  }

  if (act === 'vouch') {
    const m = await memberById(id); if (!m || m.status !== 'pending') return json({ error: 'That family isn’t waiting for vouches.' }, 404);
    const v = await approvedAt(m.school); if (!v) return json({ error: `Only approved members at ${m.school} can vouch.` }, 403);
    if (m.author === author || m.sub_id === v.sub_id) return json({ error: 'You can’t vouch for yourself.' }, 400);
    if (await count(env, 'SELECT COUNT(*) AS n FROM pool_vouches WHERE by_id = ? AND at > ?', v.id, dayAgo) >= 10) return json({ error: 'That’s a lot of vouches for one day.' }, 429);
    await env.DB.prepare('INSERT OR IGNORE INTO pool_vouches (member_id, by_id, at) VALUES (?, ?, ?)').bind(id, v.id, nowIso).run();
    const n = await count(env, 'SELECT COUNT(*) AS n FROM pool_vouches WHERE member_id = ?', id);
    if (n >= VOUCHES) { await env.DB.prepare("UPDATE pool_members SET status = 'approved', approved = ?, approved_by = 'vouch' WHERE id = ? AND status = 'pending'").bind(nowIso, id).run(); await welcome(m, `${VOUCHES} member families at ${m.school} vouched for you.`); }
    return json({ ok: true, vouches: n, approved: n >= VOUCHES });
  }

  if (act === 'ride') {
    const school = clean(b.school, 120); const me = await approvedAt(school);
    if (!me) return json({ error: 'Only approved members can post rides.' }, 403);
    const kind = KINDS.includes(b.kind) ? b.kind : '', dir = DIRS.includes(b.dir) ? b.dir : '';
    const days = (Array.isArray(b.days) ? b.days : []).filter(d => DAYS.includes(d)); const uniq = DAYS.filter(d => days.includes(d));
    const time = clean(b.time, 30), area = clean(b.area, 40).replace(/\s+/g, ' '), note = clean(b.note, 240).replace(/\s+/g, ' ');
    const seats = kind === 'offer' ? Math.max(1, Math.min(6, parseInt(b.seats, 10) || 1)) : null;
    if (!kind || !dir || !uniq.length) return json({ error: 'Pick drop-off or pickup and at least one day.' }, 400);
    const bad = checkPublic(time + ' ' + area + ' ' + note); if (bad) return json({ error: bad }, 400);
    if (/\$\s?\d|\b(?:pay|paid|fee|cash|venmo|paypal|per (?:ride|week|day))\b/i.test(note)) return json({ error: 'No money changes hands in the carpool.' }, 400);
    if (await count(env, "SELECT COUNT(*) AS n FROM pool_rides WHERE member_id = ? AND status = 'open'", me.id) >= RIDES_OPEN) return json({ error: `You have ${RIDES_OPEN} open posts. Close one first.` }, 429);
    const rid = (await env.DB.prepare('INSERT INTO pool_rides (town, school, member_id, kind, dir, days, time, area, seats, note, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id').bind(town, school, me.id, kind, dir, uniq.join(','), time, area, seats, note, nowIso).first()).id;
    return json({ ok: true, ride: { id: rid, kind, dir, days: uniq, time, area, seats, note, by: nameOf(me), at: nowIso, mine: true } });
  }

  if (act === 'close') {
    const r = await env.DB.prepare("UPDATE pool_rides SET status = 'closed', closed = ? WHERE id = ? AND town = ? AND status = 'open' AND member_id IN (SELECT id FROM pool_members WHERE author = ?)").bind(nowIso, id, town, author).run();
    return json({ ok: !!(r && r.meta && r.meta.changes) });
  }

  if (act === 'message') {
    const r = await env.DB.prepare("SELECT r.*, p.sub_id AS to_sub, p.author AS to_author, p.status AS to_status FROM pool_rides r JOIN pool_members p ON p.id = r.member_id WHERE r.id = ? AND r.town = ? AND r.status = 'open'").bind(id, town).first();
    if (!r || r.to_status !== 'approved') return json({ error: 'That post is closed.' }, 404);
    const me = await approvedAt(r.school); if (!me) return json({ error: 'Only approved members can message.' }, 403);
    if (r.member_id === me.id || r.to_author === author) return json({ error: 'That is your own post.' }, 400);
    const text = clean(b.text, 900).replace(/\r/g, ''); const bad = checkMessage(text); if (bad) return json({ error: bad }, 400);
    if (await count(env, 'SELECT COUNT(*) AS n FROM pool_blocks WHERE member_id = ? AND author = ?', r.member_id, author)) return json({ error: 'This member isn’t taking messages from you.' }, 403);
    if (await count(env, "SELECT COUNT(*) AS n FROM pool_log WHERE ride_id = ? AND author = ? AND kind = 'message'", id, author)) return json({ error: 'You already messaged them about this post. Their reply comes to your email.' }, 429);
    if (await count(env, "SELECT COUNT(*) AS n FROM pool_log WHERE (author = ? OR ip = ?) AND kind = 'message' AND at > ?", author, ip, dayAgo) >= MSGS_A_DAY) return json({ error: 'That’s enough messages for today.' }, 429);
    const to = await emailOf(env, r.to_sub); if (!to) return json({ error: 'This member isn’t taking messages right now.' }, 410);
    if (!env.RESEND_API_KEY) return json({ error: 'Messages aren’t switched on yet.' }, 503);
    const token = randomToken(); const what = r.kind === 'offer' ? 'the ride you offered' : 'the ride you asked for';
    const sent = await relay(env, { to, replyTo: mail.email, subject: `${nameOf(me)} about your ${r.school} carpool post`, heading: `${nameOf(me)}, a ${r.school} carpool member, wrote about ${what}`, quote: text,
      lines: ['Reply to this email to answer. Your reply goes straight to them, and they will see your email address.', 'Each family decides who drives their child. Meet before the first ride, and agree on car seats, pickup spots and what happens if plans change. No money changes hands.'],
      links: [['Open the carpool', `${site}/${town}#carpool`], [`Stop ${nameOf(me)} from messaging you`, `${site}/api/carpool?block=${token}`]] });
    if (sent !== true) return json({ error: 'We couldn’t send that just now. Try again later.' }, 502);
    await env.DB.prepare("INSERT INTO pool_log (member_id, ride_id, author, ip, kind, token, at) VALUES (?, ?, ?, ?, 'message', ?, ?)").bind(me.id, id, author, ip, token, nowIso).run();
    return json({ ok: true });
  }

  if (act === 'report') {
    const m = await memberById(id); if (!m || !['approved', 'pending'].includes(m.status)) return json({ error: 'Not found.' }, 404);
    const me = await approvedAt(m.school); if (!me) return json({ error: 'Only members at that school can report.' }, 403);
    if (me.id === m.id) return json({ error: 'That’s you.' }, 400);
    const reason = REASONS.includes(b.reason) ? b.reason : 'Something else';
    await env.DB.prepare('INSERT OR IGNORE INTO pool_reports (member_id, by_id, reason, at) VALUES (?, ?, ?, ?)').bind(id, me.id, reason, nowIso).run();
    const n = await count(env, 'SELECT COUNT(*) AS n FROM pool_reports WHERE member_id = ?', id);
    await env.DB.prepare(`UPDATE pool_members SET reports = ?, status = CASE WHEN ? >= ${SUSPEND_AT} THEN 'suspended' ELSE status END WHERE id = ?`).bind(n, n, id).run();
    return json({ ok: true });
  }

  if (act === 'leave') {
    const school = clean(b.school, 120);
    const m = await env.DB.prepare("SELECT id FROM pool_members WHERE town = ? AND school = ? AND author = ? AND status IN ('pending','approved')").bind(town, school, author).first();
    if (!m) return json({ ok: false });
    await env.DB.prepare("UPDATE pool_members SET status = 'left' WHERE id = ?").bind(m.id).run();
    await env.DB.prepare("UPDATE pool_rides SET status = 'closed', closed = ? WHERE member_id = ? AND status = 'open'").bind(nowIso, m.id).run();
    return json({ ok: true });
  }
  return json({ error: 'Unknown action.' }, 400);
}
