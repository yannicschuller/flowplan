// Reading the chat (#951, lib/chat.ts) – writing goes through /api/command
// (chat.* actions). Everything as the signed-in person (or API token), with
// the space's rights; only full members of the workspace.
//
//   GET /api/chat/channels?workspace=&ids=   the conversations with unread counts (ids: only
//                                            these, and the order of all)
//   GET /api/chat/channel?id=                one conversation
//   GET /api/chat/messages?channel=&before=&after=&limit=
//                                            a page of messages (cursor: seq)
//   GET /api/chat/thread?message=            a message with its replies
//   GET /api/chat/pins?channel=              the pinned messages
//   GET /api/chat/search?workspace=&q=       messages with these words
//   GET /api/chat/scheduled?channel=         one's own messages sent later (lib/chat-extras.ts)
//   GET /api/chat/presence?workspace=&active=1  online, away, in a call, status of
//                                            the workspace's full members (lib/chat-presence.ts);
//                                            active=1: this tab is in use
//   POST /api/chat/presence?workspace=       this tab is in use (#1103), 204
//   GET /api/chat/status                     one's own status, do not disturb, quiet hours
//   GET /api/chat/retention?workspace=       how long the workspace keeps messages
//   GET /api/chat/typing?channel=            who is writing there now (lib/chat-typing.ts)
//   GET /api/chat/people?channel=            who is in the conversation, with its channel
//                                            admins (lib/chat-settings.ts)
//   GET /api/chat/export?channel=&format=md|json  the history as a file (lib/chat-settings.ts)
//   GET /api/chat/webhooks?channel=      the channel's incoming webhooks, for channel
//                                            admins (lib/chat-webhooks.ts)
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkOrigin, HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { withReadMemo } from "@/lib/read-memo";
import { CHANNELS_ASKED } from "@/lib/chat-client";
import { channelInfo, channelMessages, listChannels, pinnedMessages, searchChat, threadMessages } from "@/lib/chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "no-store" } };
const uuid = z.uuid();
const seq = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
type Context = { params: Promise<{ path: string[] }> };

const failed = (e: unknown) => {
  if (e instanceof z.ZodError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(e instanceof HttpError)) console.error(e);
  return NextResponse.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: e instanceof HttpError ? e.status : serverError(e) },
  );
};

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    const { path } = await params;
    if (path.join("/") !== "presence") throw new HttpError(404, "Nicht gefunden.");
    await (await import("@/lib/chat-presence")).workspaceActive(user, new URL(req.url).searchParams.get("workspace"));
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failed(e);
  }
});

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const { path } = await params;
    const url = new URL(req.url);
    const q = (name: string) => url.searchParams.get(name);
    if (path.join("/") === "export") {
      const file = await (await import("@/lib/chat-settings")).exportChannel(user, uuid.parse(q("channel")), z.enum(["md", "json"]).parse(q("format") ?? "md"));
      return new NextResponse(file.body, {
        headers: {
          "Content-Type": file.type,
          "Content-Disposition": `attachment; filename="${file.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const answer = await withReadMemo(async () => {
      switch (path.join("/")) {
        case "channels":
          return await listChannels(user, uuid.parse(q("workspace")), q("ids") === null ? undefined : z.array(uuid).max(CHANNELS_ASKED).parse(q("ids")!.split(",")));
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
        case "pins":
          return await pinnedMessages(user, uuid.parse(q("channel")));
        case "scheduled":
          return await (await import("@/lib/chat-extras")).scheduledMessages(user, uuid.parse(q("channel")));
        case "presence":
          return await (await import("@/lib/chat-presence")).workspacePresence(user, q("workspace"), { active: q("active") === "1" });
        case "status":
          // With the caller's own id: the desktop app's mail watch announces
          // mail only for the person signed in (docs/specs/mail.md "Desktop watch").
          return { ...(await (await import("@/lib/chat-presence")).ownStatus(user.id)), userId: user.id };
        case "typing":
          return await (await import("@/lib/chat-typing")).channelTyping(user, q("channel"));
        case "people":
          return await (await import("@/lib/chat-settings")).channelPeople(user, uuid.parse(q("channel")));
        case "webhooks":
          return await (await import("@/lib/chat-webhooks")).listWebhooks(user, uuid.parse(q("channel")));
        case "retention":
          return await (await import("@/lib/chat")).chatRetention(user, uuid.parse(q("workspace")));
        case "search":
          return await searchChat(user, uuid.parse(q("workspace")), z.string().max(500).parse(q("q") ?? ""));
        default:
          throw new HttpError(404, "Nicht gefunden.");
      }
    });
    return NextResponse.json(answer, noStore);
  } catch (e) {
    return failed(e);
  }
});
