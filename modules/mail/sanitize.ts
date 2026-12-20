// HTML of incoming mail, made safe to show (with DOMPurify). On top of what
// DOMPurify removes (scripts, event handlers, javascript: URLs), mail needs
// more: no forms, frames, objects or <base>; nothing loads from the network
// unless the person allows it (remote images and CSS url() are tracking
// pixels); links open outside with no referrer; cid: images point at the
// blob URLs of the message's own parts. The UI shows the result in a
// sandboxed frame with a strict CSP as well, so this is not the only line.

import createDOMPurify, { type DOMPurify as DOMPurifyInstance, type WindowLike } from "dompurify";

export interface SanitizeOptions {
  /** Load remote images and CSS (the person clicked "show images"). */
  allowRemote?: boolean;
  /** Content-ID (without angle brackets) → blob: URL of the inline part. */
  cidMap?: Record<string, string>;
  /** The window to sanitize with (tests pass a happy-dom window); default globalThis.window. */
  window?: WindowLike;
}

export interface SanitizeResult {
  html: string;
  /** Remote images, backgrounds and stylesheets that were blocked. */
  blockedRemote: number;
}

/** Shown in place of a blocked remote image: a transparent 1×1 GIF. */
export const BLOCKED_IMAGE = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const FORBID_TAGS = ["script", "form", "input", "button", "select", "option", "textarea", "iframe", "frame", "frameset", "object", "embed", "applet", "base", "meta", "link", "portal", "noscript", "template", "dialog", "math", "svg"];
const FORBID_ATTR = ["action", "formaction", "ping", "srcdoc", "autofocus", "http-equiv"];
const URL_ATTRS = ["src", "srcset", "background", "poster", "lowsrc", "dynsrc", "data"];

const REMOTE = /^(https?:)?\/\//i;
const SAFE_DATA_IMAGE = /^data:image\/(png|gif|jpe?g|webp|bmp|avif);base64,[a-z0-9+/=\s]+$/i;

interface Context {
  allowRemote: boolean;
  cidMap: Record<string, string>;
  blocked: number;
}

let context: Context | null = null;
const instances = new WeakMap<WindowLike, DOMPurifyInstance>();

/** Protocol-relative URLs ("//host/x") load over https. */
const absolute = (url: string) => (url.startsWith("//") ? `https:${url}` : url);

function blobFor(cid: string, map: Record<string, string>): string | null {
  const key = decodeURIComponent(cid.replace(/^cid:/i, "")).replace(/^<|>$/g, "");
  const url = map[key];
  return url && /^blob:/i.test(url) ? url : null;
}

/** Rewrites url(…) in CSS: cid → blob, remote → blocked, anything else (javascript:, relative) → dropped. */
/** CSS escapes (u\72l(, \40import) decoded first, so they cannot hide url() or @import. */
function decodeCssEscapes(css: string): string {
  return css.replace(/\\([0-9a-f]{1,6})\s?|\\([^\n0-9a-f])/gi, (_, hex: string | undefined, char: string | undefined) => {
    if (char !== undefined) return char;
    const code = parseInt(hex!, 16);
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
  });
}

function cleanCss(css: string, ctx: Context): string {
  let value = decodeCssEscapes(css)
    // No @import (loads more CSS), no legacy script hooks.
    .replace(/@import[^;]*;?/gi, () => {
      ctx.blocked++;
      return "";
    })
    .replace(/expression\s*\(/gi, "(")
    .replace(/-moz-binding|behavior\s*:/gi, "");
  value = value.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (_, __, target: string) => {
    const url = target.trim();
    if (/^cid:/i.test(url)) {
      const blob = blobFor(url, ctx.cidMap);
      return blob ? `url('${blob}')` : "none";
    }
    if (SAFE_DATA_IMAGE.test(url)) return `url('${url}')`;
    if (REMOTE.test(url) && ctx.allowRemote) return `url('${absolute(url).replace(/['"\\()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)}')`;
    if (REMOTE.test(url)) ctx.blocked++;
    return "none";
  });
  // image-set() and unquoted remote references outside url().
  value = value.replace(/image-set\([^)]*\)/gi, "none");
  return value;
}

function cleanUrlAttribute(element: Element, name: string, ctx: Context) {
  const value = element.getAttribute(name);
  if (value === null) return;
  const url = value.trim();
  if (name === "srcset") {
    // Too easy to smuggle remote candidates: keep only when remote is allowed and every candidate is https.
    const ok = ctx.allowRemote && url.split(",").every((candidate) => /^\s*https?:\/\//i.test(candidate));
    if (!ok) {
      if (REMOTE.test(url) || /https?:/i.test(url)) ctx.blocked++;
      element.removeAttribute(name);
    }
    return;
  }
  if (/^cid:/i.test(url)) {
    const blob = blobFor(url, ctx.cidMap);
    if (blob) element.setAttribute(name, blob);
    else element.removeAttribute(name);
    return;
  }
  if (SAFE_DATA_IMAGE.test(url) && (name === "src" || name === "background")) return;
  if (REMOTE.test(url) && ctx.allowRemote) {
    element.setAttribute(name, absolute(url));
    return;
  }
  if (REMOTE.test(url)) {
    ctx.blocked++;
    element.setAttribute("data-remote-blocked", "");
    if (name === "src" && element.tagName === "IMG") {
      element.setAttribute(name, BLOCKED_IMAGE);
      return;
    }
  }
  element.removeAttribute(name);
}

function instance(win: WindowLike): DOMPurifyInstance {
  const existing = instances.get(win);
  if (existing) return existing;
  const purify = createDOMPurify(win);
  purify.addHook("uponSanitizeElement", (node, data) => {
    if (!context) return;
    if (data.tagName === "style" && node.textContent) node.textContent = cleanCss(node.textContent, context);
  });
  purify.addHook("afterSanitizeAttributes", (node) => {
    const ctx = context;
    if (!ctx) return;
    if (!(node instanceof win.Element)) return;
    const element = node;
    for (const name of URL_ATTRS) if (element.hasAttribute?.(name)) cleanUrlAttribute(element, name, ctx);
    const style = element.getAttribute?.("style");
    if (style) element.setAttribute("style", cleanCss(style, ctx));
    if (element.tagName === "A" || element.tagName === "AREA") {
      const href = (element.getAttribute("href") ?? "").trim();
      if (href && !/^(https?:|mailto:|tel:|#)/i.test(href)) element.removeAttribute("href");
      if (element.hasAttribute("href") && !href.startsWith("#")) {
        element.setAttribute("target", "_blank");
        element.setAttribute("rel", "noopener noreferrer");
      } else element.removeAttribute("target");
    } else if (element.hasAttribute?.("target")) element.removeAttribute("target");
  });
  instances.set(win, purify);
  return purify;
}

/** Sanitizes the HTML of an incoming message. */
export function sanitizeMailHtml(html: string, options: SanitizeOptions = {}): SanitizeResult {
  const win = options.window ?? ("window" in globalThis ? globalThis.window : undefined);
  if (!win) throw new Error("sanitizeMailHtml needs a DOM window");
  const purify = instance(win);
  const ctx: Context = { allowRemote: !!options.allowRemote, cidMap: options.cidMap ?? {}, blocked: 0 };
  context = ctx;
  try {
    const clean = purify.sanitize(html, {
      USE_PROFILES: { html: true },
      WHOLE_DOCUMENT: false,
      FORBID_TAGS,
      FORBID_ATTR,
      ADD_TAGS: ["style"],
      ADD_ATTR: ["target"],
      ALLOW_DATA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
      FORCE_BODY: true,
      RETURN_TRUSTED_TYPE: false,
    });
    return { html: String(clean), blockedRemote: ctx.blocked };
  } finally {
    context = null;
  }
}
