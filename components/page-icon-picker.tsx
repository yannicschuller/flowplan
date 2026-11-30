"use client";
// The page icon dialog ("Seiten-Icon": emoji, image, icon set and size),
// the same for the main frame (components/workspace-app.tsx) and the split
// view's right frame (components/split-pane.tsx, #652), for every kind of
// page. "Symbol entfernen" (#787) as in a record's icon dialog
// (components/database-view.tsx): the page shows its kind's icon again.
import dynamic from "next/dynamic";
import { useState } from "react";
import { useT } from "./i18n";
import { IconImagePicker } from "./icon-image-picker";
import { IconLibraryPicker } from "./icon-library-picker";
import { Select } from "./select";
import { Modal } from "./ui";
import { loadView } from "./view-fallback";
import type { PageImage } from "@/lib/page-appearance";
import { hasOwnIcon } from "@/lib/page-link-icons";
import type { Page } from "@/lib/types";

function LoadingEmojis() {
  const t = useT();
  return <p>{t("Emojis werden geladen …", "Loading emojis …")}</p>;
}
const EmojiPicker = dynamic(() => loadView(() => import("./emoji-picker")), {
  ssr: false,
  loading: () => <LoadingEmojis />,
});

export function PageIconPicker({
  open,
  page,
  images,
  onClose,
  act,
}: {
  open: boolean;
  page: Page | undefined;
  images: PageImage[];
  onClose: () => void;
  // Runs the command; a falsy result (refused) keeps the dialog open.
  act: (body: Record<string, unknown>) => Promise<unknown>;
}) {
  const t = useT();
  const [tab, setTab] = useState<"emoji" | "image" | "library">("emoji");
  const choose = async (icon: string) => {
    if (!page) return;
    if (await act({ action: "page.update", pageId: page.id, patch: { icon } })) onClose();
  };
  return (
    <Modal open={open} sheet onClose={onClose} title={t("Seiten-Icon", "Page icon")}>
      {open && page && (
        <>
          <div className="icon-tabs" role="tablist" aria-label={t("Art des Seitensymbols", "Kind of page icon")}>
            {(
              [
                ["emoji", t("Emoji", "Emoji")],
                ["image", t("Bild", "Image")],
                ["library", t("Symbole", "Icons")],
              ] as const
            ).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} className={`chip${tab === id ? " active" : ""}`} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
            {hasOwnIcon(page.icon) && (
              <button className="text-button" onClick={() => void choose("")}>
                {t("Symbol entfernen", "Remove icon")}
              </button>
            )}
          </div>
          <label className="icon-size">
            {t("Größe", "Size")}
            <Select
              aria-label={t("Symbolgröße", "Icon size")}
              value={page.icon_size || ""}
              onChange={(e) => void act({ action: "page.update", pageId: page.id, patch: { icon_size: e.target.value } })}
            >
              <option value="">{t("Standard", "Default")}</option>
              <option value="small">{t("Klein", "Small")}</option>
              <option value="large">{t("Groß", "Large")}</option>
            </Select>
          </label>
          {tab === "library" ? (
            <IconLibraryPicker current={page.icon} onSelect={choose} />
          ) : tab === "emoji" ? (
            <EmojiPicker selected={page.icon} onSelect={choose} />
          ) : (
            <IconImagePicker pageId={page.id} current={page.icon} images={images} onSelect={choose} />
          )}
        </>
      )}
    </Modal>
  );
}
