// What others change while a person writes (components/ink/use-ink-editor.ts
// applyRemote, components/ink/use-surface-sync.ts): undo takes back the
// person's own stroke only – what it removes is saved right after, others'
// ink must not be among it – and a sheet that is gone is never saved again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount } from "./helpers/react-page";
import { createElement as h } from "react";
import type { InkStroke } from "../lib/ink/model";

// The first save waits until the test answers it.
let saves = 0,
  answer = () => {};
const saved = () => Response.json({ version: saves, conflict: null });
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  if (!init?.body) return Response.json({ versions: {} });
  return ++saves > 1 ? saved() : await new Promise<Response>((done) => (answer = () => done(saved())));
}) as typeof fetch;
const { useInkEditor } = await import("../components/ink/use-ink-editor");
const { useSurfaceSync } = await import("../components/ink/use-surface-sync");
const { emptyInk, withPage } = await import("../lib/ink/model");

const stroke = (id: string, x = 10): InkStroke => ({ id, type: "pen", color: "#1f1f1f", width: 1.6, points: [x, 10, 0.5, 60, 20, 0.6] });

test("undo and redo leave what others added, changed and deleted meanwhile", async (t) => {
  const { draw, end } = mount();
  t.after(end);
  let editor!: ReturnType<typeof useInkEditor>;
  const start = withPage(emptyInk(), "a", [stroke("old"), stroke("gone")]);
  function Page() {
    editor = useInkEditor(start);
    return null;
  }
  await draw(h(Page));
  const ids = (page: string) => (editor.docRef.current.pages[page] || []).map((i) => i.id);
  await act(async () => editor.change("a", (items) => [...items, stroke("mine")]));
  // Somebody's new sheet comes with its ink, and on this one they moved a
  // stroke, deleted one and added one.
  await act(async () => {
    editor.applyRemote("b", [stroke("theirs")]);
    editor.applyRemote("a", [stroke("old", 30), stroke("added"), stroke("mine")]);
  });
  await act(async () => editor.undo());
  assert.deepEqual(ids("b"), ["theirs"]);
  assert.deepEqual(ids("a"), ["old", "added"]);
  assert.equal((editor.docRef.current.pages.a[0] as InkStroke).points[0], 30, "where they moved it");
  await act(async () => editor.redo());
  assert.deepEqual(ids("a").sort(), ["added", "mine", "old"]);
  assert.deepEqual(ids("b"), ["theirs"]);
});

test("a sheet deleted elsewhere while its save is on the way is not saved again", async (t) => {
  const { draw, end } = mount();
  t.after(end);
  let editor!: ReturnType<typeof useInkEditor>, sync!: ReturnType<typeof useSurfaceSync>;
  const start = emptyInk();
  function Page() {
    editor = useInkEditor(start);
    sync = useSurfaceSync({ pageId: "11111111-1111-4111-8111-111111111111", editor, canEdit: true, sizeOf: () => null, poll: 0 });
    return null;
  }
  await draw(h(Page));
  await act(async () => {
    sync.prime("a", 0);
    editor.change("a", () => [stroke("mine")]);
  });
  let done!: Promise<boolean>;
  await act(async () => void (done = sync.flush()));
  assert.equal(saves, 1);
  await act(async () => {
    sync.forget("a");
    editor.applyRemote("a", []);
  });
  await act(async () => {
    answer();
    await done;
  });
  await act(async () => void (await sync.flush()));
  assert.equal(saves, 1);
  assert.equal(sync.has("a"), false);
  assert.equal(sync.status, "saved");
});
