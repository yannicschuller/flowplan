// A lean SMTP submission client for the browser mail client (RFC 5321,
// 6409): EHLO, STARTTLS, AUTH PLAIN/LOGIN/XOAUTH2, MAIL FROM / RCPT TO /
// DATA with dot-stuffing, SIZE, 8BITMIME and SMTPUTF8. It never sends
// credentials before TLS: on port 587 it requires STARTTLS first.

import { xoauth2 } from "./oauth";
import { assertNoPlaintextLeftover, startTlsClient } from "./tls";
import { type ByteStream, StreamReader, utf8 } from "./transport";

export type SmtpErrorKind = "auth" | "sender" | "recipient" | "size" | "tls" | "temporary" | "permanent" | "protocol" | "closed";

export class SmtpError extends Error {
  constructor(
    readonly kind: SmtpErrorKind,
    message: string,
    /** The server's reply code (e.g. 535), 0 when there was none. */
    readonly code = 0,
    /** The enhanced status code (e.g. "5.7.8"), when the server sent one. */
    readonly enhanced: string | null = null,
  ) {
    super(message);
    this.name = "SmtpError";
  }
}

export interface SmtpReply {
  code: number;
  enhanced: string | null;
  lines: string[];
}

export interface SmtpConnectOptions {
  /** The server's host name, for TLS after STARTTLS. */
  host: string;
  /** The stream is already TLS (ports 465 and 587 after upgrade); false means STARTTLS is required. */
  secure: boolean;
  /** The EHLO name. A neutral default, so nothing about the device leaks. */
  clientName?: string;
  /** Starts TLS on the plain stream (default: lib/mail/tls.ts); for tests. */
  upgrade?: (stream: ByteStream, host: string) => Promise<ByteStream>;
  timeoutMs?: number;
}

export interface SendResult {
  accepted: string[];
  /** Recipients the server refused, with its reply; the message went to the others. */
  rejected: { address: string; code: number; message: string }[];
  /** The server's final reply to DATA (often with a queue id). */
  response: string;
}

/** Maps a failed reply to an error kind people can act on. */
export function classifyReply(stage: "greeting" | "ehlo" | "starttls" | "auth" | "mail" | "rcpt" | "data", reply: SmtpReply): SmtpErrorKind {
  const { code, enhanced } = reply;
  if (stage === "auth" || code === 535 || code === 534 || code === 530 || enhanced?.startsWith("5.7.8")) return "auth";
  if (code === 552 || code === 523 || enhanced === "5.3.4" || enhanced === "5.2.3") return "size";
  if (stage === "starttls") return "tls";
  if (stage === "rcpt") return code >= 500 ? "recipient" : "temporary";
  if (stage === "mail" && code >= 500) return "sender";
  if (code >= 400 && code < 500) return "temporary";
  return "permanent";
}

/** RFC 5321 data transparency: CRLF line ends, a dot doubled at the start of a line, CRLF.CRLF at the end. */
export function dotStuff(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let lineStart = true;
  for (let i = 0; i < data.length; i++) {
    const byte = data[i];
    if (lineStart && byte === 0x2e) out.push(0x2e);
    if (byte === 0x0a) {
      // Bare LF becomes CRLF; a CR before it is already there.
      if (out[out.length - 1] !== 0x0d) out.push(0x0d);
      out.push(0x0a);
      lineStart = true;
      continue;
    }
    if (byte === 0x0d && data[i + 1] !== 0x0a) {
      // Bare CR becomes CRLF.
      out.push(0x0d, 0x0a);
      lineStart = true;
      continue;
    }
    out.push(byte);
    lineStart = false;
  }
  if (!lineStart) out.push(0x0d, 0x0a);
  out.push(0x2e, 0x0d, 0x0a);
  return new Uint8Array(out);
}

/** An address for MAIL FROM / RCPT TO: no spaces, brackets or line breaks. */
function assertAddress(address: string): string {
  if (!/^[^\s<>()\[\],;:"\\]+@[^\s<>()\[\],;:"\\]+$/.test(address) && !/^"[^"\\\r\n]+"@[^\s<>]+$/.test(address)) {
    throw new SmtpError("recipient", `Not an e-mail address: ${address}`);
  }
  return address;
}

/** A message goes out in pieces of this size, so a large one's progress is known. */
const WRITE = 1 << 18;

const textDecoder = new TextDecoder();
const isAscii = (text: string) => /^[\x00-\x7f]*$/.test(text);

function base64(text: string): string {
  let binary = "";
  for (const byte of utf8(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export class SmtpClient {
  /** EHLO keywords (upper case) with their parameters. */
  extensions = new Map<string, string[]>();
  greeting = "";
  private reader: StreamReader;

  private constructor(
    private stream: ByteStream,
    private secure: boolean,
    private readonly options: SmtpConnectOptions,
  ) {
    this.reader = new StreamReader(stream);
  }

  /** Reads the greeting, says EHLO and, on a plain connection, upgrades with STARTTLS. */
  static async connect(stream: ByteStream, options: SmtpConnectOptions): Promise<SmtpClient> {
    const client = new SmtpClient(stream, options.secure, options);
    try {
      const greeting = await client.readReply();
      if (greeting.code !== 220) throw new SmtpError(classifyReply("greeting", greeting), greeting.lines.join(" ") || "The server refused the connection", greeting.code, greeting.enhanced);
      client.greeting = greeting.lines.join(" ");
      await client.ehlo();
      if (!client.secure) await client.startTls();
      return client;
    } catch (error) {
      stream.close();
      throw error;
    }
  }

  get isSecure(): boolean {
    return this.secure;
  }

  has(extension: string): boolean {
    return this.extensions.has(extension.toUpperCase());
  }

  /** The server's SIZE limit in bytes, or null when it gives none. */
  get maxSize(): number | null {
    const value = Number(this.extensions.get("SIZE")?.[0]);
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  private async readReply(): Promise<SmtpReply> {
    const lines: string[] = [];
    let code = 0;
    for (;;) {
      const bytes = await this.withTimeout(this.reader.readLineBytes());
      if (bytes === null) throw new SmtpError("closed", "The server closed the connection");
      const line = textDecoder.decode(bytes).replace(/\r?\n$/, "");
      const match = /^(\d{3})([ -])(.*)$/.exec(line) ?? /^(\d{3})()$/.exec(line);
      if (!match) throw new SmtpError("protocol", `Unexpected reply: ${line.slice(0, 80)}`);
      code = Number(match[1]);
      lines.push(match[3] ?? "");
      if (match[2] !== "-") break;
    }
    // The enhanced status code (RFC 3463) may start any line; usually all of them.
    const ENHANCED = /^([245]\.\d{1,3}\.\d{1,3})(\s|$)/;
    const enhanced = lines.map((l) => ENHANCED.exec(l)?.[1]).find(Boolean) ?? null;
    return { code, enhanced, lines: lines.map((l) => l.replace(ENHANCED, "").trim()) };
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T> {
    const ms = this.options.timeoutMs ?? 120_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          this.stream.close();
          reject(new SmtpError("closed", "The server did not answer in time"));
        }, ms);
      }),
    ]).finally(() => clearTimeout(timer));
  }

  private async command(line: string): Promise<SmtpReply> {
    if (/[\r\n]/.test(line)) throw new SmtpError("protocol", "Line breaks are not allowed in a command");
    await this.stream.write(utf8(`${line}\r\n`));
    return this.readReply();
  }

  private expect(stage: Parameters<typeof classifyReply>[0], reply: SmtpReply, ...codes: number[]) {
    if (!codes.includes(reply.code)) {
      throw new SmtpError(classifyReply(stage, reply), reply.lines.join(" ") || `The server answered ${reply.code}`, reply.code, reply.enhanced);
    }
  }

  private async ehlo() {
    const name = this.options.clientName ?? "[127.0.0.1]";
    const reply = await this.command(`EHLO ${name}`);
    this.expect("ehlo", reply, 250);
    this.extensions = new Map();
    for (const line of reply.lines.slice(1)) {
      const [keyword, ...params] = line.trim().split(/\s+/);
      if (keyword) this.extensions.set(keyword.toUpperCase(), params);
    }
  }

  private async startTls() {
    if (!this.has("STARTTLS")) throw new SmtpError("tls", "The server does not offer STARTTLS; refusing to continue without encryption");
    const reply = await this.command("STARTTLS");
    this.expect("starttls", reply, 220);
    // Nothing may follow "220" in the clear (STARTTLS command injection).
    assertNoPlaintextLeftover(this.reader);
    const upgrade = this.options.upgrade ?? ((stream: ByteStream, host: string) => startTlsClient(stream, host));
    this.stream = await upgrade(this.stream, this.options.host);
    this.reader = new StreamReader(this.stream);
    this.secure = true;
    // Forget everything said before TLS and ask again (RFC 3207).
    await this.ehlo();
  }

  /** The AUTH mechanisms the server offers. */
  get authMechanisms(): string[] {
    return (this.extensions.get("AUTH") ?? []).map((m) => m.toUpperCase());
  }

  private assertSecure() {
    if (!this.secure) throw new SmtpError("tls", "Refusing to send credentials without TLS");
  }

  private async authExchange(first: string, then: string[] = []): Promise<void> {
    this.assertSecure();
    let reply = await this.command(first);
    for (const answer of then) {
      if (reply.code !== 334) break;
      reply = await this.command(answer);
    }
    if (reply.code === 334) {
      // XOAUTH2 sends its error as a 334 challenge: answer empty to get the final code.
      reply = await this.command("");
    }
    this.expect("auth", reply, 235);
  }

  async authPlain(user: string, password: string): Promise<void> {
    await this.authExchange(`AUTH PLAIN ${base64(`\u0000${user}\u0000${password}`)}`);
  }

  async authLogin(user: string, password: string): Promise<void> {
    await this.authExchange("AUTH LOGIN", [base64(user), base64(password)]);
  }

  async authXOAuth2(user: string, accessToken: string): Promise<void> {
    await this.authExchange(`AUTH XOAUTH2 ${xoauth2(user, accessToken)}`);
  }

  /** Signs in with a password, preferring PLAIN over LOGIN. */
  async login(user: string, password: string): Promise<void> {
    const mechanisms = this.authMechanisms;
    if (mechanisms.includes("PLAIN") || !mechanisms.includes("LOGIN")) await this.authPlain(user, password);
    else await this.authLogin(user, password);
  }

  /**
   * Sends one message. `data` is the complete RFC 5322 message (lib/mail/mime.ts).
   * Succeeds when at least one recipient was accepted; refused recipients are listed.
   * `onProgress` hears how much of it is written.
   */
  async send(from: string, recipients: string[], data: Uint8Array, onProgress?: (written: number, total: number) => void): Promise<SendResult> {
    this.assertSecure();
    if (!recipients.length) throw new SmtpError("recipient", "No recipients");
    const addresses = [from, ...recipients].map(assertAddress);
    const needsUtf8 = addresses.some((address) => !isAscii(address));
    if (needsUtf8 && !this.has("SMTPUTF8")) throw new SmtpError("recipient", "The server cannot deliver to addresses with non-ASCII characters");
    const eightBit = data.some((byte) => byte > 0x7f);
    if (eightBit && !this.has("8BITMIME") && !this.has("SMTPUTF8")) throw new SmtpError("permanent", "The server only accepts 7-bit messages");
    const max = this.maxSize;
    if (max !== null && data.length > max) throw new SmtpError("size", `The message is larger than the server allows (${max} bytes)`);

    let mailFrom = `MAIL FROM:<${from}>`;
    if (this.has("SIZE")) mailFrom += ` SIZE=${data.length}`;
    if (eightBit && this.has("8BITMIME")) mailFrom += " BODY=8BITMIME";
    if (needsUtf8) mailFrom += " SMTPUTF8";
    const mailReply = await this.command(mailFrom);
    this.expect("mail", mailReply, 250);

    const accepted: string[] = [];
    const rejected: SendResult["rejected"] = [];
    for (const recipient of recipients) {
      const reply = await this.command(`RCPT TO:<${recipient}>`);
      if (reply.code === 250 || reply.code === 251) accepted.push(recipient);
      else rejected.push({ address: recipient, code: reply.code, message: reply.lines.join(" ") });
    }
    if (!accepted.length) {
      await this.command("RSET").catch(() => undefined);
      const first = rejected[0];
      throw new SmtpError(first.code >= 500 ? "recipient" : "temporary", `No recipient was accepted: ${first.message}`, first.code);
    }

    const dataReply = await this.command("DATA");
    this.expect("data", dataReply, 354);
    const body = dotStuff(data);
    for (let at = 0; at < body.length; at += WRITE) {
      await this.stream.write(body.subarray(at, at + WRITE));
      onProgress?.(Math.min(at + WRITE, body.length), body.length);
    }
    const final = await this.readReply();
    this.expect("data", final, 250);
    return { accepted, rejected, response: final.lines.join(" ") };
  }

  async noop(): Promise<void> {
    this.expect("data", await this.command("NOOP"), 250);
  }

  async quit(): Promise<void> {
    try {
      await this.command("QUIT");
    } catch {
      // closing anyway
    } finally {
      this.stream.close();
    }
  }

  close(): void {
    this.stream.close();
  }
}
