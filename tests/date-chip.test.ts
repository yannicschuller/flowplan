// Date chips in documents (#983): what "@…" offers as a date (German and
// English, relative to a fixed day and zone), the chip's value, how it is
// shown, and its way through HTML, Yjs and Markdown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-date-chip-"));
const { dateChipPlace, dateChipSuggestions } = await import("../modules/documents/date-chip-parse");
const { journalDayQuery } = await import("../modules/shared/journal-links");
const { chipFromIso, chipInstant, chipIso, cleanDateChip, formatDateChip, chipFromField } = await import("../modules/document-model/date-chip");
const { htmlState, stateHtml } = await import("../modules/document-model/document-server");
const { htmlToMarkdown, markdownSource } = await import("../modules/import-export/markdown");
const { markdownToHtml } = await import("../modules/import-export/markdown-import");
const Y = await import("yjs");

// Monday, 7 December 2026, in Berlin.
const de = { today: "2026-12-07", locale: "de", zone: "Europe/Berlin" };
const en = { today: "2026-12-07", locale: "en", zone: "Europe/Berlin" };
const first = (query: string, context: { today: string; locale: string; zone: string; now?: number } = de) => {
  const found = dateChipSuggestions(query, context);
  return found.exact ? found.dates[0] : null;
};
const day = (date: string) => ({ date, time: "", zone: "" });
const at = (date: string, time: string, zone = "Europe/Berlin") => ({ date, time, zone });

test("German words for dates and times", () => {
  assert.deepEqual(first("heute"), day("2026-12-07"));
  assert.deepEqual(first("morgen"), day("2026-12-08"));
  assert.deepEqual(first("Übermorgen"), day("2026-12-09"));
  assert.deepEqual(first("gestern"), day("2026-12-06"));
  assert.deepEqual(first("nächsten Freitag"), day("2026-12-11"));
  assert.deepEqual(first("Freitag 14 Uhr"), at("2026-12-11", "14:00"));
  assert.deepEqual(first("morgen um 9:30"), at("2026-12-08", "09:30"));
  assert.deepEqual(first("in 3 Tagen"), day("2026-12-10"));
  assert.deepEqual(first("in zwei Wochen"), day("2026-12-21"));
  assert.deepEqual(first("24.12."), day("2026-12-24"));
  assert.deepEqual(first("3. Januar"), day("2027-01-03"));
  // A whole date only; the "@" may come along.
  assert.equal(first("morgen Einkauf"), null);
  assert.equal(first("Projekt"), null);
  assert.deepEqual(first("@morgen"), day("2026-12-08"));
});

test("English words for dates and times", () => {
  assert.deepEqual(first("today", en), day("2026-12-07"));
  assert.deepEqual(first("tomorrow", en), day("2026-12-08"));
  assert.deepEqual(first("yesterday", en), day("2026-12-06"));
  assert.deepEqual(first("next friday 2pm", en), at("2026-12-11", "14:00"));
  assert.deepEqual(first("in 3 days", en), day("2026-12-10"));
  assert.deepEqual(first("Dec 24 3:30 pm", en), at("2026-12-24", "15:30"));
  assert.deepEqual(first("12/24", en), day("2026-12-24"));
  assert.deepEqual(first("2027-02-28"), day("2027-02-28"));
  assert.equal(first("2027-02-30"), null);
});

test("a moment from now (#1266): the date chip with its time", () => {
  // Monday, 7 December 2026, 23:50 in Berlin.
  const now = Date.parse("2026-12-07T22:50:00Z");
  assert.deepEqual(first("in 30 min", { ...de, now }), at("2026-12-08", "00:20"));
  assert.deepEqual(first("in 2 hours", { ...en, now }), at("2026-12-08", "01:50"));
  assert.deepEqual(first("in einer Stunde", { ...de, now }), at("2026-12-08", "00:50"));
});

test("a word being typed offers its date after the other hits", () => {
  const typed = dateChipSuggestions("übermo", de);
  assert.equal(typed.exact, false);
  assert.deepEqual(typed.dates, [day("2026-12-09")]);
  // "tom": tomorrow; "fre": Friday (German and English agree, offered once).
  assert.deepEqual(dateChipSuggestions("tom", en).dates, [day("2026-12-08")]);
  assert.deepEqual(dateChipSuggestions("fre", de).dates, [day("2026-12-11")]);
  // Two letters are not enough ("Mo" may be Moritz).
  assert.deepEqual(dateChipSuggestions("mo", de).dates, []);
  // The date first, then words it starts.
  const both = dateChipSuggestions("mor", de);
  assert.deepEqual(both.dates, [day("2026-12-08")]);
});

test("where the dates go in the mention dialog", () => {
  // The order the dialog uses: "@heute"/"@today" (also while typed) keep
  // the journal link first, every other date is first itself.
  const place = (query: string) =>
    dateChipPlace({ exact: dateChipSuggestions(query, de).exact, journalToday: journalDayQuery(query, "2026-12-07", "2026-12-06")?.label === "today" });
  assert.equal(place("heute"), "after-journal");
  assert.equal(place("heu"), "after-journal");
  assert.equal(place("today"), "after-journal");
  assert.equal(place("tod"), "after-journal");
  assert.equal(place("morgen"), "first");
  assert.equal(place("Freitag 14 Uhr"), "first");
  assert.equal(place("in 3 Tagen"), "first");
  assert.equal(place("2026-12-24"), "first");
  // A journal day other than today does not move the date.
  assert.equal(place("gestern"), "first");
  assert.equal(place("übermo"), "after-pages");
  // "heu": today's chip is offered (below the journal link).
  assert.deepEqual(dateChipSuggestions("heu", de).dates, [day("2026-12-07")]);
});

test("the value: ISO text with the offset of its zone, and back", () => {
  assert.equal(chipIso(day("2026-12-08")), "2026-12-08");
  assert.equal(chipIso(at("2026-12-08", "14:00")), "2026-12-08T14:00+01:00");
  assert.equal(chipIso(at("2026-07-08", "14:00")), "2026-07-08T14:00+02:00");
  assert.equal(chipIso(at("2026-12-08", "14:00", "UTC")), "2026-12-08T14:00Z");
  assert.deepEqual(chipFromIso("2026-12-08T14:00+01:00", "Europe/Berlin"), at("2026-12-08", "14:00"));
  // The moment counts: written with another offset, read in the named zone.
  assert.deepEqual(chipFromIso("2026-12-08T13:00Z", "Europe/Berlin"), at("2026-12-08", "14:00"));
  // Without a zone the offset is kept as one; without either, a fallback.
  assert.deepEqual(chipFromIso("2026-12-08T09:00-05:00"), at("2026-12-08", "09:00", "-05:00"));
  assert.deepEqual(chipFromIso("2026-12-08T09:00", undefined, "UTC"), at("2026-12-08", "09:00", "UTC"));
  assert.equal(chipFromIso("2026-02-30"), null);
  assert.equal(chipFromIso("morgen"), null);
  // A time needs a zone; a broken zone leaves the day.
  assert.deepEqual(cleanDateChip({ date: "2026-12-08", time: "14:00", zone: "Mars/Olympus" }), day("2026-12-08"));
  assert.equal(chipInstant(at("2026-12-08", "14:00")), Date.parse("2026-12-08T13:00:00Z"));
  assert.equal(chipInstant(at("2026-12-08", "09:00", "-05:00")), Date.parse("2026-12-08T14:00:00Z"));
  // The date field's answers (modules/ui/ui/date-input.tsx).
  assert.deepEqual(chipFromField("2026-12-09", "Europe/Berlin"), day("2026-12-09"));
  assert.deepEqual(chipFromField("2026-12-09T08:30:00Z", "Europe/Berlin"), at("2026-12-09", "09:30"));
  assert.equal(chipFromField("", "Europe/Berlin"), null);
});

test("ISO dates, translated weekdays and 24-hour time in the reader’s zone", () => {
  const today = "2026-12-07";
  assert.equal(formatDateChip(day("2026-12-08"), { tag: "de-DE", zone: "Europe/Berlin", today }).label, "2026-12-08 (Di)");
  assert.equal(formatDateChip(day("2027-01-08"), { tag: "de-DE", zone: "Europe/Berlin", today }).label, "2027-01-08 (Fr)");
  assert.equal(formatDateChip(day("2026-12-08"), { tag: "en-GB", zone: "Europe/Berlin", today }).label, "2026-12-08 (Tue)");
  const meeting = at("2026-12-08", "14:00");
  assert.equal(formatDateChip(meeting, { tag: "de-DE", zone: "Europe/Berlin", today }).label, "2026-12-08 (Di) 14:00");
  assert.match(formatDateChip(meeting, { tag: "en-US", zone: "Europe/Berlin", today }).label, /^2026-12-08 \(Tue\) 14:00$/);
  // A reader in New York sees the same moment in their time, the tooltip
  // also the time as written.
  const away = formatDateChip(meeting, { tag: "en-US", zone: "America/New_York", today });
  assert.match(away.label, /^2026-12-08 \(Tue\) 08:00$/);
  assert.match(away.title, /Europe\/Berlin/);
  assert.doesNotMatch(formatDateChip(meeting, { tag: "de-DE", zone: "Europe/Berlin", today }).title, /Europe\/Berlin/);
});

const canonical = (html: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  return stateHtml(doc);
};
const timed = '<time data-date-chip datetime="2026-12-08T14:00+01:00" data-zone="Europe/Berlin">2026-12-08T14:00+01:00</time>';
const plain = '<time data-date-chip datetime="2026-12-09">2026-12-09</time>';

test("the chip is stored as <time> and survives the collaborative document", () => {
  const html = canonical(`<p>Treffen ${timed} und ${plain}.</p>`);
  assert.equal(html, `<p>Treffen ${timed} und ${plain}.</p>`);
  // What is shown in the stored text does not matter; datetime does.
  assert.equal(canonical('<p><time data-date-chip datetime="2026-12-09">Mi., 9. Dez.</time></p>'), `<p>${plain}</p>`);
  // Broken values, scripts in attributes and plain <time> are no chips.
  assert.equal(canonical('<p><time data-date-chip datetime="2026-13-01">x</time> <time datetime="2026-12-09">y</time></p>'), "<p>x y</p>");
  assert.equal(canonical('<p><time data-date-chip datetime="2026-12-09" onclick="alert(1)">y</time></p>'), `<p>${plain}</p>`);
});

test("Markdown: ISO text, a directive for MCP, HTML in the source view", () => {
  const html = canonical(`<p>Treffen ${timed} und ${plain}</p>`);
  const context = { url: (u: string) => u, linked: () => null };
  assert.equal(htmlToMarkdown(html, context).trim(), "Treffen 2026-12-08T14:00+01:00 und 2026-12-09");
  const directives = htmlToMarkdown(html, context, { directives: true }).trim();
  assert.equal(directives, "Treffen :date[2026-12-08T14:00+01:00]{zone=Europe/Berlin} und :date[2026-12-09]");
  // Read back: the same chips, in any import.
  assert.equal(canonical(markdownToHtml(directives, (href) => href)), html);
  const source = markdownSource(html);
  const back = markdownToHtml(source.markdown, (href) => href, { source: true, blocks: (index) => source.blocks[index]?.html ?? null });
  assert.equal(canonical(back), html);
  // A label that is no date stays text.
  assert.equal(canonical(markdownToHtml(":date[bald]", (href) => href)), "<p>:date[bald]</p>");
});
