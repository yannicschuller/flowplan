// The ids of the pictures a render model names (docs/specs/displays.md §5,
// GET /api/display/media/{id}): what to draw, for which assigned content,
// encrypted and authenticated with the instance's key. A display can fetch
// only what a model named, and an id tells nothing about pages or files.
//
// Deterministic (the nonce is an HMAC of the content, as in AES-SIV): the
// same picture always has the same id, so rendering a page again gives the
// same `rev`. What an id names is checked again on every read
// (lib/displays/render/picture.ts); the id alone gives no access.
import { createCipheriv, createDecipheriv, createHmac, timingSafeEqual } from "node:crypto";
import { signingKey } from "../../ai/secrets";

export type MediaRef = {
  // The assigned content the picture belongs to: the page of the playlist
  // item, or "file:<id>" for the picture of a welcome screen.
  host: string;
} & (
  | // An uploaded picture, shown by the page `source`; `view`: its crop and
    // turn (lib/image-view.ts viewQuery); `content`: of a file with a new
    // version (#1659) which one, so that its address changes with it.
    { kind: "file"; source: string; file: string; view: string; content?: string }
  // A whiteboard, or one of its frames (a slide); `stamp` changes with what
  // it shows.
  | { kind: "board"; board: string; stamp: string; frame?: string }
  // A drawing, flow diagram or draw.io diagram in the document of the page
  // `source` (or of its record `row`): the block with this fingerprint.
  | { kind: "block"; source: string; row: string; block: string; stamp: string }
);

const MAC_BYTES = 16;
const MAX_ID = 1200;
const seal = (text: string) => createHmac("sha256", signingKey("display-media-mac")).update(text).digest().subarray(0, MAC_BYTES);

function fields(ref: MediaRef): string[] {
  if (ref.kind === "file") return ["f", ref.host, ref.source, ref.file, ref.view, ...(ref.content ? [ref.content] : [])];
  if (ref.kind === "board") return ["b", ref.host, ref.board, ref.stamp, ...(ref.frame ? [ref.frame] : [])];
  return ["k", ref.host, ref.source, ref.row, ref.block, ref.stamp];
}
export function mediaId(ref: MediaRef): string {
  const text = JSON.stringify(fields(ref));
  const mac = seal(text);
  const cipher = createCipheriv("aes-256-ctr", signingKey("display-media"), mac);
  return Buffer.concat([mac, cipher.update(text, "utf8"), cipher.final()]).toString("base64url");
}
export const mediaUrl = (ref: MediaRef) => `/api/display/media/${mediaId(ref)}`;

// What an id names; null for anything this instance did not make.
export function readMediaId(id: unknown): MediaRef | null {
  if (typeof id !== "string" || id.length > MAX_ID || !/^[A-Za-z0-9_-]+$/.test(id)) return null;
  const bytes = Buffer.from(id, "base64url");
  if (bytes.length <= MAC_BYTES || bytes.toString("base64url") !== id) return null;
  const mac = bytes.subarray(0, MAC_BYTES);
  const decipher = createDecipheriv("aes-256-ctr", signingKey("display-media"), mac);
  const text = Buffer.concat([decipher.update(bytes.subarray(MAC_BYTES)), decipher.final()]).toString("utf8");
  if (!timingSafeEqual(seal(text), mac)) return null;
  const [kind, host, ...rest] = JSON.parse(text) as string[];
  if (kind === "f") return { kind: "file", host, source: rest[0], file: rest[1], view: rest[2], ...(rest[3] ? { content: rest[3] } : {}) };
  if (kind === "b") return { kind: "board", host, board: rest[0], stamp: rest[1], ...(rest[2] ? { frame: rest[2] } : {}) };
  return { kind: "block", host, source: rest[0], row: rest[1], block: rest[2], stamp: rest[3] };
}
