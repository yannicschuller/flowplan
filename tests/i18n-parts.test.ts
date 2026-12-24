// The catalogue parts (scripts/i18n-parts.mjs, modules/i18n/catalog-parts.json):
// generated from the code, complete for every screen, served per part.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import loader from "../scripts/i18n-parts-loader.cjs";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { scanSources } from "../scripts/i18n-extract.mjs";
import { catalogParts, committedParts, partsJson } from "../scripts/i18n-parts.mjs";
import { tcpAddress } from "./helpers/tcp-address";

const root = fileURLToPath(new URL("..", import.meta.url));
type Parts = { texts: string; routes: [string, string][]; files: Record<string, string[]>; head: Record<string, string[]>; lazy: Record<string, string[]> };
type Scan = { keys: Map<string, string>; fileKeys: Map<string, Set<string>>; modules: Map<string, { route?: string; imports: Set<string>; lazy: Set<string> }> };
let scanned: { scan: Scan; parts: Parts } | null = null;
const generated = () => {
  if (!scanned) {
    const scan: Scan = scanSources(root);
    const parts = catalogParts(scan);
    const routes: string[][] = parts.routes;
    assert.ok(routes.every((route): route is [string, string] => route.length === 2));
    scanned = { scan, parts: { ...parts, routes } };
  }
  return scanned;
};

test("modules/i18n/catalog-parts.json is up to date with the code (pnpm run i18n writes it)", () => {
  // Compared as a whole; the message stays short (the file is about 1 MB).
  assert.ok(committedParts(root) === partsJson(generated().parts), "modules/i18n/catalog-parts.json is out of date – run `pnpm run i18n`");
});

test("every file loaded through import() finds all its texts in base and the parts it awaits", () => {
  const { scan, parts } = generated();
  const base = new Set(parts.head.base);
  const missing: string[] = [];
  for (const [file, names] of Object.entries(parts.files)) {
    const have = new Set([...base, ...names.flatMap((name) => parts.lazy[name] ?? [])]);
    for (const key of scan.fileKeys.get(file) ?? []) if (!have.has(key)) missing.push(`${file}: ${key}`);
  }
  assert.deepEqual(missing.slice(0, 10), []);
  // Every lazy part is awaited somewhere, every awaited part exists.
  const awaited = new Set(Object.values(parts.files).flat());
  assert.deepEqual([...awaited].filter((name) => !parts.lazy[name]), []);
  assert.deepEqual(Object.keys(parts.lazy).filter((name) => !awaited.has(name)), []);
});

test("a route's head parts hold the texts of the client code it loads with the page", () => {
  const { scan, parts } = generated();
  const head = (name: string) => new Set([...parts.head.base, ...parts.head[name]]);
  const route = (pattern: string) => parts.routes.find(([p]) => p === pattern)?.[1] ?? "";
  // The sign-in form and the language menu; the sign-in page is small.
  const login = head(route("/login"));
  for (const file of ["modules/auth/ui/login.tsx"]) for (const key of scan.fileKeys.get(file) ?? []) assert.ok(login.has(key), `${file}: ${key}`);
  assert.ok(login.size < 2000, `the sign-in page loads ${login.size} texts`);
  assert.equal(route("/register"), route("/login"), "the same texts share one part");
  assert.equal(route("/w/**"), route("/"));
  assert.equal(route("/share/*"), route("/share/*/*"));
  assert.ok(route("/api/docs"));
  // Route components use translations directly, even without "use client".
  for (const [file, info] of scan.modules) {
    if (!info.route) continue;
    const pattern = info.route.split("/").map((segment) => segment === "$" ? "**" : segment.startsWith("$") ? "*" : segment).join("/").replace(/\/$/, "") || "/";
    const texts = head(route(pattern));
    for (const key of scan.fileKeys.get(file) ?? []) assert.ok(texts.has(key), `${file}: ${key}`);
  }
  const shared = scan.modules.get("src/routes/share.$token.index.tsx")!;
  assert.ok(shared.imports.has("src/server/share-view.tsx"));
  assert.ok(!shared.imports.has("src/server/share.ts"), "server-only loaders stay outside the browser graph");
  // Lazily loaded code is not in the head (the workspace, settings …).
  assert.ok(!parts.files["modules/auth/ui/login.tsx"]);
  assert.ok(parts.files["modules/app-shell/ui/workspace-app.tsx"]?.length);
  // Server data the browser shows untranslated ({ de, en } of a marketplace
  // entry) is in "base"; texts server code translates itself are in no part.
  assert.ok(parts.head.base.includes("Project status report"));
  const all = new Set([...Object.values(parts.head).flat(), ...Object.values(parts.lazy).flat()]);
  const english = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(new URL("../locales/en.json", import.meta.url), "utf8")));
  for (const key of all) assert.ok(Object.hasOwn(english, key), key);
});

test("the loader puts the await after the directives and keeps the line numbers", () => {
  const { injectParts } = loader;
  const source = `"use client";\n// A comment\nimport { a } from "./a";\nexport const x = a;\n`;
  const out = injectParts(source, ["settings", "shared"]);
  assert.equal(out.split("\n").length, source.split("\n").length);
  assert.ok(out.startsWith(`"use client";\n// A comment\nimport { loadCatalogParts as __flowplanCatalogParts }`));
  assert.match(out, /await __flowplanCatalogParts\(\["settings","shared"\]\); import \{ a \}/);
  assert.equal(injectParts(source, undefined), source);
  assert.equal(injectParts(source, []), source);
  assert.ok(injectParts(`import x from "y";\n`, ["a"]).startsWith("import { loadCatalogParts"));
});

test("the server serves the parts of a language, versioned, and the head of a route", async () => {
  const { catalogHead, catalogPart, headPartsFor, HEAD_PARTS } = await import("../modules/i18n/catalog-parts-server");
  const parts = z.object({ head: z.record(z.string(), z.array(z.string())), lazy: z.record(z.string(), z.array(z.string())), routes: z.array(z.tuple([z.string(), z.string()])), texts: z.string() }).parse(JSON.parse(readFileSync(new URL("../modules/i18n/catalog-parts.json", import.meta.url), "utf8")));
  const login = parts.routes.find(([p]) => p === "/login")![1];
  assert.deepEqual(headPartsFor("/login"), ["base", login]);
  assert.deepEqual(headPartsFor("/share/abc/def"), ["base", parts.routes.find(([p]) => p === "/share/*/*")![1]]);
  assert.deepEqual(headPartsFor("/"), ["base", parts.routes.find(([p]) => p === "/")![1]]);
  assert.deepEqual(headPartsFor("/w/home"), headPartsFor("/"));
  assert.deepEqual(headPartsFor("/w/settings/account"), headPartsFor("/"));
  assert.deepEqual(headPartsFor("/w/page/abc"), headPartsFor("/"));
  assert.deepEqual(headPartsFor("/w/acme"), headPartsFor("/"));
  assert.deepEqual(headPartsFor("/w/acme/page/notes"), headPartsFor("/"));
  // Unknown addresses (a 404 page) and no address: every head part.
  assert.deepEqual(headPartsFor("/nowhere/at/all"), [...HEAD_PARTS]);
  assert.deepEqual(headPartsFor(null), [...HEAD_PARTS]);

  const head = await catalogHead("ja", "/login");
  assert.ok(head);
  assert.deepEqual(head.scripts.map((s) => s.replace(/\?v=[0-9a-f]{12}$/, "")), ["/i18n/ja/base.js", `/i18n/ja/${login}.js`]);
  const config = z.looseObject({ locale: z.string(), lazy: z.record(z.string(), z.string()), all: z.array(z.string()) }).parse(JSON.parse(head.config.replace(/^globalThis\.flowplanCatalogParts=/, "").replace(/;$/, "")));
  assert.equal(config.locale, "ja");
  assert.match(config.lazy.settings, /^\/i18n\/ja\/settings\.json\?v=[0-9a-f]{12}$/);
  assert.ok(config.all.length > Object.keys(parts.lazy).length);
  assert.equal(await catalogHead("de", "/login"), null);
  assert.equal(await catalogHead("en", "/login"), null);
  // American English: the server writes "Customize", so the browser needs the
  // spellings too, cut into the same parts as a whole catalogue.
  const american = await catalogHead("en-US", "/w/home");
  assert.ok(american);
  assert.deepEqual(american.scripts.map((s) => s.replace(/\?v=[0-9a-f]{12}$/, "")), headPartsFor("/w/home").map((name) => `/i18n/en-US/${name}.js`));
  const spellings = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(new URL("../locales/generated/en-US.json", import.meta.url), "utf8")));
  const served = new Set<string>();
  for (const name of [...HEAD_PARTS, ...Object.keys(parts.lazy)]) {
    const part = await catalogPart("en-US", `${name}.json`);
    assert.ok(part, name);
    for (const [key, text] of Object.entries(z.record(z.string(), z.string()).parse(JSON.parse(part.body)))) {
      assert.equal(text, spellings[key]);
      served.add(key);
    }
  }
  const inParts = new Set([...Object.values(parts.head).flat(), ...Object.values(parts.lazy).flat()]);
  assert.deepEqual(Object.keys(spellings).filter((key) => inParts.has(key) && !served.has(key)), []);

  const ja = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(new URL("../locales/ja.json", import.meta.url), "utf8")));
  const json = await catalogPart("ja", "settings.json");
  assert.ok(json && json.type.startsWith("application/json"));
  const body = z.record(z.string(), z.string()).parse(JSON.parse(json.body));
  const key = parts.lazy.settings.find((k) => ja[k])!;
  assert.equal(body[key], ja[key]);
  assert.equal(config.lazy.settings, `/i18n/ja/settings.json?v=${json.version}`);
  // The head's script adds to what is registered.
  const script = await catalogPart("ja", "base.js");
  assert.ok(script && script.type.startsWith("text/javascript"));
  const sandbox = { flowplanCatalogs: { ja: { kept: "yes" } } };
  runInNewContext(script.body, sandbox);
  assert.equal(sandbox.flowplanCatalogs.ja.kept, "yes");
  assert.equal(new Map(Object.entries(sandbox.flowplanCatalogs.ja)).get(parts.head.base.find((k) => ja[k])!), ja[parts.head.base.find((k) => ja[k])!]);
  for (const bad of ["nope.json", "settings.txt", "../x.json", "base"]) assert.equal(await catalogPart("ja", bad), null, bad);
  assert.equal(await catalogPart("de", "base.js"), null);
  assert.equal(await catalogPart("ja-xx", "base.js"), null);
});

test("translator calls through a property (tRef.current(de, en)) are not left out of the parts", async () => {
  // pnpm run i18n reads t(de, en) and friends by name only; a call through
  // a property finds no part and shows in English on a Japanese page.
  const { parse } = await import("@babel/parser");
  const { SOURCE_DIRS } = await import("../scripts/i18n-extract.mjs");
  const { readdirSync, statSync } = await import("node:fs");
  const { join, relative } = await import("node:path");
  const list = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === "node_modules" ? [] : list(path);
      return /\.tsx?$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
    });
  const literal = (node: { type: string } | undefined) => node?.type === "StringLiteral" || node?.type === "TemplateLiteral";
  const found: string[] = [];
  for (const file of (SOURCE_DIRS).flatMap((dir) => list(join(root, dir)))) {
    const source = readFileSync(file, "utf8");
    if (!/\.(current|translate|t|tr|ct)\s*\(/.test(source)) continue;
    const ast = parse(source, { sourceType: "module", plugins: ["typescript", ...(file.endsWith(".tsx") ? (["jsx"] as const) : [])] });
    const visit = <T>(node: T): void => {
      if (!(node instanceof Object)) return;
      const n = z.looseObject({ type: z.string().optional(), loc: z.looseObject({ start: z.looseObject({ line: z.number() }) }).optional(), callee: z.unknown().optional(), arguments: z.unknown().optional() }).parse(node);
      if (n.type === "CallExpression") {
        const callee = z.looseObject({ type: z.string(), property: z.looseObject({ type: z.string(), name: z.string().optional() }).optional() }).parse(n.callee);
        const args = z.array(z.looseObject({ type: z.string() })).parse(n.arguments);
        if (callee.type === "MemberExpression" && callee.property?.type === "Identifier" && ["current", "translate", "t", "tr", "ct"].includes(callee.property.name!) && literal(args[0]) && literal(args[1]))
          found.push(`${relative(root, file)}:${n.loc?.start.line}`);
      }
      for (const [key, value] of Object.entries(n)) if (key !== "loc" && !key.endsWith("Comments")) (Array.isArray(value) ? value : [value]).forEach(visit);
    };
    visit(ast.program);
  }
  assert.deepEqual(found, [], "call the translator through a local name: const t = tRef.current; t(de, en)");
  // The texts of the calls fixed so are in the parts their files await.
  const { parts } = generated();
  for (const [file, key] of [
    ["modules/ai/ui/ai-title-suggest.tsx", "The AI did not return a usable title. Please try again."],
    ["modules/study/ui/focus.tsx", "This deck is not available offline on this device."],
  ])
    assert.ok((parts.files[file] ?? []).some((name) => parts.lazy[name]?.includes(key)), `${file}: ${key}`);
});

test("a catalogue part whose answer stalls fails after the deadline instead of waiting for good", async () => {
  const { createServer } = await import("node:http");
  const { fetchPart } = await import("../modules/i18n/catalog-parts-client");
  // Headers first, then a body that never ends.
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.write('{"a":');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = tcpAddress(server.address());
  try {
    const started = Date.now();
    await assert.rejects(fetchPart(`http://127.0.0.1:${port}/i18n/ja/x.json`, { timeoutMs: 300, delays: [0, 10] }));
    assert.ok(Date.now() - started < 5000);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("a part asked for under another version answers 404 that nobody keeps", async () => {
  const { GET } = await import("../app/i18n/[locale]/[part]/route");
  const { catalogPart } = await import("../modules/i18n/catalog-parts-server");
  const found = (await catalogPart("ja", "settings.json"))!;
  const ask = (query: string) => GET(new Request(`http://x/i18n/ja/settings.json${query}`), { params: Promise.resolve({ locale: "ja", part: "settings.json" }) });
  const current = await ask(`?v=${found.version}`);
  assert.equal(current.status, 200);
  assert.match(current.headers.get("Cache-Control") ?? "", /immutable/);
  const old = await ask("?v=000000000000");
  assert.equal(old.status, 404);
  assert.equal(old.headers.get("Cache-Control"), "no-store");
  const plain = await ask("");
  assert.equal(plain.status, 200);
  assert.equal(plain.headers.get("Cache-Control"), "public, max-age=300");
});

test("the offline refresh takes the part addresses from the page it stores", async () => {
  const { catalogHead } = await import("../modules/i18n/catalog-parts-server");
  const { catalogPartAddresses } = await import("../modules/i18n/catalog-parts-client");
  const head = (await catalogHead("ja", "/"))!;
  const config = z.looseObject({ all: z.array(z.string()) }).parse(JSON.parse(head.config.replace(/^globalThis\.flowplanCatalogParts=/, "").replace(/;$/, "")));
  // Start's hydration data can contain another escaped copy of the config.
  const html = `<html><head><script nonce="n">${head.config}</script>${head.scripts.map((src) => `<script nonce="n" src="${src.replace(/&/g, "&amp;")}"></script>`).join("")}</head><body><script>window.routerData=${JSON.stringify(head.config)}</script></body></html>`;
  const addresses = catalogPartAddresses(html);
  assert.deepEqual(new Set(addresses), new Set([...head.scripts, ...config.all]));
  assert.ok(addresses.some((address) => address.startsWith("/i18n/ja/settings.json?v=")));
  assert.deepEqual(catalogPartAddresses("<html><head></head></html>"), []);
});
