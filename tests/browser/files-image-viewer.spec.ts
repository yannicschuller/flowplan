import { z } from "zod";
import { test, expect } from "@playwright/test";

// An image in a Files property (#928, modules/databases/ui/file-image-viewer.tsx):
// clicked in the record (here a table's record over the view, "side"), it
// opens the in-app viewer – no tab, no navigation (in the desktop app the
// bare image used to replace the window). Escape, a click beside the image
// and the close button close the viewer; the record stays open and the
// address stays the same.

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
  "base64",
);

test("an image of a Files property opens in the viewer, which Escape and a click beside it close", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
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
    title: `Bilder ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  const initial = await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "media", name: "Anhänge", type: "files" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], recordOpen: "side", sidePanel: "over" }],
  });
  const uploaded = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: { pageId: p.id, file: { name: "foto.png", mimeType: "image/png", buffer: png } },
  });
  expect(uploaded.ok(), await uploaded.text()).toBe(true);
  const file = z.looseObject({ url: z.string() }).parse(await uploaded.json());
  const row = await command({ action: "row.create", pageId: p.id, cells: { title: "Angebot", media: [file.url] } });

  await page.goto(`/#page=${p.id}&row=${row.id}`);
  const link = page.getByRole("link", { name: "foto.png", exact: true });
  await expect(link).toBeVisible({ timeout: 30_000 });
  const address = page.url();
  const viewer = page.getByRole("dialog", { name: "foto.png", exact: true });
  const opened: string[] = [];
  page.context().on("page", (p) => opened.push(p.url()));

  // Escape closes the viewer, not the record.
  await link.click();
  await expect(viewer).toBeVisible();
  await expect(viewer.locator("img")).toHaveAttribute("src", file.url);
  await expect(viewer.getByRole("button", { name: "Schließen", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(link).toBeVisible();
  expect(page.url()).toBe(address);

  // A click beside the image closes it as well (the record stays).
  await link.click();
  await expect(viewer).toBeVisible();
  // Beside the picture on its stage: on phones the dimmed margin around the
  // viewer (modules/editor-kit/ui/expand-viewer.tsx, #1046) is only 6 px, and the
  // viewer's top left corner is its title bar.
  await viewer.locator(".expand-viewer-stage").click({ position: { x: 8, y: 8 } });
  await expect(viewer).toHaveCount(0);
  await expect(link).toBeVisible();

  // A click on the image keeps it; Escape after that still closes it.
  await link.click();
  await viewer.locator("img").click();
  await expect(viewer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(link).toBeVisible();

  // And the close button.
  await link.click();
  await viewer.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(viewer).toHaveCount(0);
  await expect(link).toBeVisible();

  expect(page.url()).toBe(address);
  expect(opened, "no tab or window opened").toEqual([]);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
