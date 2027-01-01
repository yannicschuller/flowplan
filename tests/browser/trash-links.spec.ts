import { expect, test, type Page } from "@playwright/test";

// A public link ends for good in the trash: only a page that has one, itself
// or below, is asked about first (lib/trash-question.ts); every other page
// goes at once, with "Rückgängig".
async function setup(page: Page, tag: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return await response.json();
  };
  await command({ action: "profile.onboarded" });
  return {
    create: async (title: string, parentId?: string) =>
      (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${tag}`, ...(parentId ? { parentId } : {}) })).id as string,
    form: async (title: string) => {
      const pageId = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${tag}`, kind: "database" })).id as string;
      await command({ action: "form.update", pageId, enabled: true, internal: false });
      return pageId;
    },
    share: (pageId: string) => command({ action: "share.create", pageId, role: "viewer", name: "Link" }),
    gone: async (id: string) => (await page.request.get(`/api/pages/${id}`)).status() === 404,
  };
}

test("a page with a public link asks before it goes to the trash, any other goes at once", async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now()}`;
  const { create, share, form, gone } = await setup(page, tag);
  const shared = await create("Aushang"),
    signUp = await form("Anmeldung"),
    plain = await create("Notiz");
  await share(shared);
  const trash = async (id: string, title: string) => {
    await page.goto(`/#page=${id}`);
    await expect(page.locator("textarea.page-title")).toHaveValue(`${title} ${tag}`);
    await page.getByRole("button", { name: "Seitenaktionen", exact: true }).click();
    await page.getByRole("menuitem", { name: "In den Papierkorb", exact: true }).click();
  };
  const question = page.getByRole("alertdialog", { name: /in den Papierkorb legen\?/ });
  await trash(shared, "Aushang");
  await expect(question).toContainText(`„Aushang ${tag}“ in den Papierkorb legen? Ihr öffentlicher Link endet endgültig, auch nach dem Wiederherstellen.`);
  await expect(question.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  await question.getByRole("button", { name: "Abbrechen" }).click();
  await expect(question).toHaveCount(0);
  expect(await gone(shared)).toBe(false);
  await expect(page).toHaveURL(new RegExp(shared));

  await trash(shared, "Aushang");
  await question.getByRole("button", { name: "In den Papierkorb" }).click();
  await expect(page.locator(".toast-undo")).toContainText(`„Aushang ${tag}“ in den Papierkorb gelegt`);
  await expect.poll(() => gone(shared)).toBe(true);

  await trash(signUp, "Anmeldung");
  await expect(question).toContainText(`„Anmeldung ${tag}“ in den Papierkorb legen? Ihr öffentliches Formular bleibt danach aus, bis du es wieder einschaltest.`);
  await question.getByRole("button", { name: "In den Papierkorb" }).click();
  await expect.poll(() => gone(signUp)).toBe(true);

  await trash(plain, "Notiz");
  await expect(page.locator(".toast-undo")).toContainText(`„Notiz ${tag}“ in den Papierkorb gelegt`);
  await expect(question).toHaveCount(0);
  await expect.poll(() => gone(plain)).toBe(true);
});

test("a selection asks once and names how many pages have a public link", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same bar on phones; page-tree-bulk.spec.ts selects there.");
  const tag = `auswahl${Date.now()}`;
  const { create, share, gone } = await setup(page, tag);
  const a = await create("Alpha"),
    b = await create("Beta"),
    below = await create("Darunter", b);
  await share(a);
  await share(below);
  let checks = 0;
  page.on("request", (request) => {
    if (request.postData()?.includes('"page.trashCheck"')) checks++;
  });
  await page.goto(`/#page=${a}`);
  const nav = page.locator(".sidebar");
  const title = (name: string) => nav.locator(".page-nav-title").filter({ hasText: `${name} ${tag}` });
  await expect(title("Alpha")).toBeVisible();
  await nav.getByRole("button", { name: "Seiten auswählen" }).first().click();
  await title("Alpha").click();
  await title("Beta").click({ modifiers: ["ControlOrMeta"] });
  const bar = nav.getByRole("toolbar", { name: "Seitenauswahl" });
  await expect(bar).toContainText("2 ausgewählt");
  await bar.getByRole("button", { name: "Papierkorb" }).click();
  const question = page.getByRole("alertdialog", { name: /in den Papierkorb legen\?/ });
  await expect(question).toContainText("2 Seiten samt Unterseiten in den Papierkorb legen? 2 davon haben einen öffentlichen Link. Diese Links enden endgültig, auch nach dem Wiederherstellen.");
  expect(checks).toBe(1);
  // Cancelled: the selection is still there, for something else.
  await question.getByRole("button", { name: "Abbrechen" }).click();
  await expect(bar).toContainText("2 ausgewählt");
  await bar.getByRole("button", { name: "Papierkorb" }).click();
  await question.getByRole("button", { name: "In den Papierkorb" }).click();
  await expect(page.locator(".toast-undo")).toContainText("2 Seiten in den Papierkorb gelegt");
  await expect.poll(() => gone(a)).toBe(true);
  expect(await gone(below)).toBe(true);
});
