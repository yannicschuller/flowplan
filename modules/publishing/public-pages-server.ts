// Whether this request came in on the address for public pages
// (PUBLIC_PAGES_URL, #819, modules/publishing/public-pages.ts). The proxy sets the marker
// there and removes any a client sends elsewhere; the Host must match too.
import { headers } from "@/modules/platform/http-context";
import { onPublicHost, PUBLIC_HOST_HEADER } from "./public-pages";

export async function servedOnPublicHost() {
  const h = await headers();
  return h.get(PUBLIC_HOST_HEADER) === "1" && onPublicHost(h.get("host"));
}
