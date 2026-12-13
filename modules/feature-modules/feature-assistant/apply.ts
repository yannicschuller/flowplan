import { catalogValues } from "../feature-block-texts";
import { isOneOf } from "@/modules/shared/is-one-of";
import { FEATURE_BLOCKS, withDependents, withRequirements } from "../feature-blocks";
import { FEATURE_MODULES, type FeatureModule } from "@/modules/instance/feature-modules";
import { resolveLevels } from "../feature-levels";
import { normaliseAnswers, type QuestionId } from "./questions";
import { proposeFeatures, type Proposal, type Reason } from "./rules";
// Types only: ./setup-link.ts itself (it brings zod) loads on demand.
import type { SetupConfig } from "./setup-link";

// Applying what the feature assistant proposes (#838): the onboarding step
// "Was brauchst du?", Settings → Funktionen → "Assistent öffnen" and the
// administration's step (modules/feature-modules/ui/feature-assistant.tsx). Pure – the
// browser computes, the existing commands store (profile.modules for a
// person, admin.settings for the instance), and tests check the rules:
//
//   person     only the person's own list (users.modules) changes – hidden,
//              never switched off for anyone else. Blocks the instance or
//              the workspace switched off are left as they were: the person
//              can neither switch them on nor does their own choice for
//              them change.
//   instance   "Für alle abschalten": the list becomes the instance's
//              modulesOff (off on the server too); "Nur für neue Konten
//              ausblenden": it becomes modulesDefault, where blocks switched
//              off for the instance keep their value.
// At every level a block off takes the blocks that need it along
// (withDependents), as the cards do.
//
// The admin answers' protective settings (rules.ts SETTING_RULES) are a
// checklist: only what the administrator ticks is sent, and a limit is
// only proposed when it is stricter than the current one.

export type AssistantMode = "person" | "instance";
export type InstanceTarget = "default" | "off";
export const TOTAL_BLOCKS = FEATURE_BLOCKS.length;

// The cards' start: the proposal's switched-off blocks (with what needs
// them – already so in proposeFeatures, kept for proposals from elsewhere).
export const proposalOff = (proposal: Pick<Proposal, "off">): FeatureModule[] => withDependents(proposal.off);

// The AI's proposal (modules/ai/feature-suggest.ts), checked: switchable ids
// only, each once.
export type AiBlock = { id: FeatureModule; on: boolean; reason: string };

// The AI's blocks over the questionnaire's proposal (or "everything on"):
// what it switches on comes with what it needs, even when it also named
// that off; blocks it does not name keep the base's value. Returns the
// switched-off list.
export function mergeAiBlocks(baseOff: readonly FeatureModule[], blocks: readonly AiBlock[]): FeatureModule[] {
  const named = new Map(blocks.map((b) => [b.id, b.on]));
  const needed = new Set(withRequirements(blocks.filter((b) => b.on).map((b) => b.id)));
  const off = FEATURE_MODULES.filter((m) => !needed.has(m) && (named.has(m) ? named.get(m) === false : baseOff.includes(m)));
  return withDependents(off);
}

// The blocks a level above switched off for this person: their switches
// are locked, their stored value stays.
export function lockedForPerson(levels: { instanceOff?: readonly FeatureModule[]; workspaceOff?: readonly FeatureModule[] }): FeatureModule[] {
  return resolveLevels({ instanceOff: levels.instanceOff, workspaceOff: levels.workspaceOff }).effective;
}

// A person's new list (profile.modules): `chosenOff` from the cards for
// every block they may switch, the old value for the locked ones.
// `newlyHidden`: hidden now and not before – what the warning about
// existing content looks at; `shown`: back on.
export function personChange(input: {
  chosenOff: readonly FeatureModule[];
  hidden: readonly FeatureModule[];
  instanceOff?: readonly FeatureModule[];
  workspaceOff?: readonly FeatureModule[];
}) {
  const locked = new Set(lockedForPerson(input));
  const chosen = withDependents(input.chosenOff);
  const hidden = FEATURE_MODULES.filter((m) => (locked.has(m) ? input.hidden.includes(m) : chosen.includes(m)));
  return {
    hidden,
    newlyHidden: hidden.filter((m) => !input.hidden.includes(m) && !locked.has(m)),
    shown: input.hidden.filter((m) => !hidden.includes(m)),
  };
}

// The instance's new setting: modulesOff ("off") or modulesDefault
// ("default"); the other one is not part of the change.
export function instanceChange(input: {
  chosenOff: readonly FeatureModule[];
  target: InstanceTarget;
  modulesOff: readonly FeatureModule[];
  modulesDefault: readonly FeatureModule[];
}): { modulesOff: FeatureModule[] } | { modulesDefault: FeatureModule[] } {
  const chosen = withDependents(input.chosenOff);
  if (input.target === "off") return { modulesOff: chosen };
  const locked = new Set(withDependents(input.modulesOff));
  return { modulesDefault: FEATURE_MODULES.filter((m) => (locked.has(m) ? input.modulesDefault.includes(m) : chosen.includes(m))) };
}
// The blocks newly switched off by an instance change (for the warning).
export function instanceNewlyOff(input: { chosenOff: readonly FeatureModule[]; target: InstanceTarget; modulesOff: readonly FeatureModule[]; modulesDefault: readonly FeatureModule[] }): FeatureModule[] {
  const change = instanceChange(input);
  if ("modulesOff" in change) {
    const before = withDependents(input.modulesOff);
    return change.modulesOff.filter((m) => !before.includes(m));
  }
  return change.modulesDefault.filter((m) => !input.modulesDefault.includes(m));
}

// "6 von 20 Funktionen für dich": every block, the fixed ones included,
// minus what is off at any level that applies.
export function onCount(levels: { instanceOff?: readonly FeatureModule[]; workspaceOff?: readonly FeatureModule[]; hidden?: readonly FeatureModule[] }): number {
  return TOTAL_BLOCKS - resolveLevels(levels).effective.length;
}

// ---- Protective settings of the admin answers

export const PROTECTIVE_KEYS = ["allowSignup", "publicMinAgeDays", "publicDailyLimit"] as const;
export type ProtectiveKey = (typeof PROTECTIVE_KEYS)[number];
// question/answer: the admin answer that proposed it – none for a setting
// from a setup link (#839).
export type ProtectiveItem = { key: ProtectiveKey; value: number | boolean; current: number | boolean; question?: QuestionId; answer?: string };
export type ProposedSetting = { key: string; value: number | boolean; question?: QuestionId; answer?: string };

// Whether a proposed value tightens the current one: a minimum age counts
// when longer, a daily limit when lower (0 means none, so any limit is
// lower). Sign-up follows the answer either way.
function worthProposing(key: ProtectiveKey, value: number | boolean, current: number | boolean): boolean {
  if (value === current) return false;
  if (key === "allowSignup") return true;
  const next = Number(value),
    now = Number(current);
  if (key === "publicMinAgeDays") return next > now;
  return next > 0 && (now === 0 || next < now);
}

type CurrentSettings = { allowSignup?: unknown; publicMinAgeDays?: unknown; publicDailyLimit?: unknown };
function isSettingValue(value: CurrentSettings[ProtectiveKey]): value is number | boolean {
  return value === true || value === false || Number.isFinite(value) || Number.isNaN(value) || value === Infinity || value === -Infinity;
}

// The checklist the administrator confirms: one line per setting the
// answers propose and that would change something.
export function protectiveChecklist(proposed: readonly ProposedSetting[], current: CurrentSettings): ProtectiveItem[] {
  const items: ProtectiveItem[] = [];
  for (const s of proposed) {
    if (!isOneOf(PROTECTIVE_KEYS, s.key)) continue;
    const key = s.key;
    const now = current[key];
    const currentValue = isSettingValue(now) ? now : key === "allowSignup" ? false : 0;
    if (!worthProposing(key, s.value, currentValue)) continue;
    items.push({ key, value: s.value, current: currentValue, question: s.question, answer: s.answer });
  }
  return items;
}
// What goes to admin.settings: only the ticked lines.
export function confirmedSettings(items: readonly ProtectiveItem[], confirmed: Iterable<string>): Partial<Record<ProtectiveKey, number | boolean>> {
  const ticked = new Set(confirmed);
  return Object.fromEntries(items.filter((i) => ticked.has(i.key)).map((i) => [i.key, i.value]));
}

// ---- Setup links (#839, ./setup-link.ts)

// What a link's proposal starts with in the administrator's assistant: its
// blocks off (with what needs them), "Wie übernehmen?" from its level, the
// protective settings as checklist lines (unticked – nothing is sent
// before the administrator ticks them) and the reasons per card: the
// reason from the link's answers where they agree with the link, else
// "link" (the card says "Im Link ausgeschaltet" / "… eingeschaltet").
export type LinkReason = Reason[] | { kind: "link"; on: boolean };
type LinkStart = {
  off: FeatureModule[];
  target: InstanceTarget;
  settings: ProposedSetting[];
  confirmed: string[];
  reasons: Record<FeatureModule, LinkReason>;
};
export function linkStart(config: Pick<SetupConfig, "level" | "off" | "settings" | "answers">): LinkStart {
  const off = withDependents(config.off);
  const fromAnswers = Object.keys(config.answers).length ? proposeFeatures(config.answers) : null;
  const answersOff = fromAnswers ? proposalOff(fromAnswers) : [];
  const reasons = catalogValues(FEATURE_MODULES, (m): LinkReason => {
    const isOff = off.includes(m);
    return fromAnswers && answersOff.includes(m) === isOff ? fromAnswers.reasons[m] : { kind: "link", on: !isOff };
  });
  return {
    off,
    target: config.level === "instance-off" ? "off" : "default",
    settings: Object.entries(config.settings).map(([key, value]) => ({ key, value })),
    confirmed: [],
    reasons,
  };
}

// The administrator's proposal as a link or settings file ("Als Link
// kopieren", "Als Einstellungsdatei herunterladen"): the blocks as the
// cards show them; of the protective settings what the instance would have
// – the ticked lines and those already in effect here (they have no line);
// the answers given (those to skipped questions left out).
export function exportedConfig(input: {
  off: readonly FeatureModule[];
  target: InstanceTarget;
  settings: readonly ProposedSetting[];
  checklist: readonly ProtectiveItem[];
  confirmed: readonly string[];
  answers: Partial<Record<QuestionId, string[]>>;
}): SetupConfig {
  const lines = new Set<string>(input.checklist.map((i) => i.key));
  const settings: SetupConfig["settings"] = {};
  for (const s of input.settings)
    if (isOneOf(PROTECTIVE_KEYS, s.key) && (!lines.has(s.key) || input.confirmed.includes(s.key))) settings[s.key] = s.value;
  return {
    level: input.target === "off" ? "instance-off" : "default-hidden",
    off: withDependents(input.off),
    settings,
    answers: normaliseAnswers(input.answers),
    source: "app",
  };
}
