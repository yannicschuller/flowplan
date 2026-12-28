import { test } from "node:test";
import assert from "node:assert/strict";
import { createNotSaved } from "../components/not-saved";
import { currentToast, dismissToast, showToast } from "../components/toast";

test("a refused save is said once, stays, and offers another try", () => {
  const notSaved = createNotSaved();
  let tries = 0;
  notSaved.show("text", "Fehler-ID: abc", () => tries++);
  const first = currentToast()!;
  assert.match(first.text, /^(Nicht gespeichert|Not saved)\./);
  assert.equal(first.tone, "error");
  assert.ok(first.duration! > 3_600_000);
  // The automatic tries fail too: not said again, also after it was closed.
  notSaved.show("text", "Fehler-ID: def", () => tries++);
  assert.equal(currentToast()!.id, first.id);
  dismissToast(first.id);
  notSaved.show("text", "Fehler-ID: ghi", () => tries++);
  assert.equal(currentToast(), null);
  // The person's own try failed: said again.
  first.action!.run();
  assert.equal(tries, 1);
  notSaved.show("text", "Fehler-ID: jkl", () => tries++);
  assert.ok(notSaved.visible());
  notSaved.clear();
  assert.equal(currentToast(), null);
});

test("saved again takes only its own message away", () => {
  const notSaved = createNotSaved();
  notSaved.show("drawing", "", () => {});
  const other = showToast({ text: "Kopiert" });
  notSaved.clear();
  assert.equal(currentToast()!.id, other);
  dismissToast();
});

test("another message covers it only for as long as it shows", () => {
  const notSaved = createNotSaved();
  notSaved.show("text", "Fehler-ID: abc", () => {});
  const first = currentToast()!.id;
  showToast({ text: "Kopiert" });
  const second = showToast({ text: "Link kopiert" });
  dismissToast(second);
  assert.equal(currentToast()!.id, first);
  // Saved meanwhile, under another message: it does not come back.
  const third = showToast({ text: "Kopiert" });
  notSaved.clear();
  dismissToast(third);
  assert.equal(currentToast(), null);
});
