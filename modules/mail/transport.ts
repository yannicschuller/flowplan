// Byte streams for the browser mail client (modules/mail). The browser cannot
// open TCP sockets, so the Flowplan server relays raw bytes between a
// WebSocket and the mail server (`/api/mail/relay`). Everything that goes
// through the relay is already TLS-encrypted by the browser (modules/mail/tls.ts):
// the server sees only the host, the port and ciphertext.
//
// Relay contract: the client sends one text frame {"host","port"}, the server
// answers {"ok":true} or {"error":code,"message":…}; after that, binary frames
// in both directions are the TCP bytes. Loaded lazily, never from shared code.

import { z } from "zod";
import { ownBuffer } from "./bytes";

const LABEL_SEPARATOR = ".";

/** A bidirectional stream of bytes: TCP through the relay, TLS on top, or an in-memory pipe. */
export interface ByteStream {
  /** The next chunk of bytes, or null once the other side has closed. */
  read(): Promise<Uint8Array | null>;
  write(bytes: Uint8Array): Promise<void>;
  close(): void;
}

/** The ports the relay connects to: IMAP over TLS, SMTP over TLS, SMTP submission (STARTTLS). */
export type MailPort = 993 | 465 | 587;
export const MAIL_PORTS: readonly MailPort[] = [993, 465, 587];

export class RelayError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "RelayError";
  }
}

/** A DNS host name (no IP literal, no port, no user info), lower-cased; null when not one. */
export function normalizeHost(host: string): string | null {
  const value = host.trim().toLowerCase().replace(/\.$/, "");
  if (value.length < 1 || value.length > 253) return null;
  const labels = value.split(LABEL_SEPARATOR);
  if (labels.length < 2) return null;
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return null;
  }
  // The last label of a host name is never all digits (that would be an IPv4 address).
  if (/^\d+$/.test(labels[labels.length - 1])) return null;
  return value;
}

/** Minimal shape of the WebSocket constructor, so tests can pass their own. */
export type WebSocketLike = {
  binaryType: string;
  readyState: number;
  bufferedAmount: number;
  send(data: string | Uint8Array<ArrayBuffer>): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, listener: (event: { data?: unknown; code?: number }) => void): void;
};
export type WebSocketConstructor = new (url: string) => WebSocketLike;

/** A queue of incoming chunks with one waiting reader at a time. */
class ChunkQueue {
  private chunks: Uint8Array[] = [];
  private waiting: { resolve: (value: Uint8Array | null) => void; reject: (error: Error) => void } | null = null;
  private ended = false;
  private failure: Error | null = null;

  push(chunk: Uint8Array) {
    if (this.ended || chunk.length === 0) return;
    if (this.waiting) {
      const { resolve } = this.waiting;
      this.waiting = null;
      resolve(chunk);
    } else this.chunks.push(chunk);
  }

  end(error?: Error) {
    if (this.ended) return;
    this.ended = true;
    if (error) this.failure = error;
    if (this.waiting) {
      const { resolve, reject } = this.waiting;
      this.waiting = null;
      if (error) reject(error);
      else resolve(null);
    }
  }

  read(): Promise<Uint8Array | null> {
    const chunk = this.chunks.shift();
    if (chunk) return Promise.resolve(chunk);
    if (this.ended) return this.failure ? Promise.reject(this.failure) : Promise.resolve(null);
    if (this.waiting) return Promise.reject(new Error("Only one read at a time"));
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
    });
  }
}

const OPEN = 1;
/** A text frame of the relay (the handshake answer, or an error after it). */
const textFrame = z.string();
/** The relay's handshake answer: anything but {"ok":true} is a refusal. */
const relayAnswer = z
  .object({
    ok: z.unknown().optional().transform((ok) => ok === true),
    error: z.string().catch("refused"),
    message: z.string().catch("The relay refused the connection"),
  })
  .catch({ ok: false, error: "refused", message: "The relay refused the connection" });
/** The browser's own WebSocket, when there is one. */
const globalWebSocket = (): WebSocketConstructor | undefined => ("WebSocket" in globalThis ? globalThis.WebSocket : undefined);
/** Above this many unsent bytes a write waits, so a large upload does not pile up in memory. */
const HIGH_WATER = 1 << 20;

/**
 * Opens a TCP connection to host:port through the server's relay. Resolves
 * once the relay has connected; rejects with a RelayError when it refuses.
 */
export function openRelay(
  url: string,
  host: string,
  port: MailPort,
  WebSocketCtor?: WebSocketConstructor,
  options: { timeoutMs?: number } = {},
): Promise<ByteStream> {
  const target = normalizeHost(host);
  if (!target) return Promise.reject(new RelayError("invalid_host", `Not a host name: ${host}`));
  if (!MAIL_PORTS.includes(port)) return Promise.reject(new RelayError("invalid_port", `Port ${port} is not a mail port`));
  const Ctor = WebSocketCtor ?? globalWebSocket();
  if (!Ctor) return Promise.reject(new RelayError("unsupported", "WebSockets are not available"));

  return new Promise((resolve, reject) => {
    const socket = new Ctor(url);
    socket.binaryType = "arraybuffer";
    const queue = new ChunkQueue();
    let connected = false;
    let settled = false;
    const timer = setTimeout(() => fail(new RelayError("timeout", "The relay did not answer in time")), options.timeoutMs ?? 20_000);

    function fail(error: RelayError) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // already closed
      }
      reject(error);
    }

    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ host: target, port }));
    });
    socket.addEventListener("message", (event) => {
      const { data } = event;
      if (!connected) {
        const text = textFrame.safeParse(data);
        if (!text.success) return fail(new RelayError("protocol", "The relay sent data before connecting"));
        let json;
        try {
          json = JSON.parse(text.data);
        } catch {
          return fail(new RelayError("protocol", "The relay's answer is not JSON"));
        }
        const answer = relayAnswer.parse(json);
        if (!answer.ok) return fail(new RelayError(answer.error, answer.message));
        connected = true;
        settled = true;
        clearTimeout(timer);
        resolve(stream);
        return;
      }
      if (textFrame.safeParse(data).success) {
        // After the handshake only bytes travel; a text frame is a relay error.
        queue.end(new RelayError("protocol", "Unexpected text from the relay"));
        socket.close();
        return;
      }
      if (data instanceof ArrayBuffer) queue.push(new Uint8Array(data));
      else if (ArrayBuffer.isView(data)) queue.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    });
    socket.addEventListener("error", () => {
      if (!connected) fail(new RelayError("network", "Could not reach the relay"));
      else queue.end(new RelayError("network", "The connection broke off"));
    });
    socket.addEventListener("close", () => {
      if (!connected) fail(new RelayError("closed", "The relay closed the connection"));
      queue.end();
    });

    const stream: ByteStream = {
      read: () => queue.read(),
      async write(bytes) {
        if (socket.readyState !== OPEN) throw new RelayError("closed", "The connection is closed");
        while (socket.bufferedAmount > HIGH_WATER && socket.readyState === OPEN) await new Promise((r) => setTimeout(r, 20));
        socket.send(ownBuffer(bytes));
      },
      close() {
        queue.end();
        try {
          socket.close();
        } catch {
          // already closed
        }
      },
    };
  });
}

/** Two connected in-memory streams: what one writes, the other reads. */
export function memoryPipe(): [ByteStream, ByteStream] {
  const aToB = new ChunkQueue();
  const bToA = new ChunkQueue();
  const end = () => {
    aToB.end();
    bToA.end();
  };
  const side = (incoming: ChunkQueue, outgoing: ChunkQueue): ByteStream => ({
    read: () => incoming.read(),
    async write(bytes) {
      outgoing.push(bytes.slice());
    },
    close: end,
  });
  return [side(bToA, aToB), side(aToB, bToA)];
}

const encoder = new TextEncoder();
const latin1 = new TextDecoder("latin1");

/**
 * Line- and length-based reading on top of a ByteStream, for the text
 * protocols (IMAP, SMTP). Copes with chunks of any size, down to one byte.
 * The buffer grows by doubling and is compacted only when half of it is
 * free, so a large literal (a message with attachments, read in TLS records
 * of 16 KB) costs linear time, not a copy of everything read so far per
 * chunk.
 */
export class StreamReader {
  private buffer = new Uint8Array(0);
  private start = 0;
  private end = 0;
  private ended = false;

  constructor(
    readonly stream: ByteStream,
    private readonly maxLine = 1 << 20,
  ) {}

  /** Bytes already read from the stream but not yet consumed. */
  get buffered(): number {
    return this.end - this.start;
  }

  /** Room for `more` bytes after the unconsumed ones. */
  private reserve(more: number) {
    if (this.end + more <= this.buffer.length) return;
    const used = this.end - this.start;
    if (used + more <= this.buffer.length >> 1) {
      this.buffer.copyWithin(0, this.start, this.end);
    } else {
      const next = new Uint8Array(Math.max(this.buffer.length * 2, used + more, 4096));
      next.set(this.buffer.subarray(this.start, this.end));
      this.buffer = next;
    }
    this.start = 0;
    this.end = used;
  }

  private async fill(): Promise<boolean> {
    if (this.ended) return false;
    const chunk = await this.stream.read();
    if (!chunk) {
      this.ended = true;
      return false;
    }
    this.reserve(chunk.length);
    this.buffer.set(chunk, this.end);
    this.end += chunk.length;
    return true;
  }

  /** Advances past consumed bytes; an emptied large buffer is let go. */
  private consume(to: number) {
    this.start = to;
    if (this.start === this.end) {
      this.start = this.end = 0;
      if (this.buffer.length > 1 << 22) this.buffer = new Uint8Array(0);
    }
  }

  /** The next line including its CRLF (or LF), as bytes; null at the end of the stream. */
  async readLineBytes(): Promise<Uint8Array | null> {
    let searchFrom = this.start;
    for (;;) {
      const index = this.buffer.subarray(0, this.end).indexOf(0x0a, searchFrom);
      if (index >= 0) {
        const line = this.buffer.slice(this.start, index + 1);
        this.consume(index + 1);
        return line;
      }
      if (this.buffered > this.maxLine) throw new Error("Line too long");
      const offset = this.end - this.start;
      if (!(await this.fill())) {
        if (this.buffered > 0) throw new Error("Connection closed in the middle of a line");
        return null;
      }
      searchFrom = this.start + offset;
    }
  }

  /** The next line without its line ending, decoded as Latin-1 (byte-preserving); null at the end. */
  async readLine(): Promise<string | null> {
    const bytes = await this.readLineBytes();
    if (!bytes) return null;
    return latin1.decode(bytes).replace(/\r?\n$/, "");
  }

  /** Exactly `length` bytes. */
  async readBytes(length: number): Promise<Uint8Array> {
    if (this.buffered < length) this.reserve(length - this.buffered);
    while (this.buffered < length) {
      if (!(await this.fill())) throw new Error("Connection closed before the data was complete");
    }
    const bytes = this.buffer.slice(this.start, this.start + length);
    this.consume(this.start + length);
    return bytes;
  }
}

export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

export function concatBytes(parts: Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
