"use client";
import { useT } from "./i18n";
import { useState } from "react";
import {
  iconColors,
  libraryIconValue,
  parseLibraryIcon,
} from "@/lib/icon-library";
import { iconColorLabel, libraryIconNames } from "./icon-names";
import { libraryIcons } from "./library-icons";

// Symbols from the icon library in one of ten colours. `tinted` (tag
// icons, #948): without the colours – the symbol takes the colour of what
// it sits in – and chosen as "icon:<Name>".
export function IconLibraryPicker({
  current,
  onSelect,
  tinted,
}: {
  current: string;
  onSelect: (icon: string) => void;
  tinted?: boolean;
}) {
  const t = useT();
  const selected = parseLibraryIcon(current);
  const [color, setColor] = useState<string>(
    selected?.color || iconColors[1][1],
  );
  const [query, setQuery] = useState("");
  const icons = libraryIconNames(t, query);
  return (
    <div className={`icon-library${tinted ? " icon-library-tinted" : ""}`}>
      <input
        type="search"
        aria-label={t("Symbole durchsuchen", "Search icons")}
        placeholder={t("Symbol suchen, z. B. Ziel, Team, Kalender …", "Search icon, e.g. target, team, calendar …")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!tinted && (
        <div className="icon-colors" role="radiogroup" aria-label={t("Symbolfarbe", "Icon colour")}>
          {iconColors.map(([, value]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={color === value}
              aria-label={t(`Farbe ${iconColorLabel(value, t)}`, `Colour ${iconColorLabel(value, t)}`)}
              className="icon-color"
              style={{ background: value }}
              onClick={() => setColor(value)}
            />
          ))}
        </div>
      )}
      <div className="icon-grid" role="listbox" aria-label={t("Symbole", "Icons")}>
        {icons.map(({ name, label, words }) => {
          const Symbol = libraryIcons[name];
          const value = tinted ? `icon:${name}` : libraryIconValue(name, color);
          return (
            <button
              key={name}
              type="button"
              role="option"
              aria-selected={current === value}
              aria-label={t(`Symbol ${label}`, `Icon ${label}`)}
              title={words}
              onClick={() => onSelect(value)}
            >
              {tinted ? <Symbol size={22} weight="bold" /> : <Symbol size={22} color={color} weight="duotone" />}
            </button>
          );
        })}
        {!icons.length && <p className="muted">{t("Kein Symbol gefunden.", "No icon found.")}</p>}
      </div>
    </div>
  );
}
