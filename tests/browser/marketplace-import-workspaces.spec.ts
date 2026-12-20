import { z } from "zod";
import { test, expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// #767: the marketplace import offers only workspaces the person may create
// something in (as the move-page dialog does) – a viewer's workspace used to
// be listed and refused only after choosing it.
test("the marketplace import lists only writable workspaces", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const stamp = `${info.project.name} ${Date.now()}`;
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // The read-only one first: a remembered "last workspace" is then not it.
  await command({ action: "workspace.create", name: `Nur lesen ${stamp}` });
  await command({ action: "workspace.create", name: `Schreiben ${stamp}` });
  const after = await (await page.request.get(`/api/bootstrap?workspace=${boot.workspace.id}`)).json();
  const byName = (name: string) => z.looseObject({ id: z.string() }).parse(after.workspaces.find((w: { name: string }) => w.name === name));
  const readOnly = byName(`Nur lesen ${stamp}`);
  expect(byName(`Schreiben ${stamp}`)).toBeTruthy();
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  db.prepare("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?").run(readOnly.id, boot.user.id);
  db.close();

  // A document template; its check is answered here.
  await page.route("**/api/marketplace/import", (route) =>
    route.fulfill({
      json: {
        kind: "document",
        title: "Besprechungsnotiz",
        summary: { de: "", en: "" },
        tags: [],
        language: "de",
        minVersion: "0.9.4",
        license: null,
        author: null,
        url: null,
        previews: [],
        size: 100,
        creates: { name: "Besprechungsnotiz" },
      },
    }),
  );
  await page.goto("/#settings/data");
  await page.getByLabel("Vorlage aus Datei importieren …").setInputFiles({ name: "notiz.flowplan-template", mimeType: "application/zip", buffer: Buffer.from("PK") });
  const dialog = page.getByRole("dialog", { name: "Vorlage übernehmen" });
  await expect(dialog.getByRole("heading", { name: "Besprechungsnotiz" })).toBeVisible({ timeout: 30_000 });
  const choice = dialog.getByRole("combobox", { name: "Arbeitsbereich", exact: true });
  await expect(choice.locator("option", { hasText: `Schreiben ${stamp}` })).toHaveCount(1);
  await expect(choice.locator("option", { hasText: `Nur lesen ${stamp}` })).toHaveCount(0);
  // The open workspace is listed and may be imported into.
  expect(await choice.inputValue()).not.toBe(readOnly.id);
  await expect(dialog.getByText("Hier darfst du nichts erstellen.")).toHaveCount(0);
  expect(errors).toEqual([]);
});
