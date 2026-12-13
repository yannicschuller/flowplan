// One phone breakpoint for every script (#680) and useMedia reading it on
// the first render (#686).
import { test } from "node:test";
import { getEventListeners } from "node:events";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PHONE_BELOW, PHONE_MEDIA, TABLET_UP_MEDIA, TOUCH_PHONE_MEDIA, isPhoneLayout, mediaMatches, mediaStore } from "../modules/ui/phone-media";
import { SIDE_SHEET_BELOW, SIDE_SHEET_MEDIA } from "../modules/ui/side-panel";
import { ASK_SHEET_BELOW } from "../modules/ai/ask-panel";
import { useMedia } from "../modules/ui/ui/use-media";

// A window whose matchMedia answers by width, with change listeners.
function fakeWindow(width: number) {
  const lists = new Map<string, MediaQueryList>();
  const matches = (query: string) => {
    const max = /max-width:\s*([\d.]+)px/.exec(query);
    const min = /min-width:\s*([\d.]+)px/.exec(query);
    return (!max || width <= Number(max[1])) && (!min || width >= Number(min[1]));
  };
  class QueryList extends EventTarget implements MediaQueryList {
    constructor(readonly media: string) { super(); }
    onchange = null;
    addListener() { throw new Error("Unexpected legacy listener"); }
    removeListener() { throw new Error("Unexpected legacy listener"); }
    get matches() { return matches(this.media); }
  }
  return {
    matchMedia(query: string): MediaQueryList {
      const existing = lists.get(query);
      if (existing) return existing;
      const list = new QueryList(query);
      lists.set(query, list);
      return list;
    },
    resize(next: number) {
      width = next;
      for (const events of lists.values()) events.dispatchEvent(new Event("change"));
    },
    listeners: () => [...lists.values()].reduce((n, set) => n + getEventListeners(set, "change").length, 0),
  };
}

test("the side panel, the Ask panel and the stylesheets share the phone breakpoint", () => {
  assert.equal(PHONE_MEDIA, "(max-width: 767.98px)");
  assert.equal(TABLET_UP_MEDIA, "(min-width: 768px)");
  assert.equal(TOUCH_PHONE_MEDIA, "(pointer: coarse) and (max-width: 767.98px)");
  assert.equal(SIDE_SHEET_MEDIA, PHONE_MEDIA);
  assert.equal(SIDE_SHEET_BELOW, PHONE_BELOW);
  assert.equal(ASK_SHEET_BELOW, PHONE_BELOW);
});

test("a fractional width just below 768 px is the phone layout, 768 px is not", () => {
  for (const width of [320, 767, 767.2, 767.5, 767.98]) {
    assert.equal(isPhoneLayout(fakeWindow(width)), true, `${width}`);
    assert.equal(mediaMatches(TABLET_UP_MEDIA, fakeWindow(width)), false, `${width}`);
  }
  assert.equal(isPhoneLayout(fakeWindow(768)), false);
  assert.equal(mediaMatches(TABLET_UP_MEDIA, fakeWindow(768)), true);
  // No window (server): no match.
  assert.equal(isPhoneLayout(undefined), false);
  assert.equal(mediaMatches(PHONE_MEDIA, {}), false);
});

test("the media store reads the current value and reports changes until unsubscribed", () => {
  const win = fakeWindow(390);
  const store = mediaStore(PHONE_MEDIA, win);
  assert.equal(store.snapshot(), true);
  let told = 0;
  const stop = store.subscribe(() => told++);
  win.resize(1024);
  assert.equal(told, 1);
  assert.equal(store.snapshot(), false);
  stop();
  assert.equal(win.listeners(), 0);
  win.resize(390);
  assert.equal(told, 1);
  // Without a window there is nothing to watch.
  const none = mediaStore(PHONE_MEDIA, undefined);
  assert.equal(none.snapshot(), false);
  none.subscribe(() => told++)();
});

test("useMedia renders false on the server (hydration starts from it)", () => {
  function Probe() {
    return createElement("span", null, useMedia(PHONE_MEDIA) ? "phone" : "wide");
  }
  assert.equal(renderToStaticMarkup(createElement(Probe)), "<span>wide</span>");
});

test("useMedia reads the value during render, not in an effect", () => {
  const source = readFileSync("modules/ui/ui/use-media.ts", "utf8");
  assert.match(source, /useSyncExternalStore\(/);
  assert.doesNotMatch(source, /useState\(false\)/);
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

test("scripts take the phone breakpoint from modules/ui/phone-media.ts", () => {
  const spelled: string[] = [];
  for (const file of files("modules")) {
    if (file === join("modules", "ui", "phone-media.ts")) continue;
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        if (/max-width:\s*767(\.98)?px|min-width:\s*768px|SHEET_BELOW\s*-\s*1\}px/.test(line)) spelled.push(`${file}:${i + 1}: ${line.trim()}`);
      });
  }
  assert.deepEqual(spelled, [], "use PHONE_MEDIA / TABLET_UP_MEDIA / TOUCH_PHONE_MEDIA from modules/ui/phone-media.ts");
});
