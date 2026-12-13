import { and, eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { bibliographyTable } from "./db-schema/bibliography";
import { doiCacheTable } from "./db-schema/doi-cache";
import { HttpError } from "@/modules/platform/http-error";
import { requireMember } from "@/modules/workspaces/permissions";
import { safeFetch } from "@/modules/platform/safe-fetch";
import {
  normalizeDoi,
  sanitizeItem,
  suggestKey,
  uniqueKey,
  type CslItem,
} from "../document-model/citations";
import { addToBibliography } from "./bibliography-server";
import type { Identity } from "@/modules/shared/types";

export { addToBibliography, bibliography, importBibliography, removeFromBibliography } from "./bibliography-server";

// The workspace's bibliography storage is in
// modules/documents/bibliography-server.ts (re-exported above); here the
// resolved DOIs that fill it.
const DOI_CACHE_DAYS = 30;

// Metadata of a DOI as CSL-JSON (DOI content negotiation: Crossref,
// DataCite, mEDRA …), cached; only through the SSRF-safe fetch.
export async function resolveDoi(raw: Parameters<typeof normalizeDoi>[0], fetcher = safeFetch): Promise<Omit<CslItem, "id">> {
  const doi = normalizeDoi(raw);
  if (!doi) throw new HttpError(400, "Keine gültige DOI (z. B. 10.1000/xyz123).");
  const key = doi.toLowerCase();
  const [cached] = await orm.select({ item: doiCacheTable.item, fetched_at: doiCacheTable.fetched_at }).from(doiCacheTable).where(eq(doiCacheTable.doi, key)).limit(1);
  if (cached && cached.fetched_at > Date.now() - DOI_CACHE_DAYS * 86400000) return JSON.parse(cached.item);
  const response = await fetcher(`https://doi.org/${doi.split("/").map(encodeURIComponent).join("/")}`, {
    accept: "application/vnd.citationstyles.csl+json",
    maxBytes: 500_000,
    timeout: 10000,
  });
  if (response.status === 404) throw new HttpError(404, "Diese DOI ist nicht bekannt.");
  if (response.status !== 200 || !/json/i.test(response.type))
    throw new HttpError(502, "Die DOI konnte gerade nicht aufgelöst werden.", { service: "doi", host: "doi.org" });
  let item: CslItem | null = null;
  try {
    item = sanitizeItem(JSON.parse(response.body), "doi");
  } catch {
    item = null;
  }
  if (!item) throw new HttpError(502, "Die DOI-Daten sind unvollständig.", { service: "doi", host: "doi.org" });
  const { id: _, ...data } = { ...item, DOI: item.DOI || doi };
  await orm
    .insert(doiCacheTable)
    .values({ doi: key, item: JSON.stringify(data), fetched_at: Date.now() })
    .onConflictDoUpdate({ target: doiCacheTable.doi, set: { item: sql`excluded.item`, fetched_at: sql`excluded.fetched_at` } });
  return data;
}
// A resolved DOI in the bibliography: an existing entry with that DOI is
// reused, otherwise it gets a key like "mueller2021deep".
export async function bibliographyForDoi(user: Identity, workspaceId: string, data: Omit<CslItem, "id">) {
  await requireMember(user, workspaceId, "editor");
  const known = (await orm.select({ item: bibliographyTable.item }).from(bibliographyTable).where(eq(bibliographyTable.workspace_id, workspaceId)))
    .map((r): CslItem => JSON.parse(r.item))
    .find((item) => item.DOI && data.DOI && item.DOI.toLowerCase() === data.DOI.toLowerCase());
  if (known) return known;
  const key = await uniqueKey(suggestKey(data), async (k) =>
    (await orm.select({ x: sql`1` }).from(bibliographyTable).where(and(eq(bibliographyTable.workspace_id, workspaceId), eq(bibliographyTable.key, k))).limit(1)).length > 0,
  );
  return (await addToBibliography(user, workspaceId, [{ ...data, id: key }])).items[0];
}
