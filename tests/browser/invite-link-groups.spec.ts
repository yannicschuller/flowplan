import { test, expect, type Browser } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";
import { bootstrapId } from "../helpers/bootstrap-result";

// Groups that come with an invite link (#861): the owner picks a group in
// "Einladungslink erstellen", the list names it, and a second account that
// opens the link signed in joins the workspace and the group.
test("an invite link with a group adds whoever joins to the group", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "One account pair is enough.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const person = (name: string) => {
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `ilg:${uid}`, name, `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
    return { uid, token };
  };
  const owner = person("Gerda Gruppe"),
    joiner = person("Jonas Join");
  const open = async (b: Browser, session: string) => {
    const context = await b.newContext({ locale: "de-DE", storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] } });
    await context.addCookies([{ name: "flowplan_session", value: session, url: origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    return { context, page, errors };
  };
  const o = await open(browser, owner.token);
  const j = await open(browser, joiner.token);
  try {
    await o.page.goto(`${origin}/#home`);
    await expect(o.page.locator(".workspace-switch").first()).toBeAttached({ timeout: 30_000 });
    const boot = await (await o.page.request.get("/api/bootstrap")).json();
    const wid = bootstrapId(boot.workspace);
    const name = `Gruppenteam ${Date.now()}`;
    const command = async <Input extends { action: string }>(data: Input) => {
      const response = await o.page.request.post("/api/command", { headers: { origin }, data: { workspaceId: wid, ...data } });
      expect(response.ok()).toBe(true);
      return await response.json();
    };
    await command({ action: "workspace.update", name });
    const design = createdResult(await command({ action: "group.create", name: "Design" })).id;
    await command({ action: "group.create", name: "Support" });

    // Owner: a link for editors with the group "Design".
    // Loaded afresh at that address, not a change of the hash and a reload:
    // a hash changed while the start page still hydrates is undone by
    // Next.js, the reload then opened the start page again, and the click
    // below waited for its button until the test timed out (#1214).
    await o.page.goto("about:blank");
    await o.page.goto(`${origin}/#settings/members`);
    await o.page.getByRole("button", { name: "Einladungslink erstellen" }).click();
    const sheet = o.page.getByRole("dialog", { name: "Einladungslink erstellen" });
    const groups = sheet.getByRole("group", { name: "Gruppen" });
    await expect(groups.getByRole("checkbox")).toHaveCount(2);
    await groups.getByRole("checkbox", { name: "Design" }).check();
    await sheet.getByRole("button", { name: "Link erstellen" }).click();
    const urlField = sheet.locator("#invite-link-url");
    await expect(urlField).toHaveValue(/\/\?join=[A-Za-z0-9_-]{43}$/, { timeout: 15_000 });
    const link = await urlField.inputValue();
    await sheet.getByRole("button", { name: "Fertig" }).click();
    const item = o.page.locator("[data-invite-link]");
    await expect(item).toHaveCount(1);
    await expect(item.locator("[data-invite-groups]")).toHaveText("Gruppe: Design");

    // The second account opens the link signed in and is in the workspace and the group.
    await j.page.goto(link);
    await expect.poll(async () => (await (await j.page.request.get("/api/bootstrap")).json()).workspaces.map((w: { id: string }) => w.id), { timeout: 60_000 }).toContain(wid);
    expect(db.prepare("SELECT role FROM members WHERE workspace_id=? AND user_id=?").get(wid, joiner.uid)).toEqual({ role: "editor" });
    expect(db.prepare("SELECT group_id FROM group_members WHERE user_id=?").all(joiner.uid)).toEqual([{ group_id: design }]);

    // The owner sees the join in the list.
    await o.page.reload();
    await expect(item.locator("[data-invite-link-uses]")).toContainText("1 Beitritte", { timeout: 30_000 });
    expect([...o.errors, ...j.errors]).toEqual([]);
  } finally {
    await o.context.close();
    await j.context.close();
    db.close();
  }
});
