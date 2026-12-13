import type { CommandRunner } from "@/modules/platform/command-runner";
import { z } from "zod";
import { FEATURE_MODULES, type FeatureModule } from "@/modules/instance/feature-modules";
import { withDependents } from "./feature-block-graph";
import { WORKSPACE_PLACES } from "@/modules/workspaces/workspace-navigation";
import { PURPOSES } from "./workspace-presets";

// "Arbeitsbereich erstellen" with settings (the configurator,
// modules/settings/ui/workspace-wizard.tsx): workspace.create takes an optional
// `setup` beside the name. Without it nothing changes – the workspace gets
// one space "Teamspace" and the defaults, as always. With it the new
// workspace gets, in this order and in the same transaction as the
// creation, through the commands that change each of them afterwards (so
// every permission, limit and check of those applies, and their entries
// land in the activity log):
//
//   spaces      the first space renamed (space.update), the others added
//               (space.create)
//   modulesOff  the workspace's switched-off blocks (workspace.modules)
//   icon, library, hidden   symbol, library and hidden places
//               (workspace.update)
//   accent      the accent colour (workspace.theme)
//   inviteLink  an invitation link (inviteLink.create); its address is
//               part of the answer
//   invites     invitations by e-mail (member.invite)
//
// One failure rolls everything back, the workspace included: nothing is
// left half set up, and the answer is the failing step's error. What goes
// out only after the commit (the invitation e-mails, the live signals)
// waits for it (modules/api/api.ts runCommand, `deferred`).

const role = z.enum(["editor", "viewer"]);
const spaceName = z.string().trim().min(1).max(200);
export const MAX_SETUP_SPACES = 12;
export const MAX_SETUP_INVITES = 20;
export const workspaceSetupSchema = z
  .object({
    // What the workspace is for (modules/feature-modules/workspace-presets.ts): only in the
    // activity log's entry "workspace.setup".
    purpose: z.enum(PURPOSES).optional(),
    spaces: z.array(spaceName).min(1).max(MAX_SETUP_SPACES).optional(),
    modulesOff: z.array(z.enum(FEATURE_MODULES)).max(FEATURE_MODULES.length).optional(),
    // Checked by workspace.update (modules/workspaces/workspace-icon.ts).
    icon: z.string().max(200_000).optional(),
    accent: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
    library: z.boolean().optional(),
    hidden: z.array(z.enum(WORKSPACE_PLACES)).max(WORKSPACE_PLACES.length).optional(),
    inviteLink: z.object({ role }).strict().optional(),
    invites: z
      .array(z.object({ email: z.email().max(320), role }).strict())
      .max(MAX_SETUP_INVITES)
      .optional(),
  })
  .strict();
export type WorkspaceSetup = z.infer<typeof workspaceSetupSchema>;

type WorkspaceUpdate = Pick<WorkspaceSetup, "icon" | "library" | "hidden">;
type SetupCommand = WorkspaceUpdate & {
  action: "space.update" | "space.create" | "workspace.modules" | "workspace.update" | "workspace.theme" | "inviteLink.create" | "member.invite";
  workspaceId?: string;
  spaceId?: string;
  name?: string;
  turnOff?: FeatureModule[];
  turnOn?: FeatureModule[];
  theme?: { accent: string };
  role?: z.infer<typeof role>;
  expires?: "7d";
  email?: string;
};
export type SetupStep = { step: SetupStepName; body: SetupCommand };
export type SetupStepName = "spaces" | "modules" | "workspace" | "look" | "inviteLink" | "invites";

// The commands that apply a setup to the new workspace `workspaceId`,
// whose first space is `spaceId` – in order. Pure: the tests check it,
// modules/api/api.ts runs it.
export function setupSteps(workspaceId: string, spaceId: string, setup: WorkspaceSetup): SetupStep[] {
  const steps: SetupStep[] = [];
  const spaces = setup.spaces?.map((s) => s.trim()) ?? [];
  if (spaces.length && spaces[0] !== "Teamspace") steps.push({ step: "spaces", body: { action: "space.update", spaceId, name: spaces[0] } });
  for (const name of spaces.slice(1)) steps.push({ step: "spaces", body: { action: "space.create", workspaceId, name } });
  if (setup.modulesOff) {
    // The whole list as switches: off what is chosen off (with what needs
    // it), on everything else – the blocks that are off until switched on
    // (chat, calls, …) included.
    const off = withDependents(setup.modulesOff);
    const on = FEATURE_MODULES.filter((m: FeatureModule) => !off.includes(m));
    steps.push({ step: "modules", body: { action: "workspace.modules", workspaceId, turnOff: off, turnOn: on } });
  }
  const update: WorkspaceUpdate = {};
  if (setup.icon) update.icon = setup.icon;
  if (setup.library !== undefined || setup.hidden !== undefined) {
    update.library = setup.library ?? false;
    update.hidden = setup.hidden ?? [];
  }
  if (Object.keys(update).length) steps.push({ step: "workspace", body: { action: "workspace.update", workspaceId, ...update } });
  if (setup.accent) steps.push({ step: "look", body: { action: "workspace.theme", workspaceId, theme: { accent: setup.accent.toLowerCase() } } });
  if (setup.inviteLink) steps.push({ step: "inviteLink", body: { action: "inviteLink.create", workspaceId, role: setup.inviteLink.role, expires: "7d" } });
  // Each address once (the last role named counts).
  const invites = new Map((setup.invites ?? []).map((i) => [i.email.toLowerCase(), i.role]));
  for (const [email, r] of invites) steps.push({ step: "invites", body: { action: "member.invite", workspaceId, email, role: r } });
  return steps;
}

export type SetupResult = { id: string; inviteLink?: string };
// Creates the workspace and runs the steps (modules/api/api.ts: `run` is a command
// inside the caller's transaction, which rolls back on any error).
const inviteResult = z.custom<{ url?: unknown }>((value) => Object(value) === value);
const inviteUrl = z.string();
export async function applyWorkspaceSetup(
  io: {
    create: () => Promise<string>;
    firstSpace: (workspaceId: string) => Promise<string>;
    run: (body: SetupCommand) => ReturnType<CommandRunner>;
  },
  setup: WorkspaceSetup,
): Promise<SetupResult> {
  const id = await io.create();
  const result: SetupResult = { id };
  for (const { step, body } of setupSteps(id, await io.firstSpace(id), setup)) {
    const value = await io.run(body);
    if (step === "inviteLink") {
      const reply = inviteResult.safeParse(value);
      const url = inviteUrl.safeParse(reply.data?.url);
      if (url.success) result.inviteLink = url.data;
    }
  }
  return result;
}

// The activity log's line of a setup: the purpose and what was set, no
// addresses ("team; spaces 3, modules, look, invite link, invites 2").
export function setupSummary(setup: WorkspaceSetup): string {
  const parts: string[] = [setup.purpose ?? "-"];
  if (setup.spaces) parts.push(`spaces ${setup.spaces.length}`);
  if (setup.modulesOff) parts.push("modules");
  if (setup.icon || setup.library !== undefined || setup.hidden !== undefined) parts.push("workspace");
  if (setup.accent) parts.push("look");
  if (setup.inviteLink) parts.push("invite link");
  if (setup.invites?.length) parts.push(`invites ${setup.invites.length}`);
  return parts.join("; ");
}
