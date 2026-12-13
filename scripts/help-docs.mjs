// The Flowplan help for "Ask AI" (lib/ai/help.ts): the documentation of
// docs.flowplan.org, German and English, split into sections and written to
// lib/ai/help-docs.json – part of the app, so answers about Flowplan need no
// outside request and always match the installed version.
//
//   npm run help-docs                       # ../flowplan-docs next to this repository
//   FLOWPLAN_DOCS_DIR=/path/to/flowplan-docs npm run help-docs
//   npm run help-docs -- --check            # compare only (npm run check:fast):
//                                           # exit 1 when the file is out of date,
//                                           # skipped without a docs checkout
//
// Each section: the page (slug and title), the heading and its anchor (as
// docs.flowplan.org builds it, lib/docs.ts headingId there) and the text as
// paragraphs without Markdown, images or HTML.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const docs = resolve(
  process.env.FLOWPLAN_DOCS_DIR || join(root, "..", "flowplan-docs"),
  "content",
  "docs",
);
const out = join(root, "lib", "ai", "help-docs.json");
const check = process.argv.includes("--check");
if (check && !existsSync(docs)) {
  console.log(`help-docs: skipped – no flowplan-docs checkout at ${docs} (set FLOWPLAN_DOCS_DIR).`);
  process.exit(0);
}
// Counts the docs fill in ({{facts.templates}}, lib/facts.ts there).
let facts = {};
try {
  facts = JSON.parse(readFileSync(join(docs, "..", "facts.json"), "utf8"));
} catch {}

// The docs' own syntax (lib/markdown-blocks.ts and lib/reference.ts there)
// before the Markdown: counts filled in, generated reference tables left out
// (lookups, not help text), container lines dropped, a tab's label kept as
// a line of its own, keys (++⌘ K++) as plain keys, callout markers gone.
const docsSyntax = (markdown) =>
  markdown
    .replace(/\{\{facts\.([a-zA-Z]+)(?:\|[a-z]+)?\}\}/g, (all, key) => (key in facts ? String(facts[key]) : ""))
    .replace(/^.*\{\{reference:[a-z]+\}\}.*$/gm, "")
    // Screenshots from the UI gallery (flowplan-docs#914): pictures, not help text.
    .replace(/^\s*\{\{\s*screenshot:[a-z0-9-]+\s*\}\}\s*$/gm, "")
    .replace(/^\s*:::.*$/gm, "")
    .replace(/^\s*==\s+(.+)$/gm, "$1:")
    .replace(/\+\+(.+?)\+\+(?!\+)/g, "$1")
    .replace(/^(\s*>\s*)\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION|ADMIN|DESKTOP)\]\s*/gim, "$1");

// A version marker ({since=0.9.8}) shows as a badge on docs.flowplan.org
// and is part of neither the heading's id nor its text there.
const SINCE = /\s*\{since=[^}]*\}/g;

const headingId = (text) =>
  text
    .replace(SINCE, "")
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// Markdown to plain text: links keep their words, images, HTML and
// emphasis go.
const inline = (text) =>
  text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

function sections(slug, markdown) {
  // Front matter (`---` … `---`, e.g. keywords) is page metadata, not help text.
  const body = markdown
    .replace(/\r/g, "")
    .replace(/^---\n[\s\S]*?\n---\n/, "");
  const lines = docsSyntax(body).split("\n");
  const title = inline(
    (lines.find((l) => l.startsWith("# ")) || `# ${slug}`).slice(2),
  );
  const list = [];
  const used = new Set();
  let current = { slug, page: title, heading: "", anchor: "", paragraphs: [] };
  let paragraph = [];
  let fence = false;
  const flush = () => {
    const text = inline(paragraph.join(" "));
    if (text) current.paragraphs.push(text);
    paragraph = [];
  };
  for (const line of lines) {
    if (/^(```|~~~)/.test(line)) {
      fence = !fence;
      flush();
      continue;
    }
    if (fence) {
      // Code (commands, settings) stays, one line each.
      if (line.trim()) current.paragraphs.push(line.trim());
      continue;
    }
    const heading = /^(#{2,4})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      if (current.paragraphs.length) list.push(current);
      const text = inline(heading[2].replace(SINCE, ""));
      let anchor = headingId(
        heading[2]
          .replace(/\*\*|`/g, "")
          .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"),
      );
      for (let n = 2; used.has(anchor); n++) anchor = `${headingId(text)}-${n}`;
      used.add(anchor);
      // Level-4 headings stay inside their section.
      if (heading[1].length === 4) {
        current.paragraphs.push(text);
        continue;
      }
      current = { slug, page: title, heading: text, anchor, paragraphs: [] };
      continue;
    }
    if (line.startsWith("# ")) continue;
    if (!line.trim() || /^\s*[-*+]\s|^\s*\d+\.\s|^\s*\|/.test(line)) flush();
    if (/^\s*\|?\s*:?-{3,}/.test(line)) continue;
    if (line.trim())
      paragraph.push(
        line
          .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "– ")
          .replace(/^>\s?/, "")
          .replace(/\|/g, " "),
      );
  }
  flush();
  if (current.paragraphs.length) list.push(current);
  return list;
}

const result = {};
for (const [locale, dir] of [
  ["de", docs],
  ["en", join(docs, "en")],
]) {
  result[locale] = readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .flatMap((f) =>
      sections(f.replace(/\.md$/, ""), readFileSync(join(dir, f), "utf8")),
    );
}
if (check) {
  if (readFileSync(out, "utf8") === JSON.stringify(result) + "\n") {
    console.log(`help-docs: lib/ai/help-docs.json matches ${docs}.`);
    process.exit(0);
  }
  console.error(
    `help-docs: lib/ai/help-docs.json is out of date with ${docs} – with that checkout on flowplan-docs main, run \`npm run help-docs\` and commit the file (a push to main fails CI otherwise).`,
  );
  process.exit(1);
}
writeFileSync(out, JSON.stringify(result) + "\n");
console.log(
  `help-docs: ${result.de.length} sections (de), ${result.en.length} (en) → lib/ai/help-docs.json`,
);
