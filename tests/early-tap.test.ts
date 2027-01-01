// A tap before the workspace answers (lib/early-tap.ts): the script in
// <head> keeps the last plain one on a button of the shell, the workspace
// carries it out once when it takes over, and nothing is kept after that.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { EARLY_TAP_BUTTONS, EARLY_TAP_SCRIPT, replayEarlyTap } from "../lib/early-tap";

const wait = () => new Promise((done) => setTimeout(done, 5));
class Button {
  attributes = new Map<string, string>();
  clicks = 0;
  presses: string[] = [];
  isConnected = true;
  inert = false;
  hidden = false;
  // `inShell`: one of the sidebar, the tab bar or the start page; else
  // another control (a link, a field).
  constructor(private inShell = true) {}
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  dispatchEvent(event: Event) {
    this.presses.push(event.type);
    return true;
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  closest(selector: string) {
    if (selector === EARLY_TAP_BUTTONS) return this.inShell ? this : null;
    if (selector.startsWith("a,button,")) return this;
    return (this.inert && selector.includes("[inert]")) || (this.hidden && selector.includes('[aria-hidden="true"]')) ? this : null;
  }
  click() {
    this.clicks++;
  }
}
// The window of a page the server drew, with its script run.
function drawn({ dialog = false } = {}) {
  let listener: ((e: unknown) => void) | null = null;
  const window = {
    addEventListener: (type: string, f: (e: unknown) => void, capture: boolean) => {
      assert.deepEqual([type, capture], ["click", true]);
      listener = f;
    },
    removeEventListener: () => (listener = null),
  };
  runInNewContext(EARLY_TAP_SCRIPT, { window, setTimeout });
  const globals = globalThis as { window?: unknown; document?: unknown };
  globals.window = window;
  globals.document = { querySelector: () => (dialog ? {} : null) };
  return {
    tap: (target: unknown, more: Record<string, unknown> = {}) => listener?.({ target, button: 0, ...more }),
    listens: () => !!listener,
  };
}

test("a menu's button gets the press it opens with, every other one only its click", async () => {
  (globalThis as { PointerEvent?: unknown }).PointerEvent ??= Event;
  const [menu, other] = [new Button(), new Button()];
  menu.setAttribute("aria-haspopup", "menu");
  for (const button of [menu, other]) {
    drawn().tap(button);
    await wait();
    replayEarlyTap();
    await wait();
    assert.equal(button.clicks, 1);
  }
  assert.deepEqual([menu.presses, other.presses], [["pointerdown"], []]);
});

test("the last tap before the workspace answers is carried out, once", async () => {
  const page = drawn();
  const [first, last] = [new Button(), new Button()];
  page.tap(first);
  await wait();
  assert.equal(first.attributes.get("data-pressing"), "row", "it looks pressed");
  page.tap(last);
  await wait();
  assert.equal(first.attributes.size, 0);
  assert.equal(last.attributes.size, 1);
  replayEarlyTap();
  assert.equal(last.attributes.size, 0);
  await wait();
  assert.deepEqual([first.clicks, last.clicks], [0, 1]);
  // From here on the workspace answers itself.
  page.tap(first);
  await wait();
  replayEarlyTap();
  await wait();
  assert.deepEqual([first.clicks, last.clicks], [0, 1]);
  assert.equal(page.listens(), false);
});

test("a tap the workspace answers itself, taking over in the middle of it, is not repeated", async () => {
  const page = drawn();
  const button = new Button();
  page.tap(button);
  replayEarlyTap();
  await wait();
  assert.equal(button.clicks, 0);
  assert.equal(button.attributes.size, 0);
});

test("what is tapped after it counts, whoever answers it", async () => {
  // Another control: a link the browser follows itself, a field to write in.
  for (const [target, more] of [[new Button(false), {}], [new Button(), { ctrlKey: true }]] as const) {
    const page = drawn();
    const button = new Button();
    page.tap(button);
    await wait();
    page.tap(target, more);
    assert.equal(button.attributes.size, 0);
    replayEarlyTap();
    await wait();
    assert.deepEqual([button.clicks, target.clicks], [0, 0]);
  }
  // The workspace takes over in the middle of the later tap and answers it.
  const page = drawn();
  const [first, last] = [new Button(), new Button()];
  page.tap(first);
  await wait();
  page.tap(last);
  replayEarlyTap();
  await wait();
  assert.deepEqual([first.clicks, last.clicks, first.attributes.size, last.attributes.size], [0, 0, 0, 0]);
  // Two taps before the first one is kept.
  const quick = drawn();
  const button = new Button();
  quick.tap(button);
  quick.tap(new Button(false));
  await wait();
  replayEarlyTap();
  await wait();
  assert.equal(button.clicks, 0);
  // A tap beside the controls says nothing.
  const beside = drawn();
  beside.tap(button);
  await wait();
  beside.tap({ closest: () => null });
  replayEarlyTap();
  await wait();
  assert.equal(button.clicks, 1);
});

test("only a plain tap on a button of the shell is kept", async () => {
  const page = drawn();
  const button = new Button();
  page.tap(new Button(false));
  page.tap(null);
  page.tap({});
  for (const more of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) page.tap(button, more);
  await wait();
  assert.equal(button.attributes.size, 0);
  replayEarlyTap();
  await wait();
  assert.equal(button.clicks, 0);
});

test("not carried out when the button is gone or something lies over it", async () => {
  for (const [dialog, change] of [
    [false, { isConnected: false }],
    [false, { inert: true }],
    // A dialog hides what lies under it from screen readers.
    [false, { hidden: true }],
    [true, {}],
  ] as const) {
    const page = drawn({ dialog });
    const button = new Button();
    page.tap(button);
    await wait();
    Object.assign(button, change);
    replayEarlyTap();
    await wait();
    assert.equal(button.clicks, 0);
  }
  // A page without the script (an older stored copy): nothing happens.
  (globalThis as { window?: unknown }).window = {};
  assert.doesNotThrow(replayEarlyTap);
  assert.doesNotThrow(() => runInNewContext(EARLY_TAP_SCRIPT, {}));
});

test("the script is in <head> and the shell's parts have the names it looks for", () => {
  assert.match(readFileSync("app/layout.tsx", "utf8"), /<script nonce=\{nonce\} dangerouslySetInnerHTML=\{\{ __html: EARLY_TAP_SCRIPT \}\} \/>/);
  const app = readFileSync("components/workspace-app.tsx", "utf8");
  assert.match(app, /<aside\s+className="sidebar"/);
  assert.match(app, /useEffect\(replayEarlyTap, \[\]\)/);
  assert.match(readFileSync("components/mobile-tab-bar.tsx", "utf8"), /<nav\s+className="mobile-tab-bar"/);
  assert.match(readFileSync("components/home/home.tsx", "utf8"), /className=\{`home-screen /);
});
