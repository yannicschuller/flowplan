"use client";
// Vocabularies in the app (#1799, modules/document-model/vocabulary.ts): the card that explains
// a marked term, and "Zum Vokabular hinzufügen". Mounted once, only in a
// workspace with a vocabulary the person may read.
//
// The card opens like the previews of links (modules/documents/ui/link-preview.tsx):
// hovering a mark, reaching it with the keyboard or tapping it. It can be
// entered – its links are clickable and a long explanation scrolls – and
// goes with a press elsewhere, Escape, typing or leaving the page. The
// explanation is asked for then (GET /api/vocabulary/{database}/{record})
// and drawn by the app's read-only document.
import dynamic from "@/modules/ui/ui/lazy-view";
import { useCallback, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { ArrowSquareOut, BookOpenText } from "@phosphor-icons/react";
import { z } from "zod";
import { errorMessage } from "@/modules/platform/error-message";
import { elementOf, nodeOf } from "@/modules/ui/dom-target";
import { openModeOf, requestOpen } from "@/modules/settings-kit/open-place";
import { pageLocationHash } from "@/modules/ui/page-location";
import { VOCABULARY_ATTRIBUTE, type VocabularyExplanation } from "@/modules/shared/vocabulary-mark";
import { useT } from "@/modules/i18n/ui/i18n";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { InlineText } from "@/modules/ui/ui/inline-text";
import { layerHost } from "@/modules/ui/ui/layer-host";
import { safeInsets } from "@/modules/ui/ui/safe-area";
import { api } from "@/modules/ui/ui/ui";
import { ADD_TERM_EVENT, knownTerm, openTerm, subscribeVocabulary } from "./vocabulary-store";

const VocabularyAdd = dynamic(() => import("./vocabulary-add").then((m) => m.VocabularyAdd), { ssr: false });

type Shown = { target: HTMLElement; key: string; data: VocabularyExplanation | null; error?: string };
const MARK = `[${VOCABULARY_ATTRIBUTE}]`;
const OPEN_AFTER = 350;
const CLOSE_AFTER = 200;
const KEEP = 60_000;
const askedTerm = z.object({ text: z.string() });

// The app's read-only document, given by the shell: the documents show marks of
// vocabularies themselves.
type DocumentView = ComponentType<{ html: string; className?: string; pageId?: string; rowId?: string; title?: string }>;

export function VocabularyHost({ Document }: { Document: DocumentView }) {
  const [term, setTerm] = useState<string | null>(null);
  const [used, setUsed] = useState(false);
  useWindowListener(ADD_TERM_EVENT, (event) => {
    const text = event instanceof CustomEvent ? askedTerm.safeParse(event.detail).data?.text : undefined;
    if (!text) return;
    const there = knownTerm(text);
    if (there) return openTerm(there.list.id, there.term.id);
    setUsed(true);
    setTerm(text);
  });
  return (
    <>
      <VocabularyCard Document={Document} />
      {used && <VocabularyAdd term={term} onClose={() => setTerm(null)} />}
    </>
  );
}

function VocabularyCard({ Document }: { Document: DocumentView }) {
  const t = useT();
  const [shown, setShown] = useState<Shown | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLElement | null>(null);
  const cache = useRef(new Map<string, { at: number; data: VocabularyExplanation }>());
  const close = useRef<() => void>(() => {});
  useSubscription(() => {
    let opening: ReturnType<typeof setTimeout> | null = null;
    let closing: ReturnType<typeof setTimeout> | null = null;
    let press: { target: HTMLElement; x: number; y: number; at: number } | null = null;
    const stay = () => {
      if (closing) clearTimeout(closing);
      closing = null;
    };
    const hide = () => {
      if (opening) clearTimeout(opening);
      opening = null;
      stay();
      current.current = null;
      setShown(null);
    };
    close.current = hide;
    const show = (target: HTMLElement, delay: number) => {
      stay();
      if (current.current === target) return;
      if (opening) clearTimeout(opening);
      current.current = target;
      setShown(null);
      opening = setTimeout(async () => {
        opening = null;
        const key = target.getAttribute(VOCABULARY_ATTRIBUTE) || "";
        const [pageId, rowId] = key.split(":");
        if (!target.isConnected || !pageId || !rowId) return hide();
        const known = cache.current.get(key);
        const fresh = known && Date.now() - known.at < KEEP;
        setShown({ target, key, data: known?.data ?? null });
        if (fresh) return;
        try {
          const data = await api<VocabularyExplanation>(`/api/vocabulary/${pageId}/${rowId}`);
          cache.current.set(key, { at: Date.now(), data });
          if (current.current === target) setShown({ target, key, data });
        } catch (e) {
          cache.current.delete(key);
          if (current.current === target) setShown({ target, key, data: null, error: errorMessage(e) });
        }
      }, delay);
    };
    const markOf = (node: EventTarget | null) => {
      const mark = elementOf(node)?.closest<HTMLElement>(MARK) ?? null;
      return mark && !mark.closest(".vocabulary-preview") ? mark : null;
    };
    const inCard = (node: EventTarget | null) => !!card.current && node instanceof Node && card.current.contains(node);
    const over = (event: PointerEvent) => {
      // Not while selecting or dragging, and touch taps instead.
      if (event.pointerType === "touch" || event.buttons) return;
      if (inCard(event.target)) return stay();
      const mark = markOf(event.target);
      if (mark) return show(mark, OPEN_AFTER);
      if (current.current && !closing) closing = setTimeout(hide, CLOSE_AFTER);
    };
    const down = (event: PointerEvent) => {
      const mark = markOf(event.target);
      press = event.pointerType === "touch" && mark ? { target: mark, x: event.clientX, y: event.clientY, at: event.timeStamp } : null;
      if (!inCard(event.target) && !(press && press.target === current.current)) hide();
    };
    const up = (event: PointerEvent) => {
      const at = press;
      press = null;
      if (!at || event.pointerType !== "touch" || event.timeStamp - at.at > 500 || Math.hypot(event.clientX - at.x, event.clientY - at.y) > 10) return;
      show(at.target, 0);
    };
    const cancel = () => (press = null);
    const focus = (event: FocusEvent) => {
      const mark = markOf(event.target);
      // Reached with the keyboard, not by a click.
      if (mark && mark === event.target && mark.matches(":focus-visible")) return show(mark, OPEN_AFTER);
      // The editor around the term taking the focus (the first tap into it)
      // leaves the card open.
      if (current.current && !inCard(event.target) && !nodeOf(event.target)?.contains(current.current)) hide();
    };
    const key = (event: KeyboardEvent) => {
      const mark = markOf(event.target);
      if (mark && mark === event.target && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        if (current.current === mark && card.current) card.current.focus();
        else show(mark, 0);
        return;
      }
      if (!current.current) return;
      if (event.key === "Escape") {
        // Only the card, not the dialog around it.
        if (card.current) {
          event.stopImmediatePropagation();
          event.preventDefault();
          if (inCard(event.target)) current.current.focus?.();
        }
        hide();
      } else if (!inCard(event.target) && !["Tab", "Shift", "Control", "Alt", "Meta"].includes(event.key)) hide();
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", cancel, true);
    document.addEventListener("focusin", focus);
    document.addEventListener("keydown", key, true);
    window.addEventListener("hashchange", hide);
    // An explanation may have changed with the terms.
    const unsubscribe = subscribeVocabulary(() => cache.current.clear());
    return () => {
      hide();
      unsubscribe();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", cancel, true);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("hashchange", hide);
    };
  }, []);

  // Below the term, above it where there is more room; follows the page as
  // it scrolls and goes when the term does.
  const place = useCallback(() => {
    const box = card.current,
      target = current.current;
    if (!box || !target) return;
    const lines = target.getClientRects();
    const rect = lines[0];
    if (!target.isConnected || !rect || rect.bottom < 0 || rect.top > window.innerHeight) return close.current();
    const safe = safeInsets();
    const last = lines[lines.length - 1];
    const below = window.innerHeight - safe.bottom - last.bottom - 14,
      above = rect.top - safe.top - 14;
    const up = below < Math.min(box.scrollHeight, 220) && above > below;
    const room = Math.max(120, up ? above : below);
    const height = Math.min(box.scrollHeight + 2, room, 360);
    box.style.setProperty("--vocabulary-max", `${Math.round(Math.min(room, 360))}px`);
    box.style.setProperty("--vocabulary-top", `${Math.round(up ? rect.top - 6 - height : last.bottom + 6)}px`);
    box.style.setProperty("--vocabulary-left", `${Math.round(Math.max(8, Math.min(rect.left, window.innerWidth - box.offsetWidth - 8)))}px`);
  }, []);
  useLayoutSync(() => {
    const box = card.current;
    if (!shown || !box) return;
    place();
    const scrolled = (event: Event) => {
      if (!(event.target instanceof Node && box.contains(event.target))) place();
    };
    const observer = new ResizeObserver(place);
    observer.observe(box.firstElementChild ?? box);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", place);
    };
  }, [shown, place]);

  if (!shown) return null;
  const { data, error, target, key } = shown;
  const [pageId, rowId] = key.split(":");
  const href = `/${pageLocationHash({ pageId, rowId })}`;
  const title = data?.title || target.textContent || "";
  return createPortal(
    <div
      ref={card}
      className="link-preview vocabulary-preview pointer-events-auto top-(--vocabulary-top,0) left-(--vocabulary-left,0) block max-h-(--vocabulary-max,22.5rem) w-85 overflow-auto overscroll-contain rounded-(--radius-lg) p-0 text-start outline-none focus-visible:border-ring"
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      data-layer=""
      data-term={rowId}
    >
      <div className="display-grid gap-2 px-3.5 pt-3">
        <div className="display-grid gap-0.5">
          <strong className="block text-lg wrap-anywhere">{title}</strong>
          {!!data?.aliases.length && <small>{data.aliases.join(" · ")}</small>}
        </div>
        {error ? (
          <p className="muted">{error}</p>
        ) : !data ? (
          <p className="muted">{t("Erklärung wird geladen …", "Loading the explanation …")}</p>
        ) : data.html ? (
          <Document html={data.html} className="vocabulary-preview-text" pageId={pageId} rowId={rowId} title={title} />
        ) : data.text ? (
          <div className="vocabulary-preview-text"><InlineText value={data.text} /></div>
        ) : (
          <p className="muted">{t("Noch keine Erklärung.", "No explanation yet.")}</p>
        )}
        <div className="position-sticky bottom-0 -mx-3.5 flex items-center justify-between gap-3 border-t border-border bg-background px-3.5 py-2">
          <a
            href={href}
            className="inline-flex flex-none items-center gap-1.25 font-semibold text-primary no-underline hover:underline pointer-coarse:min-h-8"
            onClick={(event) => {
              event.preventDefault();
              close.current();
              // In the frame the term stands in; ⌘/Ctrl opens a tab.
              const hash = href.slice(1);
              const mode = openModeOf(event);
              if (mode !== "here") {
                if (!requestOpen(hash, mode, target)) window.open(href, "_blank", "noopener,noreferrer");
              } else if (!(target.closest(".split-pane") && requestOpen(hash, "here", target))) location.hash = hash;
            }}
          >
            <ArrowSquareOut size={14} aria-hidden /> {data?.truncated ? t("Weiterlesen im Eintrag", "Read on in the record") : t("Eintrag öffnen", "Open record")}
          </a>
          {data?.vocabulary && (
            <small className="inline-flex min-w-0 items-center gap-1">
              <BookOpenText size={13} aria-hidden /> <span className="truncate">{data.vocabulary}</span>
            </small>
          )}
        </div>
      </div>
    </div>,
    layerHost(target),
  );
}
