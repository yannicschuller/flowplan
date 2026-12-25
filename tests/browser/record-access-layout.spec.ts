import { test, expect } from "@playwright/test";
import { openViewSettings } from "./database-controls";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { onPhone, recordAction } from "./phone-record";

test("record pages get their own permissions and layout options", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const read = async () =>
    (await page.request.get(`/api/pages/${p.id}`)).json();
  const tag = `${testInfo.project.name}${Date.now()}`;
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Akten ${tag}`,
    kind: "database",
  });
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
      { id: "intern", name: "Intern", type: "text" },
    ],
    views: (await read()).database.views,
  });
  const row = await command({
    action: "row.create",
    pageId: p.id,
    cells: { title: `Akte ${tag}`, intern: "Nur intern" },
  });
  // Another member to grant the record to, of the spec's own: the demo
  // workspace has none unless an earlier spec on the same server left one
  // behind (with TEST_SERVERS every worker has a server of its own).
  const store = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR || join(process.cwd(), "data"), "flowplan.sqlite"));
  store.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const other = { id: randomUUID(), name: `Kollegin ${tag}` };
  store.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(other.id, `record-access-test:${other.id}`, other.name, `${other.id}@example.test`, Date.now());
  store.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, other.id, "editor");
  await page.goto(`/#page=${p.id}&row=${row.id}`);
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });

  // Permissions: private with a grant for another member.
  if (onPhone(page)) await recordAction(page, entry, /Rechte des Eintrags/);
  else {
    await entry.getByRole("button", { name: "Weitere Aktionen" }).click();
    await page.getByRole("menuitemcheckbox", { name: /Rechte des Eintrags/ }).click();
  }
  const access = entry.getByRole("group", { name: "Eintragsrechte" });
  await access.getByLabel("Zugriff").selectOption("private");
  await access
    .getByLabel("Person oder Gruppe freigeben")
    .selectOption(`u:${other.id}`);
  await access.getByLabel(`Recht für ${other.name}`).selectOption("editor");
  await access.getByRole("button", { name: "Rechte speichern" }).click();
  await expect(access.getByRole("status")).toHaveText("Rechte gespeichert");
  await expect
    .poll(async () => {
      const r = (await read()).rows.find(
        (x: { id: string }) => x.id === row.id,
      );
      return [r.access, r.grants?.[0]?.user_id, r.grants?.[0]?.role];
    })
    .toEqual(["private", other.id, "editor"]);
  if (!onPhone(page)) await expect(entry.getByRole("button", { name: /Privater Eintrag/ })).toBeVisible();

  // Layout: properties beside the content, hidden and collapsed empty ones.
  if (onPhone(page)) await recordAction(page, entry, "Layout anpassen");
  else {
    await entry.getByRole("button", { name: "Weitere Aktionen" }).click();
    await page.getByRole("menuitem", { name: "Darstellung und Layout" }).click();
  }
  // On a computer the layout settings are a panel next to the menu, outside the dialog.
  const layout = page.getByRole("group", { name: "Layout der Einträge" });
  await layout.getByLabel("Position der Eigenschaften").selectOption("side");
  const columns = entry.locator(".row-columns");
  if (testInfo.project.name === "mobile") {
    // The preference persists, but phones stack properties above the content (#1070).
    await expect.poll(async () => (await read()).database.recordLayout.properties).toBe("side");
    await expect(columns).not.toHaveClass(/properties-side/);
    await expect(columns).toHaveCSS("display", "block");
  } else {
    await expect(columns).toHaveClass(/properties-side/);
    await expect(columns).toHaveCSS("display", "grid");
  }
  await layout.getByRole("checkbox", { name: "Intern" }).uncheck();
  await expect(entry.locator(".row-properties")).not.toContainText("Intern");
  await layout
    .getByRole("checkbox", { name: "Leere Eigenschaften einklappen" })
    .check();
  await expect(entry.locator(".row-properties")).not.toContainText("Notiz");
  // The popover covers the property column: by keyboard.
  await entry
    .getByRole("button", { name: "1 leere Eigenschaft anzeigen" })
    .focus();
  await page.keyboard.press("Enter");
  await expect(entry.locator(".row-properties")).toContainText("Notiz");
  await layout.getByLabel("Einträge öffnen als").selectOption("side");
  // A side peek docks beside the table: no dialog, nothing dimmed. A phone
  // shows a record across the screen, whatever is chosen.
  const phone = testInfo.project.name === "mobile";
  const dock = page.locator(".side-panel.record-dock");
  if (phone) await expect(entry).toHaveClass(/record-dialog-phone/);
  else await expect(dock).toBeVisible();
  await expect
    .poll(async () => (await read()).database.recordLayout)
    .toEqual({
      open: "side",
      properties: "side",
      hideEmpty: true,
      hidden: ["intern"],
      subpages: "bottom",
    });
  if (phone) await page.goto(`/#page=${p.id}`);
  else {
    // "Als Seite öffnen" shows this record as a page of its own (#231);
    // back to the side panel it came from.
    await dock.getByRole("link", { name: "Als Seite öffnen", exact: true }).click();
    await expect(page.locator(".record-page")).toBeVisible();
    await expect(dock).toHaveCount(0);
    await page.locator(".record-page").getByRole("button", { name: "Ansichtsmodus wechseln", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Seitenvorschau", exact: true }).click();
    await expect(dock).toBeVisible();
    // A view may open its records differently from the database default.
    await dock.getByRole("button", { name: "Seitenfenster schließen", exact: true }).click();
  }
  const viewSettings = await openViewSettings(page, "layout");
  await viewSettings.getByLabel("Einträge öffnen als", { exact: true }).selectOption("center");
  await expect.poll(async () => (await read()).database.views[0].recordOpen).toBe("center");
  await viewSettings.getByRole("button", { name: "Schließen", exact: true }).click();
  await page.goto(`/#page=${p.id}&row=${row.id}`);
  await expect(entry).toBeVisible();
  await expect(entry).not.toHaveClass(/modal-side/);
  await expect(entry.locator(".row-properties")).not.toContainText("Intern");
  // Page width stays within the viewport.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await page.screenshot({
    path: `test-results/record-access-layout/${testInfo.project.name}.png`,
  });
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
  store.prepare("DELETE FROM members WHERE workspace_id=? AND user_id=?").run(boot.workspace.id, other.id);
  store.close();
});
