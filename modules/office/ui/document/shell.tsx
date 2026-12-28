"use client";
// What is around the pages of a text document: the toolbar, search, the
// column with comments and changes, and the line with words and zoom.
import { useCallback, useRef, useState, type RefObject } from "react";
import { Minus, Plus } from "@phosphor-icons/react";
import type { SuperDocUIState } from "superdoc/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { caretLine, caretScroll, coveredBelow, visibleBand } from "@/modules/ui/keyboard-caret";
import { useMedia } from "@/modules/ui/ui/use-media";
import { IconButton } from "@/modules/ui/ui/ui-kit";
import { SHEET_MEDIA } from "@/modules/ui/sheet-media";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { elementOf } from "@/modules/ui/dom-target";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Loading } from "../frame";
import { inText, isComment } from "./view";
import type { Commands, DocView } from "./core";
import { Toolbar, type ToolbarAsk } from "./toolbar";
import { FindBar } from "./find-bar";
import { Review, type NewComment } from "./review";
import { Outline } from "./outline";
import { PointerMenu } from "./pointer-menu";

// Whether the outline is open, on this device.
const OUTLINE_KEY = "flowplan-office-outline";
const remembered = () => {
  try {
    return localStorage.getItem(OUTLINE_KEY) === "1";
  } catch {
    return false;
  }
};

export function DocumentShell({ view, host, readOnly, me, touch }: { view: DocView | null; host: RefObject<HTMLDivElement | null>; readOnly: boolean; me: { name: string }; touch: () => void }) {
  const t = useT();
  const phone = useMedia(SHEET_MEDIA);
  const [commands, setCommands] = useState<Commands>({});
  const [zoom, setZoom] = useState<SuperDocUIState["zoom"] | null>(null);
  const [counts, setCounts] = useState<{ words: number } | null>(null);
  const [notes, setNotes] = useState({ comments: 0, changes: 0 });
  const [finding, setFinding] = useState<{ replace: boolean; text: string } | null>(null);
  // Not enough room for both columns: one at a time.
  const narrow = useMedia("(max-width: 1179.98px)");
  const sheet = useMedia(PHONE_MEDIA);
  const [review, setReview] = useState(false);
  const [outline, setOutline] = useState(() => !window.matchMedia(PHONE_MEDIA).matches && remembered());
  const outlined = outline && !(narrow && review);
  const showOutline = (open: boolean) => {
    setOutline(open);
    if (open && narrow) setReview(false);
    if (sheet) return;
    try {
      localStorage.setItem(OUTLINE_KEY, open ? "1" : "0");
    } catch {
      // Without storage it is closed again next time.
    }
  };
  const showReview = useCallback(
    (open: boolean) => {
      setReview(open);
      if (open && narrow) setOutline(false);
    },
    [narrow],
  );
  const [draft, setDraft] = useState<NewComment | null>(null);
  const [asked, setAsked] = useState<{ what: ToolbarAsk; at: number } | null>(null);
  const stage = useRef<HTMLDivElement>(null);

  useSubscription(() => {
    if (!view) return () => {};
    const { ui, core } = view;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const count = () => {
      timer = undefined;
      try {
        setCounts({ words: core().doc.info({}).counts.words });
      } catch {
        setCounts(null);
      }
    };
    const later = () => {
      timer ??= setTimeout(count, 700);
    };
    count();
    const editor = core();
    editor.on("update", later);
    const stops = [
      ui.toolbar.observe((snapshot) => setCommands(snapshot.commands)),
      ui.zoom.observe(setZoom),
      ui.select((state) => ({ comments: state.comments.items.filter((c) => c.status === "open" && isComment(c) && !c.parentCommentId).length, changes: state.trackChanges.total }), (a, b) => a.comments === b.comments && a.changes === b.changes).subscribe(setNotes),
    ];
    return () => {
      clearTimeout(timer);
      editor.off("update", later);
      stops.forEach((stop) => stop());
    };
  }, [view]);

  // An on-screen keyboard: the pages end above it (iOS only makes the visible
  // part smaller, not the layout), and the line being written stays in view.
  useSubscription(() => {
    const el = stage.current,
      port = window.visualViewport;
    if (!view || !el || !port || readOnly) return () => {};
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const covered = port.scale > 1.01 ? 0 : coveredBelow(el.parentElement!.getBoundingClientRect().bottom, port);
        el.style.setProperty("margin-bottom", covered ? `${covered}px` : "0");
        const caret = view.element.querySelector(".presentation-editor__selection-caret")?.getBoundingClientRect();
        const line = caret && caretLine(caret);
        if (line && inText(document.activeElement)) el.scrollBy(0, caretScroll(line, visibleBand(el.getBoundingClientRect(), port)));
      });
    };
    port.addEventListener("resize", fit);
    return () => {
      cancelAnimationFrame(frame);
      port.removeEventListener("resize", fit);
    };
  }, [view, readOnly]);

  // A command of the toolbar: the person's own change, and the caret goes on
  // where it was.
  const run = useCallback(
    <T,>(act: (view: DocView) => T, focus = true) => {
      if (!view) return;
      touch();
      act(view);
      if (focus) view.core().view.focus();
    },
    [view, touch],
  );
  const find = useCallback(
    (replace = false) => {
      const text = view?.ui.selection.getSnapshot().quotedText.trim() ?? "";
      setFinding({ replace, text: text && !text.includes("\n") && text.length < 80 ? text : "" });
    },
    [view],
  );
  const comment = useCallback(() => {
    const capture = view?.ui.selection.capture();
    if (!capture || capture.empty || !capture.target) return;
    showReview(true);
    setDraft({ capture, text: capture.quotedText.trim() });
  }, [view, showReview]);

  useWindowListener(
    "keydown",
    (event) => {
      if (!view || !(event.metaKey || event.ctrlKey) || elementOf(event.target)?.closest("[role=dialog]")) return;
      const key = event.key.toLowerCase();
      let act: (() => void) | null = null;
      if (key === "f" && !event.altKey && !event.shiftKey) act = () => find();
      else if (key === "h" && !event.altKey && !event.shiftKey && !readOnly && event.ctrlKey) act = () => find(true);
      else if (key === "k" && !event.altKey && !event.shiftKey && !readOnly && inText(document.activeElement)) act = () => setAsked({ what: "link", at: Date.now() });
      else if (key === "m" && event.altKey && !readOnly) act = comment;
      if (!act) return;
      event.preventDefault();
      event.stopPropagation();
      act();
    },
    true,
  );

  const total = notes.comments + notes.changes;
  const zoomTo = (step: number) => {
    if (!view || !zoom) return;
    view.ui.zoom.set(Math.min(300, Math.max(25, Math.round((zoom.value + step) / 10) * 10)));
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-phone={phone || undefined}>
      <Toolbar
        view={view}
        commands={commands}
        readOnly={readOnly}
        run={run}
        asked={asked}
        review={{ open: review, total, toggle: () => showReview(!review) }}
        outline={{ open: outlined, toggle: () => showOutline(!outlined) }}
        find={() => find()}
        comment={comment}
      />
      <div className="relative flex min-h-0 flex-1">
        {view && outlined && <Outline key={sheet ? "sheet" : "column"} view={view} stage={stage} phone={sheet} close={() => showOutline(false)} />}
        <div className="relative flex min-w-0 flex-1">
          <div className="office-doc-stage relative min-w-0 flex-1 overflow-auto bg-surface dark:bg-sidebar" ref={stage}>
            <div className="office-doc-host relative min-h-full py-6 max-phone:py-3" ref={host} />
            {!view && (
              <Loading>{t("Dokument wird geöffnet …", "Opening the document …")}</Loading>
            )}
          </div>
          {view && finding && <FindBar key={`${finding.replace}`} view={view} initial={finding.text} replace={finding.replace && !readOnly} readOnly={readOnly} run={run} close={() => setFinding(null)} />}
        </div>
        {view && !readOnly && <PointerMenu view={view} stage={stage} commands={commands} run={run} comment={comment} link={() => setAsked({ what: "link", at: Date.now() })} />}
        {view && review && (
          <Review
            view={view}
            me={me}
            readOnly={readOnly}
            run={run}
            draft={draft}
            endDraft={() => setDraft(null)}
            close={() => {
              setReview(false);
              setDraft(null);
            }}
          />
        )}
      </div>
      <div className="flex min-h-(--control-md) flex-none items-center gap-4 border-t border-border pr-3 pl-4 text-sm text-secondary-text pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11">
        <span>{counts ? (counts.words === 1 ? t("1 Wort", "1 word") : t(`${counts.words} Wörter`, `${counts.words} words`)) : ""}</span>
        {commands["document-mode"]?.value === "suggesting" && <span className="text-primary">{t("Änderungen werden verfolgt", "Changes are tracked")}</span>}
        <span className="ml-auto flex items-center">
          <IconButton size="sm" icon={<Minus />} label={t("Verkleinern", "Zoom out")} disabled={!zoom || zoom.value <= 25} onClick={() => zoomTo(-10)} />
          <button
            type="button"
            className="h-(--control-sm) min-w-12 rounded-(--radius-sm) p-0 tabular-nums"
            disabled={!view}
            onClick={() => (zoom?.mode === "fit-width" ? view?.ui.zoom.set(100) : view?.ui.zoom.setMode("fit-width"))}
            title={zoom?.mode === "fit-width" ? t("Originalgröße", "Actual size") : t("An die Breite anpassen", "Fit to width")}
          >
            {zoom ? `${Math.round(zoom.value)} %` : ""}
          </button>
          <IconButton size="sm" icon={<Plus />} label={t("Vergrößern", "Zoom in")} disabled={!zoom || zoom.value >= 300} onClick={() => zoomTo(10)} />
        </span>
      </div>
    </div>
  );
}
