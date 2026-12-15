// The shape of a workspace's own logo and icons (#1127), shared by the
// bootstrap (modules/shared/types.ts) and modules/publishing/branding.ts, which stores them,
// and what a request shows (Brand), which modules/publishing/web-manifest.ts reads.
export type BrandIcons = { svg: string | null; png32: string; png180: string; png192: string; png512: string; maskable: string };
export type WorkspaceBrand = { id: string; logo: string | null; icons: BrandIcons | null };
// What a request on one host shows (server pages, the manifest, metadata):
// the host's profile over the instance's branding over K-Note's own.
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
