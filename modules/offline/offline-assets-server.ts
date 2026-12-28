import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { releaseChannel } from "@/modules/instance/about";
import type { OfflineAsset, OfflineAssets } from "./offline-assets";

// Vite's server output, source maps and manifest are private. Use the
// same client allowlist as the Node adapter, including lazy chunks.
export function buildOfflineAssets(dir: string, version: string): OfflineAssets {
  const client = join(dir, "client");
  const manifest: { assets: string[] } = JSON.parse(readFileSync(join(dir, "start-build.json"), "utf8"));
  const listed = manifest.assets
    .filter((file) => file.startsWith("assets/"))
    .map((file) => ({
      path: "/" + file.split("/").map(encodeURIComponent).join("/"),
      size: statSync(join(client, file)).size,
    }));
  const files = [...listed, ...listPublicAssets(client)];
  return { build: readBuildId(dir, listed), version, files, bytes: files.reduce((total, file) => total + file.size, 0) };
}

// The files of public/ the app's page loads besides the build: its fonts
// (fonts.css and the .woff2 it names) and icons. A service worker stores
// them as it serves them; the iPhone and iPad app, which has none, needs
// them listed to show the stored page in Flowplan's type.
function listPublicAssets(publicDir: string): OfflineAsset[] {
  const result: OfflineAsset[] = [];
  const add = (path: string, url: string) => {
    try {
      const stat = statSync(path);
      if (stat.isFile()) result.push({ path: url, size: stat.size });
    } catch {}
  };
  add(join(publicDir, "fonts.css"), "/fonts.css");
  for (const [dir, keep] of [
    ["fonts", /\.woff2$/],
    ["icons", /\.(png|svg|webp|ico)$/],
  ] as const) {
    if (!existsSync(join(publicDir, dir))) continue;
    for (const name of readdirSync(join(publicDir, dir)).sort())
      if (keep.test(name)) add(join(publicDir, dir, name), `/${dir}/${encodeURI(name)}`);
  }
  return result;
}

// Use a stable file fingerprint if an older package has no build ID.
export function readBuildId(distDir: string, files: OfflineAsset[]): string {
  try {
    const id = readFileSync(join(distDir, "BUILD_ID"), "utf8").trim();
    if (/^[\w-]{1,64}$/.test(id)) return id;
  } catch {}
  let hash = 0;
  for (const { path, size } of files) for (const c of `${path}:${size};`) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return `files-${(hash >>> 0).toString(36)}`;
}

// A production build does not change while it runs: read once.
// The development server builds on demand and cannot run offline anyway
// (it hydrates only with its live-reload connection): nothing to store.
let cached: OfflineAssets | null = null;
// The version as Settings → Offline & devices names it; a :beta image is
// built from the release before it and says so, as under "About Flowplan".
export function versionLabel(version = process.env.FLOWPLAN_VERSION || "", channel = process.env.FLOWPLAN_CHANNEL) {
  return version && releaseChannel(channel) === "beta" ? `${version} Beta` : version;
}
export function offlineAssets(): OfflineAssets {
  if (process.env.NODE_ENV === "development")
    return { build: "development", version: versionLabel(), files: [], bytes: 0 };
  if (cached) return cached;
  const version = versionLabel();
  if (!process.env.FLOWPLAN_START_DIST) return { build: "development", version, files: [], bytes: 0 };
  const result = buildOfflineAssets(resolve(process.env.FLOWPLAN_START_DIST), version);
  if (process.env.NODE_ENV === "production" && result.files.length) cached = result;
  return result;
}

// The running build's id (#61): what app/http-entry.ts names in every answer and
// the root layout in every page, so a stored copy of an older build can be
// told from the live one. The same id names the copy's cache of the app's
// files (flowplan-static-<build>).
export const runningBuild = () => offlineAssets().build;
