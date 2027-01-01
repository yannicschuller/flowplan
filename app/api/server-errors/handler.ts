import { NextResponse } from "next/server";
import { metricsAuthorized } from "@/lib/instance-ops";
import { hoursParam, serverErrors } from "@/lib/server-errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The collected server errors for an outside monitoring tool, enabled with
// FLOWPLAN_METRICS_TOKEN like /api/metrics. Read-only; what leaves the
// instance is decided in lib/server-errors.ts.
export async function GET(request: Request) {
  const authorized = metricsAuthorized(request.headers.get("authorization"));
  if (authorized === null)
    return NextResponse.json(
      { error: "Metriken sind nicht aktiviert." },
      { status: 404 },
    );
  if (!authorized)
    return NextResponse.json(
      { error: "Ungültiges Metrik-Token." },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
  const noStore = { "Cache-Control": "no-store" };
  const hours = hoursParam(new URL(request.url).searchParams.get("hours"));
  if (hours === null)
    return NextResponse.json(
      { error: "Ungültiger Zeitraum." },
      { status: 400, headers: noStore },
    );
  return NextResponse.json(await serverErrors(hours), { headers: noStore });
}
