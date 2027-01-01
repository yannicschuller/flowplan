import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { openRecord } from "./phone-record";

// Replies to requesters by e-mail (#1093): a record of a database fed by an
// inbound address with replies on shows "Intern | Antwort an Anfragende"
// above its comment box (Intern by default); a sent reply and a received
// answer carry their marks, the answer offers the whole mail. With outgoing
// mail on the server (SMTP_HOST and INBOUND_MAIL_DOMAIN) the reply is sent
// from the box; without it the choice shows but can't be taken.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  return { boot, command };
}

test("reply to requester: the choice above the comment box, marks of sent replies and received answers", async ({ page }, testInfo) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await setup(page);
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Service desk ${testInfo.project.name} ${Date.now()}`, kind: "database" });
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Drucker im 2. Stock offline" } });
  // What an owner's inbound address with replies on sets up (the demo
  // account may not create inbound addresses).
  const sqlite = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  try {
    const fields = JSON.parse((sqlite.prepare("SELECT fields FROM databases WHERE page_id=?").get(db.id) as { fields: string }).fields);
    sqlite.prepare("UPDATE databases SET fields=?,version=version+1 WHERE page_id=?").run(JSON.stringify([...fields, { id: "req", name: "Anfragende Person", type: "email" }]), db.id);
    const cells = JSON.parse((sqlite.prepare("SELECT cells FROM rows WHERE id=?").get(row.id) as { cells: string }).cells);
    sqlite.prepare("UPDATE rows SET cells=?,version=version+1 WHERE id=?").run(JSON.stringify({ ...cells, req: "kim@customer.example" }), row.id);
    sqlite
      .prepare("INSERT INTO inbound_addresses(id,workspace_id,page_id,label,token,secret,senders,created_by,created_at,replies,requester_field) VALUES(?,?,?,?,?,'',?,?,?,1,'req')")
      .run(randomUUID(), boot.workspace.id, db.id, "Support", `t${randomUUID().replace(/-/g, "")}`.slice(0, 32), JSON.stringify(["customer.example"]), boot.user.id, Date.now());
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString().slice(0, 19).replace("T", " ");
    sqlite
      .prepare("INSERT INTO comments(id,page_id,row_id,author_id,body,created_at,locked_at,kind) VALUES(?,?,?,?,?,?,?,'external_reply')")
      .run(randomUUID(), db.id, row.id, boot.user.id, "Hallo Kim, wir schauen uns das an.", at(30), at(30));
    sqlite
      .prepare("INSERT INTO comments(id,page_id,row_id,author_id,body,created_at,locked_at,kind,external_from,mail_original) VALUES(?,?,?,NULL,?,?,?,'external_answer',?,?)")
      .run(randomUUID(), db.id, row.id, "Danke, jetzt geht es wieder!", at(10), at(10), "kim@customer.example", "Danke, jetzt geht es wieder!\n\nAm Montag schrieb Service:\n> Hallo Kim, wir schauen uns das an.");
  } finally {
    sqlite.close();
  }
  const status = await (await page.request.get(`/api/pages/${db.id}/rows/${row.id}/requester`)).json();
  expect(status).toMatchObject({ enabled: true, requesters: ["kim@customer.example"], mayReply: true });

  await page.goto(`/#page=${db.id}&row=${row.id}&full=1`);
  const record = openRecord(page);
  const kind = record.locator(".record-comment-kind");
  await expect(kind).toBeVisible({ timeout: LOAD });
  await expect(kind.getByRole("button", { name: "Intern" })).toHaveAttribute("aria-pressed", "true");
  // The marks; the answer is locked and offers the whole mail.
  const reply = record.locator(".comment").filter({ hasText: "wir schauen uns das an" }).first();
  await expect(reply).toContainText("Per E-Mail an Anfragende");
  const answer = record.locator(".comment").filter({ hasText: "jetzt geht es wieder" });
  await expect(answer).toContainText("Extern · per E-Mail");
  await expect(answer).toContainText("kim@customer.example");
  await expect(answer.getByRole("button", { name: "Kommentar bearbeiten" })).toHaveCount(0);
  await answer.getByText("Ganze E-Mail anzeigen").click();
  await expect(answer.locator(".comment-mail-original pre")).toContainText("Am Montag schrieb Service");

  const choose = kind.getByRole("button", { name: "Antwort an Anfragende" });
  if (status.mail) {
    await choose.click();
    await expect(record.locator(".record-comment-reply-note")).toContainText("kim@customer.example");
    await record.getByRole("textbox", { name: "Kommentar" }).click();
    await page.keyboard.type("Der Techniker kommt morgen um 9 Uhr.");
    await page.screenshot({ path: `test-results/requester-reply/${testInfo.project.name}-reply.png` });
    await record.getByRole("button", { name: "Per E-Mail senden" }).click();
    const sent = record.locator(".comment").filter({ hasText: "Der Techniker kommt morgen" });
    await expect(sent).toContainText("Per E-Mail an Anfragende", { timeout: LOAD });
    const data = await (await page.request.get(`/api/pages/${db.id}`)).json();
    expect(data.comments.find((c: { body: string }) => c.body.includes("Techniker"))).toMatchObject({ kind: "external_reply", locked: true });
  } else {
    await expect(choose).toBeDisabled();
    // Why not is written there, not only in a tooltip (#2025).
    await expect(record.locator(".record-comment-reply-note")).toBeVisible();
    await expect(record.locator(".record-comment-reply-note")).not.toBeEmpty();
    await page.screenshot({ path: `test-results/requester-reply/${testInfo.project.name}-internal.png` });
  }
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: db.id });
});
