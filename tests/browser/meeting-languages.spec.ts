import { z } from "zod";
import { test, expect } from "@playwright/test";

// #778: Settings → Besprechungen → "Sprachen der Besprechungen" – a
// checkbox per meeting language; a choice is saved at once and is still
// there after a reload.
test("the workspace's meeting languages are chosen, saved and kept", async ({ page }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const stored = async () => z.looseObject({ languages: z.array(z.string()) }).parse(await (await page.request.get(`/api/meetings/settings?workspaceId=${boot.workspace.id}`)).json()).languages;
  // Start from none chosen (today's behaviour).
  await page.request.post("/api/meetings/settings", { headers: { origin }, data: { workspaceId: boot.workspace.id, settings: { languages: [] } } });

  await page.goto("/#settings/meetings");
  const group = page.locator("section#languages");
  await expect(group.getByRole("heading", { name: "Sprachen der Besprechungen" })).toBeVisible({ timeout: 30_000 });
  const spanish = group.getByRole("checkbox", { name: /Español/ });
  const french = group.getByRole("checkbox", { name: /Français/ });
  const english = group.getByRole("checkbox", { name: /English/ });
  // Every language is offered, the new ones too.
  for (const name of ["Deutsch", "Español", "Italiano", "Nederlands", "Čeština", "Türkçe", "日本語"]) await expect(group.getByRole("checkbox", { name: new RegExp(name) })).toHaveCount(1);
  await expect(spanish).not.toBeChecked();

  await spanish.check();
  await expect.poll(stored).toEqual(["es"]);
  // Exactly one: the speech recognition is told it as well (where it is set up).
  const { transcription } = z.looseObject({ transcription: z.boolean() }).parse(await (await page.request.get(`/api/meetings/settings?workspaceId=${boot.workspace.id}`)).json());
  await expect(group.getByText(/Spracherkennung/)).toHaveCount(transcription ? 1 : 0);
  await french.check();
  await english.check();
  await expect.poll(stored).toEqual(["en", "fr", "es"]);

  await page.reload();
  await expect(spanish).toBeChecked({ timeout: 30_000 });
  await expect(french).toBeChecked();
  await expect(english).toBeChecked();
  await expect(group.getByRole("checkbox", { name: /Deutsch/ })).not.toBeChecked();

  await french.uncheck();
  await expect.poll(stored).toEqual(["en", "es"]);
  // Back to none.
  await spanish.uncheck();
  await english.uncheck();
  await expect.poll(stored).toEqual([]);
});
