// Validates every live town's data files before a refresh is pushed. Run: node scripts/check.mjs
// Exits non-zero on errors; prints warnings for stale data.
import fs from 'node:fs';
const root = new URL('../', import.meta.url);
const exists = f => fs.existsSync(new URL(f, root));
const read = f => JSON.parse(fs.readFileSync(new URL(f, root)));
const errs = [], warns = [];
// --strict (or REFRESH=1): freshness and cross-section consistency become errors. The daily refresh runs strict; CI on a
// code change runs plain, so stale data warns there instead of blocking a layout fix.
const STRICT = process.argv.includes('--strict') || !!process.env.REFRESH;
const stale = (msg) => (STRICT ? errs : warns).push(msg);
const today = new Date().toISOString().slice(0, 10);
const daysAgo = d => Math.round((Date.parse(today) - Date.parse(d)) / 864e5);

let T = null;
try { T = read('towns.json'); } catch (e) { errs.push('towns.json does not parse: ' + e.message); }
const live = ((T && T.towns) || []).filter(t => t.status === 'live');
if (T && !live.length) errs.push('towns.json has no live town');
if (T && !live.some(t => t.id === T.default)) errs.push('towns.json default is not a live town');

// A state record's own block (record.json "state"): who holds what, dates, the budget and officials. Every row needs its source.
function checkState(P, id) {
  const X = P.state; if (!X) { errs.push(`${id}: a State record needs a "state" block`); return; }
  const src = s => !!(s && /^https?:\/\//.test(s.url || '')); const day = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  if (!day(X.as_of)) errs.push(`${id}: state.as_of needs a date (YYYY-MM-DD)`);
  const rows = (X.control || {}).rows || []; if (!rows.length) errs.push(`${id}: state.control.rows is empty`);
  rows.forEach((r, i) => { if (!r.k || !r.v || !src(r.source)) errs.push(`${id}: state.control.rows[${i}] needs k, v and source.url`); if (String(r.v).length > 16) errs.push(`${id}: state.control.rows[${i}] value "${r.v}" is too long for a tile`); });
  (X.dates || []).forEach((d, i) => { if (!day(d.date) || !d.title || !src(d.source)) errs.push(`${id}: state.dates[${i}] needs date, title and source.url`); else if (d.date < today) warns.push(`${id}: state.dates "${d.title}" is past; update or remove it`); });
  const B = X.budget;
  if (!B) errs.push(`${id}: state.budget missing`);
  else { if (!B.totalLabel || !(B.total > 0) || !src(B.source)) errs.push(`${id}: state.budget needs total, totalLabel and source.url`);
    const M = B.sources_of_money || []; M.forEach((x, i) => { if (!x.label || !x.text || typeof x.amount !== 'number') errs.push(`${id}: state.budget.sources_of_money[${i}] needs label, text and amount`); });
    const sum = M.reduce((a, x) => a + (x.amount || 0), 0); if (M.length && B.total && Math.abs(sum - B.total) > B.total * 0.01) errs.push(`${id}: state.budget.sources_of_money adds to ${sum.toFixed(2)}, not the total ${B.total}`);
    (B.changes || []).forEach((c, i) => { if (!c.label || !c.text || !c.pct || typeof c.delta !== 'number') errs.push(`${id}: state.budget.changes[${i}] needs label, text, pct and delta`); else if ((c.delta < 0) !== /^-/.test(c.text)) errs.push(`${id}: state.budget.changes "${c.label}" sign of delta and text disagree`); }); }
  const G = (X.officials || {}).groups || []; if (!G.length) errs.push(`${id}: state.officials.groups is empty`);
  G.forEach(g => (g.people || []).forEach((p, i) => { if (!p.name || !p.office || !src(p.source)) errs.push(`${id}: state official ${p.name || g.title + '[' + i + ']'} needs name, office and source.url`); }));
  (P.issues || []).forEach(x => { if (!(x.sources || []).some(src)) errs.push(`${id}: issue ${x.id} needs a source with a url`);
    // bill requests from the Legislature's list: a request number, a title, a sponsor, and where the list was read
    const rq = x.requests || []; if (rq.length && !src(x.requestsSource)) errs.push(`${id}: issue ${x.id} has requests but no requestsSource.url`);
    const seen = new Set(); rq.forEach((r, k) => { if (!/^\d{4}-\d{4}$/.test(r.n || '') || !r.title || !r.sponsor || !/^(HB|SB|HR|SR|CACR|HCR|SCR|HJR|SJR)$/.test(r.type || '')) errs.push(`${id}: issue ${x.id} requests[${k}] needs n (YYYY-NNNN), type, title and sponsor`); if (seen.has(r.n)) errs.push(`${id}: issue ${x.id} lists request ${r.n} twice`); seen.add(r.n); }); });
  if (X.requests && (!(X.requests.count > 0) || !X.requests.text || !src(X.requests.source))) errs.push(`${id}: state.requests needs count, text and source.url`);
  if (X.council) { if (!X.council.next || !src(X.council.nextSource)) errs.push(`${id}: state.council needs next and nextSource.url`); (X.council.records || []).forEach((r, k) => { if (!r.label || !/^https:\/\//.test(r.url || '')) errs.push(`${id}: state.council.records[${k}] needs label and an https url`); }); }
  const K = B && B.categories; if (K) { if (!src(K.source) || !(K.total > 0) || !K.totalLabel || !K.year) errs.push(`${id}: state.budget.categories needs year, total, totalLabel and source.url`); const ks = (K.rows || []).reduce((a, r) => a + (r.amount || 0), 0); (K.rows || []).forEach((r, k) => { if (!r.label || !r.text || typeof r.amount !== 'number') errs.push(`${id}: state.budget.categories.rows[${k}] needs label, text and amount`); }); if (K.total && Math.abs(ks - K.total) > K.total * 0.001) errs.push(`${id}: state.budget.categories adds to ${ks}, not the total ${K.total}`); }
  (P.council_meetings || []).forEach(m => (m.decisions || []).forEach(d => { if (!d.title || !src(d.source)) errs.push(`${id}: decision "${d.title || '?'}" on ${m.date} needs title and source.url`); }));
}

// A region (towns.json "subtowns") has one record per town: check each one with the shared files.
const units = live.flatMap(t => t.files && t.files.records ? Object.entries(t.files.records).map(([k, r]) => ({ ...t, id: t.id + ':' + k, files: { ...t.files, record: r } })) : [t]);
for (const t of units) {
  const id = t.id, f = t.files || {};
  // A state page (kind "State") has no wards, tax rate, local desk or county-state-federal file; it carries a "state" block instead.
  const STATE = t.kind === 'State';
  // A header photo is optional, but one that is listed must say whose it is and under what license.
  if (t.photo) { const P = t.photo; if (!/^https:\/\/.+\{w\}px-/.test(P.src || '') && !/^https:\/\/[^{}]+\.(jpe?g|png|webp)$/i.test(P.src || '')) errs.push(`${id}: towns.json photo.src must be an https address with {w}px- in it (Wikimedia thumbnails), or a direct https image file`);
    if (!P.alt) errs.push(`${id}: towns.json photo needs alt text`);
    if (!/^\d{1,3}% \d{1,3}%$/.test(P.pos || '50% 50%')) errs.push(`${id}: towns.json photo.pos must look like "50% 40%"`);
    if (P.credit !== false && (!P.author || !P.license || !/^https:\/\//.test(P.page || ''))) errs.push(`${id}: towns.json photo needs author, license and page (or credit: false for a public domain photo)`); }
  for (const k of STATE ? ['record', 'local', 'feeds'] : ['record', 'local', 'beyond', 'feeds']) if (!f[k]) errs.push(`${id}: towns.json files.${k} missing`); else if (!exists(f[k])) errs.push(`${id}: towns.json points to missing ${f[k]}`);
  const load = k => { if (!f[k] || !exists(f[k])) return null; try { return read(f[k]); } catch (e) { errs.push(`${id}: ${f[k]} does not parse: ${e.message}`); return null; } };
  const P = load('record'), L = load('local'), B = load('beyond'), F = load('feeds');
  if (P) {
    for (const k of ['about', 'issues', 'council_meetings', 'board_meetings', 'officials', 'budget', 'town', 'roll_call_votes', 'topics']) if (!(k in P)) errs.push(`${id}: record missing ${k}`);
    const tw = P.town || {};
    for (const k of STATE ? ['name', 'body', 'bodyShort', 'sources'] : ['name', 'body', 'bodyShort', 'registeredByWard', 'sources']) if (tw[k] == null) errs.push(`${id}: record town.${k} missing`);
    if (!STATE) for (const k of ['registeredVoters', 'turnout2025']) if (!(k in tw)) errs.push(`${id}: record town.${k} missing`); else if (tw[k] == null) warns.push(`${id}: town.${k} not published (null)`);
    if (!(P.officials && (P.officials.council || []).length)) errs.push(`${id}: officials.council is empty`);
    const lasts = (P.officials && P.officials.council || []).map(c => c.last); if (new Set(lasts).size !== lasts.length) errs.push(`${id}: two officials share a "last" key; use "F. Last"`);
    (P.council_meetings || []).forEach((m, i) => { if (!m.date || !m.minutes_url) errs.push(`${id}: council_meetings[${i}] needs date and minutes_url`); if (!m.attendance) errs.push(`${id}: council_meetings[${i}] needs attendance`); });
    (P.board_meetings || []).forEach((m, i) => { if (!m.date || !m.record_url || !m.body) errs.push(`${id}: board_meetings[${i}] needs body, date and record_url`); });
    // what is at stake at a meeting (the hook on every Home layout): a figure needs {$} in its wording, and the wording needs the day
    const stakes = (s, where) => { if (!s) return; if (s.dollars != null && !(typeof s.dollars === 'number' && s.dollars > 0)) errs.push(`${id}: ${where}.stakes.dollars must be a positive number`);
      if (s.hook != null) { if (typeof s.hook !== 'string' || !/\{when\}|\{When\}/.test(s.hook)) errs.push(`${id}: ${where}.stakes.hook needs {when} or {When} for the day`); if (s.dollars && !s.hook.includes('{$}')) errs.push(`${id}: ${where}.stakes.hook needs {$} for the figure`); if (/[–—]/.test(s.hook)) errs.push(`${id}: ${where}.stakes.hook has a dash`); }
      if (s.verb != null && !['vote', 'discuss', 'present', 'hear'].includes(s.verb)) errs.push(`${id}: ${where}.stakes.verb must be vote, discuss, present or hear`);
      if (!s.dollars && !s.hook) errs.push(`${id}: ${where}.stakes needs dollars or a hook`); };
    (P.board_meetings || []).forEach((m, i) => stakes(m.stakes, `board_meetings[${i}]`));
    if (P.next_council_meeting) stakes(P.next_council_meeting.stakes, 'next_council_meeting');
    if (P.meetings_ahead != null) { if (!Array.isArray(P.meetings_ahead)) errs.push(`${id}: meetings_ahead must be a list`);
      else { P.meetings_ahead.forEach((m, i) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(m.date || '') || !m.body || !m.title || !/^https:\/\//.test(m.url || '')) errs.push(`${id}: meetings_ahead[${i}] needs date, body, title and an https url to the agenda`); stakes(m.stakes, `meetings_ahead[${i}]`); });
        const d = P.meetings_ahead.map(m => m.date); if (d.join() !== [...d].sort().join()) errs.push(`${id}: meetings_ahead must be soonest first`); } }
    (P.issues || []).forEach((x, i) => { for (const k of ['id', 'title', 'topic', 'status', 'summary', 'points', 'keywords', 'sources', 'related']) if (x[k] == null) errs.push(`${id}: issues[${i}] missing ${k}`); });
    for (const key of ['council_meetings', 'board_meetings']) { const d = (P[key] || []).map(m => m.date); if (d.join() !== [...d].sort().reverse().join()) errs.push(`${id}: ${key} must be newest first`); }
    const bg = P.budget || {}; if (!STATE && (!bg.taxRate || !(bg.taxRate.fy27Estimate || bg.taxRate.fy26))) errs.push(`${id}: budget.taxRate needs fy27Estimate or fy26`);
    if (STATE) checkState(P, id);
    if (P.about && daysAgo(P.about.as_of) > 10) warns.push(`${id}: record as_of is ${daysAgo(P.about.as_of)} days old`);
  }
  if (L && !STATE) {
    (L.notices || []).forEach((n, i) => { if (!n.date || !n.title || !n.source || !n.source.url) errs.push(`${id}: notices[${i}] needs date, title and source.url`); });
    (L.events || []).forEach((e, i) => { if (!e.date || !e.title || !e.url) errs.push(`${id}: events[${i}] needs date, title and url`); });
    // "about" is the one-line preview shown on event cards: one or two plain sentences, from the event's own page (or about_src)
    (L.events || []).forEach((e, i) => { if (e.about != null && (typeof e.about !== 'string' || e.about.trim().length < 12 || e.about.length > 220)) errs.push(`${id}: events[${i}].about must be one or two plain sentences, 12 to 220 characters`); if (e.about_src != null && !/^https?:\/\//.test(String(e.about_src))) errs.push(`${id}: events[${i}].about_src must be a full web address`); if (e.about_src && !e.about) errs.push(`${id}: events[${i}] has about_src but no about`); });
    { const up = (L.events || []).filter(e => e.date >= today); const withAbout = up.filter(e => e.about).length; if (up.length >= 5 && withAbout < up.length / 2) warns.push(`${id}: only ${withAbout} of ${up.length} upcoming events have a preview line (about)`); }
    const seen = new Set(); (L.events || []).forEach(e => { const k = e.date + '|' + e.title; if (seen.has(k)) errs.push(`${id}: duplicate event ${k}`); seen.add(k); });
    const upcoming = (L.events || []).filter(e => e.date >= today).length; if (upcoming < 5) warns.push(`${id}: only ${upcoming} upcoming events`);
    if (L.events_as_of && daysAgo(L.events_as_of) > 3) warns.push(`${id}: events are ${daysAgo(L.events_as_of)} days old`);
    for (const k of ['business', 'social', 'links', 'newsSources']) if (!L[k]) errs.push(`${id}: local missing ${k}`);
    if (L.paper) { if (!L.paper.name || !L.paper.url) errs.push(`${id}: paper needs name and url`); (L.paper.headlines || []).forEach((h, i) => { if (!h.title || !h.url || !/^\d{4}-\d{2}-\d{2}$/.test(h.date || '')) errs.push(`${id}: paper.headlines[${i}] needs title, url and date`); }); const hd = (L.paper.headlines || []).map(h => h.date); if (hd.join() !== [...hd].sort().reverse().join()) errs.push(`${id}: paper.headlines must be newest first`); if (L.paper.asOf && daysAgo(L.paper.asOf) > 2) warns.push(`${id}: paper headlines are ${daysAgo(L.paper.asOf)} days old`); } else warns.push(`${id}: no paper headlines`);
    const S = L.safety;
    if (S) {
      for (const d of ['police', 'fire']) if (S[d]) (S[d].recent || []).forEach((r, i) => { if (!r.date || !r.title || !r.source || !r.source.url) errs.push(`${id}: safety.${d}.recent[${i}] needs date, title and source.url`); });
      if (S.as_of && daysAgo(S.as_of) > 7) warns.push(`${id}: safety is ${daysAgo(S.as_of)} days old`);
    } else warns.push(`${id}: no safety section`);
  }
  if (B) { for (const k of ['people', 'levels', 'ward_reps']) if (!B[k]) errs.push(`${id}: beyond missing ${k}`);
    Object.values(B.ward_reps || {}).flat().forEach(k => { if (!B.people[k]) errs.push(`${id}: ward_reps names unknown person ${k}`); });
    (B.levels || []).forEach(l => (l.people || []).forEach(k => { if (!B.people[k]) errs.push(`${id}: level ${l.id} names unknown person ${k}`); })); }
  // Meet your representatives: who is in office, who is elected and waiting, who is leaving, and the record each profile links
  if (B) { const src = z => !!(z && /^https?:\/\//.test(z.url || '')); const CDx = (() => { try { return f.candidates ? JSON.parse(fs.readFileSync(new URL(f.candidates, root), 'utf8')) : null; } catch (e) { return null; } })();
    const cids = new Set((CDx ? CDx.races || [] : []).flatMap(r => (r.candidates || []).map(c => c.id)));
    (B.levels || []).forEach(l => (l.leaving || []).forEach(k => { if (!B.people[k]) errs.push(`${id}: level ${l.title} lists unknown person ${k} as leaving`); else if (!B.people[k].until && !B.people[k].leaving) errs.push(`${id}: beyond person ${k} is listed as leaving but has no until or leaving`); }));
    Object.entries(B.people || {}).forEach(([k, x]) => {
      if (x.cand && !cids.has(x.cand)) errs.push(`${id}: beyond person ${k} links candidate ${x.cand}, which is not in candidates.json`);
      if (x.elect && x.since) errs.push(`${id}: beyond person ${k} is marked elect but has a since year`);
      if ((x.elect || x.until || x.leaving || x.cand || x.profile) && !src(x.statusSrc)) errs.push(`${id}: beyond person ${k} needs statusSrc.url for the result it states`);
      if (x.filing && B.money && !B.money[x.filing]) errs.push(`${id}: beyond person ${k} has filing "${x.filing}" with no entry in money`);
      if (x.photo && (!/^https:\/\//.test(x.photo.src || '') || !x.photo.credit)) errs.push(`${id}: beyond person ${k} photo needs an https src and a credit`); });
    Object.entries(B.money || {}).forEach(([k, m]) => (k === 'netWorth' ? [m] : [m.disclosure, m.campaign].filter(Boolean)).forEach(r => { if (!r.text || !src(r.source)) errs.push(`${id}: beyond money.${k} needs text and source.url`); }));
    (B.notYet || []).forEach(y => { if (!y.label || !y.text) errs.push(`${id}: beyond notYet rows need label and text`); });
    // once the file has been checked after the election, nothing in it may still call the election upcoming
    const ed = CDx && CDx.election && CDx.election.date; if (ed && ed < today && /on the Nov\.? 3 ballot|Results are not in yet/.test(JSON.stringify(B))) (B.handover ? errs : warns).push(`${id}: beyond still describes the ${ed} election as upcoming; the winners have not been entered`); }
  if (F) (F.sources || []).forEach(s => { if (!['rss', 'atom', 'bluesky', 'links', 'x', 'reddit', 'bsky-search'].includes(s.type)) errs.push(`${id}: feeds bad type ${s.id}`); if (!['bluesky', 'x', 'reddit', 'bsky-search'].includes(s.type) && !s.url) errs.push(`${id}: feed ${s.id} needs url`); if (s.type === 'reddit' && !/^[A-Za-z0-9_]{2,30}$/.test(s.sub || '')) errs.push(`${id}: feed ${s.id} needs a subreddit name (sub)`); if (s.type === 'bsky-search' && !s.q) errs.push(`${id}: feed ${s.id} needs a search (q)`); if ((s.type === 'reddit' || s.type === 'bsky-search') && s.tag !== 'social') errs.push(`${id}: feed ${s.id} should be tagged social`); if (s.only) { try { new RegExp(s.only); } catch (e) { errs.push(`${id}: feed ${s.id} only is not a valid pattern`); } } if (s.type === 'links') { try { if (new RegExp(s.match).source.split('(').length < 4) errs.push(`${id}: feed ${s.id} match needs year, month and day groups`); } catch (e) { errs.push(`${id}: feed ${s.id} match is not a valid pattern`); } } });
  const opt = k => { const f = t.files && t.files[k]; if (!f) return null; try { return JSON.parse(fs.readFileSync(new URL(f, root), 'utf8')); } catch (e) { errs.push(`${id}: ${k} is not valid JSON`); return null; } };
  const PK = opt('parks'), BZ = opt('business'), CD = opt('candidates');
  // map points (scripts/geocode.mjs): "<street>|<city>": [lat, lon], inside the United States
  const GE = opt('geo'); if (t.files && t.files.geo && !GE) errs.push(`${id}: towns.json points to a geo file that does not parse`);
  if (GE) { if (!GE.points || typeof GE.points !== 'object') errs.push(`${id}: geo.json needs points`); else for (const [k, v] of Object.entries(GE.points)) { if (!/\|/.test(k) || !Array.isArray(v) || v.length !== 2 || !(v[0] > 18 && v[0] < 72 && v[1] > -180 && v[1] < -60)) { errs.push(`${id}: geo point ${k} is not a [lat, lon] in the United States`); break; } } }
  if (PK) { (PK.facilities || []).forEach((f, i) => { if (!f.id || !f.name || !f.source || !f.source.url) errs.push(`${id}: parks.facilities[${i}] needs id, name and source.url`); }); if ((PK.facilities || []).length < 5) warns.push(`${id}: only ${(PK.facilities || []).length} park facilities`); }
  if (BZ) { for (const k of ['organizations', 'cityOffices', 'howTo', 'notices', 'programs']) (BZ[k] || []).forEach((x, i) => { if (!x.source || !x.source.url) errs.push(`${id}: business.${k}[${i}] needs source.url`); }); if (!(BZ.keywords || []).length) warns.push(`${id}: business has no keywords, so no paper headlines will be picked up`); }
  if (CD) { if (!CD.election || !CD.election.date) errs.push(`${id}: candidates needs election.date`); (CD.races || []).forEach(r => { if (!r.id || !r.office || !r.level) errs.push(`${id}: race ${r.id || '?'} needs id, office and level`); (r.candidates || []).forEach(c => { if (!c.id || !c.name || !c.source || !c.source.url) errs.push(`${id}: candidate ${c.name || '?'} in ${r.id} needs id, name and source.url`); (c.positions || []).forEach((p, i) => { if (!p.topic || !p.stance || !p.source || !p.source.url) errs.push(`${id}: ${c.name} position[${i}] needs topic, stance and source.url`); }); }); });
    if (CD.election && CD.election.date < today) warns.push(`${id}: the ${CD.election.date} election is over; replace candidates with results (see UPDATE.md)`); }
  const QS = opt('questions');
  if (QS) { const ids = new Set(); (QS.questions || []).forEach((q, i) => { if (!q.id || !q.date || !q.text || !q.status) errs.push(`${id}: questions[${i}] needs id, date, text and status`); if (ids.has(q.id)) errs.push(`${id}: question id ${q.id} is used twice`); ids.add(q.id); if (!['draft', 'approved', 'retired'].includes(q.status)) errs.push(`${id}: question ${q.id} status must be draft, approved or retired`); if (q.issue && P && !(q.town && id.includes(':') && !id.endsWith(':' + q.town)) && !(P.issues || []).some(x => x.id === q.issue)) errs.push(`${id}: question ${q.id} links to unknown issue ${q.issue}`); if (q.text && q.text.length > 220) warns.push(`${id}: question ${q.id} is long; keep it to one sentence`); });
    if (!(QS.questions || []).some(q => q.status === 'approved' && q.date <= today)) warns.push(`${id}: no approved question for today`); }
  const SP = opt('sports'), MK = opt('market'), SC = opt('schools'), FA = opt('faith'), FT = opt('featured'), CS = opt('costs'), CN = opt('construction');
  // ---- schools: what the school pages, the decision lists and the budget pages lean on ----
  if (SC) { const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || ''), hasUrl = z => !!(z && /^https?:\/\//.test(z.url || '')); const ids = new Set(((P && P.issues) || []).map(i => String(i.id)));
    (SC.districts || []).forEach(d => {
      (d.issues || []).forEach(x => {
        if (x.issue && !t.subtowns && !ids.has(String(x.issue))) errs.push(`${id}: schools issue "${x.title}" points at issue "${x.issue}", which is not in the record`);
        if (x.open && x.issue) errs.push(`${id}: schools issue "${x.title}" is both open and linked to "${x.issue}"; use one (open makes its own page, issue points at one in the record)`);
        if (x.open && (!x.status || !x.summary || !hasUrl(x.source))) errs.push(`${id}: open schools issue "${x.title}" needs status, summary and source.url`);
        if (x.open && x.next && !t.paused) { const ds = (String(x.next).match(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}\b/g) || []); if (ds.length && !/20\d\d/.test(x.next) && x.date && daysAgo(x.date) > 200) warns.push(`${id}: open schools issue "${x.title}" has an old date (${x.date}); check that "next" is still ahead`); } });
      (d.upcoming || []).forEach((u, i) => { if (!isDay(u.date) || !u.title) errs.push(`${id}: ${d.name} upcoming[${i}] needs date and title`); });
      (d.schools || []).forEach(s => {
        (s.events || []).forEach((e, i) => { if (!isDay(e.date) || !e.title) errs.push(`${id}: ${s.name} events[${i}] needs date and title`); if (e.url && !/^https?:\/\//.test(e.url)) errs.push(`${id}: ${s.name} events[${i}] url must be a full link`); });
        if (s.events && s.events.length && !hasUrl(s.eventsSource)) errs.push(`${id}: ${s.name} has events but no eventsSource.url`);
        if (s.budget) { if (!(s.budget.items || []).length || !hasUrl(s.budget.source)) errs.push(`${id}: ${s.name} budget needs items and source.url`); (s.budget.items || []).forEach((it, i) => { if (!it.name || typeof it.amount !== 'number') errs.push(`${id}: ${s.name} budget.items[${i}] needs name and a number amount`); }); } }); }); }
  // ---- how to reach the body that decides (town.participate; a School Board's is board.participate) ----
  { const ok = z => !!(z && /^https:\/\//.test(z.url || '')); const SC = opt('schools');
    const one = (P, where) => { if (!P) return; if (!/^\d{4}-\d{2}-\d{2}$/.test(P.as_of || '')) errs.push(`${id}: ${where} needs as_of`);
      if (P.write && (!ok(P.write) || !P.write.label || !ok(P.write.source))) errs.push(`${id}: ${where}.write needs label, an https url and source.url`);
      if (P.speak && (!Array.isArray(P.speak.steps) || !P.speak.steps.length || !ok(P.speak.source))) errs.push(`${id}: ${where}.speak needs steps and source.url`);
      for (const k of ['watch', 'agendas', 'page']) if (P[k] && !ok(P[k])) errs.push(`${id}: ${where}.${k} needs an https url`);
      if (/—/.test(JSON.stringify(P))) errs.push(`${id}: ${where} has an em dash`); };
    one(P && P.town && P.town.participate, 'town.participate');
    ((SC && SC.districts) || []).forEach(d => one(d.board && d.board.participate, `schools "${d.name}" board.participate`)); }
  // ---- public tenders and government buildings ----
  { const TD = opt('tenders'), GV = opt('gov'); const isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || ''), hasUrl = z => !!(z && /^https?:\/\//.test(z.url || ''));
    if (TD) { if (!isDay(TD.as_of) || !hasUrl(TD.source)) errs.push(`${id}: tenders needs as_of and source.url`); const ids = new Set();
      const ST = ['open', 'soon', 'evaluation', 'awarded', 'no-responses', 'cancelled', 'closed'], KD = ['bid', 'rfp', 'rfq', 'auction', 'quote'];
      (TD.items || []).forEach((x, i) => { if (!x.id || !x.title || !ST.includes(x.status) || !KD.includes(x.kind)) errs.push(`${id}: tenders.items[${i}] needs id, title, a known status and a known kind`);
        if (ids.has(String(x.id))) errs.push(`${id}: tender id ${x.id} is used twice`); ids.add(String(x.id));
        if (x.due && !isDay(x.due)) errs.push(`${id}: tender "${x.title}" due must be YYYY-MM-DD`); if (x.released && !isDay(x.released)) errs.push(`${id}: tender "${x.title}" released must be YYYY-MM-DD`);
        if (x.url && !/^https?:\/\//.test(x.url)) errs.push(`${id}: tender "${x.title}" url must be a full link`);
        if (x.award && (!x.award.to || !hasUrl(x.award.source))) errs.push(`${id}: tender "${x.title}" award needs "to" and source.url`);
        if (!t.paused && /^(open|soon)$/.test(x.status) && x.due && x.due < today) warns.push(`${id}: tender "${x.title}" is marked ${x.status} but its deadline (${x.due}) has passed; update its status`); });
      if (!t.paused) { const n = daysAgo(TD.as_of); if (n > 7) stale(`${id}: tenders is ${n} days old (limit 7)`); } }
    if (GV) { (GV.buildings || []).forEach((b, i) => { if (!b.id || !b.name || !b.level || (!b.address && typeof b.lat !== 'number') || !hasUrl(b.source)) errs.push(`${id}: gov.buildings[${i}] needs id, name, level, an address (or lat and lon) and source.url`); });
      if (GV.land && (!/^https:\/\//.test(GV.land.service || '') || !hasUrl(GV.land))) errs.push(`${id}: gov.land needs a service address and a url`); } }
  // ---- a budget line opened up: its parts cannot add to more than the line, and each part and change needs a source ----
  const BG = P && P.budget;
  if (BG && !STATE) (BG.areas || []).forEach(a => { const d = (BG.departments || []).find(x => x.name === a.dept); const hasUrl = z => !!(z && /^https?:\/\//.test(z.url || ''));
    if (a.breakdown) { const its = a.breakdown.items || []; if (!its.length || !hasUrl(a.breakdown.source)) errs.push(`${id}: budget area ${a.dept} breakdown needs items and source.url`);
      its.forEach((it, i) => { if (!it.name || typeof it.amount !== 'number') errs.push(`${id}: budget area ${a.dept} breakdown.items[${i}] needs name and a number amount`); });
      const sum = its.reduce((n, it) => n + (it.amount || 0), 0); if (d && d.fy27 && sum > d.fy27 * 1.0005) errs.push(`${id}: budget area ${a.dept} breakdown adds to ${sum}, more than the line's ${d.fy27}`); }
    if (a.change) { const its = a.change.items || []; if (!its.length || !hasUrl(a.change.source)) errs.push(`${id}: budget area ${a.dept} change needs items and source.url`);
      const sum = its.reduce((n, it) => n + (it.amount || 0), 0); if (d && d.fy26 && d.fy27 && Math.abs(sum - (d.fy27 - d.fy26)) > 1) errs.push(`${id}: budget area ${a.dept} change adds to ${sum}, but the line moved by ${d.fy27 - d.fy26}`); } });
  // ---- consistency: every section of a live town refreshed together, and shapes the page relies on ----
  if (!t.paused) {
    const fresh = (what, d, max) => { if (!d) { stale(`${id}: ${what} has no as_of`); return; } const n = daysAgo(d); if (n > max) stale(`${id}: ${what} is ${n} days old (limit ${max})`); };
    if (P && P.about) fresh('record', P.about.as_of, STATE ? 8 : 3);
    if (L && !STATE) { fresh('local', L.as_of, 7); fresh('events', L.events_as_of, 1); if (L.paper) fresh('paper headlines', L.paper.asOf, 1); if (L.safety) fresh('safety', L.safety.as_of, 3); }
    const SF = opt('safety'); if (SF) fresh('safety file', SF.as_of, 3);
    if (BZ) fresh('business', BZ.as_of, 7); if (PK) fresh('parks', PK.as_of, 7); if (SC) fresh('schools', SC.as_of, 7); if (FA) fresh('faith', FA.as_of, 14);
    if (SP) fresh('sports', SP.as_of, 3); if (MK) { fresh('market', MK.as_of, 7); fresh('market sales', MK.sales_as_of, 3); }
    if (B) fresh('beyond', B.as_of, 30);
    if (CD && CD.election && CD.election.date >= today) fresh('candidates', CD.as_of, 7);
    if (FT) fresh('featured', FT.as_of, 3);
    if (CS) fresh('costs', CS.as_of, STATE ? 8 : 7); if (BZ && BZ.jobs) fresh('jobs', BZ.jobs.as_of, 7);
  }
  if (SP) {
    // a team whose source stopped updating is left honest: recordAsOf stays old, needs_review says why, and it is exempt from the same-date rule
    const dates = []; (SP.schools || []).forEach(sc => (sc.teams || []).forEach(tm => { if (tm.record && !tm.recordAsOf) errs.push(`${id}: ${sc.name} ${tm.sport} has a record but no recordAsOf`); if (tm.recordAsOf && !tm.needs_review) dates.push(tm.recordAsOf); }));
    if (dates.length && !t.paused) { const lo = dates.slice().sort()[0], hi = dates.slice().sort().pop(); if (daysAgo(lo) - daysAgo(hi) > 3) stale(`${id}: sports records span ${lo} to ${hi}; refresh every team together`); if (daysAgo(hi) > 7) stale(`${id}: newest sports record is ${daysAgo(hi)} days old`); }
    (SP.schools || []).forEach(sc => (sc.teams || []).forEach(tm => [...(tm.next || []), ...(tm.recent || [])].forEach(g => { if (!/^\d{4}-\d{2}-\d{2}$/.test(g.date || '')) errs.push(`${id}: ${sc.name} ${tm.sport} game without a date`); })));
  }
  if (MK) {
    (MK.sales || []).forEach((x, i) => { if (!x.title || !x.url || !x.source || !/^\d{4}-\d{2}-\d{2}$/.test(x.date || '')) errs.push(`${id}: market.sales[${i}] needs title, date, url and source`); if (x.date && daysAgo(x.date) > 14) warns.push(`${id}: market.sales[${i}] "${x.title}" was ${daysAgo(x.date)} days ago; drop it`); });
    (MK.surplus || []).forEach((x, i) => { if (!x.title || !x.url || !x.source) errs.push(`${id}: market.surplus[${i}] needs title, url and source`); });
    (MK.links || []).forEach((x, i) => { if (!x.name || !x.url || !x.kind) errs.push(`${id}: market.links[${i}] needs kind, name and url`); });
    if (MK.nearby !== undefined && typeof MK.nearby !== 'boolean') errs.push(`${id}: market.nearby must be true or false`);
    if (!MK.zip) errs.push(`${id}: market needs zip`);
  }
  if (BZ) {
    (BZ.forSale || []).forEach((x, i) => { if (!x.name || !x.source || !x.source.url) errs.push(`${id}: business.forSale[${i}] needs name and source.url`); if (x.date && daysAgo(x.date) > 90) warns.push(`${id}: business.forSale[${i}] "${x.name}" is ${daysAgo(x.date)} days old; drop or update it`); });
    (BZ.forSaleLinks || []).forEach((x, i) => { if (!x.name || !x.url) errs.push(`${id}: business.forSaleLinks[${i}] needs name and url`); });
    (BZ.stats || []).forEach((x, i) => { if (!x.value || !x.label || !x.source || !x.source.url) errs.push(`${id}: business.stats[${i}] needs value, label and source.url`); if (String(x.value).length > 16) errs.push(`${id}: business.stats[${i}] value "${x.value}" is too long for a tile; put the detail in note`); });
    (BZ.changedHands || []).forEach((x, i) => { if (!x.name || !x.date || !x.source || !x.source.url) errs.push(`${id}: business.changedHands[${i}] needs name, date and source.url`); });
    [...(BZ.openings || []), ...(BZ.closures || [])].forEach((x, i) => { if (x.date && !/^\d{4}-\d{2}(-\d{2})?$/.test(x.date)) errs.push(`${id}: business opening/closing "${x.name}" date must be YYYY-MM-DD or YYYY-MM`); });
  }
  if (CS) {
    (CS.tiles || []).forEach((x, i) => { if (!x.value || !x.label || !x.source || !x.source.url) errs.push(`${id}: costs.tiles[${i}] needs value, label and source.url`); if (String(x.value).length > 16) errs.push(`${id}: costs.tiles[${i}] value "${x.value}" is too long for a tile`); });
    (CS.groups || []).forEach(g => (g.rows || []).forEach((r, i) => { if (!r.label || !r.value || !r.source || !r.source.url) errs.push(`${id}: costs ${g.title || g.id} row ${i} needs label, value and source.url`); if (!/^\d{4}-\d{2}-\d{2}$/.test(r.as_of || '')) errs.push(`${id}: costs ${g.title || g.id} row "${r.label}" needs as_of (YYYY-MM-DD)`); }));
    (CS.coming || []).forEach((n, i) => { if (!n.title || !(n.date || n.when) || !n.source || !n.source.url) errs.push(`${id}: costs.coming[${i}] needs title, date or when, and source.url`); if (n.date && n.date < today) warns.push(`${id}: costs.coming "${n.title}" is past; update or remove it`); });
  }
  if (CN) {
    // New construction: permits by year (Census Bureau) and projects matched to the meeting record by address
    if (!/^\d{4}-\d{2}-\d{2}$/.test(CN.as_of || '')) errs.push(`${id}: construction needs as_of (YYYY-MM-DD)`);
    const pm = CN.permits || {}; if (!(pm.source && pm.source.url)) errs.push(`${id}: construction.permits needs source.url`);
    (pm.places || []).forEach(pl => { if (!pl.town || !(pl.years || []).length) errs.push(`${id}: construction.permits place ${pl.town || '?'} needs town and years`);
      (pl.years || []).forEach(y => { if (!(y.year > 1999) || ['one', 'two', 'three4', 'five'].some(k => typeof y[k] !== 'number' || y[k] < 0)) errs.push(`${id}: construction.permits ${pl.town} ${y.year || '?'} needs year and one, two, three4, five as counts`); }); });
    const cids = new Set(); const norm = x => String(x || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'ave').replace(/\broad\b/g, 'rd').replace(/\bcourt\b/g, 'ct').replace(/\blane\b/g, 'ln').replace(/\bboulevard\b/g, 'blvd').replace(/\bdrive\b/g, 'dr').replace(/\bsquare\b/g, 'sq').replace(/\s+/g, ' ').trim();
    const addrs = new Set(((P && P.board_meetings) || []).flatMap(m => (m.items || []).map(i => norm(i.address))));
    const unit = String(id).split(':')[1]; const gov = unit && t.subtowns ? (((t.subtowns || []).find(x => x.id === unit) || {}).of || unit) : null;
    (CN.projects || []).forEach((x, i) => { if (!x.id || !x.address || !x.what || !(x.match || []).length) errs.push(`${id}: construction.projects[${i}] needs id, address, what and match`); if (cids.has(x.id)) errs.push(`${id}: construction project id ${x.id} is used twice`); cids.add(x.id);
      if (x.homes != null && !(Number.isInteger(x.homes) && x.homes > 0)) errs.push(`${id}: construction project ${x.id} homes must be a whole number or null`);
      if ((!gov || x.town === gov) && (!t.subtowns || x.town) && !(x.match || []).some(a => addrs.has(norm(a)))) warns.push(`${id}: construction project ${x.id} matches no meeting in the record; check its match addresses`); });
  }
  if (BZ && BZ.jobs) {
    (BZ.jobs.employers || []).forEach((e, i) => { if (!e.name || !e.url || !e.source || !e.source.url) errs.push(`${id}: business.jobs.employers[${i}] needs name, url and source.url`); });
    (BZ.jobs.postings || []).forEach((p, i) => { if (!p.id || !p.title || !p.employer || !p.url || !p.source || !p.source.url) errs.push(`${id}: business.jobs.postings[${i}] needs id, title, employer, url and source.url`); if (p.seen && daysAgo(p.seen) > 21) warns.push(`${id}: job posting "${p.title}" was last seen ${daysAgo(p.seen)} days ago; confirm it is still open`); });
  }
  // a Town (or a region of towns) should not call itself a city in its own notes and labels
  if (t.kind === 'Town' || t.subtowns) { const ntxt = JSON.stringify([L && L.note, BZ && BZ.note, PK && PK.note, MK && MK.note, SP && SP.note, SC && SC.note, CS && CS.note, BZ && BZ.jobs && BZ.jobs.note]); if (/\bthe city\b|City Hall|city's/i.test(ntxt)) warns.push(`${id}: a data note says "city" for a town; say town`); }
  if (STATE) { const stxt = JSON.stringify([P && P.state, P && P.issues, CS && CS.note]); if (/\bthe city\b|City Hall|Town Hall|\bthe town\b/i.test(stxt)) warns.push(`${id}: state data says "the city" or "the town"; name the place or say the state`); }
  const txt = JSON.stringify([P, L, B, PK, BZ, CD, QS, SP, MK, SC, FA, FT, CS, CN]);
  if (txt.includes('—')) errs.push(`${id}: em dash found in data (house style: none)`);
}
warns.forEach(w => console.log('WARN ' + w));
errs.forEach(e => console.log('ERROR ' + e));
console.log(errs.length ? 'FAILED' : 'OK (' + live.map(t => t.id).join(', ') + ')');
process.exit(errs.length ? 1 : 0);
