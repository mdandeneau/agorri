// The weekly email: one short message every Sunday with what a town decides this week, what it decided last
// week, the decisions still open, and (when the reader gave them) what is new on their street and at their school.
// Shared by /api/digest (sign-up, the first issue on confirming) and /api/notify (the Sunday send).
// Every line comes from the town's own data files; a section with nothing in it is left out, and a week with nothing
// at all sends no email.
import { esc, etDate, fmtDate, ensureSchema, loadTownData, subIds } from './follow.js';

export const MAX_DIGESTS = 400;
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
export const short = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/[\s,;:.]+\S*$/, '') + '…' : s; };
const DONE = /^(adopted|passed|approved and done|defeated|failed|withdrawn|closed|completed)\b/i;

// "Islington Street" and "islington st." are the same street; a house number in front is dropped
const SUFFIX = { street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', lane: 'ln', court: 'ct', place: 'pl', boulevard: 'blvd', highway: 'hwy', terrace: 'ter', circle: 'cir', square: 'sq' };
export function normStreet(s) {
  return String(s || '').toLowerCase().replace(/[.,#]/g, ' ').replace(/\b(\d+[a-z]?)\b/g, ' ').split(/\s+/).filter(Boolean).map(w => SUFFIX[w] || w).join(' ').trim();
}
export const cleanStreet = s => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
export const cleanSchool = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 80);
export const schoolSlug = name => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
export function schoolsOf(data) { const out = [], seen = {}; (((data.schools || {}).districts) || []).forEach(d => (d.schools || []).forEach(s => { if (!s || !s.name) return; let g = schoolSlug(s.name); if (seen[g]) { seen[g]++; g = g + '-' + seen[g]; } else seen[g] = 1; out.push({ slug: g, name: s.name, short: s.short || '', s, d }); })); return out; }

// sections: [{ title, items: [{ t, d, href }] , note }]
export function digestSections(data, o) {
  const today = o.today, end = addDays(today, 7), back = addDays(today, -7);
  const RS = (data.records || []).filter(Boolean); const many = RS.length > 1; const L = data.local || {}; const out = [];
  // a region has one record per town: say whose meeting or decision it is
  const tag = (R, s) => many && R.town && R.town.name ? `${R.town.name}: ${s}` : s;
  const inWeek = d => isDay(d) && d >= today && d <= end;
  const when = (d, t) => fmtDate(d) + (t ? ', ' + String(t).replace(/\s+/g, ' ').trim() : '');

  // 1. this week's meetings
  const up = []; const bodyOf = R => (R.town && R.town.body) || 'City Council';
  RS.forEach(R => { const nc = R.next_council_meeting, body = bodyOf(R);
    if (nc && inWeek(nc.date)) up.push({ date: nc.date, t: tag(R, `${body}, ${fmtDate(nc.date)}`), d: (nc.items || []).slice(0, 3).map(x => short(x.item, 110)).join('; '), href: '#issues' });
    (R.meetings_ahead || []).forEach(m => { if (inWeek(m.date) && !(nc && m.date === nc.date && m.body === body)) up.push({ date: m.date, t: tag(R, `${m.body}, ${when(m.date, m.time)}`), d: short(m.title, 170), href: '#events' }); });
    (R.board_meetings || []).forEach((m, k) => { const t0 = tag(R, `${m.body}, ${fmtDate(m.date)}`); if (inWeek(m.date) && !up.some(u => u.date === m.date && u.t.startsWith(tag(R, m.body + ',')))) up.push({ date: m.date, t: t0, d: short(String(m.headline || '').replace(/^(Agenda|Legal notice) for [A-Z][a-z]{2} \d{1,2}:\s*/, '').replace(/^./, c => c.toUpperCase()), 170), href: many ? '#events' : '#bmeeting-' + k }); }); });
  (((data.schools || {}).districts) || []).forEach(d => (d.upcoming || []).forEach(u => { if (inWeek(u.date) && /board|committee|budget|hearing|session/i.test(u.title || '')) up.push({ date: u.date, t: `${short(u.title, 80)}, ${when(u.date, u.time)}`, d: u.venue || '', href: '#schools' }); }));
  up.sort((a, b) => a.date.localeCompare(b.date));
  if (up.length) out.push({ title: 'Being decided this week', items: up.slice(0, 6) });

  // 2. decided in the last week
  const dec = [];
  RS.forEach(R => (R.council_meetings || []).forEach((m, k) => { if (isDay(m.date) && m.date >= back && m.date < today) (m.decisions || []).slice(0, many ? 2 : 4).forEach(x => { if (x && x.title) dec.push({ t: short(x.title, 120), d: [tag(R, m.body || bodyOf(R)), fmtDate(m.date), x.outcome].filter(Boolean).join(' · '), href: many ? '#record' : '#meeting-' + k }); }); }));
  if (dec.length) out.push({ title: 'Decided last week', items: dec.slice(0, 5) });

  // 3. still open
  const open = []; RS.forEach(R => (R.issues || []).filter(i => i && i.title && !DONE.test(i.status || '') && i.next && !/^(no (date|timeline|further)|ongoing\b|none\b|tbd\b)/i.test(i.next)).slice(0, many ? 1 : 4)
    .forEach(i => open.push({ t: tag(R, i.title), d: short(i.next, 170), href: many ? '#issues' : '#issue-' + i.id })));
  open.splice(5);
  if (open.length) out.push({ title: 'Still open', items: open });

  // 4. the reader's street
  const st = normStreet(o.street);
  if (st) {
    const hit = a => { const n = normStreet(a); return !!n && (' ' + n + ' ').includes(' ' + st + ' '); };
    const S = [];
    RS.forEach(R => (R.board_meetings || []).forEach((m, k) => { if (isDay(m.date) && m.date >= addDays(today, -14) && m.date <= addDays(today, 21)) (m.items || []).forEach(x => { if (x && hit(x.address)) S.push({ date: m.date, t: `${x.address}: ${tag(R, m.body)}, ${fmtDate(m.date)}`, d: short(x.decision ? `${x.decision}. ${x.request || ''}` : x.request, 170), href: many ? '#around' : '#bmeeting-' + k }); }); }));
    (((data.construction || {}).projects) || []).forEach(p => { if (p && (hit(p.address) || (p.match || []).some(hit))) S.push({ date: '', t: `${p.address || p.name}: ${p.kind || 'project'}`, d: short(p.what, 170), href: '#project-' + p.id }); });
    (((L.housing || {}).sales) || []).forEach(x => { if (x && hit(x.addr) && isDay(x.date) && x.date >= addDays(today, -45)) S.push({ date: x.date, t: `${x.addr} sold for $${Number(x.price || 0).toLocaleString('en-US')}`, d: fmtDate(x.date), href: '#housing' }); });
    (L.notices || []).forEach(n => { if (n && (n.until || n.date || '') >= today && (hit(n.title) || hit(n.detail))) S.push({ date: n.date, t: short(n.title, 120), d: short(n.detail, 150), href: '#local' }); });
    const seen = new Set(); const uniq = S.filter(x => { const k = x.t; if (seen.has(k)) return false; seen.add(k); return true; });
    out.push(uniq.length ? { title: `On ${o.street}`, items: uniq.slice(0, 5) } : { title: `On ${o.street}`, items: [], note: `Nothing new on ${o.street} in the record this week.` });
  }

  // 5. schools: the reader's school when they chose one, otherwise only what the board has dated
  const D = ((data.schools || {}).districts) || [];
  if (D.length) {
    const pick = o.school ? schoolsOf(data).find(x => x.slug === o.school) : null; const two = addDays(today, 14); const items = [];
    if (pick) (pick.s.events || []).forEach(e => { if (isDay(e.date) && e.date >= today && e.date <= two) items.push({ date: e.date, t: `${short(e.title, 90)}, ${when(e.date, e.time)}`, d: pick.short || pick.name, href: '#school-' + pick.slug }); });
    (pick ? [pick.d] : D).forEach(d => {
      (d.issues || []).forEach(x => { if (x && x.open && x.title) items.push({ date: '', t: short(x.title, 110), d: short(x.next || x.status || '', 170), href: '#schools' }); });
      const nb = (d.upcoming || []).filter(u => isDay(u.date) && u.date > end && u.date <= addDays(today, 30) && /school board|school committee|board of education/i.test(u.title || '')).sort((a, b) => a.date.localeCompare(b.date))[0];
      if (nb) items.push({ date: nb.date, t: `Next: ${short(nb.title, 80)}, ${when(nb.date, nb.time)}`, d: nb.venue || '', href: '#schools' });
    });
    if (items.length) out.push({ title: pick ? (pick.short || pick.name) + ' and the School Board' : 'Schools', items: items.slice(0, 5) });
  }

  // 6. around town
  const ev = (L.events || []).filter(e => e && inWeek(e.date) && e.title).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3)
    .map(e => ({ t: short(e.title, 100), d: [when(e.date, e.time), e.venue].filter(Boolean).join(' · '), href: /^https?:/.test(e.url || '') ? e.url : '#local' }));
  const nt = (L.notices || []).filter(n => n && /road|street|parking|closure|water|sewer|trash|snow/i.test((n.kind || '') + ' ' + (n.title || '')) && isDay(n.date) && n.date <= end && (n.until || n.date) >= today).slice(0, 3)
    .map(n => ({ t: short(n.title, 110), d: short(n.detail, 150), href: '#local' }));
  if (nt.length) out.push({ title: 'Roads, parking and service notices', items: nt });
  if (ev.length) out.push({ title: 'Around town', items: ev });
  return out;
}

// o: { today, site, town, townName, street, school, manage, stop, first }
export function buildDigest(data, o) {
  const secs = digestSections(data, o); const count = secs.reduce((a, s) => a + s.items.length, 0);
  const link = h => /^https?:/.test(h) ? h : `${o.site}/${o.town}${h || ''}`;
  const lead = (secs.find(s => s.title === 'Being decided this week') || { items: [] }).items[0];
  const subject = short(`${o.townName} this week${lead ? ': ' + lead.t : ''}`, 110);
  const intro = o.first ? `You're in. This is the week so far; the next one arrives Sunday.` : `What ${o.townName} decides this week, what it decided last week, and what is still open.`;
  const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#050505;max-width:600px">
<p style="font-size:20px;font-weight:700;margin:0 0 4px">${esc(o.townName)} this week</p>
<p style="font-size:13px;color:#65676B;margin:0 0 6px">${esc(fmtDate(o.today))} · ${esc(intro)}</p>
${secs.map(s => `<p style="font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#65676B;border-top:1px solid #E4E6EB;padding-top:14px;margin:16px 0 6px">${esc(s.title)}</p>
${s.items.map(it => `<p style="margin:0 0 10px"><a href="${esc(link(it.href))}" style="font-weight:700;color:#050505;text-decoration:none">${esc(it.t)}</a>${it.d ? `<br><span style="color:#3B4452;font-size:14px">${esc(it.d)}</span>` : ''}</p>`).join('')}${s.note ? `<p style="margin:0 0 10px;color:#65676B;font-size:14px">${esc(s.note)}</p>` : ''}`).join('\n')}
<p style="margin:18px 0 0"><a href="${esc(o.site + '/' + o.town)}" style="background:#1B74E4;color:#fff;padding:9px 16px;border-radius:8px;text-decoration:none;font-weight:700;font-size:14px">Open ${esc(o.townName)} on Agorri</a></p>
<p style="font-size:12px;color:#65676B;border-top:1px solid #E4E6EB;padding-top:12px;margin-top:18px">You get this once a week because you asked for ${esc(o.townName)}'s weekly email on agorri.com. Every line links to its source on the site. <a href="${esc(o.manage)}" style="color:#65676B">Set your street or school</a> · <a href="${esc(o.stop)}" style="color:#65676B">Stop this email</a></p></div>`;
  const text = `${o.townName} this week (${fmtDate(o.today)})\n${intro}\n\n` + secs.map(s => `${s.title.toUpperCase()}\n` + s.items.map(it => `- ${it.t}${it.d ? '\n  ' + it.d : ''}\n  ${link(it.href)}`).join('\n') + (s.note ? `\n${s.note}` : '')).join('\n\n') + `\n\nSet your street or school: ${o.manage}\nStop this email: ${o.stop}`;
  return { subject, html, text, count, sections: secs.map(s => ({ title: s.title, n: s.items.length })) };
}

// The sign-up is offered only while the run that sends the email is known to be alive: a scheduled, authorized call to
// /api/notify arrived in the last three days (it leaves one 'run' row) and the mail key is set. Otherwise the site
// would be promising an email nothing is going to send.
export const RUN_FRESH_MS = 72 * 3600e3;
export async function markRun(DB, now = new Date()) {
  await DB.prepare("DELETE FROM mail_log WHERE kind = 'run'").run();
  await DB.prepare("INSERT INTO mail_log (sub_id, kind, at) VALUES (NULL, 'run', ?)").bind(now.toISOString()).run();
}
export async function digestReady(env, now = new Date()) {
  if (!env.DB || !env.RESEND_API_KEY) return false;
  const r = await env.DB.prepare("SELECT at FROM mail_log WHERE kind = 'run' ORDER BY at DESC LIMIT 1").first();
  return !!(r && r.at && now.getTime() - new Date(r.at).getTime() < RUN_FRESH_MS);
}

export const digestLinks = (site, token, town) => ({ manage: `${site}/api/digest?m=${token}&town=${encodeURIComponent(town)}`, stop: `${site}/api/digest?u=${token}&town=${encodeURIComponent(town)}` });

// One row's email, ready to send. towns: the parsed towns.json. Returns null when the town is not live or has no data.
export async function digestFor(load, towns, row, site, today, first, cache) {
  const T = ((towns && towns.towns) || []).find(t => t.id === row.town); if (!T || (T.status && T.status !== 'live') || T.paused || T.kind === 'State') return null;
  const subs = subIds(T);
  const data = cache && cache[row.town] ? await cache[row.town] : await (cache ? (cache[row.town] = loadTownData(load, row.town, subs)) : loadTownData(load, row.town, subs));
  if (!data || !(data.records || []).length) return null;
  const L = digestLinks(site, row.token, row.town);
  return buildDigest(data, { today, site, town: row.town, townName: T.name || row.town, street: row.street || '', school: row.school || '', manage: L.manage, stop: L.stop, first: !!first });
}

// The weekly send: everyone confirmed who has not had this week's email. opts: { load, site, now, dry, send(to, msg, headers) }
export async function runDigest(env, opts) {
  const DB = env.DB, now = opts.now || new Date(), site = opts.site.replace(/\/$/, ''); await ensureSchema(DB);
  const today = etDate(now); const week = digestWeek(now) || today; const towns = (await opts.load('/towns.json')) || { towns: [] };
  const rows = (await DB.prepare(`SELECT g.id, g.town, g.street, g.school, g.last_sent, s.email, s.token FROM mail_digest g JOIN mail_subscribers s ON s.id = g.sub_id
    WHERE g.confirmed = 1 AND s.status != 'stopped' AND (g.last_sent IS NULL OR g.last_sent < ?) ORDER BY g.id LIMIT ?`).bind(week, MAX_DIGESTS + 1).all()).results || [];
  const report = { subscribers: rows.length, sent: 0, empty: 0, skipped: 0, errors: [] }; const cache = {}; const preview = [];
  for (const row of rows.slice(0, MAX_DIGESTS)) {
    let msg = null; try { msg = await digestFor(opts.load, towns, row, site, today, false, cache); } catch (e) { report.errors.push('build: ' + String(e && e.message || e).slice(0, 160)); continue; }
    if (!msg) { report.skipped++; continue; }
    if (!msg.count) { report.empty++; continue; }
    if (opts.dry) { preview.push({ to: row.email.replace(/^(.).*@/, '$1***@'), town: row.town, subject: msg.subject, sections: msg.sections }); report.sent++; continue; }
    const L = digestLinks(site, row.token, row.town);
    const r = await opts.send(row.email, msg, { 'List-Unsubscribe': `<${L.stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    if (r === true) { report.sent++; await DB.prepare('UPDATE mail_digest SET last_sent = ? WHERE id = ?').bind(today, row.id).run(); await DB.prepare("INSERT INTO mail_log (sub_id, kind, at) VALUES (NULL, 'digest', ?)").bind(now.toISOString()).run(); }
    else report.errors.push(String((r && r.error) || 'send failed').slice(0, 200));
  }
  if (rows.length > MAX_DIGESTS) report.more = true;
  if (opts.dry) report.preview = preview;
  return report;
}
// The week a run belongs to, as its Sunday's date in New Hampshire, or null when this run sends nothing.
// GitHub starts scheduled runs late, sometimes by hours, so the window is all of Sunday, and Monday before noon
// catches a Sunday with no run at all. last_sent keeps it to one email a week.
export function digestWeek(now) {
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' }).format(now);
  const hr = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now));
  if (wd === 'Sun') return etDate(now);
  if (wd === 'Mon' && hr < 12) return etDate(now, -1);
  return null;
}
export const isDigestRun = now => !!digestWeek(now);
