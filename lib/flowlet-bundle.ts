// Flowlet bundles (#1318, lib/flowlets.ts): a ZIP with flowplan-plugin.json
// ("manifestVersion": 2) and the files its frame loads. Read in memory and
// trusting nothing: yauzl refuses absolute and "../" names, and every name
// is checked again against BUNDLE_PATH (no "..", no hidden or odd names,
// at most eight folders deep); only known file types; limits for the ZIP,
// the number of files, each file and everything unpacked (zip bombs end
// at the budget). Nothing is ever written to disk by name – files are kept
// by the version's hash and served from memory (lib/flowlets.ts).
import { createHash } from "node:crypto";
import { HttpError } from "./auth";
import { readZip } from "./archive";
import { MANIFEST_FILE } from "./plugin-protocol";
import { BUNDLE_PATH, flowletManifestSchema, type FlowletManifest } from "./flowlet-manifest";

export const BUNDLE_LIMITS = {
  zipBytes: 5 * 1024 * 1024,
  files: 200,
  fileBytes: 2 * 1024 * 1024,
  unpackedBytes: 10 * 1024 * 1024,
  manifestBytes: 64 * 1024,
} as const;

// The file types a bundle may hold, with the type they are served as.
export const BUNDLE_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  wasm: "application/wasm",
};
export const bundleType = (path: string) => BUNDLE_TYPES[(/\.([a-z0-9]+)$/i.exec(path)?.[1] || "").toLowerCase()] || null;

export type Bundle = { manifest: FlowletManifest; files: Map<string, Buffer>; hash: string; size: number };

// The version's identity: SHA-256 over the files in path order (path,
// length and bytes each), so the same content zipped twice is the same
// version and any change makes a new one.
export function bundleHash(files: Map<string, Buffer>) {
  const hash = createHash("sha256");
  for (const path of [...files.keys()].sort()) {
    const bytes = files.get(path)!;
    hash.update(`${path}\u0000${bytes.length}\u0000`);
    hash.update(bytes);
  }
  return hash.digest("hex");
}

export function parseFlowletManifest(json: unknown): FlowletManifest {
  const parsed = flowletManifestSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new HttpError(400, `Das Manifest ist ungültig: ${[...(issue?.path || [])].join(".") || "manifest"}`);
  }
  return parsed.data;
}

export async function readBundle(zip: Buffer): Promise<Bundle> {
  if (zip.length > BUNDLE_LIMITS.zipBytes) throw new HttpError(413, "Das Flowlet-Paket darf höchstens 5 MB groß sein.");
  const raw = await readZip(zip, { foreign: true, maxEntries: BUNDLE_LIMITS.files, budget: { left: BUNDLE_LIMITS.unpackedBytes } }).catch((e: unknown) => {
    if (e instanceof HttpError && e.status === 413) throw new HttpError(413, "Das entpackte Flowlet-Paket ist größer als 10 MB.");
    throw e;
  });
  // One folder around everything (as "Compress" makes it): taken away.
  const names = [...raw.keys()];
  const top = names.length && names.every((n) => n.includes("/")) ? names[0].split("/")[0] + "/" : "";
  const prefix = top && names.every((n) => n.startsWith(top)) && !raw.has(MANIFEST_FILE) ? top : "";
  return checkBundle(new Map([...raw].map(([name, bytes]) => [name.slice(prefix.length), bytes])));
}

// The files of a bundle, checked: names, types, sizes and the manifest with
// its entry pages. The one check for every source – a ZIP above, the editor
// (lib/flowlet-drafts.ts) and the AI (lib/ai/flowlet-builder.ts).
export function checkBundle(raw: Map<string, Buffer>): Bundle {
  if (raw.size > BUNDLE_LIMITS.files) throw new HttpError(400, "Ein Flowlet hat höchstens 200 Dateien.");
  const files = new Map<string, Buffer>();
  let size = 0;
  for (const [path, bytes] of raw) {
    if (!BUNDLE_PATH.test(path)) throw new HttpError(400, `Unzulässiger Dateiname im Paket: ${path.slice(0, 120)}`);
    if (!bundleType(path)) throw new HttpError(400, `Dieser Dateityp ist in Flowlets nicht erlaubt: ${path.slice(0, 120)}`);
    if (bytes.length > BUNDLE_LIMITS.fileBytes) throw new HttpError(413, `Die Datei ist größer als 2 MB: ${path.slice(0, 120)}`);
    size += bytes.length;
    files.set(path, bytes);
  }
  if (size > BUNDLE_LIMITS.unpackedBytes) throw new HttpError(413, "Das entpackte Flowlet-Paket ist größer als 10 MB.");
  const manifestBytes = files.get(MANIFEST_FILE);
  if (!manifestBytes) throw new HttpError(400, "Im Paket fehlt flowplan-plugin.json.");
  if (manifestBytes.length > BUNDLE_LIMITS.manifestBytes) throw new HttpError(413, "Das Manifest ist größer als 64 KB.");
  let json: unknown;
  try {
    json = JSON.parse(manifestBytes.toString("utf8"));
  } catch {
    throw new HttpError(400, "Das Manifest ist kein gültiges JSON.");
  }
  if ((json as { manifestVersion?: unknown } | null)?.manifestVersion !== 2)
    throw new HttpError(400, "Flowlets brauchen ein Manifest mit „manifestVersion“: 2.");
  const manifest = parseFlowletManifest(json);
  for (const entry of [manifest.entry, ...manifest.blocks.map((b) => b.entry).filter((e): e is string => !!e)])
    if (!files.has(entry) || !/\.html?$/i.test(entry)) throw new HttpError(400, `Die Einstiegsseite fehlt im Paket: ${entry}`);
  return { manifest, files, hash: bundleHash(files), size };
}
