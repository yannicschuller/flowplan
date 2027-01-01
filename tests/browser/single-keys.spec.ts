import { expect, test } from "@playwright/test";

// "Kürzel aus einer Taste" (#2033, WCAG 2.1.4): one switch in the shortcut
// overview; off, letters, digits and punctuation alone do nothing outside of
// text fields (lib/keymap.ts singleKeyOff). Mail: tests/browser/mail.spec.ts.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("single-key shortcuts can be switched off and on again", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A hardware keyboard.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Einzeltasten ${Date.now()}`, kind: "whiteboard" });
  const dialog = page.getByRole("dialog", { name: "Tastenkürzel" });
  const single = dialog.getByRole("switch", { name: "Kürzel aus einer Taste" });
  const body = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  try {
    await page.goto(`${origin}/#home`);
    await expect(page.locator("aside.sidebar")).toBeVisible();
    await body();
    // Again where the page was not listening yet.
    await expect(async () => {
      await page.keyboard.press("?");
      await expect(dialog).toBeVisible({ timeout: 2000 });
    }).toPass();
    // Found by the search, too.
    await dialog.getByRole("searchbox").fill("xyzzy");
    await expect(single).toHaveCount(0);
    await dialog.getByRole("searchbox").fill("einer taste");
    await expect(single).toHaveAttribute("aria-checked", "true");
    await single.click();
    await expect(single).toHaveAttribute("aria-checked", "false");
    // Nor does the overview name them any longer (#2081).
    await dialog.getByRole("searchbox").fill("");
    await expect(dialog.locator('[data-action="goTasks"]')).toContainText("ausgeschaltet");
    await expect(dialog.locator('[data-action="shortcuts"] kbd')).toHaveText([/\/$/]);
    const study = dialog.getByRole("region", { name: "Lernkarten" });
    await expect(study.getByText("Sitzung beenden")).toBeVisible();
    await expect(study.getByText("Hinweis zeigen")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // At once: no overview, no "G …". Ctrl/⌘ + / still opens it.
    await body();
    await page.keyboard.press("?");
    await page.keyboard.press("g");
    await page.keyboard.press("t");
    await expect(page).toHaveURL(/#home$/);
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".toast").getByText("G …")).toHaveCount(0);

    // Kept with the account: a whiteboard after a reload leaves N alone,
    // Escape and typing in a field work as before.
    await page.goto("about:blank");
    await page.goto(`${origin}/#page=${board.id}`);
    const wb = page.getByLabel("Whiteboard", { exact: true });
    const note = wb.getByRole("button", { name: "Notizzettel", exact: true });
    const select = wb.getByRole("button", { name: "Auswählen", exact: true });
    await expect(note).toBeVisible();
    await expect(note).toHaveAttribute("title", "Notizzettel");
    await wb.focus();
    await page.keyboard.press("n");
    await expect(note).toHaveAttribute("aria-pressed", "false");
    await note.click();
    await expect(note).toHaveAttribute("aria-pressed", "true");
    await wb.focus();
    await page.keyboard.press("Escape");
    await expect(select).toHaveAttribute("aria-pressed", "true");

    await page.keyboard.press("ControlOrMeta+/");
    await dialog.getByRole("searchbox").pressSequentially("einer taste");
    await single.click();
    await expect(single).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(note).toHaveAttribute("title", "Notizzettel (N)");
    await wb.focus();
    await page.keyboard.press("n");
    await expect(note).toHaveAttribute("aria-pressed", "true");
    expect(errors).toEqual([]);
  } finally {
    await command({ action: "shortcuts.save", singleKeys: true });
    await command({ action: "page.delete", pageId: board.id });
  }
});
