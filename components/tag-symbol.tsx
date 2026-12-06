// A tag's icon in its chip (#948): an emoji, or a symbol of the icon
// library drawn in the chip's text colour (the tag's colour). Nothing
// without an icon, so such chips look as before. The symbols come from
// components/library-icons.tsx, which the shell loads anyway (PageIcon).
import { libraryIcons } from "./library-icons";
import { tagIconName } from "@/lib/tag-look";

export function TagSymbol({ icon, size = 12 }: { icon?: string | null; size?: number }) {
  if (!icon) return null;
  const name = tagIconName(icon);
  if (name) {
    const Symbol = libraryIcons[name];
    return Symbol ? <Symbol className="page-tag-icon" size={size} weight="bold" aria-hidden="true" /> : null;
  }
  if (icon.startsWith("icon:")) return null;
  return (
    <span className="page-tag-icon page-tag-emoji" aria-hidden="true">
      {icon}
    </span>
  );
}
