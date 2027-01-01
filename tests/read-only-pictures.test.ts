// Pictures of documents shown without the editor (published pages, embeds,
// previews): the HTML itself says that they load near the screen only, and
// each holds its room with the blurred picture behind it until it is there
// (components/read-only-pictures.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, until, win } from "./helpers/react-page";
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";

(globalThis as Record<string, unknown>).HTMLImageElement = win.HTMLImageElement;
const asked: string[] = [];
const one = "11111111-1111-4111-8111-111111111111";
const cropped = "22222222-2222-4222-8222-222222222222";
const hash = "1QcSHQRnh493V4dIh4eXh1h4kJUI";
globalThis.fetch = (async (url: string) => {
  asked.push(String(url));
  return Response.json({ placeholders: { [one]: { w: 800, h: 600, hash }, [cropped]: { w: 800, h: 600, hash } } });
}) as unknown as typeof fetch;

const { ReadOnlyDocument } = await import("../components/read-only-document");

test("the server's page already says that pictures load lazily; slides load them at once", () => {
  const html = '<p>a</p><img src="/api/share/t/files/x">';
  assert.match(renderToString(h(ReadOnlyDocument, { html, shareToken: "t" })), /<img loading="lazy" decoding="async" src=/);
  assert.match(renderToString(h(ReadOnlyDocument, { html, eager: true })), /<img src=/);
});

test("a published picture shows its blurred one until it is there, without asking the server", async () => {
  const { host, draw, end } = mount();
  await draw(h(ReadOnlyDocument, { html: `<img data-thumb="${hash}" style="width:800px;aspect-ratio:auto 800 / 600" src="/api/share/t/files/${one}">`, shareToken: "t" }));
  const img = host.querySelector<HTMLImageElement>("img")!;
  assert.match(img.style.backgroundImage, /^url\("?data:image\/png/);
  assert.equal(img.style.width, "800px");
  assert.deepEqual(asked, []);
  await act(async () => void img.dispatchEvent(new win.Event("load") as unknown as Event));
  // Its own size is the same; nothing stays behind a see-through picture.
  assert.equal(img.getAttribute("style") || "", "");
  await end();
});

test("the room stays when the document is set up again, and a width of its own stays for good", async () => {
  const { host, draw, end } = mount();
  const src = `/api/share/t/files/${one}`;
  const html = `<img data-thumb="${hash}" style="width:800px;aspect-ratio:auto 800 / 600" src="${src}"><img style="width:800px;aspect-ratio:auto 800 / 600;width:50%" src="${src}">`;
  await draw(h(ReadOnlyDocument, { html, shareToken: "t", linkPages: [] }));
  await draw(h(ReadOnlyDocument, { html, shareToken: "t", linkPages: [] }));
  const [free, half] = host.querySelectorAll<HTMLImageElement>("img");
  assert.equal(free.style.width, "800px");
  assert.match(free.style.aspectRatio, /800 \/ 600/);
  for (const img of [free, half]) await act(async () => void img.dispatchEvent(new win.Event("load") as unknown as Event));
  assert.equal(free.getAttribute("style") || "", "");
  assert.equal(half.style.width, "50%");
  assert.equal(half.style.aspectRatio, "");
  await end();
});

test("in the app the room is asked for, but not for a cropped picture or a width somebody set", async () => {
  const { host, draw, end } = mount();
  await draw(h(ReadOnlyDocument, { html: `<img src="/api/files/${one}"><img src="/api/files/${one}" width="200"><img src="/api/files/${cropped}" data-rotate="90">`, pageId: one }));
  const [free, sized, turned] = host.querySelectorAll<HTMLImageElement>("img");
  await until(() => assert.equal(free.style.width, "800px"));
  assert.match(free.style.aspectRatio, /800 \/ 600/);
  assert.equal(sized.style.width, "");
  assert.match(sized.style.aspectRatio, /800 \/ 600/);
  assert.equal(turned.style.backgroundImage, "");
  assert.equal(asked.length, 1);
  await end();
});
