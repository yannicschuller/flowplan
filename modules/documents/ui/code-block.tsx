"use client";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { useEditorEditable } from "@/modules/editor-kit/ui/editor-editable";
import { useId, useRef, useState, type ClipboardEvent  } from "react";
import {
  NodeViewWrapper,
  NodeViewContent,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { FlowCodeBlock } from "@/modules/document-model/code-block";
import { MAX_HIGHLIGHT_LENGTH } from "@/modules/documents/code-highlight";
import { codeHighlightPlugin } from "@/modules/documents/code-highlight-plugin";
import { codeLinesPlugin } from "@/modules/documents/code-lines-plugin";
import { isPlainLanguage, languageLabel, rememberLanguage } from "@/modules/document-model/code-languages";
import { detectLanguage } from "@/modules/documents/code-detect";
import {
  AUTO_COLLAPSE_LINES,
  collapsedLines,
  effectiveView,
  lineCount,
  previewFirst,
  previewKind,
  startLine,
  type CodeBlockOptions,
  type CodeView,
} from "@/modules/document-model/code-block-options";
import { lineNumbersByDefault, onLineNumbersDefault, useLineNumbersByDefault } from "@/modules/documents/code-block-prefs";
import { mountCodePreview } from "@/modules/documents/code-preview";
import { CodeLanguagePicker } from "./code-language-picker";
import { CodeBlockMenu } from "./code-block-menu";
import { showToast } from "@/modules/ui/ui/toast";
import { z } from "zod";
import { Check, Copy, TextAlignLeft } from "@phosphor-icons/react";

// Code, preview or both side by side (#92): a switch in the toolbar. Editors
// store their choice in the block; readers switch for themselves.
export function CodeViewSwitch({ view, onChange }: { view: CodeView; onChange: (view: CodeView) => void }) {
  const t = useT();
  const labels = {
    code: t("Code", "Code"),
    preview: t("Vorschau", "Preview"),
    split: t("Geteilt", "Split"),
  } satisfies Record<CodeView, string>;
  return (
    <span className="code-view-switch" role="group" aria-label={t("Ansicht", "View")}>
      {(["code", "preview", "split"] satisfies CodeView[]).map((option) => (
        <button key={option} type="button" aria-pressed={view === option} onClick={() => onChange(option)}>
          {labels[option]}
        </button>
      ))}
    </span>
  );
}

function CodeView({ node, editor, updateAttributes, getPos }: NodeViewProps) {
  const t = useT();
  const id = useId();
  const [copyStatus, setCopyStatus] = useState("");
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef(0);
  // A guess for pasted code in a block without a language: offered, never
  // applied by itself.
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const language = String(node.attrs.language || "plaintext");
  const attrs: Partial<CodeBlockOptions> = node.attrs;
  const editable = useEditorEditable(editor);
  const plain = isPlainLanguage(language);
  const text = node.textContent;
  const lines = lineCount(text);
  const kind = previewKind(language, text);
  // Readers switch the view and collapse for themselves, without editing.
  const [ownView, setOwnView] = useState<CodeView | null>(null);
  const view = editable ? effectiveView(attrs.view, kind, true) : kind ? (ownView ?? effectiveView(attrs.view, kind, false)) : "code";
  const numbersByDefault = useLineNumbersByDefault();
  const numbered = z.boolean().safeParse(attrs.lineNumbers).data ?? numbersByDefault;
  const first = startLine(attrs.startLine);
  // Long blocks start collapsed (#94): decided when the block appears, so a
  // block does not fold up while someone types it longer.
  const [longAtStart] = useState(() => lines > AUTO_COLLAPSE_LINES);
  const [ownCollapsed, setOwnCollapsed] = useState<boolean | null>(null);
  const limit = collapsedLines(attrs.collapsedLines);
  const collapsible = lines > limit;
  const stored = z.boolean().safeParse(attrs.collapsed).data ?? longAtStart;
  const collapsed = collapsible && (editable ? stored : (ownCollapsed ?? stored));
  const preId = `${id}-code`;

  const setLanguage = (next: string) => {
    rememberLanguage(next);
    setSuggestion(null);
    // Mermaid shows its diagram (#95): with the code beside it while empty.
    const view = !attrs.view && previewFirst(next) ? (text.trim() ? "preview" : "split") : attrs.view;
    updateAttributes({ language: next, view: view ?? null });
  };
  const setView = (next: CodeView) => {
    if (!editable) return setOwnView(next);
    // The caret does not stay in code that is hidden now.
    const pos = getPos();
    if (next === "preview" && pos !== undefined) {
      const { from, to } = editor.state.selection;
      if (from > pos && to < pos + node.nodeSize) editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
    }
    updateAttributes({ view: next });
  };
  const toggleWrap = () => updateAttributes({ wrap: !node.attrs.wrap });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(node.textContent);
      setCopyStatus(t("Code kopiert", "Code copied"));
      setCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyStatus("");
      showToast({
        text: t("Kopieren fehlgeschlagen. Bitte den Code markieren und kopieren.", "Copying failed. Please select the code and copy it."),
        tone: "error",
      });
    }
  };
  const toggleCollapsed = () => {
    if (editable) updateAttributes({ collapsed: !collapsed });
    else setOwnCollapsed(!collapsed);
  };

  // The preview: drawn right away the first time, then a moment after the
  // last keystroke.
  const preview = useRef<HTMLDivElement>(null);
  const drawn = useRef(false);
  useSubscription(() => {
    const element = preview.current;
    if (!kind || view === "code" || !element) {
      drawn.current = false;
      return () => {};
    }
    let cancel = () => {};
    const timer = setTimeout(() => (cancel = mountCodePreview(element, kind, text)), drawn.current ? 400 : 0);
    drawn.current = true;
    return () => {
      clearTimeout(timer);
      cancel();
    };
  }, [kind, text, view]);

  // The fade at the bottom of a collapsed block goes once it is scrolled to
  // the end. Looked at once the block comes into view, after the browser
  // laid the page out (#1418): read while mounting, every collapsed block
  // of a long page laid the whole page out once more.
  const wrapper = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(false);
  const collapsedText = collapsed ? text : null;
  useSubscription(() => {
    const pre = wrapper.current?.querySelector("pre");
    if (!pre || collapsedText === null) return () => {};
    const check = () => setAtEnd(pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 4);
    let frame = 0;
    const seen = typeof IntersectionObserver === "function" ? new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && check()) : null;
    if (seen) seen.observe(pre);
    else frame = requestAnimationFrame(check);
    pre.addEventListener("scroll", check, { passive: true });
    return () => {
      seen?.disconnect();
      cancelAnimationFrame(frame);
      pre.removeEventListener("scroll", check);
    };
  }, [collapsedText]);

  const digits = String(first + Math.max(0, lines - 1)).length;
  return (
    <NodeViewWrapper
      ref={wrapper}
      className="code-block-view"
      data-language={language}
      data-view={view}
      data-collapsed={collapsed ? "true" : undefined}
      style={{ "--code-gutter": `${digits}ch`, "--code-collapsed-lines": limit }}
      onPaste={(event: ClipboardEvent) => {
        if (!editable || !plain) return;
        const text = event.clipboardData?.getData("text/plain") || "";
        const guess = detectLanguage(text);
        if (guess) setSuggestion(guess);
      }}
    >
      <div className="code-block-toolbar" contentEditable={false}>
        <span className="code-block-language flex items-center gap-fixed-8 min-w-[0]">
          <CodeLanguagePicker value={language} disabled={!editable} onChange={setLanguage} />
        </span>
        {suggestion && plain && editable && (
          <span className="code-language-suggestion inline-flex items-center rounded-control [background:var(--blue-light)]">
            <button type="button" onClick={() => setLanguage(suggestion)}>
              {t(`Sieht aus wie ${languageLabel(suggestion)} – übernehmen?`, `Looks like ${languageLabel(suggestion)} – set?`)}
            </button>
            <button
              type="button"
              className="code-language-dismiss"
              aria-label={t("Vorschlag ausblenden", "Dismiss suggestion")}
              onClick={() => setSuggestion(null)}
            >
              ×
            </button>
          </span>
        )}
        {kind && <CodeViewSwitch view={view} onChange={setView} />}
        <span className="code-block-actions">
          {view !== "preview" && (
            <button
              type="button"
              className="code-block-icon"
              aria-pressed={!!node.attrs.wrap}
              aria-label={t("Zeilenumbruch", "Line wrap")}
              title={t("Zeilenumbruch", "Line wrap")}
              disabled={!editable}
              onClick={toggleWrap}
            >
              <TextAlignLeft size={16} aria-hidden="true" />
            </button>
          )}
          {/* Visible feedback (#707): a tick on the button for a moment,
              a failure as an error toast; the status below tells screen
              readers about the success. */}
          <button
            type="button"
            className={`code-block-icon${copied ? " copied" : ""}`}
            aria-label={copied ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
            title={copied ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
            onClick={copy}
          >
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          </button>
          {editable && (
            <CodeBlockMenu
              attrs={attrs}
              numbered={numbered}
              collapsed={collapsed}
              collapsible={collapsible}
              wrap={view !== "preview" ? !!node.attrs.wrap : null}
              onCopy={copy}
              onChange={(next) => updateAttributes(next)}
            />
          )}
        </span>
      </div>
      <div className="code-block-body">
        <div className="code-block-code">
          <NodeViewContent<"pre">
            as="pre"
            id={preId}
            data-code-wrap={node.attrs.wrap ? "true" : undefined}
            data-line-numbers={numbered ? "true" : undefined}
            // A collapsed block scrolls inside: reachable by keyboard.
            tabIndex={collapsed && !editable ? 0 : undefined}
            spellCheck={false}
            style={{ whiteSpace: node.attrs.wrap ? "pre-wrap" : "pre" }}
          />
          {collapsed && !atEnd && <div className="code-block-fade" contentEditable={false} aria-hidden="true" />}
        </div>
        {kind && view !== "code" && (
          <div
            ref={preview}
            className="code-block-preview"
            contentEditable={false}
            role="region"
            aria-label={t("Vorschau", "Preview")}
          />
        )}
      </div>
      {collapsible && view !== "preview" && (
        <button
          type="button"
          className="code-block-expand"
          contentEditable={false}
          aria-expanded={!collapsed}
          aria-controls={preId}
          onClick={toggleCollapsed}
        >
          {collapsed ? t(`Alle ${lines} Zeilen anzeigen`, `Show all ${lines} lines`) : t("Einklappen", "Collapse")}
        </button>
      )}
      {node.textContent.length > MAX_HIGHLIGHT_LENGTH && (
        <p className="code-block-note" contentEditable={false}>
          {t("Langer Codeblock: Hervorhebung ausgeschaltet.", "Long code block: highlighting turned off.")}
        </p>
      )}
      <span role="status" className="sr-only" contentEditable={false}>
        {copyStatus}
      </span>
    </NodeViewWrapper>
  );
}
export const EditableCodeBlock = FlowCodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeView, { contentDOMElementTag: "code" });
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() || []),
      codeHighlightPlugin(this.name),
      codeLinesPlugin(this.name, lineNumbersByDefault, onLineNumbersDefault),
    ];
  },
});
