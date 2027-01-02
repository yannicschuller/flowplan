// The level meter of a running recording (components/meeting-levels.tsx):
// its bars move ten times a second without drawing anything again, and the
// block handles measure nothing for it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { act, mount } from "./helpers/react-page";

const { createElement, Profiler } = await import("react");
const { MeetingLevels } = await import("../components/meeting-levels");
const { onlyLevelsMoved } = await import("../lib/meeting-ui");

test("the bars follow the levels; only a new source or warning draws them anew", async () => {
  const listeners = new Set<(levels: Record<string, number>) => void>();
  const recorder = { tracks: ["me", "others"], subscribeLevels: (listener: (levels: Record<string, number>) => void) => (listeners.add(listener), () => listeners.delete(listener)) };
  const level = (levels: Record<string, number>) => act(async () => listeners.forEach((listener) => listener(levels)));
  let drawn = 0;
  const page = mount();
  const draw = (props: object = {}) => page.draw(createElement(Profiler, { id: "levels", onRender: () => void drawn++ }, createElement(MeetingLevels, { recorder, shown: true, quiet: null, name: (track: string) => track, ...props } as never)));
  await draw();
  assert.equal(page.host.textContent, "", "no meter before the first level");
  await level({ me: 0.5, others: 0 });
  const meters = () => [...page.host.querySelectorAll('[role="meter"]')].map((m) => [m.getAttribute("aria-label"), m.getAttribute("aria-valuenow"), (m.firstElementChild as HTMLElement).style.transform]);
  assert.deepEqual(meters(), [
    ["Pegel me", "50", "scaleX(0.5)"],
    ["Pegel others", "0", "scaleX(0.02)"],
  ]);
  const before = drawn;
  for (let i = 0; i < 20; i++) await level({ me: i / 20, others: 0.3 });
  assert.equal(drawn, before, "moved without drawing");
  assert.deepEqual(meters(), [
    ["Pegel me", "95", "scaleX(0.95)"],
    ["Pegel others", "30", "scaleX(0.3)"],
  ]);
  // A warning draws the meter, the bars stay where they are; a pause hides them.
  await draw({ quiet: "others" });
  assert.equal(page.host.querySelector(".meeting-level.silent .meeting-level-label")!.textContent, "others");
  assert.equal(meters()[0][1], "95");
  await draw({ shown: false });
  assert.equal(page.host.textContent, "");
  await draw();
  assert.equal(meters()[0][1], "95");
  await page.end();
  assert.equal(listeners.size, 0);
});

test("the block handles measure nothing for a level, but for any other change beside it", () => {
  const host = document.createElement("div");
  host.innerHTML = '<span class="meeting-levels"><span class="meeting-level-bar"><span></span></span></span><p>Notes</p>';
  const bar = host.querySelector(".meeting-level-bar > span")!,
    notes = host.querySelector("p")!;
  assert.equal(onlyLevelsMoved([{ target: bar }, { target: bar.parentElement! }]), true);
  assert.equal(onlyLevelsMoved([{ target: bar }, { target: notes }]), false);
  assert.equal(onlyLevelsMoved([{ target: notes.firstChild! }]), false);
  const controls = readFileSync(new URL("../components/document-block-controls.tsx", import.meta.url), "utf8");
  assert.match(controls, /new MutationObserver\(\(changes\) => \{\s*if \(!onlyLevelsMoved\(changes\)\) refresh\(\);/);
  // The meeting block keeps no level of its own.
  assert.doesNotMatch(readFileSync(new URL("../components/meeting-block.tsx", import.meta.url), "utf8"), /setLevels/);
});
