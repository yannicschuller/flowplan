import { test } from "node:test";
import assert from "node:assert/strict";
import { dateChipSuggestions } from "../modules/editor-kit/date-chip-parse";
import { englishMessage } from "../modules/i18n/i18n-errors";
import { translatorFor } from "../modules/i18n/i18n-labels";
import { saveStatusOf } from "../modules/i18n/save-status";
import { parseIssueUrl } from "../modules/shared/issue-link-url";
import { decode } from "../modules/shared/xml-entities";

const PROTOTYPE_WORDS = ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"];

test("the date chip reads words of the object prototype as no date", () => {
  const context = { today: "2026-12-07", locale: "de", zone: "Europe/Berlin" };
  for (const word of PROTOTYPE_WORDS) assert.deepEqual(dateChipSuggestions(word, context), { exact: false, dates: [] });
  assert.deepEqual(dateChipSuggestions("gestern", context).dates[0], { date: "2026-12-06", time: "", zone: "" });
});

test("a server message named like a prototype member stays as it is", () => {
  for (const word of PROTOTYPE_WORDS) assert.equal(englishMessage(word), word);
  assert.equal(englishMessage("Nachricht nicht gefunden."), "Message not found.");
});

test("a label named like a prototype member stays as it is", () => {
  const t = translatorFor("en");
  for (const word of PROTOTYPE_WORDS) assert.equal(t(word), word);
  assert.equal(t("Gestern"), "Yesterday");
});

test("a save status named like a prototype member is none", () => {
  for (const word of PROTOTYPE_WORDS) assert.equal(saveStatusOf(word), null);
  assert.equal(saveStatusOf("Gespeichert"), "saved");
});

test("an issue link on a host named like a prototype member needs an allowed host", () => {
  for (const host of ["constructor", "__proto__"]) assert.equal(parseIssueUrl(`https://${host}/acme/app/issues/5`), null);
  assert.equal(parseIssueUrl("https://constructor/acme/app/issues/5", { allowedHosts: ["constructor"] })?.host, "constructor");
  assert.equal(parseIssueUrl("https://github.com/acme/app/issues/5")?.url, "https://github.com/acme/app/issues/5");
});

test("an XML entity named like a prototype member stays as it is", () => {
  assert.equal(decode("a &constructor; b &toString; c"), "a &constructor; b &toString; c");
  assert.equal(decode("&lt;x&gt; &amp; &#65;"), "<x> & A");
});
