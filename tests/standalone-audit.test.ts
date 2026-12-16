// A standalone import of a module that audits a security-relevant
// action must also register the security-events audit listener
// (modules/auth/security-events.ts, onAudit in modules/platform/db.ts)
// as a side effect of its own imports, or its audit entries never
// become security events for a caller that imports only that module.
// Cutting ai/settings' checkAiUrl out of ai/transport (which reached
// the listener via the safe fetch) and contacts-ldap's adminUserIds
// out of auth/auth (which reached it directly) dropped that
// registration in the reverted cut 7c5d787b8, while the production
// entry points kept registering it and masked the loss there.
//
// Only the two paths with an actual mapped audit contract are guarded:
// ai/settings audits "admin.ai" and contacts/contacts-ldap audits
// "contacts.ldap.import"/"contacts.ldap.unsubscribe", both mapped to
// an admin.settings security event in security-events.ts. Modules
// whose own audit actions are unmapped (ai/quota's admin.aiQuotas,
// ai/admin-rule's admin.aiRule, instance-banners' admin.banner.*) or
// that audit nothing (the journal readers, auth/sso-group-report) get
// no such guard: pinning their imports would invent a contract.
//
// Each case runs in its own child process
// (tests/helpers/standalone-audit-child.ts) importing only its target
// and asserts a recorded admin.settings security event from that
// target's own mapped audit only, against a baseline that records
// none: for AI settings a rejected non-admin saveInstanceAi followed
// by an admin save (the public operation audits "admin.ai" itself);
// for contacts-ldap an unmapped audit emission followed by an
// isolated "contacts.ldap.import" emission, its public operations
// needing a contacts database and a live directory. No exact list of
// registered listeners is asserted, so unrelated listeners may come
// and go freely.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CASES = [
  { target: "modules/ai/settings.ts", action: "admin.ai" },
  { target: "modules/contacts/contacts-ldap.ts", action: "contacts.ldap.import" },
] as const;

type StandaloneResult = { target: string; action: string; baseline: number; mapped: number; rejected: boolean };

function assertChildIsolated() {
  const helper = readFileSync(join(resolve(import.meta.dirname, ".."), "tests/helpers/standalone-audit-child.ts"), "utf8");
  assert.equal(
    helper.split("await import").length - 1,
    1,
    "the child must run exactly one dynamic import: its target, after which it may only emit audits",
  );
  assert.ok(!helper.includes("auth/security-events"), "the child must not preload the security-events listener");
  assert.ok(!helper.includes("security-detect"), "the child must not load the detection rules itself");
  assert.ok(!helper.includes("safe-fetch"), "the child must not load the safe fetch itself");
  assert.ok(!helper.includes("modules/api/data-steps"), "the child must not load the real data steps, which could mask a lost registration");
  assert.ok(!helper.includes("cleanup"), "the child must not load the test helper");
  assert.ok(!helper.includes("instrumentation"), "the child must not load the server instrumentation");
  const registeredAt = helper.indexOf("registerDataSteps({");
  const targetAt = helper.indexOf("await import");
  assert.ok(registeredAt >= 0 && targetAt > registeredAt, "the child must register its no-op data steps before importing the target");
}

function runStandaloneChild({ target, action }: (typeof CASES)[number]): StandaloneResult {
  assertChildIsolated();
  // This exact recorded path is the only one cleaned up below.
  const dir = mkdtempSync(join(tmpdir(), "flowplan-standalone-audit-"));
  try {
    // A fresh process on its own SQLite data folder: no PostgreSQL or
    // other real database of this test process leaks in.
    const env: NodeJS.ProcessEnv = { ...process.env, FLOWPLAN_DATA_DIR: dir, FLOWPLAN_SECURITY_LOG: "off" };
    delete env.DATABASE_URL;
    delete env.DATABASE_SESSION_URL;
    delete env.FLOWPLAN_PG_SCHEMA;
    // The AI case saves with no provider: no environment default may
    // supply one (or a key) in this process.
    for (const key of Object.keys(env)) if (key.startsWith("FLOWPLAN_AI") || key === "OLLAMA_URL") delete env[key];
    let out: string;
    try {
      // Synchronous: returns only once the child has closed with its
      // output drained to the pipe, and kills it after the timeout.
      out = execFileSync(process.execPath, ["--import", "tsx", "tests/helpers/standalone-audit-child.ts", target, action], {
        cwd: resolve(import.meta.dirname, ".."),
        env,
        encoding: "utf8",
        timeout: 60_000,
        maxBuffer: 1 << 20,
      });
    } catch (error) {
      const failed = z.looseObject({ stdout: z.string().optional(), stderr: z.string().optional(), status: z.number().nullable().optional() }).parse(error);
      throw new Error(`standalone child for ${target} failed (status ${failed.status})\n${failed.stdout ?? ""}\n${failed.stderr ?? ""}`, { cause: error });
    }
    const line = out.split("\n").find((l) => l.startsWith("standalone-audit "));
    assert.ok(line, `no result line for ${target}\n${out}`);
    const result = z.looseObject({ target: z.string(), action: z.string(), baseline: z.number(), mapped: z.number(), rejected: z.boolean() }).parse(JSON.parse(line.slice("standalone-audit ".length)));
    assert.equal(result.target, target);
    assert.equal(result.action, action);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const item of CASES) {
  test(`a standalone import of ${item.target} alone records its "${item.action}" audit as a security event`, { timeout: 120_000 }, () => {
    const result = runStandaloneChild(item);
    if (item.target === "modules/ai/settings.ts")
      assert.equal(result.rejected, true, `${item.target}: the non-admin save must be rejected before auditing`);
    assert.equal(result.baseline, 0, `${item.target}: the baseline must record no admin.settings event for its mapped action`);
    assert.ok(result.mapped >= 1, `${item.target}: its "${item.action}" audit must record an admin.settings security event`);
  });
}
