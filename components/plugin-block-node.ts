// A block of a block extension (components/plugin-block.ts) as the editor's
// block: pages to read show the same frame without the editor.
import { newBlockId, validBlockId } from "@/lib/block-ids";
import { PluginBlock } from "@/lib/plugin-node";
import { onEditableChange } from "./editor-editable";
import { mountPluginBlock } from "./plugin-block";

// The editor's node view: changes from the frame become attribute updates.
export const PluginBlockView = PluginBlock.extend<{ pageId: string; rowId?: string; title: () => string }>({
  addOptions() {
    return { pageId: "", title: () => "" };
  },
  addNodeView() {
    const { pageId, rowId, title } = this.options;
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement("div");
      dom.contentEditable = "false";
      dom.dataset.plugin = node.attrs.pluginId;
      const mount = () =>
        mountPluginBlock(dom, {
          pluginId: current.attrs.pluginId,
          blockType: current.attrs.blockType,
          label: current.attrs.label,
          data: current.attrs.data,
          bindings: current.attrs.bindings,
          version: current.attrs.version,
          editable: editor.isEditable,
          pageId,
          rowId,
          blockId: (assign) => {
            const own = validBlockId(current.attrs.blockId);
            if (own || !assign) return own || "";
            const pos = typeof getPos === "function" ? getPos() : undefined;
            if (typeof pos !== "number" || !editor.isEditable || editor.state.doc.nodeAt(pos)?.type.name !== "pluginBlock") return "";
            const id = newBlockId();
            editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "blockId", id).setMeta("addToHistory", false));
            return id;
          },
          title,
          block: () => current.attrs.blockId,
          selection: () => {
            const { from, to } = editor.state.selection;
            return editor.state.doc.textBetween(from, to, " ").slice(0, 5000);
          },
          onData: (data, text) => {
            const pos = typeof getPos === "function" ? getPos() : undefined;
            if (typeof pos !== "number" || !editor.isEditable) return;
            const at = editor.state.doc.nodeAt(pos);
            if (at?.type.name !== "pluginBlock") return;
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, data, text }));
          },
          onBindings: (bindings) => {
            const pos = typeof getPos === "function" ? getPos() : undefined;
            if (typeof pos !== "number" || !editor.isEditable) return;
            const at = editor.state.doc.nodeAt(pos);
            if (at?.type.name !== "pluginBlock") return;
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, bindings }));
          },
          onVersion: (version) => {
            const pos = typeof getPos === "function" ? getPos() : undefined;
            if (typeof pos !== "number" || !editor.isEditable) return;
            const at = editor.state.doc.nodeAt(pos);
            if (at?.type.name !== "pluginBlock") return;
            // The same choice again: no change to the document, the block starts again.
            if (at.attrs.version === version) {
              handle.destroy();
              handle = mount();
            } else editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, version }));
          },
        });
      let handle = mount();
      // Reading mode on or off: the block starts again, read-only or not (issue #67).
      const unsubscribe = onEditableChange(editor, () => {
        handle.destroy();
        handle = mount();
      });
      return {
        dom,
        update(next) {
          if (next.type !== current.type || next.attrs.pluginId !== current.attrs.pluginId || next.attrs.blockType !== current.attrs.blockType)
            return false;
          if (next.attrs.data !== current.attrs.data) handle.update(next.attrs.data);
          // Bindings changed elsewhere (another editor, undo): the block starts again.
          const rebind = next.attrs.bindings !== current.attrs.bindings || next.attrs.version !== current.attrs.version;
          current = next;
          if (rebind) {
            handle.destroy();
            handle = mount();
          }
          return true;
        },
        destroy: () => {
          unsubscribe();
          handle.destroy();
        },
        ignoreMutation: () => true,
        stopEvent: (event) => !(event.type === "dragstart" && (event.target as HTMLElement)?.dataset?.dragHandle !== undefined),
      };
    };
  },
});
