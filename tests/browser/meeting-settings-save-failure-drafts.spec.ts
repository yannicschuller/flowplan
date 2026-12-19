import { test, expect } from "@playwright/test";

test.use({ screenshot: "off" });

const cases = [
  { id: "meeting-prompt", field: "prompt", draft: "Prompt draft survives failure" },
  { id: "meeting-glossary", field: "glossary", draft: "Glossary draft survives failure" },
  { id: "meeting-consent", field: "consentText", draft: "Consent draft survives failure" },
] as const;

for (const field of cases) {
  test(`meeting settings keep the ${field.field} draft when POST fails`, async ({ page, baseURL }) => {
    const headers = { origin: new URL(baseURL!).origin };
    await expect(await page.request.post("/api/auth/demo", { headers })).toBeOK();
    const { workspace } = await (await page.request.get("/api/bootstrap")).json();
    const workspaceId = workspace.id;
    const settingsUrl = `/api/meetings/settings?workspaceId=${encodeURIComponent(workspaceId)}`;
    const readSettings = async () => {
      const response = await page.request.get(settingsUrl);
      await expect(response).toBeOK();
      return response.json();
    };
    const setField = async (instructions: string, value: string) => {
      const response = await page.request.post("/api/meetings/settings", {
        headers,
        data: { workspaceId, settings: { instructions, [field.field]: value } },
      });
      await expect(response).toBeOK();
    };
    const original = await readSettings();
    try {
      await setField("custom", "");
      const before = await readSettings();
      expect(before[field.field]).toBe("");

      // Only the glossary needs a transcription provider. Keep the server's
      // settings intact for the independent reads through page.request.
      if (field.field === "glossary") {
        await page.route(settingsUrl, async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          const response = await route.fetch();
          await route.fulfill({ response, json: { ...(await response.json()), transcription: true } });
        });
      }
      await page.goto("/#settings/meetings");
      const input = page.locator(`#${field.id}`);
      await expect(input).toBeVisible({ timeout: 30_000 });
      await expect(input).toBeEnabled();
      let refused = 0;
      await page.route("**/api/meetings/settings", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        refused++;
        await route.fulfill({
          status: 500,
          json: { error: "Synthetic save failure" },
        });
      });

      const response = page.waitForResponse(
        (candidate) => candidate.url().includes("/api/meetings/settings") && candidate.request().method() === "POST",
      );
      await input.fill(field.draft);
      await input.blur();
      const failed = await response;
      expect(failed.status()).toBe(500);
      expect(failed.request().postDataJSON()).toEqual({ workspaceId, settings: { [field.field]: field.draft } });
      await expect.poll(() => refused).toBe(1);

      // A failed request must leave the user's text in the editor. The server
      // must still report its pre-request value.
      await expect(page.getByRole("alert").filter({ hasText: "Synthetic save failure" })).toBeVisible();
      await expect.soft(input).toHaveValue(field.draft);
      const stored = await readSettings();
      expect(stored[field.field]).toBe(before[field.field]);
    } finally {
      await setField(original.instructions, original[field.field]);
    }
  });
}
