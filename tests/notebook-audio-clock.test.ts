// A notebook that records or plays (components/notebook/notebook-audio.tsx):
// the time, the level and the slider move by themselves, the sheets are drawn
// again only when ink of the recording appears.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, until, win } from "./helpers/react-page";
import type { InkDoc } from "../lib/ink/model";

const rec = "11111111-1111-4111-8111-111111111111";
const recording = { id: rec, fileId: "f", name: "Lecture", mime: "audio/webm", size: 1, durationMs: 60_000, createdAt: 1, createdBy: "me", createdByName: "Me" };
const g = globalThis as Record<string, unknown>;
// The list, and for an upload that all of it is there.
g.fetch = async () => new Response(JSON.stringify({ recordings: [recording], canEdit: true, room: null, chunkBytes: 1, finished: true, recording }), { headers: { "content-type": "application/json" } });
// A microphone whose level the test sets.
let loud = 128;
class Recorder extends EventTarget {
  static isTypeSupported = () => true;
  state = "inactive";
  ondataavailable: ((event: { data: Blob | null }) => void) | null = null;
  onstop: (() => void) | null = null;
  start = () => void (this.state = "recording");
  pause = () => void (this.state = "paused");
  resume = () => void (this.state = "recording");
  requestData() {}
  stop() {
    this.state = "inactive";
    this.onstop?.();
  }
}
g.MediaRecorder = Recorder;
const track = Object.assign(new EventTarget(), { stop() {} });
Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
Object.assign(win, {
  isSecureContext: true,
  AudioContext: class {
    createAnalyser = () => ({ fftSize: 0, getByteTimeDomainData: (data: Uint8Array) => data.fill(loud) });
    createMediaStreamSource = () => ({ connect() {} });
    close = async () => {};
  },
});

const { createElement: h, useRef } = await import("react");
const { useNotebookAudio } = await import("../components/notebook/notebook-audio");
const { InkLayer } = await import("../components/ink/ink-layer");
const { useInkEditor } = await import("../components/ink/use-ink-editor");
const { parseInk } = await import("../lib/ink/model");

const stroke = (id: string, t?: number) => ({ id, type: "pen", color: "#1f2937", width: 2, points: [10, 10, 0.5, 20, 20, 0.5], ...(t === undefined ? {} : { rec: { id: rec, t } }) });
const ink = parseInk({ format: "flowplan-ink", version: 1, unit: "pt", pages: { one: [stroke("a", 1_000), stroke("b", 5_000), stroke("c")], two: [stroke("d")] } }) as InkDoc;
let views = 0;
function Notebook() {
  views++;
  const scroller = useRef<HTMLDivElement | null>(null);
  const editor = useInkEditor(ink, { active: false });
  const audio = useNotebookAudio({ pageId: "p", userId: "me", editor, canEdit: true, scroller, onError: (message) => assert.fail(message) });
  return h("div", { ref: scroller }, audio.button, audio.bar, ...["one", "two"].map((page) => h(InkLayer, { key: page, page, size: { width: 100, height: 100 }, editor, playback: audio.playback })));
}
async function notebook(t: TestContext) {
  const page = mount();
  t.after(page.end);
  await page.draw(h(Notebook));
  const press = (name: RegExp) =>
    act(async () => [...page.host.querySelectorAll<HTMLButtonElement>("button")].find((b) => name.test(b.getAttribute("aria-label") || b.textContent || ""))!.click());
  await until(() => assert.ok(page.host.querySelector(".notebook-audio-button")));
  await press(/^Aufnahmen$/);
  return { host: page.host, press, time: () => page.host.querySelector(".notebook-audio-time")!.textContent };
}

test("recording: the level and the time move, the notebook is not drawn again", async (t) => {
  const { host, press, time } = await notebook(t);
  await press(/Aufnahme starten/);
  await until(() => assert.ok(host.querySelector(".is-recording .notebook-audio-meter")));
  const meter = () => Number(host.querySelector(".notebook-audio-meter")!.getAttribute("aria-valuenow"));
  assert.equal(meter(), 0);
  await pass(100);
  views = 0;
  loud = 158;
  await until(() => assert.equal(meter(), 70));
  assert.match(host.querySelector<HTMLElement>(".notebook-audio-meter > span")!.style.transform, /^scaleX\(0\.70/);
  loud = 128;
  await until(() => assert.equal(meter(), 0));
  await until(() => assert.notEqual(time(), "0:00"));
  assert.equal(views, 0);
  await press(/Beenden/);
  await until(() => assert.match(host.querySelector(".notebook-notice")!.textContent!, /ist gespeichert/));
  assert.equal(host.querySelector(".notebook-audio-meter"), null);
});

test("playing: what was written later appears in step, only there something is drawn", async (t) => {
  const { host, press, time } = await notebook(t);
  await press(/^Lecture/);
  const audio = host.querySelector("audio")!;
  const slider = () => host.querySelector<HTMLInputElement>(".notebook-audio-scrub")!;
  const dimmed = () => host.querySelectorAll(".ink-unspoken").length;
  assert.equal(time(), "0:00");
  assert.equal(dimmed(), 2);
  let at = 0;
  Object.defineProperty(audio, "currentTime", { configurable: true, get: () => at, set: (value: number) => (at = value) });
  await act(async () => void audio.dispatchEvent(new Event("play")));
  await pass();
  views = 0;
  let changes = 0;
  const watch = new MutationObserver((list) => (changes += list.length));
  for (const layer of host.querySelectorAll(".ink-layer")) watch.observe(layer, { subtree: true, childList: true, attributes: true });
  at = 0.8;
  await until(() => assert.equal(slider().value, "800"));
  assert.equal(changes, 0);
  at = 3.2;
  await until(() => assert.equal(time(), "0:03"));
  assert.equal(slider().getAttribute("aria-valuetext"), "0:03 / 1:00");
  assert.equal(dimmed(), 1);
  assert.equal(changes, 1);
  at = 6;
  await until(() => assert.equal(dimmed(), 0));
  watch.disconnect();
  assert.equal(views, 0);
  // Back by hand, and closed: everything is shown.
  await act(async () => void audio.dispatchEvent(new Event("pause")));
  at = 2;
  await act(async () => void audio.dispatchEvent(new Event("seeked")));
  assert.equal(time(), "0:02");
  assert.equal(dimmed(), 1);
  await press(/^Wiedergabe schließen$/);
  assert.equal(dimmed(), 0);
});
