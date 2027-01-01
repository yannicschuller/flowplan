import { test, expect, type Page, type Browser } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// End-to-end encrypted spaces (docs/e2ee-design.md): two people, keys set up
// in the browser, an encrypted space, live editing – and the server's
// database never holds the text.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const MARKER = `E2EE-Marker-${randomBytes(6).toString("hex")}`;

function dataDir() {
  const dir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!/^\/tmp\/flowplan-e2ee-e2e\.[A-Za-z0-9]+$/.test(dir)) throw new Error("The E2EE test requires its isolated data directory.");
  return dir;
}
async function person(browser: Browser, db: DatabaseSync, name: string, workspace: string, role: string) {
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  // Settings level "expert" (#294): the encryption settings are for experts.
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,settings_level) VALUES(?,?,?,?,?,'expert')").run(uid, uid, name, `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspace, uid, role);
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    "[]",
    Date.now() + 3600000,
  );
  const context = await browser.newContext({ locale: "de-DE", viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  return { id: uid, page: await context.newPage(), context };
}
async function setUpKeys(page: Page, passphrase: string) {
  const dialog = page.getByRole("dialog", { name: "Verschlüsselung einrichten" });
  await dialog.getByLabel("Passphrase", { exact: true }).fill(passphrase);
  await dialog.getByLabel("Passphrase wiederholen").fill(passphrase);
  await dialog.getByRole("button", { name: "Weiter" }).click();
  await expect(dialog.getByTestId("recovery-key")).toHaveText(/^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/, { timeout: 20000 });
  await dialog.getByRole("checkbox", { name: /sicher aufbewahrt/ }).check();
  await dialog.getByRole("button", { name: "Einrichtung abschließen" }).click();
  await expect(dialog).toBeHidden();
}

test("two people edit an encrypted page live; the server stores ciphertext only", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "One run covers it.");
  test.setTimeout(120000);
  const dir = dataDir();
  // The server creates its tables on the first request.
  await (await browser.newContext()).request.get(`${origin}/api/bootstrap`);
  const db = new DatabaseSync(join(dir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const workspace = randomUUID();
  db.prepare("INSERT INTO workspaces(id,name) VALUES(?,?)").run(workspace, "Verschlüsselt");
  const alice = await person(browser, db, "Alice Tresor", workspace, "owner");
  const bob = await person(browser, db, "Bob Tresor", workspace, "editor");
  db.prepare("UPDATE workspaces SET created_by=? WHERE id=?").run(alice.id, workspace);
  db.prepare("INSERT INTO spaces(id,workspace_id,name,visibility,owner_id) VALUES(?,?,?,?,?)").run(randomUUID(), workspace, "Allgemein", "team", alice.id);
  const errors: string[] = [];
  for (const p of [alice.page, bob.page]) p.on("pageerror", (e) => errors.push(e.message));

  // Bob sets up his keys in the settings.
  await bob.page.goto(`${origin}/#settings/account`);
  await bob.page.getByRole("button", { name: "Verschlüsselung einrichten" }).click();
  await setUpKeys(bob.page, "bob sein langer satz");

  // Alice creates an encrypted space; the key setup comes first.
  await alice.page.goto(`${origin}/`);
  await alice.page.locator(".add-space").click();
  const create = alice.page.getByRole("dialog", { name: "Bereich hinzufügen" });
  await create.getByLabel("Name").fill("Tresor");
  await create.getByRole("checkbox", { name: "Verschlüsselter Bereich" }).check();
  await expect(create.getByText(/Wer Passphrase und Wiederherstellungsschlüssel verliert/)).toBeVisible();
  await create.getByRole("button", { name: "Bereich erstellen" }).click();
  await setUpKeys(alice.page, "alice ihr langer satz");
  await create.getByRole("button", { name: "Bereich erstellen" }).click();
  await expect(create).toBeHidden();
  const space = db.prepare("SELECT id,encrypted,visibility FROM spaces WHERE workspace_id=? AND name='Tresor'").get(workspace) as { id: string; encrypted: number; visibility: string };
  expect(space.encrypted).toBe(1);
  expect(space.visibility).toBe("private");
  const created = await alice.page.request.post(`${origin}/api/command`, {
    headers: { origin },
    data: { action: "page.create", workspaceId: workspace, spaceId: space.id, title: "Tagebuch" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const pageId = (await created.json()).id as string;
  // Databases are not offered in encrypted spaces.
  const database = await alice.page.request.post(`${origin}/api/command`, {
    headers: { origin },
    data: { action: "page.create", workspaceId: workspace, spaceId: space.id, title: "Tabelle", kind: "database" },
  });
  expect(database.status()).toBe(409);

  // Alice gives Bob the key (still unlocked in this tab).
  await alice.page.getByRole("button", { name: "Mitglieder und Schlüssel von Tresor" }).click();
  const members = alice.page.getByRole("dialog", { name: "Mitglieder und Schlüssel" });
  await members.locator("li").filter({ hasText: "Bob Tresor" }).getByRole("button", { name: "Schlüssel geben" }).click();
  await expect(members.locator("ul.e2ee-members").first().locator("li").filter({ hasText: "Bob Tresor" })).toBeVisible();
  await members.getByRole("button", { name: "Schließen" }).click().catch(() => alice.page.keyboard.press("Escape"));

  // Alice writes.
  await alice.page.goto(`${origin}/#page=${pageId}`);
  const editorA = alice.page.locator(".e2ee-editor");
  await expect(editorA).toBeVisible({ timeout: 20000 });
  await expect(alice.page.locator(".e2ee-badge")).toBeVisible();
  // The lock in the page's bar is announced, not only shown (#773).
  await expect(alice.page.getByRole("img", { name: "Ende-zu-Ende-verschlüsselt" })).toBeVisible();
  // No share button, no comments: encrypted pages only list members.
  await expect(alice.page.locator(".share-button")).toHaveText(/Mitglieder/);
  await editorA.click();
  await alice.page.keyboard.type(`Liebes Tagebuch ${MARKER}`);
  await expect(alice.page.locator(".save-status")).toHaveText(/Gespeichert/, { timeout: 15000 });
  // ⌘K offers neither print nor export for the encrypted page (as the page
  // menu), while page commands are there.
  const palette = alice.page.getByLabel("Suchen oder Befehl");
  await expect(async () => {
    if (!(await palette.isVisible())) await alice.page.keyboard.press("ControlOrMeta+k");
    await expect(palette).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await palette.fill(">fokus");
  await expect(alice.page.locator(".command-actions")).toContainText("Fokusmodus");
  for (const query of [">drucken", ">pdf", ">exportieren"]) {
    await palette.fill(query);
    await expect(alice.page.locator(".palette-option").filter({ hasText: /Drucken oder als PDF sichern|Seite exportieren/ })).toHaveCount(0);
  }
  await alice.page.keyboard.press("Escape");
  await expect(palette).toBeHidden();

  // Bob unlocks and reads it, decrypted in his browser.
  // A reload forgets the keys of the tab (they were unlocked at setup).
  await bob.page.goto(`${origin}/#page=${pageId}`);
  await bob.page.reload();
  await bob.page.getByRole("button", { name: "Entsperren" }).click();
  const unlock = bob.page.getByRole("dialog", { name: "Verschlüsselte Bereiche entsperren" });
  await unlock.getByLabel("Passphrase").fill("falsch falsch falsch");
  await unlock.getByRole("button", { name: "Entsperren" }).click();
  await expect(unlock.getByRole("alert")).toHaveText(/Passphrase stimmt nicht/, { timeout: 20000 });
  await expect(unlock.getByLabel("Passphrase")).toBeFocused();
  await expect(unlock.getByLabel("Passphrase")).toHaveAccessibleDescription(/Passphrase stimmt nicht/);
  await unlock.getByLabel("Passphrase").fill("bob sein langer satz");
  await unlock.getByRole("button", { name: "Entsperren" }).click();
  const editorB = bob.page.locator(".e2ee-editor");
  await expect(editorB).toContainText(`Liebes Tagebuch ${MARKER}`, { timeout: 20000 });

  // Live: Bob types, Alice sees it without reloading – and the other way.
  await editorB.click();
  await bob.page.keyboard.press("End");
  await bob.page.keyboard.type(" und Bob");
  await expect(editorA).toContainText("und Bob", { timeout: 15000 });
  await alice.page.keyboard.press("End");
  await alice.page.keyboard.type(" – Antwort");
  await expect(editorB).toContainText("– Antwort", { timeout: 15000 });
  await expect(bob.page.locator(".save-status")).toHaveText(/Gespeichert/, { timeout: 15000 });
  await expect(alice.page.locator(".save-status")).toHaveText(/Gespeichert/, { timeout: 15000 });

  // An image, encrypted in Alice's browser, shows decrypted for Bob – once
  // loading it works: until then its place says that it failed.
  await bob.page.route("**/api/files/*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"boom"}' }));
  await alice.page.locator(".e2ee-toolbar input[type=file]").setInputFiles(join(process.cwd(), "tests/fixtures/scan.png"));
  await expect(alice.page.locator(".e2ee-file img")).toHaveAttribute("src", /^blob:/, { timeout: 15000 });
  const missing = bob.page.locator(".e2ee-file.failed");
  await expect(missing).toContainText("Das Bild konnte nicht geladen werden.", { timeout: 15000 });
  await bob.page.unroute("**/api/files/*");
  await missing.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(bob.page.locator(".e2ee-file img")).toHaveAttribute("src", /^blob:/, { timeout: 15000 });
  const stored = db.prepare("SELECT name,mime FROM files WHERE page_id=?").get(pageId) as { name: string; mime: string };
  expect(stored).toEqual({ name: "encrypted.bin", mime: "application/octet-stream" });

  // The server hands out no plaintext: page data is empty, exports refuse.
  const data = await (await alice.page.request.get(`${origin}/api/pages/${pageId}`)).json();
  expect(data.html).toBe("");
  expect(data.generation).toBe("e2ee");
  const exported = await alice.page.request.post(`${origin}/api/markdown-export`, { headers: { origin }, data: { pageId, format: "markdown" } });
  expect(exported.status()).toBe(409);
  const sync = await alice.page.request.post(`${origin}/api/command`, {
    headers: { origin },
    data: { action: "document.sync", pageId, generation: "1", update: "" },
  });
  expect(sync.status()).toBe(409);
  // Uploads: only files the browser encrypted.
  const plainUpload = await alice.page.request.post(`${origin}/api/upload`, {
    headers: { origin },
    multipart: { pageId, file: { name: "klartext.txt", mimeType: "text/plain", buffer: Buffer.from(MARKER) } },
  });
  expect(plainUpload.status()).toBe(409);
  const fakeUpload = await alice.page.request.post(`${origin}/api/upload`, {
    headers: { origin },
    multipart: { pageId, purpose: "e2ee", file: { name: "klartext.txt", mimeType: "text/plain", buffer: Buffer.from(MARKER) } },
  });
  expect(fakeUpload.status()).toBe(400);

  // Nothing readable in the database files.
  const updates = db.prepare("SELECT count(*) n FROM e2ee_updates WHERE page_id=?").get(pageId) as { n: number };
  expect(updates.n).toBeGreaterThan(0);
  db.exec("PRAGMA wal_checkpoint(PASSIVE)");
  for (const name of readdirSync(dir).filter((n) => n.startsWith("flowplan.sqlite")))
    expect(readFileSync(join(dir, name)).includes(MARKER), `${name} contains plaintext`).toBe(false);
  for (const name of ["alice ihr langer satz", "bob sein langer satz"])
    for (const file of readdirSync(dir).filter((n) => n.startsWith("flowplan.sqlite"))) expect(readFileSync(join(dir, file)).includes(name)).toBe(false);

  // A space with encrypted titles: the sidebar shows the title, the server
  // stores the placeholder and ciphertext.
  await alice.page.locator(".add-space").click();
  await create.getByLabel("Name").fill("Notizen");
  await create.getByRole("checkbox", { name: "Verschlüsselter Bereich" }).check();
  await create.getByRole("checkbox", { name: "Titel verschlüsseln" }).check();
  await create.getByRole("button", { name: "Bereich erstellen" }).click();
  await expect(create).toBeHidden();
  await alice.page.getByTitle("Seite in Notizen hinzufügen").click();
  const newPage = alice.page.getByRole("dialog", { name: "Neue Seite" });
  const secretTitle = `Passwörter ${MARKER}`;
  await newPage.getByLabel("Name").fill(secretTitle);
  await newPage.getByRole("button", { name: "Seite erstellen" }).click();
  await expect(alice.page.locator(".page-title")).toHaveValue(secretTitle, { timeout: 15000 });
  await expect(alice.page.locator(".sidebar").getByText(secretTitle)).toBeVisible();
  const titled = db.prepare("SELECT p.title,p.title_cipher FROM pages p JOIN spaces s ON s.id=p.space_id WHERE s.name='Notizen'").get() as { title: string; title_cipher: string };
  expect(titled.title).toBe("Verschlüsselte Seite");
  expect(titled.title_cipher).toMatch(/^\{"v":1,"d":"/);
  expect(titled.title_cipher.includes(MARKER)).toBe(false);

  // The keys do not load: that is not the passphrase's fault (#2081).
  await alice.page.route("**/api/e2ee/identity", (route) => route.abort("connectionreset"));
  await alice.page.reload();
  await alice.page.getByTitle("Seite in Notizen hinzufügen").click();
  await newPage.getByLabel("Name").fill("Ohne Verbindung");
  await newPage.getByRole("button", { name: "Seite erstellen" }).click();
  const unlockA = alice.page.getByRole("dialog", { name: "Verschlüsselte Bereiche entsperren" });
  await unlockA.getByLabel("Passphrase").fill("alice ihr langer satz");
  await unlockA.getByRole("button", { name: "Entsperren", exact: true }).click();
  await expect(unlockA.locator("#e2ee-unlock-error")).toBeVisible();
  await expect(unlockA.getByLabel("Passphrase")).not.toHaveAttribute("aria-invalid", "true");
  await alice.page.unroute("**/api/e2ee/identity");
  await unlockA.getByRole("button", { name: "Entsperren", exact: true }).click();
  await expect(unlockA).toBeHidden({ timeout: 20000 });

  // Locking forgets the keys in this tab.
  await bob.page.goto(`${origin}/#settings/account`);
  await bob.page.getByRole("button", { name: "Jetzt sperren" }).click();
  await bob.page.goto(`${origin}/#page=${pageId}`);
  await expect(bob.page.getByRole("button", { name: "Entsperren" })).toBeVisible();
  await bob.page.screenshot({ path: "test-results/e2ee-locked.png" });
  await alice.page.screenshot({ path: "test-results/e2ee-editor.png" });
  db.close();
  await alice.context.close();
  await bob.context.close();
  expect(errors).toEqual([]);
});

test("a new passphrase is typed twice, a new recovery key counts only once it is stored", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "One run covers it.");
  test.setTimeout(120000);
  const dir = dataDir();
  await (await browser.newContext()).request.get(`${origin}/api/bootstrap`);
  const db = new DatabaseSync(join(dir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const workspace = randomUUID();
  db.prepare("INSERT INTO workspaces(id,name) VALUES(?,?)").run(workspace, "Schlüsselwechsel");
  const dora = await person(browser, db, "Dora Tresor", workspace, "owner");
  db.prepare("UPDATE workspaces SET created_by=? WHERE id=?").run(dora.id, workspace);
  // Just signed in: that confirms the change of the keys.
  db.prepare("UPDATE sessions SET authenticated_at=? WHERE user_id=?").run(Date.now(), dora.id);
  const page = dora.page;
  await page.goto(`${origin}/#settings/account`);
  await page.getByRole("button", { name: "Verschlüsselung einrichten" }).click();
  await setUpKeys(page, "dora ihr langer satz");
  const keys = () => db.prepare("SELECT wrapped_private AS passphrase, recovery_wrapped AS recovery FROM e2ee_identities WHERE user_id=?").get(dora.id) as { passphrase: string; recovery: string };
  const before = keys();

  // A slip in the second field changes nothing.
  await page.getByRole("button", { name: "Passphrase ändern" }).click();
  const change = page.getByRole("dialog", { name: "Passphrase ändern" });
  await change.getByLabel("Bisherige Passphrase").fill("dora ihr langer satz");
  await change.getByLabel("Neue Passphrase").fill("dora ihr neuer satz");
  await change.getByLabel("Passphrase wiederholen").fill("dora ihr neuer sazt");
  await change.getByRole("button", { name: "Ändern", exact: true }).click();
  await expect(change.getByText("Die Passphrasen stimmen nicht überein.")).toBeVisible();
  await expect(change.getByLabel("Passphrase wiederholen")).toBeFocused();
  await expect(change.getByLabel("Passphrase wiederholen")).toHaveAccessibleDescription("Die Passphrasen stimmen nicht überein.");
  expect(keys()).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(change).toHaveCount(0);

  // Shown, not stored yet: closed now, the old key still works.
  const renew = page.getByRole("dialog", { name: "Neuer Wiederherstellungsschlüssel" });
  const show = async () => {
    await page.getByRole("button", { name: "Neuen erzeugen" }).click();
    await renew.getByLabel("Passphrase").fill("dora ihr langer satz");
    await renew.getByRole("button", { name: "Erzeugen" }).click();
    await expect(renew.getByTestId("recovery-key")).toHaveText(/^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/, { timeout: 20000 });
  };
  await show();
  await expect(renew.getByRole("button", { name: "Schlüssel ersetzen" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(renew).toHaveCount(0);
  await expect(page.getByText("Nichts geändert: Der bisherige Wiederherstellungsschlüssel gilt weiter.")).toBeVisible();
  expect(keys()).toEqual(before);

  // Kept and ticked: replaced after the confirmation.
  await show();
  await renew.getByRole("checkbox", { name: /sicher aufbewahrt/ }).check();
  await renew.getByRole("button", { name: "Schlüssel ersetzen" }).click();
  await page.getByRole("dialog", { name: "Schlüssel ändern" }).getByRole("button", { name: "Bestätigen" }).click();
  await expect(renew).toHaveCount(0);
  await expect(page.getByText("Der Wiederherstellungsschlüssel wurde ersetzt.")).toBeVisible();
  expect(keys().recovery).not.toBe(before.recovery);
  expect(keys().passphrase).toBe(before.passphrase);
  await dora.context.close();
  db.close();
});

// Folders in encrypted spaces (#1662): files are encrypted in the browser,
// named, opened, moved and versioned there; the server holds no name and no
// content, and a copy into a normal space says what it means first.
test("a folder of an encrypted space holds files the server cannot read", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "One run covers it.");
  test.setTimeout(120000);
  const dir = dataDir();
  await (await browser.newContext()).request.get(`${origin}/api/bootstrap`);
  const db = new DatabaseSync(join(dir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const workspace = randomUUID(),
    open = randomUUID();
  db.prepare("INSERT INTO workspaces(id,name) VALUES(?,?)").run(workspace, "Ordner");
  const { id: userId, page } = await person(browser, db, "Carla Tresor", workspace, "owner");
  db.prepare("UPDATE workspaces SET created_by=? WHERE id=?").run(userId, workspace);
  db.prepare("INSERT INTO spaces(id,workspace_id,name,visibility,owner_id) VALUES(?,?,?,?,?)").run(open, workspace, "Allgemein", "team", userId);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Addresses of decrypted files, and which of them were released.
  await page.addInitScript(() => {
    const seen = { made: [] as string[], released: [] as string[] };
    Object.assign(window, { __blobs: seen });
    const make = URL.createObjectURL.bind(URL),
      release = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (o) => {
      const url = make(o);
      seen.made.push(url);
      return url;
    };
    URL.revokeObjectURL = (url) => (seen.released.push(url), release(url));
  });

  await page.goto(`${origin}/`);
  await page.locator(".add-space").click();
  const create = page.getByRole("dialog", { name: "Bereich hinzufügen" });
  await create.getByLabel("Name").fill("Safe");
  await create.getByRole("checkbox", { name: "Verschlüsselter Bereich" }).check();
  await create.getByRole("button", { name: "Bereich erstellen" }).click();
  await setUpKeys(page, "carla ihr langer satz");
  await create.getByRole("button", { name: "Bereich erstellen" }).click();
  await expect(create).toBeHidden();
  const { id: safe } = db.prepare("SELECT id FROM spaces WHERE workspace_id=? AND name='Safe'").get(workspace) as { id: string };
  const folder = async (spaceId: string, title: string, parentId: string | null = null) => {
    const made = await page.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "page.create", workspaceId: workspace, spaceId, parentId, kind: "folder", title } });
    expect(made.ok(), await made.text()).toBe(true);
    return (await made.json()).id as string;
  };
  const papers = await folder(safe, "Papiere"),
    inner = await folder(safe, "Verträge", papers),
    pdfs = await folder(safe, "PDFs", papers),
    shared = await folder(open, "Für alle");

  await page.goto(`${origin}/#page=${papers}`);
  await expect(page.getByText("Dateien, Namen und Vorschaubilder sind Ende-zu-Ende-verschlüsselt.")).toBeVisible({ timeout: 20000 });
  const name = `Konto-${MARKER}.txt`;
  await page.getByTestId("folder-upload-input").setInputFiles([
    { name, mimeType: "text/plain", buffer: Buffer.from(`Inhalt ${MARKER}`) },
    { name: "Scan.png", mimeType: "image/png", buffer: readFileSync(join(process.cwd(), "tests/fixtures/scan.png")) },
  ]);
  const list = page.getByRole("list", { name: "Unterordner, Seiten und Dateien" });
  const entry = (text: string) => list.getByRole("listitem").filter({ hasText: text });
  await expect(entry(name)).toBeVisible({ timeout: 20000 });
  await expect(entry("Scan.png")).toBeVisible({ timeout: 20000 });
  const stored = db.prepare("SELECT name,mime,cipher FROM files WHERE page_id=?").all(papers) as { name: string; mime: string; cipher: string }[];
  expect(stored).toHaveLength(2);
  for (const row of stored) expect(row).toMatchObject({ name: "encrypted.bin", mime: "application/octet-stream" });
  await page.screenshot({ path: "test-results/e2ee-folder-list.png" });

  // Opened: decrypted here.
  await entry(name).getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("dialog", { name })).toContainText(`Inhalt ${MARKER}`);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Kacheln" }).click();
  await expect(entry("Scan.png").locator(".folder-picture img")).toHaveAttribute("src", /^blob:/, { timeout: 15000 });
  await page.getByRole("button", { name: "Liste", exact: true }).click();
  await entry("Scan.png").getByRole("button", { name: "Scan.png", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Scan.png" }).locator("img")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Scan.png" })).toHaveCount(0);

  // A PDF in the viewer, without what needs the server; nothing is sent.
  const { samplePdf } = await import("../helpers/pdf");
  await page.goto(`${origin}/#page=${pdfs}`);
  await expect(page.getByText("Der Ordner ist leer")).toBeVisible({ timeout: 20000 });
  await page.getByTestId("folder-upload-input").setInputFiles({ name: "Vertrag.pdf", mimeType: "application/pdf", buffer: samplePdf(["Seite eins", "Seite zwei"]) });
  const contract = entry("Vertrag.pdf").getByRole("button", { name: "Vertrag.pdf", exact: true });
  await expect(contract).toBeVisible({ timeout: 20000 });
  const { id: fileId } = db.prepare("SELECT id FROM files WHERE page_id=?").get(pdfs) as { id: string };
  const calls: string[] = [];
  const called = (request: { url(): string; method(): string }) => {
    const { pathname } = new URL(request.url());
    if (/^\/api\/(files|upload|pdf|ocr|ink)/.test(pathname)) calls.push(`${request.method()} ${pathname}`);
  };
  page.on("request", called);
  const viewer = page.getByRole("dialog", { name: "Vertrag.pdf" });
  await contract.click();
  await expect(viewer.getByText("Seite 1 von 2")).toBeVisible({ timeout: 20000 });
  await expect(viewer.locator("canvas").first()).toBeVisible();
  for (const hidden of ["Anmerken", "Lernkarten erstellen", "Umbenennen", "Versionen"]) await expect(viewer.getByRole("button", { name: hidden })).toHaveCount(0);
  const address = await viewer.getByRole("link", { name: "Herunterladen" }).getAttribute("href");
  expect(address).toMatch(/^blob:/);
  const released = () => page.evaluate((url) => (window as unknown as { __blobs: { released: string[] } }).__blobs.released.includes(url!), address);
  expect(await released()).toBe(false);
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect.poll(released).toBe(true);
  // Only the ciphertext was fetched.
  expect(calls).toEqual([`GET /api/files/${fileId}`]);
  // Locked while a PDF is open: the viewer goes, and so does its address.
  await contract.click();
  await expect(viewer.getByText("Seite 1 von 2")).toBeVisible({ timeout: 20000 });
  const second = await viewer.getByRole("link", { name: "Herunterladen" }).getAttribute("href");
  await page.evaluate(() => {
    const now = Date.now;
    Object.assign(window, { __clock: () => (Date.now = now) });
    Date.now = () => now() + 7 * 86_400_000;
  });
  await expect(viewer).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => page.evaluate((url) => (window as unknown as { __blobs: { released: string[] } }).__blobs.released.includes(url!), second)).toBe(true);
  await page.evaluate(() => (window as unknown as { __clock: () => void }).__clock());
  await page.locator(".e2ee-gate").getByRole("button", { name: "Entsperren" }).click();
  const unlock = page.getByRole("dialog", { name: "Verschlüsselte Bereiche entsperren" });
  await unlock.getByLabel("Passphrase").fill("carla ihr langer satz");
  await unlock.getByRole("button", { name: "Entsperren", exact: true }).click();
  await expect(contract).toBeVisible({ timeout: 20000 });
  page.off("request", called);
  await page.goto(`${origin}/#page=${papers}`);
  await expect(entry(name)).toBeVisible({ timeout: 20000 });

  // Renamed, a new version, and the earlier one restored.
  const actions = async (file: string, item: string, more = false) => {
    await entry(file).getByRole("button", { name: `Aktionen für ${file}` }).click();
    if (more) await page.getByRole("menuitem", { name: /^Mehr( …)?$/ }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  await actions(name, "Umbenennen");
  const rename = page.getByRole("dialog", { name: "Wie soll die Datei heißen?" });
  await rename.getByRole("textbox").fill(`Bank-${MARKER}`);
  await rename.getByRole("button", { name: "Umbenennen" }).click();
  const renamed = `Bank-${MARKER}.txt`;
  await expect(entry(renamed)).toBeVisible();
  await page.getByTestId("encrypted-version-input").evaluate((input) => input.addEventListener("click", (e) => e.preventDefault()));
  await actions(renamed, "Neue Version hochladen …", true);
  await page.getByTestId("encrypted-version-input").setInputFiles({ name: "neu.txt", mimeType: "text/plain", buffer: Buffer.from("Zweiter Stand") });
  await expect.poll(() => (db.prepare("SELECT max(version) v FROM files WHERE page_id=?").get(papers) as { v: number }).v, { timeout: 15000 }).toBe(2);
  await actions(renamed, "Versionen …", true);
  const versions = page.getByRole("dialog", { name: "Versionen" });
  await expect(versions.getByRole("listitem")).toHaveCount(2);
  await versions.getByRole("button", { name: "Version 1 wiederherstellen" }).click();
  await expect(versions.getByRole("listitem")).toHaveCount(3, { timeout: 15000 });
  await page.keyboard.press("Escape");
  await expect(versions).toBeHidden();
  await entry(renamed).getByRole("button", { name: renamed, exact: true }).click();
  await expect(page.getByRole("dialog", { name: renamed })).toContainText(`Inhalt ${MARKER}`);
  await page.keyboard.press("Escape");

  // Within the space nothing is asked; out of it the dialog says it.
  const choose = async (title: string) => {
    await page.getByRole("dialog").getByLabel("Ordner suchen").fill(title);
    await page.getByRole("option").filter({ hasText: title }).first().click();
  };
  await actions("Scan.png", "Verschieben …");
  await choose("Verträge");
  await page.getByRole("dialog").getByRole("button", { name: "Verschieben", exact: true }).click();
  await expect(entry("Scan.png")).toBeHidden();
  expect(db.prepare("SELECT count(*) n FROM files WHERE page_id=?").get(inner)).toEqual({ n: 1 });
  expect(readFilesWith(dir, MARKER)).toEqual([]);
  await actions(renamed, "In Ordner kopieren …", true);
  await choose("Für alle");
  await expect(page.getByRole("dialog")).toContainText("danach lesbar gespeichert");
  await page.screenshot({ path: "test-results/e2ee-folder-copy.png" });
  await page.getByRole("dialog").getByRole("button", { name: "Kopieren", exact: true }).click();
  await expect.poll(() => db.prepare("SELECT name FROM files WHERE page_id=?").get(shared), { timeout: 15000 }).toEqual({ name: renamed });

  // Into the trash, named there while unlocked, and back.
  await actions(renamed, "In den Papierkorb");
  await expect(entry(renamed)).toBeHidden();
  await page.goto(`${origin}/#trash`);
  await expect(page.getByRole("region", { name: "Gelöschte Dateien" })).toContainText(renamed);
  await page.getByRole("region", { name: "Gelöschte Dateien" }).getByRole("button", { name: "Wiederherstellen" }).click();
  await page.goto(`${origin}/#page=${papers}`);
  await expect(entry(renamed)).toBeVisible({ timeout: 15000 });

  // The server's own ways refuse the folder.
  expect((await page.request.get(`${origin}/api/pages/${papers}/zip`)).status()).toBe(409);
  const plain = await page.request.post(`${origin}/api/upload`, { headers: { origin }, multipart: { pageId: papers, file: { name: "klartext.txt", mimeType: "text/plain", buffer: Buffer.from("x") } } });
  expect(plain.status()).toBe(409);
  expect(errors).toEqual([]);
  db.close();
});
// The database files that hold a text in the clear.
function readFilesWith(dir: string, text: string) {
  return readdirSync(dir).filter((n) => n.startsWith("flowplan.sqlite") && readFileSync(join(dir, n)).includes(text));
}
