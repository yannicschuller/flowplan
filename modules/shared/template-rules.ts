// The rules of saved page templates that the server, the trash and the
// browser share: who sees a template, who manages it and the refusal of a
// template for the whole workspace that would carry a space's tags (#136).
import { z } from "zod";
import type { Identity } from "./types";

export const TEMPLATE_VISIBILITIES = ["private", "workspace", "instance", "public"] as const;
export type TemplateVisibility = (typeof TEMPLATE_VISIBILITIES)[number];

// Published by an administrator for every workspace; only administrators
// manage them.
export const FOR_ALL_WORKSPACES = ["instance", "public"] as const;
export const forAllWorkspaces = (visibility: string) => FOR_ALL_WORKSPACES.some((entry) => entry === visibility);
// The largest stored template content: saving, drafts, exchange and backups.
export const MAX_TEMPLATE_PAYLOAD = 20_000_000;

type ManagedTemplate = { workspace_id: string | null; created_by: string | null; visibility: string };
// Why `user` (with `role` in `workspaceId`) may not change, delete, restore
// or purge the template: "manager" – another workspace's, a viewer, someone
// else's template without being an owner, or someone else's private one;
// "admin" – one for all workspaces and not an administrator. null: may.
export function templateManageRefusal(user: Pick<Identity, "id" | "isAdmin">, role: string | null | undefined, template: ManagedTemplate, workspaceId: string): keyof typeof TEMPLATE_REFUSALS | null {
  if (template.workspace_id !== workspaceId || !role || role === "viewer") return "manager";
  if (template.created_by !== user.id && (role !== "owner" || template.visibility === "private")) return "manager";
  if (forAllWorkspaces(template.visibility) && !user.isAdmin) return "admin";
  return null;
}
export const mayManageTemplate = (...args: Parameters<typeof templateManageRefusal>) => templateManageRefusal(...args) === null;
export const TEMPLATE_REFUSALS = {
  manager: "Nur der Ersteller oder ein Besitzer darf die Vorlage verwalten.",
  admin: "Nur Admins veröffentlichen Vorlagen für alle Arbeitsbereiche.",
} as const;

type SpaceRef = { kind: "tag" | "property"; name: string };
// The 409 of a template for the whole workspace that refers to tags or
// properties of a space; the browser recognises it by `spaceMeta`
// (isSpaceRefsRefusal) and offers to save without them.
export function spaceRefsMessage(refs: SpaceRef[]) {
  return `Eine Vorlage für den ganzen Arbeitsbereich verwendet nur Tags und Eigenschaften des ganzen Arbeitsbereichs. Diese gehören zu einem Bereich: ${refs
    .map((r) => (r.kind === "tag" ? `#${r.name}` : r.name))
    .join(", ")}. Nimm sie heraus („spaceMeta: remove“) oder mache sie zuerst arbeitsbereichsweit.`;
}
export const isSpaceRefsRefusal = (cause: unknown): cause is { status: 409; message: string } =>
  z.object({ status: z.literal(409), message: z.string().regex(/spaceMeta/) }).safeParse(cause).success;
