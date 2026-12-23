import { Node } from "@tiptap/core";
import { z } from "zod";
import { blockText, storedBlockData } from "@/modules/shared/plugin-protocol";
import { storedBindings } from "@/modules/shared/flowlet-manifest";
import { blockIdOf } from "./block-ids";
// A block of a block extension (modules/marketplace/plugins.ts). The stored HTML names the
// plugin and block type, keeps the plugin's data (JSON, at most 64 KB) and
// the plain text it handed over for search and exports; the frame is drawn
// by modules/editor-kit/ui/plugin-block.ts.
const PLACEHOLDER = "Erweiterung";
const versionHash = z.string().regex(/^[0-9a-f]{64}$/);
const storedVersion = (value: Parameters<typeof versionHash.safeParse>[0]) => versionHash.safeParse(value).data ?? "";
export const PluginBlock = Node.create({
  name: "pluginBlock",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      pluginId: { default: "" },
      blockType: { default: "" },
      label: { default: "" },
      data: { default: "null" },
      text: { default: "" },
      // A Flowlet's bindings (#1318, modules/shared/flowlet-manifest.ts): per data
      // source the database, its view and the mapped properties.
      bindings: { default: "" },
      // The version of a Flowlet this block stays on (SHA-256); empty: the
      // active one (modules/editor-kit/ui/plugin-block.ts, modules/flowlets/flowlets.ts runningVersion).
      version: { default: "" },
    };
  },
  parseHTML: () => [
    {
      tag: "div[data-plugin]",
      getAttrs: (element) => {
        const el = element;
        const pluginId = el.getAttribute("data-plugin") || "";
        if (!/^[0-9a-f-]{36}$/i.test(pluginId)) return false;
        const label = (el.getAttribute("data-plugin-label") || "").slice(0, 60);
        const text = blockText(el.textContent || "");
        return {
          pluginId,
          blockType: (el.getAttribute("data-plugin-type") || "").slice(0, 40),
          label,
          data: storedBlockData(el.getAttribute("data-plugin-data")),
          bindings: storedBindings(el.getAttribute("data-plugin-bindings")),
          version: storedVersion(el.getAttribute("data-plugin-version")),
          // Without text of its own the label stands in (see renderHTML).
          text: text === label || text === PLACEHOLDER ? "" : text,
        };
      },
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    "div",
    {
      // Its still picture is found by it (modules/flowlets/flowlet-snapshots.ts).
      ...blockIdOf(HTMLAttributes),
      "data-plugin": node.attrs.pluginId,
      "data-plugin-type": node.attrs.blockType,
      "data-plugin-label": node.attrs.label,
      "data-plugin-data": storedBlockData(node.attrs.data),
      ...(!!storedBindings(node.attrs.bindings) && { "data-plugin-bindings": storedBindings(node.attrs.bindings) }),
      ...(!!storedVersion(node.attrs.version) && { "data-plugin-version": storedVersion(node.attrs.version) }),
      class: "plugin-block",
    },
    // The searchable text (modules/search/search-index.ts reads the document's text).
    blockText(node.attrs.text) || node.attrs.label || PLACEHOLDER,
  ],
});
