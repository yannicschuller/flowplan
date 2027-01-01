// A stored document as the blocks a display draws (docs/specs/displays.md
// §6): plain texts and structure, pictures by the ids of media-id.ts, no
// HTML. Used for pages, announcements, text tiles and welcome texts, and
// meant for slides and live meeting notes as well.
//
// What never comes along: comments (they are not part of the stored
// document), suggested changes (the text shows as it is without them), the
// text of spoilers, meeting transcripts, e-mails, lists worked out for one
// reader (queries, recently changed pages, sub-pages – the display is
// limited to the assigned page), and names of pages the person who
// assigned the content may not read. What a display cannot draw is named
// (`unsupported`). Embedded pages and synced blocks go through
// access.ts source().
//
// Every document is bounded (LIMITS): it is parsed in parts and only as far
// as it is shown, letting other requests in between.
import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import { Parser } from "htmlparser2";
import { one } from "../../db";
import { translate, localeTag } from "../../i18n";
import { calloutType, type CalloutType } from "../../document-schema";
import { calloutColor, calloutIcon } from "../../callout-types";
import { blockColor } from "../../block-colors";
import { citedWorks, formatReference, inlineCitation, parseItemAttribute } from "../../citations";
import { cleanDateChip, formatDateChip } from "../../date-chip";
import { footnoteText } from "../../footnotes";
import { linkedViewsSchema } from "../../linked-views";
import { parsePageLocation } from "../../page-location";
import { embedSection } from "../../page-embed-server";
import { statusColor, statusText, tocLevel } from "../../page-blocks";
import { discoveryBlockOf } from "../../page-blocks-node";
import { tabTitle } from "../../tabs-commands";
import { tabColor, withTabEmoji } from "../../tab-look";
import { tagMentionText } from "../../tag-mention";
import { isClosedStatus, shownStatusOf } from "../../task-status";
import { parseTaskAssignees } from "../../task-assignee";
import { viewOf } from "../../image-view";
import { documentNodes } from "./nodes";
import { filePicture, boardPicture, blockPicture } from "./picture";
import { metricText, openDatabase, recordName, recordTable } from "./records";
import { clip, line, nearestColor, paletteColor, shortDay } from "./format";
import type { Reader } from "./access";
import type { Block, ListItem, PaletteColor, Span } from "../types";

export const LIMITS = {
  // Blocks (nested ones and list items count) and characters of a document.
  blocks: 400,
  text: 40_000,
  images: 40,
  // Pages and databases a document brings along, and how deep.
  sources: 12,
  depth: 2,
  tableRows: 40,
  tableColumns: 12,
} as const;

export type DocumentOptions = {
  // Whose document this is: the page, and the record of a database. Its
  // drawings and diagrams are found again through it.
  source?: { pageId: string; rowId?: string };
  maxBlocks?: number;
  maxText?: number;
};
type State = { blocks: number; text: number; images: number; sources: number; cut: boolean; chain: string[] };

export async function documentBlocks(html: string, reader: Reader, options: DocumentOptions = {}): Promise<Block[]> {
  const state = newState(options);
  const blocks = await new Converter(reader, state, options.source).document(html);
  if (state.cut) blocks.push(cutNote(reader));
  return blocks;
}
const newState = (options: DocumentOptions): State => ({
  blocks: options.maxBlocks ?? LIMITS.blocks,
  text: options.maxText ?? LIMITS.text,
  images: LIMITS.images,
  sources: LIMITS.sources,
  cut: false,
  chain: options.source ? [options.source.pageId] : [],
});
const cutNote = (reader: Reader): Block => ({ type: "unsupported", label: translate(reader.ctx.lang)("Gekürzt – der Rest steht auf der Seite.", "Shortened – the rest is on the page.") });

// Some top-level blocks of a document that was read already: a slide
// (slides.ts), a part of a meeting's notes (../notes.ts). `html`: the whole
// document, for a table of contents among them.
export async function nodeBlocks(nodes: readonly PMNode[], reader: Reader, options: DocumentOptions & { html?: string } = {}): Promise<Block[]> {
  const state = newState(options);
  const blocks = await new Converter(reader, state, options.source).nodes(nodes, options.html ?? "");
  if (state.cut) blocks.push(cutNote(reader));
  return blocks;
}

const CALLOUTS: Record<CalloutType, PaletteColor> = { note: "blue", tip: "green", important: "purple", warning: "orange", caution: "red" };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
type Style = Omit<Span, "text">;

class Converter {
  private t: ReturnType<typeof translate>;
  private cited: { key: string; item: string }[] = [];
  private outline: { level: number; text: string }[] | null = null;
  private html = "";
  constructor(
    private reader: Reader,
    private state: State,
    private source?: { pageId: string; rowId?: string },
  ) {
    this.t = translate(reader.ctx.lang);
  }

  async document(html: string): Promise<Block[]> {
    this.html = html;
    const out: Block[] = [];
    for await (const node of documentNodes(html)) {
      if (this.full()) break;
      if (!node) this.state.cut = true;
      else await this.block(node, out);
    }
    return out;
  }
  async nodes(nodes: readonly PMNode[], html: string): Promise<Block[]> {
    this.html = html;
    const out: Block[] = [];
    for (const node of nodes) {
      if (this.full()) break;
      await this.block(node, out);
    }
    return out;
  }
  private full() {
    if (this.state.blocks > 0 && this.state.text > 0) return false;
    this.state.cut = true;
    return true;
  }
  private push(out: Block[], block: Block) {
    this.state.blocks--;
    out.push(block);
  }
  private unsupported(out: Block[], kind: string, name = "") {
    const own = line(name, 120);
    this.push(out, { type: "unsupported", label: `${own && own !== kind ? `${kind}: ${own}` : kind} (${this.t("nur in Flowplan", "only in Flowplan")})` });
  }
  private take(text: string) {
    const left = Math.max(0, this.state.text);
    this.state.text -= text.length;
    if (text.length <= left) return text;
    this.state.cut = true;
    return clip(text, left);
  }

  // ---- inline ----

  private async spans(node: PMNode, base: Style = {}): Promise<Span[]> {
    const out: Span[] = [];
    const add = (raw: string, style: Style = {}) => {
      const text = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\ufeff]/g, "");
      if (!text || this.state.text <= 0) return void (text && (this.state.cut = true));
      const span: Span = { text: this.take(text), ...base, ...style };
      const last = out[out.length - 1];
      if (last && sameStyle(last, span)) last.text += span.text;
      else if (span.text) out.push(span);
    };
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      const style = markStyle(child.marks);
      if (!style) continue;
      const a = child.attrs;
      switch (child.type.name) {
        case "text":
          add(hiddenMark(child.marks) ? "•••" : child.text || "", style);
          break;
        case "hardBreak":
          add("\n", style);
          break;
        case "mention":
          add(`@${await this.person(String(a.userId || ""), String(a.label || ""))}`, style);
          break;
        case "pageLink":
          add(await this.pageName(String(a.href || "")), style);
          break;
        case "tagMention":
          add(tagMentionText(String(a.name || "")), style);
          break;
        case "statusBadge":
          add(statusText(a.text), { ...style, bold: true, color: paletteColor(statusColor(a.color)) ?? "gray" });
          break;
        case "dateChip": {
          const value = cleanDateChip(a as { date?: unknown });
          const { lang, zone, hour12, now } = this.reader.ctx;
          if (value) add(formatDateChip(value, { tag: localeTag(lang), zone, hours: hour12 ? 12 : 24, today: new Date(now).toISOString().slice(0, 10) }).label, style);
          break;
        }
        // A record's property (#1885): a screen on the wall is read by
        // anyone, so it says neither the value nor whose it is.
        case "recordValue":
          add(this.t("Nicht verfügbar", "Not available"), { ...style, color: "gray" });
          break;
        case "mathInline":
          add(String(a.expression || ""), { ...style, code: true });
          break;
        case "citation":
          this.cited.push({ key: String(a.key || ""), item: String(a.item || "") });
          add(inlineCitation(parseItemAttribute(a.item), String(a.locator || ""), this.t), style);
          break;
        case "footnote": {
          const note = footnoteText(a.note);
          if (note) add(` (${note})`, { ...style, color: "gray" });
          break;
        }
        // The passage of a transcript a summary rests on: nothing to open here.
        case "meetingCite":
          break;
        default:
          add(child.textContent, style);
      }
    }
    return out;
  }
  private async person(id: string, label: string) {
    const member = (await this.reader.members()).get(id);
    if (member) return member;
    // Somebody the display may not name; a group or an older mention without
    // an account keeps its text.
    return /^[0-9a-f-]{36}$/i.test(id) ? this.t("Unbekannte Person", "Unknown person") : label;
  }
  // A page link chip: the page's or record's current name, when readable.
  private async pageName(href: string) {
    const unavailable = this.t("Seite nicht verfügbar", "Page not available");
    const at = href.indexOf("#page=");
    const target = at < 0 ? null : parsePageLocation(href.slice(at));
    const page = target && (await this.reader.source(target.pageId));
    if (!page) return unavailable;
    if (target.rowId) return (await recordName(this.reader, page, target.rowId)) ?? unavailable;
    return line(page.title) || this.t("Ohne Titel", "Untitled");
  }

  // ---- blocks ----

  private async children(node: PMNode, out: Block[] = []) {
    for (let i = 0; i < node.childCount && !this.full(); i++) await this.block(node.child(i), out);
    return out;
  }
  private async block(node: PMNode, out: Block[]): Promise<void> {
    const { t } = this;
    const a = node.attrs;
    switch (node.type.name) {
      case "paragraph": {
        const spans = await this.spans(node, colored(a.blockColor));
        // Empty lines are spacing of the page, not of a display.
        if (spans.some((span) => span.text.trim())) this.push(out, { type: "paragraph", spans });
        return;
      }
      case "heading": {
        const spans = await this.spans(node, colored(a.blockColor));
        if (spans.length) this.push(out, { type: "heading", level: headingLevel(a.level), spans });
        return;
      }
      case "bulletList":
      case "orderedList":
      case "taskList":
        return await this.list(node, out);
      case "blockquote": {
        const blocks = await this.children(node);
        if (blocks.length) this.push(out, { type: "quote", blocks });
        return;
      }
      case "callout": {
        const icon = calloutIcon(a.icon);
        const color = calloutColor(a.color) ?? CALLOUTS[calloutType(a.type)];
        const blocks = await this.children(node);
        this.push(out, { type: "callout", color, ...(icon ? { icon } : {}), blocks });
        return;
      }
      case "toggle": {
        // Nobody unfolds anything on a display: title and content.
        const title = line(String(a.title || ""));
        const level = Number(a.heading);
        if (title) this.push(out, level ? { type: "heading", level: headingLevel(level), spans: [{ text: this.take(title) }] } : { type: "paragraph", spans: [{ text: this.take(title), bold: true }] });
        await this.children(node, out);
        return;
      }
      case "codeBlock": {
        const language = String(a.language || "").toLowerCase().replace(/[^a-z0-9+#.-]/g, "").slice(0, 40);
        const text = this.take(node.textContent.replace(/\n+$/, ""));
        if (text) this.push(out, { type: "code", text, ...(language ? { language } : {}) });
        return;
      }
      case "horizontalRule":
        this.push(out, { type: "divider" });
        return;
      case "pageBreak":
        return;
      case "table":
        return await this.table(node, out);
      case "columns":
      case "column":
        await this.children(node, out);
        return;
      case "tabs":
        for (let i = 0; i < node.childCount && !this.full(); i++) {
          const tab = node.child(i);
          this.push(out, { type: "heading", level: 3, spans: [{ text: this.take(line(withTabEmoji(tabTitle(tab.attrs.title), tab.attrs.icon))), ...colored(tabColor(tab.attrs.color)) }] });
          await this.children(tab, out);
        }
        return;
      case "image": {
        const alt = line(String(a.alt || ""));
        const src = String(a.src || "");
        const picture = this.source && this.state.images-- > 0 ? await filePicture(this.reader, src, viewOf(a), this.source.pageId) : null;
        if (!picture) return this.unsupported(out, t("Bild", "Image"), alt);
        this.push(out, { type: "image", ...picture, ...(alt ? { alt } : {}) });
        const caption = line(String(a.caption || ""), 400);
        if (caption) this.push(out, { type: "paragraph", spans: [{ text: this.take(caption), color: "gray" }] });
        return;
      }
      case "flowDiagram":
      case "drawioBlock":
      case "drawBlock": {
        const picture = this.source && this.state.images-- > 0 ? await blockPicture(this.reader, node, this.source) : null;
        if (picture) this.push(out, { type: "image", ...picture });
        // A drawing nobody drew into is an empty line.
        else if (node.type.name !== "drawBlock") this.unsupported(out, t("Diagramm", "Diagram"));
        return;
      }
      case "whiteboardEmbed": {
        const page = this.state.sources-- > 0 ? await this.reader.source(String(a.pageId || "")) : null;
        const picture = page?.kind === "whiteboard" && this.state.images-- > 0 ? await boardPicture(this.reader, page) : null;
        if (picture) this.push(out, { type: "image", ...picture, ...(page!.title ? { alt: line(page!.title) } : {}) });
        else this.unsupported(out, "Whiteboard", page?.title);
        return;
      }
      case "mathBlock":
        if (String(a.expression || "").trim()) this.push(out, { type: "code", text: this.take(String(a.expression)), language: "latex" });
        return;
      case "mermaidBlock":
        return this.unsupported(out, t("Diagramm", "Diagram"));
      case "functionPlot":
        return this.unsupported(out, t("Funktionsgraph", "Function graph"));
      case "metricBlock": {
        const spans = this.state.sources-- > 0 ? await metricText(this.reader, String(a.metric || "")) : null;
        if (spans) this.push(out, { type: "paragraph", spans });
        else this.unsupported(out, t("Kennzahl", "Metric"));
        return;
      }
      case "queryBlock":
        return this.unsupported(out, t("Abfrage", "Query"));
      case "subPages":
        return this.unsupported(out, t("Unterseiten", "Sub-pages"));
      case "recentPages": {
        const list = discoveryBlockOf(a.config);
        if (list) return this.unsupported(out, list === "backlinks" ? t("Verlinkt von", "Linked from") : t("Nicht verlinkte Erwähnungen", "Unlinked mentions"));
        return this.unsupported(out, t("Zuletzt geändert", "Recently changed"));
      }
      case "libraryNav":
        return this.unsupported(out, t("Buch oder Regal", "Book or shelf"));
      case "tocBlock": {
        const level = tocLevel(a.config);
        const headings = this.headings().filter((h) => h.level <= level);
        if (!headings.length) return;
        const top = Math.min(...headings.map((h) => h.level));
        const items = headings.slice(0, Math.max(0, this.state.blocks)).map((h): ListItem => ({ spans: [{ text: this.take(h.text) }], depth: h.level - top }));
        this.state.blocks -= items.length;
        this.push(out, { type: "list", ordered: false, items });
        return;
      }
      case "syncedBlock":
        return await this.embed(out, String(a.pageId || ""), {}, t("Synchronisierter Block", "Synced block"));
      case "pageEmbed":
        return await this.embed(out, String(a.pageId || ""), { block: String(a.sectionId || ""), heading: String(a.heading || "") }, t("Eingebettete Seite", "Embedded page"));
      case "linkedDatabase": {
        const label = t("Datenbank", "Database");
        const page = this.state.sources-- > 0 ? await this.reader.source(String(a.source || "")) : null;
        if (page?.kind !== "database") return this.unsupported(out, label);
        const view = linkedView(a.views);
        const db = await openDatabase(this.reader, page, view ?? undefined);
        const table = db && view?.type !== "form" && view?.type !== "flowlet" ? await recordTable(db) : null;
        if (!table) return this.unsupported(out, label, page.title);
        this.push(out, { type: "heading", level: 3, spans: [{ text: this.take(line(page.title) || label) }] });
        const rows = [table.columns.map((c): Span[] => [{ text: c.name }]), ...table.rows.map((r) => r.cells.map((c): Span[] => (c.text ? [{ text: c.text, ...(c.color ? { color: c.color } : {}) }] : [])))];
        this.state.text -= rows.flat(2).reduce((sum, span) => sum + span.text.length, 0);
        this.push(out, { type: "table", header: true, rows });
        if (table.more) this.push(out, { type: "paragraph", spans: [{ text: this.t(`${table.more} weitere`, `${table.more} more`), color: "gray" }] });
        return;
      }
      case "bibliography": {
        const works = citedWorks(this.cited);
        if (!works.length) return;
        this.push(out, { type: "heading", level: 2, spans: [{ text: line(String(a.title || "")) || t("Literaturverzeichnis", "References") }] });
        const items = works.slice(0, 100).map((item): ListItem => ({ spans: formatReference(item, t).map((part) => ({ text: this.take(part.text), ...(part.italic ? { italic: true as const } : {}) })), depth: 0 }));
        this.push(out, { type: "list", ordered: false, items });
        return;
      }
      case "linkCard": {
        const title = line(String(a.title || a.url || ""));
        const provider = line(String(a.provider || ""));
        if (title) this.push(out, { type: "paragraph", spans: [{ text: this.take(title), bold: true }, ...(provider ? [{ text: ` · ${provider}`, color: "gray" as const }] : [])] });
        return;
      }
      case "media": {
        const kinds: Record<string, string> = { audio: "Audio", video: "Video", embed: "Video", pdf: "PDF" };
        return this.unsupported(out, kinds[String(a.kind)] ?? t("Datei", "File"), String(a.title || ""));
      }
      case "meeting": {
        const title = line(String(a.title || "")) || t("Besprechung", "Meeting");
        this.push(out, { type: "heading", level: 2, spans: [{ text: this.take(title) }] });
        await this.children(node, out);
        return;
      }
      case "meetingSummary":
      case "meetingAgenda": {
        const blocks = await this.children(node);
        if (!blocks.length) return;
        this.push(out, { type: "heading", level: 3, spans: [{ text: node.type.name === "meetingSummary" ? t("Zusammenfassung", "Summary") : t("Notizen", "Notes") }] });
        out.push(...blocks);
        return;
      }
      // Who said what, word by word, is not for a wall.
      case "meetingTranscript":
        if (node.childCount) this.unsupported(out, t("Transkript", "Transcript"));
        return;
      // Subject, sender and text of a mail are its reader's alone.
      case "mailCard":
        return this.unsupported(out, t("E-Mail", "Email"));
      case "workflowButton":
        return this.unsupported(out, t("Schaltfläche", "Button"), String(a.label || ""));
      case "pluginBlock":
        return this.unsupported(out, t("Erweiterung", "Extension"), String(a.label || ""));
      default:
        // A node type newer than this converter: named, never dropped.
        return this.unsupported(out, node.type.name);
    }
  }

  // Lists of every kind as one flat list with depths. What else an item
  // holds (code, a picture) follows its text; the list goes on after it,
  // with the number it had reached.
  private async list(node: PMNode, out: Block[]) {
    const ordered = node.type.name === "orderedList";
    let items: ListItem[] = [];
    let number = ordered ? Math.max(1, Math.floor(Number(node.attrs.start)) || 1) : 1;
    let first = number;
    const flush = () => {
      if (items.length) this.push(out, { type: "list", ordered, ...(ordered && first !== 1 ? { start: first } : {}), items });
      items = [];
      first = number;
    };
    const walk = async (list: PMNode, depth: number) => {
      const own = list.type.name === "orderedList";
      for (let i = 0; i < list.childCount && !this.full(); i++) {
        const item = list.child(i);
        const base = colored(item.attrs.blockColor);
        const task = item.type.name === "taskItem";
        let entry: ListItem | null = null;
        for (let k = 0; k < item.childCount && !this.full(); k++) {
          const child = item.child(k);
          if (k === 0 && child.type.name === "paragraph") {
            entry = { spans: await this.spans(child, base), depth: Math.min(depth, 8), ...(own !== ordered ? { ordered: own } : {}) };
            if (task) {
              entry.checked = isClosedStatus(shownStatusOf(item.attrs));
              const details = await this.taskDetails(item);
              if (details) entry.spans.push({ text: ` · ${details}`, color: "gray" });
            }
            this.state.blocks--;
            if (!depth) number++;
            items.push(entry);
          } else if (["bulletList", "orderedList", "taskList"].includes(child.type.name)) await walk(child, depth + 1);
          else if (child.type.name === "paragraph" && entry && items.at(-1) === entry) {
            const more = await this.spans(child, base);
            if (more.length) entry.spans.push({ text: "\n" }, ...more);
          } else {
            const nested: Block[] = [];
            await this.block(child, nested);
            if (!nested.length) continue;
            flush();
            out.push(...nested);
          }
        }
      }
    };
    await walk(node, 0);
    flush();
  }
  private async taskDetails(item: PMNode) {
    const names: string[] = [];
    for (const person of parseTaskAssignees(item.attrs.assignees)) names.push(await this.person(person.id, person.name));
    const due = String(item.attrs.due || "").slice(0, 10);
    return [names.join(", "), DAY.test(due) ? shortDay(due, this.reader.ctx) : ""].filter(Boolean).join(" · ");
  }

  private async table(node: PMNode, out: Block[]) {
    const rows: Span[][][] = [];
    // Cells reaching down from rows above, by column.
    let spanning: number[] = [];
    let header = false;
    const shown = Math.min(node.childCount, LIMITS.tableRows);
    for (let r = 0; r < shown && !this.full(); r++) {
      const row = node.child(r);
      const cells: Span[][] = [];
      const below: number[] = [];
      const skipSpanned = () => {
        while (spanning[cells.length] > 0) {
          below[cells.length] = spanning[cells.length] - 1;
          cells.push([]);
        }
      };
      let heads = row.childCount > 0;
      for (let i = 0; i < row.childCount && cells.length < LIMITS.tableColumns; i++) {
        const cell = row.child(i);
        heads &&= cell.type.name === "tableHeader";
        skipSpanned();
        const wide = Math.max(1, Math.min(50, Number(cell.attrs.colspan) || 1)),
          high = Math.max(1, Math.min(1000, Number(cell.attrs.rowspan) || 1));
        const content = await this.cellSpans(cell);
        for (let k = 0; k < wide; k++) {
          below[cells.length] = high - 1;
          cells.push(k ? [] : content);
        }
      }
      skipSpanned();
      spanning = below;
      if (r === 0) header = heads;
      rows.push(cells.slice(0, LIMITS.tableColumns));
    }
    if (node.childCount > shown) this.state.cut = true;
    const width = Math.max(0, ...rows.map((row) => row.length));
    if (!width) return;
    for (const row of rows) while (row.length < width) row.push([]);
    this.state.blocks -= Math.floor(rows.length / 4);
    this.push(out, { type: "table", header, rows });
  }
  // Everything a cell holds as one run of text, a line per block.
  private async cellSpans(cell: PMNode): Promise<Span[]> {
    const blocks: Block[] = [];
    const before = this.state.blocks;
    await this.children(cell, blocks);
    this.state.blocks = before;
    const base = colored(cell.attrs.blockColor);
    const out: Span[] = [];
    for (const spans of blocks.flatMap(blockLines)) {
      if (out.length) out.push({ text: "\n" });
      out.push(...spans.map((span) => ({ ...base, ...span })));
    }
    return out;
  }

  // The headings of the document this table of contents stands in.
  private headings() {
    return (this.outline ??= outlineOf(this.html));
  }

  // The content of another page in place of the block that names it.
  private async embed(out: Block[], pageId: string, section: { block?: string; heading?: string }, label: string) {
    const { state } = this;
    if (state.chain.includes(pageId) || state.chain.length > LIMITS.depth || state.sources-- <= 0) return this.unsupported(out, label);
    const page = await this.reader.source(pageId);
    if (page?.kind !== "document" || page.archived_at) return this.unsupported(out, label);
    const stored = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.id))?.html || "";
    const html = section.block || section.heading ? embedSection(stored, section)?.html : stored;
    if (!html) return this.unsupported(out, label, page.synced ? "" : page.title);
    state.chain.push(page.id);
    out.push(...(await new Converter(this.reader, state, { pageId: page.id }).document(html)));
    state.chain.pop();
  }
}

const headingLevel = (level: unknown) => Math.max(1, Math.min(3, Number(level) || 1)) as 1 | 2 | 3;
// A block's text colour; a background colour stays the page's.
const colored = (value: unknown): Style => {
  const name = blockColor(value);
  const color = name && !name.includes("-") ? paletteColor(name) : undefined;
  return color ? { color } : {};
};
// The marks of a text; null for text that is only suggested.
function markStyle(marks: readonly Mark[]): Style | null {
  const style: Style = {};
  for (const mark of marks) {
    const name = mark.type.name;
    if (name === "suggestion" && mark.attrs.kind !== "delete") return null;
    if (name === "bold" || name === "italic" || name === "strike" || name === "code") style[name] = true;
    else if (name === "textColor") {
      const color = nearestColor(mark.attrs.color);
      if (color) style.color = color;
    }
  }
  return style;
}
// A spoiler shows on a click; nobody clicks here.
const hiddenMark = (marks: readonly Mark[]) => marks.some((mark) => mark.type.name === "spoiler");
const sameStyle = (a: Span, b: Span) => a.bold === b.bold && a.italic === b.italic && a.strike === b.strike && a.code === b.code && a.color === b.color;
// "3.", "•" or a box before each item, counted per depth.
function listMarkers({ ordered, start, items }: Extract<Block, { type: "list" }>) {
  const counts: number[] = [];
  return items.map((item) => {
    counts.length = Math.min(counts.length, item.depth + 1);
    counts[item.depth] = (counts[item.depth] ?? (item.depth ? 0 : (start ?? 1) - 1)) + 1;
    return item.checked !== undefined ? (item.checked ? "☑" : "☐") : (item.ordered ?? ordered) ? `${counts[item.depth]}.` : "•";
  });
}
function blockLines(block: Block): Span[][] {
  switch (block.type) {
    case "heading":
      return [block.spans.map((span) => ({ ...span, bold: true }))];
    case "paragraph":
      return [block.spans];
    case "list":
      return listMarkers(block).map((marker, i) => [{ text: `${marker} ` }, ...block.items[i].spans]);
    case "quote":
    case "callout":
      return block.blocks.flatMap(blockLines);
    case "code":
      return [[{ text: block.text, code: true }]];
    case "table":
      return block.rows.map((row) => row.flatMap((cell, i) => (i ? [{ text: " · " }, ...cell] : cell)));
    case "image":
      return block.alt ? [[{ text: block.alt }]] : [];
    case "unsupported":
      return [[{ text: block.label, color: "gray" }]];
    case "divider":
      return [];
  }
}
function linkedView(raw: unknown) {
  try {
    return linkedViewsSchema.parse(JSON.parse(String(raw || "")))[0];
  } catch {
    return null;
  }
}
// The headings in a document's HTML, as its text shows them: spoilers covered,
// suggested additions left out. Read once from start to end.
function outlineOf(html: string) {
  const found: { level: number; text: string }[] = [];
  let level = 0,
    text = "";
  // The open spans of the heading, by what their text does.
  let spans: ("" | "added" | "spoiler")[] = [];
  const parser = new Parser({
    onopentag(name, attribs) {
      if (/^h[1-4]$/.test(name)) [level, text, spans] = [Number(name[1]), "", []];
      else if (level && name === "br") text += " ";
      else if (level && name === "span") {
        const kind = attribs["data-suggestion"] === "insert" ? "added" : "data-spoiler" in attribs ? "spoiler" : "";
        if (kind === "spoiler" && !spans.some(Boolean)) text += "•••";
        spans.push(kind);
      }
    },
    ontext(data) {
      if (level && !spans.some(Boolean) && text.length < 4000) text += data;
    },
    onclosetag(name) {
      if (name === "span") spans.pop();
      if (!level || found.length >= 200 || name !== `h${level}`) return;
      const heading = line(text);
      if (heading) found.push({ level, text: heading });
      level = 0;
    },
  });
  // In parts, so that it ends with the last heading it needs.
  for (let at = 0; at < html.length && found.length < 200; at += 65_536) parser.write(html.slice(at, at + 65_536));
  return found;
}
