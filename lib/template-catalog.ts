// Templates that come with Flowplan: shown in the "Vorlagen" dialog and in
// the public gallery (/templates), grouped by category. Documents are HTML
// in the editor's schema; databases bring fields, views and example
// entries. Dates in examples are relative ("@+3" = in three days) so they
// always look current. Client-safe: plain data only.
import type { Field, View } from "./types";
import type { TemplateCategory } from "./template-categories";
import type { WorkflowGraph } from "./workflows/graph";
import type { z } from "zod";
import type { tileSchema } from "./dashboard-schema";
import { novelTemplate, serviceDeskTemplate } from "./template-catalog-linked";
import { crmTemplate } from "./template-catalog-crm";

// `ref`: the name other example records of a template of several pages use
// for this one in their relation cells (see CatalogPage).
export type CatalogRow = { cells: Record<string, unknown>; content?: string; ref?: string };
// A database a template of several pages creates below its start page
// (#1064, #1065): a relation property names its target as
// `relationPage: "@<key>"` of another page of the template, a relation cell
// of an example record the `ref`s of the records it links to. The start
// page links to these pages as `href="/#page=@<key>"`.
export type CatalogPage = {
  key: string;
  name: string;
  icon: string;
  // "contacts": a contacts database (lib/contacts.ts) – its fields keep the
  // fixed ids of CONTACT_FIELDS.
  databaseKind?: "contacts";
  fields: Field[];
  views: View[];
  rows?: CatalogRow[];
  settings?: Record<string, unknown>;
  // The database's form (lib/form-settings.ts formConfigSchema), enabled
  // for members only – publishing it stays the person's choice (#1092).
  form?: Record<string, unknown>;
};
// A workflow page a template of several pages creates below its start page
// (#1092): a draft – nothing runs until someone activates it. A record
// trigger's `database: "@<key>"` names a database of the template.
export type CatalogWorkflow = { key: string; name: string; graph: WorkflowGraph };
// A dashboard page a template of several pages creates below its start page
// (#1443): its tiles as lib/dashboard-schema.ts checks them, a tile's
// `source: "@<key>"` naming a database of the template. Left out where
// dashboards are switched off.
export type CatalogDashboard = { key: string; name: string; tiles: z.input<typeof tileSchema>[] };
export type CatalogTemplate = {
  name: string;
  category: Exclude<TemplateCategory, "">;
  description: string;
  icon: string;
  kind: "document" | "database";
  // Database templates: set up as a survey (lib/survey-server.ts).
  survey?: boolean;
  html?: string;
  fields?: Field[];
  views?: View[];
  rows?: CatalogRow[];
  // The page starts in full width (Page menu → Full width).
  fullWidth?: boolean;
  // Opens draw.io for the page's empty diagram as soon as the new page
  // shows (lib/drawio-prefs.ts, queueDrawioOpen).
  openDiagram?: boolean;
  // Database templates: database settings to start with (the card mapping
  // of a flashcard deck, settings.study – lib/study-schema.ts).
  settings?: Record<string, unknown>;
  // A template of several pages (a document as the start page): the
  // databases created below it, and the two-way relations between them as
  // pairs of "<page key>.<field id>" – the back side of each link of the
  // example records is filled in from the front side (lib/starter-templates.ts).
  pages?: CatalogPage[];
  links?: [string, string][];
  workflows?: CatalogWorkflow[];
  dashboards?: CatalogDashboard[];
};
// The card mapping of the flashcard templates: front the title, back and
// extra properties, the card type from its property, the wrong options of
// a multiple choice card from their own property, both directions off.
export const flashcardSettings = { study: { version: 1, type: { field: "type" }, front: { field: "title" }, back: { field: "back" }, extra: { field: "example" }, choices: { field: "choices" }, tags: { field: "tags" } } };
// Vocabulary: type the translation (accents count), both directions, the
// example sentence as the hint.
export const vocabularySettings = {
  study: { version: 1, type: { fixed: "typed" }, front: { field: "title" }, back: { field: "translation" }, hint: { field: "example" }, reverse: true, typedCompare: { ignoreCase: true, ignoreAccents: false, ignorePunctuation: true } },
};
// The keyboard shortcuts: the keys on the Mac in front, the action behind,
// and back again; the area as the hint. On Windows and Linux the column
// "pc" becomes the front ("Karten einrichten").
export const shortcutSettings = { study: { version: 1, type: { fixed: "basic" }, front: { field: "mac" }, back: { field: "title" }, hint: { field: "area" }, reverse: true } };
// The picture of the image occlusion example (public/examples): the inner
// planets without labels; one mask over each planet.
export const PLANETS_IMAGE = "/examples/inner-planets.svg";
export const planetMasks = (names: [string, string, string, string]) => ({
  v: 1,
  mode: "hide-all",
  masks: [
    { id: "mercury", shape: "ellipse", x: 0.225, y: 0.45, w: 0.05, h: 0.1, label: names[0] },
    { id: "venus", shape: "ellipse", x: 0.3625, y: 0.4, w: 0.1, h: 0.2, label: names[1] },
    { id: "earth", shape: "ellipse", x: 0.5475, y: 0.395, w: 0.105, h: 0.21, label: names[2] },
    { id: "mars", shape: "ellipse", x: 0.75, y: 0.425, w: 0.075, h: 0.15, label: names[3] },
  ],
});
// An image with masks in a record's document (lib/study-occlusion.ts).
export const occludedImage = (src: string, alt: string, occlusion: object) =>
  `<img src="${src}" alt="${alt}" data-occlusion="${JSON.stringify(occlusion).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">`;

export const task = (text: string, done = false) =>
  `<li data-type="taskItem" data-checked="${done}"><label><input type="checkbox"${done ? " checked" : ""}></label><div><p>${text}</p></div></li>`;
// An empty draw.io diagram (lib/drawio-node.ts).
export const drawio = '<div data-drawio="" data-drawio-svg="" class="drawio-block">draw.io</div>';
export const tasks = (...items: string[]) => `<ul data-type="taskList">${items.join("")}</ul>`;
export const callout = (html: string) => `<aside data-callout="true">${html}</aside>`;
export const toggle = (title: string, html: string) => `<details><summary>${title}</summary><div>${html}</div></details>`;
export const table = (rows: string[][]) =>
  `<table><tbody>${rows
    .map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th><p>${c}</p></th>` : `<td><p>${c}</p></td>`)).join("")}</tr>`)
    .join("")}</tbody></table>`;
export const view = (id: string, name: string, type: View["type"], extra: Partial<View> = {}): View =>
  ({ id, name, type, filters: [], sorts: [], ...extra }) as View;

export const templateCatalog: Record<string, CatalogTemplate> = {
  // ---------------------------------------------------------------- Projekte
  project: {
    name: "Projektplanung",
    category: "projects",
    icon: "🚀",
    kind: "database",
    description: "Aufgaben mit Status, Zeitraum, Aufwand und Zeitleiste für ein Projekt.",
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Nicht begonnen", "In Arbeit", "Erledigt"] },
      { id: "priority", name: "Priorität", type: "select", options: ["Hoch", "Mittel", "Niedrig"] },
      { id: "start", name: "Start", type: "date" },
      { id: "date", name: "Fällig am", type: "date" },
      { id: "assignee", name: "Verantwortlich", type: "person" },
      { id: "effort", name: "Aufwand (h)", type: "number" },
    ],
    views: [
      view("table", "Alle Aufgaben", "table"),
      view("board", "Board", "board", { groupBy: "status" }),
      view("timeline", "Zeitleiste", "timeline", { dateField: "start", endDateField: "date" }),
      view("calendar", "Kalender", "calendar", { dateField: "date" }),
    ],
    rows: [
      { cells: { title: "Projektziel und Erfolgskriterien festlegen", status: "Erledigt", priority: "Hoch", start: "@-6", date: "@-4", effort: 4 }, content: "<h2>Ergebnis</h2><p>Ein Satz, der beschreibt, woran wir Erfolg messen.</p>" },
      { cells: { title: "Meilensteine planen", status: "In Arbeit", priority: "Hoch", start: "@-2", date: "@+3", effort: 6 } },
      { cells: { title: "Umsetzung Phase 1", status: "Nicht begonnen", priority: "Mittel", start: "@+3", date: "@+14", effort: 24 } },
      { cells: { title: "Projektabschluss dokumentieren", status: "Nicht begonnen", priority: "Niedrig", start: "@+14", date: "@+16", effort: 3 } },
    ],
  },
  roadmap: {
    name: "Produkt-Roadmap",
    category: "projects",
    icon: "🎯",
    kind: "database",
    description: "Themen nach Quartal und Status, mit Board und Zeitleiste für die Planung.",
    fields: [
      { id: "title", name: "Thema", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Idee", "Geplant", "In Arbeit", "Ausgeliefert"] },
      { id: "quarter", name: "Quartal", type: "select", options: ["Q1", "Q2", "Q3", "Q4"] },
      { id: "area", name: "Bereich", type: "multiselect", options: ["Design", "Produkt", "Technik", "Marketing"] },
      { id: "start", name: "Start", type: "date" },
      { id: "end", name: "Ende", type: "date" },
      { id: "impact", name: "Wirkung (1–5)", type: "number" },
    ],
    views: [
      view("board", "Nach Status", "board", { groupBy: "status" }),
      view("quarters", "Nach Quartal", "board", { groupBy: "quarter" }),
      view("timeline", "Zeitleiste", "timeline", { dateField: "start", endDateField: "end" }),
      view("table", "Tabelle", "table"),
    ],
    rows: [
      { cells: { title: "Neues Onboarding", status: "In Arbeit", quarter: "Q3", area: ["Design", "Produkt"], start: "@-10", end: "@+20", impact: 5 } },
      { cells: { title: "Mobile App", status: "Geplant", quarter: "Q4", area: ["Technik"], start: "@+25", end: "@+80", impact: 4 } },
      { cells: { title: "Preisseite überarbeiten", status: "Idee", quarter: "Q4", area: ["Marketing"], impact: 3 } },
      { cells: { title: "Dunkles Design", status: "Ausgeliefert", quarter: "Q2", area: ["Design"], start: "@-60", end: "@-30", impact: 2 } },
    ],
  },
  sprint: {
    name: "Sprint-Board",
    category: "projects",
    icon: "⚡",
    kind: "database",
    description: "Kanban für zweiwöchige Sprints mit Story Points und Verantwortlichen.",
    fields: [
      { id: "title", name: "Story", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Backlog", "Bereit", "In Arbeit", "Review", "Fertig"] },
      { id: "points", name: "Story Points", type: "number" },
      { id: "assignee", name: "Verantwortlich", type: "person" },
      { id: "type", name: "Art", type: "select", options: ["Feature", "Bug", "Technik"] },
    ],
    views: [
      view("board", "Sprint", "board", { groupBy: "status" }),
      view("table", "Backlog", "table", { sorts: [{ field: "points", direction: "desc" }] } as Partial<View>),
      view("chart", "Punkte je Status", "chart", {
        chart: { kind: "bar", xField: "status", yField: "points", aggregate: "sum", dateBucket: "month", order: "label_asc", includeEmpty: false, showValues: true },
      } as Partial<View>),
    ],
    rows: [
      { cells: { title: "Als Nutzerin möchte ich mich per SSO anmelden", status: "In Arbeit", points: 5, type: "Feature" } },
      { cells: { title: "Absturz beim Export großer Dateien", status: "Review", points: 3, type: "Bug" } },
      { cells: { title: "Suche nach Tags filtern", status: "Bereit", points: 2, type: "Feature" } },
      { cells: { title: "Abhängigkeiten aktualisieren", status: "Backlog", points: 1, type: "Technik" } },
      { cells: { title: "Leere Zustände gestalten", status: "Fertig", points: 2, type: "Feature" } },
    ],
  },
  brief: {
    name: "Projektsteckbrief",
    category: "projects",
    icon: "📋",
    kind: "document",
    description: "Ziel, Umfang, Beteiligte und Risiken eines Projekts auf einer Seite.",
    html:
      "<h2>Worum geht es?</h2><p>Ein, zwei Sätze zum Problem und warum es jetzt wichtig ist.</p>" +
      callout("<p><strong>Ziel:</strong> Was ist am Ende anders? Woran messen wir es?</p>") +
      "<h2>Umfang</h2><h3>Dazu gehört</h3><ul><li><p>…</p></li></ul><h3>Nicht dazu gehört</h3><ul><li><p>…</p></li></ul>" +
      "<h2>Beteiligte</h2>" +
      table([["Rolle", "Person", "Aufgabe"], ["Verantwortlich", "", "Entscheidet und berichtet"], ["Team", "", "Setzt um"], ["Beratend", "", "Wird gefragt"]]) +
      "<h2>Meilensteine</h2><ol><li><p>Start</p></li><li><p>Zwischenstand</p></li><li><p>Abschluss</p></li></ol>" +
      "<h2>Risiken</h2>" +
      table([["Risiko", "Wahrscheinlichkeit", "Gegenmaßnahme"], ["", "", ""]]),
  },
  // A book: scenes, chapters, characters, places and sources, linked.
  novel: novelTemplate((de) => de),
  // ---------------------------------------------------------------- Meetings
  meeting: {
    name: "Meeting-Notizen",
    category: "meetings",
    icon: "👥",
    kind: "document",
    description: "Agenda, Entscheidungen und Aufgaben einer Besprechung.",
    html:
      "<h2>Besprechung</h2><p><strong>Datum:</strong> </p><p><strong>Teilnehmende:</strong> </p><h2>Ziel</h2><p>Was möchten wir in dieser Besprechung erreichen?</p><h2>Agenda</h2><ol><li><p>Aktueller Stand</p></li><li><p>Offene Fragen</p></li><li><p>Nächste Schritte</p></li></ol><h2>Entscheidungen</h2><p>Halte fest, was entschieden wurde und warum.</p><h2>Aufgaben</h2>" +
      tasks(task("Aufgabe, Verantwortliche und Termin festlegen")),
  },
  meetingNote: {
    name: "Besprechungsnotiz",
    category: "meetings",
    icon: "📝",
    kind: "document",
    description: "Notiz zu einem Termin: Teilnehmende, Agenda, Notizen und Aufgaben – auch direkt aus einem Termin im Journal.",
    html:
      "<p><strong>Termin:</strong> </p><h2>Teilnehmende</h2><ul><li><p></p></li></ul><h2>Agenda</h2><ol><li><p></p></li></ol><h2>Notizen</h2><p></p><h2>Aufgaben</h2>" +
      tasks(task("")),
  },
  oneOnOne: {
    name: "1:1-Gespräch",
    category: "meetings",
    icon: "💬",
    kind: "document",
    description: "Regelmäßiges Gespräch zwischen zwei Personen: Stimmung, Themen, Vereinbarungen.",
    html:
      callout("<p>Tipp: Ein Dokument für alle Gespräche – neue Termine oben einfügen, dann bleibt der Verlauf sichtbar.</p>") +
      "<h2>Gespräch vom …</h2><h3>Wie geht es dir?</h3><p></p><h3>Themen von dir</h3><ul><li><p></p></li></ul><h3>Themen von mir</h3><ul><li><p></p></li></ul><h3>Feedback</h3><p>Was läuft gut? Was können wir anders machen?</p><h3>Vereinbarungen</h3>" +
      tasks(task("")) +
      toggle("Frühere Gespräche", "<p>Ältere Notizen hierher verschieben.</p>"),
  },
  retro: {
    name: "Retrospektive",
    category: "meetings",
    icon: "🔄",
    kind: "document",
    description: "Rückblick auf einen Sprint oder ein Projekt mit Maßnahmen.",
    html:
      "<h2>Rückblick: Sprint …</h2><p><strong>Zeitraum:</strong> </p>" +
      '<div data-columns="true"><div data-column="true"><h3>Was lief gut?</h3><ul><li><p></p></li></ul></div><div data-column="true"><h3>Was lief nicht gut?</h3><ul><li><p></p></li></ul></div></div>' +
      "<h3>Was lernen wir daraus?</h3><p></p><h2>Maßnahmen</h2>" +
      tasks(task("Maßnahme mit Verantwortlicher Person")) +
      callout("<p>Beim nächsten Mal zuerst prüfen: Wurden die Maßnahmen der letzten Retrospektive umgesetzt?</p>"),
  },
  meetingLog: {
    name: "Besprechungsprotokolle",
    category: "meetings",
    icon: "📅",
    kind: "database",
    description: "Alle Besprechungen als Datenbank – mit Kalender und Protokoll je Termin.",
    fields: [
      { id: "title", name: "Besprechung", type: "text" },
      { id: "date", name: "Datum", type: "date" },
      { id: "type", name: "Art", type: "select", options: ["Team", "Kunde", "Planung", "1:1"] },
      { id: "people", name: "Teilnehmende", type: "person" },
      { id: "done", name: "Protokoll fertig", type: "checkbox" },
    ],
    views: [
      view("calendar", "Kalender", "calendar", { dateField: "date" }),
      view("feed", "Protokolle", "feed"),
      view("table", "Alle", "table"),
    ],
    rows: [
      { cells: { title: "Wochenstart", date: "@-3", type: "Team", done: true }, content: "<h2>Entscheidungen</h2><ul><li><p>Release am Donnerstag</p></li></ul>" },
      { cells: { title: "Abstimmung mit Kunde", date: "@+1", type: "Kunde", done: false } },
      { cells: { title: "Quartalsplanung", date: "@+8", type: "Planung", done: false } },
    ],
  },
  // ----------------------------------------------------------------- Wissen
  flashcards: {
    name: "Lernkarten-Datenbank",
    category: "knowledge",
    icon: "🗂️",
    kind: "database",
    description: "Karteikarten mit Vorder- und Rückseite, die Flowplan mit Wiederholung in Abständen abfragt – jede Person mit ihrem eigenen Lernstand.",
    fields: [
      { id: "title", name: "Vorderseite", type: "text" },
      { id: "back", name: "Rückseite", type: "text" },
      { id: "example", name: "Beispiel", type: "text" },
      { id: "tags", name: "Tags", type: "multiselect", options: ["Grundlagen", "Lerntipps"] },
      { id: "type", name: "Kartentyp", type: "select", options: ["Vorder-/Rückseite", "Lückentext", "Antwort eintippen", "Multiple Choice", "Bildverdeckung"] },
      { id: "choices", name: "Falsche Antworten", type: "text" },
    ],
    views: [view("study", "Lernen", "study"), view("table", "Alle Karten", "table")],
    settings: flashcardSettings,
    rows: [
      { cells: { title: "Was bedeutet „Wiederholung in Abständen“?", back: "Karten kommen kurz bevor du sie vergessen würdest wieder – mit jedem Mal in größeren Abständen.", tags: ["Grundlagen"] } },
      { cells: { title: "Was heißt „Nochmal“?", back: "Du wusstest die Antwort nicht. Die Karte kommt in wenigen Minuten wieder.", example: "Taste 1 oder nach links wischen", tags: ["Grundlagen"] } },
      { cells: { title: "Was heißt „Gut“?", back: "Du wusstest die Antwort mit etwas Nachdenken. Der Abstand wächst.", example: "Taste 3, Leertaste oder nach rechts wischen", tags: ["Grundlagen"] } },
      { cells: { title: "Ein neuer Lerntag beginnt um {{c1::04:00}} Uhr in deiner Zeitzone.", back: "Eine Lücke: Text markieren → „Als Lücke“ oder {{c1::…}} tippen.", type: "Lückentext", tags: ["Grundlagen"] } },
      { cells: { title: "Wie viele neue Karten pro Tag sind zum Start sinnvoll? (Zahl eintippen)", back: "20", example: "Jede neue Karte bringt in den nächsten Tagen einige Wiederholungen mit.", type: "Antwort eintippen", tags: ["Lerntipps"] } },
      { cells: { title: "Was gehört auf eine gute Karte?", back: "Genau eine Tatsache, kurz gefragt und kurz beantwortet.", example: "Statt „Alles über Zellen“: „Was ist die Aufgabe der Mitochondrien?“", tags: ["Lerntipps"] } },
      { cells: { title: "Welche Wertung wählst du, wenn du die Antwort nicht wusstest?", back: "Nochmal", choices: "Schwer\nGut\nLeicht", example: "Ehrlich werten: „Nochmal“ holt die Karte bald zurück.", type: "Multiple Choice", tags: ["Grundlagen"] } },
      {
        cells: { title: "Welcher Planet liegt an der markierten Stelle?", back: "", example: "Bildverdeckung: im Dokument des Eintrags „…“ am Bild → „Bildverdeckung bearbeiten“.", type: "Bildverdeckung", tags: ["Grundlagen"] },
        content: `<p>Die inneren Planeten, von der Sonne aus gesehen.</p>${occludedImage(PLANETS_IMAGE, "Die Sonne und die vier inneren Planeten", planetMasks(["Merkur", "Venus", "Erde", "Mars"]))}`,
      },
    ],
  },
  vocabulary: {
    name: "Vokabeln",
    category: "personal",
    icon: "🔤",
    kind: "database",
    description: "Wörter mit Übersetzung, Beispielsatz und Lektion – Flowplan fragt sie in beide Richtungen ab, du tippst die Antwort ein.",
    fields: [
      { id: "title", name: "Wort", type: "text" },
      { id: "translation", name: "Übersetzung", type: "text" },
      { id: "example", name: "Beispielsatz", type: "text" },
      { id: "pos", name: "Wortart", type: "select", options: ["Nomen", "Verb", "Adjektiv", "Ausdruck"] },
      { id: "lesson", name: "Lektion", type: "select", options: ["Lektion 1", "Lektion 2"] },
    ],
    views: [
      view("study", "Lernen", "study"),
      view("lesson1", "Lernen: Lektion 1", "study", { filters: [{ field: "lesson", op: "eq", value: "Lektion 1" }] } as Partial<View>),
      view("table", "Alle Vokabeln", "table"),
    ],
    settings: vocabularySettings,
    rows: [
      { cells: { title: "hola", translation: "hallo", example: "¡Hola! ¿Qué tal?", pos: "Ausdruck", lesson: "Lektion 1" } },
      { cells: { title: "gracias", translation: "danke", example: "Muchas gracias por la ayuda.", pos: "Ausdruck", lesson: "Lektion 1" } },
      { cells: { title: "el perro", translation: "der Hund", example: "El perro duerme en el sofá.", pos: "Nomen", lesson: "Lektion 1" } },
      { cells: { title: "la casa", translation: "das Haus", example: "Mi casa es tu casa.", pos: "Nomen", lesson: "Lektion 1" } },
      { cells: { title: "comer", translation: "essen", example: "Comemos a las dos.", pos: "Verb", lesson: "Lektion 2" } },
      { cells: { title: "rápido", translation: "schnell", example: "El tren es muy rápido.", pos: "Adjektiv", lesson: "Lektion 2" } },
      { cells: { title: "la estación", translation: "der Bahnhof", example: "¿Dónde está la estación?", pos: "Nomen", lesson: "Lektion 2" } },
    ],
  },
  shortcuts: {
    name: "Flowplan-Tastenkürzel",
    category: "knowledge",
    icon: "⌨️",
    kind: "database",
    description: "Lernkarten zu Flowplans Tastenkürzeln: „Was macht ⌘ K?“ und umgekehrt, mit den Tasten für Mac und für Windows und Linux.",
    fields: [
      { id: "title", name: "Aktion", type: "text" },
      { id: "mac", name: "macOS", type: "text" },
      { id: "pc", name: "Windows und Linux", type: "text" },
      { id: "area", name: "Bereich", type: "select", options: ["App", "Editor", "Lernkarten", "Präsentation"] },
    ],
    views: [view("study", "Lernen", "study"), view("table", "Alle Kürzel", "table")],
    settings: shortcutSettings,
    // The records come from the keymap (lib/template-rows.ts).
  },
  wiki: {
    name: "Team-Wiki",
    category: "knowledge",
    icon: "📘",
    kind: "document",
    description: "Startseite für Wissen, Abläufe und Ansprechpersonen eines Teams.",
    html:
      "<h2>Willkommen im Team</h2><p>Hier findest du das Wissen, das wir für unsere tägliche Zusammenarbeit brauchen.</p><h2>Unser Auftrag</h2><p>Beschreibe, wofür dein Team verantwortlich ist.</p><h2>Zusammenarbeit</h2><h3>Kommunikation</h3><p>Welche Kanäle nutzen wir? Wann ist eine Antwort erforderlich?</p><h3>Entscheidungen</h3><p>Wie treffen und dokumentieren wir Entscheidungen?</p><h2>Wichtige Kontakte</h2>" +
      table([["Thema", "Ansprechperson"], ["Onboarding", ""], ["Prozesse", ""]]) +
      "<h2>Wissenssammlung</h2><p>Erstelle Unterseiten für Prozesse, Projekte und häufige Fragen. Verknüpfe sie mit @.</p>",
  },
  howto: {
    name: "Anleitung",
    category: "knowledge",
    icon: "🔧",
    kind: "document",
    description: "Schritt-für-Schritt-Anleitung mit Voraussetzungen, Befehlen und Fehlerbehebung.",
    html:
      "<p>Kurz: wofür ist diese Anleitung, und wer braucht sie?</p>" +
      callout("<p><strong>Voraussetzungen:</strong> Zugang zu …, Rolle …</p>") +
      "<h2>Schritte</h2><ol><li><p>Ersten Schritt beschreiben.</p></li><li><p>Zweiten Schritt beschreiben.</p></li><li><p>Ergebnis prüfen.</p></li></ol>" +
      '<pre><code class="language-bash"># Beispielbefehl\ndocker compose up -d</code></pre>' +
      "<h2>Häufige Probleme</h2>" +
      toggle("Fehlermeldung „…“", "<p>Ursache und Lösung.</p>") +
      toggle("Es passiert nichts", "<p>Prüfen, ob …</p>"),
  },
  diagram: {
    name: "Diagramm-Seite",
    category: "knowledge",
    icon: "🗺️",
    kind: "document",
    description: "Eine Seite in voller Breite für ein draw.io-Diagramm – der Editor öffnet sich gleich.",
    html: drawio,
    fullWidth: true,
    openDiagram: true,
  },
  decisions: {
    name: "Entscheidungsprotokoll",
    category: "knowledge",
    icon: "⚖️",
    kind: "database",
    description: "Wichtige Entscheidungen mit Begründung, Status und Datum nachvollziehbar sammeln.",
    fields: [
      { id: "title", name: "Entscheidung", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Vorgeschlagen", "Entschieden", "Verworfen", "Ersetzt"] },
      { id: "date", name: "Datum", type: "date" },
      { id: "owner", name: "Entschieden von", type: "person" },
      { id: "area", name: "Bereich", type: "select", options: ["Technik", "Produkt", "Organisation"] },
    ],
    views: [view("table", "Alle Entscheidungen", "table", { sorts: [{ field: "date", direction: "desc" }] } as Partial<View>), view("board", "Nach Status", "board", { groupBy: "status" })],
    rows: [
      {
        cells: { title: "SQLite statt Postgres", status: "Entschieden", date: "@-30", area: "Technik" },
        content: "<h2>Kontext</h2><p>Eine Instanz pro Organisation, wenig Betriebsaufwand gewünscht.</p><h2>Entscheidung</h2><p>SQLite mit Litestream-Sicherung.</p><h2>Folgen</h2><p>Kein horizontales Skalieren; dafür ein Container.</p>",
      },
      { cells: { title: "Wöchentlicher Release-Rhythmus", status: "Vorgeschlagen", date: "@-2", area: "Organisation" } },
    ],
  },
  faq: {
    name: "FAQ",
    category: "knowledge",
    icon: "❓",
    kind: "document",
    description: "Häufige Fragen zum Aufklappen – schnell zu durchsuchen und zu pflegen.",
    html:
      "<p>Antworten auf die Fragen, die immer wieder kommen. Fehlt etwas? Kommentiere die Seite.</p><h2>Allgemein</h2>" +
      toggle("Wo finde ich …?", "<p>…</p>") +
      toggle("Wen frage ich bei …?", "<p>…</p>") +
      "<h2>Technik</h2>" +
      toggle("Wie bekomme ich Zugang zu …?", "<p>…</p>") +
      toggle("Was tun, wenn … nicht funktioniert?", "<p>…</p>"),
  },
  // -------------------------------------------------------- Planung & Ziele
  okr: {
    name: "OKR-Ziele",
    category: "planning",
    icon: "🏁",
    kind: "database",
    description: "Ziele und Schlüsselergebnisse mit Fortschritt, Verantwortlichen und Quartal.",
    fields: [
      { id: "title", name: "Schlüsselergebnis", type: "text" },
      { id: "objective", name: "Ziel", type: "select", options: ["Kundschaft begeistern", "Schneller ausliefern", "Team wachsen lassen"] },
      { id: "progress", name: "Fortschritt", type: "number", format: "percent" },
      { id: "quarter", name: "Quartal", type: "select", options: ["Q1", "Q2", "Q3", "Q4"] },
      { id: "owner", name: "Verantwortlich", type: "person" },
    ],
    views: [
      view("board", "Nach Ziel", "board", { groupBy: "objective" }),
      view("table", "Alle", "table"),
      view("chart", "Fortschritt", "chart", {
        chart: { kind: "horizontal", xField: "objective", yField: "progress", aggregate: "average", dateBucket: "month", order: "label_asc", includeEmpty: false, showValues: true },
      } as Partial<View>),
    ],
    rows: [
      { cells: { title: "Zufriedenheit (NPS) von 30 auf 45", objective: "Kundschaft begeistern", progress: 0.6, quarter: "Q3" } },
      { cells: { title: "Antwortzeit im Support unter 4 Stunden", objective: "Kundschaft begeistern", progress: 0.8, quarter: "Q3" } },
      { cells: { title: "Release alle zwei Wochen", objective: "Schneller ausliefern", progress: 0.4, quarter: "Q3" } },
      { cells: { title: "Zwei neue Kolleginnen eingearbeitet", objective: "Team wachsen lassen", progress: 0.5, quarter: "Q3" } },
    ],
  },
  quarter: {
    name: "Quartalsplanung",
    category: "planning",
    icon: "📅",
    kind: "document",
    description: "Rückblick, Schwerpunkte, Kapazität und Risiken für die nächsten drei Monate.",
    html:
      "<h2>Rückblick auf das letzte Quartal</h2><ul><li><p>Erreicht: …</p></li><li><p>Nicht erreicht, weil …</p></li></ul><h2>Schwerpunkte</h2><ol><li><p>…</p></li><li><p>…</p></li><li><p>…</p></li></ol>" +
      callout("<p>Höchstens drei Schwerpunkte. Alles andere ist ausdrücklich <em>nicht</em> Ziel dieses Quartals.</p>") +
      "<h2>Kapazität</h2>" +
      table([["Person", "Verfügbar (Tage)", "Davon Schwerpunkte"], ["", "", ""]]) +
      "<h2>Risiken und Abhängigkeiten</h2><ul><li><p></p></li></ul>",
  },
  content: {
    name: "Content-Kalender",
    category: "planning",
    icon: "📣",
    kind: "database",
    description: "Beiträge für Blog und Social Media planen – im Kalender und nach Kanal.",
    fields: [
      { id: "title", name: "Beitrag", type: "text" },
      { id: "date", name: "Veröffentlichung", type: "date" },
      { id: "channel", name: "Kanal", type: "multiselect", options: ["Blog", "Newsletter", "LinkedIn", "Instagram"] },
      { id: "status", name: "Status", type: "select", options: ["Idee", "Entwurf", "Freigabe", "Veröffentlicht"] },
      { id: "author", name: "Autor·in", type: "person" },
      { id: "link", name: "Link", type: "url" },
    ],
    views: [
      view("calendar", "Kalender", "calendar", { dateField: "date" }),
      view("board", "Status", "board", { groupBy: "status" }),
      view("table", "Alle", "table"),
    ],
    rows: [
      { cells: { title: "Fünf Tipps für bessere Meetings", date: "@+2", channel: ["Blog", "LinkedIn"], status: "Freigabe" } },
      { cells: { title: "Monatsrückblick", date: "@+9", channel: ["Newsletter"], status: "Entwurf" } },
      { cells: { title: "Blick hinter die Kulissen", date: "@+5", channel: ["Instagram"], status: "Idee" } },
    ],
  },
  budget: {
    name: "Budgetplanung",
    category: "planning",
    icon: "💶",
    kind: "database",
    description: "Posten mit Plan, Ist und automatisch berechneter Abweichung in Euro.",
    fields: [
      { id: "title", name: "Posten", type: "text" },
      { id: "category", name: "Kategorie", type: "select", options: ["Personal", "Software", "Reisen", "Marketing"] },
      { id: "plan", name: "Plan", type: "number", format: "eur" },
      { id: "actual", name: "Ist", type: "number", format: "eur" },
      { id: "delta", name: "Abweichung", type: "formula", formula: 'prop("Ist") - prop("Plan")', format: "eur" },
    ],
    views: [
      view("table", "Übersicht", "table", { calculations: { plan: "sum", actual: "sum", delta: "sum" } } as Partial<View>),
      view("chart", "Plan und Ist", "chart", {
        chart: { kind: "bar", xField: "category", yField: "plan", aggregate: "sum", dateBucket: "month", order: "label_asc", includeEmpty: false, showValues: true, measures: [{ field: "actual", aggregate: "sum" }] },
      } as Partial<View>),
    ],
    rows: [
      { cells: { title: "Lizenzen", category: "Software", plan: 2400, actual: 2150 } },
      { cells: { title: "Konferenz", category: "Reisen", plan: 1800, actual: 2100 } },
      { cells: { title: "Kampagne Herbst", category: "Marketing", plan: 5000, actual: 3200 } },
      { cells: { title: "Werkstudierende", category: "Personal", plan: 12000, actual: 12000 } },
    ],
  },
  // --------------------------------------------------------------- Persönlich
  tasks: {
    name: "Aufgabenliste",
    category: "personal",
    icon: "✅",
    kind: "database",
    description: "Persönliche Aufgaben mit Priorität, Fälligkeit, Board und Kalender.",
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Nicht begonnen", "In Arbeit", "Erledigt"] },
      { id: "priority", name: "Priorität", type: "select", options: ["Hoch", "Mittel", "Niedrig"] },
      { id: "date", name: "Fällig am", type: "date" },
      { id: "assignee", name: "Verantwortlich", type: "person" },
    ],
    views: [view("table", "Alle Aufgaben", "table"), view("board", "Board", "board", { groupBy: "status" }), view("calendar", "Kalender", "calendar", { dateField: "date" }), view("list", "Liste", "list")],
    rows: [{ cells: { title: "Prioritäten für diese Woche festlegen", status: "Nicht begonnen", priority: "Hoch", date: "@+1" } }],
  },
  reading: {
    name: "Leseliste",
    category: "personal",
    icon: "📚",
    kind: "database",
    description: "Bücher und Artikel mit Status, Bewertung und Notizen – als Galerie.",
    fields: [
      { id: "title", name: "Titel", type: "text" },
      { id: "author", name: "Autor·in", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Will ich lesen", "Lese ich", "Gelesen"] },
      { id: "rating", name: "Bewertung (1–5)", type: "number" },
      { id: "type", name: "Art", type: "select", options: ["Buch", "Artikel", "Podcast"] },
    ],
    views: [view("gallery", "Galerie", "gallery"), view("board", "Status", "board", { groupBy: "status" }), view("table", "Tabelle", "table")],
    rows: [
      { cells: { title: "Deep Work", author: "Cal Newport", status: "Gelesen", rating: 4, type: "Buch" }, content: "<h2>Notizen</h2><ul><li><p>Tiefe Arbeit braucht feste Zeiten.</p></li></ul>" },
      { cells: { title: "Shape Up", author: "Ryan Singer", status: "Lese ich", type: "Buch" } },
      { cells: { title: "Die Kunst des klaren Denkens", author: "Rolf Dobelli", status: "Will ich lesen", type: "Buch" } },
    ],
  },
  habits: {
    name: "Gewohnheiten-Tracker",
    category: "personal",
    icon: "🌱",
    kind: "database",
    description: "Ein Eintrag pro Tag, Gewohnheiten abhaken und den Anteil sehen.",
    fields: [
      { id: "title", name: "Tag", type: "text" },
      { id: "date", name: "Datum", type: "date" },
      { id: "sport", name: "Sport", type: "checkbox" },
      { id: "read", name: "Gelesen", type: "checkbox" },
      { id: "water", name: "Genug getrunken", type: "checkbox" },
      { id: "mood", name: "Stimmung (1–5)", type: "number" },
    ],
    views: [
      view("table", "Tage", "table", { sorts: [{ field: "date", direction: "desc" }], calculations: { sport: "percent_checked", read: "percent_checked", water: "percent_checked", mood: "average" } } as Partial<View>),
      view("calendar", "Kalender", "calendar", { dateField: "date" }),
    ],
    rows: [
      { cells: { title: "Montag", date: "@-2", sport: true, read: true, water: false, mood: 4 } },
      { cells: { title: "Dienstag", date: "@-1", sport: false, read: true, water: true, mood: 3 } },
      { cells: { title: "Heute", date: "@+0", sport: false, read: false, water: false } },
    ],
  },
  travel: {
    name: "Reiseplanung",
    category: "personal",
    icon: "✈️",
    kind: "document",
    description: "Reiseroute, Packliste, Unterkünfte und Budget in einem Dokument.",
    html:
      "<h2>Reise nach …</h2><p><strong>Zeitraum:</strong> </p>" +
      table([["Tag", "Ort", "Plan"], ["1", "", ""], ["2", "", ""], ["3", "", ""]]) +
      '<div data-columns="true"><div data-column="true"><h3>Packliste</h3>' +
      tasks(task("Ausweis"), task("Ladekabel"), task("Reiseapotheke")) +
      '</div><div data-column="true"><h3>Vor der Abreise</h3>' +
      tasks(task("Unterkunft bestätigen"), task("Tickets speichern"), task("Pflanzen gießen lassen")) +
      "</div></div>" +
      "<h2>Unterkünfte</h2><ul><li><p></p></li></ul><h2>Budget</h2><p>Geplant: … € · Ausgegeben: … €</p>",
  },
  // --------------------------------------------------------------- Sonstiges
  crm: {
    name: "Kontakte & Kunden",
    category: "other",
    icon: "📇",
    kind: "database",
    description: "Einfaches CRM: Kontakte mit Firma, Phase, nächstem Schritt und Wert.",
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "company", name: "Firma", type: "text" },
      { id: "stage", name: "Phase", type: "select", options: ["Kontakt", "Gespräch", "Angebot", "Gewonnen", "Verloren"] },
      { id: "value", name: "Wert", type: "number", format: "eur" },
      { id: "email", name: "E-Mail", type: "email" },
      { id: "next", name: "Nächster Schritt", type: "date" },
    ],
    views: [
      view("board", "Pipeline", "board", { groupBy: "stage" }),
      view("table", "Alle Kontakte", "table", { calculations: { value: "sum" } } as Partial<View>),
      view("chart", "Wert je Phase", "chart", {
        chart: { kind: "bar", xField: "stage", yField: "value", aggregate: "sum", dateBucket: "month", order: "label_asc", includeEmpty: false, showValues: true },
      } as Partial<View>),
    ],
    rows: [
      { cells: { title: "Mara Klein", company: "Nordlicht GmbH", stage: "Angebot", value: 8400, email: "mara@example.com", next: "@+2" } },
      { cells: { title: "Jonas Weber", company: "Studio Weber", stage: "Gespräch", value: 3200, email: "jonas@example.com", next: "@+5" } },
      { cells: { title: "Aylin Demir", company: "Demir & Partner", stage: "Gewonnen", value: 12000, email: "aylin@example.com" } },
    ],
  },
  hiring: {
    name: "Bewerbungen",
    category: "other",
    icon: "💼",
    kind: "database",
    description: "Bewerbungsprozess als Board – vom Eingang bis zur Zusage, mit Formular.",
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "role", name: "Stelle", type: "select", options: ["Design", "Entwicklung", "Vertrieb"] },
      { id: "stage", name: "Phase", type: "select", options: ["Eingang", "Erstgespräch", "Aufgabe", "Zweitgespräch", "Zusage", "Absage"] },
      { id: "email", name: "E-Mail", type: "email" },
      { id: "cv", name: "Lebenslauf", type: "files" },
      { id: "date", name: "Eingegangen", type: "date" },
    ],
    views: [view("board", "Prozess", "board", { groupBy: "stage" }), view("table", "Alle", "table"), view("form", "Bewerbungsformular", "form")],
    rows: [
      { cells: { title: "Lena Hoffmann", role: "Design", stage: "Erstgespräch", email: "lena@example.com", date: "@-5" } },
      { cells: { title: "Tim Berger", role: "Entwicklung", stage: "Eingang", email: "tim@example.com", date: "@-1" } },
    ],
  },
  survey: {
    name: "Umfrage",
    category: "other",
    icon: "📊",
    kind: "database",
    description: "Umfrage mit Builder: Sterne, NPS, Skalen, Matrix, Bedingungen – öffentlich teilbar, mit Auswertung.",
    survey: true,
    fields: [{ id: "title", name: "Antwort", type: "text" }],
    views: [view("survey", "Umfrage", "form"), view("table", "Antworten", "table")],
    rows: [],
  },
  inventory: {
    name: "Inventar",
    category: "other",
    icon: "📦",
    kind: "database",
    description: "Geräte und Material mit Ort, Zustand, Anzahl und Wert.",
    fields: [
      { id: "title", name: "Gegenstand", type: "text" },
      { id: "location", name: "Ort", type: "select", options: ["Büro", "Lager", "Homeoffice"] },
      { id: "condition", name: "Zustand", type: "select", options: ["Neu", "Gut", "Reparatur"] },
      { id: "count", name: "Anzahl", type: "number" },
      { id: "price", name: "Stückpreis", type: "number", format: "eur" },
      { id: "total", name: "Gesamtwert", type: "formula", formula: 'prop("Anzahl") * prop("Stückpreis")', format: "eur" },
    ],
    views: [view("table", "Bestand", "table", { calculations: { count: "sum", total: "sum" } } as Partial<View>), view("board", "Nach Ort", "board", { groupBy: "location" })],
    rows: [
      { cells: { title: "Laptop", location: "Büro", condition: "Gut", count: 6, price: 1200 } },
      { cells: { title: "Monitor 27 Zoll", location: "Büro", condition: "Neu", count: 8, price: 320 } },
      { cells: { title: "Beamer", location: "Lager", condition: "Reparatur", count: 1, price: 650 } },
    ],
  },
  event: {
    name: "Eventplanung",
    category: "other",
    icon: "🎉",
    kind: "document",
    description: "Checkliste, Ablauf und Zuständigkeiten für eine Veranstaltung.",
    html:
      "<h2>Veranstaltung</h2><p><strong>Datum und Ort:</strong> </p><p><strong>Gäste:</strong> etwa … Personen</p>" +
      "<h2>Ablauf</h2>" +
      table([["Uhrzeit", "Programmpunkt", "Zuständig"], ["18:00", "Einlass", ""], ["18:30", "Begrüßung", ""], ["19:00", "Essen", ""]]) +
      "<h2>Checkliste</h2><h3>Vier Wochen vorher</h3>" +
      tasks(task("Ort buchen"), task("Einladungen verschicken")) +
      "<h3>Eine Woche vorher</h3>" +
      tasks(task("Teilnahmen bestätigen"), task("Catering festlegen")) +
      "<h3>Am Tag</h3>" +
      tasks(task("Aufbau"), task("Technik prüfen")) +
      callout("<p>Notfallkontakte und Zugänge für den Veranstaltungsort hier eintragen.</p>"),
  },
  // Templates of several linked databases below a start page.
  serviceDesk: serviceDeskTemplate((de) => de),
  crmSuite: crmTemplate((de) => de),
};

export type TemplateKey = keyof typeof templateCatalog;
export const templateKeys = Object.keys(templateCatalog) as [TemplateKey, ...TemplateKey[]];

// "@+3" → date in three days (lib/catalog-dates.ts).
export { resolveCatalogDates } from "./catalog-dates";
