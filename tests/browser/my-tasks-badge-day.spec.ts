import { z } from "zod";
// #1112: the sidebar's "Meine Aufgaben" count counts the person's day – the
// browser's time zone, sent in the cookie `flowplan-zone` (modules/shared/person-day.ts)
// – and says what it counts: the tooltip names "N heute fällig · M
// überfällig", and the badge turns red while anything is overdue.
// The browser runs on Kiritimati (UTC+14), a day ahead of a server in UTC
// for most of the day.
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

test.use({ timezoneId: "Pacific/Kiritimati" });

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}
const label = (due: number, overdue: number) => {
  const today = due - overdue;
  return [today ? `${today} heute fällig` : "", overdue ? `${overdue} überfällig` : ""].filter(Boolean).join(" · ");
};

test("the My tasks count follows the browser's day, names its parts and turns red when overdue", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the sidebar's places: the desktop");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  await page.goto("/");
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  // The app wrote the device's zone; the bootstrap now counts its day.
  await expect.poll(async () => (await page.context().cookies()).find((c) => c.name === "flowplan-zone")?.value).toBe("Pacific%2FKiritimati");
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).taskDay).toBe(today);

  // A task due on the browser's today and one long overdue, given to me.
  const stamp = `${Date.now()}`;
  const mention = `<span data-mention="${boot.user.id}" class="mention">@${boot.user.name}</span>`;
  const item = (text: string, due: string) => `<li data-type="taskItem" data-checked="false" data-due="${due}"><p>${text} ${mention}</p></li>`;
  const created = await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Badge ${stamp}`,
    content: `<ul data-type="taskList">${item(`Heute ${stamp}`, today)}${item(`Alt ${stamp}`, "2020-01-01")}</ul>`,
    format: "html",
  });
  await page.reload();
  const counts = z.looseObject({ dueTasks: z.number(), overdueTasks: z.number(), taskDay: z.string() }).parse(await (await page.request.get("/api/bootstrap")).json());
  expect(counts.taskDay).toBe(today);
  expect(counts.overdueTasks).toBeGreaterThanOrEqual(1);
  expect(counts.dueTasks).toBeGreaterThan(counts.overdueTasks);
  const badge = page.locator(".main-nav .notification-count.due-tasks");
  await expect(badge).toHaveText(String(counts.dueTasks));
  await expect(badge).toHaveAttribute("title", label(counts.dueTasks, counts.overdueTasks));
  await expect(badge).toHaveAttribute("aria-label", label(counts.dueTasks, counts.overdueTasks));
  // Red while anything is overdue: the danger tokens of the theme.
  await expect(badge).toHaveClass(/\boverdue\b/);
  const colours = await badge.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--danger)";
    probe.style.backgroundColor = "var(--danger-soft)";
    document.body.append(probe);
    const want = getComputedStyle(probe);
    const got = getComputedStyle(el);
    const result = { color: got.color, background: got.backgroundColor, wantColor: want.color, wantBackground: want.backgroundColor };
    probe.remove();
    return result;
  });
  expect(colours.color).toBe(colours.wantColor);
  expect(colours.background).toBe(colours.wantBackground);
  expect(errors).toEqual([]);
  // The demo account is shared by the specs: "today" on Kiritimati is
  // tomorrow in a browser in UTC from 10:00 UTC on, and the task would stand
  // in "Nächste 7 Tage" of every later My tasks spec (my-tasks-list-move).
  await command({ action: "page.delete", pageId: created.id });
});
