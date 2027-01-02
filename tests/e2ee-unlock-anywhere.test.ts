// Unlocking from the chat, a call or a folder, with no encrypted page opened
// before in this tab: the key pair is asked for then ("not set up yet" was
// the answer to the right passphrase).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "localStorage", "CustomEvent", "Event"]) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
// The auto-lock's timer must not keep the test running.
const every = globalThis.setInterval;
g.setInterval = (...args: Parameters<typeof every>) => every(...args).unref();

test("unlock loads the key pair itself", async () => {
  const { createIdentity } = await import("../lib/e2ee");
  const store = await import("../components/e2ee-store");
  const created = await createIdentity("ein sehr langer satz");
  let asked = 0;
  let stored: object | null = { ...created.identity, version: 1 };
  g.fetch = async (url: unknown) => {
    if (String(url).endsWith("/api/e2ee/identity")) asked++;
    return Response.json({ identity: stored });
  };
  store.e2eeUser("anna");
  // Only a wrong passphrase is the field's fault, not a request that fails.
  const answer = g.fetch;
  g.fetch = async () => Promise.reject(new TypeError("Failed to fetch"));
  await assert.rejects(store.unlock("falsch"), (error) => error instanceof Error && !(error instanceof store.WrongPassphrase));
  g.fetch = answer;
  await assert.rejects(store.unlock("falsch"), store.WrongPassphrase);
  await store.unlock("ein sehr langer satz");
  assert.equal(asked, 1);
  // Another person on this device without keys: nothing of Anna's is used.
  stored = null;
  store.e2eeUser("ben");
  await assert.rejects(store.unlock("ein sehr langer satz"), /noch nicht eingerichtet/);
  assert.equal(await store.knownIdentity(), null);
  assert.equal(asked, 2);
});
