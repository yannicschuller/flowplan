import { connectedAppsOn, protectedResource } from "@/lib/oauth";

// Where /api/mcp says who signs people in for it (RFC 9728, #1862,
// lib/oauth.ts): at the address with its path and at the root. Public; 404
// while connecting apps is switched off.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = ((await params).path || []).join("/");
  if ((path && path !== "api/mcp") || !(await connectedAppsOn())) return Response.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return Response.json(protectedResource(), { headers: { "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" } });
}
