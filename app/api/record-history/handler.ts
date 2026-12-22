// A record's history (CRM, #1439/#1440): the entries stored with it –
// calls, meetings, notes and mails attached on purpose (lib/record-entries.ts) –
// and what else its History shows (lib/record-history.ts).
//   GET  ?page=P&row=R                      { entries, linked, tasks, lastContact, nextStep }
//   POST { action: "add", pageId, rowId, kind, at, text }
//   POST { action: "update", pageId, rowId, entryId, at?, text? }
//   POST { action: "delete", pageId, rowId, entryId }
//   POST { action: "attachMail", pageId, rowId, card }   (lib/mail-card.ts)
// Live mails with the record's addresses never come here: the browser
// searches the mailboxes itself (components/mail/runtime.ts contactMails).
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, checkOrigin, requireUser } from "@/lib/auth";
import { allow } from "@/lib/action-limits";
import { withRequestLocale } from "@/lib/content-locale";
import { readJsonLimited } from "@/lib/request-body";
import { requireMailClient } from "@/lib/mail-client-config";
import { addRecordEntry, attachRecordMail, deleteRecordEntry, ENTRY_TEXT_MAX, updateRecordEntry } from "@/lib/record-entries";
import { recordHistory } from "@/lib/record-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "private, no-store" } };
const uuid = z.uuid();
const at = z.string().max(40);
const text = z.string().max(ENTRY_TEXT_MAX);
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), pageId: uuid, rowId: uuid, kind: z.enum(["call", "meeting", "note"]), at, text }).strict(),
  z.object({ action: z.literal("update"), pageId: uuid, rowId: uuid, entryId: uuid, at: at.optional(), text: text.optional() }).strict(),
  z.object({ action: z.literal("delete"), pageId: uuid, rowId: uuid, entryId: uuid }).strict(),
  z.object({ action: z.literal("attachMail"), pageId: uuid, rowId: uuid, card: z.record(z.string(), z.unknown()) }).strict(),
]);

function failure(e: unknown) {
  if (e instanceof z.ZodError || e instanceof SyntaxError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(e instanceof HttpError)) console.error(e);
  return NextResponse.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: e instanceof HttpError ? e.status : serverError(e) },
  );
}

export const GET = withRequestLocale(async (req: Request) => {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const pageId = uuid.parse(url.searchParams.get("page"));
    const rowId = uuid.parse(url.searchParams.get("row"));
    return NextResponse.json(await recordHistory(user, pageId, rowId), noStore);
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    if (!allow(`record-entries:${user.id}`, 120, 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
    const body = input.parse(await readJsonLimited(req, 32_768));
    switch (body.action) {
      case "add":
        return NextResponse.json(await addRecordEntry(user, body), noStore);
      case "update":
        return NextResponse.json(await updateRecordEntry(user, body), noStore);
      case "delete":
        return NextResponse.json(await deleteRecordEntry(user, body), noStore);
      case "attachMail":
        // Only from the mail client (the card comes from a mail in it).
        await requireMailClient(user);
        return NextResponse.json(await attachRecordMail(user, body), noStore);
    }
  } catch (e) {
    return failure(e);
  }
});
