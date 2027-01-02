// Envelopes kept beside the folders' lists – the hits of a search, a mail
// opened by its address – follow what is done to their messages
// (lib/mail-app/envelope-changes.ts, components/mail/runtime.ts); the unread
// count follows as well, and a draft waits for the folders to be known.
import { test } from "node:test";
import assert from "node:assert/strict";
import { logChange, NO_CHANGES, takeBack, withChanges, type EnvelopeLog } from "../lib/mail-app/envelope-changes";
import { isFlagged, isUnread, withFlag, type ListedEnvelope } from "../lib/mail-app/inbox";
import { deriveCacheKeys, MailCache, MemoryBackend } from "../lib/mail/cache";

const mail = (uid: number, more: Partial<ListedEnvelope> = {}): ListedEnvelope => ({ uid, account: "one", folder: "INBOX", subject: `Mail ${uid}`, messageId: `<${uid}@x.test>`, from: [], to: [], date: 1_000_000 - uid, flags: [], ...more });
const read = (log: EnvelopeLog, uids: number[], more: { account?: string; folder?: string; on?: boolean } = {}) =>
  logChange(log, { account: more.account ?? "one", folder: more.folder ?? "INBOX", uids: new Set(uids), change: (e) => ({ ...e, flags: withFlag(e.flags, "\\Seen", more.on ?? true) }) });
const gone = (log: EnvelopeLog, uids: number[]) => logChange(log, { account: "one", folder: "INBOX", uids: new Set(uids), change: () => null });

test("only what changed after the copy was taken is laid over it, in order", () => {
  const copy = [mail(1), mail(2), mail(1, { folder: "Archive" }), mail(1, { account: "two" })];
  const before = gone(NO_CHANGES, [2]);
  assert.equal(withChanges(copy, before, before.seq), copy, "older than the copy: the very same array");
  const log = read(read(before, [1, 2]), [2], { on: false });
  const now = withChanges(copy, log, before.seq);
  assert.deepEqual(now.map(isUnread), [false, true, true, true], "read, read and unread again, another folder, another account");
  assert.deepEqual(copy.map((e) => e.flags), [[], [], [], []], "the copy itself stays");
  assert.deepEqual(withChanges(copy, gone(log, [1]), before.seq).map((e) => `${e.account}/${e.folder}/${e.uid}`), ["one/INBOX/2", "one/Archive/1", "two/INBOX/1"]);
});

test("a refused change shows no more, also for a copy taken while it was under way", () => {
  const first = gone(NO_CHANGES, [1]);
  const during = first.seq;
  const undone = takeBack(first, first.seq);
  assert.deepEqual(withChanges([mail(1)], undone, 0).map((e) => e.uid), [1]);
  // The next change has a number of its own.
  assert.deepEqual(withChanges([mail(1)], gone(undone, [1]), during), []);
});

test("a server announcing the flags of a whole folder does not pile up", () => {
  let log = NO_CHANGES;
  for (let uid = 1; uid <= 3000; uid++) log = read(log, [uid]);
  assert.ok(log.entries.length <= 1000);
  assert.equal(isUnread(withChanges([mail(3000)], log, 0)[0]), false);
});

// The runtime with one folder in its cache and none of these messages in a list.
async function offList(envelopes: ListedEnvelope[]) {
  const { MailRuntime } = await import("../components/mail/runtime");
  const runtime = new MailRuntime({ relay: "/x", ai: false, oauth: {}, connections: 4, dailyMb: 0 } as never, "me");
  const material = await crypto.subtle.importKey("raw", new Uint8Array(32), "HKDF", false, ["deriveKey"]);
  const cache = await MailCache.open({ keys: await deriveCacheKeys(material, new Uint8Array(16)), accountId: "one", backend: new MemoryBackend() });
  await cache.putEnvelopes("INBOX", envelopes);
  const server = { refuses: false };
  const answer = async () => {
    if (server.refuses) throw new Error("refused");
    return null;
  };
  Object.assign(runtime, {
    exclusive: (_account: string, work: (client: unknown) => Promise<unknown>) => work({ store: answer, move: answer, expunge: answer }),
    ensureSelected: async () => undefined,
    cacheFor: async () => cache,
    openList: async () => undefined,
  });
  return { runtime, cache, server, now: (since = 0) => withChanges(envelopes, runtime.getSnapshot().changes, since) };
}

test("a search hit no list has: flagged and unflagged, read, moved and deleted", async () => {
  const { runtime, cache, now } = await offList([mail(1, { flags: ["\\Seen", "Work"] }), mail(2), mail(3), mail(4)]);
  await runtime.setFlag("one", "INBOX", [1], "\\Flagged", true);
  assert.equal(isFlagged(now()[0]), true);
  await runtime.setFlag("one", "INBOX", [2], "\\Seen", true);
  assert.equal(isUnread(now()[1]), false);
  const cached = new Map((await cache.getEnvelopes("INBOX")).map((e) => [e.uid, e.flags]));
  assert.deepEqual(cached.get(1), ["\\Seen", "Work", "\\Flagged"], "the cache keeps the mail's other flags");
  assert.deepEqual(cached.get(2), ["\\Seen"]);
  await runtime.setFlag("one", "INBOX", [1], "\\Flagged", false);
  assert.equal(isFlagged(now()[0]), false);
  await runtime.move("one", "INBOX", [3], "Archive");
  assert.deepEqual(now().map((e) => e.uid), [1, 2, 4]);
  Object.assign(runtime, { removesForGood: async () => true });
  await runtime.remove("one", "INBOX", [4]);
  assert.deepEqual(now().map((e) => e.uid), [1, 2]);
});

test("what the server refused is as before", async () => {
  const { runtime, server, now } = await offList([mail(1), mail(2)]);
  server.refuses = true;
  Object.assign(runtime, { removesForGood: async () => true });
  const moving = runtime.move("one", "INBOX", [1], "Archive");
  assert.deepEqual(now().map((e) => e.uid), [2], "at once, before the server answers");
  await assert.rejects(moving, /refused/);
  await assert.rejects(runtime.remove("one", "INBOX", [2]), /refused/);
  await assert.rejects(runtime.setFlag("one", "INBOX", [1, 2], "\\Seen", true), /refused/);
  assert.deepEqual(now().map((e) => [e.uid, isUnread(e)]), [[1, true], [2, true]]);
});

test("a mail in the inbox and in \"All inboxes\" is one mail when it moves", async () => {
  const { runtime } = await offList([mail(1)]);
  const list = { envelopes: [mail(1), mail(2)], loading: false, error: null, more: false };
  (runtime as unknown as { set(patch: object): void }).set({ lists: { "one\u0000INBOX": list, all: list }, unread: { "one\u0000INBOX": 2 } });
  await runtime.move("one", "INBOX", [1], "Archive");
  assert.equal(runtime.getSnapshot().unread["one\u0000INBOX"], 1);
});

test("reading lowers the folder's unread count, marking as unread raises it, a refusal leaves it", async () => {
  const { runtime, server } = await offList([mail(1), mail(2), mail(3, { flags: ["\\Seen"] })]);
  const list = { envelopes: [mail(1), mail(2), mail(3, { flags: ["\\Seen"] })], loading: false, error: null, more: false };
  (runtime as unknown as { set(patch: object): void }).set({ lists: { "one\u0000INBOX": list, all: list }, unread: { "one\u0000INBOX": 2 } });
  const unread = () => runtime.getSnapshot().unread["one\u0000INBOX"];
  await runtime.setFlag("one", "INBOX", [1, 3], "\\Seen", true);
  assert.equal(unread(), 1, "only one of the two was unread");
  await runtime.setFlag("one", "INBOX", [1], "\\Flagged", true);
  assert.equal(unread(), 1);
  await runtime.setFlag("one", "INBOX", [1, 2, 3], "\\Seen", false);
  assert.equal(unread(), 3);
  server.refuses = true;
  const reading = runtime.setFlag("one", "INBOX", [1, 2], "\\Seen", true);
  assert.equal(unread(), 1, "at once, before the server answers");
  await assert.rejects(reading, /refused/);
  assert.equal(unread(), 3);
});

test("a draft saved before the account's folders are known asks for them first", async () => {
  const { runtime } = await offList([]);
  const asked: string[] = [];
  let lists = true;
  Object.assign(runtime, {
    exclusive: (_account: string, work: (client: unknown) => Promise<unknown>) =>
      work({
        list: async () => {
          asked.push("LIST");
          if (!lists) throw new Error("refused");
          return [{ path: "Entw", name: "Entwürfe", delimiter: "/", flags: ["\\Drafts"], specialUse: "\\Drafts" }];
        },
        append: async (path: string) => {
          asked.push(path);
          return { uid: 7 };
        },
      }),
  });
  const message = { from: { address: "a@x.test" }, to: [{ address: "b@x.test" }], subject: "Hi", text: "Text" } as never;
  lists = false;
  await assert.rejects(runtime.saveDraft("one", message, null), /refused/, "not taken for saved");
  lists = true;
  assert.deepEqual(await runtime.saveDraft("one", message, null), { folder: "Entw", uid: 7 });
  await runtime.saveDraft("one", message, null);
  assert.deepEqual(asked, ["LIST", "LIST", "Entw", "Entw"]);
});

test("news that do not stop: the folder is synced again after a pause, never left waiting in IDLE", async (t) => {
  const { MailRuntime, listKey } = await import("../components/mail/runtime");
  const runtime = new MailRuntime({ relay: "/x", ai: false, oauth: {}, connections: 4, dailyMb: 0 } as never, "me");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abort = new AbortController();
  const inbox = listKey("one", "INBOX");
  const dirty = new Set([inbox]);
  let syncs = 0;
  let waiting = 0;
  const client = {
    idle: async () => {
      waiting++;
      assert.equal(dirty.has(inbox), false, "IDLE does not tell of these news again");
      abort.abort();
    },
  };
  Object.assign(runtime, {
    dirty,
    account: () => ({ id: "one" }),
    exclusive: (_account: string, work: (client: unknown) => Promise<unknown>) => work(client),
    ensureSelected: async () => undefined,
    // Each of the first six syncs hears of more while it runs.
    syncFolder: async () => {
      if (++syncs <= 6) dirty.add(inbox);
      return { rest: Promise.resolve() };
    },
  });
  const { generation, watch } = runtime as unknown as { generation: number; watch(id: string, generation: number, signal: AbortSignal): Promise<void> };
  const done = watch.call(runtime, "one", generation, abort.signal);
  const settle = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  };
  await settle();
  assert.deepEqual([syncs, waiting], [5, 0], "five at once, then a pause");
  t.mock.timers.tick(2000);
  await done;
  assert.deepEqual([syncs, waiting], [7, 1]);
});
