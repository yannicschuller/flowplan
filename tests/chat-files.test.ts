// Files uploaded straight into a conversation (#951, modules/chat/chat-files.ts):
// stored for the conversation (no page), readable before sending only by
// who uploaded them and afterwards by whoever may read the conversation,
// listed in the media library for them, deleted with their message (and the
// conversation, the retention, unsent ones after a day), counted against the
// workspace's quota, refused in encrypted spaces, exported with the
// channels, and taken along by an account merge.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isZodRejection, rejectionStatus } from "./helpers/rejection";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-files-"));
const { id, one, run, transaction } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const chat = { ...(await import("../modules/chat/chat")), ...(await import("../modules/chat/chat-access")), ...(await import("../modules/chat/chat-messages")) };
const files = await import("../modules/chat/chat-files");
const { readableFile } = await import("../modules/files/file-access");
const { acceptUpload, checkUploadStart } = await import("../modules/databases/upload-request");
const { mediaLibrary } = await import("../modules/files/media-library");
const { workspaceBytes } = await import("../modules/instance/workspace-quota");
const { uploadPath } = await import("../modules/platform/storage");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");

async function account(name: string, admin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: admin, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(as: Identity, input: Input) => await api.command(as, input);
const status = async <T>(fn: () => T) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? (isZodRejection(e) ? 400 : "Missing rejection status");
  }
};
const olga = await account("Olga"),
  ed = await account("Ed"),
  vera = await account("Vera"),
  gus = await account("Gus"),
  out = await account("Olaf"),
  admin = await account("Admin", true);
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
const general = async (as: Identity, spaceId = team) => (await chat.listChannels(as, wid)).channels.find((c) => c.general && c.spaceId === spaceId)!;

const fields = (entries: Record<string, string>) => {
  const map = new Map(Object.entries(entries));
  return { get: (n: string) => map.get(n), has: (n: string) => map.has(n) };
};
let counter = 0;
async function upload(as: Identity, channelId: string, name = "notiz.txt", content = "Hallo Welt") {
  const path = join(process.env.FLOWPLAN_DATA_DIR!, `incoming-${++counter}`);
  writeFileSync(path, content);
  const head = Buffer.from(content).subarray(0, 64);
  return await acceptUpload(as, fields({ purpose: "chat", channelId }), { name, type: "text/plain", path, size: content.length, head });
}
const sentMessage = z.object({ message: z.object({ id: z.string(), attachments: z.array(z.object({ id: z.string() })) }) });
const sendWith = async (as: Identity, channelId: string, text: string, attachments: string[]) => {
  const result = sentMessage.safeParse(await act(as, { action: "chat.send", channelId, text, attachments }));
  assert.ok(result.success);
  return result.data.message;
};

test("an upload into a conversation: no page, readable only by its uploader until sent, then by the conversation's readers", async () => {
  const g = await general(ed);
  const file = await upload(ed, g.id);
  const row = (await one<{ page_id: string | null; chat_channel_id: string; created_by: string }>("SELECT page_id,chat_channel_id,created_by FROM files WHERE id=?", file.id))!;
  assert.equal(row.page_id, null);
  assert.equal(row.chat_channel_id, g.id);
  assert.ok(existsSync(uploadPath(file.id)));
  // Not sent yet: Ed only.
  assert.equal((await readableFile(ed, file.id)).id, file.id);
  assert.equal(await status(() => readableFile(vera, file.id)), 404);
  // Someone else may not send Ed's upload.
  assert.equal(await status(() => sendWith(olga, g.id, "Meins?", [file.id])), 400);
  const m = await sendWith(ed, g.id, "Die Notiz", [file.id]);
  assert.deepEqual(m.attachments.map((a) => a.id), [file.id]);
  assert.equal((await readableFile(vera, file.id)).id, file.id);
  // Never for a guest, an outsider – and a file shows in one message only.
  assert.equal(await status(() => readableFile(gus, file.id)), 404);
  assert.equal(await status(() => readableFile(out, file.id)), 404);
  assert.equal(await status(() => sendWith(ed, g.id, "Nochmal", [file.id])), 400);
  // A private channel's file: its members only.
  const secret = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "geheim", private: true }));
  const hidden = await upload(ed, secret.id, "geheim.txt");
  await sendWith(ed, secret.id, "psst", [hidden.id]);
  assert.equal(await status(() => readableFile(vera, hidden.id)), 404);
  assert.equal((await readableFile(ed, hidden.id)).id, hidden.id);
});

test("uploads: only who may post, never in an encrypted space, an archived conversation or with a read token", async () => {
  const g = await general(ed);
  assert.equal(await status(() => upload(out, g.id)), 404);
  assert.equal(await status(() => upload(gus, g.id)), 404);
  assert.equal(await status(() => upload({ ...ed, apiScope: "read" }, g.id)), 403);
  const vault = createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Tresor" })).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  const locked = await general(ed, vault);
  assert.equal(await status(() => upload(ed, locked.id)), 409);
  assert.equal(await status(() => checkUploadStart(ed, fields({ purpose: "chat", channelId: locked.id }), { size: 10, type: "text/plain" })), 409);
  assert.notEqual(localizedMessage(files.CHAT_FILE_TEXTS.encrypted, "en"), files.CHAT_FILE_TEXTS.encrypted);
  const old = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "alt" }));
  await act(ed, { action: "chat.channel.update", channelId: old.id, archived: true });
  assert.equal(await status(() => upload(ed, old.id)), 409);
});

test("the workspace's quota counts chat files", async () => {
  const g = await general(ed);
  const before = await workspaceBytes(wid);
  await upload(ed, g.id, "gross.txt", "x".repeat(1000));
  assert.equal(await workspaceBytes(wid), before + 1000);
});

test("the media library lists sent chat files for who may read the conversation", async () => {
  const g = await general(ed);
  const file = await upload(ed, g.id, "bild.txt");
  const listed = async (as: Identity) => (await mediaLibrary(as, wid, { chat: true })).items.filter((i) => i.id === file.id);
  assert.equal((await listed(vera)).length, 0, "not before it is sent");
  const m = await sendWith(ed, g.id, "Bild", [file.id]);
  const [item] = await listed(vera);
  assert.equal(item.chat?.channelId, g.id);
  assert.equal(item.chat?.messageId, m.id);
  assert.equal(item.canDelete, false);
  assert.equal(item.unused, false);
  // Not in the pickers that put files on pages.
  assert.equal((await mediaLibrary(vera, wid, {})).items.some((i) => i.id === file.id), false);
  // Not for an outsider of the private channel.
  const secret = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "intern", private: true }));
  const hidden = await upload(ed, secret.id, "intern.txt");
  await sendWith(ed, secret.id, "x", [hidden.id]);
  assert.equal((await mediaLibrary(vera, wid, { chat: true })).items.some((i) => i.id === hidden.id), false);
  assert.equal((await mediaLibrary(ed, wid, { chat: true })).items.some((i) => i.id === hidden.id), true);
});

test("a chat file goes with its message, its conversation, or unsent after a day", async () => {
  const g = await general(ed);
  const file = await upload(ed, g.id);
  const m = await sendWith(ed, g.id, "weg damit", [file.id]);
  await act(ed, { action: "chat.delete", messageId: m.id });
  assert.equal(await one("SELECT 1 x FROM files WHERE id=?", file.id), undefined);
  // The upload itself is removed after the transaction (modules/platform/db.ts).
  await transaction(async () => {});
  assert.equal(existsSync(uploadPath(file.id)), false);
  // A conversation deleted takes its files.
  const temp = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "temp" }));
  const inTemp = await upload(ed, temp.id);
  await sendWith(ed, temp.id, "x", [inTemp.id]);
  await act(olga, { action: "chat.channel.delete", channelId: temp.id });
  assert.equal(await one("SELECT 1 x FROM files WHERE id=?", inTemp.id), undefined);
  // A conversation gone another way (its space deleted): the sweep.
  const orphan = await upload(ed, g.id);
  await run("UPDATE files SET chat_channel_id=? WHERE id=?", id(), orphan.id);
  // Never sent: after the grace time, unless a message sent later carries it.
  const unsent = await upload(ed, g.id);
  const planned = await upload(ed, g.id);
  await act(ed, { action: "chat.schedule", channelId: g.id, text: "später", attachments: [planned.id], sendAt: Date.now() + 3_600_000 });
  const fresh = await upload(ed, g.id);
  const old = new Date(Date.now() - files.CHAT_FILE_GRACE_MS - 60_000).toISOString().replace("T", " ").slice(0, 19);
  await run("UPDATE files SET created_at=? WHERE id IN (?,?)", old, unsent.id, planned.id);
  await files.sweepChatFiles();
  assert.equal(await one("SELECT 1 x FROM files WHERE id=?", orphan.id), undefined);
  assert.equal(await one("SELECT 1 x FROM files WHERE id=?", unsent.id), undefined);
  assert.ok(await one("SELECT 1 x FROM files WHERE id=?", planned.id));
  assert.ok(await one("SELECT 1 x FROM files WHERE id=?", fresh.id));
});

test("retention deletes the files of the messages it deletes", async () => {
  const g = await general(ed);
  const file = await upload(ed, g.id);
  const m = await sendWith(ed, g.id, "alt", [file.id]);
  await act(olga, { action: "chat.retention", workspaceId: wid, days: 1 });
  const twoDays = Date.now() - 2 * 86_400_000;
  await run("UPDATE chat_messages SET created_at=? WHERE id=?", twoDays, m.id);
  await run("UPDATE files SET created_at=? WHERE id=?", new Date(twoDays).toISOString().replace("T", " ").slice(0, 19), file.id);
  assert.ok((await chat.pruneChatMessages()) >= 1);
  assert.equal(await one("SELECT 1 x FROM files WHERE id=?", file.id), undefined);
  await act(olga, { action: "chat.retention", workspaceId: wid, days: null });
  // Owners only see and change it.
  assert.deepEqual(await chat.chatRetention(olga, wid), { retentionDays: null, mayChange: true });
  assert.equal((await chat.chatRetention(ed, wid)).mayChange, false);
  assert.equal(await status(() => chat.chatRetention(gus, wid)), 403);
});

test("the archive carries the chat files of the exported channels", async () => {
  const { exportArchive, readZip } = await import("../modules/import-export/archive");
  const g = await general(ed);
  const file = await upload(ed, g.id, "export.txt", "Exportiert");
  await sendWith(ed, g.id, "fürs Archiv", [file.id]);
  const dm = createdResult(await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id] }));
  const personal = await upload(ed, dm.id, "privat.txt", "Privat");
  await sendWith(ed, dm.id, "nur für dich", [personal.id]);
  const zip = await exportArchive(vera, wid);
  const entries = await readZip(zip);
  assert.equal(entries.get(`chat-files/${file.id}`)?.toString("utf8"), "Exportiert");
  // An import takes such an archive (the chat stays out of it).
  const { importArchive } = await import("../modules/import-export/archive");
  const target = await createWorkspace(vera.id, "Kopie");
  assert.ok(await importArchive(vera, target, zip));
  assert.equal(entries.has(`chat-files/${personal.id}`), false, "direct conversations stay out");
  assert.ok(entries.get("flowplan.json")!.toString("utf8").includes(file.id));
});

test("an account merge takes the uploads along", async () => {
  const { mergeAccounts } = await import("../modules/auth/account-merge");
  const twin = await account("Ed Zwei");
  await run("INSERT INTO members VALUES(?,?,?)", wid, twin.id, "editor");
  const g = await general(twin);
  const unsent = await upload(twin, g.id);
  await mergeAccounts(admin, twin.id, ed.id);
  assert.equal((await one<{ created_by: string }>("SELECT created_by FROM files WHERE id=?", unsent.id))!.created_by, ed.id);
  // Ed may send what his twin uploaded.
  const m = await sendWith(ed, g.id, "vom Zwilling", [unsent.id]);
  assert.equal(m.attachments.length, 1);
});
