// The files of a Flowlet's folder that belong into its bundle: no hidden
// files, no packages, no archives, no symbolic links (a link could point
// anywhere on this computer).
import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { BUNDLE_LIMITS } from "../dist/rules.mjs";

const SKIP = new Set(["node_modules", "package.json", "package-lock.json"]);
export const belongs = (name) => !name.startsWith(".") && !SKIP.has(name) && !/\.zip$/i.test(name);

// { paths, skipped }: bundle paths in order, and what was left out for a reason worth telling.
export function listFiles(dir) {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`No such folder: ${dir}`);
  const paths = [];
  const skipped = [];
  const walk = (prefix) => {
    for (const name of readdirSync(join(dir, prefix)).sort()) {
      if (!belongs(name)) continue;
      const path = prefix ? `${prefix}/${name}` : name;
      const stat = lstatSync(join(dir, path));
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile()) paths.push({ path, size: stat.size, time: stat.mtimeMs });
      else skipped.push(path);
      if (paths.length > BUNDLE_LIMITS.files * 10) throw new Error("Too many files. Is this the Flowlet's folder?");
    }
  };
  walk("");
  return { paths, skipped };
}
export function readFiles(dir) {
  const { paths, skipped } = listFiles(dir);
  const files = new Map();
  let total = 0;
  for (const { path, size } of paths) {
    total += size;
    if (total > BUNDLE_LIMITS.unpackedBytes * 4) throw new Error("The folder is far larger than a Flowlet may be (10 MB).");
    files.set(path, readFileSync(join(dir, path)));
  }
  return { files, skipped };
}
