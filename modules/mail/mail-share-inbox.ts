// The team inbox of shared mailboxes, server side (#1442, docs/specs/mail.md
// "Team inbox"): one encrypted document per shared mailbox with who a
// conversation is assigned to, its status and internal notes – encrypted in
// the browser with the mailbox key (modules/mail/mail-vault.ts encryptShareInbox,
// modules/mail/mail-app/team-inbox.ts). The server keeps the ciphertext, the key
// version it was made with and a version number: it sees that something
// changed, never who, what or about which mail. Who wrote is not stored.
//
// GET  /api/mail/shares?inbox=<share>[&since=<version>]
//        → { inbox: { keyVersion, version, data } | null } or { unchanged: true }
// POST /api/mail/shares { action: "inbox.save", shareId, keyVersion, baseVersion, data }
//        → { version }   (baseVersion 0: the first document; 409 when stale)
//
// Reading: everyone with access to the mailbox; writing: everyone holding
// its current key. A new mailbox key carries the document along (the
// `inbox` of the `rotate` action, modules/mail/mail-shares.ts).
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { one, run } from "@/modules/platform/db";
import { MAIL_SHARE_INBOX_MAX_BYTES, requireMailShareAccess, requireMailShareHolder, shareInboxData } from "./mail-shares";
import type { Identity } from "@/modules/shared/types";

type InboxRow = { key_version: number; version: number; ciphertext: string };
export type ShareInbox = { keyVersion: number; version: number; data: z.infer<typeof shareInboxData> };

export const shareInboxSave = z
  .object({ action: z.literal("inbox.save"), shareId: z.string().uuid(), keyVersion: z.number().int().min(1), baseVersion: z.number().int().min(0), data: shareInboxData })
  .strict();

const stale = () => new HttpError(409, "Die Zuweisungen und Notizen wurden inzwischen geändert.");

export async function getShareInbox(user: Pick<Identity, "id">, shareId: string, since?: number | null): Promise<{ inbox: ShareInbox | null } | { unchanged: true }> {
  if (!z.string().uuid().safeParse(shareId).success) throw new HttpError(404, "Nicht gefunden.");
  const share = await requireMailShareAccess(user, shareId);
  const row = await one<InboxRow>("SELECT key_version,version,ciphertext FROM mail_share_inbox WHERE share_id=?", share.id);
  if (since != null && Number(row?.version ?? 0) === since) return { unchanged: true };
  return { inbox: row ? { keyVersion: Number(row.key_version), version: Number(row.version), data: JSON.parse(row.ciphertext) } : null };
}

export async function saveShareInbox(user: Pick<Identity, "id">, input: unknown, now = Date.now()): Promise<{ version: number }> {
  const b = shareInboxSave.parse(input);
  const share = await requireMailShareHolder(user, b.shareId);
  if (b.keyVersion !== share.keyVersion) throw stale();
  const text = JSON.stringify(b.data);
  if (text.length > MAIL_SHARE_INBOX_MAX_BYTES) throw new HttpError(413, "Die Zuweisungen und Notizen dieses Postfachs sind zu groß.");
  if (b.baseVersion === 0) {
    const created = await run(
      "INSERT INTO mail_share_inbox(share_id,key_version,version,ciphertext,size,updated_at) VALUES(?,?,1,?,?,?) ON CONFLICT(share_id) DO NOTHING",
      share.id,
      b.keyVersion,
      text,
      text.length,
      now,
    );
    if (!Number(created.changes)) throw stale();
    return { version: 1 };
  }
  const changed = await run(
    "UPDATE mail_share_inbox SET version=version+1,ciphertext=?,size=?,updated_at=? WHERE share_id=? AND version=? AND key_version=?",
    text,
    text.length,
    now,
    share.id,
    b.baseVersion,
    b.keyVersion,
  );
  if (!Number(changed.changes)) throw stale();
  return { version: b.baseVersion + 1 };
}
