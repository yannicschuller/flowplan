import { test, expect, type Page } from "@playwright/test";
import { openCommentsPanel } from "./page-top-bar";

// One button opens the text comments; "New" in the panel starts a comment
// on the selection (#314). The button shows only with open text comments
// (#1284): before the first one, ⌘⌥M / Ctrl+Alt+M starts it.
async function newComment(page: Page) {
  const toggle = page.getByRole("button", { name: /^Textkommentare \(/ });
  if (!(await toggle.count())) return await page.keyboard.press("ControlOrMeta+Alt+m");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await page.getByRole("button", { name: "Neuer Textkommentar", exact: true }).click();
}

test("page, guest and text comments share one list with filters", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  // The panel below the document (the margin, #387, has its own spec).
  await command({ action: "profile.commentMargin", commentMargin: false });
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Kommentare ${testInfo.project.name} ${Date.now()}`,
  });
  await command({
    action: "comment.create",
    pageId: p.id,
    body: "Allgemeine Rückmeldung",
  });
  const link = await command({
    action: "share.create",
    pageId: p.id,
    role: "commenter",
    name: "Feedback",
  });
  const shared = await page.request.post(`/api/share/${link.token}`, {
    headers: { origin },
    data: { action: "comment", pageId: p.id, name: "Gast", body: "Von außen" },
  });
  expect(shared.ok(), await shared.text()).toBe(true);

  await page.goto(`/#page=${p.id}`);
  const content = page.getByLabel("Dokumentinhalt", { exact: true });
  await content.click();
  await page.keyboard.type("Diese Zahl prüfen");
  await page.keyboard.press("ControlOrMeta+a");
  await newComment(page);
  await page.getByRole("textbox", { name: "Kommentar zur Textstelle" }).click();
  await page.keyboard.type("Stimmt das?");
  await page.getByRole("button", { name: "Kommentar senden" }).click();
  await page.getByRole("button", { name: "Textkommentare schließen" }).click();

  await openCommentsPanel(page);
  const panel = page.locator(".comments-panel");
  // The filter popover: type, status and person as check items.
  const filter = async (name: string) => {
    const trigger = panel.getByRole("button", { name: "Kommentare filtern" });
    await trigger.click();
    await page.getByRole("menuitemcheckbox", { name, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menuitemcheckbox", { name, exact: true })).toHaveCount(0);
  };
  await expect(panel).toContainText("Allgemeine Rückmeldung");
  await expect(panel).toContainText("Von außen");
  const text = panel.getByRole("group", {
    name: "Textkommentar zu „Diese Zahl prüfen“",
  });
  await expect(text).toContainText("Stimmt das?");
  // Filter by kind: passages only, then the page only, then both again.
  await filter("Seite");
  await expect(panel).not.toContainText("Allgemeine Rückmeldung");
  await expect(text).toBeVisible();
  await filter("Seite");
  await filter("Textstellen");
  await expect(text).toHaveCount(0);
  await expect(panel).toContainText("Allgemeine Rückmeldung");
  await filter("Textstellen");
  // Opening the text comment shows its thread at the marked text.
  await text.getByRole("link", { name: /Zur Textstelle/ }).click();
  await expect(page).toHaveURL(/thread=/);
  await expect(
    page.getByRole("region", { name: "Textkommentare" }),
  ).toContainText("Stimmt das?");
  // Resolving a text comment (the pill at its corner) moves it to the resolved filter.
  await text.hover();
  await text.getByRole("button", { name: "Als erledigt markieren" }).click();
  await expect(text).toHaveCount(0);
  await expect(panel).toContainText("Allgemeine Rückmeldung");
  await filter("Erledigt");
  await expect(text).toBeVisible();
  await page.screenshot({
    path: `test-results/comment-hub/${testInfo.project.name}.png`,
  });
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
