import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { keepInstanceAi } from "./instance-ai";
import { tcpAddress } from "../helpers/tcp-address";
import { animationsDone } from "./frame-signals";

keepInstanceAi();

// Choosing the AI model (#538, modules/ai/model-policy.ts): a workspace group
// gets "Bis Opus – frei wählbar" in the limits table; its member sees the
// model line of "KI fragen" as a picker (a radio group with a hint per
// model), picks Haiku – the next request reaches the mock provider with
// Haiku – and changes it back under Einstellungen → KI → Standardmodell.
// MODEL_CHOICE_SCREENSHOTS=<dir>: the picker in light and dark.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.MODEL_CHOICE_SCREENSHOTS || "";
if (shots) test.use({ deviceScaleFactor: 2 });
const HAIKU = "claude-haiku-4-5";
const SONNET = "claude-sonnet-4-6";
const OPUS = "claude-opus-4-5";

type Mock = { base: string; models: string[]; close: () => Promise<void> };
async function startMock(): Promise<Mock> {
  const mock: Mock = { base: "", models: [], close: async () => {} };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (!req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      mock.models.push(body.model);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `Antwort von ${body.model}` } }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  mock.base = `http://127.0.0.1:${tcpAddress(server.address()).port}/v1`;
  mock.close = () => new Promise((resolve) => server.close(() => resolve()));
  return mock;
}

async function shoot(page: Page, name: string) {
  if (!shots) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await animationsDone(page);
    await page.screenshot({ path: `${shots}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("a group with 'Bis Opus – frei wählbar': its member picks the model in the AI panel and in the settings", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the isolated test data directory");
  const phone = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mock = await startMock();
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  await command({
    action: "admin.ai",
    settings: {
      enabled: true,
      access: "everyone",
      provider: { kind: "openai", baseUrl: mock.base, model: HAIKU, embeddingModel: "" },
      prices: [
        { model: HAIKU, input: 1, output: 5 },
        { model: SONNET, input: 3, output: 15 },
        { model: OPUS, input: 5, output: 25 },
      ],
    },
  });
  await command({ action: "ai.settings", enabled: true, instanceModel: null });
  // A group of the workspace with the person in it.
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const group = randomUUID(),
    groupName = `Pro ${Date.now()}`;
  db.prepare("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)").run(group, boot.workspace.id, groupName);
  db.prepare("INSERT INTO group_members(group_id,user_id) VALUES(?,?)").run(group, boot.user.id);
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Modellwahl ${Date.now()}`, kind: "document" });
  try {
    // Administration → KI → Kontingente: the group gets "Bis Opus – frei wählbar".
    await command({ action: "admin.aiRule", scope: "group", target: group, model: OPUS, choice: true });
    if (!phone) {
      await page.goto("/#settings/instance/ai/quota-limits");
      const limits = page.locator("section[aria-labelledby='quota-limits-title']");
      const cell = limits.getByRole("combobox", { name: new RegExp(`^Modell für .*${groupName}`) });
      await expect(cell).toHaveValue(`c:${OPUS}`, { timeout: 30_000 });
      await expect(cell.locator(`option[value="c:${OPUS}"]`)).toHaveText("Bis Opus – frei wählbar");
    }

    // The AI panel: the model line is a picker.
    await page.goto(`/#page=${doc.id}`);
    await expect(page.locator(".page-content .ProseMirror").first()).toBeVisible({ timeout: 60_000 });
    if (phone) await page.locator(".mobile-tab-bar").getByRole("button", { name: /Navigation öffnen|Menü/ }).click();
    await page.locator(".main-nav").getByRole("button", { name: "KI fragen" }).click();
    const panel = page.getByRole("complementary", { name: "KI fragen" });
    await expect(panel).toBeVisible();
    if (phone) await panel.getByLabel("Deine Frage").blur();
    const pill = panel.getByRole("button", { name: "Modell: Opus 4.5 – ändern" });
    await pill.click();
    await expect(pill).toHaveAttribute("aria-expanded", "true");
    const group1 = panel.getByRole("group", { name: "Modell wählen" });
    const radios = group1.getByRole("radio");
    await expect(radios).toHaveCount(3);
    await expect(group1.getByRole("radio", { name: /Opus 4\.5 · Standard\s*am stärksten/ })).toBeChecked();
    await expect(group1).toContainText("Sonnet 4.6");
    await expect(group1).toContainText("ausgewogen");
    await expect(group1).toContainText("schnell & günstig");
    await shoot(page, `${phone ? "phone" : "desktop"}-panel-picker`);
    // Keyboard: the radios are reachable and Escape closes the details.
    await group1.getByRole("radio", { name: /Haiku 4\.5/ }).check();
    await expect(panel.getByRole("button", { name: "Modell: Haiku 4.5 – ändern" })).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => z.looseObject({ instanceModel: z.string().optional() }).parse(JSON.parse(z.looseObject({ config: z.string() }).parse(db.prepare("SELECT config FROM ai_user_settings WHERE user_id=?").get(boot.user.id)).config)).instanceModel).toBe(HAIKU);
    await page.keyboard.press("Escape");
    await expect(group1).toBeHidden();

    // The next question goes out with Haiku.
    const field = panel.getByLabel("Deine Frage");
    await field.fill("Was steht hier?");
    await panel.getByRole("button", { name: "Fragen", exact: true }).click();
    await expect(panel.locator(".ai-ask-answer").last()).toContainText(`Antwort von ${HAIKU}`, { timeout: 45_000 });
    expect(mock.models.at(-1)).toBe(HAIKU);

    // Einstellungen → KI → Standardmodell: back to Opus.
    await page.goto("/#settings/ai");
    const select = page.getByRole("combobox", { name: "Standardmodell" });
    await expect(select).toHaveValue(HAIKU, { timeout: 30_000 });
    await shoot(page, `${phone ? "phone" : "desktop"}-settings-default-model`);
    await select.selectOption(OPUS);
    await expect.poll(() => z.looseObject({ instanceModel: z.string().optional() }).parse(JSON.parse(z.looseObject({ config: z.string() }).parse(db.prepare("SELECT config FROM ai_user_settings WHERE user_id=?").get(boot.user.id)).config)).instanceModel).toBe("");
    // A choice outside the set is refused by the server.
    const forged = await page.request.post("/api/command", { headers: { origin }, data: { action: "ai.settings", instanceModel: "gpt-9" } });
    expect(forged.status()).toBe(400);
    expect(errors).toEqual([]);
  } finally {
    await Promise.allSettled([command({ action: "admin.aiRule", scope: "group", target: group, model: null, quota: null })]);
    await Promise.allSettled([command({ action: "ai.settings", instanceModel: null })]);
    db.prepare("DELETE FROM group_members WHERE group_id=?").run(group);
    db.prepare("DELETE FROM groups WHERE id=?").run(group);
    db.close();
    await mock.close();
  }
});

// The default of a choice: a new "Bis Opus – frei wählbar" made in the
// limits table starts on "Standard: kleinstes Modell" – the member's picker
// marks Haiku as the default and it is checked; back on the most capable,
// Opus is.
test("the default of a choice: a new one starts on the smallest model, the picker marks it", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the isolated test data directory");
  test.skip(info.project.name === "mobile", "The limits table is the desktop's");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mock = await startMock();
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  await command({
    action: "admin.ai",
    settings: {
      enabled: true,
      access: "everyone",
      provider: { kind: "openai", baseUrl: mock.base, model: HAIKU, embeddingModel: "" },
      prices: [
        { model: HAIKU, input: 1, output: 5 },
        { model: SONNET, input: 3, output: 15 },
        { model: OPUS, input: 5, output: 25 },
      ],
    },
  });
  await command({ action: "ai.settings", enabled: true, instanceModel: null });
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const group = randomUUID(),
    groupName = `Lite ${Date.now()}`;
  db.prepare("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)").run(group, boot.workspace.id, groupName);
  db.prepare("INSERT INTO group_members(group_id,user_id) VALUES(?,?)").run(group, boot.user.id);
  const stored = () => z.looseObject({ choice: z.number(), default_model: z.string().nullable() }).optional().parse(db.prepare("SELECT choice,default_model FROM ai_model_rules WHERE scope='group' AND target=?").get(group));
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Standardmodell ${Date.now()}`, kind: "document" });
  // The tab stays open throughout: a changed rule reaches it with the
  // workspace's timed refresh (LIVE_REFRESH_MS, a 60 s interval in
  // modules/ui/ui/use-workspace-signals.ts), which the page clock moves past.
  await page.clock.install();
  try {
    // A quota row for the group, so the limits table lists it.
    await command({ action: "admin.aiRule", scope: "group", target: group, model: SONNET });
    await page.goto("/#settings/instance/ai/quota-limits");
    const limits = page.locator("section[aria-labelledby='quota-limits-title']");
    const cell = limits.getByRole("combobox", { name: new RegExp(`^Modell für .*${groupName}`) });
    await expect(cell).toHaveValue(`m:${SONNET}`, { timeout: 30_000 });
    await expect(limits.getByRole("combobox", { name: new RegExp(`^Standardmodell für .*${groupName}`) })).toHaveCount(0);
    // "Bis Opus – frei wählbar": the default select appears, on the smallest.
    await cell.selectOption(`c:${OPUS}`);
    const defaults = limits.getByRole("combobox", { name: new RegExp(`^Standardmodell für .*${groupName}`) });
    await expect(defaults).toHaveValue("smallest", { timeout: 15_000 });
    await expect(defaults.locator("option")).toHaveText(["Standard: kleinstes Modell", "Standard: stärkstes Modell"]);
    await expect.poll(() => stored()).toEqual({ choice: 1, default_model: "smallest" });

    // The member's picker in the same tab: Haiku is the default and in use
    // once the timed refresh brought the new rule.
    await page.goto(`/#page=${doc.id}`);
    await expect(page.locator(".page-content .ProseMirror").first()).toBeVisible({ timeout: 60_000 });
    await page.clock.fastForward(60_000);
    await page.locator(".main-nav").getByRole("button", { name: "KI fragen" }).click();
    const panel = page.getByRole("complementary", { name: "KI fragen" });
    const pill = panel.getByRole("button", { name: "Modell: Haiku 4.5 – ändern" });
    await expect(pill).toBeVisible();
    await pill.click();
    const picker = panel.getByRole("group", { name: "Modell wählen" });
    await expect(picker.getByRole("radio", { name: /Haiku 4\.5 · Standard\s*schnell & günstig/ })).toBeChecked();
    await expect(picker.getByRole("radio", { name: /Opus 4\.5 · Standard/ })).toHaveCount(0);

    // Back to the most capable in the limits table: Opus is the default.
    await page.goto("/#settings/instance/ai/quota-limits");
    await expect(defaults).toHaveValue("smallest", { timeout: 30_000 });
    await defaults.selectOption("largest");
    await expect.poll(() => stored()).toEqual({ choice: 1, default_model: null });
    await page.goto(`/#page=${doc.id}`);
    await expect(page.locator(".page-content .ProseMirror").first()).toBeVisible({ timeout: 60_000 });
    await page.clock.fastForward(60_000);
    await page.locator(".main-nav").getByRole("button", { name: "KI fragen" }).click();
    const opusPill = panel.getByRole("button", { name: "Modell: Opus 4.5 – ändern" });
    await expect(opusPill).toBeVisible();
    await opusPill.click();
    await expect(picker.getByRole("radio", { name: /Opus 4\.5 · Standard\s*am stärksten/ })).toBeChecked();
    expect(errors).toEqual([]);
  } finally {
    await Promise.allSettled([command({ action: "admin.aiRule", scope: "group", target: group, model: null, quota: null })]);
    await Promise.allSettled([command({ action: "ai.settings", instanceModel: null })]);
    db.prepare("DELETE FROM group_members WHERE group_id=?").run(group);
    db.prepare("DELETE FROM groups WHERE id=?").run(group);
    db.close();
    await mock.close();
  }
});
