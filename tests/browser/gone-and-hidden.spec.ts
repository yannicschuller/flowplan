import { test, expect } from "@playwright/test";

// What happens to an open page or a new record is said: a record the view's
// filter leaves out, a value the server failed to save, text in a property
// that became a number, and a page somebody else deleted.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("nothing goes away without a word", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(120_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Weg ${Date.now()}` });
  const read = async () => (await page.request.get(`/api/pages/${id}`)).json();
  let d = (await read()).database;
  const title = d.fields[0];
  const table = { id: d.views[0].id, name: "Tabelle", type: "table", filters: [{ field: title.id, op: "contains", value: "sichtbar" }], sorts: [] };
  await command({ action: "database.update", pageId: id, version: d.version, fields: [title, { id: "note", name: "Notiz", type: "text" }], views: [table] });
  const first = await command({ action: "row.create", pageId: id, cells: { [title.id]: "sichtbar eins", note: "ca. 5" } });
  d = (await read()).database;
  await command({ action: "database.update", pageId: id, version: d.version, fields: d.fields.map((f: { id: string }) => (f.id === "note" ? { ...f, type: "number" } : f)), views: d.views });

  await page.goto(`/#page=${id}`);
  const row = page.locator(`tr[data-row-id="${first.id}"]`);
  await expect(row).toContainText("ca. 5", { timeout: 60_000 });
  await expect(page.locator("tbody")).not.toContainText("NaN");

  // A record made elsewhere than the filter wants.
  const toast = page.locator(".toast");
  await page.locator(".data-table tfoot").getByRole("button", { name: "Neuer Eintrag", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(toast).toContainText("passt nicht zum Filter", { timeout: 20_000 });
  await toast.getByRole("button", { name: "Öffnen" }).click();
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The server fails: the value stays in the message and is saved later.
  let refusing = true;
  await page.route("**/api/command", (route) =>
    refusing && (route.request().postData() || "").includes('"row.update"') ? route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' }) : route.fallback(),
  );
  await row.locator("td").nth(2).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("77");
  await page.keyboard.press("Enter");
  await expect(toast).toContainText("Nicht gespeichert.", { timeout: 20_000 });
  await expect(toast).toContainText("Notiz: 77");
  refusing = false;
  await toast.getByRole("button", { name: "Erneut speichern" }).click();
  await expect.poll(async () => (await read()).rows.find((r: { id: string }) => r.id === first.id).cells.note).toBe(77);
  await expect(toast).toHaveCount(0);

  // Somebody else moves the open page to the trash.
  await command({ action: "page.delete", pageId: id });
  await expect(toast).toContainText("ist nicht mehr da", { timeout: 30_000 });
});
