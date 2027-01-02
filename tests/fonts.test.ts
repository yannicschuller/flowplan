// The app's typefaces are part of its bundled styles and are kept by the
// browser for good: no request for them holds up a start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import config from "../next.config";

// Name and content of every font file (the start of its SHA-256).
const FONTS: Record<string, string> = {
  "caveat-latin-400-normal.woff2": "d0b7b931b8",
  "caveat-latin-ext-400-normal.woff2": "b887f25617",
  "instrument-sans-latin-ext-standard-italic.woff2": "d8165a8b1a",
  "instrument-sans-latin-ext-standard-normal.woff2": "f21fc6486d",
  "instrument-sans-latin-standard-italic.woff2": "9519d501bf",
  "instrument-sans-latin-standard-normal.woff2": "8b74e9bc6e",
  "instrument-serif-latin-400-italic.woff2": "5a51946dff",
  "instrument-serif-latin-400-normal.woff2": "5eb09b5ac0",
  "instrument-serif-latin-ext-400-italic.woff2": "d001482125",
  "instrument-serif-latin-ext-400-normal.woff2": "290e6267dd",
  "jetbrains-mono-latin-ext-wght-italic.woff2": "60652c7838",
  "jetbrains-mono-latin-ext-wght-normal.woff2": "79bfdab9ba",
  "jetbrains-mono-latin-wght-italic.woff2": "a8afa085e9",
  "jetbrains-mono-latin-wght-normal.woff2": "18be452724",
  "patrick-hand-latin-400-normal.woff2": "ac5bc9033b",
  "patrick-hand-latin-ext-400-normal.woff2": "c16846bad9",
  "theme/atkinson-hyperlegible-next-latin-ext-wght-italic.woff2": "c0c8da5691",
  "theme/atkinson-hyperlegible-next-latin-ext-wght-normal.woff2": "7dae0c6c66",
  "theme/atkinson-hyperlegible-next-latin-wght-italic.woff2": "4a5037bfaf",
  "theme/atkinson-hyperlegible-next-latin-wght-normal.woff2": "18b2a1a39a",
  "theme/eb-garamond-latin-ext-wght-italic.woff2": "fa866520f8",
  "theme/eb-garamond-latin-ext-wght-normal.woff2": "f8d3fa06e2",
  "theme/eb-garamond-latin-wght-italic.woff2": "c664773f7e",
  "theme/eb-garamond-latin-wght-normal.woff2": "8860338416",
  "theme/fira-code-latin-ext-wght-normal.woff2": "801677342d",
  "theme/fira-code-latin-wght-normal.woff2": "771bf4b79a",
  "theme/ibm-plex-mono-latin-400-italic.woff2": "0840095faa",
  "theme/ibm-plex-mono-latin-400-normal.woff2": "08949f728d",
  "theme/ibm-plex-mono-latin-500-normal.woff2": "01d2854474",
  "theme/ibm-plex-mono-latin-600-normal.woff2": "0d1f0b8d07",
  "theme/ibm-plex-mono-latin-700-normal.woff2": "4f84d86cfd",
  "theme/ibm-plex-mono-latin-ext-400-italic.woff2": "1b07eee6df",
  "theme/ibm-plex-mono-latin-ext-400-normal.woff2": "6bc0f226a5",
  "theme/ibm-plex-mono-latin-ext-500-normal.woff2": "6bb06407c9",
  "theme/ibm-plex-mono-latin-ext-600-normal.woff2": "32057cf50d",
  "theme/ibm-plex-mono-latin-ext-700-normal.woff2": "5b9b81f54d",
  "theme/ibm-plex-sans-latin-ext-wght-italic.woff2": "bf44b77cc7",
  "theme/ibm-plex-sans-latin-ext-wght-normal.woff2": "d160e20920",
  "theme/ibm-plex-sans-latin-wght-italic.woff2": "4363757d26",
  "theme/ibm-plex-sans-latin-wght-normal.woff2": "e2291e842c",
  "theme/inter-latin-ext-wght-italic.woff2": "71254244cc",
  "theme/inter-latin-ext-wght-normal.woff2": "34b9c504ca",
  "theme/inter-latin-wght-italic.woff2": "7291b5970d",
  "theme/inter-latin-wght-normal.woff2": "3100e775e8",
  "theme/lexend-latin-ext-wght-normal.woff2": "b5d815d420",
  "theme/lexend-latin-wght-normal.woff2": "b7e7538f59",
  "theme/literata-latin-ext-wght-italic.woff2": "ba0e6a12e2",
  "theme/literata-latin-ext-wght-normal.woff2": "46792f7cd1",
  "theme/literata-latin-wght-italic.woff2": "ab198d6616",
  "theme/literata-latin-wght-normal.woff2": "9adbeac5b1",
  "theme/lora-latin-ext-wght-italic.woff2": "45f989df83",
  "theme/lora-latin-ext-wght-normal.woff2": "2a2d9c22c9",
  "theme/lora-latin-wght-italic.woff2": "d824d807d4",
  "theme/lora-latin-wght-normal.woff2": "ddb8c66035",
  "theme/merriweather-latin-ext-wght-italic.woff2": "f11472cb2b",
  "theme/merriweather-latin-ext-wght-normal.woff2": "8ca0880997",
  "theme/merriweather-latin-wght-italic.woff2": "caa1da88ec",
  "theme/merriweather-latin-wght-normal.woff2": "4fbe8dd9c2",
  "theme/nunito-sans-latin-ext-wght-italic.woff2": "f3093f72aa",
  "theme/nunito-sans-latin-ext-wght-normal.woff2": "c648ee5bfd",
  "theme/nunito-sans-latin-wght-italic.woff2": "8904d95372",
  "theme/nunito-sans-latin-wght-normal.woff2": "29e3890496",
  "theme/source-code-pro-latin-ext-wght-italic.woff2": "da6214a7b9",
  "theme/source-code-pro-latin-ext-wght-normal.woff2": "ab316ee7e4",
  "theme/source-code-pro-latin-wght-italic.woff2": "97f01332ae",
  "theme/source-code-pro-latin-wght-normal.woff2": "8b774aaa51",
  "theme/source-sans-3-latin-ext-wght-italic.woff2": "6fe10a66ec",
  "theme/source-sans-3-latin-ext-wght-normal.woff2": "a85a7459bd",
  "theme/source-sans-3-latin-wght-italic.woff2": "5fbc14d56c",
  "theme/source-sans-3-latin-wght-normal.woff2": "19143dca07",
  "theme/source-serif-4-latin-ext-wght-italic.woff2": "14e38c2d6a",
  "theme/source-serif-4-latin-ext-wght-normal.woff2": "d10ccbbd0d",
  "theme/source-serif-4-latin-wght-italic.woff2": "b4f56ddc98",
  "theme/source-serif-4-latin-wght-normal.woff2": "382475f382",
  "theme/work-sans-latin-ext-wght-italic.woff2": "7ad4dd06ed",
  "theme/work-sans-latin-ext-wght-normal.woff2": "2aa17fc7b0",
  "theme/work-sans-latin-wght-italic.woff2": "73468c2b5c",
  "theme/work-sans-latin-wght-normal.woff2": "1dd49afc07",
};

test("a font file keeps its content as long as it keeps its name", () => {
  const now = Object.fromEntries(globSync("**/*.woff2", { cwd: "public/fonts" }).sort().map((name) => [name.replaceAll("\\", "/"), createHash("sha256").update(readFileSync(`public/fonts/${name}`)).digest("hex").slice(0, 10)]));
  // Browsers never ask for these again: a changed font needs a new name.
  assert.deepEqual(now, FONTS);
});

test("fonts are cached for good, and their rules come with the app's own styles", async () => {
  const { pathToRegexp } = (await import("next/dist/compiled/path-to-regexp" as string)) as { pathToRegexp: (source: string) => RegExp };
  const rules = (await config.headers!()).filter((r) => pathToRegexp(r.source).test("/fonts/theme/inter-latin-wght-normal.woff2"));
  assert.deepEqual(
    rules.flatMap((r) => r.headers).filter((h) => h.key === "Cache-Control").map((h) => h.value),
    ["public, max-age=31536000, immutable"],
  );
  const layout = readFileSync("app/layout.tsx", "utf8");
  assert.match(layout, /^import "\.\.\/public\/fonts\.css";$/m);
  assert.doesNotMatch(layout, /href="\/fonts\.css"/);
  // Absolute addresses: the same file in the bundle, in an exported document and offline.
  const faces = [...readFileSync("public/fonts.css", "utf8").matchAll(/src: url\("([^"]*)"\)/g)].map((m) => m[1]);
  assert.equal(faces.length, 16);
  for (const url of faces) assert.ok(FONTS[url.replace("/fonts/", "")], url);
});
