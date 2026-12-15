// Supported embed providers. A pasted page URL is turned into the provider's
// official player URL; stored documents may only contain these player URLs.
export type EmbedProvider = {
  name: string;
  host: string;
  // Returns the player URL for a pasted link, or null.
  parse: (url: URL) => string | null;
  // Exact shape of stored player URLs.
  player: RegExp;
  // Click-to-load (#1095): the player shows a card first and its frame is
  // created only after a click (or when the person chose "always load").
  // Exports, print and published pages never load it on their own.
  consent?: boolean;
  // The administrators' switch that allows the provider (modules/instance/instance-
  // settings.ts googleEmbeds); off, it is refused for new embeds, existing
  // ones show as link cards and the CSP drops its host.
  group?: "google";
  // The address of the original for "Open in …", from a player URL.
  open?: (src: string) => string;
};
const id = (value: string | null | undefined, pattern: RegExp) =>
  value && pattern.test(value) ? value : null;
// Google Drive and Docs (#1095): ids of files, documents, sheets and
// slides; "/u/<n>" picks one of several signed-in Google accounts.
const GOOGLE_ID = "[A-Za-z0-9_-]{10,200}";
const googleDoc = (kind: "document" | "spreadsheets" | "presentation", name: string, view: "preview" | "embed"): EmbedProvider => ({
  name,
  host: "docs.google.com",
  consent: true,
  group: "google",
  parse: (url) => {
    if (url.hostname !== "docs.google.com") return null;
    const m = new RegExp(`^/${kind}(?:/u/\\d{1,2})?/d/(${GOOGLE_ID})(?:/[^?#]*)?$`).exec(url.pathname);
    // "/d/e/…" (a copy published to the web) has no id of 10 characters there.
    return m ? `https://docs.google.com/${kind}/d/${m[1]}/${view}` : null;
  },
  player: new RegExp(`^https://docs\\.google\\.com/${kind}/d/${GOOGLE_ID}/${view}$`),
  open: (src) => src.replace(/\/(preview|embed)$/, "/edit"),
});
export const embedProviders: EmbedProvider[] = [
  {
    name: "YouTube",
    host: "www.youtube-nocookie.com",
    parse: (url) => {
      const host = url.hostname.replace(/^(www|m)\./, "");
      const video =
        host === "youtu.be"
          ? url.pathname.slice(1)
          : host === "youtube.com"
            ? url.searchParams.get("v") ||
              /^\/(?:shorts|embed|live)\/([-\w]+)/.exec(url.pathname)?.[1]
            : host === "youtube-nocookie.com"
              ? /^\/embed\/([-\w]+)/.exec(url.pathname)?.[1]
              : null;
      const valid = id(video, /^[-\w]{6,20}$/);
      return valid ? `https://www.youtube-nocookie.com/embed/${valid}` : null;
    },
    player: /^https:\/\/www\.youtube-nocookie\.com\/embed\/[-\w]{6,20}$/,
  },
  {
    name: "Vimeo",
    host: "player.vimeo.com",
    parse: (url) => {
      const host = url.hostname.replace(/^www\./, "");
      const video =
        host === "vimeo.com"
          ? /^\/(?:video\/)?(\d{5,12})(?:\/|$)/.exec(url.pathname)?.[1]
          : host === "player.vimeo.com"
            ? /^\/video\/(\d{5,12})$/.exec(url.pathname)?.[1]
            : null;
      return video ? `https://player.vimeo.com/video/${video}` : null;
    },
    player: /^https:\/\/player\.vimeo\.com\/video\/\d{5,12}$/,
  },
  {
    name: "Loom",
    host: "www.loom.com",
    parse: (url) => {
      if (url.hostname.replace(/^www\./, "") !== "loom.com") return null;
      const video = /^\/(?:share|embed)\/([0-9a-f]{32})$/.exec(
        url.pathname,
      )?.[1];
      return video ? `https://www.loom.com/embed/${video}` : null;
    },
    player: /^https:\/\/www\.loom\.com\/embed\/[0-9a-f]{32}$/,
  },
  {
    name: "Spotify",
    host: "open.spotify.com",
    parse: (url) => {
      if (url.hostname !== "open.spotify.com") return null;
      const m =
        /^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(?:embed\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]{22})$/.exec(
          url.pathname.replace(/^\/+/, "/"),
        );
      return m ? `https://open.spotify.com/embed/${m[1]}/${m[2]}` : null;
    },
    player:
      /^https:\/\/open\.spotify\.com\/embed\/(track|album|playlist|episode|show|artist)\/[A-Za-z0-9]{22}$/,
  },
  {
    name: "Figma",
    host: "www.figma.com",
    parse: (url) => {
      if (url.hostname.replace(/^www\./, "") !== "figma.com") return null;
      const m =
        /^\/(file|design|proto|board)\/([A-Za-z0-9]{10,40})(?:\/[^/?#]*)?$/.exec(
          url.pathname,
        );
      if (!m) return null;
      const source = `https://www.figma.com/${m[1]}/${m[2]}`;
      return `https://www.figma.com/embed?embed_host=flowplan&url=${encodeURIComponent(source)}`;
    },
    player:
      /^https:\/\/www\.figma\.com\/embed\?embed_host=flowplan&url=https%3A%2F%2Fwww\.figma\.com%2F(file|design|proto|board)%2F[A-Za-z0-9]{10,40}$/,
  },
  {
    name: "CodePen",
    host: "codepen.io",
    parse: (url) => {
      if (url.hostname !== "codepen.io") return null;
      const m =
        /^\/([\w-]{1,40})\/(?:pen|embed|full)\/([A-Za-z0-9]{4,12})\/?$/.exec(
          url.pathname,
        );
      return m
        ? `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`
        : null;
    },
    player:
      /^https:\/\/codepen\.io\/[\w-]{1,40}\/embed\/[A-Za-z0-9]{4,12}\?default-tab=result$/,
  },
  {
    name: "Google Drive",
    host: "drive.google.com",
    consent: true,
    group: "google",
    parse: (url) => {
      if (url.hostname !== "drive.google.com") return null;
      const file =
        new RegExp(`^/file(?:/u/\\d{1,2})?/d/(${GOOGLE_ID})(?:/(?:view|preview|edit))?/?$`).exec(url.pathname)?.[1] ??
        (url.pathname === "/open" ? id(url.searchParams.get("id"), new RegExp(`^${GOOGLE_ID}$`)) : null);
      return file ? `https://drive.google.com/file/d/${file}/preview` : null;
    },
    player: new RegExp(`^https://drive\\.google\\.com/file/d/${GOOGLE_ID}/preview$`),
    open: (src) => src.replace(/\/preview$/, "/view"),
  },
  googleDoc("document", "Google Docs", "preview"),
  googleDoc("spreadsheets", "Google Sheets", "preview"),
  googleDoc("presentation", "Google Slides", "embed"),
  {
    name: "Google Forms",
    host: "docs.google.com",
    consent: true,
    group: "google",
    parse: (url) => {
      if (url.hostname !== "docs.google.com") return null;
      const form = new RegExp(`^/forms(?:/u/\\d{1,2})?/d/e/(${GOOGLE_ID})/(?:viewform|formResponse)$`).exec(url.pathname)?.[1];
      return form ? `https://docs.google.com/forms/d/e/${form}/viewform?embedded=true` : null;
    },
    player: new RegExp(`^https://docs\\.google\\.com/forms/d/e/${GOOGLE_ID}/viewform\\?embedded=true$`),
    open: (src) => src.replace(/\?embedded=true$/, ""),
  },
];
// Every host a stored player may come from (the HTML cleaning's iframe
// list, modules/document-model/document-server.ts).
export const embedHosts = [...new Set(embedProviders.map((p) => p.host))];
// Which providers may be used: all, or without Google's when the
// administrators switched Google embeds off (#1095).
export type EmbedPolicy = { google: boolean };
export const embedAllowed = (provider: EmbedProvider, policy: EmbedPolicy) => provider.group !== "google" || policy.google;
// The origins frames may come from (proxy.ts, frame-src).
export function embedFrameOrigins(policy: EmbedPolicy) {
  return [...new Set(embedProviders.filter((p) => embedAllowed(p, policy)).map((p) => `https://${p.host}`))];
}
// The policy in the browser: set from the workspace's bootstrap or by a
// published page (modules/document-model/embed-consent.ts); on the server always the default
// unless a caller passes its own.
let browserPolicy: EmbedPolicy = { google: true };
export function setEmbedPolicy(policy: EmbedPolicy) {
  browserPolicy = policy;
}
export function embedPolicy(): EmbedPolicy {
  return browserPolicy;
}
export function embedFromUrl(raw: string, policy: EmbedPolicy = browserPolicy) {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  for (const provider of embedProviders) {
    if (!embedAllowed(provider, policy)) continue;
    const src = provider.parse(url);
    if (src) return { src, provider: provider.name };
  }
  return null;
}
export function embedProvider(src: string) {
  return embedProviders.find((p) => p.player.test(src));
}
// The original's address for "Open in Google" (or the player's own).
export function embedOpenUrl(src: string) {
  const provider = embedProvider(src);
  return provider?.open ? provider.open(src) : src;
}
