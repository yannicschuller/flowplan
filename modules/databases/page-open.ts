// Opening a database (#383 wave 3): its answer – thousands of records with
// their previews, roles and related data, serialised to some megabytes of
// JSON and hashed for its ETag – cost the request thread ~60 ms, the
// largest single piece of work of a busy instance. When a worker thread is
// free (modules/platform/worker-pool.ts offThread ifFree) it builds, serialises and
// hashes the answer there.
//
// The request thread first does what only it can or what writes, in the
// order pageContent() and withActivity() have it: who is on the page
// (modules/document-model/page-presence.ts keeps that in its memory), this person's presence,
// then the visit, the readers and following (modules/documents/page-activity.ts). The
// worker gets those and puts them where the request thread's own answer
// has them: the bytes and the ETag are exactly those of
// jsonWithTag(withActivity(pageData(…))) (tests/page-open.test.ts).
//
// Only database pages and only the opening (a visit): refreshes stay on
// the request thread, where their answer is kept for the cheap 304
// (modules/platform/kept-answers.ts). A journal lock or an encrypted space are built as
// before; no free thread, or work that would write on the way (a record
// preview made anew): the same function on the request thread. The links
// table of the backlinks, which typing elsewhere keeps marking, is brought
// up to date here first (modules/document-model/text-links.ts).
import { z } from "zod";
import { registeredPageDataReader, type PageDataSlot, type PageRowsOptions } from "@/modules/platform/page-data-reader";
import { requirePage } from "@/modules/workspaces/permissions";
import { notePresence, pagePresence } from "@/modules/document-model/page-presence";
import { withActivity } from "@/modules/document-model/page-activity";
import { lockingJournal } from "@/modules/page-locks/page-locks";
import { underProtection } from "@/modules/workspaces/lock-ancestors";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { contentTag } from "@/modules/platform/etag";
import { offThread } from "@/modules/platform/worker-pool";
import { drainTextLinks } from "@/modules/document-model/text-links";
import type { Identity } from "@/modules/shared/types";

// `body`: the JSON as UTF-8 – encoded in the worker, and moved to the
// request thread rather than copied (modules/platform/worker-pool.ts transferables).
export type OpenedDatabase = { body: Uint8Array; etag: string; rows: RowsKind | null };
// What the app's answer with `rows` holds (modules/databases/row-delta.ts), for its
// header X-Flowplan-Rows; null for the API's answer.
export type RowsKind = "all" | "delta" | "window";
type PageAnswer = Awaited<ReturnType<PageDataSlot["read"]>>;
type VisitedPage = Extract<Awaited<ReturnType<typeof withActivity>>, { following: boolean }>;
export function rowsKind(data: PageAnswer): RowsKind | null {
  if (!(z.util.isObject(data) || Array.isArray(data)) || !("rowsCursor" in data)) return null;
  return "rowsDelta" in data ? "delta" : "rowsPaged" in data ? "window" : "all";
}
// `present`: who is on the page; `activity`: the fields withActivity() adds.
// null: not the plain answer of a database after all.
// `rows`: the app's records (modules/databases/row-delta.ts), as the request asked.
export async function openedDatabaseJson(
  user: Identity,
  pageId: string,
  present: Awaited<ReturnType<typeof pagePresence>>,
  activity: Partial<Pick<VisitedPage, "sinceVisit" | "readers" | "following" | "followers">>,
  rows: PageRowsOptions = {},
): Promise<OpenedDatabase | null> {
  const data = await registeredPageDataReader()(user, pageId, { presence: false, ...rows });
  if (data.page.kind !== "database" || !("database" in data) || !("present" in data) || "locked" in data) return null;
  // An existing key keeps its place; the activity's come last, as with
  // withActivity()'s spread.
  data.present = present;
  const body = Buffer.from(JSON.stringify(Object.assign(data, activity)));
  return { body, etag: contentTag(body), rows: rowsKind(data) };
}

// The answer of opening the page with its ETag, or null: not a database
// (or not its plain answer) – the caller builds it as before.
export async function openDatabase(user: Identity, pageId: string, presence: boolean, rows: PageRowsOptions = {}): Promise<OpenedDatabase | null> {
  const page = await requirePage(user, pageId);
  // A protected database (#950) is built on the request thread, where its
  // opening keeps the space unlocked (modules/page-locks/protected-pages.ts).
  if (page.kind !== "database" || (await lockingJournal(user, page)) || (await isEncryptedPage(page)) || (await underProtection(page.id))) return null;
  const present = await pagePresence(pageId, Date.now(), user.id);
  if (presence) await notePresence(pageId, user.id);
  const { page: _page, ...activity } = await withActivity(user, { page }, true);
  // The backlinks' table brought up to date here (it writes; the worker
  // takes it as it is).
  await drainTextLinks();
  return await offThread("page.database", [user, pageId, present, activity, rows], () => openedDatabaseJson(user, pageId, present, activity, rows), { ifFree: true });
}
