// Large CSV and spreadsheet imports into a database (modules/screens/ui/database-
// view.tsx): the file's records go to rows.import in batches – each call
// takes at most IMPORT_BATCH_ROWS records (its API cap) and a body well
// below the command's 12 MB, and runs in a transaction of its own. Client-
// safe and pure; the caller hands in how a batch is sent.
//
// - New properties (`newFields`) go with the first batch only: the later
//   ones fill them by their ids (sent again, rows.import would refuse them as
//   names that exist).
// - New select options: the server adds the missing ones per batch and
//   matches the next batch's values to them (letter case aside), so none is
//   made twice. The limit of new options (IMPORT_NEW_OPTIONS_LIMIT) holds
//   for the whole file: countNewOptions checks it before the first batch.
// - The records' content (#1096, `contents`: the text of the column that
//   goes into the record's content) goes with its records and counts
//   towards a batch's bytes.
// - A batch that fails stops the import: the batches before it stay, the
//   outcome names how many records came in and which ones failed. Cancel
//   stops before the next batch (the one under way still completes).
import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import { errorText } from "@/modules/platform/error-message";
import { addSummaries, emptySummary, type ImportSummary } from "./import-keys";
import { isTagField } from "@/modules/shared/tag-field";
import type { Field, Row } from "@/modules/shared/types";

// Records per rows.import call (modules/api/openapi.ts, modules/api/api.ts).
export const IMPORT_BATCH_ROWS = 5000;
// JSON bytes per call: the command's body may have 12 MB (app/api).
export const IMPORT_BATCH_BYTES = 8_000_000;
// Records of one import, and the size of the CSV file: a CSV of 100,000
// orders with 12 columns has about 18 MB; read, converted and sent in about
// 30 seconds, and the database then still opens in the browser.
export const IMPORT_MAX_ROWS = 100_000;
export const IMPORT_MAX_FILE_BYTES = 50 * 1024 * 1024;
// New options one import may add to select properties – a column of free
// text matched to a select property would otherwise make thousands. Checked
// by rows.import per call (modules/databases/database-operations.ts) and here for a whole
// file.
export const IMPORT_NEW_OPTIONS_LIMIT = 100;
// Characters of one record's content from a column (#1096): rows.import
// refuses longer ones, the import names the record before it starts.
export const IMPORT_CONTENT_MAX = 100_000;

type Cells = Row["cells"];
export type NewOptions = { id: string; name: string; options: string[] }[];
// With `match` (#1175, modules/databases/import-keys.ts) a batch also answers what it
// updated and skipped.
export type BatchAnswer = ({ imported?: number; newOptions?: NewOptions } & Partial<Pick<ImportSummary, "updated" | "unchanged" | "skipped">>) | null | undefined;
export type ImportProgress = { done: number; total: number };
export type BatchOutcome = {
  imported: number;
  total: number;
  newOptions: NewOptions;
  // Rows of the file sent and answered (imported, updated or skipped).
  processed?: number;
  // With `match`: updated, added and skipped rows of the batches so far.
  summary?: ImportSummary;
  // The records (counted from 1) of the batch that failed, and why.
  failed?: { from: number; to: number; message: string };
  cancelled?: boolean;
};

const utf8Length = (text: string) => {
  let n = text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 0x7f) n += c > 0x7ff && (c < 0xd800 || c > 0xdbff) ? 2 : 1;
  }
  return n;
};

// The batches as [from, to) index ranges: at most `rows` records and about
// `bytes` of JSON each; a single larger record goes alone (the server
// decides about it).
// `contents`: the records' content, counted with them.
export function importBatches(records: readonly Cells[], rows = IMPORT_BATCH_ROWS, bytes = IMPORT_BATCH_BYTES, contents?: readonly (string | null)[]): [number, number][] {
  const out: [number, number][] = [];
  let from = 0,
    size = 0;
  records.forEach((cells, i) => {
    const own = utf8Length(JSON.stringify(cells)) + 1 + (contents ? utf8Length(JSON.stringify(contents[i] ?? null)) + 1 : 0);
    if (i > from && (i - from >= rows || size + own > bytes)) {
      out.push([from, i]);
      from = i;
      size = 0;
    }
    size += own;
  });
  if (from < records.length) out.push([from, records.length]);
  return out;
}

// How many options the records would add to select and multi-select
// properties, as rows.import counts them (addImportedOptions): values no
// option has, letter case and spaces aside, each once.
const fold = (v: string) => v.normalize("NFKC").trim().toLocaleLowerCase();
export function countNewOptions(fields: readonly Field[], records: readonly Cells[]) {
  let total = 0;
  for (const f of fields) {
    if ((f.type !== "select" && f.type !== "multiselect") || isTagField(f)) continue;
    const known = new Set((f.options || []).map(fold));
    for (const cells of records) {
      if (!(f.id in cells)) continue;
      const cell = cells[f.id];
      for (const value of Array.isArray(cell) ? cell : [cell]) {
        if (!isCellText(value) || !value.trim()) continue;
        const key = fold(value.trim().slice(0, 100));
        if (known.has(key)) continue;
        known.add(key);
        total++;
      }
    }
  }
  return total;
}

// The options added by several batches, per property in order.
function mergeOptions(into: NewOptions, added: NewOptions | undefined) {
  for (const f of added || []) {
    const known = into.find((x) => x.id === f.id);
    if (known) known.options.push(...f.options.filter((o) => !known.options.includes(o)));
    else into.push({ ...f, options: [...f.options] });
  }
  return into;
}

// Sends the records batch by batch. `send` gets the batch's records (and
// their content) and, with the first one only, the new properties; it
// throws when the server refuses the batch.
export async function importInBatches({
  records,
  contents,
  newFields,
  send,
  onProgress,
  signal,
  rows = IMPORT_BATCH_ROWS,
  bytes = IMPORT_BATCH_BYTES,
}: {
  records: readonly Cells[];
  contents?: readonly (string | null)[];
  newFields?: readonly Field[];
  send: (batch: { rows: Cells[]; contents?: (string | null)[]; newFields?: Field[] }) => Promise<BatchAnswer>;
  onProgress?: (progress: ImportProgress) => void;
  signal?: AbortSignal;
  rows?: number;
  bytes?: number;
}): Promise<BatchOutcome> {
  const total = records.length;
  const outcome: BatchOutcome = { imported: 0, total, newOptions: [], processed: 0 };
  onProgress?.({ done: 0, total });
  for (const [from, to] of importBatches(records, rows, bytes, contents)) {
    if (signal?.aborted) return { ...outcome, cancelled: true };
    const first = from === 0;
    let answer: BatchAnswer;
    try {
      const content = contents?.slice(from, to);
      answer = await send({
        rows: records.slice(from, to),
        ...(content?.some((c) => c !== null) && { contents: content.map((c) => c ?? null) }),
        ...(first && !!newFields?.length && { newFields: [...newFields] }),
      });
    } catch (e) {
      return { ...outcome, failed: { from: from + 1, to, message: errorText(e) } };
    }
    const added = answer && isCellNumber(answer.imported) ? answer.imported : to - from;
    outcome.imported += added;
    outcome.processed = to;
    if (answer && (answer.updated !== undefined || answer.skipped)) outcome.summary = addSummaries(outcome.summary ?? emptySummary(), { ...answer, added });
    mergeOptions(outcome.newOptions, answer?.newOptions);
    onProgress?.({ done: to, total });
  }
  return outcome;
}

// Converts the records in slices, giving the browser a turn in between, so
// the page stays responsive while 100,000 rows are read.
export async function mapInSlices<T, U>(items: readonly T[], map: (item: T) => U, slice = 2000, signal?: AbortSignal): Promise<U[] | null> {
  const out: U[] = [];
  for (let i = 0; i < items.length; i += slice) {
    if (signal?.aborted) return null;
    for (const item of items.slice(i, i + slice)) out.push(map(item));
    if (i + slice < items.length) await new Promise((done) => setTimeout(done, 0));
  }
  return out;
}
