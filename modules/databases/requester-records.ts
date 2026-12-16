// The part of the replies to requesters (#1093) that records, forms,
// workflows and the version cleanup need: the reply setting of a database,
// the requester addresses of a record, the known addresses, the record's
// thread and the retention. Cut out of modules/capture/requester-mail.ts, which
// re-exports these names and keeps sending replies and receiving answers: here,
// in databases, because documents, forms and workflows call it and capture
// imports them, so importing capture would close a cycle. The token of the
// inbound addresses (newInboundToken) and the inbound domain (inboundDomain)
// came along from modules/capture/inbound-mail.ts, which re-exports them.
import { storedObject } from "@/modules/shared/stored-object";
import { createHash, randomBytes } from "node:crypto";
import { all, nowText, one, run } from "@/modules/platform/db";
import { cellText } from "@/modules/shared/cell-text";
import { databaseSettings } from "./database-settings-store";
import { doneRule, isDone } from "@/modules/database-model/database-settings-schema";
import type { Field, Row } from "@/modules/shared/types";
import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";

// The review list of an inbound address is kept this many days.
export const INBOUND_REVIEW_DAYS = 14;
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

// The server's refusals (German; modules/i18n/i18n-errors.ts has the English).
export const REPLY_OFF = "Antworten an Anfragende sind für diesen Eintrag nicht eingeschaltet.";
export const REPLY_NO_REQUESTER = "Dieser Eintrag hat keine E-Mail-Adresse einer anfragenden Person.";
export const REPLY_NO_MAIL = "Für Antworten per E-Mail fehlt der Instanz der E-Mail-Versand (SMTP) oder die Eingangsdomain (INBOUND_MAIL_DOMAIN).";
export const REPLY_MENTIONS = "Antworten an Anfragende können keine Personen oder Seiten erwähnen – sie gehen nach außen.";
export const REPLY_TOO_MANY = "Zu viele Antworten per E-Mail in kurzer Zeit. Bitte später erneut versuchen.";
export const REPLY_RIGHTS = "Antworten an Anfragende darf nur, wer den Eintrag bearbeiten darf.";
export const REPLY_UNKNOWN =
  "Diese Adresse hat noch nicht an den E-Mail-Eingang geschrieben. Antworten gehen nur an Adressen, die geschrieben oder ein Formular der Datenbank abgeschickt haben.";

export type AddressRow = { id: string; workspace_id: string; page_id: string; token: string; senders: string; created_by: string; replies: number; replies_unknown: number; requester_field: string | null; secret: string };
export type Thread = { row_id: string; page_id: string; address_id: string | null; token: string | null; token_hash: string | null; solved_at: number | null; created_at: number };

export const tokenHash = (token: string) => createHash("sha256").update(`requester:${token}`).digest("hex");
export const fieldsOf = async (pageId: string): Promise<Field[]> =>
  JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]");
export const cellsOf = (row: Pick<Row, "cells">) => {
  const text = z.string().safeParse(row.cells);
  return storedObject.parse((text.success ? JSON.parse(text.data) : row.cells));
};

// 32 characters of a–z and 0–9 (160 bits): safe in a URL and in the local
// part of an e-mail address, which some servers lower-case.
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
export function newInboundToken() {
  const bytes = randomBytes(32);
  return Array.from(bytes, (b) => ALPHABET[b & 31]).join("");
}
export const inboundDomain = () => (process.env.INBOUND_MAIL_DOMAIN || "").trim().toLowerCase();

/* ---------- The setting and the requester property ---------- */

// The address that answers for a database: the first one with replies on
// whose requester property is (still) an e-mail property of it.
export async function replyConfig(pageId: string, fields?: Field[]) {
  const addresses = await all<AddressRow>("SELECT * FROM inbound_addresses WHERE page_id=? AND replies=1 ORDER BY created_at", pageId);
  if (!addresses.length) return null;
  const list = fields || (await fieldsOf(pageId));
  for (const address of addresses) {
    const field = list.find((f) => f.id === address.requester_field && f.type === "email");
    if (field) return { address, field };
  }
  return null;
}

// The addresses in the requester property: one or several (comma,
// semicolon or space), lower case, valid ones only, at most ten.
export function requesterAddresses(value: Row["cells"][string]): string[] {
  const text = Array.isArray(value) ? value.map((v) => cellText(v)).join(",") : cellText(value);
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((v) => v.trim().toLowerCase().replace(/^mailto:/, ""))
        .filter((v) => /^[^\s@<>"(),;:\\]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) && v.length <= 254),
    ),
  ].slice(0, 10);
}

/* ---------- Known addresses ---------- */

export type KnownSource = "mail" | "form" | "reply";
// Only a hash, bound to the database: the same address in two databases
// can't be linked by it.
export const knownHash = (pageId: string, address: string) => createHash("sha256").update(`requester-known:${pageId}:${address.trim().toLowerCase()}`).digest("hex");

// Notes addresses as known for a record (inside the caller's transaction).
export async function noteKnownRequesters(rowId: string, pageId: string, addressId: string | null, addresses: string[], source: KnownSource, now = Date.now()) {
  for (const address of new Set(addresses.map((a) => a.trim().toLowerCase()).filter(Boolean)))
    await run(
      "INSERT INTO requester_known(row_id,page_id,address_id,hash,source,at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      rowId,
      pageId,
      addressId,
      knownHash(pageId, address),
      source,
      now,
    );
}

// Replies sent before known addresses existed (requester_mails.recipients
// NULL): their recipients count as known – the requester property as it was
// after the last of them (its first change since, from the record's
// activity), else as it is.
async function legacyRecipients(rowId: string, fieldId: string, current: string[]) {
  const last = await one<{ at: number | null }>("SELECT MAX(at) at FROM requester_mails WHERE row_id=? AND direction='out' AND recipients IS NULL", rowId);
  if (last?.at === null || last?.at === undefined) return [];
  const change = await one<{ old_value: string | null }>(
    "SELECT old_value FROM row_activity WHERE row_id=? AND field_id=? AND kind='change' AND at>? ORDER BY at,id LIMIT 1",
    rowId,
    fieldId,
    Number(last.at),
  );
  if (!change) return current;
  let value: JsonValue = null;
  try {
    value = change.old_value ? JSON.parse(change.old_value) : null;
  } catch {}
  return requesterAddresses(value);
}

export type Recipients = { allowed: string[]; unknown: string[]; unknownAllowed: boolean };
// Which of a record's requester addresses a reply may go to: the known
// ones; with replies_unknown also the others (`unknown` names those, for
// the audit of the first reply to each).
export async function replyRecipients(row: Pick<Row, "id" | "page_id">, address: Pick<AddressRow, "id" | "replies_unknown">, fieldId: string, requesters: string[]): Promise<Recipients> {
  const legacy = new Set(await legacyRecipients(row.id, fieldId, requesters));
  const known: string[] = [];
  const unknown: string[] = [];
  for (const a of requesters) {
    const hit =
      legacy.has(a) ||
      !!(await one(
        "SELECT 1 FROM requester_known WHERE hash=? AND page_id=? AND (row_id=? OR (address_id=? AND source='mail')) LIMIT 1",
        knownHash(row.page_id, a),
        row.page_id,
        row.id,
        address.id,
      ));
    (hit ? known : unknown).push(a);
  }
  const unknownAllowed = !!Number(address.replies_unknown);
  return { allowed: unknownAllowed ? requesters : known, unknown, unknownAllowed };
}

/* ---------- The record's thread ---------- */

// The record's thread, made on first use (also for a record whose requester
// was typed in rather than mailed in); a cleared one gets a new token.
export async function ensureThread(rowId: string, pageId: string, addressId: string | null, now = Date.now()) {
  const existing = await one<Thread>("SELECT * FROM requester_threads WHERE row_id=?", rowId);
  if (existing?.token && existing.page_id === pageId) return existing;
  const token = newInboundToken().slice(0, 32);
  if (existing)
    await run("UPDATE requester_threads SET page_id=?,address_id=?,token=?,token_hash=?,solved_at=NULL WHERE row_id=?", pageId, addressId, token, tokenHash(token), rowId);
  else
    await run(
      "INSERT INTO requester_threads(row_id,page_id,address_id,token,token_hash,created_at) VALUES(?,?,?,?,?,?)",
      rowId,
      pageId,
      addressId,
      token,
      tokenHash(token),
      now,
    );
  return (await one<Thread>("SELECT * FROM requester_threads WHERE row_id=?", rowId))!;
}

/* ---------- Retention ---------- */

// The review list after INBOUND_REVIEW_DAYS; the sender counts after a day.
export async function pruneInboundReview(now = Date.now()) {
  await run("DELETE FROM inbound_review WHERE received_at<?", now - INBOUND_REVIEW_DAYS * DAY);
  await run("DELETE FROM inbound_sender_hits WHERE at<?", now - DAY);
}

// "Adressen von Anfragenden löschen": per database with
// requesterRetentionDays, records solved (its done rule) for that many days
// lose the requester address (the property), their reply token and the
// stored Message-IDs; the senders of received answers are blanked. Mails
// already sent stay sent. A record that is open again starts over.
export async function clearSolvedRequesters(now = Date.now()) {
  let cleared = 0;
  const databases = await all<{ page_id: string }>("SELECT DISTINCT page_id FROM requester_threads WHERE token IS NOT NULL");
  for (const { page_id: pageId } of databases) {
    const settings = await databaseSettings(pageId);
    const days = settings.requesterRetentionDays;
    if (!days) continue;
    const fields = await fieldsOf(pageId);
    const rule = doneRule(fields, settings);
    const fieldIds = new Set<string>();
    const config = await replyConfig(pageId, fields);
    if (config) fieldIds.add(config.field.id);
    for (const a of await all<{ requester_field: string | null }>("SELECT requester_field FROM inbound_addresses WHERE page_id=?", pageId))
      if (a.requester_field && fields.some((f) => f.id === a.requester_field && f.type === "email")) fieldIds.add(a.requester_field);
    const threads = await all<Thread>("SELECT * FROM requester_threads WHERE page_id=? AND token IS NOT NULL", pageId);
    for (const thread of threads) {
      const row = await one<Row>("SELECT * FROM rows WHERE id=? AND page_id=?", thread.row_id, pageId);
      if (!row) continue;
      const cells = cellsOf(row);
      if (!isDone(rule, cells)) {
        if (thread.solved_at) await run("UPDATE requester_threads SET solved_at=NULL WHERE row_id=?", thread.row_id);
        continue;
      }
      if (!thread.solved_at) {
        await run("UPDATE requester_threads SET solved_at=? WHERE row_id=?", now, thread.row_id);
        continue;
      }
      if (now - Number(thread.solved_at) < days * DAY) continue;
      let changed = false;
      for (const fid of fieldIds)
        if (cells[fid] !== undefined && cells[fid] !== null && cells[fid] !== "") {
          delete cells[fid];
          changed = true;
        }
      if (changed) await run("UPDATE rows SET cells=?,version=version+1,updated_at=? WHERE id=?", JSON.stringify(cells), nowText(), row.id);
      await run("UPDATE requester_threads SET token=NULL,token_hash=NULL WHERE row_id=?", row.id);
      await run("DELETE FROM requester_mails WHERE row_id=?", row.id);
      await run("DELETE FROM requester_known WHERE row_id=?", row.id);
      await run("UPDATE comments SET external_from=NULL,mail_original=NULL WHERE row_id=? AND kind='external_answer'", row.id);
      await run("DELETE FROM inbound_review WHERE row_id=?", row.id);
      cleared++;
    }
  }
  // Threads of records gone for good (not in the trash any more).
  await run(
    "DELETE FROM requester_threads WHERE created_at<? AND NOT EXISTS(SELECT 1 FROM rows WHERE rows.id=requester_threads.row_id) AND NOT EXISTS(SELECT 1 FROM row_trash WHERE row_trash.id=requester_threads.row_id)",
    now - 60 * DAY,
  );
  // Known addresses of records gone for good, or moved to another database.
  await run(
    "DELETE FROM requester_known WHERE at<? AND ((NOT EXISTS(SELECT 1 FROM rows WHERE rows.id=requester_known.row_id) AND NOT EXISTS(SELECT 1 FROM row_trash WHERE row_trash.id=requester_known.row_id)) OR EXISTS(SELECT 1 FROM rows WHERE rows.id=requester_known.row_id AND rows.page_id<>requester_known.page_id))",
    now - 60 * DAY,
  );
  return cleared;
}
