// The "Service-Desk" template's workflow (#1092): "Bei Gelöst: Antwort an
// Anfragende" is made as a draft, and once activated the node
// "Antwort an Anfragende" (action.record.reply, modules/workflows/nodes/
// records.ts) answers the requester of a solved ticket through the reply
// path of #1093 – as the person who activated it, with their rights; a
// ticket without a requester address, or whose address never wrote in, is
// skipped with a warning; without replies on the step fails.
import { z } from "zod";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-service-desk-1092-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.INBOUND_MAIL_DOMAIN = "mail.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <desk@example.test>";
const { run, one, all, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { setMailSender, flushMailQueue } = await import("../modules/notifications/mail");
const { drainWorkflows } = await import("../modules/workflows/queue");
const { nodeSpec } = await import("../modules/workflows/catalog");
const inbound = await import("../modules/capture/inbound-mail");
const { REPLY_UNKNOWN } = await import("../modules/capture/requester-mail");

const sent: { to: string; subject: string; text: string; replyTo?: string }[] = [];
setMailSender(async (m) => {
  sent.push(z.object({ to: z.string(), subject: z.string(), text: z.string(), replyTo: z.string().optional() }).parse(m));
});
after(() => {
  setMailSender(undefined);
  delete process.env.INBOUND_MAIL_DOMAIN;
  delete process.env.SMTP_HOST;
});
const flush = async () => {
  await new Promise((r) => setTimeout(r, 30));
  await flushMailQueue(Date.now() + 1000);
  const out = [...sent];
  sent.length = 0;
  return out;
};
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false } satisfies Identity;
}
const owner = await user("Olga Owner"),
  reader = await user("Rita Reader");
const wid = await createWorkspace(owner.id, "Service");
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const act = async <Input extends { action: string }>(body: Input, who = owner): Promise<any> => await command(who, body);

const { id: start } = await withContentLocale("de", () => act({ action: "page.create", workspaceId: wid, spaceId: space, title: "", kind: "document", starterTemplate: "serviceDesk" }));
const tickets = (await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND kind='database' ORDER BY position", start))!.id;
const flow = (await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND kind='workflow'", start))!.id;
const version = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;
const ticket = async (cells: Record<string, JsonValue>) => z.string().parse((await act({ action: "row.create", pageId: tickets, cells: { status: "Neu", ...cells } })).id);
const setStatus = async (rid: string, status: string) => await act({ action: "row.update", pageId: tickets, rowId: rid, version: await version(rid), cells: { status } });
const runs = async () => await all<{ status: string; error: string | null }>("SELECT status,error FROM workflow_runs WHERE page_id=? ORDER BY created_at,seq", flow);
const replies = async (rid: string) => await all<{ body: string; kind: string; author_id: string }>("SELECT body,kind,author_id FROM comments WHERE row_id=? AND kind='external_reply'", rid);

test("the node: settings, check and catalogue", async () => {
  const spec = nodeSpec("action.record.reply")!;
  assert.equal(spec.category, "records");
  assert.equal(spec.inline, false);
  assert.deepEqual(spec.name, ["Antwort an Anfragende", "Reply to requester"]);
  assert.deepEqual(spec.config.parse({}), { record: "", message: "" });
  // An empty text and no record to answer are errors of the check.
  const page = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "workflow", title: "Leer" })).id;
  const node = (nid: string, type: string, config: Record<string, JsonValue>) => ({ id: nid, type, typeVersion: 1, label: type.split(".").pop()!, note: "", position: { x: 0, y: 0 }, disabled: false, config });
  const saved = await act({
    action: "workflow.draft",
    pageId: page,
    graph: { nodes: [node("n_manual1", "trigger.manual", { inputs: [] }), node("n_reply01", "action.record.reply", { message: " " })], edges: [{ id: "e_1", from: { node: "n_manual1", port: "out" }, to: { node: "n_reply01", port: "in" } }] },
  });
  const codes = z.array(z.looseObject({ code: z.string() })).parse(saved.issues).map((i) => i.code);
  assert.ok(codes.includes("no_reply_text"), codes.join());
  assert.ok(codes.includes("no_record_trigger"), codes.join());
});

test("a draft: solving a ticket sends nothing until the workflow is activated", async () => {
  const state = await one<{ status: string }>("SELECT status FROM workflows WHERE page_id=?", flow);
  assert.equal(state!.status, "draft");
  await act({ action: "inbound.save", workspaceId: wid, pageId: tickets, label: "Support", senders: ["@customer.test"], replies: true });
  const rid = await ticket({ title: "Drucker kaputt", requester: "kim@customer.test" });
  await setStatus(rid, "Gelöst");
  await drainWorkflows();
  assert.deepEqual(await runs(), []);
  assert.equal((await flush()).length, 0);
  assert.deepEqual(await replies(rid), []);
});

test("activated: a solved ticket answers its requester through the reply path, as the activating person", async () => {
  const result = await act({ action: "workflow.activate", pageId: flow });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  // Kim wrote to the support address before: her address is known.
  const token = (await one<{ token: string }>("SELECT token FROM inbound_addresses WHERE page_id=?", tickets))!.token;
  const mailed = await inbound.receiveInboundMail(token, { from: "kim@customer.test", to: ["inbox@example.test"], subject: "Drucker", text: "Hallo", html: "", messageId: "<kim-1@customer.test>", date: null, attachments: [] });
  assert.equal(mailed.status, "stored");
  await flush();
  const rid = await ticket({ title: "VPN geht nicht", requester: "kim@customer.test" });
  const number = (await one<{ number: number }>("SELECT number FROM rows WHERE id=?", rid))!.number;
  await flush();
  await setStatus(rid, "In Arbeit");
  await drainWorkflows();
  assert.equal((await flush()).length, 0, "only “Gelöst” triggers it");
  await setStatus(rid, "Gelöst");
  await drainWorkflows();
  const out = await flush();
  assert.equal(out.length, 1);
  assert.equal(out[0].to, "kim@customer.test");
  assert.equal(out[0].subject, `[SD-${number}] VPN geht nicht`);
  assert.match(out[0].replyTo || "", /^inbox\+[a-z2-7]{32}-sd-\d+@mail\.example\.test$/i);
  assert.match(out[0].text, /deine Anfrage „VPN geht nicht“ ist gelöst/);
  const [reply] = await replies(rid);
  assert.equal(reply.author_id, owner.id);
  assert.match(reply.body, /VPN geht nicht/);
  assert.equal((await runs()).at(-1)!.status, "succeeded");
});

test("a ticket without a requester address is skipped; nothing goes out", async () => {
  const rid = await ticket({ title: "Intern angelegt" });
  await setStatus(rid, "Gelöst");
  await drainWorkflows();
  assert.equal((await runs()).at(-1)!.status, "succeeded");
  assert.equal((await flush()).length, 0);
  assert.deepEqual(await replies(rid), []);
});

test("a ticket whose address never wrote in is skipped with a warning in the run log; nothing goes out", async () => {
  const rid = await ticket({ title: "Am Telefon", requester: "mallory@evil.test" });
  await setStatus(rid, "Gelöst");
  await drainWorkflows();
  assert.equal((await runs()).at(-1)!.status, "succeeded");
  assert.equal((await flush()).length, 0);
  assert.deepEqual(await replies(rid), []);
  const steps = await all<{ input: string; output: string }>(
    "SELECT s.input,s.output FROM workflow_steps s JOIN workflow_runs r ON r.id=s.run_id WHERE r.page_id=? AND s.output LIKE '%\"sent\":0%'",
    flow,
  );
  assert.ok(steps.some((s) => (JSON.parse(s.input).warnings || []).includes(REPLY_UNKNOWN)), JSON.stringify(steps));
  assert.doesNotMatch(JSON.stringify(steps.map((s) => JSON.parse(s.input).warnings)), /mallory/);
});

test("the runner's rights count: a reader can't activate it, and without replies on the step fails", async () => {
  const refused = await act({ action: "workflow.activate", pageId: flow }, reader).then(
    (r: { ok: boolean }) => r.ok,
    () => false,
  );
  assert.equal(refused, false);
  await run("UPDATE inbound_addresses SET replies=0 WHERE page_id=?", tickets);
  const rid = await ticket({ title: "Ohne Antworten", requester: "kim@customer.test" });
  await setStatus(rid, "Gelöst");
  await drainWorkflows();
  const last = (await runs()).at(-1)!;
  assert.equal(last.status, "failed");
  assert.equal((await flush()).length, 0);
});

test("where workflows are switched off the template leaves the workflow out, its name stays as text", async () => {
  process.env.FLOWPLAN_WORKFLOWS = "off";
  try {
    const { id: other } = await withContentLocale("de", () => act({ action: "page.create", workspaceId: wid, spaceId: space, title: "", kind: "document", starterTemplate: "serviceDesk" }));
    assert.equal(await one("SELECT 1 FROM pages WHERE parent_id=? AND kind='workflow'", other), undefined);
    const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", other))!.html;
    assert.doesNotMatch(html, /#page=@/);
    assert.ok(html.includes("Bei Gelöst: Antwort an Anfragende"));
    assert.equal((await all("SELECT id FROM pages WHERE parent_id=? AND kind='database'", other)).length, 3);
  } finally {
    delete process.env.FLOWPLAN_WORKFLOWS;
  }
});
