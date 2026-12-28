// The terms in a line of a whiteboard's rich text (#1799): the spans split
// where a term begins and ends, so a term across bold and plain text is one
// mark. Links, mentions and symbols are never marked.
import type { VocabularyMatch, VocabularyMatcher } from "@/modules/shared/vocabulary-match";

const HIDDEN = "\uE0FF";
export type Marked<T> = { span: T; match?: VocabularyMatch };
export function markSpans<T extends { text: string; href?: string; icon?: string }>(spans: T[], matcher: VocabularyMatcher | null): Marked<T>[] {
  if (!matcher) return spans.map((span) => ({ span }));
  const plain = (span: T) => !span.href && !span.icon;
  const found = matcher.find(spans.map((span) => (plain(span) ? span.text : HIDDEN.repeat(span.text.length))).join(""));
  if (!found.length) return spans.map((span) => ({ span }));
  const out: Marked<T>[] = [];
  let at = 0;
  for (const span of spans) {
    const end = at + span.text.length;
    if (!plain(span)) out.push({ span });
    else {
      let from = at;
      for (const match of found) {
        if (match.to <= from || match.from >= end) continue;
        const start = Math.max(match.from, from),
          stop = Math.min(match.to, end);
        if (start > from) out.push({ span: { ...span, text: span.text.slice(from - at, start - at) } });
        out.push({ span: { ...span, text: span.text.slice(start - at, stop - at) }, match });
        from = stop;
      }
      if (from < end) out.push({ span: from === at ? span : { ...span, text: span.text.slice(from - at) } });
    }
    at = end;
  }
  return out;
}
