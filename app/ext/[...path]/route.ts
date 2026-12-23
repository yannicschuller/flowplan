// Flowlets (#1318, modules/flowlets/flowlets.ts): the files of a Flowlet's active
// version under /ext/<flowlet>/<version>/…, and the SDK under /ext/sdk/1/,
// each with a policy of its own (sandbox allow-scripts, nothing from
// elsewhere). The proxy gives these files no policy of its own (proxy.ts
// POLICY_EXCLUDED). A route of its own, as /drawio/ is: the frames load
// them by this path, also from FLOWPLAN_EXTENSION_ORIGIN.
import { extensionFileResponse } from "@/modules/flowlets/flowlet-drafts";

export const runtime = "nodejs";
type Context = { params: Promise<{ path: string[] }> };

export async function GET(request: Request, { params }: Context) {
  return extensionFileResponse(request, (await params).path || []);
}
export async function HEAD(request: Request, { params }: Context) {
  return extensionFileResponse(request, (await params).path || []);
}
