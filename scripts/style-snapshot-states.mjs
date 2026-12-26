// The app states scripts/style-snapshot.mjs records: the screens of the
// visual tests (tests/visual/screens.spec.ts) plus menus, dialogs, viewers,
// a whiteboard, Mermaid, KaTeX, the workflow canvas, dark mode, a workspace
// look and a personal font. Fork-owned (Tailwind step, docs/research/tailwind-v4.md).
//
// Each state: { name, signedOut?, phone?, userAgent?, width?, dark?, locale?, alert?, prepare?(command, ids, { api, origin, data }), open(page, ctx) }
// (width: a desktop window of that many pixels instead of 1280).
// open() leaves the page as it should be recorded; it waits for what it
// needs – a viewer for its content (the PDF's drawn pages, the HTML file in
// its frame), not only for its dialog. A state that shows an error
// ([role="alert"], shownErrors) fails instead of being recorded. A state
// that is an error message names it, `alert: { dialog, text }`: once the page
// has settled it must show exactly that message (the whole text), inside the
// dialog of that name, and no other (style-snapshot.mjs, unexpectedErrors). The seed (seedSnapshot) runs once per server, and the states run in
// this order: the look and the font change the account, so they come last.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import * as Y from "yjs";
import { pinLiveAdmin } from "./style-snapshot-admin.mjs";
import { seedAccount } from "./production-server.mjs";
import { registerCatalog, translateCatalog } from "../modules/i18n/i18n-catalogs.ts";
import { z } from "zod";

// The same moment as the visual tests: Thursday, 15 October 2026, 09:30 in Berlin.
export const FIXED_TIME = new Date("2026-10-15T09:30:00+02:00");

const MERMAID = "flowchart LR\n  A[Entwurf] --> B{Review}\n  B -->|ok| C[Release]\n  B -->|nein| A";
const CSV = "Stadt;Einwohner\nKöln;1084831\nBonn;336465\nAachen;261000\n";
const HTML_FILE = `<!doctype html><html><head><meta charset="utf-8"><title>Bericht</title></head><body><h1>Bericht</h1><p>Text</p></body></html>`;

// Contacts (Tailwind unit U4+, modules/contacts/ui): a small LDAP directory
// (tests/helpers/fake-ldap.ts) for the import dialog and the
// administration's "Contacts from LDAP". The server gets LDAP_URL and the
// contacts' base only: the sign-in stays without LDAP (it needs LDAP_BASE_DN).
const LDAP_BASE = "dc=example,dc=org";
const LDAP_PEOPLE = `ou=people,${LDAP_BASE}`;
const LDAP_SERVICE = `cn=flowplan,ou=services,${LDAP_BASE}`;
function contactsDirectory() {
  const entries = new Map();
  const ou = (dn, name) => entries.set(dn, { attrs: { objectClass: ["top", "organizationalUnit"], ou: [name] } });
  let serial = 0;
  const person = (dn, given, sn, extra = {}) =>
    entries.set(dn, {
      attrs: {
        objectClass: ["top", "person", "organizationalPerson", "inetOrgPerson"],
        cn: [`${given} ${sn}`],
        givenName: [given],
        sn: [sn],
        mail: [`${given.toLowerCase()}.${sn.toLowerCase()}@example.org`],
        entryUUID: [`0000000${serial++}-aaaa-bbbb-cccc-000000000000`],
        ...extra,
      },
    });
  entries.set(LDAP_BASE, { attrs: { objectClass: ["domain"], dc: ["example"] } });
  entries.set(LDAP_SERVICE, { password: "service-pw", attrs: { objectClass: ["person"], cn: ["flowplan"] } });
  ou(LDAP_PEOPLE, "people");
  ou(`ou=sales,${LDAP_PEOPLE}`, "Vertrieb");
  ou(`ou=dev,${LDAP_PEOPLE}`, "Entwicklung");
  person(`uid=alice,ou=sales,${LDAP_PEOPLE}`, "Alice", "Adler", {
    title: ["Leiterin Vertrieb"],
    o: ["Beispiel AG"],
    telephoneNumber: ["+49 30 1234567"],
    mobile: ["+49 171 7654321"],
    street: ["Hauptstraße 5"],
    postalCode: ["10115"],
    l: ["Berlin"],
    c: ["DE"],
    birthDate: ["1985-03-14"],
  });
  person(`uid=bob,ou=sales,${LDAP_PEOPLE}`, "Bob", "Brandt", { title: ["Kundenbetreuer"], o: ["Beispiel AG"] });
  person(`uid=eva,ou=sales,${LDAP_PEOPLE}`, "Eva", "Engel", { title: ["Vertrieb Süd"], o: ["Beispiel AG"] });
  person(`uid=carol,ou=dev,${LDAP_PEOPLE}`, "Carol", "Clausen", { title: ["Entwicklerin"] });
  person(`uid=dave,${LDAP_PEOPLE}`, "Dave", "Dorn");
  return entries;
}

// Services the server needs for the states, started before it: their
// environment for the server, and stop().
export async function startServices() {
  const { startFakeLdap } = await import("../tests/helpers/fake-ldap.ts");
  const ldap = await startFakeLdap(contactsDirectory());
  return {
    ldap,
    env: { LDAP_URL: ldap.url, LDAP_BIND_DN: LDAP_SERVICE, LDAP_BIND_PASSWORD: "service-pw", LDAP_CONTACTS_BASE_DN: LDAP_PEOPLE, LDAP_TIMEOUT_MS: "5000" },
    stop: () => ldap.close(),
  };
}

// Pages and files the states open, in addition to seedAccount's document,
// database and workflow. `api` is a signed-in Playwright request context.
export async function seedSnapshot(api, origin, dataDir, services) {
  const ids = await seedAccount(api, origin);
  const command = async (data) => {
    const response = await api.post("/api/command", { headers: { origin }, data });
    if (!response.ok()) throw new Error(`${data.action}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const where = { workspaceId: ids.workspaceId, spaceId: ids.spaceId };
  const { htmlState } = await import("../modules/document-model/document-server.ts");
  const { samplePdf } = await import("../tests/helpers/pdf.ts");
  const writeDocument = async (pageId, html) => {
    const { generation } = await (await api.get(`/api/pages/${pageId}`)).json();
    const update = Buffer.from(htmlState(html)).toString("base64");
    await command({ action: "document.sync", workspaceId: ids.workspaceId, pageId, generation, update });
  };
  const upload = async (pageId, name, mimeType, buffer) => {
    const response = await api.post("/api/upload", { headers: { origin }, multipart: { pageId, file: { name, mimeType, buffer } } });
    if (!response.ok()) throw new Error(`upload ${name}: ${response.status()}`);
    return (await response.json()).url;
  };

  const diagrams = await command({ action: "page.create", ...where, title: "Diagramme und Formeln", kind: "document" });
  await writeDocument(
    diagrams.id,
    `<h2>Ablauf</h2><div data-mermaid="${escapeAttr(MERMAID)}" class="mermaid-block"></div>` +
      `<p>Energie <span data-math="E = mc^2" class="math-inline">E = mc^2</span> im Text.</p>` +
      `<div data-math="\\int_0^1 x^2\\,dx = \\frac{1}{3}" class="math-block"></div>`,
  );

  const files = await command({ action: "page.create", ...where, title: "Dateien", kind: "document" });
  const pdf = await upload(files.id, "Angebot.pdf", "application/pdf", samplePdf(["Seite eins", "Seite zwei"]));
  const csv = await upload(files.id, "staedte.csv", "text/csv", Buffer.from(CSV));
  const html = await upload(files.id, "bericht.html", "text/html", Buffer.from(HTML_FILE));
  await writeDocument(
    files.id,
    `<p>Anhänge:</p>` +
      `<div data-pdf="${pdf}" data-title="Angebot.pdf" class="pdf-block"><a href="${pdf}">Angebot.pdf</a></div>` +
      `<div data-sheet-file="true" data-title="staedte.csv" class="sheet-block"><a href="${csv}">staedte.csv</a></div>` +
      `<div data-html-file="true" data-title="bericht.html" class="html-block"><a href="${html}">bericht.html</a></div>`,
  );

  // The other viewers (Tailwind unit U2): a workbook with two sheets, a
  // presentation and a text document, a 3D model and a drawing.
  const { docx, pptx, zip } = await import("../tests/helpers/office.fixture.ts");
  const { diagramPng } = await import("../tests/helpers/png.ts");
  const { stlCube } = await import("../tests/helpers/model.fixture.ts");
  const { dxfPlan } = await import("../tests/helpers/drawing.fixture.ts");
  const png = diagramPng(320, 200);
  const viewers = await command({ action: "page.create", ...where, title: "Viewer", kind: "document" });
  const octet = "application/octet-stream";
  const xlsx = await upload(viewers.id, "umsatz.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", await workbook(zip));
  const deck = await upload(
    viewers.id,
    "bericht.pptx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    await pptx(
      [
        {
          title: "Quartalsbericht",
          body: ["Umsatz gestiegen", { text: "Vor allem im Norden", level: 1 }, { text: "Und im Süden", level: 1 }, "Neue Kunden"],
          notes: ["Mit den Zahlen anfangen.", "Danach die Karte zeigen."],
        },
        { title: "Zahlen", box: ["Die wichtigsten Werte:"], table: [["Region", "Umsatz"], ["Nord", "1.200"], ["Süd", "950"]], pictures: ["karte.png"] },
        { title: "Ausblick", body: ["Mehr Märkte", "Weniger Papier"] },
      ],
      { media: { "ppt/media/karte.png": png } },
    ),
  );
  const letter = await upload(
    viewers.id,
    "protokoll.docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    await docx(
      [
        { heading: 1, text: "Protokoll der Sitzung" },
        { text: "Anwesend waren alle, die eingeladen waren." },
        { heading: 2, text: "Beschlüsse" },
        { number: "Das Budget wird freigegeben." },
        { number: "Die Planung beginnt im Januar." },
        { number: "Zuerst die Räume", level: 1 },
        { bullet: "Offene Fragen sammeln" },
        { table: [["Wer", "Was", "Bis"], ["Anna", "Angebot", "Freitag"], ["Ben", "Plan", "Montag"]] },
        { picture: "skizze.png" },
      ],
      { media: { "skizze.png": png } },
    ),
  );
  const stl = await upload(viewers.id, "Würfel.stl", octet, stlCube(20));
  const dxf = await upload(viewers.id, "Grundriss.dxf", octet, Buffer.from(dxfPlan()));
  await writeDocument(
    viewers.id,
    `<p>Viewer:</p>` +
      `<div data-sheet-file="true" data-title="umsatz.xlsx" class="sheet-block"><a href="${xlsx}">umsatz.xlsx</a></div>` +
      `<div data-office-file="true" data-title="bericht.pptx" class="office-block"><a href="${deck}">bericht.pptx</a></div>` +
      `<div data-office-file="true" data-title="protokoll.docx" class="office-block"><a href="${letter}">protokoll.docx</a></div>` +
      `<div data-model="${stl}" data-title="Würfel.stl" class="model-block"><a href="${stl}">Würfel.stl</a></div>` +
      `<div data-model="${dxf}" data-title="Grundriss.dxf" class="model-block"><a href="${dxf}">Grundriss.dxf</a></div>`,
  );

  const board = await command({ action: "page.create", ...where, title: "Planung", kind: "whiteboard" });
  await fillBoard(api, command, board.id);

  // Menus and dialogs (Tailwind unit U3): a paragraph and a task for the block
  // menu and the task's status menu; a database whose records
  // open as a side panel.
  const menus = await command({ action: "page.create", ...where, title: "Menüs", kind: "document" });
  await writeDocument(menus.id, '<p>Alpha Beta Gamma</p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Einkaufen</p></li></ul><p>Ende</p>');
  const recordsIn = async (title, recordOpen) => {
    const db = await command({ action: "page.create", ...where, title, kind: "database" });
    const current = await (await api.get(`/api/pages/${db.id}`)).json();
    await command({
      action: "database.update",
      pageId: db.id,
      version: current.database.version,
      fields: [{ id: "title", name: "Name", type: "text" }],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], recordOpen }],
    });
    const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Eintrag eins" } });
    return { databaseId: db.id, rowId: row.id };
  };
  const side = await recordsIn("Seitenpanel", "side");

  const forms = await seedForms(api, command, where);
  const comments = await seedComments(command, where, dataDir, writeDocument, side);
  const editorKit = await seedEditorKit(command, where, writeDocument, ids);
  const templates = await seedTemplates(api, command, where, writeDocument);
  const ai = await seedAi(api, command, where, dataDir);

  const issues = await seedIssues(api, command, where, dataDir);
  const pdfs = await seedPdf(api, origin, command, where, writeDocument, upload);
  const meetings = await seedMeetings(api, command, where, writeDocument);
  const workflows = await seedWorkflows(api, command, where, dataDir);
  fixEditTimes(dataDir, forms.surveyId);
  fixCommentTimes(dataDir);
  const notifications = await seedNotifications(api, origin, command, { ...ids, side }, dataDir);
  const contacts = await seedContacts(api, origin, where, services);
  const db = await (await api.get(`/api/pages/${ids.databaseId}`)).json();
  const row = (db.rows ?? db.database?.rows ?? []).find((r) => JSON.stringify(r).includes("Release vorbereiten"));
  return { ...ids, diagramsId: diagrams.id, filesId: files.id, viewersId: viewers.id, boardId: board.id, rowId: row?.id, menusId: menus.id, side, ...forms, ...notifications, comments, ...issues, ...editorKit, templates, ...contacts, ...pdfs, ...ai, dataDir, ...meetings, ...workflows };
}

// Workshop facilitation (Tailwind unit U4+, modules/whiteboards/ui/facilitation.tsx):
// a board of its own, with a frame for private mode, two notes to estimate and
// a timer with music that runs at the states' fixed time. Made by the first
// facilitation state's prepare and purged by workspace-look's, so the page
// trees of all other states stay as before.
async function seedModeration(api, command, where) {
  const board = await command({ action: "page.create", ...where, title: "Moderation", kind: "whiteboard" });
  const data = await (await api.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const items = {
    "mod-frame": { type: "frame", x: -40, y: -80, w: 760, h: 380, z: 0, text: "Ideen" },
    "mod-note-1": { type: "sticky", x: 0, y: 0, w: 180, h: 180, z: 1, fill: "#fff6b6", text: "Login per Passkey" },
    "mod-note-2": { type: "sticky", x: 240, y: 0, w: 180, h: 180, z: 2, fill: "#d3f9d8", text: "Suche im Archiv" },
  };
  for (const [key, props] of Object.entries(items)) {
    const map = new Y.Map();
    for (const [k, v] of Object.entries(props)) map.set(k, v);
    doc.getMap("items").set(key, map);
  }
  const ms = 5 * 60_000;
  doc.getMap("meta").set("timer", { endsAt: FIXED_TIME.getTime() + ms, remaining: ms, duration: ms });
  doc.getMap("meta").set("music", { track: "calm" });
  await command({ action: "whiteboard.sync", pageId: board.id, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  return board.id;
}

// Diagram panels (Tailwind unit U4+, whiteboards part 2: shape library, Mermaid
// import, timeline editor, the style bar's "On click"): a board of its own with
// a frame and a note in it (the note links to a frame: "On click"), a timeline
// with its own bars and one bound to a database with a date property. Made by
// the first diagram state's prepare and purged by workspace-look's, like
// "Moderation".
async function seedDiagramBoard(api, command, where) {
  const db = await command({ action: "page.create", ...where, title: "Roadmap-Daten", kind: "database" });
  const current = await (await api.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: current.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Beginn", type: "date" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Pilot", start: "2026-10-20" } });
  const board = await command({ action: "page.create", ...where, title: "Diagramme", kind: "whiteboard" });
  const data = await (await api.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const own = {
    scale: "month",
    start: "2026-10-01",
    end: "2026-12-31",
    lanes: [
      { id: "l1", name: "Team A" },
      { id: "l2", name: "Team B" },
    ],
    bars: [
      { id: "b1", lane: "l1", title: "Konzept", start: "2026-10-04", end: "2026-10-31", color: "#4c6ef5" },
      { id: "b2", lane: "l2", title: "Umsetzung", start: "2026-10-25", end: "2026-12-02", color: "#12b886" },
    ],
  };
  const items = {
    "dia-frame": { type: "frame", x: 0, y: 0, w: 300, h: 160, z: 0, text: "Start" },
    "dia-note": { type: "sticky", x: 40, y: 30, w: 120, h: 100, z: 1, fill: "#fff6b6", text: "Anmelden", proto: "frame:dia-frame" },
    "dia-timeline": { type: "timeline", x: 360, y: 0, w: 520, h: 200, z: 2, text: "Roadmap", timeline: own },
    "dia-timeline-db": { type: "timeline", x: 0, y: 240, w: 520, h: 200, z: 3, text: "Datenbank", timeline: { ...own, lanes: [], bars: [], source: { pageId: db.id, startField: "start" } } },
  };
  for (const [key, props] of Object.entries(items)) {
    const map = new Y.Map();
    for (const [k, v] of Object.entries(props)) map.set(k, v);
    doc.getMap("items").set(key, map);
  }
  await command({ action: "whiteboard.sync", pageId: board.id, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  return { diagramBoardId: board.id, diagramDataId: db.id };
}

// Rack panels (Tailwind unit U4+, whiteboards part 3: the device library, ports
// and cables, the NetBox import, the device card): a board of its own with a
// 12U rack holding a switch and a server (roles, host name, IP and MAC
// addresses, notes; a port with its own IP and MAC), a cable between them,
// and one own device of the workspace (the library's delete button). Made by
// the first rack state's prepare and purged by workspace-look's.
async function seedRackBoard(api, origin, command, where) {
  const board = await command({ action: "page.create", ...where, title: "Serverraum", kind: "whiteboard" });
  const data = await (await api.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const port = (id, name, type, face, extra = {}) => ({ id, name, type, face, ...extra });
  const items = {
    "rack-a": { type: "rack", x: 0, y: 0, w: 300, h: 300, z: 0, text: "Rack A", rack: { u: 12, width: 19, face: "front", location: "RZ 1", maxPowerW: 400 } },
    "rack-sw": {
      type: "device", x: 0, y: 0, w: 260, h: 22, z: 1, text: "sw-01", rackId: "rack-a", u: 10,
      device: { kind: "switch", height: 1, powerW: 45, ports: [port("p1", "1", "rj45", "front", { vlan: "10" }), port("p2", "2", "rj45", "front"), port("p3", "SFP1", "sfp+", "front"), port("p4", "PSU", "c14", "rear")] },
    },
    "rack-srv": {
      type: "device", x: 0, y: 0, w: 260, h: 44, z: 2, text: "srv-01", rackId: "rack-a", u: 4, fill: "#2b8a3e",
      device: {
        kind: "server", height: 2, powerW: 500, manufacturer: "Dell", model: "R650", hostname: "srv-01.lan", ips: ["10.0.0.11/24"], mac: "aa:bb:cc:dd:ee:01",
        roles: ["Hypervisor", "Docker-Host"], notes: "Produktiver Host für die Fachanwendungen; Wartung jeden ersten Dienstag im Monat.",
        ports: [port("e1", "eth1", "rj45", "rear", { label: "Uplink", ip: "10.0.0.11", mac: "aa:bb:cc:dd:ee:02" }), port("e2", "eth2", "rj45", "rear"), port("ps", "PSU", "c14", "rear")],
      },
    },
    "rack-cable": {
      type: "connector", x: 0, y: 0, w: 0, h: 0, z: 3,
      from: { id: "rack-srv", x: 0, y: 0, port: "e1" }, to: { id: "rack-sw", x: 0, y: 0, port: "p1" },
      cable: { type: "cat6", label: "K-0001", length: 2, vlan: "10" },
    },
    // Part 4 (the details panel): a PDU feeding the server beyond its
    // capacity, a patch panel sticking out of the rack, a second cable on the
    // server's uplink (the rack over its power limit, warnings, a clash).
    "rack-pdu": {
      type: "device", x: 0, y: 0, w: 260, h: 22, z: 4, text: "pdu-01", rackId: "rack-a", u: 1,
      device: { kind: "pdu", height: 1, maxPowerW: 300, ports: [port("o1", "O1", "c13", "rear"), port("o2", "O2", "c13", "rear")] },
    },
    "rack-patch": { type: "device", x: 0, y: 0, w: 260, h: 44, z: 5, text: "pp-01", rackId: "rack-a", u: 12, device: { kind: "patch", height: 2, ports: [] } },
    "rack-power": {
      type: "connector", x: 0, y: 0, w: 0, h: 0, z: 6,
      from: { id: "rack-pdu", x: 0, y: 0, port: "o1" }, to: { id: "rack-srv", x: 0, y: 0, port: "ps" },
      cable: { type: "power" },
    },
    "rack-cable-2": {
      type: "connector", x: 0, y: 0, w: 0, h: 0, z: 7,
      from: { id: "rack-sw", x: 0, y: 0, port: "p2" }, to: { id: "rack-srv", x: 0, y: 0, port: "e1" },
      cable: { type: "cat6", label: "K-0002" },
    },
  };
  for (const [key, props] of Object.entries(items)) {
    const map = new Y.Map();
    for (const [k, v] of Object.entries(props)) map.set(k, v);
    doc.getMap("items").set(key, map);
  }
  await command({ action: "whiteboard.sync", pageId: board.id, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  // A retried prepare whose earlier save committed: the workspace keeps that
  // device, so remove it before saving it again.
  await deleteRackTemplates(api, origin, board.id);
  const saved = await api.post(`/api/whiteboards/${board.id}/rack-templates`, {
    headers: { origin },
    data: { action: "save", name: RACK_TEMPLATE, device: { kind: "switch", height: 1, powerW: 30, ports: [port("q1", "1", "rj45", "front"), port("q2", "2", "rj45", "front")] }, fill: "#1971c2" },
  });
  if (!saved.ok()) throw new Error(`rack-templates: ${saved.status()} ${await saved.text()}`);
  return { rackBoardId: board.id };
}

// PDF (Tailwind unit U4+, modules/pdf/ui): a document with a PDF that has
// links and an outline (tests/helpers/pdf-links.ts), and one saved version
// of its annotations (empty), so the viewer's versions list has an entry.
async function seedPdf(api, origin, command, where, writeDocument, upload) {
  const { linkedPdf } = await import("../tests/helpers/pdf-links.ts");
  const page = await command({ action: "page.create", ...where, title: "PDF-Planer", kind: "document" });
  const url = await upload(page.id, "Planer.pdf", "application/pdf", Buffer.from(await linkedPdf()));
  await writeDocument(page.id, `<div data-pdf="${url}" data-title="Planer.pdf" class="pdf-block"><a href="${url}">Planer.pdf</a></div>`);
  const saved = await api.post(`${url}/ink`, { headers: { origin }, data: { base: 0, doc: { format: "flowplan-ink", version: 1, unit: "pt", pages: {} } } });
  if (!saved.ok()) throw new Error(`pdf ink: ${saved.status()} ${await saved.text()}`);
  return { pdfPageId: page.id, pdfUrl: url };
}

// Issues (Tailwind unit U4+, modules/issues/ui and the customer portal in
// modules/forms/ui): a service desk database
// whose records open as a side panel, with a customer portal; one request
// with its ticket (a customer message and a team answer), its Git webhook
// set up, mapped to a GitHub repository (record linked to issue #12). Two
// connections (GitHub, GitLab with an error), both rate-limited until 2100:
// the issue sync never calls a provider while the states run.
async function seedIssues(api, command, where, dataDir) {
  const read = async (id) => (await api.get(`/api/pages/${id}`)).json();
  const desk = await command({ action: "page.create", ...where, title: "Service-Desk", kind: "database" });
  await command({
    action: "database.update",
    pageId: desk.id,
    version: (await read(desk.id)).database.version,
    fields: [
      { id: "title", name: "Betreff", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Neu", "In Arbeit", "Erledigt"] },
      { id: "labels", name: "Labels", type: "multiselect", options: ["Fehler", "Wunsch"] },
      { id: "detail", name: "Beschreibung", type: "text" },
    ],
    views: [
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], recordOpen: "side" },
      { id: "form", name: "Formular", type: "form", filters: [], sorts: [] },
    ],
  });
  await command({ action: "form.update", pageId: desk.id, enabled: true, internal: false, anonymous: true, config: { title: "Support", portal: true, portalFields: ["status"] } });
  const row = await command({ action: "row.create", pageId: desk.id, cells: { title: "Drucker druckt nicht", status: "In Arbeit", labels: ["Fehler"], detail: "Seit Montag blinkt die Lampe orange." } });
  await command({ action: "git.setup", pageId: desk.id });
  const boot = await (await api.get("/api/bootstrap")).json();
  const userId = boot.user.id;
  const t0 = FIXED_TIME.getTime();
  const never = Date.UTC(2100, 0, 1);
  const ticketToken = "snapshotTicketToken000000000000000000000";
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 15000");
    db.prepare("INSERT INTO tickets(token,row_id,page_id,email,locale,created_at) VALUES(?,?,?,?,?,?)").run(ticketToken, row.id, desk.id, "kim@example.org", "de", t0 - 2 * 86_400_000);
    const message = db.prepare("INSERT INTO ticket_messages(id,row_id,author_id,author_name,body,created_at) VALUES(?,?,?,?,?,?)");
    message.run("snap-m1", row.id, null, "", "Es blinkt orange.\nNeu starten hilft nicht.", t0 - 2 * 86_400_000 + 60_000);
    message.run("snap-m2", row.id, userId, boot.user.name || "Team", "Wir schauen es uns an.", t0 - 86_400_000);
    const connection = db.prepare("INSERT INTO issue_connections(id,workspace_id,provider,base_url,repo,token,hook_token,hook_secret,people,state,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)");
    const people = JSON.stringify([{ login: "octocat", email: "ada@example.org" }]);
    connection.run("snap-github", where.workspaceId, "github", "", "acme/web", "sealed", "snapHookGithub", "", people, JSON.stringify({ backoffUntil: never }), userId, t0 - 3000);
    connection.run("snap-gitlab", where.workspaceId, "gitlab", "https://gitlab.example.org", "team/app", "sealed", "snapHookGitlab", "", "[]", JSON.stringify({ backoffUntil: never, error: "HTTP 401" }), userId, t0 - 2000);
    const config = {
      direction: "both",
      title: "title",
      body: "@document",
      status: { field: "status", map: [{ value: "Neu", state: "open", label: "" }, { value: "In Arbeit", state: "open", label: "in progress" }, { value: "Erledigt", state: "closed", label: "" }] },
      labels: "labels",
      assignee: "",
      milestone: "",
      number: "",
      url: "",
      comments: { pull: true, push: false },
      importExisting: false,
    };
    db.prepare("INSERT INTO issue_sync_maps(page_id,connection_id,repo,config,state,created_by,created_at) VALUES(?,?,?,?,?,?,?)").run(
      desk.id, "snap-github", "acme/web", JSON.stringify(config), JSON.stringify({ lastPull: t0 - 3_600_000, lastPush: t0 - 1_800_000, conflicts: 1 }), userId, t0 - 1000,
    );
    db.prepare("INSERT INTO issue_links(id,page_id,row_id,provider,repo,issue_id,number,url,synced_at) VALUES(?,?,?,?,?,?,?,?,?)").run("snap-issue", desk.id, row.id, "github", "acme/web", "1012", 12, "https://github.com/acme/web/issues/12", t0);
  } finally {
    db.close();
  }
  return { deskId: desk.id, deskRowId: row.id, ticketToken };
}

// Contacts (Tailwind unit U4+, modules/contacts/ui): a contacts database
// with Alice and Bob imported from the directory and the unit
// "Entwicklung" followed (Carol). Alice then leaves the directory: her
// card shows both LDAP badges, every action and the address and birthday.
async function seedContacts(api, origin, where, services) {
  const post = async (path, data) => {
    const response = await api.post(path, { headers: { origin }, data });
    if (!response.ok()) throw new Error(`${path} ${data.action}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const book = await post("/api/command", { action: "page.create", ...where, kind: "database", databaseKind: "contacts", title: "Adressbuch" });
  await post("/api/contacts", { action: "ldap.import", pageId: book.id, entries: [`uid=alice,ou=sales,${LDAP_PEOPLE}`, `uid=bob,ou=sales,${LDAP_PEOPLE}`], units: [`ou=dev,${LDAP_PEOPLE}`] });
  services.ldap.entries.delete(`uid=alice,ou=sales,${LDAP_PEOPLE}`);
  const sync = await post("/api/contacts", { action: "ldap.sync", pageId: book.id });
  if (sync.result.missing !== 1) throw new Error(`contacts: Alice not missing after the sync (${JSON.stringify(sync.result)})`);
  const page = await (await api.get(`/api/pages/${book.id}`)).json();
  const alice = (page.rows ?? page.database?.rows ?? []).find((r) => r.cells?.lastName === "Adler");
  if (!alice) throw new Error("contacts: no record of Alice");
  return { contactsId: book.id, aliceId: alice.id };
}

// Workflows (Tailwind unit U4+, modules/workflows/ui): an empty workflow (its
// start screen); "Urlaubsantrag" – started by hand, an approval, then a line
// on a list – activated as version 1, its draft changed since; two live runs
// waiting for an approval, one approved with a comment (it fails: the list
// is in the trash by then). A database "Regeln" with two rules.
// Times of runs, steps, approvals, versions and draft states are fixed
// (FIXED_TIME): the states show the same dates and durations on every run.
async function seedWorkflows(api, command, where, dataDir) {
  const boot = await (await api.get("/api/bootstrap")).json();
  const userId = boot.user.id;
  const read = async (path) => (await api.get(path)).json();
  let last = "";
  const until = async (what, check) => {
    for (let i = 0; i < 150; i++) {
      const value = await check();
      if (value) return value;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Workflows: ${what} did not happen ${last}`);
  };
  const empty = await command({ action: "page.create", ...where, title: "Neuer Ablauf", kind: "workflow" });
  const list = await command({ action: "page.create", ...where, title: "Urlaubsliste", kind: "document" });
  const flow = await command({ action: "page.create", ...where, title: "Urlaubsantrag", kind: "workflow" });
  const node = (id, type, label, x, config) => ({ id, type, typeVersion: 1, label, note: "", position: { x, y: 0 }, disabled: false, config });
  const graph = (appendLabel) => ({
    nodes: [
      node("n_leave1", "trigger.manual", "Antrag stellen", 0, { inputs: [], who: "editors" }),
      node("n_leave2", "logic.approval", "Urlaub freigeben", 300, { approvers: [userId], message: "Anna möchte vom 2. bis 6. November frei.", onTimeout: "timeout" }),
      node("n_leave3", "action.page.append", appendLabel, 600, { page: list.id, blocks: [{ type: "bullet", text: "Urlaub genehmigt" }], noDuplicate: false }),
    ],
    edges: [
      { id: "e_leave1", from: { node: "n_leave1", port: "out" }, to: { node: "n_leave2", port: "in" } },
      { id: "e_leave2", from: { node: "n_leave2", port: "approved" }, to: { node: "n_leave3", port: "in" } },
    ],
  });
  await command({ action: "workflow.draft", pageId: flow.id, graph: graph("Auf die Liste") });
  const activated = await command({ action: "workflow.activate", pageId: flow.id, note: "Erste Version" });
  if (!activated.ok) throw new Error(`workflow.activate: ${JSON.stringify(activated.issues)}`);
  await command({ action: "workflow.draft", pageId: flow.id, graph: graph("Auf die Urlaubsliste") });
  const runs = async () => (await read(`/api/workflows/${flow.id}/runs?limit=100`)).runs;
  const approvals = async () => (await read(`/api/workflows/${flow.id}/approvals`)).approvals;
  await command({ action: "workflow.run", pageId: flow.id });
  await until("the first approval", async () => (await approvals()).length === 1);
  await command({ action: "workflow.run", pageId: flow.id });
  const [second] = await until("the second approval", async () => {
    const all = await approvals();
    return all.length === 2 && all.filter((a) => a.runId !== all.at(-1).runId).length && all;
  });
  await command({ action: "page.delete", pageId: list.id });
  await command({ action: "workflow.approve", approvalId: second.id, decision: "approved", comment: "Passt, gute Erholung!" });
  await until("the runs to settle", async () => {
    const all = await runs();
    last = all.map((r) => `${r.mode}:${r.status}`).join(", ");
    return all.length === 2 && all.filter((r) => r.status === "waiting").length === 1 && all.some((r) => r.status === "failed");
  });

  const rules = await command({ action: "page.create", ...where, title: "Regeln", kind: "database" });
  await command({
    action: "database.update",
    pageId: rules.id,
    version: (await read(`/api/pages/${rules.id}`)).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
      { id: "closed", name: "Erledigt am", type: "date" },
      { id: "due", name: "Fällig", type: "date" },
      { id: "owner", name: "Zuständig", type: "person" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  await command({
    action: "database.settings",
    pageId: rules.id,
    settings: {
      automations: [
        {
          id: "rule_done",
          name: "Abschlussdatum setzen",
          enabled: true,
          trigger: { type: "changed", field: "status", to: "Erledigt" },
          conditions: [{ field: "title", op: "contains", value: "Projekt" }],
          actions: [
            { type: "set", field: "closed", value: "@today" },
            { type: "notify", to: "@creator", message: "Erledigt" },
          ],
        },
        { id: "rule_new", name: "Neue Einträge melden", enabled: false, trigger: { type: "created" }, conditions: [], actions: [{ type: "notify", to: "field:owner", message: "Neu" }] },
      ],
    },
  });

  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 15000");
    // The runs date from FIXED_TIME: the daily retention (30 days by default,
    // modules/workflows/retention.ts) would delete the failed one.
    db.prepare("INSERT OR REPLACE INTO instance_settings(key, value) VALUES ('workflowLimits', ?)").run(JSON.stringify({ runDays: 365 }));
    const ms = (minutes) => FIXED_TIME.getTime() - minutes * 60_000;
    const text = (minutes) => new Date(ms(minutes)).toISOString().slice(0, 19).replace("T", " ");
    db.prepare("UPDATE workflow_versions SET activated_at=? WHERE page_id=?").run(ms(240), flow.id);
    const shots = db.prepare("SELECT id FROM snapshots WHERE page_id=? ORDER BY seq").all(flow.id);
    shots.forEach((s, i) => db.prepare("UPDATE snapshots SET created_at=? WHERE id=?").run(text(250 - i * 5), s.id));
    const all = db.prepare("SELECT id FROM workflow_runs WHERE page_id=? ORDER BY seq").all(flow.id);
    all.forEach((r, i) => {
      const at = ms(180 - i * 60);
      db.prepare("UPDATE workflow_runs SET created_at=?, started_at=CASE WHEN started_at IS NULL THEN NULL ELSE ? END, finished_at=CASE WHEN finished_at IS NULL THEN NULL ELSE ? END WHERE id=?").run(
        at,
        at + 1_000,
        at + 2_400,
        r.id,
      );
      const steps = db.prepare("SELECT id FROM workflow_steps WHERE run_id=? ORDER BY seq").all(r.id);
      steps.forEach((s, j) =>
        db
          .prepare("UPDATE workflow_steps SET created_at=?, started_at=CASE WHEN started_at IS NULL THEN NULL ELSE ? END, finished_at=CASE WHEN finished_at IS NULL THEN NULL ELSE ? END WHERE id=?")
          .run(at + j * 400, at + j * 400 + 100, at + j * 400 + 300, s.id),
      );
      db.prepare("UPDATE workflow_approvals SET created_at=?, decided_at=CASE WHEN decided_at IS NULL THEN NULL ELSE ? END WHERE run_id=?").run(at + 500, at + 1_800, r.id);
    });
    db.prepare("UPDATE notifications SET created_at=? WHERE kind LIKE 'workflow%' AND page_id=?").run(text(170), flow.id);
  } finally {
    db.close();
  }
  return { emptyWorkflowId: empty.id, leaveWorkflowId: flow.id, rulesId: rules.id };

}

// Notifications (Tailwind unit U4+, modules/notifications/ui): the inbox on
// four days – a comment, a mention, a request for access, two similar
// incidents and a critical one, an approval, a formatted message (a link, a
// person, a formula), a task, being added to a workspace, a reminder, an
// older plain one; two chat apps (one switched off); two webhooks with
// deliveries (one failed); a reminder of the document. Times and deliveries
// are fixed (FIXED_TIME): nothing is due or retried while the states run.
async function seedNotifications(api, origin, command, ids, dataDir) {
  const boot = await (await api.get("/api/bootstrap")).json();
  const userId = boot.user.id;
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 15000");
    const insert = db.prepare(
      "INSERT INTO notifications(id,user_id,body,kind,link,created_at,actor_id,subtype,severity,params,excerpt,markup,page_id,read_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    );
    const at = (minutes) => new Date(FIXED_TIME.getTime() - minutes * 60_000).toISOString().replace("T", " ").slice(0, 19);
    const read = (minutes) => at(minutes - 1);
    let n = 0;
    const note = (minutes, { body, kind = null, link = null, subtype = null, severity = null, params = null, excerpt = null, markup = null, pageId = null, unread = false }) =>
      insert.run(`00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, userId, body, kind, link, at(minutes), null, subtype, severity, params && JSON.stringify(params), excerpt, markup, pageId, unread ? null : read(minutes));
    // Today
    note(3, { body: "Jonas kommentiert „Projektbriefing“", kind: "comment", subtype: "comment", params: { actor: "Jonas Weber", page: "Projektbriefing" }, excerpt: "Bitte bis Freitag prüfen", unread: true });
    note(12, { body: "Lea bittet um Zugang", kind: "share", subtype: "share_request", params: { actor: "Lea Berg", page: "Projektbriefing", email: "sam@example.org" }, excerpt: "Braucht Lesezugriff", pageId: ids.documentId, unread: true });
    note(20, { body: "Sicherheitsvorfall", kind: "incident", subtype: "incident", severity: "warn", params: { rule: "probing", detail: "60 × 404" }, link: "#settings/instance/threats", unread: true });
    note(25, { body: "Sicherheitsvorfall", kind: "incident", subtype: "incident", severity: "warn", params: { rule: "probing", detail: "41 × 403" }, link: "#settings/instance/threats", unread: true });
    note(31, { body: "Sicherheitsvorfall", kind: "incident", subtype: "incident", severity: "critical", params: { rule: "credential_stuffing", detail: "" }, link: "#settings/instance/threats" });
    note(38, { body: "Freigabe erbeten", kind: "workflow_ops", subtype: "approval", params: { workflow: "Urlaubsantrag", message: "Anna möchte vom 2. bis 6. November frei." }, unread: true });
    note(45, { body: "Neue Antwort", kind: "automation", markup: `**Bitte** [Handbuch](https://example.com/handbuch) lesen, [@${boot.user.name}]{data-mention=${userId}} rechnet $E=mc^2$ nach.`, unread: true });
    note(70, { body: "Mia erwähnt dich", kind: "mention", subtype: "mention", params: { actor: "Mia Klein", page: "Team-Handbuch" } });
    // Yesterday
    note(24 * 60 + 30, { body: "Ben gibt dir eine Aufgabe", kind: "mention", subtype: "assignment", params: { actor: "Ben Roth", page: "Projekte", task: "Angebot schreiben" } });
    note(24 * 60 + 90, { body: "Lea fügt dich hinzu", kind: "share", subtype: "workspace_added", link: `workspace:${ids.workspaceId}`, params: { actor: "Lea Berg", workspace: "Marketing" }, unread: true });
    // This week, and older
    note(3 * 24 * 60, { body: "Erinnerung", kind: "reminder", subtype: "date_reminder", params: { record: "Release vorbereiten", field: "Datum", date: "16.10.2026" } });
    note(20 * 24 * 60, { body: "Erinnerung: Angebot schreiben" });

    // Chat apps: ntfy (its last message failed) and Gotify, switched off.
    const target = db.prepare("INSERT INTO messenger_targets(id,user_id,service,mode,config,secret,secret_hint,enabled,disabled_reason,failures,last_error,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)");
    target.run("snap-ntfy", userId, "ntfy", "", JSON.stringify({ server: "https://ntfy.sh", topic: "flowplan-snapshot" }), null, "", 1, null, 0, "rate_limited", FIXED_TIME.getTime() - 2000);
    target.run("snap-gotify", userId, "gotify", "", JSON.stringify({ server: "https://gotify.example.org" }), null, "", 0, "auth", 3, "auth", FIXED_TIME.getTime() - 1000);
  } finally {
    db.close();
  }

  // Webhooks, scoped to the side panel's database (no state changes it): a
  // Slack one with a daily digest and a JSON one, created by address (no DNS lookup).
  const create = async (format, url, events) => {
    const data = { workspaceId: ids.workspaceId, url, events, pageId: ids.side.databaseId, format, templates: {}, config: { language: "de", digestTime: "08:00", timeZone: "Europe/Berlin" } };
    const response = await api.post("/api/webhooks", { headers: { origin }, data });
    if (!response.ok()) throw new Error(`webhook: ${response.status()} ${await response.text()}`);
  };
  await create("slack", "https://1.1.1.1/services/flowplan", ["row.created", "row.done", "digest.due"]);
  await create("json", "https://1.0.0.1/webhook/flowplan", ["row.updated"]);
  const hooks = (await (await api.get(`/api/webhooks?workspace=${ids.workspaceId}`)).json()).webhooks;
  // Deliveries: the Slack one failed once, then arrived; the JSON one failed. Never retried (next_at far ahead).
  const db2 = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  try {
    db2.exec("PRAGMA busy_timeout = 15000");
    const delivery = db2.prepare("INSERT INTO webhook_deliveries(id,webhook_id,body,attempts,next_at,created_at,delivered_at,status,error) VALUES(?,?,?,?,?,?,?,?,?)");
    const t0 = FIXED_TIME.getTime();
    const never = Date.UTC(2100, 0, 1);
    delivery.run("snap-d1", hooks[0].id, "{}", 5, never, t0 - 2 * 3600_000, null, 500, "HTTP 500");
    delivery.run("snap-d2", hooks[0].id, "{}", 1, never, t0 - 3600_000, t0 - 3600_000 + 2000, 200, null);
    delivery.run("snap-d3", hooks[1].id, "{}", 5, never, t0 - 1800_000, null, 404, "HTTP 404");
  } finally {
    db2.close();
  }
  // A reminder of the document, for the list in its "Remind me …" dialog.
  await command({ action: "pageReminder.set", pageId: ids.documentId, at: "2027-03-01T08:00:00.000Z", timeZone: "Europe/Berlin", note: "Zahlen prüfen" });
  return { webhookId: hooks[0].id, webhookJsonId: hooks[1].id };
}

// Comments (Tailwind unit U4+, modules/comments/ui): a document with three
// text comments – yellow with a reply and a reaction, blue, and a resolved
// one – and two page comments, one resolved; a comment on the side panel's
// record. The anchors are computed on the stored document, as the server
// checks them (modules/document-model/comment-document.ts).
async function seedComments(command, where, dataDir, writeDocument, side) {
  const doc = await command({ action: "page.create", ...where, title: "Kommentare", kind: "document" });
  await writeDocument(doc.id, "<h2>Prüfung</h2><p>Alpha Bravo Charlie Delta</p><p>Echo Foxtrot Golf Hotel</p><p>India Juliett Kilo Lima</p>");
  const { initProseMirrorDoc } = await import("@tiptap/y-tiptap");
  const { documentSchema } = await import("../modules/document-model/document-schema.ts");
  const { commentAnchor } = await import("../modules/document-model/comment-positions.ts");
  const anchorOf = (word) => {
    const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
    let stored;
    try {
      db.exec("PRAGMA busy_timeout = 15000");
      stored = db.prepare("SELECT state, generation FROM documents WHERE page_id=?").get(doc.id);
    } finally {
      db.close();
    }
    const ydoc = new Y.Doc();
    try {
      Y.applyUpdate(ydoc, stored.state);
      const type = ydoc.getXmlFragment("default");
      const { doc: content, mapping } = initProseMirrorDoc(type, documentSchema());
      let from = -1;
      content.descendants((node, pos) => {
        if (from >= 0 || !node.isText) return;
        const i = node.text.indexOf(word);
        if (i >= 0) from = pos + i;
      });
      return commentAnchor({ doc: ydoc, type, mapping, content }, from, from + word.length, stored.generation);
    } finally {
      ydoc.destroy();
    }
  };
  const thread = async (word, body, color) => {
    const threadId = crypto.randomUUID(), messageId = crypto.randomUUID();
    await command({ action: "thread.create", pageId: doc.id, threadId, messageId, anchor: anchorOf(word), body, ...(!!color && { color }) });
    return { threadId, messageId };
  };
  const first = await thread("Bravo", "Bitte die Zahl prüfen", null);
  await command({ action: "thread.reply", pageId: doc.id, threadId: first.threadId, messageId: crypto.randomUUID(), body: "Ist geprüft" });
  await command({ action: "thread.react", pageId: doc.id, threadId: first.threadId, messageId: first.messageId, emoji: "👍", active: true });
  const second = await thread("Foxtrot", "Klingt gut", "blue");
  const third = await thread("Juliett", "Alter Hinweis", "green");
  await command({ action: "thread.resolve", pageId: doc.id, threadId: third.threadId, version: 1, resolved: true });
  await command({ action: "comment.create", pageId: doc.id, body: "Allgemeine Rückmeldung zur Seite" });
  const done = await command({ action: "comment.create", pageId: doc.id, body: "Schon erledigt" });
  await command({ action: "comment.resolve", pageId: doc.id, commentId: done.id, resolved: true });
  await command({ action: "comment.create", pageId: side.databaseId, rowId: side.rowId, body: "Notiz zum Eintrag" });
  return { documentId: doc.id, first: first.threadId, second: second.threadId, resolved: third.threadId };
}
// The comments' times, so dates and relative times read the same in every run.
function fixCommentTimes(dataDir) {
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 15000");
    const at = (minutes) => new Date(FIXED_TIME.getTime() - minutes * 60_000).toISOString().slice(0, 19).replace("T", " ");
    for (const table of ["inline_threads", "inline_messages", "comments"]) {
      const rows = db.prepare(`SELECT id FROM ${table} ORDER BY rowid`).all();
      const set = db.prepare(`UPDATE ${table} SET created_at=? WHERE id=?`);
      rows.forEach((r, i) => set.run(at(90 - i * 10), r.id));
    }
  } finally {
    db.close();
  }
}

// The editor's own blocks (Tailwind unit U4+, modules/editor-kit/ui): a flow
// diagram with a line it cannot read, a metric still to be set up and one
// counting the seeded database, a workflow button still to be set up and one
// starting the seeded workflow, a block extension that is installed (its
// list answered in the state, editorKitPlugins) and one that is not.
export const KNOWN_PLUGIN = "00000000-0000-4000-8000-00000000c0de";
const UNKNOWN_PLUGIN = "00000000-0000-4000-8000-00000000dead";
async function seedEditorKit(command, where, writeDocument, ids) {
  const blocks = await command({ action: "page.create", ...where, title: "Bausteine", kind: "document" });
  const flow = "Lohn -> Budget: 2750\nBudget -> Miete: 1100\nBudget -> Essen: 450\nBudget -> Sparen\nMiete #f5c542";
  await writeDocument(
    blocks.id,
    `<p>Bausteine</p>` +
      `<div data-flow-diagram="${escapeAttr(flow)}" data-flow-unit="€" class="flow-diagram"></div>` +
      `<div data-metric="{}" class="metric-block"></div>` +
      `<div data-metric="${escapeAttr(JSON.stringify({ source: ids.databaseId, label: "Aufgaben" }))}" class="metric-block"></div>` +
      `<div data-workflow-button="" data-label="" class="workflow-button-block"></div>` +
      `<div data-workflow-button="${ids.workflowId}" data-label="Bericht erstellen" class="workflow-button-block"></div>` +
      `<div data-plugin="${KNOWN_PLUGIN}" data-plugin-type="karte" data-plugin-label="Karte" class="plugin-block">Karte</div>` +
      `<div data-plugin="${UNKNOWN_PLUGIN}" data-plugin-type="uhr" data-plugin-label="Uhr" class="plugin-block">Uhr</div>` +
      `<p>Ende</p>`,
  );
  return { blocksId: blocks.id };
}

// Saved templates (Tailwind unit U4+, modules/templates/ui): two templates
// of a document – one of the space with a category, one private of the whole
// workspace – and one in the template trash; a draft of the first (#461),
// which only its creator sees, for the draft's bar.
async function seedTemplates(api, command, where, writeDocument) {
  const source = await command({ action: "page.create", ...where, title: "Vorlagenquelle", kind: "document" });
  await writeDocument(source.id, "<h2>Tagesordnung</h2><p>Punkt eins</p>");
  const meeting = await command({ action: "template.save", pageId: source.id, name: "Protokoll", category: "meetings" });
  await command({ action: "template.save", pageId: source.id, name: "Wochenplan", private: true, spaceId: null });
  const old = await command({ action: "template.save", pageId: source.id, name: "Altes Protokoll" });
  const saved = await (await api.get(`/api/templates?workspace=${where.workspaceId}`)).json();
  const stored = saved.find((t) => t.id === old.id);
  await command({ action: "template.delete", workspaceId: where.workspaceId, templateId: old.id, version: stored.version, name: stored.name, visibility: stored.visibility, category: stored.category || "" });
  const draft = await command({ action: "template.draft", workspaceId: where.workspaceId, templateId: meeting.id });
  return { draftId: draft.id };
}

// Forms and surveys (Tailwind unit U4): a form with every question style, a
// text block, a page break, a condition, a fixed suggestion list and a
// customer portal, public and anonymous (spam protection); a survey with
// every question type on two pages, a welcome screen, a colour, public, with
// three answers for its results.
async function seedForms(api, command, where) {
  const read = async (id) => (await api.get(`/api/pages/${id}`)).json();
  const form = await command({ action: "page.create", ...where, title: "Formular", kind: "database" });
  await command({
    action: "database.update",
    pageId: form.id,
    version: (await read(form.id)).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Nachricht", type: "text" },
      { id: "topic", name: "Thema", type: "select", options: ["Lob", "Kritik", "Frage"] },
      { id: "city", name: "Stadt", type: "text" },
      { id: "when", name: "Datum", type: "date" },
      { id: "score", name: "Zufriedenheit", type: "number" },
      { id: "files", name: "Anhänge", type: "files" },
      { id: "status", name: "Status", type: "select", options: ["Neu", "Erledigt"] },
    ],
    views: [
      { id: "form", name: "Formular", type: "form", filters: [], sorts: [] },
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
    ],
  });
  await command({
    action: "form.update",
    pageId: form.id,
    enabled: true,
    internal: false,
    anonymous: true,
    config: {
      title: "Kontaktformular",
      description: "Wir melden uns innerhalb eines Tages.",
      requiredFields: ["title"],
      descriptions: { note: "Kurz und klar, bitte.", topic: "Eine Antwort." },
      questionStyles: { note: "long", topic: "buttons", score: "scale" },
      suggestionLists: { city: ["Köln", "Bonn", "Aachen"] },
      blocks: [
        { id: "intro", kind: "text", before: "topic", title: "Worum geht es?", body: "Ein paar Angaben zu deinem Anliegen." },
        { id: "rating", kind: "page", before: "score", title: "Bewertung" },
      ],
      logic: { when: { field: "topic", op: "is", value: "Frage" } },
      portal: true,
      portalFields: ["status"],
      confirmation: { enabled: true, subject: "Danke", message: "Wir haben deine Nachricht." },
    },
  });

  const survey = await command({ action: "page.create", ...where, title: "Umfrage", kind: "database" });
  await command({
    action: "database.update",
    pageId: survey.id,
    version: (await read(survey.id)).database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [
      { id: "form", name: "Umfrage", type: "form", filters: [], sorts: [] },
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
    ],
  });
  const q = (id, type, title, more = {}) => ({ item: { kind: "question", id, type, field: `new:${id}`, ...more }, text: { title, ...(!!more.options && { options: more.options }) } });
  const questions = [
    q("name", "short", "Wie heißt du?", { required: true, description: "Nur der Vorname.", placeholder: "Vorname" }),
    q("source", "single", "Wie hast du uns gefunden?", { options: ["Suche", "Empfehlung", "Werbung"], other: true }),
    q("again", "yesno", "Würdest du wiederkommen?", { options: ["Ja", "Nein"] }),
    q("team", "dropdown", "Abteilung", { options: ["Vertrieb", "Technik"], other: true }),
    q("use", "multiple", "Was nutzt du?", { options: ["Dokumente", "Datenbanken", "Whiteboards"], other: true, minChoices: 1, maxChoices: 2 }),
    q("stars", "rating", "Wie zufrieden bist du?", { max: 5 }),
    q("nps", "nps", "Wie wahrscheinlich empfiehlst du uns weiter?", { minLabel: "Gar nicht", maxLabel: "Sehr" }),
    q("agree", "scale", "Wie sehr stimmst du zu?", { min: 1, max: 5, minLabel: "Gar nicht", maxLabel: "Voll" }),
    q("level", "slider", "Wie viel Prozent?", { min: 0, max: 100, step: 10, minLabel: "Wenig", maxLabel: "Viel" }),
    q("order", "ranking", "Was ist dir wichtig?", { options: ["Preis", "Qualität", "Service"] }),
    q("grid", "matrix", "Wie bewertest du …", { rows: [{ field: "new:grid-a", label: "Bedienung" }, { field: "new:grid-b", label: "Tempo" }], columns: ["Schlecht", "Gut", "Sehr gut"] }),
    q("why", "long", "Was sollten wir besser machen?", { showIf: { field: "new:nps", op: "lte", value: "6" } }),
  ];
  const later = [q("mail", "email", "Deine E-Mail"), q("day", "date", "Wann warst du da?"), q("upload", "file", "Ein Bild dazu")];
  const items = [
    { kind: "text", id: "hello", title: "Schön, dass du da bist", body: "Ein paar Fragen zu Flowplan." },
    ...questions.map((x) => x.item),
    { kind: "page", id: "end", title: "Zum Schluss" },
    ...later.map((x) => x.item),
  ];
  const saved = await command({
    action: "survey.save",
    pageId: survey.id,
    version: (await read(survey.id)).database.version,
    survey: { enabled: true, items, welcome: { enabled: true, title: "Deine Meinung zählt", text: "Dauert zwei Minuten.", button: "" }, accent: "green" },
    questions: Object.fromEntries([...questions, ...later].map((x) => [x.item.id, x.text])),
    form: { submitLabel: "Absenden", successTitle: "Danke für deine Antwort!" },
  });
  await command({ action: "form.update", pageId: survey.id, enabled: true, internal: false, anonymous: true });
  const f = (id) => saved.fields[`new:${id}`];
  const answers = [
    { name: "Kim", source: "Suche", again: "Ja", team: "Technik", use: ["Dokumente"], stars: 4, nps: 9, agree: 4, level: 60, order: ["Qualität", "Preis", "Service"], "grid-a": "Gut", "grid-b": "Sehr gut" },
    { name: "Lea", source: "Messe", again: "Nein", team: "Vertrieb", use: ["Dokumente", "Whiteboards"], stars: 2, nps: 3, agree: 2, level: 20, order: ["Preis", "Service", "Qualität"], "grid-a": "Schlecht", "grid-b": "Gut", why: "Mehr Vorlagen\nund dunkle Farben" },
    { name: "Ola", source: "Empfehlung", again: "Ja", use: ["Datenbanken"], stars: 5, nps: 7, agree: 5, level: 90, "grid-a": "Sehr gut", "grid-b": "Sehr gut" },
  ];
  for (const answer of answers)
    await command({ action: "form.submit", pageId: survey.id, cells: Object.fromEntries(Object.entries(answer).map(([k, v]) => [f(k), v])) });
  return { formId: form.id, formToken: (await read(form.id)).form.token, surveyId: survey.id, surveyToken: (await read(survey.id)).form.token };
}

// A workbook of two sheets (as tests/browser/sheet-viewer.spec.ts): a header
// row, text, numbers, a date and a formula; `zip` from tests/helpers/office.fixture.ts.
async function workbook(zip) {
  const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const inline = (ref, text) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
  const row = (n, cells) => `<row r="${n}">${cells}</row>`;
  const sheets = {
    Januar:
      row(1, `<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c>`) +
      row(2, `${inline("A2", "Nord")}<c r="B2"><v>1200</v></c><c r="C2" s="1"><v>46346</v></c>`) +
      row(3, `${inline("A3", "Süd")}<c r="B3"><v>950.5</v></c><c r="C3" s="1"><v>46347</v></c>`) +
      row(4, `${inline("A4", "West")}<c r="B4"><f>B2+B3</f><v>2150.5</v></c><c r="C4" t="b"><v>1</v></c>`),
    Februar: row(1, `<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c>`) + row(2, `${inline("A2", "Ost")}<c r="B2"><v>77</v></c>`),
  };
  const names = Object.keys(sheets);
  const xml = (text) => `<?xml version="1.0" encoding="UTF-8"?>${text}`;
  return zip({
    "_rels/.rels": xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": xml(`<workbook ${NS}><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": xml(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rS" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rT" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    ),
    "xl/sharedStrings.xml": xml(`<sst ${NS}><si><t>Region</t></si><si><t>Umsatz</t></si><si><t>Datum</t></si></sst>`),
    "xl/styles.xml": xml(`<styleSheet ${NS}><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`),
    ...Object.fromEntries(Object.values(sheets).map((rows, i) => [`xl/worksheets/sheet${i + 1}.xml`, xml(`<worksheet ${NS}><sheetData>${rows}</sheetData></worksheet>`)])),
  });
}

const escapeAttr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// A frame, a note, a shape, a pen stroke and a text, with fixed ids (the
// items' order in the DOM must not depend on random keys).
// The AI (Tailwind unit U4+, modules/ai/ui): an OpenAI-compatible mock
// provider in this process, which answers at once and the same every time
// (what it answers depends on the system prompt: a plan, titles, actions,
// an answer of Ask with a list, a table, code and a citation, else a short
// text). Pages the answer cites (search index written directly, as the
// specs do), the plan's pages (ask-ai-plan.spec.ts), a page for the writing
// assistant and the title, and a database with an AI property. AI itself
// is switched on by the first AI state (aiOn) and off again before the look
// changes (aiOff), so the states before and after are as without AI.
const AI_ANSWER = [
  "**Projektplan in Kürze:** Der Relaunch startet am 3. März [1].\n\n",
  "- Konzept und Inhalte bis Ende Januar\n- Design und Umsetzung im Februar\n- Test und Freigabe Ende Februar [2]\n\n",
  "| Phase | Monat |\n| --- | --- |\n| Konzept | Januar |\n| Design | Februar |\n\n",
  "```\nnpm run relaunch\n```\n\n",
  "Verantwortlich ist das Web-Team.",
].join("");
const AI_TEXT = "## Werkstoff\n\nDer Werkstoff 42CrMo4 ist ein Vergütungsstahl.\n\n- zäh\n- fest\n\nBis Freitag prüfen wir die Lieferung.";
// The cards "Mit KI erstellen" proposes (flashcards, unit U4+ part 4): one of
// each kind, a cloze with its gap, a yes/no question (unticked, marked).
const AI_CARDS = [
  { type: "basic", front: "Was erzeugen die Mitochondrien?", back: "ATP", source: "Organellen" },
  { type: "cloze", front: "Der {{c1::Zellkern}} enthält die DNA.", back: "", source: "Organellen" },
  { type: "choice", front: "Wo wird ATP erzeugt?", back: "in den Mitochondrien", choices: ["im Zellkern", "in den Ribosomen", "in der Membran"] },
  { type: "typed", front: "Baustoff der Proteine?", back: "Aminosäuren" },
  { type: "basic", front: "Ist die Zelle klein?", back: "Ja." },
];
function startAiMock(spaceId) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (!req.url?.endsWith("/chat/completions")) { res.writeHead(404).end(); return; }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const messages = body.messages || [];
      const system = messages.find((m) => m.role === "system")?.content || "";
      const prompt = messages.filter((m) => m.role !== "system").map((m) => z.string().safeParse(m.content).data ?? JSON.stringify(m.content)).join("\n");
      const handle = (title) => new RegExp(`(p\\d+) \\w+ „${title}[^“]*“`).exec(prompt)?.[1] || "";
      let answer = AI_TEXT;
      if (system.startsWith("You plan changes in Flowplan"))
        answer = prompt.includes('<daten tool="read_page"')
          ? JSON.stringify({
              kind: "plan",
              summary: "Gamma anlegen, verlinken und das Meeting ins Archiv verschieben.",
              steps: [
                { tool: "create_page", ref: "$gamma", space: "s1", parent: null, title: "Gamma Plan", markdown: "Neues Projekt Gamma." },
                { tool: "insert_link", page: handle("Projektübersicht"), to: "$gamma", heading: null },
                { tool: "move_page", page: handle("Meeting Oktober"), parent: handle("Archiv") },
                { tool: "rename_page", page: handle("Notizblock"), title: "Notizblock (alt)" },
              ],
            })
          : JSON.stringify({ kind: "read", calls: [{ tool: "read_page", page: handle("Projektübersicht") }] });
      else if (system.includes('{"titles"')) answer = '{"titles":["Rechnung Stadtwerke Musterstadt Dezember 2026","Stromrechnung November 2026","Stadtwerke Musterstadt Rechnung 4711"]}';
      else if (prompt.includes('{"tool":"create_page"') || system.includes('{"tool":"create_page"'))
        answer = JSON.stringify({ actions: [{ tool: "create_page", spaceId, parentId: null, title: "42CrMo4", markdown: "Vergütungsstahl." }] });
      else if (system.startsWith("Du beantwortest Fragen")) answer = AI_ANSWER;
      else if (system.startsWith("You write flashcards")) answer = JSON.stringify({ cards: AI_CARDS });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  server.unref();
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}/v1`)));
}
async function seedAi(api, command, where, dataDir) {
  const aiBase = await startAiMock(where.spaceId);
  const { htmlState } = await import("../modules/document-model/document-server.ts");
  const create = async (title, html, index = false) => {
    const created = await command({ action: "page.create", ...where, title, kind: "document" });
    const { generation } = await (await api.get(`/api/pages/${created.id}`)).json();
    await command({ action: "document.sync", workspaceId: where.workspaceId, pageId: created.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
    if (index) {
      const d = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
      d.exec("PRAGMA busy_timeout=5000;");
      d.prepare("DELETE FROM search_index WHERE page_id=? AND row_id=''").run(created.id);
      d.prepare("INSERT INTO search_index(page_id,row_id,title,body) VALUES(?,?,?,?)").run(created.id, "", title, html.replace(/<[^>]+>/g, " "));
      d.close();
    }
    return created.id;
  };
  // Ask: the page it is opened on, and more pages on the relaunch (sources beyond the cited ones).
  const aiPlanDocId = await create("Projektplan", "<p>Der Relaunch startet am 3. März.</p><p>Konzept bis Januar, Design im Februar, Test Ende Februar.</p>", true);
  for (const [title, text] of [
    ["Relaunch Budget", "Das Budget für den Relaunch steht."],
    ["Relaunch Team", "Das Web-Team macht den Relaunch."],
    ["Relaunch Termine", "Termine des Relaunch: März."],
    ["Relaunch Risiken", "Risiken beim Relaunch: wenige."],
  ])
    await create(title, `<p>${text}</p>`, true);
  // The plan (ask-ai-plan.spec.ts).
  const aiOverviewId = await create("Projektübersicht", "<h2>Projekte</h2><p>Alpha und Beta.</p>");
  await create("Meeting Oktober", "<p>Protokoll.</p>");
  await create("Archiv", "<p>Altes.</p>");
  await create("Notizblock", "<p>Lose Gedanken.</p>");
  // The writing assistant and the title.
  const aiWriterId = await create("Werkstoffe", "<p>Notizen zum Werkstoff.</p>");
  const aiTitleId = await create("Strom", "<p>Rechnung Nr. 4711 der Stadtwerke Musterstadt vom 2. Dezember 2026 für Strom im November.</p>");
  // A database with an AI property.
  const db = await command({ action: "page.create", ...where, title: "KI-Datenbank", kind: "database" });
  const current = await (await api.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: current.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
      { id: "gist", name: "Kurzfassung", type: "text", ai: { prompt: "Fasse {Notiz} in einem Satz zusammen." } },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const aiRow = await command({ action: "row.create", pageId: db.id, cells: { title: "Lieferung", note: "Die Lieferung kommt am Freitag." } });
  return { aiBase, aiPlanDocId, aiOverviewId, aiWriterId, aiTitleId, aiDatabaseId: db.id, aiRowId: aiRow.id };
}

async function fillBoard(api, command, pageId) {
  const data = await (await api.get(`/api/pages/${pageId}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const items = [
    { type: "frame", x: -40, y: -80, w: 760, h: 380, z: 0, text: "Planung" },
    { type: "pen", x: 0, y: 0, w: 200, h: 120, z: 1, points: [0, 0, 0.3, 0.8, 0.6, 0.2, 1, 1], stroke: "#000000", strokeWidth: 5 },
    { type: "sticky", x: 240, y: 0, w: 180, h: 180, z: 2, fill: "#fff6b6", text: "Gelbe Notiz" },
    { type: "shape", shape: "rectangle", x: 460, y: 0, w: 200, h: 120, z: 3, fill: "#ffffff", stroke: "#1f2937", text: "Form" },
    { type: "text", x: 0, y: 200, w: 260, h: 40, z: 4, text: "Freier Text", fontSize: 20, align: "left" },
  ];
  items.forEach((props, i) => {
    const map = new Y.Map();
    for (const [k, v] of Object.entries(props)) map.set(k, v);
    doc.getMap("items").set(`item-${i + 1}`, map);
  });
  await command({ action: "whiteboard.sync", pageId, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
}

// As tests/visual/global-setup.ts: fixed edit times, so the start page's
// "Zuletzt bearbeitet" comes in the same order on every run – here for
// every page, the snapshot's own pages too.
const EDIT_ORDER = ["Projektbriefing", "Projekte", "Willkommen bei Flowplan", "Team-Handbuch", "Diagramme und Formeln", "Dateien", "Planung", "Projektseiten verlinken", "Viewer", "Menüs", "Seitenpanel", "Formular", "Umfrage", "Kommentare", "Bausteine", "Vorlagenquelle"];
// And the survey's answers on three days before that moment, for its results' timeline.
function fixEditTimes(dataDir, surveyId) {
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 15000");
    const set = db.prepare("UPDATE pages SET updated_at=? WHERE title=? AND deleted_at IS NULL");
    const others = db.prepare("SELECT title FROM pages WHERE deleted_at IS NULL ORDER BY title").all().map((r) => r.title).filter((t) => !EDIT_ORDER.includes(t));
    [...EDIT_ORDER, ...others].forEach((title, i) => {
      const at = new Date(FIXED_TIME.getTime() - (i + 1) * 5000).toISOString().slice(0, 19).replace("T", " ");
      set.run(at, title);
    });
    const answers = db.prepare("SELECT id FROM rows WHERE page_id=? ORDER BY created_at, id").all(surveyId);
    const day = db.prepare("UPDATE rows SET created_at=?, updated_at=? WHERE id=?");
    answers.forEach((r, i) => {
      const at = new Date(FIXED_TIME.getTime() - (answers.length - i) * 86_400_000).toISOString().slice(0, 19).replace("T", " ");
      day.run(at, at, r.id);
    });
  } finally {
    db.close();
  }
}

// Meetings (Tailwind unit U4+, modules/meetings/ui): a document with a
// meeting block – a member and a guest, a summary with citation chips, notes,
// a transcript with a hidden line. The block's status, the workspace's
// meeting settings, the day's events and an answer are answered by the
// states (meetingRoutes), as tests/browser/meeting-block-ui.spec.ts does: no
// transcription service, nothing written.
const MEETING_ID = "5e1c0a4e-7d1b-4c2a-9f3e-0b6d2a8c4f11";
const MEETING_DATE = "2026-10-15";
async function seedMeetings(api, command, where, writeDocument) {
  const boot = await (await api.get("/api/bootstrap")).json();
  const doc = await command({ action: "page.create", ...where, title: "Besprechungen", kind: "document" });
  const attendees = escapeAttr(JSON.stringify([{ id: boot.user.id, name: boot.user.name || "Anna" }, { name: "Gast Grace" }]));
  const segments = [
    ["s1", 3, "Willkommen, heute geht es um das Budget mit Herrn Mayr."],
    ["s2", 14, "Das Budget ist freigegeben."],
    ["s3", 31, "Untertitel im Auftrag des ZDF", true],
  ];
  await writeDocument(
    doc.id,
    `<div data-meeting="${MEETING_ID}" data-meeting-title="Wochentermin" data-meeting-date="${MEETING_DATE}" data-meeting-attendees="${attendees}" data-meeting-instructions="auto" class="meeting-block"><p class="meeting-title">Wochentermin</p><div class="meeting-parts">` +
      `<div data-meeting-part="summary"><h3>Aufgaben</h3><ul><li><p>Budget umsetzen <sup data-meeting-cite="s2" data-n="1" data-cite-start="14">00:14</sup> <sup data-meeting-cite="s1" data-n="2" data-cite-start="3">00:03</sup></p></li></ul></div>` +
      `<div data-meeting-part="agenda"><p>Budget</p></div><div data-meeting-part="transcript">` +
      segments
        .map(([sid, start, text, hidden]) => `<p data-segment="${sid}" data-start="${start}" data-end="${start + 8}" data-speaker="Ada" data-track="me" data-session="1"${hidden ? ' data-hallucination="1"' : ""}>${text}</p>`)
        .join("") +
      `</div></div></div><p>Danach</p>`,
  );
  // A public link: the shared page draws the block without its node view.
  const share = await command({ action: "share.create", pageId: doc.id, role: "viewer", name: "Besprechungen" });
  return { meetingDocId: doc.id, meetingUserId: boot.user.id, meetingShareToken: share.token };
}

// ---- helpers for open() ----

export async function settle(page) {
  await Promise.allSettled([page.waitForLoadState("networkidle", { timeout: 5000 })]);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
const go = async (page, ctx, hash) => {
  await page.goto(`${ctx.origin}/${hash}`);
  await page.locator(".sidebar").first().waitFor({ state: "attached", timeout: 30_000 });
  await settle(page);
};
const visible = (locator, timeout = 30_000) => locator.first().waitFor({ state: "visible", timeout });
// The error message inside the dialog of that name (a state that is that message).
const visibleAlert = (page, dialog, text) => visible(page.getByRole("dialog", { name: dialog }).getByRole("alert").filter({ hasText: text }));
const docText = (page) => page.locator(".page-content .ProseMirror").first();

const openDocument = async (page, ctx, id = ctx.ids.documentId) => {
  await go(page, ctx, `#page=${id}`);
  await visible(docText(page));
};
// The page's "⋯" menu.
const pageActionsMenu = async (page, ctx) => {
  await openDocument(page, ctx);
  await page.getByRole("button", { name: ja("Page actions") }).first().click();
  await visible(page.getByRole("menu"));
};
// The block menu of the paragraph on the menus page (the handle beside it).
const blockMenu = async (page, ctx) => {
  await openDocument(page, ctx, ctx.ids.menusId);
  await docText(page).getByText("Alpha Beta Gamma", { exact: true }).hover();
  await page.getByRole("button", { name: ja("Block actions: {0}", `${ja("Paragraph")} · Alpha Beta Gamma`), exact: true }).click();
  await visible(page.getByRole("menu", { name: `${ja("Paragraph")} · Alpha Beta Gamma` }));
};
const recordDialog = async (page, ctx) => {
  if (!ctx.ids.rowId) throw new Error("no row id from the seed");
  await go(page, ctx, `#page=${ctx.ids.databaseId}&row=${ctx.ids.rowId}`);
  await visible(page.getByRole("dialog", { name: ja("Record||database noun"), exact: true }));
};
const openBoard = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.databaseId}`);
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await visible(page.locator(".board"));
};
const openFileCard = async (page, ctx, label, dialog) => {
  await openDocument(page, ctx, ctx.ids.filesId);
  const card = page.getByRole("button", { name: label });
  await visible(card);
  await card.click();
  await visible(page.getByRole("dialog", { name: dialog }));
};

// A card on the page of the other viewers (seedSnapshot, "Viewer") opened: its dialog.
const openViewerCard = async (page, ctx, label, dialog) => {
  await openDocument(page, ctx, ctx.ids.viewersId);
  const card = page.getByRole("button", { name: label });
  await visible(card);
  await card.click();
  const viewer = page.getByRole("dialog", { name: dialog });
  await visible(viewer);
  return viewer;
};
const openSlides = async (page, ctx) => {
  const viewer = await openViewerCard(page, ctx, ja("Open preview of “{0}”", "bericht.pptx"), "bericht.pptx");
  await visible(viewer.locator("article.office-slide h2").filter({ hasText: "Quartalsbericht" }));
  return viewer;
};
const openDocx = async (page, ctx) => {
  const viewer = await openViewerCard(page, ctx, ja("Open preview of “{0}”", "protokoll.docx"), "protokoll.docx");
  await visible(viewer.locator("article.office-page h2"));
  await reached(page, "picture", () => [...document.querySelectorAll("img.office-image")].some((img) => img.complete && img.naturalWidth > 0));
  return viewer;
};
const openModel = async (page, ctx) => {
  const viewer = await openViewerCard(page, ctx, ja("Open 3D model “{0}”", "Würfel.stl"), "Würfel.stl");
  await visible(viewer.locator(".viewer3d-size").filter({ hasText: "20 × 20 × 20 mm" }));
  await visible(viewer.locator(".viewcube"));
  return viewer;
};
const openDrawing = async (page, ctx) => {
  const viewer = await openViewerCard(page, ctx, ja("Open drawing “{0}”", "Grundriss.dxf"), "Grundriss.dxf");
  await visible(viewer.locator(".viewer2d-size").filter({ hasText: "100 × 50 mm" }));
  return viewer;
};
// Two points across the front face (as tests/browser/model-viewer.spec.ts),
// then the dimension lines, measuring left on.
const measureModel = async (page, viewer) => {
  await viewer.getByRole("button", { name: ja("View||3D view"), exact: true }).click();
  await viewer.getByRole("menuitemradio", { name: ja("Front||3D view"), exact: true }).click();
  await visible(viewer.locator('canvas.viewer3d-canvas[data-view="front"]'));
  await viewer.getByRole("button", { name: ja("Measure||3D tool") }).click();
  const box = await viewer.locator("canvas.viewer3d-canvas").boundingBox();
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2,
    d = Math.min(box.width, box.height) * 0.12;
  await page.mouse.click(cx - d, cy);
  await visible(viewer.getByText(ja("Now click the second point.")));
  await page.mouse.click(cx + d, cy);
  await visible(viewer.locator(".viewer3d-distance"));
  await viewer.getByRole("button", { name: ja("Dimensions||3D tool") }).click();
  await visible(viewer.locator('.viewer3d-dimension[data-axis="width"]'));
};
// Two clicks near the room's lower corners, which snap to them (as tests/browser/drawing-viewer.spec.ts).
const measureDrawing = async (page, viewer, touch = false) => {
  const canvas = viewer.locator("canvas.viewer2d-canvas");
  await viewer.getByRole("button", { name: ja("Measure||3D tool") }).click();
  const box = await canvas.boundingBox();
  const s = Number(await canvas.getAttribute("data-scale"));
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  const press = (x, y) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  await press(cx - 50 * s + 4, cy + 25 * s - 3);
  await visible(viewer.getByText(ja("Now click the second point.")));
  await press(cx + 50 * s - 5, cy + 25 * s + 2);
  await visible(viewer.locator(".viewer3d-distance").filter({ hasText: "100 mm" }));
};

// The visible error messages ([role="alert"]) on the page: { text, dialog },
// `dialog` the label of the dialog the message stands in (null outside one).
const errorsInPage = () =>
  [...document.querySelectorAll('[role="alert"]')]
    .filter((el) => el.checkVisibility() && el.textContent.trim())
    .map((el) => ({ text: el.textContent.trim().replace(/\s+/g, " "), dialog: el.closest('[role="dialog"]')?.getAttribute("aria-label") ?? null }));
export const shownErrors = (page) => page.evaluate(errorsInPage);

// Waits until `ready()` holds in the page (at most 30 s); throws as soon as
// the page shows an error instead. `arg` is passed to `ready`.
async function reached(page, what, ready, arg = null) {
  const timeout = 30_000;
  const failed = page
    .waitForFunction(() => {
      const el = [...document.querySelectorAll('[role="alert"]')].find((e) => e.checkVisibility() && e.textContent.trim());
      return el ? el.textContent.trim().replace(/\s+/g, " ").slice(0, 120) : false;
    }, null, { timeout })
    .then((handle) => handle.jsonValue(), () => false);
  const done = page.waitForFunction(ready, arg, { timeout }).then(
    () => "ok",
    (error) => `not reached: ${String(error?.message || error).split("\n")[0]}`,
  );
  const result = await Promise.race([done, failed.then((text) => (text ? `shows an error: ${text}` : done))]);
  if (result !== "ok") throw new Error(`${what} ${result}`);
}

// Every page of the PDF viewer drawn (a canvas with pixels; before the
// drawing it has its default 300×150 and nothing on it).
const pdfDrawn = () => {
  const canvases = [...document.querySelectorAll(".pdf-viewer canvas.pdf-page")];
  return (
    canvases.length > 0 &&
    canvases.every((canvas) => {
      if (!canvas.width || !canvas.height) return false;
      const pixels = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) return true;
      return false;
    })
  );
};

// Forms and surveys (Tailwind unit U4; seedForms).
// The app speaks Japanese (the fork's default language, whatever the
// browser asks for): a label by its English text, the values put in for
// {0}, {1} …, translated as the app does (translateCatalog with
// locales/ja.json – a text built with variables matched as a pattern, also
// when a shorter, more general pattern wins).
registerCatalog("ja", JSON.parse(readFileSync(new URL("../locales/ja.json", import.meta.url), "utf8")));
const ja = (en, ...args) => translateCatalog("ja", en.replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)])));
const openFormView = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.formId}`);
  await visible(page.getByRole("heading", { name: "Kontaktformular" }));
  await visible(page.getByRole("button", { name: ja("QR code") }));
};
const formDesign = async (page, ctx) => {
  await openFormView(page, ctx);
  await page.getByRole("button", { name: ja("Design form") }).click();
  const dialog = page.getByRole("dialog", { name: ja("Design form") });
  await visible(dialog.getByRole("textbox", { name: ja("Fixed suggestions for {0}", "Stadt") }));
  await visible(dialog.getByRole("textbox", { name: ja("Description") }));
};
const publicForm = async (page, ctx) => {
  await page.goto(`${ctx.origin}/forms/${ctx.ids.formToken}`);
  await visible(page.getByRole("heading", { name: "Kontaktformular" }));
  await visible(page.getByRole("button", { name: ja("Next") }));
  await settle(page);
};
const formNextPage = async (page) => {
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Kim");
  await page.getByRole("radiogroup", { name: "Thema" }).getByLabel("Frage").check();
  await page.getByRole("button", { name: ja("Next") }).click();
  await visible(page.getByRole("heading", { name: "Bewertung" }));
  await page.getByRole("radio", { name: "Zufriedenheit: 7" }).click();
};
const openSurveyView = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.surveyId}`);
  await visible(page.getByRole("heading", { name: "Deine Meinung zählt" }));
};
// The survey started and answered in part: a choice, "Other", stars, the scales, the matrix.
const answerSurvey = async (page) => {
  await page.getByRole("button", { name: ja("Start||survey") }).click();
  await visible(page.getByRole("radiogroup", { name: "Wie hast du uns gefunden?" }));
  await page.getByRole("textbox", { name: "Wie heißt du?" }).fill("Kim");
  await page.getByRole("radiogroup", { name: "Wie hast du uns gefunden?" }).getByText("Empfehlung", { exact: true }).click();
  await page.getByRole("group", { name: "Was nutzt du?" }).getByText("Dokumente", { exact: true }).click();
  await page.getByRole("group", { name: "Was nutzt du?" }).getByText(ja("Other:"), { exact: true }).click();
  await page.getByRole("radiogroup", { name: "Wie zufrieden bist du?" }).getByRole("radio").nth(3).click();
  await page.getByRole("radio", { name: "Wie wahrscheinlich empfiehlst du uns weiter?: 3" }).click();
  await page.getByRole("radio", { name: "Wie sehr stimmst du zu?: 4" }).click();
  await page.getByRole("radio", { name: "Tempo: Gut" }).click({ force: true });
  await visible(page.getByRole("textbox", { name: "Was sollten wir besser machen?" }));
};
const surveyBuilder = async (page, ctx) => {
  await openSurveyView(page, ctx);
  await page.getByRole("button", { name: ja("Edit survey") }).click();
  const builder = page.getByRole("dialog", { name: ja("Build survey") });
  await visible(builder.getByRole("navigation", { name: ja("Survey outline") }));
  return builder;
};
// An item of the builder's outline chosen: its editor.
const builderItem = async (page, ctx, name) => {
  const builder = await surveyBuilder(page, ctx);
  await builder.getByRole("navigation", { name: ja("Survey outline") }).getByRole("button", { name }).first().click();
  return builder;
};
const builderTab = async (page, ctx, tab) => {
  const builder = await surveyBuilder(page, ctx);
  await builder.getByRole("tab", { name: tab }).click();
  return builder;
};
const builderResults = async (page, ctx) => {
  const builder = await builderTab(page, ctx, new RegExp(`^${ja("Results")}`));
  await visible(builder.getByRole("region", { name: "Was ist dir wichtig?" }));
};

// Notifications (Tailwind unit U4+; seedNotifications).
const openInbox = async (page, ctx) => {
  await go(page, ctx, "#inbox");
  await visible(page.locator(".inbox .notification-item"));
  // The formatted message's formula, set by KaTeX once loaded.
  await visible(page.locator(".inbox [data-notification-formatted] .katex"));
};
const inboxItem = (page, text) => page.locator(".inbox .notification-item").filter({ hasText: text }).first();
// The push test's outcome per device, the answer of POST /api/push mocked (as tests/browser/push-test.spec.ts).
const PUSH_REPORT = {
  relay: { enabled: true, reason: null, instance: "https://flowplan.example.test" },
  targets: [
    { key: "a", kind: "browser", name: "Chrome · macOS", platform: null, service: "google", current: true, channel: "web", status: "delivered", detail: null, note: null, focus: false },
    { key: "b", kind: "app", name: "Annas iPhone", platform: "ios", service: null, current: false, channel: "relay", status: "delivered", detail: null, note: null, focus: true },
    { key: "c", kind: "app", name: "Pixel 8", platform: "android", service: null, current: false, channel: "relay", status: "relay-signature", detail: "HTTP 401", note: null, focus: false },
    { key: "d", kind: "app", name: "Altes Telefon", platform: "android", service: null, current: false, channel: "expo", status: "delivered", detail: null, note: "relay-registration", focus: false },
  ],
  diagnostics: { relayUrl: "https://push.flowplan.org", wellKnown: true, instance: "https://flowplan.example.test", mobilePush: true },
};
const notificationChannels = async (page, ctx) => {
  await page.route("**/api/push", (route) => (route.request().method() === "POST" && route.request().postDataJSON()?.action === "test" ? route.fulfill({ json: PUSH_REPORT }) : route.fallback()));
  await go(page, ctx, "#settings/notifications/push-test");
  await visible(page.getByText("ntfy.sh"));
  await page.getByRole("button", { name: ja("Send test notification") }).click();
  await visible(page.locator(".push-test-results > li").nth(3));
};
const pageReminder = async (page, ctx) => {
  await openDocument(page, ctx);
  await page.getByRole("button", { name: ja("Page actions") }).first().click();
  await page.getByRole("menuitem", { name: ja("Remind me …") }).click();
  const dialog = page.getByRole("dialog", { name: ja("Remind me …") });
  await visible(dialog.getByRole("heading", { name: ja("Your reminders here") }));
  return dialog;
};
// Webhooks belong to the expert level: shown anyway.
const webhooks = async (page, ctx, hash) => {
  await go(page, ctx, hash);
  await page.getByRole("button", { name: ja("Show anyway") }).click();
};
const webhookEditor = async (page, ctx) => {
  await webhooks(page, ctx, `#settings/webhooks/${ctx.ids.webhookId}`);
  await visible(page.getByRole("textbox", { name: ja("Message template") }));
};

// Issues (Tailwind unit U4+; seedIssues).
const ISSUE_CHIP = 'a[href="https://github.com/acme/web/issues/12"]';
const ticketPage = async (page, ctx) => {
  await page.goto(`${ctx.origin}/ticket/${ctx.ids.ticketToken}`);
  await visible(page.getByRole("heading", { level: 1, name: "Drucker druckt nicht" }));
  await settle(page);
};
const ticketRecord = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.deskId}&row=${ctx.ids.deskRowId}`);
  const thread = page.getByRole("region", { name: ja("Customer request") });
  await visible(thread.getByText("Wir schauen es uns an."));
  await visible(page.locator(ISSUE_CHIP));
  return thread;
};
const deskTool = async (page, ctx, item) => {
  await go(page, ctx, `#page=${ctx.ids.deskId}`);
  await page.getByRole("button", { name: ja("More tools") }).first().click();
  await page.getByRole("menuitem", { name: ja(item) }).click();
};
const issueSyncDialog = async (page, ctx) => {
  await deskTool(page, ctx, "Sync issues");
  await visible(page.getByRole("button", { name: ja("Sync now") }));
  await page.mouse.move(0, 0);
};
const gitSettings = async (page, ctx) => {
  await deskTool(page, ctx, "Git connection");
  await visible(page.getByText(ja("Webhook address (payload URL)")));
};
const issueSettings = async (page, ctx) => {
  await go(page, ctx, "#settings/connections");
  const anyway = page.getByRole("button", { name: ja("Show anyway") });
  if (await anyway.isVisible().catch(() => false)) await anyway.click();
  await visible(page.locator(".issue-sync-connection"));
  await settle(page);
};

// Administration (Tailwind unit U4+, modules/admin/ui). `admin` is the third
// argument of prepare(): { api, origin, data } – the signed-in request
// context, the server's address and its data directory.
const adminOps = async ({ api, origin }, data) => {
  const response = await api.post("/api/admin/operations", { headers: { origin }, data });
  if (!response.ok()) throw new Error(`${data.action}: ${response.status()} ${await response.text()}`);
  return response.json();
};
// Straight in the database, for what no request may do while it is shown:
// the instance read-only (a move), no account yet (the setup screen).
const inDatabase = ({ data }, run) => {
  const db = new DatabaseSync(join(data, "flowplan.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout = 15000");
    run(db);
  } finally {
    db.close();
  }
};
// The pages a state group made for itself, found by title (in the trash too)
// and purged: what a failed prepare left before its id was recorded goes as
// well, so a retry or the cleanup leaves no second copy in the page tree.
const purgeFixtures = async (command, admin, titles) => {
  let pages = [];
  inDatabase(admin, (db) => {
    pages = db.prepare(`SELECT id, deleted_at FROM pages WHERE title IN (${titles.map(() => "?").join(",")})`).all(...titles);
  });
  for (const { id, deleted_at } of pages) {
    if (!deleted_at) await command({ action: "page.delete", pageId: id });
    await command({ action: "page.purge", pageId: id });
  }
};
const MODERATION_PAGES = ["Moderation"];
const DIAGRAM_PAGES = ["Diagramme", "Roadmap-Daten"];
// Fixed times (not "now"), so the banner's text is the same on every run.
const MAINTENANCE = { message: "Das Update auf die neue Version.", start: Date.parse("2027-03-04T08:00:00Z"), end: Date.parse("2027-03-04T10:00:00Z") };
const BANNERS = [
  { title: "Neu", message: "Die App für Android ist da.", linkUrl: "https://example.test/app", linkLabel: "Zur App", tone: "promo" },
  { title: "", message: "Heute Abend wird die Instanz kurz neu gestartet.", tone: "warning" },
  { title: "Danke", message: "Die Umfrage ist abgeschlossen.", linkUrl: "/#home", tone: "success" },
];
// Workshop facilitation on the "Moderation" board (seedModeration): private
// mode in the frame with a note of one's own, and planning poker on both notes
// with one's own card "M" – revealed or not.
const facilitation = async ({ api, origin }, ids, data) => {
  const response = await api.post(`/api/whiteboards/${ids.moderationId}/facilitation`, { headers: { origin }, data });
  if (!response.ok()) throw new Error(`${data.action}: ${response.status()} ${await response.text()}`);
  return response.json();
};
const moderationPrepare = (revealed) => async (command, ids, admin) => {
  if (!ids.moderationId) {
    await purgeFixtures(command, admin, MODERATION_PAGES);
    ids.moderationId = await seedModeration(admin.api, command, { workspaceId: ids.workspaceId, spaceId: ids.spaceId });
    const at = new Date(FIXED_TIME.getTime() - 5000).toISOString().slice(0, 19).replace("T", " ");
    inDatabase(admin, (db) => db.prepare("UPDATE pages SET updated_at=? WHERE id=?").run(at, ids.moderationId));
  }
  const state = await (await admin.api.get(`/api/whiteboards/${ids.moderationId}/facilitation`)).json();
  if (!state.private) {
    const { id } = await facilitation(admin, ids, { action: "private.start", frame: "mod-frame" });
    const page = await (await admin.api.get(`/api/pages/${ids.moderationId}`)).json();
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(page.whiteboard.state, "base64"));
    const before = Y.encodeStateVector(doc);
    const mine = new Y.Map();
    for (const [k, v] of Object.entries({ type: "sticky", x: 480, y: 0, w: 180, h: 180, z: 3, fill: "#fff6b6", text: "Geheime Idee" })) mine.set(k, v);
    // A key of this session's own: a reveal publishes the note, and a note
    // written again under a published key would not count as a contribution.
    doc.getMap("items").set(`mod-mine-${id}`, mine);
    await facilitation(admin, ids, { action: "private.sync", session: id, client: doc.clientID, known: -1, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  }
  await facilitation(admin, ids, { action: "estimate.start", items: ["mod-note-1", "mod-note-2"], deck: { kind: "tshirt", values: ["XS", "S", "M", "L", "XL"] } });
  const { estimation } = await (await admin.api.get(`/api/whiteboards/${ids.moderationId}/facilitation`)).json();
  await facilitation(admin, ids, { action: "estimate.vote", round: estimation.round, value: "M" });
  if (revealed) await facilitation(admin, ids, { action: "estimate.reveal", round: estimation.round });
};
// The timer's music as blocked (no sound without a gesture: the "Ton an"
// button) or allowed, whatever this Chromium's autoplay policy is.
const audioState = (page, state) =>
  page.addInitScript((value) => {
    Object.defineProperty(BaseAudioContext.prototype, "state", { configurable: true, get: () => value });
    AudioContext.prototype.resume = () => Promise.resolve();
  }, state);
// Revealing private mode from the banner: the notice counts the one note of one's own.
const moderationReveal = async (page, ctx) => {
  await moderationBoard(page, ctx, false);
  await page.locator(".wb-private-banner button").click();
  await visible(page.locator(".wb-fac-notice").filter({ hasText: translateCatalog("ja", "Revealed: {0} contributions").replace("{0}", "1") }));
  await settle(page);
};
const moderationBoard = async (page, ctx, revealed) => {
  await go(page, ctx, `#page=${ctx.ids.moderationId}`);
  await visible(page.locator(".wb-private-banner"));
  await visible(page.locator(".wb-private-mine"));
  await visible(page.locator(revealed ? ".wb-poker-votes" : ".wb-poker-card[aria-pressed='true']"));
  await visible(page.locator(".wb-timer .wb-music button"));
  await settle(page);
};
// The diagram panels on the "Diagramme" board (seedDiagramBoard).
const diagramPrepare = async (command, ids, admin) => {
  if (ids.diagramBoardId) return;
  await purgeFixtures(command, admin, DIAGRAM_PAGES);
  Object.assign(ids, await seedDiagramBoard(admin.api, command, { workspaceId: ids.workspaceId, spaceId: ids.spaceId }));
  const at = new Date(FIXED_TIME.getTime() - 5000).toISOString().slice(0, 19).replace("T", " ");
  for (const id of [ids.diagramBoardId, ids.diagramDataId]) inDatabase(admin, (db) => db.prepare("UPDATE pages SET updated_at=? WHERE id=?").run(at, id));
};
const diagramBoard = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.diagramBoardId}`);
  const wb = page.locator(".whiteboard");
  await visible(wb.locator(".wb-item.wb-timeline"));
  return wb;
};
// Two linked screens, a missing destination and a video in a table cell.
const playerBoardTitle = "Prototype screens";
const playerPrepare = async (command, ids, admin) => {
  if (ids.playerBoardId) return;
  await purgeFixtures(command, admin, [playerBoardTitle]);
  const { workspaceId, spaceId } = ids;
  const board = await command({ action: "page.create", workspaceId, spaceId, title: playerBoardTitle, kind: "whiteboard" });
  const { whiteboard } = await (await admin.api.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const items = {
    start: { type: "frame", x: 0, y: 0, w: 320, h: 180, text: "Start" },
    finish: { type: "frame", x: 340, y: 0, w: 320, h: 180, text: "Finish" },
    next: { type: "sticky", x: 20, y: 30, w: 100, h: 100, text: "Next", proto: "frame:finish" },
    broken: { type: "sticky", x: 160, y: 30, w: 100, h: 100, text: "Missing", proto: "frame:missing" },
    table: { type: "table", x: 0, y: 220, w: 320, h: 100, cells: [["https://vimeo.com/12345678"]] },
  };
  for (const [id, props] of Object.entries(items)) doc.getMap("items").set(id, new Y.Map(Object.entries(props)));
  await command({ action: "whiteboard.sync", pageId: board.id, generation: whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  const at = new Date(FIXED_TIME.getTime() - 5000).toISOString().slice(0, 19).replace("T", " ");
  inDatabase(admin, (db) => db.prepare("UPDATE pages SET updated_at=? WHERE id=?").run(at, board.id));
  ids.playerBoardId = board.id;
};
const PAGE_CARD_PAGES = ["Page preview board", "Page preview document"];
const richBoardTitle = "Rich board links";
const richPrepare = async (command, ids, admin) => {
  if (ids.richBoardId) return;
  await purgeFixtures(command, admin, [richBoardTitle]);
  const board = await command({ action: "page.create", workspaceId: ids.workspaceId, spaceId: ids.spaceId, kind: "whiteboard", title: richBoardTitle });
  const { whiteboard } = await (await admin.api.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const items = doc.getMap("items");
  items.set("rich", new Y.Map(Object.entries({
    type: "sticky", x: 0, y: 0, w: 210, h: 136, tags: ["Design", "Review"],
    text: `[Web](https://example.org/) [Board](/#page=${board.id}) [Alex](mention:alex) [Next](#item=target)`,
    link: "https://example.org/",
  })));
  items.set("target", new Y.Map(Object.entries({ type: "sticky", x: 8, y: 150, w: 160, h: 88, text: "Target", proto: "frame:finish" })));
  await command({ action: "whiteboard.sync", pageId: board.id, generation: whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  ids.richBoardId = board.id;
};
const richDocumentTitle = "Embedded rich board";
const richStaticPrepare = async (command, ids, admin) => {
  await richPrepare(command, ids, admin);
  if (ids.richDocumentId) return;
  await purgeFixtures(command, admin, [richDocumentTitle]);
  const document = await command({ action: "page.create", workspaceId: ids.workspaceId, spaceId: ids.spaceId, kind: "document", title: richDocumentTitle });
  const { generation } = await (await admin.api.get(`/api/pages/${document.id}`)).json();
  const { htmlState } = await import("../modules/document-model/document-server.ts");
  const html = `<div data-whiteboard="${ids.richBoardId}" data-whiteboard-height="300"></div>`;
  await command({ action: "document.sync", workspaceId: ids.workspaceId, pageId: document.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  ids.richDocumentId = document.id;
};
const richState = (mode) => async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.richBoardId}`);
  const item = page.locator('.wb-item[data-item="rich"]');
  const mention = item.locator("[data-wb-mention=page]");
  await visible(mention);
  if (mode === "dark") await visible(page.locator(".wb-dark-canvas .wb-link-badges circle"));
  if (mode === "light-canvas") {
    await page.route("**/api/command", (route) => route.request().postDataJSON()?.action === "profile.whiteboardCanvas"
      ? route.fulfill({ json: { ok: true } }) : route.fallback());
    const menu = page.getByRole("button", { name: "View and actions", exact: true });
    await menu.click();
    await page.getByRole("button", { name: "Dark canvas", exact: true }).click();
    await menu.click();
    await visible(page.locator('[data-theme="dark"] .whiteboard:not(.wb-dark-canvas) [data-wb-mention=page]'));
  }
  if (mode === "hover") await mention.hover();
  if (mode === "badge") await item.locator("a.wb-link-badge").hover();
  if (mode === "focus") {
    await item.locator(".wb-rich a").first().focus();
    await page.keyboard.press("Tab");
    await visible(mention.and(page.locator(":focus-visible")));
  }
  await settle(page);
};
const pickerBoardTitle = "PDF page picker";
const pickerPrepare = async (command, ids, admin) => {
  if (ids.pickerBoardId) return;
  await purgeFixtures(command, admin, [pickerBoardTitle]);
  const board = await command({ action: "page.create", workspaceId: ids.workspaceId, spaceId: ids.spaceId, kind: "whiteboard", title: pickerBoardTitle });
  ids.pickerBoardId = board.id;
};
const pickerState = (mode) => async (page, ctx) => {
  const { samplePdf } = await import("../tests/helpers/pdf.ts");
  await go(page, ctx, `#page=${ctx.ids.pickerBoardId}`);
  const canvas = page.locator(".wb-canvas");
  await visible(canvas);
  const transfer = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], "Notes.pdf", { type: "application/pdf" }));
    return data;
  }, [...samplePdf(["Outline", "Context", "Decisions", "Actions"])]);
  await canvas.dispatchEvent("drop", { dataTransfer: transfer });
  await transfer.dispose();
  const picker = page.getByRole("dialog", { name: "Choose pages" });
  const ranges = picker.getByRole("textbox", { name: "Pages", exact: true });
  await ranges.fill("1-2, 4");
  await picker.getByRole("checkbox", { name: "Page 2", exact: true }).uncheck();
  await visible(picker.getByText("2 of 4 pages selected."));
  if (mode === "invalid") {
    await ranges.fill("1-8");
    await visible(picker.getByText("Please give pages from 1 to 4, e.g. 1-3, 7."));
  } else {
    await picker.getByRole("radio", { name: "Each page as its own element" }).check();
  }
  await page.waitForFunction(() => {
    const canvases = document.querySelectorAll('[role="dialog"] [role="group"] canvas');
    return canvases.length === 4 && [...canvases].every((el) => el.width !== 300 && el.getContext("2d").getImageData(0, 0, 1, 1).data[3] === 255);
  });
  await settle(page);
};
const pdfBoardTitle = "Annotated board PDF";
const pdfDocumentTitle = "Embedded board PDF";
const pdfPrepare = async (command, ids, admin) => {
  if (ids.pdfBoardId) return;
  await purgeFixtures(command, admin, [pdfDocumentTitle, pdfBoardTitle]);
  const where = { workspaceId: ids.workspaceId, spaceId: ids.spaceId };
  const board = await command({ action: "page.create", ...where, kind: "whiteboard", title: pdfBoardTitle });
  const { whiteboard } = await (await admin.api.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  doc.getMap("items").set("pdf", new Y.Map(Object.entries({
    type: "embed", x: 0, y: 0, w: 240, h: 190, text: "Notes.pdf", src: "/api/files/snapshot-board-pdf",
  })));
  await command({ action: "whiteboard.sync", pageId: board.id, generation: whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  const document = await command({ action: "page.create", ...where, kind: "document", title: pdfDocumentTitle });
  const { generation } = await (await admin.api.get(`/api/pages/${document.id}`)).json();
  const { htmlState } = await import("../modules/document-model/document-server.ts");
  const html = `<div data-whiteboard="${board.id}" data-whiteboard-height="300"></div>`;
  await command({ action: "document.sync", ...where, pageId: document.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  Object.assign(ids, { pdfBoardId: board.id, pdfDocumentId: document.id });
};
const pdfState = (mode) => async (page, ctx) => {
  const { samplePdf } = await import("../tests/helpers/pdf.ts");
  const failed = mode.endsWith("failed");
  const embedded = mode.startsWith("static");
  const src = "**/api/files/snapshot-board-pdf";
  await page.route(src, route => route.fulfill(failed ? { status: 404 } : {
    contentType: "application/pdf", body: samplePdf(["First", "Second"]),
  }));
  await page.route(src + "/ink", route => route.fulfill({ json: { version: 1, doc: {
    format: "flowplan-ink", version: 1, unit: "pt",
    pages: { "1": [{ id: "red", type: "pen", color: "#e03131", width: 30, points: [100, 300, 0.5, 500, 300, 0.5] }] },
  } } }));
  // Keep navigation and ink toggles local to each snapshot. AAA= encodes an empty Yjs update.
  await page.route("**/api/command", route => route.request().postDataJSON()?.action === "whiteboard.sync"
    ? route.fulfill({ json: { state: "AAA=", presence: [] } }) : route.fallback());
  await go(page, ctx, `#page=${embedded ? ctx.ids.pdfDocumentId : ctx.ids.pdfBoardId}`);
  const pdf = page.locator(embedded ? ".wb-static .wb-pdf" : ".wb-item .wb-pdf").first();
  if (failed) {
    await visible(pdf.getByText("PDF not available", { exact: true }));
  } else {
    await visible(pdf.locator("canvas[data-drawn]"));
    if (embedded) {
      if (await pdf.locator("button").count()) throw new Error("Static PDF has controls");
    } else {
      await visible(pdf.locator('[data-wb-pdf=ink][aria-pressed=true]'));
      await visible(pdf.locator("[data-wb-pdf=prev]:disabled"));
      if (mode === "last") {
        await pdf.locator("[data-wb-pdf=next]").click();
        await visible(pdf.locator("[data-wb-pdf=next]:disabled"));
        await visible(pdf.getByText("2/2", { exact: true }));
      } else if (mode === "hover") await pdf.locator("[data-wb-pdf=next]").hover();
      else if (mode === "ink-off") {
        await pdf.locator("[data-wb-pdf=ink]").click();
        await visible(pdf.locator('[data-wb-pdf=ink][aria-pressed=false]'));
      }
    }
  }
  await settle(page);
};
const embedSrc = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ";
const embedBoardTitle = "Embedded player preview";
const embedPrepare = async (command, ids, admin) => {
  if (ids.embedBoardId) return;
  await purgeFixtures(command, admin, [embedBoardTitle, richBoardTitle, richDocumentTitle]);
  delete ids.richBoardId;
  delete ids.richDocumentId;
  const board = await command({ action: "page.create", workspaceId: ids.workspaceId, spaceId: ids.spaceId, kind: "whiteboard", title: embedBoardTitle });
  const { whiteboard } = await (await admin.api.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  doc.getMap("items").set("video", new Y.Map(Object.entries({ type: "embed", x: 0, y: 0, w: 300, h: 180, text: "Embedded video preview", src: embedSrc })));
  await command({ action: "whiteboard.sync", pageId: board.id, generation: whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  ids.embedBoardId = board.id;
};
const embedState = (mode) => async (page, ctx) => {
  let requests = 0;
  await page.route(embedSrc, (route) => {
    requests++;
    return route.fulfill({ contentType: "text/html", body: '<body data-fixture="player" style="background:#000"></body>' });
  });
  await go(page, ctx, `#page=${ctx.ids.embedBoardId}`);
  const item = page.locator('.wb-item[data-item="video"]');
  const load = item.locator('[data-wb-embed="load"]');
  await visible(load);
  if (requests || await item.locator("iframe").count()) throw new Error("Player loaded before consent");
  if (mode.startsWith("live")) {
    await load.click();
    const frame = item.locator("iframe");
    await visible(frame);
    await frame.contentFrame().locator('body[data-fixture="player"]').waitFor({ state: "attached" });
    if (requests !== 1 || await frame.getAttribute("sandbox") !== "allow-scripts allow-same-origin allow-presentation")
      throw new Error("Expected one sandboxed player");
  }
  if (mode.endsWith("focus")) {
    const button = item.locator("button");
    await page.keyboard.press("Tab");
    await button.focus();
    await visible(button.and(page.locator(":focus-visible")));
  } else if (mode === "hover") await load.hover();
  await settle(page);
};
const pageCardPrepare = async (command, ids, admin) => {
  if (ids.pageCardBoardId) return;
  await purgeFixtures(command, admin, [...PAGE_CARD_PAGES, embedBoardTitle]);
  delete ids.embedBoardId;
  const where = { workspaceId: ids.workspaceId, spaceId: ids.spaceId };
  const board = await command({ action: "page.create", ...where, kind: "whiteboard", title: PAGE_CARD_PAGES[0] });
  const page = await command({ action: "page.create", ...where, kind: "document", title: PAGE_CARD_PAGES[1] });
  const { whiteboard } = await (await admin.api.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  doc.getMap("items").set("preview", new Y.Map(Object.entries({ type: "card", x: 0, y: 0, w: 330, h: 240, pageId: page.id })));
  await command({ action: "whiteboard.sync", pageId: board.id, generation: whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  const at = new Date(FIXED_TIME.getTime() - 5000).toISOString().slice(0, 19).replace("T", " ");
  inDatabase(admin, (db) => db.prepare("UPDATE pages SET updated_at=? WHERE id IN (?, ?)").run(at, board.id, page.id));
  Object.assign(ids, { pageCardBoardId: board.id, pageCardDocId: page.id });
};
const pageCardState = (mode) => async (page, ctx) => {
  const notes = {
    loading: "Loading …", locked: "Locked – open the page to read it.", encrypted: "Encrypted – open the page to read it.",
    denied: "No access to the content.", empty: "This page is still empty.",
  };
  // Pin the preview response so short-lived and access-dependent states can be captured.
  await page.route(`**/api/pages/${ctx.ids.pageCardDocId}/preview?full=1`, (route) => {
    if (mode === "loading") return;
    const html = "<h2>Preview heading</h2><pre>Preview code</pre>" + "<p>Page content</p>".repeat(12);
    return route.fulfill({ status: mode === "denied" ? 403 : 200, json: { html: mode === "empty" ? "" : html, locked: mode === "locked", encrypted: mode === "encrypted" } });
  });
  await go(page, ctx, `#page=${ctx.ids.pageCardBoardId}`);
  if (mode === "light-canvas") {
    // Keep the toggle local to this snapshot's browser context.
    await page.route("**/api/command", (route) => route.request().postDataJSON()?.action === "profile.whiteboardCanvas"
      ? route.fulfill({ json: { ok: true } }) : route.fallback());
    const menu = page.getByRole("button", { name: "View and actions", exact: true });
    await menu.click();
    await page.getByRole("button", { name: "Dark canvas", exact: true }).click();
    await menu.click();
    await visible(page.locator('[data-theme="dark"] .whiteboard:not(.wb-dark-canvas) .wb-pagecard'));
  }
  const card = page.locator(".wb-item.wb-card");
  if (notes[mode]) {
    const note = card.locator(".wb-pagecard-note");
    await visible(note.and(page.getByText(notes[mode], { exact: true }).or(page.getByText(ja(notes[mode]), { exact: true }))));
  } else {
    await visible(card.getByText("Preview heading", { exact: true }));
  }
  if (mode === "selected") {
    await card.locator(".wb-pagecard-head").click();
    await visible(page.locator(".wb-item.selected [data-wb-scroll]"));
  }
  await settle(page);
  const touchAction = await card.locator("[data-wb-scroll]").evaluate((el) => getComputedStyle(el).touchAction);
  if (touchAction !== (mode === "selected" ? "pan-y" : "none")) throw new Error(`Unexpected card touch action: ${touchAction}`);
  if (mode === "light-canvas" && await card.locator(".wb-pagecard-doc").evaluate((el) => getComputedStyle(el).colorScheme) !== "light")
    throw new Error("Expected the document to use the light canvas palette");
};
const minimapState = async (page, ctx, mode) => {
  await page.addInitScript(() => localStorage.setItem("flowplan-board-minimap", "1"));
  await go(page, ctx, `#page=${ctx.ids.playerBoardId}`);
  const board = page.locator(".whiteboard");
  const map = board.getByRole("slider", { name: /^Minimap:/ });
  if (mode === "panel") {
    await board.getByRole("button", { name: "View and actions", exact: true }).click();
    await board.getByRole("button", { name: "Frames", exact: true }).click();
    await visible(board.locator(":scope > .wb-side-panel"));
    const smallFont = await page.addStyleTag({ content: "html { font-size: 12px !important }" });
    try {
      const panel = await board.locator(":scope > .wb-side-panel").boundingBox();
      const minimap = await board.locator(".wb-minimap").boundingBox();
      if (!panel || !minimap || minimap.x + minimap.width > panel.x)
        throw new Error("Frames panel overlaps the minimap at a 12px root font size");
    } finally {
      await smallFont.evaluate((el) => el.remove());
    }
  }
  if (mode === "dark") await visible(page.locator(".wb-dark-canvas .wb-minimap"));
  if (mode === "phone") await visible(page.locator(".wb-layout-dock .wb-minimap"));
  await visible(map);
  const size = await map.boundingBox();
  if (size.width !== (mode === "phone" ? 150 : 200) || size.height !== (mode === "phone" ? 100 : 136))
    throw new Error("Unexpected minimap dimensions");
  if (mode === "focus") {
    await page.keyboard.press("Tab");
    await map.focus();
    await visible(map.and(page.locator(":focus-visible")));
  }
  await settle(page);
};
const zoomDockState = async (page, ctx, mode) => {
  await go(page, ctx, `#page=${ctx.ids.playerBoardId}`);
  const board = page.locator(".whiteboard");
  if (mode === "narrow") {
    await board.evaluate((el) => {
      el.style.width = "440px";
      el.style.setProperty("--wb-inset-left", "28px");
      el.style.setProperty("--wb-inset-right", "80px");
      el.dir = "rtl";
    });
    await visible(page.locator(".wb-layout-menu > .wb-zoom"));
  }
  const toggle = board.locator(".wb-actions-toggle");
  if (mode === "phone" || mode === "open") {
    await toggle.focus();
    await page.keyboard.press("Enter");
    await visible(board.locator('.wb-actions-toggle[aria-expanded="true"]'));
    await visible(board.locator(".wb-actions"));
  }
  const controls = board.locator(mode === "phone" ? ".wb-actions-zoom" : ".wb-zoom");
  const reset = controls.getByRole("button", { name: "Reset zoom", exact: true });
  await visible(reset);
  if (mode === "focus") {
    await reset.focus();
    await page.keyboard.press("Tab");
    await visible(controls.getByRole("button", { name: "Zoom in", exact: true }).and(page.locator(":focus-visible")));
  }
  if (mode === "narrow") {
    if (await controls.locator("button span").isVisible()) throw new Error("Present label should collapse");
    if (!(await controls.evaluate((el) => el.scrollWidth > el.clientWidth && ["auto", "scroll"].includes(getComputedStyle(el).overflowX)))) {
      throw new Error("Expected a horizontally scrollable zoom toolbar");
    }
    await controls.getByRole("button", { name: "Present", exact: true }).focus();
    await page.keyboard.press("Tab");
    await page.waitForFunction(() => {
      const button = document.querySelector(".wb-zoom .wb-actions-toggle:focus-visible");
      if (!button) return false;
      const toolbar = button.closest('[role="toolbar"]');
      const left = toolbar.getBoundingClientRect().left + toolbar.clientLeft;
      const bounds = button.getBoundingClientRect();
      return bounds.left >= left - 1 && bounds.right <= left + toolbar.clientWidth + 1;
    }, null, { timeout: 3000 });
  }
  await settle(page);
};
const playerState = async (page, ctx, mode) => {
  await go(page, ctx, `#page=${ctx.ids.playerBoardId}`);
  const board = page.locator(".whiteboard");
  if (mode === "motion") await page.emulateMedia({ reducedMotion: "no-preference" });
  if (mode === "embed") {
    await page.route("https://player.vimeo.com/**", (route) => route.fulfill({ contentType: "text/html", body: "" }));
    await board.getByRole("button", { name: "Play Vimeo" }).click();
    await visible(page.getByRole("dialog").locator('iframe[title="Vimeo"]'));
    return;
  }
  await board.getByRole("button", { name: "View and actions", exact: true }).click();
  await board.getByRole("button", { name: "Play prototype", exact: true }).click();
  const player = page.getByRole("dialog", { name: "Prototype" });
  const missing = player.getByRole("button", { name: "Target missing" });
  await visible(missing);
  if (mode === "hint") {
    // Keep the 1.4s hint visible until the recorder has finished settling.
    await page.evaluate(() => {
      const original = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...args) => original(fn, ms === 1400 ? 60_000 : ms, ...args);
    });
    await player.getByRole("button", { name: "Show clickable areas" }).dispatchEvent("click");
  } else if (mode === "broken-hover") await missing.hover();
  else if (mode === "broken-focus") {
    await page.keyboard.press("Tab");
    await missing.focus();
  } else if (mode === "back") {
    await player.getByRole("button", { name: "Go to Finish" }).click();
    await visible(player.getByText("Finish", { exact: true }));
    await page.keyboard.press("Tab");
    await player.getByRole("button", { name: "Back", exact: true }).focus();
  }
};
// Exercise the actual selection toolbar. The frame on this board also gives
// the link dialog a heading and a direct action below its nested form.
const arrangeControl = async (page, ctx, name, hover) => {
  const wb = await diagramBoard(page, ctx);
  await wb.locator(".wb-item.wb-sticky").click();
  if (name === "Arrange") await page.keyboard.press("ControlOrMeta+a");
  const bar = wb.locator(".wb-style-bar");
  const trigger = bar.getByRole("button", { name, exact: true });
  await trigger.click();
  const menu = bar.getByRole(name === "Arrange" ? "menu" : "dialog", { name, exact: true });
  await visible(menu);
  if (hover) await menu.getByRole("menuitem", { name: hover, exact: true }).hover();
  await settle(page);
};
// A table connected to a note exposes the two other users of the same menu.
const connectedTablePrepare = async (command, ids, admin) => {
  if (ids.connectedTableId) return;
  await purgeFixtures(command, admin, ["Connected table"]);
  const { workspaceId, spaceId } = ids;
  const board = await command({ action: "page.create", workspaceId, spaceId, title: "Connected table", kind: "whiteboard" });
  const { whiteboard } = await (await admin.api.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  for (const [id, props] of Object.entries({
    table: { type: "table", x: 0, y: 0, w: 180, h: 80, z: 0, cells: [["A", "B"], ["1", "2"]] },
    note: { type: "sticky", x: 240, y: 0, w: 120, h: 100, z: 1, text: "Note" },
    second: { type: "sticky", x: 240, y: 120, w: 120, h: 100, z: 3, text: "Second note" },
    edge: { type: "connector", x: 180, y: 40, w: 60, h: 1, z: 2, from: { id: "table", x: 1, y: 0.5 }, to: { id: "note", x: 0, y: 0.5 } },
  })) doc.getMap("items").set(id, new Y.Map(Object.entries(props)));
  await command({ action: "whiteboard.sync", pageId: board.id, generation: whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
  const at = new Date(FIXED_TIME.getTime() - 5000).toISOString().slice(0, 19).replace("T", " ");
  inDatabase(admin, (db) => db.prepare("UPDATE pages SET updated_at=? WHERE id=?").run(at, board.id));
  ids.connectedTableId = board.id;
};
const connectedTableMenu = async (page, ctx, layout) => {
  await go(page, ctx, `#page=${ctx.ids.connectedTableId}`);
  const wb = page.locator(".whiteboard");
  await wb.locator(".wb-item.wb-table").click();
  if (layout) await page.keyboard.press("ControlOrMeta+a");
  const bar = wb.locator(".wb-style-bar");
  await bar.getByRole("button", { name: layout ? "Arrange automatically" : "Colour of row or column", exact: true }).click();
  if (layout) {
    await page.keyboard.press("ArrowDown");
    await visible(bar.getByRole("menuitem", { name: "Left to right" }).and(page.locator(":focus-visible")));
  } else await visible(bar.getByRole("dialog", { name: "Table colours" }));
  await settle(page);
};
// Use the two notes on the existing board. Releasing on empty canvas opens
// the picker. Keeping the pointer down over the other note shows the target.
const connectState = async (page, ctx, state) => {
  await go(page, ctx, `#page=${ctx.ids.connectedTableId}`);
  const wb = page.locator(".whiteboard");
  await wb.locator('[data-item="second"]').click();
  const handle = wb.locator('[data-connect-handle="right"]');
  await handle.hover();
  if (state !== "hover") {
    await page.mouse.down();
    if (state === "target") {
      const note = await wb.locator('[data-item="note"]').boundingBox();
      await page.mouse.move(note.x + note.width / 2, note.y + note.height / 2, { steps: 5 });
      await visible(wb.locator('[data-connect-target="note"][data-connect-fixed]'));
    } else {
      const { x, y, width, height } = await handle.boundingBox();
      await page.mouse.move(x + width + 32, y + height, { steps: 5 });
      await page.mouse.up();
      const choices = wb.locator("[role=menuitem][data-choice]");
      await visible(choices.first().and(page.locator(":focus")));
      await page.keyboard.press("ArrowRight");
      await visible(choices.nth(1).and(page.locator(":focus-visible")));
    }
  }
  await settle(page);
};
const disabledArrangePrepare = async (command, ids, admin) => {
  await connectedTablePrepare(command, ids, admin);
  await aiOn(command, ids);
  await command({ action: "ai.rule", targetId: ids.connectedTableId, mode: "exclude" });
};
const disabledArrangeAction = async (page, ctx) => {
  const id = ctx.ids.connectedTableId;
  await go(page, ctx, `#page=${id}`);
  const wb = page.locator(".whiteboard");
  await wb.locator(".wb-item.wb-table").click();
  await page.keyboard.press("ControlOrMeta+a");
  await wb.getByRole("button", { name: "Arrange", exact: true }).click();
  await visible(wb.getByRole("menuitem", { name: "Group by theme (AI)", disabled: true }));
  await settle(page);
};
// "Insert and more" (desktop) or "More tools" (phones), then the entry.
const diagramInsert = async (page, ctx, name) => {
  const wb = await diagramBoard(page, ctx);
  await wb.getByRole("button", { name: ja("Insert and more"), exact: true }).or(wb.getByRole("button", { name: ja("More tools"), exact: true })).click();
  await wb.locator(".wb-plus, .wb-sheet").getByRole("button", { name: ja(name), exact: true }).click();
  return wb;
};
const shapeLibrary = async (page, ctx) => {
  await diagramInsert(page, ctx, "Shape library");
  const library = page.getByRole("dialog", { name: ja("Shape library") });
  await visible(library.locator("button[data-shape]"));
  await settle(page);
  return library;
};
const DIAGRAM_TEXT = "flowchart TD\n  A([Los]) --> B{Angemeldet?}\n  B -->|Ja| C[Start]\n  click A callback";
const diagramImport = async (page, ctx) => {
  await diagramInsert(page, ctx, "Import Mermaid/PlantUML …");
  const dialog = page.getByRole("dialog", { name: ja("Import diagram") });
  await dialog.getByLabel(ja("Diagram text")).fill(DIAGRAM_TEXT);
  // Detected, three elements, one line skipped.
  await visible(dialog.getByRole("status").locator("span").nth(1));
  await settle(page);
};
// The timeline element selected, then "Edit timeline" in the style bar.
const timelineEditor = async (page, ctx, which = 0) => {
  const wb = await diagramBoard(page, ctx);
  await wb.locator(".wb-item.wb-timeline").nth(which).click({ position: { x: 12, y: 8 } });
  await wb.getByRole("button", { name: ja("Edit timeline") }).click();
  const editor = page.getByRole("dialog", { name: ja("Edit timeline") });
  await visible(editor.getByLabel(ja("Mark today")));
  await settle(page);
  return editor;
};
// The rack panels on the "Serverraum" board (seedRackBoard). The own device
// lives in the workspace, not on the board: removed by workspace-look's
// prepare with the board.
const RACK_PAGES = ["Serverraum"];
// Only the fixture's own device: other templates of the workspace stay.
const RACK_TEMPLATE = "Eigener Switch";
const purgeRackTemplates = async (admin, boardId) => {
  if (!boardId) return;
  await deleteRackTemplates(admin.api, admin.origin, boardId);
};
async function deleteRackTemplates(api, origin, boardId) {
  const url = `/api/whiteboards/${boardId}/rack-templates`;
  const list = await (await api.get(url)).json();
  for (const template of list.templates || []) {
    if (template.name === RACK_TEMPLATE) await api.post(url, { headers: { origin }, data: { action: "delete", templateId: template.id } });
  }
}
const rackPrepare = async (command, ids, admin) => {
  if (ids.rackBoardId) return;
  await purgeFixtures(command, admin, RACK_PAGES);
  Object.assign(ids, await seedRackBoard(admin.api, admin.origin, command, { workspaceId: ids.workspaceId, spaceId: ids.spaceId }));
  const at = new Date(FIXED_TIME.getTime() - 5000).toISOString().slice(0, 19).replace("T", " ");
  inDatabase(admin, (db) => db.prepare("UPDATE pages SET updated_at=? WHERE id=?").run(at, ids.rackBoardId));
};
const rackBoard = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.rackBoardId}`);
  const wb = page.locator(".whiteboard");
  await visible(wb.locator(".wb-item.wb-device"));
  return wb;
};
// The device library: "Racks" under "Insert and more" (desktop) or "More tools" (phones).
const rackLibrary = async (page, ctx) => {
  const wb = await rackBoard(page, ctx);
  await wb.getByRole("button", { name: ja("Insert and more"), exact: true }).or(wb.getByRole("button", { name: ja("More tools"), exact: true })).click();
  await wb.locator(".wb-plus, .wb-sheet").getByRole("button", { name: ja("Racks"), exact: true }).click();
  const library = page.getByRole("dialog", { name: ja("Racks and devices") });
  // The own device too (loaded after the dialog opens).
  await visible(library.getByTitle(ja("Delete own device")));
  await settle(page);
  return library;
};
// "Ports & cables" from the library, on the ports or the cables tab.
const rackTable = async (page, ctx, tab = "ports") => {
  const library = await rackLibrary(page, ctx);
  await library.getByRole("button", { name: ja("Ports & cables") }).click();
  const dialog = page.getByRole("dialog", { name: ja("Ports & cables") });
  await visible(dialog.locator("tbody tr"));
  if (tab === "cables") {
    await dialog.getByRole("tab", { name: new RegExp(`^${ja("Cables")}`) }).click();
    await visible(dialog.locator("tbody tr").filter({ hasText: "K-0001" }));
  }
  await settle(page);
  return dialog;
};
const rackNetbox = async (page, ctx) => {
  const library = await rackLibrary(page, ctx);
  await library.getByRole("button", { name: ja("From NetBox …") }).click();
  const dialog = page.getByRole("dialog", { name: ja("Import racks from NetBox") });
  await visible(dialog.locator("input[type=url]"));
  await settle(page);
  return dialog;
};
// The details of a rack, device or cable (part 4): the server selected on the
// board (desktop: the panel beside the board; phones: "Details" in the style
// bar opens the sheet), then the rack, the PDU or the cable chosen in the
// details. `what`: "device", "rack", "pdu" or "cable".
const rackDetails = async (page, ctx, what = "device") => {
  const wb = await rackBoard(page, ctx);
  await wb.locator(".wb-item.wb-device").nth(1).click();
  const phone = page.viewportSize().width <= 600;
  const panel = (heading) => (phone ? page.getByRole("dialog", { name: heading }) : wb.getByRole("complementary", { name: ja("Details: {0}", heading) }));
  if (phone) await wb.getByRole("button", { name: ja("Details"), exact: true }).click();
  let details = panel(ja("Device"));
  await visible(details.getByRole("button", { name: "Rack A" }));
  if (what === "rack" || what === "pdu") {
    await details.getByRole("button", { name: "Rack A" }).click();
    details = panel("Rack");
    await visible(details.getByRole("button", { name: /pdu-01/ }));
  }
  if (what === "pdu") {
    await details.getByRole("button", { name: /pdu-01/ }).click();
    details = panel(ja("Device"));
    await visible(details.getByRole("button", { name: "Rack A" }));
  }
  if (what === "cable") {
    await details.getByRole("button", { name: /^→ sw-01 · 1/ }).click();
    details = panel(ja("Cable"));
    await visible(details.getByRole("button", { name: /^srv-01/ }));
  }
  await settle(page);
  return details;
};
// An invalid address typed and left (not saved): the server's MAC, or its
// uplink's MAC in the port list. The state is that message (`alert`).
const MAC_ERROR = { dialog: null, text: ja("Not a valid MAC address (e.g. aa:bb:cc:dd:ee:ff).") };
const rackDetailsError = async (page, ctx, name) => {
  const details = await rackDetails(page, ctx);
  const field = details.getByRole("textbox", { name, exact: true });
  await field.fill("aa:bb");
  await field.blur();
  await visible(details.getByRole("alert"));
  await settle(page);
  return details;
};

// The server's card: the pointer rests on it (desktop), or it is selected and I pressed.
const deviceCard = async (page, ctx, viaKey = false) => {
  const wb = await rackBoard(page, ctx);
  const server = wb.locator(".wb-item.wb-device").nth(1);
  if (viaKey) {
    await server.click();
    await page.keyboard.press("i");
  } else await server.hover();
  const card = page.getByRole("dialog", { name: ja("Device card: {0}", "srv-01") });
  await visible(card);
  await settle(page);
  return card;
};
// The settings' sidebar (modules/settings/ui/nav.tsx): its search, a group
// folded by its heading (the first one that may fold).
const settingsNav = (page) => page.getByRole("navigation", { name: ja("Settings sections") });
const settingsNavSearch = async (page, ctx, query) => {
  await go(page, ctx, "#settings/account");
  await settingsNav(page).getByRole("searchbox", { name: ja("Search settings") }).fill(query);
  await settle(page);
};
const settingsNavFold = async (page, ctx) => {
  await go(page, ctx, "#settings");
  await settingsNav(page).locator("h3 button[aria-expanded='true']:not([disabled])").first().click();
  await visible(settingsNav(page).locator("h3 button[aria-expanded='false']"));
  await settle(page);
};
// The settings' start page and previews (modules/settings/ui/start.tsx,
// previews.tsx): the start page once its cards are there, a channel of the
// notification preview, the person's page preferences that the page
// previews draw (set and reset through the API in a state's prepare).
const settingsStart = async (page, ctx, hash = "#settings") => {
  await go(page, ctx, hash);
  await visible(page.locator(hash === "#settings" ? ".sv-start-setup a" : ".sv-start-tile").first());
  await settle(page);
};
// Fixed live metrics keep chart paths and text widths stable across both snapshots.
const livePanelsState = (mode) => async (page, ctx) => {
  const at = FIXED_TIME.getTime();
  const points = [0, 1].map((i) => ({ at: at - (1 - i) * 300_000, active: i, cpu: 0.2, memory: 0.4, disk: 0.5, rss: 4096, requests: 20, errors: i, clientErrors: 1 }));
  const metrics = {
    collecting: { enabled: mode !== "dark" }, server: { points }, requests: { range: "24h", bucketMs: 300_000, points },
    kpis: { activeToday: 4, active24h: 6, activeNow: 2, requestsPerMinute: 4, requestsHour: 20, p95: 12, errorRate: 0.05, errorsHour: 1 },
    slowRoutes: [{ route: "/api/health", p95: 12 }],
    recommendations: [{ id: "snapshot", title: ["Statistik prüfen", "Check statistics"] }],
    glance: {
      storage: { total: 4096, databaseBytes: 3072, uploadBytes: 1024, weekDelta: null, trend: [], workspaces: [{ name: "Studio", bytes: 1024 }] },
      accounts: { total: 4, sessions: 2, perDay: [{ day: "2026-10-15", created: 1 }] },
      signins: { ok: 4, failed: 1, points: [{ at, ok: 4, failed: 1 }] },
      backups: { enabled: true, runs: [{ at, failed: true }] },
      background: { queues: { search: 1, push: 0, aiFields: 0, aiIndex: 0, webhooksRetrying: 0 }, deliveries: { days: [] }, workers: { active: 2, failing: [] } },
    },
  };
  await page.route("**/api/admin/monitoring?view=live&range=24h", (route) => route.fulfill({ json: metrics }));
  await settingsStart(page, ctx, "#settings/instance");
  const panels = page.locator("#sv-glance-panels");
  const fifth = panels.locator("[data-panel]").nth(4);
  if (mode === "expanded" || mode === "collapsed") {
    const toggle = page.locator('button[aria-controls="sv-glance-panels"]');
    await visible(toggle);
    if (mode === "expanded") await toggle.click();
    await fifth.waitFor({ state: mode === "expanded" ? "visible" : "hidden" });
  } else {
    await visible(panels.locator('[data-panel="backups"]'));
    if (mode === "hover") await panels.locator('[data-panel="people"] h3 a').hover();
  }
  await settle(page);
};
// The tab indicator, keyboard focus, inactive hover, security-center spacing and phone overflow.
const settingsTabsState = (mode) => async (page, ctx) => {
  const section = mode === "security" ? "threats" : "general";
  await go(page, ctx, `#settings/instance/${section}`);
  const tabs = page.locator(`[data-tabs="${section}"] > [role="tablist"]`);
  const first = tabs.getByRole("tab").first();
  await visible(first);
  if (mode === "hover-focus") {
    await first.press("ArrowRight");
    await visible(tabs.locator('[data-tab="features"][aria-selected="true"]:focus-visible'));
    await first.hover();
  } else if (mode === "phone") {
    await tabs.getByRole("tab").last().click();
    await visible(tabs.locator('[data-tab="file"][aria-selected="true"]'));
  }
  await settle(page);
};
const notifyChannel = async (page, ctx, channel) => {
  await go(page, ctx, "#settings/notifications");
  const tabs = page.getByRole("tablist", { name: ja("Channel") });
  if (channel) await tabs.getByRole("tab", { name: ja(channel), exact: true }).click();
  await settle(page);
  return tabs;
};
const pagePrefs = (command, { pageIcon = "above", fullWidthPages = false, strikeDoneTasks = true } = {}) =>
  Promise.all([
    command({ action: "profile.pageIcon", pageIcon }),
    command({ action: "profile.fullWidthPages", fullWidthPages }),
    command({ action: "profile.strikeDoneTasks", strikeDoneTasks }),
  ]);
const settingsSection = async (page, ctx, hash, ready) => {
  await go(page, ctx, hash);
  await visible(page.locator(ready));
  await settle(page);
};
const monitoringQueues = (empty = false) => async (page, ctx) => {
  const queues = empty
    ? { search: 0, mail: 0, push: 0, aiFields: 0, aiIndex: 0, s3: 0, webhooksRetrying: 0, webhooksGivenUp: 0 }
    : { search: 12, mail: null, push: 0, aiFields: 3, aiIndex: 0, s3: null, webhooksRetrying: 2, webhooksGivenUp: 1 };
  const url = `${ctx.origin}/api/admin/monitoring?view=operations&range=24h`;
  const response = await page.request.get(url);
  if (!response.ok()) throw new Error(`Operations fixture: HTTP ${response.status()}`);
  const operations = { ...pinLiveAdmin(new URL(url).pathname, await response.json()), queues };
  await page.route(url, (route) => route.fulfill({ json: operations }));
  await settingsSection(page, ctx, "#settings/instance/monitoring/operations", "#queues li");
  const rows = page.locator("#queues li");
  const tones = empty ? Array(7).fill("ok") : ["info", "off", "ok", "info", "ok", "off", "warn"];
  if (await rows.count() !== tones.length) throw new Error("Unexpected queue count");
  for (const [i, tone] of tones.entries()) {
    if (!await rows.nth(i).evaluate((row, tone) => row.classList.contains(tone), tone))
      throw new Error(`Unexpected status for queue ${i}`);
  }
  const values = await rows.locator("strong").allTextContents();
  const counts = empty ? ["", "0", "0", "0", "0", "0", "0,0"] : ["12", "", "0", "3", "0", "", "2,1"];
  if (values.some((value, i) => (value.match(/\d+/g) ?? []).join(",") !== counts[i]))
    throw new Error("Unexpected queue counts");
};
const monitoringAdvice = (empty = false) => async (page, ctx) => {
  const url = `${ctx.origin}/api/admin/monitoring?view=overview`;
  const response = await page.request.get(url);
  if (!response.ok()) throw new Error(`Recommendations fixture: HTTP ${response.status()}`);
  const overview = pinLiveAdmin(new URL(url).pathname, await response.json());
  const at = FIXED_TIME.getTime();
  const item = (id, level, title) => ({
    id, level, title: [title, title], reason: ["Measurement", "Measurement"],
    action: ["Review the configuration.", "Review the configuration."], docs: ["/docs", "/docs"],
  });
  const items = empty ? [] : [
    { ...item("memory-growth", "warn", "Memory growth"), debug: { samples: 7 } },
    item("update", "info", "New version"),
  ];
  const quiet = empty ? [] : [
    { id: "disk", title: ["Disk space", "Disk space"], until: null },
    { id: "backup", title: ["Backup", "Backup"], until: at + 30 * 86400000 },
  ];
  await page.route(url, (route) => route.fulfill({ json: {
    ...overview, advice: { ...overview.advice, at, items, quiet },
  } }));
  await settingsSection(page, ctx, "#settings/instance/monitoring/recommendations", "#recommendations summary");
  const body = page.locator("#recommendations .mon-card-body");
  const rows = body.locator(":scope > ul > li");
  if (await rows.count() !== items.length) throw new Error("Unexpected advice count");
  if (empty) {
    if (await body.locator(":scope > details").count() !== 1) throw new Error("Unexpected quiet list");
    await visible(body.getByText(ja("No recommendations."), { exact: true }));
    return;
  }
  for (const [i, entry] of items.entries()) {
    const row = rows.nth(i);
    if (await row.locator("strong").textContent() !== entry.title[0] ||
        await row.getByRole("button").count() !== (entry.debug ? 3 : 2))
      throw new Error("Unexpected recommendation or actions");
    await visible(row.locator(`.status-badge.${entry.level}`));
  }
  const hidden = body.locator(":scope > details").first();
  await hidden.locator("summary").click();
  const restored = hidden.locator("li");
  if (await restored.count() !== 2 || await restored.first().locator("small").count() !== 0 ||
      !(await restored.nth(1).locator("small").textContent())?.trim())
    throw new Error("Unexpected hidden or snoozed advice");
  await visible(restored.nth(1).getByRole("button"));
};
const monitoringAdviceSettings = (state = "expanded") => async (page, ctx) => {
  await monitoringAdvice(true)(page, ctx);
  const settings = page.locator("#recommendations details");
  await settings.locator("summary").click();
  const rule = settings.getByRole("switch").first();
  const threshold = settings.getByRole("spinbutton").first();
  const save = settings.locator('button[type="submit"]');
  if (!await save.isDisabled() || await rule.getAttribute("aria-checked") !== "true")
    throw new Error("Expected clean recommendation settings");
  if (state === "expanded") return;
  const original = await threshold.inputValue();
  await rule.click();
  await threshold.fill("75");
  if (!await save.isEnabled() || await rule.getAttribute("aria-checked") !== "false")
    throw new Error("Expected edited recommendation settings");
  if (state === "dirty") return;
  // Keep the instance settings of the other snapshots intact.
  const url = `${ctx.origin}/api/admin/monitoring`;
  await page.route(url, (route) => route.fulfill({ json: { ok: true } }));
  const reset = page.waitForRequest((req) => req.url() === url && req.method() === "POST");
  await settings.getByRole("button", { name: ja("Defaults"), exact: true }).click();
  const body = (await reset).postDataJSON();
  if (body.action !== "recommendations.settings" || body.off.length || body.thresholds.cpuHigh !== Number(original) / 100)
    throw new Error("Unexpected recommendation defaults");
  await page.waitForFunction(() => document.querySelector('#recommendations button[type="submit"]')?.disabled &&
    document.querySelector('#recommendations [role="switch"]')?.getAttribute("aria-checked") === "true");
  if (await threshold.inputValue() !== original) throw new Error("Threshold was not reset");
};
const monitoringWorkerHistory = (empty = false) => async (page, ctx) => {
  const at = FIXED_TIME.getTime();
  const recent = empty ? [] : [
    { host: "retry.example", workspace: "Operations", attempts: 5, at, error: null },
    { host: "failed.example", workspace: "Support", attempts: 6, at, error: "timeout-" + "x".repeat(150) },
  ];
  const url = `${ctx.origin}/api/admin/operations`;
  const response = await page.request.get(url);
  if (!response.ok()) throw new Error(`Worker history fixture: HTTP ${response.status()}`);
  const ops = await response.json();
  await page.route(url, (route) => route.fulfill({ json: {
    ...ops,
    workers: [{ key: "backup", active: true, lastRun: at, error: null, errorAt: null }],
    webhooks: { ...ops.webhooks, recent },
    alerts: { ...ops.alerts, sent: [{ event: "unexpected_restart", day: "2026-10-15", sent_at: at, status: 204, error: null }] },
  } }));
  await settingsSection(page, ctx, "#settings/instance/monitoring/operations", "#alerts .mon-sent li");
  const history = page.locator("#workers .mon-sent");
  if (await history.count() !== (empty ? 0 : 1)) throw new Error("Unexpected worker history visibility");
  if (empty) return;
  const rows = history.locator("li");
  if (await rows.count() !== recent.length) throw new Error("Unexpected worker history length");
  for (const [i, delivery] of recent.entries()) {
    const row = rows.nth(i);
    await visible(row.locator(i ? ".status-badge.error" : ".status-badge.warn"));
    if (await row.locator("strong").textContent() !== delivery.host ||
        (delivery.error && !(await row.locator("small").textContent()).endsWith(delivery.error)))
      throw new Error("Unexpected worker history entry");
  }
};
const monitoringRestarts = (mode = "list") => async (page, ctx) => {
  const logLines = Array.from({ length: 40 }, (_, i) => `worker: retry ${i + 1}`);
  const rows = ["crash", "clean"].map((reason, i) => {
    const at = FIXED_TIME.getTime() - (i + 1) * 3600000;
    return { id: reason, reason, at, endedAt: at, previousStart: at - 3600000, uptimeMs: 3600000,
      host: "worker", instance: "worker-1", version: "1.0", signal: i ? "SIGTERM" : null,
      code: i ? 0 : 1, memory: null, error: i ? null : "Worker stopped", lines: i ? 0 : logLines.length, incident: !i };
  });
  await page.route("**/api/admin/monitoring?view=restarts&**", (route) => {
    const filtered = new URL(route.request().url()).searchParams.get("only") === "unexpected";
    const restarts = filtered ? rows.slice(0, 1) : rows;
    return route.fulfill({ json: { restarts, offset: 0, total: restarts.length, more: false,
      counts: { all: 2, unexpected: 1 }, keepDays: 30, unexpected24h: 1, incident: null } });
  });
  await page.route("**/api/admin/monitoring?view=restart&id=crash", (route) =>
    route.fulfill({ json: { ...rows[0], errorText: rows[0].error, logLines, heartbeat: null } }));
  await settingsSection(page, ctx, "#settings/instance/monitoring/restarts", '[data-testid="restart-row"]');
  const list = page.getByTestId("restart-row");
  if (mode === "filtered") {
    await page.getByTestId("restarts-unexpected").click();
    await list.nth(1).waitFor({ state: "detached" });
  }
  if (await list.count() !== (mode === "filtered" ? 1 : 2) || await list.first().locator("code").textContent() !== rows[0].error)
    throw new Error("Unexpected restart rows");
  if (mode === "expanded") {
    await list.first().locator("summary").click();
    const log = page.getByTestId("restart-log");
    await visible(log);
    if (await log.textContent() !== logLines.join("\n")) throw new Error("Unexpected restart log");
  }
};
const monitoringEvents = (mode = "recent") => async (page, ctx) => {
  const filtered = mode === "filtered";
  const events = mode === "empty" ? [] : [
    { kind: "backup_failed", level: "error", detail: "backup.example.test/archives/storage-unavailable" },
    { kind: "alert_sent", level: "warn", detail: "HTTP 503" },
    { kind: "maintenance", level: "info", count: FIXED_TIME.getTime() + 3600000 },
    { kind: "export_ok", level: "ok" },
  ].map((event, i) => ({ ...event, at: FIXED_TIME.getTime() - 60000 * (i + 1) }));
  await page.route(`**/api/admin/monitoring?view=${filtered ? "security" : "overview"}`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), events } });
  });
  const card = filtered ? "#events" : "#recent";
  await settingsSection(page, ctx, `#settings/instance/monitoring/${filtered ? "events" : "overview"}`, `${card} ${events.length ? ".mon-events" : ".settings-empty"}`);
  if (filtered) await page.locator("#events .mon-filters button").nth(1).click();
  const rows = page.locator(`${card} .mon-events > li`);
  if (await rows.count() !== (filtered ? 1 : events.length)) throw new Error("Unexpected monitoring event count");
  for (const [i, event] of (filtered ? events.slice(0, 1) : events).entries()) {
    if (await rows.nth(i).locator("time").getAttribute("datetime") !== new Date(event.at).toISOString())
      throw new Error("Unexpected monitoring event timestamp");
  }
};
// Exercise every health tone, including the optional media server and the calls card.
const monitoringHealth = (calls = false, hoverError = false) => async (page, ctx) => {
  const query = calls ? "comms&range=day" : "overview";
  await page.route(`**/api/admin/monitoring?view=${query}`, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const health = calls ? {
      livekit: { configured: true, reachable: false },
      turn: { configured: true, failed7d: 1, lastRelayAt: null },
      whisper: { configured: false },
    } : {
      database: { ok: true, bytes: 1048576 },
      uploads: { ok: true, bytes: 4096, files: 2, disk: null },
      s3: null, backup: { enabled: true, lastAt: null },
      mail: { configured: false }, ai: { enabled: false },
      push: { ...data.health.push, enabled: false, tone: "off", reason: "off" },
      mediaServer: { configured: true, reachable: false, host: "media.example.test", error: "timeout" },
      workers: { failing: [], active: 2 }, update: { version: "1.0", latest: null }, uptimeSeconds: 600,
    };
    await route.fulfill({ response, json: { ...data, health } });
  });
  const hash = calls ? "chat-calls" : "overview";
  const group = calls ? "#chat-calls .mon-health" : "#health";
  await settingsSection(page, ctx, `#settings/instance/monitoring/${hash}`, `${group} .mon-health-tile`);
  const tiles = page.locator(`${group} .mon-health-tile`);
  if (await tiles.count() !== (calls ? 3 : 10)) throw new Error("Unexpected monitoring health tile count");
  await (hoverError ? page.locator(`${group} .mon-health-tile.error`) : tiles.first()).hover();
};
const monitoringServer = (empty = false) => async (page, ctx) => {
  await page.route("**/api/admin/monitoring?view=operations&range=24h", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const mib = 1048576;
    const process = {
      role: "primary", index: 1, self: true, running: true, instance: "server-1", pid: 101, uptime: 600,
      rss: 100 * mib, heapUsed: 30 * mib, heapTotal: 40 * mib, native: 50 * mib, connections: 2, cores: 0.1, restarts: 0,
    };
    const server = {
      series: { points: [0, 1, 2].map((i) => ({ at: FIXED_TIME.getTime() + i * 300000, cpu: 0.1 * i, memory: 0.4, disk: 0.6 })) },
      now: {
        cpu: { cores: 0.25, limit: 2, limited: true },
        memory: { ...process, limit: 512 * mib, limited: true, processesRss: 200 * mib, container: 220 * mib, containerAnon: 200 * mib,
          containerFile: 20 * mib, workerHeapUsed: 3 * mib, workerHeapTotal: 5 * mib, external: 10 * mib, arrayBuffers: mib, rest: 50 * mib, sqliteCache: 2 * mib },
        processes: [process, { ...process, role: "worker", index: 2, self: false, instance: "server-2", pid: 102 }],
        hosts: [], instances: [], live: { documents: 1, connections: 2, streams: 3, estimatedBytes: mib },
        disk: { total: 1000 * mib, free: 400 * mib, database: 100 * mib, uploads: 500 * mib },
      },
      areas: { api: 3, other: 1 },
      routes: empty ? [] : [{ route: "/api/example", requests: 4, totalMs: 40, avgMs: 10, p95: 12, errors: 0 }],
    };
    await route.fulfill({ response, json: { ...data, server } });
  });
  await settingsSection(page, ctx, "#settings/instance/monitoring/server", "#server .mon-finding");
  const card = page.locator("#server");
  if (await card.locator("ul[aria-label] > li > svg").count() !== 8) throw new Error("Expected six memory shares and two CPU shares");
  if (await card.locator("table tbody tr").count() !== (empty ? 2 : 3)) throw new Error("Unexpected endpoint or process rows");
};
// Keep the figures and chart geometry stable while exercising both error
// trends, the high-disk meter, and the storage fallback without a disk.
const monitoringFigures = (mode) => async (page, ctx) => {
  await page.route("**/api/admin/monitoring?view=overview", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const declining = mode === "dark";
    await route.fulfill({ response, json: {
      ...data,
      collecting: { ...data.collecting, enabled: true, since: 0 },
      kpis: { ...data.kpis, active24h: 12, activeNow: 2, activeToday: 6 },
      active: [{ people: 2 }, { people: 4 }],
      storage: { ...data.storage, total: 1048576, weekDelta: -1024, disk: mode === "phone" ? null : { free: 5, total: 100 }, trend: [{ bytes: 1024 }, { bytes: 2048 }] },
      deliveries: { ...data.deliveries, failed: 1, days: [{ webhooks: 2, push: 1, mail: 3 }] },
      errorsDay: { ...data.errorsDay, errors: 4, requests: 100, previous: { errors: declining ? 6 : 2 }, hourly: [1, 0, 3] },
    } });
  });
  await settingsSection(page, ctx, "#settings/instance/monitoring/overview", "#kpis > a:nth-child(5)");
  const links = page.locator("#kpis > a");
  if (await links.count() !== 5) throw new Error("Expected five monitoring figures");
  if (mode === "rtl") await page.locator("#kpis").evaluate((el) => el.setAttribute("dir", "rtl"));
  if (mode === "wide" || mode === "dark") await (mode === "dark" ? links.last() : links.first()).hover();
};
// Both lines use the shared plot. Only the error buckets open the event list.
const monitoringTraffic = (empty = false) => async (page, ctx) => {
  await page.route("**/api/admin/monitoring?view=usage&range=24h", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const start = FIXED_TIME.getTime() - 600_000;
    const points = [5, 10, 15].map((requests, i) => ({ at: start + i * 300_000, requests, errors: i, p95: 20 }));
    await route.fulfill({ response, json: {
      ...data,
      collecting: { enabled: true, since: empty ? null : start },
      kpis: { ...data.kpis, requestsPerMinute: 3, p50: 10, p95: 20 },
      requests: { range: "24h", bucketMs: 300_000, points },
    } });
  });
  await settingsSection(page, ctx, "#settings/instance/monitoring/traffic", empty ? "#traffic .settings-empty" : "#traffic [data-pickable] svg");
  if (!empty && await page.locator("#traffic .vz-plot").count() !== 2) throw new Error("Expected both traffic plots");
};
const monitoringUsageCards = (empty = false) => async (page, ctx) => {
  await page.route("**/api/admin/monitoring?view=usage&range=24h", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: {
      ...data,
      ai: {
        days: [{ day: "2026-10-15", tokensIn: empty ? 0 : 80, tokensOut: empty ? 0 : 20, requests: empty ? 0 : 4 }],
        features: empty ? [] : [{ feature: "embeddings", tokens: 80, requests: 3 }, { feature: "ask", tokens: 20, requests: 1 }],
      },
      aiEnabled: true,
      storage: {
        ...data.storage, total: 4096, byType: [{ key: "database", bytes: 3072 }, { key: "images", bytes: 1024 }],
        disk: empty ? null : { total: 8192, free: 4096 },
        workspaces: empty ? [] : [{ id: "example", name: "Example", bytes: 2048, quotaMb: 1 }],
      },
    } });
  });
  await settingsSection(page, ctx, "#settings/instance/monitoring/ai", empty ? "#ai .settings-empty" : "#ai li:nth-child(2) > strong");
  const meters = page.locator("#storage [role=meter]");
  if (await meters.count() !== (empty ? 0 : 2)) throw new Error("Unexpected storage meter count");
  if (!empty && await meters.last().getAttribute("aria-valuenow") !== "2048") throw new Error("Expected the example workspace");
};
// The start page's search results: a list of section tiles (the tiles of
// modules/settings/ui/shell.tsx).
const settingsSearch = async (page, ctx, query, tile = ".settings-tile") => {
  await settingsStart(page, ctx);
  await page.locator(".sv-start").getByRole("searchbox", { name: ja("Search settings") }).fill(query);
  await visible(page.locator(`.settings-results ${tile}`));
  await settle(page);
};
const whatsNew = async (page, ctx) => {
  await go(page, ctx, "#settings/about");
  await page.getByRole("button", { name: ja("Show what’s new"), exact: true }).click();
  await visible(page.getByRole("dialog", { name: ja("New in Flowplan") }).locator("details[open] li"));
};
const signInPage = async (page, ctx) => {
  await page.goto(`${ctx.origin}/login`);
  await visible(page.locator(".login-ways:not([data-pending])"));
};
const setupRestore = async (page, ctx, tab) => {
  await page.goto(`${ctx.origin}/login`);
  await page.getByRole("button", { name: ja("Restore from a backup"), exact: true }).click();
  await visible(page.getByRole("tablist"));
  if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();
  await settle(page);
};
const setupRestoreSftp = async (page, ctx) => {
  await setupRestore(page, ctx, "SFTP");
  await page.getByText(ja("With a private key instead"), { exact: true }).click();
  await visible(page.locator("textarea[name=privateKey]"));
};

// "In der App öffnen" (modules/mobile/ui/open-in-app.tsx) shows only on an
// https page in a browser that used the app, which the snapshot server is
// not: its markup (the banner, or the notice of "always") is put into the
// workspace, after the banners or as the first child of .main.
const openInApp = async (page, ctx, { notice = false, first = false } = {}) => {
  await go(page, ctx, "#home");
  await visible(page.locator(".main"));
  const texts = {
    text: ja(notice ? "This page stays in the browser." : "You use the desktop app – open this page there?"),
    open: ja(notice ? "Stop opening automatically" : "Open in the app"),
    always: ja("Always open in the app"),
    close: ja("Close notice"),
  };
  await page.evaluate(
    ({ texts, notice, first }) => {
      const icon = (size) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" fill="currentColor" viewBox="0 0 256 256" aria-hidden="true"><path d="M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Z"></path></svg>`;
      const html =
        `<div class="instance-banner${notice ? "" : " tone-promo"}" role="note">${icon(16)}` +
        `<span class="instance-banner-text">${texts.text}</span>` +
        `<button type="button" class="instance-banner-link">${texts.open}</button>` +
        (notice ? "" : `<button type="button" class="instance-banner-link open-in-app-always">${texts.always}</button>`) +
        `<button type="button" class="instance-banner-close" aria-label="${texts.close}">${icon(14)}</button></div>`;
      const main = document.querySelector(".main");
      const box = document.createElement("div");
      box.className = "instance-banners open-in-app";
      box.innerHTML = html;
      const after = [...main.children].filter((el) => el.matches(".maintenance-banner, .instance-banners")).pop();
      if (first || !after) main.prepend(box);
      else after.after(box);
    },
    { texts, notice, first },
  );
  await visible(page.locator(".open-in-app .instance-banner"));
  await settle(page);
};
// Offline (Tailwind unit U4+, modules/offline/ui). Nothing is seeded on the
// server: the offline changes live in the browser's localStorage (the queue
// of modules/offline/ui/offline-queue.tsx), set before the app starts.
const offlineQueue = async (page, ctx, { failed = [], queue = [], conflicts = [] }) => {
  const userId = (await (await page.request.get(`${ctx.origin}/api/bootstrap`)).json()).user.id;
  const key = `flowplan-offline-queue:${userId}`;
  const at = FIXED_TIME.getTime() - 60_000;
  const entries = [
    [key, queue.map((c) => ({ at, ...c }))],
    [`${key}:failed`, failed.map((f) => ({ at, ...f, change: { at, ...f.change } }))],
    [`${key}:conflicts`, conflicts],
  ].filter(([, list]) => list.length);
  await page.addInitScript((list) => {
    for (const [k, v] of list) localStorage.setItem(k, JSON.stringify(v));
  }, entries);
};
const OFFLINE_PAGE = "00000000-0000-4000-8000-0000000f0001";
const offlinePage = (ctx, title) => ({ id: "snap-page", kind: "page", pageId: OFFLINE_PAGE, workspaceId: ctx.ids.workspaceId, spaceId: ctx.ids.spaceId, parentId: null, pageKind: "document", title, icon: "" });
// A page made offline that waits for the connection: its creation never
// reaches the server (aborted, as offline).
const offlinePending = async (page, ctx) => {
  await page.route("**/api/command", (route) => (route.request().postDataJSON()?.action === "page.create" ? route.abort("internetdisconnected") : route.fallback()));
  await offlineQueue(page, ctx, { queue: [offlinePage(ctx, "Unterwegs notiert")] });
  await go(page, ctx, `#page=${OFFLINE_PAGE}`);
  await visible(page.locator(".offline-page-note"));
  await visible(page.locator(".offline-mark-pending"));
};
// A page made offline that the server refused, and a picture of the
// document whose upload it refused.
const offlineFailed = async (page, ctx) => {
  await offlineQueue(page, ctx, { failed: [{ change: offlinePage(ctx, "Abgelehnte Notiz"), reason: "Kein Zugriff mehr auf den Bereich" }] });
  await go(page, ctx, `#page=${OFFLINE_PAGE}`);
  await visible(page.locator(".offline-page-note.failed"));
  await visible(page.locator(".offline-mark-failed"));
};
// The refusal is the state: its note is an alert (style-snapshot.mjs, unexpectedErrors).
const PAGE_REFUSED = {
  dialog: null,
  text: `${ja("This page could not be synced")}: Kein Zugriff mehr auf den Bereich ${ja("Its content stays on this device until you try again or discard it.")}${ja("Try again")}${ja("Copy text")}${ja("Discard")}`,
};
const uploadRefused = (name) => `${ja("“{0}” could not be uploaded", name)}: Datei zu groß${ja("Try again")}${ja("Save file")}${ja("Discard")}`;
const UPLOADS_REFUSED = { dialog: null, text: `${uploadRefused("Foto.jpg")}${uploadRefused("Skizze.jpg")}` };
const offlineFailedUpload = async (page, ctx) => {
  const upload = (n, name) => ({ change: { id: `snap-upload-${n}`, kind: "upload", pageId: ctx.ids.documentId, fileId: `00000000-0000-4000-8000-0000000f010${n}`, name, type: "image/jpeg", size: 2_400_000 }, reason: "Datei zu groß" });
  await offlineQueue(page, ctx, { failed: [upload(1, "Foto.jpg"), upload(2, "Skizze.jpg")] });
  await openDocument(page, ctx);
  await visible(page.locator(".offline-page-note.failed li").nth(1));
};
// A record changed offline and meanwhile on the server.
const offlineConflict = async (page, ctx) => {
  const change = { id: "snap-conflict", kind: "update", pageId: ctx.ids.side.databaseId, rowId: ctx.ids.side.rowId, version: 1, cells: { title: "Eintrag unterwegs" }, base: { title: "Eintrag" }, at: FIXED_TIME.getTime() - 60_000 };
  await offlineQueue(page, ctx, { conflicts: [{ change, current: { title: "Eintrag eins" }, fields: ["title"] }, { change: { ...change, id: "snap-conflict-2" }, current: null, fields: [] }] });
  await go(page, ctx, `#page=${ctx.ids.side.databaseId}`);
  await visible(page.getByRole("dialog", { name: ja("Conflict with offline changes") }).locator("table td"));
};
// Offline: the icon in the top bar, its explanation open.
const offlineIcon = async (page, ctx, open = true) => {
  await openDocument(page, ctx);
  await page.context().setOffline(true);
  const icon = page.locator(".topbar .offline-status-button");
  await visible(icon);
  if (open) {
    await icon.click();
    await visible(page.locator(".offline-status-note"));
  } else await icon.hover();
};
// The card offering offline use on this device (not answered yet). It asks
// people who went through the introduction (a getting-started list, here a
// hidden one in the bootstrap's answer, so the list itself stays away).
const offlineOffer = async (page, ctx) => {
  await page.addInitScript(() => localStorage.removeItem("flowplan-offline-offer"));
  await page.route(/\/api\/bootstrap\b/, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, gettingStarted: { hidden: true, goal: null, source: null, items: [], doneCount: 0 } } });
  });
  await go(page, ctx, "#home");
  await visible(page.getByRole("region", { name: ja("Work offline on this device too?") }));
};
// Settings → Offline & devices with the copy switched on: while the first
// copy is made (held at its second step, as tests/browser/offline-sync-status.spec.ts)
// or once it is made.
const offlineSettings = async (page, ctx, { hold = true, scroll = false } = {}) => {
  if (hold) await page.context().route("**/api/offline/changes**", () => new Promise(() => {}));
  await go(page, ctx, "#settings/devices");
  await page.getByRole("button", { name: ja("Make available offline on this device") }).click();
  const status = page.getByTestId("offline-sync");
  if (hold) {
    await visible(page.getByTestId("offline-wait"));
    await page.waitForFunction(() => /\d+\D+\d+/.test(document.querySelector('[data-testid="offline-sync"]')?.textContent || ""), null, { timeout: 60_000 });
  } else await visible(page.getByTestId("offline-updated"), 180_000);
  await visible(page.getByTestId("offline-spaces"));
  if (scroll) {
    await status.evaluate((el) => {
      let pane = el.parentElement;
      while (pane && !(pane.scrollHeight > pane.clientHeight && /auto|scroll/.test(getComputedStyle(pane).overflowY))) pane = pane.parentElement;
      (pane || document.scrollingElement).scrollBy(0, el.getBoundingClientRect().top + 150);
    });
    await visible(page.getByTestId("offline-sync-float"));
  }
};

// Contacts (Tailwind unit U4+; seedContacts). The last sync's time comes
// from the server (the menu's hint, the administration): answered as fixed.
const fixedSyncTimes = (page) =>
  page.route(/\/api\/(contacts\?|admin\/directory)/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.text()).replace(/"(at|lastSync(?:At)?)":\s*\d{12,13}/g, (_, key) => `"${key}":${FIXED_TIME.getTime() - 3600_000}`);
    await route.fulfill({ response, body });
  });
const contactCard = async (page, ctx) => {
  await fixedSyncTimes(page);
  await go(page, ctx, `#page=${ctx.ids.contactsId}&row=${ctx.ids.aliceId}`);
  await visible(page.getByRole("region", { name: ja("Contact card") }));
};
const contactsMenu = async (page, ctx) => {
  await fixedSyncTimes(page);
  await go(page, ctx, `#page=${ctx.ids.contactsId}`);
  await page.getByRole("button", { name: ja("Contacts"), exact: true }).click();
  await visible(page.getByRole("menu"));
  await visible(page.getByRole("menuitem", { name: new RegExp(`^${ja("Sync now")}`) }));
};
// The import dialog with the unit "Vertrieb" chosen: Alice is gone, Bob imported, Eva not.
const ldapImport = async (page, ctx) => {
  await contactsMenu(page, ctx);
  await page.getByRole("menuitem", { name: new RegExp(`^${ja("Import from LDAP …")}`) }).click();
  const dialog = page.getByRole("dialog", { name: ja("Import contacts from LDAP") });
  await dialog.getByRole("button", { name: "Vertrieb", exact: true }).click();
  await visible(dialog.getByText("Eva Engel"));
  await visible(dialog.getByText("Bob Brandt"));
  return dialog;
};
const ldapImportMapping = async (page, ctx) => {
  const dialog = await ldapImport(page, ctx);
  await dialog.getByText(ja("Attribute mapping")).click();
  await visible(dialog.locator("details[open] input").first());
  return dialog;
};
// CardDAV on a device that cannot install the profile: the link as QR code
// (a fixed link: the server's carries a new token and its port each time).
const cardDavLink = async (page, ctx) => {
  await page.route("**/api/contacts", (route) =>
    route.request().method() === "POST" && route.request().postDataJSON()?.action === "carddav.profile" ? route.fulfill({ json: { url: "https://flowplan.example.test/api/contacts/profile/snapshot" } }) : route.fallback(),
  );
  await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36" }));
  await contactsMenu(page, ctx);
  await page.getByRole("menuitem", { name: ja("Subscribe as address book (CardDAV) …") }).click();
  const dialog = page.getByRole("dialog", { name: ja("Subscribe as address book") });
  await dialog.getByRole("button", { name: ja("Set up on iPhone, iPad or Mac") }).click();
  await visible(dialog.getByRole("img"));
};
// Administration → sign-in: "Contacts from LDAP".
const contactsLdapAdmin = async (page, ctx) => {
  await fixedSyncTimes(page);
  await go(page, ctx, "#settings/instance/signin");
  const show = page.getByRole("button", { name: ja("Show anyway") });
  if (await show.count()) await show.first().click();
  await visible(page.getByRole("button", { name: ja("Test connection") }));
};
// PDF (Tailwind unit U4+; seedPdf): the viewer and the side panel of
// Planer.pdf, three pages with links and an outline.
const PLANER = "Planer.pdf";
// Every page in `root` drawn (as pdfDrawn) with its ink layer, and page 1's
// four links placed. ViewerPage draws a page once it has come into view, so
// the pages are scrolled through first (pdfPagesDrawn): whether a page below
// was drawn would otherwise depend on timing.
const pdfReady = (root) => {
  const canvases = [...document.querySelectorAll(`${root} canvas.pdf-page`)];
  if (!canvases.length || canvases.some((canvas) => !canvas.parentElement.querySelector(".ink-layer"))) return false;
  const drawn = canvases.every((canvas) => {
    if (!canvas.width || !canvas.height) return false;
    const pixels = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) return true;
    return false;
  });
  return drawn && document.querySelectorAll(`${root} .pdf-page-wrap[data-page="1"] .pdf-link`).length === 4;
};
const pdfPagesDrawn = async (page, root) => {
  await visible(page.locator(`${root} .pdf-viewer-sheets`));
  const sheets = page.locator(`${root} .pdf-page-wrap`);
  const count = await sheets.count();
  for (let i = 0; i < count; i++) {
    await sheets.nth(i).scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }
  await reached(page, "PDF pages and links", pdfReady, root);
  await page.evaluate((root) => document.querySelector(`${root} .pdf-viewer-sheets`).parentElement.scrollTo({ top: 0, behavior: "instant" }), root);
};
const openPlaner = async (page, ctx) => {
  await openDocument(page, ctx, ctx.ids.pdfPageId);
  const card = page.getByRole("button", { name: ja("Open PDF “{0}”", PLANER) });
  await visible(card);
  await card.first().click();
  await visible(page.getByRole("dialog", { name: PLANER }));
  await pdfPagesDrawn(page, ".pdf-viewer");
  await page.mouse.move(0, 0);
  await settle(page);
};
const planerContents = async (page, ctx) => {
  await openPlaner(page, ctx);
  await page.getByRole("button", { name: ja("Contents") }).click();
  await visible(page.getByRole("navigation", { name: ja("Contents") }));
  await page.mouse.move(0, 0);
};
const planerAnnotating = async (page, ctx) => {
  await openPlaner(page, ctx);
  await page.getByRole("button", { name: ja("Annotate") }).click();
  await visible(page.getByRole("button", { name: ja("Versions") }));
  await page.mouse.move(0, 0);
};
// The panel beside the PDF's document, as "Open in side panel" opens it;
// annotating, the pen in hand, once the ink is loaded.
const openPlanerPanel = async (page, ctx) => {
  await openDocument(page, ctx, ctx.ids.pdfPageId);
  await page.evaluate(({ src, title }) => window.dispatchEvent(new CustomEvent("flowplan:pdf-panel", { detail: { src, title } })), { src: ctx.ids.pdfUrl, title: PLANER });
  await visible(page.getByRole("group", { name: ja("Side panel mode") }).getByRole("button", { name: ja("Annotate"), pressed: true }));
  await pdfPagesDrawn(page, ".pdf-panel");
  await page.mouse.move(0, 0);
  await settle(page);
};
const panelMode = (page, name) => page.getByRole("group", { name: ja("Side panel mode") }).getByRole("button", { name: ja(name) });
const planerPanelContents = async (page, ctx) => {
  await openPlanerPanel(page, ctx);
  await panelMode(page, "Annotate").click();
  await panelMode(page, "Contents").click();
  await visible(page.getByRole("navigation", { name: ja("Contents") }));
  await page.mouse.move(0, 0);
};
const planerPanelClip = async (page, ctx) => {
  await openPlanerPanel(page, ctx);
  await panelMode(page, "Region").click();
  await visible(page.getByText(ja("Draw around a region of a page – or drag across it for a rectangle.")));
  await page.mouse.move(0, 0);
};

// The AI (Tailwind unit U4+; seedAi).
const aiOn = async (command, ids) => {
  await command({ action: "admin.ai", settings: { enabled: true, provider: { kind: "openai", baseUrl: ids.aiBase, model: "gpt-4.1-mini", embeddingModel: "" }, features: { actions: true } } });
  await command({ action: "ai.settings", enabled: true });
};
const aiOff = async (command) => {
  await command({ action: "admin.aiQuotas", rules: [] });
  await command({ action: "admin.ai", settings: { enabled: false } });
};
// "Ask AI" opened from the navigation (on a phone the drawer first) over the relaunch plan.
const openAsk = async (page, ctx, phone = false, id = ctx.ids.aiPlanDocId) => {
  await openDocument(page, ctx, id);
  if (phone) await page.locator(".mobile-tab-bar").getByRole("button", { name: ja("Open navigation"), exact: true }).click();
  await page.locator(".main-nav").getByRole("button", { name: ja("Ask AI") }).click();
  const panel = page.getByRole("complementary", { name: ja("Ask AI") });
  await visible(panel);
  return panel;
};
const askEmpty = async (page, ctx, phone = false) => {
  const panel = await openAsk(page, ctx, phone);
  await visible(panel.getByRole("list", { name: ja("Suggestions") }));
  if (phone) await panel.getByLabel(ja("Your question")).blur();
  return panel;
};
// A question and its finished answer (sources, citations, Markdown).
const askAnswer = async (page, ctx, phone = false) => {
  const panel = await openAsk(page, ctx, phone);
  const field = panel.getByLabel(ja("Your question"));
  await field.fill("Wann startet der Relaunch?");
  await field.press("Enter");
  const answer = panel.locator(".ai-ask-answer").last();
  await visible(answer.locator(".ai-ask-sources"));
  await page.waitForFunction(() => {
    const a = [...document.querySelectorAll(".ai-ask-answer")].pop();
    return a && !a.classList.contains("streaming") && a.textContent.includes("Web-Team");
  }, null, { timeout: 30_000 });
  if (phone) await field.blur();
  await settle(page);
  return panel;
};
const askPlan = async (page, ctx, phone = false) => {
  const panel = await openAsk(page, ctx, phone, ctx.ids.aiOverviewId);
  const field = panel.getByLabel(ja("Your question"));
  await field.fill("Lege eine Seite Gamma an, verlinke sie in der Projektübersicht und verschiebe Meeting Oktober ins Archiv.");
  await field.press("Enter");
  const card = panel.getByRole("region", { name: ja("The AI’s plan") });
  await visible(card.locator(".ai-plan-step").nth(3), 30_000);
  if (phone) await field.blur();
  await settle(page);
  return card;
};
// The writing assistant (⌃J in the document) – with an answer in its preview.
const openWriter = async (page, ctx) => {
  await openDocument(page, ctx, ctx.ids.aiWriterId);
  await docText(page).click();
  await page.keyboard.press("Control+j");
  const writer = page.getByRole("dialog", { name: ja("AI writing assistant") });
  await visible(writer);
  return writer;
};
const writerPreview = async (page, ctx) => {
  const writer = await openWriter(page, ctx);
  await writer.getByRole("textbox").first().fill("Schreibe eine Dokumentation von 42CrMo4");
  await page.keyboard.press("Enter");
  await visible(writer.locator(".ai-preview").getByText("Bis Freitag", { exact: false }));
  await page.waitForFunction(() => !document.querySelector(".ai-preview.streaming"), null, { timeout: 30_000 });
  await settle(page);
  return writer;
};
const aiPageMenu = async (page, ctx, id, item) => {
  await openDocument(page, ctx, id);
  await page.getByRole("button", { name: ja("Page actions") }).first().click();
  await page.getByRole("menuitem", { name: item }).click();
};
const titleSuggest = async (page, ctx) => {
  await aiPageMenu(page, ctx, ctx.ids.aiTitleId, ja("Suggest a title with AI"));
  const popover = page.getByRole("dialog", { name: ja("Suggest a title with AI") });
  await visible(popover.getByRole("group", { name: ja("Suggestions") }).getByRole("button").nth(2));
};
const pageSummary = async (page, ctx) => {
  await aiPageMenu(page, ctx, ctx.ids.aiWriterId, ja("Summarise with AI"));
  const panel = page.getByRole("complementary", { name: ja("AI summary") });
  await visible(panel.locator(".ai-preview").getByText("Bis Freitag", { exact: false }));
  await page.waitForFunction(() => !document.querySelector(".ai-preview.streaming"), null, { timeout: 30_000 });
};
const databaseSummary = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.aiDatabaseId}`);
  await visible(page.locator(".data-table"));
  await page.getByRole("button", { name: ja("Summarise with AI") }).first().click();
  await visible(page.getByRole("dialog").locator(".ai-preview").getByText("Bis Freitag", { exact: false }));
  await page.waitForFunction(() => !document.querySelector(".ai-preview.streaming"), null, { timeout: 30_000 });
};
const aiFieldEditor = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.aiDatabaseId}`);
  await visible(page.locator(".data-table"));
  await page.locator(".data-table th").getByRole("button", { name: "Kurzfassung" }).first().click();
  await visible(page.getByRole("dialog", { name: ja("Edit property") }).locator(".ai-field-editor"));
};
const aiRecord = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.aiDatabaseId}&row=${ctx.ids.aiRowId}`);
  await visible(page.locator(".ai-cell-control"));
};

// Meetings (Tailwind unit U4+; seedMeetings). The block's status, the
// workspace's settings, the day's events and an answer to a question come
// from routes; `status` and `settings` change them per state.
const MEETING_DONE = {
  id: MEETING_ID,
  status: "done",
  error: null,
  durationMs: 2481000,
  sessions: [{ n: 1, offsetMs: 0, durationMs: 2481000, state: "done", by: "someone", byName: "Ada" }],
  audio: [{ session: 1, track: "mixed", url: `/api/meetings/${MEETING_ID}/audio/1-mixed` }],
  audioUntil: null,
  summarizedAt: FIXED_TIME.getTime(),
  consentRequired: false,
  transcription: true,
};
const MEETING_NEW = { ...MEETING_DONE, status: "new", durationMs: 0, sessions: [], audio: [], summarizedAt: null };
const MEETING_QUOTA = { minutes: 60, usedSeconds: 1080, leftSeconds: 2520, recordingMaxSeconds: 7200, live: false, admin: true, resetAt: "2026-11-01T00:00:00.000Z" };
const meetingRoutes = async (page, { status = {}, settings = {} } = {}) => {
  const answer = { ...MEETING_DONE, ...status };
  await page.route(`**/api/meetings/${MEETING_ID}`, (r) => r.fulfill({ json: answer }));
  await page.route("**/api/meetings/settings?*", (r) =>
    r.fulfill({ json: { consentRequired: false, consentText: "", defaultConsentText: "Diese Besprechung wird aufgezeichnet.", transcription: true, glossary: ["Mayr"], ...settings } }),
  );
  await page.route("**/api/meetings/events?*", (r) =>
    r.fulfill({
      json: {
        events: [
          { title: "Wochentermin Produkt", start: `${MEETING_DATE}T09:00:00`, end: `${MEETING_DATE}T10:00:00`, timed: true, source: "Team-Kalender", pageId: "p1", rowId: "r1", calendar: true },
          { title: "Kundentermin", start: `${MEETING_DATE}T14:30:00`, end: `${MEETING_DATE}T15:00:00`, timed: true, source: "Kalender", uid: "u1", calendar: true },
          { title: "Jour fixe", start: MEETING_DATE, timed: false, source: "Kalender", uid: "u2", calendar: true },
          { title: `${MEETING_DATE} 08:23 — OK (Flowplan)`, start: `${MEETING_DATE}T08:23:00`, timed: true, source: "Sync-Log", pageId: "p2", rowId: "r2", calendar: false },
        ],
      },
    }),
  );
  await page.route(`**/api/meetings/${MEETING_ID}/ask`, (r) =>
    r.fulfill({ contentType: "text/plain; charset=utf-8", headers: { "X-Flowplan-Segments": Buffer.from(JSON.stringify(["s2"])).toString("base64") }, body: "Das Budget ist **freigegeben** [S1]." }),
  );
};
const meetingBlock = (page) => page.locator(".meeting-block").first();
// The meeting's document, its block drawn and its status line there.
const openMeeting = async (page, ctx, options = {}, ready = ".meeting-status-done") => {
  await meetingRoutes(page, options);
  await go(page, ctx, `#page=${ctx.ids.meetingDocId}`);
  await visible(meetingBlock(page).locator(ready));
  await settle(page);
  return meetingBlock(page);
};
const meetingTab = async (page, ctx, tab, options) => {
  const block = await openMeeting(page, ctx, options);
  await block.getByRole("tab", { name: ja(tab), exact: true }).click();
  return block;
};
// The transcript open for editing, find and replace with a word.
const meetingFind = async (page, ctx) => {
  const block = await meetingTab(page, ctx, "Transcript");
  await block.getByRole("button", { name: ja("Edit transcript") }).click();
  await block.getByRole("button", { name: ja("Find and replace") }).click();
  await block.getByRole("textbox", { name: ja("Find"), exact: true }).fill("Budget");
  await block.getByRole("textbox", { name: ja("Replace with") }).fill("Etat");
  await page.mouse.move(0, 0);
  await settle(page);
};
const meetingMenu = async (page, ctx, item) => {
  const block = await openMeeting(page, ctx);
  await block.getByRole("button", { name: ja("Meeting settings") }).click();
  const menu = page.getByRole("menu").last();
  await visible(menu);
  if (item) {
    await menu.getByRole("menuitem", { name: new RegExp(`^${ja(item)}`) }).first().click();
    await settle(page);
  }
  await page.mouse.move(0, 0);
};
const meetingAttendees = async (page, ctx, query) => {
  const block = await openMeeting(page, ctx);
  await block.getByRole("button", { name: ja("Add attendees") }).click();
  const picker = page.getByRole("dialog", { name: ja("Add attendees") });
  await visible(picker.getByRole("combobox"));
  if (query) await picker.getByRole("combobox").fill(query);
  await page.mouse.move(0, 0);
  await settle(page);
};
const meetingEvents = async (page, ctx) => {
  const block = await openMeeting(page, ctx);
  await block.getByRole("button", { name: ja("Choose an event from the calendar") }).click();
  const picker = page.getByRole("dialog", { name: ja("Choose an event") });
  await visible(picker.getByRole("option", { name: /Kundentermin/ }));
  await picker.getByRole("button", { name: new RegExp(ja("Other entries of this day")) }).click();
  await visible(picker.getByRole("option", { name: /OK \(Flowplan\)/ }));
  await page.mouse.move(0, 0);
  await settle(page);
};
// The failure as the app shows it: the server's message in Japanese
// (serverMessage), then its one action.
const MEETING_FAILED_ALERT = `文字起こしサービスに接続できません。 ${ja("Process again")}`;
const MEETING_START = () => `button:has-text("${ja("Start recording")}")`;
// The shared page of the meeting document (a public link, signed out).
const meetingShared = async (page, ctx) => {
  await page.goto(`${ctx.origin}/share/${ctx.ids.meetingShareToken}`);
  await visible(page.locator(".meeting-block"));
  await settle(page);
};

// ---- the states ----

// Comments (unit U4+): the document with text comments, its margin, panel,
// popover and the page comments beside it. Found by the comments' classes,
// which the browser specs use too.
const openComments = async (page, ctx, hash = "") => {
  await go(page, ctx, `#page=${ctx.ids.comments.documentId}${hash}`);
  await visible(docText(page));
  await visible(page.locator(`[data-comment-thread="${ctx.ids.comments.first}"]`));
};
const marginCards = async (page, ctx) => {
  await openComments(page, ctx);
  await visible(page.locator(".comment-margin-card[data-placed]"));
  await settle(page);
};
const marginOpen = async (page, ctx) => {
  await marginCards(page, ctx);
  await page.locator(`.comment-margin-card[data-margin-card="${ctx.ids.comments.first}"] button`).first().click();
  await visible(page.locator(".comment-margin-card.active .inline-comment-message"));
  await settle(page);
};
// Selects a word of the document, as a person does before commenting.
const selectWord = async (page, word) => {
  await page.locator(".page-content .ProseMirror").first().evaluate((el, word) => {
    const editor = el.editor;
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (at >= 0 || !node.isText) return;
      const i = node.text.indexOf(word);
      if (i >= 0) at = pos + i;
    });
    editor.commands.focus();
    editor.commands.setTextSelection({ from: at, to: at + word.length });
  }, word);
};
const newComment = async (page, ctx, form) => {
  await openComments(page, ctx);
  await selectWord(page, "Delta");
  await page.locator(".page-content .ProseMirror").first().evaluate((el) => el.dispatchEvent(new CustomEvent("comment-create")));
  await visible(page.locator(form));
  await settle(page);
};
const commentsPanel = async (page, ctx) => {
  await openComments(page, ctx);
  await page.locator(".inline-comment-tools > .button").click();
  await visible(page.locator(".inline-comment-panel .inline-thread-link"));
  await settle(page);
};
const commentPopover = async (page, ctx) => {
  await openComments(page, ctx);
  await page.locator(`[data-comment-thread="${ctx.ids.comments.first}"]`).first().click();
  await visible(page.locator(".comment-popover .inline-comment-message"));
  await settle(page);
};
const commentHub = async (page, ctx) => {
  await openComments(page, ctx);
  await page.locator(".comments-button").first().click();
  await visible(page.locator(".comment-hub .comment-text"));
  await settle(page);
};
// ---- the editor's own parts (Tailwind unit U4+, modules/editor-kit/ui) ----

// The block extension list of the blocks page, answered here: one plugin
// whose block shows a small page of its own (KNOWN_PLUGIN of seedEditorKit).
const editorKitPlugins = async (page, ctx) => {
  await page.route("**/api/plugins?*", (route) =>
    route.fulfill({
      json: {
        plugins: [
          {
            id: KNOWN_PLUGIN,
            name: "Karten",
            version: "1.0.0",
            blocks: [{ type: "karte", label: "Karte", icon: "🗺", description: "", entry: `${ctx.origin}/snapshot-plugin/karte.html` }],
            permissions: [],
            size: { height: 120, maxHeight: 400 },
            settings: {},
          },
        ],
      },
    }),
  );
  await page.route("**/snapshot-plugin/**", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Karte</title><p>Karte</p>" }));
};
// The blocks page once every block has drawn itself: the diagram, both
// metrics (the second one's number), both workflow buttons, both extensions.
const openBlocks = async (page, ctx) => {
  await editorKitPlugins(page, ctx);
  await openDocument(page, ctx, ctx.ids.blocksId);
  const doc = docText(page);
  await visible(doc.locator(".flow-diagram svg"));
  await visible(doc.getByRole("combobox", { name: ja("Database") }));
  await page.waitForFunction(
    () => {
      const states = [...document.querySelectorAll(".ProseMirror .workflow-button-block")].map((e) => e.getAttribute("data-state"));
      const numbers = [...document.querySelectorAll(".ProseMirror .metric-value")].map((e) => e.textContent || "");
      return states.length === 2 && states.every((s) => s === "config" || s === "ready") && numbers.length === 2 && numbers.every((t) => t !== "…");
    },
    null,
    { timeout: 30_000 },
  );
  await visible(doc.locator('iframe[title="Karten: Karte"]'));
  return doc;
};
// The diagram's text open below it.
const openFlowText = async (page, ctx) => {
  const doc = await openBlocks(page, ctx);
  await doc.getByRole("button", { name: ja("Edit flows") }).click();
  await visible(doc.getByRole("textbox", { name: ja("Flows – one line per flow") }));
  return doc;
};
// The second metric's settings, opened with its gear.
const openMetricSettings = async (page, ctx) => {
  const doc = await openBlocks(page, ctx);
  await doc.getByRole("button", { name: ja("Configure metric") }).nth(1).click();
  await visible(doc.getByRole("combobox", { name: ja("Calculation") }));
  return doc;
};
// The "/" menu from the toolbar button, its second level and an empty search.
const openSlashMenu = async (page, ctx) => {
  await openDocument(page, ctx);
  await page.getByRole("button", { name: ja("Add block"), exact: true }).first().click();
  const menu = page.getByRole("dialog", { name: ja("Add block") });
  await visible(menu.getByRole("option").first());
  return menu;
};
const openSlashKinds = async (page, ctx) => {
  const menu = await openSlashMenu(page, ctx);
  await menu.locator('[role="option"][aria-haspopup="listbox"]').first().click();
  await visible(menu.getByRole("button", { name: ja("Back to all blocks") }));
  return menu;
};
// The marketplace's publish dialog for the seeded workflow.
const openPublish = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.workflowId}`);
  await page.getByRole("button", { name: ja("Publish to the marketplace …") }).first().click();
  const dialog = page.getByRole("dialog", { name: ja("Publish to the marketplace") });
  await visible(dialog.getByRole("textbox", { name: ja("Title (English)") }));
  return dialog;
};
const PIXEL_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
const publishWithPictures = async (page, ctx) => {
  const dialog = await openPublish(page, ctx);
  const input = dialog.locator('input[type="file"]');
  await input.setInputFiles({ name: "eins.png", mimeType: "image/png", buffer: PIXEL_PNG });
  await visible(dialog.getByRole("img", { name: ja("Preview picture {0}", 1) }));
  await input.setInputFiles({ name: "zwei.png", mimeType: "image/png", buffer: PIXEL_PNG });
  await visible(dialog.getByRole("img", { name: ja("Preview picture {0}", 2) }));
};
// The import dialog for a template file, its check answered here (as
// tests/browser/marketplace-import-workspaces.spec.ts).
const IMPORT_BASE = { tags: [], language: "de", minVersion: "0.9.4", license: "CC-BY-4.0", author: "Kim", url: null, size: 100 };
const IMPORTS = {
  workflow: {
    ...IMPORT_BASE,
    kind: "workflow",
    title: "Wochenbericht",
    summary: { de: "Sammelt jeden Freitag die erledigten Aufgaben.", en: "Collects the finished tasks every Friday." },
    previews: [`data:image/png;base64,${PIXEL_PNG.toString("base64")}`, `data:image/png;base64,${PIXEL_PNG.toString("base64")}`],
    creates: {
      name: "Wochenbericht",
      workflow: {
        nodes: [
          { type: "trigger.schedule", label: "Freitags", name: ["Zeitplan", "Schedule"] },
          { type: "ai.summarize", label: "Zusammenfassen", name: ["KI-Zusammenfassung", "AI summary"] },
          { type: "email.send", label: "Verschicken", name: null },
        ],
        hosts: ["api.example.com"],
        ai: true,
        email: true,
        chat: true,
        webhook: true,
        references: 2,
        gaps: ["Empfänger"],
      },
    },
  },
  appearance: { ...IMPORT_BASE, kind: "appearance", title: "Sepia", summary: { de: "", en: "" }, previews: [], creates: { name: "Sepia", accent: "#be123c", fonts: ["Lora", "Fira Code"] } },
  "link-rules": {
    ...IMPORT_BASE,
    kind: "link-rules",
    title: "Tickets",
    summary: { de: "", en: "" },
    previews: [],
    creates: { name: "Tickets", rules: [{ name: "Jira", pattern: "PROJ-(\\d+)", template: "https://jira.example.com/browse/PROJ-$1" }, { name: "", pattern: "#(\\d+)", template: "https://github.com/acme/web/issues/$1" }] },
  },
  document: { ...IMPORT_BASE, kind: "document", title: "Besprechungsnotiz", summary: { de: "", en: "" }, previews: [], creates: { name: "Besprechungsnotiz", files: 2 } },
};
const openImport = async (page, ctx, preview) => {
  await page.route("**/api/marketplace/import", (route) =>
    preview ? route.fulfill({ json: preview }) : route.fulfill({ status: 400, json: { error: "Snapshot: Vorlage ungültig." } }),
  );
  await go(page, ctx, "#settings/data");
  await page.getByLabel(ja("Import template from file …")).setInputFiles({ name: "vorlage.flowplan-template", mimeType: "application/zip", buffer: Buffer.from("PK") });
  const dialog = page.getByRole("dialog", { name: ja("Take over template") });
  if (preview) await visible(dialog.getByRole("heading", { name: preview.title }));
  else await visible(dialog.getByRole("alert"));
  return dialog;
};

// Formulas (unit U4+, modules/math/ui): the editor of an existing formula
// in its popover at the formula (on a phone the dialog), a new inline
// formula's dialog from the text menu; with results, an error and empty.
// Nothing is saved: the state ends with the editor open.
const mathDialog = (page) => page.getByRole("dialog", { name: ja("Inline formula") });
const mathEditor = async (page, ctx, formula = ".math-inline") => {
  await openDocument(page, ctx, ctx.ids.diagramsId);
  await visible(docText(page).locator(`${formula} .katex`));
  await docText(page).locator(formula).first().click();
  const name = formula === ".math-inline" ? ja("Inline formula") : ja("Math formula");
  const editor = page.getByRole("dialog", { name });
  await visible(editor.locator(".math-preview .katex"));
  await settle(page);
  return editor;
};
const mathPopover = async (page, ctx, formula) => {
  const editor = await mathEditor(page, ctx, formula);
  await visible(page.locator(".math-popover[data-side]"));
  return editor;
};
const mathType = async (page, editor, latex) => {
  await editor.getByRole("textbox", { name: ja("LaTeX formula") }).fill(latex);
  await settle(page);
};
const mathResults = async (page, editor) => {
  await mathType(page, editor, String.raw`\frac{1}{2}+\frac{1}{3}`);
  await visible(editor.getByRole("group", { name: ja("Calculate") }).getByRole("button"));
  await settle(page);
};
const mathNew = async (page, ctx) => {
  await openDocument(page, ctx, ctx.ids.diagramsId);
  // The word "Energie" at the paragraph's start (its middle is the formula).
  await docText(page).locator("p", { hasText: "Energie" }).first().dblclick({ position: { x: 12, y: 8 } });
  await page.getByRole("button", { name: ja("Inline formula"), exact: true }).last().click();
  const dialog = mathDialog(page);
  await visible(dialog.locator(".math-preview .katex"));
  // The text menu goes once the formula took the selection – now and then after the dialog showed.
  await page.locator(".text-menu").waitFor({ state: "detached", timeout: 10_000 });
  await settle(page);
  return dialog;
};
// Saved templates (unit U4+): "My templates" of the template gallery, found
// by their Japanese labels (ja) as the forms' states.
const savedTemplates = async (page, ctx) => {
  await go(page, ctx, "#home");
  // On a phone the tools sit in the drawer's "More" sheet.
  if (page.viewportSize().width < 768) {
    await page.locator(".mobile-tab-bar").getByRole("button", { name: ja("Open navigation"), exact: true }).click();
    await page.locator("aside.sidebar .sidebar-more").click();
    await page.locator(".sidebar-more-sheet").getByRole("button", { name: ja("Templates") }).click();
  } else await page.locator(".sidebar-tools").getByRole("button", { name: ja("Templates") }).click();
  const dialog = page.getByRole("dialog", { name: ja("Templates") });
  await dialog.getByRole("button", { name: ja("My templates"), exact: true }).click();
  await visible(dialog.locator(".saved-template-row"));
  await settle(page);
  return dialog;
};
const savedTemplateEdit = async (page, ctx) => {
  const dialog = await savedTemplates(page, ctx);
  await dialog.locator(".saved-template-row", { hasText: "Wochenplan" }).getByRole("button", { name: ja("Edit {0}", "Wochenplan") }).click();
  const edit = page.getByRole("dialog", { name: ja("Edit template") });
  await visible(edit.getByRole("button", { name: ja("Edit content") }));
  await settle(page);
  return edit;
};
const savedTemplatesTrash = async (page, ctx) => {
  const dialog = await savedTemplates(page, ctx);
  await dialog.getByRole("checkbox", { name: ja("Template trash (") }).check();
  await visible(dialog.getByRole("button", { name: ja("Empty template trash") }));
  await settle(page);
};
const templateDraft = async (page, ctx) => {
  await openDocument(page, ctx, ctx.ids.templates.draftId);
  await visible(page.locator(".template-draft-bar"));
  await settle(page);
};
const placeholderMenu = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.databaseId}&row=${ctx.ids.rowId}`);
  await page.locator(".placeholder-menu-button").first().click();
  await visible(page.getByRole("menu"));
  await settle(page);
};
// Flashcards: the screen #study and the statistics (unit U4+,
// modules/study/ui/screen.tsx, stats.tsx). studyDecksSeed (the first study
// state's prepare) makes two decks: one with ratings over the last five days
// (streak, heatmap, forecast, states) and new cards, one without cards (done,
// zero counts); studyDecksPurge (the last study state's prepare) deletes both
// for good, so the states after them see the seed as before. The forecast's
// bars differ between two runs of one build: FSRS's fuzz is seeded with the
// cards' ids (new each run); compare the statistics without them.
const STUDY = { decks: [] };
const studyDecksSeed = async (command, ids, { api }) => {
  const where = { workspaceId: ids.workspaceId, spaceId: ids.spaceId };
  const deck = async (title) => {
    const { id } = await command({ action: "page.create", ...where, title, kind: "database", databaseKind: "empty" });
    STUDY.decks.push(id);
    const { database } = await (await api.get(`/api/pages/${id}`)).json();
    await command({
      action: "database.update",
      pageId: id,
      version: database.version,
      fields: [
        { id: "title", name: "Wort", type: "text" },
        { id: "answer", name: "Übersetzung", type: "text" },
      ],
      views: [{ id: "study", name: "Lernen", type: "study", filters: [], sorts: [], default: true }],
    });
    await command({ action: "study.settings", pageId: id, settings: { version: 1, front: { field: "title" }, back: { field: "answer" } } });
    return id;
  };
  const spanish = await deck("Spanisch");
  // An emoji icon: the deck name's rule also clipped its span.
  await command({ action: "page.update", pageId: spanish, patch: { icon: "🇪🇸" } });
  await deck("Leerer Stapel");
  // Fixed ids of the records and the ratings: FSRS seeds a card's fuzz with
  // its record's id (modules/study/fsrs, fsrsCardId), so random ids gave
  // other due days – another "Cards due per day" chart – on every run.
  const rows = [];
  for (const [n, [title, answer]] of [["hola", "hallo"], ["perro", "Hund"], ["gato", "Katze"], ["casa", "Haus"], ["libro", "Buch"], ["agua", "Wasser"]].entries())
    rows.push((await command({ action: "row.create", pageId: spanish, rowId: `00000000-0000-4000-8000-0000005700${String(n).padStart(2, "0")}`, cells: { title, answer } })).id);
  const day = 86_400_000;
  const reviews = [];
  for (let d = 4; d >= 0; d--)
    for (const [i, rowId] of rows.slice(0, 4).entries())
      if ((i + d) % 3 !== 0)
        reviews.push({ pageId: spanish, rowId, sub: "", rating: (i + d) % 4 === 0 ? 1 : 3, id: `00000000-0000-4000-8000-0000005701${d}${i}`, zone: "Europe/Berlin", reviewedAt: Date.now() - d * day - i * 1000 });
  await command({ action: "study.reviews", reviews });
};
const studyDecksPurge = async (command, ids, admin) => {
  // Each deck on its own: one that fails leaves the others purged, and stays
  // listed; the state then fails with every error.
  const errors = [];
  for (const pageId of STUDY.decks.slice()) {
    try {
      await command({ action: "page.delete", pageId });
      await command({ action: "page.purge", pageId });
      // The person's ratings and learning state too (the journal and the streak read them).
      inDatabase(admin, (db) => {
        for (const table of ["review_log", "card_events", "card_states", "study_cards", "study_dirty", "study_prefs"]) db.prepare(`DELETE FROM ${table} WHERE page_id=?`).run(pageId);
      });
      STUDY.decks.splice(STUDY.decks.indexOf(pageId), 1);
    } catch (e) {
      errors.push(`${String(pageId)}: ${e?.message || e}`);
    }
  }
  if (errors.length) throw new Error(`study decks not purged: ${errors.join(" | ")}`);
};
const studyScreen = async (page, ctx) => {
  await go(page, ctx, "#study");
  await visible(page.locator(".study-deck-list li"));
  await visible(page.getByRole("img", { name: ja("Cards due per day") }));
  await visible(page.locator(".study-heatmap"));
  await settle(page);
};
const studyDeckStats = async (page, ctx) => {
  await go(page, ctx, `#page=${String(STUDY.decks[0])}`);
  await page.getByRole("button", { name: ja("Statistics"), exact: true }).click();
  await visible(page.locator(".study-stats-model"));
  await settle(page);
};
// Flashcards: the focus mode and the public study page (unit U4+, part 2:
// modules/study/ui/focus-core.tsx, card-parts.tsx, card-menu.tsx, speak.tsx,
// scratchpad.tsx, public-study.tsx, public-practice.tsx). studyFocusSeed
// (the first focus state's prepare) makes one deck per card type, two decks
// rated to their end (desktop, phone) and a published deck; studyFocusPurge
// (the last state's prepare) deletes them for good. The wait screen is left
// out: its time comes from the server's clock, not the page's fixed one.
const FOCUS = { decks: [], ids: {}, token: "" };
const studyFocusSeed = async (command, ids, { api }) => {
  const where = { workspaceId: ids.workspaceId, spaceId: ids.spaceId };
  const deck = async (key, title, settings, rows, { document } = {}) => {
    const { id } = await command({ action: "page.create", ...where, title, kind: "database", databaseKind: "empty" });
    FOCUS.decks.push(id);
    FOCUS.ids[key] = id;
    const { database } = await (await api.get(`/api/pages/${id}`)).json();
    await command({
      action: "database.update",
      pageId: id,
      version: database.version,
      fields: [
        { id: "title", name: "Wort", type: "text" },
        { id: "answer", name: "Übersetzung", type: "text" },
        { id: "hint", name: "Hinweis", type: "text" },
        { id: "extra", name: "Beispiel", type: "text" },
      ],
      views: [{ id: "study", name: "Lernen", type: "study", filters: [], sorts: [], default: true }],
    });
    await command({ action: "study.settings", pageId: id, settings: { version: 1, front: { field: "title" }, back: { field: "answer" }, ...settings } });
    for (const cells of rows) {
      const { id: rowId } = await command({ action: "row.create", pageId: id, cells });
      if (document) {
        const { htmlState } = await import("../modules/document-model/document-server.ts");
        const current = await (await api.get(`/api/pages/${id}/rows/${rowId}`)).json();
        await command({ action: "row.document.sync", pageId: id, rowId, generation: current.generation, update: Buffer.from(htmlState(document)).toString("base64") });
      }
    }
    return id;
  };
  const words = [
    { title: "el perro", answer: "der Hund", hint: "ein Haustier", extra: "El perro ladra." },
    { title: "la ventana", answer: "das Fenster", hint: "im Haus", extra: "Abre la ventana." },
    { title: "el libro", answer: "das Buch", hint: "zum Lesen", extra: "Leo un libro." },
  ];
  await deck("basic", "Spanisch A1", { hint: { field: "hint" }, extra: { field: "extra" } }, words);
  await deck("cloze", "Lückentexte", { type: { fixed: "cloze" } }, [{ title: "Spanisch", answer: "Me llamo {{c1::Ana}} y vivo en {{c2::Madrid}}." }]);
  await deck("typed", "Eintippen", { type: { fixed: "typed" } }, [{ title: "gracias", answer: "danke" }]);
  await deck("choice", "Auswahl", { type: { fixed: "choice" } }, words.map(({ title, answer }) => ({ title, answer })));
  // Document sides with a rule (<hr>): the answer's rule beat the document's.
  await deck("document", "Mit Dokument", { back: { document: "all" } }, [{ title: "la casa" }], { document: "<p>das Haus</p><hr><p>Mi casa es tu casa.</p>" });
  await deck("clozeDocument", "Lückentext im Dokument", { type: { fixed: "cloze" }, back: { document: "all" } }, [{ title: "Spanisch" }], {
    document: '<p>Ich wohne in <span data-cloze="1">Madrid</span>.</p><hr><p>Die Hauptstadt Spaniens.</p>',
  });
  await deck("summary", "Fertig", {}, words.slice(0, 2));
  await deck("summaryPhone", "Fertig am Telefon", {}, words.slice(0, 2));
  const published = await deck("public", "Spanisch öffentlich", { hint: { field: "hint" }, extra: { field: "extra" } }, words);
  await command({ action: "page.publish", pageId: published, enabled: true });
  FOCUS.token = (await (await api.get(`/api/pages/${published}`)).json()).page.public_token;
};
const studyFocusPurge = async (command, ids, admin) => {
  const errors = [];
  for (const pageId of FOCUS.decks.slice()) {
    try {
      await command({ action: "page.delete", pageId });
      await command({ action: "page.purge", pageId });
      inDatabase(admin, (db) => {
        for (const table of ["review_log", "card_events", "card_states", "study_cards", "study_dirty", "study_prefs"]) db.prepare(`DELETE FROM ${table} WHERE page_id=?`).run(pageId);
      });
      FOCUS.decks.splice(FOCUS.decks.indexOf(pageId), 1);
    } catch (e) {
      errors.push(`${String(pageId)}: ${e?.message || e}`);
    }
  }
  if (errors.length) throw new Error(`study focus decks not purged: ${errors.join(" | ")}`);
};
// The focus mode of a deck, its first card shown.
const studyFocus = async (page, ctx, key = "basic") => {
  await go(page, ctx, `#page=${FOCUS.ids[key]}`);
  await page.getByRole("button", { name: ja("Start studying") }).click();
  const focus = page.locator(".study-focus");
  await visible(focus.locator(".study-card"));
  await settle(page);
  return focus;
};
const studyRevealed = async (page, ctx, key = "basic") => {
  const focus = await studyFocus(page, ctx, key);
  await focus.locator(".study-reveal").click();
  await visible(focus.locator(".study-ratings"));
  await settle(page);
  return focus;
};
// Rates both cards of a deck Easy: the session's end with its summary.
const studySummary = async (page, ctx, key) => {
  const focus = await studyFocus(page, ctx, key);
  for (let i = 0; i < 2; i++) {
    await focus.locator(".study-reveal").click();
    await focus.locator(".study-rate.rating-4").click();
  }
  await visible(focus.locator(".study-spread-legend"));
  await settle(page);
};
const publicStudy = async (page, ctx) => {
  await page.goto(`${ctx.origin}/share/${FOCUS.token}`);
  await visible(page.locator(".public-flashcard-turn"));
  await settle(page);
};
const publicPractice = async (page, ctx) => {
  await publicStudy(page, ctx);
  await page.locator(".public-study-modes .primary").click();
  await visible(page.locator(".public-study-note"));
  await visible(page.locator(".study-card"));
  await settle(page);
};
// Flashcards: the view "Lernen", the card list and the card and deck dialogs
// (unit U4+, part 3: modules/study/ui/database-study.tsx, card-list.tsx,
// card-dialogs.tsx, deck-options.tsx, custom-study.tsx, search-help.tsx,
// optimize.tsx). studyViewSeed (the first state's prepare) makes three decks:
// "Vokabeln" with 210 cards, a year and a half of ratings on 150 of them
// (tests/helpers/fsrs-synthetic.ts, enough to optimise), a select property
// whose options map to card types, one card suspended and one flagged;
// "Wenige" with three cards and no ratings (too few to optimise); "Ohne
// Karten", a study view without a mapping (its setup opens). The ratings
// count from the start of the day (UTC), so two runs on one day see the same
// log. studyViewPurge (the last state's prepare) deletes all three for good,
// with their ratings, learning state and card events.
const STUDY_VIEW = { decks: [] };
const studyViewSeed = async (command, ids, { api }) => {
  const where = { workspaceId: ids.workspaceId, spaceId: ids.spaceId };
  const deck = async (title, configured, fields) => {
    const { id } = await command({ action: "page.create", ...where, title, kind: "database", databaseKind: "empty" });
    STUDY_VIEW.decks.push(id);
    const { database } = await (await api.get(`/api/pages/${id}`)).json();
    await command({
      action: "database.update",
      pageId: id,
      version: database.version,
      fields: [{ id: "title", name: "Wort", type: "text" }, { id: "answer", name: "Antwort", type: "text" }, ...fields],
      views: [{ id: "study", name: "Lernen", type: "study", filters: [], sorts: [], default: true }],
    });
    if (configured) await command({ action: "study.settings", pageId: id, settings: { version: 1, front: { field: "title" }, back: { field: "answer" }, ...configured } });
    return id;
  };
  const words = await deck("Vokabeln", { type: { field: "typ", map: { Basis: "basic", Bild: "occlusion" } } }, [{ id: "typ", name: "Typ", type: "select", options: ["Basis", "Bild"] }]);
  await command({ action: "rows.import", pageId: words, rows: Array.from({ length: 210 }, (_, i) => ({ title: `Wort ${i + 1}`, answer: `Antwort ${i + 1}`, typ: "Basis" })) });
  const rows = (await (await api.get(`/api/pages/${words}`)).json()).rows;
  const byNumber = [...rows].sort((a, b) => Number(a.cells.title.split(" ")[1]) - Number(b.cells.title.split(" ")[1])).map((r) => r.id);
  const { syntheticReviews } = await import("../tests/helpers/fsrs-synthetic.ts");
  const day = 86_400_000;
  const reviews = syntheticReviews(words, byNumber.slice(0, 150), Math.floor(Date.now() / day) * day);
  for (let i = 0; i < reviews.length; i += 500) await command({ action: "study.reviews", reviews: reviews.slice(i, i + 500) });
  const card = (n) => [{ rowId: byNumber[n - 1], sub: "" }];
  await command({ action: "study.card", pageId: words, op: "suspend", cards: card(1), zone: "Europe/Berlin" });
  await command({ action: "study.card", pageId: words, op: "flag", flag: 1, cards: card(2), zone: "Europe/Berlin" });
  const few = await deck("Wenige", {}, []);
  for (const [title, answer] of [["eins", "one"], ["zwei", "two"], ["drei", "three"]]) await command({ action: "row.create", pageId: few, cells: { title, answer } });
  await deck("Ohne Karten", null, []);
};
const studyViewPurge = async (command, ids, admin) => {
  const errors = [];
  for (const pageId of STUDY_VIEW.decks.slice()) {
    try {
      await command({ action: "page.delete", pageId });
      await command({ action: "page.purge", pageId });
      inDatabase(admin, (db) => {
        for (const table of ["review_log", "card_events", "card_states", "study_cards", "study_dirty", "study_prefs"]) db.prepare(`DELETE FROM ${table} WHERE page_id=?`).run(pageId);
      });
      STUDY_VIEW.decks.splice(STUDY_VIEW.decks.indexOf(pageId), 1);
    } catch (e) {
      errors.push(`${String(pageId)}: ${e?.message || e}`);
    }
  }
  if (errors.length) throw new Error(`study decks not purged: ${errors.join(" | ")}`);
};
const studyView = async (page, ctx, deck = 0) => {
  await go(page, ctx, `#page=${String(STUDY_VIEW.decks[deck])}`);
  await visible(page.getByRole("button", { name: ja("Start studying") }));
  await visible(page.locator(".study-deck"));
  await settle(page);
};
const studySetup = (tab) => async (page, ctx) => {
  await studyView(page, ctx);
  await page.locator(".study-deck").getByRole("button", { name: ja("Set up cards") }).click();
  const dialog = page.getByRole("dialog", { name: ja("Set up cards") });
  await visible(dialog);
  if (tab) await dialog.getByRole("tab", { name: ja(tab), exact: true }).click();
  await settle(page);
};
const studyPrefs = async (page, ctx, deck = 0) => {
  await studyView(page, ctx, deck);
  await page.getByRole("button", { name: ja("My settings") }).click();
  await visible(page.getByRole("dialog", { name: ja("My settings") }).locator(".study-model"));
  await settle(page);
};
const studyOptimize = async (page, ctx, deck = 0) => {
  await studyPrefs(page, ctx, deck);
  await page.getByRole("button", { name: ja("Optimise parameters …") }).click();
  const dialog = page.getByRole("dialog", { name: ja("Optimise parameters") });
  await visible(dialog.locator(".study-optimize-status"));
  await settle(page);
  return dialog;
};
const studyOptimized = async (page, ctx) => {
  const dialog = await studyOptimize(page, ctx);
  await dialog.getByRole("button", { name: ja("Optimise"), exact: true }).click();
  const result = dialog.getByRole("region", { name: ja("Result") });
  await visible(result.locator(".study-optimize-workload svg"), 120_000);
  await result.getByText(ja("Calculation details")).click();
  await visible(result.getByRole("rowheader", { name: ja("Log loss") }));
  await settle(page);
};
const studyCardList = async (page, ctx) => {
  await studyView(page, ctx);
  await page.getByRole("button", { name: ja("Card list") }).click();
  const list = page.getByRole("dialog", { name: ja("Card list") });
  await visible(list.locator(".study-list-table tbody tr"));
  await settle(page);
  return list;
};
const studyCardChosen = async (page, ctx) => {
  const list = await studyCardList(page, ctx);
  await list.locator(".study-list-table tbody tr").nth(2).locator("input[type=checkbox]").check();
  await visible(list.getByRole("toolbar", { name: ja("Selected cards") }));
  await settle(page);
  return list;
};
const studyCustom = async (page, ctx) => {
  await studyView(page, ctx);
  await page.getByRole("button", { name: ja("Custom study") }).click();
  await visible(page.getByRole("dialog", { name: ja("Custom study") }).locator("input[type=radio]"));
  await settle(page);
};
// Workflows (Tailwind unit U4+, modules/workflows/ui).
const PLACEHOLDER_BUTTON = new RegExp(`${ja("Insert a placeholder into “{0}”", ".+")}$`);
const openWorkflow = async (page, ctx, id = ctx.ids.workflowId) => {
  await go(page, ctx, `#page=${id}`);
  await visible(page.locator(".workflow-page"));
  await settle(page);
};
const workflowCanvas = async (page, ctx) => {
  await openWorkflow(page, ctx);
  await visible(page.locator(".react-flow__node"));
  await settle(page);
};
// The side panel of the n-th node (0: the trigger, 1: "Auf Briefing eintragen").
const workflowPanel = async (page, ctx, n) => {
  await workflowCanvas(page, ctx);
  await page.locator(".react-flow__node").nth(n).click();
  const panel = page.locator(".wf-panel");
  await visible(panel.getByRole("heading"));
  await page.mouse.move(1, 1);
  await settle(page);
  return panel;
};
const workflowDraftButton = async (page, ctx, name, n = 0) => {
  await workflowCanvas(page, ctx);
  await page.getByRole("button", { name, exact: true }).nth(n).click();
  const dialog = page.getByRole("dialog").last();
  await visible(dialog);
  await settle(page);
  return dialog;
};
const workflowActivate = async (page, ctx) => {
  const dialog = await workflowDraftButton(page, ctx, ja("Activate"));
  await dialog.getByRole("status").waitFor({ state: "detached", timeout: 30_000 });
  await settle(page);
};
const workflowStart = async (page, ctx) => {
  await openWorkflow(page, ctx, ctx.ids.emptyWorkflowId);
  await visible(page.getByRole("heading", { name: ja("How should the workflow start?") }));
  await settle(page);
};
const workflowStartDialog = async (page, ctx, open) => {
  await workflowStart(page, ctx);
  await open();
  const dialog = page.getByRole("dialog").last();
  await visible(dialog);
  await settle(page);
  return dialog;
};
// "Urlaubsantrag": the approvals first (one waits for the person).
const leaveWorkflow = async (page, ctx, tab) => {
  await openWorkflow(page, ctx, ctx.ids.leaveWorkflowId);
  await visible(page.locator(".wf-approval"));
  if (tab) await page.getByRole("tab", { name: tab, exact: true }).click();
  await settle(page);
};
const leaveRuns = async (page, ctx) => {
  await leaveWorkflow(page, ctx, ja("Runs"));
  await visible(page.locator(".wf-run-list"));
  await settle(page);
};
// The n-th run of the list (0: the failed one, 1: waiting), its last step opened.
const leaveRun = async (page, ctx, n) => {
  await leaveRuns(page, ctx);
  await page.locator(".wf-run-list li").nth(n).getByRole("button").click();
  await visible(page.locator(".wf-timeline li"));
  await visible(page.locator(".wf-run-graph .react-flow__node, .wf-run-graph .wf-list-node"));
  // A waiting run's last step has no details to open.
  const details = page.locator(".wf-timeline summary");
  if (await details.count()) await details.last().click();
  await settle(page);
};
const leaveVersions = async (page, ctx) => {
  await leaveWorkflow(page, ctx, ja("Versions"));
  await page.getByRole("button", { name: new RegExp(ja("Version {0} · active", 1)) }).click();
  await visible(page.locator(".wf-diff"));
  await visible(page.locator(".react-flow__node"));
  await settle(page);
};
const leaveEditor = async (page, ctx) => {
  await leaveWorkflow(page, ctx, ja("Editor"));
  await visible(page.locator(".react-flow__node"));
  await settle(page);
};
const automations = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.rulesId}`);
  await page.getByRole("button", { name: ja("More tools") }).click();
  await page.getByRole("menuitem", { name: new RegExp(ja("Automations")) }).click();
  const dialog = page.getByRole("dialog", { name: ja("Automations · {0}", "Regeln") });
  await visible(dialog.locator(".automation-list li"));
  await settle(page);
  return dialog;
};
const automationEdit = async (page, ctx, n = 0) => {
  const dialog = await automations(page, ctx);
  await dialog.getByRole("button", { name: ja("Edit"), exact: true }).nth(n).click();
  await visible(dialog.locator(".automation-editor"));
  await settle(page);
  return dialog;
};
const automationTask = async (page, ctx) => {
  const dialog = await automationEdit(page, ctx);
  await dialog.getByRole("combobox", { name: ja("Action"), exact: true }).first().selectOption({ label: ja("Create task") }, { force: true });
  await visible(dialog.locator(".automation-task"));
  await settle(page);
  return dialog;
};
// Meetings (Tailwind unit U4+, modules/scheduling/ui): the meetings screen,
// one meeting, editing it, "Meeting planen" and the pages without an account
// (the guest link and the invitation's answer). meetingsSeed (the first
// meetings state's prepare) switches meetings, calls and guest links on and
// makes four meetings around FIXED_TIME – one running at 09:30 (live in the
// list), two later that day and the next, a poll – with people invited by
// e-mail (each answer), two guests let in, and one meeting in March 2027 for
// the guest link (a link of a past meeting has ended). scheduling.create
// refuses a past start: the meetings are made in March 2027 and moved back
// in the database. The invitation links are signed here with the server's
// key (secrets.key in its data directory). meetingsPurge (the empty screen's
// prepare) deletes the meetings with everything that hangs on them, and
// meetingsOff (the last meetings state's prepare) switches the features back
// off and deletes the audit rows and notices made since meetingsSeed: the
// states after them see the seed as before.
const MEETINGS = { ids: [], weekly: "", poll: "", office: "", guest: "", invite: "", invitePoll: "", off: [], audit: null, notices: null, command: null, api: null };
const BERLIN = (local) => Date.parse(`${local}:00+02:00`);
const meetingsSeed = async (command, ids, admin) => {
  const { api } = admin;
  MEETINGS.command = command;
  MEETINGS.api = api;
  inDatabase(admin, (db) => {
    MEETINGS.audit = db.prepare("SELECT id FROM audit").all().map((r) => r.id);
    MEETINGS.notices = db.prepare("SELECT id FROM notifications").all().map((r) => r.id);
  });
  const boot = await (await api.get("/api/bootstrap")).json();
  const wanted = ["scheduling", "calls", "guestlinks"];
  MEETINGS.off = wanted.filter((m) => (boot.modules?.workspaceOff ?? []).includes(m));
  await command({ action: "workspace.modules", workspaceId: ids.workspaceId, turnOn: wanted });
  const create = async (data, local) => {
    const { id } = await command({ action: "scheduling.create", workspaceId: ids.workspaceId, spaceId: null, timeZone: "Europe/Berlin", remindMin: 10, ...data });
    MEETINGS.ids.push(id);
    if (local)
      inDatabase(admin, (db) => {
        const row = db.prepare("SELECT starts_at FROM sched_meetings WHERE id=?").get(id);
        const delta = BERLIN(local) - row.starts_at;
        // No end: the server's clock is not the browser's fixed one, and its housekeeping
        // (purgeEnded, every reminder round) forgets the invited addresses of meetings
        // that ended 30 days before the server's today, in the middle of the run.
        db.prepare("UPDATE sched_meetings SET start_local=?, starts_at=starts_at+?, ends_at=NULL WHERE id=?").run(local, delta, id);
        for (const slot of db.prepare("SELECT id, starts_at FROM sched_poll_slots WHERE meeting_id=?").all(id)) {
          const at = slot.starts_at + delta;
          const shifted = new Date(at + 2 * 3_600_000).toISOString().slice(0, 16);
          db.prepare("UPDATE sched_poll_slots SET start_local=?, starts_at=? WHERE id=?").run(shifted, at, slot.id);
        }
      });
    return id;
  };
  const weekly = await create({ title: "Wochenplanung", start: "2027-03-01T11:00", duration: 45, agenda: "Rückblick\nPlanung der Woche\nOffene Fragen", guestLink: true }, "2026-10-15T11:00");
  await create({ title: "Daily Stand-up", start: "2027-03-01T09:00", duration: 60 }, "2026-10-15T09:00");
  await create({ title: "Retrospektive mit dem ganzen Team und den Gästen aus dem Vertrieb", start: "2027-03-02T14:00", duration: 30 }, "2026-10-16T14:00");
  const poll = await create({ title: "Kundentermin", start: "2027-03-08T10:00", duration: 60, poll: ["2027-03-08T10:00", "2027-03-09T14:00", "2027-03-10T09:30"] }, "2026-10-19T10:00");
  const office = await create({ title: "Sprechstunde", start: "2027-03-04T10:00", duration: 30, guestLink: true }, null);
  // People invited by e-mail with each answer, two guests let in; the minutes page.
  const { signToken } = await import("../modules/calls/tokens.ts");
  const dataDir = process.env.FLOWPLAN_DATA_DIR;
  process.env.FLOWPLAN_DATA_DIR = admin.data;
  try {
    inDatabase(admin, (db) => {
      db.prepare("UPDATE sched_meetings SET page_id=? WHERE id=?").run(ids.documentId, weekly);
      const invite = db.prepare("INSERT INTO sched_attendees(id,meeting_id,email,name,response,nonce,created_at) VALUES(?,?,?,?,?,?,?)");
      const people = [
        ["ben@example.test", "Ben Becker", "accepted"],
        ["clara@example.test", "Clara Conrad", "declined"],
        ["dirk@example.test", "Dirk Dahl", "tentative"],
        ["eva@example.test", "Eva Ernst", "needs"],
      ];
      for (const [email, name, response] of people) {
        const id = crypto.randomUUID();
        const nonce = `snapshot-nonce-${email}`;
        invite.run(id, weekly, email, name, response, nonce, Date.now());
        if (name === "Eva Ernst") MEETINGS.invite = signToken({ scope: "respond", meeting: weekly, attendee: id, nonce, expires: Date.parse("2100-01-01T00:00:00Z") });
      }
      const pollId = crypto.randomUUID();
      invite.run(pollId, poll, "eva@example.test", "Eva Ernst", "needs", "snapshot-nonce-poll", Date.now());
      const first = db.prepare("SELECT id FROM sched_poll_slots WHERE meeting_id=? ORDER BY position LIMIT 1").get(poll);
      db.prepare("INSERT INTO sched_poll_votes(slot_id,attendee_id,vote) VALUES(?,?,?)").run(first.id, pollId, "yes");
      MEETINGS.invitePoll = signToken({ scope: "respond", meeting: poll, attendee: pollId, nonce: "snapshot-nonce-poll", expires: Date.parse("2100-01-01T00:00:00Z") });
      const guest = db.prepare("INSERT INTO sched_guests(id,meeting_id,name,state,created_at,seen_at) VALUES(?,?,?,?,?,?)");
      guest.run(crypto.randomUUID(), weekly, "Gina Gast", "admitted", Date.now(), Date.now());
      guest.run(crypto.randomUUID(), weekly, "Hugo Hahn", "incall", Date.now(), Date.now());
    });
  } finally {
    if (dataDir === undefined) delete process.env.FLOWPLAN_DATA_DIR;
    else process.env.FLOWPLAN_DATA_DIR = dataDir;
  }
  const detail = await (await api.get(`/api/scheduling/meeting?id=${office}`)).json();
  if (!detail.guest?.url) throw new Error(`meetings: no guest link (${JSON.stringify(detail).slice(0, 200)})`);
  MEETINGS.guest = new URL(detail.guest.url).pathname;
  MEETINGS.weekly = weekly;
  MEETINGS.poll = poll;
  MEETINGS.office = office;
};
// Each step on its own: one that fails leaves the others done; the state then fails with every error.
const meetingsSteps = async (steps) => {
  const errors = [];
  for (const [what, run] of steps)
    try {
      await run();
    } catch (e) {
      errors.push(`${what}: ${e?.message || e}`);
    }
  if (errors.length) throw new Error(`meetings not purged: ${errors.join(" | ")}`);
};
// The meetings and all that hangs on them (attendees, votes, guests: ON DELETE CASCADE).
const meetingsPurge = (command, ids, admin) =>
  meetingsSteps(
    [...MEETINGS.ids].map((id) => [
      id,
      async () => {
        inDatabase(admin, (db) => db.prepare("DELETE FROM sched_meetings WHERE id=?").run(id));
        MEETINGS.ids.splice(MEETINGS.ids.indexOf(id), 1);
      },
    ]),
  );
// The features off again, then the audit rows and notices made since meetingsSeed.
const meetingsOff = (command, ids, admin) =>
  meetingsSteps([
    ["features off", async () => MEETINGS.off.length && (await command({ action: "workspace.modules", workspaceId: ids.workspaceId, turnOff: MEETINGS.off }))],
    [
      "audit and notices",
      async () =>
        inDatabase(admin, (db) => {
          for (const [table, before] of [["audit", MEETINGS.audit], ["notifications", MEETINGS.notices]]) {
            if (!before) continue;
            const old = new Set(before);
            for (const { id } of db.prepare(`SELECT id FROM ${table}`).all()) if (!old.has(id)) db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
          }
        }),
    ],
  ]);
const meetingsScreen = async (page, ctx, hash = "#meetings") => {
  await go(page, ctx, hash);
  await visible(page.locator(".meetings-screen"));
  await settle(page);
};
const meetingsList = async (page, ctx) => {
  await meetingsScreen(page, ctx);
  await visible(page.locator(".meetings-list .meetings-item-open"));
  await settle(page);
};
const meetingView = async (page, ctx, id = MEETINGS.weekly) => {
  await meetingsScreen(page, ctx, `#meeting/${id}`);
  await visible(page.locator(".mv-top h1"));
  await settle(page);
};
const meetingFull = async (page, ctx) => {
  await meetingView(page, ctx);
  await visible(page.locator(".mv-link-field"));
  await visible(page.locator(".mv-footer"));
  await settle(page);
};
const meetingEdit = async (page, ctx) => {
  await meetingFull(page, ctx);
  await page.locator(".mv-footer button").first().click();
  await visible(page.locator(".meeting-dialog form"));
  await settle(page);
};
const meetingEditMore = async (page, ctx) => {
  await meetingEdit(page, ctx);
  const dialog = page.locator(".meeting-dialog");
  await dialog.locator(`select[aria-label="${ja("Repeat")}"]`).selectOption("weekly", { force: true });
  await dialog.locator("details > summary").click();
  await visible(dialog.locator("details textarea"));
  await settle(page);
};
const meetingWizard = async (page, ctx) => {
  await meetingsList(page, ctx);
  await page.locator(".meetings-screen header .button.primary").click();
  await visible(page.locator(".meeting-wizard .assistant-tile"));
  await settle(page);
};
// The wizard at step n (1 = Was … 5 = Übersicht); `poll`: a poll with an agenda.
const meetingWizardAt = async (page, ctx, n, poll = false) => {
  await meetingWizard(page, ctx);
  const dialog = page.locator(".meeting-wizard");
  await dialog.locator(".step-dialog-step input").first().fill("Projektstart");
  if (poll) await dialog.locator('.assistant-tile[data-kind="poll"]').click();
  for (let i = 1; i < n; i++) {
    const footer = dialog.locator(".step-dialog-actions");
    await (i === 1 ? footer.getByRole("button", { name: ja("Continue setting up") }) : footer.getByRole("button", { name: ja("Next"), exact: true })).click();
  }
  if (n === 2 && !poll) await dialog.locator(`select[aria-label="${ja("Repeat")}"]`).selectOption("weekly", { force: true });
  if (n === 4) await dialog.locator(".step-dialog-step textarea").fill("Ziele\nRollen\nNächste Schritte");
  await settle(page);
};
const guestPage = async (page, ctx) => {
  await page.goto(`${ctx.origin}${MEETINGS.guest}`);
  await visible(page.locator(".meet-join"));
  await settle(page);
};
const guestWaiting = async (page, ctx, name = "Gina Gast") => {
  await guestPage(page, ctx);
  await page.locator(".meet-name input").fill(name);
  await page.locator(".meet-join button[type=submit]").click();
  await visible(page.locator(".meet-pulse"));
  await visible(page.locator('[role="status"] p').nth(1));
  await settle(page);
};
// The guest let in or refused by the organiser (the signed-in requests of meetingsSeed).
const guestDecided = async (page, ctx, allow) => {
  const name = allow ? "Ida Imhof" : "Jan Jung";
  await guestWaiting(page, ctx, name);
  const office = MEETINGS.office;
  const detail = await (await MEETINGS.api.get(`/api/scheduling/meeting?id=${office}`)).json();
  const waiting = (detail.waiting ?? []).find((g) => g.state === "waiting" && g.name === name);
  if (!waiting) throw new Error(`meetings: ${name} not waiting`);
  await MEETINGS.command({ action: "scheduling.guest", meetingId: office, guestId: waiting.id, allow });
  await visible(page.locator(`[data-tone="${allow ? "ok" : "stop"}"]`));
  await settle(page);
};
const invitation = async (page, ctx, token) => {
  await page.goto(`${ctx.origin}/meet/r/${token}`);
  await visible(page.locator("main h1").filter({ hasNotText: ja("Invitation") }));
  await settle(page);
};
// My tasks (Tailwind unit U4+, modules/tasks/ui): the list with its due
// groups, rows of tasks and records, the reminders above it, the board, the
// filter and property panels (sheets on phones), the field "Add a task" with
// its target panel and similar tasks, a selection's bar, the row's menus and
// dialogs, all workspaces, and in a document the date suggestion and the
// dialog that moves its tasks to a database. myTasksSeed (the first state's
// prepare) writes a page of tasks around FIXED_TIME (overdue, today in
// progress with a reminder, tomorrow repeating, later, undated, done), a
// database whose records name the person, an own task, two reminders, a saved
// view of records, and a second workspace with a task of its own;
// myTasksPurge (the last state's prepare) deletes all of it again.
const MY_TASKS = { pages: [], reminders: [], views: [], workspace: null, databaseId: "", userId: "" };
const myTasksSeed = async (command, ids, { api }) => {
  const boot = await (await api.get("/api/bootstrap")).json();
  const me = `<span data-mention="${boot.user.id}" class="mention">@${boot.user.name}</span>`;
  MY_TASKS.userId = boot.user.id;
  const task = (text, attrs = {}, mention = false) =>
    `<li data-type="taskItem" data-checked="${attrs.checked ? "true" : "false"}"${Object.entries(attrs)
      .filter(([k]) => k !== "checked")
      .map(([k, v]) => ` data-${k}="${v}"`)
      .join("")}><p>${text}${mention ? ` ${me}` : ""}</p></li>`;
  const imported = async (workspaceId, spaceId, title, items) => {
    const page = await command({ action: "page.import", workspaceId, spaceId, title, content: `<ul data-type="taskList">${items.join("")}</ul>`, format: "html" });
    MY_TASKS.pages.push(page.id);
    return page.id;
  };
  const projects = await imported(ids.workspaceId, ids.spaceId, "Projektaufgaben", [
    task("Rechnung prüfen", { due: "2026-10-12" }),
    task("Angebot schreiben", { due: "2026-10-15", status: "progress" }),
    task("Wochenbericht senden", { due: "2026-10-16", repeat: "weekly/1/d=5" }),
    task("Kundentermin vorbereiten mit allen Unterlagen, der Präsentation und den Zahlen aus dem letzten Quartal", { due: "2026-10-20" }),
    task("Präsentation überarbeiten", { due: "2026-11-30" }),
    task("Ideen sammeln", {}, true),
    task("Altes Ticket schließen", { checked: true, due: "2026-10-14" }),
  ]);
  // The own page "Aufgaben" (made by the first own task).
  // Its title is in the app's language; only a page made here is deleted again.
  const ownTitles = ["Aufgaben", ja("Tasks")];
  const before = new Set(((await (await api.get("/api/bootstrap")).json()).pages ?? []).map((p) => p.id));
  await command({ action: "task.add", workspaceId: ids.workspaceId, text: "Steuererklärung abgeben", today: "2026-10-15", zone: "Europe/Berlin" });
  const after = await (await api.get("/api/bootstrap")).json();
  for (const p of after.pages ?? []) if (ownTitles.includes(p.title) && !before.has(p.id)) MY_TASKS.pages.push(p.id);
  // Records that name the person (status, due date, person, a priority to show).
  const db = await command({ action: "page.create", workspaceId: ids.workspaceId, spaceId: ids.spaceId, title: "Sprint", kind: "database" });
  MY_TASKS.pages.push(db.id);
  MY_TASKS.databaseId = db.id;
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await (await api.get(`/api/pages/${db.id}`)).json()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
      { id: "owner", name: "Zuständig", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
      { id: "prio", name: "Priorität", type: "select", options: ["Hoch", "Niedrig"] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  for (const [title, status, due, prio] of [
    ["Login reparieren", "In Arbeit", "2026-10-15", "Hoch"],
    ["Release planen", "Offen", "2026-10-22", "Niedrig"],
    ["Doku aktualisieren", "Offen", "", ""],
  ])
    await command({ action: "row.create", pageId: db.id, cells: { title, status, owner: [boot.user.id], ...(!!due && { due }), ...(!!prio && { prio }) } });
  await command({ action: "tasks.properties", databaseId: db.id, fields: ["prio", "owner"] });
  // Two reminders: of the task "Angebot schreiben" (its bell is on) and of the page.
  for (const note of ["Angebot schreiben", "Unterlagen mitbringen"]) {
    const r = await command({ action: "pageReminder.set", pageId: projects, at: note === "Angebot schreiben" ? "2027-01-15T08:00:00Z" : "2027-01-20T13:30:00Z", timeZone: "Europe/Berlin", note });
    MY_TASKS.reminders.push(r.reminder.id);
  }
  const view = await command({ action: "recordView.save", workspaceId: ids.workspaceId, name: "Hohe Priorität", filter: {} });
  MY_TASKS.views.push(view.id);
  // Another workspace with a task given to the person.
  const other = await command({ action: "workspace.create", name: "Büro" });
  MY_TASKS.workspace = other.id;
  const otherBoot = await (await api.get(`/api/bootstrap?workspace=${other.id}`)).json();
  await imported(other.id, otherBoot.spaces[0].id, "Bauantrag", [task("Pläne einreichen", { due: "2026-10-13" }, true)]);
};
// Everything of myTasksSeed again, each step on its own (meetingsSteps).
const myTasksPurge = (command) =>
  meetingsSteps([
    ...MY_TASKS.reminders.map((id) => [`reminder ${String(id)}`, () => command({ action: "pageReminder.delete", id })]),
    ...MY_TASKS.views.map((id) => [`view ${String(id)}`, () => command({ action: "recordView.delete", viewId: id })]),
    ...MY_TASKS.pages.map((id) => [`page ${String(id)}`, () => command({ action: "page.delete", pageId: id })]),
    ["workspace", async () => MY_TASKS.workspace && (await command({ action: "workspace.delete", workspaceId: MY_TASKS.workspace, confirmName: "Büro" }))],
    ["folded", () => command({ action: "tasks.folded", folded: [] })],
  ]);
const myTaskRow = (page, text) => page.locator(".my-tasks-group li").filter({ hasText: text }).first();
const myTasks = async (page, ctx) => {
  await go(page, ctx, "#tasks");
  await visible(myTaskRow(page, "Angebot schreiben"));
  await visible(page.locator(".my-tasks-group li.my-record"));
  await visible(page.locator(".my-reminders li"));
  await visible(page.locator(".my-tasks-others li"));
  await settle(page);
};
const myTasksBoard = async (page, ctx) => {
  await myTasks(page, ctx);
  await page.locator(".my-tasks-layout label").filter({ hasText: ja("Board") }).click();
  await visible(page.locator(".my-task-card"));
  await settle(page);
};
// The task's menu (a right click on the row).
const myTaskMenu = async (page, ctx, text = "Angebot schreiben") => {
  await myTasks(page, ctx);
  await myTaskRow(page, text).locator(".my-task-text").click({ button: "right" });
  await visible(page.locator(".my-task-menu"));
  await settle(page);
};
const myTasksFilters = async (page, ctx) => {
  await myTasks(page, ctx);
  await page.locator(".my-tasks-more").first().click();
  await visible(page.getByRole("dialog", { name: ja("Filters"), exact: true }));
  await settle(page);
};
const myTasksProps = async (page, ctx) => {
  await myTasks(page, ctx);
  await page.locator(".my-tasks-props").first().click();
  await visible(page.locator(".my-tasks-props-body"));
  await settle(page);
};
// Typing a new task: the open tasks like it (`similar`), or the chips of its repeat and reminder.
const myTasksTyping = async (page, ctx, similar = true) => {
  await myTasks(page, ctx);
  const field = page.locator(".my-tasks-add input");
  await field.click();
  await field.fill(similar ? "Angebot" : "Bericht jeden Montag !1h");
  await visible(page.locator(similar ? '.my-tasks-similar [role="option"]' : ".my-tasks-reminder-chip"));
  await settle(page);
};
const myTasksSelected = async (page, ctx) => {
  await myTasks(page, ctx);
  await myTaskRow(page, "Rechnung prüfen").locator(".my-task-text").click({ modifiers: ["ControlOrMeta"] });
  await page.locator(".my-tasks-group li.my-record").first().locator(".my-record-title").click({ modifiers: ["ControlOrMeta"] });
  await visible(page.locator(".my-tasks-bulk"));
  await settle(page);
};
const myTasksEverywhere = async (page, ctx) => {
  await myTasksFilters(page, ctx);
  await page.getByRole("dialog", { name: ja("Filters"), exact: true }).locator(".my-tasks-workspace-scope label").nth(1).click();
  await page.keyboard.press("Escape");
  await visible(page.locator(".my-tasks-workspaces"));
  await visible(page.locator(".my-task-workspace"));
  await settle(page);
};
const myTaskMoveDialog = async (page, ctx) => {
  await myTasks(page, ctx);
  await myTaskRow(page, "Rechnung prüfen").locator(".my-task-page").click();
  await visible(page.locator(".my-task-move-dialog"));
  await settle(page);
};
const myTaskRepeatDialog = async (page, ctx) => {
  await myTaskMenu(page, ctx, "Wochenbericht senden");
  await page.locator(".my-task-menu").getByRole("menuitem", { name: ja("Repeat …") }).click();
  await visible(page.locator(".my-task-repeat-form"));
  await settle(page);
};
const tasksToDatabase = async (page, ctx) => {
  await openDocument(page, ctx, MY_TASKS.pages[0]);
  await page.getByRole("button", { name: ja("Page actions") }).first().click();
  await page.getByRole("menuitem", { name: ja("Move tasks to a database …") }).click();
  const dialog = page.locator(".tasks-to-database");
  await visible(dialog);
  await dialog.locator(".transfer-target").filter({ hasText: "Sprint" }).click();
  await visible(dialog.locator(".tasks-to-database-map"));
  await settle(page);
};
const taskDateSuggest = async (page, ctx) => {
  await openDocument(page, ctx, MY_TASKS.pages[0]);
  const last = docText(page).locator("li[data-checked]").last();
  await last.locator(":scope > div > p").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Bericht morgen");
  await visible(page.locator(".task-date-suggest"));
  await settle(page);
};
// Flashcards: the import wizards, the AI cards and image occlusion (unit
// U4+, part 4: modules/study/ui/import.tsx, anki-import.tsx, ai-cards.tsx,
// occlusion-editor.tsx, occlusion-image.tsx). studyToolsSeed (the first
// state's prepare) makes two decks: "Biologie" (front and back from
// properties, for the import and the AI) and "Atlas", an image occlusion deck
// whose one record has a picture with five masks (two grouped, three
// labelled) and a text on it. AI is on here (the AI states above; switched
// off by instance-banners), without their quota rules; the mock proposes AI_CARDS. studyToolsPurge (the
// last state's prepare) deletes both decks for good.
const TOOLS = { decks: [], ids: {} };
const studyToolsSeed = async (command, ids, { api, origin }) => {
  const where = { workspaceId: ids.workspaceId, spaceId: ids.spaceId };
  const deck = async (key, title, settings) => {
    const { id } = await command({ action: "page.create", ...where, title, kind: "database", databaseKind: "empty" });
    TOOLS.decks.push(id);
    TOOLS.ids[key] = id;
    const { database } = await (await api.get(`/api/pages/${id}`)).json();
    await command({
      action: "database.update",
      pageId: id,
      version: database.version,
      fields: [
        { id: "title", name: "Wort", type: "text" },
        { id: "answer", name: "Antwort", type: "text" },
      ],
      views: [{ id: "study", name: "Lernen", type: "study", filters: [], sorts: [], default: true }],
    });
    await command({ action: "study.settings", pageId: id, settings: { version: 1, front: { field: "title" }, back: { field: "answer" }, ...settings } });
    return id;
  };
  // No AI quota rules (the AI states above leave a monthly limit of 1000 tokens).
  await command({ action: "admin.aiQuotas", rules: [] });
  await deck("biology", "Biologie", {});
  const atlas = await deck("atlas", "Atlas", { type: { fixed: "occlusion" } });
  const row = await command({ action: "row.create", pageId: atlas, cells: { title: "Welche Region ist markiert?", answer: "Aus dem Atlas, Seite 12" } });
  TOOLS.ids.atlasRow = row.id;
  const { diagramPng } = await import("../tests/helpers/png.ts");
  const upload = await api.post("/api/upload", { headers: { origin }, multipart: { pageId: atlas, file: { name: "atlas.png", mimeType: "image/png", buffer: diagramPng() } } });
  if (!upload.ok()) throw new Error(`upload: ${upload.status()} ${await upload.text()}`);
  const { url } = await upload.json();
  const masks = {
    v: 1,
    mode: "hide-all",
    masks: [
      { id: "0a000000-0000-4000-8000-000000000001", shape: "ellipse", x: 0.07, y: 0.17, w: 0.28, h: 0.44, label: "Norden" },
      { id: "0a000000-0000-4000-8000-000000000002", shape: "rect", x: 0.39, y: 0.11, w: 0.24, h: 0.32, label: "Hochland" },
      { id: "0a000000-0000-4000-8000-000000000003", shape: "rect", x: 0.69, y: 0.19, w: 0.24, h: 0.24, group: "0b000000-0000-4000-8000-000000000001", label: "Küste" },
      { id: "0a000000-0000-4000-8000-000000000004", shape: "polygon", x: 0, y: 0, w: 0, h: 0, points: [[0.07, 0.69], [0.33, 0.69], [0.33, 0.89], [0.07, 0.89]], group: "0b000000-0000-4000-8000-000000000001" },
      { id: "0a000000-0000-4000-8000-000000000005", shape: "ellipse", x: 0.41, y: 0.55, w: 0.32, h: 0.34 },
    ],
    texts: [{ id: "0c000000-0000-4000-8000-000000000001", x: 0.76, y: 0.62, text: "Meer", size: 0.06 }],
  };
  const attr = JSON.stringify(masks).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const { htmlState } = await import("../modules/document-model/document-server.ts");
  const { generation } = await (await api.get(`/api/pages/${atlas}/rows/${row.id}`)).json();
  await command({
    action: "row.document.sync",
    pageId: atlas,
    rowId: row.id,
    generation,
    update: Buffer.from(htmlState(`<p>Karte der Regionen</p><img src="${url}" alt="" data-occlusion="${attr}">`)).toString("base64"),
  });
};
const studyToolsPurge = async (command, ids, admin) => {
  const errors = [];
  for (const pageId of TOOLS.decks.slice()) {
    try {
      await command({ action: "page.delete", pageId });
      await command({ action: "page.purge", pageId });
      inDatabase(admin, (db) => {
        for (const table of ["review_log", "card_events", "card_states", "study_cards", "study_dirty", "study_prefs"]) db.prepare(`DELETE FROM ${table} WHERE page_id=?`).run(pageId);
      });
      TOOLS.decks.splice(TOOLS.decks.indexOf(pageId), 1);
    } catch (e) {
      errors.push(`${String(pageId)}: ${e?.message || e}`);
    }
  }
  if (errors.length) throw new Error(`study tool decks not purged: ${errors.join(" | ")}`);
};
const toolsDeck = async (page, ctx, key) => {
  await go(page, ctx, `#page=${TOOLS.ids[key]}`);
  await visible(page.getByRole("button", { name: ja("Start studying") }));
  await settle(page);
};
// The CSV import with pasted text: columns mapped, the preview, a line not imported.
const studyImport = async (page, ctx) => {
  await toolsDeck(page, ctx, "biology");
  await page.getByRole("button", { name: ja("Import cards") }).click();
  const wizard = page.getByRole("dialog", { name: ja("Import cards") });
  await wizard.locator("textarea").fill("Wort\tAntwort\nhola\thallo\nperro\tHund\ngato\t\nla casa\tdas Haus\nel libro con un título muy largo que no cabe en una sola línea\tdas Buch");
  await visible(wizard.locator(".study-import-preview"));
  await visible(wizard.locator(".study-import-errors"));
  await settle(page);
  return wizard;
};
// The Anki wizard with a package read: contents, sub-decks, note types and their fields.
const studyAnki = async (page, ctx) => {
  const { ankiPackage, sampleFixture } = await import("../tests/helpers/anki.fixture.ts");
  await go(page, ctx, "#study");
  await page.getByRole("button", { name: ja("Import from Anki") }).click();
  const wizard = page.getByRole("dialog", { name: ja("Import from Anki") });
  await wizard.getByLabel(ja("Anki file")).setInputFiles({ name: "Sprachen.apkg", mimeType: "application/octet-stream", buffer: await ankiPackage(sampleFixture()) });
  await visible(wizard.locator(".study-anki-notetype"), 60_000);
  await visible(wizard.locator(".study-anki-sample"));
  await settle(page);
  return wizard;
};
const studyAiDialog = async (page, ctx) => {
  await toolsDeck(page, ctx, "biology");
  await page.getByRole("button", { name: ja("Create with AI") }).click();
  const dialog = page.getByRole("dialog", { name: ja("Create flashcards with AI") });
  await visible(dialog.locator(".study-ai-estimate, .study-ai-field"));
  return dialog;
};
// "Mit KI erstellen" with pasted text, before proposing.
const studyAiText = async (page, ctx) => {
  const dialog = await studyAiDialog(page, ctx);
  await dialog.getByRole("radio", { name: ja("Paste text") }).check();
  await dialog.locator("textarea").fill("Die Mitochondrien erzeugen ATP. Der Zellkern enthält die DNA.");
  await visible(dialog.locator(".study-ai-estimate"));
  await settle(page);
  return dialog;
};
// The source a PDF: the file and its page range.
const studyAiFile = async (page, ctx) => {
  const dialog = await studyAiDialog(page, ctx);
  await dialog.getByRole("radio", { name: ja("PDF or file") }).check();
  await visible(dialog.locator(".study-ai-pages"));
  await dialog.locator(".study-ai-pages input[type=radio]").nth(1).check();
  await visible(dialog.locator(".study-ai-pages input[type=number]"));
  await settle(page);
};
// The proposed cards (the yes/no question unticked), the second one being edited.
const studyAiReview = async (page, ctx, edit = false) => {
  const dialog = await studyAiText(page, ctx);
  await dialog.locator(".modal-actions .primary").click();
  await visible(dialog.locator(".study-ai-head"), 30_000);
  await visible(dialog.locator(".study-ai-gap"));
  if (edit) await dialog.locator(".study-ai-list li").nth(2).getByRole("button", { name: ja("Edit") }).click();
  await settle(page);
};
// The image occlusion card in a session: asked, or revealed.
const studyOcclusion = async (page, ctx, reveal = false) => {
  await toolsDeck(page, ctx, "atlas");
  await page.getByRole("button", { name: ja("Start studying") }).click();
  const focus = page.locator(".study-focus");
  await visible(focus.locator(".occlusion-card .occlusion-mask.asked"));
  await visible(focus.locator(".occlusion-texts text"));
  if (reveal) {
    await focus.locator(".study-reveal").click();
    await visible(focus.locator(".occlusion-mask.open"));
  }
  await settle(page);
};
// The mask editor from the record's image, the grouped card chosen.
const studyOcclusionEditor = async (page, ctx, preview = false) => {
  await go(page, ctx, `#page=${TOOLS.ids.atlas}&row=${TOOLS.ids.atlasRow}`);
  const image = page.locator(".ProseMirror img").first();
  await visible(image);
  await image.click();
  await page.getByRole("button", { name: ja("More image actions") }).first().click();
  await page.getByRole("menuitem", { name: ja("Edit image occlusion (flashcards)") }).click();
  const editor = page.getByRole("dialog", { name: ja("Edit image occlusion") });
  await visible(editor.locator(".occlusion-edit-layer"));
  await editor.locator(".occlusion-pick").nth(2).click();
  await visible(editor.locator(".occlusion-handle"));
  if (preview) {
    await editor.getByRole("button", { name: ja("Preview of the card") }).click();
    await visible(editor.locator(".occlusion-preview .occlusion-card"));
  }
  await page.mouse.move(0, 0);
  await settle(page);
};
// Calls (Tailwind unit U4+, modules/calls/ui): a call of one person on a page
// of its own per state (a call left behind by an earlier state's closed tab
// never shows on the next one), with Chromium's fake camera and a silent
// fake microphone (style-snapshot.mjs), so the level meter stays dark. Calls
// are on for the workspace from the first of these states to the state after
// the last (instance-banners switches them off again).
const CALL_PAGES = new Map();
const callPage = async (command, ids, name) => {
  const page = await command({ action: "page.create", workspaceId: ids.workspaceId, spaceId: ids.spaceId, title: `Anruf ${name}`, kind: "document" });
  CALL_PAGES.set(name, page.id);
};
const callsSwitch = (command, ids, on) => command({ action: "workspace.modules", workspaceId: ids.workspaceId, [on ? "turnOn" : "turnOff"]: ["calls"] });
// The device check before joining (`join: false`), or the call joined right away (muted, camera off).
async function startCall(page, ctx, name, { join = true } = {}) {
  await page.context().grantPermissions(["microphone", "camera"], { origin: ctx.origin });
  await openDocument(page, ctx, CALL_PAGES.get(name));
  const start = page.locator(".call-start");
  await start.waitFor({ state: "attached", timeout: 30_000 });
  // Hidden in a phone's top bar: clicked from script.
  await start.evaluate((button) => button.click());
  await visible(page.locator(".pre-join"));
  await visible(page.locator(".dc-meter"));
  if (!join) return;
  await page.locator(".pre-join").getByRole("button", { name: ja("Join right away"), exact: true }).click();
  await visible(page.locator('.call-panel[data-call-status="joined"] .call-toolbar'));
}
const callTool = (page, label) => page.locator(".call-toolbar").getByRole("button", { name: ja(label), exact: true });
const callMenu = async (page, label, item) => {
  await callTool(page, label).click();
  await visible(page.locator(".call-popover"));
  if (item) {
    await page.locator(".call-popover").getByRole(/^(Raise hand|Lower hand)$/.test(item) ? "menuitem" : "menuitemcheckbox", { name: ja(item) }).click();
  }
};
const callTab = async (page, tab) => {
  await page.locator(`#call-tab-${tab}`).click();
  await visible(page.locator(`#call-tabpanel-${tab}`));
};
const callState = (name, open, extra = {}) => ({
  name,
  ...extra,
  async prepare(command, ids) {
    if (extra.first) await callsSwitch(command, ids, true);
    await callPage(command, ids, name);
  },
  open: (p, c) => open(p, c, name),
});
const CALL_STATES = [
  callState("call-prejoin", (p, c, n) => startCall(p, c, n, { join: false }), { first: true }),
  callState("call-prejoin-dark", (p, c, n) => startCall(p, c, n, { join: false }), { dark: true }),
  callState("phone-call-prejoin", (p, c, n) => startCall(p, c, n, { join: false }), { phone: true }),
  callState("call-prejoin-camera", async (p, c, n) => {
    await startCall(p, c, n, { join: false });
    await p.locator(".dc-toggle").nth(1).click();
    await visible(p.locator(".dc-video"));
  }),
  callState("call-prejoin-toggle-hover", async (p, c, n) => {
    await startCall(p, c, n, { join: false });
    await p.locator(".dc-toggle").first().hover();
  }),
  callState("call-joined", (p, c, n) => startCall(p, c, n)),
  callState("call-joined-dark", (p, c, n) => startCall(p, c, n), { dark: true }),
  callState("phone-call-joined", (p, c, n) => startCall(p, c, n), { phone: true }),
  callState("call-camera", async (p, c, n) => {
    await startCall(p, c, n);
    await callTool(p, "Camera on").click();
    await visible(p.locator(".call-tile.has-video video"));
  }),
  callState("call-tile-hover", async (p, c, n) => {
    await startCall(p, c, n);
    await p.locator(".call-frame").first().hover();
  }),
  callState("call-control-hover", async (p, c, n) => {
    await startCall(p, c, n);
    await callTool(p, "Leave").hover();
  }),
  callState("call-react-menu", async (p, c, n) => {
    await startCall(p, c, n);
    await callMenu(p, "React or raise your hand");
  }),
  callState("call-more-menu", async (p, c, n) => {
    await startCall(p, c, n);
    await callMenu(p, "More");
  }),
  callState("call-hand", async (p, c, n) => {
    await startCall(p, c, n);
    await callMenu(p, "React or raise your hand", "Raise hand");
    await visible(p.locator(".call-tile .call-badge.hand"));
  }),
  callState("call-settings", async (p, c, n) => {
    await startCall(p, c, n);
    await callMenu(p, "More", "Devices and settings");
    await p.getByRole("tab", { name: "Video and background" }).click();
    await visible(p.locator(".call-effects"));
  }),
  callState("call-settings-dark", async (p, c, n) => {
    await startCall(p, c, n);
    await callMenu(p, "More", "Devices and settings");
    await p.getByRole("tab", { name: "Video and background" }).click();
    await visible(p.locator(".call-effects"));
  }, { dark: true }),
  callState("call-audio-only", async (p, c, n) => {
    await startCall(p, c, n);
    await callMenu(p, "More", "Audio only");
    await visible(p.locator(".call-network"));
  }),
  callState("call-chat", async (p, c, n) => {
    await startCall(p, c, n);
    await callTab(p, "chat");
    const field = p.locator(".call-chat-form textarea");
    await field.fill("Hallo zusammen");
    await field.press("Enter");
    await visible(p.locator(".call-chat-list li"));
  }),
  callState("phone-call-chat", async (p, c, n) => {
    await startCall(p, c, n);
    await callTab(p, "chat");
    const field = p.locator(".call-chat-form textarea");
    await field.fill("Hallo zusammen");
    await field.press("Enter");
    await visible(p.locator(".call-chat-list li"));
  }, { phone: true }),
  callState("call-tools", async (p, c, n) => {
    await startCall(p, c, n);
    await callTab(p, "tools");
    await visible(p.locator(".call-feature-tools"));
  }),
  callState("call-tools-dark", async (p, c, n) => {
    await startCall(p, c, n);
    await callTab(p, "tools");
    await visible(p.locator(".call-feature-tools"));
  }, { dark: true }),
  callState("call-poll", async (p, c, n) => {
    await startCall(p, c, n);
    await callTab(p, "tools");
    const form = p.locator(".call-poll-form");
    await form.getByRole("textbox", { name: ja("Question"), exact: true }).fill("Mittag?");
    await form.getByRole("textbox", { name: ja("Answer {0}", 1), exact: true }).fill("Pizza");
    await form.getByRole("textbox", { name: ja("Answer {0}", 2), exact: true }).fill("Salat");
    await form.getByRole("button", { name: ja("Start poll"), exact: true }).click();
    const poll = p.locator(".call-poll");
    await visible(poll);
    await poll.getByRole("radio").first().check();
    await poll.getByRole("button", { name: ja("Vote"), exact: true }).click();
    await visible(poll.locator("progress"));
  }),
  callState("call-share", async (p, c, n) => {
    await startCall(p, c, n);
    await callTab(p, "tools");
    const share = p.locator(".call-feature-tools fieldset").filter({ has: p.locator("select") }).last();
    await share.locator("select").first().locator("option").first().waitFor({ state: "attached" });
    await p.waitForFunction(() => !document.querySelector(".call-feature-tools fieldset:last-of-type select")?.disabled);
    await share.locator("button.button").last().click();
    await visible(p.locator(".call-share-banner"));
  }),
  callState("call-gallery", async (p, c, n) => {
    await startCall(p, c, n);
    await p.getByRole("button", { name: ja("Switch to the gallery view"), exact: true }).click();
    await visible(p.locator(".call-view-grid"));
  }),
  callState("call-full", async (p, c, n) => {
    await startCall(p, c, n);
    await p.getByRole("button", { name: ja("Show large"), exact: true }).click();
    await visible(p.locator(".side-panel-call.call-full"));
  }),
  callState("call-full-dark", async (p, c, n) => {
    await startCall(p, c, n);
    await p.getByRole("button", { name: ja("Show large"), exact: true }).click();
    await visible(p.locator(".side-panel-call.call-full"));
  }, { dark: true }),
  callState("call-full-narrow", async (p, c, n) => {
    await startCall(p, c, n);
    await p.getByRole("button", { name: ja("Show large"), exact: true }).click();
    await visible(p.locator(".side-panel-call.call-full"));
  }, { width: 800 }),
  callState("call-full-camera", async (p, c, n) => {
    await startCall(p, c, n);
    await callTool(p, "Camera on").click();
    await p.getByRole("button", { name: ja("Show large"), exact: true }).click();
    await visible(p.locator(".side-panel-call.call-full .call-tile.has-video video"));
  }),
  callState("call-bar", async (p, c, n) => {
    await startCall(p, c, n);
    await p.getByRole("button", { name: ja("Show as a small bar"), exact: true }).click();
    await visible(p.locator(".call-bar"));
  }),
  callState("phone-call-bar", async (p, c, n) => {
    await startCall(p, c, n);
    await p.getByRole("button", { name: ja("Show as a small bar"), exact: true }).click();
    await visible(p.locator(".call-bar"));
  }, { phone: true }),
  callState("call-running-button", async (p, c, n) => {
    await startCall(p, c, n);
    await p.getByRole("button", { name: ja("Show as a small bar"), exact: true }).click();
    await visible(p.locator(".call-running.mine"));
    await p.locator(".call-running.mine").hover();
  }),
];

// Chat (Tailwind unit U4+, modules/chat/ui): the sidebar's section, the
// overview, a channel with its messages (a run of one person's, a mention,
// @channel, a page link, pictures, a file, a call note, what was made of a
// message, a reaction, a thread, a pin, an edit, the "Neu" line, a message
// sent later), a direct and a group conversation, a voice room, an archived
// channel, a call running and its announcement, the dialogs (new channel,
// new direct message, status, remind, channel settings and its icon). chatSeed
// (the first chat state's prepare) switches chat and calls on and adds two
// colleagues of fixed ids (their avatars' colours) as members; every message
// gets a fixed time in SQLite (the browser's clock is FIXED_TIME). Presence is
// answered in the page (who is online, away, in a call), the read marks and
// the typing signal never reach the server, so every state sees the same
// unread messages. chatOff (the last chat state's prepare) deletes the
// conversations, files, colleagues, audit rows and notices and switches the
// features back off: the states after them see the seed as before.
const CHAT = { off: [], audit: null, notices: null, me: "", alpha: "", archive: "", voice: "", direct: "", group: "", reply: "", workspace: "" };
const CHAT_BEN = "00000000-0000-4000-8000-0000000000b1";
const CHAT_CLARA = "00000000-0000-4000-8000-0000000000c1";
const chatSeed = async (command, ids, admin) => {
  const { api, origin } = admin;
  inDatabase(admin, (db) => {
    CHAT.audit = db.prepare("SELECT id FROM audit").all().map((r) => r.id);
    CHAT.notices = db.prepare("SELECT id FROM notifications").all().map((r) => r.id);
  });
  const boot = await (await api.get("/api/bootstrap")).json();
  CHAT.me = boot.user.id;
  CHAT.workspace = ids.workspaceId;
  const wanted = ["chat", "calls"];
  CHAT.off = wanted.filter((m) => (boot.modules?.workspaceOff ?? []).includes(m));
  await command({ action: "workspace.modules", workspaceId: ids.workspaceId, turnOn: wanted });
  inDatabase(admin, (db) => {
    const user = db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)");
    const member = db.prepare("INSERT INTO members VALUES(?,?,?)");
    for (const [id, name] of [
      [CHAT_BEN, "Ben Bauer"],
      [CHAT_CLARA, "Clara Conrad"],
    ]) {
      user.run(id, `snapshot:${id}`, name, `${name.split(" ")[0].toLowerCase()}@example.test`, Date.now());
      member.run(ids.workspaceId, id, "editor");
    }
  });
  const channel = async (data) => (await command({ action: "chat.channel.create", spaceId: ids.spaceId, ...data })).id;
  const send = async (data) => (await command({ action: "chat.send", ...data })).message;
  const upload = async (channelId, name, mimeType, buffer) => {
    const response = await api.post("/api/upload", { headers: { origin }, multipart: { purpose: "chat", channelId, file: { name, mimeType, buffer } } });
    if (!response.ok()) throw new Error(`chat upload ${name}: ${response.status()} ${await response.text()}`);
    return (await response.json()).id;
  };
  const alpha = await channel({ name: "projekt-alpha", topic: "Alles rund um den Start von Projekt Alpha" });
  await command({ action: "chat.channel.update", channelId: alpha, icon: "🚀", linkedPageId: ids.documentId });
  await channel({ name: "intern", private: true, members: [CHAT_BEN] });
  const voice = await channel({ name: "lounge", voice: true });
  const archive = await channel({ name: "archiv", topic: "Alte Absprachen" });
  const { diagramPng } = await import("../tests/helpers/png.ts");
  const picture = await upload(alpha, "skizze.png", "image/png", diagramPng(320, 200));
  const sheet = await upload(alpha, "zahlen.csv", "text/csv", Buffer.from(CSV));
  const m1 = await send({ channelId: alpha, text: `Hallo <@${CHAT_BEN}>, schau mal **hier**: <#page:${ids.documentId}>` });
  const m2 = await send({ channelId: alpha, text: `Danke <@${CHAT.me}>, mache ich gleich.` });
  const m3 = await send({ channelId: alpha, text: "Die Skizze vom Treffen:", attachments: [picture] });
  const m3b = await send({ channelId: alpha, text: "Und die Zahlen dazu." });
  const m4 = await send({ channelId: alpha, text: "<!channel> Kickoff am Montag um 10 Uhr – wer ist dabei?" });
  const m5 = await send({ channelId: alpha, text: "Kurz besprochen, Notizen folgen." });
  const m6 = await send({ channelId: alpha, text: "Die Zahlen als Tabelle.", attachments: [sheet] });
  const r1 = await send({ channelId: alpha, threadId: m4.id, text: "Bin dabei!" });
  const r2 = await send({ channelId: alpha, threadId: m4.id, alsoChannel: true, text: "Ich auch, mit zwei Gästen." });
  await command({ action: "chat.react", messageId: m1.id, emoji: "👍", on: true });
  await command({ action: "chat.pin", messageId: m4.id, on: true });
  await command({ action: "chat.edit", messageId: m3b.id, text: "Und die Zahlen dazu (Stand Oktober)." });
  await command({ action: "chat.schedule", channelId: alpha, text: "Erinnerung: Review am Freitag", sendAt: Date.now() + 86_400_000 });
  const old = await send({ channelId: archive, text: "Diese Absprachen gelten nicht mehr." });
  await command({ action: "chat.channel.update", channelId: archive, archived: true });
  const direct = (await command({ action: "chat.dm.open", workspaceId: ids.workspaceId, userIds: [CHAT_BEN] })).id;
  const d1 = await send({ channelId: direct, text: "Hast du kurz Zeit?" });
  const d2 = await send({ channelId: direct, text: "Ja, gleich nach dem Termin." });
  const group = (await command({ action: "chat.dm.open", workspaceId: ids.workspaceId, userIds: [CHAT_BEN, CHAT_CLARA] })).id;
  const g1 = await send({ channelId: group, text: "Mittag um zwölf?" });
  await command({ action: "chat.status", emoji: "🌴", text: "Im Urlaub" });
  inDatabase(admin, (db) => {
    const at = (m, local, author = null) => m && db.prepare("UPDATE chat_messages SET created_at=?, author_id=COALESCE(?, author_id) WHERE id=?").run(BERLIN(local), author, m.id);
    at(m1, "2026-10-14T16:05");
    at(m2, "2026-10-14T16:07", CHAT_BEN);
    at(m3, "2026-10-14T16:20");
    at(m3b, "2026-10-14T16:21");
    at(m4, "2026-10-15T09:02", CHAT_BEN);
    at(m5, "2026-10-15T09:05", CHAT_BEN);
    at(m6, "2026-10-15T09:12", CHAT_BEN);
    at(r1, "2026-10-15T09:10");
    at(r2, "2026-10-15T09:15", CHAT_BEN);
    at(old, "2026-09-30T14:00");
    at(d1, "2026-10-15T08:40", CHAT_BEN);
    at(d2, "2026-10-15T08:45");
    at(g1, "2026-10-14T11:30", CHAT_CLARA);
    db.prepare("UPDATE chat_messages SET call_id=? WHERE id=?").run("00000000-0000-4000-8000-00000000ca11", m5.id);
    db.prepare("UPDATE chat_messages SET edited_at=? WHERE id=?").run(BERLIN("2026-10-14T16:30"), m3b.id);
    db.prepare("UPDATE chat_messages SET last_reply_at=? WHERE id=?").run(BERLIN("2026-10-15T09:15"), m4.id);
    db.prepare("INSERT INTO chat_reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)").run(m1.id, CHAT_BEN, "👍", Date.now());
    db.prepare("INSERT INTO chat_reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)").run(m1.id, CHAT_CLARA, "🎉", Date.now());
    db.prepare("INSERT INTO chat_links(message_id,page_id,row_id,created_by,created_at) VALUES(?,?,?,?,?)").run(m6.id, ids.documentId, null, CHAT.me, Date.now());
    // Far ahead of the server's real clock: its worker sends what is due, the page shows the date.
    db.prepare("UPDATE chat_scheduled SET send_at=? WHERE channel_id=?").run(BERLIN("2099-10-16T09:00"), alpha);
    // Unread for oneself: Ben's messages from Thursday on; Ben read one's last direct message.
    const read = db.prepare("INSERT INTO chat_reads(channel_id,user_id,read_seq,updated_at) VALUES(?,?,?,?) ON CONFLICT(channel_id,user_id) DO UPDATE SET read_seq=excluded.read_seq");
    read.run(alpha, CHAT.me, m3b.seq, Date.now());
    read.run(direct, CHAT.me, d2.seq, Date.now());
    read.run(direct, CHAT_BEN, d2.seq, Date.now());
    read.run(group, CHAT.me, 0, Date.now());
    for (const [id, local] of [
      [alpha, "2026-10-15T09:15"],
      [archive, "2026-09-30T14:00"],
      [direct, "2026-10-15T08:45"],
      [group, "2026-10-14T11:30"],
    ])
      db.prepare("UPDATE chat_channels SET last_message_at=? WHERE id=?").run(BERLIN(local), id);
  });
  Object.assign(CHAT, { alpha, archive, voice, direct, group, reply: r1.id });
};
// The features off again; the conversations with all that hangs on them, the
// files sent in them, the colleagues and one's status; then the audit rows and
// notices made since chatSeed.
const chatOff = (command, ids, admin) =>
  meetingsSteps([
    // The notices first: they point at Ben and Clara, removed with the conversations.
    [
      "audit and notices",
      async () =>
        inDatabase(admin, (db) => {
          for (const [table, before] of [["audit", CHAT.audit], ["notifications", CHAT.notices]]) {
            if (!before) continue;
            const old = new Set(before);
            for (const { id } of db.prepare(`SELECT id FROM ${table}`).all()) if (!old.has(id)) db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
          }
        }),
    ],
    [
      "conversations",
      async () =>
        inDatabase(admin, (db) => {
          const channels = db.prepare("SELECT id FROM chat_channels WHERE workspace_id=?").all(CHAT.workspace).map((r) => r.id);
          for (const channel of channels) {
            const messages = db.prepare("SELECT id FROM chat_messages WHERE channel_id=?").all(channel).map((r) => r.id);
            for (const message of messages)
              for (const table of ["chat_attachments", "chat_reactions", "chat_links", "chat_reminders"]) db.prepare(`DELETE FROM ${table} WHERE message_id=?`).run(message);
            for (const table of ["chat_messages", "chat_reads", "chat_members", "chat_admins", "chat_scheduled"]) db.prepare(`DELETE FROM ${table} WHERE channel_id=?`).run(channel);
            db.prepare("DELETE FROM files WHERE chat_channel_id=?").run(channel);
            db.prepare("DELETE FROM chat_channels WHERE id=?").run(channel);
          }
          db.prepare("DELETE FROM user_status WHERE user_id IN (?,?,?)").run(CHAT.me, CHAT_BEN, CHAT_CLARA);
          for (const id of [CHAT_BEN, CHAT_CLARA]) {
            db.prepare("DELETE FROM members WHERE user_id=?").run(id);
            db.prepare("DELETE FROM users WHERE id=?").run(id);
          }
        }),
    ],
    ["features off", async () => CHAT.off.length && (await command({ action: "workspace.modules", workspaceId: ids.workspaceId, turnOff: CHAT.off }))],
  ]);
// In the page: who is online (Ben, with a status), in a call and not to be
// disturbed (Clara); no read marks or typing signals to the server; a call of
// the conversation (`call`: the running call's people, [] for none, null: no
// answer of the server's own); the voice room with people in it (`voice`).
const chatRoutes = async (page, { call = null, voice = false, noDirect = false } = {}) => {
  await page.route(/\/api\/chat\/presence\b/, (route) =>
    route.fulfill({
      json: {
        people: {
          [CHAT_BEN]: { state: "online", status: { emoji: "🎧", text: "Konzentriert" } },
          [CHAT_CLARA]: { state: "away", call: true, dnd: true },
        },
      },
    }),
  );
  await page.route("**/api/command", (route) => {
    const action = route.request().postDataJSON()?.action;
    return action === "chat.read" || action === "chat.typing" ? route.fulfill({ json: { ok: true } }) : route.fallback();
  });
  if (call)
    await page.route(/\/api\/calls\/state\b/, (route) =>
      route.fulfill({ json: { right: "speak", call: call.length ? { id: "00000000-0000-4000-8000-00000000ca11", people: call.map((name, i) => ({ id: `p${i}`, name })) } : null } }),
    );
  if (voice || noDirect)
    await page.route(/\/api\/chat\/channels\b/, async (route) => {
      const response = await route.fetch();
      const list = await response.json();
      if (voice) for (const c of list.channels ?? []) if (c.id === CHAT.voice) c.voicePeople = [{ id: CHAT_BEN, name: "Ben Bauer" }, { id: CHAT_CLARA, name: "Clara Conrad" }];
      if (noDirect) list.direct = [];
      await route.fulfill({ response, json: list });
    });
};
const chatOpen = async (page, ctx, hash, ready, routes) => {
  await chatRoutes(page, routes);
  await go(page, ctx, hash);
  await visible(ready(page));
  await settle(page);
};
const chatMessages = (page) => page.locator("[data-chat-channel] [role=log]").first();
const chatMessage = (page, text) => page.locator("[data-chat-message]").filter({ hasText: text }).first();
const chatOverview = (page, ctx, routes) => chatOpen(page, ctx, "#chat", (p) => p.getByRole("heading", { level: 1, name: ja("Chat") }), routes);
const chatChannel = async (page, ctx, id = CHAT.alpha, routes) => {
  await chatOpen(page, ctx, `#chat/${id}`, (p) => p.locator(`[data-chat-channel="${id}"] [data-chat-message]`), routes);
  // The scheduled message's bar comes after the list scrolled to its end, which kept or
  // lost that bar's height (24px) by timing: wait for it, then scroll to the end again.
  if (id === CHAT.alpha) await visible(page.locator("[data-chat-channel] details"));
  await chatMessages(page).evaluate((list) => list.scrollTo(0, list.scrollHeight));
  await stillFor(page, 700);
};
// The read mark's timer (600 ms after opening) clears the badge in the tab.
const stillFor = (page, ms) => page.waitForTimeout(ms);
const chatTools = async (page, ctx, text = "Kickoff am Montag") => {
  await chatChannel(page, ctx);
  await chatMessage(page, text).hover();
  await visible(chatMessage(page, text).getByRole("toolbar"));
};
const chatMenu = async (page, ctx, text) => {
  await chatTools(page, ctx, text);
  await chatMessage(page, text).getByRole("button", { name: ja("More actions") }).click();
  await visible(page.getByRole("menu"));
};
const chatComposer = (page) => page.locator("[data-chat-channel] > section textarea").last();
const chatThread = (page, ctx) => chatOpen(page, ctx, `#chat/${CHAT.alpha}/${CHAT.reply}`, (p) => p.locator("[data-chat-channel] aside [data-chat-message]"));
const chatSettings = async (page, ctx, section) => {
  await chatChannel(page, ctx);
  await page.getByRole("button", { name: ja("Conversation settings") }).click();
  const dialog = page.getByRole("dialog");
  await visible(dialog);
  if (section) await dialog.getByRole("tab", { name: ja(section) }).click();
  await settle(page);
  return dialog;
};
const chatDialog = async (page, ctx, name) => {
  await chatOverview(page, ctx);
  await page.getByRole("button", { name: ja(name), exact: true }).click();
  await visible(page.getByRole("dialog"));
  await settle(page);
};
// Capture (Tailwind unit U4+, modules/capture/ui): the share-target page
// (standalone), the quick capture with and without the AI improve preview,
// the inbox sorter (item, destination picker, rules, AI compare), the start
// splash and start screen on a phone, and the clipper and inbound-mail
// settings. Prepares: a capture target database, a capture inbox with a
// rule, AI on for the improve and compare states and off again after them,
// and the start screen set to capture (restored by the clipper state). A
// filtered run (--only) still runs every state's prepare first (the runner
// in style-snapshot.mjs prepares, then filters), so these prepares rely on
// that order, not on the selected states alone.
const captureTargetPrepare = async (command, ids) => {
  await command({ action: "capture.target", workspaceId: ids.workspaceId, pageId: ids.databaseId });
};
// setup-restore's prepare sets demo_until (its states show the setup screen
// with no account); the AI settings and the inbound-mail list refuse demo
// accounts, so the capture prepares clear it again (workspace-look's
// prepare does the same at the end of the run).
const captureDemoClear = (admin) => {
  if (admin?.data) inDatabase(admin, (db) => db.prepare("UPDATE users SET demo_until=NULL").run());
};
const captureAiPrepare = async (command, ids, admin) => {
  captureDemoClear(admin);
  await aiOn(command, ids);
  await captureTargetPrepare(command, ids);
};
const captureOffPrepare = async (command, ids, admin) => {
  captureDemoClear(admin);
  await aiOff(command);
  await captureTargetPrepare(command, ids);
};
const captureInboxPrepare = async (command, ids) => {
  if (ids.captureInboxId) return;
  const inbox = await command({ action: "page.create", workspaceId: ids.workspaceId, spaceId: ids.spaceId, title: "Eingang Sortieren", kind: "database" });
  const finance = await command({ action: "page.create", workspaceId: ids.workspaceId, spaceId: ids.spaceId, title: "Finanzen Sortieren", kind: "database" });
  await command({ action: "capture.target", workspaceId: ids.workspaceId, pageId: inbox.id });
  await command({ action: "inbox.rules", workspaceId: ids.workspaceId, rules: [{ id: "cap-sort-1", field: "title", contains: "rechnung", target: `page:${finance.id}` }] });
  await command({ action: "capture.record", pageId: inbox.id, title: "Stromrechnung März", text: "Bis Freitag zahlen" });
  await command({ action: "capture.record", pageId: inbox.id, title: "Idee Startseite", text: "Neues Bild oben" });
  ids.captureInboxId = inbox.id;
  ids.captureFinanceId = finance.id;
};
const captureInboxAiPrepare = async (command, ids, admin) => {
  captureDemoClear(admin);
  await aiOn(command, ids);
  await captureInboxPrepare(command, ids);
};
const captureInboxOffPrepare = async (command, ids, admin) => {
  captureDemoClear(admin);
  await aiOff(command);
  await captureInboxPrepare(command, ids);
};
// In the capture database picker: choose a database other than the default,
// so the "use as default" checkbox shows. The Select is a native select
// under its list, so it takes selectOption by value.
const capturePickOtherDatabase = async (page, ctx, scope) => {
  const combo = scope.getByRole("combobox", { name: ja("Database") });
  await visible(combo);
  const targets = await (await page.request.get(`${ctx.origin}/api/capture?workspace=${ctx.ids.workspaceId}`)).json();
  const other = targets.databases.find((d) => d.id !== ctx.ids.databaseId);
  await combo.selectOption(other.id);
  await visible(scope.getByRole("checkbox", { name: ja("Use as default for capturing") }));
};
const captureShare = async (page, ctx) => {
  await page.goto(`${ctx.origin}/share-target?title=${encodeURIComponent("Artikel zum Teilen")}&text=${encodeURIComponent("Markierter Satz aus einer anderen App.")}&url=${encodeURIComponent("https://example.org/artikel")}`);
  await visible(page.getByRole("heading", { name: ja("Save to Flowplan") }));
  await visible(page.getByRole("checkbox", { name: ja("Include article text") }));
  await settle(page);
};
const captureShareRecord = async (page, ctx) => {
  await captureShare(page, ctx);
  await page.getByRole("radio", { name: ja("As a record") }).click();
  await capturePickOtherDatabase(page, ctx, page);
  await settle(page);
};
// The article label's <small>: its word count once /api/clip answered, and
// "loading …" while the clip is held back (no state clicked the checkbox
// before, so the <small> never rendered in the snapshot).
const captureShareArticle = async (page, ctx) => {
  await page.route("**/api/clip", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ html: "<p>Artikel</p>", words: 1234, title: "Artikel zum Teilen" }) }),
  );
  await captureShare(page, ctx);
  await page.getByRole("checkbox", { name: ja("Include article text") }).click();
  await visible(page.locator("label.share-target-article small"));
  await settle(page);
};
const captureShareArticleLoading = async (page, ctx) => {
  await page.route("**/api/clip", () => {});
  await captureShare(page, ctx);
  await page.getByRole("checkbox", { name: ja("Include article text") }).click();
  await visible(page.locator("label.share-target-article small"));
  await settle(page);
};
const captureQuickDialog = async (page, ctx) => {
  await page.goto(`${ctx.origin}/#capture`);
  const dialog = page.getByRole("dialog", { name: ja("Capture") });
  await visible(dialog);
  await visible(dialog.getByRole("combobox", { name: ja("Database") }));
  return dialog;
};
const captureQuickFill = async (dialog) => {
  await dialog.getByLabel(ja("Title"), { exact: true }).fill("einkauf morgen");
  await dialog.getByLabel(ja("Text"), { exact: true }).fill("milch brot #einkauf https://example.org/liste");
};
const captureQuick = async (page, ctx) => {
  const dialog = await captureQuickDialog(page, ctx);
  await captureQuickFill(dialog);
  await capturePickOtherDatabase(page, ctx, dialog);
  await settle(page);
};
const captureQuickAi = async (page, ctx) => {
  const dialog = await captureQuickDialog(page, ctx);
  await captureQuickFill(dialog);
  await visible(dialog.getByRole("button", { name: ja("Improve text") }));
  await settle(page);
};
const captureQuickPreview = async (page, ctx) => {
  const dialog = await captureQuickDialog(page, ctx);
  await captureQuickFill(dialog);
  await dialog.getByRole("button", { name: ja("Improve text") }).click();
  const region = dialog.getByRole("region", { name: ja("AI suggestion") });
  await visible(region.locator(".quick-capture-preview-text"));
  await settle(page);
};
const captureInboxDialog = async (page, ctx) => {
  await go(page, ctx, `#page=${ctx.ids.captureInboxId}`);
  await page.getByRole("button", { name: ja("Sort the inbox") }).click();
  const dialog = page.getByRole("dialog", { name: ja("Sort the inbox") });
  await visible(dialog);
  await visible(dialog.locator(".inbox-sort-destination"));
  return dialog;
};
const captureInboxSort = async (page, ctx) => {
  await captureInboxDialog(page, ctx);
  await settle(page);
};
const captureInboxPicker = async (page, ctx) => {
  const dialog = await captureInboxDialog(page, ctx);
  await dialog.getByRole("button", { name: ja("Change destination") }).click();
  await visible(dialog.getByRole("combobox", { name: ja("Search destination") }));
  await settle(page);
};
const captureInboxRules = async (page, ctx) => {
  const dialog = await captureInboxDialog(page, ctx);
  await dialog.getByRole("button", { name: ja("Rules") }).click();
  await visible(dialog.getByRole("combobox", { name: ja("Where to look") }).first());
  await dialog.getByRole("button", { name: ja("Add rule") }).click();
  await settle(page);
};
const captureInboxCompare = async (page, ctx) => {
  const queue = await (await page.request.get(`${ctx.origin}/api/capture/sort?page=${ctx.ids.captureInboxId}`)).json();
  const target = queue.destinations.find((d) => !d.disabled)?.value || "";
  await page.route("**/api/ai/inbox/suggest", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ suggestion: { target, title: "Stromrechnung Mai", content: "Bis Freitag zahlen, bitte." } }) }),
  );
  const dialog = await captureInboxDialog(page, ctx);
  await visible(
    dialog
      .getByRole("checkbox", { name: ja("Use the new title") })
      .or(dialog.getByRole("checkbox", { name: ja("Use the cleaned-up content (the current one stays as a version)") })),
  );
  await settle(page);
};
const captureStartPrepare = async (command, ids) => {
  await command({ action: "profile.startScreen", startScreen: "capture" });
  await captureTargetPrepare(command, ids);
};
const captureStartOffPrepare = async (command, ids, admin) => {
  captureDemoClear(admin);
  await command({ action: "profile.startScreen", startScreen: "home" });
};
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const captureStartSplash = async (page, ctx) => {
  // The splash as the server sends it, before the scripts take over: the
  // chunks are held back (tests/browser/brand-mark-loading.spec.ts).
  await page.route(/\/assets\/.*\.js(\?.*)?$/, () => {});
  await page.goto(`${ctx.origin}/`, { waitUntil: "commit" });
  await visible(page.locator(".start-splash"));
};
const captureStartScreen = async (page, ctx) => {
  await page.goto(`${ctx.origin}/`);
  const main = page.getByRole("main", { name: ja("Capture") });
  await visible(main.getByLabel(ja("Title"), { exact: true }));
  await main.getByLabel(ja("Title"), { exact: true }).fill("Gedanke unterwegs");
  await settle(page);
};
const captureClipper = async (page, ctx) => {
  await go(page, ctx, "#settings/clipper");
  await visible(page.locator(".clipper-settings"));
  await settle(page);
};
// The inbound-mail card is expert level (settings-sections.ts): shown only
// at that level, so the prepare raises the person's level (the look states
// after this block open a document, not settings).
const captureInboundPrepare = async (command, ids, admin) => {
  captureDemoClear(admin);
  await command({ action: "profile.settingsLevel", level: "expert" });
};
const captureInboundMail = async (page, ctx) => {
  await go(page, ctx, "#settings/workspace");
  await visible(page.getByText(ja("Inbound e-mail")).first());
  const create = page.getByRole("button", { name: ja("Create address") }).first();
  await visible(create);
  await create.click();
  await visible(page.getByLabel(ja("Target of the e-mails")));
  await settle(page);
};
export const STATES = [
  // The visual tests' screens.
  { name: "home", open: (p, c) => go(p, c, "#home") },
  { name: "home-dark", dark: true, open: (p, c) => go(p, c, "#home") },
  {
    name: "command-palette",
    open: async (p, c) => {
      await go(p, c, "#home");
      await p.keyboard.press("ControlOrMeta+k");
      await p.getByLabel(ja("Search or command")).fill("Pro");
      await visible(p.getByRole("dialog", { name: ja("Quick search") }).getByText("Projektbriefing"));
    },
  },
  { name: "settings-home", open: (p, c) => go(p, c, "#settings") },
  { name: "settings-account", open: (p, c) => go(p, c, "#settings/account") },
  { name: "settings-workspace", open: (p, c) => go(p, c, "#settings/workspace") },
  { name: "settings-appearance", open: (p, c) => go(p, c, "#settings/appearance") },
  { name: "phone-home", phone: true, open: (p, c) => go(p, c, "#home") },
  { name: "phone-settings-home", phone: true, open: (p, c) => go(p, c, "#settings") },
  // Settings (Tailwind unit U4+, modules/settings/ui: the screen's layout and
  // sidebar): the sidebar's search with and without results, a folded group,
  // a link and the fold-all button hovered, the instance's overview, dark,
  // and on phones a section alone and a folded group of the list.
  { name: "settings-nav-search", open: (p, c) => settingsNavSearch(p, c, "API") },
  { name: "settings-nav-search-empty", open: (p, c) => settingsNavSearch(p, c, "zzzz") },
  { name: "settings-nav-folded", open: (p, c) => settingsNavFold(p, c) },
  { name: "phone-settings-nav-folded", phone: true, open: (p, c) => settingsNavFold(p, c) },
  {
    name: "settings-nav-hover",
    open: async (p, c) => {
      await go(p, c, "#settings/account");
      await settingsNav(p).getByRole("link").nth(3).hover();
    },
  },
  {
    name: "settings-nav-fold-all-hover",
    open: async (p, c) => {
      await go(p, c, "#settings");
      await settingsNav(p).locator(".sv-side-fold-all").hover();
    },
  },
  { name: "settings-instance", open: (p, c) => go(p, c, "#settings/instance") },
  { name: "settings-account-dark", dark: true, open: (p, c) => go(p, c, "#settings/account") },
  { name: "phone-settings-home-dark", phone: true, dark: true, open: (p, c) => go(p, c, "#settings") },
  { name: "phone-settings-account", phone: true, open: (p, c) => go(p, c, "#settings/account") },
  // Settings, part 2 (modules/settings/ui/start.tsx, previews.tsx): the start
  // page dark, wide (four workspace tiles a row), with its search, a tile, a
  // ring and a row hovered; the instance's overview dark, on a phone and a
  // tile hovered; the page preview dark, on a phone, with the icon inline,
  // full width and done tasks not struck (and the start page's thumbnail so);
  // each channel of the notification preview, a channel hovered, muted; the
  // usage rings dark and on a phone; the instance's storage chart dark.
  { name: "settings-home-dark", dark: true, open: (p, c) => settingsStart(p, c) },
  { name: "settings-home-wide", width: 1700, open: (p, c) => settingsStart(p, c) },
  {
    name: "settings-home-search",
    open: async (p, c) => {
      await settingsStart(p, c);
      await p.locator(".sv-start").getByRole("searchbox", { name: ja("Search settings") }).fill("API");
      await settle(p);
    },
  },
  {
    name: "settings-home-tile-hover",
    open: async (p, c) => {
      await settingsStart(p, c);
      await p.locator(".sv-start-tile").first().hover();
    },
  },
  {
    name: "settings-home-ring-hover",
    open: async (p, c) => {
      await settingsStart(p, c);
      await p.locator(".sv-start-ring").first().hover();
    },
  },
  {
    name: "settings-home-row-hover",
    open: async (p, c) => {
      await settingsStart(p, c);
      await p.locator(".sv-start-setup a").nth(1).hover();
    },
  },
  { name: "monitoring-worker-history", open: monitoringWorkerHistory() },
  { name: "monitoring-worker-history-empty", open: monitoringWorkerHistory(true) },
  { name: "monitoring-worker-history-dark", dark: true, open: monitoringWorkerHistory() },
  { name: "phone-monitoring-worker-history", phone: true, open: monitoringWorkerHistory() },
  { name: "monitoring-usage-cards-wide", width: 1800, open: monitoringUsageCards() },
  { name: "monitoring-usage-cards-dark", dark: true, open: monitoringUsageCards() },
  { name: "phone-monitoring-usage-cards", phone: true, open: monitoringUsageCards() },
  { name: "monitoring-usage-cards-empty", open: monitoringUsageCards(true) },
  { name: "monitoring-advice", open: monitoringAdvice() },
  { name: "monitoring-advice-settings", open: monitoringAdviceSettings() },
  { name: "monitoring-advice-settings-dirty", open: monitoringAdviceSettings("dirty") },
  { name: "monitoring-advice-settings-reset", open: monitoringAdviceSettings("reset") },
  { name: "phone-monitoring-advice-settings", phone: true, open: monitoringAdviceSettings() },
  { name: "monitoring-advice-empty", open: monitoringAdvice(true) },
  { name: "monitoring-advice-dark", dark: true, open: monitoringAdvice() },
  { name: "phone-monitoring-advice", phone: true, open: monitoringAdvice() },
  { name: "monitoring-queues", open: monitoringQueues() },
  { name: "monitoring-queues-empty", open: monitoringQueues(true) },
  { name: "monitoring-queues-dark", dark: true, open: monitoringQueues() },
  { name: "phone-monitoring-queues", phone: true, open: monitoringQueues() },
  { name: "monitoring-restarts", open: monitoringRestarts() },
  { name: "monitoring-restarts-expanded", open: monitoringRestarts("expanded") },
  { name: "monitoring-restarts-filtered", open: monitoringRestarts("filtered") },
  { name: "monitoring-restarts-dark", dark: true, open: monitoringRestarts("expanded") },
  { name: "phone-monitoring-restarts", phone: true, open: monitoringRestarts("expanded") },
  { name: "monitoring-recent", open: monitoringEvents() },
  { name: "monitoring-recent-dark", dark: true, open: monitoringEvents() },
  { name: "phone-monitoring-recent", phone: true, open: monitoringEvents() },
  { name: "monitoring-recent-empty", open: monitoringEvents("empty") },
  { name: "monitoring-events-filtered", open: monitoringEvents("filtered") },
  { name: "monitoring-health-wide", width: 1800, open: monitoringHealth() },
  { name: "monitoring-health-dark", dark: true, open: monitoringHealth(false, true) },
  { name: "phone-monitoring-health", phone: true, open: monitoringHealth() },
  { name: "monitoring-health-calls", open: monitoringHealth(true) },
  { name: "phone-monitoring-health-calls", phone: true, width: 340, open: monitoringHealth(true) },
  { name: "monitoring-server-wide", width: 1800, open: monitoringServer() },
  { name: "monitoring-server-dark", dark: true, open: monitoringServer() },
  { name: "phone-monitoring-server", phone: true, open: monitoringServer() },
  { name: "monitoring-server-empty", open: monitoringServer(true) },
  { name: "monitoring-traffic-wide", width: 1800, open: monitoringTraffic() },
  { name: "monitoring-traffic-dark", dark: true, open: monitoringTraffic() },
  { name: "phone-monitoring-traffic", phone: true, open: monitoringTraffic() },
  { name: "monitoring-traffic-empty", open: monitoringTraffic(true) },
  { name: "monitoring-figures-wide", width: 1800, open: monitoringFigures("wide") },
  { name: "monitoring-figures-dark", dark: true, open: monitoringFigures("dark") },
  { name: "phone-monitoring-figures-rtl", phone: true, width: 320, open: monitoringFigures("rtl") },
  { name: "phone-monitoring-figures", phone: true, open: monitoringFigures("phone") },
  { name: "settings-tabs-hover-focus", open: settingsTabsState("hover-focus") },
  { name: "settings-tabs-security-dark", dark: true, open: settingsTabsState("security") },
  { name: "phone-settings-tabs-last", phone: true, open: settingsTabsState("phone") },
  { name: "settings-live-hover", open: livePanelsState("hover") },
  { name: "settings-live-dark", dark: true, open: livePanelsState("dark") },
  { name: "phone-settings-live-collapsed", phone: true, open: livePanelsState("collapsed") },
  { name: "phone-settings-live-expanded", phone: true, open: livePanelsState("expanded") },
  { name: "settings-instance-dark", dark: true, open: (p, c) => settingsStart(p, c, "#settings/instance") },
  { name: "phone-settings-instance", phone: true, open: (p, c) => settingsStart(p, c, "#settings/instance") },
  {
    name: "settings-instance-tile-hover",
    open: async (p, c) => {
      await settingsStart(p, c, "#settings/instance");
      await p.locator(".sv-start-tile").nth(1).hover();
    },
  },
  { name: "settings-appearance-dark", dark: true, open: (p, c) => go(p, c, "#settings/appearance") },
  { name: "phone-settings-appearance", phone: true, open: (p, c) => go(p, c, "#settings/appearance") },
  {
    name: "settings-appearance-inline",
    prepare: (command) => pagePrefs(command, { pageIcon: "inline", fullWidthPages: true, strikeDoneTasks: false }),
    open: (p, c) => go(p, c, "#settings/appearance"),
  },
  {
    name: "settings-home-inline",
    // Its own prepare: with --only it must not rely on the state above.
    prepare: (command) => pagePrefs(command, { pageIcon: "inline", fullWidthPages: true, strikeDoneTasks: false }),
    open: (p, c) => settingsStart(p, c),
  },
  { name: "settings-notify-inbox", prepare: (command) => pagePrefs(command), open: (p, c) => notifyChannel(p, c, "In the app") },
  { name: "settings-notify-email", open: (p, c) => notifyChannel(p, c, "E-mail") },
  { name: "settings-notify-chat", open: (p, c) => notifyChannel(p, c, "Chat app") },
  { name: "phone-settings-notify-email", phone: true, open: (p, c) => notifyChannel(p, c, "E-mail") },
  { name: "settings-notify-dark", dark: true, open: (p, c) => notifyChannel(p, c) },
  {
    name: "settings-notify-tab-hover",
    open: async (p, c) => {
      const tabs = await notifyChannel(p, c);
      await tabs.getByRole("tab", { name: ja("E-mail"), exact: true }).hover();
    },
  },
  {
    name: "settings-notify-muted",
    prepare: (command) => command({ action: "notification.prefs", kind: "mention", push: false }),
    open: (p, c) => notifyChannel(p, c),
  },
  {
    name: "settings-usage-dark",
    dark: true,
    prepare: (command) => command({ action: "notification.prefs", kind: "mention", push: true }),
    open: (p, c) => go(p, c, "#settings/usage"),
  },
  { name: "phone-settings-usage", phone: true, open: (p, c) => go(p, c, "#settings/usage") },
  { name: "admin-storage-dark", dark: true, open: (p, c) => settingsSection(p, c, "#settings/instance/storage/space", "#contents dl") },
  // Settings, part 3 (modules/settings/ui/shell.tsx): the search's tiles dark,
  // on a phone (one list), a tile hovered and reached by keyboard, the
  // usage tile with its bars and a tile above the person's level; a
  // section's page dark on a phone, and the users' section (its own grid,
  // app/admin-users.css) with the refresh button, on a phone too.
  { name: "settings-search-dark", dark: true, open: (p, c) => settingsSearch(p, c, "API") },
  { name: "phone-settings-search", phone: true, open: (p, c) => settingsSearch(p, c, "API") },
  { name: "phone-settings-search-dark", phone: true, dark: true, open: (p, c) => settingsSearch(p, c, "API") },
  {
    name: "settings-search-tile-hover",
    open: async (p, c) => {
      await settingsSearch(p, c, "API");
      await p.locator(".settings-results .settings-tile").first().hover();
    },
  },
  {
    name: "settings-search-tile-focus",
    open: async (p, c) => {
      await settingsSearch(p, c, "API");
      await p.keyboard.press("Tab");
      await visible(p.locator(".settings-results .settings-tile:focus-visible"));
    },
  },
  {
    name: "phone-settings-search-tile-focus",
    phone: true,
    open: async (p, c) => {
      await settingsSearch(p, c, "API");
      await p.keyboard.press("Tab");
      await visible(p.locator(".settings-results .settings-tile:focus-visible"));
    },
  },
  { name: "settings-search-usage", open: (p, c) => settingsSearch(p, c, ja("Storage & AI"), ".settings-tile[data-section=usage]") },
  { name: "phone-settings-search-usage", phone: true, open: (p, c) => settingsSearch(p, c, ja("Storage & AI"), ".settings-tile[data-section=usage]") },
  { name: "settings-search-level", open: (p, c) => settingsSearch(p, c, "e2ee", ".settings-tile .level-dot") },
  { name: "phone-settings-account-dark", phone: true, dark: true, open: (p, c) => go(p, c, "#settings/account") },
  { name: "admin-users", open: (p, c) => settingsSection(p, c, "#settings/instance/users", ".admin-users-head") },
  { name: "phone-admin-users", phone: true, open: (p, c) => settingsSection(p, c, "#settings/instance/users", ".admin-users-head") },
  {
    name: "phone-drawer-dark",
    phone: true,
    dark: true,
    open: async (p, c) => {
      await go(p, c, "#home");
      await p.locator(".mobile-tab-bar").getByRole("button", { name: ja("Open navigation"), exact: true }).click();
      await visible(p.locator("aside.sidebar"));
    },
  },
  {
    name: "sign-in",
    signedOut: true,
    open: async (p, c) => {
      await p.goto(`${c.origin}/login`);
      await visible(p.locator(".login-ways:not([data-pending])"));
    },
  },
  { name: "document", open: (p, c) => openDocument(p, c) },
  { name: "document-en", locale: "en-US", open: (p, c) => openDocument(p, c) },
  { name: "phone-document", phone: true, open: (p, c) => openDocument(p, c) },
  {
    name: "database-table",
    open: async (p, c) => {
      await go(p, c, `#page=${c.ids.databaseId}`);
      await visible(p.locator(".data-table"));
    },
  },
  { name: "database-board", open: openBoard },
  { name: "database-board-dark", dark: true, open: openBoard },
  // Menus and dialogs.
  {
    name: "page-actions-menu",
    open: async (p, c) => {
      await openDocument(p, c);
      await p.getByRole("button", { name: ja("Page actions") }).first().click();
      await visible(p.getByRole("menu"));
    },
  },
  {
    name: "slash-menu",
    open: async (p, c) => {
      await openDocument(p, c);
      await p.getByRole("button", { name: ja("Add block"), exact: true }).first().click();
      await visible(p.locator(".slash-menu"));
      // The new block is saved: the cloud's arrow (saving) became the quiet check.
      await p.waitForFunction(() => !document.querySelector(".topbar .save-status:not(.save-status-quiet)"), null, { timeout: 30_000 });
    },
  },
  {
    name: "sidebar-context-menu",
    open: async (p, c) => {
      await go(p, c, "#home");
      await p.locator("aside.sidebar").getByText("Projektbriefing", { exact: true }).first().click({ button: "right" });
      await visible(p.getByRole("menu"));
    },
  },
  {
    name: "templates-dialog",
    open: async (p, c) => {
      await go(p, c, "#home");
      await p.locator(".sidebar-tools").getByRole("button", { name: ja("Templates") }).click();
      await visible(p.getByRole("dialog", { name: ja("Templates") }));
    },
  },
  {
    name: "record-dialog",
    open: async (p, c) => {
      if (!c.ids.rowId) throw new Error("no row id from the seed");
      await go(p, c, `#page=${c.ids.databaseId}&row=${c.ids.rowId}`);
      await visible(p.getByRole("dialog", { name: ja("Record||database noun"), exact: true }));
    },
  },
  {
    name: "confirm-dialog",
    open: async (p, c) => {
      await go(p, c, "#settings/tags");
      await p.getByRole("button", { name: ja("Delete {0}", "Snapshot-Tag"), exact: true }).click();
      await visible(p.getByRole("alertdialog"));
    },
    async prepare(command, ids) {
      await command({ action: "tag.save", workspaceId: ids.workspaceId, name: "Snapshot-Tag", spaceId: ids.spaceId });
    },
  },
  // Menus and dialogs of the facade (Tailwind unit U3: .dropdown*, .modal*).
  { name: "page-actions-menu-dark", dark: true, open: pageActionsMenu },
  { name: "phone-page-actions-menu", phone: true, open: pageActionsMenu },
  {
    name: "page-menu-submenu",
    open: async (p, c) => {
      await pageActionsMenu(p, c);
      await p.getByRole("menu").getByRole("menuitem", { name: new RegExp(`^${ja("Appearance")}`) }).first().click();
      await visible(p.getByRole("menu").nth(1));
    },
  },
  {
    name: "help-menu",
    open: async (p, c) => {
      await go(p, c, "#home");
      await p.locator("aside.sidebar .sidebar-tools").getByRole("button", { name: ja("Help & feedback"), exact: true }).click();
      await visible(p.getByRole("menu", { name: ja("Help") }));
    },
  },
  {
    name: "shortcuts-dialog",
    open: async (p, c) => {
      await go(p, c, "#home");
      await p.locator("aside.sidebar .sidebar-tools").getByRole("button", { name: ja("Help & feedback"), exact: true }).click();
      await p.getByRole("menu", { name: ja("Help") }).getByRole("menuitem", { name: ja("Keyboard shortcuts") }).click();
      await visible(p.getByRole("dialog", { name: ja("Keyboard shortcuts") }));
    },
  },
  { name: "block-menu", open: blockMenu },
  { name: "block-menu-dark", dark: true, open: blockMenu },
  {
    name: "task-status-menu",
    open: async (p, c) => {
      await openDocument(p, c, c.ids.menusId);
      await docText(p).locator("li[data-checked]").filter({ hasText: "Einkaufen" }).locator("> label").click({ button: "right" });
      await visible(p.getByRole("menu", { name: ja("Task status") }));
    },
  },
  { name: "record-dialog-dark", dark: true, open: recordDialog },
  // On a phone a record is a full-screen dialog (.modal-full).
  { name: "phone-record-dialog", phone: true, open: recordDialog },
  // Between the record header's 600px breakpoint and max-sm (640px): the header
  // must switch as one group (modules/ui/ui/facade.css, U3).
  { name: "record-dialog-620", width: 620, open: recordDialog },
  {
    name: "record-side-panel",
    open: async (p, c) => {
      await go(p, c, `#page=${c.ids.side.databaseId}&row=${c.ids.side.rowId}`);
      await visible(p.locator(".modal.modal-side"));
    },
  },
  {
    name: "share-dialog",
    open: async (p, c) => {
      await openDocument(p, c);
      await p.getByRole("button", { name: ja("Share") }).first().click();
      await visible(p.getByRole("dialog").filter({ has: p.locator(".modal-heading") }));
    },
  },
  {
    name: "confirm-dialog-dark",
    dark: true,
    open: async (p, c) => {
      await go(p, c, "#settings/tags");
      await p.getByRole("button", { name: ja("Delete {0}", "Snapshot-Tag"), exact: true }).click();
      await visible(p.getByRole("alertdialog"));
    },
  },
  {
    name: "phone-confirm-dialog",
    phone: true,
    open: async (p, c) => {
      await go(p, c, "#settings/tags");
      await p.getByRole("button", { name: ja("Delete {0}", "Snapshot-Tag"), exact: true }).click();
      await visible(p.getByRole("alertdialog"));
    },
  },
  // Viewers.
  {
    name: "pdf-viewer",
    open: async (p, c) => {
      await openFileCard(p, c, ja("Open PDF “{0}”", "Angebot.pdf"), "Angebot.pdf");
      await reached(p, "PDF pages", pdfDrawn);
    },
  },
  {
    name: "sheet-viewer",
    open: async (p, c) => {
      await openFileCard(p, c, ja("Open preview of “{0}”", "staedte.csv"), "staedte.csv");
      await reached(p, "sheet", () => !!document.querySelector("table.sheet-grid td"));
    },
  },
  {
    name: "html-viewer",
    open: async (p, c) => {
      await openFileCard(p, c, ja("Open preview of “{0}”", "bericht.html"), "bericht.html");
      await reached(p, "HTML preview", () => !!document.querySelector("iframe.html-viewer-frame"));
      await visible(p.frameLocator("iframe.html-viewer-frame").getByRole("heading", { name: "Bericht" }));
    },
  },
  {
    name: "html-viewer-phone",
    phone: true,
    open: async (p, c) => {
      await openFileCard(p, c, ja("Open preview of “{0}”", "bericht.html"), "bericht.html");
      await visible(p.frameLocator("iframe.html-viewer-frame").getByRole("heading", { name: "Bericht" }));
    },
  },
  {
    // Scripts running, and the frame holding the keys (#731).
    name: "html-viewer-scripts",
    open: async (p, c) => {
      await openFileCard(p, c, ja("Open preview of “{0}”", "bericht.html"), "bericht.html");
      await p.getByRole("button", { name: ja("Run scripts") }).click();
      await visible(p.frameLocator('iframe[sandbox="allow-scripts"]').getByRole("heading", { name: "Bericht" }));
      await p.locator('iframe[sandbox="allow-scripts"]').focus();
      await visible(p.getByText(ja("Keys go to the preview now – Esc closes once you click beside it.")));
    },
  },
  {
    // "Always allow" refused by the server: the box unticked again, the reason beside it.
    name: "html-viewer-problem",
    alert: { dialog: "bericht.html", text: ja("Something went wrong on the server. Try again.") },
    open: async (p, c) => {
      await p.route("**/api/command", async (route) => {
        if (route.request().postDataJSON()?.action !== "profile.htmlScripts") return route.fallback();
        await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      });
      await openFileCard(p, c, ja("Open preview of “{0}”", "bericht.html"), "bericht.html");
      await Promise.allSettled([p.getByRole("checkbox", { name: ja("Always allow for this file") }).check({ force: true })]);
      await visibleAlert(p, "bericht.html", ja("Something went wrong on the server. Try again."));
    },
  },
  {
    // A file too large for the preview: the message and the download.
    name: "html-viewer-large",
    alert: { dialog: "bericht.html", text: `${ja("The file is too large for the preview. You can download it.")} ${ja("Download")}` },
    open: async (p, c) => {
      await p.route("**/html", (route) => (route.request().method() === "HEAD" ? route.fulfill({ status: 413 }) : route.fallback()));
      await openFileCard(p, c, ja("Open preview of “{0}”", "bericht.html"), "bericht.html");
      await visibleAlert(p, "bericht.html", ja("The file is too large for the preview."));
    },
  },
  {
    // The viewer's frame while its code loads (#725): the chunks never arrive.
    name: "viewer-loading",
    open: async (p, c) => {
      await openDocument(p, c, c.ids.filesId);
      await p.route("**/assets/**", () => {});
      await p.getByRole("button", { name: ja("Open preview of “{0}”", "bericht.html") }).click();
      await visible(p.getByRole("dialog", { name: "bericht.html" }).getByRole("status"));
    },
  },
  {
    // The viewer's frame when its code cannot load (#725): the "Try again" card.
    name: "viewer-unavailable",
    alert: { dialog: "bericht.html", text: `${ja("This part of the app could not be loaded.")}${ja("Try again")}` },
    open: async (p, c) => {
      await openDocument(p, c, c.ids.filesId);
      await p.route("**/assets/**", (route) => route.abort());
      await p.getByRole("button", { name: ja("Open preview of “{0}”", "bericht.html") }).click();
      await visible(p.getByRole("dialog", { name: "bericht.html" }).getByRole("button", { name: ja("Try again") }));
    },
  },
  // The spreadsheet, office, 3D and drawing viewers (Tailwind unit U2).
  {
    // Two sheets: the tabs; sorted by a column, the letter marked.
    name: "sheet-viewer-tabs",
    open: async (p, c) => {
      await openViewerCard(p, c, ja("Open preview of “{0}”", "umsatz.xlsx"), "umsatz.xlsx");
      const viewer = p.getByRole("dialog", { name: "umsatz.xlsx" });
      await visible(viewer.locator(".sheet-head th").filter({ hasText: "Region" }));
      await viewer.locator(".sheet-letters th button").nth(1).click();
      await visible(viewer.locator('.sheet-letters th[aria-sort="ascending"]'));
      await visible(viewer.getByRole("tab", { name: "Februar" }));
    },
  },
  {
    // A filter no row matches, typed into the focused field.
    name: "sheet-viewer-filter",
    open: async (p, c) => {
      await openFileCard(p, c, ja("Open preview of “{0}”", "staedte.csv"), "staedte.csv");
      const viewer = p.getByRole("dialog", { name: "staedte.csv" });
      await reached(p, "sheet", () => !!document.querySelector("table.sheet-grid td"));
      await viewer.getByRole("searchbox", { name: ja("Filter rows") }).fill("Zürich");
      await visible(viewer.getByText(ja("No row contains “{0}”.", "Zürich")));
    },
  },
  {
    name: "sheet-viewer-phone",
    phone: true,
    open: async (p, c) => {
      await openViewerCard(p, c, ja("Open preview of “{0}”", "umsatz.xlsx"), "umsatz.xlsx");
      await visible(p.getByRole("dialog", { name: "umsatz.xlsx" }).locator(".sheet-head th").filter({ hasText: "Region" }));
    },
  },
  {
    // While the sheet loads: the tools, the message.
    name: "sheet-viewer-loading",
    open: async (p, c) => {
      await p.route(/\/sheet(\?|$)/, () => {});
      await openFileCard(p, c, ja("Open preview of “{0}”", "staedte.csv"), "staedte.csv");
      await visible(p.getByRole("dialog", { name: "staedte.csv" }).getByText(ja("Loading preview …")));
    },
  },
  {
    name: "sheet-viewer-large",
    alert: { dialog: "staedte.csv", text: `${ja("The file is too large for the preview. You can download it.")} ${ja("Download")}` },
    open: async (p, c) => {
      await p.route(/\/sheet(\?|$)/, (route) => route.fulfill({ status: 413 }));
      await openFileCard(p, c, ja("Open preview of “{0}”", "staedte.csv"), "staedte.csv");
      await visibleAlert(p, "staedte.csv", ja("The file is too large for the preview."));
    },
  },
  {
    // The first slide, the list beside it, the notes unfolded.
    name: "office-slides",
    open: async (p, c) => {
      const viewer = await openSlides(p, c);
      await viewer.locator("details.office-notes summary").click();
      await visible(viewer.getByText("Mit den Zahlen anfangen."));
    },
  },
  {
    // The second slide: a text box, a table and a picture.
    name: "office-slide-table",
    open: async (p, c) => {
      const viewer = await openSlides(p, c);
      await viewer.getByRole("button", { name: ja("Next slide") }).click();
      await reached(p, "picture", () => [...document.querySelectorAll("img.office-image")].some((img) => img.complete && img.naturalWidth > 0));
    },
  },
  {
    name: "office-slides-phone",
    phone: true,
    open: async (p, c) => {
      await openSlides(p, c);
    },
  },
  {
    name: "office-slides-dark",
    dark: true,
    open: async (p, c) => {
      await openSlides(p, c);
    },
  },
  {
    name: "office-document",
    open: async (p, c) => {
      await openDocx(p, c);
    },
  },
  {
    name: "office-document-phone",
    phone: true,
    open: async (p, c) => {
      await openDocx(p, c);
    },
  },
  {
    name: "office-large",
    alert: { dialog: "protokoll.docx", text: `${ja("The file is too large for the preview. You can download it.")} ${ja("Download")}` },
    open: async (p, c) => {
      await p.route(/\/office(\?|$)/, (route) => route.fulfill({ status: 413 }));
      await openViewerCard(p, c, ja("Open preview of “{0}”", "protokoll.docx"), "protokoll.docx");
      await visibleAlert(p, "protokoll.docx", ja("The file is too large for the preview."));
    },
  },
  {
    name: "model-viewer",
    open: async (p, c) => {
      await openModel(p, c);
    },
  },
  {
    // The View menu open below its button.
    name: "model-viewer-menu",
    open: async (p, c) => {
      const viewer = await openModel(p, c);
      await viewer.getByRole("button", { name: ja("View||3D view"), exact: true }).click();
      await visible(viewer.getByRole("menuitemradio", { name: ja("Top||3D view") }));
    },
  },
  {
    // Dimension lines with their labels, a measurement, measuring on (the hint).
    name: "model-viewer-measure",
    open: async (p, c) => {
      await measureModel(p, await openModel(p, c));
    },
  },
  {
    name: "model-viewer-measure-dark",
    dark: true,
    open: async (p, c) => {
      await measureModel(p, await openModel(p, c));
    },
  },
  {
    name: "model-viewer-phone",
    phone: true,
    open: async (p, c) => {
      await openModel(p, c);
    },
  },
  {
    name: "model-viewer-problem",
    alert: { dialog: "Würfel.stl", text: ja("The file could not be loaded.") },
    open: async (p, c) => {
      // The model's file (/api/files/<id>, fetched by the viewer) is gone.
      await p.route(/\/api\/files\/[\w-]+$/, (route) => (route.request().resourceType() === "fetch" ? route.fulfill({ status: 404 }) : route.fallback()));
      await openViewerCard(p, c, ja("Open 3D model “{0}”", "Würfel.stl"), "Würfel.stl");
      await visibleAlert(p, "Würfel.stl", ja("The file could not be loaded."));
    },
  },
  {
    // The layers open, a measurement, measuring on.
    name: "drawing-viewer",
    open: async (p, c) => {
      const viewer = await openDrawing(p, c);
      await measureDrawing(p, viewer);
      await viewer.getByRole("button", { name: ja("Layers"), exact: true }).click();
      await visible(viewer.getByRole("region", { name: ja("Layers") }));
    },
  },
  {
    name: "drawing-viewer-dark-paper",
    open: async (p, c) => {
      const viewer = await openDrawing(p, c);
      await viewer.getByRole("button", { name: ja("Dark paper") }).click();
      await visible(viewer.locator('.viewer2d-stage[data-paper="dark"]'));
    },
  },
  {
    name: "drawing-viewer-phone",
    phone: true,
    open: async (p, c) => {
      const viewer = await openDrawing(p, c);
      await measureDrawing(p, viewer, true);
      await viewer.getByRole("button", { name: ja("Layers"), exact: true }).click();
      await visible(viewer.getByRole("region", { name: ja("Layers") }));
    },
  },
  {
    // The message on the paper while the drawing loads (its file never arrives).
    name: "drawing-viewer-loading",
    open: async (p, c) => {
      await p.route(/\/api\/files\/[\w-]+$/, (route) => (route.request().resourceType() === "fetch" ? undefined : route.fallback()));
      const viewer = await openViewerCard(p, c, ja("Open drawing “{0}”", "Grundriss.dxf"), "Grundriss.dxf");
      await visible(viewer.getByText(ja("Loading drawing …")));
    },
  },
  // Forms (Tailwind unit U4): the form view with its sharing settings, the
  // designer, the public form (phone, dark, an error, suggestions, page two,
  // the thank-you screen in the app).
  { name: "form-view", open: openFormView },
  { name: "form-view-dark", dark: true, open: openFormView },
  { name: "phone-form-view", phone: true, open: openFormView },
  { name: "form-design", open: formDesign },
  { name: "form-design-dark", dark: true, open: formDesign },
  { name: "phone-form-design", phone: true, open: formDesign },
  { name: "form-public", signedOut: true, open: publicForm },
  { name: "form-public-phone", signedOut: true, phone: true, open: publicForm },
  { name: "form-public-dark", signedOut: true, dark: true, open: publicForm },
  {
    name: "form-public-error",
    signedOut: true,
    // The server checks the public form: its message in the language the browser asks for.
    alert: { dialog: null, text: "Name: Bitte ausfüllen." },
    open: async (p, c) => {
      await publicForm(p, c);
      await p.getByRole("button", { name: ja("Next") }).click();
      await visible(p.getByRole("alert"));
    },
  },
  {
    name: "form-public-suggestions",
    signedOut: true,
    open: async (p, c) => {
      await publicForm(p, c);
      await p.getByRole("combobox", { name: "Stadt" }).fill("a");
      await visible(p.getByRole("option", { name: "Aachen" }));
    },
  },
  {
    name: "form-public-page-two",
    signedOut: true,
    open: async (p, c) => {
      await publicForm(p, c);
      await formNextPage(p);
    },
  },
  {
    name: "form-public-page-two-phone",
    signedOut: true,
    phone: true,
    open: async (p, c) => {
      await publicForm(p, c);
      await formNextPage(p);
    },
  },
  {
    name: "form-thanks",
    open: async (p, c) => {
      await openFormView(p, c);
      await formNextPage(p);
      await p.getByRole("button", { name: ja("Send answer") }).click();
      await visible(p.getByRole("heading", { name: ja("Thank you!") }));
    },
  },
  // Surveys: the welcome screen in the app, the questions (phone, dark, an
  // error), the builder with an item of each kind, its tabs and the results,
  // the public survey, and last the thank-you screen (it adds an answer).
  { name: "survey-view", open: openSurveyView },
  { name: "survey-view-dark", dark: true, open: openSurveyView },
  {
    name: "survey-questions",
    open: async (p, c) => {
      await openSurveyView(p, c);
      await answerSurvey(p);
    },
  },
  {
    name: "survey-questions-dark",
    dark: true,
    open: async (p, c) => {
      await openSurveyView(p, c);
      await answerSurvey(p);
    },
  },
  {
    name: "phone-survey-questions",
    phone: true,
    open: async (p, c) => {
      await openSurveyView(p, c);
      await answerSurvey(p);
    },
  },
  {
    name: "survey-questions-error",
    alert: { dialog: null, text: `Wie heißt du?: ${ja("Please answer.")}` },
    open: async (p, c) => {
      await openSurveyView(p, c);
      await p.getByRole("button", { name: ja("Start||survey") }).click();
      await p.getByRole("button", { name: ja("Next") }).click();
      await visible(p.getByRole("alert"));
    },
  },
  { name: "survey-builder", open: surveyBuilder },
  { name: "survey-builder-dark", dark: true, open: surveyBuilder },
  { name: "phone-survey-builder", phone: true, open: surveyBuilder },
  { name: "survey-builder-choice", open: (p, c) => builderItem(p, c, /Wie hast du uns gefunden/) },
  { name: "survey-builder-choice-dark", dark: true, open: (p, c) => builderItem(p, c, /Wie hast du uns gefunden/) },
  { name: "survey-builder-matrix", open: (p, c) => builderItem(p, c, /Wie bewertest du/) },
  { name: "survey-builder-condition", open: (p, c) => builderItem(p, c, /Was sollten wir besser machen/) },
  { name: "survey-builder-scale", open: (p, c) => builderItem(p, c, /Wie sehr stimmst du zu/) },
  { name: "survey-builder-text", open: (p, c) => builderItem(p, c, /Schön, dass du da bist/) },
  { name: "survey-builder-page", open: (p, c) => builderItem(p, c, /Zum Schluss/) },
  { name: "phone-survey-builder-choice", phone: true, open: (p, c) => builderItem(p, c, /Wie hast du uns gefunden/) },
  {
    name: "survey-builder-types",
    open: async (p, c) => {
      const builder = await surveyBuilder(p, c);
      await builder.getByRole("button", { name: ja("Add question") }).click();
      await visible(builder.getByRole("heading", { name: ja("What kind of question?") }));
    },
  },
  {
    name: "survey-builder-preview",
    open: async (p, c) => {
      const builder = await builderTab(p, c, ja("Preview"));
      await visible(builder.getByRole("button", { name: ja("Start||survey") }));
    },
  },
  { name: "survey-builder-settings", open: (p, c) => builderTab(p, c, ja("Settings")) },
  { name: "survey-builder-settings-dark", dark: true, open: (p, c) => builderTab(p, c, ja("Settings")) },
  {
    name: "survey-builder-share",
    open: async (p, c) => {
      const builder = await builderTab(p, c, ja("Share"));
      await visible(builder.getByRole("textbox", { name: ja("Survey link") }));
    },
  },
  { name: "survey-results", open: builderResults },
  { name: "survey-results-dark", dark: true, open: builderResults },
  { name: "phone-survey-results", phone: true, open: builderResults },
  {
    name: "survey-public",
    signedOut: true,
    open: async (p, c) => {
      await p.goto(`${c.origin}/forms/${c.ids.surveyToken}`);
      await visible(p.getByRole("heading", { name: "Deine Meinung zählt" }));
    },
  },
  {
    name: "survey-public-phone",
    signedOut: true,
    phone: true,
    open: async (p, c) => {
      await p.goto(`${c.origin}/forms/${c.ids.surveyToken}`);
      await visible(p.getByRole("heading", { name: "Deine Meinung zählt" }));
      await answerSurvey(p);
    },
  },
  {
    name: "survey-done",
    open: async (p, c) => {
      await openSurveyView(p, c);
      await p.getByRole("button", { name: ja("Start||survey") }).click();
      await p.getByRole("textbox", { name: "Wie heißt du?" }).fill("Kim");
      await p.getByRole("button", { name: ja("Next") }).click();
      await visible(p.getByRole("heading", { name: "Zum Schluss" }));
      await p.getByRole("button", { name: "Absenden" }).click();
      await visible(p.getByRole("heading", { name: "Danke für deine Antwort!" }));
    },
  },
  // Notifications (Tailwind unit U4+): the inbox (dark, a phone, a narrow
  // window, a row under the pointer, similar ones opened, the unread ones,
  // the ⋯ menu by touch), the settings' two tabs (the kinds, the chat apps,
  // the push test's outcome), the webhooks and one webhook's page, and the
  // "Remind me …" dialog.
  { name: "inbox", open: openInbox },
  { name: "inbox-dark", dark: true, open: openInbox },
  { name: "phone-inbox", phone: true, open: openInbox },
  { name: "phone-inbox-dark", phone: true, dark: true, open: openInbox },
  { name: "inbox-820", width: 820, open: openInbox },
  {
    name: "inbox-hover",
    open: async (p, c) => {
      await openInbox(p, c);
      await inboxItem(p, "Jonas Weber").hover();
      await visible(inboxItem(p, "Jonas Weber").locator(":scope > span button").first());
    },
  },
  {
    name: "inbox-cluster-open",
    open: async (p, c) => {
      await openInbox(p, c);
      await p.locator(".inbox .inbox-cluster > .notification-row").click();
      await visible(p.locator(".inbox .inbox-cluster > .notification-row[aria-expanded=true]"));
      await p.mouse.move(0, 0);
    },
  },
  {
    name: "inbox-unread",
    open: async (p, c) => {
      await openInbox(p, c);
      await p.locator(".inbox [role=radio]").nth(1).click();
      await p.mouse.move(0, 0);
    },
  },
  {
    name: "phone-inbox-menu",
    phone: true,
    open: async (p, c) => {
      await openInbox(p, c);
      await inboxItem(p, "Jonas Weber").locator(".inbox-more").click();
      await visible(p.getByRole("menu"));
    },
  },
  { name: "settings-notifications", open: (p, c) => go(p, c, "#settings/notifications").then(() => visible(p.locator(".notif-matrix"))) },
  { name: "phone-settings-notifications", phone: true, open: (p, c) => go(p, c, "#settings/notifications").then(() => visible(p.locator(".notif-matrix"))) },
  { name: "settings-notification-channels", open: notificationChannels },
  { name: "settings-notification-channels-dark", dark: true, open: notificationChannels },
  { name: "phone-settings-notification-channels", phone: true, open: notificationChannels },
  { name: "settings-webhooks", open: (p, c) => webhooks(p, c, "#settings/webhooks").then(() => visible(p.getByText("https://1.0.0.1/webhook/flowplan"))) },
  { name: "phone-settings-webhooks", phone: true, open: (p, c) => webhooks(p, c, "#settings/webhooks").then(() => visible(p.getByText("https://1.0.0.1/webhook/flowplan"))) },
  { name: "settings-webhook-editor", open: webhookEditor },
  { name: "phone-settings-webhook-editor", phone: true, open: webhookEditor },
  {
    name: "settings-webhook-json",
    open: async (p, c) => {
      await webhooks(p, c, `#settings/webhooks/${c.ids.webhookJsonId}`);
      await visible(p.locator("pre.mcp-config"));
    },
  },
  { name: "page-reminder", open: pageReminder },
  {
    name: "page-reminder-custom",
    open: async (p, c) => {
      const dialog = await pageReminder(p, c);
      await dialog.getByRole("radio").nth(3).click();
      await visible(dialog.locator('input[type="datetime-local"]'));
    },
  },
  { name: "phone-page-reminder", phone: true, open: pageReminder },
  { name: "page-reminder-dark", dark: true, open: pageReminder },
  // Comments (unit U4+).
  { name: "comments-margin", open: marginCards },
  {
    name: "comments-margin-hover",
    open: async (p, c) => {
      await marginCards(p, c);
      await p.locator(`.comment-margin-card[data-margin-card="${c.ids.comments.second}"]`).hover();
    },
  },
  { name: "comments-margin-open", open: marginOpen },
  { name: "comments-margin-open-dark", dark: true, open: marginOpen },
  {
    name: "comments-margin-colours",
    open: async (p, c) => {
      await marginOpen(p, c);
      await p.locator(".comment-margin-card.active .comment-color-toggle").click();
      await visible(p.locator(".comment-margin-card.active .comment-color-choices"));
    },
  },
  { name: "comments-margin-new", open: (p, c) => newComment(p, c, ".comment-margin .inline-comment-new") },
  { name: "comments-panel", open: commentsPanel },
  { name: "comments-panel-dark", dark: true, open: commentsPanel },
  { name: "phone-comments-panel", phone: true, open: commentsPanel },
  {
    name: "comments-panel-thread",
    open: async (p, c) => {
      await openComments(p, c, `&thread=${c.ids.comments.resolved}`);
      await visible(p.locator(".inline-comment-panel .inline-comment-message"));
      await settle(p);
    },
  },
  {
    name: "comments-panel-hint",
    open: async (p, c) => {
      await commentsPanel(p, c);
      await p.locator(".inline-comment-panel header .button").click();
      await visible(p.locator(".inline-comment-hint"));
    },
  },
  {
    name: "comments-panel-new",
    // Without the margin's room: "New" in the panel keeps the form there.
    width: 1000,
    open: async (p, c) => {
      await commentsPanel(p, c);
      await selectWord(p, "Delta");
      await p.locator(".inline-comment-panel header .button").click();
      await visible(p.locator(".inline-comment-panel .inline-comment-new"));
      await settle(p);
    },
  },
  { name: "comments-popover", width: 1000, open: commentPopover },
  { name: "comments-popover-dark", width: 1000, dark: true, open: commentPopover },
  { name: "comments-popover-new", width: 1000, open: (p, c) => newComment(p, c, ".comment-popover .inline-comment-new") },
  { name: "phone-comments-popover", phone: true, open: commentPopover },
  { name: "phone-comments-popover-new", phone: true, open: (p, c) => newComment(p, c, ".comment-popover .inline-comment-new") },
  { name: "comments-hub", open: commentHub },
  { name: "comments-hub-dark", dark: true, open: commentHub },
  { name: "phone-comments-hub", phone: true, open: commentHub },
  {
    name: "comments-hub-replies",
    open: async (p, c) => {
      await commentHub(p, c);
      await p.locator(".comment-hub .comment-text .text-button[aria-expanded]").first().click();
      await visible(p.locator(".comment-hub li"));
      await settle(p);
    },
  },
  {
    name: "comments-hub-filter",
    open: async (p, c) => {
      await commentHub(p, c);
      await p.locator(".comment-hub [role=group] > button").nth(1).click();
      await settle(p);
    },
  },
  {
    name: "comments-hub-form",
    open: async (p, c) => {
      await commentHub(p, c);
      await p.locator(".comments-panel textarea").click();
      await visible(p.locator(".comments-panel .page-comment-form .comment-composer"));
      await settle(p);
    },
  },
  {
    name: "comments-hub-edit",
    open: async (p, c) => {
      await commentHub(p, c);
      await p.locator(".comment-hub .page-comment-actions > .icon-button").first().click();
      await visible(p.locator(".comment-hub .page-comment-form .comment-composer"));
      await settle(p);
    },
  },
  {
    name: "record-comments",
    open: async (p, c) => {
      await go(p, c, `#page=${c.ids.side.databaseId}&row=${c.ids.side.rowId}`);
      await visible(p.locator(".modal.modal-side .settings-section textarea"));
      await settle(p);
    },
  },
  {
    name: "record-comments-form",
    open: async (p, c) => {
      await go(p, c, `#page=${c.ids.side.databaseId}&row=${c.ids.side.rowId}`);
      await p.locator(".modal.modal-side .settings-section textarea").click();
      await visible(p.locator(".modal.modal-side .page-comment-form .comment-composer"));
      await settle(p);
    },
  },
  // Issues (Tailwind unit U4+): the customer's request page, the record's
  // customer conversation with its issue chip, the issue sync dialog, the
  // Git connection with the access token form, the issue sync settings and
  // a connection's form.
  { name: "ticket-page", open: ticketPage },
  { name: "ticket-page-dark", dark: true, open: ticketPage },
  { name: "phone-ticket-page", phone: true, open: ticketPage },
  { name: "ticket-record", open: ticketRecord },
  { name: "ticket-record-dark", dark: true, open: ticketRecord },
  { name: "phone-ticket-record", phone: true, open: ticketRecord },
  {
    name: "ticket-record-chip-hover",
    open: async (p, c) => {
      await ticketRecord(p, c);
      await p.locator(ISSUE_CHIP).hover();
    },
  },
  { name: "issue-sync-dialog", open: issueSyncDialog },
  { name: "issue-sync-dialog-dark", dark: true, open: issueSyncDialog },
  { name: "phone-issue-sync-dialog", phone: true, open: issueSyncDialog },
  { name: "git-settings", open: gitSettings },
  {
    name: "git-settings-token",
    open: async (p, c) => {
      await gitSettings(p, c);
      await p.getByRole("button", { name: ja("Add access token") }).click();
      await visible(p.getByRole("group", { name: ja("Access token") }));
      await p.mouse.move(0, 0);
    },
  },
  { name: "phone-git-settings", phone: true, open: gitSettings },
  { name: "settings-issue-sync", open: issueSettings },
  { name: "settings-issue-sync-dark", dark: true, open: issueSettings },
  { name: "phone-settings-issue-sync", phone: true, open: issueSettings },
  {
    name: "settings-issue-sync-form",
    open: async (p, c) => {
      await issueSettings(p, c);
      await p.locator(".issue-sync-connection").first().getByRole("button", { name: ja("Edit") }).click();
      await visible(p.getByRole("group", { name: ja("Edit connection") }));
      await p.mouse.move(0, 0);
    },
  },
  {
    name: "phone-settings-issue-sync-form",
    phone: true,
    open: async (p, c) => {
      await issueSettings(p, c);
      await p.locator(".issue-sync-connection").first().getByRole("button", { name: ja("Edit") }).click();
      await visible(p.getByRole("group", { name: ja("Edit connection") }));
    },
  },
  // Saved templates, a template's draft, the placeholder menu (unit U4+).
  { name: "saved-templates", open: savedTemplates },
  { name: "saved-templates-dark", dark: true, open: savedTemplates },
  { name: "phone-saved-templates", phone: true, open: savedTemplates },
  {
    name: "saved-templates-hover",
    open: async (p, c) => {
      const dialog = await savedTemplates(p, c);
      await dialog.getByRole("button", { name: ja("Edit {0}", "Protokoll") }).hover();
    },
  },
  {
    name: "saved-templates-search",
    open: async (p, c) => {
      const dialog = await savedTemplates(p, c);
      await dialog.getByRole("searchbox", { name: ja("Search templates") }).fill("Woche");
      await settle(p);
    },
  },
  { name: "saved-templates-trash", open: savedTemplatesTrash },
  { name: "phone-saved-templates-trash", phone: true, open: savedTemplatesTrash },
  { name: "saved-template-edit", open: savedTemplateEdit },
  { name: "saved-template-edit-dark", dark: true, open: savedTemplateEdit },
  { name: "phone-saved-template-edit", phone: true, open: savedTemplateEdit },
  {
    name: "saved-template-copy",
    open: async (p, c) => {
      const dialog = await savedTemplates(p, c);
      await dialog.getByRole("button", { name: ja("Copy {0} to a space", "Protokoll") }).click();
      await visible(p.getByRole("dialog", { name: ja("Copy template") }));
      await settle(p);
    },
  },
  {
    name: "saved-template-replace",
    open: async (p, c) => {
      const edit = await savedTemplateEdit(p, c);
      await edit.getByRole("button", { name: ja("Replace from page …") }).click();
      await visible(p.getByRole("dialog", { name: ja("Replace content from page") }));
      await settle(p);
    },
  },
  { name: "template-draft", open: templateDraft },
  { name: "template-draft-dark", dark: true, open: templateDraft },
  { name: "phone-template-draft", phone: true, open: templateDraft },
  {
    name: "template-draft-placeholders",
    open: async (p, c) => {
      await templateDraft(p, c);
      await p.locator(".template-draft-bar .placeholder-menu-button").click();
      await visible(p.getByRole("menu"));
      await settle(p);
    },
  },
  { name: "placeholder-menu", open: placeholderMenu },
  { name: "placeholder-menu-dark", dark: true, open: placeholderMenu },
  {
    name: "placeholder-menu-hover",
    open: async (p, c) => {
      await placeholderMenu(p, c);
      await p.getByRole("menuitem").nth(1).hover();
    },
  },
  // Offline (Tailwind unit U4+): the top bar's icon and its explanation, a
  // page made offline (waiting, refused) with its mark in the sidebar, a
  // refused picture, a conflict, the offer card and Settings → Offline &
  // devices while the copy is made (scrolled: the status line's copy) and after.
  { name: "offline-status", open: offlineIcon },
  { name: "offline-status-dark", dark: true, open: offlineIcon },
  { name: "phone-offline-status", phone: true, open: offlineIcon },
  { name: "offline-status-hover", open: (p, c) => offlineIcon(p, c, false) },
  { name: "offline-page-pending", open: offlinePending },
  { name: "offline-page-failed", alert: PAGE_REFUSED, open: offlineFailed },
  { name: "offline-page-failed-dark", dark: true, alert: PAGE_REFUSED, open: offlineFailed },
  { name: "phone-offline-page-failed", phone: true, alert: PAGE_REFUSED, open: offlineFailed },
  { name: "offline-upload-failed", alert: UPLOADS_REFUSED, open: offlineFailedUpload },
  { name: "offline-conflict", open: offlineConflict },
  { name: "phone-offline-conflict", phone: true, open: offlineConflict },
  { name: "offline-offer", open: offlineOffer },
  { name: "offline-offer-dark", dark: true, open: offlineOffer },
  { name: "phone-offline-offer", phone: true, open: offlineOffer },
  { name: "settings-offline-syncing", open: offlineSettings },
  { name: "settings-offline-syncing-dark", dark: true, open: offlineSettings },
  { name: "phone-settings-offline-syncing", phone: true, open: offlineSettings },
  { name: "settings-offline-float", open: (p, c) => offlineSettings(p, c, { scroll: true }) },
  { name: "phone-settings-offline-float", phone: true, open: (p, c) => offlineSettings(p, c, { scroll: true }) },
  { name: "settings-offline-on", open: (p, c) => offlineSettings(p, c, { hold: false }) },
  // Contacts (Tailwind unit U4+).
  { name: "contact-card", open: contactCard },
  { name: "contact-card-dark", dark: true, open: contactCard },
  { name: "phone-contact-card", phone: true, open: contactCard },
  { name: "phone-contact-card-dark", phone: true, dark: true, open: contactCard },
  {
    name: "contact-card-hover",
    open: async (p, c) => {
      await contactCard(p, c);
      const card = p.getByRole("region", { name: ja("Contact card") });
      await card.getByRole("link", { name: "alice.adler@example.org" }).hover();
      await card.locator('a[href^="https://www.openstreetmap.org/"]').focus();
    },
  },
  { name: "contacts-menu", open: contactsMenu },
  { name: "contacts-ldap-import", open: ldapImport },
  { name: "contacts-ldap-import-dark", dark: true, open: ldapImport },
  { name: "contacts-ldap-import-mapping", open: ldapImportMapping },
  {
    name: "contacts-ldap-import-search",
    open: async (p, c) => {
      const dialog = await ldapImport(p, c);
      await dialog.getByRole("searchbox", { name: ja("Search people") }).focus();
      await dialog.getByText("Eva Engel").hover();
    },
  },
  { name: "contacts-ldap-import-680", width: 680, open: ldapImportMapping },
  { name: "phone-contacts-ldap-import", phone: true, open: ldapImportMapping },
  { name: "contacts-carddav-link", open: cardDavLink },
  { name: "settings-contacts-ldap", open: contactsLdapAdmin },
  { name: "phone-settings-contacts-ldap", phone: true, open: contactsLdapAdmin },
  // PDF (Tailwind unit U4+): the viewer of a PDF with links and an outline
  // (its contents, a link and a button under the pointer, annotating, a
  // notice, an error), and the side panel (annotating, reading with the
  // contents, taking a region).
  { name: "pdf-planer", open: openPlaner },
  { name: "phone-pdf-planer", phone: true, open: openPlaner },
  { name: "pdf-planer-contents", open: planerContents },
  { name: "pdf-planer-contents-dark", dark: true, open: planerContents },
  { name: "phone-pdf-planer-contents", phone: true, open: planerContents },
  {
    name: "pdf-planer-link-hover",
    open: async (p, c) => {
      await openPlaner(p, c);
      await p.getByRole("button", { name: ja("To page {0}", 3) }).first().hover();
    },
  },
  {
    name: "pdf-planer-annotate-hover",
    open: async (p, c) => {
      await openPlaner(p, c);
      await p.getByRole("button", { name: ja("Annotate") }).hover();
    },
  },
  {
    name: "pdf-planer-zoom-hover",
    open: async (p, c) => {
      await openPlaner(p, c);
      await p.getByRole("dialog", { name: PLANER }).getByRole("button", { name: ja("Zoom in") }).hover();
    },
  },
  { name: "pdf-planer-annotating", open: planerAnnotating },
  { name: "phone-pdf-planer-annotating", phone: true, open: planerAnnotating },
  {
    // A saved version loaded: the notice under the bar.
    name: "pdf-planer-notice",
    open: async (p, c) => {
      await planerAnnotating(p, c);
      await p.getByRole("button", { name: ja("Versions") }).click();
      await p.getByRole("menuitem", { name: ja("Version {0}", 1) }).click();
      await visible(p.getByText(ja("Version {0} loaded. Saving restores it.", 1)));
      await p.mouse.move(0, 0);
    },
  },
  {
    name: "pdf-planer-notice-error",
    alert: { dialog: PLANER, text: "Snapshot: Version fehlt." },
    open: async (p, c) => {
      await p.route("**/ink?version=1", (route) => route.fulfill({ status: 400, json: { error: "Snapshot: Version fehlt." } }));
      await planerAnnotating(p, c);
      await p.getByRole("button", { name: ja("Versions") }).click();
      await p.getByRole("menuitem", { name: ja("Version {0}", 1) }).click();
      await visibleAlert(p, PLANER, "Snapshot: Version fehlt.");
      await p.mouse.move(0, 0);
    },
  },
  {
    name: "pdf-planer-failed",
    alert: { dialog: PLANER, text: ja("The PDF could not be shown. You can download it.") },
    open: async (p, c) => {
      await p.route((url) => url.pathname === c.ids.pdfUrl, (route) => route.fulfill({ status: 404, body: "" }));
      await openDocument(p, c, c.ids.pdfPageId);
      await p.getByRole("button", { name: ja("Open PDF “{0}”", PLANER) }).first().click();
      await visibleAlert(p, PLANER, ja("The PDF could not be shown. You can download it."));
      await p.mouse.move(0, 0);
      await settle(p);
    },
  },
  { name: "pdf-panel", open: openPlanerPanel },
  { name: "pdf-panel-dark", dark: true, open: openPlanerPanel },
  { name: "phone-pdf-panel", phone: true, open: openPlanerPanel },
  { name: "pdf-panel-contents", open: planerPanelContents },
  { name: "pdf-panel-contents-dark", dark: true, open: planerPanelContents },
  { name: "pdf-panel-clip", open: planerPanelClip },
  {
    // A region dragged across page 1: its frame and its bar.
    name: "pdf-panel-region",
    open: async (p, c) => {
      await planerPanelClip(p, c);
      const box = await p.locator('.pdf-panel .pdf-page-wrap[data-page="1"]').boundingBox();
      await p.mouse.move(box.x + 40, box.y + 60);
      await p.mouse.down();
      await p.mouse.move(box.x + 140, box.y + 120, { steps: 5 });
      await p.mouse.move(box.x + 220, box.y + 160, { steps: 5 });
      await p.mouse.up();
      await reached(p, "PDF region", () => !!document.querySelector(".pdf-region.is-ready"));
      await settle(p);
    },
  },
  // Meetings (Tailwind unit U4+): the meeting block after a recording (light,
  // dark, phone, a citation's passage, full page), its tabs (notes, the
  // transcript with its switches, find and replace, hidden lines), before a
  // recording (the quota, used up, the consent dialog), while processing,
  // another person recording, an interrupted recording, a failure, a note,
  // the summary's assignees, a question and its answer, the settings menu and
  // its views, the attendee and event pickers (also on a phone). Not covered:
  // a recording in this tab (timer, levels, pause/stop; needs a microphone).
  { name: "meeting", open: (p, c) => openMeeting(p, c) },
  { name: "meeting-dark", dark: true, open: (p, c) => openMeeting(p, c) },
  { name: "phone-meeting", phone: true, open: (p, c) => openMeeting(p, c) },
  {
    name: "meeting-cite-hover",
    open: async (p, c) => {
      const block = await openMeeting(p, c);
      await block.locator('[data-meeting-part="summary"] sup[data-meeting-cite="s2"]').hover();
      await visible(block.locator(".meeting-cite-popover"));
    },
  },
  {
    name: "phone-meeting-cite-hover",
    phone: true,
    open: async (p, c) => {
      const block = await openMeeting(p, c);
      await block.locator('[data-meeting-part="summary"] sup[data-meeting-cite="s2"]').hover();
      await visible(block.locator(".meeting-cite-popover"));
    },
  },
  {
    name: "meeting-expanded",
    open: async (p, c) => {
      const block = await openMeeting(p, c);
      await block.getByRole("button", { name: ja("Expand to full page") }).click();
      await p.mouse.move(0, 0);
      await settle(p);
    },
  },
  {
    name: "meeting-add-person-hover",
    open: async (p, c) => {
      const block = await openMeeting(p, c);
      await block.getByRole("button", { name: ja("Add attendees") }).hover();
    },
  },
  { name: "meeting-notes", open: (p, c) => meetingTab(p, c, "Notes") },
  { name: "meeting-transcript", open: (p, c) => meetingTab(p, c, "Transcript") },
  {
    name: "meeting-transcript-hidden",
    open: async (p, c) => {
      const block = await meetingTab(p, c, "Transcript");
      await block.getByRole("button", { name: new RegExp(ja("Show 1 hidden line")) }).click();
      await block.getByRole("button", { name: ja("Edit transcript") }).hover();
    },
  },
  { name: "meeting-find", open: meetingFind },
  { name: "meeting-find-dark", dark: true, open: meetingFind },
  { name: "phone-meeting-find", phone: true, open: meetingFind },
  { name: "meeting-new", open: (p, c) => openMeeting(p, c, { status: MEETING_NEW, settings: { transcriptionQuota: MEETING_QUOTA } }, MEETING_START()) },
  { name: "meeting-new-dark", dark: true, open: (p, c) => openMeeting(p, c, { status: MEETING_NEW, settings: { transcriptionQuota: MEETING_QUOTA } }, MEETING_START()) },
  { name: "phone-meeting-new", phone: true, open: (p, c) => openMeeting(p, c, { status: MEETING_NEW, settings: { transcriptionQuota: MEETING_QUOTA } }, MEETING_START()) },
  { name: "meeting-quota-used", open: (p, c) => openMeeting(p, c, { status: MEETING_NEW, settings: { transcriptionQuota: { ...MEETING_QUOTA, usedSeconds: 3600, leftSeconds: 0 } } }, MEETING_START()) },
  {
    name: "meeting-consent",
    open: async (p, c) => {
      const block = await openMeeting(p, c, { status: MEETING_NEW, settings: { consentRequired: true } }, MEETING_START());
      await block.locator(MEETING_START()).first().click();
      await visible(p.getByRole("dialog", { name: ja("Consent") }));
      await settle(p);
    },
  },
  {
    name: "phone-meeting-consent",
    phone: true,
    open: async (p, c) => {
      const block = await openMeeting(p, c, { status: MEETING_NEW, settings: { consentRequired: true } }, MEETING_START());
      await block.locator(MEETING_START()).first().click();
      await visible(p.getByRole("dialog", { name: ja("Consent") }));
      await settle(p);
    },
  },
  { name: "meeting-busy", open: (p, c) => openMeeting(p, c, { status: { status: "transcribing" } }, ".meeting-record-state") },
  {
    name: "meeting-elsewhere",
    open: (p, c) => openMeeting(p, c, { status: { status: "recording", sessions: [{ n: 1, offsetMs: 0, durationMs: 0, state: "recording", by: "someone", byName: "Ada" }], audio: [] } }, ".meeting-record-state"),
  },
  {
    name: "meeting-interrupted",
    open: (p, c) => openMeeting(p, c, { status: { status: "recording", sessions: [{ n: 1, offsetMs: 0, durationMs: 0, state: "recording", by: c.ids.meetingUserId, byName: "Anna" }], audio: [] } }, ".meeting-status"),
  },
  {
    name: "meeting-failed",
    alert: { dialog: null, text: MEETING_FAILED_ALERT },
    open: (p, c) => openMeeting(p, c, { status: { status: "failed", error: "Der Transkriptionsdienst ist nicht erreichbar.", errorDetail: "RangeError: Invalid array length" } }, ".meeting-error-detail"),
  },
  {
    name: "meeting-failed-dark",
    dark: true,
    alert: { dialog: null, text: MEETING_FAILED_ALERT },
    open: (p, c) => openMeeting(p, c, { status: { status: "failed", error: "Der Transkriptionsdienst ist nicht erreichbar.", errorDetail: "RangeError: Invalid array length" } }, ".meeting-error-detail"),
  },
  { name: "meeting-note", open: (p, c) => openMeeting(p, c, { status: { error: "Die Zusammenfassung ist fehlgeschlagen." } }, ".meeting-notice") },
  {
    name: "meeting-assignees",
    open: (p, c) => openMeeting(p, c, { status: { pendingAssignees: [{ id: "u-ben", name: "Ben" }, { id: "u-cleo", name: "Cleo" }] } }, ".meeting-assignees"),
  },
  {
    name: "phone-meeting-assignees",
    phone: true,
    open: (p, c) => openMeeting(p, c, { status: { pendingAssignees: [{ id: "u-ben", name: "Ben" }, { id: "u-cleo", name: "Cleo" }] } }, ".meeting-assignees"),
  },
  {
    name: "meeting-ask",
    open: async (p, c) => {
      const block = await openMeeting(p, c);
      await block.getByRole("button", { name: ja("Ask this meeting") }).click();
      await block.locator(".meeting-panel input").fill("Was wurde zum Budget entschieden?");
      await block.locator(".meeting-panel input").press("Enter");
      await visible(block.locator(".meeting-cite-button"));
      await p.mouse.move(0, 0);
      await settle(p);
    },
  },
  { name: "meeting-menu", open: (p, c) => meetingMenu(p, c) },
  { name: "meeting-menu-dark", dark: true, open: (p, c) => meetingMenu(p, c) },
  { name: "meeting-menu-language", open: (p, c) => meetingMenu(p, c, "Language") },
  {
    name: "meeting-menu-custom",
    open: async (p, c) => {
      await meetingMenu(p, c, "Instructions");
      await p.getByRole("menu").last().locator('[role^="menuitem"]').filter({ hasText: ja("Custom …") }).click();
      await visible(p.getByRole("textbox", { name: ja("Custom instructions") }));
      await settle(p);
    },
  },
  { name: "meeting-menu-consent", open: (p, c) => meetingMenu(p, c, "Consent") },
  { name: "meeting-attendees", open: (p, c) => meetingAttendees(p, c) },
  { name: "meeting-attendees-guest", open: (p, c) => meetingAttendees(p, c, "Zoe Gast") },
  { name: "meeting-attendees-dark", dark: true, open: (p, c) => meetingAttendees(p, c) },
  { name: "phone-meeting-attendees", phone: true, open: (p, c) => meetingAttendees(p, c, "Zoe Gast") },
  { name: "meeting-events", open: meetingEvents },
  { name: "meeting-events-dark", dark: true, open: meetingEvents },
  { name: "phone-meeting-events", phone: true, open: meetingEvents },
  { name: "meeting-shared", signedOut: true, open: meetingShared },
  { name: "phone-meeting-shared", signedOut: true, phone: true, open: meetingShared },
  // Whiteboard, diagrams, formulas, workflow canvas.
  {
    name: "whiteboard",
    open: async (p, c) => {
      await go(p, c, `#page=${c.ids.boardId}`);
      await visible(p.locator(".wb-sticky"));
    },
  },
  { name: "whiteboard-dark", dark: true, open: async (p, c) => {
    await go(p, c, `#page=${c.ids.boardId}`);
    await visible(p.locator(".wb-sticky"));
  } },
  {
    name: "mermaid-katex",
    open: async (p, c) => {
      await openDocument(p, c, c.ids.diagramsId);
      await visible(p.locator(".katex").first());
      await visible(p.locator(".mermaid-block img, .mermaid-block svg"));
    },
  },
  {
    name: "mermaid-katex-dark",
    dark: true,
    open: async (p, c) => {
      await openDocument(p, c, c.ids.diagramsId);
      await visible(p.locator(".katex").first());
      await visible(p.locator(".mermaid-block img, .mermaid-block svg"));
    },
  },
  // Formulas (unit U4+).
  { name: "math-popover", open: (p, c) => mathPopover(p, c) },
  { name: "math-popover-dark", dark: true, open: (p, c) => mathPopover(p, c) },
  { name: "math-popover-block", open: (p, c) => mathPopover(p, c, ".math-block") },
  {
    name: "math-popover-results",
    open: async (p, c) => {
      const editor = await mathPopover(p, c);
      await mathResults(p, editor);
      await editor.getByRole("group", { name: ja("Calculate") }).getByRole("button").first().hover();
    },
  },
  {
    name: "math-popover-error",
    open: async (p, c) => {
      const editor = await mathPopover(p, c);
      await mathType(p, editor, String.raw`\frac{`);
      await visible(editor.getByRole("status"));
      await editor.getByRole("button", { name: ja("Fraction"), exact: true }).hover();
    },
  },
  {
    name: "math-popover-empty",
    open: async (p, c) => {
      const editor = await mathPopover(p, c);
      await mathType(p, editor, "");
      await visible(editor.getByRole("status"));
    },
  },
  { name: "math-dialog", open: mathNew },
  { name: "math-dialog-dark", dark: true, open: mathNew },
  {
    name: "math-dialog-results",
    open: async (p, c) => mathResults(p, await mathNew(p, c)),
  },
  { name: "phone-math-dialog", phone: true, open: (p, c) => mathEditor(p, c) },
  {
    name: "phone-math-dialog-results",
    phone: true,
    open: async (p, c) => mathResults(p, await mathEditor(p, c)),
  },
  {
    name: "phone-math-dialog-empty",
    phone: true,
    open: async (p, c) => {
      const editor = await mathEditor(p, c);
      await mathType(p, editor, "");
      await visible(editor.getByRole("status"));
    },
  },
  {
    name: "workflow-canvas",
    open: async (p, c) => {
      await go(p, c, `#page=${c.ids.workflowId}`);
      await visible(p.locator(".react-flow__node"));
    },
  },
  // Workflows (unit U4+): the editor with the panel of a node, the list, a
  // narrow window, the placeholder picker and a chip's filters; the dialogs;
  // the start screen of an empty workflow; approvals, runs, versions and the
  // changes since the active version; phones; the database rules.
  { name: "workflow-panel-trigger", open: (p, c) => workflowPanel(p, c, 0) },
  { name: "workflow-panel-trigger-dark", dark: true, open: (p, c) => workflowPanel(p, c, 0) },
  { name: "workflow-panel-action", open: (p, c) => workflowPanel(p, c, 1) },
  { name: "workflow-panel-action-dark", dark: true, open: (p, c) => workflowPanel(p, c, 1) },
  {
    name: "workflow-placeholder-picker",
    open: async (p, c) => {
      const panel = await workflowPanel(p, c, 1);
      await panel.getByRole("button", { name: PLACEHOLDER_BUTTON }).first().click();
      await visible(panel.getByRole("dialog", { name: ja("Choose a placeholder") }).getByRole("option"));
      await settle(p);
    },
  },
  {
    name: "workflow-chip-filters",
    open: async (p, c) => {
      const panel = await workflowPanel(p, c, 1);
      await panel.locator(".wf-chip").first().click();
      await visible(panel.locator(".wf-filter-pop"));
      await settle(p);
    },
  },
  {
    name: "workflow-palette-hover",
    open: async (p, c) => {
      await workflowCanvas(p, c);
      await p.locator(".wf-side").getByRole("option").nth(2).hover();
    },
  },
  {
    name: "workflow-list",
    open: async (p, c) => {
      await workflowCanvas(p, c);
      await p.getByRole("button", { name: ja("List"), exact: true }).click();
      await p.locator(".wf-list-node").first().click();
      await visible(p.locator(".wf-panel"));
      await p.locator(".wf-list-node").nth(1).hover();
    },
  },
  { name: "workflow-narrow", width: 1000, open: (p, c) => workflowPanel(p, c, 0) },
  { name: "workflow-dry-run", open: (p, c) => workflowDraftButton(p, c, ja("Dry run"), 0) },
  { name: "workflow-test-run", open: (p, c) => workflowDraftButton(p, c, ja("Test run"), 1) },
  { name: "workflow-activate", open: workflowActivate },
  { name: "workflow-activate-dark", dark: true, open: workflowActivate },
  { name: "workflow-settings", open: (p, c) => workflowDraftButton(p, c, ja("Workflow settings")) },
  {
    name: "workflow-connect",
    open: async (p, c) => {
      await workflowCanvas(p, c);
      await p.locator(".react-flow__node").first().focus();
      await p.keyboard.press("c");
      await visible(p.getByRole("dialog", { name: new RegExp(ja("Connect “{0}”", ".+")) }));
      await settle(p);
    },
  },
  { name: "workflow-start", open: workflowStart },
  { name: "workflow-start-dark", dark: true, open: workflowStart },
  {
    name: "workflow-start-append",
    open: async (p, c) => {
      const dialog = await workflowStartDialog(p, c, () => p.getByRole("button", { name: ja("Start blank") }).click());
      await dialog.getByRole("option").nth(1).hover();
    },
  },
  { name: "workflow-start-template", open: (p, c) => workflowStartDialog(p, c, () => p.locator("[data-template]").first().click()) },
  { name: "workflow-start-ai", open: (p, c) => workflowStartDialog(p, c, () => p.getByRole("button", { name: ja("Draft with AI") }).click()) },
  { name: "workflow-approvals", open: (p, c) => leaveWorkflow(p, c) },
  { name: "workflow-approvals-dark", dark: true, open: (p, c) => leaveWorkflow(p, c) },
  {
    name: "workflow-runs",
    open: async (p, c) => {
      await leaveRuns(p, c);
      await p.locator(".wf-run-list li").first().hover();
    },
  },
  { name: "workflow-runs-dark", dark: true, open: leaveRuns },
  { name: "workflow-run-failed", open: (p, c) => leaveRun(p, c, 0) },
  { name: "workflow-run-failed-dark", dark: true, open: (p, c) => leaveRun(p, c, 0) },
  { name: "workflow-run-waiting", open: (p, c) => leaveRun(p, c, 1) },
  { name: "workflow-versions", open: leaveVersions },
  {
    name: "workflow-changes",
    open: async (p, c) => {
      await leaveEditor(p, c);
      await p.getByRole("button", { name: ja("Draft · 1 change since version {0}", 1) }).click();
      await visible(p.locator(".wf-changesbar"));
      await settle(p);
    },
  },
  {
    name: "workflow-pause",
    open: async (p, c) => {
      await leaveEditor(p, c);
      await p.getByRole("button", { name: ja("Pause"), exact: true }).click();
      await visible(p.getByRole("dialog", { name: ja("Pause the workflow") }).getByRole("checkbox"));
      await settle(p);
    },
  },
  { name: "phone-workflow", phone: true, open: async (p, c) => {
    await openWorkflow(p, c);
    await visible(p.locator(".wf-list-node"));
  } },
  { name: "phone-workflow-approvals", phone: true, open: (p, c) => leaveWorkflow(p, c) },
  { name: "phone-workflow-runs", phone: true, open: leaveRuns },
  { name: "phone-workflow-run-failed", phone: true, open: (p, c) => leaveRun(p, c, 0) },
  { name: "automations", open: automations },
  { name: "automations-dark", dark: true, open: automations },
  { name: "phone-automations", phone: true, open: automations },
  { name: "automations-edit", open: (p, c) => automationEdit(p, c) },
  { name: "automations-edit-notify", open: (p, c) => automationEdit(p, c, 1) },
  { name: "phone-automations-edit", phone: true, open: (p, c) => automationEdit(p, c) },
  {
    name: "automations-schedule",
    open: async (p, c) => {
      const dialog = await automations(p, c);
      await dialog.getByRole("button", { name: ja("Create a record every Monday at 09:00") }).click();
      await visible(dialog.locator(".automation-editor"));
      await settle(p);
    },
  },
  { name: "automations-task", open: automationTask },
  { name: "automations-task-dark", dark: true, open: automationTask },
  { name: "phone-automations-task", phone: true, open: automationTask },
  {
    name: "automations-task-picker",
    open: async (p, c) => {
      const dialog = await automationTask(p, c);
      await dialog.getByRole("button", { name: PLACEHOLDER_BUTTON }).first().click();
      await visible(dialog.getByRole("dialog", { name: ja("Choose a placeholder") }).getByRole("option"));
      await settle(p);
    },
  },
  // The editor's own parts (Tailwind unit U4+, modules/editor-kit/ui): the
  // blocks' controls, the "/" menu, the marketplace dialogs.
  { name: "editor-blocks", open: openBlocks },
  { name: "editor-blocks-dark", dark: true, open: openBlocks },
  { name: "phone-editor-blocks", phone: true, open: openBlocks },
  { name: "editor-blocks-flow-text", open: openFlowText },
  { name: "editor-blocks-flow-text-dark", dark: true, open: openFlowText },
  { name: "phone-editor-blocks-flow-text", phone: true, open: openFlowText },
  {
    name: "editor-blocks-hover",
    open: async (p, c) => {
      const doc = await openBlocks(p, c);
      await doc.getByRole("button", { name: ja("Configure metric") }).nth(1).hover();
    },
  },
  {
    name: "editor-blocks-flow-hover",
    open: async (p, c) => {
      const doc = await openBlocks(p, c);
      await doc.getByRole("button", { name: ja("Edit flows") }).hover();
    },
  },
  { name: "editor-blocks-metric-settings", open: openMetricSettings },
  { name: "editor-blocks-metric-settings-dark", dark: true, open: openMetricSettings },
  { name: "slash-menu-dark", dark: true, open: openSlashMenu },
  { name: "phone-slash-menu", phone: true, open: openSlashMenu },
  { name: "slash-menu-kinds", open: openSlashKinds },
  { name: "slash-menu-kinds-dark", dark: true, open: openSlashKinds },
  {
    name: "slash-menu-kinds-hover",
    open: async (p, c) => {
      const menu = await openSlashKinds(p, c);
      await menu.getByRole("button", { name: ja("Back to all blocks") }).hover();
    },
  },
  {
    name: "slash-menu-empty",
    open: async (p, c) => {
      const menu = await openSlashMenu(p, c);
      await menu.getByRole("combobox", { name: ja("Search block") }).fill("zzzz");
      await visible(menu.getByText(ja("No matching block")));
    },
  },
  { name: "marketplace-publish", open: openPublish },
  { name: "marketplace-publish-dark", dark: true, open: openPublish },
  { name: "phone-marketplace-publish", phone: true, open: openPublish },
  { name: "marketplace-publish-pictures", open: publishWithPictures },
  { name: "phone-marketplace-publish-pictures", phone: true, open: publishWithPictures },
  { name: "marketplace-import-workflow", open: (p, c) => openImport(p, c, IMPORTS.workflow) },
  { name: "marketplace-import-workflow-dark", dark: true, open: (p, c) => openImport(p, c, IMPORTS.workflow) },
  { name: "phone-marketplace-import-workflow", phone: true, open: (p, c) => openImport(p, c, IMPORTS.workflow) },
  { name: "marketplace-import-appearance", open: (p, c) => openImport(p, c, IMPORTS.appearance) },
  { name: "marketplace-import-link-rules", open: (p, c) => openImport(p, c, IMPORTS["link-rules"]) },
  { name: "marketplace-import-document", open: (p, c) => openImport(p, c, IMPORTS.document) },
  {
    name: "marketplace-import-error",
    alert: { dialog: ja("Take over template"), text: "Snapshot: Vorlage ungültig." },
    open: (p, c) => openImport(p, c, null),
  },
  {
    name: "marketplace-import-error-dark",
    dark: true,
    alert: { dialog: ja("Take over template"), text: "Snapshot: Vorlage ungültig." },
    open: (p, c) => openImport(p, c, null),
  },
  // Typed into the blocks page: last of the editor's states.
  {
    name: "slash-menu-caret",
    open: async (p, c) => {
      await openBlocks(p, c);
      const last = docText(p).locator("p").filter({ hasText: "Ende" });
      await last.click();
      await p.keyboard.press("End");
      await p.keyboard.type("/");
      await visible(p.getByRole("listbox", { name: ja("Add block") }));
    },
  },
  // Administration (Tailwind unit U4+, modules/admin/ui): "Neu in Flowplan",
  // the storage usage and counts, the alerts by webhook, encryption, the
  // setup link's message.
  { name: "whats-new", open: whatsNew },
  { name: "whats-new-dark", dark: true, open: whatsNew },
  { name: "phone-whats-new", phone: true, open: whatsNew },
  {
    name: "whats-new-hover",
    open: async (p, c) => {
      await whatsNew(p, c);
      await p.getByRole("dialog", { name: ja("New in Flowplan") }).locator("details > summary").nth(1).hover();
    },
  },
  { name: "admin-storage", open: (p, c) => settingsSection(p, c, "#settings/instance/storage/space", "#contents dl") },
  { name: "phone-admin-storage", phone: true, open: (p, c) => settingsSection(p, c, "#settings/instance/storage/space", "#contents dl") },
  {
    name: "admin-alerts",
    async prepare(command, ids, admin) {
      await adminOps(admin, { action: "alerts.save", url: "https://alerts.example.test/hook", events: ["backup_failed", "worker_error", "security"] });
    },
    open: (p, c) => settingsSection(p, c, "#settings/instance/monitoring/operations", "#alerts fieldset"),
  },
  { name: "phone-admin-alerts", phone: true, open: (p, c) => settingsSection(p, c, "#settings/instance/monitoring/operations", "#alerts fieldset") },
  { name: "admin-encryption", open: (p, c) => settingsSection(p, c, "#settings/instance/security", ".encryption-settings") },
  {
    name: "setup-link-invalid",
    alert: { dialog: ja("Setup link"), text: ja("This setup link is damaged – perhaps it was cut off when it was copied.") },
    open: async (p, c) => {
      await go(p, c, "#setup?config=v1.!!!");
      await visible(p.getByRole("dialog", { name: ja("Setup link") }));
    },
  },
  {
    name: "phone-setup-link-invalid",
    phone: true,
    alert: { dialog: ja("Setup link"), text: ja("This setup link is damaged – perhaps it was cut off when it was copied.") },
    open: async (p, c) => {
      await go(p, c, "#setup?config=v1.!!!");
      await visible(p.getByRole("dialog", { name: ja("Setup link") }));
    },
  },
  // Flashcards: #study and the statistics (unit U4+); the decks only for these states.
  { name: "study-screen", prepare: studyDecksSeed, open: studyScreen },
  { name: "study-screen-dark", dark: true, open: studyScreen },
  { name: "phone-study-screen", phone: true, open: studyScreen },
  { name: "phone-study-screen-dark", phone: true, dark: true, open: studyScreen },
  {
    name: "study-screen-hover",
    open: async (p, c) => {
      await studyScreen(p, c);
      await p.locator(".study-deck-list li").first().getByTitle(ja("Open the deck")).hover();
    },
  },
  { name: "study-deck-stats", open: studyDeckStats },
  { name: "study-deck-stats-dark", dark: true, open: studyDeckStats },
  { name: "phone-study-deck-stats", phone: true, open: studyDeckStats },
  {
    name: "study-screen-empty",
    prepare: studyDecksPurge,
    open: async (p, c) => {
      await go(p, c, "#study");
      await visible(p.getByRole("heading", { name: ja("No flashcards yet") }));
    },
  },
  // The AI (Tailwind unit U4+): Ask (empty, the model's details, the
  // privacy note, an answer with sources, a plan, phone sheet and pill),
  // the writing assistant and its actions, titles, summaries, AI
  // properties, the settings and, last, a used-up quota.
  { name: "ai-ask-empty", prepare: aiOn, open: (p, c) => askEmpty(p, c) },
  { name: "ai-ask-empty-dark", dark: true, open: (p, c) => askEmpty(p, c) },
  { name: "phone-ai-ask-empty", phone: true, open: (p, c) => askEmpty(p, c, true) },
  {
    name: "phone-ai-ask-pill",
    phone: true,
    open: async (p, c) => {
      const panel = await askEmpty(p, c, true);
      await panel.getByRole("button", { name: ja("Minimise") }).click();
      await visible(p.locator(".ask-panel-pill"));
    },
  },
  {
    name: "ai-ask-model",
    open: async (p, c) => {
      const panel = await askEmpty(p, c);
      const model = panel.locator(".ai-ask-box").getByRole("button", { name: /GPT-4\.1 mini/ });
      await model.click();
      await visible(panel.locator(`[id="${await model.getAttribute("aria-controls")}"]`));
    },
  },
  {
    name: "ai-ask-privacy",
    open: async (p, c) => {
      const panel = await askEmpty(p, c);
      const note = panel.locator(".ai-ask-note").getByRole("button").first();
      await note.click();
      await visible(panel.locator(".ai-ask-note .ask-disclosure-body"));
    },
  },
  { name: "ai-ask-answer", open: (p, c) => askAnswer(p, c) },
  { name: "ai-ask-answer-dark", dark: true, open: (p, c) => askAnswer(p, c) },
  { name: "phone-ai-ask-answer", phone: true, open: (p, c) => askAnswer(p, c, true) },
  {
    name: "ai-ask-sources",
    open: async (p, c) => {
      const panel = await askAnswer(p, c);
      await panel.locator(".ai-ask-sources-toggle").last().click();
      await settle(p);
    },
  },
  { name: "ai-ask-plan", open: (p, c) => askPlan(p, c) },
  { name: "ai-ask-plan-dark", dark: true, open: (p, c) => askPlan(p, c) },
  { name: "phone-ai-ask-plan", phone: true, open: (p, c) => askPlan(p, c, true) },
  { name: "ai-writer", open: openWriter },
  { name: "ai-writer-preview", open: writerPreview },
  { name: "ai-writer-preview-dark", dark: true, open: writerPreview },
  { name: "phone-ai-writer", phone: true, open: openWriter },
  { name: "phone-ai-writer-preview", phone: true, open: writerPreview },
  {
    name: "ai-actions",
    open: async (p, c) => {
      const writer = await writerPreview(p, c);
      await writer.getByRole("button", { name: ja("Propose actions") }).click();
      const dialog = p.getByRole("dialog", { name: ja("AI actions") });
      await visible(dialog.locator(".ai-action-list"));
      await settle(p);
    },
  },
  { name: "ai-title-suggest", open: titleSuggest },
  { name: "phone-ai-title-suggest", phone: true, open: titleSuggest },
  { name: "ai-summary-page", open: pageSummary },
  { name: "ai-summary-database", open: databaseSummary },
  { name: "ai-field-editor", open: aiFieldEditor },
  { name: "ai-record", open: aiRecord },
  {
    name: "ai-settings-admin",
    // The AI states before counted their (estimated) tokens: the AI tile's
    // sparkline and the statistics would depend on which of them ran. Flushed
    // (the statistics read writes the counts kept in memory), then cleared.
    async prepare(command, ids, admin) {
      const flushed = await admin.api.get("/api/admin/monitoring?view=ai&days=30");
      if (!flushed.ok()) throw new Error(`AI statistics: ${flushed.status()}`);
      inDatabase(admin, (db) => {
        for (const table of ["metrics_ai", "metrics_ai_usage", "ai_quota_usage"]) db.exec(`DELETE FROM ${table}`);
      });
    },
    open: (p, c) => go(p, c, "#settings/instance/ai"),
  },
  { name: "ai-settings-admin-dark", dark: true, open: (p, c) => go(p, c, "#settings/instance/ai") },
  { name: "phone-ai-settings-admin", phone: true, open: (p, c) => go(p, c, "#settings/instance/ai") },
  { name: "ai-settings-quotas", open: (p, c) => go(p, c, "#settings/instance/ai/quota-limits") },
  { name: "ai-settings-personal", open: (p, c) => go(p, c, "#settings/ai") },
  { name: "ai-settings-personal-dark", dark: true, open: (p, c) => go(p, c, "#settings/ai") },
  { name: "phone-ai-settings-personal", phone: true, open: (p, c) => go(p, c, "#settings/ai") },
  // A used-up quota (ai-quota.spec.ts): the note in Ask, the bars in the usage.
  {
    name: "ai-quota-note",
    async prepare(command, ids) {
      await command({ action: "admin.aiQuotas", settings: { unit: "tokens", timeZone: "UTC", weekStart: "monday", warnAt: 80, workflowsCountInstance: true }, rules: [{ scope: "default", target: "", exempt: false, limits: { month: 1000 } }] });
      const d = new DatabaseSync(join(ids.dataDir, "flowplan.sqlite"));
      d.exec("PRAGMA busy_timeout=5000;");
      const user = d.prepare("SELECT id FROM users ORDER BY rowid LIMIT 1").get();
      // Whatever the states before used: replaced by a fixed amount, far over the limit.
      d.prepare("INSERT OR REPLACE INTO ai_quota_usage(day,user_id,model,kind,requests,tokens_in,tokens_out) VALUES(?,?,?,?,?,?,?)").run(new Date().toISOString().slice(0, 10), user.id, "gpt-4.1-mini", "person", 3, 600000, 250000);
      d.close();
    },
    open: async (p, c) => {
      const panel = await openAsk(p, c);
      await visible(panel.locator(".ai-quota-note"));
    },
  },
  { name: "ai-quota-usage", open: (p, c) => go(p, c, "#settings/usage") },
  // Flashcards: the focus mode and the public study page (unit U4+, part 2); the decks only for these states.
  { name: "study-focus", prepare: studyFocusSeed, open: (p, c) => studyFocus(p, c) },
  { name: "study-focus-dark", dark: true, open: (p, c) => studyFocus(p, c) },
  { name: "phone-study-focus", phone: true, open: (p, c) => studyFocus(p, c) },
  { name: "phone-study-focus-dark", phone: true, dark: true, open: (p, c) => studyFocus(p, c) },
  {
    name: "study-focus-hint",
    open: async (p, c) => {
      const focus = await studyFocus(p, c);
      await focus.locator(".study-hint button").click();
      await visible(focus.locator(".study-hint .study-text"));
    },
  },
  { name: "study-focus-revealed", open: (p, c) => studyRevealed(p, c) },
  { name: "study-focus-revealed-dark", dark: true, open: (p, c) => studyRevealed(p, c) },
  { name: "phone-study-focus-revealed", phone: true, open: (p, c) => studyRevealed(p, c) },
  {
    name: "study-focus-rate-hover",
    open: async (p, c) => {
      const focus = await studyRevealed(p, c);
      await focus.locator(".study-rate.rating-3").hover();
    },
  },
  {
    name: "study-focus-swipe",
    open: async (p, c) => {
      const focus = await studyRevealed(p, c);
      const box = await focus.locator(".study-card").boundingBox();
      await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await p.mouse.down();
      await p.mouse.move(box.x + box.width / 2 + box.width * 0.4, box.y + box.height / 2, { steps: 5 });
      await visible(p.locator(".study-swipe-label"));
    },
  },
  {
    name: "study-focus-menu",
    open: async (p, c) => {
      const focus = await studyFocus(p, c);
      await focus.locator(".study-card-menu").click();
      await visible(p.getByRole("menu"));
      await settle(p);
    },
  },
  {
    name: "study-focus-scratchpad",
    open: async (p, c) => {
      const focus = await studyFocus(p, c);
      await focus.locator(".study-scratch-toggle").click();
      await visible(focus.locator(".study-scratchpad-bar"));
      await settle(p);
    },
  },
  { name: "study-focus-cloze", open: (p, c) => studyFocus(p, c, "cloze") },
  { name: "study-focus-cloze-revealed", open: (p, c) => studyRevealed(p, c, "cloze") },
  {
    name: "study-focus-typed",
    open: async (p, c) => {
      const focus = await studyFocus(p, c, "typed");
      await focus.locator(".study-typed-input").fill("danek");
      await focus.locator(".study-reveal").click();
      await visible(focus.locator(".study-typed-result"));
      await settle(p);
    },
  },
  {
    name: "phone-study-focus-typed",
    phone: true,
    open: async (p, c) => {
      const focus = await studyFocus(p, c, "typed");
      await focus.locator(".study-typed-input").fill("bitte");
      await focus.locator(".study-reveal").click();
      await visible(focus.locator(".study-typed-result"));
      await settle(p);
    },
  },
  {
    name: "study-focus-choice",
    open: async (p, c) => {
      // The options' order follows the review's id: a fixed one per review.
      await p.addInitScript(() => {
        let n = 0;
        crypto.randomUUID = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      });
      const focus = await studyFocus(p, c, "choice");
      await focus.locator(".study-choice").last().click();
      await visible(focus.locator(".study-choice-mark"));
      await settle(p);
    },
  },
  { name: "study-focus-document", open: (p, c) => studyRevealed(p, c, "document") },
  { name: "study-focus-cloze-document-revealed", open: (p, c) => studyRevealed(p, c, "clozeDocument") },
  {
    name: "study-focus-flag",
    open: async (p, c) => {
      const focus = await studyFocus(p, c);
      await focus.locator(".study-card-menu").click();
      await p.getByRole("menuitemcheckbox").first().click();
      await visible(focus.locator(".study-card-flag"));
      await settle(p);
    },
  },
  { name: "study-focus-summary", open: (p, c) => studySummary(p, c, "summary") },
  { name: "phone-study-focus-summary", phone: true, open: (p, c) => studySummary(p, c, "summaryPhone") },
  { name: "public-study", signedOut: true, open: publicStudy },
  { name: "public-study-dark", signedOut: true, dark: true, open: publicStudy },
  { name: "phone-public-study", signedOut: true, phone: true, open: publicStudy },
  {
    name: "public-study-flipped",
    signedOut: true,
    open: async (p, c) => {
      await publicStudy(p, c);
      await p.locator(".public-flashcard-turn").first().click();
      await visible(p.locator(".public-flashcard-back"));
      await settle(p);
    },
  },
  {
    name: "public-study-modes-hover",
    signedOut: true,
    open: async (p, c) => {
      await publicStudy(p, c);
      await p.locator(".public-study-modes .button").first().hover();
    },
  },
  { name: "public-study-practice", signedOut: true, open: publicPractice },
  { name: "phone-public-study-practice", signedOut: true, phone: true, open: publicPractice },
  { name: "public-study-practice-dark", signedOut: true, dark: true, open: publicPractice },
  {
    name: "study-focus-purged",
    prepare: studyFocusPurge,
    open: async (p, c) => {
      await go(p, c, "#study");
      await visible(p.getByRole("heading", { name: ja("No flashcards yet") }));
    },
  },
  // Flashcards: the view "Lernen", the card list, the card and deck dialogs (unit U4+, part 3);
  // the decks only for these states.
  { name: "study-view", prepare: studyViewSeed, open: (p, c) => studyView(p, c) },
  { name: "study-view-dark", dark: true, open: (p, c) => studyView(p, c) },
  { name: "phone-study-view", phone: true, open: (p, c) => studyView(p, c) },
  { name: "phone-study-view-dark", phone: true, dark: true, open: (p, c) => studyView(p, c) },
  {
    name: "study-view-unset",
    open: async (p, c) => {
      await go(p, c, `#page=${String(STUDY_VIEW.decks[2])}`);
      await visible(p.getByRole("dialog", { name: ja("Set up cards") }));
      await settle(p);
    },
  },
  {
    name: "phone-study-view-unset",
    phone: true,
    open: async (p, c) => {
      await go(p, c, `#page=${String(STUDY_VIEW.decks[2])}`);
      await visible(p.getByRole("dialog", { name: ja("Set up cards") }));
      await settle(p);
    },
  },
  { name: "study-setup-type", open: studySetup("Card type") },
  { name: "study-setup-limits", open: studySetup("Daily limits") },
  { name: "study-setup-options", open: studySetup("Learning steps") },
  { name: "phone-study-setup-options", phone: true, open: studySetup("Learning steps") },
  { name: "study-prefs", open: (p, c) => studyPrefs(p, c) },
  { name: "study-prefs-dark", dark: true, open: (p, c) => studyPrefs(p, c) },
  { name: "phone-study-prefs", phone: true, open: (p, c) => studyPrefs(p, c) },
  { name: "study-optimize-few", open: (p, c) => studyOptimize(p, c, 1) },
  { name: "study-optimize", open: (p, c) => studyOptimize(p, c) },
  { name: "study-optimize-result", open: studyOptimized },
  { name: "study-optimize-result-dark", dark: true, open: studyOptimized },
  { name: "phone-study-optimize-result", phone: true, open: studyOptimized },
  { name: "study-card-list", open: studyCardChosen },
  { name: "study-card-list-dark", dark: true, open: studyCardChosen },
  { name: "phone-study-card-list", phone: true, open: studyCardChosen },
  {
    name: "study-card-list-sort-hover",
    open: async (p, c) => {
      const list = await studyCardList(p, c);
      await list.locator(".study-list-table thead button").first().click();
      await list.locator(".study-list-table thead button").nth(1).hover();
    },
  },
  {
    name: "study-card-list-help",
    open: async (p, c) => {
      const list = await studyCardList(p, c);
      await list.getByText(ja("Search by learning state")).click();
      await settle(p);
    },
  },
  {
    name: "study-card-info",
    open: async (p, c) => {
      const list = await studyCardList(p, c);
      await list.getByRole("button", { name: ja("Actions for “{0}”", "Wort 1") }).click();
      await p.getByRole("menuitem", { name: ja("Card info") }).click();
      await visible(p.getByRole("dialog", { name: ja("Card info") }).locator(".study-info-table"));
      await settle(p);
    },
  },
  {
    name: "phone-study-card-info",
    phone: true,
    open: async (p, c) => {
      const list = await studyCardList(p, c);
      await list.getByRole("button", { name: ja("Actions for “{0}”", "Wort 1") }).click();
      await p.getByRole("menuitem", { name: ja("Card info") }).click();
      await visible(p.getByRole("dialog", { name: ja("Card info") }).locator(".study-info-table"));
      await settle(p);
    },
  },
  {
    name: "study-due-dialog",
    open: async (p, c) => {
      const list = await studyCardChosen(p, c);
      await list.getByRole("button", { name: ja("Due date …") }).click();
      await visible(p.getByRole("dialog", { name: ja("Set due date") }));
      await settle(p);
    },
  },
  { name: "study-custom", open: studyCustom },
  {
    name: "study-custom-cram",
    open: async (p, c) => {
      await studyCustom(p, c);
      await p.getByRole("dialog", { name: ja("Custom study") }).locator("input[type=radio]").nth(3).check();
      await p.getByText(ja("Search by learning state")).click();
      await settle(p);
    },
  },
  { name: "phone-study-custom", phone: true, open: studyCustom },
  {
    name: "study-view-gone",
    prepare: studyViewPurge,
    open: async (p, c) => {
      await go(p, c, "#study");
      await visible(p.getByRole("heading", { name: ja("No flashcards yet") }));
    },
  },
  // Meetings (unit U4+): the screen, one meeting, editing, "Meeting planen", the
  // guest link's and the invitation's pages; the meetings only for these states.
  { name: "meetings-list", prepare: meetingsSeed, open: meetingsList },
  { name: "meetings-list-dark", dark: true, open: meetingsList },
  { name: "phone-meetings-list", phone: true, open: meetingsList },
  {
    name: "meetings-list-hover",
    open: async (p, c) => {
      await meetingsList(p, c);
      await p.locator(".meetings-list .meetings-item-open").nth(1).hover();
    },
  },
  { name: "meeting-view", open: meetingFull },
  { name: "meeting-view-dark", dark: true, open: meetingFull },
  { name: "phone-meeting-view", phone: true, open: meetingFull },
  { name: "phone-meeting-view-dark", phone: true, dark: true, open: meetingFull },
  { name: "meeting-view-narrow", width: 700, open: meetingFull },
  { name: "meeting-view-poll", open: (p, c) => meetingView(p, c, MEETINGS.poll) },
  { name: "phone-meeting-view-poll", phone: true, open: (p, c) => meetingView(p, c, MEETINGS.poll) },
  { name: "meeting-edit", open: meetingEdit },
  { name: "meeting-edit-dark", dark: true, open: meetingEdit },
  { name: "phone-meeting-edit", phone: true, open: meetingEdit },
  { name: "meeting-edit-more", open: meetingEditMore },
  { name: "phone-meeting-edit-more", phone: true, open: meetingEditMore },
  {
    name: "meeting-edit-summary-hover",
    open: async (p, c) => {
      await meetingEdit(p, c);
      await p.locator(".meeting-dialog details > summary").hover();
    },
  },
  {
    name: "meeting-edit-summary-focus",
    open: async (p, c) => {
      await meetingEdit(p, c);
      await p.keyboard.press("Shift");
      await p.locator(".meeting-dialog details > summary").focus();
    },
  },
  {
    name: "meeting-edit-untitled",
    open: async (p, c) => {
      await meetingEdit(p, c);
      await p.locator(".meeting-dialog form > input").first().fill("");
      await p.locator('.meeting-dialog input[type="date"]').first().focus();
    },
  },
  { name: "meeting-wizard", open: (p, c) => meetingWizardAt(p, c, 1) },
  { name: "meeting-wizard-dark", dark: true, open: (p, c) => meetingWizardAt(p, c, 1) },
  { name: "phone-meeting-wizard", phone: true, open: (p, c) => meetingWizardAt(p, c, 1) },
  { name: "meeting-wizard-when", open: (p, c) => meetingWizardAt(p, c, 2) },
  { name: "phone-meeting-wizard-when", phone: true, open: (p, c) => meetingWizardAt(p, c, 2) },
  { name: "meeting-wizard-poll-when", open: (p, c) => meetingWizardAt(p, c, 2, true) },
  { name: "meeting-wizard-who", open: (p, c) => meetingWizardAt(p, c, 3) },
  { name: "phone-meeting-wizard-who", phone: true, open: (p, c) => meetingWizardAt(p, c, 3) },
  { name: "meeting-wizard-extras", open: (p, c) => meetingWizardAt(p, c, 4) },
  { name: "meeting-wizard-summary", open: (p, c) => meetingWizardAt(p, c, 5, true) },
  { name: "meeting-wizard-summary-dark", dark: true, open: (p, c) => meetingWizardAt(p, c, 5, true) },
  { name: "phone-meeting-wizard-summary", phone: true, open: (p, c) => meetingWizardAt(p, c, 5, true) },
  { name: "meet-guest", signedOut: true, open: guestPage },
  { name: "meet-guest-dark", signedOut: true, dark: true, open: guestPage },
  { name: "phone-meet-guest", signedOut: true, phone: true, open: guestPage },
  { name: "meet-guest-waiting", signedOut: true, open: guestWaiting },
  { name: "phone-meet-guest-waiting", signedOut: true, phone: true, open: guestWaiting },
  { name: "meet-guest-admitted", signedOut: true, open: (p, c) => guestDecided(p, c, true) },
  {
    name: "meet-guest-refused",
    signedOut: true,
    alert: { dialog: null, text: `${ja("You were not let in.")}${ja("If that was a mistake, ask the person who invited you.")}` },
    open: (p, c) => guestDecided(p, c, false),
  },
  { name: "meet-invitation", signedOut: true, open: (p, c) => invitation(p, c, MEETINGS.invite) },
  { name: "meet-invitation-dark", signedOut: true, dark: true, open: (p, c) => invitation(p, c, MEETINGS.invite) },
  { name: "phone-meet-invitation", signedOut: true, phone: true, open: (p, c) => invitation(p, c, MEETINGS.invite) },
  { name: "meet-invitation-poll", signedOut: true, open: (p, c) => invitation(p, c, MEETINGS.invitePoll) },
  { name: "phone-meet-invitation-poll", signedOut: true, phone: true, open: (p, c) => invitation(p, c, MEETINGS.invitePoll) },
  {
    name: "meetings-empty",
    prepare: meetingsPurge,
    open: async (p, c) => {
      await meetingsScreen(p, c);
      await visible(p.locator(".meetings-empty"));
    },
  },
  {
    name: "phone-meetings-empty",
    phone: true,
    open: async (p, c) => {
      await meetingsScreen(p, c);
      await visible(p.locator(".meetings-empty"));
    },
  },
  {
    name: "meet-guest-gone",
    signedOut: true,
    prepare: meetingsOff,
    // The server's message is German (an API error, not translated).
    alert: { dialog: null, text: `${ja("This link no longer works")}Dieser Gastlink ist ungültig oder abgelaufen.` },
    open: async (p, c) => {
      await p.goto(`${c.origin}${MEETINGS.guest}`);
      await visible(p.locator('[data-tone="stop"]'));
      await settle(p);
    },
  },
  // Flashcards: the import wizards, the AI cards and image occlusion (unit U4+, part 4); the
  // decks only for these states.
  { name: "study-import", prepare: studyToolsSeed, open: studyImport },
  { name: "study-import-dark", dark: true, open: studyImport },
  { name: "phone-study-import", phone: true, open: studyImport },
  {
    name: "study-import-done",
    open: async (p, c) => {
      const wizard = await studyImport(p, c);
      await wizard.locator(".modal-actions .primary").click();
      await visible(p.locator(".study-notice"), 30_000);
      await settle(p);
    },
  },
  { name: "study-anki", open: studyAnki },
  { name: "study-anki-dark", dark: true, open: studyAnki },
  { name: "phone-study-anki", phone: true, open: studyAnki },
  { name: "study-ai-text", open: studyAiText },
  { name: "study-ai-file", open: studyAiFile },
  { name: "phone-study-ai-text", phone: true, open: studyAiText },
  { name: "study-ai-review", open: (p, c) => studyAiReview(p, c) },
  { name: "study-ai-review-dark", dark: true, open: (p, c) => studyAiReview(p, c) },
  { name: "study-ai-review-edit", open: (p, c) => studyAiReview(p, c, true) },
  { name: "phone-study-ai-review", phone: true, open: (p, c) => studyAiReview(p, c) },
  { name: "study-occlusion", open: (p, c) => studyOcclusion(p, c) },
  { name: "study-occlusion-revealed", open: (p, c) => studyOcclusion(p, c, true) },
  { name: "study-occlusion-dark", dark: true, open: (p, c) => studyOcclusion(p, c) },
  { name: "phone-study-occlusion", phone: true, open: (p, c) => studyOcclusion(p, c) },
  { name: "study-occlusion-editor", open: (p, c) => studyOcclusionEditor(p, c) },
  { name: "study-occlusion-editor-dark", dark: true, open: (p, c) => studyOcclusionEditor(p, c) },
  { name: "study-occlusion-editor-preview", open: (p, c) => studyOcclusionEditor(p, c, true) },
  { name: "study-occlusion-editor-760", width: 760, open: (p, c) => studyOcclusionEditor(p, c) },
  { name: "phone-study-occlusion-editor", phone: true, open: (p, c) => studyOcclusionEditor(p, c) },
  {
    name: "study-tools-gone",
    prepare: studyToolsPurge,
    open: async (p, c) => {
      await go(p, c, "#study");
      await visible(p.getByRole("heading", { name: ja("No flashcards yet") }));
    },
  },
  // Chat (unit U4+): the sidebar's section, the overview, a channel, a thread, the
  // composer, direct messages, a voice room, a call, the dialogs; chat only for these states.
  { name: "chat-overview", prepare: chatSeed, open: chatOverview },
  { name: "chat-overview-dark", dark: true, open: chatOverview },
  { name: "phone-chat-overview", phone: true, open: chatOverview },
  { name: "chat-overview-no-direct", open: (p, c) => chatOverview(p, c, { noDirect: true }) },
  {
    name: "chat-nav-hover",
    open: async (p, c) => {
      await chatOverview(p, c);
      await p.locator("[data-chat-nav] [data-chat-conversation]").first().hover();
    },
  },
  { name: "chat-channel", open: (p, c) => chatChannel(p, c) },
  { name: "chat-channel-dark", dark: true, open: (p, c) => chatChannel(p, c) },
  { name: "phone-chat-channel", phone: true, open: (p, c) => chatChannel(p, c) },
  { name: "phone-chat-channel-dark", phone: true, dark: true, open: (p, c) => chatChannel(p, c) },
  { name: "chat-channel-narrow", width: 700, open: (p, c) => chatChannel(p, c) },
  { name: "chat-message-tools", open: (p, c) => chatTools(p, c) },
  { name: "chat-message-tools-dark", dark: true, open: (p, c) => chatTools(p, c) },
  { name: "chat-message-menu", open: (p, c) => chatMenu(p, c, "Hallo") },
  {
    name: "chat-message-react",
    open: async (p, c) => {
      await chatTools(p, c);
      await chatMessage(p, "Kickoff am Montag").getByRole("button", { name: ja("React") }).click();
      await settle(p);
    },
  },
  {
    name: "chat-message-edit",
    open: async (p, c) => {
      await chatMenu(p, c, "Stand Oktober");
      await p.getByRole("menuitem", { name: ja("Edit") }).click();
      await visible(p.locator("[data-chat-message] textarea"));
      await settle(p);
    },
  },
  {
    name: "chat-thread-link-hover",
    open: async (p, c) => {
      await chatChannel(p, c);
      await chatMessage(p, "Kickoff am Montag").getByRole("button", { name: /2/ }).hover();
    },
  },
  {
    name: "chat-pins",
    open: async (p, c) => {
      await chatChannel(p, c);
      // Named by its count ("1 angeheftet"), titled "Angeheftete Nachrichten".
      await p.locator(`[data-chat-channel] header button[title="${ja("Pinned messages")}"]`).click();
      await settle(p);
    },
  },
  {
    name: "chat-scheduled-open",
    open: async (p, c) => {
      await chatChannel(p, c);
      await p.locator("[data-chat-channel] details > summary").click();
      await settle(p);
    },
  },
  { name: "chat-thread", open: chatThread },
  { name: "chat-thread-dark", dark: true, open: chatThread },
  { name: "phone-chat-thread", phone: true, open: chatThread },
  {
    name: "chat-composer-focus",
    open: async (p, c) => {
      await chatChannel(p, c);
      await chatComposer(p).focus();
      await settle(p);
    },
  },
  {
    name: "chat-composer-mention",
    open: async (p, c) => {
      await chatChannel(p, c);
      await chatComposer(p).pressSequentially("Hallo @");
      await visible(p.getByRole("listbox"));
      await settle(p);
    },
  },
  {
    name: "phone-chat-composer-mention",
    phone: true,
    open: async (p, c) => {
      await chatChannel(p, c);
      await chatComposer(p).pressSequentially("Hallo @");
      await visible(p.getByRole("listbox"));
      await settle(p);
    },
  },
  {
    name: "chat-composer-pages",
    open: async (p, c) => {
      await chatChannel(p, c);
      await chatComposer(p).pressSequentially("Siehe #");
      await visible(p.getByRole("listbox"));
      await settle(p);
    },
  },
  {
    name: "chat-composer-later",
    open: async (p, c) => {
      await chatChannel(p, c);
      await chatComposer(p).fill("Später schicken");
      await p.getByRole("button", { name: ja("Send later") }).click();
      await visible(p.locator('[data-chat-channel] input[type="datetime-local"]'));
      await p.locator('[data-chat-channel] input[type="datetime-local"]').fill("2026-10-16T08:00");
      await settle(p);
    },
  },
  {
    name: "chat-composer-file",
    open: async (p, c) => {
      await chatChannel(p, c);
      await p.locator('[data-chat-channel] > section input[type="file"]').setInputFiles({ name: "notiz.txt", mimeType: "text/plain", buffer: Buffer.from("Notiz") });
      await visible(p.locator("[data-chat-channel] > section ul li").filter({ hasText: "notiz.txt" }));
      await settle(p);
    },
  },
  { name: "chat-direct", open: (p, c) => chatChannel(p, c, CHAT.direct) },
  { name: "chat-direct-dark", dark: true, open: (p, c) => chatChannel(p, c, CHAT.direct) },
  { name: "phone-chat-direct", phone: true, open: (p, c) => chatChannel(p, c, CHAT.direct) },
  { name: "chat-group", open: (p, c) => chatChannel(p, c, CHAT.group) },
  { name: "chat-archived", open: (p, c) => chatChannel(p, c, CHAT.archive) },
  {
    name: "chat-missing",
    open: (p, c) => chatOpen(p, c, "#chat/00000000-0000-4000-8000-0000000000ff", (q) => q.locator("[data-chat-channel]").or(q.getByRole("button", { name: ja("To all conversations") }))),
  },
  { name: "chat-voice-room", open: (p, c) => chatOpen(p, c, `#chat/${CHAT.voice}`, (q) => q.locator("[data-voice-room]").nth(1), { call: ["Ben Bauer", "Clara Conrad"], voice: true }) },
  { name: "chat-voice-room-dark", dark: true, open: (p, c) => chatOpen(p, c, `#chat/${CHAT.voice}`, (q) => q.locator("[data-voice-room]").nth(1), { call: ["Ben Bauer", "Clara Conrad"], voice: true }) },
  {
    name: "chat-voice-nav-hover",
    open: async (p, c) => {
      await chatOverview(p, c, { call: [], voice: true });
      await p.locator(`[data-chat-nav] [data-voice-room="${CHAT.voice}"]`).hover();
    },
  },
  { name: "chat-call-banner", open: (p, c) => chatChannel(p, c, CHAT.alpha, { call: ["Ben Bauer", "Clara Conrad"] }) },
  { name: "phone-chat-call-banner", phone: true, open: (p, c) => chatChannel(p, c, CHAT.alpha, { call: ["Ben Bauer"] }) },
  {
    name: "chat-call-announce",
    open: async (p, c) => {
      await chatChannel(p, c, CHAT.alpha, { call: [] });
      await p.getByRole("button", { name: ja("Start a call") }).click();
      await visible(p.locator("[data-chat-channel] header [role=dialog] textarea"));
      await settle(p);
    },
  },
  {
    name: "chat-call-announce-mention",
    open: async (p, c) => {
      await chatChannel(p, c, CHAT.alpha, { call: [] });
      await p.getByRole("button", { name: ja("Start a call") }).click();
      await p.locator("[data-chat-channel] header [role=dialog] textarea").pressSequentially("@");
      await visible(p.getByRole("listbox"));
      await settle(p);
    },
  },
  {
    name: "phone-chat-call-announce",
    phone: true,
    open: async (p, c) => {
      await chatChannel(p, c, CHAT.alpha, { call: [] });
      await p.getByRole("button", { name: ja("Start a call") }).click();
      await visible(p.locator("[data-chat-channel] header [role=dialog] textarea"));
      await settle(p);
    },
  },
  {
    name: "chat-notify-menu",
    open: async (p, c) => {
      await chatChannel(p, c);
      await p.locator("[data-chat-channel] header button[aria-haspopup]").last().click();
      await visible(p.getByRole("menu"));
      await settle(p);
    },
  },
  {
    name: "chat-remind",
    open: async (p, c) => {
      await chatMenu(p, c, "Hallo");
      await p.getByRole("menuitem", { name: ja("Remind me later") }).click();
      await visible(p.getByRole("dialog"));
      await settle(p);
    },
  },
  { name: "chat-new-channel", open: (p, c) => chatDialog(p, c, "New channel") },
  {
    name: "chat-new-channel-private",
    open: async (p, c) => {
      await chatDialog(p, c, "New channel");
      await p.getByRole("dialog").locator('input[type="checkbox"]').first().check();
      await settle(p);
    },
  },
  { name: "phone-chat-new-channel", phone: true, open: (p, c) => chatDialog(p, c, "New channel") },
  { name: "chat-new-direct", open: (p, c) => chatDialog(p, c, "New direct message") },
  {
    name: "chat-new-direct-picked",
    open: async (p, c) => {
      await chatDialog(p, c, "New direct message");
      const dialog = p.getByRole("dialog");
      await dialog.getByRole("option").first().click();
      await dialog.getByRole("combobox").fill("cl");
      await settle(p);
    },
  },
  { name: "chat-new-direct-dark", dark: true, open: (p, c) => chatDialog(p, c, "New direct message") },
  { name: "phone-chat-new-direct", phone: true, open: (p, c) => chatDialog(p, c, "New direct message") },
  { name: "chat-status", open: (p, c) => chatDialog(p, c, "Status") },
  { name: "chat-status-dark", dark: true, open: (p, c) => chatDialog(p, c, "Status") },
  { name: "phone-chat-status", phone: true, open: (p, c) => chatDialog(p, c, "Status") },
  { name: "chat-settings", open: (p, c) => chatSettings(p, c) },
  { name: "chat-settings-dark", dark: true, open: (p, c) => chatSettings(p, c) },
  { name: "phone-chat-settings", phone: true, open: (p, c) => chatSettings(p, c) },
  {
    name: "chat-settings-page-search",
    open: async (p, c) => {
      const dialog = await chatSettings(p, c);
      await dialog.getByRole("button", { name: ja("Remove link") }).click();
      await visible(dialog.getByRole("combobox"));
      await dialog.getByRole("combobox").fill("e");
      await settle(p);
    },
  },
  {
    name: "chat-settings-icon",
    open: async (p, c) => {
      await chatSettings(p, c);
      // Named by its emoji ("Symbol: 🚀. Ändern"), titled "Symbol".
      await p.getByRole("dialog").locator(`button[title="${ja("Icon")}"]`).click();
      await visible(p.getByRole("dialog", { name: ja("Channel icon") }));
      await settle(p);
    },
  },
  { name: "chat-settings-members", open: (p, c) => chatSettings(p, c, "Members") },
  { name: "phone-chat-settings-members", phone: true, open: (p, c) => chatSettings(p, c, "Members") },
  { name: "chat-settings-rights", open: (p, c) => chatSettings(p, c, "Permissions") },
  { name: "chat-settings-notify", open: (p, c) => chatSettings(p, c, "Notifications") },
  { name: "chat-settings-history", open: (p, c) => chatSettings(p, c, "History") },
  { name: "chat-direct-settings", open: async (p, c) => {
      await chatChannel(p, c, CHAT.direct);
      await p.getByRole("button", { name: ja("Conversation settings") }).click();
      await visible(p.getByRole("dialog"));
      await settle(p);
    },
  },
  // After chatOff: what the overview shows once the conversations and colleagues are gone.
  // The chat switched off again (chatOff): its place says so.
  { name: "chat-off", prepare: chatOff, open: (p, c) => chatOpen(p, c, "#chat", (page) => page.getByText(ja("Chat is switched off in this workspace."))) },
  // My tasks (Tailwind unit U4+, modules/tasks/ui).
  { name: "my-tasks", prepare: myTasksSeed, open: myTasks },
  { name: "my-tasks-dark", dark: true, open: myTasks },
  { name: "phone-my-tasks", phone: true, open: myTasks },
  { name: "phone-my-tasks-dark", phone: true, dark: true, open: myTasks },
  // The container queries of the rows (main ≤ 700px and ≤ 640px).
  { name: "my-tasks-900", width: 900, open: myTasks },
  { name: "my-tasks-760", width: 760, open: myTasks },
  {
    name: "my-tasks-row-hover",
    open: async (p, c) => {
      await myTasks(p, c);
      await myTaskRow(p, "Rechnung prüfen").hover();
      await p.locator(".my-task-handle").first().hover();
      await settle(p);
    },
  },
  {
    name: "my-tasks-record-hover",
    open: async (p, c) => {
      await myTasks(p, c);
      await p.locator(".my-tasks-group li.my-record .my-record-db").first().hover();
      await settle(p);
    },
  },
  { name: "my-tasks-menu", open: (p, c) => myTaskMenu(p, c) },
  { name: "my-tasks-menu-dark", dark: true, open: (p, c) => myTaskMenu(p, c) },
  {
    name: "my-tasks-menu-reminder",
    open: async (p, c) => {
      await myTaskMenu(p, c);
      await p.locator(".my-task-menu .page-menu-sub-trigger").filter({ hasText: ja("Reminder") }).click();
      await visible(p.locator(".my-task-menu-sub"));
      await settle(p);
    },
  },
  {
    name: "my-tasks-record-menu",
    open: async (p, c) => {
      await myTasks(p, c);
      await p.locator(".my-tasks-group li.my-record").first().locator(".my-record-title").click({ button: "right" });
      await visible(p.locator(".my-task-menu .my-task-menu-option"));
      await settle(p);
    },
  },
  {
    name: "my-tasks-bell-menu",
    open: async (p, c) => {
      await myTasks(p, c);
      await myTaskRow(p, "Präsentation überarbeiten").hover();
      await myTaskRow(p, "Präsentation überarbeiten").locator(".my-task-bell").click();
      await visible(p.locator(".my-task-bell-menu"));
      await settle(p);
    },
  },
  {
    name: "my-tasks-bell-menu-undated",
    open: async (p, c) => {
      await myTasks(p, c);
      await myTaskRow(p, "Ideen sammeln").hover();
      await myTaskRow(p, "Ideen sammeln").locator(".my-task-bell").click();
      await visible(p.locator(".my-task-bell-menu .dropdown-hint"));
      await settle(p);
    },
  },
  {
    name: "my-tasks-move-menu",
    open: async (p, c) => {
      await myTasks(p, c);
      await myTaskRow(p, "Rechnung prüfen").hover();
      await myTaskRow(p, "Rechnung prüfen").locator(".my-task-move").click();
      await visible(p.getByRole("menu"));
      await settle(p);
    },
  },
  { name: "my-tasks-selected", open: myTasksSelected },
  {
    name: "my-tasks-selected-due",
    open: async (p, c) => {
      await myTasksSelected(p, c);
      await p.locator(".my-tasks-bulk .toolbar-chip").first().click();
      await visible(p.locator(".my-tasks-bulk-due"));
      await settle(p);
    },
  },
  { name: "phone-my-tasks-selected", phone: true, open: async (p, c) => {
      await myTaskMenu(p, c, "Rechnung prüfen");
      await p.locator(".my-task-menu").getByRole("menuitem", { name: ja("Select"), exact: true }).click();
      await visible(p.locator(".my-tasks-bulk"));
      await settle(p);
    },
  },
  { name: "my-tasks-typing", open: (p, c) => myTasksTyping(p, c) },
  { name: "my-tasks-typing-dark", dark: true, open: (p, c) => myTasksTyping(p, c) },
  { name: "my-tasks-typing-chips", open: (p, c) => myTasksTyping(p, c, false) },
  { name: "phone-my-tasks-typing-chips", phone: true, open: (p, c) => myTasksTyping(p, c, false) },
  {
    name: "my-tasks-typing-chosen",
    open: async (p, c) => {
      await myTasksTyping(p, c);
      await p.keyboard.press("ArrowDown");
      await visible(p.locator('.my-tasks-similar [role="option"][aria-selected="true"]'));
      await settle(p);
    },
  },
  {
    name: "my-tasks-target",
    open: async (p, c) => {
      await myTasks(p, c);
      await p.locator(".my-tasks-target button").first().click();
      await visible(p.locator(".my-tasks-target-panel .my-tasks-target-name"));
      await settle(p);
    },
  },
  { name: "my-tasks-filters", open: myTasksFilters },
  { name: "my-tasks-filters-dark", dark: true, open: myTasksFilters },
  { name: "phone-my-tasks-filters", phone: true, open: myTasksFilters },
  {
    name: "my-tasks-filters-view-name",
    open: async (p, c) => {
      await myTasksFilters(p, c);
      const dialog = p.getByRole("dialog", { name: ja("Filters"), exact: true });
      await dialog.locator(".record-search input").fill("Login");
      await dialog.locator(".record-filters .button.compact").click();
      await visible(dialog.locator(".record-view-name input"));
      await settle(p);
    },
  },
  {
    name: "my-tasks-active-filters",
    open: async (p, c) => {
      await myTasksFilters(p, c);
      const dialog = p.getByRole("dialog", { name: ja("Filters"), exact: true });
      await dialog.locator(".my-tasks-done input").first().check();
      await dialog.locator(".my-tasks-source label").nth(1).click();
      await p.keyboard.press("Escape");
      await visible(p.locator(".my-tasks-active-filter"));
      await visible(p.locator(".my-tasks-group li.checked"));
      await p.locator(".my-tasks-active-filter").first().hover();
      await settle(p);
    },
  },
  {
    name: "phone-my-tasks-active-filters",
    phone: true,
    open: async (p, c) => {
      await myTasksFilters(p, c);
      const dialog = p.getByRole("dialog", { name: ja("Filters"), exact: true });
      await dialog.locator(".my-tasks-done input").first().check();
      await dialog.locator(".my-tasks-source label").nth(1).click();
      await p.keyboard.press("Escape");
      await visible(p.locator(".my-tasks-active-filter"));
      await settle(p);
    },
  },
  {
    name: "my-tasks-view-pressed",
    open: async (p, c) => {
      await myTasks(p, c);
      await p.locator(".my-tasks-records .chip-button").first().click();
      await visible(p.locator('.my-tasks-records .chip-button[aria-pressed="true"]'));
      await p.locator(".my-tasks-records .chip-remove").first().hover();
      await settle(p);
    },
  },
  { name: "phone-my-tasks-view", phone: true, open: async (p, c) => {
      await myTasks(p, c);
      await visible(p.locator(".my-tasks-records .chip-button"));
    },
  },
  { name: "my-tasks-props", open: myTasksProps },
  { name: "phone-my-tasks-props", phone: true, open: myTasksProps },
  {
    name: "my-tasks-search",
    open: async (p, c) => {
      await myTasks(p, c);
      await p.locator(".my-tasks-search input").fill("Angebot");
      await visible(p.locator(".my-tasks-search-clear"));
      await settle(p);
    },
  },
  {
    name: "my-tasks-search-empty",
    open: async (p, c) => {
      await myTasks(p, c);
      await p.locator(".my-tasks-search input").fill("Nichts dergleichen");
      await visible(p.locator(".my-tasks-search-empty"));
      await settle(p);
    },
  },
  {
    name: "phone-my-tasks-search",
    phone: true,
    open: async (p, c) => {
      await myTasks(p, c);
      await p.locator(".my-tasks-search-toggle").click();
      await p.locator(".my-tasks-search input").fill("Angebot");
      await visible(p.locator(".my-tasks-search-clear"));
      await settle(p);
    },
  },
  { name: "my-tasks-everywhere", open: myTasksEverywhere },
  { name: "phone-my-tasks-everywhere", phone: true, open: myTasksEverywhere },
  { name: "my-tasks-board", open: myTasksBoard },
  { name: "my-tasks-board-dark", dark: true, open: myTasksBoard },
  { name: "phone-my-tasks-board", phone: true, open: myTasksBoard },
  {
    name: "my-tasks-board-hover",
    open: async (p, c) => {
      await myTasksBoard(p, c);
      await p.locator(".my-task-card .my-task-card-title").first().hover();
      await settle(p);
    },
  },
  {
    name: "my-tasks-board-everywhere",
    open: async (p, c) => {
      await myTasksEverywhere(p, c);
      await p.locator(".my-tasks-layout label").filter({ hasText: ja("Board") }).click();
      await visible(p.locator(".my-task-card .my-task-workspace"));
      await settle(p);
    },
  },
  {
    name: "my-tasks-title-edit",
    open: async (p, c) => {
      await myTasks(p, c);
      await myTaskRow(p, "Rechnung prüfen").locator(".my-task-text").dblclick();
      await visible(p.locator(".my-task-title-edit"));
      await settle(p);
    },
  },
  {
    name: "my-tasks-record-title-edit",
    open: async (p, c) => {
      await myTasks(p, c);
      await p.locator(".my-tasks-group li.my-record").first().locator(".my-record-title").dblclick();
      await visible(p.locator(".my-record-editing .my-task-title-edit"));
      await settle(p);
    },
  },
  { name: "my-tasks-repeat-dialog", open: myTaskRepeatDialog },
  { name: "phone-my-tasks-repeat-dialog", phone: true, open: myTaskRepeatDialog },
  { name: "my-tasks-move-dialog", open: myTaskMoveDialog },
  { name: "phone-my-tasks-move-dialog", phone: true, open: myTaskMoveDialog },
  {
    name: "my-tasks-dragging",
    open: async (p, c) => {
      await myTasks(p, c);
      const row = myTaskRow(p, "Präsentation überarbeiten");
      await row.hover();
      const handle = await row.locator(".my-task-handle").boundingBox();
      const target = await p.locator(".my-tasks-group").filter({ hasText: "Rechnung prüfen" }).first().boundingBox();
      await p.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await p.mouse.down();
      await p.mouse.move(handle.x + 40, handle.y - 40, { steps: 5 });
      await visible(p.locator(".my-tasks-group.closed"));
      await p.mouse.move(target.x + 100, target.y + 20, { steps: 5 });
      await settle(p);
    },
  },
  {
    name: "my-tasks-folded",
    open: async (p, c) => {
      await myTasks(p, c);
      await p.locator(".my-tasks-group-toggle").first().click();
      await visible(p.locator('.my-tasks-group-toggle[aria-expanded="false"]'));
      await settle(p);
    },
  },
  // Its own fold ("Überfällig", the group my-tasks-folded folds first), so it also runs alone (--only).
  { name: "phone-my-tasks-folded", phone: true, prepare: (command) => command({ action: "tasks.folded", folded: ["Überfällig"] }), open: async (p, c) => {
      await myTasks(p, c);
      await visible(p.locator('.my-tasks-group-toggle[aria-expanded="false"]'));
      await settle(p);
    },
  },
  { name: "tasks-to-database", prepare: (command) => command({ action: "tasks.folded", folded: [] }), open: tasksToDatabase },
  { name: "tasks-to-database-dark", dark: true, open: tasksToDatabase },
  { name: "phone-tasks-to-database", phone: true, open: tasksToDatabase },
  { name: "task-date-suggest", open: taskDateSuggest },
  {
    name: "my-tasks-empty",
    prepare: myTasksPurge,
    open: async (p, c) => {
      // "Eigene": the own page "Aufgaben" is gone, other states' tasks are not.
      await p.addInitScript(() => localStorage.setItem("flowplan.myTasks.filters", JSON.stringify({ person: "own" })));
      await go(p, c, "#tasks");
      await visible(p.locator(".my-tasks .empty-state"));
      await settle(p);
    },
  },
  // What changes every later state, undone by workspace-look's prepare: banners to click away and
  // an announced maintenance (above the page), the instance moving (read-only),
  // no account yet (the setup screen and its restore).
  ...CALL_STATES,
  {
    name: "instance-banners",
    async prepare(command, ids, admin) {
      // The AI's states above undone: AI off, no quota rules (as before them); the calls' states' calls off.
      await aiOff(command);
      await callsSwitch(command, ids, false);
      for (const banner of BANNERS) await adminOps(admin, { action: "banners.save", banner });
      await adminOps(admin, { action: "maintenance.save", notice: MAINTENANCE });
    },
    open: async (p, c) => {
      await go(p, c, "#home");
      await visible(p.locator(".instance-banners .instance-banner"));
      await visible(p.locator(".maintenance-banner"));
    },
  },
  {
    name: "instance-banners-dark",
    dark: true,
    open: async (p, c) => {
      await go(p, c, "#home");
      await visible(p.locator(".instance-banners .instance-banner"));
    },
  },
  {
    name: "phone-instance-banners",
    phone: true,
    open: async (p, c) => {
      await go(p, c, "#home");
      await visible(p.locator(".instance-banners .instance-banner"));
    },
  },
  {
    name: "instance-banners-hover",
    open: async (p, c) => {
      await go(p, c, "#home");
      await p.getByRole("button", { name: ja("Close notice") }).first().hover();
    },
  },
  {
    name: "maintenance-banner-hover",
    open: async (p, c) => {
      await go(p, c, "#home");
      await p.locator(".maintenance-banner").getByRole("button").hover();
    },
  },
  {
    name: "open-in-app",
    open: (p, c) => openInApp(p, c),
  },
  {
    name: "open-in-app-dark",
    dark: true,
    open: (p, c) => openInApp(p, c),
  },
  {
    name: "phone-open-in-app",
    phone: true,
    open: (p, c) => openInApp(p, c),
  },
  {
    name: "open-in-app-hover",
    open: async (p, c) => {
      await openInApp(p, c);
      await p.locator(".open-in-app .instance-banner-link").first().hover();
    },
  },
  {
    name: "open-in-app-close-hover",
    open: async (p, c) => {
      await openInApp(p, c);
      await p.locator(".open-in-app .instance-banner-close").hover();
    },
  },
  {
    name: "phone-open-in-app-notice",
    phone: true,
    open: (p, c) => openInApp(p, c, { notice: true, first: true }),
  },
  {
    name: "admin-banner-preview",
    open: async (p, c) => {
      await go(p, c, "#settings/instance/maintenance");
      await p.getByRole("button", { name: ja("New banner"), exact: true }).click();
      await visible(p.locator(".admin-banner-preview .instance-banner"));
    },
  },
  {
    name: "move-banner",
    async prepare(command, ids, admin) {
      inDatabase(admin, (db) => db.prepare("INSERT INTO instance_settings (key, value) VALUES ('instanceMove', ?)").run(JSON.stringify({ readOnlyAt: 1 })));
    },
    open: async (p, c) => {
      await go(p, c, "#home");
      await visible(p.locator(".move-banner"));
    },
  },
  { name: "move-banner-dark", dark: true, signedOut: true, open: signInPage },
  {
    name: "move-banner-moved",
    phone: true,
    signedOut: true,
    async prepare(command, ids, admin) {
      inDatabase(admin, (db) => db.prepare("UPDATE instance_settings SET value=? WHERE key='instanceMove'").run(JSON.stringify({ readOnlyAt: 1, movedTo: "https://flowplan.example.test" })));
    },
    open: signInPage,
  },
  {
    name: "setup-restore",
    signedOut: true,
    async prepare(command, ids, admin) {
      // No account counts (demo accounts do not): the setup screen.
      inDatabase(admin, (db) => {
        db.prepare("DELETE FROM instance_settings WHERE key='instanceMove'").run();
        db.prepare("UPDATE users SET demo_until=?").run(Date.parse("2030-01-01T00:00:00Z"));
      });
    },
    open: (p, c) => setupRestore(p, c),
  },
  { name: "setup-restore-s3", signedOut: true, open: (p, c) => setupRestore(p, c, "S3") },
  { name: "setup-restore-sftp", signedOut: true, open: setupRestoreSftp },
  { name: "setup-restore-dark", signedOut: true, dark: true, open: setupRestoreSftp },
  { name: "phone-setup-restore", signedOut: true, phone: true, open: (p, c) => setupRestore(p, c, "S3") },
  // Workshop facilitation (Tailwind unit U4+, modules/whiteboards/ui/facilitation.tsx):
  // the private mode's banner and frame, a note of one's own, planning poker
  // voting and revealed, a card and the banner's button hovered, the timer's
  // music and its volume, the notice after revealing; dark, and on phones
  // (the docked layout).
  { name: "wb-facilitation", prepare: moderationPrepare(false), open: (p, c) => moderationBoard(p, c, false) },
  { name: "wb-facilitation-revealed", prepare: moderationPrepare(true), open: (p, c) => moderationBoard(p, c, true) },
  { name: "wb-facilitation-dark", dark: true, prepare: moderationPrepare(false), open: (p, c) => moderationBoard(p, c, false) },
  { name: "wb-facilitation-revealed-dark", dark: true, prepare: moderationPrepare(true), open: (p, c) => moderationBoard(p, c, true) },
  { name: "phone-wb-facilitation", phone: true, prepare: moderationPrepare(false), open: (p, c) => moderationBoard(p, c, false) },
  { name: "phone-wb-facilitation-revealed", phone: true, prepare: moderationPrepare(true), open: (p, c) => moderationBoard(p, c, true) },
  {
    name: "wb-facilitation-hover",
    prepare: moderationPrepare(false),
    open: async (p, c) => {
      await moderationBoard(p, c, false);
      await p.locator(".wb-poker-card[aria-pressed='false']").first().hover();
    },
  },
  {
    name: "wb-facilitation-hover-pressed",
    prepare: moderationPrepare(false),
    open: async (p, c) => {
      await moderationBoard(p, c, false);
      await p.locator(".wb-poker-card[aria-pressed='true']").hover();
    },
  },
  {
    name: "wb-facilitation-banner-hover",
    prepare: moderationPrepare(true),
    open: async (p, c) => {
      await moderationBoard(p, c, true);
      await p.locator(".wb-private-banner button").hover();
    },
  },
  {
    name: "wb-facilitation-poker-close-hover",
    prepare: moderationPrepare(true),
    open: async (p, c) => {
      await moderationBoard(p, c, true);
      await p.locator(".wb-poker header button").last().hover();
    },
  },
  {
    name: "wb-facilitation-music",
    prepare: moderationPrepare(true),
    open: async (p, c) => {
      await audioState(p, "running");
      await moderationBoard(p, c, true);
      await p.locator(".wb-music > button").click();
      await visible(p.locator(".wb-music-pop"));
      await p.locator(".wb-music-pop button").hover();
      await settle(p);
    },
  },
  {
    name: "wb-facilitation-unlock",
    prepare: moderationPrepare(false),
    open: async (p, c) => {
      await audioState(p, "suspended");
      await moderationBoard(p, c, false);
      await p.locator(".wb-music-unlock").hover({ timeout: 30_000 });
    },
  },
  {
    // Last of these: revealing ends private mode (the next prepare starts it anew).
    name: "wb-facilitation-notice",
    prepare: moderationPrepare(false),
    open: moderationReveal,
  },
  {
    name: "phone-wb-facilitation-notice-dark",
    phone: true,
    dark: true,
    prepare: moderationPrepare(false),
    open: moderationReveal,
  },
  // Diagram panels (Tailwind unit U4+, whiteboards part 2: shape-library.tsx,
  // diagram-panels.tsx, the timeline editor of timeline-item.tsx): the shape
  // library (a set chosen, hovered, a shape focused and hovered), the Mermaid
  // import with a preview and a skipped line, the timeline editor with its own
  // bars or bound to a database, the style bar's "On click"; dark, and on
  // phones (sheets; the editor's narrow rows).
  { name: "wb-rich-static", locale: "en-US", prepare: richStaticPrepare, open: async (page, ctx) => {
    await go(page, ctx, `#page=${ctx.ids.richDocumentId}`);
    await visible(page.locator(".wb-static .wb-tag").filter({ hasText: /^Design$/ }));
    await settle(page);
  } },
  ...["focus", "hover", "badge", "dark", "light-canvas", "phone"].map((mode) => ({
    name: `wb-rich-${mode}`, locale: "en-US", dark: mode === "dark" || mode === "light-canvas", phone: mode === "phone",
    prepare: richPrepare, open: richState(mode),
  })),
  ...["focus", "hover", "phone", "live-focus", "live-phone"].map((mode) => ({
    name: `wb-embed-${mode}`, locale: "en-US", dark: mode === "live-phone", phone: mode.endsWith("phone"),
    prepare: embedPrepare, open: embedState(mode),
  })),
  ...["ready", "selected", "light-canvas", "locked", "loading", "encrypted", "denied", "empty", "phone"].map((mode) => ({
    name: `wb-pagecard-${mode}`, locale: "en-US", dark: mode === "light-canvas" || mode === "locked",
    phone: mode === "phone", prepare: pageCardPrepare, open: pageCardState(mode),
  })),
  { name: "wb-minimap-focus", locale: "en-US", prepare: playerPrepare, open: (p, c) => minimapState(p, c, "focus") },
  { name: "wb-minimap-panel", locale: "en-US", prepare: playerPrepare, open: (p, c) => minimapState(p, c, "panel") },
  { name: "wb-minimap-dark", locale: "en-US", dark: true, prepare: playerPrepare, open: (p, c) => minimapState(p, c, "dark") },
  { name: "phone-wb-minimap", locale: "en-US", phone: true, prepare: playerPrepare, open: (p, c) => minimapState(p, c, "phone") },
  { name: "wb-zoom-focus", locale: "en-US", prepare: playerPrepare, open: (p, c) => zoomDockState(p, c, "focus") },
  { name: "wb-zoom-open-dark", locale: "en-US", dark: true, prepare: playerPrepare, open: (p, c) => zoomDockState(p, c, "open") },
  { name: "wb-zoom-narrow-rtl", locale: "en-US", prepare: playerPrepare, open: (p, c) => zoomDockState(p, c, "narrow") },
  { name: "phone-wb-zoom", locale: "en-US", phone: true, prepare: playerPrepare, open: (p, c) => zoomDockState(p, c, "phone") },
  { name: "wb-connect-handle-hover", prepare: connectedTablePrepare, open: (p, c) => connectState(p, c, "hover") },
  { name: "wb-connect-target", prepare: connectedTablePrepare, open: (p, c) => connectState(p, c, "target") },
  { name: "wb-connect-picker-keyboard", prepare: connectedTablePrepare, open: (p, c) => connectState(p, c, "picker") },
  { name: "wb-connect-picker-dark", dark: true, prepare: connectedTablePrepare, open: (p, c) => connectState(p, c, "picker") },
  { name: "wb-shape-library", prepare: diagramPrepare, open: shapeLibrary },
  { name: "wb-shape-library-dark", dark: true, prepare: diagramPrepare, open: shapeLibrary },
  { name: "phone-wb-shape-library", phone: true, prepare: diagramPrepare, open: shapeLibrary },
  {
    name: "wb-shape-library-set",
    prepare: diagramPrepare,
    open: async (p, c) => {
      const library = await shapeLibrary(p, c);
      await library.getByRole("radio", { name: "UML", exact: true }).click();
      await visible(library.getByRole("radio", { name: "UML", exact: true }).and(library.locator("[aria-checked='true']")));
      // The next set hovered, the first shape focused by keyboard.
      await library.getByRole("searchbox").press("ArrowDown");
      await library.getByRole("radio").nth(4).hover();
      await settle(p);
    },
  },
  {
    name: "wb-shape-library-shape-hover",
    prepare: diagramPrepare,
    open: async (p, c) => {
      const library = await shapeLibrary(p, c);
      await library.locator("button[data-shape]").nth(2).hover();
      await settle(p);
    },
  },
  { name: "wb-diagram-import", prepare: diagramPrepare, open: diagramImport },
  { name: "wb-diagram-import-dark", dark: true, prepare: diagramPrepare, open: diagramImport },
  { name: "phone-wb-diagram-import", phone: true, prepare: diagramPrepare, open: diagramImport },
  {
    name: "wb-timeline-editor",
    prepare: diagramPrepare,
    open: async (p, c) => {
      const editor = await timelineEditor(p, c);
      await editor.getByRole("button", { name: ja("Delete lane") }).first().hover();
      await settle(p);
    },
  },
  { name: "wb-timeline-editor-dark", dark: true, prepare: diagramPrepare, open: (p, c) => timelineEditor(p, c) },
  { name: "phone-wb-timeline-editor", phone: true, prepare: diagramPrepare, open: (p, c) => timelineEditor(p, c) },
  {
    name: "wb-timeline-editor-database",
    prepare: diagramPrepare,
    open: async (p, c) => {
      const editor = await timelineEditor(p, c, 1);
      await visible(editor.locator(".wb-timeline-note"));
      await settle(p);
    },
  },
  {
    name: "wb-diagram-link-select",
    prepare: diagramPrepare,
    open: async (p, c) => {
      const wb = await diagramBoard(p, c);
      await wb.locator(".wb-item.wb-sticky").click();
      const link = wb.getByRole("combobox", { name: ja("On click") });
      await visible(link);
      // The note's own link to the frame "Start", not "nothing".
      const value = await link.inputValue();
      if (value !== "frame:dia-frame") throw new Error(`On click: ${JSON.stringify(value)}`);
      await settle(p);
    },
  },
  // Rack panels (Tailwind unit U4+, whiteboards part 3: the device library,
  // ports and cables, the NetBox import of rack-panels.tsx, the device card of
  // rack-card.tsx): the library with an own device (a device focused by
  // keyboard, the own device's delete button hovered), the port and cable
  // tables (a row hovered), the NetBox import, the device card; dark, and on
  // phones (sheets).
  { name: "wb-rack-library", prepare: rackPrepare, open: rackLibrary },
  { name: "wb-rack-library-dark", dark: true, prepare: rackPrepare, open: rackLibrary },
  { name: "phone-wb-rack-library", phone: true, prepare: rackPrepare, open: rackLibrary },
  {
    name: "wb-rack-library-focus",
    prepare: rackPrepare,
    open: async (p, c) => {
      const library = await rackLibrary(p, c);
      // The first rack preset hovered, the first device focused by keyboard.
      await library.getByRole("searchbox").focus();
      await p.keyboard.press("Tab");
      await p.keyboard.press("Tab");
      await p.keyboard.press("Tab");
      await p.keyboard.press("Tab");
      await library.getByTitle(ja("Delete own device")).hover();
      // Search, the three rack presets, then the first device.
      const focused = await p.evaluate(() => {
        const el = document.activeElement;
        return el?.tagName === "BUTTON" && el.closest("section")?.getAttribute("aria-label") !== "Racks" ? el.textContent : null;
      });
      if (!focused) throw new Error("No device of the library focused");
      await settle(p);
    },
  },
  {
    name: "wb-rack-ports",
    prepare: rackPrepare,
    open: async (p, c) => {
      const dialog = await rackTable(p, c);
      await dialog.locator("tbody tr").nth(1).hover();
      await settle(p);
    },
  },
  { name: "wb-rack-ports-dark", dark: true, prepare: rackPrepare, open: (p, c) => rackTable(p, c) },
  { name: "phone-wb-rack-ports", phone: true, prepare: rackPrepare, open: (p, c) => rackTable(p, c) },
  { name: "wb-rack-cables", prepare: rackPrepare, open: (p, c) => rackTable(p, c, "cables") },
  { name: "wb-rack-netbox", prepare: rackPrepare, open: rackNetbox },
  { name: "wb-rack-netbox-dark", dark: true, prepare: rackPrepare, open: rackNetbox },
  { name: "phone-wb-rack-netbox", phone: true, prepare: rackPrepare, open: rackNetbox },
  {
    name: "wb-device-card",
    prepare: rackPrepare,
    open: async (p, c) => {
      const card = await deviceCard(p, c);
      // The first copy button (after the close button) hovered.
      await card.getByRole("button").nth(1).hover();
      await settle(p);
    },
  },
  { name: "wb-device-card-dark", dark: true, prepare: rackPrepare, open: (p, c) => deviceCard(p, c, true) },
  // The details panel (Tailwind unit U4+, whiteboards part 4: RackInspector
  // and its forms, ports and cables, RackStyleControls in the style bar of
  // rack-panels.tsx): the rack (over its power limit, warnings, a clashing
  // device; a device of its list hovered), the server (a port's field focused,
  // a link hovered; an invalid MAC address with a port's remove button hovered, dark a port's;
  // the roles' suggestions with one hovered; connecting a port and adding
  // ports, a role's remove button hovered), the PDU (overloaded), the cable
  // (a second cable on its port); dark, and on phones (sheets).
  {
    name: "wb-rack-details-rack",
    prepare: rackPrepare,
    open: async (p, c) => {
      const details = await rackDetails(p, c, "rack");
      await details.getByRole("button", { name: /srv-01/ }).hover();
      await settle(p);
    },
  },
  {
    name: "wb-rack-details-rack-dark",
    dark: true,
    prepare: rackPrepare,
    open: async (p, c) => {
      await rackDetails(p, c, "rack");
      // The style bar's flip button hovered.
      await p.locator(".whiteboard").getByRole("button", { name: ja("Show the rear") }).hover();
      await settle(p);
    },
  },
  { name: "phone-wb-rack-details-rack", phone: true, prepare: rackPrepare, open: (p, c) => rackDetails(p, c, "rack") },
  {
    name: "wb-rack-details-device",
    prepare: rackPrepare,
    open: async (p, c) => {
      const details = await rackDetails(p, c);
      await details.getByRole("textbox", { name: ja("Port name") }).nth(1).focus();
      await details.getByRole("button", { name: "Rack A" }).hover();
      await settle(p);
    },
  },
  { name: "wb-rack-details-device-dark", dark: true, prepare: rackPrepare, open: (p, c) => rackDetails(p, c) },
  { name: "phone-wb-rack-details-device", phone: true, prepare: rackPrepare, open: (p, c) => rackDetails(p, c) },
  {
    name: "wb-rack-details-error",
    prepare: rackPrepare,
    alert: MAC_ERROR,
    open: async (p, c) => {
      const details = await rackDetailsError(p, c, ja("MAC address"));
      await details.getByRole("button", { name: ja("Remove port {0}", "eth1") }).hover();
      await settle(p);
    },
  },
  { name: "wb-rack-details-port-error-dark", dark: true, prepare: rackPrepare, alert: MAC_ERROR, open: (p, c) => rackDetailsError(p, c, ja("MAC address of {0}", "eth1")) },
  {
    name: "wb-rack-details-roles",
    prepare: rackPrepare,
    open: async (p, c) => {
      const details = await rackDetails(p, c);
      await details.getByRole("textbox", { name: ja("Roles"), exact: true }).focus();
      const suggestions = details.getByRole("group", { name: ja("Suggestions") });
      await suggestions.getByRole("button").first().hover();
      await settle(p);
    },
  },
  {
    name: "wb-rack-details-connect",
    prepare: rackPrepare,
    open: async (p, c) => {
      const details = await rackDetails(p, c);
      await details.getByRole("button", { name: ja("Connect …") }).first().click();
      await details.getByText(ja("Add ports"), { exact: true }).click();
      await visible(details.getByRole("combobox", { name: "Port", exact: true }));
      await details.getByRole("button", { name: ja("Remove role “{0}”", "Hypervisor") }).hover();
      await settle(p);
    },
  },
  { name: "wb-rack-details-pdu", prepare: rackPrepare, open: (p, c) => rackDetails(p, c, "pdu") },
  { name: "wb-rack-details-pdu-dark", dark: true, prepare: rackPrepare, open: (p, c) => rackDetails(p, c, "pdu") },
  { name: "wb-rack-details-cable", prepare: rackPrepare, open: (p, c) => rackDetails(p, c, "cable") },
  { name: "wb-rack-details-cable-dark", dark: true, prepare: rackPrepare, open: (p, c) => rackDetails(p, c, "cable") },
  { name: "phone-wb-rack-details-cable", phone: true, prepare: rackPrepare, open: (p, c) => rackDetails(p, c, "cable") },
  { name: "wb-player-motion", locale: "en-US", prepare: playerPrepare, open: (p, c) => playerState(p, c, "motion") },
  { name: "wb-player-broken-focus", locale: "en-US", prepare: playerPrepare, open: (p, c) => playerState(p, c, "broken-focus") },
  { name: "wb-player-broken-hover", locale: "en-US", prepare: playerPrepare, open: (p, c) => playerState(p, c, "broken-hover") },
  { name: "wb-player-hint-dark", locale: "en-US", dark: true, prepare: playerPrepare, open: (p, c) => playerState(p, c, "hint") },
  { name: "wb-player-back-focus", locale: "en-US", prepare: playerPrepare, open: (p, c) => playerState(p, c, "back") },
  { name: "phone-wb-player", locale: "en-US", phone: true, prepare: playerPrepare, open: (p, c) => playerState(p, c, "base") },
  { name: "wb-player-embed", locale: "en-US", prepare: playerPrepare, open: (p, c) => playerState(p, c, "embed") },
  { name: "phone-wb-player-embed", locale: "en-US", phone: true, prepare: playerPrepare, open: (p, c) => playerState(p, c, "embed") },
  { name: "wb-arrange-row-hover", locale: "en-US", prepare: diagramPrepare, open: (p, c) => arrangeControl(p, c, "Arrange", "Align left") },
  { name: "wb-arrange-action-dark", locale: "en-US", dark: true, prepare: diagramPrepare, open: (p, c) => arrangeControl(p, c, "Arrange", "Stack as a row") },
  { name: "phone-wb-arrange", locale: "en-US", phone: true, prepare: diagramPrepare, open: (p, c) => arrangeControl(p, c, "Arrange") },
  { name: "wb-arrange-link", locale: "en-US", prepare: diagramPrepare, open: (p, c) => arrangeControl(p, c, "Link") },
  { name: "wb-arrange-tags", locale: "en-US", prepare: diagramPrepare, open: (p, c) => arrangeControl(p, c, "Tags") },
  { name: "wb-arrange-colour", locale: "en-US", prepare: diagramPrepare, open: (p, c) => arrangeControl(p, c, "Custom note colour") },
  { name: "wb-arrange-table", locale: "en-US", prepare: connectedTablePrepare, open: (p, c) => connectedTableMenu(p, c, false) },
  { name: "wb-arrange-layout-focus", locale: "en-US", prepare: connectedTablePrepare, open: (p, c) => connectedTableMenu(p, c, true) },
  { name: "wb-arrange-disabled", locale: "en-US", prepare: disabledArrangePrepare, open: disabledArrangeAction },
  ...["ready", "hover", "last", "ink-off", "failed", "static", "static-failed", "phone"].map((mode) => ({
    name: `wb-pdf-${mode}`, locale: "en-US", dark: mode === "ink-off", phone: mode === "phone",
    prepare: pdfPrepare, open: pdfState(mode),
  })),
  ...["selected", "invalid", "phone"].map((mode) => ({
    name: `wb-pdf-picker-${mode}`, locale: "en-US", dark: mode === "invalid", phone: mode === "phone",
    prepare: pickerPrepare, open: pickerState(mode),
  })),
  // Capture (Tailwind unit U4+, modules/capture/ui).
  { name: "phone-share-target", phone: true, prepare: captureOffPrepare, open: captureShare },
  { name: "capture-share-record", prepare: captureOffPrepare, open: captureShareRecord },
  { name: "capture-share-article", prepare: captureOffPrepare, open: captureShareArticle },
  { name: "capture-share-article-loading", prepare: captureOffPrepare, open: captureShareArticleLoading },
  { name: "capture-quick", prepare: captureOffPrepare, open: captureQuick },
  { name: "capture-quick-ai", prepare: captureAiPrepare, open: captureQuickAi },
  {
    name: "capture-quick-preview",
    prepare: captureAiPrepare,
    alert: { dialog: ja("Capture"), text: ja("The AI changed or removed shorthand or links: {0}", "#einkauf https://example.org/liste") },
    open: captureQuickPreview,
  },
  {
    name: "phone-capture-quick-preview",
    phone: true,
    prepare: captureAiPrepare,
    alert: { dialog: ja("Capture"), text: ja("The AI changed or removed shorthand or links: {0}", "#einkauf https://example.org/liste") },
    open: captureQuickPreview,
  },
  { name: "capture-inbox-sort-compare", prepare: captureInboxAiPrepare, open: captureInboxCompare },
  // The compare on a phone: the sorter actions wrap (the primary button
  // full width first) and the compare grid goes to one column.
  { name: "phone-capture-inbox-sort-compare", phone: true, prepare: captureInboxAiPrepare, open: captureInboxCompare },
  { name: "capture-inbox-sort", prepare: captureInboxOffPrepare, open: captureInboxSort },
  { name: "phone-capture-inbox-sort", phone: true, prepare: captureInboxOffPrepare, open: captureInboxSort },
  { name: "capture-inbox-sort-picker", prepare: captureInboxOffPrepare, open: captureInboxPicker },
  { name: "capture-inbox-sort-rules", prepare: captureInboxOffPrepare, open: captureInboxRules },
  { name: "phone-start-splash", phone: true, userAgent: IPHONE_UA, prepare: captureStartPrepare, open: captureStartSplash },
  { name: "phone-start-capture", phone: true, userAgent: IPHONE_UA, prepare: captureStartPrepare, open: captureStartScreen },
  { name: "settings-clipper", prepare: captureStartOffPrepare, open: captureClipper },
  { name: "phone-settings-clipper", phone: true, open: captureClipper },
  { name: "settings-inbound-mail", prepare: captureInboundPrepare, open: captureInboundMail },
  // The account's look last: they change what every later state sees.
  {
    name: "workspace-look",
    async prepare(command, ids, admin) {
      // The facilitation, diagram and rack states' pages gone, from the
      // trash too: every page of those titles, also one a failed prepare
      // left; the rack states' own device first (it needs their board).
      await aiOff(command);
      await purgeRackTemplates(admin, ids.rackBoardId);
      await purgeFixtures(command, admin, [pickerBoardTitle, pdfDocumentTitle, pdfBoardTitle, ...MODERATION_PAGES, ...DIAGRAM_PAGES, ...PAGE_CARD_PAGES, playerBoardTitle, embedBoardTitle, richBoardTitle, richDocumentTitle, "Connected table", ...RACK_PAGES, "Eingang Sortieren", "Finanzen Sortieren"]);
      for (const key of ["pickerBoardId", "pdfBoardId", "pdfDocumentId", "moderationId", "diagramBoardId", "diagramDataId", "rackBoardId", "connectedTableId", "pageCardBoardId", "pageCardDocId", "embedBoardId", "richBoardId", "richDocumentId", "captureInboxId", "captureFinanceId"]) delete ids[key];
      // The administration's states above undone: the account back, banners and maintenance gone.
      inDatabase(admin, (db) => db.prepare("UPDATE users SET demo_until=NULL").run());
      for (const banner of (await adminOps(admin, { action: "banners.list" })).banners) await adminOps(admin, { action: "banners.delete", id: banner.id });
      await adminOps(admin, { action: "maintenance.save", notice: null });
      await command({ action: "workspace.theme", workspaceId: ids.workspaceId, theme: { accent: "#be123c", background: "sepia", fonts: { ui: "ibm-plex-sans", display: "lora", mono: "fira-code" } } });
    },
    open: (p, c) => openDocument(p, c),
  },
  { name: "workspace-look-dark", dark: true, open: (p, c) => openDocument(p, c) },
  {
    name: "personal-font",
    async prepare(command) {
      await command({ action: "profile.font", font: "atkinson-hyperlegible-next" });
      await command({ action: "profile.textSize", textSize: "large" });
    },
    open: (p, c) => openDocument(p, c),
  },
];
