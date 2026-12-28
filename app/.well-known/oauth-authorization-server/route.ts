import { authorizationServer, connectedAppsOn } from "@/lib/oauth";

// How apps sign people in to Flowplan (RFC 8414, #1862, lib/oauth.ts).
// Public; 404 while connecting apps is switched off.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await connectedAppsOn())) return Response.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return Response.json(authorizationServer(), { headers: { "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } });
}
