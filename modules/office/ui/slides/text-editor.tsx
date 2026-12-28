"use client";
// Writing in a text of a slide. The browser places the caret, takes in
// letters and handles input methods; everything that changes the structure
// (Enter, deleting, pasting, styles) happens in the paragraphs themselves
// (text.ts), which are then painted again.
import { useContext, useEffectEvent, useRef } from "react";
import { z } from "zod";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import type { Para, Run, RunStyle } from "./model";
import { paraText, same } from "./model";
import { type Pos, type Span, before, insert, levelOf, ordered, remove, runAt, split, styled, tidy } from "./text";
import { FrameContext, type TextProps, paint } from "./view";

export type Change = (paras: Para[], span: Span) => Para[];
// What the toolbar talks to.
export type TextControl = {
  // Applies a change to the marked text (at a bare caret: to its paragraph).
  apply: (change: Change) => void;
  style: (style: RunStyle) => void;
  look: () => { run: RunStyle; para: Para; level: number };
  focus: () => void;
};
type Props = TextProps & {
  label: string;
  // Where the text was clicked, as parts of the slide, or null to mark all of it.
  start: { x: number; y: number } | null;
  onChange: (paras: Para[]) => void;
  // The caret or its look has changed.
  onSelect: () => void;
  onKey: (event: KeyboardEvent) => boolean;
  control: (control: TextControl | null) => void;
};

// ---- Between the page and the paragraphs ----
const blocks = (root: HTMLElement) => [...root.children].filter((block) => block instanceof HTMLElement);
// What paint() has written on the parts of the text (view.tsx).
const markedLook = z.custom<Omit<Run, "t">>(z.util.isObject),
  markedPara = z.custom<Omit<Para, "runs">>(z.util.isObject);
const lookOn = (part: HTMLElement | null) => (part?.dataset.r ? markedLook.parse(JSON.parse(part.dataset.r)) : undefined);
const paraOn = (block: HTMLElement) => (block.dataset.p ? markedPara.parse(JSON.parse(block.dataset.p)) : undefined);
function read(root: HTMLElement, last: Para[]): Para[] {
  const own = blocks(root);
  if (!own.length || !own.some((b) => b.dataset.p !== undefined)) {
    const text = root.textContent ?? "";
    return [{ ...last[0], runs: [{ ...last[0]?.runs[0], t: text }] }];
  }
  return own.map((block) => {
    const runs: Run[] = [];
    let look: Omit<Run, "t"> = lookOn(block.querySelector<HTMLElement>("[data-r]")) ?? {};
    const visit = (node: Node, r: HTMLElement | null) => {
      if (node instanceof HTMLElement && node.dataset.r) {
        r = node;
        look = lookOn(node) ?? {};
        if (look.fld !== undefined) {
          runs.push({ ...look, t: node.dataset.t ?? "" });
          return;
        }
      }
      if (node.nodeType === Node.TEXT_NODE) runs.push({ ...look, t: (node.nodeValue ?? "").replace(/\u200b/g, "").replace(/\n/g, "\v") });
      else for (const kid of node.childNodes) visit(kid, r);
    };
    visit(block, null);
    const kept = tidy(runs);
    return { ...paraOn(block), runs: kept.length ? kept : [{ ...look, t: "" }] };
  });
}
function posOf(root: HTMLElement, node: Node, offset: number): Pos | null {
  const own = blocks(root);
  if (node === root) return offset >= own.length ? { p: own.length - 1, o: own.at(-1)?.textContent?.length ?? 0 } : { p: offset, o: 0 };
  const p = own.findIndex((b) => b.contains(node));
  if (p < 0) return null;
  const range = document.createRange();
  range.setStart(own[p], 0);
  range.setEnd(node, offset);
  return { p, o: range.toString().length };
}
function spanOf(root: HTMLElement): Span | null {
  const selection = document.getSelection();
  if (!selection?.anchorNode || !selection.focusNode || !root.contains(selection.anchorNode)) return null;
  const a = posOf(root, selection.anchorNode, selection.anchorOffset),
    b = posOf(root, selection.focusNode, selection.focusOffset);
  return a && b && ordered(a, b);
}
function place(root: HTMLElement, { p, o }: Pos): [Node, number] {
  const own = blocks(root),
    block = own[Math.min(p, own.length - 1)] ?? root;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let left = o,
    last: Text | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue;
    if (left <= node.length) return [node, left];
    left -= node.length;
    last = node;
  }
  return last ? [last, last.length] : [block.querySelector("[data-r]") ?? block, 0];
}
function select(root: HTMLElement, { from, to }: Span) {
  document.getSelection()?.setBaseAndExtent(...place(root, from), ...place(root, to));
}

const STYLES = new Map<string, "b" | "i" | "u" | "x">([["formatBold", "b"], ["formatItalic", "i"], ["formatUnderline", "u"], ["formatStrikeThrough", "x"]]);

export default function TextEditor({ paras, levels, scale, tighter, label, start, onChange, onSelect, onKey, control }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useContext(FrameContext);
  // The text as it is on the page now, and the last marked place (menus
  // take the focus, their choice still means this text).
  const now = useRef(paras),
    span = useRef<Span>({ from: { p: 0, o: 0 }, to: { p: 0, o: 0 } }),
    // The look chosen at a bare caret, for what is typed next.
    next = useRef<RunStyle | null>(null);
  // For the toolbar, which asks for the look while the editor draws itself.
  const live = useLiveRef(levels);
  const wrote = useEffectEvent((to: Para[]) => onChange(to)),
    selected = useEffectEvent(() => onSelect()),
    pressed = useEffectEvent((event: KeyboardEvent) => onKey(event)),
    clicked = useEffectEvent(() => start),
    handOver = useEffectEvent(() => control);

  const show = useEffectEvent((to: Para[], at: Span) => {
    const root = ref.current!;
    now.current = to;
    span.current = at;
    paint(root, { paras: to, levels, scale, tighter }, frame, true);
    if (document.activeElement === root) select(root, at);
  });
  // Another text from outside (somebody else, undo), or another size of it.
  useLayoutSync(() => {
    if (!ref.current || (ref.current.childNodes.length && same(paras, now.current))) return;
    const end = { p: Math.min(span.current.to.p, paras.length - 1), o: span.current.to.o };
    show(paras, { from: end, to: end });
    selected();
  }, [paras]);
  useLayoutSync(() => {
    ref.current?.style.setProperty("--os-fit", String(scale ?? 1));
  }, [scale]);

  useSubscription(() => {
    const root = ref.current!;
    const levelsNow = () => live.current ?? undefined;
    const changed = (to: Para[], at: Span) => {
      show(to, at);
      wrote(to);
      selected();
    };
    const caret = (at: Pos): Span => ({ from: at, to: at });
    const marked = () => (span.current = spanOf(root) ?? span.current);
    const beforeInput = (event: InputEvent) => {
      const type = event.inputType,
        at = marked(),
        bare = !before(at.from, at.to);
      const key = STYLES.get(type);
      if (key) {
        event.preventDefault();
        api.style({ [key]: !api.look().run[key] });
        return;
      }
      if (event.isComposing || type === "insertCompositionText") return;
      const put = (text: string, breakText = false) => {
        event.preventDefault();
        const from = bare ? now.current : remove(now.current, at).paras;
        const made = breakText ? split(from, at.from) : insert(from, at.from, text, next.current ?? undefined);
        next.current = null;
        changed(made.paras, caret(made.at));
      };
      if (type === "insertParagraph") put("", true);
      else if (type === "insertLineBreak") put("\v");
      else if (type === "insertText" || type === "insertReplacementText") {
        const text = event.data ?? event.dataTransfer?.getData("text/plain") ?? "";
        if (type === "insertReplacementText") {
          // A correction names the word it replaces.
          const range = event.getTargetRanges()[0],
            a = range && posOf(root, range.startContainer, range.startOffset),
            b = range && posOf(root, range.endContainer, range.endOffset);
          if (!a || !b) return;
          event.preventDefault();
          const made = insert(remove(now.current, { from: a, to: b }).paras, a, text);
          changed(made.paras, caret(made.at));
        } else if (!bare || next.current) put(text);
      } else if (type.startsWith("delete")) {
        const range = event.getTargetRanges()[0];
        let from = at.from,
          to = at.to;
        if (bare) {
          // Nothing marked: up to where the browser would delete.
          const a = range && posOf(root, range.startContainer, range.startOffset),
            b = range && posOf(root, range.endContainer, range.endOffset);
          if (a && b && before(a, b)) [from, to] = [a, b];
          else if (type === "deleteContentBackward") from = at.from.o ? { p: at.from.p, o: at.from.o - 1 } : { p: at.from.p - 1, o: paraText(now.current[at.from.p - 1] ?? { runs: [] }).length };
          else if (type === "deleteContentForward") to = at.to.o < paraText(now.current[at.to.p]).length ? { p: at.to.p, o: at.to.o + 1 } : { p: at.to.p + 1, o: 0 };
        }
        event.preventDefault();
        // At the start of a list item, its sign goes first.
        const para = now.current[at.from.p];
        if (bare && type === "deleteContentBackward" && !at.from.o && (para?.bu ?? levelOf(levelsNow(), para).bu ?? "none") !== "none") {
          const { ch: _ch, nt: _nt, ...rest } = para;
          changed(now.current.map((p, i) => (i === at.from.p ? { ...rest, bu: "none", ind: 0 } : p)), at);
          return;
        }
        if (from.p < 0 || to.p >= now.current.length || !before(from, to)) return;
        const made = remove(now.current, { from, to });
        changed(made.paras, caret(made.at));
      } else if (type.startsWith("history") || type.startsWith("format") || type.startsWith("insertFrom") || type.startsWith("insert")) event.preventDefault();
    };
    const input = () => {
      now.current = read(root, now.current);
      marked();
      // Typed into a paragraph that had nothing: its sign appears.
      const blocksNow = blocks(root);
      if (!composing && now.current.some((p, i) => paraText(p) && (p.bu ?? levelOf(levelsNow(), p).bu ?? "none") !== "none" && blocksNow[i]?.dataset.sign === undefined)) show(now.current, span.current);
      wrote(now.current);
      selected();
    };
    let composing = false;
    const compositionStart = () => {
      composing = true;
    };
    const compositionEnd = () => {
      composing = false;
      // What the input method wrote takes the look chosen before it.
      const at = marked();
      now.current = read(root, now.current);
      show(now.current, at);
      wrote(now.current);
      selected();
    };
    const paste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData("text/plain");
      event.preventDefault();
      event.stopPropagation();
      if (!text) return;
      const at = marked();
      const made = insert(remove(now.current, at).paras, at.from, text.replace(/\n+$/, ""));
      changed(made.paras, caret(made.at));
    };
    const drop = (event: DragEvent) => event.preventDefault();
    const key = (event: KeyboardEvent) => {
      if (!event.isComposing && pressed(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const moved = () => {
      if (document.activeElement !== root) return;
      const was = span.current;
      marked();
      if (!same(was, span.current)) {
        if (!composing) next.current = null;
        selected();
      }
    };
    const api: TextControl = {
      apply: (change) => {
        const at = marked();
        changed(change(now.current, at), at);
      },
      style: (style) => {
        const at = marked();
        if (before(at.from, at.to) || !paraText(now.current[at.from.p] ?? { runs: [] })) {
          changed(styled(now.current, at, style), at);
          return;
        }
        next.current = { ...next.current, ...style };
        selected();
      },
      look: () => {
        const at = span.current,
          para = now.current[at.from.p] ?? { runs: [] };
        const run = before(at.from, at.to) ? runAt(now.current, { p: at.from.p, o: Math.min(at.from.o + 1, paraText(para).length) }) : runAt(now.current, at.from);
        return { run: { ...levelOf(levelsNow(), para), ...run, ...next.current }, para, level: para.lvl ?? 0 };
      },
      focus: () => {
        root.focus({ preventScroll: true });
        select(root, span.current);
      },
    };
    root.addEventListener("beforeinput", beforeInput);
    root.addEventListener("input", input);
    root.addEventListener("compositionstart", compositionStart);
    root.addEventListener("compositionend", compositionEnd);
    root.addEventListener("paste", paste);
    root.addEventListener("drop", drop);
    root.addEventListener("keydown", key);
    document.addEventListener("selectionchange", moved);
    const give = handOver();
    give(api);
    root.focus({ preventScroll: true });
    const sheet = root.closest(".os-sheet")?.getBoundingClientRect();
    const start = clicked();
    const hit = start && sheet && caretAt(sheet.left + start.x * sheet.width, sheet.top + start.y * sheet.height);
    const at = hit && root.contains(hit[0]) ? posOf(root, hit[0], hit[1]) : null,
      last = now.current.length - 1,
      end = { p: last, o: paraText(now.current[last]).length };
    span.current = at ? caret(at) : start ? caret(end) : { from: { p: 0, o: 0 }, to: end };
    select(root, span.current);
    selected();
    return () => {
      document.removeEventListener("selectionchange", moved);
      give(null);
    };
    // Once: a text is edited from its first click to its last.
  }, [live]);

  return <div ref={ref} className="os-text os-writing" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={label} spellCheck />;
}

function caretAt(x: number, y: number): [Node, number] | null {
  const at = document.caretPositionFromPoint?.(x, y);
  if (at) return [at.offsetNode, at.offset];
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? [range.startContainer, range.startOffset] : null;
}
