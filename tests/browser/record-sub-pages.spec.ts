import { test, expect, type Page } from "@playwright/test";
import { openRecord, recordAction } from "./phone-record";

// Issue #231 (wave 3): sub-pages under a record – created from the record's
// page, shown in the record, in the sidebar under the record and in the
// breadcrumb; a loose page moved below the record with "Verschieben"; the
// record deleted (its sub-page goes to the trash) and restored; the record
// shared with "Unterseiten einbeziehen" so a visitor opens the sub-page.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.RECORD_PAGES_SHOTS;
async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  return { boot, command };
}
async function shot(page: Page, name: string, project: string) {
  if (!shots) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${shots}/${name}-${project}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("sub-pages under a record: create, show, move, delete with the record, restore, share", async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const desktop = info.project.name === "desktop";
  const { boot, command } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Anforderungen ${tag}`, kind: "database", databaseKind: "empty" });
  const record = await command({ action: "row.create", pageId: db.id, cells: { title: `U3a Schnittstelle ${tag}` } });
  await command({ action: "row.create", pageId: db.id, cells: { title: `Andere Anforderung ${tag}` } });

  // From the record's page: "Unterseite hinzufügen" asks as below any page (#1883).
  await page.goto(`/#page=${db.id}&row=${record.id}&full=1`);
  const recordPage = openRecord(page);
  await expect(recordPage).toBeVisible();
  const subPages = recordPage.locator(".record-subpages");
  await expect(subPages.getByRole("heading", { name: "Unterseiten" })).toBeVisible();
  await subPages.getByRole("button", { name: "Unterseite hinzufügen" }).click();
  const newPage = page.getByRole("dialog", { name: "Neue Seite" });
  await newPage.getByRole("textbox", { name: "Name", exact: true }).fill(`Gesprächsnotizen ${tag}`);
  await newPage.getByRole("button", { name: "Seite erstellen" }).click();
  await expect.poll(() => new URL(page.url()).hash, { timeout: 30_000 }).not.toContain("row=");
  const created = new URL(page.url()).hash.match(/page=([0-9a-f-]{36})/)![1];
  await expect(page.locator(".page-title")).toHaveValue(`Gesprächsnotizen ${tag}`, { timeout: 30_000 });
  const stored = (await (await page.request.get(`/api/pages/${created}`)).json()).page;
  expect([stored.parent_id, stored.parent_row_id]).toEqual([db.id, record.id]);

  // The breadcrumb: … / database / record / sub-page, each a link.
  const path = page.locator(".breadcrumb-path");
  if (desktop) {
    await expect(path.getByRole("link", { name: `Anforderungen ${tag}` })).toBeVisible();
    await expect(path.getByRole("link", { name: `U3a Schnittstelle ${tag}` })).toHaveAttribute("href", `#page=${db.id}&row=${record.id}&full=1`);
  }
  await expect(path.locator(".breadcrumb-current")).toContainText(`Gesprächsnotizen ${tag}`);

  // The sidebar: the record below its database, the page below the record.
  if (desktop) {
    const item = page.locator(`[data-record-tree="record:${db.id}:${record.id}"]`);
    await expect(item).toBeVisible();
    await expect(item).toContainText(`U3a Schnittstelle ${tag}`);
    await expect(page.locator(`.page-nav[data-page-id="${created}"]`)).toBeVisible();
    // Records without sub-pages stay in the database.
    await expect(page.locator(".record-tree-item", { hasText: `Andere Anforderung ${tag}` })).toHaveCount(0);
    await shot(page, "sub-page-breadcrumb-sidebar", info.project.name);
  } else await shot(page, "sub-page-breadcrumb", info.project.name);

  // A loose page (a stand-in's child) moved below the record with "Verschieben".
  const loose = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Flussdiagramme ${tag}` });
  await page.goto(`/#page=${loose.id}`);
  await page.getByRole("button", { name: "Seitenaktionen" }).click();
  await page.getByRole("menuitem", { name: "Verschieben …", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Seite verschieben" });
  // The database found by its name (#929); Enter on a database asks for the record.
  const search = dialog.getByRole("combobox", { name: "Ziel suchen" });
  await search.fill(`Anforderungen ${tag}`);
  // The destinations' list: the workspace <select> above it (shown once the
  // account has a second workspace, e.g. from earlier specs) has options too.
  await expect(dialog.getByRole("listbox", { name: "Ziele" }).getByRole("option").first()).toContainText(`Anforderungen ${tag}`);
  await search.press("Enter");
  await expect(dialog.getByLabel("Unter Eintrag")).toBeVisible();
  await dialog.getByLabel("Unter Eintrag").selectOption({ label: `U3a Schnittstelle ${tag}` });
  await dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => (await (await page.request.get(`/api/pages/${loose.id}`)).json()).page.parent_row_id)
    .toBe(record.id);

  // The record lists both sub-pages (its page and its dialog).
  await page.goto(`/#page=${db.id}&row=${record.id}&full=1`);
  await expect(subPages.locator(".record-subpage")).toHaveText([new RegExp(`Gesprächsnotizen ${tag}`), new RegExp(`Flussdiagramme ${tag}`)]);
  // In the sidebar only the record is the active entry; its database is
  // an ancestor, like the parent of an open sub-page.
  if (desktop) {
    const item = page.locator(`[data-record-tree="record:${db.id}:${record.id}"]`);
    await expect(item).toHaveAttribute("aria-selected", "true");
    await expect(item).toHaveClass(/\bselected\b/);
    const database = page.locator(`.page-nav[data-page-id="${db.id}"]`);
    await expect(database).toHaveAttribute("aria-selected", "false");
    await expect(database).not.toHaveClass(/\bselected\b/);
    await expect(database).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator('.sidebar [aria-selected="true"].page-nav')).toHaveCount(1);
  }
  // The "moved" notice with its Undo goes first (not in the pictures).
  const toast = page.locator(".toast");
  if (await toast.count()) await toast.getByRole("button", { name: "Meldung schließen" }).click().catch(() => {});
  await expect(toast).toHaveCount(0, { timeout: 15_000 });
  await subPages.scrollIntoViewIfNeeded();
  await shot(page, "record-page-sub-pages", info.project.name);
  await page.goto(`/#page=${db.id}&row=${record.id}`);
  const modal = page.locator(".modal .row-detail");
  await expect(modal.locator(".record-subpages .record-subpage")).toHaveCount(2);
  await modal.locator(".record-subpages").scrollIntoViewIfNeeded();
  await shot(page, "record-dialog-sub-pages", info.project.name);

  // Deleting the record takes its sub-pages to the trash; restoring brings them back.
  await command({ action: "row.delete", pageId: db.id, rowId: record.id });
  let pages = (await (await page.request.get("/api/bootstrap")).json()).pages as { id: string; deleted_at: string | null }[];
  expect(pages.find((p) => p.id === created)?.deleted_at).toBeTruthy();
  expect(pages.find((p) => p.id === loose.id)?.deleted_at).toBeTruthy();
  await page.goto("/#trash");
  await expect(page.getByText(`U3a Schnittstelle ${tag}`).first()).toBeVisible();
  await command({ action: "row.trash.restore", trashId: record.id });
  pages = (await (await page.request.get("/api/bootstrap")).json()).pages;
  expect(pages.find((p) => p.id === created)?.deleted_at).toBeNull();
  expect(pages.find((p) => p.id === loose.id)?.deleted_at).toBeNull();

  // Shared with "Unterseiten einbeziehen": the visitor opens the sub-page,
  // and nothing of the database.
  await page.goto(`/#page=${db.id}&row=${record.id}&full=1`);
  await recordAction(page, recordPage, "Eintrag teilen", "Teilen");
  const share = page.getByRole("dialog", { name: "Eintrag teilen" });
  await share.getByRole("button", { name: "Neuer Link" }).click();
  await share.getByLabel("Linkname").fill("Kunde");
  await share.getByRole("switch", { name: "Unterseiten einbeziehen" }).click();
  await share.getByRole("button", { name: "Link erstellen" }).click();
  await expect(share.locator(".sh-link").filter({ hasText: "Kunde" })).toContainText("mit Unterseiten");
  const shares = await command({ action: "record.shares", pageId: db.id, rowId: record.id });
  const token = shares.links[0].token as string;
  const visitor = await browser.newContext({ locale: "de-DE", viewport: page.viewportSize()! });
  const guest = await visitor.newPage();
  await guest.goto(`/share/${token}`);
  const children = guest.locator(".public-children");
  await expect(children.getByRole("link", { name: new RegExp(`Gesprächsnotizen ${tag}`) })).toBeVisible();
  await children.getByRole("link", { name: new RegExp(`Gesprächsnotizen ${tag}`) }).click();
  await expect(guest.getByRole("heading", { level: 1, name: `Gesprächsnotizen ${tag}` })).toBeVisible();
  await expect(guest.locator(".public-breadcrumb")).toContainText(`U3a Schnittstelle ${tag}`);
  await expect(guest.locator("body")).not.toContainText(`Anforderungen ${tag}`);
  expect((await guest.request.get(`/share/${token}/${db.id}`)).status()).toBe(404);
  await visitor.close();
  expect(errors).toEqual([]);
});

// Issue #1883: from the record's dialog, a page of another kind; and a
// whiteboard made while embedding one lies below the record as well.
test("a whiteboard below a record: from the record's dialog and from its document", async ({ page }, info) => {
  test.setTimeout(120_000);
  const { boot, command } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Projekte ${tag}`, kind: "database", databaseKind: "empty" });
  const record = await command({ action: "row.create", pageId: db.id, cells: { title: `Umzug ${tag}` } });
  const stored = async (title: string) => {
    const pages = (await (await page.request.get("/api/bootstrap")).json()).pages as { title: string; kind: string; parent_id: string; parent_row_id: string }[];
    const found = pages.find((p) => p.title === title);
    return found && [found.kind, found.parent_id, found.parent_row_id];
  };

  await page.goto(`/#page=${db.id}&row=${record.id}`);
  await page.locator(".modal .row-detail .record-subpages").getByRole("button", { name: "Unterseite hinzufügen" }).click();
  const newPage = page.getByRole("dialog", { name: "Neue Seite" });
  await newPage.getByRole("radio", { name: "Whiteboard" }).click();
  await newPage.getByRole("textbox", { name: "Name", exact: true }).fill(`Mindmap ${tag}`);
  await newPage.getByRole("button", { name: "Seite erstellen" }).click();
  // The new page is in front: the dialog and the record's one are gone.
  await expect(newPage).toHaveCount(0);
  await expect(page.locator(".modal .row-detail")).toHaveCount(0);
  await expect.poll(() => stored(`Mindmap ${tag}`)).toEqual(["whiteboard", db.id, record.id]);

  await page.goto(`/?x#page=${db.id}&row=${record.id}&full=1`);
  const text = openRecord(page).locator(".ProseMirror").first();
  await text.click();
  await page.keyboard.type("/whiteboard");
  await page.keyboard.press("Enter");
  const embed = page.getByRole("dialog", { name: "Whiteboard einbetten" });
  await embed.getByRole("textbox", { name: "Whiteboard suchen" }).fill(`Skizze ${tag}`);
  await embed.getByRole("button", { name: "Neues Whiteboard erstellen" }).click();
  await expect.poll(() => stored(`Skizze ${tag}`)).toEqual(["whiteboard", db.id, record.id]);
});

test("a drawing imported in a record lies below the record", async ({ page }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => (await page.request.post("/api/command", { headers: { origin }, data })).json();
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const db = await command({ action: "page.create", ...where, title: `Zeichnungen ${Date.now()}`, kind: "database" });
  const record = await command({ action: "row.create", pageId: db.id, cells: { title: "Messe" } });
  const response = await page.request.post("/api/whiteboards/import", {
    headers: { origin },
    multipart: {
      ...where,
      parentId: db.id,
      parentRowId: record.id,
      file: { name: "Skizze.excalidraw", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ type: "excalidraw", elements: [{ id: "a", type: "rectangle", x: 0, y: 0, width: 50, height: 50 }] })) },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const { pageId, id } = await response.json();
  const board = (await (await page.request.get(`/api/pages/${pageId || id}`)).json()).page;
  expect(board.parent_row_id).toBe(record.id);
});

test("“Umwandeln in → Seite” in a record's text puts the page below the record", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The block menu with a mouse; phones have the same entry.");
  const { boot, command } = await setup(page);
  const tag = `${Date.now()}`;
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Umwandeln ${tag}`, kind: "database", databaseKind: "empty" });
  const record = await command({ action: "row.create", pageId: db.id, cells: { title: `Eintrag ${tag}` } });
  await page.goto(`/#page=${db.id}&row=${record.id}&full=1`);
  const text = openRecord(page).locator(".ProseMirror").first();
  await text.click();
  await page.keyboard.type(`Eigene Seite ${tag}`);
  await text.getByText(`Eigene Seite ${tag}`).hover();
  await openRecord(page).getByRole("button", { name: `Blockaktionen: Absatz · Eigene Seite ${tag}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Umwandeln in …" }).hover();
  await page.getByRole("menu", { name: "Umwandeln in …" }).getByRole("menuitem", { name: "Seite", exact: true }).click();
  const link = text.getByRole("link", { name: `Eigene Seite ${tag}` });
  await expect(link).toBeVisible();
  const id = (await link.getAttribute("href"))!.match(/#page=([0-9a-f-]{36})$/)![1];
  const stored = (await (await page.request.get(`/api/pages/${id}`)).json()).page;
  expect([stored.title, stored.parent_id, stored.parent_row_id]).toEqual([`Eigene Seite ${tag}`, db.id, record.id]);
});
