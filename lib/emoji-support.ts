// Which emojis this device can draw (#786). The emoji data (emojibase)
// carries every emoji up to the newest Emoji version, while a device's emoji
// font only knows the versions of its system: iOS 18 stops at Emoji 16.0, so
// the Emoji 17.0 and 18.0 ones showed as empty boxes in the picker. Only
// emojis the device draws are offered (lib/emoji-data.ts); icons already
// chosen stay as they are.
//
// How: one emoji per Emoji version, newest first, is drawn on a small
// canvas; the first one the device draws gives the newest version it knows,
// and every entry of a newer version is left out. Entries without a version
// (the lone regional indicators 🇦–🇿, not emojis of their own) are checked
// one by one. When nothing draws (no canvas, a canvas that adds noise against
// fingerprinting, no emoji font at all) the device cannot tell, and every
// entry stays.

// Whether the device draws `emoji` as one colour glyph.
export type CanRender = (emoji: string) => boolean;

// One emoji per Emoji version, newest first: single code points where the
// version has one, a ZWJ sequence where it only has those (15.1, 13.1, 12.1).
export const VERSION_PROBES: readonly (readonly [number, string])[] = [
  [18, "🫫"],
  [17, "🫪"],
  [16, "🫩"],
  [15.1, "🐦‍🔥"],
  [15, "🫨"],
  [14, "🫠"],
  [13.1, "😶‍🌫️"],
  [13, "🥲"],
  [12.1, "🧑‍🦰"],
  [12, "🥱"],
  [11, "🥰"],
  [5, "🤩"],
  [4, "👩‍⚕️"],
  [3, "🤣"],
  [1, "😀"],
  [0.6, "😃"],
];

// The newest Emoji version the device draws; Infinity when it cannot tell.
export function maxEmojiVersion(canRender: CanRender, probes = VERSION_PROBES): number {
  for (const [version, emoji] of probes) if (canRender(emoji)) return version;
  return Infinity;
}

// The entries the device can draw, in their order.
export function drawableEntries<T extends { emoji: string; version: number }>(entries: T[], canRender: CanRender | null): T[] {
  if (!canRender) return entries;
  try {
    const max = maxEmojiVersion(canRender);
    if (max === Infinity) return entries;
    return entries.filter((e) => (e.version > 0 ? e.version <= max : canRender(e.emoji)));
  } catch {
    return entries;
  }
}

const SIZE = 20;
// Draws on a canvas: an emoji the font has is a colour glyph and looks the
// same whatever the fill colour, while a missing one (a box, a question
// mark, a letter) takes the fill colour. A sequence the system does not know
// is drawn as its parts side by side, wider than one emoji. Each answer is
// kept for the page's lifetime. null without a usable canvas.
export function canvasCanRender(): CanRender | null {
  if (typeof document === "undefined") return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE * 2;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    // The emoji fonts the app shows emojis in (app/globals.css, .page-emoji).
    ctx.font = `${SIZE - 4}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textBaseline = "top";
    const one = ctx.measureText("😀").width;
    const known = new Map<string, boolean>();
    const check = (emoji: string) => {
      if (one > 0 && ctx.measureText(emoji).width > one * 1.5) return false;
      ctx.clearRect(0, 0, SIZE, SIZE * 2);
      ctx.fillStyle = "#00f";
      ctx.fillText(emoji, 0, 0);
      ctx.fillStyle = "#f00";
      ctx.fillText(emoji, 0, SIZE);
      const top = ctx.getImageData(0, 0, SIZE, SIZE).data;
      const bottom = ctx.getImageData(0, SIZE, SIZE, SIZE).data;
      let painted = 0,
        differ = 0;
      for (let i = 0; i < top.length; i += 4) {
        if (!top[i + 3] && !bottom[i + 3]) continue;
        painted++;
        if (top[i] !== bottom[i] || top[i + 1] !== bottom[i + 1] || top[i + 2] !== bottom[i + 2] || top[i + 3] !== bottom[i + 3]) differ++;
      }
      return painted > 0 && differ * 2 < painted;
    };
    return (emoji) => {
      let answer = known.get(emoji);
      if (answer === undefined) known.set(emoji, (answer = check(emoji)));
      return answer;
    };
  } catch {
    return null;
  }
}

let device: CanRender | null | undefined;
// The device's check, made once per page load.
export const deviceCanRender = () => (device === undefined ? (device = canvasCanRender()) : device);
