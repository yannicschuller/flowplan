import { isOneOf } from "@/modules/shared/is-one-of";
import type { Text } from "./feature-block-graph";
import { withDependents, withRequirements } from "./feature-block-graph";
import { resolveLevels } from "./feature-levels";
import { FEATURE_MODULES, OPT_IN_MODULES, type FeatureModule } from "@/modules/instance/feature-modules";
import type { WorkspacePlace } from "@/modules/workspaces/workspace-navigation";

// What a new workspace is for (the configurator of "Arbeitsbereich
// erstellen", modules/settings/ui/workspace-wizard.tsx, step "Zweck"): each purpose
// pre-fills the later steps – which building blocks are on in the
// workspace (modules/feature-modules/workspace-modules.ts), its starter spaces, whether it
// shows as a library and which sidebar places it does without
// (modules/workspaces/workspace-navigation.ts), and its symbol and accent colour. Plain
// data: the person changes every value before creating, and "Leer" is
// exactly what a workspace created with only a name gets (one space
// "Teamspace", the blocks of OPT_IN_MODULES off, nothing else set).
//
// What the instance switched off (modulesOff, modules/feature-modules/instance-modules.ts)
// stays off whatever a purpose proposes: the workspace's own list leaves
// those blocks alone, the cards show them locked, and the preview leaves
// them out (presetDraft, shownModules).

export const PURPOSES = ["team", "project", "knowledge", "personal", "empty"] as const;
export type Purpose = (typeof PURPOSES)[number];
// The tile chosen when the configurator opens: today's default.
export const DEFAULT_PURPOSE: Purpose = "empty";
export const isPurpose = <T>(value: T): value is T & Purpose => isOneOf(PURPOSES, value);

export type WorkspacePreset = {
  id: Purpose;
  // A Phosphor icon name for the tile (modules/settings/ui/workspace-wizard.tsx).
  tile: string;
  label: Text;
  description: Text;
  // Blocks switched on (with what they need) and off (with what needs
  // them), starting from a new workspace's default.
  on: FeatureModule[];
  off: FeatureModule[];
  // The starter spaces, the first one takes the place of "Teamspace".
  spaces: Text[];
  library: boolean;
  hidden: WorkspacePlace[];
  // The workspace's symbol (modules/workspaces/workspace-icon.ts, "icon:Name:#colour")
  // and accent colour (modules/appearance/workspace-theme.ts); null: none.
  icon: string | null;
  accent: string | null;
  // Whether the step "Bereiche & Mitglieder" asks for people first (a
  // personal workspace only mentions them).
  members: boolean;
};

export const WORKSPACE_PRESETS: readonly WorkspacePreset[] = [
  {
    id: "team",
    tile: "UsersThree",
    label: { de: "Team", en: "Team" },
    description: { de: "Zusammenarbeiten mit Chat, Anrufen und Meetings", en: "Working together with chat, calls and meetings" },
    on: ["chat", "calls", "scheduling", "meetings", "comments", "calendar"],
    off: ["flashcards"],
    spaces: [
      { de: "Allgemein", en: "General" },
      { de: "Projekte", en: "Projects" },
      { de: "Besprechungen", en: "Meetings" },
    ],
    library: false,
    hidden: [],
    icon: "icon:Users:#337ea9",
    accent: "#2563eb",
    members: true,
  },
  {
    id: "project",
    tile: "Kanban",
    label: { de: "Projekt", en: "Project" },
    description: { de: "Planen mit Boards, Zeitleiste und Zeiterfassung", en: "Planning with boards, timeline and time tracking" },
    on: ["views", "dashboards", "forms", "calendar", "timetracking", "comments", "meetings"],
    off: ["flashcards", "journal", "notebooks"],
    spaces: [
      { de: "Planung", en: "Planning" },
      { de: "Umsetzung", en: "Delivery||phase" },
      { de: "Dokumentation", en: "Documentation" },
    ],
    library: false,
    hidden: ["journal", "study"],
    icon: "icon:Briefcase:#d9730d",
    accent: "#c2410c",
    members: true,
  },
  {
    id: "knowledge",
    tile: "Books",
    label: { de: "Wissensbasis", en: "Knowledge base" },
    description: { de: "Ein Handbuch zum Nachschlagen, als Bibliothek", en: "A handbook to look things up in, as a library" },
    on: ["comments", "publishing"],
    off: ["chat", "calls", "scheduling", "guestlinks", "appointments", "timetracking", "journal", "flashcards", "meetings"],
    spaces: [
      { de: "Handbuch", en: "Handbook" },
      { de: "Anleitungen", en: "How-tos" },
      { de: "Richtlinien", en: "Policies" },
    ],
    library: true,
    hidden: ["tasks", "journal"],
    icon: "icon:BookOpen:#448361",
    accent: "#0f766e",
    members: true,
  },
  {
    id: "personal",
    tile: "User",
    label: { de: "Privat", en: "Personal" },
    description: { de: "Für dich allein: Journal, Aufgaben und Notizen", en: "Just for you: journal, tasks and notes" },
    on: ["journal", "notebooks", "flashcards"],
    off: ["chat", "calls", "scheduling", "guestlinks", "appointments", "comments", "forms", "timetracking", "meetings"],
    spaces: [
      { de: "Notizen", en: "Notes" },
      { de: "Persönliches", en: "Personal" },
    ],
    library: false,
    hidden: [],
    icon: "icon:House:#9065b0",
    accent: "#7c3aed",
    members: false,
  },
  {
    id: "empty",
    tile: "Square",
    label: { de: "Leer", en: "Empty" },
    description: { de: "Wie bisher: ein Bereich, alles Weitere später", en: "As before: one space, everything else later" },
    on: [],
    off: [],
    spaces: [{ de: "Teamspace", en: "Teamspace" }],
    library: false,
    hidden: [],
    icon: null,
    accent: null,
    members: true,
  },
];

const byId = new Map(WORKSPACE_PRESETS.map((p) => [p.id, p]));
export const workspacePreset = (id: Purpose): WorkspacePreset => byId.get(id)!;

// What a new workspace has switched off before anyone changes it: the
// blocks that are off until switched on (chat, calls, meetings, guest links).
export const NEW_WORKSPACE_OFF: readonly FeatureModule[] = OPT_IN_MODULES;

// The workspace's own list of switched-off blocks for a purpose: the new
// workspace's default, the preset's blocks on (with what they need) and off
// (with what needs them). Blocks the instance switched off are left as the
// default has them – the instance's switch decides about them.
export function presetModulesOff(preset: WorkspacePreset, instanceOff: readonly FeatureModule[] = []): FeatureModule[] {
  const locked = new Set(withDependents(instanceOff));
  const on = new Set(withRequirements(preset.on).filter((m) => !locked.has(m)));
  const off = new Set(withDependents(preset.off).filter((m) => !locked.has(m)));
  return withDependents(FEATURE_MODULES.filter((m) => off.has(m) || (NEW_WORKSPACE_OFF.includes(m) && !on.has(m))));
}

// The blocks that show in the new workspace: on at the instance and in the
// workspace's list.
export function shownModules(workspaceOff: readonly FeatureModule[], instanceOff: readonly FeatureModule[] = []): FeatureModule[] {
  const { effective } = resolveLevels({ instanceOff, workspaceOff });
  return FEATURE_MODULES.filter((m) => !effective.includes(m));
}

// Everything the configurator collects, as the steps fill it.
export type WorkspaceDraft = {
  name: string;
  purpose: Purpose;
  off: FeatureModule[];
  spaces: string[];
  icon: string | null;
  accent: string | null;
  library: boolean;
  hidden: WorkspacePlace[];
  invites: { email: string; role: "editor" | "viewer" }[];
  inviteLink: { role: "editor" | "viewer" } | null;
};

type T = (de: string, en: string) => string;
// The draft a purpose proposes; the name, the people and the link stay as
// they were (`keep`).
export function presetDraft(purpose: Purpose, t: T, instanceOff: readonly FeatureModule[] = [], keep?: Pick<WorkspaceDraft, "name" | "invites" | "inviteLink">): WorkspaceDraft {
  const preset = workspacePreset(purpose);
  return {
    name: keep?.name ?? "",
    purpose,
    off: presetModulesOff(preset, instanceOff),
    spaces: preset.spaces.map((s) => t(s.de, s.en)),
    icon: preset.icon,
    accent: preset.accent,
    library: preset.library,
    hidden: [...preset.hidden],
    invites: keep?.invites ?? [],
    inviteLink: keep?.inviteLink ?? null,
  };
}

// Whether the draft still creates exactly what a workspace with only a
// name gets – then "Jetzt erstellen" sends no setup at all.
export function isPlainDraft(draft: WorkspaceDraft, t: T): boolean {
  const plain = presetDraft("empty", t);
  return (
    draft.off.length === plain.off.length &&
    draft.off.every((m) => plain.off.includes(m)) &&
    draft.spaces.length === 1 &&
    draft.spaces[0].trim() === "Teamspace" &&
    !draft.icon &&
    !draft.accent &&
    !draft.library &&
    !draft.hidden.length &&
    !draft.invites.length &&
    !draft.inviteLink
  );
}
