// Renders every page of every live town in a headless browser and fails on anything a resident would see as broken:
// a JavaScript error, leaked code or placeholders in the text (undefined, NaN, [object Object], ${...}), a link to a
// page that does not exist, a page that came out nearly empty, or a page that says "the city" for a town.
// Also compares Home's numbers to the tab pages (events count, upcoming sales). A state page (kind "State") gets its own pass:
// its pages, its links, and the zoom button out from each town in the state and back in. Run: node scripts/scan.mjs [--quiet]
// Needs Playwright with Chromium (npm i -D playwright && npx playwright install chromium). CI runs it on every push.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(require('node:child_process').execSync('npm root -g').toString().trim() + '/playwright')); }
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PORT = 8800 + Math.floor(Math.random() * 100);
const QUIET = process.argv.includes('--quiet');
const ROUTES = ['home', 'local', 'business', 'market', 'parks', 'schools', 'sports', 'issues', 'talk', 'ideas', 'safety', 'election', 'housing', 'costs', 'embed', 'budget', 'officials', 'beyond', 'record', 'around', 'town', 'events', 'faith', 'lookup', 'unsure', 'social', 'staff', 'mod', 'explore', 'construction', 'jobs', 'borrow', 'carpool', 'map', 'notifications', 'tenders'];
const HANDLED = /^(issue-.+|official-.+|meeting-.+|decision-.+|bmeeting-.+|budget-.+|person-.+|talk-.+|candidate-.+|issues|ideas|around|lookup|budget|officials|record|beyond|town|safety|safety-log|safety-latest|local|events|social|business|market|parks|schools|sports|faith|unsure|housing|costs|embed|election|vote|candidates|where|neighbors|talk|mod|friends|staff|explore|construction|jobs|borrow|carpool|map|carpool-vouch-\d+|school-.+|sale-.+|project-.+|park-.+|tender-.+|tenders|notifications|records|about|home|home-classic|home-v39|home-v40)$/;

const srv = http.createServer((req, res) => {
  let u = req.url.split('?')[0];
  if (u.startsWith('/api/')) { res.setHeader('content-type', 'application/json'); return res.end('{"items":[]}'); }
  if (u === '/' || !u.includes('.')) u = '/index.html';
  const f = path.join(ROOT, u);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('content-type', u.endsWith('.json') ? 'application/json' : u.endsWith('.html') ? 'text/html' : 'application/octet-stream');
  res.end(fs.readFileSync(f));
});

const places = JSON.parse(fs.readFileSync(path.join(ROOT, 'towns.json'), 'utf8')).towns.filter(t => t.status === 'live');
const towns = places.filter(t => t.kind !== 'State'), states = places.filter(t => t.kind === 'State');
const ST_ROUTES = ['home', 'issues', 'budget', 'officials', 'costs', 'ideas'];
const ST_HANDLED = /^(issue-.+|meeting-.+|decision-.+|talk-.+|issues|budget|officials|costs|ideas|home)$/;
const problems = [], notes = [];
await new Promise(r => srv.listen(PORT, r));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));
await page.goto(`http://localhost:${PORT}/#home`);
await page.waitForTimeout(1200);
if (pageErrors.length) problems.push('load: ' + pageErrors.join(' | '));

for (const t of towns) {
  const units = t.subtowns ? [null, ...t.subtowns.map(x => x.id).slice(0, 2)] : [null];
  for (const sub of units) {
    pageErrors.length = 0;
    await page.evaluate(async ({ id, sub }) => { await switchTown(id, true); if (sub !== null && typeof switchSub === 'function') await switchSub(sub); }, { id: t.id, sub });
    await page.waitForTimeout(900);
    const label = t.id + (sub ? ':' + sub : '');
    const isTown = t.kind === 'Town' || !!t.subtowns;
    const blinks = new Set(); const deep = new Set();
    for (const r of ROUTES) {
      pageErrors.length = 0;
      await page.evaluate(h => { location.hash = '#' + h; route(); }, r);
      await page.waitForTimeout(120);
      const info = await page.evaluate(({ isTown }) => {
        const app = document.getElementById('app'); const txt = app.innerText; const tips = [...app.querySelectorAll('[data-tip]')].map(e => e.getAttribute('data-tip')).join(' ');
        const all = txt + ' ' + tips; const bad = [];
        for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null']) if (all.includes(w)) bad.push(w);
        if (/—/.test(all)) bad.push('em dash');
        // promises the site does not keep (Dec 17): a vote is a private note, and nothing is "subscribed" without an address on file
        if (/goes to the Council as written comment|No resident input yet|No verified residents have weighed in|Your first digest arrives/i.test(all)) bad.push('a promise the site does not keep');
        if (isTown) { const m = all.match(/[^.\n]*\b(the city|City Hall|city's)\b[^.\n]*/i); if (m) bad.push('says city for a town: "' + m[0].trim().slice(0, 80) + '"'); }
        const links = [...new Set([...app.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href').slice(1)).filter(Boolean))];
        // one frame: the page column lines up with the top bar on every page, and nothing runs off the side
        const cs = getComputedStyle(app), ar = app.getBoundingClientRect(), tb = document.querySelector('.tb-row'); let frame = 0;
        if (tb) { const ts = getComputedStyle(tb), tr = tb.getBoundingClientRect(); frame = Math.max(Math.abs((ar.left + parseFloat(cs.paddingLeft)) - (tr.left + parseFloat(ts.paddingLeft))), Math.abs((ar.right - parseFloat(cs.paddingRight)) - (tr.right - parseFloat(ts.paddingRight)))); }
        return { bad, links, len: txt.length, h1: (app.querySelector('h1') || {}).innerText || '', frame: Math.round(frame), wide: document.documentElement.scrollWidth - innerWidth };
      }, { isTown });
      info.links.filter(h => h.startsWith('budget-')).forEach(h => blinks.add(h));
      info.links.filter(h => /^(school|sale|project|park)-/.test(h) || /^issue-sb-/.test(h)).forEach(h => deep.add(h));
      const dead = info.links.filter(h => !HANDLED.test(h));
      if (pageErrors.length) problems.push(`${label}/${r}: JS error: ${pageErrors.join(' | ')}`);
      if (info.bad.length) problems.push(`${label}/${r}: ${info.bad.join(', ')}`);
      if (dead.length) problems.push(`${label}/${r}: links to pages that do not exist: ${dead.join(', ')}`);
      if (info.frame > 2) problems.push(`${label}/${r}: the page column is ${info.frame}px out of line with the top bar`);
      if (info.wide > 0) problems.push(`${label}/${r}: the page is ${info.wide}px wider than the screen`);
      if (info.len < 300 && !['mod', 'staff', 'unsure', 'social', 'ideas', 'tenders', 'borrow'].includes(r)) problems.push(`${label}/${r}: page is nearly empty (${info.len} chars)`);
    }
    // pages one level down: a school, a home sale, a School Board decision, and a map link to one park or project
    { const pick = pre => [...deep].filter(h => h.startsWith(pre)).slice(0, pre === 'issue-sb-' ? 6 : 3);
      for (const r of [...pick('school-'), ...pick('sale-'), ...pick('issue-sb-'), ...pick('project-').slice(0, 1), ...pick('park-').slice(0, 1)]) {
        pageErrors.length = 0;
        await page.evaluate(h => { location.hash = '#' + h; route(); }, r); await page.waitForTimeout(120);
        const info = await page.evaluate(() => { const app = document.getElementById('app'); const all = app.innerText + ' ' + [...app.querySelectorAll('[data-tip]')].map(e => e.getAttribute('data-tip')).join(' '); const bad = [];
          for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null']) if (all.includes(w)) bad.push(w); if (/—/.test(all)) bad.push('em dash');
          return { bad, h1: (app.querySelector('h1') || {}).innerText || '', hero: !!app.querySelector('.sx-hero, .nband, .is-facts'), links: [...new Set([...app.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href').slice(1)).filter(Boolean))], wide: document.documentElement.scrollWidth - innerWidth }; });
        if (pageErrors.length) problems.push(`${label}/${r}: JS error: ${pageErrors.join(' | ')}`);
        if (info.bad.length) problems.push(`${label}/${r}: ${info.bad.join(', ')}`);
        if (/^(school|sale)-/.test(r) && !info.hero) problems.push(`${label}/${r}: fell back to its section instead of opening its own page`);
        const dead = info.links.filter(h => !HANDLED.test(h)); if (dead.length) problems.push(`${label}/${r}: links to pages that do not exist: ${dead.join(', ')}`);
        if (info.wide > 0) problems.push(`${label}/${r}: the page is ${info.wide}px wider than the screen`);
      } }
    // Home layout 1 (the earlier Home; Layout 2 is the default since Dec 17, 2026) still renders clean
    { pageErrors.length = 0;
      const l1 = await page.evaluate(() => { const keep = S.layout; S.layout = '1'; location.hash = '#home'; route(); const app = document.getElementById('app'); const txt = app.innerText; const bad = [];
        for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null']) if (txt.includes(w)) bad.push(w); if (/—/.test(txt)) bad.push('em dash');
        const out = { bad, len: txt.length, lay2: document.body.classList.contains('lay2'), wide: document.documentElement.scrollWidth - innerWidth }; S.layout = keep; route(); return out; });
      if (pageErrors.length) problems.push(`${label}/home layout 1: JS error: ${pageErrors.join(' | ')}`);
      if (l1.bad.length) problems.push(`${label}/home layout 1: ${l1.bad.join(', ')}`);
      if (l1.len < 300) problems.push(`${label}/home layout 1: page is nearly empty (${l1.len} chars)`);
      if (l1.lay2) problems.push(`${label}/home layout 1: still wearing Layout 2's frame`);
      if (l1.wide > 0) problems.push(`${label}/home layout 1: the page is ${l1.wide}px wider than the screen`);
    }
    // Home layout 2 (section blocks) renders clean too
    { pageErrors.length = 0;
      const li = await page.evaluate(({ isTown }) => { const keep = S.layout; S.layout = '2'; location.hash = '#home'; route(); const app = document.getElementById('app'); const txt = app.innerText; const bad = [];
        for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null']) if (txt.includes(w)) bad.push(w);
        if (/—/.test(txt)) bad.push('em dash');
        if (isTown) { const m = txt.match(/[^.\n]*\b(the city|City Hall|city's)\b[^.\n]*/i); if (m) bad.push('says city for a town: "' + m[0].trim().slice(0, 80) + '"'); }
        const n = app.querySelectorAll('.hx').length; S.layout = keep; route(); return { bad, n }; }, { isTown });
      if (pageErrors.length) problems.push(`${label}/home layout 2: JS error: ${pageErrors.join(' | ')}`);
      if (li.n < 6) problems.push(`${label}/home layout 2: only ${li.n} section blocks`);
      if (li.bad.length) problems.push(`${label}/home layout 2: ${li.bad.join(', ')}`);
    }
    // Home layout 3 (one section per row)
    { pageErrors.length = 0;
      const l3 = await page.evaluate(({ isTown }) => { const keep = S.layout; S.layout = '3'; location.hash = '#home'; route(); const app = document.getElementById('app'); const txt = app.innerText; const bad = [];
        for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null']) if (txt.includes(w)) bad.push(w);
        if (/—/.test(txt)) bad.push('em dash');
        if (isTown) { const m = txt.match(/[^.\n]*\b(the city|City Hall|city's)\b[^.\n]*/i); if (m) bad.push('says city for a town: "' + m[0].trim().slice(0, 80) + '"'); }
        const n = app.querySelectorAll('.hr').length; S.layout = keep; route(); return { bad, n }; }, { isTown });
      if (pageErrors.length) problems.push(`${label}/home layout 3: JS error: ${pageErrors.join(' | ')}`);
      if (l3.n < 6) problems.push(`${label}/home layout 3: only ${l3.n} sections`);
      if (l3.bad.length) problems.push(`${label}/home layout 3: ${l3.bad.join(', ')}`);
    }
    // Home layouts by key: 4 (at a glance), 5 (two weeks), 6 (take action), 7 (records first), 8, 9, 12, 13 (broadsheet), 14 (decisions board) and 15 (your page).
    // The numbers in this file are layout KEYS (what S.layout holds), not the numbers the picker shows; index.html lists which key shows as which number.
    // Layouts 8 and 9 show one section fewer while email is off (the email panel is only offered when it can be sent)
    for (const [lid, sel, min, what] of [['4', '.gl-t', 6, 'tiles'], ['5', '.wk-day', 1, 'days'], ['6', '.ac-s', 4, 'action steps'], ['7', '.r7-sec', 4, 'sections'], ['8', '.l8-sec', 2, 'sections'], ['9', '.d9-sec', 2, 'sections'], ['12', '.f12-sec', 3, 'sections'], ['13', '.b13-lead,.b13-rail,.b13-sq', 3, 'sections'], ['14', '#decboard .dl-r,.hx', 7, 'decision rows and section blocks'], ['15', '.fy-bar,.dl-r,.hx', 8, 'the Your page bar, rows and section blocks']]) {
      pageErrors.length = 0;
      const lx = await page.evaluate(({ isTown, lid, sel }) => { const keep = S.layout; S.layout = lid; location.hash = '#home'; route(); const app = document.getElementById('app'); const txt = app.innerText; const bad = [];
        for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null', 'Infinity']) if (txt.includes(w)) bad.push(w);
        if (/—/.test(txt)) bad.push('em dash');
        if (isTown) { const m = txt.match(/[^.\n]*\b(the city|City Hall|city's)\b[^.\n]*/i); if (m) bad.push('says city for a town: "' + m[0].trim().slice(0, 80) + '"'); }
        const n = app.querySelectorAll(sel).length; S.layout = keep; route(); return { bad, n }; }, { isTown, lid, sel });
      if (pageErrors.length) problems.push(`${label}/home layout ${lid}: JS error: ${pageErrors.join(' | ')}`);
      if (lx.n < min) problems.push(`${label}/home layout ${lid}: only ${lx.n} ${what}`);
      if (lx.bad.length) problems.push(`${label}/home layout ${lid}: ${lx.bad.join(', ')}`);
    }
    // Your page (key 15): the questionnaire is a popup. Open it on a clean slate, step through the four questions, close it.
    const fq = await page.evaluate(() => { const keep = S.layout, kf = S.fy; const bad = []; try { S.layout = '15'; S.fy = {}; location.hash = '#home'; route(); fyOpen();
      for (let i = 0; i < 4; i++) { const sh = document.getElementById('sheet'); const tx = sh.innerText; for (const w of ['undefined', 'NaN', '[object Object]', '${']) if (tx.includes(w)) bad.push('question ' + (i + 1) + ': ' + w); if (!sh.querySelector('#fyq h2')) bad.push('question ' + (i + 1) + ' is missing'); const nx = sh.querySelector('[data-fystep="1"]'); if (nx) nx.click(); }
      if (document.getElementById('scrim').hidden) bad.push('the popup closed early'); closeSheet(); if (!document.getElementById('scrim').hidden) bad.push('the popup did not close'); if (!(S.fy && S.fy.skip)) bad.push('closing it was not remembered');
      } catch (e) { bad.push(String(e).slice(0, 90)); } S.fy = kf; S.layout = keep; save(); route(); return bad; });
    if (fq.length) problems.push(`${label}/home layout 15 questionnaire: ${fq.join(', ')}`);
    // Layouts 8 and 9: four places in the tab bar and sidebar, topics in the sidebar, chip rows on topic pages; those pages render clean
    for (const [lay, r] of [...['home', 'explore', 'construction', 'issues', 'record', 'local', 'housing', 'budget', 'officials', 'talk'].map(r => ['8', r]), ['9', 'home'], ['9', 'talk']]) {
      pageErrors.length = 0;
      const l8 = await page.evaluate(({ isTown, r, lay }) => { const keep = S.layout; S.layout = lay; location.hash = '#' + r; route(); const app = document.getElementById('app'); const txt = app.innerText; const bad = [];
        for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null', 'Infinity']) if (txt.includes(w)) bad.push(w);
        if (/—/.test(txt)) bad.push('em dash');
        if (isTown) { const m = txt.match(/[^.\n]*\b(the city|City Hall|city's)\b[^.\n]*/i); if (m) bad.push('says city for a town: "' + m[0].trim().slice(0, 80) + '"'); }
        const links = [...new Set([...document.querySelectorAll('#app a[href^="#"], #nav a[href^="#"], #tabbar a[href^="#"]')].map(a => a.getAttribute('href').slice(1)).filter(Boolean))];
        const tabs = [...document.querySelectorAll('#tabbar a')].map(a => a.textContent.trim()); const on = [...document.querySelectorAll('#tabbar a.on')].length;
        const topics = document.querySelectorAll('#nav .navrec a').length; const wide = document.documentElement.scrollWidth - innerWidth;
        S.layout = keep; route(); return { bad, links, tabs, on, topics, wide, len: txt.length, l8: document.body.classList.contains('l8') }; }, { isTown, r, lay });
      if (pageErrors.length) problems.push(`${label}/layout ${lay} ${r}: JS error: ${pageErrors.join(' | ')}`);
      if (l8.bad.length) problems.push(`${label}/layout ${lay} ${r}: ${l8.bad.join(', ')}`);
      const dead = l8.links.filter(h => !HANDLED.test(h)); if (dead.length) problems.push(`${label}/layout ${lay} ${r}: links to pages that do not exist: ${dead.join(', ')}`);
      if (l8.tabs.join('|') !== 'Today|Decisions|Talk|Explore') problems.push(`${label}/layout ${lay} ${r}: tab bar is ${l8.tabs.join(', ')}`);
      if (l8.on !== 1) problems.push(`${label}/layout ${lay} ${r}: ${l8.on} tabs lit`);
      // Layout 8 lists the seven topics in the sidebar; Layout 9 keeps the sidebar to the four places and leaves topics to Explore
      if (l8.topics !== (lay === '9' ? 0 : 7)) problems.push(`${label}/layout ${lay} ${r}: sidebar has ${l8.topics} topics`);
      if (l8.wide > 0) problems.push(`${label}/layout ${lay} ${r}: the page is ${l8.wide}px wider than the screen`);
      if (l8.len < 300) problems.push(`${label}/layout ${lay} ${r}: page is nearly empty (${l8.len} chars)`);
      if (l8.l8) problems.push(`${label}/layout ${lay} ${r}: switching back left the Layout 8 menus on`);
    }
    // Layout 9 Home stays one quiet column: one box to say something, the question of the day, at most five cards before "Show more", four parts to a card
    { const f9 = await page.evaluate(() => { const out = []; const keep = S.layout, km = D9_MORE; S.layout = '9'; D9_MORE = false; location.hash = '#home'; route(); const app = document.getElementById('app');
        if (app.querySelectorAll('.d9-compose form.tkc').length !== 1) out.push('the box to say something is missing or doubled');
        if (app.querySelectorAll('form.tkc').length !== 1) out.push(`${app.querySelectorAll('form.tkc').length} comment forms on Home; the feed should have one`);
        const cards = [...app.querySelectorAll('.d9-card:not(.d9-h)')]; if (cards.length > 5) out.push(`${cards.length} cards showing before "Show more"`);
        cards.filter(c => !c.classList.contains('d9-post')).forEach((c, i) => { if (c.children.length > 4) out.push(`card ${i + 1} has ${c.children.length} parts`); if (c.querySelectorAll('.d9-say').length !== 1 || c.querySelectorAll('.intb').length !== 1) out.push(`card ${i + 1} does not have exactly one comment row and one star`); if (!c.querySelector('.d9-t').innerText.trim()) out.push(`card ${i + 1} has no headline`); });
        if (app.querySelector('.d9-st, .d9-first, .d9-talk, .d9-d, .d9-chips, .d9-aside, .l8-doors, .l8-mail')) out.push('a block the quiet feed dropped is back (starters, empty-comment line, detail line, chips, the side column, the doors grid or the dark email card)');
        const col = app.querySelector('.d9-one'); if (!col) out.push('Home is not a single column'); else if (col.getBoundingClientRect().width > 601) out.push(`the column is ${Math.round(col.getBoundingClientRect().width)}px wide`);
        const say = document.querySelector('#app .d9-card:not(.d9-post) .d9-say'); if (say) { say.click(); const sh = document.getElementById('sheet'); if (document.getElementById('scrim').hidden || !sh.querySelector('.tkc-body')) out.push('the comment row does not open the thread with a box to write in'); closeSheet(); }
        S.layout = keep; D9_MORE = km; route(); return out; });
      f9.forEach(c => problems.push(`${label}/layout 9 home: ${c}`)); }
    // Layout 11 (front page). One header with five links and the digest button; decisions first, with the poll inside the lead
    // card after its summary; alerts and dates in the side rail; records and Around Town below. Home shows no empty-state
    // lines, no box to post in and no count under ten, and no item sits in two lanes. Its pages render clean, and switching
    // back puts the top bar as it was.
    { pageErrors.length = 0;
      const f11 = await page.evaluate(({ isTown }) => { const out = []; const keep = S.layout; S.layout = '11'; location.hash = '#home'; route(); const app = document.getElementById('app'); const txt = app.innerText;
        const shown = e => !!e && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && e.getClientRects().length > 0;
        for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null', 'Infinity']) if (txt.includes(w)) out.push('shows ' + w);
        if (/—/.test(txt)) out.push('em dash');
        // headlines in Around Town are other people's words; the wording check is for Agorri's own
        if (isTown) { const own = [...app.querySelectorAll('.fp-main, .fp-recs, .fp-foot')].map(e => e.innerText).join('\n'); const m = own.match(/[^.\n]*\b(the city|City Hall|city's|city (& roads|notices|officials))\b[^.\n]*/i); if (m) out.push('says city for a town: "' + m[0].trim().slice(0, 80) + '"'); }
        if (!document.body.classList.contains('l11') || !shown(document.getElementById('fphead'))) out.push('the front-page header is not showing');
        if (shown(document.getElementById('tbar')) || shown(document.getElementById('side'))) out.push('the old top bar or sidebar is still showing');
        const nav = [...document.querySelectorAll('#fp-nav a.fp-nl')].map(a => a.textContent.trim()); if (nav.join('|') !== 'Issues|Records|Talk|Around Town|Vote') out.push('the header links are ' + nav.join(', '));
        if (document.querySelectorAll('#fphead [data-fpdigest]').length !== 1) out.push('the Sunday digest button is missing or doubled');
        const fb = [...document.querySelectorAll('a, button')].filter(e => shown(e) && /^site feedback$/i.test(e.textContent.trim())); if (fb.length !== 1 || !fb[0].closest('.fp-foot')) out.push(fb.length + ' Site feedback links showing; there should be one, in the footer');
        for (const w of ['No resident input yet', 'in the debate', 'No comments yet', 'Be the first', 'Nothing here yet', '0 comments', '0 responses', 'No responses']) if (txt.includes(w)) out.push('an empty-state line is on Home: "' + w + '"');
        if (app.querySelector('textarea, form.tkc')) out.push('a box to post in is on Home');
        if (app.querySelectorAll('.fp-mast h1').length !== 1 || !/built from [\d,]+ .+ documents/i.test((app.querySelector('.fp-proof') || {}).textContent || '')) out.push('the masthead or its document count is missing');
        const lead = app.querySelectorAll('.fp-lead'); if (lead.length !== 1) out.push(lead.length + ' lead decision cards');
        else { const L = lead[0], sum = L.querySelector('.fp-sum'), poll = L.querySelector('.fp-poll'); if (!sum || !poll || !(sum.compareDocumentPosition(poll) & Node.DOCUMENT_POSITION_FOLLOWING)) out.push('the poll is not inside the lead card after its summary');
          const btns = [...L.querySelectorAll('.fp-pb')].map(b => b.textContent.trim()).join('|'); if (!/^(Agree\|Disagree\|Pass|Support(ing)?\|Oppos(e|ing))$/.test(btns)) out.push('the poll buttons are ' + btns); }
        if (app.querySelectorAll('.fp-poll').length !== 1) out.push(app.querySelectorAll('.fp-poll').length + ' polls on Home; only the lead card has one');
        if (app.querySelectorAll('.fp-sec').length > 4) out.push(app.querySelectorAll('.fp-sec').length + ' secondary decision cards');
        const cm = txt.match(/([\d,]+) verified resident responses/i); if (cm && +cm[1].replace(/,/g, '') < 10) out.push('a response count under ten is showing');
        if ([...app.querySelectorAll('.fp-badge')].some(b => !b.textContent.trim() || b.textContent.trim().length > 30)) out.push('a status badge is empty or runs long');
        if (app.querySelectorAll('.fp-alerts .fp-list > li').length > 3) out.push('more than three alerts in the side rail');
        if (app.querySelectorAll('.fp-civic .fp-list > li').length > 5) out.push('more than five civic dates');
        if (app.querySelectorAll('.fp-row').length > 6) out.push('more than six Around Town rows');
        if (!app.querySelector('.fp-events')) out.push('no events scroller');
        const lane = sel => [...app.querySelectorAll(sel)].map(e => e.textContent.trim().toLowerCase()); const seen = new Map();
        [lane('.fp-lead h2, .fp-sec h3'), lane('.fp-alerts .fp-list b'), lane('.fp-civic .fp-list b'), lane('.fp-row .t')].forEach((L, k) => L.forEach(x => { if (seen.has(x) && seen.get(x) !== k) out.push('the same item is in two lanes: "' + x.slice(0, 60) + '"'); seen.set(x, k); }));
        if (document.documentElement.scrollWidth - innerWidth > 0) out.push('the page is wider than the screen');
        const links = [...new Set([...document.querySelectorAll('#app a[href^="#"], #fphead a[href^="#"]')].map(a => a.getAttribute('href').slice(1)).filter(Boolean))];
        S.layout = keep; route();
        const row = [...document.querySelector('#tbar .tb-row').children].map(e => e.id).filter(Boolean).join(','); const back = [];
        if (document.body.classList.contains('l11') || !document.getElementById('fphead').hidden) back.push('switching back left the front-page header on');
        for (const id of ['townbtn', 'zoombtn', 'gask', 'lytsel', 'bell', 'who']) if (!document.querySelector('#tbar .tb-row > #' + id)) back.push('switching back did not return ' + id + ' to the top bar (' + row + ')');
        return { out: [...out, ...back], links }; }, { isTown });
      if (pageErrors.length) problems.push(`${label}/layout 11 home: JS error: ${pageErrors.join(' | ')}`);
      f11.out.forEach(c => problems.push(`${label}/layout 11 home: ${c}`));
      { const dead = f11.links.filter(h => !HANDLED.test(h)); if (dead.length) problems.push(`${label}/layout 11 home: links to pages that do not exist: ${dead.join(', ')}`); }
      for (const r of ['issues', 'records', 'talk', 'local', 'election', 'budget', 'officials', 'record', 'events', 'about']) {
        pageErrors.length = 0;
        const p11 = await page.evaluate(({ r }) => { const keep = S.layout; S.layout = '11'; location.hash = '#' + r; route(); const app = document.getElementById('app'); const txt = app.innerText; const bad = [];
          for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null', 'Infinity']) if (txt.includes(w)) bad.push(w);
          if (/—/.test(txt)) bad.push('em dash');
          const links = [...new Set([...document.querySelectorAll('#app a[href^="#"], #fphead a[href^="#"]')].map(a => a.getAttribute('href').slice(1)).filter(Boolean))];
          const info = { bad, links, on: document.querySelectorAll('#fp-nav a.fp-nl.on').length, wide: document.documentElement.scrollWidth - innerWidth, len: txt.length, h1: (app.querySelector('h1') || {}).innerText || '' };
          S.layout = keep; location.hash = '#home'; route(); return info; }, { r });
        if (pageErrors.length) problems.push(`${label}/layout 11 ${r}: JS error: ${pageErrors.join(' | ')}`);
        if (p11.bad.length) problems.push(`${label}/layout 11 ${r}: ${p11.bad.join(', ')}`);
        const dead = p11.links.filter(h => !HANDLED.test(h)); if (dead.length) problems.push(`${label}/layout 11 ${r}: links to pages that do not exist: ${dead.join(', ')}`);
        if (p11.on !== (r === 'about' ? 0 : 1)) problems.push(`${label}/layout 11 ${r}: ${p11.on} header links lit`);
        if (p11.wide > 0) problems.push(`${label}/layout 11 ${r}: the page is ${p11.wide}px wider than the screen`);
        if (p11.len < 300) problems.push(`${label}/layout 11 ${r}: page is nearly empty (${p11.len} chars)`);
        if (r === 'records' && p11.h1 !== 'Records') problems.push(`${label}/layout 11 records: the Records page did not open (shows "${p11.h1}")`);
        if (r === 'about' && p11.h1 !== 'About Agorri') problems.push(`${label}/layout 11 about: the About page did not open (shows "${p11.h1}")`);
      }
    }
    // Layout 11 above the fold, on the city the front page was drawn for. On a laptop (1440 by 900): the masthead, the document
    // count, the lead card with its poll, and the alerts card. On a phone (390 by 844): the masthead, the count, the alerts bar
    // (closed), and the lead headline with its summary.
    if (t.id === 'portsmouth' && sub === null) {
      for (const [w, h, need] of [[1440, 900, ['.fp-mast h1', '.fp-proof', '.fp-lead h2', '.fp-lead .fp-poll', '.fp-alerts']], [390, 844, ['.fp-mast h1', '.fp-proof', '#fp-abar', '.fp-lead h2', '.fp-lead .fp-sum']]]) {
        await page.setViewportSize({ width: w, height: h });
        const below = await page.evaluate(async ({ need, w }) => { const keep = S.layout; S.layout = '11'; location.hash = '#home'; route(); scrollTo(0, 0); await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); const out = [];
          const shown = e => !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0; const alerts = document.querySelectorAll('#app .fp-alerts .fp-list > li').length > 0;
          for (const s of need) { if ((s === '.fp-alerts' || s === '#fp-abar') && !alerts) continue; const e = document.querySelector('#app ' + s); if (!shown(e)) { out.push(s + ' is not showing'); continue; } const b = Math.round(e.getBoundingClientRect().bottom); if (b > innerHeight) out.push(s + ' ends at ' + b + 'px, below the fold at ' + innerHeight + 'px'); }
          if (w < 600) { if (!shown(document.querySelector('#fphead .fp-burger'))) out.push('the menu button is not showing'); if (shown(document.getElementById('fp-nav'))) out.push('the header links are open before the menu is'); if (shown(document.getElementById('fp-alist'))) out.push('the alerts bar starts open'); if (shown(document.querySelector('#app .fp-alerts'))) out.push('the alerts card shows as well as the alerts bar'); }
          if (document.documentElement.scrollWidth - innerWidth > 0) out.push('the page is wider than the screen');
          S.layout = keep; route(); return out; }, { need, w });
        below.forEach(c => problems.push(`${label}/layout 11 home at ${w} by ${h}: ${c}`));
      }
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    // every budget line links to its own page, and those pages render clean
    for (const h of blinks) {
      pageErrors.length = 0;
      await page.evaluate(x => { location.hash = '#' + x; route(); }, h);
      await page.waitForTimeout(80);
      const bi = await page.evaluate(({ isTown }) => { const app = document.getElementById('app'); const txt = app.innerText; const bad = [];
        for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null']) if (txt.includes(w)) bad.push(w);
        if (/—/.test(txt)) bad.push('em dash');
        if (isTown) { const m = txt.match(/[^.\n]*\b(the city|City Hall|city's)\b[^.\n]*/i); if (m) bad.push('says city for a town: "' + m[0].trim().slice(0, 80) + '"'); }
        return { bad, h1: (app.querySelector('h1') || {}).innerText || '' }; }, { isTown });
      if (pageErrors.length) problems.push(`${label}/${h}: JS error: ${pageErrors.join(' | ')}`);
      if (/^Budget and taxes$/.test(bi.h1)) problems.push(`${label}/${h}: budget line link falls back to the budget page`);
      if (bi.bad.length) problems.push(`${label}/${h}: ${bi.bad.join(', ')}`);
    }
    // every sidebar section opens with By the numbers, and its figures agree with the page under it
    const nb = await page.evaluate(() => {
      const out = []; const go = h => { location.hash = '#' + h; route(); return document.getElementById('app'); };
      const need = ['local', 'business', 'market', 'parks', 'schools', 'sports', 'issues', 'talk', 'safety', 'election', 'construction'];
      for (const h of need) {
        if (h === 'construction' && !(LX && LX.construction)) continue; if (h === 'market' && !(LX && LX.market)) continue; if (h === 'schools' && !(LX && LX.schools)) continue; if (h === 'sports' && !(LX && LX.sports)) continue;
        const app = go(h); const band = app.querySelector('.nband') || (h === 'business' ? app.querySelector('.bnx, .bn') : h === 'schools' ? app.querySelector('.sx-hero') : null);
        if (!band) { out.push(`${h}: no By the numbers strip`); continue; }
        const tiles = band.querySelectorAll('.bn-t, .bnx-t, .sx-t'); if (tiles.length < 2) out.push(`${h}: By the numbers has ${tiles.length} tile`);
        const y = band.getBoundingClientRect().top + scrollY; if (y > 700) out.push(`${h}: By the numbers sits ${Math.round(y)}px down; it belongs at the top`);
        [...tiles].forEach(t => { const v = (t.querySelector('.big, .bnx-v, b.num') || {}).innerText || ''; if (v.length > 16) out.push(`${h}: tile value "${v}" is too long`); });
      }
      const iss = go('issues'); const t0 = iss.querySelector('.nband .bn-t .big'); if (t0 && +t0.innerText !== D.issues.length) out.push(`issues: strip says ${t0.innerText} being decided, record has ${D.issues.length}`);
      const loc = go('local'); const l0 = loc.querySelector('.nband .bn-t .big'); const wk = upcomingEvents().filter(e => e.date <= addDays(TODAY, 6)).length; if (l0 && +l0.innerText !== wk) out.push(`local: strip says ${l0.innerText} events this week, calendar has ${wk}`);
      if (LX && LX.market) { const mk = go('market'); const m0 = mk.querySelector('.nband .bn-t .big'); const n = (LX.market.sales || []).filter(x => !x.date || x.date >= TODAY).length; if (m0 && +m0.innerText !== n) out.push(`market: strip says ${m0.innerText} sales, list has ${n}`); }
      if (LX && LX.election && LX.election.date >= TODAY) { const w = go('where'); if (!w.querySelector('#where-to-vote')) out.push('where: "Where to vote" lands on a page without polling places'); }
      const home = go('home'); [...home.querySelectorAll('a[href^="#"]')].forEach(a => { if (/where to vote/i.test(a.innerText) && a.getAttribute('href') !== '#where') out.push(`home: "Where to vote" links to ${a.getAttribute('href')}`); });
      go('home'); return out;
    });
    nb.forEach(c => problems.push(`${label}: ${c}`));
    // Most viewed this week (Home layout 7): given counts for real records, it lists them in order and every row opens a page
    { const mv = await page.evaluate(() => { const keep = S.layout; S.layout = '7'; location.hash = '#home';
        const dec = r7Items().filter(x => x.g === 'Decisions').slice(0, 2).map(x => ({ t: 'decision', id: x.ref.id, n: 40 }));
        MV.key = mvKey(); MV.at = Date.now(); MV.busy = false;
        MV.items = [{ t: 'issue', id: 'no-such-record', n: 99 }, ...(D.issues || []).slice(0, 2).map((i, k) => ({ t: 'issue', id: i.id, n: 60 - k })), ...dec, { t: 'meeting', id: mvMeetId(0), n: 3 }];
        route(); const sec = document.getElementById('r7-viewed');
        const rows = sec ? [...sec.querySelectorAll('.ac-row')].map(a => ({ href: (a.getAttribute('href') || '').slice(1), txt: a.innerText })) : [];
        MV.items = []; S.layout = keep; route(); return rows; });
      if (mv.length < 3) problems.push(`${label}: Most viewed lists ${mv.length} rows for counted records (expected at least 3)`);
      mv.forEach(r => { if (!HANDLED.test(r.href)) problems.push(`${label}: Most viewed links to a page that does not exist: ${r.href}`); if (/undefined|NaN|\[object|no-such-record|—/.test(r.txt)) problems.push(`${label}: Most viewed row reads wrong: ${r.txt.slice(0, 80)}`); });
      if (mv.length && !/^1\s/.test(mv[0].txt)) problems.push(`${label}: Most viewed rows are not numbered from 1`);
    }
    // Home against the tab pages
    const cmp = await page.evaluate(() => {
      const go = h => { location.hash = '#' + h; route(); return document.getElementById('app').innerText; };
      const home = go('home'); const out = [];
      const m = home.match(/All (\d+) events/); if (m && +m[1] !== upcomingEvents().length) out.push(`Home says ${m[1]} events, calendar has ${upcomingEvents().length}`);
      if (LX && LX.market) { const n = (LX.market.sales || []).filter(x => !x.date || x.date >= TODAY).length; const hub = go('lookup'); const hm = hub.match(/(\d+) coming up/); if (hm && +hm[1] !== n) out.push(`More hub says ${hm[1]} sales coming up, market has ${n}`); }
      const iss = go('issues'); const im = iss.match(/^(\w+) things the/m); const words = { One: 1, Two: 2, Three: 3, Four: 4, Five: 5, Six: 6, Seven: 7, Eight: 8, Nine: 9, Ten: 10 };
      if (im) { const n = words[im[1]] || +im[1]; if (n && n !== D.issues.length) out.push(`Issues page says ${im[1]} issues, record has ${D.issues.length}`); }
      go('home'); return out;
    });
    cmp.forEach(c => problems.push(`${label}: ${c}`));
    // Meet your representatives: one card per official, and every profile opens with the record the data holds
    { const rp = await page.evaluate(() => { const out = []; if (!BX) return out; const go = h => { location.hash = '#' + h; route(); return document.getElementById('app'); };
        const pg = go('beyond'); if ((pg.querySelector('h1') || {}).innerText !== 'Meet your representatives') out.push('the page has the wrong heading');
        const C = (!ALLMODE() && D.officials && D.officials.council) || []; const lc = pg.querySelectorAll('#rep-local .ccard').length; if (lc !== C.length) out.push(`shows ${lc} of ${C.length} local members`);
        const keys = [...new Set(beyondLevels().flatMap(L => L.people.concat(L.leaving || [])))]; keys.forEach(k => { if (!pg.querySelector(`a.sl-a[href="#person-${k}"]`)) out.push(`no card for ${k}`); });
        const ed = (LX && LX.cand && LX.cand.election && LX.cand.election.date) || ''; if (ed && ed < TODAY && BX.as_of > ed && /on the Nov\.? 3 ballot|Results are not in yet|seats are on the ballot/i.test(pg.innerText)) out.push('the page still talks about the election as upcoming');
        if ((BX.notYet || []).length && !pg.querySelector('#rep-notyet')) out.push('the "Not shown, and why" box is missing');
        for (const k of Object.keys(BX.people)) { const x = BX.people[k], c = repRec(x); if (x.cand && !c) { out.push(`${k}: linked record ${x.cand} is not in candidates.json`); continue; }
          CANDF.area = 'All'; CANDF.stance = 'All'; const pp = go('person-' + k); if ((pp.querySelector('h1') || {}).innerText !== x.name) { out.push(`${k}: profile does not open`); continue; }
          if (pp.querySelectorAll('.rep-g .rep-t').length !== 4) out.push(`${k}: the at-a-glance row is incomplete`);
          const nv = c ? (c.votes || []).length : 0, np = c ? (c.positions || []).length : 0;
          if (pp.querySelectorAll('#rep-votes .cp-vote').length !== nv) out.push(`${k}: profile shows ${pp.querySelectorAll('#rep-votes .cp-vote').length} of ${nv} votes`);
          if (pp.querySelectorAll('#rep-stands .cp-pos').length !== np) out.push(`${k}: profile shows ${pp.querySelectorAll('#rep-stands .cp-pos').length} of ${np} positions`);
          if (BX.money && BX.money[x.filing] && !pp.querySelector('#rep-money')) out.push(`${k}: no Money and disclosures block`);
          if (/undefined|NaN|\[object|\u2014/.test(pp.innerText)) out.push(`${k}: profile has a placeholder or an em dash`); }
        for (const c of C) { const pp = go('official-' + c.last); if (pp.querySelectorAll('.rep-g .rep-t').length < 3) out.push(`official ${c.last}: the at-a-glance row is missing`); }
        go('home'); return out; });
      rp.forEach(c => problems.push(`${label}: representatives: ${c}`)); }
    if (!QUIET) console.log(`${label}: ${ROUTES.length} pages checked`);
  }
}
// State pages: every page renders clean, every link lands, town-only pages fall back to the state's Home, and zoom round-trips
for (const t of states) {
  pageErrors.length = 0;
  await page.evaluate(async id => { await switchTown(id, true); }, t.id);
  await page.waitForTimeout(900);
  if (pageErrors.length) problems.push(`${t.id}: JS error on load: ${pageErrors.join(' | ')}`);
  // a state page has no front-page layout: choosing Layout 11 leaves its own top bar in place
  { const s11 = await page.evaluate(() => { const keep = S.layout; S.layout = '11'; location.hash = '#home'; route(); const on = document.body.classList.contains('l11') || !document.getElementById('fphead').hidden; S.layout = keep; route(); return on; }); if (s11) problems.push(`${t.id}: the Layout 11 header is on for a state page`); }
  const extra = await page.evaluate(() => [...(D.issues || []).map(i => 'issue-' + i.id), ...(D.council_meetings || []).map((m, k) => 'meeting-' + k), ...stDecided().map(x => 'decision-' + x.slug), ...(BX && BX.people ? Object.keys(BX.people).map(k => 'person-' + k) : [])]);
  for (const r of [...ST_ROUTES, ...extra, ...ROUTES.filter(x => !ST_ROUTES.includes(x))]) {
    pageErrors.length = 0;
    await page.evaluate(h => { location.hash = '#' + h; route(); }, r);
    await page.waitForTimeout(100);
    const info = await page.evaluate(() => {
      const app = document.getElementById('app'); const txt = app.innerText; const tips = [...document.querySelectorAll('#app [data-tip], #nav [data-tip]')].map(e => e.getAttribute('data-tip')).join(' ');
      const all = txt + ' ' + tips; const bad = [];
      for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null', 'Infinity']) if (all.includes(w)) bad.push(w);
      if (/\u2014/.test(all)) bad.push('em dash');
      const m = all.match(/[^.\n]*\b(the city|city or town|City Hall|Town Hall|City Council|Select Board|goes to the Council)\b[^.\n]*/i); if (m) bad.push('town wording on a state page: "' + m[0].trim().slice(0, 80) + '"');
      const links = [...new Set([...document.querySelectorAll('#app a[href^="#"], #nav a[href^="#"], #tabbar a[href^="#"]')].map(a => a.getAttribute('href').slice(1)).filter(Boolean))];
      const cs = getComputedStyle(app), ar = app.getBoundingClientRect(), tb = document.querySelector('.tb-row'); let frame = 0;
      if (tb) { const ts = getComputedStyle(tb), tr = tb.getBoundingClientRect(); frame = Math.max(Math.abs((ar.left + parseFloat(cs.paddingLeft)) - (tr.left + parseFloat(ts.paddingLeft))), Math.abs((ar.right - parseFloat(cs.paddingRight)) - (tr.right - parseFloat(ts.paddingRight)))); }
      const vis = id => { const e = document.getElementById(id); return !!e && !e.hidden; };
      return { bad, links, len: txt.length, h1: (app.querySelector('h1') || {}).innerText || '', frame: Math.round(frame), wide: document.documentElement.scrollWidth - innerWidth, on: document.querySelectorAll('#tabbar a.on').length, townOnly: ['lytsel'].filter(vis), who: vis('who'), ideas: vis('ideasbtn'), l8: document.body.classList.contains('l8') };
    });
    const label = `${t.id}/${r}`;
    if (pageErrors.length) problems.push(`${label}: JS error: ${pageErrors.join(' | ')}`);
    // a profile quotes a person's own record, which can name a city council; the town-wording check is for the state's own pages
    const bad = /^person-/.test(r) ? info.bad.filter(b => !b.startsWith('town wording')) : info.bad;
    if (bad.length) problems.push(`${label}: ${bad.join(', ')}`);
    const dead = info.links.filter(h => !ST_HANDLED.test(h) && !/^person-.+$/.test(h)); if (dead.length) problems.push(`${label}: links to pages a state does not have: ${dead.join(', ')}`);
    if (info.frame > 2) problems.push(`${label}: the page column is ${info.frame}px out of line with the top bar`);
    if (info.wide > 0) problems.push(`${label}: the page is ${info.wide}px wider than the screen`);
    if (info.len < 300) problems.push(`${label}: page is nearly empty (${info.len} chars)`);
    if (info.on !== (r === 'ideas' ? 0 : 1)) problems.push(`${label}: ${info.on} tabs lit`);
    if (!info.who) problems.push(`${label}: the Verify button is missing on a state page`);
    if (!info.ideas && r !== 'ideas') problems.push(`${label}: the ideas button is missing on a state page`);
    if (info.townOnly.length) problems.push(`${label}: town-only controls showing on a state page: ${info.townOnly.join(', ')}`);
    if (info.l8) problems.push(`${label}: the Layout 8 menus are on for a state page`);
    if (!ST_ROUTES.includes(r) && !extra.includes(r) && info.h1 !== t.name) problems.push(`${label}: a town-only page did not fall back to the state's Home (shows "${info.h1}")`);
  }
  // what the pages say agrees with the record
  const cmp = await page.evaluate(() => { const out = []; const go = h => { location.hash = '#' + h; route(); return document.getElementById('app'); };
    const home = go('home'); const n = home.querySelectorAll('.st-l a.st-t[href^="#issue-"]').length - home.querySelectorAll('.st-l .date + .evt a.st-t[href^="#issue-"]').length; if (n !== Math.min(8, D.issues.length)) out.push(`Home lists ${n} things being decided, record has ${D.issues.length}`);
    { const P = TOWN.photo, im = home.querySelector('.st-hero img'), cr = home.querySelector('.st-hero .hero2-cr') || home.querySelector('.st-hero .hero2-pl'); const crt = cr ? (cr.innerText + ' ' + (cr.getAttribute('title') || '')) : '';
      if (P && P.src) { if (!im) out.push('Home has a photo in towns.json but no photo header'); else { if (!im.getAttribute('alt')) out.push('the photo header has no alt text'); if (!im.getAttribute('src').includes('/960px-')) out.push('the photo header does not ask for the 960px size'); }
        if (P.credit !== false && (!cr || cr.getAttribute('href') !== P.page || !crt.includes(P.author) || !crt.includes(P.license))) out.push('the photo header credit does not name the author and license with a link to the photo page');
        if ((home.querySelector('h1') || {}).innerText !== TOWN.name) out.push('the photo header does not carry the state name as the page heading'); }
      else if (im) out.push('Home shows a photo header with no photo in towns.json'); }
    const iss = go('issues'); const cards = iss.querySelectorAll('.st-i').length; if (cards !== D.issues.length) out.push(`Being decided shows ${cards} cards, record has ${D.issues.length}`);
    const off = go('officials'); const ppl = (D.state.officials.groups || []).reduce((a, g) => a + (g.people || []).length, 0); const rows = off.querySelectorAll('.st-og .ol').length; if (rows !== ppl) out.push(`State officials shows ${rows} people, record has ${ppl}`);
    if (BX && BX.people) { const names = (D.state.officials.groups || []).flatMap(g => (g.people || []).map(p => p.name)); Object.entries(BX.people).forEach(([k, x]) => { if (!names.includes(x.name)) out.push(`profile ${k} (${x.name}) matches nobody on the State officials page`); else if (!off.querySelector(`.st-og a.st-t[href="#person-${k}"]`)) out.push(`State officials does not link ${x.name} to a profile`); });
      Object.entries(BX.people).forEach(([k, x]) => { CANDF.area = 'All'; CANDF.stance = 'All'; const pp = go('person-' + k), c = repRec(x); if ((pp.querySelector('h1') || {}).innerText !== x.name) out.push(`profile ${k} does not open`); else { const nv = c ? (c.votes || []).length : 0, np = c ? (c.positions || []).length : 0; if (pp.querySelectorAll('#rep-votes .cp-vote').length !== nv) out.push(`profile ${k} does not show its ${nv} votes`); if (pp.querySelectorAll('#rep-stands .cp-pos').length !== np) out.push(`profile ${k} does not show its ${np} positions`); if (!pp.querySelector('#rep-money')) out.push(`profile ${k} has no Money and disclosures block`); } }); }
    const bud = go('budget'); if (!bud.innerText.includes(D.state.budget.totalLabel)) out.push('State budget page does not show the budget total');
    const K = D.state.budget.categories; if (K && bud.querySelectorAll('#st-cats .st-cat .l').length !== K.rows.length) out.push('State budget page does not list every spending category');
    // every issue: Support and Oppose, and the bill requests the record has for it
    for (const i of D.issues) { const pg = go('issue-' + i.id); if (pg.querySelectorAll('#st-stand [data-vote]').length !== 2) out.push(`issue ${i.id}: Support and Oppose buttons missing`); const n = pg.querySelectorAll('#st-requests .st-rq .n').length; if (n !== (i.requests || []).length) out.push(`issue ${i.id}: shows ${n} bill requests, record has ${(i.requests || []).length}`); }
    if (go('issues').querySelectorAll('.st-i [data-vote]').length !== D.issues.length * 2) out.push('Being decided: not every card has Support and Oppose');
    // weighing in without an address check opens the check, and the ideas page reads for a state
    { const keep = S.verified; S.verified = false; const pg = go('issue-' + D.issues[0].id); pg.querySelector('#st-stand [data-vote="s"]').click(); const sheet = document.getElementById('sheet'); if (!/Check your address/.test(sheet.innerText) || !/New Hampshire|Concord/.test(sheet.innerHTML)) out.push('Support without an address check did not open the state address check'); if (typeof closeSheet === 'function') closeSheet(); S.verified = keep; }
    const idp = go('ideas'); if (!/What should the state do/.test(idp.innerText)) out.push('Ideas page does not ask what the state should do'); if (!idp.querySelector('#newidea, #ideaform')) out.push('Ideas page has no way to post an idea');
    const off2 = go('officials'); if (D.state.council && off2.querySelectorAll('#st-council .st-rec a').length !== (D.state.council.records || []).length) out.push('State officials does not link every Executive Council record');
    go('home'); return out; });
  cmp.forEach(c => problems.push(`${t.id}: ${c}`));
  // zoom: each live town in the state zooms out to it on the matching page, and the state zooms back in to that town
  const hasCosts = await page.evaluate(() => !!(LX && LX.costs));
  for (const tw of towns.filter(x => x.state === t.state)) {
    pageErrors.length = 0;
    const z = await page.evaluate(async ({ id, st }) => {
      await switchTown(id, true); location.hash = '#budget'; route();
      const b = document.getElementById('zoombtn'); if (!b || b.hidden || b.dataset.zoom !== st) return { err: 'no zoom-out button for ' + st };
      await zoomTo(st); const out = { town: TOWN.id, hash: location.hash, path: location.pathname, h1: (document.querySelector('#app h1') || {}).innerText || '' };
      const b2 = document.getElementById('zoombtn'); const back = b2 && !b2.hidden ? b2.dataset.zoom : '';
      if (back) await zoomTo(back); return { out, back, town: TOWN.id, hash: location.hash, path: location.pathname };
    }, { id: tw.id, st: t.id });
    if (pageErrors.length) problems.push(`${tw.id} zoom: JS error: ${pageErrors.join(' | ')}`);
    if (z.err) { problems.push(`${tw.id}: ${z.err}`); continue; }
    if (z.out.town !== t.id || z.out.hash !== '#budget' || z.out.path !== '/' + t.id) problems.push(`${tw.id}: zooming out from Budget landed on ${z.out.path}${z.out.hash}`);
    if (z.back !== tw.id || z.town !== tw.id || z.hash !== '#budget') problems.push(`${tw.id}: zooming back in landed on ${z.path}${z.hash} (button pointed at "${z.back}")`);
  }
  for (const tw of towns.filter(x => x.state !== t.state)) {
    const shown = await page.evaluate(async id => { await switchTown(id, true); location.hash = '#home'; route(); const b = document.getElementById('zoombtn'); return !!b && !b.hidden; }, tw.id);
    if (shown && !states.some(s => s.state === tw.state)) problems.push(`${tw.id}: shows a zoom button but its state has no page`);
  }
  if (!QUIET) console.log(`${t.id}: state pages and zoom checked`);
}
// The box other sites put on their pages (embed.html): every kind of list, for every live town and one town inside each region
{ const ep = await browser.newPage({ viewport: { width: 440, height: 640 } }); const eerr = []; ep.on('pageerror', e => eerr.push(e.message));
  for (const t of places) {
    const isTown = t.kind === 'Town' || !!t.subtowns;
    const spots = t.subtowns ? ['', (t.subtowns.find(x => !x.of) || {}).id || ''] : [''];
    // a state has no local notices
    for (const place of [...new Set(spots)]) for (const show of (t.kind === 'State' ? ['decisions', 'deciding', 'viewed'] : ['decisions', 'deciding', 'notices', 'viewed'])) {
      eerr.length = 0; const label = `embed ${t.id}${place ? ':' + place : ''}/${show}`;
      await ep.goto(`http://localhost:${PORT}/embed.html?town=${t.id}${place ? '&place=' + place : ''}&show=${show}&n=5`);
      await ep.waitForSelector('.hd', { timeout: 8000 }).catch(() => {});
      const info = await ep.evaluate(({ isTown }) => { const txt = document.body.innerText; const bad = [];
        for (const w of ['undefined', 'NaN', '[object Object]', 'Invalid Date', '${', 'null ·', '· null']) if (txt.includes(w)) bad.push(w);
        if (/—/.test(txt)) bad.push('em dash');
        if (isTown) { const m = txt.match(/[^.\n]*\b(the city|City Hall|city's)\b[^.\n]*/i); if (m) bad.push('says city for a town: "' + m[0].trim().slice(0, 80) + '"'); }
        const links = [...document.querySelectorAll('.l a')].map(a => a.getAttribute('href'));
        return { bad, n: links.length, links, foot: !!document.querySelector('.ft a'), wide: document.documentElement.scrollWidth - innerWidth }; }, { isTown });
      if (eerr.length) problems.push(`${label}: JS error: ${eerr.join(' | ')}`);
      if (info.bad.length) problems.push(`${label}: ${info.bad.join(', ')}`);
      if (!info.n) problems.push(`${label}: the box is empty`);
      if (!info.foot) problems.push(`${label}: the box has no link back to Agorri`);
      if (info.wide > 0) problems.push(`${label}: the box is wider than its frame by ${info.wide}px`);
      const off = info.links.filter(h => !/^https?:\/\//.test(h || '')); if (off.length) problems.push(`${label}: links that are not full addresses: ${off.slice(0, 2).join(', ')}`);
      if (show !== 'notices') { const dead = info.links.map(h => (h.split('#')[1] || '')).filter(h => !(t.kind === 'State' ? ST_HANDLED : HANDLED).test(h)); if (dead.length) problems.push(`${label}: links to pages that do not exist: ${dead.slice(0, 2).join(', ')}`); }
    }
  }
  eerr.length = 0; await ep.goto(`http://localhost:${PORT}/embed.html?town=no-such-place`); await ep.waitForSelector('.hd', { timeout: 8000 }).catch(() => {});
  if (eerr.length || !(await ep.evaluate(() => /not on Agorri yet/.test(document.body.innerText)))) problems.push('embed: an unknown town does not get the plain "not on Agorri yet" message');
  await ep.close();
  if (!QUIET) console.log('embed box: checked for ' + places.length + ' places');
}
await browser.close(); srv.close();
notes.forEach(n => console.log('NOTE ' + n));
problems.forEach(p => console.log('PROBLEM ' + p));
console.log(problems.length ? `FAILED (${problems.length} problems)` : 'OK: every page of every live town and state renders clean');
process.exit(problems.length ? 1 : 0);
