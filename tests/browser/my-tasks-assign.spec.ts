// My tasks → "Zuweisen …" (#1089, components/my-task-assign-dialog.tsx): the
// menu of a task opens the people picker with the members who may see it;
// giving the task to someone else replaces its person, the row leaves the
// list and "Rückgängig" brings it back.
import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { chooseSource } from "./my-tasks-filters";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.TEST_SHOTS || "";
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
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
  const me = boot.user as { id: string; name: string };
  const created = await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Einkauf ${stamp}`,
    content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="${await localToday(page)}"><p>${text} <span data-mention="${me.id}" class="mention">@${me.name}</span></p></li></ul>`,
    format: "html",
  });
  const html = async () => (await (await page.request.get(`/api/pages/${created.id}`)).json()).html as string;

  await page.goto("/#tasks");
  await chooseSource(page, "Dokumente");
  await expect(row(page, text)).toBeVisible();
  await row(page, text).locator(".my-task-text").click({ button: "right" });
  await page.locator(".my-task-menu").getByRole("menuitem", { name: "Zuweisen …" }).click();
  const dialog = page.getByRole("dialog", { name: /^Zuweisen/ });
  await expect(dialog).toBeVisible();
  // Who has it now is chosen; the colleague can be found by name.
  await expect(dialog.locator(".people-picker-chip")).toHaveText([new RegExp(`${me.name}$`)]); // the chip starts with the avatar's initials
  await dialog.getByRole("combobox").fill("Bert");
  await dialog.getByRole("option", { name: new RegExp(name) }).click();
  await dialog.getByRole("button", { name: `${me.name} entfernen` }).click();
  await expect(dialog.locator(".people-picker-chip")).toHaveText([new RegExp(`${name}$`)]);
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

test("a colleague who may not see the page is named, with the reason, and cannot be chosen", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "once is enough");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "needs the server's data directory");
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const uid = randomUUID();
  const name = `Carla Kollegin ${stamp}`;
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, name, `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "editor");
  db.close();
  const { id: spaceId } = await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Privat ${stamp}`, private: true });
  const text = `Geschenk besorgen ${stamp}`;
  const me = boot.user as { id: string; name: string };
  await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId,
    title: `Privates ${stamp}`,
    content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="${await localToday(page)}"><p>${text} <span data-mention="${me.id}" class="mention">@${me.name}</span></p></li></ul>`,
    format: "html",
  });
  await page.goto("/#tasks");
  await chooseSource(page, "Dokumente");
  await row(page, text).locator(".my-task-text").click({ button: "right" });
  await page.locator(".my-task-menu").getByRole("menuitem", { name: "Zuweisen …" }).click();
  const dialog = page.getByRole("dialog", { name: /^Zuweisen/ });
  await dialog.getByRole("combobox").fill("Carla Kollegin");
  const option = dialog.getByRole("option", { name: new RegExp(name) });
  await expect(option).toContainText("sieht diese Seite nicht");
  await expect(option).toHaveAttribute("aria-disabled", "true");
  await expect(dialog).toContainText("Teile zuerst die Seite, dann geht es.");
  await expect(dialog).not.toContainText("Niemand gefunden.");
  await dialog.getByRole("combobox").press("Enter");
  await expect(dialog.locator(".people-picker-chip")).toHaveCount(1);
  await expect(dialog.locator(".people-picker-chip")).not.toContainText(name);
});

test("@ in a task: someone who can't see the page is named in a hint, the assignment stays", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "once is enough");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "needs the server's data directory");
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const uid = randomUUID();
  const name = `Cora Beispiel ${stamp}`;
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, name, `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "editor");
  db.close();
  const space = await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Nur ich ${stamp}`, private: true });
  for (const [spaceId, hint] of [[space.id, true], [boot.spaces[0].id, false]] as const) {
    const created = await command({
      action: "page.import",
      workspaceId: boot.workspace.id,
      spaceId,
      title: `Aufgaben ${stamp}`,
      content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Angebot einholen</p></li></ul>`,
      format: "html",
    });
    await page.goto(`/#page=${created.id}`);
    await page.locator(".ProseMirror li p", { hasText: "Angebot einholen" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" ");
    const asked = page.waitForResponse((r) => r.url().endsWith("/api/command") && (r.request().postData() ?? "").includes("tasks.assignable"));
    await page.keyboard.press("@");
    await page.keyboard.type("Cora");
    await page.getByRole("option", { name: new RegExp(name) }).first().click();
    await asked;
    const toast = page.locator(".toast", { hasText: `${name} sieht diese Seite nicht.` });
    if (hint) await expect(toast).toBeVisible();
    else await expect(toast).toHaveCount(0);
    await expect.poll(async () => (await (await page.request.get(`/api/pages/${created.id}`)).json()).html as string).toContain(uid);
  }
});
