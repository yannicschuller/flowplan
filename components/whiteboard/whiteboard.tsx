"use client";
import { postUpload } from "@/lib/upload-progress";
import { enterFullscreen, leaveFullscreen } from "@/lib/fullscreen";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { caretScroll, visibleBand } from "@/lib/keyboard-caret";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { diagramDock, dockToKeep, type RightDock } from "@/lib/whiteboard-dock";
import { serverMessage } from "@/lib/server-message";
import { useStatusLabel, useT } from "../i18n";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import { createPortal, flushSync } from "react-dom";
import dynamic from "next/dynamic";
import { loadView } from "@/components/load-view";
import { requestOpen } from "@/lib/open-place";
import { subPageCreator } from "../sub-page-create";
import { newPageCard, wheelScrollsCard, type CardView } from "@/lib/whiteboard-page-cards";
import { cardStyleOf, cardStylePatch, isCardStyle } from "@/lib/whiteboard-pins";
import {
  Eraser,
  ArrowCounterClockwise,
  ArrowClockwise,
  ArrowUpRight,
  ArrowsOut,
  CornersIn,
  CornersOut,
  Cursor,
  DownloadSimple,
  FileText,
  FilePlus,
  SquareSplitHorizontal,
  FrameCorners,
  Hand,
  Highlighter,
  ImageSquare,
  LockSimple,
  LockSimpleOpen,
  Eye,
  EyeSlash,
  Minus,
  Note,
  PencilSimple,
  Plus,
  Shapes,
  Smiley,
  StackSimple,
  TextB,
  TextT,
  Trash,
  CopySimple,
  SquaresFour,
  Table,
  ChatCircle,
  ThumbsUp,
  Timer,
  PresentationChart,
  CaretLeft,
  CaretRight,
  X,
  Seal,
  CursorClick,
  UsersThree,
  GridFour,
  Magnet,
  Rows,
  AlignLeft,
  AlignRight,
  AlignTop,
  AlignBottom,
  AlignCenterHorizontal,
  AlignCenterVertical,
  TreeStructure,
  MagnifyingGlass,
  UploadSimple,
  DotsNine,
  DotsThree,
  Books,
  ChartBarHorizontal,
  Code,
  ClipboardText,
  PlayCircle,
  HardDrives,
  Plugs,
  ChalkboardTeacher,
  Moon,
  Graph,
} from "@phosphor-icons/react";
import { confirmDanger } from "../confirm-dialog";
import { useNotSaved } from "../not-saved";
import { Modal, PageIcon, api, isTransient, requireConnection, sessionEnded } from "../ui";
import { SheetHeader } from "../ui-kit/panels";
import { ContextMenuSheet } from "../context-menu-sheet";
import { boardRecordHits, boardRecordSearchUrl, type BoardRecordHit, type RecordSearchHit } from "@/lib/board-record-search";
import { shownPageIcon } from "@/lib/page-link-icons";
import { isPendingPage } from "@/lib/offline-pending";
import { boardStore, OFFLINE_BOARD_GENERATION } from "../offline-uploads";
import { accountHeaders, openPartWriter, waitingParts, type BoardPart, type PartWriter } from "../unsent-store";
import { shareBoardUrl, type ShareGuest } from "../share-guest";
import { useSheetDrag } from "../sheet-drag";
import {
  BOARD_IMPORT_LIMITS,
  boardFileName,
  placeDrafts,
  type BoardDraft,
} from "@/lib/whiteboard-import";
import { Select } from "../select";
import {
  BoardGrid,
  WhiteboardDefs,
  WhiteboardShape,
  connectorGeometry,
  shapePath,
  contentBounds,
  type PageRef,
  type RowCard,
} from "./render";
import { actualSizeView, connectorLabelBox, fitContentView } from "@/lib/whiteboard-geometry";
import {
  fillColors,
  shapeKinds,
  stickyColors,
  strokeColors,
  type ConnectorEnd,
  type Point,
  type ShapeKind,
  type WhiteboardItem,
  type WhiteboardItemType,
  type WhiteboardMessage,
  type WhiteboardMeta,
  emptyTable,
  sharedArray,
  sharedMap,
  textEditable,
  anchorPoint,
  connectorPoint,
  endAnchor,
  type AnchorSide,
  type ConnectorAnchor,
} from "@/lib/whiteboard-model";
import {
  arrowSide,
  attachMode,
  attachPatch,
  choiceOf,
  connectObstacles,
  connectedDraft,
  connectingLine,
  connectsFrom,
  defaultAnchors,
  dropAnchor,
  facingSide,
  oppositeSide,
  pickerChoices,
  placeAtDrop,
  placeConnected,
  sideMidpoint,
  validChoice,
  type ConnectChoice,
} from "@/lib/whiteboard-connect";
import { isContainerShape, libraryShapes } from "@/lib/whiteboard-shapes-library";
import { ConnectHandles, ConnectPicker, ConnectPreview, ConnectTarget } from "./connect-handles";
import { compressImage } from "@/lib/image-compress";
import { DURATION, interpolateCamera, tween } from "@/lib/motion";
import { MediaSearch } from "./media-search";
import { useBoardAi } from "./ai-panel";
import {
  alignItems,
  BOARD_CLIPBOARD_TYPE,
  boardCopyText,
  boundsOf,
  clampResize,
  clusterItems,
  distributeItems,
  mindmapLayout,
  mindmapRoot,
  pastesBoardItems,
  recognizeStroke,
  snapBox,
  snapLaneIntoPool,
  snapMode,
  snapResize,
  snapTargets,
  stackItems,
  strokeHit,
  type AlignMode,
  type BoardCopy,
  type ClusterMode,
  type Guide,
} from "@/lib/whiteboard-tools";
import {
  drawsWith,
  forgetPen,
  isEraser,
  isHovering,
  notePen,
  notePenActivity,
  onPencilAction,
  palmLikely,
  penOnlySetting,
  pushPressure,
  samples,
  setPenOnly,
  stillWriting,
  stylusTouch,
  writingInField,
} from "@/lib/stylus";
import { idempotencyHeaders } from "@/lib/idempotency-key";
import { primePlaceholder, type PlaceholderInfo } from "../image-placeholder";
// Diagrams: shape library, Mermaid/PlantUML import, prototypes, timelines.
import { setActiveFlowlet } from "./flowlet-item";
import { VocabularyPage } from "../vocabulary-store";
import { BoardContext, type BoardApi, type DiagramPanel } from "./board-context";
import { DIAGRAM_FILE, DiagramPanels, DiagramStyleControls, copyMermaid, dropDiagramFile, pasteDiagram } from "./diagram-panels";
import { LIBRARY_DRAG_TYPE, dropLibraryShape, insertLibraryShape } from "./shape-library";
import { PrototypeBadges } from "./prototype-player";
import { remapLink } from "@/lib/whiteboard-diagram-model";
import { useBoardExtras } from "./board-extras";
import { useBoardMention } from "./board-mention";
import { BoardCommentHover, BoardCommentPopover, useCommentFileCleanup } from "./board-comment";
import type { CommentNode } from "@/lib/comment-content";
import { colorName } from "@/lib/color-names";
import { editedBoardMessage, mayChangeBoardMessage, withoutBoardMessage } from "@/lib/whiteboard-comments";
import { presentationSlides } from "@/lib/whiteboard-frames";
// Workshop facilitation: private mode, planning poker, timer music, gathering.
import { boardSignal, useFacilitation, type ToolPanel } from "./facilitation";
import { useBreakoutFollow } from "./breakout-follow";
import { watchTexts } from "@/lib/whiteboard-lost-text";
import { tellOverwritten } from "../replaced-draft";
import { sharedUpdate } from "@/lib/whiteboard-private-mode";
// Rack planning: racks, devices, ports and cables (#90).
import { applyRackLayout, cableTypeFor, deviceOf, isCable, portAt, rackOf, remapRack, snapDevice, RACK_HEADER, RACK_U, RACK_FOOTER, RACK_MAX_U } from "@/lib/whiteboard-rack";
import { DeviceCard, useDeviceCard } from "./rack-card";
import { fitBarMenu } from "./item-tools";
import { BarMenu, BoardPanel, useBoardSheet } from "./board-sheet";
import { TableTools } from "./table-tools";
import { ElementDialogs, ElementMenu, type ElementDialog } from "./element-menu";
import { elementEntries, keepsRatio } from "@/lib/whiteboard-element-menu";
import { exportWholeBoard } from "./board-export";
import { trimFills } from "@/lib/whiteboard-tables";
import { RACK_DRAG_TYPE, RackInspector, RackStyleControls, RackWorld, dropRackItem, rackItemClass, rackKey, setRackFocus } from "./rack-panels";
import { shortcutLetter, singleKeyOff } from "@/lib/keymap";
import { placeDockBar, placeStyleBar, type ScreenRect } from "@/lib/whiteboard-style-bar";
import { alongElement, drawnBounds, keepOpposite, rotationOf, turnedHandle } from "@/lib/whiteboard-turned";
import { BoardColors, DARK_CANVAS_CLASS } from "./board-colors";
import { boardPalette } from "@/lib/whiteboard-display-colors";
// Pen and highlighter, own colours, collapsible frames (#455).
import { HIGHLIGHTER_COLORS, loadPenSettings, savePenSettings, strokeProps, type PenSettings } from "@/lib/whiteboard-pen";
import { ownColorProps, ownColorSet, ownColorsFor, withOwnColors, type OwnColorProp } from "@/lib/whiteboard-own-colors";
import { FoldButton, useFrameFolding } from "./frame-collapse";
// Mind maps (docs/specs/mind-maps.md): view, keyboard, controls (mindmap.tsx).
import { dropMindLines, storableProps, useMindMap, useMindView } from "./mindmap";
import { isMindLine, isMindTopic, mindRemapCopies } from "@/lib/whiteboard-mindmap";
import { BoardColorPicker } from "./board-color-picker";
import { focusMenu, useMenuKeys } from "../menu-keys";
import { PenLookControls, PenOptions } from "./pen-options";
import { setWhiteboardCanvasLocal, useDarkCanvas, useDarkTheme, whiteboardCanvas } from "@/lib/whiteboard-canvas-pref-client";
// Text that fits its element (#1017).
import { NEW_TEXT_FIT, fitProps, fontSizes, hasTextFit, shownFontSize, textFitOf, type TextFit } from "@/lib/whiteboard-text-fit";
import { textMeasure } from "./text-fit-measure";
import { boardFontClass, textArea } from "@/lib/whiteboard-text-style";
import { isUndoSink } from "@/lib/system-undo";
// Keyboard and screen readers (#2026).
import { announce } from "@/lib/announce";
import { nextMenuIndex } from "@/lib/menu-keys";
import { controlTakesKey, SURFACE_CONTROLS } from "@/lib/surface-keys";
import { itemFrame, itemKind, itemName, itemPlace, nextItem } from "@/lib/whiteboard-reader";
import { useSystemUndo } from "./system-undo";
import { useBackLayer } from "../use-back-layer";
import { fadeAtEnd } from "../scroll-fade";
import { LiveSource, refusedAccess } from "../live-source";
import { keepLinkTexts } from "../page-link-icons-store";

const EmojiPicker = dynamic(() => loadView(() => import("../emoji-picker")), {
  ssr: false,
  loading: () => <EmojiLoading />,
});
function EmojiLoading() {
  const t = useT();
  return <p className="muted">{t("Emojis werden geladen …", "Loading emojis …")}</p>;
}
const LOCAL = "local";
const stampChoices = ["👍", "❤️", "⭐", "✅", "❓", "🔥", "💡", "🎉"];
type Presence = {
  user_id: string;
  name: string;
  x: number;
  y: number;
  laser?: boolean;
  view?: { x: number; y: number; w: number; h: number };
};
type Trail = { x: number; y: number; t: number }[];
const stored = (key: string, fallback: boolean) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
};
const store = (key: string, value: boolean) => {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {}
};
// A dialog opened from the board lies outside of it, but React hands its keys,
// its clipboard and dropped files on to the board: they are the dialog's own.
// Delete on a button there removed the selected element.
const fromDialog = (e: React.SyntheticEvent) => {
  const dialog = (e.target as Element).closest?.('[role="dialog"], [role="alertdialog"]');
  return !!dialog && !dialog.contains(e.currentTarget) && !e.currentTarget.contains(dialog);
};
// Which layout fits the board element: the tool dock along the bottom on
// phones and small boards, the menu instead of the full top bar when narrow.
const PHONE_QUERY = "(max-width: 760px), (max-height: 500px)";
const boardLayout = (el: Element) => {
  const { width, height } = el.getBoundingClientRect();
  const dock = window.matchMedia(PHONE_QUERY).matches || width < 420 || height < 360;
  return { width, height, dock, menu: dock || width < 760 };
};
// The shape library stays open when you leave the board and come back
// (#957), per person (this browser), like the snapping switches above.
const LIBRARY_OPEN = "flowplan-board-library";
const to64 = (bytes: Uint8Array) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const from64 = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
type Tool =
  | "select"
  | "hand"
  | "sticky"
  | "text"
  | "shape"
  | "connector"
  | "pen"
  | "eraser"
  | "frame"
  | "table"
  | "comment"
  | "stamp"
  | "laser";
// Tools with options that pop out next to the rail (above the dock on
// phones); every button of one of them shows the small corner mark.
const TOOL_MENUS: ReadonlySet<Tool> = new Set<Tool>(["shape", "sticky", "stamp", "pen", "eraser", "laser"]);
// A finger that comes up within this time and distance was a tap, not a pan.
const TAP_MS = 500,
  TAP_PX = 8;
// Changes after which a text is fitted to its element again (#1017).
const FIT_KEYS: ReadonlySet<string> = new Set(["w", "h", "text", "fontSize", "textFit", "bold", "italic", "underline", "type", "lib", "font"]);
type View = { x: number; y: number; zoom: number };
// Tools whose element Enter puts in the middle of the view.
const PLACED: readonly Tool[] = ["sticky", "text", "shape", "connector", "frame", "table", "comment", "stamp"];
type Gesture =
  // `tap`: a pan of the select tool from the empty board – lifted again
  // without moving, it clears the selection like a click with the mouse.
  | { kind: "pan"; client: Point; view: View; tap?: number }
  | { kind: "marquee"; start: Point; current: Point; add: boolean }
  | {
      kind: "move";
      start: Point;
      // w: the width a BPMN lane had, given back when it leaves a pool (#942).
      origins: Map<string, { x: number; y: number; w?: number; from?: Point; to?: Point }>;
      moved: boolean;
      clicked?: string;
    }
  | {
      kind: "resize";
      id: string;
      handle: string;
      start: Point;
      origin: { x: number; y: number; w: number; h: number };
    }
  // A topic dragged to another place in its mind map (mindmap.tsx).
  | { kind: "topic" }
  | { kind: "rotate"; id: string; center: Point }
  | { kind: "create"; id: string; start: Point }
  | { kind: "connector"; id: string; created?: boolean }
  // A line drawn from an arrow handle of a selected shape (#942): a click
  // adds a connected shape on that side, a drag connects or picks one.
  | { kind: "link"; source: string; side: AnchorSide; client: Point; moved: boolean }
  | { kind: "pen"; id: string; points: Point[]; pressures: number[] | null; measured?: boolean }
  | { kind: "erase" };
// i18n-table: 1 – [German, English] pairs
const shapeNames: Record<ShapeKind, [string, string]> = {
  rectangle: ["Rechteck", "Rectangle"],
  rounded: ["Abgerundet", "Rounded"],
  ellipse: ["Ellipse", "Ellipse"],
  triangle: ["Dreieck", "Triangle"],
  diamond: ["Raute", "Diamond"],
  star: ["Stern", "Star"],
  hexagon: ["Sechseck", "Hexagon"],
  parallelogram: ["Parallelogramm", "Parallelogram"],
  arrow: ["Pfeilform", "Arrow"],
  cloud: ["Wolke", "Cloud"],
};
const personColors = [
  "#e03131",
  "#1971c2",
  "#2f9e44",
  "#f08c00",
  "#7048e8",
  "#c2255c",
];
const colorFor = (id: string) =>
  personColors[
    [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) %
      personColors.length
  ];
let clipboard: WhiteboardItem[] = [];
// What the last copy wrote to the system clipboard (see pastesBoardItems).
let clipboardCopy: BoardCopy | null = null;

// The actions menu scrolls within what is visible of the board: on phones
// the board can reach below the tab bar, which would hide its last entries.
function fitActionsMenu(menu: HTMLDivElement | null) {
  if (!menu) return;
  const board = menu.closest(".whiteboard")?.getBoundingClientRect();
  const bar = document.querySelector(".mobile-tab-bar");
  const barTop = bar && getComputedStyle(bar).display !== "none" && !bar.hasAttribute("data-hidden") && !menu.closest(".wb-fullscreen") ? bar.getBoundingClientRect().top : innerHeight;
  const bottom = Math.min(board?.bottom ?? innerHeight, barTop, innerHeight) - 8;
  menu.style.maxHeight = `${Math.max(160, bottom - menu.getBoundingClientRect().top)}px`;
}

// lib/whiteboard.ts syncWhiteboard: the board was replaced (a version restored).
const NEW_GENERATION = "Eine neue Version des Whiteboards ist verfügbar. Es wird neu geladen.";
// No people to mention (guests, demo boards).
const NO_MEMBERS: { id: string; name: string }[] = [];
export default function Whiteboard({
  pageId,
  state,
  html,
  generation,
  editable,
  pages,
  onReload,
  onSaveFailed,
  onError,
  onOpenPage,
  userId = "",
  userName = "",
  demo = false,
  guest,
  members = NO_MEMBERS,
  workspaceId,
}: {
  // The board's texts as the server lets this person read them: which
  // mentions keep their wording (lib/link-labels.ts).
  html?: string;
  // For "@" in texts (#567, board-mention.tsx): the workspace's people and
  // the workspace (records, journal days).
  members?: { id: string; name: string }[];
  workspaceId?: string;
  // A guest of an edit link (#280, lib/share-canvas.ts): the board syncs
  // through the link, without uploads, AI, templates, page links,
  // facilitation or exports.
  guest?: ShareGuest;
  // Demo guests cannot use the image search (it loads foreign servers).
  demo?: boolean;
  userId?: string;
  userName?: string;
  pageId: string;
  state: string;
  generation: string;
  editable: boolean;
  pages: PageRef[];
  onReload: () => void;
  // The board's changes could not be saved (true), or can be again.
  onSaveFailed?: (failed: boolean) => void;
  onError: (message: string) => void;
  onOpenPage: (pageId: string) => void;
}) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const statusLabel = useStatusLabel();
  const doc = useMemo(() => {
    const d = new Y.Doc();
    Y.applyUpdate(d, from64(state), "remote");
    return d;
    // The initial state only matters for this generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, generation]);
  useMemo(() => keepLinkTexts(html || ""), [html]);
  const itemsMap = useMemo(() => doc.getMap<Y.Map<unknown>>("items"), [doc]);
  // A board made offline (#370): kept on this device (IndexedDB) until the
  // offline queue created it and sent its content; the board then reloads
  // with the server's version (another generation).
  const localBoard = generation === OFFLINE_BOARD_GENERATION && !guest;
  useEffect(() => {
    if (!localBoard || !userId) return;
    // Not loaded on demand: offline the code must be in the board's own chunk.
    const persistence = new IndexeddbPersistence(boardStore(userId, pageId), doc);
    return () => {
      void persistence.destroy();
    };
  }, [localBoard, userId, pageId, doc]);
  // Changes the server does not have yet are kept on this device (#1561)
  // and, once the board is closed, sent in the background
  // (components/unsent-send.ts): what everyone may see only, never private
  // items (sharedUpdate). A board made offline has its own store above.
  const parts = useRef<PartWriter<BoardPart> | null>(null);
  const keepTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The last exchange failed: the next changes are kept as they are made.
  const away = useRef(false);
  // Own changes counted, and up to which one the device holds them.
  const written = useRef(0),
    keptUpTo = useRef(0);
  const keep = useCallback(() => {
    clearTimeout(keepTimer.current);
    keepTimer.current = undefined;
    if (isPendingPage(pageId) || keptUpTo.current === written.current) return;
    keptUpTo.current = written.current;
    void parts.current?.keep({ update: sharedUpdate(doc, lastVector.current) });
  }, [doc, pageId]);
  // Whose text went when two write in one element (lib/whiteboard-lost-text.ts).
  const texts = useRef<ReturnType<typeof watchTexts> | null>(null);
  useEffect(() => {
    parts.current = null;
    if (guest || localBoard || !editable) return;
    const name = `flowplan-board:${pageId}:${generation}`;
    const writer = openPartWriter<BoardPart>({ kind: "board", name, pageId, generation });
    parts.current = writer;
    // Kept by an earlier window and not sent yet: shown here, sent by the sender.
    void waitingParts<BoardPart>(name, writer?.key).then((waiting) => {
      if (parts.current !== writer) return;
      for (const part of waiting) {
        Y.applyUpdate(doc, part.content.update, "remote");
        texts.current?.kept(part.content.update);
      }
    });
    // Closed, not forgotten: the save on leaving (below) runs after this and
    // still keeps its changes.
    return () => writer?.close();
  }, [doc, editable, generation, guest, localBoard, pageId]);
  const read = useCallback(() => {
    const list: WhiteboardItem[] = [];
    itemsMap.forEach((value, key) => {
      if (value instanceof Y.Map)
        list.push({ ...(value.toJSON() as WhiteboardItem), id: key });
    });
    // Racks give their devices their place (lib/whiteboard-rack.ts).
    return applyRackLayout(list.sort((a, b) => (a.z || 0) - (b.z || 0)));
  }, [itemsMap]);
  const [allItems, setItems] = useState<WhiteboardItem[]>(read);
  // Mind maps lay out their topics and draw their lines (never stored);
  // read() stays the stored items for every write (mindmap.tsx).
  const mindView = useMindView(allItems);
  // Collapsed frames (#455): the board shows, hits and selects the folded
  // view; hidden elements stay in the document (frame-collapse.tsx).
  const folding = useFrameFolding({
    all: mindView.items,
    editable,
    change: (fn) => doc.transact(fn, LOCAL),
    setProps: (id, props) => {
      const map = itemsMap.get(id);
      if (map) for (const [key, value] of Object.entries(storableProps(props, allItems))) value === undefined ? map.delete(key) : map.set(key, value);
    },
  });
  const items = folding.view.items;
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const undo = useMemo(
    () =>
      new Y.UndoManager(itemsMap, {
        trackedOrigins: new Set([LOCAL]),
        captureTimeout: 400,
      }),
    [itemsMap],
  );
  // The shapes last created from an arrow handle, offered first (#942).
  const recentChoices = useRef<ConnectChoice[]>([]);
  const [fullscreen, setFullscreen] = useState(false);
  // Comments hidden (#794): no pins, no comment tool and no "show comments".
  const commentsShown = !useHiddenModules().includes("comments");
  const [cellEdit, setCellEdit] = useState<{
      id: string;
      r: number;
      c: number;
    } | null>(null),
    [commentOpen, setCommentOpen] = useState<string | null>(null),
    [showComments, setShowComments] = useState(true),
    // The setup panel of a moderation tool: one at a time (facilitation.tsx).
    [toolPanel, setToolPanel] = useState<ToolPanel | null>(null),
    [meta, setMeta] = useState<WhiteboardMeta>({}),
    [now, setNow] = useState(() => Date.now());
  // Full screen covers the page (dialogs stay visible) and, where the
  // browser allows it, hides the browser interface too.
  async function toggleFullscreen() {
    if (fullscreen) {
      setFullscreen(false);
      leaveFullscreen();
    } else {
      setFullscreen(true);
      enterFullscreen(document.documentElement);
    }
    requestAnimationFrame(() =>
      container.current?.focus({ preventScroll: true }),
    );
  }
  useEffect(() => {
    const change = () => {
      if (!document.fullscreenElement) setFullscreen(false);
    };
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  const [templatesOpen, setTemplatesOpen] = useState(false),
    [presenting, setPresenting] = useState<number | null>(null);
  // The dark canvas (#399): in dark mode unless the person keeps boards
  // light (lib/whiteboard-canvas-pref.ts). Display only – an export draws a
  // light copy (lightCopy) – and the stored colours never change.
  const darkTheme = useDarkTheme();
  const darkCanvas = useDarkCanvas();
  const [exportLight, setExportLight] = useState(false);
  const shownDark = darkCanvas && !exportLight;
  // Own colours stay as chosen on the dark canvas (#455).
  const ownColors = useMemo(() => ownColorSet(allItems), [allItems]);
  const colors = useMemo(() => withOwnColors(boardPalette(shownDark), ownColors), [shownDark, ownColors]);
  // Letters in the board's bars, which are dark in dark mode also above a
  // canvas that is kept light.
  const barPalette = boardPalette(darkTheme || darkCanvas);
  // Runs `copy` while the board is drawn light: re-rendered at once and
  // back afterwards, before the browser paints (nothing flickers).
  const lightCopy = <T,>(copy: () => T): T => {
    if (!shownDark) return copy();
    flushSync(() => setExportLight(true));
    try {
      return copy();
    } finally {
      flushSync(() => setExportLight(false));
    }
  };
  // The quick toggle in "… → View and actions": the same account setting
  // as in Settings → Appearance.
  const toggleDarkCanvas = () => {
    const before = whiteboardCanvas();
    // Dark now: light; light: back to the theme in dark mode, "Dunkel" in light mode (#1374).
    const next = darkCanvas ? "light" : darkTheme ? "theme" : "dark";
    setWhiteboardCanvasLocal(next);
    api("/api/command", { action: "profile.whiteboardCanvas", whiteboardCanvas: next }).catch((e: Error) => {
      setWhiteboardCanvasLocal(before);
      onError(e.message);
    });
  };
  const [tool, setTool] = useState<Tool>("select"),
    [shapeKind, setShapeKind] = useState<ShapeKind>("rectangle"),
    [stickyColor, setStickyColor] = useState(stickyColors[0]),
    [selection, setSelectionState] = useState<Set<string>>(new Set()),
    [editing, setEditing] = useState<string | null>(null),
    [view, setView] = useState<View>({ x: -80, y: -60, zoom: 1 }),
    [marquee, setMarquee] = useState<{ a: Point; b: Point } | null>(null),
    [presence, setPresence] = useState<Presence[]>([]),
    [trails, setTrails] = useState<Map<string, Trail>>(new Map()),
    [guides, setGuides] = useState<Guide[]>([]),
    [snapGrid, setSnapGrid] = useState(() => stored("flowplan-board-snap", false)),
    // Snapping to other elements (#942), per person; Alt turns it off for a gesture.
    [snapping, setSnapping] = useState(() => stored("flowplan-board-snapping", true)),
    // The element a connector end being drawn will attach to (#942).
    [connectTarget, setConnectTarget] = useState<{ connector: string; end: "from" | "to"; target: string } | null>(null),
    // With the connector tool, before pressing: where a connector started
    // under the pointer would attach (#942) – the same start as create().
    [startHint, setStartHint] = useState<ConnectorEnd | null>(null),
    // The line drawn from an arrow handle, and the shapes offered where it
    // was let go on the empty board (`at` on the board) (#942).
    [linkDraft, setLinkDraft] = useState<{ source: string; side: AnchorSide; to: Point; target?: string; anchor?: ConnectorAnchor } | null>(null),
    [connectPicker, setConnectPicker] = useState<{ source: string; side: AnchorSide; at: Point } | null>(null),
    // Cables between ports shown on the board (#90), per person.
    [showCables, setShowCables] = useState(() => stored("flowplan-board-cables", true)),
    [recognize, setRecognize] = useState(() => stored("flowplan-board-recognize", false)),
    // Pen or highlighter with colour, width and opacity (#455), as last used.
    [penSettings, setPenSettings] = useState<PenSettings>(loadPenSettings),
    // Pen-only drawing (lib/stylus.ts): fingers move and zoom, the pen draws.
    [penOnly, setPenOnlyState] = useState(() => penOnlySetting() === "on"),
    // Where a hovering pen is (Apple Pencil hover): a preview of the stroke.
    [hover, setHover] = useState<Point | null>(null),
    // The board is being dragged (hand tool, space, middle mouse button,
    // pen hand or palm): the cursor shows the closed hand (#99).
    [panning, setPanning] = useState(false),
    [stamp, setStamp] = useState(stampChoices[0]),
    [following, setFollowing] = useState(true),
    [arrangeOpen, setArrangeOpen] = useState(false),
    // "Größe …", "Start …" or "Ende …" of an element (#2026, element-menu.tsx).
    [elementDialog, setElementDialog] = useState<ElementDialog | null>(null),
    [imagesOpen, setImagesOpen] = useState(false),
    [rowCards, setRowCards] = useState<Map<string, RowCard>>(new Map()),
    [cardDb, setCardDb] = useState<{ id: string; title: string; rows: { id: string; title: string }[] | null } | null>(null),
    // The tool whose options pop out next to the rail (or above the dock):
    // shown while it is the current tool (see pickTool).
    [menuFor, setMenuFor] = useState<Tool | null>(null),
    [emojiOpen, setEmojiOpen] = useState(false),
    [cardOpen, setCardOpen] = useState(false),
    [cardQuery, setCardQuery] = useState(""),
    // "Seite verknüpfen" finds records by title too (#1086).
    [cardRecords, setCardRecords] = useState<BoardRecordHit[]>([]),
    [status, setStatus] = useState("Gespeichert"),
    [space, setSpace] = useState(false),
    // Layout by the room the board has (see the effect below): "dock" puts
    // the most used tools in one bar at the bottom (phones, short landscape
    // screens, narrow split panes); "menu" marks boards too narrow for the
    // full bottom bar (it then keeps the symbols only where it can).
    [layout, setLayout] = useState<{ dock: boolean; menu: boolean }>({ dock: false, menu: false }),
    [moreOpen, setMoreOpen] = useState(false),
    [actionsOpen, setActionsOpen] = useState(false),
    // The "+" panel next to the tool rail and the moderation menu top right.
    [plusOpen, setPlusOpen] = useState(false),
    [plusQuery, setPlusQuery] = useState(""),
    [moderationOpen, setModerationOpen] = useState(false),
    // Pen, eraser and laser share one button in the rail: the last used.
    [lastDraw, setLastDraw] = useState<Tool>("pen"),
    // Which frame the frame buttons of the bottom bar went to last.
    [frameNav, setFrameNav] = useState(-1);
  // Lines of mind maps are never selected (mindmap.tsx).
  const setSelection = useCallback<React.Dispatch<React.SetStateAction<Set<string>>>>(
    (next) => setSelectionState((before) => dropMindLines(typeof next === "function" ? next(before) : next)),
    [],
  );
  const penColor = penSettings[penSettings.mode].color,
    penWidth = penSettings[penSettings.mode].width;
  const plusButton = useRef<HTMLButtonElement>(null),
    moderationButton = useRef<HTMLButtonElement>(null),
    moreButton = useRef<HTMLButtonElement>(null),
    actionsButton = useRef<HTMLButtonElement>(null),
    arrangeButton = useRef<HTMLButtonElement>(null),
    shapeButton = useRef<HTMLButtonElement>(null);
  // Phones show menus, panels and cards as sheets (board-sheet.tsx).
  const phoneSheet = useBoardSheet();
  // The arrange menu and the shapes take the arrow keys, Home and End;
  // Escape closes them and goes back to their button (#770). The shapes
  // also open by the shortcut while drawing: they take the focus only when
  // opened from their button (shapeFocus), and stay open on a press on the
  // board, as the other tool options do.
  const arrangeMenu = useMenuKeys<HTMLSpanElement>({ open: arrangeOpen && !phoneSheet, close: () => setArrangeOpen(false), trigger: arrangeButton, orientation: "both" });
  const arrangeMenuRef = useCallback(
    (node: HTMLSpanElement | null) => {
      arrangeMenu.ref.current = node;
      fitBarMenu(node);
    },
    [arrangeMenu.ref],
  );
  const shapeMenuOpen = editable && tool === "shape" && menuFor === "shape";
  const shapeMenu = useMenuKeys<HTMLDivElement>({ open: shapeMenuOpen, close: () => setMenuFor(null), trigger: shapeButton, orientation: "both", autoFocus: false, dismissOnOutside: false });
  const shapeFocus = useRef(false);
  useEffect(() => {
    if (shapeMenuOpen && shapeFocus.current) focusMenu(shapeMenu.ref.current);
    shapeFocus.current = false;
  }, [shapeMenuOpen, shapeMenu.ref]);
  const [diagram, setDiagram] = useState<DiagramPanel | null>(null);
  // The right-docked panels (#722): frames (components/whiteboard/
  // board-extras.tsx), the libraries (diagram) and planning poker
  // (facilitation.tsx) – one at a time, see the layout effect below.
  const [framesOpen, setFramesOpen] = useState(false),
    [pokerHidden, setPokerHidden] = useState(false);
  const docksBefore = useRef<RightDock[]>([]);
  const container = useRef<HTMLDivElement>(null),
    svg = useRef<SVGSVGElement>(null),
    gesture = useRef<Gesture | null>(null),
    pointers = useRef(new Map<number, Point>()),
    // The pointer that started the running gesture: with a pen, a palm
    // resting on the screen neither draws, pans nor ends the stroke.
    owner = useRef<{ id: number; type: string } | null>(null),
    pinch = useRef<{ distance: number; center: Point; view: View } | null>(
      null,
    ),
    fileInput = useRef<HTMLInputElement>(null),
    importInput = useRef<HTMLInputElement>(null),
    dirty = useRef(false),
    lastVector = useRef<Uint8Array | null>(null),
    inflight = useRef(false),
    // Own changes are on their way: not on the server yet, no longer dirty.
    travelling = useRef(false),
    // Up to which own change the page's leaving sent them already.
    leftWith = useRef(-1),
    // The board's live channel (the cursors' event stream) is open: changes
    // of the others arrive as a "changed" signal, the board asks the server
    // only then (and after own changes), not every second.
    boardLive = useRef(false),
    signaled = useRef(false),
    lastExchange = useRef(0),
    syncClient = useRef(""),
    cursor = useRef<(Point & { laser?: boolean; view?: Presence["view"] }) | null | undefined>(undefined),
    lastPointer = useRef<Point | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  // The element whose text editor is opening: keys typed before it shows
  // still land there.
  const editRef = useRef<string | null>(null);
  useEffect(() => {
    editRef.current = editing;
  }, [editing]);
  // The system's undo and redo gestures on iPhone and iPad (#1465).
  const systemUndo = useSystemUndo(undo, {
    container,
    busy: () => !!editRef.current || !!cellEdit,
    editable,
  });
  // Apple Pencil double-tap and squeeze (from the iPad app, lib/stylus.ts):
  // what the iPad's settings ask for – eraser, previous tool or the colours.
  const previousTool = useRef<Tool>("select");
  const currentTool = useRef<Tool>("select");
  useEffect(() => {
    if (tool !== currentTool.current) previousTool.current = currentTool.current;
    currentTool.current = tool;
  }, [tool]);
  useEffect(() => {
    if (!editable) return;
    return onPencilAction(({ preferred }) => {
      const now = currentTool.current;
      const next: Tool | null =
        preferred === "switchEraser"
          ? now === "eraser"
            ? previousTool.current === "eraser"
              ? "pen"
              : previousTool.current
            : "eraser"
          : preferred === "switchPrevious"
            ? previousTool.current === now
              ? "select"
              : previousTool.current
            : preferred !== "ignore"
              ? "pen"
              : null;
      if (!next) return;
      // Like chooseTool below (the setters are stable).
      setTool(next);
      setMenuFor(TOOL_MENUS.has(next) ? next : null);
      if (next === "hand") setSelection((s) => (s.size ? new Set() : s));
    });
  }, [editable]);
  // Board changes (own and remote) re-render once per frame.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setItems(read()));
    };
    itemsMap.observeDeep(update);
    const onUpdate = (_u: Uint8Array, origin: unknown) => {
      if (origin !== "remote") {
        dirty.current = true;
        setStatus("Änderungen …");
        written.current++;
        // Also with a connection: the browser may be ended before the next save.
        keepTimer.current ??= setTimeout(keep, away.current || !navigator.onLine ? 500 : 200);
      }
    };
    doc.on("update", onUpdate);
    setItems(read());
    return () => {
      cancelAnimationFrame(frame);
      itemsMap.unobserveDeep(update);
      doc.off("update", onUpdate);
    };
  }, [doc, itemsMap, read, keep]);
  // Somebody else changed a text: an open field shows it, so that what is
  // typed next goes on from there; one's own text that went is told.
  const openText = useRef<string | null>(null);
  openText.current = editing;
  useEffect(
    () => {
      let wait: ReturnType<typeof setTimeout> | undefined;
      const watch = watchTexts(itemsMap, {
        lost: tellOverwritten,
        // Both write in it: each keeps their own words in the open field, for
        // foreign ones under the caret would mix with them. A moment after
        // the last key, or on leaving, it is clear whose text stayed.
        contested: (element) => {
          if (openText.current !== element) return false;
          clearTimeout(wait);
          wait = setTimeout(() => watch.settle(element), 1500);
          return true;
        },
        replaced: (element, text) => {
          const field = openText.current === element ? container.current?.querySelector<HTMLTextAreaElement>("textarea.wb-editor") : null;
          if (!field || field.value === text) return;
          const at = Math.min(field.selectionStart, text.length);
          field.value = text;
          field.setSelectionRange(at, at);
        },
      });
      texts.current = watch;
      return () => {
        clearTimeout(wait);
        watch.stop();
        texts.current = null;
      };
    },
    [itemsMap],
  );
  useEffect(() => {
    if (editing) return () => texts.current?.settle(editing);
  }, [editing]);
  // A device turned while writing: the board moves so the open field stays
  // above the on-screen keyboard. One's own panning is left alone.
  useEffect(() => {
    if (!editing) return;
    let width = window.innerWidth;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const reveal = () => {
      const el = container.current,
        field = el?.querySelector<HTMLElement>("textarea.wb-editor"),
        vv = window.visualViewport;
      if (!el || !field || !vv || vv.scale > 1.01) return;
      const board = el.getBoundingClientRect(),
        box = field.getBoundingClientRect();
      const dy = caretScroll(box, visibleBand(board, vv));
      const dx = caretScroll({ top: box.left, bottom: box.right }, { top: board.left, bottom: board.right });
      if (dx || dy) setView((v) => ({ ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom }));
    };
    const turned = () => {
      if (window.innerWidth === width) return;
      width = window.innerWidth;
      timers.forEach(clearTimeout);
      // iOS tells the keyboard's new size late.
      timers = [300, 700, 1100].map((ms) => setTimeout(reveal, ms));
    };
    window.addEventListener("resize", turned);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("resize", turned);
    };
  }, [editing]);
  // Start with the whole board in view (or the last view on this device).
  useEffect(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem(`flowplan-board-view:${pageId}`) || "null",
      );
      if (saved && Number.isFinite(saved.zoom)) {
        setView(saved);
        return;
      }
    } catch {}
    fitToContent(read(), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId]);
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(
          `flowplan-board-view:${pageId}`,
          JSON.stringify(view),
        );
      } catch {}
    }, 400);
    return () => clearTimeout(timer);
  }, [view, pageId]);
  // Exchange with the server like documents do; cursors travel along.
  const notSaved = useNotSaved();
  // The page's top bar says it too: on a phone the board's own state is in a menu.
  const refusedSave = status === "failed";
  useEffect(() => {
    if (!refusedSave) return;
    onSaveFailed?.(true);
    return () => onSaveFailed?.(false);
  }, [refusedSave, onSaveFailed]);
  const sync = useCallback(async () => {
    // Signed out: the board's changes wait here until the next sign-in.
    // Made offline and not created yet: nothing to exchange.
    if (inflight.current || sessionEnded() || isPendingPage(pageId)) return;
    inflight.current = true;
    const send = editable && dirty.current;
    const guestUrl = guest ? shareBoardUrl(guest) : null;
    const vector = Y.encodeStateVector(doc);
    const update = send
      ? sharedUpdate(doc, lastVector.current)
      : null;
    signaled.current = false;
    lastExchange.current = Date.now();
    syncClient.current ||= crypto.randomUUID();
    if (send) {
      dirty.current = false;
      travelling.current = true;
      setStatus("Speichern …");
    }
    try {
      const result = await api<{
        state: string;
        presence: { user_id: string; name: string; x: number; y: number }[];
      }>(guestUrl || "/api/command", {
        action: guestUrl ? "sync" : "whiteboard.sync",
        pageId,
        generation,
        ...(update ? { update: to64(update) } : {}),
        // Only what this board lacks comes back.
        vector: to64(vector),
        client: syncClient.current,
      }, guestUrl ? {} : accountHeaders());
      Y.applyUpdate(doc, from64(result.state), "remote");
      if (send) lastVector.current = vector;
      away.current = false;
      // Everything is on the server – or drawn while it was sent: kept anew.
      if (dirty.current) {
        if (keepTimer.current) keep();
      } else {
        clearTimeout(keepTimer.current);
        keepTimer.current = undefined;
        keptUpTo.current = written.current;
        void parts.current?.drop();
      }
      if (send) notSaved.clear();
      setStatus(dirty.current ? "Änderungen …" : "Gespeichert");
    } catch (e) {
      if (send) {
        dirty.current = true;
        away.current = true;
        if (!guest) keep();
      }
      const message = (e as Error).message;
      // The server's message, in the language it is shown in.
      if (message === serverMessage(NEW_GENERATION)) onReload();
      else {
        // The server is briefly away, or only the check for others' changes
        // failed: the next tick asks again. Signed out, the banner says so.
        const refused = navigator.onLine && send && !isTransient(e) && !sessionEnded();
        setStatus(!navigator.onLine ? "offline" : refused ? "failed" : sessionEnded() ? "unsaved" : "retrying");
        if (refused) notSaved.show("drawing", message, () => syncNow.current());
      }
    } finally {
      inflight.current = false;
      if (send) travelling.current = false;
    }
  }, [doc, editable, generation, onReload, pageId, guest, keep, notSaved]);
  // Own changes go out within the tick, others' after their signal; without
  // the live channel every tick asks, with it a full check every 20 s.
  const syncNow = useRef(() => {});
  syncNow.current = () => {
    if (inflight.current) signaled.current = true;
    else void sync();
  };
  useEffect(() => {
    const timer = setInterval(() => {
      if (dirty.current || signaled.current || !boardLive.current || Date.now() - lastExchange.current > 20_000) void sync();
    }, 900);
    // Also what an earlier save still carries: the browser drops that
    // request with the page.
    const leave = () => {
      if (!editable || !(dirty.current || travelling.current) || isPendingPage(pageId) || leftWith.current === written.current) return;
      leftWith.current = written.current;
      const body = JSON.stringify({
        action: guest ? "sync" : "whiteboard.sync",
        pageId,
        generation,
        update: to64(
          sharedUpdate(doc, lastVector.current),
        ),
        cursor: null,
      });
      // Kept first: the request may never get through.
      const writer = guest ? null : parts.current,
        sent = Y.snapshot(doc);
      if (writer) keep();
      if (sessionEnded()) return;
      void fetch(guest ? shareBoardUrl(guest) : "/api/command", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(guest ? {} : accountHeaders()) },
        body,
        keepalive: body.length < 60000,
      })
        .then((r) => {
          if (r.ok && writer && Y.equalSnapshots(Y.snapshot(doc), sent)) void writer.drop();
        })
        .catch(() => {});
    };
    // Asked, as for a document (components/editor.tsx): while the page still
    // runs, the changes get to this device and mostly to the server, too.
    // Not for a board made offline: all of it is on this device.
    const leaving = (event: BeforeUnloadEvent) => {
      if (!editable || !(dirty.current || travelling.current) || isPendingPage(pageId)) return;
      leave();
      event.preventDefault();
    };
    // A phone ends an app in the background without another word.
    const hidden = () => {
      if (document.visibilityState !== "hidden" || !editable || !(dirty.current || travelling.current)) return;
      if (!guest) keep();
      void sync();
    };
    window.addEventListener("beforeunload", leaving);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearInterval(timer);
      window.removeEventListener("beforeunload", leaving);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
      leave();
    };
  }, [sync, doc, editable, generation, pageId, guest, keep]);

  // Live cursors: own position goes out up to ~15 times a second, the others
  // arrive as a server-sent event stream (polling if a proxy blocks it).
  // Laser pointer: recent points per person fade out after a moment.
  const trailsRef = useRef(new Map<string, Trail>());
  const trailFrame = useRef(0);
  const addTrail = useCallback((key: string, p: Point) => {
    const now = Date.now();
    const list = (trailsRef.current.get(key) || []).filter((q) => now - q.t < 700);
    list.push({ x: p.x, y: p.y, t: now });
    trailsRef.current.set(key, list.slice(-40));
    if (trailFrame.current) return;
    const tick = () => {
      const t = Date.now();
      let any = false;
      for (const [k, points] of trailsRef.current) {
        const kept = points.filter((q) => t - q.t < 700);
        if (kept.length) any = true;
        trailsRef.current.set(k, kept);
      }
      setTrails(new Map(trailsRef.current));
      trailFrame.current = any ? requestAnimationFrame(tick) : 0;
    };
    trailFrame.current = requestAnimationFrame(tick);
  }, []);
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSent = useRef(0);
  // Whether anyone else has the board open (the stream's "audience" signal,
  // lib/live-audience.ts; unknown counts as yes): alone, the pointer is not
  // sent – nobody would see it – and goes out as it then is when someone
  // arrives. `latest`: the pointer as it is (undefined: never on the board);
  // `shown`: whether the last one sent was on the board.
  const audience = useRef(true);
  const latest = useRef<(Point & { laser?: boolean; view?: Presence["view"] }) | null | undefined>(undefined);
  const shown = useRef(false);
  const flushCursor = useCallback(() => {
    sendTimer.current = null;
    const c = cursor.current;
    if (c === undefined) return;
    cursor.current = undefined;
    lastSent.current = Date.now();
    shown.current = c !== null;
    void fetch(guest ? shareBoardUrl(guest) : `/api/whiteboards/${pageId}/cursor`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(guest ? { action: "cursor", pageId, clientId: guest.clientId, point: c && { x: c.x, y: c.y, ...(c.laser ? { laser: true } : {}), ...(c.view ? { view: c.view } : {}) } } : c),
      keepalive: c === null,
    }).catch(() => {});
  }, [pageId, guest]);
  const queueCursor = useCallback(
    (point: (Point & { laser?: boolean; view?: Presence["view"] }) | null) => {
      latest.current = point;
      if (!audience.current) return;
      cursor.current = point;
      if (sendTimer.current) return;
      const wait = point === null ? 0 : Math.max(0, 66 - (Date.now() - lastSent.current));
      sendTimer.current = setTimeout(flushCursor, wait);
    },
    [flushCursor],
  );
  useEffect(() => {
    const others = new Map<string, Presence>();
    const publish = () => setPresence([...others.values()]);
    const take = (c: { userId: string; name: string; x: number; y: number; laser?: boolean; view?: Presence["view"] }) => {
      others.set(c.userId, { user_id: c.userId, name: c.name, x: c.x, y: c.y, laser: c.laser, view: c.view });
      if (c.laser) addTrail(c.userId, { x: c.x, y: c.y });
    };
    let source: LiveSource | null = null,
      poll: ReturnType<typeof setInterval> | null = null,
      failures = 0;
    const stopPolling = () => {
      if (poll) clearInterval(poll);
      poll = null;
    };
    const startPolling = () => {
      if (poll) return;
      poll = setInterval(async () => {
        try {
          const list = await api<{ userId: string; name: string; x: number; y: number; laser?: boolean; view?: Presence["view"] }[]>(
            `/api/whiteboards/${pageId}/cursors`,
          );
          others.clear();
          list.forEach(take);
          publish();
        } catch (e) {
          if (refusedAccess(e)) stopPolling();
        }
      }, 700);
    };
    // Guests have the stream only (no list to poll).
    if (typeof EventSource === "undefined") {
      if (!guest) startPolling();
    } else {
      source = new LiveSource(guest ? `${shareBoardUrl(guest)}?pageId=${pageId}&client=${guest.clientId}` : `/api/whiteboards/${pageId}/cursors`);
      source.onopen = () => {
        // Anything missed while the channel was down: one exchange now.
        boardLive.current = true;
        syncNow.current();
      };
      source.onmessage = (event) => {
        failures = 0;
        stopPolling();
        boardLive.current = true;
        const data = JSON.parse(event.data);
        if (data.type === "changed") {
          if (data.from !== syncClient.current) syncNow.current();
          return;
        }
        if (data.type === "audience") {
          const before = audience.current;
          audience.current = data.others !== false;
          // Someone arrived: the pointer as it is now (or that it left).
          if (audience.current && !before && latest.current !== undefined && (latest.current || shown.current)) queueCursor(latest.current);
          return;
        }
        if (data.type === "snapshot") {
          others.clear();
          data.cursors.forEach(take);
        } else if (data.type === "cursor") take(data);
        else if (data.type === "leave") others.delete(data.userId);
        else if (!guest) boardSignal(pageId, data);
        publish();
      };
      source.onerror = () => {
        boardLive.current = false;
        // Who else is there is not known while the stream is down.
        audience.current = true;
        if (++failures >= 3 && !guest) startPolling();
      };
    }
    return () => {
      boardLive.current = false;
      audience.current = true;
      source?.close();
      stopPolling();
      if (sendTimer.current) clearTimeout(sendTimer.current);
      void fetch(guest ? shareBoardUrl(guest) : `/api/whiteboards/${pageId}/cursor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: guest ? JSON.stringify({ action: "cursor", pageId, clientId: guest.clientId, point: null }) : "null",
        keepalive: true,
      }).catch(() => {});
    };
  }, [pageId, guest, queueCursor]);

  // ---- coordinates ----
  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const rect = svg.current!.getBoundingClientRect(),
      v = viewRef.current;
    return {
      x: (clientX - rect.left) / v.zoom + v.x,
      y: (clientY - rect.top) / v.zoom + v.y,
    };
  }, []);
  const toScreen = (p: Point) => ({
    x: (p.x - view.x) * view.zoom,
    y: (p.y - view.y) * view.zoom,
  });
  // Items with local ids (templates, imports) placed around a point,
  // by default the middle of the view.
  function insertDrafts(drafts: BoardDraft[], at = center()) {
    const box = contentBounds(
      drafts.map((d) => ({ ...d, z: 0 })),
      new Map(drafts.map((d) => [d.id, { ...d, z: 0 }])),
    );
    const zs = read().map((i) => i.z || 0);
    const placed = placeDrafts(drafts, {
      dx: at.x - (box ? box.x + box.w / 2 : 0),
      dy: at.y - (box ? box.y + box.h / 2 : 0),
      newId: () => crypto.randomUUID(),
      topZ: Math.max(0, ...zs),
      bottomZ: Math.min(0, ...zs),
    });
    change(() => {
      for (const item of placed) {
        const map = new Y.Map<unknown>();
        for (const [key, value] of Object.entries(item))
          if (key !== "id" && value !== undefined) map.set(key, value);
        itemsMap.set(item.id, map);
      }
    });
    setSelection(new Set(placed.map((item) => item.id)));
    return placed;
  }
  // Excalidraw and draw.io files: the server reads them and stores their
  // pictures; the items land in the view (or where the file was dropped).
  async function importBoardFile(file: File, at?: Point) {
    if (guest) return onError(t("Hochladen ist für Gäste nicht möglich.", "Uploading is not available to guests."));
    if (file.size > BOARD_IMPORT_LIMITS.bytes)
      return onError(t("Die Datei ist zu groß (höchstens 20 MB).", "The file is too large (at most 20 MB)."));
    try {
      setStatus(t("Datei wird importiert …", "Importing file …"));
      const body = new FormData();
      body.set("pageId", pageId);
      body.set("file", file);
      const response = await fetch("/api/whiteboards/import", { method: "POST", body });
      const result = await response.json();
      if (!response.ok) throw new Error(serverMessage(result.error) || t("Import fehlgeschlagen.", "Import failed."));
      const drafts = result.items as BoardDraft[];
      if (!drafts.length) return onError(t("Die Datei enthält nichts, was sich übernehmen lässt.", "The file contains nothing that can be imported."));
      const placed = insertDrafts(drafts, at);
      if (!at) fitToContent(placed);
      if (result.replaced)
        onError(
          t(
            `${result.replaced} Elemente ließen sich nicht genau übernehmen und sind jetzt Notizen.`,
            `${result.replaced} elements could not be taken over exactly and are now notes.`,
          ),
        );
    } catch (e) {
      onError((e as Error).message);
    }
  }
  // Presentation: frames in the order of the frames panel (reading order
  // until someone changes it), without hidden ones, one at a time.
  const slides = presentationSlides(items);
  function showSlide(index: number) {
    // A collapsed frame opens when it is presented (#455) – for the
    // presenter only, and folds again when the presentation ends.
    const shown = slides[index];
    if (shown) folding.reveal(shown.id, "present");
    const frame = shown && (folding.stored(shown.id) ?? shown);
    const rect = container.current?.getBoundingClientRect();
    if (!frame || !rect) return setPresenting(null);
    setPresenting(index);
    if (index !== presenting) announce(`${t(`Rahmen ${index + 1} von ${slides.length}`, `Frame ${index + 1} of ${slides.length}`)}${shown.text ? `: ${shown.text}` : ""}`);
    setSelection(new Set());
    setEditing(null);
    const zoom = Math.min(
      4,
      (rect.width - 80) / frame.w,
      (rect.height - 120) / (frame.h + 30),
    );
    moveCamera({
      zoom,
      x: frame.x + frame.w / 2 - rect.width / zoom / 2,
      y: frame.y - 15 + frame.h / 2 - rect.height / zoom / 2,
    });
  }
  const refold = folding.refold;
  useEffect(() => {
    if (presenting === null) refold("present");
  }, [presenting, refold]);
  // "Alles anzeigen", "Auswahl zeigen" (⇧2), the next frame of a
  // presentation and jumping to a collaborator glide there (eased pan and
  // zoom) instead of cutting; any own pan or zoom stops the glide.
  const stopCamera = useRef(() => {});
  function moveCamera(target: View) {
    stopCamera.current();
    const from = viewRef.current,
      rect = svg.current?.getBoundingClientRect();
    const size = { width: rect?.width || 800, height: rect?.height || 600 };
    stopCamera.current = tween(DURATION.camera, (progress) =>
      setView(interpolateCamera(from, target, progress, size)),
    );
  }
  function fitToContent(list = read(), animate = true) {
    const rect = container.current?.getBoundingClientRect();
    // On a whiteboard page the content goes below the page's title card
    // (#994, title-card.tsx: --wb-head-h, the room it takes from the top).
    const head = container.current ? parseFloat(getComputedStyle(container.current).getPropertyValue("--wb-head-h")) || 0 : 0;
    // The tool bar on the left, not the compact layout's bar at the bottom
    // (measured: a phone's first view comes before that layout is drawn).
    const bar = container.current && !boardLayout(container.current).dock ? container.current.querySelector(".wb-toolbar")?.getBoundingClientRect() : null;
    const toolbar = rect && bar?.width ? { top: bar.top - rect.top, right: bar.right - rect.left, bottom: bar.bottom - rect.top } : null;
    const target = (rect && fitContentView(list, rect, { head, toolbar })) || { x: -80, y: -60 - head, zoom: 1 };
    if (animate) moveCamera(target);
    else setView(target);
  }
  const zoomAt = useCallback((factor: number, at?: Point) => {
    stopFollowing.current();
    stopCamera.current();
    setView((v) => {
      const rect = svg.current?.getBoundingClientRect();
      const sx = at ? at.x : (rect?.width || 0) / 2,
        sy = at ? at.y : (rect?.height || 0) / 2;
      const zoom = Math.max(0.1, Math.min(4, v.zoom * factor));
      const wx = sx / v.zoom + v.x,
        wy = sy / v.zoom + v.y;
      return { zoom, x: wx - sx / zoom, y: wy - sy / zoom };
    });
  }, []);
  function resetZoom() {
    stopFollowing.current();
    const rect = svg.current?.getBoundingClientRect();
    if (rect) moveCamera(actualSizeView(viewRef.current, rect, read()));
  }
  // Page cards with their document (#549): the wheel scrolls inside one
  // that is selected or that the pointer rests on (lib/whiteboard-page-cards.ts).
  const lastWheelPan = useRef(0);
  const cardHover = useRef<{ id: string; since: number } | null>(null);
  const cardScrolls = useRef<(e: WheelEvent) => boolean>(() => false);
  cardScrolls.current = (e) => {
    const scroller = (e.target as Element | null)?.closest?.<HTMLElement>("[data-wb-scroll]");
    const id = scroller?.closest("[data-item]")?.getAttribute("data-item");
    if (!scroller || !id) return false;
    return wheelScrollsCard({
      selected: selection.has(id),
      hoverSince: cardHover.current?.id === id ? cardHover.current.since : null,
      lastPan: lastWheelPan.current,
      now: Date.now(),
      deltaY: e.deltaY,
      scrollTop: scroller.scrollTop,
      scrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
    });
  };
  // Wheel: pinch or Ctrl zooms, otherwise the board scrolls.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      // Over the document of a large page card (#549): it scrolls itself
      // when the card is selected or the pointer rests on it.
      if (!e.ctrlKey && !e.metaKey && cardScrolls.current(e)) return;
      e.preventDefault();
      lastWheelPan.current = Date.now();
      stopCamera.current();
      const rect = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey)
        zoomAt(Math.exp(-e.deltaY * 0.01), {
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        });
      else
        setView((v) => ({
          ...v,
          x: v.x + e.deltaX / v.zoom,
          y: v.y + e.deltaY / v.zoom,
        }));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
    // The canvas is a new element after entering or leaving full screen.
  }, [zoomAt, fullscreen]);

  // The style bar's size and the board's, for placeStyleBar: after each
  // render (the bar's buttons follow the selection) and when either one
  // changes size by itself (a menu of its buttons, the window, full
  // screen). The bar's width does not depend on where it is (width:
  // max-content in app/globals.css), so placing it never resizes it. Pans
  // and zooms render without a new size and so without a second render;
  // while dragging there is no bar.
  const styleBar = useRef<HTMLDivElement | null>(null),
    styleBarObserver = useRef<ResizeObserver | null>(null);
  const [barSize, setBarSize] = useState<{ w: number; h: number; boardW: number; boardH: number; free: number; dockTop: number | null; fieldH: number } | null>(null);
  const measureBar = useCallback(() => {
    const bar = styleBar.current,
      el = container.current;
    if (!bar || !el) return;
    // The text field can be taller than its element (textareas have a
    // minimum height in app/globals.css: room for more lines while typing).
    const field = el.querySelector<HTMLElement>("textarea.wb-editor");
    // Down to the view bar at the bottom (undo, zoom, actions): the bar
    // does not cover it.
    // The compact layout has its tools there instead, and the bar's own
    // place below the corner buttons (app/globals.css: 56 px, they 8 px).
    const viewBar = el.querySelector<HTMLElement>(":scope > .wb-zoom, :scope > .wb-toolbar.wb-dock");
    const corner = el.querySelector<HTMLElement>(":scope > .wb-corner-start");
    const next = {
      w: bar.offsetWidth,
      h: bar.offsetHeight,
      boardW: el.clientWidth,
      boardH: viewBar ? Math.min(el.clientHeight, viewBar.offsetTop) : el.clientHeight,
      free: el.querySelector<HTMLElement>(":scope > .wb-side-panel")?.offsetLeft ?? el.clientWidth,
      dockTop: corner ? corner.offsetTop + 48 : null,
      fieldH: field?.offsetHeight ?? 0,
    };
    setBarSize((s) =>
      s && s.w === next.w && s.h === next.h && s.boardW === next.boardW && s.boardH === next.boardH && s.free === next.free && s.dockTop === next.dockTop && s.fieldH === next.fieldH
        ? s
        : next,
    );
  }, []);
  useLayoutEffect(measureBar);
  const styleBarRef = useCallback(
    (bar: HTMLDivElement | null) => {
      styleBarObserver.current?.disconnect();
      styleBarObserver.current = null;
      styleBar.current = bar;
      if (!bar || typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(measureBar);
      observer.observe(bar);
      if (container.current) observer.observe(container.current);
      styleBarObserver.current = observer;
    },
    [measureBar],
  );
  // The board's size on screen: what of it is in view (page cards, #549).
  const [boardSize, setBoardSize] = useState({ w: 1200, h: 800 });
  // Which layout fits the board: measured before painting, so phones never
  // see the desktop tool column first.
  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const phone = window.matchMedia(PHONE_QUERY);
    const measure = () => {
      const { width, height, dock, menu } = boardLayout(el);
      setLayout((l) => (l.dock === dock && l.menu === menu ? l : { dock, menu }));
      setBoardSize((b) => (b.w === width && b.h === height ? b : { w: width, h: height }));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    phone.addEventListener("change", measure);
    return () => {
      observer?.disconnect();
      phone.removeEventListener("change", measure);
    };
    // The board is a new element after entering or leaving full screen.
  }, [fullscreen]);
  // The middle mouse button pans the board; the browser's own autoscroll
  // (Windows, Linux) must not start at the same time and scroll the page
  // (#915). Its default action is on mousedown, so it's cancelled there.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const middle = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault();
    };
    el.addEventListener("mousedown", middle);
    el.addEventListener("auxclick", middle);
    return () => {
      el.removeEventListener("mousedown", middle);
      el.removeEventListener("auxclick", middle);
    };
  }, [fullscreen]);
  // Phones: the page opens with the whole board in view – the title just
  // above, the tools above the tab bar – not with the tools below the fold.
  useEffect(() => {
    const el = container.current;
    if (!el || !window.matchMedia("(max-width: 760px), (max-height: 500px)").matches) return;
    const scroller = el.closest(".main-scroll");
    if (!scroller) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (scroller.scrollTop > 0 || active?.closest("input, textarea, [contenteditable='true']")) return;
      const below = el.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
      if (below > 0) scroller.scrollTop = Math.ceil(below);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  // The tool sheet, the "+" panel, the moderation menu and the actions menu
  // close on a tap elsewhere or Escape. (On phones the moderation menu is a
  // sheet above the board, which does so by itself.)
  const moderationMenu = moderationOpen && !phoneSheet;
  useEffect(() => {
    if (!moreOpen && !actionsOpen && !plusOpen && !moderationMenu) return;
    const close = () => {
      setMoreOpen(false);
      setActionsOpen(false);
      setPlusOpen(false);
      setModerationOpen(false);
    };
    const down = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.(".wb-sheet, .wb-actions, .wb-more, .wb-actions-toggle, .wb-plus, .wb-plus-toggle, .wb-moderation-toggle")) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
      // Back to the button that opened the popover, as with menus.
      const trigger = (plusOpen ? plusButton : moderationMenu ? moderationButton : actionsOpen ? actionsButton : moreButton).current;
      (trigger || container.current)?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [moreOpen, actionsOpen, plusOpen, moderationMenu]);
  useBackLayer(moreOpen || actionsOpen || plusOpen || moderationMenu, () => {
    setMoreOpen(false);
    setActionsOpen(false);
    setPlusOpen(false);
    setModerationOpen(false);
  });
  // A tool's setup panel (private mode and estimating too, components/
  // whiteboard/facilitation.tsx); on phones it is a sheet, which looks after
  // Back and Escape itself.
  const sidePanel = !!toolPanel && !phoneSheet;
  useBackLayer(sidePanel, () => setToolPanel(null));
  // The options of the chosen tool (a sticky note's colours, the pens, the
  // stamps); the shapes' menu registers itself (useMenuKeys above).
  useBackLayer(menuFor === tool && TOOL_MENUS.has(tool) && !shapeMenuOpen, () => setMenuFor(null));
  // A tool's setup panel stays open while people work on the board (votes
  // are cast with it open); Escape in it closes it, back to "Moderation".
  useEffect(() => {
    if (!sidePanel) return;
    // Bubbling, so an open choice list (components/select.tsx) closes first.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !(e.target as Element | null)?.closest?.(".wb-panel")) return;
      e.preventDefault();
      setToolPanel(null);
      (moderationButton.current || container.current)?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [sidePanel]);
  // The rail's draw button remembers the draw tool used last (P, X, K).
  useEffect(() => {
    if (tool === "pen" || tool === "eraser" || tool === "laser") setLastDraw(tool);
  }, [tool]);
  // The "+" panel opens with an empty search.
  useEffect(() => {
    if (!plusOpen && !moreOpen) setPlusQuery("");
  }, [plusOpen, moreOpen]);
  // A drawing tool in hand (the pen's touchstart below).
  const drawingRef = useRef(false);
  drawingRef.current = tool === "laser" || (editable && (tool === "pen" || tool === "eraser"));
  // A finger on the board never scrolls or zooms the page – touch-action
  // alone is not always enough in iOS web views. Menus and fields that
  // scroll themselves keep their touches.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const move = (e: TouchEvent) => {
      if (!e.cancelable) return;
      const target = e.target as Element | null;
      if (target?.closest?.(".wb-sheet, .wb-actions, .wb-plus, .wb-panel, .wb-comment-popover, .wb-style-bar, textarea, input, select")) return;
      e.preventDefault();
    };
    // The Apple Pencil drawing on the canvas (#548): its touchstart is
    // cancelled, as on the notebook's ink layer, so WebKit starts no
    // Scribble, callout or text selection under it that would take the
    // touch over and cut the stroke. Not while a text field has the focus
    // (handwriting into it, writingInField) and only with the drawing tools,
    // whose pen taps need no click.
    const start = (e: TouchEvent) => {
      if (!e.cancelable || !stylusTouch(e) || !drawingRef.current) return;
      const target = e.target as Element | null;
      if (!target?.closest?.(".wb-canvas") || target.closest("foreignObject, textarea, input, select, [contenteditable]")) return;
      if (document.activeElement?.matches?.("textarea, input, select, [contenteditable]:not([contenteditable='false'])")) return;
      e.preventDefault();
    };
    el.addEventListener("touchstart", start, { passive: false });
    el.addEventListener("touchmove", move, { passive: false });
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
    };
  }, [fullscreen]);

  // ---- editing the board ----
  // Text that fits its element (#1017): the elements whose size, text or
  // font changed in a change get their height or shown font size measured
  // and stored at its end – in the same transaction, so one undo step, and
  // only by the person who changed them (others get the stored outcome).
  const fitPending = useRef(new Map<string, boolean>());
  // The top edge is being dragged: a growing element grows upwards.
  const fitKeepBottom = useRef(false);
  const applyFits = useCallback(() => {
    const pending = fitPending.current;
    if (!pending.size) return;
    const host = container.current;
    for (const [id] of pending) {
      const map = itemsMap.get(id);
      if (!map) continue;
      const item = map.toJSON() as WhiteboardItem;
      if (!hasTextFit(item)) continue;
      const measure = item.text?.trim() ? textMeasure(host, item) : null;
      const props = measure ? fitProps(item, measure, fitKeepBottom.current) : item.fitSize !== undefined ? { fitSize: undefined } : {};
      for (const [key, value] of Object.entries(props))
        if (value === undefined) map.delete(key);
        else map.set(key, value);
    }
    pending.clear();
  }, [itemsMap]);
  const change = useCallback(
    (fn: () => void) =>
      doc.transact(() => {
        fn();
        applyFits();
      }, LOCAL),
    [doc, applyFits],
  );
  const setProps = useCallback(
    (id: string, props: Partial<WhiteboardItem>) => {
      const map = itemsMap.get(id);
      if (!map) return;
      if (Object.keys(props).some((key) => FIT_KEYS.has(key))) fitPending.current.set(id, true);
      // A collapsed frame keeps its full height; only its bar is drawn
      // shorter (#455).
      if ("h" in props && map.get("type") === "frame" && Array.isArray(map.get("collapsed"))) {
        const { h: _h, ...rest } = props;
        props = rest;
      }
      for (const [key, value] of Object.entries(props))
        if (value === undefined) map.delete(key);
        else if (JSON.stringify(map.get(key)) !== JSON.stringify(value))
          map.set(key, value);
    },
    [itemsMap],
  );
  // Board-wide state (voting, timer) lives next to the items.
  const metaMap = useMemo(() => doc.getMap<unknown>("meta"), [doc]);
  useEffect(() => {
    const update = () => setMeta(metaMap.toJSON() as WhiteboardMeta);
    update();
    metaMap.observe(update);
    return () => metaMap.unobserve(update);
  }, [metaMap]);
  const setMetaValue = (key: keyof WhiteboardMeta, value: unknown) =>
    doc.transact(() => {
      if (value === undefined) metaMap.delete(key);
      else metaMap.set(key, value);
    }, LOCAL);
  // "Folge mir": one person presents, the others see what they see.
  const presenter = meta.presenter;
  const amPresenter = !!presenter && presenter.userId === userId;
  function visibleRect() {
    const rect = svg.current?.getBoundingClientRect();
    const v = viewRef.current;
    return {
      x: v.x,
      y: v.y,
      w: Math.max(1, (rect?.width || 800) / v.zoom),
      h: Math.max(1, (rect?.height || 600) / v.zoom),
    };
  }
  const stopFollowing = useRef(() => {});
  stopFollowing.current = () => {
    if (presenter && !amPresenter && following) setFollowing(false);
  };
  useEffect(() => {
    setFollowing(true);
  }, [presenter?.userId, presenter?.since]);
  // The presenter's view goes out with the cursor, and at least every few
  // seconds for those who join later.
  useEffect(() => {
    if (!amPresenter) return;
    const send = () => {
      const at = lastPointer.current || { x: view.x, y: view.y };
      queueCursor({ x: Math.round(at.x), y: Math.round(at.y), view: visibleRect() });
    };
    const timer = setTimeout(send, 80);
    const beat = setInterval(send, 4000);
    return () => {
      clearTimeout(timer);
      clearInterval(beat);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amPresenter, view, queueCursor]);
  // Breakout rooms on this board (components/whiteboard/breakout-follow.ts):
  // to the frame of this person's room while they are open, back to where
  // the board was when everyone comes back. The room's frame wins over
  // following a presenter.
  const breakout = useBreakoutFollow(pageId);
  const breakoutFrame = breakout?.frame ?? null;
  const breakoutBack = useRef<View | null>(null);
  const frameReady = !!breakoutFrame && byId.get(breakoutFrame)?.type === "frame";
  function toBreakoutFrame() {
    const frame = breakoutFrame ? byId.get(breakoutFrame) : undefined;
    if (!frame) return;
    const rect = svg.current?.getBoundingClientRect();
    const w = rect?.width || 800,
      h = rect?.height || 600;
    const box = { x: frame.x - 40, y: frame.y - 60, w: frame.w + 80, h: frame.h + 100 };
    const zoom = Math.max(0.1, Math.min(4, Math.min(w / box.w, h / box.h)));
    moveCamera({ zoom, x: box.x + box.w / 2 - w / 2 / zoom, y: box.y + box.h / 2 - h / 2 / zoom });
  }
  useEffect(() => {
    if (frameReady) {
      breakoutBack.current ??= { ...viewRef.current };
      toBreakoutFrame();
    } else if (!breakoutFrame && breakoutBack.current) {
      moveCamera(breakoutBack.current);
      breakoutBack.current = null;
    }
  }, [breakoutFrame, frameReady]); // eslint-disable-line react-hooks/exhaustive-deps
  const presenterCursor = presenter ? presence.find((p) => p.user_id === presenter.userId) : undefined;
  useEffect(() => {
    const target = presenterCursor?.view;
    if (!target || amPresenter || !following || frameReady) return;
    const rect = svg.current?.getBoundingClientRect();
    const w = rect?.width || 800,
      h = rect?.height || 600;
    const zoom = Math.max(0.1, Math.min(4, Math.min(w / target.w, h / target.h)));
    stopCamera.current();
    setView({
      zoom,
      x: target.x + target.w / 2 - w / 2 / zoom,
      y: target.y + target.h / 2 - h / 2 / zoom,
    });
  }, [presenterCursor?.view?.x, presenterCursor?.view?.y, presenterCursor?.view?.w, presenterCursor?.view?.h, following, amPresenter, frameReady]); // eslint-disable-line react-hooks/exhaustive-deps
  // Database records on the board stay current.
  const rowRefs = items
    .filter((i) => i.type === "card" && i.rowId && i.pageId)
    .map((i) => `${i.pageId}:${i.rowId}`)
    .sort()
    .join(",");
  useEffect(() => {
    if (!rowRefs || guest) return;
    let alive = true;
    const load = async () => {
      try {
        const result = await api<{ cards: Record<string, RowCard> }>(`/api/whiteboards/${pageId}/cards?rows=${rowRefs}`);
        if (alive) setRowCards(new Map(Object.entries(result.cards)));
      } catch {}
    };
    void load();
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), 10_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [rowRefs, pageId, guest]);
  const facilitation = useFacilitation({
    pageId, doc, itemsMap, editable: editable && !guest, off: !!guest, userId, items, byId, selection, zoom: view.zoom, rowCards,
    visibleRect, moveTo: (target) => moveCamera(target), change, setProps, meta, setMetaValue, onError,
    viewport: () => {
      const rect = svg.current?.getBoundingClientRect();
      return { width: rect?.width || 800, height: rect?.height || 600 };
    },
    timerRunning: !!meta.timer?.endsAt && meta.timer.endsAt > now,
    // Planning poker also steps aside while a setup panel is open: both sit
    // at the right edge (one popover at a time); it comes back afterwards.
    pokerHidden: pokerHidden || toolPanel !== null,
    panel: toolPanel,
    setPanel: setToolPanel,
  });
  // A message on a comment pin; formatted ones carry their content (#455,
  // components/whiteboard/board-comment.tsx). Returns its id.
  function addMessage(id: string, text: string, content: CommentNode | null = null) {
    const map = itemsMap.get(id);
    if (!map || (!text.trim() && !content)) return null;
    const messageId = crypto.randomUUID();
    change(() => {
      sharedArray(map, "messages").push([
        {
          id: messageId,
          author: userId,
          name: userName || "Unbekannt",
          text: text.trim().slice(0, 5000),
          at: Date.now(),
          ...(content ? { content } : {}),
        },
      ]);
    });
    return messageId;
  }
  // Own messages edited and deleted (#455, lib/whiteboard-comments.ts).
  function changeMessage(id: string, messageId: string, next: (messages: WhiteboardMessage[]) => WhiteboardMessage[] | null) {
    const map = itemsMap.get(id);
    if (!map) return false;
    const list = sharedArray(map, "messages");
    const before = list.toArray() as WhiteboardMessage[];
    const message = before.find((m) => m?.id === messageId);
    if (!message || guest || !mayChangeBoardMessage(message, userId)) return false;
    const after = next(before);
    change(() => {
      if (!after) {
        itemsMap.delete(id);
        return;
      }
      // Only the entries that changed are replaced (the others may be
      // changed by someone else at the same time).
      for (let i = before.length - 1; i >= 0; i--) {
        const now = after.find((m) => m.id === before[i]?.id);
        if (!now) list.delete(i, 1);
        else if (now !== before[i]) {
          list.delete(i, 1);
          list.insert(i, [now]);
        }
      }
    });
    if (!after && commentOpen === id) setCommentOpen(null);
    return true;
  }
  const editMessage = (id: string, messageId: string, text: string, content: CommentNode | null) =>
    (!!text.trim() || !!content) &&
    changeMessage(id, messageId, (list) => list.map((m) => (m.id === messageId ? editedBoardMessage(m, text, content) : m)));
  const deleteMessage = (id: string, messageId: string) => changeMessage(id, messageId, (list) => withoutBoardMessage(list, messageId));
  // Until the board's changes are on the server.
  async function flushBoard() {
    for (let i = 0; i < 30 && (dirty.current || inflight.current); i++) await (inflight.current ? new Promise((r) => setTimeout(r, 100)) : sync());
  }
  function closeComment() {
    const item = commentOpen ? itemsMap.get(commentOpen) : undefined;
    // A pin without any message is not kept.
    if (commentOpen && item && !(item.toJSON().messages || []).length)
      change(() => itemsMap.delete(commentOpen));
    // The keys go on from the pin.
    if ((document.activeElement as HTMLElement | null)?.closest(".wb-comment-popover")) container.current?.focus({ preventScroll: true });
    setCommentOpen(null);
  }
  // The whole thread, with what others wrote: it can be brought back. A
  // guest's page shows no toast, so there it asks.
  async function removeComment(id: string) {
    const was = itemsMap.get(id)?.toJSON();
    const written = !!was?.messages?.length;
    if (guest && written && !(await confirmDanger(t("Kommentar mit allen Antworten löschen?", "Delete the comment with all its replies?"), t("Löschen", "Delete")))) return;
    undo.stopCapturing();
    change(() => itemsMap.delete(id));
    closeComment();
    if (was && written && !guest) mind.removedToast(1, [{ ...was, id } as WhiteboardItem], t("Kommentar gelöscht", "Comment deleted"));
  }
  // Over every element: votes inside collapsed frames count too (#892).
  const myVotes = allItems.filter((i) => i.votes?.[userId]).length;
  function toggleVote(id: string) {
    const voting = meta.voting;
    const map = itemsMap.get(id);
    if (!voting?.active || !map || !userId) return;
    const has = !!(map.toJSON().votes || {})[userId];
    if (!has && myVotes >= voting.max)
      return onError(t(`Du hast alle ${voting.max} Stimmen vergeben.`, `You have used all ${voting.max} votes.`));
    change(() => {
      const votes = sharedMap(map, "votes");
      if (has) votes.delete(userId);
      else votes.set(userId, true);
    });
  }
  function resetVotes() {
    change(() => itemsMap.forEach((map) => map.delete("votes")));
  }
  // The timer counts down from the moment someone starts it.
  const timer = meta.timer;
  const remaining = timer
    ? timer.endsAt
      ? Math.max(0, timer.endsAt - now)
      : timer.remaining
    : 0;
  useEffect(() => {
    if (!timer) return;
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, [timer]);
  const rang = useRef(false);
  useEffect(() => {
    if (!timer?.endsAt || remaining > 0) {
      rang.current = false;
      return;
    }
    if (rang.current) return;
    rang.current = true;
    // The clock itself is no live region: it would talk every second.
    announce(t("Zeit abgelaufen", "Time is up"));
    try {
      const audio = new AudioContext();
      const tone = audio.createOscillator(),
        gain = audio.createGain();
      tone.frequency.value = 880;
      gain.gain.setValueAtTime(0.15, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.8);
      tone.connect(gain).connect(audio.destination);
      tone.start();
      tone.stop(audio.currentTime + 0.8);
    } catch {}
  }, [remaining, timer, t]);
  const startTimer = (ms: number) =>
    setMetaValue("timer", {
      endsAt: Date.now() + ms,
      remaining: ms,
      duration: ms,
    });
  const clock = (ms: number) => {
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  function setCell(id: string, r: number, c: number, text: string) {
    // The document, not the rendered state: that may lag a frame behind,
    // and the other cells must not be written back with older text.
    const item = itemsMap.get(id)?.toJSON() as WhiteboardItem | undefined;
    if (!item) return;
    const cells = (item.cells?.length ? item.cells : [[""]]).map((row) => [
      ...row,
    ]);
    while (cells[r].length <= c) cells[r].push("");
    cells[r][c] = text.slice(0, 2000);
    change(() => setProps(id, { cells }));
  }
  function resizeTable(rendered: WhiteboardItem, rows: number, cols: number) {
    const stored = itemsMap.get(rendered.id)?.toJSON() as WhiteboardItem | undefined;
    const item = stored ? { ...stored, id: rendered.id } : rendered;
    const cells = item.cells?.length ? item.cells : [[""]];
    const oldCols = Math.max(1, ...cells.map((r) => r.length));
    const nextRows = Math.max(1, Math.min(50, cells.length + rows)),
      nextCols = Math.max(1, Math.min(20, oldCols + cols));
    const next = Array.from({ length: nextRows }, (_, r) =>
      Array.from({ length: nextCols }, (_, c) => cells[r]?.[c] || ""),
    );
    change(() =>
      setProps(item.id, {
        cells: next,
        h: Math.round((item.h / cells.length) * nextRows),
        w: Math.round((item.w / oldCols) * nextCols),
        // Colours of rows and columns that are gone go with them (#455).
        rowFills: trimFills(item.rowFills, nextRows),
        colFills: trimFills(item.colFills, nextCols),
      }),
    );
  }
  const addItem = useCallback(
    // `id`: given by mind map operations (lib/whiteboard-mindmap.ts).
    (item: Omit<WhiteboardItem, "id" | "z"> & { z?: number }, id: string = crypto.randomUUID()) => {
      const zs = read().map((i) => i.z || 0);
      const z =
        item.z ??
        (item.type === "frame"
          ? Math.min(0, ...zs) - 1
          : Math.max(0, ...zs) + 1);
      const map = new Y.Map<unknown>();
      for (const [key, value] of Object.entries({ ...item, z }))
        if (value !== undefined) map.set(key, value);
      itemsMap.set(id, map);
      if (hasTextFit(item)) fitPending.current.set(id, true);
      return id;
    },
    [itemsMap, read],
  );
  // A note keeps who wrote it: for "Nach Person gruppieren" and for the
  // records made of notes. Not in private mode (lib/whiteboard-private-mode.ts).
  const noteBy = userId ? { author: userId } : {};
  const selected = items.filter((i) => selection.has(i.id));
  // The card of a device (#187, rack-card.tsx): not while presenting, with
  // a tool other than selecting, while a text is edited or a menu or dialog
  // of the board is open.
  const deviceCard = useDeviceCard(
    presenting !== null ||
      tool !== "select" ||
      !!editing ||
      !!cellEdit ||
      !!commentOpen ||
      moreOpen ||
      actionsOpen ||
      plusOpen ||
      moderationOpen ||
      emojiOpen ||
      cardOpen ||
      arrangeOpen ||
      imagesOpen ||
      templatesOpen ||
      (!!diagram && !["racks", "library", "rack-details"].includes(diagram.kind)),
  );
  const removeSelected = () => {
    // Topics of mind maps go with their branches, with an undo offer.
    const branches = mind.removal(selection);
    // What goes, as stored: the undo offer can bring exactly it back.
    const removed: WhiteboardItem[] = [];
    change(() => {
      const stored = folding.all;
      // A rack goes together with the devices in it.
      const gone = new Set([...selection, ...branches]);
      for (const i of stored) if (i.type === "device" && i.rackId && selection.has(i.rackId) && !i.locked) gone.add(i.id);
      // A collapsed frame goes with what it hides (#455) – one undo step
      // brings all of it back; an open frame leaves its content.
      for (const i of folding.hiddenWith([...selection].filter((id) => !byId.get(id)?.locked))) if (!i.locked) gone.add(i.id);
      for (const id of gone) {
        const target = byId.get(id) ?? folding.stored(id) ?? mind.stored(id);
        if (!target || target.locked) continue;
        const was = itemsMap.get(id)?.toJSON();
        if (was) removed.push({ ...was, id } as WhiteboardItem);
        itemsMap.delete(id);
        // Connectors attached to removed items keep their last position.
        for (const c of stored)
          if (c.type === "connector" && !gone.has(c.id)) {
            const map = itemsMap.get(c.id);
            if (!map) continue;
            for (const end of ["from", "to"] as const) {
              const e = c[end];
              if (e?.id === id) {
                const real = folding.stored(id) ?? target;
                map.set(end, {
                  x: real.x + real.w / 2,
                  y: real.y + real.h / 2,
                });
              }
            }
          }
      }
    });
    mind.removedToast(branches.size, removed);
  };
  const duplicate = (original = selected, offset = 24) => {
    // Copies of groups are groups of their own.
    // Collapsed frames are copied with what they hide (#455); topics of
    // mind maps with their branches.
    const list = extras.remapForCopy(folding.forCopy(mind.forCopy(original)));
    const ids = new Map(list.map((i) => [i.id, crypto.randomUUID()]));
    // Mind maps: copied topics keep their copied parent, the others start maps of their own.
    const mindCopies = new Map(mindRemapCopies(list.map((i) => ({ ...i, id: ids.get(i.id)! })), ids).map((c) => [c.id, c]));
    const created: string[] = [];
    const copies: WhiteboardItem[] = [];
    change(() => {
      const top = Math.max(0, ...read().map((i) => i.z || 0));
      list.forEach((item, n) => {
        const map = new Y.Map<unknown>();
        const copy: Partial<WhiteboardItem> = {
          ...(mindCopies.get(ids.get(item.id)!) ?? item),
          x: item.x + offset,
          y: item.y + offset,
          z: item.type === "frame" ? item.z : top + 1 + n,
          locked: false,
        };
        if (item.type === "connector")
          for (const end of ["from", "to"] as const) {
            const e = item[end];
            if (e)
              copy[end] =
                e.id && ids.has(e.id)
                  ? { ...e, id: ids.get(e.id) }
                  : { x: e.x + offset, y: e.y + offset };
          }
        // Click links to frames copied along point to the copies.
        Object.assign(copy, remapLink(copy, ids));
        if (Array.isArray(copy.collapsed)) copy.collapsed = copy.collapsed.flatMap((id) => (ids.has(id) ? [ids.get(id)!] : []));
        // Devices: into the copied rack, else the next free place (#90).
        if (item.type === "device") {
          Object.assign(copy, remapRack({ ...copy, id: ids.get(item.id) }, ids, items, copies));
          copies.push({ ...(copy as WhiteboardItem), id: ids.get(item.id)! });
        }
        delete copy.id;
        for (const [key, value] of Object.entries(copy))
          if (value !== undefined) map.set(key, value);
        const nid = ids.get(item.id)!;
        itemsMap.set(nid, map);
        created.push(nid);
      });
    });
    setSelection(new Set(created));
  };
  const order = (front: boolean) =>
    change(() => {
      const zs = read().map((i) => i.z || 0);
      let next = front ? Math.max(0, ...zs) : Math.min(0, ...zs);
      for (const item of selected)
        setProps(item.id, { z: front ? ++next : --next });
    });
  // Several elements: line up, spread evenly, stack or cluster.
  function place(positions: { id: string; x: number; y: number }[]) {
    change(() => {
      for (const p of positions) {
        const item = byId.get(p.id);
        if (item && !item.locked) setProps(p.id, { x: Math.round(p.x), y: Math.round(p.y) });
      }
    });
  }
  const movable = () => selected.filter((i) => !["connector", "pen", "comment"].includes(i.type) && !i.locked);
  function arrange(action: AlignMode | "hspread" | "vspread" | "row" | "column" | ClusterMode) {
    const list = movable();
    if (list.length < 2) return;
    if (["left", "center", "right", "top", "middle", "bottom"].includes(action))
      place(alignItems(list, action as AlignMode));
    else if (action === "hspread") place(distributeItems(list, "x"));
    else if (action === "vspread") place(distributeItems(list, "y"));
    else if (action === "row") place(stackItems(list, "x"));
    else if (action === "column") place(stackItems(list, "y"));
    else {
      // Not only who is here now: whoever has left the board is a member still.
      const names = new Map([...members.map((m) => [m.id, m.name] as const), ...presence.map((p) => [p.user_id, p.name] as const)]);
      if (userId) names.set(userId, userName || t("Ich", "Me"));
      const { positions, labels } = clusterItems(list, action as ClusterMode, (id) => names.get(id) || t("Unbekannt", "Unknown"));
      change(() => {
        place(positions);
        for (const label of labels)
          addItem({ type: "text", x: label.x, y: label.y, w: 220, h: 32, text: label.text, fontSize: 18, bold: true, align: "left" });
      });
    }
    setArrangeOpen(false);
  }
  // Mind maps: Tab adds a branch to the selected node, ⌥Enter a sibling;
  // the tree then lays itself out to the right.
  const treeEdges = () =>
    read()
      .filter((i) => i.type === "connector" && i.from?.id && i.to?.id)
      .map((i) => ({ from: i.from!.id!, to: i.to!.id! }));
  function layoutMindmap(anyId: string) {
    const edges = treeEdges();
    const root = mindmapRoot(anyId, edges);
    const boxes = new Map(read().filter((i) => i.type !== "connector").map((i) => [i.id, { x: i.x, y: i.y, w: i.w, h: i.h }]));
    const layout = mindmapLayout(root, boxes, edges);
    change(() => {
      for (const [id, p] of layout) if (!byId.get(id)?.locked) setProps(id, { x: p.x, y: p.y });
    });
  }
  function addBranch(parentId: string, sibling = false) {
    const edges = treeEdges();
    const source = sibling ? edges.find((e) => e.to === parentId)?.from : parentId;
    const parent = source ? itemsMap.get(source)?.toJSON() as WhiteboardItem | undefined : undefined;
    if (!source || !parent) return;
    let child = "";
    change(() => {
      child =
        parent.type === "sticky"
          ? addItem({ type: "sticky", x: parent.x + parent.w + 80, y: parent.y, w: 160, h: 120, fill: parent.fill || stickyColor, text: "", ...noteBy })
          : addItem({
              type: "shape",
              shape: "rounded",
              x: parent.x + parent.w + 80,
              y: parent.y,
              w: 160,
              h: 56,
              fill: parent.type === "shape" ? parent.fill || "#ffffff" : "#ffffff",
              stroke: parent.type === "shape" ? parent.stroke || "#1f2937" : "#1f2937",
              strokeWidth: 2,
              text: "",
              textFit: NEW_TEXT_FIT,
            });
      addItem({
        type: "connector",
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        from: { id: source, x: parent.x + parent.w, y: parent.y + parent.h / 2 },
        to: { id: child, x: parent.x + parent.w + 80, y: parent.y + 28 },
        stroke: "#868e96",
        strokeWidth: 2,
        endArrow: false,
        route: "curved",
      });
    });
    layoutMindmap(child);
    setSelection(new Set([child]));
    editRef.current = child;
    setEditing(child);
  }
  // A new shape connected to `sourceId` on `side` (#942): of the same kind
  // and size (or the one chosen), next to it past what lies there – or
  // with its facing side on `drop` – connected side to side with fixed
  // ends, selected and open for typing. One step to undo.
  function createConnected(sourceId: string, side: AnchorSide, choice?: ConnectChoice, drop?: Point) {
    const source = byId.get(sourceId);
    if (!editable || !connectsFrom(source)) return;
    const draft = connectedDraft(source!, choice ?? choiceOf(source!), t);
    if (!draft) return;
    const grid = snapGrid ? 24 : 0;
    const from = anchorPoint(source!, sideMidpoint(side));
    const box = drop ? placeAtDrop(drop, from, draft, grid) : placeConnected(source!, side, draft, connectObstacles(items, source!), grid);
    let id = "";
    undo.stopCapturing();
    change(() => {
      // New shapes grow with their text (#1017).
      id = addItem({ ...draft, ...box, ...(draft.type === "sticky" ? noteBy : {}), ...(hasTextFit(draft) && !draft.textFit ? { textFit: NEW_TEXT_FIT } : {}) });
      const target = { ...draft, ...box, id, z: 0 } as WhiteboardItem;
      addItem(connectingLine(source!, side, target, sideMidpoint(drop ? facingSide(target, from) : oppositeSide(side))));
    });
    undo.stopCapturing();
    const made = choiceOf(draft);
    recentChoices.current = [made, ...recentChoices.current.filter((c) => c !== made)].slice(0, 6);
    setSelection(new Set([id]));
    editRef.current = id;
    setEditing(id);
  }
  // A connector from a handle of `sourceId` to an element already on the
  // board, both ends fixed (#942).
  function connectExisting(sourceId: string, side: AnchorSide, targetId: string, anchor?: ConnectorAnchor) {
    const source = byId.get(sourceId),
      target = byId.get(targetId);
    if (!editable || !source || !target || source.id === target.id) return;
    const from = anchorPoint(source, sideMidpoint(side));
    let id = "";
    undo.stopCapturing();
    change(() => {
      id = addItem(connectingLine(source, side, target, anchor ?? sideMidpoint(facingSide(target, from))));
    });
    undo.stopCapturing();
    setSelection(new Set([id]));
  }
  // What a line from an arrow handle connects to at `p`: not frames, pools,
  // lanes or groups – let go on their free space it offers shapes there.
  function linkTarget(p: Point, source: string) {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.id === source || ["connector", "pen", "comment", "frame"].includes(it.type) || isContainerShape(it.lib)) continue;
      if (p.x >= it.x && p.x <= it.x + it.w && p.y >= it.y && p.y <= it.y + it.h) return it;
    }
    return undefined;
  }
  function onLinkDown(e: ReactPointerEvent, item: WhiteboardItem, side: AnchorSide) {
    if (e.button !== 0) return;
    e.stopPropagation();
    svg.current?.setPointerCapture(e.pointerId);
    container.current?.focus({ preventScroll: true });
    setConnectPicker(null);
    gesture.current = { kind: "link", source: item.id, side, client: { x: e.clientX, y: e.clientY }, moved: false };
  }
  // The start of a connector drawn from `p` with the connector tool: on the
  // element there, on a device's port under the pointer (#90), fixed near a
  // side, floating in the middle (#942); else loose.
  function connectorStart(p: Point): ConnectorEnd {
    const hit = hitItem(p);
    if (!hit) return { x: p.x, y: p.y };
    const port = hit.type === "device" ? portAt(hit, p, byId, 4 / view.zoom) : null;
    const anchor = !port ? dropAnchor(hit, p, 8 / view.zoom) : null;
    return { id: hit.id, x: p.x, y: p.y, ...(port ? { port } : {}), ...(anchor ? { anchor } : {}) };
  }
  // The pointer resting over the board with the connector tool (mouse or a
  // hovering pen, no button): where a connector would start (#942).
  function hintConnectorStart(e: ReactPointerEvent, p: Point) {
    const end = editable && tool === "connector" && e.pointerType !== "touch" && !e.buttons ? connectorStart(p) : null;
    const next = end?.id ? end : null;
    setStartHint((current) => {
      if (!current || !next) return current === next ? current : next;
      const a = endAnchor(current),
        b = endAnchor(next);
      const same = current.id === next.id && current.port === next.port && a?.side === b?.side && a?.x === b?.x && a?.y === b?.y;
      return same ? current : next;
    });
  }
  function hitItem(p: Point, exclude?: string) {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.id === exclude || it.type === "connector" || it.type === "pen")
        continue;
      if (
        p.x >= it.x &&
        p.x <= it.x + it.w &&
        p.y >= it.y &&
        p.y <= it.y + it.h
      )
        return it;
    }
    return undefined;
  }

  // ---- pointer handling ----
  function beginPan(e: ReactPointerEvent, tap = false) {
    stopFollowing.current();
    setPanning(true);
    gesture.current = {
      kind: "pan",
      client: { x: e.clientX, y: e.clientY },
      view: viewRef.current,
      ...(tap ? { tap: e.timeStamp } : {}),
    };
  }
  // Runs before every pointer-down on the board (items, handles, background).
  function onDownCapture(e: ReactPointerEvent<SVGSVGElement>) {
    notePenActivity(e);
    // The caret before a frame's title folds it (#455).
    if (folding.onPointerDownCapture(e)) return;
    // Links, embed and PDF buttons inside elements (board-extras.tsx).
    if (extras.onPointerDownCapture(e)) return;
    // A finger on the document of a selected page card scrolls it (#549;
    // the card's CSS lets the browser pan it then).
    if (e.pointerType === "touch") {
      const id = (e.target as Element | null)?.closest?.("[data-wb-scroll]")?.closest("[data-item]")?.getAttribute("data-item");
      if (id && selection.has(id) && selection.size === 1) {
        e.stopPropagation();
        return;
      }
    }
    // Handwriting into the open text field (Scribble) past its edges.
    if (writingInField(e)) {
      e.stopPropagation();
      return;
    }
    stopCamera.current();
    // On phones and touch screens the tool's options would cover the board
    // while drawing: the first touch on the board puts them away (the tool
    // button brings them back). Mouse and trackpad keep them open.
    if (menuFor && (layout.dock || e.pointerType === "touch" || matchMedia("(pointer: coarse)").matches)) setMenuFor(null);
    const running = owner.current;
    if (gesture.current && running && running.id !== e.pointerId && running.type === "pen" && e.pointerType === "touch") {
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if (!gesture.current) owner.current = { id: e.pointerId, type: e.pointerType };
  }
  // Moves and lifts of another pointer while a pen gesture runs.
  const foreign = (e: ReactPointerEvent) => {
    const running = owner.current;
    return !!gesture.current && !!running && running.type === "pen" && running.id !== e.pointerId;
  };
  function onBackgroundDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (notePen(e)) setPenOnlyState(true);
    setHover(null);
    deviceCard.dismiss();
    if (e.pointerType === "touch") {
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.current.size === 2) {
        const [a, b] = [...pointers.current.values()];
        gesture.current = null;
        mind.endDrag(false);
        setConnectTarget(null);
        setLinkDraft(null);
        pinch.current = {
          distance: Math.hypot(a.x - b.x, a.y - b.y),
          center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
          view: viewRef.current,
        };
        return;
      }
    }
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    container.current?.focus({ preventScroll: true });
    if (editing) setEditing(null);
    extras.resetGroup();
    const p = toWorld(e.clientX, e.clientY);
    if (e.button === 1 || tool === "hand" || space) return beginPan(e);
    // A hand on the screen while drawing with a pen moves the board; so does
    // the palm next to the pen (lib/stylus.ts), whatever the tool.
    if (!drawsWith(e, penOnly) && (tool === "pen" || tool === "eraser")) return beginPan(e);
    if (palmLikely(e) && editable && tool !== "select") return beginPan(e);
    // The eraser tool, or the eraser end of a pen in any tool.
    if (editable && (tool === "eraser" || isEraser(e))) {
      gesture.current = { kind: "erase" };
      eraseAt([p]);
      return;
    }
    if (!editable || tool === "select") {
      // A finger (and a reader's mouse) moves the board; a tap that does not
      // move clears the selection on lifting (onUp), like the marquee's
      // click with the mouse.
      if (!editable || e.pointerType === "touch") return beginPan(e, true);
      gesture.current = {
        kind: "marquee",
        start: p,
        current: p,
        add: e.shiftKey,
      };
      if (!e.shiftKey) setSelection(new Set());
      return;
    }
    if (tool === "laser") return;
    create(tool, p, e);
  }
  // The hovering pen's preview, at most once per frame.
  const hoverFrame = useRef<{ frame: number; point: Point | null }>({ frame: 0, point: null });
  function showHover(point: Point | null) {
    hoverFrame.current.point = point;
    if (hoverFrame.current.frame) return;
    hoverFrame.current.frame = requestAnimationFrame(() => {
      hoverFrame.current.frame = 0;
      setHover(hoverFrame.current.point);
    });
  }
  // Removes the pen strokes under the given points (whole strokes).
  function eraseAt(points: Point[]) {
    const tolerance = 8 / viewRef.current.zoom;
    const hit = items.filter(
      (i) => i.type === "pen" && !i.locked && points.some((p) => strokeHit(i, p, tolerance)) && itemsMap.has(i.id),
    );
    if (!hit.length) return;
    change(() => {
      for (const i of hit) itemsMap.delete(i.id);
    });
  }
  function create(kind: Tool, p: Point, e?: ReactPointerEvent) {
    let id = "";
    change(() => {
      if (kind === "sticky")
        id = addItem({
          type: "sticky",
          x: p.x - 100,
          y: p.y - 100,
          w: 200,
          h: 200,
          fill: stickyColor,
          ownColors: ownColorsFor(stickyColor, stickyColors),
          text: "",
          ...noteBy,
        });
      else if (kind === "text")
        id = addItem({
          type: "text",
          x: p.x,
          y: p.y - 16,
          w: 240,
          h: 40,
          text: "",
          fontSize: 20,
          align: "left",
          textFit: NEW_TEXT_FIT,
        });
      else if (kind === "shape")
        id = addItem({
          type: "shape",
          shape: shapeKind,
          x: p.x,
          y: p.y,
          w: 1,
          h: 1,
          fill: "#ffffff",
          stroke: "#1f2937",
          strokeWidth: 2,
          text: "",
          textFit: NEW_TEXT_FIT,
        });
      else if (kind === "frame")
        id = addItem({
          type: "frame",
          x: p.x,
          y: p.y,
          w: 1,
          h: 1,
          text: t("Rahmen", "Frame"),
          fill: "#ffffff",
        });
      else if (kind === "connector") {
        const end = connectorStart(p);
        setStartHint(null);
        id = addItem({
          type: "connector",
          x: 0,
          y: 0,
          w: 0,
          h: 0,
          from: end,
          to: { x: p.x, y: p.y },
          stroke: "#1f2937",
          strokeWidth: 2,
          endArrow: true,
          route: "straight",
        });
      } else if (kind === "table")
        id = addItem({
          type: "table",
          x: p.x - 180,
          y: p.y - 60,
          w: 360,
          h: 120,
          cells: emptyTable(3, 3),
          header: true,
          fontSize: 14,
        });
      else if (kind === "comment") {
        id = addItem({
          type: "comment",
          x: p.x - 2,
          y: p.y - 32,
          w: 32,
          h: 32,
        });
        itemsMap.get(id)?.set("messages", new Y.Array());
      } else if (kind === "pen")
        id = addItem({
          type: "pen",
          x: p.x,
          y: p.y,
          w: 1,
          h: 1,
          points: [0, 0],
          ...strokeProps(penSettings),
          ownColors: ownColorsFor(penColor, penSettings.mode === "highlighter" ? HIGHLIGHTER_COLORS : strokeColors),
        });
      else if (kind === "stamp") {
        // A stamp on an element: one per person, the same one again takes it back.
        const hit = hitItem(p);
        const map = hit ? itemsMap.get(hit.id) : undefined;
        if (map && userId) {
          let stamps = map.get("stamps");
          if (!(stamps instanceof Y.Map)) {
            // Stamps written as a plain object (e.g. demo content) carry over.
            const previous = stamps && typeof stamps === "object" ? Object.entries(stamps as Record<string, string>) : [];
            stamps = new Y.Map<string>(previous);
            map.set("stamps", stamps);
          }
          const own = (stamps as Y.Map<string>).get(userId);
          if (own === stamp) (stamps as Y.Map<string>).delete(userId);
          else (stamps as Y.Map<string>).set(userId, stamp);
        }
      }
    });
    if (kind === "stamp") {
      gesture.current = null;
      return;
    }
    if (!id) return;
    if (kind === "table" || kind === "comment") {
      setTool("select");
      setSelection(new Set([id]));
      gesture.current = null;
      if (kind === "comment") setCommentOpen(id);
      return;
    }
    if (kind === "sticky" || kind === "text") {
      setTool("select");
      setSelection(new Set([id]));
      editRef.current = id;
      setEditing(id);
      gesture.current = null;
      return;
    }
    if (kind === "connector") {
      gesture.current = { kind: "connector", id, created: true };
      // Pressed on an element: where the start attaches shows at once,
      // before the pointer moves (#942).
      const start = (itemsMap.get(id)?.toJSON() as WhiteboardItem | undefined)?.from;
      setConnectTarget(start?.id ? { connector: id, end: "from", target: start.id } : null);
    } else if (kind === "pen") {
      // A stylus stroke keeps its pressures (lib/stylus.ts pushPressure).
      const track = { pressures: [] as number[], measured: false };
      if (e?.pointerType === "pen") pushPressure(track, e.pressure);
      gesture.current = {
        kind: "pen",
        id,
        points: [p],
        pressures: e?.pointerType === "pen" ? track.pressures : null,
        measured: track.measured,
      };
    } else gesture.current = { kind: "create", id, start: p };
  }
  function onItemDown(e: ReactPointerEvent, item: WhiteboardItem) {
    // A press ends the device's card; a long press with a finger opens it.
    deviceCard.dismiss(item.id);
    if (item.type === "device" && tool === "select" && presenting === null) deviceCard.press(e, item.id);
    // A click on a port of a device shows that port in the details (#90).
    if (item.type === "device" && tool === "select") {
      const port = (e.target as Element).closest?.("[data-port]")?.getAttribute("data-port");
      setRackFocus(port ? { device: item.id, port } : null);
    }
    if (e.button === 1 || tool === "hand" || space || !editable) return;
    if (tool !== "select") return; // creation tools work on top of items
    e.stopPropagation();
    if (e.pointerType === "touch")
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    svg.current?.setPointerCapture(e.pointerId);
    container.current?.focus({ preventScroll: true });
    const next = new Set(selection);
    // Grouped elements are selected as their group (board-extras.tsx).
    const unit = extras.unitFor(item);
    if (e.shiftKey)
      next.has(item.id) ? unit.forEach((id) => next.delete(id)) : unit.forEach((id) => next.add(id));
    else if (!next.has(item.id)) {
      next.clear();
      unit.forEach((id) => next.add(id));
    }
    setSelection(next);
    if (editing && editing !== item.id) setEditing(null);
    mind.holdTopic(e, item, () => {
      gesture.current = null;
    });
    if (next.size === 1 && next.has(item.id) && mind.pressTopic(e, item)) {
      gesture.current = { kind: "topic" };
      return;
    }
    const start = toWorld(e.clientX, e.clientY);
    const origins = new Map<
      string,
      { x: number; y: number; from?: Point; to?: Point }
    >();
    // Topics of mind maps are placed by the map; the central one moves it.
    const moving = items.filter((i) => next.has(i.id) && !i.locked && !mind.pinned(i));
    // Frames carry what lies inside them.
    for (const frame of moving.filter((i) => i.type === "frame"))
      for (const inner of items)
        if (
          inner.id !== frame.id &&
          !inner.locked &&
          inner.type !== "connector" &&
          inner.x >= frame.x &&
          inner.y >= frame.y &&
          inner.x + inner.w <= frame.x + frame.w &&
          inner.y + inner.h <= frame.y + frame.h
        )
          moving.push(inner);
    // Collapsed frames carry what they hide (#455).
    moving.push(...folding.hiddenWith(moving.map((i) => i.id)).filter((i) => !i.locked));
    for (const i of moving)
      origins.set(i.id, {
        x: i.x,
        y: i.y,
        ...(i.lib === "bpmn:lane" ? { w: i.w } : {}),
        ...(i.type === "connector"
          ? {
              from:
                i.from && !i.from.id ? { x: i.from.x, y: i.from.y } : undefined,
              to: i.to && !i.to.id ? { x: i.to.x, y: i.to.y } : undefined,
            }
          : {}),
      });
    gesture.current = {
      kind: "move",
      start,
      origins,
      moved: false,
      clicked: item.id,
    };
  }
  function onHandleDown(
    e: ReactPointerEvent,
    item: WhiteboardItem,
    handle: string,
  ) {
    e.stopPropagation();
    svg.current?.setPointerCapture(e.pointerId);
    if (handle === "rotate")
      gesture.current = {
        kind: "rotate",
        id: item.id,
        center: { x: item.x + item.w / 2, y: item.y + item.h / 2 },
      };
    else if (handle === "from" || handle === "to")
      gesture.current = {
        kind: "connector",
        id: item.id,
        ...(handle === "from" ? { end: "from" } : {}),
      } as Gesture;
    else
      gesture.current = {
        kind: "resize",
        id: item.id,
        handle,
        start: toWorld(e.clientX, e.clientY),
        origin: { x: item.x, y: item.y, w: item.w, h: item.h },
      };
  }
  function onMove(e: ReactPointerEvent<SVGSVGElement>) {
    notePenActivity(e);
    if (foreign(e)) return;
    const p = toWorld(e.clientX, e.clientY);
    lastPointer.current = p;
    deviceCard.pressMove(e);
    mind.moveHold(e);
    // A mouse resting on a device (no button, no gesture): its card.
    if (e.pointerType !== "touch") {
      const over = !gesture.current && !e.buttons ? (e.target as Element).closest?.("[data-item]")?.getAttribute("data-item") : null;
      // Since when the pointer rests on a page card's document (#549).
      const onDoc = over && (e.target as Element).closest?.("[data-wb-scroll]") ? over : null;
      if ((cardHover.current?.id ?? null) !== onDoc) cardHover.current = onDoc ? { id: onDoc, since: Date.now() } : null;
      deviceCard.hover(over && byId.get(over)?.type === "device" ? over : null);
    }
    if (extras.onMove(e)) return;
    if (editable && (tool === "pen" || tool === "eraser") && isHovering(e)) showHover(p);
    else if (hover) showHover(null);
    const laser = tool === "laser";
    queueCursor({
      x: Math.round(p.x),
      y: Math.round(p.y),
      ...(laser ? { laser: true } : {}),
      ...(amPresenter ? { view: visibleRect() } : {}),
    });
    if (laser) addTrail("me", p);
    if (e.pointerType === "touch" && pointers.current.has(e.pointerId)) {
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch.current && pointers.current.size >= 2) {
        const [a, b] = [...pointers.current.values()];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const start = pinch.current;
        const rect = svg.current!.getBoundingClientRect();
        const zoom = Math.max(
          0.1,
          Math.min(4, start.view.zoom * (distance / start.distance)),
        );
        const wx =
            (start.center.x - rect.left) / start.view.zoom + start.view.x,
          wy = (start.center.y - rect.top) / start.view.zoom + start.view.y;
        setView({
          zoom,
          x: wx - (center.x - rect.left) / zoom,
          y: wy - (center.y - rect.top) / zoom,
        });
        return;
      }
    }
    const g = gesture.current;
    if (!g) return hintConnectorStart(e, p);
    if (g.kind === "topic") return mind.dragTo({ x: e.clientX, y: e.clientY });
    if (g.kind === "erase") {
      eraseAt(samples(e).map((s) => toWorld(s.clientX, s.clientY)));
      return;
    }
    if (g.kind === "pan") {
      if (g.tap !== undefined && Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y) > TAP_PX) g.tap = undefined;
      setView({
        ...g.view,
        x: g.view.x - (e.clientX - g.client.x) / g.view.zoom,
        y: g.view.y - (e.clientY - g.client.y) / g.view.zoom,
      });
    } else if (g.kind === "marquee") {
      g.current = p;
      setMarquee({ a: g.start, b: p });
    } else if (g.kind === "move") {
      let dx = p.x - g.start.x,
        dy = p.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) * view.zoom < 3) return;
      g.moved = true;
      if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
      // Edges and centres snap to other elements while snapping is on, else
      // to the grid when that is switched on; Alt turns both off (#942).
      const mode = snapMode(snapping, snapGrid, e.altKey);
      const moved = [...g.origins]
        .map(([id, o]) => ({ item: byId.get(id), o }))
        .filter(({ item }) => item && item.type !== "connector" && item.type !== "pen");
      const boxes = moved.map(({ item, o }) => ({ x: o.x + dx, y: o.y + dy, w: o.w ?? item!.w, h: item!.h }));
      // A single BPMN lane near a pool's inner left border snaps to it and
      // takes the pool's inner width (#942); off the pool it gets its own back.
      let laneWidth: number | undefined;
      if (boxes.length && (mode.elements || mode.grid)) {
        let box = boundsOf(boxes);
        const view0 = visibleRect();
        const others = items.filter(
          (i) =>
            !g.origins.has(i.id) &&
            !["connector", "pen", "comment"].includes(i.type) &&
            i.x < view0.x + view0.w &&
            i.x + i.w > view0.x &&
            i.y < view0.y + view0.h &&
            i.y + i.h > view0.y,
        );
        const lane =
          mode.elements && moved.length === 1 && moved[0].item!.lib === "bpmn:lane"
            ? snapLaneIntoPool(box, items.filter((i) => i.lib === "bpmn:pool" && !g.origins.has(i.id)), 12 / view.zoom)
            : null;
        if (lane) {
          dx += lane.x - box.x;
          laneWidth = lane.w;
          box = { ...box, x: lane.x, w: lane.w };
        }
        const snapped = snapBox(box, mode.elements ? snapTargets(others) : [], 6 / view.zoom, mode.grid);
        if (!lane) dx += snapped.dx;
        dy += snapped.dy;
        setGuides(lane ? [lane.guide, ...snapped.guides.filter((guide) => guide.axis === "y")] : snapped.guides);
      } else setGuides([]);
      change(() => {
        for (const [id, o] of g.origins) {
          if (o.w !== undefined && byId.get(id)?.w !== (laneWidth ?? o.w)) setProps(id, { w: laneWidth ?? o.w });
          const item = byId.get(id) || folding.stored(id);
          if (item?.type === "connector") {
            if (o.from)
              setProps(id, { from: { x: o.from.x + dx, y: o.from.y + dy } });
            if (o.to) setProps(id, { to: { x: o.to.x + dx, y: o.to.y + dy } });
          } else if (item?.type === "device") {
            // Devices follow a rack that moves along; otherwise they snap
            // to whole units of the rack under them (or lie freely).
            if (item.rackId && g.origins.has(item.rackId)) continue;
            setProps(id, snapDevice(items, item, Math.round(o.x + dx), Math.round(o.y + dy)));
          } else
            setProps(id, { x: Math.round(o.x + dx), y: Math.round(o.y + dy) });
        }
      });
    } else if (g.kind === "resize") {
      const { origin, handle } = g;
      const item = byId.get(g.id);
      // A turned element is resized along its own edges (#1988).
      const rotation = item ? rotationOf(item) : 0;
      const { x: dx, y: dy } = alongElement({ x: p.x - g.start.x, y: p.y - g.start.y }, rotation);
      let { x, y, w, h } = origin;
      if (handle.includes("e")) w = origin.w + dx;
      if (handle.includes("s")) h = origin.h + dy;
      if (handle.includes("w")) {
        w = origin.w - dx;
        x = origin.x + dx;
      }
      if (handle.includes("n")) {
        h = origin.h - dy;
        y = origin.y + dy;
      }
      // Racks and devices change their height in whole units (#90).
      if (item?.type === "rack" || item?.type === "device") {
        const top = handle.includes("n");
        if (item.type === "rack") {
          const rack = rackOf(item)!;
          const units = Math.max(1, Math.min(RACK_MAX_U, Math.round((h - RACK_HEADER - RACK_FOOTER) / RACK_U)));
          const height = RACK_HEADER + units * RACK_U + RACK_FOOTER;
          change(() => setProps(g.id, { rack: { ...rack, u: units }, ...(top ? { y: Math.round(origin.y + origin.h - height) } : {}) }));
        } else {
          const data = deviceOf(item)!;
          const rack = item.rackId ? byId.get(item.rackId) : undefined;
          const rackUnits = rack ? rackOf(rack)!.u : RACK_MAX_U;
          if (rack) {
            // The unit at the top edge and at the bottom edge when it started.
            const topUnit = rackUnits - Math.round((origin.y - (rack.y + RACK_HEADER)) / RACK_U);
            const bottomUnit = topUnit - Math.round(origin.h / RACK_U) + 1;
            const height = Math.max(1, Math.min(top ? rackUnits - bottomUnit + 1 : topUnit, Math.round(h / RACK_U)));
            change(() => setProps(g.id, { device: { ...data, height }, u: top ? bottomUnit : topUnit - height + 1 }));
          } else {
            const height = Math.max(1, Math.min(RACK_MAX_U, Math.round(h / RACK_U)));
            change(() => setProps(g.id, { device: { ...data, height }, ...(top ? { y: Math.round(origin.y + origin.h - height * RACK_U) } : {}) }));
          }
        }
        return;
      }
      const keepRatio = (e.shiftKey || (!!item && keepsRatio(item))) && handle.length === 2;
      // The edges being dragged snap like moving does (#942): to other
      // elements' edges and centres while snapping is on, else to the grid;
      // Alt turns it off. Not for rotated elements, and not at corners that
      // keep the proportions (that would bend them).
      const mode = snapMode(snapping, snapGrid, e.altKey);
      if (!keepRatio && !item?.rotation && (mode.elements || mode.grid)) {
        const view0 = visibleRect();
        const others = mode.elements
          ? snapTargets(
              items.filter(
                (i) =>
                  i.id !== g.id &&
                  !["connector", "pen", "comment"].includes(i.type) &&
                  i.x < view0.x + view0.w &&
                  i.x + i.w > view0.x &&
                  i.y < view0.y + view0.h &&
                  i.y + i.h > view0.y,
              ),
            )
          : [];
        const snapped = snapResize({ x, y, w, h }, handle, others, 6 / view.zoom, mode.grid);
        ({ x, y, w, h } = snapped.box);
        setGuides(snapped.guides);
      } else setGuides([]);
      if (keepRatio) {
        const ratio = origin.w / origin.h || 1;
        if (w / h > ratio) w = h * ratio;
        else h = w / ratio;
        if (handle.includes("w")) x = origin.x + origin.w - w;
        if (handle.includes("n")) y = origin.y + origin.h - h;
      }
      fitKeepBottom.current = handle.includes("n");
      change(() => setProps(g.id, keepOpposite(origin, clampResize(origin, handle, { x, y, w, h }), rotation)));
      fitKeepBottom.current = false;
    } else if (g.kind === "rotate") {
      let angle =
        (Math.atan2(p.y - g.center.y, p.x - g.center.x) * 180) / Math.PI + 90;
      if (e.shiftKey) angle = Math.round(angle / 15) * 15;
      change(() =>
        setProps(g.id, { rotation: Math.round(((angle % 360) + 360) % 360) }),
      );
    } else if (g.kind === "create") {
      const x = Math.min(g.start.x, p.x),
        y = Math.min(g.start.y, p.y);
      change(() =>
        setProps(g.id, {
          x: Math.round(x),
          y: Math.round(y),
          w: Math.round(Math.abs(p.x - g.start.x)),
          h: Math.round(Math.abs(p.y - g.start.y)),
        }),
      );
    } else if (g.kind === "link") {
      if (!g.moved && Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y) < 4) return;
      g.moved = true;
      // Over another element: it is outlined and the point it would take shown.
      const target = linkTarget(p, g.source);
      setLinkDraft({
        source: g.source,
        side: g.side,
        to: p,
        ...(target ? { target: target.id, anchor: dropAnchor(target, p, 8 / view.zoom) ?? undefined } : {}),
      });
    } else if (g.kind === "connector") {
      const hit = hitItem(p, g.id);
      const end = (g as { end?: string }).end === "from" ? "from" : "to";
      const port = hit?.type === "device" ? portAt(hit, p, byId, 4 / view.zoom) : null;
      // The element the end will attach to and where (#942).
      setConnectTarget((current) =>
        !hit ? null : current?.connector === g.id && current.end === end && current.target === hit.id ? current : { connector: g.id, end, target: hit.id },
      );
      // Near a side the end is fixed there, in the middle it floats (#942).
      const anchor = hit && !port ? dropAnchor(hit, p, 8 / view.zoom) : null;
      change(() =>
        setProps(g.id, {
          [end]: hit
            ? { id: hit.id, x: p.x, y: p.y, ...(port ? { port } : {}), ...(anchor ? { anchor } : {}) }
            : { x: Math.round(p.x), y: Math.round(p.y) },
        }),
      );
    } else if (g.kind === "pen") {
      // Every point the pen measured since the last event: smooth fast strokes.
      for (const s of samples(e)) {
        g.points.push(toWorld(s.clientX, s.clientY));
        if (g.pressures) pushPressure(g as { pressures: number[]; measured?: boolean }, s.pressure);
      }
      const xs = g.points.map((q) => q.x),
        ys = g.points.map((q) => q.y);
      const x = Math.min(...xs),
        y = Math.min(...ys),
        w = Math.max(1, Math.max(...xs) - x),
        h = Math.max(1, Math.max(...ys) - y);
      change(() =>
        setProps(g.id, {
          x,
          y,
          w,
          h,
          points: g.points.flatMap((q) => [
            Math.round(((q.x - x) / w) * 1000) / 1000,
            Math.round(((q.y - y) / h) * 1000) / 1000,
          ]),
          ...(g.pressures ? { pressures: g.pressures } : {}),
        }),
      );
    }
  }
  function onUp(e: ReactPointerEvent<SVGSVGElement>) {
    notePenActivity(e);
    deviceCard.pressEnd();
    mind.endHold();
    pointers.current.delete(e.pointerId);
    if (extras.onUp()) return;
    if (foreign(e)) return;
    if (pointers.current.size < 2) pinch.current = null;
    const g = gesture.current;
    gesture.current = null;
    setPanning(false);
    setGuides([]);
    setConnectTarget(null);
    setLinkDraft(null);
    if (!g) return;
    if (g.kind === "topic") return mind.endDrag(e.type === "pointerup");
    // From an arrow handle (#942): a click adds a connected shape on that
    // side; let go on an element connects to it; on the empty board the
    // shapes to add there are offered.
    if (g.kind === "link") {
      if (e.type !== "pointerup") return;
      if (!g.moved) return createConnected(g.source, g.side);
      const p = toWorld(e.clientX, e.clientY);
      const hit = linkTarget(p, g.source);
      if (hit) return connectExisting(g.source, g.side, hit.id, dropAnchor(hit, p, 8 / view.zoom) ?? undefined);
      setConnectPicker({ source: g.source, side: g.side, at: p });
      return;
    }
    // A tap on the empty board (a second finger ends the gesture as a pinch
    // before, onBackgroundDown) lets go of the selection.
    if (g.kind === "pan" && g.tap !== undefined && e.type === "pointerup" && e.timeStamp - g.tap < TAP_MS && Math.hypot(e.clientX - g.client.x, e.clientY - g.client.y) <= TAP_PX) {
      setSelection((s) => (s.size ? new Set() : s));
      return;
    }
    if (g.kind === "pen") {
      // Drawn lines, rectangles, ellipses, triangles and diamonds become
      // clean shapes (switch off in the pen menu); highlighter strokes stay.
      const shape = recognize && !e.altKey && penSettings.mode !== "highlighter" ? recognizeStroke(g.points) : null;
      const pen = byId.get(g.id) || itemsMap.get(g.id)?.toJSON();
      if (shape && pen) {
        let id = "";
        change(() => {
          itemsMap.delete(g.id);
          id =
            shape.kind === "line"
              ? addItem({
                  type: "connector",
                  x: 0,
                  y: 0,
                  w: 0,
                  h: 0,
                  from: { x: Math.round(shape.from.x), y: Math.round(shape.from.y) },
                  to: { x: Math.round(shape.to.x), y: Math.round(shape.to.y) },
                  stroke: pen.stroke || penColor,
                  strokeWidth: pen.strokeWidth ?? 3,
                  endArrow: false,
                  route: "straight",
                })
              : addItem({
                  type: "shape",
                  shape: shape.shape,
                  x: Math.round(shape.box.x),
                  y: Math.round(shape.box.y),
                  w: Math.round(shape.box.w),
                  h: Math.round(shape.box.h),
                  fill: "transparent",
                  stroke: pen.stroke || penColor,
                  strokeWidth: pen.strokeWidth ?? 3,
                  text: "",
                  textFit: NEW_TEXT_FIT,
                });
        });
        setSelection(new Set([id]));
      }
      return;
    }
    if (g.kind === "move" && !g.moved && g.clicked) {
      if (byId.get(g.clicked)?.type === "comment") setCommentOpen(g.clicked);
    }
    if (g.kind === "marquee") {
      const a = g.start,
        b = g.current;
      const box = {
        x1: Math.min(a.x, b.x),
        y1: Math.min(a.y, b.y),
        x2: Math.max(a.x, b.x),
        y2: Math.max(a.y, b.y),
      };
      setMarquee(null);
      if (box.x2 - box.x1 < 2 && box.y2 - box.y1 < 2) return;
      const inside = items.filter((i) => {
        const bb =
          i.type === "connector"
            ? (() => {
                const { a: p1, b: p2 } = connectorGeometry(i, byId);
                return {
                  x: Math.min(p1.x, p2.x),
                  y: Math.min(p1.y, p2.y),
                  w: Math.abs(p1.x - p2.x),
                  h: Math.abs(p1.y - p2.y),
                };
              })()
            : i;
        return (
          bb.x >= box.x1 &&
          bb.y >= box.y1 &&
          bb.x + bb.w <= box.x2 &&
          bb.y + bb.h <= box.y2
        );
      });
      setSelection(
        (s) => new Set([...(g.add ? s : []), ...extras.expand(inside.map((i) => i.id))]),
      );
    } else finishDrawn(g);
  }
  // A shape, frame or line is on the board: its size after a mere click (or
  // Enter, placeByKey), the ends of a line.
  function finishDrawn(g: Gesture) {
    if (g.kind === "create") {
      // Lifted before the board has re-rendered (once per frame): `byId`
      // lacks the new item after a quick tap and has it without the size
      // of a quick drag. The shared map knows both.
      const item = itemsMap.get(g.id)?.toJSON() as WhiteboardItem | undefined;
      // A click without dragging gives a default size.
      if (item && item.w < 12 && item.h < 12)
        change(() =>
          setProps(
            g.id,
            item.type === "frame"
              ? { x: item.x - 300, y: item.y - 200, w: 600, h: 400 }
              : { x: item.x - 80, y: item.y - 50, w: 160, h: 100 },
          ),
        );
      setTool("select");
      setSelection(new Set([g.id]));
    } else if (g.kind === "connector") {
      const item = itemsMap.get(g.id)?.toJSON() as WhiteboardItem | undefined;
      if (
        item &&
        item.from &&
        item.to &&
        Math.hypot(item.from.x - item.to.x, item.from.y - item.to.y) < 4 &&
        !item.to.id
      )
        change(() =>
          setProps(g.id, { to: { x: item.from!.x + 160, y: item.from!.y } }),
        );
      // A line that starts or ends on a port becomes a cable of a type that
      // suits the ports (#90).
      const drawn = itemsMap.get(g.id)?.toJSON() as WhiteboardItem | undefined;
      if (drawn && (drawn.from?.port || drawn.to?.port) && !drawn.cable) {
        const portType = (end?: ConnectorEnd) => {
          const target = end?.id ? byId.get(end.id) : undefined;
          return target ? deviceOf(target)?.ports.find((p) => p.id === end!.port)?.type : undefined;
        };
        change(() => setProps(g.id, { cable: { type: cableTypeFor(portType(drawn.from), portType(drawn.to)) }, endArrow: false, route: undefined, stroke: undefined }));
      }
      // A new connector between flowchart or BPMN shapes is fixed (#942).
      const fixed = g.created && drawn && !drawn.cable ? defaultAnchors(drawn, byId) : null;
      if (fixed) change(() => setProps(g.id, fixed));
      setTool("select");
      setSelection(new Set([g.id]));
    }
  }
  function onDoubleClick(e: React.MouseEvent) {
    const p = toWorld(e.clientX, e.clientY);
    // Pointer capture sends the event to the canvas; find the item at the point.
    const target = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map((el) => el.closest("[data-item]"))
      .find(Boolean)
      ?.getAttribute("data-item");
    const item = target ? byId.get(target) : undefined;
    if (item) return openItem(item, p);
    if (!editable) return;
    let id = "";
    change(() => {
      id = addItem({
        type: "sticky",
        x: p.x - 100,
        y: p.y - 100,
        w: 200,
        h: 200,
        fill: stickyColor,
        ownColors: ownColorsFor(stickyColor, stickyColors),
        text: "",
        ...noteBy,
      });
    });
    setSelection(new Set([id]));
    editRef.current = id;
    setEditing(id);
  }
  // What a double click on an element does, and Enter on the selected one
  // (without a point: the first cell of a table).
  function openItem(item: WhiteboardItem, p: Point = { x: item.x, y: item.y }) {
    if (extras.onDoubleClickItem(item)) return;
    if (item.type === "card" && item.pageId && item.rowId) {
      location.hash = `page=${item.pageId}&row=${item.rowId}`;
      return;
    }
    if (item.type === "card" && item.pageId) return openBeside(item.pageId);
    if (item.type === "comment") return setCommentOpen(item.id);
    if (!editable) return;
    if (item.type === "timeline" && !item.locked) return setDiagram({ kind: "timeline", id: item.id });
    if (item.type === "rack" || item.type === "device" || isCable(item)) {
      setSelection(new Set([item.id]));
      return openRackDetails();
    }
    if (item.type === "table" && !item.locked) {
      const cells = item.cells?.length ? item.cells : [[""]];
      const cols = Math.max(1, ...cells.map((r) => r.length));
      setSelection(new Set([item.id]));
      setCellEdit({
        id: item.id,
        r: Math.min(
          cells.length - 1,
          Math.max(0, Math.floor(((p.y - item.y) / item.h) * cells.length)),
        ),
        c: Math.min(
          cols - 1,
          Math.max(0, Math.floor(((p.x - item.x) / item.w) * cols)),
        ),
      });
      return;
    }
    if (textEditable(item)) {
      setSelection(new Set([item.id]));
      editRef.current = item.id;
      setEditing(item.id);
    }
  }

  // ---- keyboard, clipboard, files ----
  // The pointer gave a control of the board its focus (lib/surface-keys.ts);
  // from the next Tab on the keyboard leads.
  const clicked = useRef(false);
  useEffect(() => {
    const tab = (e: KeyboardEvent) => {
      if (e.key === "Tab") clicked.current = false;
    };
    window.addEventListener("keydown", tab, true);
    return () => window.removeEventListener("keydown", tab, true);
  }, []);
  // The menu key also sends a menu event of its own a moment later.
  const menuKey = useRef(0);
  const say = (text: string) => announce(text, container.current);
  // Where the arrow keys moved the selection, once they rest.
  const restTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onBoard = useRef({ items, byId });
  onBoard.current = { items, byId };
  useEffect(() => () => clearTimeout(restTimer.current), []);
  function sayPlace(ids: string[]) {
    clearTimeout(restTimer.current);
    restTimer.current = setTimeout(() => {
      const { items: now, byId: map } = onBoard.current;
      const item = map.get(ids[0]);
      if (!item) return;
      if (ids.length > 1) return say(t(`${ids.length} Elemente verschoben`, `${ids.length} elements moved`));
      const at = item.type === "device" && item.rackId ? `${t("HE", "U")} ${item.u ?? 1}` : t(`Position ${Math.round(item.x)}, ${Math.round(item.y)}`, `Position ${Math.round(item.x)}, ${Math.round(item.y)}`);
      say([at, itemFrame(t, item, now, map)].filter(Boolean).join(", "));
    }, 500);
  }
  // Ctrl/⌘ + arrow key, Home, End: one element after the other. Read out as
  // the board's active element (its props below).
  function selectByKey(key: string) {
    const listed = items.filter((i) => (showComments && commentsShown) || i.type !== "comment");
    const id = nextItem(key, selected.length === 1 ? selected[0] : undefined, listed, byId);
    const item = id ? byId.get(id) : undefined;
    const box = item && contentBounds([item], byId);
    if (!item || !box) return;
    stopFollowing.current();
    deviceCard.dismiss();
    extras.enterGroup(item);
    setSelection(new Set([item.id]));
    const { zoom } = viewRef.current,
      seen = visibleRect(),
      edge = 24 / zoom;
    if (box.x >= seen.x + edge && box.y >= seen.y + edge && box.x + box.w <= seen.x + seen.w - edge && box.y + box.h <= seen.y + seen.h - edge) return;
    // Into the middle; of what is larger than the view, its beginning.
    moveCamera({
      zoom,
      x: box.x + Math.min(box.w, seen.w - 2 * edge) / 2 - seen.w / 2,
      y: box.y + Math.min(box.h, seen.h - 2 * edge) / 2 - seen.h / 2,
    });
  }
  // Enter with a tool in hand: its element in the middle of the view, a
  // stamp or comment on the selected element.
  function placeByKey(kind: Tool) {
    const on = (kind === "stamp" || kind === "comment") && selected.length === 1 && selected[0].type !== "connector" ? selected[0] : null;
    const at = on ? { x: on.x + on.w / 2, y: on.y + on.h / 2 } : center();
    create(kind, kind === "text" ? { x: at.x - 120, y: at.y } : kind === "connector" ? { x: at.x - 80, y: at.y } : at);
    const drawn = gesture.current;
    gesture.current = null;
    setConnectTarget(null);
    if (drawn) finishDrawn(drawn);
  }
  function onKeyDown(e: React.KeyboardEvent) {
    const target = e.target as HTMLElement;
    const bar = container.current?.querySelector(".wb-style-bar");
    // From the bar of the selection (its lists too) back to the board, a
    // panel open in the bar first.
    if (e.key === "Escape" && !e.defaultPrevented && !clicked.current && !editing && bar?.contains(target) && !target.closest("input, textarea")) {
      e.preventDefault();
      const opener = target.closest(".wb-arrange")?.querySelector<HTMLElement>("button[aria-expanded='true']");
      opener?.click();
      return (opener ?? container.current)?.focus({ preventScroll: true });
    }
    if (
      // While the editor is still opening (the new element arrives with the
      // next frame), keys go on below and land in the element.
      (editing && editingItem) ||
      // The field of the system's undo gestures is the board (#1465).
      (!isUndoSink(e.target) &&
        (e.target as HTMLElement).closest(
          "input, textarea, select, [contenteditable=true]",
        ))
    )
      return;
    // A dialog or menu of the board drawn elsewhere on the page: React hands
    // its keys up to here too.
    if (!container.current?.contains(target)) return;
    const nearest = target.closest(SURFACE_CONTROLS);
    const control = container.current.contains(nearest) ? nearest : null;
    if (
      control &&
      controlTakesKey(e, {
        role: control.getAttribute("role"),
        clicked: clicked.current || presenting !== null,
        pans: clicked.current && presenting === null && !control.closest("[role='dialog'], [role='menu'], [role='listbox']"),
      })
    )
      return;
    if (presenting !== null) {
      if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key)) {
        e.preventDefault();
        showSlide(Math.min(slides.length - 1, presenting + 1));
      } else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) {
        e.preventDefault();
        showSlide(Math.max(0, presenting - 1));
      } else if (e.key === "Escape") setPresenting(null);
      return;
    }
    if (extras.onKeyDown(e)) return;
    if (e.key === "Enter" && editable && PLACED.includes(tool) && !editRef.current && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      return placeByKey(tool);
    }
    // A selected topic of a mind map: its own keys (mindmap.tsx); handled
    // keys do not reach the app's shortcuts ("?", Ctrl+/).
    if (mind.onKeyDown(e)) {
      e.stopPropagation();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    // The card of a device: I shows it for the selected device, Escape ends it.
    if (e.key === "Escape" && deviceCard.card) {
      e.preventDefault();
      deviceCard.dismiss();
      return;
    }
    if (!singleKeyOff(e) && shortcutLetter(e) === "i" && !mod && !e.altKey && selection.size === 1 && byId.get([...selection][0])?.type === "device") {
      e.preventDefault();
      const id = [...selection][0];
      if (deviceCard.card?.id === id) deviceCard.dismiss();
      else deviceCard.open(id, "key");
      return;
    }
    if (e.key === " ") {
      setSpace(true);
      e.preventDefault();
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && nextMenuIndex(e.key, 0, 1, "both") !== null) {
      e.preventDefault();
      if (control) container.current.focus({ preventScroll: true });
      return selectByKey(e.key);
    }
    // To the bar of the selection, as Tab adds a connected element there;
    // Escape leads back (above).
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      const first = bar?.querySelector<HTMLElement>("button:not(:disabled), select:not(:disabled), input:not(:disabled)");
      if (!first) return;
      e.preventDefault();
      menuKey.current = Date.now();
      clicked.current = false;
      return first.focus({ preventScroll: true });
    }
    if (mod && shortcutLetter(e) === "z") {
      e.preventDefault();
      if (!editable) return;
      if (e.shiftKey) undo.redo();
      else undo.undo();
      return;
    }
    if (mod && shortcutLetter(e) === "y") {
      e.preventDefault();
      if (editable) undo.redo();
      return;
    }
    if (mod && shortcutLetter(e) === "a") {
      e.preventDefault();
      setSelection(new Set(items.map((i) => i.id)));
      say(t(`${items.length} ausgewählt`, `${items.length} selected`));
      return;
    }
    if (mod && shortcutLetter(e) === "d" && editable) {
      e.preventDefault();
      duplicate();
      return;
    }
    // Ctrl+C and Ctrl+V go on as copy and paste events (onCopy, onPaste).
    if (mod && shortcutLetter(e) === "c") return;
    if (
      (e.key === "Delete" || e.key === "Backspace") &&
      editable &&
      selection.size
    ) {
      e.preventDefault();
      const gone = selected.filter((i) => !i.locked);
      if (gone.length) say(gone.length === 1 ? t(`Gelöscht: ${itemName(t, gone[0], byId, cardTitle)}`, `Deleted: ${itemName(t, gone[0], byId, cardTitle)}`) : t(`${gone.length} Elemente gelöscht`, `${gone.length} elements deleted`));
      removeSelected();
      setSelection(new Set());
      return;
    }
    if (e.key === "Escape") {
      if (!selection.size && tool === "select" && fullscreen)
        void toggleFullscreen();
      if (selection.size) say(t("Auswahl aufgehoben", "Selection cleared"));
      setSelection(new Set());
      setTool("select");
      // The control that had the focus may go with the selection or the tool.
      requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body) container.current?.focus({ preventScroll: true });
      });
      return;
    }
    const opening = editRef.current ? (itemsMap.get(editRef.current)?.toJSON() as WhiteboardItem | undefined) : undefined;
    const only = opening
      ? { ...opening, id: editRef.current! }
      : selection.size === 1
        ? byId.get([...selection][0])
        : undefined;
    // Typing on a selected note, text or shape starts editing it with that
    // character (also when the editor is about to open after a double click).
    if (
      editable &&
      only &&
      !only.locked &&
      !only.covered &&
      ["sticky", "text", "shape"].includes(only.type) &&
      e.key.length === 1 &&
      !mod &&
      !e.altKey &&
      e.key !== " "
    ) {
      e.preventDefault();
      const map = itemsMap.get(only.id);
      const current = typeof map?.get("text") === "string" ? (map.get("text") as string) : "";
      change(() => setProps(only.id, { text: (current + e.key).slice(0, 10000) }));
      editRef.current = only.id;
      setEditing(only.id);
      return;
    }
    if (
      editable &&
      only &&
      !only.locked &&
      ["sticky", "shape", "text", "card", "emoji", "image"].includes(only.type) &&
      ((e.key === "Tab" && !e.shiftKey) || (e.key === "Enter" && e.altKey))
    ) {
      e.preventDefault();
      addBranch(only.id, e.key === "Enter");
      return;
    }
    if (e.key === "Enter" && selection.size === 1) {
      e.preventDefault();
      const chosen = byId.get([...selection][0]);
      if (chosen) openItem(chosen);
      return;
    }
    // Devices in racks move by whole units (#90).
    if (editable && rackKey(boardApi, e, selected)) return sayPlace([...selection]);
    // ⌥ + arrow key on a selected shape or note: a connected one on that
    // side, as a click on its arrow handle (#942).
    const linkSide = e.altKey && !mod && !e.shiftKey ? arrowSide(e.key) : null;
    if (linkSide && editable && only && connectsFrom(only) && byId.has(only.id)) {
      e.preventDefault();
      createConnected(only.id, linkSide);
      return;
    }
    if (e.key.startsWith("Arrow") && selection.size && editable) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx =
          e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0,
        dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      change(() => {
        for (const i of selected)
          if (!i.locked && i.type !== "connector")
            setProps(i.id, { x: i.x + dx, y: i.y + dy });
        // What collapsed frames hide goes along (#455).
        for (const i of folding.hiddenWith(selected.filter((f) => !f.locked).map((f) => f.id)))
          if (i.type === "connector")
            setProps(i.id, {
              ...(i.from && !i.from.id ? { from: { ...i.from, x: i.from.x + dx, y: i.from.y + dy } } : {}),
              ...(i.to && !i.to.id ? { to: { ...i.to, x: i.to.x + dx, y: i.to.y + dy } } : {}),
            });
          else if (!i.locked) setProps(i.id, { x: i.x + dx, y: i.y + dy });
      });
      const moved = selected.filter((i) => !i.locked && i.type !== "connector").map((i) => i.id);
      if (moved.length) sayPlace(moved);
      return;
    }
    if (mod && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      zoomAt(1.2);
      return;
    }
    if (mod && e.key === "-") {
      e.preventDefault();
      zoomAt(1 / 1.2);
      return;
    }
    if (singleKeyOff(e)) return;
    if (e.shiftKey && e.key === "!") return fitToContent();
    if (e.shiftKey && e.code === "Digit2" && selection.size) {
      e.preventDefault();
      return fitToContent(read().filter((i) => selection.has(i.id)));
    }
    if (mod || e.altKey) return;
    const keys: Record<string, Tool> = {
      v: "select",
      h: "hand",
      n: "sticky",
      s: "sticky",
      t: "text",
      r: "shape",
      l: "connector",
      p: "pen",
      x: "eraser",
      f: "frame",
      g: "table",
      c: "comment",
      e: "stamp",
      k: "laser",
    };
    const next = keys[shortcutLetter(e)];
    if (next && (next !== "comment" || commentsShown) && (editable || next === "select" || next === "hand" || next === "laser")) {
      // Handled: the key starts no global key sequence (G, then T, #967).
      e.preventDefault();
      chooseTool(next);
      const [, name] = toolBy(next);
      say(PLACED.includes(next) ? t(`${name}: Enter fügt in der Mitte ein`, `${name}: Enter inserts in the middle`) : name);
    }
  }
  async function upload(original: File): Promise<{ url: string; placeholder?: PlaceholderInfo }> {
    // Guests do not upload (#280): images from https addresses only.
    if (guest) throw new Error(t("Hochladen ist für Gäste nicht möglich.", "Uploading is not available to guests."));
    requireConnection();
    const file = await compressImage(original);
    const body = new FormData();
    body.set("pageId", pageId);
    body.set("file", file);
    const response = await postUpload(body, { headers: idempotencyHeaders() });
    const result = await response.json();
    if (!response.ok) throw new Error(serverMessage(result.error) || t("Upload fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."));
    primePlaceholder(result.url, result.placeholder);
    return { url: result.url as string, placeholder: result.placeholder as PlaceholderInfo | undefined };
  }
  const center = () => {
    const rect = svg.current!.getBoundingClientRect();
    return toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  };
  // A page card's page beside the board (#549): in the other frame of the
  // split view on wide windows (components/split-pane.tsx) – editable,
  // with the board still in view, its card showing the edits. Elsewhere
  // (phones, narrow windows, shared boards) it opens as before.
  function openBeside(id: string) {
    if (!guest && matchMedia("(min-width: 1025px)").matches && requestOpen(`#page=${id}`, "side", svg.current)) {
      // Full screen would cover the frame beside the board.
      if (fullscreen) void toggleFullscreen();
      return;
    }
    onOpenPage(id);
  }
  // "Neue Seite" (#549): an empty document below the board ("Ohne Titel",
  // made as "/Seite" makes sub-pages: components/sub-page-create.ts), its
  // card – large enough for the document – in the middle of the view, then
  // opened beside the board. Undo takes the card away; the page stays in
  // the page tree, as with "/Seite".
  const [madePages, setMadePages] = useState<PageRef[]>([]);
  async function addNewPage() {
    const creator = subPageCreator();
    if (!creator) return;
    let created: { id: string; title: string } | null = null;
    try {
      created = await creator.create(pageId, null);
    } catch (error) {
      onError((error as Error).message);
      return;
    }
    if (!created) return;
    const made = created;
    setMadePages((list) => [...list, { id: made.id, title: made.title, kind: "document" }]);
    const box = newPageCard(center(), visibleRect());
    let id = "";
    change(() => {
      id = addItem({ type: "card", pageId: made.id, ...box, fill: "#3b3fd8" });
    });
    setSelection(new Set([id]));
    openBeside(made.id);
    // The board narrows for the frame beside it: the card back to the middle.
    const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    setTimeout(() => {
      const rect = svg.current?.getBoundingClientRect();
      if (!rect?.width) return;
      const { zoom } = viewRef.current;
      moveCamera({ zoom, x: middle.x - rect.width / zoom / 2, y: middle.y - rect.height / zoom / 2 });
    }, 350);
  }
  // What is in view: large page cards there show their document (#549).
  const cardView = useMemo<CardView>(
    () => ({ x: view.x, y: view.y, w: boardSize.w / view.zoom, h: boardSize.h / view.zoom, zoom: view.zoom }),
    [view, boardSize],
  );
  // Pages made here a moment ago, until the page list has them.
  const cardPagesShown = useMemo(
    () => (madePages.length ? [...pages, ...madePages.filter((m) => !pages.some((p) => p.id === m.id))] : pages),
    [pages, madePages],
  );
  // AI and notes → records (components/whiteboard/ai-panel.tsx).
  const boardAi = useBoardAi({
    pageId, editable: editable && !guest, selection, read, itemsMap, change, addItem, setProps, undo, visibleRect, center, setSelection, onOpenPage,
    fit: (list) => fitToContent(list),
    flush: flushBoard, svg: () => svg.current, lightCopy, board: () => boardApi,
  });
  // Attachments of deleted comment pins and messages (#455).
  useCommentFileCleanup({ items: allItems, pageId, userId, enabled: editable && !guest, flush: flushBoard });
  async function addImage(file: File, at = center()) {
    if (!file.type.startsWith("image/"))
      return onError(t("Nur Bilder können auf das Whiteboard gelegt werden.", "Only images can be placed on the whiteboard."));
    try {
      setStatus(t("Bild wird hochgeladen …", "Uploading image …"));
      const { url, placeholder } = await upload(file);
      // The server knows the size; otherwise the browser measures it.
      const size = placeholder || await new Promise<{ w: number; h: number }>((resolve) => {
        const img = new Image();
        img.onload = () =>
          resolve({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => resolve({ w: 400, h: 300 });
        img.src = url;
      });
      const scale = Math.min(1, 480 / Math.max(size.w, size.h));
      let id = "";
      change(() => {
        id = addItem({
          type: "image",
          src: url,
          x: at.x - (size.w * scale) / 2,
          y: at.y - (size.h * scale) / 2,
          w: Math.round(size.w * scale),
          h: Math.round(size.h * scale),
        });
      });
      setSelection(new Set([id]));
    } catch (e) {
      onError((e as Error).message);
    }
  }
  function onCopy(e: React.ClipboardEvent) {
    // Not from a dialog of the board (as for keys in onKeyDown).
    if (!container.current?.contains(e.target as Node)) return;
    if (presenting !== null || editing || (!isUndoSink(e.target) && (e.target as HTMLElement).closest("input, textarea, select, [contenteditable=true]"))) return;
    // Topics of mind maps with their branches, never their lines.
    clipboard = mind.forCopy(selected).map((i) => ({ ...i }));
    clipboardCopy = null;
    if (!clipboard.length) return;
    clipboardCopy = { token: crypto.randomUUID(), text: boardCopyText(clipboard) };
    e.preventDefault();
    e.clipboardData.setData("text/plain", clipboardCopy.text);
    e.clipboardData.setData(BOARD_CLIPBOARD_TYPE, clipboardCopy.token);
  }
  function onPaste(e: React.ClipboardEvent) {
    if (!container.current?.contains(e.target as Node)) return;
    // Pasting into a field of a side panel (rack name, notes …) is the
    // field's own business – as for keys in onKeyDown (#187).
    if (!editable || editing || (!isUndoSink(e.target) && (e.target as HTMLElement).closest("input, textarea, select, [contenteditable=true]"))) return;
    // The board's own copy, unless something else was copied since.
    if (
      clipboard.length &&
      pastesBoardItems(clipboardCopy, {
        token: e.clipboardData.getData(BOARD_CLIPBOARD_TYPE),
        text: e.clipboardData.getData("text/plain"),
        files: e.clipboardData.files.length,
      })
    ) {
      e.preventDefault();
      duplicate(clipboard, 40);
      return;
    }
    // A pasted PDF: its pages are chosen first (#455, board-extras.tsx).
    const pdf = [...e.clipboardData.files].find((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
    if (pdf) {
      e.preventDefault();
      void extras.addPdf(pdf);
      return;
    }
    const file = [...e.clipboardData.files].find((f) =>
      f.type.startsWith("image/"),
    );
    if (file) {
      e.preventDefault();
      void addImage(file);
      return;
    }
    const text = e.clipboardData.getData("text/plain").trim();
    // Mermaid and PlantUML become editable diagrams.
    if (text && pasteDiagram(boardApi, text, t)) {
      e.preventDefault();
      return;
    }
    // A lone web address: a player or a link card (#455).
    if (text && extras.pasteLink(text)) {
      e.preventDefault();
      return;
    }
    if (text) {
      e.preventDefault();
      const at = center();
      let id = "";
      change(() => {
        id = addItem({
          type: "text",
          x: at.x - 120,
          y: at.y - 20,
          w: 240,
          h: 40,
          text: text.slice(0, 5000),
          fontSize: 20,
          align: "left",
          textFit: NEW_TEXT_FIT,
        });
      });
      setSelection(new Set([id]));
    }
  }
  // The quick exports of the board menu draw like "Exportieren …"
  // (components/whiteboard/board-export.ts, #455).
  function exportBoard(kind: "svg" | "png") {
    const node = svg.current;
    if (!node) return;
    exportWholeBoard(node, items, kind, lightCopy).catch((e: Error) =>
      onError(
        e.message === "empty"
          ? t("Das Whiteboard ist leer.", "The whiteboard is empty.")
          : e.message === "render"
            ? t("Der Browser konnte das Bild nicht erzeugen. Bitte SVG verwenden.", "The browser could not create the picture. Please use SVG.")
            : e.message,
      ),
    );
  }

  // "@" in texts: the mention dialog (#567). Not for guests of an edit link.
  const mention = useBoardMention({
    pageId,
    workspaceId,
    pages: guest ? [] : pages,
    members: guest ? [] : members,
    container,
    write: (id, text) => change(() => setProps(id, { text })),
    onError,
  });
  const extras = useBoardExtras({
    pageId,
    title: pages.find((p) => p.id === pageId)?.title || t("Whiteboard", "Whiteboard"),
    editable,
    guest: !!guest,
    items,
    byId,
    itemsMap,
    change,
    setProps,
    addItem,
    selection,
    setSelection,
    editing,
    view,
    setView,
    moveCamera,
    holdUndo: (on) => {
      undo.stopCapturing();
      undo.captureTimeout = on ? Infinity : 400;
    },
    fitToContent,
    toScreen,
    toWorld,
    center,
    svg,
    lightCopy,
    container,
    pages,
    rowCards,
    presenting,
    slides,
    showSlide,
    insertDrafts,
    upload,
    onError,
    openSize: (id) => setElementDialog({ id, entry: "size" }),
    dock: layout.dock,
    templatesOpen,
    setTemplatesOpen,
    framesOpen,
    setFramesOpen,
    folding,
    revealTopic: mindView.reveal,
  });
  // Mind maps: keys, controls on the topics, menu, bar and help (mindmap.tsx).
  const mind = useMindMap({
    mv: mindView,
    editable,
    read,
    stored: allItems,
    items,
    byId,
    itemsMap,
    selection,
    setSelection,
    editing,
    setEditing,
    editRef,
    change,
    setProps,
    addItem,
    undo,
    container,
    view,
    setView,
    fitToContent: (list) => fitToContent(list),
    center,
    removeSelection: () => {
      removeSelected();
      setSelection(new Set());
    },
    docked: framesOpen || !!diagramDock(diagram?.kind) || (facilitation.estimating && !pokerHidden),
    phone: layout.dock,
  });
  // One right-docked panel at a time (#722): the one opened last stays,
  // the others close. Planning poker runs for everyone and cannot be closed
  // here, so it steps aside and comes back once no other panel is open.
  const estimating = facilitation.estimating;
  useLayoutEffect(() => {
    const libraryDock = diagramDock(diagram?.kind);
    const now: RightDock[] = [];
    if (framesOpen) now.push("frames");
    if (libraryDock) now.push(libraryDock);
    if (estimating && !pokerHidden) now.push("poker");
    const keep = dockToKeep(docksBefore.current, now);
    docksBefore.current = now;
    if (keep) {
      if (keep !== "frames" && framesOpen) setFramesOpen(false);
      if (libraryDock && keep !== libraryDock) setDiagram(null);
      if (keep !== "poker" && estimating && !pokerHidden) setPokerHidden(true);
    } else if (pokerHidden && (!estimating || (!framesOpen && !libraryDock))) setPokerHidden(false);
  }, [framesOpen, diagram?.kind, estimating, pokerHidden]);
  // The shape library stays open when you leave the board and come back
  // (#957): remembered as it opens and closes, opened again when the board
  // mounts – not on phones, where it is a sheet covering the board.
  const libraryWasOpen = useRef(false),
    libraryRestored = useRef(false);
  useEffect(() => {
    const open = diagram?.kind === "library";
    if (open !== libraryWasOpen.current) store(LIBRARY_OPEN, open);
    libraryWasOpen.current = open;
  }, [diagram?.kind]);
  useEffect(() => {
    if (libraryRestored.current || !editable) return;
    libraryRestored.current = true;
    const el = container.current;
    if (el && stored(LIBRARY_OPEN, false) && !boardLayout(el).dock) setDiagram((d) => d ?? { kind: "library" });
  }, [editable]);

  // ---- rendering ----
  const frames = items.filter((i) => i.type === "frame"),
    others = items.filter((i) => i.type !== "frame");
  const single = selected.length === 1 ? selected[0] : null;
  // Elements for screen readers: each says what it is, a comment and a line
  // also whose and between what; the selected one is the board's active
  // element with its text and place (topics of mind maps: mindmap.tsx).
  const readerId = useId();
  const cardTitle = useCallback(
    (item: WhiteboardItem) => (item.rowId ? rowCards.get(item.rowId)?.title : cardPagesShown.find((p) => p.id === item.pageId)?.title) || "",
    [rowCards, cardPagesShown],
  );
  // Worked out once per change of an element, not on every pan or zoom.
  const itemLabel = useMemo(() => {
    const known = new WeakMap<WhiteboardItem, string>();
    return (item: WhiteboardItem) => {
      if (item.type !== "connector" && item.type !== "comment") return itemKind(t, item);
      const label = known.get(item) ?? itemName(t, item, byId, cardTitle);
      known.set(item, label);
      return label;
    };
  }, [t, byId, cardTitle]);
  const active = single && !isMindTopic(single) && !editing && presenting === null ? single : null;
  // Not again while it is dragged.
  const activeLabel = useMemo(
    () => (active ? [itemName(t, active, byId, cardTitle), itemPlace(t, active, items, byId)].filter(Boolean).join(", ") : ""),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active?.id, active?.text, active?.messages?.length, active?.resolved, active?.locked, active?.covered, active?.from?.id, active?.to?.id, t, cardTitle],
  );
  const readerProps = (item: WhiteboardItem) =>
    isMindTopic(item) || isMindLine(item)
      ? {}
      : item === active
        ? { id: `${readerId}-${item.id}`, role: "group", "aria-label": activeLabel }
        : // Strokes are not worth a stop each.
          item.type === "pen"
          ? {}
          : { role: "group", "aria-label": itemLabel(item) };
  // One element: its own box, turned with it (#1988); several: the box
  // around them as they are drawn.
  const selectionBox = single ? contentBounds([single], byId) : drawnBounds(selected, byId);
  const turnedBy = single ? rotationOf(single) : 0;
  const turnSelection = single && turnedBy ? `rotate(${turnedBy} ${single.x + single.w / 2} ${single.y + single.h / 2})` : undefined;
  // The arrow handles around a single selected shape or note (#942).
  const connectHandles = editable && !!single && !editing && presenting === null && connectsFrom(single) && !isMindTopic(single);
  const editingItem = editing ? byId.get(editing) : undefined;
  const cursorStyle = panning || mind.dragging
    ? "grabbing"
    : tool === "hand" || space
      ? "grab"
      : tool === "select"
        ? "default"
        : "crosshair";
  const handle = (item: WhiteboardItem, name: string, x: number, y: number) => (
    <rect
      key={name}
      data-ui
      className={`wb-handle wb-handle-${turnedHandle(name, rotationOf(item))}`}
      x={x - 5 / view.zoom}
      y={y - 5 / view.zoom}
      width={10 / view.zoom}
      height={10 / view.zoom}
      rx={2 / view.zoom}
      onPointerDown={(e) => onHandleDown(e, item, name)}
    />
  );
  // Details of a rack, device or cable: beside the board, on phones a sheet.
  function openRackDetails() {
    deviceCard.dismiss();
    if (layout.dock) return setDiagram({ kind: "rack-details" });
    window.dispatchEvent(new Event("flowplan-rack-details"));
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".wb-rack-inspector input, .wb-rack-inspector select")?.focus());
  }
  function deviceCardView() {
    const open = deviceCard.card;
    const item = open ? byId.get(open.id) : undefined;
    const rect = svg.current?.getBoundingClientRect();
    if (!open || !item || item.type !== "device" || !rect) return null;
    const a = toScreen({ x: item.x, y: item.y }),
      b = toScreen({ x: item.x + item.w, y: item.y + item.h });
    return (
      <DeviceCard
        item={item}
        items={items}
        box={{ left: rect.left + a.x, top: rect.top + a.y, right: rect.left + b.x, bottom: rect.top + b.y }}
        focusFirst={open.via === "key"}
        hover={open.via === "hover"}
        onPointerEnter={deviceCard.keep}
        onPointerLeave={deviceCard.leave}
        onClose={(refocus) => {
          deviceCard.dismiss();
          if (refocus) container.current?.focus({ preventScroll: true });
        }}
      />
    );
  }
  const quietRef = useRef(setProps);
  quietRef.current = setProps;
  const quiet = useCallback((id: string, props: Partial<WhiteboardItem>) => doc.transact(() => quietRef.current(id, props), "quiet"), [doc]);
  // A tool in hand is for the board, not for a Flowlet's frame (#1318).
  useEffect(() => {
    if (tool !== "select") setActiveFlowlet(null);
  }, [tool]);
  useEffect(() => () => setActiveFlowlet(null), []);
  const boardApi: BoardApi = {
    pageId,
    editable,
    guest: !!guest,
    zoom: view.zoom,
    selecting: tool === "select",
    dock: layout.dock,
    items,
    byId,
    live: (id) => {
      const map = itemsMap.get(id);
      return map instanceof Y.Map ? ({ ...(map.toJSON() as WhiteboardItem), id }) : undefined;
    },
    selection,
    select: (ids) => setSelection(new Set(ids)),
    transact: change,
    setProps,
    quiet,
    add: (item) => addItem(item),
    remove: (ids) => change(() => ids.forEach((id) => itemsMap.delete(id))),
    stopCapturing: () => undo.stopCapturing(),
    insertDrafts: (drafts, at) => insertDrafts(drafts, at),
    fit: (list) => fitToContent(list),
    center,
    pages,
    onError,
    open: setDiagram,
    close: () => {
      setDiagram(null);
      requestAnimationFrame(() => container.current?.focus({ preventScroll: true }));
    },
  };
  // Where the text field of an item in editing lies on the board (world).
  function editorBox(it: WhiteboardItem): { x: number; y: number; w: number; h: number } {
    if (it.type === "connector") {
      // Where its label is drawn (#1053): the same box, centred on the route.
      const { x, y, w, h } = connectorLabelBox(connectorGeometry(it, byId), it.text || "");
      return { x, y, w, h };
    }
    if (it.type === "frame") return { x: it.x, y: it.y - 28, w: it.w, h: 26 };
    // Below a sticky note's cover picture (#1084).
    if (it.type === "sticky") return textArea(it);
    return it;
  }
  const screenRect = (box: { x: number; y: number; w: number; h: number }, pad = 0): ScreenRect => {
    const s = toScreen(box);
    return { left: s.x - pad, top: s.y - pad, right: s.x + box.w * view.zoom + pad, bottom: s.y + box.h * view.zoom + pad };
  };
  const stylePanel =
    editable &&
    selected.length > 0 &&
    selected.some((i) => i.type !== "comment") &&
    !gesture.current &&
    !mind.hidesBar() &&
    selectionBox &&
    (() => {
      // What the bar must not cover: the selection with its outline and
      // handles – the rotate handle above a single item, a frame's title –
      // and the text field while one is edited.
      const field = editingItem ? screenRect(editorBox(editingItem), 2) : null;
      if (field && barSize) field.bottom = Math.max(field.bottom, field.top + 4 + barSize.fieldH);
      const turned = drawnBounds(selected, byId) ?? selectionBox;
      // Topics of a mind map: the bar keeps clear of the whole map.
      const avoid = screenRect(mind.barBox(selected) ?? turned, 6);
      // The elements alone, where there is no room outside their handles.
      const element = screenRect(turned, 4);
      const rotateHandle =
        single && !single.locked && !editing && !["connector", "pen", "comment", "frame", "rack", "device"].includes(single.type);
      // The arrow handles around a shape stay free too (#942).
      avoid.top -= Math.max(connectHandles ? 44 : rotateHandle ? 30 : 0, selected.some((i) => i.type === "frame") ? 28 * view.zoom : 0);
      // Turned, the rotate handle can be on any side.
      if (turnedBy && rotateHandle && !connectHandles) Object.assign(avoid, { left: avoid.left - 30, right: avoid.right + 30, bottom: avoid.bottom + 30 });
      if (connectHandles) Object.assign(avoid, { left: avoid.left - 44, right: avoid.right + 44, bottom: avoid.bottom + 44 });
      if (field)
        for (const box of [avoid, element])
          Object.assign(box, {
            left: Math.min(box.left, field.left),
            top: Math.min(box.top, field.top),
            right: Math.max(box.right, field.right),
            bottom: Math.max(box.bottom, field.bottom),
          });
      // Measured after the first render (styleBarRef); until then where a
      // one-row bar would go.
      const place = barSize
        ? placeStyleBar({ w: barSize.w, h: barSize.h }, { w: barSize.boardW, h: barSize.boardH, free: barSize.free }, avoid, field, element)
        : { left: Math.max(8, avoid.left), top: Math.max(8, avoid.top - 44) };
      // The compact layout: in its row at the top (app/globals.css) unless it
      // would cover the selection there (#1958). While writing on a touch
      // screen it stays: the keyboard may cover the room below.
      const dockBar =
        layout.dock && barSize?.dockTop != null && !(editing && matchMedia("(pointer: coarse)").matches)
          ? placeDockBar({ w: barSize.w, h: barSize.h, top: barSize.dockTop }, { w: barSize.boardW, h: barSize.boardH }, avoid, element)
          : null;
      const types = new Set(selected.map((i) => i.type));
      const first = selected[0];
      const cablesOnly = selected.every(isCable);
      const set = (props: Partial<WhiteboardItem>) =>
        change(() =>
          selected.forEach((i) => !i.locked && setProps(i.id, props)),
        );
      // A colour from the colour wheel (#455): kept as the element's own.
      const setOwn = (prop: OwnColorProp, color: string) =>
        change(() =>
          selected.forEach((i) => !i.locked && setProps(i.id, ownColorProps(i, prop, color))),
        );
      const ownColor = (prop: OwnColorProp, label: string, presets: readonly string[], value: string | undefined) => (
        <BoardColorPicker label={label} value={value} presets={presets} onPick={(c) => setOwn(prop, c)} />
      );
      return (
        <div
          className="wb-style-bar"
          role="toolbar"
          aria-label={t("Element gestalten", "Style element")}
          ref={styleBarRef}
          data-moved={dockBar === null ? undefined : ""}
          style={{ left: place.left, top: dockBar ?? place.top }}
          // Not a press beside a sheet that a button here opened: it closes that.
          onPointerDown={(e) => e.currentTarget.contains(e.target as Node) && e.stopPropagation()}
        >
          {/* Phones: one row that scrolls sideways (app/globals.css); the
              menus of its buttons hang from the bar, outside the scroller. */}
          <div className="wb-style-scroll" ref={fadeAtEnd}>
          {/* Topics of mind maps: the map's actions; their format after
              "Format" (mindmap.tsx, spec §5). */}
          {mind.bar(selected)}
          {!mind.hidesStyle(selected) && (
          <>
          {types.has("sticky") &&
            stickyColors.map((c) => (
              <button
                key={c}
                className={`wb-swatch${first.fill === c ? " active" : ""}`}
                style={{ background: c }}
                aria-label={t(`Farbe ${colorName(c, t)}`, `Colour ${colorName(c, t)}`)}
                aria-pressed={first.fill === c}
                onClick={() => set({ fill: c })}
              />
            ))}
          {types.has("sticky") && ownColor("fill", t("Eigene Zettelfarbe", "Custom note colour"), stickyColors, first.fill)}
          {(types.has("shape") || types.has("frame")) &&
            fillColors.map((c) => (
              <button
                key={c}
                className={`wb-swatch${first.fill === c ? " active" : ""}${c === "transparent" ? " none" : ""}`}
                style={{ background: c }}
                aria-label={t(`Füllung ${colorName(c, t)}`, `Fill ${colorName(c, t)}`)}
                aria-pressed={first.fill === c}
                onClick={() => set({ fill: c })}
              />
            ))}
          {(types.has("shape") || types.has("frame")) && ownColor("fill", t("Eigene Füllfarbe", "Custom fill colour"), fillColors, first.fill)}
          {(types.has("shape") ||
            (types.has("connector") && !cablesOnly) ||
            types.has("pen")) && (
            <>
              <span className="wb-sep" />
              {strokeColors.map((c) => (
                <button
                  key={c}
                  className={`wb-swatch line${first.stroke === c ? " active" : ""}`}
                  style={{ borderColor: c }}
                  aria-label={t(`Linienfarbe ${colorName(c, t)}`, `Line colour ${colorName(c, t)}`)}
                  aria-pressed={first.stroke === c}
                  onClick={() => set({ stroke: c })}
                />
              ))}
              {ownColor("stroke", t("Eigene Linienfarbe", "Custom line colour"), strokeColors, first.stroke)}
              {types.has("pen") && (
                <PenLookControls
                  selected={selected}
                  onSet={(props) => change(() => selected.forEach((i) => i.type === "pen" && !i.locked && setProps(i.id, props)))}
                />
              )}
              <Select
                aria-label={t("Linienstärke", "Line width")}
                value={first.strokeWidth ?? 2}
                onChange={(e) => set({ strokeWidth: Number(e.target.value) })}
              >
                {[1, 2, 3, 5, 8].map((w) => (
                  <option key={w} value={w}>
                    {w} px
                  </option>
                ))}
              </Select>
            </>
          )}
          {(types.has("sticky") || types.has("text") || types.has("shape")) && (
            <>
              <span className="wb-sep" />
              <Select
                aria-label={t("Schriftgröße", "Font size")}
                value={first.fontSize || 16}
                onChange={(e) => set({ fontSize: Number(e.target.value) })}
              >
                {/* From 6 px (#1017); a size from scaling stays listed. */}
                {[...new Set([...fontSizes, first.fontSize || 16])]
                  .sort((a, b) => a - b)
                  .map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
              </Select>
              {selected.some(hasTextFit) && (
                <Select
                  aria-label={t("Text anpassen", "Text fit")}
                  title={t("Wie der Text in das Element passt", "How the text fits the element")}
                  value={textFitOf(selected.find(hasTextFit)!)}
                  onChange={(e) => {
                    const textFit = e.target.value as TextFit;
                    change(() => selected.forEach((i) => !i.locked && hasTextFit(i) && setProps(i.id, { textFit })));
                  }}
                >
                  <option value="grow">{t("Form wächst mit dem Text", "Grow shape to fit text")}</option>
                  <option value="shrink">{t("Text passt sich an", "Shrink text to fit")}</option>
                  <option value="fixed">{t("Feste Größe", "Fixed||text fit")}</option>
                </Select>
              )}
              <button
                className={first.bold ? "active" : ""}
                aria-pressed={!!first.bold}
                aria-label={t("Fett", "Bold")}
                onClick={() => set({ bold: !first.bold })}
              >
                <TextB size={16} />
              </button>
              <Select
                aria-label={t("Ausrichtung", "Alignment")}
                value={
                  first.align || (first.type === "text" ? "left" : "center")
                }
                onChange={(e) =>
                  set({ align: e.target.value as WhiteboardItem["align"] })
                }
              >
                <option value="left">{t("Links", "Left")}</option>
                <option value="center">{t("Mitte", "Centre||alignment")}</option>
                <option value="right">{t("Rechts", "Right")}</option>
              </Select>
              {strokeColors.slice(0, 6).map((c) => (
                <button
                  key={`text-${c}`}
                  className={`wb-text-swatch${(first.textColor || "#1f2937") === c ? " active" : ""}`}
                  style={{ color: barPalette.text(c) }}
                  aria-label={t(`Textfarbe ${colorName(c, t)}`, `Text colour ${colorName(c, t)}`)}
                  aria-pressed={(first.textColor || "#1f2937") === c}
                  onClick={() => set({ textColor: c })}
                >
                  A
                </button>
              ))}
              {ownColor("textColor", t("Eigene Textfarbe", "Custom text colour"), strokeColors.slice(0, 6), first.textColor)}
            </>
          )}
          {types.has("shape") && types.size === 1 && (
            <Select
              aria-label={t("Form", "Shape")}
              value={first.shape || "rectangle"}
              onChange={(e) => set({ shape: e.target.value as ShapeKind })}
            >
              {shapeKinds.map((k) => (
                <option key={k} value={k}>
                  {t(...shapeNames[k])}
                </option>
              ))}
            </Select>
          )}
          {types.has("connector") && types.size === 1 && !cablesOnly && (
            <>
              <Select
                aria-label={t("Linienverlauf", "Line path")}
                value={first.route || "straight"}
                onChange={(e) =>
                  set({ route: e.target.value as WhiteboardItem["route"] })
                }
              >
                <option value="straight">{t("Gerade", "Straight")}</option>
                <option value="elbow">{t("Gewinkelt", "Elbow")}</option>
                <option value="curved">{t("Geschwungen", "Curved")}</option>
              </Select>
              {(() => {
                // Fixed ends keep their point on the side, floating ones
                // take the point facing the other end (#942).
                const modes = selected.map((i) => attachMode(i, byId)).filter((m) => m !== null);
                if (!modes.length) return null;
                const mode = modes.every((m) => m === "fixed") ? "fixed" : modes.every((m) => m === "floating") ? "floating" : "mixed";
                return (
                  <Select
                    aria-label={t("Andocken", "Attach")}
                    title={t(
                      "Andocken: Fest – die Enden bleiben an ihrer Stelle der Seite; Schwebend – sie wandern zur Seite, die zum anderen Ende zeigt",
                      "Attach: Fixed – the ends keep their place on the side; Floating – they move to the side facing the other end",
                    )}
                    value={mode}
                    onChange={(e) => {
                      const next = e.target.value === "fixed" ? "fixed" : "floating";
                      change(() => selected.forEach((i) => !i.locked && i.type === "connector" && setProps(i.id, attachPatch(i, byId, next))));
                    }}
                  >
                    <option value="fixed">{t("Andocken: Fest", "Attach: Fixed")}</option>
                    <option value="floating">{t("Andocken: Schwebend", "Attach: Floating")}</option>
                    {mode === "mixed" && (
                      <option value="mixed" disabled>
                        {t("Andocken: Gemischt", "Attach: Mixed")}
                      </option>
                    )}
                  </Select>
                );
              })()}
              <button
                className={first.startArrow ? "active" : ""}
                aria-pressed={!!first.startArrow}
                onClick={() => set({ startArrow: !first.startArrow })}
              >
                {t("← Pfeil", "← Arrow")}
              </button>
              <button
                className={first.endArrow !== false ? "active" : ""}
                aria-pressed={first.endArrow !== false}
                onClick={() => set({ endArrow: first.endArrow === false })}
              >
                {t("Pfeil →", "Arrow →")}
              </button>
              <button
                className={first.dashed ? "active" : ""}
                aria-pressed={!!first.dashed}
                onClick={() => set({ dashed: !first.dashed })}
              >
                {t("Gestrichelt", "Dashed")}
              </button>
            </>
          )}
          {single?.type === "card" && single.pageId && !single.rowId && (
            <>
              <span className="wb-sep" />
              <button
                aria-label={t("Daneben öffnen", "Open beside")}
                title={t("Daneben öffnen – die Seite neben dem Board bearbeiten", "Open beside – edit the page next to the board")}
                onClick={() => openBeside(single.pageId!)}
              >
                <SquareSplitHorizontal size={16} />
              </button>
            </>
          )}
          {/* Page and record cards as card or map pin (#1071, lib/whiteboard-pins.ts). */}
          {types.has("card") && types.size === 1 && editable && !guest && (() => {
            const looks = new Set(selected.map(cardStyleOf));
            const look = looks.size === 1 ? [...looks][0] : "mixed";
            return (
              <>
                <span className="wb-sep" />
                <Select
                  aria-label={t("Darstellung der Karte", "Card look")}
                  title={t("Darstellung: Karte mit Eigenschaften oder kompakter Pin für Karten und Pläne", "Look: a card with properties or a compact pin for maps and plans")}
                  value={look}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (!isCardStyle(next)) return;
                    change(() =>
                      selected.forEach((i) => {
                        if (i.locked) return;
                        const title = i.rowId ? rowCards.get(i.rowId)?.title || "" : cardPagesShown.find((p) => p.id === i.pageId)?.title || "";
                        setProps(i.id, cardStylePatch(i, next, title));
                      }),
                    );
                  }}
                >
                  <option value="card">{t("Darstellung: Karte", "Look: Card")}</option>
                  <option value="pin">{t("Darstellung: Pin", "Look: Pin")}</option>
                  {look === "mixed" && (
                    <option value="mixed" disabled>
                      {t("Darstellung: Gemischt", "Look: Mixed")}
                    </option>
                  )}
                </Select>
              </>
            );
          })()}
          {types.has("table") && types.size === 1 && (
            <TableTools item={first} cell={cellEdit?.id === first.id ? cellEdit : null} set={set} resize={(rows, cols) => resizeTable(first, rows, cols)} />
          )}
          {movable().length >= 2 && (
            <>
              <span className="wb-sep" />
              <span className="wb-arrange">
                <button
                  ref={arrangeButton}
                  aria-label={t("Anordnen", "Arrange")}
                  aria-haspopup="menu"
                  aria-expanded={arrangeOpen}
                  title={t("Ausrichten, verteilen, stapeln, gruppieren", "Align, distribute, stack, group")}
                  onClick={() => setArrangeOpen(!arrangeOpen)}
                >
                  <Rows size={16} /> {t("Anordnen", "Arrange")}
                </button>
                {arrangeOpen && (
                  <BarMenu role="menu" panel={{ ref: arrangeMenuRef, onKeyDown: arrangeMenu.onKeyDown }} label={t("Anordnen", "Arrange")} onClose={() => setArrangeOpen(false)}>
                    <small>{t("Ausrichten", "Align")}</small>
                    <span className="wb-arrange-row">
                      <button role="menuitem" title={t("Links", "Left")} aria-label={t("Links ausrichten", "Align left")} onClick={() => arrange("left")}><AlignLeft size={16} /></button>
                      <button role="menuitem" title={t("Mitte", "Centre")} aria-label={t("Horizontal zentrieren", "Centre horizontally")} onClick={() => arrange("center")}><AlignCenterHorizontal size={16} /></button>
                      <button role="menuitem" title={t("Rechts", "Right")} aria-label={t("Rechts ausrichten", "Align right")} onClick={() => arrange("right")}><AlignRight size={16} /></button>
                      <button role="menuitem" title={t("Oben", "Top")} aria-label={t("Oben ausrichten", "Align top")} onClick={() => arrange("top")}><AlignTop size={16} /></button>
                      <button role="menuitem" title={t("Mitte", "Centre")} aria-label={t("Vertikal zentrieren", "Centre vertically")} onClick={() => arrange("middle")}><AlignCenterVertical size={16} /></button>
                      <button role="menuitem" title={t("Unten", "Bottom")} aria-label={t("Unten ausrichten", "Align bottom")} onClick={() => arrange("bottom")}><AlignBottom size={16} /></button>
                    </span>
                    <button role="menuitem" onClick={() => arrange("hspread")}>{t("Horizontal verteilen", "Distribute horizontally")}</button>
                    <button role="menuitem" onClick={() => arrange("vspread")}>{t("Vertikal verteilen", "Distribute vertically")}</button>
                    <button role="menuitem" onClick={() => arrange("row")}>{t("Als Zeile stapeln", "Stack as a row")}</button>
                    <button role="menuitem" onClick={() => arrange("column")}>{t("Als Spalte stapeln", "Stack as a column")}</button>
                    <small>{t("Zettel sortieren", "Sort notes")}</small>
                    <button role="menuitem" onClick={() => arrange("color")}>{t("Nach Farbe gruppieren", "Group by colour")}</button>
                    <button role="menuitem" onClick={() => arrange("author")}>{t("Nach Person gruppieren", "Group by person")}</button>
                    <button role="menuitem" onClick={() => arrange("votes")}>{t("Nach Stimmen sortieren", "Sort by votes")}</button>
                    <button role="menuitem" onClick={() => arrange("grid")}>{t("Als Raster anordnen", "Arrange as a grid")}</button>
                    {boardAi.arrangeItem(selected, () => setArrangeOpen(false))}
                  </BarMenu>
                )}
              </span>
            </>
          )}
          {selected.length === 1 &&
            treeEdges().some((e) => e.from === first.id || e.to === first.id) && (
              <>
                <span className="wb-sep" />
                <button aria-label={t("Mindmap anordnen", "Arrange mind map")} title={keyHints.visible ? t(`Mindmap anordnen (Tab: neuer Zweig, ${keyHints.keys("Alt+Enter")}: Geschwister)`, `Arrange mind map (Tab: new branch, ${keyHints.keys("Alt+Enter")}: sibling)`) : t("Mindmap anordnen", "Arrange mind map")} onClick={() => layoutMindmap(first.id)}>
                  <TreeStructure size={16} />
                </button>
              </>
            )}
          {single?.type === "frame" && (
            <>
              <span className="wb-sep" />
              <FoldButton frame={single} folding={folding} />
            </>
          )}
          <DiagramStyleControls board={boardApi} selected={selected.filter((i) => !isCable(i))} />
          <RackStyleControls board={boardApi} selected={selected} />
          {extras.styleButtons}
          {facilitation.selectionTools}
          <span className="wb-sep" />
          {boardAi.pictureButton(selected)}
          {boardAi.recordsButton(selected)}
          {/* Elements with text have it in their "Mehr" (item-tools.tsx). */}
          {single && !["sticky", "text", "shape"].includes(single.type) && elementEntries(single).length > 0 && (
            <ElementMenu key={single.id} item={single} onOpen={setElementDialog} />
          )}
          <button
            aria-label={t("Nach vorne", "Bring forward")}
            title={t("Nach vorne", "Bring forward")}
            onClick={() => order(true)}
          >
            <StackSimple size={16} />
          </button>
          <button
            aria-label={t("Nach hinten", "Send backward")}
            title={t("Nach hinten", "Send backward")}
            onClick={() => order(false)}
          >
            <StackSimple size={16} style={{ transform: "scaleY(-1)" }} />
          </button>
          <button
            aria-label={t("Duplizieren", "Duplicate")}
            title={t("Duplizieren", "Duplicate") + keyHints.suffix("Mod+D")}
            onClick={() => duplicate()}
          >
            <CopySimple size={16} />
          </button>
          {selected.some(
            (i) => !["frame", "connector", "comment"].includes(i.type),
          ) && (
            <button
              aria-label={first.covered ? t("Aufdecken", "Reveal") : t("Verdecken", "Hide")}
              title={
                first.covered
                  ? t("Aufdecken – für alle sichtbar", "Reveal – visible to everyone")
                  : t("Verdecken – Inhalt für alle ausblenden", "Hide – conceal the content for everyone")
              }
              className={first.covered ? "active" : ""}
              onClick={() =>
                change(() =>
                  selected
                    .filter(
                      (i) => !["frame", "connector", "comment"].includes(i.type),
                    )
                    .forEach((i) =>
                      setProps(i.id, { covered: !first.covered }),
                    ),
                )
              }
            >
              {first.covered ? <Eye size={16} /> : <EyeSlash size={16} />}
            </button>
          )}
          <button
            aria-label={first.locked ? t("Entsperren", "Unlock") : t("Sperren", "Lock")}
            title={first.locked ? t("Entsperren", "Unlock") : t("Sperren", "Lock")}
            onClick={() =>
              change(() =>
                selected.forEach((i) =>
                  setProps(i.id, { locked: !first.locked }),
                ),
              )
            }
          >
            {first.locked ? (
              <LockSimpleOpen size={16} />
            ) : (
              <LockSimple size={16} />
            )}
          </button>
          </>
          )}
          </div>
          {/* Outside the scroller: in view on phones without swiping. */}
          {(layout.dock || !mind.hidesStyle(selected)) && (
            <button
              className="wb-style-delete"
              aria-label={t("Löschen", "Delete")}
              title={t("Löschen", "Delete") + keyHints.suffix("Delete")}
              onClick={() => {
                removeSelected();
                setSelection(new Set());
              }}
            >
              <Trash size={16} />
            </button>
          )}
        </div>
      );
    })();
  const editor =
    editingItem &&
    (() => {
      const it = editingItem;
      const box = editorBox(it);
      const s = toScreen(box);
      return (
        <textarea
          className={`wb-editor wb-editor-${it.type}${boardFontClass(it)}${mind.editorClass(it)}`}
          aria-label={t("Text bearbeiten", "Edit text")}
          ref={(el) => {
            if (!el || el.dataset.ready) return;
            el.dataset.ready = "1";
            // Characters typed while it opened are already in the document.
            const fresh = itemsMap.get(it.id)?.get("text");
            if (typeof fresh === "string" && fresh !== el.value) el.value = fresh;
            el.focus({ preventScroll: true });
            el.setSelectionRange(el.value.length, el.value.length);
          }}
          style={{
            left: s.x,
            top: s.y,
            width: box.w * view.zoom,
            height: box.h * view.zoom,
            fontSize:
              (it.type === "frame"
                ? 14
                : it.type === "connector"
                  ? 13
                  : shownFontSize(it)) * view.zoom,
            fontWeight: it.bold ? 700 : undefined,
            textAlign:
              it.type === "text" ? it.align || "left" : it.align || "center",
            color: colors.text(
              it.textColor || "#1f2937",
              it.type === "sticky" ? colors.fill(it.fill || "#fff6b6") : it.type === "shape" ? colors.fill(it.fill || "#ffffff") : undefined,
            ),
            transform: it.rotation ? `rotate(${it.rotation}deg)` : undefined,
            padding:
              (it.type === "text"
                ? 2
                : it.type === "frame" || it.type === "connector"
                  ? 2
                  : 10) * view.zoom,
          }}
          defaultValue={it.text || ""}
          onChange={(e) => {
            if (!guest && mention.onInput(e.currentTarget, it.id, it.type, (e.nativeEvent as InputEvent).data ?? null)) return;
            change(() =>
              setProps(it.id, { text: e.target.value.slice(0, 10000) }),
            );
          }}
          onBlur={(e) => {
            // The mention dialog or the symbol picker took the focus: still editing.
            if (mention.holds() || extras.holdsEditing()) return;
            // Scribble next to the field (lib/stylus.ts): still writing.
            if (stillWriting()) {
              const field = e.currentTarget;
              requestAnimationFrame(() => field.focus({ preventScroll: true }));
              return;
            }
            editRef.current = null;
            setEditing(null);
          }}
          onKeyDown={(e) => {
            // "@": the mention dialog (board-mention.tsx).
            if (!guest && mention.onKeyDown(e, it.id, it.type)) return e.stopPropagation();
            // Topics: Enter confirms, Tab adds a subtopic, Escape discards.
            if (mind.onEditorKey(e, it)) return e.stopPropagation();
            // Lists, bold/italic/underline marks (board-extras.tsx).
            if (extras.onEditorKey(e, it.id)) return e.stopPropagation();
            if (
              e.key === "Escape" ||
              (e.key === "Enter" && (e.metaKey || e.ctrlKey))
            ) {
              e.preventDefault();
              editRef.current = null;
              setEditing(null);
              container.current?.focus({ preventScroll: true });
            }
            e.stopPropagation();
          }}
        />
      );
    })();
  // What a vote button is for: the element's own words, else what it is.
  const votedName = (item: WhiteboardItem) => {
    const kinds: Record<string, string> = { sticky: t("Notizzettel", "Sticky note"), shape: t("Form", "Shape"), card: t("Karte", "Card"), text: t("Text", "Text"), image: t("Bild", "Image"), table: t("Tabelle", "Table"), emoji: t("Emoji", "Emoji") };
    return item.text?.trim() || item.emoji || rowCards.get(item.rowId || "")?.title || kinds[item.type] || item.type;
  };
  type ToolDef = [Tool, string, React.ReactNode, string];
  const tools: ToolDef[] = [
    ["select", t("Auswählen", "Select"), <Cursor key="s" size={18} />, "V"],
    ["hand", t("Verschieben", "Pan"), <Hand key="h" size={18} />, "H"],
    ...(editable
      ? ([
          ["sticky", t("Notizzettel", "Sticky note"), <Note key="n" size={18} />, "N"],
          ["text", t("Text", "Text"), <TextT key="t" size={18} />, "T"],
          ["shape", t("Form", "Shape"), <Shapes key="r" size={18} />, "R"],
          [
            "connector",
            t("Verbindungslinie", "Connector"),
            <ArrowUpRight key="l" size={18} />,
            "L",
          ],
          ["pen", t("Stift", "Pen"), <PencilSimple key="p" size={18} />, "P"],
          ["eraser", t("Radierer", "Eraser"), <Eraser key="x" size={18} />, "X"],
          ["frame", t("Rahmen", "Frame"), <FrameCorners key="f" size={18} />, "F"],
          ["table", t("Tabelle", "Table"), <Table key="g" size={18} />, "G"],
          ...(commentsShown ? [["comment", t("Kommentar", "Comment||noun"), <ChatCircle key="c" size={18} />, "C"]] : []),
          ["stamp", t("Stempel", "Stamp"), <Seal key="e" size={18} />, "E"],
        ] as ToolDef[])
      : []),
    ["laser", t("Laserpointer", "Laser pointer"), <CursorClick key="k" size={18} />, "K"],
  ];
  const toolBy = (key: Tool) => tools.find(([k]) => k === key)!;
  // The rail holds the tools that create and draw; pen, eraser and laser
  // share one button ("draw", the one used last), the stamp waits in the
  // "+" panel. Every shortcut works as before (onKeyDown above). Phones keep
  // the most used of them in the dock, the rest come first in its sheet.
  // Read-only boards have only the laser pointer of them.
  const drawKeys: Tool[] = editable ? ["pen", "eraser", "laser"] : ["laser"];
  const isDraw = (key: Tool) => editable && drawKeys.includes(key);
  const railKeys: (Tool | "draw")[] = editable
    ? ["select", "hand", "sticky", "text", "shape", "connector", "draw", "frame", "table", ...(commentsShown ? (["comment"] as const) : [])]
    : ["select", "hand", "laser"];
  const dockKeys: (Tool | "draw")[] = editable
    ? ["select", "hand", "sticky", "text", "shape", "draw"]
    : railKeys;
  // Switches the tool and shows its options. The hand lets go of the
  // selection: moving the board is not editing it.
  function chooseTool(key: Tool) {
    setTool(key);
    setMenuFor(TOOL_MENUS.has(key) ? key : null);
    if (key === "hand") setSelection((s) => (s.size ? new Set() : s));
  }
  const toolMenu = menuFor === tool && TOOL_MENUS.has(tool);
  // A tap on a tool opens its options; a second tap on the same button
  // closes them again (pen, eraser and laser share one button).
  const pickTool = (key: Tool) => {
    const same = key === tool || (isDraw(key) && isDraw(tool));
    if (same && TOOL_MENUS.has(key)) {
      setTool(key);
      setMenuFor(menuFor === tool ? null : key);
      return;
    }
    chooseTool(key);
  };
  const shownDraw = isDraw(tool) ? tool : lastDraw;
  const railButton = (key: Tool | "draw") => {
    if (key === "draw") {
      const active = isDraw(tool);
      return (
        <button
          key="draw"
          className={`wb-draw wb-has-menu${active ? " active" : ""}`}
          aria-pressed={active}
          aria-expanded={active && toolMenu}
          aria-label={t("Zeichnen", "Draw")}
          title={t(`Zeichnen: Stift${keyHints.suffix("P")}, Radierer${keyHints.suffix("X")}, Laserpointer${keyHints.suffix("K")}`, `Draw: pen${keyHints.suffix("P")}, eraser${keyHints.suffix("X")}, laser pointer${keyHints.suffix("K")}`)}
          onClick={() => pickTool(shownDraw)}
        >
          {toolBy(shownDraw)[2]}
        </button>
      );
    }
    const [, label, icon, shortcut] = toolBy(key);
    return (
      <button
        key={key}
        className={`${TOOL_MENUS.has(key) ? "wb-has-menu" : ""}${tool === key ? " active" : ""}`.trim() || undefined}
        aria-pressed={tool === key}
        ref={key === "shape" ? shapeButton : undefined}
        aria-haspopup={key === "shape" && editable ? "menu" : undefined}
        aria-expanded={TOOL_MENUS.has(key) ? tool === key && toolMenu : undefined}
        aria-label={label}
        title={label + keyHints.suffix(shortcut)}
        onClick={() => {
          if (key === "shape") shapeFocus.current = true;
          pickTool(key);
        }}
      >
        {icon}
      </button>
    );
  };
  // Pen, eraser and laser: the switch at the top of their options – one
  // row of segments (design review): pen, highlighter (the pen in its
  // highlighter mode, #455), eraser, laser pointer.
  const setPenMode = (mode: PenSettings["mode"]) => {
    if (penSettings.mode !== mode) {
      const next = { ...penSettings, mode };
      setPenSettings(next);
      savePenSettings(next);
    }
    chooseTool("pen");
  };
  // Icons only, their names as label and tooltip: with the names under
  // them the menu grew half as wide again over the board.
  const drawChoices: { key: string; label: string; title: string; icon: React.ReactNode; pressed: boolean; run: () => void }[] = drawKeys.flatMap((key) => {
    const [, label, icon, shortcut] = toolBy(key);
    const choice = { key, label, title: label + keyHints.suffix(shortcut), icon, pressed: tool === key, run: () => chooseTool(key) };
    if (key !== "pen") return [choice];
    const highlighter = penSettings.mode === "highlighter";
    const marker = t("Textmarker", "Highlighter");
    return [
      { ...choice, pressed: tool === "pen" && !highlighter, run: () => setPenMode("pen") },
      { key: "highlighter", label: marker, title: marker, icon: <Highlighter size={18} />, pressed: tool === "pen" && highlighter, run: () => setPenMode("highlighter") },
    ];
  });
  const drawSwitch = editable && (
    <div className="wb-draw-switch" role="group" aria-label={t("Zeichenwerkzeug", "Drawing tool")}>
      {drawChoices.map((c) => (
        <button key={c.key} type="button" className={c.pressed ? "active" : ""} aria-pressed={c.pressed} aria-label={c.label} title={c.title} onClick={c.run}>
          {c.icon}
        </button>
      ))}
    </div>
  );
  type BoardAction = {
    key: string;
    label: string;
    title: string;
    icon: React.ReactNode;
    run: () => void;
    active?: boolean;
    pressed?: boolean;
    keepOpen?: boolean;
  };
  // An entry of the "+" panel (and of the phone sheet): an action or a tool.
  type PanelItem = BoardAction & { shortcut?: string; tool?: Tool };
  const toolItem = (key: Tool): PanelItem => {
    const [, label, icon, shortcut] = toolBy(key);
    return { key: `tool-${key}`, tool: key, label, title: label + keyHints.suffix(shortcut), icon, shortcut, active: tool === key, pressed: tool === key, run: () => pickTool(key) };
  };
  const action = (key: string, label: string, title: string, icon: React.ReactNode, run: () => void, active?: boolean): PanelItem => ({ key, label, title, icon, run, active });
  // One definition for the "+" panel next to the rail and the sheet behind
  // "Weitere Werkzeuge" on phones: sections, searchable by name.
  const panelSections: { key: string; title: string; items: PanelItem[] }[] = editable
    ? [
        ...(layout.dock
          ? [{ key: "tools", title: t("Werkzeuge", "Tools"), items: railKeys.filter((k): k is Tool => k !== "draw" && !dockKeys.includes(k)).map(toolItem) }]
          : []),
        {
          key: "insert",
          title: t("Einfügen", "Insert"),
          items: [
            action("image", t("Bild", "Image"), t("Bild einfügen", "Insert image"), <ImageSquare size={18} />, () => fileInput.current?.click()),
            action("media", t("Bilder und Symbole suchen", "Search images and icons"), t("Bilder (Openverse) und Symbole", "Images (Openverse) and icons"), <MagnifyingGlass size={18} />, () => setImagesOpen(true)),
            action("emoji", t("Emoji", "Emoji"), t("Emoji oder Sticker", "Emoji or sticker"), <Smiley size={18} />, () => setEmojiOpen(true)),
            toolItem("stamp"),
            action("card", t("Seite verknüpfen", "Link page"), t("Seite, Datenbank, Whiteboard oder Eintrag verknüpfen", "Link a page, database, whiteboard or record"), <FileText size={18} />, () => setCardOpen(true)),
            ...(subPageCreator()
              ? [action("new-page", t("Neue Seite", "New page"), t("Neue Seite unter diesem Board erstellen und daneben öffnen", "Create a new page below this board and open it beside it"), <FilePlus size={18} />, () => void addNewPage())]
              : []),
            ...extras.insertActions,
            action("mindmap", t("Mindmap", "Mind map"), t("Mindmap einfügen (Tab: Unterthema, Enter: weiteres Thema)", "Insert mind map (Tab: subtopic, Enter: another topic)"), <Graph size={18} />, () => mind.insert()),
            action("timeline", t("Zeitleiste", "Timeline"), t("Zeitleiste (Roadmap) einfügen", "Insert timeline (roadmap)"), <ChartBarHorizontal size={18} />, () => void insertLibraryShape(boardApi, "timeline", t)),
            action("import", t("Importieren …", "Import …"), t("Importieren … (Excalidraw, draw.io)", "Import … (Excalidraw, draw.io)"), <UploadSimple size={18} />, () => importInput.current?.click()),
            action("diagram", t("Mermaid/PlantUML importieren …", "Import Mermaid/PlantUML …"), t("Mermaid- oder PlantUML-Text als bearbeitbares Diagramm importieren", "Import Mermaid or PlantUML text as an editable diagram"), <Code size={18} />, () => setDiagram({ kind: "import" })),
            // #1073: records along relations as cards with connectors.
            action("relations", t("Relationen als Diagramm …", "Relations as diagram …"), t("Einträge entlang ihrer Relationen als Diagramm einfügen – Stammbaum, Organigramm, Abhängigkeiten", "Insert records along their relations as a diagram – family tree, org chart, dependencies"), <TreeStructure size={18} />, () => setDiagram({ kind: "relations" })),
          ],
        },
        {
          key: "library",
          title: t("Vorlagen & Bibliothek", "Templates & library"),
          items: [
            action("templates", t("Vorlagen", "Templates"), t("Vorlagen: Galerie und eigene Vorlagen", "Templates: gallery and your templates"), <SquaresFour size={18} />, () => setTemplatesOpen(true)),
            action("library", t("Formenbibliothek", "Shape library"), t("Formenbibliothek: Flussdiagramm, BPMN, UML, ER, Organigramm, Netzwerk, Cloud, Wireframes", "Shape library: flowchart, BPMN, UML, ER, org chart, network, cloud, wireframes"), <Books size={18} />, () => setDiagram((d) => (d?.kind === "library" ? null : { kind: "library" })), diagram?.kind === "library"),
            action("racks", t("Racks", "Racks"), t("Racks und Geräte: Server-Racks planen und verkabeln", "Racks and devices: plan and cable server racks"), <HardDrives size={18} />, () => setDiagram((d) => (d?.kind === "racks" ? null : { kind: "racks" })), diagram?.kind === "racks"),
          ],
        },
        ...(boardAi.entry ? [{ key: "ai", title: t("KI", "AI"), items: [boardAi.entry] }] : []),
      ]
    : [];
  // Guests (#280): nothing that uploads, searches foreign images, links
  // pages of the workspace, embeds files, uses templates or AI.
  const GUEST_HIDDEN = new Set(["image", "media", "card", "relations", "new-page", "import", "embed", "flowlet", "templates", "tool-stamp"]);
  const panelFor = guest
    ? panelSections.filter((s) => s.key !== "ai").map((s) => ({ ...s, items: s.items.filter((i) => !GUEST_HIDDEN.has(i.key)) }))
    : panelSections;
  const panelQuery = plusQuery.trim().toLocaleLowerCase();
  const panelShown = panelFor
    .map((s) => ({ ...s, items: s.items.filter((i) => !panelQuery || `${i.label} ${i.title}`.toLocaleLowerCase().includes(panelQuery)) }))
    .filter((s) => s.items.length);
  // A tool from the panel in use: its button shows it (like the dock did).
  const panelTool = panelFor.flatMap((s) => s.items).find((i) => i.tool && i.tool === tool);
  const meetingActions: BoardAction[] = editable && !guest
    ? [
        {
          key: "vote",
          label: t("Abstimmung", "Vote||noun"),
          title: t("Abstimmung", "Vote||noun"),
          icon: <ThumbsUp size={18} />,
          active: !!meta.voting?.active,
          run: () => setToolPanel("vote"),
        },
        {
          key: "timer",
          label: t("Timer", "Timer"),
          title: t("Timer", "Timer"),
          icon: <Timer size={18} />,
          active: !!timer,
          run: () => setToolPanel("timer"),
        },
        ...facilitation.actions,
        ...(!presenter
          ? [
              {
                key: "follow",
                label: t("Folge mir", "Follow me"),
                title: t("Folge mir: alle sehen deinen Ausschnitt", "Follow me: everyone sees your view"),
                icon: <UsersThree size={18} />,
                run: () => setMetaValue("presenter", { userId, name: userName || "Jemand", since: Date.now() }),
              },
            ]
          : []),
      ]
    : [];
  const moderationActive = meetingActions.some((a) => a.active);
  const altKey = keyHints.mac ? "⌥" : "Alt";
  // A word for screen readers, which read "⌘" as "place of interest".
  const modKey = keyHints.mac ? "Cmd" : "Ctrl";
  const offWhileHeld = keyHints.visible ? t(` (${altKey} beim Ziehen schaltet es kurz ab)`, ` (${altKey} while dragging turns it off for a moment)`) : "";
  const viewActions: BoardAction[] = [
    {
      key: "snapping",
      label: t("Einrasten", "Snapping"),
      title:
        t("Einrasten: Kanten und Mitten rasten beim Verschieben und beim Ändern der Größe an anderen Elementen ein", "Snapping: edges and centres snap to other elements while moving and resizing") + offWhileHeld,
      icon: <Magnet size={16} />,
      active: snapping,
      pressed: snapping,
      keepOpen: true,
      run: () => {
        setSnapping(!snapping);
        store("flowplan-board-snapping", !snapping);
      },
    },
    {
      key: "snap",
      label: t("Am Raster ausrichten", "Snap to grid"),
      title: t("Am Raster ausrichten", "Snap to grid") + offWhileHeld,
      icon: <GridFour size={16} />,
      active: snapGrid,
      pressed: snapGrid,
      keepOpen: true,
      run: () => {
        setSnapGrid(!snapGrid);
        store("flowplan-board-snap", !snapGrid);
      },
    },
    // Racks (#90): the board's ports and cables, cables shown or hidden.
    ...(items.some((i) => i.type === "device")
      ? [
          {
            key: "rack-ports",
            label: t("Ports und Kabel", "Ports & cables"),
            title: t("Ports und Kabel: Portbelegung und Kabelliste (CSV, Etiketten)", "Ports & cables: port assignments and cable list (CSV, labels)"),
            icon: <Plugs size={16} />,
            run: () => setDiagram({ kind: "rack-ports" }),
          },
        ]
      : []),
    ...(items.some(isCable)
      ? [
          {
            key: "cables",
            label: t("Kabel zeigen", "Show cables"),
            title: t("Kabel zwischen den Ports zeigen oder ausblenden", "Show or hide the cables between ports"),
            icon: <Plugs size={16} />,
            active: showCables,
            pressed: showCables,
            keepOpen: true,
            run: () => {
              setShowCables(!showCables);
              store("flowplan-board-cables", !showCables);
            },
          },
        ]
      : []),
    ...(items.some((i) => i.type === "frame")
      ? [
          {
            key: "prototype",
            label: t("Prototyp abspielen", "Play prototype"),
            title: t("Prototyp abspielen: Rahmen als Bildschirme, Klicks folgen den Verknüpfungen", "Play prototype: frames as screens, clicks follow the links"),
            icon: <PlayCircle size={16} />,
            run: () => setDiagram({ kind: "player" }),
          },
        ]
      : []),
    // In dark mode or on a dark canvas (#1374), and only with an account to keep the choice (#399).
    ...((darkTheme || darkCanvas) && userId && !guest
      ? [
          {
            key: "dark-canvas",
            label: t("Dunkle Fläche", "Dark canvas"),
            title: t(
              "Board auf dunkler Fläche zeigen – aus: immer hell (gilt für alle deine Boards, wie in Einstellungen → Darstellung & Sprache)",
              "Show the board on a dark canvas – off: always light (applies to all your boards, as in Settings → Appearance & language)",
            ),
            icon: <Moon size={16} weight={darkCanvas ? "fill" : "regular"} />,
            active: darkCanvas,
            pressed: darkCanvas,
            keepOpen: true,
            run: toggleDarkCanvas,
          },
        ]
      : []),
    {
      key: "fit",
      label: t("Alles anzeigen", "Show everything"),
      title: t("Alles anzeigen", "Show everything") + keyHints.suffix("Shift+1"),
      icon: <ArrowsOut size={16} />,
      run: () => fitToContent(),
    },
    {
      key: "fullscreen",
      label: fullscreen ? t("Vollbild beenden", "Exit full screen") : t("Vollbild", "Full screen"),
      title: fullscreen ? t("Vollbild beenden", "Exit full screen") + keyHints.suffix("Escape") : t("Vollbild", "Full screen"),
      icon: fullscreen ? <CornersIn size={16} /> : <CornersOut size={16} />,
      active: fullscreen,
      run: () => void toggleFullscreen(),
    },
    ...(commentsShown
      ? [
          {
            key: "comments",
            label: showComments ? t("Kommentare ausblenden", "Hide comments") : t("Kommentare anzeigen", "Show comments"),
            title: showComments ? t("Kommentare ausblenden", "Hide comments") : t("Kommentare anzeigen", "Show comments"),
            icon: <ChatCircle size={16} weight={showComments ? "fill" : "regular"} />,
            active: showComments,
            keepOpen: true,
            run: () => setShowComments((v) => !v),
          },
        ]
      : []),
    ...extras.viewActions,
  ];
  // Importing lives in the "+" panel (Einfügen) with everything else that
  // adds to the board.
  // Guests export nothing the link does not already offer (#280).
  const exportActions: BoardAction[] = guest ? [] : [
    { key: "mermaid", label: t("Als Mermaid kopieren", "Copy as Mermaid"), title: t("Formen und Verbindungen (Auswahl oder alles) als Mermaid-Flussdiagramm kopieren", "Copy shapes and connectors (selection or everything) as a Mermaid flowchart"), icon: <ClipboardText size={16} />, run: () => void copyMermaid(boardApi, t) },
    { key: "svg", label: t("Als SVG exportieren", "Export as SVG"), title: t("Als SVG exportieren", "Export as SVG"), icon: <DownloadSimple size={16} />, run: () => exportBoard("svg") },
    { key: "png", label: t("Als PNG exportieren", "Export as PNG"), title: t("Als PNG exportieren", "Export as PNG"), icon: <DownloadSimple size={16} />, run: () => exportBoard("png") },
    ...extras.exportActions,
  ];
  const importFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file && DIAGRAM_FILE.test(file.name)) return void dropDiagramFile(boardApi, file, t);
    if (file) void importBoardFile(file);
  };
  const undoButtons = editable && (
    <>
      <button
        aria-label={t("Rückgängig", "Undo")}
        title={t("Rückgängig", "Undo") + keyHints.suffix("Mod+Z")}
        onClick={() => undo.undo()}
      >
        <ArrowCounterClockwise size={18} />
      </button>
      <button
        aria-label={t("Wiederholen", "Redo")}
        title={t("Wiederholen", "Redo") + keyHints.suffix("Mod+Shift+Z")}
        onClick={() => undo.redo()}
      >
        <ArrowClockwise size={18} />
      </button>
    </>
  );
  const zoomButtons = (
    <>
      <button aria-label={t("Verkleinern", "Zoom out")} onClick={() => zoomAt(1 / 1.2)}>
        <Minus size={16} />
      </button>
      <button
        aria-label={`${Math.round(view.zoom * 100)} %, ${t("Zoom zurücksetzen", "Reset zoom")}`}
        className="wb-zoom-value"
        onClick={resetZoom}
      >
        {Math.round(view.zoom * 100)} %
      </button>
      <button aria-label={t("Vergrößern", "Zoom in")} onClick={() => zoomAt(1.2)}>
        <Plus size={16} />
      </button>
    </>
  );
  const actionsToggle = (
    <button
      ref={actionsButton}
      className={`wb-actions-toggle${actionsOpen ? " active" : ""}`}
      aria-label={t("Ansicht und Aktionen", "View and actions")}
      title={t("Ansicht und Aktionen", "View and actions")}
      aria-haspopup="dialog"
      aria-expanded={actionsOpen}
      onClick={() => {
        const open = !actionsOpen;
        closePopovers();
        setActionsOpen(open);
      }}
    >
      <DotsThree size={18} weight="bold" />
    </button>
  );
  // An entry of the tool sheet or the actions menu: symbol and name.
  const menuButton = (a: BoardAction, close: () => void) => (
    <button
      key={a.key}
      className={a.active ? "active" : undefined}
      aria-pressed={a.pressed}
      aria-label={a.label}
      title={a.title}
      onClick={() => {
        if (!a.keepOpen) close();
        a.run();
      }}
    >
      {a.icon}
      <span>{a.label}</span>
    </button>
  );
  const closeMore = () => setMoreOpen(false);
  // The tools sheet goes away with a swipe down as well.
  const [moreSheet, setMoreSheet] = useState<HTMLDivElement | null>(null);
  useSheetDrag(moreSheet, moreOpen, { onDismiss: closeMore });
  const closeActions = () => {
    setActionsOpen(false);
    // Not lost with the chosen entry; what the entry opens takes it from here.
    actionsButton.current?.focus({ preventScroll: true });
  };
  const closePopovers = () => {
    setMoreOpen(false);
    setActionsOpen(false);
    setPlusOpen(false);
    setModerationOpen(false);
    // One popover at a time: a menu opening closes a tool's setup panel
    // (the tool itself keeps running).
    setToolPanel(null);
  };
  // The "+" panel and the phone sheet: a search field, then the sections.
  // Enter takes the first match. A pick closes the panel and gives the
  // keyboard back to the board (dialogs it opens take it from there).
  const pickPanelItem = (item: PanelItem) => {
    closePopovers();
    container.current?.focus({ preventScroll: true });
    item.run();
  };
  const panelBody = (tiles: boolean) => (
    <>
      <div className="wb-plus-search">
        <MagnifyingGlass size={16} aria-hidden />
        <input
          type="search"
          value={plusQuery}
          // Phones: no keyboard over the sheet until someone wants to type.
          autoFocus={!layout.dock}
          placeholder={t("Suchen …", "Search …")}
          aria-label={t("Werkzeuge und Einfügen durchsuchen", "Search tools and insert options")}
          onChange={(e) => setPlusQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const first = panelShown[0]?.items[0];
            if (first) pickPanelItem(first);
          }}
        />
      </div>
      {panelShown.map((s) => (
        <section key={s.key} aria-label={s.title}>
          <h2>{s.title}</h2>
          <div className={tiles ? "wb-sheet-grid" : "wb-plus-grid"}>
            {s.items.map((a) => (
              <button
                key={a.key}
                className={a.active ? "active" : undefined}
                aria-pressed={a.pressed}
                aria-label={tiles ? a.label : undefined}
                title={a.title}
                onClick={() => pickPanelItem(a)}
              >
                {a.icon}
                {/* A line may break after a slash ("Mermaid/PlantUML"). */}
                <span>{tiles ? a.label.replace(/\//g, "/​") : a.label}</span>
                {!tiles && a.shortcut && <kbd aria-hidden>{a.shortcut}</kbd>}
              </button>
            ))}
          </div>
        </section>
      ))}
      {!panelShown.length && <p className="wb-plus-empty">{t("Nichts gefunden.", "Nothing found.")}</p>}
    </>
  );
  const plusToggle = panelSections.length > 0 && (
    <button
      ref={plusButton}
      className={`wb-plus-toggle${plusOpen || panelTool ? " active" : ""}`}
      aria-label={t("Einfügen und mehr", "Insert and more")}
      title={panelTool ? panelTool.title : t("Einfügen, Vorlagen und KI", "Insert, templates and AI")}
      aria-haspopup="dialog"
      aria-expanded={plusOpen}
      onClick={() => {
        const open = !plusOpen;
        closePopovers();
        setMenuFor(null);
        setPlusOpen(open);
      }}
    >
      {panelTool ? panelTool.icon : <Plus size={18} weight="bold" />}
    </button>
  );
  // Moderation: vote, timer, private mode, estimating, gathering, follow me
  // – one button top right instead of a row in the tool rail.
  const moderationToggle = meetingActions.length > 0 && (
    <button
      ref={moderationButton}
      className={`wb-moderation-toggle${moderationOpen || moderationActive ? " active" : ""}`}
      aria-label={t("Moderation", "Facilitation")}
      title={t("Moderation: Abstimmung, Timer, privater Modus, Schätzen, Alle zu mir holen", "Facilitation: vote, timer, private mode, estimate, bring everyone here")}
      aria-haspopup="dialog"
      aria-expanded={moderationOpen}
      onClick={() => {
        const open = !moderationOpen;
        closePopovers();
        setModerationOpen(open);
      }}
    >
      <ChalkboardTeacher size={18} />
      <span>{t("Moderation", "Facilitation")}</span>
      {moderationActive && <i className="wb-live-dot" aria-hidden />}
    </button>
  );
  // The menu takes the keyboard when it opens; so do the view and actions,
  // which stand before their button in the document.
  useEffect(() => {
    if (moderationMenu) container.current?.querySelector<HTMLButtonElement>(".wb-moderation > button")?.focus({ preventScroll: true });
  }, [moderationMenu]);
  useEffect(() => {
    if (actionsOpen) container.current?.querySelector<HTMLButtonElement>(".wb-actions button:not(:disabled)")?.focus({ preventScroll: true });
  }, [actionsOpen]);
  // Frame by frame through the board without presenting (bottom bar).
  const goFrame = (step: number) => {
    if (!slides.length) return;
    const next = frameNav < 0 || frameNav >= slides.length ? (step > 0 ? 0 : slides.length - 1) : (frameNav + step + slides.length) % slides.length;
    setFrameNav(next);
    fitToContent([slides[next]]);
  };
  const startPresenting = () => {
    closePopovers();
    showSlide(0);
    container.current?.focus({ preventScroll: true });
  };

  // Records for "Seite verknüpfen" (#1086): the workspace search, only
  // what this person may read (lib/board-record-search.ts).
  const cardRecordUrl = cardOpen && !cardDb && !guest ? boardRecordSearchUrl(workspaceId, cardQuery) : null;
  useEffect(() => {
    if (!cardRecordUrl) {
      setCardRecords([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      api<RecordSearchHit[]>(cardRecordUrl)
        .then((found) => active && setCardRecords(boardRecordHits(found)))
        .catch(() => active && setCardRecords([]));
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cardRecordUrl]);
  const addRecordCard = (databaseId: string, rowId: string) => {
    const at = center();
    let id = "";
    change(() => {
      id = addItem({ type: "card", pageId: databaseId, rowId, x: at.x - 130, y: at.y - 55, w: 260, h: 110, fill: "#e0782c" });
    });
    setSelection(new Set([id]));
    setCardOpen(false);
    setCardDb(null);
  };
  const cardPages = pages
    .filter(
      (p) =>
        p.id !== pageId &&
        p.title
          .toLocaleLowerCase("de")
          .includes(cardQuery.toLocaleLowerCase("de")),
    )
    .slice(0, 60);
  const board = (
    <BoardContext.Provider value={boardApi}>
    <VocabularyPage.Provider value={pageId}>
    <BoardColors value={colors}>
    <div
      ref={container}
      className={`whiteboard${shownDark ? ` ${DARK_CANVAS_CLASS}` : ""}${fullscreen ? " wb-fullscreen" : ""}${layout.dock ? " wb-layout-dock" : ""}${layout.menu ? " wb-layout-menu" : ""}${showCables ? "" : " wb-cables-hidden"}`}
      tabIndex={0}
      role="group"
      aria-label={t("Whiteboard", "Whiteboard")}
      aria-describedby={`${readerId}-help`}
      {...(active ? { role: "application", "aria-activedescendant": `${readerId}-${active.id}` } : {})}
      {...mind.boardProps}
      // Each press and each command key begins an undo step of its own:
      // changes merge (captureTimeout) only within one gesture, a held key
      // or a stretch of typing. An insert, a drag, a lock or a duplicate
      // made right after another is still undone alone.
      onPointerDownCapture={(e) => {
        clicked.current = true;
        if (!mind.keepsStep(e)) undo.stopCapturing();
      }}
      onContextMenu={(e) => (Date.now() - menuKey.current < 600 ? e.preventDefault() : mind.onContextMenu(e))}
      onKeyDownCapture={(e) => {
        const target = e.target as HTMLElement;
        if (!e.repeat && (isUndoSink(target) || (!target.isContentEditable && !/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))) undo.stopCapturing();
      }}
      onKeyDown={onKeyDown}
      onKeyUp={(e) => {
        if (e.key !== " " || fromDialog(e)) return;
        setSpace(false);
        mind.onKeyUp(e);
      }}
      onCopy={onCopy}
      onPaste={onPaste}
      onDragOver={(e) =>
        editable && (e.dataTransfer.types.includes("Files") || e.dataTransfer.types.includes(LIBRARY_DRAG_TYPE) || e.dataTransfer.types.includes(RACK_DRAG_TYPE)) && e.preventDefault()
      }
      onDrop={(e) => {
        if (fromDialog(e)) return;
        if (editable && dropLibraryShape(boardApi, e, toWorld(e.clientX, e.clientY), t)) return;
        if (editable && dropRackItem(boardApi, e, toWorld(e.clientX, e.clientY), t)) return;
        const files = [...e.dataTransfer.files];
        const diagramFile = files.find((f) => DIAGRAM_FILE.test(f.name));
        // Guests: Mermaid/PlantUML text is read here; files are not uploaded.
        if (guest && files.length && !diagramFile) {
          e.preventDefault();
          if (editable) onError(t("Hochladen ist für Gäste nicht möglich.", "Uploading is not available to guests."));
          return;
        }
        if (editable && diagramFile) {
          e.preventDefault();
          void dropDiagramFile(boardApi, diagramFile, t, toWorld(e.clientX, e.clientY));
          return;
        }
        const board =
          files.find((f) => boardFileName(f.name)) ||
          files.find((f) => /\.(xml|svg)$/i.test(f.name));
        if (editable && board) {
          // A drawing (Excalidraw, draw.io; SVGs only when they carry one).
          e.preventDefault();
          const at = toWorld(e.clientX, e.clientY);
          void (async () => {
            if (!boardFileName(board.name) && !/mxfile|mxGraphModel/.test(await board.slice(0, 1_000_000).text()))
              return board.type.startsWith("image/") ? addImage(board, at) : undefined;
            await importBoardFile(board, at);
          })();
          return;
        }
        const pdf = files.find((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
        if (editable && pdf) {
          e.preventDefault();
          void extras.addPdf(pdf, toWorld(e.clientX, e.clientY));
          return;
        }
        const file = files.find((f) => f.type.startsWith("image/"));
        if (!editable || !file) return;
        e.preventDefault();
        void addImage(file, toWorld(e.clientX, e.clientY));
      }}
    >
      {systemUndo.element}
      <p id={`${readerId}-help`} hidden>
        {t(
          `${modKey} mit einer Pfeiltaste wählt ein Element, Enter öffnet es, Umschalt+F10 führt zu seinen Werkzeugen. Escape hebt die Auswahl auf, dann führt Tab weiter.`,
          `${modKey} with an arrow key selects an element, Enter opens it, Shift+F10 leads to its tools. Escape clears the selection, then Tab moves on.`,
        )}
      </p>
      <svg
        ref={svg}
        className={panning ? "wb-canvas wb-panning" : "wb-canvas"}
        style={{ cursor: cursorStyle }}
        onPointerDownCapture={onDownCapture}
        onClick={extras.onClick}
        onPointerDown={onBackgroundDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => {
          queueCursor(null);
          setHover(null);
          setStartHint(null);
          deviceCard.hover(null);
        }}
        onDoubleClick={onDoubleClick}
      >
        <WhiteboardDefs />
        <BoardGrid view={view} />
        <g
          data-world
          transform={`scale(${view.zoom}) translate(${-view.x} ${-view.y})`}
        >
          {[...frames, ...others]
            .filter((item) => (showComments && commentsShown) || item.type !== "comment")
            .map((item) => (
              // Lines of mind maps are drawn only: never hit or selected.
              <g
                key={item.id}
                data-item={isMindLine(item) ? undefined : item.id}
                className={`wb-item wb-${item.type}${isMindLine(item) ? " wb-mind-line" : ""}${selection.has(item.id) ? " selected" : ""}${item.locked ? " locked" : ""}${extras.itemClass(item)}${rackItemClass(item)}${mind.itemClass(item)}`}
                onPointerDown={isMindLine(item) ? undefined : (e) => onItemDown(e, item)}
                {...readerProps(item)}
                {...mind.itemProps(item)}
              >
                <WhiteboardShape
                  item={item}
                  items={byId}
                  pages={cardPagesShown}
                  editing={editing === item.id ? "" : undefined}
                  cards={rowCards}
                  deviceCards
                  fullCards={cardView}
                />
              </g>
            ))}
          <PrototypeBadges items={items} zoom={view.zoom} />
          {mind.world}
          {facilitation.world}
          <RackWorld board={boardApi} />
          {selectionBox && !mind.dragging && (
            <rect
              data-ui
              className="wb-selection"
              transform={turnSelection}
              x={selectionBox.x - 4 / view.zoom}
              y={selectionBox.y - 4 / view.zoom}
              width={selectionBox.w + 8 / view.zoom}
              height={selectionBox.h + 8 / view.zoom}
              strokeWidth={1.5 / view.zoom}
            />
          )}
          {editable &&
            single &&
            !single.locked &&
            !isMindTopic(single) &&
            single.type !== "connector" &&
            single.type !== "pen" &&
            single.type !== "comment" &&
            !editing && (
              <g data-ui transform={turnSelection}>
                {single.type === "rack" || single.type === "device" ? (
                  // Racks and devices: only their height changes (in units).
                  <>
                    {handle(single, "n", single.x + single.w / 2, single.y)}
                    {handle(single, "s", single.x + single.w / 2, single.y + single.h)}
                  </>
                ) : folding.folded(single.id) ? (
                  // A collapsed frame keeps its height: only its width changes (#455).
                  <>
                    {handle(single, "w", single.x, single.y + single.h / 2)}
                    {handle(single, "e", single.x + single.w, single.y + single.h / 2)}
                  </>
                ) : (
                <>
                {handle(single, "nw", single.x, single.y)}
                {handle(single, "ne", single.x + single.w, single.y)}
                {handle(single, "sw", single.x, single.y + single.h)}
                {handle(single, "se", single.x + single.w, single.y + single.h)}
                {!keepsRatio(single) && (
                    <>
                      {handle(single, "n", single.x + single.w / 2, single.y)}
                      {handle(
                        single,
                        "s",
                        single.x + single.w / 2,
                        single.y + single.h,
                      )}
                      {handle(single, "w", single.x, single.y + single.h / 2)}
                      {handle(
                        single,
                        "e",
                        single.x + single.w,
                        single.y + single.h / 2,
                      )}
                    </>
                  )}
                </>
                )}
                {single.type !== "frame" && single.type !== "rack" && single.type !== "device" && (
                  // Beside the top right corner where the arrow handles
                  // take the middle above (#942).
                  <circle
                    className="wb-handle wb-rotate"
                    cx={connectHandles ? single.x + single.w + 20 / view.zoom : single.x + single.w / 2}
                    cy={single.y - (connectHandles ? 20 : 28) / view.zoom}
                    r={6 / view.zoom}
                    onPointerDown={(e) => onHandleDown(e, single, "rotate")}
                  >
                    <title>{t("Drehen", "Rotate")}</title>
                  </circle>
                )}
              </g>
            )}
          {connectHandles && single && !linkDraft && !connectPicker && (
            <ConnectHandles item={single} zoom={view.zoom} onDown={(e, side) => onLinkDown(e, single, side)} />
          )}
          {/* The line from an arrow handle (#942): to the pointer, or to the
              point it will take on the element under it. */}
          {(linkDraft || connectPicker) &&
            (() => {
              const draft = linkDraft || { ...connectPicker!, to: connectPicker!.at, target: undefined, anchor: undefined };
              const source = byId.get(draft.source);
              if (!source) return null;
              const from = anchorPoint(source, sideMidpoint(draft.side));
              const target = draft.target ? byId.get(draft.target) : undefined;
              const at = target ? anchorPoint(target, draft.anchor ?? sideMidpoint(facingSide(target, from))) : draft.to;
              return (
                <>
                  <ConnectPreview from={from} to={at} zoom={view.zoom} />
                  {target && (
                    <g data-ui className="wb-connect-target" data-connect-target={target.id} data-connect-fixed="" pointerEvents="none">
                      <path
                        className="wb-connect-outline"
                        d={shapePath(target.type === "shape" ? target.shape : "rectangle", target.w, target.h)}
                        transform={`translate(${target.x} ${target.y})${target.rotation ? ` rotate(${target.rotation} ${target.w / 2} ${target.h / 2})` : ""}`}
                        fill="none"
                        strokeWidth={2 / view.zoom}
                      />
                      <circle className="wb-connect-anchor fixed" cx={at.x} cy={at.y} r={5 / view.zoom} strokeWidth={2 / view.zoom} />
                    </g>
                  )}
                </>
              );
            })()}
          {editable &&
            single?.type === "connector" &&
            !single.locked &&
            (() => {
              const { a, b } = connectorGeometry(single, byId);
              return (
                <g data-ui>
                  {handle(single, "from", a.x, a.y)}
                  {handle(single, "to", b.x, b.y)}
                </g>
              );
            })()}
          {hover && (tool === "pen" || tool === "eraser") && (
            <circle
              data-ui
              className={`wb-pen-hover${tool === "eraser" ? " eraser" : ""}`}
              cx={hover.x}
              cy={hover.y}
              r={tool === "eraser" ? 8 / view.zoom : Math.max(1.5, penWidth * 0.8)}
              fill={tool === "eraser" ? "none" : colors.ink(penColor)}
              strokeWidth={1 / view.zoom}
            />
          )}
          {marquee && (
            <rect
              data-ui
              className="wb-marquee"
              x={Math.min(marquee.a.x, marquee.b.x)}
              y={Math.min(marquee.a.y, marquee.b.y)}
              width={Math.abs(marquee.a.x - marquee.b.x)}
              height={Math.abs(marquee.a.y - marquee.b.y)}
              strokeWidth={1 / view.zoom}
            />
          )}
          {guides.map((g, i) => (
            <line
              key={`guide-${i}`}
              data-ui
              className="wb-guide"
              x1={g.axis === "x" ? g.at : g.from}
              x2={g.axis === "x" ? g.at : g.to}
              y1={g.axis === "y" ? g.at : g.from}
              y2={g.axis === "y" ? g.at : g.to}
              strokeWidth={1 / view.zoom}
            />
          ))}
          {/* While a connector end is drawn (#942): the element it will
              attach to, and the point on its outline (or port) it will take. */}
          {connectTarget &&
            (() => {
              const target = byId.get(connectTarget.target),
                line = byId.get(connectTarget.connector);
              if (!target || line?.type !== "connector") return null;
              const { a, b } = connectorGeometry(line, byId);
              return <ConnectTarget target={target} end={line[connectTarget.end]} at={connectTarget.end === "from" ? a : b} zoom={view.zoom} />;
            })()}
          {/* With the connector tool, before pressing (#942): the same
              marks for where the start would attach. */}
          {startHint &&
            !connectTarget &&
            editable &&
            tool === "connector" &&
            (() => {
              const target = startHint.id ? byId.get(startHint.id) : undefined;
              if (!target) return null;
              return <ConnectTarget target={target} end={startHint} at={connectorPoint(startHint, byId)} zoom={view.zoom} start />;
            })()}
          {[...trails].map(([key, points]) => {
            if (!points.length) return null;
            const now = Date.now();
            const last = points[points.length - 1];
            return (
              <g key={`trail-${key}`} data-ui className="wb-laser" pointerEvents="none">
                {points.slice(1).map((q, i) => (
                  <line
                    key={i}
                    x1={points[i].x}
                    y1={points[i].y}
                    x2={q.x}
                    y2={q.y}
                    strokeWidth={(6 * (1 - (now - q.t) / 700)) / view.zoom + 0.5 / view.zoom}
                    opacity={Math.max(0, 1 - (now - q.t) / 700)}
                  />
                ))}
                <circle cx={last.x} cy={last.y} r={6 / view.zoom} opacity={Math.max(0.2, 1 - (now - last.t) / 700)} />
              </g>
            );
          })}
          {extras.worldLayer}
        </g>
      </svg>
      {presence.filter((p) => !breakout?.away.has(p.user_id)).map((p) => {
        const s = toScreen(p);
        const box = svg.current?.getBoundingClientRect();
        const w = box?.width || 0,
          h = box?.height || 0;
        const inside = !box || (s.x >= 0 && s.y >= 0 && s.x <= w && s.y <= h);
        if (inside)
          return (
            <div
              key={p.user_id}
              className="wb-cursor"
              style={{
                transform: `translate(${s.x}px, ${s.y}px)`,
                color: colorFor(p.user_id),
              }}
            >
              <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M1 1 L6 15 L8 9 L14 7 Z"
                  fill="currentColor"
                  stroke="#fff"
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                />
              </svg>
              <span style={{ background: colorFor(p.user_id) }}>{p.name}</span>
            </div>
          );
        // Someone working elsewhere on the board: a marker at the edge
        // pointing their way; clicking brings them into view.
        const cx = Math.min(Math.max(s.x, 16), w - 16),
          cy = Math.min(Math.max(s.y, 16), h - 16);
        const angle = (Math.atan2(s.y - cy, s.x - cx) * 180) / Math.PI;
        return (
          <button
            key={p.user_id}
            type="button"
            className="wb-cursor-edge"
            title={t(`Zu ${p.name} springen`, `Jump to ${p.name}`)}
            aria-label={t(`Zu ${p.name} springen`, `Jump to ${p.name}`)}
            style={{
              left: cx,
              top: cy,
              background: colorFor(p.user_id),
            }}
            onClick={() =>
              moveCamera({
                ...view,
                x: p.x - w / 2 / view.zoom,
                y: p.y - h / 2 / view.zoom,
              })
            }
          >
            <i style={{ transform: `rotate(${angle}deg)` }} aria-hidden="true">
              ➜
            </i>
            {p.name}
          </button>
        );
      })}
      {editor}
      {mind.chrome}
      {cellEdit &&
        (() => {
          const item = byId.get(cellEdit.id);
          if (!item) return null;
          const cells = item.cells?.length ? item.cells : [[""]];
          const cols = Math.max(1, ...cells.map((r) => r.length));
          const cw = item.w / cols,
            ch = item.h / cells.length;
          const s = toScreen({
            x: item.x + cellEdit.c * cw,
            y: item.y + cellEdit.r * ch,
          });
          const move = (r: number, c: number) => {
            if (r < 0 || c < 0) return;
            if (r >= cells.length) {
              resizeTable(item, 1, 0);
            }
            setCellEdit({ id: item.id, r, c: Math.min(c, cols - 1) });
          };
          return (
            <textarea
              key={`${cellEdit.r}:${cellEdit.c}`}
              className="wb-editor wb-cell-editor"
              aria-label={t(`Zelle ${cellEdit.r + 1}/${cellEdit.c + 1}`, `Cell ${cellEdit.r + 1}/${cellEdit.c + 1}`)}
              autoFocus
              style={{
                left: s.x,
                top: s.y,
                width: cw * view.zoom,
                height: ch * view.zoom,
                fontSize: (item.fontSize || 14) * view.zoom,
                padding: `${4 * view.zoom}px ${8 * view.zoom}px`,
              }}
              defaultValue={cells[cellEdit.r]?.[cellEdit.c] || ""}
              onChange={(e) =>
                setCell(item.id, cellEdit.r, cellEdit.c, e.target.value)
              }
              onBlur={(e) => {
                const field = e.currentTarget;
                if (stillWriting()) requestAnimationFrame(() => field.focus({ preventScroll: true }));
                else setCellEdit(null);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  e.preventDefault();
                  setCellEdit(null);
                  container.current?.focus({ preventScroll: true });
                } else if (e.key === "Tab") {
                  e.preventDefault();
                  const last = cellEdit.c >= cols - 1;
                  if (e.shiftKey)
                    move(
                      cellEdit.c ? cellEdit.r : cellEdit.r - 1,
                      cellEdit.c ? cellEdit.c - 1 : cols - 1,
                    );
                  else
                    move(
                      last ? cellEdit.r + 1 : cellEdit.r,
                      last ? 0 : cellEdit.c + 1,
                    );
                } else if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  move(cellEdit.r + 1, cellEdit.c);
                }
              }}
            />
          );
        })()}
      {connectPicker &&
        (() => {
          const source = byId.get(connectPicker.source);
          if (!source) return null;
          const rect = container.current?.getBoundingClientRect();
          const label = (choice: ConnectChoice) => {
            if (choice === "sticky") return t("Notizzettel", "Sticky note");
            const shape = choice.startsWith("lib:") ? libraryShapes.find((s) => s.id === choice.slice(4))?.name : shapeNames[choice.slice(6) as ShapeKind];
            return shape ? t(...shape) : choice;
          };
          return (
            <ConnectPicker
              choices={pickerChoices(source, recentChoices.current.filter(validChoice))}
              at={toScreen(connectPicker.at)}
              bounds={{ width: rect?.width || 400, height: rect?.height || 400 }}
              label={label}
              trigger={container}
              onClose={() => setConnectPicker(null)}
              onPick={(choice) => {
                setConnectPicker(null);
                createConnected(connectPicker.source, connectPicker.side, choice, connectPicker.at);
              }}
            />
          );
        })()}
      {commentOpen &&
        commentsShown &&
        (() => {
          const item = byId.get(commentOpen);
          if (!item) return null;
          const s = toScreen({ x: item.x + item.w, y: item.y });
          const rect = container.current?.getBoundingClientRect();
          return (
            <BoardCommentPopover
              key={item.id}
              item={item}
              pageId={pageId}
              userId={userId}
              editable={editable}
              guest={!!guest}
              anchor={s}
              bounds={{ width: rect?.width || 400, height: rect?.height || 400 }}
              actions={{
                send: (text, content) => addMessage(item.id, text, content),
                edit: (messageId, text, content) => editMessage(item.id, messageId, text, content),
                removeMessage: (messageId) => deleteMessage(item.id, messageId),
                resolve: () => change(() => setProps(item.id, { resolved: !item.resolved })),
                remove: () => void removeComment(item.id),
                setColor: (color) => change(() => setProps(item.id, { commentColor: color })),
                close: closeComment,
                flush: flushBoard,
              }}
            />
          );
        })()}
      {commentsShown && <BoardCommentHover svg={svg} byId={byId} pageId={pageId} guest={!!guest} openId={commentOpen} onOpen={setCommentOpen} />}
      {(meta.voting?.active ||
        items.some((i) => i.votes && Object.keys(i.votes).length)) &&
        items
          .filter((i) =>
            [
              "sticky",
              "shape",
              "card",
              "text",
              "image",
              "table",
              "emoji",
            ].includes(i.type),
          )
          .map((item) => {
            const hiddenVote = !!(meta.voting?.active && meta.voting.hidden);
            const mineOnly = !!item.votes?.[userId];
            const count = hiddenVote ? (mineOnly ? 1 : 0) : Object.keys(item.votes || {}).length;
            if (!meta.voting?.active && !count) return null;
            const s = toScreen({ x: item.x + item.w, y: item.y });
            const mine = !!item.votes?.[userId];
            return (
              <button
                key={`vote-${item.id}`}
                className={`wb-vote${mine ? " mine" : ""}`}
                style={{ left: s.x - 18, top: s.y - 14 }}
                aria-label={t(`Stimme für ${votedName(item)}: ${count}`, `Votes for ${votedName(item)}: ${count}`)}
                aria-pressed={mine}
                disabled={!meta.voting?.active || !editable}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => toggleVote(item.id)}
              >
                <ThumbsUp size={12} weight={mine ? "fill" : "regular"} />{" "}
                {count}
              </button>
            );
          })}
      {items
        .filter((i) => i.stamps && Object.keys(i.stamps).length && (showComments || true))
        .map((item) => {
          const counts = new Map<string, number>();
          for (const emoji of Object.values(item.stamps || {})) counts.set(emoji, (counts.get(emoji) || 0) + 1);
          const s = toScreen({ x: item.x, y: item.y + item.h });
          const mine = item.stamps?.[userId];
          return (
            <div
              key={`stamps-${item.id}`}
              className="wb-stamps"
              style={{ left: s.x + 4, top: s.y - 14 }}
              aria-label={t(`Stempel: ${[...counts].map(([e, n]) => `${e} ${n}`).join(", ")}`, `Stamps: ${[...counts].map(([e, n]) => `${e} ${n}`).join(", ")}`)}
            >
              {[...counts].map(([emoji, n]) => (
                <span key={emoji} className={emoji === mine ? "mine" : ""}>
                  {emoji}
                  {n > 1 && <small>{n}</small>}
                </span>
              ))}
            </div>
          );
        })}
      {/* What runs for everyone – "Folge mir", the timer, private mode and
          notices – in one column at the top, one below the other. */}
      <div className="wb-running" onPointerDown={(e) => e.stopPropagation()}>
        {breakout && breakout.room > 0 && (
          <div className="wb-presenting" role="status">
            <UsersThree size={16} />
            <span>
              {t(`Du bist in Raum ${breakout.room}`, `You are in room ${breakout.room}`)}
              {!editable && ` · ${t("Hier kannst du nur zusehen", "You can only watch here")}`}
            </span>
            {frameReady && (
              <button type="button" onClick={() => toBreakoutFrame()}>
                {t("Zum Rahmen", "To the frame")}
              </button>
            )}
          </div>
        )}
        {presenter && (
          <div className="wb-presenting" role="status" onPointerDown={(e) => e.stopPropagation()}>
            <UsersThree size={16} />
            {amPresenter ? (
              <>
                <span>{t("Alle folgen dir", "Everyone follows you")}</span>
                <button type="button" onClick={() => setMetaValue("presenter", undefined)}>
                  {t("Beenden", "Stop")}
                </button>
              </>
            ) : following ? (
              <>
                <span>{t("Du folgst", "You follow")}{" "}{presenter.name}</span>
                <button type="button" onClick={() => setFollowing(false)}>
                  {t("Nicht mehr folgen", "Unfollow")}
                </button>
              </>
            ) : (
              <>
                <span>{presenter.name} {t("präsentiert", "is presenting")}</span>
                <button type="button" onClick={() => setFollowing(true)}>
                  {t("Folgen", "Follow")}
                </button>
                {editable && !presenterCursor && (
                  <button type="button" onClick={() => setMetaValue("presenter", undefined)}>
                    {t("Beenden", "Stop")}
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {timer && (
          <div
            className={`wb-timer${remaining === 0 ? " done" : ""}`}
            role="timer"
            aria-label={t("Timer", "Timer")}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <Timer size={16} />
            <strong>
              {remaining === 0 ? t("Zeit abgelaufen", "Time is up") : clock(remaining)}
            </strong>
            {facilitation.timerControls}
            {editable && (
              <>
                {timer.endsAt && remaining > 0 ? (
                  <button
                    onClick={() =>
                      setMetaValue("timer", { ...timer, endsAt: null, remaining })
                    }
                  >
                    {t("Pause", "Pause")}
                  </button>
                ) : remaining > 0 ? (
                  <button
                    onClick={() =>
                      setMetaValue("timer", {
                        ...timer,
                        endsAt: Date.now() + remaining,
                      })
                    }
                  >
                    {t("Weiter", "Resume")}
                  </button>
                ) : null}
                <button
                  onClick={() =>
                    setMetaValue(
                      "timer",
                      timer.endsAt
                        ? {
                            ...timer,
                            endsAt: Math.max(Date.now(), timer.endsAt) + 60000,
                          }
                        : { ...timer, remaining: remaining + 60000 },
                    )
                  }
                >
                  {t("+1 Min", "+1 min")}
                </button>
                <button
                  aria-label={t("Timer beenden", "Stop timer")}
                  onClick={() => setMetaValue("timer", undefined)}
                >
                  <X size={14} />
                </button>
              </>
            )}
          </div>
        )}
        {facilitation.banners}
      </div>
      {facilitation.overlay}
      {toolPanel === "vote" && editable && (
        <BoardPanel label={t("Abstimmung", "Vote||noun")} onClose={() => setToolPanel(null)}>
          {meta.voting?.active ? (
            <>
              <p>
                {t("Du hast noch", "You have")}{" "}{Math.max(0, meta.voting.max - myVotes)} {t("von", "of")}{" "}
                {meta.voting.max} {t("Stimmen. Wähle 👍 an Zetteln, Formen oder Karten.", "votes left. Choose 👍 on notes, shapes or cards.")}
              </p>
              <button
                className="button"
                onClick={() =>
                  setMetaValue("voting", { ...meta.voting, active: false })
                }
              >
                {t("Abstimmung beenden", "End vote")}
              </button>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const max =
                  Number(
                    (
                      e.currentTarget.elements.namedItem(
                        "max",
                      ) as HTMLSelectElement
                    ).value,
                  ) || 3;
                const hidden = (e.currentTarget.elements.namedItem("hidden") as HTMLInputElement).checked;
                setMetaValue("voting", { active: true, max, hidden });
                // Votes are cast on the board, which the sheet covers.
                if (phoneSheet) setToolPanel(null);
              }}
            >
              <label>
                {t("Stimmen pro Person", "Votes per person")}
                <Select
                  name="max"
                  defaultValue="3"
                  aria-label={t("Stimmen pro Person", "Votes per person")}
                >
                  {[1, 2, 3, 5, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="wb-check">
                <input type="checkbox" name="hidden" />
                {t("Verdeckt abstimmen – Zahlen erst nach dem Ende", "Hidden vote – counts only after the end")}
              </label>
              <button className="button primary">{t("Abstimmung starten", "Start vote")}</button>
            </form>
          )}
          {meta.voting?.active && meta.voting.hidden ? (
            <p className="muted">{t("Verdeckte Abstimmung: Das Ergebnis erscheint, sobald sie beendet ist.", "Hidden vote: the result appears once it has ended.")}</p>
          ) : items.some((i) => i.votes && Object.keys(i.votes).length) && (
            <>
              <ol className="wb-results" aria-label={t("Ergebnis", "Result")}>
                {items
                  .filter((i) => i.votes && Object.keys(i.votes).length)
                  .sort(
                    (a, b) =>
                      Object.keys(b.votes!).length -
                      Object.keys(a.votes!).length,
                  )
                  .slice(0, 8)
                  .map((i) => (
                    <li key={i.id}>
                      <span>
                        {i.text ||
                          i.emoji ||
                          (i.type === "card"
                            ? pages.find((p) => p.id === i.pageId)?.title
                            : "") ||
                          t("Element", "Element")}
                      </span>
                      <strong>{Object.keys(i.votes!).length}</strong>
                    </li>
                  ))}
              </ol>
              <button className="text-button" onClick={resetVotes}>
                {t("Stimmen zurücksetzen", "Reset votes")}
              </button>
            </>
          )}
        </BoardPanel>
      )}
      {toolPanel === "timer" && editable && (
        <BoardPanel label={t("Timer einstellen", "Set timer")} heading={t("Timer", "Timer")} onClose={() => setToolPanel(null)}>
          <div className="wb-timer-presets">
            {[1, 3, 5, 10, 15].map((m) => (
              <button
                key={m}
                className="button"
                onClick={() => {
                  startTimer(m * 60000);
                  setToolPanel(null);
                }}
              >
                {m} {t("Min", "min")}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const minutes = Number(
                (
                  e.currentTarget.elements.namedItem(
                    "minutes",
                  ) as HTMLInputElement
                ).value,
              );
              if (minutes > 0 && minutes <= 180) {
                startTimer(Math.round(minutes * 60000));
                setToolPanel(null);
              }
            }}
          >
            <label>
              {t("Minuten", "Minutes")}
              <input
                name="minutes"
                type="number"
                min={0.5}
                max={180}
                step={0.5}
                defaultValue={5}
                aria-label={t("Minuten", "Minutes")}
              />
            </label>
            {facilitation.timerSettings}
            <button className="button primary">{t("Starten", "Start||action")}</button>
          </form>
        </BoardPanel>
      )}
      {stylePanel}
      {extras.overlays}
      {elementDialog && (
        <ElementDialogs
          board={boardApi}
          dialog={elementDialog}
          card={cardTitle}
          comments={showComments && commentsShown}
          onClose={() => setElementDialog(null)}
          returnFocus={() => container.current?.focus({ preventScroll: true })}
        />
      )}
      <div
        className={`wb-toolbar${layout.dock ? " wb-dock" : ""}`}
        role="toolbar"
        aria-label={t("Werkzeuge", "Tools")}
        aria-orientation={layout.dock ? "horizontal" : "vertical"}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {layout.dock ? (
          <>
            {dockKeys.map(railButton)}
            {panelSections.length > 0 && (
              <button
                ref={moreButton}
                className={`wb-more${moreOpen || panelTool ? " active" : ""}`}
                aria-label={t("Weitere Werkzeuge", "More tools")}
                title={panelTool ? panelTool.label : t("Weitere Werkzeuge", "More tools")}
                aria-haspopup="dialog"
                aria-expanded={moreOpen}
                onClick={() => {
                  const open = !moreOpen;
                  closePopovers();
                  setMenuFor(null);
                  setMoreOpen(open);
                }}
              >
                {panelTool ? panelTool.icon : <DotsNine size={18} weight="bold" />}
              </button>
            )}
          </>
        ) : (
          <>
            {railKeys.slice(0, 2).map(railButton)}
            {railKeys.length > 2 && <span className="wb-sep" />}
            {railKeys.slice(2).map(railButton)}
            {plusToggle && (
              <>
                <span className="wb-sep" />
                {plusToggle}
              </>
            )}
          </>
        )}
        <input
          ref={fileInput}
          type="file"
          hidden
          accept="image/*"
          aria-label={t("Bild für das Whiteboard", "Image for the whiteboard")}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void addImage(f);
          }}
        />
        {/* The import picker lives here: the panel that starts it closes
            while the file dialog is open. */}
        {editable && (
          <input
            ref={importInput}
            type="file"
            hidden
            accept=".excalidraw,.drawio,.xml,.svg,.json,application/json,.mmd,.mermaid,.puml,.plantuml"
            aria-label={t("Excalidraw- oder draw.io-Datei importieren", "Import an Excalidraw or draw.io file")}
            onChange={importFile}
          />
        )}
      </div>
      {!layout.dock && plusOpen && (
        <div
          className="wb-plus"
          role="dialog"
          aria-label={t("Einfügen und mehr", "Insert and more")}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {panelBody(false)}
        </div>
      )}
      {!layout.dock && moderationToggle && (
        <div className="wb-top-end" onPointerDown={(e) => e.stopPropagation()}>
          {moderationToggle}
        </div>
      )}
      {moderationMenu && (
        <div
          className="wb-actions wb-moderation"
          role="dialog"
          aria-label={t("Moderation", "Facilitation")}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {meetingActions.map((a) => menuButton(a, () => setModerationOpen(false)))}
        </div>
      )}
      {layout.dock && editable && (
        <div
          className="wb-corner wb-corner-start"
          role="toolbar"
          aria-label={t("Rückgängig und Wiederholen", "Undo and redo")}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {undoButtons}
        </div>
      )}
      {layout.dock && (
        <div className="wb-corner wb-corner-end" onPointerDown={(e) => e.stopPropagation()}>
          {moderationToggle}
          {actionsToggle}
        </div>
      )}
      {layout.dock && moreOpen && (
        <div
          ref={setMoreSheet}
          className="wb-sheet"
          role="dialog"
          aria-label={t("Weitere Werkzeuge", "More tools")}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <SheetHeader
            title={t("Weitere Werkzeuge", "More tools")}
            onClose={() => {
              closeMore();
              moreButton.current?.focus({ preventScroll: true });
            }}
          />
          {panelBody(true)}
        </div>
      )}
      {actionsOpen && (
        <div
          className="wb-actions"
          role="dialog"
          aria-label={t("Ansicht und Aktionen", "View and actions")}
          onPointerDown={(e) => e.stopPropagation()}
          ref={fitActionsMenu}
        >
          {layout.dock && (
            <div className="wb-actions-zoom">
              <span className={`wb-status${refusedSave ? " wb-status-failed" : ""}`} aria-live="polite">
                {/* Nothing to save for whoever may only look ("Nur lesen" in the top bar). */}
                {editable && statusLabel(status)}
              </span>
              {zoomButtons}
            </div>
          )}
          {viewActions.map((a) => menuButton(a, closeActions))}
          <span className="wb-actions-sep" />
          {exportActions.map((a) => menuButton(a, closeActions))}
        </div>
      )}
      {editable && tool === "shape" && toolMenu && (
        <div
          ref={shapeMenu.ref}
          className="wb-shape-menu"
          role="menu"
          aria-label={t("Formen", "Shapes")}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={shapeMenu.onKeyDown}
        >
          {shapeKinds.map((k) => (
            <button
              key={k}
              role="menuitemradio"
              aria-checked={shapeKind === k}
              className={shapeKind === k ? "active" : ""}
              title={t(...shapeNames[k])}
              aria-label={t(...shapeNames[k])}
              onClick={() => {
                setShapeKind(k);
                setMenuFor(null);
              }}
            >
              <svg width="22" height="22" viewBox="-2 -2 28 28">
                <path
                  d={shapePath(k, 24, 24)}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
              </svg>
            </button>
          ))}
          <button
            role="menuitem"
            title={t("Formenbibliothek", "Shape library")}
            aria-label={t("Weitere Formen …", "More shapes …")}
            onClick={() => {
              setMenuFor(null);
              setTool("select");
              setDiagram({ kind: "library" });
            }}
          >
            <Books size={20} />
          </button>
        </div>
      )}
      {editable && tool === "sticky" && toolMenu && (
        <div
          className="wb-shape-menu"
          role="group"
          aria-label={t("Zettelfarbe", "Note colour")}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {stickyColors.map((c) => (
            <button
              key={c}
              className={`wb-swatch${stickyColor === c ? " active" : ""}`}
              style={{ background: c }}
              aria-label={t(`Zettelfarbe ${colorName(c, t)}`, `Note colour ${colorName(c, t)}`)}
              aria-pressed={stickyColor === c}
              onClick={() => setStickyColor(c)}
            />
          ))}
          <BoardColorPicker inline label={t("Eigene Zettelfarbe", "Custom note colour")} value={stickyColor} presets={stickyColors} onPick={(c) => setStickyColor(c)} />
        </div>
      )}
      {editable && tool === "stamp" && toolMenu && (
        <div className="wb-shape-menu" role="group" aria-label={t("Stempel wählen", "Choose stamp")} onPointerDown={(e) => e.stopPropagation()}>
          {stampChoices.map((c) => (
            <button
              key={c}
              className={`wb-stamp-choice${stamp === c ? " active" : ""}`}
              aria-label={t(`Stempel ${c}`, `Stamp ${c}`)}
              aria-pressed={stamp === c}
              onClick={() => setStamp(c)}
            >
              {c}
            </button>
          ))}
          <span className="wb-menu-hint">{t("Elemente wählen", "Choose elements")}</span>
        </div>
      )}
      {editable && tool === "pen" && toolMenu && (
        <div className="wb-shape-menu wb-pen-menu" role="group" aria-label={t("Stift", "Pen")} onPointerDown={(e) => e.stopPropagation()}>
          {drawSwitch}
          {/* Pen or highlighter, colour, width and opacity (#455). */}
          <PenOptions
            settings={penSettings}
            onChange={(next) => {
              setPenSettings(next);
              savePenSettings(next);
            }}
          />
          <label className="wb-check">
            <input
              type="checkbox"
              checked={recognize}
              onChange={(e) => {
                setRecognize(e.target.checked);
                store("flowplan-board-recognize", e.target.checked);
              }}
            />
            {t("Formen erkennen", "Recognise shapes")}
          </label>
          <label className="wb-check">
            <input
              type="checkbox"
              checked={penOnly}
              onChange={(e) => {
                setPenOnlyState(e.target.checked);
                setPenOnly(e.target.checked);
                forgetPen();
              }}
            />
            {t("Nur mit dem Stift zeichnen", "Draw with the pen only")}
          </label>
        </div>
      )}
      {editable && tool === "eraser" && toolMenu && (
        <div className="wb-shape-menu" onPointerDown={(e) => e.stopPropagation()}>
          {drawSwitch}
          <span className="wb-menu-hint">{t("Über Striche fahren, um sie zu löschen", "Move over strokes to erase them")}</span>
        </div>
      )}
      {tool === "laser" && toolMenu && (
        <div className="wb-shape-menu" onPointerDown={(e) => e.stopPropagation()}>
          {drawSwitch}
          <span className="wb-menu-hint">{t("Laserpointer: alle sehen deine Spur", "Laser pointer: everyone sees your trail")}</span>
        </div>
      )}
      {/* Bottom left: undo/redo, zoom, frame by frame, presenting and the
          view and export menu – one compact bar. Phones keep undo/redo in
          the corner and zoom in the actions menu. */}
      {!layout.dock && (
        <div
          className="wb-zoom"
          role="toolbar"
          aria-label={t("Ansicht", "View")}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {undoButtons}
          {editable && <span className="wb-sep" />}
          {zoomButtons}
          {presenting === null && slides.length > 0 && (
            <>
              <span className="wb-sep" />
              <button
                aria-label={t("Vorheriger Rahmen", "Previous frame")}
                title={t("Vorheriger Rahmen", "Previous frame")}
                onClick={() => goFrame(-1)}
              >
                <CaretLeft size={16} />
              </button>
              <button
                aria-label={t("Nächster Rahmen", "Next frame")}
                title={t("Nächster Rahmen", "Next frame")}
                onClick={() => goFrame(1)}
              >
                <CaretRight size={16} />
              </button>
              <button
                className="wb-zoom-present"
                aria-label={t("Präsentieren", "Present")}
                title={t("Präsentieren", "Present")}
                onClick={startPresenting}
              >
                <PresentationChart size={16} />
                <span>{t("Präsentieren", "Present")}</span>
              </button>
            </>
          )}
          <span className="wb-sep" />
          {actionsToggle}
          <span className={`wb-status${refusedSave ? " wb-status-failed" : ""}`} aria-live="polite">
            {editable && statusLabel(status)}
          </span>
        </div>
      )}
      {presenting !== null ? (
        <div
          className="wb-present"
          onPointerDown={(e) => e.stopPropagation()}
          // Buttons that get disabled must not take the keyboard away.
          onClickCapture={() =>
            setTimeout(() => container.current?.focus({ preventScroll: true }))
          }
        >
          <button
            aria-label={t("Vorheriger Rahmen", "Previous frame")}
            disabled={presenting === 0}
            onClick={() => showSlide(presenting - 1)}
          >
            <CaretLeft size={18} />
          </button>
          <span>
            {slides[presenting]?.text || t("Rahmen", "Frame")} · {presenting + 1} /{" "}
            {slides.length}
          </span>
          <button
            aria-label={t("Nächster Rahmen", "Next frame")}
            disabled={presenting >= slides.length - 1}
            onClick={() => showSlide(presenting + 1)}
          >
            <CaretRight size={18} />
          </button>
          {extras.presentControls}
          <button
            aria-label={t("Präsentation beenden", "End presentation")}
            onClick={() => setPresenting(null)}
          >
            <X size={18} />
          </button>
        </div>
      ) : (
        layout.dock &&
        slides.length > 0 && (
          <button
            className="wb-present-start"
            // An icon alone: the words lay over the title card's arrow.
            aria-label={t("Präsentieren", "Present")}
            title={t("Präsentieren", "Present")}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={startPresenting}
          >
            <PresentationChart size={18} />
          </button>
        )
      )}
      {boardAi.dialogs}
      {/* Phones: once a tool is chosen its options take the hint's place. */}
      {!items.length && !(layout.dock && tool !== "select" && tool !== "hand") && (
        <div className="wb-empty">
          {editable ? (
            <>
              {/* Phones: the tools sit at the bottom. */}
              <span>
                {layout.dock
                  ? t("Unten ein Werkzeug wählen, etwa den Notizzettel.", "Choose a tool below, such as the sticky note.")
                  : t("Doppelklick für einen Notizzettel – oder links ein Werkzeug wählen.", "Double-click for a sticky note – or choose a tool on the left.")}
              </span>
            </>
          ) : (
            t("Dieses Whiteboard ist noch leer.", "This whiteboard is still empty.")
          )}
        </div>
      )}
      {mention.picker}
      <Modal sheet
        open={emojiOpen}
        onClose={() => setEmojiOpen(false)}
        title={t("Emoji einfügen", "Insert emoji")}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          container.current?.focus({ preventScroll: true });
        }}
      >
        <EmojiPicker
          onSelect={async (emoji) => {
            const at = center();
            let id = "";
            change(() => {
              id = addItem({
                type: "emoji",
                emoji,
                x: at.x - 40,
                y: at.y - 40,
                w: 80,
                h: 80,
              });
            });
            setSelection(new Set([id]));
            setEmojiOpen(false);
          }}
        />
      </Modal>
      {imagesOpen && (
        <MediaSearch
          open
          canSearchImages={!demo}
          onClose={() => setImagesOpen(false)}
          onImage={async (result) => {
            const saved = await api<{ url: string }>("/api/images/import", {
              pageId,
              url: result.url,
              credit: result.credit,
              ...(result.gif ? { gif: true } : {}),
            });
            const at = center();
            const ratio = result.width && result.height ? result.width / result.height : 4 / 3;
            const w = ratio >= 1 ? 400 : Math.round(400 * ratio);
            const h = Math.round(w / ratio);
            let id = "";
            change(() => {
              id = addItem({ type: "image", src: saved.url, x: at.x - w / 2, y: at.y - h / 2, w, h, credit: result.credit });
            });
            setSelection(new Set([id]));
            setImagesOpen(false);
          }}
          onIcon={(value) => {
            const at = center();
            let id = "";
            change(() => {
              id = addItem({ type: "emoji", emoji: value, x: at.x - 48, y: at.y - 48, w: 96, h: 96 });
            });
            setSelection(new Set([id]));
            setImagesOpen(false);
          }}
        />
      )}
      <Modal sheet
        open={cardOpen}
        onClose={() => {
          setCardOpen(false);
          setCardDb(null);
        }}
        title={t("Seite verknüpfen", "Link page")}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          container.current?.focus({ preventScroll: true });
        }}
      >
        <input
          autoFocus
          aria-label={t("Seiten und Einträge suchen", "Search pages and records")}
          placeholder={
            cardDb
              ? t("Einträge suchen …", "Search records …")
              : t("Seite, Datenbank, Whiteboard oder Eintrag suchen …", "Search page, database, whiteboard or record …")
          }
          value={cardQuery}
          onChange={(e) => setCardQuery(e.target.value)}
          className="wb-card-search"
        />
        {cardDb ? (
          <div className="wb-card-list">
            <button type="button" className="text-button" onClick={() => setCardDb(null)}>
              {t("← Zurück zu den Seiten", "← Back to pages")}
            </button>
            <p className="muted">{t("Einträge aus „", "Records from “")}{cardDb.title}{t("“ – sie bleiben auf dem Board aktuell.", "” – they stay up to date on the board.")}</p>
            {!cardDb.rows ? (
              <p className="muted">{t("Einträge werden geladen …", "Loading records …")}</p>
            ) : (
              cardDb.rows
                .filter((r) => !cardQuery.trim() || r.title.toLocaleLowerCase("de").includes(cardQuery.trim().toLocaleLowerCase("de")))
                .slice(0, 100)
                .map((r) => (
                  <button key={r.id} onClick={() => addRecordCard(cardDb.id, r.id)}>
                    {r.title || t("Ohne Titel", "Untitled")}
                    <small>{t("Eintrag", "Record")}</small>
                  </button>
                ))
            )}
          </div>
        ) : (
        <div className="wb-card-list">
          {cardPages.map((p) => (
            <button
              key={p.id}
              onClick={() => {
                const at = center();
                let id = "";
                change(() => {
                  id = addItem({
                    type: "card",
                    pageId: p.id,
                    x: at.x - 140,
                    y: at.y - 40,
                    w: 280,
                    h: 80,
                    fill:
                      p.kind === "whiteboard"
                        ? "#7048e8"
                        : p.kind === "database"
                          ? "#2f9e44"
                          : "#3b3fd8",
                  });
                });
                setSelection(new Set([id]));
                setCardOpen(false);
              }}
            >
              {p.title || t("Ohne Titel", "Untitled")}
              <small>
                {p.kind === "database"
                  ? t("Datenbank", "Database")
                  : p.kind === "whiteboard"
                    ? t("Whiteboard", "Whiteboard")
                    : t("Dokument", "Document")}
              </small>
            </button>
          ))}
          {cardRecords.length > 0 && (
            <div role="group" aria-label={t("Einträge", "Records")} className="wb-card-records">
              {cardRecords.map((r) => (
                <button key={r.rowId} className="wb-card-record" onClick={() => addRecordCard(r.pageId, r.rowId)}>
                  <PageIcon name={shownPageIcon(r.icon, "record")} size={16} />
                  <span>
                    {r.title || t("Ohne Titel", "Untitled")}
                    <small>
                      {r.database ? t(`Eintrag in „${r.database}“`, `Record in “${r.database}”`) : t("Eintrag", "Record")}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          )}
          {!cardPages.length && !cardRecords.length && (
            <p className="muted">{t("Keine passenden Seiten oder Einträge.", "No matching pages or records.")}</p>
          )}
          {cardPages
            .filter((p) => p.kind === "database")
            .slice(0, 8)
            .map((p) => (
              <button
                key={`rows-${p.id}`}
                className="wb-card-rows"
                onClick={async () => {
                  setCardDb({ id: p.id, title: p.title, rows: null });
                  setCardQuery("");
                  try {
                    const data = await api<{ database: { fields: { id: string }[] }; rows: { id: string; cells: Record<string, unknown> }[] }>(`/api/pages/${p.id}`);
                    const titleField = data.database.fields[0]?.id || "";
                    setCardDb({
                      id: p.id,
                      title: p.title,
                      rows: data.rows.map((r) => ({ id: r.id, title: String(r.cells[titleField] ?? "") })),
                    });
                  } catch (e) {
                    onError((e as Error).message);
                    setCardDb(null);
                  }
                }}
              >
                {t(`Eintrag aus „${p.title || t("Ohne Titel", "Untitled")}“ …`, `Record from “${p.title || t("Ohne Titel", "Untitled")}” …`)}
                <small>{t("Datenbankeintrag als Karte", "Database record as a card")}</small>
              </button>
            ))}
        </div>
        )}
      </Modal>
      <DiagramPanels board={boardApi} panel={diagram} />
      <RackInspector board={boardApi} beside={diagram?.kind === "library" || diagram?.kind === "racks"} />
      {deviceCardView()}
    </div>
    {/* Beside the board, whose keys (space, arrows) are not the sheet's. */}
    {moderationOpen && phoneSheet && (
      <ContextMenuSheet
        title={t("Moderation", "Facilitation")}
        items={meetingActions.map(({ icon, label, active, run }) => ({ icon, label, run, ...(active ? { checked: true, checkbox: true } : {}) }))}
        onClose={() => setModerationOpen(false)}
      />
    )}
    </BoardColors>
    </VocabularyPage.Provider>
    </BoardContext.Provider>
  );
  // In full screen the board is rendered into the page body, so no parent
  // (scrolling, transforms) can hold it back.
  return fullscreen && typeof document !== "undefined"
    ? createPortal(board, document.body)
    : board;
}
export type { WhiteboardItemType };
