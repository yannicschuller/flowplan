// #1048 and #1049 in the administration: the reasoning effort of an
// OpenAI-compatible provider (Administration → KI), and the AI tokens per
// workflow and day under Grenzen & Aufbewahrung → Workflows – the limit in
// force, an override and back to the server's default.
import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

async function adminPage(browser: import("@playwright/test").Browser, origin: string): Promise<{ admin: Page; close: () => Promise<void> }> {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `effort-admin:${uid}`, "Grenzen Admin", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    JSON.stringify(["flowplan-admins"]),
    Date.now() + 300000,
  );
  db.close();
  const context = await browser.newContext();
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  return { admin: await context.newPage(), close: () => context.close() };
}

test("admins set the AI tokens per workflow and day and go back to the server default", async ({ browser }, testInfo) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(testInfo.project.name !== "desktop", "Instance settings are global.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const { admin, close } = await adminPage(browser, origin);
  try {
    await admin.goto(`${origin}/#settings/instance/limits/workflow-ai-tokens`);
    const row = admin.locator("#workflow-ai-tokens");
    const field = row.getByLabel("KI-Tokens pro Workflow und Tag", { exact: true });
    await expect(field).toBeVisible();
    await expect(row).toContainText("Unabhängig von den persönlichen KI-Kontingenten");
    await expect(row).toContainText("(Standard des Servers)");
    await expect(row.getByRole("button", { name: "Auf Standard des Servers zurücksetzen" })).toHaveCount(0);
    await field.fill("250000");
    await field.press("Enter");
    await expect(row).toContainText("hier festgelegt");
    await expect(row).toContainText(/250[.\s ]?000/);
    await row.getByRole("button", { name: "Auf Standard des Servers zurücksetzen" }).click();
    await expect(row).toContainText("(Standard des Servers)");
    await expect(field).toHaveValue("");
  } finally {
    await admin.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "admin.workflowLimits", limits: { aiTokensPerDay: null } } });
    await close();
  }
});

test("an OpenAI-compatible provider takes an optional reasoning effort", async ({ browser }, testInfo) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(testInfo.project.name !== "desktop", "Instance settings are global.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const { admin, close } = await adminPage(browser, origin);
  const response = await admin.request.get(`${origin}/api/ai/admin`);
  const [settings] = await Promise.allSettled([response.json()]);
  const before = settings.status === "fulfilled" ? settings.value : null;
  try {
    await admin.request.post(`${origin}/api/command`, {
      headers: { origin },
      data: { action: "admin.ai", settings: { provider: { kind: "openai", baseUrl: "https://ai.example.test/v1", model: "kimi", embeddingModel: "" } } },
    });
    await admin.goto(`${origin}/#settings/instance/ai/ai-provider`);
    const effort = admin.getByLabel("Denkaufwand (reasoning_effort, optional)");
    await expect(effort).toBeVisible();
    await expect(effort).toHaveValue("");
    await expect(effort).toHaveAttribute("placeholder", "nicht gesetzt");
    await effort.fill("none");
    await admin.getByRole("region", { name: "Ungespeicherte Änderungen" }).getByRole("button", { name: "Speichern" }).click();
    await expect(admin.getByRole("region", { name: "Ungespeicherte Änderungen" })).toHaveCount(0);
    await admin.reload();
    await expect(admin.getByLabel("Denkaufwand (reasoning_effort, optional)")).toHaveValue("none");
  } finally {
    await admin.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "admin.ai", settings: { provider: before?.settings?.provider ?? null } } });
    await close();
  }
});
