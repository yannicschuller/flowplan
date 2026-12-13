import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

test.use({ screenshot: "off" });

async function share(owner: APIRequestContext, baseURL: string, kind: "document" | "database" | "whiteboard") {
  const headers = { origin: new URL(baseURL).origin };
  await expect(await owner.post("/api/auth/demo", { headers })).toBeOK();
  const { workspace, spaces } = await (await owner.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await owner.post("/api/command", { headers, data });
    await expect(response).toBeOK();
    return response.json();
  };
  const target = { workspaceId: workspace.id, spaceId: spaces[0].id, title: `Early click ${Date.now()}` };
  const { id: pageId } = await command(kind === "document"
    ? { ...target, action: "page.import", format: "html", content: '<p><a href="https://outside.example/login">Example</a> <span data-spoiler="">Answer</span> <span data-cloze="1">Gap</span></p>' }
    : { ...target, action: "page.create", kind });
  if (kind === "whiteboard") return (await command({ action: "share.create", pageId, role: "editor", name: "Guest" })).token;
  if (kind === "database") {
    await command({
      action: "database.update", pageId, version: 1,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "start", name: "Start", type: "date" },
        { id: "end", name: "End", type: "date" },
      ],
      views: [{ id: "timeline", name: "Timeline", type: "timeline", filters: [], sorts: [], dateField: "start", endDateField: "end" }],
    });
    await command({ action: "row.create", pageId, cells: { title: "Draft", start: "2026-11-02", end: "2026-11-12" } });
  }
  await command({ action: "page.publish", pageId, enabled: true });
  return (await (await owner.get(`/api/pages/${pageId}`)).json()).page.public_token;
}

// Keep the server HTML usable while the client bundle is still in flight.
async function beforeHydration(page: Page, token: string, interact: () => Promise<void>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await gate;
    await route.fallback();
  });
  try {
    await page.goto(`/share/${token}`, { waitUntil: "commit" });
    await interact();
  } finally {
    release();
  }
}

test("the first external link waits for the public link question", async ({ page, request, baseURL }) => {
  const token = await share(request, baseURL!, "document");
  await page.context().route("https://outside.example/**", (route) => route.fulfill({ body: "Left the publication" }));
  const link = page.getByRole("link", { name: "Example" });
  await beforeHydration(page, token, () => link.click());
  await expect(page.getByRole("alertdialog")).toContainText("https://outside.example/login");
  await expect(page).toHaveURL(`/share/${token}`);
  await page.keyboard.press("Escape");
  await expect(link).toBeFocused();
});

test("a reader can reveal hidden text before hydration and cover it afterwards", async ({ page, request, baseURL }) => {
  const token = await share(request, baseURL!, "document");
  const marks = [page.locator("[data-spoiler]"), page.locator("[data-cloze]")];
  await beforeHydration(page, token, async () => {
    for (const mark of marks) {
      await mark.click();
      await expect(mark).toHaveAttribute("data-revealed", "");
    }
  });
  await expect(page.locator(".public-theme-toggle")).toBeEnabled();
  for (const mark of marks) {
    await expect(mark).toHaveAttribute("data-revealed", "");
    await mark.click();
    await expect(mark).not.toHaveAttribute("data-revealed");
  }
});

test("the first published record opens beside the database on wide screens", async ({ page, request, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "Narrow windows follow the link directly.");
  const token = await share(request, baseURL!, "database");
  await beforeHydration(page, token, () => page.getByRole("link", { name: "Draft", exact: true }).click());
  await expect(page.locator(".public-record-body h1")).toHaveText("Draft");
  await expect(page).toHaveURL(`/share/${token}`);
});

test("shared canvas editing is enabled when the editor can handle the click", async ({ page, request, baseURL }) => {
  const token = await share(request, baseURL!, "whiteboard");
  const edit = page.getByRole("button", { name: "Whiteboard bearbeiten" });
  await beforeHydration(page, token, async () => {
    await expect(edit).toBeVisible();
    expect(await edit.isDisabled()).toBe(true);
  });
  await edit.click();
  await expect(page.locator(".wb-canvas")).toBeVisible();
});
