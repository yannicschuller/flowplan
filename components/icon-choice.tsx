"use client";
// One way to choose an icon (#788): the tabs Emoji · Symbole · Bild, in this
// order and with these labels, in the page icon dialog
// (components/page-icon-picker.tsx) and the record icon dialog
// (components/database-view.tsx). Spaces and the workspace upload their own
// images and show only Emoji · Symbole. Every dialog loads this file when
// it opens (next/dynamic), so neither the shell nor the database view
// carries the pickers.
import { useState, type ReactNode } from "react";
import EmojiPicker from "./emoji-picker";
import { focusKeys, tabStop } from "./choice-keys";
import { useT } from "./i18n";
import { IconImagePicker } from "./icon-image-picker";
import { IconLibraryPicker } from "./icon-library-picker";
import { parseLibraryIcon } from "@/lib/icon-library";
import type { PageImage } from "@/lib/page-appearance";

export type IconTab = "emoji" | "library" | "image";

export function IconChoice({
  current,
  onSelect,
  image,
  onRemove,
  label,
  children,
  tinted,
}: {
  current: string;
  // Runs the change; the dialog around it closes when it worked.
  onSelect: (icon: string) => Promise<void>;
  // The images of this page (records: of their database page) for the
  // "Bild" tab; without it there is no such tab.
  image?: { pageId: string; images: PageImage[] };
  // "Symbol entfernen" next to the tabs, when there is an icon to remove.
  onRemove?: () => void;
  // The name of the tabs ("Art des Seitensymbols").
  label?: string;
  // Shown between the tabs and the picker (the page icon's size).
  children?: ReactNode;
  // Symbols without their own colour, in the colour around them (tag
  // icons, #948, components/icon-library-picker.tsx).
  tinted?: boolean;
}) {
  const t = useT();
  // A symbol from the library opens on its tab, with its colour chosen.
  const [tab, setTab] = useState<IconTab>(parseLibraryIcon(current) || (tinted && current.startsWith("icon:")) ? "library" : "emoji");
  const tabs: [IconTab, string][] = [
    ["emoji", t("Emoji", "Emoji")],
    ["library", t("Symbole", "Icons")],
    ...(image ? [["image", t("Bild", "Image")] as [IconTab, string]] : []),
  ];
  return (
    <div className="icon-choice">
      <div className="icon-tabs">
        {/* The emoji search takes the focus when it shows: the arrow keys
            only move, Enter opens. */}
        <div className="icon-tabs-list" role="tablist" aria-label={label || t("Art des Symbols", "Kind of icon")} onKeyDown={focusKeys}>
          {tabs.map(([id, name], i) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              tabIndex={tabStop(i, tabs.findIndex(([x]) => x === tab))}
              className={`chip${tab === id ? " active" : ""}`}
              onClick={() => setTab(id)}
            >
              {name}
            </button>
          ))}
        </div>
        {onRemove && (
          <button type="button" className="text-button" onClick={onRemove}>
            {t("Symbol entfernen", "Remove icon")}
          </button>
        )}
      </div>
      {children}
      {tab === "library" ? (
        <IconLibraryPicker current={current} tinted={tinted} onSelect={(icon) => void onSelect(icon)} />
      ) : tab === "image" && image ? (
        <IconImagePicker pageId={image.pageId} current={current} images={image.images} onSelect={onSelect} />
      ) : (
        <EmojiPicker selected={current || undefined} onSelect={onSelect} />
      )}
    </div>
  );
}
