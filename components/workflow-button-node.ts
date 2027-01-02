// The workflow button (components/workflow-button.ts) as the editor's block.
import { WorkflowButton } from "@/lib/workflow-button-node";
import { onEditableChange } from "./editor-editable";
import { mountWorkflowButton } from "./workflow-button";

// The editor's node view: choosing a workflow becomes the node's attributes.
export const WorkflowButtonView = WorkflowButton.extend<{ pageId: string; workspaceId: () => string }>({
  addOptions() {
    return { pageId: "", workspaceId: () => "" };
  },
  addNodeView() {
    const { pageId, workspaceId } = this.options;
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement("div");
      dom.className = "workflow-button-block";
      dom.contentEditable = "false";
      const mount = () =>
        mountWorkflowButton(dom, {
          workflow: current.attrs.workflow,
          label: current.attrs.label,
          hostPageId: pageId,
          workspaceId,
          editable: editor.isEditable,
          onConfigure: (attrs) => {
            const pos = typeof getPos === "function" ? getPos() : undefined;
            if (typeof pos !== "number" || !editor.isEditable) return;
            editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...attrs }));
          },
        });
      let handle = mount();
      const unsubscribe = onEditableChange(editor, () => {
        handle.destroy();
        handle = mount();
      });
      return {
        dom,
        update(next) {
          if (next.type !== current.type) return false;
          const changed = next.attrs.workflow !== current.attrs.workflow || next.attrs.label !== current.attrs.label;
          current = next;
          if (changed) {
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
