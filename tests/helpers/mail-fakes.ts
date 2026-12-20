// In-process fake IMAP and SMTP servers for the mail client's tests
// (modules/mail): they run on the other end of an in-memory ByteStream pair and
// answer commands through a handler, optionally in tiny chunks to test slow
// and partial reads. No sockets, no network.
import { type ByteStream, memoryPipe, StreamReader } from "../../modules/mail/transport";

const enc = new TextEncoder();
const latin1 = new TextDecoder("latin1");

/** Writes text in chunks of `chunk` bytes (0 = all at once). */
export async function send(stream: ByteStream, data: string | Uint8Array, chunk = 0) {
  const bytes = data instanceof Uint8Array ? data : enc.encode(data);
  if (!chunk) return stream.write(bytes);
  for (let i = 0; i < bytes.length; i += chunk) await stream.write(bytes.subarray(i, i + chunk));
}

export interface ImapCommand {
  tag: string;
  /** The command line(s) with literals inlined as text. */
  text: string;
  /** The literals the client sent, as bytes. */
  literals: Uint8Array[];
  /** Whether the client waited for "+" before each literal (synchronising). */
  synchronizing: boolean[];
}

export type ImapHandler = (command: ImapCommand, server: FakeServer) => string | Promise<string>;

export interface FakeServer {
  stream: ByteStream;
  reader: StreamReader;
  write(text: string | Uint8Array): Promise<void>;
  log: string[];
}

export interface FakeImap {
  client: ByteStream;
  server: FakeServer;
  done: Promise<void>;
}

/** A fake IMAP server; returns the client side of the pipe. */
export function fakeImap(greeting: string, handler: ImapHandler, options: { chunk?: number } = {}): FakeImap {
  const [client, serverStream] = memoryPipe();
  const reader = new StreamReader(serverStream);
  const server: FakeServer = { stream: serverStream, reader, write: (text) => send(serverStream, text, options.chunk ?? 0), log: [] };
  const done = (async () => {
    await server.write(greeting);
    for (;;) {
      let line = await reader.readLine();
      if (line === null) return;
      const literals: Uint8Array[] = [];
      const synchronizing: boolean[] = [];
      let text = "";
      for (;;) {
        const match = /\{(\d+)(\+?)\}$/.exec(line);
        if (!match) {
          text += line;
          break;
        }
        text += line;
        const sync = match[2] !== "+";
        synchronizing.push(sync);
        if (sync) await server.write("+ go ahead\r\n");
        const bytes = await reader.readBytes(Number(match[1]));
        literals.push(bytes);
        text += latin1.decode(bytes);
        const next = await reader.readLine();
        if (next === null) return;
        line = next;
      }
      server.log.push(text);
      const tag = text.split(" ")[0];
      const reply = await handler({ tag, text, literals, synchronizing }, server);
      if (reply) await server.write(reply);
      if (/^\S+ LOGOUT/i.test(text)) {
        serverStream.close();
        return;
      }
    }
  })();
  return { client, server, done };
}

export type SmtpHandler = (line: string, server: FakeServer) => string | Promise<string>;

export interface FakeSmtp {
  client: ByteStream;
  server: FakeServer;
  messages: Uint8Array[];
  done: Promise<void>;
}

/** A fake SMTP server: the handler answers each command line; DATA collects the message. */
export function fakeSmtp(
  greeting: string,
  handler: SmtpHandler,
  options: { onData?: (data: Uint8Array) => string; afterStartTls?: (server: FakeServer) => Promise<void> } = {},
): FakeSmtp {
  const [client, serverStream] = memoryPipe();
  const reader = new StreamReader(serverStream);
  const server: FakeServer = { stream: serverStream, reader, write: (text) => send(serverStream, text), log: [] };
  const messages: Uint8Array[] = [];
  const done = (async () => {
    await server.write(greeting);
    for (;;) {
      const line = await reader.readLine();
      if (line === null) return;
      server.log.push(line);
      if (/^DATA$/i.test(line)) {
        await server.write("354 go ahead\r\n");
        const lines: Uint8Array[] = [];
        for (;;) {
          const bytes = await reader.readLineBytes();
          if (!bytes) return;
          if (latin1.decode(bytes) === ".\r\n") break;
          lines.push(bytes);
        }
        const total = new Uint8Array(lines.reduce((n, l) => n + l.length, 0));
        let offset = 0;
        for (const l of lines) {
          total.set(l, offset);
          offset += l.length;
        }
        messages.push(total);
        await server.write(options.onData?.(total) ?? "250 2.0.0 Ok: queued as 42\r\n");
        continue;
      }
      const reply = await handler(line, server);
      await server.write(reply);
      if (/^QUIT/i.test(line)) {
        serverStream.close();
        return;
      }
    }
  })();
  return { client, server, messages, done };
}
