"use client";
// Images with a view (#804: cropped, turned, mirrored; lib/image-view.ts) in
// the editor: their own node view – a box with the shown aspect around the
// image (lib/image-view-dom.ts). The resize handles size the box, so the
// width kept is the shown one. Images without a view keep Tiptap's view;
// a view added or taken away draws the image anew.
import { ResizableNodeView, getRenderedAttributes, mergeAttributes, type NodeViewRenderer } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { isPlainView, viewOf } from "@/lib/image-view";
import { showView } from "@/lib/image-view-dom";

type Resize = { directions?: ("left" | "right" | "bottom-left" | "bottom-right")[]; minWidth?: number; minHeight?: number } | false;
const hasView = (node: PMNode) => !isPlainView(viewOf(node.attrs));
// What draws the box anew rather than updating it in place.
const GEOMETRY = ["src", "crop", "rotate", "flip", "width", "height"] as const;
const sameGeometry = (a: PMNode, b: PMNode) => GEOMETRY.every((key) => a.attrs[key] === b.attrs[key]);
const size = (value: unknown) => (typeof value === "number" && value > 0 ? value : Number(value) > 0 ? Number(value) : undefined);

// Images of a document load when they come near the screen and decode off
// the main thread: a long document with many pictures no longer fetches
// every one of them while it opens. Given before the view sets the source
// (the views set the other attributes first), kept through updates (they
// drop attributes the node does not render).
export const LAZY_IMAGE = { loading: "lazy", decoding: "async" } as const;
export function lazyImages(render: NodeViewRenderer): NodeViewRenderer {
  return (props) => {
    const view = render({ ...props, HTMLAttributes: { ...LAZY_IMAGE, ...props.HTMLAttributes } });
    const dom = view.dom as HTMLElement;
    const img = dom instanceof HTMLImageElement ? dom : dom.querySelector?.("img");
    const update = view.update?.bind(view);
    if (img && update)
      view.update = (node, decorations, inner) => {
        const ok = update(node, decorations, inner);
        for (const [name, value] of Object.entries(LAZY_IMAGE)) if (!img.hasAttribute(name)) img.setAttribute(name, value);
        return ok;
      };
    return view;
  };
}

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
export function viewedImageNodeView(resize: Resize, extraAttributes: Record<string, unknown> = {}): NodeViewRenderer {
  return ({ node, getPos, HTMLAttributes, editor }) => {
    const img = document.createElement("img");
    img.draggable = false;
    const box = document.createElement("span");
    let shown: Record<string, unknown> = {};
    const attributes = (attrs: Record<string, unknown>) => {
      const next = mergeAttributes(extraAttributes, attrs);
      for (const key of Object.keys(shown)) if (!(key in next)) img.removeAttribute(key);
      for (const [key, value] of Object.entries(next)) {
        if (key === "src" || key === "width" || key === "height" || value === null || value === undefined) continue;
        img.setAttribute(key, String(value));
      }
      if (img.getAttribute("src") !== next.src && typeof next.src === "string") img.src = next.src;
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
