import { test, expect } from "@playwright/test";
import { pageErrors } from "./engines";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// The link of a message far back (a reminder, a notification, a copied link)
// loads what is around it. The list ended there, about 24 messages later,
// without a word, and what was written then stood right below the old ones.
test("from a linked message far back one gets to the newest, and a message written there stands after it", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(180_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const person = (name: string) => {
    const uid = randomUUID();
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `linked:${uid}`, name, `${uid}@example.test`, Date.now());
    return uid;
  };
  const lena = person("Lena Link"),
    ben = person("Ben Bote"),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), lena, "[]", Date.now() + 600000);
  const context = await browser.newContext({ locale: "de-DE", storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] } });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  const errors = pageErrors(page);
  // Read marks this page sends.
  const read: number[] = [];
  page.on("request", (r) => {
    const body = r.method() === "POST" && r.url().endsWith("/api/command") ? r.postData() || "" : "";
    if (body.includes('"chat.read"')) read.push(JSON.parse(body).seq);
  });
  try {
    await page.goto(`${origin}/#home`);
    await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const wid = boot.workspace.id as string;
    expect((await page.request.post("/api/command", { headers: { origin }, data: { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] } })).ok()).toBe(true);
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(wid, ben, "editor");
    const { channels } = await (await page.request.get(`/api/chat/channels?workspace=${wid}`)).json();
    const channel = channels.find((c: { general: boolean }) => c.general).id as string;
    // 160 messages of Ben's, a second apart.
    const ids: string[] = Array.from({ length: 160 }, () => randomUUID());
    const now = Date.now();
    db.exec("BEGIN IMMEDIATE");
    const add = db.prepare("INSERT INTO chat_messages(id,channel_id,seq,author_id,text,created_at) VALUES(?,?,?,?,?,?)");
    ids.forEach((id, i) => add.run(id, channel, i + 1, ben, `Meldung ${i + 1}`, now - (ids.length - i) * 1000));
    db.prepare("UPDATE chat_channels SET last_seq=?,last_message_at=? WHERE id=?").run(ids.length, now, channel);
    db.exec("COMMIT");

    const open = async () => {
      await page.goto("about:blank");
      await page.goto(`${origin}/#chat/${channel}/${ids[39]}`);
      await expect(message(40)).toBeInViewport({ timeout: 60_000 });
    };
    const list = page.locator(".chat-main .chat-messages");
    const message = (n: number) => list.locator(`[data-chat-message="${ids[n - 1]}"]`);
    const shown = () => list.locator("[data-chat-message]").evaluateAll((all) => all.map((el) => el.getAttribute("data-chat-message")));

    await open();
    // The newest is not there yet: nothing is read, and the linked one stays.
    await page.waitForTimeout(1200);
    await expect(message(40)).toBeInViewport();
    await expect(message(160)).toHaveCount(0);
    expect(read).toEqual([]);
    // Down to the newest, with none left out.
    await list.hover();
    await expect(async () => {
      await page.mouse.wheel(0, 2000);
      await expect(message(160)).toBeInViewport({ timeout: 400 });
    }).toPass({ timeout: 60_000 });
    const down = await shown();
    expect(down).toEqual(ids.slice(ids.indexOf(down[0]!)));
    await expect.poll(() => read, { timeout: 15_000 }).toEqual([160]);

    // The conversation itself, opened from there, shows its end.
    await open();
    await page.goto(`${origin}/#chat/${channel}`);
    await expect(message(160)).toBeInViewport({ timeout: 20_000 });

    // The button back leads there at once; what was not loaded yet is not new.
    await open();
    const back = page.locator(".chat-latest-button");
    await expect(back).toHaveText("Zur neuesten Nachricht");
    await back.click();
    await expect(message(160)).toBeInViewport({ timeout: 20_000 });
    await expect(back).toHaveCount(0);

    // Written from the linked message: on to the newest ones, below them.
    await open();
    const field = page.getByRole("textbox", { name: "Nachricht an #Allgemein" });
    await field.fill("Von weiter hinten");
    await field.press("Enter");
    const mine = list.locator("[data-chat-message]").filter({ hasText: "Von weiter hinten" });
    await expect(message(160)).toBeVisible({ timeout: 20_000 });
    await expect(mine).toBeInViewport();
    await expect(mine).toHaveCount(1);
    const jumped = await shown();
    const own = await mine.getAttribute("data-chat-message");
    expect(jumped).toEqual([...ids.slice(ids.indexOf(jumped[0]!)), own]);

    // More unread than one page holds: the "Neu" line stands above the first
    // unread message all the same, and the conversation opens there.
    // (The own message is read with being sent; the page says so only when it
    // had not marked the others yet.)
    const stored = () => (db.prepare("SELECT read_seq FROM chat_reads WHERE channel_id=? AND user_id=?").get(channel, lena) as { read_seq: number }).read_seq;
    await expect.poll(stored, { timeout: 15_000 }).toBe(161);
    await page.goto("about:blank");
    db.prepare("UPDATE chat_reads SET read_seq=100 WHERE channel_id=? AND user_id=?").run(channel, lena);
    await page.goto(`${origin}/#chat/${channel}`);
    const line = list.locator(".chat-new-line");
    await expect(line).toBeInViewport({ timeout: 60_000 });
    await expect(message(101)).toBeInViewport();
    const below = await line.evaluate((el) => {
      const next = el.nextElementSibling!;
      return (next.matches("[data-chat-message]") ? next : next.querySelector("[data-chat-message]"))?.getAttribute("data-chat-message");
    });
    expect(below).toBe(ids[100]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    db.close();
  }
});
