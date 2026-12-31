// Leaving a section of the settings with unsaved input (lib/leave-guard.ts):
// the question comes before anybody hears of the new address, and "Weiter
// bearbeiten" goes back to the section, however it was left.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

// A tab with a history: entries with the Navigation API's keys.
let entries: { key: string; url: string }[] = [];
let index = 0;
let heard: string[] = [];
const win = new EventTarget();
const at = (hash: string) => `https://flowplan.example/${hash}`;
const hash = () => entries[index].url.replace(/^[^#]*/, "");
const changed = () => win.dispatchEvent(new Event("hashchange"));
Object.assign(globalThis, {
  window: win,
  HashChangeEvent: Event,
  location: { get href() { return entries[index].url; }, get hash() { return hash(); } },
  history: {
    state: null,
    replaceState: (_: unknown, __: string, url: string) => void (entries[index] = { ...entries[index], url }),
    go: (by: number) => {
      index += by;
      changed();
    },
  },
});
const navigation = { get currentEntry() { return { ...entries[index], index }; }, entries: () => entries.map((e, i) => ({ ...e, index: i })), traverseTo: () => {} };
Object.assign(win, { navigation });
const push = (to: string) => {
  entries = [...entries.slice(0, index + 1), { key: `k${Math.random()}`, url: at(to) }];
  index++;
  changed();
};
const replace = (to: string) => {
  entries[index] = { ...entries[index], url: at(to) };
  changed();
};

const { holdPlace, leaveFreely, leavesUnsaved, mayLeave } = await import("../lib/leave-guard");
// The workspace's own listener. Browsers call capturing listeners first, Node
// all in the order they came: so this one comes after the guard's.
const follow = () => heard.push(hash());
const hold = (exact?: boolean) => {
  win.removeEventListener("hashchange", follow);
  const release = holdPlace({ ask, exact });
  win.addEventListener("hashchange", follow);
  return release;
};
const settled = () => new Promise((resolve) => setTimeout(resolve));

let answer = false;
let asked = 0;
const ask = async () => {
  asked++;
  return answer;
};
beforeEach(() => {
  leaveFreely();
  entries = [{ key: "home", url: at("#home") }, { key: "ai", url: at("#settings/instance/ai") }];
  index = 1;
  heard = [];
  asked = 0;
  answer = false;
});

test("keep editing: back to the section after a link, a step back and a replaced address", async () => {
  hold();
  push("#settings/account");
  assert.deepEqual(heard, [], "nobody hears of it before the answer");
  await settled();
  assert.equal(hash(), "#settings/instance/ai");
  assert.equal(entries.length, 3, "no step was added");
  history.go(-1);
  await settled();
  assert.equal(hash(), "#settings/instance/ai");
  replace("#page=1");
  await settled();
  assert.equal(hash(), "#settings/instance/ai");
  assert.equal(asked, 3);
  assert.ok(heard.every((h) => h === "#settings/instance/ai"));
});

test("discard: the new address counts, and the next step asks nothing", async () => {
  answer = true;
  hold();
  push("#settings/account");
  await settled();
  assert.deepEqual(heard, ["#settings/account"]);
  push("#home");
  assert.deepEqual(heard, ["#settings/account", "#home"]);
  assert.equal(asked, 1);
});

test("what leaves the section, its tab or, exact, the address", () => {
  const release = hold();
  for (const stays of ["#settings/instance/ai", "settings/instance/ai/ai-provider", "settings/instance/ai/provider", "#search", "#search=invoice", "#setup?config=v1.abcd", "#main-content"]) assert.equal(leavesUnsaved(stays), false, stays);
  for (const leaves of ["settings/instance/ai/quotas-prices", "settings/ai", "settings/instance/users", "settings", "home", "page=1", "workspace=w1&search=invoice"]) assert.equal(leavesUnsaved(leaves), true, leaves);
  release();
  assert.equal(leavesUnsaved("home"), false);
  hold(true);
  assert.equal(leavesUnsaved("#settings/instance/ai/ai-provider"), true);
});

test("the workspace asks before it shows the next place; two at once are one question", async () => {
  hold();
  const both = [mayLeave("home"), mayLeave("page=1")];
  assert.deepEqual(await Promise.all(both), [false, false]);
  assert.equal(asked, 1);
  assert.equal(leavesUnsaved("home"), true, "still held");
  answer = true;
  assert.equal(await mayLeave("home"), true);
  assert.equal(leavesUnsaved("home"), false);
});

test("a reload is asked by the browser, only while something is unsaved", () => {
  const reload = () => {
    const event = new Event("beforeunload", { cancelable: true });
    win.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const release = hold();
  assert.equal(reload(), true);
  release();
  assert.equal(reload(), false);
});
