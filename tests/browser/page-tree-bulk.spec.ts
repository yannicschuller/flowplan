import { test, expect } from "@playwright/test";
import { holdToShowHandles } from "./tree-handles";
import { movesWithArrows } from "./bar-keys";

test("sidebar selects several pages for moving, duplicating and trashing and drags pages by handle", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  // A new account would see the introduction first.
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const tag = `${testInfo.project.name}${Date.now()}`;
  const create = async (title: string) =>
    (
      await command({
        action: "page.create",
        workspaceId: boot.workspace.id,
        spaceId: boot.spaces[0].id,
        title,
      })
    ).id as string;
  const target = await create(`Ziel ${tag}`),
    a = await create(`Alpha ${tag}`),
    b = await create(`Beta ${tag}`),
    c = await create(`Gamma ${tag}`);
  const pageRow = async (id: string) =>
    (await (await page.request.get(`/api/pages/${id}`)).json()).page;
  const mobile = testInfo.project.name === "mobile";
  await page.goto(`/#page=${target}`);
  await expect(page.locator(".tiptap")).toBeVisible();
  const openNav = async () => {
    if (mobile && !(await page.locator(".app-shell.nav-open").count()))
      await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).click();
  };
  await openNav();
  const nav = page.locator(".sidebar");
  const title = (name: string) =>
    nav.locator(".page-nav-title").filter({ hasText: name });
  if (mobile) {
    await nav.getByRole("button", { name: "Seiten auswählen" }).first().click();
    await nav.getByRole("checkbox", { name: `Alpha ${tag} auswählen` }).check();
    await nav.getByRole("checkbox", { name: `Beta ${tag} auswählen` }).check();
  } else {
    // Shift-click takes the open page along (#1535), so the button starts
    // the selection here; while selecting, Ctrl/⌘-click adds a page.
    await nav.getByRole("button", { name: "Seiten auswählen" }).first().click();
    await title(`Alpha ${tag}`).click();
    // The keyboard selects like the click instead of opening the page, and
    // the row says whether it is selected.
    const beta = nav.locator(`[data-tree-id="${b}"]`);
    await expect(nav.locator(`[role="tree"]:has([data-tree-id="${b}"])`)).toHaveAttribute("aria-multiselectable", "true");
    await beta.focus();
    await page.keyboard.press("Enter");
    await expect(beta).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Space");
    await expect(beta).toHaveAttribute("aria-selected", "false");
    await expect(nav.locator(`[data-tree-id="${a}"]`)).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(new RegExp(`page=${target}`));
    await title(`Beta ${tag}`).click({ modifiers: ["ControlOrMeta"] });
  }
  const bar = nav.getByRole("toolbar", { name: "Seitenauswahl" });
  await expect(bar).toContainText("2 ausgewählt");
  await movesWithArrows(bar, "Fertig", "Verschieben …");
  // It pushes the first space down and does not lie on its title.
  await nav.locator(".sidebar-scroll").evaluate((el) => el.scrollTo(0, 0));
  const covered = () =>
    bar.evaluate((el) => {
      const title = [...document.querySelectorAll(".sidebar .nav-section-title")].find((t) => el.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING)!;
      return el.getBoundingClientRect().bottom - title.getBoundingClientRect().top;
    });
  await expect.poll(covered).toBeLessThanOrEqual(0);
  if (!mobile) {
    // The actions take one line, or as many as the words need that all end
    // at the same edge.
    const ragged = await bar.locator(".page-selection-actions").evaluate((el) => {
      const boxes = [...el.children].map((button) => button.getBoundingClientRect());
      const ends = boxes.map((box) => Math.max(...boxes.filter((other) => other.top < box.bottom && other.bottom > box.top).map((other) => other.right)));
      return ends.filter((end) => Math.abs(end - el.getBoundingClientRect().right) > 1).length;
    });
    expect(ragged).toBe(0);
  }
  await page.screenshot({
    path: `test-results/page-tree-verification/${testInfo.project.name}-selection.png`,
  });
  await bar.getByRole("button", { name: "Verschieben" }).click();
  const dialog = page.getByRole("dialog", { name: "Seiten verschieben" });
  // The destination picker (#929): search, then pick the result.
  await dialog.getByRole("combobox", { name: "Ziel suchen" }).fill(`Ziel ${tag}`);
  await dialog.getByRole("listbox", { name: "Ziele" }).getByRole("option", { name: new RegExp(`Ziel ${tag}`) }).first().click();
  await dialog
    .getByRole("button", { name: "Verschieben", exact: true })
    .click();
  await expect.poll(async () => (await pageRow(a)).parent_id).toBe(target);
  expect((await pageRow(b)).parent_id).toBe(target);
  await expect(bar).toHaveCount(0);

  // Range selection with Shift on desktop, checkboxes on touch.
  await openNav();
  // Tree pages start folded (#97): unfold the target the pages went into.
  const fold = nav
    .locator(`.page-nav[data-page-id="${target}"]`)
    .getByRole("button", { name: /^Unterseiten (öffnen|schließen)$/ });
  await expect(fold).toBeVisible();
  if ((await fold.getAttribute("aria-label")) === "Unterseiten öffnen")
    await fold.click();
  if (mobile) {
    await nav.getByRole("button", { name: "Seiten auswählen" }).first().click();
    await nav.getByRole("checkbox", { name: `Alpha ${tag} auswählen` }).check();
    await nav.getByRole("checkbox", { name: `Beta ${tag} auswählen` }).check();
  } else {
    await nav.getByRole("button", { name: "Seiten auswählen" }).first().click();
    await title(`Alpha ${tag}`).click();
    await title(`Beta ${tag}`).click({ modifiers: ["Shift"] });
    await expect(bar).toContainText("2 ausgewählt");
  }
  await bar.getByRole("button", { name: "In den Papierkorb", exact: true }).click();
  // At once, without a question: "Rückgängig" brings them back.
  const undo = page.locator(".toast", { hasText: "2 Seiten in den Papierkorb gelegt" }).getByRole("button", { name: "Rückgängig" });
  await expect(undo).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Seiten in den Papierkorb" })).toHaveCount(0);
  // Trashed pages are no longer served.
  const gone = async (id: string) =>
    !(await page.request.get(`/api/pages/${id}`)).ok();
  await expect.poll(() => gone(a)).toBe(true);
  expect(await gone(b)).toBe(true);

  // Dragging with the handle (touch devices show it) moves a page.
  if (mobile) {
    await openNav();
    const handle = nav.getByRole("button", { name: `Gamma ${tag} ziehen` });
    const dest = nav.locator(`.page-nav[data-page-id="${target}"]`);
    // On a phone a page's handle shows once the page was held (the
    // compact drawer, #1082).
    const row = nav.locator(`.page-nav[data-page-id="${c}"]`);
    await row.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await row.boundingBox())?.x).toBeGreaterThanOrEqual(0);
    await holdToShowHandles(page, row);
    await dest.scrollIntoViewIfNeeded();
    await handle.scrollIntoViewIfNeeded();
    // Wait until the sliding navigation has settled.
    await expect
      .poll(async () => (await dest.boundingBox())?.x)
      .toBeGreaterThanOrEqual(0);
    const from = await handle.boundingBox(),
      to = await dest.boundingBox();
    await page.mouse.move(
      from!.x + from!.width / 2,
      from!.y + from!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, {
      steps: 8,
    });
    await expect(dest).toHaveClass(/drop-inside/);
    await page.mouse.up();
    await expect.poll(async () => (await pageRow(c)).parent_id).toBe(target);
  } else
    await expect(
      nav.getByRole("button", { name: `Gamma ${tag} ziehen` }),
    ).toBeHidden();
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: target });
  if (!mobile) await command({ action: "page.delete", pageId: c });
});
