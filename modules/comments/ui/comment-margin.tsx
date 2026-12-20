"use client";
// The margin beside the text with its open text comments (#387), like the
// comments of a word processor: every thread a compact card at the height of
// its passage (the first message, its author, the number of replies); the
// active one expanded in place – replies, reactions, the reply field,
// "resolve" (modules/comments/ui/inline-comment-thread.tsx) – and aligned with its
// passage, the others pushed out of its way (modules/comments/comment-margin-layout.ts).
// A new comment's form stands at its passage as well. Loaded only when a
// document has open text comments and the margin is shown; the state stays
// in modules/comments/ui/inline-comments.tsx.
//
// Places: the passages' highlights (data-comment-thread, from
// modules/comments/inline-comment-plugin.ts) are measured against the top of the editor,
// the cards placed with --card-top (CSSOM, as the table of contents does;
// no style attributes). The margin sits after the document in the editor's
// wrapper, in the room its padding keeps free on the right (app/comment-
// margin.css); measured again when the text, its images, the cards or the
// window change size.
import { useSubscription, useLayoutSync } from "@/modules/ui/ui/effects";
import { useEffectEvent, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import { CaretUp } from "@phosphor-icons/react";
import type { InlineThread } from "@/modules/document-model/inline-comment-types";
import { layoutMarginCards, marginExtent, type MarginItem } from "@/modules/comments/comment-margin-layout";
import { commentMarkSelector } from "@/modules/comments/inline-comment-plugin";
import { prefersReducedMotion } from "@/modules/ui/motion";
import { commentColorOf } from "@/modules/document-model/comment-colors";
import { useT } from "@/modules/i18n/ui/i18n";
import { Avatar } from "@/modules/ui/ui/ui";
import { cn } from "@/modules/ui/cn";
import { COMPACT_FIRST_ACTIONS, outsideCard } from "./comment-parts";

const GAP = 8;
function whenFontsReady(place: () => void) {
  document.fonts?.ready.then(place).catch((error) => {
    throw error;
  });
}
// A card: placed by script (--card-top), shown once placed; the open one
// lifts above the others with its thread.
const CARD = cn(
  "comment-margin-card invisible absolute top-0 left-0 w-full translate-y-[var(--card-top,0rem)] rounded-md border border-border bg-background text-md leading-body",
  "[&[data-placed]:not([data-hidden])]:visible [&[data-placed]:not([data-hidden])]:[transition:translate_var(--motion-base,0.2s)_var(--ease-standard,ease)] motion-reduce:[&[data-placed]:not([data-hidden])]:[transition:none]",
  COMPACT_FIRST_ACTIONS,
);
const CARD_OPEN = "active z-2 border-comment-line px-3 pt-2.5 pb-3 shadow-raised";

export default function CommentMargin({
  editor,
  threads,
  active,
  draft,
  reveal,
  onActivate,
  renderThread,
  renderDraft,
}: {
  editor: Editor;
  // The open threads whose passage is in the document, in the order of
  // their passages.
  threads: InlineThread[];
  active: string | null;
  // The new comment: its highlight's id (the thread it will become) and
  // how many of `threads` come before it.
  draft: { id: string; index: number; color?: string } | null;
  // Scroll to this card's passage (a link to the thread, the panel's list).
  reveal: { id: string; n: number } | null;
  onActivate: (id: string | null) => void;
  renderThread: (thread: InlineThread) => ReactNode;
  renderDraft: () => ReactNode;
}) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const [placedDraft, setPlacedDraft] = useState<string | null>(null);
  const deactivate = useEffectEvent(() => onActivate(null));
  const ids = [...threads.map((thread) => thread.id), ...(draft ? [draft.id] : [])];
  const key = ids.join(",");

  const place = useEffectEvent((target = editor, draftId = draft?.id, activeId = active) => {
    const margin = root.current;
    if (!margin || target.isDestroyed) return;
    const dom = target.view.dom,
      base = dom.getBoundingClientRect().top,
      offset = base - margin.getBoundingClientRect().top;
    const items: MarginItem[] = [];
    const cards = new Map<string, HTMLElement>();
    for (const card of margin.querySelectorAll<HTMLElement>(":scope > [data-margin-card]")) {
      const id = card.dataset.marginCard!;
      let top = Infinity;
      for (const mark of dom.querySelectorAll<HTMLElement>(commentMarkSelector(id)))
        for (const rect of mark.getClientRects()) if (rect.height || rect.width) top = Math.min(top, rect.top);
      // A passage in a folded section, or not drawn yet: no card.
      card.toggleAttribute("data-hidden", top === Infinity);
      if (top === Infinity) continue;
      cards.set(id, card);
      items.push({ id, anchor: top - base, height: card.offsetHeight });
    }
    const focus = draftId || activeId;
    const placements = layoutMarginCards(items, { gap: GAP, active: focus, top: 0 });
    for (const p of placements) {
      const card = cards.get(p.id)!;
      card.style.setProperty("--card-top", `${Math.round(p.top + offset)}px`);
      if (!card.hasAttribute("data-placed")) {
        // Its first place without sliding there: the style is settled
        // before the card shows (and from then on moves smoothly).
        card.getBoundingClientRect();
        card.toggleAttribute("data-placed", true);
        // The composer focuses on mount. A hidden card cannot take focus
        // while the editor is still adding the new passage's highlight.
        if (p.id === draftId) setPlacedDraft(p.id);
      }
    }
    // The cards below the document's end keep the room they need.
    margin.style.setProperty("--margin-extent", `${Math.max(0, Math.ceil(marginExtent(items, placements) + offset))}px`);
  });
  useLayoutSync(() => {
    if (key) place(editor, draft?.id, active);
    else root.current?.style.removeProperty("--margin-extent");
  }, [key, editor, draft?.id, active]);
  useSubscription(() => {
    if (!key) return () => {};
    const again = () => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => place());
    };
    const dom = editor.view.dom;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again);
    observer?.observe(dom);
    if (root.current) for (const card of root.current.querySelectorAll(":scope > [data-margin-card]")) observer?.observe(card);
    if (root.current?.parentElement) observer?.observe(root.current.parentElement);
    editor.on("transaction", again);
    // Images and embeds that finish loading move the text below them;
    // a scrolled block inside the text moves its passages.
    dom.addEventListener("load", again, true);
    dom.addEventListener("scroll", again, true);
    window.addEventListener("resize", again);
    whenFontsReady(again);
    return () => {
      cancelAnimationFrame(frame.current);
      observer?.disconnect();
      editor.off("transaction", again);
      dom.removeEventListener("load", again, true);
      dom.removeEventListener("scroll", again, true);
      window.removeEventListener("resize", again);
    };
  }, [editor, key]);

  // Clicking elsewhere in the page, or Escape in a card, closes the active
  // card again (a highlight opens its own; dialogs such as the emoji picker
  // belong to the card).
  useSubscription(() => {
    if (!active) return () => {};
    const down = (event: PointerEvent) => {
      const target = (event.target instanceof Element ? event.target : null);
      if (!target?.closest || !root.current || !outsideCard(root.current, target)) return;
      deactivate();
    };
    // Escape with the focus in the card or nowhere (a sent reply's button
    // is disabled and gives the focus up).
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const focus = document.activeElement;
      if (focus && focus !== document.body && !root.current?.contains(focus)) return;
      event.preventDefault();
      deactivate();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key);
    };
  }, [active]);

  useSubscription(() => {
    if (!reveal) return () => {};
    const go = requestAnimationFrame(() => {
      const mark = editor.view.dom.querySelector<HTMLElement>(commentMarkSelector(reveal.id));
      mark?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(go);
  }, [reveal, editor]);

  const draftCard = draft && (
    <section key={`draft:${draft.id}`} data-margin-card={draft.id} data-comment-color={commentColorOf(draft.color)} className={cn(CARD, CARD_OPEN)} aria-label={t("Neuer Textkommentar", "New text comment")}>
      {placedDraft === draft.id && renderDraft()}
    </section>
  );
  return (
    <div ref={root} className="comment-margin relative ml-[calc(100%+3rem)] h-[var(--margin-extent,0rem)] w-61" role="region" aria-label={t("Textkommentare am Rand", "Text comments in the margin")}>
      {draft && draft.index <= 0 && draftCard}
      {threads.map((thread, index) => {
        const open = thread.id === active && !draft;
        const first = thread.messages[0];
        const before = draft && draft.index === index && index > 0 ? draftCard : null;
        const replies = Math.max(0, thread.messageCount - 1);
        return [
          before,
          <section
            key={thread.id}
            data-margin-card={thread.id}
            data-comment-color={commentColorOf(thread.color)}
            className={cn(CARD, open ? CARD_OPEN : "[&:hover]:border-comment-line")}
            aria-label={t(`Textkommentar von ${first?.name || "?"}`, `Text comment by ${first?.name || "?"}`)}
            // Before the comment fields see it (their editor takes Escape);
            // an open list of people to mention closes first, and an open
            // reply field (data-own-escape, #1332) before the card.
            onKeyDownCapture={
              open
                ? (e) => {
                    if (e.key !== "Escape" || e.defaultPrevented || e.target instanceof Element && e.target.closest('[aria-expanded="true"], [data-own-escape]')) return;
                    e.preventDefault();
                    e.stopPropagation();
                    onActivate(null);
                  }
                : undefined
            }
          >
            {open ? (
              <>
                <button type="button" className="icon-button absolute top-1.5 right-1.5 size-6.5 text-muted-foreground" aria-label={t("Kommentar zuklappen", "Collapse comment")} title={t("Kommentar zuklappen", "Collapse comment")} onClick={() => onActivate(null)}>
                  <CaretUp size={14} />
                </button>
                {renderThread(thread)}
              </>
            ) : (
              <button type="button" className="display-grid w-full gap-1 rounded-[inherit] px-3 py-2.5 text-left [font-size:inherit] text-foreground" aria-expanded={false} onClick={() => onActivate(thread.id)}>
                <span className="comment-margin-author flex min-w-0 items-center gap-1.5">
                  <Avatar name={first?.name || "?"} small />
                  <strong className="truncate text-sm-plus font-semibold">{first?.name}</strong>
                </span>
                <span className="comment-margin-text line-clamp-3 wrap-anywhere text-secondary-text">{first && !first.deleted ? first.body : t("Kommentar gelöscht", "Comment deleted")}</span>
                {replies > 0 && (
                  <small className="text-sm text-muted-foreground">{replies === 1 ? t("1 Antwort", "1 reply") : t(`${replies} Antworten`, `${replies} replies`)}</small>
                )}
              </button>
            )}
          </section>,
        ];
      })}
      {draft && draft.index >= threads.length && threads.length > 0 && draftCard}
    </div>
  );
}
