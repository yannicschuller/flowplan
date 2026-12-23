import { test, expect, type Page } from "@playwright/test";

// What an open tab asks for, and when: the trash follows changes made
// elsewhere (#1571), the account settings leave the watch endpoints alone
// in a browser (#1580), and a page the tab's list does not have yet still
// knows its workspace (#1582).
const origin = () => process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function start(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin: origin() } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin: origin() }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string): Promise<string> =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id;
  return { boot, command, create };
}

test("the open trash shows pages deleted and restored elsewhere (#1571)", async ({ page }, info) => {
  const { command, create } = await start(page);
  const tag = `${info.project.name} ${Date.now()}`;
  const first = await create(`Weg eins ${tag}`),
    second = await create(`Weg zwei ${tag}`);
  await page.goto("/#trash");
  await expect(page.getByRole("heading", { name: "Papierkorb", level: 1 })).toBeVisible({ timeout: 30_000 });
  const row = (id: string) => page.locator(`.trash-row[data-page-id="${id}"]`);
  await page.waitForTimeout(1500); // The live channel opens.
  // Right after each other: the workspace's own refresh would wait up to ten seconds.
  await command({ action: "page.delete", pageId: first });
  await expect(row(first)).toBeVisible({ timeout: 6000 });
  await command({ action: "page.delete", pageId: second });
  await expect(row(second)).toBeVisible({ timeout: 6000 });
  await command({ action: "page.restore", pageId: first });
  await expect(row(first)).toHaveCount(0, { timeout: 6000 });
  await command({ action: "page.purge", pageId: second });
  await command({ action: "page.delete", pageId: first });
});

test("the account settings ask for watches in the iPhone app only (#1580)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One run covers the shared code path.");
  await start(page);
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/api/watch/") && asked.push(new URL(r.url()).pathname));
  await page.goto("/#settings/account");
  await expect(page.locator(".my-sessions").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1000);
  expect(asked).toEqual([]);
});

test("a citation on a page just created elsewhere: the dialog opens without an error (#1582)", async ({ page }, info) => {
  const { boot, create } = await start(page);
  await page.goto("/");
  // Hydrated: a change of only the hash before that is undone by Next.js
  // (as in file-pages.spec.ts and instance-modules.spec.ts).
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? -1), { timeout: 30_000 })
    .toBeGreaterThan(0);
  // The tab's page list stays as it was, the page is new elsewhere: a reload
  // of the list gets no answer. An old list would close the open page.
  await page.route("**/api/bootstrap*", () => {});
  const id = await create(`Zitat neu ${info.project.name} ${Date.now()}`);
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/api/citations") && asked.push(new URL(r.url()).searchParams.get("workspace") || ""));
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("/literaturzitat");
  await expect(page.locator(".slash-menu [role=option]").first()).toContainText("Literaturzitat");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect.poll(() => asked).toEqual([boot.workspace.id]);
  await expect(page.getByText("Ungültige Eingabe.")).toHaveCount(0);
});

test("/Zitat and Enter inserts a quote (#1587)", async ({ page }, info) => {
  const { create } = await start(page);
  const id = await create(`Zitat ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("/Zitat");
  await expect(page.locator(".slash-menu [role=option]").first()).toContainText("Zitat");
  await page.keyboard.press("Enter");
  await expect(editor.locator("blockquote")).toHaveCount(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
