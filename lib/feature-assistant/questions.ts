import type { Text } from "../feature-blocks";

// The questions of the feature assistant (#836, epic #835): six for
// everyone, two more for whoever sets up an instance. The answers' ids are
// stable – the rules (./rules.ts), the exported catalogue (./catalog.ts,
// feature-catalog.json), the onboarding (#838), the setup link (#839) and
// the website configurator (#840) refer to them.
//
//   multiple  several answers at once (purpose, writing, planning);
//   audience  "everyone" or "admin" (only when setting up an instance).

export type QuestionId = "purpose" | "team" | "writing" | "planning" | "automation" | "ai" | "signup" | "users";
export type Answer = { id: string; label: Text };
export type Question = {
  id: QuestionId;
  audience: "everyone" | "admin";
  multiple: boolean;
  label: Text;
  answers: Answer[];
};

export const QUESTIONS: readonly Question[] = [
  {
    id: "purpose",
    audience: "everyone",
    multiple: true,
    label: { de: "Wofür nutzt du Flowplan?", en: "What do you use Flowplan for?" },
    answers: [
      { id: "personal", label: { de: "Persönliches", en: "Personal things" } },
      { id: "work", label: { de: "Arbeit & Projekte", en: "Work & projects" } },
      { id: "study", label: { de: "Lernen", en: "Learning" } },
      { id: "club", label: { de: "Verein & Gemeinschaft", en: "Club & community" } },
    ],
  },
  {
    id: "team",
    audience: "everyone",
    multiple: false,
    label: { de: "Allein oder im Team?", en: "On your own or as a team?" },
    answers: [
      { id: "alone", label: { de: "Allein", en: "On my own" } },
      { id: "small", label: { de: "Mit wenigen Leuten", en: "With a few people" } },
      { id: "team", label: { de: "Mit einem Team", en: "As a team" } },
    ],
  },
  {
    id: "writing",
    audience: "everyone",
    multiple: true,
    label: { de: "Wie schreibst du?", en: "How do you write?" },
    answers: [
      { id: "typing", label: { de: "Tippen", en: "Typing" } },
      { id: "pen", label: { de: "Mit Stift", en: "With a pen" } },
      { id: "diagrams", label: { de: "Diagramme & Skizzen", en: "Diagrams & sketches" } },
      { id: "pdfs", label: { de: "PDFs lesen und anmerken", en: "Reading and marking up PDFs" } },
    ],
  },
  {
    id: "planning",
    audience: "everyone",
    multiple: true,
    label: { de: "Was planst du?", en: "What do you plan?" },
    answers: [
      { id: "little", label: { de: "Wenig", en: "Not much" } },
      { id: "tasks", label: { de: "Aufgaben", en: "Tasks" } },
      { id: "projects", label: { de: "Projekte", en: "Projects" } },
      { id: "dates", label: { de: "Termine", en: "Dates and events" } },
      { id: "hours", label: { de: "Arbeitszeit", en: "Working hours" } },
    ],
  },
  {
    id: "automation",
    audience: "everyone",
    multiple: false,
    label: { de: "Soll Flowplan Abläufe für dich erledigen?", en: "Should Flowplan run routines for you?" },
    answers: [
      { id: "none", label: { de: "Nein", en: "No" } },
      { id: "some", label: { de: "Ein paar", en: "A few" } },
      { id: "lots", label: { de: "Möglichst viele", en: "As many as possible" } },
    ],
  },
  {
    id: "ai",
    audience: "everyone",
    multiple: false,
    label: { de: "Möchtest du KI nutzen?", en: "Do you want to use AI?" },
    answers: [
      { id: "yes", label: { de: "Ja", en: "Yes" } },
      { id: "no", label: { de: "Nein", en: "No" } },
    ],
  },
  {
    id: "signup",
    audience: "admin",
    multiple: false,
    label: { de: "Wer kann sich auf deiner Instanz registrieren?", en: "Who can sign up on your instance?" },
    answers: [
      { id: "invited", label: { de: "Nur eingeladene Personen", en: "Invited people only" } },
      { id: "open", label: { de: "Jeder", en: "Anyone" } },
    ],
  },
  {
    id: "users",
    audience: "admin",
    multiple: false,
    label: { de: "Wie viele Personen werden sie ungefähr nutzen?", en: "Roughly how many people will use it?" },
    answers: [
      { id: "few", label: { de: "Bis 10", en: "Up to 10" } },
      { id: "some", label: { de: "Bis 100", en: "Up to 100" } },
      { id: "many", label: { de: "Mehr als 100", en: "More than 100" } },
    ],
  },
];

const byId = new Map(QUESTIONS.map((q) => [q.id, q]));
export const question = (id: QuestionId): Question => byId.get(id)!;
export const answerOf = (id: QuestionId, answer: string): Answer | undefined => byId.get(id)?.answers.find((a) => a.id === answer);
export const QUESTION_IDS = QUESTIONS.map((q) => q.id);

// The answers given: one id per question, several for the multiple ones.
// Unknown questions and answers are dropped (a link or an older client).
export type Answers = Partial<Record<QuestionId, string | string[]>>;
export function normaliseAnswers(input: unknown): Partial<Record<QuestionId, string[]>> {
  const out: Partial<Record<QuestionId, string[]>> = {};
  if (!input || typeof input !== "object") return out;
  for (const q of QUESTIONS) {
    const raw = (input as Record<string, unknown>)[q.id];
    const list = (Array.isArray(raw) ? raw : [raw]).filter((a): a is string => typeof a === "string" && !!answerOf(q.id, a));
    const unique = [...new Set(list)];
    if (unique.length) out[q.id] = q.multiple ? unique : unique.slice(0, 1);
  }
  return out;
}
