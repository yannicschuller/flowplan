import { test, expect } from "@playwright/test";

test("react to a comment and to a paragraph", async ({ page }, info) => {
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
  const pageId = (
    await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Reaktionen ${info.project.name} ${Date.now()}`, kind: "document" })
  ).id;
  await command({ action: "comment.create", pageId, body: "Sieht gut aus" });
  await page.goto(`/#page=${pageId}`);

  // A paragraph: write, then react via the text menu.
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("Wir starten im Oktober");
  // No smiley at the end of the line any more.
  await expect(editor.locator(".block-reaction-add")).toHaveCount(0);
  // Selecting text opens the text menu with reactions and formatting.
  const select = async () => {
    const text = editor.getByText("Wir starten im Oktober");
    // On the first word: the paragraph spans the line, and its middle – where
    // a plain dblclick() lands – lies past the end of the text on a phone.
    if (info.project.name !== "desktop") return text.dblclick({ position: { x: 12, y: 10 } });
    await text.dragTo(text, {
      sourcePosition: { x: 4, y: 10 },
      targetPosition: { x: 120, y: 10 },
      steps: 8,
    });
  };
  await select();
  const menu = page.getByRole("menu", { name: "Textmenü" });
  await expect(menu).toBeVisible();
  if (info.project.name === "desktop") {
    // The compact selection menu opens the reactions in a separate popup.
    await menu.getByRole("button", { name: "Auf den Absatz reagieren" }).click();
    await page.getByRole("menuitem", { name: "Mit 🎉 reagieren", exact: true }).click();
  } else {
    await menu.getByRole("menuitemcheckbox", { name: "Mit 🎉 reagieren" }).click();
  }
  await expect(menu).toHaveCount(0);
  const pill = editor.locator(".block-reaction", { hasText: "🎉 1" });
  await expect(pill).toBeVisible();
  await expect(pill).toHaveClass(/mine/);
  await expect
    .poll(async () => (await (await page.request.get(`/api/pages/${pageId}`)).json()).html, { timeout: 10_000 })
    .toContain("data-reactions");
  // Clicking the own reaction takes it back.
  await pill.click();
  await expect(editor.locator(".block-reaction")).toHaveCount(0);
  // Right click opens the same menu at the pointer; formatting works from there.
  if (info.project.name === "desktop") {
    // Selecting with the keyboard opens it too.
    await editor.getByText("Wir starten im Oktober").click();
    await page.keyboard.press("End");
    for (let i = 0; i < 7; i++) await page.keyboard.press("Shift+ArrowLeft");
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitemcheckbox", { name: "Fett" }).click();
    await expect(editor.locator("strong")).toHaveCount(1);
    await page.keyboard.press("End");
    await editor.getByText("Wir starten im").click({ button: "right" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Kommentieren" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }

  // The comment.
  await page.getByRole("button", { name: "Kommentare" }).first().click();
  await page.getByRole("menuitem", { name: "Alle anzeigen" }).click();
  const comment = page.locator(".comment", { hasText: "Sieht gut aus" });
  await comment.getByRole("button", { name: "Reaktion hinzufügen" }).click();
  await comment.getByRole("button", { name: "Mit 👍 reagieren" }).click();
  await expect(comment.getByRole("button", { name: "👍 1 Reaktion" })).toHaveAttribute("aria-pressed", "true");
  await comment.getByRole("button", { name: "👍 1 Reaktion" }).click();
  await expect(comment.locator(".reaction-button")).toHaveCount(0);
  expect(errors).toEqual([]);
});
