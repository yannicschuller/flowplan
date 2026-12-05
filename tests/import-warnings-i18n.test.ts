// Every note an importer adds to the preview (`warnings.add/push`,
// `ctx.warn`) is written in German and must have an English translation in
// lib/i18n-errors.ts; otherwise it shows in German in an English interface
// (#906). Template values are replaced with a sample.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { englishMessage } from "../lib/i18n-errors";

const dir = join(import.meta.dirname, "..", "lib", "importers");
const call = /(?:warnings\.(?:add|push)|\bwarn)\(\s*(["`])((?:\\.|(?!\1).)*)\1/g;

test("importer notes have an English translation", () => {
  const missing: string[] = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".ts"))) {
    for (const [, quote, text] of readFileSync(join(dir, file), "utf8").matchAll(call)) {
      const sample =
        quote === "`"
          ? text.replace(/\$\{([^}]*)\}/g, (_, expr: string) => /\?\s*"([^"]*)"/.exec(expr)?.[1] ?? "12")
          : text;
      if (englishMessage(sample) === sample) missing.push(`${file}: ${text}`);
    }
  }
  assert.deepEqual(missing, []);
});
