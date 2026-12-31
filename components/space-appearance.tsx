"use client";
import { useT } from "./i18n";
import { Select } from "./select";
import { useRef, useState } from "react";
import { Books, FolderSimple, ImageSquare, Trash } from "@phosphor-icons/react";
import { DEFAULT_SPACE_ICON, spaceColors, spaceImage } from "@/lib/space-appearance";
import { hasOwnSpaceIcon } from "@/lib/subspace-tree";
import { PageIcon } from "./ui";
import { squareImage } from "./workspace-icon";
import dynamic from "next/dynamic";
import { loadView } from "./load-view";
// Loads when the dialog opens (#788): neither the shell nor the database
// view carries the icon tabs.
const IconChoice = dynamic(() => loadView(() => import("./icon-choice").then((m) => ({ default: m.IconChoice }))), { ssr: false });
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
        {/* eslint-disable-next-line @next/next/no-img-element */}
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
// colour), else the folder, or books when it is shown as a library – in the sidebar, the tabs, its overview and
// the cards and lists of the space it sits in.
export function SubspaceIcon({
  space,
  size = 17,
  className = "",
}: {
  space: { icon?: string | null; icon_color?: string | null; library?: number | boolean | null };
  size?: number;
  className?: string;
}) {
  const Default = space.library ? Books : FolderSimple;
  if (!hasOwnSpaceIcon(space)) return <Default size={size} className={`subspace-folder-icon ${className}`.trim()} aria-hidden />;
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
  const colorNames: Record<(typeof spaceColors)[number][0], string> = {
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
  };
  const [open, setOpen] = useState(false),
    [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  return (
    <fieldset className="space-appearance" disabled={disabled}>
      <legend>{t("Bereichssymbol", "Space icon")}</legend>
      <div className="space-appearance-controls">
        <div className="space-appearance-buttons">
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
              setError((err as Error).message);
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
