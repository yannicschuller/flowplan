"use client";
// "Farbe und Symbol" of a tag (#948): the colour from the palette of tags
// and select options, and an optional icon – an emoji or a symbol of the
// icon library, drawn in the tag's colour (components/icon-choice.tsx, the
// tabs of the page icon without "Bild"). Each choice is saved at once
// (tag.save); a chosen colour stays when the tag is renamed. Loaded when it
// opens (next/dynamic): Settings → Tags and the tag view.
import { useState } from "react";
import { focusKeys, tabStop } from "./choice-keys";
import { useT } from "./i18n";
import { Modal } from "./ui";
import { IconChoice } from "./icon-choice";
import { TagChip } from "./page-properties";
import { colorLabel } from "./color-label";
import { PAGE_TAG_COLORS, type PageTag, type PageTagColor } from "@/lib/page-properties";

export type TagLookPatch = { color?: PageTagColor; icon?: string };

export default function TagLookDialog({
  tag,
  onClose,
  save,
}: {
  tag: PageTag;
  onClose: () => void;
  // Runs tag.save with the change; the tag comes back changed.
  save: (patch: TagLookPatch) => Promise<unknown>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const change = async (patch: TagLookPatch) => {
    if (busy) return;
    setBusy(true);
    try {
      await save(patch);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open sheet onClose={onClose} title={t(`Farbe und Symbol von „${tag.name}“`, `Colour and icon of “${tag.name}”`)}>
      <div className="tag-look">
        <p className="tag-look-preview" aria-live="polite">
          <span className="sr-only">{t("Vorschau:", "Preview:")} </span>
          <TagChip tag={tag} />
        </p>
        <div className="tag-look-section">
          <span className="tag-look-label" id={`tag-look-color-${tag.id}`}>
            {t("Farbe", "Colour")}
          </span>
          <div className="tag-look-colors" role="radiogroup" aria-labelledby={`tag-look-color-${tag.id}`} onKeyDown={focusKeys}>
            {PAGE_TAG_COLORS.map((color, i) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={tag.color === color}
                tabIndex={tabStop(i, PAGE_TAG_COLORS.indexOf(tag.color))}
                aria-label={colorLabel(color, t)}
                title={colorLabel(color, t)}
                className={`tag-color-swatch page-tag-${color}`}
                aria-disabled={busy || undefined}
                onClick={() => tag.color !== color && void change({ color })}
              />
            ))}
          </div>
        </div>
        <div className="tag-look-section">
          <span className="tag-look-label">{t("Symbol (optional)", "Icon (optional)")}</span>
          <IconChoice
            tinted
            current={tag.icon ?? ""}
            label={t("Art des Tag-Symbols", "Kind of tag icon")}
            onSelect={(icon) => change({ icon })}
            onRemove={tag.icon ? () => void change({ icon: "" }) : undefined}
          />
        </div>
        <div className="modal-actions">
          <button type="button" className="button primary" onClick={onClose}>
            {t("Fertig", "Done")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
