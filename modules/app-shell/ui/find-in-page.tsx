"use client";
// Find on the page (⌘F / Ctrl+F, the keymap's "find"): a small bar that
// marks every match of the open screen and walks through them – also where
// there is no find of the browser (the desktop app, the apps with a
// keyboard). Matches are painted with the CSS Custom Highlight API, so the
// document (and the editor's DOM) stays untouched; without it the current
// match is only scrolled to. The text follows changes while the bar is open.
import { elementOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useEffectEvent, useRef, useState } from "react";
import { CaretDown, CaretUp, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { isFolded, unfoldElement } from "@/modules/ui/heading-folds";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";

const MAX = 2000;
const SKIP = "script, style, noscript, textarea, input, select, .find-bar, [aria-hidden='true'], [hidden]";

const registry = () => (globalThis.CSS)?.highlights;
const Highlight = () => (globalThis).Highlight;

// Where to look: the open screen, not the sidebar or the bars around it.
function findRoot() {
  return document.querySelector<HTMLElement>(".app-shell .main") || document.body;
}

// Every match of `query` (case-insensitive) in the visible text below `root`.
export function findRanges(root: Node, query: string): Range[] {
  const needle = query.toLocaleLowerCase();
  if (!needle) return [];
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || parent.closest(SKIP)) return NodeFilter.FILTER_REJECT;
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  // A vocabulary's mark (#1799) cuts a text in pieces: they are searched as
  // the one text they are, so a match may begin or end inside a term.
  const outer = (node: Node) => node.parentElement?.closest("[data-vocabulary]") ?? node;
  let pieces: { node: Node; at: number }[] = [];
  let whole = "";
  const search = () => {
    // The place in the pieces: a start in the later one, an end in the earlier.
    const place = (offset: number, end: boolean) => {
      let i = pieces.length - 1;
      while (i > 0 && (end ? pieces[i].at >= offset : pieces[i].at > offset)) i--;
      return { node: pieces[i].node, offset: offset - pieces[i].at };
    };
    const text = whole.toLocaleLowerCase();
    for (let at = text.indexOf(needle); at >= 0 && ranges.length < MAX; at = text.indexOf(needle, at + needle.length)) {
      const from = place(at, false),
        to = place(at + needle.length, true);
      const range = document.createRange();
      range.setStart(from.node, from.offset);
      range.setEnd(to.node, to.offset);
      ranges.push(range);
    }
    pieces = [];
    whole = "";
  };
  for (let node = walker.nextNode(); node && ranges.length < MAX; node = walker.nextNode()) {
    const parent = node.parentElement!;
    // Text in a folded section counts: going to the match unfolds it.
    if (typeof parent.checkVisibility === "function" && !parent.checkVisibility() && !isFolded(parent)) continue;
    const before = pieces[pieces.length - 1]?.node;
    if (before) {
      const a = outer(before),
        b = outer(node);
      if (a !== b && !((a !== before || b !== node) && a.nextSibling === b)) search();
    }
    pieces.push({ node, at: whole.length });
    whole += node.nodeValue || "";
  }
  if (pieces.length) search();
  return ranges;
}

function paint(ranges: Range[], current: number) {
  const highlights = registry();
  const Make = Highlight();
  if (!highlights || !Make) return;
  highlights.set("find-match", new Make(...ranges.filter((_, i) => i !== current)));
  if (ranges[current]) highlights.set("find-current", new Make(ranges[current]));
  else highlights.delete("find-current");
}
function clearPaint() {
  registry()?.delete("find-match");
  registry()?.delete("find-current");
}

// The bottom edge of the top bar, published on the shell as --topbar-bottom
// (#706): banners above the bar (demo, announcements, offline) push it
// down, and the find bar sits right below it.
function trackTopbar() {
  const bar = document.querySelector<HTMLElement>(".app-shell .topbar");
  const shell = bar?.closest<HTMLElement>(".app-shell");
  if (!bar || !shell) return () => {};
  const update = () => {
    const bottom = bar.getClientRects().length ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : 0;
    shell.style.setProperty("--topbar-bottom", `${bottom}px`);
  };
  update();
  const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
  resize?.observe(bar);
  if (bar.parentElement) resize?.observe(bar.parentElement);
  // A banner closed or shown moves the bar without resizing it.
  const changes = new MutationObserver(update);
  if (bar.parentElement) changes.observe(bar.parentElement, { childList: true });
  window.addEventListener("resize", update);
  return () => {
    resize?.disconnect();
    changes.disconnect();
    window.removeEventListener("resize", update);
    shell.style.removeProperty("--topbar-bottom");
  };
}

function scrollTo(range: Range | undefined) {
  const element = range?.startContainer.parentElement;
  if (!element) return;
  unfoldElement(element);
  const box = range!.getBoundingClientRect();
  // Only when it is not already comfortably in view.
  if (box.top < 80 || box.bottom > window.innerHeight - 80 || box.height === 0)
    element.scrollIntoView({ block: "center", behavior: "instant" });
}

export function FindInPage({ open, onClose, focusKey }: { open: boolean; onClose: () => void; focusKey: number }) {
  const keyHints = useKeyboardHints();
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [ranges, setRanges] = useState<Range[]>([]);
  const [current, setCurrent] = useState(0);
  const search = useEffectEvent((keepPosition: boolean, text = query) => {
    const found = findRanges(findRoot(), text.trim());
    // The match one is at stays the current one, also when matches before
    // it came or went (a long table draws other rows as it scrolls, #1417).
    const was = keepPosition ? ranges[current] : undefined;
    const same = was ? found.findIndex((r) => r.startContainer === was.startContainer && r.startOffset === was.startOffset) : -1;
    setRanges(found);
    setCurrent((c) => (same >= 0 ? same : keepPosition && c < found.length ? c : 0));
    return found;
  });
  const focusInput = useEffectEvent((request: number) => {
    if (!open || request !== focusKey) return;
    input.current?.focus();
    input.current?.select();
  });

  // Opening (and ⌘F again): the selected text, if short, becomes the query.
  useSubscription(() => {
    if (!open) return () => {};
    const selected = window.getSelection()?.toString().trim() || "";
    if (selected && selected.length <= 100 && !selected.includes("\n")) setQuery(selected);
    const frame = requestAnimationFrame(() => focusInput(focusKey));
    return () => cancelAnimationFrame(frame);
  }, [open, focusKey]);

  // A new query searches afresh (briefly debounced while typing).
  useSubscription(() => {
    if (!open) return () => {};
    const timer = window.setTimeout(() => scrollTo(search(false, query)[0]), 120);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  // The page changes underneath (typing, loading, another page): search again.
  useSubscription(() => {
    if (!open) return () => {};
    let timer = 0;
    const observer = new MutationObserver((records) => {
      if (records.every((r) => elementOf(r.target)?.closest(".find-bar"))) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => search(true), 250);
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [open]);

  useSubscription(() => (open ? trackTopbar() : () => {}), [open]);

  useSubscription(() => {
    if (open) paint(ranges, current);
    else clearPaint();
    return clearPaint;
  }, [open, ranges, current]);

  if (!open) return null;
  const step = (by: number) => {
    if (!ranges.length) return;
    const next = (current + by + ranges.length) % ranges.length;
    setCurrent(next);
    scrollTo(ranges[next]);
  };
  const count = !query.trim()
    ? ""
    : ranges.length
      ? `${current + 1}/${ranges.length >= MAX ? `${MAX}+` : ranges.length}`
      : t("Keine Treffer", "No matches");
  return (
    <div className="find-bar" role="search" aria-label={t("Auf der Seite suchen", "Find on page")}>
      <input
        ref={input}
        type="search"
        value={query}
        placeholder={t("Auf der Seite suchen", "Find on page")}
        aria-label={t("Auf der Seite suchen", "Find on page")}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <span className="find-count min-w-fixed-54 p-[0_theme(--spacing-fixed-4)] text-muted-foreground [font-size:var(--text-sm)] [font-variant-numeric:tabular-nums] text-right whitespace-nowrap" aria-live="polite">
        {count}
      </span>
      <button type="button" className="icon-button" disabled={ranges.length < 2} aria-label={t("Vorheriger Treffer", "Previous match")} title={t("Vorheriger Treffer", "Previous match") + keyHints.suffix("Shift+Enter")} onClick={() => step(-1)}>
        <CaretUp size={14} />
      </button>
      <button type="button" className="icon-button" disabled={ranges.length < 2} aria-label={t("Nächster Treffer", "Next match")} title={t("Nächster Treffer", "Next match") + keyHints.suffix("Enter")} onClick={() => step(1)}>
        <CaretDown size={14} />
      </button>
      <button type="button" className="icon-button" aria-label={t("Suche schließen", "Close find")} title={t("Schließen", "Close") + keyHints.suffix("Escape")} onClick={onClose}>
        <X size={14} />
      </button>
    </div>
  );
}
