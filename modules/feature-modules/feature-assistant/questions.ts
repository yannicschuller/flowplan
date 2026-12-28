import { z } from "zod/mini";
import type { Text } from "../feature-blocks";

// The questions of the feature assistant (#836, epic #835): ten for
// everyone – three of them (chat, calls, guests) only for a team –, two
// more for whoever sets up an instance. The answers' ids are
// stable – the rules (./rules.ts), the exported catalogue (./catalog.ts,
// feature-catalog.json), the onboarding (#838), the setup link (#839) and
// the website configurator (#840) refer to them.
//
//   multiple  several answers at once (purpose, writing, planning);
//   audience  "everyone" or "admin" (only when setting up an instance);
//   skipIf    not asked when one of these answers was given (the questions
//             about how a team keeps in touch, for "Allein"), and its
//             answer does not count then (normaliseAnswers drops it).

export type QuestionId = "purpose" | "team" | "talk" | "video" | "guests" | "writing" | "planning" | "mail" | "automation" | "ai" | "signup" | "users";
export type Answer = { id: string; label: Text };
export type Question = {
  id: QuestionId;
  audience: "everyone" | "admin";
  multiple: boolean;
  label: Text;
  answers: Answer[];
  skipIf?: { question: QuestionId; answers: string[] };
};

// The questions about chat, calls and guests make sense for a team only.
const SKIP_ALONE = { question: "team", answers: ["alone"] } satisfies Question["skipIf"];

export const QUESTIONS: readonly Question[] = [
  {
    id: "purpose",
    audience: "everyone",
    multiple: true,
    label: { de: "Wofür nutzt du K-Note?", en: "What do you use K-Note for?" },
    answers: [
      { id: "personal", label: { de: "Persönliches", en: "Personal things" } },
      { id: "work", label: { de: "Arbeit & Projekte", en: "Work & projects" } },
      { id: "study", label: { de: "Lernen", en: "Learning||topic" } },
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
    id: "talk",
    audience: "everyone",
    multiple: false,
    label: { de: "Wie sprecht ihr euch im Team ab?", en: "How does your team keep in touch?" },
    answers: [
      { id: "flowplan", label: { de: "Im Chat von K-Note", en: "In K-Note's chat" } },
      { id: "other", label: { de: "Mit einem anderen Tool wie Slack oder Teams", en: "With another tool such as Slack or Teams" } },
      { id: "none", label: { de: "Gar nicht – kein Chat nötig", en: "Not at all – no chat needed" } },
    ],
    skipIf: SKIP_ALONE,
  },
  {
    id: "video",
    audience: "everyone",
    multiple: false,
    label: { de: "Telefoniert oder trefft ihr euch per Video?", en: "Do you talk on calls or meet by video?" },
    answers: [
      { id: "often", label: { de: "Oft", en: "Often" } },
      { id: "sometimes", label: { de: "Manchmal", en: "Sometimes" } },
      { id: "never", label: { de: "Nie", en: "Never" } },
    ],
    skipIf: SKIP_ALONE,
  },
  {
    id: "guests",
    audience: "everyone",
    multiple: false,
    label: { de: "Ladet ihr Externe zu Terminen ein?", en: "Do you invite people from outside to meetings?" },
    answers: [
      { id: "yes", label: { de: "Ja", en: "Yes" } },
      { id: "no", label: { de: "Nein", en: "No" } },
    ],
    skipIf: SKIP_ALONE,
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
    id: "mail",
    audience: "everyone",
    multiple: false,
    label: { de: "Möchtest du deine E-Mails in K-Note lesen?", en: "Do you want to read your email in K-Note?" },
    answers: [
      { id: "yes", label: { de: "Ja, meine Postfächer hier", en: "Yes, my mailboxes here" } },
      { id: "no", label: { de: "Nein", en: "No" } },
    ],
  },
  {
    id: "automation",
    audience: "everyone",
    multiple: false,
    label: { de: "Soll K-Note Abläufe für dich erledigen?", en: "Should K-Note run routines for you?" },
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

// Whether a question is skipped with these answers (its `skipIf`).
export const isSkipped = (q: Pick<Question, "skipIf">, answers: Partial<Record<QuestionId, readonly string[]>>): boolean =>
  !!q.skipIf && (answers[q.skipIf.question] ?? []).some((a) => q.skipIf!.answers.includes(a));
// The questions asked with these answers: the skipped ones left out.
export const askedQuestions = <Q extends Question>(questions: readonly Q[], answers: Partial<Record<QuestionId, readonly string[]>>): Q[] =>
  questions.filter((q) => !isSkipped(q, answers));

// The answers given: one id per question, several for the multiple ones.
// Unknown questions and answers are dropped (a link or an older client), as
// are the answers to skipped questions.
export type Answers = Partial<Record<QuestionId, string | string[]>>;
const answerFields = z.custom<object>((value) => z.util.isObject(value) || Array.isArray(value));
export function normaliseAnswers(input: Parameters<typeof answerFields.safeParse>[0]) {
  const out: Partial<Record<QuestionId, string[]>> = {};
  const fields = answerFields.safeParse(input);
  if (!fields.success) return out;
  for (const q of QUESTIONS) {
    const raw: unknown = Object(fields.data)[q.id];
    const list = (Array.isArray(raw) ? raw : [raw]).filter((a): a is string => q.answers.some((answer) => answer.id === a));
    const unique = [...new Set(list)];
    if (unique.length) out[q.id] = q.multiple ? unique : unique.slice(0, 1);
  }
  for (const q of QUESTIONS) if (isSkipped(q, out)) delete out[q.id];
  return out;
}
