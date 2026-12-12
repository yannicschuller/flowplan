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

type W = (de: string, en: string) => string;
const view = (id: string, name: string, type: View["type"], extra: Partial<View> = {}): View => ({ id, name, type, filters: [], sorts: [], ...extra }) as View;
const callout = (html: string) => `<aside data-callout="true">${html}</aside>`;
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
export function serviceDeskTemplate(w: W): CatalogTemplate {
  const [fresh, working, waiting, escalated, solved] = [w("Neu", "New"), w("In Arbeit", "In progress"), w("Wartet", "Waiting"), w("Eskaliert", "Escalated"), w("Gelöst", "Resolved")];
  const [critical, high, medium, low] = [w("Kritisch", "Critical"), w("Hoch", "High"), w("Mittel", "Medium"), w("Niedrig", "Low")];
  const [hardware, software, access, network, other] = ["Hardware", "Software", w("Zugang", "Access"), w("Netzwerk", "Network"), w("Sonstiges", "Other")];
  const [laptop, monitor, phone, printer, app, licence, accessory] = ["Laptop", "Monitor", w("Telefon", "Phone"), w("Drucker", "Printer"), "Software", w("Lizenz", "Licence"), w("Zubehör", "Accessory")];
  const [inUse, stock, repair, retired] = [w("Im Einsatz", "In use"), w("Auf Lager", "In stock"), w("In Reparatur", "In repair"), w("Ausgemustert", "Retired")];
  const [it, sales, finance, people] = ["IT", w("Vertrieb", "Sales"), w("Buchhaltung", "Finance"), w("Personal", "HR")];
  const [berlin, hamburg, remote] = ["Berlin", "Hamburg", w("Homeoffice", "Remote")];
  const tickets = w("Tickets", "Tickets");
  const assetsName = w("Geräte", "Devices");
  return {
    name: w("Service-Desk", "Service desk"),
    category: "other",
    icon: "🎧",
    kind: "document",
    description: w(
      "Tickets mit Status, Priorität und Kategorie, verknüpft mit Kontakten und Geräten – Anfragende und Geräte neben dem Ticket.",
      "Tickets with status, priority and category, linked to contacts and devices – the requester and their devices next to the ticket.",
    ),
    html:
      `<h2>${w("So arbeitet der Service-Desk", "How the service desk works")}</h2>` +
      `<p>${w("Unter dieser Seite liegen drei verknüpfte Datenbanken:", "Below this page are three linked databases:")}</p><ul>` +
      `<li><p>${pageLink("tickets", tickets)} – ${w(
        "jede Anfrage mit Status (Neu, In Arbeit, Wartet, Eskaliert, Gelöst), Priorität, Kategorie, Bearbeitung, anfragender Person und betroffenen Geräten. Das Board „Nach Status“ ist der Arbeitsplatz, „Offen“ zeigt alles, was noch nicht gelöst ist.",
        "every request with status (New, In progress, Waiting, Escalated, Resolved), priority, category, assignee, requester and the devices concerned. The board “By status” is where the work happens, “Open” lists everything not yet resolved.",
      )}</p></li>` +
      `<li><p>${pageLink("contacts", w("Kontakte", "Contacts"))} – ${w("die Personen, die Tickets melden: Name, E-Mail, Telefon, Firma, Abteilung und Standort, mit ihren Tickets und Geräten.", "the people who report tickets: name, email, phone, company, department and location, with their tickets and devices.")}</p></li>` +
      `<li><p>${pageLink("assets", assetsName)} – ${w("Hardware, Software und Lizenzen mit Art, Modell, Seriennummer, Ausstattung, Person, Kaufdatum, Garantie und Status.", "hardware, software and licences with type, model, serial number, specs, user, purchase date, warranty and status.")}</p></li></ul>` +
      callout(
        `<p>${w(
          "Ein Klick auf ein Ticket öffnet es in der Seitenleiste neben dem Board: Dort stehen die anfragende Person mit E-Mail, Telefon, Abteilung und Standort und die betroffenen Geräte. Ein Klick auf die Person oder ein Gerät öffnet deren Eintrag mit allen Angaben.",
          "A click on a ticket opens it in the side panel next to the board: there you see the requester with email, phone, department and location, and the devices concerned. A click on the person or a device opens its record with all details.",
        )}</p>`,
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
          { id: "title", name: "Ticket", type: "text" },
          select("status", "Status", [[fresh, "blue"], [working, "yellow"], [waiting, "orange"], [escalated, "red"], [solved, "green"]]),
          select("priority", w("Priorität", "Priority"), [[critical, "red"], [high, "orange"], [medium, "yellow"], [low, "gray"]]),
          select("category", w("Kategorie", "Category"), [[hardware, "blue"], [software, "purple"], [access, "teal"], [network, "pink"], [other, "gray"]]),
          { id: "requester", name: w("Anfragende Person", "Requester"), type: "relation", relationPage: "@contacts" },
          { id: "assets", name: assetsName, type: "relation", relationPage: "@assets" },
          { id: "assignee", name: w("Bearbeitung", "Assignee"), type: "person" },
          { id: "email", name: w("E-Mail", "Email"), type: "rollup", relationField: "requester", rollupField: "email", aggregate: "show_original" },
          { id: "phone", name: w("Telefon", "Phone"), type: "rollup", relationField: "requester", rollupField: "phone", aggregate: "show_original" },
          { id: "department", name: w("Abteilung", "Department"), type: "rollup", relationField: "requester", rollupField: "department", aggregate: "show_original" },
          { id: "location", name: w("Standort", "Location"), type: "rollup", relationField: "requester", rollupField: "location", aggregate: "show_original" },
          { id: "created", name: w("Erstellt", "Created"), type: "created_at" },
          { id: "updated", name: w("Aktualisiert", "Updated"), type: "updated_at" },
        ],
        views: [
          view("board", w("Nach Status", "By status"), "board", { groupBy: "status", recordOpen: "side", sidePanel: "beside" }),
          view("open", w("Offen", "Open"), "table", {
            filters: [{ field: "status", op: "none_of", value: "", values: [solved] }],
            sorts: [{ field: "priority", direction: "asc" }],
            recordOpen: "side",
            sidePanel: "beside",
          }),
          view("assignee", w("Nach Bearbeitung", "By assignee"), "table", {
            filters: [{ field: "status", op: "none_of", value: "", values: [solved] }],
            groupBy: "assignee",
            recordOpen: "side",
            sidePanel: "beside",
          }),
          view("table", w("Alle Tickets", "All tickets"), "table", { sorts: [{ field: "updated", direction: "desc" }], recordOpen: "side", sidePanel: "beside" }),
        ],
        rows: [
          { cells: { title: w("Laptop startet nicht mehr", "Laptop no longer starts"), status: fresh, priority: high, category: hardware, requester: ["u1"], assets: ["a1"] }, content: `<p>${w("Beispiel: Nach dem Update bleibt der Bildschirm schwarz.", "Example: after the update the screen stays black.")}</p>` },
          { cells: { title: w("VPN-Zugang fürs Homeoffice", "VPN access for working remotely"), status: working, priority: medium, category: access, requester: ["u2"] } },
          { cells: { title: w("Zweiter Monitor flackert", "Second monitor flickers"), status: waiting, priority: low, category: hardware, requester: ["u1"], assets: ["a2"] } },
          { cells: { title: w("Diensthandy empfängt keine E-Mails", "Work phone gets no email"), status: solved, priority: high, category: software, requester: ["u2"], assets: ["a3"] } },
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
      ["tickets.requester", "contacts.tickets"],
      ["tickets.assets", "assets.tickets"],
      ["assets.owner", "contacts.assets"],
    ],
  };
}
