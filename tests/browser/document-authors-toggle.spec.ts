import { test, expect, type Route } from "@playwright/test";

test("authors switched off before their answer stay off", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Autoren ${testInfo.project.name} ${Date.now()}`,
  });
  const asked = [Promise.withResolvers<Route>(), Promise.withResolvers<Route>()];
  let requests = 0;
  await page.route("**/api/document-authors?*", async (route) => {
    asked[requests++]?.resolve(route);
  });
  await page.goto(`/#page=${p.id}`);
  const content = page.getByLabel("Dokumentinhalt", { exact: true });
  await content.click();
  await page.keyboard.type("Von mir geschrieben");
  const toggle = () => page.evaluate((id) => window.dispatchEvent(new CustomEvent("flowplan:authors", { detail: id })), p.id);

  await toggle();
  const late = await asked[0].promise;
  await toggle();
  const answered = page.waitForResponse((response) => response.url().includes("/api/document-authors?"));
  await late.fulfill({ json: { people: [{ id: boot.user.id, name: "Ich" }], clients: {} } });
  await (await answered).finished();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(content.locator(".author-mark")).toHaveCount(0);

  await toggle();
  await (await asked[1].promise).fulfill({ json: { people: [{ id: boot.user.id, name: "Ich" }], clients: {} } });
  await expect(content.locator(".author-mark").first()).toHaveAttribute("title", "Ich");
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
