import { exportRoute } from "@/lib/export-route";
import { storedExport } from "@/lib/stored-exports";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The file of an export made in the background (?id=<file>, the result of
// its job): for whoever exported it, once.
export const GET = exportRoute(async (user, query) => await storedExport(user.id, query.get("id")));
