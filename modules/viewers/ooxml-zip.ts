// The parts of an Office Open XML file (.xlsx, .pptx, .docx) and of the
// ZIP inside other formats (.odt, .odp, .pages pictures), read with caps:
// zip bombs are refused or cut. Every part is read with a cap on its
// unpacked size (the declared size is not trusted, the bytes are counted)
// and all parts together share one budget. Used by the spreadsheet and
// Office previews and the Pages import.
import { posix } from "node:path";
import { fromBuffer, type Entry } from "yauzl";
import { HttpError } from "@/modules/platform/http-error";
import { decode } from "@/modules/shared/xml-entities";

type ZipErrors = { tooLarge: () => HttpError; unreadable: () => HttpError };
export const isZip = (bytes: Buffer) => bytes.subarray(0, 4).toString("latin1") === "PK\x03\x04";

type Part = { data: Buffer; cut: boolean };
// The entries `want` names, each up to its cap; `cut` ones are kept
// shortened instead of refused. Encrypted entries and the others are
// skipped unread. `errors`: the reader's own messages.
export function zipParts(
  bytes: Buffer,
  want: (name: string) => { max: number; cut?: boolean } | null,
  budget: { left: number },
  errors: ZipErrors,
) {
  const { tooLarge: large, unreadable: broken } = errors;
  return new Promise<Map<string, Part>>((resolve, reject) =>
    fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true, strictFileNames: false }, (error, zip) => {
      if (error || !zip) return reject(broken());
      const parts = new Map<string, Part>();
      let failed = false,
        count = 0;
      const fail = (e: Error | null) => {
        if (failed) return;
        failed = true;
        zip.close();
        reject(e instanceof HttpError ? e : broken());
      };
      zip.on("error", fail);
      zip.on("end", () => {
        if (!failed) resolve(parts);
      });
      zip.on("entry", (entry: Entry) => {
        if (failed) return;
        // A document has a few dozen parts; tens of thousands are no document.
        if (++count > 20_000) return fail(broken());
        const wanted = parts.has(entry.fileName) || entry.isEncrypted() ? null : want(entry.fileName);
        if (!wanted) return zip.readEntry();
        if (!wanted.cut && (entry.uncompressedSize > wanted.max || entry.uncompressedSize > budget.left)) return fail(large());
        zip.openReadStream(entry, (err, stream) => {
          if (err || !stream) return fail(err);
          const chunks: Buffer[] = [];
          let size = 0,
            done = false;
          const keep = (cut: boolean) => {
            if (done || failed) return;
            done = true;
            parts.set(entry.fileName, { data: Buffer.concat(chunks), cut });
            zip.readEntry();
          };
          stream.on("error", (e) => {
            if (!done) fail(e);
          });
          stream.on("data", (chunk: Buffer) => {
            if (done || failed) return;
            const room = Math.min(wanted.max - size, budget.left);
            if (chunk.length > room) {
              if (!wanted.cut || room <= 0 && !size) {
                done = true;
                stream.destroy();
                return fail(large());
              }
              chunks.push(chunk.subarray(0, Math.max(0, room)));
              budget.left -= Math.max(0, room);
              size += Math.max(0, room);
              stream.destroy();
              return keep(true);
            }
            chunks.push(chunk);
            size += chunk.length;
            budget.left -= chunk.length;
          });
          stream.on("end", () => keep(false));
        });
      });
      zip.readEntry();
    }),
  );
}

// Element names with any namespace prefix (strict OOXML, other writers).
export const el = (name: string) => `(?:[\\w.-]+:)?${name}`;
// The patterns here stay linear on crafted XML (#470): attributes end at
// the next "<" as well as at ">" ("[^<>]"), so an unclosed start tag never
// scans on to the end.
export function attributes(text: string) {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/(?<![\w.:-])([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decode(m[2] ?? m[3] ?? "");
  return out;
}

// Relationship targets, relative to the part that names them.
export function relationships(xml: string | undefined, from: string) {
  const out: { id: string; type: string; target: string }[] = [];
  for (const m of (xml ?? "").matchAll(new RegExp(`<${el("Relationship")}\\b([^<>]*?)\\/?>`, "g"))) {
    const a = attributes(m[1]);
    if (!a.Target || a.TargetMode === "External") continue;
    const target = a.Target.startsWith("/") ? a.Target.slice(1) : posix.join(posix.dirname(from), a.Target);
    out.push({ id: a.Id || "", type: a.Type || "", target: posix.normalize(target) });
  }
  return out;
}
export const relsOf = (part: string) => posix.join(posix.dirname(part), "_rels", `${posix.basename(part)}.rels`);
export const isType = (type: string, name: string) => type.endsWith(`/${name}`);
// The main part a package's _rels/.rels names (`fallback` without one).
export const mainPart = (rootRels: string | undefined, fallback: string) =>
  relationships(rootRels, "").find((r) => isType(r.type, "officeDocument"))?.target || fallback;
