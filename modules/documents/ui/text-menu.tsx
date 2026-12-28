"use client";
// The menu for text: selecting text shows it above the selection – below it
// where above would cover the formatting toolbar or another bar at the top
// (#210, modules/documents/text-menu-placement.ts) – a right click opens it at the pointer (Shift + right click keeps the browser's
// own menu). Whether selecting shows it is the person's "Menü bei
// Textauswahl" (#200, modules/shared/text-menu-pref.ts): by default only for a
// selection made with a mouse, trackpad or keyboard – on a phone or tablet
// the system's selection menu and the toolbar docked on the keyboard
// (formatting, comment) take over. The right click (a long press where the
// browser reports it as one, e.g. Android) opens it in every mode – after a
// long press only once the browser's selection has settled, below it (#917).
// Reactions for the paragraph, quick formatting (bold, italic, code, link –
// the toolbar has all of it), calculating a selected
// expression (insert or copy the result), a comment, copying. "Umwandeln in" changes the type
// of the line (text, heading, list, quote, code) and keeps its text; it is
// offered on right-click, so the menu over a selection stays small. The
// right click (with a mouse – a long press has the system's own bar) also
// has cut, copy and paste as small icons (modules/ui/text-menu-clipboard.ts): the
// editor's own clipboard handling, as with the keys. In the
// desktop app a right click on a misspelled word adds the spell checker's
// suggestions at the top (the app's own menu does not appear over this one).
import { z } from "zod";
import { elementOf, nodeOf } from "@/modules/ui/dom-target";
import { documentFailed } from "./document-action";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { desktopApp } from "@/modules/ui/native-app";
import { longPressContext, sameSpot, pointerInput, showsMenuOnSelection, TOUCH_SETTLE_MS, type SelectionInput } from "@/modules/shared/text-menu-pref";
import { textMenuPref } from "@/modules/documents/text-menu-pref-client";
import { wordAt } from "@/modules/documents/spelling-word";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { useCallback, useEffectEvent, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useSubscription, useLayoutSync } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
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
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { NodeSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { blockToMath, blockToToggle } from "@/modules/documents/block-turn";
import { highlightColors, textColors } from "@/modules/document-model/text-marks";
import { readRecentColors, rememberColor } from "@/modules/documents/recent-colors";
import { blockColorLabels } from "@/modules/document-model/block-colors";
import { CLEARED_MARKS, currentTextBlock, sameKind, type TextBlockKind } from "@/modules/documents/text-menu-turn";
import type { AiAvailability } from "@/modules/ui/ui/ai-context";
import { hasLatexText } from "@/modules/shared/latex-pattern";
import { latexToFormulas } from "@/modules/math/latex-convert";
import { reactionBlockAt, setReactions, parseReactions } from "@/modules/document-model/block-reactions";
import { pickTaskDue, taskAtSelection } from "@/modules/editor-kit/task-due-plugin";
import { bulkTasks, canBulkTasks, selectionTasks, type BulkTaskAction } from "@/modules/tasks/task-bulk";
import { canDeleteChecked, checkedRemoval, deleteCheckedQuestion, deleteCheckedTasks, sameTasks } from "@/modules/documents/task-delete-checked";
import { applyBlockChange } from "@/modules/documents/block-shortcuts";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { mathActionResult } from "@/modules/math/math-action";
import { newPlot } from "@/modules/math/plot-config";
import type { MathAction } from "@/modules/math/math-solve";
import { showToast } from "@/modules/ui/ui/toast";
import { ADD_TERM_EVENT, knownTerm, termToAdd } from "@/modules/vocabulary/ui/vocabulary-store";
import { safeCollisionPadding, safeInsets } from "@/modules/ui/ui/safe-area";
import { textMenuMarks, textMenuSide, touchMenuTop, type MenuRect } from "@/modules/documents/text-menu-placement";
import { cutOrCopy, emptyContent, pasteContent, pasteSource, readClipboard, type ClipboardCommand } from "@/modules/ui/text-menu-clipboard";
import { toolbarLayout } from "@/modules/documents/toolbar-layout-client";
import { floatingMenuOpened, onOtherFloatingMenu } from "@/modules/editor-kit/floating-menu";
import { followScroll, inView, keepInside, stopFollowing } from "@/modules/ui/scroll-follow";
import { requestBlockMenu } from "@/modules/documents/block-menu-request";
import type { BlockMenuItem } from "@/modules/ui/ui/block-menu";

const loadMathSolve = () => import("@/modules/math/math-solve");
const loadMathAnalysis = () => import("@/modules/math/math-analysis");
const reactions = ["👍", "❤️", "🎉", "😄", "👀", "✅", "🙏", "🔥"];
// For a selection: x its middle, y its top, bottom its bottom. `touch`: for
// a selection made by touch (#917) – below the handles, clear of the
// system's selection bar (modules/documents/text-menu-placement.ts touchMenuTop).
type Place = { x: number; y: number; bottom?: number; mode: "selection" | "context"; touch?: boolean };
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
  // "Lernkarten erstellen" from the selection (modules/study/ui/ai-cards.tsx):
  // hidden without the AI feature "flashcards", disabled where the AI may not read.
  cards?: AiAvailability;
  onCards?: (text: string) => void;
  // "Ergebnisse" from the selection (#1317, modules/ai/ui/ai-results.tsx):
  // hidden without the AI feature "actions", disabled where the AI may not read.
  results?: AiAvailability;
  onResults?: (text: string) => void;
  // The toolbar's other actions, for the full menu (#235).
  tools?: TextMenuTools;
}) {
  // Render reads the live editor (selection, tasks, the block at the caret)
  // and the toolbar's DOM: a cached result would miss what changed under
  // the same `editor.view`, and "Check all" would skip a collaborator's task.
  "use no memo";
  const t = useT();
  // The swatches' names, translated (#1294).
  const colorNames = blockColorLabels(t);
  const keyHints = useKeyboardHints();
  const locale = useLocale();
  const [place, setPlace] = useState<Place | null>(null);
  const [, setEditorVersion] = useState(0);
  const menuVisible = place !== null;
  useSubscription(() => {
    if (!editor || !menuVisible) return () => {};
    const update = () => setEditorVersion((version) => version + 1);
    editor.on("transaction", update);
    return () => { editor.off("transaction", update); };
  }, [editor, menuVisible]);
  // Results for a selected calculation ("3/4 + 1/6", "(a + b)²", "2x = 8").
  const [calc, setCalc] = useState<MathAction[]>([]);
  // The selection as a function of x, for "Graph zeichnen".
  const [graph, setGraph] = useState<string | null>(null);
  // Vectors in the plane to draw ("(1; 2) + (3; 1)" → a⃗, b⃗ and the sum).
  const [arrows, setArrows] = useState<string[] | null>(null);
  // A selected function, limit or integral (modules/math/math-analysis.ts): f′, f″,
  // the curve analysis, integrals, tangents, limits – grouped under
  // "Analysis", open once asked for.
  const [analysis, setAnalysis] = useState<MathAction[]>([]);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  // Formulas written as text in the selection (\[ … \], \( … \)).
  const [latex, setLatex] = useState(false);
  const [spelling, setSpelling] = useState<Spelling | null>(null);
  const canEdit = useEffectEvent(() => editable);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => setPlace(null);
  // Where a right click has the menu open now (not a long press).
  const contextAt = useLiveRef(place?.mode === "context" && !place.touch ? place : null);
  useSubscription(() => {
    if (!editor) return () => {};
    // After selecting with the mouse or keyboard: above the selection.
    // The view exists only while the editor is mounted.
    const mounted = () => !editor.isDestroyed;
    // The input of the latest press or Shift + arrow (modules/shared/text-menu-pref.ts
    // decides with it whether selecting shows the menu).
    const coarse = !!window.matchMedia?.("(pointer: coarse)").matches;
    let lastInput: SelectionInput = pointerInput(null, coarse);
    // A second right click on the same spot (#1689): the browser's menu, with
    // its spelling suggestions. The menu goes at the press already – where it
    // had to move over the pointer (at the window's edge) it would take the
    // click instead of the text.
    let browserMenu = false;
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
      // Selected table cells have their own menu (#240, modules/documents/ui/table-controls.tsx).
      if (editor.state.selection instanceof CellSelection) return;
      // A whole block (as after moving it) is no selected text. A click into
      // another line has it still for a moment, and the menu would lie there.
      if (editor.state.selection instanceof NodeSelection) return;
      if (!editor.state.doc.textBetween(from, to, " ").trim()) return;
      setPlace({ ...selectionBox(), mode: "selection", ...(touch && { touch }) });
    };
    // The browser reports a new selection shortly after the mouse or key is
    // released; the editor knows it only then.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(showForSelection, 40);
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
    const inEditor = (event: Event) => mounted() && editor.view.dom.contains(nodeOf(event.target));
    const onPointerDown = (event: PointerEvent) => {
      const right = event.button === 2 || (event.button === 0 && event.ctrlKey);
      browserMenu = right && pointerInput(event.pointerType, coarse) === "mouse" && sameSpot(contextAt.current, { x: event.clientX, y: event.clientY });
      if (browserMenu) {
        if (menu.current) menu.current.style.display = "none";
        setPlace(null);
      }
      // Comment controls preserve the selection and editor focus. A pending
      // selection menu must not reopen over the control just pressed.
      if (!inEditor(event)) {
        clearTimeout(timer);
        longPress = null;
        return;
      }
      lastInput = pointerInput(event.pointerType, coarse);
    };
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
      if (elementOf(event.target)?.closest(".text-menu")) return;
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
    const onContext = (event: MouseEvent) => {
      // A file card's right click opens its block's menu (#796).
      if (event.shiftKey || event.defaultPrevented || !inEditor(event)) return;
      // Images, videos and embedded files keep the browser's own menu
      // (copy image, save image …).
      if (elementOf(event.target)?.closest("img, video, audio, canvas, iframe, object, embed")) return;
      // A long press (#917): the browser selects the word and shows its
      // handles and its own bar – nothing of that is prevented, and the
      // menu waits until the selection has settled (settle).
      if (longPressContext("pointerType" in event ? z.string().safeParse(event.pointerType).data : undefined, lastInput)) {
        longPress = { x: event.clientX, y: event.clientY };
        setPlace(null);
        settle();
        return;
      }
      // The context menu key sends no press: the menu is still open then.
      if (browserMenu || sameSpot(contextAt.current, { x: event.clientX, y: event.clientY })) {
        browserMenu = false;
        setPlace(null);
        return;
      }
      event.preventDefault();
      // Right click outside the selection moves the caret there first.
      const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
      const { from, to } = editor.state.selection;
      if (at && (at.pos < from || at.pos > to)) editor.commands.setTextSelection(at.pos);
      setSpelling(at && canEdit() ? misspelledAt(at.pos) : null);
      setPlace({ x: event.clientX, y: event.clientY, mode: "context" });
    };
    const onSelection = () => {
      if (editor.state.selection.empty) setPlace((p) => (p?.mode === "selection" || p?.touch ? null : p));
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
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("contextmenu", onContext);
    editor.on("selectionUpdate", onSelection);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("contextmenu", onContext);
      editor.off("selectionUpdate", onSelection);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("touchstart", onTouchStart, true);
      document.removeEventListener("touchend", onTouchEnd, true);
      document.removeEventListener("touchcancel", onTouchEnd, true);
    };
  }, [editor, contextAt]);
  // Only one floating menu at a time (modules/editor-kit/floating-menu.ts).
  const open = !!place;
  useSubscription(() => {
    if (!open || !editor || editor.isDestroyed) return () => {};
    const { dom } = editor.view;
    floatingMenuOpened(dom, "text");
    return onOtherFloatingMenu(dom, "text", () => setPlace(null));
  }, [open, editor]);
  // Places the menu again after a scroll (set by the placement below).
  const measureRef = useRef<() => void>(() => {});
  useSubscription(() => {
    if (!place) return () => {};
    const outside = (event: MouseEvent) => {
      // A finger's press may begin a scroll or drag a handle.
      if (event instanceof PointerEvent && event.type === "pointerdown" && event.pointerType !== "mouse") return;
      // Its lists open beside it (modules/documents/ui/text-menu.tsx subMenu).
      if (!menu.current?.contains(nodeOf(event.target)) && !elementOf(event.target)?.closest(".text-menu-sub")) close();
    };
    const key = (event: KeyboardEvent) => event.key === "Escape" && !elementOf(event.target)?.closest(".text-menu-sub") && close();
    const typing = (event: KeyboardEvent) => {
      // Not for keys in the menu's own lists (their type-ahead).
      if (menu.current?.contains(nodeOf(event.target)) || elementOf(event.target)?.closest(".text-menu-sub")) return;
      if (place.mode === "selection" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.length === 1) close();
    };
    document.addEventListener("mousedown", outside, true);
    // A block handle cancels the press, so no mousedown follows it.
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key);
    document.addEventListener("keydown", typing);
    // A selection menu follows its text (also the one a long press opened,
    // #917) – it moves with the document while it scrolls
    // (modules/ui/scroll-follow.ts), so a scroll only places it again (its side,
    // whether its text is still in view); the right-click menu closes.
    const moved = () => {
      if ((place.mode !== "selection" && !place.touch) || !editor) return close();
      if (editor.state.selection.empty) return close();
      measureRef.current();
    };
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", key);
      document.removeEventListener("keydown", typing);
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", close);
    };
  }, [place, editor]);
  const [mathFor, setMathFor] = useState({ place, editor, editable, locale });
  if (mathFor.place !== place || mathFor.editor !== editor || mathFor.editable !== editable || mathFor.locale !== locale) {
    setMathFor({ place, editor, editable, locale });
    setCalc([]);
    setAnalysis([]);
    setGraph(null);
    setArrows(null);
    const { from, to, empty } = editor ? editor.state.selection : { from: 0, to: 0, empty: true };
    setLatex(!!place && !!editor && editable && !empty && hasLatexText(editor.state.doc.textBetween(from, to, " ")));
  }
  const analyzeSelection = useCallback(async () => {
    if (!place || !editor || !editable) return null;
    const { from, to, empty } = editor.state.selection;
    if (empty) return null;
    const text = editor.state.doc.textBetween(from, to, " ");
    if (text.length > 300 || !/[\d)a-z]\s*[-+−*/×·÷:^²³=]|√|[([][^()[\]]*[;|,][^()[\]]*[)\]]/.test(text)) return null;
    const [{ mathActions, functionExpression, plotVectors }, { functionActions, readFunction }] = await Promise.all([loadMathSolve(), loadMathAnalysis()]);
    const arrows = plotVectors(text, locale);
    const calc = mathActions(text, locale).slice(0, 4);
    const analysis = functionActions(text, locale);
    // "f(t) = …" in any variable, a term only in x.
    const written = readFunction(text, locale);
    const graph = written
      ? written.body
      : /x/.test(text) && functionExpression(text, locale)
        ? text.trim().replace(/^(?:y|[a-zA-Z]\s*\(\s*x\s*\))\s*[=:]\s*/, "").replace(/=\s*$/, "")
        : null;
    return { arrows, calc, analysis, graph };
  }, [place, editor, editable, locale]);
  useAbortableTask(analyzeSelection, {
    onSuccess: (found) => {
      if (!found) return;
      setArrows(found.arrows);
      setCalc(found.calc);
      setAnalysis(found.analysis);
      setGraph(found.graph);
    },
    onError: () => {
      setCalc([]);
      setAnalysis([]);
      setGraph(null);
      setArrows(null);
    },
  });
  // Keep the menu on screen – the visible part of it, above the keyboard –
  // also when its content grows (calculations, a narrow phone). From each
  // place it moves with the document while it scrolls, so the browser moves
  // it with the text in the same frame (#1186, modules/ui/scroll-follow.ts); a
  // scroll places it again (measureRef): its side, whether it hides.
  const [below, setBelow] = useState(false);
  // Which of the compact panel's lists is open where no block menu opened.
  const [ownSub, setOwnSub] = useState<string | null>(null);
  // The menu without a formatting toolbar is Notion's compact panel: below
  // the end of the selection, its right edge there.
  const compactMenu = !!editor && !editor.isDestroyed && editable && !!tools && !toolbarOf(editor);
  useLayoutSync(() => {
    const el = menu.current;
    if (!place || !el) {
      setBelow(false);
      measureRef.current = () => {};
      return;
    }
    const measure = () => {
      const centered = place.mode === "selection" || !!place.touch;
      const panel = compactMenu && place.mode === "selection" && !place.touch;
      const live = centered && !!editor && !editor.isDestroyed && !editor.state.selection.empty;
      // Where the selection is now (the document may have scrolled since).
      let anchor = { x: place.x, y: place.y, bottom: place.bottom ?? place.y };
      if (live) {
        const { from, to } = editor.state.selection;
        const start = editor.view.coordsAtPos(from);
        const end = editor.view.coordsAtPos(to);
        anchor = { x: panel ? end.right : (start.left + end.right) / 2, y: Math.min(start.top, end.top), bottom: Math.max(start.bottom, end.bottom) };
      }
      // Where the menu sits without a shift, from its layout size: the
      // opening animation scales it, so its on-screen box would mislead.
      const rect = { width: el.offsetWidth, height: el.offsetHeight };
      const left = panel ? anchor.x - rect.width : centered ? anchor.x - rect.width / 2 : anchor.x + 2;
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
          ...(panel && { prefer: "below" as const, maxBottom: maxY }),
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
  }, [place, editor, compactMenu]);
  if (!editor || !place) return null;
  const { from, to, empty } = editor.state.selection;
  const newTerm = empty ? null : termToAdd(editor.state.doc.textBetween(from, Math.min(to, from + 400), "\n"));
  const newTermLabel = newTerm && knownTerm(newTerm) ? t("Im Vokabular öffnen", "Open in vocabulary") : t("Zum Vokabular hinzufügen", "Add to vocabulary");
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
    const question = deleteCheckedQuestion(t, removal);
    if (!(await confirmDanger(question.text, question.confirm))) return;
    if (editor.isDestroyed || !editor.isEditable) return;
    if (!sameTasks(before, editor.state.doc, tasks)) {
      showToast({ text: t("Die Checkliste wurde inzwischen geändert. Bitte versuch es noch einmal.", "The checklist was changed meanwhile. Please try again."), tone: "error" });
      return;
    }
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
  const compact = editable && full && !!tools && place.mode === "selection" && !place.touch;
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
  // modules/documents/block-turn.ts like the block menu (#238).
  const turnInto = (kind: TextBlockKind) => {
    if (current && sameKind(kind, current.kind)) return;
    const c = chain();
    switch (kind.type) {
      case "paragraph":
        return c.clearNodes().run();
      case "heading":
        return c.clearNodes().setHeading({ level: z.literal([1, 2, 3]).parse(kind.level) }).run();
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
  // `blockMenu`: in the compact panel the button opens the block menu of
  // the selection's block instead (Notion's "Turn into" and "…", the same
  // menu as the block handle); its own list opens only where none does.
  const subMenu = (props: { label: string; trigger: React.ReactNode; className?: string; title?: string; children: React.ReactNode; blockMenu?: { key: string; open: (anchor: DOMRect) => boolean } }) => {
    const own = props.blockMenu;
    const controlled = own && {
      open: ownSub === own.key,
      onOpenChange: (next: boolean) => {
        const button = menu.current?.querySelector<HTMLElement>(`[data-sub="${own.key}"]`);
        if (next && button && own.open(button.getBoundingClientRect())) return close();
        setOwnSub(next ? own.key : null);
      },
    };
    return (
    <Dropdown.Root modal={false} {...controlled}>
      <Dropdown.Trigger asChild>
        <button type="button" data-sub={props.blockMenu?.key} className={props.className} aria-label={props.label} title={props.title ?? props.label} onMouseDown={(e) => e.preventDefault()}>
          {props.trigger}
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent
          className="dropdown text-menu-sub"
          side="bottom"
          align="start"
          sideOffset={6}
          // Clear of the notch and the home indicator (#708).
          collisionPadding={safeCollisionPadding()}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          {props.children}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
    );
  };
  const subItem = (label: string, icon: React.ReactNode, action: () => void, active = false, key?: string) => (
    <Dropdown.Item
      key={key ?? label}
      className={`dropdown-item text-menu-sub-item${active ? " active" : ""}`}
      onSelect={() => {
        action();
        close();
      }}
    >
      {icon}
      <span>{label}</span>
      {active && <Check size={14} className="text-menu-sub-check" aria-hidden />}
    </Dropdown.Item>
  );
  const clearFormatting = () => {
    let c = chain();
    for (const name of CLEARED_MARKS) if (editor.schema.marks[name]) c = c.unsetMark(name);
    c.run();
  };
  // A result's row: inserting it after the selection; the button at its
  // end copies it (a sibling, so Tab reaches it and Enter on either does
  // only its own thing).
  const calcRow = (action: MathAction) => (
    <div key={action.kind + action.text} className="text-menu-calc-row flex items-center gap-fixed-2 min-w-[0]">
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
          const text = mathActionResult(action);
          (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard")))
            .then(() => showToast({ text: t("Kopiert", "Copied") }))
            .catch(() => showToast({ text: t("Kopieren nicht möglich.", "Copying failed."), tone: "error" }));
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
    cutOrCopy(command, (c) => document.execCommand(c), desktopApp()?.edit)
      .then((done) => {
        if (!done)
          showToast({
            text: command === "cut" ? t("Ausschneiden nicht möglich.", "Cutting failed.") : t("Kopieren nicht möglich.", "Copying failed."),
            tone: "error",
          });
      })
      .catch(documentFailed);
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
  // The buttons of the format rows. The compact menu (no toolbar) lays them
  // out like Notion's panel: the type, then five and five icons; the full
  // menu keeps its single row.
  const recentColors = readRecentColors();
  // The panel stays open after a pick (Notion's): text and background can
  // be set one after the other; Escape or a click elsewhere closes it.
  const pickColor = (kind: "text" | "background", color: string | null) => (event: Event) => {
    event.preventDefault();
    if (kind === "text") {
      if (color) chain().setTextColor(color).run();
      else chain().unsetTextColor().run();
    } else if (color) chain().setHighlight({ color }).run();
    else chain().unsetHighlight().run();
    if (color) rememberColor({ kind, color });
  };
  // The panel's "A" shows the colours of the selection.
  const shownText = z.string().safeParse(editor.getAttributes("textStyle").color).data;
  const shownBackground = z.string().safeParse(editor.getAttributes("highlight").color).data;
  const textSwatch = (id: keyof typeof colorNames | null, color: string | null, key: string) => (
    <Dropdown.Item
      key={key}
      className="color-swatch"
      aria-label={id ? t(`Textfarbe ${colorNames[id]}`, `Text colour ${colorNames[id]}`) : t("Textfarbe Standard", "Text colour Default")}
      title={id ? colorNames[id] : t("Standard", "Default")}
      style={color ? { color } : undefined}
      onSelect={pickColor("text", color)}
    >
      A
    </Dropdown.Item>
  );
  const backgroundSwatch = (id: keyof typeof colorNames | null, color: string | null, key: string) => (
    <Dropdown.Item
      key={key}
      className={`color-swatch background${color ? "" : " default"}`}
      aria-label={id ? t(`Hintergrund ${colorNames[id]}`, `Background ${colorNames[id]}`) : t("Hintergrund Standard", "Background Default")}
      title={id ? colorNames[id] : t("Standard", "Default")}
      style={color ? { background: color } : undefined}
      onSelect={pickColor("background", color)}
    />
  );
  const colorButton =
    rich &&
    subMenu({
      label: t("Text- und Hintergrundfarbe", "Text and background colour"),
      title: t("Farbe", "Colour"),
      className: compact ? "text-menu-color-button" : undefined,
      trigger: compact ? (
        <span className="text-menu-color-glyph" style={{ color: shownText, background: shownBackground }} aria-hidden>
          A
        </span>
      ) : (
        <Palette size={16} />
      ),
      children: (
        <div className="color-menu">
          {recentColors.length > 0 && (
            <>
              <div className="color-menu-label mx-fixed-4 mt-fixed-6 mb-fixed-4 text-fixed-xs-plus text-muted-foreground first:mt-fixed-2">{t("Zuletzt verwendet", "Recently used")}</div>
              <div className="color-swatches display-grid grid-cols-[repeat(5,_1fr)] gap-fixed-4">
                {recentColors.map((entry) =>
                  entry.kind === "text"
                    ? textSwatch(textColors.find(([, hex]) => hex.toLowerCase() === entry.color.toLowerCase())?.[0] ?? null, entry.color, `recent-text-${entry.color}`)
                    : backgroundSwatch(highlightColors.find(([, hex]) => hex.toLowerCase() === entry.color.toLowerCase())?.[0] ?? null, entry.color, `recent-bg-${entry.color}`),
                )}
              </div>
            </>
          )}
          <div className="color-menu-label mx-fixed-4 mt-fixed-6 mb-fixed-4 text-fixed-xs-plus text-muted-foreground first:mt-fixed-2">{t("Textfarbe", "Text colour")}</div>
          <div className="color-swatches display-grid grid-cols-[repeat(5,_1fr)] gap-fixed-4">
            {textSwatch(null, null, "text-default")}
            {textColors.map(([id, color]) => textSwatch(id, color, color))}
          </div>
          <div className="color-menu-label mx-fixed-4 mt-fixed-6 mb-fixed-4 text-fixed-xs-plus text-muted-foreground first:mt-fixed-2">{t("Hintergrund", "Background")}</div>
          <div className="color-swatches display-grid grid-cols-[repeat(5,_1fr)] gap-fixed-4">
            {backgroundSwatch(null, null, "bg-default")}
            {highlightColors.map(([id, color]) => backgroundSwatch(id, color, color))}
          </div>
        </div>
      ),
    });
  const turnButton =
    rich &&
    current &&
    subMenu({
      label: t(`Umwandeln in: ${currentLabel}`, `Turn into: ${currentLabel}`),
      title: t("Umwandeln in", "Turn into"),
      className: "text-menu-turn-button",
      blockMenu: compact ? { key: "turn", open: (anchor) => requestBlockMenu(editor.view.dom, { view: "turn", anchor }) } : undefined,
      trigger: compact ? (
        <>
          <TextT size={16} className="text-menu-type-icon" aria-hidden />
          <span>{currentLabel}</span>
          <CaretRight size={14} className="text-menu-turn-caret" aria-hidden />
        </>
      ) : (
        <>
          <span>{currentLabel}</span>
          <CaretDown size={11} weight="bold" aria-hidden />
        </>
      ),
      children: (
        <>
          {turnLabels.map(([kind, label, icon]) => subItem(label, icon, () => turnInto(kind), sameKind(kind, current.kind)))}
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
    });
  const boldButton = mark("bold", t("Fett", "Bold"), <TextB size={16} />, () => editor.chain().focus().toggleBold().run());
  const italicButton = mark("italic", t("Kursiv", "Italic"), <TextItalic size={16} />, () => editor.chain().focus().toggleItalic().run());
  const underlineButton = mark("underline", t("Unterstrichen", "Underline"), <TextUnderline size={16} />, () => editor.chain().focus().toggleUnderline().run());
  const strikeButton = mark("strike", t("Durchgestrichen", "Strikethrough"), <TextStrikethrough size={16} />, () => editor.chain().focus().toggleStrike().run());
  const codeButton = mark("code", "Code", <Code size={16} />, () => editor.chain().focus().toggleCode().run());
  const highlightButton = mark("highlight", t("Markieren", "Highlight"), <HighlighterCircle size={16} />, () => editor.chain().focus().toggleHighlight().run());
  const linkButton = (
    <button type="button" aria-label="Link" title="Link" onClick={run(onLink)}>
      <LinkSimple size={16} />
    </button>
  );
  const mathButton = tools && (
    <button
      type="button"
      aria-label={t("Inline-Formel", "Inline formula")}
      title={t("Inline-Formel", "Inline formula")}
      onClick={run(() => tools.inlineMath())}
    >
      <FunctionIcon size={16} />
    </button>
  );
  const clearButton = (
    <button
      type="button"
      aria-label={t("Formatierung entfernen", "Clear formatting")}
      title={t("Formatierung entfernen", "Clear formatting")}
      onClick={run(clearFormatting)}
    >
      <TextTSlash size={16} />
    </button>
  );
  const reactButton =
    block !== null && userId
      ? subMenu({
          label: t("Auf den Absatz reagieren", "React to the paragraph"),
          trigger: <Smiley size={16} />,
          children: reactions.map((emoji) =>
            subItem(t(`Mit ${emoji} reagieren`, `React with ${emoji}`), null, () => setReactions(editor.view, block, emoji, userId), mine.has(emoji)),
          ),
        })
      : null;
  const suggestButton = tools && (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={tools.suggesting}
      aria-label={tools.suggesting ? t("Vorschlagen beenden", "Stop suggesting") : t("Vorschlagen", "Suggest")}
      title={tools.suggesting ? t("Vorschlagen beenden", "Stop suggesting") : t("Vorschlagen", "Suggest")}
      className={tools.suggesting ? "active" : ""}
      onClick={run(() => tools.setSuggesting(!tools.suggesting))}
    >
      <PencilLine size={16} />
    </button>
  );
  const commentButton = comments && (
    <button
      type="button"
      role="menuitem"
      title={t("Kommentieren", "Comment")}
      onClick={run(() => editor.view.dom.dispatchEvent(new CustomEvent("comment-create")))}
    >
      <ChatCircle size={15} /> <span>{t("Kommentieren", "Comment")}</span>
    </button>
  );
  const copySelection = () => {
    // Feedback like "Copy result" above (#707); no clipboard at
    // all (an insecure context) counts as a failure.
    const text = editor.state.doc.textBetween(from, to, "\n");
    const write = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"));
    write
      .then(() => showToast({ text: t("Kopiert", "Copied") }))
      .catch(() => showToast({ text: t("Kopieren nicht möglich.", "Copying failed."), tone: "error" }));
  };
  // The rarer formatting as the "Format" level of the block menu, when "…"
  // opens it (the compact panel).
  const formatItems = (): BlockMenuItem[] => {
    const item = (label: string, icon: React.ReactNode, action: () => void, checked?: boolean): BlockMenuItem => ({ label, icon, run: action, ...(checked !== undefined && { checked }) });
    const cloze: BlockMenuItem[] = !editor.schema.marks.cloze
      ? []
      : editor.isActive("cloze")
        ? [item(t("Lücke entfernen", "Remove cloze"), <Cards />, () => chain().unsetCloze().run(), true)]
        : [
            item(t("Als Lücke (neue Nummer)", "As cloze (new number)"), <Cards />, () => chain().setCloze().run()),
            item(t("Als Lücke (gleiche Nummer wie vorige)", "As cloze (same number as before)"), <Cards />, () => chain().setCloze({ same: true }).run()),
          ];
    return [
      item(t("Markieren", "Highlight"), <HighlighterCircle />, () => chain().toggleHighlight().run(), editor.isActive("highlight")),
      item(t("Hochgestellt", "Superscript"), <TextSuperscript />, () => chain().toggleSuperscript().run(), editor.isActive("superscript")),
      item(t("Tiefgestellt", "Subscript"), <TextSubscript />, () => chain().toggleSubscript().run(), editor.isActive("subscript")),
      item(t("Verdecken (Spoiler)", "Hide (spoiler)"), <EyeSlash />, () => chain().toggleMark("spoiler").run(), editor.isActive("spoiler")),
      ...cloze,
      "separator",
      item(t("Linksbündig", "Align left"), <TextAlignLeft />, () => chain().unsetTextAlign().run()),
      item(t("Zentrieren", "Centre||action"), <TextAlignCenter />, () => chain().setTextAlign("center").run(), editor.isActive({ textAlign: "center" })),
      item(t("Rechtsbündig", "Align right"), <TextAlignRight />, () => chain().setTextAlign("right").run(), editor.isActive({ textAlign: "right" })),
      "separator",
      ...(tools ? [item(t("Autoren anzeigen", "Show authors"), <UsersThree />, () => tools.setAuthors(!tools.authors), tools.authors), item(t("Inhaltsverzeichnis", "Table of contents"), <TreeView />, () => tools.outline())] : []),
      ...(editable && editor.can().openFootnote() ? [item(t("Fußnote einfügen", "Insert footnote"), <Note />, () => editor.commands.openFootnote())] : []),
      ...(!empty ? [item(t("Kopieren", "Copy"), <Copy />, copySelection)] : []),
    ];
  };
  const moreButton =
    full &&
    tools &&
    subMenu({
      label: t("Weitere Formatierungen", "More formatting"),
      trigger: <DotsThree size={16} weight="bold" />,
      blockMenu: compact ? { key: "more", open: (anchor) => requestBlockMenu(editor.view.dom, { view: "main", anchor, format: formatItems() }) } : undefined,
      children: (
        <>
          {compact && (
            <>
              {subItem(t("Markieren", "Highlight"), <HighlighterCircle size={16} />, () => chain().toggleHighlight().run(), editor.isActive("highlight"))}
              <Dropdown.Separator className="dropdown-separator" />
            </>
          )}
          {subItem(t("Hochgestellt", "Superscript"), <TextSuperscript size={16} />, () => chain().toggleSuperscript().run(), editor.isActive("superscript"))}
          {subItem(t("Tiefgestellt", "Subscript"), <TextSubscript size={16} />, () => chain().toggleSubscript().run(), editor.isActive("subscript"))}
          {subItem(t("Verdecken (Spoiler)", "Hide (spoiler)"), <EyeSlash size={16} />, () => chain().toggleMark("spoiler").run(), editor.isActive("spoiler"))}
          {editor.schema.marks.cloze &&
            (editor.isActive("cloze")
              ? subItem(t("Lücke entfernen", "Remove cloze"), <Cards size={16} />, () => chain().unsetCloze().run(), true)
              : (
                <>
                  {subItem(t("Als Lücke (neue Nummer)", "As cloze (new number)"), <Cards size={16} />, () => chain().setCloze().run())}
                  {subItem(t("Als Lücke (gleiche Nummer wie vorige)", "As cloze (same number as before)"), <Cards size={16} />, () => chain().setCloze({ same: true }).run())}
                </>
              ))}
          <Dropdown.Separator className="dropdown-separator" />
          {subItem(t("Linksbündig", "Align left"), <TextAlignLeft size={16} />, () => chain().unsetTextAlign().run())}
          {subItem(t("Zentrieren", "Centre||action"), <TextAlignCenter size={16} />, () => chain().setTextAlign("center").run(), editor.isActive({ textAlign: "center" }))}
          {subItem(t("Rechtsbündig", "Align right"), <TextAlignRight size={16} />, () => chain().setTextAlign("right").run(), editor.isActive({ textAlign: "right" }))}
          <Dropdown.Separator className="dropdown-separator" />
          {subItem(t("Block nach oben", "Move block up"), <ArrowUp size={16} />, () => tools.moveBlock(-1))}
          {subItem(t("Block nach unten", "Move block down"), <ArrowDown size={16} />, () => tools.moveBlock(1))}
          <Dropdown.Separator className="dropdown-separator" />
          {!compact &&
            subItem(
              tools.suggesting ? t("Vorschlagen beenden", "Stop suggesting") : t("Vorschlagen", "Suggest"),
              <PencilLine size={16} />,
              () => tools.setSuggesting(!tools.suggesting),
              tools.suggesting,
            )}
          {subItem(t("Autoren anzeigen", "Show authors"), <UsersThree size={16} />, () => tools.setAuthors(!tools.authors), tools.authors)}
          {subItem(t("Inhaltsverzeichnis", "Table of contents"), <TreeView size={16} />, () => tools.outline())}
          {compact && (
            <>
              <Dropdown.Separator className="dropdown-separator" />
              {editable && editor.can().openFootnote() && subItem(t("Fußnote einfügen", "Insert footnote"), <Note size={16} />, () => editor.commands.openFootnote())}
              {!empty && subItem(t("Kopieren", "Copy"), <Copy size={16} />, copySelection)}
            </>
          )}
        </>
      ),
    });
  return (
    <div
      ref={menu}
      // Below the selection it unfolds from its top edge (app/globals.css).
      className={`text-menu ${place.mode}${compact ? " compact-selection" : ""}${below ? " below" : ""}${place.touch ? " touch" : ""}`}
      role="menu"
      aria-label={t("Textmenü", "Text menu")}
      onMouseDown={(e) => {
        if (!elementOf(e.target)?.closest("input")) e.preventDefault();
      }}
    >
      {editable && place.mode === "context" && spelling && (
        <div className="text-menu-calc display-grid gap-fixed-1 p-[theme(--spacing-fixed-4)_0] basis-full text-menu-spelling" role="group" aria-label={t("Rechtschreibung", "Spelling")}>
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
            <span className="text-menu-note p-[theme(--spacing-fixed-5)_theme(--spacing-fixed-9)] [font-size:var(--text-fixed-md)]">{t("Keine Vorschläge", "No suggestions")}</span>
          )}
          <button type="button" role="menuitem" onClick={run(() => desktopApp()?.spelling?.addWord(spelling.word).catch(documentFailed))}>
            <BookOpen size={15} />
            <span>{t("Zum Wörterbuch hinzufügen", "Add to dictionary")}</span>
          </button>
        </div>
      )}
      {!compact && editable && block !== null && userId && (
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
      {editable && compact && (
        <>
          <div className="text-menu-format full compact-turn" role="group" aria-label={t("Formatieren", "Format")}>
            {turnButton}
          </div>
          <div className="text-menu-format compact-row" role="group" aria-label={t("Textformat", "Text format")}>
            {colorButton}
            {boldButton}
            {italicButton}
            {underlineButton}
            {clearButton}
          </div>
          <div className="text-menu-format compact-row" role="group" aria-label={t("Weitere Textformate", "More text formats")}>
            {linkButton}
            {strikeButton}
            {codeButton}
            {mathButton}
            {moreButton}
          </div>
        </>
      )}
      {editable && !compact && (
        <div className={`text-menu-format${full ? " full" : ""}`} role="group" aria-label={t("Formatieren", "Format")}>
          {turnButton}
          {boldButton}
          {italicButton}
          {marks.has("underline") && underlineButton}
          {marks.has("strike") && strikeButton}
          {codeButton}
          {marks.has("highlight") && highlightButton}
          {colorButton}
          {linkButton}
          {full && tools && mathButton}
          {full && clearButton}
          {moreButton}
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
              ["task", t("Aufgabe", "Task"), <CheckSquare key="k" size={16} />, () => editor.isActive("taskList"), (c) => c.toggleTaskList()],
              ["quote", t("Zitat", "Quote"), <Quotes key="q" size={16} />, () => editor.isActive("blockquote"), (c) => c.toggleBlockquote()],
              ["code", t("Codeblock", "Code block"), <CodeBlock key="c" size={16} />, () => editor.isActive("codeBlock"), (c) => c.setCodeBlock()],
            ] satisfies [string, string, React.ReactNode, () => boolean, (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>][]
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
          {clipButton(t("Einfügen", "Paste"), "Mod+V", <ClipboardText size={16} />, !editable || !pasteFrom, () => {
            paste().catch(documentFailed);
          }, editable && !pasteFrom ? pasteByKeys : undefined)}
        </div>
      )}
      {editable && latex && (
        <div className="text-menu-calc display-grid gap-fixed-1 p-[theme(--spacing-fixed-4)_0] basis-full" role="group" aria-label={t("Formeln", "Formulas")}>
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
        <div className="text-menu-calc display-grid gap-fixed-1 p-[theme(--spacing-fixed-4)_0] basis-full text-menu-tasks" role="group" aria-label={t("Aufgaben", "Tasks")}>
          <button type="button" role="menuitem" disabled={!canBulkTasks(editor.state.doc, bulk, "open")} onClick={run(() => setAllTasks("open"))}>
            <Square size={15} />
            <span>{t("Alle als offen markieren", "Mark all as open")}</span>
          </button>
          <button type="button" role="menuitem" disabled={!canBulkTasks(editor.state.doc, bulk, "done")} onClick={run(() => setAllTasks("done"))}>
            <CheckSquareOffset size={15} />
            <span>{t("Alle abhaken", "Check all")}</span>
          </button>
          <button type="button" role="menuitem" className="danger" disabled={!canDeleteChecked(editor.state.doc, bulk)} onClick={run(() => deleteChecked().catch(documentFailed))}>
            <ListChecks size={15} />
            <span>{t("Erledigte löschen", "Delete checked items")}</span>
          </button>
        </div>
      )}
      {(calc.length > 0 || analysis.length > 0 || graph || arrows) && (
        <div className="text-menu-calc display-grid gap-fixed-1 p-[theme(--spacing-fixed-4)_0] basis-full" role="group" aria-label={t("Rechnen", "Calculate")}>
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
                  .insertContentAt(after, { type: "functionPlot", attrs: { plot: newPlot([graph]) } })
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
                editor
                  .chain()
                  .insertContentAt(after, { type: "functionPlot", attrs: { plot: newPlot(arrows) } })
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
      <div className="text-menu-actions flex" role="group">
        {compact && commentButton}
        {compact && reactButton}
        {compact && suggestButton}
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
            <Sparkle size={15} weight="fill" /> <span className={compact ? "sr-only" : undefined}>{t("KI", "AI")}</span>
          </button>
        )}
        {task && (
          <button
            type="button"
            role="menuitem"
            title={task.node.attrs.due ? t("Fälligkeit ändern", "Change due date") : t("Fälligkeit", "Due date")}
            onClick={(e) => {
              // The picker opens where the menu was (read before it closes).
              pickTaskDue(editor.view, e.currentTarget);
              close();
            }}
          >
            <CalendarBlank size={15} /> <span className={compact ? "sr-only" : undefined}>{task.node.attrs.due ? t("Fälligkeit ändern", "Change due date") : t("Fälligkeit", "Due date")}</span>
          </button>
        )}
        {!compact && commentButton}
        {editable && !compact && editor.can().openFootnote() && (
          <button
            type="button"
            role="menuitem"
            title={t("Fußnote einfügen", "Insert footnote") + keyHints.suffix("Mod+Alt+F")}
            onClick={run(() => editor.commands.openFootnote())}
          >
            <Note size={15} /> <span className={compact ? "sr-only" : undefined}>{t("Fußnote", "Footnote")}</span>
          </button>
        )}
        {/* The selected words as a vocabulary's term (#1799). */}
        {editable && !empty && newTerm && (
          <button
            type="button"
            role="menuitem"
            title={compact ? newTermLabel : undefined}
            onClick={run(() => window.dispatchEvent(new CustomEvent(ADD_TERM_EVENT, { detail: { text: newTerm } })))}
          >
            <BookBookmark size={15} /> <span className={compact ? "sr-only" : undefined}>{newTermLabel}</span>
          </button>
        )}
        {!empty && !clipboardRow && !compact && (
          <button
            type="button"
            role="menuitem"
            title={t("Kopieren", "Copy")}
            onClick={run(copySelection)}
          >
            <Copy size={15} /> <span className={compact ? "sr-only" : undefined}>{t("Kopieren", "Copy")}</span>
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
            <Cards size={15} /> <span className={compact ? "sr-only" : undefined}>{t("Lernkarten", "Flashcards")}</span>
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
            <ListChecks size={15} /> <span className={compact ? "sr-only" : undefined}>{t("Ergebnisse", "Results")}</span>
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
