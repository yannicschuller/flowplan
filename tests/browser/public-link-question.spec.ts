import { z } from "zod";
import { test, expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Links to other sites on public pages (#819, modules/publishing/ui/external-link-guard.tsx):
// a visitor's click shows where the link leads before it opens; Escape
// cancels and gives the focus back; links on the instance open as before.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a published page asks before a link leaves for another site", async ({ page, browser }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const title = `Links ${Date.now()}`;
  const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title });
  const other = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} 2`, parentId: created.id });
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  d.prepare("UPDATE documents SET html=? WHERE page_id=?").run(
    `<p><a href="https://example.com/login">Anmelden bei Example</a> und <a href="#page=${other.id}">Unterseite</a></p>`,
    created.id,
  );
  d.close();
  await command({ action: "page.publish", pageId: created.id, enabled: true, includeChildren: true });
  const token = z.string().parse((await (await page.request.get(`/api/pages/${created.id}`)).json()).page.public_token);

  const visitorContext = await browser.newContext({ locale: "de-DE" });
  const visitor = await visitorContext.newPage();
  await visitor.goto(`${origin}/share/${token}`);
  const external = visitor.getByRole("link", { name: /Anmelden bei Example/ });
  await external.click();
  const question = visitor.getByRole("alertdialog", { name: "Link öffnen: example.com?" });
  await expect(question).toBeVisible();
  await expect(question.getByText("https://example.com/login")).toBeVisible();
  await expect(question.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  // Tab stays inside the question.
  await visitor.keyboard.press("Tab");
  await expect(question.getByRole("link", { name: "Öffnen" })).toBeFocused();
  await visitor.keyboard.press("Tab");
  await expect(question.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  await expect(question.getByRole("link", { name: "Öffnen" })).toHaveAttribute("href", "https://example.com/login");
  await expect(question.getByRole("link", { name: "Öffnen" })).toHaveAttribute("rel", /noopener/);
  await visitor.keyboard.press("Escape");
  await expect(question).toBeHidden();
  await expect(external).toBeFocused();
  await expect(visitor).toHaveURL(new RegExp(`/share/${token}$`));
  // A link to a page of the publication opens at once.
  await visitor.getByRole("link", { name: /Unterseite/ }).click();
  await expect(visitor).toHaveURL(new RegExp(`/share/${token}/${other.id}$`));
  await expect(visitor.getByRole("alertdialog")).toHaveCount(0);
  await visitorContext.close();
});
