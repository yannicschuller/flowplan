// A voice note's clock (components/voice-recorder.tsx): the time that has
// passed, also when the browser slowed a background tab's timers down; the
// longest recording ends by it, and closing the dialog while the browser
// still asks for the microphone switches it off again.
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
Object.defineProperty(win, "isSecureContext", { value: true });
const NAMES = ["localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "SVGElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMRect"] as const;
Object.assign(globalThis, {
  window: win, EventTarget: win.EventTarget,
  document: win.document,
  location: win.location,
  ...Object.fromEntries(NAMES.map((name) => [name, win[name]])),
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  IS_REACT_ACT_ENVIRONMENT: true,
});
class Recorder {
  static now: Recorder | null = null;
  static isTypeSupported = () => true;
  state = "inactive";
  ondataavailable?: (e: { data: Blob }) => void;
  onstop?: () => void;
  constructor() {
    Recorder.now = this;
  }
  start() {
    this.state = "recording";
  }
  piece() {
    this.ondataavailable?.({ data: new Blob(["x"]) });
  }
  stop() {
    this.state = "inactive";
    this.onstop?.();
  }
}
const microphones: { on: boolean }[] = [];
let allow: () => void = () => {};
Object.assign(globalThis, { MediaRecorder: Recorder });
Object.defineProperty(globalThis.navigator, "mediaDevices", {
  value: {
    getUserMedia: () =>
      new Promise((resolve) => {
        allow = () => {
          const mic = { on: true };
          microphones.push(mic);
          resolve({ getTracks: () => [{ stop: () => (mic.on = false) }], getAudioTracks: () => [] });
        };
      }),
  },
  configurable: true,
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { VoiceRecorder } = await import("../components/voice-recorder");

const wait = (ms = 20) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
// Also after a failure: its clock would keep the test running.
let close: () => Promise<void> = async () => {};
afterEach(() => close());
async function recorder(onInsert: (...args: unknown[]) => Promise<void> = async () => {}) {
  Recorder.now = null;
  microphones.length = 0;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (open: boolean) => act(async () => root.render(h(VoiceRecorder, { open, transcription: false, onClose: () => {}, onInsert })));
  close = () => act(async () => root.unmount());
  await show(true);
  return { show, press: (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click()) };
}
const clock = () => document.querySelector(".voice-time")?.textContent;

test("the clock shows the time that has passed, whatever the timers did, and it ends at the longest recording", async (t) => {
  const real = Date.now;
  let ahead = 0;
  t.mock.method(Date, "now", () => real() + ahead);
  let length = 0;
  const view = await recorder(async (_file, _text, _summary, _tasks, seconds) => void (length = seconds as number));
  await view.press(".voice-start");
  allow();
  await wait();
  assert.equal(clock(), "00:00");
  // Five minutes in the background without a single tick, then back.
  ahead = 5 * 60_000;
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  assert.equal(clock(), "05:00");
  // Still in the background at two hours: the recording's own pieces end it.
  ahead = 2 * 3_600_000;
  await act(async () => Recorder.now!.piece());
  assert.equal(Recorder.now!.state, "inactive");
  await wait();
  assert.deepEqual(microphones, [{ on: false }]);
  await view.press(".modal-actions .primary");
  assert.equal(length, 2 * 3600);
});

test("closed while the microphone is asked for: once allowed it is switched off and nothing records", async () => {
  const view = await recorder();
  await view.press(".voice-start");
  await view.show(false);
  allow();
  await wait();
  assert.deepEqual(microphones, [{ on: false }]);
  assert.equal(Recorder.now, null);
});
