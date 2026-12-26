import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// Several selected pages dragged onto a database in the sidebar (#926):
// all of them go, after one confirmation that sums up what changes, and
// each becomes a record.
test.beforeEach(() => test.skip(test.info().project.name !== "desktop", "Dragging in the sidebar: desktop."));

async function hydrated(page: Page) {
  await expect
    .poll(() => page.evaluate(() => window.__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 })
    .toBeGreaterThan(0);
}

test("two selected pages dragged onto a database become two records", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const stamp = String(Date.now());
  const create = async (title: string, kind: string, extra: { databaseKind?: string } = {}) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind, ...extra })).id;
  const database = await create(`Sammlung ${stamp}`, "database", { databaseKind: "documents" });
  const first = await create(`Erste ${stamp}`, "document");
  const second = await create(`Zweite ${stamp}`, "document");

  await page.goto(`/#page=${database}`);
  const row = (id: string) => page.locator(`.page-nav[data-page-id="${id}"]`);
  await expect(row(second)).toBeVisible({ timeout: 20_000 });
  await hydrated(page);
  // The sidebar scrolls to the open page once; a menu opened before would go with it.
  await expect(row(database)).toBeInViewport();
  // The space's … menu starts a selection in the sidebar (Shift-click would take the
  // open database along, #1535), Ctrl/⌘-click adds to it (without a
  // selection it opens the page in a new tab, #279).
  await page.locator(".sidebar").getByRole("button", { name: /^Bereich .* verwalten$/ }).first().click();
  await page.getByRole("menuitem", { name: "Seiten auswählen" }).click();
  await row(first).locator(".page-nav-title").click();
  await row(second).locator(".page-nav-title").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByText("2 ausgewählt")).toBeVisible();
  // The drag in one task of the page, at the rows' places right then: other
  // specs create pages in the same demo workspace meanwhile, and a mouse
  // drag that measures first and presses later can grab a row that moved
  // in between.
  await page.evaluate(
    ({ from, to }) => {
      const source = document.querySelector<HTMLElement>(`.page-nav[data-page-id="${from}"]`)!;
      const target = document.querySelector<HTMLElement>(`.page-nav[data-page-id="${to}"]`)!;
      const dataTransfer = new DataTransfer();
      const at = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      };
      const fire = (el: HTMLElement, type: string) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, ...at(el) }));
      fire(source, "dragstart");
      fire(target, "dragenter");
      fire(target, "dragover");
      fire(target, "drop");
      fire(source, "dragend");
    },
    { from: second, to: database },
  );

  const dialog = page.getByRole("dialog", { name: "In Datenbank verschieben" });
  await expect(dialog).toContainText("2 Seite(n) kommen in die gewählte Datenbank.");
  await expect(dialog).toContainText("2 Dokument(e) werden Einträge");
  await expect(dialog.getByLabel("Datenbank")).toHaveValue(database);
  await page.screenshot({ path: "test-results/pages-to-records.png" });
  await dialog.getByRole("button", { name: "2 Seite(n) verschieben" }).click();
  await expect(dialog).toHaveCount(0);

  await expect
    .poll(async () => {
      const data = await (await page.request.get(`/api/pages/${database}`)).json();
      return z.array(z.looseObject({ cells: z.record(z.string(), parsedJson.optional()) })).parse(data.rows).map((r) => String(Object.values(r.cells)[0] ?? "")).sort();
    })
    .toEqual(expect.arrayContaining([`Erste ${stamp}`, `Zweite ${stamp}`]));
  const after = await (await page.request.get("/api/bootstrap")).json();
  // The pages went to the trash.
  const ids = z.array(z.looseObject({ id: z.string(), deleted_at: z.string().nullable() })).parse(after.pages).filter((p) => !p.deleted_at).map((p) => p.id);
  expect(ids).not.toContain(first);
  expect(ids).not.toContain(second);
  expect(errors).toEqual([]);
});
