// Only emojis the device can draw are offered (#786, lib/emoji-support.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildEmojiEntries, loadEmojiEntries, searchEmojis } from "../lib/emoji-data";
import { drawableEntries, maxEmojiVersion, VERSION_PROBES, type CanRender } from "../lib/emoji-support";

// A device whose font knows the emojis up to `max` (as iOS 18: 16), and
// draws the lone regional indicators only if `letters`.
const device = (max: number, letters = false): CanRender => {
  const probe = new Map(VERSION_PROBES.map(([version, emoji]) => [emoji, version]));
  return (emoji) => {
    const version = probe.get(emoji);
    if (version !== undefined) return version <= max;
    if (/^\p{Regional_Indicator}$/u.test(emoji)) return letters;
    throw new Error(`asked for ${emoji}`);
  };
};

test("every probe is an emoji of its version in the data", async () => {
  const entries = await loadEmojiEntries("en");
  const byEmoji = new Map(entries.map((e) => [e.emoji, e]));
  for (const [version, emoji] of VERSION_PROBES) assert.equal(byEmoji.get(emoji)?.version, version, emoji);
  // Newest first, and the newest version in the data has a probe.
  const versions = VERSION_PROBES.map(([v]) => v);
  assert.deepEqual(versions, [...versions].sort((a, b) => b - a));
  assert.equal(versions[0], Math.max(...entries.map((e) => e.version)));
});

test("the newest version the device draws", () => {
  assert.equal(maxEmojiVersion(device(16)), 16);
  assert.equal(maxEmojiVersion(device(15.1)), 15.1);
  assert.equal(maxEmojiVersion(device(18)), 18);
  // Version 2 has no probe: such a device counts as knowing version 1.
  assert.equal(maxEmojiVersion(device(2)), 1);
  // Nothing draws: the device cannot tell.
  assert.equal(maxEmojiVersion(() => false), Infinity);
});

test("an iOS 18 device gets no Emoji 17 or 18 entries, in the order they were", async () => {
  const all = await loadEmojiEntries("de");
  const shown = drawableEntries(all, device(16));
  assert.ok(shown.every((e) => e.version > 0 && e.version <= 16));
  assert.ok(!shown.some((e) => e.emoji === "🫪" || e.emoji === "🫫"));
  assert.ok(shown.some((e) => e.emoji === "🫩"));
  // Skin tone variants carry their own version.
  assert.ok(!shown.some((e) => e.version === 17 && e.parent));
  assert.deepEqual(shown, all.filter((e) => shown.includes(e)));
  const missing = all.length - shown.length;
  assert.equal(missing, all.filter((e) => e.version > 16 || e.version === 0).length);
  // Search and categories work on what is left.
  assert.ok(searchEmojis(shown, "Rakete").some((e) => e.emoji === "🚀"));
  assert.ok(!searchEmojis(shown, "distorted").length);
});

test("entries without a version are checked one by one", async () => {
  const all = await loadEmojiEntries("en");
  const letters = all.filter((e) => e.version === 0);
  assert.equal(letters.length, 26);
  assert.equal(drawableEntries(all, device(16, true)).filter((e) => e.version === 0).length, 26);
  assert.equal(drawableEntries(all, device(16, false)).filter((e) => e.version === 0).length, 0);
});

test("a device that cannot tell keeps every entry", async () => {
  const all = await loadEmojiEntries("en");
  assert.equal(drawableEntries(all, null), all);
  assert.equal(drawableEntries(all, () => false), all);
  assert.equal(
    drawableEntries(all, () => {
      throw new Error("canvas blocked");
    }),
    all,
  );
  // Without a canvas (here: Node) loading leaves the list whole.
  assert.ok(all.some((e) => e.version === 18));
});

test("built entries carry the version of the variant or of its emoji", () => {
  const [parent, variant] = buildEmojiEntries(
    [{ label: "a", emoji: "🧑‍🩰", hexcode: "A", version: 17, order: 1, skins: [{ label: "b", emoji: "🧑🏻‍🩰", hexcode: "B", order: 2, tone: 1 }] }],
    [],
  );
  assert.equal(parent.version, 17);
  assert.equal(variant.version, 17);
  assert.equal(buildEmojiEntries([{ label: "x", emoji: "🇦", hexcode: "1F1E6" }], [])[0].version, 0);
});
