// Opening a database (#383 wave 3): its answer – thousands of records with
// their previews, roles and related data, serialised to some megabytes of
// JSON and hashed for its ETag – cost the request thread ~60 ms, the
// largest single piece of work of a busy instance. When a worker thread is
// free (lib/worker-pool.ts offThread ifFree) it builds, serialises and
// hashes the answer there.
//
// The request thread first does what only it can or what writes, in the
// order pageContent() and withActivity() have it: who is on the page
// (lib/page-presence.ts keeps that in its memory), this person's presence,
// then the visit, the readers and following (lib/page-activity.ts). The
// worker gets those and puts them where the request thread's own answer
// has them: the bytes and the ETag are exactly those of
// jsonWithTag(withActivity(pageData(…))) (tests/page-open.test.ts).
//
// Only database pages and only the opening (a visit): refreshes stay on
// the request thread, where their answer is kept for the cheap 304
// (lib/kept-answers.ts). A journal lock or an encrypted space are built as
// before; no free thread, or work that would write on the way: the same
// function on the request thread. The links table of the backlinks, which
// typing elsewhere keeps marking, is brought up to date here first
// (lib/text-links.ts); record previews the worker had to make are kept
// afterwards (lib/record-previews.ts, for every job lib/worker-pool.ts).
import { pageData, type PageRowsOptions } from "./api";
import { requirePage } from "./permissions";
import { notePresence, pagePresence } from "./page-presence";
import { withActivity } from "./page-activity";
import { lockingJournal } from "./journal-extras";
import { underProtection } from "./protected-pages";
import { isEncryptedPage } from "./e2ee-server";
import { contentTag } from "./etag";
import { offThread } from "./worker-pool";
import { refreshTextLinks } from "./text-links";
import type { Identity } from "./types";

// `body`: the JSON as UTF-8 – encoded in the worker, and moved to the
// request thread rather than copied (lib/worker-pool.ts transferables).
export type OpenedDatabase = { body: Uint8Array; etag: string; rows: RowsKind | null };
// What the app's answer with `rows` holds (lib/row-delta.ts), for its
// header X-Flowplan-Rows; null for the API's answer.
export type RowsKind = "all" | "delta" | "window" | "none";
export function rowsKind(data: unknown): RowsKind | null {
  if (!data || typeof data !== "object") return null;
  // A document without the text the tab has (lib/text-since.ts) is a part, and
  // so is one whose text its editor has (PageRowsOptions.haveText).
  if (("textTag" in data && !("html" in data)) || "textLeftOut" in data) return "delta";
  if ("rowsOmitted" in data) return "none";
  if (!("rowsCursor" in data)) return null;
  // Every record, but not those of a related database the tab has: a part
  // of the page as well, not one to keep for offline use.
  const { related = {}, relatedTags = {} } = data as { related?: object; relatedTags?: object };
  const part = Object.keys(relatedTags).some((id) => !(id in related));
  return "rowsDelta" in data ? "delta" : "rowsPaged" in data ? "window" : part ? "delta" : "all";
}
// `present`: who is on the page; `activity`: the fields withActivity() adds.
// null: not the plain answer of a database after all.
// `rows`: the app's records (lib/row-delta.ts), as the request asked.
export async function openedDatabaseJson(user: Identity, pageId: string, present: unknown, activity: Record<string, unknown>, rows: PageRowsOptions = {}): Promise<OpenedDatabase | null> {
  const data = (await pageData(user, pageId, { presence: false, ...rows })) as Record<string, unknown> & { page: { kind: string } };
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
  // opening keeps the space unlocked (lib/protected-pages.ts).
  if (page.kind !== "database" || (await lockingJournal(user, page)) || (await isEncryptedPage(page)) || (await underProtection(page.id))) return null;
  const present = await pagePresence(pageId, Date.now(), user.id);
  if (presence) await notePresence(pageId, user.id);
  const { page: _page, ...activity } = (await withActivity(user, { page }, true)) as Record<string, unknown>;
  // The backlinks' table brought up to date here (it writes; the worker
  // takes it as it is).
  await refreshTextLinks();
  return await offThread("page.database", [user, pageId, present, activity, rows], () => openedDatabaseJson(user, pageId, present, activity, rows), { ifFree: true });
}
