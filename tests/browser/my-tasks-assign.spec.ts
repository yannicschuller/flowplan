import { z } from "zod";
// My tasks → "Zuweisen …" (#1089, modules/tasks/ui/my-task-assign-dialog.tsx): the
// menu of a task opens the people picker with the members who may see it;
// giving the task to someone else replaces its person, the row leaves the
// list and "Rückgängig" brings it back.
import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { chooseSource } from "./my-tasks-filters";
import { namedBootstrapEntry } from "../helpers/bootstrap-result";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.TEST_SHOTS || "";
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
const localToday = (page: Page) =>
  page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
const row = (page: Page, text: string) => page.locator(".my-tasks-group li", { hasText: text });

test("Zuweisen …: the task goes to someone else, undo brings it back", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "once is enough");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "needs the server's data directory");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  // A colleague in the workspace.
  const uid = randomUUID();
  const name = `Bert Beispiel ${stamp}`;
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, name, `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "editor");
  db.close();
  const text = `Angebot einholen ${stamp}`;
  const me = namedBootstrapEntry(boot.user);
  const created = await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Einkauf ${stamp}`,
    content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="${await localToday(page)}"><p>${text} <span data-mention="${me.id}" class="mention">@${me.name}</span></p></li></ul>`,
    format: "html",
  });
  const html = async () => z.string().parse((await (await page.request.get(`/api/pages/${created.id}`)).json()).html);

  await page.goto("/#tasks");
  await chooseSource(page, "Dokumente");
  await expect(row(page, text)).toBeVisible();
  await row(page, text).locator(".my-task-text").click({ button: "right" });
  await page.locator(".my-task-menu").getByRole("menuitem", { name: "Zuweisen …" }).click();
  const dialog = page.getByRole("dialog", { name: /^Zuweisen/ });
  await expect(dialog).toBeVisible();
  // Who has it now is chosen; the colleague can be found by name.
  const chips = dialog.locator("span").filter({ has: page.getByRole("button", { name: / entfernen$/ }) });
  const expectChip = async (person: string, initials: string) => {
    await expect(chips).toHaveText([new RegExp(`${person}$`)]);
    await expect(chips.getByText(initials, { exact: true })).toBeVisible();
    await expect(chips.getByText(person, { exact: true })).toBeVisible();
  };
  await expectChip(me.name, "AM");
  await dialog.getByRole("combobox").fill("Bert");
  await dialog.getByRole("option", { name: new RegExp(name) }).click();
  await dialog.getByRole("button", { name: `${me.name} entfernen` }).click();
  await expectChip(name, "BB");
  if (shots) await page.screenshot({ path: `${shots}/1089-assign-dialog.png` });
  await dialog.getByRole("button", { name: "Zuweisen", exact: true }).click();
  await expect(dialog).toBeHidden();
  // Given away: out of my list, with "Rückgängig".
  const toast = page.locator(".toast", { hasText: `an ${name} zugewiesen` });
  await expect(toast).toBeVisible();
  await expect(row(page, text)).toHaveCount(0);
  expect(await html()).toContain(uid);
  expect(await html()).not.toContain(`data-mention="${me.id}"`);
  if (shots) await page.screenshot({ path: `${shots}/1089-assign-toast.png` });
  await toast.getByRole("button", { name: "Rückgängig" }).click();
  await expect(row(page, text)).toBeVisible();
  expect(await html()).not.toContain(uid);
  expect(errors).toEqual([]);
});
