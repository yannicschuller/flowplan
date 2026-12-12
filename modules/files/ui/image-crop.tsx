"use client";
// Cropping and turning a picture (#804) – image blocks (modules/documents/ui/
// image-tools.tsx) and covers (modules/documents/ui/cover-picker.tsx). Loaded only
// when opened. The whole picture, turned and mirrored, with the crop over
// it: drag the frame or its handles (big on touch screens); a focused
// handle or the frame moves with the arrow keys (Shift: bigger steps);
// Enter or "Fertig" applies, Escape cancels. The new size is announced.
// Nothing is drawn into the file: the result is a view (modules/files/image-view.ts).
import "@/modules/files/ui/image-crop.css";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowClockwise, ArrowCounterClockwise, FlipHorizontal, FlipVertical } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import {
  FULL_CROP,
  PLAIN_VIEW,
  flipView,
  moveCrop,
  normalCrop,
  orientedSize,
  ratioCrop,
  resizeCrop,
  rotateView,
  type CropHandle,
  type CropRect,
  type ImageView,
} from "@/modules/files/image-view";
import { showView } from "@/modules/files/image-view-dom";

type Ratio = "free" | "1:1" | "4:3" | "16:9" | "original";
const RATIOS: Ratio[] = ["free", "1:1", "4:3", "16:9", "original"];
const HANDLES: CropHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const STEP = 0.01,
  BIG_STEP = 0.1;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function ImageCropDialog({
  src,
  view,
  onApply,
  onClose,
}: {
  src: string;
  view: ImageView;
  onApply: (view: ImageView) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [turn, setTurn] = useState<ImageView>({ ...view, crop: null });
  const [rect, setRect] = useState<CropRect>(view.crop || FULL_CROP);
  const [ratio, setRatio] = useState<Ratio>("free");
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [said, setSaid] = useState("");
  const box = useRef<HTMLSpanElement>(null),
    img = useRef<HTMLImageElement>(null),
    layer = useRef<HTMLDivElement>(null),
    drag = useRef<{ handle: CropHandle | "move"; x: number; y: number; origin: CropRect } | null>(null);
  const oriented = natural ? orientedSize(natural.width, natural.height, turn.rotate) : null;
  const aspect = oriented ? oriented.width / oriented.height : 1;
  const ratioValue = (name: Ratio) => (name === "free" ? null : name === "original" ? aspect : name === "1:1" ? 1 : name === "4:3" ? 4 / 3 : 16 / 9);

  // The whole picture, turned and mirrored.
  useEffect(() => {
    if (!box.current || !img.current) return;
    return showView(box.current, img.current, turn);
  }, [turn, natural]);
  // The size in the picture's pixels, announced once it rests.
  const pixels = oriented ? `${Math.round(rect.w * oriented.width)} × ${Math.round(rect.h * oriented.height)}` : "";
  useEffect(() => {
    if (!pixels) return;
    const timer = setTimeout(() => setSaid(pixels), 300);
    return () => clearTimeout(timer);
  }, [pixels]);

  const point = (event: ReactPointerEvent) => {
    const area = layer.current!.getBoundingClientRect();
    return { x: (event.clientX - area.left) / area.width, y: (event.clientY - area.top) / area.height };
  };
  const down = (event: ReactPointerEvent, handle: CropHandle | "move") => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    layer.current?.setPointerCapture(event.pointerId);
    const at = point(event);
    drag.current = { handle, x: at.x, y: at.y, origin: rect };
  };
  const move = (event: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const at = point(event);
    const dx = at.x - d.x,
      dy = at.y - d.y;
    setRect(d.handle === "move" ? moveCrop(d.origin, dx, dy) : resizeCrop(d.origin, d.handle, dx, dy, ratioValue(ratio), aspect));
  };
  const apply = () => onApply({ ...turn, crop: normalCrop(rect) });
  const keys = (event: ReactKeyboardEvent, handle: CropHandle | "move") => {
    if (event.key === "Enter") {
      event.preventDefault();
      return apply();
    }
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    const step = event.shiftKey ? BIG_STEP : STEP;
    const [dx, dy] = [arrow[0] * step, arrow[1] * step];
    setRect((r) => (handle === "move" ? moveCrop(r, dx, dy) : resizeCrop(r, handle, dx, dy, ratioValue(ratio), aspect)));
  };
  const turnBy = (next: ImageView) => {
    setTurn({ ...next, crop: null });
    setRect(next.crop || FULL_CROP);
    // A fixed ratio would now lie the other way round.
    setRatio("free");
  };
  const handleLabel: Record<CropHandle, string> = {
    nw: t("Ecke oben links", "Top left corner"),
    n: t("Oberer Rand", "Top edge"),
    ne: t("Ecke oben rechts", "Top right corner"),
    e: t("Rechter Rand", "Right edge"),
    se: t("Ecke unten rechts", "Bottom right corner"),
    s: t("Unterer Rand", "Bottom edge"),
    sw: t("Ecke unten links", "Bottom left corner"),
    w: t("Linker Rand", "Left edge"),
  };
  const ratioLabel = (name: Ratio) => (name === "free" ? t("Frei", "Free") : name === "original" ? t("Original", "Original") : name);
  const pct = (n: number) => `${n * 100}%`;
  const hint = t(
    "Pfeiltasten verschieben, mit Umschalt in größeren Schritten. Eingabe übernimmt, Escape bricht ab.",
    "Arrow keys move it, with Shift in bigger steps. Enter applies, Escape cancels.",
  );
  return (
    <Modal open wide title={t("Bild zuschneiden", "Crop image")} onClose={onClose}>
      <div className="image-crop-tools flex flex-wrap items-center justify-between gap-fixed-8 mb-fixed-12">
        <div className="image-crop-ratios" role="group" aria-label={t("Seitenverhältnis", "Aspect ratio")}>
          {RATIOS.map((name) => (
            <button
              key={name}
              type="button"
              className="button"
              aria-pressed={ratio === name}
              onClick={() => {
                setRatio(name);
                const value = ratioValue(name);
                if (value) setRect((r) => ratioCrop(r, value, aspect));
              }}
            >
              {ratioLabel(name)}
            </button>
          ))}
        </div>
        <div className="image-crop-turns" role="group" aria-label={t("Drehen", "Rotate")}>
          <button type="button" className="icon-button" aria-label={t("90° nach links drehen", "Rotate 90° left")} title={t("90° nach links drehen", "Rotate 90° left")} onClick={() => turnBy(rotateView({ ...turn, crop: rect }, -1))}>
            <ArrowCounterClockwise size={18} aria-hidden />
          </button>
          <button type="button" className="icon-button" aria-label={t("90° nach rechts drehen", "Rotate 90° right")} title={t("90° nach rechts drehen", "Rotate 90° right")} onClick={() => turnBy(rotateView({ ...turn, crop: rect }, 1))}>
            <ArrowClockwise size={18} aria-hidden />
          </button>
          <button type="button" className="icon-button" aria-label={t("Horizontal spiegeln", "Flip horizontally")} title={t("Horizontal spiegeln", "Flip horizontally")} onClick={() => turnBy(flipView({ ...turn, crop: rect }, "h"))}>
            <FlipHorizontal size={18} aria-hidden />
          </button>
          <button type="button" className="icon-button" aria-label={t("Vertikal spiegeln", "Flip vertically")} title={t("Vertikal spiegeln", "Flip vertically")} onClick={() => turnBy(flipView({ ...turn, crop: rect }, "v"))}>
            <FlipVertical size={18} aria-hidden />
          </button>
        </div>
      </div>
      <div className="image-crop-stage flex justify-center p-fixed-12 rounded-fixed-8 bg-crop-stage">
        <div className="image-crop-frame relative w-fit max-w-full touch-none select-none" hidden={!natural}>
          <span ref={box} className="image-crop-box">
            <img
              ref={img}
              src={src}
              alt=""
              draggable={false}
              onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            />
          </span>
          <div className="image-crop-layer absolute inset-0" ref={layer} onPointerMove={move} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}>
            <div
              className="image-crop-shade absolute inset-0 bg-black/55 pointer-events-none"
              style={{
                clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${pct(rect.x)} ${pct(rect.y)}, ${pct(rect.x)} ${pct(rect.y + rect.h)}, ${pct(rect.x + rect.w)} ${pct(rect.y + rect.h)}, ${pct(rect.x + rect.w)} ${pct(rect.y)}, ${pct(rect.x)} ${pct(rect.y)})`,
              }}
            />
            <div className="image-crop-rect absolute shadow-crop" style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) }}>
              <button
                type="button"
                className="image-crop-move absolute inset-0 w-full h-full p-0"
                aria-label={t("Ausschnitt verschieben", "Move the crop")}
                aria-describedby="image-crop-hint"
                onPointerDown={(event) => down(event, "move")}
                onKeyDown={(event) => keys(event, "move")}
              />
              {HANDLES.map((handle) => (
                <button
                  key={handle}
                  type="button"
                  className={`image-crop-handle size-hit -mt-half-hit mr-0 mb-0 -ml-half-hit p-0 z-1 ${handle}`}
                  aria-label={handleLabel[handle]}
                  aria-describedby="image-crop-hint"
                  onPointerDown={(event) => down(event, handle)}
                  onKeyDown={(event) => keys(event, handle)}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
      <p id="image-crop-hint" className="sr-only">
        {hint}
      </p>
      <p className="image-crop-size min-h-body-line text-center tabular-nums muted" aria-live="polite">
        {said && t(`Ausschnitt: ${said} Pixel`, `Crop: ${said} pixels`)}
      </p>
      <div className="modal-actions image-crop-actions">
        <button
          type="button"
          className="button image-crop-reset"
          onClick={() => {
            setTurn(PLAIN_VIEW);
            setRect(FULL_CROP);
            setRatio("free");
          }}
        >
          {t("Zurücksetzen", "Reset")}
        </button>
        <button type="button" className="button" onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button type="button" className="button primary" onClick={apply}>
          {t("Fertig", "Done")}
        </button>
      </div>
    </Modal>
  );
}
