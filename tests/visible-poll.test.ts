import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { visiblePoll } from "../modules/app-shell/visible-poll";

// A hidden tab does not poll (#383); the skipped refresh follows when it is
// shown again, offline nothing is asked.
function fakeDocument() {
  class VisibilityTarget extends EventTarget {
    visibilityState: DocumentVisibilityState = "visible";
    readonly listeners = new Set<EventListenerOrEventListenerObject>();
    override addEventListener(type: string, fn: EventListenerOrEventListenerObject | null) {
      if (type === "visibilitychange" && fn) this.listeners.add(fn);
      super.addEventListener(type, fn);
    }
    override removeEventListener(type: string, fn: EventListenerOrEventListenerObject | null) {
      if (type === "visibilitychange" && fn) this.listeners.delete(fn);
      super.removeEventListener(type, fn);
    }
    set(state: DocumentVisibilityState) {
      this.visibilityState = state;
      this.dispatchEvent(new Event("visibilitychange"));
    }
  }
  return new VisibilityTarget();
}

test("polls while visible, pauses while hidden and catches up when shown", () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const doc = fakeDocument();
    let online = true,
      runs = 0;
    const stop = visiblePoll(() => runs++, 10_000, doc, () => online);
    mock.timers.tick(10_000);
    assert.equal(runs, 1);
    // Hidden: the ticks pass without a request.
    doc.set("hidden");
    mock.timers.tick(30_000);
    assert.equal(runs, 1);
    // Shown: one refresh right away for what was missed, then the ticks again.
    doc.set("visible");
    assert.equal(runs, 2);
    doc.set("hidden");
    doc.set("visible");
    assert.equal(runs, 2, "shown again without a missed tick: nothing extra");
    mock.timers.tick(10_000);
    assert.equal(runs, 3);
    // Offline: neither the tick nor the return asks; the next tick online does.
    online = false;
    doc.set("hidden");
    mock.timers.tick(10_000);
    doc.set("visible");
    mock.timers.tick(10_000);
    assert.equal(runs, 3);
    online = true;
    doc.set("hidden");
    doc.set("visible");
    assert.equal(runs, 4, "the missed tick is made up once online");
    mock.timers.tick(10_000);
    assert.equal(runs, 5);
    stop();
    assert.equal(doc.listeners.size, 0);
    mock.timers.tick(30_000);
    assert.equal(runs, 5);
  } finally {
    mock.timers.reset();
  }
});

test("the workspace refresh and the editor's check skip hidden tabs", () => {
  const app = readFileSync(new URL("../modules/app-shell/ui/workspace-app.tsx", import.meta.url), "utf8");
  // Every 10 s without the live signal, every 60 s with it (#383, modules/ui/ui/use-workspace-signals.ts).
  assert.match(app, /return visiblePoll\(\(\) => \{[\s\S]*?refresh\(\)[\s\S]*?\}, live \? LIVE_REFRESH_MS : POLL_REFRESH_MS\);/);
  const editor = readFileSync(new URL("../modules/screens/ui/editor.tsx", import.meta.url), "utf8");
  // Only the check: saves of a hidden tab still go out.
  const check = editor.slice(editor.indexOf("// A hidden tab does not check (#383)"));
  assert.ok(check.indexOf('if (document.visibilityState === "hidden") return;') < check.indexOf("apiIfChanged"));
  assert.match(editor, /document\.addEventListener\("visibilitychange", shown\)/);
});
