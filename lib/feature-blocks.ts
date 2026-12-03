import { FEATURE_MODULES, type FeatureModule } from "./feature-modules";

// The building blocks of Flowplan (#836, epic #835 "feature assistant"): every
// feature a person, a workspace or the instance can switch, plus the ones
// that are always on, as one catalogue in five groups. Pure data – no React,
// no database – so the settings cards, the onboarding assistant (#838), the
// setup link and MCP tools (#839), the website configurator and Frag Flo
// (#840, #841, through the exported JSON of lib/feature-assistant/catalog.ts)
// all read the same list.
//
// The ids are stable: the switchable ones are FEATURE_MODULES
// (lib/feature-modules.ts) and are stored in users.modules,
// workspaces.modules_off and the instance settings modulesDefault and
// modulesOff. A block a later version adds is in nobody's list: it is on.
//
// Each block has
//   group     where it shows (GROUPS' order, then the blocks' order here);
//   fixed     always on – documents, databases and tasks are what Flowplan
//             is; they show as cards without a switch;
//   icon      a Phosphor icon name (components/feature-cards.tsx);
//   requires  the blocks it needs. Switched off, a block takes the ones
//             that need it along (withDependents); switched on, it brings
//             the ones it needs (withRequirements). Only switchable blocks
//             count – a fixed one is always there;
//   label, description  the card's name and one sentence ({ de, en }, the
//             further languages from locales/ via `npm run i18n`);
//   content   what a person "has" of it, for "Du hast 3 Stapel – trotzdem
//             ausblenden?" (one / other); none where nothing is counted.
// The media slot of a block is /features/<id>.webp (still) and
// /features/<id>.webm (a short silent loop), made by the gallery (#837);
// lib/feature-media.ts lists which exist.

export type Text = { de: string; en: string };
export const FEATURE_GROUPS = ["writing", "organising", "planning", "learning", "sharing"] as const;
export type FeatureGroup = (typeof FEATURE_GROUPS)[number];
export const ALWAYS_ON = ["documents", "databases", "tasks"] as const;
export type FixedBlock = (typeof ALWAYS_ON)[number];
export type BlockId = FeatureModule | FixedBlock;

export type FeatureBlock = {
  id: BlockId;
  group: FeatureGroup;
  fixed?: true;
  icon: string;
  requires: BlockId[];
  label: Text;
  description: Text;
  content?: { one: Text; other: Text };
};

export const GROUP_TEXTS: Record<FeatureGroup, { title: Text; description: Text }> = {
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
    title: { de: "Lernen", en: "Learning" },
    description: { de: "Wiederholen mit Lernkarten.", en: "Revising with flashcards." },
  },
  sharing: {
    title: { de: "Teilen & Erweitern", en: "Sharing & extending" },
    description: { de: "Veröffentlichen, automatisieren, erweitern und KI.", en: "Publishing, automating, extending and AI." },
  },
};

export const FEATURE_BLOCKS: readonly FeatureBlock[] = [
  // ---- Writing
  {
    id: "documents",
    group: "writing",
    fixed: true,
    icon: "FileText",
    requires: [],
    label: { de: "Dokumente", en: "Documents" },
    description: { de: "Seiten mit Text, Listen, Tabellen, Bildern und Dateien – immer dabei.", en: "Pages with text, lists, tables, images and files – always there." },
  },
  {
    id: "notebooks",
    group: "writing",
    icon: "Notebook",
    requires: [],
    label: { de: "Notizbücher & Handschrift", en: "Notebooks & handwriting" },
    description: { de: "Mit Stift auf Papiervorlagen schreiben, Seiten ordnen und Handschrift erkennen.", en: "Write with a pen on paper templates, arrange sheets and recognise handwriting." },
    content: { one: { de: "Notizbuch", en: "notebook" }, other: { de: "Notizbücher", en: "notebooks" } },
  },
  {
    id: "pdf",
    group: "writing",
    icon: "FilePdf",
    requires: [],
    label: { de: "PDF-Anmerkungen", en: "PDF annotation" },
    description: { de: "In PDFs zeichnen, markieren und Notizen schreiben; das PDF selbst bleibt unverändert.", en: "Draw, highlight and write notes on PDFs; the PDF itself stays unchanged." },
    content: { one: { de: "PDF mit Anmerkungen", en: "annotated PDF" }, other: { de: "PDFs mit Anmerkungen", en: "annotated PDFs" } },
  },
  {
    id: "whiteboards",
    group: "writing",
    icon: "ChalkboardSimple",
    requires: [],
    label: { de: "Whiteboards", en: "Whiteboards" },
    description: { de: "Eine unendliche Fläche für Notizzettel, Formen, Pfeile und Workshops.", en: "An endless canvas for sticky notes, shapes, arrows and workshops." },
    content: { one: { de: "Whiteboard", en: "whiteboard" }, other: { de: "Whiteboards", en: "whiteboards" } },
  },
  {
    id: "drawio",
    group: "writing",
    icon: "TreeStructure",
    requires: [],
    label: { de: "draw.io-Diagramme", en: "draw.io diagrams" },
    description: { de: "Ablaufpläne und Netzwerkdiagramme mit draw.io direkt in der Seite.", en: "Flowcharts and network diagrams with draw.io right in the page." },
  },
  // ---- Organising
  {
    id: "databases",
    group: "organising",
    fixed: true,
    icon: "Table",
    requires: [],
    label: { de: "Datenbanken", en: "Databases" },
    description: { de: "Einträge mit Eigenschaften als Tabelle oder Liste – immer dabei.", en: "Records with properties as a table or list – always there." },
  },
  {
    id: "views",
    group: "organising",
    icon: "Kanban",
    requires: ["databases"],
    label: { de: "Weitere Ansichten", en: "More views" },
    description: { de: "Board, Kalender, Zeitleiste, Galerie, Diagramm, Feed und Sprints für Datenbanken.", en: "Board, calendar, timeline, gallery, chart, feed and sprints for databases." },
    content: { one: { de: "Datenbank mit weiteren Ansichten", en: "database with more views" }, other: { de: "Datenbanken mit weiteren Ansichten", en: "databases with more views" } },
  },
  {
    id: "forms",
    group: "organising",
    icon: "ClipboardText",
    requires: ["databases"],
    label: { de: "Formulare & Umfragen", en: "Forms & surveys" },
    description: { de: "Einträge über ein Formular sammeln, auch von Menschen ohne Konto.", en: "Collect records through a form, also from people without an account." },
    content: { one: { de: "Formular", en: "form" }, other: { de: "Formulare", en: "forms" } },
  },
  {
    id: "dashboards",
    group: "organising",
    icon: "SquaresFour",
    requires: ["databases"],
    label: { de: "Dashboards", en: "Dashboards" },
    description: { de: "Kennzahlen, Diagramme und Listen aus Datenbanken auf einer Seite.", en: "Figures, charts and lists from databases on one page." },
    content: { one: { de: "Dashboard", en: "dashboard" }, other: { de: "Dashboards", en: "dashboards" } },
  },
  {
    id: "journal",
    group: "organising",
    icon: "BookOpen",
    requires: [],
    label: { de: "Journal", en: "Journal" },
    description: { de: "Eine Seite pro Tag mit Vorlage, Rückblick und „Journal: Heute“.", en: "One page per day with a template, a look back and “Journal: Today”." },
    content: { one: { de: "Journal", en: "journal" }, other: { de: "Journale", en: "journals" } },
  },
  // ---- Planning & team
  {
    id: "tasks",
    group: "planning",
    fixed: true,
    icon: "CheckSquare",
    requires: [],
    label: { de: "Aufgaben & Erinnerungen", en: "Tasks & reminders" },
    description: { de: "Aufgaben mit Fälligkeit in Seiten und Datenbanken, „Meine Aufgaben“ und Erinnerungen – immer dabei.", en: "Tasks with due dates in pages and databases, “My tasks” and reminders – always there." },
  },
  {
    id: "meetings",
    group: "planning",
    icon: "Microphone",
    requires: [],
    label: { de: "Besprechungen & Transkription", en: "Meetings & transcription" },
    description: { de: "Besprechungen aufnehmen, abschreiben lassen und Aufgaben daraus übernehmen.", en: "Record meetings, have them transcribed and take the tasks from them." },
    content: { one: { de: "Besprechung", en: "meeting" }, other: { de: "Besprechungen", en: "meetings" } },
  },
  {
    id: "comments",
    group: "planning",
    icon: "ChatCircleDots",
    requires: [],
    label: { de: "Kommentare", en: "Comments" },
    description: { de: "Zu Seiten, Textstellen und Einträgen kommentieren und antworten.", en: "Comment on pages, passages and records, and reply." },
    content: { one: { de: "Kommentar", en: "comment" }, other: { de: "Kommentare", en: "comments" } },
  },
  {
    id: "calendar",
    group: "planning",
    icon: "CalendarBlank",
    requires: ["views"],
    label: { de: "Kalender-Abgleich", en: "Calendar sync" },
    description: { de: "Kalenderansichten mit Google, Microsoft 365 oder CalDAV abgleichen und als iCal-Link abonnieren.", en: "Sync calendar views with Google, Microsoft 365 or CalDAV and subscribe to them as an iCal link." },
    content: { one: { de: "Kalenderverbindung", en: "calendar connection" }, other: { de: "Kalenderverbindungen", en: "calendar connections" } },
  },
  {
    id: "timetracking",
    group: "planning",
    icon: "Timer",
    requires: ["databases"],
    label: { de: "Zeiterfassung", en: "Time tracking" },
    description: { de: "Mit Stoppuhr oder von Hand erfassen, wie lange an Einträgen gearbeitet wurde.", en: "Track with a stopwatch or by hand how long was spent on records." },
    content: { one: { de: "Zeiteintrag", en: "time entry" }, other: { de: "Zeiteinträge", en: "time entries" } },
  },
  // ---- Learning
  {
    id: "flashcards",
    group: "learning",
    icon: "Cards",
    requires: ["databases"],
    label: { de: "Lernkarten", en: "Flashcards" },
    description: { de: "Karten mit Wiederholung nach Plan, Lücken im Text und Lernstatistik.", en: "Cards with spaced repetition, clozes in text and study statistics." },
    content: { one: { de: "Stapel", en: "deck" }, other: { de: "Stapel", en: "decks" } },
  },
  // ---- Sharing & extending
  {
    id: "publishing",
    group: "sharing",
    icon: "Globe",
    requires: [],
    label: { de: "Veröffentlichen & öffentliche Links", en: "Publishing & public links" },
    description: { de: "Seiten im Web veröffentlichen und Links für Menschen ohne Konto teilen.", en: "Publish pages on the web and share links with people without an account." },
    content: { one: { de: "öffentlicher Link", en: "public link" }, other: { de: "öffentliche Links", en: "public links" } },
  },
  {
    id: "workflows",
    group: "sharing",
    icon: "FlowArrow",
    requires: [],
    label: { de: "Workflows", en: "Workflows" },
    description: { de: "Abläufe automatisieren: bei Ereignissen, nach Zeitplan oder per Knopf.", en: "Automate steps: on events, on a schedule or at the press of a button." },
    content: { one: { de: "Workflow", en: "workflow" }, other: { de: "Workflows", en: "workflows" } },
  },
  {
    id: "marketplace",
    group: "sharing",
    icon: "Storefront",
    requires: [],
    label: { de: "Marketplace & Erweiterungen", en: "Marketplace & plugins" },
    description: { de: "Vorlagen aus dem Marketplace übernehmen und eigene Blocktypen einbinden.", en: "Take templates from the marketplace and add own block types." },
    content: { one: { de: "Block-Erweiterung", en: "plugin" }, other: { de: "Block-Erweiterungen", en: "plugins" } },
  },
  {
    id: "ai",
    group: "sharing",
    icon: "Sparkle",
    requires: [],
    label: { de: "KI", en: "AI" },
    description: { de: "Assistent, „KI fragen“, Zusammenfassungen und mit KI erstellen – mit den KI-Funktionen der Administration.", en: "Assistant, “Ask AI”, summaries and create with AI – with the administration’s AI features." },
  },
];

const byId = new Map<string, FeatureBlock>(FEATURE_BLOCKS.map((b) => [b.id, b]));
export const featureBlock = (id: BlockId): FeatureBlock => byId.get(id)!;
export const isBlockId = (value: unknown): value is BlockId => typeof value === "string" && byId.has(value);
export const isFixedBlock = (id: BlockId): id is FixedBlock => (ALWAYS_ON as readonly string[]).includes(id);
export const blocksOfGroup = (group: FeatureGroup) => FEATURE_BLOCKS.filter((b) => b.group === group);
const switchable = (ids: Iterable<BlockId>) => FEATURE_MODULES.filter((m) => [...ids].includes(m));

// The switchable blocks a block needs, directly and through others.
export function requirementsOf(id: BlockId): FeatureModule[] {
  const out = new Set<BlockId>();
  const visit = (b: BlockId) => {
    for (const r of byId.get(b)?.requires ?? [])
      if (!out.has(r)) {
        out.add(r);
        visit(r);
      }
  };
  visit(id);
  return switchable(out);
}
// The switchable blocks that need this one, directly and through others.
export function dependentsOf(id: BlockId): FeatureModule[] {
  return FEATURE_MODULES.filter((m) => m !== id && requirementsOf(m).includes(id as FeatureModule));
}
// A list of switched-off blocks with everything that needs them – what is
// off in the end at that level. In FEATURE_MODULES' order.
export function withDependents(off: readonly FeatureModule[]): FeatureModule[] {
  const all = new Set<FeatureModule>(off);
  for (const m of off) for (const d of dependentsOf(m)) all.add(d);
  return FEATURE_MODULES.filter((m) => all.has(m));
}
// A list of blocks to switch on with what they need.
export function withRequirements(on: readonly FeatureModule[]): FeatureModule[] {
  const all = new Set<FeatureModule>(on);
  for (const m of on) for (const r of requirementsOf(m)) all.add(r);
  return FEATURE_MODULES.filter((m) => all.has(m));
}
// Switching one block in a list of switched-off ones: off takes what needs
// it along, on brings what it needs back. `also`: the blocks that change
// with it – what the card names before switching ("Kalender-Abgleich
// geht mit").
export function switchBlock(off: readonly FeatureModule[], id: FeatureModule, on: boolean): { off: FeatureModule[]; also: FeatureModule[] } {
  if (on) {
    const back = withRequirements([id]);
    const next = FEATURE_MODULES.filter((m) => off.includes(m) && !back.includes(m));
    return { off: next, also: back.filter((m) => m !== id && off.includes(m)) };
  }
  const gone = withDependents([id]);
  return { off: withDependents([...off, id]), also: gone.filter((m) => m !== id && !off.includes(m)) };
}
