// Signing out removes the offline copy (components/offline.ts
// disableOffline): first the marker, then what was kept. An answer that was
// on its way at that moment must not make the copy anew – the page of the
// person who left would stay on the device. In the service worker
// (public/sw.js) and in the page of the iPhone and iPad app
// (lib/offline-app.ts), which keeps answers the same way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { appOfflineFetch } from "../lib/offline-app";
import { responseEntry, type AppOfflineBridge, type StoredEntry } from "../lib/offline-store";

const ORIGIN = "https://flowplan.example";
const DATA = "flowplan-data-v1",
  SETTINGS = "flowplan-settings",
  MARKER = "/__flowplan-offline";
const PAGE = "/api/pages/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f";
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((done) => setImmediate(done));
};
const marker = (user: string) => JSON.stringify({ user, since: 1 });
type Device = { keys: () => string[]; ask: () => Promise<Response>; answer: (body: string) => void; signIn: (user: string) => void; signOut: () => void };

function worker(): Device {
  const named = new Map<string, Map<string, Response>>();
  const open = (name: string) => named.get(name) ?? named.set(name, new Map()).get(name)!;
  let answer: (response: Response) => void = () => {};
  let listener: (event: unknown) => void = () => {};
  let heard: (event: unknown) => void = () => {};
  runInNewContext(readFileSync("public/sw.js", "utf8"), {
    self: { addEventListener: (type: string, l: typeof listener) => void (type === "fetch" ? (listener = l) : type === "message" && (heard = l)), location: { origin: ORIGIN } },
    URL,
    URLSearchParams,
    Response,
    Headers,
    fetch: () => new Promise<Response>((resolve) => (answer = resolve)),
    caches: {
      open: async (name: string) => ({
        match: async (key: string) => open(name).get(key)?.clone(),
        put: async (key: string, response: Response) => void open(name).set(key, response),
        delete: async (key: string) => open(name).delete(key),
      }),
      match: async () => undefined,
      delete: async (name: string) => named.delete(name),
    },
  });
  return {
    keys: () => [...(named.get(DATA)?.keys() ?? [])],
    ask: () =>
      new Promise((resolve) =>
        listener({ request: { url: ORIGIN + PAGE, mode: "cors", method: "GET", headers: new Headers() }, clientId: "tab", waitUntil() {}, respondWith: resolve }),
      ),
    answer: (body) => answer(Object.defineProperty(new Response(body, { headers: { "X-Flowplan-Build": "b1" } }), "type", { value: "basic" })),
    signIn: (user) => {
      open(SETTINGS).set(MARKER, new Response(marker(user)));
      heard({ data: { type: "flowplan-offline" } });
    },
    signOut: () => {
      named.get(SETTINGS)?.delete(MARKER);
      named.delete(DATA);
      heard({ data: { type: "flowplan-offline" } });
    },
  };
}

async function app(): Promise<Device> {
  const named = new Map<string, Map<string, StoredEntry>>();
  const open = (name: string) => named.get(name) ?? named.set(name, new Map()).get(name)!;
  const bridge = {
    version: 1,
    copy: false,
    unreachable: false,
    names: async () => [...named.keys()],
    keys: async (cache: string) => [...(named.get(cache)?.keys() ?? [])],
    match: async (cache: string | null, key: string) => (cache ? (named.get(cache)?.get(key) ?? null) : null),
    put: async (cache: string, key: string, entry: StoredEntry) => !!open(cache).set(key, entry),
    delete: async (cache: string, key: string) => !!named.get(cache)?.delete(key),
    remove: async (cache: string) => named.delete(cache),
    estimate: async () => ({ quota: 1e9, usage: 0 }),
  } as AppOfflineBridge;
  const people = new Map<string, StoredEntry>();
  for (const user of ["ada", "ben"]) people.set(user, await responseEntry(new Response(marker(user), { headers: { "content-type": "application/json" } })));
  let answer: (response: Response) => void = () => {};
  const shim = appOfflineFetch(bridge, () => new Promise<Response>((resolve) => (answer = resolve)), ORIGIN);
  return {
    keys: () => [...(named.get(DATA)?.keys() ?? [])],
    ask: () => shim.fetch(ORIGIN + PAGE),
    answer: (body) => answer(new Response(body, { headers: { "content-type": "application/json" } })),
    signIn: (user) => {
      open(SETTINGS).set(MARKER, people.get(user)!);
      shim.reset();
    },
    signOut: () => {
      named.get(SETTINGS)?.delete(MARKER);
      named.delete(DATA);
      shim.reset();
    },
  };
}

for (const [name, device] of [["the service worker", async () => worker()], ["the app", app]] as const) {
  test(`${name}: an answer that arrives after signing out is not kept`, async () => {
    const { ask, answer, keys, signIn, signOut } = await device();
    signIn("ada");
    const first = ask();
    await settle();
    answer("page");
    assert.equal(await (await first).text(), "page");
    await settle();
    assert.deepEqual(keys(), [PAGE], "signed in it is kept");

    const late = ask();
    await settle();
    signOut();
    answer("page");
    assert.equal(await (await late).text(), "page", "the page that asked still gets it");
    await settle();
    assert.deepEqual(keys(), []);
  });

  test(`${name}: nor is it kept in the copy of the next person`, async () => {
    const { ask, answer, keys, signIn, signOut } = await device();
    signIn("ada");
    const late = ask();
    await settle();
    signOut();
    signIn("ben");
    answer("page");
    await late;
    await settle();
    assert.deepEqual(keys(), []);
    const own = ask();
    await settle();
    answer("page");
    await own;
    await settle();
    assert.deepEqual(keys(), [PAGE]);
  });
}
