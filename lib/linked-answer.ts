// The answer of an embedded database (GET /api/pages/{id}/linked/{block}),
// which every document that shows one asks for again and again: with an ETag,
// and 304 before anything is built while nothing it was read from changed
// (lib/kept-answers.ts) – as the refresh of an open page.
import { contentLocale } from "./content-locale";
import { jsonWithTag } from "./etag";
import { keepAnswer, keptNotModified, trackedAnswer } from "./kept-answers";
import { linkedDatabaseData } from "./linked-databases";
import { notePresence } from "./page-presence";
import type { Identity } from "./types";

// `row`: the embed is in the content of this record of the host database.
export type LinkedPlace = { host: string; row?: string; block: string };

// The database each kept answer shows: a 304 keeps the person present on it
// as the full answer does.
const shown = new Map<string, string>();
const SHOWN_MAX = 5000;

export async function linkedAnswer(req: Request, user: Identity, { host, row, block }: LinkedPlace): Promise<Response> {
  const key = `linked\n${host}\n${row ?? ""}\n${block}\n${contentLocale()}\n${JSON.stringify(user)}`;
  const source = shown.get(key);
  const unchanged = source && keptNotModified(key, req.headers.get("if-none-match"));
  if (source && unchanged) {
    await notePresence(source, user.id);
    return unchanged;
  }
  const tracked = await trackedAnswer(() => linkedDatabaseData(user, host, block, row));
  shown.delete(key);
  shown.set(key, tracked.value.page.id);
  while (shown.size > SHOWN_MAX) shown.delete(shown.keys().next().value!);
  return keepAnswer(key, tracked, jsonWithTag(req, tracked.value));
}
