import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  highlightTokens,
  isLanguageReady,
  loadLanguage,
  renderCode,
  renderCodeAsync,
  MAX_HIGHLIGHT_LENGTH,
} from "../lib/code-highlight";
import {
  canonicalLanguage,
  codeLanguages,
  fenceLanguage,
  languageLabel,
  searchLanguages,
  SHIKI_LANGUAGE_IDS,
} from "../lib/code-languages";
import { detectLanguage } from "../lib/code-detect";
import { markdownHtml, markdownToHtml } from "../lib/markdown-import";
import { htmlToMarkdown } from "../lib/markdown";
import { EditorState, type Plugin, type Transaction } from "@tiptap/pm/state";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { documentSchema } from "../lib/document-schema";
import { codeHighlightKey, codeHighlightPlugin, movedTokens } from "../lib/code-highlight-plugin";
import { codeLinesKey, codeLinesPlugin } from "../lib/code-lines-plugin";
import {
  htmlState,
  stateHtml,
  escaped,
} from "../lib/document-server";
import type { Identity } from "../lib/types";
const source =
  'const message = "<script>alert(1)</script>";\n  // /path @member\nconsole.log(message);\n';
const html = `<pre data-code-wrap="true"><code class="language-javascript">${escaped(source).replaceAll("&quot;", '"')}</code></pre>`;
function roundtrip(html: string) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  const result = stateHtml(doc);
  doc.destroy();
  return result;
}
test("every bundled Shiki language is offered by its full name, including the ones of issue #91", () => {
  const languages = codeLanguages();
  assert.ok(languages.length > 240, String(languages.length));
  assert.equal(languages[0].id, "plaintext");
  const names = new Set(languages.map((l) => l.name));
  for (const name of [
    "ABAP", "Angular HTML", "Angular TypeScript", "Apex", "Astro", "Svelte", "Vue", "JSX", "TSX",
    "Terraform", "TOML", "Typst", "Zig", "Prisma", "GDScript", "Mojo", "nushell", "Systemd Units",
    "SSH Config", "Git Commit Message", "Git Rebase Message", "Log file", "CSV", "TSV", "dotEnv",
    "MDX", "WGSL", "JavaScript", "C++", "C#", "Python",
  ])
    assert.ok(names.has(name), name);
  assert.equal(languageLabel("cpp"), "C++");
  assert.equal(languageLabel("angular-ts"), "Angular TypeScript");
  assert.equal(languageLabel("js"), "JavaScript");
  assert.equal(languageLabel(null), "Klartext");
  assert.equal(languageLabel("text"), "Klartext");
  assert.equal(languageLabel("custom"), "custom");
});

test("older highlight.js ids and aliases map to Shiki's ids; unknown languages stay", () => {
  const cases: Record<string, string> = {
    js: "javascript", ts: "typescript", py: "python", sh: "shellscript", bash: "shellscript",
    yml: "yaml", cpp: "cpp", csharp: "csharp", cs: "csharp", plaintext: "plaintext", text: "plaintext",
    txt: "plaintext", golang: "go", rs: "rust", tf: "terraform", dos: "bat", vbnet: "vb",
    objectivec: "objective-c", xhtml: "html", svg: "xml", x86asm: "asm", delphi: "pascal",
    django: "jinja", pgsql: "sql", JS: "javascript", " Python ": "python", fortran: "fortran-free-form",
  };
  for (const [legacy, id] of Object.entries(cases)) {
    assert.equal(canonicalLanguage(legacy), id, legacy);
    assert.ok(id === "plaintext" || SHIKI_LANGUAGE_IDS.has(id), id);
  }
  assert.equal(canonicalLanguage(""), "");
  assert.equal(fenceLanguage("custom-lang"), "custom-lang");
  assert.equal(fenceLanguage("Py"), "python");
});

test("the picker search matches names, ids, aliases and file extensions", () => {
  const first = (query: string) => searchLanguages(query)[0]?.id;
  assert.equal(first("ts"), "typescript");
  assert.equal(first("py"), "python");
  assert.equal(first("yml"), "yaml");
  assert.equal(first("tf"), "terraform");
  assert.equal(first(".rs"), "rust");
  assert.equal(first("c++"), "cpp");
  assert.equal(first("javascript"), "javascript");
  assert.equal(first("Angular Type"), "angular-ts");
  assert.equal(first("klartext"), "plaintext");
  assert.equal(first("txt"), "plaintext");
  assert.ok(searchLanguages("script").some((l) => l.id === "typescript"));
  assert.deepEqual(searchLanguages("zzzz-nothing"), []);
  assert.equal(searchLanguages("").length, codeLanguages().length);
});

test("syntax rendering loads grammars on demand, escapes executable text and falls back for unknown or long blocks", async () => {
  assert.equal(isLanguageReady("javascript"), false);
  // Not loaded yet: plain, escaped text and no ranges.
  assert.equal(highlightTokens("javascript", source), null);
  assert.equal(renderCode(source, "javascript"), escaped(source));
  for (const language of ["javascript", "js", "typescript", "python", "rust", "sql", "xml", "bash", "terraform", "svelte", "vue", "tsx"]) {
    const output = await renderCodeAsync(source, language);
    assert.doesNotMatch(output, /<script|<img/i);
    assert.equal(output.replace(/<\/?span[^>]*>/g, ""), escaped(source), language);
  }
  assert.equal(isLanguageReady("js"), true);
  // Loaded: synchronous from now on.
  assert.match(renderCode(source, "javascript"), /<span class="tok-keyword">const<\/span>/);
  assert.match(renderCode(source, "javascript"), /class="tok-comment[^"]*"/);
  assert.match(renderCode(source, "javascript"), /class="tok-string[^"]*"/);
  assert.deepEqual(highlightTokens("unknown-language", source), []);
  assert.equal(await renderCodeAsync(source, "unknown-language"), escaped(source));
  assert.equal(await loadLanguage("plaintext"), false);
  const long = "x".repeat(MAX_HIGHLIGHT_LENGTH + 1);
  assert.equal(renderCode(long, "javascript"), long);
  assert.equal(
    renderCode('<img src=x onerror="alert(1)">', null),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;",
  );
});

test("editor decorations: plain text while a grammar loads, highlighted after, never stored in the document", async () => {
  const schema = documentSchema();
  const code = (language: string, text: string) => schema.nodes.codeBlock.create({ language }, schema.text(text));
  const doc = schema.nodes.doc.create(null, [code("go", "package main\nfunc main() {}\n"), schema.nodes.paragraph.create(null, schema.text("x"))]);
  const plugin = codeHighlightPlugin();
  let state = EditorState.create({ doc, plugins: [plugin] });
  assert.equal(codeHighlightKey.getState(state)!.find().length, 0);
  await loadLanguage("go");
  state = state.apply(state.tr.setMeta(codeHighlightKey, "refresh"));
  const found = codeHighlightKey.getState(state)!.find();
  assert.ok(found.length > 0);
  assert.equal(doc.textBetween(found[0].from, found[0].to), "package");
  // Typing in the paragraph moves the decorations along; the document has no classes.
  state = state.apply(state.tr.insertText("y", state.doc.content.size - 1));
  assert.equal(state.doc.textBetween(codeHighlightKey.getState(state)!.find()[0].from, codeHighlightKey.getState(state)!.find()[0].to), "package");
  assert.equal(JSON.stringify(state.doc.toJSON()).includes("tok-"), false);
});

// An editor view reduced to what a plugin sees of it.
function openEditor(doc: PMNode, plugin: Plugin) {
  const view = {
    state: EditorState.create({ doc, plugins: [plugin] }),
    composing: false,
    isDestroyed: false,
    dispatch(tr: Transaction) {
      const before = view.state;
      view.state = view.state.apply(tr);
      handle?.update?.(view as unknown as EditorView, before);
    },
  };
  const handle = plugin.spec.view?.(view as unknown as EditorView);
  return view;
}
const { nodes, text } = ((schema) => ({ nodes: schema.nodes, text: (value: string) => schema.text(value) }))(documentSchema());
const codeDoc = (...children: PMNode[]) => nodes.doc.create(null, children);
const goBlock = (code: string) => nodes.codeBlock.create({ language: "go" }, text(code));
const line = (words: string) => nodes.paragraph.create(null, text(words));
// As a change of somebody else arrives: the whole document at once, with the
// same objects for the blocks nobody touched.
const fromOthers = (state: EditorState, ...children: PMNode[]) => state.tr.replace(0, state.doc.content.size, new Slice(Fragment.from(children), 0, 0));

test("colours move along with the text around a change", () => {
  const tokens = [
    { from: 0, to: 3, className: "a" },
    { from: 4, to: 8, className: "b" },
    { from: 9, to: 12, className: "c" },
  ];
  const texts = (text: string, moved: typeof tokens) => moved.map((t) => `${t.className}:${text.slice(t.from, t.to)}`);
  const from = "let name = 1;";
  for (const [to, expected] of [
    ["let name = 1;", ["a:let", "b:name", "c:= 1"]],
    ["let naXme = 1;", ["a:let", "b:naXme", "c:= 1"]],
    ["Xlet name = 1;", ["a:let", "b:name", "c:= 1"]],
    ["let = 1;", ["a:let", "c:= 1"]],
    ["let n", ["a:let", "b:n"]],
    ["", []],
    ["let na\nme = 1;", ["a:let", "b:na\nme", "c:= 1"]],
  ] as const)
    assert.deepEqual(texts(to, movedTokens(tokens, from, to)), expected, to);
});

test("typing in a long code block does not wait for its colours: they follow after a short rest", async (t) => {
  await loadLanguage("go");
  const plugin = codeHighlightPlugin();
  // Every reading of the block takes `cost` milliseconds.
  let clock = 0,
    cost = 20,
    readings = 0;
  t.mock.method(performance, "now", () => {
    readings++;
    return (clock += cost);
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const passes = () => readings / 2;
  const view = openEditor(codeDoc(goBlock("package main\nfunc main() {}\n"), line("x")), plugin);
  const words = () => codeHighlightKey.getState(view.state)!.find().map((d) => view.state.doc.textBetween(d.from, d.to));
  const first = words();
  assert.equal(first[0], "package");
  assert.equal(passes(), 1);
  // Three letters: no reading, the colours stay with their words.
  for (const letter of "abc") view.dispatch(view.state.tr.insertText(letter, 1));
  assert.deepEqual(words(), first);
  // A key pressed while waiting starts the rest again, one elsewhere does not.
  t.mock.timers.tick(100);
  view.dispatch(view.state.tr.insertText("d", 1));
  t.mock.timers.tick(100);
  view.dispatch(view.state.tr.insertText("y", view.state.doc.content.size - 1));
  assert.equal(passes(), 1);
  t.mock.timers.tick(50);
  assert.equal(passes(), 2);
  assert.equal(view.state.doc.firstChild!.textContent, "dcbapackage main\nfunc main() {}\n");
  assert.ok(!words().includes("package"), "no longer a keyword");
  t.mock.timers.tick(1000);
  assert.equal(passes(), 2, "nothing left to renew");
  // Never while an input method composes.
  view.composing = true;
  view.dispatch(view.state.tr.insertText("e", 1));
  t.mock.timers.tick(1000);
  assert.equal(passes(), 2);
  view.composing = false;
  t.mock.timers.tick(150);
  assert.equal(passes(), 3);
  // Another language is a choice, not typing: shown at once.
  view.dispatch(view.state.tr.setNodeMarkup(0, undefined, { ...view.state.doc.firstChild!.attrs, language: "plaintext" }));
  assert.deepEqual(words(), []);
  view.dispatch(view.state.tr.setNodeMarkup(0, undefined, { ...view.state.doc.firstChild!.attrs, language: "go" }));
  // A block that is read quickly keeps its colours with every key.
  cost = 0;
  view.dispatch(view.state.tr.setMeta(codeHighlightKey, "refresh"));
  view.dispatch(view.state.tr.insertText("f", 1));
  t.mock.timers.tick(150);
  const before = passes();
  view.dispatch(view.state.tr.delete(1, 7));
  assert.equal(passes(), before + 1);
  assert.deepEqual(words(), first);
});

test("what somebody else writes keeps the colours and the line numbers of the code", async (t) => {
  await loadLanguage("go");
  const code = goBlock("package main\nfunc main() {}\n");
  const colours = openEditor(codeDoc(code, line("x")), codeHighlightPlugin());
  const shown = () => codeHighlightKey.getState(colours.state)!.find().map((d) => colours.state.doc.textBetween(d.from, d.to));
  const first = shown();
  assert.ok(first.length);
  colours.dispatch(fromOthers(colours.state, line("before"), code, line("xy")));
  assert.deepEqual(shown(), first);
  // In the block itself, while it waits for a rest.
  t.mock.method(performance, "now", ((clock) => () => (clock += 20))(0));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = openEditor(codeDoc(goBlock("package main\n")), codeHighlightPlugin());
  slow.dispatch(fromOthers(slow.state, goBlock("package main\n\n// more\n")));
  const words = () => codeHighlightKey.getState(slow.state)!.find().map((d) => slow.state.doc.textBetween(d.from, d.to));
  assert.deepEqual(words(), ["package", "main"]);
  t.mock.timers.tick(150);
  assert.ok(words().includes("// more"));

  const numbers = openEditor(codeDoc(code, line("x")), codeLinesPlugin("codeBlock", () => true));
  const lines = () => codeLinesKey.getState(numbers.state)!.find().map((d) => d.from);
  const at = lines();
  assert.equal(at.length, 3);
  numbers.dispatch(fromOthers(numbers.state, line("before"), code, line("xy")));
  assert.deepEqual(lines(), at.map((pos) => pos + line("before").nodeSize));
});

test("pasted code gets a language suggestion only when it is clear", () => {
  assert.equal(detectLanguage('def greet(name):\n    print(f"Hello {name}")\n\nif __name__ == "__main__":\n    greet("x")'), "python");
  assert.equal(detectLanguage('{"name": "flowplan", "version": 1}'), "json");
  assert.equal(detectLanguage("const x = 1;\nconsole.log(x);\nfunction f() { return x === 1; }"), "javascript");
  assert.equal(detectLanguage("interface User { name: string; age: number }\nconst u: User = { name: 'a', age: 1 };\nconsole.log(u);"), "typescript");
  assert.equal(detectLanguage("SELECT id, name FROM users WHERE age > 21 ORDER BY name;"), "sql");
  assert.equal(detectLanguage("#!/bin/bash\nset -e\necho $HOME"), "shellscript");
  assert.equal(detectLanguage('package main\n\nimport "fmt"\n\nfunc main() {\n  x := 1\n  fmt.Println(x)\n}'), "go");
  assert.equal(detectLanguage("fn main() {\n    let mut v = vec![1, 2];\n    println!(\"{:?}\", v);\n}"), "rust");
  assert.equal(detectLanguage("#include <iostream>\nint main() { std::cout << 1; }"), "cpp");
  assert.equal(detectLanguage("<!DOCTYPE html>\n<html><body><p>Hi</p></body></html>"), "html");
  assert.equal(detectLanguage("FROM node:22\nRUN npm ci\nCOPY . .\nCMD [\"node\", \"app.js\"]"), "dockerfile");
  // Prose and very short text: no suggestion.
  assert.equal(detectLanguage("Hello, this is just a sentence about our meeting tomorrow."), null);
  assert.equal(detectLanguage("x = 1"), null);
});

test("Markdown round trip: fences with older ids import and export as Shiki ids, unknown ones unchanged", () => {
  const context = { url: (url: string) => url, linked: () => null };
  const imported = markdownToHtml("```js\nconst a = 1;\n```\n\n```py\nprint(1)\n```\n\n```tf\nresource \"x\" \"y\" {}\n```\n\n```custom\nraw\n```\n\n```\nplain\n```");
  assert.match(imported, /class="language-javascript"/);
  assert.match(imported, /class="language-python"/);
  assert.match(imported, /class="language-terraform"/);
  assert.match(imported, /class="language-custom"/);
  const markdown = htmlToMarkdown(imported, context);
  assert.match(markdown, /```javascript\nconst a = 1;\n```/);
  assert.match(markdown, /```python\nprint\(1\)\n```/);
  assert.match(markdown, /```terraform\n/);
  assert.match(markdown, /```custom\nraw\n```/);
  // Stored blocks with an older id export with Shiki's id.
  assert.match(htmlToMarkdown('<pre><code class="language-sh">ls</code></pre>', context), /```shellscript\nls\n```/);
  assert.equal(markdownToHtml(markdown), markdownToHtml(htmlToMarkdown(markdownToHtml(markdown), context)));
});

test("canonical code preserves whitespace, language and wrap without saving highlight spans or toolbar text", () => {
  const result = roundtrip(html);
  assert.equal(result, html);
  assert.equal(roundtrip(result), result);
  assert.doesNotMatch(result, /tok-|Kopieren|Code-Sprache/);
  assert.equal(
    roundtrip(
      '<pre><code class="language-custom">  raw\n\tcode\n</code></pre>',
    ),
    '<pre><code class="language-custom">  raw\n\tcode\n</code></pre>',
  );
  assert.equal(
    roundtrip("<pre><code>  plain\n</code></pre>"),
    '<pre><code class="language-plaintext">  plain\n</code></pre>',
  );
});
test("Markdown fenced imports preserve language, tabs and literal fences, including unclosed and tilde blocks", () => {
  const result = markdownHtml("```javascript\n" + source + "```");
  assert.match(result, /class="language-javascript"/);
  assert.match(result, /  \/\/ \/path @member/);
  assert.doesNotMatch(result, /<script/i);
  assert.equal(
    markdownHtml('~~~python\n\tprint("x")\n~~~'),
    '<pre><code class="language-python">\tprint("x")\n</code></pre>',
  );
  assert.equal(
    markdownHtml("````js\n```\n````"),
    '<pre><code class="language-javascript">```\n</code></pre>',
  );
  assert.equal(
    markdownHtml("```rust\nlet x = 2;"),
    '<pre><code class="language-rust">let x = 2;\n</code></pre>',
  );
});
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-code-"));
const { run, id, one } = await import("../lib/db");
const { command, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { exportArchive, importArchive } = await import("../lib/archive");
const { sharedContent, mutateSharedContent } =
  await import("../lib/shared-content");
const { replaceRowDocument } = await import("../lib/row-documents");
const uid = id();
await run(
  "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
  uid,
  uid,
  "Code owner",
  "code@test.invalid",
);
const owner: Identity = {
  id: uid,
  name: "Code owner",
  email: "code@test.invalid",
  groups: [],
  isAdmin: false,
  disabled: 0,
  created_at: "",
};
const wid = await createWorkspace(uid, "Code blocks"),
  boot = await bootstrap(owner, wid);
const act = async (body: Record<string, unknown>): Promise<any> => await command(owner, body);
const create = async (kind = "document", extra = {}) =>
  (await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: boot.spaces[0].id,
    title: "Code fixture",
    kind,
    ...extra,
  })).id as string;
test("code and display preferences survive page/record copies, templates, ZIP and snapshots; guest edits retain permissions and literal code", async () => {
  const host = await create();
  await run(
    "UPDATE documents SET html=?,state=? WHERE page_id=?",
    html,
    htmlState(html),
    host,
  );
  const check = async (p: string) =>
    assert.equal(((await pageData(owner, p)) as any).html, html);
  await check((await act({ action: "page.duplicate", pageId: host })).id);
  const template = (await act({
    action: "template.save",
    pageId: host,
    name: "Code template",
  })).id;
  await check(await create("document", { templateId: template }));
  await act({ action: "page.snapshot", pageId: host });
  const database = await create("database"),
    row = (await act({
      action: "row.create",
      pageId: database,
      cells: { title: "Code record" },
    })).id;
  await replaceRowDocument(row, html, uid);
  const copied = (await pageData(
    owner,
    (await act({ action: "page.duplicate", pageId: database })).id,
  )) as any;
  assert.equal(copied.rows[0].preview.html, html);
  const destination = await createWorkspace(uid, "Restore code"),
    restored = await importArchive(
      owner,
      destination,
      await exportArchive(owner, wid),
    );
  await check(restored.pageIds[host]);
  const snapshot = (await one<{ id: string }>(
    "SELECT id FROM snapshots WHERE page_id=?",
    restored.pageIds[host],
  ))!.id;
  await run(
    "UPDATE documents SET html=?,state=? WHERE page_id=?",
    "<p>Changed</p>",
    htmlState("<p>Changed</p>"),
    restored.pageIds[host],
  );
  await act({
    action: "snapshot.restore",
    pageId: restored.pageIds[host],
    snapshotId: snapshot,
  });
  await check(restored.pageIds[host]);
  const token = (await act({
    action: "share.create",
    pageId: host,
    role: "editor",
    name: "Edit code",
  })).token;
  const read = (await act({
    action: "share.create",
    pageId: host,
    role: "viewer",
    name: "Read code",
  })).token;
  const data = await sharedContent(token),
    change = {
      action: "save",
      pageId: host,
      version: data.version,
      title: data.title,
      html: html.replace("language-javascript", "language-typescript"),
    };
  await assert.rejects(async () => await mutateSharedContent(read, change), /erlaubt/);
  await mutateSharedContent(token, change);
  assert.match((await sharedContent(read)).html, /language-typescript/);
  assert.match((await sharedContent(read)).html, /data-code-wrap="true"/);
  assert.doesNotMatch((await sharedContent(read)).html, /<script/i);
});
const colouredAlone = (line: string, tokens: { from: number; to: number }[], word: string) => tokens.some((token) => line.slice(token.from, token.to).includes(word) && token.from > 0);
test("the first code of a language is coloured to the end of its line, also when its grammar takes long to compile", async (t) => {
  await loadLanguage("ruby");
  // The first looks at the clock are 300 ms apart (compiling), the rest none.
  let now = Date.now(),
    slow = 5;
  t.mock.method(Date, "now", () => (now += slow-- > 0 ? 300 : 0));
  const line = 'def hello(name) puts "hi" end';
  const tokens = highlightTokens("ruby", line)!;
  assert.equal(line.slice(tokens[0].from, tokens[0].to), "def");
  assert.ok(colouredAlone(line, tokens, '"hi"'), JSON.stringify(tokens));
});

test("a line that stays slow still ends: the first code of a language has a limit too", async (t) => {
  await loadLanguage("php");
  // Every look at the clock is 300 ms later, for ever.
  let now = Date.now(),
    looks = 0;
  t.mock.method(Date, "now", () => (looks++, (now += 300)));
  const line = `<?php function hello($name) { return "hi"; } ${"$a = 1; ".repeat(300)}`;
  const tokens = highlightTokens("php", line)!;
  // Given up within the line, after a few looks – not read to its end.
  assert.ok(looks < 30, `${looks} looks at the clock`);
  assert.ok(!colouredAlone(line, tokens, '"hi"'), JSON.stringify(tokens));
});

test("a very long line stays without colours, so that no text can freeze the page; the lines around it and long JSON keep theirs", async () => {
  await Promise.all(["markdown", "javascript", "json", "kdl"].map(loadLanguage));
  const slow = "*_a ".repeat(12_000);
  const text = `# One\n${slow}\n# Two`;
  const start = performance.now();
  const tokens = highlightTokens("markdown", text)!;
  // Took 40 seconds; plenty of room for a busy computer.
  assert.ok(performance.now() - start < 5000);
  const coloured = (from: number, to: number) => tokens.some((token) => token.from < to && token.to > from);
  assert.ok(coloured(0, 5) && coloured(text.length - 5, text.length));
  assert.ok(!coloured(6, 6 + slow.length));
  // Shown whole.
  assert.ok(renderCode(text, "markdown").includes(slow));
  const of = (language: string, piece: string, length: number) => highlightTokens(language, piece.repeat(Math.ceil(length / piece.length)).slice(0, length))!.length;
  assert.ok(of("javascript", "var a=1;", 3000) > 0);
  assert.equal(of("javascript", "var a=1;", 3001), 0);
  assert.ok(of("kdl", 'a "b" ', 1000) > 0);
  assert.equal(of("kdl", 'a "b" ', 1001), 0);
  assert.ok(of("json", '{"a":1},', 40_000) > 0);
});
