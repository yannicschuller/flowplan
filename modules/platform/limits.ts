// Limits and switches of workflows (docs/specs/workflows.md §12):
// environment variables are the defaults, values stored by an
// administrator (instance setting `workflowLimits`) take precedence; a
// workflow may set lower values for itself, never higher ones.
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { audit, writeGeneration } from "@/modules/platform/db";
import { orm } from "./orm";
import { instanceSettingsTable } from "./db-schema/instance-settings";

const LIMITS = {
  runsPerMinute: { env: "FLOWPLAN_WORKFLOW_RUNS_PER_MINUTE", fallback: 60, min: 1, max: 1000 },
  workspaceRunsPerMinute: { env: "FLOWPLAN_WORKFLOW_WORKSPACE_RUNS_PER_MINUTE", fallback: 600, min: 1, max: 10_000 },
  stepsPerRun: { env: "FLOWPLAN_WORKFLOW_STEPS_PER_RUN", fallback: 200, min: 10, max: 2000 },
  cascadeDepth: { env: "FLOWPLAN_WORKFLOW_CASCADE_DEPTH", fallback: 5, min: 1, max: 10 },
  foreachMax: { env: "FLOWPLAN_WORKFLOW_FOREACH_MAX", fallback: 100, min: 1, max: 1000 },
  aiTokensPerDay: { env: "FLOWPLAN_WORKFLOW_AI_TOKENS_PER_DAY", fallback: 100_000, min: 0, max: 100_000_000 },
  mailsPerDay: { env: "FLOWPLAN_WORKFLOW_MAILS_PER_DAY", fallback: 100, min: 0, max: 10_000 },
  // "PDF erzeugen" (#1207): PDFs per workspace and hour, from all its workflows.
  pdfsPerHour: { env: "FLOWPLAN_WORKFLOW_PDFS_PER_HOUR", fallback: 60, min: 0, max: 10_000 },
  runDays: { env: "FLOWPLAN_WORKFLOW_RUN_DAYS", fallback: 30, min: 1, max: 365 },
  maxWaitDays: { env: "FLOWPLAN_WORKFLOW_MAX_WAIT_DAYS", fallback: 365, min: 1, max: 3650 },
  activePerWorkspace: { env: "FLOWPLAN_WORKFLOW_ACTIVE_PER_WORKSPACE", fallback: 100, min: 1, max: 10_000 },
  workers: { env: "FLOWPLAN_WORKFLOW_WORKERS", fallback: 4, min: 1, max: 64 },
  // Not in the table of §12: further limits of §8.8/§9.10 as constants.
  testRunsPerMinute: { env: "FLOWPLAN_WORKFLOW_TEST_RUNS_PER_MINUTE", fallback: 10, min: 1, max: 1000 },
  parallelRuns: { env: "FLOWPLAN_WORKFLOW_PARALLEL_RUNS", fallback: 10, min: 1, max: 100 },
  runsPerWorkflow: { env: "FLOWPLAN_WORKFLOW_RUNS_KEPT", fallback: 10_000, min: 100, max: 1_000_000 },
} as const;
const SWITCHES = {
  enabled: { env: "FLOWPLAN_WORKFLOWS", fallback: true },
  http: { env: "FLOWPLAN_WORKFLOW_HTTP", fallback: true },
  httpAllowPrivate: { env: "FLOWPLAN_WORKFLOW_HTTP_ALLOW_PRIVATE", fallback: false },
  externalMail: { env: "FLOWPLAN_WORKFLOW_EXTERNAL_MAIL", fallback: true },
  // E-mail to outside addresses that come from a placeholder or a property
  // (a form answer, an e-mail's sender, an AI answer), not written in the
  // node: off unless allowed. Instances whose workflows used it before keep
  // it (modules/api/data-steps.ts, WORKFLOW_DYNAMIC_MAIL_STEP).
  externalMailDynamic: { env: "FLOWPLAN_WORKFLOW_EXTERNAL_MAIL_DYNAMIC", fallback: false },
} as const;
export type WorkflowLimitName = keyof typeof LIMITS;
export type WorkflowSwitchName = keyof typeof SWITCHES;
export type WorkflowLimits = Record<WorkflowLimitName, number> & Record<WorkflowSwitchName, boolean> & { httpHosts: string[] };

const boolEnv = (raw: string | undefined, fallback: boolean) => {
  if (raw === undefined || raw.trim() === "") return fallback;
  return !/^(off|false|0|no)$/i.test(raw.trim());
};
// The defaults from the environment (invalid values fall back to the standard).
export function envLimits(env: Record<string, string | undefined> = process.env): WorkflowLimits {
  const limit = (l: (typeof LIMITS)[WorkflowLimitName]) => {
    const n = Number(env[l.env]);
    return env[l.env] && Number.isInteger(n) && n >= l.min && n <= l.max ? n : l.fallback;
  };
  const flag = (s: (typeof SWITCHES)[WorkflowSwitchName]) => boolEnv(env[s.env], s.fallback);
  return {
    runsPerMinute: limit(LIMITS.runsPerMinute),
    workspaceRunsPerMinute: limit(LIMITS.workspaceRunsPerMinute),
    stepsPerRun: limit(LIMITS.stepsPerRun),
    cascadeDepth: limit(LIMITS.cascadeDepth),
    foreachMax: limit(LIMITS.foreachMax),
    aiTokensPerDay: limit(LIMITS.aiTokensPerDay),
    mailsPerDay: limit(LIMITS.mailsPerDay),
    pdfsPerHour: limit(LIMITS.pdfsPerHour),
    runDays: limit(LIMITS.runDays),
    maxWaitDays: limit(LIMITS.maxWaitDays),
    activePerWorkspace: limit(LIMITS.activePerWorkspace),
    workers: limit(LIMITS.workers),
    testRunsPerMinute: limit(LIMITS.testRunsPerMinute),
    parallelRuns: limit(LIMITS.parallelRuns),
    runsPerWorkflow: limit(LIMITS.runsPerWorkflow),
    enabled: flag(SWITCHES.enabled),
    http: flag(SWITCHES.http),
    httpAllowPrivate: flag(SWITCHES.httpAllowPrivate),
    externalMail: flag(SWITCHES.externalMail),
    externalMailDynamic: flag(SWITCHES.externalMailDynamic),
    httpHosts: (env.FLOWPLAN_WORKFLOW_HTTP_HOSTS || "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
  };
}

// What an administrator may store (all optional: unset follows the environment).
export const workflowLimitsSchema = z
  .object({
    ...Object.fromEntries(Object.entries(LIMITS).map(([name, l]) => [name, z.number().int().min(l.min).max(l.max).nullable().optional()])),
    ...Object.fromEntries(Object.keys(SWITCHES).filter((n) => n !== "httpAllowPrivate").map((name) => [name, z.boolean().nullable().optional()])),
    httpHosts: z.array(z.string().trim().toLowerCase().max(253)).max(200).nullable().optional(),
  })
  .strict();
export type StoredWorkflowLimits = z.infer<typeof workflowLimitsSchema>;

export async function storedWorkflowLimits(): Promise<StoredWorkflowLimits> {
  try {
    const [row] = await orm.select({ value: instanceSettingsTable.value }).from(instanceSettingsTable).where(eq(instanceSettingsTable.key, "workflowLimits"));
    const parsed = workflowLimitsSchema.safeParse(row ? JSON.parse(row.value) : {});
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}
// The stored limits and switches (null follows the environment); fields
// not given keep their value. Also the instance settings file's
// "instance.workflowLimits" (modules/admin-console/settings-file.ts).
export async function saveWorkflowLimits(actorId: string, raw: Parameters<typeof workflowLimitsSchema.parse>[0]) {
  const next = workflowLimitsSchema.parse(raw);
  const merged = { ...(await storedWorkflowLimits()), ...next };
  await orm
    .insert(instanceSettingsTable)
    .values({ key: "workflowLimits", value: JSON.stringify(merged) })
    .onConflictDoUpdate({ target: instanceSettingsTable.key, set: { value: sql`excluded.value` } });
  await audit(actorId, "admin.workflowLimits", "", JSON.stringify(next).slice(0, 500));
  // Decided by an administrator: the update's notice has done its job.
  if ("externalMailDynamic" in next) await orm.delete(instanceSettingsTable).where(eq(instanceSettingsTable.key, "workflowMailMigration"));
}

// The limits in force: stored values over the environment's. `cached`: the
// queue's hot path (modules/workflows/queue.ts) takes the value of the last
// CACHE_MS as long as nothing was written through this process (a write
// moves writeGeneration(); another instance's change shows after CACHE_MS).
// Reading the environment and the setting on every round of the queue cost
// more than the round itself.
const CACHE_MS = 2_000;
const cache: typeof globalThis & { flowplanWorkflowLimits?: { at: number; generation: number; value: WorkflowLimits } } = globalThis;
export async function workflowLimits(options: { cached?: boolean } = {}): Promise<WorkflowLimits> {
  const hit = cache.flowplanWorkflowLimits;
  if (options.cached && hit && hit.generation === writeGeneration() && performance.now() - hit.at < CACHE_MS) return hit.value;
  const generation = writeGeneration();
  const base = envLimits();
  const stored = await storedWorkflowLimits();
  const out: WorkflowLimits & Record<string, WorkflowLimits[keyof WorkflowLimits]> = { ...base };
  for (const [k, v] of Object.entries(stored)) if (v !== null && v !== undefined) out[k] = v;
  cache.flowplanWorkflowLimits = { at: performance.now(), generation, value: out };
  return out;
}
// A workflow's own lower value, never a higher one.
export const lower = (instance: number, own: number | undefined) => (own && own < instance ? own : instance);
export const LIMIT_RANGES = LIMITS;
