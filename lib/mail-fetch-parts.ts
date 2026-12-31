// Which parts of a mail are attachments worth a file (#1981,
// lib/mail-fetch.ts), from its BODYSTRUCTURE alone. Left out: the text, the
// pictures the text shows (signature logos), signatures of S/MIME and PGP
// and the invitation many calendars send beside the text. Pure, for
// tests/mail-fetch-parts.test.ts.
import type { BodyPart } from "./mail/imap-parser";
import { decodedSize, filenameOf } from "./mail/partial";

export type SavedPart = { section: string; name: string; type: string; encoding: string; size: number; transfer: number };
const SIGNATURES = new Set(["application/pkcs7-signature", "application/x-pkcs7-signature", "application/pgp-signature", "application/pgp-encrypted"]);

function wanted(part: BodyPart, parent: string, related: boolean): boolean {
  if (SIGNATURES.has(part.type)) return false;
  const attached = part.disposition === "attachment";
  // A picture inside multipart/related, or shown by its id, belongs to the text.
  if (part.type.startsWith("image/") && (related || (part.id && !attached))) return false;
  if (attached) return true;
  // A mail attached without saying so – but not the one a delivery report returns.
  if (part.type === "message/rfc822") return parent !== "multipart/report";
  if (part.type === "text/plain" || part.type === "text/html" || part.type === "text/calendar") return false;
  return !!filenameOf(part);
}

const NAMES: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "text/plain": "txt", "text/html": "html", "text/calendar": "ics", "text/csv": "csv", "application/zip": "zip" };
function nameOf(part: BodyPart): string {
  const name = filenameOf(part)?.trim();
  if (part.type === "message/rfc822") return `${(name || "Mail").replace(/\.eml$/i, "")}.eml`;
  if (name) return name;
  return NAMES[part.type] ? `Mail.${NAMES[part.type]}` : "Mail";
}

export function savedParts(root: BodyPart): SavedPart[] {
  const out: SavedPart[] = [];
  const walk = (part: BodyPart, parent: string, related: boolean) => {
    if (part.type.startsWith("multipart/")) for (const child of part.children) walk(child, part.type, related || part.type === "multipart/related");
    // An attached mail is one file: what is inside it stays inside.
    else if (wanted(part, parent, related)) out.push({ section: part.part, name: nameOf(part), type: part.type, encoding: part.encoding ?? "7bit", size: decodedSize(part), transfer: part.size ?? 0 });
  };
  walk(root, "", false);
  return out;
}
