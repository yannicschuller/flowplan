// Instance and workspace branding (#1127): an instance's own logo, app icon
// (favicon, installed app), app name and sign-in look; a workspace's own
// logo and icon for its shared links, publications, link previews and the
// browser tab while it is open; and domain branding profiles – a host name
// the instance answers under (lib/branding-hosts.ts) with a look of its own.
// Fallback everywhere: host profile → instance → Flowplan's own. Branding
// never changes who may do what: no permission, sign-in or session reads it.
// "Mit Flowplan" stays on shared pages and publications (no switch hides
// it; a publication's own "hide branding" on a custom domain is older and
// stays as it was).
//
//   brandings(id, kind, workspace_id, host, settings, updated_by, updated_at)
//     kind 'instance' (id "instance"), 'workspace' (one per workspace,
//     removed with it) or 'host' (one per host name). settings: JSON
//     (brandingSettingsSchema).
//   branding_assets(branding_id, slot, mime, data, version, created_at)
//     The pictures (lib/brand-images.ts): logo, icon and its sizes,
//     background. Served at /api/branding/<id>/<slot>?v=<version> – to
//     anyone: they show before signing in and on public pages, and a
//     workspace's branding id (random) is only known to its members and
//     the visitors of its public pages.
//
// Mails keep the instance's name: they are sent for an account, not for
// the address it was on.
import { z } from "zod";
import { bodyLength } from "./body-length";
import { createHash } from "node:crypto";
import { all, audit, id, one, run, transaction } from "./db";
import { HttpError } from "./auth";
import { requireMember } from "./permissions";
import { requireOpsAdmin } from "./admin-ops";
import { instanceSettings } from "./instance-settings";
import { BRAND_STORED_SLOTS, BRAND_UPLOAD_SLOTS, ICON_SIZES, prepareBrandUpload, type BrandStoredSlot, type BrandUploadSlot } from "./brand-images";
import { brandableHost, brandableHosts } from "./branding-hosts";
import { requestHost } from "./public-pages";
import { DEFAULT_APP_NAME } from "./web-manifest";
import type { Identity } from "./types";
export { DEFAULT_APP_NAME };

export const INSTANCE_BRANDING = "instance";
const hex = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, "Farbe als #rrggbb angeben.")
  .transform((v) => v.toLowerCase());
// What a branding says besides its pictures. `name` (a host profile's own
// name; the instance's is instance_settings.name), `appName` and
// `shortName` (the installed app, web app manifest), `accent` (the sign-in
// pages' colour) and `workspaceId` (a host profile: the workspace the app
// opens in on that host for its members, unless they last used another
// one there).
export const brandingSettingsSchema = z
  .object({
    name: z.string().trim().max(60).optional(),
    appName: z.string().trim().max(45).optional(),
    shortName: z.string().trim().max(15).optional(),
    accent: hex.nullable().optional(),
    workspaceId: z.uuid().nullable().optional(),
  })
  .strict();
export type BrandingSettings = z.infer<typeof brandingSettingsSchema>;
const normalize = (s: BrandingSettings): BrandingSettings => {
  const out: BrandingSettings = {};
  if (s.name) out.name = s.name;
  if (s.appName) out.appName = s.appName;
  if (s.shortName) out.shortName = s.shortName;
  if (s.accent) out.accent = s.accent;
  if (s.workspaceId) out.workspaceId = s.workspaceId;
  return out;
};
const parseSettings = (raw: string | null | undefined): BrandingSettings => {
  try {
    const parsed = brandingSettingsSchema.safeParse(JSON.parse(raw || "{}"));
    return parsed.success ? normalize(parsed.data) : {};
  } catch {
    return {};
  }
};

type BrandingRow = { id: string; kind: "instance" | "workspace" | "host"; workspace_id: string | null; host: string | null; settings: string; updated_at: number };

// ---- Pictures ----

export const assetUrl = (brandingId: string, slot: BrandStoredSlot, version: string) => `/api/branding/${brandingId}/${slot}?v=${version}`;
// The addresses of a branding's pictures that exist; `svg`: the icon's
// SVG itself (only when the icon was uploaded as one).
type Urls = Partial<Record<BrandStoredSlot | "svg", string>>;
async function assetUrls(brandingId: string | null | undefined): Promise<Urls> {
  if (!brandingId) return {};
  const rows = await all<{ slot: BrandStoredSlot; version: string; mime: string }>("SELECT slot,version,mime FROM branding_assets WHERE branding_id=?", brandingId);
  const urls: Urls = Object.fromEntries(rows.map((r) => [r.slot, assetUrl(brandingId, r.slot, r.version)]));
  const icon = rows.find((r) => r.slot === "icon");
  if (icon?.mime === "image/svg+xml") urls.svg = urls.icon;
  return urls;
}
// The icons of a branding, for the page's <link>s and the manifest; null
// without an uploaded icon.
export type BrandIcons = { svg: string | null; png32: string; png180: string; png192: string; png512: string; maskable: string };
function iconsOf(urls: Urls): BrandIcons | null {
  const [png32, png180, png192, png512, maskable] = (Object.keys(ICON_SIZES) as (keyof typeof ICON_SIZES)[]).map((s) => urls[s]);
  if (!png32 || !png180 || !png192 || !png512 || !maskable) return null;
  return { svg: urls.svg || null, png32, png180, png192, png512, maskable };
}

// A stored picture for /api/branding/<id>/<slot>.
export async function brandAsset(brandingId: string, slot: string) {
  if (!/^[\w-]{1,64}$/.test(brandingId) || !(BRAND_STORED_SLOTS as readonly string[]).includes(slot)) throw new HttpError(404, "Bild nicht gefunden.");
  const row = await one<{ mime: string; data: Uint8Array; version: string }>("SELECT mime,data,version FROM branding_assets WHERE branding_id=? AND slot=?", brandingId, slot);
  if (!row) throw new HttpError(404, "Bild nicht gefunden.");
  return { mime: row.mime, data: Buffer.from(row.data), version: row.version };
}
// The address carries the version: with it the picture is kept for a
// year, without (or an older one) a few minutes. The same for every host:
// the address names the branding, not the host.
export function brandAssetResponse(file: { mime: string; data: Buffer; version: string }, requested: string | null) {
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mime,
      ...bodyLength(file.data.length),
      "Cache-Control": requested === file.version ? "public, max-age=31536000, immutable" : "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      // An SVG opened on its own: no script, nothing loaded, its own styles only.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "Cross-Origin-Resource-Policy": "same-site",
    },
  });
}

// ---- Reading ----

async function instanceRow() {
  return await one<BrandingRow>("SELECT * FROM brandings WHERE id=?", INSTANCE_BRANDING);
}
async function hostRow(host: string) {
  return await one<BrandingRow>("SELECT * FROM brandings WHERE kind='host' AND host=?", host);
}

// What a request on one host shows (server pages, the manifest, metadata):
// the host's profile over the instance's branding over Flowplan's own.
export type Brand = {
  // The name shown with the logo ("" = none): the profile's, else the instance's.
  name: string;
  // The installed app (manifest, apple-mobile-web-app-title).
  appName: string;
  shortName: string;
  accent: string | null;
  logo: string | null;
  icons: BrandIcons | null;
  background: string | null;
  // A host profile's workspace (see brandingSettingsSchema).
  workspaceId: string | null;
  // The host of the profile in use; null: the instance's branding.
  host: string | null;
};
export async function brandFor(rawHost: string | null | undefined): Promise<Brand> {
  const host = brandableHost(rawHost);
  const [instance, profile] = await Promise.all([instanceRow().catch(() => undefined), host ? hostRow(host).catch(() => undefined) : undefined]);
  const own = parseSettings(instance?.settings);
  const mine = profile ? parseSettings(profile.settings) : {};
  const [instanceUrls, profileUrls] = await Promise.all([assetUrls(instance?.id).catch((): Urls => ({})), assetUrls(profile?.id).catch((): Urls => ({}))]);
  const iconUrls = iconsOf(profileUrls) ? profileUrls : instanceUrls;
  let instanceName = "";
  try {
    instanceName = (await instanceSettings()).name;
  } catch {}
  const appName = mine.appName || own.appName || DEFAULT_APP_NAME;
  return {
    name: mine.name || instanceName,
    appName,
    shortName: mine.shortName || own.shortName || (appName.length <= 15 ? appName : appName.slice(0, 15).trim()),
    accent: mine.accent || own.accent || null,
    logo: profileUrls.logo || instanceUrls.logo || null,
    icons: iconsOf(iconUrls),
    background: profileUrls.background || instanceUrls.background || null,
    workspaceId: mine.workspaceId || null,
    host: profile ? host : null,
  };
}
// The workspace's own logo and icon (its shared links, publications, link
// previews, the tab in the app); null without either.
export type WorkspaceBrand = { id: string; logo: string | null; icons: BrandIcons | null };
export async function workspaceBrand(workspaceId: string): Promise<WorkspaceBrand | null> {
  const row = await one<{ id: string }>("SELECT id FROM brandings WHERE kind='workspace' AND workspace_id=?", workspaceId).catch(() => undefined);
  if (!row) return null;
  const urls = await assetUrls(row.id);
  const brand = { id: row.id, logo: urls.logo || null, icons: iconsOf(urls) };
  return brand.logo || brand.icons ? brand : null;
}

// ---- Changing ----

// Who may change a branding: administrators in the browser (instance and
// host profiles; API tokens never administer), owners (their workspace).
async function editable(user: Identity, target: { brandingId?: unknown; workspaceId?: unknown }, create = false): Promise<BrandingRow> {
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  if (target.workspaceId !== undefined && target.workspaceId !== null) {
    const workspaceId = z.uuid().parse(target.workspaceId);
    await requireMember(user, workspaceId, "owner");
    let row = await one<BrandingRow>("SELECT * FROM brandings WHERE kind='workspace' AND workspace_id=?", workspaceId);
    if (!row && create) {
      await run("INSERT INTO brandings(id,kind,workspace_id,settings,updated_by,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING", id(), "workspace", workspaceId, "{}", user.id, Date.now());
      row = await one<BrandingRow>("SELECT * FROM brandings WHERE kind='workspace' AND workspace_id=?", workspaceId);
    }
    if (!row) throw new HttpError(404, "Nicht gefunden.");
    return row;
  }
  requireOpsAdmin(user);
  const brandingId = z.string().max(64).parse(target.brandingId ?? INSTANCE_BRANDING);
  if (brandingId === INSTANCE_BRANDING) {
    await run("INSERT INTO brandings(id,kind,settings,updated_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING", INSTANCE_BRANDING, "instance", "{}", user.id, Date.now());
    return (await instanceRow())!;
  }
  const row = await one<BrandingRow>("SELECT * FROM brandings WHERE id=? AND kind='host'", z.uuid().parse(brandingId));
  if (!row) throw new HttpError(404, "Profil nicht gefunden.");
  return row;
}
const auditTarget = (row: BrandingRow) => (row.kind === "workspace" ? row.workspace_id! : row.kind === "host" ? row.host! : INSTANCE_BRANDING);

// An upload into one slot (logo, icon, background; workspaces: logo and
// icon). Replaces what the slot had; the icon brings its sizes.
export async function uploadBranding(user: Identity, input: { brandingId?: unknown; workspaceId?: unknown; slot: unknown; bytes: Buffer }) {
  const slot = z.enum(BRAND_UPLOAD_SLOTS as [BrandUploadSlot, ...BrandUploadSlot[]]).parse(input.slot);
  if (input.workspaceId && slot === "background") throw new HttpError(400, "Ein Hintergrund gehört zur Anmeldung der Instanz.");
  // Rights first, then the (slow) pictures, then rights again with the write.
  await editable(user, input, true);
  const files = await prepareBrandUpload(slot, input.bytes);
  const row = await transaction(async () => {
    const row = await editable(user, input, true);
    const now = Date.now();
    await removeSlot(row.id, slot);
    for (const [name, file] of Object.entries(files)) {
      if (!file) continue;
      await run(
        "INSERT INTO branding_assets(branding_id,slot,mime,data,version,created_at) VALUES(?,?,?,?,?,?)",
        row.id,
        name,
        file.mime,
        file.data,
        createHash("sha256").update(file.data).digest("hex").slice(0, 16),
        now,
      );
    }
    await run("UPDATE brandings SET updated_by=?,updated_at=? WHERE id=?", user.id, now, row.id);
    await audit(user.id, row.kind === "workspace" ? "workspace.branding" : "admin.branding", auditTarget(row), `${slot} hochgeladen`);
    return row;
  }, user);
  return row.kind === "workspace" ? await workspaceBrandingView(user, row.workspace_id!) : await adminBrandingView(user);
}
async function removeSlot(brandingId: string, slot: BrandUploadSlot) {
  if (slot === "icon") await run(`DELETE FROM branding_assets WHERE branding_id=? AND slot IN ('icon',${Object.keys(ICON_SIZES).map(() => "?").join(",")})`, brandingId, ...Object.keys(ICON_SIZES));
  else await run("DELETE FROM branding_assets WHERE branding_id=? AND slot=?", brandingId, slot);
}
export async function removeBrandingAsset(user: Identity, input: { brandingId?: unknown; workspaceId?: unknown; slot: unknown }) {
  const slot = z.enum(BRAND_UPLOAD_SLOTS as [BrandUploadSlot, ...BrandUploadSlot[]]).parse(input.slot);
  const row = await editable(user, input);
  await removeSlot(row.id, slot);
  await run("UPDATE brandings SET updated_by=?,updated_at=? WHERE id=?", user.id, Date.now(), row.id);
  await audit(user.id, row.kind === "workspace" ? "workspace.branding" : "admin.branding", auditTarget(row), `${slot} entfernt`);
  return row.kind === "workspace" ? await workspaceBrandingView(user, row.workspace_id!) : await adminBrandingView(user);
}

// The texts of the instance's branding or a host profile (administrators).
export async function saveBranding(user: Identity, input: { brandingId?: unknown; settings: unknown }) {
  if ((input as { workspaceId?: unknown }).workspaceId) throw new HttpError(400, "Ungültige Eingabe.");
  const row = await editable(user, { brandingId: input.brandingId });
  const settings = normalize(brandingSettingsSchema.parse(input.settings ?? {}));
  if (row.kind === "instance") {
    // The instance's name is instance_settings.name; no workspace of its own.
    delete settings.name;
    delete settings.workspaceId;
  } else {
    if (!settings.name) throw new HttpError(400, "Bitte einen Namen angeben.");
    if (settings.workspaceId && !(await one("SELECT 1 FROM workspaces WHERE id=?", settings.workspaceId))) throw new HttpError(400, "Diesen Arbeitsbereich gibt es nicht.");
  }
  await run("UPDATE brandings SET settings=?,updated_by=?,updated_at=? WHERE id=?", JSON.stringify(settings), user.id, Date.now(), row.id);
  await audit(user.id, "admin.branding", auditTarget(row), "Texte geändert");
  return await adminBrandingView(user);
}

// A new domain branding profile: a host of brandableHosts() without one.
export async function createBrandingProfile(user: Identity, input: { host: unknown; name: unknown }) {
  requireOpsAdmin(user);
  const host = requestHost(z.string().trim().min(1).max(253).parse(input.host).replace(/^https?:\/\//i, "").replace(/\/.*$/, ""));
  if (!brandableHosts().includes(host))
    throw new HttpError(400, "Diese Adresse ist keine Adresse dieser Instanz. Weitere Adressen trägt der Betrieb in APP_ALIASES ein.");
  if (await hostRow(host)) throw new HttpError(409, "Für diese Adresse gibt es schon ein Profil.");
  const name = z.string().trim().max(60).parse(input.name ?? "");
  if (!name) throw new HttpError(400, "Bitte einen Namen angeben.");
  await run("INSERT INTO brandings(id,kind,host,settings,updated_by,updated_at) VALUES(?,?,?,?,?,?)", id(), "host", host, JSON.stringify({ name }), user.id, Date.now());
  await audit(user.id, "admin.branding", host, "Profil erstellt");
  return await adminBrandingView(user);
}
export async function deleteBrandingProfile(user: Identity, input: { brandingId: unknown }) {
  requireOpsAdmin(user);
  const row = await one<BrandingRow>("SELECT * FROM brandings WHERE id=? AND kind='host'", z.uuid().parse(input.brandingId));
  if (!row) throw new HttpError(404, "Profil nicht gefunden.");
  await run("DELETE FROM branding_assets WHERE branding_id=?", row.id);
  await run("DELETE FROM brandings WHERE id=?", row.id);
  await audit(user.id, "admin.branding", row.host!, "Profil gelöscht");
  return await adminBrandingView(user);
}

// ---- Views for the settings ----

type AssetView = Partial<Record<BrandUploadSlot, string>>;
const uploadsOf = (urls: Urls): AssetView => ({
  ...(urls.logo ? { logo: urls.logo } : {}),
  ...(urls["icon-192"] ? { icon: urls["icon-192"] } : {}),
  ...(urls.background ? { background: urls.background } : {}),
});
export type BrandingView = { id: string; host: string | null; settings: BrandingSettings; assets: AssetView };
// Administration → Name & Version → Branding: the instance's branding, the
// profiles and the hosts a profile may name.
export async function adminBrandingView(user: Identity) {
  requireOpsAdmin(user);
  const rows = await all<BrandingRow>("SELECT * FROM brandings WHERE kind IN ('instance','host') ORDER BY kind DESC,host");
  const view = async (row: BrandingRow | undefined, brandingId: string): Promise<BrandingView> => ({
    id: brandingId,
    host: row?.host ?? null,
    settings: parseSettings(row?.settings),
    assets: uploadsOf(await assetUrls(row?.id)),
  });
  const profiles = rows.filter((r) => r.kind === "host");
  const hosts = brandableHosts();
  return {
    instance: await view(rows.find((r) => r.kind === "instance"), INSTANCE_BRANDING),
    profiles: await Promise.all(profiles.map((r) => view(r, r.id))),
    // Hosts a profile may name, and whether one has it.
    hosts: hosts.map((host) => ({ host, profile: profiles.find((p) => p.host === host)?.id ?? null })),
    // Profiles whose host this instance no longer answers (APP_ALIASES changed): kept, not used.
    unused: profiles.filter((p) => !hosts.includes(p.host!)).map((p) => p.id),
  };
}
// Settings → Workspace → Appearance: the workspace's logo and icon.
export async function workspaceBrandingView(user: Identity, workspaceId: unknown) {
  const key = z.uuid().parse(workspaceId);
  await requireMember(user, key);
  const row = await one<{ id: string }>("SELECT id FROM brandings WHERE kind='workspace' AND workspace_id=?", key);
  return { assets: uploadsOf(await assetUrls(row?.id)) };
}

// A page's title in the tab, with the app's own name (the host's or the
// instance's, #1127) behind it.
export const brandedTitle = async (title: string) => `${title} · ${(await requestBrand())?.appName || DEFAULT_APP_NAME}`;

// The branding of the request being answered (server pages); Flowplan's
// own when anything fails.
export async function requestBrand(): Promise<Brand | null> {
  try {
    const { headers } = await import("next/headers");
    return await brandFor((await headers()).get("host"));
  } catch {
    return null;
  }
}
