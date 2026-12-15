// The web app manifest (app/manifest.ts) for one branding (#1127,
// modules/publishing/branding.ts): name, short name, theme colour and icons of a domain
// profile, the instance or K-Note's own. Pure: tests/branding.test.ts.
import type { Brand } from "@/modules/shared/brand-types";

export const DEFAULT_APP_NAME = "K-Note";
type Translate = (de: string, en: string) => string;

export function webManifest(t: Translate, brand: Pick<Brand, "appName" | "shortName" | "accent" | "icons"> | null) {
  const icons = brand?.icons;
  const icon = [{ src: icons?.png192 ?? "/icons/icon-192.png", sizes: "192x192", type: "image/png" }];
  return {
    name: brand?.appName || DEFAULT_APP_NAME,
    short_name: brand?.shortName || DEFAULT_APP_NAME,
    description: t("Dein Arbeitsbereich für Notizen und Projekte", "Your workspace for notes and projects"),
    start_url: "/",
    display: "standalone" as const,
    background_color: "#ffffff",
    theme_color: brand?.accent || "#0069c4",
    icons: icons
      ? [
          { src: icons.png192, sizes: "192x192", type: "image/png", purpose: "any" as const },
          { src: icons.png512, sizes: "512x512", type: "image/png", purpose: "any" as const },
          { src: icons.maskable, sizes: "512x512", type: "image/png", purpose: "maskable" as const },
        ]
      : [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" as const },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" as const },
        ],
    id: "/",
    scope: "/",
    shortcuts: [
      { name: t("Erfassen", "Capture"), short_name: t("Erfassen", "Capture"), description: t("Ein Eintrag in deiner Datenbank zum Erfassen", "A record in your capture database"), url: "/#capture", icons: icon },
      { name: t("Neue Seite", "New page"), short_name: t("Neue Seite", "New page"), url: "/#new", icons: icon },
      { name: t("Suchen", "Search"), short_name: t("Suchen", "Search"), url: "/#search", icons: icon },
    ],
    share_target: {
      action: "/share-target",
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
    },
  };
}
