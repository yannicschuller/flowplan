// The pictures of a branding (#1127, modules/publishing/branding.ts): what a file is
// (from its bytes, never its name or the browser's type), the limits of
// each slot, and the icon sizes browsers and installed apps need, drawn
// with sharp (modules/platform/sharp-module.ts) from one PNG/WebP of at least 512 px
// or an SVG:
//
//   icon-32        the browser tab (PNG)
//   icon-180       apple-touch-icon (PNG, on white: iOS fills transparency black)
//   icon-192       web app manifest, notifications (PNG)
//   icon-512       web app manifest, link previews (PNG)
//   icon-maskable  web app manifest, purpose "maskable" (PNG, the picture in
//                  the inner 80 % on white)
//   icon           the cleaned SVG itself, when the source was one (tab)
import { sanitizeBrandSvg, MAX_BRAND_SVG } from "./brand-svg";
import { sharpModule } from "@/modules/platform/sharp-module";
import { HttpError } from "@/modules/platform/http-error";

export type BrandImageType = "svg" | "png" | "webp" | "jpeg";
export const BRAND_MIME = { svg: "image/svg+xml", png: "image/png", webp: "image/webp", jpeg: "image/jpeg" } satisfies Record<BrandImageType, string>;

// What may be uploaded into which slot, and how large it may be.
export const BRAND_SLOTS = {
  logo: { types: ["svg", "png", "webp"] satisfies BrandImageType[], bytes: 1024 * 1024 },
  icon: { types: ["svg", "png", "webp"] satisfies BrandImageType[], bytes: 2 * 1024 * 1024 },
  background: { types: ["png", "webp", "jpeg"] satisfies BrandImageType[], bytes: 5 * 1024 * 1024 },
} as const;
export type BrandUploadSlot = keyof typeof BRAND_SLOTS;
export const BRAND_UPLOAD_SLOTS = Object.keys(BRAND_SLOTS).filter((slot): slot is BrandUploadSlot => Object.hasOwn(BRAND_SLOTS, slot));
// The icon sizes drawn from the uploaded icon.
export const ICON_SIZES = { "icon-32": 32, "icon-180": 180, "icon-192": 192, "icon-512": 512, "icon-maskable": 512 } as const;
export type IconSlot = keyof typeof ICON_SIZES;
// Every slot that can be stored (and served).
export const BRAND_STORED_SLOTS = ["logo", "icon", "background", ...Object.keys(ICON_SIZES)] as const;
export type BrandStoredSlot = (typeof BRAND_STORED_SLOTS)[number];
// The smallest raster icon accepted, and the largest edge of any picture.
export const MIN_ICON_PX = 512;
export const MAX_EDGE_PX = 8192;

// The type of a file from its first bytes; null for anything else.
export function sniffBrandImage(bytes: Buffer): BrandImageType | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  // Text: an SVG document (a declaration, comments or a DOCTYPE may come first).
  if (bytes.length <= MAX_BRAND_SVG && !bytes.includes(0)) {
    const head = bytes.toString("utf8", 0, Math.min(bytes.length, 4096)).replace(/^﻿/, "");
    if (/^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(head)) return "svg";
  }
  return null;
}

export type BrandFile = { mime: string; data: Buffer };

async function sharpOrRefuse() {
  const sharp = await sharpModule();
  if (!sharp) throw new HttpError(503, "Bilder lassen sich auf diesem Server nicht verarbeiten.");
  return sharp;
}

// A checked upload of one slot: the cleaned SVG or the re-encoded picture
// (without metadata), and for an icon every size. Refuses wrong types, too
// large files and raster icons below 512 px.
export async function prepareBrandUpload(slot: BrandUploadSlot, bytes: Buffer): Promise<Partial<Record<BrandStoredSlot, BrandFile>>> {
  const limits = BRAND_SLOTS[slot];
  if (bytes.length > limits.bytes) throw new HttpError(413, slot === "logo" ? "Höchstens 1 MB." : slot === "icon" ? "Höchstens 2 MB." : "Höchstens 5 MB.");
  const type = sniffBrandImage(bytes);
  if (!type || !limits.types.some((allowed) => allowed === type))
    throw new HttpError(400, slot === "background" ? "Bitte ein PNG-, WebP- oder JPEG-Bild hochladen." : "Bitte ein SVG-, PNG- oder WebP-Bild hochladen.");
  let source: Buffer;
  let stored: BrandFile;
  if (type === "svg") {
    const clean = sanitizeBrandSvg(bytes.toString("utf8"));
    if (!clean) throw new HttpError(400, "Diese SVG-Datei lässt sich nicht verwenden.");
    source = Buffer.from(clean);
    stored = { mime: BRAND_MIME.svg, data: source };
  } else {
    const sharp = await sharpOrRefuse();
    let meta;
    try {
      meta = await sharp(bytes, { limitInputPixels: MAX_EDGE_PX * MAX_EDGE_PX }).metadata();
    } catch {
      throw new HttpError(400, "Das Bild lässt sich nicht lesen.");
    }
    const width = meta.width || 0;
    const height = meta.height || 0;
    if (!width || !height || width > MAX_EDGE_PX || height > MAX_EDGE_PX) throw new HttpError(400, "Das Bild ist zu groß oder lässt sich nicht lesen.");
    if (slot === "icon" && Math.min(width, height) < MIN_ICON_PX) throw new HttpError(400, "Das Symbol braucht mindestens 512 × 512 Pixel (oder ein SVG).");
    // Anew, without metadata (camera, location, colour profiles' names);
    // at most 2048 px on the longer edge (the background 2560 px).
    const edge = slot === "background" ? 2560 : 2048;
    const image = sharp(bytes, { limitInputPixels: MAX_EDGE_PX * MAX_EDGE_PX }).rotate().resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true });
    source =
      type === "png" ? await image.png().toBuffer() : type === "webp" ? await image.webp({ quality: 90 }).toBuffer() : await image.jpeg({ quality: 85, mozjpeg: true }).toBuffer();
    stored = { mime: BRAND_MIME[type], data: source };
  }
  if (slot !== "icon") return { [slot]: stored };
  return { icon: stored, ...(await iconSet(source)) };
}

// The icon in every size (ICON_SIZES) from a cleaned SVG or a raster picture.
export async function iconSet(source: Buffer): Promise<Record<IconSlot, BrandFile>> {
  const sharp = await sharpOrRefuse();
  const png = async (size: number, options: { background?: string; inset?: number } = {}) => {
    const inner = Math.round(size * (options.inset ?? 1));
    let picture: Buffer;
    try {
      picture = await sharp(source, { density: 300, limitInputPixels: MAX_EDGE_PX * MAX_EDGE_PX })
        .resize({ width: inner, height: inner, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
    } catch {
      throw new HttpError(400, "Das Symbol lässt sich nicht verarbeiten.");
    }
    const pad = Math.floor((size - inner) / 2);
    const canvas = sharp({ create: { width: size, height: size, channels: 4, background: options.background ?? { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: picture, top: pad, left: pad }]);
    return { mime: BRAND_MIME.png, data: await canvas.png().toBuffer() };
  };
  return {
    "icon-32": await png(32),
    "icon-180": await png(180, { background: "#ffffff" }),
    "icon-192": await png(192),
    "icon-512": await png(512),
    "icon-maskable": await png(512, { background: "#ffffff", inset: 0.8 }),
  };
}
