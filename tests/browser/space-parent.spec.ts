import { test, expect, type Page } from "@playwright/test";

// "Übergeordneter Bereich" in a space's settings (#2014): a space goes into
// another one after a question about access, the message takes it back, the
// open page stays open and the sidebar shows the new place; from there it
// goes back to the top level.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, tag: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = boot.workspace.id as string;
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return await response.json();
  };
  const shelf = `Reiseführer ${tag}`,
    parent = `Bibliotheken ${tag}`;
  const shelfId = (await command({ action: "space.create", workspaceId, name: shelf })).id as string;
  const parentId = (await command({ action: "space.create", workspaceId, name: parent })).id as string;
  const book = (await command({ action: "page.create", workspaceId, spaceId: shelfId, title: `Lissabon ${tag}` })).id as string;
  const parentOf = async () => {
    const now = await (await page.request.get(`/api/bootstrap?workspace=${workspaceId}`)).json();
    return (now.spaces.find((s: { id: string }) => s.id === shelfId).parent_id ?? null) as string | null;
  };
  return { shelf, parent, shelfId, parentId, book, parentOf };
}
async function openNavigation(page: Page, mobile: boolean) {
  if (mobile && !(await page.locator(".app-shell").getAttribute("class"))?.includes("nav-open"))
    await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
}

test("a space goes into another one, back with undo, and to the top level again", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tag = `${info.project.name}${Date.now()}`;
  const f = await setup(page, tag);
  await page.goto(`/#page=${f.book}`);
  const own = page.locator(`.sidebar .nav-section[data-space-id="${f.shelfId}"]`),
    around = page.locator(`.sidebar .nav-section[data-space-id="${f.parentId}"]`);
  const question = page.getByRole("alertdialog");

  const intoParent = async () => {
    await openNavigation(page, mobile);
    await own.getByRole("button", { name: `Bereich ${f.shelf} verwalten`, exact: true }).click();
    await page.getByRole("menuitem", { name: "Bereich bearbeiten …" }).click();
    const settings = page.getByRole("dialog", { name: "Bereich verwalten" });
    const choice = settings.getByRole("combobox", { name: "Übergeordneter Bereich" });
    await expect(choice).toBeEnabled({ timeout: 30_000 });
    // Not into itself.
    await expect(choice.locator(`option[value="${f.shelfId}"]`)).toHaveCount(0);
    await choice.selectOption(f.parentId);
    await settings.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(question).toContainText(`„${f.shelf}“ nach „${f.parent}“ verschieben?`);
    await expect(question).toContainText(`Danach gelten die Rechte von „${f.parent}“`);
    return settings;
  };

  // Cancelled: nothing moved, the choice still stands in the dialog.
  const settings = await intoParent();
  await question.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(settings.getByRole("combobox", { name: "Übergeordneter Bereich" })).toHaveValue(f.parentId);
  expect(await f.parentOf()).toBe(null);
  await settings.getByRole("button", { name: "Speichern", exact: true }).click();
  await question.getByRole("button", { name: "Verschieben", exact: true }).click();
  await expect(settings).toHaveCount(0);
  await expect(page.getByText(`„${f.shelf}“ liegt jetzt in „${f.parent}“.`)).toBeVisible();
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect.poll(f.parentOf).toBe(null);
  await openNavigation(page, mobile);
  await expect(own).toBeVisible();

  // Moved for good: a folder in its new place, unfolded, the page still open.
  await intoParent();
  await question.getByRole("button", { name: "Verschieben", exact: true }).click();
  await expect.poll(f.parentOf).toBe(f.parentId);
  await expect(page).toHaveURL(new RegExp(f.book));
  await openNavigation(page, mobile);
  await expect(own).toHaveCount(0);
  await expect(around.locator(".subspace-row").filter({ hasText: f.shelf })).toBeVisible();

  // From the sub-space's own settings back to the top level.
  await page.goto(`/#space/${f.shelfId}`);
  await page.getByRole("button", { name: "Unterbereich bearbeiten …" }).click();
  const sub = page.getByRole("dialog", { name: `Unterbereich „${f.shelf}“` });
  const choice = sub.getByRole("combobox", { name: "Übergeordneter Bereich" });
  await expect(choice).toBeEnabled({ timeout: 30_000 });
  await expect(choice).toHaveValue(f.parentId);
  await choice.selectOption({ label: "Kein übergeordneter Bereich" });
  await sub.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(question).toContainText("auf die oberste Ebene verschieben?");
  await question.getByRole("button", { name: "Verschieben", exact: true }).click();
  await expect.poll(f.parentOf).toBe(null);
  await openNavigation(page, mobile);
  await expect(own).toBeVisible();
  expect(errors).toEqual([]);
});
