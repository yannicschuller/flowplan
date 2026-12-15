// #777: what a drag tells the person besides the copy under the finger –
// a tick per new drop target, "success" on the drop, only in the app – and
// the hint equality that keeps a view from rendering for a pointer that
// moved within its target.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dragMemo, dropCommitted, dropTicker, keepSame, sameHint } from "../modules/ui/drag-feedback";

test("a tick per change of the drop target, never twice for the same one", () => {
  let ticks = 0;
  const tick = dropTicker(() => ticks++);
  // The target the drag starts over: the lift has ticked already.
  tick("a|before");
  assert.equal(ticks, 0);
  // The pointer moves within it, frame after frame.
  for (let i = 0; i < 30; i++) tick("a|before");
  assert.equal(ticks, 0);
  tick("a|after");
  assert.equal(ticks, 1);
  tick("a|after");
  tick("b|before");
  assert.equal(ticks, 2);
  // Leaving every target is no tick; coming back is.
  tick(null);
  tick(null);
  assert.equal(ticks, 2);
  tick("b|before");
  assert.equal(ticks, 3);
});

test("the haptics only reach the app's bridge, and never throw", () => {
  const saved = globalThis.window;
  try {
    // A browser (and the desktop): nothing happens.
    Object.assign(globalThis, { window: {} });
    dropCommitted();
    dropTicker()("a");
    const kinds: string[] = [];
    Object.assign(globalThis, { window: { FlowplanApp: { platform: "ios", version: "1", haptic: (kind: string) => kinds.push(kind) } } });
    const tick = dropTicker();
    tick("a");
    tick("b");
    tick("b");
    dropCommitted();
    assert.deepEqual(kinds, ["light", "success"]);
    // An app whose bridge throws does not break the drag.
    Object.assign(globalThis, { window: { FlowplanApp: { platform: "ios", version: "1", haptic: () => { throw new Error("gone"); } } } });
    assert.doesNotThrow(() => dropCommitted());
  } finally {
    globalThis.window = saved;
  }
});

test("hints that say the same are the same, so the setter keeps the old one", () => {
  type Hint = { id: string; groupKey?: string; placement: "before" | "after" };
  const a: Hint = { id: "r1", groupKey: undefined, placement: "before" };
  assert.equal(sameHint(a, { id: "r1", placement: "before" }), true);
  assert.equal(sameHint(a, { id: "r1", groupKey: "g", placement: "before" }), false);
  assert.equal(sameHint(a, { id: "r1", groupKey: undefined, placement: "after" }), false);
  assert.equal(sameHint(null, null), true);
  assert.equal(sameHint(a, null), false);
  const keep = keepSame<Hint>({ id: "r1", groupKey: undefined, placement: "before" });
  assert.equal(keep(a), a, "the previous object stays: React bails out");
  const next: Hint = { id: "r2", placement: "before" };
  assert.equal(keepSame<Hint>(next)(a), next);
  assert.equal(keepSame<Hint>(null)(a), null);
});

test("a drag's memo answers once per key and forgets everything with a new document", () => {
  type Doc = { readonly name: string };
  const memo = dragMemo<boolean, Doc>();
  const docA: Doc = { name: "A" },
    docB: Doc = { name: "B" };
  let asked = 0;
  const fits = (doc: Doc, target: number) =>
    memo(doc, `move:${target}`, () => {
      asked++;
      return target % 2 === 0;
    });
  // Thirteen candidates per lookup, many lookups: each boundary once.
  for (let move = 0; move < 50; move++) for (let t = 0; t < 13; t++) assert.equal(fits(docA, t), t % 2 === 0);
  assert.equal(asked, 13);
  // The document changed: asked again.
  fits(docB, 0);
  fits(docB, 1);
  assert.equal(asked, 15);
  fits(docB, 0);
  assert.equal(asked, 15);
});
