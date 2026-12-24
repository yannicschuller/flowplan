// Storage overview for admins: what lives in the local SQLite file (by kind
// of content), the uploads by media type, what is in the S3 bucket, and how
// many workspaces, pages, records … the instance holds.
import { AwsClient } from "aws4fetch";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { and, count, eq, gt, isNotNull, isNull, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { all, databaseBytes, STORED_CONTENTS, tableSizes } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { filesTable } from "@/modules/platform/db-schema/files";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { inlineMessagesTable } from "@/modules/platform/db-schema/inline-messages";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { publicationsTable } from "@/modules/platform/db-schema/publications";
import { rowSnapshotsTable } from "@/modules/platform/db-schema/row-snapshots";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { fileVersionUsage } from "./instance-ops";
import { storageConfig, storageStatus, uploadCacheStatus } from "@/modules/platform/storage";

const dataDir = () => resolve(/*turbopackIgnore: true*/ process.env.FLOWPLAN_DATA_DIR || "./data");
function fileSize(path: string) {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}
// COUNT(*) of a table's rows that match; 0 when the table cannot be read.
const countOf = async (table: PgTable, where?: SQL) => {
  try {
    return Number((await orm.select({ n: count() }).from(table).where(where))[0]?.n || 0);
  } catch {
    return 0;
  }
};
const p = pagesTable;

// Tables of the SQLite file grouped by what they hold.
const GROUPS: { key: string; label: string; match: (table: string) => boolean }[] = [
  { key: "documents", label: "Dokumente", match: (t) => t === "documents" || t === "row_documents" },
  {
    key: "databases",
    label: "Datenbanken und Einträge",
    match: (t) => t === "rows" || t === "databases" || t.startsWith("row_") || t.startsWith("relation"),
  },
  { key: "whiteboards", label: "Whiteboards", match: (t) => t.startsWith("whiteboard") },
  { key: "versions", label: "Versionen", match: (t) => t === "snapshots" || t === "row_snapshots" },
  { key: "comments", label: "Kommentare", match: (t) => t === "comments" || t.startsWith("inline_") },
  {
    key: "search",
    label: "Suchindex und Texterkennung",
    match: (t) => t.startsWith("search_") || t === "file_texts",
  },
  { key: "templates", label: "Vorlagen", match: (t) => t.startsWith("template") },
  { key: "avatars", label: "Profilbilder", match: (t) => t === "user_avatars" },
  {
    key: "log",
    label: "Protokoll und Benachrichtigungen",
    match: (t) => t === "audit" || t.startsWith("notification") || t.startsWith("push_"),
  },
];
// How many of the catch-all group's tables the usage card names.
export const OTHER_TABLES = 8;
// Snapshots are stored inside the version tables but are listed separately.
async function databaseBreakdown() {
  // dbstat missing (SQLite): the file size stays, without breakdown.
  const tables = await tableSizes();
  const groups = GROUPS.map((g) => ({ key: g.key, label: g.label, bytes: 0 }));
  const other = {
    key: "other",
    label: "Konten, Rechte und Verwaltung",
    bytes: 0,
  };
  const otherTables: { table: string; bytes: number }[] = [];
  for (const row of tables) {
    const index = GROUPS.findIndex((g) => g.match(String(row.table)));
    if (index >= 0) groups[index].bytes += Number(row.bytes);
    else {
      other.bytes += Number(row.bytes);
      otherTables.push({ table: String(row.table), bytes: Number(row.bytes) });
    }
  }
  // The catch-all group names its largest tables, so growth there can be
  // traced to the table (monitoring samples, sessions, sync state …).
  const largest = otherTables.filter((r) => r.bytes > 0).sort((a, b) => b.bytes - a.bytes).slice(0, OTHER_TABLES);
  return [...groups, largest.length ? { ...other, tables: largest } : other].filter((g) => g.bytes > 0).sort((a, b) => b.bytes - a.bytes);
}

const MEDIA = [
  { key: "images", label: "Bilder", test: (m: string) => m.startsWith("image/") },
  { key: "video", label: "Videos", test: (m: string) => m.startsWith("video/") },
  { key: "audio", label: "Audio", test: (m: string) => m.startsWith("audio/") },
  {
    key: "documents",
    label: "Dokumente (PDF, Office, Text)",
    test: (m: string) =>
      m === "application/pdf" ||
      m.startsWith("text/") ||
      /officedocument|msword|ms-excel|ms-powerpoint|opendocument|rtf/.test(m),
  },
];
function mediaKind(mime: string | null) {
  return MEDIA.find((m) => m.test(mime || ""))?.key || "other";
}
function emptyMedia() {
  return [
    ...MEDIA.map((m) => ({ key: m.key, label: m.label, files: 0, bytes: 0 })),
    { key: "other", label: "Sonstige Dateien", files: 0, bytes: 0 },
  ];
}

// Lists the bucket (up to 50 000 objects) below the instance prefix.
async function bucketContents() {
  const config = storageConfig();
  if (!config) return null;
  const aws = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: config.region,
    retries: 0,
  });
  const prefix = config.prefix ? `${config.prefix}/` : "";
  const objects: { key: string; size: number; modified: string }[] = [];
  const started = Date.now();
  let token = "",
    partial = false;
  for (let page = 0; ; page++) {
    if (page >= 50) {
      partial = true;
      break;
    }
    const url = new URL(`${config.endpoint}/${encodeURIComponent(config.bucket)}`);
    url.searchParams.set("list-type", "2");
    url.searchParams.set("max-keys", "1000");
    if (prefix) url.searchParams.set("prefix", prefix);
    if (token) url.searchParams.set("continuation-token", token);
    const response = await aws.fetch(url, { signal: AbortSignal.timeout(8000) });
    const body = await response.text();
    if (!response.ok) {
      const code = /<Code>([^<]+)<\/Code>/.exec(body)?.[1];
      throw new Error(code ? `${response.status} ${code}` : `HTTP ${response.status}`);
    }
    for (const match of body.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const part = match[1];
      objects.push({
        key: /<Key>([^<]*)<\/Key>/.exec(part)?.[1] || "",
        size: Number(/<Size>(\d+)<\/Size>/.exec(part)?.[1] || 0),
        modified: /<LastModified>([^<]+)<\/LastModified>/.exec(part)?.[1] || "",
      });
    }
    token = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(body)?.[1] || "";
    if (!token || !/<IsTruncated>true<\/IsTruncated>/.test(body)) break;
  }
  return { config, prefix, objects, partial, latencyMs: Date.now() - started };
}

type BackupStorage = { objects: number; bytes: number; lastModified: string | null };
export async function storageOverview() {
  const dir = dataDir();
  const files = await all<{ id: string; mime: string; size: number }>(
    // Every stored content by its key: the files and their earlier
    // versions (#1659, modules/file-versions/file-versions.ts).
    `SELECT id,mime,size FROM ${STORED_CONTENTS} c`,
  );
  const mimeById = new Map(files.map((f) => [f.id, f.mime || ""]));
  const local = emptyMedia();
  for (const f of files) {
    const bucket = local.find((m) => m.key === mediaKind(f.mime))!;
    bucket.files++;
    bucket.bytes += Number(f.size);
  }
  const pages = async (kind: string) => await countOf(p, and(isNull(p.deleted_at), eq(p.kind, kind)));
  const counts = {
    users: await countOf(usersTable, eq(usersTable.disabled, 0)),
    disabledUsers: await countOf(usersTable, eq(usersTable.disabled, 1)),
    sessions: await countOf(sessionsTable, gt(sessionsTable.expires, Date.now())),
    workspaces: await countOf(workspacesTable),
    spaces: await countOf(spacesTable, isNull(spacesTable.deleted_at)),
    documents: await countOf(p, and(isNull(p.deleted_at), eq(p.kind, "document"), isNull(p.journal_date))),
    databases: await pages("database"),
    whiteboards: await pages("whiteboard"),
    journals: await pages("journal"),
    journalDays: await countOf(p, and(isNull(p.deleted_at), isNotNull(p.journal_date))),
    trashedPages: await countOf(p, isNotNull(p.deleted_at)),
    rows: await countOf(rowsTable),
    files: await countOf(filesTable),
    comments: (await countOf(commentsTable)) + (await countOf(inlineMessagesTable, eq(inlineMessagesTable.deleted, 0))),
    versions: (await countOf(snapshotsTable)) + (await countOf(rowSnapshotsTable)),
    templates: await countOf(templatesTable),
    shareLinks: await countOf(shareLinksTable),
    publications: await countOf(publicationsTable),
    forms: await countOf(formsTable, eq(formsTable.enabled, 1)),
  };
  const wal = fileSize(resolve(dir, "flowplan.sqlite-wal"));

  let objectStorage:
    | { enabled: false }
    | {
        enabled: true;
        endpoint: string;
        bucket: string;
        prefix: string;
        reachable: boolean;
        error?: string;
        latencyMs?: number;
        pending: number;
        retrying: boolean;
        // S3_LOCAL_CACHE (or cluster mode): the uploads folder as a cache.
        cache: Awaited<ReturnType<typeof uploadCacheStatus>>;
        partial?: boolean;
        uploads?: { objects: number; bytes: number; byType: Awaited<ReturnType<typeof emptyMedia>> };
        missing?: number;
        orphans?: number;
        backup?: BackupStorage;
        other?: { objects: number; bytes: number };
      } = { enabled: false };
  const status = await storageStatus();
  const config = storageConfig();
  if (config) {
    let cache: Awaited<ReturnType<typeof uploadCacheStatus>>;
    try {
      cache = await uploadCacheStatus();
    } catch {
      cache = null;
    }
    const base = {
      enabled: true as const,
      endpoint: (() => {
        try {
          return new URL(config.endpoint).host;
        } catch {
          return config.endpoint;
        }
      })(),
      bucket: config.bucket,
      prefix: config.prefix,
      pending: status.enabled ? status.pending : 0,
      retrying: status.enabled ? status.failing : false,
      cache,
    };
    try {
      const listing = (await bucketContents())!;
      const uploadsPrefix = `${listing.prefix}uploads/`,
        dbPrefix = `${listing.prefix}db/`;
      const byType = emptyMedia();
      let uploadObjects = 0,
        uploadBytes = 0,
        orphans = 0;
      const stored = new Set<string>();
      const backup: BackupStorage = { objects: 0, bytes: 0, lastModified: null },
        other = { objects: 0, bytes: 0 };
      for (const object of listing.objects) {
        if (object.key.startsWith(uploadsPrefix)) {
          const id = object.key.slice(uploadsPrefix.length);
          stored.add(id);
          uploadObjects++;
          uploadBytes += object.size;
          const mime = mimeById.get(id);
          if (mime === undefined) orphans++;
          const bucket = byType.find((m) => m.key === mediaKind(mime || ""))!;
          bucket.files++;
          bucket.bytes += object.size;
        } else if (object.key.startsWith(dbPrefix)) {
          backup.objects++;
          backup.bytes += object.size;
          if (!backup.lastModified || object.modified > backup.lastModified)
            backup.lastModified = object.modified;
        } else {
          other.objects++;
          other.bytes += object.size;
        }
      }
      objectStorage = {
        ...base,
        reachable: true,
        latencyMs: listing.latencyMs,
        partial: listing.partial,
        uploads: { objects: uploadObjects, bytes: uploadBytes, byType },
        // Known files not (yet) in the bucket, and objects no file refers to.
        missing: listing.partial ? undefined : files.filter((f) => !stored.has(f.id)).length,
        orphans,
        backup,
        other,
      };
    } catch (error) {
      objectStorage = {
        ...base,
        reachable: false,
        error: error instanceof Error ? error.message : "Nicht erreichbar",
      };
    }
  }
  return {
    checkedAt: new Date().toISOString(),
    local: {
      databaseBytes: await databaseBytes(),
      walBytes: wal,
      database: await databaseBreakdown(),
      uploads: {
        files: files.length,
        bytes: files.reduce((sum, f) => sum + Number(f.size), 0),
        byType: local,
        // Of those, the earlier versions of files (#1659).
        versions: await fileVersionUsage(),
      },
    },
    objectStorage,
    counts,
  };
}
export type StorageOverview = Awaited<ReturnType<typeof storageOverview>>;
