// A drawing block whose id belongs to another record's drawing (a record made
// from a template with one, #812): it takes an id of its own once it can be
// written on – also when the record was opened for reading first. Under the
// other id the server refuses every save (tests/record-ink.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, until } from "./helpers/react-page";
import { createElement as h } from "react";

const pageId = "33333333-3333-4333-8333-333333333333",
  rowId = "44444444-4444-4444-8444-444444444444";
const ink = (id: string) => ({ format: "flowplan-ink", version: 1, unit: "pt", pages: { [id]: [{ id: "s1", type: "pen", color: "#1f1f1f", width: 2, points: [10, 10, 0.5, 90, 40, 0.5] }] } });
const saves: string[] = [];
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const at = new URL(String(url), "https://flowplan.test");
  const surface = at.searchParams.get("surface");
  if (!surface) return Response.json({ versions: {} });
  if (init?.body) {
    saves.push(surface);
    return surface === "fremd" ? Response.json({ error: "Diese Zeichnung gehört zu einem anderen Eintrag." }, { status: 409 }) : Response.json({ version: 1, conflict: null });
  }
  const taken = surface === "fremd";
  return Response.json({ doc: ink(surface), version: 0, canEdit: true, copied: true, ...(taken ? { taken } : {}) });
}) as typeof fetch;
const { default: DrawBlockEditor } = await import("../components/ink/draw-block-editor");

// The document's editor as far as the block asks it: whether one may write.
function documentEditor(editable: boolean) {
  const listeners = new Set<() => void>();
  return {
    isEditable: editable,
    isDestroyed: false,
    on: (_: string, told: () => void) => void listeners.add(told),
    off: (_: string, told: () => void) => void listeners.delete(told),
    switchTo(next: boolean) {
      this.isEditable = next;
      listeners.forEach((told) => told());
    },
  };
}

for (const reading of [true, false])
  test(`a block with another record's drawing gets its own id (${reading ? "read first, then edited" : "opened for editing"})`, async (t) => {
    saves.length = 0;
    const { host, draw, end } = mount();
    t.after(end);
    const editor = documentEditor(!reading);
    const attrs: Record<string, unknown> = { id: "fremd", page: "", from: "", height: 300, paper: "blank" };
    const changes: Record<string, unknown>[] = [];
    const show = () =>
      draw(
        h(DrawBlockEditor, {
          node: { attrs: { ...attrs }, nodeSize: 1 },
          editor,
          extension: { options: { pageId, rowId, enabled: true } },
          getPos: () => 0,
          updateAttributes: (change: Record<string, unknown>) => {
            changes.push(change);
            Object.assign(attrs, change);
          },
        } as never),
      );
    await show();
    if (reading) {
      await until(() => assert.equal(host.querySelector<HTMLElement>(".ink-strokes")?.dataset.count, "1", "the drawing shows"));
      assert.deepEqual(changes, [], "nothing is written while reading");
      await act(async () => editor.switchTo(true));
    }
    await until(() => assert.equal(changes.length, 1));
    assert.notEqual(attrs.id, "fremd");
    assert.equal(attrs.from, `${pageId}/fremd`);
    // The document has the new id: the copied ink is saved under it.
    await show();
    await until(() => assert.deepEqual(saves, [attrs.id]));
  });
