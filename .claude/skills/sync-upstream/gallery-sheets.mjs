// Contact sheets of gallery pictures: three scenes a sheet, each a row with
// desktop light and dark, phone light and dark. Few enough pictures to look at
// every one.
//
//   node .claude/skills/sync-upstream/gallery-sheets.mjs <gallery folder> <out folder> [<scene id>…]
import fs from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const [gallery, out, ...asked] = process.argv.slice(2);
if (!gallery || !out) throw new Error("gallery-sheets.mjs <gallery folder> <out folder> [<scene id>…]");
const shots = join(gallery, "shots");
const VARIANTS = ["desktop-light", "desktop-dark", "phone-light", "phone-dark"];
const ids = asked.length ? asked : [...new Set(fs.readdirSync(shots).map((name) => name.split("--")[0]))].sort();
const HEIGHT = 560;
const LABEL = 24;
fs.mkdirSync(out, { recursive: true });

for (let first = 0; first < ids.length; first += 3) {
  const scenes = ids.slice(first, first + 3);
  const parts = [];
  let width = 0;
  for (const [row, id] of scenes.entries()) {
    const top = row * (HEIGHT + LABEL);
    parts.push({ input: Buffer.from(`<svg width="900" height="${LABEL}"><text x="4" y="17" font-family="sans-serif" font-size="15" fill="white">${id}</text></svg>`), left: 0, top });
    let left = 0;
    for (const variant of VARIANTS) {
      const file = join(shots, `${id}--${variant}.png`);
      if (!fs.existsSync(file)) continue;
      const { data, info } = await sharp(file).resize({ height: HEIGHT }).png().toBuffer({ resolveWithObject: true });
      parts.push({ input: data, left, top: top + LABEL });
      left += info.width + 8;
    }
    width = Math.max(width, left);
  }
  const file = join(out, `${String(first / 3).padStart(2, "0")}.png`);
  await sharp({ create: { width: Math.max(width, 900), height: scenes.length * (HEIGHT + LABEL), channels: 3, background: "#808080" } }).composite(parts).png().toFile(file);
  console.log(file, scenes.join(" "));
}
