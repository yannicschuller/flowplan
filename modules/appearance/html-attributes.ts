// What <html> carries besides React's own attributes: light or dark
// (modules/appearance/theme.ts), the apps' bars and safe areas (modules/mobile/app-safe-areas.ts), the
// desktop app's window frame (its preload: data-desktop-titlebar and
// --desktop-titlebar-inset-left, app/desktop-chrome.css). Scripts in <head>
// and the apps set it before React starts.
//
// When the server's page and the first render differ, React builds the whole
// document anew and takes every attribute off <html> it did not set itself.
// The desktop app's traffic lights then lay over the logo, as the page left
// no room for them any more (#1543). So the page notes the attributes before
// React starts and puts them back after such a rebuild
// (modules/appearance/ui/html-attributes.tsx).

// The start page's placeholder (modules/app-shell/route-pending.ts): gone on purpose once
// the app shows.
const TRANSIENT = new Set(["data-route-pending", "data-route-shape"]);

export type HtmlAttributes = { attributes: [string, string][]; style: [string, string][] };

type Root = Pick<HTMLElement, "attributes" | "hasAttribute" | "setAttribute" | "style">;

export function readHtmlAttributes(root: Root): HtmlAttributes {
  return {
    attributes: Array.from(root.attributes)
      .filter((a) => a.name.startsWith("data-") && !TRANSIENT.has(a.name))
      .map((a) => [a.name, a.value]),
    style: Array.from(root.style, (name) => [name, root.style.getPropertyValue(name)]),
  };
}

// Puts them back when all of them are gone, which only a rebuild does; one
// that went on its own (the desktop app left full screen) stays away.
export function restoreHtmlAttributes(root: Root, noted: HtmlAttributes) {
  if (!noted.attributes.length || noted.attributes.some(([name]) => root.hasAttribute(name))) return false;
  for (const [name, value] of noted.attributes) root.setAttribute(name, value);
  // The CSSOM, not a style attribute: the Content Security Policy stays as it is.
  for (const [name, value] of noted.style) if (!root.style.getPropertyValue(name)) root.style.setProperty(name, value);
  return true;
}
