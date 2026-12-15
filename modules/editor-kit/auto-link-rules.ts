// A workspace's automatic link rules on the server (#202, modules/editor-kit/auto-link.ts):
// stored as JSON in workspaces.link_rules (NULL = none), delivered to every
// member and guest in the bootstrap, changed by owners only.
import { and, eq } from "drizzle-orm";
import { audit, id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { membersTable } from "@/modules/platform/db-schema/members";
import { HttpError } from "@/modules/platform/http-error";
import { requireMember } from "@/modules/workspaces/permissions";
import { z } from "zod";
import { AUTO_LINK_LIMITS, autoLinkRuleSchema, autoLinkRulesSchema, ruleProblems, type AutoLinkProblem, type AutoLinkRuleInput } from "./auto-link";
import type { AutoLinkRule, Identity } from "@/modules/shared/types";

// The server's (German) message for the first problem of a rule
// (English in modules/i18n/i18n-errors.ts).
const MESSAGES = {
  "pattern-empty": "Das Muster fehlt.",
  "pattern-long": "Das Muster ist länger als 200 Zeichen.",
  "pattern-invalid": "Das Muster ist kein gültiger regulärer Ausdruck.",
  "pattern-empty-match": "Das Muster darf nicht auf leeren Text passen.",
  "pattern-nested": "Das Muster wiederholt eine Gruppe, die selbst schon wiederholt (zu langsam).",
  "template-empty": "Die Link-Vorlage fehlt.",
  "template-long": "Die Link-Vorlage ist länger als 500 Zeichen.",
  "template-scheme": "Die Link-Vorlage muss mit https://, http:// oder mailto: beginnen.",
  "template-unsafe": "Die Link-Vorlage ergibt keine gültige Adresse.",
  "name-long": "Der Name ist länger als 60 Zeichen.",
} satisfies Record<AutoLinkProblem, string>;
export const autoLinkProblemMessage = (problem: AutoLinkProblem) => MESSAGES[problem];

// Stored rules; anything unreadable counts as none.
export async function workspaceLinkRules(workspaceId: string): Promise<AutoLinkRule[]> {
  const [row] = await orm.select({ link_rules: workspacesTable.link_rules }).from(workspacesTable).where(eq(workspacesTable.id, workspaceId)).limit(1);
  const raw = row?.link_rules;
  if (!raw) return [];
  try {
    const parsed = autoLinkRulesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.map(normalize) : [];
  } catch {
    return [];
  }
}

const normalize = (rule: AutoLinkRuleInput): AutoLinkRule => ({
  id: rule.id || id(),
  name: (rule.name || "").trim(),
  pattern: rule.pattern,
  template: rule.template.trim(),
  enabled: rule.enabled !== false,
});

// Owners replace the whole list; every rule must be valid.
export const linkRulesInput = z.array(autoLinkRuleSchema);
// Link rules in a backup or archive: one rule that is not JSON (a number
// like 1e400 reads as Infinity) becomes null, so importLinkRules drops and
// counts that rule instead of the whole import failing; anything else that
// is not JSON counts as one dropped entry.
export const linkRulesImport = z.union([z.array(z.json().catch(null)), z.json()]).catch(false).optional();
export async function saveWorkspaceLinkRules(user: Identity, workspaceId: string, input: AutoLinkRuleInput[]) {
  await requireMember(user, workspaceId, "owner");
  if (input.length > AUTO_LINK_LIMITS.rules) throw new HttpError(400, "Höchstens 50 Regeln.");
  const rules = input.map(normalize);
  const seen = new Set<string>();
  for (const rule of rules) {
    if (seen.has(rule.id)) rule.id = id();
    seen.add(rule.id);
    const [problem] = ruleProblems(rule);
    if (problem) throw new HttpError(400, MESSAGES[problem]);
  }
  await orm.update(workspacesTable).set({ link_rules: rules.length ? JSON.stringify(rules) : null }).where(eq(workspacesTable.id, workspaceId));
  await audit(user.id, "workspace.linkRules", workspaceId, String(rules.length));
  return { rules };
}

// ---- Archives (modules/import-export/archive.ts) and the JSON backup ----

// An archive's rules in the workspace it is imported into: only by an owner
// (as in the settings), checked rule by rule like saveWorkspaceLinkRules –
// an invalid one is left out and counted (`dropped`), never the whole
// import. Added to the workspace's own rules like tags and property
// definitions: a rule whose pattern the workspace already has keeps the
// workspace's version; at most AUTO_LINK_LIMITS.rules in all (the rest
// counts as dropped).
export async function importLinkRules(user: Identity, workspaceId: string, input: AutoLinkRuleInput[] | z.JSONType | undefined) {
  if (input === undefined || input === null) return { added: 0, dropped: 0 };
  const [member] = await orm.select({ role: membersTable.role }).from(membersTable).where(and(eq(membersTable.workspace_id, workspaceId), eq(membersTable.user_id, user.id))).limit(1);
  if (member?.role !== "owner") return { added: 0, dropped: 0 };
  if (!Array.isArray(input)) return { added: 0, dropped: 1 };
  const rules = await workspaceLinkRules(workspaceId);
  const patterns = new Set(rules.map((r) => r.pattern));
  const ids = new Set(rules.map((r) => r.id));
  let added = 0,
    dropped = 0;
  for (const entry of input) {
    const parsed = autoLinkRuleSchema.safeParse(entry);
    const rule = parsed.success ? normalize(parsed.data) : null;
    if (!rule || ruleProblems(rule).length) {
      dropped++;
      continue;
    }
    if (patterns.has(rule.pattern)) continue;
    if (rules.length >= AUTO_LINK_LIMITS.rules) {
      dropped++;
      continue;
    }
    if (ids.has(rule.id)) rule.id = id();
    patterns.add(rule.pattern);
    ids.add(rule.id);
    rules.push(rule);
    added++;
  }
  if (added) await orm.update(workspacesTable).set({ link_rules: JSON.stringify(rules) }).where(eq(workspacesTable.id, workspaceId));
  return { added, dropped };
}
