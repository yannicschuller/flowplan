"use client";
// Vocabularies in the app (#1799, lib/vocabulary.ts): the card that explains
// a marked term, and "Zum Vokabular hinzufügen". Mounted once, only in a
// workspace with a vocabulary the person may read.
//
// The card opens like the previews of links (components/link-preview.tsx):
// hovering a mark or a link to its record, reaching it with the keyboard or tapping it. It can be
// entered – its links are clickable and a long explanation scrolls – and
// goes with a press elsewhere, Escape, typing or leaving the page. The
// explanation is asked for then (GET /api/vocabulary/{database}/{record})
// and drawn by the app's read-only document.
import dynamic from "next/dynamic";
import { loadView } from "./load-view";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowSquareOut, BookOpenText } from "@phosphor-icons/react";
import { openFromCard } from "@/lib/open-place";
import { inAppPageHash, pageLocationHash } from "@/lib/page-location";
import { VOCABULARY_ATTRIBUTE, type VocabularyExplanation } from "@/lib/vocabulary-mark";
import { useT } from "./i18n";
import { InlineText } from "./inline-text";
import { layerHost } from "./layer-host";
import { safeInsets } from "./safe-area";
import { api } from "./ui";
import { ADD_TERM_EVENT, knownTerm, linkedTerm, openTerm, subscribeVocabulary, type AddTerm } from "./vocabulary-store";
import { useBackLayer } from "./use-back-layer";

const ReadOnlyDocument = dynamic(() => loadView(() => import("./read-only-document").then((m) => m.ReadOnlyDocument)), { ssr: false });
const VocabularyAdd = dynamic(() => loadView(() => import("./vocabulary-add").then((m) => m.VocabularyAdd)), { ssr: false });

type Shown = { target: HTMLElement; key: string; data: VocabularyExplanation | null; error?: string };
const MARK = `[${VOCABULARY_ATTRIBUTE}]`;
const OPEN_AFTER = 350;
const CLOSE_AFTER = 200;
const KEEP = 60_000;

export function VocabularyHost() {
  const [term, setTerm] = useState<AddTerm | null>(null);
  const [used, setUsed] = useState(false);
  useEffect(() => {
    const add = (event: Event) => {
      const { text, space } = (event as CustomEvent<Partial<AddTerm> | null>).detail ?? {};
      if (typeof text !== "string" || !text) return;
      const there = knownTerm(text, space);
      if (there) return openTerm(there.list.id, there.term.id);
      setUsed(true);
      setTerm({ text, space });
    };
    window.addEventListener(ADD_TERM_EVENT, add);
    return () => window.removeEventListener(ADD_TERM_EVENT, add);
  }, []);
  return (
    <>
      <VocabularyCard />
      {used && <VocabularyAdd term={term} onClose={() => setTerm(null)} />}
    </>
  );
}

function VocabularyCard() {
  const t = useT();
  const [shown, setShown] = useState<Shown | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLElement | null>(null);
  const cache = useRef(new Map<string, { at: number; data: VocabularyExplanation }>());
  const close = useRef<() => void>(() => {});
  useBackLayer(!!shown, () => close.current());
  useEffect(() => {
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
        const linked = target.matches(MARK) ? null : linkedTerm(target);
        const key = linked ? `${linked.pageId}:${linked.rowId}` : target.getAttribute(VOCABULARY_ATTRIBUTE) || "";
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
          if (current.current === target) setShown({ target, key, data: null, error: (e as Error).message });
        }
      }, delay);
    };
    const markOf = (node: EventTarget | null) => {
      const mark = (node as Element | null)?.closest?.<HTMLElement>(MARK) ?? null;
      return mark && !mark.closest(".vocabulary-preview") ? mark : null;
    };
    // A link to a term's record, a relation's for example (#2146): pointing
    // at it or reaching it with Tab explains it, a click and Enter open it.
    const termOf = (node: EventTarget | null) => {
      const mark = markOf(node);
      if (mark) return mark;
      const link = (node as Element | null)?.closest?.<HTMLElement>('a[href*="#page="], [data-page-preview^="#page="]') ?? null;
      return link && !link.closest('.sidebar, .link-preview, [aria-current="page"]') && linkedTerm(link) ? link : null;
    };
    const inCard = (node: EventTarget | null) => !!card.current && node instanceof Node && card.current.contains(node);
    const over = (event: PointerEvent) => {
      // Not while selecting or dragging, and touch taps instead.
      if (event.pointerType === "touch" || event.buttons) return;
      if (inCard(event.target)) return stay();
      const mark = termOf(event.target);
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
      const mark = termOf(event.target);
      // Reached with the keyboard, not by a click.
      if (mark && mark === event.target && mark.matches(":focus-visible")) return show(mark, OPEN_AFTER);
      // The editor around the term taking the focus (the first tap into it)
      // leaves the card open.
      if (current.current && !inCard(event.target) && !(event.target as Node).contains(current.current)) hide();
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
  useLayoutEffect(() => {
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
  // "Open record" and the explanation's links to pages and records open here,
  // in the frame the term stands in: their stored target="_blank" would open
  // a new tab, in the desktop app a new window (#1876). The page-wide handler
  // (components/link-preview.tsx) leaves the cards alone. Other links keep
  // their new tab.
  const follow = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button > 1) return;
    const link = (event.target as Element).closest?.("a[href]");
    const hash = link && inAppPageHash(link.getAttribute("href") || "", location.href);
    if (!hash || !openFromCard(event, hash, target)) return;
    event.preventDefault();
    close.current();
  };
  return createPortal(
    <div ref={card} className="link-preview vocabulary-preview" role="dialog" aria-label={title} tabIndex={-1} data-layer="" data-term={rowId} onClick={follow} onAuxClick={follow}>
      <div className="vocabulary-preview-body">
        <div className="vocabulary-preview-head">
          <strong>{title}</strong>
          {!!data?.aliases.length && <small>{data.aliases.join(" · ")}</small>}
        </div>
        {error ? (
          <p className="muted">{error}</p>
        ) : !data ? (
          <p className="muted">{t("Erklärung wird geladen …", "Loading the explanation …")}</p>
        ) : data.html ? (
          <ReadOnlyDocument html={data.html} className="vocabulary-preview-text" pageId={pageId} rowId={rowId} title={title} />
        ) : data.text ? (
          <div className="vocabulary-preview-text"><InlineText value={data.text} /></div>
        ) : (
          <p className="muted">{t("Noch keine Erklärung.", "No explanation yet.")}</p>
        )}
        <div className="vocabulary-preview-foot">
          <a href={href}>
            <ArrowSquareOut size={14} aria-hidden /> {data?.truncated ? t("Weiterlesen im Eintrag", "Read on in the record") : t("Eintrag öffnen", "Open record")}
          </a>
          {data?.vocabulary && (
            <small>
              <BookOpenText size={13} aria-hidden /> <span>{data.vocabulary}</span>
            </small>
          )}
        </div>
      </div>
    </div>,
    layerHost(target),
  );
}
