// A PDF on the board whose file could not be loaded once (a dropped
// connection, the server restarting): the next zoom step tries again and
// shows the page (components/whiteboard/pdf-board-page.tsx).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mount, pass, until } from "./helpers/react-page";
import { createElement as h } from "react";

const asked: string[] = [];
globalThis.fetch = (async (url: string) => {
  asked.push(String(url));
  return new Response("", { status: 503 });
}) as typeof fetch;
const { PdfBoardPage } = await import("../components/whiteboard/pdf-board-page");
const { BoardContext } = await import("../components/whiteboard/board-context");
const { primePdf } = await import("../components/pdf-document");

const src = "/api/files/22222222-2222-4222-8222-222222222222";
const item = { id: "p", type: "embed", x: 0, y: 0, w: 400, h: 600, z: 1, text: "Handbuch.pdf" };
const pdf = {
  numPages: 3,
  getPage: async () => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: () => ({ promise: Promise.resolve(), cancel() {} }),
  }),
};

test("a PDF that failed to load shows once it loads again, sharp for the zoom", async (t) => {
  const { host, draw, end } = mount();
  t.after(end);
  const at = (zoom: number) => draw(h(BoardContext.Provider, { value: { zoom, editable: true } as never }, h(PdfBoardPage, { item: item as never, src, interactive: true })));
  const loads = () => asked.filter((url) => url === src).length;
  await at(1);
  await until(() => assert.match(host.textContent!, /PDF nicht verfügbar/));
  assert.equal(host.querySelector("canvas"), null);
  // By itself it does not ask again and again.
  const before = loads();
  await pass(300);
  assert.equal(loads(), before);

  primePdf(src, pdf as never);
  await at(2);
  await until(() => assert.ok(Number(host.querySelector("canvas")?.dataset.drawn) >= 800, "drawn, for the zoom and not for 100 %"));
  assert.doesNotMatch(host.textContent!, /PDF nicht verfügbar/);
});
