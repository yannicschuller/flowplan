import { test, expect } from "@playwright/test";

// Folding records in the feed view (#981): each record's arrow folds it to
// its title and properties; "Alle einklappen / Alle ausklappen" above the
// feed folds or opens them all. The state stays after a reload (it is kept
// in the account).
test("feed records collapse one by one and all at once, and stay so", async ({ page }, testInfo) => {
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
    title: `Blog ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  const initial = await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "state", name: "Stand", type: "text" },
    ],
    views: [
      {
        id: "feed",
        name: "Feed",
        type: "feed",
        filters: [],
        sorts: [],
        feed: { content: "full", showAuthor: true, showDate: true, showComments: false },
      },
    ],
  });
  await command({
    action: "rows.import",
    pageId: p.id,
    rows: [
      { title: "Erster", state: "Entwurf" },
      { title: "Zweiter", state: "Fertig" },
    ],
    documents: ["<p>Inhalt eins</p>", "<p>Inhalt zwei</p>"],
  });
  await page.goto(`/#page=${p.id}`);

  const first = page.getByRole("article", { name: "Erster" });
  const second = page.getByRole("article", { name: "Zweiter" });
  await expect(first.getByText("Inhalt eins")).toBeVisible();
  await expect(second.getByText("Inhalt zwei")).toBeVisible();

  // One record: the content goes, title and properties stay.
  const fold = first.getByRole("button", { name: "Erster einklappen" });
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await fold.click();
  await expect(first.getByText("Inhalt eins")).toHaveCount(0);
  await expect(first.getByRole("button", { name: "Erster", exact: true })).toBeVisible();
  await expect(first.getByText("Entwurf")).toBeVisible();
  await expect(first.getByRole("button", { name: "Erster ausklappen" })).toHaveAttribute("aria-expanded", "false");
  await expect(second.getByText("Inhalt zwei")).toBeVisible();

  // All at once, then all open again.
  await page.getByRole("button", { name: "Alle einklappen" }).click();
  await expect(second.getByText("Inhalt zwei")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Alle ausklappen" })).toBeVisible();
  await page.screenshot({ path: `test-results/feed-fold/${testInfo.project.name}-folded.png` });
  await page.getByRole("button", { name: "Alle ausklappen" }).click();
  await expect(first.getByText("Inhalt eins")).toBeVisible();
  await expect(second.getByText("Inhalt zwei")).toBeVisible();

  // Kept in the account: still folded after a reload.
  const saved = page.waitForResponse((r) => r.url().includes("/api/command") && r.request().postData()?.includes("database.feedFolds") === true);
  await second.getByRole("button", { name: "Zweiter einklappen" }).click();
  expect((await saved).ok()).toBe(true);
  const data = await (await page.request.get(`/api/pages/${p.id}`)).json();
  expect(data.feedFolds).toEqual({ feed: { all: false, rows: [expect.any(String)] } });
  await page.reload();
  await expect(page.getByRole("article", { name: "Erster" }).getByText("Inhalt eins")).toBeVisible();
  await expect(page.getByRole("article", { name: "Zweiter" }).getByRole("button", { name: "Zweiter ausklappen" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Zweiter" }).getByText("Inhalt zwei")).toHaveCount(0);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
