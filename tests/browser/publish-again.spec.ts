import { test, expect } from "@playwright/test";

// #1413: switching "Im Web veröffentlichen" off asks first; switched on
// again, the same address comes back with its settings.
test("unpublishing asks first, publishing again keeps the address (#1413)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One run covers the dialog.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Wieder ${Date.now()}`, kind: "document" });
  await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: created.id, title: "Unterseite", kind: "document" });
  await command({ action: "page.publish", pageId: created.id, enabled: true, includeChildren: true, autoChildren: true, allowCopy: false });
  await page.goto(`/#page=${created.id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Teilen" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Seite teilen" });
  await dialog.getByRole("tab", { name: /Veröffentlichen/ }).click();
  const link = dialog.getByRole("textbox", { name: "Öffentlicher Link" });
  const address = await link.inputValue();
  expect(address).toContain("/share/");
  const toggle = dialog.getByRole("switch", { name: "Im Web veröffentlichen" });

  // Off asks first; "Abbrechen" leaves it published.
  await toggle.click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("Jeder bereits verschickte Link funktioniert dann nicht mehr");
  await question.getByRole("button", { name: "Abbrechen" }).click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  await toggle.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Nicht mehr veröffentlichen" }).click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect((await page.request.get(new URL(address).pathname)).status()).toBe(404);

  // On again: the same address, with the sub-pages and copying still off.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(link).toHaveValue(address);
  await expect(dialog.getByRole("switch", { name: "Aktuell vorhandene Unterseiten mit veröffentlichen" })).toHaveAttribute("aria-checked", "true");
});
