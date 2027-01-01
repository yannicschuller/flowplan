import { test } from "node:test";
import assert from "node:assert/strict";
import { answerRing, holdRing, idleRingAction } from "../lib/calls/ring-keys";
import { callKeyAction } from "../lib/calls/shortcuts";
import { actionForEvent, BROWSER_RESERVED, cleanOverrides, conflictsOf, DEFAULT_KEYMAP, formatCombo, resolveKeymap, type KeyLike } from "../lib/keymap";

const key = (k: string, mods: Partial<KeyLike> = {}, code = `Key${k.toUpperCase()}`): KeyLike => ({ key: k, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

// The two keys for an incoming call (#2099): components/calls/call-host.tsx
// says how it is answered while its card shows.
test("the call's keys answer only while a call rings", () => {
  assert.equal(idleRingAction("callAccept"), true);
  assert.equal(idleRingAction("callDecline"), true);
  assert.equal(idleRingAction("search"), false, "every other shortcut works as ever");
  assert.equal(answerRing("callAccept"), false);

  const said: boolean[] = [];
  const release = holdRing((accept) => void said.push(accept));
  assert.equal(idleRingAction("callAccept"), false);
  assert.equal(answerRing("search"), false);
  assert.equal(answerRing("callDecline"), true);
  assert.equal(answerRing("callAccept"), true);
  assert.deepEqual(said, [false, true]);

  // The next ring takes over; the late end of the one before leaves it alone.
  const next: boolean[] = [];
  const releaseNext = holdRing((accept) => void next.push(accept));
  release();
  assert.equal(answerRing("callAccept"), true);
  assert.deepEqual(next, [true]);
  releaseNext();
  assert.equal(answerRing("callAccept"), false);
  assert.equal(idleRingAction("callDecline"), true);
});

test("they work while writing and collide with nothing on any system", () => {
  const accept = { ctrlKey: true, altKey: true, shiftKey: true };
  assert.equal(actionForEvent(key("A", accept), DEFAULT_KEYMAP, false, true), "callAccept");
  assert.equal(actionForEvent(key("D", accept), DEFAULT_KEYMAP, false, true), "callDecline");
  // On the Mac ⌥ ⇧ types another character, the physical key counts.
  assert.equal(actionForEvent(key("Å", { metaKey: true, altKey: true, shiftKey: true }, "KeyA"), DEFAULT_KEYMAP, true, true), "callAccept");
  assert.equal(actionForEvent(key("Î", { metaKey: true, altKey: true, shiftKey: true }, "KeyD"), DEFAULT_KEYMAP, true, true), "callDecline");
  // Without Shift it stays "KI fragen".
  assert.equal(actionForEvent(key("a", { ctrlKey: true, altKey: true }), DEFAULT_KEYMAP, false, true), "ask");
  // AltGr + Shift typing a letter (Polish Ą) is that letter.
  const altGr = { ...accept, getModifierState: (name: string) => name === "AltGraph" };
  assert.equal(actionForEvent(key("Ą", altGr, "KeyA"), DEFAULT_KEYMAP, false, true), null);
  for (const mac of [true, false])
    for (const action of ["callAccept", "callDecline"] as const) {
      assert.deepEqual(conflictsOf(DEFAULT_KEYMAP, action, mac), []);
      assert.ok(DEFAULT_KEYMAP[action].every((combo) => !BROWSER_RESERVED.includes(combo)));
    }
  // Nor with the keys of a running call (⌘/Ctrl + D: the microphone).
  assert.equal(callKeyAction(key("D", accept), { mac: false, typing: false, control: false, full: false }), null);
  assert.equal(formatCombo(DEFAULT_KEYMAP.callAccept[0], true), "⌥ ⇧ ⌘ A");
  assert.equal(formatCombo(DEFAULT_KEYMAP.callDecline[0], false), "Ctrl + Alt + Shift + D");
});

test("they can be changed and switched off like the others", () => {
  const own = cleanOverrides({ callAccept: ["Mod+Alt+J"], callDecline: [] });
  assert.deepEqual(own, { callAccept: ["Mod+Alt+J"], callDecline: [] });
  const map = resolveKeymap(own);
  assert.equal(actionForEvent(key("j", { ctrlKey: true, altKey: true }), map, false, true), "callAccept");
  assert.equal(actionForEvent(key("D", { ctrlKey: true, altKey: true, shiftKey: true }), map, false, true), null);
});
