import { test, expect } from "@playwright/test";
import { openCommentsPanel } from "./page-top-bar";

test("the hub separates namesakes and resolves removed comments", async ({ page }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Hub ${Date.now()}` });
  try {
    for (const body of ["Eins", "Zwei", "Entfernt"]) await command({ action: "comment.create", pageId: id, body });
    await page.route((url) => url.pathname === `/api/pages/${id}`, async (route) => {
      const headers = { ...route.request().headers() };
      delete headers["if-none-match"];
      const response = await route.fetch({ headers });
      const data = await response.json();
      for (const comment of data.comments) {
        comment.name = "Alex";
        if (comment.body === "Zwei") comment.author_id = "bbd14183-0dbe-4c33-a45f-85347de549c5";
        if (comment.body === "Entfernt") comment.removed = { by: "Kim", at: comment.created_at };
      }
      await route.fulfill({ response, json: data });
    });
    await page.goto(`/#page=${id}`);
    await openCommentsPanel(page);
    const panel = page.locator(".comments-panel");
    const removed = panel.locator(".comment-removed");
    await expect(removed).toContainText("Kommentar entfernt von Kim");
    await removed.hover();
    await removed.getByRole("button", { name: "Als erledigt markieren" }).click();
    await expect(removed).toHaveCount(0);
    await expect.poll(async () => (await (await page.request.get(`/api/pages/${id}`)).json()).comments.find((c: { body: string }) => c.body === "Entfernt").resolved).toBe(1);
    await panel.getByRole("button", { name: "Kommentare filtern" }).click();
    const authors = page.getByRole("menuitemcheckbox", { name: /Alex$/ });
    await expect(authors).toHaveCount(2);
    await authors.first().click();
    await expect(panel.getByText(/^(Eins|Zwei)$/)).toHaveCount(1);
    await authors.last().click();
    await expect(panel.getByText(/^(Eins|Zwei)$/)).toHaveCount(2);
  } finally {
    await command({ action: "page.delete", pageId: id });
  }
});
