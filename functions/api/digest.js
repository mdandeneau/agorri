// /api/digest : the weekly email (see lib/digest.js for what goes in it; /api/notify sends it on Sundays).
// POST {action, key, town, ...} from the page. `key` is the random secret the browser already keeps for email updates.
//   start   {email, street?, school?}  sign up: saves the address and sends one confirmation email. Nothing else is sent
//                                      until its owner taps the link. A browser whose address is already confirmed for
//                                      starred items is signed up at once.
//   status  {}                         none | pending | on, with the street and school on file
//   prefs   {street, school}           change the street or school (the browser that signed up, or the link in any issue)
//   resend  {}                         send the confirmation again        stop {}   stop the weekly email for this town
// GET ?confirm=TOKEN  the link in the confirmation email; it also sends the week so far, so the first issue arrives now.
// GET ?m=TOKEN&town=  a small page to set the street and school (POST saves).   GET/POST ?u=TOKEN&town=  stop.
// Needs the DB binding and, to send, RESEND_API_KEY (the same sender as /api/follow).
import { getSalt } from '../../lib/salt.js';
import { ensureSchema, clean, esc, hash, randomToken, validEmail, maskEmail, sendMail, page, etDate } from '../../lib/follow.js';
import { digestReady, cleanStreet, cleanSchool, digestFor, digestLinks, schoolsOf } from '../../lib/digest.js';
import { loadTownData, subIds } from '../../lib/follow.js';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const townId = s => clean(s, 60).replace(/[^a-z0-9-]/g, '');
const IN = 'width:100%;box-sizing:border-box;height:44px;border:1px solid #CED0D4;border-radius:10px;padding:0 12px;font:inherit;background:transparent;color:inherit';

function confirmMsg(site, link, townName) {
  const html = `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#050505;max-width:600px"><p style="font-size:17px;font-weight:700;margin:0 0 10px">One tap to get ${esc(townName)}'s week by email</p>
<p>You asked Agorri for the weekly email for ${esc(townName)}: what is being decided this week, what was decided last week, and what is still open. One email, every Sunday.</p>
<p style="margin:18px 0"><a href="${esc(link)}" style="background:#1B74E4;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:700">Yes, send it</a></p>
<p style="font-size:13px;color:#65676B">If you didn't ask for this, ignore this email and nothing more will be sent. <a href="${esc(site)}" style="color:#65676B">agorri.com</a></p></div>`;
  return { subject: `Confirm the weekly email for ${townName}`, html, text: `You asked Agorri for the weekly email for ${townName}: one email, every Sunday.\n\nYes, send it: ${link}\n\nIf you didn't ask for this, ignore this email and nothing more will be sent.` };
}
async function rowFor(env, keyHash, town) {
  return env.DB.prepare('SELECT g.id, g.sub_id, g.town, g.street, g.school, g.confirmed, g.confirm_token, g.last_sent, s.email, s.token, s.status FROM mail_digest g JOIN mail_subscribers s ON s.id = g.sub_id WHERE g.key_hash = ? AND g.town = ?').bind(keyHash, town).first();
}
const stateOf = g => !g || g.status === 'stopped' ? 'none' : g.confirmed ? 'on' : 'pending';
const view = g => ({ status: stateOf(g), email: g && stateOf(g) !== 'none' ? maskEmail(g.email) : '', street: (g && stateOf(g) !== 'none' && g.street) || '', school: (g && stateOf(g) !== 'none' && g.school) || '' });
async function sendConfirm(env, site, g, townName) {
  const dayAgo = new Date(Date.now() - 864e5).toISOString();
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM mail_log WHERE sub_id = ? AND kind = 'dconfirm' AND at > ?").bind(g.sub_id, dayAgo).first();
  if (n && n.n >= 3) return { error: 'We already sent a few confirmation emails today. Check your inbox and spam folder.' };
  const r = await sendMail(env, g.email, confirmMsg(site, `${site}/api/digest?confirm=${g.confirm_token}`, townName));
  if (r !== true) return { error: 'We couldn’t send the email just now. Try again later.', why: r.error };
  await env.DB.prepare("INSERT INTO mail_log (sub_id, kind, at) VALUES (?, 'dconfirm', ?)").bind(g.sub_id, new Date().toISOString()).run();
  return { ok: true };
}

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.DB) return json({ error: 'The weekly email is not connected yet.' }, 503);
  await ensureSchema(env.DB);
  const url = new URL(request.url); const site = (env.SITE_URL || url.origin).replace(/\/$/, ''); const home = url.origin + '/';
  const load = async p => { try { const r = await env.ASSETS.fetch(new Request(url.origin + p)); if (!r.ok) return null; return await r.json(); } catch (e) { return null; } };
  const townsJ = async () => (await load('/towns.json')) || { towns: [] };
  const nameOf = (T, id) => ((T.towns || []).find(t => t.id === id) || {}).name || '';

  // ---- the link in the confirmation email ----
  const ct = url.searchParams.get('confirm');
  if (request.method === 'GET' && ct) {
    const g = await env.DB.prepare('SELECT g.id, g.sub_id, g.town, g.street, g.school, g.confirmed, s.email, s.token FROM mail_digest g JOIN mail_subscribers s ON s.id = g.sub_id WHERE g.confirm_token = ?').bind(clean(ct, 80)).first();
    if (!g) return page('That link has expired', '<p>Sign up for the weekly email again on Agorri to get a new one.</p>', home);
    const T = await townsJ(); const name = nameOf(T, g.town) || 'your town'; const L = digestLinks(site, g.token, g.town); const now = new Date(); const today = etDate(now);
    let first = '';
    if (!g.confirmed) {
      await env.DB.prepare('UPDATE mail_digest SET confirmed = 1, confirmed_at = ? WHERE id = ?').bind(now.toISOString(), g.id).run();
      await env.DB.prepare("UPDATE mail_subscribers SET status = 'active' WHERE id = ?").bind(g.sub_id).run();
      // the week so far, right away, so the first thing they get is the thing itself
      try {
        const msg = await digestFor(load, T, g, site, today, true);
        if (msg && msg.count && env.RESEND_API_KEY) {
          const r = await sendMail(env, g.email, msg, { 'List-Unsubscribe': `<${L.stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
          if (r === true) { first = ' The week so far is on its way to your inbox now.'; await env.DB.prepare('UPDATE mail_digest SET last_sent = ? WHERE id = ?').bind(today, g.id).run(); }
        }
      } catch (e) {}
    }
    return page('You’re subscribed', `<p>${esc(name)}'s week arrives every Sunday.${first}</p><p><a href="${esc(L.manage)}">Add your street or your school</a> to get what is new there too.</p>`, home + g.town);
  }

  // ---- links in every issue: set street and school, or stop ----
  const mt = url.searchParams.get('m'), ut = url.searchParams.get('u');
  if (mt || ut) {
    const s = await env.DB.prepare('SELECT id, email, token FROM mail_subscribers WHERE token = ?').bind(clean(mt || ut, 80)).first();
    const town = townId(url.searchParams.get('town'));
    const g = s && town ? await env.DB.prepare('SELECT id, town, street, school, confirmed FROM mail_digest WHERE sub_id = ? AND town = ?').bind(s.id, town).first() : null;
    if (!s || !g) return page('Not subscribed', '<p>This address isn’t getting the weekly email for that place.</p>', home);
    const T = await townsJ(); const name = nameOf(T, town) || town;
    if (ut) {
      if (request.method === 'GET') return page('Stop the weekly email?', `<p>Stop ${esc(name)}'s weekly email to ${esc(maskEmail(s.email))}?</p><form method="post"><button type="submit">Stop</button></form>`, home + town);
      if (request.method === 'POST') { await env.DB.prepare('DELETE FROM mail_digest WHERE id = ?').bind(g.id).run(); return page('Stopped', `<p>No more weekly emails for ${esc(name)}. Updates on things you starred are separate and still on.</p>`, home + town); }
    }
    if (mt) {
      let saved = '';
      if (request.method === 'POST') {
        let f = null; try { f = await request.formData(); } catch (e) {}
        const street = cleanStreet(f && f.get('street')), school = cleanSchool(f && f.get('school'));
        await env.DB.prepare('UPDATE mail_digest SET street = ?, school = ? WHERE id = ?').bind(street || null, school || null, g.id).run();
        g.street = street; g.school = school; saved = '<p><b>Saved.</b> Your next issue will include it.</p>';
      }
      const data = await loadTownData(load, town, subIds((T.towns || []).find(t => t.id === town))); const SC = schoolsOf(data);
      const L = digestLinks(site, s.token, town);
      return page(`${name}: your weekly email`, `${saved}<form method="post" style="display:flex;flex-direction:column;gap:10px">
<label style="font-size:13px;font-weight:600">Your street (no house number needed)<input name="street" value="${esc(g.street || '')}" maxlength="60" placeholder="Islington Street" autocomplete="off" style="${IN};margin-top:4px"></label>
${SC.length ? `<label style="font-size:13px;font-weight:600">Your school<select name="school" style="${IN};margin-top:4px"><option value="">No school</option>${SC.map(x => `<option value="${esc(x.slug)}"${g.school === x.slug ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
<button type="submit">Save</button></form><p style="font-size:13px">Only used to pick what goes in your email. <a href="${esc(L.stop)}">Stop the weekly email</a></p>`, home + town);
    }
  }

  // ---- the page ----
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== url.host) return json({ error: 'Cross-site requests are not allowed.' }, 403);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'Bad request.' }, 400); }
  const key = clean(b.key, 80);
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(key)) return json({ error: 'Bad request.' }, 400);
  const town = townId(b.town); if (!town) return json({ error: 'Bad request.' }, 400);
  const salt = await getSalt(env); const keyHash = await hash('mailkey|' + key, salt); const act = String(b.action || '');
  let g = await rowFor(env, keyHash, town);

  if (act === 'status') return json({ ...view(g), ready: await digestReady(env) });

  if (act === 'start') {
    const email = clean(b.email, 254).toLowerCase();
    if (!validEmail(email)) return json({ error: 'That doesn’t look like an email address.' }, 400);
    const T = await townsJ(); const TT = (T.towns || []).find(t => t.id === town);
    if (!TT || (TT.status && TT.status !== 'live') || TT.paused || TT.kind === 'State') return json({ error: 'The weekly email isn’t available for this place yet.' }, 400);
    if (!(await digestReady(env))) return json({ error: 'The weekly email isn’t switched on yet.', ready: false }, 503);
    const ip = await hash(request.headers.get('cf-connecting-ip') || 'unknown', salt); const now = new Date().toISOString(); const dayAgo = new Date(Date.now() - 864e5).toISOString();
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM mail_log WHERE ip = ? AND kind = 'dstart' AND at > ?").bind(ip, dayAgo).first();
    if (n && n.n >= 8) return json({ error: 'Too many sign-ups from here today. Try again tomorrow.' }, 429);
    await env.DB.prepare("INSERT INTO mail_log (ip, kind, at) VALUES (?, 'dstart', ?)").bind(ip, now).run();
    let s = await env.DB.prepare('SELECT id, status FROM mail_subscribers WHERE email = ?').bind(email).first();
    if (!s) s = await env.DB.prepare("INSERT INTO mail_subscribers (email, token, status, created) VALUES (?, ?, 'pending', ?) RETURNING id, status").bind(email, randomToken(), now).first();
    const street = cleanStreet(b.street), school = cleanSchool(b.school);
    // this browser already proved it owns the address (email updates on starred items): no second confirmation
    const dev = await env.DB.prepare('SELECT confirmed FROM mail_devices WHERE key_hash = ? AND sub_id = ?').bind(keyHash, s.id).first();
    const trusted = !!(dev && dev.confirmed) && s.status === 'active';
    const cur = await env.DB.prepare('SELECT id, confirmed, key_hash FROM mail_digest WHERE sub_id = ? AND town = ?').bind(s.id, town).first();
    // one row per browser and town: signing up with another address moves this browser to it
    await env.DB.prepare('UPDATE mail_digest SET key_hash = NULL WHERE key_hash = ? AND town = ? AND sub_id != ?').bind(keyHash, town, s.id).run();
    if (!cur) {
      await env.DB.prepare('INSERT INTO mail_digest (sub_id, town, street, school, confirmed, confirm_token, key_hash, created, confirmed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(s.id, town, street || null, school || null, trusted ? 1 : 0, randomToken(), keyHash, now, trusted ? now : null).run();
    } else if (!cur.confirmed) {
      // not active yet: whoever is signing up may set it up; the address's owner still has to confirm
      await env.DB.prepare('UPDATE mail_digest SET street = ?, school = ?, key_hash = ?, confirmed = ?, confirmed_at = ? WHERE id = ?').bind(street || null, school || null, keyHash, trusted ? 1 : 0, trusted ? now : null, cur.id).run();
    } else if (trusted || cur.key_hash === keyHash) {
      await env.DB.prepare('UPDATE mail_digest SET street = COALESCE(?, street), school = COALESCE(?, school), key_hash = ? WHERE id = ?').bind(street || null, school || null, keyHash, cur.id).run();
    } else {
      // already on for this address, asked for from a browser we don't know: say so, change nothing, reveal nothing
      return json({ ok: true, status: 'on', email: maskEmail(email), street: '', school: '', already: true });
    }
    g = await rowFor(env, keyHash, town);
    if (g && g.status === 'stopped' && !trusted) await env.DB.prepare("UPDATE mail_subscribers SET status = 'pending' WHERE id = ?").bind(s.id).run();
    if (g && g.confirmed) return json({ ok: true, ...view({ ...g, status: 'active' }) });
    const sent = await sendConfirm(env, site, g, TT.name || town);
    if (sent.error) return json({ ok: false, status: 'pending', email: maskEmail(email), error: sent.error, ...(sent.why ? { why: sent.why } : {}) }, sent.why ? 502 : 429);
    return json({ ok: true, status: 'pending', email: maskEmail(email), street: g.street || '', school: g.school || '' });
  }

  if (!g || g.status === 'stopped') return json({ status: 'none' }, act === 'prefs' ? 404 : 200);

  if (act === 'prefs') {
    const street = cleanStreet(b.street), school = cleanSchool(b.school);
    await env.DB.prepare('UPDATE mail_digest SET street = ?, school = ? WHERE id = ?').bind(street || null, school || null, g.id).run();
    return json({ ok: true, ...view({ ...g, street, school }) });
  }
  if (act === 'resend') {
    if (g.confirmed) return json({ ok: true, ...view(g) });
    const T = await townsJ(); const sent = await sendConfirm(env, site, g, nameOf(T, town) || town);
    return json({ ok: !sent.error, ...view(g), ...(sent.error ? { error: sent.error } : {}) }, sent.error ? 429 : 200);
  }
  if (act === 'stop') { await env.DB.prepare('DELETE FROM mail_digest WHERE id = ?').bind(g.id).run(); return json({ ok: true, status: 'none' }); }
  return json({ error: 'Unknown action.' }, 400);
}
