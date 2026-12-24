import { test, expect } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// The collection editor's quick conditions: a new collection with a tag
// chip, saved, lists the tagged page; the stored query is the plain #tag.
test("a new collection from a tag chip lists the tagged page", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => (await page.request.post("/api/command", { headers: { origin }, data })).json();
  const tag = `Chip${testInfo.project.name}${Date.now()}`;
  const tagged = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Mit Tag ${tag}` })).id;
  await command({ action: "page.properties", pageId: tagged, addTags: [tag] });
  await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Ohne Tag ${tag}` });

  await page.goto("/#home");
  // Without a collection the sidebar has no such section: the quick search
  // creates the first one.
  const input = page.getByLabel("Suchen oder Befehl");
  // The keyboard is heard once the workspace is there.
  await expect(async () => {
    if (!(await input.isVisible())) await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await input.fill(">Neue Sammlung");
  await input.press("Enter");
  const editor = page.getByRole("dialog", { name: "Neue Sammlung", exact: true });
  await editor.getByLabel("Name", { exact: true }).fill(`Getaggt ${tag}`);
  // Nothing chosen yet: the empty state, Save waits for a condition.
  await expect(editor.getByText("Noch keine Bedingung.", { exact: false })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Speichern", exact: true })).toBeDisabled();
  // Advanced stays folded for a new collection.
  await expect(editor.getByRole("button", { name: "Erweitert" })).toHaveAttribute("aria-expanded", "false");

  await editor.getByRole("group", { name: "Bedingung hinzufügen" }).getByRole("button", { name: "Tag", exact: true }).click();
  const picker = editor.getByRole("group", { name: "Tag", exact: true });
  const filter = picker.getByLabel("Auswahl filtern");
  if (await filter.isVisible()) await filter.fill(tag);
  await picker.getByRole("button", { name: `#${tag}`, exact: true }).click();
  await expect(editor.getByRole("list", { name: "Bedingungen" }).getByText(`Tag ist ${tag}`, { exact: true })).toBeVisible();
  await expect(editor.getByText("1 Seite oder Eintrag passt")).toBeVisible();
  await editor.getByRole("button", { name: "Speichern", exact: true }).click();

  await expect(page.getByRole("heading", { name: `Getaggt ${tag}` })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(`Mit Tag ${tag}`) })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(`Ohne Tag ${tag}`) })).toHaveCount(0);
  const list = await (await page.request.get(`/api/collections?workspace=${boot.workspace.id}`)).json();
  const saved = (list.collections ?? list).find((c: { name: string }) => c.name === `Getaggt ${tag}`);
  expect(saved?.query).toBe(`#${tag}`);
  expect(errors).toEqual([]);
});
