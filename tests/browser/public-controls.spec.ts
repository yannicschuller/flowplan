import { test, expect } from "@playwright/test";

// Pages without an account, for screen readers and voice control (#2024):
// the times of a poll and the password fields have names of their own.
test("an invitation's poll: every vote says its time, a new answer clears the old message", async ({ page }) => {
  const poll = [
    { id: "a", startsAt: Date.UTC(2027, 2, 1, 9), vote: null as string | null },
    { id: "b", startsAt: Date.UTC(2027, 2, 2, 13), vote: null as string | null },
  ];
  await page.route("**/api/meet/invite?*", (route) => route.fulfill({ json: { title: "Planung", agenda: "", organizer: "Ida", startsAt: poll[0].startsAt, timeZone: "Europe/Berlin", duration: 30, status: "poll", response: null, poll, join: null } }));
  let works = false;
  await page.route("**/api/meet/vote", (route) => {
    if (!works) return route.fulfill({ status: 500, json: { error: "Das ging nicht." } });
    const { votes } = route.request().postDataJSON() as { votes: Record<string, string> };
    return route.fulfill({ json: { poll: poll.map((slot) => ({ ...slot, vote: votes[slot.id] ?? slot.vote })) } });
  });
  await page.goto("/meet/r/controls");
  const row = page.getByRole("row").nth(1);
  const time = await row.getByRole("rowheader").innerText();
  const vote = page.getByRole("combobox", { name: `Deine Stimme: ${time}`, exact: true });
  await expect(page.getByRole("combobox")).toHaveCount(2);
  await vote.selectOption("yes");
  await expect(page.getByRole("alert").filter({ hasText: "Das ging nicht." })).toBeVisible();
  works = true;
  await vote.selectOption("maybe");
  await expect(page.getByRole("status")).toHaveText("Deine Stimme ist gespeichert.");
  await expect(page.getByRole("alert").filter({ hasText: "Das ging nicht." })).toHaveCount(0);
});

test("a password field is called by its label, the hint describes it", async ({ page }) => {
  await page.goto("/reset?token=controls");
  const field = page.locator("input[name=password]");
  await expect(field).toHaveAccessibleName("Neues Passwort");
  await expect(field).toHaveAccessibleDescription("Mindestens 10 Zeichen.");
  await expect(page.locator("input[name=repeat]")).toHaveAccessibleName("Passwort wiederholen");
  await expect(page.getByRole("button", { name: "Zeichen anzeigen" })).toHaveCount(2);
});
