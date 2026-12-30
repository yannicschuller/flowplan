// Where moved mails are now, for "Rückgängig" (components/mail/undo-move.ts).
import type { ResponseCode } from "@/lib/mail/imap-parser";

// `uids`: in `folder`, as the server's COPYUID named them (UIDPLUS); none
// when it did not, then their Message-IDs find them.
export type MovedMail = { account: string; from: string; folder: string; uids: number[]; uidValidity: number | null; messageIds: string[] };

// COPYUID <uidvalidity> <from set> <to set>
export function copiedTo(code: ResponseCode | null): { uids: number[]; uidValidity: number | null } {
  const [validity, , set] = code?.name === "COPYUID" ? code.args : [];
  if (!set || !/^\d+(:\d+)?(,\d+(:\d+)?)*$/.test(set)) return { uids: [], uidValidity: null };
  const uids: number[] = [];
  for (const part of set.split(",")) {
    const [a, b = a] = part.split(":").map(Number);
    // No more than anyone chooses at once.
    for (let uid = Math.min(a, b); uid <= Math.max(a, b) && uids.length < 10_000; uid++) uids.push(uid);
  }
  return { uids, uidValidity: Number(validity) || null };
}
