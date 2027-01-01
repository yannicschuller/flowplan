import { test, expect } from "@playwright/test";

test("guests and members edit a shared page live together", async ({
  page,
  browser,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  // The development sign-in's person: no introduction over the page.
  await command({ action: "profile.onboarded" });
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Live ${testInfo.project.name} ${Date.now()}`,
  });
  const link = await command({
    action: "share.create",
    pageId: p.id,
    role: "editor",
    name: "Live",
  });
  // The member writes first and keeps the page open.
  await page.goto(`/#page=${p.id}`);
  const member = page.getByLabel("Dokumentinhalt", { exact: true });
  await member.click();
  await page.keyboard.type("Vom Mitglied");
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/pages/${p.id}`)).json()).html,
    )
    .toContain("Vom Mitglied");

  const visitor = await browser.newContext({
    viewport: page.viewportSize()!,
    isMobile: testInfo.project.name === "mobile",
  });
  try {
    const guest = await visitor.newPage();
    guest.on("pageerror", (e) => errors.push(e.message));
    await guest.goto(`${origin}/share/${link.token}`);
    await guest
      .getByRole("button", { name: "Inhalt bearbeiten", exact: true })
      .click();
    const editor = guest.getByLabel("Geteilten Inhalt bearbeiten");
    await expect(editor).toContainText("Vom Mitglied", { timeout: 30_000 }); // The share page loads its editor first.
    await expect(guest.locator(".shared-live-status")).toContainText("Live");
    // Guest text appears in the member's open editor without reloading.
    await editor.click();
    await guest.keyboard.press("ControlOrMeta+End");
    await guest.keyboard.press("Enter");
    await guest.keyboard.type("Vom Gast");
    await expect(member).toContainText("Vom Gast", { timeout: 15000 });
    // Member text appears for the guest while they keep editing.
    await member.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Antwort vom Mitglied");
    await expect(editor).toContainText("Antwort vom Mitglied", {
      timeout: 15000,
    });
    await expect(editor).toContainText("Vom Gast");
    // The buttons stay where they are while the content is being saved and
    // once it is: a phone's second line of that text moved them away under
    // the finger.
    const live = guest.locator(".shared-live-status"),
      save = guest.getByRole("button", { name: "Änderungen speichern", exact: true }),
      gap = async () => Math.round((await save.boundingBox())!.y - (await editor.boundingBox())!.y - (await editor.boundingBox())!.height);
    await expect(live).toContainText("Inhalt gespeichert");
    const below = await gap();
    await guest.route("**/api/share/**", async (route) => {
      await new Promise((done) => setTimeout(done, 1500));
      await route.continue();
    });
    await editor.click();
    await guest.keyboard.type("!");
    await expect(live).toContainText("wird gespeichert");
    expect(await gap()).toBe(below);
    await guest.unrouteAll({ behavior: "wait" });
    await expect(live).toContainText("Inhalt gespeichert");
    // Saving ends editing and keeps the merged content.
    await guest
      .getByRole("button", { name: "Änderungen speichern", exact: true })
      .click();
    await expect(guest.getByRole("status")).toHaveText(
      "Änderungen gespeichert",
    );
    await guest.screenshot({
      path: `test-results/guest-live-editing/${testInfo.project.name}.png`,
      fullPage: true,
    });
    // Closing: the content is there already, so the page shows it; a title
    // that is not saved yet asks first.
    await guest.getByRole("button", { name: "Inhalt bearbeiten", exact: true }).click();
    await expect(editor).toContainText("Vom Gast", { timeout: 30_000 });
    await editor.click();
    await guest.keyboard.press("ControlOrMeta+End");
    await guest.keyboard.press("Enter");
    await guest.keyboard.type("Noch ein Satz");
    const name = await guest.getByLabel("Seitentitel").inputValue();
    await guest.getByLabel("Seitentitel").fill("Ein anderer Titel");
    const close = guest.getByRole("button", { name: "Schließen", exact: true });
    await close.click();
    const ask = guest.getByRole("alertdialog");
    await ask.getByRole("button", { name: "Weiter bearbeiten" }).click();
    await expect(guest.getByLabel("Seitentitel")).toHaveValue("Ein anderer Titel");
    await guest.getByLabel("Seitentitel").fill(name);
    await close.click();
    await expect(editor).toBeHidden();
    await expect(ask).toBeHidden();
    await expect(guest.getByText("Noch ein Satz")).toBeVisible();
  } finally {
    await visitor.close();
  }
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/pages/${p.id}`)).json()).html,
    )
    .toMatch(/Vom Mitglied[\s\S]*Vom Gast[\s\S]*Antwort vom Mitglied/);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
