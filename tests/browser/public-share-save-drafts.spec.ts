import { z } from "zod";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";

test.use({ screenshot: "off", locale: "en-GB", extraHTTPHeaders: { "Accept-Language": "en-GB" } });

// Keep the owner session in the request fixture. The guest uses the project's
// browser context, including the mobile viewport and touch settings.
async function createShare(owner: APIRequestContext, origin: string, kind: "document" | "database") {
  const headers = { origin };
  await expect(await owner.post("/api/auth/demo", { headers })).toBeOK();
  const { workspace, spaces } = await (await owner.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await owner.post("/api/command", { headers, data });
    await expect(response).toBeOK();
    return response.json();
  };
  const title = `Guest draft ${Date.now()}`;
  const { id: pageId } = await command({
    action: "page.create", workspaceId: workspace.id, spaceId: spaces[0].id, title, kind,
  });
  if (kind === "database") {
    const { database } = await (await owner.get(`/api/pages/${pageId}`)).json();
    await command({
      action: "database.update",
      pageId,
      version: database.version,
      fields: [{ id: "title", name: "Name", type: "text" }],
      views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [] }],
    });
  }
  const createLink = async (name: string) => {
    const { token } = await command({ action: "share.create", pageId, role: "editor", name });
    return z.string().parse(token);
  };
  return { title, token: await createLink("Draft test"), createLink };
}

function waitForSave(guest: Page, token: string, action: "live" | "save") {
  return guest.waitForResponse((response) => {
    const request = response.request();
    if (new URL(response.url()).pathname !== `/api/share/${token}` || request.method() !== "POST") return false;
    const body = request.postDataJSON();
    return body.action === action && (action !== "live" || !!body.update);
  });
}

const draftKey = "flowplan-share-save";
type SaveMarker = { scope: string; id: string };
type SaveWindow = Window & { pendingSave?: { marker: SaveMarker; draft: string | null } };

async function expectConsumed(guest: Page) {
  expect(await guest.evaluate((key) => ({
    draft: sessionStorage.getItem(key),
    marker: history.state?.shareSaved,
  }), draftKey)).toEqual({ draft: null, marker: undefined });
}

async function saveAndReload(guest: Page, expected: Record<string, string>) {
  // Observe the new document before hydration consumes the one-use draft.
  await guest.addInitScript((key) => {
    const w: SaveWindow = window;
    w.pendingSave = {
      marker: history.state?.shareSaved,
      draft: sessionStorage.getItem(key),
    };
  }, draftKey);
  await guest.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(guest.getByRole("status")).toHaveText("Changes saved");
  const { navigation, pending } = await guest.evaluate(() => {
    const w: SaveWindow = window;
    if (!w.pendingSave) throw new Error("Missing pending save snapshot");
    return {
      navigation: performance.getEntriesByType("navigation").find((entry) => entry instanceof PerformanceNavigationTiming)?.type,
      pending: w.pendingSave,
    };
  });
  expect(navigation).toBe("reload");
  expect(pending.marker).toMatchObject({ scope: expect.any(String), id: expect.any(String) });
  expect(pending.draft && JSON.parse(pending.draft)).toMatchObject({ ...expected, id: pending.marker.id });
  await expectConsumed(guest);
  return pending.marker;
}

async function reloadWithDraft(guest: Page, marker: SaveMarker, id: string) {
  await guest.evaluate(({ key, marker, id }) => {
    history.replaceState({ ...history.state, shareSaved: marker }, "");
    sessionStorage.setItem(key, JSON.stringify({ id, name: "Private name", body: "Private comment" }));
  }, { key: draftKey, marker, id });
  await guest.reload();
  await expect(guest.getByRole("button", { name: "Edit content", exact: true })).toBeEnabled();
  await expectConsumed(guest);
  await expect(guest.getByLabel("Your name", { exact: true })).toHaveValue("");
  await expect(guest.getByLabel("Comment", { exact: true })).toHaveValue("");
}

test("public editor keeps an unsent guest name and comment after saving page content", async ({ page: guest, request, baseURL }) => {
  const { token, createLink } = await createShare(request, new URL(baseURL!).origin, "document");
  await guest.goto(`/share/${token}`);

  const name = guest.getByLabel("Your name", { exact: true });
  const comment = guest.getByLabel("Comment", { exact: true });
  await expect(name).toBeVisible();
  await name.fill("Draft guest name");
  await comment.fill("Draft comment stays after page save");

  await guest.getByRole("button", { name: "Edit content", exact: true }).click();
  const editor = guest.locator(".shared-rich-editor [contenteditable='true']");
  await expect(editor).toBeVisible({ timeout: 15_000 });
  await editor.click();
  // Live editing can send the update before the guest clicks Save.
  const saved = waitForSave(guest, token, "live");
  await guest.keyboard.insertText("Saved page edit");
  await expect(editor).toContainText("Saved page edit");
  const marker = await saveAndReload(guest, { name: "Draft guest name", body: "Draft comment stays after page save" });
  expect((await saved).ok()).toBe(true);
  await expect(guest.getByText("Saved page edit", { exact: true })).toBeVisible();
  await expect.soft(name).toHaveValue("Draft guest name");
  await expect.soft(comment).toHaveValue("Draft comment stays after page save");

  // Clear the DOM values so browser form restoration cannot replay the old text.
  await name.clear();
  await comment.clear();
  await guest.reload();
  await expect(guest.getByRole("button", { name: "Edit content", exact: true })).toBeEnabled();
  await expect(guest.getByRole("status")).toHaveCount(0);
  await expect(name).toHaveValue("");
  await expect(comment).toHaveValue("");
  await expectConsumed(guest);

  await test.step("the same link rejects a different draft id", async () => {
    await reloadWithDraft(guest, marker, crypto.randomUUID());
    await expect(guest.getByRole("status")).toHaveText("Changes saved");
  });
  await test.step("another link to the same page rejects even a matching draft id", async () => {
    const otherToken = await createLink("Other guest");
    expect(otherToken).not.toBe(token);
    await guest.goto(`/share/${otherToken}`);
    await expect(guest.getByRole("button", { name: "Edit content", exact: true })).toBeEnabled();
    await reloadWithDraft(guest, marker, marker.id);
    await expect(guest.getByRole("status")).toHaveCount(0);
  });
});

test("public editor keeps an unsent new record title after saving database page content", async ({ page: guest, request, baseURL }) => {
  const { title, token } = await createShare(request, new URL(baseURL!).origin, "database");
  await guest.goto(`/share/${token}`);
  const recordTitle = guest.locator(".shared-new-record input");
  await expect(recordTitle).toBeVisible();
  await recordTitle.fill("Unsubmitted record title");

  await guest.getByRole("button", { name: "Edit title", exact: true }).click();
  const titleInput = guest.getByLabel("Page title", { exact: true });
  await expect(titleInput).toBeVisible();
  await titleInput.fill(`${title} updated`);
  const saved = waitForSave(guest, token, "save");
  await saveAndReload(guest, { newTitle: "Unsubmitted record title" });
  expect((await saved).ok()).toBe(true);
  await expect(guest.getByRole("heading", { name: `${title} updated`, exact: true })).toBeVisible();
  await expect(recordTitle).toHaveValue("Unsubmitted record title");
  await recordTitle.clear();
  await guest.reload();
  await expect(guest.getByRole("button", { name: "Edit title", exact: true })).toBeEnabled();
  await expect(guest.getByRole("status")).toHaveCount(0);
  await expect(recordTitle).toHaveValue("");
  await expectConsumed(guest);
});
