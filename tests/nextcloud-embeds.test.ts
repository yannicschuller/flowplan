// Nextcloud embeds (#1274, modules/shared/nextcloud-links.ts, modules/nextcloud/nextcloud.ts): share
// links of the servers the administrators listed become a card; on Load this
// server fetches the file through Nextcloud's public WebDAV endpoint – with
// the guards of every outside request (HTTPS, no internal addresses, no
// redirects, a size cap, timeouts, the type from the bytes) – and keeps it a
// few minutes for the one who loaded it. Only people who may read the page
// (or edit it) load; on links only embeds on the link's pages. A share's
// password goes to Nextcloud for that fetch and is never kept. The Nextcloud
// server here is a local mock, never the network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { z } from "zod";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
const dataDir = mkdtempSync(join(tmpdir(), "flowplan-nextcloud-embeds-"));
process.env.FLOWPLAN_DATA_DIR = dataDir;
delete process.env.NEXTCLOUD_ALLOW_PRIVATE;
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { commandActionNames } = await import("../modules/api/openapi");
const { nextcloudServerOf, nextcloudServersOf, nextcloudShareOf, storedNextcloudShare, nextcloudViewOf } = await import("../modules/shared/nextcloud-links");
const nc = await import("../modules/nextcloud/nextcloud");
const { openNextcloudForShare } = await import("../modules/publishing/share-nextcloud");
const { nextcloudEmbedsAutoOf } = await import("../modules/nextcloud/nextcloud-embeds-pref");
const { cleanHtml } = await import("../modules/document-model/document-server");
const { instanceSettings, saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { generateHTML, generateJSON } = await import("@tiptap/html/server");
const { documentExtensions } = await import("../modules/document-model/document-schema");
const { officePreviewResponse } = await import("../modules/viewers/office-preview");
const { docx } = await import("./helpers/office.fixture");

const SERVERS = ["https://cloud.example.org", "https://example.org/nextcloud"];
const T = "AbCdEf123456789";

test("share links of listed servers are recognised in one stored form", () => {
  const cases: [string, string | null][] = [
    [`https://cloud.example.org/s/${T}`, `https://cloud.example.org/s/${T}`],
    [`https://Cloud.Example.org/s/${T}/`, `https://cloud.example.org/s/${T}`],
    [`https://cloud.example.org/index.php/s/${T}`, `https://cloud.example.org/index.php/s/${T}`],
    [`https://cloud.example.org/s/${T}/download`, `https://cloud.example.org/s/${T}`],
    [`https://cloud.example.org/s/${T}?path=%2FReports&files=Q3.pdf`, `https://cloud.example.org/s/${T}?path=%2FReports&files=Q3.pdf`],
    [`https://cloud.example.org/s/${T}/download?path=/a/b&files=Plan (final).pdf`, `https://cloud.example.org/s/${T}?path=%2Fa%2Fb&files=Plan%20%28final%29.pdf`],
    [`https://cloud.example.org/index.php/s/${T}?dir=/a&files=b.docx`, `https://cloud.example.org/index.php/s/${T}?path=%2Fa&files=b.docx`],
    [`https://cloud.example.org/s/${T}?files=top.pdf`, `https://cloud.example.org/s/${T}?path=%2F&files=top.pdf`],
    // A subpath install.
    [`https://example.org/nextcloud/index.php/s/${T}`, `https://example.org/nextcloud/index.php/s/${T}`],
    [`https://example.org/nextcloud/s/${T}`, `https://example.org/nextcloud/s/${T}`],
    [`https://example.org/s/${T}`, null],
    [`https://example.org/nextcloudx/s/${T}`, null],
    // Other hosts, schemes and shapes.
    [`https://evil.example/s/${T}`, null],
    [`https://cloud.example.org.evil.example/s/${T}`, null],
    [`http://cloud.example.org/s/${T}`, null],
    [`https://user:pw@cloud.example.org/s/${T}`, null],
    [`https://cloud.example.org:8443/s/${T}`, null],
    [`https://cloud.example.org/s/abc`, null],
    [`https://cloud.example.org/f/12345`, null],
    [`https://cloud.example.org/s/${T}/other`, null],
    [`https://cloud.example.org/s/${T}?path=/a&files=["x.pdf","y.pdf"]`, null],
    [`https://cloud.example.org/s/${T}?path=/a/../b&files=x.pdf`, null],
    [`https://cloud.example.org/s/${T}?path=/a&files=../x.pdf`, null],
    [`https://cloud.example.org/s/${T}?path=/a&files=x.pdf&files=y.pdf`, null],
    ["not a link", null],
  ];
  for (const [raw, expected] of cases) {
    const share = nextcloudShareOf(raw, SERVERS);
    assert.equal(share?.url ?? null, expected, raw);
    if (share) {
      assert.equal(share.token, T);
      assert.deepEqual(storedNextcloudShare(share.url), share, "the stored form reads back the same");
    }
  }
  const inFolder = nextcloudShareOf(`https://cloud.example.org/s/${T}?path=/a/b&files=x y.pdf`, SERVERS)!;
  assert.deepEqual([inFolder.server, inFolder.path, inFolder.file], ["https://cloud.example.org", "/a/b", "x y.pdf"]);
  assert.equal(nextcloudShareOf(`https://cloud.example.org/s/${T}`, []), null, "no servers: nothing is recognised");
  // Stored: only the exact form, with no markup.
  assert.equal(storedNextcloudShare(`https://cloud.example.org/s/${T}/download`), null);
  assert.equal(storedNextcloudShare(`https://cloud.example.org/s/${T}"><script>`), null);
  assert.equal(storedNextcloudShare(`javascript:alert(1)//s/${T}`), null);
});

test("the administrators' list: HTTPS origins, a subpath, no credentials, no internal addresses", async () => {
  assert.equal(nextcloudServerOf("https://Cloud.Example.org/"), "https://cloud.example.org");
  assert.equal(nextcloudServerOf("https://cloud.example.org/index.php/s/abc"), "https://cloud.example.org");
  assert.equal(nextcloudServerOf("https://example.org/nextcloud/"), "https://example.org/nextcloud");
  assert.equal(nextcloudServerOf("https://example.org/nextcloud/apps/files/"), "https://example.org/nextcloud");
  for (const bad of ["http://cloud.example.org", "https://u:p@cloud.example.org", "https://cloud.example.org/?x=1", "https://[::1]", "ftp://x.org", "cloud.example.org"])
    assert.equal(nextcloudServerOf(bad), null, bad);
  assert.deepEqual(nextcloudServersOf(["https://a.example", "https://A.example/", 3, "nope"]), ["https://a.example"]);
  assert.deepEqual(nc.checkedNextcloudServers([" https://cloud.example.org ", "", "https://cloud.example.org/"], false), ["https://cloud.example.org"]);
  for (const bad of ["http://cloud.example.org", "https://u:p@cloud.example.org", "https://10.0.0.5", "https://192.168.1.2", "https://127.0.0.1", "https://localhost", "https://nc.local"])
    assert.throws(() => nc.checkedNextcloudServers([bad], false), (e: Error & { status?: number }) => e.status === 400, bad);
  assert.deepEqual(nc.checkedNextcloudServers(["https://10.0.0.5", "https://nc.local"], true), ["https://10.0.0.5", "https://nc.local"], "NEXTCLOUD_ALLOW_PRIVATE=true allows internal servers");
  assert.throws(() => nc.checkedNextcloudServers(Array.from({ length: 21 }, (_, i) => `https://n${i}.example`), false));
  // Off by default; saved strictly, read leniently.
  assert.deepEqual((await instanceSettings()).nextcloudServers, []);
  await assert.rejects(() => saveInstanceSettings({ nextcloudServers: ["https://10.1.2.3"] }), /NEXTCLOUD_ALLOW_PRIVATE=true/);
  await saveInstanceSettings({ nextcloudServers: ["https://Cloud.Example.org/"] });
  assert.deepEqual((await instanceSettings()).nextcloudServers, ["https://cloud.example.org"]);
  await run("UPDATE instance_settings SET value=? WHERE key='nextcloudServers'", JSON.stringify(["https://cloud.example.org", "garbage"]));
  assert.deepEqual((await instanceSettings()).nextcloudServers, ["https://cloud.example.org"], "a bad stored entry voids nothing else");
  await saveInstanceSettings({ nextcloudServers: [] });
});

test("the card is stored as a link, kept by the cleaning, and only in its stored form", () => {
  const src = `https://cloud.example.org/s/${T}?path=%2FReports&files=Q3.pdf`;
  const html = generateHTML({ type: "doc", content: [{ type: "media", attrs: { src, kind: "nextcloud", title: "Q3.pdf" } }] }, documentExtensions);
  assert.match(html, /<div[^>]*data-nextcloud-embed="https:\/\/cloud\.example\.org\/s\/AbCdEf123456789\?path=%2FReports&amp;files=Q3\.pdf"/);
  assert.match(html, /<a href="https:\/\/cloud\.example\.org[^"]*"[^>]*>Q3\.pdf<\/a>/);
  assert.doesNotMatch(html, /<iframe/);
  const json = generateJSON(html, documentExtensions);
  assert.ok(json.content?.[0].attrs);
  assert.deepEqual([json.content[0].type, json.content[0].attrs.src, json.content[0].attrs.kind, json.content[0].attrs.title], ["media", src, "nextcloud", "Q3.pdf"]);
  const cleaned = cleanHtml(`${html}<div class="nextcloud-embed" data-nextcloud-embed="https://evil.example/x"><a href="https://evil.example/x">x</a></div>`);
  assert.equal(cleaned.match(/data-nextcloud-embed=/g)?.length, 1);
  assert.equal(nc.embedsIn(cleaned).has(src), true);
  // Not on the list any more: still a card with its link (the server refuses to load).
  const unknown = generateJSON(`<div class="nextcloud-embed" data-nextcloud-embed="https://other.example/s/${T}"><a href="https://other.example/s/${T}">x</a></div>`, documentExtensions);
  assert.ok(unknown.content?.[0].attrs);
  assert.equal(unknown.content[0].attrs.kind, "nextcloud");
});

test("what a loaded file is shown as: by its first bytes, never by Nextcloud's header", () => {
  assert.equal(nc.sniffType(Buffer.from("%PDF-1.7\n")), "application/pdf");
  assert.equal(nc.sniffType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), "image/png");
  assert.equal(nc.sniffType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(nc.sniffType(Buffer.from("PK\x03\x04rest", "latin1")), "application/zip");
  assert.equal(nc.sniffType(Buffer.from("Hello, wörld\n")), "text/plain");
  assert.equal(nc.sniffType(Buffer.from([0, 1, 2, 3, 0xff, 0xfe])), "application/octet-stream");
  assert.equal(nextcloudViewOf("a.pdf", "application/pdf"), "pdf");
  assert.equal(nextcloudViewOf("a.docx", "application/zip"), "office");
  assert.equal(nextcloudViewOf("a.zip", "application/zip"), "other");
  assert.equal(nextcloudViewOf("a.md", "text/plain"), "text");
  assert.equal(nextcloudViewOf("a.pdf", "text/plain"), "other", "an HTML page named .pdf is not shown");
  assert.equal(nextcloudViewOf("a.svg", "text/plain"), "other");
  assert.deepEqual(nc.davInfo(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/public.php/webdav/</d:href><d:propstat><d:prop><d:displayname>R&amp;D.pdf</d:displayname><d:getcontentlength>1234</d:getcontentlength><d:resourcetype/></d:prop></d:propstat></d:response></d:multistatus>`), { name: "R&D.pdf", size: 1234, folder: false });
  assert.equal(nc.davInfo(`<d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response></d:multistatus>`).folder, true);
  assert.equal(nc.davUrl({ server: "https://x.example/nc", path: "/a b/c", file: "d#e.pdf" }), "https://x.example/nc/public.php/webdav/a%20b/c/d%23e.pdf");
  assert.equal(nc.davUrl({ server: "https://x.example", path: "", file: "" }), "https://x.example/public.php/webdav/");
});

// ---- A local Nextcloud --------------------------------------------------

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const requests: { method: string; url: string; headers: IncomingMessage["headers"] }[] = [];
const props = (name: string, size: number, folder = false) =>
  `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/x</d:href><d:propstat><d:prop><d:displayname>${name}</d:displayname>${folder ? "" : `<d:getcontentlength>${size}</d:getcontentlength>`}<d:resourcetype>${folder ? "<d:collection/>" : ""}</d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;
const mock = createServer((req, res) => {
  requests.push({ method: req.method || "", url: req.url || "", headers: req.headers });
  const [user, password] = Buffer.from(String(req.headers.authorization || "").replace(/^Basic /, ""), "base64").toString().split(":");
  const file = (name: string, data: Buffer) => {
    if (req.method === "PROPFIND") {
      res.writeHead(207, { "content-type": "application/xml", "set-cookie": "oc_session=abc" });
      return res.end(props(name, data.length));
    }
    res.writeHead(200, { "content-type": "text/html", "content-length": data.length, "set-cookie": "oc_session=abc" });
    res.end(data);
  };
  if (!req.url?.startsWith("/public.php/webdav/")) {
    res.writeHead(404);
    return res.end();
  }
  switch (user) {
    case "PdfToken12345":
      return file("Plan.pdf", PDF);
    case "LockToken1234":
      if (password !== "s3cret-pass") {
        res.writeHead(401, { "www-authenticate": 'Basic realm="Nextcloud"' });
        return res.end();
      }
      return file("Locked.pdf", PDF);
    case "GoneToken1234":
      res.writeHead(404);
      return res.end();
    case "FolderTok1234":
      res.writeHead(207, { "content-type": "application/xml" });
      return res.end(props("Team", 0, true));
    case "BigToken12345":
      res.writeHead(207, { "content-type": "application/xml" });
      return res.end(props("Huge.pdf", 500 * 1024 * 1024));
    case "LiarToken1234":
      if (req.method === "PROPFIND") {
        res.writeHead(207, { "content-type": "application/xml" });
        return res.end(props("Small.pdf", 10));
      }
      res.writeHead(200, { "content-type": "application/pdf" });
      res.write(Buffer.alloc(4000, 0x41));
      return res.end(Buffer.alloc(4000, 0x41));
    case "RedirTok12345":
      res.writeHead(302, { location: "https://elsewhere.example/file.pdf" });
      return res.end();
    case "SlowToken1234":
      return; // never answers
    case "HtmlToken1234":
      return file("Report.pdf", Buffer.from("<html><script>alert(1)</script></html>"));
    case "DocxToken1234":
      return file("Notes.docx", docxBytes);
    default:
      res.writeHead(404);
      res.end();
  }
});
await new Promise<void>((done) => mock.listen(0, "127.0.0.1", done));
after(() => mock.close());
const port = z.object({ port: z.number() }).parse(mock.address()).port;
const local = `http://127.0.0.1:${port}`;
let docxBytes = Buffer.alloc(0);
// The listed server's address is mapped onto the mock.
const deps = { allowPrivate: true, rewrite: (url: string) => url.replace("https://cloud.example.org", local), timeout: 500, total: 1500 };
const shareOf = (token: string, file = "") => nextcloudShareOf(`https://cloud.example.org/s/${token}${file ? `?path=/&files=${file}` : ""}`, SERVERS)!;

test("the fetch: PROPFIND and GET on the public WebDAV endpoint, with the guards", async () => {
  docxBytes = await docx([{ heading: 1, text: "Quarterly notes" }, { text: "Revenue went up." }]);
  const before = requests.length;
  const got = await nc.fetchShareFile(shareOf("PdfToken12345"), "", deps);
  assert.deepEqual([got.name, got.mime, got.view, got.size], ["Plan.pdf", "application/pdf", "pdf", PDF.length]);
  const sent = requests.slice(before);
  assert.deepEqual(sent.map((r) => [r.method, r.url]), [["PROPFIND", "/public.php/webdav/"], ["GET", "/public.php/webdav/"]]);
  for (const r of sent) {
    assert.equal(r.headers.authorization, `Basic ${Buffer.from("PdfToken12345:").toString("base64")}`);
    assert.equal(r.headers["x-requested-with"], "XMLHttpRequest");
    assert.equal(r.headers.cookie, undefined, "no cookies sent");
  }
  // A file in a shared folder: its path below the root.
  const n = requests.length;
  const inFolder = await nc.fetchShareFile(shareOf("PdfToken12345", "In%20Ordner.pdf"), "", deps);
  assert.equal(inFolder.name, "In Ordner.pdf", "the name from the link");
  assert.equal(requests[n].url, "/public.php/webdav/In%20Ordner.pdf");

  const code = async (token: string, password = "", extra = {}) => {
    try {
      await nc.fetchShareFile(shareOf(token), password, { ...deps, ...extra });
      return "ok";
    } catch (e) {
      assert.ok(e instanceof nc.NextcloudError);
      return e.code;
    }
  };
  assert.equal(await code("LockToken1234"), "password");
  assert.equal(await code("LockToken1234", "wrong"), "wrong-password");
  assert.equal(await code("LockToken1234", "s3cret-pass"), "ok");
  assert.equal(await code("GoneToken1234"), "missing");
  assert.equal(await code("FolderTok1234"), "folder");
  const big = requests.length;
  assert.equal(await code("BigToken12345"), "too-large");
  assert.deepEqual(requests.slice(big).map((r) => r.method), ["PROPFIND"], "too large by its size: never downloaded");
  assert.equal(await code("LiarToken1234", "", { maxBytes: 1000 }), "too-large", "cut off while reading");
  assert.equal(await code("RedirTok12345"), "failed", "redirects are not followed");
  const started = Date.now();
  assert.equal(await code("SlowToken1234"), "failed", "a server that does not answer");
  assert.ok(Date.now() - started < 5000);
  const html = await nc.fetchShareFile(shareOf("HtmlToken1234"), "", deps);
  assert.deepEqual([html.mime, html.view], ["text/plain", "other"], "Nextcloud's text/html and the name .pdf do not count");
});

test("internal addresses are refused unless allowed, also behind a name", async () => {
  const before = requests.length;
  const code = async (rewrite: (u: string) => string) => {
    try {
      await nc.fetchShareFile(shareOf("PdfToken12345"), "", { rewrite, allowPrivate: false, timeout: 500, total: 1500 });
      return "ok";
    } catch (e) {
      assert.ok(e instanceof nc.NextcloudError);
      return e.code;
    }
  };
  assert.equal(await code((u) => u.replace("https://cloud.example.org", local)), "failed", "http is refused");
  assert.equal(await code((u) => u.replace("https://cloud.example.org", `https://127.0.0.1:${port}`)), "failed", "an internal IP address");
  assert.equal(await code((u) => u.replace("https://cloud.example.org", `https://localhost:${port}`)), "failed", "a name that resolves to one");
  assert.equal(requests.length, before, "the mock was never reached");
});

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

test("only people who may read the page load, a password is never kept, the file only for who loaded it", async () => {
  await saveInstanceSettings({ nextcloudServers: ["https://cloud.example.org"] });
  const owner = await account("nc-owner"),
    reader = await account("nc-reader"),
    stranger = await account("nc-stranger");
  const wid = await createWorkspace(owner.id, "Cloud");
  await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
  const page = id();
  await run("INSERT INTO pages(id,workspace_id,space_id,title,kind,created_by) VALUES(?,?,(SELECT id FROM spaces WHERE workspace_id=? LIMIT 1),?,'document',?)", page, wid, wid, "Plans", owner.id);
  const shown = shareOf("PdfToken12345").url,
    locked = shareOf("LockToken1234").url,
    elsewhere = shareOf("DocxToken1234").url;
  await run("INSERT INTO documents(page_id,html) VALUES(?,?)", page, `<div class="nextcloud-embed" data-nextcloud-embed="${shown}"><a href="${shown}">x</a></div><div class="nextcloud-embed" data-nextcloud-embed="${locked}"><a href="${locked}">y</a></div>`);

  const opened = await nc.openNextcloudForUser(reader, { pageId: page, url: shown }, deps);
  assert.equal(opened.view, "pdf");
  assert.match(opened.src!, /^\/api\/nextcloud\/[0-9a-f]{32}$/);
  const handle = opened.src!.split("/").pop()!;
  const kept = nc.keptNextcloudFile(`user:${reader.id}`, handle);
  const response = nc.nextcloudFileResponse(kept);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("content-security-policy") || "", /sandbox/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PDF);
  assert.throws(() => nc.keptNextcloudFile(`user:${stranger.id}`, handle), (e: { status?: number }) => e.status === 410, "not for anyone else");
  assert.throws(() => nc.keptNextcloudFile(`user:${reader.id}`, "0".repeat(32)), (e: { status?: number }) => e.status === 410);

  // A reader loads only what the saved page shows; an editor also a link just pasted.
  await assert.rejects(() => nc.openNextcloudForUser(reader, { pageId: page, url: elsewhere }, deps), (e: { status?: number }) => e.status === 404);
  const pasted = await nc.openNextcloudForUser(owner, { pageId: page, url: elsewhere }, deps);
  assert.equal(pasted.view, "office");
  const preview = await officePreviewResponse(new Request("http://x/"), { id: "nextcloud-test", name: pasted.name, mime: pasted.mime }, { bytes: nc.keptNextcloudFile(`user:${owner.id}`, pasted.src!.split("/").pop()!).data, version: "1" });
  assert.match(JSON.stringify(await preview.json()), /Quarterly notes/);
  await assert.rejects(() => nc.openNextcloudForUser(stranger, { pageId: page, url: shown }, deps), (e: { status?: number }) => e.status === 403 || e.status === 404);
  await assert.rejects(() => nc.openNextcloudForUser(reader, { url: shown }, deps), (e: { status?: number }) => e.status === 404, "a page is needed");
  await assert.rejects(() => nc.openNextcloudForUser({ ...reader, demo: true }, { pageId: page, url: shown }, deps), (e: { status?: number }) => e.status === 403);

  // A password: sent to Nextcloud for this load, kept nowhere.
  const password = "s3cret-pass";
  await assert.rejects(() => nc.openNextcloudForUser(reader, { pageId: page, url: locked }, deps), (e: { code?: string; status?: number }) => e.code === "password" && e.status === 403);
  await assert.rejects(() => nc.openNextcloudForUser(reader, { pageId: page, url: locked, password: "nope" }, deps), (e: { code?: string }) => e.code === "wrong-password");
  const unlocked = await nc.openNextcloudForUser(reader, { pageId: page, url: locked, password }, deps);
  assert.equal(unlocked.name, "Locked.pdf");
  assert.doesNotMatch(JSON.stringify(unlocked), new RegExp(password));
  for (const entry of nc.keptNextcloudEntries()) assert.deepEqual(Object.keys(entry).sort(), ["at", "data", "mime", "name", "owner"]);
  for (const file of readdirSync(dataDir).filter((f) => f.startsWith("flowplan.db")))
    assert.equal(readFileSync(join(dataDir, file)).includes(Buffer.from(password)), false, `${file} does not hold the password`);

  // Not (or no longer) listed: refused before anything is fetched.
  await saveInstanceSettings({ nextcloudServers: [] });
  const n = requests.length;
  await assert.rejects(() => nc.openNextcloudForUser(reader, { pageId: page, url: shown }, deps), (e: { code?: string }) => e.code === "off");
  assert.equal(requests.length, n);
  await saveInstanceSettings({ nextcloudServers: ["https://cloud.example.org"] });
});

test("through a link: only embeds on the link's pages, the file only for that link", async () => {
  const owner = await account("nc-share-owner");
  const wid = await createWorkspace(owner.id, "Shared");
  const page = id(),
    other = id(),
    token = id();
  await run("INSERT INTO pages(id,workspace_id,title,kind,created_by) VALUES(?,?,?,'document',?)", page, wid, "Shared", owner.id);
  await run("INSERT INTO pages(id,workspace_id,title,kind,created_by) VALUES(?,?,?,'document',?)", other, wid, "Not shared", owner.id);
  await run("INSERT INTO share_links(token,root_id,name,role,created_by) VALUES(?,?,?,'viewer',?)", token, page, "Link", owner.id);
  const shown = shareOf("PdfToken12345").url,
    hidden = shareOf("DocxToken1234").url;
  await run("INSERT INTO documents(page_id,html) VALUES(?,?)", page, `<div class="nextcloud-embed" data-nextcloud-embed="${shown}"></div>`);
  await run("INSERT INTO documents(page_id,html) VALUES(?,?)", other, `<div class="nextcloud-embed" data-nextcloud-embed="${hidden}"></div>`);
  const opened = await openNextcloudForShare(token, { url: shown }, deps);
  assert.match(opened.src!, new RegExp(`^/api/share/${token}/nextcloud/[0-9a-f]{32}$`));
  assert.ok(nc.keptNextcloudFile(`share:${token}`, opened.src!.split("/").pop()!));
  assert.throws(() => nc.keptNextcloudFile(`share:${id()}`, opened.src!.split("/").pop()!));
  await assert.rejects(() => openNextcloudForShare(token, { url: hidden }, deps), (e: { status?: number }) => e.status === 404);
  await assert.rejects(() => openNextcloudForShare(id(), { url: shown }, deps), (e: { status?: number }) => e.status === 404);
});

test("always-load is saved per person and comes with the bootstrap, with the listed servers", async () => {
  for (const value of [1, true, "1"]) assert.equal(nextcloudEmbedsAutoOf(value), true);
  for (const value of [0, false, null, undefined, "", 2]) assert.equal(nextcloudEmbedsAutoOf(value), false);
  assert.ok(commandActionNames.includes("profile.nextcloudEmbedsAuto"));
  const anna = await account("nc-anna");
  const wid = await createWorkspace(anna.id, "Anna");
  assert.equal((await bootstrap(anna, wid)).nextcloudEmbedsAuto, false, "never chosen: a card first");
  assert.deepEqual(await command(anna, { action: "profile.nextcloudEmbedsAuto", nextcloudEmbedsAuto: true }), { nextcloudEmbedsAuto: true });
  const boot = await bootstrap(anna, wid);
  assert.equal(boot.nextcloudEmbedsAuto, true);
  assert.deepEqual(boot.instance.nextcloudServers, ["https://cloud.example.org"]);
  assert.equal((await one<{ nextcloud_embeds: number }>("SELECT nextcloud_embeds FROM users WHERE id=?", anna.id))?.nextcloud_embeds, 1);
  for (const bad of ["on", 1, null]) await assert.rejects(() => command(anna, { action: "profile.nextcloudEmbedsAuto", nextcloudEmbedsAuto: bad }));
});
