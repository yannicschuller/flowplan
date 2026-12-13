// Who answered a form (#848): form_submissions.fingerprint is a keyed hash
// bound to the form – ipKey() for anonymous senders, accountKey() for
// accounts – never the address, the account id or a plain hash of them.
// Covered: what a new answer stores, the hourly limit of 30 counting the
// keyed values, "one answer per person" for answers from before #848 (plain
// hash, compared in memory) and after, and the one-time data step that
// clears plain hashes everywhere but in such surveys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-form-fingerprint-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.FLOWPLAN_TRUSTED_PROXIES;
const { all, id, one, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { formSettings } = await import("../modules/forms/forms");
const { formConfigSchema } = await import("../modules/database-model/form-settings");
const { hash } = await import("../modules/auth/auth");
const { ipKey } = await import("../modules/auth/security-events");
const { dataSteps, FORM_FINGERPRINT_STEP } = await import("../modules/api/data-steps");
const { solvedProof } = await import("./helpers/form-proof");
const route = await import("../app/api/forms/[token]/handler");

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Fp", "fp@example.test");
const owner: Identity = { id: uid, name: "Fp", email: "fp@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Fingerprints");
const sid = (await bootstrap(owner, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);

async function newForm(title: string, config: Partial<ReturnType<typeof formConfigSchema.parse>> = {}) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title })).id;
  await database(pageId);
  // Generous limits of #847, so only the limits of this file count.
  await act({ action: "form.update", pageId, enabled: true, internal: false, anonymous: true, config: formConfigSchema.parse({ answerLimits: { perSender: 100, perHour: 1000 }, ...config }) });
  return { pageId, token: (await formSettings(pageId))!.token };
}
const origin = "https://flowplan.example.test";
async function post(token: string, ip: string, title = randomUUID()) {
  const text = JSON.stringify({ cells: { title }, proof: await solvedProof(token) });
  return route.POST(
    new Request(`${origin}/api/forms/${token}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json", "content-length": String(Buffer.byteLength(text)), "x-forwarded-for": ip },
      body: text,
    }),
    { params: Promise.resolve({ token }) },
  );
}
const fingerprints = async (token: string) => (await all<{ fingerprint: string }>("SELECT fingerprint FROM form_submissions WHERE form_token=?", token)).map((r) => r.fingerprint);
// A survey with "one answer per person", set directly in the stored config.
async function onePerPerson(pageId: string) {
  const row = (await one<{ config: string }>("SELECT config FROM forms WHERE page_id=?", pageId))!;
  const config = JSON.parse(row.config || "{}");
  config.survey = { enabled: true, items: [], onePerPerson: true };
  await run("UPDATE forms SET config=? WHERE page_id=?", JSON.stringify(config), pageId);
}

test("a new answer stores a keyed hash bound to the form – not the address, not a plain hash of it", async () => {
  const form = await newForm("Neu");
  const ip = "203.0.113.50";
  assert.equal((await post(form.token, ip)).status, 200);
  const [stored] = await fingerprints(form.token);
  assert.match(stored, /^[0-9a-f]{32}$/);
  assert.equal(stored, await ipKey(`form-answer:${form.token}`, ip));
  assert.notEqual(stored, hash(`${form.token}|${ip}`));
  assert.ok(!sha(ip).startsWith(stored) && !sha(`${form.token}|${ip}`).startsWith(stored));
  assert.ok(!JSON.stringify(await all("SELECT * FROM form_submissions")).includes(ip));
  // The same sender in another form gets another value.
  const other = await newForm("Anderes");
  assert.equal((await post(other.token, ip)).status, 200);
  assert.notEqual((await fingerprints(other.token))[0], stored);
});

test("the hourly limit of 30 per sender counts the keyed values", async () => {
  const form = await newForm("Stunde");
  const ip = "198.51.100.77";
  const key = await ipKey(`form-answer:${form.token}`, ip);
  for (let i = 0; i < 30; i++) await run("INSERT INTO form_submissions VALUES(?,?,?,?)", id(), form.token, key, Date.now() - i * 1000);
  assert.equal((await post(form.token, ip)).status, 429);
  // Another sender is not affected.
  assert.equal((await post(form.token, "198.51.100.78")).status, 200);
  // An hour later the sender may answer again.
  await run("UPDATE form_submissions SET created_at=created_at-3600001 WHERE fingerprint=?", key);
  assert.equal((await post(form.token, ip)).status, 200);
});

test("one answer per person: answers from before #848 (plain hash) and after both count", async () => {
  const form = await newForm("Umfrage");
  await onePerPerson(form.pageId);
  const early = "192.0.2.10",
    later = "192.0.2.11";
  // An answer stored before #848: the plain hash.
  await run("INSERT INTO form_submissions VALUES(?,?,?,?)", id(), form.token, hash(`${form.token}|${early}`), Date.now() - 86_400_000);
  const again = await post(form.token, early);
  assert.equal(again.status, 409);
  // A new sender answers once; the second time is refused by the keyed value.
  assert.equal((await post(form.token, later)).status, 200);
  assert.equal((await post(form.token, later)).status, 409);
  // Nothing new was stored unkeyed.
  const stored = await fingerprints(form.token);
  assert.ok(!stored.includes(hash(`${form.token}|${later}`)));
  assert.ok(stored.includes(await ipKey(`form-answer:${form.token}`, later)));
});

test("the data step clears plain hashes, except in surveys with one answer per person", async () => {
  const plain = await newForm("Alt");
  const survey = await newForm("Alt-Umfrage");
  await onePerPerson(survey.pageId);
  const old = hash(`${plain.token}|203.0.113.9`),
    oldSurvey = hash(`${survey.token}|203.0.113.9`);
  await run("INSERT INTO form_submissions VALUES(?,?,?,?)", id(), plain.token, old, Date.now() - 86_400_000);
  await run("INSERT INTO form_submissions VALUES(?,?,?,?)", id(), survey.token, oldSurvey, Date.now() - 86_400_000);
  const step = dataSteps().find((s) => s.name === FORM_FINGERPRINT_STEP)!;
  assert.ok(step, "the step is registered");
  await step.run();
  assert.ok(!(await fingerprints(plain.token)).includes(old));
  assert.ok((await fingerprints(survey.token)).includes(oldSurvey));
  // Running it again changes nothing more.
  await step.run();
  assert.ok((await fingerprints(survey.token)).includes(oldSurvey));
});
