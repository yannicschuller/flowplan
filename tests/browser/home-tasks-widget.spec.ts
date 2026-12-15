import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// The start page's "Meine Aufgaben" widget is a compact My tasks (#1029,
// modules/tasks/ui/my-tasks.tsx with `widget`): natural language with the date
// chip (the date type's icon, #1121), Tab for the destination, My tasks' filter (kept in the widget's
// settings), ticking off with "Rückgängig" and ⌘Z, and "⋯" for the row's
// menu ("In Seite verschieben …"). On a computer and on a phone.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `home1029:${uid}`, `Tara Tasks ${uid.slice(0, 6)}`, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  // The first visit makes the person's workspace.
  await page.goto("/#home");
  await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 30_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  return { boot, command };
}

test("the home page's My tasks widget adds, filters, ticks off and moves like My tasks", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const stamp = `${Date.now()}`;
  const spaceId = boot.spaces[0].id;
  const projects = `Projekte ${stamp}`;
  const target = `Ablage ${stamp}`;
  await command({ action: "page.create", spaceId, title: projects, kind: "database", databaseKind: "tasks" });
  await command({ action: "page.create", spaceId, title: target, kind: "document" });
  await command({
    action: "home.save",
    scope: "workspace",
    layout: { ...boot.home.layout, widgets: [{ id: "mytasks", kind: "tasks", size: "m", config: { max: 6 } }] },
  });
  await page.reload();
  const widget = page.locator('.home-widget[data-widget-kind="tasks"]');
  const field = widget.getByRole("combobox", { name: "Aufgabe hinzufügen" });
  await expect(field).toBeVisible({ timeout: 30_000 });
  const row = (text: string) => widget.locator(".my-tasks-group li", { hasText: text });

  // The filter: My tasks' choices, as a chip next to the title, kept in the
  // widget's settings. Set up before, "due" reads as "Heute".
  const chip = widget.getByRole("button", { name: "Filter: Heute" });
  await expect(chip).toBeVisible();
  await chip.click();
  const panel = page.getByRole("dialog", { name: "Filter" });
  await expect(panel).toBeVisible();
  await panel.getByText("Nächste 7 Tage", { exact: true }).click();
  await expect(panel.getByRole("radio", { name: "Nächste 7 Tage" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(widget.getByRole("button", { name: "Filter: Nächste 7 Tage" })).toBeVisible();
  await expect
    .poll(async () => JSON.stringify((await (await page.request.get("/api/bootstrap")).json()).home.layout.widgets[0].config), { timeout: 10_000 })
    .toContain('"range":"week"');

  // Natural language: "morgen" shows as the date chip, Enter adds the task.
  const taxes = `Steuer ${stamp}`;
  await field.fill(`${taxes} morgen`);
  await expect(widget.locator(".my-tasks-date-chip")).toContainText("Morgen");
  await expect(widget.locator('.my-tasks-date-chip > svg.chip-type-icon[aria-hidden="true"]')).toHaveCount(1);
  await expect(widget.locator(".my-tasks-date-chip")).not.toContainText("📅");
  await field.press("Enter");
  await expect(row(taxes)).toBeVisible({ timeout: 15_000 });
  await expect(row(taxes).locator(".task-due")).toContainText("Morgen");
  await expect(field).toHaveValue("");

  // Tab: the destination's search, as in My tasks and quick capture.
  const invoice = `Rechnung ${stamp}`;
  await field.fill(`${invoice} heute`);
  await field.press("Tab");
  const targets = page.getByRole("dialog", { name: "Neue Aufgaben landen in" });
  const search = targets.getByRole("combobox", { name: "Ziel suchen" });
  await expect(search).toBeFocused();
  await search.pressSequentially(projects);
  // The loading state also has one label, but no highlighted destination.
  await expect(targets.locator(".my-tasks-targets label[data-highlight]")).toContainText(projects);
  await expect(targets.locator(".my-tasks-targets label")).toHaveCount(1);
  await search.press("Enter");
  await expect(targets).toHaveCount(0);
  await expect(widget.getByRole("button", { name: `Ziel: ${projects}` })).toBeVisible();
  await expect(field).toBeFocused();
  await field.press("Enter");
  const record = widget.locator(".my-tasks-group li.my-record", { hasText: invoice });
  await expect(record).toBeVisible({ timeout: 15_000 });
  await expect(record.locator(".my-record-db")).toContainText(projects);
  await command({ action: "task.target", databaseId: null });

  // Ticking off: gone from the list, "Rückgängig" brings it back.
  await row(taxes).getByRole("checkbox").click();
  await expect(row(taxes)).toHaveCount(0);
  const toast = page.locator(".toast", { hasText: `„${taxes}“ erledigt` });
  await toast.getByRole("button", { name: "Rückgängig" }).click();
  await expect(row(taxes)).toBeVisible({ timeout: 15_000 });
  await expect(row(taxes).getByRole("checkbox")).not.toBeChecked();
  if (!phone) {
    // ⌘Z / Ctrl+Z: after the widget's own tick-off.
    await row(taxes).getByRole("checkbox").click();
    await expect(row(taxes)).toHaveCount(0);
    await expect(toast.getByRole("button", { name: "Rückgängig" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row(taxes)).toBeVisible({ timeout: 15_000 });
    await expect(row(taxes).getByRole("checkbox")).not.toBeChecked();
  }

  // "⋯": the row's menu – "In Seite verschieben …" to another document.
  await row(taxes).getByRole("button", { name: `Aktionen für „${taxes}“` }).click();
  await page.getByRole("menuitem", { name: "In Seite verschieben …" }).click();
  const dialog = page.getByRole("dialog", { name: /In Seite verschieben/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox").fill(target);
  await dialog.getByRole("option", { name: new RegExp(target) }).first().click();
  await dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row(taxes).locator(".my-task-page-name")).toHaveText(target, { timeout: 15_000 });

  // Nothing wider than the screen; "Alle" goes to My tasks.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await widget.getByRole("button", { name: "Alle" }).click();
  await expect(page).toHaveURL(/#tasks/);
  expect(errors).toEqual([]);
});
