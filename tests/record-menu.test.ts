// The one menu of a record (#2032, components/record-menu.tsx): a right
// click, a phone's card and the open record give the same entries in the same
// order and words; a place only leaves some out. The first level stays short,
// and what moves the record to the trash comes last.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { RecordMenuActions, RecordMenuModel } from "../components/record-menu";

registerHooks({ load: (url, context, next) => (url.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : next(url, context)) });
const { recordMenu } = await import("../components/record-menu");

const t = ((de: string) => de) as Parameters<typeof recordMenu>[0];
const run = () => {};
const panel = { on: false, run };
const everywhere: RecordMenuActions = { duplicate: run, duplicateBelow: run, remind: run, move: run, copy: run, qr: run, applyTemplate: run, toPage: run, unschedule: run, remove: run };
const pointer = recordMenu(t, { ...everywhere, open: run });
const card = recordMenu(t, { ...everywhere, done: { label: "Als erledigt markieren", run }, status: { label: "Status ändern …", run }, select: panel });
const head = recordMenu(t, { ...everywhere, suggestTitle: run, access: panel, layout: panel, fullWidth: panel });
const sheet = recordMenu(t, { ...everywhere, suggestTitle: run, access: panel, layout: panel, reading: panel, summarize: { disabled: false, run }, icon: { set: false, run }, cover: { set: false, run }, arrange: panel });
const places = { pointer, card, head, sheet };

const labels = (menu: RecordMenuModel) => [...menu.first.flat(), ...menu.more.flat(), ...(menu.remove ? [menu.remove] : [])].map((entry) => entry.label);

test("two places never order or name what both have differently", () => {
  for (const one of Object.values(places))
    for (const other of Object.values(places)) {
      const [a, b] = [labels(one), labels(other)];
      assert.deepEqual(a.filter((x) => b.includes(x)), b.filter((x) => a.includes(x)));
    }
  for (const menu of Object.values(places))
    for (const label of ["Duplizieren", "Erinnern …", "Verschieben nach …", "Kopieren nach …", "In den Papierkorb"]) assert.ok(labels(menu).includes(label), label);
});

test("the first level is short and ends with the trash, the only red entry", () => {
  for (const [place, menu] of Object.entries(places)) {
    // One more for "Mehr" and one for the trash.
    assert.ok(menu.first.flat().length + 2 <= 9, place);
    assert.equal(menu.remove?.danger, true);
    assert.ok(![...menu.first.flat(), ...menu.more.flat()].some((entry) => entry.danger));
  }
});

test("reading mode names the way there and back in one place (#2100)", () => {
  const entry = (on: boolean) => {
    const first = recordMenu(t, { ...everywhere, reading: { on, run } }).first.flat();
    const at = first.findIndex((e) => e.id === "reading");
    return { at, label: first[at].label, checked: first[at].checked };
  };
  const [there, back] = [entry(false), entry(true)];
  assert.deepEqual([there.label, back.label], ["Lesemodus", "Bearbeiten"]);
  assert.equal(there.at, back.at);
  assert.deepEqual([there.checked, back.checked], [undefined, undefined]);
});

test("several selected records: how many, and only what works for several", () => {
  const menu = recordMenu(t, { ...everywhere, count: 3, open: run });
  assert.deepEqual(labels(menu), ["3 duplizieren", "3 verschieben nach …", "3 kopieren nach …", "QR-Etiketten für 3 drucken …", "3 in den Papierkorb"]);
  assert.deepEqual(menu.more, []);
});

test("a record one only reads: nothing that changes it", () => {
  const menu = recordMenu(t, { open: run, remind: run, copy: run, qr: run });
  assert.deepEqual(labels(menu), ["Öffnen", "Erinnern …", "Kopieren nach …", "QR-Code"]);
  assert.equal(menu.remove, null);
});
