import { FEATURE_MODULES, type FeatureModule } from "./feature-modules";

// The building blocks' ids, groups, names and what each needs (#836): the
// part of lib/feature-blocks.ts that every page loads – the switches'
// dependencies (lib/feature-levels.ts, lib/feature-modules-client.ts) and
// the hint on a hidden block (components/hidden-feature-hint.tsx). The
// cards' pictures, sentences and counts (icon, description, content) stay
// in lib/feature-blocks.ts, which re-exports everything here; edit a block
// in both places.

export type Text = { de: string; en: string };
export const FEATURE_GROUPS = ["writing", "organising", "planning", "learning", "sharing"] as const;
export type FeatureGroup = (typeof FEATURE_GROUPS)[number];
export const ALWAYS_ON = ["documents", "databases", "tasks"] as const;
export type FixedBlock = (typeof ALWAYS_ON)[number];
export type BlockId = FeatureModule | FixedBlock;

export type BlockCore = {
  id: BlockId;
  group: FeatureGroup;
  fixed?: true;
  requires: BlockId[];
  label: Text;
};

export const BLOCK_CORE: readonly BlockCore[] = [
  // ---- Writing
  {
    id: "documents",
    group: "writing",
    fixed: true,
    requires: [],
    label: { de: "Dokumente", en: "Documents" },
  },
  {
    id: "notebooks",
    group: "writing",
    requires: [],
    label: { de: "Notizbücher & Handschrift", en: "Notebooks & handwriting" },
  },
  {
    id: "pdf",
    group: "writing",
    requires: [],
    label: { de: "PDF-Anmerkungen", en: "PDF annotation" },
  },
  {
    id: "whiteboards",
    group: "writing",
    requires: [],
    label: { de: "Whiteboards", en: "Whiteboards" },
  },
  {
    id: "drawio",
    group: "writing",
    requires: [],
    label: { de: "draw.io-Diagramme", en: "draw.io diagrams" },
  },
  // ---- Organising
  {
    id: "databases",
    group: "organising",
    fixed: true,
    requires: [],
    label: { de: "Datenbanken", en: "Databases" },
  },
  {
    id: "views",
    group: "organising",
    requires: ["databases"],
    label: { de: "Weitere Ansichten", en: "More views" },
  },
  {
    id: "forms",
    group: "organising",
    requires: ["databases"],
    label: { de: "Formulare & Umfragen", en: "Forms & surveys" },
  },
  {
    id: "dashboards",
    group: "organising",
    requires: ["databases"],
    label: { de: "Dashboards", en: "Dashboards" },
  },
  {
    id: "folders",
    group: "organising",
    requires: [],
    label: { de: "Ordner", en: "Folders" },
  },
  {
    id: "journal",
    group: "organising",
    requires: [],
    label: { de: "Journal", en: "Journal" },
  },
  // ---- Planning & team
  {
    id: "tasks",
    group: "planning",
    fixed: true,
    requires: [],
    label: { de: "Aufgaben & Erinnerungen", en: "Tasks & reminders" },
  },
  {
    id: "meetings",
    group: "planning",
    requires: [],
    label: { de: "Besprechungen & Transkription", en: "Meetings & transcription" },
  },
  {
    id: "comments",
    group: "planning",
    requires: [],
    label: { de: "Kommentare", en: "Comments" },
  },
  {
    id: "calendar",
    group: "planning",
    requires: ["views"],
    label: { de: "Kalender-Abgleich", en: "Calendar sync" },
  },
  {
    id: "timetracking",
    group: "planning",
    requires: ["databases"],
    label: { de: "Zeiterfassung", en: "Time tracking" },
  },
  // Chat (#951): off until a workspace's owners switch it on
  // (OPT_IN_MODULES, lib/feature-modules.ts).
  {
    id: "chat",
    group: "planning",
    requires: [],
    label: { de: "Chat", en: "Chat" },
  },
  // Calls (#952): off until a workspace's owners switch them on
  // (OPT_IN_MODULES, lib/feature-modules.ts).
  {
    id: "calls",
    group: "planning",
    requires: [],
    label: { de: "Anrufe", en: "Calls" },
  },
  // Scheduled meetings (#953): off until a workspace's owners switch them
  // on (OPT_IN_MODULES). The call of a meeting needs "calls"; without it a
  // meeting is an invitation with its minutes page.
  {
    id: "scheduling",
    group: "planning",
    requires: [],
    label: { de: "Meetings planen", en: "Scheduled meetings" },
  },
  // Guest links into a meeting's call (#953) or a running call (#974),
  // off until switched on.
  {
    id: "guestlinks",
    group: "planning",
    requires: ["scheduling", "calls"],
    label: { de: "Gastlinks", en: "Guest links" },
  },
  // Public booking pages (#1655, lib/appointments/), off until switched on:
  // a booking becomes a scheduled meeting.
  {
    id: "appointments",
    group: "planning",
    requires: ["scheduling"],
    label: { de: "Terminbuchung", en: "Appointments" },
  },
  {
    id: "mail",
    group: "planning",
    requires: [],
    label: { de: "E-Mail", en: "Email" },
  },
  // ---- Learning
  {
    id: "flashcards",
    group: "learning",
    requires: ["databases"],
    label: { de: "Lernkarten", en: "Flashcards" },
  },
  // ---- Sharing & extending
  {
    id: "publishing",
    group: "sharing",
    requires: [],
    label: { de: "Veröffentlichen & öffentliche Links", en: "Publishing & public links" },
  },
  {
    id: "workflows",
    group: "sharing",
    requires: [],
    label: { de: "Workflows", en: "Workflows" },
  },
  {
    id: "marketplace",
    group: "sharing",
    requires: [],
    label: { de: "Marketplace & Erweiterungen", en: "Marketplace & plugins" },
  },
  {
    id: "ai",
    group: "sharing",
    requires: [],
    label: { de: "KI", en: "AI" },
  },
];

const byId = new Map<string, BlockCore>(BLOCK_CORE.map((b) => [b.id, b]));
export const blockCore = (id: BlockId): BlockCore => byId.get(id)!;
export const isBlockId = (value: unknown): value is BlockId => typeof value === "string" && byId.has(value);
export const isFixedBlock = (id: BlockId): id is FixedBlock => (ALWAYS_ON as readonly string[]).includes(id);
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
// A block's card in the settings, for a link straight to its switch.
export const featureAnchor = (id: BlockId) => `feature-${id}`;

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
