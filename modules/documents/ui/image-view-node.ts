"use client";
// Images with a view (#804: cropped, turned, mirrored; modules/shared/image-view.ts) in
// the editor: their own node view – a box with the shown aspect around the
// image (modules/files/image-view-dom.ts). The resize handles size the box, so the
// width kept is the shown one. Images without a view keep Tiptap's view;
// a view added or taken away draws the image anew.
import { ResizableNodeView, getRenderedAttributes, mergeAttributes, type NodeViewRenderer } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { isPlainView, viewOf } from "@/modules/shared/image-view";
import { showView } from "@/modules/files/image-view-dom";
import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";

type Resize = { directions?: import("@tiptap/core").ResizableNodeViewDirection[]; minWidth?: number; minHeight?: number } | false;
const hasView = (node: PMNode) => !isPlainView(viewOf(node.attrs));
// What draws the box anew rather than updating it in place.
const GEOMETRY = ["src", "crop", "rotate", "flip", "width", "height"] as const;
const sameGeometry = (a: PMNode, b: PMNode) => GEOMETRY.every((key) => a.attrs[key] === b.attrs[key]);
const size = (value: number | string | null | undefined) => (Number(value) > 0 ? Number(value) : undefined);

// Images of a document load when they come near the screen and decode off
// the main thread: a long document no longer fetches every picture while it
// opens. Given as the image extension's own attributes (modules/screens/ui/editor.tsx):
// the views set them before the source and keep them through updates (an
// attribute set by a view itself and dropped on its update would make
// ProseMirror read the node again).
export const LAZY_IMAGE = { loading: "lazy", decoding: "async" } as const;

// Chooses the view: `plain` for images as they are, the box for the others.
export function viewedImageNodeViews(plain: NodeViewRenderer, viewed: NodeViewRenderer): NodeViewRenderer {
  return (props) => {
    const withView = hasView(props.node);
    const view = (withView ? viewed : plain)(props);
    const update = view.update?.bind(view);
    view.update = (node, decorations, inner) => {
      if (node.type !== props.node.type || hasView(node) !== withView) return false;
      return update ? update(node, decorations, inner) : false;
    };
    return view;
  };
}

// The box view; with `resize` the editor's handles (as Tiptap's image).
export function viewedImageNodeView(resize: Resize, extraAttributes: Record<string, JsonValue | undefined> = {}): NodeViewRenderer {
  return ({ node, getPos, HTMLAttributes, editor }) => {
    const img = document.createElement("img");
    img.draggable = false;
    const box = document.createElement("span");
    let shown: Record<string, JsonValue | undefined> = {};
    const attributes = (attrs: Record<string, JsonValue | undefined>) => {
      const next = mergeAttributes(extraAttributes, attrs);
      for (const key of Object.keys(shown)) if (!(key in next)) img.removeAttribute(key);
      for (const [key, value] of Object.entries(next)) {
        if (key === "src" || key === "width" || key === "height" || value === null || value === undefined) continue;
        img.setAttribute(key, String(value));
      }
      const src = z.string().safeParse(next.src).data;
      if (src !== undefined && img.getAttribute("src") !== src) img.src = src;
      // The alignment acts on the box.
      const align = next["data-align"];
      if (align) box.setAttribute("data-align", String(align));
      else box.removeAttribute("data-align");
      shown = next;
    };
    attributes(HTMLAttributes);
    const width = size(node.attrs.width),
      height = size(node.attrs.height);
    if (width) box.style.setProperty("--fp-view-width", `${width}px`);
    const hide = showView(box, img, viewOf(node.attrs), { width, height });
    let current = node;
    const renderedAttributes = (updated: PMNode) =>
      getRenderedAttributes(updated, editor.extensionManager.attributes.filter((attribute) => attribute.type === updated.type.name));
    const onUpdate = (updated: PMNode) => {
      if (updated.type !== current.type || !sameGeometry(updated, current)) return false;
      current = updated;
      attributes(renderedAttributes(updated));
      return true;
    };
    if (!resize) {
      // Read-only: the frame of the read-only images (placeholder styles).
      const frame = document.createElement("span");
      frame.className = "fp-image-frame";
      frame.append(box);
      box.append(img);
      return { dom: frame, update: () => false, ignoreMutation: () => true, destroy: hide };
    }
    box.append(img);
    const view = new ResizableNodeView({
      element: box,
      editor,
      node,
      getPos,
      onResize: (w, h) => {
        box.style.width = `${w}px`;
        box.style.height = `${h}px`;
      },
      onCommit: (w, h) => {
        const pos = getPos();
        if (pos === undefined) return;
        editor.chain().setNodeSelection(pos).updateAttributes(node.type.name, { width: Math.round(w), height: Math.round(h) }).run();
      },
      onUpdate,
      options: {
        directions: resize.directions,
        min: { width: resize.minWidth ?? 8, height: resize.minHeight ?? 8 },
        preserveAspectRatio: true,
      },
    });
    const destroy = view.destroy.bind(view);
    view.destroy = () => {
      hide();
      destroy();
    };
    return view;
  };
}
