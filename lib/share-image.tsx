// The preview image a messenger or social network shows for a shared link
// (flowplan#1547): Flowplan's indigo, the page's title and a picture of it.
// The same file is in every Flowplan site – change it everywhere together.
//
// `next/og` asks Google Fonts and a CDN for characters its fonts lack, with
// the text in the address. Nothing of a title may leave the server that way,
// so drawable() lets through only what the fonts here can draw.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";

export const SHARE_IMAGE_SIZE = { width: 1200, height: 630 };

export type ShareImage = {
  // After "flowplan" in the head: "Docs", "Marketplace"; none on the website.
  site?: string;
  title: string;
  text?: string;
  // The line at the bottom: the section, the kind of a template, an address.
  meta?: string;
  // A picture of the page (any format sharp reads), shown from its top left.
  picture?: Buffer | null;
};

// Latin with its accents, digits, and the punctuation the fonts have.
const DRAWABLE = /[^\u0020-\u007e\u00a0-\u017f\u2013\u2014\u2018-\u201a\u201c-\u201e\u2022\u2026\u20ac]/gu;
const PICTOGRAPH = /[\p{Extended_Pictographic}\u200d\ufe0f\u{1f3fb}-\u{1f3ff}]/gu;

// The text without emoji; null when the fonts cannot draw it (Cyrillic,
// Chinese …) or nothing is left.
export function drawable(text: string | null | undefined) {
  const plain = String(text ?? "").normalize("NFC").replace(PICTOGRAPH, "").replace(/\s+/g, " ").trim();
  if (!plain || plain.replace(DRAWABLE, "").length !== plain.length) return null;
  return plain;
}

const cut = (text: string, max: number) => {
  if (text.length <= max) return text;
  const short = text.slice(0, max - 1);
  const space = short.lastIndexOf(" ");
  return `${short.slice(0, space > max * 0.6 ? space : undefined).replace(/[\s,;:–—-]+$/, "")}…`;
};
// As large as the text allows: its length for the lines, its longest word
// for the column's width.
const COLUMN = 500;
export function titleSize(title: string) {
  const byLength = title.length <= 14 ? 100 : title.length <= 26 ? 78 : title.length <= 44 ? 62 : 50;
  const longest = Math.max(...title.split(/[\s-]+/).map((word) => word.length));
  return Math.max(34, Math.min(byLength, Math.floor(COLUMN / (longest * 0.6))));
}

let fonts: Promise<{ name: string; data: Buffer; weight: 400 | 700; style: "normal" }[]> | null = null;
const loadFonts = () =>
  (fonts ??= Promise.all(
    (["regular", "bold"] as const).flatMap((weight) =>
      ["", "-ext"].map(async (part) => ({
        name: part ? "Instrument Sans Ext" : "Instrument Sans",
        data: await readFile(join(process.cwd(), "assets/share", `share${part}-${weight}.woff`)),
        weight: weight === "bold" ? (700 as const) : (400 as const),
        style: "normal" as const,
      })),
    ),
  ).catch((error) => {
    fonts = null;
    throw error;
  }));

const svg = (viewBox: string, content: string) =>
  `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${content}</svg>`).toString("base64")}`;
const LAYERS = `<path d="M16 6.8 25.2 11.4 16 16 6.8 11.4Z" fill="#fff"/><g fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M6.8 16 16 20.6 25.2 16" opacity=".72"/><path d="M6.8 20.6 16 25.2 25.2 20.6" opacity=".42"/></g>`;
const MARK = svg("5 5 22 22", LAYERS);
// Without a picture: the mark's layers, large.
const STACK = svg(
  "0 0 620 560",
  `<g fill="#fff"><path d="M310 270 600 415 310 560 20 415Z" opacity=".12"/><path d="M310 140 600 285 310 430 20 285Z" opacity=".2"/><path d="M310 10 600 155 310 300 20 155Z" opacity=".92"/></g>`,
);

async function framed(picture: Buffer) {
  try {
    const png = await sharp(picture, { limitInputPixels: 40_000_000 })
      .resize(1408, 880, { fit: "cover", position: "left top" })
      .flatten({ background: "#fcfbf8" })
      .png({ compressionLevel: 3 })
      .toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}

export async function renderShareImage(input: ShareImage): Promise<Buffer> {
  const title = cut(drawable(input.title) ?? "Flowplan", 90);
  const text = drawable(input.text);
  const meta = drawable(input.meta);
  const picture = input.picture ? await framed(input.picture) : null;
  const response = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", overflow: "hidden", background: "linear-gradient(135deg, #3b3fd8, #6a3fe0)", color: "#fff", fontFamily: "Instrument Sans, Instrument Sans Ext" }}>
        {picture ? (
          <img src={picture} width={704} height={440} alt="" style={{ position: "absolute", left: 630, top: 116, borderRadius: 16, transform: "rotate(-4deg)", boxShadow: "0 34px 80px rgba(20, 10, 90, 0.45)" }} />
        ) : (
          <img src={STACK} width={560} height={506} alt="" style={{ position: "absolute", left: 610, top: 62 }} />
        )}
        <div style={{ position: "absolute", left: 64, top: 56, bottom: 56, width: COLUMN, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", fontSize: 32 }}>
            <img src={MARK} width={46} height={46} alt="" />
            <span style={{ marginLeft: 12, fontWeight: 700, letterSpacing: -0.6 }}>flowplan</span>
            {input.site ? <span style={{ marginLeft: 12, color: "#d3d2ff" }}>{input.site}</span> : null}
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: titleSize(title), fontWeight: 700, letterSpacing: titleSize(title) * -0.035, lineHeight: 1.02 }}>{title}</div>
            {text ? <div style={{ marginTop: 22, fontSize: 30, lineHeight: 1.32, color: "#e2e1ff" }}>{cut(text, title.length > 44 ? 60 : 96)}</div> : null}
          </div>
          <div style={{ display: "flex", minHeight: 32, fontSize: 25, fontWeight: 700 }}>{meta ? cut(meta, 38) : ""}</div>
        </div>
      </div>
    ),
    { ...SHARE_IMAGE_SIZE, fonts: await loadFonts() },
  );
  return Buffer.from(await response.arrayBuffer());
}

// The same page is asked for by many messengers at once: a few finished
// images stay in memory, and one that is being drawn is drawn once.
const KEPT = 60;
const kept = new Map<string, Promise<Buffer>>();
export function keptShareImage(key: string, input: () => ShareImage | Promise<ShareImage>) {
  const known = kept.get(key);
  if (known) return known;
  const drawn = Promise.resolve().then(input).then(renderShareImage);
  kept.set(key, drawn);
  drawn.catch(() => kept.delete(key));
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return drawn;
}

export const shareImageResponse = (image: Buffer) =>
  new Response(new Uint8Array(image), { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
