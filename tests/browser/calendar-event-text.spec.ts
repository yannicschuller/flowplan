import { test, expect } from "@playwright/test";

// "Termine in Kalender-Apps" in the settings of a calendar view (#844):
// properties chosen for the event title (click to add, arrows or drag to
// reorder), its style with a preview, and properties for the description –
// saved in the view (view.eventText).
test("choosing properties and style for calendar events", async ({ page }, info) => {
  test.setTimeout(120_000);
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
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Termine ${info.project.name} ${Date.now()}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "when", name: "Wann", type: "date" },
      { id: "status", name: "Status", type: "select", options: ["POST", "Review"] },
      { id: "tags", name: "Tags", type: "multiselect", options: ["Video", "Foto"] },
    ],
    views: [{ id: "cal", name: "Kalender", type: "calendar", dateField: "when", calendar: { mode: "month", timeZone: "Europe/Berlin" }, filters: [], sorts: [] }],
  });
  const day = new Date().toISOString().slice(0, 10);
  await command({ action: "row.create", pageId: db.id, cells: { title: "Deliverable", when: day, status: "POST", tags: ["Video", "Foto"] } });
  const stored = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views[0].eventText;

  await page.goto(`/#page=${db.id}`);
  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).first().click();
  const settings = page.getByRole("dialog", { name: "Ansicht konfigurieren", exact: true });
  await settings.getByRole("tab", { name: "Datum", exact: true }).click();
  await expect(settings.getByRole("heading", { name: "Termine in Kalender-Apps" })).toBeVisible();
  const title = settings.getByRole("group", { name: "Im Termin-Titel", exact: true });
  const description = settings.getByRole("group", { name: "In der Beschreibung", exact: true });
  // The title itself is no choice.
  await expect(title.getByRole("button", { name: "Name hinzufügen" })).toHaveCount(0);

  // Click to add: the preview shows the record's value.
  await title.getByRole("button", { name: "Status hinzufügen", exact: true }).click();
  const preview = settings.getByText(/^Beispiel: /);
  await expect(preview).toHaveText("Beispiel: [POST] Deliverable");
  await expect.poll(stored, { timeout: 15_000 }).toEqual({ title: ["status"] });
  // A multi-select's values joined; arrows reorder.
  await title.getByRole("button", { name: "Tags hinzufügen", exact: true }).click();
  await expect(preview).toHaveText("Beispiel: [POST, Video, Foto] Deliverable");
  await title.getByRole("button", { name: "Tags: nach vorne", exact: true }).click();
  await expect(preview).toHaveText("Beispiel: [Video, Foto, POST] Deliverable");
  await expect.poll(async () => (await stored())?.title, { timeout: 15_000 }).toEqual(["tags", "status"]);
  // Drag back.
  await title.getByRole("listitem").filter({ hasText: "Status" }).dragTo(title.getByRole("listitem").filter({ hasText: "Tags" }));
  await expect(preview).toHaveText("Beispiel: [POST, Video, Foto] Deliverable");
  // The styles.
  const style = settings.getByLabel("Darstellung im Titel", { exact: true });
  await expect.poll(async () => (await stored())?.title, { timeout: 15_000 }).toEqual(["status", "tags"]);
  await style.selectOption("hash");
  await expect(preview).toHaveText("Beispiel: #POST #Video #Foto Deliverable");
  await style.selectOption("suffix");
  await expect(preview).toHaveText("Beispiel: Deliverable (POST, Video, Foto)");

  // The description: properties and the record's text.
  await description.getByRole("button", { name: "Status hinzufügen", exact: true }).click();
  await expect(description.getByRole("listitem")).toHaveCount(1);
  await settings.getByLabel(/Text des Eintrags in der Beschreibung/).check();
  await expect
    .poll(stored, { timeout: 15_000 })
    .toEqual({ title: ["status", "tags"], style: "suffix", description: ["status"], text: true });

  // Removing everything: the view is as before (no setting stored).
  await title.getByRole("button", { name: "Status: entfernen", exact: true }).click();
  await expect(title.getByRole("listitem")).toHaveCount(1);
  await title.getByRole("button", { name: "Tags: entfernen", exact: true }).click();
  await expect(title.getByRole("listitem")).toHaveCount(0);
  await description.getByRole("button", { name: "Status: entfernen", exact: true }).click();
  await expect(description.getByRole("listitem")).toHaveCount(0);
  await settings.getByLabel(/Text des Eintrags in der Beschreibung/).uncheck();
  await expect(preview).toHaveCount(0);
  await expect.poll(stored, { timeout: 15_000 }).toBeUndefined();
  expect(errors).toEqual([]);
});
