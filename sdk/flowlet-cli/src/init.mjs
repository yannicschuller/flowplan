// flowlet init: a small working Flowlet in a new or empty folder.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MANIFEST_FILE } from "../dist/rules.mjs";

const template = fileURLToPath(new URL("../template/", import.meta.url));
export function init(dir, name) {
  const target = resolve(dir);
  mkdirSync(target, { recursive: true });
  if (readdirSync(target).some((entry) => entry !== ".git")) throw new Error(`${target} is not empty.`);
  for (const file of readdirSync(template)) {
    if (file !== MANIFEST_FILE) {
      copyFileSync(join(template, file), join(target, file));
      continue;
    }
    const manifest = JSON.parse(readFileSync(join(template, file), "utf8"));
    manifest.name = (name || basename(target)).trim().slice(0, 60) || manifest.name;
    writeFileSync(join(target, file), JSON.stringify(manifest, null, 2) + "\n");
  }
  return target;
}
