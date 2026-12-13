// Export / import of the limits and AI settings as one JSON file
// (Administration → Grenzen & Aufbewahrung → Export / Import): so an
// administrator can set everything for the paid plans in one go.
//
// The file (version 1) is shared with flowplan-billing's catalogue file
// (its README "Catalogue file"): each side reads its own keys and ignores
// the other's. Here: per plan `group`, `kind`, `storageMb`, `uploadMb`,
// `workspaces`, `aiActions`, `aiModels`, `aiDefault`, `aiAfter`, `aiModel`,
// `transcribeMinutes`, `transcribeMaxMinutes`, `transcribeLive`,
// `callsMediaServer`, `publicMinAgeDays`, `publicDaily`, and the top-level `flowplan` object; Paddle's keys (prices, names, descriptions,
// order, highlight, …) and keys starting with "_" are ignored. Any other
// unknown key is an error, so a typo cannot pass silently.
//
//   { "version": 1,
//     "plans": [{ "group": "Flowplan Plus", "kind": "plan"|"team"|"addon",
//                 "storageMb": 25600, "uploadMb": 1024, "workspaces"?: 5,
//                 "aiTokens": 5000000 | "aiActions": 1000, "aiModels": "haiku"|"sonnet"|"all",
//                 "aiDefault"?: "smallest"|"largest" (with aiModels "all"),
//                 "aiAfter"?: "haiku"|"<model id>"|"off", "aiAfterTokens"?: 20000000,
//                 "aiModel"?: "<model id>",
//                 "transcribeMinutes"?: 600, "transcribeMaxMinutes"?: 120,
//                 "transcribeLive"?: true|false|"true"|"false",
//                 "callsMediaServer"?: true|false|"true"|"false",
//                 "publicMinAgeDays"?: 7, "publicDaily"?: 20 }],
//     "flowplan": { "defaults": { "storageMb", "uploadMb", "workspaces"? },
//                   "aiQuota": { "period"?, "unit"?, "tokensPerAction"?, "costPerAction"?,
//                                "defaultTokens"? | "defaultActions"?, "defaultAfter"?, "defaultAfterTokens"?,
//                                "instanceCapUsd"? | "instanceCap"? | "instanceCapTokens"? },
//                   "moreLimitsUrl"?, "removeMissing"?: false,
//                   "groups"?: [ same fields as a plan, for groups that are not plans;
//                                "workspaceGroup": { "workspace", "group" } for a workspace group ] } }
//
// Mapping, per plan (a directory group by name, `dir:<group>`):
// - the group's limits (group_limits, modules/admin/user-limits.ts): storage – for an
//   add-on (kind "addon") as storage mode "add", else a limit –, the
//   largest upload (not for add-ons; 0 = not set by the group, above the
//   server's 10240 MB (10 GB) it is capped with a note) and own workspaces;
// - transcription (#817), also in the group's limits: transcribeMinutes →
//   transcriptionMinutes (minutes per calendar month, 0 = unlimited),
//   transcribeMaxMinutes → recordingMaxMinutes (the longest recording in
//   minutes, 0 = unlimited; above the server's 120 it is capped with a
//   note), transcribeLive → liveTranscription (a boolean or "true"/
//   "false"; flowplan-billing's Creem metadata holds strings). flowplan-
//   billing's catalogue writes the same keys;
// - the media server for calls, also in the group's limits:
//   callsMediaServer → mediaServer (a boolean or "true"/"false", read like
//   transcribeLive): calls a member starts run over the instance's LiveKit
//   (modules/calls/route.ts). flowplan-billing's catalogue writes it too;
// - public sharing (#819), also in the group's limits, under the field
//   names of group_limits: publicMinAgeDays (days before an account may make
//   anything public, 0 = no wait) and publicDaily (new public links and
//   publications per 24 hours, 0 = unlimited). Transcription and public
//   sharing apply to add-ons too, but only when the add-on gives them;
// - the AI quota rule of the group (ai_quota_rules, modules/ai/quota.ts):
//   aiActions per period (flowplan.aiQuota.period, default month),
//   converted into the quota's unit – tokensPerAction (default 5,000) or
//   costPerAction (default 0.02 in the instance's currency) – and "Danach"
//   from aiAfter ("off": AI stops; "haiku"/"sonnet"/"opus": the instance's
//   model of that family; else a model id the instance knows). aiTokens
//   (flowplan.aiQuota.defaultTokens for the default) sets the limit in
//   tokens per period directly, without a conversion – only with the unit
//   "tokens" (with the unit "cost" and no aiActions it is an error); given
//   with aiActions, aiTokens wins (a note in the check). flowplan-billing's
//   catalogue writes aiTokens; aiActions stays for older files.
//   aiAfterTokens (defaultAfterTokens): how many tokens per period may be
//   used with the model of aiAfter once the limit is used up (the rule's
//   after_limits; null: unlimited) – the unit "tokens" only. Add-ons get
//   no AI rule (and no model rule) unless aiActions or aiTokens > 0;
// - the model rule of the group (ai_model_rules, modules/ai/model-policy.ts):
//   aiModels "haiku"/"sonnet" → the instance's model of that family, "all"
//   → "up to" its most capable (Opus, else Sonnet, else Haiku, else the
//   priciest), your choice (#538: the rule's `choice` – members may pick
//   that one or the instance's smaller models, "Bis Opus – frei wählbar"),
//   or an explicit aiModel (exactly that one). aiDefault (only beside
//   aiModels "all"): the members' default until they pick a model –
//   "smallest" (the cheapest allowed) or "largest" (the most capable, the
//   rule's default_model NULL); left out, an existing "all" rule keeps its
//   default and a new one gets "largest". The export writes it only when it
//   is "smallest".
// A key left out leaves that setting as it is; null removes it. Nothing
// that is not in the file is removed, unless "removeMissing": true – then
// the limits, AI rules and model rules of directory groups not in the file
// go.
//
// Checking ("Prüfen", dryRun) validates the whole file (every error with
// its JSON path) and lists every change; it writes nothing. Applying does
// all changes in one transaction (all or nothing), audits each one and is
// idempotent: the same file again has no changes. The export writes the
// current settings in this format; what it cannot represent is listed
// under "_skipped". Administrators only (admin.limitsExport,
// admin.limitsImport); API tokens never (modules/api/api.ts refuses admin.*).
import { z } from "zod";
import { isOneOf } from "@/modules/shared/is-one-of";
import { MAX_RECORDING_MINUTES } from "@/modules/shared/transcription";
import { and, count as countRows, eq, sql } from "drizzle-orm";
import { audit, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { aiModelRulesTable } from "@/modules/platform/db-schema/ai-model-rules";
import { aiQuotaRulesTable } from "@/modules/platform/db-schema/ai-quota-rules";
import { groupLimitsTable } from "@/modules/platform/db-schema/group-limits";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";
import { instanceSettings, saveInstanceSettings } from "@/modules/instance/instance-settings";
import { groupLimitRules, normalizeGroupLimits, upsertGroupLimits, type GroupLimits } from "@/modules/admin/user-limits";
import { directoryKey, directoryName, isDirectoryKey, MAX_DIRECTORY_NAME } from "@/modules/instance/group-keys";
import { instanceAiSettings, type AiPrice } from "@/modules/ai/settings";
import { cleanLimits, instanceModelOptions, MODEL_NAME, quotaRules, quotaSettings } from "@/modules/ai/quota";
import { allModel, familyModel, MODEL_FAMILIES, modelRules, type ModelFamily } from "@/modules/ai/model-policy";
import { MODEL_DEFAULTS, QUOTA_PERIODS, QUOTA_SCOPES, type ModelDefault, type QuotaLimits, type QuotaPeriod, type QuotaUnit } from "@/modules/shared/quota-shared";
import { MAX_UPLOAD_MB } from "@/modules/instance/upload-limit";

export const LIMITS_FILE_VERSION = 1;
export const MAX_LIMITS_FILE_CHARS = 512 * 1024;
const MAX_PLANS = 500;
const MAX_ERRORS = 200;
// The largest single upload this server takes (instance-settings.ts).
export { MAX_UPLOAD_MB };
export const DEFAULT_TOKENS_PER_ACTION = 5000;
export const DEFAULT_COST_PER_ACTION = 0.02;
// The largest aiTokens / defaultTokens (the quota's own limit, modules/ai/quota.ts).
export const MAX_AI_TOKENS = 1_000_000_000_000;
// Where the conversion of the last import is kept, for the export.
const STATE_KEY = "limitsFile";
// The families and their models live in modules/ai/model-policy.ts (#538).
export { allModel, familyModel, MODEL_FAMILIES };
type Family = ModelFamily;

const isObj = z.util.isObject;
const text = z.string();
const numeric = z.number();
const nullableNumber = numeric.nullable();
const optionalModel = text.nullish().catch("");

// ---- What the file says ----

// A problem with a place in the file. `allowed`: the values that would be
// accepted (models, units); `max`: the limit a value was capped at.
export type FileIssue = { path: string; code: string; allowed?: string[]; max?: number; value?: string };

// The payment provider's keys of a plan (flowplan-billing: "creem", older
// files "paddle") and the top level: ignored here.
const BILLING_PLAN_KEYS = ["status", "creem", "paddle", "prices", "name_de", "name_en", "description_de", "description_en", "prioritySupport", "order", "highlight", "studentDiscount", "minSeats", "taxCategory"];
// Transcription (#817) and public sharing (#819): the file's key → the
// field of group_limits (modules/admin/user-limits.ts), with the largest value taken.
const EXTRA_LIMITS = [
  { key: "transcribeMinutes", field: "transcriptionMinutes", max: 1_000_000 },
  { key: "transcribeMaxMinutes", field: "recordingMaxMinutes", max: 1_000_000 },
  { key: "transcribeLive", field: "liveTranscription", max: 0 },
  { key: "callsMediaServer", field: "mediaServer", max: 0 },
  { key: "publicMinAgeDays", field: "publicMinAgeDays", max: 3650 },
  { key: "publicDaily", field: "publicDaily", max: 10_000 },
] as const;
type ExtraField = (typeof EXTRA_LIMITS)[number]["field"];
// Every field of a group's limits the file sets, in the stored order.
const LIMIT_FIELDS = ["storageMb", "uploadMb", "workspaces", ...EXTRA_LIMITS.map((e) => e.field)] as const;
type LimitField = (typeof LIMIT_FIELDS)[number];
const GROUP_FIELD_KEYS = ["kind", "storageMb", "uploadMb", "workspaces", "aiActions", "aiTokens", "aiModels", "aiDefault", "aiAfter", "aiAfterTokens", "aiModel", ...EXTRA_LIMITS.map((e) => e.key)];
const PLAN_KEYS = new Set(["group", ...GROUP_FIELD_KEYS, ...BILLING_PLAN_KEYS]);
const GROUP_KEYS = new Set(["group", "workspaceGroup", ...GROUP_FIELD_KEYS]);
const TOP_KEYS = new Set(["version", "plans", "flowplan", "archiveMissing"]);
const FLOWPLAN_KEYS = new Set(["defaults", "aiQuota", "moreLimitsUrl", "groups", "removeMissing"]);
const DEFAULTS_KEYS = new Set(["storageMb", "uploadMb", "workspaces"]);
const AI_KEYS = new Set(["period", "unit", "tokensPerAction", "costPerAction", "defaultActions", "defaultTokens", "defaultAfter", "defaultAfterTokens", "instanceCapUsd", "instanceCap", "instanceCapTokens"]);
const KINDS = ["plan", "team", "addon"] as const;
type Kind = (typeof KINDS)[number];

// A model choice as written: off, a family or a model id.
type ModelChoice = { off: true } | { family: Family } | { model: string };
type DesiredGroup = {
  path: string;
  target: string;
  name: string;
  kind: Kind;
  // Each: absent = unchanged; null = removed.
  storageMb?: number | null;
  uploadMb?: number | null;
  workspaces?: number | null;
  aiActions?: number | null;
  // Tokens per period, without a conversion (unit "tokens" only).
  aiTokens?: number | null;
  aiAfter?: ModelChoice;
  // Tokens per period for the model after the quota (null: unlimited).
  aiAfterTokens?: number | null;
  aiModels?: "haiku" | "sonnet" | "all";
  // With aiModels "all": the default of the choice.
  aiDefault?: ModelDefault;
  aiModel?: string | null;
  // Transcription and public sharing, by their group_limits field.
  extra: Pick<GroupLimits, ExtraField>;
};
type DesiredAi = {
  period?: QuotaPeriod;
  unit?: QuotaUnit;
  tokensPerAction?: number;
  costPerAction?: number;
  defaultActions?: number | null;
  defaultTokens?: number | null;
  defaultAfter?: ModelChoice;
  defaultAfterTokens?: number | null;
  instanceCap?: { value: number | null; path: string; key: "instanceCapUsd" | "instanceCap" | "instanceCapTokens" };
};
type Desired = {
  groups: DesiredGroup[];
  defaults: { storageMb?: number | null; uploadMb?: number; workspaces?: number | null };
  moreLimitsUrl?: string;
  ai: DesiredAi;
  removeMissing: boolean;
};

const has = Object.hasOwn;
function unknownKeys(keys: string[], allowed: Set<string>, prefix: string, errors: FileIssue[]) {
  for (const k of keys) if (!allowed.has(k) && !k.startsWith("_")) errors.push({ path: `${prefix}${k}`, code: "unknown_field" });
}
type CountFields = {
  storageMb?: unknown;
  uploadMb?: unknown;
  workspaces?: unknown;
  transcribeMinutes?: unknown;
  transcribeMaxMinutes?: unknown;
  publicMinAgeDays?: unknown;
  publicDaily?: unknown;
  aiActions?: unknown;
  aiTokens?: unknown;
  aiAfterTokens?: unknown;
  defaultActions?: unknown;
  defaultTokens?: unknown;
  defaultAfterTokens?: unknown;
};
// A whole number in a range; null when allowed; undefined when absent.
function count(o: CountFields, key: keyof CountFields, path: string, errors: FileIssue[], max: number, nullable = true): number | null | undefined {
  if (!has(o, key)) return undefined;
  const v = nullableNumber.safeParse(o[key]).data;
  if (v === null) {
    if (nullable) return null;
    errors.push({ path, code: "required" });
    return undefined;
  }
  if (v === undefined || !Number.isInteger(v)) {
    errors.push({ path, code: "invalid" });
    return undefined;
  }
  if (v < 0 || v > max) {
    errors.push({ path, code: "out_of_range", max });
    return undefined;
  }
  return v;
}
function modelChoice(v: string | null | undefined, path: string, errors: FileIssue[]): ModelChoice | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "off") return { off: true };
  if (!v.trim() || v.length > 200 || !MODEL_NAME.test(v.trim())) {
    errors.push({ path, code: "invalid" });
    return undefined;
  }
  const s = v.trim();
  const family = s.toLowerCase();
  return isOneOf(MODEL_FAMILIES, family) ? { family } : { model: s };
}

type GroupFields = CountFields & {
  kind?: unknown;
  workspaceGroup?: unknown;
  group?: unknown;
  transcribeLive?: unknown;
  callsMediaServer?: unknown;
  aiAfter?: unknown;
  aiModels?: unknown;
  aiDefault?: unknown;
  aiModel?: unknown;
};

// A plan or an entry of flowplan.groups. `notes`: values that were capped.
async function parseGroup(raw: GroupFields, path: string, plan: boolean, errors: FileIssue[], notes: FileIssue[]): Promise<DesiredGroup | null> {
  const before = errors.length;
  unknownKeys(Object.keys(raw), plan ? PLAN_KEYS : GROUP_KEYS, `${path}.`, errors);
  let kind: Kind = "plan";
  if (plan || has(raw, "kind")) {
    if (!isOneOf(KINDS, raw.kind)) errors.push({ path: `${path}.kind`, code: plan && !has(raw, "kind") ? "required" : "invalid", allowed: [...KINDS] });
    else kind = raw.kind;
  }
  // The group: a directory group by name, or (flowplan.groups only) a
  // workspace group by its workspace's and its own name.
  let target = "",
    name = "";
  if (!plan && has(raw, "workspaceGroup")) {
    const wg = raw.workspaceGroup;
    if (has(raw, "group")) errors.push({ path: `${path}.group`, code: "unknown_field" });
    const workspace = isObj(wg) && text.safeParse(wg.workspace).data?.trim();
    const group = isObj(wg) && text.safeParse(wg.group).data?.trim();
    if (!workspace || !group) errors.push({ path: `${path}.workspaceGroup`, code: "invalid" });
    else {
      unknownKeys(Object.keys(wg), new Set(["workspace", "group"]), `${path}.workspaceGroup.`, errors);
      const found = await orm
        .select({ id: groupsTable.id })
        .from(groupsTable)
        .innerJoin(workspacesTable, eq(workspacesTable.id, groupsTable.workspace_id))
        .where(and(eq(workspacesTable.name, workspace), eq(groupsTable.name, group)))
        .limit(2);
      if (!found.length) errors.push({ path: `${path}.workspaceGroup`, code: "not_found" });
      else if (found.length > 1) errors.push({ path: `${path}.workspaceGroup`, code: "ambiguous" });
      else {
        target = found[0].id;
        name = `${workspace} · ${group}`;
      }
    }
  } else {
    const g = text.safeParse(raw.group).data?.trim().replace(/\s+/g, " ") ?? "";
    if (!has(raw, "group") || raw.group === null) errors.push({ path: `${path}.group`, code: "required" });
    else if (!g || g.length > MAX_DIRECTORY_NAME) errors.push({ path: `${path}.group`, code: "invalid" });
    else {
      target = directoryKey(g);
      name = g;
    }
  }
  const out: DesiredGroup = { path, target, name, kind, extra: {} };
  const storage = count(raw, "storageMb", `${path}.storageMb`, errors, 10_000_000);
  // An add-on of 0 adds nothing: the group sets no storage.
  if (storage !== undefined) out.storageMb = kind === "addon" && storage === 0 ? null : storage;
  // Add-ons have no upload of their own (the key is ignored, a value goes).
  const upload = count(raw, "uploadMb", `${path}.uploadMb`, errors, 100_000_000);
  if (kind === "addon") {
    if (upload !== undefined) out.uploadMb = null;
  } else if (upload !== undefined) {
    if (upload === 0 || upload === null) out.uploadMb = null;
    else if (upload > MAX_UPLOAD_MB) {
      notes.push({ path: `${path}.uploadMb`, code: "capped", max: MAX_UPLOAD_MB });
      out.uploadMb = MAX_UPLOAD_MB;
    } else out.uploadMb = upload;
  }
  const workspaces = count(raw, "workspaces", `${path}.workspaces`, errors, 10_000);
  if (workspaces !== undefined) out.workspaces = workspaces;
  // Transcription and public sharing: only what the entry gives (add-ons too).
  for (const { key, field, max } of EXTRA_LIMITS) {
    if (!has(raw, key)) continue;
    if (field === "liveTranscription" || field === "mediaServer") {
      const v = raw[key];
      if (v === null) out.extra[field] = null;
      else if (v === true || v === "true") out.extra[field] = true;
      else if (v === false || v === "false") out.extra[field] = false;
      else errors.push({ path: `${path}.${key}`, code: "invalid", allowed: ["true", "false"] });
      continue;
    }
    const v = count(raw, key, `${path}.${key}`, errors, max);
    if (v === undefined) continue;
    if (field === "recordingMaxMinutes" && v !== null && v > MAX_RECORDING_MINUTES) {
      notes.push({ path: `${path}.${key}`, code: "capped", max: MAX_RECORDING_MINUTES, value: "minutes" });
      out.extra[field] = MAX_RECORDING_MINUTES;
    } else out.extra[field] = v;
  }
  const actions = count(raw, "aiActions", `${path}.aiActions`, errors, 10_000_000);
  const tokens = count(raw, "aiTokens", `${path}.aiTokens`, errors, MAX_AI_TOKENS);
  // Add-ons: no AI rule unless they bring actions or tokens.
  const ai = kind !== "addon" || (actions ?? 0) > 0 || (tokens ?? 0) > 0;
  if (ai) {
    if (actions !== undefined) out.aiActions = actions;
    if (tokens !== undefined) out.aiTokens = tokens;
    const after = modelChoice(optionalModel.parse(raw.aiAfter), `${path}.aiAfter`, errors);
    if (after) out.aiAfter = after;
    const afterTokens = count(raw, "aiAfterTokens", `${path}.aiAfterTokens`, errors, MAX_AI_TOKENS);
    if (afterTokens !== undefined) out.aiAfterTokens = afterTokens;
    if (has(raw, "aiModels")) {
      if (raw.aiModels === "haiku" || raw.aiModels === "sonnet" || raw.aiModels === "all") out.aiModels = raw.aiModels;
      else errors.push({ path: `${path}.aiModels`, code: "invalid", allowed: ["haiku", "sonnet", "all"] });
    }
    if (has(raw, "aiDefault")) {
      if (!isOneOf(MODEL_DEFAULTS, raw.aiDefault)) errors.push({ path: `${path}.aiDefault`, code: "invalid", allowed: [...MODEL_DEFAULTS] });
      else if (raw.aiModels !== "all" || has(raw, "aiModel")) errors.push({ path: `${path}.aiDefault`, code: "needs_choice" });
      else out.aiDefault = raw.aiDefault;
    }
    if (has(raw, "aiModel")) {
      const m = optionalModel.parse(raw.aiModel);
      if (m === null) out.aiModel = null;
      else if (!m?.trim() || m.length > 200 || !MODEL_NAME.test(m.trim())) errors.push({ path: `${path}.aiModel`, code: "invalid" });
      else out.aiModel = m.trim();
    }
  }
  return errors.length > before ? null : out;
}

async function parseFile({ file }: { file?: unknown }, errors: FileIssue[], notes: FileIssue[]): Promise<Desired | null> {
  let raw = file;
  const source = text.safeParse(file).data;
  if (source !== undefined) {
    if (source.length > MAX_LIMITS_FILE_CHARS) {
      errors.push({ path: "", code: "too_large" });
      return null;
    }
    try {
      raw = JSON.parse(source);
    } catch (error) {
      // JSON.parse names the position, never the content.
      const at = error instanceof Error ? /position (\d+)/.exec(error.message)?.[1] : undefined;
      errors.push({ path: at === undefined ? "" : `line ${source.slice(0, Number(at)).split("\n").length}`, code: "invalid_json" });
      return null;
    }
  }
  if (!isObj(raw)) {
    errors.push({ path: "", code: "invalid" });
    return null;
  }
  unknownKeys(Object.keys(raw), TOP_KEYS, "", errors);
  if (raw.version !== LIMITS_FILE_VERSION) errors.push({ path: "version", code: has(raw, "version") ? "unsupported" : "required" });
  const desired: Desired = { groups: [], defaults: {}, ai: {}, removeMissing: false };
  const readGroups = async (section: { plans?: unknown; groups?: unknown }, key: "plans" | "groups") => {
    const prefix = key === "plans" ? "plans" : "flowplan.groups";
    const entries = section[key];
    if (!Array.isArray(entries)) {
      if (has(section, key)) errors.push({ path: prefix, code: "invalid" });
      return;
    }
    if (entries.length > MAX_PLANS) errors.push({ path: prefix, code: "too_many", max: MAX_PLANS });
    for (const [i, entry] of entries.slice(0, MAX_PLANS).entries()) {
      const path = `${prefix}[${i}]`;
      if (!isObj(entry)) {
        errors.push({ path, code: "invalid" });
        continue;
      }
      const group = await parseGroup(entry, path, key === "plans", errors, notes);
      if (group) desired.groups.push(group);
    }
  };
  await readGroups(raw, "plans");
  if (has(raw, "flowplan") && !isObj(raw.flowplan)) errors.push({ path: "flowplan", code: "invalid" });
  const fp = isObj(raw.flowplan) ? raw.flowplan : {};
  unknownKeys(Object.keys(fp), FLOWPLAN_KEYS, "flowplan.", errors);
  if (has(fp, "removeMissing")) {
    if (fp.removeMissing !== true && fp.removeMissing !== false) errors.push({ path: "flowplan.removeMissing", code: "invalid" });
    else desired.removeMissing = fp.removeMissing;
  }
  await readGroups(fp, "groups");
  // A group once (directory names compared exactly, as the SSO mappings do).
  const seen = new Set<string>();
  for (const g of desired.groups) {
    if (seen.has(g.target)) errors.push({ path: `${g.path}.${g.target.startsWith("dir:") ? "group" : "workspaceGroup"}`, code: "duplicate" });
    seen.add(g.target);
  }
  // The instance's defaults.
  if (has(fp, "defaults") && !isObj(fp.defaults)) errors.push({ path: "flowplan.defaults", code: "invalid" });
  const d = isObj(fp.defaults) ? fp.defaults : {};
  unknownKeys(Object.keys(d), DEFAULTS_KEYS, "flowplan.defaults.", errors);
  const storage = count(d, "storageMb", "flowplan.defaults.storageMb", errors, 10_000_000);
  if (storage !== undefined) desired.defaults.storageMb = storage;
  const upload = count(d, "uploadMb", "flowplan.defaults.uploadMb", errors, 100_000_000, false);
  if (upload !== undefined && upload !== null) {
    if (upload < 1) errors.push({ path: "flowplan.defaults.uploadMb", code: "out_of_range", max: MAX_UPLOAD_MB });
    else if (upload > MAX_UPLOAD_MB) {
      notes.push({ path: "flowplan.defaults.uploadMb", code: "capped", max: MAX_UPLOAD_MB });
      desired.defaults.uploadMb = MAX_UPLOAD_MB;
    } else desired.defaults.uploadMb = upload;
  }
  const workspaces = count(d, "workspaces", "flowplan.defaults.workspaces", errors, 10_000);
  if (workspaces !== undefined) desired.defaults.workspaces = workspaces;
  if (has(fp, "moreLimitsUrl")) {
    const u = fp.moreLimitsUrl === null ? "" : text.safeParse(fp.moreLimitsUrl).data;
    if (u === undefined || u.trim().length > 500 || (u.trim() !== "" && !(/^https?:\/\/\S+$/i.test(u.trim()) && URL.canParse(u.trim())))) errors.push({ path: "flowplan.moreLimitsUrl", code: "invalid_url" });
    else desired.moreLimitsUrl = u.trim();
  }
  // The AI quota.
  if (has(fp, "aiQuota") && !isObj(fp.aiQuota)) errors.push({ path: "flowplan.aiQuota", code: "invalid" });
  const a = isObj(fp.aiQuota) ? fp.aiQuota : {};
  unknownKeys(Object.keys(a), AI_KEYS, "flowplan.aiQuota.", errors);
  if (has(a, "period")) {
    if (isOneOf(QUOTA_PERIODS, a.period)) desired.ai.period = a.period;
    else errors.push({ path: "flowplan.aiQuota.period", code: "invalid", allowed: [...QUOTA_PERIODS] });
  }
  if (has(a, "unit")) {
    if (a.unit === "tokens" || a.unit === "cost") desired.ai.unit = a.unit;
    else errors.push({ path: "flowplan.aiQuota.unit", code: "invalid", allowed: ["tokens", "cost"] });
  }
  if (has(a, "tokensPerAction")) {
    const v = numeric.safeParse(a.tokensPerAction).data;
    if (v === undefined || !Number.isInteger(v) || v < 1 || v > 10_000_000) errors.push({ path: "flowplan.aiQuota.tokensPerAction", code: "out_of_range", max: 10_000_000 });
    else desired.ai.tokensPerAction = v;
  }
  if (has(a, "costPerAction")) {
    const v = numeric.safeParse(a.costPerAction).data;
    if (v === undefined || v <= 0 || v > 1000) errors.push({ path: "flowplan.aiQuota.costPerAction", code: "out_of_range", max: 1000 });
    else desired.ai.costPerAction = v;
  }
  const defaultActions = count(a, "defaultActions", "flowplan.aiQuota.defaultActions", errors, 10_000_000);
  if (defaultActions !== undefined) desired.ai.defaultActions = defaultActions;
  const defaultTokens = count(a, "defaultTokens", "flowplan.aiQuota.defaultTokens", errors, MAX_AI_TOKENS);
  if (defaultTokens !== undefined) desired.ai.defaultTokens = defaultTokens;
  const defaultAfter = modelChoice(optionalModel.parse(a.defaultAfter), "flowplan.aiQuota.defaultAfter", errors);
  if (defaultAfter) desired.ai.defaultAfter = defaultAfter;
  const defaultAfterTokens = count(a, "defaultAfterTokens", "flowplan.aiQuota.defaultAfterTokens", errors, MAX_AI_TOKENS);
  if (defaultAfterTokens !== undefined) desired.ai.defaultAfterTokens = defaultAfterTokens;
  const caps = (["instanceCapUsd", "instanceCap", "instanceCapTokens"] as const).filter((k) => has(a, k));
  if (caps.length > 1) for (const k of caps.slice(1)) errors.push({ path: `flowplan.aiQuota.${k}`, code: "duplicate" });
  if (caps.length) {
    const key = caps[0];
    const v = nullableNumber.safeParse(a[key]).data;
    const path = `flowplan.aiQuota.${key}`;
    if (v === null) desired.ai.instanceCap = { value: null, path, key };
    else if (v === undefined || v < 0 || v > 1e12) errors.push({ path, code: "invalid" });
    else desired.ai.instanceCap = { value: v, path, key };
  }
  return errors.length ? null : desired;
}

// ---- The current state ----

type QuotaState = { limits: QuotaLimits; exempt: boolean; after: string | null; afterKind: string | null; afterLimits?: QuotaLimits | null };
type State = {
  settings: { defaultUserStorageMb: number | null; maxUploadMb: number; defaultUserWorkspaces: number | null; moreLimitsUrl: string };
  limits: Map<string, GroupLimits>;
  quota: Map<string, QuotaState>; // "scope|target"
  models: Map<string, { model: string; kind: string; choice: boolean; smallest: boolean }>; // group targets
  unit: QuotaUnit;
  currency: string;
  prices: AiPrice[];
  provider: { kind: string; model: string } | null;
  options: string[];
  conversion: { period: QuotaPeriod; tokensPerAction: number; costPerAction: number };
  names: Map<string, string>;
};
const storedRate = z.union([numeric, z.literal(Infinity)]);
async function storedConversion() {
  const out: State["conversion"] = { period: "month", tokensPerAction: DEFAULT_TOKENS_PER_ACTION, costPerAction: DEFAULT_COST_PER_ACTION };
  try {
    const [row] = await settingRow(STATE_KEY);
    const v: unknown = row && JSON.parse(row.value);
    if (!isObj(v)) return out;
    if (isOneOf(QUOTA_PERIODS, v.period)) out.period = v.period;
    const tokensPerAction = storedRate.safeParse(v.tokensPerAction).data;
    if (tokensPerAction !== undefined && tokensPerAction >= 1) out.tokensPerAction = tokensPerAction;
    const costPerAction = storedRate.safeParse(v.costPerAction).data;
    if (costPerAction !== undefined && costPerAction > 0) out.costPerAction = costPerAction;
  } catch {}
  return out;
}
async function currentState(): Promise<State> {
  const s = await instanceSettings();
  const q = await quotaSettings();
  const ai = await instanceAiSettings();
  const provider = ai.provider?.model.trim() ? { kind: ai.provider.kind, model: ai.provider.model.trim() } : null;
  const quota = new Map<string, QuotaState>();
  for (const r of await quotaRules(q.unit)) quota.set(`${r.scope}|${r.target}`, { limits: r.limits, exempt: r.exempt, after: r.after ?? null, afterKind: r.afterKind ?? null, afterLimits: r.afterLimits ?? null });
  const models = new Map<string, { model: string; kind: string; choice: boolean; smallest: boolean }>();
  for (const r of await modelRules()) if (r.scope === "group") models.set(r.target, { model: r.model, kind: r.kind, choice: !!r.choice, smallest: r.defaultModel === "smallest" });
  const names = new Map<string, string>();
  const groups = await orm
    .select({ id: groupsTable.id, name: groupsTable.name, workspace: workspacesTable.name })
    .from(groupsTable)
    .leftJoin(workspacesTable, eq(workspacesTable.id, groupsTable.workspace_id));
  for (const g of groups) names.set(g.id, `${g.workspace ?? "–"} · ${g.name}`);
  return {
    settings: { defaultUserStorageMb: s.defaultUserStorageMb ?? null, maxUploadMb: s.maxUploadMb, defaultUserWorkspaces: s.defaultUserWorkspaces ?? null, moreLimitsUrl: s.moreLimitsUrl },
    limits: new Map((await groupLimitRules()).map((r) => [r.target, r.limits])),
    quota,
    models,
    unit: q.unit,
    currency: ai.currency,
    prices: ai.prices,
    provider,
    options: provider ? await instanceModelOptions(provider.kind) : [],
    conversion: await storedConversion(),
    names,
  };
}
const nameOf = (state: State, target: string) => (isDirectoryKey(target) ? directoryName(target) : (state.names.get(target) ?? target));

// ---- Comparing ----

// One change in plain data; the administration words it (components/
// settings/admin/limits-file.tsx). before/after null: not there.
// afterLimit: the continuation's limit in the period (null: unlimited).
export type QuotaSide = { actions: number | null; limit: number | null; period: QuotaPeriod; exempt: boolean; after: string | null; afterLimit?: number | null; otherPeriods: boolean };
export type LimitsChange =
  | { area: "setting"; field: "defaultUserStorageMb" | "maxUploadMb" | "defaultUserWorkspaces" | "moreLimitsUrl" | "unit"; before: number | string | null; after: number | string | null }
  | { area: "limits"; target: string; name: string; field: LimitField | "storageMode"; before: number | string | boolean | null; after: number | string | boolean | null }
  | { area: "limitsRemoved"; target: string; name: string }
  | { area: "quota"; scope: "group" | "default" | "instance" | "role" | "user"; target: string; name: string; before: QuotaSide | null; after: QuotaSide | null; unit: QuotaUnit; currency: string }
  | { area: "model"; target: string; name: string; before: string | null; after: string | null; beforeChoice?: boolean; afterChoice?: boolean; beforeSmallest?: boolean; afterSmallest?: boolean };

type Plan = {
  changes: LimitsChange[];
  writes: {
    settings: Partial<State["settings"]>;
    unit: QuotaUnit | null;
    limits: { target: string; limits: GroupLimits | null }[];
    quota: { scope: string; target: string; rule: { limits: QuotaLimits; exempt: boolean; after: string | null; afterKind: string | null; afterLimits?: QuotaLimits | null } | null }[];
    models: { target: string; model: string | null; kind: string; choice?: boolean; smallest?: boolean }[];
    conversion: { period: QuotaPeriod; tokensPerAction: number; costPerAction: number };
  };
};

const sameLimits = (a: QuotaLimits, b: QuotaLimits) => QUOTA_PERIODS.every((p) => (a[p] ?? null) === (b[p] ?? null));
// `direct`: the file gives tokens (aiTokens), so no actions are shown.
function side(rule: QuotaState | null, period: QuotaPeriod, factor: number, unit: QuotaUnit, direct = false): QuotaSide | null {
  if (!rule) return null;
  const limit = rule.limits[period] ?? null;
  const actions = limit === null || (direct && unit === "tokens") ? null : unit === "tokens" ? Math.round(limit / factor) : Math.round((limit / factor) * 100) / 100;
  const afterLimit = rule.after ? (rule.afterLimits?.[period] ?? null) : null;
  return { actions, limit, period, exempt: rule.exempt, after: rule.after, ...(afterLimit !== null && { afterLimit }), otherPeriods: QUOTA_PERIODS.some((p) => p !== period && rule.limits[p] != null) };
}

async function plan(desired: Desired, state: State, errors: FileIssue[], notes: FileIssue[] = []): Promise<Plan> {
  const changes: LimitsChange[] = [];
  const conversion = {
    period: desired.ai.period ?? state.conversion.period,
    tokensPerAction: desired.ai.tokensPerAction ?? state.conversion.tokensPerAction,
    costPerAction: desired.ai.costPerAction ?? state.conversion.costPerAction,
  };
  const writes: Plan["writes"] = { settings: {}, unit: null, limits: [], quota: [], models: [], conversion };
  const unit = desired.ai.unit ?? state.unit;
  const factor = unit === "tokens" ? conversion.tokensPerAction : conversion.costPerAction;
  // Actions as they were counted before (for the "before" of a change).
  const stateFactor = state.unit === "tokens" ? state.conversion.tokensPerAction : state.conversion.costPerAction;
  const toLimit = (actions: number) => (unit === "tokens" ? Math.round(actions * factor) : Math.round(actions * factor * 100) / 100);
  const needsProvider = (path: string) => {
    if (state.provider) return true;
    errors.push({ path, code: "no_provider" });
    return false;
  };
  // Models the file sets as model rules count as known for "Danach".
  const options = [...new Set([...state.options, ...desired.groups.flatMap((g) => (g.aiModel == null ? [] : [g.aiModel]))])].sort((a, b) => a.localeCompare(b));
  const resolve = (choice: ModelChoice, path: string): string | null | undefined => {
    if ("off" in choice) return null;
    if (!needsProvider(path)) return undefined;
    if ("family" in choice) {
      const m = familyModel(choice.family, options, state.prices);
      if (!m) errors.push({ path, code: "no_family_model", value: choice.family, allowed: options });
      return m ?? undefined;
    }
    if (!options.includes(choice.model)) {
      errors.push({ path, code: "unknown_model", value: choice.model, allowed: options });
      return undefined;
    }
    return choice.model;
  };

  // The unit: cost needs prices; another unit empties the numbers of the
  // rules the file does not set (as Administration → KI → Kontingente).
  if (unit === "cost" && !state.prices.length) errors.push({ path: desired.ai.unit ? "flowplan.aiQuota.unit" : "flowplan.aiQuota", code: "no_prices" });
  const cap = desired.ai.instanceCap;
  if (cap && cap.value !== null) {
    if (cap.key === "instanceCapTokens" && unit !== "tokens") errors.push({ path: cap.path, code: "unit_mismatch", allowed: ["instanceCapUsd", "instanceCap"], value: unit });
    if (cap.key !== "instanceCapTokens" && unit !== "cost") errors.push({ path: cap.path, code: "unit_mismatch", allowed: ["instanceCapTokens"], value: unit });
    if (cap.key === "instanceCapUsd" && state.currency !== "USD") errors.push({ path: cap.path, code: "currency_mismatch", allowed: ["instanceCap"], value: state.currency });
  }
  if (unit !== state.unit) {
    changes.push({ area: "setting", field: "unit", before: state.unit, after: unit });
    writes.unit = unit;
  }

  // The instance's defaults.
  const setting = <K extends keyof State["settings"]>(field: K, value: State["settings"][K] | undefined) => {
    if (value === undefined) return;
    const before = state.settings[field];
    // An empty default and 0 both mean unlimited.
    const norm = (v: number | string | null) => (field !== "maxUploadMb" && field !== "moreLimitsUrl" && (v === null || v === 0) ? 0 : v);
    if (norm(before) === norm(value)) return;
    changes.push({ area: "setting", field, before, after: value });
    writes.settings[field] = value;
  };
  setting("defaultUserStorageMb", desired.defaults.storageMb);
  setting("maxUploadMb", desired.defaults.uploadMb);
  setting("defaultUserWorkspaces", desired.defaults.workspaces);
  setting("moreLimitsUrl", desired.moreLimitsUrl);

  // A quota rule as it should be; undefined: leave it.
  const sameAfterLimits = (a: QuotaLimits | null | undefined, b: QuotaLimits | null | undefined) => sameLimits(a ?? {}, b ?? {});
  const quotaRule = (scope: "group" | "default" | "instance", target: string, name: string, actionsOrLimit: number | null | undefined, after: ModelChoice | undefined, afterPath: string, isLimit = false, direct = false, afterTokens?: { value: number | null | undefined; path: string }) => {
    const key = `${scope}|${target}`;
    const current = state.quota.get(key) ?? null;
    // After a unit change, the stored numbers mean nothing.
    const now = current && unit !== state.unit ? { ...current, limits: {} } : current;
    let afterModel: string | null | undefined = undefined;
    if (after && scope !== "instance") afterModel = resolve(after, afterPath);
    // The continuation's limit: tokens only.
    let afterLimitValue = afterTokens?.value;
    if (afterLimitValue !== undefined && afterLimitValue !== null && unit !== "tokens") {
      errors.push({ path: afterTokens!.path, code: "tokens_need_unit", value: unit, allowed: ["tokens"] });
      afterLimitValue = undefined;
    }
    if (actionsOrLimit === undefined && afterModel === undefined && afterLimitValue === undefined) return;
    // "Danach" alone does not create a rule: a rule without limits would
    // mean no limit for the group.
    if (actionsOrLimit === undefined && !current) return;
    if (actionsOrLimit === null) {
      if (current) {
        changes.push({ area: "quota", scope, target, name, before: side(current, conversion.period, stateFactor, state.unit, direct), after: null, unit, currency: state.currency });
        writes.quota.push({ scope, target, rule: null });
      }
      return;
    }
    const limits: QuotaLimits = actionsOrLimit === undefined ? (now?.limits ?? {}) : cleanLimits({ [conversion.period]: isLimit ? actionsOrLimit : toLimit(actionsOrLimit) }, unit);
    const nextAfter = afterModel !== undefined ? afterModel : (now?.after ?? null);
    const nextKind = afterModel !== undefined ? (afterModel ? state.provider!.kind : null) : (now?.afterKind ?? null);
    // Kept unless the file says; gone without a model to go on with.
    const nextAfterLimits = !nextAfter ? null : afterLimitValue !== undefined ? (afterLimitValue === null ? null : { [conversion.period]: afterLimitValue }) : unit === state.unit ? (now?.afterLimits ?? null) : null;
    const next = { limits, exempt: actionsOrLimit === undefined ? !!now?.exempt : false, after: nextAfter, afterKind: nextKind, afterLimits: nextAfterLimits };
    if (now && current && sameLimits(now.limits, next.limits) && now.exempt === next.exempt && now.after === next.after && (now.after === null || now.afterKind === next.afterKind) && (now.after === null || sameAfterLimits(now.afterLimits, next.afterLimits)) && unit === state.unit) return;
    changes.push({
      area: "quota",
      scope,
      target,
      name,
      before: side(current, conversion.period, stateFactor, state.unit, direct),
      after: side(next, conversion.period, factor, unit, direct),
      unit,
      currency: state.currency,
    });
    writes.quota.push({ scope, target, rule: next });
  };
  // aiTokens (or defaultTokens) and aiActions to the amount of a rule:
  // tokens directly with the unit "tokens" (and they win over actions,
  // with a note); with the unit "cost" tokens alone are an error, and next
  // to actions they are left out (a note). null removes, in any unit.
  const amount = (actions: number | null | undefined, tokens: number | null | undefined, path: string, actionsKey: string, tokensKey: string) => {
    if (tokens === undefined) return { value: actions, isLimit: false, direct: false };
    if (tokens === null) return { value: actions === undefined ? null : actions, isLimit: false, direct: actions === undefined };
    if (unit === "tokens") {
      if (actions !== undefined) notes.push({ path: `${path}.${actionsKey}`, code: "tokens_win", value: tokensKey });
      return { value: tokens, isLimit: true, direct: true };
    }
    if (actions === undefined) {
      errors.push({ path: `${path}.${tokensKey}`, code: "tokens_need_unit", value: unit, allowed: ["tokens"] });
      return { value: undefined, isLimit: false, direct: false };
    }
    notes.push({ path: `${path}.${tokensKey}`, code: "tokens_ignored", value: unit });
    return { value: actions, isLimit: false, direct: false };
  };
  const defaults = amount(desired.ai.defaultActions, desired.ai.defaultTokens, "flowplan.aiQuota", "defaultActions", "defaultTokens");
  quotaRule("default", "", "", defaults.value, desired.ai.defaultAfter, "flowplan.aiQuota.defaultAfter", defaults.isLimit, defaults.direct, { value: desired.ai.defaultAfterTokens, path: "flowplan.aiQuota.defaultAfterTokens" });
  if (cap) quotaRule("instance", "", "", cap.value, undefined, cap.path, true);

  // The groups.
  const inFile = new Set<string>();
  for (const g of desired.groups) {
    inFile.add(g.target);
    // Limits: the stored row with the file's values.
    const current = state.limits.get(g.target) ?? null;
    const given: GroupLimits = { storageMb: g.storageMb, uploadMb: g.uploadMb, workspaces: g.workspaces, ...g.extra };
    const touched = LIMIT_FIELDS.some((f) => given[f] !== undefined);
    if (touched) {
      const next: GroupLimits = { ...current };
      LIMIT_FIELDS.forEach(<K extends LimitField>(field: K) => {
        const v = given[field];
        if (v === null) delete next[field];
        else if (v !== undefined) next[field] = v;
      });
      if (g.kind === "addon") next.storageMode = "add";
      else delete next.storageMode;
      // No row yet and nothing to set: none is created.
      const empty = !LIMIT_FIELDS.some((k) => next[k] !== undefined && next[k] !== null);
      if ((current || !empty) && JSON.stringify(normalizeGroupLimits(current ?? {})) !== JSON.stringify(normalizeGroupLimits(next))) {
        for (const field of [...LIMIT_FIELDS, "storageMode"] as const) {
          const before = current?.[field] ?? null;
          const after = next[field] ?? null;
          if (before !== after) changes.push({ area: "limits", target: g.target, name: g.name, field, before, after });
        }
        writes.limits.push({ target: g.target, limits: next });
      }
    }
    const ai = amount(g.aiActions, g.aiTokens, g.path, "aiActions", "aiTokens");
    quotaRule("group", g.target, g.name, ai.value, g.aiAfter, `${g.path}.aiAfter`, ai.isLimit, ai.direct, { value: g.aiAfterTokens, path: `${g.path}.aiAfterTokens` });
    // The model rule.
    let model: string | null | undefined = undefined;
    // "all": up to the most capable, the person's choice (#538).
    let choice = false;
    if (g.aiModel !== undefined) {
      if (g.aiModel === null) model = null;
      else if (needsProvider(`${g.path}.aiModel`)) model = g.aiModel;
    } else if (g.aiModels) {
      const path = `${g.path}.aiModels`;
      if (needsProvider(path)) {
        const m = g.aiModels === "all" ? allModel(options, state.prices) : familyModel(g.aiModels, options, state.prices);
        if (!m) errors.push({ path, code: "no_family_model", value: g.aiModels, allowed: options });
        else {
          model = m;
          choice = g.aiModels === "all";
        }
      }
    }
    if (model !== undefined) {
      const cur = state.models.get(g.target) ?? null;
      const active = cur && state.provider && cur.kind === state.provider.kind ? cur.model : null;
      // The default of the choice: from the file, else as the rule has it
      // (a new rule, or one without the choice: the most capable).
      const smallest = model !== null && choice && (g.aiDefault ? g.aiDefault === "smallest" : !!cur?.choice && cur.smallest);
      const curSmallest = !!cur?.choice && cur.smallest;
      if (model === null ? cur !== null : !(active === model && cur!.choice === choice && curSmallest === smallest)) {
        changes.push({
          area: "model",
          target: g.target,
          name: g.name,
          before: cur ? cur.model : null,
          after: model,
          ...(!!cur?.choice && { beforeChoice: true }),
          ...(model !== null && choice && { afterChoice: true }),
          ...(curSmallest && { beforeSmallest: true }),
          ...(smallest && { afterSmallest: true }),
        });
        writes.models.push({ target: g.target, model, kind: state.provider?.kind ?? "", choice: model !== null && choice, smallest });
      }
    }
  }
  // With "removeMissing": directory groups that are not in the file.
  if (desired.removeMissing) {
    for (const target of state.limits.keys())
      if (isDirectoryKey(target) && !inFile.has(target)) {
        changes.push({ area: "limitsRemoved", target, name: nameOf(state, target) });
        writes.limits.push({ target, limits: null });
      }
    for (const [key, rule] of state.quota) {
      const [scope, target] = [key.slice(0, key.indexOf("|")), key.slice(key.indexOf("|") + 1)];
      if (scope === "group" && isDirectoryKey(target) && !inFile.has(target)) {
        changes.push({ area: "quota", scope: "group", target, name: nameOf(state, target), before: side(rule, conversion.period, stateFactor, state.unit), after: null, unit, currency: state.currency });
        writes.quota.push({ scope, target, rule: null });
      }
    }
    for (const [target, m] of state.models)
      if (isDirectoryKey(target) && !inFile.has(target)) {
        changes.push({ area: "model", target, name: nameOf(state, target), before: m.model, after: null, ...(m.choice && { beforeChoice: true }), ...(m.choice && m.smallest && { beforeSmallest: true }) });
        writes.models.push({ target, model: null, kind: m.kind });
      }
  }
  // Another unit: the numbers of every rule the file leaves alone go.
  if (unit !== state.unit) {
    const written = new Set(writes.quota.map((w) => `${w.scope}|${w.target}`));
    for (const [key, rule] of state.quota) {
      if (written.has(key) || !QUOTA_PERIODS.some((p) => rule.limits[p] != null || rule.afterLimits?.[p] != null)) continue;
      const [scope, target] = [key.slice(0, key.indexOf("|")), key.slice(key.indexOf("|") + 1)];
      if (!isOneOf(QUOTA_SCOPES, scope)) throw new Error("Invalid quota scope");
      const next = { ...rule, limits: {}, afterLimits: null };
      changes.push({ area: "quota", scope, target, name: scope === "group" ? nameOf(state, target) : scope === "user" ? ((await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, target)).limit(1))[0]?.name ?? target) : target, before: side(rule, conversion.period, stateFactor, state.unit), after: side(next, conversion.period, factor, unit), unit, currency: state.currency });
      writes.quota.push({ scope, target, rule: next });
    }
  }
  return { changes, writes };
}
// ---- Import ----

export type LimitsImportResult = { ok: boolean; dryRun: boolean; applied: boolean; errors: FileIssue[]; errorCount: number; notes: FileIssue[]; changes: LimitsChange[] };

// admin.limitsImport { file, dryRun }: the file as text or as an object.
export async function importLimitsFile(user: Identity, input: { file?: unknown; dryRun?: unknown }): Promise<LimitsImportResult> {
  requireAdmin(user);
  const dryRun = input.dryRun !== false;
  const errors: FileIssue[] = [];
  const notes: FileIssue[] = [];
  const desired = await parseFile(input, errors, notes);
  const state = await currentState();
  const result = desired ? await plan(desired, state, errors, notes) : null;
  const done = (applied: boolean): LimitsImportResult => ({ ok: !errors.length, dryRun, applied, errors: errors.slice(0, MAX_ERRORS), errorCount: errors.length, notes, changes: errors.length ? [] : (result?.changes ?? []) });
  if (errors.length || !result || dryRun) {
    if (!dryRun && errors.length) throw new HttpError(400, "Die Datei enthält Fehler – nichts wurde geändert.");
    return done(false);
  }
  if (!result.changes.length) {
    // Nothing differs; the conversion is remembered for the export.
    await saveConversion(result.writes.conversion);
    return done(false);
  }
  await transaction(async () => {
    const w = result.writes;
    if (Object.keys(w.settings).length) await saveInstanceSettings(w.settings);
    if (w.unit) {
      const q = await quotaSettings();
      await saveSetting("aiQuota", JSON.stringify({ ...q, unit: w.unit }));
    }
    const now = Date.now();
    for (const l of w.limits) {
      const gl = groupLimitsTable;
      if (l.limits === null) await orm.delete(gl).where(eq(gl.target, l.target));
      else await upsertGroupLimits(l.target, JSON.stringify(normalizeGroupLimits(l.limits)), now);
    }
    for (const q of w.quota) {
      const qr = aiQuotaRulesTable;
      if (q.rule === null) await orm.delete(qr).where(and(eq(qr.scope, q.scope), eq(qr.target, q.target)));
      else
        await orm
          .insert(qr)
          .values({
            scope: q.scope,
            target: q.target,
            exempt: q.rule.exempt ? 1 : 0,
            limits: JSON.stringify(q.rule.limits),
            after_model: q.rule.after,
            after_kind: q.rule.after ? q.rule.afterKind : null,
            after_limits: q.rule.after && q.rule.afterLimits && Object.keys(q.rule.afterLimits).length ? JSON.stringify(q.rule.afterLimits) : null,
            updated_at: now,
          })
          .onConflictDoUpdate({
            target: [qr.scope, qr.target],
            set: {
              exempt: sql`excluded.exempt`,
              limits: sql`excluded.limits`,
              after_model: sql`excluded.after_model`,
              after_kind: sql`excluded.after_kind`,
              after_limits: sql`excluded.after_limits`,
              updated_at: sql`excluded.updated_at`,
            },
          });
    }
    for (const m of w.models) {
      const mr = aiModelRulesTable;
      if (m.model === null) await orm.delete(mr).where(and(eq(mr.scope, "group"), eq(mr.target, m.target)));
      else
        await orm
          .insert(mr)
          .values({ scope: "group", target: m.target, model: m.model, kind: m.kind, choice: m.choice ? 1 : 0, default_model: m.choice && m.smallest ? "smallest" : null, updated_at: now })
          .onConflictDoUpdate({
            target: [mr.scope, mr.target],
            set: { model: sql`excluded.model`, kind: sql`excluded.kind`, choice: sql`excluded.choice`, default_model: sql`excluded.default_model`, updated_at: sql`excluded.updated_at` },
          });
    }
    await saveConversion(w.conversion);
    // Every change in the activity log.
    for (const c of result.changes) await audit(user.id, "admin.limitsImport", "target" in c && c.target ? c.target : "instance", JSON.stringify(c));
  }, user);
  return done(true);
}
async function saveConversion(c: Plan["writes"]["conversion"]) {
  const value = JSON.stringify(c);
  const [row] = await settingRow(STATE_KEY);
  if (row?.value !== value) await saveSetting(STATE_KEY, value);
}
// One row of instance_settings, and its upsert.
const settingRow = (key: string) => orm.select({ value: instanceSettingsTable.value }).from(instanceSettingsTable).where(eq(instanceSettingsTable.key, key)).limit(1);
const saveSetting = (key: string, value: string) =>
  orm.insert(instanceSettingsTable).values({ key, value }).onConflictDoUpdate({ target: instanceSettingsTable.key, set: { value: sql`excluded.value` } });

// ---- Export ----

// admin.limitsExport: the current settings as a file of this format.
export async function exportLimitsFile(user: Identity) {
  requireAdmin(user);
  const state = await currentState();
  const { period, tokensPerAction, costPerAction } = state.conversion;
  const factor = state.unit === "tokens" ? tokensPerAction : costPerAction;
  const skipped: string[] = [];
  const toActions = (limit: number, what: string) => {
    const exact = state.unit === "tokens" ? limit / factor : Math.round((limit / factor) * 1e6) / 1e6;
    const n = Math.round(exact);
    if (Math.abs(exact - n) > 1e-6) skipped.push(`${what}: ${limit} ${state.unit === "tokens" ? "tokens" : state.currency} → ${n} actions (rounded)`);
    return n;
  };
  // The continuation's limit as aiAfterTokens (tokens, the export's period).
  const afterLimitOf = (q: QuotaState, what: string, set: (v: number) => void) => {
    if (!q.after || !q.afterLimits) return;
    const others = QUOTA_PERIODS.filter((p) => p !== period && q.afterLimits?.[p] != null);
    if (others.length) skipped.push(`${what}: limits after the quota per ${others.join(", ")} (only "${period}" is exported)`);
    const v = q.afterLimits[period];
    if (v == null) return;
    if (state.unit === "tokens") set(v);
    else skipped.push(`${what}: limit after the quota in ${state.currency} (only tokens are exported)`);
  };
  const modelName = (m: string) => {
    for (const f of MODEL_FAMILIES) if (familyModel(f, state.options, state.prices) === m) return f;
    return m;
  };
  type GroupEntry = {
    kind: Kind;
    aiAfter?: string;
    aiAfterTokens?: number;
    aiTokens?: number;
    aiActions?: number;
    aiModels?: DesiredGroup["aiModels"];
    aiDefault?: ModelDefault;
    aiModel?: string;
  } & Partial<Record<"storageMb" | "uploadMb" | "workspaces", number>> & Partial<Record<(typeof EXTRA_LIMITS)[number]["key"], number | boolean>>;
  // A group's fields; null when the group has nothing to say.
  const groupEntry = (target: string, what: string) => {
    const l = state.limits.get(target);
    const entry: GroupEntry = { kind: l?.storageMode === "add" ? "addon" : "plan" };
    if (l) for (const k of ["storageMb", "uploadMb", "workspaces"] as const) if (l[k] != null) entry[k] = l[k];
    if (l) for (const { key, field } of EXTRA_LIMITS) if (l[field] != null) entry[key] = l[field];
    const q = state.quota.get(`group|${target}`);
    if (q) {
      if (q.exempt) skipped.push(`${what}: AI quota exempt (not representable)`);
      else {
        const others = QUOTA_PERIODS.filter((p) => p !== period && q.limits[p] != null);
        if (others.length) skipped.push(`${what}: AI limits per ${others.join(", ")} (only "${period}" is exported)`);
        // Tokens directly with the unit "tokens" (aiTokens), actions with cost.
        if (q.limits[period] != null) {
          if (state.unit === "tokens") entry.aiTokens = q.limits[period];
          else entry.aiActions = toActions(q.limits[period], what);
        }
        if (q.limits[period] != null || q.after) entry.aiAfter = q.after && state.provider && q.afterKind === state.provider.kind ? modelName(q.after) : "off";
        afterLimitOf(q, what, (v) => (entry.aiAfterTokens = v));
      }
    }
    const m = state.models.get(target);
    if (m) {
      if (!state.provider || m.kind !== state.provider.kind) skipped.push(`${what}: model rule for another provider (${m.kind})`);
      else {
        const f = modelName(m.model);
        // "all" is the choice up to the most capable (#538); a fixed rule
        // of the most capable model stays an explicit aiModel.
        if (m.choice && m.model === allModel(state.options, state.prices)) {
          entry.aiModels = "all";
          // Only when it is not the default ("largest").
          if (m.smallest) entry.aiDefault = "smallest";
        } else if (!m.choice && (f === "haiku" || f === "sonnet")) entry.aiModels = f;
        else {
          entry.aiModel = m.model;
          if (m.choice) skipped.push(`${what}: "up to ${m.model}, your choice" (exported as exactly this model)`);
        }
      }
    }
    // An add-on with AI actions keeps its kind; one without anything: none.
    return Object.keys(entry).length > 1 ? entry : null;
  };
  const targets = new Set<string>([...state.limits.keys(), ...[...state.quota.keys()].filter((k) => k.startsWith("group|")).map((k) => k.slice(6)), ...state.models.keys()]);
  const plans: (GroupEntry & { group: string })[] = [];
  const groups: (GroupEntry & { workspaceGroup: { workspace: string; group: string } })[] = [];
  for (const target of [...targets].sort((a, b) => nameOf(state, a).localeCompare(nameOf(state, b)))) {
    if (isDirectoryKey(target)) {
      const e = groupEntry(target, directoryName(target));
      if (e) plans.push({ group: directoryName(target), ...e });
      continue;
    }
    // A workspace group: by its workspace's and its own name, if unique.
    const [g] = await orm
      .select({ name: groupsTable.name, workspace: workspacesTable.name })
      .from(groupsTable)
      .leftJoin(workspacesTable, eq(workspacesTable.id, groupsTable.workspace_id))
      .where(eq(groupsTable.id, target))
      .limit(1);
    if (!g || !g.workspace) {
      skipped.push(`${target}: deleted group`);
      continue;
    }
    const [same] = await orm
      .select({ n: countRows() })
      .from(groupsTable)
      .innerJoin(workspacesTable, eq(workspacesTable.id, groupsTable.workspace_id))
      .where(and(eq(workspacesTable.name, g.workspace), eq(groupsTable.name, g.name)));
    if (Number(same?.n) > 1) {
      skipped.push(`${g.workspace} · ${g.name}: workspace group name not unique`);
      continue;
    }
    const e = groupEntry(target, `${g.workspace} · ${g.name}`);
    if (e) groups.push({ workspaceGroup: { workspace: g.workspace, group: g.name }, ...e });
  }
  for (const [key] of state.quota) if (key.startsWith("role|") || key.startsWith("user|")) skipped.push(`AI rule ${key.startsWith("role|") ? `for role ${key.slice(5)}` : "for a single person"} (not part of the file)`);
  for (const r of await modelRules()) if (r.scope !== "group") skipped.push(`model rule ${r.scope === "role" ? `for role ${r.target}` : "for a single person"} (not part of the file)`);
  const def = state.quota.get("default|");
  const inst = state.quota.get("instance|");
  type ExportQuota = Omit<DesiredAi, "instanceCap" | "defaultAfter"> & { defaultAfter?: string }
    & Partial<Record<NonNullable<DesiredAi["instanceCap"]>["key"], number>>;
  const aiQuota: ExportQuota = { period, unit: state.unit, ...(state.unit === "tokens" ? { tokensPerAction } : { costPerAction }) };
  for (const [what, r] of [["default", def], ["instance ceiling", inst]] as const) {
    const others = r ? QUOTA_PERIODS.filter((p) => p !== period && r.limits[p] != null) : [];
    if (others.length) skipped.push(`AI ${what}: limits per ${others.join(", ")} (only "${period}" is exported)`);
  }
  if (def) {
    if (def.limits[period] != null) {
      if (state.unit === "tokens") aiQuota.defaultTokens = def.limits[period];
      else aiQuota.defaultActions = toActions(def.limits[period], "default");
    }
    aiQuota.defaultAfter = def.after && state.provider && def.afterKind === state.provider.kind ? modelName(def.after) : "off";
    afterLimitOf(def, "default", (v) => (aiQuota.defaultAfterTokens = v));
  }
  if (inst && inst.limits[period] != null) {
    const v = inst.limits[period];
    if (state.unit === "tokens") aiQuota.instanceCapTokens = v;
    else if (state.currency === "USD") aiQuota.instanceCapUsd = v;
    else aiQuota.instanceCap = v;
  }
  return {
    version: LIMITS_FILE_VERSION,
    _exportedAt: new Date().toISOString(),
    plans,
    flowplan: {
      defaults: {
        storageMb: state.settings.defaultUserStorageMb ?? 0,
        uploadMb: state.settings.maxUploadMb,
        ...(state.settings.defaultUserWorkspaces !== null && { workspaces: state.settings.defaultUserWorkspaces }),
      },
      aiQuota,
      moreLimitsUrl: state.settings.moreLimitsUrl,
      removeMissing: false,
      ...(!!groups.length && { groups }),
    },
    ...(!!skipped.length && { _skipped: skipped }),
  };
}
