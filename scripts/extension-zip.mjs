#!/usr/bin/env node
// Packs the browser extension, one package per store:
//
//   pnpm run extension:zip           extensions/browser/dist/flowplan-<version>.zip
//                                   (Chrome Web Store; Edge, Brave and Opera
//                                   install from there)
//   pnpm run extension:zip:firefox   extensions/browser/dist/flowplan-<version>-firefox.zip
//                                   (addons.mozilla.org, see
//                                   extensions/browser/STORE-FIREFOX.md)
//
// No build step: one source tree, the files are zipped as they are
// (manifest.json at the root of the archive), with fixed timestamps so the
// archive is reproducible. Only manifest.json differs per target:
// extensions/browser/manifest.json carries the keys of both browsers, so
// the folder loads unpacked in Chrome and as a temporary add-on in Firefox;
// each package keeps only what its browser reads.
import { createWriteStream, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import yazl from "yazl";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "extensions", "browser");
const source = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const skip = /(^|\/)(dist|node_modules)(\/|$)|(^|\/)\.|\.md$/;

// The manifest of one target, from the shared one.
export function targetManifest(manifest, target) {
  const out = structuredClone(manifest);
  if (target === "chrome") {
    // Chromium runs background.js as a service worker (it loads api.js with
    // importScripts) and does not know the Gecko settings.
    out.background = { service_worker: manifest.background.service_worker };
    delete out.browser_specific_settings;
  } else if (target === "firefox") {
    // Firefox has no extension service workers: an event page from
    // background.scripts (api.js first). minimum_chrome_version is
    // Chrome's only.
    out.background = { scripts: manifest.background.scripts };
    delete out.minimum_chrome_version;
    if (!out.browser_specific_settings?.gecko?.id) throw new Error("manifest.json: browser_specific_settings.gecko.id is missing");
  } else {
    throw new Error(`unknown target "${target}" (chrome or firefox)`);
  }
  return out;
}

const walk = (dir) =>
  readdirSync(dir)
    .sort()
    .flatMap((path) => {
      const full = join(dir, path);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });

function pack(target) {
  const out = join(root, "dist", `flowplan-${source.version}${target === "chrome" ? "" : `-${target}`}.zip`);
  const files = walk(root)
    .map((path) => relative(root, path).split("\\").join("/"))
    .filter((name) => !skip.test(name));
  mkdirSync(dirname(out), { recursive: true });
  const zip = new yazl.ZipFile();
  const mtime = new Date("2026-01-01T00:00:00Z");
  for (const name of files) {
    const data = name === "manifest.json" ? Buffer.from(`${JSON.stringify(targetManifest(source, target), null, 2)}\n`) : readFileSync(join(root, name));
    zip.addBuffer(data, name, { mtime });
  }
  zip.outputStream.pipe(createWriteStream(out)).on("close", () => {
    console.log(`${relative(process.cwd(), out)} (${files.length} files)`);
  });
  zip.end();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = process.argv.find((a) => a.startsWith("--target="));
  pack(arg ? arg.slice("--target=".length) : "chrome");
}
