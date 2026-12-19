"use client";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { MathAction } from "@/modules/math/math-solve";
import { mathActionResult } from "@/modules/math/math-action";
import { tr } from "@/modules/i18n/locale-tag";
import { Extension, type Editor, type Node } from "@tiptap/core";
import { Plugin, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { MathBlock, MathInline } from "@/modules/document-model/document-schema";
import { loadMath, mathLoaded, renderMathInto } from "@/modules/ui/math-render-lazy";
import { MAX_MATH_LENGTH } from "@/modules/shared/latex-pattern";
import { Modal } from "@/modules/ui/ui/ui";
import { beginUndoStep, nodeTargetPosition, openedNode } from "@/modules/editor-kit/node-target";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { mathKeyAction, mathLeaveSide } from "@/modules/math/math-keys";
import { COMMENT_SHEET_MAX_WIDTH, placeCommentPopover, placeFixed, unionBox, visibleViewport } from "@/modules/document-model/comment-popover-layout";
import { stopFollowing } from "@/modules/ui/scroll-follow";
export type MathTarget = {
  type: "mathBlock" | "mathInline";
  expression: string;
  getPos?: () => number | undefined;
  // Opened from the keyboard (#541): where the caret goes in the LaTeX.
  caret?: "start" | "end";
};
// Backspace / Delete and the arrow keys right beside a formula open it
// (modules/math/math-keys.ts) – before the editor's own keys (the priority).
function mathKeys(onEdit: (target: MathTarget) => void) {
  return Extension.create({
    name: "mathKeys",
    priority: 1000,
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            handleKeyDown(view, event) {
              if (!view.editable || view.composing || event.isComposing || event.keyCode === 229) return false;
              const action = mathKeyAction(view.state, event, (direction) => view.endOfTextblock(direction));
              if (!action) return false;
              event.preventDefault();
              const { pos } = action;
              onEdit({ type: action.type, expression: action.expression, getPos: () => pos, caret: action.caret });
              return true;
            },
          },
        }),
      ];
    },
  });
}
export function mathNodeViews(onEdit: (target: MathTarget) => void) {
  const views: (Node | Extension)[] = [MathBlock, MathInline].map((extension: Node) =>
    extension.extend({
      addNodeView() {
        return ({ node, editor, getPos }) => {
          let current = node;
          const inline = node.type.name === "mathInline";
          const dom = document.createElement(inline ? "span" : "div");
          const render = () => {
            dom.className = inline ? "math-inline" : "math-block";
            dom.dataset.math = current.attrs.expression;
            dom.contentEditable = "false";
            dom.setAttribute("role", editor.isEditable ? "button" : "math");
            dom.setAttribute(
              "aria-label",
              `${editor.isEditable ? tr("Formel bearbeiten: ", "Edit formula: ") : tr("Formel: ", "Formula: ")}${current.attrs.expression}`,
            );
            dom.tabIndex = editor.isEditable ? 0 : -1;
            renderMathInto(dom, current.attrs.expression, inline);
          };
          const edit = (event: Event) => {
            if (!editor.isEditable) return;
            event.preventDefault();
            event.stopPropagation();
            onEdit({
              type: inline ? "mathInline" : "mathBlock",
              expression: current.attrs.expression,
              getPos,
            });
          };
          dom.addEventListener("click", edit);
          const activates = (event: Event) => "key" in event && (event.key === "Enter" || event.key === " ");
          dom.addEventListener("keydown", (event) => {
            if (activates(event)) edit(event);
          });
          render();
          return {
            dom,
            update(next) {
              if (next.type !== current.type) return false;
              current = next;
              render();
              return true;
            },
            stopEvent: (event) =>
              event.type === "click" ||
              (event.type === "keydown" && activates(event)),
            ignoreMutation: () => true,
          };
        };
      },
    }),
  );
  views.push(mathKeys(onEdit));
  return views;
}
// Building blocks for the formula; "|" marks where the cursor goes.
// i18n-table: 1 – [German, English, LaTeX, shown]
const SNIPPETS: [de: string, en: string, latex: string, shown: string][] = [
  ["Bruch", "Fraction", "\\frac{|}{}", "a⁄b"],
  ["Wurzel", "Square root", "\\sqrt{|}", "√"],
  ["n-te Wurzel", "n-th root", "\\sqrt[|]{}", "ⁿ√"],
  ["Hochgestellt", "Superscript", "^{|}", "xⁿ"],
  ["Tiefgestellt", "Subscript", "_{|}", "xₙ"],
  ["Mal", "Times", "\\cdot |", "·"],
  ["Vektor", "Vector", "\\begin{pmatrix}|\\\\ \\\\ \\end{pmatrix}", "(⋮)"],
  ["Vektorpfeil", "Vector arrow", "\\vec{|}", "a⃗"],
  ["Kreuzprodukt", "Cross product", "\\times |", "×"],
  ["Plus-minus", "Plus-minus", "\\pm |", "±"],
  ["Pi", "Pi", "\\pi |", "π"],
  ["Ungleich", "Not equal", "\\neq |", "≠"],
  ["Kleiner gleich", "Less or equal", "\\leq |", "≤"],
  ["Größer gleich", "Greater or equal", "\\geq |", "≥"],
  ["Klammern", "Parentheses", "\\left(|\\right)", "( )"],
  ["Summe", "Sum", "\\sum_{i=1}^{|}", "Σ"],
];
// Up to this width the editor is the dialog (a sheet on phones), wider an
// anchored popover at the formula.
const loadMathSolve = () => import("@/modules/math/math-solve");
const NARROW = `(max-width: ${COMMENT_SHEET_MAX_WIDTH}px)`;
// Where the editor's caret goes when the formula closes: before or after
// it, or nowhere in particular (a click elsewhere puts it there itself).
type Side = "before" | "after" | null;

// The caret beside the node at `pos` (or where it was, once removed).
function caretBeside(tr: Transaction, pos: number, size: number, inline: boolean, side: "before" | "after") {
  const at = Math.max(0, Math.min(side === "after" ? pos + size : pos, tr.doc.content.size));
  const $at = tr.doc.resolve(at);
  return tr.setSelection(inline && $at.parent.inlineContent ? TextSelection.create(tr.doc, at) : Selection.near($at, side === "after" ? 1 : -1));
}

// The popover at the formula (#541): below it, above where there is no
// room below, inside the visible area; placed with --popover-left /
// --popover-top (CSSOM, no style attributes), again on scrolling,
// resizing and every change of the text (modules/document-model/comment-popover-layout.ts).
// A click elsewhere ends the editing like leaving it with the keys.
function MathPopover({
  editor,
  anchor,
  fallback,
  label,
  onOutside,
  children,
}: {
  editor: Editor;
  // The formula's element on screen (null when it is not drawn).
  anchor: () => HTMLElement | null;
  // Where a new formula goes (the caret), while it has no element yet.
  fallback?: DOMRect | null;
  label: string;
  onOutside: () => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const place = useCallback((el: HTMLElement | null) => {
    if (!el || editor.isDestroyed) return;
    const node = anchor();
    // Not drawn (scrolled away in a long list, say): at the text's top.
    const box = unionBox([node ? node.getBoundingClientRect() : (fallback ?? editor.view.dom.getBoundingClientRect())]);
    if (!box) return;
    const p = placeCommentPopover({ passage: box, size: { width: el.offsetWidth, height: el.offsetHeight }, viewport: visibleViewport(), beside: false, gap: 6 });
    el.dataset.side = p.side;
    el.style.setProperty("--popover-max-height", `${Math.round(p.maxHeight)}px`);
    // From there it moves with the formula while the page scrolls (#1189).
    placeFixed(el, p.left, p.top, node ?? editor.view.dom);
  }, [anchor, editor, fallback]);
  useLayoutSync(() => {
    const el = root.current;
    place(el);
    return () => stopFollowing(el);
  }, [place]);
  useSubscription(() => {
    let frame = 0;
    const again = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => place(root.current));
    };
    const observer = globalThis.ResizeObserver && new ResizeObserver(again);
    if (root.current) observer?.observe(root.current);
    editor.on("transaction", again);
    window.addEventListener("scroll", again, true);
    window.addEventListener("resize", again);
    window.visualViewport?.addEventListener("resize", again);
    window.visualViewport?.addEventListener("scroll", again);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      editor.off("transaction", again);
      window.removeEventListener("scroll", again, true);
      window.removeEventListener("resize", again);
      window.visualViewport?.removeEventListener("resize", again);
      window.visualViewport?.removeEventListener("scroll", again);
    };
  }, [editor, place]);
  useDocumentListener("pointerdown", (event) => {
    const target = event.target;
    if (!(target instanceof Element) || !root.current || root.current.contains(target)) return;
    // The formula itself (its click opens it again), other dialogs.
    if (anchor()?.contains(target) || target.closest(".modal, [role=dialog], [role=menu], [role=listbox]")) return;
    onOutside();
  }, true);
  return (
    <section ref={root} className={POPOVER} role="dialog" aria-modal={false} aria-label={label}>
      {children}
    </section>
  );
}

// Mounted per opening: a remote update never replaces the user's local draft.
// An existing formula opens in a popover at it (#541; the dialog on
// phones), a new one in the dialog.
// Tailwind (unit U4+): the popover and the editor's parts. math-popover and
// math-preview stay as hooks (tests/browser/math-keys.spec.ts).
const POPOVER =
  "math-popover position-fixed top-[var(--popover-top,0rem)] left-[var(--popover-left,0rem)] z-60 max-h-[var(--popover-max-height,70vh)] w-[min(27.5rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain rounded-md border border-border bg-background px-3 pt-2.5 pb-3 text-left text-md text-foreground shadow-raised not-data-side:invisible";
const PREVIEW = "math-preview max-w-full overflow-x-auto rounded-[0.375rem] border border-border [&_.katex-display]:m-0";
const SNIPPET =
  "h-7.5 min-w-8.5 rounded-control border border-border [background:var(--bg)] px-2 py-0 text-base text-foreground hover:bg-hover touch-hover:bg-hover";
const RESULT =
  "justify-start gap-2.5 rounded-control border border-border px-2.5 py-1.75 text-md text-secondary-text hover:bg-hover hover:text-foreground touch-hover:bg-hover touch-hover:text-foreground";
export function MathEditorDialog({
  editor,
  target,
  onClose,
}: {
  editor: Editor | null;
  target: MathTarget;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const hints = useKeyboardHints();
  const [expression, setExpression] = useState(target.expression);
  // KaTeX for the check and the preview (modules/ui/math-render-lazy.ts).
  const [math, setMath] = useState(mathLoaded);
  // A failed load is logged by loadMath(): no check and no preview then.
  useAbortableTask(loadMath, { onSuccess: setMath, onError: () => setMath(null) });
  // The formula as it was when the dialog opened (modules/editor-kit/node-target.ts).
  const [opened] = useState(() => (editor ? openedNode(editor.state, target) : null));
  const input = useRef<HTMLTextAreaElement>(null);
  const [narrow] = useState(() => globalThis.window?.matchMedia(NARROW).matches ?? false);
  const [initialCaret] = useState(target.caret);
  // Notion's: a small popover at the formula, also for a new one (at the
  // caret); the dialog only on narrow screens.
  const anchored = !!editor && !narrow;
  const [caretBox] = useState(() => {
    if (!editor || editor.isDestroyed || target.getPos) return null;
    try {
      const at = editor.view.coordsAtPos(editor.state.selection.from);
      return new DOMRect(at.left, at.top, 1, at.bottom - at.top);
    } catch {
      return null;
    }
  });
  // The building blocks, folded away in the popover until asked for.
  const [palette, setPalette] = useState(false);
  // The caret in the LaTeX: at its start or end when opened from the
  // keyboard, else at the end. Right away (the popover is placed before:
  // its layout effect runs first), so the next key typed lands in the
  // field; again after the dialog's own focus.
  useLayoutSync(() => {
    const area = input.current;
    if (!area) return;
    const focus = () => {
      area.focus({ preventScroll: true });
      const at = initialCaret === "start" ? 0 : area.value.length;
      area.setSelectionRange(at, at);
    };
    focus();
    const frame = requestAnimationFrame(() => {
      if (input.current === area && document.activeElement !== area) focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [initialCaret]);
  // Results of the formula (fractions, binomial formulas, equations).
  const [calc, setCalc] = useState<MathAction[]>([]);
  const calculate = useCallback(async (signal: AbortSignal) => {
    const { latexToExpression, mathActions } = await loadMathSolve();
    if (signal.aborted) return [];
    const written = latexToExpression(expression.replace(/=\s*$/, ""));
    return written ? mathActions(written, locale).slice(0, 4) : [];
  }, [expression, locale]);
  useAbortableTask(calculate, {
    delay: 250,
    onSuccess: setCalc,
    onError(error) {
      console.error("Formula calculation failed", error);
      setCalc([]);
    },
  });
  function insertSnippet(snippet: string) {
    const area = input.current;
    const start = area?.selectionStart ?? expression.length,
      end = area?.selectionEnd ?? expression.length;
    const [before, after] = snippet.split("|");
    const next = expression.slice(0, start) + before + after + expression.slice(end);
    setExpression(next);
    requestAnimationFrame(() => {
      area?.focus();
      area?.setSelectionRange(start + before.length, start + before.length);
    });
  }
  const [conflict, setConflict] = useState("");
  const inline = target.type === "mathInline";
  // The shortcut shown on the primary button.
  const submitKeys = inline ? "Enter" : "Mod+Enter";
  const empty = !expression.trim();
  const error = math ? math.mathError(expression, inline, locale) : null;
  // An empty formula that exists is saved by removing it (#541).
  const blocked = !!error && !(empty && target.getPos);
  // Where the formula is now (undefined: changed or deleted meanwhile).
  function currentPosition() {
    if (!editor || !target.getPos) return undefined;
    const pos = nodeTargetPosition(editor.state, target, opened);
    if (pos === undefined) return undefined;
    const current = editor.state.doc.nodeAt(pos);
    return current?.type.name === target.type && current.attrs.expression === target.expression
      ? { pos, node: current }
      : undefined;
  }
  // Saves `next` (empty: removes the formula) as one undo step and closes;
  // `side` puts the editor's caret before or after the formula, focused.
  function apply(next: string, side: Side, remove = false) {
    if (!editor?.isEditable) {
      setConflict(t("Das Dokument kann nicht bearbeitet werden.", "The document cannot be edited."));
      return;
    }
    if (target.getPos) {
      const found = currentPosition();
      if (!found) {
        setConflict(
          t("Diese Formel wurde inzwischen geändert oder gelöscht. Dein Entwurf bleibt hier erhalten. Öffne die aktuelle Formel erneut, um sie zu bearbeiten.", "This formula was changed or deleted in the meantime. Your draft is kept here. Open the current formula again to edit it."),
        );
        return;
      }
      const { pos, node } = found;
      const gone = remove || !next.trim();
      let transaction = editor.state.tr;
      if (gone) transaction = transaction.delete(pos, pos + node.nodeSize);
      else if (next !== node.attrs.expression) transaction = transaction.setNodeMarkup(pos, undefined, { ...node.attrs, expression: next });
      // Removed: the caret where the formula was, on the side it came from.
      if (side) caretBeside(transaction, pos, gone ? 0 : node.nodeSize, inline, gone ? (target.caret === "start" ? "before" : "after") : side);
      if (transaction.docChanged) beginUndoStep(editor.state);
      if (transaction.docChanged || transaction.selectionSet) editor.view.dispatch(transaction);
      if (side) editor.view.focus();
    } else if (next.trim()) {
      beginUndoStep(editor.state);
      editor.chain().focus().insertContent({ type: target.type, attrs: { expression: next } }).run();
    } else editor.commands.focus();
    onClose();
  }
  // Esc and "Cancel": nothing saved, the caret after the formula.
  function cancel() {
    const found = currentPosition();
    if (editor && found) {
      editor.view.dispatch(caretBeside(editor.state.tr, found.pos, found.node.nodeSize, inline, "after"));
      editor.view.focus();
    } else editor?.commands.focus();
    onClose();
  }
  // Esc, "Cancel" and a click beside the dialog.
  const dismiss = target.getPos || anchored ? cancel : onClose;
  // The formula's element in the text, for the popover.
  const anchorElement = useCallback(() => {
    if (!editor || editor.isDestroyed) return null;
    const pos = nodeTargetPosition(editor.state, target, opened);
    const dom = pos === undefined ? null : editor.view.nodeDOM(pos);
    return dom instanceof HTMLElement ? dom : null;
  }, [editor, opened, target]);
  const title = inline ? t("Inline-Formel", "Inline formula") : t("Mathematische Formel", "Math formula");
  const form = (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!blocked) apply(expression, "after");
      }}
      // ⌘/Ctrl+Enter inserts or saves, like the button (#446); in an
      // inline formula Enter alone does too (⇧Enter: a new line), in a
      // formula block Enter stays a new line. Esc cancels. Never while an
      // input method composes.
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape" && anchored) {
          event.preventDefault();
          event.stopPropagation();
          cancel();
          return;
        }
        if (event.key !== "Enter" || event.altKey) return;
        const submit = event.metaKey || event.ctrlKey || (inline && !event.shiftKey && event.target === input.current);
        if (!submit) return;
        event.preventDefault();
        event.currentTarget.requestSubmit();
      }}
    >
      <label>
        <span className={anchored ? "sr-only" : undefined}>{t("LaTeX-Formel", "LaTeX formula")}</span>
        {(!anchored || palette) && (
          <div className="my-1.5 flex flex-wrap gap-1" role="toolbar" aria-label={t("Bausteine", "Building blocks")}>
            {SNIPPETS.map(([de, en, latex, shown]) => (
              <button key={latex} type="button" className={SNIPPET} title={t(de, en)} aria-label={t(de, en)} onClick={() => insertSnippet(latex)}>
                {shown}
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={input}
          aria-label={t("LaTeX-Formel", "LaTeX formula")}
          autoFocus={!anchored}
          className={anchored ? "font-mono" : undefined}
          rows={anchored ? (inline ? 1 : 2) : 3}
          value={expression}
          maxLength={MAX_MATH_LENGTH}
          onChange={(event) => setExpression(event.target.value)}
          // At its edges the arrow keys leave the formula, saving it (#541);
          // Backspace in an empty field removes the formula.
          onKeyDown={(event) => {
            if (!target.getPos || event.nativeEvent.isComposing || event.keyCode === 229) return;
            const area = event.currentTarget;
            if (event.key === "Backspace" && !area.value && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
              event.preventDefault();
              apply("", "after", true);
              return;
            }
            const side = mathLeaveSide(area.value, area.selectionStart, area.selectionEnd, event, !inline);
            if (!side) return;
            event.preventDefault();
            event.stopPropagation();
            apply(area.value, side);
          }}
          placeholder={String.raw`E = mc^2`}
        />
      </label>
      {!anchored && (
        <p className="muted">
          {inline
            ? t("Die Formel steht direkt im Satz.", "The formula sits inside the sentence.")
            : t("Die Formel steht in einem eigenen Absatz.", "The formula sits in its own paragraph.")}
        </p>
      )}
      <div
        className={anchored ? `${PREVIEW} my-2 min-h-10 px-3 py-2.5` : `${PREVIEW} my-3 min-h-16 p-4`}
        aria-label={t("Formelvorschau", "Formula preview")}
        {...(math ? { dangerouslySetInnerHTML: { __html: math.renderMath(expression, inline) } } : { children: expression })}
      />
      {calc.length > 0 && (
        <div className="my-2.5 display-grid gap-0.5" role="group" aria-label={t("Rechnen", "Calculate")}>
          {calc.map((action) => (
            <button
              key={action.kind + action.latex}
              type="button"
              className={RESULT}
              title={t("An die Formel anhängen", "Append to the formula")}
              onClick={() => setExpression(`${expression.replace(/=\s*$/, "").trimEnd()} ${action.latex}`)}
            >
              <span>{action.label}</span>
              <strong className="font-semibold text-foreground">{mathActionResult(action)}</strong>
            </button>
          ))}
        </div>
      )}
      {error && !empty && (
        <p className="math-validation text-danger wrap-anywhere text-md" role="status">
          {error}
        </p>
      )}
      {empty && target.getPos && (
        <p className={anchored ? "muted text-md" : "muted"} role="status">
          {t("Speicherst du sie leer, wird die Formel entfernt.", "Saving it empty removes the formula.")}
        </p>
      )}
      {conflict && (
        <p className="math-validation text-danger wrap-anywhere text-md" role="alert">
          {conflict}
        </p>
      )}
      <div className={anchored ? "modal-actions mt-2.5" : "modal-actions"}>
        {anchored && (
          <button type="button" className="button me-auto" aria-expanded={palette} onClick={() => setPalette((open) => !open)}>
            {t("Bausteine", "Building blocks")}
          </button>
        )}
        {target.getPos && (
          <button type="button" className="button" onClick={() => apply("", "after", true)}>
            {t("Formel löschen", "Delete formula")}
          </button>
        )}
        <button type="button" className="button" onClick={dismiss}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button
          className="button primary"
          disabled={blocked}
          title={(target.getPos ? t("Speichern", "Save") : t("Einfügen", "Insert")) + hints.suffix(submitKeys)}
          aria-keyshortcuts={inline ? "Enter" : hints.mac ? "Meta+Enter" : "Control+Enter"}
        >
          {target.getPos ? t("Speichern", "Save") : t("Einfügen", "Insert")}
          {hints.keys(submitKeys) && (
            <kbd className="ms-2 border-kbd-on-button px-1 py-0 text-xs leading-[1.4] text-inherit opacity-80" aria-hidden>
              {hints.keys(submitKeys)}
            </kbd>
          )}
        </button>
      </div>
    </form>
  );
  if (anchored && editor)
    return (
      <MathPopover
        editor={editor}
        label={title}
        anchor={anchorElement}
        fallback={caretBox}
        // A click elsewhere saves like leaving the formula (an invalid
        // formula too: it shows as such in the text); the click places the
        // caret itself. Changed meanwhile, it stays open with the draft
        // and says so.
        onOutside={() => apply(expression, null)}
      >
        {form}
      </MathPopover>
    );
  return (
    <Modal sheet
      open
      title={title}
      onClose={dismiss}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        editor?.commands.focus();
      }}
    >
      {form}
    </Modal>
  );
}
