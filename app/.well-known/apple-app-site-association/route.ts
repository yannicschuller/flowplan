import { appleAppSiteAssociationResponse } from "@/lib/app-site-links";

// Universal Links for the iPhone and iPad app (#972, lib/app-site-links.ts):
// only with APP_LINKS_IOS_APP_ID, 404 otherwise. Public, without sign-in.
export const dynamic = "force-dynamic";

export function GET() {
  return appleAppSiteAssociationResponse();
}
