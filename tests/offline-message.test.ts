// What a screen reader hears offline (#1990): one message, true about the
// last change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SAVE_STATUSES, offlineMessage } from "../lib/save-status";

const en = (_: string, text: string) => text;
const say = (status: string | null, waiting = 0) => offlineMessage(status, waiting, en);

test("offline says where the last change is", () => {
  assert.equal(say("saved"), "Offline – this page is saved");
  // The older callers' German words count the same.
  assert.equal(say("Gespeichert"), "Offline – this page is saved");
  assert.equal(say("saved-offline"), "Offline – changes are kept on this device");
  assert.equal(say("unsaved"), "Offline – the last changes are not sent yet");
  assert.equal(say("saving"), "Offline – the last changes are not sent yet");
  assert.equal(say("failed"), "Offline – the last change is not saved");
  assert.equal(say("not-kept"), "Offline – changes only in this window, no room on the device");
});

test("nothing is called saved while changes wait on this device, or where the state is not known", () => {
  assert.equal(say("saved", 1), "Offline – changes are kept on this device");
  assert.equal(say(null, 2), "Offline – changes are kept on this device");
  // Changes on another page never hide that these are in danger.
  assert.equal(say("not-kept", 1), "Offline – changes only in this window, no room on the device");
  assert.equal(say(null), "Offline");
  assert.equal(say("loading"), "Offline");
  for (const status of SAVE_STATUSES) assert.match(say(status), /^Offline/);
});
