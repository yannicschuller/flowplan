// Origins block extensions may load from (lib/plugins.ts). Kept small: the
// proxy (proxy.ts) reads it for the frame-src of the Content Security Policy.
import { all } from "./db";

// PLUGIN_ALLOWED_ORIGINS: HTTPS origins separated by commas or spaces.
export function envPluginOrigins(raw = process.env.PLUGIN_ALLOWED_ORIGINS || ""): string[] {
  const out = new Set<string>();
  for (const part of raw.split(/[\s,]+/).filter(Boolean)) {
    try {
      const url = new URL(part);
      if (url.protocol === "https:" && !url.username && !url.password) out.add(url.origin);
    } catch {}
  }
  return [...out];
}
// FLOWPLAN_EXTENSION_ORIGIN (#1318, lib/flowlets.ts extensionOrigin): an
// origin of its own for Flowlet bundles, or null.
export function extensionFrameOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = (env.FLOWPLAN_EXTENSION_ORIGIN || "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.pathname !== "/" && url.pathname !== "")) return null;
    return url.origin;
  } catch {
    return null;
  }
}
// Everything frames may come from: the listed origins, those of the
// registered plugins and the extension origin of Flowlets.
export async function pluginFrameOrigins(): Promise<string[]> {
  const out = new Set(envPluginOrigins());
  const extension = extensionFrameOrigin();
  if (extension) out.add(extension);
  try {
    for (const row of await all<{ origin: string }>("SELECT DISTINCT origin FROM plugins WHERE enabled=1"))
      if (/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(row.origin)) out.add(row.origin);
  } catch {}
  return [...out].sort();
}
