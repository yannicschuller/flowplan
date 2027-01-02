import { test, expect } from "@playwright/test";
import { keepInstanceAi } from "./instance-ai";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

keepInstanceAi();

// "Mit KI erstellen" on dashboards (#1277, components/dashboard-ai.tsx)
// against a stub OpenAI-compatible model: a description becomes a proposal
// shown as a small grid, a follow-up prompt refines it (the current tiles
// go back), "Übernehmen" saves it like any edit – nothing before that. On
// desktop and phone.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

type Mock = { base: string; prompts: string[]; close: () => Promise<void>; dashboard: (user: string) => unknown };
async function startMock(): Promise<Mock> {
  const mock: Mock = { base: "", prompts: [], close: async () => {}, dashboard: () => ({}) };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (!req.url?.endsWith("/chat/completions")) return void res.writeHead(404).end();
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const messages = (body.messages || []) as { role: string; content: string }[];
      const system = messages.find((m) => m.role === "system")?.content || "";
      const user = messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n");
      mock.prompts.push(user);
      const answer = system.startsWith("You design dashboards") ? JSON.stringify(mock.dashboard(user)) : "ok";
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  mock.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  mock.close = () => new Promise((resolve) => server.close(() => resolve()));
  return mock;
}

test("a dashboard from a description: proposal, follow-up, apply", async ({ page }) => {
  test.setTimeout(120_000);
  const mock = await startMock();
  try {
    await page.request.post("/api/auth/demo", { headers: { origin } });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const command = async (data: Record<string, unknown>) => {
      const r = await page.request.post("/api/command", { headers: { origin }, data });
      expect(r.ok(), await r.text()).toBe(true);
      return r.json();
    };
    const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
    await command({ action: "profile.onboarded" });
    await command({ action: "admin.ai", settings: { enabled: true, provider: { kind: "openai", baseUrl: mock.base, model: "mock-model", embeddingModel: "" } } });
    await command({ action: "ai.settings", enabled: true });
    const stamp = Date.now().toString(36);
    const tickets = (await command({ action: "page.create", ...where, kind: "database", title: `Tickets ${stamp}` })).id as string;
    await command({ action: "row.create", pageId: tickets, cells: { title: `Geheimer Inhalt ${stamp}` } });
    const dashboard = (await command({ action: "page.create", ...where, kind: "dashboard", title: `Service Desk ${stamp}` })).id as string;
    mock.dashboard = (user) => {
      const id = new RegExp(`Tickets ${stamp} \\(([0-9a-f-]{36})\\)`).exec(user)?.[1] || "";
      const tiles = [
        { type: "number", title: "Alle Tickets", size: "small", source: id, aggregate: "count" },
        { id: "", type: "chart", title: "Nach Priorität", size: "medium", source: id, kind: "bar", xField: "priority" },
      ];
      if (!user.includes("<current>")) return { title: "Service Desk", explanation: "Tickets auf einen Blick.", tiles };
      // The follow-up: the chart becomes a donut, a status chart is added.
      const current = JSON.parse(/<current>\n([\s\S]*?)\n<\/current>/.exec(user)![1]) as { id: string; type: string }[];
      const chart = current.find((t) => t.type === "chart")!;
      return { tiles: [current[0], { ...chart, kind: "donut" }, { type: "chart", title: "Nach Status", source: id, kind: "horizontal", xField: "status" }] };
    };
    await page.goto(`/#page=${dashboard}`);
    const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
    await welcome.waitFor({ timeout: 3000 }).then(() => page.keyboard.press("Escape"), () => {});
    await page.getByRole("button", { name: "Mit KI erstellen" }).click();
    const dialog = page.getByRole("dialog", { name: "Mit KI erstellen" });
    await dialog.getByLabel("Was soll das Dashboard zeigen?").fill("Service Desk: alle Tickets und Tickets nach Priorität");
    await dialog.getByRole("button", { name: "Vorschlagen" }).click();
    await expect(dialog.getByRole("heading", { name: "Service Desk" })).toBeVisible({ timeout: 20_000 });
    await expect(dialog.locator(".dashboard-ai-preview li")).toHaveCount(2);
    await expect(dialog.locator(".dashboard-ai-preview li").nth(1)).toContainText("Säulen");
    // The model saw names and counts, never a record's content.
    expect(mock.prompts.at(-1)).toContain(`Tickets ${stamp}`);
    expect(mock.prompts.at(-1)).not.toContain(`Geheimer Inhalt ${stamp}`);
    // Nothing saved yet.
    expect((await (await page.request.get(`/api/pages/${dashboard}`)).json()).dashboard.tiles).toEqual([]);
    // A follow-up refines the proposal.
    await dialog.getByLabel("Was soll sich ändern?").fill("Mach Priorität zum Donut und ergänze den Status");
    await dialog.getByRole("button", { name: "Anpassen" }).click();
    await expect(dialog.locator(".dashboard-ai-preview li")).toHaveCount(3, { timeout: 20_000 });
    await expect(dialog.locator(".dashboard-ai-preview li").nth(1)).toContainText("Donut");
    expect(mock.prompts.at(-1)).toContain("<current>");
    // In view without scrolling, however long the proposal is.
    await expect(dialog.getByRole("button", { name: "Übernehmen" })).toBeInViewport({ ratio: 1 });
    await dialog.getByRole("button", { name: "Übernehmen" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".dashboard-tile")).toHaveCount(3, { timeout: 15_000 });
    const saved = (await (await page.request.get(`/api/pages/${dashboard}`)).json()).dashboard.tiles as { type: string; kind?: string }[];
    expect(saved.map((t) => t.kind || t.type)).toEqual(["number", "donut", "horizontal"]);
    // Edited as usual afterwards.
    await expect(page.locator("#main-content").getByRole("button", { name: "Bearbeiten", exact: true })).toBeVisible();
  } finally {
    await mock.close();
  }
});
