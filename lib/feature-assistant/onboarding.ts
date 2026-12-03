import type { OnboardingGoal } from "../getting-started-items";
import { QUESTIONS, normaliseAnswers, type QuestionId } from "./questions";

// Where the feature assistant (#838) shows in the introduction
// (components/onboarding.tsx):
//
//   person    "Was brauchst du?" – only in a new account's first
//             introduction (the bootstrap's `onboarding`: not onboarded
//             yet). Accounts that went through the introduction never get
//             it pushed again, also not when they open the introduction
//             once more; Settings → Funktionen → "Assistent öffnen" opens
//             it any time. Skipping it changes nothing.
//   instance  "Was braucht deine Instanz?" – for administrators, after the
//             traffic light "Instanz einrichten": in the first introduction
//             and whenever the setup is opened again (command palette);
//             Administration → Instanz → "Assistent öffnen" as well.
// Demo accounts never see the introduction; the assistant in their
// settings works like the other settings there.
export function assistantSteps(input: { firstRun: boolean; isAdmin: boolean; demo: boolean; initialStep?: string }): { person: boolean; instance: boolean } {
  return {
    person: input.firstRun && !input.demo,
    instance: input.isAdmin && !input.demo && (input.firstRun || input.initialStep === "setup"),
  };
}

// The goal of "Womit möchtest du starten?" answers the first questions
// already: "Persönlich" → personal things, "Team & Wissen" → work, as a
// team, … Only answers not given yet are filled in.
const GOAL_ANSWERS: Record<OnboardingGoal, Partial<Record<QuestionId, string[]>>> = {
  personal: { purpose: ["personal"], team: ["alone"] },
  team: { purpose: ["work"], team: ["team"] },
  projects: { purpose: ["work"], planning: ["projects"] },
  study: { purpose: ["study"] },
  other: {},
};
export function seedAnswers(
  given: Partial<Record<QuestionId, string[]>>,
  from: { goal?: OnboardingGoal | null; answers?: Partial<Record<QuestionId, string[]>> },
): Partial<Record<QuestionId, string[]>> {
  const next = { ...normaliseAnswers(from.goal ? GOAL_ANSWERS[from.goal] : {}), ...normaliseAnswers(from.answers ?? {}) };
  for (const q of QUESTIONS) if (given[q.id]?.length) next[q.id] = given[q.id];
  return next;
}
