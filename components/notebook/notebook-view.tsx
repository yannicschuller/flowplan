"use client";
// A notebook page (lib/notebook.ts): sheets of paper – or pages of an
// imported PDF – one below the other, written on with the ink engine
// (components/ink, lib/ink/README.md). Thumbnails to jump, add, duplicate,
// delete, reorder (drag or keys) and change the paper; zoom; export as PDF.
// The page overview (notebook-overview.tsx: grid, bookmarks, search,
// selection, table of contents), links on sheets (sheet-links.tsx) and
// presenting with follow mode (notebook-presentation.tsx) organise it
// (lib/notebook-organize.ts). Ink is saved as it is drawn
// (components/ink/use-surface-sync.ts). Loaded on first use
// (workspace-app.tsx), with the ink code. Tape (#814, sheet-tapes.tsx):
// strips over the handwriting, tapped to reveal; their sheet can become
// image occlusion flashcards (tape-cards.tsx).
import { postUpload } from "@/lib/upload-progress";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { loadView } from "../load-view";
import dynamic from "next/dynamic";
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
import { useT } from "../i18n";
import { choiceKeys } from "../choice-keys";
import { FileSrcContext, fileSrc } from "../ink/ink-picture";
import { shareFileUrl, shareNotebookUrl, type ShareGuest } from "../share-guest";
import { api, downloadBlob, Modal, needsConnection } from "../ui";
import { InkLayer } from "../ink/ink-layer";
import { InkWords } from "../ink/ink-words";
import type { InkAiInsert } from "../ink/ai-convert";
import { InkToolbar } from "../ink/ink-toolbar";
import { useMenuPlacement } from "../ink/menu-placement";
import { useInkEditor, useInkShortcuts } from "../ink/use-ink-editor";
import { useSurfaceSync } from "../ink/use-surface-sync";
import { convertSelection } from "../ink/convert";
import { PaperSvg, PdfBackground } from "./paper";
import { PaperDialog, type PaperScope } from "./paper-dialog";
import { takeNotebookImport } from "./pending-import";
import { loadPdf } from "../pdf-viewer";
import { SheetPdfLinks } from "../pdf-links";
import { pdfOutline, pdfPageSheet, type PdfDocLike, type PdfPlace } from "@/lib/pdf-links";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { emptyInk, parseInk, type InkDoc } from "@/lib/ink/model";
import { recognitionAvailable } from "@/lib/ink/recognition";
import { clientToPage, type PageSize } from "@/lib/ink/coords";
import { itemBounds } from "@/lib/ink/geometry";
import { isShape, nextPick } from "@/lib/ink/selection";
import { announce } from "@/lib/announce";
import {
  effectivePaper,
  moveTo,
  paperLayout,
  paperSize,
  MAX_IMPORT_PAGES,
  MAX_SHEETS,
  type Paper,
  type PaperOverride,
} from "@/lib/notebook-paper";
import type { NotebookPayload, NotebookSheet } from "@/lib/notebook";
import { idempotencyHeaders } from "@/lib/idempotency-key";
import { Select } from "../select";
import { stepZoom } from "@/lib/pinch-zoom";
import { usePinchZoom } from "./use-pinch-zoom";
import { useNotebookAudio } from "./notebook-audio";
import { NotebookInsertMenu, useNotebookInsert } from "./notebook-insert";
import { browserImageLoader, savePictureAsSticker, saveSelectionAsSticker } from "./notebook-media";
import { CustomPaperSection, PaperImageLayer } from "./custom-paper";
import { NotebookOverview, type OverviewActions } from "./notebook-overview";
import { BookmarkRibbon, SheetPicture } from "./sheet-thumb";
import { SheetLinks } from "./sheet-links";
import { SheetTapes } from "./sheet-tapes";
import { LinkDialog, TitleDialog, TransferDialog, TrashDialog } from "./notebook-dialogs";
// "Lernkarten aus Klebeband" (#814): loaded when opened.
const TapeCardsDialog = dynamic(() => loadView(() => import("./tape-cards").then((m) => m.TapeCardsDialog)), { ssr: false });
import { NotebookPresentation } from "./notebook-presentation";
import { useNotebookLive } from "./use-notebook-live";
import { NotebookAttachments, SheetSources } from "./notebook-attachments";
import { preparePicture, uploadToPage } from "./notebook-media";
import { openPdfPanel } from "../pdf-viewer";
import { clipFileName, pdfFileId, registerClipTarget, trackClipTarget, type PdfClip } from "@/lib/pdf-clip";
import type { NotebookAttachment } from "@/lib/notebook";
import { notebookStructure, sheetAfterGone, type NotebookStructure } from "@/lib/notebook-structure";
import { addOutlineHeading, NOTEBOOK_STRUCTURE_EVENT, type NotebookStructureEvent } from "./outline-api";
import { freeBox, TAPE_COLORS, tapeId, type NotebookLink, type NotebookLinkTarget, type NotebookTape, type OutlineEntry, type TapeColor } from "@/lib/notebook-organize-model";
import { shortcutLetter } from "@/lib/keymap";
import { useBackLayer } from "../use-back-layer";

export type { NotebookPayload };
type CommandAnswer = {
  paper: Paper;
  sheets: NotebookSheet[];
  outline?: OutlineEntry[];
  created?: string[];
  trashed?: string[];
  ink?: Record<string, { doc: InkDoc; version: number }>;
  attachments?: NotebookAttachment[];
  updatedAt?: number;
};
// Where new sheets go (lib/notebook.ts sheetPlace): before the first sheet,
// after a sheet, or at the end (after: null).
type Place = { at: "start" } | { after: string | null };


const sizeOf = (paper: Paper, sheet: Pick<NotebookSheet, "paper" | "background">): PageSize =>
  sheet.background ? { width: sheet.background.width, height: sheet.background.height } : paperSize(effectivePaper(paper, sheet.paper));
const sheetElement = (scroller: HTMLElement | null, sheetId: string) => scroller?.querySelector<HTMLElement>(`.notebook-sheet[data-sheet="${sheetId}"]`);
const ZOOMS = { min: 0.5, max: 3, step: 0.25 };
const GUEST_COMMANDS = new Set(["notebook.sheet.add", "notebook.sheet.duplicate", "notebook.sheet.delete", "notebook.sheet.move"]);
const THUMBS_KEY = "flowplan-notebook-thumbs";
const fileName = (title: string) => (title || "Notebook").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 120) || "Notebook";

export default function NotebookView({
  pageId,
  userId = "",
  title,
  notebook,
  editable,
  onError,
  guest,
  workspaceId,
}: {
  pageId: string;
  // The signed-in member (none for a guest of an edit link).
  userId?: string;
  title: string;
  notebook: NotebookPayload;
  editable: boolean;
  onError: (message: string) => void;
  // A guest of an edit link (#280, lib/share-canvas.ts): writing and the
  // sheets through the link; no uploads, paper templates, links, recordings,
  // presenting, exports or AI.
  guest?: ShareGuest;
  // The notebook's workspace: its flashcard decks for "Lernkarten aus
  // Klebeband" (#814).
  workspaceId?: string;
}) {
  const t = useT();
  const keyHints = useKeyboardHints();
  // The menus of the bar open under their button, those of the overview
  // from the left edge of theirs; all stay inside the window.
  const placeMenu = useMenuPlacement();
  const placeStartMenu = useMenuPlacement("start");
  const canEdit = editable && notebook.canEdit;
  // What only members have.
  const member = !guest;
  const fileUrl = useMemo(() => (guest ? (file: string) => shareFileUrl(guest, file) : fileSrc), [guest]);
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
  const [opened] = useState(() => notebookStructure(notebook));
  // What the server last said the notebook is (lib/notebook-structure.ts);
  // the states below are ahead of it while an own step is saved.
  const server = useRef(opened);
  const [paper, setPaper] = useState<Paper>(opened.paper);
  const [sheets, setSheets] = useState<NotebookSheet[]>(opened.sheets);
  const [outline, setOutline] = useState<OutlineEntry[]>(opened.outline);
  // PDFs kept whole beside the sheets (#392), opened in the side panel.
  const [attachments, setAttachments] = useState<NotebookAttachment[]>(opened.attachments);
  // Recognised handwriting as loaded (search in the overview).
  const recognized = useMemo(() => Object.fromEntries(notebook.sheets.flatMap((s) => (s.recognized ? [[s.id, s.recognized]] : []))), [notebook.sheets]);
  const initial = useMemo(() => {
    const doc = emptyInk();
    for (const sheet of notebook.sheets) {
      const items = parseInk(sheet.ink).pages[sheet.id];
      if (items?.length) doc.pages[sheet.id] = items;
    }
    return doc;
    // The ink as the page was opened; later changes come through the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const editor = useInkEditor(initial, { active: canEdit });
  useInkShortcuts(editor, canEdit, { tools: true });
  const sizes = useMemo(() => new Map(sheets.map((s) => [s.id, sizeOf(paper, s)])), [sheets, paper]);
  const sizesRef = useRef(sizes);
  sizesRef.current = sizes;
  const [notice, setNotice] = useState<{ text: string; error?: boolean; action?: { label: string; run: () => void } } | null>(null);
  const sync = useSurfaceSync({
    pageId,
    editor,
    canEdit,
    urls: guestUrls,
    sizeOf: (surface) => sizesRef.current.get(surface) || null,
    onConflict: (by) =>
      setNotice({
        text: by
          ? t(`${by} hat auf diesem Blatt gleichzeitig geschrieben; beides ist erhalten.`, `${by} wrote on this sheet at the same time; both are kept.`)
          : t("Jemand hat auf diesem Blatt gleichzeitig geschrieben; beides ist erhalten.", "Someone wrote on this sheet at the same time; both are kept."),
      }),
  });
  const primed = useRef(false);
  if (!primed.current) {
    primed.current = true;
    for (const sheet of notebook.sheets) sync.prime(sheet.id, sheet.version, initial.pages[sheet.id]);
  }
  const [canRecognize, setCanRecognize] = useState(false);
  useEffect(() => setCanRecognize(recognitionAvailable()), []);

  // ---- Layout, zoom, current sheet ----
  const scroller = useRef<HTMLDivElement>(null);
  // Audio recordings, synced to the ink (notebook-audio.tsx).
  const audio = useNotebookAudio({ pageId, userId, editor, canEdit: canEdit && member, scroller, onError, off: !member });
  const [fit, setFit] = useState(760);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setFit(Math.max(220, Math.min(980, el.clientWidth - 40)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const width = Math.round(fit * zoom);
  const [current, setCurrent] = useState(sheets[0]?.id || "");
  const currentRef = useRef(current);
  currentRef.current = current;
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const list = [...el.querySelectorAll<HTMLElement>(".notebook-sheet")];
    const middle = el.scrollTop + el.clientHeight / 3;
    const found = list.findLast((s) => s.offsetTop <= middle) || list[0];
    if (found?.dataset.sheet) setCurrent(found.dataset.sheet);
  }, []);
  // `y`: a place on the sheet in points (a heading of the contents).
  const show = useCallback((sheetId: string, focus = false, y = 0) => {
    const el = sheetElement(scroller.current, sheetId);
    if (!el || !scroller.current) return;
    const size = sizesRef.current.get(sheetId);
    const offset = y > 0 && size ? (y * el.clientWidth) / size.width - 40 : 0;
    scroller.current.scrollTo({ top: el.offsetTop - 12 + Math.max(0, offset), behavior: "auto" });
    setCurrent(sheetId);
    if (focus) el.focus({ preventScroll: true });
  }, []);
  // A sheet the command just made (added, copied, restored, imported): shown
  // once it is rendered. An animation frame after the answer is not enough –
  // the render of the new sheets is scheduled on its own and can come after
  // that frame, and the view would then stay where it was.
  const [showNew, setShowNew] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!showNew || !sheets.some((s) => s.id === showNew)) return;
    show(showNew);
    setShowNew(null);
  }, [sheets, showNew, show]);
  // Buttons and keys go in steps; two fingers and trackpads zoom freely,
  // anchored where they pinch, and two fingers pan (use-pinch-zoom.ts).
  const zoomStep = useCallback((direction: 1 | -1) => setZoom((z) => stepZoom(z, direction, ZOOMS.step, ZOOMS)), []);
  const sheetsBox = useRef<HTMLDivElement>(null);
  usePinchZoom({ scroller, content: sheetsBox, sheetSelector: ".notebook-sheet", zoom, setZoom, limits: ZOOMS });

  // ---- Thumbnails ----
  const [thumbs, setThumbs] = useState(false);
  useEffect(() => {
    try {
      const stored = localStorage.getItem(THUMBS_KEY);
      setThumbs(stored ? stored === "1" : window.innerWidth >= 1100);
    } catch {
      setThumbs(window.innerWidth >= 1100);
    }
  }, []);
  const toggleThumbs = () =>
    setThumbs((on) => {
      try {
        localStorage.setItem(THUMBS_KEY, on ? "0" : "1");
      } catch {}
      return !on;
    });

  // ---- Commands ----
  const [busy, setBusy] = useState("");
  const { adopt, follow, forget, has, known, prime } = sync;
  const { applyRemote } = editor;
  // Shows the state the server said. Sheets that came from elsewhere are
  // saved and followed from now on, empty until their ink is here; those
  // that went take their ink along. Says whether any came.
  const showState = useCallback(
    (next: NotebookStructure) => {
      const before = server.current.sheets;
      server.current = next;
      setPaper(next.paper);
      setSheets(next.sheets);
      setOutline(next.outline);
      setAttachments(next.attachments);
      const there = new Set(next.sheets.map((s) => s.id));
      for (const { id } of before)
        if (!there.has(id)) {
          forget(id);
          applyRemote(id, []);
        }
      if (!there.has(currentRef.current)) setCurrent(sheetAfterGone(before, next.sheets, currentRef.current));
      const came = next.sheets.filter((s) => !has(s.id));
      for (const { id } of came) prime(id, 0);
      return came.length > 0;
    },
    [applyRemote, forget, has, prime],
  );
  const apply = useCallback(
    (answer: CommandAnswer) => {
      for (const sid of answer.created || []) {
        const ink = answer.ink?.[sid];
        const items = ink ? parseInk(ink.doc).pages[sid] || [] : [];
        if (items.length) applyRemote(sid, items);
        prime(sid, ink?.version ?? 0, items);
      }
      // Somebody else's sheets among them: the answer has no ink of theirs.
      if (showState(notebookStructure(answer, server.current))) void follow(true);
    },
    [applyRemote, follow, prime, showState],
  );
  // The page's fresh data: a moment after it opened from its kept copy
  // (lib/swr-cache.ts), and whenever it is loaded again – somebody else, or
  // another device, may have changed the notebook. Newer ink of a sheet is
  // merged with what was written since (#856), not only at the next poll.
  // Not while an own step is on its way – it would be undone on the screen –
  // but after it: one that failed gives way to what the server has.
  const loaded = useRef(notebook);
  const steps = useRef(0);
  const takeLoaded = useCallback(() => {
    if (steps.current) return;
    showState(notebookStructure(loaded.current, server.current));
    for (const sheet of loaded.current.sheets)
      if (has(sheet.id) && sheet.version > known(sheet.id)) adopt(sheet.id, sheet.version, parseInk(sheet.ink).pages[sheet.id]);
  }, [adopt, has, known, showState]);
  const ownStep = useCallback(
    async <T,>(step: () => Promise<T>) => {
      steps.current++;
      try {
        return await step();
      } finally {
        steps.current--;
        takeLoaded();
      }
    },
    [takeLoaded],
  );
  // The sheet in view stays in its place when sheets above it come or go
  // (Safari does not see to that itself; where the browser does, it is the
  // same place).
  const kept = useRef<{ id: string; top: number; scroll: number } | null>(null);
  useEffect(() => {
    if (loaded.current === notebook) return;
    loaded.current = notebook;
    const before = server.current.sheets;
    takeLoaded();
    const el = sheetElement(scroller.current, currentRef.current);
    if (el && server.current.sheets !== before) kept.current = { id: currentRef.current, top: el.offsetTop, scroll: scroller.current!.scrollTop };
  }, [notebook, takeLoaded]);
  useLayoutEffect(() => {
    const at = kept.current,
      el = at && sheetElement(scroller.current, at.id);
    kept.current = null;
    if (el && el.offsetTop !== at.top) scroller.current!.scrollTop = at.scroll + el.offsetTop - at.top;
  }, [sheets]);
  const run = useCallback(
    async (body: Record<string, unknown>) => {
      try {
        // Guests: the sheet commands of the link (lib/share-canvas.ts).
        const { action, ...rest } = body as { action: string } & Record<string, unknown>;
        if (guest && !GUEST_COMMANDS.has(action)) return null;
        return await ownStep(async () => {
          const answer = guest
            ? await api<CommandAnswer>(shareNotebookUrl(guest), { pageId, op: action.replace(/^notebook\./, ""), ...rest })
            : await api<CommandAnswer>("/api/command", { pageId, ...body });
          apply(answer);
          return answer;
        });
      } catch (e) {
        onError((e as Error).message);
        return null;
      }
    },
    [apply, onError, ownStep, pageId, guest],
  );
  const addSheet = useCallback(
    async (after: string | null, place: Place = { after }) => {
      const answer = await run({ action: "notebook.sheet.add", ...place });
      const created = answer?.created?.[0];
      if (created) setShowNew(created);
    },
    [run],
  );
  const duplicate = async (sheetId: string) => {
    // The copy is made from what is saved.
    await sync.flush();
    const answer = await run({ action: "notebook.sheet.duplicate", sheetId });
    const created = answer?.created?.[0];
    if (created) setShowNew(created);
  };
  // Deleting goes into the notebook's trash: the notice undoes it, "Gelöschte
  // Blätter …" restores later (lib/notebook-organize.ts).
  const restore = useCallback(
    async (trashIds: string[]) => {
      const answer = await run({ action: "notebook.trash.restore", trashIds });
      const first = answer?.created?.[0];
      if (first) setShowNew(first);
      return !!answer;
    },
    [run],
  );
  const remove = async (ids: string[]) => {
    if (!ids.length) return;
    await sync.flush();
    const answer = await run(ids.length === 1 ? { action: "notebook.sheet.delete", sheetId: ids[0] } : { action: "notebook.sheets.delete", sheetIds: ids });
    if (!answer) return;
    const trashed = answer.trashed || [];
    setNotice({
      text: ids.length === 1 ? t("Blatt gelöscht.", "Sheet deleted.") : t(`${ids.length} Blätter gelöscht.`, `${ids.length} sheets deleted.`),
      action: trashed.length && member ? { label: t("Rückgängig", "Undo"), run: () => (setNotice(null), void restore(trashed)) } : undefined,
    });
  };
  const moveOrder = async (order: string[]) => {
    if (order.join() === sheetsRef.current.map((s) => s.id).join()) return;
    // At once on the screen; the server confirms.
    const byId = new Map(sheetsRef.current.map((s) => [s.id, s]));
    setSheets(order.map((sid) => byId.get(sid)!));
    await run({ action: "notebook.sheet.move", order });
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
    setSheets((list) => list.map((s) => (ids.includes(s.id) ? { ...s, bookmark: on || undefined } : s)));
    await run({ action: "notebook.sheet.meta", sheetIds: ids, bookmark: on });
  };
  const duplicateMany = async (ids: string[]) => {
    await sync.flush();
    const answer = await run(ids.length === 1 ? { action: "notebook.sheet.duplicate", sheetId: ids[0] } : { action: "notebook.sheets.duplicate", sheetIds: ids });
    if ((answer?.created?.length || 0) > 1) setNotice({ text: t(`${answer!.created!.length} Blätter dupliziert.`, `${answer!.created!.length} sheets duplicated.`) });
  };
  const saveOutline = async (next: OutlineEntry[]) => {
    setOutline(next);
    await run({ action: "notebook.outline", outline: next });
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
    await sync.flush();
    try {
      const answer = await ownStep(async () => {
        const done = await api<CommandAnswer & { target: { id: string; title: string }; copied: number }>("/api/command", {
          action: "notebook.sheets.transfer",
          pageId,
          targetPageId: target,
          sheetIds: ids,
          mode,
          ...(place === "start" ? { at: "start" } : { after: null }),
        });
        apply(done);
        return done;
      });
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
      onError((e as Error).message);
    }
  };
  // Tape (#814): the tool, its colour, the strips revealed (this viewer's
  // own, never saved) and the sheet whose tapes become flashcards.
  const [taping, setTaping] = useState(false),
    [tapeColor, setTapeColor] = useState<TapeColor>("blue"),
    [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set()),
    [tapeCards, setTapeCards] = useState<string | null>(null);
  const saveTapes = async (sheetId: string, tapes: NotebookTape[]) => {
    setSheets((list) => list.map((s) => (s.id === sheetId ? { ...s, tapes: tapes.length ? tapes : undefined } : s)));
    await run({ action: "notebook.sheet.tapes", sheetId, tapes });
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
  useEffect(() => {
    if (!taping) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable='true'], [role='dialog']")) setTaping(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [taping]);
  // Links on a sheet.
  const [linking, setLinking] = useState<{ sheet: string; link: NotebookLink | null } | null>(null);
  const saveLinks = async (sheetId: string, links: NotebookLink[]) => {
    setSheets((list) => list.map((s) => (s.id === sheetId ? { ...s, links: links.length ? links : undefined } : s)));
    await run({ action: "notebook.sheet.links", sheetId, links });
  };
  const saveLink = async (value: { label: string; target: NotebookLinkTarget; area: boolean }) => {
    const at = linking;
    setLinking(null);
    if (!at) return;
    const list = sheetsRef.current.find((s) => s.id === at.sheet)?.links || [];
    const size = sizesRef.current.get(at.sheet) || { width: 595, height: 842 };
    const link: NotebookLink = at.link
      ? { ...at.link, target: value.target, ...(value.label ? { label: value.label } : {}) }
      : {
          id: Math.random().toString(36).slice(2, 12),
          // A new one below the others, near the top left.
          x: 48,
          y: Math.min(size.height - 80, 48 + list.length * 44),
          w: value.area ? 220 : 160,
          h: value.area ? 90 : 28,
          ...(value.label ? { label: value.label } : {}),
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
  // (lib/pdf-links.ts pdfPageSheet), at the height it names.
  const followPdf = (file: string, place: PdfPlace) => {
    const target = pdfPageSheet(sheetsRef.current, file, place.page);
    if (target) show(target, true, place.y || 0);
  };
  const sheetName = useCallback(
    (sid: string) => {
      const i = sheetsRef.current.findIndex((s) => s.id === sid);
      const sheet = sheetsRef.current[i];
      return sheet?.title || t(`Blatt ${i + 1}`, `Sheet ${i + 1}`);
    },
    [t],
  );
  const [trashOpen, setTrashOpen] = useState(false);
  // The lasso's "Als Überschrift ins Inhaltsverzeichnis" (selected text).
  const outlineFromSelection = (sheetId: string, title: string, y: number) =>
    void addOutlineHeading(pageId, { sheetId, title, y })
      .then(() => setNotice({ text: t(`„${title}“ steht jetzt im Inhaltsverzeichnis.`, `“${title}” is now in the contents.`) }))
      .catch((e) => onError((e as Error).message));
  // Other parts of the notebook (the lasso: a heading for the contents).
  useEffect(() => {
    const take = (event: Event) => {
      const detail = (event as NotebookStructureEvent).detail;
      if (detail?.pageId === pageId && detail.answer && typeof detail.answer === "object" && "sheets" in detail.answer) apply(detail.answer as CommandAnswer);
    };
    window.addEventListener(NOTEBOOK_STRUCTURE_EVENT, take);
    return () => window.removeEventListener(NOTEBOOK_STRUCTURE_EVENT, take);
  }, [apply, pageId]);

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
    try {
      const uploaded = await uploadToPage(pageId, file);
      if (uploaded.mime !== "application/pdf") throw new Error(t("Bitte ein PDF wählen.", "Please choose a PDF."));
      const answer = await run({ action: "notebook.attach", fileId: uploaded.id });
      if (answer) openPdfPanel(fileUrl(uploaded.id), file.name);
    } catch (e) {
      onError((e as Error).message || t("Das PDF konnte nicht hochgeladen werden. Versuche es noch einmal.", "The PDF could not be uploaded. Try again."));
    } finally {
      setBusy("");
    }
  };
  const importPdf = useCallback(
    async (file: File, place: Place = { after: currentRef.current || null }) => {
      // Full notebooks take no more sheets: said before anything is uploaded.
      const list = sheetsRef.current;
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
      try {
        await sync.flush();
        const form = new FormData();
        form.append("pageId", pageId);
        form.append("file", file);
        const response = await postUpload(form, { headers: idempotencyHeaders() });
        const uploaded = await response.json();
        if (!response.ok) throw new Error(uploaded.error || t("Das PDF konnte nicht hochgeladen werden. Versuche es noch einmal.", "The PDF could not be uploaded. Try again."));
        if (uploaded.mime !== "application/pdf") throw new Error(t("Bitte ein PDF wählen.", "Please choose a PDF."));
        const doc = await loadPdf(uploaded.url);
        const count = Math.min(doc.numPages, room);
        const pages: PageSize[] = [];
        for (let i = 1; i <= count; i++) {
          if (i === 1 || i % 10 === 0) setBusy(t(`Seiten werden gelesen … ${i} von ${count}`, `Reading pages … ${i} of ${count}`));
          const viewport = (await doc.getPage(i)).getViewport({ scale: 1 });
          pages.push({ width: viewport.width, height: viewport.height });
        }
        // The PDF's outline joins the notebook's contents (#813).
        const outline = (await pdfOutline(doc as unknown as PdfDocLike).catch(() => [])).filter((item) => item.page <= count);
        setBusy(t("Blätter werden erstellt …", "Adding sheets …"));
        const answer = await run({ action: "notebook.import", fileId: uploaded.id, pages, ...place, replaceEmpty: true, ...(outline.length ? { outline } : {}) });
        if (answer && doc.numPages > count)
          setNotice({ text: t(`Nur die ersten ${count} von ${doc.numPages} Seiten wurden übernommen.`, `Only the first ${count} of ${doc.numPages} pages were taken over.`) });
        const first = answer?.created?.[0];
        if (first) setShowNew(first);
      } catch (e) {
        onError((e as Error).message || t("Das PDF konnte nicht importiert werden.", "The PDF could not be imported."));
      } finally {
        setBusy("");
      }
    },
    [editor, onError, pageId, run, show, sync, t],
  );
  // Pictures and stickers: insert menu, paste, drop (notebook-insert.tsx);
  // a PDF among dropped files is imported as sheets.
  const insert = useNotebookInsert({
    pageId,
    editor,
    sizeOf: (sheetId) => sizesRef.current.get(sheetId),
    current: () => currentRef.current,
    canEdit,
    onError,
    onBusy: setBusy,
    onPdf: (file) => void importPdf(file),
    onClip: canEdit && !guest ? (clip, sheetId, at) => void insertClip(clip, sheetId, at) : undefined,
    refuse: guest ? t("Hochladen ist für Gäste nicht möglich.", "Uploading is not available to guests.") : undefined,
  });
  // A diagram the AI made of a selection (#1536): drawn by Mermaid, then a
  // picture on the sheet below the selection, like any inserted one.
  const aiDiagram = (sheetId: string): InkAiInsert => ({
    label: t("Als Bild aufs Blatt", "Put on the sheet as a picture"),
    text: false,
    run: async (answer, box) => {
      if (answer.kind !== "diagram") return;
      const [{ renderDiagram }, { diagramPng }] = await Promise.all([import("@/lib/mermaid-render"), import("@/lib/diagram-tools")]);
      const png = await diagramPng(await renderDiagram(answer.source, "light"));
      const bytes = Uint8Array.from(atob(png.slice(png.indexOf(",") + 1)), (c) => c.charCodeAt(0));
      // An upload that fails is said in the dialog, which keeps the answer.
      const picture = await preparePicture(new File([bytes], `${t("Diagramm", "Diagram")}.png`, { type: "image/png" }));
      const uploaded = await uploadToPage(pageId, picture.file);
      const natural = { width: (picture.width || 800) * 0.75, height: (picture.height || 600) * 0.75 };
      insert.place(sheetId, { file: uploaded.id }, natural, { x: box.x + box.w / 2, y: box.y + box.h + natural.height / 2 + 12 });
    },
  });
  // "Insert PDF": the dialog asks how – as sheets (where: after the
  // current sheet first) or as an attachment.
  const insertPdf = () => {
    const list = sheetsRef.current;
    const at = list.findIndex((s) => s.id === currentRef.current);
    setPdfMode("sheets");
    setInserting(at < 0 || at === list.length - 1 ? "end" : `after:${list[at].id}`);
  };
  // A region of a PDF from the side panel (#392): a picture of the page on
  // the sheet, its caption leading back to the PDF page.
  const insertClip = useCallback(
    async (clip: PdfClip, sheetId = currentRef.current, at: { x: number; y: number } | null = null) => {
      if (!sheetId || guest) return false;
      setBusy(t("Bild wird hochgeladen …", "Uploading picture …"));
      try {
        const uploaded = await uploadToPage(pageId, new File([clip.blob], clipFileName(clip.title, clip.page), { type: "image/png" }));
        const pdf = pdfFileId(clip.src);
        insertRef.current.place(
          sheetId,
          { file: uploaded.id, ...(pdf ? { source: { file: pdf, page: clip.page, title: clip.title } } : {}) },
          clip.points,
          at,
          0.8,
        );
        return true;
      } catch (e) {
        onError((e as Error).message || t("Das Bild konnte nicht hochgeladen werden. Versuche es noch einmal.", "The picture could not be uploaded. Try again."));
        return false;
      } finally {
        setBusy("");
      }
    },
    [guest, onError, pageId, t],
  );
  const placeOf = (choice: string): Place => (choice === "start" ? { at: "start" } : choice.startsWith("after:") ? { after: choice.slice(6) } : { after: null });
  const insertRef = useRef(insert);
  insertRef.current = insert;
  // "Einfügen" in the PDF side panel lands here while this notebook was
  // worked in last (lib/pdf-clip.ts).
  useEffect(() => {
    const el = scroller.current;
    if (!canEdit || guest || !el) return;
    const id = `notebook:${pageId}`;
    const off = registerClipTarget({ id, element: () => scroller.current, insert: (clip) => insertClip(clip) });
    const untrack = trackClipTarget(id, el);
    return () => {
      off();
      untrack();
    };
  }, [canEdit, guest, insertClip, pageId]);
  // "New notebook from PDF".
  useEffect(() => {
    if (!canEdit) return;
    const file = takeNotebookImport(pageId);
    if (file) void importPdf(file);
  }, [canEdit, importPdf, pageId]);
  // All sheets, or those chosen in the overview.
  const exportPdf = async (only?: string[]) => {
    setBusy(t("PDF wird erstellt …", "Creating PDF …"));
    try {
      if (canEdit) await sync.flush();
      const { notebookPdf, notebookPdfSheets } = await import("@/lib/ink/notebook-pdf");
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
      downloadBlob(`${fileName(title)}.pdf`, new Blob([bytes as BlobPart], { type: "application/pdf" }));
    } catch {
      onError(t("Das PDF konnte nicht erstellt werden.", "The PDF could not be created."));
    } finally {
      setBusy("");
    }
  };

  // ---- Convert to text ----
  const convert = async (sheetId: string) => {
    const size = sizesRef.current.get(sheetId);
    if (!size) return;
    setBusy(t("Handschrift wird erkannt …", "Recognising handwriting …"));
    const result = await convertSelection(editor, size);
    setBusy("");
    if (result === "empty") setNotice({ text: t("In der Auswahl wurde kein Text erkannt.", "No text was recognised in the selection.") });
    if (result === "failed") setNotice({ text: t("Die Handschrift konnte nicht erkannt werden.", "The handwriting could not be recognised."), error: true });
  };

  // ---- Page overview, presenting, following ----
  const [overview, setOverview] = useState<"pages" | "outline" | null>(null);
  const live = useNotebookLive(pageId, member);
  // Presenting (follow: null) or following someone (their user id).
  const [presentation, setPresentation] = useState<{ follow: string | null } | null>(null);
  const presenter = live.presenters[0] || null;
  const followed = presentation?.follow ? live.presenters.find((p) => p.userId === presentation.follow) || null : null;
  // The presenter stopped: following ends with a word.
  const wasFollowing = useRef<string | null>(null);
  useEffect(() => {
    if (presentation?.follow && followed) wasFollowing.current = followed.name;
    if (presentation?.follow && !followed && wasFollowing.current) {
      const name = wasFollowing.current;
      wasFollowing.current = null;
      setPresentation(null);
      setNotice({ text: t(`${name} präsentiert nicht mehr.`, `${name} stopped presenting.`) });
    }
  }, [presentation, followed, t]);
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
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      const mod = event.metaKey || event.ctrlKey;
      const list = sheetsRef.current;
      const index = Math.max(0, list.findIndex((s) => s.id === currentRef.current));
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
        void sync.flush();
      } else if (mod && event.shiftKey && event.key === "Enter" && canEdit) {
        event.preventDefault();
        void addSheet(currentRef.current || null);
      } else if (event.altKey && !mod && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        const next = list[index + (event.key === "ArrowDown" ? 1 : -1)];
        if (!next) return;
        event.preventDefault();
        show(next.id, true);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [addSheet, canEdit, show, sync, zoomStep]);

  // Enter on a sheet does what a pen or the mouse does there with the tool
  // in hand: sticks tape, opens a text box or picks the next item (Shift:
  // the one before).
  const sheetKey = (event: ReactKeyboardEvent) => {
    const el = event.target as HTMLElement;
    if (event.key !== "Enter" || event.repeat || event.metaKey || event.ctrlKey || event.altKey || !el.matches(".notebook-sheet")) return;
    const id = el.dataset.sheet!;
    const size = sizes.get(id);
    if (!size || !scroller.current) return;
    // The middle of what is visible of the sheet, a little to its left.
    const box = el.getBoundingClientRect(),
      view = scroller.current.getBoundingClientRect();
    const left = Math.max(box.left, view.left),
      right = Math.min(box.right, view.right);
    const seen = clientToPage(left + (right - left) / 6, (Math.max(box.top, view.top) + Math.min(box.bottom, view.bottom)) / 2, box, size);
    // Always on the sheet, also when it was scrolled away.
    const at = { x: Math.max(0, Math.min(size.width * 0.75, seen.x)), y: Math.max(0, Math.min(size.height - 48, seen.y)) };
    const items = editor.docRef.current.pages[id] || [];
    if (taping && member) {
      const tapes = sheets.find((s) => s.id === id)?.tapes || [];
      const tape: NotebookTape = { ...freeBox({ id: tapeId(), x: at.x, y: at.y, w: size.width / 4, h: 24 }, tapes, size), ...(tapeColor !== "blue" ? { color: tapeColor } : {}) };
      void saveTapes(id, [...tapes, tape]);
      requestAnimationFrame(() => el.querySelector<HTMLElement>(`[data-tape="${tape.id}"]`)?.focus({ preventScroll: true }));
    } else if (editor.tool === "text") {
      const line = editor.style.width * 1.5;
      const texts = items.filter((item) => item.type === "text").map(itemBounds);
      editor.typeAt.current.get(id)?.(freeBox({ x: at.x, y: at.y, w: size.width / 4, h: line }, texts, size));
    } else if (editor.tool === "lasso") {
      const now = editor.selection?.page === id ? editor.selection.ids[0] : editor.picked?.page === id ? editor.picked.id : null;
      const next = nextPick(items, now, event.shiftKey);
      if (!next) return;
      const { item } = next;
      if (item.type === "image") editor.pick({ page: id, id: item.id });
      else editor.setSelection({ page: id, ids: [item.id] });
      requestAnimationFrame(() => el.querySelector(".ink-selection, .ink-image-frame")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
      const name =
        item.type === "text"
          ? `${t("Text", "Text")} ${item.text.slice(0, 200)}`
          : item.type === "image"
            ? item.sticker
              ? t("Sticker", "Sticker")
              : t("Bild", "Picture")
            : isShape(item)
              ? t("Form", "Shape")
              : t("Strich", "Stroke");
      announce(t(`${name}, ${next.index + 1} von ${next.count} ausgewählt`, `${name}, ${next.index + 1} of ${next.count} selected`));
    } else return;
    event.preventDefault();
  };
  const sheetKeyHint = !canEdit
    ? undefined
    : taping && member
      ? t("Enter klebt einen Streifen auf.", "Enter sticks a strip of tape.")
      : editor.tool === "text"
        ? t("Enter öffnet ein Textfeld.", "Enter opens a text box.")
        : editor.tool === "lasso"
          ? t("Enter wählt nacheinander aus, was auf dem Blatt steht.", "Enter selects what is on the sheet, one after the other.")
          : undefined;

  // ---- Rendering ----
  const layouts = useMemo(
    () =>
      new Map(
        sheets.map((s) => {
          const own = effectivePaper(paper, s.paper);
          return [s.id, { paper: own, layout: s.background ? null : paperLayout(own, sizeOf(paper, s)) }];
        }),
      ),
    [sheets, paper],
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
  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => {
      if (!(event.target as Element | null)?.closest?.(".notebook-menu-anchor")) setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setMenu(null);
    };
    document.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, [menu]);

  useBackLayer(!!menu, () => setMenu(null));

  const sheetMenu = (sheet: NotebookSheet, index: number, close: () => void = () => setMenu(null)) => (
    <div ref={placeStartMenu} className="ink-menu notebook-menu" role="menu" aria-label={t(`Blatt ${index + 1}`, `Sheet ${index + 1}`)}>
      {member && (<>
      <button type="button" role="menuitem" onClick={() => (close(), void bookmark([sheet.id], !sheet.bookmark))}>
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
      <button type="button" role="menuitem" onClick={() => (close(), void addSheet(sheet.id))}>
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
      <button type="button" role="menuitem" onClick={() => (close(), void duplicate(sheet.id))}>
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
      <button type="button" role="menuitem" disabled={index === 0} onClick={() => (close(), void move(sheet.id, index - 1))}>
        <ArrowUp size={16} /> {t("Nach oben", "Move up")}
      </button>
      <button type="button" role="menuitem" disabled={index === sheets.length - 1} onClick={() => (close(), void move(sheet.id, index + 1))}>
        <ArrowDown size={16} /> {t("Nach unten", "Move down")}
      </button>
      <button type="button" role="menuitem" className="danger" disabled={sheets.length <= 1} onClick={() => (close(), void remove([sheet.id]))}>
        <Trash size={16} /> {t("Löschen", "Delete")}
      </button>
    </div>
  );

  return (
    <FileSrcContext.Provider value={fileUrl}>
    <div className={`notebook-view${thumbs ? " with-thumbs" : ""}`}>
      <div className="notebook-bar">
        {canEdit && <InkToolbar editor={editor} toolKeys page={current} label={t("Schreibwerkzeuge", "Writing tools")} />}
        <div className="notebook-controls" role="toolbar" aria-label={t("Notizbuch", "Notebook")}>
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
                  <button type="button" role="menuitem" onClick={() => (setMenu(null), void addSheet(current || null))}>
                    {t("Nach dem aktuellen Blatt", "After the current sheet")}
                  </button>
                  <button type="button" role="menuitem" onClick={() => (setMenu(null), void addSheet(null))}>
                    {t("Am Ende", "At the end")}
                  </button>
                  <button type="button" role="menuitem" onClick={() => (setMenu(null), void addSheet(null, { at: "start" }))}>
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
          {canEdit && member && <NotebookInsertMenu pageId={pageId} editor={editor} insert={insert} current={() => currentRef.current} onError={onError} />}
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
                  <button type="button" role="menuitem" onClick={() => (setMenu(null), void exportPdf())}>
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
            <span className={`ink-status notebook-status${sync.status === "error" ? " is-error" : ""}`} role="status">
              {busy || status}
            </span>
          )}
          {!canEdit && busy && (
            <span className="ink-status notebook-status" role="status">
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
              if (file && pdfAttach.current) void attachPdf(file);
              else if (file) void importPdf(file, pdfPlace.current);
            }}
          />
        </div>
      </div>
      {/* Hidden, not unmounted, while presenting: recording and playback go on. */}
      <div className="notebook-audio-bars" hidden={!!presentation}>
        {audio.bar}
      </div>
      {presenter && !presentation && (
        <p className="notebook-notice notebook-follow-notice" role="status">
          <Presentation size={16} aria-hidden="true" />
          {t(`${presenter.name} präsentiert dieses Notizbuch.`, `${presenter.name} is presenting this notebook.`)}
          <button type="button" className="button primary" onClick={() => (setOverview(null), setPresentation({ follow: presenter.userId }))}>
            {t("Folgen", "Follow")}
          </button>
        </p>
      )}
      {notice && (
        <p className={`notebook-notice${notice.error ? " is-error" : ""}`} role={notice.error ? "alert" : "status"}>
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
          onDetach={(fileId) => void run({ action: "notebook.detach", fileId })}
        />
      )}
      {taping && canEdit && member && (
        // The tape tool (#814): drag over a sheet to stick a strip.
        <div className="notebook-tape-bar ink-ui" role="toolbar" aria-label={t("Klebeband", "Tape")}>
          <span className="notebook-tape-hint">{t("Über das Blatt ziehen, um Klebeband aufzukleben. Antippen wählt einen Streifen aus.", "Drag over the sheet to stick tape. Tap a strip to select it.")}</span>
          <span className="notebook-tape-colors" role="radiogroup" aria-label={t("Farbe des Klebebands", "Tape colour")} onKeyDown={choiceKeys}>
            {TAPE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={tapeColor === c}
                tabIndex={tapeColor === c ? 0 : -1}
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
          <nav className="notebook-thumbs" aria-label={t("Seitenübersicht", "Page overview")}>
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
                      void move(moving, at > from ? at - 1 : at);
                    }}
                  >
                    {/* Beside the button, whose area covers it: what is written on the sheet is not its label. */}
                    <span className="notebook-thumb-frame" aria-hidden="true">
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
                    <button
                      type="button"
                      className="notebook-thumb-open"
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
                        void move(sheet.id, index + (e.key === "ArrowUp" ? -1 : 1));
                      }}
                    >
                      <span className="notebook-thumb-number">
                        {index + 1}
                        {sheet.title && <span className="notebook-thumb-title">{sheet.title}</span>}
                      </span>
                    </button>
                    <div className="notebook-menu-anchor notebook-thumb-more">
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
              <button type="button" className="notebook-thumb-add" onClick={() => void addSheet(null)}>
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
        <div className="notebook-scroll" ref={scroller} onScroll={onScroll} {...insert.dropProps}>
          <div className="notebook-sheets" ref={sheetsBox} style={{ width }} onKeyDown={canEdit ? sheetKey : undefined}>
            {sheets.map((sheet, index) => {
              const size = sizes.get(sheet.id)!;
              const look = layouts.get(sheet.id)!;
              const dark = !sheet.background && look.paper.color === "dark";
              return (
                <section
                  key={sheet.id}
                  className={`notebook-sheet${dark ? " is-dark" : ""}`}
                  data-sheet={sheet.id}
                  tabIndex={sheet.id === current ? 0 : -1}
                  aria-label={t(`Blatt ${index + 1} von ${sheets.length}`, `Sheet ${index + 1} of ${sheets.length}`)}
                  aria-description={sheetKeyHint}
                  style={{ width, aspectRatio: `${size.width} / ${size.height}` }}
                >
                  {sheet.background ? (
                    <PdfBackground src={fileUrl(sheet.background.file)} page={sheet.background.page} width={width} eager={index < 2} text={!sheet.tapes?.some((tape) => !revealed.has(tape.id))} />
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
                        ? (_action, item) =>
                            item.file &&
                            void savePictureAsSticker(item.file, pageId, title || t("Bild", "Picture"))
                              .then(() => setNotice({ text: t("Als Sticker gespeichert – zu finden unter Einfügen › Sticker › Meine Sticker.", "Saved as a sticker – find it under Insert › Stickers › My stickers.") }))
                              .catch((e: Error) => onError(e.message))
                        : undefined
                    }
                    onSaveSticker={
                      canEdit && member
                        ? (items) =>
                            void saveSelectionAsSticker(items, pageId, t("Auswahl", "Selection"))
                              .then(() => setNotice({ text: t("Als Sticker gespeichert – zu finden unter Einfügen › Sticker › Meine Sticker.", "Saved as a sticker – find it under Insert › Stickers › My stickers.") }))
                              .catch((e: Error) => onError(e.message))
                        : undefined
                    }
                    onConvert={canEdit && member && canRecognize ? () => void convert(sheet.id) : undefined}
                    aiPageId={canEdit && member ? pageId : undefined}
                    aiInsert={canEdit && member ? aiDiagram(sheet.id) : undefined}
                    onOutline={canEdit && member ? (title, y) => outlineFromSelection(sheet.id, title, y) : undefined}
                    label={t(`Handschrift auf Blatt ${index + 1}`, `Handwriting on sheet ${index + 1}`)}
                    words={false}
                  />
                  <InkWords items={editor.doc.pages[sheet.id]} recognized={recognized[sheet.id]} tapes={sheet.tapes} revealed={revealed} />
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
                      onChange={canEdit && member ? (tapes) => void saveTapes(sheet.id, tapes) : undefined}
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
                      onChange={(links) => void saveLinks(sheet.id, links)}
                      onEdit={(link) => setLinking({ sheet: sheet.id, link })}
                    />
                  )}
                </section>
              );
            })}
            {canEdit && (
              <button type="button" className="notebook-add-end" onClick={() => void addSheet(null)}>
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
        onApply={(draft, scope) => void savePaper(draft, scope)}
      />
      <Modal sheet open={!!inserting} onClose={() => setInserting(null)} title={t("PDF einfügen", "Insert PDF")} className="notebook-insert-dialog">
        <div className="notebook-paper-form">
          <fieldset className="notebook-insert-mode">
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
          <p className="notebook-insert-hint">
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
        onSave={(value) => void saveTitle(value)}
      />
      <TransferDialog
        open={!!transferring}
        pageId={pageId}
        count={transferring?.length || 0}
        canMove={!!transferring && transferring.length < sheets.length}
        onClose={() => setTransferring(null)}
        onTransfer={(target, mode, place) => void transfer(target, mode, place)}
      />
      <LinkDialog
        open={!!linking}
        pageId={pageId}
        sheets={sheets}
        sheetId={linking?.sheet || ""}
        link={linking?.link || null}
        onClose={() => setLinking(null)}
        onSave={(value) => void saveLink(value)}
        onDelete={
          linking?.link
            ? () => {
                const at = linking;
                setLinking(null);
                if (at?.link) void saveLinks(at.sheet, (sheets.find((s) => s.id === at.sheet)?.links || []).filter((l) => l.id !== at.link!.id));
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
              (await import("./tape-cards")).sheetPicture(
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
          recognized={recognized}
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
