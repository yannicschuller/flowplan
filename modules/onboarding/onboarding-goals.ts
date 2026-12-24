// What the introduction proposes to start with, by what the person uses
// Flowplan for (modules/onboarding/ui/onboarding.tsx, step "Wofür nutzt du
// Flowplan vor allem?"). A starter is either a plain page kind (with the database
// kind of an empty database) or a template of the catalog
// (modules/templates/template-catalog.ts) – page.create with `starterTemplate`.
// Client-safe: plain data only (the names are worded in the component).
import type { FeatureModule } from "@/modules/instance/feature-modules";
import type { OnboardingGoal } from "@/modules/settings-kit/getting-started-items";

export type StarterSpec = {
  kind: "document" | "database" | "journal" | "whiteboard";
  databaseKind?: "tasks" | "documents";
  // A key of modules/templates/template-catalog.ts; its kind must match `kind`.
  template?: string;
};

const starterSpecs = {
  tasks: { kind: "database", databaseKind: "tasks" },
  notes: { kind: "database", databaseKind: "documents" },
  journal: { kind: "journal" },
  whiteboard: { kind: "whiteboard" },
  todo: { kind: "database", template: "tasks" },
  habits: { kind: "database", template: "habits" },
  reading: { kind: "database", template: "reading" },
  wiki: { kind: "document", template: "wiki" },
  meetingLog: { kind: "database", template: "meetingLog" },
  decisions: { kind: "database", template: "decisions" },
  project: { kind: "database", template: "project" },
  sprint: { kind: "database", template: "sprint" },
  roadmap: { kind: "database", template: "roadmap" },
  brief: { kind: "document", template: "brief" },
} satisfies Record<string, StarterSpec>;

export type StarterId = keyof typeof starterSpecs;
type StarterCatalog = { [Id in StarterId]: StarterSpec };
export const STARTERS: StarterCatalog = starterSpecs;

// Without an answer (or "Etwas anderes") the four of before.
export const DEFAULT_STARTERS: StarterId[] = ["tasks", "notes", "journal", "whiteboard"];
export const GOAL_STARTERS = {
  personal: ["todo", "journal", "habits", "reading"],
  team: ["wiki", "meetingLog", "decisions", "project"],
  projects: ["project", "sprint", "roadmap", "brief"],
  study: ["notes", "reading", "journal", "whiteboard"],
  other: DEFAULT_STARTERS,
} satisfies Record<OnboardingGoal, StarterId[]>;

export const startersFor = (goal: OnboardingGoal | null): StarterId[] => GOAL_STARTERS[goal ?? "other"];

// The body of page.create for a starter (title left out for templates: the
// server names the page after the template in the content language).
export function starterCommand(id: StarterId, spaceId: string, title: string) {
  const spec = STARTERS[id];
  return {
    action: "page.create",
    spaceId,
    kind: spec.kind,
    ...(!!spec.databaseKind && { databaseKind: spec.databaseKind }),
    ...(spec.template ? { starterTemplate: spec.template } : { title }),
  };
}

// The building blocks the purpose adds to the calm start of a new account
// (CALM_START_HIDDEN in modules/instance/feature-modules.ts, all of them from there): few,
// and only what most people with that answer use in the first weeks.
const goalModules = {
  personal: [],
  team: ["meetings", "forms"],
  projects: ["dashboards", "forms", "timetracking"],
  study: ["notebooks", "pdf", "flashcards"],
  other: [],
} satisfies Record<OnboardingGoal, FeatureModule[]>;
type GoalModules = { [Goal in OnboardingGoal]: FeatureModule[] };
export const GOAL_MODULES: GoalModules = goalModules;
