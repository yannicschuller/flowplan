// The document list (#1010, modules/app-shell/ui/document-list.tsx): the tree
// chooses where to look – a space or a page with sub-pages – and the list
// shows what is there, with a filter, sorting and a line of text per page.
// Opening a page from it keeps the list where it is. On phones the list is
// a screen between the drawer and the page.
import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";
import { namedBootstrapEntry } from "../helpers/bootstrap-result";
import { menuLevel, openPageMenu, searchPageMenu } from "./page-top-bar";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.DOCLIST_SHOTS || "test-results/document-list";

async function setUp(page: Page, tag: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id: spaceId, name: spaceName } = namedBootstrapEntry(boot.spaces[0]);
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const create = async (title: string, parentId?: string) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId, title, ...(!!parentId && { parentId }) })).id;
  const notes = await create(`Notizen ${tag}`);
  const js = await create(`JavaScript ${tag}`, notes);
  const closures = await create(`Closures ${tag}`, js);
  const rust = await create(`Rust ${tag}`, notes);
  const python = await create(`Python ${tag}`, notes);
  const secret = await create(`Geheim ${tag}`, notes);
  const gone = await create(`Papierkorb ${tag}`, notes);
  // Text for the previews, as if written in the editor.
  const { htmlState } = await import("../../modules/document-model/document-server");
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  // The server may be writing at the same moment: wait for it, as the other specs do.
  db.exec("PRAGMA busy_timeout=5000;");
  const write = (id: string, html: string) =>
    db.prepare("UPDATE documents SET state=?,html=?,generation=? WHERE page_id=?").run(htmlState(html), html, crypto.randomUUID(), id);
  write(js, "<h2>Grundlagen</h2><p>Variablen, Funktionen und Scopes.</p>");
  write(rust, "<p>Ownership und Borrowing.</p>");
  write(python, "<p>Listen und Wörterbücher.</p>");
  write(closures, "<p>Funktionen in Funktionen.</p>");
  write(secret, "<p>STRENG GEHEIM</p>");
  db.close();
  // Locked, protected, in the trash.
  await command({ action: "page.update", pageId: rust, patch: { locked: true } });
  await command({ action: "protection.set", spaceId, password: "geheim-und-lang", current: "geheim-und-lang" });
  await command({ action: "protection.page", pageId: secret, protected: true });
  await command({ action: "page.delete", pageId: gone });
  // Python changed last, Rust first (after the commands above, which count as changes).
  const dates = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  dates.prepare("UPDATE pages SET updated_at=? WHERE id=?").run("2026-01-01 10:00:00", rust);
  dates.prepare("UPDATE pages SET updated_at=? WHERE id=?").run("2026-01-02 10:00:00", secret);
  dates.prepare("UPDATE pages SET updated_at=? WHERE id=?").run("2026-01-03 10:00:00", js);
  dates.prepare("UPDATE pages SET updated_at=? WHERE id=?").run("2026-01-04 10:00:00", python);
  dates.close();
  return { boot, spaceId, spaceName, notes, js, closures, rust, python, secret, gone };
}

const list = (page: Page) => page.getByRole("complementary", { name: "Dokumentliste" });
const rows = (page: Page) => list(page).getByRole("listbox").getByRole("option");
const row = (page: Page, id: string) => list(page).locator(`[data-doclist-id="${id}"]`);
const titles = (page: Page) => list(page).locator(".doclist-title");

test("the document list shows the place chosen in a ⋯ menu, filters, sorts and keeps its place", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "the phone has its own test below");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Braucht den Datenordner des Testservers.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tag = `${Date.now()}`;
  const p = await setUp(page, tag);
  await page.goto(`/#page=${p.python}`);
  await expect(page.locator(".tiptap")).toBeVisible();

  // Off at first; the button in the top bar shows it.
  await expect(list(page)).toHaveCount(0);
  const toggle = page.locator(".topbar").getByRole("button", { name: "Dokumentliste", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(list(page)).toBeVisible();
  // Without a choice: the open page's space.
  await expect(list(page).locator(".doclist-place-name")).toHaveText(p.spaceName);
  await expect(row(page, p.notes)).toBeVisible();

  // A click in the tree only opens the page (#1374): the list keeps its place.
  const tree = page.locator(".sidebar");
  await tree.locator(`.page-nav[data-page-id="${p.notes}"] .page-nav-title`).click();
  await expect(page).toHaveURL(new RegExp(`page=${p.notes}`));
  await expect(list(page).locator(".doclist-place-name")).toHaveText(p.spaceName);
  // The page's ⋯ menu makes its sub-pages the place (K-Note keeps the entry
  // in its "Mehr" submenu; the menu's search lists it flat).
  const subPages = async () => {
    const menu = await openPageMenu(page);
    await searchPageMenu(page, "Unterseiten in der Dokumentliste");
    await menuLevel(page);
    await menu.getByRole("menuitem", { name: "Unterseiten in der Dokumentliste" }).click();
  };
  await subPages();
  await expect(list(page).locator(".doclist-place-name")).toHaveText(`Notizen ${tag}`);
  // Direct sub-pages, the trash left out; the newest first.
  await expect(titles(page)).toHaveText([`Python ${tag}`, `JavaScript ${tag}`, `Geheim ${tag}`, `Rust ${tag}`]);
  await expect(row(page, p.gone)).toHaveCount(0);
  // A line of text per page – none for the protected one, with its mark;
  // the locked one with its lock.
  await expect(row(page, p.js).locator(".doclist-preview")).toHaveText("Grundlagen Variablen, Funktionen und Scopes.");
  await expect(row(page, p.secret)).not.toContainText("STRENG GEHEIM");
  await expect(row(page, p.secret).locator(".doclist-mark")).toHaveCount(1);
  await expect(row(page, p.rust).locator(".doclist-mark")).toHaveCount(1);

  // The filter: title and text.
  const filter = list(page).getByRole("searchbox", { name: "Seiten filtern" });
  await filter.fill("scopes");
  await expect(titles(page)).toHaveText([`JavaScript ${tag}`]);
  await filter.fill("rust");
  await expect(titles(page)).toHaveText([`Rust ${tag}`]);
  await filter.fill("nichts dergleichen");
  await expect(list(page)).toContainText("Keine Seite passt zum Filter.");
  await filter.fill("");

  // Sorting: by title, each way.
  const sort = list(page).getByRole("combobox", { name: "Sortieren" });
  await sort.selectOption("title-asc");
  await expect(titles(page)).toHaveText([`Geheim ${tag}`, `JavaScript ${tag}`, `Python ${tag}`, `Rust ${tag}`]);
  await sort.selectOption("title-desc");
  await expect(titles(page)).toHaveText([`Rust ${tag}`, `Python ${tag}`, `JavaScript ${tag}`, `Geheim ${tag}`]);

  // Opening a page from the list: it opens, the list stays on its place
  // with that page marked.
  await row(page, p.js).click();
  await expect(page).toHaveURL(new RegExp(`page=${p.js}`));
  await expect(page.getByRole("textbox", { name: "Seitentitel" })).toHaveValue(`JavaScript ${tag}`);
  await expect(list(page).locator(".doclist-place-name")).toHaveText(`Notizen ${tag}`);
  await expect(row(page, p.js)).toHaveAttribute("aria-selected", "true");
  // Even a page with sub-pages opened from the list keeps the place.
  await expect(titles(page)).toHaveCount(4);

  // Keys: down from the filter into the rows, Enter opens.
  await filter.focus();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, p.rust)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, p.python)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`page=${p.python}`));
  await expect(list(page).locator(".doclist-place-name")).toHaveText(`Notizen ${tag}`);

  // With sub-pages: the pages below too, with the way to them.
  await list(page).getByRole("checkbox", { name: "Mit Unterseiten" }).check();
  await expect(row(page, p.closures)).toBeVisible();
  await expect(row(page, p.closures).locator(".doclist-path")).toHaveText(`JavaScript ${tag}`);
  await filter.fill("funktionen in");
  await expect(titles(page)).toHaveText([`Closures ${tag}`]);
  await filter.fill("");
  await list(page).getByRole("checkbox", { name: "Mit Unterseiten" }).uncheck();

  // A space's ⋯ menu: "Alle Seiten anzeigen" makes it the place (#1374).
  await tree.locator(`.nav-section[data-space-id="${p.spaceId}"]`).getByRole("button", { name: `Bereich ${p.spaceName} verwalten` }).click();
  await page.getByRole("menuitem", { name: "Alle Seiten anzeigen" }).click();
  await expect(list(page).locator(".doclist-place-name")).toHaveText(p.spaceName);
  await expect(row(page, p.notes)).toBeVisible();
  // … and stays one while the tree's pages open.
  await expect(tree.locator(`.page-nav[data-page-id="${p.notes}"]`)).toBeVisible();
  await tree.locator(`.page-nav[data-page-id="${p.notes}"] .page-nav-title`).click();
  await expect(list(page).locator(".doclist-place-name")).toHaveText(p.spaceName);
  await subPages();
  await expect(list(page).locator(".doclist-place-name")).toHaveText(`Notizen ${tag}`);

  // The width as dragged, kept with the layout like the sidebar's.
  const handle = list(page).getByRole("separator", { name: "Breite der Dokumentliste" });
  await handle.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => Math.round((await list(page).boundingBox())!.width)).toBe(332);

  // A page opened from the list: marked there.
  await row(page, p.js).click();
  await expect(row(page, p.js)).toHaveAttribute("aria-selected", "true");
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.screenshot({ path: `${shots}/desktop-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });

  // On over a reload (the layout cookie, first paint included), the place
  // kept for this window.
  await page.reload();
  await expect(page.locator(".app-shell")).toHaveClass(/\bdoclist-open\b/);
  await expect(list(page).locator(".doclist-place-name")).toHaveText(`Notizen ${tag}`);
  await expect.poll(async () => Math.round((await list(page).boundingBox())!.width)).toBe(332);

  // Narrow windows give the page the room; the choice stays.
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(list(page)).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(list(page)).toBeVisible();

  // The shortcut hides it again.
  await page.locator(".tiptap").click();
  await page.keyboard.press("ControlOrMeta+Alt+KeyV");
  await expect(list(page)).toHaveCount(0);
  await expect(page.locator(".app-shell")).not.toHaveClass(/\bdoclist-open\b/);
  expect(errors).toEqual([]);
});

test("the excerpts answer only for the signed-in person", async ({ playwright }) => {
  const anonymous = await playwright.request.newContext({ baseURL: origin });
  const r = await anonymous.get("/api/page-excerpts?ids=00000000-0000-4000-8000-000000000000");
  expect(r.status()).toBe(401);
  await anonymous.dispose();
});

test("on phones the list is a screen between the drawer and the page", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "phones only");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Braucht den Datenordner des Testservers.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tag = `${Date.now()}`;
  const p = await setUp(page, tag);
  await page.goto(`/#page=${p.notes}`);
  await expect(page.locator(".tiptap")).toBeVisible();
  // Off: no button for it in the top bar.
  await expect(page.locator(".topbar .doclist-toggle")).toBeHidden();

  // The page's ⋯ sheet: its sub-pages in the list.
  await page.getByRole("button", { name: "Seitenaktionen" }).click();
  await menuLevel(page);
  await page.getByRole("menu", { name: "Seitenaktionen" }).getByRole("menuitem", { name: "Unterseiten in der Dokumentliste" }).click();
  await expect(list(page)).toBeInViewport();
  await expect(list(page).locator(".doclist-place-name")).toHaveText(`Notizen ${tag}`);
  await expect(rows(page)).toHaveCount(4);
  await list(page).getByRole("searchbox", { name: "Seiten filtern" }).fill("ownership");
  await expect(titles(page)).toHaveText([`Rust ${tag}`]);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.screenshot({ path: `${shots}/phone-light.png` });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.screenshot({ path: `${shots}/phone-dark.png` });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });

  // A tap opens the page; the top bar leads back to the same list.
  await row(page, p.rust).click();
  await expect(page).toHaveURL(new RegExp(`page=${p.rust}`));
  await expect(list(page)).toHaveCount(0);
  await page.locator(".topbar").getByRole("button", { name: "Zur Dokumentliste" }).click();
  await expect(list(page).locator(".doclist-place-name")).toHaveText(`Notizen ${tag}`);
  await expect(row(page, p.rust)).toHaveAttribute("aria-selected", "true");

  // Back: the drawer with the tree; a space's ⋯ menu there shows its list (#1374).
  await list(page).getByRole("button", { name: "Zurück zum Seitenbaum" }).click();
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
  await page.locator(`.sidebar .nav-section[data-space-id="${p.spaceId}"]`).getByRole("button", { name: `Bereich ${p.spaceName} verwalten` }).click();
  await page.getByRole("menuitem", { name: "Alle Seiten anzeigen" }).click();
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(0);
  await expect(list(page).locator(".doclist-place-name")).toHaveText(p.spaceName);
  await expect(row(page, p.notes)).toBeVisible();

  // Hidden again: the drawer's pages open as before.
  await list(page).getByRole("button", { name: "Dokumentliste ausblenden" }).click();
  await expect(list(page)).toHaveCount(0);
  await expect(page.locator(".topbar .doclist-toggle")).toBeHidden();
  expect(errors).toEqual([]);
});
