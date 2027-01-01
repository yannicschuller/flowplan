"use client";
// The menu for text: selecting text shows it above the selection – below it
// where above would cover the formatting toolbar or another bar at the top
// (#210, lib/text-menu-placement.ts) – a right click opens it at the pointer (Shift + right click keeps the browser's
// own menu). Whether selecting shows it is the person's "Menü bei
// Textauswahl" (#200, lib/text-menu-pref.ts): by default only for a
// selection made with a mouse, trackpad or keyboard – on a phone or tablet
// the system's selection menu and the toolbar docked on the keyboard
// (formatting, comment) take over. The right click (a long press where the
// browser reports it as one, e.g. Android) opens it in every mode – after a
// long press only once the browser's selection has settled, below it (#917).
// Formatting comes first: over a selection every mark, link, "Umwandeln in"
// and colour, whether or not the fixed toolbar is shown; next to the
// toolbar a right click has bold, italic, code and link, with "Umwandeln
// in" as a row of its own. The paragraph's reactions are behind one icon at
// the end. Then calculating a selected expression (insert or copy the
// result), a comment, copying. After a touch selection the menu keeps to
// the quick formats and shows the reactions right away: the toolbar on the
// keyboard has the rest. The right click (with a mouse – a long press has the system's own bar) also
// has cut, copy and paste as small icons (lib/text-menu-clipboard.ts): the
// editor's own clipboard handling, as with the keys. In the
// desktop app a right click on a misspelled word adds the spell checker's
// suggestions at the top (the app's own menu does not appear over this one).
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { desktopApp } from "@/lib/native-app";
import { longPressContext, sameSpot, pointerInput, showsMenuOnSelection, TOUCH_SETTLE_MS, type SelectionInput } from "@/lib/text-menu-pref";
import { textMenuPref } from "@/lib/text-menu-pref-client";
import { wordAt } from "@/lib/spelling-word";
import { copyOrShow } from "./copy-refused";
import { useLocale, useT } from "./i18n";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import {
  CalendarBlank,
  ChatCircle,
  ClipboardText,
  Scissors,
  Code,
  Copy,
  ChartLine,
  Equals,
  HighlighterCircle,
  LinkSimple,
  TextB,
  TextItalic,
  TextStrikethrough,
  TextUnderline,
  TextT,
  TextHOne,
  TextHTwo,
  TextHThree,
  ListBullets,
  TreeView,
  ListNumbers,
  CheckSquare,
  Quotes,
  CodeBlock,
  MathOperations,
  Note,
  Sparkle,
  TextAa,
  BookBookmark,
  BookOpen,
  CaretDown,
  CaretRight,
  DotsThree,
  Smiley,
  Function as FunctionIcon,
  Info,
  Palette,
  TextAlignCenter,
  TextAlignLeft,
  TextAlignRight,
  TextSuperscript,
  TextSubscript,
  EyeSlash,
  Cards,
  PencilLine,
  UsersThree,
  ArrowUp,
  ArrowDown,
  TextTSlash,
  Check,
  Square,
  CheckSquareOffset,
  ListChecks,
} from "@phosphor-icons/react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { ColourItems, FormatMenuContent } from "./format-menus";
import { menuItems } from "./menu-keys";
import { nextMenuIndex } from "@/lib/menu-keys";
import { takeEscape } from "./layer-host";
import { usingKeyboard } from "./input-modality";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { blockToMath, blockToToggle } from "@/lib/block-turn";
import { CLEARED_MARKS, currentTextBlock, sameKind, type TextBlockKind } from "@/lib/text-menu-turn";
import type { AiAvailability } from "./ai-context";
import { hasLatexText } from "@/lib/chat-paste";
import { latexToFormulas } from "@/lib/latex-convert";
import { reactionBlockAt, setReactions, parseReactions } from "@/lib/block-reactions";
import { pickTaskDue, taskAtSelection } from "@/lib/task-due-plugin";
import { bulkTasks, canBulkTasks, selectionTasks, type BulkTaskAction } from "@/lib/task-bulk";
import { canDeleteChecked, checkedRemoval, deleteCheckedQuestion, deleteCheckedTasks, sameTasks } from "@/lib/task-delete-checked";
import { applyBlockChange } from "@/lib/block-shortcuts";
import { confirmDanger } from "./confirm-dialog";
import { mathActionResult } from "@/lib/math-action";
import type { MathAction } from "@/lib/math-solve";
import { showToast } from "./toast";
import { ADD_TERM_EVENT, knownTerm, termToAdd, type AddTerm } from "./vocabulary-store";
import { safeCollisionPadding, safeInsets } from "./safe-area";
import { textMenuMarks, textMenuSide, touchMenuTop, type MenuRect } from "@/lib/text-menu-placement";
import { cutOrCopy, emptyContent, pasteContent, pasteSource, readClipboard, type ClipboardCommand } from "@/lib/text-menu-clipboard";
import { toolbarLayout } from "@/lib/toolbar-layout-client";
import { floatingMenuOpened, onOtherFloatingMenu } from "@/lib/floating-menu";
import { followScroll, inView, keepInside, stopFollowing } from "@/lib/scroll-follow";
import { onWindowResize } from "./window-resize";

const reactions = ["👍", "❤️", "🎉", "😄", "👀", "✅", "🙏", "🔥"];
// For a selection: x its middle, y its top, bottom its bottom. `touch`: for
// a selection made by touch (#917) – below the handles, clear of the
// system's selection bar (lib/text-menu-placement.ts touchMenuTop). `enter`:
// asked for with the keyboard, so the focus goes into the menu.
type Place = { x: number; y: number; bottom?: number; mode: "selection" | "context"; touch?: boolean; enter?: boolean };
// The space between a selection and the menu.
const GAP = 10;

// The editor's formatting toolbar, if it is shown (focus mode hides it).
function toolbarOf(editor: Editor): HTMLElement | null {
  const bar = editor.view.dom.closest(".editor-wrapper")?.querySelector<HTMLElement>(".editor-toolbar");
  if (!bar) return null;
  const r = bar.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? bar : null;
}
const rectOf = (el: Element): MenuRect => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};
// What a menu above the selection must not cover: the top of the visible
// area (the scrolled dialog or page, the keyboard-shifted view), the
// toolbar and the bars that stay at the top while the text scrolls.
function surroundings(editor: Editor) {
  let minTop = -Infinity;
  for (let el = editor.view.dom.parentElement; el && el !== document.body; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === "auto" || overflow === "scroll") {
      minTop = el.getBoundingClientRect().top;
      break;
    }
  }
  const bars = [...document.querySelectorAll(".topbar, .modal-heading")]
    .map(rectOf)
    .filter((r) => r.right > r.left && r.bottom > r.top);
  const bar = toolbarOf(editor);
  return { minTop, toolbar: bar ? rectOf(bar) : null, bars };
}
// What the editor lends the text menu where no formatting toolbar is shown
// (#235: focus mode, or the toolbar hidden in the settings): the toolbar's
// rarer actions, offered in the menu's "…".
export type TextMenuTools = {
  inlineMath: () => void;
  suggesting: boolean;
  setSuggesting: (on: boolean) => void;
  authors: boolean;
  setAuthors: (on: boolean) => void;
  outline: () => void;
  moveBlock: (direction: -1 | 1) => void;
};
// A misspelled word under the pointer and what the spell checker suggests.
type Spelling = { word: string; from: number; to: number; suggestions: string[] };

export function TextMenu({
  editor,
  userId,
  editable,
  onLink,
  ai = "hidden",
  aiHint = "",
  onAi,
  cards = "hidden",
  onCards,
  results = "hidden",
  onResults,
  tools,
  comments = true,
}: {
  editor: Editor | null;
  userId: string;
  editable: boolean;
  // "Kommentieren": off while comments are hidden (#794).
  comments?: boolean;
  onLink: () => void;
  // The writing assistant: hidden without the feature, disabled (with the
  // hint) on pages the AI may not read.
  ai?: AiAvailability;
  aiHint?: string;
  onAi?: () => void;
  // "Lernkarten erstellen" from the selection (components/study/ai-cards.tsx):
  // hidden without the AI feature "flashcards", disabled where the AI may not read.
  cards?: AiAvailability;
  onCards?: (text: string) => void;
  // "Ergebnisse" from the selection (#1317, components/ai-results.tsx):
  // hidden without the AI feature "actions", disabled where the AI may not read.
  results?: AiAvailability;
  onResults?: (text: string) => void;
  // The toolbar's other actions, for the full menu (#235).
  tools?: TextMenuTools;
}) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const locale = useLocale();
  const [place, setPlace] = useState<Place | null>(null);
  // Results for a selected calculation ("3/4 + 1/6", "(a + b)²", "2x = 8").
  const [calc, setCalc] = useState<MathAction[]>([]);
  // The selection as a function of x, for "Graph zeichnen".
  const [graph, setGraph] = useState<string | null>(null);
  // Vectors in the plane to draw ("(1; 2) + (3; 1)" → a⃗, b⃗ and the sum).
  const [arrows, setArrows] = useState<string[] | null>(null);
  // A selected function, limit or integral (lib/math-analysis.ts): f′, f″,
  // the curve analysis, integrals, tangents, limits – grouped under
  // "Analysis", open once asked for.
  const [analysis, setAnalysis] = useState<MathAction[]>([]);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  // Formulas written as text in the selection (\[ … \], \( … \)).
  const [latex, setLatex] = useState(false);
  const [spelling, setSpelling] = useState<Spelling | null>(null);
  const editableRef = useRef(editable);
  editableRef.current = editable;
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setPlace(null), []);
  // Where a right click has the menu open now (not a long press).
  const contextAt = useRef<{ x: number; y: number } | null>(null);
  contextAt.current = place?.mode === "context" && !place.touch ? place : null;
  // The next request for a menu gets the browser's own.
  const browserMenu = useRef(false);
  useEffect(() => {
    if (!editor) return;
    // After selecting with the mouse or keyboard: above the selection.
    // The view exists only while the editor is mounted.
    const mounted = () => !editor.isDestroyed;
    // The input of the latest press or Shift + arrow (lib/text-menu-pref.ts
    // decides with it whether selecting shows the menu).
    const coarse = !!window.matchMedia?.("(pointer: coarse)").matches;
    let lastInput: SelectionInput = pointerInput(null, coarse);
    // A second right click on the same spot (#1689): the browser's menu, with
    // its spelling suggestions. The menu goes at the press already – where it
    // had to move over the pointer (at the window's edge) it would take the
    // click instead of the text.
    const onPointerDown = (event: PointerEvent) => {
      lastInput = pointerInput(event.pointerType, coarse);
      awaited = 0;
      const right = event.button === 2 || (event.button === 0 && event.ctrlKey);
      menuKey = false;
      browserMenu.current = right && lastInput === "mouse" && sameSpot(contextAt.current, { x: event.clientX, y: event.clientY });
      if (!browserMenu.current) return;
      if (menu.current) menu.current.style.display = "none";
      setPlace(null);
    };
    // A finger on the screen: a touch selection is still being made (#917).
    let touching = false;
    // A long press that asked for the menu (Android reports it as a right
    // click): the menu opens once its selection has settled.
    let longPress: { x: number; y: number } | null = null;
    const selectionBox = () => {
      const { from, to } = editor.state.selection;
      const start = editor.view.coordsAtPos(from);
      const end = editor.view.coordsAtPos(to);
      return { x: (start.left + end.right) / 2, y: Math.min(start.top, end.top), bottom: Math.max(start.bottom, end.bottom) };
    };
    const showForSelection = (touch = false) => {
      if (!mounted()) return;
      if (!showsMenuOnSelection(textMenuPref(), lastInput)) return;
      const { empty, from, to } = editor.state.selection;
      if (empty || !editor.view.hasFocus()) return;
      // Selected table cells have their own menu (#240, components/table-controls.tsx).
      if (editor.state.selection instanceof CellSelection) return;
      // A whole block (as after moving it) is no selected text. A click into
      // another line has it still for a moment, and the menu would lie there.
      if (editor.state.selection instanceof NodeSelection) return;
      if (!editor.state.doc.textBetween(from, to, " ").trim()) return;
      setPlace({ ...selectionBox(), mode: "selection", ...(touch ? { touch } : {}) });
    };
    // The browser reports a new selection shortly after the mouse or key is
    // released; the editor knows it only then.
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Where the page is busy that takes longer: until then the menu waits for
    // the selection itself (onSelection), not past the next press or key.
    let awaited = 0;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!mounted()) return;
        if (editor.state.selection.empty) awaited = Date.now() + 3000;
        else showForSelection();
      }, 40);
    };
    // Touch: selecting by long press or dragging the handles sends no
    // mouseup; the menu follows the selection once it settles – unchanged
    // for a moment and no finger on the screen (#917: shown at once, it
    // covered the text and the handles being dragged).
    // Only a selection that changed: after an action the same one stays.
    let shown = "";
    const settle = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // The lifted finger settles it again.
        if (!mounted() || touching) return;
        const { from, to, empty } = editor.state.selection;
        const press = longPress;
        longPress = null;
        if (press) {
          shown = `${from}-${to}`;
          setSpelling(null);
          setPlace(empty ? { x: press.x, y: press.y, bottom: press.y, mode: "context", touch: true } : { ...selectionBox(), mode: "context", touch: true });
          return;
        }
        if (empty || `${from}-${to}` === shown) return;
        shown = `${from}-${to}`;
        showForSelection(lastInput === "touch" || lastInput === "pen");
      }, TOUCH_SETTLE_MS);
    };
    const onTouchStart = () => {
      touching = true;
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length) return;
      touching = false;
      if (longPress) settle();
    };
    // In this editor (its element can be replaced while the editor lives).
    const inEditor = (event: Event) => mounted() && editor.view.dom.contains(event.target as Node);
    // Only for presses that began in the text: a click elsewhere (a dialog
    // button that hands the focus back, a block handle) selects no text.
    let pressedInEditor = false;
    // Only the main button: a right click opens the context menu. On Linux and
    // macOS its contextmenu event comes on mousedown, so the mouseup after it
    // would otherwise replace that menu with the selection's.
    const onMouseDown = (event: MouseEvent) => {
      pressedInEditor = event.button === 0 && inEditor(event);
    };
    // Not for clicks in the menu itself (it closes after an action).
    const onMouseUp = (event: MouseEvent) => {
      if (!pressedInEditor) return;
      pressedInEditor = false;
      if ((event.target as HTMLElement | null)?.closest?.(".text-menu")) return;
      later();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (inEditor(event) && event.shiftKey && event.key.startsWith("Arrow")) {
        lastInput = "keyboard";
        later();
      }
    };
    // The desktop app's spell checker: the word at a position, if misspelled.
    const misspelledAt = (pos: number): Spelling | null => {
      const checker = desktopApp()?.spelling;
      if (!checker) return null;
      const $pos = editor.state.doc.resolve(pos);
      if (!$pos.parent.isTextblock || $pos.parent.type.spec.code) return null;
      // One character for every inline node, so offsets stay positions.
      const text = $pos.parent.textBetween(0, $pos.parent.content.size, undefined, "\ufffc");
      const found = wordAt(text, $pos.parentOffset);
      if (!found) return null;
      try {
        const result = checker.check(found.word);
        if (!result?.misspelled) return null;
        const start = $pos.start();
        return { word: found.word, from: start + found.start, to: start + found.end, suggestions: (result.suggestions || []).slice(0, 5) };
      } catch {
        return null;
      }
    };
    // With the keyboard: the context menu key and Shift + F10 (as the
    // browser's contextmenu event), or Alt + F10, also where no such key is.
    let menuKey = false;
    const openByKey = (mode: Place["mode"]) => {
      const box = selectionBox();
      setSpelling(mode === "context" && editableRef.current ? misspelledAt(editor.state.selection.from) : null);
      setPlace(mode === "context" ? { x: box.x, y: box.bottom, mode, enter: true } : { ...box, mode, enter: true });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      awaited = 0;
      menuKey = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
      if (event.key !== "F10" || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !inEditor(event)) return;
      const { selection } = editor.state;
      if (selection instanceof NodeSelection || selection instanceof CellSelection) return;
      event.preventDefault();
      openByKey(selection.empty ? "context" : "selection");
    };
    const onContext = (event: MouseEvent) => {
      // A file card's right click opens its block's menu (#796).
      const keyed = menuKey;
      menuKey = false;
      if ((event.shiftKey && !keyed) || event.defaultPrevented || !inEditor(event)) return;
      // Images, videos and embedded files keep the browser's own menu
      // (copy image, save image …).
      if ((event.target as HTMLElement | null)?.closest?.("img, video, audio, canvas, iframe, object, embed")) return;
      // A long press (#917): the browser selects the word and shows its
      // handles and its own bar – nothing of that is prevented, and the
      // menu waits until the selection has settled (settle).
      if (!keyed && longPressContext((event as Partial<PointerEvent>).pointerType, lastInput)) {
        longPress = { x: event.clientX, y: event.clientY };
        setPlace(null);
        settle();
        return;
      }
      // The context menu key sends no press: the menu is still open then.
      if (browserMenu.current || sameSpot(contextAt.current, { x: event.clientX, y: event.clientY })) {
        browserMenu.current = false;
        setPlace(null);
        return;
      }
      event.preventDefault();
      // A word selected just before (a busy page works off the clicks in one
      // go): its menu is still to come and would take this one's place, and
      // the editor has not heard of the selection yet. It reads it first, or
      // the caret set below would take the word's selection away.
      clearTimeout(timer);
      (editor.view as unknown as { domObserver?: { flush?: () => void } }).domObserver?.flush?.();
      if (keyed) return openByKey("context");
      // Right click outside the selection moves the caret there first.
      const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
      const { from, to } = editor.state.selection;
      if (at && (at.pos < from || at.pos > to)) editor.commands.setTextSelection(at.pos);
      setSpelling(at && editableRef.current ? misspelledAt(at.pos) : null);
      setPlace({ x: event.clientX, y: event.clientY, mode: "context" });
    };
    const onSelection = () => {
      if (editor.state.selection.empty) return setPlace((p) => (p?.mode === "selection" || p?.touch ? null : p));
      if (Date.now() < awaited) showForSelection();
      awaited = 0;
    };
    const onSelectionChange = () => {
      if (!coarse && !longPress && lastInput !== "touch" && lastInput !== "pen") return;
      const sel = document.getSelection();
      if (!sel || (sel.isCollapsed && !longPress) || !mounted() || !editor.view.dom.contains(sel.anchorNode)) return;
      // A handle being dragged: a menu shown for the selection before
      // steps aside until the new one settles.
      const { from, to } = editor.state.selection;
      if (`${from}-${to}` !== shown) setPlace((p) => (p?.touch ? null : p));
      settle();
    };
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
    document.addEventListener("touchend", onTouchEnd, { capture: true, passive: true });
    document.addEventListener("touchcancel", onTouchEnd, { capture: true, passive: true });
    // On the document: layers over the text (block handles) may take the event.
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("contextmenu", onContext);
    editor.on("selectionUpdate", onSelection);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("contextmenu", onContext);
      editor.off("selectionUpdate", onSelection);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("touchend", onTouchEnd, true);
      document.removeEventListener("touchcancel", onTouchEnd, true);
    };
  }, [editor]);
  // Only one floating menu at a time (lib/floating-menu.ts).
  const open = !!place;
  useEffect(() => {
    if (!open || !editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    floatingMenuOpened(dom, "text");
    return onOtherFloatingMenu(dom, "text", close);
  }, [open, editor, close]);
  // Asked for with the keyboard: the focus goes in, and back to the text when
  // the menu closes with it (unless what was chosen took it).
  const held = useRef(false);
  useEffect(() => {
    if (place?.enter && menu.current) menuItems(menu.current)[0]?.focus({ preventScroll: true });
  }, [place]);
  useEffect(() => {
    if (open || !held.current) return;
    held.current = false;
    const frame = requestAnimationFrame(() => {
      if (!usingKeyboard() || !editor || editor.isDestroyed) return;
      // The focus went with the menu: to the page, or to the dialog around
      // the text, which keeps it inside (a record).
      const now = document.activeElement;
      if (!now || (now !== editor.view.dom && now.contains(editor.view.dom))) editor.view.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, editor]);
  useEffect(() => {
    if (!place) return;
    const outside = (event: MouseEvent) => {
      // A finger's press may begin a scroll or drag a handle.
      if (event.type === "pointerdown" && (event as PointerEvent).pointerType !== "mouse") return;
      const target = event.target as HTMLElement | null;
      // Its lists open beside it (components/text-menu.tsx subMenu).
      if (!menu.current?.contains(target) && !target?.closest?.(".text-menu-sub")) close();
    };
    // Only the menu, not a dialog around the text; its lists take their own.
    // Outside a dialog, Escape in the text also chooses the block.
    const unescape = takeEscape((event) => {
      const target = event.target as Node;
      const text = !!editor && !editor.isDestroyed && editor.view.dom.contains(target);
      if (!text && target !== document.body && !menu.current?.contains(target)) return false;
      close();
      if (text && !editor.view.dom.closest('[role="dialog"]')) return false;
    });
    const typing = (event: KeyboardEvent) => {
      // Not for keys in the menu's own lists (their type-ahead).
      if (menu.current?.contains(event.target as Node) || (event.target as HTMLElement | null)?.closest?.(".text-menu-sub")) return;
      if (place.mode === "selection" && !event.shiftKey && event.key.length === 1) close();
    };
    document.addEventListener("mousedown", outside, true);
    // A block handle cancels the press, so no mousedown follows it.
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", typing);
    // A selection menu follows its text (also the one a long press opened,
    // #917) – it moves with the document while it scrolls
    // (lib/scroll-follow.ts), so a scroll only places it again (its side,
    // whether its text is still in view); the right-click menu closes.
    const moved = () => {
      if ((place.mode !== "selection" && !place.touch) || !editor) return close();
      if (editor.state.selection.empty) return close();
      measureRef.current();
    };
    window.addEventListener("scroll", moved, true);
    const unwatch = onWindowResize({ close, place: () => measureRef.current() });
    return () => {
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("pointerdown", outside, true);
      unescape();
      document.removeEventListener("keydown", typing);
      window.removeEventListener("scroll", moved, true);
      unwatch();
    };
  }, [place, close, editor]);
  useEffect(() => {
    setCalc([]);
    setAnalysis([]);
    setGraph(null);
    setArrows(null);
    setLatex(false);
    if (!place || !editor || !editable) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) return;
    const text = editor.state.doc.textBetween(from, to, " ");
    if (hasLatexText(text)) setLatex(true);
    if (text.length > 300 || !/[\d)a-z]\s*[-+−*/×·÷:^²³=]|√|[([][^()[\]]*[;|,][^()[\]]*[)\]]/.test(text)) return;
    let current = true;
    void Promise.all([import("@/lib/math-solve"), import("@/lib/math-analysis")]).then(([{ mathActions, functionExpression, plotVectors }, { functionActions, readFunction }]) => {
      if (!current) return;
      setArrows(plotVectors(text, locale));
      setCalc(mathActions(text, locale).slice(0, 4));
      setAnalysis(functionActions(text, locale));
      // "f(t) = …" in any variable, a term only in x.
      const written = readFunction(text, locale);
      setGraph(
        written
          ? written.body
          : /x/.test(text) && functionExpression(text, locale)
            ? text.trim().replace(/^(?:y|[a-zA-Z]\s*\(\s*x\s*\))\s*[=:]\s*/, "").replace(/=\s*$/, "")
            : null,
      );
    });
    return () => {
      current = false;
    };
  }, [place, editor, editable, locale]);
  // Keep the menu on screen – the visible part of it, above the keyboard –
  // also when its content grows (calculations, a narrow phone). From each
  // place it moves with the document while it scrolls, so the browser moves
  // it with the text in the same frame (#1186, lib/scroll-follow.ts); a
  // scroll places it again (measureRef): its side, whether it hides.
  const [below, setBelow] = useState(false);
  const measureRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const el = menu.current;
    if (!place || !el) {
      setBelow(false);
      measureRef.current = () => {};
      return;
    }
    const measure = () => {
      const centered = place.mode === "selection" || !!place.touch;
      const live = centered && !!editor && !editor.isDestroyed && !editor.state.selection.empty;
      // Where the selection is now (the document may have scrolled since).
      let anchor = { x: place.x, y: place.y, bottom: place.bottom ?? place.y };
      if (live) {
        const { from, to } = editor.state.selection;
        const start = editor.view.coordsAtPos(from);
        const end = editor.view.coordsAtPos(to);
        anchor = { x: (start.left + end.right) / 2, y: Math.min(start.top, end.top), bottom: Math.max(start.bottom, end.bottom) };
      }
      // Where the menu sits without a shift, from its layout size: the
      // opening animation scales it, so its on-screen box would mislead.
      const rect = { width: el.offsetWidth, height: el.offsetHeight };
      const left = centered ? anchor.x - rect.width / 2 : anchor.x + 2;
      const top = centered ? anchor.y - rect.height - GAP : anchor.y + 2;
      const vv = window.visualViewport;
      // Clear of the safe areas (#708), like the toolbar's menus.
      const safe = safeInsets();
      const minX = safe.left + 8;
      const minY = (vv?.offsetTop ?? 0) + safe.top + 8;
      const maxX = (vv?.width ?? window.innerWidth) - safe.right - 8;
      let maxY = (vv ? vv.offsetTop + vv.height : window.innerHeight) - safe.bottom - 8;
      const x = keepInside(left, rect.width, minX, maxX);
      let y = 0;
      const around = editor && !editor.isDestroyed ? surroundings(editor) : null;
      // A selection made by touch (#917): below its handles, or above the
      // system's selection bar – never over the selected text.
      if (place.touch && around) {
        if (around.toolbar && around.toolbar.top >= anchor.bottom) maxY = Math.min(maxY, around.toolbar.top - 8);
        let minTop = Math.max(minY, around.minTop);
        for (const bar of [...around.bars, ...(around.toolbar && around.toolbar.bottom <= anchor.y ? [around.toolbar] : [])])
          if (bar.bottom <= anchor.y) minTop = Math.max(minTop, bar.bottom + 8);
        y = touchMenuTop({ selection: { top: anchor.y, bottom: anchor.bottom }, height: rect.height, minTop, maxBottom: maxY }) - top;
      } else if (place.mode !== "selection" || !around) {
        y = top < minY ? minY - top : top + rect.height > maxY ? maxY - top - rect.height : 0;
      } else {
        // Above the selection, or below it where above would cover the
        // toolbar, a bar at the top or leave the visible area (#210).
        // A toolbar docked at the bottom (on the phone's keyboard) ends the
        // room below.
        if (around.toolbar && around.toolbar.top >= anchor.bottom) maxY = Math.min(maxY, around.toolbar.top - 8);
        const side = textMenuSide({
          selection: { top: anchor.y, bottom: anchor.bottom },
          menu: { left: left + x, width: rect.width, height: rect.height },
          gap: GAP,
          minTop: Math.max(minY, around.minTop),
          toolbar: around.toolbar,
          bars: around.bars,
        });
        const at = side === "above" ? top : anchor.bottom + GAP;
        // Below and too tall for the room left: moved up as far as needed.
        const fit = side === "below" && at + rect.height > maxY ? Math.max(maxY - at - rect.height, minY - at) : 0;
        y = at - top + fit;
      }
      // The anchor point: the selection's middle and top (CSS translate
      // centres the menu above it), a right click's point.
      el.style.setProperty("--float-x", `${Math.round((anchor.x + x) * 4) / 4}px`);
      el.style.setProperty("--float-y", `${Math.round((anchor.y + y) * 4) / 4}px`);
      // From there it moves with the text while the document scrolls.
      followScroll(el, editor && !editor.isDestroyed ? editor.view.dom : null);
      // Its selection scrolled out of view: hidden until it is back.
      el.toggleAttribute("data-out", live && !inView(anchor.y, anchor.bottom, { top: Math.max(minY, around?.minTop ?? minY), bottom: maxY }));
      setBelow(centered && y > 0);
    };
    measureRef.current = measure;
    // A new place (its mode decides its own translate): following anew.
    stopFollowing(el);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      measureRef.current = () => {};
      observer?.disconnect();
      window.visualViewport?.removeEventListener("resize", measure);
      stopFollowing(el);
    };
  }, [place, editor]);
  if (!editor || !place) return null;
  const { from, to, empty } = editor.state.selection;
  const termSpace = (editor.extensionManager.extensions.find((x) => x.name === "vocabularyMarks")?.options as { space?: () => string | undefined } | undefined)?.space?.();
  const newTerm = empty ? null : termToAdd(editor.state.doc.textBetween(from, Math.min(to, from + 400), "\n"));
  const block = reactionBlockAt(editor.state.doc, from);
  const blockNode = block !== null ? editor.state.doc.nodeAt(block) : null;
  const mine = new Set(
    Object.entries(parseReactions(blockNode?.attrs.reactions) || {})
      .filter(([, ids]) => ids.includes(userId))
      .map(([emoji]) => emoji),
  );
  const task = editable ? taskAtSelection(editor.view) : null;
  // All tasks at once (#309) on right click: the checklist around the
  // caret, or the tasks in the selection.
  const bulk = editable && place.mode === "context" ? selectionTasks(editor.state) : [];
  const setAllTasks = (action: BulkTaskAction) => {
    const tr = bulkTasks(editor.state, bulk, action);
    if (tr) editor.view.dispatch(tr);
  };
  // The checked ones out (#1052), after a question with the count; nothing
  // goes when someone changed these tasks while it was open.
  const deleteChecked = async () => {
    const tasks = bulk;
    const removal = checkedRemoval(editor.state.doc, tasks);
    if (!removal.removed) return;
    const before = editor.state.doc;
    const question = deleteCheckedQuestion(t, removal, keyHints.suffix("Mod+Z"));
    if (!(await confirmDanger(question.text, question.confirm))) return;
    if (editor.isDestroyed || !editor.isEditable) return;
    if (!sameTasks(before, editor.state.doc, tasks))
      return void showToast({ text: t("Die Checkliste wurde inzwischen geändert. Bitte versuch es noch einmal.", "The checklist was changed meanwhile. Please try again."), tone: "error" });
    const tr = deleteCheckedTasks(editor.state, tasks);
    if (tr) applyBlockChange(editor, tr);
    editor.commands.focus();
  };
  // Over a selection made with a mouse or keys: every mark, "Umwandeln in"
  // and colour. A right click and a touch selection next to the toolbar have
  // the quick formats only (#210): the toolbar has the others, and they keep
  // their shortcuts. Without the toolbar (hidden, or focus mode, #235)
  // formula, clearing and its rarer actions in "…" join them.
  const full = !toolbarOf(editor);
  const rich = full || (place.mode === "selection" && !place.touch);
  const marks = new Set(textMenuMarks(!rich, toolbarLayout().hidden));
  const run = (fn: () => void) => () => {
    fn();
    close();
  };
  const mark = (name: string, label: string, icon: React.ReactNode, toggle: () => void) => (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={editor.isActive(name)}
      aria-label={label}
      title={label}
      className={editor.isActive(name) ? "active" : ""}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => toggle()}
    >
      {icon}
    </button>
  );
  // Lists of the menu (Turn into, colour, "…") take the focus; what they
  // change is the selection the menu was opened for.
  const kept = { from, to };
  const chain = () => {
    const c = editor.chain().focus();
    return kept.to <= editor.state.doc.content.size ? c.setTextSelection(kept) : c;
  };
  const current = currentTextBlock(editor.state);
  const turnLabels: [TextBlockKind, string, React.ReactNode][] = [
    [{ type: "paragraph" }, t("Text", "Text"), <TextT key="t" size={16} />],
    [{ type: "heading", level: 1 }, t("Überschrift 1", "Heading 1"), <TextHOne key="1" size={16} />],
    [{ type: "heading", level: 2 }, t("Überschrift 2", "Heading 2"), <TextHTwo key="2" size={16} />],
    [{ type: "heading", level: 3 }, t("Überschrift 3", "Heading 3"), <TextHThree key="3" size={16} />],
    [{ type: "bulletList" }, t("Aufzählung", "Bulleted list"), <ListBullets key="b" size={16} />],
    [{ type: "orderedList" }, t("Nummerierte Liste", "Numbered list"), <ListNumbers key="o" size={16} />],
    [{ type: "taskList" }, t("Aufgabenliste", "Task list"), <CheckSquare key="k" size={16} />],
    [{ type: "toggle", heading: null }, t("Aufklappbarer Block", "Toggle"), <CaretRight key="g" size={16} />],
    [{ type: "blockquote" }, t("Zitat", "Quote"), <Quotes key="q" size={16} />],
    [{ type: "callout" }, t("Hinweis", "Callout"), <Info key="i" size={16} />],
    [{ type: "codeBlock" }, t("Code", "Code"), <CodeBlock key="c" size={16} />],
  ];
  const currentLabel = current ? turnLabels.find(([kind]) => sameKind(kind, current.kind))?.[1] || t("Text", "Text") : t("Text", "Text");
  // Out of the current type first (list, quote, heading), then into the
  // new one – as the right-click row does; a toggle and a formula through
  // lib/block-turn.ts like the block menu (#238).
  const turnInto = (kind: TextBlockKind) => {
    if (current && sameKind(kind, current.kind)) return;
    const c = chain();
    switch (kind.type) {
      case "paragraph":
        return c.clearNodes().run();
      case "heading":
        return c.clearNodes().setHeading({ level: kind.level as 1 | 2 | 3 }).run();
      case "bulletList":
        return c.clearNodes().toggleBulletList().run();
      case "orderedList":
        return c.clearNodes().toggleOrderedList().run();
      case "taskList":
        return c.clearNodes().toggleTaskList().run();
      case "blockquote":
        return c.clearNodes().toggleBlockquote().run();
      case "callout":
        return c.clearNodes().wrapIn("callout", { type: "note" }).run();
      case "codeBlock":
        return c.clearNodes().setCodeBlock().run();
      case "toggle": {
        const at = currentTextBlock(editor.state);
        if (at) c.command(({ tr }) => blockToToggle(tr, at.pos, null)).run();
        return;
      }
    }
  };
  const subMenu = (props: { label: string; trigger: React.ReactNode; className?: string; title?: string; children: React.ReactNode }) => (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild>
        <button type="button" role="menuitem" className={props.className} aria-label={props.label} title={props.title ?? props.label} onMouseDown={(e) => e.preventDefault()}>
          {props.trigger}
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <FormatMenuContent
          className="dropdown text-menu-sub"
          side="bottom"
          align="start"
          sideOffset={6}
          // Clear of the notch and the home indicator (#708).
          collisionPadding={safeCollisionPadding()}
        >
          {props.children}
        </FormatMenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
  // `active`: something that is on or off, with `one` one of a choice.
  const subItem = (label: string, icon: React.ReactNode, action: () => void, active?: boolean, one = false) => {
    const props = {
      className: `dropdown-item text-menu-sub-item${active ? " active" : ""}`,
      onSelect: () => {
        action();
        close();
      },
    };
    if (active === undefined)
      return (
        <Dropdown.Item key={label} {...props}>
          {icon}
          <span>{label}</span>
        </Dropdown.Item>
      );
    return (
      <Dropdown.CheckboxItem key={label} {...props} checked={active} role={one ? "menuitemradio" : "menuitemcheckbox"}>
        {icon}
        <span>{label}</span>
        <Dropdown.ItemIndicator className="text-menu-sub-check">
          <Check size={14} aria-hidden />
        </Dropdown.ItemIndicator>
      </Dropdown.CheckboxItem>
    );
  };
  // A result's row: inserting it after the selection; the button at its
  // end copies it (a sibling, so Tab reaches it and Enter on either does
  // only its own thing).
  const calcRow = (action: MathAction) => (
    <div key={action.kind + action.text} className="text-menu-calc-row">
      <button
        type="button"
        role="menuitem"
        title={t("Hinter der Auswahl einfügen", "Insert after the selection")}
        onClick={run(() => editor.view.dispatch(editor.state.tr.insertText(` ${action.text}`, to)))}
      >
        <Equals size={15} />
        <span>{action.label}</span>
        <strong>{mathActionResult(action)}</strong>
      </button>
      <button
        type="button"
        role="menuitem"
        className="text-menu-calc-copy"
        aria-label={t("Ergebnis kopieren", "Copy result")}
        title={t("Ergebnis kopieren", "Copy result")}
        onClick={() => {
          void copyOrShow(mathActionResult(action)).then((copied) => copied && showToast({ text: t("Kopiert", "Copied") }));
        }}
      >
        <Copy size={15} />
      </button>
    </div>
  );
  // Cut, copy and paste on right click: small icons like the formatting
  // above, the keys in their tooltips. Cut and copy run the browser's own
  // command on the editor (its copy handler: marks and blocks as with the
  // keys); paste goes through the desktop app or the clipboard API into the
  // editor's paste handling. Without either (an insecure page, an old
  // browser) "Einfügen" stays disabled and names the keys.
  const clipboardRow = place.mode === "context" && !place.touch;
  const pasteFrom = clipboardRow ? pasteSource(desktopApp()?.edit, typeof navigator === "undefined" ? undefined : navigator.clipboard) : null;
  const pasteKeys = keyHints.keys("Mod+V");
  const pasteByKeys = pasteKeys ? t(`Mit ${pasteKeys} einfügen`, `Paste with ${pasteKeys}`) : t("Mit der Tastatur einfügen", "Paste with the keyboard");
  const clip = (command: ClipboardCommand) => {
    close();
    void cutOrCopy(command, (c) => document.execCommand(c), desktopApp()?.edit).then((done) => {
      if (!done)
        showToast({
          text: command === "cut" ? t("Ausschneiden nicht möglich.", "Cutting failed.") : t("Kopieren nicht möglich.", "Copying failed."),
          tone: "error",
        });
    });
  };
  const paste = async () => {
    close();
    const failed = () => showToast({ text: t(`Einfügen nicht möglich. ${pasteByKeys}.`, `Pasting failed. ${pasteByKeys}.`), tone: "error" });
    editor.view.focus();
    const desktop = desktopApp()?.edit;
    if (pasteFrom === "desktop" && desktop?.paste) {
      if (!(await desktop.paste().catch(() => false))) failed();
      return;
    }
    try {
      const content = await readClipboard(navigator.clipboard);
      if (editor.isDestroyed) return;
      if (emptyContent(content)) return;
      editor.view.focus();
      if (!pasteContent(editor.view, content)) failed();
    } catch {
      failed();
    }
  };
  const clipButton = (label: string, combo: string, icon: React.ReactNode, disabled: boolean, action: () => void, hint?: string) => (
    <button
      type="button"
      role="menuitem"
      aria-label={label}
      aria-disabled={disabled || undefined}
      title={hint ?? label + keyHints.suffix(combo)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (!disabled) action();
      }}
    >
      {icon}
    </button>
  );
  // Its entries stand in rows: all four arrows go through them in order, and
  // so does Tab, which leaves a menu only with Escape (the text takes it).
  const menuKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Not from its lists, which are elsewhere in the page.
    if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      // A second time: the browser's menu, as with the right button (#1689).
      browserMenu.current = true;
      close();
      return editor.view.focus();
    }
    const items = menuItems(event.currentTarget);
    const key = event.key === "Tab" ? (event.shiftKey ? "ArrowUp" : "ArrowDown") : event.key;
    const next = nextMenuIndex(key, items.indexOf(document.activeElement as HTMLElement), items.length, "both");
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    items[next].focus();
  };
  return (
    <div
      ref={menu}
      // Below the selection it unfolds from its top edge (app/globals.css).
      className={`text-menu ${place.mode}${below ? " below" : ""}${place.touch ? " touch" : ""}`}
      role="menu"
      aria-label={t("Textmenü", "Text menu")}
      // Also from its lists (React's tree): they belong to it.
      onFocus={() => {
        held.current = true;
      }}
      onBlur={(event) => {
        if (event.relatedTarget) held.current = false;
      }}
      onKeyDown={menuKeys}
      onMouseDown={(e) => {
        if (!(e.target as HTMLElement).closest("input")) e.preventDefault();
      }}
    >
      {editable && place.mode === "context" && spelling && (
        <div className="text-menu-calc text-menu-spelling" role="group" aria-label={t("Rechtschreibung", "Spelling")}>
          {spelling.suggestions.length ? (
            spelling.suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                role="menuitem"
                title={t(`„${spelling.word}“ ersetzen`, `Replace “${spelling.word}”`)}
                onClick={run(() => {
                  // Only if the word is still there (the text may have changed).
                  if (editor.state.doc.textBetween(spelling.from, spelling.to) !== spelling.word) return;
                  // Typed over the word: its marks (bold, a link) stay.
                  editor.view.dispatch(editor.state.tr.insertText(suggestion, spelling.from, spelling.to));
                  editor.commands.focus();
                })}
              >
                <TextAa size={15} />
                <strong>{suggestion}</strong>
              </button>
            ))
          ) : (
            <span className="text-menu-note">{t("Keine Vorschläge", "No suggestions")}</span>
          )}
          <button type="button" role="menuitem" onClick={run(() => void desktopApp()?.spelling?.addWord(spelling.word))}>
            <BookOpen size={15} />
            <span>{t("Zum Wörterbuch hinzufügen", "Add to dictionary")}</span>
          </button>
        </div>
      )}
      {place.touch && editable && block !== null && userId && (
        <div className="text-menu-reactions" role="group" aria-label={t("Auf den Absatz reagieren", "React to the paragraph")}>
          {reactions.map((emoji) => (
            <button
              key={emoji}
              type="button"
              role="menuitemcheckbox"
              aria-checked={mine.has(emoji)}
              aria-label={t(`Mit ${emoji} reagieren`, `React with ${emoji}`)}
              className={mine.has(emoji) ? "active" : ""}
              onClick={run(() => setReactions(editor.view, block, emoji, userId))}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
      {editable && (
        <div className={`text-menu-format${full ? " full" : ""}`} role="group" aria-label={t("Formatieren", "Format")}>
          {mark("bold", t("Fett", "Bold"), <TextB size={16} />, () => editor.chain().focus().toggleBold().run())}
          {mark("italic", t("Kursiv", "Italic"), <TextItalic size={16} />, () => editor.chain().focus().toggleItalic().run())}
          {marks.has("underline") &&
            mark("underline", t("Unterstrichen", "Underline"), <TextUnderline size={16} />, () => editor.chain().focus().toggleUnderline().run())}
          {marks.has("strike") &&
            mark("strike", t("Durchgestrichen", "Strikethrough"), <TextStrikethrough size={16} />, () => editor.chain().focus().toggleStrike().run())}
          {mark("code", "Code", <Code size={16} />, () => editor.chain().focus().toggleCode().run())}
          <button type="button" role="menuitem" aria-label="Link" title="Link" onClick={run(onLink)}>
            <LinkSimple size={16} />
          </button>
          {rich &&
            current &&
            subMenu({
              label: t(`Umwandeln in: ${currentLabel}`, `Turn into: ${currentLabel}`),
              title: t("Umwandeln in", "Turn into"),
              className: "text-menu-turn-button",
              trigger: (
                <>
                  <span>{currentLabel}</span>
                  <CaretDown size={11} weight="bold" aria-hidden />
                </>
              ),
              children: (
                <>
                  <Dropdown.Label className="text-menu-sub-label">{t("Umwandeln in", "Turn into")}</Dropdown.Label>
                  {turnLabels.map(([kind, label, icon]) => subItem(label, icon, () => turnInto(kind), sameKind(kind, current.kind), true))}
                  <Dropdown.Item
                    className="dropdown-item text-menu-sub-item"
                    onSelect={() => {
                      const at = currentTextBlock(editor.state);
                      if (at) chain().command(({ tr }) => blockToMath(tr, at.pos)).run();
                      close();
                    }}
                  >
                    <MathOperations size={16} />
                    <span>{t("Formel", "Block equation")}</span>
                  </Dropdown.Item>
                </>
              ),
            })}
          {rich &&
            subMenu({
              label: t("Text- und Hintergrundfarbe", "Text and background colour"),
              title: t("Farbe", "Colour"),
              trigger: <Palette size={16} />,
              children: (
                <div className="color-menu">
                  <ColourItems
                    editor={editor}
                    onText={(color) => {
                      chain().setTextColor(color).run();
                      close();
                    }}
                    onHighlight={(color) => {
                      chain().setHighlight({ color }).run();
                      close();
                    }}
                    onClear={() => {
                      chain().unsetTextColor().unsetHighlight().run();
                      close();
                    }}
                  />
                </div>
              ),
            })}
          {marks.has("highlight") &&
            mark("highlight", t("Markieren", "Highlight"), <HighlighterCircle size={16} />, () => editor.chain().focus().toggleHighlight().run())}
          {full && tools && (
            <button
              type="button"
              role="menuitem"
              aria-label={t("Inline-Formel", "Inline formula")}
              title={t("Inline-Formel", "Inline formula")}
              onClick={run(() => tools.inlineMath())}
            >
              <FunctionIcon size={16} />
            </button>
          )}
          {full && (
            <button
              type="button"
              role="menuitem"
              aria-label={t("Formatierung entfernen", "Clear formatting")}
              title={t("Formatierung entfernen", "Clear formatting")}
              onClick={run(() => {
                let c = chain();
                for (const name of CLEARED_MARKS) if (editor.schema.marks[name]) c = c.unsetMark(name);
                c.run();
              })}
            >
              <TextTSlash size={16} />
            </button>
          )}
          {full &&
            tools &&
            subMenu({
              label: t("Weitere Formatierungen", "More formatting"),
              trigger: <DotsThree size={16} weight="bold" />,
              children: (
                <>
                  {subItem(t("Hochgestellt", "Superscript"), <TextSuperscript size={16} />, () => chain().toggleSuperscript().run(), editor.isActive("superscript"))}
                  {subItem(t("Tiefgestellt", "Subscript"), <TextSubscript size={16} />, () => chain().toggleSubscript().run(), editor.isActive("subscript"))}
                  {subItem(t("Verdecken (Spoiler)", "Hide (spoiler)"), <EyeSlash size={16} />, () => chain().toggleMark("spoiler").run(), editor.isActive("spoiler"))}
                  {editor.schema.marks.cloze &&
                    (editor.isActive("cloze")
                      ? subItem(t("Lücke entfernen", "Remove cloze"), <Cards size={16} />, () => chain().unsetCloze().run())
                      : (
                        <>
                          {subItem(t("Als Lücke (neue Nummer)", "As cloze (new number)"), <Cards size={16} />, () => chain().setCloze().run())}
                          {subItem(t("Als Lücke (gleiche Nummer wie vorige)", "As cloze (same number as before)"), <Cards size={16} />, () => chain().setCloze({ same: true }).run())}
                        </>
                      ))}
                  <Dropdown.Separator className="dropdown-separator" />
                  {subItem(t("Linksbündig", "Align left"), <TextAlignLeft size={16} />, () => chain().unsetTextAlign().run(), !["center", "right", "justify"].some((textAlign) => editor.isActive({ textAlign })), true)}
                  {subItem(t("Zentrieren", "Centre||action"), <TextAlignCenter size={16} />, () => chain().setTextAlign("center").run(), editor.isActive({ textAlign: "center" }), true)}
                  {subItem(t("Rechtsbündig", "Align right"), <TextAlignRight size={16} />, () => chain().setTextAlign("right").run(), editor.isActive({ textAlign: "right" }), true)}
                  <Dropdown.Separator className="dropdown-separator" />
                  {subItem(t("Block nach oben", "Move block up"), <ArrowUp size={16} />, () => tools.moveBlock(-1))}
                  {subItem(t("Block nach unten", "Move block down"), <ArrowDown size={16} />, () => tools.moveBlock(1))}
                  <Dropdown.Separator className="dropdown-separator" />
                  {subItem(tools.suggesting ? t("Vorschlagen beenden", "Stop suggesting") : t("Vorschlagen", "Suggest"), <PencilLine size={16} />, () =>
                    tools.setSuggesting(!tools.suggesting),
                  )}
                  {subItem(t("Autoren anzeigen", "Show authors"), <UsersThree size={16} />, () => tools.setAuthors(!tools.authors), tools.authors)}
                  {subItem(t("Inhaltsverzeichnis", "Table of contents"), <TreeView size={16} />, () => tools.outline())}
                </>
              ),
            })}
          {!place.touch &&
            block !== null &&
            userId &&
            subMenu({
              label: t("Auf den Absatz reagieren", "React to the paragraph"),
              className: "text-menu-react-button",
              trigger: <Smiley size={16} />,
              children: (
                <div className="text-menu-reactions" role="group">
                  {reactions.map((emoji) => (
                    <Dropdown.CheckboxItem
                      key={emoji}
                      checked={mine.has(emoji)}
                      aria-label={t(`Mit ${emoji} reagieren`, `React with ${emoji}`)}
                      className={mine.has(emoji) ? "active" : ""}
                      onSelect={() => {
                        setReactions(editor.view, block, emoji, userId);
                        close();
                      }}
                    >
                      {emoji}
                    </Dropdown.CheckboxItem>
                  ))}
                </div>
              ),
            })}
        </div>
      )}
      {editable && place.mode === "context" && !full && (
        <div className="text-menu-format text-menu-turn" role="group" aria-label={t("Umwandeln in", "Turn into")}>
          {(
            [
              ["paragraph", t("Text", "Text"), <TextT key="t" size={16} />, () => true, (c) => c],
              ["h1", t("Überschrift 1", "Heading 1"), <TextHOne key="1" size={16} />, () => editor.isActive("heading", { level: 1 }), (c) => c.setHeading({ level: 1 })],
              ["h2", t("Überschrift 2", "Heading 2"), <TextHTwo key="2" size={16} />, () => editor.isActive("heading", { level: 2 }), (c) => c.setHeading({ level: 2 })],
              ["h3", t("Überschrift 3", "Heading 3"), <TextHThree key="3" size={16} />, () => editor.isActive("heading", { level: 3 }), (c) => c.setHeading({ level: 3 })],
              ["bullet", t("Aufzählung", "Bulleted list"), <ListBullets key="b" size={16} />, () => editor.isActive("bulletList"), (c) => c.toggleBulletList()],
              ["ordered", t("Nummerierte Liste", "Numbered list"), <ListNumbers key="o" size={16} />, () => editor.isActive("orderedList"), (c) => c.toggleOrderedList()],
              ["task", t("Aufgabenliste", "Task list"), <CheckSquare key="k" size={16} />, () => editor.isActive("taskList"), (c) => c.toggleTaskList()],
              ["quote", t("Zitat", "Quote"), <Quotes key="q" size={16} />, () => editor.isActive("blockquote"), (c) => c.toggleBlockquote()],
              ["code", t("Code", "Code"), <CodeBlock key="c" size={16} />, () => editor.isActive("codeBlock"), (c) => c.setCodeBlock()],
            ] as [string, string, React.ReactNode, () => boolean, (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>][]
          ).map(([key, label, icon, isActive, apply]) => {
            const plain = !["heading", "bulletList", "orderedList", "taskList", "blockquote", "codeBlock"].some((n) => editor.isActive(n));
            const active = key === "paragraph" ? plain : isActive();
            return (
              <button
                key={key}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                aria-label={t(`Umwandeln in ${label}`, `Turn into ${label}`)}
                title={label}
                className={active ? "active" : ""}
                onClick={run(() => {
                  if (active && key !== "paragraph") return;
                  // Out of the current type first (list, quote, heading), then into the new one.
                  apply(editor.chain().focus().clearNodes()).run();
                })}
              >
                {icon}
              </button>
            );
          })}
        </div>
      )}
      {clipboardRow && (
        <div className="text-menu-format text-menu-turn text-menu-clipboard" role="group" aria-label={t("Zwischenablage", "Clipboard")}>
          {clipButton(t("Ausschneiden", "Cut"), "Mod+X", <Scissors size={16} />, empty || !editable, () => clip("cut"))}
          {clipButton(t("Kopieren", "Copy"), "Mod+C", <Copy size={16} />, empty, () => clip("copy"))}
          {clipButton(t("Einfügen", "Paste"), "Mod+V", <ClipboardText size={16} />, !editable || !pasteFrom, () => void paste(), editable && !pasteFrom ? pasteByKeys : undefined)}
        </div>
      )}
      {editable && latex && (
        <div className="text-menu-calc" role="group" aria-label={t("Formeln", "Formulas")}>
          <button
            type="button"
            role="menuitem"
            title={t("\\[ … \\] und \\( … \\) als Formeln darstellen", "Show \\[ … \\] and \\( … \\) as formulas")}
            onClick={run(() => {
              const { from, to } = editor.state.selection;
              const tr = latexToFormulas(editor.state, from, to);
              if (tr) editor.view.dispatch(tr);
            })}
          >
            <MathOperations size={15} />
            <span>{t("In Formeln umwandeln", "Turn into formulas")}</span>
          </button>
        </div>
      )}
      {bulk.length > 0 && (
        <div className="text-menu-calc text-menu-tasks" role="group" aria-label={t("Aufgaben", "Tasks")}>
          <button type="button" role="menuitem" disabled={!canBulkTasks(editor.state.doc, bulk, "open")} onClick={run(() => setAllTasks("open"))}>
            <Square size={15} />
            <span>{t("Alle als offen markieren", "Mark all as open")}</span>
          </button>
          <button type="button" role="menuitem" disabled={!canBulkTasks(editor.state.doc, bulk, "done")} onClick={run(() => setAllTasks("done"))}>
            <CheckSquareOffset size={15} />
            <span>{t("Alle abhaken", "Check all")}</span>
          </button>
          <button type="button" role="menuitem" className="danger" disabled={!canDeleteChecked(editor.state.doc, bulk)} onClick={run(() => void deleteChecked())}>
            <ListChecks size={15} />
            <span>{t("Erledigte löschen", "Delete checked items")}</span>
          </button>
        </div>
      )}
      {(calc.length > 0 || analysis.length > 0 || graph || arrows) && (
        <div className="text-menu-calc" role="group" aria-label={t("Rechnen", "Calculate")}>
          {graph && (
            <button
              type="button"
              role="menuitem"
              title={t("Funktionsgraph unter dem Absatz einfügen", "Insert a function graph below the paragraph")}
              onClick={run(() => {
                const $to = editor.state.doc.resolve(to);
                const after = $to.after(Math.max(1, $to.depth));
                editor
                  .chain()
                  .insertContentAt(after, { type: "functionPlot", attrs: { plot: JSON.stringify({ functions: [{ expr: graph, color: "#3b3fd8" }] }) } })
                  .run();
              })}
            >
              <ChartLine size={15} />
              <span>{t("Graph zeichnen", "Draw graph")}</span>
              <strong>{`f(x) = ${graph}`}</strong>
            </button>
          )}
          {arrows && (
            <button
              type="button"
              role="menuitem"
              title={t("Die Vektoren unter dem Absatz zeichnen", "Draw the vectors below the paragraph")}
              onClick={run(() => {
                const $to = editor.state.doc.resolve(to);
                const after = $to.after(Math.max(1, $to.depth));
                const colors = ["#3b3fd8", "#e03131", "#2f9e44", "#f08c00", "#9c36b5", "#1098ad"];
                editor
                  .chain()
                  .insertContentAt(after, { type: "functionPlot", attrs: { plot: JSON.stringify({ functions: arrows.map((expr, i) => ({ expr, color: colors[i % colors.length] })) }) } })
                  .run();
              })}
            >
              <ChartLine size={15} />
              <span>{t("Vektoren zeichnen", "Draw vectors")}</span>
              <strong>{arrows.length === 1 ? arrows[0] : t(`${arrows.length} Pfeile`, `${arrows.length} arrows`)}</strong>
            </button>
          )}
          {calc.map(calcRow)}
          {analysis.length > 0 && (
            <button
              type="button"
              role="menuitem"
              className="text-menu-calc-group"
              aria-expanded={analysisOpen}
              title={t("Ableitungen, Kurvendiskussion, Integrale, Grenzwerte", "Derivatives, curve analysis, integrals, limits")}
              onClick={() => setAnalysisOpen((open) => !open)}
            >
              {analysisOpen ? <CaretDown size={15} /> : <CaretRight size={15} />}
              <span>{t("Analysis", "Calculus")}</span>
              <strong>{analysis.length}</strong>
            </button>
          )}
          {analysisOpen && analysis.map(calcRow)}
        </div>
      )}
      <div className="text-menu-actions" role="group">
        {editable && ai !== "hidden" && onAi && (
          <button
            type="button"
            role="menuitem"
            className="text-menu-ai"
            aria-disabled={ai === "blocked" || undefined}
            title={ai === "blocked" ? aiHint : t("KI-Schreibassistent", "AI writing assistant") + keyHints.suffix("Mod+J")}
            onClick={() => {
              if (ai === "blocked") return;
              close();
              onAi();
            }}
          >
            <Sparkle size={15} weight="fill" /> {t("KI", "AI")}
          </button>
        )}
        {task && (
          <button
            type="button"
            role="menuitem"
            onClick={(e) => {
              // The picker opens where the menu was (read before it closes).
              pickTaskDue(editor.view, e.currentTarget);
              close();
            }}
          >
            <CalendarBlank size={15} /> {task.node.attrs.due ? t("Fälligkeit ändern", "Change due date") : t("Fälligkeit", "Due date")}
          </button>
        )}
        {comments && (
          <button
            type="button"
            role="menuitem"
            onClick={run(() => editor.view.dom.dispatchEvent(new CustomEvent("comment-create")))}
          >
            <ChatCircle size={15} /> {t("Kommentieren", "Comment")}
          </button>
        )}
        {editable && editor.can().openFootnote() && (
          <button
            type="button"
            role="menuitem"
            title={t("Fußnote einfügen", "Insert footnote") + keyHints.suffix("Mod+Alt+F")}
            onClick={run(() => editor.commands.openFootnote())}
          >
            <Note size={15} /> {t("Fußnote", "Footnote")}
          </button>
        )}
        {/* The selected words as a vocabulary's term (#1799). */}
        {editable && !empty && newTerm && (
          <button type="button" role="menuitem" onClick={run(() => window.dispatchEvent(new CustomEvent<AddTerm>(ADD_TERM_EVENT, { detail: { text: newTerm, space: termSpace } })))}>
            <BookBookmark size={15} /> {knownTerm(newTerm, termSpace) ? t("Im Vokabular öffnen", "Open in vocabulary") : t("Zum Vokabular hinzufügen", "Add to vocabulary")}
          </button>
        )}
        {!empty && !clipboardRow && (
          <button
            type="button"
            role="menuitem"
            onClick={run(() => {
              // Feedback like "Copy result" above (#707).
              void copyOrShow(editor.state.doc.textBetween(from, to, "\n")).then((copied) => copied && showToast({ text: t("Kopiert", "Copied") }));
            })}
          >
            <Copy size={15} /> {t("Kopieren", "Copy")}
          </button>
        )}
        {!empty && cards !== "hidden" && onCards && (
          <button
            type="button"
            role="menuitem"
            aria-disabled={cards === "blocked" || undefined}
            // Short on the button ("Lernkarten"), the full action for screen
            // readers – the name still contains the visible label.
            aria-label={t("Lernkarten erstellen", "Create flashcards")}
            title={cards === "blocked" ? aiHint : t("Lernkarten aus der Auswahl mit KI erstellen", "Create flashcards from the selection with AI")}
            onClick={() => {
              if (cards === "blocked") return;
              const text = editor.state.doc.textBetween(from, to, "\n");
              close();
              onCards(text);
            }}
          >
            <Cards size={15} /> {t("Lernkarten", "Flashcards")}
          </button>
        )}
        {!empty && results !== "hidden" && onResults && (
          <button
            type="button"
            role="menuitem"
            aria-disabled={results === "blocked" || undefined}
            aria-label={t("Ergebnisse ableiten", "Extract results")}
            title={results === "blocked" ? aiHint : t("Aufgaben, Entscheidungen und mehr aus der Auswahl mit KI ableiten", "Extract tasks, decisions and more from the selection with AI")}
            onClick={() => {
              if (results === "blocked") return;
              const text = editor.state.doc.textBetween(from, to, "\n");
              close();
              onResults(text);
            }}
          >
            <ListChecks size={15} /> {t("Ergebnisse", "Results")}
          </button>
        )}
      </div>
      {/* The desktop app shows its suggestions at the top. */}
      {editable && place.mode === "context" && !place.touch && !desktopApp()?.spelling && (
        <p className="text-menu-hint">{t("Rechtschreibvorschläge: noch einmal rechtsklicken", "Spelling suggestions: right-click again")}</p>
      )}
    </div>
  );
}
