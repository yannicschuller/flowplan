// A fresh-process probe for tests/standalone-audit.test.ts. It imports
// only the one target module named on the command line as its dynamic
// import. The listener for security events must already be registered
// by that import alone for the target's mapped audit to be recorded;
// nothing here imports that listener, the test harness, the server
// start-up file or the real data-steps module, any of which could
// register it and mask a loss. The statically imported platform/db is
// already a transitive import of both targets and registers no
// listener by itself. A no-op data-steps provider is registered so
// the fresh database opens its schema without loading the real
// data-steps module.
//
// AI settings is exercised through its public save operation: a
// non-admin save is rejected before any audit (the baseline), then an
// admin save audits "admin.ai" itself. Contacts LDAP is exercised by
// an isolated audit emission of "contacts.ldap.import" after the sole
// target import, with an unmapped action as the baseline instead:
// its public operations need a contacts database in a workspace and a
// live directory, which a fresh standalone process has neither.
import { z } from "zod";
import { audit, all } from "../../modules/platform/db";
import { registerDataSteps } from "../../modules/platform/data-steps-registry";
import { dbContext } from "../../modules/platform/db-driver/context";

registerDataSteps({ runDataSteps: async () => {}, failedDataSteps: () => new Map() });
// This child writes no relations, so a no-op stands in for relation-sync
// (importing it could register an audit listener and mask a loss).
dbContext.hooks.beforeCommit ??= async () => {};

const target = process.argv[2];
const action = process.argv[3];
if (!target || !action) throw new Error("usage: standalone-audit-child <target> <mapped-audit-action>");

const targetModule: unknown = await import(new URL(`../../${target}`, import.meta.url).href);
const actor = "standalone-audit-actor";
const delay = (ms: number) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
const settingsEvents = async (prefix: string) =>
  (await all<{ detail: string }>("SELECT detail FROM security_events WHERE kind=?", "admin.settings")).filter((row) =>
    row.detail.startsWith(prefix),
  ).length;
const mappedCount = async () => {
  let mapped = 0;
  for (let attempt = 0; attempt < 50 && mapped === 0; attempt++) {
    await delay(100);
    mapped = await settingsEvents(action);
  }
  return mapped;
};

let baseline = 0;
let mapped = 0;
let rejected = false;
if (target === "modules/ai/settings.ts") {
  const { saveInstanceAi } = z.object({ saveInstanceAi: z.function({ input: [z.looseObject({}), z.looseObject({})], output: z.promise(z.unknown()) }) }).parse(targetModule);
  const user = { id: actor, name: actor, email: "", disabled: 0, created_at: "", groups: [], isAdmin: true };
  try {
    await saveInstanceAi({ ...user, id: `${actor}-nonadmin`, isAdmin: false }, { settings: { enabled: false, provider: null } });
  } catch {
    rejected = true;
  }
  await delay(100);
  baseline = await settingsEvents(action);
  await saveInstanceAi(user, { settings: { enabled: false, provider: null } });
  mapped = await mappedCount();
} else {
  // Baseline (negative control): an unmapped action records no
  // admin.settings event.
  await audit(actor, "standalone.probe", "instance", "baseline");
  await delay(100);
  baseline = await settingsEvents("standalone.probe");
  await audit(actor, action, "instance", "standalone-probe");
  mapped = await mappedCount();
}

const line = `standalone-audit ${JSON.stringify({ target, action, baseline, mapped, rejected })}\n`;
// Wait for the line to flush before exiting, so a pipe never loses it.
await new Promise<void>((resolvePromise, reject) => {
  process.stdout.write(line, (error) => (error ? reject(error) : resolvePromise()));
});
process.exit(0);
