import { expect, test } from "@playwright/test";

test("a guest can publish a record comment typed before hydration without retyping", async ({ page, browser }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { id: pageId } = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: "Guest feedback",
    kind: "database",
  });
  const { id: rowId } = await command({ action: "row.create", pageId, cells: { title: "Draft" } });
  const { token } = await command({ action: "record.share.create", pageId, rowId, role: "commenter", name: "Review" });
  const visitor = await browser.newContext({ locale: "de-DE", viewport: page.viewportSize() ?? undefined });
  let release!: () => void;
  const scripts = new Promise<void>((resolve) => { release = resolve; });
  try {
    const guest = await visitor.newPage();
    await guest.route("**/assets/**", async (route) => {
      if (route.request().resourceType() === "script") await scripts;
      await route.continue();
    });
    await guest.goto(`${origin}/share/${token}`, { waitUntil: "commit" });
    const publish = guest.getByRole("button", { name: "Kommentar veröffentlichen" });
    await guest.getByLabel("Dein Name").fill("Kundin");
    await guest.getByLabel("Kommentar", { exact: true }).fill("Passt so.");
    await expect(publish).toBeDisabled();
    release();
    await expect(publish).toBeEnabled({ timeout: 15_000 });
    await publish.click();
    const comment = guest.locator(".shared-comment");
    await expect(comment).toContainText("Kundin");
    await expect(comment).toContainText("Passt so.");
  } finally {
    release();
    await visitor.close();
    await command({ action: "record.share.revoke", pageId, rowId, token });
  }
});
