// The documentation's content in docs/ (served by docs.flowplan.org, whose
// site – rendering, search, routes – lives in flowplan-docs and fetches
// docs/ at build time). These checks need no site code: pages in both
// languages with keywords, title and lead, word limits, version markers,
// "new" marks, every internal link and anchor (old anchors of the anchor
// map too), screenshots, the reference data against this repository's code,
// and the in-app help (modules/ai/help-docs.json) against the pages. The site's
// own tests check the rendered pages once more.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Marked, type Token } from "marked";
import sharp from "sharp";
import { parsedJson } from "../modules/shared/json-value";
import { z } from "zod";

const DOCS = join("docs", "content", "docs");
const CONTENT = join("docs", "content");
const PUBLIC = join("docs", "public");
const LOCALES = ["de", "en"] as const;
type Locale = (typeof LOCALES)[number];
// Further languages of single pages (plain Markdown, PAGE_LOCALES on the site).
const PAGE_LOCALES = ["fr", "zh"] as const;

const mdFiles = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.replace(/\.md$/, ""))
    .sort();
const slugs = mdFiles(DOCS);
const source = (slug: string, locale: Locale) => join(DOCS, ...(locale === "en" ? ["en"] : []), `${slug}.md`);
const readJson = (file: string) => parsedJson.parse(JSON.parse(readFileSync(file, "utf8")));

// ---- Page parts, as the site reads them (lib/docs.ts there)

function frontMatter(text: string) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n+/);
  if (!m) return { keywords: [], fresh: [], filter: false, body: text, present: false };
  const field = (name: string) => m[1].match(new RegExp(`^${name}:\\s*(.*)$`, "m"))?.[1]?.trim() ?? "";
  const list = (name: string) =>
    field(name)
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
  return { keywords: list("keywords"), fresh: list("new"), filter: field("filter") === "true", body: text.slice(m[0].length), present: true };
}

const FACTS = z.record(z.string(), parsedJson).parse(readJson("facts.json"));
const NUMBER_WORDS = {
  de: ["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf"],
  en: ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"],
} satisfies Record<Locale, string[]>;
const FACT = /\{\{\s*facts\.([a-zA-Z]+)(\|word)?\s*\}\}/g;
const fillFacts = (text: string, locale: Locale) =>
  text.replace(FACT, (match, key: string, word?: string) => {
    const fact = z.number().safeParse(FACTS[key]);
    if (!fact.success) throw new Error(`Unknown fact in ${match}`);
    const n = fact.data;
    return word ? (NUMBER_WORDS[locale][n] ?? String(n)) : String(n);
  });

type Page = { slug: string; locale: Locale; file: string; title: string; lead: string; body: string; keywords: string[]; fresh: string[]; filter: boolean; frontMatter: boolean };
function page(slug: string, locale: Locale): Page {
  const file = source(slug, locale);
  const front = frontMatter(readFileSync(file, "utf8"));
  const text = fillFacts(front.body, locale);
  const title = text.match(/^# (.+)$/m)?.[1]?.trim() ?? "";
  const rest = text.replace(/^[\s\S]*?^# .+\n+/m, "");
  const cut = rest.search(/\n\s*\n/);
  const lead = (cut < 0 ? rest : rest.slice(0, cut)).replace(/\s+/g, " ").trim();
  return { slug, locale, file, title, lead, body: cut < 0 ? "" : rest.slice(cut), keywords: front.keywords, fresh: front.fresh, filter: front.filter, frontMatter: front.present };
}
const localePages = (locale: Locale) => new Map(slugs.map((slug) => [slug, page(slug, locale)]));
const pages = { de: localePages("de"), en: localePages("en") };

// Heading ids as the site makes them: the heading rendered inline, the
// version marker and tags taken out, umlauts spelt out, a counter for repeats.
const SINCE = /[ \t]*\{since=[^}\n]*\}/g;
function headingId(html: string) {
  return html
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
}
const lexer = () => new Marked({ gfm: true });
// Every visit here is synchronous: walkTokens then answers no promise.
function walk(marked: Marked, markdown: string, visit: (token: Token) => void) {
  if (marked.walkTokens(marked.lexer(markdown), visit).some((result) => result instanceof Promise)) throw new Error("walkTokens answered a promise");
}
function headingIds(markdown: string, locale: Locale) {
  const marked = lexer();
  const used = new Set<string>();
  walk(marked, markdown, (token) => {
    if (token.type !== "heading") return;
    const inner = marked.parseInline(z.string().parse(token.text).replace(SINCE, ""), { async: false });
    const base = headingId(inner);
    let id = base || (locale === "en" ? "section" : "abschnitt");
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
  });
  return used;
}
const localeIds = (locale: Locale) => new Map(slugs.map((slug) => [slug, headingIds(pages[locale].get(slug)!.body, locale)]));
const ids = { de: localeIds("de"), en: localeIds("en") };

// "What's new" lists the releases of CHANGELOG.md, each under its version (v0-14-3).
const releaseIds = new Set([...readFileSync("CHANGELOG.md", "utf8").matchAll(/^## (v\d+\.\d+\.\d+\S*)\s*[–-]\s*\d{4}-\d{2}-\d{2}/gm)].map((m) => m[1].replace(/\./g, "-")));

// The latest release (the top of CHANGELOG.md): a marker of a newer version
// reads "(new in X, in the :beta image)" for tools, an older one "(since X)".
const LATEST = readFileSync("CHANGELOG.md", "utf8").match(/^## v(\d+\.\d+\.\d+)/m)![1];
const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

// More than three minor versions behind the latest release a marker shows
// nothing (isOldMarker in the site's lib/release.ts).
const oldMarker = (version: string) => {
  const [major, minor] = version.split(".").map(Number);
  const [lastMajor, lastMinor] = LATEST.split(".").map(Number);
  const behind = major === lastMajor ? lastMinor - minor : major === lastMajor - 1 ? lastMinor + 1 : Infinity;
  return behind > 3;
};

// Old anchors of the pages split in November 2026: [German id, English id,
// new page, new German id, new English id].
const ANCHORS = z.record(z.string(), z.array(z.tuple([z.string(), z.string(), z.string(), z.string(), z.string()]))).parse(readJson(join(CONTENT, "anchor-map.json")));
function moved(slug: string, hash: string, locale: Locale) {
  const rows = ANCHORS[slug];
  if (!rows) return null;
  const own = locale === "en" ? 1 : 0;
  const row = rows.find((r) => r[own] === hash) ?? rows.find((r) => r[1 - own] === hash);
  return row ? { slug: row[2], id: locale === "en" ? row[4] : row[3] } : null;
}

// The internal links of a page's Markdown (not in code), and why one leads nowhere.
function links(markdown: string) {
  const marked = lexer();
  const found: string[] = [];
  walk(marked, markdown, (token) => {
    if (token.type === "link" || token.type === "image") found.push(z.string().parse(token.href));
    else if (token.type === "html") for (const m of token.raw.matchAll(/\s(?:href|src)="([^"]*)"/g)) found.push(m[1]);
  });
  return found.filter((href) => /^[/#]/.test(href) && !href.startsWith("//"));
}
function linkProblem(href: string, locale: Locale, slug: string): string | undefined {
  const [path, hash] = href.split("#");
  const anchor = hash === undefined ? undefined : decodeURIComponent(hash);
  let target = slug;
  if (path) {
    if (path.startsWith("/screenshots/")) {
      const file = decodeURIComponent(path);
      return file.includes("..") || !existsSync(join(PUBLIC, file)) ? `missing file in docs/public: ${href}` : undefined;
    }
    // The site's own files and the addresses for AI tools.
    if (/^\/(icons|fonts)\//.test(path) || /^(\/(de|en))?\/llms(-full)?\.txt$/.test(path)) return;
    const m = path.match(/^(?:\/(de|en))?(?:\/([a-z0-9-]*?)(\.md)?)?\/?$/);
    if (!m) return `not a page address: ${href}`;
    if (m[1] && m[1] !== locale) return `links to the other language: ${href}`;
    target = m[2] ?? "";
    if (m[3] && anchor !== undefined) return `anchor on a Markdown address: ${href}`;
    if (target === "" || target === "whats-new") {
      if (anchor === undefined) return;
      return target === "whats-new" && releaseIds.has(anchor) ? undefined : `missing section: ${href}`;
    }
    if (!ids[locale].has(target)) return `missing page: ${href}`;
  }
  if (anchor === undefined) return;
  if (!anchor) return `empty anchor: ${href}`;
  if (ids[locale].get(target)!.has(anchor)) return;
  const to = moved(target, anchor, locale);
  if (to && (to.id ? ids[locale].get(to.slug)?.has(to.id) : ids[locale].has(to.slug))) return;
  return `missing heading: ${href}${path ? "" : ` (on ${slug})`}`;
}

// ---- Pages

test("every page exists in German and English, under the same file name", () => {
  assert.ok(slugs.length >= 100, `${slugs.length} pages`);
  assert.deepEqual(mdFiles(join(DOCS, "en")), slugs);
  for (const lang of PAGE_LOCALES) for (const slug of mdFiles(join(DOCS, lang))) assert.ok(slugs.includes(slug), `${lang}/${slug}.md has no German page`);
});

for (const locale of LOCALES)
  test(`every page has keywords, a title and a lead (${locale})`, () => {
    for (const p of pages[locale].values()) {
      assert.ok(p.frontMatter && p.keywords.length >= 3, `${p.file}: front matter with at least three keywords`);
      assert.ok(p.title && !p.title.includes("{since"), `${p.file}: title without a version marker`);
      assert.ok(p.lead.length > 30 && !/^[#>|:!-]/.test(p.lead), `${p.file}: a one-sentence lead under the title`);
      assert.doesNotMatch(p.lead, /\{since/, `${p.file}: no version marker in the lead`);
      assert.ok(p.body.trim().length > 300, `${p.file}: content`);
    }
  });

test("the English pages have no German left in their text", () => {
  for (const p of pages.en.values()) {
    const prose = (p.lead + "\n" + p.body)
      .replace(/```[\s\S]*?```/g, "")
      .replace(/`[^`\n]*`/g, "")
      .replace(/\]\([^)]*\)/g, "]");
    assert.doesNotMatch(prose, /\b(und|der|die|das|nicht|mit|für|oder|wird|werden)\b/, `${p.file}: German words`);
  }
});

test("pages are at most about 2,600 words, in both languages", () => {
  for (const locale of LOCALES)
    for (const p of pages[locale].values()) {
      // Reference pages are long tables to filter, not text to read.
      if (p.filter && /\{\{\s*reference:/.test(p.body)) continue;
      // Screenshots do not count; a marker counts as the words it becomes for tools.
      const text = `# ${p.title}\n\n${p.lead}\n${p.body}`
        .replace(/^\s*\{\{\s*screenshot:[a-z0-9-]+\s*\}\}\s*$/gm, "")
        .replace(/^!\[[^\]]*\]\([^)]*\)$/gm, "")
        .replace(/\{since=([^}\n]*)\}/g, (_, v: string) => (newer(v, LATEST) ? "(new in 0.0.0, in the :beta image)" : oldMarker(v) ? "" : "(since 0.0.0)"));
      const words = text.split(/\s+/).length;
      assert.ok(words <= 2800, `${p.file}: ${words} words`);
    }
});

test("every version marker is a full version", () => {
  for (const locale of LOCALES)
    for (const p of pages[locale].values())
      for (const m of p.body.matchAll(/\{since[^}]*\}/g)) assert.match(m[0], /^\{since=\d+\.\d+\.\d+\}$/, `${p.file}: ${m[0]}`);
});

test("'new' marks in the front matter name existing sections with a date", () => {
  for (const locale of LOCALES)
    for (const p of pages[locale].values())
      for (const entry of p.fresh) {
        const [id, date = ""] = entry.split(/\s+/);
        assert.match(date, /^\d{4}-\d{2}-\d{2}$/, `${p.file}: "new: ${entry}" – write "section-id YYYY-MM-DD"`);
        assert.ok(ids[locale].get(p.slug)!.has(id), `${p.file}: "new: ${entry}" names no heading`);
      }
});

test("every {{facts.…}} placeholder names a count of facts.json", () => {
  for (const locale of LOCALES)
    for (const slug of slugs)
      for (const [match, key] of readFileSync(source(slug, locale), "utf8").matchAll(FACT)) assert.ok(z.number().safeParse(FACTS[key]).success, `${source(slug, locale)}: ${match}`);
});

// ---- Links and anchors

for (const locale of LOCALES)
  test(`every internal link leads to an existing page, heading or file (${locale})`, () => {
    const problems: string[] = [];
    let count = 0,
      anchors = 0;
    for (const p of pages[locale].values()) {
      for (const href of links(`${p.lead}\n\n${p.body}`)) {
        count++;
        if (href.includes("#")) anchors++;
        const problem = linkProblem(href, locale, p.slug);
        if (problem) problems.push(`${p.file}: ${problem}`);
      }
    }
    assert.deepEqual(problems, []);
    assert.ok(count > 500 && anchors > 250, `${count} links, ${anchors} with anchor`);
  });

test("the link check finds wrong pages, headings, languages and files", () => {
  const sample = "> [!NOTE]\n> See [x](/nope) and [y](#nope).\n\n1. [z](/mcp#nope) and [w](/de/mcp), ![s](/screenshots/missing.webp)\n\n`[code](/nope)`\n\n```\n[fence](/nope)\n```\n";
  const found = links(sample);
  assert.deepEqual(found, ["/nope", "#nope", "/mcp#nope", "/de/mcp", "/screenshots/missing.webp"]);
  assert.equal(found.filter((href) => linkProblem(href, "en", "mcp")).length, 5);
  assert.equal(linkProblem("/en/mcp", "en", "first-steps"), undefined);
  assert.equal(linkProblem("/en/whats-new", "en", "mcp"), undefined);
  // An old anchor that the map sends on is fine.
  const [slug, rows] = Object.entries(ANCHORS)[0];
  assert.equal(linkProblem(`/${slug}#${rows[0][1]}`, "en", "mcp"), undefined);
});

for (const locale of LOCALES)
  test(`every old anchor of the anchor map leads to a heading or page (${locale})`, () => {
    for (const [slug, rows] of Object.entries(ANCHORS)) {
      assert.ok(slugs.includes(slug), `old page ${slug} still exists`);
      for (const row of rows) {
        const to = moved(slug, row[locale === "en" ? 1 : 0], locale)!;
        assert.ok(ids[locale].has(to.slug), `${slug}#${row[0]}: page ${to.slug}`);
        if (to.id) assert.ok(ids[locale].get(to.slug)!.has(to.id), `${slug}#${row[0]}: ${to.slug}#${to.id}`);
      }
    }
  });

test("the pages in further languages are plain Markdown and link to existing English pages", () => {
  for (const lang of PAGE_LOCALES)
    for (const slug of mdFiles(join(DOCS, lang))) {
      const file = join(DOCS, lang, `${slug}.md`);
      const { keywords, body } = frontMatter(readFileSync(file, "utf8"));
      assert.ok(keywords.length >= 3, `${file}: keywords`);
      // Callouts, steps and tabs would be labelled in English; facts and markers are not filled in.
      assert.doesNotMatch(body, /^> \[!|^:::|\{\{|\{since=/m, file);
      for (const href of links(body.replace(/^# .+$/m, ""))) {
        const problem = linkProblem(href.replace(/^\/(fr|zh)(?=\/|$)/, ""), "en", slug);
        assert.equal(problem, undefined, `${file}: ${problem}`);
      }
    }
});

// ---- Screenshots

const translated = z.object({ de: z.string(), en: z.string() });
const screenshot = z.object({
  page: z.string(), section: translated, scene: z.string(), variant: z.enum(["desktop", "phone"]),
  crop: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional(),
  width: z.number().optional(), pending: z.boolean().optional(), alt: translated, caption: translated,
});
type Shot = z.infer<typeof screenshot>;
const SCREENSHOTS = z.object({ maxWidth: z.number(), maxBytes: z.number(), shots: z.array(screenshot) }).parse(readJson(join(CONTENT, "screenshots.json")));
const shotId = (s: Shot) => `${s.scene}-${s.variant}`;
const shotFile = (s: Shot, theme: "light" | "dark") => join(PUBLIC, "screenshots", `${shotId(s)}-${theme}.webp`);
const DIRECTIVE = /^\{\{\s*screenshot:([a-z0-9-]+)\s*\}\}$/gm;

test("every screenshot entry is complete and unique, with alt text and caption in both languages", () => {
  const { shots } = SCREENSHOTS;
  assert.ok(shots.length >= 10);
  assert.equal(new Set(shots.map(shotId)).size, shots.length, "one entry per scene and variant");
  for (const shot of shots) {
    const id = shotId(shot);
    assert.ok(slugs.includes(shot.page), `${id}: page ${shot.page}`);
    assert.match(shot.scene, /^[a-z0-9-]+$/);
    assert.ok(shot.variant === "desktop" || shot.variant === "phone", `${id}: variant`);
    if (shot.crop) for (const k of ["x", "y", "width", "height"] as const) assert.ok(Number.isInteger(shot.crop[k]) && shot.crop[k] >= 0, `${id}: crop.${k}`);
    for (const locale of LOCALES) {
      assert.ok(shot.alt[locale]?.length >= 40, `${id}: alt text (${locale})`);
      assert.ok(shot.caption[locale]?.length >= 10, `${id}: caption (${locale})`);
      assert.doesNotMatch(shot.alt[locale] + shot.caption[locale], /[[\]"]/, `${id}: no brackets or straight quotes (${locale})`);
      if (shot.section[locale]) assert.ok(ids[locale].get(shot.page)?.has(shot.section[locale]), `${id}: section ${shot.section[locale]} (${locale})`);
    }
    assert.notEqual(shot.alt.de, shot.alt.en, `${id}: alt text translated`);
  }
});

test("every screenshot entry has its light and dark image, WebP, within the width and size limits", async () => {
  let total = 0;
  for (const shot of SCREENSHOTS.shots) {
    const id = shotId(shot);
    const [light, dark] = [shotFile(shot, "light"), shotFile(shot, "dark")];
    if (shot.pending) {
      assert.equal(existsSync(light), existsSync(dark), `${id}: both images or none`);
      if (!existsSync(light)) continue;
    }
    const sizes: string[] = [];
    for (const file of [light, dark]) {
      assert.ok(existsSync(file), `${file} exists (run npm run docs:screenshots)`);
      const bytes = statSync(file).size;
      assert.ok(bytes <= SCREENSHOTS.maxBytes, `${file}: ${Math.round(bytes / 1024)} KB, at most ${SCREENSHOTS.maxBytes / 1024} KB`);
      const meta = await sharp(file).metadata();
      assert.equal(meta.format, "webp", `${file} is WebP`);
      assert.ok(meta.width! <= (shot.width ?? SCREENSHOTS.maxWidth), `${file}: ${meta.width} px wide`);
      sizes.push(`${meta.width}x${meta.height}`);
      total += bytes;
    }
    assert.equal(sizes[0], sizes[1], `${id}: light and dark have the same size`);
  }
  assert.ok(total < 4 * 1024 * 1024, `${Math.round(total / 1024)} KB in all`);
});

test("every screenshot entry is shown once on its page, and each directive has an entry", () => {
  const known = new Set(SCREENSHOTS.shots.map(shotId));
  for (const locale of LOCALES)
    for (const slug of slugs)
      for (const [, id] of readFileSync(source(slug, locale), "utf8").matchAll(DIRECTIVE)) {
        assert.ok(known.has(id), `${source(slug, locale)}: {{screenshot:${id}}} is in docs/content/screenshots.json`);
        assert.equal(SCREENSHOTS.shots.find((s) => shotId(s) === id)!.page, slug, `${source(slug, locale)}: ${id} belongs on this page`);
      }
  for (const shot of SCREENSHOTS.shots)
    for (const locale of LOCALES) {
      const text = readFileSync(source(shot.page, locale), "utf8");
      assert.equal([...text.matchAll(DIRECTIVE)].filter((m) => m[1] === shotId(shot)).length, 1, `${source(shot.page, locale)}: {{screenshot:${shotId(shot)}}} once`);
    }
});

test("images written in the pages exist and say what they show", () => {
  for (const locale of LOCALES)
    for (const p of pages[locale].values())
      for (const m of p.body.matchAll(/!\[([^\]]*)\]\((\/screenshots\/[^)\s]+)/g)) {
        assert.ok(m[1].trim().length >= 10, `${p.file}: ${m[2]} has a description`);
        assert.ok(existsSync(join(PUBLIC, m[2])), `${p.file}: ${m[2]} is in docs/public`);
      }
});

// ---- Reference data (docs/content/reference.json, scripts/docs-reference.mjs)

const REFERENCE = z.object({
  shortcuts: z.object({ global: z.array(z.object({ id: z.string(), combos: z.array(z.string()) })), editor: z.array(z.object({ combo: z.string() })) }),
  workflow: z.object({ nodes: z.array(z.object({ type: z.string(), name: z.tuple([z.string(), z.string()]) })) }),
  env: z.array(z.string()),
}).parse(readJson(join(CONTENT, "reference.json")));

test("docs/content/reference.json matches the code (run `npm run docs:reference`)", () => {
  execFileSync(process.execPath, [join("scripts", "docs-reference.mjs"), "--check"], { stdio: "pipe" });
});

test("the workflow nodes page has every node type with its name, and no other", () => {
  for (const locale of LOCALES) {
    const md = pages[locale].get("workflow-nodes")!.body;
    const listed = [...md.matchAll(/^\| (.+?) \| `([a-z]+\.[a-z.]+)` \|/gm)].map((m) => ({ name: m[1].replace(/\s*⚡$/, "").replace(SINCE, ""), type: m[2] }));
    const i = locale === "de" ? 0 : 1;
    assert.deepEqual(listed.map((l) => l.type).sort(), REFERENCE.workflow.nodes.map((n) => n.type).sort(), `${locale}: node types`);
    for (const node of REFERENCE.workflow.nodes) assert.equal(listed.find((l) => l.type === node.type)!.name, node.name[i], `${locale}: ${node.type}`);
  }
});

// Key groups written on a page: "<kbd>⌘</kbd> <kbd>B</kbd> / <kbd>I</kbd>"
// is ⌘ B and ⌘ I, "<kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>1</kbd>–<kbd>3</kbd>" is
// ⌘ ⌥ 1 to 3. Each group as its sorted keys.
function keyGroups(markdown: string) {
  const groups = new Set<string>();
  const kbd = /<kbd>([^<]+)<\/kbd>/g;
  for (const run of markdown.matchAll(/<kbd>[^<]+<\/kbd>(?:\s*(?:\/|–|-)?\s*<kbd>[^<]+<\/kbd>)*/g)) {
    const parts = run[0].split(/\s*\/\s*(?=<kbd>)/);
    const first = [...parts[0].matchAll(kbd)].map((m) => m[1]);
    const add = (keys: string[]) => groups.add([...keys].sort().join(" "));
    const range = parts[0].match(/<kbd>(\d)<\/kbd>–<kbd>(\d)<\/kbd>/);
    if (range) {
      const base = first.slice(0, -2);
      for (let n = Number(range[1]); n <= Number(range[2]); n++) add([...base, String(n)]);
    } else add(first);
    const modifiers = first.filter((k) => /^[⌘⌥⇧⌃]$/.test(k));
    for (const alt of parts.slice(1)) {
      const keys = [...alt.matchAll(kbd)].map((m) => m[1]);
      add(keys.some((k) => modifiers.includes(k) || /^[⌘⌥⇧⌃]$/.test(k)) ? keys : [...modifiers, ...keys]);
    }
  }
  return groups;
}
const KEY = new Map([["Mod", "⌘"], ["Alt", "⌥"], ["Shift", "⇧"], ["Ctrl", "⌃"], ["ArrowLeft", "←"], ["ArrowRight", "→"], ["ArrowUp", "↑"], ["ArrowDown", "↓"]]);
// TipTap's own ⌘ ⌥ 4–6 (headings 4–6): the app's overview lists only 1–3 as well.
const UNLISTED_SHORTCUTS = new Set(["Mod+Alt+4", "Mod+Alt+5", "Mod+Alt+6"]);

test("the keyboard shortcuts page names every default shortcut of the app", () => {
  for (const locale of LOCALES) {
    const groups = keyGroups(pages[locale].get("keyboard-shortcuts")!.body);
    const combos = [...REFERENCE.shortcuts.global.flatMap((g) => g.combos), ...REFERENCE.shortcuts.editor.map((e) => e.combo)];
    const missing = combos.filter((c) => !UNLISTED_SHORTCUTS.has(c) && !groups.has(c.split("+").map((k) => KEY.get(k) ?? k).sort().join(" ")));
    assert.deepEqual(missing, [], `${locale}: shortcuts missing on /keyboard-shortcuts`);
  }
});

// The app reads these, but no page names them yet. A new variable fails here
// until a page describes it (the site's reference page lists them with
// their section; its own test checks the details).
const UNDOCUMENTED_ENV: string[] = [];
test("every environment variable the app reads is described on a page", () => {
  for (const locale of LOCALES) {
    const text = [...pages[locale].values()].map((p) => p.body).join("\n");
    const missing = REFERENCE.env.filter((name) => !UNDOCUMENTED_ENV.includes(name) && !new RegExp(`\`${name}(=[^\`]*)?\``).test(text));
    assert.deepEqual(missing, [], `${locale}: variables no page describes`);
  }
});

// ---- The in-app help (modules/ai/help-docs.json, scripts/help-docs.mjs)

test("modules/ai/help-docs.json matches the pages (run `npm run help-docs`)", () => {
  execFileSync(process.execPath, [join("scripts", "help-docs.mjs"), "--check"], { stdio: "pipe" });
});
