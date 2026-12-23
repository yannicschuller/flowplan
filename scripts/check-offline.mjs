// Checks offline use against the production standalone build in Chromium:
// opt in, go offline, reload and open a document and a database from the
// device copies, then remove them. Usage: pnpm run build && pnpm run check:offline
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright";

import { chromiumChannel } from "./chromium.mjs";
import { copyStandalone } from "./standalone-build.mjs";

const work = mkdtempSync(join(tmpdir(), "flowplan-offline-"));
const app = join(work, "app"),
  data = join(work, "data");
copyStandalone(app);
const port = 3700 + Math.floor(Math.random() * 200);
const origin = `http://127.0.0.1:${port}`;
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "✔" : "✖"} ${name}${detail ? ` – ${detail}` : ""}`);
  if (!ok) failures++;
};
const server = spawn(process.execPath, ["server.js"], {
  cwd: app,
  env: {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(port),
    HOSTNAME: "127.0.0.1",
    FLOWPLAN_DATA_DIR: data,
    APP_URL: origin,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));
let browser;
try {
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    try {
      up = (await fetch(`${origin}/api/health`)).ok;
    } catch {}
    if (!up) await new Promise((r) => setTimeout(r, 200));
  }
  if (!up) throw new Error(`Server startete nicht:\n${log}`);
  // Session inserted directly, as OIDC is not configured for this check.
  const db = new DatabaseSync(join(data, "flowplan.sqlite"));
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)").run(
    uid,
    `offline-check:${uid}`,
    "Offline Check",
    `${uid}@example.test`,
  );
  db.prepare(
    "INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)",
  ).run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    "[]",
    Date.now() + 600000,
  );
  db.close();
  const headers = {
    origin,
    cookie: `flowplan_session=${token}`,
    "content-type": "application/json",
  };
  const post = async (body) =>
    (
      await fetch(`${origin}/api/command`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      })
    ).json();
  // A new account skips the welcome dialog.
  await post({ action: "profile.onboarded" });
  const workspace = await post({ action: "workspace.create", name: "Offline" });
  const boot = await (
    await fetch(`${origin}/api/bootstrap?workspace=${workspace.id}`, {
      headers,
    })
  ).json();
  const doc = await post({
    action: "page.create",
    workspaceId: workspace.id,
    spaceId: boot.spaces[0].id,
    title: "Reiseplan",
  });
  const html = "<p>Zug um 8 Uhr ab Hauptbahnhof</p>";
  const syncDb = new DatabaseSync(join(data, "flowplan.sqlite"));
  syncDb
    .prepare("UPDATE documents SET html=?,state=NULL WHERE page_id=?")
    .run(html, doc.id);
  syncDb.close();
  const table = await post({
    action: "page.create",
    workspaceId: workspace.id,
    spaceId: boot.spaces[0].id,
    title: "Packliste",
    kind: "database",
  });
  await post({
    action: "row.create",
    pageId: table.id,
    cells: { title: "Reisepass" },
  });

  browser = await chromium.launch({ channel: chromiumChannel });
  // Use a supported production locale even without test-only catalogues.
  const context = await browser.newContext({ locale: "en-US" });
  await context.addCookies([
    { name: "flowplan_session", value: token, url: origin, httpOnly: true },
  ]);
  const page = await context.newPage();
  await page.goto(`${origin}/?w=${workspace.id}#settings/devices`);
  await page
    .getByRole("button", { name: "Make available offline on this device" })
    .click();
  await page.getByTestId("offline-sync").filter({ hasText: /available offline on this device\./ }).waitFor({ timeout: 180000 });
  check("Offline-Nutzung aktiviert", true);
  const complete = await page.evaluate(async () => {
    const assets = await (await fetch("/api/offline/assets")).json();
    const cache = await caches.open("flowplan-static-" + assets.build);
    const keys = new Set((await cache.keys()).map(({ url }) => new URL(url).pathname));
    return assets.files.some(({ path }) => path.startsWith("/assets/")) && assets.files.every(({ path }) => keys.has(path));
  });
  check("Alle Dateien der Anwendung gespeichert", complete);
  // setOffline alone leaves the service worker's own requests online in
  // Chromium; aborting every request cuts those as well.
  const offline = async (on) => {
    if (on) await context.route("**/*", (route) => route.abort("internetdisconnected"));
    else await context.unrouteAll();
    await context.setOffline(on);
  };
  let visit = 0;
  const open = (id) => page.goto(`${origin}/?v=${++visit}#page=${id}`);
  // One more online round so the worker stores every script it serves.
  await open(doc.id);
  await page.getByText("Zug um 8 Uhr").first().waitFor();
  await open(table.id);
  await page.getByText("Reisepass").first().waitFor();

  await offline(true);
  await open(doc.id);
  const indicator = await page
    .getByRole("button", { name: "Offline – details" })
    .waitFor({ timeout: 15000 })
    .then(
      () => true,
      () => false,
    );
  check("Offline-Hinweis sichtbar", indicator);
  const docOk = await page
    .getByText("Zug um 8 Uhr")
    .first()
    .waitFor({ timeout: 15000 })
    .then(
      () => true,
      () => false,
    );
  check("Dokument offline lesbar", docOk);
  await open(table.id);
  const rowOk = await page
    .locator(".data-table")
    .getByText("Reisepass")
    .waitFor({ timeout: 15000 })
    .then(
      () => true,
      () => false,
    );
  check("Datenbank offline lesbar", rowOk);
  await page.goto(`${origin}/w/page/${doc.id}`);
  await page.getByText("Zug um 8 Uhr").first().waitFor({ timeout: 15000 });
  check("Direkter Seitenlink offline lesbar", new URL(page.url()).hash === "#page=" + doc.id);
  await offline(false);

  await page.goto(`${origin}/?v=${++visit}#settings/devices`);
  await page.getByRole("button", { name: "Remove offline copies" }).click();
  await page
    .getByText("Offline copies on this device were removed.")
    .waitFor();
  const keys = await page.evaluate(() => caches.keys());
  check(
    "Offline-Kopien entfernt",
    !keys.includes("flowplan-data-v1"),
    keys.join(", "),
  );
  await offline(true);
  // Without opt-in the worker passes requests through, so loading fails.
  const gone = await open(doc.id)
    .then(() =>
      page
        .getByText("Zug um 8 Uhr")
        .first()
        .waitFor({ timeout: 4000 })
        .then(
          () => false,
          () => true,
        ),
    )
    .catch(() => true);
  check("Ohne Opt-in keine Offline-Daten", gone);
} catch (error) {
  console.error(error);
  failures++;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  rmSync(work, { recursive: true, force: true });
}
console.log(
  failures
    ? `${failures} Prüfung(en) fehlgeschlagen.`
    : "Alle Prüfungen erfolgreich.",
);
process.exit(failures ? 1 : 0);
