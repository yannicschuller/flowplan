// #1583: one waiting change reads in the singular, in every language.
import { test } from "node:test";
import assert from "node:assert/strict";
import { offlinePendingText } from "../modules/ui/offline-pending-text";
import { ensureCatalog } from "../modules/i18n/i18n-catalogs-server";
import { LOCALES, translate } from "../modules/i18n/i18n";

test("one change waits, two changes wait", () => {
  assert.equal(offlinePendingText(translate("de"), 1), "1 Offline-Änderung wartet auf die Verbindung");
  assert.equal(offlinePendingText(translate("de"), 2), "2 Offline-Änderungen warten auf die Verbindung");
  assert.equal(offlinePendingText(translate("en"), 1), "1 offline change is waiting for the connection");
  assert.equal(offlinePendingText(translate("en"), 2), "2 offline changes are waiting for the connection");
});
test("every language names the number once, and has its own words for one", async () => {
  for (const locale of LOCALES) {
    await ensureCatalog(locale);
    const t = translate(locale);
    for (const count of [1, 2, 5]) assert.deepEqual(offlinePendingText(t, count).match(/\d+/g), [String(count)], `${locale} ${count}`);
    if (!locale.startsWith("en")) assert.notEqual(offlinePendingText(t, 1), offlinePendingText(translate("en"), 1), locale);
  }
});
