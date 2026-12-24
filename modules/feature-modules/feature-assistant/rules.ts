import { catalogValues } from "../feature-block-texts";
import { ALWAYS_ON, FEATURE_BLOCKS, featureBlock, requirementsOf, withDependents, type BlockId, type Text } from "../feature-blocks";
import { FEATURE_MODULES, type FeatureModule } from "@/modules/instance/feature-modules";
import { answerOf, normaliseAnswers, type QuestionId } from "./questions";

// The rules of the feature assistant (#836): from the answers to
// ./questions.ts to a proposed set of building blocks, with a reason for
// every block ("Weil du „Lernen“ gewählt hast: Lernkarten an"). Pure – no
// React, no database – and exported as data in the catalogue
// (./catalog.ts), so the website configurator and Frag Flo propose exactly
// what the app proposes.
//
// How a proposal is made:
//   1. every rule whose answer was given turns its blocks on (`on`) or
//      suggests them off (`off`); a block one answer turns on stays on even
//      when another suggests it off – except `force` (a plain "no" to AI,
//      chat with another tool, never calls, no guests);
//   2. what the blocks turned on need comes along (withRequirements), with
//      "needed by" as the reason; a forced-off block takes the blocks that
//      need it along (withDependents);
//   3. every other switchable block is off ("not needed for now – you can
//      switch it on any time"); documents, databases and tasks are always on.
// No answer at all proposes everything on: the assistant never hides what
// nobody asked about.
//
// The admin questions also propose instance settings (`settings`): open
// sign-up limits who can publish (#819, modules/publishing/public-sharing.ts).

export type Rule = {
  question: QuestionId;
  answer: string;
  on?: FeatureModule[];
  off?: FeatureModule[];
  // Off even when another answer turned it on.
  force?: true;
};

export const RULES: readonly Rule[] = [
  { question: "purpose", answer: "personal", on: ["journal", "whiteboards", "folders"] },
  { question: "purpose", answer: "work", on: ["views", "dashboards", "forms", "meetings", "folders"] },
  { question: "purpose", answer: "study", on: ["flashcards", "notebooks", "pdf", "folders"] },
  { question: "purpose", answer: "club", on: ["forms", "calendar", "publishing", "folders"] },
  { question: "team", answer: "alone", off: ["comments", "meetings", "chat", "calls", "scheduling", "guestlinks", "appointments"] },
  { question: "team", answer: "small", on: ["comments", "meetings", "scheduling", "folders"] },
  { question: "team", answer: "team", on: ["comments", "meetings", "views", "calendar", "chat", "calls", "scheduling", "guestlinks", "folders"] },
  // How a team keeps in touch: an answer that rules a block out is forced,
  // or "Mit einem Team" would keep it on whatever was said.
  { question: "talk", answer: "flowplan", on: ["chat"] },
  { question: "talk", answer: "other", off: ["chat"], force: true },
  { question: "talk", answer: "none", off: ["chat"], force: true },
  { question: "video", answer: "often", on: ["calls", "scheduling"] },
  { question: "video", answer: "sometimes", on: ["calls"] },
  { question: "video", answer: "never", off: ["calls"], force: true },
  { question: "guests", answer: "yes", on: ["guestlinks"] },
  { question: "guests", answer: "no", off: ["guestlinks", "appointments"], force: true },
  { question: "writing", answer: "pen", on: ["notebooks", "pdf"] },
  { question: "writing", answer: "diagrams", on: ["whiteboards", "drawio"] },
  { question: "writing", answer: "pdfs", on: ["pdf", "folders"] },
  { question: "planning", answer: "tasks", on: ["views"] },
  { question: "planning", answer: "projects", on: ["views", "dashboards"] },
  { question: "planning", answer: "dates", on: ["calendar"] },
  { question: "planning", answer: "hours", on: ["timetracking"] },
  // The mail client (docs/specs/mail.md): a plain "no" is forced.
  { question: "mail", answer: "yes", on: ["mail"] },
  { question: "mail", answer: "no", off: ["mail"], force: true },
  { question: "automation", answer: "none", off: ["workflows"] },
  { question: "automation", answer: "some", on: ["workflows"] },
  { question: "automation", answer: "lots", on: ["workflows", "marketplace"] },
  { question: "ai", answer: "yes", on: ["ai"] },
  { question: "ai", answer: "no", off: ["ai"], force: true },
];

// Instance settings an admin answer proposes (modules/instance/instance-settings.ts).
export type SettingRule = { question: QuestionId; answer: string; settings: Record<string, number | boolean> };
export const SETTING_RULES: readonly SettingRule[] = [
  { question: "signup", answer: "open", settings: { allowSignup: true, publicMinAgeDays: 7, publicDailyLimit: 20 } },
  { question: "signup", answer: "invited", settings: { allowSignup: false } },
  { question: "users", answer: "many", settings: { publicDailyLimit: 10 } },
];

export type Reason =
  | { kind: "fixed" }
  | { kind: "all" }
  | { kind: "chosen"; question: QuestionId; answer: string; on: boolean }
  | { kind: "needed"; by: BlockId }
  | { kind: "unused" };

export type Proposal = {
  // Switched on and off; together every switchable block once.
  on: BlockId[];
  off: FeatureModule[];
  reasons: Record<BlockId, Reason[]>;
  settings: { key: string; value: number | boolean; question: QuestionId; answer: string }[];
};

export function proposeFeatures(input: Parameters<typeof normaliseAnswers>[0]): Proposal {
  const answers = normaliseAnswers(input);
  const given = RULES.filter((r) => answers[r.question]?.includes(r.answer));
  const reasons = catalogValues(FEATURE_BLOCKS.map((b) => b.id), (): Reason[] => []);
  for (const id of ALWAYS_ON) reasons[id].push({ kind: "fixed" });
  const settings = SETTING_RULES.filter((r) => answers[r.question]?.includes(r.answer)).flatMap((r) =>
    Object.entries(r.settings).map(([key, value]) => ({ key, value, question: r.question, answer: r.answer })),
  );
  // Later answers win for a setting both name (the stricter limit last).
  const lastSetting = [...new Map(settings.map((s) => [s.key, s])).values()];
  const everyoneAnswered = Object.keys(answers).some((q) => !["signup", "users"].includes(q));
  if (!everyoneAnswered) {
    for (const m of FEATURE_MODULES) reasons[m].push({ kind: "all" });
    return { on: FEATURE_BLOCKS.map((b) => b.id), off: [], reasons, settings: lastSetting };
  }

  const on = new Set<FeatureModule>();
  for (const rule of given)
    for (const m of rule.on ?? []) {
      on.add(m);
      reasons[m].push({ kind: "chosen", question: rule.question, answer: rule.answer, on: true });
    }
  // What the chosen blocks need comes along.
  const chosen = new Set(on);
  for (const m of chosen)
    for (const need of requirementsOf(m)) {
      on.add(need);
      if (!chosen.has(need)) reasons[need].push({ kind: "needed", by: m });
    }
  const forced = withDependents(given.filter((r) => r.force).flatMap((r) => r.off ?? []));
  for (const rule of given)
    for (const m of rule.off ?? [])
      if (rule.force || !on.has(m)) reasons[m].push({ kind: "chosen", question: rule.question, answer: rule.answer, on: false });
  for (const m of forced) on.delete(m);
  const off = FEATURE_MODULES.filter((m) => !on.has(m));
  for (const m of off) if (!reasons[m].length) reasons[m].push({ kind: "unused" });
  return { on: [...ALWAYS_ON, ...FEATURE_MODULES.filter((m) => on.has(m))], off, reasons, settings: lastSetting };
}

// The reasons as sentences, with {0}, {1} for the names (the same keys as
// in locales/, so the catalogue carries every language). "Weil du
// „Lernen“ gewählt hast: Lernkarten an".
//   fixed, all, unused  {0} the block
//   chosenOn, chosenOff {0} the answer, {1} the block
//   needed              {0} the block, {1} the block that needs it
export const REASON_TEXTS = {
  fixed: { de: "{0}: immer an", en: "{0}: always on" },
  all: { de: "Keine Antwort dazu – {0} bleibt an", en: "No answer about it – {0} stays on" },
  chosenOn: { de: "Weil du „{0}“ gewählt hast: {1} an", en: "Because you chose “{0}”: {1} on" },
  chosenOff: { de: "Weil du „{0}“ gewählt hast: {1} aus", en: "Because you chose “{0}”: {1} off" },
  needed: { de: "{0} an, weil {1} es braucht", en: "{0} on, because {1} needs it" },
  unused: { de: "{0}: vorerst aus – jederzeit einschaltbar", en: "{0}: off for now – you can switch it on any time" },
} satisfies Record<string, Text>;

// A reason in the caller's language (t from modules/i18n/ui/i18n or modules/i18n/i18n's tr).
type T = (de: string, en: string) => string;
const fill = (template: string, ...values: string[]) => template.replace(/\{(\d)\}/g, (_, i: string) => values[Number(i)] ?? "");
export function reasonText(t: T, id: BlockId, reason: Reason): string {
  const say = (x: Text, ...values: string[]) => fill(t(x.de, x.en), ...values);
  const label = (b: BlockId) => t(featureBlock(b).label.de, featureBlock(b).label.en);
  switch (reason.kind) {
    case "fixed":
    case "all":
    case "unused":
      return say(REASON_TEXTS[reason.kind], label(id));
    case "chosen": {
      const answer = answerOf(reason.question, reason.answer);
      return say(reason.on ? REASON_TEXTS.chosenOn : REASON_TEXTS.chosenOff, answer ? t(answer.label.de, answer.label.en) : reason.answer, label(id));
    }
    case "needed":
      return say(REASON_TEXTS.needed, label(id), label(reason.by));
  }
}

