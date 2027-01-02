// A mail being written goes into "Entwürfe" by itself (components/mail/
// mail-compose.tsx). It goes up whole each time: with large attachments less
// often, never back to back, and at once when the person leaves; what the
// attachments are encoded to is worked out once (lib/mail/mime.ts).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

registerHooks({
  resolve: (specifier, context, next) => (specifier === "next/error" ? { url: "stub:next-error", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => {
    const source = url === "stub:next-error" ? "export const catchError = (view) => view; export default null;" : /\.css(\?|$)/.test(url) ? "" : null;
    return source === null ? next(url, context) : { format: "module", shortCircuit: true, source };
  },
});
const win = new Window({ url: "https://flowplan.test/" });
const NAMES = ["localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "SVGElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMRect"] as const;
Object.assign(globalThis, {
  window: win,
  document: win.document,
  location: win.location,
  ...Object.fromEntries(NAMES.map((name) => [name, win[name]])),
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { blankDraft, MailCompose, replyDraft } = await import("../components/mail/mail-compose");
const { MailCtx } = await import("../components/mail/use-mail");
const { mailRuntime } = await import("../components/mail/runtime");
const { autosaveGap } = await import("../lib/mail-app/compose");
const { buildMessage, parseMessage } = await import("../lib/mail/mime");

const MB = 1 << 20;
const file = (bytes: number) => ({ filename: "plan.zip", contentType: "application/zip", content: new Uint8Array(bytes).fill(7) });
const account = { id: "one", email: "ada@x.test", name: "Ada", aliases: [], label: "", signature: "", signatureHtml: "", signaturePlacement: "above" };
const boot = { relay: "/x", ai: false, oauth: {}, connections: 4, dailyMb: 0 };
const runtime = mailRuntime(boot as never, "me");
const accounts = (list: object[]) => (runtime as unknown as { set(patch: object): void }).set({ accounts: list });
accounts([account]);

let close: () => Promise<void> = async () => {};
afterEach(async () => {
  await close();
  accounts([account]);
});
type Sent = Parameters<Parameters<typeof MailCompose>[0]["onSend"]>;
async function writing(t: import("node:test").TestContext, attachment: number, takes = 0, to = "", undone = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 });
  const saves: { at: number; account: string; text: string; files: number; replaces?: number }[] = [];
  let now = 0;
  Object.assign(runtime, {
    saveDraft: async (account: string, message: { text: string; attachments?: unknown[] }, previous: { uid: number } | null) => {
      saves.push({ at: now, account, text: message.text, files: message.attachments?.length ?? 0, replaces: previous?.uid });
      if (takes) await new Promise((done) => setTimeout(done, takes * 1000));
      return { folder: "Drafts", uid: saves.length };
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const ctx = { boot, userId: "me", phone: false, dark: false, members: [], spaces: [], databases: [], notifyError() {}, navigate() {} };
  const sent: Sent[] = [];
  const initial = { ...blankDraft(account as never), to, attachments: attachment ? [file(attachment)] : [], ...undone };
  const props = { initial, onLost() {}, onReopen: () => false, onClose() {}, onSend: (...args: Sent) => void sent.push(args) };
  await act(async () => root.render(h(MailCtx.Provider, { value: ctx as never }, h(MailCompose, props))));
  close = async () => {
    close = async () => {};
    await act(async () => root.unmount());
  };
  const area = host.querySelector("textarea")!;
  const type = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const attach = (bytes: number) =>
    act(async () => {
      const input = host.querySelector<HTMLInputElement>("input[type=file]")!;
      Object.defineProperty(input, "files", { value: [new File([new Uint8Array(bytes)], "plan.zip")], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((done) => setImmediate(done));
    });
  const detach = () => act(async () => host.querySelector<HTMLElement>(".mail-compose-attachments button")!.click());
  const send = () => act(async () => host.querySelector<HTMLElement>(".mail-compose-foot button")!.click());
  const discard = () => act(async () => host.querySelector<HTMLElement>("[aria-label='Entwurf verwerfen']")!.click());
  const from = (value: string) =>
    act(async () => {
      const select = host.querySelector<HTMLSelectElement>(".mail-compose-fields select")!;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  const seconds = async (n: number) => {
    for (let i = 0; i < n; i++) {
      now++;
      await act(async () => t.mock.timers.tick(1000));
    }
  };
  // A word every five seconds.
  const keepTyping = async (forSeconds: number) => {
    for (let i = 0; i < forSeconds / 5; i++) {
      await type(`Wort ${now}`);
      await seconds(5);
    }
  };
  const leaves = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return !event.defaultPrevented;
  };
  return { saves, sent, type, attach, detach, send, discard, from, seconds, keepTyping, leaves };
}

test("how long a draft waits, by its attachments", () => {
  assert.deepEqual([0, MB, 2 * MB, 20 * MB].map(autosaveGap), [0, 0, 34_000, 60_000]);
});

test("without large attachments it is saved four seconds after every pause", async (t) => {
  const { saves, keepTyping, leaves } = await writing(t, MB);
  await keepTyping(60);
  assert.equal(saves.length, 12);
  assert.equal(leaves(), true);
});

test("with large ones once a minute at most, with the newest text, and the browser asks before the page closes", async (t) => {
  const { saves, keepTyping, seconds, leaves, type } = await writing(t, 20 * MB, 20);
  await keepTyping(300);
  // First after four seconds; then a minute after the upload of 20 s ended.
  assert.deepEqual(saves.map((s) => s.at), [4, 84, 164, 244]);
  await seconds(120);
  assert.equal(saves.length, 5, "and what came last");
  assert.equal(saves[4].text.trim(), "Wort 295");
  assert.equal(leaves(), true);
  await type("noch etwas");
  assert.equal(leaves(), false);
  await act(async () => {});
  assert.equal(saves.at(-1)!.text.trim(), "noch etwas", "saved at once");
  assert.equal(leaves(), false, "still on its way");
  await seconds(21);
  assert.equal(leaves(), true);
});

test("the first time with a large file it does not wait", async (t) => {
  const { saves, type, seconds, attach } = await writing(t, 0);
  await type("Text");
  await seconds(5);
  await attach(20 * MB);
  await seconds(5);
  assert.deepEqual(saves.map((s) => s.files), [0, 1]);
});

test("closed or put in the background: saved at once", async (t) => {
  const { saves, type, seconds } = await writing(t, 20 * MB);
  await type("eins");
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  Reflect.deleteProperty(document, "visibilityState");
  assert.deepEqual(saves.map((s) => s.text.trim()), ["eins"]);
  await type("zwei");
  await seconds(20);
  assert.equal(saves.length, 1, "otherwise it waits");
  await close();
  assert.deepEqual(saves.map((s) => s.text.trim()), ["eins", "zwei"]);
});

test("closed while it still goes up: the browser asks until it is there", async (t) => {
  const { saves, type, seconds, leaves } = await writing(t, 20 * MB, 20);
  await type("eins");
  await close();
  assert.equal(saves.length, 1);
  assert.equal(leaves(), false);
  await seconds(21);
  assert.equal(leaves(), true);
  assert.equal(saves.length, 1);
});

test("sent while a copy of it still goes up: the sender learns where that one is", async (t) => {
  const { saves, sent, type, seconds, send } = await writing(t, 20 * MB, 20, "lena@x.test");
  await type("eins");
  await seconds(30);
  await type("zwei");
  await seconds(60);
  assert.equal(saves.length, 2);
  await send();
  const [[draft, , , storing]] = sent;
  assert.equal(draft.saved?.uid, 1);
  await seconds(20);
  assert.equal((await storing)?.uid, 2);
});

test("taken back from sending while a copy still goes up: the next one waits for it and replaces it", async (t) => {
  const up = Promise.withResolvers<{ folder: string; uid: number }>();
  const { saves, sent, seconds, send, leaves } = await writing(t, 20 * MB, 0, "lena@x.test", { saved: { folder: "Drafts", uid: 70 }, storing: up.promise, unsaved: true });
  await seconds(20);
  assert.deepEqual([saves.length, leaves()], [0, false]);
  up.resolve({ folder: "Drafts", uid: 71 });
  await seconds(5);
  assert.deepEqual(saves.map((s) => s.replaces), [71]);
  // Sent again: nothing of the first time goes along.
  await send();
  assert.deepEqual([sent[0][0].saved?.uid, sent[0][0].storing, sent[0][3]], [1, undefined, undefined]);
});

// A number in one mailbox's "Entwürfe" is another mail in the other one's.
const two = { ...account, id: "two", email: "ben@y.test" };
test("taken back from sending, then another sender: the other mailbox never gets the number of that copy", async (t) => {
  accounts([account, two]);
  const undone = async () => {
    t.mock.timers.reset();
    const up = Promise.withResolvers<{ folder: string; uid: number }>();
    const mail = await writing(t, 20 * MB, 0, "lena@x.test", { storing: up.promise, unsaved: true });
    await mail.from("two ben@y.test");
    return { ...mail, arrives: () => act(async () => up.resolve({ folder: "Drafts", uid: 71 })) };
  };
  const stored = await undone();
  await stored.arrives();
  await stored.seconds(10);
  assert.deepEqual(stored.saves.map((s) => [s.account, s.replaces]), [["two", undefined]]);
  await close();
  // Sent before that copy is there.
  const again = await undone();
  await again.send();
  await again.arrives();
  const [[draft, , , storing]] = again.sent;
  assert.deepEqual([draft.accountId, draft.saved, await storing], ["two", null, null]);
  await close();
  // Back at the first sender before it is there: that is its copy.
  const back = await undone();
  await back.from("one ada@x.test");
  await back.arrives();
  await back.seconds(10);
  assert.deepEqual(back.saves.map((s) => [s.account, s.replaces]), [["one", 71]]);
});

test("another sender chosen while it is stored by itself: the same", async (t) => {
  accounts([account, two]);
  const { saves, type, from, seconds } = await writing(t, 0, 20);
  await type("eins");
  await seconds(5);
  await from("two ben@y.test");
  await seconds(60);
  assert.deepEqual(
    saves.map((s) => [s.account, s.replaces]),
    [
      ["one", undefined],
      ["two", undefined],
    ],
  );
});

test("its account is removed while it is written: the next one's mail with that number stays", async (t) => {
  const alias = { ...two, aliases: ["mail@y.test"] };
  const discarded = t.mock.method(runtime, "discardDraft", async () => {});
  const removed = async (takes = 0) => {
    t.mock.timers.reset();
    accounts([account, alias]);
    const mail = await writing(t, 0, takes, "lena@x.test");
    await mail.type("eins");
    await mail.seconds(takes ? 5 : 10);
    assert.equal(mail.saves.length, 1);
    await act(async () => accounts([alias]));
    return mail;
  };
  const gone = await removed();
  await gone.send();
  assert.deepEqual([gone.sent[0][2].id, gone.sent[0][0].saved], ["two", null]);
  await close();
  // Its copy still goes up when it is sent.
  const slow = await removed(20);
  await slow.send();
  await slow.seconds(20);
  assert.equal(await slow.sent[0][3], null);
  await close();
  const other = await removed();
  await other.from("two mail@y.test");
  await other.seconds(10);
  assert.deepEqual([other.saves[1].account, other.saves[1].replaces], ["two", undefined]);
  await close();
  await (await removed()).discard();
  assert.equal(discarded.mock.callCount(), 0);
});

test("a reply sent from another account still names the mailbox of the mail it answers", async (t) => {
  accounts([account, two]);
  const asked = await parseMessage(new TextEncoder().encode("From: lena@x.test\r\nTo: ada@x.test\r\nSubject: Plan\r\n\r\nHallo\r\n"));
  const reply = replyDraft("reply", asked, { account: "one", folder: "INBOX", uid: 34, date: 0 } as never, account as never, ["ada@x.test"], (de) => de, "de");
  const { sent, from, send } = await writing(t, 0, 0, "", reply);
  await from("two ben@y.test");
  await send();
  assert.deepEqual([sent[0][2].id, sent[0][0].answered], ["two", { account: "one", folder: "INBOX", uid: 34 }]);
});

test("the large file taken out again: saved as any other mail", async (t) => {
  const { saves, type, seconds, detach } = await writing(t, 20 * MB);
  await type("eins");
  await seconds(5);
  await detach();
  await seconds(5);
  assert.deepEqual(saves.map((s) => s.files), [1, 0]);
});

test("an attachment is encoded once, and the mail is the same", async (t) => {
  const attachments = [file(200_000)];
  const message = { from: { name: "Ada", address: "ada@x.test" }, to: [], subject: "x", text: "Hallo", attachments, messageId: "<1@x.test>", date: new Date(0) };
  const encode = t.mock.method(globalThis, "btoa");
  const first = buildMessage(message);
  const calls = encode.mock.callCount();
  assert.ok(calls > 0);
  const second = buildMessage({ ...message, text: "Hallo Welt" });
  assert.equal(encode.mock.callCount(), calls);
  for (const { raw } of [first, second]) assert.deepEqual((await parseMessage(raw)).attachments[0].content, attachments[0].content);
});
