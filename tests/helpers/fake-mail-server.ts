// A small IMAP and SMTP server over TLS 1.3 for the mail client's browser
// spec (tests/browser/mail.spec.ts) and the gallery's mail scenes
// (scripts/gallery/mail-seed.ts): one account, folders with special use,
// messages kept in memory, enough of IMAP4rev1 for the client (LIST,
// STATUS, SELECT, UID SEARCH (also HEADER)/FETCH/STORE/MOVE/EXPUNGE, CREATE, APPEND, IDLE) and of
// SMTP for sending (EHLO, AUTH PLAIN/LOGIN, MAIL, RCPT, DATA). The
// certificate comes from a throwaway test CA (tests/helpers/mail-net.ts,
// openssl at runtime); the browser trusts it only in the e2e build
// (lib/mail/tls.ts E2E_ROOTS_GLOBAL). Reached through the relay's e2e route
// (lib/mail-relay.ts e2eMailRoutes). Never touches the network.
import type { Socket } from "node:net";
import { createServer, type Server, type TLSSocket } from "node:tls";
import { makeTestPki, type TestPki } from "./mail-net";

export type FakeMessage = { uid: number; flags: string[]; raw: Buffer; internalDate: Date };
export type FakeMailbox = { path: string; specialUse: string | null; uidValidity: number; uidNext: number; messages: FakeMessage[] };
export type SentMail = { from: string; to: string[]; data: string };

const CRLF = "\r\n";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ---- MIME, as little as the server needs ----

type Mime = { headers: Map<string, string>; headerText: string; body: Buffer; parts: Mime[]; type: string; subtype: string; params: Record<string, string> };

function splitHead(raw: Buffer): { head: string; body: Buffer } {
  const index = raw.indexOf("\r\n\r\n");
  if (index < 0) return { head: raw.toString("utf8"), body: Buffer.alloc(0) };
  return { head: raw.subarray(0, index).toString("utf8"), body: raw.subarray(index + 4) };
}
function headerMap(head: string) {
  const map = new Map<string, string>();
  for (const line of head.replace(/\r\n[ \t]+/g, " ").split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon > 0) {
      const key = line.slice(0, colon).trim().toLowerCase();
      if (!map.has(key)) map.set(key, line.slice(colon + 1).trim());
    }
  }
  return map;
}
function contentType(value: string | undefined) {
  const [kind, ...rest] = (value || "text/plain; charset=us-ascii").split(";");
  const [type, subtype] = kind.trim().toLowerCase().split("/");
  const params: Record<string, string> = {};
  for (const p of rest) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).trim().toLowerCase()] = p.slice(eq + 1).trim().replace(/^"(.*)"$/, "$1");
  }
  return { type: type || "text", subtype: subtype || "plain", params };
}
function parseMime(raw: Buffer): Mime {
  const { head, body } = splitHead(raw);
  const headers = headerMap(head);
  const { type, subtype, params } = contentType(headers.get("content-type"));
  const parts: Mime[] = [];
  if (type === "multipart" && params.boundary) {
    const text = body.toString("latin1");
    const pieces = text.split(`--${params.boundary}`);
    for (const piece of pieces.slice(1)) {
      if (piece.startsWith("--")) break;
      parts.push(parseMime(Buffer.from(piece.replace(/^\r\n/, "").replace(/\r\n$/, ""), "latin1")));
    }
  }
  return { headers, headerText: head, body, parts, type, subtype, params };
}

const quote = (value: string | null | undefined): string => {
  if (value === null || value === undefined) return "NIL";
  const bytes = Buffer.from(value, "utf8");
  if (/^[\x20-\x7e]*$/.test(value) && !/["\\]/.test(value)) return `"${value}"`;
  return `{${bytes.length}}\r\n${value}`;
};
function addressList(value: string | undefined): string {
  if (!value) return "NIL";
  const items = value
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const angle = /^(.*)<([^>]+)>$/.exec(part);
      const name = angle ? angle[1].trim().replace(/^"(.*)"$/, "$1") : "";
      const address = (angle ? angle[2] : part).trim();
      const [local, domain] = address.split("@");
      return `(${name ? quote(name) : "NIL"} NIL ${quote(local)} ${quote(domain ?? "")})`;
    });
  return items.length ? `(${items.join("")})` : "NIL";
}
function envelope(message: FakeMessage): string {
  const h = parseMime(message.raw).headers;
  const from = addressList(h.get("from"));
  return `(${quote(h.get("date") ?? null)} ${quote(h.get("subject") ?? "")} ${from} ${from} ${addressList(h.get("reply-to")) === "NIL" ? from : addressList(h.get("reply-to"))} ${addressList(h.get("to"))} ${addressList(h.get("cc"))} NIL ${quote(h.get("in-reply-to") ?? null)} ${quote(h.get("message-id") ?? null)})`;
}
function bodyStructure(mime: Mime): string {
  if (mime.parts.length) return `(${mime.parts.map(bodyStructure).join("")} ${quote(mime.subtype)} ("boundary" ${quote(mime.params.boundary)}) NIL NIL NIL)`;
  const params = Object.entries(mime.params);
  const paramList = params.length ? `(${params.map(([k, v]) => `${quote(k)} ${quote(v)}`).join(" ")})` : "NIL";
  const encoding = quote((mime.headers.get("content-transfer-encoding") || "7bit").toLowerCase());
  const disposition = mime.headers.get("content-disposition");
  let dispositionList = "NIL";
  if (disposition) {
    const [kind, ...rest] = disposition.split(";");
    const dParams = rest.map((p) => p.split("=")).filter((p) => p.length === 2).map(([k, v]) => `${quote(k.trim().toLowerCase())} ${quote(v.trim().replace(/^"(.*)"$/, "$1"))}`);
    dispositionList = `(${quote(kind.trim().toLowerCase())} ${dParams.length ? `(${dParams.join(" ")})` : "NIL"})`;
  }
  const id = mime.headers.get("content-id") ?? null;
  const base = `${quote(mime.type)} ${quote(mime.subtype)} ${paramList} ${quote(id)} NIL ${encoding} ${mime.body.length}`;
  if (mime.type === "text") return `(${base} ${mime.body.toString("latin1").split("\r\n").length} NIL ${dispositionList} NIL NIL)`;
  return `(${base} NIL ${dispositionList} NIL NIL)`;
}
function section(message: FakeMessage, spec: string): Buffer {
  if (!spec) return message.raw;
  const mime = parseMime(message.raw);
  if (spec.toUpperCase() === "TEXT") return mime.body;
  if (spec.toUpperCase() === "HEADER") return Buffer.from(`${mime.headerText}\r\n\r\n`, "utf8");
  // HEADER.FIELDS (REFERENCES …): only those header lines (with their folded continuations).
  const fields = /^HEADER\.FIELDS \(([^)]*)\)$/i.exec(spec);
  if (fields) {
    const names = fields[1].split(/\s+/).map((n) => n.toLowerCase());
    const kept = mime.headerText
      .split(/\r\n(?![ \t])/)
      .filter((line) => names.includes(line.split(":")[0].trim().toLowerCase()));
    return Buffer.from(`${kept.map((l) => `${l}\r\n`).join("")}\r\n`, "utf8");
  }
  // A part's own MIME header ("1.MIME", "2.1.MIME").
  const header = /^(.+)\.MIME$/i.exec(spec);
  let node = mime;
  for (const n of (header ? header[1] : spec).split(".")) {
    const index = Number(n) - 1;
    if (!node.parts.length && index === 0) continue;
    node = node.parts[index];
    if (!node) return Buffer.alloc(0);
  }
  return header ? Buffer.from(`${node.headerText}\r\n\r\n`, "utf8") : node.body;
}
const imapDate = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `"${pad(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0000"`;
};

// ---- Commands ----

// A command line with its literals replaced by markers \u0000<n>\u0000.
type Command = { tag: string; text: string; literals: Buffer[] };

function tokens(text: string, literals: Buffer[]): (string | string[])[] {
  const out: (string | string[])[] = [];
  const stack: (string | string[])[][] = [out];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === " ") {
      i++;
    } else if (c === "(") {
      const list: string[] = [];
      stack[stack.length - 1].push(list);
      stack.push(list as unknown as (string | string[])[]);
      i++;
    } else if (c === ")") {
      stack.pop();
      i++;
    } else if (c === '"') {
      let value = "";
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\") i++;
        value += text[i++];
      }
      i++;
      stack[stack.length - 1].push(value);
    } else if (c === "\u0000") {
      const end = text.indexOf("\u0000", i + 1);
      stack[stack.length - 1].push(literals[Number(text.slice(i + 1, end))].toString("utf8"));
      i = end + 1;
    } else {
      let value = "";
      let depth = 0;
      while (i < text.length && (depth > 0 || (text[i] !== " " && text[i] !== ")"))) {
        if (text[i] === "[") depth++;
        if (text[i] === "]") depth--;
        value += text[i++];
      }
      stack[stack.length - 1].push(value);
    }
  }
  return out;
}

function inSet(uid: number, set: string, max: number) {
  return set.split(",").some((range) => {
    const [a, b] = range.split(":");
    const from = a === "*" ? max : Number(a);
    const to = b === undefined ? from : b === "*" ? max : Number(b);
    return uid >= Math.min(from, to) && uid <= Math.max(from, to);
  });
}

export class FakeMailServer {
  readonly mailboxes = new Map<string, FakeMailbox>();
  readonly sent: SentMail[] = [];
  // Takes no new messages from the client (drafts, copies of what was sent);
  // a promise: says so only once it is settled.
  refuseAppend: boolean | Promise<void> = false;
  readonly host: string;
  readonly pki: TestPki;
  readonly user: string;
  readonly password: string;
  imapPort = 0;
  smtpPort = 0;
  // LIST is refused: the client does not learn the account's folders.
  refusesList = false;
  // More the server can: "ESEARCH" (counts), "THREAD=REFERENCES".
  extensions: string[] = [];
  // Holds back the answer to a command until the promise is settled.
  hold: ((command: string) => Promise<void> | undefined) | null = null;
  private servers: Server[] = [];
  private sockets = new Set<Socket>();
  // What the client sent (commands without their literals), for a failing test to show.
  readonly log: string[] = [];
  private idlers = new Set<{ socket: TLSSocket; box: () => FakeMailbox | null; known: () => number; setKnown: (n: number) => void }>();
  private clock: () => Date;

  constructor(options: { host: string; user: string; password: string; now?: () => Date }) {
    this.host = options.host;
    this.user = options.user;
    this.password = options.password;
    this.pki = makeTestPki(options.host);
    this.clock = options.now ?? (() => new Date());
    for (const [path, use] of [
      ["INBOX", null],
      ["Drafts", "\\Drafts"],
      ["Sent", "\\Sent"],
      ["Archive", "\\Archive"],
      ["Junk", "\\Junk"],
      ["Trash", "\\Trash"],
    ] as const)
      this.mailboxes.set(path, { path, specialUse: use, uidValidity: 1000 + this.mailboxes.size, uidNext: 1, messages: [] });
  }

  static async start(options: { host: string; user: string; password: string; imapPort?: number; smtpPort?: number; now?: () => Date }) {
    const server = new FakeMailServer(options);
    server.imapPort = await server.listen((socket) => server.imap(socket), options.imapPort ?? 0);
    server.smtpPort = await server.listen((socket) => server.smtp(socket), options.smtpPort ?? 0);
    return server;
  }

  get caPem() {
    return this.pki.caPem;
  }

  private listen(onSocket: (socket: TLSSocket) => void, port: number): Promise<number> {
    const server = createServer({ key: this.pki.key, cert: this.pki.cert, minVersion: "TLSv1.3" }, (socket) => {
      socket.on("error", () => {});
      onSocket(socket);
    });
    // From the first byte on, not only after the handshake: close() would wait
    // forever for a connection that finishes its handshake after it ran.
    server.on("connection", (socket: Socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
    });
    server.on("tlsClientError", () => {});
    this.servers.push(server);
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
    });
  }

  // Ends every connection too (a browser keeps its IMAP connection open).
  async close() {
    const closed = Promise.all(this.servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
    for (const socket of this.sockets) socket.destroy();
    await closed;
  }

  // Adds a message (as it arrives) and tells IDLE sessions of its mailbox.
  deliver(path: string, raw: string, flags: string[] = [], date = this.clock()): FakeMessage {
    const box = this.mailboxes.get(path)!;
    const message = { uid: box.uidNext++, flags, raw: Buffer.from(raw.replace(/\r?\n/g, "\r\n"), "utf8"), internalDate: date };
    box.messages.push(message);
    this.log.push(`(delivered to ${path}, ${this.idlers.size} idling)`);
    for (const idler of this.idlers)
      if (idler.box() === box) {
        idler.setKnown(box.messages.length);
        idler.socket.write(`* ${box.messages.length} EXISTS${CRLF}`);
      }
    return message;
  }

  private imap(socket: TLSSocket) {
    let buffer = Buffer.alloc(0);
    let pending: Command | null = null;
    let need = 0;
    let authed = false;
    let selected: FakeMailbox | null = null;
    let known = 0;
    let idleTag: string | null = null;
    const idler = { socket, box: () => selected, known: () => known, setKnown: (n: number) => (known = n) };
    const write = (text: string | Buffer) => socket.write(text);
    write(`* OK [CAPABILITY IMAP4rev1 IDLE UIDPLUS MOVE SPECIAL-USE LIST-EXTENDED ENABLE AUTH=PLAIN SASL-IR] fake ready${CRLF}`);
    socket.on("close", () => this.idlers.delete(idler));
    const finish = (command: Command) => {
      try {
        this.log.push(`${command.tag} ${command.text.replace(/\u0000\d+\u0000/g, "{…}").slice(0, 80)}`);
        if (idleTag) return;
        // Like a real server: news of the selected mailbox with the next
        // command's answer (and before IDLE starts).
        if (selected && known !== selected.messages.length) {
          known = selected.messages.length;
          write(`* ${known} EXISTS${CRLF}`);
        }
        const answer = () => this.run(command, {
          write,
          authed: () => authed,
          login: (ok) => (authed = ok),
          selected: () => selected,
          select: (box) => {
            selected = box;
            known = box?.messages.length ?? 0;
          },
          idle: (tag) => {
            idleTag = tag;
            this.idlers.add(idler);
          },
          end: () => socket.end(),
        });
        const held = this.hold?.(command.text);
        if (held) void held.then(answer);
        else answer();
      } catch {
        write(`${command.tag} BAD failed${CRLF}`);
      }
    };
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (need > 0) {
          if (buffer.length < need) return;
          pending!.literals.push(buffer.subarray(0, need));
          pending!.text += `\u0000${pending!.literals.length - 1}\u0000`;
          buffer = buffer.subarray(need);
          need = 0;
        }
        const end = buffer.indexOf("\r\n");
        if (end < 0) return;
        const line = buffer.subarray(0, end).toString("utf8");
        buffer = buffer.subarray(end + 2);
        if (idleTag) {
          if (line.trim().toUpperCase() === "DONE") {
            this.log.push("DONE");
            write(`${idleTag} OK IDLE done${CRLF}`);
            idleTag = null;
            this.idlers.delete(idler);
          }
          continue;
        }
        const literal = /\{(\d+)(\+?)\}$/.exec(line);
        const text = literal ? line.slice(0, literal.index) : line;
        if (!pending) {
          const space = text.indexOf(" ");
          pending = { tag: text.slice(0, space), text: text.slice(space + 1), literals: [] };
        } else pending.text += text;
        if (literal) {
          need = Number(literal[1]);
          if (!literal[2]) write(`+ go ahead${CRLF}`);
          continue;
        }
        const command = pending;
        pending = null;
        finish(command);
      }
    });
  }

  private run(
    command: Command,
    s: { write: (t: string | Buffer) => void; authed: () => boolean; login: (ok: boolean) => void; selected: () => FakeMailbox | null; select: (box: FakeMailbox | null) => void; idle: (tag: string) => void; end: () => void },
  ) {
    const { tag } = command;
    const args = tokens(command.text, command.literals);
    let name = String(args.shift() ?? "").toUpperCase();
    let uidMode = false;
    if (name === "UID") {
      uidMode = true;
      name = String(args.shift() ?? "").toUpperCase();
    }
    const ok = (text = "done") => s.write(`${tag} OK ${text}${CRLF}`);
    const no = (text: string) => s.write(`${tag} NO ${text}${CRLF}`);
    const box = s.selected();
    const seqOf = (m: FakeMessage) => box!.messages.indexOf(m) + 1;
    switch (name) {
      case "CAPABILITY":
        s.write(`* CAPABILITY IMAP4rev1 IDLE UIDPLUS MOVE SPECIAL-USE LIST-EXTENDED ENABLE AUTH=PLAIN SASL-IR${CRLF}`);
        return ok();
      case "NOOP":
      case "ENABLE":
        return ok();
      case "ID":
        s.write(`* ID NIL${CRLF}`);
        return ok();
      case "LOGOUT":
        s.write(`* BYE bye${CRLF}`);
        ok();
        return s.end();
      case "LOGIN": {
        const good = args[0] === this.user && args[1] === this.password;
        s.login(good);
        return good ? ok(`[CAPABILITY ${["IMAP4rev1 IDLE UIDPLUS MOVE SPECIAL-USE LIST-EXTENDED ENABLE", ...this.extensions].join(" ")}] logged in`) : s.write(`${tag} NO [AUTHENTICATIONFAILED] wrong${CRLF}`);
      }
      case "AUTHENTICATE": {
        const decoded = Buffer.from(String(args[1] ?? ""), "base64").toString("utf8").split("\u0000");
        const good = decoded[1] === this.user && decoded[2] === this.password;
        s.login(good);
        return good ? ok() : s.write(`${tag} NO [AUTHENTICATIONFAILED] wrong${CRLF}`);
      }
    }
    if (!s.authed()) return s.write(`${tag} BAD sign in first${CRLF}`);
    switch (name) {
      case "LIST":
      case "LSUB":
        if (this.refusesList) return no("[UNAVAILABLE] try again later");
        for (const mailbox of this.mailboxes.values()) s.write(`* ${name} (\\HasNoChildren${mailbox.specialUse ? ` ${mailbox.specialUse}` : ""}) "/" ${quote(mailbox.path)}${CRLF}`);
        return ok();
      case "STATUS": {
        const target = this.mailboxes.get(String(args[0]));
        if (!target) return no("no such mailbox");
        const unseen = target.messages.filter((m) => !m.flags.includes("\\Seen")).length;
        s.write(`* STATUS ${quote(target.path)} (MESSAGES ${target.messages.length} UNSEEN ${unseen} UIDNEXT ${target.uidNext} UIDVALIDITY ${target.uidValidity})${CRLF}`);
        return ok();
      }
      case "SELECT":
      case "EXAMINE": {
        const target = this.mailboxes.get(String(args[0]));
        if (!target) return no("no such mailbox");
        s.select(target);
        s.write(`* ${target.messages.length} EXISTS${CRLF}* 0 RECENT${CRLF}* OK [UIDVALIDITY ${target.uidValidity}] ok${CRLF}* OK [UIDNEXT ${target.uidNext}] ok${CRLF}`);
        s.write(`* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)${CRLF}* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] ok${CRLF}`);
        return ok(`[${name === "SELECT" ? "READ-WRITE" : "READ-ONLY"}] selected`);
      }
      case "CREATE": {
        const path = String(args[0]);
        if (!this.mailboxes.has(path)) this.mailboxes.set(path, { path, specialUse: null, uidValidity: 2000 + this.mailboxes.size, uidNext: 1, messages: [] });
        return ok();
      }
      case "APPEND": {
        const target = this.mailboxes.get(String(args[0]));
        if (!target) return no("[TRYCREATE] no such mailbox");
        if (this.refuseAppend) return void Promise.resolve(this.refuseAppend).then(() => no("not now"));
        const flags = Array.isArray(args[1]) ? (args[1] as string[]) : [];
        const raw = command.literals[command.literals.length - 1];
        const message = { uid: target.uidNext++, flags, raw: Buffer.from(raw), internalDate: this.clock() };
        target.messages.push(message);
        return ok(`[APPENDUID ${target.uidValidity} ${message.uid}] appended`);
      }
      case "IDLE":
        s.write(`+ idling${CRLF}`);
        return s.idle(tag);
    }
    if (!box) return s.write(`${tag} BAD select first${CRLF}`);
    const max = box.messages.reduce((n, m) => Math.max(n, m.uid), 0);
    const bySet = (set: string) => box.messages.filter((m, i) => inSet(uidMode ? m.uid : i + 1, set, uidMode ? max : box.messages.length));
    switch (name) {
      case "SEARCH": {
        // One search key at `list[i]`: its test and the index after it.
        // OR takes the next two keys; a parenthesised list is all of its keys.
        type Test = (m: FakeMessage) => boolean;
        const keyAt = (list: unknown[], i: number): [Test, number] => {
          const item = list[i];
          if (Array.isArray(item)) return [allOf(item), i + 1];
          const key = String(item).toUpperCase();
          if (key === "OR") {
            const [a, j] = keyAt(list, i + 1);
            const [b, k] = keyAt(list, j);
            return [(m) => a(m) || b(m), k];
          }
          if (key === "CHARSET") return [() => true, i + 2];
          if (key === "UNSEEN") return [(m) => !m.flags.includes("\\Seen"), i + 1];
          if (key === "SEEN") return [(m) => m.flags.includes("\\Seen"), i + 1];
          if (key === "FLAGGED") return [(m) => m.flags.includes("\\Flagged"), i + 1];
          if (key === "UNDELETED") return [(m) => !m.flags.includes("\\Deleted"), i + 1];
          if (key === "UID") {
            const set = String(list[i + 1]);
            return [(m) => inSet(m.uid, set, max), i + 2];
          }
          if (["TEXT", "BODY", "SUBJECT", "FROM", "TO", "CC"].includes(key)) {
            const needle = String(list[i + 1]).toLowerCase();
            return [(m) => m.raw.toString("utf8").toLowerCase().includes(needle), i + 2];
          }
          if (key === "HEADER") {
            // HEADER <field> <value>: the field (unfolded) contains the value.
            const field = String(list[i + 1]).toLowerCase();
            const needle = String(list[i + 2]).toLowerCase();
            return [(m) => (parseMime(m.raw).headers.get(field) ?? "").toLowerCase().includes(needle), i + 3];
          }
          return [() => true, i + 1];
        };
        const allOf = (list: unknown[]): Test => {
          const tests: Test[] = [];
          for (let i = 0; i < list.length; ) {
            const [t, next] = keyAt(list, i);
            tests.push(t);
            i = next;
          }
          return (m) => tests.every((t) => t(m));
        };
        const counted = String(args[0]).toUpperCase() === "RETURN";
        const hits = box.messages.filter(allOf(counted ? args.slice(2) : args));
        if (counted) {
          s.write(`* ESEARCH (TAG "${tag}") UID COUNT ${hits.length}${CRLF}`);
          return ok();
        }
        s.write(`* SEARCH${hits.map((m) => ` ${uidMode ? m.uid : seqOf(m)}`).join("")}${CRLF}`);
        return ok();
      }
      case "THREAD": {
        // By the first message each one refers to.
        const groups = new Map<string, number[]>();
        for (const message of box.messages.filter((m) => inSet(m.uid, String(args[3]), max))) {
          const { headers } = parseMime(message.raw);
          const root = (headers.get("references") ?? headers.get("message-id") ?? "").split(/\s/)[0];
          groups.set(root, [...(groups.get(root) ?? []), message.uid]);
        }
        s.write(`* THREAD ${[...groups.values()].map((uids) => `(${uids.join(" ")})`).join("")}${CRLF}`);
        return ok();
      }
      case "FETCH": {
        const items = (Array.isArray(args[1]) ? args[1] : [args[1]]).map(String);
        for (const message of bySet(String(args[0]))) {
          const parts: (string | Buffer)[] = [`UID ${message.uid}`];
          for (const item of items) {
            const upper = item.toUpperCase();
            if (upper === "UID") continue;
            if (upper === "FLAGS") parts.push(`FLAGS (${message.flags.join(" ")})`);
            else if (upper === "INTERNALDATE") parts.push(`INTERNALDATE ${imapDate(message.internalDate)}`);
            else if (upper === "RFC822.SIZE") parts.push(`RFC822.SIZE ${message.raw.length}`);
            else if (upper === "ENVELOPE") parts.push(`ENVELOPE ${envelope(message)}`);
            else if (upper === "BODYSTRUCTURE") parts.push(`BODYSTRUCTURE ${bodyStructure(parseMime(message.raw))}`);
            else if (upper.startsWith("BODY")) {
              const match = /^BODY(?:\.PEEK)?\[([^\]]*)\](?:<(\d+)\.(\d+)>)?$/i.exec(item);
              if (!match) continue;
              let bytes = section(message, match[1]);
              if (match[2]) bytes = bytes.subarray(Number(match[2]), Number(match[2]) + Number(match[3]));
              parts.push(Buffer.concat([Buffer.from(`BODY[${match[1]}]${match[2] ? `<${match[2]}>` : ""} {${bytes.length}}\r\n`), bytes]));
              if (!/PEEK/i.test(item) && !message.flags.includes("\\Seen")) message.flags.push("\\Seen");
            }
          }
          const pieces: Buffer[] = [Buffer.from(`* ${seqOf(message)} FETCH (`)];
          parts.forEach((part, i) => pieces.push(Buffer.from(i ? " " : ""), typeof part === "string" ? Buffer.from(part) : part));
          pieces.push(Buffer.from(`)${CRLF}`));
          s.write(Buffer.concat(pieces));
        }
        return ok();
      }
      case "STORE": {
        const mode = String(args[1]).toUpperCase();
        const flags = (Array.isArray(args[2]) ? args[2] : [args[2]]).map(String);
        for (const message of bySet(String(args[0]))) {
          if (mode.startsWith("+")) for (const f of flags) if (!message.flags.includes(f)) message.flags.push(f);
          if (mode.startsWith("-")) message.flags = message.flags.filter((f) => !flags.includes(f));
          if (!mode.startsWith("+") && !mode.startsWith("-")) message.flags = [...flags];
          if (!mode.endsWith(".SILENT")) s.write(`* ${seqOf(message)} FETCH (UID ${message.uid} FLAGS (${message.flags.join(" ")}))${CRLF}`);
        }
        return ok();
      }
      case "COPY":
      case "MOVE": {
        const target = this.mailboxes.get(String(args[1]));
        if (!target) return no("[TRYCREATE] no such mailbox");
        const moving = bySet(String(args[0]));
        const from: number[] = [],
          to: number[] = [];
        for (const message of moving) {
          const copy = { uid: target.uidNext++, flags: message.flags.filter((f) => f !== "\\Deleted"), raw: message.raw, internalDate: message.internalDate };
          target.messages.push(copy);
          from.push(message.uid);
          to.push(copy.uid);
        }
        if (name === "MOVE")
          for (const message of [...moving].sort((a, b) => seqOf(b) - seqOf(a))) {
            s.write(`* ${seqOf(message)} EXPUNGE${CRLF}`);
            box.messages.splice(box.messages.indexOf(message), 1);
          }
        return ok(`[COPYUID ${target.uidValidity} ${from.join(",")} ${to.join(",")}] done`);
      }
      case "EXPUNGE": {
        const set = uidMode ? String(args[0] ?? "1:*") : "1:*";
        for (const message of [...box.messages].reverse())
          if (message.flags.includes("\\Deleted") && inSet(message.uid, set, max)) {
            s.write(`* ${seqOf(message)} EXPUNGE${CRLF}`);
            box.messages.splice(box.messages.indexOf(message), 1);
          }
        return ok();
      }
    }
    s.write(`${tag} BAD unknown command${CRLF}`);
  }

  private smtp(socket: TLSSocket) {
    let buffer = "";
    let data: string[] | null = null;
    let authed = false;
    let from = "";
    let to: string[] = [];
    let login: "user" | "pass" | null = null;
    let loginUser = "";
    const write = (text: string) => socket.write(`${text}${CRLF}`);
    write(`220 ${this.host} fake ESMTP`);
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("latin1");
      let end: number;
      while ((end = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data) {
          if (line === ".") {
            this.sent.push({ from, to, data: Buffer.from(data.join("\r\n"), "latin1").toString("utf8") });
            data = null;
            write("250 2.0.0 queued");
          } else data.push(line.startsWith("..") ? line.slice(1) : line);
          continue;
        }
        if (login === "user") {
          loginUser = Buffer.from(line, "base64").toString("utf8");
          login = "pass";
          write("334 UGFzc3dvcmQ6");
          continue;
        }
        if (login === "pass") {
          login = null;
          authed = loginUser === this.user && Buffer.from(line, "base64").toString("utf8") === this.password;
          write(authed ? "235 2.7.0 ok" : "535 5.7.8 wrong");
          continue;
        }
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "EHLO" || verb === "HELO") write(`250-${this.host}${CRLF}250-AUTH PLAIN LOGIN${CRLF}250-SIZE 26214400${CRLF}250-8BITMIME${CRLF}250 SMTPUTF8`);
        else if (verb === "AUTH") {
          const [, mechanism, initial] = line.split(" ");
          if (mechanism.toUpperCase() === "LOGIN") {
            login = "user";
            write("334 VXNlcm5hbWU6");
          } else {
            const parts = Buffer.from(initial ?? "", "base64").toString("utf8").split("\u0000");
            authed = parts[1] === this.user && parts[2] === this.password;
            write(authed ? "235 2.7.0 ok" : "535 5.7.8 wrong");
          }
        } else if (!authed && verb !== "QUIT" && verb !== "NOOP") write("530 5.7.0 sign in first");
        else if (verb === "MAIL") {
          from = /<([^>]*)>/.exec(line)?.[1] ?? "";
          to = [];
          write("250 2.1.0 ok");
        } else if (verb === "RCPT") {
          to.push(/<([^>]*)>/.exec(line)?.[1] ?? "");
          write("250 2.1.5 ok");
        } else if (verb === "DATA") {
          data = [];
          write("354 go ahead");
        } else if (verb === "NOOP" || verb === "RSET") write("250 ok");
        else if (verb === "QUIT") {
          write("221 bye");
          socket.end();
        } else write("502 5.5.2 unknown");
      }
    });
  }
}

// Example mail for the spec and the gallery: plain and HTML, a reply in a
// conversation, an attachment and an invitation, a remote picture (blocked
// until allowed), a newsletter with List-Unsubscribe.
export function sampleMessages(options: { to: string; lang: "de" | "en"; now: Date }): { path: string; raw: string; flags?: string[]; date: Date }[] {
  const at = (minutesAgo: number) => new Date(options.now.getTime() - minutesAgo * 60_000);
  const header = (o: { from: string; subject: string; date: Date; id: string; extra?: string }) =>
    `From: ${o.from}\nTo: ${options.to}\nSubject: ${o.subject}\nDate: ${o.date.toUTCString().replace("GMT", "+0000")}\nMessage-ID: <${o.id}@fake.test>\nMIME-Version: 1.0\n${o.extra ?? ""}`;
  const de = options.lang === "de";
  return [
    {
      path: "INBOX",
      date: at(600),
      flags: ["\\Seen"],
      raw: `${header({ from: "Lena Hoffmann <lena@partner.test>", subject: de ? "Angebot Website-Relaunch" : "Website relaunch proposal", date: at(600), id: "offer-1" })}Content-Type: text/plain; charset=utf-8\n\n${de ? "Hallo,\n\nanbei unser Angebot für den Relaunch. Bitte bis Freitag Bescheid geben.\n\nViele Grüße\nLena" : "Hi,\n\nhere is our proposal for the relaunch. Please let us know by Friday.\n\nBest\nLena"}\n`,
    },
    {
      path: "INBOX",
      date: at(240),
      raw: `${header({ from: "Lena Hoffmann <lena@partner.test>", subject: de ? "Re: Angebot Website-Relaunch" : "Re: Website relaunch proposal", date: at(240), id: "offer-2", extra: "In-Reply-To: <offer-1@fake.test>\nReferences: <offer-1@fake.test>\n" })}Content-Type: multipart/mixed; boundary="mix"\n\n--mix\nContent-Type: text/plain; charset=utf-8\n\n${de ? "Hier noch der Zeitplan als PDF. Passt Dienstag für ein kurzes Gespräch?" : "Here is the schedule as a PDF. Does Tuesday work for a short call?"}\n--mix\nContent-Type: application/pdf; name="plan.pdf"\nContent-Disposition: attachment; filename="plan.pdf"\nContent-Transfer-Encoding: base64\n\nJVBERi0xLjQKJcTl8uXrCg==\n--mix\nContent-Type: text/calendar; charset=utf-8; method=REQUEST; name="invite.ics"\nContent-Disposition: attachment; filename="invite.ics"\n\nBEGIN:VCALENDAR\nVERSION:2.0\nMETHOD:REQUEST\nBEGIN:VEVENT\nUID:relaunch-call@partner.test\nSUMMARY:${de ? "Relaunch: kurzes Gespräch" : "Relaunch: short call"}\nLOCATION:${de ? "Videokonferenz" : "Video call"}\nORGANIZER;CN=Lena Hoffmann:mailto:lena@partner.test\nATTENDEE;CN=Tom Berger:mailto:tom@partner.test\nATTENDEE:mailto:${options.to}\nDTSTART:20270112T090000Z\nDTEND:20270112T093000Z\nEND:VEVENT\nEND:VCALENDAR\n--mix--\n`,
    },
    {
      path: "INBOX",
      date: at(90),
      raw: `${header({ from: "Flowplan Newsletter <news@newsletter.test>", subject: de ? "Neu im Dezember: Mail in Flowplan" : "New in December: mail in Flowplan", date: at(90), id: "news-1", extra: "List-Id: \"Flowplan News\" <news.newsletter.test>\nList-Unsubscribe: <mailto:leave@newsletter.test?subject=unsubscribe>, <https://newsletter.test/u/1>\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\n" })}Content-Type: multipart/alternative; boundary="alt"\n\n--alt\nContent-Type: text/plain; charset=utf-8\n\n${de ? "Mail ist da." : "Mail is here."}\n--alt\nContent-Type: text/html; charset=utf-8\n\n<h1 style="color:#1f6feb">${de ? "Mail ist da" : "Mail is here"}</h1><p>${de ? "Lies deine Mails direkt in Flowplan – verschlüsselt im Browser." : "Read your mail right in Flowplan – encrypted in the browser."}</p><p><img src="https://tracker.newsletter.test/pixel.gif" width="1" height="1" alt=""><a href="https://flowplan.org">flowplan.org</a></p><script>alert(1)</script>\n--alt--\n`,
    },
    {
      path: "INBOX",
      date: at(20),
      raw: `${header({ from: "Jonas Weber <jonas@team.test>", subject: de ? "Retro am Donnerstag" : "Retro on Thursday", date: at(20), id: "retro-1" })}Content-Type: text/plain; charset=utf-8\n\n${de ? "Kannst du bis Donnerstag die Notizen der letzten Retro herumschicken? Danke!" : "Could you send round the notes of the last retro by Thursday? Thanks!"}\n`,
    },
    {
      path: "Sent",
      date: at(300),
      flags: ["\\Seen"],
      raw: `From: ${options.to}\nTo: Lena Hoffmann <lena@partner.test>\nSubject: ${de ? "Re: Angebot Website-Relaunch" : "Re: Website relaunch proposal"}\nDate: ${at(300).toUTCString().replace("GMT", "+0000")}\nMessage-ID: <sent-1@fake.test>\nIn-Reply-To: <offer-1@fake.test>\nMIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n\n${de ? "Danke, ich schaue es mir an." : "Thanks, I'll have a look."}\n`,
    },
  ];
}
