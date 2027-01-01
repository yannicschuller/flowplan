"use client";
import { choiceKeys, gridKeys, tabStop } from "./choice-keys";
import { useT } from "./i18n";
import { useState } from "react";
import { colorName } from "@/lib/color-names";
import {
  iconColors,
  iconLibrary,
  libraryIconValue,
  parseLibraryIcon,
} from "@/lib/icon-library";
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
  const term = query.trim().toLocaleLowerCase("de");
  const names = Object.keys(iconLibrary).filter(
    (name) =>
      !term ||
      name.toLowerCase().includes(term) ||
      iconLibrary[name].includes(term),
  );
  const valueOf = (name: string) => (tinted ? `icon:${name}` : libraryIconValue(name, color));
  const chosen = names.findIndex((name) => valueOf(name) === current);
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
        <div className="icon-colors" role="radiogroup" aria-label={t("Symbolfarbe", "Icon colour")} onKeyDown={choiceKeys}>
          {iconColors.map(([, value], i) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={color === value}
              tabIndex={tabStop(i, iconColors.findIndex(([, c]) => c === color))}
              aria-label={t(`Farbe ${colorName(value, t)}`, `Colour ${colorName(value, t)}`)}
              className="icon-color"
              style={{ background: value }}
              onClick={() => setColor(value)}
            />
          ))}
        </div>
      )}
      <div className="icon-grid" role="listbox" aria-label={t("Symbole", "Icons")} onKeyDown={gridKeys}>
        {names.map((name, i) => {
          const Symbol = libraryIcons[name];
          const value = valueOf(name);
          return (
            <button
              key={name}
              type="button"
              role="option"
              aria-selected={current === value}
              tabIndex={tabStop(i, chosen)}
              aria-label={t(`Symbol ${name}`, `Icon ${name}`)}
              title={iconLibrary[name]}
              onClick={() => onSelect(value)}
            >
              {tinted ? <Symbol size={22} weight="bold" /> : <Symbol size={22} color={color} weight="duotone" />}
            </button>
          );
        })}
        {!names.length && <p className="muted">{t("Kein Symbol gefunden.", "No icon found.")}</p>}
      </div>
    </div>
  );
}
