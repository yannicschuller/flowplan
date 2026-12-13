// How the call screen arranges what it shows (calls package, B1): the
// speaker view (one large – who speaks, a pinned or spotlit tile, a shared
// screen – and everyone else as a strip of small tiles) or the gallery
// (an even grid). Pure: the call screen (modules/calls/ui/call-stage.tsx)
// and the unit tests (tests/calls-layout.test.ts) read the same.
//
// A tile is keyed by the person's id, a shared screen by "screen:<peer>"
// (the device that shares it). What takes the stage, first match wins:
//   1. what this person pinned for themselves (only for them);
//   2. what a moderator spotlit for everyone (modules/calls/store.ts
//      `spotlight`, guests see it too);
//   3. the shared screens – several at once, each large;
//   4. in the speaker view: who speaks now (the last one who spoke stays
//      until someone else does), else the first other person.
// The gallery without a pin, a spotlight or a screen has no stage: every
// person in an even grid.

import { z } from "zod";

export type CallLayout = "speaker" | "gallery";
export const CALL_LAYOUTS: readonly CallLayout[] = ["speaker", "gallery"];

export const SCREEN_KEY = "screen:";
export const screenKey = (peer: string) => `${SCREEN_KEY}${peer}`;
export const isScreenKey = (key: string) => key.startsWith(SCREEN_KEY);
export const screenPeer = (key: string) => (isScreenKey(key) ? key.slice(SCREEN_KEY.length) : null);
// What a spotlight or pin may name: a person's or device's id, or a screen.
export const TILE_KEY = /^(screen:)?[A-Za-z0-9_-]{1,64}$/;

export type LayoutInput = {
  layout: CallLayout;
  // The people shown, in the call's order (this room; a webinar's stage).
  people: readonly string[];
  // The devices sharing a screen now, in the order of the shares.
  screens: readonly string[];
  pinned?: string | null;
  spotlight?: string | null;
  // Who spoke last (null: nobody yet).
  speaking?: string | null;
  self: string;
};
export type LayoutResult = {
  // Large, one after the other (several screens: each large).
  stage: string[];
  // Small tiles beside or below the stage.
  strip: string[];
  // The gallery: an even grid (empty while something is on the stage).
  grid: string[];
  // Why the stage shows what it shows (null: no stage).
  reason: "pinned" | "spotlight" | "screens" | "speaker" | null;
};

export function chooseLayout(input: LayoutInput): LayoutResult {
  const people = [...input.people];
  const screens = input.screens.map(screenKey);
  const exists = (key: string | null | undefined): key is string => !!key && (isScreenKey(key) ? screens.includes(key) : people.includes(key));
  let stage: string[] = [];
  let reason: LayoutResult["reason"] = null;
  if (exists(input.pinned)) {
    stage = [input.pinned];
    reason = "pinned";
  } else if (exists(input.spotlight)) {
    stage = [input.spotlight];
    reason = "spotlight";
  } else if (screens.length) {
    stage = screens;
    reason = "screens";
  } else if (input.layout === "speaker" && people.length > 1) {
    const speaking = input.speaking && input.speaking !== input.self && people.includes(input.speaking) ? input.speaking : null;
    stage = [speaking ?? people.find((id) => id !== input.self) ?? people[0]];
    reason = "speaker";
  }
  if (!stage.length) return { stage: [], strip: [], grid: people, reason: null };
  const on = new Set(stage);
  // The screens not on the stage come first in the strip (a pinned person
  // leaves the shares visible), then the people.
  const strip = [...screens.filter((s) => !on.has(s)), ...people.filter((id) => !on.has(id))];
  return { stage, strip, grid: [], reason };
}

// The gallery's columns for `count` tiles in a box `width` × `height`
// (16:9 tiles): the number that makes the tiles largest.
export function galleryColumns(count: number, width: number, height: number, ratio = 16 / 9): number {
  if (count <= 1) return 1;
  if (!(width > 0) || !(height > 0)) return Math.ceil(Math.sqrt(count));
  let best = 1;
  let bestSize = 0;
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const tileWidth = Math.min(width / cols, (height / rows) * ratio);
    if (tileWidth > bestSize + 0.5) {
      bestSize = tileWidth;
      best = cols;
    }
  }
  return best;
}

// The person's choices of the view, kept on this device.
export type CallViewPrefs = { layout: CallLayout; autoPip: boolean };
export const DEFAULT_VIEW_PREFS: CallViewPrefs = {
  layout: "speaker",
  autoPip: true,
};
const storedPrefs = z.custom<{ layout?: unknown; autoPip?: unknown }>((value) => z.util.isObject(value) || Array.isArray(value));
export function parseViewPrefs(value: Parameters<typeof storedPrefs.safeParse>[0]): CallViewPrefs {
  const v = storedPrefs.safeParse(value).data ?? {};
  return {
    layout: v.layout === "gallery" ? "gallery" : "speaker",
    autoPip: v.autoPip !== false,
  };
}
