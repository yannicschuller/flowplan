import { expect, test } from "@playwright/test";

for (const anonymous of [false, true]) {
  test(`a lost form confirmation is safe to retry (${anonymous ? "guest upload" : "signed-in JSON"})`, async ({ page, browser }) => {
    const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
    await page.request.post("/api/auth/demo", { headers: { origin } });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const command = async <Input extends { action: string }>(data: Input) => {
      const response = await page.request.post("/api/command", { headers: { origin }, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const { id: pageId } = await command({
      action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Retry", kind: "database",
    });
    const read = async () => (await page.request.get(`/api/pages/${pageId}`)).json();
    const { database } = await read();
    await command({
      action: "database.update", pageId, version: database.version, views: database.views,
      fields: [{ id: "title", name: "Topic", type: "text" }, { id: "doc", name: "Attachment", type: "files" }],
    });
    await command({
      action: "form.update", pageId, enabled: true, internal: !anonymous, anonymous,
      config: { portal: true, submitLabel: "Submit test" },
    });
    const { token } = (await read()).form;
    const guest = anonymous ? await browser.newContext({ viewport: page.viewportSize() ?? undefined }) : null;
    try {
      const form = guest ? await guest.newPage() : page;
      const replies: boolean[] = [];
      await form.route(`**/api/forms/${token}`, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        // Drop only the response. The first request has already committed.
        const response = await route.fetch();
        replies.push(response.headers()["idempotent-replayed"] === "true");
        if (replies.length === 1) return route.abort("connectionreset");
        await route.fulfill({ response });
      });
      await form.goto(`${origin}/forms/${token}`);
      const topic = form.getByRole("textbox", { name: "Topic" });
      const send = form.getByRole("button", { name: "Submit test" });
      const fill = async () => {
        await topic.fill("Lost response");
        if (anonymous) await form.locator('input[type="file"]').setInputFiles({
          name: "text.txt", mimeType: "text/plain", buffer: Buffer.from("Attachment"),
        });
      };
      await fill();
      await send.click();
      await expect(form.locator("form [role=alert]")).toBeVisible({ timeout: 15_000 });
      expect((await read()).rows).toHaveLength(1);
      await expect(topic).toHaveValue("Lost response");
      await send.click();
      await expect(form.getByRole("status").filter({ hasText: /private link|privat(e|en) Link|専用リンク/ })).toBeVisible({ timeout: 15_000 });
      await expect(form.locator('a[href^="/ticket/"]')).toHaveCount(0);
      expect(replies).toEqual([false, true]);
      const { rows } = await read();
      expect(rows).toHaveLength(1);
      if (anonymous) expect(rows[0].cells.doc).toHaveLength(1);
      // A fresh, deliberate submission with identical content still counts.
      await form.reload();
      await fill();
      await send.click();
      await expect(form.locator('a[href^="/ticket/"]')).toBeVisible({ timeout: 15_000 });
      expect(replies).toEqual([false, true, false]);
      expect((await read()).rows).toHaveLength(2);
    } finally {
      await guest?.close();
    }
  });
}
