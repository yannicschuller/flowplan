import { test, expect } from "@playwright/test";

// The search of "Seite verschieben" (#929, components/move-target-picker.tsx):
// typing finds a page by its title (case and accents aside) with its path,
// Enter moves the page there, and the next move offers the destination
// under "Zuletzt benutzt". Escape first empties the search, then closes.

test("move dialog: search a destination, Enter moves, then it is recently used", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const desktop = info.project.name === "desktop";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const tag = `${info.project.name}${Date.now()}`;
  const spaceId = boot.spaces[0].id as string;
  const shelf = await command({ action: "page.create", spaceId, title: `Ablage ${tag}`, kind: "document" });
  const target = await command({ action: "page.create", spaceId, parentId: shelf.id, title: `Übergabe ${tag}`, kind: "document" });
  // Read-only: the server takes no page below it, so it is not offered.
  const closed = await command({ action: "page.create", spaceId, title: `Überholt ${tag}`, kind: "document" });
  await command({ action: "page.update", pageId: closed.id, patch: { locked: true } });
  const first = await command({ action: "page.create", spaceId, title: `Notiz eins ${tag}`, kind: "document" });
  const second = await command({ action: "page.create", spaceId, title: `Notiz zwei ${tag}`, kind: "document" });
  const parentOf = async (id: string) => (await (await page.request.get(`/api/pages/${id}`)).json()).page.parent_id;
  const openMove = async (id: string) => {
    await page.goto(`/#page=${id}`);
    await page.getByRole("button", { name: "Seitenaktionen" }).click();
    await page.getByRole("menuitem", { name: "Verschieben …", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Seite verschieben" });
    await expect(dialog).toBeVisible();
    return dialog;
  };

  let dialog = await openMove(first.id);
  const search = dialog.getByRole("combobox", { name: "Ziel suchen" });
  // The search has the focus on desktops; on touch screens no keyboard pops up.
  if (desktop) await expect(search).toBeFocused();
  else await expect(search).not.toBeFocused();
  // The buttons at the dialog's foot, as far from the list as in every dialog.
  if (desktop) {
    const gap = () => dialog.evaluate((el) => el.querySelector(".modal-foot .button")!.getBoundingClientRect().top - el.querySelector("[role=listbox]")!.getBoundingClientRect().bottom);
    await expect.poll(gap).toBeLessThan(28);
  }
  // Nothing moved yet: no "Zuletzt benutzt".
  await expect(dialog.getByRole("group", { name: "Zuletzt benutzt" })).toHaveCount(0);
  await search.fill(`uberholt ${tag}`);
  await expect(dialog.getByRole("listbox", { name: "Ziele" }).getByRole("option")).toHaveCount(0);
  // Without the accent, lower case.
  await search.fill(`uber ${tag}`);
  const results = dialog.getByRole("listbox", { name: "Ziele" }).getByRole("option");
  await expect(results).toHaveCount(1);
  await expect(results.first()).toContainText(`Übergabe ${tag}`);
  await expect(results.first().locator(".move-target-path")).toContainText(`Ablage ${tag}`);
  await expect(results.first().locator("mark").first()).toHaveText("Über");
  await expect(search).toHaveAttribute("aria-activedescendant", (await results.first().getAttribute("id"))!);
  await search.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => parentOf(first.id)).toBe(target.id);

  // The next move offers it at the top.
  dialog = await openMove(second.id);
  const recent = dialog.getByRole("group", { name: "Zuletzt benutzt" });
  await expect(recent.getByRole("option")).toHaveCount(1);
  await expect(recent.getByRole("option")).toContainText(`Übergabe ${tag}`);
  if (desktop) {
    // Escape empties the search first, the next one closes the dialog.
    await search.fill("abl");
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(dialog).toBeVisible();
    await search.press("Escape");
    await expect(dialog).toHaveCount(0);
    dialog = await openMove(second.id);
  }
  await dialog.getByRole("group", { name: "Zuletzt benutzt" }).getByRole("option").click();
  await dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => parentOf(second.id)).toBe(target.id);
});
