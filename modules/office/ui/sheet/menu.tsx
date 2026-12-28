"use client";
// Menus over a spreadsheet beside those of its toolbar, and its colours.
import { CaretDown, Eraser, Eyedropper } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { loadRecentColors, rememberColor } from "@/modules/notebooks/ink/presets";
import { ColorPicker } from "@/modules/notebooks/ui/ink/color-picker";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { Button } from "@/modules/ui/ui/ui-kit";
import { menuHost } from "../menu-host";
import { ink, Swatches } from "../tool-colours";
import { Item, Label, type Width } from "../tools";

export type Grid = {
  // Finishes what is being written in a cell.
  settle: () => void;
  focus: () => void;
  // Starts writing in the chosen cell, once the menu gives the focus back.
  write: (text: string) => void;
};

// Rows: greys, strong, light, dark.
export const COLOURS = [
  ["#000000", "#404040", "#595959", "#7F7F7F", "#A6A6A6", "#BFBFBF", "#D9D9D9", "#EDEDED", "#F7F7F7", "#FFFFFF"],
  ["#9C1C1C", "#D92D20", "#E8590C", "#F5B301", "#7CB518", "#2B8A3E", "#0C8599", "#1C6FD6", "#5F3DC4", "#C2255C"],
  ["#F4C7C3", "#FBD5D2", "#FFDFC8", "#FFF0C2", "#E3F3C4", "#CFEBD5", "#C8ECF1", "#D0E3FA", "#E0D8FA", "#F9D3E1"],
  ["#5C1010", "#7F1D17", "#8A3407", "#7A5A00", "#476A0C", "#1B5427", "#075260", "#12468A", "#3B2580", "#7A1739"],
];

// Where a menu without a button opens.
export const placeAt = (el: HTMLElement | null, { x, y }: { x: number; y: number }) => {
  if (!el) return;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
};

export function Menu({
  label,
  trigger,
  children,
  width = "entries",
  grid,
  align: side = "start",
  open,
  onOpen,
  title,
}: {
  label: string;
  title?: string;
  trigger: ReactNode;
  children: ReactNode;
  width?: Width;
  grid?: Grid;
  align?: "start" | "end";
  open?: boolean;
  onOpen?: (open: boolean) => void;
}) {
  return (
    <Dropdown.Root modal={false} open={open} onOpenChange={onOpen}>
      <Dropdown.Trigger asChild onPointerDown={grid?.settle}>
        {trigger}
      </Dropdown.Trigger>
      <Dropdown.Portal container={menuHost()}>
        <MenuContent
          className={width === "colours" ? "dropdown w-72 max-phone:w-auto" : width === "short" ? "dropdown min-w-30" : width === "content" ? "dropdown" : "dropdown min-w-50"}
          align={side}
          sideOffset={6}
          collisionPadding={safeCollisionPadding()}
          aria-label={label}
          sheetTitle={title}
          onCloseAutoFocus={(event) => {
            // In a panel the focus goes back to what opened it.
            if (!grid) return;
            event.preventDefault();
            grid.focus();
          }}
        >
          {children}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

// Colours of the grid of swatches, the last own ones and any other.
export function Colours({ value, none, onPick, t }: { value: string; none: string; onPick: (colour: string) => void; t: ReturnType<typeof useT> }) {
  const [own, setOwn] = useState(false),
    [recent, setRecent] = useState(loadRecentColors),
    [picked, setPicked] = useState(/^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : "#1c6fd6");
  const swatches = (colours: string[]) => colours.map((colour) => ({ colour, name: t(`Farbe ${colour}`, `Colour ${colour}`) }));
  if (own)
    return (
      <div
        className="display-grid gap-2 p-2 [&_[aria-pressed]]:size-5.5 [&_[aria-pressed]]:min-w-0 [&_[aria-pressed]]:rounded-(--radius-xs) tasks-field-touch:[&_[aria-pressed]]:size-11 [&_label]:m-0 [&_label]:flex-1 [&_label]:flex-row [&_label]:items-center tasks-field-touch:[&_label_input]:h-11"
        onKeyDown={(event) => event.key !== "Escape" && event.key !== "Tab" && event.stopPropagation()}
      >
        <ColorPicker value={picked} onChange={setPicked} recent={recent} />
        <Dropdown.Item asChild onSelect={() => onPick(picked.toUpperCase())}>
          <Button variant="primary" className="justify-center" onClick={() => setRecent(rememberColor(picked))}>
            {t("Übernehmen", "Apply")}
          </Button>
        </Dropdown.Item>
      </div>
    );
  return (
    <>
      <Item icon={<Eraser />} onSelect={() => onPick("")}>
        {none}
      </Item>
      <Swatches label={t("Farben", "Colours")} colours={swatches(COLOURS.flat())} value={value} onPick={onPick} />
      {recent.length > 0 && (
        <>
          <Label>{t("Zuletzt verwendet", "Recently used")}</Label>
          <Swatches label={t("Zuletzt verwendet", "Recently used")} colours={swatches(recent)} value={value} onPick={onPick} />
        </>
      )}
      <Item icon={<Eyedropper />} keep onSelect={() => setOwn(true)}>
        {t("Eigene Farbe …", "Other colour …")}
      </Item>
    </>
  );
}

// In a panel: a colour with its name, which opens them.
export function ColourButton({ label, value, empty, pick }: { label: string; value: string; empty: string; pick: (colour: string) => void }) {
  const t = useT();
  return (
    <Menu
      width="colours"
      label={label}
      trigger={
        <button type="button" className="h-(--control-sm) max-w-full gap-2 justify-self-start px-2 py-0 data-[state=open]:bg-hover tasks-field-touch:h-11" aria-label={label}>
          <span ref={ink(value)} data-none={!value || undefined} className="size-3.5 flex-none rounded-(--radius-xs) bg-(--office-ink) inset-ring inset-ring-foreground/14" aria-hidden />
          <span className="truncate">{label}</span>
          <CaretDown className="size-2.5 text-muted-foreground" aria-hidden />
        </button>
      }
    >
      <Colours t={t} value={value} none={empty} onPick={pick} />
    </Menu>
  );
}
