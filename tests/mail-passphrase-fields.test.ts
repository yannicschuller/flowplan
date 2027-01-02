// The mail passphrase's forms (components/mail/vault-screens.tsx,
// mail-settings.tsx, serial-mail-dialog.tsx): the field that is wrong is
// marked, described by the message and takes the caret; a connection that
// fails is no field's fault.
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
const NAMES = ["localStorage", "sessionStorage", "EventTarget", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement", "SVGElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMRect"] as const;
Object.assign(globalThis, {
  window: win,
  document: win.document,
  location: win.location,
  ...Object.fromEntries(NAMES.map((name) => [name, win[name]])),
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MailSetup, MailUnlock } = await import("../components/mail/vault-screens");
const { MailSettingsDialog } = await import("../components/mail/mail-settings");
const { MailCtx } = await import("../components/mail/use-mail");
const { mailRuntime } = await import("../components/mail/runtime");
const { DecryptError } = await import("../lib/mail-vault");

const boot = { relay: "/x", ai: false, oauth: {}, connections: 4, dailyMb: 0 };
const runtime = mailRuntime(boot as never, "me");
globalThis.fetch = (async () => Response.json({})) as typeof fetch;
const offline = async () => {
  throw new TypeError("Failed to fetch");
};
const wrongKey = async () => {
  throw new DecryptError();
};

let close = async () => {};
afterEach(() => close());
async function shown(view: import("react").ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const ctx = { boot, userId: "me", phone: false, dark: false, members: [], spaces: [], databases: [], notifyError() {}, navigate() {} };
  await act(async () => root.render(h(MailCtx.Provider, { value: ctx as never }, view)));
  close = async () => {
    close = async () => {};
    await act(async () => root.unmount());
    host.remove();
  };
  const field = (label: string) => [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))!.querySelector("input")!;
  const press = (name: string) => act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(name))!.click());
  return {
    press,
    async send(values: Record<string, string>) {
      for (const [label, value] of Object.entries(values))
        await act(async () => {
          Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(field(label), value);
          field(label).dispatchEvent(new Event("input", { bubbles: true }));
        });
      (document.activeElement as HTMLElement | null)?.blur();
      const form = field(Object.keys(values)[0]).closest("form")!;
      await act(async () => void form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    },
    // What is marked, with the message that describes it, and whether the caret is there.
    marked: () =>
      [...document.querySelectorAll("input[aria-invalid]")].map((el) => [
        el.closest("label")!.firstChild!.textContent,
        document.getElementById(el.getAttribute("aria-describedby")!)?.textContent,
        el === document.activeElement,
      ]),
    message: () => document.querySelector(".form-error")?.textContent ?? null,
  };
}
const DIFFER = "Die Passphrasen stimmen nicht überein.";
const WRONG = "Passphrase oder Schlüssel stimmt nicht.";

test("setting up: the repeated passphrase that differs is marked, and no more once it is right", async () => {
  Object.assign(runtime, { prepareVault: offline });
  const { send, marked, message } = await shown(h(MailSetup));
  await send({ "Mail-Passphrase": "ein langer Satz", "Passphrase wiederholen": "ein langer Saz" });
  assert.deepEqual(marked(), [["Passphrase wiederholen", DIFFER, true]]);
  await send({ "Passphrase wiederholen": "ein langer Satz" });
  assert.deepEqual(marked(), []);
  assert.ok(message());
});

test("unlocking: a wrong passphrase or recovery key is marked, a lost connection is not", async () => {
  Object.assign(runtime, { unlock: wrongKey, recover: wrongKey });
  const { send, press, marked, message } = await shown(h(MailUnlock));
  await send({ "Mail-Passphrase": "falsch" });
  assert.deepEqual(marked(), [["Mail-Passphrase", WRONG, true]]);
  Object.assign(runtime, { unlock: offline });
  await send({ "Mail-Passphrase": "richtig" });
  assert.deepEqual(marked(), []);
  assert.ok(message() && message() !== WRONG);
  await press("Passphrase vergessen?");
  await send({ Wiederherstellungsschlüssel: "ABCD", "Neue Mail-Passphrase": "ein neuer Satz" });
  assert.deepEqual(marked(), [["Wiederherstellungsschlüssel", WRONG, true]]);
});

test("a new passphrase in the settings: as when setting up", async () => {
  Object.assign(runtime, { changePassphrase: offline });
  const { send, press, marked, message } = await shown(h(MailSettingsDialog, { onClose() {}, onPrefs() {} }));
  await press("Passphrase ändern");
  await send({ "Neue Mail-Passphrase": "kurz", "Passphrase wiederholen": "kurz" });
  assert.deepEqual(marked().map(([label]) => label), ["Neue Mail-Passphrase"]);
  await send({ "Neue Mail-Passphrase": "ein langer Satz" });
  assert.deepEqual(marked(), [["Passphrase wiederholen", DIFFER, true]]);
  await send({ "Passphrase wiederholen": "ein langer Satz" });
  assert.deepEqual(marked(), []);
  assert.ok(message() && message() !== DIFFER);
});
