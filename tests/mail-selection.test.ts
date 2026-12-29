// Choosing several rows of the mail list (#1902, lib/mail-app/selection.ts)
// and what a row asks a website icon for (#1903, lib/mail-app/site-icons.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyContents, normalizeContents } from "../lib/mail-app/accounts";
import { envelopeKey, threadRows, type ListedEnvelope } from "../lib/mail-app/inbox";
import { chooseRange, chosenRows, mailGroups, moveChoice, NOTHING, pruneChosen, rowChosen, toggleRow } from "../lib/mail-app/selection";
import { initialsOf, rowDomain, rowPerson, SiteIcons } from "../lib/mail-app/site-icons";

const mail = (uid: number, more: Partial<ListedEnvelope> = {}): ListedEnvelope => ({ uid, account: "one", folder: "INBOX", subject: `Mail ${uid}`, messageId: `<${uid}@x.test>`, from: [{ name: "", address: "a@example.com" }], to: [], date: 1_000_000 - uid, flags: [], ...more });
const talk = [mail(1), mail(2, { inReplyTo: "<3@x.test>", references: ["<3@x.test>"] }), mail(3), mail(4, { account: "two" }), mail(5)];
const rows = threadRows(talk);
const uids = (chosen: ReadonlySet<string>) => chosenRows(rows, chosen).flatMap((r) => r.messages.map((m) => m.uid)).sort();

test("a row is chosen with all its mails and let go again", () => {
  assert.equal(rows.length, 4);
  const conversation = rows.find((r) => r.messages.length === 2)!;
  const one = toggleRow(NOTHING, conversation);
  assert.deepEqual(uids(one), [2, 3]);
  assert.ok(rowChosen(conversation, one));
  assert.equal(toggleRow(one, conversation).size, 0);
  assert.equal(NOTHING.size, 0);
  // Half of it left the list: the row stays chosen, and one more click lets it go.
  assert.equal(toggleRow(new Set([envelopeKey(talk[2])]), conversation).size, 0);
});

test("a range in both directions joins the choice; without its start only the row", () => {
  const all = [...uids(new Set(talk.map(envelopeKey)))];
  assert.deepEqual(uids(chooseRange(rows, NOTHING, rows[0].key, rows[3])), all);
  assert.deepEqual(uids(chooseRange(rows, NOTHING, rows[3].key, rows[0])), all);
  assert.deepEqual(chosenRows(rows, chooseRange(rows, NOTHING, "gone", rows[1])), [rows[1]]);
  assert.deepEqual(chosenRows(rows, chooseRange(rows, toggleRow(NOTHING, rows[0]), rows[2].key, rows[3])), [rows[0], rows[2], rows[3]]);
});

test("what leaves the list leaves the choice; accounts and folders apart", () => {
  const all = new Set(talk.map(envelopeKey));
  assert.equal(pruneChosen(rows, all), all, "unchanged: the same set");
  assert.equal(pruneChosen(rows.slice(1), all).size, 4);
  assert.equal(pruneChosen([], all).size, 0);
  assert.deepEqual(mailGroups([...talk, mail(1, { folder: "Archive" })]), [
    { account: "one", folder: "INBOX", uids: [1, 2, 3, 5] },
    { account: "two", folder: "INBOX", uids: [4] },
    { account: "one", folder: "Archive", uids: [1] },
  ]);
});

test("where a choice can move: the folders of its one account, without its own", () => {
  const box = (path: string, selectable = true) => ({ path, selectable });
  const folders = { one: [box("INBOX"), box("Archive"), box("Groups", false)], two: [box("INBOX")] };
  const paths = (messages: ListedEnvelope[]) => moveChoice(messages, folders)?.folders.map((f) => f.path);
  assert.deepEqual(moveChoice([mail(1), mail(3)], folders), { account: "one", folders: [folders.one[1]] });
  // Hits from several folders: each of them is a target for the others.
  assert.deepEqual(paths([mail(1), mail(1, { folder: "Archive" })]), ["INBOX", "Archive"]);
  assert.equal(moveChoice(talk, folders), null, "several accounts");
  assert.equal(moveChoice([], folders), null);
  assert.deepEqual(paths([mail(1, { account: "three" })]), [], "folders not known yet");
});

test("whose icon: the sender's, in Sent the first recipient's, never in spam", () => {
  const e = mail(1, { from: [{ name: "Ada", address: "ada@Mail.Example.com" }], to: [{ name: "Bob Ray Lee", address: "bob@example.org" }, { name: "", address: "c@example.net" }] });
  assert.equal(rowDomain(e, null), "mail.example.com");
  assert.equal(rowDomain(e, { use: "inbox" }), "mail.example.com");
  assert.equal(rowDomain({ ...e, folder: "Sent" }, { use: "sent" }), "example.org");
  assert.equal(rowDomain({ ...e, folder: "Junk" }, { use: "junk" }), null);
  assert.equal(rowDomain({ ...e, folder: "Junk" }, null), null, "the folder's kind is not known yet");
  assert.equal(rowDomain({ ...e, from: [] }, null), null);
  assert.equal(rowDomain({ ...e, from: [{ name: "", address: "root@localhost" }] }, null), null);
  assert.equal(initialsOf(rowPerson(e, { use: "sent" })), "BR");
  assert.equal(initialsOf({ name: "", address: "shop@example.com" }), "S");
  assert.equal(initialsOf({ name: "„Über“ GmbH", address: "x@y.de" }), "ÜG");
  assert.equal(initialsOf(null), "?");
});

test("the switch is off by default and per account", () => {
  assert.deepEqual(emptyContents().settings.iconAccounts, []);
  assert.deepEqual(normalizeContents({ settings: {} }).settings.iconAccounts, []);
  assert.deepEqual(normalizeContents({ settings: { iconAccounts: ["abc", "abc", 3, "../x"] } }).settings.iconAccounts, ["abc"]);
});

test("the browser asks once per domain, together, again while pending, and forgets when locked", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const settle = async (ms: number) => {
    context.mock.timers.tick(ms);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const png = "data:image/png;base64,AAAA";
  const asked: string[][] = [];
  let fail = false;
  const icons = new SiteIcons(async (domains) => {
    asked.push(domains);
    if (fail) throw new Error("429");
    const slow = domains.filter((d) => d === "slow.com");
    return { icons: Object.fromEntries(domains.filter((d) => d !== "slow.com").map((d) => [d, d === "evil.com" ? "https://evil.com/x.png" : d === "none.com" ? null : png])), pending: slow };
  });
  for (const d of ["a.com", "a.com", "none.com", "evil.com", "slow.com"]) icons.want(d);
  await settle(50);
  assert.deepEqual(asked, [["a.com", "none.com", "evil.com", "slow.com"]]);
  assert.deepEqual([icons.get("a.com"), icons.get("none.com"), icons.get("evil.com"), icons.get(null)], [png, null, null, null]);
  for (let i = 0; i < 10; i++) {
    icons.want("a.com");
    icons.want("slow.com");
    await settle(3_000);
    await settle(1);
  }
  assert.deepEqual(asked.slice(1), [["slow.com"], ["slow.com"], ["slow.com"]]);
  icons.clear();
  assert.equal(icons.get("a.com"), null);
  asked.length = 0;
  fail = true;
  icons.want("a.com");
  await settle(50);
  await settle(1_000);
  assert.equal(asked.length, 1, "not at once again after an error");
});

test("deleting goes to the trash also while the folders are not known yet; for good only in it or without one", async () => {
  const { MailRuntime } = await import("../components/mail/runtime");
  type Box = { path: string; name: string; delimiter: string; flags: string[]; specialUse: string | null };
  const box = (path: string, specialUse: string | null): Box => ({ path, name: path, delimiter: "/", flags: [], specialUse });
  const make = (boxes: Box[]) => {
    const runtime = new MailRuntime({ relay: "/x", ai: false, oauth: {}, connections: 4, dailyMb: 0 } as never, "me");
    const calls: string[] = [];
    const client = { list: async () => boxes, store: async () => void calls.push("deleted"), expunge: async () => void calls.push("expunged") };
    Object.assign(runtime, {
      exclusive: (_account: string, work: (c: typeof client) => Promise<unknown>) => work(client),
      ensureSelected: async () => undefined,
      cacheFor: async () => ({ removeMessages: async () => undefined }),
      move: async (_account: string, folder: string, uids: number[], target: string) => void calls.push(`${folder}→${target} ${uids}`),
    });
    return { runtime, calls };
  };
  const known = make([box("INBOX", "\\Inbox"), box("Deleted Items", "\\Trash")]);
  assert.deepEqual(known.runtime.folderOf("one", "trash"), null);
  await known.runtime.remove("one", "INBOX", [1, 2]);
  assert.deepEqual(known.calls, ["INBOX→Deleted Items 1,2"]);
  assert.equal(await known.runtime.removesForGood("one", "Deleted Items"), true);
  const without = make([box("INBOX", "\\Inbox")]);
  assert.equal(await without.runtime.removesForGood("one", "INBOX"), true);
  await without.runtime.remove("one", "INBOX", [3]);
  assert.deepEqual(without.calls, ["deleted", "expunged"]);
  // The folders cannot be read: nothing is deleted.
  const broken = make([]);
  Object.assign(broken.runtime, { exclusive: () => Promise.reject(new Error("offline")) });
  await assert.rejects(broken.runtime.remove("one", "INBOX", [1]), /offline/);
  assert.deepEqual(broken.calls, []);
});
