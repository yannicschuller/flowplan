// Sharing a laptop's screen to a room's display (#1477, modules/displays/share.ts):
// no account, no cookie. The code in the address is only filled in; the page
// uses it when the person goes on.
export const shareScreenPage = {
  head: () => ({ meta: [{ title: "Share screen" }, { name: "referrer", content: "no-referrer" }, { name: "robots", content: "noindex, nofollow" }] }),
  headers: () => ({ "Referrer-Policy": "no-referrer" }),
  preload: false,
}
// As typed ("7K4M 2QXP"): spaces and hyphens go.
export const shareCode = (typed: string) => (typed.split("/")[0] ?? "").replace(/%[0-9a-f]{2}|[^a-z0-9]/gi, "").slice(0, 8)
