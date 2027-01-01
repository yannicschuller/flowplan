// A number with its noun, "1 database" and "3 databases": singular and
// plural are separate texts, so that every language has its own (a
// catalogue whose plural changes with the number names the noun first,
// "Tagi: {0}"). For what is counted in several places.
import { LOCALE_TAG } from "./locale-tag";

type T = (de: string, en: string) => string;

export const COUNTED = {
  pages: (t: T, n: number, s: string) => (n === 1 ? t("1 Seite", "1 page") : t(`${s} Seiten`, `${s} pages`)),
  folders: (t: T, n: number, s: string) => (n === 1 ? t("1 Ordner als Seite", "1 folder as a page") : t(`${s} Ordner als Seiten`, `${s} folders as pages`)),
  collections: (t: T, n: number, s: string) => (n === 1 ? t("1 Sammlung als Seite", "1 collection as a page") : t(`${s} Sammlungen als Seiten`, `${s} collections as pages`)),
  journalDays: (t: T, n: number, s: string) => (n === 1 ? t("1 Journaltag", "1 journal day") : t(`${s} Journaltage`, `${s} journal days`)),
  databases: (t: T, n: number, s: string) => (n === 1 ? t("1 Datenbank", "1 database") : t(`${s} Datenbanken`, `${s} databases`)),
  records: (t: T, n: number, s: string) => (n === 1 ? t("1 Eintrag", "1 record") : t(`${s} Einträge`, `${s} records`)),
  columns: (t: T, n: number, s: string) => (n === 1 ? t("1 Spalte", "1 column") : t(`${s} Spalten`, `${s} columns`)),
  properties: (t: T, n: number, s: string) => (n === 1 ? t("1 Eigenschaft", "1 property") : t(`${s} Eigenschaften`, `${s} properties`)),
  whiteboards: (t: T, n: number, s: string) => (n === 1 ? t("1 Whiteboard", "1 whiteboard") : t(`${s} Whiteboards`, `${s} whiteboards`)),
  notebooks: (t: T, n: number, s: string) => (n === 1 ? t("1 Notizbuch", "1 notebook") : t(`${s} Notizbücher`, `${s} notebooks`)),
  sheets: (t: T, n: number, s: string) => (n === 1 ? t("1 Blatt", "1 sheet") : t(`${s} Blätter`, `${s} sheets`)),
  templates: (t: T, n: number, s: string) => (n === 1 ? t("1 Vorlage", "1 template") : t(`${s} Vorlagen`, `${s} templates`)),
  icons: (t: T, n: number, s: string) => (n === 1 ? t("1 Seitensymbol", "1 page icon") : t(`${s} Seitensymbole`, `${s} page icons`)),
  tags: (t: T, n: number, s: string) => (n === 1 ? t("1 Tag", "1 tag") : t(`${s} Tags`, `${s} tags`)),
  files: (t: T, n: number, s: string) => (n === 1 ? t("1 Datei", "1 file") : t(`${s} Dateien`, `${s} files`)),
  images: (t: T, n: number, s: string) => (n === 1 ? t("1 Bild", "1 image") : t(`${s} Bilder`, `${s} images`)),
  attachments: (t: T, n: number, s: string) => (n === 1 ? t("1 Anhang", "1 attachment") : t(`${s} Anhänge`, `${s} attachments`)),
  links: (t: T, n: number, s: string) => (n === 1 ? t("1 Link", "1 link") : t(`${s} Links`, `${s} links`)),
  relations: (t: T, n: number, s: string) => (n === 1 ? t("1 Relation", "1 relation") : t(`${s} Relationen`, `${s} relations`)),
  shelves: (t: T, n: number, s: string) => (n === 1 ? t("1 Regal", "1 shelf") : t(`${s} Regale`, `${s} shelves`)),
  books: (t: T, n: number, s: string) => (n === 1 ? t("1 Buch", "1 book") : t(`${s} Bücher`, `${s} books`)),
  chapters: (t: T, n: number, s: string) => (n === 1 ? t("1 Kapitel", "1 chapter") : t(`${s} Kapitel`, `${s} chapters`)),
  comments: (t: T, n: number, s: string) => (n === 1 ? t("1 Kommentar", "1 comment") : t(`${s} Kommentare`, `${s} comments`)),
  versions: (t: T, n: number, s: string) => (n === 1 ? t("1 Version", "1 version") : t(`${s} Versionen`, `${s} versions`)),
  shareLinks: (t: T, n: number, s: string) => (n === 1 ? t("1 Freigabelink", "1 share link") : t(`${s} Freigabelinks`, `${s} share links`)),
  pagePermissions: (t: T, n: number, s: string) => (n === 1 ? t("1 Seitenfreigabe für Personen", "1 page permission for people") : t(`${s} Seitenfreigaben für Personen`, `${s} page permissions for people`)),
  cards: (t: T, n: number, s: string) => (n === 1 ? t("1 Karte", "1 card") : t(`${s} Karten`, `${s} cards`)),
  reportNotes: (t: T, n: number, s: string) => (n === 1 ? t("1 Hinweis im Importbericht", "1 note in the import report") : t(`${s} Hinweise im Importbericht`, `${s} notes in the import report`)),
  accounts: (t: T, n: number, s: string) => (n === 1 ? t("1 Konto", "1 account") : t(`${s} Konten`, `${s} accounts`)),
  workspaces: (t: T, n: number, s: string) => (n === 1 ? t("1 Arbeitsbereich", "1 workspace") : t(`${s} Arbeitsbereiche`, `${s} workspaces`)),
  groups: (t: T, n: number, s: string) => (n === 1 ? t("1 Gruppe", "1 group") : t(`${s} Gruppen`, `${s} groups`)),
  contacts: (t: T, n: number, s: string) => (n === 1 ? t("1 Kontakt", "1 contact") : t(`${s} Kontakte`, `${s} contacts`)),
  members: (t: T, n: number, s: string) => (n === 1 ? t("1 Mitglied", "1 member") : t(`${s} Mitglieder`, `${s} members`)),
  days: (t: T, n: number, s: string) => (n === 1 ? t("1 Tag", "1 day") : t(`${s} Tage`, `${s} days`)),
  requests: (t: T, n: number, s: string) => (n === 1 ? t("1 Anfrage", "1 request") : t(`${s} Anfragen`, `${s} requests`)),
  errors: (t: T, n: number, s: string) => (n === 1 ? t("1 Fehler", "1 error") : t(`${s} Fehler`, `${s} errors`)),
  events: (t: T, n: number, s: string) => (n === 1 ? t("1 Ereignis", "1 event||log") : t(`${s} Ereignisse`, `${s} events||log`)),
  warnings: (t: T, n: number, s: string) => (n === 1 ? t("1 Warnung", "1 warning") : t(`${s} Warnungen`, `${s} warnings`)),
  documents: (t: T, n: number, s: string) => (n === 1 ? t("1 Dokument", "1 document") : t(`${s} Dokumente`, `${s} documents`)),
  connections: (t: T, n: number, s: string) => (n === 1 ? t("1 Verbindung", "1 connection") : t(`${s} Verbindungen`, `${s} connections`)),
  themes: (t: T, n: number, s: string) => (n === 1 ? t("1 Thema", "1 theme") : t(`${s} Themen`, `${s} themes`)),
  decisions: (t: T, n: number, s: string) => (n === 1 ? t("1 Entscheidung", "1 decision") : t(`${s} Entscheidungen`, `${s} decisions`)),
  openQuestions: (t: T, n: number, s: string) => (n === 1 ? t("1 offene Frage", "1 open question") : t(`${s} offene Fragen`, `${s} open questions`)),
  actionItems: (t: T, n: number, s: string) => (n === 1 ? t("1 Aufgabe", "1 action item") : t(`${s} Aufgaben`, `${s} action items`)),
  conditions: (t: T, n: number, s: string) => (n === 1 ? t("1 Bedingung", "1 condition") : t(`${s} Bedingungen`, `${s} conditions`)),
  flows: (t: T, n: number, s: string) => (n === 1 ? t("1 Fluss", "1 flow||chart") : t(`${s} Flüsse`, `${s} flows||chart`)),
  ports: (t: T, n: number, s: string) => (n === 1 ? t("1 Port", "1 port") : t(`${s} Ports`, `${s} ports`)),
} as const;
export type Counted = keyof typeof COUNTED;

export const counted = (t: T, what: Counted, n: number) => COUNTED[what](t, n, n.toLocaleString(LOCALE_TAG));

// What an import brought, each kind on its own as its preview counts them:
// "Imported: 2 pages, 1 database, 3 records."
const IMPORTED = ["pages", "folders", "databases", "records", "whiteboards", "notebooks", "files"] as const satisfies Counted[];
export type ImportedCounts = Partial<Record<Exclude<(typeof IMPORTED)[number], "records">, number>> & { rows?: number };
export function importedLine(t: T, counts: ImportedCounts) {
  const of = (what: (typeof IMPORTED)[number]) => (what === "records" ? counts.rows : counts[what]) || 0;
  const list = IMPORTED.filter(of).map((what) => counted(t, what, of(what))).join(", ") || counted(t, "pages", 0);
  return t(`Importiert: ${list}.`, `Imported: ${list}.`);
}
