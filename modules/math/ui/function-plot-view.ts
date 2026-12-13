// The function graph in the editor: drawn and edited in place; changes are
// saved to the block a moment after typing stops.
import { z } from "zod";
import { FunctionPlot } from "@/modules/document-model/function-plot-node";
import { parsePlot, plotJson, type PlotConfig } from "@/modules/math/plot-config";
import { onEditableChange, nodeViewStopsEvent } from "@/modules/editor-kit/ui/editor-editable";

export const FunctionPlotView = FunctionPlot.extend({
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement("div");
      dom.className = "function-plot";
      dom.contentEditable = "false";
      let handle: { update: (c: PlotConfig) => void; destroy: () => void } | null = null;
      let saved = z.string().safeParse(node.attrs.plot).data;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const save = (json: string) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const pos = getPos();
          if (pos === undefined || !editor.isEditable) return;
          const at = editor.state.doc.nodeAt(pos);
          if (at?.type.name !== "functionPlot" || at.attrs.plot === json) return;
          saved = json;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...at.attrs, plot: json }));
        }, 400);
      };
      let destroyed = false;
      const mount = () => {
        import("@/modules/math/function-plot").then(({ mountPlot }) => {
          if (destroyed) return;
          handle?.destroy();
          handle = mountPlot(dom, parsePlot(current.attrs.plot), {
            editable: editor.isEditable,
            onChange: (config) => save(plotJson(config)),
          });
        }).catch(console.error);
      };
      mount();
      // Reading mode on or off: the inputs come and go (issue #67).
      const unsubscribe = onEditableChange(editor, mount);
      return {
        dom,
        update(next) {
          if (next.type !== current.type) return false;
          const outside = next.attrs.plot !== current.attrs.plot && next.attrs.plot !== saved;
          current = next;
          if (outside) handle?.update(parsePlot(next.attrs.plot));
          return true;
        },
        destroy() {
          destroyed = true;
          unsubscribe();
          clearTimeout(timer);
          handle?.destroy();
        },
        ignoreMutation: () => true,
        // Inputs, buttons and dragging belong to the graph, not the editor.
        stopEvent: nodeViewStopsEvent,
      };
    };
  },
});
