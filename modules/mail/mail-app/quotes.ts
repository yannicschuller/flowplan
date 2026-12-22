// Quoted text of a mail in the conversation view (docs/specs/mail.md
// "Conversations"): what a reply repeats of earlier mails is folded behind
// "…". In plain text the trailing quote – lines with ">", the line that
// introduces them ("On … wrote:", "Am … schrieb …:") and an Outlook header
// ("-----Original Message-----", "Von: … Gesendet: …") with all after it;
// quotes between own lines (answers inline) stay. In HTML the quote blocks
// of the common mail programs (Gmail, Outlook, Apple Mail, Thunderbird,
// Yahoo) and a last <blockquote> with nothing written after it. Pure (the
// HTML part works on a DOM document passed in), for tests/mail-threads.test.ts.

// "On Mon, 3 Mar 2025 at 10:00, Anna <a@x.de> wrote:", "Am 03.03.2025 um
// 10:00 schrieb Anna:", "Le … a écrit :", "El … escribió:", "Op … schreef …:".
const ATTRIBUTION = /^(on\b.{4,200}\bwrote|am\b.{4,200}\bschrieb\b.{0,200}|le\b.{4,200}\ba écrit|el\b.{4,200}\bescribió|op\b.{4,200}\bschreef\b.{0,200}|il\b.{4,200}\bha scritto)\s*:\s*$/i;
// Outlook and others without ">": a separator line or a header block.
const SEPARATOR = /^\s*-{2,}\s*(original message|ursprüngliche nachricht|originalnachricht|message d'origine|forwarded message|weitergeleitete nachricht)\s*-{2,}\s*$/i;
const HEADER_FROM = /^\s*\**(from|von|de)\s*:\**\s+\S/i;
const HEADER_NEXT = /^\s*\**(sent|gesendet|date|datum|envoyé|to|an|subject|betreff|objet)\s*:\**\s/i;

const quoted = (line: string) => /^\s*>/.test(line);
const blank = (line: string) => !line.trim();

export type TextParts = { body: string; quote: string };

// The text split before its trailing quote; `quote` empty when there is none
// or when nothing would be left above it.
export function splitQuote(text: string): TextParts {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let start = -1;
  // An Outlook separator or header block: everything from there.
  for (let i = 0; i < lines.length; i++) {
    if (SEPARATOR.test(lines[i]) || (HEADER_FROM.test(lines[i]) && lines.slice(i + 1, i + 4).some((l) => HEADER_NEXT.test(l)) && (i === 0 || blank(lines[i - 1]) || /^[-_]{5,}\s*$/.test(lines[i - 1])))) {
      start = i > 0 && /^[-_]{5,}\s*$/.test(lines[i - 1]) ? i - 1 : i;
      break;
    }
  }
  // Else the trailing ">" lines (blank lines between them belong to them).
  if (start < 0) {
    let i = lines.length - 1;
    while (i >= 0 && blank(lines[i])) i--;
    if (i < 0 || !quoted(lines[i])) return { body: text, quote: "" };
    while (i >= 0 && (quoted(lines[i]) || blank(lines[i]))) i--;
    start = i + 1;
    while (start < lines.length && blank(lines[start])) start++;
    // The introducing line, also when it was wrapped over two lines.
    const prev = i >= 0 ? lines[i].trim() : "";
    const prev2 = i >= 1 ? `${lines[i - 1].trim()} ${prev}` : "";
    if (ATTRIBUTION.test(prev)) start = i;
    else if (ATTRIBUTION.test(prev2)) start = i - 1;
  }
  const body = lines.slice(0, start).join("\n").replace(/\s+$/, "");
  if (!body.trim()) return { body: text, quote: "" };
  return { body, quote: lines.slice(start).join("\n") };
}

// The quote containers of mail programs, the first one found is folded with
// everything after it.
const QUOTE_SELECTORS = [
  "div.gmail_quote_container",
  "div.gmail_quote",
  "div#appendonsend",
  "div#divRplyFwdMsg",
  "div#mail-editor-reference-message-container",
  "div.moz-cite-prefix",
  "div.yahoo_quoted",
  "blockquote[type=cite]",
];

const isElement = (node: Node): node is Element => node.nodeType === 1;
const textOf = (node: Node | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

// Removes the trailing quote from a document's body; true when something
// was removed (and something written is left).
export function stripHtmlQuote(doc: Document): boolean {
  const body = doc.body;
  if (!body) return false;
  let start: Element | null = null;
  for (const selector of QUOTE_SELECTORS) {
    // Apple Mail's cite blocks also hold answers written in between: only
    // the last one, with nothing written after it.
    const found = selector.startsWith("blockquote") ? lastQuietQuote(body, selector) : body.querySelector(selector);
    if (found) {
      start = found;
      break;
    }
  }
  // Else the last <blockquote> with no text after it.
  start ??= lastQuietQuote(body, "blockquote");
  if (!start) return false;
  // Outlook puts a rule above its header block.
  const removal: Node[] = [];
  const before = start.previousElementSibling;
  if (before && before.tagName === "HR") removal.push(before);
  // The introducing line just above a blockquote.
  if (start.tagName === "BLOCKQUOTE" && before && before.tagName !== "HR" && ATTRIBUTION.test(textOf(before))) removal.push(before);
  // From the start to the end of the body: the start, everything after it
  // on its level and on each level above.
  let node: Node | null = start;
  while (node && node !== body) {
    let next = node.nextSibling;
    while (next) {
      removal.push(next);
      next = next.nextSibling;
    }
    node = node.parentNode;
  }
  removal.push(start);
  const original = body.innerHTML;
  for (const n of removal) n.parentNode?.removeChild(n);
  if (!textOf(body) && !body.querySelector("img")) {
    // Nothing of one's own would be left: keep it all.
    body.innerHTML = original;
    return false;
  }
  return true;
}

function lastQuietQuote(body: HTMLElement, selector: string): Element | null {
  const all = [...body.querySelectorAll(selector)].filter((q) => !q.parentElement?.closest("blockquote"));
  const last = all[all.length - 1];
  return last && !textAfter(last, body) ? last : null;
}

function textAfter(element: Element, root: Element): boolean {
  let node: Node | null = element;
  while (node && node !== root) {
    for (let next = node.nextSibling; next; next = next.nextSibling) if (textOf(next) || (isElement(next) && next.querySelector("img"))) return true;
    node = node.parentNode;
  }
  return false;
}

// The sanitized HTML of a mail without its trailing quote, or null when it
// has none. In the browser (DOMParser); tests pass a parser.
export function htmlWithoutQuote(html: string, parse: (html: string) => Document = (h) => new DOMParser().parseFromString(h, "text/html")): string | null {
  const doc = parse(html);
  if (!stripHtmlQuote(doc)) return null;
  return doc.body.innerHTML;
}
