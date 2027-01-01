import { test, expect, type Locator } from "@playwright/test";

test("published pages show metadata and can be copied into a workspace", async ({
  page,
  browser,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const title = `Leitfaden ${testInfo.project.name} ${Date.now()}`;
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title,
  });
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${p.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: p.id, generation, update: Buffer.from(htmlState("<blockquote><p>Ein Zitat</p></blockquote>")).toString("base64") });
  await command({ action: "page.publish", pageId: p.id, enabled: true });
  const token = (await (await page.request.get(`/api/pages/${p.id}`)).json())
    .page.public_token;

  // Anonymous visitors are asked to sign in.
  const anonymous = await browser.newContext();
  const guest = await anonymous.newPage();
  await guest.goto(`${origin}/share/${token}`);
  await expect(guest.getByText(/Veröffentlicht am/)).toBeVisible();
  await guest
    .getByRole("button", { name: "In meinen Arbeitsbereich kopieren" })
    .click();
  await expect(
    guest.getByRole("link", { name: "Anmelden, um zu kopieren" }),
  ).toHaveAttribute(
    "href",
    `/api/auth/login?returnTo=${encodeURIComponent(`/share/${token}?copy=1`)}`,
  );
  await anonymous.close();

  await page.goto(`/share/${token}`);
  if (testInfo.project.name === "desktop") {
    // The dates and the button beside them stand on one line.
    const middle = async (of: Locator) => {
      const box = (await of.boundingBox())!;
      return box.y + box.height / 2;
    };
    const copy = page.getByRole("button", { name: "In meinen Arbeitsbereich kopieren" });
    expect(Math.abs((await middle(copy)) - (await middle(page.getByText(/Zuletzt geändert/))))).toBeLessThan(3);
  } else {
    // A page one only reads has no handles beside a quote, and no room for them.
    await expect(page.locator("blockquote", { hasText: "Ein Zitat" })).toHaveCSS("padding-left", "22px");
  }
  // A dialog that can be left again (#2025).
  const copy = page.getByRole("button", { name: "In meinen Arbeitsbereich kopieren" });
  await copy.click();
  const dialog = page.getByRole("dialog", { name: "In meinen Arbeitsbereich kopieren" });
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
  await expect(copy).toBeFocused();
  await copy.click();
  // This spec's space: the suggested private one can be another spec's
  // book, where the copy opens as a book cover without the title's field.
  await page
    .getByRole("combobox", { name: "Bereich", exact: true })
    .selectOption(boot.spaces[0].id);
  await page.screenshot({
    path: `test-results/publication-copy-verification/${testInfo.project.name}-copy.png`,
  });
  // Cancelled while it copies: the request ends, and nobody is taken away (#2081).
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route("**/api/command", async (route) => {
    if (route.request().postDataJSON()?.action !== "publication.copy") return route.fallback();
    await held;
    await route.fulfill({ json: { id: p.id } }).catch(() => {});
  });
  const ended = page.waitForEvent("requestfailed", (request) => request.url().endsWith("/api/command"));
  await page.getByRole("button", { name: "Kopie erstellen" }).click();
  await expect(dialog.getByRole("button", { name: "Wird kopiert …" })).toBeVisible();
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
  await ended;
  answer();
  await page.unroute("**/api/command");
  await expect(page).toHaveURL(new RegExp(`/share/${token}$`));
  await copy.click();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Bereich", exact: true })
    .selectOption(boot.spaces[0].id);
  await page.getByRole("button", { name: "Kopie erstellen" }).click();
  await expect(page).toHaveURL(/#page=/);
  await expect(page.getByRole("textbox", { name: "Seitentitel" })).toHaveValue(
    `${title} (Kopie)`,
  );

  // Owners can switch copying off.
  await command({
    action: "page.publish",
    pageId: p.id,
    enabled: true,
    allowCopy: false,
  });
  await page.goto(`/share/${token}`);
  await expect(page.getByText(/Zuletzt geändert/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "In meinen Arbeitsbereich kopieren" }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
