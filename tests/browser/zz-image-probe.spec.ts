import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// Temporary probe: which document with pictures hangs the tab.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const landscape = readFileSync(join(process.cwd(), "tests/fixtures/images/landscape.jpg"));
const filler = Array.from({ length: 120 }, (_, i) => `<p>Absatz ${i}</p>`).join("");
for (const [name, shape] of [
  ["small", (a: string, b: string) => `<p>Oben</p><img src="${a}"><p>Mitte</p><img src="${b}"><p>Unten</p>`],
  ["large, both at the top", (a: string, b: string) => `<p>Oben</p><img src="${a}"><img src="${b}">${filler}<p>Unten</p>`],
  ["large, one below", (a: string, b: string) => `<p>Oben</p><img src="${a}">${filler}<img src="${b}"><p>Unten</p>`],
  ["large, one picture below only", (a: string) => `<p>Oben</p>${filler}<img src="${a}"><p>Unten</p>`],
  ["large, no picture", () => `<p>Oben</p>${filler}<p>Unten</p>`],
] as const)
  test(`probe: ${name}`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "desktop");
    await page.request.post("/api/auth/demo", { headers: { origin } });
    const command = async (data: Record<string, unknown>) => (await page.request.post("/api/command", { headers: { origin }, data })).json();
    await command({ action: "profile.onboarded" });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: name });
    const up = async (n: string) => (await (await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: doc.id, file: { name: n, mimeType: "image/jpeg", buffer: landscape } } })).json()).url as string;
    const a = await up("a.jpg"), b = await up("b.jpg");
    const { htmlState } = await import("../../lib/document-server");
    const generation = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).generation;
    await command({ action: "document.sync", pageId: doc.id, generation, update: Buffer.from(htmlState(shape(a, b))).toString("base64") });
    await page.goto(`/#page=${doc.id}`);
    await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText("Oben", { timeout: 15_000 });
  });
