// The tabs block (#272): tabs with a title each and any blocks inside, like
// Obsidian's Tabs plugin. Stored, exported, printed and published as all
// tabs one after another, each with its title as a heading:
//
//   <div data-tabs="true" class="editor-tabs" data-block-id="…">
//     <section data-tab="true" class="editor-tab">
//       <h4 class="editor-tab-title">Title</h4>   (icon, colour: lib/tab-look.ts)
//       <div data-tab-body="true" class="editor-tab-body">…blocks…</div>
//     </section>
//   </div>
//
// In the editor a node view of its own shows one tab at a time with a tab
// strip above (lib/tabs-view.ts); which tab is shown is not part of the
// document. Markdown: the Tabs plugin's code block (lib/markdown.ts,
// lib/markdown-html.ts).
import { Node, mergeAttributes, getAttributesFromExtensions, getRenderedAttributes } from "@tiptap/core";
import { tabTitle } from "./tabs-commands";
import { tabColor, tabIcon } from "./tab-look";
import { tabNodeView, tabsBlocksPlugin, tabsNodeView, type TabIconOptions, type TabsViewOptions } from "./tabs-view";

// The title of a <section data-tab>: its title heading.
const headingOf = (el: HTMLElement) => el.querySelector(":scope > .editor-tab-title") || el.querySelector(":scope > :is(h1, h2, h3, h4, h5, h6)");
export const tabTitleOf = (el: HTMLElement) => tabTitle(headingOf(el)?.textContent ?? "");

// `storageKey`: where the editor remembers the tab shown on this device
// (lib/tabs-memory.ts); none on the server and in other editors.
export const Tabs = Node.create<{ storageKey: string | null } & TabsViewOptions>({
  name: "tabs",
  group: "block",
  content: "tab+",
  defining: true,
  // ⌫ in the text after it selects the whole block, like after a table;
  // without this the text became a further, untitled tab.
  isolating: true,
  addOptions() {
    return { storageKey: null, onTabDeleted: null, drawIcon: null, dropIcon: null };
  },
  parseHTML: () => [{ tag: "div[data-tabs]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-tabs": "true", class: "editor-tabs" }), 0],
  addNodeView() {
    return (props) => {
      const attributes = getAttributesFromExtensions(props.editor.extensionManager.extensions);
      return tabsNodeView({
        ...props,
        attributesOf: (node) => getRenderedAttributes(node, attributes),
        options: this.options,
      });
    };
  },
  addProseMirrorPlugins() {
    return [tabsBlocksPlugin({ storageKey: this.options.storageKey })];
  },
});

export const Tab = Node.create<TabIconOptions>({
  name: "tab",
  content: "block+",
  defining: true,
  isolating: true,
  addOptions() {
    return { drawIcon: null, dropIcon: null };
  },
  addAttributes() {
    return {
      title: {
        default: "",
        parseHTML: (el) => tabTitleOf(el),
        rendered: false,
      },
      // Its look (#1954, lib/tab-look.ts), on the title's heading.
      icon: {
        default: null,
        parseHTML: (el) => tabIcon(headingOf(el)?.getAttribute("data-tab-icon")),
        rendered: false,
      },
      color: {
        default: null,
        parseHTML: (el) => tabColor(headingOf(el)?.getAttribute("data-block-color")),
        rendered: false,
      },
    };
  },
  parseHTML: () => [
    {
      tag: "section[data-tab]",
      contentElement: (dom: HTMLElement) => dom.querySelector<HTMLElement>(":scope > [data-tab-body]") || dom,
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => {
    const icon = tabIcon(node.attrs.icon),
      color = tabColor(node.attrs.color);
    return [
      "section",
      mergeAttributes(HTMLAttributes, { "data-tab": "true", class: "editor-tab" }),
      ["h4", { class: "editor-tab-title", ...(color ? { "data-block-color": color } : {}), ...(icon ? { "data-tab-icon": icon } : {}) }, tabTitle(node.attrs.title)],
      ["div", { "data-tab-body": "true", class: "editor-tab-body" }, 0],
    ];
  },
  // The library symbol in front of the title, for print (the strip shows it
  // on screen); without a way to draw it the plain rendering is enough.
  addNodeView() {
    const { drawIcon, dropIcon } = this.options;
    return drawIcon ? ({ node }) => tabNodeView(node, { drawIcon, dropIcon }) : null;
  },
});
