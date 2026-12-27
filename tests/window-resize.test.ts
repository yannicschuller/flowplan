// The on-screen keyboard changes only the window's height; a menu that
// closes on "resize" must not take that for a turned device
// (components/window-resize.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { onWindowResize } from "../components/window-resize";

const root = join(import.meta.dirname, "..");
const files = (dir: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));

test("another height places again, another width closes", () => {
  const target = new EventTarget() as EventTarget & { innerWidth: number; innerHeight: number };
  target.innerWidth = 820;
  target.innerHeight = 1180;
  const before = (globalThis as any).window;
  (globalThis as any).window = target;
  try {
    const seen: string[] = [];
    const stop = onWindowResize({ close: () => seen.push("close"), place: () => seen.push("place") });
    target.innerHeight = 780; // the keyboard
    target.dispatchEvent(new Event("resize"));
    assert.deepEqual(seen, ["place"]);
    target.innerWidth = 1180; // turned
    target.dispatchEvent(new Event("resize"));
    assert.deepEqual(seen, ["place", "close"]);
    stop();
    target.dispatchEvent(new Event("resize"));
    assert.equal(seen.length, 2);
  } finally {
    (globalThis as any).window = before;
  }
});

test("no other place closes on a window's resize", () => {
  const found: string[] = [];
  for (const name of [...files("components"), ...files("lib")]) {
    if (name === "components/window-resize.ts") continue;
    const text = readFileSync(join(root, name), "utf8");
    for (const m of text.matchAll(/addEventListener\("resize",\s*([^,)]+)/g)) {
      const handler = m[1].trim();
      // The handler itself, or a small function around it.
      const body = /^\w+$/.test(handler) ? (text.match(new RegExp(`const ${handler} = \\([^)]*\\)[^=]*=>([^;]*);`))?.[1] ?? "") : handler;
      if (/^(close|shut|hide|dismiss|onClose|finish|cancel)\w*$/i.test(handler) || /\b(close|shut|hide|dismiss|onClose|finish)(\.current)?\(/.test(body))
        found.push(`${name}:${text.slice(0, m.index).split("\n").length} ${handler}`);
    }
  }
  assert.deepEqual(found, [], "use onWindowResize (components/window-resize.ts)");
});
