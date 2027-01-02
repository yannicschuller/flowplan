// What the editors and whiteboards show on a page link (components/page-link-icons-store.tsx):
// a stored title only to those who may open the page.
import { test } from "node:test";
import assert from "node:assert/strict";
const PAGE = "0b7c6a4e-1d2f-4a3b-9c8d-7e6f5a4b3c2d", HIDDEN = "1b7c6a4e-1d2f-4a3b-9c8d-7e6f5a4b3c2d";
const asked: string[] = [];
globalThis.fetch = (async (url: string) => (asked.push(String(url)), new Response(JSON.stringify({ targets: {} })))) as typeof fetch;
Object.assign(globalThis, { window: Object.assign(new EventTarget(), { location: { origin: "https://flow.example" } }) });
const store = await import("../components/page-link-icons-store");

test("titles for readers, a neutral label for the others", async () => {
  const [known, hidden] = [`/#page=${PAGE}`, `/#page=${HIDDEN}`];
  assert.equal(store.shownLinkText(hidden, "SECRET"), "SECRET", "a published page keeps the texts it was sent");
  store.setLinkTargetPages([{ id: PAGE, title: "Plan 2", icon: "", kind: "document" }]);
  assert.equal(store.shownLinkText(known, "Plan"), "Plan");
  assert.equal(store.shownLinkText(known, "…"), "Plan 2");
  assert.equal(store.shownLinkText(known, "… › first words"), "Plan 2 › first words");
  assert.equal(store.shownLinkText(hidden, "SECRET"), "…", "not known yet");
  await new Promise<void>((resolve) => store.subscribeLinkTargets(resolve));
  assert.match(asked[0], /link-targets\?titles=1&ids=/);
  assert.equal(store.shownLinkText(hidden, "SECRET"), "Seite ohne Zugriff");
  store.keepLinkTexts(`<p><a href="${hidden}">my own words</a></p>`);
  assert.equal(store.shownLinkText(hidden, "my own words"), "my own words");
  assert.notEqual(store.shownLinkText(hidden, "SECRET"), "SECRET");
  assert.equal(store.shownLinkText("https://example.org/", "SECRET"), "SECRET");
});

test("a record titled by linked records reads as this person may read them (#2081)", async () => {
  const row = `${PAGE}:${HIDDEN}`, link = `/#page=${PAGE}&row=${HIDDEN}`;
  globalThis.fetch = (async () => new Response(JSON.stringify({ targets: { [row]: { icon: "", kind: "record", title: "Nicht verfügbar", linked: true } } }))) as typeof fetch;
  assert.equal(store.shownLinkText(link, "SECRET"), "…");
  await new Promise<void>((resolve) => store.subscribeLinkTargets(resolve));
  assert.equal(store.shownLinkText(link, "SECRET"), "Nicht verfügbar");
  store.keepLinkTexts(`<p><a href="${link.replaceAll("&", "&amp;")}">my own words</a></p>`);
  assert.equal(store.shownLinkText(link, "my own words"), "my own words");
});
