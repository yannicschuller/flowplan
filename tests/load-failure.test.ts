import { test } from "node:test";
import assert from "node:assert/strict";
import { loadFailure } from "../lib/load-failure";
import { translate } from "../lib/i18n";

const de = translate("de");
const apiError = (message: string, status: number, transient = false) => Object.assign(new Error(message), { status, transient });

test("content that did not come: offline, no answer and a server error say different things", () => {
  const offline = loadFailure(new TypeError("Failed to fetch"), true, de);
  assert.match(offline.headline, /^Offline, auf diesem Gerät nicht gespeichert/);
  assert.deepEqual([offline.offline, offline.again], [true, true]);

  const unreachable = loadFailure(new TypeError("Failed to fetch"), false, de);
  assert.match(unreachable.headline, /^Konnte nicht geladen werden/);
  assert.match(unreachable.advice!, /nicht erreichbar/);

  const broken = loadFailure(apiError("Auf dem Server ist etwas schiefgelaufen. Bitte erneut versuchen. Fehler-ID: abc123", 500), false, de);
  assert.equal(broken.offline, false);
  assert.equal(broken.advice, "Auf dem Server ist etwas schiefgelaufen. Fehler-ID: abc123");
  assert.equal(broken.again, true);
});

test("a refusal keeps the server's words and offers no other try", () => {
  const gone = loadFailure(apiError("Diesen Kanal gibt es nicht.", 404), false, de);
  assert.deepEqual([gone.advice, gone.again], ["Diesen Kanal gibt es nicht.", false]);
  const denied = loadFailure(apiError("Forbidden", 403), false, de);
  assert.deepEqual([denied.advice, denied.again], ["Dafür fehlt dir die Berechtigung.", false]);
});
