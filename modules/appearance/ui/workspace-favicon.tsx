"use client";
// The browser tab's icon in a workspace's accent (#277) or its own icon
// (#1127): while a workspace
// with its own accent is open, the page's icon links point to the mark in
// that colour (an SVG data URL, modules/appearance/workspace-theme.ts faviconHref); without
// one, or when leaving, they point back to Flowplan's own icons. Only the
// tab: the web app manifest and the apple-touch-icon – the installed apps'
// icons – stay Flowplan's.
import { useSubscription } from "@/modules/ui/ui/effects";
import { faviconHref, type WorkspaceTheme } from "@/modules/appearance/workspace-theme";

// The workspace's own icon (#1127, modules/publishing/branding.ts) comes first: its SVG,
// else its 32 px picture.
export function WorkspaceFavicon({ theme, icon }: { theme: WorkspaceTheme | null | undefined; icon?: { svg: string | null; png32: string } | null }) {
  const own = icon ? (icon.svg ?? icon.png32) : null;
  const href = own ?? faviconHref(theme);
  const type = own && !icon?.svg ? "image/png" : "image/svg+xml";
  useSubscription(() => {
    if (!href) return () => {};
    // rel~="icon" matches "icon" and "shortcut icon", not "apple-touch-icon".
    const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')];
    const before = links.map((l) => ({ link: l, href: l.getAttribute("href"), type: l.getAttribute("type"), sizes: l.getAttribute("sizes") }));
    for (const link of links) {
      link.setAttribute("href", href);
      link.setAttribute("type", type);
      if (link.hasAttribute("sizes")) link.setAttribute("sizes", "any");
    }
    return () => {
      for (const { link, href, type, sizes } of before) {
        for (const [name, value] of [["href", href], ["type", type], ["sizes", sizes]] as const) {
          if (value === null) link.removeAttribute(name);
          else link.setAttribute(name, value);
        }
      }
    };
  }, [href, type]);
  return null;
}
