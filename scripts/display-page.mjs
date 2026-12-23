// Builds the display in a browser (#1474, modules/displays/web/client) into
// public/display: one script, one stylesheet and the service worker, for
// television browsers that Next.js's own bundles are too new for. The files
// are committed; npm run regen writes them, tests/display-web.test.ts
// checks that they are current.
//
//   node scripts/display-page.mjs
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const client = join(root, "modules/displays/web/client");
// The oldest browsers it runs on (docs: displays, "In the browser"): LG
// webOS 5 (Chrome 68) and Samsung Tizen 5.5 (Chrome 69), both of 2020.
export const TARGET = ["chrome68", "safari12", "firefox78"];
// Safari 12 has it, with a flaw in patterns this code does not use; esbuild
// would refuse it.
const SUPPORTED = { destructuring: true };

export async function displayFiles() {
  const bundle = async (entry, more = {}) => {
    const { outputFiles } = await build({ entryPoints: [join(client, entry)], bundle: true, minify: true, alias: { "@": root }, format: "iife", target: TARGET, supported: SUPPORTED, legalComments: "none", charset: "utf8", write: false, absWorkingDir: root, logLevel: "error", ...more });
    return outputFiles[0].text;
  };
  const files = { "display.js": await bundle("main.ts"), "display.css": await bundle("display.css"), "sw.js": await bundle("sw.ts") };
  // With LiveKit's client, whose licence stays in it. "globalThis" is younger
  // than the oldest browsers.
  files["live.js"] = await bundle("live.ts", { legalComments: "eof", define: { globalThis: "window" }, supported: { ...SUPPORTED, bigint: true } });
  const version = (name) => createHash("sha256").update(files[name]).digest("hex").slice(0, 12);
  const out = Object.fromEntries(Object.entries(files).map(([name, text]) => [`public/display/${name}`, text]));
  out["modules/displays/web/assets.ts"] = `// Written by scripts/display-page.mjs: the versions of public/display/*.\nexport const DISPLAY_ASSETS = ${JSON.stringify({ js: version("display.js"), css: version("display.css"), live: version("live.js") }, null, 2).replace(/"(\w+)":/g, "$1:")};\n`;
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  for (const [path, text] of Object.entries(await displayFiles())) {
    writeFileSync(join(root, path), text);
    console.log(`${path}: ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`);
  }
