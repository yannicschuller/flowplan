import { request, type OutgoingHttpHeaders } from "node:http";
import { test, expect, type Page } from "@playwright/test";
import { namedBootstrapEntry } from "../helpers/bootstrap-result";
import { createdResult } from "../helpers/created-result";

// Folders as a network drive (#1663): off, the address does not answer and
// the settings do not mention it; the administration switches it on, an app
// password is made in the settings, and a WebDAV client lists, creates,
// writes (also without a Content-Length, as Finder does) and reads with it.
// Against the built server this also shows that the WebDAV methods, which
// Next's route handlers do not know, reach the handler (modules/webdav/webdav-install.ts).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  page.context().setDefaultTimeout(15_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const webdav = (on: boolean) => command({ action: "admin.settings", settings: { webdav: on } });
  return { boot, command, webdav };
}

type Sent = { headers?: Record<string, string>; body?: Buffer; chunked?: boolean };
// A client of its own, without the browser's cookies.
const dav = (method: string, path: string, { headers = {}, body, chunked = false }: Sent = {}) =>
  new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((done, failed) => {
    const sent: OutgoingHttpHeaders = { ...headers };
    if (body && chunked) sent["transfer-encoding"] = "chunked";
    else if (body) sent["content-length"] = String(body.length);
    const req = request(new URL(path, origin), { method, headers: sent }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (part: Buffer) => parts.push(part));
      res.on("end", () => done({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on("error", failed);
    if (body && chunked) for (let at = 0; at < body.length; at += 50_000) req.write(body.subarray(at, at + 50_000));
    else if (body) req.write(body);
    req.end();
  });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("folders as a network drive: switched on, connected, written and read", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command, webdav } = await setup(page);
  const run = `${info.project.name}${Date.now()}`;
  const space = namedBootstrapEntry(boot.spaces[0]);
  await webdav(false);
  // Room for the file below, which is larger than the 10 MB of a body that
  // passes proxy.ts.
  await command({ action: "admin.settings", settings: { maxUploadMb: 20 } });
  const folder = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space.id, parentId: null, kind: "folder", title: `Baustelle ${run}` })).id;
  try {
    // Off: no answer, and no section.
    expect((await dav("PROPFIND", "/api/webdav/", { headers: { depth: "0" } })).status).toBe(404);
    await page.goto("/#settings/instance/extensions");
    const toggle = page.locator("#webdav").getByRole("switch", { name: "Ordner als Netzlaufwerk erlauben" });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect.poll(async () => (await dav("PROPFIND", "/api/webdav/", { headers: { depth: "0" } })).status).toBe(401);

    // The app password, shown once.
    await page.goto("about:blank");
    await page.goto("/#settings/drive");
    const address = (await page.locator("#drive code").first().textContent()) || "";
    expect(new URL(address).pathname).toBe("/api/webdav/");
    const group = page.locator("#drive-passwords");
    const name = `Laptop ${run}`;
    await group.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await group.getByRole("button", { name: "App-Passwort erstellen" }).click();
    const fresh = group.getByRole("status").filter({ hasText: "nur jetzt sichtbar" });
    await expect(fresh).toBeVisible();
    const password = (await fresh.locator("code").textContent()) || "";
    expect(password.length).toBeGreaterThan(15);
    await expect(group.getByRole("button", { name: `App-Passwort ${name} widerrufen` })).toBeVisible();
    expect(await fits(page)).toBe(true);

    // A client signs in with it.
    const authorization = `Basic ${Buffer.from(`ich:${password}`).toString("base64")}`;
    const as = (more: Record<string, string> = {}) => ({ authorization, ...more });
    const options = await dav("OPTIONS", "/api/webdav/", { headers: as() });
    expect(options.status).toBe(200);
    expect(String(options.headers.dav)).toContain("2");
    const root = await dav("PROPFIND", "/api/webdav/", { headers: as({ depth: "1" }) });
    expect(root.status).toBe(207);
    const spacePath = `/api/webdav/${encodeURIComponent(space.name)}`;
    const inSpace = await dav("PROPFIND", `${spacePath}/`, { headers: as({ depth: "1" }) });
    expect(inSpace.status).toBe(207);
    expect(inSpace.body.toString()).toContain(`Baustelle ${run}`);

    const path = `${spacePath}/${encodeURIComponent(`Baustelle ${run}`)}`;
    expect((await dav("MKCOL", `${path}/Woche%201`, { headers: as() })).status).toBe(201);
    expect((await dav("PUT", `${path}/Woche%201/Notiz.txt`, { headers: as(), body: Buffer.from("Erste Fassung") })).status).toBe(201);
    // Large and without a length, twice: the second one is a new version.
    const large = Buffer.alloc(12 * 1024 * 1024, "Flowplan ");
    expect((await dav("PUT", `${path}/Gro%C3%9F.txt`, { headers: as(), body: Buffer.from("klein") })).status).toBe(201);
    expect((await dav("PUT", `${path}/Gro%C3%9F.txt`, { headers: as(), body: large, chunked: true })).status).toBe(204);
    const read = await dav("GET", `${path}/Gro%C3%9F.txt`, { headers: as() });
    expect(read.status).toBe(200);
    expect(read.body.equals(large)).toBe(true);
    const part = await dav("GET", `${path}/Woche%201/Notiz.txt`, { headers: as({ range: "bytes=0-4" }) });
    expect(part.status).toBe(206);
    expect(part.body.toString()).toBe("Erste");
    expect((await dav("MOVE", `${path}/Woche%201/Notiz.txt`, { headers: as({ destination: `${origin}${path}/Notiz.txt` }) })).status).toBe(201);

    // Flowplan shows what the client did.
    await page.goto("about:blank");
    await page.goto(`/#page=${folder}`);
    await expect(page.getByRole("button", { name: "Aktionen für Notiz.txt" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Aktionen für Groß.txt" })).toBeVisible();

    // Revoked, it opens nothing any more.
    await page.goto("about:blank");
    await page.goto("/#settings/drive");
    await page.getByRole("button", { name: `App-Passwort ${name} widerrufen` }).click();
    await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("button", { name: "Widerrufen", exact: true }).click();
    await expect(page.getByRole("button", { name: `App-Passwort ${name} widerrufen` })).toHaveCount(0);
    expect((await dav("PROPFIND", "/api/webdav/", { headers: as({ depth: "0" }) })).status).toBe(401);
    expect(errors).toEqual([]);
  } finally {
    await webdav(false);
    await command({ action: "admin.settings", settings: { maxUploadMb: 10 } });
    await command({ action: "page.delete", pageId: folder });
  }
});
