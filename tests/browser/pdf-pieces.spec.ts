import { test, expect, type Locator, type Page, type Route } from "@playwright/test";
import { largePdf } from "../helpers/large-pdf";

// A large PDF in pieces (lib/pdf-pieces.ts): its first page shows before all
// of the file is there, the rest comes meanwhile or with the page one gets
// to. Without ranges the whole file, as ever; a dropped part is said and comes
// with "Erneut versuchen"; another version is never mixed with the one open.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const FILE = /\/api\/files\/[0-9a-f-]{36}(\?|$)/;
const PAGES = 40;
const PAGE_BYTES = 220_000;
const [OLD, NEW] = [64, 200];

async function setup(page: Page, title: string, display: "compact" | "full") {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const upload = async (fields: Record<string, string>, grey: number) => {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { ...fields, file: { name: "Scan.pdf", mimeType: "application/pdf", buffer: largePdf(PAGES, PAGE_BYTES, grey) } } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind: "document" });
  const { url } = await upload({ pageId: id }, OLD);
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await page.request.get(`/api/pages/${id}`)).json();
  const html = `<div data-pdf="${url}" data-title="Scan.pdf" data-display="${display}" class="pdf-block"><a href="${url}">Scan.pdf</a></div>`;
  await command({ action: "document.sync", workspaceId: boot.workspace.id, pageId: id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return { id, url: url as string, upload, open: () => page.goto(`/#page=${id}`), editor: page.getByLabel("Dokumentinhalt", { exact: true }) };
}
const bytesOf = (range: string) =>
  range
    .replace("bytes=", "")
    .split(",")
    .reduce((sum, part) => sum + Number(part.split("-")[1]) - Number(part.split("-")[0]) + 1, 0);
// The grey in the middle of a page drawn; -1 while it is not.
const greyOf = (canvas: Locator) =>
  canvas.evaluate((el: HTMLCanvasElement) => {
    const [r, , , a] = el.width > 50 && el.style.aspectRatio ? el.getContext("2d")!.getImageData(el.width >> 1, el.height >> 1, 1, 1).data : [0, 0, 0, 0];
    return a ? r : -1;
  });
const shows = (canvas: Locator, grey: number) => expect.poll(async () => Math.abs((await greyOf(canvas)) - grey) < 8, { timeout: 20_000 }).toBe(true);
// The rest of an open file comes in stretches of this size.
const isRest = (route: Route) => bytesOf(route.request().headers().range ?? "bytes=0-0") === 1024 * 1024;

test("the first page shows before the whole file is there, a later one with what it needs", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { open, editor } = await setup(page, "Scan", "compact");
  const asked: string[] = [];
  const waiting: Route[] = [];
  let hold = true;
  await page.route(FILE, (route) => {
    const { range } = route.request().headers();
    asked.push(range ?? "all");
    if (hold && isRest(route)) waiting.push(route);
    else void route.continue();
  });
  await open();
  const preview = editor.locator("canvas.pdf-thumb");
  await shows(preview, OLD);
  // The preview needs a fraction of the file, in a few requests.
  const size = PAGES * PAGE_BYTES;
  const taken = () => asked.filter((range) => range !== "all").reduce((sum, range) => sum + bytesOf(range), 0);
  expect(asked[0]).toBe("all");
  expect(asked.filter((range) => range === "all")).toHaveLength(1);
  expect(taken()).toBeLessThan(size / 8);
  expect(asked.length).toBeLessThan(12);

  // The viewer shows the pages one gets to while the rest is still on its way.
  await editor.getByRole("button", { name: "PDF „Scan.pdf“ öffnen", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Scan.pdf" });
  const pages = viewer.locator("canvas.pdf-page");
  await expect(pages).toHaveCount(PAGES, { timeout: 20_000 });
  await shows(pages.first(), OLD);
  await expect.poll(() => waiting.length).toBeGreaterThan(0);
  await pages.nth(29).scrollIntoViewIfNeeded();
  await shows(pages.nth(29), OLD);
  expect(taken()).toBeLessThan(size / 2);
  // … and it comes.
  hold = false;
  for (const route of waiting) await route.continue();
  await expect.poll(() => asked.filter((range) => range !== "all" && bytesOf(range) === 1024 * 1024).length, { timeout: 30_000 }).toBeGreaterThan(5);
  expect(errors).toEqual([]);
});

test("without ranges the whole file is read", async ({ page }) => {
  const { open, editor } = await setup(page, "Ohne Bereiche", "full");
  const asked: (string | undefined)[] = [];
  await page.route(FILE, async (route) => {
    asked.push(route.request().headers().range);
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers["accept-ranges"];
    await route.fulfill({ response, headers });
  });
  await open();
  await shows(editor.locator("canvas.pdf-inline-canvas"), OLD);
  await expect(editor.locator(".pdf-inline-size")).toHaveText(/^8,4\sMB$/);
  await editor.getByRole("button", { name: "Nächste Seite" }).click();
  await expect(editor.locator(".pdf-inline-count")).toHaveText("2 von 40");
  expect(asked).toEqual([undefined]);
});

test("a part that does not come is said and comes once asked for again", async ({ page }) => {
  test.setTimeout(120_000);
  const { open, editor } = await setup(page, "Abbruch", "full");
  let down = false;
  await page.route(FILE, (route) => (down || isRest(route) ? route.abort("connectionfailed") : route.continue()));
  await open();
  await shows(editor.locator("canvas.pdf-inline-canvas"), OLD);
  await expect(editor.locator(".pdf-inline-size")).toHaveText(/^8,4\sMB$/);
  await editor.getByRole("button", { name: "Im PDF-Viewer öffnen" }).click();
  const viewer = page.getByRole("dialog", { name: "Scan.pdf" });
  const pages = viewer.locator("canvas.pdf-page");
  await shows(pages.first(), OLD);
  down = true;
  await pages.nth(24).scrollIntoViewIfNeeded();
  const said = viewer.getByRole("alert").filter({ hasText: "Ein Teil des PDFs ließ sich nicht laden." });
  await expect(said).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: `test-results/pdf-pieces/missing-${test.info().project.name}.png` });
  down = false;
  await said.getByRole("button", { name: "Erneut versuchen" }).click();
  await shows(pages.nth(24), OLD);
  await expect(said).toHaveCount(0);
});

test("a file replaced while it is open: the pages of the new one, never of both", async ({ page }) => {
  test.setTimeout(120_000);
  const { open, editor, url, upload } = await setup(page, "Ersetzt", "compact");
  const contents = new Set<string>();
  await page.route(FILE, (route) => {
    const content = new URL(route.request().url()).searchParams.get("content");
    if (content) contents.add(content);
    return isRest(route) ? route.abort("connectionfailed") : route.continue();
  });
  // Nobody tells this page of the new version: the file's own answers do.
  await page.route(/\/api\/(live|events|stream)/, (route) => route.abort());
  await open();
  await editor.getByRole("button", { name: "PDF „Scan.pdf“ öffnen", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Scan.pdf" });
  const pages = viewer.locator("canvas.pdf-page");
  await shows(pages.first(), OLD);
  // As large as the one before: only the content is another.
  await upload({ purpose: "version", fileId: url.split("/").pop()! }, NEW);
  await pages.nth(24).scrollIntoViewIfNeeded();
  await shows(pages.nth(24), NEW);
  await pages.first().scrollIntoViewIfNeeded();
  await shows(pages.first(), NEW);
  expect(contents.size).toBe(2);
});
