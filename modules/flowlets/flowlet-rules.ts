// The rules of a Flowlet bundle (#1318) the server and the command line tool
// share: limits, file types, names, the manifest, the version's hash and the
// policy its files are served with. The server reads ZIPs with them
// (modules/flowlets/flowlet-bundle.ts, modules/flowlets/flowlets.ts); scripts/flowlet-cli.mjs bundles
// them into sdk/flowlet-cli/dist, so "flowlet check" and "flowlet dev" say
// and do what the server does. No imports of the server (database, session).
import { createHash } from "node:crypto";
import { z } from "zod";
import { MANIFEST_FILE } from "@/modules/shared/plugin-protocol";
import { BUNDLE_PATH, FLOWLET_SDK_VERSION, flowletManifestSchema, type FlowletManifest } from "@/modules/shared/flowlet-manifest";

export const BUNDLE_LIMITS = {
  zipBytes: 5 * 1024 * 1024,
  files: 200,
  fileBytes: 2 * 1024 * 1024,
  unpackedBytes: 10 * 1024 * 1024,
  manifestBytes: 64 * 1024,
} as const;

// The file types a bundle may hold, with the type they are served as.
const BUNDLE_TYPES = new Map(Object.entries({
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
}));
export const bundleType = (path: string) => BUNDLE_TYPES.get((/\.([a-z0-9]+)$/i.exec(path)?.[1] || "").toLowerCase()) ?? null;

// The version's identity: SHA-256 over the files in path order (path,
// length and bytes each), so the same content zipped twice is the same
// version and any change makes a new one.
export function bundleHash(files: Map<string, Uint8Array>) {
  const hash = createHash("sha256");
  for (const path of [...files.keys()].sort()) {
    const bytes = files.get(path)!;
    hash.update(`${path}\u0000${bytes.length}\u0000`);
    hash.update(bytes);
  }
  return hash.digest("hex");
}

const manifestVersion2 = z.looseObject({ manifestVersion: z.literal(2) });
export type BundleProblem = { status: 400 | 413; message: string; path?: string; detail?: string };
// Everything wrong with a bundle's files, in the order the server reports
// them (it answers with the first one); `detail`: what the manifest's rule says.
export function checkBundle(files: Map<string, Uint8Array>): { problems: BundleProblem[]; manifest: FlowletManifest | null; size: number } {
  const problems: BundleProblem[] = [];
  const bad = (message: string, path?: string, status: 400 | 413 = 400, detail?: string) => {
    problems.push({ status, message, ...(path !== undefined && { path }), ...(!!detail && { detail }) });
  };
  let size = 0;
  if (files.size > BUNDLE_LIMITS.files) bad("Höchstens 200 Dateien je Flowlet-Paket.");
  for (const [path, bytes] of files) {
    if (!BUNDLE_PATH.test(path)) bad(`Unzulässiger Dateiname im Paket: ${path.slice(0, 120)}`, path);
    else if (!bundleType(path)) bad(`Dieser Dateityp ist in Flowlets nicht erlaubt: ${path.slice(0, 120)}`, path);
    if (bytes.length > BUNDLE_LIMITS.fileBytes) bad(`Die Datei ist größer als 2 MB: ${path.slice(0, 120)}`, path, 413);
    size += bytes.length;
  }
  if (size > BUNDLE_LIMITS.unpackedBytes) bad("Das entpackte Flowlet-Paket ist größer als 10 MB.", undefined, 413);
  const result = (manifest: FlowletManifest | null) => ({ problems, manifest, size });
  const bytes = files.get(MANIFEST_FILE);
  if (!bytes) return bad("Im Paket fehlt flowplan-plugin.json."), result(null);
  if (bytes.length > BUNDLE_LIMITS.manifestBytes) return bad("Das Manifest ist größer als 64 KB.", MANIFEST_FILE, 413), result(null);
  let json: Parameters<typeof flowletManifestSchema.safeParse>[0];
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return bad("Das Manifest ist kein gültiges JSON.", MANIFEST_FILE), result(null);
  }
  if (!manifestVersion2.safeParse(json).success) return bad("Flowlets brauchen ein Manifest mit „manifestVersion“: 2.", MANIFEST_FILE), result(null);
  const parsed = flowletManifestSchema.safeParse(json);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) bad(`Das Manifest ist ungültig: ${issue.path.join(".") || "manifest"}`, MANIFEST_FILE, 400, issue.message);
    return result(null);
  }
  const manifest = parsed.data;
  for (const entry of new Set([manifest.entry, ...manifest.blocks.map((b) => b.entry).filter((e): e is string => !!e)]))
    if (!files.has(entry) || !/\.html?$/i.test(entry)) bad(`Die Einstiegsseite fehlt im Paket: ${entry}`, entry);
  return result(manifest);
}

// The policy of a version's files: its own path and the SDK's for scripts,
// styles, pictures and fonts; requests only to `network`; an opaque origin
// (sandbox allow-scripts) framed by the app alone. `own`: another path of the files, a draft's.
export function flowletPolicy(origin: string, pluginId: string, hash: string, network: string[], ancestors: string[] = [], own = `${origin}/ext/${pluginId}/${hash}/`) {
  const sdk = `${origin}/ext/sdk/${FLOWLET_SDK_VERSION}/`;
  return [
    "default-src 'none'",
    `script-src ${own} ${sdk}`,
    `style-src ${own} ${sdk}`,
    `img-src ${own} data: blob:`,
    `font-src ${own} ${sdk} data:`,
    `media-src ${own}`,
    `connect-src ${network.length ? network.join(" ") : "'none'"}`,
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${ancestors.length ? ancestors.join(" ") : "'self'"}`,
    "sandbox allow-scripts",
  ].join("; ");
}
