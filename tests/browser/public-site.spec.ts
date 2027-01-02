import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";
import { pageErrors } from "./engines";

// The side bar of publications (lib/public-site.ts, components/public-site-nav.tsx):
// the tree of the published pages (current page marked, its parents open),
// the search over them – never an unpublished page –, the drawer on
// phones, the publisher's switch, and a whole space published from its
// menu (lib/space-publication.ts).
// An answer made up by the test (page.route) has to reach the page: in Safari
// the service worker asks itself, past it.
test.use({ serviceWorkers: "block" });

async function setup(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  return { origin, boot, command };
}

test("a publication with sub-pages: tree, search, drawer and the publisher's switch", async ({ page }, testInfo) => {
  const errors = pageErrors(page);
  const { boot, command } = await setup(page);
  const stamp = `${testInfo.project.name} ${Date.now()}`;
  const create = async (title: string, parentId?: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, parentId })).id as string;
  const root = await create(`Handbuch ${stamp}`);
  const a = await create("Kapitel A", root);
  const a1 = await create("Unterseite Alpha", a);
  await create("Kapitel B", root);
  // Not published: never in the tree or the search.
  await create(`Geheimplan ${stamp}`);
  await command({ action: "page.publish", pageId: root, enabled: true, includeChildren: true });
  const token = (await (await page.request.get(`/api/pages/${root}`)).json()).page.public_token as string;
  const phone = testInfo.project.name === "mobile";

  await page.goto(`/share/${token}/${a1}`);
  const nav = page.getByRole("navigation", { name: "Seiten der Veröffentlichung" });
  const menu = page.getByRole("button", { name: "Seiten anzeigen" });
  if (phone) {
    await expect(nav).toBeHidden();
    await menu.click();
    const drawer = page.getByRole("dialog", { name: "Seiten" });
    await expect(drawer).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Seiten durchsuchen" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();
    await menu.click();
  } else await expect(menu).toBeHidden();
  await expect(nav).toBeVisible();
  if (!phone) {
    // Past the tree with the first Tab stop (#2025).
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Zum Inhalt", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Unterseite Alpha", level: 1 })).toBeFocused();
  }
  // The current page, two levels down: marked, its parents open.
  await expect(nav.getByRole("link", { name: "Unterseite Alpha" })).toHaveAttribute("aria-current", "page");
  const caret = nav.getByRole("button", { name: "Kapitel A zuklappen" });
  await expect(caret).toHaveAttribute("aria-expanded", "true");
  await caret.click();
  await expect(nav.getByRole("link", { name: "Unterseite Alpha" })).toBeHidden();
  await nav.getByRole("button", { name: "Kapitel A aufklappen" }).click();
  await expect(nav.getByRole("link", { name: "Unterseite Alpha" })).toBeVisible();
  // The path names every page above.
  await expect(page.getByRole("navigation", { name: "Pfad" })).toContainText("Kapitel A");
  // The current page has no sub-pages: no list under it (with sub-pages, the
  // list shows below 1024 px, where the side bar is a closed drawer).
  await expect(page.getByRole("navigation", { name: "Unterseiten" })).toHaveCount(0);

  // The search: published titles only.
  const search = page.getByRole("searchbox", { name: "Seiten durchsuchen" });
  await search.fill("Alpha");
  const results = page.getByRole("list", { name: "Suchergebnisse" });
  await expect(results.getByRole("link", { name: /Unterseite Alpha/ })).toBeVisible();
  await search.fill("Geheimplan");
  await expect(page.getByText("Keine Treffer")).toBeVisible();
  await search.fill("Kapitel B");
  await results.getByRole("link", { name: /Kapitel B/ }).click();
  await expect(page.getByRole("heading", { name: "Kapitel B" })).toBeVisible();

  // Switched off by the publisher: the list of sub-pages as before.
  await command({ action: "page.publish", pageId: root, enabled: true, includeChildren: true, sidebar: false });
  await page.goto(`/share/${token}`);
  await expect(page.getByRole("navigation", { name: "Unterseiten" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Seiten anzeigen" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a whole space published from its menu", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "The space's menu sits in the sidebar of the desktop layout.");
  const errors = pageErrors(page);
  const { boot, command } = await setup(page);
  const name = `Website ${Date.now()}`;
  const space = (await command({ action: "space.create", workspaceId: boot.workspace.id, name, private: true })).id as string;
  for (const title of ["Willkommen", "Anleitungen", "Kontakt"]) await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space, title });
  // The state fails to load once: the dialog says so and tries again.
  let refused = 0;
  await page.route("**/api/command", (route) => {
    if (refused || !route.request().postData()?.includes('"space.publication"')) return route.continue();
    refused++;
    return route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' });
  });
  await page.goto("/#home");
  await page.getByRole("button", { name: `Bereich ${name} verwalten` }).click();
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Im Web veröffentlichen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Bereich im Web veröffentlichen" });
  await expect(dialog).toBeVisible();
  await dialog.locator(".load-failed").getByRole("button", { name: "Erneut versuchen" }).click();
  await dialog.getByRole("switch", { name: "Im Web veröffentlichen" }).click();
  const link = dialog.getByRole("textbox", { name: "Öffentlicher Link" });
  await expect(link).toHaveValue(/\/share\//);
  const url = await link.inputValue();
  await expect(dialog.getByText("3 Seiten veröffentlicht.")).toBeVisible();
  await page.goto(url);
  const nav = page.getByRole("navigation", { name: "Seiten der Veröffentlichung" });
  for (const title of ["Willkommen", "Anleitungen", "Kontakt"]) await expect(nav.getByRole("link", { name: title })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Willkommen" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name, exact: true }).first()).toBeVisible();
  // A new page joins by itself.
  await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space, title: "Neuigkeiten" });
  await page.reload();
  await expect(nav.getByRole("link", { name: "Neuigkeiten" })).toBeVisible();
  expect(errors).toEqual([]);
});
