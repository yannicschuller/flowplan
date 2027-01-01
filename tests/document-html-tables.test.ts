// #256: wide tables in read-only views (published pages, feeds,
// presentations) scroll in a box of their own, as in the editor.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
after(async () => {
  await win.happyDOM.close();
});
const { wrapTables } = await import("../lib/document-html");

const root = (html: string) => {
  const div = win.document.createElement("div");
  div.innerHTML = html;
  return div as unknown as HTMLElement;
};

test("read-only tables get the editor's scroll box, once", () => {
  const doc = root(
    "<p>Vorher</p><table><caption>Beschriftung</caption><tbody><tr><td><p>A</p><table><tbody><tr><td>innen</td></tr></tbody></table></td></tr></tbody></table><p>Danach</p>",
  );
  wrapTables(doc);
  const wrappers = doc.querySelectorAll(".tableWrapper");
  assert.equal(wrappers.length, 2);
  // In place, between the paragraphs; the caption stays the table's own.
  assert.deepEqual(
    [...doc.children].map((e) => `${e.tagName.toLowerCase()}${e.className ? `.${e.className}` : ""}`),
    ["p", "div.tableWrapper", "p"],
  );
  assert.equal(doc.children[1].firstElementChild?.tagName, "TABLE");
  assert.equal(doc.querySelector("table > caption")?.textContent, "Beschriftung");
  assert.equal(doc.querySelector("td .tableWrapper > table td")?.textContent, "innen");
  // A second run (the effect again on the same DOM) changes nothing.
  const before = doc.innerHTML;
  wrapTables(doc);
  assert.equal(doc.innerHTML, before);
});

// #2081: where the text is only read, the keyboard scrolls a wide table.
test("a box that scrolls is a Tab stop with the table's name, and only then", async () => {
  const sizes: ((entries: { target: Element }[]) => void)[] = [];
  const g = globalThis as Record<string, unknown>;
  g.ResizeObserver = class {
    constructor(changed: (entries: { target: Element }[]) => void) {
      sizes.push(changed);
    }
    observe() {}
    unobserve() {}
  };
  const { wideTables } = await import("../lib/wide-tables");
  const doc = root(
    `<table><caption>Preise</caption><tbody><tr><td>1</td></tr></tbody></table><table><tbody><tr><td>2</td></tr></tbody></table><div class="document-editor"><table><tbody><tr><td>fremd</td></tr></tbody></table></div>`,
  );
  doc.className = "document-editor";
  wrapTables(doc);
  const boxes = [...doc.querySelectorAll<HTMLElement>(".tableWrapper")];
  let width = 300;
  for (const box of boxes) Object.defineProperties(box, { clientWidth: { get: () => 300 }, scrollWidth: { get: () => width } });
  const shown = () => boxes.map((box) => ["tabindex", "role", "aria-label"].map((name) => box.getAttribute(name)).join(" ").trim());
  const tables = wideTables(doc);
  assert.deepEqual(shown(), ["", "", ""]);
  width = 900;
  sizes[0](boxes.slice(0, 2).map((box) => ({ target: box.firstElementChild! })));
  assert.deepEqual(shown(), ["0 group Preise", "0 group Tabelle", ""]);
  // A page shown in this one looks after its own.
  tables.look();
  assert.equal(shown()[2], "");
  tables.stop();
  assert.deepEqual(shown(), ["", "", ""]);
  delete g.ResizeObserver;
});

test("linked databases on public pages keep their own scroll frame", () => {
  const doc = root('<div class="public-embed"><p class="public-embed-title">DB</p><table><tbody><tr><td>x</td></tr></tbody></table></div>');
  wrapTables(doc);
  assert.equal(doc.querySelectorAll(".tableWrapper").length, 0);
});
