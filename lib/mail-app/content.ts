// Showing and handing on a mail's content (docs/specs/mail.md, part 3):
// the sandboxed frame's document with its own strict Content Security
// Policy, links in plain text, and the text that goes into a Flowplan page,
// record or task when the person asks for it. Pure, for
// tests/mail-app.test.ts.

// The frame's policy: nothing loads but the message's own pictures (data:
// and blob:) – remote pictures only after "Bilder laden"; inline styles of
// the mail are allowed, scripts and everything else are not. The frame is
// sandboxed as well (no scripts, no same origin), and the HTML went through
// sanitizeMailHtml (DOMPurify) before.
export function frameCsp(allowRemote: boolean): string {
  return [
    "default-src 'none'",
    `img-src data: blob:${allowRemote ? " https:" : ""}`,
    "style-src 'unsafe-inline'",
    `font-src data:${allowRemote ? " https:" : ""}`,
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}

// The frame's whole document: the policy first, a calm base style that
// follows the app's light or dark look (mails with their own colours keep
// them), then the sanitized body.
export function frameDocument(sanitizedHtml: string, options: { allowRemote: boolean; dark: boolean; colors: { text: string; background: string; link: string } }): string {
  const { text, background, link } = options.colors;
  // Colours only (the app's tokens as computed): nothing that loads or escapes.
  const safe = (value: string) => (/^(#[0-9a-f]{3,8}|(rgba?|hsla?|oklch|oklab|lab|lch|color)\([0-9a-z.,%\s/-]{1,60}\)|[a-z]{3,20})$/i.test(value) && !/url|expression/i.test(value) ? value : "inherit");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${frameCsp(options.allowRemote)}"><meta name="referrer" content="no-referrer"><meta name="color-scheme" content="${options.dark ? "dark light" : "light"}"><style>html,body{margin:0;padding:0}body{padding:4px 2px 24px;font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:${safe(text)};background:${safe(background)};overflow-wrap:anywhere}a{color:${safe(link)}}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}blockquote{margin:0 0 0 4px;padding-left:12px;border-left:3px solid rgba(127,127,127,.4)}</style></head><body>${sanitizedHtml}</body></html>`;
}

export type TextPart = { text: string; href?: string };

// Plain text with its web and mail addresses as links (http(s) and mailto
// only; a trailing full stop or bracket stays text).
export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const pattern = /\b(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    let value = match[0];
    const trailing = /[.,;:!?)\]}>]+$/.exec(value)?.[0] ?? "";
    // Keep a closing bracket that belongs to the link: "(see https://x.de/a_(b))".
    if (trailing) value = value.slice(0, value.length - trailing.length);
    const start = match.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start) });
    const href = value.includes("@") && !/^(https?:|www\.)/i.test(value) ? `mailto:${value}` : /^www\./i.test(value) ? `https://${value}` : value;
    parts.push({ text: value, href });
    last = start + value.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts.length ? parts : [{ text }];
}

// Markdown special characters as text.
const escapeMarkdown = (text: string) => text.replace(/([\\`*_{}[\]()#+!|<>])/g, "\\$1");

export type MailSummary = { subject: string; from: string; date: string; text: string };

// "Als Seite": the page's Markdown – sender and date, then the mail's text
// quoted. Only what the person sees; never the raw message or its headers.
export function mailAsMarkdown(mail: MailSummary, labels: { from: string; date: string }): string {
  const quoted = (mail.text || "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .split("\n")
    .map((line) => `> ${escapeMarkdown(line)}`)
    .join("\n");
  return [`**${labels.from}:** ${escapeMarkdown(mail.from)}  `, `**${labels.date}:** ${escapeMarkdown(mail.date)}`, "", quoted || ">"].join("\n");
}

// A task's text from a subject: one line, within the limit.
export function taskTextOf(subject: string, max = 500): string {
  return subject.replace(/\s+/g, " ").trim().slice(0, max);
}

// "In Seite verlinken": a reference to paste into a page. A mail lives
// only in this browser, so the reference is the address of the mail
// client with the message, plus who wrote it and the subject as text.
export function mailReference(mail: Pick<MailSummary, "subject" | "from">, link: string, untitled: string): string {
  return `[${escapeMarkdown(mail.subject || untitled)} – ${escapeMarkdown(mail.from)}](${link})`;
}

// The mail text an AI action sends: the plain text (or the HTML as text),
// with the subject and sender, cut to a size the instance's AI takes.
export const AI_TEXT_MAX = 40_000;
export function aiMailText(mail: MailSummary): string {
  return `Subject: ${mail.subject}\nFrom: ${mail.from}\nDate: ${mail.date}\n\n${(mail.text || "").slice(0, AI_TEXT_MAX)}`;
}
