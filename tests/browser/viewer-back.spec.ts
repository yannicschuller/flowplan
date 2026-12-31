import { test, expect, type Page } from "@playwright/test";
import { samplePdf } from "../helpers/pdf";

// Back closes the preview of a file and leaves the page behind it where it
// was (#1639); closed by its button it leaves no step in the history. For a
// PDF and for an image (two viewers, components/use-viewer-entry.ts).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id as string;
  const before = await create(`Davor ${Date.now()}`);
  const target = await create(`Dateien ${Date.now()}`);
  await page.goto("about:blank");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1600;
    canvas.height = 600;
    canvas.getContext("2d")!.fillRect(0, 0, 1600, 600);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const upload = async (name: string, mimeType: string, buffer: Buffer) => {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: target, file: { name, mimeType, buffer } } });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).url as string;
  };
  const pdf = await upload("Angebot.pdf", "application/pdf", samplePdf(["Seite eins"]));
  const image = await upload("foto.png", "image/png", Buffer.from(png, "base64"));
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${target}`)).json()).generation;
  const html = `<p>Dateien:</p><div data-pdf="${pdf}" data-title="Angebot.pdf" class="pdf-block"><a href="${pdf}">Angebot.pdf</a></div><img src="${image}" alt="foto.png"><p>Ende.</p>`;
  await command({ action: "document.sync", pageId: target, generation, update: Buffer.from(htmlState(html)).toString("base64") });

  await page.goto(`/#page=${before}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 30_000 });
  // The workspace counts its renders in the specs' build from hydration on
  // (components/workspace-app.tsx); before that it hears no hash change.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 })
    .toBeGreaterThan(0);
  await page.evaluate((id) => (location.hash = `#page=${id}`), target);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.locator('img[alt="foto.png"]')).toBeVisible({ timeout: 30_000 });
  return { before, target, editor };
}
const hash = (page: Page) => page.evaluate(() => location.hash);
// The viewer's step is there or gone (history.state, lib/related-record.ts).
const onStep = (page: Page) => page.evaluate(() => !!(history.state as Record<string, unknown> | null)?.flowplanRelated);

for (const kind of ["PDF", "image"] as const)
  test(`Back closes the preview of a file: ${kind}`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const { before, target, editor } = await setup(page);
    const viewer = page.getByRole("dialog", { name: kind === "PDF" ? "Angebot.pdf" : "foto.png", exact: true });
    const open = async () => {
      const card = editor.getByRole("button", { name: "PDF „Angebot.pdf“ öffnen" });
      if (kind === "PDF") await card.click();
      else {
        // Loaded and the file's card above it drawn: until then the picture
        // moves, and its toolbar away from under the pointer.
        const picture = editor.locator('img[alt="foto.png"]');
        await expect(card).toBeVisible();
        await expect.poll(() => picture.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(1600);
        if (info.project.name === "mobile") await picture.tap();
        else await picture.hover();
        await page.getByRole("toolbar", { name: "Bild", exact: true }).getByRole("button", { name: "Bild vergrößern" }).click();
      }
      await expect(viewer).toBeVisible();
      await expect.poll(() => onStep(page)).toBe(true);
    };

    // Back: the viewer goes, the page stays.
    await open();
    await page.goBack();
    await expect(viewer).toHaveCount(0);
    expect(await hash(page)).toBe(`#page=${target}`);
    await expect(editor).toContainText("Ende.");

    // Closed by its button: the next Back goes to the page before.
    await open();
    await viewer.getByRole("button", { name: "Schließen", exact: true }).click();
    await expect(viewer).toHaveCount(0);
    await expect.poll(() => onStep(page)).toBe(false);
    expect(await hash(page)).toBe(`#page=${target}`);
    await page.goBack();
    await expect.poll(() => hash(page)).toBe(`#page=${before}`);
    expect(errors).toEqual([]);
  });

// The apps' back (lib/app-back.ts), which the page offers only with the
// app's bridge there (flowplan-app's src/bridge-script.ts).
test("in the apps back closes the preview of a file", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    (window as unknown as { FlowplanApp: unknown }).FlowplanApp = { platform: "android", version: "1.0.0", refresh: () => {}, haptic: () => {}, backState: () => {} };
  });
  const { target, editor } = await setup(page);
  const viewer = page.getByRole("dialog", { name: "Angebot.pdf", exact: true });
  await editor.getByRole("button", { name: "PDF „Angebot.pdf“ öffnen" }).click();
  await expect(viewer).toBeVisible();
  await expect.poll(() => onStep(page)).toBe(true);
  await page.evaluate(() => (window as unknown as { FlowplanNavigation: { back: () => boolean } }).FlowplanNavigation.back());
  await expect(viewer).toHaveCount(0);
  await expect.poll(() => onStep(page)).toBe(false);
  expect(await hash(page)).toBe(`#page=${target}`);
});
