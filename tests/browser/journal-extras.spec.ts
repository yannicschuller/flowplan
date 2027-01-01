import { test, expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

test("journal: statistics, memories, trackers, template, review and PIN", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const localDay = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const journalId = (
    await command({
      action: "page.create",
      workspaceId: boot.workspace.id,
      spaceId: boot.spaces[0].id,
      title: `Tagebuch ${info.project.name} ${Date.now()}`,
      kind: "journal",
    })
  ).id;
  await command({
    action: "journal.settings",
    pageId: journalId,
    template: "<h3>Dankbar für</h3><p></p>",
    trackers: [
      { id: "mood", name: "Stimmung", kind: "mood" },
      { id: "sleep", name: "Schlaf", kind: "number", unit: "h" },
    ],
  });
  // Yesterday with an open task and tracker values; a day a week ago.
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  for (const [offset, text] of [[-7, "Kick-off am Montag"], [-1, "Gestern war gut"]] as const) {
    const { dayId } = await command({ action: "journal.roll", workspaceId: boot.workspace.id, pageId: journalId, date: localDay(-1) });
    // Days further back cannot be rolled; move the day there.
    if (offset !== -1)
      db.prepare("UPDATE pages SET journal_date=?,position=? WHERE id=?").run(localDay(offset), -Number(localDay(offset).replaceAll("-", "")), dayId);
    const data = await (await page.request.get(`/api/pages/${dayId}`)).json();
    const { htmlState } = await import("../../lib/document-server");
    await command({
      action: "document.sync",
      workspaceId: boot.workspace.id,
      pageId: dayId,
      generation: data.generation,
      update: Buffer.from(
        htmlState(`<p>${text}</p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Interviewtermine vereinbaren</p></li></ul>`),
      ).toString("base64"),
    });
    await command({ action: "journal.entry", pageId: dayId, entry: { values: { mood: 4, sleep: 7 } } });
  }
  await page.goto(`/#page=${journalId}`);
  await expect(page.locator(".journal-today")).toBeEnabled();
  // Streak of the last days, heatmap, one month ago and tracker trends.
  await expect(page.locator(".journal-stat").first()).toContainText("Tage in Folge");
  await expect(page.locator(".journal-heatmap button").first()).toBeVisible();
  await expect(page.locator(".journal-memory", { hasText: "Vor einer Woche" })).toContainText("Kick-off");
  await expect(page.locator(".journal-trend", { hasText: "Schlaf" })).toContainText("h");
  // Calendar layout with the days of the month.
  await page.getByRole("button", { name: "Kalender", exact: true }).click();
  await expect(page.locator(".journal-calendar-grid .has-entry").first()).toBeVisible();
  await page.getByRole("button", { name: "Liste", exact: true }).click();

  // Review of the week. It opens on the current week and month; yesterday's
  // tracker values lie in the previous week on a Monday and in the previous
  // month on the 1st, where the review goes back to them.
  await page.getByRole("button", { name: "Rückblick" }).click();
  const review = page.getByRole("dialog", { name: "Rückblick" });
  const weekBack = localDay(-1) < localDay(-((new Date().getDay() + 6) % 7));
  if (weekBack) await review.getByRole("button", { name: "Früher", exact: true }).click();
  await expect(review.locator(".journal-review-numbers")).toContainText(/\d+ Tage?/);
  await review.getByRole("button", { name: "Monat", exact: true }).click();
  // The month of the period shown (the week's Monday after going back, else today) against yesterday's.
  const shownMonth = localDay(weekBack ? -7 : 0).slice(0, 7);
  if (shownMonth !== localDay(-1).slice(0, 7))
    await review.getByRole("button", { name: shownMonth < localDay(-1).slice(0, 7) ? "Später" : "Früher", exact: true }).click();
  await expect(review.locator(".journal-review-trackers")).toContainText("Stimmung");
  await review.getByRole("button", { name: "Schließen", exact: true }).click();

  // Today: the template is there, trackers can be set.
  await page.locator(".journal-today").click();
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toContainText("Dankbar für", { timeout: 30_000 }); // The first editor of the session.
  await expect(editor).toContainText("Interviewtermine vereinbaren");
  const bar = page.locator(".journal-daybar");
  const entrySent = () => page.waitForResponse((r) => r.url().endsWith("/api/command") && r.request().postDataJSON()?.action === "journal.entry");
  const mood = entrySent();
  await bar.getByRole("button", { name: "Großartig" }).click();
  await expect(bar.getByRole("button", { name: "Großartig" })).toHaveAttribute("aria-pressed", "true");
  await mood;
  // A change made elsewhere does not take away what is being typed.
  const place = bar.getByLabel("Ort");
  await place.fill("Hamburg");
  const openDay = (await (await page.request.get(`/api/pages/${journalId}`)).json()).journal.days[0].id;
  await command({ action: "journal.entry", pageId: openDay, entry: { values: { mood: 2 } } });
  await expect(bar.getByRole("button", { name: "Großartig" })).toHaveAttribute("aria-pressed", "false", { timeout: 20_000 });
  await expect(place).toHaveValue("Hamburg");
  // Back to the value before is a change like any other.
  for (const text of ["Hamburg", "", "Café am Markt"]) {
    const sent = entrySent();
    await place.fill(text);
    await place.blur();
    expect((await sent).request().postDataJSON().entry).toEqual({ place: text });
  }
  await bar.getByRole("button", { name: "Großartig" }).click();
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator(".journal-daybar").getByRole("button", { name: "Großartig" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 }); // After the reload: the page view and the editor load anew.
  await expect(page.locator(".journal-daybar").getByLabel("Ort")).toHaveValue("Café am Markt");

  // Settings: change the template, add a tracker, set a PIN.
  await page.goto(`/#page=${journalId}`);
  await page.getByRole("button", { name: "Journal einrichten" }).click();
  const settings = page.getByRole("dialog", { name: "Journal einrichten" });
  await settings.getByRole("button", { name: /Arbeitslog/ }).click();
  await expect(settings.locator(".journal-template-preview")).toContainText("Blockiert");
  await expect(settings.getByRole("button", { name: "Heute als Vorlage speichern" })).toHaveAttribute("title", /Vorlage für jeden neuen Tag/);
  // Buttons, not lines that look like the note above them (#2063).
  expect(await settings.locator(".js-current-actions button").evaluateAll((all) => all.map((b) => getComputedStyle(b).borderTopWidth))).toEqual(["1px", "1px", "1px"]);
  // A saved document template, copied as the daily template (#316); the
  // database template is not offered.
  const templateName = `Morgenroutine ${info.project.name} ${Date.now()}`;
  const source = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: templateName });
  const saved = await command({ action: "template.save", workspaceId: boot.workspace.id, pageId: source.id, name: templateName });
  db.prepare("UPDATE templates SET payload=? WHERE id=?").run(JSON.stringify({ html: "<h3>Morgens</h3><p>Drei Dinge für heute</p>" }), saved.id);
  const table = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Tabelle ${templateName}`, kind: "database" });
  await command({ action: "template.save", workspaceId: boot.workspace.id, pageId: table.id, name: `Tabelle ${templateName}` });
  await settings.getByRole("button", { name: "Aus Vorlage wählen …" }).click();
  const picker = settings.locator(".journal-saved-templates");
  await expect(picker).toContainText("erneut wählst");
  await expect(picker.getByRole("button", { name: `Tabelle ${templateName}` })).toHaveCount(0);
  await picker.getByRole("button", { name: templateName, exact: true }).click();
  await expect(settings.locator(".journal-template-preview")).toContainText("Drei Dinge für heute");
  await expect(picker).toHaveCount(0);
  await settings.getByRole("tab", { name: "Tracker" }).click();
  await settings.getByRole("button", { name: "Sport" }).click();
  // One's own starts without a name, the caret in it; without one it is not saved.
  await settings.getByRole("button", { name: "Eigener" }).click();
  const names = settings.getByLabel("Name des Trackers");
  await expect(names).toHaveCount(4);
  await expect(names.last()).toBeFocused();
  await expect(names.last()).toHaveValue("");
  await settings.getByRole("button", { name: "Tracker speichern" }).click();
  // The confirmation is a neutral notice in the dialog, not an alert; nothing
  // is left unsaved.
  await expect(settings.getByRole("status").filter({ hasText: "Tracker gespeichert" })).toBeVisible();
  await expect(settings.getByRole("alert")).toHaveCount(0);
  await expect(settings.getByText("Nicht gespeichert", { exact: true })).toHaveCount(0);
  await expect(names).toHaveCount(3);
  await expect(names.last()).toHaveValue("Sport");
  // The place can be switched off for the whole journal.
  await settings.getByRole("tab", { name: "Tagesleiste" }).click();
  await settings.getByRole("switch", { name: /Ort/ }).uncheck();
  await expect(settings.getByRole("switch", { name: /Ort/ })).not.toBeChecked();
  await settings.getByRole("tab", { name: "Sperre" }).click();
  await settings.getByLabel("Neue PIN").fill("246813");
  await settings.getByLabel("PIN wiederholen").fill("246813");
  await settings.getByRole("button", { name: "Sperren" }).click();
  await expect(settings.getByLabel("Bisherige PIN")).toBeVisible();
  await settings.getByRole("button", { name: "Schließen", exact: true }).click();
  // Lock now: the journal asks for the PIN.
  await page.getByRole("button", { name: "Journal jetzt sperren" }).click();
  // The lock screen names the journal; the PIN goes by itself once its
  // sixth digit is in (the boxes, components/lock-screen.tsx).
  await expect(page.getByRole("heading", { name: /^Tagebuch .* ist gesperrt$/ })).toBeVisible();
  await expect(page.locator(".pin-box")).toHaveCount(6);
  await expect(page.getByRole("button", { name: "Entsperren", exact: true })).toHaveCount(0);
  await page.getByLabel("PIN", { exact: true }).fill("111111");
  await expect(page.locator(".journal-lock-error")).toContainText("stimmt nicht");
  // A wrong PIN empties the boxes for the next try.
  await expect(page.getByLabel("PIN", { exact: true })).toHaveValue("");
  await page.getByLabel("PIN", { exact: true }).pressSequentially("246813");
  await expect(page.locator(".journal-today")).toBeVisible();
  // Without the place, today's bar has no place field.
  await page.locator(".journal-today").click();
  await expect(page.locator(".journal-daybar")).toBeVisible();
  await expect(page.locator(".journal-daybar").getByLabel("Ort", { exact: true })).toHaveCount(0);

  // Deleting today's page: the journal says so and makes a new one on request.
  const todayId = boot.pages ? (await (await page.request.get(`/api/pages/${journalId}`)).json()).journal.days[0].id : "";
  await command({ action: "page.delete", pageId: todayId });
  await page.goto(`/#page=${journalId}`);
  const trashed = page.locator(".journal-trashed");
  await expect(trashed).toContainText("gelöscht");
  await trashed.getByRole("button", { name: "Neu erstellen" }).click();
  await expect(page.locator(".journal-today")).toBeEnabled();
  await expect(trashed).toHaveCount(0);
  expect(errors, info.project.name).toEqual([]);
});

// The squares of the year are too small for a finger: a tap shows the month
// as the calendar, whose days are large enough (#2026).
test("journal on a phone: a tap in the year shows the month, a day there opens", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "With a mouse a click opens the day (surface-keys.spec.ts).");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`;
  const journal = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Jahr ${Date.now()}`, kind: "journal" })).id;
  const { dayId } = await command({ action: "journal.roll", workspaceId: boot.workspace.id, pageId: journal, date });
  // Written on: an empty day goes when the next one is made.
  const { generation } = await (await page.request.get(`/api/pages/${dayId}`)).json();
  const { htmlState } = await import("../../lib/document-server");
  await command({ action: "document.sync", workspaceId: boot.workspace.id, pageId: dayId, generation, update: Buffer.from(htmlState("<p>Gestern war gut</p>")).toString("base64") });
  await page.goto(`/#page=${journal}`);
  const square = page.locator(`.journal-heatmap [data-date="${date}"]`);
  await expect(square).toHaveAccessibleName(/im Kalender zeigen, /, { timeout: 30_000 });
  await square.tap();
  // Still the journal: the month of that day, the day in view with the focus.
  const calendar = page.getByRole("region", { name: "Kalender", exact: true });
  await expect(calendar.getByRole("heading")).toHaveText(yesterday.toLocaleDateString("de-DE", { month: "long", year: "numeric" }));
  const day = calendar.locator(`[data-day="${date}"]`);
  await expect(day).toBeFocused();
  await expect(day).toBeInViewport({ ratio: 1 });
  const box = (await day.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
  await day.tap();
  await expect(page).toHaveURL(new RegExp(dayId));
  // Only for that visit: the list stays the chosen layout.
  await page.goto(`/#page=${journal}`);
  await page.reload();
  await expect(page.getByRole("button", { name: "Liste", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
});
