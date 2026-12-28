// The waiting changes of a person, shared by all tabs (modules/offline/offline-lists.ts):
// no tab drops or brings back what another one did, earlier versions' lists
// are read, and one tab at a time sends.
import test from "node:test";
import assert from "node:assert/strict";
import { queuedChange, queueKey, sendingKey, takeOver, type Conflict, type QueuedChange } from "@/modules/offline/offline-queue";
import type { FailedChange } from "@/modules/offline/offline-create";
import { alone, changesOnDevice, isListKey, openList, whenFree, type ListStore } from "@/modules/offline/offline-lists";

const USER = "user-a";
class Store implements ListStore {
  items = new Map<string, string>();
  full = false;
  get length() {
    return this.items.size;
  }
  key(i: number) {
    return [...this.items.keys()][i] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.full) throw new Error("QuotaExceededError");
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}
const change = (key: string, at = 1): QueuedChange => queuedChange({ action: "row.update", pageId: "p", rowId: `row-${key}`, version: 1, cells: { title: key } }, [], at, key);
function changed(key: string): Conflict["change"] {
  const made = change(key);
  if (made.kind !== "update") throw new Error("not a change of a record");
  return made;
}
const keys = (list: QueuedChange[]) => list.map((c) => c.key!);
// A tab: the list as it last read it, as modules/offline/ui/offline-queue.tsx has it.
function tab(store: Store) {
  const list = openList(store, USER, "queue");
  const me = {
    known: list.read(),
    look: () => (me.known = list.read()),
    make: (next: (now: QueuedChange[]) => QueuedChange[]) => {
      const stored = list.write(me.known, next(me.known));
      me.look();
      return stored;
    },
  };
  return me;
}

test("two tabs add to the list they each know: nothing is dropped", () => {
  const store = new Store(),
    a = tab(store),
    b = tab(store);
  a.make((now) => [...now, change("a1")]);
  b.make((now) => [...now, change("b1")]);
  a.make((now) => [...now, change("a2")]);
  assert.deepEqual(keys(a.look()), ["a1", "b1", "a2"]);
  assert.deepEqual(keys(b.look()), ["a1", "b1", "a2"]);
});

test("what one tab sent does not come back through the other, and what the other changes stays", () => {
  const store = new Store(),
    a = tab(store);
  a.make(() => [change("1"), change("2"), change("3")]);
  const b = tab(store);
  a.make((now) => now.filter((c) => c.key !== "1"));
  // b still knows all three.
  b.make((now) => now.map((c) => ((c.key === "1" || c.key === "2") && c.kind === "update" ? { ...c, version: 7 } : c)));
  assert.deepEqual(a.look().map((c) => [c.key, "version" in c ? c.version : undefined]), [["2", 7], ["3", 1]]);
  b.make((now) => [...now, change("4")]);
  assert.deepEqual(keys(a.look()), ["2", "3", "4"]);
});

test("entries that did not change stay the same objects", () => {
  const store = new Store(),
    a = tab(store);
  a.make(() => [change("1"), change("2")]);
  const before = a.known;
  tab(store).make((now) => [...now, change("3")]);
  assert.ok(a.look()[0] === before[0] && a.known[1] === before[1]);
});

test("the lists of the version before are read, in their order, and none is lost or doubled", () => {
  const store = new Store();
  const old = [change("1", 100), change("2", 100), change("3", 90)];
  const failed: FailedChange = { change: change("f"), reason: "Nein", at: 5 },
    conflict: Conflict = { change: changed("c"), current: null, fields: [] };
  store.setItem(queueKey(USER), JSON.stringify(old));
  store.setItem(`${queueKey(USER)}:failed`, JSON.stringify([failed]));
  store.setItem(`${queueKey(USER)}:conflicts`, JSON.stringify([conflict]));
  // Seen by the cleanup of the offline copies before anybody opened them.
  assert.deepEqual(keys(changesOnDevice(store, USER)), ["1", "2", "3", "f", "c"]);
  const a = tab(store);
  assert.deepEqual(a.known, old);
  assert.equal(store.getItem(queueKey(USER)), null);
  assert.deepEqual(openList(store, USER, "failed").read(), [failed]);
  assert.deepEqual(openList(store, USER, "conflicts").read(), [conflict]);
  a.make((now) => [...now, change("4")]);
  // A tab that still runs the version before writes its list once more.
  store.setItem(queueKey(USER), JSON.stringify([...old, change("5", Date.now() + 1000)]));
  assert.deepEqual(keys(a.look()), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(keys(changesOnDevice(store, USER)).sort(), ["1", "2", "3", "4", "5", "c", "f"]);
  // Entries from before ids were keys keep both.
  store.setItem(queueKey(USER), JSON.stringify([{ id: "older", kind: "delete", pageId: "p", rowId: "r", at: 1 }, null, 7]));
  assert.equal(a.look().filter((c) => c.id === "older").length, 1);
});

test("what a closed window left goes where it belongs in the order, with its own key", () => {
  const store = new Store(),
    a = tab(store);
  a.make((now) => [...now, change("1", 10)]);
  a.make((now) => [...now, change("3", 30)]);
  a.make((now) => takeOver(now, [change("2", 20), change("0", 5), change("3", 30), change("9", 90)]));
  assert.deepEqual(keys(a.known), ["0", "1", "2", "3", "9"]);
});

test("a device without room keeps the change in the tab and says so", () => {
  const store = new Store(),
    a = tab(store);
  a.make(() => [change("1")]);
  store.full = true;
  assert.equal(a.make((now) => [...now, change("2")]), false);
  assert.deepEqual(keys(a.look()), ["1", "2"]);
  store.full = false;
  assert.equal(a.make((now) => now.filter((c) => c.key !== "2")), true);
  assert.deepEqual(keys(a.look()), ["1"]);
});

test("an earlier version's list stays until the device had room for every entry of it", () => {
  const store = new Store();
  store.setItem(queueKey(USER), JSON.stringify([change("1", 100), change("2", 200)]));
  store.full = true;
  const a = tab(store);
  assert.deepEqual(keys(a.look()), ["1", "2"]);
  a.look();
  assert.deepEqual(keys(tab(store).known), ["1", "2"], "the next window still has them");
  // One is sent: it comes back from nowhere.
  store.full = false;
  const setItem = store.setItem.bind(store);
  store.setItem = (key, value) => {
    if (key !== queueKey(USER)) throw new Error("QuotaExceededError");
    setItem(key, value);
  };
  a.make((now) => now.filter((c) => c.key !== "1"));
  assert.deepEqual([keys(a.known), keys(tab(store).known)], [["2"], ["2"]]);
  store.setItem = setItem;
  assert.deepEqual(keys(a.look()), ["2"]);
  assert.equal(store.getItem(queueKey(USER)), null);
  assert.deepEqual(keys(tab(store).known), ["2"]);
});

test("a change that is only in the tab is stored with the next one, and nobody hears it is safe before", () => {
  const store = new Store(),
    a = tab(store);
  store.full = true;
  assert.equal(a.make(() => [change("1")]), false);
  assert.equal(a.make((now) => [...now]), false);
  store.full = false;
  assert.equal(a.make((now) => [...now, change("2")]), true);
  assert.deepEqual(keys(tab(store).known), ["1", "2"]);
});

test("the names another tab's changes are heard by", () => {
  assert.ok(isListKey(null, USER) && isListKey(queueKey(USER), USER) && isListKey(sendingKey(USER, "w"), USER) && isListKey(`${queueKey(USER)}:queue/1`, USER));
  assert.ok(!isListKey(queueKey("user-ab"), USER) && !isListKey("flowplan:unsent:x", USER));
});

// The browser's locks, for all tabs.
function browserLocks(): Pick<LockManager, "request"> {
  const tails = new Map<string, Promise<void>>();
  async function request<T>(name: string, task: LockGrantedCallback<T>): Promise<Awaited<T>>;
  async function request<T>(name: string, options: LockOptions, task: LockGrantedCallback<T>): Promise<Awaited<T>>;
  async function request<T>(name: string, a: LockOptions | LockGrantedCallback<T>, b?: LockGrantedCallback<T>) {
    const task = a instanceof Function ? a : b;
    const signal = a instanceof Function ? undefined : a.signal;
    if (!task) throw new TypeError("A lock needs its task");
    const before = tails.get(name) ?? Promise.resolve();
    let given = false;
    const result = new Promise<Awaited<T>>((resolve, reject) => {
      signal?.addEventListener("abort", () => !given && reject(new DOMException("", "AbortError")));
      const held = async () => {
        await before;
        if (signal?.aborted) return;
        given = true;
        resolve(await task(null));
      };
      held().catch(reject);
    });
    const settled = async () => {
      await Promise.allSettled([result]);
    };
    tails.set(name, settled());
    return await result;
  }
  return { request };
}
const wait = (ms = 5) => new Promise((done) => setTimeout(done, ms));

test("a hidden tab's request is not taken over while it runs: refused, the person hears of it once", async () => {
  const store = new Store(),
    locks = browserLocks(),
    mine = sendingKey(USER, "tab-a");
  const taken: string[] = [];
  const takes = () =>
    whenFree(locks, mine, async () => {
      const left: QueuedChange[] = JSON.parse(store.getItem(mine) || "[]");
      taken.push(...keys(left));
    });
  // Tab A goes behind another; the server still works on its save.
  let refuse = () => {};
  const answered = new Promise<void>((done) => (refuse = done));
  const held = whenFree(locks, mine, async () => {
    await answered;
    store.removeItem(mine);
  });
  store.setItem(mine, JSON.stringify([change("1")]));
  const b = takes();
  await wait();
  assert.deepEqual(taken, [], "still tab A's");
  // Refused for good: tab A says so and lets go.
  refuse();
  await Promise.all([held, b]);
  assert.deepEqual(taken, []);
  // A window that is gone holds nothing: its change is taken over.
  store.setItem(mine, JSON.stringify([change("2")]));
  await takes();
  assert.deepEqual(taken, ["2"]);
});

test("one tab sends at a time; one that hangs does not hold the others up for ever", async () => {
  const locks = browserLocks(),
    said: string[] = [];
  const send = (name: string, ms: number, patience?: number) =>
    alone(locks, "queue", async () => {
      said.push(`${name}+`);
      await wait(ms);
      said.push(`${name}-`);
    }, patience);
  await Promise.all([send("a", 20), send("b", 1)]);
  assert.deepEqual(said.splice(0), ["a+", "a-", "b+", "b-"]);
  await Promise.all([send("a", 60), send("b", 1, 10)]);
  assert.deepEqual(said, ["a+", "b+", "b-", "a-"]);
  await assert.rejects(alone(locks, "x", () => Promise.reject(new Error("own"))), /own/);
  let ran = 0;
  await alone(undefined, "queue", async () => { ran++; });
  assert.equal(ran, 1);
});
