// The clip recorder closed while the browser still asks for the camera or
// the screen (components/clip-recorder.tsx): what is allowed after that is
// switched off at once, and nothing is recorded behind the closed dialog.
import { test } from "node:test";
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
Object.defineProperty(win.HTMLMediaElement.prototype, "srcObject", { value: null, writable: true });
const NAMES = ["localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "SVGElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMRect"] as const;
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  location: win.location,
  ...Object.fromEntries(NAMES.map((name) => [name, win[name]])),
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  IS_REACT_ACT_ENVIRONMENT: true,
});

// The browser's part: devices that are asked for, and granted by the test.
class Track extends EventTarget {
  readyState = "live";
  constructor(readonly kind: string) {
    super();
  }
  stop() {
    this.readyState = "ended";
  }
  getSettings = () => ({ width: 640, height: 360 });
}
class Stream {
  constructor(readonly tracks: Track[] = []) {}
  getTracks = () => this.tracks;
  getVideoTracks = () => this.tracks.filter((t) => t.kind === "video");
  getAudioTracks = () => this.tracks.filter((t) => t.kind === "audio");
}
const recorders: { state: string }[] = [];
class Recorder {
  static isTypeSupported = () => true;
  state = "inactive";
  mimeType = "video/webm";
  onstop?: () => void;
  constructor() {
    recorders.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.onstop?.();
  }
}
type Asked = { what: "screen" | "camera"; grant: () => Track[]; refuse: () => void };
const asked: Asked[] = [];
const ask = (what: Asked["what"]) => () =>
  new Promise((resolve, reject) =>
    asked.push({
      what,
      grant: () => {
        const tracks = [new Track("video"), new Track("audio")];
        resolve(new Stream(tracks));
        return tracks;
      },
      refuse: () => reject(new Error("NotAllowedError")),
    }),
  );
Object.assign(globalThis, { MediaStream: Stream, MediaRecorder: Recorder });
Object.defineProperty(globalThis.navigator, "mediaDevices", { value: { getUserMedia: ask("camera"), getDisplayMedia: ask("screen") }, configurable: true });

const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { ClipRecorder } = await import("../components/clip-recorder");

const wait = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
async function recorder() {
  asked.length = recorders.length = 0;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (open: boolean) => act(async () => root.render(h(ClipRecorder, { open, onClose: () => {}, onUse: () => {} })));
  const press = (name: string) =>
    act(async () => {
      const button = [...document.querySelectorAll("button")].find((b) => b.textContent!.trim() === name);
      assert.ok(button, `button ${name}`);
      button.click();
    });
  await show(true);
  return { show, press, root, close: () => act(async () => root.unmount()) };
}
const ended = (tracks: Track[]) => tracks.map((t) => t.readyState);

test("closed while the camera is asked for: once allowed it is switched off and nothing records", async () => {
  const view = await recorder();
  await view.press("Aufnahme starten");
  assert.deepEqual(asked.map((a) => a.what), ["camera"]);
  // The chat and the page take the recorder away with its dialog.
  await view.close();
  const tracks = asked[0].grant();
  await wait();
  assert.deepEqual(ended(tracks), ["ended", "ended"]);
  assert.equal(recorders.length, 0);
});

test("closed between the screen and the microphone: both are switched off", async () => {
  const view = await recorder();
  await view.press("Bildschirm");
  await view.press("Aufnahme starten");
  const screen = asked[0].grant();
  await wait();
  assert.deepEqual(asked.map((a) => a.what), ["screen", "camera"]);
  await view.show(false);
  assert.deepEqual(ended(screen), ["ended", "ended"]);
  const microphone = asked[1].grant();
  await wait();
  assert.deepEqual(ended(microphone), ["ended", "ended"]);
  // A refused microphone alone would still record the screen: not once closed.
  assert.equal(recorders.length, 0);
  await view.close();
});

test("an attempt left behind neither stops nor reports into the next one", async () => {
  const view = await recorder();
  await view.press("Aufnahme starten");
  await view.show(false);
  await view.show(true);
  await view.press("Aufnahme starten");
  const tracks = asked[1].grant();
  await wait();
  assert.deepEqual(recorders.map((r) => r.state), ["recording"]);
  asked[0].refuse();
  await wait();
  assert.equal(document.querySelector("[role=alert]"), null);
  assert.deepEqual(ended(tracks), ["live", "live"]);
  assert.deepEqual(recorders.map((r) => r.state), ["recording"]);
  // Closing ends the recording that runs.
  await view.show(false);
  assert.deepEqual(ended(tracks), ["ended", "ended"]);
  await view.close();
});
