import { mailCardAttrs, mailCardDataAttributes, mailCardDate, mailCardFromElement } from "./mail-card";
import { DrawBlock } from "./draw-block-node";
import { Suggestion } from "./suggestions";
import { BlockReactionAttribute } from "./block-reactions";
import { BlockIdAttribute } from "./block-ids";
import { SafeCommands } from "./safe-commands";
import { enterInEmptyLine, focusToggleTitle, titleAbove, toggleBlocksPlugin, toggleEdgeKeys, toggleNodeView, toggleOpen, togglesAround } from "./toggle-view";
import { nestSelection } from "./toggle-nesting";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { Extension, Mark, Node, mergeAttributes, getSchema, getMarkRange, getAttributesFromExtensions, getRenderedAttributes } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { PAGE_CHIP, chipDisplay, chipFromElement, chipTitle, isPageChipHref } from "./page-chip";
import { fileBlockDisplay } from "./file-blocks";
import { TagMention } from "./tag-mention";
import { RecordValue } from "./record-value-node";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { AddMarkStep } from "@tiptap/pm/transform";
import type { DOMOutputSpec } from "@tiptap/pm/model";
import { embedOpenUrl, embedProvider } from "./embed-providers";
import { storedNextcloudShare } from "./nextcloud-links";
import { PlainTextCopy } from "./block-plain-text";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { subtasksPlugin } from "./task-subtasks";
import { cycleTaskStatus, taskStatusPlugin } from "./task-status-commands";
import { taskRepeatPlugin } from "./task-repeat-plugin";
import { taskRepeatValue } from "./task-repeat";
import { parseTaskAssignees, taskAssigneesValue } from "./task-assignee";
import { LOCALE_TAG } from "./locale-tag";
import {
  continuedOn,
  isContinuedShown,
  isLegacyContinued,
  isStoredStatus,
  isTaskSymbol,
  shownStatusOf,
  statusHtmlAttrs,
  statusName,
  taskStatusAttrs,
  taskSymbolOf,
} from "./task-status";
import type { TaskItemOptions } from "@tiptap/extension-task-item";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { FlowCode, Subscript, Superscript, TextColor } from "./text-marks";
import { MarkShortcuts } from "./mark-shortcuts";
import { hasOwnEdit } from "./own-edits";
import { SharedTable } from "./table-repair";
import { MermaidBlock } from "./mermaid-node";
import { DrawioBlock } from "./drawio-node";
import { FunctionPlot } from "./function-plot-node";
import { FlowDiagram } from "./flow-diagram-node";
import { MetricBlock } from "./metric-node";
import { QueryBlock } from "./query-block-node";
import { LibraryNavBlock, RecentPagesBlock, StatusBadge, SubPagesBlock, TocBlock } from "./page-blocks-node";
import { PageEmbed } from "./page-embed-node";
import { PluginBlock } from "./plugin-node";
import { WorkflowButton } from "./workflow-button-node";
import { PageBreak } from "./page-break-node";
import { FlowCodeBlock } from "./code-block";
import { Bibliography, Citation } from "./citation-nodes";
import { meetingExtensions } from "./meeting-schema";
import { Cloze } from "./cloze-mark";
import { Footnote } from "./footnotes";
import { BlockDirectionExtension } from "./text-direction";
import { BlockColorAttribute } from "./block-colors";
import { ListTidy, TabStaysInText } from "./list-tidy";
import { bulletTaskRule } from "./task-shortcut";
import { LISTS, MAX_INDENT, NO_INDENT_IN, indentableList, shiftList } from "./list-indent";
import { calloutColor, calloutIcon } from "./callout-types";
import { blockFigcaption, captionAttribute, captionText } from "./block-captions";
import { Tab, Tabs } from "./tabs-block";
import { Column, Columns } from "./columns-block";
import { DateChip } from "./date-chip-node";
import { shownChipText } from "./shown-text";
import { PLAIN_VIEW, cropAttribute, parseCrop, parseFlip, parseRotation, viewAttrs } from "./image-view";
export const IMAGE_ALIGNS = ["center", "right"] as const;
export const imageAlign = (value: unknown): (typeof IMAGE_ALIGNS)[number] | null =>
  IMAGE_ALIGNS.includes(value as (typeof IMAGE_ALIGNS)[number]) ? (value as (typeof IMAGE_ALIGNS)[number]) : null;
// Images that were marked up keep their original and the markings
// (components/image-annotator.tsx), so they can be edited again. A caption
// (lib/block-captions.ts) makes the image a <figure> with <figcaption>.
export const AnnotatedImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      original: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-original"),
        renderHTML: (attrs) => (attrs.original ? { "data-original": attrs.original } : {}),
      },
      annotations: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-annotations"),
        renderHTML: (attrs) => (attrs.annotations ? { "data-annotations": attrs.annotations } : {}),
      },
      // Image occlusion masks of a flashcard (lib/study-occlusion.ts, JSON,
      // cleaned on the server); they do not change the picture.
      occlusion: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-occlusion"),
        renderHTML: (attrs) => (attrs.occlusion ? { "data-occlusion": attrs.occlusion } : {}),
      },
      caption: captionAttribute(),
      // Cropped, turned and mirrored as shown (#804, lib/image-view.ts):
      // the file stays the original.
      crop: {
        default: null,
        parseHTML: (el) => cropAttribute(parseCrop(el.getAttribute("data-crop"))),
        renderHTML: (attrs) => {
          const crop = cropAttribute(parseCrop(attrs.crop));
          return crop ? { "data-crop": crop } : {};
        },
      },
      rotate: {
        default: null,
        parseHTML: (el) => parseRotation(el.getAttribute("data-rotate")) || null,
        renderHTML: (attrs) => {
          const rotate = parseRotation(attrs.rotate);
          return rotate ? { "data-rotate": String(rotate) } : {};
        },
      },
      flip: {
        default: null,
        parseHTML: (el) => viewAttrs({ ...PLAIN_VIEW, ...parseFlip(el.getAttribute("data-flip")) }).flip,
        renderHTML: (attrs) => {
          const flip = viewAttrs({ ...PLAIN_VIEW, ...parseFlip(attrs.flip) }).flip;
          return flip ? { "data-flip": flip } : {};
        },
      },
      // Where the image sits in the line (#240): centred or right, the
      // default on the left. Only these names.
      align: {
        default: null,
        parseHTML: (el) => imageAlign(el.getAttribute("data-align")),
        renderHTML: (attrs) => {
          const align = imageAlign(attrs.align);
          return align ? { "data-align": align } : {};
        },
      },
    };
  },
  parseHTML() {
    return [
      ...(this.parent?.() || []),
      // The figure's caption is the image's (read by its attribute).
      { tag: "figcaption", ignore: true, getAttrs: (el) => (blockFigcaption(el as HTMLElement) ? null : false) },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    const image: DOMOutputSpec = ["img", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)];
    const caption = captionText(node.attrs.caption);
    return caption ? ["figure", { class: "block-figure" }, image, ["figcaption", {}, caption]] : image;
  },
});
// Tables with a caption: <caption> as their first child.
export const CaptionedTable = SharedTable.extend({
  addAttributes() {
    return { ...this.parent?.(), caption: captionAttribute() };
  },
  parseHTML() {
    return [...(this.parent?.() || []), { tag: "caption", ignore: true }];
  },
  renderHTML(props) {
    const spec = this.parent?.(props) as DOMOutputSpec;
    const caption = captionText(props.node.attrs.caption);
    if (!caption || !Array.isArray(spec)) return spec;
    // [table, attrs, colgroup, tbody] (or a wrapper around it).
    const withCaption = (table: readonly unknown[]): DOMOutputSpec =>
      [table[0], table[1], ["caption", {}, caption], ...table.slice(2)] as unknown as DOMOutputSpec;
    return spec[0] === "table" ? withCaption(spec) : ([...spec.slice(0, 2), withCaption(spec[2] as unknown[])] as unknown as DOMOutputSpec);
  },
});

// The five kinds of GitHub alerts (also Forgejo, Obsidian). Older callouts
// (data-callout="true") are notes.
export const CALLOUT_TYPES = ["note", "tip", "important", "warning", "caution"] as const;
export type CalloutType = (typeof CALLOUT_TYPES)[number];
export const calloutType = (value: unknown): CalloutType =>
  CALLOUT_TYPES.includes(value as CalloutType) ? (value as CalloutType) : "note";
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes: () => ({
    type: {
      default: "note",
      parseHTML: (element) => calloutType(element.getAttribute("data-callout")),
      renderHTML: (attributes) => ({ "data-callout": calloutType(attributes.type) }),
    },
    // Its own emoji or symbol in place of the kind's icon, and its own
    // colour from the text palette (issue #72); the kind stays the title.
    icon: {
      default: null,
      parseHTML: (element) => calloutIcon(element.getAttribute("data-callout-icon")),
      renderHTML: (attributes) => {
        const icon = calloutIcon(attributes.icon);
        return icon ? { "data-callout-icon": icon } : {};
      },
    },
    color: {
      default: null,
      parseHTML: (element) => calloutColor(element.getAttribute("data-callout-color")),
      renderHTML: (attributes) => {
        const color = calloutColor(attributes.color);
        return color ? { "data-callout-color": color } : {};
      },
    },
  }),
  parseHTML: () => [{ tag: "aside[data-callout]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "aside",
    mergeAttributes(HTMLAttributes, { class: "editor-callout" }),
    0,
  ],
});
// The heading level of a toggle heading (1–4), or null.
export function toggleHeading(value: unknown): number | null {
  const level = Number(value);
  return Number.isInteger(level) && level >= 1 && level <= 4 ? level : null;
}
// The content of a <details>: as stored (renderHTML below), the <div> after
// its <summary>. A <details> from elsewhere – a clipped web page, pasted
// HTML – has its content right inside, or nothing at all; the parser then
// gets everything but the <summary> (the title) in a <div> of its own,
// never null (a TypeError in the parser: a clip of a page with an FAQ
// failed with a 500).
export function toggleContent(dom: HTMLElement): HTMLElement {
  const parts = [...dom.childNodes].filter(
    (node) => !(node.nodeType === 1 && (node as Element).tagName === "SUMMARY") && !(node.nodeType === 3 && !node.textContent?.trim()) && node.nodeType !== 8,
  );
  if (parts.length === 1 && parts[0].nodeType === 1 && (parts[0] as Element).tagName === "DIV") return parts[0] as HTMLElement;
  const wrap = dom.ownerDocument.createElement("div");
  for (const part of parts) wrap.appendChild(part.cloneNode(true));
  return wrap;
}
// `storageKey`: where the editor remembers closed toggles on this device
// (#230, lib/toggle-memory.ts); none on the server and in other editors.
export const Toggle = Node.create<{ storageKey: string | null }>({
  name: "toggle",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes() {
    return {
      // An empty title stays empty (#230: a toggle inserted with /toggle
      // or "> " starts without one); only a <details> without any
      // <summary> gets the browser's own "Details".
      title: {
        default: "Weitere Informationen",
        parseHTML: (el) => {
          const summary = el.querySelector(":scope > summary");
          return summary ? (summary.textContent ?? "") : "Details";
        },
      },
      // A toggle heading (#238, Notion's "Toggle heading 1–4"): the
      // title is shown as a heading of this level. In Markdown its title is
      // a heading inside <summary> (lib/markdown.ts).
      heading: {
        default: null,
        parseHTML: (el) => toggleHeading(el.getAttribute("data-heading") ?? el.querySelector(":scope > summary > :is(h1, h2, h3, h4)")?.tagName.slice(1)),
        renderHTML: (attributes) => {
          const level = toggleHeading(attributes.heading);
          return level ? { "data-heading": String(level) } : {};
        },
      },
    };
  },
  addOptions() {
    return { storageKey: null };
  },
  parseHTML: () => [{ tag: "details", contentElement: toggleContent }],
  // Stored, exported and read: always open. In the editor a node view of
  // its own opens and closes it (lib/toggle-view.ts, #137) – the state is
  // not part of the document.
  renderHTML: ({ node, HTMLAttributes }) => [
    "details",
    mergeAttributes(HTMLAttributes, { open: true }),
    ["summary", node.attrs.title],
    ["div", 0],
  ],
  addNodeView() {
    return (props) => {
      const attributes = getAttributesFromExtensions(props.editor.extensionManager.extensions);
      return toggleNodeView({ ...props, attributesOf: (node) => getRenderedAttributes(node, attributes) });
    };
  },
  addProseMirrorPlugins() {
    return [toggleBlocksPlugin({ storageKey: this.options.storageKey })];
  },
  // ⌘⌥↵ / Ctrl+Alt+Enter inside a toggle closes it (the caret goes to its
  // title, where the same keys open it again); ↑ or ← at the very start of
  // its content go to the title.
  addKeyboardShortcuts() {
    const toTitle = () => {
      const pos = titleAbove(this.editor.state);
      return pos !== null && focusToggleTitle(this.editor.view, pos);
    };
    return {
      "Mod-Alt-Enter": ({ editor }) => {
        const around = togglesAround(editor.state.doc, editor.state.selection.from);
        const inner = around[around.length - 1];
        if (!inner) return false;
        toggleOpen(editor.view, inner.pos, true);
        return true;
      },
      ArrowUp: toTitle,
      ArrowLeft: toTitle,
      ...toggleEdgeKeys(() => this.editor.view),
      Enter: () => enterInEmptyLine(this.editor.state, this.editor.view.dispatch),
    };
  },
});
export const MathBlock = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  addAttributes() {
    return { expression: { default: "E = mc^2" } };
  },
  parseHTML: () => [
    {
      tag: "div[data-math]",
      getAttrs: (e) => ({
        expression: (e as HTMLElement).getAttribute("data-math"),
      }),
    },
  ],
  renderHTML: ({ node }) => [
    "div",
    { "data-math": node.attrs.expression, class: "math-block" },
    node.attrs.expression,
  ],
});
export const MathInline = Node.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { expression: { default: "" } };
  },
  parseHTML: () => [
    {
      tag: "span[data-math]",
      getAttrs: (element) => ({
        expression: (element as HTMLElement).getAttribute("data-math") || "",
      }),
    },
  ],
  renderHTML: ({ node }) => [
    "span",
    { "data-math": node.attrs.expression, class: "math-inline" },
    node.attrs.expression,
  ],
  renderText: ({ node }) => node.attrs.expression,
});
export const LinkedDatabase = Node.create({
  name: "linkedDatabase",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      id: { default: "" },
      source: { default: "" },
      views: { default: "[]" },
      version: { default: "1" },
      // Block options (#852): "Kompakt" hides the block's header and the
      // view's toolbar for everyone reading the page; "Volle Breite" lets
      // the block span the window. Stored as data-linked-compact="true" /
      // data-linked-width="full", absent when off. "Ohne Rahmen" (#1347)
      // hides only the frame: data-linked-border="none".
      compact: { default: false },
      fullWidth: { default: false },
      borderless: { default: false },
    };
  },
  parseHTML: () => [
    {
      tag: "div[data-linked-database]",
      getAttrs: (element) => {
        const el = element as HTMLElement;
        return {
          id: el.getAttribute("data-linked-database"),
          source: el.getAttribute("data-linked-source"),
          views: el.getAttribute("data-linked-views") || "[]",
          version: el.getAttribute("data-linked-version") || "1",
          compact: el.getAttribute("data-linked-compact") === "true",
          fullWidth: el.getAttribute("data-linked-width") === "full",
          borderless: el.getAttribute("data-linked-border") === "none",
        };
      },
    },
  ],
  renderHTML: ({ node }) => [
    "div",
    {
      "data-linked-database": node.attrs.id,
      "data-linked-source": node.attrs.source,
      "data-linked-views": node.attrs.views,
      "data-linked-version": node.attrs.version,
      ...(node.attrs.compact === true ? { "data-linked-compact": "true" } : {}),
      ...(node.attrs.fullWidth === true ? { "data-linked-width": "full" } : {}),
      ...(node.attrs.borderless === true ? { "data-linked-border": "none" } : {}),
      class: "linked-database-placeholder",
    },
    "Verknüpfte Datenbank · Zugriff im Arbeitsbereich erforderlich",
  ],
});
// A whiteboard shown inside a document; the view is filled in by the editor
// and read-only renderers, the stored HTML only names the board.
export const WhiteboardEmbed = Node.create({
  name: "whiteboardEmbed",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      pageId: { default: "" },
      height: { default: 360 },
    };
  },
  parseHTML: () => [
    {
      tag: "div[data-whiteboard]",
      getAttrs: (element) => {
        const el = element as HTMLElement;
        const height = Number(el.getAttribute("data-whiteboard-height"));
        return {
          pageId: el.getAttribute("data-whiteboard"),
          height:
            Number.isFinite(height) && height >= 160 && height <= 1200
              ? height
              : 360,
        };
      },
    },
  ],
  renderHTML: ({ node }) => [
    "div",
    {
      "data-whiteboard": node.attrs.pageId,
      "data-whiteboard-height": String(node.attrs.height),
      class: "whiteboard-embed-placeholder",
    },
    "Eingebettetes Whiteboard",
  ],
});
// A synced block: shows the content of a synced page (lib/api.ts
// "synced.create"); editing it anywhere changes it everywhere.
export const SyncedBlock = Node.create({
  name: "syncedBlock",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { pageId: { default: "" } };
  },
  parseHTML: () => [
    {
      tag: "div[data-synced-block]",
      getAttrs: (element) => {
        const id = (element as HTMLElement).getAttribute("data-synced-block") || "";
        return /^[0-9a-f-]{36}$/i.test(id) ? { pageId: id } : false;
      },
    },
  ],
  renderHTML: ({ node }) => [
    "div",
    { "data-synced-block": node.attrs.pageId, class: "synced-block-placeholder" },
    "Synchronisierter Block",
  ],
});
// Tasks remember the day they were first carried over in a journal, so a day
// that only holds carried tasks counts as untouched.
// The states beyond open and done (#201, lib/task-status.ts): `status` and
// an Obsidian `symbol`, shown as data-status / data-symbol on the item.
type FlowTaskItemOptions = TaskItemOptions & {
  // Right click or long press on the box: the menu of the five states.
  onStatusMenu: ((pos: number, anchor: DOMRect, state: EditorState) => void) | null;
  // The interface language for the box's accessible name.
  translate: (de: string, en: string) => string;
  // Why the box cannot be ticked while the text is not editable (#278:
  // "Im Lesemodus nicht änderbar"); without it a general note.
  readOnlyHint: (() => string) | null;
};
export const FlowTaskItem = TaskItem.extend<FlowTaskItemOptions>({
  addOptions() {
    return {
      ...(this.parent?.() as TaskItemOptions),
      onStatusMenu: null,
      translate: (_de: string, en: string) => en.split("||")[0],
      readOnlyHint: null,
    };
  },
  // "[ ] " in a paragraph, and in the bullet "- " made of the line.
  addInputRules() {
    return [...(this.parent?.() || []), bulletTaskRule()];
  },
  // Ticking a task off ticks off its subtasks (lib/task-subtasks.ts); a
  // state that no longer fits the box goes (lib/task-status-commands.ts).
  addProseMirrorPlugins() {
    return [...(this.parent?.() || []), subtasksPlugin(), taskStatusPlugin(), taskRepeatPlugin()];
  },
  // The box names the state ("In Arbeit: Angebot schreiben"); in progress
  // is "mixed" for screen readers. Right click or a long press opens the
  // menu of the states while editing.
  addNodeView() {
    const parent = this.parent?.();
    if (!parent) return null;
    const options = this.options;
    return (props) => {
      const view = parent(props) as {
        dom: HTMLElement;
        update?: (node: PMNode, ...rest: never[]) => boolean;
      };
      const label = view.dom.querySelector<HTMLElement>(":scope > label");
      const box = label?.querySelector<HTMLInputElement>("input");
      const hidden = label?.querySelector<HTMLElement>("span");
      // "Weitergeführt am 26. November 2026" of a continued journal task
      // (#536): the ➔ badge's tooltip and part of the box's name.
      let continuedTitle = "";
      const sync = () => {
        if (!box) return;
        const locked = !props.editor.isEditable;
        box.classList.toggle("task-box-locked", locked);
        if (locked) box.setAttribute("aria-disabled", "true");
        else box.removeAttribute("aria-disabled");
        const hint = locked ? options.readOnlyHint?.() || options.translate("Nicht änderbar", "Cannot be changed") : "";
        const title = [continuedTitle, hint].filter(Boolean).join(" · ");
        if (title) box.title = title;
        else box.removeAttribute("title");
      };
      const describe = (node: PMNode) => {
        if (!box) return;
        // A continued journal task (#469) shows the state it kept (#536).
        const status = shownStatusOf(node.attrs);
        const symbol = taskSymbolOf(node.attrs);
        const t = options.translate;
        const text = node.firstChild?.textContent.trim() || t("Leere Aufgabe", "Empty task");
        const on = continuedOn(node.attrs);
        const date = on
          ? new Date(`${on}T00:00:00Z`).toLocaleDateString(LOCALE_TAG, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
          : "";
        continuedTitle = on ? t(`Weitergeführt am ${date}`, `Continued on ${date}`) : "";
        // Copied on before #536: carried over, not cancelled.
        const state = isLegacyContinued(node.attrs) ? t("Übernommen in einen späteren Tag", "Carried over to a later day") : statusName(t, status);
        const name = `${state}${symbol ? ` [${symbol}]` : ""}${continuedTitle && !isLegacyContinued(node.attrs) ? `, ${continuedTitle}` : ""}: ${text}`;
        box.setAttribute("aria-label", name);
        if (hidden) hidden.textContent = name;
        box.indeterminate = status === "progress";
        // Stored as cancelled, ticked as the state it shows.
        if (on) box.checked = status === "done" || status === "cancelled";
        sync();
      };
      describe(props.node);
      // Not editable (reading mode, a locked page, only allowed to read,
      // #278): the box cannot be ticked at all – the click is cancelled
      // before the browser ticks it, so no tick, no strike-through
      // animation (lib/motion.ts) and no undoing it again (TipTap's own
      // handler only reverts the box after the change). It stays
      // reachable by keyboard and says why it does not change.
      if (box) {
        // The editor can switch while the item stays (setEditable emits
        // "update"); checked again before a click or key counts.
        props.editor.on("update", sync);
        const destroy = (view as { destroy?: () => void }).destroy;
        (view as { destroy?: () => void }).destroy = () => {
          props.editor.off("update", sync);
          destroy?.call(view);
        };
        box.addEventListener(
          "click",
          (event) => {
            sync();
            if (!props.editor.isEditable) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            // A continued journal task (#536) is ticked as the state it
            // shows – an open or in-progress box becomes done, a done one
            // open again – and stays closed and marked as continued.
            const pos = typeof props.getPos === "function" ? props.getPos() : undefined;
            const node = typeof pos === "number" ? props.editor.state.doc.nodeAt(pos) : null;
            if (typeof pos !== "number" || node?.type.name !== "taskItem" || !continuedOn(node.attrs)) return;
            event.preventDefault();
            event.stopPropagation();
            const next = shownStatusOf(node.attrs) === "done" ? "open" : "done";
            props.editor.view.dispatch(props.editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...taskStatusAttrs(node.attrs, next) }));
          },
          true,
        );
      }
      if (label && box) {
        let timer: ReturnType<typeof setTimeout> | null = null,
          pressed = 0;
        const open = () => {
          const pos = typeof props.getPos === "function" ? props.getPos() : undefined;
          if (typeof pos !== "number" || !options.onStatusMenu || !props.editor.isEditable) return false;
          options.onStatusMenu(pos, box.getBoundingClientRect(), props.editor.state);
          return true;
        };
        // A right click leaves the selection alone (no toolbar over the menu).
        // A tap or click on the box (or the drawn box beside it) does not
        // put the caret into the text either: on iPhone and iPad that
        // would bring up the keyboard just for ticking a task off.
        label.addEventListener("mousedown", (event) => {
          if (event.button !== 0 && options.onStatusMenu && props.editor.isEditable) {
            event.preventDefault();
            event.stopPropagation();
          } else if (event.button === 0) event.preventDefault();
        });
        // Ticking changes the task without focusing the editor: TipTap's own
        // handler (on the box, so after this one on the label) focuses it
        // first, which opens the keyboard on touch devices. The keyboard
        // stays as it is – open while writing, closed otherwise.
        label.addEventListener(
          "change",
          (event) => {
            if (event.target !== box || !props.editor.isEditable) return;
            const pos = typeof props.getPos === "function" ? props.getPos() : undefined;
            const node = typeof pos === "number" ? props.editor.state.doc.nodeAt(pos) : null;
            if (typeof pos !== "number" || node?.type.name !== "taskItem") return;
            event.stopPropagation();
            props.editor.view.dispatch(props.editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: box.checked }));
          },
          true,
        );
        label.addEventListener("contextmenu", (event) => {
          // A long press opened it already (Android fires both).
          if (Date.now() - pressed < 800 || open()) {
            event.preventDefault();
            event.stopPropagation();
          }
        });
        const stop = () => {
          if (timer) clearTimeout(timer);
          timer = null;
        };
        label.addEventListener(
          "touchstart",
          () => {
            stop();
            timer = setTimeout(() => {
              timer = null;
              if (open()) pressed = Date.now();
            }, 500);
          },
          { passive: true },
        );
        label.addEventListener("touchmove", stop, { passive: true });
        label.addEventListener("touchend", stop);
        label.addEventListener("touchcancel", stop);
        // The tap that ends a long press does not tick the task.
        label.addEventListener(
          "click",
          (event) => {
            if (Date.now() - pressed < 800) {
              event.preventDefault();
              event.stopPropagation();
            }
          },
          true,
        );
      }
      const update = view.update;
      if (update)
        view.update = (node, ...rest) => {
          const kept = update(node, ...rest);
          if (kept) describe(node);
          return kept;
        };
      return view as ReturnType<typeof parent>;
    };
  },
  // Enter at the very start of a task adds an empty task above it; the task
  // itself keeps its date and its carried-over mark (splitting would hand
  // them to the empty line).
  addKeyboardShortcuts() {
    const parent = this.parent?.() || {};
    return {
      ...parent,
      Enter: (props) => {
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        const depth = $from.depth - 1;
        if (
          empty &&
          depth > 0 &&
          $from.parentOffset === 0 &&
          $from.parent.content.size > 0 &&
          $from.node(depth).type.name === this.name &&
          $from.index(depth) === 0
        ) {
          const item = this.type.createAndFill();
          if (item) {
            view.dispatch(state.tr.insert($from.before(depth), item).scrollIntoView());
            return true;
          }
        }
        return parent.Enter ? parent.Enter(props) : false;
      },
      // Ctrl/Cmd+L (#201): a line becomes a task, a task goes to its next
      // state. Taken while editing, so the browser's address bar keeps out.
      "Mod-l": () => {
        if (!this.editor.isEditable) return false;
        cycleTaskStatus(this.editor.state, this.editor.view.dispatch);
        return true;
      },
    };
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      // Only tasks really carried over keep it: a new task made with Enter
      // from a carried one starts without (and without the ↻ badge).
      journalSince: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => element.getAttribute("data-journal-since"),
        renderHTML: (attributes) =>
          attributes.journalSince
            ? { "data-journal-since": attributes.journalSince }
            : {},
      },
      // The day an original was copied on to (#469, lib/task-status.ts
      // continuedOn): the ➔ badge on its box, kept whatever state it gets on
      // its day (#536); removed only from the state menu.
      journalContinued: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => {
          const value = element.getAttribute("data-journal-continued");
          return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
        },
        renderHTML: (attributes) =>
          attributes.journalContinued
            ? { "data-journal-continued": attributes.journalContinued }
            : {},
      },
      // The state a continued task shows on its day (#536, lib/task-status.ts
      // shownStatusOf): stored as cancelled, it keeps its open or in-progress
      // look there, with the ➔ badge. Only beside the marker.
      journalWas: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => {
          const value = element.getAttribute("data-journal-was");
          return element.getAttribute("data-journal-continued") && isContinuedShown(value) ? value : null;
        },
        renderHTML: (attributes) =>
          attributes.journalContinued && isContinuedShown(attributes.journalWas)
            ? { "data-journal-was": attributes.journalWas }
            : {},
      },
      // In progress, cancelled or deferred (lib/task-status.ts); null: open
      // or done as `checked` says. Rendered from the state it gives with
      // `checked`, so an older client's tick never shows two states.
      status: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => {
          const value = element.getAttribute("data-status");
          return isStoredStatus(value) ? value : null;
        },
        renderHTML: (attributes) => statusHtmlAttrs(attributes),
      },
      // An Obsidian symbol Flowplan has no state for ("[?]", "[!]"): the
      // task is open and is written back with it (rendered with `status`).
      symbol: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => {
          const value = element.getAttribute("data-symbol");
          return isTaskSymbol(value) ? value : null;
        },
        renderHTML: () => ({}),
      },
      // Due date of the task (YYYY-MM-DD), shown as a chip in the editor.
      // A new task made with Enter starts without one.
      due: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => {
          const value = element.getAttribute("data-due");
          return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
        },
        renderHTML: (attributes) =>
          attributes.due ? { "data-due": attributes.due } : {},
      },
      // A recurring task's rule (#810, lib/task-repeat.ts), e.g.
      // "weekly/1/d=1": ticked off, the next one follows right after it
      // (lib/task-repeat-plugin.ts). A new task made with Enter starts
      // without one.
      repeat: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => taskRepeatValue(element.getAttribute("data-repeat")),
        renderHTML: (attributes) =>
          attributes.repeat ? { "data-repeat": attributes.repeat } : {},
      },
      // The people the task is given to (#998, lib/task-assignee.ts), shown
      // as avatars next to the due date. A new task made with Enter starts
      // without them.
      assignees: {
        default: null,
        keepOnSplit: false,
        parseHTML: (element) => taskAssigneesValue(parseTaskAssignees(element.getAttribute("data-assignees"))),
        renderHTML: (attributes) => {
          const value = taskAssigneesValue(parseTaskAssignees(attributes.assignees));
          return value ? { "data-assignees": value } : {};
        },
      },
    };
  },
});
// Spoiler text: covered for readers until clicked, lightly marked while
// writing.
export const Spoiler = Mark.create({
  name: "spoiler",
  parseHTML() {
    return [{ tag: "span[data-spoiler]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-spoiler": "" }), 0];
  },
  addKeyboardShortcuts() {
    return { "Mod-Alt-h": () => this.editor.commands.toggleMark(this.name) };
  },
  // Spoilers stay covered while writing too. The paragraph with the caret in
  // a spoiler (or a clicked one in a read-only view) opens its spoilers;
  // leaving covers them again. The mark goes on the block, not around the
  // text, so typing at the end of a spoiler stays inside it.
  addProseMirrorPlugins() {
    const type = this.type;
    type Open = { from: number; to: number } | null;
    const key = new PluginKey<Open>("spoilerReveal");
    const blockAt = (doc: import("@tiptap/pm/model").Node, pos: number): Open => {
      const $pos = doc.resolve(pos);
      if (!getMarkRange($pos, type)) return null;
      if (!$pos.parent.isTextblock || $pos.depth < 1) return null;
      return { from: $pos.before(), to: $pos.after() };
    };
    return [
      new Plugin<Open>({
        key,
        state: {
          init: (): Open => null,
          apply(tr, value: Open, _old, state): Open {
            const clicked = tr.getMeta(key);
            if (clicked !== undefined) return clicked;
            if (tr.selectionSet || tr.docChanged) {
              const here = state.selection.empty
                ? blockAt(state.doc, state.selection.from)
                : null;
              if (here) return here;
              if (tr.selectionSet) return null;
            }
            if (!value) return null;
            const from = tr.mapping.map(value.from, 1),
              to = tr.mapping.map(value.to, -1);
            return to > from ? { from, to } : null;
          },
        },
        props: {
          handleClick(view, pos) {
            view.dispatch(view.state.tr.setMeta(key, blockAt(view.state.doc, pos)));
            return false;
          },
          decorations(state) {
            const open = key.getState(state);
            if (!open) return null;
            try {
              return DecorationSet.create(state.doc, [
                Decoration.node(open.from, open.to, { "data-spoiler-open": "" }),
              ]);
            } catch {
              return null;
            }
          },
        },
      }),
    ];
  },
});
// Indenting paragraphs and headings with Tab / Shift+Tab (lists, tasks,
// tables and code keep their own Tab). Backspace at the start of an indented
// line first moves it back out. A list or task list takes the same indent as
// a whole where its item cannot nest (lib/list-indent.ts).
export { MAX_INDENT };
export const Indent = Extension.create({
  name: "indent",
  // Before the default Backspace; inside lists, tables and code the
  // handlers below step aside so those keep their own Tab.
  priority: 1000,
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading", ...LISTS],
        attributes: {
          indent: {
            default: 0,
            // A list within an item or a cell is a level of its own there
            // (as the plugin below has it in the editor).
            parseHTML: (element) =>
              /^(UL|OL)$/i.test(element.tagName) && element.parentElement?.closest("li, td, th")
                ? 0
                : Math.min(MAX_INDENT, Math.max(0, Number(element.getAttribute("data-indent")) || 0)),
            renderHTML: (attributes) =>
              attributes.indent ? { "data-indent": attributes.indent } : {},
          },
        },
      },
    ];
  },
  // Lists, tasks and tables indent by nesting: a paragraph or a list that
  // ends up inside one (Enter after an indented line, "- " at its start,
  // pasting) drops its own indent, or the item would be indented twice.
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("indentInContainers"),
        appendTransaction: (transactions, _old, state) => {
          // Not on loading or after changes of others (lib/own-edits.ts).
          if (!hasOwnEdit(transactions)) return null;
          // Only where something changed, mapped to the final document.
          const ranges: [number, number][] = [];
          transactions.forEach((t, index) =>
            t.mapping.maps.forEach((map, step) =>
              map.forEach((_a, _b, start, end) => {
                let from = start,
                  to = end;
                for (const later of [...t.mapping.maps.slice(step + 1), ...transactions.slice(index + 1).flatMap((n) => n.mapping.maps)]) {
                  from = later.map(from, -1);
                  to = later.map(to, 1);
                }
                ranges.push([from, to]);
              }),
            ),
          );
          const tr = state.tr;
          const size = state.doc.content.size;
          for (const [from, to] of ranges)
            state.doc.nodesBetween(Math.max(0, from - 1), Math.min(size, to + 1), (node, pos, parent) => {
              const indented = node.isTextblock || LISTS.includes(node.type.name);
              if (indented && node.attrs.indent && parent && NO_INDENT_IN.includes(parent.type.name))
                tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: 0 });
              return !node.isTextblock;
            });
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
  addKeyboardShortcuts() {
    // Caret moves by the browser (arrow keys) reach the editor a moment
    // later; take them over before reading the selection.
    const syncSelection = () =>
      (
        this.editor.view as unknown as { domObserver?: { flush?: () => void } }
      ).domObserver?.flush?.();
    const shift = (by: number) => () => {
      // Read-only text moves nothing: Tab goes on to the next control.
      if (!this.editor.isEditable) return false;
      syncSelection();
      const { state, view } = this.editor;
      const { from, to, $from } = state.selection;
      // Into the toggle right before, out of the one around (#246): indented
      // means inside. One undo step of its own (with the ids the moved
      // blocks may get right after, lib/block-ids-plugin.ts).
      const nested = nestSelection(state, by < 0);
      if (nested) {
        const undo = yUndoPluginKey.getState(state)?.undoManager;
        undo?.stopCapturing();
        view.dispatch(nested.scrollIntoView());
        return true;
      }
      // A list or task item that cannot nest: its whole list moves (and
      // back out first on Shift+Tab, lib/list-indent.ts).
      const list = shiftList(state, by < 0);
      if (list) {
        view.dispatch(list.scrollIntoView());
        return true;
      }
      // Inside lists, tasks, tables and code the other handlers decide.
      for (let d = $from.depth; d > 0; d--)
        if (["listItem", "taskItem", "tableCell", "tableHeader"].includes($from.node(d).type.name))
          return false;
      if ($from.parent.type.name === "codeBlock") return false;
      const tr = state.tr;
      state.doc.nodesBetween(from, to, (node, pos, parent) => {
        // A selection from text into a list moves the list as a block.
        const list = indentableList(node, parent);
        if (!list && node.type.name !== "paragraph" && node.type.name !== "heading") return true;
        const indent = Math.min(MAX_INDENT, Math.max(0, (node.attrs.indent || 0) + by));
        if (indent !== (node.attrs.indent || 0))
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent });
        return false;
      });
      if (tr.docChanged) {
        // Keep the caret where it was (the attribute change would otherwise
        // let it jump to the end of the line).
        tr.setSelection(
          TextSelection.create(tr.doc, tr.mapping.map(from), tr.mapping.map(to)),
        );
        view.dispatch(tr);
      }
      // Tab never leaves the text.
      return true;
    };
    return {
      Tab: shift(1),
      "Shift-Tab": shift(-1),
      Backspace: () => {
        syncSelection();
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        const node = $from.parent;
        if (!empty || $from.parentOffset !== 0 || !node.attrs.indent) return false;
        if (node.type.name !== "paragraph" && node.type.name !== "heading") return false;
        const tr = state.tr.setNodeMarkup($from.before(), undefined, {
          ...node.attrs,
          indent: node.attrs.indent - 1,
        });
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, $from.pos)));
        return true;
      },
    };
  },
});
export const documentExtensions = [
  StarterKit.configure({
    code: false,
    codeBlock: false,
    undoRedo: false,
    link: {
      openOnClick: false,
      HTMLAttributes: { rel: "noopener noreferrer" },
    },
  }),
  SafeCommands,
  FlowCode,
  FlowCodeBlock,
  MermaidBlock,
  DrawioBlock,
  FunctionPlot,
  FlowDiagram,
  MetricBlock,
  QueryBlock,
  // Knowledge-base blocks (#807, lib/page-blocks-node.ts).
  TocBlock,
  SubPagesBlock,
  RecentPagesBlock,
  LibraryNavBlock,
  StatusBadge,
  PageEmbed,
  PluginBlock,
  WorkflowButton,
  PageBreak,
  TaskList,
  FlowTaskItem.configure({ nested: true }),
  ListTidy,
  TabStaysInText,
  BlockReactionAttribute,
  BlockIdAttribute,
  SyncedBlock,
  Suggestion,
  CaptionedTable.configure({ resizable: true }),
  TableRow,
  TableCell,
  TableHeader,
  AnnotatedImage.configure({ allowBase64: false }),
  Highlight.configure({ multicolor: true }),
  // Markdown shortcuts with Android keyboards (#918).
  MarkShortcuts,
  TextColor,
  Superscript,
  Subscript,
  Spoiler,
  Cloze,
  Indent,
  TextAlign.configure({ types: ["heading", "paragraph"] }),
  Callout,
  Toggle,
  MathBlock,
  MathInline,
  LinkedDatabase,
  WhiteboardEmbed,
  DrawBlock,
  Footnote,
  BlockDirectionExtension,
  BlockColorAttribute,
  PlainTextCopy,
];
export const documentSchema = () => getSchema(documentExtensions);
export const Mention = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { userId: { default: "" }, label: { default: "" } };
  },
  parseHTML: () => [
    {
      tag: "span[data-mention]",
      getAttrs: (el) => ({
        userId: (el as HTMLElement).getAttribute("data-mention"),
        // Without the guards of the editor on Android (#916, lib/ime-guard.ts).
        label: (el as HTMLElement).textContent?.replace(/\u200b/g, "").replace(/^@/, ""),
      }),
    },
  ],
  renderHTML: ({ node }) => [
    "span",
    { "data-mention": node.attrs.userId, class: "mention" },
    "@" + node.attrs.label,
  ],
});
// A link to a page, record or block as one chip of the text (#466,
// lib/page-chip.ts): an inline atom that arrows, Shift+arrows, Backspace
// and dragging treat as a whole. Stored as the <a> it always was, marked
// with data-page-link. The editors draw its icon (components/page-link-icons.tsx).
const chipKey = new PluginKey("pageLinkChips");
export const PageLink = Node.create({
  name: PAGE_CHIP,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      href: { default: "", parseHTML: (el) => chipFromElement(el)?.href ?? null, rendered: false },
      title: { default: "", parseHTML: (el) => chipFromElement(el)?.title ?? null, rendered: false },
      // A chip in the text or a card over the full width (#1000).
      display: { default: "chip", parseHTML: (el) => chipDisplay(el.getAttribute("data-display")), rendered: false },
    };
  },
  // Before the link mark's "a[href]": page links with plain text are chips.
  parseHTML: () => [{ tag: "a[href]", priority: 60, getAttrs: (el) => (chipFromElement(el as HTMLElement) ? null : false) }],
  renderHTML: ({ node }) => [
    "a",
    // target and rel as the link mark writes them: read-only views open
    // the page in place (components/link-preview.tsx), exports keep them.
    {
      href: isPageChipHref(node.attrs.href) ? node.attrs.href : "#",
      "data-page-link": "",
      ...(chipDisplay(node.attrs.display) === "card" ? { "data-display": "card" } : {}),
      target: "_blank",
      rel: "noopener noreferrer",
    },
    chipTitle(String(node.attrs.title || "")) || "\u200b",
  ],
  renderText: ({ node }) => shownChipText(node),
  // Its text in textContent and textBetween, as when it was text – what this
  // reader sees of it (lib/shown-text.ts): turned into plain text (a toggle's
  // title, code, a new page's name) a hidden title would be there for all.
  extendNodeSchema: (extension) => (extension.name === PAGE_CHIP ? { leafText: shownChipText } : {}),
  addKeyboardShortcuts() {
    // One press passes the chip (no stop on it as a selected node);
    // Backspace and Delete take it whole.
    const chipAt = (dir: -1 | 1) => {
      const { selection } = this.editor.state;
      if (!(selection instanceof TextSelection) || !selection.empty) return null;
      const $pos = selection.$head;
      const node = dir < 0 ? $pos.nodeBefore : $pos.nodeAfter;
      return node?.type.name === PAGE_CHIP ? { node, pos: dir < 0 ? $pos.pos - node.nodeSize : $pos.pos } : null;
    };
    const pass = (dir: -1 | 1) => () => {
      const { state, view } = this.editor;
      if (state.selection instanceof NodeSelection && state.selection.node.type.name === PAGE_CHIP) {
        view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, dir < 0 ? state.selection.from : state.selection.to)).scrollIntoView());
        return true;
      }
      // In right-to-left text the browser knows which way is which.
      const chip = chipAt(dir);
      if (!chip || directionAt(view, state.selection.head) === "rtl") return false;
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, dir < 0 ? chip.pos : chip.pos + chip.node.nodeSize)).scrollIntoView());
      return true;
    };
    const remove = (dir: -1 | 1) => () => {
      const chip = chipAt(dir);
      if (!chip) return false;
      const { state, view } = this.editor;
      view.dispatch(state.tr.delete(chip.pos, chip.pos + chip.node.nodeSize).scrollIntoView());
      return true;
    };
    return { ArrowLeft: pass(-1), ArrowRight: pass(1), Backspace: remove(-1), Delete: remove(1) };
  },
  addProseMirrorPlugins() {
    // A chip carries no link mark of its own (the toolbar's link over a
    // selection with a chip in it).
    return [
      new Plugin({
        key: chipKey,
        appendTransaction: (transactions, _old, state) => {
          const link = state.schema.marks.link;
          if (!link) return null;
          // Only where a link was added, mapped to the document now.
          const ranges: [number, number][] = [];
          transactions.forEach((tr, i) =>
            tr.steps.forEach((step, j) => {
              if (!(step instanceof AddMarkStep) || step.mark.type !== link) return;
              let from = step.from,
                to = step.to;
              for (let k = j + 1; k < tr.steps.length; k++) ((from = tr.steps[k].getMap().map(from, 1)), (to = tr.steps[k].getMap().map(to, -1)));
              for (const later of transactions.slice(i + 1)) ((from = later.mapping.map(from, 1)), (to = later.mapping.map(to, -1)));
              if (from < to) ranges.push([from, to]);
            }),
          );
          if (!ranges.length) return null;
          const tr = state.tr;
          for (const [from, to] of ranges)
            state.doc.nodesBetween(from, Math.min(to, state.doc.content.size), (node, pos) => {
              if (node.type.name === PAGE_CHIP && link.isInSet(node.marks)) tr.removeMark(pos, pos + node.nodeSize, link);
            });
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});
function directionAt(view: EditorView, pos: number) {
  try {
    const { node } = view.domAtPos(pos);
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
    return el && typeof getComputedStyle === "function" ? getComputedStyle(el).direction : "ltr";
  } catch {
    return "ltr";
  }
}
// The columns block (lib/columns-block.ts).
export { Column, Columns } from "./columns-block";
export const MEDIA_WIDTHS = [25, 50, 75, 100] as const;
function mediaWidth(style: string | null) {
  const value = Number(/(?:^|;)\s*width\s*:\s*(\d+)%/i.exec(style || "")?.[1]);
  return MEDIA_WIDTHS.includes(value as (typeof MEDIA_WIDTHS)[number])
    ? value
    : 100;
}
export const widthStyle = (width: unknown) =>
  MEDIA_WIDTHS.includes(Number(width) as (typeof MEDIA_WIDTHS)[number]) &&
  Number(width) !== 100
    ? { style: `width: ${Number(width)}%` }
    : {};
// data-display on a file card shown at full width (#1000), "pages" on a PDF
// with all its pages (#2001).
const displayAttr = (attrs: Record<string, unknown>) => {
  const display = fileBlockDisplay(attrs.display, attrs.kind);
  return display === "compact" ? {} : { "data-display": display };
};
export const Media = Node.create({
  name: "media",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      src: { default: "" },
      kind: { default: "video" },
      title: { default: "" },
      // Width in percent of the text column (25–100).
      width: {
        default: 100,
        parseHTML: (el: HTMLElement) => mediaWidth(el.getAttribute("style")),
      },
      // A file card (PDF, 3D/CAD, HTML, spreadsheet, Office) at the
      // content's full width or compact (#1000, lib/file-blocks.ts): blocks
      // without it stay compact, new ones start at full width.
      display: {
        default: "compact",
        parseHTML: (el: HTMLElement) => fileBlockDisplay(el.getAttribute("data-display"), el.hasAttribute("data-pdf") ? "pdf" : ""),
      },
    };
  },
  parseHTML: () => [
    // A video clip (lib/clips.ts): a video marked as one; the editor shows
    // it with speeds and its transcript (components/clip-player.tsx).
    {
      tag: "video[data-clip]",
      priority: 60,
      getAttrs: (el) => ({
        src: (el as HTMLElement).getAttribute("src"),
        kind: "clip",
        title: (el as HTMLElement).getAttribute("data-title") || "",
      }),
    },
    {
      tag: "video",
      getAttrs: (el) => ({
        src: (el as HTMLElement).getAttribute("src"),
        kind: "video",
      }),
    },
    {
      tag: "audio",
      getAttrs: (el) => ({
        src: (el as HTMLElement).getAttribute("src"),
        kind: "audio",
      }),
    },
    {
      tag: "iframe",
      getAttrs: (el) => ({
        src: (el as HTMLElement).getAttribute("src"),
        kind: "embed",
      }),
    },
    // A click-to-load embed (#1095, Google Drive and Docs): stored as a card
    // with the original's link, never as a frame (below).
    {
      tag: "div[data-consent-embed]",
      priority: 60,
      getAttrs: (el) => {
        const src = (el as HTMLElement).getAttribute("data-consent-embed") || "";
        return embedProvider(src)?.consent ? { src, kind: "embed", title: (el as HTMLElement).getAttribute("data-title") || "" } : false;
      },
    },
    // A Nextcloud share link (#1274, lib/nextcloud-links.ts): a card with
    // the link; the file is loaded through the server only on request
    // (components/nextcloud-embed.tsx).
    {
      tag: "div[data-nextcloud-embed]",
      priority: 60,
      getAttrs: (el) => {
        const src = (el as HTMLElement).getAttribute("data-nextcloud-embed") || "";
        return storedNextcloudShare(src) ? { src, kind: "nextcloud", title: (el as HTMLElement).getAttribute("data-title") || "" } : false;
      },
    },
    // PDF with a preview of its first page (components/pdf-viewer.tsx).
    {
      tag: "div[data-pdf]",
      priority: 60,
      getAttrs: (el) => ({
        src: (el as HTMLElement).getAttribute("data-pdf"),
        kind: "pdf",
        title: (el as HTMLElement).getAttribute("data-title") || "",
      }),
    },
    // A 3D or CAD file (#384) as a card that opens the 3D viewer
    // (components/model-viewer.tsx). The address comes from the inner link,
    // which publications, shares and archives rewrite like any link.
    {
      tag: "div[data-model]",
      priority: 60,
      getAttrs: (el) => ({
        src: (el as HTMLElement).querySelector("a[href]")?.getAttribute("href") || (el as HTMLElement).getAttribute("data-model"),
        kind: "model",
        title: (el as HTMLElement).getAttribute("data-title") || "",
      }),
    },
    // An HTML file (#398) as a card that opens the sandboxed preview
    // (components/html-viewer.tsx). The address is only in the inner link,
    // which publications, shares and archives rewrite like any link.
    {
      tag: "div[data-html-file]",
      priority: 60,
      getAttrs: (el) => ({
        src: (el as HTMLElement).querySelector("a[href]")?.getAttribute("href") || "",
        kind: "html",
        title: (el as HTMLElement).getAttribute("data-title") || "",
      }),
    },
    // A spreadsheet (#402: .csv, .xlsx, .numbers – an .xls only for download) as a
    // card that opens the read-only table viewer
    // (components/sheet-viewer.tsx); the address in the inner link as above.
    {
      tag: "div[data-sheet-file]",
      priority: 60,
      getAttrs: (el) => ({
        src: (el as HTMLElement).querySelector("a[href]")?.getAttribute("href") || "",
        kind: "sheet",
        title: (el as HTMLElement).getAttribute("data-title") || "",
      }),
    },
    // A presentation or text document (#562: .pptx, .odp, .docx, .odt – a
    // .ppt or .doc only for download) as a card that opens the read-only
    // content preview (components/office-viewer.tsx); the address in the
    // inner link as above.
    {
      tag: "div[data-office-file]",
      priority: 60,
      getAttrs: (el) => ({
        src: (el as HTMLElement).querySelector("a[href]")?.getAttribute("href") || "",
        kind: "office",
        title: (el as HTMLElement).getAttribute("data-title") || "",
      }),
    },
  ],
  renderHTML: ({ node }) => {
    const { src, kind, title } = node.attrs;
    const provider = kind === "embed" ? embedProvider(src || "") : undefined;
    // Click-to-load (#1095): a card with the link; the browser creates the
    // frame only after a click (components/consent-embed.tsx). Exports,
    // print and published pages that do not run it keep the link.
    if (provider?.consent)
      return [
        "div",
        {
          "data-consent-embed": src,
          "data-title": title || "",
          class: "consent-embed",
          ...widthStyle(node.attrs.width),
        },
        ["a", { href: embedOpenUrl(src), rel: "noopener noreferrer" }, title || provider.name],
      ];
    // A Nextcloud embed (#1274): the card with the share link; nothing loads
    // on its own (components/nextcloud-embed.tsx).
    if (kind === "nextcloud" && storedNextcloudShare(src || ""))
      return [
        "div",
        {
          "data-nextcloud-embed": src,
          "data-title": title || "",
          class: "nextcloud-embed",
          ...widthStyle(node.attrs.width),
        },
        ["a", { href: src, rel: "noopener noreferrer" }, title || "Nextcloud"],
      ];
    if (provider)
      return [
        "iframe",
        {
          src,
          title: title || provider.name,
          "data-provider": provider.name.toLowerCase(),
          ...widthStyle(node.attrs.width),
          class: "video-embed",
          allowfullscreen: "true",
          sandbox: "allow-scripts allow-same-origin allow-presentation",
          loading: "lazy",
        },
      ];
    if (
      ["audio", "video"].includes(kind) &&
      /^\/api\/files\/[a-f0-9-]+$/.test(src)
    )
      return [
        kind,
        {
          src,
          controls: "true",
          preload: "metadata",
          class: "media-block",
          ...widthStyle(node.attrs.width),
        },
      ];
    if (kind === "clip" && /^\/api\/files\/[a-f0-9-]+$/.test(src))
      return [
        "video",
        {
          src,
          controls: "true",
          preload: "metadata",
          class: "media-block clip-block",
          "data-clip": "true",
          "data-title": title || "",
          ...widthStyle(node.attrs.width),
        },
      ];
    if (kind === "pdf" && /^\/api\/files\/[a-f0-9-]+$/.test(src))
      return [
        "div",
        {
          "data-pdf": src,
          "data-title": title || "PDF",
          class: "pdf-block",
          ...displayAttr(node.attrs),
          ...widthStyle(node.attrs.width),
        },
        ["a", { href: src }, title || "PDF"],
      ];
    if (kind === "model" && /^\/api\/files\/[a-f0-9-]+$/.test(src))
      return [
        "div",
        {
          "data-model": src,
          "data-title": title || "3D",
          class: "model-block",
          ...displayAttr(node.attrs),
        },
        ["a", { href: src }, title || "3D"],
      ];
    if (kind === "html" && /^\/api\/files\/[a-f0-9-]+$/.test(src))
      return [
        "div",
        {
          "data-html-file": "true",
          "data-title": title || "HTML",
          class: "html-block",
          ...displayAttr(node.attrs),
        },
        ["a", { href: src }, title || "HTML"],
      ];
    if (kind === "sheet" && /^\/api\/files\/[a-f0-9-]+$/.test(src))
      return [
        "div",
        {
          "data-sheet-file": "true",
          "data-title": title || "CSV",
          class: "sheet-block",
          ...displayAttr(node.attrs),
        },
        ["a", { href: src }, title || "CSV"],
      ];
    if (kind === "office" && /^\/api\/files\/[a-f0-9-]+$/.test(src))
      return [
        "div",
        {
          "data-office-file": "true",
          "data-title": title || "Office",
          class: "office-block",
          ...displayAttr(node.attrs),
        },
        ["a", { href: src }, title || "Office"],
      ];
    return ["p", {}, "Medium nicht verfügbar"];
  },
});
// Preview card for any web page (title, provider, description, image).
const httpsOnly = (value: string | null) =>
  value && /^https:\/\//i.test(value) ? value : "";
export const LinkCard = Node.create({
  name: "linkCard",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      url: { default: "" },
      title: { default: "" },
      provider: { default: "" },
      description: { default: "" },
      image: { default: "" },
    };
  },
  parseHTML: () => [
    {
      tag: "div[data-link-card]",
      getAttrs: (element) => {
        const el = element as HTMLElement;
        const url = httpsOnly(el.getAttribute("data-link-card"));
        if (!url) return false;
        return {
          url,
          title: el.getAttribute("data-link-title") || "",
          provider: el.getAttribute("data-link-provider") || "",
          description: el.getAttribute("data-link-description") || "",
          image: httpsOnly(el.getAttribute("data-link-image")),
        };
      },
    },
  ],
  renderHTML: ({ node }) => {
    const { url, title, provider, description, image } = node.attrs;
    const safe = httpsOnly(url);
    const picture = httpsOnly(image);
    return [
      "div",
      {
        class: "link-card",
        "data-link-card": safe,
        "data-link-title": title,
        "data-link-provider": provider,
        "data-link-description": description,
        "data-link-image": picture,
      },
      [
        "a",
        { href: safe, target: "_blank", rel: "noopener noreferrer" },
        [
          "span",
          { class: "link-card-text" },
          ["strong", {}, title || safe],
          ...(description ? [["span", {}, description]] : []),
          ["small", {}, provider],
        ],
        ...(picture ? [["img", { src: picture, alt: "" }]] : []),
      ],
    ];
  },
});
// A mail from the mail client (docs/specs/mail.md "Mail cards",
// lib/mail-card.ts): subject, sender, date and an excerpt only if the
// person inserting it chose one, plus a reference of hashes. The editor
// draws it with a note and opens the mail for who has the mailbox
// (components/mail-card-view.ts).
export const MailCard = Node.create({
  name: "mailCard",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      account: { default: "" },
      folder: { default: "" },
      message: { default: "" },
      uid: { default: 0 },
      subject: { default: "" },
      from: { default: "" },
      date: { default: "" },
      excerpt: { default: "" },
    };
  },
  parseHTML: () => [
    {
      tag: "div[data-mail-card]",
      getAttrs: (element) => mailCardFromElement(element as HTMLElement) ?? false,
    },
  ],
  renderHTML: ({ node }) => {
    const attrs = mailCardAttrs(node.attrs);
    if (!attrs) return ["p", {}, String(node.attrs.subject || "Mail")];
    const meta = [attrs.from, mailCardDate(attrs.date)].filter(Boolean).join(" · ");
    return [
      "div",
      { class: "mail-card", ...mailCardDataAttributes(attrs) },
      ["strong", {}, attrs.subject || "Mail"],
      ["span", {}, meta],
      ...(attrs.excerpt ? [["p", {}, attrs.excerpt]] : []),
    ];
  },
});
// Tags in the text (#984, lib/tag-mention.ts).
documentExtensions.push(Mention, PageLink, TagMention, Columns, Column, Tabs, Tab, Media, LinkCard, MailCard, Citation, Bibliography, ...meetingExtensions);
// A date in the text (#983, lib/date-chip-node.ts).
documentExtensions.push(DateChip);
// A record's property in the text (#1885, lib/record-value-node.ts).
documentExtensions.push(RecordValue);
