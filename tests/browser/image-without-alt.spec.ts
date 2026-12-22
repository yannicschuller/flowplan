import { test, expect } from "@playwright/test";
import type { JsonMembers } from "../../modules/shared/json-value";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// A document whose stored picture has no alternative text (imports, the
// API, older documents) opens like any other – it froze the tab before
// (tests/image-alt-loop.test.ts has the cause).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const landscape = readFileSync(join(process.cwd(), "tests/fixtures/images/landscape.jpg"));

test("a document with a stored picture without alternative text opens", async ({ page }, info) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: JsonMembers) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Ohne Breite ${info.project.name}` });
  const upload = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: doc.id, file: { name: "landschaft.jpg", mimeType: "image/jpeg", buffer: landscape } } });
  expect(upload.ok(), await upload.text()).toBe(true);
  const file: { url: string } = await upload.json();
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: doc.id, generation, update: Buffer.from(htmlState(`<p>Oben</p><img src="${file.url}"><p>Unten</p>`)).toString("base64") });
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toContainText("Unten", { timeout: 15_000 });
  // Shown as decorative (live file names), not stored.
  await expect(editor.locator("img")).toHaveAttribute("alt", "");
  // Nothing was saved from the screen (a save goes out 2 s after a change).
  await page.waitForTimeout(3000);
  const stored: string = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).html;
  expect(stored).not.toMatch(/alt=/);
  await expect(editor.locator("img")).toHaveCount(1);
});
