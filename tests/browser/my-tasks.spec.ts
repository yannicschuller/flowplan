import { z } from "zod";
import { test, expect } from "@playwright/test";
import { fixedToolbarTest } from "./fixed-toolbar";
import { chooseSource, withTaskFilters } from "./my-tasks-filters";

fixedToolbarTest("a task gets a due date in the editor and is ticked off in Meine Aufgaben", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && console.log("console error:", m.text().slice(0, 300)));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const title = `Aufgaben ${info.project.name} ${Date.now()}`;
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" },
  });
  const pageId = (await response.json()).id;
  await page.goto(`/#page=${pageId}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  const taskText = `Rechnung prüfen ${info.project.name} ${Date.now()}`;
  await page.keyboard.type(`[] ${taskText}`);
  // Nothing sits in the task line until a date is set.
  await expect(editor.locator(".task-due")).toHaveCount(0);
  // The toolbar offers a date while the cursor is in a task.
  const add = page.getByRole("button", { name: "Fälligkeit setzen" });
  await expect(add).toBeVisible();
  await add.click();
  const picker = page.locator(".task-due-picker");
  await picker.fill("2020-01-01");
  const chip = editor.locator(".task-due-overdue");
  await expect(chip).toBeVisible();
  // The chip is outside the text: typing goes on at the end of the task.
  await editor.getByText(taskText, { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect(editor.locator("li p", { hasText: `${taskText}!` })).toHaveCount(1);
  await page.keyboard.press("Backspace");
  // Enter makes a new task without the date.
  await page.keyboard.press("Enter");
  await expect(editor.locator("li[data-checked]")).toHaveCount(2);
  await expect(editor.locator(".task-due")).toHaveCount(1);
  // One Backspace removes the empty task; the text before stays whole.
  await page.keyboard.press("Backspace");
  await expect(editor.locator("li[data-checked]")).toHaveCount(1);
  await expect(editor.getByText(taskText, { exact: true })).toBeVisible();
  // The text menu changes the date too (right click on desktop).
  if (info.project.name === "desktop") {
    await editor.getByText(taskText, { exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Fälligkeit ändern" }).click();
    await expect(picker).toHaveValue("2020-01-01");
    await page.mouse.click(5, 500);
    await expect(picker).toHaveCount(0);
  }
  // Wait until the document with the task is stored.
  await expect
    .poll(
      async () =>
        JSON.stringify(await (await page.request.get(`/api/tasks?workspace=${boot.workspace.id}`)).json()),
      { timeout: 15_000 },
    )
    .toContain(taskText);

  await page.goto("/#tasks");
  const item = page.locator(".my-tasks-group li", { hasText: taskText });
  await expect(page.locator(".my-tasks-group.overdue")).toContainText(taskText);
  await expect(item.locator(".my-task-page")).toContainText(title);
  // Ticked off, it leaves the list of open tasks.
  await item.getByRole("checkbox").click();
  await expect(page.locator(".my-tasks-group li", { hasText: taskText })).toHaveCount(0);
  await withTaskFilters(page, (filters) => filters.getByLabel("Erledigte zeigen").check());
  await expect(page.locator(".my-tasks-group li.checked", { hasText: taskText })).toBeVisible();
  // The due date can be removed again; an own task without a date then
  // leaves the list (only tasks given to you stay without one).
  const done = page.locator(".my-tasks-group li.checked", { hasText: taskText });
  // (the date chip's menu since #1118 – the rows have no "×" any more)
  await expect(done.locator(".my-task-clear")).toHaveCount(0);
  await done.getByRole("button", { name: /^Fälligkeit von / }).click();
  await page.getByRole("menuitem", { name: "Datum entfernen" }).click();
  await expect(done).toHaveCount(0);
  await page.goto(`/#page=${pageId}`);
  const task = page.getByLabel("Dokumentinhalt", { exact: true }).locator('li[data-checked="true"]', { hasText: taskText });
  // The page opened before shows its copy from then first; the server's
  // state (ticked off in Meine Aufgaben) follows with the next sync.
  await expect(task).toBeVisible({ timeout: 15_000 });
  await expect(task.locator(".task-due")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("tasks of other workspaces follow in their own section", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const name = `Privat ${info.project.name} ${Date.now()}`;
  const other = await command({ action: "workspace.create", name });
  const otherBoot = await (await page.request.get(`/api/bootstrap?workspace=${other.id}`)).json();
  const text = `Kartons kaufen ${Date.now()}`;
  await command({
    action: "page.import",
    workspaceId: other.id,
    spaceId: otherBoot.spaces[0].id,
    title: "Umzug",
    content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2020-01-01"><p>${text}</p></li></ul>`,
    format: "html",
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  test.skip(boot.workspace.id === other.id, "The new workspace became the current one.");
  await page.goto("/#tasks");
  const others = page.locator(".my-tasks-others");
  await expect(others.getByRole("heading", { name: "Aus anderen Arbeitsbereichen" })).toBeVisible();
  const group = others.getByRole("region", { name });
  await expect(group).toContainText(text);
  // Not among the tasks of the current workspace.
  await expect(page.locator(".my-tasks > .my-tasks-group", { hasText: text })).toHaveCount(0);
  // Opening it ("Öffnen" in its menu; a click on the page's name moves the
  // task since #969) switches to that workspace.
  await group.locator("li", { hasText: text }).locator(".my-task-text").click({ button: "right" });
  await page.locator(".my-task-menu").getByRole("menuitem", { name: "Öffnen" }).click();
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText(text);
});

test("Aufgabe hinzufügen: Enter writes into the own page, the filter narrows to it (#208)", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  // Past the introduction, which would take the focus.
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto("/#tasks");
  const field = page.getByRole("combobox", { name: "Aufgabe hinzufügen" });
  await expect(field).toBeVisible();
  const text = `Zahnarzt anrufen ${info.project.name} ${Date.now()}`;
  await field.fill(`${text} morgen`);
  await field.press("Enter");
  // Added with tomorrow as its date, the shorthand gone from the text.
  const item = page.locator(".my-tasks-group li", { hasText: text });
  await expect(item).toBeVisible();
  await expect(item.locator(".my-task-text")).toHaveText(text);
  await expect(field).toHaveValue("");
  // Person "Eigene" keeps it, Quelle "Datenbanken" does not (#314); the
  // choices stay on this device.
  await withTaskFilters(page, (filters) => filters.locator(".my-tasks-person label", { hasText: "Eigene" }).click());
  await expect(item).toBeVisible();
  // "Filter (1)" and a chip for it below the row (#612).
  await expect(page.getByRole("button", { name: "Filter, 1 gesetzt" })).toHaveText(/^Filter \(1\)/);
  const chips = page.getByRole("group", { name: "Gesetzte Filter" });
  await expect(chips.getByRole("button")).toHaveText(["Person: Eigene"]);
  await chooseSource(page, "Datenbanken");
  await expect(item).toHaveCount(0);
  await expect(page.locator(".my-tasks .ui-empty-state")).toBeVisible();
  await chooseSource(page, "Dokumente");
  await expect(item).toBeVisible();
  // The tools for records are gone while only documents are shown.
  await expect(page.getByRole("group", { name: "Nur für Einträge aus Datenbanken" })).toHaveCount(0);
  // "Heute" hides a task due tomorrow, "Nächste 7 Tage" shows it.
  await withTaskFilters(page, (filters) => filters.getByRole("radiogroup", { name: "Fälligkeit" }).getByRole("radio", { name: "Heute" }).check());
  await expect(item).toHaveCount(0);
  await withTaskFilters(page, (filters) => filters.getByRole("radiogroup", { name: "Fälligkeit" }).getByRole("radio", { name: "Nächste 7 Tage" }).check());
  await expect(item).toBeVisible();
  await page.reload();
  await withTaskFilters(page, async (filters) => {
    await expect(filters.locator('.my-tasks-person label[data-active="true"]')).toHaveText("Eigene");
    await expect(filters.locator('.my-tasks-source label[data-active="true"]')).toHaveText("Dokumente");
  });
  await expect(chips.getByRole("button")).toHaveText(["Quelle: Dokumente", "Person: Eigene", "Fällig: Nächste 7 Tage", "Zurücksetzen"]);
  await expect(page.locator(".my-tasks-group li", { hasText: text })).toBeVisible();
  // A chip removes its filter (from the keyboard; the focus moves on to
  // what is now in its place).
  await chips.getByRole("button", { name: "Filter entfernen: Fällig: Nächste 7 Tage" }).focus();
  await page.keyboard.press("Enter");
  await expect(chips.getByRole("button")).toHaveText(["Quelle: Dokumente", "Person: Eigene", "Zurücksetzen"]);
  await expect(chips.getByRole("button", { name: "Zurücksetzen" })).toBeFocused();
  await expect(page.locator(".my-tasks-group li", { hasText: text })).toBeVisible();
  // The page is a normal page: it opens from My tasks (in "Filter").
  await page.getByRole("button", { name: "Filter, 2 gesetzt" }).click();
  await page.getByRole("button", { name: "Seite „Aufgaben“ öffnen" }).click();
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText(text);
  await page.goto("/#tasks");
  // "Zurücksetzen" removes them all, kept on this device as well.
  await chips.getByRole("button", { name: "Zurücksetzen" }).click();
  await expect(chips).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator(".my-tasks-group li", { hasText: text })).toBeVisible();
  await expect(chips).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the due date pill opens the calendar wherever it is clicked (#863, #1137); a set date's chip opens its menu (#1118)", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const text = `Datum ändern ${info.project.name} ${Date.now()}`;
  const dated = `Datum entfernen ${info.project.name} ${Date.now()}`;
  // Given to the person: listed without a date too ("+ Datum").
  const mention = `<span data-mention="${boot.user.id}" class="mention">@${boot.user.name}</span>`;
  const imported = await page.request.post("/api/command", {
    headers: { origin },
    data: {
      action: "page.import",
      workspaceId: boot.workspace.id,
      spaceId: boot.spaces[0].id,
      title: "Datum-Test",
      content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>${text} ${mention}</p></li><li data-type="taskItem" data-checked="false" data-due="2020-01-01"><p>${dated} ${mention}</p></li></ul>`,
      format: "html",
    },
  });
  expect(imported.ok(), await imported.text()).toBe(true);
  // Count the calls of the browser's own picker.
  await page.addInitScript(() => {
    const w = Object.assign(window, { pickerCalls: 0 });
    HTMLInputElement.prototype.showPicker = function () {
      w.pickerCalls++;
    };
  });
  await page.goto("/#tasks");
  const pill = page.locator(".my-tasks-group li", { hasText: text }).locator("label.task-due");
  await expect(pill).toBeVisible();
  // The left end and the middle – not the calendar icon at the right edge.
  // Through the locator: the row sits in "Ohne Datum", below the dated one,
  // so it is clicked once it stopped moving and where the pill (or its
  // field) takes the click, not at coordinates measured a moment before.
  const box = (await pill.boundingBox())!;
  if (info.project.name === "mobile") {
    // Touch screens: the system picker.
    await pill.click({ position: { x: 4, y: box.height / 2 } });
    await pill.click({ position: { x: box.width / 2, y: box.height / 2 } });
    await expect.poll(() => page.evaluate(() => {
      const w: Window & { pickerCalls?: number } = window;
      return w.pickerCalls;
    })).toBe(2);
  } else {
    // With a mouse: the shared date picker below the pill (#1137), the
    // focus on its month; Escape closes it.
    const calendar = page.getByRole("dialog", { name: /^Kalender für Fälligkeit von / });
    await pill.click({ position: { x: 4, y: box.height / 2 } });
    await expect(calendar).toBeVisible();
    await expect(calendar.getByRole("grid")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(calendar).toHaveCount(0);
    await pill.click({ position: { x: box.width / 2, y: box.height / 2 } });
    await expect(calendar).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(calendar).toHaveCount(0);
    expect(await page.evaluate(() => {
      const w: Window & { pickerCalls?: number } = window;
      return w.pickerCalls;
    })).toBe(0);
  }
  // #1118: no "×" in the row; the set date's chip opens "Verschieben nach …"
  // with "Datum entfernen", which removes it.
  const row = page.locator(".my-tasks-group li", { hasText: dated });
  await expect(row.locator(".task-due")).toBeVisible();
  await expect(page.locator(".my-tasks-group .my-task-clear")).toHaveCount(0);
  await row.getByRole("button", { name: /^Fälligkeit von / }).click();
  const menu = page.getByRole("menu", { name: "Verschieben nach" });
  await expect(menu.getByRole("menuitem", { name: "Datum wählen …" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Datum entfernen" }).click();
  await expect(page.locator(".my-tasks-group", { hasText: "Ohne Datum" }).locator("li", { hasText: dated })).toBeVisible();
  await expect.poll(async () => z.array(z.looseObject({ text: z.string(), due: z.string().nullable() })).parse((await (await page.request.get(`/api/tasks?workspace=${boot.workspace.id}`)).json()).tasks).find((t) => t.text.startsWith(dated))?.due).toBeNull();
});
