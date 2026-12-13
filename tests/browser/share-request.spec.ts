import { test, expect, type Browser, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";

// "Zugang für jemanden anfragen" (#528, modules/workspaces/share-requests.ts) end to end:
// a reader asks in the Share dialog for read access for a third person, the
// owner approves in the inbox, the third person has the page and the
// reader hears the outcome.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

const database = () => {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR || join(process.cwd(), "data"), "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  return d;
};
// An account with a confirmed address and a session.
function account(d: DatabaseSync, name: string) {
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex"),
    email = `${name.toLowerCase()}-${uid.slice(0, 8)}@example.test`;
  d.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `request:${uid}`, name, email, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  return { id: uid, name, email, token };
}
async function as(browser: Browser, token: string) {
  const context = await browser.newContext({ locale: "de-DE" });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.setItem("flowplan-offline-offer", "never");
    } catch {}
  });
  return page;
}
const post = async <Input extends { action: string }>(page: Page, data: Input) => {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return await response.json();
};

test("a reader asks for access for someone, the owner approves in the inbox, the person has the page", async ({ browser }, testInfo) => {
  // Three people in three browsers: more than the default minute on a busy runner.
  test.setTimeout(120_000);
  const mobile = testInfo.project.name === "mobile";
  const d = database();
  const ada = account(d, "Ada"),
    rita = account(d, "Rita"),
    sam = account(d, "Sam");
  d.close();
  const errors: string[] = [];
  const owner = await as(browser, ada.token);
  owner.on("pageerror", (e) => errors.push(e.message));
  const workspace = createdResult(await post(owner, { action: "workspace.create", name: `Familie ${testInfo.project.name}` })).id;
  const boot = await (await owner.request.get(`/api/bootstrap?workspace=${workspace}`)).json();
  const title = `Reiseversicherung ${Date.now()}`;
  const pageId = createdResult(await post(owner, { action: "page.create", workspaceId: workspace, spaceId: boot.spaces[0].id, title, kind: "document" })).id;
  // Rita is a member who may only read this page.
  const db = database();
  db.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)").run(workspace, rita.id, "viewer");
  db.close();
  await post(owner, { action: "grant.set", workspaceId: workspace, resourceId: pageId, userId: rita.id, role: "viewer" });

  // Rita asks in the Share dialog.
  const reader = await as(browser, rita.token);
  reader.on("pageerror", (e) => errors.push(e.message));
  await reader.goto(`/#page=${pageId}`);
  await expect(reader.locator("main")).toContainText(title);
  if (mobile) {
    await reader.getByRole("button", { name: "Seitenaktionen" }).click();
    await reader.getByRole("menuitem", { name: "Teilen" }).click();
  } else await reader.getByRole("button", { name: "Teilen" }).first().click();
  const dialog = reader.getByRole("dialog", { name: "Seite teilen" });
  await expect(dialog.getByText("Zugang für jemanden anfragen")).toBeVisible();
  // Readers add nobody themselves.
  await expect(dialog.getByRole("button", { name: "Hinzufügen" })).toHaveCount(0);
  await dialog.getByLabel("E-Mail-Adresse der Person, für die du anfragst").fill(sam.email);
  await dialog.getByLabel("Nachricht an die, die entscheiden (optional)").fill("Er reist nächste Woche.");
  await dialog.getByRole("button", { name: "Anfrage senden" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Angefragt für" })).toBeVisible();
  await expect(dialog.locator(".sh-request-mine")).toContainText(sam.email);
  // A second one, decided in the Share dialog below.
  const zoe = `zoe-${Date.now()}@example.test`;
  await dialog.getByLabel("E-Mail-Adresse der Person, für die du anfragst").fill(zoe);
  await dialog.getByRole("button", { name: "Anfrage senden" }).click();
  await expect(dialog.locator(".sh-request-mine")).toContainText(zoe);
  await reader.screenshot({ path: `test-results/share-request-${testInfo.project.name}-ask.png` });
  await dialog.getByRole("button", { name: "Fertig" }).click();
  await expect(dialog).toHaveCount(0);

  // Ada approves in her inbox.
  await owner.goto(`/#inbox`);
  const item = owner.locator(".notification-item").filter({ hasText: sam.email });
  await expect(item).toContainText("Rita");
  await expect(item).toContainText("Er reist nächste Woche.");
  await owner.screenshot({ path: `test-results/share-request-${testInfo.project.name}-inbox.png` });
  await item.getByRole("button", { name: `Zugang für ${sam.email} genehmigen` }).click();
  await expect(item).toHaveCount(0);
  // The other request opens the page's Share dialog, where Ada declines it.
  await owner.locator(".notification-item").filter({ hasText: zoe }).locator(".notification-row").click();
  const owners = owner.getByRole("dialog", { name: "Seite teilen" });
  const request = owners.locator(".sh-request").filter({ hasText: zoe });
  await expect(request).toContainText("Angefragt von Rita");
  await owner.screenshot({ path: `test-results/share-request-${testInfo.project.name}-dialog.png` });
  await request.getByRole("button", { name: `Anfrage für ${zoe} ablehnen` }).click();
  await expect(request).toHaveCount(0);
  // Sam is in the list now, with the grant of the approval.
  await expect(owners.locator(".sh-people")).toContainText(sam.email);

  // Sam has the page – and nothing else of the workspace.
  const third = await as(browser, sam.token);
  third.on("pageerror", (e) => errors.push(e.message));
  const theirs = await (await third.request.get(`/api/bootstrap?workspace=${workspace}`)).json();
  expect(theirs.workspace.id).toBe(workspace);
  expect(theirs.pages.map((p: { title: string }) => p.title)).toEqual([title]);
  await third.goto(`/#page=${pageId}`);
  await expect(third.locator("main")).toContainText(title);

  // Rita hears it, and her request is no longer open.
  // The decline is saved after the dialog drops the request: the inbox may
  // be read before its notice exists, so it is opened again until both are there.
  await expect(async () => {
    await reader.goto(`/#inbox`);
    await reader.reload();
    await expect(reader.locator(".notification-item").filter({ hasText: "hat deine Zugangsanfrage genehmigt" })).toBeVisible({ timeout: 3000 });
    await expect(reader.locator(".notification-item").filter({ hasText: "hat deine Zugangsanfrage abgelehnt" })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
  expect(errors).toEqual([]);
});
