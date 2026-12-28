// The feature tools of the MCP server (#839, epic #835; modules/mcp/mcp.ts):
//
//   list_features              the building blocks (modules/feature-modules/feature-blocks.ts)
//                              with their group, whether each is on for the
//                              person of the token and, if not, at which
//                              level (instance, workspace, person) – and
//                              whether the person may change it;
//   set_my_features            hides or shows blocks for this person only,
//                              with the rules of Settings → Funktionen: what
//                              the instance or the workspace switched off
//                              can't be switched on (refused) and keeps its
//                              value; off takes along what needs it, on
//                              brings what it needs; hiding what the person
//                              has content of says so (it stays). Stored
//                              through the command profile.modules, as in
//                              the browser – a write tool;
//   propose_instance_features  a proposal for the whole instance as a setup
//                              link (modules/feature-modules/feature-assistant/setup-link.ts)
//                              and a settings file: an administrator opens
//                              the link signed in and confirms it in the
//                              browser. It changes nothing – no setting, no
//                              audit entry – so every token may use it; API
//                              tokens still never send admin.* commands
//                              (modules/api/api.ts).
// None of them belongs to a block: they stay when blocks are switched off
// (those blocks are then reported as off).
import { z } from "zod";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { ct } from "@/modules/platform/content-locale";
import { englishText } from "@/modules/i18n/i18n";
import { FEATURE_BLOCKS, FEATURE_GROUPS, GROUP_TEXTS, dependentsOf, featureBlock, isFixedBlock, requirementsOf, withDependents, withRequirements, type BlockId } from "../feature-blocks";
import { cardState, offReason, resolveLevels } from "../feature-levels";
import { FEATURE_MODULES, type FeatureModule } from "@/modules/instance/feature-modules";
import { countFeatureContent } from "../feature-content";
import { requireMember } from "@/modules/workspaces/permissions";
import { userFeatureModules } from "../user-feature-modules";
import type { Identity } from "@/modules/shared/types";
import { lockedForPerson, personChange } from "./apply";
import { checkSetupConfig, setupLink, setupSettingsFile, SETUP_LEVELS, SETUP_SETTINGS, type SetupConfig, type SetupNote } from "./setup-link";

type FeatureToolResult = ReturnType<typeof listFeatures | typeof setMyFeatures | typeof proposeInstanceFeatures>;
export type FeatureTool = { name: string; title: string; description: string; input: z.ZodObject; write: boolean; run: (user: Identity, args: never) => FeatureToolResult };

const BLOCK_IDS = FEATURE_BLOCKS.map((b) => b.id);
const blockList = (what: string) =>
  z
    .array(z.enum(BLOCK_IDS))
    .max(FEATURE_BLOCKS.length)
    .optional()
    .describe(`${what} – block ids from list_features`);
const label = (id: BlockId) => ct(featureBlock(id).label.de, featureBlock(id).label.en);

// What is on for the person, and why not.
async function levelsOf(user: Identity, workspaceId?: string) {
  if (workspaceId) await requireMember(user, workspaceId);
  const state = await userFeatureModules(user.id, workspaceId);
  const levels = { instanceOff: state.off ?? [], workspaceOff: state.workspaceOff ?? [], hidden: state.hidden };
  return { state, levels, resolved: resolveLevels(levels) };
}
const WHY = {
  instance: "Switched off for the whole instance by an administrator: nobody can use it, also not through the API or MCP. Only an administrator can switch it on – propose_instance_features makes a proposal for one.",
  workspace: "Switched off in this workspace by its owners: nothing new of it can be created here. Only the workspace's owners can switch it on.",
  own: "Hidden by you (Settings → Features): only the ways to create it are gone; what exists stays.",
  standard: "Hidden by the instance's default for accounts without a choice of their own; you can show it.",
} as const;

export async function listFeatures(user: Identity, args: { workspaceId?: string }) {
  const { state, levels, resolved } = await levelsOf(user, args.workspaceId);
  const blocks = FEATURE_BLOCKS.map((b) => {
    const reason = offReason(resolved, b.id);
    const card = cardState("person", resolved, b.id);
    return {
      id: b.id,
      group: b.group,
      label: label(b.id),
      description: ct(b.description.de, b.description.en),
      on: card.on,
      alwaysOn: !!b.fixed,
      offAt: reason,
      ...(!!reason && { why: reason === "person" ? (state.own ? WHY.own : WHY.standard) : WHY[reason] }),
      mayChange: !b.fixed && !card.lockedBy,
      requires: requirementsOf(b.id),
      neededBy: isFixedBlock(b.id) ? [] : dependentsOf(b.id),
    };
  });
  const on = blocks.filter((b) => b.on).length;
  return {
    summary: `${on} of ${blocks.length} features are on for you${args.workspaceId ? " in this workspace" : ""}.`,
    workspaceId: args.workspaceId ?? null,
    ownChoice: state.own,
    levels: "instance → workspace → person: each level can only switch off further. offAt says where a block is off; mayChange whether set_my_features can change it for you.",
    groups: FEATURE_GROUPS.map((g) => ({ id: g, label: ct(GROUP_TEXTS[g].title.de, GROUP_TEXTS[g].title.en) })),
    blocks,
    ...(!args.workspaceId && { note: "Without workspaceId only the instance's and your own switches count; a workspace's owners may have switched more off there." }),
    // The person's raw list, for comparing.
    hidden: levels.hidden,
  };
}

// The German refusals have their English in modules/i18n/i18n-errors.ts.
const refuse = (message: string) => new HttpError(400, message);

export async function setMyFeatures(user: Identity, args: { hide?: BlockId[]; show?: BlockId[]; useDefault?: boolean; workspaceId?: string }) {
  const hide = [...new Set(args.hide ?? [])];
  const show = [...new Set(args.show ?? [])];
  if (!hide.length && !show.length && !args.useDefault) throw refuse("Gib hide, show oder useDefault an.");
  if (args.useDefault && (hide.length || show.length)) throw refuse("useDefault geht nur ohne hide und show.");
  const switchable = (id: BlockId) => {
    if (isFixedBlock(id)) throw refuse(`„${id}“ ist immer an und lässt sich nicht ausblenden.`);
    return id;
  };
  const hideIds = hide.map(switchable);
  const showIds = show.map(switchable);
  for (const id of hide) if (show.includes(id)) throw refuse(`„${id}“ steht bei hide und show.`);
  // Showing a block needs what it needs: none of that may be hidden at once.
  for (const s of showIds) for (const need of requirementsOf(s)) if (hideIds.includes(need)) throw refuse(`„${s}“ braucht „${need}“: „${need}“ lässt sich nicht gleichzeitig ausblenden.`);

  const before = await levelsOf(user, args.workspaceId);
  const instanceOff = before.resolved.instance;
  const workspaceOff = before.resolved.workspace;
  // What the instance or the workspace switched off can't be switched on here.
  for (const m of withRequirements(showIds)) {
    if (instanceOff.includes(m)) throw new HttpError(403, `„${m}“ ist für die ganze Instanz ausgeschaltet – nur die Administration kann es einschalten.`);
    if (workspaceOff.includes(m)) throw new HttpError(403, `„${m}“ ist in diesem Arbeitsbereich ausgeschaltet – nur seine Eigentümer können es einschalten.`);
  }
  const locked = lockedForPerson({ instanceOff, workspaceOff });
  const current = before.levels.hidden;

  let hidden: FeatureModule[] | null;
  let newlyHidden: FeatureModule[] = [];
  let shown: FeatureModule[] = [];
  if (args.useDefault) {
    hidden = null;
    const standard = before.state.standard;
    newlyHidden = standard.filter((m) => !current.includes(m) && !locked.includes(m));
    shown = current.filter((m) => !standard.includes(m));
  } else {
    const hideAll = withDependents(hideIds);
    const showAll = withRequirements(showIds);
    const chosenOff = FEATURE_MODULES.filter((m) => (current.includes(m) || hideAll.includes(m)) && !showAll.includes(m));
    const change = personChange({ chosenOff, hidden: current, instanceOff, workspaceOff });
    hidden = change.hidden;
    newlyHidden = change.newlyHidden;
    shown = change.shown;
  }
  const unchanged = hideIds
    .filter((m) => locked.includes(m))
    .map((m) => ({ id: m, why: instanceOff.includes(m) ? "already switched off for the instance" : "already switched off in this workspace" }));
  // Nothing to store when nothing changes (a choice of one's own stays as it is).
  const changed = hidden === null ? before.state.own : newlyHidden.length > 0 || shown.length > 0;
  if (changed) await registeredCommandRunner()(user, { action: "profile.modules", hidden });

  // What the person has of what is newly hidden: it stays.
  const counts = newlyHidden.length ? await countFeatureContent({ kind: "me", userId: user.id }) : {};
  const warnings = newlyHidden.flatMap((m) => {
    const n = counts[m] ?? 0;
    const content = featureBlock(m).content;
    if (!n || !content) return [];
    const have = `${n} ${englishText(n === 1 ? content.one.en : content.other.en)}`;
    return [
      m === "comments"
        ? `You have ${have}: they stay stored, but are not shown to you while comments are hidden.`
        : `You have ${have}: they stay and open as before; only the ways to create new ones are hidden.`,
    ];
  });
  return {
    changed,
    hidden: newlyHidden,
    shown,
    alsoHidden: newlyHidden.filter((m) => !hideIds.includes(m)),
    alsoShown: shown.filter((m) => !showIds.includes(m)),
    ...(!!unchanged.length && { unchanged }),
    ...(!!warnings.length && { warnings }),
    state: await listFeatures(user, { workspaceId: args.workspaceId }),
  };
}

// A proposal in words (English, for the client to pass on).
function proposalSummary(config: SetupConfig, notes: SetupNote[]): string {
  const off = withDependents(config.off);
  const names = (list: readonly FeatureModule[]) => list.map((m) => featureBlock(m).label.en).join(", ");
  const along = off.filter((m) => !config.off.includes(m));
  const parts = [
    off.length
      ? `${config.level === "instance-off" ? "Switch off for everyone (also API and MCP)" : "Hide for new accounts (everyone can show them again)"}: ${names(off)} – ${FEATURE_BLOCKS.length - off.length} of ${FEATURE_BLOCKS.length} features stay on.`
      : "Every feature stays on.",
    along.length ? `Going along because they need a feature that goes: ${names(along)}.` : "",
    Object.keys(config.settings).length
      ? `Protective settings: ${Object.entries(config.settings)
          .map(([k, v]) => (k === "allowSignup" ? (v ? "anyone can sign up" : "sign-up by invitation only") : k === "publicMinAgeDays" ? `publishing ${v} days after signing up` : `at most ${v} public links per day and account`))
          .join("; ")} (each only when an administrator ticks it).`
      : "",
    notes.length ? `Left out: ${notes.map((n) => ("id" in n ? n.id : n.key)).join(", ")}.` : "",
    "Nothing has changed: an administrator of this instance opens the link signed in, checks the proposal and applies it with “Apply”.",
  ];
  return parts.filter(Boolean).join(" ");
}

export async function proposeInstanceFeatures(
  _user: Identity,
  args: { level?: (typeof SETUP_LEVELS)[number]; off?: string[]; protective?: Record<string, number | boolean>; answers?: Record<string, string[]> },
) {
  const checked = checkSetupConfig({
    level: args.level ?? "default-hidden",
    off: args.off ?? [],
    ...(!!args.protective && Object.keys(args.protective).length > 0 && { settings: args.protective }),
    ...(!!args.answers && Object.keys(args.answers).length > 0 && { answers: args.answers }),
    source: "mcp",
  });
  if (!checked.ok) {
    const e = checked.error;
    if (e.code === "secret") throw refuse(`Ein Vorschlag trägt nie Geheimnisse (Feld „${e.field}“).`);
    throw refuse(e.code === "invalid" && e.field ? `Der Vorschlag ist ungültig (Feld „${e.field}“).` : "Der Vorschlag ist ungültig.");
  }
  const { config, notes } = checked;
  return {
    link: setupLink(appUrl(), config),
    summary: proposalSummary(config, notes),
    level: config.level,
    off: withDependents(config.off),
    settings: config.settings,
    ...(!!notes.length && { leftOut: notes }),
    settingsFile: setupSettingsFile(config),
    howToApply:
      "Give the link to an administrator of this instance: opened in the browser while signed in as an administrator, it shows the proposal in the feature assistant; nothing changes until they apply it. The settings file is the same proposal for Administration → Instance → Export / import settings (check first).",
  };
}

const protective = z
  .object({
    allowSignup: z.boolean().optional().describe("true: anyone can sign up; false: by invitation only"),
    publicMinAgeDays: z.number().int().min(SETUP_SETTINGS.publicMinAgeDays.min).max(SETUP_SETTINGS.publicMinAgeDays.max).optional().describe("Days after signing up before an account may publish"),
    publicDailyLimit: z.number().int().min(SETUP_SETTINGS.publicDailyLimit.min).max(SETUP_SETTINGS.publicDailyLimit.max).optional().describe("Public links per day and account (0: no limit)"),
  })
  .strict();

export const featureTools: FeatureTool[] = [
  {
    name: "list_features",
    title: "List features",
    description:
      "The building blocks of K-Note (writing, organising, planning & team, learning, sharing & extending) and whether each is on for you: offAt says where one is off – instance (an administrator switched it off for everyone), workspace (the workspace's owners; only with workspaceId) or person (hidden by you or by the instance's default for new accounts) – and mayChange whether set_my_features can change it. Documents, databases and tasks are always on.",
    input: z.object({ workspaceId: z.uuid().optional().describe("Also the switches of this workspace") }),
    write: false,
    run: listFeatures,
  },
  {
    name: "set_my_features",
    title: "Hide or show features for me",
    description:
      "Hides or shows building blocks for you only, as Settings → Features does: hiding takes away only the ways to create something (what exists stays and opens as before; comments are not shown while hidden); hiding a block hides the blocks that need it, showing one shows what it needs. Blocks switched off for the instance (or, with workspaceId, for that workspace) can't be shown – that is refused – and keep your choice. useDefault: back to the instance's default. Returns what changed, warnings for hidden blocks you have content of, and the new state as list_features.",
    input: z.object({
      hide: blockList("Blocks to hide for you"),
      show: blockList("Blocks to show again"),
      useDefault: z.boolean().optional().describe("Follow the instance's default instead of a choice of your own"),
      workspaceId: z.uuid().optional().describe("The workspace you work in: its switches count too"),
    }),
    write: true,
    run: setMyFeatures,
  },
  {
    name: "propose_instance_features",
    title: "Propose features for the instance",
    description:
      "Makes a proposal which building blocks this K-Note instance offers – switched off for everyone (level instance-off) or hidden for new accounts only (default-hidden) – with optional protective settings, as a setup link and a settings file for an administrator to open and confirm in the browser. It never changes anything itself, whoever calls it; block, answer and setting ids it does not know are left out and listed. answers: the feature assistant's answers (question ids purpose, team, talk, video, guests, writing, planning, automation, ai, signup, users; talk, video and guests do not count with team alone) for the reasons shown on the cards.",
    input: z.object({
      level: z.enum(SETUP_LEVELS).optional().describe("instance-off: switched off for everyone; default-hidden (default): hidden for new accounts"),
      off: z.array(z.string().max(64)).max(64).optional().describe("Block ids to switch off or hide (list_features); the blocks that need one go along"),
      protective: protective.optional(),
      answers: z.record(z.string().max(32), z.array(z.string().max(32)).max(8)).optional().describe("{ questionId: [answerId] } of the feature assistant"),
    }),
    write: false,
    run: proposeInstanceFeatures,
  },
];
