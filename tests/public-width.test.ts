// Normal or full width for readers of published pages (#2084,
// lib/public-width.ts): what is kept, and the script that applies it before
// the page is painted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hasReadingWidth, keptWidth, publicWidthKey, publicWidthOf, publicWidthScript } from "../lib/public-width";

test("only a choice other than the owner's is kept", () => {
  assert.equal(keptWidth(true, false), "wide");
  assert.equal(keptWidth(false, true), "normal");
  assert.equal(keptWidth(true, true), null);
  assert.equal(keptWidth(false, false), null);
  assert.equal(publicWidthOf("wide"), "wide");
  for (const value of [null, "", "WIDE", "full"]) assert.equal(publicWidthOf(value), null);
});

test("pages without a reading width have no choice", () => {
  for (const kind of ["document", "folder", "journal"]) assert.equal(hasReadingWidth(kind), true, kind);
  for (const kind of ["database", "whiteboard", "notebook"]) assert.equal(hasReadingWidth(kind), false, kind);
});

// The classes of <main> after the script ran.
function after(stored: Record<string, string> | "blocked", own: boolean, id = "page-1") {
  const classes = new Set(["public-page", ...(own ? ["public-wide"] : [])]);
  const main = { classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) } };
  vm.runInNewContext(publicWidthScript(id), {
    document: { currentScript: { parentElement: main } },
    localStorage: {
      getItem: (key: string) => {
        if (stored === "blocked") throw new Error("SecurityError");
        return stored[key] ?? null;
      },
    },
  });
  return classes.has("public-wide");
}

test("the script puts the reader's width on the page, else the owner's stays", () => {
  const key = publicWidthKey("page-1");
  assert.equal(after({}, false), false);
  assert.equal(after({}, true), true);
  assert.equal(after({ [key]: "wide" }, false), true);
  assert.equal(after({ [key]: "normal" }, true), false);
  assert.equal(after({ [key]: "<script>" }, true), true, "anything else counts as no choice");
  assert.equal(after({ [publicWidthKey("other")]: "wide" }, false), false, "another publication's choice");
  assert.equal(after("blocked", true), true, "storage switched off");
  assert.ok(!publicWidthScript("</script><b>").includes("</"), "an id never ends the script");
});

test("published pages and records run it with the page's nonce, first in <main>", () => {
  for (const path of ["components/public-page.tsx", "components/public-record.tsx"]) {
    const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    const script = source.indexOf("<script nonce={(await headers()).get(\"x-nonce\")");
    assert.ok(script > 0, path);
    assert.ok(script < source.indexOf("<WorkspaceThemeStyle", script), path);
    assert.match(source, /<PublicWidthToggle /, path);
  }
});
