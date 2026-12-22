import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { JsonMembers } from "../../modules/shared/json-value";
import { gate } from "./frame-signals";

// Opening a document (perf/document-open): the page's data is loaded once –
// the live channel's "ready" brings what the editor lacks instead of a
// second full load (modules/document-model/document-catch-up.ts) – a change saved by someone
// else while the page opens still arrives, the pictures are lazy and
// unchanged files answer 304 (modules/files/file-response.ts).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const landscape = readFileSync(join(process.cwd(), "tests/fixtures/images/landscape.jpg"));

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: JsonMembers) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { boot, command };
}
async function withText(page: Page, command: Awaited<ReturnType<typeof setup>>["command"], pageId: string, html: string) {
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${pageId}`)).json()).generation;
  await command({ action: "document.sync", pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
}
const pageLoads = (page: Page, id: string) => {
  const loads: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "GET" && url.pathname === `/api/pages/${id}`) loads.push(url.search);
  });
  return loads;
};

test("a document is loaded once when it opens, and the live channel catches it up", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The open flow is the same on phones.");
  const { boot, command } = await setup(page);
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Einmal ${info.project.name}` });
  await withText(page, command, doc.id, "<p>Erster Stand</p>");
  const loads = pageLoads(page, doc.id);
  // The channel opens a moment after the page's data: a change saved in
  // between (another window) must still arrive – it comes with "ready".
  const asked = gate(),
    channel = gate();
  await page.route("**/api/documents/live?**", async (route) => {
    asked.release();
    await channel.held;
    await route.continue();
  });
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toContainText("Erster Stand");
  await asked.held;
  // From here the page's own reloads are refused: what the other window
  // saves can only come through the live channel.
  await page.route(`**/api/pages/${doc.id}?**`, (route) => route.abort());
  // Someone else adds a paragraph meanwhile (the API, not this tab).
  const state = z.object({ state: z.string(), generation: z.string() }).parse(await (await page.request.get(`/api/pages/${doc.id}`)).json());
  const Y = await import("yjs");
  const remote = new Y.Doc();
  Y.applyUpdate(remote, new Uint8Array(Buffer.from(state.state, "base64")));
  const before = Y.encodeStateVector(remote);
  const paragraph = new Y.XmlElement("paragraph");
  paragraph.insert(0, [new Y.XmlText("Dazwischen gespeichert")]);
  remote.getXmlFragment("default").insert(remote.getXmlFragment("default").length, [paragraph]);
  const saved = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "document.sync", pageId: doc.id, generation: state.generation, update: Buffer.from(Y.encodeStateAsUpdate(remote, before)).toString("base64"), client: crypto.randomUUID() },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  channel.release();
  await page.unroute("**/api/documents/live?**");
  await expect(editor).toContainText("Dazwischen gespeichert", { timeout: 5000 });
  await expect(page.getByText("Gespeichert", { exact: true })).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(1500);
  // Only the opening's own load (with ?rows=window); no full check of the
  // page after the channel opened (the editor's is /api/pages/<id> alone).
  expect(loads.filter((search) => !search.includes("rows=window")), loads.join(" | ")).toEqual([]);
});

test("pictures load lazily, and an unchanged picture answers 304", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  const { boot, command } = await setup(page);
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Bilder ${info.project.name}` });
  const upload = async (name: string) => {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: doc.id, file: { name, mimeType: "image/jpeg", buffer: landscape } } });
    expect(response.ok(), await response.text()).toBe(true);
    return z.object({ id: z.string(), url: z.string() }).parse(await response.json());
  };
  const file = await upload("oben.jpg"),
    below = await upload("unten.jpg");
  // One at the top, one far below the first screen.
  const filler = Array.from({ length: 120 }, (_, i) => `<p>Absatz ${i}</p>`).join("");
  // With a width, as the editor stores pictures (one without hangs the tab
  // on main as well, a separate issue).
  await withText(page, command, doc.id, `<p>Oben</p><img src="${file.url}" alt="oben" width="320">${filler}<img src="${below.url}" alt="unten" width="320"><p>Unten</p>`);
  const fetched: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/files/")) fetched.push(path);
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor)
    .toContainText("Oben")
    .catch(async (error) => {
      throw new Error(`${error instanceof Error ? error.message : String(error)}\nerrors: ${errors.join(" | ")}\npage: ${(await page.locator("body").innerText().catch(() => "")).slice(0, 600)}`);
    });
  const images = editor.locator("img");
  await expect(images).toHaveCount(2);
  for (const img of await images.all()) {
    await expect(img).toHaveAttribute("loading", "lazy");
    await expect(img).toHaveAttribute("decoding", "async");
  }
  await expect.poll(() => fetched.includes(`/api/files/${file.id}`)).toBe(true);
  await page.waitForTimeout(1000);
  expect(fetched.includes(`/api/files/${below.id}`), fetched.join(" | ")).toBe(false);
  await editor.getByText("Unten").scrollIntoViewIfNeeded();
  await expect.poll(() => fetched.includes(`/api/files/${below.id}`)).toBe(true);
  // Asked again with its tag: 304, no bytes.
  const first = await page.request.get(file.url);
  expect(first.headers()["cache-control"]).toBe("private, no-cache");
  const tag = first.headers()["etag"];
  expect(tag).toBeTruthy();
  const again = await page.request.get(file.url, { headers: { "If-None-Match": tag } });
  expect(again.status()).toBe(304);
});
