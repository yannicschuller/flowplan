// The built-in template "CRM" (#1443, part of #1446): a start page with the
// linked databases Contacts, Companies and Deals and a dashboard over the
// deals – the pipeline as a board by stage, amount, probability, expected
// close date and the weighted value as a formula. Only existing pieces
// (databases, board, formulas, rollups, dashboard tiles), no own engine.
// One definition for both languages – `w(de, en)` picks the German or the
// English text – so ids, options and example records stay the same in
// modules/templates/template-catalog.ts and modules/templates/template-catalog-en.ts.
// Client-safe: plain data only.
import type { Field, View } from "@/modules/shared/types";
import type { CatalogTemplate } from "@/modules/document-model/template-catalog-types";
import type { OptionColor } from "@/modules/shared/option-colors";

type W = (de: string, en: string) => string;
const view = (id: string, name: string, type: View["type"], extra: Partial<View> = {}): View => ({ id, name, type, filters: [], sorts: [], ...extra }) as View;
const callout = (html: string) => `<aside data-callout="true">${html}</aside>`;
const pageLink = (key: string, text: string) => `<a href="/#page=@${key}">${text}</a>`;
const select = (id: string, name: string, options: [string, OptionColor][]): Field => ({
  id,
  name,
  type: "select",
  options: options.map(([o]) => o),
  optionColors: Object.fromEntries(options),
});

export function crmTemplate(w: W): CatalogTemplate<never> {
  const [lead, qualified, proposal, negotiation, won, lost] = [
    w("Lead", "Lead"),
    w("Qualifiziert", "Qualified"),
    w("Angebot", "Proposal"),
    w("Verhandlung", "Negotiation"),
    w("Gewonnen", "Won"),
    w("Verloren", "Lost"),
  ];
  const [software, retail, services, manufacturing] = ["Software", w("Handel", "Retail"), w("Dienstleistung", "Services"), w("Industrie", "Manufacturing")];
  const [customer, prospect, partner] = [w("Kunde", "Customer"), w("Interessent", "Prospect"), w("Partner", "Partner")];
  const amountName = w("Betrag", "Amount");
  const probabilityName = w("Wahrscheinlichkeit", "Probability");
  const contactsName = w("Kontakte", "Contacts");
  const companiesName = w("Firmen", "Companies");
  const dealsName = w("Deals", "Deals");
  const dashboardName = w("Vertriebs-Dashboard", "Sales dashboard");
  const open = { field: "stage", op: "none_of" as const, value: "", values: [won, lost] };
  const side = { recordOpen: "side", sidePanel: "beside" } as Partial<View>;
  return {
    name: "CRM",
    category: "other",
    icon: "🤝",
    kind: "document",
    description: w(
      "Kontakte, Firmen und Deals als verknüpfte Datenbanken – mit Pipeline als Board, gewichtetem Wert und einem Dashboard für Pipeline, Forecast und Abschlüsse.",
      "Contacts, companies and deals as linked databases – with the pipeline as a board, a weighted value and a dashboard for pipeline, forecast and closed deals.",
    ),
    html:
      `<h2>${w("So ist dein CRM aufgebaut", "How your CRM is organised")}</h2>` +
      `<p>${w("Unter dieser Seite liegen drei verknüpfte Datenbanken und ein Dashboard:", "Below this page are three linked databases and a dashboard:")}</p><ul>` +
      `<li><p>${pageLink("deals", dealsName)} – ${w(
        "jede Verkaufschance mit Phase, Betrag, Wahrscheinlichkeit, erwartetem Abschluss und Verantwortlichen. „Pipeline“ ist das Board nach Phase: Zieh einen Deal in die nächste Spalte, sobald er weiterkommt. „Gewichteter Wert“ rechnet Betrag × Wahrscheinlichkeit.",
        "every sales opportunity with stage, amount, probability, expected close date and owner. “Pipeline” is the board by stage: drag a deal into the next column as soon as it moves on. “Weighted value” is amount × probability.",
      )}</p></li>` +
      `<li><p>${pageLink("contacts", contactsName)} – ${w("die Menschen, mit denen du sprichst: Name, Position, E-Mail und Telefon, mit ihrer Firma und ihren Deals.", "the people you talk to: name, position, email and phone, with their company and their deals.")}</p></li>` +
      `<li><p>${pageLink("companies", companiesName)} – ${w("Kunden, Interessenten und Partner mit Branche, Website und Ort, ihren Kontakten und dem Volumen ihrer Deals.", "customers, prospects and partners with industry, website and city, their contacts and the volume of their deals.")}</p></li>` +
      `<li><p>${pageLink("dashboard", dashboardName)} – ${w(
        "offene Pipeline, gewichteter Forecast, Gewonnen und Verloren, der Pipelinewert je Phase und der Forecast je Monat des erwarteten Abschlusses.",
        "open pipeline, weighted forecast, won and lost, the pipeline value per stage and the forecast per month of the expected close date.",
      )}</p></li></ul>` +
      callout(
        `<p>${w(
          "Die Relationen gelten in beide Richtungen: Trägst du bei einem Deal einen Kontakt ein, steht der Deal auch beim Kontakt. Gewonnene und verlorene Deals gelten als erledigt; die Ansicht „Offen“ und das Dashboard lassen sie aus der Pipeline heraus.",
          "The relations work both ways: add a contact to a deal and the deal shows up with the contact. Won and lost deals count as done; the view “Open” and the dashboard leave them out of the pipeline.",
        )}</p>`,
      ) +
      `<h2>${w("Beispiele", "Examples")}</h2><p>${w(
        "Alle Kontakte, Firmen und Deals sind Beispiele – lösch sie, sobald du mit deinen eigenen loslegst. Phasen und Wahrscheinlichkeiten passt du in „Deals“ an, eigene Eigenschaften fügst du in jeder Datenbank mit + hinzu.",
        "All contacts, companies and deals are examples – delete them once you start with your own. Adjust the stages and probabilities in “Deals”, add properties of your own to any database with +.",
      )}</p>`,
    pages: [
      {
        key: "deals",
        name: dealsName,
        icon: "💼",
        fields: [
          { id: "title", name: "Deal", type: "text" },
          select("stage", w("Phase", "Stage"), [[lead, "gray"], [qualified, "blue"], [proposal, "purple"], [negotiation, "orange"], [won, "green"], [lost, "red"]]),
          { id: "amount", name: amountName, type: "number", format: "eur" },
          // Stored as a share (0.6 = 60 %), shown as percent.
          { id: "probability", name: probabilityName, type: "number", format: "percent" },
          { id: "close", name: w("Erwarteter Abschluss", "Expected close"), type: "date", noTime: true },
          { id: "weighted", name: w("Gewichteter Wert", "Weighted value"), type: "formula", formula: `prop("${amountName}") * prop("${probabilityName}")`, format: "eur" },
          { id: "company", name: w("Firma", "Company"), type: "relation", relationPage: "@companies" },
          { id: "contact", name: w("Kontakt", "Contact"), type: "relation", relationPage: "@contacts" },
          { id: "owner", name: w("Verantwortlich", "Owner"), type: "person" },
          { id: "next", name: w("Nächster Schritt", "Next step"), type: "text" },
        ],
        views: [
          view("pipeline", "Pipeline", "board", { groupBy: "stage", sorts: [{ field: "close", direction: "asc" }], calculations: { amount: "sum" }, ...side }),
          view("open", w("Offen", "Open"), "table", { filters: [open], sorts: [{ field: "close", direction: "asc" }], calculations: { amount: "sum", weighted: "sum" }, ...side }),
          view("won", w("Gewonnen", "Won"), "table", { filters: [{ field: "stage", op: "eq", value: won }], sorts: [{ field: "close", direction: "desc" }], calculations: { amount: "sum" }, ...side }),
          view("lost", w("Verloren", "Lost"), "table", { filters: [{ field: "stage", op: "eq", value: lost }], sorts: [{ field: "close", direction: "desc" }], calculations: { amount: "sum" }, ...side }),
          view("closed", w("Abgeschlossen", "Closed"), "table", { filters: [{ field: "stage", op: "any_of", value: "", values: [won, lost] }], sorts: [{ field: "close", direction: "desc" }], ...side }),
          view("calendar", w("Abschlüsse", "Close dates"), "calendar", { dateField: "close", filters: [open] }),
        ],
        // Won and lost count as done (My tasks, the view filters).
        settings: { done: { field: "stage", values: [won, lost] } },
        rows: [
          { ref: "d1", cells: { title: w("Jahreslizenz Nordlicht", "Annual licence Northern Lights"), stage: proposal, amount: 24000, probability: 0.6, close: "@+12", company: ["f1"], contact: ["k1"], next: w("Beispiel: Angebot nachfassen", "Example: follow up on the proposal") } },
          { ref: "d2", cells: { title: w("Website-Relaunch Studio Weber", "Website relaunch Weber Studio"), stage: qualified, amount: 9500, probability: 0.3, close: "@+40", company: ["f2"], contact: ["k2"], next: w("Beispiel: Workshop planen", "Example: plan a workshop") } },
          { ref: "d3", cells: { title: w("Wartungsvertrag Demir & Partner", "Maintenance contract Demir & Partners"), stage: negotiation, amount: 14000, probability: 0.8, close: "@+5", company: ["f3"], contact: ["k3"], next: w("Beispiel: Vertrag zur Unterschrift schicken", "Example: send the contract for signature") } },
          { ref: "d4", cells: { title: w("Erstanfrage Nordlicht Filiale", "First enquiry Northern Lights branch"), stage: lead, amount: 4000, probability: 0.1, close: "@+70", company: ["f1"], contact: ["k1"] } },
          { ref: "d5", cells: { title: w("Schulungspaket Demir & Partner", "Training package Demir & Partners"), stage: won, amount: 6000, probability: 1, close: "@-8", company: ["f3"], contact: ["k3"] } },
          { ref: "d6", cells: { title: w("Pilotprojekt Studio Weber", "Pilot project Weber Studio"), stage: lost, amount: 3000, probability: 0, close: "@-20", company: ["f2"], contact: ["k2"], next: w("Beispiel: Budget fürs nächste Jahr erfragen", "Example: ask about next year's budget") } },
        ],
      },
      {
        key: "contacts",
        name: contactsName,
        icon: "📇",
        // A contacts database (modules/contacts/contacts.ts): fixed property ids, the
        // contact card, vCard and CardDAV find their properties.
        databaseKind: "contacts",
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "firstName", name: w("Vorname", "First name"), type: "text" },
          { id: "lastName", name: w("Nachname", "Last name"), type: "text" },
          { id: "position", name: w("Position", "Position"), type: "text" },
          { id: "email", name: w("E-Mail", "Email"), type: "email" },
          { id: "phone", name: w("Telefon", "Phone"), type: "phone" },
          { id: "companies", name: w("Firma", "Company"), type: "relation", relationPage: "@companies" },
          { id: "deals", name: dealsName, type: "relation", relationPage: "@deals" },
        ],
        views: [
          view("list", w("Alle Kontakte", "All contacts"), "list", { sorts: [{ field: "lastName", direction: "asc" }], hiddenFields: ["firstName", "lastName", "phone", "deals"] }),
          view("table", w("Tabelle", "Table"), "table", { sorts: [{ field: "lastName", direction: "asc" }] }),
          view("company", w("Nach Firma", "By company"), "table", { groupBy: "companies" }),
        ],
        rows: [
          { ref: "k1", cells: { title: "Mara Klein", firstName: "Mara", lastName: "Klein", position: w("Einkauf", "Purchasing"), email: "mara@example.com", phone: "+49 30 1234567", companies: ["f1"] } },
          { ref: "k2", cells: { title: "Jonas Weber", firstName: "Jonas", lastName: "Weber", position: w("Geschäftsführer", "Managing director"), email: "jonas@example.com", phone: "+49 40 7654321", companies: ["f2"] } },
          { ref: "k3", cells: { title: "Aylin Demir", firstName: "Aylin", lastName: "Demir", position: w("Partnerin", "Partner"), email: "aylin@example.com", companies: ["f3"] } },
        ],
      },
      {
        key: "companies",
        name: companiesName,
        icon: "🏢",
        fields: [
          { id: "title", name: w("Firma", "Company"), type: "text" },
          select("type", w("Art", "Type"), [[customer, "green"], [prospect, "blue"], [partner, "purple"]]),
          select("industry", w("Branche", "Industry"), [[software, "blue"], [retail, "orange"], [services, "teal"], [manufacturing, "gray"]]),
          { id: "website", name: "Website", type: "url" },
          { id: "city", name: w("Ort", "City"), type: "text" },
          { id: "contacts", name: contactsName, type: "relation", relationPage: "@contacts" },
          { id: "deals", name: dealsName, type: "relation", relationPage: "@deals" },
          { id: "volume", name: w("Deal-Volumen", "Deal volume"), type: "rollup", relationField: "deals", rollupField: "amount", aggregate: "sum" },
        ],
        views: [
          view("table", w("Alle Firmen", "All companies"), "table", { sorts: [{ field: "title", direction: "asc" }], ...side }),
          view("type", w("Nach Art", "By type"), "board", { groupBy: "type" }),
        ],
        rows: [
          { ref: "f1", cells: { title: w("Nordlicht GmbH", "Northern Lights Ltd"), type: prospect, industry: retail, website: "https://example.com/nordlicht", city: w("Hamburg", "Manchester") } },
          { ref: "f2", cells: { title: w("Studio Weber", "Weber Studio"), type: prospect, industry: services, website: "https://example.com/weber", city: w("Köln", "Bristol") } },
          { ref: "f3", cells: { title: w("Demir & Partner", "Demir & Partners"), type: customer, industry: software, website: "https://example.com/demir", city: w("Berlin", "London") } },
        ],
      },
    ],
    links: [
      ["deals.company", "companies.deals"],
      ["deals.contact", "contacts.deals"],
      ["contacts.companies", "companies.contacts"],
    ],
    // A dashboard page over the deals (modules/shared/dashboard-schema.ts): a tile's
    // `source: "@<key>"` names a database of the template.
    dashboards: [
      {
        key: "dashboard",
        name: dashboardName,
        tiles: [
          { id: "open", type: "number", size: "small", title: w("Offene Pipeline", "Open pipeline"), source: "@deals", view: "open", aggregate: "sum", field: "amount" },
          { id: "forecast", type: "number", size: "small", title: w("Gewichteter Forecast", "Weighted forecast"), source: "@deals", view: "open", aggregate: "sum", field: "weighted" },
          { id: "won", type: "number", size: "small", title: w("Gewonnen", "Won"), source: "@deals", view: "won", aggregate: "sum", field: "amount" },
          { id: "lost", type: "number", size: "small", title: w("Verloren", "Lost"), source: "@deals", view: "lost", aggregate: "sum", field: "amount" },
          { id: "stages", type: "chart", size: "medium", title: w("Pipelinewert je Phase", "Pipeline value per stage"), source: "@deals", view: "open", kind: "bar", xField: "stage", aggregate: "sum", yField: "amount" },
          { id: "months", type: "chart", size: "medium", title: w("Forecast je Monat", "Forecast per month"), source: "@deals", view: "open", kind: "bar", xField: "close", aggregate: "sum", yField: "weighted" },
          { id: "closed", type: "chart", size: "medium", title: w("Gewonnen und verloren", "Won and lost"), source: "@deals", view: "closed", kind: "donut", xField: "stage", aggregate: "count", yField: "" },
          { id: "board", type: "view", size: "full", title: "Pipeline", source: "@deals", view: "pipeline", interactive: true },
        ],
      },
    ],
  };
}
