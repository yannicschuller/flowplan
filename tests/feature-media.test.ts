// The pictures of the building blocks (#837, modules/feature-modules/feature-media.ts,
// scripts/feature-media/): what is committed in public/features/, the list
// the cards read, the catalogue the website reads, and the budget.
//
// Test plan
//   1. Committed state: every block has a still and a loop in German and
//      English, light and dark (80 files); modules/feature-modules/feature-media.ts lists
//      exactly the blocks with all files; feature-catalog.json says so;
//      nothing else lies in public/features/; within the budget (loop
//      ≤ 300 KB, still ≤ 200 KB, all ≤ 12 MB) – checkFeatureMedia, the
//      same check as `pnpm run feature-media --check`.
//   2. Formats from the files' own headers: stills WebP 1280×800; loops
//      VP9 WebM 960×600, 4–6.5 s, no audio track.
//   3. The list is what the script writes: withMediaList() over the
//      committed file changes nothing; an empty list is written as {}.
//   4. The check catches each kind of problem, on a fixture folder: a
//      missing file, a stray file, a loop over its budget, a wrong size,
//      an audio track, the catalogue out of step.
//   5. Paths and languages: /features/<de|en>/<id>[-dark].<webp|webm>;
//      every other language shows the English pictures.
//   6. The header readers on hand-made bytes (EBML, RIFF), so a broken
//      reader cannot pass the committed files by accident.
import { test } from "node:test";
import { z } from "zod";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEATURE_BLOCKS } from "../modules/feature-modules/feature-blocks";
import {
  FEATURE_MEDIA,
  MEDIA_LOCALES,
  MEDIA_PENDING,
  STILL_MAX_BYTES,
  TOTAL_MAX_BYTES,
  VIDEO_MAX_BYTES,
  featureMediaFiles,
  featureStill,
  featureVideo,
  mediaLocaleOf,
} from "../modules/feature-modules/feature-media";
import { LOCALES } from "../modules/i18n/i18n";
import { checkFeatureMedia, completeBlocks, formatProblems, mediaFilesOnDisk, mediaListSource, webmInfo, webpSize, withMediaList } from "../scripts/feature-media/check";

const root = process.cwd();

test("committed media: every block, both languages, light and dark, listed, catalogued, within budget", () => {
  const report = checkFeatureMedia(root);
  assert.deepEqual(report.problems, []);
  // Blocks whose interface is still being built have no pictures yet.
  const made = FEATURE_BLOCKS.filter((b) => !MEDIA_PENDING.includes(b.id));
  assert.equal(report.blocks.length, made.length);
  assert.equal(report.files.length, made.length * MEDIA_LOCALES.length * 2 * 2);
  assert.deepEqual(Object.keys(FEATURE_MEDIA).sort(), made.map((b) => b.id).sort());
  assert.ok(report.total <= TOTAL_MAX_BYTES, `${report.total} bytes`);
  for (const f of report.files) assert.ok(f.bytes <= (f.path.endsWith(".webm") ? VIDEO_MAX_BYTES : STILL_MAX_BYTES), f.path);
  const catalog = JSON.parse(readFileSync(join(root, "feature-catalog.json"), "utf8"));
  for (const b of catalog.blocks) {
    assert.equal(b.media.made, !MEDIA_PENDING.includes(b.id), b.id);
    if (!b.media.made) continue;
    for (const locale of MEDIA_LOCALES)
      for (const path of z.array(z.string()).parse(Object.values(b.media.files[locale]))) assert.ok(report.files.some((f) => f.path === path), path);
  }
});

test("formats from the files' headers: WebP 1280×800, VP9 WebM 960×600 of 4–6.5 s without audio", () => {
  for (const path of mediaFilesOnDisk(root)) {
    const bytes = readFileSync(join(root, "public", path));
    assert.deepEqual(formatProblems(path, bytes), [], path);
    if (path.endsWith(".webm")) {
      const info = webmInfo(bytes)!;
      assert.equal(info.video, "V_VP9", path);
      assert.equal(info.audio, null, path);
    } else assert.deepEqual(webpSize(bytes), { width: 1280, height: 800 }, path);
  }
});

test("the generated list is what the script writes", () => {
  const source = readFileSync(join(root, "modules/feature-modules/feature-media.ts"), "utf8");
  assert.equal(withMediaList(source, completeBlocks(root)), source);
  assert.match(mediaListSource([]), /= \{\};\n$/);
  assert.match(mediaListSource(["flashcards"]), /^ {2}flashcards: \{ still: true, video: true \},$/m);
  // The order is the catalogue's, whatever order the list came in.
  assert.ok(mediaListSource(["ai", "documents"]).indexOf("documents") < mediaListSource(["ai", "documents"]).indexOf("ai"));
});

test("the check names every kind of problem (fixture folder)", () => {
  const dir = mkdtempSync(join(tmpdir(), "feature-media-test-"));
  try {
    cpSync(join(root, "public/features"), join(dir, "public/features"), { recursive: true });
    writeFileSync(join(dir, "feature-catalog.json"), readFileSync(join(root, "feature-catalog.json")));
    assert.deepEqual(checkFeatureMedia(dir).problems, []);
    // A missing loop: the block is listed but incomplete.
    rmSync(join(dir, "public", featureVideo("flashcards", "de", "dark")));
    // A stray file.
    writeFileSync(join(dir, "public/features/en/old.webp"), readFileSync(join(root, "public", featureStill("ai"))));
    // A loop over its budget (the real loop with padding after it).
    const big = Buffer.concat([readFileSync(join(root, "public", featureVideo("journal"))), Buffer.alloc(VIDEO_MAX_BYTES)]);
    writeFileSync(join(dir, "public", featureVideo("journal")), big);
    // A still of the wrong size (a loop's bytes under a still's name).
    writeFileSync(join(dir, "public", featureStill("tasks", "de")), readFileSync(join(root, "public", featureVideo("tasks"))));
    // The catalogue says a block has no pictures.
    const catalog = JSON.parse(readFileSync(join(dir, "feature-catalog.json"), "utf8"));
    catalog.blocks.find((b: { id: string }) => b.id === "pdf").media.made = false;
    writeFileSync(join(dir, "feature-catalog.json"), JSON.stringify(catalog));
    const problems = checkFeatureMedia(dir).problems.join("\n");
    assert.match(problems, /flashcards: listed in modules\/feature-modules\/feature-media\.ts, but files are missing: \/features\/de\/flashcards-dark\.webm/);
    assert.match(problems, /flashcards: no media/);
    assert.match(problems, /\/features\/en\/old\.webp: not a file of any block/);
    assert.match(problems, /\/features\/en\/journal\.webm: \d+ KB – over the 300 KB of a loop/);
    assert.match(problems, /\/features\/de\/tasks\.webp: not a WebP image/);
    assert.match(problems, /feature-catalog\.json: pdf made=false/);
    // Without requireAll a block without files is fine, the others' problems stay.
    assert.doesNotMatch(checkFeatureMedia(dir, { requireAll: false }).problems.join("\n"), /no media/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the budget over all files", () => {
  const dir = mkdtempSync(join(tmpdir(), "feature-media-test-"));
  try {
    mkdirSync(join(dir, "public/features/en"), { recursive: true });
    writeFileSync(join(dir, "feature-catalog.json"), readFileSync(join(root, "feature-catalog.json")));
    // 50 strays of 260 KB: 12.7 MB.
    for (let i = 0; i < 50; i++) writeFileSync(join(dir, `public/features/en/x${i}.webm`), Buffer.alloc(260 * 1024, 1));
    assert.match(checkFeatureMedia(dir, { requireAll: false }).problems.join("\n"), /all media together 12\.\d\d MB – over the budget of 12\.00 MB/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("paths and languages: German and English pictures, the others show the English ones", () => {
  assert.equal(featureStill("journal"), "/features/en/journal.webp");
  assert.equal(featureStill("journal", "de", "dark"), "/features/de/journal-dark.webp");
  assert.equal(featureVideo("journal", "en", "dark"), "/features/en/journal-dark.webm");
  assert.equal(featureMediaFiles("ai").length, 8);
  assert.equal(new Set(FEATURE_BLOCKS.flatMap((b) => featureMediaFiles(b.id))).size, FEATURE_BLOCKS.length * 8);
  for (const locale of LOCALES) assert.equal(mediaLocaleOf(locale), locale === "de" ? "de" : "en", locale);
  assert.equal(mediaLocaleOf("xx"), "en");
});

// ---- the header readers on hand-made bytes
const ebml = (id: number[], body: Buffer) => {
  // Sizes as 8-byte VINTs (0x01 marker), as muxers often write them.
  const size = Buffer.alloc(8);
  size[0] = 0x01;
  size.writeUIntBE(body.length, 2, 6);
  return Buffer.concat([Buffer.from(id), size, body]);
};
const uintEl = (id: number[], value: number) => ebml(id, Buffer.from([value >> 8, value & 0xff]));
function webm({ codec, audio, seconds }: { codec: string; audio?: string; seconds: number }) {
  const duration = Buffer.alloc(8);
  duration.writeDoubleBE(seconds * 1000);
  const info = ebml([0x15, 0x49, 0xa9, 0x66], Buffer.concat([ebml([0x2a, 0xd7, 0xb1], Buffer.from([0x0f, 0x42, 0x40])), ebml([0x44, 0x89], duration)]));
  const videoTrack = ebml(
    [0xae],
    Buffer.concat([uintEl([0x83], 1), ebml([0x86], Buffer.from(codec)), ebml([0xe0], Buffer.concat([uintEl([0xb0], 960), uintEl([0xba], 600)]))]),
  );
  const audioTrack = audio ? ebml([0xae], Buffer.concat([uintEl([0x83], 2), ebml([0x86], Buffer.from(audio))])) : Buffer.alloc(0);
  const tracks = ebml([0x16, 0x54, 0xae, 0x6b], Buffer.concat([videoTrack, audioTrack]));
  const cluster = ebml([0x1f, 0x43, 0xb6, 0x75], Buffer.alloc(16));
  return Buffer.concat([ebml([0x1a, 0x45, 0xdf, 0xa3], Buffer.from("webm")), ebml([0x18, 0x53, 0x80, 0x67], Buffer.concat([info, tracks, cluster]))]);
}

test("WebM reader: codec, audio, size and duration from EBML", () => {
  assert.deepEqual(webmInfo(webm({ codec: "V_VP9", seconds: 5.2 })), { video: "V_VP9", audio: null, width: 960, height: 600, seconds: 5.2 });
  assert.deepEqual(formatProblems("/features/en/x.webm", webm({ codec: "V_VP9", seconds: 5.2 })), []);
  const bad = formatProblems("/features/en/x.webm", webm({ codec: "V_VP8", audio: "A_OPUS", seconds: 9 })).join("\n");
  assert.match(bad, /video V_VP8, not VP9 or AV1/);
  assert.match(bad, /has an audio track \(A_OPUS\)/);
  assert.match(bad, /9\.00 s, not 4–6\.5 s/);
  assert.equal(webmInfo(Buffer.from("not a video")), null);
});

test("WebP reader: lossy, lossless and extended headers", () => {
  const riff = (chunk: string, body: Buffer) => Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.from(chunk), Buffer.alloc(4), body]);
  const lossy = Buffer.alloc(14);
  lossy.writeUInt16LE(1280, 6);
  lossy.writeUInt16LE(800, 8);
  assert.deepEqual(webpSize(riff("VP8 ", lossy)), { width: 1280, height: 800 });
  const lossless = Buffer.alloc(14);
  lossless[0] = 0x2f;
  lossless.writeUInt32LE((1280 - 1) | ((800 - 1) << 14), 1);
  assert.deepEqual(webpSize(riff("VP8L", lossless)), { width: 1280, height: 800 });
  const extended = Buffer.alloc(14);
  extended.writeUIntLE(640 - 1, 4, 3);
  extended.writeUIntLE(400 - 1, 7, 3);
  assert.deepEqual(webpSize(riff("VP8X", extended)), { width: 640, height: 400 });
  assert.match(formatProblems("/features/en/x.webp", riff("VP8X", extended)).join(""), /640×400, not 1280×800/);
  assert.equal(webpSize(Buffer.from("GIF89a…")), null);
});
