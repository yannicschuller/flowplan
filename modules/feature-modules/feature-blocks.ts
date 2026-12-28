import { BLOCK_CORE, type BlockCore, type BlockId, type FeatureGroup, type Text } from "./feature-block-graph";

// The building blocks of Flowplan (#836, epic #835 "feature assistant"): every
// feature a person, a workspace or the instance can switch, plus the ones
// that are always on, as one catalogue in five groups. Pure data – no React,
// no database – so the settings cards, the onboarding assistant (#838), the
// setup link and MCP tools (#839), the website configurator and Frag Flo
// (#840, #841, through the exported JSON of modules/feature-modules/feature-assistant/catalog.ts)
// all read the same list.
//
// The ids are stable: the switchable ones are FEATURE_MODULES
// (modules/instance/feature-modules.ts) and are stored in users.modules,
// workspaces.modules_off and the instance settings modulesDefault and
// modulesOff. A block a later version adds is in nobody's list: it is on.
//
// Each block has
//   group     where it shows (GROUPS' order, then the blocks' order here);
//   fixed     always on – documents, databases and tasks are what Flowplan
//             is; they show as cards without a switch;
//   icon      a Phosphor icon name (modules/feature-modules/ui/feature-cards.tsx);
//   requires  the blocks it needs. Switched off, a block takes the ones
//             that need it along (withDependents); switched on, it brings
//             the ones it needs (withRequirements). Only switchable blocks
//             count – a fixed one is always there;
//   label, description  the card's name and one sentence ({ de, en }, the
//             further languages from locales/ via `pnpm run i18n`);
//   content   what a person "has" of it, for "Du hast 3 Stapel – trotzdem
//             ausblenden?" (one / other); none where nothing is counted.
// Ids, groups, names and requirements live in modules/feature-modules/feature-block-graph.ts –
// the part every page loads (re-exported here); icon, description and
// content stay here, with the cards and the assistant that show them.
// The media slot of a block is /features/<id>.webp (still) and
// /features/<id>.webm (a short silent loop), made by the gallery (#837);
// modules/feature-modules/feature-media.ts lists which exist.

export * from "./feature-block-graph";

export type FeatureBlock = BlockCore & {
  icon: string;
  description: Text;
  content?: { one: Text; other: Text };
};

export const GROUP_TEXTS = {
  writing: {
    title: { de: "Schreiben", en: "Writing" },
    description: { de: "Seiten, Handschrift, PDFs und Zeichnungen.", en: "Pages, handwriting, PDFs and drawings." },
  },
  organising: {
    title: { de: "Ordnen", en: "Organising" },
    description: { de: "Datenbanken, ihre Ansichten und was daraus entsteht.", en: "Databases, their views and what grows from them." },
  },
  planning: {
    title: { de: "Planen & Team", en: "Planning & team" },
    description: { de: "Aufgaben, Termine, Besprechungen und Zusammenarbeit.", en: "Tasks, dates, meetings and working together." },
  },
  learning: {
    title: { de: "Lernen", en: "Learning||topic" },
    description: { de: "Wiederholen mit Lernkarten.", en: "Revising with flashcards." },
  },
  sharing: {
    title: { de: "Teilen & Erweitern", en: "Sharing & extending" },
    description: { de: "Veröffentlichen, automatisieren, erweitern und KI.", en: "Publishing, automating, extending and AI." },
  },
} satisfies Record<FeatureGroup, { title: Text; description: Text }>;

// Picture, sentence and count of each block; ids, groups, names and
// requirements are in modules/feature-modules/feature-block-graph.ts.
type BlockDetails = { [Id in BlockId]: Pick<FeatureBlock, "icon" | "description" | "content"> };
const BLOCK_DETAILS: BlockDetails = {
  // ---- Writing
  documents: {
    icon: "FileText",
    description: { de: "Seiten mit Text, Listen, Tabellen, Bildern und Dateien – immer dabei.", en: "Pages with text, lists, tables, images and files – always there." },
  },
  notebooks: {
    icon: "Notebook",
    description: { de: "Mit Stift auf Papiervorlagen schreiben, Seiten ordnen und Handschrift erkennen.", en: "Write with a pen on paper templates, arrange sheets and recognise handwriting." },
    content: { one: { de: "Notizbuch", en: "notebook" }, other: { de: "Notizbücher", en: "notebooks" } },
  },
  pdf: {
    icon: "FilePdf",
    description: { de: "In PDFs zeichnen, markieren und Notizen schreiben; das PDF selbst bleibt unverändert.", en: "Draw, highlight and write notes on PDFs; the PDF itself stays unchanged." },
    content: { one: { de: "PDF mit Anmerkungen", en: "annotated PDF" }, other: { de: "PDFs mit Anmerkungen", en: "annotated PDFs" } },
  },
  whiteboards: {
    icon: "ChalkboardSimple",
    description: { de: "Eine unendliche Fläche für Notizzettel, Formen, Pfeile und Workshops.", en: "An endless canvas for sticky notes, shapes, arrows and workshops." },
    content: { one: { de: "Whiteboard", en: "whiteboard" }, other: { de: "Whiteboards", en: "whiteboards" } },
  },
  drawio: {
    icon: "TreeStructure",
    description: { de: "Ablaufpläne und Netzwerkdiagramme mit draw.io direkt in der Seite.", en: "Flowcharts and network diagrams with draw.io right in the page." },
  },
  // ---- Organising
  databases: {
    icon: "Table",
    description: { de: "Einträge mit Eigenschaften als Tabelle oder Liste – immer dabei.", en: "Records with properties as a table or list – always there." },
  },
  views: {
    icon: "Kanban",
    description: { de: "Board, Kalender, Zeitleiste, Galerie, Diagramm, Feed, Checkliste und Sprints für Datenbanken.", en: "Board, calendar, timeline, gallery, chart, feed, checklist and sprints for databases." },
    content: { one: { de: "Datenbank mit weiteren Ansichten", en: "database with more views" }, other: { de: "Datenbanken mit weiteren Ansichten", en: "databases with more views" } },
  },
  forms: {
    icon: "ClipboardText",
    description: { de: "Einträge über ein Formular sammeln, auch von Menschen ohne Konto.", en: "Collect records through a form, also from people without an account." },
    content: { one: { de: "Formular", en: "form" }, other: { de: "Formulare", en: "forms" } },
  },
  dashboards: {
    icon: "SquaresFour",
    description: { de: "Kennzahlen, Diagramme und Listen aus Datenbanken auf einer Seite.", en: "Figures, charts and lists from databases on one page." },
    content: { one: { de: "Dashboard", en: "dashboard" }, other: { de: "Dashboards", en: "dashboards" } },
  },
  folders: {
    icon: "FolderSimple",
    description: { de: "Dateien im Seitenbaum ablegen, sortieren, verschieben und wie jede Seite teilen.", en: "Keep files in the page tree, sort and move them, and share them like any page." },
    content: { one: { de: "Ordner", en: "folder" }, other: { de: "Ordner", en: "folders" } },
  },
  journal: {
    icon: "BookOpen",
    description: { de: "Eine Seite pro Tag mit Vorlage, Rückblick und „Journal: Heute“.", en: "One page per day with a template, a look back and “Journal: Today”." },
    content: { one: { de: "Journal", en: "journal" }, other: { de: "Journale", en: "journals" } },
  },
  // ---- Planning & team
  tasks: {
    icon: "CheckSquare",
    description: { de: "Aufgaben mit Fälligkeit in Seiten und Datenbanken, „Meine Aufgaben“ und Erinnerungen – immer dabei.", en: "Tasks with due dates in pages and databases, “My tasks” and reminders – always there." },
  },
  meetings: {
    icon: "Microphone",
    description: { de: "Besprechungen aufnehmen, abschreiben lassen und Aufgaben daraus übernehmen.", en: "Record meetings, have them transcribed and take the tasks from them." },
    content: { one: { de: "Besprechung", en: "meeting" }, other: { de: "Besprechungen", en: "meetings" } },
  },
  comments: {
    icon: "ChatCircleDots",
    description: { de: "Zu Seiten, Textstellen und Einträgen kommentieren und antworten.", en: "Comment on pages, passages and records, and reply." },
    content: { one: { de: "Kommentar", en: "comment||count" }, other: { de: "Kommentare", en: "comments" } },
  },
  calendar: {
    icon: "CalendarBlank",
    description: { de: "Kalenderansichten mit Google, Microsoft 365 oder CalDAV abgleichen und als iCal-Link abonnieren.", en: "Sync calendar views with Google, Microsoft 365 or CalDAV and subscribe to them as an iCal link." },
    content: { one: { de: "Kalenderverbindung", en: "calendar connection" }, other: { de: "Kalenderverbindungen", en: "calendar connections" } },
  },
  timetracking: {
    icon: "Timer",
    description: { de: "Mit Stoppuhr oder von Hand erfassen, wie lange an Einträgen gearbeitet wurde.", en: "Track with a stopwatch or by hand how long was spent on records." },
    content: { one: { de: "Zeiteintrag", en: "time entry" }, other: { de: "Zeiteinträge", en: "time entries" } },
  },
  chat: {
    icon: "ChatsCircle",
    description: { de: "Kanäle in Bereichen, Direktnachrichten und Threads – mit den Rechten des Bereichs.", en: "Channels in spaces, direct messages and threads – with the space's permissions." },
    content: { one: { de: "Chatnachricht", en: "chat message" }, other: { de: "Chatnachrichten", en: "chat messages" } },
  },
  // Nothing of a call is stored: no content to count.
  calls: {
    icon: "PhoneCall",
    description: { de: "Mit Audio, Video und Bildschirm direkt auf Seiten und Whiteboards sprechen – Peer-to-Peer, ohne Medienserver.", en: "Talk with audio, video and screen sharing right on pages and whiteboards – peer to peer, without a media server." },
  },
  scheduling: {
    icon: "CalendarCheck",
    description: { de: "Termine mit Einladung, Agenda, Protokollseite und Beitrittslink – auch als Serie.", en: "Meetings with invitation, agenda, minutes page and join link – also as a series." },
    content: { one: { de: "Meeting", en: "meeting" }, other: { de: "Meetings", en: "meetings" } },
  },
  guestlinks: {
    icon: "UserCirclePlus",
    description: { de: "Menschen ohne Konto kommen über einen Link und einen Warteraum in den Anruf eines Meetings oder in einen laufenden Anruf.", en: "People without an account join a meeting's call or a running call through a link and a waiting room." },
  },
  appointments: {
    icon: "CalendarPlus",
    description: { de: "Eigene Buchungsseiten: Andere wählen eine freie Zeit in deinem Kalender, ohne Konto und ohne Mails hin und her.", en: "Your own booking pages: others choose a free time in your calendar, without an account and without mails back and forth." },
  },
  mail: {
    icon: "EnvelopeSimple",
    description: {
      de: "Eigene Postfächer per IMAP lesen und beantworten, im Browser verschlüsselt, und Mails zu Aufgaben machen.",
      en: "Read and answer your own mailboxes over IMAP, encrypted in the browser, and turn mails into tasks.",
    },
  },
  // ---- Learning
  flashcards: {
    icon: "Cards",
    description: { de: "Karten mit Wiederholung nach Plan, Lücken im Text und Lernstatistik.", en: "Cards with spaced repetition, clozes in text and study statistics." },
    content: { one: { de: "Stapel", en: "deck" }, other: { de: "Stapel", en: "decks" } },
  },
  // ---- Sharing & extending
  publishing: {
    icon: "Globe",
    description: { de: "Seiten und ganze Bereiche im Web veröffentlichen, mit Seitenleiste und Suche, und Links für Menschen ohne Konto teilen.", en: "Publish pages and whole spaces on the web, with a side bar and search, and share links with people without an account." },
    content: { one: { de: "öffentlicher Link", en: "public link||count" }, other: { de: "öffentliche Links", en: "public links" } },
  },
  workflows: {
    icon: "FlowArrow",
    description: { de: "Abläufe automatisieren: bei Ereignissen, nach Zeitplan oder per Knopf.", en: "Automate steps: on events, on a schedule or at the press of a button." },
    content: { one: { de: "Workflow", en: "workflow" }, other: { de: "Workflows", en: "workflows" } },
  },
  marketplace: {
    icon: "Storefront",
    description: { de: "Vorlagen aus dem Marketplace übernehmen und eigene Blocktypen einbinden.", en: "Take templates from the marketplace and add own block types." },
    content: { one: { de: "Block-Erweiterung", en: "plugin" }, other: { de: "Block-Erweiterungen", en: "plugins" } },
  },
  ai: {
    icon: "Sparkle",
    description: { de: "Assistent, „KI fragen“, Zusammenfassungen und mit KI erstellen – mit den KI-Funktionen der Administration.", en: "Assistant, “Ask AI”, summaries and create with AI – with the administration’s AI features." },
  },
};

export const FEATURE_BLOCKS: readonly FeatureBlock[] = BLOCK_CORE.map(({ id, group, fixed, requires, label }) => {
  const { icon, description, content } = BLOCK_DETAILS[id];
  return { id, group, ...(!!fixed && { fixed }), icon, requires, label, description, ...(!!content && { content }) };
});

const byId = new Map<string, FeatureBlock>(FEATURE_BLOCKS.map((b) => [b.id, b]));
export const featureBlock = (id: BlockId): FeatureBlock => byId.get(id)!;
export const blocksOfGroup = (group: FeatureGroup) => FEATURE_BLOCKS.filter((b) => b.group === group);
