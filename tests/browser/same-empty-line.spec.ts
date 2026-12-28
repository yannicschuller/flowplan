import { test, expect, type Page } from "@playwright/test";
import { htmlState } from "../../lib/document-server";

// Two people click into the same empty line right after each other and write.
// The second one's click was undone when somebody's caret was drawn before
// ProseMirror had heard of the click, and the text landed in front of the
// first line (lib/remote-selection.ts).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("two people clicking into one empty line both write there", async ({ page, context }, info) => {
  test.skip(info.project.name === "mobile", "clicks of a mouse");
  test.setTimeout(150_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const other = await context.newPage();
  const firstLine = (view: Page) => view.locator(".ProseMirror p").first();
  for (let round = 0; round < 8; round++) {
    const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Eine Zeile ${round} ${Date.now()}`, kind: "document" });
    const { generation } = await (await page.request.get(`/api/pages/${doc.id}`)).json();
    await command({ action: "document.sync", pageId: doc.id, generation, update: Buffer.from(htmlState("<p>Oben</p><p>Mitte</p><p></p><p>Unten</p>")).toString("base64") });
    for (const view of [page, other]) {
      await view.goto("about:blank");
      await view.goto(`/#page=${doc.id}`);
      await expect(view.locator(".ProseMirror").getByText("Unten")).toBeVisible({ timeout: 30_000 });
      await expect(view.locator(".ProseMirror")).toHaveAttribute("contenteditable", "true");
    }
    // Both are connected: what one writes, the other sees.
    await page.waitForTimeout(800);
    for (const view of [page, other]) await view.locator(".ProseMirror p").nth(2).click();
    await Promise.all([page.keyboard.type("Anton", { delay: 50 }), other.keyboard.type("Berta", { delay: 45 })]);
    for (const view of [page, other]) {
      await expect(view.locator(".ProseMirror")).toContainText("Anton");
      await expect(view.locator(".ProseMirror")).toContainText("Berta");
      await expect(firstLine(view)).toHaveText("Oben");
    }
  }
});
