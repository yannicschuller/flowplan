export const ONBOARDING_GOALS = ["personal", "team", "projects", "study", "other"] as const;

export type OnboardingGoal = (typeof ONBOARDING_GOALS)[number];

export const ONBOARDING_SOURCES = ["notion", "affine", "anytype", "obsidian", "evernote", "confluence", "gdocs", "bookstack", "fresh"] as const;

export type OnboardingSource = (typeof ONBOARDING_SOURCES)[number];

// In this order in the sidebar. How each one ticks:
// - page: a new document page (command page.create)
// - task: a record in a database with a checkbox or status, or a task in
//   My tasks (row.create, capture.record, task.add)
// - invite: an invitation sent (member.invite) – owners only, who may invite
// - app: the app opened (the browser reports it: installed web app,
//   desktop or phone app) – or ticked by hand
// - search: the quick search or ⌘K opened (the browser reports it)
// - import: anything imported (ZIP, AFFiNE, Obsidian …, Markdown files) –
//   left out when it happened in the introduction already
// - shortcuts: "Lerne Flowplans Tastenkürzel" – a first flashcard rated
//   (study.review); offered with the deck of the template
//   "Flowplan-Tastenkürzel", only to people who start Flowplan for studying
//   (goal "study") and may create pages
export const CHECKLIST_ITEMS = ["page", "task", "invite", "app", "search", "import", "shortcuts"] as const;

export type ChecklistItem = (typeof CHECKLIST_ITEMS)[number];

export type ChecklistView = {
  hidden: boolean;
  goal: OnboardingGoal | null;
  source: OnboardingSource | null;
  items: { id: ChecklistItem; done: boolean }[];
  doneCount: number;
};
