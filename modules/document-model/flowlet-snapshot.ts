// A Flowlet's still picture (#1318, docs/specs/flowlets.md "Snapshots,
// templates"): a small tree of plain parts a Flowlet hands over, shown
// where its frame never runs – published pages, share links, exports, print.
// Never HTML: this module checks the tree strictly and turns it into HTML,
// escaping every text. Stored apart from the document (modules/flowlets/flowlet-
// snapshots.ts). No server imports.
import { z } from "zod";
import { byteLength } from "@/modules/shared/plugin-protocol";

// The JSON of a whole snapshot, pictures included.
export const MAX_SNAPSHOT_BYTES = 100 * 1024;
export const MAX_SNAPSHOT_PARTS = 100;
export const MAX_SNAPSHOT_IMAGES = 5;
export const MAX_SNAPSHOT_IMAGE_EDGE = 4096;

// Characters no document needs and Word's XML does not allow (controls,
// lone surrogates, non-characters), and marks that reverse the reading order
// of the text around them: left out.
const UNWANTED = /(?![\t\n\r])\p{Cc}|[\u202a-\u202e\u2066-\u2069\ufffe\uffff]|[\ud800-\udfff]/gu;
const text = (max: number, min = 0) =>
  z
    .string()
    .max(max)
    .transform((value) => value.replace(UNWANTED, "").replace(/\r\n?/g, "\n"))
    .refine((value) => value.trim().length >= min);
const cell = z.union([text(500), z.number().finite()]);
const itemText = text(500);
const listItem = z
  .object({ text: itemText, checked: z.boolean().optional(), items: z.array(z.object({ text: itemText, checked: z.boolean().optional() }).strict()).max(50).optional() })
  .strict();

// Only pictures made of pixels, by their data; never SVG (it can hold
// scripts and addresses), never an address.
const DATA_URI = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
export type SnapshotImage = { mime: "image/png" | "image/jpeg" | "image/webp"; bytes: Uint8Array; width: number; height: number };
export function readSnapshotImage(src: string): SnapshotImage | null {
  const match = src.length <= MAX_SNAPSHOT_BYTES * 2 ? DATA_URI.exec(src) : null;
  if (!match || match[2].length % 4) return null;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const format = FORMATS.get(match[1]);
  const size = format?.size(bytes);
  // A small file can still claim a huge picture (and take the memory for it).
  if (!format || !size || size[0] < 1 || size[1] < 1 || size[0] > MAX_SNAPSHOT_IMAGE_EDGE || size[1] > MAX_SNAPSHOT_IMAGE_EDGE) return null;
  return { mime: format.mime, bytes, width: size[0], height: size[1] };
}
// The size as the file itself says it, null when it is not that format.
type Size = [number, number] | null;
type Format = { mime: SnapshotImage["mime"]; size: (bytes: Uint8Array) => Size };
const FORMATS = new Map<string, Format>([
  ["png", { mime: "image/png", size: pngSize }],
  ["jpeg", { mime: "image/jpeg", size: jpegSize }],
  ["webp", { mime: "image/webp", size: webpSize }],
]);
const ascii = (b: Uint8Array, at: number, value: string) => [...value].every((c, i) => b[at + i] === c.charCodeAt(0));
function pngSize(b: Uint8Array): Size {
  if (b.length < 33 || b[0] !== 0x89 || !ascii(b, 1, "PNG\r\n\u001a\n") || !ascii(b, 12, "IHDR")) return null;
  const u32 = (at: number) => b[at] * 0x1000000 + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
  return [u32(16), u32(20)];
}
export function jpegSize(b: Uint8Array): Size {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    // Start of frame: its precision, height and width.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [(b[at + 7] << 8) | b[at + 8], (b[at + 5] << 8) | b[at + 6]];
    if (marker === 0xda || marker === 0xd9) return null;
    const length = (b[at + 2] << 8) | b[at + 3];
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}
function webpSize(b: Uint8Array): Size {
  if (b.length < 30 || !ascii(b, 0, "RIFF") || !ascii(b, 8, "WEBP")) return null;
  if (ascii(b, 12, "VP8X")) return [1 + b[24] + (b[25] << 8) + (b[26] << 16), 1 + b[27] + (b[28] << 8) + (b[29] << 16)];
  if (ascii(b, 12, "VP8L") && b[20] === 0x2f) return [1 + b[21] + ((b[22] & 0x3f) << 8), 1 + (b[22] >> 6) + (b[23] << 2) + ((b[24] & 0x0f) << 10)];
  if (ascii(b, 12, "VP8 ") && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return [b[26] | ((b[27] & 0x3f) << 8), b[28] | ((b[29] & 0x3f) << 8)];
  return null;
}

const partSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: text(4000), tone: z.enum(["normal", "muted", "strong"]).optional() }).strict(),
  z.object({ type: z.literal("heading"), text: text(200, 1), level: z.number().int().min(1).max(3).optional() }).strict(),
  z.object({ type: z.literal("list"), ordered: z.boolean().optional(), items: z.array(listItem).min(1).max(200) }).strict(),
  z.object({ type: z.literal("table"), columns: z.array(text(200)).min(1).max(20), rows: z.array(z.array(cell).max(20)).max(200) }).strict(),
  z
    .object({
      type: z.literal("bars"),
      title: text(200).optional(),
      unit: text(20).optional(),
      items: z.array(z.object({ label: text(200), value: z.number().finite().min(0) }).strict()).min(1).max(50),
    })
    .strict(),
  z.object({ type: z.literal("image"), src: z.string().refine((src) => !!readSnapshotImage(src)), alt: text(300) }).strict(),
]);
export type SnapshotPart = z.infer<typeof partSchema>;
export const flowletSnapshotSchema = z
  .object({ parts: z.array(partSchema).min(1).max(MAX_SNAPSHOT_PARTS) })
  .strict()
  .refine((value) => value.parts.filter((p) => p.type === "image").length <= MAX_SNAPSHOT_IMAGES);
export type FlowletSnapshot = z.infer<typeof flowletSnapshotSchema>;
// The checked snapshot, or null: too large, an unknown part or key, a
// picture that is none.
export function parseFlowletSnapshot(raw: Parameters<typeof flowletSnapshotSchema.safeParse>[0]): FlowletSnapshot | null {
  try {
    if (byteLength(JSON.stringify(raw) ?? "") > MAX_SNAPSHOT_BYTES) return null;
  } catch {
    return null;
  }
  const parsed = flowletSnapshotSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

// ---- As HTML ----

export const escapeText = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const lines = (value: string) => escapeText(value).replace(/\n/g, "<br>");
const cellHtml = (value: string | number) => lines(String(value));
const box = (checked: boolean | undefined) => (checked === undefined ? "" : checked ? "☑ " : "☐ ");
function listHtml(part: Extract<SnapshotPart, { type: "list" }>) {
  const tag = part.ordered ? "ol" : "ul";
  const item = (i: { text: string; checked?: boolean }, inner = "") => `<li${i.checked === undefined ? "" : ' class="is-task"'}><p>${box(i.checked)}${lines(i.text)}</p>${inner}</li>`;
  return `<${tag}>${part.items.map((i) => item(i, i.items?.length ? `<ul>${i.items.map((s) => item(s)).join("")}</ul>` : "")).join("")}</${tag}>`;
}
const tableHtml = (columns: string[], rows: (string | number)[][]) =>
  `<table><tbody><tr>${columns.map((c) => `<th>${cellHtml(c)}</th>`).join("")}</tr>${rows
    .map((row) => `<tr>${columns.map((_, i) => `<td>${cellHtml(row[i] ?? "")}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;

export type SnapshotWords = {
  // "Only in Flowplan", and the line below a still picture with its day.
  only: string;
  taken: (day: string) => string;
};
type Shown = { name: string; snapshot: FlowletSnapshot | null; day: string; words: SnapshotWords };

// For a page a browser shows (published, shared, printed): a figure with
// classes of its own (app/flowlet-snapshots.css).
export function snapshotFigure({ name, snapshot, day, words }: Shown) {
  if (!snapshot) return `<div class="flowlet-snapshot is-empty"><strong>${escapeText(name)}</strong><span>${escapeText(words.only)}</span></div>`;
  const parts = snapshot.parts.map((part) => {
    switch (part.type) {
      case "text":
        return `<p${part.tone && part.tone !== "normal" ? ` class="is-${part.tone}"` : ""}>${lines(part.text)}</p>`;
      case "heading":
        // Below the page's own headings, and out of its table of contents.
        return `<p class="flowlet-snapshot-heading level-${part.level ?? 2}">${lines(part.text)}</p>`;
      case "list":
        return listHtml(part);
      case "table":
        return `<div class="flowlet-snapshot-table">${tableHtml(part.columns, part.rows)}</div>`;
      case "bars": {
        const max = Math.max(...part.items.map((i) => i.value)) || 1;
        return `${part.title ? `<p class="flowlet-snapshot-heading level-3">${lines(part.title)}</p>` : ""}<ul class="flowlet-snapshot-bars">${part.items
          .map(
            (i) =>
              `<li><span class="flowlet-bar-label">${lines(i.label)}</span><span class="flowlet-bar-track"><span style="width:${((i.value / max) * 100).toFixed(1)}%"></span></span><span class="flowlet-bar-value">${escapeText(barValue(i.value, part.unit))}</span></li>`,
          )
          .join("")}</ul>`;
      }
      case "image":
        return `<img src="${escapeText(part.src)}" alt="${escapeText(part.alt)}">`;
    }
  });
  return `<figure class="flowlet-snapshot" aria-label="${escapeText(name)}">${parts.join("")}<figcaption>${escapeText(name)} · ${escapeText(words.taken(day))}</figcaption></figure>`;
}
const barValue = (value: number, unit?: string) => (unit?.trim() ? `${value} ${unit.trim()}` : String(value));

// For the exporters (Word, PDF, EPUB, Confluence, Jira, Markdown): plain
// document HTML they already know. `image` names a picture's address in the
// export; null leaves its description. `text`: what the block handed over for
// search, for the person's own export without a still picture.
export function snapshotDocumentHtml({ name, snapshot, day, words, image, text: own = "" }: Shown & { image: (src: string, alt: string) => string | null; text?: string }) {
  if (!snapshot) return `<p><em>${escapeText(`${name} (${words.only})`)}</em></p>${own ? `<p>${lines(own)}</p>` : ""}`;
  const parts = snapshot.parts.map((part) => {
    switch (part.type) {
      case "text":
        return `<p>${part.tone === "strong" ? `<strong>${lines(part.text)}</strong>` : lines(part.text)}</p>`;
      case "heading":
        return `<p><strong>${lines(part.text)}</strong></p>`;
      case "list":
        return listHtml(part);
      case "table":
        return tableHtml(part.columns, part.rows);
      case "bars":
        return (part.title ? `<p><strong>${lines(part.title)}</strong></p>` : "") + `<ul>${part.items.map((i) => `<li><p>${lines(i.label)}: ${escapeText(barValue(i.value, part.unit))}</p></li>`).join("")}</ul>`;
      case "image": {
        const src = image(part.src, part.alt);
        return src ? `<img src="${escapeText(src)}" alt="${escapeText(part.alt)}">` : part.alt.trim() ? `<p><em>${lines(part.alt)}</em></p>` : "";
      }
    }
  });
  return `<p><strong>${escapeText(name)}</strong></p>${parts.join("")}<p><em>${escapeText(words.taken(day))}</em></p>`;
}
