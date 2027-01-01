"use client";
// "In der Mitte öffnen" / "Daneben öffnen" / "Ganz öffnen" (#859): the three
// ways to open a page or a record, offered by right-click wherever one can
// be opened – overviews, records of a database view ("Öffnen" in
// components/record-menu.tsx) – whatever the person's "Seiten öffnen"
// says (lib/page-open-pref.ts).
import { AppWindow, ArrowsOut, SquareSplitHorizontal } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { ContextMenu, type ContextMenuAction } from "./context-menu";
import { openChoices, type PageOpenPref } from "@/lib/page-open-pref";

type T = ReturnType<typeof useT>;
export function openAsLabel(t: T, mode: PageOpenPref) {
  return mode === "center" ? t("In der Mitte öffnen", "Open centred") : mode === "side" ? t("Daneben öffnen", "Open beside") : t("Ganz öffnen", "Open full");
}
const icons = { center: <AppWindow />, side: <SquareSplitHorizontal />, full: <ArrowsOut /> };

export function openAsItems(t: T, room: { beside: boolean }, open: (mode: PageOpenPref) => void): (ContextMenuAction | "separator")[] {
  return openChoices(room).map((mode) => ({ icon: icons[mode], label: openAsLabel(t, mode), run: () => open(mode) }));
}

// The menu for a page (an overview's entry): just the three ways.
export function OpenAsMenu({
  x,
  y,
  title,
  beside,
  onOpen,
  onClose,
}: {
  x: number;
  y: number;
  title: string;
  beside: boolean;
  onOpen: (mode: PageOpenPref) => void;
  onClose: () => void;
}) {
  const t = useT();
  return <ContextMenu x={x} y={y} label={title || t("Seite", "Page")} items={openAsItems(t, { beside }, onOpen)} onClose={onClose} />;
}
