import { HIDE_EXTERNAL_LINK_ICON_CLASS } from "./external-link-icon-pref";
import { publicAppearanceClasses, type PublicAppearance } from "./public-appearance";

// The classes on a published page's root (components/public-page.tsx):
// full width (database pages always, like in the app – #391) and – when
// the publication says
// so (#217, publications.external_link_icon) – no arrow after links to the
// web (app/globals.css), and the page icon next to the title and done tasks
// without the line when the person who shared or published it sees them
// so (#526, lib/public-appearance.ts). Classes, never a style attribute
// (strict CSP).
export function publicPageClass({
  wide,
  externalLinkIcon,
  database = false,
  appearance,
}: {
  wide: boolean;
  externalLinkIcon: boolean;
  database?: boolean;
  appearance?: PublicAppearance;
}) {
  return [
    "public-page",
    (wide || database) && "public-wide",
    database && "public-database",
    !externalLinkIcon && HIDE_EXTERNAL_LINK_ICON_CLASS,
    ...(appearance ? publicAppearanceClasses(appearance) : []),
  ]
    .filter(Boolean)
    .join(" ");
}
