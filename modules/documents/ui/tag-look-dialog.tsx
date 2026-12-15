"use client";
// "Farbe und Symbol" of a tag (#948): the colour from the palette of tags
// and select options, and an optional icon – an emoji or a symbol of the
// icon library, drawn in the tag's colour (modules/ui/ui/icon-choice.tsx, the
// tabs of the page icon without "Bild"). Each choice is saved at once
// (tag.save); a chosen colour stays when the tag is renamed. Loaded when it
// opens (lazyView): Settings → Tags and the tag view.
import { documentFailed } from "./document-action";
import { useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { IconChoice } from "@/modules/ui/ui/icon-choice";
import { TagChip } from "./tag-picker";
import { colorLabel } from "@/modules/document-model/ui/color-label";
import { PAGE_TAG_COLORS, type PageTag, type PageTagColor } from "@/modules/document-model/page-properties";
import type { CommandAnswer } from "@/modules/shared/command-answer";

export type TagLookPatch = { color?: PageTagColor; icon?: string };

export default function TagLookDialog({
  tag,
  onClose,
  save,
}: {
  tag: PageTag;
  onClose: () => void;
  // Runs tag.save with the change; the tag comes back changed.
  save: (patch: TagLookPatch) => Promise<CommandAnswer>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const change = async (patch: TagLookPatch) => {
    setBusy(true);
    try {
      await save(patch);
    } catch (error) {
      documentFailed(error);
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
          <div className="tag-look-colors" role="radiogroup" aria-labelledby={`tag-look-color-${tag.id}`}>
            {PAGE_TAG_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={tag.color === color}
                aria-label={colorLabel(color, t)}
                title={colorLabel(color, t)}
                className={`tag-color-swatch page-tag-${color}`}
                disabled={busy}
                onClick={() => tag.color !== color && change({ color })}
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
            onRemove={tag.icon ? () => change({ icon: "" }) : undefined}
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
