import { metricsAuthorized, prometheusMetrics } from "@/modules/admin/instance-ops";

// Prometheus scrape target, enabled with FLOWPLAN_METRICS_TOKEN.
export async function GET(request: Request) {
  const authorized = metricsAuthorized(request.headers.get("authorization"));
  if (authorized === null)
    return Response.json(
      { error: "Metriken sind nicht aktiviert." },
      { status: 404 },
    );
  if (!authorized)
    return Response.json(
      { error: "Ungültiges Metrik-Token." },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
  return new Response(await prometheusMetrics(), {
    headers: {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
