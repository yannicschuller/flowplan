"use client";
// Marks vocabulary terms in read-only HTML (#1799, modules/document-model/vocabulary.ts):
// spans around the text of paragraphs, headings, lists and table cells,
// across bold and other inline marks. Only in the page as shown; the HTML
// it came from stays as it is, and the cleanup takes the spans out again.
import { VOCABULARY_ATTRIBUTE, VOCABULARY_LIMITS, vocabularyClass, vocabularyKey } from "@/modules/shared/vocabulary-mark";
import { HIDDEN_CHARACTER, OBJECT_CHARACTER, type VocabularyMatcher } from "@/modules/shared/vocabulary-match";

// Never inside: links, code, formulas, mentions, and what other parts of
// the app draw into the document (boards, metrics, embeds, plugins …).
const HIDDEN = "a, code, kbd, samp";
const SKIP = [
  "pre, button, input, select, textarea, svg, math, script, style, iframe, video, audio, canvas, [aria-hidden='true'], .sr-only, .katex",
  "[data-math], [data-mention], [data-citation], [data-date-chip], [data-tag], [data-mermaid], [data-drawio], [data-metric], [data-query-block], [data-whiteboard], [data-ink-block], [data-function-plot], [data-flow-diagram]",
  "[data-toc-block], [data-sub-pages], [data-recent-pages], [data-page-embed], [data-plugin], [data-workflow-button], [data-bibliography], [data-consent-embed], [data-nextcloud-embed], [data-link-card], [data-linked-database], [data-office-file], [data-sheet-file], [data-html-file], [data-pdf], [data-occlusion], .public-embed, .linked-database, .link-card",
].join(", ");
const INLINE = new Set(["A", "ABBR", "B", "BDI", "CODE", "DEL", "EM", "I", "INS", "KBD", "MARK", "S", "SAMP", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "U", "FONT"]);

type Run = { text: string; nodes: { node: Text; at: number }[] };
// The text of each block, its links and code as characters no term has.
function runs(root: HTMLElement): Run[] {
  const { Text, Element } = root.ownerDocument.defaultView ?? globalThis;
  const out: Run[] = [];
  let run: Run = { text: "", nodes: [] };
  const end = () => {
    if (run.nodes.length) out.push(run);
    run = { text: "", nodes: [] };
  };
  const walk = (parent: ParentNode) => {
    for (const child of parent.childNodes) {
      if (child instanceof Text) {
        if (!child.data) continue;
        run.nodes.push({ node: child, at: run.text.length });
        run.text += child.data;
      } else if (child instanceof Element) {
        const el = child;
        const inline = INLINE.has(el.tagName);
        if (el.matches(HIDDEN)) run.text += HIDDEN_CHARACTER;
        else if (el.matches(SKIP)) {
          if (inline) run.text += OBJECT_CHARACTER;
          else end();
        } else if (inline) walk(el);
        else {
          // <br> and pictures separate words; blocks end the run.
          end();
          walk(el);
          end();
        }
      }
    }
  };
  walk(root);
  end();
  return out;
}

export function decorateVocabulary(root: HTMLElement, matcher: VocabularyMatcher, skip?: string): () => void {
  // Presentations stay calm, and the card explaining a term marks nothing.
  if (root.closest(".presentation-document, .presenter-notes-text, .vocabulary-preview")) return () => {};
  const marks: HTMLElement[] = [];
  const reachable = new Set<string>();
  let room: number = VOCABULARY_LIMITS.marks;
  for (const { text, nodes } of runs(root)) {
    if (room <= 0) break;
    const found = matcher.find(text, { skip, max: room });
    room -= found.length;
    // From the back, so earlier places in a text node stay right.
    for (let i = found.length - 1; i >= 0; i--) {
      const { from, to, list, term } = found[i];
      for (let n = nodes.length - 1; n >= 0; n--) {
        const { node, at } = nodes[n];
        const start = Math.max(from, at) - at,
          stop = Math.min(to, at + node.data.length) - at;
        if (start >= stop) continue;
        const part = start > 0 ? node.splitText(start) : node;
        if (stop - start < part.data.length) part.splitText(stop - start);
        const mark = root.ownerDocument.createElement("span");
        mark.className = vocabularyClass(list.style, term.color ?? list.color);
        mark.setAttribute(VOCABULARY_ATTRIBUTE, vocabularyKey(list.id, term.id));
        part.replaceWith(mark);
        mark.append(part);
        marks.push(mark);
      }
    }
  }
  // The first place of each term is reached with the keyboard.
  for (const mark of root.querySelectorAll<HTMLElement>(`[${VOCABULARY_ATTRIBUTE}]`)) {
    const key = mark.getAttribute(VOCABULARY_ATTRIBUTE)!;
    if (reachable.has(key)) continue;
    reachable.add(key);
    mark.tabIndex = 0;
    mark.setAttribute("role", "button");
    mark.setAttribute("aria-haspopup", "dialog");
  }
  return () => {
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      mark.replaceWith(...mark.childNodes);
      parent.normalize();
    }
  };
}
