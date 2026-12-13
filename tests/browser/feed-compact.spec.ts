import { test, expect } from "@playwright/test";

// The feed view's compact content (#939): the record's document rendered
// read-only and cut to a fixed height – a YAML snippet stays a code block
// with its lines and copy button, a long record fades out with "Show full
// content", which expands it inline.
test("compact feed records render their document cut to a fixed height", async ({ page }, testInfo) => {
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
    title: `Snippets ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  const initial = await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: initial.database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [
      {
        id: "feed",
        name: "Feed",
        type: "feed",
        filters: [],
        sorts: [],
        feed: { content: "compact", showAuthor: true, showDate: true, showComments: false },
      },
    ],
  });
  const yaml = "services:\n  web:\n    image: flowplan\n    ports:\n      - 3000";
  const long = Array.from({ length: 40 }, (_, i) => `<p>Absatz ${i + 1}</p>`).join("");
  await command({
    action: "rows.import",
    pageId: p.id,
    rows: [{ title: "Compose" }, { title: "Lang" }],
    documents: [`<pre><code class="language-yaml">${yaml}</code></pre>`, long],
  });
  await page.goto(`/#page=${p.id}`);

  // The YAML snippet: a code block with its line breaks, not one long line.
  const snippet = page.getByRole("article", { name: "Compose" });
  await expect(snippet).toBeVisible();
  const code = snippet.locator(".feed-compact pre code");
  await expect(code).toBeVisible();
  await expect(code).toContainText("image: flowplan");
  expect((await code.innerText()).split("\n").filter((line) => line.trim()).length).toBeGreaterThanOrEqual(5);
  await expect(snippet.locator(".feed-excerpt")).toHaveCount(0);
  await expect(snippet.getByRole("button", { name: "Kopieren" })).toBeVisible();
  // It fits: no fade, no button.
  await expect(snippet.locator(".feed-compact")).not.toHaveClass(/clipped/);
  await expect(snippet.getByRole("button", { name: "Vollständigen Inhalt anzeigen" })).toHaveCount(0);

  // The long record: cut and faded; "Show full content" expands it inline.
  const record = page.getByRole("article", { name: "Lang" });
  await record.scrollIntoViewIfNeeded();
  const box = record.locator(".feed-compact");
  await expect(box.getByText("Absatz 1", { exact: true })).toBeVisible();
  await expect(box).toHaveClass(/clipped/);
  expect((await box.boundingBox())!.height).toBeLessThanOrEqual(241);
  const expand = record.getByRole("button", { name: "Vollständigen Inhalt anzeigen" });
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expand.click();
  await expect(box).toHaveClass(/expanded/);
  await expect(box).not.toHaveClass(/clipped/);
  expect((await box.boundingBox())!.height).toBeGreaterThan(400);
  const last = box.getByText("Absatz 40", { exact: true });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  const collapse = record.getByRole("button", { name: "Inhaltsvorschau anzeigen" });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await collapse.click();
  await expect(box).toHaveClass(/clipped/);
  await page.screenshot({ path: `test-results/feed-compact-verification/${testInfo.project.name}.png` });
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
