// Putting the layers together: relay (modules/mail/transport.ts) → TLS in the
// browser (modules/mail/tls.ts) → IMAP or SMTP. The server only ever relays
// ciphertext.

import { ImapClient, type ImapOptions } from "./imap";
import { SmtpClient } from "./smtp";
import { startTlsClient } from "./tls";
import { type ByteStream, type WebSocketConstructor, openRelay } from "./transport";

export interface RelayTarget {
  /** WebSocket URL of the relay, e.g. wss://flowplan.example/api/mail/relay. */
  relayUrl: string;
  host: string;
  WebSocketCtor?: WebSocketConstructor;
}

/** The relay URL on the page's own origin. */
export function defaultRelayUrl(location: { protocol: string; host: string } = globalThis.location): string {
  return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/mail/relay`;
}

/** IMAP over TLS on port 993. */
export async function connectImap(target: RelayTarget, options: ImapOptions = {}): Promise<ImapClient> {
  const raw = await openRelay(target.relayUrl, target.host, 993, target.WebSocketCtor);
  const tls = await startTlsClient(raw, target.host);
  return ImapClient.connect(tls, options);
}

/** SMTP on 465 (TLS from the start) or 587 (STARTTLS, required before anything else). */
export async function connectSmtp(target: RelayTarget & { port: 465 | 587 }): Promise<SmtpClient> {
  const raw = await openRelay(target.relayUrl, target.host, target.port, target.WebSocketCtor);
  let stream: ByteStream = raw;
  if (target.port === 465) stream = await startTlsClient(raw, target.host);
  return SmtpClient.connect(stream, { host: target.host, secure: target.port === 465 });
}
