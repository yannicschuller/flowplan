// Flowplan's own blocks in Markdown (#920): a small, documented extension
// in the generic directive syntax (the CommonMark proposal that
// remark-directive and others implement), so an MCP client can write and
// read them without raw HTML – which stays escaped – and a read → edit →
// write round trip keeps them.
//
//   inline       :mention[Ana]{user=<id>}          a person (its label as stored)
//                :mention[Roadmap]{page=<id>}       a page (a chip, like [Title](…/#page=…))
//                :mention[2026-12-05]{date=2026-12-05}  a day of the journal (a chip)
//                :mention[Urgent]{tag=<id>}         a tag (a chip, #984)
//                :date[2026-12-05]                  a date (#983, a date chip), also
//                :date[2026-12-05T14:00+01:00]{zone=Europe/Berlin}  with a time
//                :badge[Done]{color=green}          a status badge
//                :value[Open]{database=<id> record=<id> property=<id>}
//                                                   a record's property, live (#1885); the
//                                                   label is what the reader sees now and is
//                                                   not written
//                :spoiler[hidden *text*]            spoiler text
//                [text]{.color-red}  [text]{color=#123456}        text colour (#1101)
//                [text]{.highlight-gray}  [text]{highlight=#e2e1dd}  highlight colour
//                (Pandoc's bracketed span; a palette name or "#rrggbb", both
//                at once too: [text]{.color-red .highlight-gray})
//   leaf block   ::linkcard[Title]{url="https://…" provider="…" description="…" image="https://…"}
//                ::embed[Page]{page=<id> section=<block id> heading="Section"}
//                ![[Page#Section]]                  the same, by title (Obsidian's syntax)
//                ::file[plan.pdf]{id=<file id> display=full width=50}
//                                                   an uploaded file as the editor shows it
//                                                   (#1932): PDF, video, audio, 3D, HTML,
//                                                   spreadsheet and Office blocks
//                ::embed[Video]{url="https://…"}    an outside embed this text holds (kept as
//                                                   stored; new ones only in the editor)
//                ::toc{depth=3}   ::subpages{depth=1 sort=tree}   ::recent{scope=space limit=10}
//                ::backlinks   ::mentions   (this page's "Verlinkt von" and "Nicht verlinkte Erwähnungen")
//                ::library{book=<page id> view=covers}   ::library{shelf=<space id>}
//                                                   a book or shelf (without either: the page's own book)
//                ::synced{id=<synced block id>}     a synced block (phase 2): one that exists
//                ::query[Title]{mode=items query="…" display=table …}
//                                                   a query block (lib/query-block-directive.ts)
//                ::database[Title]{source=<database id> view=<view id>}
//                                                   a new linked database (a copy of the view)
//                ::database[Title]{id=<block id> source=<id> compact=true width=full}
//                                                   one this text holds (read_page writes these)
//                ::synced{keep=<key>}  ::query{keep=<key>}  ::database[Title]{keep=<key>}
//                                                   placeholders of phase 1: written back
//                                                   unchanged, they keep the block they name
//   container    ::::columns
//                :::column{width=40}
//                …Markdown…
//                :::
//                :::column
//                …
//                :::
//                ::::
//                :::synced                          a new synced block with this content
//                …Markdown…
//                :::
//
// Attributes are name=value pairs, a value in double quotes when it holds
// spaces ("&quot;" and "&amp;" inside). Labels are Markdown text ("\]"
// escapes a bracket). Only the names above are directives; any other
// ":name[…]" stays text.
//
// Client-safe: the conversion is synchronous; what needs the database
// (rights, names, the blocks a placeholder keeps) comes through the
// `directive` lookup of the Markdown import (lib/markdown-html.ts), which
// lib/mcp-blocks.ts answers.
import type { Node } from "@tiptap/pm/model";
import type { Token, TokenizerAndRendererExtension } from "marked";
import { MAX_COLUMNS, MAX_COLUMN_LEVELS, MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH, columnLevels } from "./columns-block";
import { inlineStart } from "./marked-start";
import { chipFromIso, chipIso } from "./date-chip";
import { queryDirectiveConfig } from "./query-block-directive";
import { HEX_COLOR, highlightColorById, textColorById } from "./text-colors";
import { isRecordValueField, recordValueHtml } from "./record-value-node";

export const INLINE_DIRECTIVES = ["mention", "badge", "spoiler", "date", "value"] as const;
export const LEAF_DIRECTIVES = ["linkcard", "embed", "file", "toc", "subpages", "recent", "backlinks", "mentions", "library", "synced", "query", "database"] as const;
export const CONTAINER_DIRECTIVES = ["columns", "column", "synced"] as const;
// Placeholders: the node type a kept block has, by directive name.
export const KEPT_BLOCKS: Record<string, string> = { synced: "syncedBlock", query: "queryBlock", database: "linkedDatabase" };

// A directive that cannot be written; its message is German like the
// server's (lib/i18n-errors.ts has the English).
export class DirectiveError extends Error {}

// ---- Attributes ----

const decodeValue = (text: string) =>
  text
    .replace(/&#(\d{1,7});/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
const encodeValue = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replace(/[\n\r\t]/g, (c) => `&#${c.charCodeAt(0)};`);
// {a=b c="d e" f}: the attributes, or null when the braces hold anything else.
export function parseAttributes(text: string): Record<string, string> | null {
  const attrs: Record<string, string> = {};
  const re = /\s*([A-Za-z][\w-]{0,40})(?:=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`{}]+)))?/y;
  let at = 0;
  while (at < text.length) {
    if (/^\s*$/.test(text.slice(at))) break;
    re.lastIndex = at;
    const m = re.exec(text);
    if (!m || m.index !== at) return null;
    attrs[m[1].toLowerCase()] = decodeValue(m[2] ?? m[3] ?? m[4] ?? "");
    at = re.lastIndex;
  }
  return attrs;
}
export function formatAttributes(attrs: Record<string, string | number | boolean | null | undefined>) {
  const parts = Object.entries(attrs)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([name, value]) => {
      const text = String(value);
      return /^[\w.:/#?@%+-]+$/.test(text) && !/^#|^\./.test(text) ? `${name}=${text}` : `${name}="${encodeValue(text)}"`;
    });
  return parts.length ? `{${parts.join(" ")}}` : "";
}

// ---- Scanning ----

// The label in brackets starting at `at` ("[" there): balanced brackets,
// "\" escapes. null when it does not close on the same paragraph.
function scanLabel(src: string, at: number) {
  if (src[at] !== "[") return null;
  let depth = 0;
  for (let i = at; i < src.length && i - at < 4000; i++) {
    const c = src[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "\n" && src[i + 1] === "\n") return null;
    if (c === "`") {
      // Code spans inside the label are skipped whole.
      const run = /^`+/.exec(src.slice(i))![0];
      const close = src.indexOf(run, i + run.length);
      if (close > 0) i = close + run.length - 1;
      continue;
    }
    if (c === "[") depth++;
    if (c === "]" && --depth === 0) return { label: src.slice(at + 1, i), end: i + 1 };
  }
  return null;
}
function scanAttributes(src: string, at: number) {
  if (src[at] !== "{") return { attrs: {}, end: at };
  const close = src.indexOf("}", at);
  if (close < 0 || close - at > 4000 || src.slice(at, close).includes("\n")) return null;
  const attrs = parseAttributes(src.slice(at + 1, close));
  return attrs ? { attrs, end: close + 1 } : null;
}
export type ScannedDirective = { name: string; label: string | null; attrs: Record<string, string>; end: number };
// A directive ":name[label]{attrs}" (or "::name…" with `colons` 2) at the
// start of `src`; only the names in `names`.
export function scanDirective(src: string, colons: number, names: readonly string[]): ScannedDirective | null {
  const head = new RegExp(`^:{${colons}}([a-z]+)`).exec(src);
  if (!head || !names.includes(head[1])) return null;
  let at = head[0].length;
  let label: string | null = null;
  if (src[at] === "[") {
    const scanned = scanLabel(src, at);
    if (!scanned) return null;
    label = scanned.label;
    at = scanned.end;
  }
  const attributes = scanAttributes(src, at);
  if (!attributes) return null;
  return { name: head[1], label, attrs: attributes.attrs, end: attributes.end };
}
// A container ":::name{attrs}" at the start of `src`: its body up to the
// line of as many colons alone (containers of the same name inside are
// counted, fenced code skipped), and the whole raw text.
export function scanContainer(src: string): { name: string; attrs: Record<string, string>; body: string; raw: string } | null {
  const open = /^ {0,3}(:{3,})([a-z]+)[ \t]*(\{[^\n}]*\})?[ \t]*(?:\n|$)/.exec(src);
  if (!open || !(CONTAINER_DIRECTIVES as readonly string[]).includes(open[2])) return null;
  const attrs = open[3] ? parseAttributes(open[3].slice(1, -1)) : {};
  if (!attrs) return null;
  const colons = open[1].length;
  const lines = src.slice(open[0].length).split("\n");
  let fence: string | null = null,
    depth = 0,
    offset = open[0].length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = offset + line.length + 1;
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (opening && opening[1][0] === fence[0] && opening[1].length >= fence.length && /^ {0,3}[`~]+\s*$/.test(line)) fence = null;
    } else if (opening) fence = opening[1];
    else if (new RegExp(`^ {0,3}:{${colons}}[a-z]`).test(line)) depth++;
    else if (new RegExp(`^ {0,3}:{${colons}}[ \\t]*$`).test(line)) {
      if (!depth) {
        const body = src.slice(open[0].length, offset);
        return { name: open[2], attrs, body, raw: src.slice(0, Math.min(src.length, next)) };
      }
      depth--;
    }
    offset = next;
  }
  return null;
}

// ---- Values ----

export const isId = (value: unknown): boolean => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export const isDay = (value: unknown): boolean => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
export function columnWidthValue(value: string | undefined) {
  if (value === undefined || value === "") return null;
  const n = Number(String(value).replace(/%$/, ""));
  if (!Number.isFinite(n) || n < MIN_COLUMN_WIDTH || n > MAX_COLUMN_WIDTH) throw new DirectiveError(`Spaltenbreite ${value} ungültig (${MIN_COLUMN_WIDTH} bis ${MAX_COLUMN_WIDTH}).`);
  return Math.round(n);
}

// The key a placeholder names its block by: a hash of the block as stored
// (FNV-1a, 2 × 32 bit), the same for the read and the write of one text.
export function keepKey(node: Node) {
  const text = JSON.stringify(node.toJSON());
  let a = 0x811c9dc5,
    b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0").slice(0, 4);
}
// The number of columns blocks nested in a node (the colons its fence needs).
export const columnsDepth = (node: Node) => columnLevels(node) - (node.type.name === "columns" ? 1 : 0);

// ---- Reading Markdown (the import's extensions) ----

// A date chip (#983): the ISO text of the label, the writer's zone. Not a
// date: an error, like the other directives.
function dateChipHtml(label: string, attrs: Record<string, string>, escaped: Escape) {
  const value = chipFromIso(label, attrs.zone, "UTC");
  if (!value) throw new DirectiveError(`Ungültiges Datum in :date: ${label.slice(0, 40)}`);
  const iso = chipIso(value);
  return `<time data-date-chip="" datetime="${escaped(iso)}"${value.time ? ` data-zone="${escaped(value.zone)}"` : ""}>${escaped(iso)}</time>`;
}
// ":date[…]" in Markdown without the other directives (every import, #983):
// it needs no lookup. A label that is no date stays text.
export function dateDirectiveExtension(escaped: Escape): TokenizerAndRendererExtension {
  return {
    name: "flowDate",
    level: "inline",
    start(src: string) {
      return inlineStart(src, ":date[", 6, this.lexer.state.inLink);
    },
    tokenizer(src: string) {
      const found = scanDirective(src, 1, ["date"]);
      if (!found || found.label === null || !chipFromIso(found.label.trim(), found.attrs.zone, "UTC")) return undefined;
      return { type: "flowDate", raw: src.slice(0, found.end), label: found.label.trim(), attrs: found.attrs };
    },
    renderer: (token) => dateChipHtml(String(token.label), token.attrs as Record<string, string>, escaped),
  };
}

// Text and highlight colours (#1101): "[text]{.color-red .highlight-gray}",
// "[text]{color=#123456 highlight=#e2e1dd}". Braces of classes and
// name=value pairs make a span; only the palette names and "#rrggbb" give a
// colour – any other class, name or value is dropped, the text stays (as
// plain text, with its other formatting). Anything else in the braces is
// no span: marked reads it as it would without this.
type SpanColors = { color?: string; highlight?: string };
export function parseSpanAttributes(text: string): SpanColors | null {
  const colors: SpanColors = {};
  const re = /\s*(?:\.([a-z][\w-]{0,40})|([a-z][\w-]{0,40})=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`{}]+)))/iy;
  if (!text.trim()) return null;
  for (let at = 0; at < text.length && !/^\s*$/.test(text.slice(at)); at = re.lastIndex) {
    re.lastIndex = at;
    const m = re.exec(text);
    if (!m) return null;
    if (m[1]) {
      const color = /^color-([a-z]+)$/.exec(m[1]),
        highlight = /^highlight-([a-z]+)$/.exec(m[1]);
      if (color && textColorById(color[1])) colors.color = textColorById(color[1]);
      if (highlight && highlightColorById(highlight[1])) colors.highlight = highlightColorById(highlight[1]);
      continue;
    }
    const key = m[2].toLowerCase(),
      value = (m[3] ?? m[4] ?? m[5]).trim().toLowerCase();
    if ((key === "color" || key === "highlight") && HEX_COLOR.test(value)) colors[key] = value;
  }
  return colors;
}
export function colorSpanExtension(): TokenizerAndRendererExtension {
  return {
    name: "flowColorSpan",
    level: "inline",
    start(src: string) {
      return inlineStart(src, "[", 1, this.lexer.state.inLink);
    },
    tokenizer(src: string) {
      const label = scanLabel(src, 0);
      if (!label || src[label.end] !== "{") return undefined;
      const close = src.indexOf("}", label.end);
      if (close < 0 || close - label.end > 400 || src.slice(label.end, close).includes("\n")) return undefined;
      const colors = parseSpanAttributes(src.slice(label.end + 1, close));
      if (!colors) return undefined;
      return { type: "flowColorSpan", raw: src.slice(0, close + 1), colors, tokens: this.lexer.inlineTokens(label.label) };
    },
    renderer(token) {
      const { color, highlight } = token.colors as SpanColors;
      let html = this.parser.parseInline(token.tokens || []);
      // Validated above: "#" and six hex digits, nothing else.
      if (color) html = `<span style="color: ${color}">${html}</span>`;
      if (highlight) html = `<mark data-color="${highlight}" style="background-color: ${highlight}">${html}</mark>`;
      return html;
    },
  };
}

// What the import asks the database (lib/mcp-blocks.ts answers; a refusal
// is thrown there, so a null here only means "not answered yet"):
//   ("user", id, label)     → { label }      a person this writer may mention
//   ("page", id)            → { title }      a page this writer may read
//   ("title", title)        → { id, title }  the page "![[Title]]" names
//   ("day", date)           → { id, title }  the journal day of that date
//   ("keep", name, key)     → { html }       the block a placeholder keeps
//   ("synced", id)          → { html }       an existing synced block
//   ("syncedNew", markdown, n) → { id }      a new synced block of that content
//                                            (made once the whole text converted)
//   ("query", config)       → { html }       a query block (the stored one when unchanged)
//   ("linked", id, source, compact, width) → { html }  a linked database this text holds
//   ("database", source, view, compact, width, n) → { html }  a new linked database
// (`n` counts the blocks of one text, so two alike stay two.)
//   ("file", id, title, display, width) → { html }  an uploaded file's block
//   ("media", url)          → { html }       an outside embed this text holds
//   ("image", url, image)   → { image }      a link card's picture ("" for none)
export type DirectiveLookup = (kind: string, ...args: string[]) => Record<string, string> | null;

const plainLabel = (html: string) =>
  decodeValue(
    html
      .replace(/<[^>]*>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&#39;/g, "'"),
  )
    .replace(/\s+/g, " ")
    .trim();
const BADGE_COLORS = ["gray", "blue", "green", "red", "yellow", "orange", "purple", "pink", "teal"];

type Escape = (text: string) => string;
type Extension = TokenizerAndRendererExtension;
type Settings = {
  toc: (raw: unknown) => number;
  subPages: (raw: unknown) => string;
  recent: (raw: unknown) => string;
  library: (raw: unknown) => string;
  embed: (page: { pageId: string; blockId: string; heading: string }) => Record<string, string>;
  parseEmbed: (text: string) => { title: string; heading: string } | null;
};
type Nested = Token & { name?: string; attrs?: Record<string, string>; tokens?: Token[] };
// The marked extensions for the directives above. `escaped` writes text
// into HTML; the cleaning (lib/document-server.ts cleanHtml) and the
// editor's schema still decide what is kept.
export function directiveExtensions(lookup: DirectiveLookup, escaped: Escape, settings: Settings): Extension[] {
  const label = (parser: { parseInline: (tokens: Token[]) => string }, tokens: Token[] | undefined) => plainLabel(parser.parseInline(tokens || []));
  // New blocks of this text, counted in their order (the same in every pass).
  let count = 0,
    level = 0;
  // Synced, query and linked database blocks (#920, phase 2).
  const blockDirective = (name: string, title: string, attrs: Record<string, string>): Record<string, string> | null => {
    if (name === "synced") {
      if (attrs.id === undefined) throw new DirectiveError("::synced braucht id= eines bestehenden synchronisierten Blocks; einen neuen erstellt :::synced … :::.");
      if (!isId(attrs.id)) throw new DirectiveError(`Unbekannter synchronisierter Block: ${attrs.id.slice(0, 60)}`);
      return lookup("synced", attrs.id.toLowerCase());
    }
    if (name === "query") {
      const result = queryDirectiveConfig(title, attrs);
      if ("errors" in result) throw new DirectiveError(result.errors[0]);
      return lookup("query", result.config);
    }
    // ::database: options of the block, then the one this text holds or a new one.
    for (const key of Object.keys(attrs))
      if (!["id", "source", "view", "compact", "width"].includes(key)) throw new DirectiveError(`Unbekanntes Attribut „${key}“ in ::database (erlaubt: id, source, view, compact, width).`);
    if (attrs.compact !== undefined && !["true", "false"].includes(attrs.compact)) throw new DirectiveError(`Ungültiger Wert „${attrs.compact.slice(0, 40)}“ für compact in ::database (erlaubt: true, false).`);
    if (attrs.width !== undefined && !["full", "normal"].includes(attrs.width)) throw new DirectiveError(`Ungültiger Wert „${attrs.width.slice(0, 40)}“ für width in ::database (erlaubt: full, normal).`);
    const compact = attrs.compact === "true" ? "true" : "",
      width = attrs.width === "full" ? "full" : "";
    if (attrs.source !== undefined && !isId(attrs.source)) throw new DirectiveError(`Unbekannte Datenbank in ::database: ${attrs.source.slice(0, 60)}`);
    const source = (attrs.source ?? "").toLowerCase();
    if (attrs.id !== undefined) {
      if (attrs.view !== undefined) throw new DirectiveError("view= gibt es nur bei einem neuen ::database-Block (ohne id=).");
      return lookup("linked", attrs.id, source, compact, width);
    }
    if (!source) throw new DirectiveError("::database braucht source=<Datenbank-ID> (oder id= eines Blocks dieses Texts).");
    if (attrs.view !== undefined && !/^[\w-]{1,64}$/.test(attrs.view)) throw new DirectiveError(`Unbekannte Ansicht in ::database: ${attrs.view.slice(0, 60)}`);
    return lookup("database", source, attrs.view ?? "", compact, width, String(++count));
  };
  const inline: Extension = {
    name: "flowDirective",
    level: "inline",
    start(src: string) {
      return inlineStart(src, /:(?:mention|badge|spoiler|date|value)\[/, 9, this.lexer.state.inLink);
    },
    tokenizer(src: string) {
      const found = scanDirective(src, 1, INLINE_DIRECTIVES);
      if (!found || found.label === null) return undefined;
      return { type: "flowDirective", raw: src.slice(0, found.end), name: found.name, attrs: found.attrs, tokens: this.lexer.inlineTokens(found.label) };
    },
    renderer(token) {
      const attrs = token.attrs as Record<string, string>;
      const text = () => label(this.parser, token.tokens);
      if (token.name === "spoiler") return `<span data-spoiler="">${this.parser.parseInline(token.tokens || [])}</span>`;
      if (token.name === "date") return dateChipHtml(text(), attrs, escaped);
      if (token.name === "badge") {
        const color = BADGE_COLORS.includes(attrs.color) ? attrs.color : "gray";
        return `<span data-status-badge="${color}">${escaped(text().slice(0, 60))}</span>`;
      }
      if (token.name === "value") {
        // Without attributes: one of a published copy, which names no record.
        if (!Object.keys(attrs).length) return recordValueHtml(null);
        for (const key of ["database", "record"])
          if (!isId(attrs[key] ?? "")) throw new DirectiveError(":value braucht database=, record= und property= (die IDs der Datenbank, des Eintrags und der Eigenschaft).");
        if (!isRecordValueField(attrs.property)) throw new DirectiveError(":value braucht database=, record= und property= (die IDs der Datenbank, des Eintrags und der Eigenschaft).");
        const ref = { pageId: attrs.database.toLowerCase(), rowId: attrs.record.toLowerCase(), fieldId: attrs.property };
        return lookup("value", ref.pageId, ref.rowId, ref.fieldId) ? recordValueHtml(ref) : "";
      }
      if (attrs.user !== undefined) {
        if (!isId(attrs.user)) throw new DirectiveError(`Unbekannte Person in einer Erwähnung: ${attrs.user.slice(0, 60)}`);
        const person = lookup("user", attrs.user.toLowerCase(), text());
        return person ? `<span data-mention="${attrs.user.toLowerCase()}" class="mention">@${escaped(person.label)}</span>` : "";
      }
      if (attrs.page !== undefined) {
        if (!isId(attrs.page)) throw new DirectiveError(`Unbekannte Seite in einer Erwähnung: ${attrs.page.slice(0, 60)}`);
        const page = lookup("page", attrs.page.toLowerCase());
        return page ? `<a href="/#page=${attrs.page.toLowerCase()}">${escaped(text() || page.title || "?")}</a>` : "";
      }
      // A tag in the text (#984, lib/tag-mention.ts): one of the page's
      // workspace and space; an unknown one stays its "#Name" as text.
      if (attrs.tag !== undefined) {
        if (!isId(attrs.tag)) throw new DirectiveError(`Unbekannter Tag in einer Erwähnung: ${attrs.tag.slice(0, 60)}`);
        const tag = lookup("tag", attrs.tag.toLowerCase());
        const name = tag?.name || text().replace(/^#/, "");
        return tag ? `<span data-tag="${attrs.tag.toLowerCase()}" class="tag-mention">#${escaped(name)}</span>` : escaped(name ? `#${name}` : "");
      }
      if (attrs.date !== undefined) {
        if (!isDay(attrs.date)) throw new DirectiveError(`Ungültiges Datum in einer Erwähnung: ${attrs.date.slice(0, 20)}`);
        const day = lookup("day", attrs.date);
        return day ? `<a href="/#page=${day.id}">${escaped(day.title || attrs.date)}</a>` : "";
      }
      throw new DirectiveError("Eine Erwähnung braucht user=, page= oder date=.");
    },
  };
  const leaf: Extension = {
    name: "flowBlock",
    level: "block",
    start(src: string) {
      const index = src.search(/^ {0,3}(?::{2}[a-z]|!\[\[)/m);
      return index < 0 ? undefined : index;
    },
    tokenizer(src: string) {
      const lead = /^ {0,3}/.exec(src)![0].length;
      const line = /^[^\n]*/.exec(src.slice(lead))![0];
      // Obsidian's embed of a page or section on a line of its own.
      const wiki = line.startsWith("![[") ? settings.parseEmbed(line) : null;
      if (wiki) {
        const rest = /^[^\n]*(?:\n+|$)/.exec(src.slice(lead))![0];
        return { type: "flowBlock", raw: src.slice(0, lead + rest.length), name: "embed", attrs: {}, title: wiki.title, heading: wiki.heading };
      }
      const found = scanDirective(src.slice(lead), 2, LEAF_DIRECTIVES);
      const after = found && /^[ \t]*(?:\n+|$)/.exec(src.slice(lead + found.end));
      if (!found || !after) return undefined;
      return { type: "flowBlock", raw: src.slice(0, lead + found.end + after[0].length), name: found.name, attrs: found.attrs, tokens: this.lexer.inlineTokens(found.label ?? "") };
    },
    renderer(token) {
      const attrs = token.attrs as Record<string, string>;
      const text = () => label(this.parser, token.tokens);
      switch (token.name) {
        case "linkcard": {
          let url: URL | null = null;
          try {
            url = new URL(attrs.url || "");
          } catch {
            url = null;
          }
          if (!url || url.protocol !== "https:" || url.username || url.password) throw new DirectiveError("Eine Linkkarte braucht eine https-Adresse (url=).");
          const image = attrs.image ? lookup("image", url.href, attrs.image) : { image: "" };
          if (!image) return "";
          const title = text() || attrs.title || "";
          return `<div data-link-card="${escaped(url.href)}" data-link-title="${escaped(title.slice(0, 500))}" data-link-provider="${escaped((attrs.provider ?? url.hostname).slice(0, 200))}" data-link-description="${escaped((attrs.description || "").slice(0, 1000))}" data-link-image="${escaped(image.image || "")}"></div>\n`;
        }
        case "file": {
          for (const key of Object.keys(attrs))
            if (!["id", "display", "width"].includes(key)) throw new DirectiveError(`Unbekanntes Attribut „${key}“ in ::file (erlaubt: id, display, width).`);
          if (!isId(attrs.id ?? "")) throw new DirectiveError("::file braucht id=<Datei-ID> (die ID aus /api/files/<ID>).");
          if (attrs.display !== undefined && !["full", "compact", "pages"].includes(attrs.display)) throw new DirectiveError(`Ungültiger Wert „${attrs.display.slice(0, 40)}“ für display in ::file (erlaubt: full, compact, pages).`);
          if (attrs.width !== undefined && !["25", "50", "75", "100"].includes(attrs.width)) throw new DirectiveError(`Ungültiger Wert „${attrs.width.slice(0, 40)}“ für width in ::file (erlaubt: 25, 50, 75, 100).`);
          const file = lookup("file", attrs.id.toLowerCase(), text(), attrs.display ?? "", attrs.width ?? "");
          return file ? `${file.html}\n` : "";
        }
        case "embed": {
          if (attrs.url !== undefined) {
            const media = lookup("media", attrs.url);
            return media ? `${media.html}\n` : "";
          }
          let pageId = attrs.page,
            heading = attrs.heading ?? "";
          if (pageId !== undefined) {
            if (!isId(pageId)) throw new DirectiveError(`Unbekannte Seite zum Einbetten: ${pageId.slice(0, 60)}`);
            pageId = pageId.toLowerCase();
            if (!lookup("page", pageId)) return "";
          } else {
            // ::embed[Title#Section] or ![[Title#Section]]: by title.
            const named = token.title !== undefined ? { title: String(token.title), heading: String(token.heading || "") } : settings.parseEmbed(`![[${text()}]]`);
            if (!named) throw new DirectiveError("Eine Einbettung braucht page= oder einen Seitentitel.");
            const found = lookup("title", named.title);
            if (!found) return "";
            pageId = found.id;
            if (attrs.heading === undefined) heading = named.heading;
          }
          const embed = settings.embed({ pageId, blockId: attrs.section || "", heading });
          return `<div ${Object.entries(embed).map(([name, value]) => `${name}="${escaped(value)}"`).join(" ")}></div>\n`;
        }
        case "toc":
          return `<div data-toc-block="${settings.toc(attrs.depth ?? attrs.level ?? "3")}"></div>\n`;
        case "subpages":
          return `<div data-sub-pages="${escaped(settings.subPages({ depth: Number(attrs.depth) || 1, sort: attrs.sort, tag: attrs.tag }))}"></div>\n`;
        case "recent":
          return `<div data-recent-pages="${escaped(settings.recent({ scope: attrs.scope, limit: Number(attrs.limit) || 10, journal: attrs.journal === "true" }))}"></div>\n`;
        // "Verlinkt von" and "Nicht verlinkte Erwähnungen" (#2011).
        case "backlinks":
        case "mentions":
          return `<div data-recent-pages="${escaped(settings.recent({ list: String(token.name) }))}"></div>\n`;
        case "library":
          return `<div data-library-nav="${escaped(settings.library({ shelf: attrs.shelf, book: attrs.book, view: attrs.view }))}"></div>\n`;
        default: {
          // A placeholder of phase 1: the block it names, as stored in this text.
          if (attrs.keep) {
            const kept = lookup("keep", String(token.name), attrs.keep);
            return kept ? `${kept.html}\n` : "";
          }
          const found = blockDirective(String(token.name), text(), attrs);
          return found ? `${found.html}\n` : "";
        }
      }
    },
  };
  const container: Extension = {
    name: "flowContainer",
    level: "block",
    start(src: string) {
      const index = src.search(/^ {0,3}:{3,}[a-z]/m);
      return index < 0 ? undefined : index;
    },
    tokenizer(src: string) {
      const found = scanContainer(src);
      if (!found) return undefined;
      // A new synced block's content is converted on its own (it becomes a page).
      if (found.name === "synced") return { type: "flowContainer", raw: found.raw, name: found.name, attrs: found.attrs, body: found.body, tokens: [] };
      return { type: "flowContainer", raw: found.raw, name: found.name, attrs: found.attrs, tokens: this.lexer.blockTokens(found.body, []) };
    },
    renderer(token) {
      if (token.name === "synced") {
        if (Object.keys(token.attrs as Record<string, string>).length) throw new DirectiveError("Ein neuer :::synced-Block nimmt keine Attribute; einen bestehenden zeigt ::synced{id=…}.");
        const body = String(token.body || "").trim();
        if (!body) throw new DirectiveError("Ein neuer :::synced-Block braucht Inhalt.");
        const made = lookup("syncedNew", body, String(++count));
        return made ? `<div data-synced-block="${escaped(made.id)}"></div>\n` : "";
      }
      if (token.name === "column") throw new DirectiveError("Eine :::column gehört in einen ::::columns-Block.");
      const columns = ((token.tokens || []) as Nested[]).filter((t) => t.type !== "space");
      if (columns.some((t) => t.type !== "flowContainer" || t.name !== "column") || columns.length < 2 || columns.length > MAX_COLUMNS)
        throw new DirectiveError("Ein ::::columns-Block enthält zwei bis vier :::column-Blöcke und sonst nichts.");
      if (level >= MAX_COLUMN_LEVELS) throw new DirectiveError("Ein ::::columns-Block in einer Spalte nimmt keinen weiteren auf: Spalten in Spalten gehen nur eine Ebene tief.");
      level++;
      const inner = columns.map((column) => {
        const width = columnWidthValue(column.attrs?.width);
        const body = this.parser.parse(column.tokens || []).trim();
        return `<div data-column="true"${width ? ` data-width="${width}"` : ""}>${body || "<p></p>"}</div>`;
      });
      level--;
      return `<div data-columns="true">${inner.join("")}</div>\n`;
    },
  };
  return [container, leaf, inline, colorSpanExtension()];
}
