// Messages between residents, by email through Agorri (the borrow board, the school carpool). The page never shows an
// email address. A message goes to the recipient's confirmed email with the sender's confirmed email as reply-to, so a
// reply goes straight back and each side sees the other's address only once the recipient chooses to answer.
// Nothing of the message itself is stored: only a log row for rate limits and the recipient's "stop this sender" link.
import { esc, sendMail } from './follow.js';

const WRAP = body => `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#050505;max-width:600px">${body}</div>`;

// The browser's confirmed email, from email updates (/api/follow): { sub_id, email } or null.
export async function confirmedEmail(env, keyHash) {
  const d = await env.DB.prepare('SELECT d.sub_id, d.confirmed, s.email, s.status FROM mail_devices d JOIN mail_subscribers s ON s.id = d.sub_id WHERE d.key_hash = ?').bind(keyHash).first();
  return d && d.confirmed && d.status !== 'stopped' ? { sub_id: d.sub_id, email: d.email } : null;
}
export async function emailOf(env, subId) {
  const s = await env.DB.prepare('SELECT email, status FROM mail_subscribers WHERE id = ?').bind(subId).first();
  return s && s.status !== 'stopped' ? s.email : null;
}

// Text residents write: no links in public text, and no email addresses or phone numbers where everyone can read it.
export function checkPublic(s) {
  if (/https?:\/\/|www\.[a-z0-9-]+\.[a-z]/i.test(s)) return 'Leave out links.';
  if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(s) || /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/.test(s)) return 'Leave out phone numbers and email addresses. Neighbors reach you by email through Agorri, and your address stays private.';
  return '';
}
export function checkMessage(s) {
  if (s.length < 10) return 'Write a little more, so they know what you are asking.';
  if (s.length > 800) return 'Keep it under 800 characters.';
  if (/https?:\/\/|www\.[a-z0-9-]+\.[a-z]/i.test(s)) return 'Leave out links. Send them in your next email once they reply.';
  return '';
}

// One relayed email. `lines` are paragraphs of plain text (escaped here); `links` are [label, url] pairs for the footer.
export async function relay(env, { to, replyTo, subject, heading, quote, lines = [], links = [] }) {
  const html = WRAP(`<p style="font-size:17px;font-weight:700;margin:0 0 10px">${esc(heading)}</p>
${quote ? `<blockquote style="margin:12px 0;padding:10px 14px;border-left:3px solid #1B74E4;background:#F0F2F5;white-space:pre-wrap">${esc(quote)}</blockquote>` : ''}
${lines.map(l => `<p>${esc(l)}</p>`).join('\n')}
<p style="font-size:13px;color:#65676B;border-top:1px solid #E4E6EB;padding-top:12px;margin-top:16px">${links.map(([l, u]) => `<a href="${esc(u)}" style="color:#65676B">${esc(l)}</a>`).join(' · ')}</p>`);
  const text = `${heading}\n\n${quote ? quote + '\n\n' : ''}${lines.join('\n\n')}\n\n${links.map(([l, u]) => `${l}: ${u}`).join('\n')}`;
  return sendMail(env, to, { subject, html, text }, null, { reply_to: replyTo });
}
