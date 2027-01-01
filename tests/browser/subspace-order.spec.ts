import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Sub-spaces in the sidebar (#909): who may write in the space drags a
// sub-space above or below its siblings or uses "Nach oben"/"Nach unten" in
// its menu (right click on the row or its "…"); the menu offers only what
// the person may do; a drop never moves a sub-space into another space.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const db = () => {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  return d;
};

// A workspace with the space Firma (sub-spaces Alpha, Beta, Gamma, made by
// the owner) and Other; a signed-in owner, editor and viewer.
function seed() {
  const run = randomBytes(3).toString("hex");
  const d = db();
  const person = (name: string) => {
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `suborder:${uid}`, name, `${uid}@example.test`, Date.now());
    d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
    return { uid, token };
  };
  const owner = person(`Owner ${run}`),
    editor = person(`Editor ${run}`),
    viewer = person(`Viewer ${run}`);
  const wid = randomUUID();
  d.prepare("INSERT INTO workspaces(id,name,created_by) VALUES(?,?,?)").run(wid, `Sub order ${run}`, owner.uid);
  d.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)").run(wid, owner.uid, "owner");
  d.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)").run(wid, editor.uid, "editor");
  d.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)").run(wid, viewer.uid, "viewer");
  const spaces: Record<string, string> = {};
  const space = (name: string, parent: string | null) => {
    const sid = randomUUID();
    spaces[name] = sid;
    d.prepare("INSERT INTO spaces(id,workspace_id,name,owner_id,visibility,parent_id) VALUES(?,?,?,?,?,?)").run(sid, wid, name, owner.uid, "team", parent);
    const pid = randomUUID();
    d.prepare("INSERT INTO pages(id,workspace_id,space_id,title,created_by) VALUES(?,?,?,?,?)").run(pid, wid, sid, `${name} page`, owner.uid);
    d.prepare("INSERT INTO documents(page_id,html) VALUES(?,?)").run(pid, "<p></p>");
    return sid;
  };
  const firma = space("Firma", null);
  for (const name of ["Alpha", "Beta", "Gamma"]) space(name, firma);
  space("Other", null);
  d.close();
  return { run, wid, owner, editor, viewer, spaces };
}
async function signIn(page: Page, token: string) {
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
}
// The sub-spaces directly in Firma as the sidebar shows them.
const rows = (page: Page) => page.locator('.sidebar .subspace-row[aria-level="1"]');
// A row's name goes on after the sub-space's: ", 1 Seite", ", Eigene Rechte".
const names = (page: Page) => rows(page).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")?.split(", ")[0]));
const row = (page: Page, name: string) => page.locator(`.sidebar .subspace-row[aria-label^="${name}, "]`);
const storedOrder = (parentId: string) => {
  const d = db();
  const list = d.prepare("SELECT name FROM spaces WHERE parent_id=? ORDER BY position,rowid").all(parentId).map((r) => String(r.name));
  d.close();
  return list;
};
const parentOf = (sid: string) => {
  const d = db();
  const parent = d.prepare("SELECT parent_id FROM spaces WHERE id=?").get(sid)!.parent_id;
  d.close();
  return parent;
};

test("an editor reorders sub-spaces with the menu; the order holds for everyone", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The menu by right click; phones hold the row.");
  const f = seed();
  await signIn(page, f.editor.token);
  await page.goto("/#home");
  await expect.poll(() => names(page)).toEqual(["Alpha", "Beta", "Gamma"]);

  // Right click on Beta → "Nach oben".
  await row(page, "Beta").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Aktionen für Beta" });
  await expect(menu).toBeVisible();
  // An editor of Firma: open, settings, new page, sub-space, moves, link;
  // folding and export under "Mehr" – but deleting is for who manages the
  // sub-space.
  await expect(menu.getByRole("menuitem")).toHaveText(["Öffnen", "Bereichseinstellungen …", "Neue Seite", "Unterbereich hinzufügen …", "Nach oben", "Nach unten", "Link kopieren", "Mehr"]);
  await menuLevel(page);
  for (const item of ["Alle aufklappen", "Alle zuklappen", "Als Markdown exportieren …"]) await expect(page.getByRole("menuitem", { name: item, exact: true })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await menu.getByRole("menuitem", { name: "Nach oben", exact: true }).click();
  await expect.poll(() => names(page)).toEqual(["Beta", "Alpha", "Gamma"]);
  await expect(page.locator(".sidebar p[role='status']")).toHaveText("„Beta“ steht jetzt an Position 1 von 3.");
  await expect.poll(() => storedOrder(f.spaces.Firma)).toEqual(["Beta", "Alpha", "Gamma"]);

  // The "…" of the row, then the keyboard inside the menu.
  await row(page, "Gamma").hover();
  await row(page, "Gamma").getByRole("button", { name: "Aktionen für Gamma" }).click();
  const gamma = page.getByRole("menu", { name: "Aktionen für Gamma" });
  await expect(gamma.getByRole("menuitem", { name: "Nach unten", exact: true })).toHaveAttribute("aria-disabled", "true");
  await gamma.getByRole("menuitem", { name: "Nach oben", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => names(page)).toEqual(["Beta", "Gamma", "Alpha"]);

  // "Bereichseinstellungen …" opens the sub-space's settings.
  await row(page, "Alpha").click({ button: "right" });
  await page.getByRole("menu", { name: "Aktionen für Alpha" }).getByRole("menuitem", { name: "Bereichseinstellungen …" }).click();
  await expect(page.getByRole("dialog", { name: "Bereichseinstellungen" })).toBeVisible();
  await page.keyboard.press("Escape");

  // A viewer sees the same order and only what they may do.
  await page.context().clearCookies();
  await signIn(page, f.viewer.token);
  // Reloaded: going to "/#home" from "/#…" only changes the hash and would
  // keep the editor's app (and its bootstrap) loaded.
  await page.goto("/#home");
  await page.reload();
  await expect.poll(() => names(page)).toEqual(["Beta", "Gamma", "Alpha"]);
  await row(page, "Beta").click({ button: "right" });
  const viewerMenu = page.getByRole("menu", { name: "Aktionen für Beta" });
  await expect(viewerMenu.getByRole("menuitem", { name: "Öffnen", exact: true })).toBeVisible();
  for (const item of ["Bereichseinstellungen …", "Neue Seite", "Unterbereich hinzufügen …", "Nach oben", "Nach unten", "In den Papierkorb …"])
    await expect(viewerMenu.getByRole("menuitem", { name: item, exact: true })).toHaveCount(0);
  await viewerMenu.getByRole("menuitem", { name: "Öffnen", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#space/${f.spaces.Beta}$`));
});

test("a space and a sub-space have the same menu, by right click and by its button", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The menu by right click; phones hold the row.");
  const f = seed();
  await signIn(page, f.owner.token);
  await page.goto("/#home");
  await expect.poll(() => names(page)).toEqual(["Alpha", "Beta", "Gamma"]);
  const entries = ["Öffnen", "Bereichseinstellungen …", "Neue Seite", "Unterbereich hinzufügen …", "Nach oben", "Nach unten", "Link kopieren", "Mehr", "In den Papierkorb …"];
  await row(page, "Beta").click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Aktionen für Beta" }).getByRole("menuitem")).toHaveText(entries);
  await page.keyboard.press("Escape");
  const heading = page.locator(`.nav-section[data-space-id="${f.spaces.Firma}"] .space-toggle`);
  const menu = page.getByRole("menu", { name: "Aktionen für Firma" });
  await heading.click({ button: "right" });
  await expect(menu.getByRole("menuitem")).toHaveText(entries);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(heading).toBeFocused();
  // The button opens it and closes it again.
  const button = page.getByRole("button", { name: "Bereich Firma verwalten", exact: true });
  await button.click();
  await expect(menu).toBeVisible();
  await button.click();
  await expect(menu).toHaveCount(0);
  // What only a space has is under "Mehr"; the trash asks first.
  await button.click();
  await menuLevel(page);
  for (const item of ["Alle Seiten anzeigen", "Archiv", "Inhaltspflege …", "Datei hochladen …"]) await expect(page.getByRole("menuitem", { name: item, exact: true })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await menu.getByRole("menuitem", { name: "In den Papierkorb …", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Bereich in den Papierkorb verschieben" })).toBeVisible();
});

test("the owner deletes a sub-space from its menu, with the usual confirmation", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The menu by right click; phones hold the row.");
  const f = seed();
  await signIn(page, f.owner.token);
  await page.goto("/#home");
  await expect.poll(() => names(page)).toEqual(["Alpha", "Beta", "Gamma"]);
  await row(page, "Gamma").click({ button: "right" });
  await page.getByRole("menu", { name: "Aktionen für Gamma" }).getByRole("menuitem", { name: "In den Papierkorb …", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Unterbereich in den Papierkorb verschieben" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "In den Papierkorb" })).toBeDisabled();
  await dialog.getByLabel("Bereichsname zur Bestätigung").fill("Gamma");
  await dialog.getByRole("button", { name: "In den Papierkorb" }).click();
  await expect.poll(() => names(page)).toEqual(["Alpha", "Beta"]);
});

test("sub-spaces are dragged above or below their siblings, never into another space", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Dragging with the mouse; phones use the menu.");
  const f = seed();
  await signIn(page, f.editor.token);
  await page.goto("/#home");
  await expect.poll(() => names(page)).toEqual(["Alpha", "Beta", "Gamma"]);
  // Gamma onto the upper half of Alpha: before it. The drop line shows while dragging.
  const gamma = (await row(page, "Gamma").boundingBox())!,
    alpha = (await row(page, "Alpha").boundingBox())!;
  await page.mouse.move(gamma.x + 60, gamma.y + gamma.height / 2);
  await page.mouse.down();
  await page.mouse.move(alpha.x + 60, alpha.y + 4, { steps: 8 });
  // Chromium fires dragover only on a second move within the same element.
  await page.mouse.move(alpha.x + 64, alpha.y + 5);
  await expect(row(page, "Alpha")).toHaveAttribute("data-drop", "before");
  await page.mouse.up();
  await expect.poll(() => names(page)).toEqual(["Gamma", "Alpha", "Beta"]);
  await expect(page.locator(".subspace-row[data-drop]")).toHaveCount(0);
  // Gamma onto the lower half of Beta: after it.
  const gamma2 = (await row(page, "Gamma").boundingBox())!,
    beta = (await row(page, "Beta").boundingBox())!;
  await page.mouse.move(gamma2.x + 60, gamma2.y + gamma2.height / 2);
  await page.mouse.down();
  await page.mouse.move(beta.x + 60, beta.y + beta.height - 4, { steps: 8 });
  await page.mouse.move(beta.x + 64, beta.y + beta.height - 5);
  await expect(row(page, "Beta")).toHaveAttribute("data-drop", "after");
  await page.mouse.up();
  await expect.poll(() => names(page)).toEqual(["Alpha", "Beta", "Gamma"]);
  await expect.poll(() => storedOrder(f.spaces.Firma)).toEqual(["Alpha", "Beta", "Gamma"]);

  // Dropped on another space: nothing moves, nothing is re-parented.
  const other = (await page.locator(".sidebar .nav-section").filter({ has: page.locator(".space-name", { hasText: "Other" }) }).boundingBox())!;
  const alpha2 = (await row(page, "Alpha").boundingBox())!;
  await page.mouse.move(alpha2.x + 60, alpha2.y + alpha2.height / 2);
  await page.mouse.down();
  await page.mouse.move(other.x + 60, other.y + 10, { steps: 8 });
  await page.mouse.move(other.x + 64, other.y + 11);
  await page.mouse.up();
  await expect.poll(() => names(page)).toEqual(["Alpha", "Beta", "Gamma"]);
  expect(parentOf(f.spaces.Alpha)).toBe(f.spaces.Firma);

  // The order holds after a reload.
  await page.reload();
  await expect.poll(() => names(page)).toEqual(["Alpha", "Beta", "Gamma"]);
});
