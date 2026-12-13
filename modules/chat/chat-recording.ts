// Where the recording of a call in a conversation goes (#954): the
// conversation itself – the file as an attachment of a message of the person
// who asked, the transcript and summary as a Markdown file – with the
// conversation's rights. Cut out of modules/calls/recording.ts, which sits
// below the chat and must not import it: this registers the target for
// "channel" and "direct" with registerRecordingTarget when it loads
// (modules/chat/chat-registrations.ts, which modules/api/data-steps.ts
// loads). A recording of a call with no target registered fails with
// recording.ts's "Hier lässt sich nicht aufzeichnen." (targetFor), as before.
import { linkSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { HttpError } from "@/modules/platform/http-error";
import { id as newId } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { chatAttachmentsTable } from "@/modules/platform/db-schema/chat-attachments";
import { filesTable } from "@/modules/platform/db-schema/files";
import type { Identity } from "@/modules/shared/types";
import { dataDir, localCopy, RECORDING_TEXTS, registerRecordingTarget, when, type RecordingFile, type RecordingTarget } from "@/modules/calls/recording";
import { requireChannel } from "./chat-access";
import { sendMessage } from "./chat-messages";
import { purgeChatFiles } from "./chat-files";

async function chatChannel(user: Identity, contextId: string) {
  const { encryptedSpace } = await import("@/modules/auth/e2ee-server");
  const { channel } = await requireChannel(user, contextId);
  if (await encryptedSpace(channel.space_id)) throw new HttpError(409, RECORDING_TEXTS.notHere);
  return channel;
}
// A file into the conversation and a message showing it, as the person who asked.
async function postChatFile(user: Identity, contextId: string, file: RecordingFile, text: string) {
  const channel = await chatChannel(user, contextId);
  const { enforceQuota } = await import("@/modules/instance/workspace-quota");
  const { enforceUserStorage } = await import("@/modules/admin/user-limits");
  const { publishUpload, unpublishUpload, uploadPath, uploadsDir } = await import("@/modules/platform/storage");
  const { sha256File } = await import("@/modules/files/file-hashes");
  const { transaction } = await import("@/modules/platform/db");
  const copy = await localCopy(file);
  const fileId = newId();
  const path = uploadPath(fileId);
  mkdirSync(uploadsDir(), { recursive: true });
  try {
    const sha256 = await sha256File(copy.path);
    linkSync(copy.path, path);
    await publishUpload(fileId);
    await transaction(async () => {
      await enforceQuota(channel.workspace_id, file.size);
      await enforceUserStorage(user, file.size);
      await orm
        .insert(filesTable)
        .values({ id: fileId, page_id: null, chat_channel_id: channel.id, name: file.name, mime: file.mime, size: file.size, created_by: user.id, sha256 });
    }, user);
  } catch (error) {
    rmSync(path, { force: true });
    await unpublishUpload(fileId).catch(() => console.error("Chat recording: failed to unpublish upload during rollback"));
    throw error;
  } finally {
    rmSync(copy.path, { force: true });
  }
  await sendMessage(user, { channelId: channel.id, text, attachments: [fileId] });
  return fileId;
}
const chatTarget: RecordingTarget = {
  async check(user, contextId) {
    await chatChannel(user, contextId);
  },
  async store(user, contextId, file) {
    const { ct } = await import("@/modules/platform/content-locale");
    return { fileId: await postChatFile(user, contextId, file, ct("Aufzeichnung des Anrufs", "Recording of the call")), pageId: null };
  },
  async results(user, contextId, info) {
    const { ct } = await import("@/modules/platform/content-locale");
    const md = [info.summary ? `## ${ct("Zusammenfassung", "Summary")}\n\n${info.summary}` : "", `## ${ct("Transkript", "Transcript")}\n\n${info.transcript}`].filter(Boolean).join("\n\n");
    const dir = resolve(dataDir(), "uploads");
    mkdirSync(dir, { recursive: true });
    const path = resolve(dir, `.transcript-${newId()}.md`);
    writeFileSync(path, md);
    try {
      await postChatFile(user, contextId, { path, name: `${ct("Transkript", "Transcript")} ${when(info.startedAt)}.md`, mime: "text/markdown", size: statSync(path).size }, ct("Transkript und Zusammenfassung des Anrufs", "Transcript and summary of the call"));
    } finally {
      rmSync(path, { force: true });
    }
    return { pageId: null };
  },
  async purge(fileId) {
    await orm.delete(chatAttachmentsTable).where(eq(chatAttachmentsTable.file_id, fileId));
    await purgeChatFiles([fileId]);
  },
};
registerRecordingTarget("channel", chatTarget);
registerRecordingTarget("direct", chatTarget);
