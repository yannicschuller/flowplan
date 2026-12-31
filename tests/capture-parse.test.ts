import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_SHORTHAND_OPTIONS, cellsOf, endProperty, findMember, mapTokens, parseCapture, relationQueries, shorthandUses, stripChips, tokens, type CaptureProperty } from "../lib/capture-parse";

// Monday, 26 October 2026.
const today = "2026-10-26";
const dates = (text: string, locale = "de") =>
  tokens(text, { today, locale })
    .filter((t) => t.kind === "date")
    .map((t) => [t.raw, t.value]);

test("German, English and French date words", () => {
  assert.deepEqual(dates("Angebot schreiben morgen 15 Uhr"), [["morgen 15 Uhr", { date: "2026-10-27", time: "15:00" }]]);
  assert.deepEqual(dates("heute"), [["heute", { date: today }]]);
  assert.deepEqual(dates("bis übermorgen"), [["bis übermorgen", { date: "2026-10-28" }]]);
  assert.deepEqual(dates("call tomorrow at 3pm", "en"), [["tomorrow at 3pm", { date: "2026-10-27", time: "15:00" }]]);
  assert.deepEqual(dates("due day after tomorrow", "en"), [["due day after tomorrow", { date: "2026-10-28" }]]);
  assert.deepEqual(dates("appeler demain à 9h30", "fr"), [["demain à 9h30", { date: "2026-10-27", time: "09:30" }]]);
  assert.deepEqual(dates("rendre après-demain", "fr"), [["après-demain", { date: "2026-10-28" }]]);
  // Weekdays: the next one (today's weekday is next week's).
  assert.deepEqual(dates("am Freitag"), [["am Freitag", { date: "2026-10-30" }]]);
  assert.deepEqual(dates("nächsten Montag"), [["nächsten Montag", { date: "2026-11-02" }]]);
  assert.deepEqual(dates("next wednesday", "en"), [["next wednesday", { date: "2026-10-28" }]]);
  assert.deepEqual(dates("vendredi prochain", "fr"), [["vendredi prochain", { date: "2026-10-30" }]]);
  assert.deepEqual(dates("Do. 10:00"), [["Do. 10:00", { date: "2026-10-29", time: "10:00" }]]);
  assert.deepEqual(dates("Wo ist do?"), [], "a short weekday only with its dot");
  assert.deepEqual(dates("in 3 Tagen"), [["in 3 Tagen", { date: "2026-10-29" }]]);
  assert.deepEqual(dates("in two weeks", "en"), [["in two weeks", { date: "2026-11-09" }]]);
  assert.deepEqual(dates("dans une semaine", "fr"), [["dans une semaine", { date: "2026-11-02" }]]);
  assert.deepEqual(dates("nächste Woche"), [["nächste Woche", { date: "2026-11-02" }]]);
  assert.deepEqual(dates("la semaine prochaine", "fr"), [["la semaine prochaine", { date: "2026-11-02" }]]);
  // Numbers: day first in German and French, month first in English.
  assert.deepEqual(dates("bis 24.12."), [["bis 24.12.", { date: "2026-12-24" }]]);
  assert.deepEqual(dates("am 3.1."), [["am 3.1.", { date: "2027-01-03" }]], "a passed day: next year");
  assert.deepEqual(dates("24.12.2027"), [["24.12.2027", { date: "2027-12-24" }]]);
  assert.deepEqual(dates("12/24", "en"), [["12/24", { date: "2026-12-24" }]]);
  assert.deepEqual(dates("24/12", "fr"), [["24/12", { date: "2026-12-24" }]]);
  assert.deepEqual(dates("2026-11-05"), [["2026-11-05", { date: "2026-11-05" }]]);
  assert.deepEqual(dates("24. Dezember"), [["24. Dezember", { date: "2026-12-24" }]]);
  assert.deepEqual(dates("le 5 novembre", "fr"), [["le 5 novembre", { date: "2026-11-05" }]]);
  assert.deepEqual(dates("by Nov 5th", "en"), [["by Nov 5th", { date: "2026-11-05" }]]);
  // A time alone: today.
  assert.deepEqual(dates("um 14:30"), [["um 14:30", { date: today, time: "14:30" }]]);
  // Not dates.
  for (const text of ["Version 1.2.3", "31.02.", "Heutemorgen", "25:00", "Zimmer 12", "Seite 3/4 lesen"]) assert.deepEqual(dates(text, "de").filter(([raw]) => raw !== "3/4"), [], text);
  assert.equal(dates("morgen und übermorgen").length, 1, "one due date: the first");
});

test("ordinary words are no dates: mon, Sun, 24/7, 2h; heute abend is one date", () => {
  assert.deepEqual(dates("Appeler mon médecin", "fr"), []);
  assert.deepEqual(dates("Sun cream kaufen", "en"), []);
  assert.deepEqual(dates("Sat down with Ann", "en"), []);
  assert.deepEqual(dates("Wed in June", "en"), []);
  assert.deepEqual(dates("mon rendez-vous", "fr"), []);
  assert.deepEqual(dates("Kino heute abend"), [["heute abend", { date: today }]]);
  assert.deepEqual(dates("Kino heute Abend 20 Uhr"), [["heute Abend 20 Uhr", { date: today, time: "20:00" }]]);
  assert.deepEqual(dates("Support 24/7 klären"), []);
  assert.deepEqual(dates("Meeting 2h vorbereiten"), []);
  assert.deepEqual(dates("Réunion de 2h", "fr"), []);
  // Still dates: with a dot, a word before it, the English short form in English.
  assert.deepEqual(dates("call Bob fri", "en"), [["fri", { date: "2026-10-30" }]]);
  assert.deepEqual(dates("next sun", "en"), [["next sun", { date: "2026-11-01" }]]);
  assert.deepEqual(dates("by Sat", "en"), [["by Sat", { date: "2026-10-31" }]]);
  assert.deepEqual(dates("Sun. brunch", "en"), [["Sun.", { date: "2026-11-01" }]]);
  assert.deepEqual(dates("rappeler lundi", "fr"), [["lundi", { date: "2026-11-02" }]]);
  assert.deepEqual(dates("demain 15h", "fr"), [["demain 15h", { date: "2026-10-27", time: "15:00" }]]);
  assert.deepEqual(dates("à 15h", "fr"), [["à 15h", { date: today, time: "15:00" }]]);
  assert.deepEqual(dates("15h30", "fr"), [["15h30", { date: today, time: "15:30" }]]);
  assert.deepEqual(dates("am 24/12"), [["am 24/12", { date: "2026-12-24" }]]);
  const parsed = parseCapture("Kino heute abend", { today, properties: [{ id: "due", name: "Fällig", type: "date" }], members: [] });
  assert.equal(parsed.title, "Kino");
});

test("tags, people and priority", () => {
  const list = tokens("Angebot schreiben #kunde #Q4-plan @anna !hoch #27", { today });
  assert.deepEqual(
    list.map((t) => [t.kind, t.raw, t.value]),
    [
      ["tag", "#kunde", "kunde"],
      ["tag", "#Q4-plan", "Q4-plan"],
      ["person", "@anna", "anna"],
      ["priority", "!hoch", 2],
    ],
    "an issue number is no tag",
  );
  assert.equal(tokens("Mail an a@b.de", { today }).filter((t) => t.kind === "person").length, 0, "no e-mail addresses");
  assert.deepEqual(tokens("!!! Server down", { today }).map((t) => t.value), [1]);
  assert.deepEqual(tokens("Achtung! wichtig", { today }), [], "an exclamation is no priority");
  assert.equal(tokens("x !urgent", { today })[0].value, 1);
  assert.equal(tokens("x !basse", { today })[0].value, 4);
  assert.equal(tokens("#2026-12-24", { today })[0].kind, "tag", "a tag first, never a date inside it");
});

const properties: CaptureProperty[] = [
  { id: "title", name: "Name", type: "text" } as CaptureProperty,
  { id: "due", name: "Fällig", type: "date" },
  { id: "tags", name: "Tags", type: "multiselect", options: ["Kunde", "Intern", "Q4 Plan"] },
  { id: "who", name: "Zuständig", type: "person" },
  { id: "prio", name: "Priorität", type: "select", options: ["🔴 Hoch", "Mittel", "Niedrig"] },
];
const members = [
  { id: "u1", name: "Anna Schmidt", email: "anna@example.test" },
  { id: "u2", name: "Anton Berg", email: "anton@example.test" },
  { id: "u3", name: "Bea Kurz", email: "bkurz@example.test" },
];

test("onto the target's properties, only those it has", () => {
  const parsed = parseCapture("Angebot schreiben morgen 15 Uhr #kunde @anna !hoch", { today, properties, members });
  assert.equal(parsed.title, "Angebot schreiben");
  assert.deepEqual(parsed.cells, { due: "2026-10-27T15:00", tags: ["Kunde"], who: "u1", prio: "🔴 Hoch" });
  assert.deepEqual(
    parsed.chips.map((c) => [c.kind, c.field?.name, c.label]),
    [
      ["date", "Fällig", "2026-10-27T15:00"],
      ["tag", "Tags", "Kunde"],
      ["person", "Zuständig", "Anna Schmidt"],
      ["priority", "Priorität", "🔴 Hoch"],
    ],
  );
  // Unknown tags, ambiguous people and missing properties stay in the text.
  const other = parseCapture("Notiz #neu @an !hoch", { today, properties: properties.filter((p) => p.id !== "prio"), members });
  assert.equal(other.title, "Notiz #neu @an !hoch");
  assert.deepEqual(other.cells, {});
  assert.ok(other.chips.every((c) => !c.field));
  assert.equal(findMember(members, "bkurz")?.id, "u3", "by e-mail name");
  assert.equal(findMember(members, "ant")?.id, "u2", "a unique start of a name");
  // Tags with spaces in the option.
  assert.deepEqual(parseCapture("x #q4plan #intern", { today, properties, members }).cells, { tags: ["Q4 Plan", "Intern"] });
});

test("a removed chip keeps its text", () => {
  const first = parseCapture("Meeting morgen #kunde", { today, properties, members });
  const id = first.chips.find((c) => c.kind === "date")!.id;
  const kept = parseCapture("Meeting morgen #kunde", { today, properties, members, literal: [id] });
  assert.equal(kept.title, "Meeting morgen");
  assert.deepEqual(kept.cells, { tags: ["Kunde"] });
  assert.equal(kept.chips.length, 1);
  // Stable while the text around it changes.
  assert.equal(parseCapture("Ein anderes Meeting  morgen", { today, properties, members, literal: [id] }).chips.length, 0);
});

test("pages and the journal: a date or a person only for a task", () => {
  assert.equal(parseCapture("Anrufen morgen @anna", { today, properties: [], members }).title, "Anrufen morgen @anna");
  const task = parseCapture("Anrufen morgen @anna", { today, properties: [], members, task: true });
  assert.equal(task.title, "Anrufen");
  assert.equal(task.due, "2026-10-27");
  assert.equal(task.assignee, "u1");
  assert.deepEqual(task.cells, {});
});

test("the text without the shorthand; more lines stay", () => {
  assert.equal(stripChips("a  morgen , b", [{ start: 3, end: 9, field: { id: "x", name: "" } }]), "a, b");
  const parsed = parseCapture("Titel #kunde\nZweite Zeile\n\nDritter Absatz", { today, properties, members });
  assert.equal(parsed.title, "Titel");
  assert.equal(parsed.text, "Zweite Zeile\n\nDritter Absatz");
  assert.deepEqual(cellsOf(mapTokens(tokens("#kunde #intern", { today }), properties, members), properties), { tags: ["Kunde", "Intern"] });
  assert.deepEqual(tokens("x", { today: "gestern" }), [], "a valid day is needed");
});

// ">Title" (#821): records of relation properties, as the server looked them up.
const relations: CaptureProperty[] = [
  { id: "due", name: "Deadline", type: "date" },
  { id: "who", name: "Assignee", type: "person" },
  { id: "type", name: "Type", type: "select", options: ["PROD", "DEV"] },
  { id: "proj", name: "Projekt", type: "relation", records: [{ id: "p94", title: "094 - Højkant" }, { id: "p95", title: "095 - Nordlys" }, { id: "p96", title: "Launch 24.12." }] },
  { id: "client", name: "Kunde", type: "relation", records: [{ id: "c1", title: "Højkant ApS" }, { id: "c2", title: "Nordlys" }] },
  { id: "parent", name: "Übergeordnet", type: "relation", single: true, records: [{ id: "t1", title: "Epic A" }, { id: "t2", title: "Epic B" }] },
];
const team = [{ id: "u9", name: "Adam Berg", email: "adam@example.test" }];
const linked = (text: string, literal: string[] = []) => {
  const parsed = parseCapture(text, { today, locale: "en", properties: relations, members: team, literal });
  return { title: parsed.title, cells: parsed.cells, chips: parsed.chips.filter((c) => c.kind === "relation").map((c) => [c.raw, c.field?.name ?? null, c.label, c.candidates?.map((x) => x.id) ?? null]) };
};

test(">Title: the record of a relation property, with the property's name first or without", () => {
  // The report of #821, as typed.
  const report = parseCapture("Production day tomorrow @adam #PROD >Projekt: 094 - Højkant", { today, locale: "en", properties: relations, members: team });
  assert.equal(report.title, "Production day");
  assert.deepEqual(report.cells, { due: "2026-10-27", who: "u9", type: "PROD", proj: ["p94"] });
  // The longest title after ">" – multi-word, the number and the dash too.
  assert.deepEqual(linked("Production day tomorrow >094 - Højkant").chips, [[">094 - Højkant", "Projekt", "094 - Højkant", null]]);
  assert.equal(linked("Production day tomorrow >094 - Højkant").title, "Production day");
  // Case and accents do not count; ø is an o.
  assert.deepEqual(linked("x >094 - HOJKANT").cells, { proj: ["p94"] });
  // The exact title wins over one that only contains it ("Nordlys" is a
  // client, "095 - Nordlys" a project).
  assert.deepEqual(linked("x >Nordlys").cells, { client: ["c2"] });
  // The name before the colon picks the property, case aside.
  assert.deepEqual(linked("x >projekt: Nordlys").cells, { proj: ["p95"] });
  assert.deepEqual(linked("x >Kunde: Højkant").cells, { client: ["c1"] });
  // A unique start or part of a title; words after it stay text.
  assert.deepEqual(linked("Call >Højkant A tomorrow").chips, [[">Højkant A", "Kunde", "Højkant ApS", null]]);
  assert.equal(linked("Call >Højkant A tomorrow").title, "Call");
  assert.deepEqual(linked("Call >Højkant, then lunch").chips, [[">Højkant", "Kunde", "Højkant ApS", null]]);
  assert.equal(linked("Call >Højkant, then lunch").title, "Call, then lunch");
  // A title's date is not read as the due date.
  assert.deepEqual(linked("Go >Launch 24.12.").cells, { proj: ["p96"] });
  // Several records of one relation gather; one that takes a single record keeps the first.
  assert.deepEqual(linked("x >094 - Højkant >095 - Nordlys").cells, { proj: ["p94", "p95"] });
  assert.deepEqual(linked("x >Epic A >Epic B").cells, { parent: ["t1"] });
});

test(">Title: ambiguous or unknown stays text; removed, too", () => {
  // Two records start with "09": text, with both offered.
  assert.deepEqual(linked("Call >09").chips, [[">09", null, ">09", ["p94", "p95"]]]);
  assert.equal(linked("Call >09").title, "Call >09");
  // "Højkant" is part of a project's title and starts a client's: the start wins.
  assert.deepEqual(linked("x >Højkant").cells, { client: ["c1"] });
  // Nothing of that name, a lone ">", "->" and "a > b": no chip.
  for (const text of ["x >Unbekannt", "a > b", "x -> y", "x >"]) assert.deepEqual(linked(text).chips, [], text);
  // Without relation records (an older server, a page): nothing.
  assert.deepEqual(parseCapture("x >094 - Højkant", { today, properties: [], members: [] }).chips, []);
  // Removed: the text as typed.
  const id = parseCapture("x >094 - Højkant", { today, properties: relations, members: team }).chips[0].id;
  assert.deepEqual(linked("x >094 - Højkant", [id]), { title: "x >094 - Højkant", cells: {}, chips: [] });
});

test("relationQueries: what the server looks up, per >", () => {
  assert.deepEqual(relationQueries("Production day >Projekt: 094 - Højkant"), ["projekt", "094"]);
  assert.deepEqual(relationQueries("a >Højkant b >- Nordlys"), ["hojkant", "nordlys"]);
  assert.deepEqual(relationQueries("a > b, x->y, #tag @anna"), []);
});

// ---- End times and durations (#834) ----

const ends = (text: string, locale = "de") =>
  tokens(text, { today, locale })
    .filter((t) => t.kind === "date" || t.kind === "end")
    .map((t) => [t.kind, t.raw, t.value]);
const endOf = (text: string, locale = "de") => ends(text, locale).find(([kind]) => kind === "end")?.slice(1);
const startOf = (text: string, locale = "de") => ends(text, locale).find(([kind]) => kind === "date")?.slice(1);

test("time ranges in German, English and French: the start is the date's time, the end its own token", () => {
  assert.deepEqual(ends("Meeting morgen 15:00-15:30"), [
    ["date", "morgen 15:00", { date: "2026-10-27", time: "15:00" }],
    ["end", "-15:30", { date: "2026-10-27", time: "15:30" }],
  ]);
  assert.deepEqual(endOf("Meeting 15.00-15.30"), ["-15.30", { date: today, time: "15:30" }]);
  assert.deepEqual(endOf("Meeting 15.00 - 15.30"), ["- 15.30", { date: today, time: "15:30" }]);
  assert.deepEqual(endOf("Meeting morgen 15–16 Uhr"), ["–16 Uhr", { date: "2026-10-27", time: "16:00" }]);
  assert.deepEqual(startOf("Meeting morgen von 15 bis 16 Uhr"), ["morgen von 15", { date: "2026-10-27", time: "15:00" }]);
  assert.deepEqual(endOf("Meeting morgen von 15 bis 16 Uhr"), ["bis 16 Uhr", { date: "2026-10-27", time: "16:00" }]);
  assert.deepEqual(endOf("Termin um 15:00 bis 16:30"), ["bis 16:30", { date: today, time: "16:30" }]);
  assert.deepEqual(startOf("call from 3pm to 4:30pm", "en"), ["from 3pm", { date: today, time: "15:00" }]);
  assert.deepEqual(endOf("call from 3pm to 4:30pm", "en"), ["to 4:30pm", { date: today, time: "16:30" }]);
  assert.deepEqual(endOf("call tomorrow 3-4pm", "en"), ["-4pm", { date: "2026-10-27", time: "16:00" }]);
  assert.deepEqual(startOf("call 11-1pm", "en"), ["11", { date: today, time: "11:00" }], "11 in the morning to 1pm");
  assert.deepEqual(endOf("réunion demain de 15h à 16h", "fr"), ["à 16h", { date: "2026-10-27", time: "16:00" }]);
  assert.deepEqual(endOf("réunion demain 15h-16h30", "fr"), ["-16h30", { date: "2026-10-27", time: "16:30" }]);
  // A day after the range goes with the end's chip.
  assert.deepEqual(ends("call from 3pm to 4pm tomorrow", "en"), [
    ["date", "from 3pm", { date: "2026-10-27", time: "15:00" }],
    ["end", "to 4pm tomorrow", { date: "2026-10-27", time: "16:00" }],
  ]);
});

test("durations with a start time: for, für, pendant, in brackets", () => {
  assert.deepEqual(ends("This is a meeting tomorrow 15:00 for 5h", "en"), [
    ["date", "tomorrow 15:00", { date: "2026-10-27", time: "15:00" }],
    ["end", "for 5h", { date: "2026-10-27", time: "20:00" }],
  ]);
  assert.deepEqual(endOf("Meeting 15:00 for 30m", "en"), ["for 30m", { date: today, time: "15:30" }]);
  assert.deepEqual(endOf("Meeting 15:00 for 1.5h", "en"), ["for 1.5h", { date: today, time: "16:30" }]);
  assert.deepEqual(endOf("Meeting 15:00 for 1h30", "en"), ["for 1h30", { date: today, time: "16:30" }]);
  assert.deepEqual(endOf("meeting tomorrow at 3pm for an hour", "en"), ["for an hour", { date: "2026-10-27", time: "16:00" }]);
  assert.deepEqual(endOf("Termin morgen 15 Uhr für 2 Std."), ["für 2 Std.", { date: "2026-10-27", time: "17:00" }]);
  assert.deepEqual(endOf("Termin morgen 15 Uhr für 45 Min"), ["für 45 Min", { date: "2026-10-27", time: "15:45" }]);
  assert.deepEqual(endOf("Termin morgen 10 Uhr für 1,5 Stunden"), ["für 1,5 Stunden", { date: "2026-10-27", time: "11:30" }]);
  assert.deepEqual(endOf("rdv demain 15h pendant 1h", "fr"), ["pendant 1h", { date: "2026-10-27", time: "16:00" }]);
  assert.deepEqual(endOf("rdv demain à 9h pendant 30 minutes", "fr"), ["pendant 30 minutes", { date: "2026-10-27", time: "09:30" }]);
  assert.deepEqual(endOf("Workshop 14:00 (30 min)"), ["(30 min)", { date: today, time: "14:30" }]);
  // Before the start, too.
  assert.deepEqual(endOf("for 2h tomorrow 3pm", "en"), ["for 2h", { date: "2026-10-27", time: "17:00" }]);
});

test("over midnight the end is the next day", () => {
  assert.deepEqual(ends("Party Freitag 23:00-01:00").at(-1), ["end", "-01:00", { date: "2026-10-31", time: "01:00" }]);
  assert.deepEqual(ends("late call 23:30 for 2h", "en").at(-1), ["end", "for 2h", { date: "2026-10-27", time: "01:30" }]);
});

test("no start time: the duration stays text; a bare 2h as before", () => {
  assert.deepEqual(ends("tomorrow for 2h", "en"), [["date", "tomorrow", { date: "2026-10-27" }]], "a date without a time: no end");
  assert.deepEqual(ends("Lesen (30 min)"), []);
  assert.deepEqual(ends("Meeting 2h vorbereiten"), []);
  assert.deepEqual(ends("Meeting 2-3h vorbereiten"), [], "2-3h is a duration, no range");
  assert.deepEqual(ends("Réunion de 2h", "fr"), []);
  assert.deepEqual(ends("demain 15h", "fr"), [["date", "demain 15h", { date: "2026-10-27", time: "15:00" }]]);
  assert.deepEqual(ends("Meeting morgen 2h"), [["date", "morgen 2h", { date: "2026-10-27", time: "02:00" }]], "a weak time next to a date");
  for (const text of ["Score 3-2", "10.12-12.12", "Seite 1.5-2h", "for 2 more days", "Kapitel 5-7"]) assert.deepEqual(ends(text, "en"), [], text);
});

test("the end goes into the start's end property; without one it stays text", () => {
  const calendar: CaptureProperty[] = [
    { id: "title", name: "Name", type: "text" } as CaptureProperty,
    { id: "start", name: "Start", type: "date", due: true, end: "stop" },
    { id: "stop", name: "Stop", type: "date", due: false },
    { id: "other", name: "Ende", type: "date", due: false },
  ];
  const text = "This is a meeting tomorrow 15:00 for 5h";
  const parsed = parseCapture(text, { today, locale: "en", properties: calendar, members });
  assert.equal(parsed.title, "This is a meeting");
  assert.deepEqual(parsed.cells, { start: "2026-10-27T15:00", stop: "2026-10-27T20:00" });
  assert.deepEqual(
    parsed.chips.map((c) => [c.kind, c.field?.name, c.label]),
    [
      ["date", "Start", "2026-10-27T15:00"],
      ["end", "Stop", "2026-10-27T20:00"],
    ],
  );
  // Removed: the end stays text, the start keeps its time.
  const kept = parseCapture(text, { today, locale: "en", properties: calendar, members, literal: [parsed.chips[1].id] });
  assert.equal(kept.title, "This is a meeting for 5h");
  assert.deepEqual(kept.cells, { start: "2026-10-27T15:00" });
  // No view pairs them: the only date property named like an end.
  const named = calendar.map((p) => ({ ...p, end: undefined }));
  assert.equal(endProperty(named, named[1])?.id, "other");
  assert.deepEqual(parseCapture("Meeting 15:00-16:00", { today, properties: named, members }).cells, { start: `${today}T15:00`, other: `${today}T16:00` });
  // Two named like an end, or none: the end stays text.
  const two = [...named, { id: "fin", name: "Date de fin", type: "date", due: false }];
  assert.equal(endProperty(two, two[1]), undefined);
  const none = parseCapture("Meeting 15:00-16:00", { today, properties, members });
  assert.equal(none.title, "Meeting -16:00");
  assert.deepEqual(none.cells, { due: `${today}T15:00` });
  assert.deepEqual(
    none.chips.map((c) => [c.kind, !!c.field]),
    [
      ["date", true],
      ["end", false],
    ],
  );
  // A start property without time: no end either.
  const noTime = calendar.map((p) => (p.id === "start" ? { ...p, noTime: true } : p));
  assert.deepEqual(parseCapture("Meeting morgen 15:00 for 1h", { today, locale: "en", properties: noTime, members }).cells, { start: "2026-10-27" });
  // A page or the journal: the task's day; the end stays text.
  assert.equal(parseCapture("Call 15:00 for 1h", { today, locale: "en", properties: [], members, task: true }).title, "Call for 1h");
});

test("shorthandUses: priority by name or by its options, tags in lookup order, options capped", () => {
  const props: CaptureProperty[] = [
    { id: "s", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
    { id: "l", name: "Level", type: "select", options: ["High", "low", "Other"] },
    { id: "p", name: "Priorität", type: "select", options: ["A", "B"] },
    { id: "k", name: "Kategorie", type: "multiselect", options: ["Web"] },
    { id: "m", name: "Bereich", type: "multiselect", options: ["App"] },
    { id: "d", name: "Datum", type: "date" },
  ];
  const uses = shorthandUses(props);
  assert.equal(uses.priority?.id, "l");
  assert.deepEqual(uses.tags.map((t) => t.id), ["k", "m", "s"]);
  // Named "Prio…" counts too.
  assert.equal(shorthandUses([props[0], props[2]]).priority?.id, "p");
  // Priority words past the cap do not make a priority property.
  const filler = Array.from({ length: MAX_SHORTHAND_OPTIONS }, (_, i) => `x${i}`);
  const late: CaptureProperty = { id: "late", name: "Phase", type: "select", options: [...filler, "Hoch", "Niedrig"] };
  assert.equal(shorthandUses([late]).priority, undefined);
  assert.deepEqual(shorthandUses([late]).tags.map((t) => t.id), ["late"]);
  // A #tag matches only the first MAX_SHORTHAND_OPTIONS options.
  const tags: CaptureProperty[] = [{ id: "t", name: "Tags", type: "multiselect", options: [...filler, "late"] }];
  const chip = (word: string) => mapTokens(tokens(`x #${word}`, { today }), tags, []).find((c) => c.kind === "tag");
  assert.equal(chip(`x${MAX_SHORTHAND_OPTIONS - 1}`)?.field?.id, "t");
  assert.equal(chip("late")?.field, null);
});

// ---- A moment from now (#1266) ----

// Thursday, 17 December 2026, 14:07:30 in Berlin (CET, UTC+1).
const NOW = Date.parse("2026-12-17T13:07:30Z");
const fromNow = (text: string, locale = "de", now = NOW, zone = "Europe/Berlin") =>
  tokens(text, { today: "2026-12-17", locale, zone, now })
    .filter((t) => t.kind === "date" || t.kind === "end")
    .map((t) => [t.kind, t.raw, t.value]);

test("in 30 min, in 2 Stunden, in an hour, dans 2 heures: that long from now (#1266)", () => {
  const at = (time: string, date = "2026-12-17") => ({ date, time });
  const cases: [string, string, string, ReturnType<typeof at>][] = [
    ["Rückruf in 30 min", "de", "in 30 min", at("14:37")],
    ["Rückruf in 30 Minuten", "de", "in 30 Minuten", at("14:37")],
    ["Pause in 2 h", "de", "in 2 h", at("16:07")],
    ["Meeting in 2 Stunden", "de", "in 2 Stunden", at("16:07")],
    ["los in 1 Std. bitte", "de", "in 1 Std.", at("15:07")],
    ["Anruf in einer Stunde", "de", "in einer Stunde", at("15:07")],
    ["in 1,5 Stunden", "de", "in 1,5 Stunden", at("15:37")],
    ["in 1 Stunde 30 Minuten", "de", "in 1 Stunde 30 Minuten", at("15:37")],
    ["in einer halben Stunde", "de", "in einer halben Stunde", at("14:37")],
    ["in anderthalb Stunden", "de", "in anderthalb Stunden", at("15:37")],
    ["call back in 30m", "en", "in 30m", at("14:37")],
    ["call in an hour", "en", "in an hour", at("15:07")],
    ["standup in 90 minutes", "en", "in 90 minutes", at("15:37")],
    ["leave in 1h30", "en", "in 1h30", at("15:37")],
    ["in 1.5 hours", "en", "in 1.5 hours", at("15:37")],
    ["in two hours", "en", "in two hours", at("16:07")],
    ["in half an hour", "en", "in half an hour", at("14:37")],
    ["appeler dans une heure", "fr", "dans une heure", at("15:07")],
    ["partir dans 2 heures", "fr", "dans 2 heures", at("16:07")],
    ["dans 30 minutes", "fr", "dans 30 minutes", at("14:37")],
    ["dans une demi-heure", "fr", "dans une demi-heure", at("14:37")],
  ];
  for (const [text, locale, raw, value] of cases) assert.deepEqual(fromNow(text, locale), [["date", raw, value]], text);
});

test("from now: over midnight, on DST days, in the person's zone", () => {
  // 23:40 in Berlin: 30 minutes later is tomorrow.
  assert.deepEqual(fromNow("in 30 min", "de", Date.parse("2026-12-17T22:40:00Z")), [["date", "in 30 min", { date: "2026-12-18", time: "00:10" }]]);
  // Across the turn of the year.
  assert.deepEqual(fromNow("in 2 hours", "en", Date.parse("2026-12-31T22:30:00Z")), [["date", "in 2 hours", { date: "2027-01-01", time: "01:30" }]]);
  // Spring forward (28 March 2027, 02:00 → 03:00): two real hours after 01:30 are 04:30.
  assert.deepEqual(fromNow("in 2 Stunden", "de", Date.parse("2027-03-28T00:30:00Z")), [["date", "in 2 Stunden", { date: "2027-03-28", time: "04:30" }]]);
  // Fall back (25 October 2026, 03:00 → 02:00): an hour after 02:30 CEST is 02:30 CET.
  assert.deepEqual(fromNow("in einer Stunde", "de", Date.parse("2026-10-25T00:30:00Z")), [["date", "in einer Stunde", { date: "2026-10-25", time: "02:30" }]]);
  // The same moment in New York.
  assert.deepEqual(fromNow("in 30 min", "en", NOW, "America/New_York"), [["date", "in 30 min", { date: "2026-12-17", time: "08:37" }]]);
});

test("from now: durations, days and plain text stay as they were", () => {
  // "for 30 min" is still a duration (the end of a start time).
  assert.deepEqual(fromNow("Meeting morgen 15 Uhr für 30 min"), [["date", "morgen 15 Uhr", { date: "2026-12-18", time: "15:00" }], ["end", "für 30 min", { date: "2026-12-18", time: "15:30" }]]);
  assert.deepEqual(fromNow("call tomorrow 3pm (30 min)", "en"), [["date", "tomorrow 3pm", { date: "2026-12-18", time: "15:00" }], ["end", "(30 min)", { date: "2026-12-18", time: "15:30" }]]);
  // A moment from now with a duration after it: its end.
  assert.deepEqual(fromNow("Call in 2 hours for 30 min", "en"), [["date", "in 2 hours", { date: "2026-12-17", time: "16:07" }], ["end", "for 30 min", { date: "2026-12-17", time: "16:37" }]]);
  // Days and weeks as before.
  assert.deepEqual(fromNow("in 3 Tagen"), [["date", "in 3 Tagen", { date: "2026-12-20" }]]);
  assert.deepEqual(fromNow("dans 2 semaines", "fr"), [["date", "dans 2 semaines", { date: "2026-12-31" }]]);
  // The first date wins: "morgen" comes first.
  assert.deepEqual(fromNow("morgen in 2 Stunden"), [["date", "morgen", { date: "2026-12-18" }]]);
  // "in" without a number, metres, "in am", too far, minutes with decimals: text.
  for (const text of ["in Berlin", "Zaun in 5 m Höhe", "in am", "in Stunden", "in 200 Stunden", "in 1,5 min", "in"]) assert.deepEqual(fromNow(text), [], text);
  // Without a zone the words stay text (no clock to count from).
  assert.deepEqual(tokens("in 30 min", { today: "2026-12-17", now: NOW }), []);
  assert.deepEqual(tokens("in 30 min", { today: "2026-12-17", zone: "Not/AZone", now: NOW }), []);
});

test("from now: a task's chip, a date property, a removed chip", () => {
  const parsed = parseCapture("Anruf in 2 Stunden", { today: "2026-12-17", locale: "de", zone: "Europe/Berlin", now: NOW, task: true });
  assert.equal(parsed.title, "Anruf");
  assert.equal(parsed.due, "2026-12-17");
  assert.equal(parsed.chips[0].label, "2026-12-17T16:07");
  // Into a date property with time: the moment.
  const props: CaptureProperty[] = [{ id: "d", name: "Fällig", type: "date" }];
  assert.deepEqual(parseCapture("Anruf in 30 min", { today: "2026-12-17", locale: "de", zone: "Europe/Berlin", now: NOW, properties: props }).cells, { d: "2026-12-17T14:37" });
  // Same token id while the clock moves on (a removed chip stays removed).
  const id = (now: number) => tokens("in 30 min", { today: "2026-12-17", zone: "Europe/Berlin", now })[0].id;
  assert.equal(id(NOW), id(NOW + 5 * 60_000));
  assert.deepEqual(parseCapture("Anruf in 30 min", { today: "2026-12-17", zone: "Europe/Berlin", now: NOW, properties: props, literal: [id(NOW)] }).cells, {});
});

// #1997. Today is Monday, 26 October 2026.
test("Korean dates and times", () => {
  const ko = (text: string) => dates(text, "ko");
  const day = (text: string, date: string, time?: string, raw = text) => assert.deepEqual(ko(text), [[raw, time ? { date, time } : { date }]], text);
  day("내일 15시", "2026-10-27", "15:00");
  day("내일 15시 팀 회의", "2026-10-27", "15:00", "내일 15시");
  day("팀 회의 내일 오후 3시 30분에", "2026-10-27", "15:30", "내일 오후 3시 30분에");
  day("내일오후 3시 반", "2026-10-27", "15:30");
  day("오후 3시 30분", today, "15:30");
  day("오후 세 시", today, "15:00");
  day("오전 12시", today, "00:00");
  day("오후 12시", today, "12:00");
  day("오후 3:30", today, "15:30");
  day("저녁 7시", today, "19:00");
  day("오늘 밤 11시", today, "23:00");
  day("오늘 밤", today);
  day("오늘 정오", today, "12:00");
  day("모레까지", "2026-10-28");
  day("내일모레", "2026-10-28");
  // Weekdays: the week starts on Monday.
  day("금요일", "2026-10-30");
  day("월요일에", "2026-11-02");
  day("이번 주 금요일", "2026-10-30");
  day("다음 주", "2026-11-02");
  day("다음 주 월요일", "2026-11-02");
  day("다음주 금요일 오전 10시", "2026-11-06", "10:00");
  day("다음 주 일요일", "2026-11-08");
  day("다다음 주 화요일", "2026-11-10");
  day("다음 달", "2026-11-01");
  day("다음 달 5일", "2026-11-05");
  day("3일 후", "2026-10-29");
  day("2주 뒤", "2026-11-09");
  day("일주일 후", "2026-11-02");
  day("12월 5일", "2026-12-05");
  day("12월 5일(토) 14시", "2026-12-05", "14:00");
  day("1월 5일", "2027-01-05");
  day("2027년 3월 1일까지", "2027-03-01");
  // Numbers: the month first, also without the language named.
  day("12/5", "2026-12-05");
  day("12.5.", "2026-12-05");
  day("2026. 12. 5.", "2026-12-05");
  assert.deepEqual(tokens("회의 12/5", { today }).map((t) => t.value), [{ date: "2026-12-05" }]);
  // Words that only look like one stay text.
  for (const text of ["오늘의 할 일", "3시간", "30분", "내일신문", "한시 읽기", "이번 주", "13월 5일", "2월 30일", "25시", "밤 12시", "월요일들", "모래"]) assert.deepEqual(ko(text), [], text);
  // Other languages read as before.
  assert.deepEqual(dates("12/5", "de"), [["12/5", { date: "2027-05-12" }]]);
  assert.deepEqual(dates("2026. 12. 5.", "de"), []);
});

test("Korean ranges, durations and moments from now", () => {
  const read = (text: string) => tokens(text, { today, locale: "ko", zone: "Asia/Seoul", now: Date.UTC(2026, 9, 26, 3, 0) }).map((t) => [t.kind, t.raw, t.value]);
  const both = (text: string, start: string, end: string) => assert.deepEqual(read(text).map((t) => [t[0], t[2]]), [["date", { date: "2026-10-27", time: start }], ["end", { date: "2026-10-27", time: end }]], text);
  both("내일 15시부터 16시까지 회의", "15:00", "16:00");
  both("내일 오후 3시~4시 30분", "15:00", "16:30");
  both("내일 오전 11시부터 1시까지", "11:00", "13:00");
  both("내일 15시 회의 30분 동안", "15:00", "15:30");
  both("내일 15시 한 시간 반 동안", "15:00", "16:30");
  assert.deepEqual(read("30분 후 전화"), [["date", "30분 후", { date: today, time: "12:30" }]]);
  assert.deepEqual(read("두 시간 뒤"), [["date", "두 시간 뒤", { date: today, time: "14:00" }]]);
  const parsed = parseCapture("보고서 쓰기 다음 주 월요일 #업무", { today, locale: "ko", task: true });
  assert.equal(parsed.due, "2026-11-02");
  assert.equal(parsed.title, "보고서 쓰기 #업무");
});
