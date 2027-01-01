import { test, expect, type Locator } from "@playwright/test";
import { pageErrors } from "./engines";

// The formatting bars of the smaller editors work as the document's one:
// one Tab stop, the arrow keys move between the buttons
// (components/toolbar-keys.ts).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function movesWithArrows(bar: Locator) {
  await expect(bar).toBeVisible();
  await expect(bar.locator("button[tabindex='0']")).toHaveCount(1);
  const bold = bar.getByRole("button", { name: /Fett$/ });
  await bold.focus();
  await bold.press("ArrowRight");
  await expect(bar.getByRole("button", { name: /Kursiv$/ })).toBeFocused();
  await bar.page().keyboard.press("ArrowLeft");
  await expect(bold).toBeFocused();
  await bar.page().keyboard.press("End");
  await expect(bold).not.toBeFocused();
  await expect(bar.locator("button:focus")).toHaveCount(1);
  await expect(bar.locator("button[tabindex='0']")).toHaveCount(1);
}

test("the bars of a form's long text and of a shared page's editor are one Tab stop with arrow keys", async ({ page, browser }, info) => {
  const errors = pageErrors(page);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = (kind: string) =>
    command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Toolbar keys ${kind} ${info.project.name} ${Date.now()}`, kind });
  const db = await create("database");
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const initial = await read();
  await command({
    action: "database.update",
    pageId: db.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Betreff", type: "text" },
      { id: "desc", name: "Beschreibung", type: "text" },
    ],
    views: initial.database.views,
  });
  await command({ action: "form.update", pageId: db.id, enabled: true, internal: false, anonymous: true, config: { questionStyles: { desc: "long" }, richText: { desc: "document" } } });
  const link = await command({ action: "share.create", pageId: db.id, role: "editor", name: "Keys" });
  const visitor = await browser.newContext({ viewport: page.viewportSize()!, isMobile: info.project.name === "mobile" });
  try {
    const guest = await visitor.newPage();
    pageErrors(guest, errors);
    await guest.goto(`${origin}/forms/${(await read()).form.token}`);
    await movesWithArrows(guest.getByRole("toolbar", { name: "Beschreibung: Formatieren", exact: true }));
    await guest.goto(`${origin}/share/${link.token}`);
    await guest.getByLabel("Name des neuen Eintrags").fill("Keys");
    await guest.getByRole("button", { name: "Eintrag erstellen" }).click();
    await guest.getByRole("button", { name: "Inhalt bearbeiten", exact: true }).click();
    await movesWithArrows(guest.getByRole("toolbar", { name: "Textformatierung", exact: true }));
  } finally {
    await visitor.close();
    await command({ action: "page.delete", pageId: db.id });
  }
  expect(errors).toEqual([]);
});
