// A lean IMAP4rev1/IMAP4rev2 client for the browser mail client. It runs
// over any ByteStream (normally TLS from lib/mail/tls.ts on top of the
// server's relay), one command at a time, and parses responses with
// lib/mail/imap-parser.ts. Unsolicited updates (EXISTS, EXPUNGE, FETCH)
// reach the `onUpdate` listener, also during IDLE.

import { decodeWords } from "postal-mime";
import {
  type BodyPart,
  type Envelope,
  type ImapResponse,
  type ImapToken,
  type ResponseCode,
  decodeUtf7,
  encodeUtf7,
  list,
  num,
  parseBodyStructure,
  parseEnvelope,
  parseResponse,
  readResponse,
  str,
} from "./imap-parser";
import { xoauth2 } from "./oauth";
import { type ByteStream, concatBytes, StreamReader, utf8 } from "./transport";

export { decodeUtf7, encodeUtf7 } from "./imap-parser";
export type { BodyPart, Envelope, EnvelopeAddress } from "./imap-parser";

export class ImapError extends Error {
  constructor(
    readonly status: "NO" | "BAD" | "BYE" | "CLOSED" | "PROTOCOL" | "TIMEOUT",
    message: string,
    readonly code: ResponseCode | null = null,
    readonly command = "",
  ) {
    super(message);
    this.name = "ImapError";
  }

  /** The server refused the user name or password (or token). */
  get authFailed(): boolean {
    return this.code?.name === "AUTHENTICATIONFAILED" || this.code?.name === "AUTHORIZATIONFAILED" || (this.status === "NO" && /^(LOGIN|AUTHENTICATE)$/.test(this.command));
  }
}

/** A piece of a command: plain text (already safe) or a literal. */
type Piece = string | { literal: Uint8Array };
const LITERAL_PIECE = 256 * 1024;

export interface Mailbox {
  /** The name as the server spells it (modified UTF-7), for commands. */
  path: string;
  /** The decoded name for people. */
  name: string;
  delimiter: string | null;
  flags: string[];
  /** \Inbox, \Sent, \Drafts, \Trash, \Junk, \Archive, \All, \Flagged or null. */
  specialUse: string | null;
  subscribed?: boolean;
}

export interface MailboxStatus {
  path: string;
  readOnly: boolean;
  exists: number;
  recent: number;
  uidValidity: number | null;
  uidNext: number | null;
  flags: string[];
  permanentFlags: string[];
  /** CONDSTORE: null when the server does not keep mod-sequences for this mailbox. */
  highestModseq: bigint | null;
}

export interface FetchedMessage {
  seq: number;
  uid: number | null;
  flags?: string[];
  internalDate?: string;
  size?: number;
  envelope?: Envelope;
  bodyStructure?: BodyPart;
  modseq?: bigint;
  /** Body sections by their spec, e.g. "" (whole message), "TEXT", "1.2", "HEADER.FIELDS (FROM)". */
  bodies: Record<string, Uint8Array>;
}

export type ImapUpdate =
  | { type: "exists"; count: number }
  | { type: "expunge"; seq: number }
  | { type: "vanished"; uids: string; earlier: boolean }
  | { type: "fetch"; message: FetchedMessage }
  | { type: "alert"; text: string }
  | { type: "bye"; text: string };

export interface SearchQuery {
  all?: boolean;
  text?: string;
  body?: string;
  from?: string;
  to?: string;
  cc?: string;
  subject?: string;
  since?: Date;
  before?: Date;
  seen?: boolean;
  flagged?: boolean;
  answered?: boolean;
  deleted?: boolean;
  uid?: string;
  /** HEADER <name> <value>: the header field contains the value (Message-ID, List-Id). */
  header?: { name: string; value: string };
  /** CONDSTORE: only messages changed after this mod-sequence. */
  modseq?: bigint;
  /** Matches any of these (nested OR), e.g. the mails from, to or cc an address. */
  anyOf?: { from?: string; to?: string; cc?: string }[];
}

export interface ImapOptions {
  /** Called for unsolicited updates (new mail, expunges, flag changes, alerts). */
  onUpdate?: (update: ImapUpdate) => void;
  /** Milliseconds a command may take before the connection counts as dead (default 120 s). */
  commandTimeoutMs?: number;
}

const SPECIAL_USE = ["\\All", "\\Archive", "\\Drafts", "\\Flagged", "\\Junk", "\\Sent", "\\Trash"];

/** Guesses for servers without SPECIAL-USE, by common (also German) names. */
const NAME_GUESSES: [RegExp, string][] = [
  [/^(sent|sent items|sent messages|sent mail|gesendet|gesendete (objekte|elemente|nachrichten))$/i, "\\Sent"],
  [/^(drafts|entw(ü|ue)rfe)$/i, "\\Drafts"],
  [/^(trash|deleted|deleted items|deleted messages|papierkorb|gel(ö|oe)schte (objekte|elemente))$/i, "\\Trash"],
  [/^(junk|spam|junk e-mail|bulk mail|spamverdacht)$/i, "\\Junk"],
  [/^(archive|archiv)$/i, "\\Archive"],
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** dd-Mon-yyyy for SEARCH SINCE/BEFORE (date only, RFC 3501). */
export function imapDate(date: Date): string {
  return `${date.getUTCDate()}-${MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()}`;
}

/** "dd-Mon-yyyy hh:mm:ss +0000" for APPEND. */
export function imapDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `"${pad(date.getUTCDate())}-${MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000"`;
}

/** A UID or sequence set: only digits, ':', ',' and '*'. */
function assertSet(set: string): string {
  if (!/^(\d+|\*)(:(\d+|\*))?(,(\d+|\*)(:(\d+|\*))?)*$/.test(set)) throw new ImapError("PROTOCOL", `Not a message set: ${set}`);
  return set;
}

function assertFlag(flag: string): string {
  if (!/^\\?[A-Za-z0-9$_.\-]+$/.test(flag) || flag.length > 128) throw new ImapError("PROTOCOL", `Not a flag: ${flag}`);
  return flag;
}

function decodeHeaderWords(text: string): string {
  try {
    return decodeWords(text);
  } catch {
    return text;
  }
}

export class ImapClient {
  capabilities = new Set<string>();
  /** The mailbox currently selected, kept up to date by EXISTS/EXPUNGE. */
  selected: MailboxStatus | null = null;
  /** The server's greeting said PREAUTH: already logged in. */
  preauth = false;
  private utf8Accept = false;
  private reader: StreamReader;
  private tagCounter = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private current: {
    tag: string;
    name: string;
    untagged: ImapResponse[];
    resolve: (value: { untagged: ImapResponse[]; code: ResponseCode | null; text: string }) => void;
    reject: (error: Error) => void;
  } | null = null;
  private continuation: ((text: string) => void) | null = null;
  private closedWith: ImapError | null = null;
  private idleStop: (() => void) | null = null;
  private idleWatcher: ((update: ImapUpdate) => void) | null = null;
  // Counts new and removed mail reported in any response: an IDLE with
  // returnOnUpdate ends at once when some came between its call and its start.
  private mailboxChanges = 0;
  private greeting: Promise<void>;

  private constructor(
    private readonly stream: ByteStream,
    private readonly options: ImapOptions,
  ) {
    this.reader = new StreamReader(stream);
    let resolveGreeting!: () => void;
    let rejectGreeting!: (error: Error) => void;
    this.greeting = new Promise((resolve, reject) => {
      resolveGreeting = resolve;
      rejectGreeting = reject;
    });
    void this.loop(resolveGreeting, rejectGreeting);
  }

  /** Reads the server's greeting; resolves once the connection is ready for commands. */
  static async connect(stream: ByteStream, options: ImapOptions = {}): Promise<ImapClient> {
    const client = new ImapClient(stream, options);
    await client.greeting;
    if (client.capabilities.size === 0) await client.capability();
    return client;
  }

  has(capability: string): boolean {
    return this.capabilities.has(capability.toUpperCase());
  }

  /** Whether the connection is still usable. */
  get open(): boolean {
    return this.closedWith === null;
  }

  private setCapabilities(words: string[]) {
    this.capabilities = new Set(words.map((word) => word.toUpperCase()));
  }

  private async loop(resolveGreeting: () => void, rejectGreeting: (error: Error) => void) {
    let greeted = false;
    try {
      for (;;) {
        const bytes = await readResponse(this.reader);
        if (!bytes) throw new ImapError("CLOSED", "The server closed the connection");
        const response = parseResponse(bytes);
        if (!greeted) {
          if (response.kind !== "status" || response.tag !== null || response.status === "BAD") {
            throw new ImapError("PROTOCOL", "Not an IMAP server greeting");
          }
          if (response.status === "BYE") throw new ImapError("BYE", response.text || "The server refused the connection");
          if (response.status === "PREAUTH") this.preauth = true;
          if (response.code?.name === "CAPABILITY") this.setCapabilities(response.code.args);
          greeted = true;
          resolveGreeting();
          continue;
        }
        this.dispatch(response);
      }
    } catch (error) {
      const failure = error instanceof ImapError ? error : new ImapError("PROTOCOL", (error as Error).message);
      this.fail(failure);
      if (!greeted) rejectGreeting(failure);
    }
  }

  private fail(error: ImapError) {
    if (this.closedWith) return;
    this.closedWith = error;
    this.idleStop = null;
    const current = this.current;
    this.current = null;
    current?.reject(error);
    this.continuation = null;
    this.stream.close();
  }

  private dispatch(response: ImapResponse) {
    if (response.kind === "continuation") {
      const waiting = this.continuation;
      this.continuation = null;
      waiting?.(response.text);
      return;
    }
    if (response.kind === "status" && response.tag !== null) {
      const current = this.current;
      if (!current || current.tag !== response.tag) return;
      this.current = null;
      if (response.code?.name === "CAPABILITY") this.setCapabilities(response.code.args);
      if (response.status === "OK") current.resolve({ untagged: current.untagged, code: response.code, text: response.text });
      else current.reject(new ImapError(response.status === "NO" ? "NO" : "BAD", response.text || `${current.name} failed`, response.code, current.name));
      return;
    }
    // Untagged.
    this.current?.untagged.push(response);
    if (response.kind === "status") {
      if (response.code?.name === "CAPABILITY") this.setCapabilities(response.code.args);
      if (response.code?.name === "ALERT") this.emit({ type: "alert", text: response.text });
      if (response.status === "BYE") {
        this.emit({ type: "bye", text: response.text });
        if (this.current?.name !== "LOGOUT") this.fail(new ImapError("BYE", response.text || "The server ended the session"));
      }
      return;
    }
    switch (response.name) {
      case "CAPABILITY":
        this.setCapabilities(response.tokens.map((token) => str(token) ?? "").filter(Boolean));
        break;
      case "EXISTS":
        if (this.selected && response.number !== null) this.selected.exists = response.number;
        // What a mailbox holds when it is opened is no news.
        if (response.number !== null && this.current?.name !== "SELECT" && this.current?.name !== "EXAMINE") this.emit({ type: "exists", count: response.number });
        break;
      case "RECENT":
        if (this.selected && response.number !== null) this.selected.recent = response.number;
        break;
      case "EXPUNGE":
        if (this.selected && this.selected.exists > 0) this.selected.exists--;
        if (response.number !== null) this.emit({ type: "expunge", seq: response.number });
        break;
      case "VANISHED": {
        const earlier = list(response.tokens[0]).some((token) => str(token)?.toUpperCase() === "EARLIER");
        const uids = str(response.tokens[earlier ? 1 : 0]) ?? "";
        this.emit({ type: "vanished", uids, earlier });
        break;
      }
      case "FETCH":
        // Fetches outside a FETCH command are flag changes pushed by the server.
        if (this.current?.name !== "FETCH" && response.number !== null) {
          this.emit({ type: "fetch", message: this.parseFetch(response.number, response.tokens) });
        }
        break;
    }
  }

  private emit(update: ImapUpdate) {
    this.options.onUpdate?.(update);
    if (update.type === "exists" || update.type === "expunge" || update.type === "vanished") this.mailboxChanges++;
    this.idleWatcher?.(update);
  }

  private nextTag(): string {
    this.tagCounter++;
    return `F${this.tagCounter}`;
  }

  /** Runs one command (queued behind the others; ends IDLE first). A function makes its text when its turn comes. */
  private run(
    name: string,
    pieces: Piece[] | (() => Piece[]),
    respond?: (challenge: string) => string,
  ): Promise<{ untagged: ImapResponse[]; code: ResponseCode | null; text: string }> {
    this.idleStop?.();
    const task = this.queue.then(() => this.send(name, typeof pieces === "function" ? pieces() : pieces, respond));
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async send(name: string, pieces: Piece[], respond?: (challenge: string) => string) {
    if (this.closedWith) throw this.closedWith;
    const tag = this.nextTag();
    const result = new Promise<{ untagged: ImapResponse[]; code: ResponseCode | null; text: string }>((resolve, reject) => {
      this.current = { tag, name, untagged: [], resolve, reject };
    });
    // Should the connection end while the command is still being written.
    result.catch(() => undefined);
    const timeoutMs = this.options.commandTimeoutMs ?? 120_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expire = () => {};
    const timeout = new Promise<never>((_, reject) => {
      expire = () => {
        const error = new ImapError("TIMEOUT", `${name} timed out`, null, name);
        this.fail(error);
        reject(error);
      };
    });
    timeout.catch(() => undefined);
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(expire, timeoutMs);
    };
    wait();
    try {
      const literalPlus = this.has("LITERAL+");
      const literalMinus = this.has("LITERAL-");
      let text = `${tag} `;
      for (const piece of pieces) {
        if (typeof piece === "string") {
          text += piece;
          continue;
        }
        const length = piece.literal.length;
        const nonSync = literalPlus || (literalMinus && length <= 4096);
        text += `{${length}${nonSync ? "+" : ""}}\r\n`;
        const ready = nonSync ? null : new Promise<string>((resolve) => (this.continuation = resolve));
        await this.stream.write(utf8(text));
        text = "";
        if (ready) await Promise.race([ready, result, timeout]);
        // The time is for getting on, not for all of a large mail on a slow line.
        for (let at = 0; at < length; at += LITERAL_PIECE) {
          if (this.closedWith) throw this.closedWith;
          await this.stream.write(piece.literal.subarray(at, at + LITERAL_PIECE));
          wait();
        }
      }
      if (respond) {
        // SASL: answer every continuation request until the tagged result.
        const install = () => {
          this.continuation = (challenge) => {
            install();
            this.stream.write(utf8(`${respond(challenge)}\r\n`)).catch(() => undefined);
          };
        };
        install();
      }
      await this.stream.write(utf8(`${text}\r\n`));
      return await Promise.race([result, timeout]);
    } finally {
      clearTimeout(timer);
      if (respond) this.continuation = null;
    }
  }

  /** A string argument: quoted when it is safe, else a literal. */
  private string(value: string): Piece {
    const asciiOnly = /^[\x20-\x7e]*$/.test(value);
    const utf8Quoted = this.utf8Accept && !/[\x00-\x1f\x7f]/.test(value);
    if ((asciiOnly || utf8Quoted) && value.length < 1000) return `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
    return { literal: utf8(value) };
  }

  private mailboxArg(path: string): Piece {
    return this.string(path);
  }

  /** The mailbox path for a name people typed (modified UTF-7 unless UTF8=ACCEPT is on). */
  encodeMailbox(name: string): string {
    return this.utf8Accept ? name : encodeUtf7(name);
  }

  decodeMailbox(path: string): string {
    return this.utf8Accept ? path : decodeUtf7(path);
  }

  // ── Commands ──────────────────────────────────────────────────────────

  async capability(): Promise<Set<string>> {
    await this.run("CAPABILITY", ["CAPABILITY"]);
    return this.capabilities;
  }

  async noop(): Promise<void> {
    await this.run("NOOP", ["NOOP"]);
  }

  /** RFC 2971 ID. Sends only what is given (nothing personal by default). */
  async id(fields: Record<string, string> | null = null): Promise<Record<string, string> | null> {
    const pieces: Piece[] = ["ID "];
    if (!fields || !Object.keys(fields).length) pieces.push("NIL");
    else {
      pieces.push("(");
      Object.entries(fields).forEach(([key, value], index) => {
        if (index) pieces.push(" ");
        pieces.push(this.string(key), " ", this.string(value));
      });
      pieces.push(")");
    }
    const { untagged } = await this.run("ID", pieces);
    const data = untagged.find((r) => r.kind === "data" && r.name === "ID");
    if (!data || data.kind !== "data") return null;
    const items = list(data.tokens[0]);
    const out: Record<string, string> = {};
    for (let i = 0; i + 1 < items.length; i += 2) {
      const key = str(items[i]);
      const value = str(items[i + 1]);
      if (key && value !== null) out[key] = value;
    }
    return out;
  }

  private refuseWithoutTls() {
    if (this.has("LOGINDISABLED")) throw new ImapError("NO", "The server does not allow logging in here", null, "LOGIN");
  }

  /** LOGIN with user name and password (quoted or as literals, whatever is safe). */
  async login(user: string, password: string): Promise<void> {
    this.refuseWithoutTls();
    const { code } = await this.run("LOGIN", ["LOGIN ", this.string(user), " ", this.string(password)]);
    if (code?.name !== "CAPABILITY") await this.capability();
  }

  private async authenticate(mechanism: string, initial: string): Promise<void> {
    this.refuseWithoutTls();
    // With SASL-IR the initial response goes with the command, else after the
    // server's first "+". Any further "+" (XOAUTH2 sends its error as a JSON
    // challenge) gets an empty line, so the server finishes with NO.
    const inline = this.has("SASL-IR");
    let answered = inline;
    const respond = () => {
      if (answered) return "";
      answered = true;
      return initial;
    };
    const command = inline ? `AUTHENTICATE ${mechanism} ${initial}` : `AUTHENTICATE ${mechanism}`;
    const result = await this.run("AUTHENTICATE", [command], respond);
    if (result.code?.name !== "CAPABILITY") await this.capability();
  }

  async authenticatePlain(user: string, password: string): Promise<void> {
    if (!this.has("AUTH=PLAIN")) throw new ImapError("NO", "The server does not offer AUTH=PLAIN", null, "AUTHENTICATE");
    await this.authenticate("PLAIN", base64(`\u0000${user}\u0000${password}`));
  }

  async authenticateXOAuth2(user: string, accessToken: string): Promise<void> {
    if (!this.has("AUTH=XOAUTH2")) throw new ImapError("NO", "The server does not offer XOAUTH2", null, "AUTHENTICATE");
    await this.authenticate("XOAUTH2", xoauth2(user, accessToken));
  }

  /** ENABLE extensions (CONDSTORE, QRESYNC, UTF8=ACCEPT); returns the ones the server turned on. */
  async enable(extensions: string[]): Promise<string[]> {
    if (!this.has("ENABLE")) return [];
    const wanted = extensions.filter((name) => this.has(name) || (name === "CONDSTORE" && this.has("QRESYNC")));
    if (!wanted.length) return [];
    for (const name of wanted) if (!/^[A-Z0-9=+\-]+$/i.test(name)) throw new ImapError("PROTOCOL", `Bad extension name: ${name}`);
    const { untagged } = await this.run("ENABLE", [`ENABLE ${wanted.join(" ")}`]);
    const enabled = untagged.flatMap((r) => (r.kind === "data" && r.name === "ENABLED" ? r.tokens.map((t) => (str(t) ?? "").toUpperCase()) : []));
    if (enabled.includes("UTF8=ACCEPT")) this.utf8Accept = true;
    return enabled;
  }

  /** All mailboxes, with their special use (from SPECIAL-USE or guessed by name). */
  async list(reference = "", pattern = "*"): Promise<Mailbox[]> {
    const pieces: Piece[] = ["LIST ", this.string(reference), " ", this.string(pattern)];
    if (this.has("SPECIAL-USE") && this.has("LIST-EXTENDED")) pieces.push(" RETURN (SPECIAL-USE)");
    const { untagged } = await this.run("LIST", pieces);
    return this.parseList(untagged, "LIST");
  }

  async lsub(reference = "", pattern = "*"): Promise<Mailbox[]> {
    const { untagged } = await this.run("LSUB", ["LSUB ", this.string(reference), " ", this.string(pattern)]);
    return this.parseList(untagged, "LSUB").map((mailbox) => ({ ...mailbox, subscribed: true }));
  }

  private parseList(untagged: ImapResponse[], command: string): Mailbox[] {
    const out: Mailbox[] = [];
    for (const response of untagged) {
      if (response.kind !== "data" || response.name !== command) continue;
      const [flagsToken, delimiterToken, pathToken] = response.tokens;
      const flags = list(flagsToken).map((token) => str(token) ?? "");
      const path = str(pathToken);
      if (path === null) continue;
      const delimiter = str(delimiterToken);
      const name = this.decodeMailbox(path);
      const leaf = delimiter ? name.split(delimiter).pop() ?? name : name;
      let specialUse = flags.find((flag) => SPECIAL_USE.some((use) => use.toLowerCase() === flag.toLowerCase())) ?? null;
      if (path.toUpperCase() === "INBOX") specialUse = "\\Inbox";
      if (!specialUse) specialUse = NAME_GUESSES.find(([pattern]) => pattern.test(leaf))?.[1] ?? null;
      out.push({ path, name, delimiter, flags, specialUse, subscribed: flags.some((flag) => flag.toLowerCase() === "\\subscribed") || undefined });
    }
    return out;
  }

  /** SELECT (read-write) or EXAMINE (read-only) a mailbox. */
  async select(path: string, options: { readOnly?: boolean; condstore?: boolean } = {}): Promise<MailboxStatus> {
    const command = options.readOnly ? "EXAMINE" : "SELECT";
    const pieces: Piece[] = [`${command} `, this.mailboxArg(path)];
    if (options.condstore && this.has("CONDSTORE")) pieces.push(" (CONDSTORE)");
    this.selected = null;
    const { untagged, code } = await this.run(command, pieces);
    const status: MailboxStatus = {
      path,
      readOnly: code?.name === "READ-ONLY" || !!options.readOnly,
      exists: 0,
      recent: 0,
      uidValidity: null,
      uidNext: null,
      flags: [],
      permanentFlags: [],
      highestModseq: null,
    };
    for (const response of untagged) {
      if (response.kind === "data") {
        if (response.name === "EXISTS" && response.number !== null) status.exists = response.number;
        if (response.name === "RECENT" && response.number !== null) status.recent = response.number;
        if (response.name === "FLAGS") status.flags = list(response.tokens[0]).map((t) => str(t) ?? "");
      } else if (response.kind === "status" && response.code) {
        const { name, args } = response.code;
        if (name === "UIDVALIDITY") status.uidValidity = Number(args[0]);
        if (name === "UIDNEXT") status.uidNext = Number(args[0]);
        if (name === "PERMANENTFLAGS") status.permanentFlags = args;
        if (name === "HIGHESTMODSEQ" && /^\d+$/.test(args[0] ?? "")) status.highestModseq = BigInt(args[0]);
      }
    }
    this.selected = status;
    return status;
  }

  /**
   * STATUS of a mailbox that need not be selected: message count, unread
   * count, UIDNEXT and UIDVALIDITY – the folder list's unread numbers.
   * Not for the selected mailbox (RFC 3501 says the answer may be stale).
   */
  async status(path: string): Promise<{ messages: number | null; unseen: number | null; uidNext: number | null; uidValidity: number | null }> {
    const { untagged } = await this.run("STATUS", ["STATUS ", this.mailboxArg(path), " (MESSAGES UNSEEN UIDNEXT UIDVALIDITY)"]);
    const out = { messages: null as number | null, unseen: null as number | null, uidNext: null as number | null, uidValidity: null as number | null };
    for (const response of untagged) {
      if (response.kind !== "data" || response.name !== "STATUS") continue;
      const items = list(response.tokens[1]);
      for (let i = 0; i + 1 < items.length; i += 2) {
        const key = (str(items[i]) ?? "").toUpperCase();
        const value = num(items[i + 1]);
        if (key === "MESSAGES") out.messages = value;
        else if (key === "UNSEEN") out.unseen = value;
        else if (key === "UIDNEXT") out.uidNext = value;
        else if (key === "UIDVALIDITY") out.uidValidity = value;
      }
    }
    return out;
  }

  examine(path: string): Promise<MailboxStatus> {
    return this.select(path, { readOnly: true });
  }

  /**
   * UID FETCH. `items` are fetch attributes such as UID, FLAGS, ENVELOPE,
   * INTERNALDATE, RFC822.SIZE, BODYSTRUCTURE, "BODY.PEEK[]",
   * "BODY.PEEK[]<0.2048>", "BODY.PEEK[HEADER.FIELDS (REFERENCES)]".
   */
  async fetch(uids: string, items: string[], options: { changedSince?: bigint } = {}): Promise<FetchedMessage[]> {
    for (const item of items) {
      if (!/^[A-Z0-9.]+(\[[A-Z0-9.\- ()]*\](<\d+(\.\d+)?>)?)?$/i.test(item)) throw new ImapError("PROTOCOL", `Bad fetch item: ${item}`);
    }
    const all = items.some((item) => item.toUpperCase() === "UID") ? items : ["UID", ...items];
    let command = `UID FETCH ${assertSet(uids)} (${all.join(" ")})`;
    if (options.changedSince !== undefined && this.has("CONDSTORE")) command += ` (CHANGEDSINCE ${options.changedSince})`;
    const { untagged } = await this.run("FETCH", [command]);
    const out: FetchedMessage[] = [];
    for (const response of untagged) {
      if (response.kind === "data" && response.name === "FETCH" && response.number !== null) out.push(this.parseFetch(response.number, response.tokens));
    }
    return out;
  }

  /**
   * UID and flags of the newest `count` messages of the selected mailbox,
   * the oldest of them first: by position, so the size of the mailbox does
   * not matter.
   */
  async newest(count: number): Promise<{ uid: number; flags: string[] }[]> {
    let from = 1;
    const { untagged } = await this.run("FETCH", () => {
      // Only now: what ends an IDLE may have moved the positions.
      const exists = this.selected?.exists ?? 0;
      from = Math.max(1, exists - count + 1);
      return [exists ? `FETCH ${from}:* (UID FLAGS)` : "NOOP"];
    });
    const found = new Map<number, string[]>();
    for (const response of untagged) {
      if (response.kind !== "data" || response.name !== "FETCH" || response.number === null || response.number < from) continue;
      const message = this.parseFetch(response.number, response.tokens);
      if (message.uid && message.flags) found.set(message.uid, message.flags);
    }
    return [...found].map(([uid, flags]) => ({ uid, flags })).sort((a, b) => a.uid - b.uid).slice(-count);
  }

  /**
   * How many messages of the selected mailbox are unread. The number alone
   * with ESEARCH (RFC 4731); else the list of them, or for a very large
   * mailbox STATUS: the list comes on one line.
   */
  async unseen(): Promise<number> {
    const { exists = 0, path = "" } = this.selected ?? {};
    if (this.has("ESEARCH")) {
      const { untagged } = await this.run("SEARCH", ["UID SEARCH RETURN (COUNT) UNSEEN"]);
      for (const response of untagged) {
        if (response.kind !== "data" || response.name !== "ESEARCH") continue;
        const at = response.tokens.findIndex((token) => str(token)?.toUpperCase() === "COUNT");
        const count = at < 0 ? null : num(response.tokens[at + 1]);
        if (count !== null) return count;
      }
    }
    if (exists > 50_000) {
      const { unseen } = await this.status(path);
      if (unseen !== null) return unseen;
    }
    return (await this.search({ seen: false })).length;
  }

  private parseFetch(seq: number, tokens: ImapToken[]): FetchedMessage {
    const items = list(tokens[0]);
    const message: FetchedMessage = { seq, uid: null, bodies: {} };
    for (let i = 0; i + 1 < items.length; i += 2) {
      const key = (str(items[i]) ?? "").toUpperCase();
      const value = items[i + 1];
      if (key === "UID") message.uid = num(value);
      else if (key === "FLAGS") message.flags = list(value).map((t) => str(t) ?? "");
      else if (key === "INTERNALDATE") message.internalDate = str(value) ?? undefined;
      else if (key === "RFC822.SIZE") message.size = num(value) ?? undefined;
      else if (key === "ENVELOPE") message.envelope = parseEnvelope(value, decodeHeaderWords);
      else if (key === "BODYSTRUCTURE" || key === "BODY") message.bodyStructure = parseBodyStructure(value);
      else if (key === "MODSEQ") {
        const modseq = str(list(value)[0]);
        if (modseq && /^\d+$/.test(modseq)) message.modseq = BigInt(modseq);
      } else if (key.startsWith("BODY[") || key.startsWith("BINARY[")) {
        const section = /\[(.*)\]/.exec(str(items[i]) ?? "")?.[1] ?? "";
        const bytes = value.type === "string" ? value.bytes : new Uint8Array(0);
        message.bodies[section] = bytes;
      }
    }
    return message;
  }

  /** The common list view data for a range of UIDs. */
  fetchEnvelopes(uids: string, options: { changedSince?: bigint; bodyStructure?: boolean; references?: boolean } = {}): Promise<FetchedMessage[]> {
    const items = ["UID", "FLAGS", "INTERNALDATE", "RFC822.SIZE", "ENVELOPE"];
    if (options.bodyStructure) items.push("BODYSTRUCTURE");
    // The References header for conversations (ENVELOPE has In-Reply-To only).
    if (options.references) items.push(REFERENCES_ITEM);
    if (options.changedSince !== undefined && this.has("CONDSTORE")) items.push("MODSEQ");
    return this.fetch(uids, items, options);
  }

  /** One message's raw bytes (or a section, or a partial range); never sets \Seen. */
  async fetchBody(uid: number, options: { section?: string; partial?: [number, number] } = {}): Promise<Uint8Array | null> {
    const section = options.section ?? "";
    const partial = options.partial ? `<${options.partial[0]}.${options.partial[1]}>` : "";
    const [message] = await this.fetch(String(uid), [`BODY.PEEK[${section}]${partial}`]);
    if (!message) return null;
    return message.bodies[section] ?? Object.values(message.bodies)[0] ?? null;
  }

  /** UID SEARCH. Non-ASCII text goes as UTF-8 (CHARSET UTF-8 unless UTF8=ACCEPT is on). */
  async search(query: SearchQuery): Promise<number[]> {
    const pieces: Piece[] = [];
    let needsCharset = false;
    const add = (key: string, value?: string) => {
      pieces.push(` ${key}`);
      if (value !== undefined) {
        if (!/^[\x20-\x7e]*$/.test(value)) needsCharset = true;
        pieces.push(" ", this.string(value));
      }
    };
    if (query.uid) add(`UID ${assertSet(query.uid)}`);
    if (query.text !== undefined) add("TEXT", query.text);
    if (query.body !== undefined) add("BODY", query.body);
    if (query.from !== undefined) add("FROM", query.from);
    if (query.to !== undefined) add("TO", query.to);
    if (query.cc !== undefined) add("CC", query.cc);
    if (query.subject !== undefined) add("SUBJECT", query.subject);
    if (query.header) {
      // A field name is an atom of printable characters without a colon.
      if (!/^[A-Za-z0-9-]{1,76}$/.test(query.header.name)) throw new ImapError("PROTOCOL", "Not a header name");
      add(`HEADER ${query.header.name}`, query.header.value);
    }
    if (query.since) add(`SINCE ${imapDate(query.since)}`);
    if (query.before) add(`BEFORE ${imapDate(query.before)}`);
    if (query.seen !== undefined) add(query.seen ? "SEEN" : "UNSEEN");
    if (query.flagged !== undefined) add(query.flagged ? "FLAGGED" : "UNFLAGGED");
    if (query.answered !== undefined) add(query.answered ? "ANSWERED" : "UNANSWERED");
    if (query.deleted !== undefined) add(query.deleted ? "DELETED" : "UNDELETED");
    if (query.modseq !== undefined && this.has("CONDSTORE")) add(`MODSEQ ${query.modseq}`);
    // OR takes two keys: n alternatives are n-1 ORs in front of them, each
    // one in parentheses ("OR OR (FROM a) (TO a) (CC a)").
    const alternatives = (query.anyOf ?? []).filter((a) => a.from !== undefined || a.to !== undefined || a.cc !== undefined);
    if (alternatives.length) {
      for (let i = 1; i < alternatives.length; i++) pieces.push(" OR");
      for (const a of alternatives) {
        pieces.push(" (");
        const start = pieces.length;
        if (a.from !== undefined) add("FROM", a.from);
        if (a.to !== undefined) add("TO", a.to);
        if (a.cc !== undefined) add("CC", a.cc);
        // The first key of the group without its leading space.
        pieces[start] = (pieces[start] as string).trimStart();
        pieces.push(")");
      }
    }
    if (!pieces.length || query.all) add("ALL");
    const charset = needsCharset && !this.utf8Accept ? " CHARSET UTF-8" : "";
    const { untagged } = await this.run("SEARCH", [`UID SEARCH${charset}`, ...pieces]);
    const uids: number[] = [];
    for (const response of untagged) {
      if (response.kind !== "data" || response.name !== "SEARCH") continue;
      for (const token of response.tokens) {
        const value = num(token);
        if (value !== null) uids.push(value);
      }
    }
    return uids;
  }

  /**
   * UID THREAD (RFC 5256) with REFERENCES where the server offers it:
   * the conversations among `uids` as lists of UIDs, each in the server's
   * order (parents before replies). Null without THREAD=REFERENCES.
   */
  async thread(uids: string): Promise<number[][] | null> {
    if (!this.has("THREAD=REFERENCES")) return null;
    const { untagged } = await this.run("THREAD", [`UID THREAD REFERENCES UTF-8 UID ${assertSet(uids)}`]);
    const out: number[][] = [];
    for (const response of untagged) {
      if (response.kind !== "data" || response.name !== "THREAD") continue;
      for (const token of response.tokens) {
        const group = threadUids(token);
        if (group.length) out.push(group);
      }
    }
    return out;
  }

  /** UID STORE: "+" adds, "-" removes, "" replaces the flags. */
  async store(uids: string, mode: "+" | "-" | "", flags: string[], options: { silent?: boolean; unchangedSince?: bigint } = {}): Promise<FetchedMessage[]> {
    const unchanged = options.unchangedSince !== undefined && this.has("CONDSTORE") ? ` (UNCHANGEDSINCE ${options.unchangedSince})` : "";
    const item = `${mode}FLAGS${options.silent ? ".SILENT" : ""}`;
    const { untagged } = await this.run("STORE", [`UID STORE ${assertSet(uids)}${unchanged} ${item} (${flags.map(assertFlag).join(" ")})`]);
    return untagged.flatMap((r) => (r.kind === "data" && r.name === "FETCH" && r.number !== null ? [this.parseFetch(r.number, r.tokens)] : []));
  }

  /** UID COPY; returns the COPYUID mapping when the server reports it (UIDPLUS). */
  async copy(uids: string, destination: string): Promise<ResponseCode | null> {
    const { code } = await this.run("COPY", [`UID COPY ${assertSet(uids)} `, this.mailboxArg(destination)]);
    return code?.name === "COPYUID" ? code : null;
  }

  /**
   * UID MOVE; without MOVE: COPY, mark \Deleted and expunge (only these UIDs
   * with UIDPLUS; without it a plain EXPUNGE, which also removes other
   * messages already marked \Deleted in this mailbox). Returns the COPYUID
   * mapping when the server reports it.
   */
  async move(uids: string, destination: string): Promise<ResponseCode | null> {
    if (this.has("MOVE")) {
      const { untagged, code } = await this.run("MOVE", [`UID MOVE ${assertSet(uids)} `, this.mailboxArg(destination)]);
      if (code?.name === "COPYUID") return code;
      // RFC 6851: in an untagged OK before the EXPUNGE responses.
      for (const r of untagged) if (r.kind === "status" && r.code?.name === "COPYUID") return r.code;
      return null;
    }
    const code = await this.copy(uids, destination);
    await this.store(uids, "+", ["\\Deleted"], { silent: true });
    await this.expunge(uids);
    return code;
  }

  /** EXPUNGE; with UIDPLUS and a UID set only those messages. */
  async expunge(uids?: string): Promise<void> {
    if (uids && this.has("UIDPLUS")) await this.run("EXPUNGE", [`UID EXPUNGE ${assertSet(uids)}`]);
    else await this.run("EXPUNGE", ["EXPUNGE"]);
  }

  /** APPEND a message (drafts, sent copies); returns the new UID with UIDPLUS. */
  async append(path: string, message: Uint8Array, options: { flags?: string[]; date?: Date } = {}): Promise<{ uidValidity: number; uid: number } | null> {
    const pieces: Piece[] = ["APPEND ", this.mailboxArg(path)];
    if (options.flags?.length) pieces.push(` (${options.flags.map(assertFlag).join(" ")})`);
    if (options.date) pieces.push(` ${imapDateTime(options.date)}`);
    pieces.push(" ", { literal: message });
    const { code } = await this.run("APPEND", pieces);
    if (code?.name === "APPENDUID" && code.args.length >= 2) return { uidValidity: Number(code.args[0]), uid: Number(code.args[1]) };
    return null;
  }

  async create(path: string): Promise<void> {
    await this.run("CREATE", ["CREATE ", this.mailboxArg(path)]);
  }

  /**
   * IDLE until `timeoutMs` passes (default 25 minutes, below the 29 the RFC
   * allows), `signal` aborts, or (with `returnOnUpdate`) the server reports
   * new or removed mail. Any other command ends IDLE first. Without IDLE
   * support it waits and sends NOOP. Call it in a loop to stay idle.
   */
  async idle(options: { timeoutMs?: number; signal?: AbortSignal; returnOnUpdate?: boolean } = {}): Promise<void> {
    const timeoutMs = options.timeoutMs ?? 25 * 60_000;
    if (!this.has("IDLE")) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(timeoutMs, 60_000));
        options.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          resolve();
        });
      });
      if (!options.signal?.aborted) await this.noop();
      return;
    }
    // A command issued before IDLE is under way (queued, or waiting for the
    // server's "+") must not wait behind it: it cancels the IDLE early.
    let cancelled = false;
    const changesAtCall = this.mailboxChanges;
    const cancelEarly = () => {
      cancelled = true;
    };
    this.idleStop = cancelEarly;
    const task = this.queue.then(async () => {
      if (this.idleStop === cancelEarly && cancelled) this.idleStop = null;
      if (this.closedWith) throw this.closedWith;
      if (options.signal?.aborted || cancelled) return;
      const tag = this.nextTag();
      const done = new Promise<{ untagged: ImapResponse[]; code: ResponseCode | null; text: string }>((resolve, reject) => {
        this.current = { tag, name: "IDLE", untagged: [], resolve, reject };
      });
      const ready = new Promise<string>((resolve) => (this.continuation = resolve));
      await this.stream.write(utf8(`${tag} IDLE\r\n`));
      await Promise.race([ready, done]);
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        if (stopped) return;
        stopped = true;
        this.idleStop = null;
        this.idleWatcher = null;
        clearTimeout(timer);
        this.stream.write(utf8("DONE\r\n")).catch(() => undefined);
        // A dead connection never answers DONE: give up after 30 seconds.
        const guard = setTimeout(() => {
          if (this.current?.tag === tag) this.fail(new ImapError("TIMEOUT", "IDLE did not end", null, "IDLE"));
        }, 30_000);
        done.finally(() => clearTimeout(guard)).catch(() => undefined);
      };
      timer = setTimeout(stop, timeoutMs);
      if (options.returnOnUpdate) {
        this.idleWatcher = (update) => {
          if (update.type === "exists" || update.type === "expunge" || update.type === "vanished") stop();
        };
      }
      options.signal?.addEventListener("abort", stop);
      this.idleStop = stop;
      // Aborted while waiting for the server's "+": the listener above
      // came too late to hear it.
      if (cancelled || options.signal?.aborted || (options.returnOnUpdate && this.mailboxChanges !== changesAtCall)) stop();
      try {
        await done;
      } finally {
        stop();
        options.signal?.removeEventListener("abort", stop);
      }
    });
    this.queue = task.catch(() => undefined);
    return task;
  }

  /** LOGOUT and close the connection. */
  async logout(): Promise<void> {
    try {
      if (this.open) await this.run("LOGOUT", ["LOGOUT"]);
    } catch {
      // closing anyway
    } finally {
      this.close();
    }
  }

  close(): void {
    this.fail(new ImapError("CLOSED", "The connection was closed"));
  }
}

function base64(text: string): string {
  const bytes = utf8(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The fetch item of the References header (fetchEnvelopes with `references`). */
export const REFERENCES_ITEM = "BODY.PEEK[HEADER.FIELDS (REFERENCES)]";

// All UIDs of one THREAD tree "(3 6 (4 23)(44 7 96))", depth first.
function threadUids(token: ImapToken): number[] {
  if (token.type !== "list") {
    const value = num(token);
    return value === null ? [] : [value];
  }
  return token.items.flatMap(threadUids);
}
