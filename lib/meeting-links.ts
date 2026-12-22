// Join links of video meetings (the widgets' "Join", the watch, room
// displays): a leaf without imports.
//
// Known services only, by host and the shape of a meeting's path – never
// any other address, so a widget never offers "Join" for a link that is
// not a meeting. MEETING_HOSTS adds the hosts of the instance's own
// meeting service (a self-hosted Jitsi or BigBlueButton), comma-separated.
const MEETING_SERVICES: { host: RegExp; path: RegExp }[] = [
  // Zoom: /j/<id>, /w/<id>, /my/<name>, /s/<id>, /wc/<id>
  { host: /(^|\.)zoom\.us$/, path: /^\/(j|w|my|s|wc)\/[\w.-]+/ },
  { host: /(^|\.)zoomgov\.com$/, path: /^\/(j|w|my|s|wc)\/[\w.-]+/ },
  // Microsoft Teams
  { host: /^teams\.microsoft\.com$/, path: /^\/(l\/meetup-join|meet)\// },
  { host: /^teams\.live\.com$/, path: /^\/meet\// },
  // Google Meet: /abc-defg-hij, /lookup/…
  { host: /^meet\.google\.com$/, path: /^\/([a-z]{3}-[a-z]{4}-[a-z]{3}|lookup\/[\w-]+)/ },
  // Webex: <site>.webex.com/meet/…, /join/…, /<site>/j.php…
  { host: /(^|\.)webex\.com$/, path: /^\/[^/]+/ },
  // Jitsi Meet (the public service) and 8x8
  { host: /^meet\.jit\.si$/, path: /^\/[^/]+/ },
  { host: /^8x8\.vc$/, path: /^\/[^/]+/ },
  // Whereby
  { host: /^(?:[\w-]+\.)?whereby\.com$/, path: /^\/[^/]+/ },
];
export function meetingHosts(): string[] {
  return (process.env.MEETING_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(h));
}
const LINK = /https:\/\/[^\s<>"'`()[\]{}]+/gi;
// The first link of a known meeting service in these texts, or null.
export function joinUrl(texts: (string | null | undefined)[], extra: string[] = meetingHosts()): string | null {
  for (const text of texts) {
    if (!text) continue;
    for (const match of text.replace(/&amp;/g, "&").matchAll(LINK)) {
      const raw = match[0].replace(/[.,;:!?]+$/, "");
      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        continue;
      }
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) continue;
      const host = parsed.hostname.toLowerCase();
      const known = MEETING_SERVICES.some((s) => s.host.test(host) && s.path.test(parsed.pathname)) || (extra.includes(host) && parsed.pathname.length > 1);
      if (known && parsed.href.length <= 1000) return parsed.href;
    }
  }
  return null;
}
// The text of an HTML document with its links' addresses.
export const stripHtml = (html: string) => html.replace(/<a\b[^>]*href="([^"]*)"[^>]*>/gi, " $1 ").replace(/<[^>]+>/g, " ");
