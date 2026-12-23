// The display in a browser (#1474, modules/displays/web): what is on the screen
// (docs/specs/displays.md §3), its page, and that it stays within what old
// television browsers know. What it does in a browser:
// tests/browser/display-web.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { displayPage, displayPolicy } from "../modules/displays/web/page";
import { displayTexts } from "../modules/displays/web/texts";
import { nextChange, sceneOf } from "../modules/displays/web/client/scene";
import { ensureCatalog } from "../modules/i18n/i18n-catalogs-server";
import { LOCALES } from "../modules/i18n/i18n";
import { displayFiles } from "../scripts/display-page.mjs";
import { AT, PRESENT, booking, room, share, state } from "../scripts/gallery/display-seed";

const MINUTE = 60_000;
const kind = (more: Parameters<typeof state>[0], playable = true, asked = false) => sceneOf(state(more, ["page"]), AT, playable, asked).kind;
const urgent = { id: "m", text: "Fire", level: "urgent" as const, until: AT + MINUTE };

test("the order of §3: urgent message, call, screen, power, booking, playlist, room or welcome", () => {
  const off = { power: { on: false, until: null } };
  assert.equal(kind({ ...off, message: urgent, room: room(booking()) }), "message");
  assert.equal(kind({ ...off, message: { ...urgent, until: AT - 1 } }), "off", "over");
  assert.equal(kind({ ...off, message: { ...urgent, level: "info" } }), "off");
  assert.equal(kind({ ...off, room: room(booking()) }, true, true), "off");
  assert.equal(kind({ room: room(booking()) }), "room");
  assert.equal(kind({ room: room(booking({ end: AT })) }), "playlist", "a booking that is over");
  assert.equal(kind({ room: room(null) }), "playlist");
  assert.equal(kind({ room: room(null, { next: [booking({ start: AT + 10 * MINUTE, end: AT + 20 * MINUTE })] }) }), "room");
  assert.equal(kind({ room: room(null) }, true, true), "room", "somebody asked for it");
  assert.equal(kind({ room: room(null) }, false), "room");
  assert.equal(kind({}, false), "welcome");
  assert.equal(kind({ display: { id: "d", name: "Foyer", kind: "wall" }, room: room(null) }, false), "welcome");
  // Somebody presents: above a booking and a black screen, below a warning.
  assert.equal(kind({ ...off, present: PRESENT, room: room(booking()) }), "present");
  assert.equal(kind({ present: PRESENT, message: urgent }), "message");
  // The room's call on another display, a code nobody used: no scene of its own.
  assert.equal(kind({ call: { callId: "c", title: "Meeting", since: AT }, share: share() }), "playlist");
  // All at once: the call this display is in, the presentation, the laptop.
  const laptop = share("Laptop of Ben");
  const calling = (more: Parameters<typeof state>[0]) => sceneOf(state(more, ["page"]), AT, true, false, true).kind;
  assert.equal(calling({ message: urgent, present: PRESENT, share: laptop }), "message");
  assert.equal(calling({ ...off, present: PRESENT, share: laptop }), "call");
  assert.equal(kind({ ...off, present: PRESENT, share: laptop, room: room(booking()) }), "present");
  assert.equal(kind({ ...off, share: laptop, room: room(booking()) }), "share");
});
test("the state is read again when it says that something changes", () => {
  assert.equal(nextChange(state()), Infinity);
  assert.equal(nextChange(state({ power: { on: true, until: AT + 5 }, message: { ...urgent, until: AT + 3 } })), AT + 3);
  assert.equal(nextChange(state({ share: { ...share(), expiresAt: AT + 9 } })), AT + 9, "a new code");
  assert.equal(nextChange(state({ power: { on: true, until: AT - 5 }, room: room(booking({ checkin: { required: true, done: false, by: AT + 2 } })) })), AT + 2);
});

test("public/display is built from modules/displays/web/client (npm run regen)", async () => {
  for (const [path, text] of Object.entries(await displayFiles())) assert.ok(readFileSync(path, "utf8") === text, `${path} is out of date`);
  // Small: a television loads and runs it.
  assert.ok(readFileSync("public/display/display.js").length < 60_000);
});
test("the script uses nothing newer than ES2018", () => {
  let out = "";
  try {
    execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "modules/displays/web/client/tsconfig.json"], { stdio: "pipe" });
  } catch (error) {
    out = String(z.object({ stdout: z.instanceof(Buffer) }).parse(error).stdout);
  }
  // The server's types it names bring files along that may use more.
  assert.deepEqual(out.split("\n").filter((line) => /^modules\/(displays\/web|shared\/qr)/.test(line)), []);
  // Interfaces a type check does not know the age of.
  const script = readFileSync("public/display/display.js", "utf8");
  assert.doesNotMatch(script, /randomUUID|structuredClone|\.replaceAll\(|\.at\(|allSettled|ResizeObserver|\.replaceChildren\(|innerHTML/);
});
test("the styles use nothing newer than Chrome 68", () => {
  const css = readFileSync("modules/displays/web/client/display.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /(?:^|[\s;{])(?:gap|row-gap|inset|aspect-ratio)\s*:|\b(?:min|max|clamp|color-mix)\(|:(?:is|where|has|focus-visible)\b|@layer|@container|\bdv[hw]\b/m);
  // env() only where the browser has it: with a variable beside it, an older
  // one would lose the whole declaration.
  assert.doesNotMatch(css.replace(/@supports[\s\S]*?\n\}\n/g, ""), /env\(/);
  assert.doesNotMatch(css, /url\(|@import/);
});
test("the styles read only properties of their own, or those the script sets", () => {
  const css = readFileSync("modules/displays/web/client/display.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const known = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  for (const file of ["main", "call"]) for (const m of readFileSync(`modules/displays/web/client/${file}.ts`, "utf8").matchAll(/setProperty\("(--[\w-]+)"/g)) known.add(m[1]);
  assert.deepEqual([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]).filter((name) => !known.has(name)), []);
});
test("the page: its own files, no inline style or script, texts that end no element", () => {
  const html = displayPage("en", 'A "<b>" & Co', "1.0.0");
  assert.match(html, /<title>A &quot;&lt;b&gt;&quot; &amp; Co<\/title>/);
  assert.doesNotMatch(html, / style=|<style|_next/);
  for (const [, attributes] of html.matchAll(/<script([^>]*)>/g)) assert.match(attributes, /src="\/display\/|type="application\/json"/);
  const data = /id="display-data">([\s\S]*?)<\/script>/.exec(html)![1];
  assert.ok(!data.includes("<"));
  assert.equal(JSON.parse(data).texts.free, "Free");
  assert.doesNotMatch(displayPolicy(), /unsafe|https:|\*/);
  assert.match(displayPolicy(["wss://lk.example", "https://lk.example"]), /; connect-src 'self' wss:\/\/lk\.example https:\/\/lk\.example;/);
});
test("every language has the display's texts with their placeholders", async () => {
  const english = new Map(Object.entries(displayTexts("en")));
  for (const locale of LOCALES) {
    await ensureCatalog(locale);
    for (const [key, text] of Object.entries(displayTexts(locale))) {
      assert.ok(text, `${locale} ${key}`);
      assert.deepEqual((text.match(/\{\d\}/g) || []).sort(), (english.get(key)!.match(/\{\d\}/g) || []).sort(), `${locale} ${key}`);
    }
  }
});
