// The meeting guests in a running call, as a source for
// modules/calls/extras.ts: who of them is in the call right now. Moved
// out of modules/calls/guest-call.ts (which registered it inline) so
// extras.ts can load it on first use without loading the whole guest
// call machinery.
import { and, asc, eq, gte } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { schedGuestsTable } from "@/modules/platform/db-schema/sched-guests";
import { registerCallExtras } from "./call-extras-registry";
import { mediaSchema, STALE_MS } from "./media-schema";

registerCallExtras("guests", {
  list: async (callId) =>
    (
      await orm
        .select({ id: schedGuestsTable.id, name: schedGuestsTable.name, media: schedGuestsTable.media, created_at: schedGuestsTable.created_at })
        .from(schedGuestsTable)
        .where(and(eq(schedGuestsTable.call_id, callId), eq(schedGuestsTable.state, "incall"), gte(schedGuestsTable.seen_at, Date.now() - STALE_MS)))
        .orderBy(asc(schedGuestsTable.created_at))
    ).map((g) => {
      let media = { mic: false, cam: false, screen: false };
      try {
        const parsed = mediaSchema.safeParse(JSON.parse(g.media || "null"));
        if (parsed.success) media = parsed.data;
      } catch {}
      return { id: g.id, name: g.name, media, joinedAt: Number(g.created_at) };
    }),
});
