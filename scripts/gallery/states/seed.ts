// The untidy workspace of the interface's states (npm run gallery -- --set
// states): what people really have after two years – names that are too long
// or without a single space, empty fields, 2,000 records in one database,
// pages nine levels deep, far too many tags, numbers in the billions, German
// and Russian words, half of the pages without an icon, people without a
// picture. Everyone and everything is made up.
import type { APIRequestContext } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { diagramPng, DIAGRAM_REGIONS } from "../../../tests/helpers/png";
// @ts-ignore – plain JavaScript module
import { ACCOUNT, seedAccount } from "../../production-server.mjs";
import { commandFor, GALLERY_DAY } from "../seed";
import type { Ids, Seeded } from "../types";

export const PASSWORD = "ein-langes-passwort";
export const LONG = {
  workspace: "Forschungsverbund Ostseeküste – Geschäftsstelle, Labore und Außenstellen",
  space: "Öffentlichkeitsarbeit, Veranstaltungen und Mitgliederverwaltung (ab 2024 gemeinsam)",
  document: "Protokoll der 27. ordentlichen Mitgliederversammlung einschließlich aller Anträge, Abstimmungen, Gegenreden und nachgereichten Stellungnahmen (Entwurf, noch nicht freigegeben)",
  noSpaces: "2026-10-14_Messreihe_Sedimentproben_Station-07_korrigiert_v3_FINAL_wirklich-final_mit-Anmerkungen",
  database: "Vorgänge Geschäftsstelle und Außenstellen 2019–2026 (zusammengeführt aus drei alten Listen)",
  task: "Verkehrssicherungspflichtverletzungsnachweis für den Steg an der Südmole mit der Berufsgenossenschaft und der Stadtverwaltung abstimmen und danach allen Beteiligten schriftlich bestätigen",
  russian: "Согласование перераспределения ответственности между подразделениями и достопримечательностями Калининградской области",
};
const PEOPLE = {
  long: "Dr.-Ing. Maximiliane-Theodora Freifrau von Schwarzenberg-Obermüller",
  russian: "Александра Константиновна Преображенская-Вознесенская",
  short: "Jo",
  address: "praktikum.oeffentlichkeitsarbeit.sommer2026@forschungsverbund-ostseekueste.example",
  viewer: "Bartholomäus Wolkenstein",
};

export type StateIds = Ids & {
  folderId: string;
  deepId: string;
  spreadsheetId: string;
  presentationId: string;
  channelId: string;
  longTaskRow: string;
  // The same kinds of page in the workspace of the person who has nothing yet.
  none: { workspaceId: string; spaceId: string; documentId: string; databaseId: string; whiteboardId: string; journalId: string; dashboardId: string; folderId: string; channelId: string };
};

const VIEWS = (day: string, group: string) => [
  { id: "table", name: "Alle Vorgänge, neueste zuerst, ohne Archiv", type: "table", filters: [], sorts: [] },
  { id: "board", name: "Nach Bearbeitungsstand", type: "board", filters: [], sorts: [], groupBy: group },
  { id: "gallery", name: "Galerie", type: "gallery", filters: [], sorts: [] },
  { id: "calendar", name: "Fristenkalender", type: "calendar", filters: [], sorts: [], dateField: day },
  { id: "timeline", name: "Zeitleiste", type: "timeline", filters: [], sorts: [], dateField: day },
  { id: "list", name: "Liste", type: "list", filters: [], sorts: [] },
  { id: "chart", name: "Auswertung", type: "chart", filters: [], sorts: [], groupBy: group },
];
export const STATUS = ["Neu", "In Bearbeitung", "Wartet auf Rückmeldung der Berufsgenossenschaft", "Zurückgestellt", "На согласовании у руководителя отдела", "Erledigt", "Abgelehnt", "Doppelt"];
const TAGS = [
  "Haushalt", "Arbeitsschutz", "Datenschutzgrundverordnung", "Fördermittelbewirtschaftung", "Ehrenamt", "Labor", "Steg", "Boot", "Presse", "Schulprojekt", "Winter", "2024", "2025", "2026",
  "Достопримечательность", "dringend", "DRINGEND!!", "sehr dringend", "Rückfrage", "intern", "extern", "Vertragsverlängerungsoption", "IT", "🐟 Fischbestand", "Sonstiges",
];
const SUBJECTS = ["Rechnung", "Anfrage", "Schaden", "Antrag", "Einladung", "Bestellung", "Kündigung", "Beschwerde", "Messung", "Führung"];
const ABOUT = ["Bootshaus", "Labor 3", "Schulklasse 7b", "Steg Südmole", "Jahresbericht", "Drucker im Erdgeschoss", "Mitgliedsausweis", "Fischbrötchenstand", "Außenstelle Greifswald", "Sommerfest"];

type Api = APIRequestContext;
type Command = ReturnType<typeof commandFor>;

const picture = (i: number, w = 640, h = 420) => diagramPng(w, h, DIAGRAM_REGIONS.map((r, k) => ({ ...r, x: (r.x + i * 0.17 + k * 0.03) % 0.75, y: (r.y + i * 0.11) % 0.7 })));

async function upload(api: Api, origin: string, pageId: string, name: string, mimeType: string, buffer: Buffer) {
  const response = await api.post("/api/upload", { headers: { origin }, multipart: { pageId, file: { name, mimeType, buffer } } });
  if (!response.ok()) throw new Error(`upload ${name}: ${response.status()} ${(await response.text()).slice(0, 200)}`);
  return (await response.json()) as { id: string; url: string };
}
export async function writeDocument(api: Api, command: Command, pageId: string, html: string) {
  const { htmlState } = await import("../../../lib/document-server");
  const { generation } = await (await api.get(`/api/pages/${pageId}`)).json();
  await command({ action: "document.sync", pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
}

// People and their sessions, straight into the database of the gallery's own
// server (as tests/browser/guests.spec.ts): no invitation, no e-mail.
function addPeople(dataDir: string, workspaceId: string) {
  const sqlite = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  try {
    sqlite.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout = 15000");
    const add = (name: string, role: string, email = `${randomUUID()}@example.test`) => {
      const id = randomUUID();
      const token = randomBytes(32).toString("hex");
      sqlite.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(id, `states:${id}`, name, email, Date.now());
      sqlite.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, id, role);
      sqlite.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), id, "[]", Date.now() + 6 * 3_600_000);
      return { id, token };
    };
    return {
      long: add(PEOPLE.long, "editor"),
      russian: add(PEOPLE.russian, "editor"),
      short: add(PEOPLE.short, "editor"),
      address: add(PEOPLE.address, "editor", PEOPLE.address),
      viewer: add(PEOPLE.viewer, "viewer", "wolkenstein@example.test"),
    };
  } finally {
    sqlite.close();
  }
}

export async function seedStates(api: Api, origin: string, { dataDir }: { fresh: boolean; dataDir?: string }): Promise<Seeded> {
  if (!dataDir) throw new Error("--set states starts its own server (no --url)");
  const base = await seedAccount(api, origin, ACCOUNT, { language: "en" });
  const command = commandFor(api, origin);
  const { workspaceId, spaceId } = base;
  await command({ action: "profile.settingsLevel", level: "expert" });
  await command({ action: "workspace.modules", workspaceId, turnOn: ["chat"] });
  await command({ action: "workspace.update", workspaceId, name: LONG.workspace });
  const people = addPeople(dataDir, workspaceId);
  const me = (await (await api.get("/api/bootstrap")).json()).user.id as string;

  const page = async (kind: string, title: string, parentId?: string, extra: Record<string, unknown> = {}) =>
    (await command({ action: "page.create", workspaceId, spaceId, kind, title, ...(parentId ? { parentId } : {}), ...extra })).id as string;
  const icon = (pageId: string, value: string) => command({ action: "page.update", pageId, patch: { icon: value } });

  // Spaces: a long one, one without a word to break, a private one.
  const long = (await command({ action: "space.create", workspaceId, name: LONG.space })).id as string;
  await command({ action: "space.create", workspaceId, name: "Donaudampfschifffahrtsgesellschaftskapitänsverwaltung" });
  await command({ action: "space.create", workspaceId, name: "Региональное представительство" });
  await command({ action: "space.create", workspaceId, name: "x", private: true });
  for (const title of ["Pressespiegel", "Veranstaltungskalender (alt)", "Untitled", "Untitled"]) await command({ action: "page.create", workspaceId, spaceId: long, kind: "document", title });

  // Pages in the first space, icons only on some.
  const sandboxId = await page("document", "Ablage");
  const documentId = await page("document", LONG.document);
  await icon(documentId, "📜");
  await page("document", LONG.noSpaces);
  await icon(await page("document", LONG.russian), "🏛️");
  await page("document", "ToDo");
  await icon(await page("document", "👨‍👩‍👧‍👦🏳️‍🌈 Familienfreizeit 🎉🎉🎉"), "🏕️");
  await page("whiteboard", "Skizze");
  // Nine levels deep.
  let deepId = await page("document", "Außenstellen");
  for (const title of ["Greifswald", "Gebäude B", "Erdgeschoss", "Technikraum", "Schaltschrank links", "Sicherungen", "Messprotokolle der Elektrofachkraft", "2026"]) deepId = await page("document", title, deepId);
  await writeDocument(api, command, deepId, "<p>Alle Sicherungen geprüft, Nr. 14 getauscht.</p>");

  const shot = await upload(api, origin, documentId, `${LONG.noSpaces}.png`, "image/png", picture(1));
  await writeDocument(api, command, documentId, documentHtml(shot.url));

  // The big database: 2,000 records, 17 properties.
  const databaseId = await page("database", LONG.database);
  const current = (await (await api.get(`/api/pages/${databaseId}`)).json()).database;
  await command({
    action: "database.update",
    pageId: databaseId,
    version: current.version,
    fields: [
      { id: "title", name: "Bezeichnung des Vorgangs", type: "text" },
      { id: "status", name: "Bearbeitungsstand laut Geschäftsordnung", type: "select", options: STATUS },
      { id: "who", name: "Zuständig", type: "person", multiPerson: true },
      { id: "date", name: "Frist", type: "date" },
      { id: "tags", name: "Schlagwörter", type: "multiselect", options: TAGS },
      { id: "sum", name: "Bewilligte Fördersumme", type: "number", format: "eur" },
      { id: "count", name: "Anzahl", type: "number" },
      { id: "done", name: "Geprüft", type: "checkbox" },
      { id: "progress", name: "Fortschritt", type: "number", format: "percent" },
      { id: "link", name: "Link", type: "url" },
      { id: "mail", name: "E-Mail-Adresse der Ansprechperson", type: "email" },
      { id: "phone", name: "Telefon", type: "phone" },
      { id: "note", name: "Bemerkungen", type: "text" },
      { id: "Vertragsverlängerungsoption", name: "Vertragsverlängerungsoptionsausübungsfrist", type: "date" },
      { id: "key", name: "Nr.", type: "id", prefix: "VORGANG" },
      { id: "made", name: "Angelegt", type: "created_at" },
      { id: "formula", name: "Summe pro Stück", type: "formula", formula: "Anzahl * 2" },
    ],
    views: VIEWS("date", "status"),
  });
  const everyone = [me, people.long.id, people.russian.id, people.short.id, people.address.id];
  const rows = Array.from({ length: 2000 }, (_, i): Record<string, unknown> => {
    // Without surprises on every run: everything from the number alone.
    const day = new Date(Date.UTC(2026, 9, 15) + ((i * 37) % 400 - 200) * 86_400_000).toISOString().slice(0, 10);
    const row: Record<string, unknown> = { title: `${SUBJECTS[i % 10]} ${ABOUT[(i * 7) % 10]} ${1000 + i}` };
    if (i % 5) row.status = STATUS[(i * 3) % STATUS.length];
    if (i % 3) row.date = day;
    if (i % 4) row.who = [everyone[i % everyone.length]];
    if (i % 2) row.tags = [TAGS[i % TAGS.length]];
    if (i % 7) row.sum = ((i * 7919) % 100000) / 10;
    if (i % 6 === 0) row.done = true;
    return row;
  });
  // The first records are what a screen shows: the worst of all.
  const today = GALLERY_DAY;
  rows.splice(
    0,
    9,
    {
      title: LONG.task, status: STATUS[2], who: everyone, date: today, tags: TAGS.slice(0, 14), sum: 1234567890.12, count: 1, done: true, progress: 100,
      link: "https://www.forschungsverbund-ostseekueste.example/verwaltung/vorgaenge/2026/10/verkehrssicherungspflicht?ansicht=druck&seite=1#abschnitt-14",
      mail: "praktikum.oeffentlichkeitsarbeit.sommer2026@forschungsverbund-ostseekueste.example", phone: "+49 (0) 3834 / 555-0123-4567 Durchwahl 89",
      note: "Bitte unbedingt vorher anrufen, die Zentrale ist nur dienstags von 9 bis 11 Uhr besetzt.\nZweite Zeile.\nDritte Zeile mit noch mehr Text, der eigentlich in das Dokument des Eintrags gehört.",
      Vertragsverlängerungsoption: "2031-12-31",
    },
    { title: LONG.noSpaces, status: STATUS[1], date: today, sum: -99999999.99, tags: ["Vertragsverlängerungsoption"] },
    { title: "" },
    { title: LONG.russian, status: STATUS[4], who: [people.russian.id], date: today, tags: ["Достопримечательность", "Datenschutzgrundverordnung"], count: 9007199254740991 },
    { title: "?" , date: today },
    { title: "Sommerfest 🎉🎣🐟", status: STATUS[5], who: [people.short.id], date: "2026-10-16", sum: 0, count: 0, progress: 0 },
    { title: "Test", status: STATUS[0], date: today },
    { title: "Test", status: STATUS[0], date: today },
    { title: "Rückruf Hafenmeisterin", status: STATUS[0], who: [me], date: "2026-10-13" },
  );
  for (let i = 0; i < rows.length; i += 500) await command({ action: "rows.import", pageId: databaseId, rows: rows.slice(i, i + 500) });
  const list = (await (await api.get(`/api/pages/${databaseId}`)).json()).rows as { id: string; cells: { title?: string } }[];
  const longTaskRow = list.find((r) => r.cells.title === LONG.task)?.id ?? list[0].id;

  // A journal of a few days, the last one long.
  const journalId = await page("journal", "Tagebuch der Geschäftsstelle, geführt von allen im Wechsel");
  // The server only takes its own day: the journal's scenes run in real time.
  const now = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
  const { dayId } = (await command({ action: "journal.roll", workspaceId, pageId: journalId, date: now, day: now })) as { dayId?: string };
  if (dayId) await writeDocument(api, command, dayId, documentHtml("").slice(0, 2400)).catch((e) => console.warn(`States seed: journal day (${String(e.message).slice(0, 120)})`));

  const whiteboardId = await page("whiteboard", "Ablaufplan Hafenfest mit allen Zuständigkeiten, Fluchtwegen und Stromanschlüssen");
  await boardItems(api, command, whiteboardId);

  const dashboardId = await page("dashboard", "Kennzahlen für Vorstand, Beirat, Fördermittelgeber und die Öffentlichkeit");
  const tile = (id: string, title: string, aggregate: string, field: string) => ({ id, type: "number", size: "small", title, source: databaseId, view: "", aggregate, field, target: null });
  await command({
    action: "dashboard.save",
    pageId: dashboardId,
    tiles: [
      tile("sum", "Insgesamt bewilligte Fördersumme aller laufenden Vorgänge", "sum", "sum"),
      tile("count", "Vorgänge", "count", ""),
      tile("many", "Anzahl", "sum", "count"),
      { id: "chart", type: "chart", size: "medium", title: "Vorgänge nach Bearbeitungsstand laut Geschäftsordnung", source: databaseId, view: "", kind: "bar", xField: "status", aggregate: "count", yField: "" },
      { id: "pie", type: "chart", size: "medium", title: "Schlagwörter", source: databaseId, view: "", kind: "donut", xField: "tags", aggregate: "count", yField: "" },
      { id: "text", type: "text", size: "full", title: "Hinweis", text: "Die Zahlen sind **vorläufig**. Rückfragen an die Geschäftsstelle." },
    ],
  });

  // Files: long names, many kinds; a spreadsheet and a presentation.
  const folderId = await page("folder", "Scans, Verträge, Fotos und alles andere, was noch einsortiert werden muss");
  await page("folder", "Ausgangsrechnungen_2019-2026_unsortiert_bitte-nicht-loeschen", folderId);
  await page("folder", "a", folderId);
  await upload(api, origin, folderId, `${LONG.noSpaces}.png`, "image/png", picture(2));
  await upload(api, origin, folderId, "Lageplan.png", "image/png", picture(3, 200, 900));
  await upload(api, origin, folderId, "Protokoll der Vorstandssitzung vom 14. Oktober 2026 mit allen Anlagen und Unterschriften.txt", "text/plain", Buffer.from("x\n".repeat(4000)));
  await upload(api, origin, folderId, "Договор аренды помещения (копия).csv", "text/csv", Buffer.from("Name;Betrag\nA;1\n"));
  await upload(api, origin, folderId, "ohne-endung", "application/octet-stream", Buffer.alloc(2_600_000));
  const sheet = await (await api.post("/api/office/new", { headers: { origin }, data: { pageId: folderId, kind: "sheet", name: "Haushaltsplan 2027 mit Nachträgen, Rückstellungen und Umlagen" } })).json();
  const { deck } = await import("../../../tests/helpers/office-deck");
  const slides = await upload(
    api, origin, folderId, "Jahresrückblick für die Mitgliederversammlung – gekürzte Fassung ohne Personalthemen.pptx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    await deck([
      { title: "Jahresrückblick der Geschäftsstelle, der Labore und aller Außenstellen 2026", text: "Verkehrssicherungspflichtverletzungsnachweis" },
      { title: "Was gut lief", body: Array.from({ length: 14 }, (_, i) => `${i + 1}. Punkt mit einer etwas längeren Erklärung, die über die Zeile hinausgeht`) },
      { title: "Kosten", table: [["Posten", "Betrag"], ["Fördermittelbewirtschaftung", "1.234.567.890,12 €"], ["Достопримечательности", "—"]] },
    ]),
  );

  // Own to-dos next to the assigned records.
  const todo = await page("document", "Meine Liste");
  const task = (text: string, due: string) => `<li data-type="taskItem" data-checked="false"${due ? ` data-due="${due}"` : ""}><p>${text}</p></li>`;
  await writeDocument(api, command, todo, `<ul data-type="taskList">${[task(LONG.task, "2026-10-12"), task(LONG.noSpaces, "2026-10-15"), task("Anrufen", "2026-10-15"), task(LONG.russian, "2026-10-19"), task("Irgendwann mal", "")].join("")}</ul>`);

  // The General channel, written by several people.
  const channels = (await (await api.get(`/api/chat/channels?workspace=${workspaceId}`)).json()).channels as { id: string; general: boolean; spaceId: string }[];
  const channelId = channels.find((c) => c.general && c.spaceId === spaceId)?.id ?? channels[0].id;
  const chat = [
    [people.long, "Guten Morgen zusammen, ich habe das Protokoll überarbeitet. Bitte lest vor allem den Abschnitt zur Verkehrssicherungspflicht, dort gab es die meisten Gegenreden, und ich bin mir bei der Formulierung im dritten Absatz noch nicht sicher."],
    [people.short, "ok"],
    [people.russian, "Достопримечательности Калининградской области – материалы будут завтра."],
    [people.short, `https://www.forschungsverbund-ostseekueste.example/${LONG.noSpaces}/${LONG.noSpaces}`],
    [people.address, "🎉🎉🎉"],
    [people.long, "- Steg\n- Boot\n- **Haftpflichtversicherungsnachweis**\n\n> Wer kümmert sich darum?"],
  ] as const;
  for (const [person, text] of chat) await as(api, origin, person.token, { action: "chat.send", channelId, text });

  seedInbox(dataDir, me, { documentId, databaseId, rowId: longTaskRow, actors: [people.long.id, people.russian.id, people.short.id] });

  // Someone who has nothing: an account and a workspace of its own.
  const none = await seedNothing(origin, command);

  const ids: StateIds = {
    workspaceId, spaceId, documentId, databaseId, whiteboardId, journalId, dashboardId, sandboxId, folderId, deepId, channelId, longTaskRow,
    rowId: longTaskRow, workflowId: base.workflowId, notebookId: "", publicDocToken: "", publicDbToken: "", shareLinkToken: "", formToken: "", ticketsId: "",
    spreadsheetId: sheet.id, presentationId: slides.id, none: none.ids,
  };
  return { ids, sessions: { viewer: people.viewer.token, colleague: people.long.token, none: none.token } };
}

async function as(api: Api, origin: string, token: string, data: Record<string, unknown>) {
  // The account's own cookie stays with `api`: a request by hand.
  const response = await fetch(`${origin}/api/command`, { method: "POST", headers: { origin, "content-type": "application/json", cookie: `flowplan_session=${token}` }, body: JSON.stringify(data) });
  if (!response.ok) throw new Error(`${data.action}: ${response.status} ${(await response.text()).slice(0, 200)}`);
  return response.json();
}

// A new account, everything of the start thrown away, one empty page of
// every kind.
async function seedNothing(origin: string, admin: Command) {
  await admin({ action: "admin.settings", settings: { allowSignup: true } });
  const registered = await fetch(`${origin}/api/auth/register`, { method: "POST", headers: { origin, "content-type": "application/json", "accept-language": "en-US" }, body: JSON.stringify({ name: "Noa Leer", email: "noa@example.test", password: PASSWORD }) });
  if (!registered.ok) throw new Error(`register: ${registered.status} ${await registered.text()}`);
  const token = /flowplan_session=([^;]+)/.exec(registered.headers.getSetCookie().join("\n"))![1];
  const get = async (path: string) => (await fetch(`${origin}${path}`, { headers: { cookie: `flowplan_session=${token}` } })).json();
  const command = (data: Record<string, unknown>) => as(null as never, origin, token, data);
  await command({ action: "profile.onboarded" });
  const boot = await get("/api/bootstrap");
  const workspaceId = boot.workspace.id as string;
  const spaceId = boot.spaces[0].id as string;
  for (const p of boot.pages as { id: string }[]) await command({ action: "page.delete", pageId: p.id }).catch(() => {});
  const make = async (kind: string, title = "") => (await command({ action: "page.create", workspaceId, spaceId, kind, title: title || "Untitled" })).id as string;
  const ids = {
    workspaceId, spaceId,
    documentId: await make("document"), databaseId: await make("database"), whiteboardId: await make("whiteboard"),
    journalId: await make("journal", "Journal"), dashboardId: await make("dashboard"), folderId: await make("folder"), channelId: "",
  };
  const { database } = await get(`/api/pages/${ids.databaseId}`);
  await command({
    action: "database.update", pageId: ids.databaseId, version: database.version,
    fields: [{ id: "title", name: "Name", type: "text" }, { id: "status", name: "Status", type: "select", options: ["Open", "Done"] }, { id: "date", name: "Date", type: "date" }],
    views: VIEWS("date", "status").map((v) => ({ ...v, name: v.type[0].toUpperCase() + v.type.slice(1) })),
  });
  for (const row of ((await get(`/api/pages/${ids.databaseId}`)).rows ?? []) as { id: string; version?: number }[]) await command({ action: "row.delete", pageId: ids.databaseId, rowId: row.id, version: row.version }).catch(() => {});
  return { ids, token };
}

async function boardItems(api: Api, command: Command, id: string) {
  const Y = await import("yjs");
  const data = await (await api.get(`/api/pages/${id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const items: Record<string, Record<string, unknown>> = {
    a: { type: "sticky", x: 0, y: 0, w: 200, h: 200, z: 1, text: "Verkehrssicherungspflichtverletzungsnachweis" },
    b: { type: "sticky", x: 220, y: 0, w: 200, h: 200, z: 2, text: LONG.task },
    c: { type: "sticky", x: 440, y: 0, w: 200, h: 200, z: 3, text: "ok" },
    d: { type: "text", x: 0, y: 240, w: 420, h: 60, z: 4, text: LONG.russian },
    e: { type: "shape", shape: "rectangle", x: 0, y: 340, w: 180, h: 80, z: 5, text: "Stromanschlussübergabepunkt Hafenmeisterei", color: "#d0ebff" },
    f: { type: "shape", shape: "ellipse", x: 260, y: 340, w: 180, h: 80, z: 6, text: "", color: "#ffd8a8" },
  };
  for (let i = 0; i < 60; i++) items[`n${i}`] = { type: "sticky", x: 700 + (i % 10) * 210, y: Math.floor(i / 10) * 210, w: 200, h: 200, z: 10 + i, text: `${SUBJECTS[i % 10]} ${ABOUT[(i * 3) % 10]}` };
  for (const [key, props] of Object.entries(items)) doc.getMap("items").set(key, new Y.Map<unknown>(Object.entries(props)));
  await command({ action: "whiteboard.sync", pageId: id, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
}

function seedInbox(dataDir: string, userId: string, r: { documentId: string; databaseId: string; rowId: string; actors: string[] }) {
  const sqlite = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  try {
    sqlite.exec("PRAGMA busy_timeout = 15000");
    const now = Date.UTC(2026, 9, 15, 7, 30);
    const insert = sqlite.prepare("INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,link,created_at,read_at,actor_id,subtype,severity,params,excerpt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    const names = [PEOPLE.long, PEOPLE.russian, PEOPLE.short];
    for (let i = 0; i < 40; i++) {
      const at = new Date(now - (i * 47 + 5) * 60_000).toISOString().replace("T", " ").slice(0, 19);
      const actor = names[i % 3];
      const title = i % 4 === 0 ? LONG.noSpaces : LONG.document;
      insert.run(randomUUID(), userId, `${actor} hat dich in einem Kommentar in „${title}“ erwähnt`, r.documentId, null, "mention", null, at, i > 25 ? at : null, r.actors[i % 3], "comment_mention", null, JSON.stringify({ actor, page: title }),
        ["@Mara bitte noch einmal ansehen, der dritte Absatz widerspricht der Satzung in der Fassung von 2019, und die Verkehrssicherungspflichtverletzungsnachweise fehlen komplett.", "ok", LONG.russian][i % 3]);
    }
  } finally {
    sqlite.close();
  }
}

function documentHtml(image: string) {
  const cells = (tag: string, list: string[]) => `<tr>${list.map((c) => `<${tag}><p>${c}</p></${tag}>`).join("")}</tr>`;
  return [
    `<h1>${LONG.document}</h1>`,
    `<p>Anwesend: ${PEOPLE.long}, ${PEOPLE.russian}, ${PEOPLE.short} und 214 weitere stimmberechtigte Mitglieder. Entschuldigt: niemand.</p>`,
    `<h2>Rechtsschutzversicherungsgesellschaftenvergleich und Verkehrssicherungspflichtverletzungsnachweis</h2>`,
    `<p>https://www.forschungsverbund-ostseekueste.example/${LONG.noSpaces}/${LONG.noSpaces}?druck=1</p>`,
    `<ul><li><p>Erste Ebene</p><ul><li><p>Zweite Ebene</p><ul><li><p>Dritte Ebene</p><ul><li><p>Vierte Ebene mit einem Satz, der auf dem Telefon sicher nicht mehr in eine Zeile passt</p></li></ul></li></ul></li></ul></li></ul>`,
    `<table><tbody>${cells("th", ["Posten", "Fördermittelbewirtschaftung", "Bewilligt", "Abgerufen", "Rest", "Verantwortlich", "Bemerkung"])}${cells("td", ["Steg", "Ja", "1.234.567.890,12 €", "0,00 €", "1.234.567.890,12 €", PEOPLE.long, "—"])}${cells("td", ["", "", "", "", "", "", ""])}</tbody></table>`,
    image ? `<img src="${image}" alt="">` : "",
    `<p></p><p></p>`,
    `<blockquote><p>${LONG.russian}</p></blockquote>`,
    `<pre><code>SELECT vorgang, summe FROM vorgaenge WHERE bewilligungsbescheid_eingangsdatum BETWEEN '2019-01-01' AND '2026-12-31' AND zustaendig IS NOT NULL ORDER BY summe DESC;</code></pre>`,
    `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>${LONG.task}</p></li><li data-type="taskItem" data-checked="true"><p>ok</p></li></ul>`,
  ].join("");
}
