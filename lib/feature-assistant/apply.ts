import { FEATURE_BLOCKS, withDependents, withRequirements } from "../feature-blocks";
import { FEATURE_MODULES, type FeatureModule } from "../feature-modules";
import { resolveLevels } from "../feature-levels";
import type { QuestionId } from "./questions";
import type { Proposal } from "./rules";

// Applying what the feature assistant proposes (#838): the onboarding step
// "Was brauchst du?", Settings → Funktionen → "Assistent öffnen" and the
// administration's step (components/feature-assistant.tsx). Pure – the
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

// The AI's proposal (lib/ai/feature-suggest.ts), checked: switchable ids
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
  const resolved = resolveLevels({ instanceOff: levels.instanceOff, workspaceOff: levels.workspaceOff });
  return FEATURE_MODULES.filter((m) => resolved.instance.includes(m) || resolved.workspace.includes(m));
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
}): { hidden: FeatureModule[]; newlyHidden: FeatureModule[]; shown: FeatureModule[] } {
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
export type ProtectiveItem = { key: ProtectiveKey; value: number | boolean; current: number | boolean; question: QuestionId; answer: string };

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

// The checklist the administrator confirms: one line per setting the
// answers propose and that would change something.
export function protectiveChecklist(proposed: Proposal["settings"], current: Partial<Record<ProtectiveKey, unknown>>): ProtectiveItem[] {
  const items: ProtectiveItem[] = [];
  for (const s of proposed) {
    if (!(PROTECTIVE_KEYS as readonly string[]).includes(s.key)) continue;
    const key = s.key as ProtectiveKey;
    const now = current[key];
    const currentValue = typeof now === "number" || typeof now === "boolean" ? now : key === "allowSignup" ? false : 0;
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
