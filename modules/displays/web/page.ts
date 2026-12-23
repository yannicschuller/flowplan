// The display in a browser (#1474, docs/specs/displays.md): /display, for
// smart TVs, Fire TV, a Raspberry Pi or a tablet next to a door. A page of
// its own beside the app – no app shell, no React, none of its styles and
// scripts, only its typefaces (public/fonts.css): old television browsers (Chrome 68) could not run them, and it
// stays open for weeks. Its script and styles are built from client/ by
// scripts/display-page.mjs into public/display (npm run regen).
//
// Policy: only the page's own files, nothing inline. Sizes that come from
// data (a bar's height) are set through the CSSOM, which the policy allows.
import type { Locale } from "@/modules/i18n/i18n";
import { displayTexts } from "./texts";
import { DISPLAY_ASSETS } from "./assets";

// `media`: the media server's addresses (modules/instance/media-config.ts), for the
// room's calls and shared screens.
export const displayPolicy = (media: string[] = []) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    `connect-src ${["'self'", ...media].join(" ")}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

const text = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function displayPage(locale: Locale, name: string, version: string) {
  // As text of an element, never as a script: "<" escaped, so no text ends it.
  const data = JSON.stringify({ version, lang: locale, live: DISPLAY_ASSETS.live, texts: displayTexts(locale) }).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="${text(locale)}" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#000000">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<title>${text(name)}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="manifest" href="/display/manifest.webmanifest">
<link rel="stylesheet" href="/fonts.css">
<link rel="stylesheet" href="/display/display.css?v=${DISPLAY_ASSETS.css}">
</head>
<body>
<div id="display"><p class="too-old">This browser is too old for a K-Note display (it needs Chrome 68, Safari 12 or Firefox 78, or newer), or JavaScript is switched off.</p></div>
<script type="application/json" id="display-data">${data}</script>
<script src="/display/display.js?v=${DISPLAY_ASSETS.js}" defer></script>
</body>
</html>
`;
}
