// Pasting answers from ChatGPT and similar assistants: formulas written as
// LaTeX (\[ … \], \( … \), $$ … $$, $ … $ by the rule of
// lib/math-dollars.ts) become formula blocks and inline formulas, Markdown
// (headings, bold, lists, tables) is formatted,
// tab-separated lines become a table, "☐" a checklist, and every line its own
// paragraph. Copied web pages with rendered KaTeX keep their formulas as LaTeX.
import { Marked, type Tokens } from "marked";
import { taskList } from "./task-list-html";
import { findDollarMath } from "./math-dollars";

const OPEN = "",
  CLOSE = "",
  INLINE_OPEN = "",
  INLINE_CLOSE = "";
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Whether plain text is worth converting (otherwise it is pasted as usual).
// A single line only with a formula that looks like one ("\(t=0\)",
// "$$\frac{a}{b}$$"), not "sed 's/\(foo\)/'" or "kill $$".
const MATH_LIKE = /\\[A-Za-z]+|[\^_=]/;
// $…$ follows the dollar rule (#446) and must look like LaTeX: "costs $5
// and $10" or "echo $HOME/$USER" is no formula.
export function looksLikeChatText(text: string) {
  const dollars = () => dollarFormulas(text);
  if (!text.includes("\n"))
    return [...text.matchAll(LATEX_PATTERN)].some((m) => MATH_LIKE.test(m[1] ?? m[2] ?? m[3])) || dollars().some((m) => !m.display);
  if (dollars().length) return true;
  // A fenced code block (```mermaid … ```) becomes a code block; a Mermaid
  // diagram shows its picture (#95).
  if (/^ {0,3}(`{3,}|~{3,})[^`\n]*\n[\s\S]*?\n {0,3}\1\s*$/m.test(text)) return true;
  if (hasListLines(text)) return true;
  return /\\\[|\\\(|\$\$|\\begin\{|^\s{0,3}#{1,6}\s|\*\*[^*\n]+\*\*|^\s*\|.+\|\s*$|^[^\t\n]+\t[^\n]+$|^\s*☐/m.test(text);
}

// Clipboard HTML that is only the plain text wrapped line by line – one
// <div> or <p> per line, as text editors and some note apps put it there –
// carries no formatting of its own; the Markdown in its text still counts.
const WRAPPER_TAGS = new Set(["html", "head", "body", "meta", "style", "title", "div", "p", "br", "span", "font"]);
export function plainLines(html: string) {
  const body = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(style|title)[^>]*>[\s\S]*?<\/\1>/gi, "");
  if (/katex|<math/i.test(body)) return false;
  const tags = [...body.matchAll(/<\/?([a-z][a-z0-9-]*)/gi)].map((m) => m[1].toLowerCase());
  return tags.length > 0 && tags.every((t) => WRAPPER_TAGS.has(t)) && !/<span[^>]*style="[^"]*font-weight:\s*(bold|[6-9]00)/i.test(body);
}

const listLine = /^\s*(?:[-*+•]|\d+[.)]|- \[[ xX]\])\s+\S/;
// Two list lines in a row: bullets, or numbers that count on ("1. a", "2. b";
// not two sentences that begin with a year).
function hasListLines(text: string) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  const number = (line: string) => Number(/^\s*(\d{1,3})[.)]\s+\S/.exec(line)?.[1] ?? NaN);
  return lines.some((line, i) => i > 0 && ((/^\s*[-*+•]\s+\S/.test(line) && /^\s*[-*+•]\s+\S/.test(lines[i - 1])) || number(line) === number(lines[i - 1]) + 1));
}
const tableLine = /^\s*\|.*\|\s*$/;

export function chatTextToHtml(text: string): string {
  const formulas: string[] = [];
  const keep = (tex: string) => formulas.push(tex.trim()) - 1;
  let s = text.replace(/\r\n?/g, "\n");
  // Formulas first, so Markdown does not touch their backslashes and stars.
  s = s
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex: string) => `\n\n${OPEN}${keep(tex)}${CLOSE}\n\n`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, tex: string) => `${INLINE_OPEN}${keep(tex)}${INLINE_CLOSE}`);
  // $$…$$ and $…$ by the dollar rule (lib/math-dollars.ts), outside code.
  // $$…$$ inside a line becomes a block here too: chat answers mean a
  // display formula by it.
  let replaced = "",
    last = 0;
  for (const math of dollarFormulas(s)) {
    replaced += s.slice(last, math.from) + (math.display ? `\n\n${OPEN}${keep(math.expression)}${CLOSE}\n\n` : `${INLINE_OPEN}${keep(math.expression)}${INLINE_CLOSE}`);
    last = math.to;
  }
  s = replaced + s.slice(last);
  const lines = s.split("\n");
  const out: string[] = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence || /^\s*(```|~~~)/.test(line)) {
      out.push(line);
      continue;
    }
    // Tab-separated rows (copied tables): a Markdown table, first row as header.
    // Backslashes are escaped too, so "a\|b" does not end the cell early.
    if (line.includes("\t") && lines[i + 1]?.includes("\t")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("\t")) rows.push(lines[i++].split("\t").map((c) => c.trim().replace(/[\\|]/g, "\\$&")));
      i--;
      const width = Math.max(...rows.map((r) => r.length));
      const row = (r: string[]) => `| ${Array.from({ length: width }, (_, k) => r[k] || "").join(" | ")} |`;
      out.push("", row(rows[0]), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(row), "");
      continue;
    }
    // "[1]: https://…" (a list of sources) stays text: Markdown would take
    // it for a link definition and drop it.
    line = line.replace(/^( {0,3})\[(?=[^\]\n]+\]:)/, "$1\\[");
    line = line.replace(/^(\s*)☐\s*/, "$1- [ ] ").replace(/^(\s*)[☑☒]\s*/, "$1- [x] ").replace(/^(\s*)•\s+/, "$1- ");
    // Chat answers put one thought per line: each line its own paragraph,
    // except inside lists and tables.
    const previous = out[out.length - 1];
    if (previous !== undefined && previous.trim() && line.trim()) {
      const together = (listLine.test(previous) && listLine.test(line)) || (tableLine.test(previous) && tableLine.test(line)) || /^\s{2,}\S/.test(line);
      if (!together) out.push("");
    }
    out.push(line);
  }
  const marked = new Marked({ gfm: true, breaks: false, async: false });
  marked.use({
    renderer: {
      html: ({ text: raw }: Tokens.HTML | Tokens.Tag) => escapeHtml(raw),
      // Task lists as the editor has them.
      list(token: Tokens.List) {
        return taskList.call(this, token);
      },
    },
  });
  const html = marked.parse(out.join("\n")) as string;
  const tex = (i: string) => escapeHtml(formulas[Number(i)] ?? "");
  return html
    .replace(new RegExp(`<p>\\s*${OPEN}(\\d+)${CLOSE}\\s*</p>`, "g"), (_, i: string) => `<div data-math="${tex(i)}"></div>`)
    .replace(new RegExp(`[${OPEN}${INLINE_OPEN}](\\d+)[${CLOSE}${INLINE_CLOSE}]`, "g"), (_, i: string) => `<span data-math="${tex(i)}"></span>`);
}

// Dollar formulas outside fenced code blocks and code spans, with their
// offsets in the whole text. Pasted $…$ must also look like LaTeX, so
// shell lines ("echo $HOME/$USER") and prices stay text (typing and the
// Markdown import take the plain rule).
const LATEX_LIKE = /[\\^_={]/;
function dollarFormulas(text: string) {
  const found: ReturnType<typeof findDollarMath> = [];
  let offset = 0;
  for (const part of text.split(/(^ {0,3}(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}(?:`{3,}|~{3,})[ \t]*$)/m)) {
    if (!/^ {0,3}(?:`{3,}|~{3,})/.test(part))
      for (const math of findDollarMath(part, { codeSpans: true }))
        if (math.display || LATEX_LIKE.test(math.expression)) found.push({ ...math, from: math.from + offset, to: math.to + offset });
    offset += part.length;
  }
  return found;
}

// Formulas written as text: \[ … \] and $$ … $$ (display), \( … \) (inline).
export const LATEX_PATTERN = /\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)/g;
export const hasLatexText = (text: string) => /\\\[[\s\S]+?\\\]|\$\$[\s\S]+?\$\$|\\\([\s\S]+?\\\)/.test(text);

// Copied web pages (ChatGPT in the browser): formulas rendered with KaTeX or
// MathML, or still written as \[ … \] text, become formulas; paragraphs of
// "☐" lines become task lists.
export function mathFromPastedHtml(html: string): string {
  if (!/katex|<math[\s>]|\\\[|\\\(|\$\$|☐|☑/i.test(html) || typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const texOf = (el: Element) => el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() || "";
  for (const el of [...doc.querySelectorAll(".katex-display, .katex, math")]) {
    if (!el.isConnected || el.closest("[data-math]")) continue;
    const tex = texOf(el);
    if (!tex) continue;
    const display = el.classList.contains("katex-display") || el.getAttribute("display") === "block" || !!el.closest(".katex-display");
    const target = el.closest(".katex-display") || el;
    const node = doc.createElement(display ? "div" : "span");
    node.setAttribute("data-math", tex);
    target.replaceWith(node);
  }
  const formula = (tag: "div" | "span", tex: string) => {
    const node = doc.createElement(tag);
    node.setAttribute("data-math", tex.trim());
    return node;
  };
  // Paragraphs made only of display formulas become formula blocks.
  for (const p of [...doc.querySelectorAll("p, div:not([data-math])")]) {
    if (p.children.length) continue;
    const text = p.textContent || "";
    const parts = [...text.matchAll(LATEX_PATTERN)];
    if (!parts.length || parts.some((m) => m[3] !== undefined) || text.replace(LATEX_PATTERN, "").trim()) continue;
    p.replaceWith(...parts.map((m) => formula("div", m[1] ?? m[2])));
  }
  // Formulas inside text become inline formulas.
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (hasLatexText(n.nodeValue || "") && !n.parentElement?.closest("pre, code, [data-math]")) texts.push(n as Text);
  for (const node of texts) {
    const value = node.nodeValue || "";
    const pieces: (string | Element)[] = [];
    let last = 0;
    for (const m of value.matchAll(LATEX_PATTERN)) {
      pieces.push(value.slice(last, m.index));
      pieces.push(formula("span", m[1] ?? m[2] ?? m[3]));
      last = m.index! + m[0].length;
    }
    pieces.push(value.slice(last));
    node.replaceWith(...pieces.filter((x) => x !== ""));
  }
  // "☐ a<br>☐ b" paragraphs: task lists.
  for (const p of [...doc.querySelectorAll("p")]) {
    const lines = p.innerHTML.split(/<br\s*\/?>/i).map((l) => l.trim()).filter(Boolean);
    if (!lines.length || !lines.every((l) => /^(☐|☑|☒|✅)\s*/.test(l))) continue;
    const list = doc.createElement("ul");
    list.setAttribute("data-type", "taskList");
    for (const line of lines) {
      const li = doc.createElement("li");
      li.setAttribute("data-type", "taskItem");
      li.setAttribute("data-checked", String(!line.startsWith("☐")));
      li.innerHTML = `<p>${line.replace(/^(☐|☑|☒|✅)\s*/, "")}</p>`;
      list.append(li);
    }
    p.replaceWith(list);
  }
  return doc.body.innerHTML;
}

// Word puts its lists on the clipboard as paragraphs: the level in
// "mso-list:l0 level2 …", the marker as text in a span "mso-list:Ignore".
export function listsFromWordHtml(html: string): string {
  if (!/mso-list:\s*l\d/i.test(html) || typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const levelOf = (el: Element | null) => Number(/mso-list:\s*l\d+\s+level(\d+)/i.exec(el?.getAttribute("style") || "")?.[1] ?? 0);
  // The open lists, the outermost first.
  let open: { level: number; list: Element }[] = [];
  for (const p of [...doc.querySelectorAll("p, h1, h2, h3, h4, h5, h6")]) {
    const level = levelOf(p);
    const ignored = [...p.querySelectorAll("span")].find((span) => /mso-list:\s*Ignore/i.test(span.getAttribute("style") || ""));
    // Numbered headings stay headings; without a marker it is no item.
    if (!level || p.tagName !== "P" || !ignored) continue;
    const marker = (ignored.textContent || "").trim();
    const tag = /^\(?(\d+|[a-z]{1,5})[.)]/i.test(marker) ? "ol" : "ul";
    if (open.length && open[0].list.nextElementSibling !== p) open = [];
    while (open.length && open[open.length - 1].level > level) open.pop();
    let last = open[open.length - 1];
    if (last?.level === level && last.list.tagName.toLowerCase() !== tag) {
      open.pop();
      last = open[open.length - 1];
    }
    if (last?.level !== level) {
      const list = doc.createElement(tag);
      const start = parseInt(marker.replace("(", ""), 10);
      if (tag === "ol" && start > 1) list.setAttribute("start", String(start));
      const item = last?.list.lastElementChild;
      if (item) item.append(list);
      else p.before(list);
      last = { level, list };
      open.push(last);
    }
    ignored.remove();
    const li = doc.createElement("li");
    const text = doc.createElement("p");
    text.append(...p.childNodes);
    li.append(text);
    last.list.append(li);
    p.remove();
  }
  return doc.body.innerHTML;
}
