"use client";
import { syncDomSelection } from "../block-paste";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { documentError, documentFailed } from "./document-action";
import { useT } from "@/modules/i18n/ui/i18n";
import { createPortal, flushSync } from "react-dom";
import {
  ArrowDown,
  ArrowLineDown,
  ArrowLineUp,
  ArrowUp,
  ArrowBendDownRight,
  ArrowsClockwise,
  ArrowsDownUp,
  ArrowsLeftRight,
  ArrowsOutLineHorizontal,
  CaretCircleRight,
  CaretRight,
  ChatCircle,
  Check,
  CheckCircle,
  CheckSquare,
  CheckSquareOffset,
  ListChecks,
  Code,
  Columns,
  Database,
  Tabs as TabsIcon,
  Rectangle,
  Copy,
  CopySimple,
  DotsThree,
  FileText,
  Info,
  Link as LinkIcon,
  ListBullets,
  MathOperations,
  PencilSimple,
  Palette,
  Plus,
  Scissors,
  Smiley,
  SmileyXEyes,
  Square,
  Sparkle,
  Subtitles,
  SubtitlesSlash,
  Table,
  TagSimple,
  ListNumbers,
  MagnifyingGlass,
  Rows,
  Selection as SelectionIcon,
  Quotes,
  TextHFour,
  TextHOne,
  TextHThree,
  TextHTwo,
  TextIndent,
  TextOutdent,
  TextT,
  Trash,
  TextAa,
  ClockCounterClockwise,
  UploadSimple,
} from "@phosphor-icons/react";
import {
  useCallback,
  useEffectEvent,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { frameBatch, touchHold } from "@/modules/ui/ui/pointer-drag";
import { autoScroll, bandOf, scrollParent } from "./block-autoscroll";
import { handleReaches } from "@/modules/documents/block-handle-reach";
import { SHEET_MEDIA } from "@/modules/ui/sheet-media";
import { BlockArrange } from "./block-arrange";
import { ARRANGE_BLOCKS_EVENT, blockPreview, isBlankParagraph } from "@/modules/documents/block-arrange";
import { dragMemo, dropCommitted, dropTicker, sameHint } from "@/modules/ui/drag-feedback";
import { blockToMath, blockToToggle, blocksToColumns, colorable, setBlockColors, toggleToBlock, turnIntoText, type TitleBlock } from "@/modules/documents/block-turn";
import { blocksToTabs, tabsToBlocks } from "@/modules/document-model/tabs-commands";
import { BLOCK_COLOR_NAMES, blockColor, blockColorLabels  } from "@/modules/document-model/block-colors";
import type { Editor } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import { windowRange } from "@/modules/documents/block-window";
import * as pmView from "@tiptap/pm/view";
import type { Node as PMNode, ResolvedPos, Slice } from "@tiptap/pm/model";
import {
  BLOCK_SELECTION_META,
  adjacentBlockTarget,
  blockRange,
  changeBlocks,
  columnBlocks,
  documentBlocks,
  blockTypeName,
  emptyBlockNear,
  hasLinkedBlocks,
  MAX_COLUMNS,
  type DocumentBlock,
} from "@/modules/documents/document-blocks";
import { BLOCK_MOVE_META } from "@/modules/document-model/comment-positions";
import {
  captureBlockSelection,
  mapBlockSelection,
} from "@/modules/documents/block-bookmarks";
import { applyBlockChange } from "@/modules/documents/block-shortcuts";
import { nestBlocks } from "@/modules/document-model/toggle-nesting";
import { canShiftBlocks, followBlocks, pressTab, textSelectionOver } from "@/modules/documents/block-indent";
import { blockMenuTasks, bulkTasks, canBulkTasks, type BulkTaskAction } from "@/modules/tasks/task-bulk";
import { canDeleteChecked, checkedRemoval, deleteCheckedQuestion, deleteCheckedTasks, sameTasks } from "@/modules/documents/task-delete-checked";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { isToggleClosed, markToggleScope, toggleKey } from "@/modules/document-model/toggle-view";
import { foldedBlockPositions } from "@/modules/editor-kit/heading-folds-plugin";
import { dropContainer } from "@/modules/documents/drop-container";
import { CALLOUT_TYPES, MEDIA_WIDTHS, calloutType, toggleHeading } from "@/modules/document-model/document-schema";
import {
  CALLOUT_COLORS,
  CALLOUT_COLOR_NAMES,
  calloutColor,
  calloutColorLabels,
  calloutIcon,
  calloutLabels,
} from "@/modules/document-model/callout-types";
import { Modal, deviceOffline, offlineNotice } from "@/modules/ui/ui/ui";
import { isPreviewableSheet } from "@/modules/files/sheet-files";
import { fileBlockDisplay, isFileCardKind } from "@/modules/files/file-blocks";
import { renamableFileId } from "@/modules/files/ui/file-rename";
import { openFileVersions, uploadFileVersion } from "@/modules/files/ui/file-version-requests";
import { PAGE_CHIP, chipDisplay, chipsIn, setChipDisplay, type ChipDisplay } from "@/modules/document-model/page-chip";
import EmojiPicker from "@/modules/ui/ui/emoji-picker";
import { TEXT_DIRECTION_TYPES, setBlockDirection, textDirection, type BlockDirection } from "@/modules/document-model/text-direction";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { BlockMenu, type BlockMenuClose, type BlockMenuItem, type BlockMenuView } from "./block-menu";
import { registerBlockMenuOpener, type BlockMenuRequest } from "@/modules/documents/block-menu-request";
import { lastBlockColor, rememberBlockColor } from "@/modules/documents/recent-colors";
import { tableAt, tableHeaders, toggleHeaderLine } from "@/modules/documents/table-commands";
import { usePhone } from "@/modules/ui/ui/use-phone";
import { showToast } from "@/modules/ui/ui/toast";
import { layerHost } from "@/modules/ui/ui/layer-host";
import { CAPTION_KINDS, captionText } from "@/modules/document-model/block-captions";
import { editCaption } from "@/modules/editor-kit/ui/block-captions-view";
import { useBlockHandlesAlways } from "@/modules/documents/block-handle-prefs";
import { shortcutLetter } from "@/modules/ui/keymap";
import { serverMessage } from "@/modules/i18n/server-message";
import { floatingMenuOpened, onOtherFloatingMenu } from "@/modules/editor-kit/floating-menu";
import { LINKED_SEARCH_EVENT, linkedBlockOptions } from "@/modules/database-model/linked-block-options";
import type { JsonValue } from "@/modules/shared/json-value";
type Positioned = DocumentBlock & {
  left: number;
  top: number;
  width: number;
  height: number;
  handleTop: number;
  // Right-to-left blocks take their handle on the right.
  rtl: boolean;
  right: number;
  glide?: Animation;
  // Inside a callout, quote or column (#236, #261): the block shares its
  // first line with the box, so its handle sits closer to its text, inside
  // the box's padding, and it has no "+" (that place is the box's handle).
  boxed: boolean;
  // The first paragraph of a callout or quote (#278): no handle of its own,
  // the box's handle stands for it (as a list item's for its first
  // paragraph) – both sat on the same line, one block with two handles.
  front: boolean;
  // A paragraph or heading indented with Tab (#246): how far its text
  // starts from its edge; the handle sits there (#255).
  indent: number;
};
// ProseMirror's own reading of pasted HTML and text (what a paste in the
// editor does), for pasting copied blocks after chosen ones (#237). Exported
// by prosemirror-view, though not in its types.
declare module "@tiptap/pm/view" {
  function __parseFromClipboard(view: Editor["view"], text: string, html: string | null, plainText: boolean, $context: ResolvedPos): Slice | null;
}
const parseFromClipboard = pmView.__parseFromClipboard;
// The glide a handle plays with its block, by handle.
const replays = new WeakMap<Element, { source: Animation; replay: Animation }>();
function syncWhenReady(animation: Animation, sync: () => void, replay: Animation) {
  animation.ready.then(sync).catch(() => replay.cancel());
}
// Boxes whose first line is the first line of their content (a toggle has a
// title line of its own); their blocks take the pointer only right of the
// box's handle. A meeting (#252) too: its handle sits at its header. And
// a column (#261): the handle of the whole layout and its "+" (a block
// below the columns) sat under the handle of the first block inside.
const BOXES = ["callout", "blockquote", "meeting", "column"];
// Boxes whose handle stands for their first paragraph (#278).
const FRONTED = ["callout", "blockquote"];
// A block inside a closed toggle has no handle (#252): Chrome still lays out
// the content of a closed <details> and reports its rectangles, so the
// handle of a hidden block showed up over the visible blocks below. Closed
// is the toggle's state (also restored after a reload) or its element.
function inClosedToggle(editor: Editor, pos: number) {
  const $pos = editor.state.doc.resolve(pos);
  for (let d = $pos.depth; d > 0; d--) {
    if ($pos.node(d).type.name !== "toggle") continue;
    const at = $pos.before(d);
    if (isToggleClosed(editor.state, at)) return true;
    const dom = editor.view.nodeDOM(at);
    if (dom instanceof HTMLElement && ((dom instanceof HTMLDetailsElement && !dom.open) || dom.classList.contains("toggle-closed"))) return true;
  }
  return false;
}
// Handles sit on the middle of a block's first text line, so they stay
// aligned with large headings and indented list text alike.
function firstLineCenter(editor: Editor, block: DocumentBlock, rect: DOMRect, dom: HTMLElement) {
  // A toggle: the line of its title (its content may be closed).
  // A meeting (#252): the row of its title, not the first line of its summary.
  // Tabs (#272): the tab strip – the first text line belongs to the first
  // tab, which is hidden while another tab shows, so the handle would jump.
  const summary =
    block.node.type.name === "toggle"
      ? dom.querySelector(":scope > summary")
      : block.node.type.name === "meeting"
        ? dom.querySelector(".meeting-head-row") || dom.querySelector(".meeting-title")
        : block.node.type.name === "tabs"
          ? dom.querySelector(".tabs-strip")
          : null;
  if (summary) {
    const line = summary.getBoundingClientRect();
    // The tab strip is taller than a text line: the middle of the strip.
    if (line.height) return line.top + (block.node.type.name === "tabs" ? line.height : Math.min(line.height, 28)) / 2;
  }
  let text = block.node.isTextblock ? block.pos : -1;
  if (text < 0 && !block.node.isAtom)
    block.node.descendants((node, offset) => {
      if (text >= 0) return false;
      if (node.isTextblock) text = block.pos + 1 + offset;
      return !node.isAtom;
    });
  if (text >= 0)
    try {
      const line = editor.view.coordsAtPos(text + 1);
      if (line.bottom > line.top && line.top >= rect.top - 1)
        return (line.top + line.bottom) / 2;
    } catch {}
  return rect.top + Math.min(rect.height, 28) / 2;
}
// The ⠿ of the handle, drawn (#226): the braille character sat about 3 px
// above the middle of its line box in every font, so the handle looked
// higher than the text it belongs to. Eight dots, symmetric around the
// centre of the box, which the flex button puts on its own centre – one
// element with the dots as its mask (app/globals.css, #1416: eight SVG
// circles per handle were more than half the elements of a long page).
// One element for every handle: React skips it on each render of the
// handles instead of rendering 150 icons per keystroke.
const HANDLE_DOTS = <span className="document-block-handle-dots" aria-hidden="true" />;
// Only the blocks within a screen above and below what shows get measured
// and a handle (#1415, #1416): a long page measured all 8,000 blocks per
// keystroke and drew a handle for each. Scrolling measures again.
const WINDOW_SCREENS = 1;
// A keystroke only changes text inside one text block (#1415): the blocks
// keep their places, their positions follow the change, and the layout is
// measured once typing pauses.
function typingOnly(tr: Transaction) {
  if (!tr.docChanged || tr.getMeta(BLOCK_MOVE_META) || tr.getMeta(BLOCK_SELECTION_META)) return false;
  return tr.steps.every((step, i) => {
    if (!(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return false;
    let inline = true;
    step.slice.content.forEach((node) => {
      if (!node.isInline) inline = false;
    });
    const $from = tr.docs[i].resolve(step.from);
    return inline && $from.parent.isTextblock && $from.sameParent(tr.docs[i].resolve(step.to));
  });
}
// What a block's handle needs beside its box, kept per element (#1415):
// read again only when the block's node or size changed.
type Measured = { node: object; parent: object | null; width: number; height: number; line: number; rtl: boolean; indent: number };
// A handle's key: its block's node. ProseMirror keeps the node objects of
// the blocks a change did not touch, so typing in one block keeps the
// handles of all others (keyed by position, every later block's handle was
// mounted again per keystroke); a block that was added, moved or edited
// gets its own. The same node twice (a duplicate) counts on.
const nodeKeys = new WeakMap<object, number>();
let nextNodeKey = 0;
function blockKeys(blocks: { node: object }[]) {
  const seen = new Map<number, number>();
  return blocks.map((block) => {
    let key = nodeKeys.get(block.node);
    if (key === undefined) nodeKeys.set(block.node, (key = ++nextNodeKey));
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return n ? `${key}.${n}` : String(key);
  });
}
// Safari decides when a finger comes down whether the page may stop it from
// scrolling, by the listeners there are at that moment; touchHold adds its
// own only afterwards. One on the handles from the start (they alone, the
// text keeps scrolling without waiting for the page).
const stay = () => {};
function claimTouches(layer: HTMLElement | null) {
  layer?.addEventListener("touchmove", stay, { passive: false });
}
type Drag = {
  pointer: number;
  x: number;
  y: number;
  active: boolean;
  // By touch only once the finger has held the handle (#166): a swipe over
  // it scrolls the document; mouse and pen at once.
  held: boolean;
  // By a finger: only its height counts for leaving the text (see locate).
  touch: boolean;
  positions: number[];
  target?: number;
  // Dropping at the left or right edge of a block builds columns.
  column?: { pos: number; side: "left" | "right" };
  // ⌥/Alt held: a copy is dropped, the blocks stay (#239).
  copy?: boolean;
  clientX: number;
  clientY: number;
  // The pointer's position is looked up at most once per frame (#777).
  frame?: ReturnType<typeof frameBatch>;
  // Whether the blocks fit at a boundary (a whole ProseMirror transaction
  // each, up to a dozen boundaries per lookup): answered once per drag and
  // document (#777). Keys: "move:<target>", "column:<pos>:<side>".
  fits?: ReturnType<typeof dragMemo<boolean, PMNode>>;
  // A tick in the app for each new drop target (modules/ui/drag-feedback.ts).
  tick?: (key: string | null) => void;
};
// Two drop lines in the same place: the view keeps the one it shows.
type DropLine = {
  top: number;
  left: number;
  width: number;
  height?: number;
  container?: { top: number; left: number; width: number; height: number } | null;
};
function sameDropLine(a: DropLine | null, b: DropLine | null) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    sameHint({ ...a, container: undefined }, { ...b, container: undefined }) &&
    sameHint(a.container ?? null, b.container ?? null)
  );
}
// Whether the dragged blocks fit at a place, asked once per drag and
// document (a drag started without the memo asks every time).
function cachedFit(drag: Drag, doc: PMNode, key: string, test: () => boolean) {
  return drag.fits ? drag.fits(doc, key, test) : test();
}
// The frame a document lives in: a dialog, either frame of the split view
// (#988: both lie in the one <main>, and a rectangle dragged in the left
// frame – or a drag on a whiteboard there – chose blocks of the document
// beside it, whose handles also followed the pointer) or the page itself.
const FRAME = '[role="dialog"], .split-pane, .split-primary, main';
// A whole list has no handle of its own: its items carry one each (like
// Notion); choosing all its items in the selection mode chooses the list.
const listContainers = ["bulletList", "orderedList", "taskList"];
const listItems = ["listItem", "taskItem"];
// The next tap into the text after the selection mode: the blocks were
// duplicated, moved or deleted without the focus, so the editor's own caret
// went on while the page's stayed. A tap exactly there changes nothing on
// the page, and ProseMirror reads the page's caret only when it changes: the
// text showed the caret in one block, buttons and handle went to another.
function readNextCaret(editor: Editor) {
  const dom = editor.view.dom;
  const read = () =>
    setTimeout(() => {
      if (editor.isDestroyed || !editor.view.hasFocus()) return;
      const caret = window.getSelection();
      if (!caret?.isCollapsed || !caret.anchorNode || !dom.contains(caret.anchorNode)) return;
      try {
        const { state } = editor.view;
        const next = TextSelection.near(state.doc.resolve(editor.view.posAtDOM(caret.anchorNode, caret.anchorOffset)));
        if (!next.eq(state.selection)) editor.view.dispatch(state.tr.setSelection(next));
      } catch {}
    }, 30);
  // (iOS puts the caret into the text only after the focus, with the click.)
  dom.addEventListener("focus", read, { once: true });
  dom.addEventListener("click", read, { once: true });
}
export function DocumentBlockControls({
  editor,
  children,
  allowLinkedCopies = true,
  onCopyLink,
  onPickBlock,
  onTurnIntoPage,
  onAskAi,
  onSheetToTable,
  onTableToDatabase,
  onRenameFile,
  comments = false,
  editableHint = false,
}: {
  editor: Editor | null;
  children: ReactNode;
  allowLinkedCopies?: boolean;
  // "Link zum Block kopieren" (#88), for the block at this position.
  onCopyLink?: (pos: number) => void;
  // "+": opens the block picker for the empty block at this position without
  // writing a "/" into it. Without it the "/" is typed, as on the keyboard.
  onPickBlock?: (pos: number) => void;
  // "Umwandeln in → Seite" (#238): the blocks become a sub-page, a link to
  // it takes their place.
  onTurnIntoPage?: (positions: number[]) => Promise<void>;
  // "KI fragen" (#238) for the text from `from` to `to`.
  onAskAi?: (from: number, to: number) => void;
  // "Kommentieren" (#238): the editor has inline comments.
  comments?: boolean;
  // "In Tabelle umwandeln" (#790) for the spreadsheet card at this position.
  onSheetToTable?: (pos: number) => void;
  // "In Datenbank umwandeln" for the table at `pos`.
  onTableToDatabase?: (pos: number) => void;
  // "Umbenennen" (#1138) for the uploaded file of the block at this
  // position (a file card, a player or an image).
  onRenameFile?: (pos: number) => void;
  // Whether the editor will be editable, while it does not exist yet (the
  // stored text shows meanwhile, modules/documents/ui/document-preview.tsx): the
  // gutter is the same before and after, nothing moves.
  editableHint?: boolean;
}) {
  const t = useT();
  const phone = usePhone();
  const surface = useRef<HTMLDivElement>(null);
  const [selectionPositions, setSelectionPositions] = useState<number[]>([]);
  const selected = useRef(selectionPositions);
  const bookmarks = useRef<Awaited<ReturnType<typeof captureBlockSelection>>>([]);
  function remember(positions: number[]) {
    selected.current = positions;
    setSelectionPositions(positions);
    bookmarks.current = editor ? captureBlockSelection(editor, positions) : [];
  }
  const dragging = useRef<Drag | null>(null);
  const holding = useRef<(() => void) | null>(null);
  const geometry = useRef<Positioned[]>([]);
  const [blocks, setBlocks] = useState<Positioned[]>([]),
    [, setTick] = useState(0),
    [error, setError] = useState("");
  // The menu of a block (a click on its handle) and the selection mode
  // ("Select" in it): circles in place of the handles and a bar of actions.
  const [menu, setMenu] = useState<{ anchor: DOMRect; handle: HTMLElement | null; view: string; pointer?: boolean; chip?: number; format?: BlockMenuItem[] } | null>(null),
    [picking, setPicking] = useState(false);
  const pickingRef = useRef(false);
  // Choosing blocks with the mouse and the keyboard (#237), like Notion:
  // a rectangle dragged from the page margin or empty space, Esc in a block,
  // ⌘A twice, ⇧-click on a handle. The chosen blocks are tinted (no circles,
  // nothing moves); the keyboard acts on all of them. The selection mode
  // with circles and a bar (above) stays for touch screens.
  const [selecting, setSelecting] = useState(false);
  const selectingRef = useRef(false);
  // The block the selection started at and the one it reaches to.
  const anchorRef = useRef<number | null>(null);
  const headRef = useRef<number | null>(null);
  const focusTarget = useRef<HTMLDivElement>(null);
  const [band, setBand] = useState<{ host: HTMLElement; box: Box } | null>(null);
  // "Blöcke anordnen" (#1315): the rows of the page's blocks in a sheet.
  const [arranging, setArranging] = useState(false);
  const arrangingRef = useRef(false);
  // The callout whose own symbol is being chosen (block menu → Symbol).
  const [symbolFor, setSymbolFor] = useState<number | null>(null),
    [ownSymbol, setOwnSymbol] = useState("");
  const [pointerActive, setPointerActive] = useState(false);
  const [dragCaret, setDragCaret] = useState<number | null>(null);
  // Handles show only where they are wanted (#138): at the block under the
  // mouse, the block with the caret, a chosen block and a handle with
  // keyboard focus – or everywhere (Settings › Appearance › Editor).
  const handlesAlways = useBlockHandlesAlways();
  const [hovered, setHovered] = useState<number | null>(null);
  // The two-line tooltip of "+" and the handle, a moment after the pointer
  // rests on one (Notion's: the action in bold, the other way in grey).
  const hints = useKeyboardHints();
  const [tip, setTip] = useState<{ kind: "add" | "drag"; left: number; top: number } | null>(null);
  const tipTimer = useRef(0);
  const hideTip = () => {
    window.clearTimeout(tipTimer.current);
    setTip(null);
  };
  const showTip = (kind: "add" | "drag") => (event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType === "touch") return;
    const button = event.currentTarget;
    window.clearTimeout(tipTimer.current);
    tipTimer.current = window.setTimeout(() => {
      if (button.isConnected) setTip({ kind, left: button.offsetLeft, top: button.offsetTop + button.offsetHeight + 4 });
    }, 300);
  };
  // The emoji of a callout is a button (Notion's): a click on it, in the
  // callout's padding where the ::after symbol sits, opens the symbol
  // dialog. The block menu's "Symbol" reaches the same by keyboard.
  useSubscription(() => {
    if (!editor) return () => {};
    const dom = editor.view.dom;
    const iconOf = (event: MouseEvent) => {
      if (!editor.isEditable || event.button !== 0) return null;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches("aside[data-callout][data-callout-icon]")) return null;
      const box = target.getBoundingClientRect();
      const rtl = getComputedStyle(target).direction === "rtl";
      const x = rtl ? box.right - event.clientX : event.clientX - box.left;
      const y = event.clientY - box.top;
      return x >= 8 && x <= 44 && y >= 8 && y <= 44 ? target : null;
    };
    const down = (event: MouseEvent) => {
      if (iconOf(event)) event.preventDefault();
    };
    const click = (event: MouseEvent) => {
      const aside = iconOf(event);
      if (!aside) return;
      event.preventDefault();
      const pos = editor.view.posAtDOM(aside, 0) - 1;
      const node = editor.state.doc.nodeAt(pos);
      if (node?.type.name !== "callout") return;
      setOwnSymbol(calloutIcon(node.attrs.icon) || "");
      setSymbolFor(pos);
    };
    dom.addEventListener("mousedown", down);
    dom.addEventListener("click", click);
    return () => {
      dom.removeEventListener("mousedown", down);
      dom.removeEventListener("click", click);
    };
  }, [editor]);
  // The caret counts once the document has been in use (focused): a page
  // just opened shows no handle at its first block.
  const [engaged, setEngaged] = useState(false);
  useSubscription(() => {
    if (!editor) return () => {};
    if (editor.isFocused) setEngaged(true);
    const focus = () => setEngaged(true);
    editor.on("focus", focus);
    return () => {
      editor.off("focus", focus);
    };
  }, [editor]);
  type Box = { top: number; left: number; width: number; height: number };
  // The drop line; `container` is the block that receives the drop, tinted
  // (#255). Set during a drag only when it changed (#777).
  const [drop, setDropLine] = useState<DropLine | null>(null);
  const setDrop = (next: DropLine | null) => setDropLine((previous) => (sameDropLine(previous, next) ? previous : next));
  useSubscription(() => {
    if (!editor || !surface.current) return () => {};
    let frame = 0,
      idle = 0,
      idleSince = 0;
    // Per element: what is read again only when its block changed.
    let measured = new WeakMap<HTMLElement, Measured>();
    const now = () => {
      clearTimeout(idle);
      idle = idleSince = 0;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    // While typing, the measurement waits for a pause (at most half a
    // second); scrolling, observers and other changes join it.
    const refresh = () => {
      if (!idle) now();
    };
    const typed = () => {
      cancelAnimationFrame(frame);
      clearTimeout(idle);
      const at = performance.now();
      if (!idleSince) idleSince = at;
      idle = window.setTimeout(now, Math.max(0, Math.min(150, idleSince + 500 - at)));
    };
    const measure = () => {
      const host = surface.current;
      if (!host || editor.isDestroyed) return;
      // Moved blocks and their neighbours glide into place with Web
      // Animations. Handles are placed at the final positions and play the
      // same animation, so both move as one.
      const gliding = new Map<Element, Animation>();
      for (const a of editor.view.dom.getAnimations?.({ subtree: true }) ?? []) {
        const target = (a.effect && "target" in a.effect && a.effect.target instanceof Element ? a.effect.target : null);
        if (
          target &&
          !("animationName" in a) &&
          !("transitionProperty" in a) &&
          a.playState === "running"
        )
          gliding.set(target, a);
      }
      const glideOf = (dom: HTMLElement) => {
        for (
          let el: HTMLElement | null = dom;
          el && el !== editor.view.dom;
          el = el.parentElement
        ) {
          const animation = gliding.get(el);
          if (animation) {
            const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
            return { animation, x: m.m41, y: m.m42 };
          }
        }
      };
      const origin = host.getBoundingClientRect();
      const doc = editor.state.doc;
      const all = documentBlocks(doc);
      // The window: a screen above and below what shows. The top-level
      // blocks lie in order, found by halving (#1415); the blocks inside
      // them are kept or left by their own box below.
      const screen = window.innerHeight || document.documentElement.clientHeight;
      const above = -screen * WINDOW_SCREENS,
        below = screen * (1 + WINDOW_SCREENS);
      const top = all.filter((b) => b.parentPos === -1);
      const boxOf = (b: DocumentBlock) => {
        const dom = editor.view.nodeDOM(b.pos);
        if (!(dom instanceof HTMLElement)) return null;
        const rect = dom.getBoundingClientRect();
        return rect.height || rect.width ? rect : null;
      };
      const [first, last] = windowRange(top.length, (i) => boxOf(top[i]), above, below);
      const from = first < last ? top[first].pos : 0,
        to = first < last ? top[last - 1].end : 0;
      // Chosen blocks keep their handle (the menu opens at it, "/" too; a
      // dragged handle holds the pointer while the page scrolls away).
      const keep = new Set(selected.current.length > 64 && !dragging.current ? [Math.min(...selected.current)] : selected.current);
      const next = all.flatMap((b) => {
        const kept = keep.has(b.pos);
        if ((b.pos < from || b.pos >= to) && !kept) return [];
        if (inClosedToggle(editor, b.pos)) return [];
        const dom = editor.view.nodeDOM(b.pos);
        if (!(dom instanceof HTMLElement)) return [];
        const rect = dom.getBoundingClientRect();
        if (!rect.height || !rect.width) return [];
        if (!kept && (rect.bottom < above || rect.top > below)) return [];
        const glide = glideOf(dom),
          dx = glide?.x ?? 0,
          dy = glide?.y ?? 0;
        // List items take their handle in line with the other blocks, left
        // of the bullet or checkbox, not on top of it.
        const list = listItems.includes(b.node.type.name)
          ? editor.view.nodeDOM(b.parentPos)
          : null;
        const listRect = list instanceof HTMLElement ? list.getBoundingClientRect() : null;
        const left = listRect ? listRect.left : rect.left;
        // Its direction, indent and first line: the same as last time while
        // its node (and the one around it) and its size are (#1415).
        const parent = b.parentPos >= 0 ? doc.nodeAt(b.parentPos) : null;
        let known = measured.get(dom);
        if (!known || glide || known.node !== b.node || known.parent !== parent || known.width !== rect.width || known.height !== rect.height) {
          known = {
            node: b.node,
            parent,
            width: rect.width,
            height: rect.height,
            line: firstLineCenter(editor, b, rect, dom) - rect.top,
            rtl: getComputedStyle(dom).direction === "rtl",
            indent: b.node.attrs.indent ? parseFloat(getComputedStyle(dom).paddingInlineStart) || 0 : 0,
          };
          measured.set(dom, known);
        }
        return [
          {
            ...b,
            left: left - origin.left - dx,
            right: (listRect ? listRect.right : rect.right) - origin.left - dx,
            top: rect.top - origin.top - dy,
            width: rect.width,
            rtl: known.rtl,
            height: rect.height,
            handleTop: rect.top + known.line - origin.top - 14 - dy,
            glide: glide?.animation,
            indent: known.indent,
            front:
              b.index === 0 &&
              b.node.type.name === "paragraph" &&
              b.parentPos >= 0 &&
              FRONTED.includes(parent?.type.name || ""),
            boxed: (() => {
              const $pos = doc.resolve(b.pos);
              for (let d = $pos.depth; d > 0; d--) if (BOXES.includes($pos.node(d).type.name)) return true;
              return false;
            })(),
          },
        ];
      });
      geometry.current = next;
      // During a glide the handles must start in this very frame.
      if (gliding.size) flushSync(() => setBlocks(next));
      else setBlocks(next);
    };
    const transaction = ({ transaction: tr }: { transaction: Transaction }) => {
      // The slide starts right after this dispatch; measuring before the
      // next frame lets the handles glide from its very first frame.
      if (tr.getMeta(BLOCK_MOVE_META))
        queueMicrotask(() => {
          cancelAnimationFrame(frame);
          if (!editor.isDestroyed) measure();
        });
      if (tr.docChanged) {
        // Only a change that moves positions ends a drag: attributes alone
        // (the ids a block just moved gets a moment later, modules/document-model/block-ids-
        // plugin.ts) leave every block where it was – the next block
        // dragged right after a drop was let go with "document changed".
        let moved = false;
        for (const map of tr.mapping.maps) map.forEach(() => (moved = true));
        if (dragging.current && moved) {
          dragging.current = null;
          setPointerActive(false);
          setDrop(null);
          setError(
            t("Das Dokument wurde geändert. Bitte den Block erneut ziehen.", "The document has changed. Please drag the block again."),
          );
        }
        const explicit: number[] | undefined = tr.getMeta(BLOCK_SELECTION_META);
        bookmarks.current = explicit ? captureBlockSelection(editor, explicit) : mapBlockSelection(editor, tr, bookmarks.current);
        const positions = explicit ?? bookmarks.current.map((bookmark) => bookmark.pos);
        selected.current = positions;
        setSelectionPositions(positions);
        // Typing: the handles' blocks follow the change at once (their
        // positions; the layout is read once typing pauses, #1415).
        if (typingOnly(tr) && !dragging.current) {
          geometry.current = geometry.current.flatMap((b) => {
            const pos = tr.mapping.map(b.pos),
              node = tr.doc.nodeAt(pos);
            return node ? [{ ...b, pos, node, end: tr.mapping.map(b.end), parentPos: b.parentPos < 0 ? -1 : tr.mapping.map(b.parentPos) }] : [];
          });
          setBlocks(geometry.current);
          return typed();
        }
        setTick((t) => t + 1);
        return now();
      }
      // The selection alone moves no block: it joins a measurement typing
      // put off (the caret's handle shows at once).
      if (idle) setTick((t) => t + 1);
      refresh();
    };
    const resize = new ResizeObserver(refresh);
    resize.observe(editor.view.dom);
    resize.observe(surface.current);
    // Images and diagram previews can change height without a document transaction.
    const mutation = new MutationObserver(refresh);
    mutation.observe(editor.view.dom, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    // A picture that loads later (lazy, e.g. once its toggle opens) moves
    // what follows it: the handles are measured anew (load does not bubble).
    editor.view.dom.addEventListener("load", refresh, true);
    editor.on("transaction", transaction);
    // Another width or font: every block is read again.
    const resized = () => {
      measured = new WeakMap();
      refresh();
    };
    window.addEventListener("resize", resized);
    window.addEventListener("scroll", refresh, true);
    const cancelDrag = () => {
      dragging.current = null;
      setPointerActive(false);
      setDrop(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancelDrag();
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancelDrag);
    refresh();
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancelDrag);
      cancelAnimationFrame(frame);
      clearTimeout(idle);
      resize.disconnect();
      mutation.disconnect();
      editor.off("transaction", transaction);
      window.removeEventListener("resize", resized);
      window.removeEventListener("scroll", refresh, true);
      editor.view.dom.removeEventListener("load", refresh, true);
      dragging.current = null;
    };
  }, [editor, t]);
  function select(positions: number[]) {
    remember(positions);
    setTick((t) => t + 1);
    setError("");
  }
  // Not on touch screens: the keyboard would cover the page.
  function focusEditor() {
    // Neither in the selection modes: the keys stay with the chosen blocks.
    if (!editor || pickingRef.current || selectingRef.current || arrangingRef.current) return;
    if (window.matchMedia("(pointer: coarse)").matches) return;
    editor.commands.focus();
  }
  function perform(action: "duplicate" | "delete" | "move" | "copy", target?: number) {
    if (!editor?.isEditable) {
      setError(t("Das Dokument kann nicht bearbeitet werden.", "The document cannot be edited."));
      return false;
    }
    try {
      const range = blockRange(editor.state.doc, selected.current);
      if (
        (action === "duplicate" || action === "copy") &&
        !allowLinkedCopies &&
        range.blocks.some((b) => hasLinkedBlocks(b.node))
      )
        throw new Error(
          t("Verknüpfte Datenbanken können über Gastlinks nicht dupliziert werden.", "Linked databases cannot be duplicated via guest links."),
        );
      const tr = changeBlocks(editor.state, selected.current, action, target);
      dragging.current = null;
      setPointerActive(false);
      setDrop(null);
      applyBlockChange(editor, tr);
      setError("");
      focusEditor();
      return true;
    } catch (e) {
      setError(e instanceof Error && e.constructor === Error && e.message ? serverMessage(e.message) : documentError(e));
      return false;
    }
  }
  function placeBeside(target: number, side: "left" | "right") {
    if (!editor?.isEditable) {
      setError(t("Das Dokument kann nicht bearbeitet werden.", "The document cannot be edited."));
      return false;
    }
    try {
      applyBlockChange(
        editor,
        columnBlocks(editor.state, selected.current, target, side),
      );
      setError("");
      focusEditor();
      return true;
    } catch (e) {
      setError(e instanceof Error && e.constructor === Error && e.message ? serverMessage(e.message) : documentError(e));
      return false;
    }
  }
  function shift(direction: -1 | 1) {
    if (!editor) return;
    try {
      const target = adjacentBlockTarget(
        editor.state,
        selected.current,
        direction,
      );
      if (target !== undefined && perform("move", target)) {
        // The moved blocks stay in view (#1315), once laid out.
        const moved = [...selected.current];
        requestAnimationFrame(() => reveal(moved));
      }
    } catch (e) {
      setError(e instanceof Error && e.constructor === Error && e.message ? serverMessage(e.message) : documentError(e));
    }
  }
  // Blocks moved with ↑/↓ stay in view (#1315): above the phone's menu
  // sheet, the tab bar and the keyboard. Measured at their new place, not
  // where their glide from the old one has got to.
  function reveal(positions: number[]) {
    if (!editor || editor.isDestroyed || !positions.length) return;
    const first = editor.view.nodeDOM(Math.min(...positions));
    if (!(first instanceof HTMLElement)) return;
    const scroller = scrollParent(surface.current?.parentElement ?? null);
    const band = bandOf(scroller);
    const sheet = document.querySelector(".block-menu-sheet")?.getBoundingClientRect();
    const bottom = sheet?.height ? Math.min(band.bottom, sheet.top) : band.bottom;
    const rect = first.getBoundingClientRect();
    const glide = new DOMMatrixReadOnly(getComputedStyle(first).transform).m42 || 0;
    const top = rect.top - glide,
      end = rect.bottom - glide;
    const margin = 12;
    const delta =
      top < band.top + margin
        ? top - band.top - margin
        : end > bottom - margin
          ? Math.min(end - bottom + margin, top - band.top - margin)
          : 0;
    if (!delta) return;
    if (scroller) scroller.scrollTop += delta;
    else window.scrollBy(0, delta);
  }
  // Where the receiving block of a drop is on the surface (#255).
  function containerBox(target: number): Box | null {
    const host = surface.current;
    if (!editor || !host) return null;
    const found = dropContainer(editor.state.doc, target);
    const dom = found && editor.view.nodeDOM(found.pos);
    if (!(dom instanceof HTMLElement)) return null;
    const rect = dom.getBoundingClientRect(),
      origin = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return { top: rect.top - origin.top, left: rect.left - origin.left, width: rect.width, height: rect.height };
  }
  const all = editor ? documentBlocks(editor.state.doc) : [];
  const byPos = new Map(all.map((b) => [b.pos, b]));
  function locate(clientX: number, clientY: number) {
    const drag = dragging.current,
      host = surface.current;
    if (!drag || !host || !editor) return;
    const box = host.getBoundingClientRect(),
      x = clientX - box.left,
      y = clientY - box.top;
    // A finger is never beside the text: on a phone the handles are at the
    // screen's edge, left of the text, so one that went straight up or down
    // from its handle showed no line and dropped nothing.
    if (
      (!drag.touch && (clientX < box.left - 10 || clientX > box.right + 10)) ||
      clientY < box.top - 16 ||
      clientY > box.bottom + 16
    ) {
      drag.target = undefined;
      setDrop(null);
      return;
    }
    let range;
    try {
      range = blockRange(editor.state.doc, drag.positions);
    } catch {
      return;
    }
    const available = geometry.current.filter(
      (b) => b.end <= range.from || b.pos >= range.to,
    );
    const under = available
      .filter(
        (b) =>
          y >= b.top &&
          y <= b.top + b.height &&
          x >= b.left - 26 &&
          x <= b.left + b.width + 16,
      )
      .sort((a, b) => b.depth - a.depth);
    const target =
      under[0] ||
      available.reduce<Positioned | undefined>(
        (best, b) =>
          !best ||
          Math.min(Math.abs(y - b.top), Math.abs(y - b.top - b.height)) <
            Math.min(
              Math.abs(y - best.top),
              Math.abs(y - best.top - best.height),
            )
            ? b
            : best,
        undefined,
      );
    if (!target) {
      drag.target = undefined;
      drag.column = undefined;
      drag.tick?.(null);
      setDrop(null);
      return;
    }
    // Side zones of the block under the pointer place the blocks beside it.
    // Narrow edge strips, so ordinary drops over a block stay unaffected.
    // Not by a finger on a phone: the strip begins right next to the handle,
    // a finger drifting by a few pixels built columns instead of moving the
    // block (there "Nebeneinander" in the menu does).
    const strips = !drag.touch || !window.matchMedia(SHEET_MEDIA).matches;
    const fromLeft = x - target.left,
      fromRight = target.left + target.width - x;
    const side =
      strips && under[0] && fromRight >= 0 && fromRight < 48
        ? "right"
        : strips && under[0] && fromLeft >= 0 && fromLeft < 24
          ? "left"
          : null;
    const besideFits =
      !!side &&
      cachedFit(drag, editor.state.doc, `column:${target.pos}:${side}`, () => {
        try {
          columnBlocks(editor.state, drag.positions, target.pos, side);
          return true;
        } catch {
          return false;
        }
      });
    if (side && besideFits) {
      drag.column = { pos: target.pos, side };
      drag.target = undefined;
      drag.tick?.(`column:${target.pos}:${side}`);
      setDrop({
        top: target.top,
        left:
          side === "right" ? target.left + target.width - 3 : target.left - 1,
        width: 4,
        height: target.height,
      });
      return;
    }
    drag.column = undefined;
    const after = y > target.top + target.height / 2;
    // The boundary next to the pointer first; when the blocks cannot go
    // there (e.g. at the edge of a task list), the nearest one that works.
    const candidates = [
      { block: target, after },
      ...available
        .flatMap((b) => [
          { block: b, after: false, y: b.top },
          { block: b, after: true, y: b.top + b.height },
        ])
        .sort((a, b) => Math.abs(y - a.y) - Math.abs(y - b.y))
        .slice(0, 12),
    ];
    // The boundary next to the pointer first (with the levels there, see
    // below); when the blocks cannot go there (e.g. at the edge of a task
    // list), the nearest one that works.
    const place = (valid: { block: Positioned; after: boolean }) => {
      const gap = valid.after ? valid.block.end : valid.block.pos;
      // "After one block" and "before the next" are the same place: the line
      // always sits in the middle of the gap between them, so it does not
      // jump while the pointer crosses the gap.
      const edge = valid.after
        ? valid.block.top + valid.block.height
        : valid.block.top;
      const neighbour = geometry.current.find((b) =>
        valid.after ? b.pos === valid.block.end : b.end === valid.block.pos,
      );
      const top = neighbour
        ? valid.after
          ? (edge + neighbour.top) / 2
          : (neighbour.top + neighbour.height + edge) / 2
        : edge;
      // The level by the pointer's horizontal position (#239): every block
      // that ends at this gap is a level (a nested list item, the item around
      // its list, a toggle …), plus "inside" the innermost one when it takes
      // children (a list item, an open toggle). Further right goes deeper,
      // further left out to the parent's level; the line is indented to it.
      // A real transaction over the whole document: asked once per
      // boundary and drag, not on every move (#777).
      const fits = (target: number) =>
        cachedFit(drag, editor.state.doc, `move:${target}`, () => {
          try {
            changeBlocks(editor.state, drag.positions, "move", target);
            return true;
          } catch {
            return false;
          }
        });
      const doc = editor.state.doc;
      const endsAt = (pos: number) => {
        for (let p = pos; p < gap; ) {
          const $p = doc.resolve(p);
          if ($p.depth === 0 || p !== $p.end()) return false;
          p = $p.after();
        }
        return true;
      };
      const right = Math.max(valid.block.left + valid.block.width, ...(neighbour ? [neighbour.left + neighbour.width] : []));
      type Level = { target: number; line: number; min: number };
      const levels: Level[] = [];
      const ending = available
        .filter((b) => !listContainers.includes(b.node.type.name) && b.end <= gap && endsAt(b.end))
        .sort((a, b) => b.depth - a.depth);
      const inner = ending[0];
      if (inner && ["listItem", "taskItem", "toggle"].includes(inner.node.type.name) && inner.end - 1 !== gap) {
        // Its children start where its text starts (a list item's bullet and
        // a toggle's arrow come before).
        const child = geometry.current.find((b) => b.parentPos === inner.pos || byPos.get(b.parentPos)?.parentPos === inner.pos);
        const line = child ? child.left : inner.left + 26;
        const dom = editor.view.nodeDOM(inner.pos);
        const open = inner.node.type.name !== "toggle" || !!dom && (!(dom instanceof HTMLDetailsElement) || dom.open);
        if (open) levels.push({ target: inner.end - 1, line, min: line + 28 });
      }
      // A level reaches left over its own handle: dragging by a handle keeps
      // the level of its block until the pointer moves clearly further left.
      for (const b of ending) levels.push({ target: b.end, line: b.left, min: b.left - 40 });
      if (!levels.some((level) => level.target === gap)) levels.push({ target: gap, line: valid.block.left, min: -Infinity });
      const usable = levels.filter((level) => fits(level.target));
      const chosen = usable.find((level) => x >= level.min) || usable[usable.length - 1];
      return chosen ? { target: chosen.target, top, left: chosen.line, width: Math.max(40, right - chosen.line) } : null;
    };
    for (const candidate of candidates) {
      const placed = place(candidate);
      if (!placed) continue;
      drag.target = placed.target;
      drag.tick?.(`move:${placed.target}`);
      setDrop({ top: placed.top, left: placed.left, width: placed.width, container: containerBox(placed.target) });
      return;
    }
    drag.target = undefined;
    drag.tick?.(null);
    setDrop(null);
  }
  const locateAfterScroll = useEffectEvent(locate);
  function pointerDown(
    event: ReactPointerEvent<HTMLButtonElement>,
    block: Positioned,
  ) {
    if (!editor?.isEditable || event.button !== 0) return;
    event.preventDefault();
    // ⇧-click on a handle (#237): the selection reaches to this block.
    if (event.shiftKey && event.pointerType === "mouse") {
      extendTo(block.pos);
      return;
    }
    // Dragging a chosen block moves all chosen blocks.
    if (!selected.current.includes(block.pos)) {
      if (selectingRef.current) endSelection(false);
      select([block.pos]);
    }
    dragging.current = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      clientX: event.clientX,
      clientY: event.clientY,
      active: false,
      held: event.pointerType !== "touch",
      touch: event.pointerType === "touch",
      // A folded heading takes its hidden section along.
      positions: foldedBlockPositions(editor.state, [...selected.current]),
      tick: dropTicker(),
      fits: dragMemo<boolean, PMNode>(),
    };
    const started = dragging.current;
    started.frame = frameBatch(() => {
      if (dragging.current === started && started.active) locate(started.clientX, started.clientY);
    });
    setDragCaret(caret);
    setPointerActive(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    const pointer = event.pointerId;
    holding.current?.();
    holding.current =
      event.pointerType !== "mouse"
        ? touchHold(event, () => {
            const drag = dragging.current;
            if (drag?.pointer === pointer) drag.held = true;
          })
        : null;
  }
  // ⌥/Alt while dragging: the cursor shows a copy.
  function copying(drag: Drag, alt: boolean) {
    drag.copy = alt;
    document.documentElement.classList.toggle("dragging-blocks-copy", alt && drag.active);
  }
  function pointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragging.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    drag.clientX = event.clientX;
    drag.clientY = event.clientY;
    copying(drag, event.altKey);
    if (!drag.held) return;
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 5)
      drag.active = true;
    if (drag.active) {
      event.preventDefault();
      // Once per frame with the latest position; the release flushes it.
      if (drag.frame) drag.frame.request();
      else locate(event.clientX, event.clientY);
    }
  }
  useSubscription(() => {
    if (!pointerActive) return () => {};
    const key = (event: KeyboardEvent) => {
      if (event.key === "Alt" && dragging.current) copying(dragging.current, event.type === "keydown");
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      document.documentElement.classList.remove("dragging-blocks-copy");
    };
  }, [pointerActive]);
  // The page scrolls while a block is dragged near the top or bottom of
  // what shows of it (#1315: the visual viewport without the tab bar and
  // the keyboard, at a speed per millisecond; modules/documents/ui/block-autoscroll.ts).
  useSubscription(() => {
    if (!pointerActive || !editor) return () => {};
    return autoScroll({
      pointer: () => (dragging.current?.active ? dragging.current.clientY : null),
      scroller: () => scrollParent(surface.current?.parentElement ?? null),
      scrolled: () => {
        const drag = dragging.current;
        if (drag) locateAfterScroll(drag.clientX, drag.clientY);
      },
    });
  }, [editor, pointerActive]);
  useLayoutSync(() => {
    const layer = surface.current?.querySelector(".block-handle-layer");
    if (!layer) return;
    for (const block of blocks) {
      const animation = block.glide;
      if (!animation || animation.playState !== "running") continue;
      const handle = layer.querySelector(`[data-block-pos="${block.pos}"]`);
      const effect = animation.effect instanceof KeyframeEffect ? animation.effect : null;
      if (!(handle instanceof HTMLElement) || !effect) continue;
      // One replay per handle and glide (a new measurement during the
      // glide must not stack another one).
      const previous = replays.get(handle);
      if (previous?.source === animation && previous.replay.playState !== "finished") continue;
      previous?.replay.cancel();
      const replay = handle.animate(
        effect
          .getKeyframes()
          .map(({ transform, offset, easing }) => ({ transform, offset, easing })),
        effect.getTiming(),
      );
      replays.set(handle, { source: animation, replay });
      // The same start time on the same timeline: the handle is in the same
      // frame of the glide as its block in every frame. A copied current
      // time could be a frame off when the page is busy (pending starts).
      const sync = () => {
        if (replays.get(handle)?.replay === replay && animation.startTime !== null && replay.playState !== "finished") replay.startTime = animation.startTime;
      };
      replay.currentTime = animation.currentTime;
      sync();
      if (animation.startTime === null) syncWhenReady(animation, sync, replay);
    }
  }, [blocks]);
  let rangeValid = false,
    up = false,
    down = false,
    copyAllowed = true;
  if (editor && selectionPositions.length)
    try {
      const range = blockRange(editor.state.doc, selectionPositions);
      rangeValid = true;
      up =
        adjacentBlockTarget(editor.state, selectionPositions, -1) !== undefined;
      down =
        adjacentBlockTarget(editor.state, selectionPositions, 1) !== undefined;
      copyAllowed =
        allowLinkedCopies || !range.blocks.some((b) => hasLinkedBlocks(b.node));
    } catch {}
  // A chosen block, or one inside a chosen block (the items of a chosen list).
  function chosen(block: DocumentBlock, positions: number[]) {
    for (let b: DocumentBlock | undefined = block; b; b = byPos.get(b.parentPos))
      if (positions.includes(b.pos)) return true;
    return false;
  }
  // All items of a list chosen: the list itself (it moves as a whole).
  function promote(positions: number[]) {
    for (;;) {
      const parent = byPos.get(byPos.get(positions[0])?.parentPos ?? -1);
      if (
        !parent ||
        !listContainers.includes(parent.node.type.name) ||
        all.filter((b) => b.parentPos === parent.pos).length !== positions.length
      )
        return positions;
      positions = [parent.pos];
    }
  }
  // A tap in the selection mode: the selection stays one run of
  // neighbouring blocks, so the actions always apply.
  function toggle(block: DocumentBlock) {
    let positions = [...selected.current];
    const container = positions.find(
      (pos) => pos !== block.pos && chosen(block, positions) && byPos.get(block.parentPos)?.pos === pos,
    );
    if (container !== undefined)
      positions = all.filter((b) => b.parentPos === container).map((b) => b.pos);
    else if (!positions.includes(block.pos) && chosen(block, positions)) positions = [];
    if (positions.includes(block.pos)) {
      const sorted = positions.sort((a, b) => a - b),
        at = sorted.indexOf(block.pos);
      positions = at === 0 ? sorted.slice(1) : sorted.slice(0, at);
    } else {
      const first = byPos.get(positions[0]);
      if (!first || first.parentPos !== block.parentPos) positions = [block.pos];
      else {
        const lo = Math.min(block.pos, ...positions),
          hi = Math.max(block.pos, ...positions);
        positions = all
          .filter((b) => b.parentPos === block.parentPos && b.pos >= lo && b.pos <= hi)
          .map((b) => b.pos);
      }
    }
    select(positions.length ? promote(positions) : []);
  }
  // The menu was opened by a click on a handle, which chose its block
  // (#264): the choice ends with the menu, unless Esc closed it.
  const menuChose = useRef(false);
  // `format`: the text menu's rarer formatting, when its "…" opened the menu.
  function openMenu(handle: HTMLElement, block?: DocumentBlock, view = "main", at?: DOMRect, chip?: number, format?: BlockMenuItem[]) {
    if (menu?.handle === handle && !at) return closeMenu();
    // A handle of chosen blocks (#237): the menu for all of them. Another
    // handle chooses its block, like Notion (#264): the keys (⇧↑/↓, ⌘A,
    // Esc) act on the chosen blocks once the menu is closed with Esc.
    if (block && !(selectingRef.current && selected.current.includes(block.pos))) {
      if (pickingRef.current) select([block.pos]);
      else {
        startSelection([block.pos], block.pos, block.pos, false);
        menuChose.current = true;
      }
    }
    setMenu({ anchor: at || handle.getBoundingClientRect(), handle, view, pointer: !!at, chip, format: format?.length ? format : undefined });
  }
  // A right click on a file card (#796: a spreadsheet's, an HTML, Office or
  // 3D file's – a PDF's has a menu of its own, images and videos keep the
  // browser's): the menu of its handle, at the pointer.
  // A right click on a page link (#1000): "Als Karte" / "Als Chip" for
  // that link, in the menu of the block it is in.
  // The blocks around an element of the text, by its position: asking every
  // block of a long page for its element took seconds (#1415).
  const around = (element: Element) => {
    if (!editor?.view.dom.contains(element)) return [];
    const at = editor.view.posAtDOM(element, 0);
    return all.filter((b) => b.pos <= at && at <= b.end);
  };
  const onCardMenu = useEffectEvent((event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const chip = target?.closest<HTMLElement>("a[data-page-link]");
    if (chip && editor?.isEditable && !picking && !event.shiftKey && editor.view.dom.contains(chip)) {
      // The innermost block with a handle that holds the link.
      const block = around(chip).filter((b) => editor.view.nodeDOM(b.pos)?.contains(chip)).sort((a, b) => b.pos - a.pos)[0];
      const handle = block && surface.current?.querySelector<HTMLElement>(`.document-block-handle[data-block-pos="${block.pos}"]`);
      const pos = block && chipsIn(editor.state.doc, [{ from: block.pos, to: block.pos + block.node.nodeSize }]).find((c) => editor.view.nodeDOM(c.pos) === chip)?.pos;
      if (!block || !handle || pos === undefined) return;
      event.preventDefault();
      const at = new DOMRect(event.clientX, event.clientY, 0, 0);
      const open = () =>
        requestAnimationFrame(() => {
          if (!handle.isConnected) return;
          openMenu(handle, block, "pageLinks", at, pos);
        });
      if (event.buttons) window.addEventListener("mouseup", open, { once: true, capture: true });
      else open();
      return;
    }
    const card = target?.closest<HTMLElement>(".sheet-block, .html-block, .office-block, .model-block");
    if (!editor?.isEditable || picking || event.shiftKey || !card || !editor.view.dom.contains(card)) return;
    if (target!.closest("img, video, audio, canvas, iframe, object, embed")) return;
    // The node view's outer element holds the card.
    const block = around(card).find((b) => b.node.type.name === "media" && editor.view.nodeDOM(b.pos)?.contains(card));
    const handle = block && surface.current?.querySelector<HTMLElement>(`.document-block-handle[data-block-pos="${block.pos}"]`);
    if (!block || !handle) return;
    event.preventDefault();
    // Once the press is over: the editor takes the focus as the button goes
    // up, which would end the choice of the block again.
    const at = new DOMRect(event.clientX, event.clientY, 0, 0);
    const open = () => requestAnimationFrame(() => handle.isConnected && openMenu(handle, block, "main", at));
    if (event.buttons) window.addEventListener("mouseup", open, { once: true, capture: true });
    else open();
  });
  // The text menu asks for the menu of the block its selection is in
  // (modules/documents/block-menu-request.ts): the innermost block around
  // the selection's start that shows a handle, at the text menu's button.
  const onMenuRequest = useEffectEvent((request: BlockMenuRequest) => {
    if (!editor?.isEditable || picking || !surface.current) return false;
    const from = editor.state.selection.from;
    const around = all
      .filter((b) => b.pos < from && from < b.end)
      .sort((a, b) => b.pos - a.pos);
    for (const block of around) {
      const handle = surface.current.querySelector<HTMLElement>(`.document-block-handle[data-block-pos="${block.pos}"]`);
      if (!handle) continue;
      openMenu(handle, block, request.view, request.anchor, undefined, request.format);
      return true;
    }
    return false;
  });
  useSubscription(() => {
    if (!editor) return () => {};
    return registerBlockMenuOpener(editor.view.dom, (request) => onMenuRequest(request));
  }, [editor]);
  useSubscription(() => {
    const context = (event: MouseEvent) => onCardMenu(event);
    document.addEventListener("contextmenu", context, true);
    return () => document.removeEventListener("contextmenu", context, true);
  }, []);
  function closeMenu(reason?: BlockMenuClose) {
    const handle = menu?.handle;
    const chose = menuChose.current;
    menuChose.current = false;
    setMenu(null);
    if (selectingRef.current) {
      // "Select several" in the menu: the circles take over the choice.
      if (pickingRef.current) {
        selectingRef.current = false;
        setSelecting(false);
        anchorRef.current = headRef.current = null;
        return;
      }
      // Esc: the blocks stay chosen and the keys act on them (#264). Not in
      // the sheet of a phone, where a tap beside it closes it the same way.
      if (reason === "escape" && !phone) {
        requestAnimationFrame(() => selectingRef.current && focusTarget.current?.focus({ preventScroll: true }));
        return;
      }
      if (chose) {
        endSelection(false);
        // After an action back to the text, as before (#236): the keys
        // (⌘Z for the action) go to the editor again.
        if (reason === "select") focusEditor();
      } else {
        // Chosen with the keyboard or the mouse before ("/"): they stay.
        requestAnimationFrame(() => {
          if (selectingRef.current && (!document.activeElement || document.activeElement === document.body))
            focusTarget.current?.focus({ preventScroll: true });
        });
        return;
      }
    } else if (!pickingRef.current) {
      remember([]);
      setTick((t) => t + 1);
    }
    if (reason === "select") return;
    // Back to the handle when the menu closed without an action.
    requestAnimationFrame(() => {
      if (handle?.isConnected && (!document.activeElement || document.activeElement === document.body))
        handle.focus({ preventScroll: true });
    });
  }
  // Only one floating menu at a time (modules/editor-kit/floating-menu.ts).
  const menuOpen = !!menu;
  const closeMenuLive = useLiveRef(closeMenu);
  useSubscription(() => {
    if (!editor || editor.isDestroyed || !menuOpen) return () => {};
    const dom = editor.view.dom;
    floatingMenuOpened(dom, "block");
    return onOtherFloatingMenu(dom, "block", () => closeMenuLive.current?.());
  }, [editor, menuOpen, closeMenuLive]);
  function startPicking() {
    pickingRef.current = true;
    setPicking(true);
    setError("");
  }
  function stopPicking() {
    pickingRef.current = false;
    setPicking(false);
    setMenu(null);
    select([]);
    if (editor && !editor.isDestroyed) readNextCaret(editor);
  }
  function startArranging() {
    if (!editor?.isEditable || editor.isDestroyed) return;
    if (pickingRef.current) stopPicking();
    if (selectingRef.current) endSelection(false);
    setMenu(null);
    // No keyboard: the rows are moved by touch.
    if (editor.view.hasFocus()) editor.view.dom.blur();
    arrangingRef.current = true;
    setArranging(true);
    setError("");
  }
  // One block of the arrangement to another place: one transaction, one
  // undo step, like a drop (perform).
  function arrangeMove(pos: number, target: number) {
    remember([pos]);
    const done = perform("move", target);
    remember([]);
    setTick((n) => n + 1);
    return done;
  }
  // "Blöcke anordnen" from the page's menu (modules/app-shell/ui/workspace-app.tsx).
  const openArrange = useEffectEvent(startArranging);
  useSubscription(() => {
    if (!editor) return () => {};
    const dom = editor.view.dom;
    const open = () => openArrange();
    dom.addEventListener(ARRANGE_BLOCKS_EVENT, open);
    return () => dom.removeEventListener(ARRANGE_BLOCKS_EVENT, open);
  }, [editor]);
  useEventListener(picking ? globalThis.window : null, "keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented) stopPicking();
  });
  function startSelection(positions: number[], anchor = positions[0], head = positions[positions.length - 1], focus = true) {
    if (!editor || !positions.length) return;
    select(positions);
    anchorRef.current = anchor;
    headRef.current = head;
    selectingRef.current = true;
    setSelecting(true);
    // No caret while blocks are chosen: the keys act on the blocks.
    // (The text selection itself stays: the editor keeps track of it, and
    // a later click into the text must not find it changed behind its back.)
    if (editor.view.hasFocus()) editor.view.dom.blur();
    // Nor its highlight (#264): only the tint shows what is chosen.
    const dom = window.getSelection();
    if (dom?.rangeCount && dom.anchorNode && editor.view.dom.contains(dom.anchorNode)) dom.removeAllRanges();
    // (A menu opened with the choice takes the focus itself.) Only while
    // the blocks are still chosen: Esc and Enter in quick succession end the
    // choice before the next frame, and the caret Enter put into the text
    // keeps the focus – the keys typed next must not land here.
    if (focus) requestAnimationFrame(() => selectingRef.current && focusTarget.current?.focus({ preventScroll: true }));
  }
  function endSelection(caret: boolean) {
    const first = selected.current.length ? Math.min(...selected.current) : null;
    menuChose.current = false;
    selectingRef.current = false;
    setSelecting(false);
    anchorRef.current = headRef.current = null;
    select([]);
    if (caret && editor && !editor.isDestroyed && first !== null && first <= editor.state.doc.content.size) {
      try {
        // The text takes the focus now, not a frame later (TipTap's focus
        // command waits for one): keys typed right after Enter belong there,
        // not to the focus target the choice had.
        editor.view.dom.focus({ preventScroll: true });
        editor.chain().focus().setTextSelection(Math.min(first + 1, editor.state.doc.content.size)).scrollIntoView().run();
      } catch {}
    }
  }
  // The blocks with a handle, in document order.
  const handled = () =>
    editor ? documentBlocks(editor.state.doc).filter((b) => !listContainers.includes(b.node.type.name)) : [];
  // From the anchor to `head`: the run of neighbours on one level that
  // holds both (an outer block where they lie at different levels).
  function between(anchor: number, head: number): { positions: number[]; head: number } | null {
    if (!editor) return null;
    const blocks = documentBlocks(editor.state.doc);
    const byPosition = new Map(blocks.map((b) => [b.pos, b]));
    const chain = (pos: number) => {
      const list: DocumentBlock[] = [];
      for (let b = byPosition.get(pos); b; b = byPosition.get(b.parentPos)) list.unshift(b);
      return list;
    };
    const a = chain(anchor),
      h = chain(head);
    if (!a.length || !h.length) return null;
    let depth = 0;
    while (depth < a.length && depth < h.length && a[depth].pos === h[depth].pos) depth++;
    // One inside the other: the outer one.
    if (depth === a.length || depth === h.length) {
      const outer = a[depth - 1];
      return { positions: promote([outer.pos]), head: outer.pos };
    }
    const from = a[depth],
      to = h[depth];
    const lo = Math.min(from.pos, to.pos),
      hi = Math.max(from.pos, to.pos);
    const positions = blocks.filter((b) => b.parentPos === from.parentPos && b.pos >= lo && b.pos <= hi).map((b) => b.pos);
    // A list's items whole: the list.
    return { positions: promote(positions), head: to.pos };
  }
  function extendTo(pos: number) {
    const anchor = anchorRef.current ?? selected.current[0] ?? pos;
    const run = between(anchor, pos);
    if (run) startSelection(run.positions, anchor, run.head);
  }
  // ↑/↓: the block before or after the selection; ⇧: the selection grows
  // to the neighbour on the head's level (or its outer block at an edge).
  function step(direction: -1 | 1, extend: boolean) {
    if (!editor || !selected.current.length) return;
    const blocks = handled();
    const range = (() => {
      try {
        return blockRange(editor.state.doc, selected.current);
      } catch {
        return null;
      }
    })();
    if (!extend || !range) {
      const lo = Math.min(...selected.current);
      const hi = range ? range.to : Math.max(...selected.current) + 1;
      const next = direction < 0 ? blocks.filter((b) => b.pos < lo).at(-1) : blocks.find((b) => b.pos >= hi);
      if (next) startSelection([next.pos]);
      scrollToBlock(next?.pos);
      return;
    }
    const head = headRef.current ?? (direction < 0 ? range.from : range.blocks.at(-1)!.pos);
    const all = documentBlocks(editor.state.doc);
    const current = all.find((b) => b.pos === head);
    if (!current) return;
    const siblings = all.filter((b) => b.parentPos === current.parentPos);
    const index = siblings.findIndex((b) => b.pos === current.pos);
    const next = siblings[index + direction];
    const target = next ? next.pos : current.parentPos >= 0 ? current.parentPos : null;
    if (target === null) return;
    extendTo(target);
    scrollToBlock(target);
  }
  function scrollToBlock(pos?: number) {
    if (!editor || pos === undefined) return;
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ block: "nearest" });
  }
  // The chosen blocks as a slice, for the clipboard.
  function chosenSlice() {
    if (!editor) return null;
    try {
      const range = blockRange(editor.state.doc, selected.current);
      return editor.state.doc.slice(range.from, range.to);
    } catch {
      return null;
    }
  }
  // The chosen blocks as the clipboard holds them: HTML that the editor
  // reads back as the same blocks (also in another page), and plain text
  // for other apps.
  function clipboardData() {
    const slice = chosenSlice();
    if (!editor || !slice) return null;
    const { dom, text } = editor.view.serializeForClipboard(slice);
    return { html: dom.innerHTML, text };
  }
  // "Kopieren" and "Ausschneiden" in the block menu and the bar of the
  // selection mode (#263): what ⌘C and ⌘X do with chosen blocks.
  function toClipboard(cut: boolean) {
    if (!editor) return;
    const data = clipboardData();
    if (!data) return;
    if (cut && !editor.isEditable) return;
    const before = editor.state.doc;
    const positions = [...selected.current];
    const count = positions.length;
    const done = () => {
      if (editor.isDestroyed) return;
      if (cut && (!editor.isEditable || editor.state.doc !== before || selected.current.length !== count || positions.some((pos, i) => pos !== selected.current[i]))) {
        showToast({ text: t("Kopiert", "Copied") });
        return;
      }
      showToast({
        text: cut
          ? count === 1
            ? t("1 Block ausgeschnitten", "1 block cut")
            : t(`${count} Blöcke ausgeschnitten`, `${count} blocks cut`)
          : count === 1
            ? t("1 Block kopiert", "1 block copied")
            : t(`${count} Blöcke kopiert`, `${count} blocks copied`),
      });
      if (!cut) return;
      // The choice ends (as after ⌘X); the caret goes where they were.
      if (selectingRef.current) endSelection(false);
      remember(positions);
      perform("delete");
      if (pickingRef.current) select([]);
      else remember([]);
      setTick((n) => n + 1);
    };
    // The copy event of the click itself (synchronous, works in every
    // browser and the apps' web views) …
    let written = false;
    const write = (event: ClipboardEvent) => {
      if (!event.clipboardData) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      event.clipboardData.clearData();
      event.clipboardData.setData("text/html", data.html);
      event.clipboardData.setData("text/plain", data.text);
      written = true;
    };
    document.addEventListener("copy", write, true);
    try {
      document.execCommand("copy");
    } catch {
    } finally {
      document.removeEventListener("copy", write, true);
    }
    if (written) return done();
    // … else the asynchronous clipboard.
    const failed = () => setError(t("Die Zwischenablage ist nicht verfügbar.", "The clipboard is not available."));
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return failed();
    const writeClipboard = async () => {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([data.html], { type: "text/html" }),
          "text/plain": new Blob([data.text], { type: "text/plain" }),
        }),
      ]);
      done();
    };
    writeClipboard().catch(failed);
  }
  // Tab / ⇧Tab: what the keys do in the text, for the text of all chosen
  // blocks (lists nest, paragraphs and headings indent); the same blocks
  // stay chosen. Also "Einrücken" / "Ausrücken" in the menu (#302), there
  // in the touch selection mode too (its circles stay on the blocks).
  function indent(out: boolean) {
    if (!editor?.isEditable) return;
    const keep = (positions: number[]) => (pickingRef.current ? select(positions) : startSelection(positions));
    let range;
    try {
      range = blockRange(editor.state.doc, selected.current);
    } catch {
      return;
    }
    // Into the toggle before them, out of the one around them (#246): any
    // blocks, code and tables too; they stay chosen where they went.
    const nested = nestBlocks(editor.state, range.from, range.to, out);
    if (nested) {
      // A closed toggle opens (as with the caret in the text).
      applyBlockChange(editor, nested.into.length ? nested.tr.setMeta(toggleKey, { open: nested.into }) : nested.tr);
      editor.view.dom.blur();
      keep(nested.positions);
      return;
    }
    const text = textSelectionOver(editor.state, range.from, range.to);
    if (!text) return;
    const chosen = [...selected.current];
    editor.view.dispatch(editor.state.tr.setSelection(text));
    const positions = followBlocks(editor, chosen, () => pressTab(editor.view, out));
    editor.view.dom.blur();
    keep(positions.length ? positions : selected.current);
  }
  // Native listeners stay attached while using the latest editor actions.
  const startFromListener = useEffectEvent(startSelection);
  const endFromListener = useEffectEvent(endSelection);
  const blocksInBand = useEffectEvent(bandBlocks);
  const handledBlocks = useEffectEvent(handled);
  const readClipboard = useEffectEvent(clipboardData);
  const deleteSelection = useEffectEvent(() => perform("delete"));
  const clearSelection = useEffectEvent(() => select([]));
  // Nothing left chosen (deleted, moved away by someone else): the
  // selection ends.
  useLayoutSync(() => {
    if (selecting && selectingRef.current && !band && !selectionPositions.length) endFromListener(false);
  }, [selecting, band, selectionPositions]);
  const onSelectionKey = useEffectEvent((event: KeyboardEvent) => {
    if (!editor || !selectingRef.current) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key;
    const done = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (menu) {
      // ⇧↑/↓ while the menu is open (#264): it closes, the choice grows.
      if ((key === "ArrowUp" || key === "ArrowDown") && event.shiftKey && !mod && !event.altKey && !pickingRef.current) {
        done();
        menuChose.current = false;
        setMenu(null);
        step(key === "ArrowUp" ? -1 : 1, true);
        requestAnimationFrame(() => selectingRef.current && focusTarget.current?.focus({ preventScroll: true }));
      }
      // Esc before the focus reached the menu: the menu closes (not the
      // record dialog around it, which hears Esc before the menu).
      const inMenu = event.target instanceof Element && event.target.closest("[data-layer], [role='menu']");
      if (key === "Escape" && !inMenu) {
        done();
        closeMenu("escape");
      }
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("input, textarea, select, [contenteditable='true'], [role='menu'], [role='dialog'] [role='dialog']")) return;
    if (key === "Escape") {
      done();
      endSelection(false);
      // Back to the text where the selection was.
      return;
    }
    if (key === "ArrowUp" || key === "ArrowDown") {
      const direction = key === "ArrowUp" ? -1 : 1;
      done();
      if (mod && event.shiftKey) return shift(direction);
      return step(direction, event.shiftKey);
    }
    if (key === "Enter" && !mod) {
      done();
      return endSelection(true);
    }
    if (!editor.isEditable) return;
    if (key === "Delete" || key === "Backspace") {
      done();
      const first = Math.min(...selected.current);
      perform("delete");
      endSelection(false);
      editor.chain().focus().setTextSelection(Math.max(0, Math.min(first, editor.state.doc.content.size))).run();
      return;
    }
    if (mod && !event.shiftKey && !event.altKey && shortcutLetter(event) === "d") {
      done();
      return perform("duplicate");
    }
    if (mod && !event.shiftKey && shortcutLetter(event) === "a") {
      done();
      const top = documentBlocks(editor.state.doc).filter((b) => b.parentPos === -1).map((b) => b.pos);
      return startSelection(top);
    }
    if (key === "Tab") {
      done();
      return indent(event.shiftKey);
    }
    if ((key === "/" && !mod) || (mod && key === "/")) {
      done();
      const handle = surface.current?.querySelector<HTMLElement>(`.document-block-handle[data-block-pos="${Math.min(...selected.current)}"]`);
      if (handle) setMenu({ anchor: handle.getBoundingClientRect(), handle, view: "main" });
    }
  });
  // While blocks are chosen: their keys, the clipboard, and a click into
  // the text (or elsewhere) ends it.
  useSubscription(() => {
    if (!selecting || !editor) return () => {};
    const keydown = (event: KeyboardEvent) => onSelectionKey(event);
    const copy = (event: ClipboardEvent, cut: boolean) => {
      if (menu || !selectingRef.current || !event.clipboardData) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      const data = readClipboard();
      if (!data) return;
      event.preventDefault();
      event.clipboardData.clearData();
      event.clipboardData.setData("text/html", data.html);
      event.clipboardData.setData("text/plain", data.text);
      if (cut && editor.isEditable) {
        const first = Math.min(...selected.current);
        deleteSelection();
        endFromListener(false);
        editor.chain().focus().setTextSelection(Math.max(0, Math.min(first, editor.state.doc.content.size))).run();
      }
    };
    const onCopy = (event: ClipboardEvent) => copy(event, false);
    const onCut = (event: ClipboardEvent) => copy(event, true);
    // ⌘V: the copied blocks after the chosen ones.
    const onPaste = (event: ClipboardEvent) => {
      if (menu || !selectingRef.current || !editor.isEditable || !event.clipboardData) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      let range;
      try {
        range = blockRange(editor.state.doc, selected.current);
      } catch {
        return;
      }
      event.preventDefault();
      const html = event.clipboardData.getData("text/html"),
        text = event.clipboardData.getData("text/plain");
      const $at = editor.state.doc.resolve(range.to);
      const slice = parseFromClipboard(editor.view, text, html || null, false, $at);
      if (!slice) return;
      const tr = editor.state.tr.replaceRange(range.to, range.to, slice);
      endFromListener(false);
      applyBlockChange(editor, tr.scrollIntoView());
      editor.commands.focus();
    };
    const down = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".document-block-handle, .document-block-add, [role='menu'], .block-menu-sheet, .block-select-band")) return;
      // Inside the text: the caret goes there (the editor does that).
      endFromListener(false);
      // The editor's own selection is still the one from before the choice
      // (kept while blocks were chosen, e.g. across the items Tab nested). It
      // moves to the click now: read before the editor has taken the click –
      // ⌘A right after it, or the editor putting its selection back into the
      // page as it gains the focus – it chose the old blocks again.
      if (event.button === 0 && !event.shiftKey && target && editor.view.dom.contains(target)) {
        const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (at)
          try {
            editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(at.pos))));
          } catch {}
      }
    };
    window.addEventListener("keydown", keydown, true);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    document.addEventListener("pointerdown", down, true);
    const focus = () => selectingRef.current && endFromListener(false);
    editor.on("focus", focus);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("pointerdown", down, true);
      editor.off("focus", focus);
    };
  }, [selecting, editor, menu]);
  // Esc in a block chooses the block; ⌘A where the whole document is
  // already selected chooses all blocks. Only when nothing else took the
  // key (the "/" menu, a calculation hint, a dialog's own Esc).
  useSubscription(() => {
    if (!editor?.isEditable) return () => {};
    const host = surface.current;
    if (!host) return () => {};
    // Esc after every other handler of the editor (the "/" menu, a
    // calculation hint …): a plugin of the lowest priority. ProseMirror
    // itself marks every Esc as handled, so a DOM listener cannot tell.
    const escapeKey = new PluginKey("blockSelectionEscape");
    editor.registerPlugin(
      new Plugin({
        key: escapeKey,
        props: {
          handleKeyDown(view, event) {
            if (event.key !== "Escape" || event.isComposing || event.shiftKey || selectingRef.current || pickingRef.current) return false;
            // A click just before may not have reached the editor's selection yet.
            syncDomSelection(view);
            const blocks = handledBlocks();
            const known = new Set(blocks.map((b) => b.pos));
            const { selection } = view.state;
            // Where the caret is on screen (the editor's own selection can
            // lag behind a click that just moved it).
            let $at = selection.$from;
            const dom = window.getSelection();
            if (dom?.anchorNode && dom.isCollapsed && view.dom.contains(dom.anchorNode))
              try {
                $at = view.state.doc.resolve(view.posAtDOM(dom.anchorNode, dom.anchorOffset));
              } catch {}
            let pos: number | null =
              selection instanceof NodeSelection && known.has(selection.from) && $at.pos === selection.from ? selection.from : null;
            for (let d = $at.depth; pos === null && d > 0; d--) if (known.has($at.before(d))) pos = $at.before(d);
            if (pos === null) return false;
            startFromListener([pos]);
            return true;
          },
        },
      }),
    );
    // ⌘A (#264, like Notion): first the text of the block with the caret,
    // then all blocks of the page – only their tint, no text highlight.
    const all = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || shortcutLetter(event) !== "a") return;
      const target = event.target instanceof Element ? event.target : null;
      if (selectingRef.current || !target || !editor.view.dom.contains(target)) return;
      // Fields inside a block (a caption, a code editor) keep their own ⌘A.
      if (target.closest("input, textarea, select") || target.closest("[contenteditable]") !== editor.view.dom) return;
      // A click just before may not have reached the editor's selection yet
      // (Chromium sends its selectionchange up to a frame later): without
      // this, ⌘A right after a click chose the text of the block the caret
      // was in before.
      syncDomSelection(editor.view);
      const { selection } = editor.state;
      const { $from, $to } = selection;
      event.preventDefault();
      event.stopPropagation();
      if (selection instanceof TextSelection && $from.parent.isTextblock && $from.sameParent($to)) {
        const start = $from.start(),
          end = $from.end();
        if (selection.from > start || selection.to < end) {
          editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, start, end)));
          return;
        }
      }
      startFromListener(documentBlocks(editor.state.doc).filter((b) => b.parentPos === -1).map((b) => b.pos));
    };
    host.addEventListener("keydown", all, true);
    return () => {
      host.removeEventListener("keydown", all, true);
      if (!editor.isDestroyed) editor.unregisterPlugin(escapeKey);
    };
  }, [editor]);
  // The rectangle: pressed with the mouse in the page margin or empty space
  // (not on text, a control or a menu) and dragged; every block it touches
  // is chosen while dragging. A rectangle inside one container (a list, a
  // toggle, a callout) chooses the blocks inside it.
  useSubscription(() => {
    if (!editor?.isEditable || picking) return () => {};
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey) return;
      const host = surface.current;
      const target = event.target instanceof Element ? event.target : null;
      if (!host || !target || menu) return;
      const page = host.closest(FRAME);
      if (!page?.contains(target)) return;
      if (editor.view.dom.contains(target)) return;
      if (
        target.closest(
          "button, a, input, textarea, select, label, summary, [role='button'], [role='menu'], [role='dialog'] [role='dialog'], [contenteditable], .dropdown, .editor-toolbar, [draggable='true'], .page-header, .row-document-heading",
        )
      )
        return;
      const box = host.getBoundingClientRect();
      // Beside or below the document, not far above it.
      if (event.clientY < box.top - 24) return;
      const startX = event.clientX,
        startY = event.clientY;
      let active = false;
      const move = (e: PointerEvent) => {
        if (!active && Math.hypot(e.clientX - startX, e.clientY - startY) < 6) return;
        if (!active) {
          active = true;
          document.documentElement.classList.add("selecting-blocks-band");
        }
        e.preventDefault();
        const left = Math.min(startX, e.clientX),
          top = Math.min(startY, e.clientY),
          width = Math.abs(e.clientX - startX),
          height = Math.abs(e.clientY - startY);
        setBand({ host: layerHost(host), box: { left, top, width, height } });
        const positions = blocksInBand({ left, top, right: left + width, bottom: top + height });
        if (positions.length) startFromListener(positions);
        else if (selectingRef.current) {
          clearSelection();
        }
      };
      const up = () => {
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
        document.documentElement.classList.remove("selecting-blocks-band");
        setBand(null);
        if (active && !selected.current.length) endFromListener(false);
      };
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
    };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [editor, picking, menu]);
  // The blocks the rectangle (window coordinates) touches: its height
  // decides; the outermost level it covers more than one block of, or
  // the blocks inside the one container it lies in.
  function bandBlocks(rect: { left: number; top: number; right: number; bottom: number }) {
    const host = surface.current;
    if (!host || !editor) return [];
    const origin = host.getBoundingClientRect();
    const top = rect.top - origin.top,
      bottom = rect.bottom - origin.top;
    // Only rectangles that reach the column of the text or its margin.
    if (rect.right < origin.left - 200 || rect.left > origin.right + 200) return [];
    const touched = geometry.current.filter((b) => b.top < bottom && b.top + b.height > top);
    let level = touched.filter((b) => b.depth === 0);
    for (;;) {
      if (level.length !== 1) break;
      const only = level[0];
      const inside = touched.filter((b) => b.parentPos === only.pos);
      if (!inside.length) break;
      // The rectangle on the container's own first line (a toggle's title,
      // the start of a callout): the container itself.
      const firstInside = Math.min(...geometry.current.filter((b) => b.parentPos === only.pos).map((b) => b.top));
      if (!listContainers.includes(only.node.type.name) && top < firstInside) break;
      level = inside;
    }
    const positions = level.map((b) => b.pos).sort((a, b) => a - b);
    if (!positions.length) return [];
    // One run of neighbours (blocks hidden in between count too).
    const parent = level[0].parentPos;
    const lo = positions[0],
      hi = positions[positions.length - 1];
    return promote(
      documentBlocks(editor.state.doc)
        .filter((b) => b.parentPos === parent && b.pos >= lo && b.pos <= hi)
        .map((b) => b.pos),
    );
  }
  // "Turn into" (#238): the current block takes another form. Text blocks
  // change through the editor's commands on a text selection inside the
  // block, like the slash menu; toggles, equations, columns and pages
  // through modules/documents/block-turn.ts. Each entry finds its English name in the
  // search as well.
  function turnItems(block: DocumentBlock): BlockMenuItem[] {
    if (!editor) return [];
    const name = block.node.type.name,
      parent = byPos.get(block.parentPos)?.node.type.name;
    type Change = (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>;
    type Turn = { label: string; en: string; icon: ReactNode; active?: boolean; change: Change; shortcut?: string };
    const failed = () => setError(t("Dieser Block lässt sich nicht so umwandeln.", "This block cannot be turned into that."));
    const run = (selection: number | { from: number; to: number }, change: Change) => () => {
      if (!editor.isEditable) return;
      if (change(editor.chain().setTextSelection(selection)).run()) focusEditor();
      else failed();
    };
    const level = name === "heading" ? Number(block.node.attrs.level) : 0;
    const toggleLevel = name === "toggle" ? toggleHeading(block.node.attrs.heading) : null;
    const headingIcons = [<TextHOne key="i" />, <TextHTwo key="i" />, <TextHThree key="i" />, <TextHFour key="i" />];
    const headingTurns = (change: (n: 1 | 2 | 3 | 4) => Change, active: (n: number) => boolean): Turn[] =>
      ([1, 2, 3, 4] as const).map((n) => ({
        label: t(`Überschrift ${n}`, `Heading ${n}`),
        en: `heading ${n} h${n} überschrift`,
        icon: headingIcons[n - 1],
        active: active(n),
        change: change(n),
        shortcut: `Mod+Alt+${n}`,
      }));
    const toggleTurns = (active: (n: number | null) => boolean): Turn[] => [
      { label: t("Aufklappbarer Block", "Toggle"), en: "toggle list aufklappbar", icon: <CaretRight key="i" />, active: active(null), change: (c) => c.command(({ tr }) => blockToToggle(tr, block.pos, null)) },
      ...[1, 2, 3, 4].map((n) => ({
        label: t(`Aufklappbare Überschrift ${n}`, `Toggle heading ${n}`),
        en: `toggle heading ${n} aufklappbar überschrift`,
        icon: <CaretCircleRight key="i" />,
        active: active(n),
        change: ((c) => c.command(({ tr }) => blockToToggle(tr, block.pos, n))) satisfies Change,
      })),
    ];
    let turns: Turn[] = [];
    let at: number | { from: number; to: number } = block.end - 1;
    const textLike = name === "paragraph" || name === "heading" || name === "codeBlock";
    if (textLike && !listItems.includes(parent || ""))
      turns = [
        { label: t("Text", "Text"), en: "text paragraph absatz", icon: <TextT key="i" />, active: name === "paragraph", change: (c) => c.setParagraph(), shortcut: "Mod+Alt+0" },
        ...headingTurns((n) => (c) => c.setHeading({ level: n }), (n) => level === n),
        { label: t("Aufzählung", "Bulleted list"), en: "bulleted list bullet", icon: <ListBullets key="i" />, change: (c) => c.setParagraph().toggleBulletList(), shortcut: "Mod+Shift+8" },
        { label: t("Nummerierte Liste", "Numbered list"), en: "numbered list ordered", icon: <ListNumbers key="i" />, change: (c) => c.setParagraph().toggleOrderedList(), shortcut: "Mod+Shift+7" },
        { label: t("Aufgabenliste", "Task list"), en: "task list todo checkbox", icon: <CheckSquare key="i" />, change: (c) => c.setParagraph().toggleTaskList(), shortcut: "Mod+Shift+9" },
        // Its text becomes the title (#230).
        ...(name !== "codeBlock" ? toggleTurns(() => false) : []),
        { label: t("Zitat", "Quote"), en: "quote blockquote", icon: <Quotes key="i" />, change: (c) => c.wrapIn("blockquote"), shortcut: "Mod+Shift+B" },
        { label: t("Hinweis", "Callout"), en: "callout note", icon: <Info key="i" />, change: (c) => c.wrapIn("callout", { type: "note" }) },
        { label: t("Code", "Code"), en: "code", icon: <Code key="i" />, active: name === "codeBlock", change: (c) => c.setCodeBlock(), shortcut: "Mod+Alt+C" },
        { label: t("Formel", "Block equation"), en: "block equation math formula latex", icon: <MathOperations key="i" />, change: (c) => c.command(({ tr }) => blockToMath(tr, block.pos)) },
      ];
    else if (listItems.includes(name)) {
      at = block.pos + 2;
      turns = [
        { label: t("Text", "Text"), en: "text paragraph", icon: <TextT key="i" />, change: (c) => c.command(turnIntoText) },
        { label: t("Aufzählung", "Bulleted list"), en: "bulleted list bullet", icon: <ListBullets key="i" />, active: parent === "bulletList", change: (c) => c.toggleBulletList(), shortcut: "Mod+Shift+8" },
        { label: t("Nummerierte Liste", "Numbered list"), en: "numbered list ordered", icon: <ListNumbers key="i" />, active: parent === "orderedList", change: (c) => c.toggleOrderedList(), shortcut: "Mod+Shift+7" },
        { label: t("Aufgabenliste", "Task list"), en: "task list todo", icon: <CheckSquare key="i" />, active: parent === "taskList", change: (c) => c.toggleTaskList(), shortcut: "Mod+Shift+9" },
        // The item's text becomes the title, its sub-list the content (#230).
        ...toggleTurns(() => false),
      ];
    } else if (name === "blockquote" || name === "callout") {
      at = { from: block.pos + 2, to: block.end - 2 };
      turns = [
        { label: t("Text", "Text"), en: "text paragraph", icon: <TextT key="i" />, change: (c) => c.lift(name) },
        name === "blockquote"
          ? { label: t("Hinweis", "Callout"), en: "callout note", icon: <Info key="i" />, change: (c) => c.lift(name).wrapIn("callout", { type: "note" }) }
          : { label: t("Zitat", "Quote"), en: "quote blockquote", icon: <Quotes key="i" />, change: (c) => c.lift(name).wrapIn("blockquote") },
      ];
    } else if (name === "toggle") {
      // A toggle into another block (#244): its title becomes the block's
      // text, its content follows on the same level.
      const into = (kind: TitleBlock): Change => (c) => c.command(({ tr }) => toggleToBlock(tr, block.pos, kind));
      turns = [
        { label: t("Text", "Text"), en: "text paragraph", icon: <TextT key="i" />, change: into({ type: "paragraph" }) },
        ...headingTurns((n) => into({ type: "heading", level: n }), () => false).map((turn) => ({ ...turn, shortcut: undefined })),
        { label: t("Aufzählung", "Bulleted list"), en: "bulleted list bullet", icon: <ListBullets key="i" />, change: into({ type: "bulletList" }) },
        { label: t("Nummerierte Liste", "Numbered list"), en: "numbered list ordered", icon: <ListNumbers key="i" />, change: into({ type: "orderedList" }) },
        { label: t("Aufgabenliste", "Task list"), en: "task list todo", icon: <CheckSquare key="i" />, change: into({ type: "taskList" }) },
        ...toggleTurns((n) => n === toggleLevel),
        { label: t("Zitat", "Quote"), en: "quote blockquote", icon: <Quotes key="i" />, change: into({ type: "blockquote" }) },
        { label: t("Hinweis", "Callout"), en: "callout note", icon: <Info key="i" />, change: into({ type: "callout" }) },
        { label: t("Code", "Code"), en: "code", icon: <Code key="i" />, change: into({ type: "codeBlock" }) },
        { label: t("Formel", "Block equation"), en: "block equation math formula", icon: <MathOperations key="i" />, change: into({ type: "mathBlock" }) },
      ];
    } else if (name === "tabs") {
      // Tabs (#272) back into plain blocks: each title a heading, its
      // content below.
      turns = [
        {
          label: t("Überschriften mit Inhalt", "Headings with content"),
          en: "headings content text untabbed überschriften",
          icon: <TextHThree key="i" />,
          change: (c) => c.command(({ tr }) => tabsToBlocks(tr, block.pos)),
        },
      ];
    }
    const items: BlockMenuItem[] = turns.map(({ label, en, icon, active, change, shortcut }) => ({
      label,
      icon,
      keywords: en,
      shortcut: active ? undefined : shortcut,
      checked: !!active,
      disabled: !!active,
      // A toggle is changed by its position, not through a text selection.
      run:
        name === "toggle" || name === "tabs"
          ? () => {
              if (!editor.isEditable) return;
              if (change(editor.chain()).run()) focusEditor();
              else failed();
            }
          : run(at, change),
    }));
    return items;
  }
  const selectionActions = {
    focusEditor, perform, shift, indent, toClipboard, startPicking, startArranging, setAllTasks, deleteChecked,
    turnIntoPage: () => {
      onTurnIntoPage?.([...selected.current]).catch((e) => setError(documentError(e)));
    },
  };
  type SelectionItem = BlockMenuItem | (Omit<Extract<BlockMenuItem, { label: string }>, "run"> & {
    onSelect: (actions: typeof selectionActions) => void;
  });
  function bindSelectionActions(items: SelectionItem[]): BlockMenuItem[] {
    return items.map((item) => {
      if (item === "separator" || !("onSelect" in item)) return item;
      const { onSelect, ...entry } = item;
      return { ...entry, run: () => onSelect(selectionActions) };
    });
  }
  // The order of the "Turn into" level, as Notion lists it: text, headings,
  // page, the lists, toggle, code, quote, callout, equation, then toggle
  // headings, columns and tabs. Entries of another kind keep their order.
  function turnOrder(list: BlockMenuItem[]): BlockMenuItem[] {
    const rank = (item: BlockMenuItem) => {
      if (item === "separator" || !("keywords" in item)) return 99;
      const k = item.keywords || "";
      const heading = /^heading ([1-4])/.exec(k);
      if (heading) return 1 + Number(heading[1]);
      const toggleHeading = /^toggle heading ([1-4])/.exec(k);
      if (toggleHeading) return 20 + Number(toggleHeading[1]);
      const columns = /^([2-5]) columns/.exec(k);
      if (columns) return 30 + Number(columns[1]);
      const order = ["text", "", "", "", "", "", "page ", "bulleted", "numbered", "task list", "toggle list", "code", "quote", "callout", "block equation"];
      const index = order.findIndex((start) => start && k.startsWith(start));
      if (index >= 0) return index;
      return k.startsWith("tabs") ? 40 : 99;
    };
    return list.map((item, index) => ({ item, index })).sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index).map((entry) => entry.item);
  }
  // "Turn into" for one or more blocks: a page and columns.
  function wholeTurnItems(): BlockMenuItem[] {
    if (!editor || !rangeValid) return [];
    const items: SelectionItem[] = [];
    const range = blockRange(editor.state.doc, selectionPositions);
    if (onTurnIntoPage && !range.blocks.some((b) => hasLinkedBlocks(b.node)))
      items.push({
        icon: <FileText />,
        label: t("Seite", "Page"),
        keywords: "page sub-page subpage unterseite",
        onSelect: (actions) => actions.turnIntoPage(),
      });
    const columnsFit = (count: number) => {
      try {
        return blocksToColumns(editor.state.tr, range.from, range.to, count);
      } catch {
        return false;
      }
    };
    for (let count = 2; count <= MAX_COLUMNS; count++)
      if (columnsFit(count))
        items.push({
          icon: <Columns />,
          label: t(`${count} Spalten`, `${count} columns`),
          keywords: `${count} columns spalten`,
          onSelect: (actions) => {
            if (!editor.isEditable) return;
            const tr = editor.state.tr;
            if (!blocksToColumns(tr, range.from, range.to, count))
              return setError(t("Diese Blöcke lassen sich nicht in Spalten setzen.", "These blocks cannot be put into columns."));
            applyBlockChange(editor, tr.scrollIntoView());
            actions.focusEditor();
          },
        });
    // Tabs (#272): each heading among the blocks starts a tab.
    const tabsFit = (() => {
      try {
        return blocksToTabs(editor.state.tr, range.from, range.to, (n) => t(`Tab ${n}`, `Tab ${n}`));
      } catch {
        return false;
      }
    })();
    if (tabsFit)
      items.push({
        icon: <TabsIcon />,
        label: t("Tabs", "Tabs"),
        keywords: "tabs reiter registerkarten",
        onSelect: (actions) => {
          if (!editor.isEditable) return;
          const tr = editor.state.tr;
          if (!blocksToTabs(tr, range.from, range.to, (n) => t(`Tab ${n}`, `Tab ${n}`)))
            return setError(t("Diese Blöcke lassen sich nicht in Tabs setzen.", "These blocks cannot be put into tabs."));
          applyBlockChange(editor, tr.scrollIntoView());
          actions.focusEditor();
        },
      });
    return bindSelectionActions(items);
  }
  // "Farbe" (#238): text or background colour of the blocks, ten each.
  function colorItems(blocks: DocumentBlock[]): BlockMenuItem[] {
    const labels = blockColorLabels(t);
    const values = new Set<string | null>();
    for (const b of blocks)
      if (["bulletList", "orderedList", "taskList"].includes(b.node.type.name)) b.node.forEach((item) => values.add(blockColor(item.attrs.blockColor)));
      else values.add(blockColor(b.node.attrs.blockColor));
    const current = values.size === 1 ? [...values][0] : undefined;
    const paint = (value: string | null) => () => {
      if (!editor?.isEditable) return;
      const tr = editor.state.tr;
      if (!setBlockColors(tr, blocks.map((b) => b.pos), value)) return;
      rememberBlockColor(value);
      editor.view.dispatch(tr.setMeta(BLOCK_SELECTION_META, [...selected.current]));
      setTick((n) => n + 1);
    };
    // `recent`: the "Last used" entry, named so for screen readers and search.
    const entry = (value: string | null, background: boolean, recent = false): BlockMenuItem => {
      const name = BLOCK_COLOR_NAMES.find((name) => name === value?.replace("-background", ""));
      const label = background
        ? name
          ? t(`${labels[name]} (Hintergrund)`, `${labels[name]} background`)
          : t("Standardhintergrund", "Default background")
        : name
          ? t(`${labels[name]} (Text)`, `${labels[name]} text`)
          : t("Standardtext", "Default text");
      const keywords = `${name || "default"} ${background ? "background hintergrund" : "text colour color farbe"}`;
      return {
        icon: (
          <span className={`block-menu-color inline-grid place-items-center w-fixed-20 h-fixed-20 [font-size:var(--text-fixed-sm)] [font-weight:600] [line-height:1]${background ? " background" : ""}`} data-block-color-swatch={name || "default"} aria-hidden>
            A
          </span>
        ),
        // Named with what they colour, as Notion's: "Red text", "Red background".
        label,
        ariaLabel: recent ? t(`Zuletzt verwendet: ${label}`, `Last used: ${label}`) : undefined,
        keywords: recent ? `last used ${keywords}` : keywords,
        checked: current === value,
        run: paint(value),
      };
    };
    // The colour applied last from this menu, one click away.
    const last = lastBlockColor();
    const lastEntry: BlockMenuItem[] = last === undefined ? [] : [{ heading: t("Zuletzt verwendet", "Last used") }, entry(last, !!last?.endsWith("-background"), true)];
    return [
      ...lastEntry,
      { heading: t("Textfarbe", "Text colour") },
      entry(null, false),
      ...BLOCK_COLOR_NAMES.map((name) => entry(name, false)),
      { heading: t("Hintergrundfarbe", "Background colour") },
      entry(null, true),
      ...BLOCK_COLOR_NAMES.map((name) => entry(`${name}-background`, true)),
    ];
  }
  // "Verschieben nach …" (#1315; before only below the headings, #238):
  // the top and the end of the page and below every block on its top
  // level – headings stand out with their level, the rest shows a line of
  // its text. Every place one tap away, without dragging.
  function moveItems(): BlockMenuItem[] {
    if (!editor || !rangeValid) return [];
    const range = blockRange(editor.state.doc, selectionPositions);
    const fits = (target: number) => {
      if (target === range.from || target === range.to) return false;
      try {
        changeBlocks(editor.state, selectionPositions, "move", target);
        return true;
      } catch {
        return false;
      }
    };
    const items: SelectionItem[] = [];
    if (fits(0))
      items.push({ icon: <ArrowLineUp />, label: t("An den Anfang", "To the top"), keywords: "top start anfang", onSelect: (actions) => actions.perform("move", 0) });
    const end = editor.state.doc.content.size;
    for (const b of all) {
      if (b.parentPos !== -1 || (b.pos >= range.from && b.end <= range.to)) continue;
      // Below the last block is the end (its own entry).
      if (b.end === end || isBlankParagraph(b.node) || !fits(b.end)) continue;
      const heading = b.node.type.name === "heading";
      const level = Number(b.node.attrs.level) || 1;
      const text = blockPreview(b.node, 50) || blockTypeName(b.node, editor.state.doc);
      items.push({
        icon: heading ? (level === 1 ? <TextHOne /> : level === 2 ? <TextHTwo /> : <TextHThree />) : <ArrowBendDownRight />,
        label: t(`Unter „${text}“`, `Below “${text}”`),
        keywords: `${b.node.textContent.slice(0, 200)} below unter`,
        indent: heading ? Math.min(level, 3) - 1 : undefined,
        onSelect: (actions) => actions.perform("move", b.end),
      });
    }
    if (fits(end))
      items.push({ icon: <ArrowLineDown />, label: t("Ans Ende", "To the end"), keywords: "end bottom ende", onSelect: (actions) => actions.perform("move", end) });
    return bindSelectionActions(items);
  }
  function menuViews() {
    const views: Record<string, BlockMenuView> = {};
    if (!editor) return views;
    const only = selectionPositions.length === 1 ? byPos.get(selectionPositions[0]) : undefined;
    const many = selectionPositions.length > 1;
    const chosenBlocks = all.filter((b) => selectionPositions.includes(b.pos));
    const items: SelectionItem[] = [];
    // What the main level leaves out (Notion's short list): reached through
    // "More" and through the search. Their keyboard shortcuts stay.
    const more: SelectionItem[] = [];
    // "Turn into": the block types (one block), then a page and columns.
    const turns = turnOrder([...(only ? turnItems(only) : []), ...wholeTurnItems()]);
    if (turns.length) {
      items.push({ icon: <ArrowsClockwise />, label: t("Umwandeln in …", "Turn into …"), keywords: "turn into convert umwandeln", view: "turn" });
      views.turn = { title: t("Umwandeln in …", "Turn into …"), items: turns };
    }
    // Two or three chosen blocks side by side: each in a column of its own.
    const besides = many && editor.isEditable && rangeValid ? blockRange(editor.state.doc, selectionPositions) : null;
    if (besides && besides.blocks.length <= MAX_COLUMNS && blocksToColumns(editor.state.tr, besides.from, besides.to, besides.blocks.length))
      items.push({
        icon: <Columns />,
        label: t("Nebeneinander", "Side by side"),
        keywords: "side by side nebeneinander columns spalten",
        onSelect: (actions) => {
          const tr = editor.state.tr;
          if (!blocksToColumns(tr, besides.from, besides.to, besides.blocks.length))
            return setError(t("Diese Blöcke lassen sich nicht in Spalten setzen.", "These blocks cannot be put into columns."));
          applyBlockChange(editor, tr.scrollIntoView());
          actions.focusEditor();
        },
      });
    // All tasks at once (#309): the checklist of a task, or the tasks in
    // the chosen blocks – back to open (a packing list used again) or done.
    const taskPositions = editor.isEditable ? blockMenuTasks(editor.state.doc, selectionPositions) : [];
    if (taskPositions.length) {
      items.push({
        icon: <Square />,
        label: t("Alle als offen markieren", "Mark all as open"),
        keywords: "reset uncheck untick open all tasks zurücksetzen aufgaben",
        disabled: !canBulkTasks(editor.state.doc, taskPositions, "open"),
        onSelect: (actions) => actions.setAllTasks(taskPositions, "open"),
      });
      items.push({
        icon: <CheckSquareOffset />,
        label: t("Alle abhaken", "Check all"),
        keywords: "check tick done complete all tasks erledigt aufgaben",
        disabled: !canBulkTasks(editor.state.doc, taskPositions, "done"),
        onSelect: (actions) => actions.setAllTasks(taskPositions, "done"),
      });
      // The checked ones out (#1052), after a question with the count.
      items.push({
        icon: <ListChecks />,
        label: t("Erledigte löschen", "Delete checked items"),
        keywords: "delete remove clear checked done completed tasks erledigte löschen entfernen aufgaben",
        danger: true,
        disabled: !canDeleteChecked(editor.state.doc, taskPositions),
        onSelect: (actions) => actions.deleteChecked(taskPositions).catch(documentFailed),
      });
    }
    // Block colours (#238): text and background, for the blocks that take one.
    if (chosenBlocks.length && chosenBlocks.every((b) => colorable(b.node))) {
      items.push({ icon: <Palette />, label: t("Farbe", "Colour"), keywords: "colour color farbe background hintergrund", view: "blockColor" });
      views.blockColor = { title: t("Farbe", "Colour"), items: colorItems(chosenBlocks) };
    }
    // From the text menu's "…": its rarer formatting (superscript, align …).
    if (menu?.format) {
      items.push({ icon: <TextAa />, label: t("Formatieren", "Format"), keywords: "format formatieren superscript subscript align", view: "format" });
      views.format = { title: t("Formatieren", "Format"), items: menu.format };
    }
    if (only?.node.type.name === "callout") {
      const labels = calloutLabels(t);
      items.push({ icon: <Info />, label: t("Hinweistyp", "Callout type"), view: "callout" });
      views.callout = {
        title: t("Hinweistyp", "Callout type"),
        items: CALLOUT_TYPES.map((type) => ({
          icon: <span className="block-menu-swatch w-fixed-14 h-fixed-14 rounded-[theme(--spacing-fixed-4)] [background:var(--callout)]" data-callout={type} aria-hidden />,
          label: labels[type],
          checked: calloutType(only.node.attrs.type) === type,
          run: () => setAttribute(only, { type }),
        })),
      };
      // Its own symbol and colour (issue #72). With a symbol it is a plain
      // box with that emoji; without one, the kind's title and icon.
      const icon = calloutIcon(only.node.attrs.icon),
        color = calloutColor(only.node.attrs.color),
        colorLabels = calloutColorLabels(t);
      items.push({ icon: <Smiley />, label: t("Symbol", "Symbol"), view: "calloutSymbol" });
      views.calloutSymbol = {
        title: t("Symbol", "Symbol"),
        items: [
          {
            icon: icon ? <span className="block-menu-emoji w-fixed-16 text-[length:theme(--spacing-fixed-15)] [line-height:1] text-center" aria-hidden>{icon}</span> : <Smiley />,
            label: icon ? t("Anderes Emoji oder Zeichen …", "Other emoji or character …") : t("Emoji oder Zeichen wählen …", "Choose emoji or character …"),
            run: () => {
              setOwnSymbol(icon || "");
              setSymbolFor(only.pos);
            },
          },
          {
            icon: <SmileyXEyes />,
            label: t("Symbol entfernen", "Remove symbol"),
            disabled: !icon,
            run: () => setAttribute(only, { icon: null }),
          },
        ],
        note: t("Ohne eigenes Symbol zeigt der Hinweis Titel und Symbol seines Typs.", "Without a symbol of its own, the callout shows the title and icon of its type."),
      };
      items.push({ icon: <Palette />, label: t("Farbe", "Colour"), view: "calloutColor" });
      views.calloutColor = {
        title: t("Farbe", "Colour"),
        items: [
          {
            icon: <span className="block-menu-swatch w-fixed-14 h-fixed-14 rounded-[theme(--spacing-fixed-4)] [background:var(--callout)]" data-callout={calloutType(only.node.attrs.type)} aria-hidden />,
            label: t("Standard", "Default"),
            checked: !color,
            run: () => setAttribute(only, { color: null }),
          },
          ...CALLOUT_COLOR_NAMES.map((name) => ({
            icon: <span className="block-menu-swatch w-fixed-14 h-fixed-14 rounded-[theme(--spacing-fixed-4)] [background:var(--callout)]" style={{ background: CALLOUT_COLORS[name] }} aria-hidden />,
            label: colorLabels[name],
            checked: color === name,
            run: () => setAttribute(only, { color: name }),
          })),
        ],
      };
    }
    // A table (Notion's block menu): its header row and column as switches,
    // and turning it into a database.
    if (only?.node.type.name === "table" && editor.isEditable) {
      const table = tableAt(editor.state.doc, only.pos);
      if (table) {
        const headers = tableHeaders(table);
        const toggle = (kind: "row" | "column") => () => {
          if (!editor.isEditable) return;
          toggleHeaderLine(only.pos, kind)(editor.state, editor.view.dispatch);
          setTick((n) => n + 1);
        };
        items.push(
          { icon: <Rows />, label: t("Kopfzeile", "Header row"), keywords: "header row kopfzeile überschrift", checked: headers.row, stay: true, run: toggle("row") },
          { icon: <Columns />, label: t("Kopfspalte", "Header column"), keywords: "header column kopfspalte", checked: headers.column, stay: true, run: toggle("column") },
        );
        if (onTableToDatabase)
          items.push({ icon: <Database />, label: t("In Datenbank umwandeln", "Convert to database"), keywords: "database datenbank convert umwandeln", run: () => onTableToDatabase(only.pos) });
      }
    }
    // A spreadsheet card (.csv, .xlsx, .numbers) as an embedded table (#790); not an
    // .xls, which Flowplan cannot read (its card says "download only").
    let offlineNote: string | undefined;
    if (only?.node.type.name === "media" && only.node.attrs.kind === "sheet" && onSheetToTable && editor.isEditable && isPreviewableSheet(String(only.node.attrs.title || ""))) {
      const offline = deviceOffline();
      if (offline) offlineNote = offlineNotice();
      items.push({
        icon: <Table />,
        label: t("In Tabelle umwandeln", "Convert to table"),
        keywords: "convert table database tabelle datenbank umwandeln excel csv",
        disabled: offline,
        run: () => onSheetToTable(only.pos),
      });
    }
    // The uploaded file's stored name (#1138): downloads, search and the
    // media library show it.
    if (onRenameFile && only && ["media", "image"].includes(only.node.type.name) && renamableFileId(only.node.attrs.src) && editor.isEditable)
      items.push({
        icon: <PencilSimple />,
        label: t("Umbenennen", "Rename"),
        keywords: "rename file name datei umbenennen dateiname",
        run: () => onRenameFile(only.pos),
      });
    // Another content under the same address (#1659).
    if (onRenameFile && only && ["media", "image"].includes(only.node.type.name) && renamableFileId(only.node.attrs.src) && editor.isEditable) {
      const file = { id: renamableFileId(only.node.attrs.src)!, name: String(only.node.attrs.title || only.node.attrs.alt || ""), ...(only.node.type.name === "image" && { mime: "image/*" }) };
      items.push(
        {
          icon: <UploadSimple />,
          label: t("Neue Version hochladen …", "Upload new version …"),
          keywords: "replace file version upload datei ersetzen hochladen",
          run: () => uploadFileVersion(file),
        },
        {
          icon: <ClockCounterClockwise />,
          label: t("Versionen …", "Versions …"),
          keywords: "file versions history restore datei versionen verlauf wiederherstellen",
          run: () => openFileVersions(file),
        },
      );
    }
    if (only?.node.type.name === "media") {
      items.push({ icon: <ArrowsOutLineHorizontal />, label: t("Breite", "Width"), view: "width" });
      views.width = {
        title: t("Breite", "Width"),
        items: MEDIA_WIDTHS.map((w) => ({
          icon: <ArrowsOutLineHorizontal />,
          label: `${w} %`,
          checked: Number(only.node.attrs.width || 100) === w,
          run: () => setAttribute(only, { width: w }),
        })),
      };
    }
    // A file block at the content's full width or as the small card (#1000).
    if (only?.node.type.name === "media" && isFileCardKind(only.node.attrs.kind) && editor.isEditable) {
      const compact = fileBlockDisplay(only.node.attrs.display) === "compact";
      items.push({
        icon: <Rows />,
        label: t("Kompakt", "Compact"),
        keywords: "compact small card full width kompakt klein karte volle breite",
        checked: compact,
        stay: true,
        run: () => setAttribute(only, { display: compact ? "full" : "compact" }),
      });
    }
    // Page links as cards or chips (#1000): the one right-clicked, or all in
    // the chosen blocks.
    const chipPos = menu?.chip;
    const chipAt = chipPos !== undefined ? editor.state.doc.nodeAt(chipPos) : null;
    const chipRanges =
      chipPos !== undefined && chipAt?.type.name === PAGE_CHIP
        ? [{ from: chipPos, to: chipPos + chipAt.nodeSize }]
        : chosenBlocks.map((b) => ({ from: b.pos, to: b.pos + b.node.nodeSize }));
    const chips = editor.isEditable ? chipsIn(editor.state.doc, chipRanges) : [];
    if (chips.length) {
      const shown = new Set(chips.map((c) => chipDisplay(c.node.attrs.display)));
      const label = chips.length > 1 ? t("Seitenlinks anzeigen", "Show page links") : t("Seitenlink anzeigen", "Show page link");
      const show = (display: ChipDisplay) => {
        const tr = editor.state.tr;
        if (!setChipDisplay(tr, chipRanges, display)) return;
        editor.view.dispatch(tr.setMeta(BLOCK_SELECTION_META, [...selected.current]));
        setTick((n) => n + 1);
      };
      items.push({ icon: <Rectangle />, label, keywords: "page link card chip karte seitenlink anzeigen display", view: "pageLinks" });
      views.pageLinks = {
        title: label,
        items: [
          { icon: <Rectangle />, label: t("Als Karte", "Show as card"), checked: shown.size === 1 && shown.has("card"), run: () => show("card") },
          { icon: <TagSimple />, label: t("Als Chip", "Show as chip"), checked: shown.size === 1 && shown.has("chip"), run: () => show("chip") },
        ],
      };
    }
    // A linked database's block options (#852): compact (no header and no
    // toolbar for everyone reading the page), without a frame (#1347) and
    // full width; a compact one keeps its search here.
    if (only?.node.type.name === "linkedDatabase" && editor.isEditable) {
      const options = linkedBlockOptions(only.node.attrs);
      items.push({
        icon: <Rows />,
        label: t("Kompakt", "Compact"),
        keywords: "compact clean minimal header toolbar kompakt kopfzeile leiste",
        checked: options.compact,
        stay: true,
        run: () => setAttribute(only, { compact: !options.compact }),
      });
      // Only the frame (#1347): header, tabs and toolbar stay. A compact
      // block has no frame anyway.
      if (!options.compact)
        items.push({
          icon: <SelectionIcon />,
          label: t("Ohne Rahmen", "No border"),
          keywords: "border frame borderless outline rahmen ohne rand",
          checked: options.borderless,
          stay: true,
          run: () => setAttribute(only, { borderless: !options.borderless }),
        });
      items.push({
        icon: <ArrowsOutLineHorizontal />,
        label: t("Volle Breite", "Full width"),
        keywords: "full width wide breit volle breite",
        checked: options.fullWidth,
        stay: true,
        run: () => setAttribute(only, { fullWidth: !options.fullWidth }),
      });
      if (options.compact)
        items.push({
          icon: <MagnifyingGlass />,
          label: t("Suchen", "Search"),
          keywords: "search find suchen",
          // After the menu has given the focus back to its button.
          run: () =>
            setTimeout(() => {
              if (!editor || editor.isDestroyed) return;
              const dom = editor.view.nodeDOM(only.pos);
              const block = dom instanceof HTMLElement ? dom.querySelector(".linked-database") : null;
              block?.dispatchEvent(new CustomEvent(LINKED_SEARCH_EVENT));
            }, 60),
        });
    }
    // Captions of images, tables and code (modules/document-model/block-captions.ts).
    if (only && CAPTION_KINDS[only.node.type.name]) {
      const caption = captionText(only.node.attrs.caption);
      // After the menu has closed (the sheet keeps the focus until then).
      const edit = () => setTimeout(() => editor && !editor.isDestroyed && editCaption(editor.view, only.pos), 60);
      items.push({ icon: <Subtitles />, label: caption ? t("Beschriftung bearbeiten", "Edit caption") : t("Beschriftung hinzufügen", "Add caption"), run: edit });
      if (only.node.attrs.caption !== null)
        items.push({ icon: <SubtitlesSlash />, label: t("Beschriftung entfernen", "Remove caption"), run: () => setAttribute(only, { caption: null }) });
      // The caption also as the image's description for screen readers.
      if (only.node.type.name === "image" && caption && caption !== only.node.attrs.alt)
        items.push({ icon: <Subtitles />, label: t("Beschriftung als Alternativtext", "Use caption as alt text"), run: () => setAttribute(only, { alt: caption }) });
    }
    // Text direction: automatic (by the text), left to right, right to left
    // – for the blocks and everything inside them.
    const turnable = all
      .filter((b) => selectionPositions.includes(b.pos))
      .filter((b) => {
        if (TEXT_DIRECTION_TYPES.includes(b.node.type.name)) return true;
        let inside = false;
        b.node.descendants((n) => {
          if (TEXT_DIRECTION_TYPES.includes(n.type.name)) inside = true;
          return !inside;
        });
        return inside;
      });
    if (turnable.length) {
      const values = new Set(turnable.map((b) => textDirection(b.node.attrs.dir) || ""));
      const value = values.size === 1 ? [...values][0] : "mixed";
      more.push({ icon: <ArrowsLeftRight />, label: t("Textrichtung", "Text direction"), view: "direction" });
      views.direction = {
        title: t("Textrichtung", "Text direction"),
        items: ([
          ["", t("Automatisch", "Automatic")],
          ["ltr", t("Links nach rechts", "Left to right")],
          ["rtl", t("Rechts nach links", "Right to left")],
        ] as const).map(([dir, label]) => ({
          icon: <ArrowsLeftRight />,
          label,
          checked: value === dir,
          run: () => setDirection(turnable, dir || null),
        })),
      };
    }
    // Indent and outdent (#302): what Tab / ⇧Tab do, without a keyboard –
    // for all chosen blocks that can move, in one step.
    if (editor.isEditable) {
      more.push({
        icon: <TextIndent />,
        label: t("Einrücken", "Indent"),
        keywords: "indent nest einrücken tab",
        disabled: !canShiftBlocks(editor.state, selectionPositions, false),
        onSelect: (actions) => actions.indent(false),
        shortcut: "Tab",
      });
      more.push({
        icon: <TextOutdent />,
        label: t("Ausrücken", "Outdent"),
        keywords: "outdent unindent lift ausrücken",
        disabled: !canShiftBlocks(editor.state, selectionPositions, true),
        onSelect: (actions) => actions.indent(true),
        shortcut: "Shift+Tab",
      });
    }
    // Moving: on phones on this level (no shortcuts there, dragging needs
    // a hold); with a mouse in a flyout, next to their shortcuts (#238).
    const moves: SelectionItem[] = [
      // On phones the sheet stays open for the next step (#1315).
      { icon: <ArrowUp />, label: t("Nach oben", "Move up"), keywords: "move up", disabled: !up, onSelect: (actions) => actions.shift(-1), shortcut: "Mod+Shift+ArrowUp", stay: phone },
      { icon: <ArrowDown />, label: t("Nach unten", "Move down"), keywords: "move down", disabled: !down, onSelect: (actions) => actions.shift(1), shortcut: "Mod+Shift+ArrowDown", stay: phone },
      { icon: <ArrowBendDownRight />, label: t("Verschieben nach …", "Move to …"), keywords: "move to below unter nach", disabled: !rangeValid, view: "move" },
    ];
    const destinations = moveItems();
    views.move = {
      title: t("Verschieben nach …", "Move to …"),
      items: destinations,
      note: destinations.length ? undefined : t("Keine andere Stelle möglich.", "No other place available."),
    };
    // Copy and cut (#263): as ⌘C and ⌘X on chosen blocks.
    more.push({
      icon: <CopySimple />,
      label: t("Kopieren", "Copy"),
      keywords: "copy kopieren clipboard zwischenablage",
      disabled: !rangeValid,
      onSelect: (actions) => actions.toClipboard(false),
      shortcut: "Mod+C",
    });
    more.push({
      icon: <Scissors />,
      label: t("Ausschneiden", "Cut"),
      keywords: "cut ausschneiden clipboard zwischenablage",
      disabled: !rangeValid || !editor.isEditable,
      onSelect: (actions) => actions.toClipboard(true),
      shortcut: "Mod+X",
    });
    // An empty block below or above (#261): what "+" beside the handle
    // does, also on touch screens (no "+" there) and for every kind of
    // block.
    if (only && editor.isEditable) {
      more.push({
        icon: <Plus />,
        label: t("Block darunter einfügen", "Add block below"),
        keywords: "add insert new block below darunter einfügen neu",
        run: () => setTimeout(() => editor && !editor.isDestroyed && addBlock(only, false), 60),
      });
      more.push({
        icon: <ArrowLineUp />,
        label: t("Block darüber einfügen", "Add block above"),
        keywords: "add insert new block above darüber einfügen neu",
        run: () => setTimeout(() => editor && !editor.isDestroyed && addBlock(only, true), 60),
      });
    }
    if (!picking)
      more.push({ icon: <CheckCircle />, label: t("Mehrere auswählen", "Select several"), keywords: "select several multiple", onSelect: (actions) => actions.startPicking() });
    items.push("separator");
    // The link of a block, for every kind of block (#88).
    if (only && onCopyLink)
      items.push({ icon: <LinkIcon />, label: t("Link zum Block kopieren", "Copy link to block"), keywords: "copy link", shortcut: "Mod+Shift+L", run: () => onCopyLink(only.pos) });
    items.push({
      icon: <Copy />,
      label: t("Duplizieren", "Duplicate"),
      keywords: "duplicate copy",
      disabled: !rangeValid || !copyAllowed,
      onSelect: (actions) => actions.perform("duplicate"),
      shortcut: "Mod+D",
    });
    if (phone) {
      items.push(...moves);
      if (editor.isEditable)
        items.push({
          icon: <ArrowsDownUp />,
          label: t("Blöcke anordnen", "Arrange blocks"),
          keywords: "arrange reorder blocks anordnen sortieren reihenfolge",
          onSelect: (actions) => setTimeout(() => actions.startArranging(), 60),
        });
    }
    else {
      items.push({ icon: <ArrowsDownUp />, label: t("Verschieben", "Move"), keywords: "move", view: "moveTo" });
      views.moveTo = { title: t("Verschieben", "Move"), items: bindSelectionActions(moves) };
    }
    // Notion paints Delete like the other entries, not red.
    items.push({ icon: <Trash />, label: t("Löschen", "Delete"), keywords: "delete remove", disabled: !rangeValid, onSelect: (actions) => actions.perform("delete") });
    // Comment on the block and ask the AI about it (#238).
    const target = only && editor.isEditable ? only : undefined;
    const talk: SelectionItem[] = [];
    if (target && comments)
      talk.push({
        icon: <ChatCircle />,
        label: t("Kommentieren", "Comment"),
        keywords: "comment kommentar",
        shortcut: "Mod+Alt+M",
        run: () => commentOn(target),
      });
    if (target && onAskAi && target.node.textContent.trim())
      talk.push({
        icon: <Sparkle />,
        label: t("KI fragen", "Ask AI"),
        keywords: "ask ai ki assistant",
        shortcut: "Mod+J",
        run: () => {
          const { from, to } = textRange(target);
          setTimeout(() => editor && !editor.isDestroyed && onAskAi(from, to), 60);
        },
      });
    if (more.length) {
      talk.push({ icon: <DotsThree />, label: t("Mehr", "More"), keywords: "more mehr", view: "more" });
      views.more = { title: t("Mehr", "More"), items: bindSelectionActions(more) };
    }
    if (talk.length) items.push("separator", ...talk);
    views.main = {
      title: many
        ? t(`${selectionPositions.length} Blöcke`, `${selectionPositions.length} blocks`)
        : only?.label || t("Block", "Block"),
      items: bindSelectionActions(items),
      note: !copyAllowed
        ? t("Verknüpfte Datenbanken lassen sich nur im Arbeitsbereich duplizieren.", "Linked databases can only be duplicated in the workspace.")
        : offlineNote,
    };
    return views;
  }
  // The kind of the chosen block over its menu (#253), or how many.
  function menuHeading() {
    const count = selectionPositions.length;
    if (count > 1) return t(`${count} Blöcke`, `${count} blocks`);
    const only = count === 1 ? byPos.get(selectionPositions[0]) : undefined;
    if (!only || !editor) return undefined;
    return blockTypeName(only.node, editor.state.doc.resolve(only.pos).parent);
  }
  // The words and characters of the chosen blocks, under the menu.
  function menuFooter() {
    if (!editor || phone) return undefined;
    let text = "";
    for (const pos of selectionPositions) text += `${byPos.get(pos)?.node.textContent ?? ""} `;
    const chars = text.trim().length;
    if (!chars) return undefined;
    const words = text.trim().split(/\s+/).length;
    const wordsText = words === 1 ? t("1 Wort", "1 word") : t(`${words} Wörter`, `${words} words`);
    const charsText = chars === 1 ? t("1 Zeichen", "1 character") : t(`${chars} Zeichen`, `${chars} characters`);
    return `${wordsText}, ${charsText}`;
  }
  // The text of a block (its first text block), for comments and the AI.
  function textRange(block: DocumentBlock) {
    let from = block.pos + 1,
      to = block.end - 1;
    if (!block.node.isTextblock) {
      let found = false;
      block.node.descendants((node, offset) => {
        if (found) return false;
        if (node.isTextblock) {
          found = true;
          from = block.pos + 1 + offset + 1;
          to = from + node.content.size;
        }
        return !found;
      });
    }
    return { from, to };
  }
  // Comment on a block: its text (or the block itself) selected, then the
  // editor's own "comment" (modules/comments/ui/inline-comments.tsx).
  function commentOn(block: DocumentBlock) {
    if (!editor) return;
    setTimeout(() => {
      if (editor.isDestroyed) return;
      const chain = editor.chain().focus();
      const { from, to } = textRange(block);
      if (block.node.textContent.trim() && to > from) chain.setTextSelection({ from, to });
      else if (NodeSelection.isSelectable(block.node)) chain.setNodeSelection(block.pos);
      else chain.setTextSelection(from);
      chain.run();
      editor.view.dom.dispatchEvent(new CustomEvent("comment-create"));
    }, 60);
  }
  function setAttribute(block: DocumentBlock, attrs: Record<string, JsonValue | undefined>) {
    if (!editor?.isEditable) return;
    const tr = editor.state.tr.setNodeMarkup(block.pos, undefined, { ...block.node.attrs, ...attrs });
    editor.view.dispatch(tr.setMeta(BLOCK_SELECTION_META, [block.pos]));
    setTick((t) => t + 1);
  }
  // The chosen symbol for the callout of the symbol dialog (it may have
  // moved meanwhile: then it is looked up by its old place only if still a
  // callout there).
  function setSymbol(value: string) {
    const icon = calloutIcon(value),
      pos = symbolFor;
    setSymbolFor(null);
    if (!editor?.isEditable || !icon || pos === null) return;
    const node = editor.state.doc.nodeAt(pos);
    if (node?.type.name !== "callout") return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, icon }));
    setTick((t) => t + 1);
  }
  function setAllTasks(positions: number[], action: BulkTaskAction) {
    if (!editor?.isEditable) return;
    const tr = bulkTasks(editor.state, positions, action);
    if (!tr) return;
    editor.view.dispatch(tr.setMeta(BLOCK_SELECTION_META, [...selected.current]));
    setTick((t) => t + 1);
  }
  async function deleteChecked(positions: number[]) {
    if (!editor?.isEditable) return;
    const removal = checkedRemoval(editor.state.doc, positions);
    if (!removal.removed) return;
    const before = editor.state.doc;
    const question = deleteCheckedQuestion(t, removal);
    if (!(await confirmDanger(question.text, question.confirm))) return;
    if (editor.isDestroyed || !editor.isEditable) return;
    // Someone changed these tasks while the question was open: nothing
    // goes rather than the wrong ones.
    if (!sameTasks(before, editor.state.doc, positions))
      return setError(t("Die Checkliste wurde inzwischen geändert. Bitte versuch es noch einmal.", "The checklist was changed meanwhile. Please try again."));
    const tr = deleteCheckedTasks(editor.state, positions);
    if (!tr) return;
    applyBlockChange(editor, tr.setMeta(BLOCK_SELECTION_META, []));
    setTick((t) => t + 1);
    focusEditor();
  }
  function setDirection(turnable: DocumentBlock[], direction: BlockDirection | null) {
    if (!editor?.isEditable) return;
    const tr = editor.state.tr;
    for (const block of turnable) setBlockDirection(tr, block.pos, direction);
    // A list whose items all go one way goes that way as a whole.
    const lists = new Set(
      turnable
        .filter((b) => listItems.includes(b.node.type.name))
        .map((b) => b.parentPos),
    );
    for (const pos of lists) {
      const list = tr.doc.nodeAt(pos);
      if (!list) continue;
      const dirs = new Set<string | null>();
      list.forEach((item) => dirs.add(textDirection(item.attrs.dir)));
      const shared = dirs.size === 1 ? [...dirs][0] : null;
      if ((list.attrs.dir ?? null) !== shared) tr.setNodeAttribute(pos, "dir", shared);
    }
    if (!tr.docChanged) return;
    editor.view.dispatch(tr.setMeta(BLOCK_SELECTION_META, [...selected.current]));
    setTick((t) => t + 1);
  }
  const visible = blocks.filter((block) => !listContainers.includes(block.node.type.name) && !block.front);
  // The block with the caret: the innermost one with a handle around it (a
  // selected block itself).
  // While a block is dragged the caret's handle stays where it was: the
  // dragged handle must not change under the finger.
  const caret = (() => {
    if (pointerActive) return dragCaret;
    if (!editor || !engaged) return null;
    const handled = new Set(visible.map((b) => b.pos));
    const selection = editor.state.selection;
    if (selection instanceof NodeSelection && handled.has(selection.from)) return selection.from;
    const { $from } = selection;
    for (let d = $from.depth; d > 0; d--) {
      const pos = $from.before(d);
      if (handled.has(pos)) return pos;
    }
    return null;
  })();
  const isEmptyParagraph = (block: Positioned) => block.node.type.name === "paragraph" && block.node.childCount === 0;
  // An empty paragraph has a handle only while it has the caret (or is
  // chosen, or under the mouse: its "+" and ⠿ are how to fill it).
  const handles = handlesAlways
    ? visible
    : visible.filter((block) => !isEmptyParagraph(block) || block.pos === caret || block.pos === hovered || selectionPositions.includes(block.pos));
  const visibleKeys = blockKeys(visible),
    handleKeys = blockKeys(handles);
  // On touch screens every block has a handle (#1315): close ones (list
  // items, a nested item below its parent) share the room between them
  // instead of lying over each other (modules/documents/block-handle-reach.ts; read by
  // app/globals.css only for coarse pointers).
  const reaches = handleReaches(
    handles.map((block) => ({ x: block.rtl ? block.right - block.indent + 1 : block.left + block.indent - 25, center: block.handleTop + 14 })),
  );
  // The block under the mouse (#236): anywhere on its row, the page margin
  // left of it included. The innermost block at the pointer's height wins;
  // inside a callout or quote only right of its handle, so the box's own
  // handle further left stays reachable. A gap between blocks keeps the one
  // before, and so does a pointer on a handle or "+".
  const updateHover = useEffectEvent((pos: number | null) => {
    if (hovered !== pos) setHovered(pos);
  });
  // The toggle tinted while its handle is under the mouse (#246).
  const scoped = useRef<HTMLElement | null>(null);
  const surfaceRef = useCallback((element: HTMLDivElement | null) => {
    surface.current = element;
    return () => {
      surface.current = null;
      holding.current?.();
      scoped.current?.classList.remove("toggle-scope");
    };
  }, []);
  useSubscription(() => {
    if (!editor?.isEditable || picking) return () => {};
    // At most once a frame (#546): the pointer reports every pixel, the
    // layout reads and the search below need only its latest position.
    let frame = 0;
    let latest: PointerEvent | null = null;
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      latest = event;
      if (!frame) frame = requestAnimationFrame(update);
    };
    const update = () => {
      frame = 0;
      const event = latest;
      latest = null;
      if (!event || dragging.current) return;
      const host = surface.current;
      if (!host) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".document-block-handle, .document-block-add")) return;
      // Off the handle (also when it went away under the mouse): untinted.
      if (scoped.current && !target?.closest(".document-block-handle")) {
        scoped.current.classList.remove("toggle-scope");
        scoped.current = null;
      }
      const box = host.getBoundingClientRect();
      // The page column and its margin: inside the area that scrolls with
      // the page, not in the sidebar or a menu above it.
      const page = host.closest(FRAME) || document.body;
      const inside =
        event.clientY >= box.top &&
        event.clientY <= box.bottom &&
        event.clientX >= box.left - 160 &&
        event.clientX <= box.right + 24 &&
        !!target &&
        page.contains(target) &&
        !target.closest('[role="menu"], .dropdown');
      if (!inside) {
        updateHover(null);
        return;
      }
      const x = event.clientX - box.left,
        y = event.clientY - box.top;
      const under = geometry.current
        .filter(
          (b) =>
            !listContainers.includes(b.node.type.name) &&
            !b.front &&
            y >= b.top &&
            y <= b.top + b.height &&
            (!b.boxed || (b.rtl ? x <= b.right + 26 : x >= b.left - 26)),
        )
        .sort((a, b) => b.depth - a.depth)[0];
      if (under) updateHover(under.pos);
    };
    // A move still waiting for its frame does not bring the handle back.
    const leave = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      latest = null;
      updateHover(null);
    };
    // Typing hides the handle (#255, like Notion) until the mouse moves again.
    const typing = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || ["Shift", "Control", "Alt", "Meta", "CapsLock", "Escape", "Tab"].includes(event.key)) return;
      leave();
    };
    const dom = editor.view.dom;
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    dom.addEventListener("keydown", typing);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      dom.removeEventListener("keydown", typing);
    };
  }, [editor, picking]);
  // "+" (#236): an empty block below the block (⌥/Alt: above) with the block
  // picker open. Where the editor offers no picker without a "/", the "/" is
  // typed there, as on the keyboard.
  function addBlock(block: DocumentBlock, above: boolean) {
    if (!editor?.isEditable) return;
    const { view } = editor;
    // Every kind of block, tables, images and embeds too (#261).
    const placed = emptyBlockNear(editor.state, block, above);
    if (!placed) {
      setError(t("Hier kann kein Block eingefügt werden.", "A block cannot be inserted here."));
      return;
    }
    const { tr, caret } = placed;
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, caret)).scrollIntoView());
    view.focus();
    const pos = view.state.selection.from;
    if (onPickBlock) {
      onPickBlock(pos);
      setError("");
      return;
    }
    const insert = () => view.state.tr.insertText("/", pos, pos);
    if (!view.someProp("handleTextInput", (f) => f(view, pos, pos, "/", insert))) view.dispatch(insert());
    setError("");
  }
  const count = selectionPositions.length;
  // Chosen blocks are tinted: in the selection mode, and while the menu of
  // a block is open (#236), so it is clear what the menu applies to.
  const marked = picking || menu || selecting ? blocks.filter((b) => selectionPositions.includes(b.pos)) : [];
  const adding = !picking && hovered !== null && !pointerActive ? handles.find((b) => b.pos === hovered && !b.boxed) : undefined;
  return (
    <>
      <div
        ref={surfaceRef}
        className={`block-editor-surface relative min-w-[0] ${(editor ? editor.isEditable : editableHint) ? "with-block-handles" : ""}${picking ? " picking-blocks" : ""}${blocks.some((block) => block.rtl) ? " with-rtl-blocks" : ""}`}
      >
        {children}
        {editor?.isEditable && (
          <div ref={claimTouches} className={`block-handle-layer${handlesAlways ? " always-handles" : ""}${selecting ? " selecting-blocks" : ""}`} role="group" aria-label={t("Blockgriffe", "Block handles")}>
            {/* Takes the focus while blocks are chosen (#237): the keys act on
                them; screen readers hear how many and what the keys do. */}
            <div
              ref={focusTarget}
              tabIndex={-1}
              className="block-selection-focus absolute top-[0] left-[0] w-fixed-1 h-fixed-1 overflow-hidden opacity-[0] [outline:none] pointer-events-none"
              role="group"
              aria-label={
                !selecting
                  ? undefined
                  : selectionPositions.length === 1
                    ? t("1 Block ausgewählt. Pfeiltasten wählen andere Blöcke, Entf löscht, Esc beendet die Auswahl.", "1 block selected. Arrow keys choose other blocks, Delete deletes, Esc ends the selection.")
                    : t(
                        `${selectionPositions.length} Blöcke ausgewählt. Pfeiltasten wählen andere Blöcke, Entf löscht, Esc beendet die Auswahl.`,
                        `${selectionPositions.length} blocks selected. Arrow keys choose other blocks, Delete deletes, Esc ends the selection.`,
                      )
              }
            />
            {marked.map((block) => (
              <div
                key={`picked-${block.pos}`}
                className={picking ? "document-block-picked [box-shadow:inset_0_0_0_theme(--spacing-fixed-1)_color-mix(in_srgb,_var(--blue)_30%,_transparent)]" : "document-block-marked"}
                style={{ top: block.top - (picking ? 3 : 1), left: block.left - (picking ? 6 : 4), width: block.right - block.left + (picking ? 12 : 8), height: block.height + (picking ? 6 : 2) }}
                aria-hidden="true"
              />
            ))}
            {picking
              ? visible.map((block, index) => {
                  const on = chosen(block, selectionPositions);
                  return (
                    <button
                      key={visibleKeys[index]}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      data-block-pos={block.pos}
                      className={`document-block-pick pointer-events-auto w-fixed-22 h-fixed-22 m-[theme(--spacing-fixed-3)_theme(--spacing-fixed-1)] p-[0] display-grid z-2${on ? " checked" : ""}`}
                      style={{
                        left: block.rtl ? block.right - block.indent + 2 : Math.max(0, block.left + block.indent - 25),
                        top: block.handleTop,
                      }}
                      aria-label={block.label}
                      onClick={() => toggle(block)}
                    >
                      {on && <Check size={12} weight="bold" aria-hidden />}
                    </button>
                  );
                })
              : handles.map((block, index) => (
              <button
                key={handleKeys[index]}
                type="button"
                data-block-pos={block.pos}
                // Near the left edge on phones: dragging a block is not the
                // swipe that opens the sidebar (modules/app-shell/ui/drawer-swipe.ts),
                // nor the app's back swipe (#1315, modules/ui/ui/pointer-drag.ts
                // liftFeedback) – once held: every block has a faint handle
                // on touch screens, a quick swipe from one still opens it.
                data-no-edge-swipe="held"
                className={`document-block-handle${block.rtl ? " rtl" : ""}${block.boxed ? " boxed" : ""}${block.node.type.name === "taskItem" ? " task" : ""}${selectionPositions.includes(block.pos) ? " selected" : ""}${block.pos === caret ? " active" : ""}${block.pos === hovered ? " hovered" : ""}`}
                // Placed at the edge of the text; the gap to it is the
                // stylesheet's (wider with a mouse than on touch screens).
                style={
                  {
                    left: block.rtl ? block.right - block.indent : block.left + block.indent,
                    top: block.handleTop,
                    "--handle-box-up": `${reaches[index].boxUp}px`,
                    "--handle-box-down": `${reaches[index].boxDown}px`,
                    "--handle-area-up": `${reaches[index].areaUp}px`,
                    "--handle-area-down": `${reaches[index].areaDown}px`,
                  } satisfies CSSProperties & { [key: `--handle-${string}`]: string }
                }
                aria-label={t(`Blockaktionen: ${block.label}`, `Block actions: ${block.label}`)}
                aria-haspopup="menu"
                aria-expanded={!!menu && selectionPositions.includes(block.pos)}
                aria-describedby={tip?.kind === "drag" ? "document-block-tip" : undefined}
                onPointerDown={(event) => {
                  hideTip();
                  pointerDown(event, block);
                }}
                onPointerMove={pointerMove}
                // A toggle's handle shows what belongs to it (#246).
                onPointerEnter={(event) => {
                  showTip("drag")(event);
                  if (event.pointerType === "touch" || !editor || block.node.type.name !== "toggle") return;
                  scoped.current?.classList.remove("toggle-scope");
                  scoped.current = markToggleScope(editor.view, block.pos);
                }}
                onPointerLeave={() => {
                  hideTip();
                  scoped.current?.classList.remove("toggle-scope");
                  scoped.current = null;
                }}
                onPointerUp={(event) => {
                  const drag = dragging.current;
                  if (!drag || drag.pointer !== event.pointerId) return;
                  // A lookup still waiting for its frame runs first: the
                  // drop goes where the line was last shown.
                  drag.frame?.flush();
                  const active = drag.active,
                    target = drag.target,
                    column = drag.column;
                  dragging.current = null;
                  setPointerActive(false);
                  setDrop(null);
                  event.currentTarget.releasePointerCapture(event.pointerId);
                  document.documentElement.classList.remove("dragging-blocks-copy");
                  if (active) {
                    if (column) {
                      if (placeBeside(column.pos, column.side)) dropCommitted();
                    } else if (target !== undefined) {
                      if (perform(event.altKey || drag.copy ? "copy" : "move", target)) dropCommitted();
                    }
                    else
                      setError(
                        t("An dieser Position kann der Block nicht abgelegt werden.", "The block cannot be dropped at this position."),
                      );
                    // A drag selects only for its own duration; the moved
                    // block's handle must not stay highlighted afterwards.
                    if (selectingRef.current) endSelection(false);
                    remember([]);
                    setTick((t) => t + 1);
                  } else openMenu(event.currentTarget, block);
                }}
                onPointerCancel={() => {
                  dragging.current = null;
                  setPointerActive(false);
                  setDrop(null);
                }}
                onLostPointerCapture={() => {
                  dragging.current = null;
                  setPointerActive(false);
                  setDrop(null);
                }}
                onClick={(event) => {
                  // Keyboard (Enter, Space): no pointer events before it.
                  if (event.detail === 0) openMenu(event.currentTarget, block);
                }}
              >
                {HANDLE_DOTS}
              </button>
            ))}
            {adding && (
              <button
                key={`add-${adding.pos}`}
                type="button"
                // Reached by the keyboard with ↵ and "/" in the text instead.
                tabIndex={-1}
                className={`document-block-add${adding.rtl ? " rtl" : ""}`}
                style={{ left: adding.rtl ? adding.right - adding.indent : adding.left + adding.indent, top: adding.handleTop }}
                aria-label={t(`Block darunter einfügen: ${adding.label}`, `Add a block below: ${adding.label}`)}
                aria-describedby={tip?.kind === "add" ? "document-block-tip" : undefined}
                onPointerEnter={showTip("add")}
                onPointerLeave={hideTip}
                onPointerDown={(event) => {
                  hideTip();
                  event.preventDefault();
                }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => addBlock(adding, event.altKey)}
              >
                <Plus size={15} weight="bold" aria-hidden />
              </button>
            )}
            {tip && !menu && !pointerActive && (
              <div
                id="document-block-tip"
                role="tooltip"
                className="document-block-tip pointer-events-none absolute z-5 flex flex-col gap-0.5 rounded-[0.5rem] border border-border bg-background px-2.5 py-1.5 text-xs-plus whitespace-nowrap shadow-menu-pop"
                style={{ left: tip.left, top: tip.top }}
              >
                <strong className="font-semibold">
                  {tip.kind === "add" ? t("Klicken: darunter einfügen", "Click to add below") : t("Ziehen zum Verschieben", "Drag to move")}
                </strong>
                <span className="text-muted-foreground">
                  {tip.kind === "add"
                    ? hints.mac
                      ? t("Option-Klick: Block darüber einfügen", "Option-click to add a block above")
                      : t("Alt-Klick: Block darüber einfügen", "Alt-click to add a block above")
                    : t("Klicken für Menü", "Click to open menu")}
                </span>
              </div>
            )}
            {band &&
              typeof document !== "undefined" &&
              // In the layer of the page's dialog (a record, #705): in <body>
              // it would draw below the dialog and never show.
              createPortal(<div className="block-select-band" style={band.box} aria-hidden="true" />, band.host)}
            {drop?.container && (
              <div className="document-block-drop-container absolute m-[calc(-1*theme(--spacing-fixed-2))_calc(-1*theme(--spacing-fixed-4))] p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-4)] box-content rounded-[theme(--spacing-fixed-6)] [background:var(--drop-container)] z-1 pointer-events-none" style={drop.container} aria-hidden="true" />
            )}
            {drop && (
              <div
                className="document-block-drop absolute h-fixed-4 -mt-fixed-2 rounded-[theme(--spacing-fixed-2)] [background:color-mix(in_srgb,_var(--blue)_55%,_transparent)] z-3 pointer-events-none"
                style={{ top: drop.top, left: drop.left, width: drop.width, height: drop.height }}
                aria-hidden="true"
              />
            )}
          </div>
        )}
      </div>
      {!picking && error && (
        <p role="status" className="block-action-message text-muted-foreground [font-size:var(--text-sm)]">
          {error}
        </p>
      )}
      {menu && editor && (
        <BlockMenu
          key={`${menu.view}-${menu.anchor.top}-${menu.anchor.left}`}
          searchable={menu.view === "main"}
          flyouts
          // Right of the handle, over the text column, as Notion's does; left
          // of it only where there is no room (right-to-left blocks: the
          // other way round).
          placement={menu.handle?.classList.contains("rtl") && !menu.pointer ? "before" : "beside"}
          heading={menuHeading()}
          footer={menuFooter()}
          anchor={menu.anchor}
          views={menuViews()}
          initial={menu.view}
          owner={menu.handle}
          onClose={(reason) => closeMenu(reason)}
        />
      )}
      {arranging && editor?.isEditable && (
        <BlockArrange
          editor={editor}
          move={arrangeMove}
          onClose={() => {
            arrangingRef.current = false;
            setArranging(false);
            setError("");
          }}
        />
      )}
      {symbolFor !== null && editor && (
        <Modal
          open
          sheet
          title={t("Symbol des Hinweises", "Callout symbol")}
          onClose={() => setSymbolFor(null)}
        >
          <EmojiPicker
            selected={calloutIcon(editor.state.doc.nodeAt(symbolFor)?.attrs.icon) || undefined}
            onSelect={async (emoji) => setSymbol(emoji)}
          />
          <form
            className="callout-symbol-own"
            onSubmit={(event) => {
              event.preventDefault();
              setSymbol(ownSymbol);
            }}
          >
            <label htmlFor="callout-symbol-own">{t("Oder ein eigenes Zeichen", "Or a character of your own")}</label>
            <div className="callout-symbol-own-row">
              <input
                id="callout-symbol-own"
                value={ownSymbol}
                maxLength={32}
                placeholder={t("z. B. ★, →, ✓", "e.g. ★, →, ✓")}
                onChange={(event) => setOwnSymbol(event.target.value)}
              />
              <button type="submit" className="button" disabled={!calloutIcon(ownSymbol)}>
                {t("Übernehmen", "Apply")}
              </button>
            </div>
          </form>
          {calloutIcon(editor.state.doc.nodeAt(symbolFor)?.attrs.icon) && (
            <button
              type="button"
              className="button callout-symbol-remove"
              onClick={() => {
                const pos = symbolFor;
                setSymbolFor(null);
                const node = editor.state.doc.nodeAt(pos);
                if (!editor.isEditable || node?.type.name !== "callout") return;
                editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, icon: null }));
                setTick((t) => t + 1);
              }}
            >
              {t("Symbol entfernen", "Remove symbol")}
            </button>
          )}
          {ownSymbol.trim() && !calloutIcon(ownSymbol) && (
            <p className="muted" role="status">
              {t("Nur ein einzelnes Emoji oder Symbolzeichen – keine Buchstaben, Ziffern, Satzzeichen oder Leerzeichen.", "Only a single emoji or symbol character – no letters, digits, punctuation or spaces.")}
            </p>
          )}
        </Modal>
      )}
      {picking &&
        editor?.isEditable &&
        typeof document !== "undefined" &&
        createPortal(
          // Hidden while its ⋯ menu is open: on a phone that menu is a sheet
          // from the bottom, whose lower rows the bar would cover.
          <div className={`block-select-bar position-fixed z-70 flex items-center max-w-[calc(100vw-theme(--spacing-fixed-16))] [background:var(--bg)] shadow-raised${menu ? " invisible" : ""}`} role="toolbar" aria-label={t("Ausgewählte Blöcke", "Selected blocks")}>
            <span className="block-select-count [font-size:var(--text-sm)] text-muted-foreground whitespace-nowrap overflow-hidden text-ellipsis min-w-[0]" aria-live="polite">
              {error ||
                (count
                  ? count === 1
                    ? t("1 Block", "1 block")
                    : t(`${count} Blöcke`, `${count} blocks`)
                  : t("Kreise antippen zum Auswählen", "Tap the circles to select"))}
            </span>
            <div className="block-select-actions flex gap-(--action-gap)">
              <button type="button" className="icon-button" disabled={!up} aria-label={t("Nach oben", "Move up")} title={t("Nach oben", "Move up")} onClick={() => shift(-1)}>
                <ArrowUp size={18} />
              </button>
              <button type="button" className="icon-button" disabled={!down} aria-label={t("Nach unten", "Move down")} title={t("Nach unten", "Move down")} onClick={() => shift(1)}>
                <ArrowDown size={18} />
              </button>
              <button type="button" className="icon-button" disabled={!rangeValid} aria-label={t("Kopieren", "Copy")} title={t("Kopieren", "Copy")} onClick={() => toClipboard(false)}>
                <CopySimple size={18} />
              </button>
              <button type="button" className="icon-button" disabled={!rangeValid || !copyAllowed} aria-label={t("Duplizieren", "Duplicate")} title={t("Duplizieren", "Duplicate")} onClick={() => perform("duplicate")}>
                <Copy size={18} />
              </button>
              <button type="button" className="icon-button" disabled={!rangeValid} aria-label={t("Verschieben nach …", "Move to …")} title={t("Verschieben nach …", "Move to …")} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, undefined, "move")}>
                <ArrowBendDownRight size={18} />
              </button>
              <button type="button" className="icon-button danger" disabled={!rangeValid} aria-label={t("Löschen", "Delete")} title={t("Löschen", "Delete")} onClick={() => perform("delete")}>
                <Trash size={18} />
              </button>
              <button type="button" className="icon-button" disabled={!rangeValid} aria-label={t("Weitere Aktionen", "More actions")} title={t("Weitere Aktionen", "More actions")} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget)}>
                <DotsThree size={18} weight="bold" />
              </button>
            </div>
            <button type="button" className="button primary block-select-done" onClick={stopPicking}>
              {t("Fertig", "Done")}
            </button>
          </div>,
          // Inside the shell: above its tab bar on phones; in a record's
          // dialog inside the dialog, so it takes clicks there (#232).
          editor.view.dom.closest<HTMLElement>('[role="dialog"]') || document.querySelector(".app-shell") || document.body,
        )}
    </>
  );
}
