import { z } from "zod";
import { test, expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { namedBootstrapEntry } from "../helpers/bootstrap-result";

// A file above the upload limit (a 17.8 MB NotebookLM slide deck at the
// 10 MB default): the refusal shows at once, names the limit and – for an
// administrator – where to raise it. The browser sends the upload with an
// Idempotency-Key; the server refused it by its size before reading the
// body and then read nothing more, so the upload stood still at about a
// fifth for over a minute before the message appeared (modules/platform/idempotency.ts
// now takes in and drops the rest). Desktop: the space's menu in the
// sidebar uploads files as pages.
test.beforeEach(() => test.skip(test.info().project.name !== "desktop", "The space's menu in the sidebar: desktop."));

test("a file above the upload limit is refused at once, with the limit and where to raise it", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const saved = z.looseObject({ value: z.string() }).optional().parse(db.prepare("SELECT value FROM instance_settings WHERE key='maxUploadMb'").get())?.value;
  db.close();
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const settings = (maxUploadMb: number) => page.request.post("/api/command", { headers: { origin }, data: { action: "admin.settings", settings: { maxUploadMb } } });
  try {
    expect((await settings(2)).ok()).toBe(true);
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const space = namedBootstrapEntry(boot.spaces[0]);
    await page.goto("/");
    await page.getByRole("button", { name: `Bereich ${space.name} verwalten` }).click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menuitem", { name: "Datei hochladen …" }).click();
    // 12 MB: more than the connection holds on its way to a server that has
    // stopped reading.
    const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(12 * 1024 * 1024, 32), Buffer.from("\n%%EOF\n")]);
    const started = Date.now();
    await (await chooser).setFiles([{ name: "Folien.pdf", mimeType: "application/pdf", buffer: pdf }]);
    const panel = page.getByRole("region", { name: "Dateien als Seiten hochladen" });
    const refusal = panel.getByRole("alert");
    await expect(refusal).toContainText("Die Datei ist zu groß: Du kannst Dateien bis 2 MB hochladen.", { timeout: 20_000 });
    await expect(refusal).toContainText("„Grenzen & Aufbewahrung“");
    expect(Date.now() - started).toBeLessThan(20_000);
    const after = await (await page.request.get("/api/bootstrap")).json();
    expect(z.array(z.looseObject({ title: z.string() })).parse(after.pages).some((p) => p.title === "Folien")).toBe(false);
  } finally {
    await Promise.allSettled([settings(saved ? JSON.parse(saved) : 10)]);
  }
});
