import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

// Issue #1200: an open record steps to the record before or after it in
// the view's order – its sort and filter – with the arrows at its top and
// with Alt+↑ / Alt+↓ and K / J (not while typing); the arrows are disabled
// at the ends. Opened from a page, "Zurück zu …" names that page and leads
// back to it, also after stepping (the steps take the record's entry in
// the history).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function setup(page: Page, tag: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = (title: string, kind = "document") =>
    command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind });
  const db = await create(`Bücher ${tag}`, "database");
  const initial = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Titel", type: "text" },
      { id: "rank", name: "Rang", type: "number" },
    ],
    views: [
      {
        id: "table",
        name: "Tabelle",
        type: "table",
        // Highest rank first, rank 0 filtered out.
        filters: [{ field: "rank", op: "gt", value: "0" }],
        sorts: [{ field: "rank", direction: "desc" }],
      },
    ],
  });
  const row = (title: string, rank: number) => command({ action: "row.create", pageId: db.id, cells: { title, rank } });
  const rows = { b: await row(`Beta ${tag}`, 1), a: await row(`Alpha ${tag}`, 3), d: await row(`Delta ${tag}`, 0), c: await row(`Gamma ${tag}`, 2) };
  return { create, db, rows };
}

test("an open record steps through the view's order and goes back to the page it came from", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The desktop arrows; phones have their own pager (database-phone.spec.ts).");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tag = `${Date.now()}`;
  const { create, db, rows } = await setup(page, tag);
  // The page it is opened from later, known to the workspace from the start.
  const notes = await create(`Lesekreis ${tag}`);
  const title = (name: string) => `${name} ${tag}`;

  // The view shows Alpha (3), Gamma (2), Beta (1); Delta (0) is filtered out.
  await page.goto(`/#page=${db.id}`);
  const rowOf = (id: string) => page.locator(`tbody tr[data-row-id="${id}"]`);
  await expect(page.locator("tbody tr[data-row-id]")).toHaveCount(3);
  await expect(rowOf(rows.d.id)).toHaveCount(0);
  await rowOf(rows.c.id).locator(".row-title-link").click();
  const dialog = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(dialog).toBeVisible();
  const recordTitle = dialog.locator(".row-title-input");
  await expect(recordTitle).toHaveValue(title("Gamma"));
  const previous = dialog.getByRole("button", { name: "Vorheriger Eintrag", exact: true });
  const next = dialog.getByRole("button", { name: "Nächster Eintrag", exact: true });
  // Opened from its database: no "Zurück zu …".
  await expect(dialog.locator(".record-came-from")).toHaveCount(0);

  // The buttons.
  await next.click();
  await expect(recordTitle).toHaveValue(title("Beta"));
  await expect(page).toHaveURL(new RegExp(`row=${rows.b.id}`));
  // The last record: "next" is disabled.
  await expect(next).toBeDisabled();
  await expect(previous).toBeEnabled();
  await previous.click();
  await expect(recordTitle).toHaveValue(title("Gamma"));
  await previous.click();
  await expect(recordTitle).toHaveValue(title("Alpha"));
  await expect(previous).toBeDisabled();

  // The keys, with the focus outside fields: J / K and Alt+↓ / Alt+↑.
  await dialog.getByRole("heading", { name: "Eintrag" }).click();
  await page.keyboard.press("j");
  await expect(recordTitle).toHaveValue(title("Gamma"));
  await page.keyboard.press("Alt+ArrowDown");
  await expect(recordTitle).toHaveValue(title("Beta"));
  await page.keyboard.press("k");
  await expect(recordTitle).toHaveValue(title("Gamma"));
  await page.keyboard.press("Alt+ArrowUp");
  await expect(recordTitle).toHaveValue(title("Alpha"));
  // At the start nothing happens.
  await page.keyboard.press("k");
  await expect(recordTitle).toHaveValue(title("Alpha"));
  // While typing in the title, J is a letter.
  await recordTitle.click();
  await recordTitle.press("End");
  await recordTitle.press("j");
  await expect(recordTitle).toHaveValue(`${title("Alpha")}j`);
  await recordTitle.press("Backspace");
  await expect(recordTitle).toHaveValue(title("Alpha"));
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Opened from a page that links it: "Zurück zu „…“" names that page.
  await page.goto(`/#page=${notes.id}`);
  await expect(page.getByLabel("Seitentitel", { exact: true })).toHaveValue(`Lesekreis ${tag}`);
  await page.evaluate((hash) => (location.hash = hash), `#page=${db.id}&row=${rows.c.id}`);
  await expect(dialog).toBeVisible();
  const back = dialog.locator(".record-came-from").getByRole("link");
  await expect(back).toHaveText(`Zurück zu „Lesekreis ${tag}“`);
  // Stepping keeps it: the steps take the record's place in the history.
  await next.click();
  await expect(recordTitle).toHaveValue(title("Beta"));
  await expect(back).toHaveText(`Zurück zu „Lesekreis ${tag}“`);
  await back.click();
  await expect(page).toHaveURL(new RegExp(`#page=${notes.id}$`));
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Seitentitel", { exact: true })).toHaveValue(`Lesekreis ${tag}`);
  expect(errors).toEqual([]);
});
