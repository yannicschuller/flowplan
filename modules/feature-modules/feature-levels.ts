import { FEATURE_MODULES, type FeatureModule } from "@/modules/instance/feature-modules";
import { blockCore, isFixedBlock, withDependents, type BlockId } from "./feature-block-graph";

// One rule for the three levels a building block (modules/feature-modules/feature-blocks.ts,
// #836) can be switched at – instance → workspace → person – each of which
// only restricts further:
//
//   instance   off = gone everywhere: hidden for everyone and refused by the
//              server – commands, routes, MCP tools, background work
//              (instance setting modulesOff, modules/feature-modules/instance-modules.ts).
//   workspace  off = nobody creates anything of it in this workspace: the
//              ways in are hidden for every member and the server refuses
//              to create it (403, also API and MCP). What exists stays
//              readable and editable (workspaces.modules_off,
//              modules/feature-modules/workspace-modules.ts).
//   person     hidden = only the ways in are gone for this person (#378,
//              users.modules or the instance's default modulesDefault).
//
// At every level a block switched off takes the blocks that need it along
// (withDependents): "Weitere Ansichten" off is "Kalender-Abgleich" off too.
// Pure: the server (bootstrap, refusals) and the browser (cards, entry
// points) compute the same.

export type FeatureLevel = "instance" | "workspace" | "person";
export const FEATURE_LEVELS: readonly FeatureLevel[] = ["instance", "workspace", "person"];
export type LevelLists = { instanceOff?: readonly FeatureModule[]; workspaceOff?: readonly FeatureModule[]; hidden?: readonly FeatureModule[] };
export type ResolvedLevels = {
  // Off at each level, with what needs it, and not already off above.
  instance: FeatureModule[];
  workspace: FeatureModule[];
  person: FeatureModule[];
  // Everything the entry points leave out, in FEATURE_MODULES' order.
  effective: FeatureModule[];
};

export function resolveLevels({ instanceOff = [], workspaceOff = [], hidden = [] }: LevelLists): ResolvedLevels {
  const instance = withDependents(instanceOff);
  const workspace = withDependents(workspaceOff).filter((m) => !instance.includes(m));
  const person = withDependents(hidden).filter((m) => !instance.includes(m) && !workspace.includes(m));
  const effective = FEATURE_MODULES.filter((m) => instance.includes(m) || workspace.includes(m) || person.includes(m));
  return { instance, workspace, person, effective };
}

// Why a block is off for someone: the highest level that switched it off
// (null: on). Fixed blocks are always on.
export function offReason(resolved: ResolvedLevels, id: BlockId): FeatureLevel | null {
  if (isFixedBlock(id)) return null;
  if (resolved.instance.includes(id)) return "instance";
  if (resolved.workspace.includes(id)) return "workspace";
  if (resolved.person.includes(id)) return "person";
  return null;
}

// A card at one level: on or off there, and whether its switch can be
// used – not for a fixed block, nor when a level above switched it off
// ("Von der Administration ausgeschaltet" / "In diesem Arbeitsbereich
// ausgeschaltet"; `lockedBy` says which).
export type CardState = { id: BlockId; on: boolean; fixed: boolean; lockedBy: Exclude<FeatureLevel, "person"> | null };
export function cardState(level: FeatureLevel, resolved: ResolvedLevels, id: BlockId): CardState {
  const fixed = !!blockCore(id).fixed;
  const reason = offReason(resolved, id);
  const above: FeatureLevel[] = level === "person" ? ["instance", "workspace"] : level === "workspace" ? ["instance"] : [];
  const lockedBy = reason && reason !== "person" && above.includes(reason) ? reason : null;
  return { id, on: !fixed ? reason === null : true, fixed, lockedBy };
}
