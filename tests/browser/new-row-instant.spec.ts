import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import type { JsonValue } from "../../modules/shared/json-value";

// #608: "Neue Zeile" adds the row at once – with the id the browser chose –
// instead of after the server's answer (1–2 s on a slow line), its title
// ready for typing in the table. What is typed meanwhile waits behind the
// creation and is saved; a refused creation removes the row with the
// server's message.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, name: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = createdResult(await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `${name} ${Date.now()}`,
    kind: "database",
    databaseKind: "empty",
  }));
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const titleId = z.string().parse((await read()).database.fields[0].id);
  const titles = async () => (await read()).rows.map((r: { cells: Record<string, JsonValue | undefined> }) => r.cells[titleId] ?? null);
  await page.goto(`/#page=${db.id}`);
  const skip = page.getByRole("dialog").getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  await expect(page.getByRole("button", { name: "Neue Zeile" })).toBeVisible({ timeout: 30_000 });
  return { titles };
}

// row.create answered only once `release()` is called (or refused).
async function holdCreate(page: Page, refuse = false) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let seen = 0;
  await page.route("**/api/command", async (route) => {
    const body = z.looseObject({ action: z.string().optional() }).nullable().parse(route.request().postDataJSON());
    if (body?.action !== "row.create") return route.continue();
    seen++;
    await released;
    if (refuse) return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Keine Berechtigung." }) });
    return route.continue();
  });
  return { release, sent: () => seen };
}

test("#608: the new record opens before the server answered, typing is kept (phone)", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "On a phone the new record opens as a dialog.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { titles } = await setup(page, "Sofort 608");
  const create = await holdCreate(page);
  await page.getByRole("button", { name: "Neue Zeile" }).click();
  const record = page.getByRole("dialog").filter({ has: page.getByLabel("Titel des Eintrags") });
  const title = record.getByLabel("Titel des Eintrags");
  // Open and ready for typing while the creation still waits.
  await expect(title).toBeFocused({ timeout: 2000 });
  expect(create.sent()).toBe(1);
  expect(await titles()).toEqual([]);
  await title.fill("Angebot schreiben");
  await title.press("Enter");
  await expect(page.locator(".data-table tbody tr[data-row-id]")).toHaveCount(1);
  expect(await titles()).toEqual([]);
  create.release();
  // The title waited behind the creation and is saved.
  await expect.poll(titles, { timeout: 15_000 }).toEqual(["Angebot schreiben"]);
  await expect(title).toHaveValue("Angebot schreiben");
  await page.unroute("**/api/command");
  expect(errors).toEqual([]);
});

test("#608: the new row shows before the server answered, typing is kept", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "A computer types the new row's title in place.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { titles } = await setup(page, "Sofort 608");
  const create = await holdCreate(page);
  await page.getByRole("button", { name: "Neue Zeile" }).click();
  // The row stands in the table with its title typed at once, no dialog.
  const row = page.locator(".data-table tbody tr[data-row-id]");
  await expect(row).toHaveCount(1, { timeout: 2000 });
  // The title's field, not the row's selection checkbox before it.
  const title = row.locator('input:not([type="checkbox"])').first();
  await expect(title).toBeFocused({ timeout: 2000 });
  expect(create.sent()).toBe(1);
  expect(await titles()).toEqual([]);
  await title.fill("Angebot schreiben");
  await title.press("Enter");
  await expect(row).toHaveCount(1);
  expect(await titles()).toEqual([]);
  create.release();
  // The title waited behind the creation and is saved.
  await expect.poll(titles, { timeout: 15_000 }).toEqual(["Angebot schreiben"]);
  await expect(row.first()).toContainText("Angebot schreiben");
  await expect(page.getByRole("dialog").filter({ has: page.getByLabel("Titel des Eintrags") })).toHaveCount(0);
  await page.unroute("**/api/command");
  expect(errors).toEqual([]);
});

test("#608: a refused creation removes the row with the server's message", async ({ page }) => {
  const { titles } = await setup(page, "Abgelehnt 608");
  const create = await holdCreate(page, true);
  await page.getByRole("button", { name: "Neue Zeile" }).click();
  await expect(page.locator(".data-table tbody tr[data-row-id]")).toHaveCount(1, { timeout: 2000 });
  create.release();
  // The message stays after the row went: a toast.
  await expect(page.getByText(/Berechtigung/).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".data-table tbody tr[data-row-id]")).toHaveCount(0);
  await page.unroute("**/api/command");
  await page.waitForTimeout(500);
  expect(await titles()).toEqual([]);
});
