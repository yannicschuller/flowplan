import { test, expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";

// #2015: the journal's page shows the parts one chooses, its heatmap starts
// at the first entry and has earlier years, the list is grouped by month and
// year with chosen page properties, and a day can carry the heatmap too. The
// clock is fixed on Wednesday 10 June 2026; that day's page is there already,
// so nothing is rolled against the server's own date.
test.use({ timezoneId: "Europe/Berlin" });
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const TODAY = "2026-06-10";
const NOW = new Date(`${TODAY}T10:00:00Z`);
const longTitle = (date: string) =>
  new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

test("journal overview: parts, heatmap, list by month and year, the heatmap above a day", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // A person of their own, signed in through the session table.
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `journal-overview:${uid}`, "Jana Übersicht", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.create", name: "Journal" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = boot.workspace.id;
  const journalId = (await command({ action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: "Tagebuch", kind: "journal" })).id as string;
  // Two early days, April and May 2026 in full, two days in June and today.
  const dates = ["2024-03-05", "2025-01-20"];
  for (let i = 0; i < 61; i++) dates.push(new Date(Date.UTC(2026, 3, 1 + i)).toISOString().slice(0, 10));
  dates.push("2026-06-08", "2026-06-09", TODAY);
  const ids = new Map<string, string>();
  db.exec("BEGIN IMMEDIATE");
  for (const date of dates) {
    const id = randomUUID();
    ids.set(date, id);
    db.prepare("INSERT INTO pages(id,workspace_id,space_id,parent_id,title,kind,created_by,position,icon,journal_date) VALUES(?,?,?,?,?,'document',?,?,'day',?)").run(
      id, workspaceId, boot.spaces[0].id, journalId, longTitle(date), uid, -Number(date.replaceAll("-", "")), date,
    );
    db.prepare("INSERT INTO documents(page_id,html) VALUES(?,?)").run(id, `<p>Eintrag vom ${date}</p>`);
  }
  db.exec("COMMIT");
  db.close();
  const weather = (await command({ action: "property.save", workspaceId, name: "Wetter", type: "text" })).id as string;
  await command({ action: "page.properties", workspaceId, pageId: ids.get("2026-06-09"), values: { [weather]: "Sonnig" } });

  await page.clock.setFixedTime(NOW);
  await page.goto(`/#page=${journalId}`);
  await expect(page.locator(".journal-today")).toBeEnabled({ timeout: 30_000 });

  // The heatmap: the last twelve months, then each year back to the first.
  const heatmap = page.locator(".journal-heatmap");
  await expect(heatmap).toHaveAccessibleName("Heatmap: Letzte 12 Monate");
  await expect(heatmap.locator(`[data-date="${TODAY}"]`)).toHaveClass(/level-/);
  await expect(heatmap.locator('[data-date="2026-06-07"]')).toHaveClass(/can-create/);
  await expect(heatmap.locator('[data-date="2026-06-11"]')).toHaveCount(0);
  const earlier = page.getByRole("button", { name: "Früheres Jahr" });
  await earlier.click();
  await expect(heatmap).toHaveAccessibleName("Heatmap: 2025");
  await earlier.click();
  await expect(heatmap).toHaveAccessibleName("Heatmap: 2024");
  await expect(earlier).toBeDisabled();
  await expect(heatmap.locator("button").first()).toHaveAttribute("data-date", "2024-03-05");
  await page.getByRole("button", { name: "Späteres Jahr" }).click();
  await page.getByRole("button", { name: "Späteres Jahr" }).click();
  // One Tab stop; the arrow keys go by days and weeks.
  await expect(heatmap.locator('button[tabindex="0"]')).toHaveCount(1);
  await heatmap.locator(`[data-date="${TODAY}"]`).focus();
  await page.keyboard.press("ArrowUp");
  await expect(heatmap.locator('[data-date="2026-06-09"]')).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(heatmap.locator('[data-date="2026-06-02"]')).toBeFocused();

  // The list: the newest months unfolded, earlier years folded.
  const group = (name: RegExp) => page.locator(".journal-group").and(page.getByRole("button", { name }));
  await expect(group(/^2026, 63 Tage$/)).toHaveAttribute("aria-expanded", "true");
  await expect(group(/^April, 30 Tage$/)).toHaveAttribute("aria-expanded", "true");
  await expect(group(/^2024, 1 Tag$/)).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".journal-month li")).toHaveCount(63);
  await group(/^Mai, 31 Tage$/).click();
  await expect(page.locator(".journal-month li")).toHaveCount(32);
  await page.getByLabel("Zu Monat oder Jahr springen").selectOption("2024-03");
  await expect(group(/^März, 1 Tag$/)).toBeFocused();
  await expect(page.locator(".journal-month li", { hasText: "Eintrag vom 2024-03-05" })).toBeInViewport();
  await page.getByLabel("Reihenfolge der Tage").selectOption("oldest");
  await expect(page.locator(".journal-year > h2").first()).toContainText("2024");
  await page.getByLabel("Reihenfolge der Tage").selectOption("newest");

  // Set up: no numbers, no excerpt, the property on each day.
  await page.getByRole("button", { name: "Journal einrichten" }).click();
  const settings = page.getByRole("dialog", { name: "Journal einrichten" });
  await settings.getByRole("tab", { name: "Übersicht" }).click();
  const off = async (name: string) => {
    const toggle = settings.getByRole("switch", { name, exact: true });
    await toggle.uncheck();
    await expect(toggle).not.toBeChecked();
    await expect(settings.getByRole("checkbox", { name: /Wetter/ })).toBeEnabled();
  };
  await off("Serie");
  await off("Einträge und Wörter");
  await off("Auszug");
  await settings.getByRole("checkbox", { name: /Wetter/ }).check();
  await expect(settings.getByRole("checkbox", { name: /Wetter/ })).toBeEnabled();
  await expect(settings.getByRole("checkbox", { name: /Wetter/ })).toBeChecked();
  await settings.getByRole("tab", { name: "Tagesleiste" }).click();
  await settings.getByRole("switch", { name: "Heatmap", exact: true }).check();
  await expect(settings.getByRole("switch", { name: "Heatmap", exact: true })).toBeChecked();
  await settings.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(page.locator(".journal-stat")).toHaveCount(0);
  await expect(heatmap).toBeVisible();
  await expect(page.locator(".journal-day-excerpt")).toHaveCount(0);
  const yesterday = page.locator(".journal-month li", { hasText: "Gestern" });
  await expect(yesterday).toContainText("Wetter");
  await expect(yesterday).toContainText("Sonnig");
  await page.reload();
  await expect(page.locator(".journal-month li", { hasText: "Gestern" })).toContainText("Sonnig", { timeout: 30_000 });

  // Above a day: folded at first; a square opens its day, whose year it shows.
  await page.locator(".journal-month li", { hasText: "Gestern" }).getByRole("button").click();
  await expect(page.locator(".page-title")).toHaveValue(longTitle("2026-06-09"));
  const unfold = page.getByRole("button", { name: "Heatmap", exact: true });
  await expect(unfold).toHaveAttribute("aria-expanded", "false");
  await expect(heatmap).toHaveCount(0);
  await unfold.click();
  await expect(heatmap.locator('[aria-current="date"]')).toHaveAttribute("data-date", "2026-06-09");
  await earlier.click();
  await earlier.click();
  await heatmap.locator('[data-date="2024-03-05"]').click();
  await expect(page.locator(".page-title")).toHaveValue(longTitle("2024-03-05"));
  await expect(heatmap).toHaveAccessibleName("Heatmap: 2024");
  await expect(heatmap.locator('[aria-current="date"]')).toHaveAttribute("data-date", "2024-03-05");
  // A past day without an entry asks for its page, as the calendar does.
  const asked = page.waitForRequest((r) => r.url().endsWith("/api/command") && r.postDataJSON()?.action === "journal.roll" && r.postDataJSON()?.day === "2024-03-08");
  await page.route("**/api/command", (route) => (route.request().postDataJSON()?.day === "2024-03-08" ? route.fulfill({ json: { dayId: ids.get("2025-01-20") } }) : route.fallback()));
  await heatmap.getByRole("button", { name: "Eintrag für 8. März 2024 erstellen", exact: true }).click();
  await asked;
  await expect(page.locator(".page-title")).toHaveValue(longTitle("2025-01-20"));
  expect(errors).toEqual([]);
});
