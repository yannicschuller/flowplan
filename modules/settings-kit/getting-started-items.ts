// The checklist "Erste Schritte" after the introduction
// (modules/onboarding/ui/getting-started.tsx, modules/onboarding/getting-started.ts): which items a
// person sees and in which order. Client-safe: plain data and one pure
// function, so the server and the tests agree on the list.

// What the person said they use Flowplan for (step "Wofür nutzt
// du Flowplan vor allem?", modules/onboarding/onboarding-goals.ts) and where they come from (step
// "Woher kommst du?", modules/import-export/migration-sources.ts).
import { type OnboardingGoal, type OnboardingSource, CHECKLIST_ITEMS, type ChecklistItem, type ChecklistView } from "@/modules/shared/getting-started-items-types";
export { ONBOARDING_GOALS, type OnboardingGoal, ONBOARDING_SOURCES, type OnboardingSource, CHECKLIST_ITEMS, type ChecklistItem, type ChecklistView } from "@/modules/shared/getting-started-items-types";

// Items the server sees happen; the others are reported by the browser or
// ticked by hand (every item can be ticked by hand).
export const AUTOMATIC_ITEMS: readonly ChecklistItem[] = ["page", "task", "invite", "import", "shortcuts"];

export type ChecklistState = {
  startedAt: number;
  hiddenAt: number | null;
  goal: OnboardingGoal | null;
  source: OnboardingSource | null;
  done: Partial<Record<ChecklistItem, number>>;
};

export function checklistView(state: ChecklistState, who: { owner: boolean; guest: boolean; canWrite: boolean }): ChecklistView {
  const items = CHECKLIST_ITEMS.filter((item) => {
    if (item === "invite") return who.owner && !who.guest;
    if (item === "page" || item === "task") return who.canWrite;
    // Imported in the introduction already: nothing left to do here.
    if (item === "import") return who.canWrite && !(state.done.import !== undefined && state.done.import <= state.startedAt);
    if (item === "shortcuts") return who.canWrite && state.goal === "study";
    return true;
  }).map((id) => ({ id, done: state.done[id] !== undefined }));
  return {
    hidden: state.hiddenAt !== null,
    goal: state.goal,
    source: state.source,
    items,
    doneCount: items.filter((i) => i.done).length,
  };
}
