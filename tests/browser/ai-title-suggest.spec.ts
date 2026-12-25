import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { keepInstanceAi } from "./instance-ai";
import { createServer, type Server } from "node:http";
import { createdResult } from "../helpers/created-result";
import { tcpAddress } from "../helpers/tcp-address";
import { menuLevel, searchPageMenu } from "./page-top-bar";

keepInstanceAi();

// "Titel mit KI vorschlagen" (#805) against a stub OpenAI-compatible
// provider, on desktop and phone: the page menu opens the popover with the
// suggestions, one is picked, changed in the field and applied – the page
// is renamed; a file-like title gets the chip "Besseren Titel
// vorschlagen?", which sends nothing until it is tapped and stays hidden
// once dismissed (also after a reload).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.AI_TITLE_SCREENSHOTS || "";

type Mock = { base: string; prompts: { system: string; user: string }[]; close: () => Promise<void> };
async function startMock(): Promise<Mock> {
  const mock: Mock = { base: "", prompts: [], close: async () => {} };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (!req.url?.endsWith("/chat/completions")) { res.writeHead(404).end(); return; }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const messages = z.array(z.looseObject({ role: z.string(), content: z.string() })).parse(body.messages || []);
      mock.prompts.push({ system: messages.find((m) => m.role === "system")?.content || "", user: messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n") });
      const answer = '{"titles":["„Rechnung Stadtwerke Musterstadt Dezember 2026.“","Stromrechnung November 2026","Stadtwerke Musterstadt Rechnung 4711"]}';
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  mock.base = `http://127.0.0.1:${tcpAddress(server.address()).port}/v1`;
  mock.close = () => new Promise((resolve) => server.close(() => resolve()));
  return mock;
}

async function setup(page: Page, mock: Mock, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  await command({ action: "admin.ai", settings: { enabled: true, provider: { kind: "openai", baseUrl: mock.base, model: "mock-model", embeddingModel: "" } } });
  await command({ action: "ai.settings", enabled: true });
  const created = await command({ action: "page.create", spaceId: boot.spaces[0].id, title, kind: "document" });
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${created.id}`)).json()).generation;
  const html = "<p>Rechnung Nr. 4711 der Stadtwerke Musterstadt vom 2. Dezember 2026 für Strom im November.</p>";
  await command({ action: "document.sync", pageId: created.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return { pageId: createdResult(created).id };
}
const titleOf = async (page: Page, pageId: string) => z.string().parse((await (await page.request.get(`/api/pages/${pageId}`)).json()).page.title);
// Requests to the title endpoint, to show that the chip alone sends nothing.
function watchTitles(page: Page) {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/ai/titles")) sent.push(r.postData() || "");
  });
  return sent;
}

test("the page menu suggests titles: pick one, change it, apply", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mock = await startMock();
  try {
    const { pageId } = await setup(page, mock, `Strom ${Date.now()}`);
    const before = await titleOf(page, pageId);
    await page.goto(`/#page=${pageId}`);
    await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText("Stadtwerke Musterstadt", { timeout: 60_000 });
    // A real title: no chip.
    await expect(page.getByRole("button", { name: "Besseren Titel vorschlagen?" })).toHaveCount(0);
    await page.getByRole("button", { name: "Seitenaktionen" }).click();
    await searchPageMenu(page, "Titel mit KI vorschlagen");
    await menuLevel(page);
    await page.getByRole("menuitem", { name: "Titel mit KI vorschlagen" }).click();
    const popover = page.getByRole("dialog", { name: "Titel mit KI vorschlagen" });
    await expect(popover).toBeVisible();
    // Cleaned: no quotes, no period at the end.
    const first = popover.getByRole("button", { name: "Rechnung Stadtwerke Musterstadt Dezember 2026", exact: true });
    await expect(first).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect(popover.getByRole("group", { name: "Vorschläge" }).getByRole("button")).toHaveCount(3);
    expect(mock.prompts).toHaveLength(1);
    expect(mock.prompts[0].user).toContain("<content>");
    expect(mock.prompts[0].user).toContain("Stadtwerke Musterstadt");
    if (shots) await page.screenshot({ path: `${shots}/menu-${info.project.name}.png` });

    await popover.getByRole("button", { name: "Stromrechnung November 2026" }).click();
    const field = popover.getByRole("textbox", { name: "Titel" });
    await expect(field).toHaveValue("Stromrechnung November 2026");
    // The title is still the old one until "Übernehmen".
    expect(await titleOf(page, pageId)).toBe(before);
    await field.fill("Stromrechnung Stadtwerke November 2026");
    await popover.getByRole("button", { name: "Übernehmen" }).click();
    await expect(popover).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Seitentitel" })).toHaveValue("Stromrechnung Stadtwerke November 2026");
    await expect.poll(() => titleOf(page, pageId)).toBe("Stromrechnung Stadtwerke November 2026");

    // Dismissed: nothing changes.
    await page.getByRole("button", { name: "Seitenaktionen" }).click();
    await searchPageMenu(page, "Titel mit KI vorschlagen");
    await menuLevel(page);
    await page.getByRole("menuitem", { name: "Titel mit KI vorschlagen" }).click();
    await expect(popover.getByRole("group", { name: "Vorschläge" })).toBeVisible({ timeout: 30_000 });
    await popover.getByRole("button", { name: "Verwerfen" }).last().click();
    await expect(popover).toHaveCount(0);
    expect(await titleOf(page, pageId)).toBe("Stromrechnung Stadtwerke November 2026");
    expect(errors).toEqual([]);
  } finally {
    await mock.close();
  }
});

test("a file-like title gets the chip: nothing is sent until it is tapped", async ({ page }, info) => {
  const mock = await startMock();
  try {
    const { pageId } = await setup(page, mock, "Scan_2026-12-02.pdf");
    const sent = watchTitles(page);
    await page.goto(`/#page=${pageId}`);
    await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText("Stadtwerke Musterstadt", { timeout: 60_000 });
    const chip = page.getByRole("button", { name: "Besseren Titel vorschlagen?" });
    await expect(chip).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/chip-${info.project.name}.png` });
    expect(sent).toEqual([]);
    expect(mock.prompts).toHaveLength(0);
    await chip.click();
    const popover = page.getByRole("dialog", { name: "Titel mit KI vorschlagen" });
    await expect(popover.getByRole("button", { name: "Rechnung Stadtwerke Musterstadt Dezember 2026", exact: true })).toBeVisible({ timeout: 30_000 });
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0])).toMatchObject({ pageId });
    await popover.getByRole("button", { name: "Übernehmen" }).click();
    await expect.poll(() => titleOf(page, pageId)).toBe("Rechnung Stadtwerke Musterstadt Dezember 2026");
    // A good title now: the chip is gone.
    await expect(chip).toHaveCount(0);
  } finally {
    await mock.close();
  }
});

test("the chip is dismissed per page and stays hidden after a reload", async ({ page }) => {
  const mock = await startMock();
  try {
    const { pageId } = await setup(page, mock, "IMG_1234");
    const sent = watchTitles(page);
    await page.goto(`/#page=${pageId}`);
    await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText("Stadtwerke Musterstadt", { timeout: 60_000 });
    const chip = page.getByRole("button", { name: "Besseren Titel vorschlagen?" });
    await expect(chip).toBeVisible();
    await page.getByRole("button", { name: "Hinweis ausblenden" }).click();
    await expect(chip).toHaveCount(0);
    await page.reload();
    await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText("Stadtwerke Musterstadt", { timeout: 60_000 });
    await expect(page.getByRole("textbox", { name: "Seitentitel" })).toHaveValue("IMG_1234");
    await expect(chip).toHaveCount(0);
    // The page menu still offers it.
    await page.getByRole("button", { name: "Seitenaktionen" }).click();
    await searchPageMenu(page, "Titel mit KI vorschlagen");
    await menuLevel(page);
    await expect(page.getByRole("menuitem", { name: "Titel mit KI vorschlagen" })).toBeVisible();
    await page.keyboard.press("Escape");
    expect(sent).toEqual([]);
    expect(mock.prompts).toHaveLength(0);
    expect(await titleOf(page, pageId)).toBe("IMG_1234");
  } finally {
    await mock.close();
  }
});

test("a record: “Weitere Aktionen” suggests its title, applied to the title property", async ({ page }) => {
  const mock = await startMock();
  try {
    const { pageId } = await setup(page, mock, `Belege ${Date.now()}`);
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const command = async <Input extends { action: string }>(data: Input) => {
      const r = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
      expect(r.ok(), await r.text()).toBe(true);
      return r.json();
    };
    const db = await command({ action: "page.create", spaceId: boot.spaces[0].id, parentId: pageId, title: `Belege ${Date.now()}`, kind: "database" });
    const row = await command({ action: "row.create", pageId: db.id, cells: { title: "IMG_0042" } });
    const recordTitle = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).rows.find((r: { id: string }) => r.id === row.id).cells.title;
    await page.goto(`/#page=${db.id}&row=${row.id}`);
    const field = page.getByRole("textbox", { name: "Titel des Eintrags" });
    await expect(field).toHaveValue("IMG_0042", { timeout: 60_000 });
    const record = page.getByRole("dialog").filter({ has: field });
    // On phones the record may still be sliding in while its menu
    // opens: open it (again) until the item holds still.
    await expect(async () => {
      const items = page.getByRole("menuitem").or(page.locator(".phone-action-sheet").getByRole("button"));
      if (!(await items.count())) await record.getByRole("button", { name: "Weitere Aktionen" }).click();
      await items.filter({ hasText: "Titel mit KI vorschlagen" }).click({ timeout: 3000 });
    }).toPass({ timeout: 30_000 });
    const popover = page.getByRole("dialog", { name: "Titel mit KI vorschlagen" });
    await expect(popover.getByRole("button", { name: "Stromrechnung November 2026" })).toBeVisible({ timeout: 30_000 });
    await popover.getByRole("button", { name: "Stromrechnung November 2026" }).click();
    await popover.getByRole("button", { name: "Übernehmen" }).click();
    await expect(popover).toHaveCount(0);
    await expect(field).toHaveValue("Stromrechnung November 2026");
    await expect.poll(recordTitle).toBe("Stromrechnung November 2026");
  } finally {
    await mock.close();
  }
});
