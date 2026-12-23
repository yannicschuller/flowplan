"use client";
// A notebook page (modules/notebooks/notebook.ts): sheets of paper – or pages of an
// imported PDF – one below the other, written on with the ink engine
// (modules/notebooks/ui/ink, modules/notebooks/ink/README.md). Thumbnails to jump, add, duplicate,
// delete, reorder (drag or keys) and change the paper; zoom; export as PDF.
// The page overview (notebook-overview.tsx: grid, bookmarks, search,
// selection, table of contents), links on sheets (sheet-links.tsx) and
// presenting with follow mode (notebook-presentation.tsx) organise it
// (modules/notebooks/notebook-organize.ts). Ink is saved as it is drawn
// (modules/notebooks/ui/ink/use-surface-sync.ts). Loaded on first use
// (workspace-app.tsx), with the ink code. Tape (#814, sheet-tapes.tsx):
// strips over the handwriting, tapped to reveal; their sheet can become
// image occlusion flashcards (tape-cards.tsx).
import { postUpload } from "@/modules/ui/upload-progress";
import { useCallback, useMemo, useRef, useState } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useEventListener, useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useResizeMeasure } from "@/modules/ui/ui/observer-effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import dynamic from "@/modules/ui/ui/lazy-view";
import {
  ArrowDown,
  ArrowUp,
  ArrowsOut,
  BookmarkSimple,
  CopySimple,
  FolderSimple,
  LinkSimple,
  ListBullets,
  PencilSimpleLine,
  Presentation,
  SquaresFour,
  ArrowCounterClockwise,
  Bandaids,
  Cards,
  DotsThree,
  Eye,
  EyeSlash,
  DotsThreeVertical,
  FileArrowDown,
  FilePdf,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Plus,
  Rows,
  SidebarSimple,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { FileSrcContext, fileSrc } from "./ink/ink-picture";
import { shareFileUrl, shareNotebookUrl, type ShareGuest } from "@/modules/ui/ui/share-guest";
import { api, downloadBlob, Modal, needsConnection } from "@/modules/ui/ui/ui";
import { InkLayer } from "./ink/ink-layer";
import type { InkAiInsert } from "./ink/ai-convert";
import { InkToolbar } from "./ink/ink-toolbar";
import { useMenuPlacement } from "./ink/menu-placement";
import { useInkEditor, useInkShortcuts } from "./ink/use-ink-editor";
import { sheetSize } from "../sheet-paper";
import { useSurfaceSync } from "./ink/use-surface-sync";
import { convertSelection } from "./ink/convert";
import { PaperSvg, PdfBackground } from "./paper";
import { PaperDialog, type PaperScope } from "./paper-dialog";
import { takeNotebookImport } from "./pending-import";
import { loadPdf, openPdfPanel } from "@/modules/ui/ui/pdf-loader";
import { SheetPdfLinks } from "@/modules/ui/ui/pdf-links";
import { pdfOutline, pdfPageSheet, type PdfPlace } from "@/modules/shared/pdf-links";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { emptyInk, parseInk, type InkDoc } from "@/modules/shared/ink/model";
import { recognitionAvailable } from "@/modules/notebooks/ink/recognition";
import type { PageSize } from "@/modules/shared/ink/coords";
import {
  effectivePaper,
  moveTo,
  paperLayout,
  MAX_IMPORT_PAGES,
  MAX_SHEETS,
  type Paper,
  type PaperOverride,
} from "@/modules/shared/notebook-paper";
import type { NotebookPayload, NotebookSheet, NotebookAttachment } from "@/modules/notebooks/notebook";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import { Select } from "@/modules/ui/ui/select";
import { stepZoom } from "@/modules/shared/pinch-zoom";
import { usePinchZoom } from "./use-pinch-zoom";
import { useNotebookAudio } from "./notebook-audio";
import { NotebookInsertMenu, useNotebookInsert } from "./notebook-insert";
import { browserImageLoader, preparePicture, savePictureAsSticker, saveSelectionAsSticker, uploadToPage } from "./notebook-media";
import { PaperImageLayer } from "./custom-paper";
import { NotebookOverview, type OverviewActions } from "./notebook-overview";
import { BookmarkRibbon, SheetPicture } from "./sheet-thumb";
import { SheetLinks } from "./sheet-links";
import { SheetTapes } from "./sheet-tapes";
import { LinkDialog, TitleDialog, TransferDialog, TrashDialog } from "./notebook-dialogs";
// "Lernkarten aus Klebeband" (#814): loaded when opened.
const loadNotebookPdf = () => import("@/modules/notebooks/ink/notebook-pdf");
const loadTapeCards = () => import("./tape-cards");
const TapeCardsDialog = dynamic(() => import("./tape-cards").then((m) => m.TapeCardsDialog), { ssr: false });
import { NotebookPresentation } from "./notebook-presentation";
import { useNotebookLive } from "./use-notebook-live";
import { NotebookAttachments, SheetSources } from "./notebook-attachments";
import { clipFileName, pdfFileId, registerClipTarget, trackClipTarget, type PdfClip } from "@/modules/ui/pdf-clip";
import { addOutlineHeading, NOTEBOOK_STRUCTURE_EVENT, type NotebookStructureEvent } from "./outline-api";
import { TAPE_COLORS, type NotebookLink, type NotebookLinkTarget, type NotebookTape, type OutlineEntry, type TapeColor } from "@/modules/notebooks/notebook-organize-model";
import { shortcutLetter } from "@/modules/ui/keymap";

export type { NotebookPayload };
type CommandAnswer = {
  paper: Paper;
  sheets: NotebookSheet[];
  outline?: OutlineEntry[];
  created?: string[];
  trashed?: string[];
  ink?: Record<string, { doc: InkDoc; version: number }>;
  attachments?: NotebookAttachment[];
};
function isSheetUpdate(answer: NotebookStructureEvent["detail"]["answer"]): answer is CommandAnswer {
  return answer instanceof Object && "sheets" in answer;
}
// Where new sheets go (modules/notebooks/notebook.ts sheetPlace): before the first sheet,
// after a sheet, or at the end (after: null).
type Place = { at: "start" } | { after: string | null };


const ZOOMS = { min: 0.5, max: 3, step: 0.25 };
const GUEST_COMMANDS = new Set(["notebook.sheet.add", "notebook.sheet.duplicate", "notebook.sheet.delete", "notebook.sheet.move"]);
const THUMBS_KEY = "flowplan-notebook-thumbs";
const fileName = (title: string) => (title || "Notebook").replace(/(?:[\\/:*?"<>|]|(?=\p{ASCII})\p{Cc})+/gu, " ").trim().slice(0, 120) || "Notebook";

type NotebookProps = {
  pageId: string;
  // The signed-in member (none for a guest of an edit link).
  userId?: string;
  title: string;
  notebook: NotebookPayload;
  editable: boolean;
  onError: (message: string) => void;
  // A guest of an edit link (#280, modules/publishing/share-canvas.ts): writing and the
  // sheets through the link; no uploads, paper templates, links, recordings,
  // presenting, exports or AI.
  guest?: ShareGuest;
  // The notebook's workspace: its flashcard decks for "Lernkarten aus
  // Klebeband" (#814).
  workspaceId?: string;
};

export default function NotebookView(props: NotebookProps) {
  const { pageId, userId = "", workspaceId, guest } = props;
  const owner = JSON.stringify([userId, guest?.token, guest?.clientId]);
  const next = { owner, pageId, workspaceId, guest };
  const [session, setSession] = useState(next);
  const sessionKey = JSON.stringify([session.pageId, session.workspaceId, session.owner]);
  const changingOwner = session.owner !== owner;
  if (!changingOwner && (session.pageId !== pageId || session.workspaceId !== workspaceId)) setSession(next);
  return (
    <NotebookSession
      key={sessionKey}
      sessionKey={sessionKey}
      {...props}
      pageId={session.pageId}
      guest={changingOwner ? session.guest : guest}
      switchAccount={changingOwner ? () => setSession(next) : undefined}
    />
  );
}

function NotebookSession({
  pageId,
  userId = "",
  title,
  notebook,
  editable,
  onError,
  guest,
  workspaceId,
  sessionKey,
  switchAccount,
}: NotebookProps & { sessionKey: string; switchAccount?: () => void }) {
  const t = useT();
  const keyHints = useKeyboardHints();
  // The menus of the bar open under their button, those of the overview
  // from the left edge of theirs; all stay inside the window.
  const placeMenu = useMenuPlacement();
  const placeStartMenu = useMenuPlacement("start");
  const canEdit = !switchAccount && editable && notebook.canEdit;
  // What only members have.
  const member = !guest;
  const activeRef = useLiveRef({ canEdit, onError });
  const fileUrl = (guest ? (file: string) => shareFileUrl(guest, file) : fileSrc);
  const guestUrls = useMemo(
    () =>
      guest
        ? {
            versions: `${shareNotebookUrl(guest)}?pageId=${pageId}&versions=1`,
            surface: (surface: string) => `${shareNotebookUrl(guest)}?pageId=${pageId}&surface=${encodeURIComponent(surface)}`,
          }
        : undefined,
    [guest, pageId],
  );
  const [paper, setPaper] = useState<Paper>(notebook.paper);
  const [savedSheets, setSheets] = useState<NotebookSheet[]>(() =>
    notebook.sheets.map(({ id, position, paper: own, background, title, bookmark, links, tapes }) => ({ id, position, paper: own, background, title, bookmark, links, tapes })),
  );
  const [savedOutline, setOutline] = useState<OutlineEntry[]>(notebook.outline || []);
  type Preview = { sheets?: (list: NotebookSheet[]) => NotebookSheet[]; outline?: OutlineEntry[] };
  const [previews, setPreviews] = useState<Preview[]>([]);
  const sheets = previews.reduce((list, edit) => edit.sheets?.(list) ?? list, savedSheets);
  const outline = previews.findLast((edit) => edit.outline)?.outline ?? savedOutline;
  // PDFs kept whole beside the sheets (#392), opened in the side panel.
  const [attachments, setAttachments] = useState<NotebookAttachment[]>(notebook.attachments || []);
  // Recognised handwriting as loaded (search in the overview).
  const recognized = Object.fromEntries(notebook.sheets.flatMap((s) => (s.recognized ? [[s.id, s.recognized]] : [])));
  const [initial] = useState(() => {
    const doc = emptyInk();
    for (const sheet of notebook.sheets) {
      const items = parseInk(sheet.ink).pages[sheet.id];
      if (items?.length) doc.pages[sheet.id] = items;
    }
    return doc;
  });
  const editor = useInkEditor(initial, { active: canEdit });
  useInkShortcuts(editor, canEdit, { tools: true });
  const sizes = useMemo(() => new Map(sheets.map((s) => [s.id, sheetSize(effectivePaper(paper, s.paper), s.background)])), [sheets, paper]);
  const sizesRef = useLiveRef(sizes);
  const [notice, setNotice] = useState<{ text: string; error?: boolean; action?: { label: string; run: () => void } } | null>(null);
  const surfaceSize = useCallback((surface: string) => sizesRef.current?.get(surface) || null, [sizesRef]);
  const reportConflict = useCallback((by: string | null) =>
    setNotice({
      text: by
        ? t(`${by} hat auf diesem Blatt gleichzeitig geschrieben; beides ist erhalten.`, `${by} wrote on this sheet at the same time; both are kept.`)
        : t("Jemand hat auf diesem Blatt gleichzeitig geschrieben; beides ist erhalten.", "Someone wrote on this sheet at the same time; both are kept."),
    }), [t]);
  const syncOptions = useMemo(
    () => ({ pageId, editor, canEdit, urls: guestUrls, sizeOf: surfaceSize, onConflict: reportConflict }),
    [canEdit, editor, guestUrls, pageId, surfaceSize, reportConflict],
  );
  const sync = useSurfaceSync(syncOptions);
  const { prime, adopt: adoptInk, suspendInk, resumeInk } = sync;
  const loaded = useRef<NotebookPayload | null>(null);
  // The page opened from its kept copy (modules/shared/swr-cache.ts) gets the fresh
  // data a moment later: newer ink of a sheet is taken over, merged with
  // what was written since (#856) – not only at the next poll.
  useLayoutSync(() => {
    if (switchAccount) {
      suspendInk(sessionKey);
      loaded.current = null;
      switchAccount();
      return;
    }
    if (!loaded.current) {
      for (const sheet of notebook.sheets) prime(sheet.id, sheet.version, initial.pages[sheet.id]);
    } else if (loaded.current !== notebook) {
      for (const sheet of notebook.sheets) adoptInk(sheet.id, sheet.version, parseInk(sheet.ink).pages[sheet.id]);
    }
    loaded.current = notebook;
    if (canEdit) resumeInk(sessionKey);
  }, [notebook, initial, prime, adoptInk, switchAccount, canEdit, suspendInk, resumeInk, sessionKey]);
  const [canRecognize] = useState(recognitionAvailable);

  // ---- Layout, zoom, current sheet ----
  const scroller = useRef<HTMLDivElement>(null);
  // Audio recordings, synced to the ink (notebook-audio.tsx).
  const audio = useNotebookAudio({ pageId, userId, editor, canEdit: canEdit && member, scroller, onError, off: !member || !!switchAccount });
  const [fit, setFit] = useState(760);
  const [zoom, setZoom] = useState(1);
  useResizeMeasure(scroller, (el) => setFit(Math.max(220, Math.min(980, el.clientWidth - 40))));
  const width = Math.round(fit * zoom);
  const [current, setCurrent] = useState(sheets[0]?.id || "");
  const currentRef = useLiveRef(current);
  const sheetsRef = useLiveRef(sheets);
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const list = [...el.querySelectorAll<HTMLElement>(".notebook-sheet")];
    const middle = el.scrollTop + el.clientHeight / 3;
    const found = list.findLast((s) => s.offsetTop <= middle) || list[0];
    if (found?.dataset.sheet) setCurrent(found.dataset.sheet);
  };
  // `y`: a place on the sheet in points (a heading of the contents).
  const show = useCallback((sheetId: string, focus = false, y = 0) => {
    const el = scroller.current?.querySelector<HTMLElement>(`.notebook-sheet[data-sheet="${sheetId}"]`);
    if (!el || !scroller.current) return;
    const size = sizesRef.current?.get(sheetId);
    const offset = y > 0 && size ? (y * el.clientWidth) / size.width - 40 : 0;
    scroller.current.scrollTo({ top: el.offsetTop - 12 + Math.max(0, offset), behavior: "auto" });
    setCurrent(sheetId);
    if (focus) el.focus({ preventScroll: true });
  }, [sizesRef]);
  // A sheet the command just made (added, copied, restored, imported): shown
  // once it is rendered. An animation frame after the answer is not enough –
  // the render of the new sheets is scheduled on its own and can come after
  // that frame, and the view would then stay where it was.
  const [showNew, setShowNew] = useState<string | null>(null);
  useLayoutSync(() => {
    if (!scroller.current || !showNew || !sheets.some((s) => s.id === showNew)) return;
    show(showNew);
    setShowNew(null);
  }, [sheets, showNew, show]);
  // Buttons and keys go in steps; two fingers and trackpads zoom freely,
  // anchored where they pinch, and two fingers pan (use-pinch-zoom.ts).
  const zoomStep = (direction: 1 | -1) => setZoom((z) => stepZoom(z, direction, ZOOMS.step, ZOOMS));
  const sheetsBox = useRef<HTMLDivElement>(null);
  usePinchZoom({ scroller, content: sheetsBox, sheetSelector: ".notebook-sheet", zoom, setZoom, limits: ZOOMS });

  // ---- Thumbnails ----
  const [thumbs, setThumbs] = useState(() => {
    if (!globalThis.window) return false;
    try {
      const stored = localStorage.getItem(THUMBS_KEY);
      return stored ? stored === "1" : window.innerWidth >= 1100;
    } catch {
      return window.innerWidth >= 1100;
    }
  });
  const toggleThumbs = () => {
    setThumbs(!thumbs);
    try {
      localStorage.setItem(THUMBS_KEY, thumbs ? "0" : "1");
    } catch {
      console.warn("Notebook thumbnail preference was not saved");
    }
  };

  // ---- Commands ----
  const [busy, setBusy] = useState("");
  const apply = useCallback((answer: CommandAnswer) => {
    setPaper(answer.paper);
    setSheets(answer.sheets);
    if (answer.outline) setOutline(answer.outline);
    if (answer.attachments) setAttachments(answer.attachments);
    for (const sid of answer.created || []) {
      const ink = answer.ink?.[sid];
      const items = ink ? parseInk(ink.doc).pages[sid] || [] : [];
      if (items.length) editor.applyRemote(sid, items);
      sync.prime(sid, ink?.version ?? 0, items);
    }
  }, [editor, sync]);
  const reportFailure = useCallback((cause: Error) => {
    if (cause?.name !== "AbortError") activeRef.current?.onError(cause?.message || t("Anfrage fehlgeschlagen", "Request failed"));
  }, [activeRef, t]);
  const flushInk = useCallback(async () => {
    try {
      if (await sync.flush()) return !!activeRef.current?.canEdit;
      activeRef.current?.onError(t("Nicht gespeichert", "Not saved"));
    } catch (cause) {
      reportFailure(cause instanceof Error ? cause : new Error());
    }
    return false;
  }, [sync, activeRef, reportFailure, t]);
  const run = useCallback(async <Command extends { action: string },>(body: Command, preview?: Preview) => {
    if (!activeRef.current?.canEdit) return null;
    if (preview) setPreviews((pending) => [...pending, preview]);
    const work = async () => {
      try {
        // Guests: the sheet commands of the link (modules/publishing/share-canvas.ts).
        const { action, ...rest } = body;
        const answer = guest
          ? GUEST_COMMANDS.has(action)
            ? await api<CommandAnswer>(shareNotebookUrl(guest), { pageId, op: action.replace(/^notebook\./, ""), ...rest })
            : null
          : await api<CommandAnswer>("/api/command", { pageId, ...body });
        if (!answer || !activeRef.current) return null;
        apply(answer);
        return answer;
      } catch (e) {
        reportFailure(e instanceof Error ? e : new Error());
        return null;
      }
    };
    return await work().finally(() => {
      if (preview) setPreviews((pending) => pending.filter((edit) => edit !== preview));
    });
  }, [activeRef, apply, reportFailure, pageId, guest]);
  const addSheet = async (after: string | null, place: Place = { after }) => {
    const answer = await run({ action: "notebook.sheet.add", ...place });
    const created = answer?.created?.[0];
    if (created) setShowNew(created);
  };
  const duplicate = async (sheetId: string) => {
    // The copy is made from what is saved.
    if (!(await flushInk())) return;
    const answer = await run({ action: "notebook.sheet.duplicate", sheetId });
    const created = answer?.created?.[0];
    if (created) setShowNew(created);
  };
  // Deleting goes into the notebook's trash: the notice undoes it, "Gelöschte
  // Blätter …" restores later (modules/notebooks/notebook-organize.ts).
  const restore = useCallback(async (trashIds: string[]) => {
    const answer = await run({ action: "notebook.trash.restore", trashIds });
    const first = answer?.created?.[0];
    if (first) setShowNew(first);
    return !!answer;
  }, [run]);
  const remove = async (ids: string[]) => {
    if (!ids.length) return;
    if (!(await flushInk())) return;
    const index = sheets.findIndex((s) => s.id === ids[0]);
    const answer = await run(ids.length === 1 ? { action: "notebook.sheet.delete", sheetId: ids[0] } : { action: "notebook.sheets.delete", sheetIds: ids });
    if (!answer) return;
    for (const sid of ids) {
      sync.forget(sid);
      editor.applyRemote(sid, []);
    }
    const next = answer.sheets[Math.min(Math.max(0, index), answer.sheets.length - 1)];
    if (next && ids.includes(currentRef.current ?? "")) setCurrent(next.id);
    const trashed = answer.trashed || [];
    let restoring = false;
    const undo = () => {
      if (restoring) return;
      restoring = true;
      restore(trashed).then((restored) => {
        restoring = false;
        if (restored) setNotice((current) => current?.action?.run === undo ? null : current);
      }).catch((cause) => {
        restoring = false;
        reportFailure(cause);
      });
    };
    setNotice({
      text: ids.length === 1 ? t("Blatt gelöscht.", "Sheet deleted.") : t(`${ids.length} Blätter gelöscht.`, `${ids.length} sheets deleted.`),
      action: trashed.length && member ? { label: t("Rückgängig", "Undo"), run: undo } : undefined,
    });
  };
  const moveOrder = async (order: string[]) => {
    if (order.join() === sheetsRef.current?.map((s) => s.id).join()) return;
    // At once on the screen; the server confirms.
    const positions = new Map(order.map((id, index) => [id, index]));
    await run({ action: "notebook.sheet.move", order }, {
      sheets: (list) => [...list].sort((a, b) => (positions.get(a.id) ?? order.length) - (positions.get(b.id) ?? order.length)),
    });
  };
  const move = async (sheetId: string, to: number) =>
    await moveOrder(
      moveTo(
        sheets.map((s) => s.id),
        sheetId,
        to,
      ),
    );
  const bookmark = async (ids: string[], on: boolean) => {
    // At once on the screen; the server confirms.
    await run({ action: "notebook.sheet.meta", sheetIds: ids, bookmark: on }, {
      sheets: (list) => list.map((s) => (ids.includes(s.id) ? { ...s, bookmark: on || undefined } : s)),
    });
  };
  const duplicateMany = async (ids: string[]) => {
    if (!(await flushInk())) return;
    const answer = await run(ids.length === 1 ? { action: "notebook.sheet.duplicate", sheetId: ids[0] } : { action: "notebook.sheets.duplicate", sheetIds: ids });
    if ((answer?.created?.length || 0) > 1) setNotice({ text: t(`${answer!.created!.length} Blätter dupliziert.`, `${answer!.created!.length} sheets duplicated.`) });
  };
  const saveOutline = async (next: OutlineEntry[]) => {
    await run({ action: "notebook.outline", outline: next }, { outline: next });
  };
  // A sheet's title, or a sheet marked as a chapter of the contents.
  const [titleFor, setTitleFor] = useState<{ kind: "rename" | "chapter"; sheet: string } | null>(null);
  const saveTitle = async (value: string) => {
    const target = titleFor;
    setTitleFor(null);
    if (!target) return;
    if (target.kind === "rename") await run({ action: "notebook.sheet.meta", sheetIds: [target.sheet], title: value });
    else if (value) await run({ action: "notebook.outline.add", sheetId: target.sheet, title: value });
  };
  // Into another notebook.
  const [transferring, setTransferring] = useState<string[] | null>(null);
  const transfer = async (target: string, mode: "copy" | "move", place: "start" | "end") => {
    const ids = transferring || [];
    setTransferring(null);
    if (!ids.length) return;
    if (!(await flushInk())) return;
    try {
      const answer = await api<CommandAnswer & { target: { id: string; title: string }; copied: number }>("/api/command", {
        action: "notebook.sheets.transfer",
        pageId,
        targetPageId: target,
        sheetIds: ids,
        mode,
        ...(place === "start" ? { at: "start" } : { after: null }),
      });
      if (!activeRef.current) return;
      if (mode === "move")
        for (const sid of ids) {
          sync.forget(sid);
          editor.applyRemote(sid, []);
        }
      apply(answer);
      if (mode === "move" && ids.includes(currentRef.current ?? "") && answer.sheets[0]) setCurrent(answer.sheets[0].id);
      const name = answer.target.title || t("Ohne Titel", "Untitled");
      setNotice({
        text:
          mode === "move"
            ? answer.copied === 1
              ? t(`Blatt nach „${name}“ verschoben.`, `Moved the sheet to “${name}”.`)
              : t(`${answer.copied} Blätter nach „${name}“ verschoben.`, `Moved ${answer.copied} sheets to “${name}”.`)
            : answer.copied === 1
              ? t(`Blatt nach „${name}“ kopiert.`, `Copied the sheet to “${name}”.`)
              : t(`${answer.copied} Blätter nach „${name}“ kopiert.`, `Copied ${answer.copied} sheets to “${name}”.`),
        action: { label: t("Öffnen", "Open"), run: () => (window.location.hash = `page=${answer.target.id}`) },
      });
    } catch (e) {
      reportFailure(e instanceof Error ? e : new Error());
    }
  };
  // Tape (#814): the tool, its colour, the strips revealed (this viewer's
  // own, never saved) and the sheet whose tapes become flashcards.
  const [taping, setTaping] = useState(false),
    [tapeColor, setTapeColor] = useState<TapeColor>("blue"),
    [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set()),
    [tapeCards, setTapeCards] = useState<string | null>(null);
  const saveTapes = async (sheetId: string, tapes: NotebookTape[]) => {
    await run({ action: "notebook.sheet.tapes", sheetId, tapes }, {
      sheets: (list) => list.map((s) => (s.id === sheetId ? { ...s, tapes: tapes.length ? tapes : undefined } : s)),
    });
  };
  const toggleTape = (id: string) =>
    setRevealed((open) => {
      const next = new Set(open);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const hasTapes = sheets.some((s) => s.tapes?.length);
  const revealAll = (on: boolean) => setRevealed(on ? new Set(sheets.flatMap((s) => (s.tapes || []).map((tape) => tape.id))) : new Set());
  useEventListener(taping ? globalThis.window : null, "keydown", (e) => {
    if (e.key === "Escape" && !(e.target instanceof Element && e.target.closest("input, textarea, [contenteditable='true'], [role='dialog']"))) setTaping(false);
  });
  // Links on a sheet.
  const [linking, setLinking] = useState<{ sheet: string; link: NotebookLink | null } | null>(null);
  const saveLinks = async (sheetId: string, links: NotebookLink[]) => {
    await run({ action: "notebook.sheet.links", sheetId, links }, {
      sheets: (list) => list.map((s) => (s.id === sheetId ? { ...s, links: links.length ? links : undefined } : s)),
    });
  };
  const saveLink = async (value: { label: string; target: NotebookLinkTarget; area: boolean }) => {
    const at = linking;
    setLinking(null);
    if (!at) return;
    const list = sheets.find((s) => s.id === at.sheet)?.links || [];
    const size = sizesRef.current?.get(at.sheet) || { width: 595, height: 842 };
    const link: NotebookLink = at.link
      ? { ...at.link, target: value.target, ...(!!value.label && { label: value.label }) }
      : {
          id: Math.random().toString(36).slice(2, 12),
          // A new one below the others, near the top left.
          x: 48,
          y: Math.min(size.height - 80, 48 + list.length * 44),
          w: value.area ? 220 : 160,
          h: value.area ? 90 : 28,
          ...(!!value.label && { label: value.label }),
          target: value.target,
        };
    if (!value.label) delete link.label;
    await saveLinks(at.sheet, at.link ? list.map((l) => (l.id === link.id ? link : l)) : [...list, link]);
  };
  const followLink = (target: NotebookLinkTarget) => {
    if ("sheet" in target) show(target.sheet, true);
    // Guests: the page through the link (only pages of the link are linked).
    else if (guest) window.location.href = `/share/${encodeURIComponent(guest.token)}/${target.page}`;
    else window.location.hash = `page=${target.page}`;
  };
  // A link on a PDF page (#813): to the sheet made from the page it names
  // (modules/shared/pdf-links.ts pdfPageSheet), at the height it names.
  const followPdf = (file: string, place: PdfPlace) => {
    const target = pdfPageSheet(sheets, file, place.page);
    if (target) show(target, true, place.y || 0);
  };
  const sheetName = (sid: string) => {
    const i = sheets.findIndex((s) => s.id === sid);
    const sheet = sheets[i];
    return sheet?.title || t(`Blatt ${i + 1}`, `Sheet ${i + 1}`);
  };
  const [trashOpen, setTrashOpen] = useState(false);
  // The lasso's "Als Überschrift ins Inhaltsverzeichnis" (selected text).
  const outlineFromSelection = (sheetId: string, title: string, y: number) => {
    addOutlineHeading(pageId, { sheetId, title, y })
      .then(() => setNotice({ text: t(`„${title}“ steht jetzt im Inhaltsverzeichnis.`, `“${title}” is now in the contents.`) }))
      .catch(reportFailure);
  };
  // Other parts of the notebook (the lasso: a heading for the contents).
  useWindowListener(NOTEBOOK_STRUCTURE_EVENT, (event: Event & { detail?: NotebookStructureEvent["detail"] }) => {
    const { detail } = event;
    if (detail?.pageId === pageId && isSheetUpdate(detail.answer)) apply(detail.answer);
  });

  // ---- Paper dialog ----
  // The sheets the dialog is for (one, or a selection in the overview).
  const [paperFor, setPaperFor] = useState<string[] | null>(null);
  const openPaper = (sheetId: string | string[]) => {
    // PDF pages keep their page as background.
    const ids = (Array.isArray(sheetId) ? sheetId : [sheetId]).filter((sid) => !sheets.find((s) => s.id === sid)?.background);
    if (ids.length) setPaperFor(ids);
  };
  const savePaper = async (draft: Paper, scope: PaperScope) => {
    const sheetIds = paperFor;
    setPaperFor(null);
    if (!sheetIds?.length) return;
    if (scope === "sheet") {
      // Only what differs from the notebook is the sheet's own.
      const own: PaperOverride = {};
      for (const key of ["template", "size", "orientation", "color"] as const) if (draft[key] !== paper[key]) Object.assign(own, { [key]: draft[key] });
      // An own template (or none where the notebook has one).
      if (JSON.stringify(draft.image ?? null) !== JSON.stringify(paper.image ?? null)) own.image = draft.image ?? null;
      await run({ action: "notebook.sheet.paper", sheetIds, paper: own });
    } else await run({ action: "notebook.paper", paper: draft, all: scope === "all" });
  };

  // ---- PDF import and export ----
  const fileInput = useRef<HTMLInputElement>(null);
  // Where the PDF chosen next goes; the dialog that asks.
  const pdfPlace = useRef<Place>({ after: null });
  const [inserting, setInserting] = useState<string | null>(null);
  // "Als Blätter" (each page a sheet) or "Als Anhang" (#392: the PDF stays
  // whole, it opens in the side panel beside the sheets).
  const [pdfMode, setPdfMode] = useState<"sheets" | "attach">("sheets");
  const pdfAttach = useRef(false);
  const choosePdf = (place: Place, attach = false) => {
    pdfPlace.current = place;
    pdfAttach.current = attach;
    fileInput.current?.click();
  };
  const attachPdf = async (file: File) => {
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) return onError(t("Bitte ein PDF wählen.", "Please choose a PDF."));
    if (needsConnection()) return;
    setBusy(t("PDF wird hochgeladen …", "Uploading PDF …"));
    const attach = async () => {
      const uploaded = await uploadToPage(pageId, file);
      if (uploaded.mime !== "application/pdf") throw new Error(t("Bitte ein PDF wählen.", "Please choose a PDF."));
      const answer = await run({ action: "notebook.attach", fileId: uploaded.id });
      if (answer) openPdfPanel(fileUrl(uploaded.id), file.name);
    };
    try {
      await attach();
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) activeRef.current?.onError(e instanceof Error && e.message || t("Das PDF konnte nicht hochgeladen werden. Versuche es noch einmal.", "The PDF could not be uploaded. Try again."));
    }
    setBusy("");
  };
  const importPdf = useCallback(async (file: File, placeArg?: Place) => {
    const place: Place = placeArg === undefined ? { after: currentRef.current || null } : placeArg;
    // Full notebooks take no more sheets: said before anything is uploaded.
    const list = sheetsRef.current;
    if (!list || guest || !activeRef.current?.canEdit) return;
    const fresh = list.length === 1 && !list[0].background && !editor.docRef.current.pages[list[0].id]?.length;
    const room = Math.min(MAX_IMPORT_PAGES, MAX_SHEETS - list.length + (fresh ? 1 : 0));
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
      onError(t("Bitte ein PDF wählen.", "Please choose a PDF."));
      return;
    }
    if (room <= 0) {
      onError(t(`Ein Notizbuch hat höchstens ${MAX_SHEETS} Blätter.`, `A notebook has at most ${MAX_SHEETS} sheets.`));
      return;
    }
    if (needsConnection()) return;
    setBusy(t("PDF wird hochgeladen …", "Uploading PDF …"));
    const flow = async () => {
      if (!(await flushInk())) return;
      const form = new FormData();
      form.append("pageId", pageId);
      form.append("file", file);
      const response = await postUpload(form, { headers: idempotencyHeaders() });
      const uploaded = await response.json();
      if (!activeRef.current?.canEdit) return;
      if (!response.ok) throw new Error(uploaded.error || t("Das PDF konnte nicht hochgeladen werden. Versuche es noch einmal.", "The PDF could not be uploaded. Try again."));
      if (uploaded.mime !== "application/pdf") throw new Error(t("Bitte ein PDF wählen.", "Please choose a PDF."));
      const doc = await loadPdf(uploaded.url);
      const count = Math.min(doc.numPages, room);
      const pages: PageSize[] = [];
      for (let i = 1; i <= count; i++) {
        if (!activeRef.current?.canEdit) return;
        if (i === 1 || i % 10 === 0) setBusy(t(`Seiten werden gelesen … ${i} von ${count}`, `Reading pages … ${i} of ${count}`));
        const viewport = (await doc.getPage(i)).getViewport({ scale: 1 });
        pages.push({ width: viewport.width, height: viewport.height });
      }
      // The PDF's outline joins the notebook's contents (#813).
      const outline = (await pdfOutline(doc).catch((cause) => {
        if (cause?.name === "AbortError") throw cause;
        activeRef.current?.onError(t("Das Inhaltsverzeichnis konnte nicht gelesen werden.", "The table of contents could not be read."));
        return [];
      })).filter((item) => item.page <= count);
      setBusy(t("Blätter werden erstellt …", "Adding sheets …"));
      const answer = await run({ action: "notebook.import", fileId: uploaded.id, pages, ...place, replaceEmpty: true, ...(!!outline.length && { outline }) });
      if (answer && doc.numPages > count)
        setNotice({ text: t(`Nur die ersten ${count} von ${doc.numPages} Seiten wurden übernommen.`, `Only the first ${count} of ${doc.numPages} pages were taken over.`) });
      const first = answer?.created?.[0];
      if (first) setShowNew(first);
    };
    try {
      await flow();
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) activeRef.current?.onError(e instanceof Error && e.message || t("Das PDF konnte nicht importiert werden.", "The PDF could not be imported."));
    }
    setBusy("");
  }, [activeRef, currentRef, editor, flushInk, guest, onError, pageId, run, sheetsRef, t]);
  const sheetSizeOf = useCallback((sheetId: string) => sizesRef.current?.get(sheetId), [sizesRef]);
  const currentSheet = useCallback(() => currentRef.current ?? "", [currentRef]);
  const importDroppedPdf = useCallback((file: File) => { importPdf(file).catch(reportFailure); }, [importPdf, reportFailure]);
  // Pictures and stickers: insert menu, paste, drop (notebook-insert.tsx);
  // a PDF among dropped files is imported as sheets.
  const insert = useNotebookInsert({
    pageId,
    editor,
    sizeOf: sheetSizeOf,
    current: currentSheet,
    canEdit,
    onError,
    onBusy: setBusy,
    onPdf: importDroppedPdf,
    onClip: canEdit && !guest ? (clip, sheetId, at) => { insertClip(clip, sheetId, at).catch(reportFailure); } : undefined,
    refuse: guest ? t("Hochladen ist für Gäste nicht möglich.", "Uploading is not available to guests.") : undefined,
  });
  // A diagram the AI made of a selection (#1536): drawn by Mermaid, then a
  // picture on the sheet below the selection, like any inserted one.
  const aiDiagram = (sheetId: string): InkAiInsert => ({
    label: t("Als Bild aufs Blatt", "Put on the sheet as a picture"),
    text: false,
    run: async (answer, box) => {
      if (answer.kind !== "diagram") return;
      const [{ renderDiagram }, { diagramPng }] = await Promise.all([import("@/modules/editor-kit/mermaid-render"), import("@/modules/editor-kit/diagram-tools")]);
      const png = await diagramPng(await renderDiagram(answer.source, "light"));
      const bytes = Uint8Array.from(atob(png.slice(png.indexOf(",") + 1)), (c) => c.charCodeAt(0));
      // An upload that fails is said in the dialog, which keeps the answer.
      const picture = await preparePicture(new File([bytes], `${t("Diagramm", "Diagram")}.png`, { type: "image/png" }));
      const uploaded = await uploadToPage(pageId, picture.file);
      const natural = { width: (picture.width || 800) * 0.75, height: (picture.height || 600) * 0.75 };
      const placed = insert.place(sheetId, { file: uploaded.id }, natural, { x: box.x + box.w / 2, y: box.y + box.h + natural.height / 2 + 12 });
      if (!placed) return t("Hier ist kein Platz für weitere Elemente.", "There is no room for more elements here.");
    },
  });
  // "Insert PDF": the dialog asks how – as sheets (where: after the
  // current sheet first) or as an attachment.
  const insertPdf = () => {
    const at = sheets.findIndex((s) => s.id === current);
    setPdfMode("sheets");
    setInserting(at < 0 || at === sheets.length - 1 ? "end" : `after:${sheets[at].id}`);
  };
  // A region of a PDF from the side panel (#392): a picture of the page on
  // the sheet, its caption leading back to the PDF page.
  const insertRef = useLiveRef(insert);
  const insertClip = useCallback(
    async (clip: PdfClip, sheetIdArg?: string | null, atArg?: { x: number; y: number } | null) => {
      const sheetId = sheetIdArg === undefined ? currentRef.current : sheetIdArg;
      const at = atArg === undefined ? null : atArg;
      if (!sheetId || guest || !activeRef.current?.canEdit) return false;
      setBusy(t("Bild wird hochgeladen …", "Uploading picture …"));
      const work = async () => {
        try {
          const uploaded = await uploadToPage(pageId, new File([clip.blob], clipFileName(clip.title, clip.page), { type: "image/png" }));
          const pdf = pdfFileId(clip.src);
          if (!insertRef.current || !activeRef.current?.canEdit || !sizesRef.current?.has(sheetId)) return false;
          return insertRef.current.place(
            sheetId,
            { file: uploaded.id, ...(!!pdf && { source: { file: pdf, page: clip.page, title: clip.title } }) },
            clip.points,
            at,
            0.8,
          );
        } catch (e) {
          if (!(e instanceof Error && e.name === "AbortError")) activeRef.current?.onError(e instanceof Error && e.message || t("Das Bild konnte nicht hochgeladen werden. Versuche es noch einmal.", "The picture could not be uploaded. Try again."));
          return false;
        }
      };
      return await work().finally(() => {
        setBusy("");
      });
    },
    [activeRef, currentRef, guest, insertRef, pageId, sizesRef, t],
  );
  const placeOf = (choice: string): Place => (choice === "start" ? { at: "start" } : choice.startsWith("after:") ? { after: choice.slice(6) } : { after: null });
  // "Einfügen" in the PDF side panel lands here while this notebook was
  // worked in last (modules/ui/pdf-clip.ts).
  useSubscription(() => {
    const el = scroller.current;
    if (!canEdit || guest || !el) return () => {};
    const id = `notebook:${pageId}`;
    const off = registerClipTarget({ id, element: () => scroller.current, insert: (clip) => insertClip(clip) });
    const untrack = trackClipTarget(id, el);
    return () => {
      off();
      untrack();
    };
  }, [canEdit, guest, insertClip, pageId]);
  // "New notebook from PDF".
  const pdfImporterRef = useLiveRef(importPdf);
  const importPending = useCallback(async () => {
    if (!canEdit || guest) return;
    const file = takeNotebookImport(pageId);
    if (file) await pdfImporterRef.current?.(file);
  }, [canEdit, guest, pageId, pdfImporterRef]);
  useAbortableTask(importPending, { onError: reportFailure });
  // All sheets, or those chosen in the overview.
  const exportPdf = async (only?: string[]) => {
    setBusy(t("PDF wird erstellt …", "Creating PDF …"));
    const flow = async () => {
      if (canEdit) await sync.flush();
      const { notebookPdf, notebookPdfSheets } = await loadNotebookPdf();
      if (!activeRef.current) return;
      const doc = editor.docRef.current;
      const bytes = await notebookPdf(
        notebookPdfSheets(
          paper,
          sheets.filter((s) => !only || only.includes(s.id)).map((s) => ({ ...s, ink: doc })),
        ),
        async (file) => {
          const response = await fetch(`/api/files/${file}`, { credentials: "same-origin" });
          return response.ok ? response.arrayBuffer() : null;
        },
        { title, loadImage: browserImageLoader((file) => `/api/files/${file}`) },
      );
      if (!activeRef.current) return;
      downloadBlob(`${fileName(title)}.pdf`, new Blob([bytes.slice()], { type: "application/pdf" }));
    };
    try {
      await flow();
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) activeRef.current?.onError(t("Das PDF konnte nicht erstellt werden.", "The PDF could not be created."));
    }
    setBusy("");
  };

  // ---- Convert to text ----
  const convert = async (sheetId: string) => {
    const size = sizesRef.current?.get(sheetId);
    if (!size) return;
    setBusy(t("Handschrift wird erkannt …", "Recognising handwriting …"));
    const work = async () => {
      const result = await convertSelection(editor, size);
      if (result === "empty") setNotice({ text: t("In der Auswahl wurde kein Text erkannt.", "No text was recognised in the selection.") });
      if (result === "failed") setNotice({ text: t("Die Handschrift konnte nicht erkannt werden.", "The handwriting could not be recognised."), error: true });
    };
    await work().finally(() => {
      setBusy("");
    });
  };

  // ---- Page overview, presenting, following ----
  const [overview, setOverview] = useState<"pages" | "outline" | null>(null);
  const live = useNotebookLive(pageId, member && !switchAccount);
  // Presenting (follow: null) or following someone (their user id).
  const [presentation, setPresentation] = useState<{ follow: string | null; name?: string } | null>(null);
  const presenter = live.presenters[0] || null;
  const followed = presentation?.follow ? live.presenters.find((p) => p.userId === presentation.follow) || null : null;
  // The presenter stopped: following ends with a word.
  if (presentation?.follow && followed && presentation.name !== followed.name) {
    setPresentation({ ...presentation, name: followed.name });
  } else if (presentation?.follow && !followed && presentation.name) {
    const name = presentation.name;
    setPresentation(null);
    setNotice({ text: t(`${name} präsentiert nicht mehr.`, `${name} stopped presenting.`) });
  }
  const overviewActions: OverviewActions = {
    show: (sid, y) => requestAnimationFrame(() => show(sid, true, y)),
    move: moveOrder,
    duplicate: duplicateMany,
    remove,
    bookmark,
    paper: (ids) => openPaper(ids),
    exportPdf: (ids) => exportPdf(ids),
    transfer: (ids) => setTransferring(ids),
    outline: saveOutline,
    addChapter: (sid) => setTitleFor({ kind: "chapter", sheet: sid }),
  };

  // ---- Keys ----
  useWindowListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
    const mod = event.metaKey || event.ctrlKey;
    const index = Math.max(0, sheets.findIndex((s) => s.id === current));
    if (mod && (event.key === "+" || event.key === "=")) {
      event.preventDefault();
      zoomStep(1);
    } else if (mod && event.key === "-") {
      event.preventDefault();
      zoomStep(-1);
    } else if (mod && shortcutLetter(event) === "0") {
      event.preventDefault();
      setZoom(1);
    } else if (mod && shortcutLetter(event) === "s") {
      event.preventDefault();
      flushInk().catch(reportFailure);
    } else if (mod && event.shiftKey && event.key === "Enter" && canEdit) {
      event.preventDefault();
      addSheet(current || null).catch(reportFailure);
    } else if (event.altKey && !mod && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      const next = sheets[index + (event.key === "ArrowDown" ? 1 : -1)];
      if (!next) return;
      event.preventDefault();
      show(next.id, true);
    }
  });

  // ---- Rendering ----
  const layouts = new Map(
        sheets.map((s) => {
          const own = effectivePaper(paper, s.paper);
          return [s.id, { paper: own, layout: s.background ? null : paperLayout(own) }];
        }),
      );
  const status =
    sync.status === "saving"
      ? t("Wird gespeichert …", "Saving …")
      : sync.status === "dirty"
        ? t("Nicht gespeichert", "Not saved")
        : sync.status === "error"
          ? t("Speichern fehlgeschlagen – wird erneut versucht", "Saving failed – trying again")
          : t("Gespeichert", "Saved");
  const templateName = (template: Paper["template"]) =>
    ({
      blank: t("Leer", "Blank"),
      "lined-college": t("Liniert (eng)", "Lined (college)"),
      "lined-wide": t("Liniert (weit)", "Lined (wide)"),
      grid: t("Kariert (5 mm)", "Grid (5 mm)"),
      dotted: t("Gepunktet", "Dotted"),
      cornell: t("Cornell-Notizen", "Cornell notes"),
      music: t("Notenpapier", "Music staff"),
    })[template];
  const currentIndex = Math.max(0, sheets.findIndex((s) => s.id === current));
  const [menu, setMenu] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  useEventListener(menu ? globalThis.document : null, "pointerdown", (event) => {
    if (!(event.target instanceof Element && event.target.closest(".notebook-menu-anchor"))) setMenu(null);
  }, true);
  useEventListener(menu ? globalThis.window : null, "keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setMenu(null);
  }, true);

  const sheetMenu = (sheet: NotebookSheet, index: number, closeArg?: () => void) => {
    const close = closeArg === undefined ? () => setMenu(null) : closeArg;
    return (
    <div ref={placeStartMenu} className="ink-menu notebook-menu" role="menu" aria-label={t(`Blatt ${index + 1}`, `Sheet ${index + 1}`)}>
      {member && (<>
      <button type="button" role="menuitem" onClick={() => { close(); bookmark([sheet.id], !sheet.bookmark).catch(reportFailure); }}>
        <BookmarkSimple size={16} weight={sheet.bookmark ? "fill" : "regular"} /> {sheet.bookmark ? t("Lesezeichen entfernen", "Remove bookmark") : t("Als Lesezeichen", "Bookmark||action")}
      </button>
      <button type="button" role="menuitem" onClick={() => (close(), setTitleFor({ kind: "rename", sheet: sheet.id }))}>
        <PencilSimpleLine size={16} /> {t("Umbenennen …", "Rename …")}
      </button>
      <button type="button" role="menuitem" onClick={() => (close(), setTitleFor({ kind: "chapter", sheet: sheet.id }))}>
        <ListBullets size={16} /> {t("Seite als Kapitel markieren …", "Mark page as a chapter …")}
      </button>
      <button type="button" role="menuitem" onClick={() => (close(), setLinking({ sheet: sheet.id, link: null }))}>
        <LinkSimple size={16} /> {t("Link einfügen …", "Insert link …")}
      </button>
      </>)}
      <button type="button" role="menuitem" onClick={() => { close(); addSheet(sheet.id).catch(reportFailure); }}>
        <Plus size={16} /> {t("Neues Blatt danach", "New sheet after")}
      </button>
      {member && (<>
      <button type="button" role="menuitem" onClick={() => (close(), choosePdf(index === 0 ? { at: "start" } : { after: sheets[index - 1].id }))}>
        <FilePdf size={16} /> {t("PDF davor einfügen …", "Insert PDF before …")}
      </button>
      <button type="button" role="menuitem" onClick={() => (close(), choosePdf({ after: sheet.id }))}>
        <FilePdf size={16} /> {t("PDF danach einfügen …", "Insert PDF after …")}
      </button>
      </>)}
      <button type="button" role="menuitem" onClick={() => { close(); duplicate(sheet.id).catch(reportFailure); }}>
        <CopySimple size={16} /> {t("Duplizieren", "Duplicate")}
      </button>
      {!sheet.background && member && (
        <button type="button" role="menuitem" onClick={() => (close(), openPaper(sheet.id))}>
          <Rows size={16} /> {t("Papier ändern …", "Change paper …")}
        </button>
      )}
      {member && (
        <button type="button" role="menuitem" onClick={() => (close(), setTransferring([sheet.id]))}>
          <FolderSimple size={16} /> {t("In anderes Notizbuch …", "To another notebook …")}
        </button>
      )}
      <button type="button" role="menuitem" disabled={index === 0} onClick={() => { close(); move(sheet.id, index - 1).catch(reportFailure); }}>
        <ArrowUp size={16} /> {t("Nach oben", "Move up")}
      </button>
      <button type="button" role="menuitem" disabled={index === sheets.length - 1} onClick={() => { close(); move(sheet.id, index + 1).catch(reportFailure); }}>
        <ArrowDown size={16} /> {t("Nach unten", "Move down")}
      </button>
      <button type="button" role="menuitem" className="danger" disabled={sheets.length <= 1} onClick={() => { close(); remove([sheet.id]).catch(reportFailure); }}>
        <Trash size={16} /> {t("Löschen", "Delete")}
      </button>
    </div>
    );
  };

  if (switchAccount) return null;
  return (
    <FileSrcContext.Provider value={fileUrl}>
    <div className={`notebook-view${thumbs ? " with-thumbs" : ""}`}>
      <div className="notebook-bar flex flex-wrap items-center [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--bg)]">
        {canEdit && <InkToolbar editor={editor} toolKeys page={current} label={t("Schreibwerkzeuge", "Writing tools")} />}
        <div className="notebook-controls flex flex-wrap items-center gap-(--action-gap) p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)] ml-auto" role="toolbar" aria-label={t("Notizbuch", "Notebook")}>
          <button
            type="button"
            className={`icon-button${thumbs ? " active" : ""}`}
            aria-pressed={thumbs}
            aria-label={t("Seitenübersicht", "Page overview")}
            title={t("Seitenübersicht", "Page overview")}
            onClick={toggleThumbs}
          >
            <SidebarSimple size={18} />
          </button>
          <button
            type="button"
            className={`icon-button${overview ? " active" : ""}`}
            aria-pressed={!!overview}
            aria-label={t("Alle Blätter und Inhalt", "All sheets and contents")}
            title={t("Alle Blätter und Inhalt", "All sheets and contents")}
            onClick={() => setOverview(overview ? null : "pages")}
          >
            <SquaresFour size={18} />
          </button>
          {member && <button
            type="button"
            className="icon-button"
            aria-label={t("Präsentieren", "Present")}
            title={t("Präsentieren (Vollbild, andere können folgen)", "Present (full screen, others can follow)")}
            onClick={() => (setOverview(null), setPresentation({ follow: null }))}
          >
            <Presentation size={18} />
          </button>}
          <span className="notebook-position" aria-live="polite">
            {t(`Blatt ${currentIndex + 1} von ${sheets.length}`, `Sheet ${currentIndex + 1} of ${sheets.length}`)}
          </span>
          <button type="button" className="icon-button" aria-label={t("Verkleinern", "Zoom out")} title={t("Verkleinern", "Zoom out") + keyHints.suffix("Mod+-")} onClick={() => zoomStep(-1)}>
            <MagnifyingGlassMinus size={18} />
          </button>
          <span className="notebook-zoom">{Math.round(zoom * 100)} %</span>
          <button type="button" className="icon-button" aria-label={t("Vergrößern", "Zoom in")} title={t("Vergrößern", "Zoom in") + keyHints.suffix("Mod+=")} onClick={() => zoomStep(1)}>
            <MagnifyingGlassPlus size={18} />
          </button>
          <button type="button" className="icon-button" aria-label={t("An Breite anpassen", "Fit to width")} title={t("An Breite anpassen", "Fit to width") + keyHints.suffix("Mod+0")} onClick={() => setZoom(1)}>
            <ArrowsOut size={18} />
          </button>
          {canEdit && (
            <div className="notebook-menu-anchor">
              <button
                type="button"
                className="icon-button"
                aria-label={t("Blatt hinzufügen", "Add sheet")}
                title={t("Blatt hinzufügen", "Add sheet") + keyHints.suffix("Mod+Shift+Enter")}
                aria-haspopup="menu"
                aria-expanded={menu === "add"}
                onClick={() => setMenu(menu === "add" ? null : "add")}
              >
                <Plus size={18} />
              </button>
              {menu === "add" && (
                <div ref={placeMenu} className="ink-menu notebook-menu" role="menu" aria-label={t("Blatt hinzufügen", "Add sheet")}>
                  <button type="button" role="menuitem" onClick={() => { setMenu(null); addSheet(current || null).catch(reportFailure); }}>
                    {t("Nach dem aktuellen Blatt", "After the current sheet")}
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setMenu(null); addSheet(null).catch(reportFailure); }}>
                    {t("Am Ende", "At the end")}
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setMenu(null); addSheet(null, { at: "start" }).catch(reportFailure); }}>
                    {t("Vor dem ersten Blatt", "Before the first sheet")}
                  </button>
                  {member && (
                    <button type="button" role="menuitem" onClick={() => (setMenu(null), insertPdf())}>
                      <FilePdf size={16} /> {t("PDF einfügen …", "Insert PDF …")}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {canEdit && member && <NotebookInsertMenu pageId={pageId} editor={editor} insert={insert} current={() => currentRef.current ?? ""} onError={onError} />}
          {canEdit && member && sheets.find((s) => s.id === current && !s.background) && (
            <button type="button" className="icon-button" aria-label={t("Papier ändern", "Change paper")} title={t("Papier ändern", "Change paper")} onClick={() => openPaper(current)}>
              <Rows size={18} />
            </button>
          )}
          {canEdit && member && (
            <button
              type="button"
              className={`icon-button${taping ? " active" : ""}`}
              aria-pressed={taping}
              aria-label={t("Klebeband", "Tape")}
              title={t("Klebeband: Teile des Blatts abdecken, antippen zum Aufdecken", "Tape: cover parts of the sheet, tap to reveal")}
              onClick={() => setTaping((on) => !on)}
            >
              <Bandaids size={18} />
            </button>
          )}
          {audio.button}
          <div className="notebook-menu-anchor">
            <button
              type="button"
              className="icon-button"
              aria-label={t("Weitere Aktionen", "More actions")}
              title={t("Weitere Aktionen", "More actions")}
              aria-haspopup="menu"
              aria-expanded={menu === "more"}
              onClick={() => setMenu(menu === "more" ? null : "more")}
            >
              <DotsThree size={18} weight="bold" />
            </button>
            {menu === "more" && (
              <div ref={placeMenu} className="ink-menu notebook-menu notebook-menu-end" role="menu" aria-label={t("Weitere Aktionen", "More actions")}>
                {canEdit && member && (
                  <button type="button" role="menuitem" onClick={() => (setMenu(null), insertPdf())}>
                    <FilePdf size={16} /> {t("PDF einfügen …", "Insert PDF …")}
                  </button>
                )}
                {member && (
                  <button type="button" role="menuitem" onClick={() => { setMenu(null); exportPdf().catch(reportFailure); }}>
                    <FileArrowDown size={16} /> {t("Als PDF exportieren", "Export as PDF")}
                  </button>
                )}
                <button type="button" role="menuitem" onClick={() => (setMenu(null), setOverview("outline"))}>
                  <ListBullets size={16} /> {t("Inhaltsverzeichnis", "Table of contents")}
                </button>
                {hasTapes && (
                  <>
                    <button type="button" role="menuitem" onClick={() => (setMenu(null), revealAll(true))}>
                      <Eye size={16} /> {t("Klebeband: alles aufdecken", "Tape: reveal all")}
                    </button>
                    <button type="button" role="menuitem" onClick={() => (setMenu(null), revealAll(false))}>
                      <EyeSlash size={16} /> {t("Klebeband: alles verdecken", "Tape: cover all")}
                    </button>
                  </>
                )}
                {member && workspaceId && !!sheets.find((s) => s.id === current)?.tapes?.length && (
                  <button type="button" role="menuitem" onClick={() => (setMenu(null), setTapeCards(current))}>
                    <Cards size={16} /> {t("Lernkarten aus Klebeband …", "Flashcards from tape …")}
                  </button>
                )}
                {canEdit && member && (
                  <button type="button" role="menuitem" onClick={() => (setMenu(null), setTrashOpen(true))}>
                    <ArrowCounterClockwise size={16} /> {t("Gelöschte Blätter …", "Deleted sheets …")}
                  </button>
                )}
              </div>
            )}
          </div>
          {canEdit && (
            <span className={`ink-status [font-size:var(--text-sm)] whitespace-nowrap notebook-status p-[0_theme(--spacing-fixed-6)]${sync.status === "error" ? " is-error" : ""}`} role="status">
              {busy || status}
            </span>
          )}
          {!canEdit && busy && (
            <span className="ink-status [font-size:var(--text-sm)] whitespace-nowrap notebook-status p-[0_theme(--spacing-fixed-6)]" role="status">
              {busy}
            </span>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file && pdfAttach.current) attachPdf(file).catch(reportFailure);
              else if (file) importPdf(file, pdfPlace.current).catch(reportFailure);
            }}
          />
        </div>
      </div>
      {/* Hidden, not unmounted, while presenting: recording and playback go on. */}
      <div className="notebook-audio-bars" hidden={!!presentation}>
        {audio.bar}
      </div>
      {presenter && !presentation && (
        <p className="notebook-notice flex items-center gap-fixed-8 m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-12)] [font-size:var(--text-md)] notebook-follow-notice" role="status">
          <Presentation size={16} aria-hidden="true" />
          {t(`${presenter.name} präsentiert dieses Notizbuch.`, `${presenter.name} is presenting this notebook.`)}
          <button type="button" className="button primary" onClick={() => (setOverview(null), setPresentation({ follow: presenter.userId }))}>
            {t("Folgen", "Follow")}
          </button>
        </p>
      )}
      {notice && (
        <p className={`notebook-notice flex items-center gap-fixed-8 m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-12)] [font-size:var(--text-md)]${notice.error ? " is-error" : ""}`} role={notice.error ? "alert" : "status"}>
          {notice.text}
          {notice.action && (
            <button type="button" className="text-button" onClick={notice.action.run}>
              {notice.action.label}
            </button>
          )}
          <button type="button" className="icon-button" aria-label={t("Hinweis schließen", "Dismiss")} onClick={() => setNotice(null)}>
            <X size={14} />
          </button>
        </p>
      )}
      {member && (
        <NotebookAttachments
          attachments={attachments}
          fileUrl={fileUrl}
          canEdit={canEdit}
          onDetach={(fileId) => { run({ action: "notebook.detach", fileId }).catch(reportFailure); }}
        />
      )}
      {taping && canEdit && member && (
        // The tape tool (#814): drag over a sheet to stick a strip.
        <div className="notebook-tape-bar flex flex-wrap items-center gap-fixed-8 p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-12)] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--blue-light)] text-foreground [font-size:var(--text-md)] ink-ui" role="toolbar" aria-label={t("Klebeband", "Tape")}>
          <span className="notebook-tape-hint flex-[1_1_theme(--spacing-fixed-220)] min-w-[0]">{t("Über das Blatt ziehen, um Klebeband aufzukleben. Antippen wählt einen Streifen aus.", "Drag over the sheet to stick tape. Tap a strip to select it.")}</span>
          <span className="notebook-tape-colors inline-flex gap-fixed-6" role="radiogroup" aria-label={t("Farbe des Klebebands", "Tape colour")}>
            {TAPE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={tapeColor === c}
                className={`notebook-tape-swatch tape-${c}${tapeColor === c ? " is-chosen" : ""}`}
                aria-label={{ blue: t("Blau", "Blue"), yellow: t("Gelb", "Yellow"), green: t("Grün", "Green"), pink: t("Rosa", "Pink"), grey: t("Grau", "Grey") }[c]}
                onClick={() => setTapeColor(c)}
              />
            ))}
          </span>
          {member && workspaceId && !!sheets.find((s) => s.id === current)?.tapes?.length && (
            <button type="button" className="button compact" onClick={() => setTapeCards(current)}>
              <Cards size={16} aria-hidden /> {t("Lernkarten daraus …", "Flashcards from it …")}
            </button>
          )}
          <button type="button" className="button compact primary" onClick={() => setTaping(false)}>
            {t("Fertig", "Done")}
          </button>
        </div>
      )}
      <div className="notebook-body">
        {thumbs && (
          <nav className="notebook-thumbs flex-[0_0_theme(--spacing-fixed-168)] overflow-y-auto overscroll-contain p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-10)_theme(--spacing-fixed-24)] [border-right:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--bg)]" aria-label={t("Seitenübersicht", "Page overview")}>
            <ol>
              {sheets.map((sheet, index) => {
                const size = sizes.get(sheet.id)!;
                const look = layouts.get(sheet.id)!;
                return (
                  <li
                    key={sheet.id}
                    className={`notebook-thumb${sheet.id === current ? " is-current" : ""}${dragging === sheet.id ? " is-dragging" : ""}${dropAt === index ? " drop-before" : ""}${dropAt === index + 1 && index === sheets.length - 1 ? " drop-after" : ""}`}
                    draggable={canEdit}
                    onDragStart={(e) => {
                      setDragging(sheet.id);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", sheet.id);
                    }}
                    onDragOver={(e) => {
                      if (!dragging) return;
                      e.preventDefault();
                      const box = e.currentTarget.getBoundingClientRect();
                      setDropAt(e.clientY > box.top + box.height / 2 ? index + 1 : index);
                    }}
                    onDragEnd={() => {
                      setDragging(null);
                      setDropAt(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const moving = dragging;
                      const at = dropAt;
                      setDragging(null);
                      setDropAt(null);
                      if (!moving || at === null) return;
                      const from = sheets.findIndex((s) => s.id === moving);
                      move(moving, at > from ? at - 1 : at).catch(reportFailure);
                    }}
                  >
                    <button
                      type="button"
                      className="notebook-thumb-open display-grid justify-items-center gap-fixed-4 w-full p-fixed-6"
                      aria-current={sheet.id === current ? "page" : undefined}
                      aria-label={t(`Blatt ${index + 1}`, `Sheet ${index + 1}`) + (sheet.title ? `: ${sheet.title}` : "")}
                      title={
                        canEdit
                          ? t("Zum Blatt; zum Verschieben ziehen", "Go to the sheet; drag to move") +
                            (keyHints.visible ? ` (${keyHints.keys("Alt+ArrowUp")} / ${keyHints.keys("Alt+ArrowDown")})` : "")
                          : undefined
                      }
                      onClick={() => {
                        show(sheet.id);
                        // On a phone the overview lies over the sheets: it gives way.
                        if (window.matchMedia?.("(max-width: 760px)").matches) setThumbs(false);
                      }}
                      onKeyDown={(e) => {
                        if (!canEdit || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                        e.preventDefault();
                        e.stopPropagation();
                        move(sheet.id, index + (e.key === "ArrowUp" ? -1 : 1)).catch(reportFailure);
                      }}
                    >
                      <span className="notebook-thumb-frame relative block">
                        <SheetPicture
                          sheet={sheet}
                          size={size}
                          layout={look.layout}
                          dark={look.paper.color === "dark" && !sheet.background}
                          doc={editor.doc}
                          width={120}
                          label={t(`Vorschau von Blatt ${index + 1}`, `Preview of sheet ${index + 1}`)}
                        />
                        {sheet.bookmark && <BookmarkRibbon label={t("Lesezeichen", "Bookmark")} />}
                      </span>
                      <span className="notebook-thumb-number [font-size:var(--text-sm)] text-secondary-text [font-variant-numeric:tabular-nums]">
                        {index + 1}
                        {sheet.title && <span className="notebook-thumb-title block max-w-fixed-120 overflow-hidden text-foreground [font-size:var(--text-sm)] text-ellipsis whitespace-nowrap">{sheet.title}</span>}
                      </span>
                    </button>
                    <div className="notebook-menu-anchor notebook-thumb-more top-fixed-6 right-fixed-2">
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={t(`Aktionen für Blatt ${index + 1}`, `Actions for sheet ${index + 1}`)}
                        aria-haspopup="menu"
                        aria-expanded={menu === `sheet:${sheet.id}`}
                        hidden={!canEdit}
                        onClick={() => setMenu(menu === `sheet:${sheet.id}` ? null : `sheet:${sheet.id}`)}
                      >
                        <DotsThreeVertical size={16} weight="bold" />
                      </button>
                      {menu === `sheet:${sheet.id}` && sheetMenu(sheet, index)}
                    </div>
                  </li>
                );
              })}
            </ol>
            {canEdit && (
              <button type="button" className="notebook-thumb-add flex items-center justify-center gap-fixed-6 w-full mt-fixed-14 p-fixed-8" onClick={() => { addSheet(null).catch(reportFailure); }}>
                <Plus size={16} /> {t("Blatt am Ende", "Sheet at the end")}
              </button>
            )}
          </nav>
        )}
        {overview && (
          <NotebookOverview
            sheets={sheets}
            sizes={sizes}
            layouts={layouts}
            doc={editor.doc}
            recognized={recognized}
            outline={outline}
            current={current}
            canEdit={canEdit && member}
            tab={overview}
            onTab={setOverview}
            actions={overviewActions}
            sheetMenu={sheetMenu}
            onClose={() => setOverview(null)}
          />
        )}
        <div className="notebook-scroll relative flex-1 min-w-[0] overflow-auto overscroll-contain [touch-action:pan-x_pan-y]" ref={scroller} onScroll={onScroll} {...insert.dropProps}>
          <div className="notebook-sheets" ref={sheetsBox} style={{ width }}>
            {sheets.map((sheet, index) => {
              const size = sizes.get(sheet.id)!;
              const look = layouts.get(sheet.id)!;
              const dark = !sheet.background && look.paper.color === "dark";
              return (
                <section
                  key={sheet.id}
                  className={`notebook-sheet${dark ? " is-dark" : ""}`}
                  data-sheet={sheet.id}
                  tabIndex={-1}
                  aria-label={t(`Blatt ${index + 1} von ${sheets.length}`, `Sheet ${index + 1} of ${sheets.length}`)}
                  style={{ width, aspectRatio: `${size.width} / ${size.height}` }}
                >
                  {sheet.background ? (
                    <PdfBackground src={fileUrl(sheet.background.file)} page={sheet.background.page} width={width} eager={index < 2} />
                  ) : (
                    <>
                      <PaperSvg layout={look.layout!} />
                      {look.layout?.image && <PaperImageLayer image={look.layout.image} size={size} width={width} eager={index < 2} />}
                    </>
                  )}
                  <InkLayer
                    page={sheet.id}
                    size={size}
                    editor={editor}
                    editing={canEdit}
                    playback={audio.playback}
                    onImageAction={
                      canEdit && member
                        ? (_action, item) => {
                            if (!item.file) return;
                            savePictureAsSticker(item.file, pageId, title || t("Bild", "Picture"))
                              .then(() => setNotice({ text: t("Als Sticker gespeichert – zu finden unter Einfügen › Sticker › Meine Sticker.", "Saved as a sticker – find it under Insert › Stickers › My stickers.") }))
                              .catch(reportFailure);
                          }
                        : undefined
                    }
                    onSaveSticker={
                      canEdit && member
                        ? (items) => {
                            saveSelectionAsSticker(items, pageId, t("Auswahl", "Selection"))
                              .then(() => setNotice({ text: t("Als Sticker gespeichert – zu finden unter Einfügen › Sticker › Meine Sticker.", "Saved as a sticker – find it under Insert › Stickers › My stickers.") }))
                              .catch(reportFailure);
                          }
                        : undefined
                    }
                    onConvert={canEdit && member && canRecognize ? () => { convert(sheet.id).catch(reportFailure); } : undefined}
                    aiPageId={canEdit && member ? pageId : undefined}
                    aiInsert={canEdit && member ? aiDiagram(sheet.id) : undefined}
                    onOutline={canEdit && member ? (title, y) => outlineFromSelection(sheet.id, title, y) : undefined}
                    label={t(`Handschrift auf Blatt ${index + 1}`, `Handwriting on sheet ${index + 1}`)}
                  />
                  <SheetSources items={editor.doc.pages[sheet.id]} size={size} fileUrl={fileUrl} />
                  {sheet.background && (
                    // The PDF's own links (#813): they take taps when no
                    // writing tool is in hand – for who only reads, and
                    // with the lasso or the laser pointer – like the link
                    // areas below; never while the pen or the eraser writes.
                    <SheetPdfLinks
                      src={fileUrl(sheet.background.file)}
                      page={sheet.background.page}
                      active={!canEdit || editor.tool === "lasso" || editor.tool === "laser"}
                      reachable={(p) => !!pdfPageSheet(sheets, sheet.background!.file, p)}
                      onPlace={(place) => followPdf(sheet.background!.file, place)}
                    />
                  )}
                  {(sheet.tapes?.length || (taping && canEdit && member)) && (
                    <SheetTapes
                      tapes={sheet.tapes || []}
                      size={size}
                      revealed={revealed}
                      active={!canEdit || !member || editor.tool === "lasso" || editor.tool === "laser"}
                      taping={taping && canEdit && member}
                      color={tapeColor}
                      sheetNumber={index + 1}
                      onToggle={toggleTape}
                      onChange={canEdit && member ? (tapes) => { saveTapes(sheet.id, tapes).catch(reportFailure); } : undefined}
                    />
                  )}
                  {sheet.links && (
                    <SheetLinks
                      links={sheet.links}
                      size={size}
                      editable={canEdit && member}
                      areas={!canEdit || !member || editor.tool === "lasso" || editor.tool === "laser"}
                      sheetName={sheetName}
                      onFollow={followLink}
                      onChange={(links) => { saveLinks(sheet.id, links).catch(reportFailure); }}
                      onEdit={(link) => setLinking({ sheet: sheet.id, link })}
                    />
                  )}
                </section>
              );
            })}
            {canEdit && (
              <button type="button" className="notebook-add-end flex items-center gap-fixed-8 m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-30)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-18)]" onClick={() => { addSheet(null).catch(reportFailure); }}>
                <Plus size={18} /> {t("Blatt hinzufügen", "Add sheet")}
              </button>
            )}
          </div>
        </div>
      </div>
      <PaperDialog
        open={!!paperFor}
        sheetNumber={Math.max(0, sheets.findIndex((s) => s.id === paperFor?.[0])) + 1}
        sheetCount={paperFor?.length || 1}
        paper={effectivePaper(paper, sheets.find((s) => s.id === paperFor?.[0])?.paper)}
        templateName={templateName}
        pageId={pageId}
        onError={onError}
        onClose={() => setPaperFor(null)}
        onApply={(draft, scope) => { savePaper(draft, scope).catch(reportFailure); }}
      />
      <Modal sheet open={!!inserting} onClose={() => setInserting(null)} title={t("PDF einfügen", "Insert PDF")} className="notebook-insert-dialog">
        <div className="notebook-paper-form display-grid gap-fixed-14">
          <fieldset className="notebook-insert-mode display-grid gap-fixed-8 m-[0_0_theme(--spacing-fixed-14)] p-[0] [border:0]">
            <legend className="sr-only">{t("Wie das PDF ins Notizbuch kommt", "How the PDF goes into the notebook")}</legend>
            <label>
              <input type="radio" name="notebook-pdf-mode" checked={pdfMode === "sheets"} onChange={() => setPdfMode("sheets")} />
              <span>
                <strong>{t("Als Blätter", "As sheets")}</strong>
                <small>
                  {t(
                    "Jede Seite des PDFs wird ein eigenes Blatt mit der Seite als Hintergrund; darauf schreibst du wie auf jedem Blatt.",
                    "Each page of the PDF becomes a sheet of its own with the page as background; you write on it like on any sheet.",
                  )}
                </small>
              </span>
            </label>
            <label>
              <input type="radio" name="notebook-pdf-mode" checked={pdfMode === "attach"} onChange={() => setPdfMode("attach")} />
              <span>
                <strong>{t("Als Anhang", "As an attachment")}</strong>
                <small>
                  {t(
                    "Das PDF bleibt ganz und öffnet sich im Seitenfenster neben deinen Blättern – zum Lesen, Anmerken und Übernehmen von Ausschnitten.",
                    "The PDF stays whole and opens in the side panel beside your sheets – to read, annotate and take regions from.",
                  )}
                </small>
              </span>
            </label>
          </fieldset>
          {pdfMode === "sheets" && (
          <label className="notebook-insert-place">
            {t("Einfügen", "Insert")}
            <Select value={inserting || "end"} onChange={(e) => setInserting(e.target.value)}>
              <option value="start">{t("Vor dem ersten Blatt", "Before the first sheet")}</option>
              {sheets.slice(0, -1).map((s, i) => (
                <option key={s.id} value={`after:${s.id}`}>
                  {t(`Nach Blatt ${i + 1}`, `After sheet ${i + 1}`)}
                </option>
              ))}
              <option value="end">{t(`Am Ende (nach Blatt ${sheets.length})`, `At the end (after sheet ${sheets.length})`)}</option>
            </Select>
          </label>
          )}
          {pdfMode === "sheets" && (
          <p className="notebook-insert-hint text-secondary-text [font-size:var(--text-md)]">
            {t(
              `Höchstens ${MAX_IMPORT_PAGES} Seiten auf einmal, ${MAX_SHEETS} Blätter je Notizbuch.`,
              `At most ${MAX_IMPORT_PAGES} pages at a time, ${MAX_SHEETS} sheets per notebook.`,
            )}
          </p>
          )}
          <div className="modal-actions">
            <button type="button" className="button" onClick={() => setInserting(null)}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button
              type="button"
              className="button primary"
              onClick={() => {
                const choice = inserting || "end";
                setInserting(null);
                choosePdf(placeOf(choice), pdfMode === "attach");
              }}
            >
              <FilePdf size={16} /> {t("PDF wählen …", "Choose PDF …")}
            </button>
          </div>
        </div>
      </Modal>
      <TitleDialog
        open={!!titleFor}
        title={titleFor?.kind === "chapter" ? t("Seite als Kapitel markieren", "Mark page as a chapter") : t("Blatt umbenennen", "Rename sheet")}
        label={titleFor?.kind === "chapter" ? t("Titel des Kapitels", "Chapter title") : t("Titel des Blatts", "Sheet title")}
        hint={
          titleFor?.kind === "chapter"
            ? t("Das Kapitel erscheint im Inhaltsverzeichnis (Übersicht → Inhalt).", "The chapter shows in the table of contents (overview → Contents).")
            : t("Leer lassen für die Nummer.", "Leave empty for the number.")
        }
        initial={titleFor ? sheets.find((s) => s.id === titleFor.sheet)?.title || "" : ""}
        submit={titleFor?.kind === "chapter" ? t("Hinzufügen", "Add") : t("Speichern", "Save")}
        onClose={() => setTitleFor(null)}
        onSave={(value) => { saveTitle(value).catch(reportFailure); }}
      />
      <TransferDialog
        open={!!transferring}
        pageId={pageId}
        count={transferring?.length || 0}
        canMove={!!transferring && transferring.length < sheets.length}
        onClose={() => setTransferring(null)}
        onTransfer={(target, mode, place) => { transfer(target, mode, place).catch(reportFailure); }}
      />
      <LinkDialog
        open={!!linking}
        pageId={pageId}
        sheets={sheets}
        sheetId={linking?.sheet || ""}
        link={linking?.link || null}
        onClose={() => setLinking(null)}
        onSave={(value) => { saveLink(value).catch(reportFailure); }}
        onDelete={
          linking?.link
            ? () => {
                const at = linking;
                setLinking(null);
                if (at?.link) saveLinks(at.sheet, (sheets.find((s) => s.id === at.sheet)?.links || []).filter((l) => l.id !== at.link!.id)).catch(reportFailure);
              }
            : undefined
        }
      />
      {tapeCards && workspaceId && (() => {
        const sheet = sheets.find((s) => s.id === tapeCards);
        const size = sizes.get(tapeCards);
        if (!sheet?.tapes?.length || !size) return null;
        const look = layouts.get(sheet.id);
        return (
          <TapeCardsDialog
            workspaceId={workspaceId}
            title={title || t("Notizbuch", "Notebook")}
            sheetNumber={sheets.indexOf(sheet) + 1}
            tapes={sheet.tapes}
            size={size}
            picture={async () =>
              (await loadTapeCards()).sheetPicture(
                { size, layout: look?.layout ?? null, background: sheet.background, items: editor.doc.pages[sheet.id] || [], dark: !sheet.background && look?.paper.color === "dark" },
                fileUrl,
              )
            }
            onClose={() => setTapeCards(null)}
            onDone={(answer) => {
              setTapeCards(null);
              setNotice({
                text:
                  answer.cards === 1
                    ? t(`1 Lernkarte in „${answer.title}“ erstellt.`, `1 flashcard created in “${answer.title}”.`)
                    : t(`${answer.cards} Lernkarten in „${answer.title}“ erstellt.`, `${answer.cards} flashcards created in “${answer.title}”.`),
                action: { label: t("Stapel öffnen", "Open the deck"), run: () => (window.location.hash = `page=${answer.deckId}`) },
              });
            }}
          />
        );
      })()}
      <TrashDialog open={trashOpen} pageId={pageId} onClose={() => setTrashOpen(false)} onRestore={restore} />
      {presentation && (!presentation.follow || followed) && (
        <NotebookPresentation
          pageId={pageId}
          title={title}
          sheets={sheets}
          sizes={sizes}
          layouts={layouts}
          doc={editor.doc}
          start={current}
          follow={presentation.follow ? followed : null}
          onPoint={live.onPoint}
          onFollowLink={(target) => {
            setPresentation(null);
            window.location.hash = `page=${target.page}`;
          }}
          onClose={(sid) => {
            setPresentation(null);
            requestAnimationFrame(() => show(sid));
          }}
        />
      )}
    </div>
    </FileSrcContext.Provider>
  );
}
