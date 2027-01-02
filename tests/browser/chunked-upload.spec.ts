import { test, expect, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { ZipFile } from "yazl";

// Uploads in parts (#862, lib/chunked-upload.ts, lib/chunked-upload-client.ts):
// behind a proxy's body limit (Cloudflare: 100 MB) the web app sends files
// above 64 MB in parts of 50 MB. Here both are made small through the
// client's test hook – parts of 1 MB for files above 1 MB – so the files
// stay a few MB: a page attachment, a Markdown ZIP import, and a part that
// fails once and is sent again.

const MB = 1024 * 1024;
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function smallParts(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __flowplanChunkedUpload: unknown }).__flowplanChunkedUpload = { threshold: 1024 * 1024, partSize: 1024 * 1024 };
  });
}
// The requests of the upload protocol, as "METHOD path?offset".
function protocol(page: Page) {
  const seen: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/uploads") || url.pathname === "/api/upload" || url.pathname === "/api/import/zip")
      seen.push(`${request.method()} ${url.pathname.replace(/[0-9a-f-]{36}/, "ID")}${url.searchParams.has("offset") ? `?${url.searchParams.get("offset")}` : ""}`);
  });
  return seen;
}

async function openDocument(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" },
  });
  const created = await response.json();
  await page.goto(`/#page=${created.id}`);
  const text = page.locator(".page-content .ProseMirror").first();
  await expect(text).toBeVisible({ timeout: 20_000 });
  return { id: created.id as string, text };
}

async function drop(page: Page, file: { name: string; type: string; data: Buffer }) {
  await page
    .locator(".page-content .ProseMirror")
    .first()
    .evaluate((el, f) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
      const box = el.getBoundingClientRect();
      const at = { clientX: box.left + 20, clientY: box.bottom - 10, bubbles: true, cancelable: true, dataTransfer: data };
      el.dispatchEvent(new DragEvent("dragover", at));
      el.dispatchEvent(new DragEvent("drop", at));
    }, { ...file, data: file.data.toString("base64") });
}

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

test("a page attachment above the threshold goes up in parts and arrives whole", async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await smallParts(page);
  const seen = protocol(page);
  const { text } = await openDocument(page, `Teile ${info.project.name} ${Date.now()}`);
  await text.click();
  const data = randomBytes(2 * MB + 4321);
  await drop(page, { name: "messreihe.bin", type: "application/octet-stream", data });
  const link = text.getByRole("link", { name: "messreihe.bin" });
  await expect(link).toBeVisible({ timeout: 30_000 });
  expect(seen).toEqual(["POST /api/uploads", "PUT /api/uploads/ID?0", `PUT /api/uploads/ID?${MB}`, `PUT /api/uploads/ID?${2 * MB}`, "POST /api/uploads/ID/complete"]);
  const href = (await link.getAttribute("href"))!;
  const stored = await page.request.get(href);
  expect(stored.status()).toBe(200);
  expect(sha(await stored.body())).toBe(sha(data));
  // A small file keeps the single request.
  seen.length = 0;
  await drop(page, { name: "klein.txt", type: "text/plain", data: Buffer.from("klein") });
  await expect(text.getByRole("link", { name: "klein.txt" })).toBeVisible({ timeout: 20_000 });
  expect(seen).toEqual(["POST /api/upload"]);
  // Above the person's limit: refused at the start, nothing sent.
  const refused = await page.request.post("/api/uploads", { headers: { origin }, data: { purpose: "upload", name: "riesig.bin", size: 20 * 1024 * MB, fields: { pageId: (await page.evaluate(() => location.hash)).replace("#page=", "") } } });
  expect(refused.status()).toBe(413);
  expect(((await refused.json()) as { error: string }).error).toMatch(/Du kannst Dateien bis \d+ MB hochladen/);
  expect(errors).toEqual([]);
});

test("a part that fails is sent again and the upload completes", async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await smallParts(page);
  const seen = protocol(page);
  let failed = 0;
  // The second part's first try loses its connection.
  await page.route((url) => url.pathname.startsWith("/api/uploads/") && url.searchParams.get("offset") === String(MB), async (route) => {
    if (route.request().method() === "PUT" && !failed++) return await route.abort("connectionreset");
    await route.continue();
  });
  const { text } = await openDocument(page, `Wieder ${info.project.name} ${Date.now()}`);
  await text.click();
  const data = randomBytes(2 * MB + 99);
  await drop(page, { name: "wieder.bin", type: "application/octet-stream", data });
  const link = text.getByRole("link", { name: "wieder.bin" });
  await expect(link).toBeVisible({ timeout: 30_000 });
  expect(failed).toBe(2);
  // Retried after asking the server where it is.
  expect(seen).toEqual([
    "POST /api/uploads",
    "PUT /api/uploads/ID?0",
    `PUT /api/uploads/ID?${MB}`,
    "GET /api/uploads/ID",
    `PUT /api/uploads/ID?${MB}`,
    `PUT /api/uploads/ID?${2 * MB}`,
    "POST /api/uploads/ID/complete",
  ]);
  const stored = await page.request.get((await link.getAttribute("href"))!);
  expect(sha(await stored.body())).toBe(sha(data));
  expect(errors).toEqual([]);
});

function writeZip(entries: Map<string, Buffer>) {
  const zip = new ZipFile();
  // Stored, so the random attachment keeps the ZIP above the threshold.
  for (const [name, data] of entries) zip.addBuffer(data, name, { compress: false });
  zip.end();
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
}

test("a Markdown ZIP above the threshold is imported after going up in parts", async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await smallParts(page);
  const seen = protocol(page);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const tag = `${info.project.name}${Date.now()}`;
  const archive = await writeZip(
    new Map([
      [`Notizen ${tag}/Start ${tag}.md`, Buffer.from(`# Start\n\nText ${tag} mit [Anhang](daten.bin)\n`)],
      [`Notizen ${tag}/daten.bin`, randomBytes(MB + 500_000)],
    ]),
  );
  expect(archive.length).toBeGreaterThan(MB);
  await page.goto("/#settings/data");
  await page.getByRole("button", { name: "Importieren …", exact: true }).click();
  const wizard = page.getByRole("dialog", { name: "Importieren" });
  await wizard.getByLabel("Datei für den Import").setInputFiles({ name: "notizen.zip", mimeType: "application/zip", buffer: archive });
  await wizard.getByRole("button", { name: "Jetzt importieren" }).click();
  await expect(wizard.getByText("Import abgeschlossen")).toBeVisible({ timeout: 30_000 });
  expect(seen).toEqual(["POST /api/uploads", "PUT /api/uploads/ID?0", `PUT /api/uploads/ID?${MB}`, "POST /api/uploads/ID/complete", "POST /api/import/zip"]);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const pages = boot.pages.filter((p: { title: string }) => p.title.includes(tag));
  expect(pages.map((p: { title: string }) => p.title)).toContain(`Start ${tag}`);
  for (const p of pages) await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", pageId: p.id } });
  expect(errors).toEqual([]);
});

test("an upload whose last answer is lost still arrives, once", async ({ page }, info) => {
  test.setTimeout(90_000);
  await smallParts(page);
  let lost = 0;
  // The server takes the file, its answer never comes back.
  await page.route(/\/api\/uploads\/[^/]+\/complete$/, async (route) => {
    if (lost++) return await route.continue();
    await route.fetch();
    await route.abort("connectionreset");
  });
  const { text } = await openDocument(page, `Abschluss ${info.project.name} ${Date.now()}`);
  await text.click();
  const data = randomBytes(2 * MB + 7);
  await drop(page, { name: "abschluss.bin", type: "application/octet-stream", data });
  const link = text.getByRole("link", { name: "abschluss.bin" });
  await expect(link).toHaveCount(1, { timeout: 30_000 });
  expect(lost).toBe(2);
  const stored = await page.request.get((await link.getAttribute("href"))!);
  expect(sha(await stored.body())).toBe(sha(data));
});

test("the bar moves while a part is on its way", async ({ page }, info) => {
  test.setTimeout(90_000);
  // One part for the whole file.
  await page.addInitScript(() => {
    (window as unknown as { __flowplanChunkedUpload: unknown }).__flowplanChunkedUpload = { threshold: 1024 * 1024 };
  });
  const seen = protocol(page);
  const { text } = await openDocument(page, `Balken ${info.project.name} ${Date.now()}`);
  await text.click();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 384 * 1024 });
  await drop(page, { name: "balken.bin", type: "application/octet-stream", data: randomBytes(3 * MB) });
  const bar = text.getByRole("progressbar", { name: "Hochladen von „balken.bin“" });
  await expect.poll(async () => Number(await bar.getAttribute("aria-valuenow")), { timeout: 15_000, intervals: [100] }).toBeGreaterThan(0);
  expect(Number(await bar.getAttribute("aria-valuenow"))).toBeLessThan(100);
  await expect(text.getByRole("link", { name: "balken.bin" })).toBeVisible({ timeout: 30_000 });
  expect(seen).toEqual(["POST /api/uploads", "PUT /api/uploads/ID?0", "POST /api/uploads/ID/complete"]);
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
});
