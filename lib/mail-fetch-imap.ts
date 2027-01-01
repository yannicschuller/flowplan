// The server's connection to one mailbox (#1981, lib/mail-fetch.ts), for the
// accounts a person switched on. The mail client's own IMAP client
// (lib/mail/imap.ts) runs over Node's TLS here instead of over the browser's;
// the connection itself is opened under the relay's rules
// (lib/mail-relay.ts openMailServer). As in the browser: TLS 1.3 from the
// first byte, the certificate always checked. The switches for
// self-signed SMTP or LDAP servers do not apply. Nothing here is logged:
// errors carry a state, never a host, a name or an answer of the server.
import { connect, type TLSSocket } from "node:tls";
import type { MailClientPolicy } from "./mail-client-config";
import { openMailServer, type MailServerConnection } from "./mail-relay";
import { ImapClient, ImapError } from "./mail/imap";
import type { ByteStream } from "./mail/transport";
import { tlsIdentity } from "./tls-trust";

export const IMAP_PORT = 993;
export type MailSignIn = { host: string; user: string; password: string };
// "auth": user name or password refused. "tls": certificate refused.
// "host": not a server this instance connects to. "network": unreachable or
// broke off. "busy": the person's own relay limits are used up right now.
export type MailFetchFailure = "auth" | "tls" | "host" | "network" | "busy";
export class MailFetchError extends Error {
  constructor(readonly state: MailFetchFailure) {
    super(`Mail fetch: ${state}`);
    this.name = "MailFetchError";
  }
}

const HANDSHAKE = 15_000;
const COMMAND = 120_000;

function secure(link: MailServerConnection): Promise<TLSSocket> {
  link.socket.on("error", () => {});
  return new Promise((done, failed) => {
    const socket = connect({ socket: link.socket, host: link.host, ...tlsIdentity(link.host, undefined), minVersion: "TLSv1.3", ...(link.ca ? { ca: link.ca } : {}) });
    const timer = setTimeout(() => socket.destroy(new Error("timeout")), HANDSHAKE);
    socket.once("secureConnect", () => {
      clearTimeout(timer);
      socket.removeAllListeners("error");
      done(socket);
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      socket.destroy();
      // Node names what is wrong with a certificate or the TLS version.
      failed(new MailFetchError(/CERT|SELF_SIGNED|UNABLE_TO|TLS|SSL/.test(error.code || "") ? "tls" : "network"));
    });
  });
}

function streamOf(socket: TLSSocket, count: (bytes: number) => boolean): ByteStream {
  socket.on("error", () => {});
  const chunks = socket[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  return {
    async read() {
      const next = await chunks.next();
      if (next.done) return null;
      if (!count(next.value.length)) throw new MailFetchError("busy");
      return next.value;
    },
    async write(bytes) {
      count(bytes.length);
      await new Promise<void>((done, failed) => socket.write(bytes, (error) => (error ? failed(error) : done())));
    },
    close: () => void socket.destroy(),
  };
}

// Signs in, runs `work` and signs out; every failure is a MailFetchError,
// except those `work` throws of its own (not of the connection).
export async function withMailbox<T>(userId: string, policy: MailClientPolicy, signIn: MailSignIn, deadline: number, work: (client: ImapClient) => Promise<T>): Promise<T> {
  const link = await openMailServer(userId, policy, signIn.host, IMAP_PORT);
  if (typeof link === "string") {
    if (link === "limit_bytes" || link === "limit_connections") throw new MailFetchError("busy");
    throw new MailFetchError(link === "connect_failed" || link === "connect_timeout" || link === "dns_failed" ? "network" : "host");
  }
  let over = false;
  const timer = setTimeout(() => link.release(), deadline);
  timer.unref?.();
  const count = (bytes: number) => {
    if (!link.count(bytes)) over = true;
    return !over;
  };
  try {
    const socket = await secure(link);
    const client = await ImapClient.connect(streamOf(socket, count), { commandTimeoutMs: COMMAND });
    try {
      await client.login(signIn.user, signIn.password);
      return await work(client);
    } finally {
      await Promise.race([client.logout(), new Promise((done) => setTimeout(done, 2000).unref())]);
    }
  } catch (error) {
    if (over) throw new MailFetchError("busy");
    if (!(error instanceof ImapError)) throw error;
    // "Unavailable" and "in use" are the server's trouble, not a wrong password.
    const temporary = /^(UNAVAILABLE|INUSE|LIMIT|SERVERBUG|CONTACTADMIN)$/.test(error.code?.name || "");
    throw new MailFetchError(error.authFailed && !temporary ? "auth" : "network");
  } finally {
    clearTimeout(timer);
    link.release();
  }
}
