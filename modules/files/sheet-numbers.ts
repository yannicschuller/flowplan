// The cells of an Apple Numbers file (.numbers, #790) for the spreadsheet
// preview (modules/viewers/sheet-preview.ts) – the same answer as an .xlsx's
// (modules/viewers/sheet-xlsx.ts readXlsx): the sheets' names and, of one sheet, its
// values as stored – text, numbers, booleans, dates as ISO dates, of
// formulas the value Numbers saved with them. Nothing is calculated.
//
// Numbers keeps its data in "IWA" files (Snappy-compressed Protocol
// Buffers) inside a zip; SheetJS reads them (https://sheetjs.com, CE from
// its own CDN, Apache-2.0). Only here, on the server, loaded when a
// .numbers file is read; never in the browser.
//
// SheetJS unpacks everything in memory, so nothing reaches it unchecked:
// - The zip is read with yauzl first: every entry's bytes are counted as
//   they are unpacked (the declared sizes are not trusted), each entry and
//   all together have a cap, and so has their number. Encrypted entries
//   and password-protected documents (.iwpv2) are refused.
// - Only the .iwa entries go on, and how large their Snappy data unpacks
//   is worked out from the stream itself (the same walk as SheetJS's, but
//   without building anything) before SheetJS sees a byte.
// - SheetJS gets a container built from exactly these counted entries, not
//   the file: it never unpacks the zip, never sees another part (pictures,
//   an Excel or OpenDocument part that would send it down another reader),
//   and it only parses – it has no file system here (the ESM build without
//   set_fs) and evaluates no formula.
// - Its result is read only up to SHEET_MAX_ROWS × SHEET_MAX_COLUMNS;
//   SheetJS's Numbers reader itself always reads whole tables, which the
//   caps above keep small.
import { z } from "zod";
import type { ParsingOptions, WorkBook } from "xlsx";
import { fromBuffer, type Entry } from "yauzl";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { SHEET_MAX_COLUMNS, SHEET_MAX_ROWS } from "./sheet-files";

export type NumbersLimits = {
  // Entries in the zip.
  entries: number;
  // Unpacked bytes of any one entry, and of all entries together.
  entryBytes: number;
  totalBytes: number;
  // Unpacked bytes of the .iwa entries together (kept in memory), and what
  // their Snappy streams unpack to (what SheetJS then parses).
  iwaBytes: number;
  iwaDataBytes: number;
  rows: number;
  columns: number;
};
export const NUMBERS_LIMITS: NumbersLimits = {
  entries: 10_000,
  entryBytes: 64 * 1024 * 1024,
  totalBytes: 160 * 1024 * 1024,
  iwaBytes: 40 * 1024 * 1024,
  iwaDataBytes: 32 * 1024 * 1024,
  rows: SHEET_MAX_ROWS,
  columns: SHEET_MAX_COLUMNS,
};

const tooLarge = () =>
  new HttpError(413, ct("Die Tabelle ist entpackt zu groß für die Vorschau. Du kannst sie herunterladen.", "Unpacked, the spreadsheet is too large for the preview. You can download it."));
const unreadable = () => new HttpError(422, ct("Die Tabelle konnte nicht gelesen werden.", "The spreadsheet could not be read."));
const notNumbers = () => new HttpError(415, ct("Keine Numbers-Datei.", "Not a Numbers file."));
const locked = () =>
  new HttpError(
    415,
    ct("Numbers-Dateien mit Passwort zeigt die Vorschau nicht – du kannst sie herunterladen.", "The preview does not show password-protected Numbers files – you can download them."),
  );

/* ---------- Snappy, measured ---------- */

class Invalid extends Error {}
// How many bytes an IWA file's Snappy chunks unpack to, walked as SheetJS
// walks them (lib: parse_snappy_chunk, decompress_iwa_file) but only
// counting: each chunk is a type byte (0), a 3-byte length, a varint with
// the unpacked length, then literals and back references. Stops as soon as
// the count passes `max`. A stream SheetJS would refuse is refused here.
export function snappyLength(data: Uint8Array, max: number) {
  let total = 0,
    l = 0;
  while (l < data.length) {
    if (data[l] !== 0 || l + 4 > data.length) throw new Invalid();
    const len = data[l + 1] | (data[l + 2] << 8) | (data[l + 3] << 16);
    l += 4;
    const end = l + len;
    if (end > data.length) throw new Invalid();
    // The declared length (a varint of up to 7 bytes).
    let declared = 0,
      shift = 1,
      p = l;
    for (let i = 0; ; i++) {
      if (p >= end || i >= 7) throw new Invalid();
      const b = data[p++];
      declared += (b & 0x7f) * shift;
      shift *= 128;
      if (!(b & 0x80)) break;
    }
    let out = 0;
    while (p < end) {
      const tag = data[p] & 3;
      if (tag === 0) {
        let n = data[p++] >> 2;
        if (n < 60) n++;
        else {
          const c = n - 59;
          if (p + c > end) throw new Invalid();
          n = 0;
          for (let i = 0; i < c; i++) n += data[p + i] * 256 ** i;
          n++;
          p += c;
        }
        if (p + n > end) throw new Invalid();
        out += n;
        p += n;
      } else {
        let length: number, offset: number;
        if (tag === 1) {
          if (p + 2 > end) throw new Invalid();
          length = ((data[p] >> 2) & 7) + 4;
          offset = ((data[p] & 0xe0) << 3) | data[p + 1];
          p += 2;
        } else if (tag === 2) {
          if (p + 3 > end) throw new Invalid();
          length = (data[p] >> 2) + 1;
          offset = data[p + 1] | (data[p + 2] << 8);
          p += 3;
        } else {
          if (p + 5 > end) throw new Invalid();
          length = (data[p] >> 2) + 1;
          offset = (data[p + 1] | (data[p + 2] << 8) | (data[p + 3] << 16) | (data[p + 4] << 24)) >>> 0;
          p += 5;
        }
        // A reference back into what this chunk has unpacked so far.
        if (offset === 0 || offset > out) throw new Invalid();
        out += length;
      }
      if (total + out > max) throw tooLarge();
    }
    if (out !== declared) throw new Invalid();
    total += out;
    l = end;
  }
  return total;
}

/* ---------- The zip, counted ---------- */

// The .iwa entries of a Numbers file, each counted as it is unpacked;
// everything else is unpacked only to count it and then dropped.
export function numbersParts(bytes: Buffer, limits: NumbersLimits = NUMBERS_LIMITS) {
  if (bytes.subarray(0, 4).toString("latin1") !== "PK\x03\x04") return Promise.reject(notNumbers());
  return new Promise<Map<string, Buffer>>((resolve, reject) =>
    fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true, strictFileNames: false }, (error, zip) => {
      if (error || !zip) return reject(notNumbers());
      const iwa = new Map<string, Buffer>();
      let failed = false,
        count = 0,
        total = 0,
        iwaTotal = 0,
        isLocked = false;
      const fail = (cause: unknown) => {
        if (failed) return;
        failed = true;
        zip.close();
        reject(cause instanceof HttpError ? cause : unreadable());
      };
      zip.on("error", fail);
      zip.on("end", () => {
        if (failed) return;
        if (isLocked) return reject(locked());
        // The document itself; a zip without it is no Numbers file (an
        // older one from before 2013 included).
        if (![...iwa.keys()].some((name) => /^\/?index\/document\.iwa$/i.test(name))) return reject(notNumbers());
        resolve(iwa);
      });
      zip.on("entry", (entry: Entry) => {
        if (failed) return;
        if (++count > limits.entries) return fail(tooLarge());
        const name = entry.fileName;
        if (/\.iwpv2$/i.test(name)) isLocked = true;
        if (entry.isEncrypted()) return fail(locked());
        if (name.endsWith("/")) return zip.readEntry();
        const keep = /\.iwa$/i.test(name);
        if (entry.uncompressedSize > limits.entryBytes || total + entry.uncompressedSize > limits.totalBytes) return fail(tooLarge());
        if (keep && iwaTotal + entry.uncompressedSize > limits.iwaBytes) return fail(tooLarge());
        zip.openReadStream(entry, (err, stream) => {
          if (err || !stream) return fail(err);
          const chunks: Buffer[] = [];
          let size = 0,
            done = false;
          stream.on("error", (e) => {
            if (!done) fail(e);
          });
          stream.on("data", (chunk: Buffer) => {
            if (done || failed) return;
            size += chunk.length;
            total += chunk.length;
            if (keep) iwaTotal += chunk.length;
            if (size > limits.entryBytes || total > limits.totalBytes || iwaTotal > limits.iwaBytes) {
              done = true;
              stream.destroy();
              return fail(tooLarge());
            }
            if (keep) chunks.push(chunk);
          });
          stream.on("end", () => {
            if (done || failed) return;
            done = true;
            if (keep) {
              // Last one wins, as in SheetJS's container.
              iwa.set(name, Buffer.concat(chunks));
            }
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    }),
  );
}

/* ---------- The cells ---------- */

const dateText = z.string();
type Cell = { t?: string; v?: unknown } | null | undefined;
// A date as the .xlsx preview writes it: the day alone, else with the time
// (seconds only when there are some). Numbers keeps dates without a time
// zone; SheetJS hands them over as UTC.
export function isoDate(date: Date) {
  if (Number.isNaN(date.getTime())) return "";
  const iso = date.toISOString();
  if (iso.slice(11, 19) === "00:00:00") return iso.slice(0, 10);
  return `${iso.slice(0, 10)} ${iso.slice(11, iso.slice(17, 19) === "00" ? 16 : 19)}`;
}
export function numbersCellText(cell: Cell): string {
  if (!cell) return "";
  switch (cell.t) {
    case "s":
      return String(cell.v ?? "");
    case "n":
      return Number.isFinite(cell.v) ? String(cell.v) : "";
    case "b":
      return cell.v ? "TRUE" : "FALSE";
    case "d": {
      if (cell.v instanceof Date) return isoDate(cell.v);
      const date = dateText.safeParse(cell.v);
      return date.success ? isoDate(new Date(date.data)) : "";
    }
    case "e":
      // Numbers saves no error text, only that there is one.
      return "#ERROR!";
    default:
      return "";
  }
}

// The rows of a dense SheetJS sheet up to `rows` × `columns`; missing rows
// and cells are empty. Only the indices that exist are visited (a crafted
// table may claim millions of rows).
export function numbersRows(data: readonly (readonly Cell[] | undefined)[], limits: Pick<NumbersLimits, "rows" | "columns"> = NUMBERS_LIMITS) {
  const rows: string[][] = [];
  let truncated = false,
    width = 0;
  for (const key of Object.keys(data)) {
    const index = Number(key);
    const row = data[index];
    if (!Number.isInteger(index) || !row) continue;
    const cells: string[] = [];
    for (const k of Object.keys(row)) {
      const c = Number(k);
      if (!Number.isInteger(c)) continue;
      const text = numbersCellText(row[c]);
      if (!text) continue;
      if (c >= limits.columns) {
        truncated = true;
        break;
      }
      while (cells.length < c) cells.push("");
      cells[c] = text;
    }
    if (!cells.length) continue;
    if (index >= limits.rows) {
      truncated = true;
      break;
    }
    while (rows.length < index) rows.push([]);
    rows[index] = cells;
    width = Math.max(width, cells.length);
  }
  return { rows, columns: width, truncated };
}

type Container = { FullPaths: string[]; FileIndex: { name: string; content?: Uint8Array }[] };
type ContainerUtils = {
  cfb_new(): Container;
  cfb_add(container: Container, name: string, content: Uint8Array): void;
};
declare module "xlsx" {
  function parse_zip(zip: Container, opts: ParsingOptions): WorkBook;
}
let sheetjs: Promise<typeof import("xlsx")> | null = null;
const loadSheetJS = () => (sheetjs ??= import("xlsx"));

// The workbook as SheetJS reads it, after the checks above.
async function parseNumbers(bytes: Buffer, limits: NumbersLimits) {
  const parts = await numbersParts(bytes, limits);
  let data = 0;
  for (const content of parts.values()) {
    // SheetJS skips an .iwa that does not start with a Snappy chunk.
    if (content[0] !== 0) continue;
    try {
      data += snappyLength(content, limits.iwaDataBytes - data);
    } catch (e) {
      throw e instanceof HttpError ? e : unreadable();
    }
  }
  const XLSX = await loadSheetJS();
  const utils: ContainerUtils = XLSX.CFB.utils;
  const container = utils.cfb_new();
  for (const [name, content] of parts) utils.cfb_add(container, `/${name.replace(/^\/+/, "")}`, content);
  parts.clear();
  let book: WorkBook;
  // SheetJS logs the parts it skips to the console; the parse is
  // synchronous, so nothing else logs meanwhile.
  const log = console.log;
  console.log = () => {};
  try {
    book = XLSX.parse_zip(container, {
      dense: true,
      cellDates: true,
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      cellNF: false,
      cellText: false,
      sheetStubs: false,
      bookVBA: false,
      WTF: false,
    });
  } catch {
    throw unreadable();
  } finally {
    console.log = log;
  }
  if (!book.SheetNames.length) throw unreadable();
  return book;
}

export async function readNumbers(bytes: Buffer, sheet: number, limits: NumbersLimits = NUMBERS_LIMITS) {
  const book = await parseNumbers(bytes, limits);
  const names = book.SheetNames;
  const chosen = Math.min(Math.max(0, sheet), names.length - 1);
  const read = numbersRows(book.Sheets[names[chosen]]?.["!data"] ?? [], limits);
  return { sheets: names, sheet: chosen, ...read };
}

// The text of all sheets for the search index (modules/files/file-text.ts): each
// sheet's name, then its rows, cells separated by tabs – within the
// preview's caps per sheet and `max` characters in all.
export async function numbersText(bytes: Buffer, max: number, limits: NumbersLimits = NUMBERS_LIMITS) {
  const book = await parseNumbers(bytes, limits);
  let text = "";
  for (const name of book.SheetNames) {
    if (text.length >= max) break;
    const { rows } = numbersRows(book.Sheets[name]?.["!data"] ?? [], limits);
    text += `${name}\n${rows.map((row) => row.filter(Boolean).join("\t")).filter(Boolean).join("\n")}\n`;
  }
  return text.slice(0, max);
}
