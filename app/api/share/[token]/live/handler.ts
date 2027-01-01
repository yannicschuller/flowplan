import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError } from "@/lib/auth";
import { watchPrefix } from "@/lib/document-live";
import { eventStream } from "@/lib/event-stream";
import { shareAccess } from "@/lib/share-presence";
import { shareCookieOf, withShareCookie } from "@/lib/share-access";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Push channel for guest editors: "check" when the page or record changed
// (members or other guests), "presence" when cursors moved. The link is
// checked again on every keepalive; a revoked link ends the stream.
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params,
      url = new URL(req.url);
    const pageId = z.uuid().parse(url.searchParams.get("pageId"));
    const rowId = url.searchParams.get("rowId") ? z.uuid().parse(url.searchParams.get("rowId")) : null;
    const clientId = z.uuid().parse(url.searchParams.get("client"));
    // Password and end date count on every keepalive too: a new password or
    // the link's end closes the stream.
    const unlock = shareCookieOf(req.headers);
    const check = async () => await withShareCookie(unlock, async () => await shareAccess(token, pageId, rowId));
    await check();
    return eventStream(
      req,
      ({ send, stop }) => {
        const unwatch = watchPrefix(pageId, rowId, clientId, send);
        const ping = setInterval(async () => {
          try {
            await check();
            send(": ping\n\n");
          } catch {
            try {
              send(`data: ${JSON.stringify({ type: "revoked" })}\n\n`);
            } catch {}
            stop();
          }
        }, 15_000);
        return () => {
          clearInterval(ping);
          unwatch();
        };
      },
      { headers: { "Referrer-Policy": "no-referrer" } },
    );
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 400;
    return NextResponse.json({ error: e instanceof HttpError ? e.message : "Ungültige Anfrage." }, { status });
  }
}
