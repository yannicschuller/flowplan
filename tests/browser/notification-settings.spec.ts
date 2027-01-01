import { test, expect } from "@playwright/test";

test("notification kinds are switched per channel in the settings", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  // A new account would see the introduction first (a fresh test server).
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const prefs = async () =>
    (await (await page.request.get("/api/bootstrap")).json()).notificationPrefs;
  // The channels this test switches (chat apps only show where the instance
  // has them; they follow the inbox).
  const reminder = async () => {
    const { inbox, push, email } = (await prefs()).reminder;
    return { inbox, push, email };
  };
  await page.goto("/#settings/notifications");
  const inbox = page.getByLabel("Erinnerungen im Posteingang", { exact: true });
  const push = page.getByLabel("Erinnerungen als Push", { exact: true });
  await inbox.check();
  await push.check();
  await push.uncheck();
  await expect
    .poll(reminder)
    .toEqual({ inbox: true, push: false, email: true });
  await inbox.uncheck();
  await expect(push).toBeDisabled();
  await expect
    .poll(reminder)
    .toEqual({ inbox: false, push: false, email: false });
  // A reload keeps the section (#settings/notifications).
  await page.reload();
  await expect(
    page.getByLabel("Erinnerungen im Posteingang", { exact: true }),
  ).not.toBeChecked();
  // Restore the defaults for other tests.
  await page.getByLabel("Erinnerungen im Posteingang", { exact: true }).check();
  await page.getByLabel("Erinnerungen als Push", { exact: true }).check();
  // This server sends no e-mail: the settings do not offer it either.
  await expect(page.getByLabel("Erinnerungen per E-Mail", { exact: true })).toHaveCount(0);
  await expect(page.locator("#kinds")).not.toContainText("E-Mail");
  await expect.poll(async () => (await reminder()).push).toBe(true);
  const restored = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "notification.prefs", kind: "reminder", inbox: true, push: true, email: true, messenger: true },
  });
  expect(restored.ok()).toBe(true);
  expect(errors).toEqual([]);
});
