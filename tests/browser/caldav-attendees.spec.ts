import { test, expect } from "@playwright/test";

// "Ort und Teilnehmer" in the settings of a calendar view (#1035): a text
// property as the location of synced CalDAV events, and attendees – off
// until switched on, then with the hint that the calendar server may send
// invitations – from e-mail, person and relation properties. Saved in the
// view (view.eventText.location / .attendees).
test("choosing location and attendees for synced events", async ({ page }, info) => {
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
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Einladungen ${info.project.name} ${Date.now()}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "when", name: "Wann", type: "date" },
      { id: "room", name: "Raum", type: "text" },
      { id: "mail", name: "Gäste", type: "email" },
      { id: "who", name: "Team", type: "person", multiPerson: true },
      { id: "status", name: "Status", type: "select", options: ["Offen"] },
    ],
    views: [{ id: "cal", name: "Kalender", type: "calendar", dateField: "when", calendar: { mode: "month", timeZone: "Europe/Berlin" }, filters: [], sorts: [] }],
  });
  const stored = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views[0].eventText;

  await page.goto(`/#page=${db.id}`);
  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).first().click();
  const settings = page.getByRole("dialog", { name: "Ansicht konfigurieren", exact: true });
  await settings.getByRole("tab", { name: "Datum", exact: true }).click();
  const extras = settings.getByRole("group", { name: "Ort und Teilnehmer", exact: true });
  await expect(extras.getByRole("heading", { name: "Ort und Teilnehmer (Synchronisierung mit CalDAV)" })).toBeVisible();

  // The location: only text and URL properties.
  const location = extras.getByLabel("Ort", { exact: true });
  await expect(location.locator("option")).toHaveText(["Kein Ort", "Raum"]);
  await location.selectOption("room");
  await expect.poll(stored, { timeout: 15_000 }).toEqual({ location: "room" });

  // Attendees are off by default; the hint shows only once switched on.
  const invite = extras.getByLabel("Teilnehmer eintragen", { exact: true });
  await expect(invite).not.toBeChecked();
  await expect(extras.getByText("Der Kalender-Server kann Einladungen an diese Adressen verschicken.")).toHaveCount(0);
  await invite.check();
  await expect(extras.getByRole("note")).toHaveText("Der Kalender-Server kann Einladungen an diese Adressen verschicken.");
  const sources = extras.getByRole("group", { name: "Teilnehmer aus", exact: true });
  // E-mail and person properties, not a select.
  await expect(sources.getByRole("button", { name: "Status hinzufügen" })).toHaveCount(0);
  await sources.getByRole("button", { name: "Gäste hinzufügen", exact: true }).click();
  await sources.getByRole("button", { name: "Team hinzufügen", exact: true }).click();
  await expect(sources.getByRole("listitem")).toHaveCount(2);
  await expect.poll(stored, { timeout: 15_000 }).toEqual({ location: "room", attendees: ["mail", "who"] });

  // Switched off again: no attendees stored, the location stays.
  await invite.uncheck();
  await expect(extras.getByRole("note")).toHaveCount(0);
  await expect.poll(stored, { timeout: 15_000 }).toEqual({ location: "room" });
  await location.selectOption("");
  await expect.poll(stored, { timeout: 15_000 }).toBeUndefined();
  expect(errors).toEqual([]);
});
