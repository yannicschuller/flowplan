// Which way a call's media travels, decided once when the call starts and
// kept on its row (calls.media_route, schema 191): a call never switches
// between the media server and peer to peer while it runs.
//
//   "livekit"  the instance has a media server (modules/instance/media-config.ts)
//              and the person who started the call may use it – their
//              limit `mediaServer` (modules/admin/user-limits.ts: own value, else
//              true wins among their groups, else CALLS_DEFAULT_MEDIA_SERVER,
//              default on; administrators always). Everyone in the call goes
//              through LiveKit, guests too.
//   "plan"     the instance has a media server, but the starter may not use
//              it (e.g. the free tier of a hosted instance): peer to peer
//              with the mesh's limits (modules/shared/limits.ts); recordings and
//              webinars are off, with the hint that they come with a plan
//              that includes the media server (the instance's "Mehr
//              Speicher oder KI?" link, moreLimitsUrl, when it has one).
//   "mesh"     no media server at the start: peer to peer.
//
// Who starts a scheduled meeting's call counts – the organizer when they
// start it, else whoever does. A row from before schema 191 (NULL) follows
// the instance's configuration, as calls did then. When the media server is
// gone (its variables removed) every call is peer to peer.
import { CALL_MAX_PEOPLE } from "@/modules/shared/limits";
import { callFeatures, mediaServerConfigured, type CallFeatures } from "@/modules/instance/media-config";

type Env = Record<string, string | undefined>;
export const MEDIA_ROUTES = ["livekit", "mesh", "plan"] as const;
export type MediaRoute = (typeof MEDIA_ROUTES)[number];

// The route of a call that starts now.
export const startRoute = (configured: boolean, starterMayUse: boolean): MediaRoute => (!configured ? "mesh" : starterMayUse ? "livekit" : "plan");
// The route of a running call, from its stored value.
export function routeOf(stored: string | null | undefined, configured: boolean): MediaRoute {
  if (!configured) return "mesh";
  return stored === "mesh" || stored === "plan" ? stored : "livekit";
}
export const routeOfRow = (row: { media_route?: string | null }, env: Env = process.env) => routeOf(row.media_route, mediaServerConfigured(env));
export const usesMediaServer = (route: MediaRoute) => route === "livekit";

// What one call offers: the instance's features with the media server, the
// mesh's without it. `plansUrl`: where a plan with the media server is to be
// had (only for "plan").
export function routeFeatures(route: MediaRoute, plansUrl: string | null = null, env: Env = process.env): CallFeatures {
  const instance = callFeatures(env);
  if (route === "livekit") return instance;
  return {
    mediaServer: false,
    maxPeople: CALL_MAX_PEOPLE,
    recording: false,
    breakouts: true,
    webinar: false,
    ...(route === "plan" && { plan: { url: plansUrl || null } }),
  };
}
export const routeMaxPeople = (row: { media_route?: string | null }, env: Env = process.env) => routeFeatures(routeOfRow(row, env), null, env).maxPeople;

// Whether calls this person starts may run over the media server.
export async function mayUseMediaServer(user: { id: string; isAdmin?: boolean | number | null }): Promise<boolean> {
  if (user.isAdmin) return true;
  const { effectiveUserLimits } = await import("@/modules/admin/user-limits");
  return (await effectiveUserLimits(user.id)).mediaServer;
}
// The features of a running call, with the instance's plans link.
export async function callFeaturesOf(row: { media_route?: string | null }): Promise<CallFeatures> {
  const route = routeOfRow(row);
  if (route !== "plan") return routeFeatures(route);
  const { instanceSettings } = await import("@/modules/instance/instance-settings");
  return routeFeatures(route, (await instanceSettings()).moreLimitsUrl || null);
}
