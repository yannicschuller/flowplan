import { test, expect } from "@playwright/test";

// Face ID on a journal's lock screen in the iPhone app (modules/auth/ui/app-unlock.tsx,
// modules/auth/app-unlock.ts): the app's bridge (window.FlowplanApp.biometricUnlock,
// modules/ui/app-biometric.ts) is faked, its secrets kept in localStorage so they
// outlive a reload. First the offer below the PIN sets it up, then the
// journal opens with "Mit Face ID entsperren" alone. The lock screen names
// the journal and sends the PIN by itself once its sixth box is filled
// (modules/page-locks/ui/lock-screen.tsx), so there is no "Entsperren" button.
const FAKE_APP = `(() => {
  const slots = () => JSON.parse(localStorage.getItem("fake-app-slots") || "{}");
  const put = (all) => localStorage.setItem("fake-app-slots", JSON.stringify(all));
  window.FlowplanApp = Object.freeze({
    platform: "ios",
    version: "1.5.0",
    biometricUnlock: Object.freeze({
      version: 1,
      status: async () => ({ available: true, kind: "face", slots: Object.keys(slots()) }),
      save: async (slot, secret) => put({ ...slots(), [slot]: secret }),
      read: async (slot) => {
        const secret = slots()[slot];
        if (!secret) throw Object.assign(new Error("missing"), { code: "missing" });
        return secret;
      },
      remove: async (slot) => {
        const all = slots();
        delete all[slot];
        put(all);
      },
    }),
  });
})();`;

test("journal with a PIN: set up Face ID in the app, then unlock with it", async ({ page }, info) => {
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
  const journalId = (
    await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Tagebuch App ${info.project.name} ${Date.now()}`, kind: "journal" })
  ).id;
  await command({ action: "journal.lock", pageId: journalId, pin: "246813" });
  await command({ action: "journal.relock", pageId: journalId });
  await page.addInitScript(FAKE_APP);

  await page.goto(`/#page=${journalId}`);
  const locked = page.getByRole("heading", { name: /^Tagebuch App .* ist gesperrt$/ });
  await expect(locked).toBeVisible();
  const offer = page.getByLabel("In dieser App künftig mit Face ID entsperren");
  await expect(offer).toBeVisible();
  await expect(page.getByRole("button", { name: "Mit Face ID entsperren" })).toHaveCount(0);
  await offer.check();
  await expect(page.getByRole("button", { name: "Entsperren", exact: true })).toHaveCount(0);
  await page.getByLabel("PIN", { exact: true }).fill("246813");
  await expect(page.getByText("Face ID ist eingerichtet.")).toBeVisible();
  await expect(page.locator(".journal-today")).toBeVisible();

  await command({ action: "journal.relock", pageId: journalId });
  await page.reload();
  await expect(locked).toBeVisible();
  const faceId = page.getByRole("button", { name: "Mit Face ID entsperren" });
  await expect(faceId).toBeVisible();
  await expect(offer).toHaveCount(0);
  await faceId.click();
  await expect(page.locator(".journal-today")).toBeVisible();
  expect(errors, info.project.name).toEqual([]);
});

// In a browser (no bridge) the lock screen offers none of it.
test("journal with a PIN in a browser: no Face ID", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => (await page.request.post("/api/command", { headers: { origin }, data })).json();
  const journalId = (
    await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Tagebuch Browser ${info.project.name} ${Date.now()}`, kind: "journal" })
  ).id;
  await command({ action: "journal.lock", pageId: journalId, pin: "246813" });
  await command({ action: "journal.relock", pageId: journalId });
  await page.goto(`/#page=${journalId}`);
  await expect(page.getByRole("heading", { name: /^Tagebuch Browser .* ist gesperrt$/ })).toBeVisible();
  await expect(page.getByLabel("PIN", { exact: true })).toBeVisible();
  await expect(page.getByText(/Face ID|Biometrie/)).toHaveCount(0);
});
