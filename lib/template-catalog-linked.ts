// The built-in templates made of several linked databases below a start
// page (lib/template-catalog.ts, CatalogTemplate.pages): "Roman /
// Buchprojekt" (#1065, #1066, #1067, #1068, #1077) and "Service-Desk"
// (#1064). One definition for both languages – `w(de, en)` picks the
// German or the English text – so ids, options and example records stay
// the same in lib/template-catalog.ts and lib/template-catalog-en.ts.
// Client-safe: plain data only.
import type { Field, View } from "./types";
import type { CatalogTemplate } from "./template-catalog";
import type { OptionColor } from "./option-colors";
import { ME_FILTER } from "./me-filter";

type W = (de: string, en: string) => string;
const view = (id: string, name: string, type: View["type"], extra: Partial<View> = {}): View => ({ id, name, type, filters: [], sorts: [], ...extra }) as View;
const callout = (html: string) => `<aside data-callout="true">${html}</aside>`;
const task = (text: string) => `<li data-type="taskItem" data-checked="false"><label><input type="checkbox"></label><div><p>${text}</p></div></li>`;
const tasks = (...items: string[]) => `<ul data-type="taskList">${items.join("")}</ul>`;
// A link to a page of the template (resolved when the template is applied).
const pageLink = (key: string, text: string) => `<a href="/#page=@${key}">${text}</a>`;
// A select property with a colour per option.
const select = (id: string, name: string, options: [string, OptionColor][]): Field => ({
  id,
  name,
  type: "select",
  options: options.map(([o]) => o),
  optionColors: Object.fromEntries(options),
});

// ------------------------------------------------------------------- Novel
export function novelTemplate(w: W): CatalogTemplate {
  const [idea, draft, revision, done] = [w("Idee", "Idea"), w("Entwurf", "Draft"), w("Überarbeitung", "Revision"), w("Fertig", "Done")];
  const [main, love, mystery] = [w("Haupthandlung", "Main plot"), w("Liebesgeschichte", "Love story"), w("Geheimnis", "Mystery")];
  const [actI, actII, actIII] = [w("Akt I", "Act I"), w("Akt II", "Act II"), w("Akt III", "Act III")];
  const [protagonist, antagonist, side, mentor] = [w("Protagonist", "Protagonist"), w("Antagonist", "Antagonist"), w("Nebenfigur", "Supporting character"), w("Mentor", "Mentor")];
  const [planned, writing, finished] = [w("Geplant", "Planned"), w("In Arbeit", "In progress"), w("Fertig", "Done")];
  const [place, building, region, world, object, organisation] = [w("Ort", "Place"), w("Gebäude", "Building"), w("Region", "Region"), w("Welt", "World"), w("Gegenstand", "Object"), w("Organisation", "Organisation")];
  const scenesName = w("Szenen", "Scenes");
  const sourcesName = w("Belege", "Sources");
  return {
    name: w("Roman / Buchprojekt", "Novel / book project"),
    category: "projects",
    icon: "📖",
    kind: "document",
    description: w(
      "Szenen, Kapitel, Figuren, Orte & Welt und Quellen als verknüpfte Datenbanken – mit Plot-Matrix aus Kapiteln und Handlungssträngen.",
      "Scenes, chapters, characters, places & world and sources as linked databases – with a plot matrix of chapters and plotlines.",
    ),
    html:
      `<h2>${w("So ist dein Buch aufgebaut", "How your book is organised")}</h2>` +
      `<p>${w("Unter dieser Seite liegen fünf verknüpfte Datenbanken:", "Below this page are five linked databases:")}</p><ul>` +
      `<li><p>${pageLink("scenes", scenesName)} – ${w(
        "das Herz des Buchs: Nummer, Kapitel, Akt, Status, Perspektive, Figuren, Ort, Handlungsstrang und Wortzahl. Die Ansicht „Plot-Matrix“ zeigt die Kapitel als Spalten und die Handlungsstränge als Zeilen – Karten lassen sich in beide Richtungen ziehen.",
        "the heart of the book: number, chapter, act, status, point of view, characters, place, plotline and word count. The view “Plot matrix” shows the chapters as columns and the plotlines as rows – drag cards in both directions.",
      )}</p></li>` +
      `<li><p>${pageLink("chapters", w("Kapitel", "Chapters"))} – ${w("fasst Szenen zusammen und zählt ihre Wörter.", "groups the scenes and adds up their words.")}</p></li>` +
      `<li><p>${pageLink("characters", w("Figuren", "Characters"))} – ${w("Rolle, Alter, Beziehungen, Aussehen und ein Bild, dazu alle Szenen, in denen die Figur vorkommt.", "role, age, relationships, appearance and a picture, plus every scene the character appears in.")}</p></li>` +
      `<li><p>${pageLink("places", w("Orte & Welt", "Places & world"))} – ${w("Orte, Gebäude, Regionen, Welten, Gegenstände und Organisationen, ineinander geschachtelt über „Gehört zu“.", "places, buildings, regions, worlds, objects and organisations, nested through “Part of”.")}</p></li>` +
      `<li><p>${pageLink("sources", w("Quellen", "Research"))} – ${w("Recherche mit Autor:in, Jahr, Link oder DOI und Zitat. Über „Belege“ hängst du sie an Szenen und Figuren.", "research with author, year, link or DOI and a quote. Attach them to scenes and characters through “Sources”.")}</p></li></ul>` +
      callout(
        `<p>${w(
          "Die Relationen gelten in beide Richtungen: Trägst du in einer Szene eine Figur ein, steht die Szene auch bei der Figur. Erwähnst du eine Figur mit @, zeigt die Erwähnung die Farbe ihrer Rolle – Szenen die ihres Handlungsstrangs, Orte die ihrer Art.",
          "The relations work both ways: add a character to a scene and the scene shows up with the character. Mention a character with @ and the mention shows the colour of its role – scenes that of their plotline, places that of their type.",
        )}</p>`,
      ) +
      `<h2>${w("Beispiele", "Examples")}</h2><p>${w(
        "Alle Einträge („Der Leuchtturm von Skarø“) sind Beispiele – lösch sie, sobald du mit deinem eigenen Buch loslegst. Eigene Eigenschaften fügst du in jeder Datenbank mit + hinzu.",
        "All records (“The lighthouse of Skarø”) are examples – delete them once you start on your own book. Add properties of your own to any database with +.",
      )}</p>`,
    pages: [
      {
        key: "scenes",
        name: scenesName,
        icon: "🎬",
        fields: [
          { id: "title", name: w("Szene", "Scene"), type: "text" },
          { id: "number", name: w("Nr.", "No."), type: "number" },
          { id: "chapter", name: w("Kapitel", "Chapter"), type: "relation", relationPage: "@chapters" },
          select("act", w("Akt / Teil", "Act / part"), [[actI, "blue"], [actII, "purple"], [actIII, "teal"]]),
          select("status", "Status", [[idea, "gray"], [draft, "yellow"], [revision, "orange"], [done, "green"]]),
          { id: "pov", name: w("Perspektive (POV)", "Point of view"), type: "relation", relationPage: "@characters" },
          { id: "characters", name: w("Figuren", "Characters"), type: "relation", relationPage: "@characters" },
          { id: "location", name: w("Ort", "Place"), type: "relation", relationPage: "@places" },
          select("plotline", w("Handlungsstrang", "Plotline"), [[main, "blue"], [love, "pink"], [mystery, "purple"]]),
          { id: "words", name: w("Wörter", "Words"), type: "number" },
          { id: "summary", name: w("Zusammenfassung", "Summary"), type: "text" },
          { id: "sources", name: sourcesName, type: "relation", relationPage: "@sources" },
        ],
        views: [
          view("status", w("Nach Status", "By status"), "board", { groupBy: "status", subGroupBy: "plotline" }),
          view("matrix", w("Plot-Matrix", "Plot matrix"), "board", { groupBy: "chapter", subGroupBy: "plotline", tintColumns: false }),
          view("table", w("Alle Szenen", "All scenes"), "table", { sorts: [{ field: "number", direction: "asc" }], calculations: { words: "sum" } }),
          view("order", w("Reihenfolge", "Order"), "list", { sorts: [{ field: "number", direction: "asc" }] }),
        ],
        settings: { mentionColor: "plotline" },
        rows: [
          {
            ref: "s1",
            cells: { title: w("Die Fähre legt an", "The ferry arrives"), number: 1, chapter: ["k1"], act: actI, status: done, pov: ["c1"], characters: ["c1", "c3"], location: ["p1"], plotline: main, words: 1800, summary: w("Beispiel: Mara kommt nach zwanzig Jahren auf die Insel zurück. Ida holt sie am Hafen ab.", "Example: Mara returns to the island after twenty years. Ida meets her at the harbour.") },
          },
          {
            ref: "s2",
            cells: { title: w("Licht im Leuchtturm", "A light in the lighthouse"), number: 2, chapter: ["k1"], act: actI, status: revision, pov: ["c1"], characters: ["c1"], location: ["p2"], plotline: mystery, words: 2400, summary: w("Beispiel: Nachts brennt im stillgelegten Leuchtturm Licht.", "Example: at night there is a light in the disused lighthouse."), sources: ["q1"] },
          },
          {
            ref: "s3",
            cells: { title: w("Vos macht ein Angebot", "Vos makes an offer"), number: 3, chapter: ["k2"], act: actII, status: draft, pov: ["c2"], characters: ["c1", "c2"], location: ["p1"], plotline: main, words: 900, summary: w("Beispiel: Henrik Vos will den Leuchtturm kaufen – und das Logbuch.", "Example: Henrik Vos wants to buy the lighthouse – and the logbook.") },
          },
        ],
      },
      {
        key: "chapters",
        name: w("Kapitel", "Chapters"),
        icon: "📑",
        fields: [
          { id: "title", name: w("Kapitel", "Chapter"), type: "text" },
          { id: "number", name: w("Nr.", "No."), type: "number" },
          { id: "scenes", name: scenesName, type: "relation", relationPage: "@scenes" },
          { id: "words", name: w("Wörter", "Words"), type: "rollup", relationField: "scenes", rollupField: "words", aggregate: "sum" },
          select("status", "Status", [[planned, "gray"], [writing, "yellow"], [finished, "green"]]),
        ],
        views: [
          view("list", w("Kapitel", "Chapters"), "list", { sorts: [{ field: "number", direction: "asc" }] }),
          view("table", w("Tabelle", "Table"), "table", { sorts: [{ field: "number", direction: "asc" }], calculations: { words: "sum" } }),
        ],
        rows: [
          { ref: "k1", cells: { title: w("Ankunft", "Arrival"), number: 1, status: writing } },
          { ref: "k2", cells: { title: w("Das Logbuch", "The logbook"), number: 2, status: planned } },
        ],
      },
      {
        key: "characters",
        name: w("Figuren", "Characters"),
        icon: "🧑",
        fields: [
          { id: "title", name: "Name", type: "text" },
          select("role", w("Rolle", "Role"), [[protagonist, "blue"], [antagonist, "red"], [side, "gray"], [mentor, "teal"]]),
          { id: "age", name: w("Alter", "Age"), type: "number" },
          { id: "relationships", name: w("Beziehungen", "Relationships"), type: "relation", relationPage: "@characters" },
          { id: "appearance", name: w("Aussehen", "Appearance"), type: "text" },
          { id: "notes", name: w("Notizen", "Notes"), type: "text" },
          { id: "image", name: w("Bild", "Picture"), type: "files" },
          { id: "scenes", name: scenesName, type: "relation", relationPage: "@scenes" },
          { id: "sources", name: sourcesName, type: "relation", relationPage: "@sources" },
        ],
        views: [
          view("gallery", w("Figuren", "Characters"), "gallery", { gallery: { cover: "field", fieldId: "image", fit: "cover", size: "medium" } }),
          view("table", w("Tabelle", "Table"), "table"),
          view("roles", w("Nach Rolle", "By role"), "board", { groupBy: "role" }),
        ],
        settings: { mentionColor: "role" },
        rows: [
          { ref: "c1", cells: { title: "Mara Lindqvist", role: protagonist, age: 34, relationships: ["c3"], appearance: w("Beispiel: kurze graue Haare, Ölzeug, immer eine Kamera dabei.", "Example: short grey hair, oilskins, always carries a camera."), notes: w("Will herausfinden, warum ihr Vater die Insel verlassen hat.", "Wants to find out why her father left the island."), sources: ["q2"] } },
          { ref: "c2", cells: { title: "Henrik Vos", role: antagonist, age: 52, relationships: ["c1"], appearance: w("Beispiel: maßgeschneiderter Mantel, leise Stimme.", "Example: tailored coat, quiet voice."), notes: w("Kennt das Geheimnis des Logbuchs.", "Knows the secret of the logbook.") } },
          { ref: "c3", cells: { title: "Ida", role: side, age: 12, relationships: ["c1"], appearance: w("Beispiel: Gummistiefel, Fernglas um den Hals.", "Example: rubber boots, binoculars round her neck."), notes: w("Sieht alles, was auf der Insel passiert.", "Sees everything that happens on the island.") } },
        ],
      },
      {
        key: "places",
        name: w("Orte & Welt", "Places & world"),
        icon: "🗺️",
        fields: [
          { id: "title", name: "Name", type: "text" },
          select("type", w("Art", "Type"), [[place, "green"], [building, "orange"], [region, "teal"], [world, "purple"], [object, "yellow"], [organisation, "pink"]]),
          { id: "parent", name: w("Gehört zu", "Part of"), type: "relation", relationPage: "@places" },
          { id: "description", name: w("Beschreibung", "Description"), type: "text" },
          { id: "image", name: w("Bild", "Picture"), type: "files" },
          { id: "scenes", name: scenesName, type: "relation", relationPage: "@scenes" },
        ],
        views: [
          view("gallery", w("Orte", "Places"), "gallery", { gallery: { cover: "field", fieldId: "image", fit: "cover", size: "medium" } }),
          view("table", w("Nach Art", "By type"), "table", { groupBy: "type" }),
        ],
        settings: { mentionColor: "type" },
        rows: [
          { ref: "p1", cells: { title: "Skarø", type: region, description: w("Beispiel: eine kleine Insel vor der Küste, zwei Stunden mit der Fähre.", "Example: a small island off the coast, two hours by ferry.") } },
          { ref: "p2", cells: { title: w("Der Leuchtturm", "The lighthouse"), type: building, parent: ["p1"], description: w("Beispiel: seit 1987 stillgelegt, die Treppe hat 142 Stufen.", "Example: disused since 1987, its stairs have 142 steps.") } },
          { ref: "p3", cells: { title: w("Logbuch des Wärters", "The keeper’s logbook"), type: object, parent: ["p2"], description: w("Beispiel: die letzten Seiten fehlen.", "Example: the last pages are missing.") } },
        ],
      },
      {
        key: "sources",
        name: w("Quellen", "Research"),
        icon: "📚",
        fields: [
          { id: "title", name: w("Titel", "Title"), type: "text" },
          { id: "author", name: w("Autor:in", "Author"), type: "text" },
          { id: "year", name: w("Jahr", "Year"), type: "number" },
          { id: "link", name: w("Link / DOI", "Link / DOI"), type: "url" },
          { id: "quote", name: w("Zitat", "Quote"), type: "text" },
          { id: "scenes", name: scenesName, type: "relation", relationPage: "@scenes" },
          { id: "characters", name: w("Figuren", "Characters"), type: "relation", relationPage: "@characters" },
        ],
        views: [view("table", w("Alle Quellen", "All sources"), "table", { sorts: [{ field: "year", direction: "desc" }] })],
        rows: [
          { ref: "q1", cells: { title: w("Leuchttürme der Nordsee (Beispiel)", "Lighthouses of the North Sea (example)"), author: "A. Muster", year: 1998, link: "https://example.org/lighthouses", quote: w("„Ein Feuer, das niemand mehr wartet, erlischt nie ganz.“", "“A light nobody tends any more never quite goes out.”") } },
          { ref: "q2", cells: { title: w("Interview mit einer Fotografin (Beispiel)", "Interview with a photographer (example)"), author: "B. Beispiel", year: 2021, link: "https://example.org/interview", quote: w("„Ich fotografiere, was verschwindet.“", "“I photograph what disappears.”") } },
        ],
      },
    ],
    links: [
      ["scenes.chapter", "chapters.scenes"],
      ["scenes.characters", "characters.scenes"],
      ["scenes.location", "places.scenes"],
      ["scenes.sources", "sources.scenes"],
      ["characters.sources", "sources.characters"],
    ],
  };
}


// ------------------------------------------------------------ Service desk
// A small ticket system from existing pieces (#1064, #1092): ticket
// numbers, a status with done values, the requester's e-mail property that
// an inbound address with "Antworten an Anfragende" picks (lib/requester-
// mail.ts ensureRequesterField: "Anfragende Person"/"Requester"), locked
// comments, a retention for requester addresses, a request form (members
// only until someone publishes it) and a workflow that answers the
// requester once a ticket is solved – created as a draft, so nothing sends
// mail until someone activates it.
export const SERVICE_DESK_WORKFLOW = { trigger: "n_sdsolved", reply: "n_sdreply" } as const;
const DOCS = (w: W) => w("https://docs.flowplan.org/de/inbound-email#service-desk-einrichten", "https://docs.flowplan.org/en/inbound-email#set-up-a-service-desk");
export function serviceDeskTemplate(w: W): CatalogTemplate {
  const [fresh, working, waiting, solved, closed] = [w("Neu", "New"), w("In Arbeit", "In progress"), w("Wartet auf Rückmeldung", "Waiting for reply"), w("Gelöst", "Resolved"), w("Geschlossen", "Closed")];
  const [critical, high, medium, low] = [w("Kritisch", "Critical"), w("Hoch", "High"), w("Mittel", "Medium"), w("Niedrig", "Low")];
  const [hardware, software, access, network, other] = ["Hardware", "Software", w("Zugang", "Access"), w("Netzwerk", "Network"), w("Sonstiges", "Other")];
  const [laptop, monitor, phone, printer, app, licence, accessory] = ["Laptop", "Monitor", w("Telefon", "Phone"), w("Drucker", "Printer"), "Software", w("Lizenz", "Licence"), w("Zubehör", "Accessory")];
  const [inUse, stock, repair, retired] = [w("Im Einsatz", "In use"), w("Auf Lager", "In stock"), w("In Reparatur", "In repair"), w("Ausgemustert", "Retired")];
  const [it, sales, finance, people] = ["IT", w("Vertrieb", "Sales"), w("Buchhaltung", "Finance"), w("Personal", "HR")];
  const [berlin, hamburg, remote] = ["Berlin", "Hamburg", w("Homeoffice", "Remote")];
  const tickets = w("Tickets", "Tickets");
  const assetsName = w("Geräte", "Devices");
  const workflowName = w("Bei Gelöst: Antwort an Anfragende", "When resolved: reply to requester");
  const notDone = { field: "status", op: "none_of" as const, value: "", values: [solved, closed] };
  const side = { recordOpen: "side", sidePanel: "beside" } as Partial<View>;
  const { trigger, reply } = SERVICE_DESK_WORKFLOW;
  return {
    name: w("Service-Desk", "Service desk"),
    category: "other",
    icon: "🎧",
    kind: "document",
    description: w(
      "Kleines Ticketsystem: Tickets mit Nummer, Status, Priorität und anfragender Person, ein Anfrage-Formular, Antworten per E-Mail und ein Workflow für gelöste Tickets – verknüpft mit Kontakten und Geräten.",
      "A small ticket system: tickets with number, status, priority and requester, a request form, replies by e-mail and a workflow for resolved tickets – linked to contacts and devices.",
    ),
    html:
      `<h2>${w("So arbeitet der Service-Desk", "How the service desk works")}</h2>` +
      `<p>${w("Unter dieser Seite liegen drei verknüpfte Datenbanken und ein Workflow:", "Below this page are three linked databases and a workflow:")}</p><ul>` +
      `<li><p>${pageLink("tickets", tickets)} – ${w(
        "jede Anfrage mit Ticketnummer (SD-1, SD-2 …), Status (Neu, In Arbeit, Wartet auf Rückmeldung, Gelöst, Geschlossen), Priorität, Kategorie, Bearbeitung und der E-Mail-Adresse der anfragenden Person. „Offen“ ist das Board für die Arbeit, „Meine Tickets“ zeigt, was dir zugewiesen ist, „Neu und unzugewiesen“, was noch niemand übernommen hat. Kommentare lassen sich nach dem Absenden nicht mehr ändern.",
        "every request with a ticket number (SD-1, SD-2 …), status (New, In progress, Waiting for reply, Resolved, Closed), priority, category, assignee and the requester's e-mail address. “Open” is the board to work on, “My tickets” shows what is assigned to you, “New and unassigned” what nobody has taken yet. Comments can't be changed once sent.",
      )}</p></li>` +
      `<li><p>${pageLink("contacts", w("Kontakte", "Contacts"))} – ${w("die Personen, die Tickets melden: Name, E-Mail, Telefon, Firma, Abteilung und Standort, mit ihren Tickets und Geräten.", "the people who report tickets: name, email, phone, company, department and location, with their tickets and devices.")}</p></li>` +
      `<li><p>${pageLink("assets", assetsName)} – ${w("Hardware, Software und Lizenzen mit Art, Modell, Seriennummer, Ausstattung, Person, Kaufdatum, Garantie und Status.", "hardware, software and licences with type, model, serial number, specs, user, purchase date, warranty and status.")}</p></li>` +
      `<li><p>${pageLink("replyWorkflow", workflowName)} – ${w(
        "schickt der anfragenden Person eine Antwort per E-Mail, sobald ein Ticket auf „Gelöst“ steht. Er ist noch nicht aktiviert.",
        "sends the requester a reply by e-mail as soon as a ticket is set to “Resolved”. It is not activated yet.",
      )}</p></li></ul>` +
      `<h2>${w("Einrichten in vier Schritten", "Set up in four steps")}</h2>` +
      tasks(
        task(w(
          "<strong>E-Mail-Eingang:</strong> Unter Einstellungen → Allgemein → E-Mail-Eingang eine Adresse mit „Tickets“ als Ziel erstellen und „Antworten an Anfragende“ einschalten. Mails an die Adresse werden Tickets, die Absenderadresse landet in „Anfragende Person“.",
          "<strong>Inbound e-mail:</strong> under Settings → General → Inbound e-mail, create an address with “Tickets” as its target and switch on “Replies to requesters”. Mail to the address becomes tickets, the sender's address goes into “Requester”.",
        )),
        task(w(
          "<strong>Formular:</strong> In „Tickets“ die Ansicht „Anfrage-Formular“ öffnen. Es ist nur für Mitglieder aktiviert; wer es öffentlich teilen will, schaltet „Nur für Mitglieder“ aus.",
          "<strong>Form:</strong> open the view “Request form” in “Tickets”. It is enabled for members only; to share it publicly, switch off “Members only”.",
        )),
        task(w(
          `<strong>Workflow:</strong> „${workflowName}“ öffnen, den Text anpassen und aktivieren. Er antwortet als die Person, die ihn aktiviert.`,
          `<strong>Workflow:</strong> open “${workflowName}”, adjust the text and activate it. It replies as the person who activates it.`,
        )),
        task(w(
          "<strong>Wer antworten darf:</strong> Antworten an Anfragende schickt nur, wer Tickets bearbeiten darf. Leg in den Berechtigungen von „Tickets“ fest, wer das ist – alle anderen lesen nur mit.",
          "<strong>Who may reply:</strong> only people who may edit tickets send replies to requesters. Set in the permissions of “Tickets” who that is – everyone else only reads along.",
        )),
      ) +
      callout(
        `<p>${w(
          "Adressen von Anfragenden löscht Flowplan 180 Tage, nachdem ein Ticket gelöst oder geschlossen ist (im Menü ⋯ von „Tickets“ änderbar). Mehr dazu: ",
          "Flowplan deletes requester addresses 180 days after a ticket is resolved or closed (change it in the ⋯ menu of “Tickets”). More: ",
        )}<a href="${DOCS(w)}">${w("Service-Desk einrichten", "Set up a service desk")}</a></p>`,
      ) +
      `<h2>${w("Beispiele", "Examples")}</h2><p>${w(
        "Die Tickets, Kontakte und Geräte sind Beispiele – lösch sie, bevor du loslegst. Eigene Kategorien, Arten und Eigenschaften fügst du in jeder Datenbank hinzu.",
        "The tickets, contacts and devices are examples – delete them before you start. Add categories, types and properties of your own in any database.",
      )}</p>`,
    pages: [
      {
        key: "tickets",
        name: tickets,
        icon: "🎫",
        fields: [
          { id: "title", name: w("Betreff", "Subject"), type: "text" },
          { id: "number", name: w("Ticket-Nr.", "Ticket no."), type: "id", prefix: "SD" },
          select("status", "Status", [[fresh, "blue"], [working, "yellow"], [waiting, "orange"], [solved, "green"], [closed, "gray"]]),
          select("priority", w("Priorität", "Priority"), [[critical, "red"], [high, "orange"], [medium, "yellow"], [low, "gray"]]),
          select("category", w("Kategorie", "Category"), [[hardware, "blue"], [software, "purple"], [access, "teal"], [network, "pink"], [other, "gray"]]),
          { id: "description", name: w("Beschreibung", "Description"), type: "text" },
          // The name an inbound address with replies on looks for.
          { id: "requester", name: w("Anfragende Person", "Requester"), type: "email" },
          { id: "assignee", name: w("Bearbeitung", "Assignee"), type: "person" },
          { id: "contact", name: w("Kontakt", "Contact"), type: "relation", relationPage: "@contacts" },
          { id: "assets", name: assetsName, type: "relation", relationPage: "@assets" },
          { id: "phone", name: w("Telefon", "Phone"), type: "rollup", relationField: "contact", rollupField: "phone", aggregate: "show_original" },
          { id: "department", name: w("Abteilung", "Department"), type: "rollup", relationField: "contact", rollupField: "department", aggregate: "show_original" },
          { id: "location", name: w("Standort", "Location"), type: "rollup", relationField: "contact", rollupField: "location", aggregate: "show_original" },
          { id: "created", name: w("Erstellt", "Created"), type: "created_at" },
          { id: "updated", name: w("Aktualisiert", "Updated"), type: "updated_at" },
        ],
        views: [
          view("open", w("Offen", "Open"), "board", { groupBy: "status", filters: [notDone], sorts: [{ field: "priority", direction: "asc" }], ...side }),
          view("mine", w("Meine Tickets", "My tickets"), "table", {
            filters: [{ field: "assignee", op: "eq", value: ME_FILTER }, notDone],
            sorts: [{ field: "priority", direction: "asc" }],
            ...side,
          }),
          view("unassigned", w("Neu und unzugewiesen", "New and unassigned"), "table", {
            filters: [
              { field: "status", op: "eq", value: fresh },
              { field: "assignee", op: "empty", value: "" },
            ],
            sorts: [{ field: "created", direction: "asc" }],
            ...side,
          }),
          view("form", w("Anfrage-Formular", "Request form"), "form"),
          view("table", w("Alle Tickets", "All tickets"), "table", { sorts: [{ field: "updated", direction: "desc" }], ...side }),
        ],
        // Solved and closed count as done (the retention below, My tasks);
        // comments can't be changed once sent (#1090); requester addresses
        // are cleared 180 days after a ticket is done (#1093).
        settings: { done: { field: "status", values: [solved, closed] }, lockComments: true, requesterRetentionDays: 180 },
        form: {
          title: w("Anfrage an den Service-Desk", "Request to the service desk"),
          description: w("Beschreib kurz, worum es geht – wir antworten dir per E-Mail.", "Tell us briefly what it is about – we will reply by e-mail."),
          submitLabel: w("Anfrage senden", "Send request"),
          successTitle: w("Danke!", "Thank you!"),
          successMessage: w("Deine Anfrage ist bei uns angekommen.", "Your request has reached us."),
          fieldOrder: ["title", "description", "requester", "category", "priority"],
          hiddenFields: ["status", "assignee", "contact", "assets"],
          requiredFields: ["title", "requester"],
          descriptions: { requester: w("An diese Adresse gehen die Antworten zu deiner Anfrage.", "Replies to your request go to this address.") },
          questionStyles: { description: "long", category: "buttons", priority: "buttons" },
        },
        rows: [
          {
            cells: { title: w("Laptop startet nicht mehr", "Laptop no longer starts"), status: fresh, priority: high, category: hardware, requester: "lena@example.com", contact: ["u1"], assets: ["a1"] },
            content: `<p>${w("Beispiel: Nach dem Update bleibt der Bildschirm schwarz.", "Example: after the update the screen stays black.")}</p>`,
          },
          { cells: { title: w("VPN-Zugang fürs Homeoffice", "VPN access for working remotely"), status: working, priority: medium, category: access, requester: "tim@example.com", contact: ["u2"] } },
          { cells: { title: w("Zweiter Monitor flackert", "Second monitor flickers"), status: waiting, priority: low, category: hardware, requester: "lena@example.com", contact: ["u1"], assets: ["a2"] } },
          { cells: { title: w("Diensthandy empfängt keine E-Mails", "Work phone gets no email"), status: solved, priority: high, category: software, requester: "tim@example.com", contact: ["u2"], assets: ["a3"] } },
        ],
      },
      {
        key: "contacts",
        name: w("Kontakte", "Contacts"),
        icon: "📇",
        databaseKind: "contacts",
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "firstName", name: w("Vorname", "First name"), type: "text" },
          { id: "lastName", name: w("Nachname", "Last name"), type: "text" },
          { id: "email", name: w("E-Mail", "Email"), type: "email" },
          { id: "phone", name: w("Telefon", "Phone"), type: "phone" },
          { id: "company", name: w("Firma", "Company"), type: "text" },
          select("department", w("Abteilung", "Department"), [[it, "blue"], [sales, "orange"], [finance, "green"], [people, "pink"]]),
          select("location", w("Standort", "Location"), [[berlin, "teal"], [hamburg, "purple"], [remote, "gray"]]),
          { id: "tickets", name: tickets, type: "relation", relationPage: "@tickets" },
          { id: "assets", name: assetsName, type: "relation", relationPage: "@assets" },
        ],
        views: [
          view("list", w("Alle Kontakte", "All contacts"), "list", { sorts: [{ field: "lastName", direction: "asc" }], hiddenFields: ["firstName", "lastName", "phone", "tickets", "assets"] }),
          view("table", w("Tabelle", "Table"), "table", { sorts: [{ field: "lastName", direction: "asc" }] }),
          view("departments", w("Nach Abteilung", "By department"), "table", { groupBy: "department" }),
        ],
        rows: [
          { ref: "u1", cells: { title: "Lena Hoffmann", firstName: "Lena", lastName: "Hoffmann", email: "lena@example.com", phone: "+49 30 1234567", company: w("Beispiel GmbH", "Example Ltd"), department: finance, location: berlin } },
          { ref: "u2", cells: { title: "Tim Berger", firstName: "Tim", lastName: "Berger", email: "tim@example.com", phone: "+49 40 7654321", company: w("Beispiel GmbH", "Example Ltd"), department: sales, location: remote } },
        ],
      },
      {
        key: "assets",
        name: assetsName,
        icon: "💻",
        fields: [
          { id: "title", name: w("Gerät", "Device"), type: "text" },
          { id: "tag", name: w("Inventarnr.", "Asset ID"), type: "text" },
          select("type", w("Art", "Type"), [[laptop, "blue"], [monitor, "teal"], [phone, "green"], [printer, "orange"], [app, "purple"], [licence, "pink"], [accessory, "gray"]]),
          { id: "model", name: w("Modell", "Model"), type: "text" },
          { id: "serial", name: w("Seriennummer", "Serial number"), type: "text" },
          { id: "specs", name: w("Ausstattung", "Specs"), type: "text" },
          { id: "owner", name: w("Person", "User"), type: "relation", relationPage: "@contacts" },
          { id: "purchased", name: w("Gekauft am", "Purchased"), type: "date", noTime: true },
          { id: "warranty", name: w("Garantie bis", "Warranty until"), type: "date", noTime: true },
          select("status", "Status", [[inUse, "green"], [stock, "blue"], [repair, "orange"], [retired, "gray"]]),
          { id: "tickets", name: tickets, type: "relation", relationPage: "@tickets" },
        ],
        views: [
          view("table", w("Alle Geräte", "All devices"), "table", { sorts: [{ field: "tag", direction: "asc" }] }),
          view("owner", w("Nach Person", "By user"), "table", { groupBy: "owner" }),
          view("status", w("Nach Status", "By status"), "board", { groupBy: "status" }),
        ],
        rows: [
          { ref: "a1", cells: { title: w("Laptop Buchhaltung", "Finance laptop"), tag: "IT-0101", type: laptop, model: w("14-Zoll-Business-Notebook", "14-inch business notebook"), serial: "PF-4XK2Z9", specs: w("Beispiel: i7, 32 GB RAM, 1 TB SSD, Windows 11", "Example: i7, 32 GB RAM, 1 TB SSD, Windows 11"), owner: ["u1"], purchased: "@-420", warranty: "@+310", status: repair } },
          { ref: "a2", cells: { title: w("Monitor 27 Zoll", "27-inch monitor"), tag: "IT-0102", type: monitor, model: w("27 Zoll, IPS, USB-C", "27-inch, IPS, USB-C"), serial: "CN-0H8D2X", owner: ["u1"], purchased: "@-420", warranty: "@+675", status: inUse } },
          { ref: "a3", cells: { title: w("Diensthandy", "Work phone"), tag: "IT-0230", type: phone, model: "Smartphone, 128 GB", serial: "F2LXK8Q1P7", owner: ["u2"], purchased: "@-200", warranty: "@+165", status: inUse } },
        ],
      },
    ],
    links: [
      ["tickets.contact", "contacts.tickets"],
      ["tickets.assets", "assets.tickets"],
      ["assets.owner", "contacts.assets"],
    ],
    // A draft: activated by hand (Workflow → Aktivieren), so no mail goes
    // out without the person's say-so. "@tickets" is the tickets database.
    workflows: [
      {
        key: "replyWorkflow",
        name: workflowName,
        graph: {
          format: "flowplan.workflow" as const,
          version: 1,
          settings: { timeZone: "UTC", triggerOnOwnChanges: false, limits: {} },
          nodes: [
            {
              id: trigger,
              type: "trigger.record.changed",
              typeVersion: 1,
              label: w("Ticket gelöst", "Ticket resolved"),
              note: "",
              position: { x: 0, y: 0 },
              disabled: false,
              config: { database: "@tickets", fields: ["status"], to: solved },
            },
            {
              id: reply,
              type: "action.record.reply",
              typeVersion: 1,
              label: w("Antwort an Anfragende", "Reply to requester"),
              note: "",
              position: { x: 320, y: 0 },
              disabled: false,
              config: {
                record: "",
                message: w(
                  `Hallo,\n\ndeine Anfrage „{{${trigger}.record.title}}“ ist gelöst. Ist noch etwas offen, antworte einfach auf diese E-Mail – deine Antwort landet direkt beim Ticket.\n\nViele Grüße\nDein Service-Desk`,
                  `Hello,\n\nyour request “{{${trigger}.record.title}}” has been resolved. If anything is still open, simply reply to this e-mail – your answer goes straight to the ticket.\n\nBest regards\nYour service desk`,
                ),
              },
            },
          ],
          edges: [{ id: "e_sd_reply", from: { node: trigger, port: "out" }, to: { node: reply, port: "in" } }],
        },
      },
    ],
  };
}
