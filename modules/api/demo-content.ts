// Example workspace of the public demo: a few pages that show every part of
// Flowplan – the editor with all blocks, a database with every view,
// relation, rollup and formula, a whiteboard, a journal and templates.
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import { eq } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { journalEntriesTable } from "@/modules/platform/db-schema/journal-entries";
import { journalSettingsTable } from "@/modules/platform/db-schema/journal-settings";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { htmlState } from "@/modules/document-model/document-server";
import { createPage } from "@/modules/workspaces/seed";
import { writeWhiteboard } from "@/modules/whiteboards/whiteboard";
import { applyStarterTemplate } from "@/modules/api/starter-templates";
import { dayTitle } from "@/modules/journal/journal";
import { indexPageTasks } from "@/modules/tasks/doc-tasks";
import { ct } from "@/modules/platform/content-locale";
import { colorOptions } from "@/modules/database-model/option-colors";
import type { Field, Row, View } from "@/modules/shared/types";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { mapAsync } from "@/modules/shared/each-async";
import { util } from "zod";

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
// The same day a month ago (the last day of a shorter month).
const monthAgo = () => {
  const d = new Date();
  const target = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d.getDate(), last));
  return Math.round((target.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 864e5);
};
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const link = (pageId: string, text: string) => `<a href="/#page=${pageId}">${text}</a>`;
const task = (text: string, done = false) =>
  `<li data-type="taskItem" data-checked="${done}"><label><input type="checkbox"${done ? " checked" : ""}></label><div><p>${text}</p></div></li>`;
const view = (vid: string, name: string, type: View["type"], extra: Partial<View> = {}): View =>
  ({ id: vid, name, type, filters: [], sorts: [], ...extra });

const setPage = async (pageId: string, values: Partial<typeof pagesTable.$inferInsert>) =>
  await orm.update(pagesTable).set(values).where(eq(pagesTable.id, pageId));
async function setDocument(pageId: string, html: string, icon?: string) {
  await orm.update(documentsTable).set({ html, state: htmlState(html) }).where(eq(documentsTable.page_id, pageId));
  if (icon) await setPage(pageId, { icon });
}
async function setDatabase(pageId: string, fields: Field[], views: View[], icon: string) {
  // Options with their colours, in place: later writes of `fields` keep them (#868).
  colorOptions(fields);
  await orm.update(databasesTable).set({ fields: JSON.stringify(fields), views: JSON.stringify(views) }).where(eq(databasesTable.page_id, pageId));
  await setPage(pageId, { icon });
}
async function addRow(pageId: string, user: string, position: number, cells: Row["cells"], content = "") {
  const rid = id();
  await orm.insert(rowsTable).values({ id: rid, page_id: pageId, cells: JSON.stringify(cells), position, created_by: user, updated_by: user, content });
  return rid;
}

// Whiteboard items from drafts with local ids (connectors refer to them).
async function setBoard(pageId: string, drafts: (Partial<WhiteboardItem> & { id: string; type: WhiteboardItem["type"] })[]) {
  const ids = new Map(drafts.map((d) => [d.id, randomUUID()]));
  const doc = new Y.Doc();
  const items = doc.getMap<Y.Map<unknown>>("items");
  drafts.forEach((draft, z) => {
    const map = new Y.Map<unknown>();
    for (const [key, value] of Object.entries({ ...draft, z }))
      if (key !== "id")
        map.set(
          key,
          (key === "from" || key === "to") && (util.isObject(value) || Array.isArray(value))
            ? { ...value, id: ids.get(draft[key]?.id || "") }
            : value,
        );
    items.set(ids.get(draft.id)!, map);
  });
  await writeWhiteboard(pageId, Y.encodeStateAsUpdate(doc));
  doc.destroy();
}

export async function seedDemoShowcase(workspace: string, space: string, user: string) {
  // ---- Team (relation target) -------------------------------------------
  const team = await createPage(workspace, space, user, "Team", "database");
  await setDatabase(
    team,
    [
      { id: "title", name: "Name", type: "text" },
      { id: "role", name: ct("Rolle", "Role"), type: "select", options: ["Design", ct("Entwicklung", "Engineering"), ct("Produkt", "Product")] },
      { id: "rate", name: ct("Stundensatz", "Hourly rate"), type: "number", format: "eur" },
      { id: "email", name: ct("E-Mail", "Email"), type: "email" },
    ],
    [view("gallery", ct("Karten", "Cards"), "gallery", { gallery: { cover: "none", fit: "cover", size: "medium" } }), view("table", ct("Tabelle", "Table"), "table")],
    "👥",
  );
  const people = await mapAsync([
    ["Mara Klein", "Design", 85, "mara@example.com"],
    ["Jonas Weber", ct("Entwicklung", "Engineering"), 95, "jonas@example.com"],
    ["Aylin Demir", ct("Produkt", "Product"), 90, "aylin@example.com"],
  ], async ([name, role, rate, email], i) => await addRow(team, user, i, { title: name, role, rate, email }));

  // ---- Projects: every view, relation, rollup, formula --------------------
  const projects = await createPage(workspace, space, user, ct("Projekte", "Projects"), "database");
  const [idea, doing, review, done] = [ct("Idee", "Idea"), ct("In Arbeit", "In progress"), "Review", ct("Erledigt", "Done||state")];
  const [high, medium, low] = [ct("Hoch", "High"), ct("Mittel", "Medium"), ct("Niedrig", "Low")];
  const tech = ct("Technik", "Engineering");
  // The formula names these two fields, so both come from one translation.
  const effort = ct("Aufwand (h)", "Effort (h)"), teamRate = ct("Stundensatz Team", "Team hourly rate");
  const fields: Field[] = [
    { id: "title", name: ct("Aufgabe", "Task"), type: "text" },
    { id: "status", name: "Status", type: "select", options: [idea, doing, review, done] },
    { id: "priority", name: ct("Priorität", "Priority"), type: "select", options: [high, medium, low] },
    { id: "start", name: "Start", type: "date" },
    { id: "due", name: ct("Fällig", "Due"), type: "date" },
    { id: "assignee", name: ct("Verantwortlich", "Assignee"), type: "person" },
    { id: "tags", name: "Tags", type: "multiselect", options: ["Design", tech, "Marketing"] },
    { id: "plan", name: ct("Geplant (h)", "Planned (h)"), type: "number" },
    { id: "hours", name: effort, type: "number" },
    { id: "done", name: ct("Abgenommen", "Approved"), type: "checkbox" },
    { id: "team", name: "Team", type: "relation", relationPage: team },
    { id: "rate", name: teamRate, type: "rollup", relationField: "team", rollupField: "rate", aggregate: "average" },
    { id: "cost", name: ct("Kosten", "Cost"), type: "formula", formula: `round(prop("${effort}") * prop("${teamRate}"), 0)`, format: "eur" },
    { id: "files", name: ct("Anhänge", "Attachments"), type: "files" },
  ];
  await setDatabase(
    projects,
    fields,
    [
      view("table", ct("Tabelle", "Table"), "table", { calculations: { hours: "sum", cost: "sum", done: "percent_checked" } }),
      view("board", "Board", "board", { groupBy: "status" }),
      view("calendar", ct("Kalender", "Calendar"), "calendar", { dateField: "due" }),
      view("timeline", ct("Zeitleiste", "Timeline"), "timeline", { dateField: "start", endDateField: "due" }),
      view("gallery", ct("Galerie", "Gallery"), "gallery"),
      view("list", ct("Liste", "List"), "list", { groupBy: "priority" }),
      view("feed", "Feed", "feed"),
      view("chart", ct("Diagramm", "Chart"), "chart", {
        chart: {
          kind: "bar",
          xField: "status",
          yField: "plan",
          aggregate: "sum",
          dateBucket: "month",
          order: "label_asc",
          includeEmpty: false,
          showValues: true,
          valueAxisLabel: ct("Stunden", "Hours"),
          measures: [{ field: "hours", aggregate: "sum" }],
        },
      }),
      view("form", ct("Formular", "Form"), "form"),
    ],
    "🚀",
  );
  // Planned hours per entry, compared with the actual effort in the chart.
  const planned = [20, 18, 8, 10, 6, 12];
  const projectRows: [string, string, string, number, number, string[], number, boolean, number[], string][] = [
    [ct("Neues Onboarding gestalten", "Design the new onboarding"), doing, high, -4, 6, ["Design"], 16, false, [0, 2], ct("<h2>Ziel</h2><p>Neue Personen finden sich in fünf Minuten zurecht.</p>", "<h2>Goal</h2><p>New people find their way around in five minutes.</p>") + "<ul data-type=\"taskList\">" + task(ct("Interviews auswerten", "Analyse the interviews"), true) + task(ct("Entwürfe testen", "Test the drafts")) + "</ul>"],
    [ct("Suche beschleunigen", "Speed up search"), review, high, -8, 1, [tech], 24, false, [1], ct("<p>Messung vorher: 420 ms, nachher: 90 ms.</p>", "<p>Measured before: 420 ms, after: 90 ms.</p>")],
    [ct("Newsletter im Herbst", "Autumn newsletter"), idea, medium, 5, 12, ["Marketing"], 6, false, [2], ""],
    [ct("Designsystem dokumentieren", "Document the design system"), done, medium, -20, -10, ["Design"], 12, true, [0], ct("<blockquote><p>Ein Akzent, warmes Papier, dunkle Tinte.</p></blockquote>", "<blockquote><p>One accent, warm paper, dark ink.</p></blockquote>")],
    [ct("Offline-Modus testen", "Test offline mode"), doing, low, -1, 9, [tech], 8, false, [1], ""],
    [ct("Preisseite überarbeiten", "Rework the pricing page"), idea, low, 10, 20, ["Marketing", "Design"], 10, false, [0, 2], ""],
  ];
  const projectIds = await mapAsync(projectRows, async ([title, status, priority, start, due, tags, hours, done, members, content], i) =>
    await addRow(
      projects,
      user,
      i,
      { title, status, priority, start: day(start), due: day(due), assignee: user, tags, plan: planned[i], hours, done, team: members.map((m) => people[m]) },
      content,
    ),
  );
  // A repeating entry shows series in calendar and timeline.
  const weekly = await addRow(projects, user, projectRows.length, { title: ct("Wochenplanung", "Weekly planning"), status: doing, priority: medium, start: day(0), due: day(0), tags: [], hours: 1 });
  await orm.update(rowsTable).set({ recurrence: JSON.stringify({ freq: "weekly", interval: 1, count: 8 }) }).where(eq(rowsTable.id, weekly));
  await orm.update(databasesTable).set({ fields: JSON.stringify(fields) }).where(eq(databasesTable.page_id, projects));

  // ---- Whiteboard ----------------------------------------------------------
  const board = await createPage(workspace, space, user, ct("Whiteboard: Ideen sammeln", "Whiteboard: collect ideas"), "whiteboard");
  await setPage(board, { icon: "🧠" });
  await setBoard(board, [
    { id: "f1", type: "frame", x: 0, y: 0, w: 520, h: 420, text: ct("Was wünschen sich Nutzer?", "What do users want?"), fill: "#e7f5ff" },
    { id: "f2", type: "frame", x: 580, y: 0, w: 520, h: 420, text: ct("Was bauen wir zuerst?", "What do we build first?"), fill: "#ebfbee" },
    { id: "n1", type: "sticky", x: 30, y: 60, w: 180, h: 160, text: ct("Schnellere Suche", "Faster search"), fill: "#fff6b6", fontSize: 16 },
    { id: "n2", type: "sticky", x: 240, y: 60, w: 180, h: 160, text: ct("Dunkles Design", "Dark theme"), fill: "#ffd8a8", fontSize: 16 },
    { id: "n3", type: "sticky", x: 30, y: 240, w: 180, h: 160, text: ct("Klick mich: verdeckte Antwort", "Click me: hidden answer"), fill: "#d0bfff", fontSize: 16, covered: true },
    { id: "s1", type: "shape", shape: "rounded", x: 640, y: 80, w: 200, h: 90, text: ct("Suche", "Search||noun"), fill: "#d3f9d8" },
    { id: "s2", type: "shape", shape: "diamond", x: 880, y: 60, w: 160, h: 130, text: "Test?", fill: "#fff3bf" },
    { id: "s3", type: "shape", shape: "ellipse", x: 740, y: 260, w: 200, h: 100, text: "Release", fill: "#e5dbff" },
    { id: "c1", type: "connector", x: 0, y: 0, w: 0, h: 0, from: { id: "s1", x: 0, y: 0 }, to: { id: "s2", x: 0, y: 0 }, endArrow: true, route: "curved" },
    { id: "c2", type: "connector", x: 0, y: 0, w: 0, h: 0, from: { id: "s2", x: 0, y: 0 }, to: { id: "s3", x: 0, y: 0 }, endArrow: true, route: "elbow" },
    { id: "t1", type: "text", x: 0, y: 460, w: 700, h: 60, text: ct("Tipp: V wählt aus, N setzt Zettel, L verbindet – und die Cursor der anderen siehst du live.", "Tip: V selects, N adds a note, L connects – and you see the others' cursors live."), fontSize: 18 },
    { id: "e1", type: "emoji", x: 1120, y: 20, w: 80, h: 80, emoji: "🎯", stamps: { [user]: "⭐" } },
    // Stamps on a note, a mind map (Tab adds branches), a symbol and a live
    // record card.
    { id: "m0", type: "shape", shape: "rounded", x: 0, y: 600, w: 180, h: 64, text: "Launch", fill: "#dbe4ff", stroke: "#1f2937", strokeWidth: 2 },
    { id: "m1", type: "shape", shape: "rounded", x: 260, y: 520, w: 160, h: 56, text: "Marketing", fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2 },
    { id: "m2", type: "shape", shape: "rounded", x: 260, y: 600, w: 160, h: 56, text: "Support", fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2 },
    { id: "m3", type: "shape", shape: "rounded", x: 260, y: 680, w: 160, h: 56, text: ct("Dokumentation", "Documentation"), fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2 },
    { id: "k1", type: "connector", x: 0, y: 0, w: 0, h: 0, from: { id: "m0", x: 180, y: 632 }, to: { id: "m1", x: 260, y: 548 }, endArrow: false, route: "curved", stroke: "#868e96" },
    { id: "k2", type: "connector", x: 0, y: 0, w: 0, h: 0, from: { id: "m0", x: 180, y: 632 }, to: { id: "m2", x: 260, y: 628 }, endArrow: false, route: "curved", stroke: "#868e96" },
    { id: "k3", type: "connector", x: 0, y: 0, w: 0, h: 0, from: { id: "m0", x: 180, y: 632 }, to: { id: "m3", x: 260, y: 708 }, endArrow: false, route: "curved", stroke: "#868e96" },
    { id: "i1", type: "emoji", x: 480, y: 580, w: 90, h: 90, emoji: "icon:Rocket:#337ea9" },
    { id: "r1", type: "card", x: 640, y: 560, w: 280, h: 120, pageId: projects, rowId: projectIds[0], fill: "#e0782c" },
    { id: "t2", type: "text", x: 0, y: 780, w: 900, h: 60, text: ct("Mindmap: Element wählen und Tab drücken. ⭐ = Stempel (E), K = Laserpointer, „Folge mir“ unten rechts.", "Mind map: select an element and press Tab. ⭐ = stamp (E), K = laser pointer, “Follow me” at the bottom right."), fontSize: 16 },
  ]);

  // ---- Journal with yesterday's open tasks --------------------------------
  const journal = await createPage(workspace, space, user, ct("Journal", "Journal"), "journal");
  const yesterday = await createPage(workspace, space, user, dayTitle(day(-1)), "document", journal);
  await setPage(yesterday, { journal_date: day(-1), icon: "day", position: -Number(day(-1).replaceAll("-", "")) });
  await setDocument(
    yesterday,
    ct("<p>Gestern: Onboarding-Entwürfe besprochen, Feedback eingearbeitet.</p>", "<p>Yesterday: discussed the onboarding drafts, worked in the feedback.</p>") +
      "<ul data-type=\"taskList\">" +
      task(ct("Protokoll verschicken", "Send the minutes"), true) +
      task(ct("Interviewtermine vereinbaren", "Schedule interviews")) +
      task(ct("Entwurf für die Preisseite skizzieren", "Sketch a draft for the pricing page")) +
      "</ul>",
  );
  // Template, trackers and a few earlier days: streak, heatmap, trends and
  // "An diesem Tag" have something to show.
  await orm.insert(journalSettingsTable).values({
    page_id: journal,
    template: ct(
      "<h3>Dankbar für</h3><p></p><h3>Fokus heute</h3><p></p><h3>Rückblick am Abend</h3><p></p>",
      "<h3>Grateful for</h3><p></p><h3>Focus today</h3><p></p><h3>Evening review</h3><p></p>",
    ),
    trackers: JSON.stringify([
      { id: "mood", name: ct("Stimmung", "Mood"), kind: "mood" },
      { id: "sleep", name: ct("Schlaf", "Sleep"), kind: "number", unit: "h" },
      { id: "sport", name: ct("Sport", "Exercise"), kind: "check" },
    ]),
  });
  type Trackers = { mood: number; sleep: number; sport?: boolean };
  const entry = async (pageId: string, values: Trackers, place = "") =>
    await orm.insert(journalEntriesTable).values({ page_id: pageId, data: JSON.stringify(values), place, updated_at: Date.now() });
  await entry(yesterday, { mood: 4, sleep: 7, sport: true }, ct("Büro", "Office"));
  const earlier: [number, string, Trackers, string][] = [
    [-2, ct("<h3>Dankbar für</h3><p>Den Kaffee mit Jana und die ruhige Zugfahrt.</p><h3>Rückblick am Abend</h3><p>Die Roadmap steht, das Team ist zufrieden.</p>", "<h3>Grateful for</h3><p>Coffee with Jana and the quiet train ride.</p><h3>Evening review</h3><p>The roadmap is done, the team is happy.</p>"), { mood: 5, sleep: 8, sport: false }, "Hamburg"],
    [-3, ct("<p>Langer Workshop-Tag. Viele Ideen auf dem Whiteboard gesammelt.</p>", "<p>Long workshop day. Collected lots of ideas on the whiteboard.</p>"), { mood: 3, sleep: 6, sport: true }, ct("Büro", "Office")],
    [-4, ct("<p>Kurzer Tag, abends Laufen an der Alster.</p>", "<p>Short day, a run along the Alster in the evening.</p>"), { mood: 4, sleep: 7.5, sport: true }, ""],
    [-7, ct("<p>Wochenstart: Prioritäten sortiert, drei Kundengespräche.</p>", "<p>Start of the week: sorted priorities, three client calls.</p>"), { mood: 3, sleep: 6.5 }, ""],
    [-9, ct("<p>Erster Entwurf der Preisseite, Feedback eingeholt.</p>", "<p>First draft of the pricing page, gathered feedback.</p>"), { mood: 4, sleep: 7 }, ""],
    [monthAgo(), ct("<p>Kick-off für das neue Projekt. Aufregend!</p>", "<p>Kick-off for the new project. Exciting!</p>"), { mood: 5, sleep: 8, sport: true }, "Berlin"],
  ];
  for (const [offset, html, values, place] of earlier) {
    const past = await createPage(workspace, space, user, dayTitle(day(offset)), "document", journal);
    await setPage(past, { journal_date: day(offset), icon: "day", position: -Number(day(offset).replaceAll("-", "")) });
    await setDocument(past, html);
    await entry(past, values, place);
  }

  // ---- Knowledge with sub pages from templates -----------------------------
  const knowledge = await createPage(workspace, space, user, ct("Wissen", "Knowledge"), "document");
  const faq = await createPage(workspace, space, user, "FAQ", "document", knowledge);
  await applyStarterTemplate(faq, user, "faq");
  const howto = await createPage(workspace, space, user, ct("Anleitung", "How-to guide"), "document", knowledge);
  await applyStarterTemplate(howto, user, "howto");
  await setDocument(
    knowledge,
    ct(
      `<p>Wissen wächst als Seitenbaum: ${link(faq, "FAQ")} und ${link(howto, ct("Anleitung", "How-to guide"))} sind Unterseiten dieser Seite und stammen aus der Vorlagengalerie.</p>`,
      `<p>Knowledge grows as a page tree: ${link(faq, "FAQ")} and ${link(howto, ct("Anleitung", "How-to guide"))} are sub-pages of this page and come from the template gallery.</p>`,
    ),
    "📚",
  );

  // ---- Editor tour: every block ---------------------------------------------
  const tour = await createPage(workspace, space, user, ct("Editor-Rundgang", "Editor tour"), "document");
  // A synced block: the same content here and on the welcome page.
  const synced = await createPage(workspace, space, user, ct("Synchronisierter Block", "Synced block"), "document", tour);
  await setPage(synced, { synced: 1 });
  await setDocument(
    synced,
    ct(
      "<p>📌 <strong>Synchronisiert:</strong> Dieser Hinweis steht im Editor-Rundgang und auf der Willkommensseite. Ändere ihn an einer Stelle – er ändert sich überall.</p>",
      "<p>📌 <strong>Synced:</strong> this note sits in the editor tour and on the welcome page. Change it in one place – it changes everywhere.</p>",
    ),
  );
  const linkedViews = JSON.stringify([view("linked-board", "Board", "board", { groupBy: "status" })]);
  const guest = ct("Demo-Gast", "Demo guest");
  const suggestion = (kind: "delete" | "insert", text: string) =>
    `<span data-suggestion="${kind}" data-suggestion-id="demo1" data-suggestion-author="${esc(user)}" data-suggestion-name="${guest}" data-suggestion-at="${Date.now()}">${text}</span>`;
  await setDocument(
    tour,
    [
      ct(
        "<p>Diese Seite zeigt, was der Editor kann. Tippe irgendwo <code>/</code> für das Blockmenü oder markiere Text für die Formatierung.</p>",
        "<p>This page shows what the editor can do. Type <code>/</code> anywhere for the block menu, or select text to format it.</p>",
      ),
      ct("<h2>Text und Formatierung</h2>", "<h2>Text and formatting</h2>"),
      ct(
        '<p><strong>Fett</strong>, <em>kursiv</em>, <u>unterstrichen</u>, <s>durchgestrichen</s>, <code>Code</code>, <mark data-color="#fff3bf" style="background-color:#fff3bf">markiert</mark>, <span style="color:#3b3fd8">farbig</span>, E = mc<sup>2</sup>, H<sub>2</sub>O und ein <span data-spoiler="true">verdeckter Spoiler – klick drauf</span>.</p>',
        '<p><strong>Bold</strong>, <em>italic</em>, <u>underlined</u>, <s>struck through</s>, <code>code</code>, <mark data-color="#fff3bf" style="background-color:#fff3bf">highlighted</mark>, <span style="color:#3b3fd8">coloured</span>, E = mc<sup>2</sup>, H<sub>2</sub>O and a <span data-spoiler="true">hidden spoiler – click it</span>.</p>',
      ),
      ct('<p data-indent="1">Mit Tab eingerückter Absatz.</p>', '<p data-indent="1">A paragraph indented with Tab.</p>'),
      ct(
        `<p>Erwähnung: <span data-mention="${esc(user)}" class="mention">@${guest}</span> · Link auf eine Seite: ${link(projects, ct("Projekte", "Projects"))}</p>`,
        `<p>Mention: <span data-mention="${esc(user)}" class="mention">@${guest}</span> · Link to a page: ${link(projects, ct("Projekte", "Projects"))}</p>`,
      ),
      ct("<h2>Listen und Aufgaben</h2>", "<h2>Lists and tasks</h2>"),
      ct(
        "<ul><li><p>Aufzählung</p><ul><li><p>verschachtelt</p></li></ul></li><li><p>zweiter Punkt</p></li></ul>",
        "<ul><li><p>Bulleted list</p><ul><li><p>nested</p></li></ul></li><li><p>second item</p></li></ul>",
      ),
      ct("<ol><li><p>Nummeriert</p></li><li><p>zweitens</p></li></ol>", "<ol><li><p>Numbered</p></li><li><p>second</p></li></ol>"),
      `<ul data-type="taskList">${task(ct("Erledigte Aufgabe", "Completed task"), true)}${task(ct("Offene Aufgabe", "Open task"))}` +
        `<li data-type="taskItem" data-checked="false" data-due="${day(1)}"><label><input type="checkbox"></label><div><p>${ct("Aufgabe mit Datum für", "Task with a date for")} <span data-mention="${esc(user)}" class="mention">@${guest}</span> – ${ct("steht unter „Meine Aufgaben“", "shows up in “My tasks”")}</p></div></li>` +
        `<li data-type="taskItem" data-checked="false" data-due="${day(-2)}"><label><input type="checkbox"></label><div><p>${ct("Überfällige Aufgabe", "Overdue task")}</p></div></li></ul>`,
      `<p data-reactions='${JSON.stringify({ "👍": [user], "🎉": [user] })}'>${ct(
        "Auf Absätze lässt sich reagieren – Cursor in einen Absatz setzen und rechts auf das Smiley tippen.",
        "You can react to paragraphs – put the cursor in a paragraph and tap the smiley on the right.",
      )}</p>`,
      ct("<h2>Vorschläge</h2>", "<h2>Suggestions</h2>"),
      ct(
        `<p>Im Vorschlagsmodus (Stift in der Werkzeugleiste) wird aus Änderungen ein Vorschlag: Das Treffen ist am ${suggestion("delete", ct("Montag", "Monday"))}${suggestion("insert", ct("Dienstag", "Tuesday"))} um 10 Uhr.</p>`,
        `<p>In suggestion mode (the pen in the toolbar) changes become suggestions: the meeting is on ${suggestion("delete", ct("Montag", "Monday"))}${suggestion("insert", ct("Dienstag", "Tuesday"))} at 10 am.</p>`,
      ),
      ct("<h2>Synchronisierter Block</h2>", "<h2>Synced block</h2>"),
      `<div data-synced-block="${synced}"></div>`,
      ct("<h2>Hervorheben und Aufklappen</h2>", "<h2>Highlight and toggle</h2>"),
      ct(
        '<aside data-callout="true"><p>💡 Ein Hinweis-Block für Wichtiges.</p></aside>',
        '<aside data-callout="true"><p>💡 A callout for what matters.</p></aside>',
      ),
      ct("<blockquote><p>Ein Zitat.</p></blockquote>", "<blockquote><p>A quote.</p></blockquote>"),
      ct(
        "<details><summary>Aufklappbarer Block</summary><div><p>Versteckter Inhalt, bis man ihn öffnet.</p></div></details>",
        "<details><summary>Toggle block</summary><div><p>Hidden content until you open it.</p></div></details>",
      ),
      ct("<h2>Code, Formeln und Diagramme</h2>", "<h2>Code, formulas and diagrams</h2>"),
      ct(
        '<pre><code class="language-typescript">const greeting = (name: string) =&gt; `Hallo ${name}!`;</code></pre>',
        '<pre><code class="language-typescript">const greeting = (name: string) =&gt; `Hello ${name}!`;</code></pre>',
      ),
      '<div data-math="\\int_0^1 x^2\\,dx = \\tfrac{1}{3}" class="math-block"></div>',
      `<p>${ct("Inline-Formel", "Inline formula")}: <span data-math="a^2 + b^2 = c^2" class="math-inline"></span></p>`,
      `<div data-mermaid="${esc(ct("flowchart LR\n  Idee --> Plan --> Umsetzung --> Release", "flowchart LR\n  Idea --> Plan --> Build --> Release"))}" class="mermaid-block"></div>`,
      ct("<h2>Tabelle und Spalten</h2>", "<h2>Table and columns</h2>"),
      ct(
        "<table><tbody><tr><th><p>Plan</p></th><th><p>Status</p></th></tr><tr><td><p>Onboarding</p></td><td><p>In Arbeit</p></td></tr><tr><td><p>Suche</p></td><td><p>Review</p></td></tr></tbody></table>",
        "<table><tbody><tr><th><p>Plan</p></th><th><p>Status</p></th></tr><tr><td><p>Onboarding</p></td><td><p>In progress</p></td></tr><tr><td><p>Search</p></td><td><p>Review</p></td></tr></tbody></table>",
      ),
      ct(
        '<div data-columns="true"><div data-column="true"><h3>Links</h3><p>Zwei Spalten nebeneinander – auf dem Handy untereinander.</p></div><div data-column="true"><h3>Rechts</h3><p>Blöcke lassen sich per Griff zwischen Spalten ziehen.</p></div></div>',
        '<div data-columns="true"><div data-column="true"><h3>Left</h3><p>Two columns side by side – stacked on the phone.</p></div><div data-column="true"><h3>Right</h3><p>Drag blocks between columns by their handle.</p></div></div>',
      ),
      ct("<h2>Datenbank und Whiteboard im Dokument</h2>", "<h2>Database and whiteboard in the document</h2>"),
      `<div data-linked-database="${randomUUID()}" data-linked-source="${projects}" data-linked-views="${esc(linkedViews)}" data-linked-version="1"></div>`,
      `<div data-whiteboard="${board}" data-whiteboard-height="380"></div>`,
      ct("<h2>Einbettung</h2>", "<h2>Embed</h2>"),
      '<iframe src="https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ"></iframe>',
      "<hr>",
      ct(
        "<p>Text markieren und „Kommentieren“ wählen (oder unter „Textkommentare“ auf „Neu“ klicken) startet eine Diskussion direkt an der Stelle.</p>",
        "<p>Select text and choose “Comment” (or click “New” under “Text comments”) to start a discussion right at that spot.</p>",
      ),
    ].join(""),
    "✍️",
  );

  // ---- Welcome page, first in the tree --------------------------------------
  const welcome = await createPage(workspace, space, user, ct("Willkommen in der Demo", "Welcome to the demo"), "document");
  await setPage(welcome, { position: -1 });
  const [tourName, projectsName, journalName, knowledgeName] = [
    ct("Editor-Rundgang", "Editor tour"),
    ct("Projekte", "Projects"),
    ct("Journal", "Journal"),
    ct("Wissen", "Knowledge"),
  ];
  await setDocument(
    welcome,
    ct(
      "<p>Das ist dein eigener Demo-Arbeitsbereich. Probiere alles aus – er wird gelöscht, sobald du die Demo beendest.</p>",
      "<p>This is your own demo workspace. Try everything – it is deleted as soon as you end the demo.</p>",
    ) +
      `<div data-synced-block="${synced}"></div>` +
      `<aside data-callout="true"><p>👉 ${ct("Lieblingsstellen", "Favourite spots")}: ${link(tour, tourName)}, ${link(projects, projectsName)} (${ct("neun Ansichten", "nine views")}), ${link(board, "Whiteboard")} ${ct("und", "and")} ${link(journal, journalName)}.</p></aside>` +
      ct("<h2>Was du hier findest</h2>", "<h2>What you find here</h2>") +
      `<ul><li><p>${link(tour, tourName)} – ${ct("alle Blöcke: Aufgaben, Code, Formeln, Diagramme, Spalten, Spoiler, Einbettungen.", "every block: tasks, code, formulas, diagrams, columns, spoilers, embeds.")}</p></li>` +
      `<li><p>${link(projects, projectsName)} – ${ct("Tabelle, Board, Kalender, Zeitleiste, Galerie, Liste, Feed, Diagramm und Formular; mit Relation zu", "table, board, calendar, timeline, gallery, list, feed, chart and form; with a relation to")} ${link(team, "Team")}, ${ct("Rollup und Formel.", "a rollup and a formula.")}</p></li>` +
      `<li><p>${link(board, "Whiteboard")} – ${ct("Rahmen, Zettel, Formen, Verbindungen und ein verdeckter Zettel.", "frames, notes, shapes, connectors and a hidden note.")}</p></li>` +
      `<li><p>${link(journal, journalName)} – ${ct("die offenen Aufgaben von gestern sind heute schon da.", "yesterday's open tasks are already here today.")}</p></li>` +
      `<li><p>${link(knowledge, knowledgeName)} – ${ct("Unterseiten aus der Vorlagengalerie.", "sub-pages from the template gallery.")}</p></li></ul>` +
      ct("<h2>Probier das</h2>", "<h2>Try this</h2>") +
      '<ul data-type="taskList">' +
      task(ct("Tippe <code>/</code> in einem Dokument und wähle einen Block", "Type <code>/</code> in a document and choose a block")) +
      task(ct("Ziehe eine Karte im Board in eine andere Spalte", "Drag a card on the board to another column")) +
      task(ct("Öffne die Vorlagen unten in der Seitenleiste", "Open the templates at the bottom of the sidebar")) +
      task(ct("Drücke ⌘K (Strg+K) und suche nach „Onboarding“", "Press ⌘K (Ctrl+K) and search for “Onboarding”")) +
      "</ul>",
    "👋",
  );
  // "Meine Aufgaben" shows the tasks of the tour right away.
  await indexPageTasks(tour);
  return welcome;
}
