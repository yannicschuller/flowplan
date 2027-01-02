// Opening a message to read it (docs/specs/mail.md, "Reading"): small
// messages come whole (BODY.PEEK[]), as before. A large one with attachments
// (over LARGE_MESSAGE) comes without its big attachments: BODYSTRUCTURE
// first, then the top header, the MIME headers of the parts and the bodies
// of the text parts, small parts and inline pictures, in one FETCH. They are
// put back together into a message with the same structure, which the usual
// parser (lib/mail/mime.ts) reads; the attachments left out are listed and
// fetched one by one when someone downloads or forwards them. Everything
// stays in the browser, like the rest of the mail client.

import { decodeWords } from "postal-mime";
import type { BodyPart, ImapClient } from "./imap";
import type { OmittedAttachment } from "./mime";
import { concatBytes, utf8 } from "./transport";

/** Above this size (RFC822.SIZE) a message with attachments opens without the big ones. */
export const LARGE_MESSAGE = 1 << 20;
/** Parts up to this size (as transferred) come along anyway. */
const SMALL_PART = 256 * 1024;
/** Inline pictures (cid:) the text shows come along up to this size. */
const INLINE_PICTURE = 5 << 20;

export interface ReadingPlan {
  /** Parts below the root whose MIME header is fetched (multiparts and kept leaves). */
  headers: string[];
  /** Leaves whose body is fetched. */
  bodies: string[];
  omitted: OmittedAttachment[];
}

export interface ReadMessage {
  raw: Uint8Array;
  /** The whole message (only then is it kept in the device cache or offered as .eml). */
  complete: boolean;
  omitted: OmittedAttachment[];
}

const isMultipart = (part: BodyPart) => part.type.startsWith("multipart/");

function decodeName(value: string): string {
  try {
    return decodeWords(value);
  } catch {
    return value;
  }
}

export function filenameOf(part: BodyPart): string | null {
  // RFC 2231 (filename*=utf-8''…) before the plain parameter.
  const extended = part.dispositionParams["filename*"] ?? part.params["name*"];
  if (extended) {
    const match = /^([^']*)'[^']*'(.*)$/.exec(extended);
    try {
      return decodeURIComponent(match ? match[2] : extended);
    } catch {
      // fall through to the plain name
    }
  }
  const plain = part.dispositionParams.filename ?? part.params.name;
  return plain ? decodeName(plain) : null;
}

/** About the size once decoded (base64: 57 bytes per line of 78). */
export function decodedSize(part: BodyPart): number {
  const size = part.size ?? 0;
  return part.encoding === "base64" ? Math.floor((size * 57) / 78) : size;
}

function kept(part: BodyPart): boolean {
  const size = part.size ?? 0;
  const attachment = part.disposition === "attachment";
  if (!attachment && (part.type === "text/plain" || part.type === "text/html")) return true;
  if (size <= SMALL_PART) return true;
  return !attachment && !!part.id && part.type.startsWith("image/") && size <= INLINE_PICTURE;
}

/**
 * What to fetch of a message with this BODYSTRUCTURE to read it, or null when
 * nothing would be left out (or the structure is not one to rebuild: no
 * multipart root, a multipart without its boundary) – then the whole message.
 */
export function readingPlan(root: BodyPart): ReadingPlan | null {
  if (!isMultipart(root) || !root.params.boundary) return null;
  const plan: ReadingPlan = { headers: [], bodies: [], omitted: [] };
  const walk = (node: BodyPart): boolean => {
    for (const child of node.children) {
      if (isMultipart(child)) {
        if (!child.params.boundary) return false;
        plan.headers.push(child.part);
        if (!walk(child)) return false;
      } else if (kept(child)) {
        plan.headers.push(child.part);
        plan.bodies.push(child.part);
      } else {
        plan.omitted.push({
          section: child.part,
          filename: filenameOf(child),
          mimeType: child.type,
          encoding: child.encoding ?? "7bit",
          size: decodedSize(child),
          encodedSize: child.size ?? 0,
        });
      }
    }
    return true;
  };
  if (!walk(root) || !plan.omitted.length) return null;
  return plan;
}

const CRLF = utf8("\r\n");

function withBlankLine(header: Uint8Array): Uint8Array {
  const n = header.length;
  if (n >= 4 && header[n - 4] === 13 && header[n - 3] === 10 && header[n - 2] === 13 && header[n - 1] === 10) return header;
  if (n >= 2 && header[n - 2] === 10 && header[n - 1] === 10) return header;
  if (n >= 2 && header[n - 2] === 13 && header[n - 1] === 10) return concatBytes([header, CRLF]);
  return concatBytes([header, CRLF, CRLF]);
}

/**
 * The message put back together from its top header and the fetched parts
 * (`bodies` by section: "N.MIME" headers and "N" contents), with the left-out
 * parts missing. Null when a part the plan needs did not come.
 */
export function assembleMessage(root: BodyPart, plan: ReadingPlan, header: Uint8Array, bodies: Record<string, Uint8Array>): Uint8Array | null {
  const left = new Set(plan.omitted.map((o) => o.section));
  const out: Uint8Array[] = [withBlankLine(header)];
  const build = (node: BodyPart): boolean => {
    const boundary = node.params.boundary;
    for (const child of node.children) {
      if (left.has(child.part)) continue;
      const mime = bodies[`${child.part}.MIME`];
      if (!mime) return false;
      out.push(utf8(`--${boundary}\r\n`), withBlankLine(mime));
      if (isMultipart(child)) {
        if (!build(child)) return false;
      } else {
        const content = bodies[child.part];
        if (!content) return false;
        out.push(content);
      }
      out.push(CRLF);
    }
    out.push(utf8(`--${boundary}--\r\n`));
    return true;
  };
  return build(root) ? concatBytes(out) : null;
}

/** The section names a FETCH response may use for what was asked (servers echo them, some upper-cased). */
function section(bodies: Record<string, Uint8Array>, name: string): Uint8Array | undefined {
  return bodies[name] ?? bodies[name.toUpperCase()];
}

/**
 * Fetches a message to read it, from the selected mailbox. `known` is what
 * the list already knows (no extra round trip for small messages or ones
 * without attachments); `full` asks for the whole message in any case.
 */
export async function fetchForReading(
  client: ImapClient,
  uid: number,
  known: { size?: number; hasAttachments?: boolean; full?: boolean } = {},
): Promise<ReadMessage | null> {
  const whole = async (): Promise<ReadMessage | null> => {
    const raw = await client.fetchBody(uid);
    return raw ? { raw, complete: true, omitted: [] } : null;
  };
  if (known.full || (known.size !== undefined && (known.size <= LARGE_MESSAGE || known.hasAttachments === false))) return whole();
  const [meta] = await client.fetch(String(uid), ["RFC822.SIZE", "BODYSTRUCTURE"]);
  if (!meta) return null;
  if (meta.size !== undefined && meta.size <= LARGE_MESSAGE) return whole();
  const plan = meta.bodyStructure ? readingPlan(meta.bodyStructure) : null;
  if (!meta.bodyStructure || !plan) return whole();
  const items = ["BODY.PEEK[HEADER]", ...plan.headers.map((s) => `BODY.PEEK[${s}.MIME]`), ...plan.bodies.map((s) => `BODY.PEEK[${s}]`)];
  const [message] = await client.fetch(String(uid), items);
  if (!message) return null;
  const bodies: Record<string, Uint8Array> = {};
  for (const name of [...plan.headers.map((s) => `${s}.MIME`), ...plan.bodies]) {
    const bytes = section(message.bodies, name);
    if (bytes) bodies[name] = bytes;
  }
  const header = section(message.bodies, "HEADER");
  const raw = header ? assembleMessage(meta.bodyStructure, plan, header, bodies) : null;
  if (!raw) return whole();
  return { raw, complete: false, omitted: plan.omitted };
}

/** A part's content without its transfer encoding (base64, quoted-printable). */
export function decodeTransfer(bytes: Uint8Array, encoding: string): Uint8Array {
  const kind = encoding.toLowerCase();
  if (kind === "base64") {
    let text = "";
    // In slices: String.fromCharCode with a spread has an argument limit.
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    text = text.replace(/[^A-Za-z0-9+/]/g, "");
    // Padding was dropped with the rest: put it back (a lone sixth bit is noise).
    if (text.length % 4 === 1) text = text.slice(0, -1);
    text += "==".slice(0, (4 - (text.length % 4)) % 4);
    const binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
  if (kind === "quoted-printable") {
    const out = new Uint8Array(bytes.length);
    let n = 0;
    const hex = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes[i];
      if (c !== 61) {
        out[n++] = c;
        continue;
      }
      // Soft line break.
      if (bytes[i + 1] === 13 && bytes[i + 2] === 10) {
        i += 2;
        continue;
      }
      if (bytes[i + 1] === 10) {
        i += 1;
        continue;
      }
      const high = hex(bytes[i + 1] ?? -1);
      const low = hex(bytes[i + 2] ?? -1);
      if (high >= 0 && low >= 0) {
        out[n++] = high * 16 + low;
        i += 2;
      } else out[n++] = c;
    }
    return out.slice(0, n);
  }
  return bytes;
}

/** How much of an attachment one FETCH asks for. */
export const ATTACHMENT_PIECE = 1 << 20;

/**
 * One left-out attachment, decoded. It comes in pieces, so the connection is
 * free for other work in between, how far it is is known (in bytes as they
 * are transferred) and it can be given up. `piece` fetches one (null: the
 * message is gone, or nothing is left). Servers round the size they give up
 * and down: the end is where nothing more comes.
 */
export async function fetchAttachment(
  piece: (range: [number, number]) => Promise<Uint8Array | null>,
  attachment: Pick<OmittedAttachment, "encoding" | "encodedSize">,
  options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<Uint8Array | null> {
  const pieces: Uint8Array[] = [];
  let done = 0;
  for (;;) {
    options.signal?.throwIfAborted();
    const bytes = await piece([done, ATTACHMENT_PIECE]);
    if (!bytes && done < attachment.encodedSize) return null;
    if (!bytes?.length) break;
    pieces.push(bytes);
    done += bytes.length;
    const all = bytes.length !== ATTACHMENT_PIECE && done >= attachment.encodedSize;
    options.onProgress?.(done, all ? done : Math.max(done, attachment.encodedSize));
    if (all) break;
  }
  options.signal?.throwIfAborted();
  return decodeTransfer(concatBytes(pieces), attachment.encoding);
}
