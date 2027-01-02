// A folder's list against the server (components/mail/runtime.ts syncFolder):
// only the mails shown are asked for, however many the folder holds, and the
// list is there before conversations, unread count and previews, which let a
// mail opened meanwhile go first.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { hasOpenssl } from "./helpers/mail-net";
import { FakeMailServer } from "./helpers/fake-mail-server";

registerHooks({
  resolve: (specifier, context, next) => (specifier === "next/error" ? { url: "stub:next-error", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) =>
    url === "stub:next-error" ? { format: "module", shortCircuit: true, source: "export const catchError = (view) => view; export default null;" } : next(url, context),
});
(process.env as Record<string, string>).NODE_ENV = "test";
const { runtimeOn, until } = await import("./helpers/mail-runtime");

const skip = !hasOpenssl;
let server: FakeMailServer;
let open: { runtime: { lock(): void } } | null = null;
before(async () => void (hasOpenssl && (server = await FakeMailServer.start({ host: "mail.flowplan.test", user: "anna@flowplan.test", password: "geheim-123" }))));
after(() => {
  open?.runtime.lock();
  return server?.close();
});
beforeEach(() => {
  open?.runtime.lock();
  open = null;
  if (!server) return;
  for (const box of server.mailboxes.values()) Object.assign(box, { messages: [], uidNext: 1 });
  server.hold = null;
  server.extensions = ["ESEARCH", "THREAD=REFERENCES"];
  server.log.length = 0;
});

const mail = (n: number, more = "") => `From: Lena <lena@partner.test>\nTo: anna@flowplan.test\nSubject: Mail ${n}\nDate: ${new Date(1e12 + n * 60_000).toUTCString()}\nMessage-ID: <${n}@x.test>\n${more}Content-Type: text/plain; charset=utf-8\n\nText ${n}\n`;
// `count` mails from long ago, every third unread. UIDs have gaps, as they do.
function fill(path: string, count: number, from = 0) {
  const box = server.mailboxes.get(path)!;
  for (let n = 1; n <= count; n++) box.messages.push({ uid: from + n * 2, flags: n % 3 ? ["\\Seen"] : [], raw: Buffer.from(mail(n).replace(/\n/g, "\r\n")), internalDate: new Date(1e12 + n * 60_000) });
  box.uidNext = from + count * 2 + 1;
}
async function start(options?: { watch?: boolean }) {
  const made = await runtimeOn(server, options);
  open = made;
  const { runtime, received } = made;
  const list = (folder = "INBOX") => runtime.getSnapshot().lists[`one\u0000${folder}`];
  const unread = (folder = "INBOX") => runtime.getSnapshot().unread[`one\u0000${folder}`];
  const asked = () => server.log.filter((line) => /^F\d+ /.test(line)).map((line) => line.replace(/^F\d+ /, ""));
  const ready = (folder = "INBOX") => until(() => unread(folder) !== undefined && list(folder)?.envelopes.every((e) => e.snippet !== undefined), "the previews");
  // What `work` brings over the connection and asks for.
  const measure = async (work: () => Promise<unknown>) => {
    const [bytes, lines] = [received.bytes, asked().length];
    await work();
    return { bytes: received.bytes - bytes, commands: asked().slice(lines) };
  };
  return { ...made, list, unread, asked, ready, measure };
}
const gate = () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { promise, open: resolve };
};

// The numbers of all of them would be longer than a line may be.
test("a very large folder opens with its newest mails alone", { skip }, async () => {
  const count = 100_000;
  fill("INBOX", count, 4_000_000_000);
  const { runtime, list, unread, ready, measure } = await start({ watch: true });
  const opening = await measure(async () => {
    await runtime.openList("one", "INBOX");
    await ready();
    await until(() => server.log.at(-1)!.endsWith("IDLE"), "the quiet");
  });
  assert.deepEqual([list().envelopes.length, list().more, list().error, unread()], [50, true, null, Math.floor(count / 3)]);
  assert.equal(list().envelopes[0].subject, `Mail ${count}`);
  assert.equal(list().envelopes[0].snippet, `Text ${count}`);
  assert.deepEqual(opening.commands.filter((c) => /SEARCH/.test(c)), ["UID SEARCH RETURN (COUNT) UNSEEN"]);
  assert.equal(opening.commands.filter((c) => /^SELECT/.test(c)).length, 1);
  assert.ok(opening.bytes < 60_000, `${opening.bytes} bytes for opening`);
  // One moved away: the next older one moves up, and that is all that comes.
  const moving = await measure(async () => {
    await runtime.move("one", "INBOX", [list().envelopes[0].uid], "Archive");
    await until(() => list().envelopes.length === 50 && list().envelopes.every((e) => e.snippet !== undefined), "the next one");
    await until(() => server.log.at(-1)!.endsWith("IDLE"), "the quiet");
  });
  assert.deepEqual([list().envelopes[0].subject, list().envelopes[49].subject], [`Mail ${count - 1}`, `Mail ${count - 50}`]);
  assert.equal(unread(), Math.floor((count - 1) / 3));
  assert.ok(moving.bytes < 12_000, `${moving.bytes} bytes for moving`);
});

test("without ESEARCH the unread count is right as well, also of a very large folder", { skip }, async () => {
  server.extensions = [];
  fill("INBOX", 300);
  fill("Archive", 60_000);
  const { runtime, unread, ready, asked } = await start();
  await runtime.openList("one", "INBOX");
  await ready();
  assert.equal(unread(), 100);
  await runtime.openList("one", "Archive");
  await ready("Archive");
  assert.equal(unread("Archive"), 20_000);
  assert.deepEqual(asked().filter((c) => /SEARCH|STATUS/.test(c)), ["UID SEARCH UNSEEN", 'STATUS "Archive" (MESSAGES UNSEEN UIDNEXT UIDVALIDITY)']);
});

test("the list is there first, then the rest; a mail opened meanwhile goes before it", { skip }, async () => {
  fill("INBOX", 60);
  const held = gate();
  const order: string[] = [];
  server.hold = (command) => {
    order.push(...(/THREAD|COUNT|BODY\.PEEK\[1?\]/.exec(command) ?? []));
    return /THREAD/.test(command) ? held.promise : undefined;
  };
  const { runtime, list, unread, ready, asked } = await start();
  await runtime.openList("one", "INBOX");
  assert.deepEqual([list().loading, list().envelopes.length, unread()], [false, 50, undefined]);
  // The line for the preview is kept free.
  assert.ok(list().envelopes.every((e) => e.coming && e.snippet === undefined));
  await until(() => asked().at(-1)!.includes("THREAD"));
  const reading = runtime.message("one", "INBOX", list().envelopes[3].uid);
  held.open();
  assert.equal((await reading).text?.trim(), "Text 57");
  await ready();
  assert.deepEqual(order, ["THREAD", "BODY.PEEK[]", "COUNT", "BODY.PEEK[1]"]);
  assert.ok(list().envelopes.every((e) => !e.coming && e.snippet === `Text ${e.uid / 2}`));
});

test("marked read while the rest is under way: it stays read, and the count goes with it", { skip }, async () => {
  fill("INBOX", 60);
  const held = gate();
  server.hold = (command) => (/COUNT/.test(command) ? held.promise : undefined);
  const { runtime, list, unread, ready, asked } = await start();
  (runtime as unknown as { setUnread(a: string, f: string, n: number): void }).setUnread("one", "INBOX", 20);
  await runtime.openList("one", "INBOX");
  await until(() => asked().at(-1)!.includes("COUNT"));
  const { uid } = list().envelopes.find((e) => !e.flags.includes("\\Seen"))!;
  const marking = runtime.setFlag("one", "INBOX", [uid], "\\Seen", true);
  assert.equal(unread(), 19);
  held.open();
  await marking;
  await ready();
  assert.deepEqual([unread(), list().envelopes.find((e) => e.uid === uid)!.flags], [19, ["\\Seen"]]);
  const cache = await runtime.cacheOf("one");
  const kept = (await cache.getEnvelopes("INBOX")).find((e) => e.uid === uid)!;
  assert.deepEqual([kept.flags, kept.snippet], [["\\Seen"], `Text ${uid / 2}`]);
  await runtime.openList("one", "INBOX");
  await until(() => asked().filter((c) => c.includes("COUNT")).length === 2);
  await until(() => unread() === 19);
});

test("what came or went while another folder was selected is found on the way back", { skip }, async () => {
  fill("INBOX", 130);
  const { runtime, list, unread, ready } = await start({ watch: true });
  const arrived: number[][] = [];
  runtime.arrivals.add((_account, envelopes) => void arrived.push(envelopes.map((e) => e.uid)));
  await runtime.openList("one", "INBOX");
  await runtime.loadMore("one", "INBOX");
  await ready();
  assert.deepEqual([list().envelopes.length, list().more], [100, true]);
  const box = server.mailboxes.get("INBOX")!;
  await runtime.imapTask("one", "Archive", async () => {
    // One of the oldest shown is deleted elsewhere, a new one comes.
    box.messages.splice(box.messages.findIndex((m) => m.uid === 31 * 2), 1);
    server.deliver("INBOX", mail(900));
  });
  await until(() => list().envelopes[0].subject === "Mail 900", "the new mail");
  assert.equal(list().envelopes.length, 100);
  assert.deepEqual([list().envelopes.some((e) => e.uid === 62), list().envelopes.at(-1)!.uid], [false, 62 + 2]);
  assert.deepEqual(arrived, [[261]]);
  await until(() => unread() === 44, "the count");
});

test("mails loaded earlier and deleted elsewhere leave the device, those still there stay", { skip }, async () => {
  fill("INBOX", 200);
  const first = await start();
  await first.runtime.openList("one", "INBOX");
  await first.runtime.loadMore("one", "INBOX");
  await first.ready();
  const box = server.mailboxes.get("INBOX")!;
  await first.runtime.imapTask("one", "Archive", async () => void box.messages.splice(box.messages.findIndex((m) => m.uid === 220), 1));
  // As after a restart: the list begins with 50 again.
  (first.runtime as unknown as { limits: Map<string, number> }).limits.clear();
  await first.runtime.openList("one", "INBOX");
  const cached = (await (await first.runtime.cacheOf("one")).getEnvelopes("INBOX")).map((e) => e.uid);
  assert.equal(first.list().envelopes.length, 50);
  assert.deepEqual([cached.length, cached.includes(220), cached.includes(222)], [99, false, true]);
});

test("conversations follow the list, and two requests waiting are one sync", { skip }, async () => {
  fill("INBOX", 3);
  server.deliver("INBOX", mail(4, "References: <1@x.test>\n"));
  const { runtime, list, ready, asked } = await start();
  const busy = runtime.imapTask("one", "INBOX", () => new Promise((done) => setTimeout(done, 50)));
  await Promise.all([busy, runtime.openList("one", "INBOX"), runtime.openList("one", "INBOX")]);
  await ready();
  const threads = new Map(list().envelopes.map((e) => [e.subject, e.thread]));
  assert.equal(threads.get("Mail 4"), threads.get("Mail 1"));
  assert.notEqual(threads.get("Mail 2"), threads.get("Mail 1"));
  assert.equal(asked().filter((c) => /^FETCH/.test(c)).length, 1);
});

test("a mail without text has no preview and is not asked again; one that never got its own is", { skip }, async () => {
  fill("INBOX", 2);
  server.deliver("INBOX", mail(3).replace("text/plain; charset=utf-8", "application/pdf"));
  const { runtime, list, ready, asked } = await start();
  await runtime.openList("one", "INBOX");
  assert.deepEqual(list().envelopes.map((e) => !!e.coming).sort(), [false, true, true]);
  await ready();
  // As an older version left it, or a connection lost in between.
  const cache = await runtime.cacheOf("one");
  await cache.putEnvelopes("INBOX", (await cache.getEnvelopes("INBOX")).map((e) => (e.uid === 2 ? { ...e, snippet: undefined } : e)));
  server.log.length = 0;
  await runtime.openList("one", "INBOX");
  await ready();
  assert.equal(list().envelopes.find((e) => e.uid === 2)!.snippet, "Text 1");
  assert.deepEqual(asked().filter((c) => /BODY/.test(c)), ["UID FETCH 2 (UID BODYSTRUCTURE)", "UID FETCH 2 (UID BODY.PEEK[1]<0.600>)"]);
});

test("older mails in the list of all inboxes", { skip }, async () => {
  fill("INBOX", 170);
  const { runtime, list } = await start();
  const all = () => runtime.getSnapshot().lists.all;
  await runtime.openList("all", "INBOX");
  assert.deepEqual([all().envelopes.length, all().more], [50, true]);
  await runtime.loadMore("all", "INBOX");
  assert.deepEqual([all().envelopes.length, all().more], [100, true]);
  // And in the inbox itself from there on.
  await runtime.loadMore("one", "INBOX");
  assert.deepEqual([list().envelopes.length, list().more], [150, true]);
});
