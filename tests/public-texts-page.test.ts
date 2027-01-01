// A page that started with the public texts only (lib/public-texts.ts): what
// comes on demand waits for the whole catalogue, a missing text fetches it,
// and a reader who just reads does not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, until, win } from "./helpers/react-page";

// As the small file leaves the page, before the app's code.
const page = globalThis as Record<string, unknown>;
const catalogs = (page.flowplanCatalogs ??= {}) as Record<string, unknown>;
catalogs.fr = { Publish: "Publier" };
page.flowplanWholeCatalog = { locale: "fr", src: "/i18n/fr?v=1" };
win.document.documentElement.lang = "fr";
const asked: HTMLScriptElement[] = [];
const append = win.document.head.append.bind(win.document.head);
win.document.head.append = ((...nodes: unknown[]) => {
  for (const node of nodes) if ((node as HTMLScriptElement).src?.includes("/i18n/")) asked.push(node as HTMLScriptElement);
    else append(node as never);
}) as never;
const arrives = () =>
  act(async () => {
    catalogs.fr = { Publish: "Publier", "Rare text": "Texte rare", "More texts": "Plus de textes" };
    (asked.at(-1)!.onload as () => void)();
  });

const { createElement: h, memo } = await import("react");
const { LocaleProvider, useT } = await import("../components/i18n");
const { loadView } = await import("../components/load-view");
const { hasPublicTextsOnly, wholeCatalog } = await import("../lib/i18n-whole");
await import("../lib/server-message");

function Text({ de, en }: { de: string; en: string }) {
  return h("p", null, useT()(de, en));
}
const Kept = memo(Text);

test("a reader never asks for the rest; a part on demand waits for it, one drawn with the page does not", async () => {
  const { host, draw, end } = mount();
  await draw(h(LocaleProvider, { locale: "fr", children: h(Text, { de: "Veröffentlichen", en: "Publish" }) }));
  assert.equal(host.textContent, "Publier");
  // A click on the text, and time to be idle.
  host.querySelector("p")!.dispatchEvent(new win.MouseEvent("click", { bubbles: true }) as never);
  await pass(100);
  assert.equal(asked.length, 0);

  const Part = () => null;
  assert.equal((await loadView(async () => Part, { withPage: true })).default, Part);
  assert.equal(asked.length, 0);

  let there = false;
  void loadView(async () => Part).then(() => (there = true));
  void loadView(async () => Part);
  await pass(60);
  assert.equal(asked.length, 1, "asked once");
  assert.match(asked[0].src, /\/i18n\/fr\?v=1$/);
  assert.equal(there, false);

  // No connection: the part comes all the same, and the next one tries again.
  await act(async () => (asked[0].onerror as unknown as () => void)());
  await until(() => assert.equal(there, true));
  assert.ok(hasPublicTextsOnly());
  await end();
});

test("a text the page does not know is drawn again once the rest is there", async () => {
  asked.length = 0;
  const { host, draw, end } = mount();
  await draw(h(LocaleProvider, { locale: "fr", children: h(Kept, { de: "Seltener Text", en: "Rare text" }) }));
  assert.equal(host.textContent, "Rare text");
  assert.equal(asked.length, 1);
  await arrives();
  assert.equal(host.textContent, "Texte rare");
  assert.equal(hasPublicTextsOnly(), false);
  await wholeCatalog();
  await loadView(async () => () => null);
  assert.equal(asked.length, 1, "nothing left to load");
  await end();
});
