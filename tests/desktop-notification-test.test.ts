// "Testbenachrichtigung auf diesem Computer" (flowplan#1241): what the push
// settings say after the desktop app's own test, and that the button only
// shows where the app has the method.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { desktopTestText } from "../modules/notifications/ui/desktop-notification-test";

const t = ((_de: string, en: string) => en) as Parameters<typeof desktopTestText>[0];

test("the answer names what happened and where the system's switches are", () => {
  const shown = desktopTestText(t, { supported: true, shown: true, enabled: true }, "win32");
  assert.match(shown, /handed to the system/);
  assert.match(shown, /Settings → System → Notifications/);
  assert.doesNotMatch(shown, /turned off/);
  assert.match(desktopTestText(t, { supported: true, shown: true, enabled: true }, "darwin"), /System Settings → Notifications → Flowplan/);
  assert.match(desktopTestText(t, { supported: true, shown: false, enabled: true }, "linux"), /refused/);
  assert.match(desktopTestText(t, { supported: false, shown: false, enabled: true }, "linux"), /does not show notifications/);
  assert.match(desktopTestText(t, { supported: true, shown: true, enabled: false }, "win32"), /turned off/, "the app's own switch is off");
  assert.match(desktopTestText(t, { supported: true, shown: false, enabled: true, throttled: true }, "win32"), /wait a moment/);
});

test("the button only where the desktop app has the test; the push test says it misses the app", () => {
  const source = readFileSync("modules/notifications/ui/push-settings.tsx", "utf8");
  assert.match(source, /const desktopTest = desktop && desktop !== "old" \? desktop\.notifications\?\.test : undefined;/);
  assert.match(source, /\{desktopTest && \(/);
  assert.match(source, /This test does not reach the desktop app/);
});
