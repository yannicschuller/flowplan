import { parseInline, serializeInline, slotMarker, type InlineOptions, type InlineRun } from "@/modules/shared/inline-markdown";

export const NOTIFY_TEXT: InlineOptions = { spans: true, mentions: true, math: true };

const WITH_SLOTS: InlineOptions = { ...NOTIFY_TEXT, slots: true };

export type Clean = { links?: boolean; mentions?: boolean };

// The marks a notification knows: no colours; links and mentions only
// where allowed (an AI-written workflow gets neither).
export function tidy(runs: InlineRun[], options: Clean = {}): InlineRun[] {
  return runs.map((run) => {
    const out: InlineRun = { ...run };
    delete out.color;
    if (options.links === false) delete out.href;
    if (out.mention && options.mentions === false) delete out.mention;
    if (out.math) {
      delete out.code;
      delete out.href;
    }
    if (out.mention) delete out.code;
    return out;
  });
}

const plainRun = (run: InlineRun) => !run.bold && !run.italic && !run.strike && !run.code && !run.href && !run.underline && !run.mention && !run.math;

export const hasNotifyMarkup = (runs: InlineRun[]) => runs.some((r) => !plainRun(r));

/* ---------- Templates: placeholders as slots ---------- */

// A template in pieces – text (its escapes resolved) and placeholders as
// written – without checking the placeholders (the editor shows what is
// typed; modules/workflows/placeholders.ts checks).
export type Piece = { text: string } | { raw: string };

export function templatePieces(template: string): Piece[] {
  const out: Piece[] = [];
  let buf = "";
  let i = 0;
  const flush = () => {
    if (buf) out.push({ text: buf });
    buf = "";
  };
  while (i < template.length) {
    const ch = template[i];
    if (ch === "\\" && template[i + 1] === "\\") {
      buf += "\\";
      i += 2;
    } else if (ch === "\\" && template[i + 1] === "{" && template[i + 2] === "{") {
      buf += "{{";
      i += 3;
    } else if (ch === "{" && template[i + 1] === "{") {
      // Up to "}}", quoted filter arguments skipped.
      let j = i + 2,
        quoted = false;
      for (; j < template.length; j++) {
        const c = template[j];
        if (quoted) {
          if (c === "\\") j++;
          else if (c === '"') quoted = false;
        } else if (c === '"') quoted = true;
        else if (c === "}" && template[j + 1] === "}") break;
      }
      if (j >= template.length) {
        buf += template.slice(i);
        break;
      }
      flush();
      out.push({ raw: template.slice(i, j + 2) });
      i = j + 2;
    } else {
      buf += ch;
      i++;
    }
  }
  flush();
  return out;
}

const escapeTemplateText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\{\{/g, "\\{{");

const stripMarkers = (s: string) => s.replace(/[]/g, "");

// A template → runs; placeholders are slots (`raws[slot]` is the
// placeholder as written).
export function templateRuns(template: string) {
  const raws: string[] = [];
  let source = "";
  for (const piece of templatePieces(template || "")) {
    if ("raw" in piece) {
      source += slotMarker(raws.length);
      raws.push(piece.raw);
    } else source += stripMarkers(piece.text);
  }
  return { runs: tidy(parseInline(source, WITH_SLOTS)), raws };
}

// Runs (slots for placeholders) → a template.
export function runsTemplate(runs: InlineRun[], raws: string[]): string {
  const markdown = serializeInline(tidy(runs), NOTIFY_TEXT);
  return markdown
    .split(/(\d+)/)
    .map((part) => {
      const slot = /^(\d+)$/.exec(part);
      return slot ? raws[Number(slot[1])] || "" : escapeTemplateText(part);
    })
    .join("");
}

// The stored form of a message (saving a workflow, a rule, the API):
// formatting as the editor writes it, unsafe links reduced to their label,
// colours dropped; with `{ links: false, mentions: false }` (a workflow the
// AI wrote) without links and mentions. A message without any formatting
// stays exactly as written. `template: false`: a database rule's message,
// which has no placeholders.
export function cleanNotifyMessage(value: string, options: Clean & { template?: boolean } = {}): string {
  if (typeof value !== "string" || !value) return "";
  if (options.template === false) {
    const runs = tidy(parseInline(value, NOTIFY_TEXT), options);
    if (!hasNotifyMarkup(runs) && runs.map((r) => r.text).join("") === value.replace(/\r\n?/g, "\n")) return value;
    return serializeInline(runs, NOTIFY_TEXT);
  }
  const { runs, raws } = templateRuns(value);
  const cleaned = tidy(runs, options);
  const pieces = templatePieces(value);
  const plainText = pieces.map((p) => ("raw" in p ? "" : p.text)).join("");
  // Plain: the text reads back as itself (no Markdown in it).
  if (!hasNotifyMarkup(cleaned) && cleaned.map((r) => (r.slot !== undefined ? "" : r.text)).join("") === plainText.replace(/\r\n?/g, "\n")) return value;
  return runsTemplate(cleaned, raws);
}
