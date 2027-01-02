// A mail that went out is no draft any more (components/mail/runtime.ts
// sendNow): a copy left in "Entwürfe" would be sent a second time by hand.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { connectLocal, hasOpenssl } from "./helpers/mail-net";
import { FakeMailServer } from "./helpers/fake-mail-server";

registerHooks({
  resolve: (specifier, context, next) => (specifier === "next/error" ? { url: "stub:next-error", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) =>
    url === "stub:next-error" ? { format: "module", shortCircuit: true, source: "export const catchError = (view) => view; export default null;" } : next(url, context),
});
(process.env as Record<string, string>).NODE_ENV = "test";
const { buildMessage } = await import("../lib/mail/mime");
const { runtimeOn, until } = await import("./helpers/mail-runtime");

const PASSWORD = "geheim-123";
let server: FakeMailServer;
before(async () => void (hasOpenssl && (server = await FakeMailServer.start({ host: "mail.flowplan.test", user: "anna@flowplan.test", password: PASSWORD }))));
after(() => server?.close());

// The relay: the first frame names the server, after it only bytes travel.
class Relay extends EventTarget {
  readyState = 1;
  bufferedAmount = 0;
  private stream: Awaited<ReturnType<typeof connectLocal>> | null = null;
  constructor() {
    super();
    queueMicrotask(() => this.dispatchEvent(new Event("open")));
  }
  send(data: string | Uint8Array) {
    if (typeof data !== "string") return void this.stream?.write(data);
    void connectLocal(server.smtpPort).then(async (stream) => {
      this.stream = stream;
      this.dispatchEvent(new MessageEvent("message", { data: '{"ok":true}' }));
      for (let chunk; (chunk = await stream.read()); ) this.dispatchEvent(new MessageEvent("message", { data: chunk }));
      this.dispatchEvent(new Event("close"));
    });
  }
  close() {
    this.stream?.close();
  }
}

test("sent while a copy still goes into the drafts: none is left there", { skip: !hasOpenssl }, async () => {
  Object.assign(globalThis, { location: new URL("https://flowplan.test/"), WebSocket: Relay });
  const { runtime } = await runtimeOn(server);
  Object.assign(runtime.getSnapshot().accounts[0], { smtp: { host: server.host, port: 465 }, auth: { kind: "password", password: PASSWORD } });
  const message = { from: { address: server.user }, to: [{ address: "lena@partner.test" }], subject: "Plan", text: "Text" };
  const drafts = server.mailboxes.get("Drafts")!.messages;
  const first = await runtime.saveDraft("one", message, null);
  assert.equal(drafts.length, 1);
  const slow = Promise.withResolvers<void>();
  server.hold = (command) => (/^APPEND /.test(command) ? slow.promise : undefined);
  const storing = runtime.saveDraft("one", message, first);
  const sent = new Promise<void>((done) => (runtime.onSent = () => done()));
  runtime.sendQueue.enqueue({ accountId: "one", message, draft: first, storing, answered: null }, 0);
  await until(() => server.sent.length, "the mail");
  slow.resolve();
  await sent;
  assert.deepEqual([server.sent.length, drafts.length, server.mailboxes.get("Sent")!.messages.length], [1, 0, 1]);
  runtime.lock();
});

test("a reply sent from another account marks the mail it answers, not the one with that number there", { skip: !hasOpenssl }, async () => {
  Object.assign(globalThis, { location: new URL("https://flowplan.test/"), WebSocket: Relay });
  const { runtime } = await runtimeOn(server);
  const one = Object.assign(runtime.getSnapshot().accounts[0], { smtp: { host: server.host, port: 465 }, auth: { kind: "password", password: PASSWORD } });
  (runtime as unknown as { set(patch: object): void }).set({ accounts: [one, { ...one, id: "two" }] });
  const marked: unknown[][] = [];
  runtime.setFlag = async (...change) => void marked.push(change.slice(0, 4));
  const message = { from: { address: server.user }, to: [{ address: "lena@partner.test" }], subject: "Re: Plan", text: "Text" };
  const at = { folder: "INBOX", uid: 34 };
  for (const answered of [{ account: "one", ...at }, at]) {
    await runtime.sendSerial({ accountId: "two", message, draft: null, answered });
    await runtime.deliverRaw("two", buildMessage(message).raw, { from: server.user, to: ["lena@partner.test"] }, answered);
  }
  assert.deepEqual(marked, ["one", "one", "two", "two"].map((account) => [account, "INBOX", [34], "\\Answered"]));
  runtime.lock();
});
