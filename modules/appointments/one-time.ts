// One-time links (#1667): /book/link/<token> opens one appointment type for
// a single booking, until its end. Used up is not written down but follows
// from the bookings made through it (appt_bookings.link_id): a firm one uses
// it, a held one blocks it for as long as it is held, a cancelled one frees
// it again.
//
// Only the token's SHA-256 is stored: the address is shown once, when the
// link is made. Whoever reads the database cannot book with it. A link that
// is used, over, withdrawn or never was gives the same answer.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { all, audit, id as newId, lockFor, one, run, transaction } from "@/modules/platform/db";
import { publicBase } from "@/modules/publishing/public-pages";
import type { Identity } from "@/modules/shared/types";
import { fail, ownType, uuid } from "./own";
import { APPOINTMENT_LIMITS, type OneTimeLink } from "./shared";
import { offerOfType, type Offer } from "./store";

const DAY = 86_400_000;
type LinkRow = { id: string; type_id: string; token_hash: string; note: string; expires_at: number; created_at: number };
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const TAKES = "(b.state='confirmed' OR (b.state='held' AND b.hold_until>?))";

// In the transaction that books: one booking at a time per link, also when
// the type's people differ (each host has a turn of their own, ./free.ts).
export async function linkFree(linkId: string, now: number, except = ""): Promise<boolean> {
  await lockFor(`appointment-link:${linkId}`);
  return !!(await one("SELECT 1 FROM appt_links WHERE id=?", linkId)) && !(await one(`SELECT 1 FROM appt_bookings b WHERE b.link_id=? AND b.id<>? AND ${TAKES}`, linkId, except, now));
}
const tokenText = z.string().regex(/^[\w-]{40,50}$/);
export async function offerOfLink(token: Parameters<typeof tokenText.safeParse>[0], now: number): Promise<(Offer & { linkId: string }) | null> {
  const text = tokenText.safeParse(token);
  if (!text.success) return null;
  const link = await one<LinkRow>("SELECT * FROM appt_links WHERE token_hash=? AND expires_at>?", hashOf(text.data), now);
  if (!link || (await one(`SELECT 1 FROM appt_bookings b WHERE b.link_id=? AND ${TAKES}`, link.id, now))) return null;
  const offer = await offerOfType(link.type_id);
  return offer && { ...offer, linkId: link.id };
}

// ---- The links of a page ----

export async function ownLinks(pageId: string, now: number): Promise<OneTimeLink[]> {
  const rows = await all<LinkRow & { firm: number; held: number }>(
    `SELECT l.*,(SELECT COUNT(*) FROM appt_bookings b WHERE b.link_id=l.id AND b.state='confirmed') firm,(SELECT COUNT(*) FROM appt_bookings b WHERE b.link_id=l.id AND b.state='held' AND b.hold_until>?) held
     FROM appt_links l JOIN appt_types t ON t.id=l.type_id WHERE t.page_id=? ORDER BY l.created_at DESC,l.id LIMIT 500`,
    now,
    pageId,
  );
  return rows.map((l) => ({
    id: l.id,
    typeId: l.type_id,
    note: l.note,
    expires: Number(l.expires_at),
    state: Number(l.firm) ? "used" : Number(l.held) ? "held" : Number(l.expires_at) <= now ? "over" : "open",
  }));
}

const linkInput = z.object({ typeId: uuid, days: z.number().int().min(1).max(APPOINTMENT_LIMITS.linkDays).default(30), note: z.string().trim().max(120).default("") });
export async function createLink(user: Identity, input: Parameters<typeof linkInput.parse>[0], now = Date.now()) {
  const b = linkInput.parse(input);
  const type = await ownType(user, b.typeId);
  const open = await one<{ n: number }>("SELECT COUNT(*) n FROM appt_links WHERE type_id=? AND expires_at>?", type.id, now);
  if (Number(open?.n) >= APPOINTMENT_LIMITS.links) fail(400, "Mehr Einmal-Links passen nicht zu einer Terminart. Zieh erst welche zurück.");
  const id = newId(),
    token = randomBytes(32).toString("base64url"),
    expires = now + b.days * DAY;
  await run("INSERT INTO appt_links(id,type_id,token_hash,note,expires_at,created_at) VALUES(?,?,?,?,?,?)", id, type.id, hashOf(token), b.note, expires, now);
  await audit(user.id, "appointments.link", id, type.name);
  return { id, url: `${publicBase()}/book/link/${token}`, expires };
}
const deleteInput = z.object({ linkId: uuid });
// Withdrawn: nobody books with it any more, a time held through it is free
// again. What is booked stays booked.
export async function deleteLink(user: Identity, input: Parameters<typeof deleteInput.parse>[0]) {
  const { linkId } = deleteInput.parse(input);
  const link = await one<LinkRow>("SELECT * FROM appt_links WHERE id=?", linkId);
  if (!link) return fail(404, "Diesen Link gibt es nicht (mehr).");
  await ownType(user, link.type_id);
  await transaction(async () => {
    await lockFor(`appointment-link:${link.id}`);
    await run("DELETE FROM appt_bookings WHERE link_id=? AND state='held'", link.id);
    await run("DELETE FROM appt_links WHERE id=?", link.id);
  });
  await audit(user.id, "appointments.linkDelete", link.id, "");
  return { ok: true };
}
