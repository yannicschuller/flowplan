"use client";
// A text comment's thread beside its passage where the margin has no room
// (#450): a narrow window, a record opened as a dialog, the page comments
// open beside the page. Clicking a highlight, a new comment (⌘⌥M, the text
// menu) or a link to the thread opens it here – with the replies, the reply
// field, reactions and "resolve" of modules/comments/ui/inline-comment-thread.tsx –
// instead of in the panel below the document. On phones (up to 600 px) a
// bottom sheet: the passage scrolls into view above it, and the sheet sits
// on the on-screen keyboard while the reply is typed.
// Loaded with the first popover; the state stays in
// modules/comments/ui/inline-comments.tsx.
//
// Placement: modules/document-model/comment-popover-layout.ts, from the passage's highlight
// (data-comment-thread, modules/comments/inline-comment-plugin.ts). The popover is
// position: fixed and placed with --popover-left/--popover-top (CSSOM, no
// style attributes), again on scrolling, resizing and every change of the
// text. It stays inside the editor's own tree – a record dialog keeps its
// focus and pointer events – and corrects for a containing block that is
// not the window (a transformed dialog).
import { useSubscription, useLayoutSync } from "@/modules/ui/ui/effects";
import { useEffectEvent, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import { X } from "@phosphor-icons/react";
import { COMMENT_SHEET_MAX_WIDTH, placeCommentPopover, placeFixed, unionBox, visibleViewport } from "@/modules/document-model/comment-popover-layout";
import { stopFollowing } from "@/modules/ui/scroll-follow";
import { addBackCloser } from "@/modules/settings-kit/app-back";
import { commentMarkSelector } from "@/modules/comments/inline-comment-plugin";
import { prefersReducedMotion } from "@/modules/ui/motion";
import { useMediaQuery } from "@/modules/ui/ui/use-media-query";
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { useSheetDrag } from "@/modules/ui/ui/sheet-drag";
import { SHEET_HANDLE } from "@/modules/ui/ui/sheet-drag-shared";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { COMPACT_FIRST_ACTIONS, outsideCard } from "./comment-parts";

const SHEET_MEDIA = `(max-width: ${COMMENT_SHEET_MAX_WIDTH}px)`;

// The popover beside the passage, placed with --popover-left/--popover-top;
// hidden until placed (data-side) and while its passage is out of sight
// (data-detached). Never printed.
const POPOVER =
  "comment-popover position-fixed top-[var(--popover-top,0rem)] left-[var(--popover-left,0rem)] z-60 flex max-h-[var(--popover-max-height,70vh)] w-[min(21.25rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-md border border-comment-line bg-background pt-2.5 pr-0.5 pb-0.5 pl-3 text-left text-md leading-[1.45] text-foreground shadow-raised print:hidden";
// On phones a bottom sheet on the keyboard (--sheet-bottom). cn drops the
// popover's leading for text-base, so the sheet repeats it. While "Tastatur
// ausblenden" floats above the keyboard the sheet keeps a strip free for it
// (#1354, modules/app-shell/ui/hide-keyboard-button.tsx).
const SHEET =
  "comment-popover-sheet top-auto right-0 bottom-[var(--sheet-bottom,0rem)] left-0 max-h-[min(60dvh,calc(var(--sheet-height,100dvh)-3.5rem))] w-auto rounded-t-[var(--sheet-radius)] rounded-b-none border-0 border-t border-border pt-0 pr-[calc(0.375rem+var(--safe-right,0rem))] pb-[calc(0.25rem+var(--safe-bottom,0rem))] [html.hide-keyboard-fab-shown_&]:pb-[calc(var(--control-touch)+var(--space-3))] pl-[calc(1rem+var(--safe-left,0rem))] text-base leading-[1.45] animate-sheet-in motion-reduce:[animation:none]";
// The sheet's grab handle, at the top while the thread scrolls; its bar is
// the shared .sheet-handle::before (app/mobile-ux.css).
const HANDLE =
  "position-sticky top-0 z-3 mt-0 mb-0 -ml-4 -mr-1.5 block h-4.5 flex-none cursor-grab touch-none bg-background";
// The thread scrolls; the close button stays in its corner.
const BODY = cn("comment-popover-body min-h-0 overflow-y-auto overscroll-contain pt-0 pr-2.5 pb-2.5 pl-0", COMPACT_FIRST_ACTIONS);
const SHEET_FIRST_ACTIONS = "[&>div:first-of-type]:min-h-10 [&>div:first-of-type]:pr-11";

function passageBox(editor: Editor, id: string) {
  const rects: DOMRect[] = [];
  for (const mark of editor.view.dom.querySelectorAll<HTMLElement>(commentMarkSelector(id)))
    rects.push(...mark.getClientRects());
  return unionBox(rects);
}

export default function CommentPopover({
  editor,
  id,
  color,
  label,
  onClose,
  dismissOnOutside = true,
  children,
}: {
  editor: Editor;
  // The thread (or the new comment's thread id) whose passage it belongs to.
  id: string;
  color: string;
  label: string;
  onClose: () => void;
  // Whether a click elsewhere closes it (the new comment's form stays).
  dismissOnOutside?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const root = useRef<HTMLElement>(null);
  const [element, setElement] = useState<HTMLElement | null>(null);
  const sheet = useMediaQuery(SHEET_MEDIA, "immediate");
  const close = useEffectEvent(onClose);
  const frame = useRef(0);

  const place = useEffectEvent((target = editor, threadId = id, asSheet = sheet) => {
    const el = root.current;
    if (!el || target.isDestroyed) return;
    const view = visibleViewport();
    if (asSheet) {
      stopFollowing(el);
      // On the keyboard: the sheet's bottom where the visible area ends.
      el.style.setProperty("--sheet-bottom", `${Math.max(0, Math.round(window.innerHeight - view.bottom))}px`);
      el.style.setProperty("--sheet-height", `${Math.round(view.bottom - view.top)}px`);
      return;
    }
    const passage = passageBox(target, threadId);
    el.toggleAttribute("data-detached", !passage);
    if (!passage) return;
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const p = placeCommentPopover({ passage, text: target.view.dom.getBoundingClientRect(), size, viewport: view });
    el.dataset.side = p.side;
    el.style.setProperty("--popover-max-height", `${Math.round(p.maxHeight)}px`);
    // From there it moves with the text while the page scrolls (#1189).
    placeFixed(el, p.left, p.top, target.view.dom);
  });
  useLayoutSync(() => {
    if (root.current) place(editor, id, sheet);
  }, [editor, id, sheet]);
  useLayoutSync(() => {
    const el = root.current;
    return () => stopFollowing(el);
  }, []);
  useSubscription(() => {
    const again = () => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => place());
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again);
    if (root.current) observer?.observe(root.current);
    observer?.observe(editor.view.dom);
    editor.on("transaction", again);
    window.addEventListener("scroll", again, true);
    window.addEventListener("resize", again);
    window.visualViewport?.addEventListener("resize", again);
    window.visualViewport?.addEventListener("scroll", again);
    return () => {
      cancelAnimationFrame(frame.current);
      observer?.disconnect();
      editor.off("transaction", again);
      window.removeEventListener("scroll", again, true);
      window.removeEventListener("resize", again);
      window.visualViewport?.removeEventListener("resize", again);
      window.visualViewport?.removeEventListener("scroll", again);
    };
  }, [editor]);

  // The open thread's passage more strongly (app/comment-margin.css); a
  // data attribute, as React owns the wrapper's classes.
  useSubscription(() => {
    const wrapper = editor.view.dom.closest<HTMLElement>(".editor-wrapper");
    if (!wrapper) return () => {};
    wrapper.dataset.commentPopover = "";
    return () => {
      delete wrapper.dataset.commentPopover;
    };
  }, [editor]);
  // Phones: the passage stays in sight above the sheet (its height as the
  // highlight's scroll margin, app/comment-margin.css).
  useSubscription(() => {
    const el = root.current;
    if (!sheet || !el) return () => {};
    const html = document.documentElement;
    let frame = 0,
      height = 0;
    const reveal = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Again when the sheet grows (the thread loads, a reply is added).
        if (Math.abs(el.offsetHeight - height) < 8) return;
        height = el.offsetHeight;
        html.style.setProperty("--comment-sheet-room", `${Math.round(height + 16)}px`);
        const mark = editor.view.dom.querySelector<HTMLElement>(`.inline-comment-active${commentMarkSelector(id)}, ${commentMarkSelector(id)}`);
        const box = mark?.getBoundingClientRect();
        const top = el.getBoundingClientRect().top;
        if (mark && box && (box.bottom > Math.min(top, window.innerHeight - height) - 8 || box.top < 0))
          mark.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
      });
    };
    reveal();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reveal);
    observer?.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      html.style.removeProperty("--comment-sheet-room");
    };
  }, [sheet, id, editor]);
  useSheetDrag(element, sheet, { onDismiss: onClose, media: SHEET_MEDIA });
  useSubscription(() => (sheet ? addBackCloser(() => close()) : () => {}), [sheet]);

  // A click elsewhere closes it (a highlight opens its own thread; dialogs
  // such as the emoji picker and lists of people belong to it); Escape
  // with the focus in it, in the text or nowhere.
  useDocumentListener("pointerdown", (event) => {
    const target = event.target;
    if (!dismissOnOutside || !(target instanceof Element) || !root.current || !outsideCard(root.current, target)) return;
    onClose();
  }, true);
  useDocumentListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const focus = document.activeElement;
    if (focus && focus !== document.body && !root.current?.contains(focus) && !editor.view.dom.contains(focus)) return;
    if (focus?.closest?.('[aria-expanded="true"]')) return;
    event.preventDefault();
    onClose();
  });

  return (
    <section
      ref={(node) => {
        root.current = node;
        setElement(node);
      }}
      className={cn(POPOVER, sheet ? SHEET : "[&:not([data-side])]:invisible [&[data-detached]]:invisible")}
      data-comment-color={color}
      role="dialog"
      aria-modal={false}
      aria-label={label}
      // Before the comment fields see it (their editor takes Escape); an
      // open list of people to mention closes first, and an open reply
      // field (data-own-escape, #1332) before the popover.
      onKeyDownCapture={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || e.target instanceof Element && e.target.closest('[aria-expanded="true"], [data-own-escape]')) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      {sheet && <div className={cn(SHEET_HANDLE, HANDLE)} aria-hidden />}
      <button type="button" className={cn("icon-button absolute top-1.5 right-1.5 z-2 size-6.5 text-muted-foreground", sheet && "top-5 size-10")} aria-label={t("Kommentar schließen", "Close comment")} title={t("Kommentar schließen", "Close comment")} onClick={onClose}>
        <X size={14} />
      </button>
      <div className={cn(BODY, sheet && SHEET_FIRST_ACTIONS)}>{children}</div>
    </section>
  );
}
