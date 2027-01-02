"use client";
// The tools of an image in a document (#240), as in Notion: pointing at an
// image (on touch screens: tapping it, which selects it) shows a small bar
// in its top right corner – comment, caption, replace, download, full
// screen (expand, #1046), "Markieren" (#404: visible, as it is how a pen writes on a
// worksheet; also double click and in "…") and "…" with alignment, marking up, copying the image or a link to
// it, the masks of a flashcard (image occlusion, in records' documents), and
// deleting, and
// "Mit KI auswerten" (#1536, components/ai-picture-document.tsx). It replaces the "Add caption" button under the image
// (#241) and the image buttons of the formatting toolbar, so they stay
// reachable with the toolbar hidden (#235). The resize handles stay.
import { heldNode, holdNode, type HeldNode } from "@/lib/held-position";
import { useEffect, useReducer, useRef, useState } from "react";
import { loadView } from "./load-view";
import dynamic from "next/dynamic";
import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsOut,
  ChatCircle,
  CopySimple,
  Crop,
  DotsThree,
  DownloadSimple,
  FlipHorizontal,
  FlipVertical,
  ImageSquare,
  LinkSimple,
  PencilSimpleLine,
  SelectionBackground,
  Sparkle,
  TextAa,
  TextAlignCenter,
  TextAlignLeft,
  TextAlignRight,
  Trash,
} from "@phosphor-icons/react";
import { useT } from "./i18n";
import { useToolbarKeys } from "./toolbar-keys";
import { BlockMenu, type BlockMenuClose, type BlockMenuItem } from "./block-menu";
import { editCaption } from "./block-captions-view";
import { imageAlign } from "@/lib/document-schema";
import { expandableImage, requestExpand } from "@/lib/expand-items";
import { flipView, isPlainView, orientedSize, PLAIN_VIEW, rotateView, viewAspect, viewAttrs, viewOf, type ImageView } from "@/lib/image-view";

// Cropping (#804): loaded when opened.
const ImageCropDialog = dynamic(() => loadView(() => import("./image-crop").then((m) => m.ImageCropDialog)), { ssr: false });

type Shown = { pos: number; src: string; alt: string };
// From this width of the image on, "Markieren" is spelled out in its bar.
const MARKUP_LABEL_MIN = 350;

// The image node a DOM element belongs to, with its position.
function imageAtDom(editor: Editor, element: Element): Shown | null {
  const container = element.closest("[data-resize-container]") || element.closest("img");
  if (!container || !editor.view.dom.contains(container)) return null;
  let pos: number;
  try {
    pos = editor.view.posAtDOM(container, 0);
  } catch {
    return null;
  }
  for (const at of [pos, pos - 1]) {
    const node = at >= 0 ? editor.state.doc.nodeAt(at) : null;
    if (node?.type.name === "image") return { pos: at, src: String(node.attrs.src || ""), alt: String(node.attrs.alt || "") };
  }
  return null;
}
// What shows the image: its box when it is cropped or turned (#804).
function imageElement(editor: Editor, pos: number): HTMLElement | null {
  const dom = editor.view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) return null;
  return dom.matches("img") ? dom : dom.querySelector(".fp-view") || dom.querySelector("img");
}
// A new view of the image (#804) with the size it takes: the width shown
// stays (after a quarter turn the height shown becomes the width, so the
// picture keeps its size), the height follows the picture.
export function setImageView(editor: Editor, pos: number, view: ImageView) {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== "image") return;
  const shown = imageElement(editor, pos);
  const img = shown?.matches("img") ? (shown as HTMLImageElement) : shown?.querySelector("img");
  const box = shown?.getBoundingClientRect();
  const before = viewOf(node.attrs);
  let width = Number(node.attrs.width) || Math.round(box?.width || 0) || null;
  const quarter = (before.rotate % 180 !== 0) !== (view.rotate % 180 !== 0);
  if (quarter && box?.height) width = Math.round(Math.min(box.height, (editor.view.dom as HTMLElement).clientWidth || box.height));
  const natural = img && img.naturalWidth > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null;
  let height: number | null = null;
  if (width && natural) height = Math.round(width / viewAspect(natural.width, natural.height, view));
  else if (natural && !isPlainView(view)) {
    // Never sized: as wide as the cut picture.
    const o = orientedSize(natural.width, natural.height, view.rotate);
    width = Math.round(o.width * (view.crop?.w ?? 1));
    height = Math.round(width / viewAspect(natural.width, natural.height, view));
  }
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...viewAttrs(view), width, height }));
}
// A file name for the download: the alt text when it is one, else the address's.
function fileName(image: Shown) {
  if (/\.[a-z0-9]{2,5}$/i.test(image.alt)) return image.alt;
  try {
    return decodeURIComponent(new URL(image.src, location.href).pathname.split("/").pop() || "") || "image";
  } catch {
    return "image";
  }
}

export function ImageTools({
  editor,
  editable,
  onReplace,
  onAnnotate,
  onCopyImage,
  onCopyLink,
  onOcclusion,
  occlusionOffered,
  onAi,
  comments = true,
}: {
  editor: Editor;
  editable: boolean;
  // "Kommentieren": off while comments are hidden (#794).
  comments?: boolean;
  onReplace: (pos: number, file: File) => void;
  onAnnotate: (pos: number) => void;
  onCopyImage: (pos: number) => void;
  onCopyLink: (pos: number) => void;
  // Flashcards: the image occlusion masks (where offered).
  onOcclusion?: (pos: number) => void;
  occlusionOffered?: (pos: number) => boolean;
  // "Mit KI auswerten" (#1536): where pictures may go to the AI.
  onAi?: (pos: number) => void;
}) {
  const t = useT();
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  const layer = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<Shown | null>(null);
  const [menu, setMenu] = useState<{ image: HeldNode | null; anchor: DOMRect; button: HTMLElement; kind?: "rotate" } | null>(null);
  const [cropping, setCropping] = useState<{ image: HeldNode | null; src: string; view: ImageView } | null>(null);
  // Whether the bar shown is narrow (crop and rotate then live in "…").
  const narrowMenu = useRef(false);
  const startCrop = (pos: number) => {
    const current = editor.state.doc.nodeAt(pos);
    if (current?.type.name === "image" && current.attrs.src) setCropping({ image: holdNode(editor.state, pos), src: String(current.attrs.src), view: viewOf(current.attrs) });
  };
  const annotating = useRef(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  // The last touch began outside the tools: a tap on a picture's top brings
  // them up under the finger, and its click then lands on one of them.
  const tapBeside = useRef(false);
  useEffect(() => {
    // At most once a frame (#546), with the element last moved over.
    let moveFrame = 0;
    let moved: Element | null = null;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      moved = event.target as Element | null;
      if (!moveFrame) moveFrame = requestAnimationFrame(hover);
    };
    const hover = () => {
      moveFrame = 0;
      const target = moved;
      moved = null;
      if (!target || editor.isDestroyed || layer.current?.contains(target)) return;
      const image = target.closest?.("[data-resize-container], img") ? imageAtDom(editor, target) : null;
      setHovered((prev) => (image ? (prev?.pos === image.pos && prev.src === image.src ? prev : image) : null));
    };
    // A tap: the image tapped keeps its tools (the selection on it can
    // change when the keyboard comes up); a tap elsewhere ends them.
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      tapBeside.current = event.pointerType === "touch" && !!target && !layer.current?.contains(target);
      if (event.pointerType !== "touch" || editor.isDestroyed) return;
      if (!target || layer.current?.contains(target) || target.closest?.(".block-menu-sheet, .image-viewer")) return;
      const image = target.closest?.("[data-resize-container], img") ? imageAtDom(editor, target) : null;
      setHovered(image);
    };
    document.addEventListener("pointerdown", onDown, true);
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(redraw);
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("scroll", later, true);
    window.addEventListener("resize", later);
    editor.on("transaction", later);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(moveFrame);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", later, true);
      window.removeEventListener("resize", later);
      editor.off("transaction", later);
    };
  }, [editor]);

  // The image pointed at, else the selected one (a tap on a phone, the
  // keyboard), else the one whose menu is open.
  const selection = editor.state.selection;
  const selected: Shown | null =
    selection instanceof NodeSelection && selection.node.type.name === "image"
      ? { pos: selection.from, src: String(selection.node.attrs.src || ""), alt: String(selection.node.attrs.alt || "") }
      : null;
  const menuPos = (menu && heldNode(editor.state, menu.image)) ?? -1;
  const menuImage = menuPos >= 0 ? editor.state.doc.nodeAt(menuPos) : null;
  const shown: Shown | null =
    (menu && menuImage?.type.name === "image" ? { pos: menuPos, src: String(menuImage.attrs.src || ""), alt: String(menuImage.attrs.alt || "") } : null) ||
    (hovered && editor.state.doc.nodeAt(hovered.pos)?.type.name === "image" ? hovered : null) ||
    selected;
  const element = shown ? imageElement(editor, shown.pos) : null;
  // Only with an image to place: read while rendering, the layer's box
  // forces the layout of the whole document (#604).
  const origin = element ? layer.current?.getBoundingClientRect() : undefined;
  const box = element && origin ? element.getBoundingClientRect() : null;

  const keep = (event: React.MouseEvent | React.PointerEvent) => event.preventDefault();
  const select = (pos: number) => editor.chain().focus().setNodeSelection(pos).run();
  const node = shown ? editor.state.doc.nodeAt(shown.pos) : null;
  const align = imageAlign(node?.attrs.align);
  const setAlign = (pos: number, value: "center" | "right" | null) => {
    const current = editor.state.doc.nodeAt(pos);
    if (current?.type.name !== "image") return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, align: value }));
  };
  const download = (image: Shown) => {
    const link = document.createElement("a");
    link.href = image.src;
    link.download = fileName(image);
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
  };
  const menuItems = (pos: number): BlockMenuItem[] => [
    { heading: t("Ausrichtung", "Alignment") },
    { icon: <TextAlignLeft />, label: t("Links", "Left"), checked: !align, run: () => setAlign(pos, null) },
    { icon: <TextAlignCenter />, label: t("Mitte", "Centre"), checked: align === "center", run: () => setAlign(pos, "center") },
    { icon: <TextAlignRight />, label: t("Rechts", "Right"), checked: align === "right", run: () => setAlign(pos, "right") },
    "separator",
    // Narrow images (phones) keep their bar on the picture: crop and rotate
    // move in here (#804).
    ...(narrowMenu.current
      ? ([
          { icon: <Crop />, label: t("Zuschneiden", "Crop"), run: () => startCrop(pos) },
          { heading: t("Drehen", "Rotate") },
          ...rotateItems(pos).filter((item) => item !== "separator"),
          "separator",
        ] as BlockMenuItem[])
      : []),
    {
      icon: <PencilSimpleLine />,
      label: t("Bild markieren", "Mark up image"),
      run: () => {
        // The markup window takes over: the editor must not get the focus
        // back (on the iPad its keyboard and text menu took the first taps).
        annotating.current = true;
        onAnnotate(pos);
      },
    },
    ...(onAi
      ? [
          {
            icon: <Sparkle />,
            label: t("Mit KI auswerten …", "Use AI on this …"),
            run: () => {
              // The dialog takes over (as for "Bild markieren").
              annotating.current = true;
              onAi(pos);
            },
          },
        ]
      : []),
    ...(onOcclusion && occlusionOffered?.(pos)
      ? [{ icon: <SelectionBackground />, label: t("Bildverdeckung bearbeiten (Lernkarten)", "Edit image occlusion (flashcards)"), run: () => onOcclusion(pos) }]
      : []),
    { icon: <CopySimple />, label: t("Bild kopieren", "Copy image"), run: () => onCopyImage(pos) },
    { icon: <LinkSimple />, label: t("Link zum Block kopieren", "Copy link to block"), run: () => onCopyLink(pos) },
    "separator",
    {
      icon: <Trash />,
      label: t("Löschen", "Delete"),
      danger: true,
      run: () => {
        const current = editor.state.doc.nodeAt(pos);
        if (current?.type.name === "image") editor.chain().focus().deleteRange({ from: pos, to: pos + current.nodeSize }).run();
      },
    },
  ];

  // "Drehen" (#804): a quarter turn either way, mirrored, or back to the original.
  const turn = (pos: number, change: (view: ImageView) => ImageView) => {
    const current = editor.state.doc.nodeAt(pos);
    if (current?.type.name === "image") setImageView(editor, pos, change(viewOf(current.attrs)));
  };
  const rotateItems = (pos: number): BlockMenuItem[] => [
    { icon: <ArrowCounterClockwise />, label: t("90° nach links drehen", "Rotate 90° left"), run: () => turn(pos, (view) => rotateView(view, -1)) },
    { icon: <ArrowClockwise />, label: t("90° nach rechts drehen", "Rotate 90° right"), run: () => turn(pos, (view) => rotateView(view, 1)) },
    { icon: <FlipHorizontal />, label: t("Horizontal spiegeln", "Flip horizontally"), run: () => turn(pos, (view) => flipView(view, "h")) },
    { icon: <FlipVertical />, label: t("Vertikal spiegeln", "Flip vertically"), run: () => turn(pos, (view) => flipView(view, "v")) },
    ...(isPlainView(viewOf(editor.state.doc.nodeAt(pos)?.attrs))
      ? []
      : (["separator", { icon: <ImageSquare />, label: t("Zurücksetzen", "Reset"), run: () => turn(pos, () => PLAIN_VIEW) }] as BlockMenuItem[])),
  ];
  const button = (label: string, icon: React.ReactNode, action: (e: React.MouseEvent<HTMLButtonElement>) => void, extra: Record<string, unknown> = {}) => (
    <button type="button" aria-label={label} title={label} onPointerDown={keep} onMouseDown={keep} onClick={action} {...extra}>
      {icon}
    </button>
  );
  // Below this width crop and rotate sit in "…" (#804), so the bar fits
  // on the picture as before.
  const narrow = !!box && box.width < MARKUP_LABEL_MIN + 110;
  const shownImg = element ? (element.matches("img") ? (element as HTMLImageElement) : element.querySelector("img")) : null;
  const expandable = !!shownImg && expandableImage(shownImg);
  narrowMenu.current = narrow;
  return (
    <div ref={layer} className="image-tools-layer">
      {shown && box && origin && box.width > 60 && (
        <div
          ref={toolbarKeys}
          className="image-tools"
          role="toolbar"
          onClickCapture={(event) => {
            if (!tapBeside.current || event.detail === 0) return;
            // That tap meant the picture.
            event.preventDefault();
            event.stopPropagation();
            editor.commands.setNodeSelection(shown.pos);
          }}
          aria-label={t("Bild", "Image")}
          style={{ right: origin.right - box.right + 8, top: box.top - origin.top + 8 }}
        >
          {editable &&
            comments &&
            button(t("Kommentieren", "Comment"), <ChatCircle size={16} />, () => {
              select(shown.pos);
              editor.view.dom.dispatchEvent(new CustomEvent("comment-create"));
            })}
          {editable && button(t("Beschriftung", "Caption"), <TextAa size={16} />, () => editCaption(editor.view, shown.pos))}
          {editable &&
            button(t("Bild ersetzen", "Replace image"), <ImageSquare size={16} />, () => {
              // A file picker of its own, outside the editor (its own
              // upload field stays the only one there).
              // The picture, not its place: others may write above it while the
              // picker is open.
              const image = holdNode(editor.state, shown.pos);
              const input = document.createElement("input");
              input.type = "file";
              input.accept = "image/*";
              input.addEventListener("change", () => {
                const chosen = input.files?.[0];
                const pos = editor.isDestroyed ? undefined : heldNode(editor.state, image);
                if (chosen && pos !== undefined) onReplace(pos, chosen);
              });
              input.click();
            })}
          {editable && !narrow && button(t("Zuschneiden", "Crop"), <Crop size={16} />, () => startCrop(shown.pos))}
          {editable &&
            !narrow &&
            button(
              t("Drehen", "Rotate"),
              <ArrowClockwise size={16} />,
              (e) => {
                const target = e.currentTarget;
                setMenu((open) => (open?.kind === "rotate" ? null : { image: holdNode(editor.state, shown.pos), anchor: target.getBoundingClientRect(), button: target, kind: "rotate" }));
              },
              { "aria-haspopup": "menu", "aria-expanded": menu?.kind === "rotate" },
            )}
          {button(t("Herunterladen", "Download"), <DownloadSimple size={16} />, () => download(shown))}
          {/* Expand (#1046): the viewer of the document's images and
              diagrams; not on a picture too small to gain anything. */}
          {expandable &&
            element &&
            button(t("Bild vergrößern", "Expand image"), <ArrowsOut size={16} />, () => requestExpand({ from: shownImg ?? element }))}
          {editable && (
            <button
              type="button"
              className="image-tools-markup"
              aria-label={t("Bild markieren", "Mark up image")}
              title={t("Bild markieren (Doppelklick)", "Mark up image (double-click)")}
              onPointerDown={keep}
              onMouseDown={keep}
              onClick={() => onAnnotate(shown.pos)}
            >
              <PencilSimpleLine size={16} />
              {/* Narrow images (phones) keep the bar on the picture: the icon alone. */}
              {box.width >= MARKUP_LABEL_MIN && <span>{t("Markieren", "Mark up")}</span>}
            </button>
          )}
          {editable &&
            button(
              t("Weitere Bildaktionen", "More image actions"),
              <DotsThree size={16} weight="bold" />,
              (e) => {
                const target = e.currentTarget;
                setMenu((open) => (open && !open.kind ? null : { image: holdNode(editor.state, shown.pos), anchor: target.getBoundingClientRect(), button: target }));
              },
              { "aria-haspopup": "menu", "aria-expanded": !!menu && !menu.kind },
            )}
        </div>
      )}
      {menu && (
        <BlockMenu
          anchor={menu.anchor}
          owner={menu.button}
          placement="below"
          label={menu.kind === "rotate" ? t("Drehen", "Rotate") : t("Bild", "Image")}
          views={{
            main:
              menu.kind === "rotate"
                ? { title: t("Drehen", "Rotate"), items: rotateItems(menuPos) }
                : { title: t("Bild", "Image"), items: menuItems(menuPos) },
          }}
          onClose={(reason?: BlockMenuClose) => {
            setMenu(null);
            if (reason !== "away" && !annotating.current) editor.view.focus();
            annotating.current = false;
          }}
        />
      )}
      {cropping && (
        <ImageCropDialog
          src={cropping.src}
          view={cropping.view}
          onClose={() => {
            setCropping(null);
            editor.view.focus();
          }}
          onApply={(view) => {
            const pos = heldNode(editor.state, cropping.image);
            const current = pos === undefined ? null : editor.state.doc.nodeAt(pos);
            setCropping(null);
            if (pos !== undefined && current?.type.name === "image" && current.attrs.src === cropping.src) {
              setImageView(editor, pos, view);
              editor.commands.setNodeSelection(pos);
            }
            editor.view.focus();
          }}
        />
      )}
    </div>
  );
}
