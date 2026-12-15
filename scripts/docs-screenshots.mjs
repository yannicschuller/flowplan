// Screenshots of the app for the documentation, taken from the UI gallery
// (flowplan-docs#914).
//
// The nightly UI gallery (https://gallery.flowplan.org, built by
// scripts/gallery) renders every screen with example content, desktop and
// phone, light and dark. docs/content/screenshots.json says which scene goes
// where; this script fetches the gallery's manifest and the scenes' images,
// crops them, scales them to at most 1360 px wide and writes WebP under
// ~60 KB to docs/public/screenshots/<scene>-<variant>-{light,dark}.webp. A
// page shows one with {{screenshot:<scene>-<variant>}} (lib/screenshots.ts
// in flowplan-docs).
//
//   npm run docs:screenshots                 all entries
//   npm run docs:screenshots -- --only tasks entries whose scene contains "tasks"
//   npm run docs:screenshots -- --force      write even when nothing visibly changed
//
// A scene the gallery does not have (yet), or one that failed there, is
// skipped with a warning and its old images stay. An image is only replaced
// when it changed visibly – not for WebP noise or a moved clock – so a run
// on a quiet night changes nothing. An entry marked "pending" (its scene is new in the
// gallery) loses the mark once both its images exist. GALLERY_URL points to
// another gallery, e.g. a local run (`file:///path/to/flowplan/gallery-out/`).
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const MAP = join(root, "docs/content/screenshots.json");
const OUT = join(root, "docs/public/screenshots");
const base = (process.env.GALLERY_URL || "https://gallery.flowplan.org/").replace(/\/?$/, "/");
const args = process.argv.slice(2);
const force = args.includes("--force");
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : "";

const map = JSON.parse(readFileSync(MAP, "utf8"));
const { maxWidth, maxBytes } = map;

async function fetchBuffer(name) {
  const url = new URL(name, base);
  if (url.protocol === "file:") return readFileSync(url);
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

// Crop, scale (never up) and encode, lowering the quality – and, as a last
// resort, the width – until the file fits the budget.
async function encode(source, crop, width) {
  let w = width;
  for (;;) {
    for (const quality of [82, 76, 70, 64, 58, 52, 46, 40]) {
      let img = sharp(source);
      if (crop) img = img.extract({ left: crop.x, top: crop.y, width: crop.width, height: crop.height });
      const out = await img
        .resize({ width: w, withoutEnlargement: true })
        .webp({ quality, effort: 6, smartSubsample: true })
        .toBuffer();
      if (out.length <= maxBytes) return { out, quality, width: (await sharp(out).metadata()).width };
    }
    w = Math.round(w * 0.9);
  }
}

// Whether two images differ visibly: compared as small grey pictures, more
// than 0.3 % of the pixels must differ clearly. Other sizes always differ.
async function differs(a, b) {
  const [ma, mb] = await Promise.all([sharp(a).metadata(), sharp(b).metadata()]);
  if (ma.width !== mb.width || ma.height !== mb.height) return true;
  const small = (x) => sharp(x).resize({ width: 400 }).greyscale().raw().toBuffer();
  const [pa, pb] = await Promise.all([small(a), small(b)]);
  let changed = 0;
  for (let i = 0; i < pa.length; i++) if (Math.abs(pa[i] - pb[i]) > 24) changed++;
  return changed / pa.length > 0.003;
}

const manifest = JSON.parse((await fetchBuffer("manifest.json")).toString("utf8"));
console.log(`screenshots: gallery ${base} – ${manifest.commitShort ?? "?"}, ${manifest.generated ?? "?"}`);
mkdirSync(OUT, { recursive: true });

let written = 0;
let skipped = 0;
let mapChanged = false;
for (const entry of map.shots) {
  const id = `${entry.scene}-${entry.variant}`;
  if (only && !id.includes(only)) continue;
  for (const theme of ["light", "dark"]) {
    const file = join(OUT, `${id}-${theme}.webp`);
    const shot = manifest.shots.find((s) => s.scene === entry.scene && s.variant === `${entry.variant}-${theme}`);
    if (!shot || shot.error) {
      console.warn(`::warning::screenshots: ${id}-${theme}: ${shot ? `failed in the gallery (${String(shot.error).slice(0, 120)})` : "not in the gallery"} – skipped`);
      skipped++;
      continue;
    }
    const crop = entry.crop;
    if (crop && (crop.x + crop.width > shot.width || crop.y + crop.height > shot.height)) {
      console.warn(`::warning::screenshots: ${id}: the crop does not fit the ${shot.width}×${shot.height} screenshot – skipped`);
      skipped++;
      continue;
    }
    const { out, quality, width } = await encode(await fetchBuffer(shot.file), crop, entry.width ?? maxWidth);
    const old = existsSync(file) ? readFileSync(file) : undefined;
    if (old && !force && !(await differs(old, out))) {
      console.log(`  ${id}-${theme}: unchanged`);
      continue;
    }
    writeFileSync(file, out);
    written++;
    console.log(`  ${id}-${theme}: ${width} px, q${quality}, ${(out.length / 1024).toFixed(1)} KB`);
  }
  if (entry.pending && existsSync(join(OUT, `${id}-light.webp`)) && existsSync(join(OUT, `${id}-dark.webp`))) {
    delete entry.pending;
    mapChanged = true;
  }
}
if (mapChanged) writeFileSync(MAP, JSON.stringify(map, null, 2) + "\n");
console.log(`screenshots: ${written} written, ${skipped} skipped${mapChanged ? ", docs/content/screenshots.json updated" : ""}`);
