import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, emptyContents, normalizeContents } from "../lib/mail-app/accounts";
import type { FolderEntry } from "../lib/mail-app/inbox";
import { chosenFolders, folderKey, foldersWhenCollapsed, hiddenUnread, loadCollapsedAccounts, normalizeCollapsedFolders, saveCollapsedAccount, withChosenFolders, withCollapsed } from "../lib/mail-app/sidebar-folders";

// Collapsed mail accounts in the sidebar (#1911, lib/mail-app/sidebar-folders.ts).

const folder = (path: string, use: FolderEntry["use"] = null, depth = 0): FolderEntry => ({ path, name: path.split("/").at(-1)!, use, depth, selectable: true });
const FOLDERS = [folder("INBOX", "inbox"), folder("Sent", "sent"), folder("All", "all"), folder("Junk", "junk"), folder("Trash", "trash"), folder("Work"), folder("Work/2026", null, 1)];
const paths = (list: FolderEntry[]) => list.map((f) => f.path);

test("by default only the inbox stays, and always the open folder, in the sidebar's order", () => {
  assert.deepEqual(paths(foldersWhenCollapsed(FOLDERS, {}, "a", null)), ["INBOX"]);
  assert.deepEqual(paths(foldersWhenCollapsed(FOLDERS, {}, "a", "INBOX")), ["INBOX"]);
  assert.deepEqual(paths(foldersWhenCollapsed(FOLDERS, {}, "a", "Work/2026")), ["INBOX", "Work/2026"]);
  assert.deepEqual(paths(foldersWhenCollapsed(FOLDERS, { a: ["/Work", ":inbox"] }, "a", "Sent")), ["INBOX", "Sent", "Work"]);
  assert.deepEqual(paths(foldersWhenCollapsed(FOLDERS, { a: ["/Work"] }, "b", null)), ["INBOX"], "another account keeps its own");
  assert.deepEqual(paths(foldersWhenCollapsed(FOLDERS, {}, "constructor", null)), ["INBOX"]);
  // An open folder that no longer exists adds nothing.
  assert.deepEqual(paths(foldersWhenCollapsed(FOLDERS, {}, "a", "Gone")), ["INBOX"]);
});

test("folders deleted or renamed on the server leave the choice, the inbox stands in for nothing left", () => {
  const all = { a: ["/Work", "/Old"] };
  assert.deepEqual(paths(chosenFolders(FOLDERS, all, "a")), ["Work"]);
  assert.deepEqual(paths(chosenFolders(FOLDERS, { a: ["/Old"] }, "a")), ["INBOX"]);
  // Back under its name: chosen again, the stored choice was not touched.
  assert.deepEqual(paths(chosenFolders([...FOLDERS, folder("Old")], all, "a")), ["Work", "Old"]);
  // Nothing chosen on purpose stays nothing.
  assert.deepEqual(chosenFolders(FOLDERS, { a: [] }, "a"), []);
  assert.deepEqual(chosenFolders([], all, "a"), []);
});

test("a special folder stays chosen under another path, and when its use is known only later", () => {
  assert.equal(folderKey(folder("INBOX")), ":inbox");
  assert.deepEqual(paths(chosenFolders([folder("INBOX", "inbox"), folder("Gesendet", "sent")], { a: [":sent"] }, "a")), ["Gesendet"]);
  assert.deepEqual(paths(chosenFolders([folder("INBOX", "inbox"), folder("Gesendet", "sent")], { a: ["/Gesendet"] }, "a")), ["Gesendet"]);
});

test("a new choice changes one account; the default is not stored", () => {
  const all = { a: ["/Work"], b: [":sent"] };
  assert.deepEqual(withChosenFolders(all, "a", [FOLDERS[0], FOLDERS[5]]), { a: [":inbox", "/Work"], b: [":sent"] });
  assert.deepEqual(withChosenFolders(all, "a", [FOLDERS[0]]), { b: [":sent"] });
  assert.deepEqual(withChosenFolders(all, "a", []), { a: [], b: [":sent"] });
  assert.deepEqual(withChosenFolders(all, "b", null), { a: ["/Work"] });
  assert.deepEqual(all, { a: ["/Work"], b: [":sent"] });
});

test("unread mail of hidden folders: each once, without trash and spam", () => {
  const unread: Record<string, number> = { INBOX: 2, All: 9, Junk: 5, Trash: 1, Work: 3, "Work/2026": 4 };
  const count = (shown: FolderEntry[]) => hiddenUnread(FOLDERS, shown, (p) => unread[p] ?? 0);
  assert.deepEqual(count([FOLDERS[0]]), { count: 7, inbox: false });
  assert.deepEqual(count([FOLDERS[0], FOLDERS[5]]), { count: 4, inbox: false });
  assert.deepEqual(count([]), { count: 9, inbox: true });
  assert.deepEqual(count(FOLDERS), { count: 0, inbox: false });
});

test("vault: an older vault has no choice, broken values are left out, a good one survives a save", () => {
  assert.deepEqual(emptyContents().settings.collapsedFolders, {});
  assert.notEqual(emptyContents().settings.collapsedFolders, DEFAULT_SETTINGS.collapsedFolders);
  assert.deepEqual(normalizeContents({ settings: { notify: true } }).settings.collapsedFolders, {});
  for (const broken of [null, 3, "x", ["a"], undefined]) assert.deepEqual(normalizeCollapsedFolders(broken, 40), {});
  assert.deepEqual(normalizeCollapsedFolders(JSON.parse('{"a":["/Work","/Work",3,"Work",""," ",":sent",":future"],"b":"x","../c":[":inbox"],"__proto__":[":inbox"],"d":[]}'), 40), { a: ["/Work", ":sent", ":future"], d: [] });
  assert.equal(Object.keys(normalizeCollapsedFolders({ a: [], b: [], c: [] }, 2)).length, 2);
  const kept = { a: [":inbox", "/Work/2026"] };
  const once = normalizeContents({ settings: { collapsedFolders: kept } });
  assert.deepEqual(normalizeContents(JSON.parse(JSON.stringify(once))).settings.collapsedFolders, kept);
});

test("device: collapsed accounts per person, broken storage and private mode", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  assert.deepEqual(loadCollapsedAccounts(storage, "u1"), []);
  saveCollapsedAccount(storage, "u1", "a", true);
  saveCollapsedAccount(storage, "u1", "b", true);
  assert.deepEqual(loadCollapsedAccounts(storage, "u1"), ["a", "b"]);
  assert.deepEqual(loadCollapsedAccounts(storage, "u2"), []);
  saveCollapsedAccount(storage, "u1", "a", false);
  assert.deepEqual(loadCollapsedAccounts(storage, "u1"), ["b"]);
  for (const broken of ["{", "null", '{"a":true}', "3"]) {
    store.set("flowplan-mail-collapsed:u1", broken);
    assert.deepEqual(loadCollapsedAccounts(storage, "u1"), []);
  }
  store.set("flowplan-mail-collapsed:u1", '["a","a",3,"../x"]');
  assert.deepEqual(loadCollapsedAccounts(storage, "u1"), ["a"]);
  const refusing = {
    getItem: () => null,
    setItem: () => {
      throw new Error("full");
    },
  };
  saveCollapsedAccount(refusing, "u1", "a", true);
  saveCollapsedAccount(null, "u1", "a", true);
  assert.deepEqual(loadCollapsedAccounts(null, "u1"), []);
  assert.deepEqual(withCollapsed(["a", "b"], "a", true), ["b", "a"]);
  assert.deepEqual(withCollapsed(["a", "b"], "a", false), ["b"]);
});
