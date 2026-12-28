// A text document as Markdown, as a web page and as plain text, from what the
// editor holds (modules/office/ui/document/formats.ts). Tracked changes count
// as accepted: what was inserted is in, what was deleted is not. Headers,
// footers and comments stay out. Pure, no library.
import type { DocJson, DocMark } from "./office-doc-repair";
import { jsonMembers, type JsonValue } from "@/modules/shared/json-value";

export type DocSource = {
  doc: DocJson;
  // A paragraph style by its id: its name in the file ("heading 1", whatever
  // the language) and its level in the outline, from 0.
  style: (id: string) => { name?: string; outline?: number | null } | undefined;
  // A picture's data: address.
  picture: (src: string) => string | undefined;
  footnotes: Record<string, DocJson[]>;
  endnotes: Record<string, DocJson[]>;
};

type Look = { b?: boolean; i?: boolean; u?: boolean; s?: boolean; base?: "sub" | "sup"; href?: string; c?: string; hl?: string; font?: string; size?: string };
type Text = Look & { t: string };
type Inline = Text | { br: true } | { note: number } | { mark: string } | { src: string; alt: string; w?: number; h?: number };
type List = { depth: number; sign: string; at: number; ordered: boolean };
type Paragraph = { kind: "p"; level?: number; quote?: boolean; align?: string; list?: List; in: Inline[] };
type Cell = { cs: number; rs: number; fill?: string; in: Block[] };
type Block = Paragraph | { kind: "table"; lines: boolean; rows: Cell[][] };
type Read = { blocks: Block[]; notes: Block[][] };

type Field = JsonValue | undefined;
const isWords = (value: Field): value is string => typeof value === "string" && !!value;
const isNumber = (value: Field): value is number => typeof value === "number";
const text = (value: Field) => (isWords(value) ? value : undefined);
const hex = (value: Field) => {
  const found = /^#?([\da-f]{6})$/i.exec(String(value ?? ""));
  return found ? `#${found[1].toLowerCase()}` : undefined;
};
const isText = (part: Inline): part is Text => "t" in part;
const words = (parts: Inline[]) => parts.map((part) => (isText(part) ? part.t : "br" in part ? "\n" : "")).join("");
const filled = (parts: Inline[]) => parts.some((part) => (isText(part) ? !!part.t.trim() : "src" in part || "note" in part));
const LOOKS = ["b", "i", "u", "s", "base", "href", "c", "hl", "font", "size"] as const;
const alike = (a: Look, b: Look, of: readonly (keyof Look)[] = LOOKS) => of.every((key) => (a[key] || undefined) === (b[key] || undefined));

// ---- Reading ----

function read(source: DocSource): Read {
  const notes: Block[][] = [],
    numbers = new Map<string, number>();
  const note = (kind: "footnotes" | "endnotes", id: string) => {
    const key = `${kind}:${id}`;
    let at = numbers.get(key);
    if (!at) {
      numbers.set(key, (at = notes.length + 1));
      notes.push([]);
      notes[at - 1] = blocks(source[kind][id] ?? []);
      // The space between the number and the text.
      const first = notes[at - 1][0];
      if (first?.kind === "p" && first.in[0] && isText(first.in[0])) first.in[0].t = first.in[0].t.trimStart();
    }
    return at;
  };
  const looks = (marks: DocMark[] | undefined): Look | null => {
    const look: Look = {};
    for (const { type, attrs = {} } of marks ?? []) {
      if (type === "trackDelete") return null;
      const on = attrs.value !== false && attrs.value !== "0";
      if (type === "bold") look.b = on;
      else if (type === "italic") look.i = on;
      else if (type === "strike") look.s = on;
      else if (type === "underline") look.u = attrs.underlineType !== "none";
      else if (type === "highlight") look.hl = hex(attrs.color);
      else if (type === "link") look.href = address(text(attrs.href) ?? (isWords(attrs.anchor) ? `#${attrs.anchor}` : undefined));
      else if (type === "textStyle") {
        const base = attrs.vertAlign;
        if (base === "subscript" || base === "superscript") look.base = base === "subscript" ? "sub" : "sup";
        look.c = hex(attrs.color);
        look.font = text(attrs.fontFamily);
        look.size = /^[\d.]+pt$/.test(String(attrs.fontSize)) ? String(attrs.fontSize) : undefined;
      }
    }
    if (look.c === "#000000") delete look.c;
    return look;
  };
  // What a paragraph consists of; `boxes` takes what lies in it but is made of
  // paragraphs itself (text boxes).
  const inline = (nodes: DocJson[] | undefined, out: Inline[], boxes: Block[]) => {
    for (const node of nodes ?? []) {
      const attrs = node.attrs ?? {},
        look = looks(node.marks);
      if (!look) continue;
      const add = (t: string) => {
        const last = out.at(-1);
        if (last && isText(last) && alike(last, look)) last.t += t;
        else out.push({ ...look, t });
      };
      if (node.type === "text") add(node.text ?? "");
      else if (node.type === "tab") add("\t");
      else if (node.type === "noBreakHyphen") add("\u2011");
      else if (node.type === "lineBreak" || node.type === "hardBreak") {
        if (attrs.lineBreakType !== "page" && attrs.lineBreakType !== "column") out.push({ br: true });
      } else if (node.type === "footnoteReference" || node.type === "endnoteReference") out.push({ note: note(node.type === "footnoteReference" ? "footnotes" : "endnotes", String(attrs.id)) });
      else if (node.type === "bookmarkStart") {
        if (text(attrs.name)) out.push({ mark: String(attrs.name) });
        inline(node.content, out, boxes);
      } else if (node.type === "image") {
        const src = source.picture(String(attrs.src ?? "")),
          size = jsonMembers(attrs.size);
        if (src && !attrs.hidden) out.push({ src, alt: text(attrs.alt) ?? "", w: Number(size.width) || undefined, h: Number(size.height) || undefined });
      } else if (node.content?.some((child) => child.type === "paragraph" || child.type === "table")) boxes.push(...blocks(node.content));
      else if (node.content) inline(node.content, out, boxes);
      else if (node.type.startsWith("math") && text(attrs.textContent)) add(String(attrs.textContent));
      else if (node.type === "fieldAnnotation" && text(attrs.displayLabel)) add(String(attrs.displayLabel));
    }
  };
  const paragraph = (node: DocJson): Block[] => {
    const attrs = node.attrs ?? {},
      own = jsonMembers(attrs.paragraphProperties),
      style = text(own.styleId) ? source.style(String(own.styleId)) : undefined,
      name = style?.name?.toLowerCase() ?? "";
    const parts: Inline[] = [],
      boxes: Block[] = [];
    inline(node.content, parts, boxes);
    // Deleted as a whole, only not accepted yet.
    if (node.content?.length && !parts.length && !boxes.length && JSON.stringify(node.content).includes('"trackDelete"')) return [];
    const p: Paragraph = { kind: "p", in: parts };
    const outline = isNumber(own.outlineLvl) && own.outlineLvl < 9 ? own.outlineLvl : (style?.outline ?? (/^heading (\d)$/.exec(name)?.[1] ? Number(name.slice(8)) - 1 : null));
    if (name === "title") p.level = 1;
    else if (outline !== null && outline < 9) p.level = Math.min(6, outline + 1);
    if (/^(intense )?quote$/.test(name)) p.quote = true;
    const align = String(own.justification ?? "");
    if (/^(center|right|end|both|distribute)$/.test(align)) p.align = align === "end" ? "right" : align === "both" || align === "distribute" ? "justify" : align;
    const list = jsonMembers(attrs.listRendering);
    if (Array.isArray(list.path) && list.path.length && p.level === undefined) {
      const level = Number(jsonMembers(own.numberingProperties).ilvl);
      // Word's own styles for lists within lists are lists of their own.
      const within = Number(/^list (?:bullet|number) (\d)$/.exec(name)?.[1] ?? 1) - 1;
      p.list = { depth: Number.isFinite(level) ? level : within + list.path.length - 1, sign: String(list.markerText ?? ""), at: Number(list.path.at(-1)) || 1, ordered: list.numberingType !== "bullet" };
    } else if (Array.isArray(list.path) && isWords(list.markerText) && list.numberingType !== "bullet") parts.unshift({ t: `${list.markerText} ` });
    return [p, ...boxes];
  };
  const table = (node: DocJson): Block => {
    const lines = Object.values(jsonMembers(node.attrs?.borders)).some((line) => jsonMembers(line).val && !/^(none|nil)$/.test(String(jsonMembers(line).val)));
    const rows = (node.content ?? [])
      .filter((row) => row.type === "tableRow")
      .map((row) =>
        (row.content ?? []).filter((cell) => cell.type === "tableCell" || cell.type === "tableHeader").map((cell): Cell => {
          const attrs = cell.attrs ?? {};
          return { cs: Number(attrs.colspan) || 1, rs: Number(attrs.rowspan) || 1, fill: hex(jsonMembers(attrs.background).color), in: blocks(cell.content ?? []) };
        }),
      );
    return { kind: "table", lines, rows };
  };
  function blocks(nodes: DocJson[]): Block[] {
    return nodes.flatMap((node): Block[] => {
      if (node.type === "paragraph" || node.type === "heading") return paragraph(node);
      if (node.type === "table") return [table(node)];
      // A table of contents, a content control …: what is in it.
      if (node.content?.some((child) => child.type === "run" || child.type === "text")) return paragraph({ type: "paragraph", content: [node] });
      return blocks(node.content ?? []);
    });
  }
  return { blocks: blocks(source.doc.content ?? []), notes };
}
function address(href: string | undefined): string | undefined {
  return href && /^(https?:|mailto:|tel:|#.)/i.test(href.trim()) ? href.trim() : undefined;
}

// ---- Markdown ----

const markdownSigns = (value: string) =>
  value
    .replace(/[\\`*[\]<>~|]/g, "\\$&")
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
    .replace(/&(?=#?\w+;)/g, "\\&");
// What would begin something else at the start of a line.
const lineStart = (value: string) => value.replace(/^(\s*)([#+\-=]|\d+(?=[.)]))/, (all, space, sign) => (/\d/.test(sign) ? all : `${space}\\${sign}`)).replace(/^(\s*\d+)([.)])(?=\s|$)/, "$1\\$2");
const WORD = /[\p{L}\p{N}]/u;
// Markdown's signs for bold and the like count only where a word begins or
// ends; elsewhere the tags do.
function wrapped(inner: string, sign: string, tag: string, before: string, after: string): string {
  const ok = !(WORD.test(before) && !WORD.test(inner[0])) && !(WORD.test(after) && !WORD.test(inner.at(-1)!)) && !(sign === "*" && (before === "*" || after === "*"));
  return ok ? `${sign}${inner}${sign}` : `<${tag}>${inner}</${tag}>`;
}
export function docMarkdown(source: DocSource): string {
  const { blocks, notes } = read(source),
    pictures: string[] = [];
  const line = (parts: Inline[], { cell = false, plain = false } = {}): string => {
    // Only what Markdown knows makes a difference.
    const joined: Inline[] = [];
    for (const part of parts) {
      if ("mark" in part) continue;
      const last = joined.at(-1);
      if (!isText(part)) joined.push(part);
      else {
        const href = part.href?.startsWith("#") ? undefined : part.href,
          next: Text = { t: part.t.replace(/\t/g, " "), b: !plain && part.b, i: part.i, s: part.s, base: part.base, href };
        if (!next.t) continue;
        if (last && isText(last) && alike(last, next)) last.t += next.t;
        else joined.push(next);
      }
    }
    return joined
      .map((part, n) => {
        if ("br" in part) return cell ? "<br>" : n < joined.length - 1 ? "\\\n" : "";
        if ("note" in part) return `[^${part.note}]`;
        if ("src" in part) {
          pictures.push(part.src);
          return `![${markdownSigns(part.alt.replace(/\s+/g, " "))}][image${pictures.length}]`;
        }
        if (!isText(part)) return "";
        // Signs do not stand next to a space.
        const [, before, inner, after] = /^(\s*)([^]*?)(\s*)$/.exec(part.t)!;
        if (!inner) return part.t;
        const beside = (at: number) => {
          const next = joined[at];
          return next && isText(next) ? next.t : "";
        };
        const left = before ? " " : (beside(n - 1).at(-1) ?? ""),
          right = after ? " " : (beside(n + 1)[0] ?? "");
        let out = markdownSigns(inner);
        if (part.base) out = `<${part.base}>${out}</${part.base}>`;
        if (part.s) out = wrapped(out, "~~", "del", left, right);
        if (part.i) out = wrapped(out, "*", "em", left, right);
        if (part.b) out = wrapped(out, "**", "strong", left, right);
        if (part.href) out = `[${out}](<${part.href.replace(/[<>\n]/g, encodeURIComponent)}>)`;
        return before + out + after;
      })
      .join("");
  };
  const cellText = (cell: Cell): string =>
    cell.in
      .flatMap((block) => (block.kind === "p" ? [`${block.list ? `${block.list.sign} ` : ""}${line(block.in, { cell: true }).trim()}`] : block.rows.map((row) => row.map(cellText).join(" "))))
      .filter(Boolean)
      .join("<br>");
  const many = (list: Block[]): string => {
    let out = "",
      // Where the text of the list items around this one begins.
      steps: number[] = [],
      before: Block | null = null;
    for (const block of list) {
      let piece: string,
        tight = false;
      if (block.kind === "table") {
        const rows = grid(block.rows, cellText).map((row) => row.map((value) => value ?? ""));
        if (!rows.length || !rows[0].length) continue;
        piece = [rows[0], rows[0].map(() => "---"), ...rows.slice(1)].map((row) => `| ${row.join(" | ")} |`).join("\n");
        steps = [];
      } else if (!filled(block.in)) continue;
      else if (block.level) {
        piece = `${"#".repeat(block.level)} ${line(block.in.map((part) => ("br" in part ? { t: " " } : part)), { plain: true }).trim()}`;
        steps = [];
      } else {
        const body = lineStart(line(block.in).trim());
        if (block.list) {
          const { depth, ordered, at } = block.list;
          steps = steps.slice(0, depth);
          const indent = " ".repeat(steps.at(-1) ?? 0),
            sign = ordered ? `${at}. ` : "- ";
          steps.push(indent.length + sign.length);
          piece = `${indent}${sign}${body.replace(/\n/g, `\n${" ".repeat(indent.length + sign.length)}`)}`;
          // Right under a text only a list from 1 begins.
          tight = before?.kind === "p" && !!before.list && !(ordered && at !== 1 && before.list.depth < depth);
        } else {
          steps = [];
          piece = block.quote ? `> ${body.replace(/\n/g, "\n> ")}` : body;
          // Lines of one quotation.
          if (block.quote && before?.kind === "p" && before.quote) piece = `>\n${piece}`;
          tight = !!block.quote && before?.kind === "p" && !!before.quote;
        }
      }
      out += `${out && (tight ? "\n" : "\n\n")}${piece}`;
      before = block;
    }
    return out;
  };
  const main = many(blocks),
    below = notes.map((note, n) => `[^${n + 1}]: ${many(note).replace(/\n(?=.)/g, "\n    ")}`);
  // The pictures at the end: their data is long.
  return `${[main, ...below, ...(pictures.length ? [pictures.map((src, n) => `[image${n + 1}]: <${src}>`).join("\n")] : [])].filter(Boolean).join("\n\n")}\n`;
}
// Cells by row and column; null: covered by a merged one.
function grid<T>(rows: Cell[][], of: (cell: Cell) => T): (T | null)[][] {
  const out: (T | null)[][] = rows.map(() => []);
  rows.forEach((row, r) => {
    let c = 0;
    for (const cell of row) {
      while (out[r][c] !== undefined) c++;
      for (let y = 0; y < cell.rs && r + y < out.length; y++) for (let x = 0; x < cell.cs; x++) out[r + y][c + x] = y || x ? null : of(cell);
      c += cell.cs;
    }
  });
  const width = Math.max(0, ...out.map((row) => row.length));
  return out.map((row) => Array.from({ length: width }, (_, c) => row[c] ?? null));
}

// ---- Plain text ----

export function docText(source: DocSource): string {
  const { blocks, notes } = read(source);
  const line = (parts: Inline[]) => parts.map((part) => (isText(part) ? part.t : "br" in part ? "\n" : "note" in part ? `[${part.note}]` : "")).join("").trimEnd();
  const many = (list: Block[]): string => {
    let out = "",
      before: Block | null = null;
    for (const block of list) {
      const piece =
        block.kind === "table"
          ? grid(block.rows, (cell) => many(cell.in).replace(/\s*\n\s*/g, " "))
              .map((row) => row.map((value) => value ?? "").join("\t"))
              .join("\n")
          : `${block.list ? `${"  ".repeat(block.list.depth)}${block.list.ordered ? block.list.sign : "•"} ` : ""}${line(block.in)}`;
      if (!piece.trim()) continue;
      out += `${out && (block.kind === "p" && block.list && before?.kind === "p" && before.list ? "\n" : "\n\n")}${piece}`;
      before = block;
    }
    return out;
  };
  return `${[many(blocks), notes.map((note, n) => `[${n + 1}] ${many(note)}`).join("\n")].filter(Boolean).join("\n\n")}\n`;
}

// ---- A web page ----

const escaped = (value: string) => value.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);
const anchor = (name: string) => `m-${name.replace(/[^\p{L}\p{N}_-]/gu, "-")}`;
const family = (font: string) => font.replace(/[^\p{L}\p{N} ,_-]/gu, "");
export function docHtml(source: DocSource, title: string): string {
  const { blocks, notes } = read(source);
  // The look most of the text has: only what differs from it is written.
  const share = new Map<string, number>(),
    aims = new Set<string>();
  const count = (list: Block[]) => {
    for (const block of list) {
      if (block.kind === "table") block.rows.flat().forEach((cell) => count(cell.in));
      else
        for (const part of block.in)
          if (isText(part)) {
            const key = `${part.font ?? ""}|${part.size ?? ""}`;
            if (!block.level) share.set(key, (share.get(key) ?? 0) + part.t.length);
            if (part.href?.startsWith("#")) aims.add(part.href.slice(1));
          }
    }
  };
  count(blocks);
  notes.forEach(count);
  const [font = "", size = ""] = ([...share].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "|").split("|");
  const line = (parts: Inline[], heading = false): string =>
    parts
      .map((part, n) => {
        if ("br" in part) return "<br>";
        if ("mark" in part) return aims.has(part.mark) ? `<a id="${escaped(anchor(part.mark))}"></a>` : "";
        if ("note" in part) return `<sup id="ref-${part.note}"><a href="#note-${part.note}">${part.note}</a></sup>`;
        if ("src" in part) return `<img src="${escaped(part.src)}" alt="${escaped(part.alt)}"${part.w ? ` width="${Math.round(part.w)}"` : ""}>`;
        const css = [
          part.c && `color: ${part.c}`,
          part.hl && `background: ${part.hl}`,
          part.font && part.font !== font && `font-family: ${family(part.font)}`,
          part.size && part.size !== size && !part.base && `font-size: ${part.size}`,
        ].filter(Boolean);
        let out = escaped(part.t);
        if (css.length) out = `<span style="${escaped(css.join("; "))}">${out}</span>`;
        if (part.base) out = `<${part.base}>${out}</${part.base}>`;
        if (part.s) out = `<s>${out}</s>`;
        if (part.u && !part.href) out = `<u>${out}</u>`;
        if (part.i) out = `<em>${out}</em>`;
        if (part.b && !heading) out = `<strong>${out}</strong>`;
        const same = (at: number) => {
          const next = parts[at];
          return !!part.href && !!next && isText(next) && next.href === part.href;
        };
        if (part.href && !same(n - 1)) out = `<a href="${escaped(part.href.startsWith("#") ? `#${anchor(part.href.slice(1))}` : part.href)}">${out}`;
        if (part.href && !same(n + 1)) out += "</a>";
        return out;
      })
      .join("");
  const many = (list: Block[]): string => {
    let out = "";
    // The lists that are open, from the outside.
    const open: { depth: number; tag: "ul" | "ol" }[] = [];
    const close = () => {
      out += `</li></${open.pop()!.tag}>${open.length ? "" : "\n"}`;
    };
    for (const block of list) {
      const item = block.kind === "p" ? block.list : undefined;
      while (open.length && (!item || open.at(-1)!.depth > item.depth)) close();
      if (block.kind === "table") {
        out += `<table${block.lines ? ' class="lines"' : ""}>\n${block.rows
          .map((row) => `<tr>${row.map((cell) => `<td${cell.cs > 1 ? ` colspan="${cell.cs}"` : ""}${cell.rs > 1 ? ` rowspan="${cell.rs}"` : ""}${cell.fill ? ` style="background: ${cell.fill}"` : ""}>${many(cell.in).trim()}</td>`).join("")}</tr>`)
          .join("\n")}\n</table>\n`;
        continue;
      }
      const align = block.align ? ` style="text-align: ${block.align}"` : "";
      if (item) {
        const tag = item.ordered ? "ol" : "ul",
          kind = !item.ordered ? "" : /^\(?[a-z]\W?$/.test(item.sign) ? ' type="a"' : /^\(?[A-Z]\W?$/.test(item.sign) ? ' type="A"' : "";
        if (open.at(-1)?.depth === item.depth && open.at(-1)!.tag !== tag) close();
        if (open.at(-1)?.depth === item.depth) out += "</li>\n";
        else {
          out += `<${tag}${kind}${item.ordered && item.at > 1 ? ` start="${item.at}"` : ""}>\n`;
          open.push({ depth: item.depth, tag });
        }
        out += `<li${item.ordered ? ` value="${item.at}"` : ""}${align}>${line(block.in)}`;
      } else if (block.level) out += filled(block.in) ? `<h${block.level}${align}>${line(block.in, true)}</h${block.level}>\n` : "";
      else if (block.quote) out += `<blockquote><p${align}>${line(block.in)}</p></blockquote>\n`;
      else out += `<p${align}>${words(block.in).trim() || block.in.some((part) => !isText(part)) ? line(block.in) : "<br>"}</p>\n`;
    }
    while (open.length) close();
    return out;
  };
  const main = many(blocks);
  const below = notes.length ? `<hr>\n<ol class="notes">\n${notes.map((note, n) => `<li id="note-${n + 1}">${many(note).trim()} <a href="#ref-${n + 1}">↩</a></li>`).join("\n")}\n</ol>\n` : "";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(title)}</title>
<style>
body { max-width: 46em; margin: 2em auto; padding: 0 1em; ${font ? `font-family: ${family(font)}; ` : ""}${size ? `font-size: ${size}; ` : ""}line-height: 1.5; color: #000; background: #fff; }
p, li, h1, h2, h3, h4, h5, h6 { white-space: pre-wrap; tab-size: 4; overflow-wrap: break-word; }
p { margin: 0 0 0.6em; }
h1, h2, h3, h4, h5, h6 { margin: 1.2em 0 0.4em; line-height: 1.25; }
ul, ol { margin: 0 0 0.6em; white-space: normal; }
li > ul, li > ol { margin: 0; }
blockquote { margin: 0 0 0.6em; padding-left: 1em; border-left: 3px solid #ccc; }
table { margin: 0 0 1em; border-collapse: collapse; }
td { padding: 0.2em 0.5em; vertical-align: top; }
.lines td { border: 1px solid #888; }
td > p:last-child { margin: 0; }
img { max-width: 100%; height: auto; }
.notes { font-size: 0.9em; }
.notes p { display: inline; }
</style>
</head>
<body>
${main}${below}</body>
</html>
`;
}
