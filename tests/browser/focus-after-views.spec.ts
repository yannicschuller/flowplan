// After an action the focus goes on to what comes next, and what only shows is
// said as well (components/focus-after.tsx, lib/announce.ts): the periods of a
// calendar and a timeline, a file that goes to the trash, an answer to an
// invitation.
import { test, expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signedIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (kind: string, title: string) => (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind, title })).id as string;
  return { command, create };
}

test("the arrows of a calendar and a timeline say the period they show", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  const { command, create } = await signedIn(page);
  const id = await create("database", `Zeiträume ${Date.now()}`);
  const initial = await (await page.request.get(`/api/pages/${id}`)).json();
  const view = (type: string, name: string) => ({ id: type, name, type, filters: [], sorts: [], dateField: "start", endDateField: "end" });
  await command({
    action: "database.update",
    pageId: id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Beginn", type: "date", noTime: true },
      { id: "end", name: "Ende", type: "date", noTime: true },
    ],
    views: [view("calendar", "Kalender"), { ...view("timeline", "Plan"), timeline: { scale: "month", showWeekends: true } }],
  });
  await command({ action: "row.create", pageId: id, cells: { title: "Bau", start: "2026-05-04", end: "2026-05-08" } });
  const said = page.locator('body > .sr-only[aria-live="polite"]');
  await page.goto(`/#page=${id}`);
  await page.getByRole("button", { name: "Nächster Zeitraum" }).click();
  await expect(said.filter({ hasText: /^\p{L}+ \d{4}$/u })).toHaveCount(1);
  await page.getByRole("button", { name: "Plan", exact: true }).click();
  await page.getByRole("button", { name: "Timeline: nächster Zeitraum" }).click();
  await expect(said.filter({ hasText: /\d{4} – / })).toHaveCount(1);
});

test("a file that goes to the trash leaves the focus on the next one", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "keyboard focus");
  const { command, create } = await signedIn(page);
  const id = await create("folder", `Ablage ${Date.now()}`);
  for (const name of ["a.txt", "b.txt", "c.txt"]) {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: id, file: { name, mimeType: "text/plain", buffer: Buffer.from(name) } } });
    expect(response.ok(), await response.text()).toBe(true);
  }
  await page.goto(`/#page=${id}`);
  const files = page.getByRole("list", { name: "Unterordner, Seiten und Dateien" }).locator(".folder-file-link");
  await expect(files).toHaveCount(3, { timeout: 20_000 });
  const second = await files.nth(1).textContent();
  await files.first().focus();
  await page.keyboard.press("Delete");
  await expect(files).toHaveCount(2);
  await expect(files.first()).toBeFocused();
  expect(await files.first().textContent()).toBe(second);
  await command({ action: "page.delete", pageId: id });
});

test("a tap into the name of a file that is being renamed keeps the field open", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The touch area around a file's link.");
  const { command, create } = await signedIn(page);
  const id = await create("folder", `Umbenennen ${Date.now()}`);
  const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: id, file: { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") } } });
  expect(response.ok(), await response.text()).toBe(true);
  await page.goto(`/#page=${id}`);
  const list = page.getByRole("list", { name: "Unterordner, Seiten und Dateien" });
  await list.locator(".folder-file-link").first().press("F2");
  const name = list.locator('.folder-file-link input');
  await expect(name).toBeFocused();
  await name.tap();
  await expect(name).toBeFocused();
  await name.fill("b.txt");
  await name.press("Enter");
  await expect(list.locator(".folder-file-link")).toContainText("b");
  await command({ action: "page.delete", pageId: id });
});

test("an answer to an invitation is said each time, without the old error", async ({ page }) => {
  const invitation = { title: "Quartalsplanung", organizer: "Ada", status: "scheduled", startsAt: Date.UTC(2026, 10, 11, 9), duration: 30, timeZone: "Europe/Berlin", allDay: false, agenda: "", response: null, poll: null };
  let ok = false;
  await page.route("**/api/meet/invite?*", (route) => route.fulfill({ json: invitation }));
  await page.route("**/api/meet/respond", (route) => (ok ? route.fulfill({ json: {} }) : route.fulfill({ status: 500, json: { error: "Das ging nicht." } })));
  await page.goto("/meet/r/test");
  const status = page.locator(".meet-card").getByRole("status");
  await page.getByRole("button", { name: "Zusagen" }).click();
  await expect(page.locator(".meet-card").getByRole("alert")).toBeVisible();
  ok = true;
  await page.getByRole("button", { name: "Vielleicht" }).click();
  await expect(status).toHaveText("Deine Antwort ist gespeichert.");
  await expect(page.locator(".meet-card").getByRole("alert")).toHaveCount(0);
});
