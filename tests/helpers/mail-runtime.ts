// The mail client's runtime (components/mail/runtime.ts), unlocked, with one
// account on the fake mail server: everything but the vault and the relay is
// the real thing. `received` counts what came from the server.
import { connectLocal } from "./mail-net";
import type { FakeMailServer } from "./fake-mail-server";
import { deriveCacheKeys, MemoryBackend } from "../../lib/mail/cache";
import { ImapClient, type ImapUpdate } from "../../lib/mail/imap";
import { setTestRootsForTesting, startTlsClient } from "../../lib/mail/tls";
import type { MailAccount } from "../../lib/mail-app/accounts";
import { MailRuntime } from "../../components/mail/runtime";

export async function runtimeOn(server: FakeMailServer, options: { watch?: boolean } = {}) {
  setTestRootsForTesting(server.caPem);
  const received = { bytes: 0 };
  const runtime = new MailRuntime({ relay: "/x", ai: false, oauth: {}, connections: 4, dailyMb: 0 } as never, "me");
  const account = { id: "one", email: server.user, name: "Anna", aliases: [], label: "", signature: "" } as unknown as MailAccount;
  const material = await crypto.subtle.importKey("raw", new Uint8Array(32), "HKDF", false, ["deriveKey"]);
  const inside = runtime as unknown as {
    key: object | null;
    cacheKeys: object;
    backend: MemoryBackend;
    set(patch: object): void;
    startWatching(): void;
    onUpdate(accountId: string, update: ImapUpdate): void;
    connectAccount(): Promise<ImapClient>;
  };
  inside.key = { raw: new Uint8Array(1) };
  inside.cacheKeys = await deriveCacheKeys(material, new Uint8Array(1));
  inside.backend = new MemoryBackend();
  const clients: ImapClient[] = [];
  inside.connectAccount = async () => {
    const stream = await connectLocal(server.imapPort);
    const tls = await startTlsClient(
      {
        read: async () => {
          const chunk = await stream.read();
          received.bytes += chunk?.length ?? 0;
          return chunk;
        },
        write: (bytes) => stream.write(bytes),
        close: () => stream.close(),
      },
      server.host,
    );
    const client = await ImapClient.connect(tls, { onUpdate: (update) => inside.onUpdate("one", update) });
    await client.login(server.user, server.password);
    clients.push(client);
    return client;
  };
  inside.set({ phase: "unlocked", accounts: [account] });
  if (options.watch) inside.startWatching();
  return { runtime, received, clients };
}

/** Waits until `check` holds. */
export async function until(check: () => unknown, what = "it", ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((done) => setTimeout(done, 5))) if (await check()) return;
  throw new Error(`${what} did not happen`);
}
