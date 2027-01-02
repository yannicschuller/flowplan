"use client";
// The menu of a notebook's sheet, the same in the strip of previews
// (notebook-view.tsx) and in the page overview (notebook-overview.tsx): under
// its ⋮ button, on phones a sheet from the bottom (components/context-menu.tsx).
// The rarer entries are under "Mehr"; deleting is last.
import { ArrowDown, ArrowUp, BookmarkSimple, CopySimple, FilePdf, FolderSimple, LinkSimple, ListBullets, PencilSimpleLine, Plus, Rows, Trash } from "@phosphor-icons/react";
import type { ReactElement } from "react";
import { ContextMenu, moreItems, type ContextMenuItem } from "../context-menu";
import { useT } from "../i18n";

type Act = (() => void) | { run: () => void; disabled?: boolean };

// What can be done with the sheet: guests of an edit link and sheets from a
// PDF have less.
export type SheetActions = {
  bookmarked: boolean;
  bookmark?: Act;
  rename?: Act;
  add: Act;
  duplicate: Act;
  up: Act;
  down: Act;
  chapter?: Act;
  link?: Act;
  pdfBefore?: Act;
  pdfAfter?: Act;
  paper?: Act;
  transfer?: Act;
  remove: Act;
};

export function sheetMenuItems(t: (de: string, en: string) => string, can: SheetActions): ContextMenuItem[] {
  const entry = (icon: ReactElement, label: string, act: Act | undefined, danger?: boolean): ContextMenuItem[] =>
    act ? [{ icon, label, ...(danger ? { danger } : {}), ...(typeof act === "function" ? { run: act } : act) }] : [];
  const rarer = [
    ...entry(<ListBullets />, t("Blatt als Kapitel markieren …", "Mark sheet as a chapter …"), can.chapter),
    ...entry(<LinkSimple />, t("Link einfügen …", "Insert link …"), can.link),
    ...entry(<FilePdf />, t("PDF davor einfügen …", "Insert PDF before …"), can.pdfBefore),
    ...entry(<FilePdf />, t("PDF danach einfügen …", "Insert PDF after …"), can.pdfAfter),
    ...entry(<Rows />, t("Papier ändern …", "Change paper …"), can.paper),
    ...entry(<FolderSimple />, t("In anderes Notizbuch …", "To another notebook …"), can.transfer),
  ];
  return [
    ...entry(<BookmarkSimple weight={can.bookmarked ? "fill" : "regular"} />, can.bookmarked ? t("Lesezeichen entfernen", "Remove bookmark") : t("Als Lesezeichen", "Bookmark||action"), can.bookmark),
    ...entry(<PencilSimpleLine />, t("Umbenennen …", "Rename …"), can.rename),
    ...entry(<Plus />, t("Neues Blatt danach", "New sheet after"), can.add),
    ...entry(<CopySimple />, t("Duplizieren", "Duplicate"), can.duplicate),
    ...entry(<ArrowUp />, t("Nach oben", "Move up"), can.up),
    ...entry(<ArrowDown />, t("Nach unten", "Move down"), can.down),
    // One or two need no level of their own.
    ...(rarer.length > 2 ? moreItems(t, rarer) : rarer),
    "separator",
    ...entry(<Trash />, t("Löschen", "Delete"), can.remove, true),
  ];
}

// An open menu: whose it is, its place under its button, and what opened it –
// that button, or the sheet with the menu key.
export type SheetMenuAt = { sheet: string; x: number; y: number; above: number; button: HTMLElement; opener: HTMLElement };
const GAP = 6;
export function sheetMenuAt(sheet: string, button: HTMLElement, opener = button): SheetMenuAt {
  const box = button.getBoundingClientRect();
  return { sheet, x: box.left, y: box.bottom + GAP, above: box.top - GAP, button, opener };
}

export function SheetMenu({ at, label, actions, onClose }: { at: SheetMenuAt; label: string; actions: SheetActions; onClose: () => void }) {
  const t = useT();
  const close = () => {
    onClose();
    // Safari gives a clicked button no focus: the menu would have nowhere to
    // go back to.
    at.opener.focus({ preventScroll: true });
  };
  return <ContextMenu x={at.x} y={at.y} above={at.above} button={at.button} label={label} items={sheetMenuItems(t, actions)} onClose={close} />;
}
