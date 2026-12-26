// The Flowplan help for "Ask AI" (modules/ai/help.ts): the documentation of
// docs.flowplan.org (docs/content/docs in this repository), German and
// English, split into sections and written to modules/ai/help-docs.json – part
// of the app, so answers about Flowplan need no outside request and always
// match the installed version.
//
//   pnpm run help-docs                      # write modules/ai/help-docs.json
//   pnpm run help-docs -- --check           # compare only (pnpm run check:fast,
//                                           # tests/docs-content.test.ts):
//                                           # exit 1 when the file is out of date
//
// Each section: the page (slug and title), the heading and its anchor (as
// docs.flowplan.org builds it, lib/docs.ts headingId in flowplan-docs) and
// the text as paragraphs without Markdown, images or HTML.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const docs = join(root, "docs", "content", "docs");
const out = join(root, "modules", "ai", "help-docs.json");
const check = process.argv.includes("--check");
// Counts the docs fill in ({{facts.templates}}, modules/api/facts.ts there): the
// repository's facts.json, which the docs site fetches at build time.
const facts = JSON.parse(readFileSync(join(root, "facts.json"), "utf8"));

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

// The docs in docs/content are upstream's and say Flowplan; the app is called
// K-Note. The name changes in the text, but not in code, addresses, headers
// and file names, and not where the text is about what upstream runs itself:
// its hosted service, marketplace, Discord, published images, push relay
// and apps in the App Store.
const UPSTREAM_PAGES = new Set(["docs-in-your-ai", "flo", "hosted", "marketplace"]);
const UPSTREAM = /(?<!docs\.)flowplan\.org|yannicschuller|App Store|GitHub Container Registry|(?:templates from the|Vorlagen aus dem) [mM]arketplace/;
const productName = (text) =>
  UPSTREAM.test(text)
    ? text
    : text
        .split(/(`[^`]+`)/)
        .map((part, i) => (i % 2 ? part : part.replace(/(?<![\w/@._-])Flowplan(?=s?\b)(?!\.\w|_|\/|[ -](?:Cloud|Marketplace|Discord)\b)/g, "K-Note")))
        .join("");

// Markdown to plain text: links keep their words, images, HTML and
// emphasis go.
const inline = (text, rename = productName) =>
  rename(text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, "$1$2"))
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    // K-Note uses the contextual menu by default. Keep that difference
    // when refreshing the bundled help from upstream documentation.
    .replace("(Show is the default, Hide)", "(Hide is the default, Show)")
    .replace("(Anzeigen ist Standard, Ausblenden)", "(Ausblenden ist Standard, Anzeigen)")
    .replace("link, inline formula and clear formatting (links and comments stay). … holds superscript", "and link. … holds inline formula, clear formatting (links and comments stay), superscript")
    .replace("Link, Inline-Formel und Formatierung entfernen (Links und Kommentare bleiben). Unter … liegen Hoch- und Tiefgestellt", "und Link. Unter … liegen Inline-Formel, Formatierung entfernen (Links und Kommentare bleiben), Hoch- und Tiefgestellt")
    .trim();

function sections(slug, markdown) {
  const plain = (text) => inline(text, UPSTREAM_PAGES.has(slug) ? (same) => same : productName);
  // Front matter (`---` … `---`, e.g. keywords) is page metadata, not help text.
  const body = markdown
    .replace(/\r/g, "")
    .replace(/^---\n[\s\S]*?\n---\n/, "");
  const lines = docsSyntax(body).split("\n");
  const title = plain(
    (lines.find((l) => l.startsWith("# ")) || `# ${slug}`).slice(2),
  );
  const list = [];
  const used = new Set();
  let current = { slug, page: title, heading: "", anchor: "", paragraphs: [] };
  let paragraph = [];
  let fence = false;
  const flush = () => {
    const text = plain(paragraph.join(" "));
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
      const text = plain(heading[2].replace(SINCE, ""));
      let anchor = headingId(
        heading[2]
          .replace(/\*\*|`/g, "")
          .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"),
      );
      const base = anchor;
      for (let n = 2; used.has(anchor); n++) anchor = `${base}-${n}`;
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
// One paragraph per line: two branches that change different pages merge
// without a conflict in this file.
const text = JSON.stringify(result, null, 1) + "\n";
if (check) {
  if (readFileSync(out, "utf8") === text) {
    console.log("help-docs: modules/ai/help-docs.json matches docs/content/docs.");
    process.exit(0);
  }
  console.error(
    "help-docs: modules/ai/help-docs.json is out of date with docs/content/docs – run `pnpm run help-docs` and commit the file with the docs change.",
  );
  process.exit(1);
}
writeFileSync(out, text);
console.log(
  `help-docs: ${result.de.length} sections (de), ${result.en.length} (en) → modules/ai/help-docs.json`,
);
