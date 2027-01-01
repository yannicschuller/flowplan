import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";

// "Kommentare nach dem Absenden nicht mehr änderbar" (#1090): switched on
// in the database's "…" menu; a record's comment then shows a lock with its
// hint instead of pencil and bin, and the workspace's owner removes it
// after confirming – "Kommentar entfernt von <Name>" stays in its place.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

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

test("locked record comments: switched on in the menu, no edit or delete, removed by the owner with a marker", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "The database menu's phone layout has its own specs.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await setup(page);
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Tickets ${testInfo.project.name} ${Date.now()}`, kind: "database" });
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Drucker defekt" } });
  await command({ action: "comment.create", pageId: db.id, rowId: row.id, body: "Toner getauscht" });

  // The switch in the database's "…" menu.
  await page.goto(`/#page=${db.id}`);
  await page.getByRole("button", { name: "Weitere Werkzeuge" }).first().click({ timeout: LOAD });
  await menuLevel(page, "Regeln");
  const item = page.getByRole("menuitemcheckbox", { name: "Kommentare nach dem Absenden nicht mehr änderbar" });
  await expect(item).toHaveAttribute("aria-checked", "false");
  await item.click();
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.settings.lockComments, { timeout: LOAD }).toBe(true);

  // The record: a lock with its hint, no pencil or bin; the owner may remove.
  await page.goto(`/#page=${db.id}&row=${row.id}&full=1`);
  const record = page.locator(".record-page");
  const comment = record.locator(".comment").filter({ hasText: "Toner getauscht" });
  await expect(comment).toBeVisible({ timeout: LOAD });
  await expect(comment.getByRole("button", { name: "Kommentar bearbeiten" })).toHaveCount(0);
  await expect(comment.getByRole("button", { name: "Kommentar löschen" })).toHaveCount(0);
  await expect(comment.getByRole("img", { name: /Nicht mehr änderbar/ })).toBeVisible();
  await page.screenshot({ path: `test-results/comment-lock/${testInfo.project.name}-locked.png` });
  await comment.getByRole("button", { name: "Kommentar entfernen" }).click();
  const dialog = page.getByRole("alertdialog", { name: /^Kommentar entfernen\?/ });
  await expect(dialog).toContainText("Protokoll");
  await dialog.getByRole("button", { name: "Kommentar entfernen" }).click();
  await expect(dialog).toHaveCount(0);
  const marker = record.locator(".comment-removed");
  await expect(marker).toContainText(`Kommentar entfernt von ${boot.user.name}`, { timeout: LOAD });
  await expect(record.getByText("Toner getauscht")).toHaveCount(0);
  await page.screenshot({ path: `test-results/comment-lock/${testInfo.project.name}-removed.png` });
  // A correction is a new comment; the server refuses an edit.
  const data = await (await page.request.get(`/api/pages/${db.id}`)).json();
  const stored = data.comments.find((c: { row_id: string }) => c.row_id === row.id);
  expect(stored.removed.by).toBe(boot.user.name);
  expect(stored.body).toBe("");
  const fresh = await command({ action: "comment.create", pageId: db.id, rowId: row.id, body: "Neu" });
  const refused = await page.request.post("/api/command", { headers: { origin }, data: { action: "comment.edit", pageId: db.id, commentId: fresh.id, version: 1, body: "Anders" } });
  expect(refused.status()).toBe(403);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: db.id });
});
