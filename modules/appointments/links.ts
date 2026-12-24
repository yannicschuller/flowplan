// Links in a text of one's own (#1667: the thank-you, the e-mails
// afterwards): a bare address or [text](address), http and https only.
// Everything else stays plain text – no HTML, no other Markdown. And the
// address a visitor is sent on to. Pure, shared with the browser.
export type TextPart = string | { label: string; url: string };
const LINK = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s()<>"]+)\)|https?:\/\/[^\s<>"]+/gi;
export function textParts(text: string): TextPart[] {
  const out: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(LINK)) {
    // A full stop or bracket after an address belongs to the sentence.
    const whole = m[1] ? m[0] : m[0].replace(/[.,;:!?)\]'»“”]+$/, "");
    const url = m[1] ? m[2] : whole;
    if (!URL.canParse(url)) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({ label: m[1] ?? whole, url });
    at = m.index + whole.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

// https only, no name or password in it. Null: not an address to go to.
export function onwardUrl(raw: string): string | null {
  const text = raw.trim();
  if (!text || text.length > 2000 || !/^https:\/\/[^\s\\]+$/i.test(text) || !URL.canParse(text)) return null;
  const url = new URL(text);
  return url.protocol === "https:" && !url.username && !url.password && url.hostname.includes(".") ? url.href : null;
}
