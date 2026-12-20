// IMAP response parsing for the browser mail client (modules/mail/imap.ts):
// reading whole responses (lines plus their {n} literals) off a stream,
// tokens (atoms, quoted strings, literals, NIL, nested lists, BODY[…]
// sections), ENVELOPE and BODYSTRUCTURE, and modified UTF-7 mailbox names
// (RFC 3501 §5.1.3). Works on bytes, so literals stay binary-exact.

import type { StreamReader } from "./transport";

export type ImapToken =
  | { type: "atom"; value: string }
  | { type: "string"; value: string; bytes: Uint8Array }
  | { type: "nil" }
  | { type: "list"; items: ImapToken[] };

const utf8Decoder = new TextDecoder("utf-8");
const latin1 = new TextDecoder("latin1");

/** Largest response accepted (a message body arrives as one literal). */
export const MAX_RESPONSE = 64 * 1024 * 1024;

/**
 * Reads one complete server response: a line and, for every line that ends
 * in a literal announcement {n} / {n+}, the n bytes and the line after.
 * Returns the raw bytes (without the last CRLF), or null at the end.
 */
export async function readResponse(reader: StreamReader, maxSize = MAX_RESPONSE): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const line = await reader.readLineBytes();
    if (!line) {
      if (parts.length) throw new Error("Connection closed in the middle of a response");
      return null;
    }
    parts.push(line);
    size += line.length;
    // Look for {n} or {n+} right before the line ending.
    let end = line.length;
    if (line[end - 1] === 0x0a) end--;
    if (line[end - 1] === 0x0d) end--;
    let literal = -1;
    if (line[end - 1] === 0x7d) {
      const tail = latin1.decode(line.subarray(Math.max(0, end - 24), end));
      const match = /\{(\d+)\+?\}$/.exec(tail);
      if (match) literal = Number(match[1]);
    }
    if (literal < 0) break;
    if (size + literal > maxSize) throw new Error("Response too large");
    const bytes = await reader.readBytes(literal);
    parts.push(bytes);
    size += bytes.length;
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  // Strip the final line ending.
  let length = out.length;
  if (out[length - 1] === 0x0a) length--;
  if (out[length - 1] === 0x0d) length--;
  return out.subarray(0, length);
}

const SP = 0x20;
const DQUOTE = 0x22;
const LPAREN = 0x28;
const RPAREN = 0x29;
const LBRACE = 0x7b;
const LBRACKET = 0x5b;
const RBRACKET = 0x5d;
const BACKSLASH = 0x5c;

/** A cursor over a response's bytes. */
export class Tokenizer {
  pos = 0;
  constructor(readonly bytes: Uint8Array) {}

  get done(): boolean {
    return this.pos >= this.bytes.length;
  }

  peek(): number {
    return this.bytes[this.pos];
  }

  skipSpaces() {
    while (this.bytes[this.pos] === SP) this.pos++;
  }

  /** The rest of the response as text (for human-readable status text). */
  rest(): string {
    const text = utf8Decoder.decode(this.bytes.subarray(this.pos));
    this.pos = this.bytes.length;
    return text;
  }

  /** One token, or null at the end of the response or a closing parenthesis. */
  next(): ImapToken | null {
    this.skipSpaces();
    if (this.done) return null;
    const c = this.peek();
    if (c === RPAREN) return null;
    if (c === LPAREN) {
      this.pos++;
      const items: ImapToken[] = [];
      for (;;) {
        this.skipSpaces();
        if (this.done) throw new Error("Unterminated list");
        if (this.peek() === RPAREN) {
          this.pos++;
          break;
        }
        const item = this.next();
        if (!item) throw new Error("Unterminated list");
        items.push(item);
      }
      return { type: "list", items };
    }
    if (c === DQUOTE) return this.quoted();
    if (c === LBRACE) return this.literal();
    return this.atom();
  }

  private quoted(): ImapToken {
    this.pos++;
    const out: number[] = [];
    for (;;) {
      if (this.done) throw new Error("Unterminated quoted string");
      const c = this.bytes[this.pos++];
      if (c === DQUOTE) break;
      if (c === BACKSLASH) {
        if (this.done) throw new Error("Unterminated quoted string");
        out.push(this.bytes[this.pos++]);
      } else out.push(c);
    }
    const bytes = new Uint8Array(out);
    return { type: "string", value: utf8Decoder.decode(bytes), bytes };
  }

  private literal(): ImapToken {
    const close = this.bytes.indexOf(0x7d, this.pos);
    if (close < 0) throw new Error("Bad literal");
    const spec = latin1.decode(this.bytes.subarray(this.pos + 1, close)).replace(/\+$/, "");
    if (!/^\d+$/.test(spec)) throw new Error("Bad literal length");
    const length = Number(spec);
    let start = close + 1;
    if (this.bytes[start] === 0x0d) start++;
    if (this.bytes[start] === 0x0a) start++;
    if (start + length > this.bytes.length) throw new Error("Literal longer than the response");
    const bytes = this.bytes.slice(start, start + length);
    this.pos = start + length;
    return { type: "string", value: utf8Decoder.decode(bytes), bytes };
  }

  /**
   * An atom. Section specs stay part of it: BODY[HEADER.FIELDS (FROM TO)]<0>
   * is one atom, brackets and the parentheses inside them included.
   */
  private atom(): ImapToken {
    const start = this.pos;
    let depth = 0;
    while (!this.done) {
      const c = this.peek();
      if (c === LBRACKET) depth++;
      else if (c === RBRACKET) depth = Math.max(0, depth - 1);
      else if (depth === 0 && (c === SP || c === LPAREN || c === RPAREN)) break;
      else if (c === DQUOTE && depth > 0) {
        // A quoted string inside a section spec: skip it whole.
        this.pos++;
        while (!this.done && this.peek() !== DQUOTE) {
          if (this.peek() === BACKSLASH) this.pos++;
          this.pos++;
        }
      }
      this.pos++;
    }
    const value = latin1.decode(this.bytes.subarray(start, this.pos));
    if (value.toUpperCase() === "NIL") return { type: "nil" };
    return { type: "atom", value };
  }
}

/** All tokens of the rest of a response. */
export function tokenize(bytes: Uint8Array, from = 0): ImapToken[] {
  const tokenizer = new Tokenizer(bytes);
  tokenizer.pos = from;
  const tokens: ImapToken[] = [];
  for (;;) {
    const token = tokenizer.next();
    if (!token) {
      if (!tokenizer.done && tokenizer.peek() === RPAREN) {
        tokenizer.pos++;
        continue;
      }
      break;
    }
    tokens.push(token);
  }
  return tokens;
}

/** The text of an atom or string token; null for NIL and lists. */
export function str(token: ImapToken | undefined): string | null {
  if (!token) return null;
  if (token.type === "atom" || token.type === "string") return token.value;
  return null;
}

export function num(token: ImapToken | undefined): number | null {
  const value = str(token);
  return value !== null && /^\d+$/.test(value) ? Number(value) : null;
}

export function list(token: ImapToken | undefined): ImapToken[] {
  return token?.type === "list" ? token.items : [];
}

// ── Response structure ────────────────────────────────────────────────

export type StatusKind = "OK" | "NO" | "BAD" | "BYE" | "PREAUTH";

export interface ResponseCode {
  /** Upper-cased code name, e.g. UIDVALIDITY, CAPABILITY, APPENDUID, ALERT. */
  name: string;
  /** The code's arguments as text. */
  args: string[];
}

export type ImapResponse =
  | { kind: "continuation"; text: string }
  | { kind: "status"; tag: string | null; status: StatusKind; code: ResponseCode | null; text: string }
  | { kind: "data"; name: string; number: number | null; tokens: ImapToken[] };

const STATUS = new Set(["OK", "NO", "BAD", "BYE", "PREAUTH"]);
const isStatusKind = (word: string): word is StatusKind => STATUS.has(word);

function readWord(t: Tokenizer): string {
  t.skipSpaces();
  const start = t.pos;
  while (!t.done && t.peek() !== SP) t.pos++;
  return latin1.decode(t.bytes.subarray(start, t.pos));
}

type StatusText = { code: ResponseCode | null; text: string };
function parseStatusText(t: Tokenizer): StatusText {
  t.skipSpaces();
  let code: ResponseCode | null = null;
  if (!t.done && t.peek() === LBRACKET) {
    const close = t.bytes.indexOf(RBRACKET, t.pos);
    if (close > 0) {
      const inner = utf8Decoder.decode(t.bytes.subarray(t.pos + 1, close));
      const [name, ...rest] = inner.split(" ");
      const args: string[] = [];
      const joined = rest.join(" ");
      // Codes like PERMANENTFLAGS (\Seen \*) or BADCHARSET (UTF-8): flatten the list.
      for (const part of joined.replace(/[()]/g, " ").split(" ")) if (part) args.push(part);
      code = { name: name.toUpperCase(), args };
      t.pos = close + 1;
    }
  }
  return { code, text: t.rest().trim() };
}

/** Classifies one complete response. */
export function parseResponse(bytes: Uint8Array): ImapResponse {
  const t = new Tokenizer(bytes);
  if (bytes[0] === 0x2b) {
    t.pos = 1;
    return { kind: "continuation", text: t.rest().trim() };
  }
  const tag = readWord(t);
  if (tag === "*") {
    const word = readWord(t);
    const upper = word.toUpperCase();
    if (isStatusKind(upper)) return { kind: "status", tag: null, status: upper, ...parseStatusText(t) };
    if (/^\d+$/.test(word)) {
      const name = readWord(t).toUpperCase();
      return { kind: "data", name, number: Number(word), tokens: tokenize(bytes, t.pos) };
    }
    return { kind: "data", name: upper, number: null, tokens: tokenize(bytes, t.pos) };
  }
  const status = readWord(t).toUpperCase();
  if (!isStatusKind(status)) throw new Error(`Unexpected response: ${latin1.decode(bytes.subarray(0, 80))}`);
  return { kind: "status", tag, status, ...parseStatusText(t) };
}

// ── ENVELOPE and BODYSTRUCTURE ─────────────────────────────────────────

export interface EnvelopeAddress {
  name: string;
  address: string;
}

export interface Envelope {
  date: string | null;
  subject: string;
  from: EnvelopeAddress[];
  sender: EnvelopeAddress[];
  replyTo: EnvelopeAddress[];
  to: EnvelopeAddress[];
  cc: EnvelopeAddress[];
  bcc: EnvelopeAddress[];
  inReplyTo: string | null;
  messageId: string | null;
}

export type WordDecoder = (text: string) => string;

function addresses(token: ImapToken | undefined, decode: WordDecoder): EnvelopeAddress[] {
  const out: EnvelopeAddress[] = [];
  for (const item of list(token)) {
    const [name, , mailbox, host] = list(item);
    const local = str(mailbox);
    const domain = str(host);
    // Group syntax: (NIL NIL "group" NIL) … (NIL NIL NIL NIL); skip the markers.
    if (local === null || domain === null) continue;
    out.push({ name: decode(str(name) ?? ""), address: `${local}@${domain}` });
  }
  return out;
}

export function parseEnvelope(token: ImapToken | undefined, decode: WordDecoder = (s) => s): Envelope {
  const items = list(token);
  return {
    date: str(items[0]),
    subject: decode(str(items[1]) ?? ""),
    from: addresses(items[2], decode),
    sender: addresses(items[3], decode),
    replyTo: addresses(items[4], decode),
    to: addresses(items[5], decode),
    cc: addresses(items[6], decode),
    bcc: addresses(items[7], decode),
    inReplyTo: str(items[8]),
    messageId: str(items[9]),
  };
}

export interface BodyPart {
  /** Section number for BODY[…]: "1", "1.2", …; "" for the multipart root. */
  part: string;
  /** Lower-cased "type/subtype". */
  type: string;
  params: Record<string, string>;
  id: string | null;
  description: string | null;
  encoding: string | null;
  size: number | null;
  lines: number | null;
  disposition: string | null;
  dispositionParams: Record<string, string>;
  children: BodyPart[];
}

function params(token: ImapToken | undefined): BodyPart["params"] {
  const items = list(token);
  const out: Record<string, string> = {};
  for (let i = 0; i + 1 < items.length; i += 2) {
    const key = str(items[i]);
    const value = str(items[i + 1]);
    if (key !== null && value !== null) out[key.toLowerCase()] = value;
  }
  return out;
}

function disposition(token: ImapToken | undefined): Pick<BodyPart, "disposition" | "dispositionParams"> {
  const items = list(token);
  return { disposition: str(items[0])?.toLowerCase() ?? null, dispositionParams: params(items[1]) };
}

/** BODYSTRUCTURE as a tree with section numbers. */
export function parseBodyStructure(token: ImapToken | undefined, part = ""): BodyPart {
  const items = list(token);
  if (items[0]?.type === "list") {
    const children: BodyPart[] = [];
    let i = 0;
    while (items[i]?.type === "list") {
      children.push(parseBodyStructure(items[i], part ? `${part}.${children.length + 1}` : String(children.length + 1)));
      i++;
    }
    const subtype = (str(items[i]) ?? "mixed").toLowerCase();
    return {
      part,
      type: `multipart/${subtype}`,
      params: params(items[i + 1]),
      id: null,
      description: null,
      encoding: null,
      size: null,
      lines: null,
      ...disposition(items[i + 2]),
      children,
    };
  }
  const own = part || "1";
  const type = `${(str(items[0]) ?? "text").toLowerCase()}/${(str(items[1]) ?? "plain").toLowerCase()}`;
  let next = 7;
  let lines: number | null = null;
  const children: BodyPart[] = [];
  if (type === "message/rfc822") {
    // envelope, body, lines
    // The parts of an attached message are numbered below it: a multipart's
    // children are own.1, own.2 …, a single body is own.1.
    const multipart = list(items[8])[0]?.type === "list";
    children.push(parseBodyStructure(items[8], multipart ? own : `${own}.1`));
    lines = num(items[9]);
    next = 10;
  } else if (type.startsWith("text/")) {
    lines = num(items[7]);
    next = 8;
  }
  // Extension data: md5, disposition, language, location.
  return {
    part: own,
    type,
    params: params(items[2]),
    id: str(items[3]),
    description: str(items[4]),
    encoding: str(items[5])?.toLowerCase() ?? null,
    size: num(items[6]),
    lines,
    ...disposition(items[next + 1]),
    children,
  };
}

// ── Modified UTF-7 (mailbox names) ─────────────────────────────────────

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,";

/** Decodes a mailbox name from modified UTF-7. */
export function decodeUtf7(name: string): string {
  return name.replace(/&([A-Za-z0-9+,]*)-/g, (_, encoded: string) => {
    if (encoded === "") return "&";
    let bits = 0;
    let value = 0;
    const units: number[] = [];
    for (const char of encoded) {
      value = (value << 6) | B64.indexOf(char);
      bits += 6;
      if (bits >= 16) {
        bits -= 16;
        units.push((value >> bits) & 0xffff);
        value &= (1 << bits) - 1;
      }
    }
    return String.fromCharCode(...units);
  });
}

/** Encodes a mailbox name in modified UTF-7. */
export function encodeUtf7(name: string): string {
  let out = "";
  let pending: number[] = [];
  const flush = () => {
    if (!pending.length) return;
    let bits = 0;
    let value = 0;
    let encoded = "";
    for (const unit of pending) {
      value = (value << 16) | unit;
      bits += 16;
      while (bits >= 6) {
        bits -= 6;
        encoded += B64[(value >> bits) & 0x3f];
      }
      value &= (1 << bits) - 1;
    }
    if (bits > 0) encoded += B64[(value << (6 - bits)) & 0x3f];
    out += `&${encoded}-`;
    pending = [];
  };
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      flush();
      out += code === 0x26 ? "&-" : name[i];
    } else pending.push(code);
  }
  flush();
  return out;
}
