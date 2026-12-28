// English for the German label tables in lib (filter operators, rollups,
// chart options, formats …). The tables stay German because server code and
// tests use them; the client translates them where they are shown.
import { currencies } from "./currencies";
import { translate, type Locale } from "./i18n";

const labels = {
  // relative dates
  Heute: "Today",
  Gestern: "Yesterday",
  Morgen: "Tomorrow",
  "Diese Woche": "This week",
  "Letzte Woche": "Last week",
  "Nächste Woche": "Next week",
  "Dieser Monat": "This month",
  "Letzter Monat": "Last month",
  "Nächster Monat": "Next month",
  "Dieses Jahr": "This year",
  "Letztes Jahr": "Last year",
  "Nächstes Jahr": "Next year",
  "Letzte 7 Tage (inkl. heute)": "Last 7 days (incl. today)",
  "Letzte 30 Tage (inkl. heute)": "Last 30 days (incl. today)",
  "Nächste 7 Tage (inkl. heute)": "Next 7 days (incl. today)",
  "Nächste 30 Tage (inkl. heute)": "Next 30 days (incl. today)",
  "Letzte N Tage (inkl. heute)": "Last N days (incl. today)",
  "Nächste N Tage (inkl. heute)": "Next N days (incl. today)",
  // record layout and access
  Mittig: "Centred",
  Seitenleiste: "Side peek",
  "Ganze Seite": "Full page",
  "Wie die Datenbank": "Same as the database",
  "Nur lesen (Ausnahmen unten)": "Read only (exceptions below)",
  "Privat (nur Freigegebene)": "Private (shared people only)",
  // rollups and calculations
  "Verknüpfte Einträge zählen": "Count linked records",
  "Originalwerte anzeigen": "Show original values",
  "Eindeutige Werte anzeigen": "Show unique values",
  "Werte zählen": "Count values",
  "Eindeutige Werte zählen": "Count unique values",
  "Leere Werte zählen": "Count empty values",
  "Gefüllte Werte zählen": "Count filled values",
  "Anteil leer": "Percent empty",
  "Anteil gefüllt": "Percent filled",
  Summe: "Sum",
  Durchschnitt: "Average",
  Median: "Median",
  Minimum: "Minimum",
  Maximum: "Maximum",
  Spannweite: "Range",
  "Abgehakte Werte zählen": "Count checked values",
  "Nicht abgehakte Werte zählen": "Count unchecked values",
  "Anteil abgehakt": "Percent checked",
  "Anteil nicht abgehakt": "Percent unchecked",
  "Frühestes Datum": "Earliest date",
  "Spätestes Datum": "Latest date",
  "Zeitraum in Tagen": "Range in days",
  Automatisch: "Automatic",
  "Keine Berechnung": "No calculation",
  "Einträge zählen": "Count records",
  "Zahlenbereich überschritten": "Number range exceeded",
  "Keine Werte": "No values",
  fehlerhaft: "with errors",
  // filter operators
  "liegt im relativen Zeitraum": "is within the relative period",
  "liegt außerhalb des relativen Zeitraums": "is outside the relative period",
  enthält: "contains",
  "enthält nicht": "does not contain",
  ist: "is",
  "ist nicht": "is not",
  "größer als": "greater than",
  "größer oder gleich": "greater than or equal",
  "kleiner als": "less than",
  "kleiner oder gleich": "less than or equal",
  "beginnt mit": "starts with",
  "endet mit": "ends with",
  vor: "before",
  nach: "after",
  "am oder vor": "on or before",
  "am oder nach": "on or after",
  "ist leer": "is empty",
  "ist nicht leer": "is not empty",
  "ist eines von": "is any of",
  "ist keines von": "is none of",
  "enthält alle": "contains all",
  "liegt zwischen": "is between",
  "ist abgehakt": "is checked",
  "ist nicht abgehakt": "is not checked",
  "ist vollständig": "is complete",
  "ist unvollständig": "is incomplete",
  // recurrence
  Täglich: "Daily",
  Wöchentlich: "Weekly",
  Monatlich: "Monthly",
  Jährlich: "Yearly",
  Tage: "days",
  Wochen: "weeks",
  Monate: "months",
  Jahre: "years",
  // notifications
  Erwähnungen: "Mentions",
  "Kommentare und Antworten": "Comments and replies",
  "Fällige Aufgaben": "Due tasks",
  Erinnerungen: "Reminders",
  "Seiten-Erinnerungen": "Page reminders",
  "Automationen in Datenbanken": "Database automations",
  "SLA-Fristen von Einträgen": "SLA deadlines of records",
  "Nachrichten von Workflows": "Messages from workflows",
  "Fehler, Pausen und Freigaben von Workflows": "Errors, pauses and approvals of workflows",
  "Gastkommentare und Gasteinträge": "Guest comments and guest records",
  "Mit dir geteilte Seiten": "Pages shared with you",
  "Zugangsanfragen für andere": "Access requests for others",
  "Änderungen an Seiten, denen du folgst": "Changes to pages you follow",
  "Sicherheitshinweise zu deinem Konto und deinen Seiten": "Security notices about your account and pages",
  "Sicherheitsvorfälle der Instanz": "Security incidents of the instance",
  "KI-Kontingent der Instanz": "AI quota of the instance",
  "Wöchentliche Fehlerübersicht": "Weekly error summary",
  "Warnungen zum Server": "Server warnings",
  "Kritische Warnungen zum Server": "Critical server warnings",
  "Meldungen zu öffentlichen Inhalten": "Reports of public content",
  Lernerinnerungen: "Study reminders",
  Chatnachrichten: "Chat messages",
  // charts
  Standard: "Default",
  Warm: "Warm",
  Kühl: "Cool",
  Pastell: "Pastel",
  "Einfarbig (Blau)": "Single colour (blue)",
  Säulen: "Columns||chart",
  Balken: "Bars",
  Linie: "Line",
  Donut: "Donut",
  Flussdiagramm: "Flowchart",
  "Sankey-Diagramm (Flüsse)": "Sankey diagram (flows)",
  "Ein Sankey-Diagramm braucht eine Eigenschaft für die Quelle. Bitte das Diagramm konfigurieren.": "A Sankey diagram needs a property for the source. Please configure the chart.",
  "Ein Sankey-Diagramm braucht eine Eigenschaft für das Ziel, die sich von der Quelle unterscheidet.": "A Sankey diagram needs a property for the target that differs from the source.",
  "Sankey-Diagramme zählen Einträge oder summieren einen Betrag.": "Sankey diagrams count records or add up an amount.",
  "Für den Betrag eine Zahl-, Formel- oder Rollup-Eigenschaft wählen.": "Choose a number, formula or rollup property for the amount.",
  "Anzahl Einträge": "Number of records",
  Mittelwert: "Mean",
  // template categories
  Projekte: "Projects",
  Meetings: "Meetings",
  "Wissen & Dokumentation": "Knowledge & documentation",
  "Planung & Ziele": "Planning & goals",
  Persönlich: "Personal",
  Sonstiges: "Other",
  // number, date and time formats
  Zahl: "Number",
  "Zahl ohne Tausendertrennzeichen": "Number without thousands separator",
  "Zahl mit 2 Nachkommastellen": "Number with 2 decimals",
  Prozent: "Percent",
  // formulas only (#1047)
  Link: "Link",
  Datum: "Date",
  "Kurz (24. Sept. 2026)": "Short (24 Sept 2026)",
  "Lang (24. September 2026)": "Long (24 September 2026)",
  "Numerisch (24.09.2026)": "Numeric (24.09.2026)",
  "ISO (2026-09-24)": "ISO (2026-09-24)",
  "US (09/24/2026)": "US (09/24/2026)",
  "24 Stunden": "24 hours",
  "12 Stunden": "12 hours",
} satisfies Record<string, string>;
const hasLabel = (text: string): text is keyof typeof labels => Object.hasOwn(labels, text);

const currencyNames = new Map(
  Object.values(currencies).map(([name, code]) => [`${name} (${code})`, code]),
);
const displayNames: Partial<Record<Locale, Intl.DisplayNames>> = {};

export function translateLabel(text: string, locale: Locale) {
  if (locale === "de") return text;
  if (hasLabel(text)) return translate(locale)(text, labels[text]);
  const code = currencyNames.get(text);
  if (code) {
    const names = (displayNames[locale] ??= new Intl.DisplayNames([locale], { type: "currency" }));
    return `${names.of(code) || code} (${code})`;
  }
  return text;
}

export function translatorFor(locale: Locale) {
  const pick = translate(locale);
  return (de: string, en?: string) => (en === undefined ? translateLabel(de, locale) : pick(de, en));
}
