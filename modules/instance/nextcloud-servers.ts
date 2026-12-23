import { isIP } from "node:net";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { privateAddress } from "@/modules/platform/ip-address";
import { securityEvent } from "@/modules/platform/security-recorder";
import { MAX_NEXTCLOUD_SERVERS, nextcloudServerOf } from "@/modules/shared/nextcloud-links";

export const nextcloudAllowPrivate = () => process.env.NEXTCLOUD_ALLOW_PRIVATE === "true";

// ---- The administrators' list -------------------------------------------

const isLocalName = (host: string) => host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal");
// Settings → Instance → Extensions & domains: the list as saved, normalised,
// or a 400 that names the entry. Internal addresses (private IP addresses,
// localhost) only with NEXTCLOUD_ALLOW_PRIVATE=true; a name that resolves
// to one is refused when it is fetched.
const serverEntries = z.array(z.string().max(300));
export function checkedNextcloudServers(input: Parameters<typeof serverEntries.parse>[0], allowPrivate = nextcloudAllowPrivate()): string[] {
  const list = serverEntries.max(MAX_NEXTCLOUD_SERVERS, ct(`Höchstens ${MAX_NEXTCLOUD_SERVERS} Nextcloud-Server.`, `At most ${MAX_NEXTCLOUD_SERVERS} Nextcloud servers.`)).parse(input);
  const out: string[] = [];
  for (const raw of list.map((entry) => entry.trim()).filter(Boolean)) {
    const server = nextcloudServerOf(raw);
    if (!server) throw new HttpError(400, ct(`„${raw}“ ist keine HTTPS-Adresse eines Nextcloud-Servers (ohne Zugangsdaten).`, `“${raw}” is not the HTTPS address of a Nextcloud server (without credentials).`));
    const host = new URL(server).hostname;
    if (!allowPrivate && ((isIP(host) && privateAddress(host)) || isLocalName(host))) {
      securityEvent("blocked.ssrf", { detail: host });
      throw new HttpError(400, ct(`„${raw}“ ist eine interne Adresse. Interne Server erlaubt NEXTCLOUD_ALLOW_PRIVATE=true.`, `“${raw}” is an internal address. NEXTCLOUD_ALLOW_PRIVATE=true allows internal servers.`));
    }
    if (!out.includes(server)) out.push(server);
  }
  return out;
}
