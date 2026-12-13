// Feed upstream paths and hunks to the real classifier. The fork can run these
// checks in a shallow clone without the upstream branch or any Next packages.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { analyzeFile, forkPathOf, parseFiles, render } from "../.claude/skills/sync-upstream/port-list.mjs";
import { redirectPackages } from "../.claude/skills/sync-upstream/redirect-imports.mjs";

const config = (name: string) => JSON.parse(readFileSync(`.claude/skills/sync-upstream/${name}.json`, "utf8"));
const assigned = config("modules");
const { redirects, packages } = config("redirects");
const { rewrites } = config("rewrites");

function added(file: string) {
  const { path: forkFile } = forkPathOf(file, assigned);
  assert.ok(forkFile, file);
  return analyzeFile({ file, forkFile, status: "A", hunks: [], fork: { names: () => null }, redirects, rewrites });
}

test("new Next entries appear in the manual port list even without parsed hunks", () => {
  for (const [file, destination] of [
    ["app/foo/[file]/route.ts", "src/server/resources.ts"],
    ["app/.well-known/security.txt/route.ts", "src/server/resources.ts"],
    ["app/icon.tsx", "src/server/resources.ts"],
    ["app/blog/opengraph-image.tsx", "src/server/resources.ts"],
    ["app/blog/apple-icon2.png", "src/server/resources.ts"],
    ["app/blog/sitemap.ts", "src/server/resources.ts"],
    ["app/manifest.webmanifest", "src/server/resources.ts"],
    ["app/share/[token]/layout.tsx", "src/routes/"],
    ["app/(public)/[...slug]/page.jsx", "src/routes/"],
    ["app/foo/loading.tsx", "src/routes/"],
    ["app/api/new/route.ts", "app/api/[...path]/route.ts"],
  ]) {
    const items = added(file);
    assert.equal(items.length, 1, file);
    assert.equal(items[0].category, "rewritten", file);
    assert.ok(items[0].to.includes(destination), file);
    assert.ok(items[0].note, file);
    const output = render({ from: "base", to: "tip", commits: 1, counts: { rewritten: 1 }, items }, { skipAuto: true });
    assert.ok(output.includes(file) && output.includes(destination), file);
  }
});

test("new entries retain recorded destinations", () => {
  assert.equal(added("app/login/page.tsx")[0].to, "src/routes/login.tsx, src/server/auth-pages.ts");
  const file = "app/foo/route.ts";
  const implementation = "src/server/foo.ts";
  const [item] = analyzeFile({
    file, forkFile: file, status: "A", hunks: [], fork: { names: () => null },
    redirects: [{ from: file, names: ["GET"], to: "src/server/index.ts", implementation }],
  });
  assert.equal(item.category, "moved");
  assert.equal(item.to, implementation);
});

test("new API handlers and ordinary files still merge automatically", () => {
  for (const file of ["app/api/foo/handler.ts", "app/foo/route.test.ts", "app/_internal/page.tsx", "app/page-icon.tsx", "lib/db.ts"]) {
    assert.equal(added(file)[0].category, "auto", file);
  }
});

function classify(file: string, text: string) {
  const { path: forkFile } = forkPathOf(file, assigned);
  assert.ok(forkFile, file);
  const inputs = [{ id: "upstream", file, text }];
  if (existsSync(forkFile)) inputs.push({ id: forkFile, file: forkFile, text: readFileSync(forkFile, "utf8") });
  const parsed = parseFiles(inputs);
  const decls = parsed.get("upstream");
  const fork = {
    names: (id: string) => parsed.has(id) ? new Set<string>(parsed.get(id).flatMap((d: { names: string[] }) => d.names)) : null,
  };
  const hunks = text.split("\n").map((line, i) => ({
    oldStart: i + 1, newStart: i + 1, oldCount: 1, newCount: 1, text: `@@\n-${line}\n+${line} // changed`,
  }));
  const items = analyzeFile({ file, forkFile, status: "M", baseDecls: decls, tipDecls: decls, hunks, fork, redirects, rewrites });
  return items.map(({ declaration, category, to }: { declaration: string; category: string; to?: string }) => [declaration, category, to]);
}

test("worker bootstrap declarations and loose statements follow the moved upstream path", () => {
  const destination = "modules/api/workers/job-worker.ts, modules/platform/http-context.ts";
  assert.deepEqual(classify("lib/workers/job-worker-globals.ts", [
    "const holder = globalThis as { AsyncLocalStorage?: typeof AsyncLocalStorage };",
    "holder.AsyncLocalStorage ??= AsyncLocalStorage;",
  ].join("\n")), [
    ["holder", "rewritten", destination],
    ["(module scope)", "rewritten", destination],
  ]);
});

test("ambient type references from next-env reach the Vite declaration file", () => {
  assert.deepEqual(classify("next-env.d.ts", '/// <reference types="next" />'), [
    ["(module scope)", "rewritten", "src/vite-env.d.ts"],
  ]);
});

test("only the removed route options move to the host for an otherwise unchanged handler", () => {
  assert.deepEqual(classify("app/api/admin/directory/handler.ts", [
    'export const runtime = "nodejs";',
    'export const dynamic = "force-dynamic";',
    "async function admin() {}",
  ].join("\n")), [
    ["runtime", "rewritten", "app/http-entry.ts, scripts/start-server.mjs"],
    ["dynamic", "rewritten", "app/http-entry.ts, scripts/start-server.mjs"],
    ["admin", "auto", undefined],
  ]);
});

test("a removed Query cache and a retained constant have different port destinations", () => {
  assert.deepEqual(classify("components/ai-quota.tsx", "const TTL = 60_000;\nconst listeners = new Set<() => void>();"), [
    ["TTL", "auto", undefined],
    ["listeners", "rewritten", "modules/admin/ui/ai-quota.tsx"],
  ]);
});

test("new upstream callers use the compatible Next import replacements", () => {
  const source = 'import dynamic from "next/dynamic";\nimport { cookies, headers } from "next/headers";\nimport { NextResponse } from "next/server";';
  const { text, notes } = redirectPackages("app/example.ts", source, packages);
  assert.equal(text, 'import dynamic from "@/modules/ui/ui/lazy-view";\nimport { cookies, headers } from "@/modules/platform/http-context";\nimport { NextResponse } from "next/server";');
  assert.equal(notes.length, 2);
});

test("imports in the deleted layout and the former report search helper reach their Start implementations", () => {
  assert.deepEqual(classify("app/layout.tsx", 'import "./globals.css";'), [
    ["(module scope)", "rewritten", "src/routes/__root.tsx, src/server/document.ts"],
  ]);
  assert.deepEqual(classify("app/report/page.tsx", "const one = (value: unknown) => (typeof value === 'string' ? value : undefined);"), [
    ["one", "rewritten", "src/server/report.ts"],
  ]);
});

test("meeting recorder edits follow the split before looking up the Query rewrite", () => {
  assert.deepEqual(classify("lib/meeting-recorder.ts", 'export const getJson = <T>(url: string) => call<T>(url, { cache: "no-store" });'), [
    ["getJson", "rewritten", "modules/meetings/meeting-fetch.ts"],
  ]);
});
