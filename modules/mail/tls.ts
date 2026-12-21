// TLS 1.3 in the browser for the mail client, with subtls (pure TypeScript
// on WebCrypto). The browser does the handshake and checks the server's
// certificate itself, so the Flowplan server that relays the bytes
// (modules/mail/transport.ts) can neither read nor change the mail traffic.
//
// Checked on every connection, with no way to turn it off: the chain ends in
// one of the bundled Mozilla roots (modules/mail/roots.generated.ts), every
// certificate is valid now, the signing ones are CA certificates, the
// server's certificate names the host (subjectAltName) and is meant for TLS
// servers. Only tests may replace the roots (setTestRootsForTesting).
//
// Limits of subtls: TLS 1.3 only (no TLS 1.2 fallback), TLS_AES_128_GCM_SHA256
// with P-256, server signatures ECDSA P-256 or RSA-PSS SHA-256, chains signed
// with ECDSA P-256/P-384 or RSA PKCS#1 SHA-256/384, no chain building
// (each certificate must sign the one before), no revocation checks.

import { z } from "zod";
import { LazyReadFunctionReadQueue, startTls, type RootCertsDatabase } from "subtls";
import { type ByteStream, normalizeHost, StreamReader } from "./transport";
import { e2eBuild } from "@/modules/platform/e2e-build";

export class TlsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TlsError";
  }
}

let bundled: RootCertsDatabase | null = null;
let testRoots: string | null = null;

// The browser specs' and the pull requests' screenshot build only
// (modules/platform/e2e-build.ts): the throwaway test CA a spec or gallery scene put on
// the page before it loaded (tests/browser/mail.spec.ts, its local fake mail
// server). `e2eBuild` is the constant false in every other build, so this
// is gone from production code and no page script can add a root there.
export const E2E_ROOTS_GLOBAL = "__FLOWPLAN_E2E_MAIL_ROOTS__";
const e2eRootsPem = z.string().refine((pem) => pem.includes("BEGIN CERTIFICATE"));
const e2eRootsGlobal = z.object({ [E2E_ROOTS_GLOBAL]: e2eRootsPem });
function e2eRoots(): string | null {
  if (!e2eBuild) return null;
  return e2eRootsGlobal.safeParse(globalThis).data?.[E2E_ROOTS_GLOBAL] ?? null;
}

async function rootDatabase(): Promise<RootCertsDatabase | string> {
  if (testRoots) return testRoots;
  const e2e = e2eRoots();
  if (e2e) return e2e;
  if (!bundled) {
    const { ROOT_INDEX, ROOT_DATA_BASE64 } = await import("./roots.generated");
    const binary = atob(ROOT_DATA_BASE64);
    const data = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
    bundled = { index: ROOT_INDEX, data };
  }
  return bundled;
}

/**
 * Tests only: trust these PEM roots instead of the bundled ones (null restores
 * them). Throws outside a test run (NODE_ENV=test), so production code cannot
 * weaken the check.
 */
export function setTestRootsForTesting(pem: string | null): void {
  const env = typeof process !== "undefined" ? process.env?.NODE_ENV : undefined;
  if (env !== "test") throw new TlsError("Test roots can only be set in tests");
  testRoots = pem;
}

/** What the TLS handshake learned about the server. */
export interface PeerCertificate {
  subjectAltNames: string[];
  issuer: string;
  notBefore: Date;
  notAfter: Date;
}

export interface TlsStream extends ByteStream {
  peer: PeerCertificate;
}

function describeDn(dn: Record<string, string | string[]>): string {
  return Object.entries(dn)
    .map(([key, value]) => `${key}=${Array.isArray(value) ? value.join("+") : value}`)
    .join(", ");
}

/**
 * Starts TLS 1.3 on `stream` for `host`: right after connecting (implicit TLS,
 * ports 993 and 465) or after STARTTLS (port 587). Resolves once the handshake
 * is complete and the certificate checked (subtls sends its Finished message
 * with the first read or write); the returned stream carries plain bytes.
 * After STARTTLS the caller must not have read past the server's "go ahead"
 * (assertNoPlaintextLeftover), against command injection.
 */
export async function startTlsClient(stream: ByteStream, host: string, options: { timeoutMs?: number } = {}): Promise<TlsStream> {
  const serverName = normalizeHost(host);
  if (!serverName) throw new TlsError(`Not a host name: ${host}`);
  const roots = await rootDatabase();

  const queue = new LazyReadFunctionReadQueue(async () => (await stream.read()) ?? undefined);
  // subtls peeks (ReadMode.PEEK) as well as reads: pass the mode through.
  const networkRead = queue.read.bind(queue);
  // subtls writes synchronously; keep the writes in order and remember a failure.
  let writing: Promise<void> = Promise.resolve();
  let writeError: Error | null = null;
  const networkWrite = (data: Uint8Array) => {
    writing = writing.then(() => stream.write(data)).catch((error: Error) => {
      writeError ??= error;
    });
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TlsError("The TLS handshake timed out")), options.timeoutMs ?? 30_000);
  });

  let connection: Awaited<ReturnType<typeof startTls>>;
  try {
    connection = await Promise.race([
      startTls(serverName, roots, networkRead, networkWrite, {
        useSNI: true,
        requireServerTlsExtKeyUsage: true,
        // subtls would demand "digitalSignature" on every signing certificate,
        // which most roots (e.g. ISRG Root X1) do not carry; their CA flag is
        // what makes them signers and is still checked.
        requireDigitalSigKeyUsage: false,
      }),
      timeout,
    ]);
  } catch (error) {
    stream.close();
    if (error instanceof TlsError) throw error;
    throw new TlsError(`TLS failed for ${serverName}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
  }

  const cert = connection.userCert;
  // Defence in depth: the host check again, on our side.
  if (!cert.subjectAltNameMatchingHost(serverName)) {
    stream.close();
    throw new TlsError(`The certificate is not for ${serverName}`);
  }

  let closed = false;
  return {
    peer: {
      subjectAltNames: cert.subjectAltNames ?? [],
      issuer: describeDn(cert.issuer),
      notBefore: cert.validityPeriod.notBefore,
      notAfter: cert.validityPeriod.notAfter,
    },
    async read() {
      if (closed) return null;
      for (;;) {
        const record = await connection.read();
        if (!record) return null;
        if (record.length > 0) return record;
      }
    },
    async write(bytes) {
      if (writeError) throw writeError;
      if (closed) throw new TlsError("The connection is closed");
      await connection.write(bytes);
      await writing;
      if (writeError) throw writeError;
    },
    close() {
      closed = true;
      stream.close();
    },
  };
}

/** STARTTLS hygiene: no bytes may follow the server's "go ahead" in the clear. */
export function assertNoPlaintextLeftover(reader: StreamReader): void {
  if (reader.buffered > 0) throw new TlsError("The server sent data after agreeing to start TLS");
}
