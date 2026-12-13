"use client";
import { errorText } from "@/modules/platform/error-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { useRef, useState } from "react";
import { FolderSimple, ImageSquare, Trash } from "@phosphor-icons/react";
import { DEFAULT_SPACE_ICON, spaceColors, spaceImage } from "@/modules/workspaces/space-appearance";
import { hasOwnSpaceIcon } from "@/modules/workspaces/subspace-tree";
import { PageIcon } from "@/modules/ui/ui/ui";
import { squareImage } from "./workspace-icon";
import dynamic from "@/modules/ui/ui/lazy-view";
import { loadView } from "@/modules/ui/ui/view-fallback";
// Loads when the dialog opens (#788): neither the shell nor the database
// view carries the icon tabs.
const IconChoice = dynamic(() => loadView(() => import("@/modules/ui/ui/icon-choice").then((m) => ({ default: m.IconChoice }))), { ssr: false });
export function SpaceIcon({
  icon,
  color = "none",
  size = 17,
  className = "",
}: {
  icon: string;
  color?: string;
  size?: number;
  className?: string;
}) {
  // An uploaded image (#251) fills the square; the colour does not show.
  if (spaceImage(icon))
    return (
      <span className={`space-icon has-image ${className}`.trim()} aria-hidden="true">
        <img src={icon} alt="" />
      </span>
    );
  return (
    <span
      className={`space-icon space-color-${spaceColors.some(([value]) => value === color) ? color : "none"} ${className}`.trim()}
      aria-hidden="true"
    >
      <PageIcon name={icon} size={size} />
    </span>
  );
}
// A sub-space (#818, #858): its own symbol from its settings (and its
// colour), else the folder – in the sidebar, the tabs, its overview and
// the cards and lists of the space it sits in.
export function SubspaceIcon({
  space,
  size = 17,
  className = "",
}: {
  space: { icon?: string | null; icon_color?: string | null };
  size?: number;
  className?: string;
}) {
  if (!hasOwnSpaceIcon(space)) return <FolderSimple size={size} className={`subspace-folder-icon ${className}`.trim()} aria-hidden />;
  return <SpaceIcon icon={space.icon!} color={space.icon_color ?? "none"} size={size} className={`subspace-own-icon ${className}`.trim()} />;
}
export function SpaceAppearance({
  icon,
  color,
  onChange,
  disabled = false,
}: {
  icon: string;
  color: string;
  onChange: (icon: string, color: string) => void;
  disabled?: boolean;
}) {
  const t = useT();
  // The table's names are German (#310).
  const colorNames = {
    none: t("Ohne Farbe", "No colour"),
    gray: t("Grau", "Grey"),
    brown: t("Braun", "Brown"),
    orange: t("Orange", "Orange"),
    yellow: t("Gelb", "Yellow"),
    green: t("Grün", "Green"),
    blue: t("Blau", "Blue"),
    purple: t("Violett", "Purple"),
    pink: t("Rosa", "Pink"),
    red: t("Rot", "Red"),
  } satisfies Record<(typeof spaceColors)[number][0], string>;
  const [open, setOpen] = useState(false),
    [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  return (
    <fieldset className="space-appearance" disabled={disabled}>
      <legend>{t("Bereichssymbol", "Space icon")}</legend>
      <div className="space-appearance-controls display-grid gap-fixed-14">
        <div className="space-appearance-buttons flex flex-wrap gap-fixed-8">
          <button
            type="button"
            className="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <SpaceIcon icon={icon} color={color} /> {t("Symbol auswählen", "Choose icon")}
          </button>
          <button type="button" className="button" onClick={() => file.current?.click()}>
            <ImageSquare size={16} /> {t("Bild hochladen", "Upload image")}
          </button>
          {icon !== DEFAULT_SPACE_ICON && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setError("");
                onChange(DEFAULT_SPACE_ICON, color);
              }}
            >
              <Trash size={16} /> {t("Entfernen", "Remove")}
            </button>
          )}
        </div>
        <input
          ref={file}
          type="file"
          hidden
          aria-label={t("Bild für den Bereich", "Image for the space")}
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={async (event) => {
            const chosen = event.target.files?.[0];
            event.target.value = "";
            if (!chosen) return;
            setError("");
            try {
              onChange(await squareImage(chosen), color);
              setOpen(false);
            } catch (err) {
              setError(errorText(err));
            }
          }}
        />
        {!spaceImage(icon) && (
          <label>
            {t("Hintergrundfarbe", "Background colour")}
            <Select
              value={color}
              onChange={(event) => onChange(icon, event.target.value)}
            >
              {spaceColors.map(([value]) => (
                <option key={value} value={value}>
                  {colorNames[value]}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {open && (
        <IconChoice
          current={spaceImage(icon) ? "" : icon}
          onSelect={async (value) => {
            setError("");
            onChange(value, color);
            setOpen(false);
          }}
        />
      )}
    </fieldset>
  );
}
