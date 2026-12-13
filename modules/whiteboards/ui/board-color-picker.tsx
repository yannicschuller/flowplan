"use client";
// An own colour besides the board's palettes (#455): the colour wheel of
// the handwriting and PDF annotations (modules/notebooks/ui/ink/color-picker.tsx) with
// the colours used lately – the same list on this device as there
// (modules/notebooks/ink/presets.ts). In the style bar it opens as a small menu under the
// bar; in a tool's options (pen, notes) it unfolds in place.
import { ARRANGE_ANCHOR, ARRANGE_COLOUR_MENU } from "./arrange-styles";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useRef, useState } from "react";
import { Plus } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { ColorPicker } from "@/modules/notebooks/ui/ink/color-picker";
import { loadRecentColors, rememberColor } from "@/modules/notebooks/ink/presets";
import { isHexColor } from "@/modules/whiteboards/whiteboard-own-colors";
import { fitBarMenu } from "./item-tools";

const FALLBACK = "#1f2937";
const isOwn = (value: string | undefined, presets: readonly string[]) =>
  isHexColor(value) && !presets.some((p) => p.toLowerCase() === value.toLowerCase());

export function BoardColorPicker({
  label,
  value,
  presets,
  onPick,
  inline = false,
}: {
  label: string;
  value: string | undefined;
  presets: readonly string[];
  // Every move of the wheel; `done` once a colour is settled.
  onPick: (color: string, done: boolean) => void;
  inline?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const anchor = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const own = isOwn(value, presets);
  const popup = open && !inline;
  useEventListener(popup ? globalThis.document : null, "pointerdown", (event) => {
    if (!(event.target instanceof Node && anchor.current?.contains(event.target))) setOpen(false);
  }, true);
  useEventListener(popup ? globalThis.window : null, "keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setOpen(false);
    trigger.current?.focus();
  }, true);
  const commit = (color: string) => {
    onPick(color, true);
    if (!presets.some((p) => p.toLowerCase() === color.toLowerCase())) setRecent(rememberColor(color));
  };
  const picker = (
    <ColorPicker value={isHexColor(value) ? value.toLowerCase() : FALLBACK} onChange={(c) => onPick(c, false)} onCommit={commit} recent={recent} />
  );
  return (
    <span className={inline ? "wb-own-color inline" : `${ARRANGE_ANCHOR} wb-own-color`} ref={anchor}>
      <button
        ref={trigger}
        type="button"
        className={`wb-own-color-button${own ? " active" : ""}`}
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-pressed={own}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (!open) setRecent(loadRecentColors());
          setOpen(!open);
        }}
      >
        {own ? <span className="wb-own-color-dot" ref={(el) => el?.style.setProperty("--own-color", value!)} /> : <Plus size={12} weight="bold" />}
      </button>
      {open &&
        (inline ? (
          <span className="wb-own-color-panel" role="group" aria-label={label} onKeyDown={(e) => e.stopPropagation()}>
            {picker}
          </span>
        ) : (
          <span ref={fitBarMenu} className={ARRANGE_COLOUR_MENU} role="dialog" aria-label={label} onKeyDown={(e) => e.stopPropagation()}>
            {picker}
            <small className="wb-own-color-hint">{t("Bleibt auch auf der dunklen Fläche so.", "Stays like this on the dark canvas too.")}</small>
          </span>
        ))}
    </span>
  );
}
