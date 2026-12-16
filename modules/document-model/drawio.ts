// draw.io diagrams in documents (#110). The block (modules/document-model/drawio-node.ts)
// keeps the diagram's XML and a picture of it (SVG, cleaned by
// modules/document-model/drawio-svg.ts). Editing opens draw.io in embed mode in a frame
// (modules/drawio/ui/drawio-editor.tsx), talking JSON over postMessage
// (https://www.drawio.com/doc/faq/embed-mode); reading only shows the
// stored picture, draw.io is never loaded for it.
//
// Flowplan ships draw.io (#454): the web app of a pinned jgraph/drawio
// release, served from Flowplan's own origin under /drawio/<version>/
// (app/drawio/[...path]/route.ts, modules/drawio/drawio-bundle.ts), works without any
// external host and offline (public/sw.js). DRAWIO_URL names another
// draw.io instead, e.g. an own jgraph/drawio container or
// https://embed.diagrams.net; without the shipped copy (a development
// checkout without scripts/drawio-fetch.mjs) the public
// https://embed.diagrams.net. Shared by server and browser, without
// dependencies (the proxy reads it for frame-src).

import { z } from "zod";
import { isOneOf } from "@/modules/shared/is-one-of";
import type { DrawioConfig } from "@/modules/shared/drawio-types";
import { storedObject } from "@/modules/shared/stored-object";
export type { DrawioConfig } from "@/modules/shared/drawio-types";
export const DEFAULT_DRAWIO_URL = "https://embed.diagrams.net";
// Where the shipped copy is served; the version keeps the browser's and the
// service worker's copies of different releases apart.
export const DRAWIO_BUNDLE_PATH = "/drawio/";
export const DRAWIO_OFFLINE_LIST = "flowplan-offline.json";
export const isDrawioVersion = (value: z.JSONType | undefined): value is string => typeof value === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value);
export const bundledDrawioUrl = (version: string) => `${DRAWIO_BUNDLE_PATH}${version}/`;
// Hosts of the public service: the editor tells that the diagram is sent
// there while editing.
const PUBLIC_HOSTS = /(^|\.)(diagrams\.net|draw\.io|drawio\.com)$/i;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

// Each diagram's limits, so that a page stays within the 2 MB of HTML the
// rest of Flowplan accepts (imports, templates, versions).
export const MAX_DRAWIO_XML = 800_000;
export const MAX_DRAWIO_SVG = 800_000;

export const DRAWIO_THEMES = ["auto", "light", "dark"] as const;
export type DrawioTheme = (typeof DRAWIO_THEMES)[number];
// draw.io's interfaces (its ui= parameter).
export const DRAWIO_UIS = ["kennedy", "min", "sketch"] as const;
export type DrawioUi = (typeof DRAWIO_UIS)[number];

// The checked address: HTTPS, plain HTTP only on this machine (a local
// container while developing); no user name or password. An address that
// fails the check switches draw.io off instead of falling back to the
// public service – the operator meant to keep diagrams in house.
// bundled: the version of the shipped copy (modules/drawio/drawio-bundle.ts), null
// when this server has none.
export function drawioConfig(
  raw: string | undefined = globalThis.process?.env.DRAWIO_URL,
  bundled: string | null = null,
): DrawioConfig | null {
  const set = (raw ?? "").trim();
  if (!set && isDrawioVersion(bundled)) return { url: bundledDrawioUrl(bundled), origin: "", external: false, bundled };
  const value = set || DEFAULT_DRAWIO_URL;
  const config = parseDrawioUrl(value);
  if (!config && !warned.has(value)) {
    warned.add(value);
    console.warn(`DRAWIO_URL "${value}" is not usable (https://…, or http:// only for localhost); draw.io diagrams are switched off.`);
  }
  return config;
}
const warned = new Set<string>();
function parseDrawioUrl(value: string): DrawioConfig | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname.toLowerCase()))) return null;
  const path = url.pathname.replace(/\/+$/, "");
  return { url: `${url.origin}${path}/`, origin: url.origin, external: PUBLIC_HOSTS.test(url.hostname) };
}

// The configuration in the browser: the shipped copy's path completed with
// the page's origin (draw.io runs same-origin, see
// app/drawio/[...path]/route.ts). Others stay as the server sent them.
export function resolveDrawioConfig(config: DrawioConfig | null | undefined, origin: string): DrawioConfig | null {
  if (!config) return null;
  if (!config.bundled || !config.url.startsWith("/")) return config;
  return { ...config, url: `${origin}${config.url}`, origin };
}

// The shipped copy talks to nobody but Flowplan (#454): stealth and
// lockdown switch off draw.io's logging, version pings and every online
// service (Google Drive, OneDrive, GitHub, GitLab, Trello, Microsoft 365,
// export and icon servers, remote images – draw.io's Init.js and
// EditorUi.isOffline); pwa=0 keeps draw.io's own service worker away
// (offline=1 would install it – Flowplan's public/sw.js keeps the files
// instead). The Content Security Policy of /drawio (modules/drawio/drawio-bundle.ts)
// enforces the same in the browser.
export const BUNDLED_DRAWIO_PARAMS = { stealth: "1", lockdown: "1", pwa: "0" } as const;

// The editor's address: embed mode with JSON messages, a spinner while
// loading, one "Save & exit" button, the chosen interface and theme and
// Flowplan's language.
export function drawioEditorUrl(config: DrawioConfig, options: { ui?: string; dark?: boolean; lang?: string } = {}) {
  const ui = isOneOf(DRAWIO_UIS, options.ui) ? options.ui : "kennedy";
  const params = new URLSearchParams({
    embed: "1",
    proto: "json",
    spin: "1",
    ui,
    dark: options.dark ? "1" : "0",
    saveAndExit: "1",
    noSaveBtn: "1",
    noExitBtn: "0",
    // draw.io clears its "modified" flag as soon as it posts "save". When
    // Flowplan then refuses the save (diagram changed meanwhile, too large),
    // draw.io's own Exit would close without asking and lose the edits (#890).
    keepmodified: "1",
    libraries: "1",
    ...(!!config.bundled && BUNDLED_DRAWIO_PARAMS),
  });
  if (options.lang && /^[a-z]{2}(-[a-z]{2})?$/i.test(options.lang)) params.set("lang", options.lang.toLowerCase());
  return `${config.url}?${params}`;
}

// The theme draw.io opens with: the person's choice, or Flowplan's.
export const drawioDark = (theme: DrawioTheme, appDark: boolean) => (theme === "auto" ? appDark : theme === "dark");

// Messages from draw.io (JSON text). Anything else is ignored.
export type DrawioMessage =
  | { event: "init" }
  | { event: "load" }
  | { event: "autosave"; xml: string }
  | { event: "save"; xml: string; exit: boolean }
  | { event: "export"; data: string; xml: string }
  | { event: "exit"; modified: boolean };
export function parseDrawioMessage(data: z.JSONType | undefined): DrawioMessage | null {
  const raw = z
    .string()
    .max(2 * (MAX_DRAWIO_XML + MAX_DRAWIO_SVG) + 10_000)
    .safeParse(data);
  if (!raw.success) return null;
  let message: { event?: z.JSONType; xml?: z.JSONType; data?: z.JSONType; exit?: z.JSONType; modified?: z.JSONType };
  try {
    message = JSON.parse(raw.data);
  } catch {
    return null;
  }
  if (!storedObject.safeParse(message).success) return null;
  const text = (value: z.JSONType | undefined) => z.string().safeParse(value).data ?? "";
  switch (message.event) {
    case "init":
    case "load":
      return { event: message.event };
    case "autosave":
      return { event: "autosave", xml: text(message.xml) };
    case "save":
      return { event: "save", xml: text(message.xml), exit: message.exit === true };
    case "export":
      return { event: "export", data: text(message.data), xml: text(message.xml) };
    case "exit":
      return { event: "exit", modified: message.modified === true };
  }
  return null;
}

// The SVG text of an export's data address (data:image/svg+xml;base64,…
// or URL-encoded), or "" when it is none.
export function svgFromDataUrl(data: string): string {
  const match = /^data:image\/svg\+xml(;[^,]*)?,/i.exec(data);
  if (!match) return /^\s*(<\?xml[^>]*>\s*)?(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(data) ? data : "";
  const body = data.slice(match[0].length);
  try {
    if (/;base64/i.test(match[1] || "")) {
      const binary = atob(body);
      return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
    }
    return decodeURIComponent(body);
  } catch {
    return "";
  }
}

// The stored picture as an address for an <img>: no scripts run and nothing
// loads in a picture, whatever the SVG holds.
export const drawioImageUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const attributeText = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("\n", "&#10;");
// A .drawio.svg file (exports): the picture with the diagram in its
// content attribute, as draw.io writes it – draw.io opens it for editing
// again, any viewer shows the picture.
export function drawioSvgFile(svg: string, xml: string): string {
  const body = svg.replace(/^[\s\S]*?(?=<svg[\s>])/i, "");
  if (!/^<svg[\s>]/i.test(body)) return "";
  const root = body.replace(/^<svg\b([^>]*?)\s+content="[^"]*"/i, "<svg$1");
  const withContent = xml ? root.replace(/^<svg\b/i, `<svg content="${attributeText(xml)}"`) : root;
  return `<?xml version="1.0" encoding="UTF-8"?>\n${withContent}`;
}

// Diagram XML as draw.io saves it (<mxfile>, or a bare <mxGraphModel>).
export const isDrawioXml = (text: string) => /^\s*<(mxfile|mxGraphModel)[\s>]/.test(text) && text.length <= MAX_DRAWIO_XML;
