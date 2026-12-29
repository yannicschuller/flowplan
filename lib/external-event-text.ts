// The description of an iCal event as text (#1924,
// components/external-event.tsx): some calendars send HTML, which is never
// rendered; its breaks and paragraphs stay as lines. Links are found in it.
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function plainDescription(text: string): string {
  if (!/<(br|p|div|a|b|i|u|ul|ol|li|span|html)\b[^>]*>/i.test(text)) return text.trim();
  let plain = text
    .replace(/\r?\n/g, " ")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<(br|\/p|\/div|\/ul|\/ol)\b[^>]*>/gi, "\n");
  // Until none is left: removing one tag can put another together.
  for (let before = ""; before !== plain; ) {
    before = plain;
    plain = plain.replace(/<[^<>]*>/g, "");
  }
  return plain
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/gi, (_, name: string) => ENTITIES[name.toLowerCase()] ?? "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
export type TextPart = { text: string; href?: string };
export function linkedText(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    // What ends the sentence is not part of the address.
    const url = match[0].replace(/[.,;:!?'")\]]+$/, "");
    let href: string;
    try {
      href = new URL(url).href;
    } catch {
      continue;
    }
    if (match.index > at) parts.push({ text: text.slice(at, match.index) });
    parts.push({ text: url, href });
    at = match.index + url.length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
