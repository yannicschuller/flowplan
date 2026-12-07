// Reading the chat (#951, lib/chat.ts) – writing goes through /api/command
// (chat.* actions). Everything as the signed-in person (or API token), with
// the space's rights; only full members of the workspace.
//
//   GET /api/chat/channels?workspace=        the conversations with unread counts
//   GET /api/chat/channel?id=                one conversation
//   GET /api/chat/messages?channel=&before=&after=&limit=
//                                            a page of messages (cursor: seq)
//   GET /api/chat/thread?message=            a message with its replies
//   GET /api/chat/search?workspace=&q=       messages with these words
//   GET /api/chat/scheduled?channel=         one's own messages sent later (lib/chat-extras.ts)
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { withReadMemo } from "@/lib/read-memo";
import { channelInfo, channelMessages, listChannels, searchChat, threadMessages } from "@/lib/chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "no-store" } };
const uuid = z.uuid();
const seq = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
type Context = { params: Promise<{ path: string[] }> };

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const { path } = await params;
    const url = new URL(req.url);
    const q = (name: string) => url.searchParams.get(name);
    const answer = await withReadMemo(async () => {
      switch (path.join("/")) {
        case "channels":
          return await listChannels(user, uuid.parse(q("workspace")));
        case "channel":
          return await channelInfo(user, uuid.parse(q("id")));
        case "messages":
          return await channelMessages(user, {
            channelId: uuid.parse(q("channel")),
            before: q("before") === null ? undefined : seq.parse(q("before")),
            after: q("after") === null ? undefined : seq.parse(q("after")),
            limit: q("limit") === null ? undefined : z.coerce.number().int().min(1).max(100).parse(q("limit")),
          });
        case "thread":
          return await threadMessages(user, uuid.parse(q("message")));
        case "scheduled":
          return await (await import("@/lib/chat-extras")).scheduledMessages(user, uuid.parse(q("channel")));
        case "search":
          return await searchChat(user, uuid.parse(q("workspace")), z.string().max(500).parse(q("q") ?? ""));
        default:
          throw new HttpError(404, "Nicht gefunden.");
      }
    });
    return NextResponse.json(answer, noStore);
  } catch (e) {
    if (e instanceof z.ZodError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return NextResponse.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
