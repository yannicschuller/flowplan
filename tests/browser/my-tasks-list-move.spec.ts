import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
// My tasks → the list moves its rows like the board its cards (#864,
// modules/tasks/ui/my-tasks.tsx, modules/tasks/ui/move-to-menu.tsx, modules/tasks/board-due.ts):
// dragged to another due group with the mouse, "Verschieben nach …" from
// the keyboard and on phones – tasks from documents and records alike.
import { test, expect, type Page } from "@playwright/test";
import { chooseSource } from "./my-tasks-filters";
import { createdResult } from "../helpers/created-result";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}
const taskPage = (boot: { user: { id: string; name: string } }, tasks: [string, string | null][]) =>
  `<ul data-type="taskList">${tasks
    .map(
      ([text, due]) =>
        `<li data-type="taskItem" data-checked="false"${due ? ` data-due="${due}"` : ""}><p>${text} <span data-mention="${boot.user.id}" class="mention">@${boot.user.name}</span></p></li>`,
    )
    .join("")}</ul>`;
const localToday = (page: Page) =>
  page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
const shift = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const group = (page: Page, name: string) => page.locator(`.my-tasks-group[data-group="${name}"]`);
const row = (page: Page, name: string, text: string) => group(page, name).locator("li", { hasText: text });

// Drags with the mouse: down on the row, a first move (the empty groups to
// drop in appear), then over the group – scrolled into view – and up.
async function drag(page: Page, from: ReturnType<typeof row>, to: () => ReturnType<typeof group>, during?: () => Promise<void>) {
  await from.scrollIntoViewIfNeeded();
  const box = (await from.locator(".my-task-text").first().boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y + box.height / 2 + 12, { steps: 4 });
  await expect(to()).toBeVisible();
  await during?.();
  await to().evaluate((el) => el.scrollIntoView({ block: "center" }));
  const target = (await to().locator("h2").boundingBox())!;
  await page.mouse.move(target.x + 60, target.y + target.height + 8, { steps: 6 });
  // Once more: the last move's "dragover" comes with the next one.
  await page.mouse.move(target.x + 64, target.y + target.height + 10, { steps: 2 });
  await expect(to()).toHaveClass(/\bover\b/);
  await page.mouse.up();
}

test("List: a task dragged or moved with “Verschieben nach …” gets the group's date", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const today = await localToday(page);
  const moved = `Fenster bestellen ${stamp}`;
  const undated = `Angebot vergleichen ${stamp}`;
  await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Umbau ${stamp}`,
    content: taskPage(boot, [
      [moved, today],
      [undated, null],
    ]),
    format: "html",
  });
  const dueOnServer = async () =>
    z.array(z.looseObject({ text: z.string(), due: z.string().nullable() })).parse((await (await page.request.get(`/api/tasks?workspace=${boot.workspace.id}`)).json()).tasks).find((t) => t.text.startsWith(moved))?.due;

  await page.goto("/#tasks");
  // Only tasks from documents: the demo's records fill every group.
  await chooseSource(page, "Dokumente");
  await expect(row(page, "Heute", moved)).toBeVisible();
  const handle = row(page, "Heute", moved).locator(".my-task-handle");
  if (info.project.name === "desktop") {
    // Other specs and earlier attempts leave dated tasks in the shared demo account.
    await page.getByRole("searchbox", { name: "Aufgaben durchsuchen" }).fill(stamp);
    // A handle on hover, nothing moves for it.
    const before = await row(page, "Heute", moved).boundingBox();
    await row(page, "Heute", moved).hover();
    await expect(handle).toHaveCSS("opacity", "1");
    expect(await row(page, "Heute", moved).boundingBox()).toEqual(before);
    await expect(row(page, "Heute", moved)).toHaveAttribute("draggable", "true");

    // Heute → Ohne Datum: the date goes.
    await drag(page, row(page, "Heute", moved), () => group(page, "Ohne Datum"));
    await expect(row(page, "Ohne Datum", moved)).toBeVisible();
    await expect(row(page, "Ohne Datum", moved)).not.toHaveClass(/dragging/);
    await expect.poll(dueOnServer).toBe(null);
    // Ohne Datum → Später, a group still empty: it shows while dragging.
    // The demo account is shared by the specs (and by this spec's retry):
    // tasks of others may already fill a group, so "empty" is checked where
    // it is – an empty group to drop in is .drop-only.
    const laterEmpty = (await group(page, "Später").count()) === 0;
    await drag(
      page,
      row(page, "Ohne Datum", moved),
      () => group(page, "Später"),
      async () => {
        if (laterEmpty) await expect(group(page, "Später")).toHaveClass(/\bdrop-only\b/);
      },
    );
    await expect(row(page, "Später", moved)).toBeVisible();
    await expect.poll(dueOnServer).toBe(shift(today, 8));
    // Within its own group nothing changes: no target, the empty places go again.
    const nextEmpty = (await group(page, "Nächste 7 Tage").count()) === 0;
    const own = row(page, "Später", moved);
    await expect(own).toHaveAttribute("draggable", "true");
    const box = (await own.locator(".my-task-text").boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 30, box.y + box.height / 2 + 6, { steps: 4 });
    await expect(group(page, "Nächste 7 Tage")).toBeVisible();
    if (nextEmpty) await expect(group(page, "Nächste 7 Tage")).toHaveClass(/\bdrop-only\b/);
    await expect(group(page, "Später")).not.toHaveClass(/\bover\b/);
    await page.mouse.up();
    await expect(page.locator(".my-tasks-group.drop-only")).toHaveCount(0);
    if (nextEmpty) await expect(group(page, "Nächste 7 Tage")).toHaveCount(0);
    await expect(row(page, "Später", moved)).not.toHaveClass(/dragging/);
    await expect.poll(dueOnServer).toBe(shift(today, 8));

    // From the keyboard: "Verschieben nach …" → Heute. The button is
    // disabled until the row's last change is saved: focus() would miss it.
    await expect(row(page, "Später", moved).getByRole("button", { name: /verschieben nach/ })).toBeEnabled();
    await row(page, "Später", moved).getByRole("button", { name: /verschieben nach/ }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu", { name: "Verschieben nach" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Später/ })).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(row(page, "Heute", moved)).toBeVisible();
    await expect.poll(dueOnServer).toBe(today);
    // The focus follows the row to its new group.
    await expect(row(page, "Heute", moved).getByRole("button", { name: /verschieben nach/ })).toBeFocused();
  } else {
    // Phones: no handle, nothing to drag – the menu.
    await expect(handle).toHaveCount(0);
    await expect(page.locator('.my-tasks-group li[draggable="true"]')).toHaveCount(0);
    const button = row(page, "Heute", moved).getByRole("button", { name: /verschieben nach/ });
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await button.click();
    await page.getByRole("menuitem", { name: "Kein Datum" }).click();
    await expect(row(page, "Ohne Datum", moved)).toBeVisible();
    await expect.poll(dueOnServer).toBe(null);
    await row(page, "Ohne Datum", moved).getByRole("button", { name: /verschieben nach/ }).click();
    // #1031: "In einer Woche" (a postpone option on by default) – today + 7.
    await page.getByRole("menuitem", { name: /^In einer Woche/ }).click();
    await expect(row(page, "Nächste 7 Tage", moved)).toBeVisible();
    await expect.poll(dueOnServer).toBe(shift(today, 7));
  }
  // Ticked off: no handle, no "Verschieben nach …".
  await row(page, "Heute", moved).or(row(page, "Nächste 7 Tage", moved)).getByRole("checkbox").click();
  await expect(page.locator(".my-tasks-group li", { hasText: moved })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("List: a record moves with its due date property; overdue and completed take nothing", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const today = await localToday(page);
  const db = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Bauteile ${stamp}` })).id;
  const schema = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db,
    version: schema.version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views: schema.views,
  });
  const title = `Türen prüfen ${stamp}`;
  const rowId = createdResult(await command({ action: "row.create", pageId: db, cells: { title, status: "Offen", who: boot.user.id, due: "2020-03-01" } })).id;
  const other = `Treppe planen ${stamp}`;
  await command({ action: "row.create", pageId: db, cells: { title: other, status: "Offen", who: boot.user.id, due: shift(today, 3) } });
  const dueOnServer = async () => {
    const data = await (await page.request.get(`/api/pages/${db}`)).json();
    const r = z.array(z.looseObject({ id: z.string(), cells: z.record(z.string(), parsedJson.optional()) })).parse(data.rows).find((x) => x.id === rowId);
    return z.string().nullish().parse(r?.cells.due) || null;
  };

  await page.goto("/#tasks");
  const record = (name: string) => group(page, name).locator("li.my-record", { hasText: title });
  await expect(record("Überfällig")).toBeVisible();
  if (info.project.name === "desktop") {
    // While dragging, "Überfällig" fades: it takes nothing.
    await drag(page, record("Überfällig"), () => group(page, "Nächste 7 Tage"), () => expect(group(page, "Überfällig")).toHaveClass(/\bclosed\b/));
    await expect(record("Nächste 7 Tage")).toBeVisible();
    await expect.poll(dueOnServer).toBe(shift(today, 1));
    await drag(page, record("Nächste 7 Tage"), () => group(page, "Heute"));
    await expect(record("Heute")).toBeVisible();
    await expect.poll(dueOnServer).toBe(today);
    // The keyboard: "Ohne Datum" (once the drag's change is saved – the
    // button is disabled until then and would not take the focus).
    await expect(record("Heute").getByRole("button", { name: /verschieben nach/ })).toBeEnabled();
    await record("Heute").getByRole("button", { name: /verschieben nach/ }).focus();
    await page.keyboard.press("Enter");
  } else {
    await expect(page.locator('.my-tasks-group li[draggable="true"]')).toHaveCount(0);
    await expect(record("Überfällig").locator(".my-task-handle")).toHaveCount(0);
    await record("Überfällig").getByRole("button", { name: /verschieben nach/ }).click();
  }
  await expect(page.getByRole("menuitem", { name: /Überfällig|Erledigt/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Kein Datum" }).click();
  await expect(record("Ohne Datum")).toBeVisible();
  await expect.poll(dueOnServer).toBe(null);
  expect(errors).toEqual([]);
});
