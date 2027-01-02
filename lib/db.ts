import { registerStorageKick, setupStorage, stopStorage } from "./storage";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, statSync, unlinkSync } from "node:fs";
import { applyPendingRestore } from "./instance-restore-apply";
import { restorePendingIntoPostgres } from "./db-restore";
import { ensureCurrentPostgresSchema } from "./db-driver/pg-current";
import { clusterMode } from "./cluster/config";
import { deferRestoreToLeader } from "./cluster/duties";
import { restoreAtThisStart } from "./cluster/processes";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { flushRelationChanges } from "./relation-sync";
import { RECORD_WRITE, activityScope } from "./row-activity-context";
import type { Identity } from "./types";
import { notificationDefaults, notificationOn } from "./notification-kinds";
import { noteStatement, noteTransaction as noteTransactionMetric, runtimeMetricsOn } from "./runtime-metrics";
import { currentTx, dbContext, postgresUrl, readerThread } from "./db-driver/context";
import { closeDatabase, database } from "./db-driver";
import { dropSmallPictures } from "./small-picture-files";
// SQL that differs between SQLite and PostgreSQL (lib/db-driver/dialect.ts):
// `sql` is the dialect of this process, `nowText()` the CURRENT_TIMESTAMP text.
export { sql, nowText, daysAgoText } from "./db-driver/dialect";
const globalDb = globalThis as unknown as {
  flowplanDb?: DatabaseSync;
  flowplanSchema?: number;
  flowplanFinished?: DatabaseSync;
  flowplanRollback?: (() => void)[];
  flowplanWrites?: number;
};
// While an asynchronous transaction (lib/db-driver/sqlite.ts) holds the one
// SQLite connection, synchronous writes from elsewhere would land in it
// (and be rolled back with it): they are refused. Reads are allowed.
function outsideAsyncTransaction(write: boolean) {
  const active = dbContext.sqliteActive;
  if (!active || !write) return;
  const scope = dbContext.als.getStore();
  if (scope?.root === active && !scope.root.ended) return;
  throw new Error(
    "A synchronous database write ran while an asynchronous transaction holds the database. Use the asynchronous db (lib/db-driver) or keep the write out of the transaction.",
  );
}
// The schema this version of Flowplan writes, kept in the database file as
// PRAGMA user_version: a restore refuses a backup from a newer version
// (lib/setup-restore.ts); older ones are brought up to date by migrate().
// Raise it together with the "Schema NN" step at the end of migrate().
export const SCHEMA_VERSION = 227;
// Tables with an explicit insertion order (schema 94): `ORDER BY …,seq`
// (pages have one as well, filled by the trigger pages_created_at).
// Schema 97 (workflows): tables created with their seq column (and its
// trigger) in migrateWorkflows.
const WORKFLOW_SEQ_TABLES = ["workflow_events", "workflow_runs", "workflow_steps"] as const;
export const SEQ_TABLES = [
  "snapshots",
  "row_snapshots",
  "notifications",
  "favorites",
  "row_favorites",
  "capture_targets",
  "inline_messages",
  "files",
  "collections",
  "scim_users",
  "scim_groups",
  "mail_queue",
  "webhook_deliveries",
  "spaces",
] as const;
function migrate(d: DatabaseSync) {
  if (globalDb.flowplanSchema === SCHEMA_VERSION) return;
  // Columns change below: cached `SELECT *` statements would keep the old ones.
  forgetStatements(d);
  // One-time data steps done (lib/data-steps.ts).
  d.exec("CREATE TABLE IF NOT EXISTS data_migrations(name TEXT PRIMARY KEY,at INTEGER NOT NULL)");
  d.exec(`
    CREATE TABLE IF NOT EXISTS publications(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,include_children INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS publication_pages(root_id TEXT REFERENCES pages(id) ON DELETE CASCADE,page_id TEXT REFERENCES pages(id) ON DELETE CASCADE,PRIMARY KEY(root_id,page_id));
    CREATE TABLE IF NOT EXISTS row_documents(row_id TEXT PRIMARY KEY REFERENCES rows(id) ON DELETE CASCADE,state BLOB NOT NULL,html TEXT NOT NULL,generation TEXT NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS row_snapshots(id TEXT PRIMARY KEY,row_id TEXT REFERENCES rows(id) ON DELETE CASCADE,state BLOB NOT NULL,html TEXT NOT NULL,created_by TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS row_templates(id TEXT PRIMARY KEY,page_id TEXT REFERENCES pages(id) ON DELETE CASCADE,name TEXT NOT NULL,cells TEXT NOT NULL,html TEXT NOT NULL,is_default INTEGER DEFAULT 0,created_by TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS row_templates_page ON row_templates(page_id);
    CREATE INDEX IF NOT EXISTS row_snapshots_row ON row_snapshots(row_id);
  `);
  const templateColumns = d.prepare("PRAGMA table_info(templates)").all() as {
    name: string;
  }[];
  if (!templateColumns.some((c) => c.name === "visibility"))
    d.exec(
      "ALTER TABLE templates ADD COLUMN visibility TEXT NOT NULL DEFAULT 'workspace'",
    );
  const formColumns = d.prepare("PRAGMA table_info(forms)").all() as {
    name: string;
  }[];
  if (!formColumns.some((c) => c.name === "config"))
    d.exec("ALTER TABLE forms ADD COLUMN config TEXT NOT NULL DEFAULT '{}'");
  if (!templateColumns.some((c) => c.name === "version"))
    d.exec(
      "ALTER TABLE templates ADD COLUMN version INTEGER NOT NULL DEFAULT 1",
    );
  if (!templateColumns.some((c) => c.name === "deleted_at"))
    d.exec("ALTER TABLE templates ADD COLUMN deleted_at TEXT");
  d.exec(
    "CREATE TABLE IF NOT EXISTS template_files(id TEXT PRIMARY KEY,template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE,original_id TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,data BLOB NOT NULL,UNIQUE(template_id,original_id))",
  );
  d.exec(`
    CREATE TABLE IF NOT EXISTS push_subscriptions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,session_token TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE,endpoint TEXT UNIQUE NOT NULL,p256dh TEXT NOT NULL,auth TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS push_deliveries(id INTEGER PRIMARY KEY AUTOINCREMENT,notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,subscription_id TEXT NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,attempts INTEGER DEFAULT 0,available_at INTEGER DEFAULT 0,delivered_at INTEGER,last_error TEXT,UNIQUE(notification_id,subscription_id));
    CREATE TRIGGER IF NOT EXISTS queue_notification_push AFTER INSERT ON notifications BEGIN
      INSERT INTO push_deliveries(notification_id,subscription_id) SELECT NEW.id,s.id FROM push_subscriptions s JOIN sessions se ON se.token=s.session_token WHERE s.user_id=NEW.user_id AND se.expires>unixepoch()*1000;
    END;
  `);
  d.exec(`
    CREATE TABLE IF NOT EXISTS share_links(token TEXT PRIMARY KEY,root_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,name TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('viewer','commenter','editor')),include_children INTEGER DEFAULT 0,created_by TEXT REFERENCES users(id),created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS share_link_pages(token TEXT NOT NULL REFERENCES share_links(token) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,PRIMARY KEY(token,page_id));
    CREATE TABLE IF NOT EXISTS shared_comments(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT REFERENCES rows(id) ON DELETE CASCADE,name TEXT NOT NULL,body TEXT NOT NULL,resolved INTEGER DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS share_requests(token TEXT NOT NULL REFERENCES share_links(token) ON DELETE CASCADE,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS share_requests_token ON share_requests(token,created_at);
  `);
  d.exec(`
    CREATE TABLE IF NOT EXISTS two_way_relations(id TEXT PRIMARY KEY,left_page TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,left_field TEXT NOT NULL,right_page TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,right_field TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS relation_endpoints(page_id TEXT NOT NULL,field_id TEXT NOT NULL,pair_id TEXT NOT NULL REFERENCES two_way_relations(id) ON DELETE CASCADE,PRIMARY KEY(page_id,field_id));
    CREATE TABLE IF NOT EXISTS relation_initializations(pair_id TEXT PRIMARY KEY REFERENCES two_way_relations(id) ON DELETE CASCADE,reversed INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS relation_changes(row_id TEXT PRIMARY KEY,page_id TEXT NOT NULL,old_cells TEXT,new_cells TEXT,old_version INTEGER);
    CREATE TABLE IF NOT EXISTS relation_sync_control(id INTEGER PRIMARY KEY CHECK(id=1),syncing INTEGER NOT NULL DEFAULT 0);
    INSERT OR IGNORE INTO relation_sync_control(id) VALUES(1);
    CREATE TRIGGER IF NOT EXISTS relation_row_insert AFTER INSERT ON rows WHEN (SELECT syncing FROM relation_sync_control WHERE id=1)=0 AND EXISTS(SELECT 1 FROM relation_endpoints WHERE page_id=NEW.page_id) BEGIN
      INSERT INTO relation_changes VALUES(NEW.id,NEW.page_id,NULL,NEW.cells,NULL) ON CONFLICT(row_id) DO UPDATE SET new_cells=NEW.cells;
    END;
    CREATE TRIGGER IF NOT EXISTS relation_row_update AFTER UPDATE OF cells ON rows WHEN OLD.cells!=NEW.cells AND (SELECT syncing FROM relation_sync_control WHERE id=1)=0 AND EXISTS(SELECT 1 FROM relation_endpoints WHERE page_id=NEW.page_id) BEGIN
      INSERT INTO relation_changes VALUES(NEW.id,NEW.page_id,OLD.cells,NEW.cells,OLD.version) ON CONFLICT(row_id) DO UPDATE SET new_cells=NEW.cells;
    END;
    CREATE TRIGGER IF NOT EXISTS relation_row_delete AFTER DELETE ON rows WHEN (SELECT syncing FROM relation_sync_control WHERE id=1)=0 AND EXISTS(SELECT 1 FROM relation_endpoints WHERE page_id=OLD.page_id) BEGIN
      INSERT INTO relation_changes VALUES(OLD.id,OLD.page_id,OLD.cells,NULL,OLD.version) ON CONFLICT(row_id) DO UPDATE SET new_cells=NULL;
    END;
  `);
  const pageColumns = d.prepare("PRAGMA table_info(pages)").all() as {
    name: string;
  }[];
  if (!pageColumns.some((column) => column.name === "cover_position"))
    d.exec(
      "ALTER TABLE pages ADD COLUMN cover_position REAL NOT NULL DEFAULT 50",
    );
  if (!pageColumns.some((column) => column.name === "icon_size"))
    d.exec("ALTER TABLE pages ADD COLUMN icon_size TEXT NOT NULL DEFAULT ''");
  if (!pageColumns.some((column) => column.name === "journal_date"))
    d.exec("ALTER TABLE pages ADD COLUMN journal_date TEXT");
  d.exec(
    "CREATE INDEX IF NOT EXISTS pages_journal_days ON pages(parent_id,journal_date) WHERE journal_date IS NOT NULL",
  );
  const snapshotColumns = d.prepare("PRAGMA table_info(snapshots)").all() as {
    name: string;
  }[];
  if (!snapshotColumns.some((column) => column.name === "appearance"))
    d.exec("ALTER TABLE snapshots ADD COLUMN appearance TEXT");
  d.exec(`CREATE TRIGGER IF NOT EXISTS capture_snapshot_appearance AFTER INSERT ON snapshots WHEN NEW.appearance IS NULL BEGIN
    UPDATE snapshots SET appearance=(SELECT json_object('cover',cover,'coverPosition',cover_position) FROM pages WHERE id=NEW.page_id) WHERE id=NEW.id;
  END;`);
  const spaceColumns = d.prepare("PRAGMA table_info(spaces)").all() as {
    name: string;
  }[];
  if (!spaceColumns.some((column) => column.name === "deleted_at"))
    d.exec("ALTER TABLE spaces ADD COLUMN deleted_at TEXT");
  if (!spaceColumns.some((column) => column.name === "version"))
    d.exec("ALTER TABLE spaces ADD COLUMN version INTEGER NOT NULL DEFAULT 1");
  d.exec(`CREATE TABLE IF NOT EXISTS space_trash_pages(space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,PRIMARY KEY(space_id,page_id));
    CREATE TABLE IF NOT EXISTS pending_file_deletions(id TEXT PRIMARY KEY);`);
  if (!spaceColumns.some((column) => column.name === "icon_color"))
    d.exec(
      "ALTER TABLE spaces ADD COLUMN icon_color TEXT NOT NULL DEFAULT 'none'",
    );
  d.exec(`CREATE TABLE IF NOT EXISTS editor_presence(
    id TEXT UNIQUE NOT NULL,session_token TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE,
    client_id TEXT NOT NULL,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    row_id TEXT REFERENCES rows(id) ON DELETE CASCADE,generation TEXT NOT NULL,
    sequence INTEGER NOT NULL,cursor TEXT,seen INTEGER NOT NULL,PRIMARY KEY(session_token,client_id));
    CREATE INDEX IF NOT EXISTS editor_presence_scope ON editor_presence(page_id,row_id,generation,seen);`);
  d.exec(`CREATE TABLE IF NOT EXISTS inline_threads(
    id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    row_id TEXT REFERENCES rows(id) ON DELETE CASCADE,author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    anchor TEXT NOT NULL,resolved INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS inline_threads_document ON inline_threads(page_id,row_id);
    CREATE TABLE IF NOT EXISTS inline_messages(
    id TEXT PRIMARY KEY,thread_id TEXT NOT NULL REFERENCES inline_threads(id) ON DELETE CASCADE,
    author_id TEXT REFERENCES users(id) ON DELETE SET NULL,author_name TEXT NOT NULL,body TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,deleted INTEGER NOT NULL DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP,edited_at TEXT);
    CREATE INDEX IF NOT EXISTS inline_messages_thread ON inline_messages(thread_id,created_at);
    CREATE TABLE IF NOT EXISTS inline_reactions(
    message_id TEXT NOT NULL REFERENCES inline_messages(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,PRIMARY KEY(message_id,user_id,emoji));
    CREATE INDEX IF NOT EXISTS editor_presence_seen ON editor_presence(seen);`);
  if (
    !(
      d.prepare("PRAGMA table_info(inline_messages)").all() as {
        name: string;
      }[]
    ).some((c) => c.name === "imported_reactions")
  )
    d.exec(
      "ALTER TABLE inline_messages ADD COLUMN imported_reactions TEXT NOT NULL DEFAULT '[]'",
    );
  // Full-text search: triggers only queue changed pages/rows (see search-index.ts).
  // NOT EXISTS instead of OR IGNORE: an outer upsert would override the trigger's conflict policy.
  d.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(page_id UNINDEXED,row_id UNINDEXED,title,body,tokenize='trigram remove_diacritics 1');
    CREATE TABLE IF NOT EXISTS search_dirty(page_id TEXT NOT NULL,row_id TEXT NOT NULL DEFAULT '',PRIMARY KEY(page_id,row_id));
    CREATE TABLE IF NOT EXISTS search_state(id INTEGER PRIMARY KEY CHECK(id=1),built INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS search_page_insert AFTER INSERT ON pages BEGIN INSERT INTO search_dirty SELECT NEW.id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_page_update AFTER UPDATE OF title,deleted_at ON pages BEGIN INSERT INTO search_dirty SELECT NEW.id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_page_delete AFTER DELETE ON pages BEGIN INSERT INTO search_dirty SELECT OLD.id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_document_insert AFTER INSERT ON documents BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_document_update AFTER UPDATE OF html ON documents BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_row_insert AFTER INSERT ON rows BEGIN INSERT INTO search_dirty SELECT NEW.page_id,NEW.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS search_row_update AFTER UPDATE OF cells,content,page_id ON rows BEGIN INSERT INTO search_dirty SELECT OLD.page_id,OLD.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.page_id AND row_id=OLD.id); INSERT INTO search_dirty SELECT NEW.page_id,NEW.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS search_row_delete AFTER DELETE ON rows BEGIN INSERT INTO search_dirty SELECT OLD.page_id,OLD.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.page_id AND row_id=OLD.id); END;
    CREATE TRIGGER IF NOT EXISTS search_row_document_insert AFTER INSERT ON row_documents BEGIN INSERT INTO search_dirty SELECT r.page_id,r.id FROM rows r WHERE r.id=NEW.row_id AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=r.page_id AND row_id=r.id); END;
    CREATE TRIGGER IF NOT EXISTS search_row_document_update AFTER UPDATE OF html ON row_documents BEGIN INSERT INTO search_dirty SELECT r.page_id,r.id FROM rows r WHERE r.id=NEW.row_id AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=r.page_id AND row_id=r.id); END;
    CREATE TABLE IF NOT EXISTS search_meta(key TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS search_comment_insert AFTER INSERT ON comments BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'c:'||NEW.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id='c:'||NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS search_comment_update AFTER UPDATE OF body ON comments BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'c:'||NEW.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id='c:'||NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS search_comment_delete AFTER DELETE ON comments BEGIN INSERT INTO search_dirty SELECT OLD.page_id,'c:'||OLD.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.page_id AND row_id='c:'||OLD.id); END;
    CREATE TRIGGER IF NOT EXISTS search_message_insert AFTER INSERT ON inline_messages BEGIN INSERT INTO search_dirty SELECT t.page_id,'m:'||NEW.id FROM inline_threads t WHERE t.id=NEW.thread_id AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=t.page_id AND row_id='m:'||NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS search_message_update AFTER UPDATE OF body,deleted ON inline_messages BEGIN INSERT INTO search_dirty SELECT t.page_id,'m:'||NEW.id FROM inline_threads t WHERE t.id=NEW.thread_id AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=t.page_id AND row_id='m:'||NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS search_file_insert AFTER INSERT ON files WHEN NEW.page_id IS NOT NULL BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'f:'||NEW.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id='f:'||NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS search_file_delete AFTER DELETE ON files WHEN OLD.page_id IS NOT NULL BEGIN INSERT INTO search_dirty SELECT OLD.page_id,'f:'||OLD.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.page_id AND row_id='f:'||OLD.id); END;`);
  // The index finds an entry by page and key only by reading every entry
  // (both columns are UNINDEXED), which made refreshing N entries cost N
  // full scans. An index on its content table (c0 = page_id, c1 = row_id)
  // finds them directly; SQLite keeps it current with every change of the
  // index, also by older versions. Optional: a connection that forbids
  // changes to shadow tables (SQLITE_DBCONFIG_DEFENSIVE) falls back to the scan.
  try {
    d.exec("CREATE INDEX IF NOT EXISTS search_index_key ON search_index_content(c0,c1)");
  } catch {}
  // Personal reminders on date cells. The cell value stays untouched; the
  // worker re-arms a reminder whenever the observed date value changes.
  d.exec(`CREATE TABLE IF NOT EXISTS date_reminders(
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    row_id TEXT NOT NULL REFERENCES rows(id) ON DELETE CASCADE,
    field_id TEXT NOT NULL,offset_minutes INTEGER NOT NULL,time_zone TEXT NOT NULL,
    observed_value TEXT,armed_at INTEGER NOT NULL,fired_value TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(user_id,row_id,field_id));
    CREATE INDEX IF NOT EXISTS date_reminders_page ON date_reminders(page_id,user_id);`);
  if (
    !(
      d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]
    ).some((c) => c.name === "quota_mb")
  )
    d.exec("ALTER TABLE workspaces ADD COLUMN quota_mb INTEGER");
  // Limits per account (JSON, see lib/user-limits.ts).
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "limits"))
    d.exec("ALTER TABLE users ADD COLUMN limits TEXT");
  // The language chosen in the profile (NULL = from the browser).
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "language"))
    d.exec("ALTER TABLE users ADD COLUMN language TEXT");
  d.exec(`CREATE TABLE IF NOT EXISTS row_trash(
    id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,title TEXT NOT NULL,payload TEXT NOT NULL,deleted_by TEXT,
    deleted_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS row_trash_workspace ON row_trash(workspace_id,deleted_at);
    CREATE TABLE IF NOT EXISTS row_favorites(
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    row_id TEXT NOT NULL REFERENCES rows(id) ON DELETE CASCADE,
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    PRIMARY KEY(user_id,row_id));`);
  // Extracted text of PDF attachments for the search index.
  d.exec(`CREATE TABLE IF NOT EXISTS file_texts(
    file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    status TEXT NOT NULL,
    extracted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TRIGGER IF NOT EXISTS search_file_text AFTER INSERT ON file_texts BEGIN INSERT INTO search_dirty SELECT f.page_id,'f:'||f.id FROM files f WHERE f.id=NEW.file_id AND f.page_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=f.page_id AND row_id='f:'||f.id); END;`);
  // Files uploaded by guests through an editing share link.
  d.exec(`CREATE TABLE IF NOT EXISTS share_uploads(
    file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
    token TEXT NOT NULL,
    created_at INTEGER NOT NULL);`);
  // Template gallery category; visibility may also be 'instance' (admins).
  if (
    !(
      d.prepare("PRAGMA table_info(templates)").all() as { name: string }[]
    ).some((c) => c.name === "category")
  )
    d.exec(
      "ALTER TABLE templates ADD COLUMN category TEXT NOT NULL DEFAULT ''",
    );
  // Guests are members who only see pages and spaces shared with them.
  d.exec(`CREATE TABLE IF NOT EXISTS workspace_guests(
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY(workspace_id,user_id));`);
  if (
    !(d.prepare("PRAGMA table_info(invites)").all() as { name: string }[]).some(
      (c) => c.name === "guest",
    )
  )
    d.exec("ALTER TABLE invites ADD COLUMN guest INTEGER NOT NULL DEFAULT 0");
  // Whether an account's address is proven (confirmation link, an
  // administrator, the SSO provider): only then do invitations and shared
  // pages for that address reach it. Invitations also carry a secret link.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "email_verified")) {
    d.exec("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0");
    if (d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_accounts'").get())
      d.exec("UPDATE users SET email_verified=1 WHERE id IN (SELECT user_id FROM local_accounts WHERE email_verified=1)");
  }
  if (!(d.prepare("PRAGMA table_info(invites)").all() as { name: string }[]).some((c) => c.name === "token")) {
    d.exec("ALTER TABLE invites ADD COLUMN token TEXT");
    d.exec("CREATE UNIQUE INDEX IF NOT EXISTS invites_token ON invites(token)");
  }
  // When an invitation went out (shown in Settings → Members).
  if (!(d.prepare("PRAGMA table_info(invites)").all() as { name: string }[]).some((c) => c.name === "created_at"))
    d.exec("ALTER TABLE invites ADD COLUMN created_at INTEGER");
  // Pages shared with an e-mail address that has no account yet; applied
  // when the invitation is accepted (lib/page-share.ts, lib/auth.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS invite_grants(workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,email TEXT NOT NULL,resource_id TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('viewer','editor')),PRIMARY KEY(email,resource_id))`);
  d.exec(
    "CREATE TABLE IF NOT EXISTS instance_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
  );
  // Personal saved searches per workspace.
  d.exec(`CREATE TABLE IF NOT EXISTS saved_searches(
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    query TEXT NOT NULL,
    kind TEXT NOT NULL,
    space_id TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS saved_searches_user ON saved_searches(user_id,workspace_id);`);
  // Publication metadata and whether visitors may copy the publication.
  const publicationColumns = d
    .prepare("PRAGMA table_info(publications)")
    .all() as { name: string }[];
  for (const [column, type] of [
    ["published_at", "TEXT"],
    ["published_by", "TEXT"],
    ["allow_copy", "INTEGER NOT NULL DEFAULT 1"],
    // New sub-pages join the publication by themselves (lib/publication.ts).
    // Off for existing publications; an older version ignores the column
    // and only publishes the stored list (the safe side), so the schema
    // number stays.
    ["auto_children", "INTEGER NOT NULL DEFAULT 0"],
    // "Pfeil ↗ hinter Links zeigen" (#217, lib/external-link-icon-pref.ts):
    // the publisher's choice, taken at publishing and changeable in the
    // dialog. Existing publications keep the arrow they always showed; an
    // older version ignores the column, so the schema number stays.
    ["external_link_icon", "INTEGER NOT NULL DEFAULT 1"],
  ])
    if (!publicationColumns.some((c) => c.name === column))
      d.exec(`ALTER TABLE publications ADD COLUMN ${column} ${type}`);
  // Manual versions are kept; automatic ones follow the retention rules.
  if (
    !(
      d.prepare("PRAGMA table_info(snapshots)").all() as { name: string }[]
    ).some((c) => c.name === "kind")
  )
    d.exec(
      "ALTER TABLE snapshots ADD COLUMN kind TEXT NOT NULL DEFAULT 'auto'",
    );
  if (
    !(
      d.prepare("PRAGMA table_info(row_snapshots)").all() as { name: string }[]
    ).some((c) => c.name === "kind")
  )
    d.exec(
      "ALTER TABLE row_snapshots ADD COLUMN kind TEXT NOT NULL DEFAULT 'auto'",
    );
  const rowColumns = d.prepare("PRAGMA table_info(rows)").all() as {
    name: string;
  }[];
  // Record pages have their own icon and cover (image of the database page or color).
  for (const column of ["icon", "cover", "recurrence"])
    if (!rowColumns.some((c) => c.name === column))
      d.exec(`ALTER TABLE rows ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
  // Ticket numbers: every record gets the next number of its database when
  // it is created (any insert path), shown by an "ID" property as WEB-123.
  if (!rowColumns.some((c) => c.name === "number")) {
    d.exec("ALTER TABLE rows ADD COLUMN number INTEGER");
    d.exec(
      "UPDATE rows SET number=(SELECT count(*) FROM rows r2 WHERE r2.page_id=rows.page_id AND (r2.created_at<rows.created_at OR (r2.created_at=rows.created_at AND r2.rowid<=rows.rowid)))",
    );
  }
  // A counter per database, so numbers of deleted records are never reused.
  d.exec(`CREATE INDEX IF NOT EXISTS rows_number ON rows(page_id,number);
    CREATE TABLE IF NOT EXISTS row_counters(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,last INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS rows_number_counter AFTER INSERT ON rows WHEN NEW.number IS NULL BEGIN
      INSERT INTO row_counters(page_id,last) VALUES(NEW.page_id,(SELECT COALESCE(MAX(number),0) FROM rows WHERE page_id=NEW.page_id)) ON CONFLICT(page_id) DO NOTHING;
      UPDATE row_counters SET last=last+1 WHERE page_id=NEW.page_id;
      UPDATE rows SET number=(SELECT last FROM row_counters WHERE page_id=NEW.page_id) WHERE id=NEW.id;
    END;`);
  // Per record access: inherited, read-only or private, plus grants.
  if (!rowColumns.some((c) => c.name === "access"))
    d.exec(
      "ALTER TABLE rows ADD COLUMN access TEXT NOT NULL DEFAULT 'inherit'",
    );
  // Automations: overdue rules fire once per record and due date; the
  // status log records when records became done (sprint charts).
  d.exec(`CREATE TABLE IF NOT EXISTS automation_runs(automation_id TEXT NOT NULL,row_id TEXT NOT NULL,key TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(automation_id,row_id,key));
    CREATE TABLE IF NOT EXISTS row_status_log(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL,done INTEGER NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS row_status_log_page ON row_status_log(page_id,at);`);
  // Time tracking: entries per record and person; a running timer has no end.
  d.exec(`CREATE TABLE IF NOT EXISTS time_entries(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL,field_id TEXT NOT NULL,user_id TEXT NOT NULL,start INTEGER NOT NULL,end INTEGER,note TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS time_entries_row ON time_entries(row_id,start);
    CREATE INDEX IF NOT EXISTS time_entries_page ON time_entries(page_id,start);
    CREATE INDEX IF NOT EXISTS time_entries_running ON time_entries(user_id) WHERE end IS NULL;`);
  // CalDAV: two-way calendar sync per person and calendar view.
  d.exec(`CREATE TABLE IF NOT EXISTS caldav_accesses(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,view_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL);`);
  // Saved filters over all databases ("My tasks" → records).
  d.exec(`CREATE TABLE IF NOT EXISTS record_views(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,name TEXT NOT NULL,config TEXT NOT NULL,created_at INTEGER NOT NULL);`);
  // Where a person captures into per workspace (share, web clipper, quick capture).
  d.exec(`CREATE TABLE IF NOT EXISTS capture_targets(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,PRIMARY KEY(user_id,workspace_id));`);
  // The space new pages start in, per person and workspace (#1889,
  // lib/default-space.ts). An older version ignores the table.
  d.exec("CREATE TABLE IF NOT EXISTS default_spaces(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,PRIMARY KEY(user_id,workspace_id))");
  // Git connection: commits and pull requests linked to records.
  d.exec(`CREATE TABLE IF NOT EXISTS git_links(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL,kind TEXT NOT NULL,ref TEXT NOT NULL,title TEXT NOT NULL,url TEXT NOT NULL,author TEXT NOT NULL DEFAULT '',state TEXT NOT NULL DEFAULT '',at INTEGER NOT NULL,UNIQUE(row_id,url));`);
  // Optional database settings: done rule, workflow, automations, sprints,
  // time tracking, Git (lib/database-settings.ts).
  if (!(d.prepare("PRAGMA table_info(databases)").all() as { name: string }[]).some((c) => c.name === "settings"))
    d.exec("ALTER TABLE databases ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'");
  if (
    !(
      d.prepare("PRAGMA table_info(databases)").all() as { name: string }[]
    ).some((c) => c.name === "record_layout")
  )
    d.exec(
      "ALTER TABLE databases ADD COLUMN record_layout TEXT NOT NULL DEFAULT '{}'",
    );
  // Whiteboards: the board as Yjs state, plus who is looking at it where.
  d.exec(`CREATE TABLE IF NOT EXISTS whiteboards(
    page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
    state BLOB NOT NULL,
    generation TEXT NOT NULL,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS whiteboard_presence(
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    seen INTEGER NOT NULL,
    PRIMARY KEY(page_id,user_id));`);
  // Customer portal: a private link per form request, and the conversation
  // between the customer and the team. No foreign key on the record, so a
  // ticket comes back when its record is restored from the trash.
  d.exec(`CREATE TABLE IF NOT EXISTS tickets(token TEXT PRIMARY KEY,row_id TEXT NOT NULL UNIQUE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,email TEXT,locale TEXT NOT NULL DEFAULT 'de',created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS ticket_messages(id TEXT PRIMARY KEY,row_id TEXT NOT NULL,author_id TEXT,author_name TEXT NOT NULL DEFAULT '',body TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ticket_messages_row ON ticket_messages(row_id,created_at);`);
  d.exec(`CREATE TABLE IF NOT EXISTS share_live_requests(token TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS share_live_requests_token ON share_live_requests(token,created_at);`);
  // Per share link and document: the guest projection for live editing.
  d.exec(`CREATE TABLE IF NOT EXISTS share_live(
    key TEXT PRIMARY KEY,
    state BLOB NOT NULL,
    source_html TEXT NOT NULL,
    generation TEXT NOT NULL,
    pgen TEXT NOT NULL,
    updated_at INTEGER NOT NULL)`);
  d.exec(`CREATE TABLE IF NOT EXISTS row_grants(
    row_id TEXT NOT NULL REFERENCES rows(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL DEFAULT '',
    group_id TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL CHECK(role IN ('viewer','editor')),
    PRIMARY KEY(row_id,user_id,group_id))`);
  const notificationColumns = d
    .prepare("PRAGMA table_info(notifications)")
    .all() as { name: string }[];
  for (const column of ["row_id", "thread_id", "kind"])
    if (!notificationColumns.some((c) => c.name === column))
      d.exec(`ALTER TABLE notifications ADD COLUMN ${column} TEXT`);
  // Per person and kind: whether notifications reach the inbox and push.
  d.exec(`CREATE TABLE IF NOT EXISTS notification_prefs(
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    inbox INTEGER NOT NULL DEFAULT 1,
    push INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY(user_id,kind));
    -- Defaults per kind (lib/notification-kinds.ts), refreshed below.
    CREATE TABLE IF NOT EXISTS notification_defaults(kind TEXT PRIMARY KEY,inbox INTEGER NOT NULL,push INTEGER NOT NULL,email INTEGER NOT NULL);
    -- A notification for push only (notifications.push_only, added in
    -- migrateStudyReminders before anything is inserted) passes.
    DROP TRIGGER IF EXISTS notification_inbox_pref;
    CREATE TRIGGER notification_inbox_pref BEFORE INSERT ON notifications
    WHEN NOT (${notificationOn("inbox", "NEW.user_id", "NEW.kind")}) AND NEW.push_only IS NOT 1
    BEGIN SELECT RAISE(IGNORE); END;
    DROP TRIGGER IF EXISTS queue_notification_push;
    CREATE TRIGGER queue_notification_push AFTER INSERT ON notifications BEGIN
      INSERT INTO push_deliveries(notification_id,subscription_id) SELECT NEW.id,s.id FROM push_subscriptions s JOIN sessions se ON se.token=s.session_token WHERE s.user_id=NEW.user_id AND se.expires>unixepoch()*1000
      AND ${notificationOn("push", "NEW.user_id", "NEW.kind")};
    END;`);
  // Chat apps (lib/messengers.ts): a fourth channel per kind. A person's
  // rows saved before it existed keep NULL there, i.e. the default.
  if (!(d.prepare("PRAGMA table_info(notification_defaults)").all() as { name: string }[]).some((c) => c.name === "messenger"))
    d.exec("ALTER TABLE notification_defaults ADD COLUMN messenger INTEGER NOT NULL DEFAULT 0");
  if (!(d.prepare("PRAGMA table_info(notification_prefs)").all() as { name: string }[]).some((c) => c.name === "messenger"))
    d.exec("ALTER TABLE notification_prefs ADD COLUMN messenger INTEGER");
  for (const [kind, on] of Object.entries(notificationDefaults))
    d.prepare(
      "INSERT INTO notification_defaults(kind,inbox,push,email,messenger) VALUES(?,?,?,?,?) ON CONFLICT(kind) DO UPDATE SET inbox=excluded.inbox,push=excluded.push,email=excluded.email,messenger=excluded.messenger",
    ).run(kind, on.inbox ? 1 : 0, on.push ? 1 : 0, on.email ? 1 : 0, on.messenger ? 1 : 0);
  const flowColumns = d.prepare("PRAGMA table_info(oidc_flows)").all() as {
    name: string;
  }[];
  if (!flowColumns.some((c) => c.name === "return_to"))
    d.exec("ALTER TABLE oidc_flows ADD COLUMN return_to TEXT");
  // "Stay signed in on this device" through SSO: remembered for the callback.
  if (!flowColumns.some((c) => c.name === "remember"))
    d.exec("ALTER TABLE oidc_flows ADD COLUMN remember INTEGER NOT NULL DEFAULT 0");
  // Sessions: when they began, whether they slide while used ("stay signed
  // in"), whether SSO groups came with them, and the device for the list of
  // one's own sessions.
  const sessionColumns = (d.prepare("PRAGMA table_info(sessions)").all() as { name: string }[]).map((c) => c.name);
  for (const [name, type] of [
    ["created_at", "INTEGER"],
    ["remember", "INTEGER NOT NULL DEFAULT 0"],
    ["sso", "INTEGER NOT NULL DEFAULT 0"],
    ["last_seen", "INTEGER"],
    ["agent", "TEXT NOT NULL DEFAULT ''"],
    // When the person last proved who they are for this session (step-up,
    // lib/step-up.ts); an app hand-off carries the browser session's time.
    ["authenticated_at", "INTEGER"],
    // Sessions the sign-in through a reverse proxy created (lib/proxy-auth.ts):
    // the user name the proxy named, lowercase; NULL for every other session.
    // An older version ignores it (the session then lasts its normal time),
    // so the schema number stays.
    ["proxy_user", "TEXT"],
  ])
    if (!sessionColumns.includes(name)) d.exec(`ALTER TABLE sessions ADD COLUMN ${name} ${type}`);
  // Sessions of the desktop and mobile apps (#133): they stay signed in by
  // the app's own rules (lib/session-policy.ts). Sessions the apps signed in
  // with before are recognised by their user agent.
  if (!sessionColumns.includes("app")) {
    d.exec("ALTER TABLE sessions ADD COLUMN app INTEGER NOT NULL DEFAULT 0");
    d.exec("UPDATE sessions SET app=1,remember=1 WHERE agent LIKE '%FlowplanMobile/%' OR agent LIKE '%FlowplanDesktop/%'");
  }
  if (
    !(
      d.prepare("PRAGMA table_info(inline_messages)").all() as {
        name: string;
      }[]
    ).some((c) => c.name === "rich_body")
  )
    d.exec("ALTER TABLE inline_messages ADD COLUMN rich_body TEXT");
  const userColumns = d.prepare("PRAGMA table_info(users)").all() as {
    name: string;
  }[];
  if (!userColumns.some((c) => c.name === "avatar"))
    d.exec("ALTER TABLE users ADD COLUMN avatar TEXT");
  // Public demo accounts: when they end at the latest (null for real ones).
  if (!userColumns.some((c) => c.name === "demo_until"))
    d.exec("ALTER TABLE users ADD COLUMN demo_until INTEGER");
  d.exec(
    "CREATE TABLE IF NOT EXISTS demo_starts(address TEXT NOT NULL,at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS demo_starts_address ON demo_starts(address,at);",
  );
  // Instance-wide counters that outlive the rows they count (e.g. demos).
  d.exec(
    "CREATE TABLE IF NOT EXISTS counters(name TEXT PRIMARY KEY,value INTEGER NOT NULL DEFAULT 0); INSERT OR IGNORE INTO counters(name,value) SELECT 'demos_started',COUNT(*) FROM demo_starts;",
  );
  d.exec(
    "CREATE TABLE IF NOT EXISTS user_avatars(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,mime TEXT NOT NULL,data BLOB NOT NULL)",
  );
  // E-mail: queue, digest marker on notifications, e-mail channel per kind.
  d.exec(
    "CREATE TABLE IF NOT EXISTS mail_queue(id TEXT PRIMARY KEY,recipient TEXT NOT NULL,subject TEXT NOT NULL,text TEXT NOT NULL,html TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL,sent_at INTEGER,error TEXT); CREATE INDEX IF NOT EXISTS mail_queue_due ON mail_queue(sent_at,next_at);",
  );
  if (!(d.prepare("PRAGMA table_info(notifications)").all() as { name: string }[]).some((c) => c.name === "emailed_at"))
    d.exec("ALTER TABLE notifications ADD COLUMN emailed_at TEXT");
  if (!(d.prepare("PRAGMA table_info(notification_prefs)").all() as { name: string }[]).some((c) => c.name === "email"))
    d.exec("ALTER TABLE notification_prefs ADD COLUMN email INTEGER NOT NULL DEFAULT 1");
  // Calendar subscriptions, API tokens, webhooks, instance state.
  d.exec(`CREATE TABLE IF NOT EXISTS calendar_feeds(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,view_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS api_tokens(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,scope TEXT NOT NULL CHECK(scope IN ('read','write','clipper')),token_hash TEXT NOT NULL UNIQUE,prefix TEXT NOT NULL,created_at INTEGER NOT NULL,last_used_at INTEGER,expires_at INTEGER);
    CREATE TABLE IF NOT EXISTS webhooks(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,url TEXT NOT NULL,events TEXT NOT NULL,page_id TEXT,secret TEXT NOT NULL,created_by TEXT,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS webhook_deliveries(id TEXT PRIMARY KEY,webhook_id TEXT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,body TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL,created_at INTEGER NOT NULL,delivered_at INTEGER,status INTEGER,error TEXT);
    CREATE INDEX IF NOT EXISTS webhook_deliveries_due ON webhook_deliveries(delivered_at,next_at);
    CREATE TABLE IF NOT EXISTS instance_state(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
  // Last sign-in, for inactive accounts in the administration.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "last_login_at"))
    d.exec("ALTER TABLE users ADD COLUMN last_login_at INTEGER");
  // Language of the last visit, for e-mails and push notifications.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "locale"))
    d.exec("ALTER TABLE users ADD COLUMN locale TEXT");
  // The short introduction after creating an account. Accounts that existed
  // before it was added count as introduced.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "onboarded_at")) {
    d.exec("ALTER TABLE users ADD COLUMN onboarded_at INTEGER");
    d.prepare("UPDATE users SET onboarded_at=?").run(Date.now());
  }
  // Journals: template, trackers, calendar link and PIN; values per day.
  d.exec(`CREATE TABLE IF NOT EXISTS journal_settings(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,template TEXT NOT NULL DEFAULT '',trackers TEXT NOT NULL DEFAULT '[]',lock_hash TEXT,ics_url TEXT);
    CREATE TABLE IF NOT EXISTS journal_entries(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,data TEXT NOT NULL DEFAULT '{}',place TEXT NOT NULL DEFAULT '',lat REAL,lon REAL,updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS journal_unlocks(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,until INTEGER NOT NULL,PRIMARY KEY(user_id,page_id));`);
  // Visits (with the text at that time), edits per person, followers.
  d.exec(`CREATE TABLE IF NOT EXISTS page_visits(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,seen_at INTEGER NOT NULL,html TEXT,PRIMARY KEY(user_id,page_id));
    CREATE INDEX IF NOT EXISTS page_visits_page ON page_visits(page_id,seen_at);
    CREATE TABLE IF NOT EXISTS page_edits(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,at INTEGER NOT NULL,PRIMARY KEY(page_id,user_id));
    CREATE TABLE IF NOT EXISTS page_follows(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,created_at INTEGER NOT NULL,PRIMARY KEY(user_id,page_id));`);
  // Tasks in documents (assignee, due date) and their morning reminders.
  d.exec(`CREATE TABLE IF NOT EXISTS doc_tasks(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL DEFAULT '',idx INTEGER NOT NULL,text TEXT NOT NULL,checked INTEGER NOT NULL DEFAULT 0,assignee TEXT,due TEXT,workspace_id TEXT NOT NULL,updated_by TEXT,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS doc_tasks_document ON doc_tasks(page_id,row_id);
    CREATE INDEX IF NOT EXISTS doc_tasks_assignee ON doc_tasks(workspace_id,assignee,checked);
    CREATE INDEX IF NOT EXISTS doc_tasks_due ON doc_tasks(due,checked);
    CREATE TABLE IF NOT EXISTS task_reminders(user_id TEXT NOT NULL,page_id TEXT NOT NULL,text TEXT NOT NULL,due TEXT NOT NULL,PRIMARY KEY(user_id,page_id,text,due));`);
  // Emoji reactions on page and record comments.
  d.exec(`CREATE TABLE IF NOT EXISTS comment_reactions(comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,emoji TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(comment_id,user_id,emoji));`);
  // Synced blocks: document pages outside the page tree, embedded elsewhere.
  if (!(d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).some((c) => c.name === "synced"))
    d.exec("ALTER TABLE pages ADD COLUMN synced INTEGER NOT NULL DEFAULT 0");
  // Journals: which parts the bar above a day shows (place, appointments).
  if (!(d.prepare("PRAGMA table_info(journal_settings)").all() as { name: string }[]).some((c) => c.name === "options"))
    d.exec("ALTER TABLE journal_settings ADD COLUMN options TEXT NOT NULL DEFAULT '{}'");
  // Sign-in without an identity provider: e-mail and password, passkeys.
  d.exec(`CREATE TABLE IF NOT EXISTS local_accounts(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,email TEXT NOT NULL UNIQUE COLLATE NOCASE,password_hash TEXT NOT NULL,is_admin INTEGER NOT NULL DEFAULT 0,email_verified INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS passkeys(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,public_key BLOB NOT NULL,counter INTEGER NOT NULL DEFAULT 0,transports TEXT NOT NULL DEFAULT '[]',name TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,last_used_at INTEGER);
    CREATE INDEX IF NOT EXISTS passkeys_user ON passkeys(user_id);
    CREATE TABLE IF NOT EXISTS auth_challenges(id TEXT PRIMARY KEY,challenge TEXT NOT NULL,user_id TEXT,kind TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS login_failures(key TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS login_failures_key ON login_failures(key,at);
    CREATE TABLE IF NOT EXISTS auth_tokens(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL,expires INTEGER NOT NULL);`);
  // Accounts registered while the instance sends e-mail confirm their
  // address before the first sign-in (older accounts are not affected).
  if (!(d.prepare("PRAGMA table_info(local_accounts)").all() as { name: string }[]).some((c) => c.name === "verify_required"))
    d.exec("ALTER TABLE local_accounts ADD COLUMN verify_required INTEGER NOT NULL DEFAULT 0");
  // The apps for iPhone, iPad and Android: one entry per installation and
  // account, bound to the sign-in session (signing out removes it). Its token
  // only reads the widget summary; push goes through push_subscriptions with
  // an "expo:" endpoint (lib/mobile-devices.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS mobile_devices(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,installation_id TEXT NOT NULL,session_token TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE,platform TEXT NOT NULL,name TEXT NOT NULL DEFAULT '',app_version TEXT NOT NULL DEFAULT '',token_hash TEXT NOT NULL UNIQUE,push_subscription_id TEXT REFERENCES push_subscriptions(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,last_seen_at INTEGER NOT NULL,UNIQUE(user_id,installation_id));`);
  // The device keys of the desktop and mobile apps (lib/app-devices.ts): a
  // password sign-in in the app lasts as long as the app's only with the key
  // its device registered at the first one (only the hash is kept).
  d.exec(`CREATE TABLE IF NOT EXISTS app_devices(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,device_id TEXT NOT NULL,secret_hash BLOB NOT NULL,created_at INTEGER NOT NULL,last_used_at INTEGER NOT NULL,PRIMARY KEY(user_id,device_id));`);
  // AI (lib/ai): settings of the instance and of each person, who may use
  // it, what the AI may read. API keys only sealed (lib/ai/secrets.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS ai_instance(id INTEGER PRIMARY KEY CHECK(id=1),config TEXT NOT NULL DEFAULT '{}',key_cipher TEXT,key_hint TEXT NOT NULL DEFAULT '',updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS ai_user_settings(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,config TEXT NOT NULL DEFAULT '{}',key_cipher TEXT,key_hint TEXT NOT NULL DEFAULT '',updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS ai_user_policy(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,allowed INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS ai_access_rules(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,target_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('workspace','space','page')),workspace_id TEXT NOT NULL,mode TEXT NOT NULL CHECK(mode IN ('include','exclude')),PRIMARY KEY(user_id,target_id));
    CREATE TABLE IF NOT EXISTS ai_blocks(target_id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('space','page')),workspace_id TEXT NOT NULL,created_by TEXT,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ai_blocks_workspace ON ai_blocks(workspace_id);`);
  // Several saved providers (#1912, lib/ai/saved-providers.ts): the active one
  // stays in the two rows above, as before; provider_id and provider_name are
  // its id and name in the list. The others are here (user_id NULL: the
  // instance's), each with its own sealed key. An older version ignores all
  // of it and goes on with the active one.
  for (const table of ["ai_instance", "ai_user_settings"]) {
    const columns = d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!columns.some((c) => c.name === "provider_id")) d.exec(`ALTER TABLE ${table} ADD COLUMN provider_id TEXT`);
    if (!columns.some((c) => c.name === "provider_name")) d.exec(`ALTER TABLE ${table} ADD COLUMN provider_name TEXT NOT NULL DEFAULT ''`);
  }
  d.exec(`CREATE TABLE IF NOT EXISTS ai_saved_providers(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL DEFAULT '',provider TEXT NOT NULL,key_cipher TEXT,key_hint TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ai_saved_providers_user ON ai_saved_providers(user_id);`);
  // Semantic search (lib/ai/semantic.ts): one vector per text chunk of a
  // page or record, made with the instance's embedding model. Only the hash
  // of the chunk is kept, never its text; changed pages and records are
  // marked like for the full-text index and embedded in the background.
  d.exec(`CREATE TABLE IF NOT EXISTS ai_embeddings(page_id TEXT NOT NULL,row_id TEXT NOT NULL DEFAULT '',chunk INTEGER NOT NULL,workspace_id TEXT NOT NULL,hash TEXT NOT NULL,model TEXT NOT NULL,vector BLOB NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(page_id,row_id,chunk));
    CREATE INDEX IF NOT EXISTS ai_embeddings_workspace ON ai_embeddings(workspace_id);
    CREATE TABLE IF NOT EXISTS ai_embed_dirty(page_id TEXT NOT NULL,row_id TEXT NOT NULL DEFAULT '',PRIMARY KEY(page_id,row_id));
    CREATE TABLE IF NOT EXISTS ai_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS ai_embed_page_update AFTER UPDATE OF title,deleted_at,parent_id,space_id ON pages BEGIN INSERT INTO ai_embed_dirty SELECT NEW.id,'' WHERE NOT EXISTS(SELECT 1 FROM ai_embed_dirty WHERE page_id=NEW.id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS ai_embed_page_delete AFTER DELETE ON pages BEGIN INSERT INTO ai_embed_dirty SELECT OLD.id,'' WHERE NOT EXISTS(SELECT 1 FROM ai_embed_dirty WHERE page_id=OLD.id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS ai_embed_document_insert AFTER INSERT ON documents BEGIN INSERT INTO ai_embed_dirty SELECT NEW.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM ai_embed_dirty WHERE page_id=NEW.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS ai_embed_document_update AFTER UPDATE OF html ON documents BEGIN INSERT INTO ai_embed_dirty SELECT NEW.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM ai_embed_dirty WHERE page_id=NEW.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS ai_embed_row_insert AFTER INSERT ON rows BEGIN INSERT INTO ai_embed_dirty SELECT NEW.page_id,NEW.id WHERE NOT EXISTS(SELECT 1 FROM ai_embed_dirty WHERE page_id=NEW.page_id AND row_id=NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS ai_embed_row_update AFTER UPDATE OF cells,content,page_id ON rows BEGIN INSERT INTO ai_embed_dirty SELECT OLD.page_id,OLD.id WHERE NOT EXISTS(SELECT 1 FROM ai_embed_dirty WHERE page_id=OLD.page_id AND row_id=OLD.id); INSERT INTO ai_embed_dirty SELECT NEW.page_id,NEW.id WHERE NOT EXISTS(SELECT 1 FROM ai_embed_dirty WHERE page_id=NEW.page_id AND row_id=NEW.id); END;
    CREATE TRIGGER IF NOT EXISTS ai_embed_row_delete AFTER DELETE ON rows BEGIN INSERT INTO ai_embed_dirty SELECT OLD.page_id,OLD.id WHERE NOT EXISTS(SELECT 1 FROM ai_embed_dirty WHERE page_id=OLD.page_id AND row_id=OLD.id); END;
    CREATE TRIGGER IF NOT EXISTS ai_embed_row_document AFTER UPDATE OF html ON row_documents BEGIN INSERT INTO ai_embed_dirty SELECT r.page_id,r.id FROM rows r WHERE r.id=NEW.row_id AND NOT EXISTS(SELECT 1 FROM ai_embed_dirty d WHERE d.page_id=r.page_id AND d.row_id=r.id); END;
    CREATE TRIGGER IF NOT EXISTS ai_embed_row_document_insert AFTER INSERT ON row_documents BEGIN INSERT INTO ai_embed_dirty SELECT r.page_id,r.id FROM rows r WHERE r.id=NEW.row_id AND NOT EXISTS(SELECT 1 FROM ai_embed_dirty d WHERE d.page_id=r.page_id AND d.row_id=r.id); END;`);
  // AI properties of databases (lib/ai/database.ts): when and with which
  // model a value was computed, the queue of cells to compute (by the person
  // who asked, or who switched on automatic updates) and records whose
  // inputs changed (only in databases with automatic AI properties).
  d.exec(`CREATE TABLE IF NOT EXISTS ai_cell_meta(row_id TEXT NOT NULL REFERENCES rows(id) ON DELETE CASCADE,field_id TEXT NOT NULL,page_id TEXT NOT NULL,model TEXT NOT NULL DEFAULT '',provider TEXT NOT NULL DEFAULT '',computed_at INTEGER NOT NULL,computed_by TEXT,input_hash TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'ok',PRIMARY KEY(row_id,field_id));
    CREATE INDEX IF NOT EXISTS ai_cell_meta_page ON ai_cell_meta(page_id);
    CREATE TABLE IF NOT EXISTS ai_cell_jobs(row_id TEXT NOT NULL REFERENCES rows(id) ON DELETE CASCADE,field_id TEXT NOT NULL,page_id TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,mode TEXT NOT NULL CHECK(mode IN ('compute','fill','auto')),queued_at INTEGER NOT NULL,next_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(row_id,field_id));
    CREATE INDEX IF NOT EXISTS ai_cell_jobs_next ON ai_cell_jobs(next_at);
    CREATE INDEX IF NOT EXISTS ai_cell_jobs_page ON ai_cell_jobs(page_id);
    CREATE TABLE IF NOT EXISTS ai_auto_dirty(row_id TEXT PRIMARY KEY,page_id TEXT NOT NULL,changed_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS ai_auto_row_insert AFTER INSERT ON rows WHEN EXISTS(SELECT 1 FROM databases WHERE page_id=NEW.page_id AND instr(fields,'"auto":true')>0) BEGIN DELETE FROM ai_auto_dirty WHERE row_id=NEW.id; INSERT INTO ai_auto_dirty VALUES(NEW.id,NEW.page_id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS ai_auto_row_update AFTER UPDATE OF cells,content ON rows WHEN EXISTS(SELECT 1 FROM databases WHERE page_id=NEW.page_id AND instr(fields,'"auto":true')>0) BEGIN DELETE FROM ai_auto_dirty WHERE row_id=NEW.id; INSERT INTO ai_auto_dirty VALUES(NEW.id,NEW.page_id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS ai_auto_row_document AFTER UPDATE OF html ON row_documents WHEN EXISTS(SELECT 1 FROM rows r JOIN databases d ON d.page_id=r.page_id WHERE r.id=NEW.row_id AND instr(d.fields,'"auto":true')>0) BEGIN DELETE FROM ai_auto_dirty WHERE row_id=NEW.row_id; INSERT INTO ai_auto_dirty SELECT r.id,r.page_id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER) FROM rows r WHERE r.id=NEW.row_id; END;`);
  // SSO groups mapped to workspace membership and workspace groups, and what
  // a mapping granted (target '' = membership, else the group's id), so that
  // memberships added by hand are never removed (lib/sso-mappings.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS sso_mappings(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,sso_group TEXT NOT NULL,role TEXT CHECK(role IS NULL OR role IN ('owner','editor','viewer')),group_id TEXT REFERENCES groups(id) ON DELETE CASCADE,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sso_mappings_workspace ON sso_mappings(workspace_id);
    CREATE TABLE IF NOT EXISTS sso_sources(workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,target TEXT NOT NULL,sso_group TEXT NOT NULL,PRIMARY KEY(workspace_id,user_id,target,sso_group));
    CREATE INDEX IF NOT EXISTS sso_sources_user ON sso_sources(user_id);`);
  // Links with their own permissions and publications: optional password
  // (scrypt hash) and end (ms since epoch).
  for (const table of ["share_links", "publications"]) {
    const columns = d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!columns.some((c) => c.name === "password_hash")) d.exec(`ALTER TABLE ${table} ADD COLUMN password_hash TEXT`);
    if (!columns.some((c) => c.name === "expires_at")) d.exec(`ALTER TABLE ${table} ADD COLUMN expires_at INTEGER`);
  }
  // Two-factor sign-in with an authenticator app (lib/two-factor.ts): the
  // secret sealed with lib/secret-box.ts, the last accepted time step (no
  // code twice) and one-time recovery codes, stored as hashes.
  d.exec(`CREATE TABLE IF NOT EXISTS user_totp(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,secret TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,last_step INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,enabled_at INTEGER);
    CREATE TABLE IF NOT EXISTS recovery_codes(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,code_hash TEXT NOT NULL,used_at INTEGER,PRIMARY KEY(user_id,code_hash));`);
  // Passkeys sign in on their own; a code from the app after the passkey
  // only when the person turned that on.
  if (!(d.prepare("PRAGMA table_info(user_totp)").all() as { name: string }[]).some((c) => c.name === "after_passkey"))
    d.exec("ALTER TABLE user_totp ADD COLUMN after_passkey INTEGER NOT NULL DEFAULT 0");
  // Who wrote what: the person behind each editor session (Yjs client) of
  // a document, noted as their changes arrive (lib/document-authors.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS document_authors(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL DEFAULT '',generation TEXT NOT NULL,client_id INTEGER NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,at INTEGER NOT NULL,PRIMARY KEY(page_id,row_id,client_id));
    CREATE INDEX IF NOT EXISTS document_authors_user ON document_authors(user_id);`);
  // Citations: the workspace's bibliography (CSL-JSON items by citation
  // key) and resolved DOIs (lib/citations-server.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS bibliography(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,key TEXT NOT NULL,item TEXT NOT NULL,created_by TEXT,created_at INTEGER NOT NULL,UNIQUE(workspace_id,key));
    CREATE TABLE IF NOT EXISTS doi_cache(doi TEXT PRIMARY KEY,item TEXT NOT NULL,fetched_at INTEGER NOT NULL);`);
  // Git export of a space, set up by its owner (lib/space-git-export.ts):
  // the access token sealed with lib/secret-box.ts, the last run as JSON.
  // It ends with the owner's role: a new owner, a space in the trash, the
  // owner leaving the workspace or becoming a guest remove the row.
  d.exec(`CREATE TABLE IF NOT EXISTS space_git_exports(space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,url TEXT NOT NULL,branch TEXT NOT NULL,username TEXT NOT NULL,token TEXT NOT NULL,frequency TEXT NOT NULL CHECK(frequency IN ('daily','weekly')),history INTEGER NOT NULL DEFAULT 0,last_run TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS space_git_exports_user ON space_git_exports(user_id);
    CREATE TRIGGER IF NOT EXISTS space_git_owner AFTER UPDATE OF owner_id ON spaces WHEN OLD.owner_id IS NOT NEW.owner_id BEGIN DELETE FROM space_git_exports WHERE space_id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS space_git_trash AFTER UPDATE OF deleted_at ON spaces WHEN NEW.deleted_at IS NOT NULL BEGIN DELETE FROM space_git_exports WHERE space_id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS space_git_member AFTER DELETE ON members BEGIN DELETE FROM space_git_exports WHERE user_id=OLD.user_id AND space_id IN (SELECT id FROM spaces WHERE workspace_id=OLD.workspace_id); END;
    CREATE TRIGGER IF NOT EXISTS space_git_guest AFTER INSERT ON workspace_guests BEGIN DELETE FROM space_git_exports WHERE user_id=NEW.user_id AND space_id IN (SELECT id FROM spaces WHERE workspace_id=NEW.workspace_id); END;`);
  // Daily byte budgets of anonymous visitors (lib/anonymous-budget.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS anonymous_uploads(scope TEXT NOT NULL,bytes INTEGER NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS anonymous_uploads_scope ON anonymous_uploads(scope,at);`);
  // Page owners and review dates (lib/page-review.ts): who looks after a
  // page, when it is due for a review, how often, and which due date was
  // already announced to the owner. Repeating records (lib/repeat-records.ts):
  // the rule that creates the next record once this one is done.
  {
    const columns = (d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).map((c) => c.name);
    if (!columns.includes("owner_id")) d.exec("ALTER TABLE pages ADD COLUMN owner_id TEXT");
    if (!columns.includes("review_at")) d.exec("ALTER TABLE pages ADD COLUMN review_at TEXT");
    if (!columns.includes("review_every_days")) d.exec("ALTER TABLE pages ADD COLUMN review_every_days INTEGER");
    if (!columns.includes("review_notified")) d.exec("ALTER TABLE pages ADD COLUMN review_notified TEXT");
    if (!(d.prepare("PRAGMA table_info(rows)").all() as { name: string }[]).some((c) => c.name === "repeat"))
      d.exec("ALTER TABLE rows ADD COLUMN repeat TEXT NOT NULL DEFAULT ''");
    d.exec("CREATE INDEX IF NOT EXISTS pages_review ON pages(review_at) WHERE review_at IS NOT NULL");
  }
  // Dashboard pages: their tiles as JSON (lib/dashboard-schema.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS dashboards(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,tiles TEXT NOT NULL DEFAULT '[]',updated_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
  // Form answers saved to continue later, per signed-in person (lib/forms.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS form_drafts(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,cells TEXT NOT NULL,page INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL,PRIMARY KEY(page_id,user_id));
    CREATE INDEX IF NOT EXISTS form_drafts_user ON form_drafts(user_id);`);
  // E-mail inbound capture (lib/inbound-mail.ts): addresses with their
  // target and allowed senders, the Message-IDs already stored, and the
  // deliveries of the last hour for the rate limit.
  d.exec(`CREATE TABLE IF NOT EXISTS inbound_addresses(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,label TEXT NOT NULL DEFAULT '',token TEXT UNIQUE NOT NULL,secret TEXT NOT NULL DEFAULT '',senders TEXT NOT NULL DEFAULT '[]',created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at INTEGER NOT NULL,last_received_at INTEGER,last_error TEXT,received INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS inbound_addresses_workspace ON inbound_addresses(workspace_id);
    CREATE TABLE IF NOT EXISTS inbound_messages(address_id TEXT NOT NULL REFERENCES inbound_addresses(id) ON DELETE CASCADE,message_id TEXT NOT NULL,page_id TEXT,row_id TEXT,received_at INTEGER NOT NULL,PRIMARY KEY(address_id,message_id));
    CREATE TABLE IF NOT EXISTS inbound_deliveries(address_id TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS inbound_deliveries_address ON inbound_deliveries(address_id,at);`);
  // Chat notifications of webhooks (lib/notification-templates.ts): the
  // format, message templates per event, settings (language, digest time,
  // Matrix room, Slack channel), sealed credentials (Matrix access token,
  // Slack bot token and signing secret), the local day of the last digest,
  // and Slack messages by ts so thread replies become record comments.
  {
    const columns = (d.prepare("PRAGMA table_info(webhooks)").all() as { name: string }[]).map((c) => c.name);
    if (!columns.includes("format")) d.exec("ALTER TABLE webhooks ADD COLUMN format TEXT NOT NULL DEFAULT 'json'");
    if (!columns.includes("templates")) d.exec("ALTER TABLE webhooks ADD COLUMN templates TEXT NOT NULL DEFAULT '{}'");
    if (!columns.includes("config")) d.exec("ALTER TABLE webhooks ADD COLUMN config TEXT NOT NULL DEFAULT '{}'");
    if (!columns.includes("credentials")) d.exec("ALTER TABLE webhooks ADD COLUMN credentials TEXT");
    if (!columns.includes("digest_day")) d.exec("ALTER TABLE webhooks ADD COLUMN digest_day TEXT");
    d.exec(`CREATE TABLE IF NOT EXISTS webhook_messages(webhook_id TEXT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,ts TEXT NOT NULL,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT,created_at INTEGER NOT NULL,PRIMARY KEY(webhook_id,ts));`);
  }
  // GitHub/GitLab/Forgejo issue sync (lib/issue-sync.ts): connections of a
  // workspace (token and webhook secret sealed with lib/secret-box.ts), the
  // database ↔ repository mapping, one link per record and issue, pulled or
  // pushed comments and records waiting for a push.
  d.exec(`CREATE TABLE IF NOT EXISTS issue_connections(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,provider TEXT NOT NULL CHECK(provider IN ('github','gitlab','forgejo')),base_url TEXT NOT NULL DEFAULT '',repo TEXT NOT NULL DEFAULT '',token TEXT NOT NULL,hook_token TEXT NOT NULL UNIQUE,hook_secret TEXT NOT NULL,people TEXT NOT NULL DEFAULT '[]',state TEXT NOT NULL DEFAULT '{}',created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS issue_connections_workspace ON issue_connections(workspace_id);
    CREATE TABLE IF NOT EXISTS issue_sync_maps(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,connection_id TEXT NOT NULL REFERENCES issue_connections(id) ON DELETE CASCADE,repo TEXT NOT NULL,config TEXT NOT NULL,state TEXT NOT NULL DEFAULT '{}',created_by TEXT,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS issue_sync_maps_connection ON issue_sync_maps(connection_id);
    CREATE TABLE IF NOT EXISTS issue_links(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL UNIQUE,provider TEXT NOT NULL,repo TEXT NOT NULL,issue_id TEXT NOT NULL,number INTEGER NOT NULL,url TEXT NOT NULL,remote TEXT NOT NULL DEFAULT '{}',local_hash TEXT NOT NULL DEFAULT '',remote_updated INTEGER NOT NULL DEFAULT 0,synced_at INTEGER NOT NULL,UNIQUE(provider,repo,issue_id));
    CREATE INDEX IF NOT EXISTS issue_links_page ON issue_links(page_id);
    CREATE TABLE IF NOT EXISTS issue_comment_links(comment_id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,provider TEXT NOT NULL,repo TEXT NOT NULL,remote_id TEXT NOT NULL,UNIQUE(provider,repo,remote_id));
    CREATE TABLE IF NOT EXISTS issue_sync_queue(row_id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,at INTEGER NOT NULL);`);
  migrateIssueProviders(d);
  // Aliases of pages (lib/aliases.ts): a JSON array of other names, kept in
  // the search index next to the title.
  if (!(d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).some((c) => c.name === "aliases"))
    d.exec("ALTER TABLE pages ADD COLUMN aliases TEXT");
  d.exec(
    "CREATE TRIGGER IF NOT EXISTS search_page_aliases AFTER UPDATE OF aliases ON pages BEGIN INSERT INTO search_dirty SELECT NEW.id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.id AND row_id=''); END;",
  );
  // Weekly digest e-mail (lib/weekly-digest.ts): opt-in, AI summary opt-in,
  // the person's time zone and the local Monday last sent.
  d.exec(`CREATE TABLE IF NOT EXISTS weekly_digests(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,enabled INTEGER NOT NULL DEFAULT 0,ai_summary INTEGER NOT NULL DEFAULT 0,time_zone TEXT NOT NULL DEFAULT 'UTC',last_week TEXT,updated_at INTEGER NOT NULL);`);
  // Directory provisioning (lib/scim.ts, lib/ldap-auth.ts): SCIM bearer
  // tokens (hashes only), provisioned users and groups with their members,
  // the last SCIM requests, LDAP-linked accounts with their directory groups,
  // and status values such as the last LDAP sync.
  d.exec(`CREATE TABLE IF NOT EXISTS scim_tokens(id TEXT PRIMARY KEY,name TEXT NOT NULL,scope TEXT NOT NULL DEFAULT 'scim',token_hash TEXT UNIQUE NOT NULL,prefix TEXT NOT NULL,created_by TEXT,created_at INTEGER NOT NULL,last_used_at INTEGER);
    CREATE TABLE IF NOT EXISTS scim_users(id TEXT PRIMARY KEY,user_id TEXT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,user_name TEXT NOT NULL COLLATE NOCASE UNIQUE,external_id TEXT,given_name TEXT,family_name TEXT,display_name TEXT,version INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS scim_groups(id TEXT PRIMARY KEY,display_name TEXT NOT NULL COLLATE NOCASE UNIQUE,external_id TEXT,version INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS scim_group_members(group_id TEXT NOT NULL REFERENCES scim_groups(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(group_id,user_id));
    CREATE INDEX IF NOT EXISTS scim_group_members_user ON scim_group_members(user_id);
    CREATE TABLE IF NOT EXISTS scim_requests(id INTEGER PRIMARY KEY AUTOINCREMENT,at INTEGER NOT NULL,method TEXT NOT NULL,path TEXT NOT NULL,status INTEGER NOT NULL,token_id TEXT,detail TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS ldap_accounts(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,dn TEXT NOT NULL COLLATE NOCASE UNIQUE,username TEXT NOT NULL DEFAULT '',groups_json TEXT NOT NULL DEFAULT '[]',is_admin INTEGER NOT NULL DEFAULT 0,locked INTEGER NOT NULL DEFAULT 0,synced_at INTEGER,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS directory_status(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL);`);
  // Two-way sync with Google Calendar and Microsoft 365 (lib/calendar-sync.ts):
  // OAuth connections per person (sealed refresh token), sign-in flows in
  // progress, calendar ↔ database view mappings with their sync token or
  // delta link, and the event behind each synced record. Meeting notes
  // created from an appointment of a journal day (lib/meeting-notes.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS calendar_connections(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,provider TEXT NOT NULL,account TEXT NOT NULL DEFAULT '',refresh_token TEXT NOT NULL,access_token TEXT,access_expires INTEGER NOT NULL DEFAULT 0,last_error TEXT,created_at INTEGER NOT NULL,UNIQUE(user_id,provider,account));
    CREATE TABLE IF NOT EXISTS calendar_oauth_flows(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,provider TEXT NOT NULL,state TEXT NOT NULL,verifier TEXT NOT NULL,nonce TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS calendar_sync_mappings(id TEXT PRIMARY KEY,connection_id TEXT NOT NULL REFERENCES calendar_connections(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,view_id TEXT NOT NULL,calendar_id TEXT NOT NULL,calendar_name TEXT NOT NULL DEFAULT '',sync_token TEXT,last_sync_at INTEGER,last_error TEXT,failures INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,UNIQUE(user_id,page_id,view_id),UNIQUE(connection_id,calendar_id));
    CREATE INDEX IF NOT EXISTS calendar_sync_mappings_due ON calendar_sync_mappings(next_at);
    CREATE TABLE IF NOT EXISTS calendar_sync_items(mapping_id TEXT NOT NULL REFERENCES calendar_sync_mappings(id) ON DELETE CASCADE,row_id TEXT NOT NULL,event_id TEXT NOT NULL,hash TEXT NOT NULL,attendees TEXT NOT NULL DEFAULT '[]',synced_at INTEGER NOT NULL,PRIMARY KEY(mapping_id,row_id),UNIQUE(mapping_id,event_id));
    CREATE INDEX IF NOT EXISTS calendar_sync_items_row ON calendar_sync_items(row_id);
    CREATE TABLE IF NOT EXISTS meeting_notes(journal_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,event_key TEXT NOT NULL,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,created_by TEXT,created_at INTEGER NOT NULL,PRIMARY KEY(journal_id,event_key));`);
  {
    // Columns added after the first version of these tables.
    const columns = (d.prepare("PRAGMA table_info(calendar_sync_items)").all() as { name: string }[]).map((c) => c.name);
    if (!columns.includes("attendees")) d.exec("ALTER TABLE calendar_sync_items ADD COLUMN attendees TEXT NOT NULL DEFAULT '[]'");
  }
  // Time reports (lib/time-reports.ts): the billing status of each entry
  // (open, billed, unbillable), who billed it and when, hourly rates per
  // person or project of a workspace and the workspace's currency.
  {
    const columns = (d.prepare("PRAGMA table_info(time_entries)").all() as { name: string }[]).map((c) => c.name);
    if (!columns.includes("billing")) d.exec("ALTER TABLE time_entries ADD COLUMN billing TEXT NOT NULL DEFAULT 'open'");
    if (!columns.includes("billed_at")) d.exec("ALTER TABLE time_entries ADD COLUMN billed_at INTEGER");
    if (!columns.includes("billed_by")) d.exec("ALTER TABLE time_entries ADD COLUMN billed_by TEXT");
    // Schema 225 (#1774): who added the entry for someone else (null: the person themselves).
    if (!columns.includes("added_by")) d.exec("ALTER TABLE time_entries ADD COLUMN added_by TEXT");
    d.exec(`CREATE INDEX IF NOT EXISTS time_entries_user ON time_entries(user_id,start);
      CREATE TABLE IF NOT EXISTS time_rates(workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('person','project')),target_id TEXT NOT NULL,rate REAL NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(workspace_id,kind,target_id));
      CREATE TABLE IF NOT EXISTS time_billing(workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,currency TEXT NOT NULL DEFAULT 'EUR');`);
  }
  // Operations dashboard (lib/admin-ops.ts): refused requests by kind (swept
  // daily), the last run of background workers and the health alerts already
  // sent per event and day.
  d.exec(`CREATE TABLE IF NOT EXISTS ops_events(kind TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ops_events_kind ON ops_events(kind,at);
    CREATE TABLE IF NOT EXISTS ops_workers(name TEXT PRIMARY KEY,last_run INTEGER NOT NULL,last_error TEXT,error_at INTEGER);
    CREATE TABLE IF NOT EXISTS ops_alerts(event TEXT NOT NULL,day TEXT NOT NULL,sent_at INTEGER NOT NULL,status INTEGER,error TEXT,PRIMARY KEY(event,day));`);
  // Offline copies (lib/offline-changes.ts): when a page's content, a
  // record or its document last changed, so devices refresh only those.
  // Row '' stands for the page itself; offline_log notes when the log began.
  d.exec(`CREATE TABLE IF NOT EXISTS offline_changes(page_id TEXT NOT NULL,row_id TEXT NOT NULL DEFAULT '',at INTEGER NOT NULL,PRIMARY KEY(page_id,row_id));
    CREATE INDEX IF NOT EXISTS offline_changes_at ON offline_changes(at);
    CREATE TABLE IF NOT EXISTS offline_log(id INTEGER PRIMARY KEY CHECK(id=1),started INTEGER NOT NULL);
    INSERT OR IGNORE INTO offline_log VALUES(1,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER));
    CREATE TRIGGER IF NOT EXISTS offline_page_insert AFTER INSERT ON pages BEGIN DELETE FROM offline_changes WHERE page_id=NEW.id AND row_id=''; INSERT INTO offline_changes VALUES(NEW.id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_page_update AFTER UPDATE ON pages BEGIN DELETE FROM offline_changes WHERE page_id=NEW.id AND row_id=''; INSERT INTO offline_changes VALUES(NEW.id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_page_delete AFTER DELETE ON pages BEGIN DELETE FROM offline_changes WHERE page_id=OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS offline_document_insert AFTER INSERT ON documents BEGIN DELETE FROM offline_changes WHERE page_id=NEW.page_id AND row_id=''; INSERT INTO offline_changes VALUES(NEW.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_document_update AFTER UPDATE OF state,html ON documents BEGIN DELETE FROM offline_changes WHERE page_id=NEW.page_id AND row_id=''; INSERT INTO offline_changes VALUES(NEW.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_database_update AFTER UPDATE ON databases BEGIN DELETE FROM offline_changes WHERE page_id=NEW.page_id AND row_id=''; INSERT INTO offline_changes VALUES(NEW.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_dashboard_update AFTER UPDATE ON dashboards BEGIN DELETE FROM offline_changes WHERE page_id=NEW.page_id AND row_id=''; INSERT INTO offline_changes VALUES(NEW.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_row_insert AFTER INSERT ON rows BEGIN DELETE FROM offline_changes WHERE page_id=NEW.page_id AND row_id=NEW.id; INSERT INTO offline_changes VALUES(NEW.page_id,NEW.id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_row_update AFTER UPDATE ON rows BEGIN DELETE FROM offline_changes WHERE page_id=NEW.page_id AND row_id=NEW.id; INSERT INTO offline_changes VALUES(NEW.page_id,NEW.id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_row_move AFTER UPDATE OF page_id ON rows WHEN OLD.page_id IS NOT NEW.page_id BEGIN DELETE FROM offline_changes WHERE page_id=OLD.page_id AND row_id=OLD.id; DELETE FROM offline_changes WHERE page_id=OLD.page_id AND row_id=''; INSERT INTO offline_changes VALUES(OLD.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_row_delete AFTER DELETE ON rows BEGIN DELETE FROM offline_changes WHERE page_id=OLD.page_id AND row_id=OLD.id; DELETE FROM offline_changes WHERE page_id=OLD.page_id AND row_id=''; INSERT INTO offline_changes VALUES(OLD.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_row_document_insert AFTER INSERT ON row_documents BEGIN DELETE FROM offline_changes WHERE page_id=(SELECT page_id FROM rows WHERE id=NEW.row_id) AND row_id=NEW.row_id; INSERT INTO offline_changes SELECT r.page_id,r.id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER) FROM rows r WHERE r.id=NEW.row_id; END;
    CREATE TRIGGER IF NOT EXISTS offline_row_document_update AFTER UPDATE OF state,html ON row_documents BEGIN DELETE FROM offline_changes WHERE page_id=(SELECT page_id FROM rows WHERE id=NEW.row_id) AND row_id=NEW.row_id; INSERT INTO offline_changes SELECT r.page_id,r.id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER) FROM rows r WHERE r.id=NEW.row_id; END;
    CREATE TRIGGER IF NOT EXISTS offline_file_insert AFTER INSERT ON files WHEN NEW.page_id IS NOT NULL BEGIN DELETE FROM offline_changes WHERE page_id=NEW.page_id AND row_id=''; INSERT INTO offline_changes VALUES(NEW.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_file_delete AFTER DELETE ON files WHEN OLD.page_id IS NOT NULL BEGIN DELETE FROM offline_changes WHERE page_id=OLD.page_id AND row_id=''; INSERT INTO offline_changes VALUES(OLD.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_comment_insert AFTER INSERT ON comments BEGIN DELETE FROM offline_changes WHERE page_id=NEW.page_id AND row_id=''; INSERT INTO offline_changes VALUES(NEW.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_comment_update AFTER UPDATE ON comments BEGIN DELETE FROM offline_changes WHERE page_id=NEW.page_id AND row_id=''; INSERT INTO offline_changes VALUES(NEW.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;
    CREATE TRIGGER IF NOT EXISTS offline_comment_delete AFTER DELETE ON comments BEGIN DELETE FROM offline_changes WHERE page_id=OLD.page_id AND row_id=''; INSERT INTO offline_changes VALUES(OLD.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;`);
  // Own keyboard shortcuts per person (lib/user-shortcuts.ts): the actions
  // that differ from the defaults, as JSON.
  d.exec(`CREATE TABLE IF NOT EXISTS user_shortcuts(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,bindings TEXT NOT NULL DEFAULT '{}',updated_at INTEGER NOT NULL);`);
  // Block extensions (lib/plugins.ts): registered per workspace with their
  // manifest, the permissions an owner granted and whether published pages
  // may show them. Custom domains for publications (lib/custom-domains.ts)
  // with their verification token, and the look of a publication.
  d.exec(`CREATE TABLE IF NOT EXISTS plugins(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,url TEXT NOT NULL,origin TEXT NOT NULL,manifest TEXT NOT NULL,permissions TEXT NOT NULL DEFAULT '[]',settings TEXT NOT NULL DEFAULT '{}',enabled INTEGER NOT NULL DEFAULT 1,public INTEGER NOT NULL DEFAULT 0,created_by TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(workspace_id,url));
    CREATE INDEX IF NOT EXISTS plugins_origin ON plugins(origin);
    CREATE TABLE IF NOT EXISTS custom_domains(host TEXT PRIMARY KEY,page_id TEXT NOT NULL UNIQUE REFERENCES pages(id) ON DELETE CASCADE,token TEXT NOT NULL,verified_at INTEGER,checked_at INTEGER,last_error TEXT,created_by TEXT,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS publication_themes(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,theme TEXT NOT NULL DEFAULT '{}',updated_at INTEGER NOT NULL);`);
  // End-to-end encrypted spaces (lib/e2ee-server.ts, docs/e2ee-design.md):
  // per person a key pair whose private key is wrapped by passphrase and
  // recovery key (opaque blobs), per space and key version the space key
  // sealed for each member, and documents as an append-only log of
  // encrypted Yjs updates plus one encrypted snapshot.
  {
    const spaces = (d.prepare("PRAGMA table_info(spaces)").all() as { name: string }[]).map((c) => c.name);
    if (!spaces.includes("encrypted")) d.exec("ALTER TABLE spaces ADD COLUMN encrypted INTEGER NOT NULL DEFAULT 0");
    if (!spaces.includes("key_version")) d.exec("ALTER TABLE spaces ADD COLUMN key_version INTEGER NOT NULL DEFAULT 0");
    if (!spaces.includes("encrypt_titles")) d.exec("ALTER TABLE spaces ADD COLUMN encrypt_titles INTEGER NOT NULL DEFAULT 0");
    if (!spaces.includes("rotate_pending")) d.exec("ALTER TABLE spaces ADD COLUMN rotate_pending INTEGER NOT NULL DEFAULT 0");
    if (!(d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).some((c) => c.name === "title_cipher"))
      d.exec("ALTER TABLE pages ADD COLUMN title_cipher TEXT");
  }
  // The triggers are the last line of defence: whatever code path tries to
  // store plaintext for a page of an encrypted space, the write fails.
  d.exec(`CREATE TABLE IF NOT EXISTS e2ee_identities(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,public_key TEXT NOT NULL,wrapped_private TEXT NOT NULL,recovery_wrapped TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS e2ee_space_keys(space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,key_version INTEGER NOT NULL,sealed TEXT NOT NULL,sealed_by TEXT,created_at INTEGER NOT NULL,PRIMARY KEY(space_id,user_id,key_version));
    CREATE INDEX IF NOT EXISTS e2ee_space_keys_user ON e2ee_space_keys(user_id);
    CREATE TABLE IF NOT EXISTS e2ee_updates(seq INTEGER PRIMARY KEY AUTOINCREMENT,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,key_version INTEGER NOT NULL,data BLOB NOT NULL,created_by TEXT,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS e2ee_updates_page ON e2ee_updates(page_id,seq);
    CREATE TABLE IF NOT EXISTS e2ee_snapshots(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,upto INTEGER NOT NULL,key_version INTEGER NOT NULL,data BLOB NOT NULL,created_by TEXT,created_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS e2ee_documents_insert BEFORE INSERT ON documents WHEN (COALESCE(NEW.html,'')!='' OR NEW.state IS NOT NULL) AND EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.page_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_documents_update BEFORE UPDATE OF html,state ON documents WHEN (COALESCE(NEW.html,'')!='' OR NEW.state IS NOT NULL) AND EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.page_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_snapshots_insert BEFORE INSERT ON snapshots WHEN (COALESCE(NEW.html,'')!='' OR NEW.state IS NOT NULL) AND EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.page_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_comments_insert BEFORE INSERT ON comments WHEN EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.page_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_threads_insert BEFORE INSERT ON inline_threads WHEN EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.page_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_rows_insert BEFORE INSERT ON rows WHEN EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.page_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_share_links_insert BEFORE INSERT ON share_links WHEN EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.root_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_publications_insert BEFORE INSERT ON publications WHEN EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.page_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_page_public BEFORE UPDATE OF public_token ON pages WHEN NEW.public_token IS NOT NULL AND EXISTS(SELECT 1 FROM spaces s WHERE s.id=NEW.space_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_page_move BEFORE UPDATE OF space_id ON pages WHEN NEW.space_id IS NOT OLD.space_id AND (COALESCE((SELECT encrypted FROM spaces WHERE id=OLD.space_id),0)=1 OR COALESCE((SELECT encrypted FROM spaces WHERE id=NEW.space_id),0)=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_page_kind BEFORE INSERT ON pages WHEN NEW.kind!='document' AND EXISTS(SELECT 1 FROM spaces s WHERE s.id=NEW.space_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_grant_removed AFTER DELETE ON grants WHEN COALESCE(OLD.user_id,'')!='' AND EXISTS(SELECT 1 FROM spaces WHERE id=OLD.resource_id AND encrypted=1) BEGIN
      DELETE FROM e2ee_space_keys WHERE space_id=OLD.resource_id AND user_id=OLD.user_id;
      UPDATE spaces SET rotate_pending=1 WHERE id=OLD.resource_id;
    END;
    CREATE TRIGGER IF NOT EXISTS e2ee_member_removed AFTER DELETE ON members BEGIN
      UPDATE spaces SET rotate_pending=1 WHERE workspace_id=OLD.workspace_id AND encrypted=1 AND id IN (SELECT space_id FROM e2ee_space_keys WHERE user_id=OLD.user_id);
      DELETE FROM e2ee_space_keys WHERE user_id=OLD.user_id AND space_id IN (SELECT id FROM spaces WHERE workspace_id=OLD.workspace_id);
    END;`);
  // Browser extension tokens (lib/clipper.ts): the scope "clipper" only
  // reaches the clipper endpoints. Older databases get the wider CHECK.
  {
    const table = d.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='api_tokens'").get() as { sql?: string } | undefined;
    if (table?.sql && !table.sql.includes("'clipper'"))
      d.exec(`SAVEPOINT api_token_scopes;
        CREATE TABLE api_tokens_scoped(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,scope TEXT NOT NULL CHECK(scope IN ('read','write','clipper')),token_hash TEXT NOT NULL UNIQUE,prefix TEXT NOT NULL,created_at INTEGER NOT NULL,last_used_at INTEGER,expires_at INTEGER);
        INSERT INTO api_tokens_scoped(id,user_id,name,scope,token_hash,prefix,created_at,last_used_at,expires_at) SELECT id,user_id,name,scope,token_hash,prefix,created_at,last_used_at,expires_at FROM api_tokens;
        DROP TABLE api_tokens;
        ALTER TABLE api_tokens_scoped RENAME TO api_tokens;
        RELEASE api_token_scopes;`);
  }
  // Usage statistics of the instance (lib/metrics.ts): requests, 5xx and
  // latency per minute (kept 48 hours) and per hour with the people active
  // in it (35 days), storage and disk per day, AI tokens per day and feature.
  // Counts only – no addresses, paths or people are stored.
  d.exec(`CREATE TABLE IF NOT EXISTS metrics_minute(at INTEGER PRIMARY KEY,requests INTEGER NOT NULL,errors INTEGER NOT NULL,hist TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS metrics_hour(at INTEGER PRIMARY KEY,requests INTEGER NOT NULL DEFAULT 0,errors INTEGER NOT NULL DEFAULT 0,hist TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS metrics_day(day TEXT PRIMARY KEY,database_bytes INTEGER NOT NULL,upload_bytes INTEGER NOT NULL,files INTEGER NOT NULL,disk_total INTEGER,disk_free INTEGER,at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS metrics_ai(day TEXT NOT NULL,feature TEXT NOT NULL,requests INTEGER NOT NULL DEFAULT 0,tokens_in INTEGER NOT NULL DEFAULT 0,tokens_out INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(day,feature));`);
  // Comment reactions with a redundant U+FE0F: a data step (lib/data-steps.ts).
  // Ink on PDFs (lib/ink-store.ts, lib/ink/README.md): the markings of a file
  // next to the untouched original, with the text typed on it (search) and
  // every saved state as a version. Never for pages of encrypted spaces.
  d.exec(`CREATE TABLE IF NOT EXISTS file_ink(file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,data TEXT NOT NULL,text TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL,updated_by TEXT,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS file_ink_versions(file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,version INTEGER NOT NULL,data TEXT NOT NULL,created_by TEXT,created_at INTEGER NOT NULL,PRIMARY KEY(file_id,version));
    CREATE TRIGGER IF NOT EXISTS e2ee_file_ink_insert BEFORE INSERT ON file_ink WHEN EXISTS(SELECT 1 FROM files f JOIN pages p ON p.id=f.page_id JOIN spaces s ON s.id=p.space_id WHERE f.id=NEW.file_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_file_ink_update BEFORE UPDATE ON file_ink WHEN EXISTS(SELECT 1 FROM files f JOIN pages p ON p.id=f.page_id JOIN spaces s ON s.id=p.space_id WHERE f.id=NEW.file_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS search_file_ink AFTER UPDATE OF text ON file_ink BEGIN INSERT INTO search_dirty SELECT f.page_id,'f:'||f.id FROM files f WHERE f.id=NEW.file_id AND f.page_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=f.page_id AND row_id='f:'||f.id); END;
    CREATE TRIGGER IF NOT EXISTS search_file_ink_insert AFTER INSERT ON file_ink WHEN NEW.text!='' BEGIN INSERT INTO search_dirty SELECT f.page_id,'f:'||f.id FROM files f WHERE f.id=NEW.file_id AND f.page_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=f.page_id AND row_id='f:'||f.id); END;`);
  // Notebooks and handwriting (lib/notebook.ts, lib/page-ink-store.ts):
  // - file_ink gains the text recognised in the handwriting on the device
  //   (JSON: PDF page → text), searched like typed text;
  // - notebooks hold the default paper, notebook_sheets the sheets in order
  //   (paper override, imported PDF page as background);
  // - page_ink keeps the ink of a page's surfaces – a notebook sheet or a
  //   drawing block in a document – with every save as a version.
  if (!(d.prepare("PRAGMA table_info(file_ink)").all() as { name: string }[]).some((c) => c.name === "recognized"))
    d.exec("ALTER TABLE file_ink ADD COLUMN recognized TEXT NOT NULL DEFAULT ''");
  d.exec(`DROP TRIGGER IF EXISTS search_file_ink;
    CREATE TRIGGER search_file_ink AFTER UPDATE OF text,recognized ON file_ink BEGIN INSERT INTO search_dirty SELECT f.page_id,'f:'||f.id FROM files f WHERE f.id=NEW.file_id AND f.page_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=f.page_id AND row_id='f:'||f.id); END;
    CREATE TABLE IF NOT EXISTS notebooks(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,paper TEXT NOT NULL DEFAULT '{}',updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS notebook_sheets(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,position INTEGER NOT NULL,paper TEXT NOT NULL DEFAULT '{}',background TEXT,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS notebook_sheets_page ON notebook_sheets(page_id,position);
    CREATE TABLE IF NOT EXISTS page_ink(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,surface TEXT NOT NULL,data TEXT NOT NULL,text TEXT NOT NULL DEFAULT '',recognized TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL,updated_by TEXT,updated_at INTEGER NOT NULL,PRIMARY KEY(page_id,surface));
    CREATE TABLE IF NOT EXISTS page_ink_versions(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,surface TEXT NOT NULL,version INTEGER NOT NULL,data TEXT NOT NULL,created_by TEXT,created_at INTEGER NOT NULL,PRIMARY KEY(page_id,surface,version));
    CREATE TRIGGER IF NOT EXISTS e2ee_page_ink_insert BEFORE INSERT ON page_ink WHEN EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.page_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_page_ink_update BEFORE UPDATE ON page_ink WHEN EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.page_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS search_page_ink_insert AFTER INSERT ON page_ink BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_page_ink_update AFTER UPDATE OF text,recognized ON page_ink BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_page_ink_delete AFTER DELETE ON page_ink BEGIN INSERT INTO search_dirty SELECT OLD.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_notebook_sheet_delete AFTER DELETE ON notebook_sheets BEGIN INSERT INTO search_dirty SELECT OLD.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.page_id AND row_id=''); END;`);
  // Organising notebooks (lib/notebook-organize.ts): a sheet's own title,
  // its bookmark and its links (JSON: areas that jump to another sheet or a
  // page), the notebook's table of contents (JSON), and deleted sheets kept
  // with their ink for 30 days (undo, restore). Older versions ignore the
  // columns and keep them as they are.
  {
    const sheetColumns = (d.prepare("PRAGMA table_info(notebook_sheets)").all() as { name: string }[]).map((c) => c.name);
    for (const [column, type] of [["title", "TEXT NOT NULL DEFAULT ''"], ["bookmark", "INTEGER NOT NULL DEFAULT 0"], ["links", "TEXT NOT NULL DEFAULT '[]'"]])
      if (!sheetColumns.includes(column)) d.exec(`ALTER TABLE notebook_sheets ADD COLUMN ${column} ${type}`);
    if (!(d.prepare("PRAGMA table_info(notebooks)").all() as { name: string }[]).some((c) => c.name === "outline"))
      d.exec("ALTER TABLE notebooks ADD COLUMN outline TEXT NOT NULL DEFAULT '[]'");
    d.exec(`CREATE TABLE IF NOT EXISTS notebook_sheet_trash(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,position INTEGER NOT NULL,sheet TEXT NOT NULL,deleted_by TEXT,deleted_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS notebook_sheet_trash_page ON notebook_sheet_trash(page_id,deleted_at);`);
  }
  // Schema 61 – the push relay (lib/push-relay.ts, PROTOCOL.md of
  // flowplan-push): the instance's Ed25519 signing keys (private key only
  // sealed, lib/ai/secrets.ts), per app installation the relay token (sealed)
  // and the X25519 public key notifications are encrypted to, the relay
  // tokens of its Live Activities and the queue of their updates.
  d.exec(`CREATE TABLE IF NOT EXISTS push_identity_keys(kid TEXT PRIMARY KEY,public_key TEXT NOT NULL,private_key TEXT NOT NULL,created_at INTEGER NOT NULL,active_from INTEGER NOT NULL,retire_at INTEGER);
    CREATE TABLE IF NOT EXISTS mobile_push_relay(device_id TEXT PRIMARY KEY REFERENCES mobile_devices(id) ON DELETE CASCADE,relay_token TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,public_key TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS mobile_live_activities(device_id TEXT NOT NULL REFERENCES mobile_devices(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('focus','timer')),relay_token TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL,labels TEXT,PRIMARY KEY(device_id,kind));
    CREATE TABLE IF NOT EXISTS push_live_queue(device_id TEXT NOT NULL REFERENCES mobile_devices(id) ON DELETE CASCADE,kind TEXT NOT NULL,available_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(device_id,kind,available_at));`);
  // The app's texts for its Live Activity views (language, time zone, the
  // labels – lib/live-activity-push.ts); databases from before had none.
  if (!(d.prepare("PRAGMA table_info(mobile_live_activities)").all() as { name: string }[]).some((c) => c.name === "labels"))
    d.exec("ALTER TABLE mobile_live_activities ADD COLUMN labels TEXT");
  // Schema 62 – the personal start page (lib/home-layout.ts): a layout per
  // person and workspace ('' = the person's default for every workspace)
  // and a workspace's default for its members. Leaving a workspace or its
  // deletion removes the layouts for it.
  d.exec(`CREATE TABLE IF NOT EXISTS home_layouts(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL DEFAULT '',layout TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,workspace_id));
    CREATE TABLE IF NOT EXISTS home_defaults(workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,layout TEXT NOT NULL,updated_by TEXT,updated_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS home_layouts_member_gone AFTER DELETE ON members BEGIN DELETE FROM home_layouts WHERE user_id=OLD.user_id AND workspace_id=OLD.workspace_id; END;
    CREATE TRIGGER IF NOT EXISTS home_layouts_workspace_gone AFTER DELETE ON workspaces BEGIN DELETE FROM home_layouts WHERE workspace_id=OLD.id; END;`);
  // Schema 63 – test notifications from the settings (lib/push-test.ts):
  // one row per push target of a test, sent by the push worker like any
  // other delivery (lib/push.ts), with its outcome. Never an inbox entry;
  // rows go once the result was read, at the latest after an hour.
  d.exec(`CREATE TABLE IF NOT EXISTS push_tests(id TEXT PRIMARY KEY,run_id TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,subscription_id TEXT NOT NULL,created_at INTEGER NOT NULL,status TEXT,channel TEXT,detail TEXT,note TEXT);
    CREATE INDEX IF NOT EXISTS push_tests_run ON push_tests(run_id);`);
  // Schema 64 – push deliveries per hour, channel (relay, expo, web) and
  // result (ok, gone, forbidden, invalid, rate_limited, error) for the push
  // status in the administration (lib/metrics.ts, lib/push-status.ts).
  // Counts only, kept as long as metrics_hour.
  d.exec(`CREATE TABLE IF NOT EXISTS metrics_push(at INTEGER NOT NULL,channel TEXT NOT NULL,result TEXT NOT NULL,count INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(at,channel,result));`);
  // Schema 65 – idempotency keys of state-changing requests (lib/idempotency.ts):
  // per principal (scope "u:<user>", "t:<API token>", "d:<device>") and key
  // the hash of the request, its state and the answer (JSON up to 64 KB;
  // 'secret' and 'large' keep only the status). Kept 24 hours.
  d.exec(`CREATE TABLE IF NOT EXISTS idempotency_keys(scope TEXT NOT NULL,key TEXT NOT NULL,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,request_hash TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('processing','done')),http_status INTEGER,response TEXT,stored TEXT NOT NULL DEFAULT 'body' CHECK(stored IN ('body','secret','large')),created_at INTEGER NOT NULL,PRIMARY KEY(scope,key));
    CREATE INDEX IF NOT EXISTS idempotency_keys_created ON idempotency_keys(created_at);
    CREATE INDEX IF NOT EXISTS idempotency_keys_user ON idempotency_keys(user_id);`);
  // Schema 66 – placeholders of uploaded images (lib/image-placeholders.ts):
  // the size they are shown in and a ThumbHash (base64), for files and
  // profile pictures. thumbhash NULL: not computed yet (filled in when first
  // asked for); '': nothing to show (no image we read, encrypted space).
  for (const table of ["files", "user_avatars"]) {
    const columns = (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    for (const [column, type] of [["width", "INTEGER"], ["height", "INTEGER"], ["thumbhash", "TEXT"]])
      if (!columns.includes(column)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  // Schema 67 – order of spaces (lib/space-order.ts): spaces.position, a
  // fractional sort key per workspace like pages.position. Filled once in
  // the order so far (creation, rowid); every list of spaces shown to people
  // sorts by position, rowid.
  if (!(d.prepare("PRAGMA table_info(spaces)").all() as { name: string }[]).some((c) => c.name === "position")) {
    d.exec("ALTER TABLE spaces ADD COLUMN position REAL");
    d.exec("UPDATE spaces SET position=(SELECT COUNT(*) FROM spaces o WHERE o.workspace_id IS spaces.workspace_id AND o.rowid<spaces.rowid)+1");
  }
  // New spaces (created, imported, duplicated, seeded) go to the end.
  d.exec(`CREATE INDEX IF NOT EXISTS spaces_order ON spaces(workspace_id,position);
    CREATE TRIGGER IF NOT EXISTS spaces_position_insert AFTER INSERT ON spaces WHEN NEW.position IS NULL BEGIN
      UPDATE spaces SET position=COALESCE((SELECT MAX(position) FROM spaces WHERE workspace_id IS NEW.workspace_id AND rowid!=NEW.rowid),0)+1 WHERE rowid=NEW.rowid;
    END;`);
  // Schema 68 – journal days created on first write (lib/journal-days.ts):
  // the draft id a day gets before it exists (one per journal and date, so
  // every device writes into the same page), which template version a day
  // was created from and the template versions themselves (by hash).
  d.exec(`CREATE TABLE IF NOT EXISTS journal_drafts(id TEXT PRIMARY KEY,journal_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,date TEXT NOT NULL,created_at INTEGER NOT NULL,UNIQUE(journal_id,date));
    CREATE TABLE IF NOT EXISTS journal_day_meta(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,journal_id TEXT NOT NULL,template_hash TEXT NOT NULL DEFAULT '',base_hash TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS journal_templates(journal_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,hash TEXT NOT NULL,html TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(journal_id,hash));`);
  // Schema 71 – own whiteboard templates (lib/whiteboard-user-templates.ts):
  // a board or a selection as template elements (JSON), for the workspace
  // or only for the person who saved it.
  d.exec(`CREATE TABLE IF NOT EXISTS whiteboard_templates(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,name TEXT NOT NULL,items TEXT NOT NULL,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,visibility TEXT NOT NULL DEFAULT 'workspace' CHECK(visibility IN ('workspace','private')),created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS whiteboard_templates_workspace ON whiteboard_templates(workspace_id);`);
  // Schema 72 – workshop facilitation on whiteboards (lib/whiteboard-
  // facilitation.ts): private mode sessions (optionally one frame), each
  // person's private changes until they are revealed (Yjs updates, never
  // part of the board) and the private writer ids of their browser tabs;
  // planning poker per board with the hidden votes of the current round.
  d.exec(`CREATE TABLE IF NOT EXISTS whiteboard_private(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,frame_id TEXT,started_by TEXT,started_name TEXT NOT NULL DEFAULT '',started_at INTEGER NOT NULL,revealed_at INTEGER,revealed_count INTEGER);
    CREATE INDEX IF NOT EXISTS whiteboard_private_page ON whiteboard_private(page_id,revealed_at);
    CREATE TABLE IF NOT EXISTS whiteboard_private_parts(session_id TEXT NOT NULL REFERENCES whiteboard_private(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,state BLOB,items INTEGER NOT NULL DEFAULT 0,rev INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(session_id,user_id));
    CREATE TABLE IF NOT EXISTS whiteboard_private_clients(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,client INTEGER NOT NULL,session_id TEXT NOT NULL REFERENCES whiteboard_private(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(page_id,client));
    CREATE TABLE IF NOT EXISTS whiteboard_estimation(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,data TEXT NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS whiteboard_estimate_votes(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,round TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,value TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(page_id,round,user_id));`);
  // Schema 73 – who is here right now (lib/user-activity.ts): when the app
  // was last open and when someone last used it.
  {
    const columns = (d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
    if (!columns.includes("last_open_at")) d.exec("ALTER TABLE users ADD COLUMN last_open_at INTEGER");
    if (!columns.includes("last_active_at")) d.exec("ALTER TABLE users ADD COLUMN last_active_at INTEGER");
  }
  // Schema 74 – deleting inactive accounts (lib/inactive-accounts.ts):
  // when the notice and the reminder went out and the day of deletion.
  {
    const columns = (d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
    for (const column of ["deletion_notice_at", "deletion_reminder_at", "deletion_due_at"])
      if (!columns.includes(column)) d.exec(`ALTER TABLE users ADD COLUMN ${column} INTEGER`);
  }
  // Schema 75 – banners people click away once (lib/instance-banners.ts):
  // the banners of the administration and who closed or followed which.
  d.exec(`CREATE TABLE IF NOT EXISTS instance_banners(id TEXT PRIMARY KEY,title TEXT NOT NULL DEFAULT '',message TEXT NOT NULL,link_url TEXT,link_label TEXT,tone TEXT NOT NULL DEFAULT 'info',audience TEXT NOT NULL DEFAULT 'all',surface TEXT NOT NULL DEFAULT 'everywhere',starts_at INTEGER,ends_at INTEGER,paused INTEGER NOT NULL DEFAULT 0,created_by TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS instance_banner_seen(banner_id TEXT NOT NULL REFERENCES instance_banners(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,dismissed_at INTEGER NOT NULL,clicked INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(banner_id,user_id));`);
  // Schema 76 – tasks of a deleted record go with it (#53): doc_tasks has
  // no reference to rows, so a trigger removes them on every path that
  // deletes records (trash, version restore, templates, sync); the ones
  // left behind before are removed once.
  d.exec(`CREATE TRIGGER IF NOT EXISTS doc_tasks_row_delete AFTER DELETE ON rows BEGIN
      DELETE FROM doc_tasks WHERE page_id=OLD.page_id AND row_id=OLD.id;
    END;
    DELETE FROM doc_tasks WHERE row_id<>'' AND NOT EXISTS (SELECT 1 FROM rows r WHERE r.id=doc_tasks.row_id AND r.page_id=doc_tasks.page_id);`);
  // Schema 77 – security observability (lib/security-events.ts): events with
  // the network of the address and a keyed hash of it (never the address
  // itself), incidents of the detection rules (lib/security-detect.ts) and
  // addresses or networks the administrators blocked.
  d.exec(`CREATE TABLE IF NOT EXISTS security_events(id INTEGER PRIMARY KEY AUTOINCREMENT,at INTEGER NOT NULL,kind TEXT NOT NULL,severity TEXT NOT NULL,actor_id TEXT,subject TEXT NOT NULL DEFAULT '',subject_key TEXT NOT NULL DEFAULT '',network TEXT NOT NULL DEFAULT '',address_key TEXT NOT NULL DEFAULT '',country TEXT NOT NULL DEFAULT '',device TEXT NOT NULL DEFAULT '',detail TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS security_events_at ON security_events(at);
    CREATE INDEX IF NOT EXISTS security_events_kind ON security_events(kind,at);
    CREATE INDEX IF NOT EXISTS security_events_address ON security_events(address_key,at);
    CREATE INDEX IF NOT EXISTS security_events_subject ON security_events(subject_key,at);
    CREATE INDEX IF NOT EXISTS security_events_actor ON security_events(actor_id,at);
    CREATE TABLE IF NOT EXISTS security_incidents(id TEXT PRIMARY KEY,rule TEXT NOT NULL,key TEXT NOT NULL,severity TEXT NOT NULL,actor_id TEXT,network TEXT NOT NULL DEFAULT '',address_key TEXT NOT NULL DEFAULT '',detail TEXT NOT NULL DEFAULT '',first_at INTEGER NOT NULL,last_at INTEGER NOT NULL,count INTEGER NOT NULL DEFAULT 1,resolved_at INTEGER,resolved_by TEXT);
    CREATE INDEX IF NOT EXISTS security_incidents_rule ON security_incidents(rule,key,resolved_at);
    CREATE INDEX IF NOT EXISTS security_incidents_last ON security_incidents(last_at);
    CREATE TABLE IF NOT EXISTS security_blocks(id TEXT PRIMARY KEY,kind TEXT NOT NULL,value TEXT NOT NULL,label TEXT NOT NULL DEFAULT '',reason TEXT NOT NULL DEFAULT '',created_by TEXT,created_at INTEGER NOT NULL,until INTEGER,UNIQUE(kind,value));`);
  // Schema 78 – what a detection rule saw beyond its events (JSON), e.g. the
  // refused paths of probing.
  const incidentColumns = d.prepare("PRAGMA table_info(security_incidents)").all() as { name: string }[];
  if (!incidentColumns.some((c) => c.name === "evidence")) d.exec("ALTER TABLE security_incidents ADD COLUMN evidence TEXT NOT NULL DEFAULT ''");
  // Schema 79 – notifications to chat apps (#63, lib/messengers.ts): one
  // connection per person and service (Telegram, Gotify, ntfy, Matrix) with
  // its credentials sealed, the person's choices (text or only a hint,
  // operations alerts for administrators), a queue like push_deliveries,
  // filled by a trigger for every notification that reaches the inbox, and
  // the one-time codes that bind a Telegram chat to the instance's bot.
  d.exec(`CREATE TABLE IF NOT EXISTS messenger_targets(
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      service TEXT NOT NULL CHECK(service IN ('telegram','gotify','ntfy','matrix')),
      mode TEXT NOT NULL DEFAULT '',
      config TEXT NOT NULL DEFAULT '{}',
      secret TEXT,
      secret_hint TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      disabled_reason TEXT,
      failures INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      last_ok_at INTEGER,
      created_at INTEGER NOT NULL,
      UNIQUE(user_id,service));
    CREATE TABLE IF NOT EXISTS messenger_settings(
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      preview INTEGER NOT NULL DEFAULT 1,
      ops INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS messenger_deliveries(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_id TEXT NOT NULL REFERENCES messenger_targets(id) ON DELETE CASCADE,
      notification_id TEXT REFERENCES notifications(id) ON DELETE CASCADE,
      title TEXT,
      body TEXT,
      url TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      available_at INTEGER NOT NULL DEFAULT 0,
      delivered_at INTEGER,
      last_error TEXT,
      created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS messenger_deliveries_due ON messenger_deliveries(delivered_at,available_at);
    CREATE INDEX IF NOT EXISTS messenger_deliveries_target ON messenger_deliveries(target_id,delivered_at);
    CREATE TABLE IF NOT EXISTS telegram_links(
      code_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL,
      used_at INTEGER,
      chat_id TEXT);
    DROP TRIGGER IF EXISTS queue_notification_messenger;
    CREATE TRIGGER queue_notification_messenger AFTER INSERT ON notifications BEGIN
      INSERT INTO messenger_deliveries(target_id,notification_id,available_at,created_at)
      SELECT t.id,NEW.id,unixepoch()*1000,unixepoch()*1000 FROM messenger_targets t JOIN users u ON u.id=t.user_id
      WHERE t.user_id=NEW.user_id AND t.enabled=1 AND u.disabled=0 AND u.demo_until IS NULL
      AND ${notificationOn("messenger", "NEW.user_id", "COALESCE(NEW.kind,'comment')")};
    END;`);
  // Schema 80 – contacts databases (lib/contacts.ts, lib/contacts-ldap.ts,
  // lib/carddav.ts): the LDAP source of a contacts database (its OUs, the
  // property ↔ attribute mapping, the last sync), the record ↔ directory
  // entry links (DN, entryUUID/objectGUID, hash of the last values) and the
  // CardDAV accesses (only the password's hash).
  d.exec(`CREATE TABLE IF NOT EXISTS contact_ldap_sources(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,ous TEXT NOT NULL DEFAULT '[]',mapping TEXT NOT NULL DEFAULT '{}',fields TEXT NOT NULL DEFAULT '[]',created_by TEXT,created_at INTEGER NOT NULL,last_sync_at INTEGER,last_result TEXT);
    CREATE TABLE IF NOT EXISTS contact_ldap_links(row_id TEXT PRIMARY KEY REFERENCES rows(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,dn TEXT NOT NULL,uuid TEXT NOT NULL DEFAULT '',ou TEXT NOT NULL DEFAULT '',hash TEXT NOT NULL DEFAULT '',photo_hash TEXT NOT NULL DEFAULT '',missing_at INTEGER,synced_at INTEGER);
    CREATE INDEX IF NOT EXISTS contact_ldap_links_page ON contact_ldap_links(page_id,uuid);
    CREATE INDEX IF NOT EXISTS contact_ldap_links_dn ON contact_ldap_links(page_id,dn);
    CREATE TABLE IF NOT EXISTS carddav_accesses(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,token_hash TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS carddav_accesses_user ON carddav_accesses(user_id,page_id);
    CREATE TABLE IF NOT EXISTS carddav_profile_links(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,expires INTEGER NOT NULL);`);
  // Schema 81 – incidents of the instance as their own notification kind
  // "incident" (lib/notification-kinds.ts), for administrators: where a
  // notification leads beyond pages (notifications.link, e.g.
  // "#settings/instance/threats/incident/<id>") and from which severity an
  // administrator wants them (notification_prefs.min_severity of the
  // "incident" row). Until now incidents came as "security"; whoever
  // switched channels off there keeps them off for incidents – copied once,
  // together with adding the column.
  if (!(d.prepare("PRAGMA table_info(notifications)").all() as { name: string }[]).some((c) => c.name === "link"))
    d.exec("ALTER TABLE notifications ADD COLUMN link TEXT");
  if (!(d.prepare("PRAGMA table_info(notification_prefs)").all() as { name: string }[]).some((c) => c.name === "min_severity"))
    d.exec(`ALTER TABLE notification_prefs ADD COLUMN min_severity TEXT;
      INSERT OR IGNORE INTO notification_prefs(user_id,kind,inbox,push,email,messenger)
        SELECT user_id,'incident',inbox,push,email,messenger FROM notification_prefs WHERE kind='security';`);
  // Schema 82 – tags and custom properties of pages (#70,
  // lib/page-properties-server.ts): tags and property definitions of the
  // workspace, the tags and values of each page (gone with the page, the tag
  // or the definition), the page's creation time (for "Erstellt am"; pages
  // from before read their first version or last change, without rewriting
  // every page here) and search entries that follow tags and values.
  d.exec(`CREATE TABLE IF NOT EXISTS page_tags(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,name TEXT NOT NULL,color TEXT NOT NULL DEFAULT 'gray',position REAL NOT NULL DEFAULT 0,created_by TEXT,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS page_tag_links(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,tag_id TEXT NOT NULL REFERENCES page_tags(id) ON DELETE CASCADE,position INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(page_id,tag_id));
    CREATE INDEX IF NOT EXISTS page_tag_links_tag ON page_tag_links(tag_id);
    CREATE TABLE IF NOT EXISTS page_property_defs(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,name TEXT NOT NULL,type TEXT NOT NULL,options TEXT NOT NULL DEFAULT '[]',position REAL NOT NULL DEFAULT 0,created_by TEXT,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS page_property_values(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,property_id TEXT NOT NULL REFERENCES page_property_defs(id) ON DELETE CASCADE,value TEXT NOT NULL,PRIMARY KEY(page_id,property_id));
    CREATE INDEX IF NOT EXISTS page_property_values_property ON page_property_values(property_id);
    CREATE TRIGGER IF NOT EXISTS search_page_tag_add AFTER INSERT ON page_tag_links BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_page_tag_remove AFTER DELETE ON page_tag_links BEGIN INSERT INTO search_dirty SELECT OLD.page_id,'' WHERE EXISTS(SELECT 1 FROM pages WHERE id=OLD.page_id) AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_page_tag_rename AFTER UPDATE OF name ON page_tags BEGIN INSERT INTO search_dirty SELECT l.page_id,'' FROM page_tag_links l WHERE l.tag_id=NEW.id AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=l.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_page_value_add AFTER INSERT ON page_property_values BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_page_value_change AFTER UPDATE ON page_property_values BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'' WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=''); END;
    CREATE TRIGGER IF NOT EXISTS search_page_value_remove AFTER DELETE ON page_property_values BEGIN INSERT INTO search_dirty SELECT OLD.page_id,'' WHERE EXISTS(SELECT 1 FROM pages WHERE id=OLD.page_id) AND NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.page_id AND row_id=''); END;`);
  if (!(d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).some((c) => c.name === "created_at"))
    d.exec("ALTER TABLE pages ADD COLUMN created_at TEXT");
  d.exec(`CREATE TRIGGER IF NOT EXISTS pages_created_at AFTER INSERT ON pages WHEN NEW.created_at IS NULL BEGIN
      UPDATE pages SET created_at=CURRENT_TIMESTAMP WHERE id=NEW.id;
    END;`);
  // Schema 83 – how a person looks at a page, stored in their account and
  // so the same on all their devices (#83, lib/page-view-prefs.ts): whether
  // the bar with tags and properties is collapsed (NULL: never chosen, the
  // default applies). Gone with the person or the page.
  d.exec(`CREATE TABLE IF NOT EXISTS page_view_prefs(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,properties_collapsed INTEGER,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,page_id));
    CREATE INDEX IF NOT EXISTS page_view_prefs_page ON page_view_prefs(page_id);`);
  // Schema 84 – numbered captions of images, tables and code blocks (#84,
  // lib/block-captions.ts), switched on per page.
  if (!(d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).some((c) => c.name === "caption_numbers"))
    d.exec("ALTER TABLE pages ADD COLUMN caption_numbers INTEGER NOT NULL DEFAULT 0");
  // Schema 85 – collections (#86, lib/collections.ts): saved queries in
  // the sidebar, private or shared with the workspace, each person's order
  // of them. The personal saved searches become collections once (their
  // kind and space as type: and in: in the query) and leave saved_searches.
  d.exec(`CREATE TABLE IF NOT EXISTS collections(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,icon TEXT NOT NULL DEFAULT '',query TEXT NOT NULL,shared INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,deleted_at INTEGER);
    CREATE INDEX IF NOT EXISTS collections_workspace ON collections(workspace_id,owner_id);
    CREATE TABLE IF NOT EXISTS collection_order(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,position REAL NOT NULL,PRIMARY KEY(user_id,collection_id));
    CREATE INDEX IF NOT EXISTS collection_order_collection ON collection_order(collection_id);`);
  // The saved searches become collections in a data step (lib/data-steps.ts).
  // Schema 86 – rack planning on whiteboards (#90,
  // lib/whiteboard-rack-server.ts): own devices of a workspace for the
  // device library (the device as JSON, its colour). Racks, devices and
  // cables themselves are elements of the board.
  d.exec(`CREATE TABLE IF NOT EXISTS rack_device_templates(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,name TEXT NOT NULL,device TEXT NOT NULL,fill TEXT,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS rack_device_templates_workspace ON rack_device_templates(workspace_id);`);
  // Schema 87 – what each person folded or unfolded in the sidebar, per
  // workspace and the same on all their devices (#97, lib/sidebar-state.ts):
  // a short list of keys (unfolded pages, folded spaces and groups, journal
  // folders). Gone with the person or the workspace; deleted pages drop out
  // whenever the list is read or saved.
  d.exec(`CREATE TABLE IF NOT EXISTS sidebar_state(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,keys TEXT NOT NULL DEFAULT '[]',updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,workspace_id));
    CREATE INDEX IF NOT EXISTS sidebar_state_workspace ON sidebar_state(workspace_id);`);
  migrateIdentities(d);
  // Schema 89 – "My activity" on the start page (#114, lib/my-activity.ts)
  // reads one person's pages, versions, activity log entries and last
  // edits of a period: by person and time instead of scanning the tables.
  // Nothing new is recorded.
  d.exec(`CREATE INDEX IF NOT EXISTS pages_creator ON pages(created_by,created_at);
    CREATE INDEX IF NOT EXISTS snapshots_author ON snapshots(created_by,created_at);
    CREATE INDEX IF NOT EXISTS audit_actor ON audit(actor_id,created_at);
    CREATE INDEX IF NOT EXISTS page_edits_user ON page_edits(user_id,at);`);
  // Schema 90 – formatted text properties (#126, lib/formatted-text.ts):
  // the existing values of text properties (not titles) are escaped once
  // so they show as before; data_migrations remembers one-time steps.
  // Their values are escaped in a data step (lib/data-steps.ts).
  migrateMetaScopes(d);
  // Used one-time values of signed deliveries (Mailgun's token, Slack's
  // event_id), kept a short while against replays (lib/replay-guard.ts).
  d.exec(`CREATE TABLE IF NOT EXISTS replay_guard(key TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS replay_guard_expires ON replay_guard(expires);`);
  // Schema 92 – integration secrets at rest (lib/sealed-values.ts): webhook
  // signing secrets and addresses and the Git connections of databases are
  // sealed once. An older version cannot read them, hence the new number.
  // Sealed in a data step (lib/data-steps.ts).
  // Schema 93 – files in the trash (#164, lib/file-trash.ts): a file deleted
  // in the media library keeps its row, upload and derived data with
  // deleted_at set; it is no longer served and goes for good with the trash.
  // An older version would serve such files again, hence the new number.
  migrateFileTrash(d);
  // Notification retention (lib/notification-retention.ts) deletes old
  // notifications: their chat app deliveries go with them by notification,
  // and the inbox reads one person's newest.
  d.exec(`CREATE INDEX IF NOT EXISTS messenger_deliveries_notification ON messenger_deliveries(notification_id);
    CREATE INDEX IF NOT EXISTS notifications_user_created ON notifications(user_id,created_at);`);
  // Tables that features used to create on first use: in the migrations,
  // so the PostgreSQL schema (translated from this one) has them too.
  d.exec(`CREATE TABLE IF NOT EXISTS caldav_profile_links(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,calendars TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS mobile_focus(device_id TEXT PRIMARY KEY REFERENCES mobile_devices(id) ON DELETE CASCADE,workspace_id TEXT,until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS background_jobs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL,label TEXT NOT NULL DEFAULT '',progress REAL,status TEXT NOT NULL CHECK(status IN ('running','done','failed')),error TEXT,boot TEXT NOT NULL,started_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,finished_at INTEGER);
    CREATE INDEX IF NOT EXISTS background_jobs_user ON background_jobs(user_id,started_at);
    CREATE TABLE IF NOT EXISTS widget_counter_days(key TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,day TEXT NOT NULL,value REAL,at INTEGER NOT NULL,PRIMARY KEY(key,day));
    CREATE INDEX IF NOT EXISTS widget_counter_days_at ON widget_counter_days(at);
    CREATE TABLE IF NOT EXISTS widget_focus(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,started_at INTEGER NOT NULL,focus_ms INTEGER NOT NULL,break_ms INTEGER NOT NULL,page_id TEXT,row_id TEXT,field_id TEXT,timer INTEGER NOT NULL DEFAULT 0,stopped_at INTEGER);
    CREATE TABLE IF NOT EXISTS notification_targets(notification_id TEXT PRIMARY KEY REFERENCES notifications(id) ON DELETE CASCADE,target TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS storage_queue(key TEXT PRIMARY KEY,op TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS storage_state(name TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS storage_sealed(key TEXT PRIMARY KEY,key_id TEXT NOT NULL);`);
  // Schema 94 – PostgreSQL support (#127, docs/architecture/database.md):
  // queries no longer order by SQLite's implicit rowid. Where the order of
  // insertion matters (newest notification, version or message first,
  // favourites in the order they were added, a queue), the table has an
  // explicit `seq`: SQLite fills it with the rowid (existing rows once, new
  // ones by a trigger), PostgreSQL makes it an identity column.
  for (const table of SEQ_TABLES)
    if (!(d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "seq"))
      d.exec(`ALTER TABLE ${table} ADD COLUMN seq INTEGER; UPDATE ${table} SET seq=rowid;`);
  for (const table of SEQ_TABLES)
    d.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_seq AFTER INSERT ON ${table} WHEN NEW.seq IS NULL BEGIN UPDATE ${table} SET seq=NEW.rowid WHERE rowid=NEW.rowid; END;`);
  // Pages too, in the update that already gives a new page its created_at
  // (one statement per insert, as before).
  if (!(d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).some((c) => c.name === "seq"))
    d.exec("ALTER TABLE pages ADD COLUMN seq INTEGER; UPDATE pages SET seq=rowid;");
  if (!/seq/.test((d.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='pages_created_at'").get() as { sql: string } | undefined)?.sql || ""))
    d.exec(`DROP TRIGGER IF EXISTS pages_created_at;
      CREATE TRIGGER pages_created_at AFTER INSERT ON pages WHEN NEW.created_at IS NULL OR NEW.seq IS NULL BEGIN
        UPDATE pages SET created_at=COALESCE(NEW.created_at,CURRENT_TIMESTAMP),seq=COALESCE(NEW.seq,NEW.rowid) WHERE rowid=NEW.rowid;
      END;`);
  // Schema 95 – Forgejo/Gitea as a third provider of the issue sync (#162):
  // issue_connections.provider allows 'forgejo' (migrateIssueProviders; on
  // PostgreSQL the data step "issue-providers-95", lib/data-steps.ts). An
  // older version could not read such a connection, hence the new number.
  // Schema 96 – "Nur meine" below a journal day (#169, lib/journal-completed.ts):
  // the status log records who made a record done or open again
  // (row_status_log.user_id; NULL for share links, the Git connection,
  // rules nobody set up and every entry written before). The choice
  // "Alle / Nur meine" is the person's, per journal
  // (page_view_prefs.completed_mine of the journal page; NULL: never
  // chosen, "Nur meine").
  migrateStatusLogUser(d);
  // Schema 97 – workflows (#168, below).
  migrateWorkflows(d);
  // Schema 98 – back-link comments of the Git connection (#184,
  // lib/git-backlinks.ts): per database and pull/merge request the one
  // comment Flowplan wrote there (updated instead of posting another), the
  // hash of its text and the outcome of the last attempt (the status shown
  // in the connection's settings).
  d.exec(`CREATE TABLE IF NOT EXISTS git_backlinks(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,url TEXT NOT NULL,comment_id TEXT,body_hash TEXT NOT NULL DEFAULT '',status INTEGER,error TEXT,at INTEGER NOT NULL,PRIMARY KEY(page_id,url));
    CREATE INDEX IF NOT EXISTS git_backlinks_at ON git_backlinks(page_id,at);`);
  // Schema 99 – the record properties folded or open (#186,
  // lib/page-view-prefs.ts): the person's choice per database, separately
  // for phones and larger screens (page_view_prefs of the database page;
  // NULL: never chosen, the default applies).
  migrateRecordPropertyPrefs(d);
  // Schema 100 – grants bound to their resource (lib/permissions.ts): the
  // kind ('page' or 'space') and the workspace of the resource a grant was
  // written for. Pages and spaces could share an id (an encrypted space
  // chose its own), so a space's grant counted for the page with that id.
  // Existing grants are filled in a data step (lib/data-steps.ts,
  // "grant-kinds-100"); an older version would not write them, hence the
  // new number.
  migrateGrantKinds(d);
  // Notebook stickers and own paper templates (lib/notebook-library.ts):
  // new tables only – an older version leaves them alone – so the schema
  // number stays.
  migrateNotebookLibrary(d);
  // Schema 101 – audio recordings of notebooks (lib/notebook-audio.ts): per
  // notebook its recordings, each an uploaded file of the page (counted in
  // the storage, in the trash with it) with its length; the id is the one
  // the ink written meanwhile refers to (`rec` of an item, lib/ink/model.ts),
  // kept in copies. `transcript` is left for a transcription (not filled yet).
  // An older version would keep the files as plain attachments.
  d.exec(`CREATE TABLE IF NOT EXISTS notebook_recordings(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,id TEXT NOT NULL,file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,name TEXT NOT NULL,duration_ms INTEGER NOT NULL,created_by TEXT,created_at INTEGER NOT NULL,transcript TEXT,PRIMARY KEY(page_id,id));
    CREATE INDEX IF NOT EXISTS notebook_recordings_file ON notebook_recordings(file_id);`);
  // Schema 102 – a workspace's own look (#196, lib/workspace-theme.ts).
  migrateWorkspaceTheme(d);
  // Schema 103 – meeting notes (#199, lib/meetings.ts).
  migrateMeetings(d);
  // "Menü bei Textauswahl" per person (#200, lib/text-menu-pref.ts):
  // users.text_menu, NULL = the default. An older version ignores the
  // column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "text_menu"))
    d.exec("ALTER TABLE users ADD COLUMN text_menu TEXT");
  // "Seitensymbol" per person (#214, lib/page-icon-pref.ts): users.page_icon,
  // NULL = the default (above the title). An older version ignores the
  // column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "page_icon"))
    d.exec("ALTER TABLE users ADD COLUMN page_icon TEXT");
  // "Symbol bei externen Links" per person (#217,
  // lib/external-link-icon-pref.ts): users.external_link_icon, NULL = the
  // default (on), 0 = off, 1 = on. An older version ignores the column, so
  // the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "external_link_icon"))
    d.exec("ALTER TABLE users ADD COLUMN external_link_icon INTEGER");
  // "Vokabular markieren" per person (#1799, lib/vocabulary.ts):
  // users.vocabulary_marks, NULL = the default (on), 0 = off, 1 = on. An
  // older version ignores the column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "vocabulary_marks"))
    d.exec("ALTER TABLE users ADD COLUMN vocabulary_marks INTEGER");
  // "`>` erzeugt" per person (#230, lib/quote-shortcut-pref.ts):
  // users.quote_shortcut, NULL = the default ('toggle'), or 'quote'. An
  // older version ignores the column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "quote_shortcut"))
    d.exec("ALTER TABLE users ADD COLUMN quote_shortcut TEXT");
  // "Google-Einbettungen immer laden" per person (#1095,
  // lib/google-embeds-pref.ts): users.google_embeds, NULL = the default
  // (show the card first), 0 = off, 1 = on. An older version ignores the
  // column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "google_embeds"))
    d.exec("ALTER TABLE users ADD COLUMN google_embeds INTEGER");
  // "Nextcloud-Einbettungen immer laden" per person (#1274,
  // lib/nextcloud-embeds-pref.ts): users.nextcloud_embeds, NULL = the
  // default (show the card first), 0 = off, 1 = on. An older version
  // ignores the column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "nextcloud_embeds"))
    d.exec("ALTER TABLE users ADD COLUMN nextcloud_embeds INTEGER");
  // "Formatierungsleiste" per person (#235, lib/toolbar-pref.ts):
  // users.formatting_toolbar, NULL = never chosen, 'theme' = never chosen by
  // an account from before 0.17.0 (lib/data-steps.ts), or 'show'/'hide'. An
  // older version ignores the column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "formatting_toolbar"))
    d.exec("ALTER TABLE users ADD COLUMN formatting_toolbar TEXT");
  // "Formatierungsleiste anpassen" per person (#292, lib/toolbar-layout.ts):
  // users.toolbar_layout, NULL = the default, or the layout as JSON. An
  // older version ignores the column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "toolbar_layout"))
    d.exec("ALTER TABLE users ADD COLUMN toolbar_layout TEXT");
  // "Animationen" per person (#260, lib/motion-pref.ts): users.motion,
  // NULL = the default ('normal'), 'reduced' or 'off'. An older version
  // ignores the column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "motion"))
    d.exec("ALTER TABLE users ADD COLUMN motion TEXT");
  // "Ecken" per person (#1374, lib/corners-pref.ts): users.corners, NULL =
  // the default ('medium'), 'sharp' or 'round'. Only the interface reads
  // it – an older version ignores the column – so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "corners"))
    d.exec("ALTER TABLE users ADD COLUMN corners TEXT");
  // "App installieren" in the sidebar per person (#1374,
  // lib/install-hint.ts): users.install_hint, how often the hint was
  // closed (NULL = never); from INSTALL_HINT_LIMIT on it stays away. Only
  // the interface reads it, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "install_hint"))
    d.exec("ALTER TABLE users ADD COLUMN install_hint INTEGER");
  // "Seiten in voller Breite anzeigen" per person (#257,
  // lib/page-width-pref.ts): users.full_width_pages, NULL = the default
  // (off), 0 or 1. An older version ignores the column, so the schema number
  // stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "full_width_pages"))
    d.exec("ALTER TABLE users ADD COLUMN full_width_pages INTEGER");
  // "Textkommentare: am Rand / unter dem Dokument" per person (#387,
  // lib/comment-margin-pref.ts): users.comment_margin, NULL = the default
  // (the margin), 0 or 1. An older version ignores the column, so the
  // schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "comment_margin"))
    d.exec("ALTER TABLE users ADD COLUMN comment_margin INTEGER");
  // "Whiteboard-Fläche" per person (#399, lib/whiteboard-canvas-pref.ts):
  // users.whiteboard_canvas, NULL = the default (the canvas follows the
  // colour scheme) or 'light'. Only the interface reads it – an older
  // version ignores the column – so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "whiteboard_canvas"))
    d.exec("ALTER TABLE users ADD COLUMN whiteboard_canvas TEXT");
  // "Ton bei neuen Benachrichtigungen" per person (#401,
  // lib/notification-sound.ts): users.notification_sound, NULL = the default
  // ('soft'), 'off', 'clear' or 'bell'. Only the interface reads it – an
  // older version ignores the column – so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "notification_sound"))
    d.exec("ALTER TABLE users ADD COLUMN notification_sound TEXT");
  // "Beim Öffnen auf dem Handy" per person (lib/start-screen.ts):
  // users.start_screen, NULL = the default ('home') or 'capture'. An older
  // version ignores the column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "start_screen"))
    d.exec("ALTER TABLE users ADD COLUMN start_screen TEXT");
  // The settings level per person (#294, lib/settings-level.ts):
  // users.settings_level, NULL = the instance's default, or 'beginner',
  // 'normal', 'expert'. Accounts from before get 'expert' once
  // (lib/data-steps.ts). An older version ignores the column, so the schema
  // number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "settings_level"))
    d.exec("ALTER TABLE users ADD COLUMN settings_level TEXT");
  // Switched-off features per person (#378, lib/feature-modules.ts):
  // users.modules, NULL = the instance's default, or the hidden features as
  // JSON. Accounts from before get "[]" once (lib/data-steps.ts). Only the
  // interface reads it – an older version ignores the column – so the
  // schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "modules"))
    d.exec("ALTER TABLE users ADD COLUMN modules TEXT");
  // "Bei dieser Datei immer zulassen" per person (#425,
  // lib/html-scripts-trust.ts): users.html_scripts, NULL = none, or the
  // HTML files whose scripts run on opening as JSON (file id and content
  // hash, at most 500). Only the viewer reads it – an older version
  // ignores the column and asks every time – so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "html_scripts"))
    d.exec("ALTER TABLE users ADD COLUMN html_scripts TEXT");
  // "Neuigkeiten nach Updates" per person (#223, lib/user-update-notes.ts):
  // users.update_notes (the level, NULL = all) and users.seen_version (the
  // last version whose notes were seen, NULL = not tracked yet). An older
  // version ignores the columns, so the schema number stays.
  {
    const columns = (d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
    if (!columns.includes("update_notes")) d.exec("ALTER TABLE users ADD COLUMN update_notes TEXT");
    if (!columns.includes("seen_version")) d.exec("ALTER TABLE users ADD COLUMN seen_version TEXT");
  }
  // The state of a document task (#201, lib/task-status.ts): 'progress',
  // 'cancelled' or 'deferred', NULL for open and done (`checked` says
  // which; cancelled counts as checked). An older version writes NULL and
  // reads `checked` as before, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(doc_tasks)").all() as { name: string }[]).some((c) => c.name === "status"))
    d.exec("ALTER TABLE doc_tasks ADD COLUMN status TEXT");
  // Automatic link rules of a workspace (#202, lib/auto-link-rules.ts):
  // workspaces.link_rules (JSON, NULL = none). An older version ignores the
  // column (nothing is linked automatically), so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]).some((c) => c.name === "link_rules"))
    d.exec("ALTER TABLE workspaces ADD COLUMN link_rules TEXT");
  // Print options and presets (#215, lib/print-settings.ts): a person's
  // last choice and own presets (users.print_settings), a workspace's
  // presets (workspaces.print_presets), JSON, NULL = none. An older version
  // ignores the columns (prints as before), so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "print_settings"))
    d.exec("ALTER TABLE users ADD COLUMN print_settings TEXT");
  if (!(d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]).some((c) => c.name === "print_presets"))
    d.exec("ALTER TABLE workspaces ADD COLUMN print_presets TEXT");
  // Personal tasks (#208, lib/personal-tasks.ts): the person's own task
  // page per workspace ("Aufgabe hinzufügen" in My tasks), when a task was
  // given to someone by another person (doc_tasks.assigned_at, NULL for
  // tasks from before and the person's own), when the person last opened
  // My tasks (users.tasks_seen_at; the badge counts what came since) and
  // which document tasks were ticked off when and by whom (task_done_log,
  // "An diesem Tag erledigt" below a journal day). New tables and columns
  // only – an older version leaves them alone – so the schema number stays.
  d.exec(`CREATE TABLE IF NOT EXISTS personal_task_pages(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,created_at INTEGER NOT NULL,PRIMARY KEY(user_id,workspace_id));
    CREATE INDEX IF NOT EXISTS personal_task_pages_page ON personal_task_pages(page_id);
    CREATE TABLE IF NOT EXISTS task_done_log(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL DEFAULT '',text TEXT NOT NULL,user_id TEXT,workspace_id TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS task_done_log_at ON task_done_log(workspace_id,at);`);
  if (!(d.prepare("PRAGMA table_info(doc_tasks)").all() as { name: string }[]).some((c) => c.name === "assigned_at"))
    d.exec("ALTER TABLE doc_tasks ADD COLUMN assigned_at INTEGER");
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "tasks_seen_at"))
    d.exec("ALTER TABLE users ADD COLUMN tasks_seen_at INTEGER");
  // Why a meeting's processing failed, for administrators (#225,
  // lib/meetings.ts): meetings.error_detail next to the message people
  // see. An older version ignores the column, so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(meetings)").all() as { name: string }[]).some((c) => c.name === "error_detail"))
    d.exec("ALTER TABLE meetings ADD COLUMN error_detail TEXT");
  // The people the AI summary gave a task to and nobody has told yet
  // (lib/meetings.ts confirmMeetingAssignees): JSON ids, NULL = none. Tasks
  // from the summary notify only once a person confirms. An older version
  // ignores the column (and notifies at once, as before), so the schema
  // number stays.
  if (!(d.prepare("PRAGMA table_info(meetings)").all() as { name: string }[]).some((c) => c.name === "assignees_pending"))
    d.exec("ALTER TABLE meetings ADD COLUMN assignees_pending TEXT");
  // The "Marketplace-Prüfung" permission of an API token (lib/api-tokens.ts,
  // lib/marketplace-check.ts): 1 = the token may run the import check of
  // marketplace packages. An older version ignores the column (its tokens
  // just can't run the check), so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(api_tokens)").all() as { name: string }[]).some((c) => c.name === "marketplace_check"))
    d.exec("ALTER TABLE api_tokens ADD COLUMN marketplace_check INTEGER NOT NULL DEFAULT 0");
  // Sharing and publishing a single record (#231, lib/record-share.ts):
  // record_shares holds the record's links (kind 'link', with role,
  // password and end date like share_links) and its publication (kind
  // 'publication', at most one, viewer only). include_children is the
  // extension point for sub-pages under records and stays 0 for now.
  // record_share_fields: the properties visitors see, chosen per record
  // (no row: the default); record_share_requests the guest writes per
  // link and minute, as share_requests for page links. New tables only – an older version leaves them
  // alone (its links simply do not open) – so the schema number stays.
  d.exec(`CREATE TABLE IF NOT EXISTS record_shares(token TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL REFERENCES rows(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('link','publication')),name TEXT NOT NULL DEFAULT '',role TEXT NOT NULL CHECK(role IN ('viewer','commenter','editor')),include_children INTEGER NOT NULL DEFAULT 0,password_hash TEXT,expires_at INTEGER,created_by TEXT REFERENCES users(id),created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS record_shares_row ON record_shares(row_id,kind);
    CREATE INDEX IF NOT EXISTS record_shares_page ON record_shares(page_id);
    CREATE TABLE IF NOT EXISTS record_share_fields(row_id TEXT PRIMARY KEY REFERENCES rows(id) ON DELETE CASCADE,fields TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS record_share_requests(token TEXT NOT NULL REFERENCES record_shares(token) ON DELETE CASCADE,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS record_share_requests_token ON record_share_requests(token,created_at);`);
  // The quick search's personal visit history (#243, lib/search-visits.ts):
  // per person and page (row_id '') or record the last visit minutes,
  // newest first, comma-separated. Private to the person; bounded in
  // number and age. A new table only – the schema number stays.
  d.exec(`CREATE TABLE IF NOT EXISTS search_visits(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL DEFAULT '',visits TEXT NOT NULL,last_at INTEGER NOT NULL,PRIMARY KEY(user_id,page_id,row_id));
    CREATE INDEX IF NOT EXISTS search_visits_recent ON search_visits(user_id,last_at);
    CREATE INDEX IF NOT EXISTS search_visits_age ON search_visits(last_at);`);
  // The block id of a document task (#249, lib/doc-tasks.ts): a done task
  // whose text changes keeps its entry in task_done_log ("An diesem Tag
  // erledigt"), found by this id. NULL for tasks without an id and those
  // stored before. An older version ignores the column, so the schema
  // number stays.
  if (!(d.prepare("PRAGMA table_info(doc_tasks)").all() as { name: string }[]).some((c) => c.name === "block_id"))
    d.exec("ALTER TABLE doc_tasks ADD COLUMN block_id TEXT");
  // Schema 104 – sub-pages under records (#231, part 3): a page whose
  // parent is a database page may name one of its records in
  // pages.parent_row_id; it then sits under that record (sidebar,
  // breadcrumb, the record's "Unterseiten") and inherits the record's
  // access (lib/permissions.ts). parent_id stays the database page, so
  // every walk of the page tree (trash, moves, spaces, exports, sharing a
  // database) still finds these pages below the database. No foreign key:
  // a record in the trash is not in rows, its sub-pages wait in the trash
  // with it (lib/row-trash.ts). An older version would show them as
  // sub-pages of the database, hence the new number.
  if (!(d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).some((c) => c.name === "parent_row_id"))
    d.exec("ALTER TABLE pages ADD COLUMN parent_row_id TEXT");
  d.exec("CREATE INDEX IF NOT EXISTS pages_parent_row ON pages(parent_row_id) WHERE parent_row_id IS NOT NULL");
  // Emergency access for trusted contacts (#281, lib/emergency-access.ts):
  // emergency_contacts holds who named whom (holder → contact), the
  // waiting period, an optional length of the access and where a request
  // stands ('invited' until the contact accepts, 'accepted', 'requested'
  // with the end of the waiting period in grant_at, 'granted');
  // emergency_keys the space keys of the holder's encrypted spaces, sealed
  // in the holder's browser for the contact's public key (public_key: the
  // key they were sealed for) and handed out only while access is granted.
  // New tables only – an older version leaves them alone (no access is
  // given there) – so the schema number stays.
  d.exec(`CREATE TABLE IF NOT EXISTS emergency_contacts(id TEXT PRIMARY KEY,holder_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,contact_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,wait_days INTEGER NOT NULL,access_days INTEGER,status TEXT NOT NULL CHECK(status IN ('invited','accepted','requested','granted')),created_at INTEGER NOT NULL,accepted_at INTEGER,requested_at INTEGER,grant_at INTEGER,granted_at INTEGER,expires_at INTEGER,denied_at INTEGER,reminded INTEGER NOT NULL DEFAULT 0,keys_released INTEGER NOT NULL DEFAULT 0,UNIQUE(holder_id,contact_id));
    CREATE INDEX IF NOT EXISTS emergency_contacts_contact ON emergency_contacts(contact_id);
    CREATE INDEX IF NOT EXISTS emergency_contacts_due ON emergency_contacts(status,grant_at);
    CREATE TABLE IF NOT EXISTS emergency_keys(link_id TEXT NOT NULL REFERENCES emergency_contacts(id) ON DELETE CASCADE,space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,key_version INTEGER NOT NULL,sealed TEXT NOT NULL,public_key TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(link_id,space_id,key_version));
    CREATE INDEX IF NOT EXISTS emergency_keys_space ON emergency_keys(space_id);`);
  // Inactivity message per workspace ("dead man's switch", #282,
  // lib/dead-man-switch.ts): deadman_switches holds one switch per person
  // and workspace (gone with the membership: the foreign key on members) –
  // period, note, recipients (JSON), what counts as a sign of life, the
  // coupling to emergency access, and its state: checkin_at the last
  // explicit sign of life (arming, "Ich bin da", saving), warned the bits of
  // the warnings sent (7, 3, 1 days before) with the time of the last,
  // fired_at/fired_to the last sending. workspace_activity the last use of
  // a workspace per person (written at most hourly). mail_queue.from_name
  // the sender's display name of a message. New tables and a nullable
  // column only – an older version leaves them alone – so the schema
  // number stays.
  d.exec(`CREATE TABLE IF NOT EXISTS deadman_switches(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,enabled INTEGER NOT NULL DEFAULT 0,period_days INTEGER NOT NULL,note TEXT NOT NULL DEFAULT '',recipients TEXT NOT NULL DEFAULT '[]',source TEXT NOT NULL DEFAULT 'account' CHECK(source IN ('account','workspace')),grant_emergency INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL DEFAULT 'armed' CHECK(state IN ('armed','fired')),checkin_at INTEGER NOT NULL,warned INTEGER NOT NULL DEFAULT 0,warned_at INTEGER,fired_at INTEGER,fired_to TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(user_id,workspace_id),FOREIGN KEY(workspace_id,user_id) REFERENCES members(workspace_id,user_id) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS deadman_switches_due ON deadman_switches(enabled,state);
    CREATE INDEX IF NOT EXISTS deadman_switches_workspace ON deadman_switches(workspace_id);
    CREATE TABLE IF NOT EXISTS workspace_activity(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,at INTEGER NOT NULL,PRIMARY KEY(user_id,workspace_id));
    CREATE INDEX IF NOT EXISTS workspace_activity_workspace ON workspace_activity(workspace_id);`);
  if (!(d.prepare("PRAGMA table_info(mail_queue)").all() as { name: string }[]).some((c) => c.name === "from_name"))
    d.exec("ALTER TABLE mail_queue ADD COLUMN from_name TEXT");
  // The groups an SSO provider sent at a person's latest OpenID Connect
  // sign-in (#289, lib/sso-group-report.ts), for Administration → Users:
  // the claim read (OIDC_GROUPS_CLAIM), whether it was missing (NULL:
  // unknown), the groups (bounded), the admin group then and whether it was
  // among them. One row per account. A new table only – the schema number
  // stays.
  d.exec("CREATE TABLE IF NOT EXISTS sso_group_reports(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,at INTEGER NOT NULL,claim TEXT NOT NULL,claim_missing INTEGER,groups_json TEXT NOT NULL DEFAULT '[]',group_count INTEGER NOT NULL DEFAULT 0,admin_group TEXT NOT NULL,has_admin INTEGER NOT NULL DEFAULT 0)");
  // The introduction's follow-up (lib/getting-started.ts, lib/sample-space.ts):
  // getting_started holds per person and workspace the checklist "Erste
  // Schritte" – when it started (the introduction ended), whether it is
  // hidden, what the person said they use Flowplan for and where they come
  // from, and which items are done when (JSON {item: ms}). sample_spaces
  // names the "Beispielbereich" a person created from the introduction and
  // the pages created in it (JSON ids), so removing it removes exactly
  // those. New tables only – an older version leaves them alone (no
  // checklist, the sample is an ordinary space) – so the schema number stays.
  d.exec(`CREATE TABLE IF NOT EXISTS getting_started(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,started_at INTEGER NOT NULL,hidden_at INTEGER,goal TEXT,source TEXT,done TEXT NOT NULL DEFAULT '{}',PRIMARY KEY(user_id,workspace_id));
    CREATE INDEX IF NOT EXISTS getting_started_workspace ON getting_started(workspace_id);
    CREATE TABLE IF NOT EXISTS sample_spaces(space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_ids TEXT NOT NULL DEFAULT '[]',created_at INTEGER NOT NULL,UNIQUE(workspace_id,user_id));
    CREATE INDEX IF NOT EXISTS sample_spaces_user ON sample_spaces(user_id);`);
  // Invitation links for several people (#320, lib/invite-links.ts): per
  // link the SHA-256 of its token (the lookup; the token itself is never
  // stored in the clear), a sealed copy for "Copy" (AES-GCM, bound to the
  // link's id), role and guest flag, an optional limit of joins with the
  // count, the expiry and when it was revoked. A new table only – an older
  // version leaves it alone (its links simply do not open) – so the schema
  // number stays.
  d.exec(`CREATE TABLE IF NOT EXISTS invite_links(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,token_hash TEXT NOT NULL UNIQUE,token_sealed TEXT,role TEXT NOT NULL CHECK(role IN ('editor','viewer')),guest INTEGER NOT NULL DEFAULT 0,max_uses INTEGER,uses INTEGER NOT NULL DEFAULT 0,expires_at INTEGER NOT NULL,created_by TEXT REFERENCES users(id),created_at INTEGER NOT NULL,revoked_at INTEGER);
    CREATE INDEX IF NOT EXISTS invite_links_workspace ON invite_links(workspace_id,expires_at);`);
  // "Als Bibliothek anzeigen" per space (#329, lib/library.ts): 1 shows the
  // space as a library of books instead of its whole tree in the sidebar.
  // An older version ignores the column (the space shows as before), so
  // the schema number stays.
  if (!(d.prepare("PRAGMA table_info(spaces)").all() as { name: string }[]).some((c) => c.name === "library"))
    d.exec("ALTER TABLE spaces ADD COLUMN library INTEGER NOT NULL DEFAULT 0");
  // Formatted notification messages (#330, lib/notify-text.ts):
  // notifications.markup holds the inline Markdown of a workflow's or a
  // rule's message (with the title) when it has formatting; `body` stays
  // its plain text for every other channel. A nullable column only – an
  // older version reads the plain body – so the schema number stays.
  if (!(d.prepare("PRAGMA table_info(notifications)").all() as { name: string }[]).some((c) => c.name === "markup"))
    d.exec("ALTER TABLE notifications ADD COLUMN markup TEXT");
  migrateFlashcards(d);
  migrateStudyReminders(d);
  migrateServerMetrics(d);
  migrateErrorDetails(d);
  migrateSharedJobState(d);
  migrateRestartEvents(d);
  // Schema 105 – suspended new cards (#341, docs/specs/flashcards.md §8.1).
  migrateSuspendedNewCards(d);
  // FSRS weights per part of a deck (#344, lib/study-params.ts):
  // study_prefs.group_params of the deck's row holds the person's weights
  // per sub-deck and card type (JSON). A nullable column only – an older
  // version ignores it (those cards then use the deck's weights) – so the
  // schema number stays.
  if (!(d.prepare("PRAGMA table_info(study_prefs)").all() as { name: string }[]).some((c) => c.name === "group_params"))
    d.exec("ALTER TABLE study_prefs ADD COLUMN group_params TEXT");
  // Schema 106 – indexes for the permission checks and the page tree
  // (#383): the groups and workspaces of a person (every grant check asks
  // for the groups, the sidebar for the memberships), the pages below a
  // page, and the records with their own access (most records inherit, so
  // this index stays small; the checks of record permissions read only
  // these). Indexes only – an older version uses them as well – but the
  // number tells PostgreSQL to add them (lib/db-driver/pg-current.ts).
  d.exec(`CREATE INDEX IF NOT EXISTS group_members_user ON group_members(user_id);
    CREATE INDEX IF NOT EXISTS members_user ON members(user_id);
    CREATE INDEX IF NOT EXISTS pages_parent ON pages(parent_id);
    CREATE INDEX IF NOT EXISTS rows_restricted ON rows(page_id) WHERE access<>'inherit';`);
  // Schema 107 – AI quotas (#382, lib/ai/quota.ts).
  migrateAiQuotas(d);
  // Schema 108 – the links in the text of pages and records (#383,
  // lib/text-links.ts) for the backlinks, instead of a LIKE over all HTML
  // on every page GET. The triggers mark changed sources (also when an
  // older version writes); the data step "text-links-107" marks all once.
  migrateTextLinks(d);
  // Schema 109 – version counters for what the bootstrap caches across
  // requests (#383, lib/cache-versions.ts): the roles of pages and the page
  // list of a workspace. Triggers move them with every write that can
  // change them, also by an older version or another instance.
  migrateCacheVersions(d);
  // Schema 110 – the previews of record texts kept (#383,
  // lib/record-previews.ts) instead of sanitising every record's HTML on
  // every opening of its database.
  migrateRecordPreviews(d);
  // Schema 115 – widget pushes (iOS) and profiles whose app keeps its
  // registration without notifications (lib/widget-push.ts).
  migrateWidgetPush(d);
  // Schema 116 – a notebook's attachments (lib/notebook.ts, #392).
  migrateNotebookAttachments(d);
  // Schema 117 – the AI model per person, group and role (lib/ai/model-policy.ts).
  migrateAiModelRules(d);
  // Schema 118 – a change of a space (order, name, icon) moves its
  // workspace's "pages:" version: the live signal tells the other tabs.
  migrateSpaceVersions(d);
  // Schema 119 – a pending change of the e-mail address (#405,
  // lib/email-change.ts): the new address on its links in auth_tokens.
  migrateEmailChange(d);
  // Schema 120 – limits per group (lib/user-limits.ts) and the model after
  // a used-up AI quota (lib/ai/quota.ts).
  migrateGroupLimits(d);
  // Schema 121 – accounts with an unconfirmed address marked for deletion
  // (#436, lib/unconfirmed-deletion.ts).
  migrateUnconfirmedDeletions(d);
  // Schema 122 – a limit for going on after a used-up AI quota
  // (lib/ai/quota.ts): after_limits and the usage of the continuation.
  migrateAiAfterLimits(d);
  // Schema 123 – directory group memberships made by hand (#451,
  // lib/directory-groups.ts).
  migrateDirectoryGroupMembers(d);
  // Schema 124 – the highlight colour of a text comment thread (#450).
  migrateInlineThreadColor(d);
  // Schema 125 – formatted page and record comments with attachments,
  // page mentions and link previews (#450, lib/comment-extras.ts).
  migrateCommentRichBody(d);
  // Schema 126 – page and record comments edited (#450): their version and
  // when they were last edited.
  migrateCommentEdits(d);
  // Schema 127 – who heard of a whiteboard comment's mention (#455,
  // lib/whiteboard-comments-server.ts).
  migrateBoardMentionNotices(d);
  // Schema 128 – the CalDAV version of a synced event (#460, lib/calendar-sync.ts).
  migrateCalendarSyncEtags(d);
  // Schema 129 – where "Aufgabe hinzufügen" of My tasks writes (#457,
  // lib/my-task-target.ts) and "Erledigte Aufgaben durchstreichen" (#458,
  // lib/done-strike-pref.ts).
  migrateMyTaskTarget(d);
  // Schema 130 – drafts of saved page templates (#461,
  // lib/template-drafts.ts).
  migrateTemplateDrafts(d);
  // Schema 131 – what each person has staged in unfinished uploads
  // (#493–#495, lib/staging-quota.ts).
  migrateStagedUploads(d);
  // Schema 132 – "Auch Aufgaben ohne Person aus meinen Seiten" in My tasks
  // (#511, lib/unassigned-tasks-pref.ts).
  migrateUnassignedTasksPref(d);
  // Schema 133 – "Schriftart" per person (#512, lib/personal-font.ts).
  migratePersonalFont(d);
  // Schema 134 – failures of third-party services, counted apart from the
  // server errors (#514, lib/error-details.ts).
  migrateUpstreamFailures(d);
  // Schema 135 – the appearance a shared or published page shows its
  // visitors (#526, lib/public-appearance.ts).
  migratePublicAppearance(d);
  // Schema 136 – what a notification is, besides its text
  // (lib/notification-display.ts): who caused it, its type and parameters.
  migrateNotificationFields(d);
  // Schema 137 – "Heute" favourites of journals (#537, lib/today-favorites.ts).
  migrateTodayFavorites(d);
  // Schema 138 – "Bis … – frei wählbar" for model rules (#538, lib/ai/model-policy.ts).
  migrateModelRuleChoice(d);
  // Schema 139 – the default of a choice: smallest or most capable (lib/ai/model-policy.ts).
  migrateModelRuleDefault(d);
  // Schema 140 – the workspace as a library and its hidden places (#564,
  // lib/workspace-navigation.ts).
  migrateWorkspaceNavigation(d);
  // Schema 141 – what the weekly error digest knows of each error
  // signature beyond the 14 days of the error details (lib/error-digest.ts).
  migrateErrorDigest(d);
  // Schema 142 – "Symbole unten in der Seitenleiste" per person (#589,
  // lib/sidebar-tools-pref.ts).
  migrateSidebarToolsPref(d);
  // Schema 143 – reports of content on public pages ("Inhalt melden",
  // lib/content-reports.ts).
  migrateContentReports(d);
  // Schema 144 – why an account is disabled: dormant after a time without
  // sign-in, or locked by an administrator (lib/dormant-accounts.ts).
  migrateDisabledReason(d);
  // Schema 145 – a person's own accent and background (#796,
  // lib/workspace-theme.ts shownLook).
  migratePersonalLook(d);
  // Schema 146 – "Zugang für jemanden anfragen" (#528, lib/share-requests.ts).
  migrateShareRequests(d);
  // Schema 147 – a journal as the target of "Aufgabe hinzufügen" in My
  // tasks (#803, lib/my-task-target.ts).
  migrateMyTaskTargetKind(d);
  // Schema 148 – archived and verified pages (#806, lib/page-archive.ts,
  // lib/page-review.ts).
  migratePageArchive(d);
  // Schema 149 – card actions and deck options of flashcards (#811,
  // lib/study-cards.ts): flags and leeches per person, the log of manual
  // changes (bury, suspend, reset, due date) and own deck options.
  migrateCardActions(d);
  // Schema 150 – recurring tasks in documents and page reminders (#810,
  // lib/task-repeat.ts, lib/page-reminders.ts).
  migrateTaskRepeatAndReminders(d);
  // Schema 151 – drawing blocks in record documents (#812,
  // lib/page-ink-store.ts): page_ink.row_id.
  migrateRecordInk(d);
  // Schema 152 – tape on notebook sheets (#814, lib/notebook-organize-model.ts).
  migrateSheetTapes(d);
  // Schema 153 – transcription minutes per person and month, and the
  // reservations of running transcriptions (#817, lib/transcription-quota.ts).
  migrateTranscriptionUsage(d);
  // Schema 154 – sub-spaces (#818, lib/subspaces.ts): spaces.parent_id and
  // the overview of a sub-space.
  migrateSubspaces(d);
  // Schema 155 – when each person last made something public, for the
  // daily limit of new public links and publications (#819,
  // lib/public-sharing.ts).
  migratePublicShareEvents(d);
  // Schema 156 – the properties My tasks shows per task database, chosen
  // per person (#820, lib/my-task-properties.ts).
  migrateMyTaskProperties(d);
  // Schema 157 – who made a photo from the image library (#831,
  // lib/image-library.ts), shown with the cover.
  migrateFileCredits(d);
  // Schema 158 – spam protection of anonymous forms (#847,
  // lib/form-protection.ts).
  migrateFormProtection(d);
  // Schema 159 – building blocks switched off per workspace (#836,
  // lib/workspace-modules.ts): workspaces.modules_off and modules_off_by.
  migrateWorkspaceModules(d);
  // Schema 160 – "Textgröße" per person (#857, lib/text-size-pref.ts).
  migrateTextSize(d);
  // Schema 161 – what the cards of a sub-space's overview show (#858,
  // lib/subspace-tree.ts cardFieldsOf): spaces.card_fields.
  migrateSpaceCardFields(d);
  // Schema 162 – groups that come with an invitation (#861,
  // lib/invite-groups.ts): invite_links.group_ids and invites.group_ids.
  migrateInviteGroups(d);
  // Schema 163 – every option of a select or multi-select has its colour
  // (#868, lib/option-colors.ts): the options from before get theirs in
  // the data step option-colors-163 (lib/data-steps.ts, on both
  // databases). No table changes; the number marks the stored colours.
  // Schema 164 – "Seiten öffnen zum" (#938, lib/page-mode.ts):
  // users.page_mode and spaces.page_mode.
  migratePageMode(d);
  // Schema 165 – sorting the capture inbox (#940, lib/inbox-sort.ts): the
  // person's rules and the history of where they moved inbox items.
  migrateInboxSort(d);
  // Schema 166 – a tag's chosen colour and its icon (#948, lib/tag-look.ts):
  // page_tags.color_auto and page_tags.icon.
  migrateTagLook(d);
  // Schema 167 – reusing files of the media library and finding duplicates
  // (#947, lib/file-links.ts, lib/file-hashes.ts): files.sha256 and
  // file_links.
  migrateFileReuse(d);
  // Schema 168 – protected pages (#950, lib/protected-pages.ts):
  // pages.protected_at, space_protection and space_unlocks.
  migrateProtectedPages(d);
  // Schema 169 – chat (#951, lib/chat.ts): channels per space, direct
  // conversations, messages, reactions, read state, attachments, links to
  // what was made of a message; workspaces.modules_on (features that are
  // off until switched on) and workspaces.chat_retention_days.
  migrateChat(d);
  // Schema 170 – calls on pages and whiteboards (#952, lib/calls/store.ts):
  // calls and call_members; workspaces.modules_on (features that are off
  // until the owners switch them on, lib/feature-modules.ts OPT_IN_MODULES).
  migrateCalls(d);
  // Schema 171 – the chat's extras (#951, lib/chat-extras.ts): encrypted
  // channel names, pinned messages, scheduled messages, reminders of
  // messages, read receipts in direct conversations, files uploaded into a
  // conversation.
  migrateChatExtras(d);
  // Schema 173 – scheduled meetings (#953, lib/scheduling/): meetings with
  // their attendees (members and invited addresses), occurrences of a
  // series with their minutes pages, time polls, the waiting room of guest
  // links, action items taken over; users.freebusy_off. (172 is taken by
  // the chat's and calls' extras of a parallel branch.)
  migrateScheduling(d);
  // Schema 172 – presence and status in the chat (#951, lib/chat-presence.ts):
  // user_status (a custom status, do not disturb, quiet hours) and
  // chat_messages.call_id (the message that announces a call, #952).
  migrateChatStatus(d);
  // Schema 174 – the media server of calls (#954, lib/calls/media.ts):
  // recordings with everyone's consent, webinars and their Q&A, breakout
  // rooms, people removed from a call.
  migrateCallMedia(d);
  // Schema 175 – meeting guests answer recording requests (#954, #953):
  // call_guest_consents.
  migrateGuestConsents(d);
  // Schema 176 – more than one device in a call (lib/calls/store.ts):
  // call_devices, the devices a person added beside their main one.
  migrateCallDevices(d);
  // Schema 177 – calls in the apps (#955, lib/calls/app-tokens.ts,
  // lib/calls/ring-end.ts, lib/mobile-chat-share.ts): call tokens and
  // one-time answer tickets, who was rung for which call, and the share
  // token of an app installation.
  migrateAppCalls(d);
  // Schema 178 – "Ton beim Abhaken von Aufgaben" (#960,
  // lib/task-done-sound.ts): users.task_done_sound. 
  migrateTaskDoneSound(d);
  // Schema 179 – folded due groups in My tasks (#961,
  // lib/my-tasks-folded.ts): users.my_tasks_folded.
  migrateMyTasksFolded(d);
  // Schema 183 – the chat's Slack import and typing indicator (#951,
  // lib/chat-slack-import.ts, lib/chat-typing.ts): where a channel or a
  // message came from (import_key), the name of an imported writer without
  // an account (import_author) and users.chat_typing. (179–182 are taken by
  // parallel branches.)
  migrateChatImport(d);
  // Schema 184 – a guest link for a running call (#974,
  // lib/scheduling/call-guest-link.ts): call_guest_links, and
  // sched_guests.link_id with meeting_id no longer required.
  migrateCallGuestLinks(d);
  // Schema 185 – a channel's settings (#951, lib/chat-settings.ts): its
  // icon, description, linked page and rules (who posts, @channel, calls,
  // threads only, slow mode, retention), channel admins, and per person a
  // snooze and having left a public channel.
  migrateChatSettings(d);
  // Schema 186 – folded records in a database's feed view (#981,
  // lib/feed-folds.ts): page_view_prefs.feed_folds.
  migrateFeedFolds(d);
  // Schema 187 – the person's own order of their workspaces (#991,
  // lib/user-workspace-order.ts): users.workspace_order.
  migrateWorkspaceOrder(d);
  // Schema 188 – voice rooms and video clips (calls package,
  // lib/chat-rules.ts, lib/clips.ts): chat_channels.voice and video_clips.
  migrateVoiceRoomsAndClips(d);
  // Schema 189 – "Uhrzeit" per person (#986, lib/clock-pref.ts): users.clock.
  migrateClockPref(d);
  // Schema 190 – in-call features with server state (calls package,
  // lib/calls/polls.ts, lib/calls/roles.ts, lib/calls/captions.ts,
  // lib/calls/history.ts, lib/calls/page-share.ts).
  migrateCallFeatures(d);
  // "Verwandte Seiten" of records folded or open (lib/page-view-prefs.ts):
  // a new nullable column an older version leaves alone, so the schema
  // number stays.
  migrateRelatedPref(d);
  // "Seiten öffnen" per person (#859, lib/page-open-pref.ts): a new
  // nullable column an older version leaves alone, so the schema number
  // stays.
  migratePageOpenPref(d);
  // "Seitenleiste mit Tabs" per person (#1082, lib/sidebar-tabs-pref.ts): a
  // new nullable column an older version leaves alone, so the schema
  // number stays.
  migrateSidebarTabsPref(d);
  // Which sidebar tabs show and in which order (#1082,
  // lib/sidebar-tabs.ts SidebarTabLayout): a new nullable column an older
  // version leaves alone, so the schema number stays.
  migrateSidebarTabLayout(d);
  // A spotlight for everyone in a call (calls package, lib/calls/
  // spotlight.ts): a new nullable column an older version leaves alone, so
  // the schema number stays.
  migrateCallSpotlight(d);
  // A reminder of a task that is done waits (#1025, lib/page-reminders.ts):
  // a new nullable column an older version leaves alone, so the schema
  // number stays.
  migratePageReminderPaused(d);
  // Schema 191 – the media server per call (lib/calls/route.ts):
  // calls.media_route.
  migrateCallMediaRoute(d);
  // Schema 192 – statistics of chat and calls for the monitoring
  // (lib/comms-stats.ts): metrics_comms_day, metrics_calls_open and an
  // index of chat messages by time.
  migrateCommsStats(d);
  // Schema 193 – the panels below pages and records per account and as a
  // workspace's default (#1015, lib/discovery-panels.ts):
  // users.discovery_panels and workspaces.discovery_panels.
  migrateDiscoveryPanels(d);
  // Schema 194 – the records of a database in their order: an index
  // rows(page_id,position).
  migrateRowOrder(d);
  // Schema 195 – versions of a database stored compressed
  // (lib/version-payload.ts): snapshots.html_gzip and snapshots.html_bytes.
  migrateVersionCompression(d);
  // Schema 196 – what changed in a database's records since a tab last
  // loaded them (lib/row-delta.ts): row_seq, row_changes and their triggers.
  migrateRowChanges(d);
  // Schema 197 – "Heute fällig" once per record (#1040, lib/doc-tasks.ts
  // processDueTasks): task_reminders.row_id in the primary key. The
  // notification kind "task_due" and the preferences copied from
  // "reminder" are a data step (lib/data-steps.ts taskDueKind).
  migrateTaskRemindersRow(d);
  // Schema 198 – the postpone options of My tasks per person (#1031,
  // lib/postpone-options.ts): users.postpone_options.
  migratePostponeOptions(d);
  // Also schema 198 (unreleased with it) – an index files(page_id) for the
  // storage of a workspace, upload quotas and deleting pages (#1055).
  migrateFilesPageIndex(d);
  // Schema 199 – "Auf Whiteboards" (#1072, lib/whiteboard-backlinks.ts):
  // whiteboard_cards, the page and record cards of every board, and
  // whiteboard_card_dirty with its triggers.
  migrateWhiteboardCards(d);
  // Schema 200 – comments that can't be changed after sending (#1090,
  // lib/comment-lock.ts): comments.locked_at, and a comment removed by a
  // workspace owner: comments.removed_by and comments.removed_at.
  migrateCommentRemoved(d);
  // Schema 201 – the activity of records (#1091, lib/row-activity.ts):
  // row_activity, row_activity_queue and the triggers that fill the queue.
  // (200 is #1090; this step needs nothing of it.)
  migrateRowActivity(d);
  // Schema 202 – replies to requesters by e-mail (#1093,
  // lib/requester-mail.ts): inbound_addresses.replies/requester_field,
  // comments.kind/external_from/mail_original, the mail_queue's threading
  // and attachment columns, requester_threads, requester_mails,
  // inbound_review and inbound_sender_hits.
  migrateRequesterMail(d);
  // Schema 203 – replies only to known requester addresses (#1093,
  // lib/requester-mail.ts): requester_known, inbound_addresses.replies_unknown
  // and requester_mails.recipients.
  migrateRequesterKnown(d);
  // Schema 204 – a sort by a select or multi-select follows the options'
  // order unless it says `by: "name"` (#1105, lib/sort-by.ts): the sorts
  // from before get `by: "name"` in the data step sort-by-name-204
  // (lib/data-steps.ts, on both databases). No table changes; an older
  // version would drop `by` and sort every such view alphabetically.
  // The values a page turned from a record carries (#1098,
  // lib/page-record-values.ts): page_record_origins. An older version
  // ignores the table, so no new number.
  migratePageRecordOrigins(d);
  // The licence of a picture from Openverse (#1128, lib/image-library.ts):
  // file_credits.title, license and license_url. An older version leaves
  // the columns empty and shows no credit for providers it doesn't know,
  // so no new number.
  migrateFileCreditLicense(d);
  // Schema 205 – instance and workspace branding and domain branding
  // profiles (#1127, lib/branding.ts): brandings and branding_assets.
  migrateBranding(d);
  // Schema 206 – PDF templates (#1206, lib/pdf-templates.ts): pdf_templates.
  migratePdfTemplates(d);
  // Given-up e-mails an administrator acknowledged (#1208,
  // lib/mail-failures.ts): mail_queue.failed_at, acked_at and acked_by. An
  // older version ignores the columns and counts acknowledged failures as
  // given up again, so no new number.
  migrateMailFailureAck(d);
  // "Verwandte Seiten" and "Verlinkt von" folded below pages (#1201,
  // lib/discovery-folds.ts): users.discovery_folds. An older version
  // ignores the column and shows both open, so no new number.
  migrateDiscoveryFolds(d);
  // The earlier names of a renamed file (#1143, lib/file-live-names.ts):
  // files.former_names. An older version ignores the column (blocks show
  // the name they were made with), so no new number.
  migrateFileFormerNames(d);
  // The search of a database's records (#1170, lib/cell-search.ts): the
  // text of every cell in cell_search. An older version leaves it alone and
  // the index catches up from row_changes (schema 196), so no new number.
  migrateCellSearch(d);
  // SCIM links an existing account only by users.email_verified: the
  // administrators with e-mail and password from before get it in the data
  // step admin-email-verified-206 (lib/data-steps.ts, on both databases).
  // No table changes, so no new number.
  // Schema 207 – incoming webhooks of chat channels (#1234,
  // lib/chat-webhooks.ts): chat_webhooks and the webhook columns of
  // chat_messages.
  migrateChatWebhooks(d);
  // Schema 208 – comments imported through the API (#1263,
  // lib/record-import.ts): comments.import_author, the original author's
  // name. An older version would show such a comment as written by the
  // member who imported it, hence the number.
  migrateCommentImport(d);
  // Schema 209 – SLA tracking for tickets (#1264, lib/sla-server.ts): row_sla.
  // (208 is the ticket import of #1263; this step needs nothing of it.)
  migrateSla(d);
  // Schema 211 – the clock a person's devices last reported (#1276,
  // lib/user-clock.ts): users.device_hours24 and device_clock_at.
  migrateDeviceClock(d);
  // Schema 212 – notes nested in a ticket import (#1285,
  // lib/record-import.ts): comments.import_ref, the note's id in the other
  // tool (a re-run skips the notes a record already has), comments.internal
  // (1: only for the team, marked "Intern"; never to guests) and
  // comments.system (1: a system line of the other tool, shown like the
  // record's activity). An older version would show internal notes to
  // guests, hence the number. (209 and 211 are taken by other branches.)
  migrateCommentNotes(d);
  // "Unterseiten-Liste" (#1283) and "Seitenkommentare" (#1282) per person
  // (lib/page-layout-prefs.ts): users.subpage_list and users.page_comments.
  // An older version ignores the columns and shows the list and the panel
  // as before, so no new number.
  migratePageLayoutPrefs(d);
  // Results from transcripts and texts (#1317, lib/ai/results.ts):
  // ai_results (what was added from a source, so a re-run does not add it
  // twice), ai_result_mappings (where tasks and decisions of a meeting
  // series, a page or a person's recordings go) and ai_result_sets
  // (suggestions prepared after processing). An older version ignores the
  // tables, so no new number.
  migrateAiResults(d);
  // Schema 213 – Flowlets (#1318, lib/flowlets.ts): bundles Flowplan hosts
  // as block extensions. plugins.kind ('url' as before, 'bundle'),
  // plugins.active_version (the SHA-256 of the version that loads),
  // plugins.blocked (switched off by an administrator), plugin_versions (one
  // immutable row per uploaded bundle) and plugin_consents (the grants
  // approved per version), and groups.rights (the group permission
  // "flowlets.create"). An older version would show a bundle as a broken
  // block extension, hence the number.
  migrateFlowlets(d);
  // Still pictures of Flowlets (#1318, lib/flowlet-snapshots.ts):
  // flowlet_snapshots, one checked tree per block of a page (or of a
  // record's document), its id "<page>/<row>/<block>". An older version
  // ignores the table (published pages show the block's name), so no new
  // number.
  migrateFlowletSnapshots(d);
  // Personal filters (#1347, lib/personal-filters-server.ts):
  // view_personal_filters, a person's own filters on top of a view's, per
  // page and view. An older version ignores the table (and shows the view
  // with its saved filters), so no new number.
  migrateViewPersonalFilters(d);
  // The mail client's vault (docs/specs/mail.md, lib/mail-vault-server.ts):
  // mail_vault, one row of ciphertext per person – the mail accounts with
  // their credentials, encrypted in the browser with a key the server never
  // sees. An older version ignores the table (and offers no mail), so no
  // new number.
  migrateMailVault(d);
  // Shared mailboxes (docs/specs/mail.md "Shared mailboxes",
  // lib/mail-shares.ts): mail_vault.public_key / private_key (the vault's
  // key pair, the private key encrypted in the browser), mail_shares (one
  // encrypted account per shared mailbox), mail_share_people (who it is
  // shared with) and mail_share_keys (the mailbox key sealed for each
  // person). An older version ignores the columns and tables (and shows
  // no shared mailboxes), so no new number.
  migrateMailShares(d);
  // The team inbox of shared mailboxes (#1442, lib/mail-share-inbox.ts):
  // mail_share_inbox, one encrypted document per shared mailbox
  // (assignments, statuses and internal notes, encrypted with the mailbox
  // key). An older version ignores the table, so no new number.
  migrateMailShareInbox(d);
  // Website icons beside mail (#1903, lib/mail-icons.ts): mail_vault.icons
  // (1: the person switched them on for an account) and mail_icons, the
  // icons fetched for a person – under a keyed hash instead of the domain,
  // the picture sealed (NULL: the website has none). An older version
  // ignores both (and shows no icons), so no new number.
  migrateMailIcons(d);
  // Mail fetched by the server (#1981, lib/mail-fetch.ts), off until a
  // person switches it on for an account: mail_fetch, one row per person and
  // mail account with its sign-in (sealed, lib/secret-box.ts), the unread
  // count of the last check and how far attachments were saved. An older
  // version ignores the table (and fetches nothing), so no new number.
  migrateMailFetch(d);
  // Device calendars (lib/device-calendars.ts): device_calendar_links (a
  // calendar of a person's phone or Mac → its database) and
  // device_calendar_items (an event → its record). An older version ignores
  // the tables (the records stay, editable), so no new number.
  migrateDeviceCalendars(d);
  // How a synced calendar event counts in free/busy (lib/calendar-sync.ts,
  // lib/scheduling/freebusy.ts): calendar_sync_items.free_busy – NULL busy,
  // 'free' (transparent) or 'oof' (out of office). An older version ignores
  // the column (every event counts as busy, as before), so no new number.
  migrateCalendarSyncShow(d);
  // Themes (docs/specs/themes.md, lib/ui-themes-server.ts): ui_themes (the
  // instance's, a workspace's and a person's own themes as their
  // flowplan.theme JSON), workspaces.ui_theme (the workspace's default) and
  // users.ui_theme (a person's own choice; NULL: the workspace's). An older
  // version ignores them and shows Flowplan's own look, so no new number.
  migrateUiThemes(d);
  // Publishing a whole space and the side bar of published pages
  // (docs/content/docs/publishing.md, lib/publication.ts):
  // publications.space_id – the space a publication shows (its start page
  // holds the publication and the token) – and publications.sidebar (0: no
  // side bar). An older version reads a space's publication as its start
  // page with the sub-pages joining by themselves (less is public, not
  // more) and shows no side bar, so no new number.
  migratePublicationSite(d);
  // Guest comments per link (lib/shared-content.ts): shared_comments.token,
  // the share link (or record link) a comment was written through; its
  // visitors see only those. Older comments (NULL) stay with the members.
  // An older version ignores the column (and shows every guest comment on
  // every link, as before), so no new number.
  migrateSharedCommentTokens(d);
  // Publications switched off by their owner (#1413, lib/publication.ts
  // parkPublication): publication_parked keeps the address, password, end
  // date and settings aside, so switching on again brings back the same
  // publication. No reader of publications sees it. An older version
  // ignores the table (and publishes anew, as before), so no new number.
  migratePublicationParked(d);
  // Whether a passkey verifies the person (lib/two-factor-policy.ts):
  // passkeys.user_verified – NULL unknown (added before), 0 not seen,
  // 1 seen at registration or sign-in. An older version ignores the
  // column (and counts every passkey as before), so no new number.
  migratePasskeyVerification(d);
  // Unlocking a journal's PIN with a passkey (docs/content/docs/journal.md,
  // lib/journal-extras.ts): journal_settings.lock_set_by – who set the PIN;
  // only they may unlock with their passkey. NULL for PINs set earlier (the
  // journal's creator counts then). An older version ignores the column, so
  // no new number.
  migrateJournalLockSetter(d);
  // Unlocking in the iPhone, iPad and Android app with Face ID, Touch ID or
  // the fingerprint (lib/app-unlock.ts, lib/mail-vault.ts): app_unlock_keys
  // – per session the SHA-256 of the secret the app keeps behind the
  // biometrics and the journals and spaces it opens – and
  // mail_vault.wrapped_key_devices, the vault key wrapped for such apps. An
  // older version ignores both (the PIN, the password and the passphrase
  // still open everything), so no new number.
  migrateAppUnlock(d);
  // Indexes for what opening a page, the sidebar and the administration
  // read by page or person (migrateLookupIndexes). An older version keeps
  // them unused, so no new number.
  migrateLookupIndexes(d);
  // Serial mail (#1441, docs/specs/mail.md "Serial mail", lib/serial-mail.ts):
  // serial_mail_sends, one row per mail of a run – the record, who sent it,
  // the subject once sent, the hash of its unsubscribe link and the
  // checkbox an unsubscribe ticks. The record's timeline reads it. An older
  // version ignores the table (its unsubscribe links then lead nowhere), so
  // no new number.
  migrateSerialMail(d);
  // The properties a CardDAV address book carries (#1444, lib/carddav.ts):
  // carddav_accesses.fields and carddav_profile_links.fields – a JSON list,
  // NULL for all. An older version ignores the columns (and serves every
  // property, as before), so no new number.
  migrateCardDavFields(d);
  // The Apple Watch (#1471, lib/watch-tokens.ts, docs/specs/watch.md):
  // watch_tokens (a watch's own narrow token, bound to the phone app's
  // session it was issued from), watch_pins (the database fields a person
  // pinned for quick actions on the watch), watch_action_log (the results
  // of the watch's actions by their client id, so a retry acts once) and
  // watch_audio (a voice note uploaded before its capture). An older
  // version ignores the tables (and offers no watch), so no new number.
  migrateWatch(d);
  // Displays (#1473, lib/displays/store.ts, docs/specs/displays.md):
  // displays (a paired TV or tablet with a token of its own, no person),
  // display_pairs (codes waiting for an administrator, ten minutes) and
  // display_items (what a display shows and whose rights that has). An
  // older version ignores the tables, so no new number.
  migrateDisplays(d);
  // Meeting rooms (#1472, lib/rooms/, docs/specs/displays.md §4): rooms,
  // room_workspaces (which workspaces may book one), room_bookings (the link
  // to a scheduled meeting or a calendar's record, which it follows) and
  // room_slots (the times the room is held, one per occurrence). An older
  // version ignores the tables (and offers no rooms), so no new number.
  migrateRooms(d);
  // Presenting on a display and live notes in a room (#1479, #1478):
  // displays.present (opened for presenting), room_bookings.show_notes (the
  // organizer shows the notes in the room) and display_presentations (who
  // presents what on which display now). An older version ignores them.
  migrateDisplayPresent(d);
  migrateDisplaySends(d);
  // A record's own history (CRM, #1439/#1440, lib/record-entries.ts):
  // record_entries – calls, meetings and notes typed on the record and
  // mails attached to it on purpose (what a mail card shows). An older
  // version ignores the table, so no new number.
  migrateRecordEntries(d);
  // Proactive warnings to administrators (#1558, lib/ops-warnings-server.ts):
  // ops_warnings – the warnings that hold now, one row per trigger and
  // subject (host, queue, service), claimed before a message goes out – and
  // mail_queue.queued_at (since when a mail waits; NULL for older rows). An
  // older version ignores them, so no new number.
  migrateOpsWarnings(d);
  // Appointments (#1655, lib/appointments/): public booking pages with their
  // appointment types, the bookings and what visitors told about
  // themselves. An older version ignores the tables (and offers no booking
  // pages; the booked meetings stay), so no new number.
  migrateAppointments(d);
  // Schema 214 – calendars of the booking pages (#1666,
  // lib/appointments/calendars.ts): calendar_connections.scope (what the
  // provider allows Flowplan; NULL: made for syncing, everything),
  // calendar_oauth_flows.intent, appt_calendars and appt_events. An older
  // version would refresh a connection with rights it does not have and
  // give away times the calendars take, hence the number.
  migrateAppointmentCalendars(d);
  // Schema 215 – additions to the booking pages (#1667): appt_links (links
  // for a single booking, lib/appointments/one-time.ts) and on
  // appt_bookings the link a booking came through and what happened
  // afterwards (lib/appointments/afterwards.ts). An older version would let
  // a link be used twice and drop the new settings of a type on saving,
  // hence the number.
  migrateAppointmentExtras(d);
  // Schema 216 – team booking pages (#1656, lib/appointments/team.ts): who
  // is in a team, the hosts of a type and further hosts of a booking; a
  // team's bookings stay when their host goes. An older version would take
  // a booking's first host for its only one, hence the number.
  migrateAppointmentTeams(d);
  // Schema 217 – booking pages elsewhere (#1657): the websites that may show
  // a page (lib/appointments/embed.ts) and a booking whose visitor is still
  // to be entered in a database (lib/appointments/entries.ts). An older
  // version would drop a type's setting for that on saving, hence the number.
  migrateAppointmentSites(d);
  // Schema 218 – folders (#1658, lib/folders.ts): pages of the kind
  // "folder" and files.in_folder. An older version knows no such page and
  // would take the files of a folder, which no text names, for unused,
  // hence the number.
  migrateFolders(d);
  // Schema 219 – file versions (#1659, lib/file-versions.ts): the content of
  // a file under a key of its own (files.content_key) and the earlier ones
  // in file_versions. An older version would serve and copy the first
  // content of a replaced file, hence the number.
  migrateFileVersions(d);
  // Schema 220 – whole folders (#1660, lib/folder-tree.ts): the hash a photo
  // had before its location was removed (files.source_sha256). An older
  // version would leave it standing when it replaces the content, hence the
  // number.
  migrateSourceHash(d);
  // Schema 221 – links to collect files in a folder (#1661,
  // lib/collect-links.ts): collect_links, the visits through them and who
  // sent which file. An older version would show the link's owner as the
  // person who uploaded a visitor's file and keep the visitors' addresses
  // for good, hence the number.
  migrateCollectLinks(d);
  // Schema 222 – editing office files (#1664, lib/office-sessions.ts,
  // lib/office-locks.ts): office_tokens and office_locks. An older version
  // would leave the rights of an open editor standing when an account is
  // deleted or merged, hence the number.
  migrateOfficeEditing(d);
  // Schema 223 – folders over WebDAV (#1663, lib/webdav.ts): app passwords,
  // locks and what is only there for a moment. An older version would keep a
  // deleted or merged account's app passwords, hence the number.
  migrateWebdav(d);
  // Schema 224 – folders in end-to-end encrypted spaces (#1662,
  // lib/e2ee-folders.ts): files.cipher, file_versions.cipher and
  // e2ee_file_thumbs. An older version would refuse such folders and restore
  // a version without its encrypted name, hence the number.
  migrateEncryptedFolders(d);
  // Git export of a space with its sub-spaces (#1708,
  // lib/space-git-export.ts): space_git_exports.subspaces. 0 for the rows
  // that are there, so nothing more reaches a repository unasked. An older
  // version ignores the column (and exports without sub-spaces, as before),
  // so no new number.
  migrateSpaceGitSubspaces(d);
  // Links that take one file from an AI assistant (#1751,
  // lib/mcp-upload-links.ts): they live ten minutes and go with the API token
  // that made them. An older version ignores the table, so no new number.
  migrateMcpUploadLinks(d);
  // Flowplan's own office editors (lib/office-live.ts): office_rooms and
  // office_updates, there only while somebody edits a file. An older version
  // ignores them, so no new number.
  migrateOfficeLive(d);
  // Full width for a folder's subfolders as well (#1899,
  // lib/folder-width.ts): pages.full_width_below. An older version ignores
  // the column and shows the subfolders at their own width, so the number stays.
  if (!(d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).some((c) => c.name === "full_width_below"))
    d.exec("ALTER TABLE pages ADD COLUMN full_width_below INTEGER NOT NULL DEFAULT 0");
  // Schema 226 – apps that connect to /api/mcp by signing in (#1862,
  // lib/oauth.ts). A connection has its row in api_tokens; an older version
  // would show it as a personal token without its app, hence the number.
  migrateConnectedApps(d);
  // Earlier SCIM ids of merged accounts (lib/scim.ts, lib/account-merge.ts):
  // scim_user_aliases. An older version ignores the table and answers such
  // an id with 404, as before; the rows go with the account. No new number.
  migrateScimAliases(d);
  // The view of a database a person had open last
  // (lib/page-view-prefs.ts): page_view_prefs.last_view. An older version
  // ignores the column and opens the first view, so no new number.
  if (!(d.prepare("PRAGMA table_info(page_view_prefs)").all() as { name: string }[]).some((c) => c.name === "last_view"))
    d.exec("ALTER TABLE page_view_prefs ADD COLUMN last_view TEXT");
  // Calendars by iCal link of a person (#1924, lib/ical-calendars.ts):
  // ical_subscriptions. An older version ignores the table; its rows go with
  // the account and the workspace. No new number.
  migrateIcalSubscriptions(d);
  // Tab sets of a person (#1961, lib/tab-sets-server.ts): tab_sets. An older
  // version ignores the table; its rows go with the account and the
  // workspace. No new number.
  migrateTabSets(d);
  // Schema 227 – relations and rollups as page properties (#1972,
  // lib/page-property-links.ts): page_property_defs.config, the database a
  // relation points to or what a rollup reads. An older version would store
  // a list of records as text, hence the number.
  if (!(d.prepare("PRAGMA table_info(page_property_defs)").all() as { name: string }[]).some((c) => c.name === "config"))
    d.exec("ALTER TABLE page_property_defs ADD COLUMN config TEXT");
  // Schema 227, too – reminders of all-day meetings (#1994): users.device_zone,
  // the time zone a person's devices last reported, and sched_day_sent.
  // An older version would refuse and drop the new reminder.
  migrateAllDayReminders(d);
  // What the sidebar shows of a page, without the time of its last change
  // (lib/workspace-live.ts). After every column of pages is there. An older
  // version ignores the name it moves, so no new number.
  migrateTreeVersions(d);
  // One run of a calendar sync at a time (lib/calendar-sync.ts): whose turn
  // it is and until when. An older version ignores the columns, so no new
  // number.
  migrateCalendarSyncRuns(d);
  // Paired databases whose properties changed (lib/relation-sync.ts):
  // relation_schema_changes. An older version ignores the table and checks
  // every pair before each commit, so no new number.
  migrateRelationSchemaChanges(d);
  // What the trash's lists need of a deleted record (lib/row-trash-head.ts):
  // row_trash_heads. An older version ignores the table; a record it trashes
  // gets its row from the retention worker, as those from before. No new
  // number.
  d.exec("CREATE TABLE IF NOT EXISTS row_trash_heads(id TEXT PRIMARY KEY REFERENCES row_trash(id) ON DELETE CASCADE,head TEXT NOT NULL)");
  // The week numbers in the small calendars (#1904, lib/week-numbers-pref.ts):
  // users.week_numbers, NULL = the default (off), 0 = off, 1 = on. An older
  // version ignores the column and shows none, so no new number.
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "week_numbers"))
    d.exec("ALTER TABLE users ADD COLUMN week_numbers INTEGER");
  // A database from a newer version keeps its number.
  if (Number((d.prepare("PRAGMA user_version").get() as { user_version: number }).user_version) < SCHEMA_VERSION)
    d.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
  forgetStatements(d);
  globalDb.flowplanSchema = SCHEMA_VERSION;
}
// calendar_sync_mappings.lease: until when the run `run_id` has the mapping
// for itself (ms; 0: none runs). progress: how far that run is, as JSON
// {"done","total"}; NULL: not known yet.
function migrateCalendarSyncRuns(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(calendar_sync_mappings)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("lease")) d.exec("ALTER TABLE calendar_sync_mappings ADD COLUMN lease INTEGER NOT NULL DEFAULT 0");
  if (!columns.includes("run_id")) d.exec("ALTER TABLE calendar_sync_mappings ADD COLUMN run_id TEXT");
  if (!columns.includes("progress")) d.exec("ALTER TABLE calendar_sync_mappings ADD COLUMN progress TEXT");
}
// Noted by triggers, whoever writes: the properties of a database with a
// two-way relation, and a new pair, whose sides are checked once.
function migrateRelationSchemaChanges(d: DatabaseSync) {
  const note = (page: string) => `INSERT INTO relation_schema_changes(page_id) VALUES(${page}) ON CONFLICT(page_id) DO NOTHING;`;
  const paired = (page: string) => `EXISTS(SELECT 1 FROM relation_endpoints WHERE page_id=${page})`;
  d.exec(`CREATE TABLE IF NOT EXISTS relation_schema_changes(page_id TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS relation_fields_update AFTER UPDATE OF fields ON databases WHEN OLD.fields!=NEW.fields AND ${paired("NEW.page_id")} BEGIN ${note("NEW.page_id")} END;
    CREATE TRIGGER IF NOT EXISTS relation_fields_delete AFTER DELETE ON databases WHEN ${paired("OLD.page_id")} BEGIN ${note("OLD.page_id")} END;
    CREATE TRIGGER IF NOT EXISTS relation_pair_insert AFTER INSERT ON two_way_relations BEGIN ${note("NEW.left_page")} END;`);
}
// `secret`: the link, sealed (whoever has it reads the calendar); `host` is
// what the settings show of it.
function migrateIcalSubscriptions(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS ical_subscriptions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,secret TEXT NOT NULL,name TEXT NOT NULL,color TEXT,host TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ical_subscriptions_user ON ical_subscriptions(user_id,workspace_id);`);
}
// `layout`: the tabs as JSON (lib/tab-sets.ts), pages by id only.
function migrateTabSets(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS tab_sets(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,name TEXT NOT NULL,layout TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS tab_sets_user ON tab_sets(user_id,workspace_id);`);
}
// "tree:<workspace>" (cache_versions, migrateCacheVersions()) moves with every
// change of a page or space there, except when a page only got a new
// updated_at: text being written moves "pages:<workspace>" alone. The trigger
// names every other column of pages and is made anew when one was added.
function migrateTreeVersions(d: DatabaseSync) {
  const tree = `INSERT INTO cache_versions(name,version) SELECT 'tree:'||COALESCE(NEW.workspace_id,''),0 WHERE NOT EXISTS(SELECT 1 FROM cache_versions WHERE name='tree:'||COALESCE(NEW.workspace_id,'')); UPDATE cache_versions SET version=(random() % 9007199254740991) WHERE name='tree:'||COALESCE(NEW.workspace_id,'');`;
  const columns = (d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).map((c) => c.name).filter((name) => name !== "updated_at");
  const pages = `CREATE TRIGGER cache_tree_pages AFTER UPDATE OF ${columns.join(",")} ON pages BEGIN ${tree} END`;
  const made = (d.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='cache_tree_pages'").get() as { sql: string } | undefined)?.sql;
  if (made !== pages) d.exec(`DROP TRIGGER IF EXISTS cache_tree_pages; ${pages};`);
  d.exec(`CREATE TRIGGER IF NOT EXISTS cache_tree_spaces AFTER UPDATE ON spaces BEGIN ${tree} END;`);
}
// Schema 227 (#1994, lib/scheduling/reminders.ts): the reminder of an all-day
// meeting comes at a time of day where the person is. users.device_zone: the
// IANA zone their devices last reported (PUT /api/me/device-clock; NULL:
// none yet). sched_day_sent: the person was reminded of the meeting's day
// ("2026-12-10") – per person, as the moment differs, and by the day, so that
// a trip to another zone does not remind twice.
function migrateAllDayReminders(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "device_zone"))
    d.exec("ALTER TABLE users ADD COLUMN device_zone TEXT");
  d.exec(`CREATE TABLE IF NOT EXISTS sched_day_sent(meeting_id TEXT NOT NULL REFERENCES sched_meetings(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,day TEXT NOT NULL,PRIMARY KEY(meeting_id,user_id,day));
    CREATE INDEX IF NOT EXISTS sched_day_sent_user ON sched_day_sent(user_id);`);
}
// Schema 141 – error_digest_state (lib/error-digest.ts): per error
// signature ("fp-err-v1-…", computed from error_groups when reading) when it
// was first and last seen, when a weekly digest last named it, whether an
// administrator reported it (and the issue's address) and until when it is
// muted. It outlives the 14 days of error_groups – "came back after four
// quiet weeks" needs it – and is kept 400 days after it was last seen.
// Nothing personal: no request ids, instances, roles or messages.
function migrateErrorDigest(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS error_digest_state(signature TEXT PRIMARY KEY,first_seen INTEGER NOT NULL,last_seen INTEGER NOT NULL,last_digest_at INTEGER,reported_at INTEGER,issue_url TEXT,muted_until INTEGER);
    CREATE INDEX IF NOT EXISTS error_digest_state_last ON error_digest_state(last_seen);`);
}
// Schema 148 – pages.archived_at/archived_by (#806, lib/page-archive.ts):
// a page taken out of the tree, the default search and the AI context but
// kept readable and linkable – a page with its sub-pages share one
// archived_at, so restoring brings them back together (as the trash does
// with deleted_at). No retention: nothing is ever deleted for being
// archived. pages.verified_at/verified_by (lib/page-review.ts): the day the
// owner confirmed a review ("Als geprüft markieren"); readers see "Geprüft
// bis <review_at>" until the review date passes. An older version would
// show archived pages in its tree, hence the number.
function migratePageArchive(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("archived_at")) d.exec("ALTER TABLE pages ADD COLUMN archived_at TEXT");
  if (!columns.includes("archived_by")) d.exec("ALTER TABLE pages ADD COLUMN archived_by TEXT");
  if (!columns.includes("verified_at")) d.exec("ALTER TABLE pages ADD COLUMN verified_at TEXT");
  if (!columns.includes("verified_by")) d.exec("ALTER TABLE pages ADD COLUMN verified_by TEXT");
  d.exec("CREATE INDEX IF NOT EXISTS pages_archived ON pages(workspace_id,archived_at) WHERE archived_at IS NOT NULL");
}
// Schema 147 – my_task_targets.kind (#803, lib/my-task-target.ts): what
// database_id names – 'database' (every row before, #457) or 'journal':
// "Aufgabe hinzufügen" in My tasks then writes into today's day of that
// journal. The column keeps its name (the foreign key with ON DELETE
// CASCADE works for both: a journal purged from the trash takes the choice
// with it). An older version would take a journal for a database that no
// longer qualifies and fall back to the own page, hence the number.
// Schema 149 – card actions of flashcards (#811, lib/study-cards.ts):
// - card_states.flag (0 none, 1–4 a colour) and card_states.leech (marked a
//   leech after too many lapses) – per person, like the whole state. A new
//   card with a flag, a burial or the leech mark has a row of state 0, as a
//   suspended new card has (schema 105).
// - card_events: the person's manual changes of a card – suspend, bury,
//   flag, reset ("forget"), due date, leech – each with the state before it
//   (`before`, JSON) so it can be undone, grouped by `batch` (one action on
//   many cards is undone at once). A reset or due date is part of the
//   card's fold (lib/study-actions.ts foldCard), so replaying the log keeps
//   it. Never read for anyone but the person.
// - study_prefs.options: the person's own deck options (learning and
//   relearning steps, maximum interval, burying siblings, leeches) as JSON;
//   a missing key keeps the deck's.
// Schema 150 (#810):
// - doc_tasks.repeat: the repeat rule of a recurring task in a document
//   (lib/task-repeat.ts, e.g. "weekly/1/d=1"), NULL for a one-off; My tasks
//   shows 🔁 with it.
// - page_reminders: "Erinnern …" of a page or record (lib/page-reminders.ts),
//   one row per reminder, private to its person. `at` is the minute it is
//   due (epoch ms, whole minutes), `time_zone` the zone it was set in (for
//   showing it). Delivered reminders are deleted in the same transaction as
//   their notification, so each goes out once. Going with the page (purge,
//   workspace deletion) and the person (account deletion).
function migrateTaskRepeatAndReminders(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(doc_tasks)").all() as { name: string }[]).some((c) => c.name === "repeat"))
    d.exec("ALTER TABLE doc_tasks ADD COLUMN repeat TEXT");
  d.exec(`CREATE TABLE IF NOT EXISTS page_reminders(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT,at INTEGER NOT NULL,time_zone TEXT NOT NULL DEFAULT 'UTC',note TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS page_reminders_at ON page_reminders(at);
    CREATE INDEX IF NOT EXISTS page_reminders_user ON page_reminders(user_id,at);
    CREATE INDEX IF NOT EXISTS page_reminders_page ON page_reminders(page_id);`);
}
// Schema 151 (#812): page_ink.row_id – the record whose document holds a
// drawing block of a database ('' for the page's own surfaces: notebook
// sheets, drawing blocks of documents). A database's record ink lives
// under the database page like a document's (page_id, surface) but is read
// and written only through its record (row access, lib/row-access.ts); a
// surface stays with the record that drew first. Search marks the record
// (search_dirty row_id) instead of the page. The ink goes with its record
// when the record leaves the trash for good (lib/row-trash.ts). An older
// version would show any record's drawing to every reader of the
// database, hence the number.
function migrateRecordInk(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(page_ink)").all() as { name: string }[]).some((c) => c.name === "row_id"))
    d.exec("ALTER TABLE page_ink ADD COLUMN row_id TEXT NOT NULL DEFAULT ''");
  d.exec(`CREATE INDEX IF NOT EXISTS page_ink_row ON page_ink(page_id,row_id);
    DROP TRIGGER IF EXISTS search_page_ink_insert;
    DROP TRIGGER IF EXISTS search_page_ink_update;
    DROP TRIGGER IF EXISTS search_page_ink_delete;
    CREATE TRIGGER search_page_ink_insert AFTER INSERT ON page_ink BEGIN INSERT INTO search_dirty SELECT NEW.page_id,NEW.row_id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=NEW.row_id); END;
    CREATE TRIGGER search_page_ink_update AFTER UPDATE OF text,recognized ON page_ink BEGIN INSERT INTO search_dirty SELECT NEW.page_id,NEW.row_id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id=NEW.row_id); END;
    CREATE TRIGGER search_page_ink_delete AFTER DELETE ON page_ink BEGIN INSERT INTO search_dirty SELECT OLD.page_id,OLD.row_id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.page_id AND row_id=OLD.row_id); END;`);
}
// Schema 155 (#819): public_share_events – one row per new publication,
// public share link or public form, with its time (ms); rows older than a
// day are deleted with the person's next one (lib/public-sharing.ts).
// Schema 156 (#820): my_task_properties – the properties of a task
// database's records My tasks shows for a person (`fields`: a JSON list of
// property ids; no row: those of the database's board view). Rows go with
// the person and the database.
function migrateMyTaskProperties(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS my_task_properties(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,database_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,fields TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,database_id));
    CREATE INDEX IF NOT EXISTS my_task_properties_database ON my_task_properties(database_id);`);
}
// Schema 157 (#831): file_credits – the attribution of a picture taken from
// the image library (Pexels): the photographer, a link to them and to the
// photo's page. Goes with its file.
// Schema 159 (#836): the building blocks a workspace's owners switched off
// (JSON array, NULL: none) and who changed them last (gone with the
// account: NULL).
export function migrateWorkspaceModules(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("modules_off")) d.exec("ALTER TABLE workspaces ADD COLUMN modules_off TEXT");
  if (!columns.includes("modules_off_by")) d.exec("ALTER TABLE workspaces ADD COLUMN modules_off_by TEXT REFERENCES users(id) ON DELETE SET NULL");
}
function migrateFileCredits(d: DatabaseSync) {
  d.exec("CREATE TABLE IF NOT EXISTS file_credits(file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,provider TEXT NOT NULL,author TEXT NOT NULL,author_url TEXT NOT NULL,source_url TEXT NOT NULL,created_at INTEGER NOT NULL)");
}
// Schema 158 (#847): form_challenges – proof-of-work challenges of
// anonymous forms already used, until they expire; form_senders – one row
// per anonymous answer with a keyed hash of the sender's address (never the
// address), for ten minutes; form_blocked – refused answers per form, day
// (UTC) and reason, kept eight days. All three are swept by the leader
// (lib/admin-ops.ts); nothing refers to an account.
function migrateFormProtection(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS form_challenges(id TEXT PRIMARY KEY,expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS form_challenges_expires ON form_challenges(expires);
    CREATE TABLE IF NOT EXISTS form_senders(form_token TEXT NOT NULL,sender TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS form_senders_key ON form_senders(form_token,sender,at);
    CREATE INDEX IF NOT EXISTS form_senders_at ON form_senders(at);
    CREATE TABLE IF NOT EXISTS form_blocked(form_token TEXT NOT NULL,day TEXT NOT NULL,reason TEXT NOT NULL,n INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(form_token,day,reason));
    CREATE INDEX IF NOT EXISTS form_blocked_day ON form_blocked(day);`);
}
function migratePublicShareEvents(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS public_share_events(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS public_share_events_user ON public_share_events(user_id,at);`);
}
// Schema 153 (#817): transcription_usage – the seconds of audio transcribed
// per person and calendar month (UTC, "YYYY-MM"), settled after each
// request; transcription_reservations – what running requests reserved
// before they were sent (released or settled afterwards; a reservation older
// than its `expires` no longer counts and is swept).
// Schema 165 (#940, lib/inbox-sort.ts): "Eingang sortieren".
// inbox_sort_rules: per person and workspace the ordered rules ("Wenn Titel
// enthält … → Ziel") as JSON. inbox_sort_history: where the person moved
// items of their capture inbox – the destination ("space:<id>" or
// "page:<id>") and the item's normalised keywords (space-separated, never
// the text), at most 500 per person and workspace, for the suggestions
// learned without AI. An older version would ignore both, hence the number.
export function migrateInboxSort(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS inbox_sort_rules(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,rules TEXT NOT NULL DEFAULT '[]',PRIMARY KEY(user_id,workspace_id));
    CREATE TABLE IF NOT EXISTS inbox_sort_history(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,target TEXT NOT NULL,words TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS inbox_sort_history_user ON inbox_sort_history(user_id,workspace_id,at);`);
}
// Schema 166 (#948, lib/tag-look.ts): page_tags.color_auto – 1 while the
// tag has its automatic colour (a colour name's, else the next one in
// turn), 0 once someone chose one (never replaced then); page_tags.icon –
// an emoji or "icon:<Name>" of the icon library shown in the tag's chip
// (NULL: none). Existing tags start automatic; the data step
// tag-colors-166 (lib/data-steps.ts, on both databases) keeps the colours
// of tags someone changed and gives the others named like a colour that
// colour. An older version would insert tags without the flag and drop
// icons from archives, hence the number.
function migrateTagLook(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(page_tags)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("color_auto")) d.exec("ALTER TABLE page_tags ADD COLUMN color_auto INTEGER NOT NULL DEFAULT 1");
  if (!columns.includes("icon")) d.exec("ALTER TABLE page_tags ADD COLUMN icon TEXT");
}
// Schema 167 (#947): files.sha256 – the SHA-256 of the stored bytes (hex;
// '' when the upload could not be read), set on upload and filled in for
// older files by the hash worker (lib/file-hashes.ts); duplicates are
// files with the same hash. file_links – a file of one page used on
// another page from the media library (or reused on upload, or kept by a
// merge): whoever may read that page may read the file while the page
// shows it (lib/file-links.ts). An older version ignores both: files of
// other pages show as missing there, hence the number.
export function migrateFileReuse(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(files)").all() as { name: string }[]).some((c) => c.name === "sha256"))
    d.exec("ALTER TABLE files ADD COLUMN sha256 TEXT");
  d.exec(`CREATE INDEX IF NOT EXISTS files_sha256 ON files(sha256) WHERE sha256 IS NOT NULL;
    CREATE TABLE IF NOT EXISTS file_links(file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,created_by TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(file_id,page_id));
    CREATE INDEX IF NOT EXISTS file_links_page ON file_links(page_id);`);
}
// Schema 169 (#951, lib/chat.ts): chat.
// chat_channels – a channel of a space (kind 'channel', space_id set) or a
//   direct conversation (kind 'direct', space_id NULL) of two to
//   CHAT_DIRECT_MAX members of one workspace. `general`: the space's channel
//   "Allgemein"/"General" (name NULL, shown in the reader's language), one
//   per space. `private`: only its members (chat_members) see it. dm_key:
//   the sorted member ids of a direct conversation, so opening it again
//   finds the same one. last_seq counts the messages (the cursor of a page
//   of messages), last_message_at sorts the list.
// chat_members – who belongs to a private channel or a direct conversation
//   (public channels have no member list: the space's readers).
// chat_messages – text (Markdown, the editor's subset, with <@user>,
//   <!channel> and <#page:…> references) or, in an end-to-end encrypted
//   space, `cipher` from the browser ({"v":keyVersion,"d":base64}) and
//   text NULL. thread_id: the message a reply answers (one level);
//   also_channel: a reply also shown in the channel. mentions: JSON array
//   of mentioned account ids (and "channel"). deleted_at keeps the place of
//   a deleted message (its text is gone).
// chat_reactions – one emoji per person and message.
// chat_reads – per person and conversation: the last read seq (unread
//   counts) and when it notifies: 'all', 'mentions' or 'muted' (NULL: the
//   default – channels mentions only, direct conversations all).
// chat_attachments – files of the media library a message shows (no copy,
//   lib/file-links.ts: readable for who may read the conversation).
// chat_links – a page or record made of a message ("Als Aufgabe", "Als
//   Seite"), for the way back.
// workspaces.modules_on – features of OPT_IN_MODULES (lib/feature-modules.ts)
//   the owners switched on (JSON array, NULL: none);
//   workspaces.chat_retention_days – chat messages older than this are
//   deleted (NULL: kept, the default).
// An older version would not know the tables, hence the number.
// Schema 171 (#951, lib/chat-extras.ts): the chat's extras.
// chat_channels.name_cipher – a channel's name in an end-to-end encrypted
//   space, encrypted in the browser like a page title (name stays NULL).
// chat_messages.pinned_at/pinned_by – pinned to the conversation.
// chat_scheduled – a message to send at send_at as its writer (content as
//   chat.send takes it; mentions and attachments as JSON).
// chat_reminders – "Später erinnern": a notification about a message at `at`.
// users.chat_receipts – 0: this person neither shows nor sees read receipts
//   in direct conversations (NULL: on).
// files.chat_channel_id – a file uploaded into a conversation (page_id NULL):
//   readable for who may read the conversation, deleted with its message.
export function migrateChatExtras(d: DatabaseSync) {
  const cols = (table: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  if (!cols("chat_channels").includes("name_cipher")) d.exec("ALTER TABLE chat_channels ADD COLUMN name_cipher TEXT");
  const messages = cols("chat_messages");
  if (!messages.includes("pinned_at")) d.exec("ALTER TABLE chat_messages ADD COLUMN pinned_at INTEGER");
  if (!messages.includes("pinned_by")) d.exec("ALTER TABLE chat_messages ADD COLUMN pinned_by TEXT");
  if (!cols("users").includes("chat_receipts")) d.exec("ALTER TABLE users ADD COLUMN chat_receipts INTEGER");
  if (!cols("files").includes("chat_channel_id")) d.exec("ALTER TABLE files ADD COLUMN chat_channel_id TEXT");
  d.exec(`CREATE TABLE IF NOT EXISTS chat_scheduled(id TEXT PRIMARY KEY,channel_id TEXT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,thread_id TEXT,also_channel INTEGER NOT NULL DEFAULT 0,text TEXT,cipher TEXT,mentions TEXT,attachments TEXT,send_at INTEGER NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS chat_scheduled_due ON chat_scheduled(send_at);
    CREATE INDEX IF NOT EXISTS chat_scheduled_user ON chat_scheduled(user_id);
    CREATE TABLE IF NOT EXISTS chat_reminders(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,at INTEGER NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS chat_reminders_due ON chat_reminders(at);
    CREATE INDEX IF NOT EXISTS chat_reminders_user ON chat_reminders(user_id);
    CREATE INDEX IF NOT EXISTS chat_messages_pinned ON chat_messages(channel_id) WHERE pinned_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS files_chat_channel ON files(chat_channel_id) WHERE chat_channel_id IS NOT NULL;`);
}
// Schema 174 (#954, lib/calls/media.ts, lib/calls/recording.ts): what the
// media server's features need. Nothing said or shown in a call is stored,
// except a recording everyone agreed to (a file of the page or conversation
// the call belongs to) and the questions of a webinar while it runs.
// calls.webinar – a webinar (1): only who presents sends.
// calls.breakout – the breakout rooms while open: JSON { rooms, endsAt,
//   message, at } (NULL: everyone in the main room).
// calls.removed – who a moderator removed (JSON array of account ids):
//   they cannot join again while this call runs.
// call_members.room – the breakout room they are in (0: the main room);
//   call_members.moderator – they moderate (who started it, or the context
//   says so: lib/calls/media-rules.ts isModerator).
// call_recordings – one per recording requested: the call (no foreign key:
//   it outlives the call), the context it belongs to, video+audio or audio
//   only, whether a transcript follows, its status (consent, recording,
//   stopping, processing, done, failed, declined, expired), who asked and
//   when, LiveKit's egress ids and the files they finished (egress_done,
//   JSON), the stored file, the page with transcript
//   and summary, an error for administrators, and when it is deleted
//   (the instance's retention, default 30 days).
// call_consents – each person's answer to a recording request.
// call_questions, call_question_votes – a webinar's Q&A list and its votes;
//   gone with the call.
// An older version would not know the tables, hence the number.
// Schema 178 – users.task_done_sound (#960, lib/task-done-sound.ts): whether
// ticking a task off in My tasks or the task widget plays a short chime
// (NULL: never chosen, on; 0: off; 1: on). An older version would ignore
// it, hence the number.
// Schema 183 – the chat's Slack import (#951, lib/chat-slack-import.ts):
// chat_channels.import_key and chat_messages.import_key ("slack:<team>:<channel>"
// and "slack:<ts>") find what an earlier import brought in, so a second import
// of the same export adds only what is new; chat_messages.import_author is
// the name of an imported writer who has no account here (author_id NULL).
// users.chat_typing – 0: this person's typing is not shown to the others
// (lib/chat-typing.ts; NULL: shown).
// Schema 207 – incoming webhooks of chat channels (#1234,
// lib/chat-webhooks.ts, Slack-compatible): chat_webhooks – one per address
// a channel admin made, with its name, the SHA-256 of its secret token (the
// token itself is shown once) and its last four characters, who made it,
// when it was made, regenerated and last used; gone with its channel.
// chat_messages.webhook_id – the webhook that posted the message (no
// reference: the message stays when the webhook is revoked), webhook_name
// and webhook_icon – the name and emoji it showed (the author is the
// webhook, never a person), webhook_cards – Slack's legacy attachments as
// JSON cards (lib/chat-webhook-format.ts). An older version would not know
// the table, hence the number.
export function migrateChatWebhooks(d: DatabaseSync) {
  const messages = (d.prepare("PRAGMA table_info(chat_messages)").all() as { name: string }[]).map((c) => c.name);
  for (const name of ["webhook_id", "webhook_name", "webhook_icon", "webhook_cards"])
    if (!messages.includes(name)) d.exec(`ALTER TABLE chat_messages ADD COLUMN ${name} TEXT`);
  d.exec(`CREATE TABLE IF NOT EXISTS chat_webhooks(id TEXT PRIMARY KEY,channel_id TEXT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,name TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,token_hint TEXT NOT NULL,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,rotated_at INTEGER,last_used_at INTEGER);
    CREATE INDEX IF NOT EXISTS chat_webhooks_channel ON chat_webhooks(channel_id);`);
}
export function migrateCommentImport(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(comments)").all() as { name: string }[]).some((c) => c.name === "import_author"))
    d.exec("ALTER TABLE comments ADD COLUMN import_author TEXT");
}
// Schema 209 – SLA tracking for tickets (#1264, lib/sla-server.ts):
// row_sla – per record of a database with SLA tracking its clock: when it
// started (the record's creation), the status it started with (its first
// change away counts as the first response), when it was answered and
// resolved and how much working time had run by then, since when it is
// paused and the working time paused before. Gone with the record or its
// database. Whether a threshold was announced is kept in automation_runs
// (key "response:risk" …), as the rules do. An older version would leave
// the clocks behind the records' changes, hence the number.
export function migrateAiResults(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS ai_results(source TEXT NOT NULL,hash TEXT NOT NULL,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,item_type TEXT NOT NULL,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,PRIMARY KEY(source,hash));
    CREATE INDEX IF NOT EXISTS ai_results_workspace ON ai_results(workspace_id);
    CREATE TABLE IF NOT EXISTS ai_result_mappings(workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,scope TEXT NOT NULL,kind TEXT NOT NULL,target TEXT NOT NULL,updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(workspace_id,scope,kind));
    CREATE TABLE IF NOT EXISTS ai_result_sets(source TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,payload TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(source,user_id));
    CREATE INDEX IF NOT EXISTS ai_result_sets_workspace ON ai_result_sets(workspace_id);`);
}
// Lookups that scanned the whole table: the comments, guest comments and
// versions of a page (every page opened, lib/api.ts pageContent), who
// follows a page and its share links (each change and each opening), a
// database's deleted records, the page side of favorites (a page's
// deletion cascades through it) and a person's newest session
// (lib/auth.ts adminUserIds(), per user on the administration's pages).
// With 100,000 comments in an instance an empty page opened in 8 ms
// instead of 1.2 ms, 30,000 versions cost 3.8 ms instead of 0.1 ms.
export function migrateLookupIndexes(d: DatabaseSync) {
  d.exec(`CREATE INDEX IF NOT EXISTS comments_page_row ON comments(page_id,row_id);
    CREATE INDEX IF NOT EXISTS shared_comments_page ON shared_comments(page_id);
    CREATE INDEX IF NOT EXISTS snapshots_page ON snapshots(page_id,created_at);
    CREATE INDEX IF NOT EXISTS page_follows_page ON page_follows(page_id);
    CREATE INDEX IF NOT EXISTS share_link_pages_page ON share_link_pages(page_id);
    CREATE INDEX IF NOT EXISTS row_trash_page ON row_trash(page_id);
    CREATE INDEX IF NOT EXISTS favorites_page ON favorites(page_id);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id,created_at);`);
}
export function migrateAppUnlock(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS app_unlock_keys(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,session_key TEXT NOT NULL,secret_hash TEXT NOT NULL,label TEXT NOT NULL DEFAULT '',targets TEXT NOT NULL DEFAULT '[]',created_at INTEGER NOT NULL,last_used_at INTEGER,UNIQUE(user_id,session_key));`);
  if ((d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_vault'").get()) && !(d.prepare("PRAGMA table_info(mail_vault)").all() as { name: string }[]).some((c) => c.name === "wrapped_key_devices"))
    d.exec("ALTER TABLE mail_vault ADD COLUMN wrapped_key_devices TEXT");
}
export function migrateWatch(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS watch_tokens(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,session_token TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE,watch_id TEXT NOT NULL,platform TEXT NOT NULL DEFAULT 'watchos',name TEXT NOT NULL DEFAULT '',model TEXT NOT NULL DEFAULT '',app_version TEXT NOT NULL DEFAULT '',token_hash TEXT NOT NULL UNIQUE,approval_key TEXT,created_at INTEGER NOT NULL,last_used_at INTEGER NOT NULL,UNIQUE(user_id,watch_id));
    CREATE INDEX IF NOT EXISTS watch_tokens_session ON watch_tokens(session_token);
    CREATE TABLE IF NOT EXISTS watch_pins(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('field','view','habits')),page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT,view_id TEXT,field_id TEXT,label TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS watch_pins_user ON watch_pins(user_id,created_at);
    CREATE TABLE IF NOT EXISTS watch_action_log(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(user_id,client_id));
    CREATE INDEX IF NOT EXISTS watch_action_log_age ON watch_action_log(created_at);
    CREATE TABLE IF NOT EXISTS watch_audio(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS watch_audio_age ON watch_audio(created_at);`);
}
export function migrateDisplays(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS displays(id TEXT PRIMARY KEY,workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,room_id TEXT,name TEXT NOT NULL,kind TEXT NOT NULL DEFAULT 'wall' CHECK(kind IN ('room','door','wall')),platform TEXT NOT NULL DEFAULT 'tvos',model TEXT NOT NULL DEFAULT '',app_version TEXT NOT NULL DEFAULT '',os_version TEXT NOT NULL DEFAULT '',device_id TEXT NOT NULL DEFAULT '',device_lang TEXT NOT NULL DEFAULT '',lang TEXT,zone TEXT NOT NULL DEFAULT 'UTC',appearance TEXT NOT NULL DEFAULT 'dark' CHECK(appearance IN ('dark','light','auto')),rotate_seconds INTEGER NOT NULL DEFAULT 30,schedule TEXT NOT NULL DEFAULT '{}',message TEXT,token_hash TEXT UNIQUE,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,paired_at INTEGER NOT NULL,first_used_at INTEGER,last_seen_at INTEGER,showing TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT '',uptime INTEGER);
    CREATE INDEX IF NOT EXISTS displays_room ON displays(room_id);
    CREATE INDEX IF NOT EXISTS displays_workspace ON displays(workspace_id);
    CREATE TABLE IF NOT EXISTS display_pairs(id TEXT PRIMARY KEY,secret_hash TEXT NOT NULL,code_hash TEXT NOT NULL UNIQUE,device_id TEXT NOT NULL,platform TEXT NOT NULL,model TEXT NOT NULL DEFAULT '',app_version TEXT NOT NULL DEFAULT '',os_version TEXT NOT NULL DEFAULT '',lang TEXT NOT NULL DEFAULT '',state TEXT NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','paired','declined')),display_id TEXT REFERENCES displays(id) ON DELETE CASCADE,token_sealed TEXT,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS display_pairs_device ON display_pairs(device_id);
    CREATE INDEX IF NOT EXISTS display_pairs_display ON display_pairs(display_id);
    CREATE INDEX IF NOT EXISTS display_pairs_expires ON display_pairs(expires_at);
    CREATE TABLE IF NOT EXISTS display_items(id TEXT PRIMARY KEY,display_id TEXT NOT NULL REFERENCES displays(id) ON DELETE CASCADE,position INTEGER NOT NULL,slot TEXT NOT NULL DEFAULT '',type TEXT NOT NULL,config TEXT NOT NULL,seconds INTEGER,shared_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS display_items_display ON display_items(display_id,position);
    CREATE INDEX IF NOT EXISTS display_items_shared_by ON display_items(shared_by);`);
  // Rooms in calls and laptop screens (#1475, #1477, lib/displays/call-rooms.ts,
  // lib/displays/share.ts): displays.screen_share – whether laptops may share
  // to it; call_rooms – a room in a call, through one of its displays;
  // call_room_consents – its answers to recordings; display_share_codes – the
  // code a display shows now; display_shares – the laptops that used one.
  if (!(d.prepare("PRAGMA table_info(displays)").all() as { name: string }[]).some((c) => c.name === "screen_share")) d.exec("ALTER TABLE displays ADD COLUMN screen_share INTEGER NOT NULL DEFAULT 0");
  d.exec(`CREATE TABLE IF NOT EXISTS call_rooms(call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,room_id TEXT NOT NULL,display_id TEXT NOT NULL REFERENCES displays(id) ON DELETE CASCADE,slot_id TEXT NOT NULL,name TEXT NOT NULL,speaker INTEGER NOT NULL DEFAULT 1,media TEXT,joined_at INTEGER NOT NULL,seen_at INTEGER NOT NULL,PRIMARY KEY(call_id,room_id));
    CREATE INDEX IF NOT EXISTS call_rooms_display ON call_rooms(display_id);
    CREATE INDEX IF NOT EXISTS call_rooms_room ON call_rooms(room_id);
    CREATE TABLE IF NOT EXISTS call_room_consents(recording_id TEXT NOT NULL REFERENCES call_recordings(id) ON DELETE CASCADE,room_id TEXT NOT NULL,agreed INTEGER NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(recording_id,room_id));
    CREATE TABLE IF NOT EXISTS display_share_codes(display_id TEXT PRIMARY KEY REFERENCES displays(id) ON DELETE CASCADE,code TEXT NOT NULL UNIQUE,expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS display_shares(id TEXT PRIMARY KEY,display_id TEXT NOT NULL REFERENCES displays(id) ON DELETE CASCADE,ticket_hash TEXT NOT NULL UNIQUE,name TEXT NOT NULL DEFAULT '',call_id TEXT,created_at INTEGER NOT NULL,started_at INTEGER,seen_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS display_shares_display ON display_shares(display_id);
    CREATE INDEX IF NOT EXISTS display_shares_seen ON display_shares(seen_at);`);
}
// rooms.source: 'flowplan' (kept here); external calendars come later.
// rooms.guest_qr: a list of { id, title, text, qr } for its displays.
// room_bookings: one per meeting (meeting_id) or record (row_id – without a
//   foreign key, so a record that comes back from the trash gets its room
//   again), or made at the room's display (display_id). `stale`: what it
//   follows has changed, its times are worked out again (lib/rooms/sync.ts);
//   the triggers set it, because records are written in many places.
// room_slots: occurrence_ms and planned_end are the event's own times,
//   start_ms/end_ms what the room is held for (extended or ended at the
//   display); state 'booked', 'taken' (somebody else had the room), 'released'
//   (nobody checked in until checkin_until) or 'ended'.
export function migrateRooms(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY,name TEXT NOT NULL,capacity INTEGER NOT NULL DEFAULT 1,equipment TEXT NOT NULL DEFAULT '[]',building TEXT NOT NULL DEFAULT '',floor TEXT NOT NULL DEFAULT '',position INTEGER NOT NULL DEFAULT 0,all_workspaces INTEGER NOT NULL DEFAULT 1,time_zone TEXT NOT NULL DEFAULT 'UTC',checkin INTEGER NOT NULL DEFAULT 0,checkin_min INTEGER NOT NULL DEFAULT 10,spontaneous_max INTEGER NOT NULL DEFAULT 60,guest_qr TEXT NOT NULL DEFAULT '[]',source TEXT NOT NULL DEFAULT 'flowplan',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS room_workspaces(room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,PRIMARY KEY(room_id,workspace_id));
    CREATE INDEX IF NOT EXISTS room_workspaces_workspace ON room_workspaces(workspace_id);
    CREATE TABLE IF NOT EXISTS room_bookings(id TEXT PRIMARY KEY,room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,meeting_id TEXT UNIQUE REFERENCES sched_meetings(id) ON DELETE CASCADE,page_id TEXT REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT UNIQUE,view_id TEXT,time_zone TEXT NOT NULL DEFAULT 'UTC',display_id TEXT,organizer_id TEXT REFERENCES users(id) ON DELETE SET NULL,show_details INTEGER NOT NULL DEFAULT 0,stale INTEGER NOT NULL DEFAULT 0,synced_until INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS room_bookings_room ON room_bookings(room_id);
    CREATE INDEX IF NOT EXISTS room_bookings_workspace ON room_bookings(workspace_id);
    CREATE INDEX IF NOT EXISTS room_bookings_page ON room_bookings(page_id);
    CREATE INDEX IF NOT EXISTS room_bookings_organizer ON room_bookings(organizer_id);
    CREATE INDEX IF NOT EXISTS room_bookings_stale ON room_bookings(room_id) WHERE stale=1;
    CREATE TABLE IF NOT EXISTS room_slots(id TEXT PRIMARY KEY,booking_id TEXT NOT NULL REFERENCES room_bookings(id) ON DELETE CASCADE,room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,occurrence_ms INTEGER NOT NULL,planned_end INTEGER NOT NULL,start_ms INTEGER NOT NULL,end_ms INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'booked',checkin_until INTEGER,checkin_at INTEGER,UNIQUE(booking_id,occurrence_ms));
    CREATE INDEX IF NOT EXISTS room_slots_room ON room_slots(room_id,end_ms);
    CREATE INDEX IF NOT EXISTS room_slots_checkin ON room_slots(checkin_until) WHERE state='booked' AND checkin_at IS NULL AND checkin_until IS NOT NULL;
    CREATE INDEX IF NOT EXISTS room_slots_end ON room_slots(end_ms);
    CREATE TRIGGER IF NOT EXISTS room_rows_update AFTER UPDATE OF cells,recurrence,page_id ON rows BEGIN UPDATE room_bookings SET stale=1 WHERE row_id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS room_rows_insert AFTER INSERT ON rows BEGIN UPDATE room_bookings SET stale=1 WHERE row_id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS room_rows_delete AFTER DELETE ON rows BEGIN UPDATE room_bookings SET stale=1 WHERE row_id=OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS room_pages_trash AFTER UPDATE OF deleted_at ON pages BEGIN UPDATE room_bookings SET stale=1 WHERE page_id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS room_views_update AFTER UPDATE OF fields,views ON databases BEGIN UPDATE room_bookings SET stale=1 WHERE page_id=NEW.page_id; END;`);
  // External calendars of rooms (lib/rooms/external.ts): the connection (its
  // address and credentials sealed), what of Flowplan's bookings it wrote
  // there, and the times read from it as slots of one booking per room.
  // room_calendars has no foreign key: a connection that ends (closing) still
  // takes its own events out of the other calendar, also after the room.
  const has = (table: string, name: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === name);
  if (!has("room_bookings", "external")) d.exec("ALTER TABLE room_bookings ADD COLUMN external INTEGER NOT NULL DEFAULT 0");
  if (!has("room_slots", "title")) d.exec("ALTER TABLE room_slots ADD COLUMN title TEXT");
  if (!has("room_slots", "organizer")) d.exec("ALTER TABLE room_slots ADD COLUMN organizer TEXT");
  d.exec(`CREATE TABLE IF NOT EXISTS room_calendars(id TEXT PRIMARY KEY,room_id TEXT NOT NULL,kind TEXT NOT NULL,secret TEXT NOT NULL,label TEXT NOT NULL DEFAULT '',host TEXT NOT NULL DEFAULT '',show_details INTEGER NOT NULL DEFAULT 0,writes INTEGER NOT NULL DEFAULT 0,closing INTEGER NOT NULL DEFAULT 0,ctag TEXT NOT NULL DEFAULT '',skipped INTEGER NOT NULL DEFAULT 0,read_at INTEGER,synced_at INTEGER,next_at INTEGER NOT NULL DEFAULT 0,failures INTEGER NOT NULL DEFAULT 0,lease INTEGER NOT NULL DEFAULT 0,error TEXT,created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS room_calendars_room ON room_calendars(room_id) WHERE closing=0;
    CREATE UNIQUE INDEX IF NOT EXISTS room_bookings_external ON room_bookings(room_id) WHERE external=1;
    CREATE TABLE IF NOT EXISTS room_exports(calendar_id TEXT NOT NULL REFERENCES room_calendars(id) ON DELETE CASCADE,slot_id TEXT NOT NULL,href TEXT NOT NULL DEFAULT '',etag TEXT NOT NULL DEFAULT '',start_ms INTEGER NOT NULL,end_ms INTEGER NOT NULL,title TEXT NOT NULL DEFAULT '',rewrites INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(calendar_id,slot_id));`);
}
// display_presentations: one per display. Bound to the session it was
// started from: signing out ends it (ON DELETE CASCADE). `slide`: the slide
// shown now; pointer and zoom are events only, never stored. `seen_at`: the
// presenter's last sign of life (lib/displays/present.ts).
export function migrateDisplayPresent(d: DatabaseSync) {
  for (const [table, column] of [["displays", "present"], ["room_bookings", "show_notes"]])
    if (!(d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
  d.exec(`CREATE TABLE IF NOT EXISTS display_presentations(id TEXT PRIMARY KEY,display_id TEXT NOT NULL UNIQUE REFERENCES displays(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,session_token TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE,slide INTEGER NOT NULL DEFAULT 0,started_at INTEGER NOT NULL,seen_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS display_presentations_page ON display_presentations(page_id);
    CREATE INDEX IF NOT EXISTS display_presentations_user ON display_presentations(user_id);
    CREATE INDEX IF NOT EXISTS display_presentations_session ON display_presentations(session_token);
    CREATE INDEX IF NOT EXISTS display_presentations_seen ON display_presentations(seen_at);`);
}
// Meetings sent to displays (#1518, lib/displays/send-store.ts):
// displays.receive_calls – 0: this room display takes none; display_sends –
// one per display, with the room's time held for it. call_id has no foreign
// key: the row outlives its call until the room is free again.
export function migrateDisplaySends(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(displays)").all() as { name: string }[]).some((c) => c.name === "receive_calls")) d.exec("ALTER TABLE displays ADD COLUMN receive_calls INTEGER NOT NULL DEFAULT 1");
  d.exec(`CREATE TABLE IF NOT EXISTS display_sends(id TEXT PRIMARY KEY,call_id TEXT NOT NULL,display_id TEXT NOT NULL UNIQUE REFERENCES displays(id) ON DELETE CASCADE,room_id TEXT,slot_id TEXT,sent_by TEXT REFERENCES users(id) ON DELETE SET NULL,voice INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS display_sends_call ON display_sends(call_id);
    CREATE INDEX IF NOT EXISTS display_sends_sender ON display_sends(sent_by);`);
}
export function migrateCardDavFields(d: DatabaseSync) {
  for (const table of ["carddav_accesses", "carddav_profile_links"])
    if (!(d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "fields")) d.exec(`ALTER TABLE ${table} ADD COLUMN fields TEXT`);
}
export function migrateJournalLockSetter(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(journal_settings)").all() as { name: string }[]).some((c) => c.name === "lock_set_by"))
    d.exec("ALTER TABLE journal_settings ADD COLUMN lock_set_by TEXT REFERENCES users(id) ON DELETE SET NULL");
}
export function migrateSerialMail(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS serial_mail_sends(id TEXT PRIMARY KEY,run_id TEXT NOT NULL,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL REFERENCES rows(id) ON DELETE CASCADE,user_id TEXT REFERENCES users(id) ON DELETE SET NULL,address TEXT NOT NULL,subject TEXT,token_hash TEXT NOT NULL,unsubscribe_field TEXT NOT NULL,created_at INTEGER NOT NULL,sent_at INTEGER,unsubscribed_at INTEGER);
    CREATE UNIQUE INDEX IF NOT EXISTS serial_mail_sends_token ON serial_mail_sends(token_hash);
    CREATE INDEX IF NOT EXISTS serial_mail_sends_row ON serial_mail_sends(row_id);
    CREATE INDEX IF NOT EXISTS serial_mail_sends_page ON serial_mail_sends(page_id,unsubscribed_at);
    CREATE INDEX IF NOT EXISTS serial_mail_sends_user ON serial_mail_sends(user_id,created_at);`);
}
export function migratePublicationSite(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(publications)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("space_id")) d.exec("ALTER TABLE publications ADD COLUMN space_id TEXT");
  if (!columns.includes("sidebar")) d.exec("ALTER TABLE publications ADD COLUMN sidebar INTEGER NOT NULL DEFAULT 1");
  d.exec("CREATE UNIQUE INDEX IF NOT EXISTS publications_space ON publications(space_id) WHERE space_id IS NOT NULL");
}
export function migrateSharedCommentTokens(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(shared_comments)").all() as { name: string }[]).some((c) => c.name === "token"))
    d.exec("ALTER TABLE shared_comments ADD COLUMN token TEXT");
  d.exec("CREATE INDEX IF NOT EXISTS shared_comments_token ON shared_comments(token,page_id) WHERE token IS NOT NULL");
}
export function migratePublicationParked(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS publication_parked(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,token TEXT NOT NULL,space_id TEXT,include_children INTEGER NOT NULL DEFAULT 0,auto_children INTEGER NOT NULL DEFAULT 0,allow_copy INTEGER NOT NULL DEFAULT 1,external_link_icon INTEGER NOT NULL DEFAULT 1,appearance TEXT,password_hash TEXT,expires_at INTEGER,sidebar INTEGER NOT NULL DEFAULT 1,parked_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS publication_parked_space ON publication_parked(space_id) WHERE space_id IS NOT NULL;`);
}
export function migrateCalendarSyncShow(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(calendar_sync_items)").all() as { name: string }[]).some((c) => c.name === "free_busy"))
    d.exec("ALTER TABLE calendar_sync_items ADD COLUMN free_busy TEXT");
}
export function migrateMailVault(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS mail_vault(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,version INTEGER NOT NULL,format INTEGER NOT NULL DEFAULT 1,wrapped_key_passphrase TEXT NOT NULL,wrapped_key_recovery TEXT NOT NULL,wrapped_key_prf TEXT,ciphertext TEXT NOT NULL,size INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)`);
}
export function migrateMailShares(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(mail_vault)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("public_key")) d.exec("ALTER TABLE mail_vault ADD COLUMN public_key TEXT");
  if (!columns.includes("private_key")) d.exec("ALTER TABLE mail_vault ADD COLUMN private_key TEXT");
  d.exec(`CREATE TABLE IF NOT EXISTS mail_shares(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,key_version INTEGER NOT NULL DEFAULT 1,rotate_pending INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 1,ciphertext TEXT NOT NULL,size INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS mail_shares_owner ON mail_shares(owner_id);
    CREATE INDEX IF NOT EXISTS mail_shares_workspace ON mail_shares(workspace_id);
    CREATE TABLE IF NOT EXISTS mail_share_people(share_id TEXT NOT NULL REFERENCES mail_shares(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at INTEGER NOT NULL,PRIMARY KEY(share_id,user_id));
    CREATE INDEX IF NOT EXISTS mail_share_people_user ON mail_share_people(user_id);
    CREATE TABLE IF NOT EXISTS mail_share_keys(share_id TEXT NOT NULL REFERENCES mail_shares(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,key_version INTEGER NOT NULL,sealed TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(share_id,user_id));
    CREATE INDEX IF NOT EXISTS mail_share_keys_user ON mail_share_keys(user_id);`);
}
export function migrateUiThemes(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS ui_themes(id TEXT PRIMARY KEY,scope TEXT NOT NULL CHECK(scope IN ('instance','workspace','user')),workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,data TEXT NOT NULL,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ui_themes_workspace ON ui_themes(workspace_id);
    CREATE INDEX IF NOT EXISTS ui_themes_user ON ui_themes(user_id);`);
  if (!(d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]).some((c) => c.name === "ui_theme")) d.exec("ALTER TABLE workspaces ADD COLUMN ui_theme TEXT");
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "ui_theme")) d.exec("ALTER TABLE users ADD COLUMN ui_theme TEXT");
}
export function migrateMailShareInbox(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS mail_share_inbox(share_id TEXT PRIMARY KEY REFERENCES mail_shares(id) ON DELETE CASCADE,key_version INTEGER NOT NULL,version INTEGER NOT NULL DEFAULT 1,ciphertext TEXT NOT NULL,size INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL)`);
}
export function migrateMailIcons(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(mail_vault)").all() as { name: string }[]).some((c) => c.name === "icons")) d.exec("ALTER TABLE mail_vault ADD COLUMN icons INTEGER NOT NULL DEFAULT 0");
  d.exec(`CREATE TABLE IF NOT EXISTS mail_icons(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,domain_key TEXT NOT NULL,icon TEXT,expires_at INTEGER NOT NULL,PRIMARY KEY(user_id,domain_key));
    CREATE INDEX IF NOT EXISTS mail_icons_expires ON mail_icons(expires_at);`);
}
// mail_fetch: state 'ok' | 'auth' (paused: a new sign-in is needed) | 'tls' |
// 'host' | 'network'; attachments 1: saved from last_uid on (of uid_validity),
// into folder_id of workspace_id; note: why the last one was not saved.
// next_at: when it is due (a check in progress moves it ahead first).
export function migrateMailFetch(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS mail_fetch(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,account_id TEXT NOT NULL,signin TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'ok',failures INTEGER NOT NULL DEFAULT 0,unread INTEGER NOT NULL DEFAULT 0,checked_at INTEGER,next_at INTEGER NOT NULL,attachments INTEGER NOT NULL DEFAULT 0,workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,folder_id TEXT REFERENCES pages(id) ON DELETE SET NULL,uid_validity INTEGER,last_uid INTEGER,note TEXT,created_at INTEGER NOT NULL,PRIMARY KEY(user_id,account_id));
    CREATE INDEX IF NOT EXISTS mail_fetch_due ON mail_fetch(next_at);`);
}
// record_entries: kind 'call' | 'meeting' | 'note' | 'mail'; `at` the
// time it happened (ms), `mail` the attached mail card's attributes as JSON
// (lib/mail-card.ts). No foreign key on the record: a deleted record takes
// its entries to the trash and brings them back (lib/record-entries-trash.ts),
// like its activity; the database's deletion removes them.
export function migrateRecordEntries(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS record_entries(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL,kind TEXT NOT NULL,at INTEGER NOT NULL,text TEXT NOT NULL DEFAULT '',mail TEXT,user_id TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS record_entries_row ON record_entries(row_id,at);
    CREATE INDEX IF NOT EXISTS record_entries_page ON record_entries(page_id);`);
}
export function migrateOpsWarnings(d: DatabaseSync) {
  d.exec(
    "CREATE TABLE IF NOT EXISTS ops_warnings(kind TEXT NOT NULL,subject TEXT NOT NULL DEFAULT '',level TEXT NOT NULL,since INTEGER NOT NULL,notified_at INTEGER NOT NULL,seen_at INTEGER NOT NULL,facts TEXT NOT NULL DEFAULT '{}',PRIMARY KEY(kind,subject));",
  );
  if (!(d.prepare("PRAGMA table_info(mail_queue)").all() as { name: string }[]).some((c) => c.name === "queued_at")) d.exec("ALTER TABLE mail_queue ADD COLUMN queued_at INTEGER");
}
// appt_pages: the address /book/<slug>. user_id: whose page it is, one per
//   workspace; NULL is left for pages that belong to a team (#1656).
// appt_types: the appointments offered there. `config` is the JSON of
//   lib/appointments/config.ts (length, availability, buffers, place,
//   questions, reminders …): a new setting needs no new column.
// appt_bookings: state 'held' (waiting for the click in the e-mail until
//   hold_until), 'confirmed' (then meeting_id is the scheduled meeting) or
//   'cancelled'. What a booking needs of its type is copied here, so
//   changing or deleting the type changes no booking. host_id: whose time it
//   takes (not read from the page: a team's booking has one of several).
//   since: when its time was last set (reminders due before are skipped).
//   Nothing personal of the visitor is in this table.
// appt_visitors: that is here – name, address, answers, reason – and goes
//   after a while (lib/appointments/rounds.ts) without the booking, whose
//   state and time can still be counted.
// appt_reminders: reminders sent, per time of the booking.
export function migrateAppointments(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS appt_pages(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,slug TEXT NOT NULL UNIQUE,title TEXT NOT NULL,intro TEXT NOT NULL DEFAULT '',enabled INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(workspace_id,user_id));
    CREATE INDEX IF NOT EXISTS appt_pages_user ON appt_pages(user_id);
    CREATE TABLE IF NOT EXISTS appt_types(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES appt_pages(id) ON DELETE CASCADE,slug TEXT NOT NULL,name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,position INTEGER NOT NULL DEFAULT 0,config TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(page_id,slug));
    CREATE TABLE IF NOT EXISTS appt_bookings(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,host_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,type_id TEXT REFERENCES appt_types(id) ON DELETE SET NULL,type_name TEXT NOT NULL,meeting_id TEXT UNIQUE REFERENCES sched_meetings(id) ON DELETE SET NULL,state TEXT NOT NULL,starts_at INTEGER NOT NULL,ends_at INTEGER NOT NULL,buffer_before INTEGER NOT NULL DEFAULT 0,buffer_after INTEGER NOT NULL DEFAULT 0,room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,place TEXT NOT NULL,reminders TEXT NOT NULL DEFAULT '[]',nonce TEXT NOT NULL,hold_until INTEGER,moves INTEGER NOT NULL DEFAULT 0,since INTEGER NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS appt_bookings_host ON appt_bookings(host_id,starts_at);
    CREATE INDEX IF NOT EXISTS appt_bookings_type ON appt_bookings(type_id,starts_at);
    CREATE INDEX IF NOT EXISTS appt_bookings_room ON appt_bookings(room_id,starts_at) WHERE room_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS appt_bookings_state ON appt_bookings(state,starts_at);
    CREATE INDEX IF NOT EXISTS appt_bookings_workspace ON appt_bookings(workspace_id);
    CREATE TABLE IF NOT EXISTS appt_visitors(booking_id TEXT PRIMARY KEY REFERENCES appt_bookings(id) ON DELETE CASCADE,name TEXT NOT NULL,email TEXT NOT NULL,time_zone TEXT NOT NULL,locale TEXT NOT NULL,answers TEXT NOT NULL DEFAULT '[]',reason TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS appt_visitors_email ON appt_visitors(email);
    CREATE TABLE IF NOT EXISTS appt_reminders(booking_id TEXT NOT NULL REFERENCES appt_bookings(id) ON DELETE CASCADE,start_ms INTEGER NOT NULL,minutes INTEGER NOT NULL,PRIMARY KEY(booking_id,start_ms,minutes));`);
}
// appt_calendars: a person's calendars that count as busy (busy=1) and the
//   one their bookings are entered in (target=1). Whose they are is the
//   connection's person; without the connection they are gone. blocks: the
//   last known busy times in [from_ms, to_ms) as [[start, end], …], nothing
//   else of an event. fresh_at: when they were read, tried_at: when it was
//   last tried, failed_since: the first failure after that, notified_at:
//   when the person was last told.
// appt_events: a booking entered in a calendar. version counts what it should
//   be, done what it is; gone=1: to be deleted (it outlives the booking for
//   that). event_id may be set before the event is there (made=0), attempt
//   makes a new one after it was deleted. lease_until: a worker has it.
//   start_ms/end_ms: the time as written. ask: found 'deleted', 'moved' or
//   turned into a whole 'day' in the calendar, with the time there; the
//   person decides what happens to the booking.
export function migrateAppointmentCalendars(d: DatabaseSync) {
  const has = (table: string, column: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
  if (!has("calendar_connections", "scope")) d.exec("ALTER TABLE calendar_connections ADD COLUMN scope TEXT");
  if (!has("calendar_oauth_flows", "intent")) d.exec("ALTER TABLE calendar_oauth_flows ADD COLUMN intent TEXT");
  d.exec(`CREATE TABLE IF NOT EXISTS appt_calendars(id TEXT PRIMARY KEY,connection_id TEXT NOT NULL REFERENCES calendar_connections(id) ON DELETE CASCADE,calendar_id TEXT NOT NULL,name TEXT NOT NULL DEFAULT '',busy INTEGER NOT NULL DEFAULT 0,target INTEGER NOT NULL DEFAULT 0,blocks TEXT NOT NULL DEFAULT '[]',from_ms INTEGER NOT NULL DEFAULT 0,to_ms INTEGER NOT NULL DEFAULT 0,fresh_at INTEGER,tried_at INTEGER,failed_since INTEGER,notified_at INTEGER,created_at INTEGER NOT NULL,UNIQUE(connection_id,calendar_id));
    CREATE TABLE IF NOT EXISTS appt_events(id TEXT PRIMARY KEY,booking_id TEXT UNIQUE REFERENCES appt_bookings(id) ON DELETE SET NULL,connection_id TEXT NOT NULL REFERENCES calendar_connections(id) ON DELETE CASCADE,calendar_id TEXT NOT NULL,event_id TEXT,made INTEGER NOT NULL DEFAULT 0,attempt INTEGER NOT NULL DEFAULT 0,gone INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 1,done INTEGER NOT NULL DEFAULT 0,start_ms INTEGER NOT NULL DEFAULT 0,end_ms INTEGER NOT NULL DEFAULT 0,tries INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL DEFAULT 0,lease_until INTEGER NOT NULL DEFAULT 0,check_at INTEGER NOT NULL DEFAULT 0,ask TEXT,ask_start INTEGER,ask_end INTEGER,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS appt_events_connection ON appt_events(connection_id,event_id);
    CREATE INDEX IF NOT EXISTS appt_events_due ON appt_events(next_at);`);
}
// appt_links: token_hash is the SHA-256 of the link's token, which is stored
//   nowhere. Withdrawn: the row is gone. Used: it has a firm booking.
// appt_bookings.no_show_at: marked as "did not show up"; no_show_mail_at: its
//   e-mail is planned for then (NULL: none), no_show_mailed_at and thanked_at:
//   it went out. thanks_minutes: a thank-you so long after the end, as the
//   type wanted it when booking.
export function migrateAppointmentExtras(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS appt_links(id TEXT PRIMARY KEY,type_id TEXT NOT NULL REFERENCES appt_types(id) ON DELETE CASCADE,token_hash TEXT NOT NULL UNIQUE,note TEXT NOT NULL DEFAULT '',expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS appt_links_type ON appt_links(type_id);`);
  const have = new Set((d.prepare("PRAGMA table_info(appt_bookings)").all() as { name: string }[]).map((c) => c.name));
  for (const [name, type] of [
    ["link_id", "TEXT REFERENCES appt_links(id) ON DELETE SET NULL"],
    ["no_show_at", "INTEGER"],
    ["no_show_mail_at", "INTEGER"],
    ["no_show_mailed_at", "INTEGER"],
    ["thanks_minutes", "INTEGER"],
    ["thanked_at", "INTEGER"],
  ])
    if (!have.has(name)) d.exec(`ALTER TABLE appt_bookings ADD COLUMN ${name} ${type}`);
  d.exec("CREATE INDEX IF NOT EXISTS appt_bookings_link ON appt_bookings(link_id) WHERE link_id IS NOT NULL");
}
// A team page is an appt_pages row without a user_id; people: it shows its
// members' names and pictures. appt_types.together: only times at which
// all hosts are free (0: the hosts take turns).
// appt_members: who belongs to a team page. manages: may change it (owners
//   always may); hosts: was asked to be booked through it; agreed_at: said
//   yes, and counts from then on.
// appt_hosts: whom a type is booked with; priority 0 to 2, higher first.
// appt_bookings.team_id: booked on this team page. host_id is the meeting's
//   organiser and, for a team's booking, NULL once that person has left;
//   appt_booking_hosts: the others who take part.
// appt_events: one entry per booking and calendar account, no longer one
//   per booking.
// SQLite drops NOT NULL and UNIQUE only by copying the tables: what hangs
// on the bookings is kept aside meanwhile, since dropping the old table
// would delete it. PostgreSQL: a data step (lib/data-steps.ts).
export function migrateAppointmentTeams(d: DatabaseSync) {
  const columns = (table: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string; notnull: number }[]);
  if (!columns("appt_pages").some((c) => c.name === "people")) d.exec("ALTER TABLE appt_pages ADD COLUMN people INTEGER NOT NULL DEFAULT 0");
  if (!columns("appt_types").some((c) => c.name === "together")) d.exec("ALTER TABLE appt_types ADD COLUMN together INTEGER NOT NULL DEFAULT 0");
  if (!columns("appt_bookings").some((c) => c.name === "team_id")) d.exec("ALTER TABLE appt_bookings ADD COLUMN team_id TEXT REFERENCES appt_pages(id) ON DELETE SET NULL");
  const sqlOf = (name: string) => (d.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name) as { sql: string }).sql;
  const kept = ["appt_visitors", "appt_reminders"];
  if (columns("appt_bookings").some((c) => c.name === "host_id" && c.notnull)) {
    const list = columns("appt_bookings").map((c) => c.name).join(",");
    d.exec("SAVEPOINT appt_bookings_216");
    try {
      const create = sqlOf("appt_bookings")
        .replace(/CREATE TABLE\s+"?appt_bookings"?/i, "CREATE TABLE appt_bookings_216")
        .replace("host_id TEXT NOT NULL", "host_id TEXT");
      d.exec(`${create};
        INSERT INTO appt_bookings_216(${list}) SELECT ${list} FROM appt_bookings;
        ${kept.map((t) => `CREATE TEMP TABLE ${t}_216 AS SELECT * FROM ${t};`).join("\n")}
        CREATE TEMP TABLE appt_events_216 AS SELECT id,booking_id FROM appt_events WHERE booking_id IS NOT NULL;
        DROP TABLE appt_bookings;
        ALTER TABLE appt_bookings_216 RENAME TO appt_bookings;
        ${kept.map((t) => `INSERT OR IGNORE INTO ${t} SELECT * FROM temp.${t}_216; DROP TABLE temp.${t}_216;`).join("\n")}
        UPDATE appt_events SET booking_id=(SELECT k.booking_id FROM temp.appt_events_216 k WHERE k.id=appt_events.id) WHERE id IN (SELECT id FROM temp.appt_events_216);
        DROP TABLE temp.appt_events_216;`);
    } catch (error) {
      d.exec("ROLLBACK TO appt_bookings_216; RELEASE appt_bookings_216");
      throw error;
    }
    d.exec("RELEASE appt_bookings_216");
  }
  if (sqlOf("appt_events").includes("booking_id TEXT UNIQUE")) {
    const list = columns("appt_events").map((c) => c.name).join(",");
    d.exec("SAVEPOINT appt_events_216");
    try {
      const create = sqlOf("appt_events")
        .replace(/CREATE TABLE\s+"?appt_events"?/i, "CREATE TABLE appt_events_216")
        .replace("booking_id TEXT UNIQUE", "booking_id TEXT");
      d.exec(`${create};
        INSERT INTO appt_events_216(${list}) SELECT ${list} FROM appt_events;
        DROP TABLE appt_events;
        ALTER TABLE appt_events_216 RENAME TO appt_events;`);
    } catch (error) {
      d.exec("ROLLBACK TO appt_events_216; RELEASE appt_events_216");
      throw error;
    }
    d.exec("RELEASE appt_events_216");
  }
  // The copies come without the indexes of the tables before.
  d.exec(`CREATE INDEX IF NOT EXISTS appt_bookings_host ON appt_bookings(host_id,starts_at);
    CREATE INDEX IF NOT EXISTS appt_bookings_type ON appt_bookings(type_id,starts_at);
    CREATE INDEX IF NOT EXISTS appt_bookings_room ON appt_bookings(room_id,starts_at) WHERE room_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS appt_bookings_state ON appt_bookings(state,starts_at);
    CREATE INDEX IF NOT EXISTS appt_bookings_workspace ON appt_bookings(workspace_id);
    CREATE INDEX IF NOT EXISTS appt_bookings_link ON appt_bookings(link_id) WHERE link_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS appt_bookings_team ON appt_bookings(team_id,starts_at) WHERE team_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS appt_events_booking ON appt_events(booking_id,connection_id);
    CREATE INDEX IF NOT EXISTS appt_events_connection ON appt_events(connection_id,event_id);
    CREATE INDEX IF NOT EXISTS appt_events_due ON appt_events(next_at);
    CREATE TABLE IF NOT EXISTS appt_members(page_id TEXT NOT NULL REFERENCES appt_pages(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,hosts INTEGER NOT NULL DEFAULT 0,manages INTEGER NOT NULL DEFAULT 0,agreed_at INTEGER,created_at INTEGER NOT NULL,PRIMARY KEY(page_id,user_id));
    CREATE INDEX IF NOT EXISTS appt_members_user ON appt_members(user_id);
    CREATE TABLE IF NOT EXISTS appt_hosts(type_id TEXT NOT NULL REFERENCES appt_types(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,priority INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(type_id,user_id));
    CREATE INDEX IF NOT EXISTS appt_hosts_user ON appt_hosts(user_id);
    CREATE TABLE IF NOT EXISTS appt_booking_hosts(booking_id TEXT NOT NULL REFERENCES appt_bookings(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(booking_id,user_id));
    CREATE INDEX IF NOT EXISTS appt_booking_hosts_user ON appt_booking_hosts(user_id);`);
}
// appt_pages.websites: JSON list of origins that may show the page in a frame.
// appt_bookings.entry: JSON {pageId, confirmed, tries} while the visitor is
//   to be entered in the database pageId, next tried at entry_at; NULL: none
//   wanted, or done.
export function migrateAppointmentSites(d: DatabaseSync) {
  const has = (table: string, column: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
  if (!has("appt_pages", "websites")) d.exec("ALTER TABLE appt_pages ADD COLUMN websites TEXT NOT NULL DEFAULT '[]'");
  if (!has("appt_bookings", "entry")) d.exec("ALTER TABLE appt_bookings ADD COLUMN entry TEXT");
  if (!has("appt_bookings", "entry_at")) d.exec("ALTER TABLE appt_bookings ADD COLUMN entry_at INTEGER");
  d.exec("CREATE INDEX IF NOT EXISTS appt_bookings_entry ON appt_bookings(entry_at) WHERE entry IS NOT NULL");
}
export function migrateDeviceCalendars(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS device_calendar_links(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,device_id TEXT NOT NULL,calendar_id TEXT NOT NULL,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,device_name TEXT NOT NULL DEFAULT '',platform TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',color TEXT,account TEXT,created_at INTEGER NOT NULL,last_sync_at INTEGER,unlinked_at INTEGER,UNIQUE(user_id,device_id,calendar_id));
    CREATE INDEX IF NOT EXISTS device_calendar_links_page ON device_calendar_links(page_id);
    CREATE TABLE IF NOT EXISTS device_calendar_items(link_id TEXT NOT NULL REFERENCES device_calendar_links(id) ON DELETE CASCADE,uid TEXT NOT NULL,row_id TEXT NOT NULL REFERENCES rows(id) ON DELETE CASCADE,hash TEXT NOT NULL,start_ms INTEGER NOT NULL,end_ms INTEGER NOT NULL,synced_at INTEGER NOT NULL,PRIMARY KEY(link_id,uid));
    CREATE INDEX IF NOT EXISTS device_calendar_items_row ON device_calendar_items(row_id);`);
  // The colour chosen in Flowplan (#1737), beside the device's own in
  // `color`, which every sync writes; NULL: the device's. An older version
  // ignores the column.
  if (!(d.prepare("PRAGMA table_info(device_calendar_links)").all() as { name: string }[]).some((c) => c.name === "custom_color"))
    d.exec("ALTER TABLE device_calendar_links ADD COLUMN custom_color TEXT");
  // Merged calendars (#1757): the link that brings the events into the same
  // database; this one only steps in. NULL: it brings them itself.
  if (!(d.prepare("PRAGMA table_info(device_calendar_links)").all() as { name: string }[]).some((c) => c.name === "standby_of"))
    d.exec("ALTER TABLE device_calendar_links ADD COLUMN standby_of TEXT");
}
export function migrateViewPersonalFilters(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS view_personal_filters(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,view_id TEXT NOT NULL,filter_group TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,page_id,view_id));
    CREATE INDEX IF NOT EXISTS view_personal_filters_page ON view_personal_filters(page_id);`);
}
export function migrateSla(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS row_sla(row_id TEXT PRIMARY KEY REFERENCES rows(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,started_at INTEGER NOT NULL,first_status TEXT NOT NULL DEFAULT '',responded_at INTEGER,response_elapsed INTEGER,resolved_at INTEGER,resolution_elapsed INTEGER,paused_since INTEGER,paused_ms INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS row_sla_page ON row_sla(page_id);`);
}
export function migrateFlowlets(d: DatabaseSync) {
  const plugins = (d.prepare("PRAGMA table_info(plugins)").all() as { name: string }[]).map((c) => c.name);
  if (!plugins.includes("kind")) d.exec("ALTER TABLE plugins ADD COLUMN kind TEXT NOT NULL DEFAULT 'url'");
  if (!plugins.includes("active_version")) d.exec("ALTER TABLE plugins ADD COLUMN active_version TEXT");
  if (!plugins.includes("blocked")) d.exec("ALTER TABLE plugins ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0");
  if (!(d.prepare("PRAGMA table_info(groups)").all() as { name: string }[]).some((c) => c.name === "rights"))
    d.exec("ALTER TABLE groups ADD COLUMN rights TEXT NOT NULL DEFAULT '[]'");
  d.exec(`CREATE TABLE IF NOT EXISTS plugin_versions(plugin_id TEXT NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,hash TEXT NOT NULL,manifest TEXT NOT NULL,files TEXT NOT NULL DEFAULT '[]',size INTEGER NOT NULL DEFAULT 0,created_by TEXT,created_at INTEGER NOT NULL,PRIMARY KEY(plugin_id,hash));
    CREATE TABLE IF NOT EXISTS plugin_consents(plugin_id TEXT NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,hash TEXT NOT NULL,grants TEXT NOT NULL DEFAULT '[]',approved_by TEXT,approved_at INTEGER NOT NULL,PRIMARY KEY(plugin_id,hash));
    CREATE INDEX IF NOT EXISTS plugin_versions_hash ON plugin_versions(hash);`);
  // The later phases (#1318, docs/specs/flowlets.md): draft_by – the person
  // whose working copy the version is (NULL: published to the workspace);
  // note – what changed; source – 'upload', 'editor', 'ai', 'cli' or
  // 'marketplace'; signature – the marketplace's, over the hash;
  // plugins.marketplace – the package it came from (JSON: slug, version).
  // An older version ignores the columns, so no new number.
  const versions = (d.prepare("PRAGMA table_info(plugin_versions)").all() as { name: string }[]).map((c) => c.name);
  if (!versions.includes("draft_by")) d.exec("ALTER TABLE plugin_versions ADD COLUMN draft_by TEXT");
  if (!versions.includes("note")) d.exec("ALTER TABLE plugin_versions ADD COLUMN note TEXT NOT NULL DEFAULT ''");
  if (!versions.includes("source")) d.exec("ALTER TABLE plugin_versions ADD COLUMN source TEXT NOT NULL DEFAULT 'upload'");
  if (!versions.includes("signature")) d.exec("ALTER TABLE plugin_versions ADD COLUMN signature TEXT");
  if (!plugins.includes("marketplace")) d.exec("ALTER TABLE plugins ADD COLUMN marketplace TEXT");
}
export function migrateFlowletSnapshots(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS flowlet_snapshots(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT REFERENCES rows(id) ON DELETE CASCADE,block_id TEXT NOT NULL,plugin_id TEXT NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,block_type TEXT NOT NULL,snapshot TEXT NOT NULL,taken_by TEXT,taken_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS flowlet_snapshots_page ON flowlet_snapshots(page_id);
    CREATE INDEX IF NOT EXISTS flowlet_snapshots_row ON flowlet_snapshots(row_id) WHERE row_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS flowlet_snapshots_plugin ON flowlet_snapshots(plugin_id);`);
}
export function migrateCommentNotes(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(comments)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("import_ref")) d.exec("ALTER TABLE comments ADD COLUMN import_ref TEXT");
  if (!columns.includes("internal")) d.exec("ALTER TABLE comments ADD COLUMN internal INTEGER");
  if (!columns.includes("system")) d.exec("ALTER TABLE comments ADD COLUMN system INTEGER");
  d.exec("CREATE INDEX IF NOT EXISTS comments_import_ref ON comments(page_id,row_id,import_ref) WHERE import_ref IS NOT NULL");
}
export function migrateChatImport(d: DatabaseSync) {
  const cols = (table: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  if (!cols("chat_channels").includes("import_key")) d.exec("ALTER TABLE chat_channels ADD COLUMN import_key TEXT");
  const messages = cols("chat_messages");
  if (!messages.includes("import_key")) d.exec("ALTER TABLE chat_messages ADD COLUMN import_key TEXT");
  if (!messages.includes("import_author")) d.exec("ALTER TABLE chat_messages ADD COLUMN import_author TEXT");
  if (!cols("users").includes("chat_typing")) d.exec("ALTER TABLE users ADD COLUMN chat_typing INTEGER");
  d.exec(`CREATE UNIQUE INDEX IF NOT EXISTS chat_channels_import ON chat_channels(workspace_id,import_key) WHERE import_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS chat_messages_import ON chat_messages(channel_id,import_key) WHERE import_key IS NOT NULL;`);
}
// Schema 185 (#951, lib/chat-settings.ts): a channel's settings.
// chat_channels.icon – an emoji shown instead of "#"; description – a longer
//   text than the topic (neither in end-to-end encrypted spaces);
//   linked_page_id – a page or database pinned to the channel (shown only
//   to who may read it; NULL when the page goes);
//   post_rule – who writes new messages: NULL/'all' everyone with access,
//   'editors' editors of the space and channel admins, 'admins' channel
//   admins only (an announcement channel); mention_rule – @channel: NULL/'all'
//   or 'admins'; call_rule – who starts calls: NULL/'all', 'editors', 'none';
//   threads_only – 1: replies only in threads (never also to the channel),
//   open to everyone who may write there at all; slow_mode – seconds
//   between two messages of one person (channel admins exempt);
//   retention_days – kept shorter than (or as long as) the workspace's.
// chat_admins – people promoted to channel admin (besides who manages the
//   space and who created the channel).
// chat_reads.muted_until – muted until then (a snooze); left_at – the
//   person left this public channel (hidden from their list, no
//   notifications but personal mentions) until they join again.
// An older version would not know the table, hence the number.
export function migrateChatSettings(d: DatabaseSync) {
  const cols = (table: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  const channels = cols("chat_channels");
  for (const [name, type] of [
    ["icon", "TEXT"],
    ["description", "TEXT"],
    ["linked_page_id", "TEXT REFERENCES pages(id) ON DELETE SET NULL"],
    ["post_rule", "TEXT"],
    ["mention_rule", "TEXT"],
    ["call_rule", "TEXT"],
    ["threads_only", "INTEGER NOT NULL DEFAULT 0"],
    ["slow_mode", "INTEGER"],
    ["retention_days", "INTEGER"],
  ])
    if (!channels.includes(name)) d.exec(`ALTER TABLE chat_channels ADD COLUMN ${name} ${type}`);
  const reads = cols("chat_reads");
  if (!reads.includes("muted_until")) d.exec("ALTER TABLE chat_reads ADD COLUMN muted_until INTEGER");
  if (!reads.includes("left_at")) d.exec("ALTER TABLE chat_reads ADD COLUMN left_at INTEGER");
  d.exec(`CREATE TABLE IF NOT EXISTS chat_admins(channel_id TEXT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,added_by TEXT REFERENCES users(id) ON DELETE SET NULL,added_at INTEGER NOT NULL,PRIMARY KEY(channel_id,user_id));
    CREATE INDEX IF NOT EXISTS chat_admins_user ON chat_admins(user_id);
    CREATE INDEX IF NOT EXISTS chat_channels_linked_page ON chat_channels(linked_page_id) WHERE linked_page_id IS NOT NULL;`);
}
// Schema 184 (#974, lib/scheduling/call-guest-link.ts): a guest link for a
// running call on a page, a whiteboard or in the chat.
// call_guest_links – at most one per call (call_id): its nonce (a new link
//   makes every earlier one worthless), the title guests see (the page's or
//   channel's, empty for a direct conversation), the share link of a page
//   guests may see (share), who made it. Gone with the call (ON DELETE
//   CASCADE) – the link ends when the call ends – or when revoked.
// sched_guests.link_id – a guest who came through such a link (meeting_id
//   NULL then); gone with the link. SQLite drops NOT NULL only by copying
//   the table: the recording answers of guests (call_guest_consents) are
//   kept aside meanwhile, since dropping the old table would delete them.
//   PostgreSQL drops it in a data step (lib/data-steps.ts).
// An older version would not know the table, hence the number.
export function migrateCallGuestLinks(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS call_guest_links(id TEXT PRIMARY KEY,call_id TEXT NOT NULL UNIQUE REFERENCES calls(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,nonce TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',share TEXT,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS call_guest_links_workspace ON call_guest_links(workspace_id);`);
  const table = d.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='sched_guests'").get() as { sql?: string } | undefined;
  if (!table?.sql || table.sql.includes("link_id")) return;
  const columns = "id,meeting_id,name,state,client_id,call_id,media,created_at,seen_at";
  const consents = "recording_id,guest_id,agreed,at";
  d.exec("SAVEPOINT call_guest_links");
  try {
    d.exec(`CREATE TABLE sched_guests_184(id TEXT PRIMARY KEY,meeting_id TEXT REFERENCES sched_meetings(id) ON DELETE CASCADE,link_id TEXT REFERENCES call_guest_links(id) ON DELETE CASCADE,name TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'waiting',client_id TEXT,call_id TEXT,media TEXT,created_at INTEGER NOT NULL,seen_at INTEGER NOT NULL);
      INSERT INTO sched_guests_184(${columns}) SELECT ${columns} FROM sched_guests;
      CREATE TEMP TABLE call_guest_consents_184 AS SELECT ${consents} FROM call_guest_consents;
      DROP TABLE sched_guests;
      ALTER TABLE sched_guests_184 RENAME TO sched_guests;
      CREATE INDEX IF NOT EXISTS sched_guests_meeting ON sched_guests(meeting_id,state);
      CREATE INDEX IF NOT EXISTS sched_guests_call ON sched_guests(call_id);
      CREATE INDEX IF NOT EXISTS sched_guests_link ON sched_guests(link_id,state);
      INSERT OR IGNORE INTO call_guest_consents(${consents}) SELECT ${consents} FROM temp.call_guest_consents_184;
      DROP TABLE temp.call_guest_consents_184;`);
  } catch (error) {
    d.exec("ROLLBACK TO call_guest_links; RELEASE call_guest_links");
    throw error;
  }
  d.exec("RELEASE call_guest_links");
}
export function migrateTaskDoneSound(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "task_done_sound"))
    d.exec("ALTER TABLE users ADD COLUMN task_done_sound INTEGER");
}
// Schema 179 – users.my_tasks_folded (#961, lib/my-tasks-folded.ts): the
// due groups of My tasks the person folded, as a JSON list of their keys
// (NULL: none). An older version would ignore it, hence the number.
export function migrateMyTasksFolded(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "my_tasks_folded"))
    d.exec("ALTER TABLE users ADD COLUMN my_tasks_folded TEXT");
}
// Schema 176 – a person in a call on more than one device (lib/calls/
// store.ts "Devices"): call_members keeps one row per person – their main
// device (client_id) – and call_devices the devices they added beside it
// ("Dieses Gerät hinzufügen"): the tab (client_id), a random id the others
// address it by (peer_id, never the account's), when it joined and was last
// seen, a raised hand and its media state. Rows go with the person's row
// (foreign key), with the call, or when the device leaves or drops out.
// An older version would not know the table, hence the number.
export function migrateCallDevices(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS call_devices(call_id TEXT NOT NULL,user_id TEXT NOT NULL,client_id TEXT NOT NULL,peer_id TEXT NOT NULL,joined_at INTEGER NOT NULL,seen_at INTEGER NOT NULL,hand_at INTEGER,media TEXT,PRIMARY KEY(call_id,client_id),UNIQUE(call_id,peer_id),FOREIGN KEY(call_id,user_id) REFERENCES call_members(call_id,user_id) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS call_devices_user ON call_devices(call_id,user_id);
    CREATE INDEX IF NOT EXISTS call_devices_seen ON call_devices(seen_at);`);
}
export function migrateCallMedia(d: DatabaseSync) {
  const callColumns = (d.prepare("PRAGMA table_info(calls)").all() as { name: string }[]).map((c) => c.name);
  if (!callColumns.includes("webinar")) d.exec("ALTER TABLE calls ADD COLUMN webinar INTEGER NOT NULL DEFAULT 0");
  if (!callColumns.includes("breakout")) d.exec("ALTER TABLE calls ADD COLUMN breakout TEXT");
  if (!callColumns.includes("removed")) d.exec("ALTER TABLE calls ADD COLUMN removed TEXT");
  if (!(d.prepare("PRAGMA table_info(call_members)").all() as { name: string }[]).some((c) => c.name === "room"))
    d.exec("ALTER TABLE call_members ADD COLUMN room INTEGER NOT NULL DEFAULT 0");
  if (!(d.prepare("PRAGMA table_info(call_members)").all() as { name: string }[]).some((c) => c.name === "moderator"))
    d.exec("ALTER TABLE call_members ADD COLUMN moderator INTEGER NOT NULL DEFAULT 0");
  d.exec(`CREATE TABLE IF NOT EXISTS call_recordings(id TEXT PRIMARY KEY,call_id TEXT NOT NULL,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,context_kind TEXT NOT NULL,context_id TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',kind TEXT NOT NULL CHECK(kind IN ('av','audio')),transcript INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL,requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,requested_at INTEGER NOT NULL,started_at INTEGER,ended_at INTEGER,egress_id TEXT,audio_egress_id TEXT,egress_done TEXT,file_id TEXT REFERENCES files(id) ON DELETE SET NULL,page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,error TEXT,delete_at INTEGER);
    CREATE INDEX IF NOT EXISTS call_recordings_call ON call_recordings(call_id);
    CREATE INDEX IF NOT EXISTS call_recordings_egress ON call_recordings(egress_id);
    CREATE INDEX IF NOT EXISTS call_recordings_audio_egress ON call_recordings(audio_egress_id);
    CREATE INDEX IF NOT EXISTS call_recordings_delete ON call_recordings(delete_at) WHERE delete_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS call_recordings_workspace ON call_recordings(workspace_id);
    CREATE INDEX IF NOT EXISTS call_recordings_requested_by ON call_recordings(requested_by);
    CREATE INDEX IF NOT EXISTS call_recordings_file ON call_recordings(file_id);
    CREATE INDEX IF NOT EXISTS call_recordings_page ON call_recordings(page_id);
    CREATE TABLE IF NOT EXISTS call_consents(recording_id TEXT NOT NULL REFERENCES call_recordings(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,agreed INTEGER NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(recording_id,user_id));
    CREATE INDEX IF NOT EXISTS call_consents_user ON call_consents(user_id);
    CREATE TABLE IF NOT EXISTS call_questions(id TEXT PRIMARY KEY,call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,text TEXT NOT NULL,at INTEGER NOT NULL,answered INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS call_questions_call ON call_questions(call_id);
    CREATE INDEX IF NOT EXISTS call_questions_user ON call_questions(user_id);
    CREATE TABLE IF NOT EXISTS call_question_votes(question_id TEXT NOT NULL REFERENCES call_questions(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(question_id,user_id));
    CREATE INDEX IF NOT EXISTS call_question_votes_user ON call_question_votes(user_id);`);
}
// Schema 177 (#955): calls and sharing in the iPhone/Android app.
// call_app_tokens – short-lived, call-scoped tokens of the app's native call
//   layer (only their hash): bound to the person, the session they came
//   from, the app installation (device_id), the call's context and – from
//   its first join – the call and the app's client id.
// call_answer_tickets – one-time tickets a ring's encrypted push carries
//   (hash only), redeemable once by that installation for a call token.
// call_rings – who was rung for a running call and whether that ring is
//   over (answered, declined, cancelled, ended): the phones still ringing
//   get the "ring ended" push. Gone with the call.
// mobile_devices.share_token_hash – the token the app keeps for its share
//   extension (sharing into a conversation only).
export function migrateAppCalls(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS call_app_tokens(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,session_token TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE,device_id TEXT REFERENCES mobile_devices(id) ON DELETE CASCADE,context_kind TEXT NOT NULL,context_id TEXT NOT NULL,call_id TEXT,client_id TEXT,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS call_app_tokens_user ON call_app_tokens(user_id);
    CREATE INDEX IF NOT EXISTS call_app_tokens_session ON call_app_tokens(session_token);
    CREATE INDEX IF NOT EXISTS call_app_tokens_device ON call_app_tokens(device_id);
    CREATE INDEX IF NOT EXISTS call_app_tokens_call ON call_app_tokens(call_id);
    CREATE INDEX IF NOT EXISTS call_app_tokens_expires ON call_app_tokens(expires_at);
    CREATE TABLE IF NOT EXISTS call_answer_tickets(ticket_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,device_id TEXT NOT NULL REFERENCES mobile_devices(id) ON DELETE CASCADE,call_id TEXT NOT NULL,expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS call_answer_tickets_user ON call_answer_tickets(user_id);
    CREATE INDEX IF NOT EXISTS call_answer_tickets_device ON call_answer_tickets(device_id);
    CREATE INDEX IF NOT EXISTS call_answer_tickets_expires ON call_answer_tickets(expires_at);
    CREATE TABLE IF NOT EXISTS call_rings(call_id TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,by_id TEXT,at INTEGER NOT NULL,quiet INTEGER NOT NULL DEFAULT 0,ended_at INTEGER,PRIMARY KEY(call_id,user_id));
    CREATE INDEX IF NOT EXISTS call_rings_user ON call_rings(user_id);
    CREATE INDEX IF NOT EXISTS call_rings_at ON call_rings(at);`);
  if (!(d.prepare("PRAGMA table_info(mobile_devices)").all() as { name: string }[]).some((c) => c.name === "share_token_hash")) {
    d.exec("ALTER TABLE mobile_devices ADD COLUMN share_token_hash TEXT");
    d.exec("CREATE UNIQUE INDEX IF NOT EXISTS mobile_devices_share_token ON mobile_devices(share_token_hash) WHERE share_token_hash IS NOT NULL");
  }
}
// Schema 175 (#954, #953, lib/calls/recording.ts, lib/scheduling/guest-call.ts):
// call_guest_consents – a meeting guest's answer to a recording request
//   (guests have no account, so not in call_consents); gone with the
//   request or the guest.
// An older version would not know the table, hence the number.
export function migrateGuestConsents(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS call_guest_consents(recording_id TEXT NOT NULL REFERENCES call_recordings(id) ON DELETE CASCADE,guest_id TEXT NOT NULL REFERENCES sched_guests(id) ON DELETE CASCADE,agreed INTEGER NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(recording_id,guest_id));
    CREATE INDEX IF NOT EXISTS call_guest_consents_guest ON call_guest_consents(guest_id);`);
}
// Schema 172 (#951, lib/chat-presence.ts, lib/chat-calls.ts): presence and
// status in the chat, calls in conversations.
// user_status – per person: a custom status (emoji, text, optional
//   expires_at), do not disturb until dnd_until (epoch ms; silences push and
//   ringing, the inbox still collects) and daily quiet hours (quiet_from,
//   quiet_to: minutes after midnight in time_zone; NULL: none). Shown only
//   to full members of a workspace the person is a full member of.
// chat_messages.call_id – the message announces the call of its
//   conversation (the call's id; the call itself lives in `calls`).
// The search triggers on files skip files without a page (a file uploaded
// into a conversation, files.chat_channel_id of schema 171).
// Who is online is never stored (lib/chat-presence.ts keeps it in memory).
// An older version would not know the table, hence the number.
export function migrateChatStatus(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(chat_messages)").all() as { name: string }[]).some((c) => c.name === "call_id"))
    d.exec("ALTER TABLE chat_messages ADD COLUMN call_id TEXT");
  // Files of a conversation have no page: the search's triggers on files
  // leave them out (they were made for page files only before).
  for (const [name, when] of [["search_file_insert", "NEW"], ["search_file_delete", "OLD"]] as const) {
    const stored = (d.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(name) as { sql: string } | undefined)?.sql ?? "";
    if (stored && !stored.includes(`WHEN ${when}.page_id IS NOT NULL`)) {
      d.exec(`DROP TRIGGER ${name}`);
      d.exec(
        name === "search_file_insert"
          ? "CREATE TRIGGER search_file_insert AFTER INSERT ON files WHEN NEW.page_id IS NOT NULL BEGIN INSERT INTO search_dirty SELECT NEW.page_id,'f:'||NEW.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=NEW.page_id AND row_id='f:'||NEW.id); END"
          : "CREATE TRIGGER search_file_delete AFTER DELETE ON files WHEN OLD.page_id IS NOT NULL BEGIN INSERT INTO search_dirty SELECT OLD.page_id,'f:'||OLD.id WHERE NOT EXISTS(SELECT 1 FROM search_dirty WHERE page_id=OLD.page_id AND row_id='f:'||OLD.id); END",
      );
    }
  }
  d.exec(`CREATE TABLE IF NOT EXISTS user_status(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,emoji TEXT,text TEXT,expires_at INTEGER,dnd_until INTEGER,quiet_from INTEGER,quiet_to INTEGER,time_zone TEXT,updated_at INTEGER NOT NULL);`);
}
export function migrateChat(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("modules_on")) d.exec("ALTER TABLE workspaces ADD COLUMN modules_on TEXT");
  if (!columns.includes("chat_retention_days")) d.exec("ALTER TABLE workspaces ADD COLUMN chat_retention_days INTEGER");
  d.exec(`CREATE TABLE IF NOT EXISTS chat_channels(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,space_id TEXT REFERENCES spaces(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('channel','direct')),name TEXT,topic TEXT,private INTEGER NOT NULL DEFAULT 0,general INTEGER NOT NULL DEFAULT 0,dm_key TEXT,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,archived_at INTEGER,last_seq INTEGER NOT NULL DEFAULT 0,last_message_at INTEGER);
    CREATE INDEX IF NOT EXISTS chat_channels_workspace ON chat_channels(workspace_id,kind);
    CREATE INDEX IF NOT EXISTS chat_channels_space ON chat_channels(space_id);
    CREATE UNIQUE INDEX IF NOT EXISTS chat_channels_general ON chat_channels(space_id) WHERE general=1;
    CREATE UNIQUE INDEX IF NOT EXISTS chat_channels_dm ON chat_channels(workspace_id,dm_key) WHERE dm_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS chat_members(channel_id TEXT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,added_by TEXT REFERENCES users(id) ON DELETE SET NULL,joined_at INTEGER NOT NULL,PRIMARY KEY(channel_id,user_id));
    CREATE INDEX IF NOT EXISTS chat_members_user ON chat_members(user_id);
    CREATE TABLE IF NOT EXISTS chat_messages(id TEXT PRIMARY KEY,channel_id TEXT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,seq INTEGER NOT NULL,author_id TEXT REFERENCES users(id) ON DELETE SET NULL,thread_id TEXT REFERENCES chat_messages(id) ON DELETE CASCADE,also_channel INTEGER NOT NULL DEFAULT 0,text TEXT,cipher TEXT,mentions TEXT,reply_count INTEGER NOT NULL DEFAULT 0,last_reply_at INTEGER,created_at INTEGER NOT NULL,edited_at INTEGER,deleted_at INTEGER,UNIQUE(channel_id,seq));
    CREATE INDEX IF NOT EXISTS chat_messages_thread ON chat_messages(thread_id,seq) WHERE thread_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS chat_messages_author ON chat_messages(author_id);
    CREATE INDEX IF NOT EXISTS chat_messages_created ON chat_messages(created_at);
    CREATE TABLE IF NOT EXISTS chat_reactions(message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,emoji TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(message_id,user_id,emoji));
    CREATE INDEX IF NOT EXISTS chat_reactions_user ON chat_reactions(user_id);
    CREATE TABLE IF NOT EXISTS chat_reads(channel_id TEXT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,read_seq INTEGER NOT NULL DEFAULT 0,notify TEXT CHECK(notify IN ('all','mentions','muted')),updated_at INTEGER NOT NULL,PRIMARY KEY(channel_id,user_id));
    CREATE INDEX IF NOT EXISTS chat_reads_user ON chat_reads(user_id);
    CREATE TABLE IF NOT EXISTS chat_attachments(message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,position INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(message_id,file_id));
    CREATE INDEX IF NOT EXISTS chat_attachments_file ON chat_attachments(file_id);
    CREATE TABLE IF NOT EXISTS chat_links(message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,PRIMARY KEY(message_id,page_id));
    CREATE INDEX IF NOT EXISTS chat_links_page ON chat_links(page_id);`);
}
// Schema 173 (#953, lib/scheduling/): scheduled meetings.
// sched_meetings – one meeting or series: its workspace and space (where
//   the minutes pages go), organiser, title, agenda, the first start as a
//   local time in its time zone (start_local, time_zone), the duration, the
//   series rule (rrule: lib/recurrence.ts JSON, NULL: once), starts_at /
//   ends_at in UTC ms (ends_at NULL: a series without end), the ICS uid and
//   sequence, status 'scheduled' or 'poll' (times are being voted on),
//   the minutes page of a single meeting (page_id), a calendar record it
//   came from (db_page_id, row_id), how long before a start members are
//   reminded (remind_min; for a whole day lib/meeting-wizard.ts
//   ALL_DAY_REMIND), the guest link's nonce (guest_nonce: NULL – none;
//   a new one ends every link handed out before) and the share link of a
//   page guests may see (guest_share).
// sched_attendees – members (user_id) and invited addresses (email, only
//   while the meeting exists – deleting the meeting deletes them), their
//   answer ('needs','accepted','declined','tentative'), a token nonce for
//   the links in the mail.
// sched_occurrences – one row per occurrence of a series that has its own
//   minutes page (made when it starts or is opened), or was cancelled.
// sched_poll_slots / sched_poll_votes – proposed times and the votes.
// sched_guests – people who came through the guest link: their name, the
//   waiting room's state, last seen; never an address or an account.
// sched_actions – action items of a minutes page taken over as records.
// sched_sent – reminders already sent per occurrence.
// users.freebusy_off – the person keeps their busy times out of "finding a
//   time".
export function migrateScheduling(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "freebusy_off"))
    d.exec("ALTER TABLE users ADD COLUMN freebusy_off INTEGER NOT NULL DEFAULT 0");
  d.exec(`CREATE TABLE IF NOT EXISTS sched_meetings(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,organizer_id TEXT REFERENCES users(id) ON DELETE SET NULL,title TEXT NOT NULL,agenda TEXT NOT NULL DEFAULT '',start_local TEXT NOT NULL,time_zone TEXT NOT NULL,duration_min INTEGER NOT NULL,rrule TEXT,starts_at INTEGER NOT NULL,ends_at INTEGER,uid TEXT NOT NULL UNIQUE,sequence INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'scheduled',page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,db_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,row_id TEXT,remind_min INTEGER NOT NULL DEFAULT 10,guest_nonce TEXT,guest_share TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sched_meetings_workspace ON sched_meetings(workspace_id,starts_at);
    CREATE INDEX IF NOT EXISTS sched_meetings_organizer ON sched_meetings(organizer_id);
    CREATE INDEX IF NOT EXISTS sched_meetings_page ON sched_meetings(page_id);
    CREATE TABLE IF NOT EXISTS sched_attendees(id TEXT PRIMARY KEY,meeting_id TEXT NOT NULL REFERENCES sched_meetings(id) ON DELETE CASCADE,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,email TEXT,name TEXT NOT NULL DEFAULT '',response TEXT NOT NULL DEFAULT 'needs',responded_at INTEGER,nonce TEXT NOT NULL,created_at INTEGER NOT NULL,UNIQUE(meeting_id,user_id),UNIQUE(meeting_id,email));
    CREATE INDEX IF NOT EXISTS sched_attendees_user ON sched_attendees(user_id);
    CREATE TABLE IF NOT EXISTS sched_occurrences(meeting_id TEXT NOT NULL REFERENCES sched_meetings(id) ON DELETE CASCADE,start_ms INTEGER NOT NULL,page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,cancelled INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(meeting_id,start_ms));
    CREATE INDEX IF NOT EXISTS sched_occurrences_page ON sched_occurrences(page_id);
    CREATE TABLE IF NOT EXISTS sched_poll_slots(id TEXT PRIMARY KEY,meeting_id TEXT NOT NULL REFERENCES sched_meetings(id) ON DELETE CASCADE,start_local TEXT NOT NULL,starts_at INTEGER NOT NULL,position INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS sched_poll_slots_meeting ON sched_poll_slots(meeting_id);
    CREATE TABLE IF NOT EXISTS sched_poll_votes(slot_id TEXT NOT NULL REFERENCES sched_poll_slots(id) ON DELETE CASCADE,attendee_id TEXT NOT NULL REFERENCES sched_attendees(id) ON DELETE CASCADE,vote TEXT NOT NULL,PRIMARY KEY(slot_id,attendee_id));
    CREATE INDEX IF NOT EXISTS sched_poll_votes_attendee ON sched_poll_votes(attendee_id);
    CREATE TABLE IF NOT EXISTS sched_guests(id TEXT PRIMARY KEY,meeting_id TEXT NOT NULL REFERENCES sched_meetings(id) ON DELETE CASCADE,name TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'waiting',client_id TEXT,call_id TEXT,media TEXT,created_at INTEGER NOT NULL,seen_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sched_guests_meeting ON sched_guests(meeting_id,state);
    CREATE INDEX IF NOT EXISTS sched_guests_call ON sched_guests(call_id);
    CREATE TABLE IF NOT EXISTS sched_actions(meeting_id TEXT NOT NULL REFERENCES sched_meetings(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,task_key TEXT NOT NULL,record_page TEXT,row_id TEXT,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,PRIMARY KEY(page_id,task_key));
    CREATE INDEX IF NOT EXISTS sched_actions_meeting ON sched_actions(meeting_id);
    CREATE TABLE IF NOT EXISTS sched_sent(meeting_id TEXT NOT NULL REFERENCES sched_meetings(id) ON DELETE CASCADE,start_ms INTEGER NOT NULL,PRIMARY KEY(meeting_id,start_ms));`);
  // Whole-day meetings (#1901): start_local at 00:00, a day long; an older
  // version ignores the column and shows midnight to midnight.
  if (!(d.prepare("PRAGMA table_info(sched_meetings)").all() as { name: string }[]).some((c) => c.name === "all_day"))
    d.exec("ALTER TABLE sched_meetings ADD COLUMN all_day INTEGER NOT NULL DEFAULT 0");
  // Invitations carry an iCalendar part (METHOD:REQUEST/CANCEL) – mail_queue.ics.
  if (!(d.prepare("PRAGMA table_info(mail_queue)").all() as { name: string }[]).some((c) => c.name === "ics"))
    d.exec("ALTER TABLE mail_queue ADD COLUMN ics TEXT");
}
// Schema 170 (#952, lib/calls/store.ts): calls without a media server.
// Only what a running call needs, never anything said or shown in it:
// calls – one running call per context (context_kind 'page' now; channels
//   and direct messages of the chat later), who started it and when. The
//   row goes when the last participant leaves (or drops out).
// call_members – who is in it right now: one row per person (their newest
//   tab, client_id), when they joined and were last seen (a heartbeat),
//   whether they may speak (speaker), a raised hand, and their media state
//   (microphone, camera, screen: a short JSON object) for those joining
//   later. Rows go when the person leaves or drops out.
// workspaces.modules_on – features of OPT_IN_MODULES (lib/feature-modules.ts)
//   the owners switched on (JSON array, NULL: none) – added by schema 169
//   (chat, #951) already; kept here for a database that skipped it.
// An older version would not know the tables, hence the number.
export function migrateCalls(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("modules_on")) d.exec("ALTER TABLE workspaces ADD COLUMN modules_on TEXT");
  d.exec(`CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,context_kind TEXT NOT NULL,context_id TEXT NOT NULL,started_by TEXT REFERENCES users(id) ON DELETE SET NULL,started_at INTEGER NOT NULL,UNIQUE(context_kind,context_id));
    CREATE INDEX IF NOT EXISTS calls_workspace ON calls(workspace_id);
    CREATE TABLE IF NOT EXISTS call_members(call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL,joined_at INTEGER NOT NULL,seen_at INTEGER NOT NULL,speaker INTEGER NOT NULL DEFAULT 0,hand_at INTEGER,media TEXT,PRIMARY KEY(call_id,user_id));
    CREATE INDEX IF NOT EXISTS call_members_user ON call_members(user_id);
    CREATE INDEX IF NOT EXISTS call_members_seen ON call_members(seen_at);`);
}
// Schema 168 (#950, lib/protected-pages.ts): protected pages – a lock on
// the server, not encryption. pages.protected_at – when the page was
// marked "Geschützt" (NULL: not protected); the page and everything below
// it (sub-pages, records and their documents) are delivered only to a
// session that unlocked the space. space_protection – the space's
// protection password (scrypt, "salt:hash"), who set it and when.
// space_unlocks – a session that unlocked the space (session_key: a hash
// derived from the session, never the session itself), until when; the
// person for account deletion and merging. An older version would deliver
// protected pages to everyone with access, hence the number.
export function migrateProtectedPages(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).some((c) => c.name === "protected_at"))
    d.exec("ALTER TABLE pages ADD COLUMN protected_at TEXT");
  d.exec(`CREATE INDEX IF NOT EXISTS pages_protected ON pages(workspace_id) WHERE protected_at IS NOT NULL;
    CREATE TABLE IF NOT EXISTS space_protection(space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,hash TEXT NOT NULL,set_by TEXT REFERENCES users(id) ON DELETE SET NULL,set_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS space_unlocks(session_key TEXT NOT NULL,space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,until INTEGER NOT NULL,PRIMARY KEY(session_key,space_id));
    CREATE INDEX IF NOT EXISTS space_unlocks_user ON space_unlocks(user_id);`);
}
function migrateTranscriptionUsage(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS transcription_usage(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,month TEXT NOT NULL,seconds INTEGER NOT NULL DEFAULT 0,requests INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user_id,month));
    CREATE TABLE IF NOT EXISTS transcription_reservations(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,month TEXT NOT NULL,seconds INTEGER NOT NULL,at INTEGER NOT NULL,expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS transcription_reservations_user ON transcription_reservations(user_id,month);`);
}
// Schema 154 (#818): sub-spaces – a space inside a space, at most
// SUBSPACE_DEPTH levels below a top-level space (lib/subspaces.ts).
// spaces.parent_id names the space it sits in (NULL: a top-level space).
// For a sub-space `visibility` says whose access counts: 'team' inherits
// the parent's (its own grants are ignored), 'private' has its own – the
// owner and the grants on it, like a private space (lib/permissions.ts
// spaceRole()). description, overview ('wiki', 'cards', 'list', 'page'),
// overview_page and pinned (JSON page ids) are its overview page. A change
// of parent_id moves the "roles" version. An older version would show a
// sub-space with own access as a private top-level space and its pages to
// no one beyond, hence the number.
// Schema 161 (#858): spaces.card_fields – what the cards of a sub-space's
// overview show (JSON { tags, date, properties: up to two page property
// ids }; NULL: the tags and the date changed). Set with "space.overview"
// { cards } by who may write in the sub-space. An older version would
// drop the choice when it duplicates a space, hence the number.
// Schema 162 (#861): invite_links.group_ids and invites.group_ids – the
// workspace groups (JSON ids, NULL: none) whoever joins through the link or
// takes the invitation is added to (lib/invite-groups.ts). An older version
// would let people join without the groups, hence the number.
function migrateInviteGroups(d: DatabaseSync) {
  for (const table of ["invite_links", "invites"])
    if (!(d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "group_ids"))
      d.exec(`ALTER TABLE ${table} ADD COLUMN group_ids TEXT`);
}
// Schema 164 (#938, lib/page-mode.ts): users.page_mode – whether the
// person opens documents and records for editing (NULL, the default) or
// 'read'ing; spaces.page_mode – the space's default for everyone (NULL: as
// in each person's settings, or 'read' / 'edit'), set by who manages the
// space. An older version would drop the space's choice when it saves the
// space's settings, hence the number.
export function migratePageMode(d: DatabaseSync) {
  for (const table of ["users", "spaces"])
    if (!(d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "page_mode"))
      d.exec(`ALTER TABLE ${table} ADD COLUMN page_mode TEXT`);
}
function migrateSpaceCardFields(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(spaces)").all() as { name: string }[]).some((c) => c.name === "card_fields"))
    d.exec("ALTER TABLE spaces ADD COLUMN card_fields TEXT");
}
function migrateSubspaces(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(spaces)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("parent_id")) d.exec("ALTER TABLE spaces ADD COLUMN parent_id TEXT REFERENCES spaces(id)");
  if (!columns.includes("description")) d.exec("ALTER TABLE spaces ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  if (!columns.includes("overview")) d.exec("ALTER TABLE spaces ADD COLUMN overview TEXT NOT NULL DEFAULT 'wiki'");
  if (!columns.includes("overview_page")) d.exec("ALTER TABLE spaces ADD COLUMN overview_page TEXT");
  if (!columns.includes("pinned")) d.exec("ALTER TABLE spaces ADD COLUMN pinned TEXT NOT NULL DEFAULT '[]'");
  const roles = "INSERT INTO cache_versions(name,version) SELECT 'roles',0 WHERE NOT EXISTS(SELECT 1 FROM cache_versions WHERE name='roles'); UPDATE cache_versions SET version=(random() % 9007199254740991) WHERE name='roles';";
  d.exec(`CREATE INDEX IF NOT EXISTS spaces_parent ON spaces(parent_id) WHERE parent_id IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS cache_spaces_parent AFTER UPDATE OF parent_id ON spaces WHEN NEW.parent_id IS NOT OLD.parent_id BEGIN ${roles} END;`);
}
// Schema 152 (#814): notebook_sheets.tapes – the tape strips on a sheet
// (JSON [{ id, x, y, w, h, color? }] in the sheet's points), kept beside
// the ink like the links, so older clients never drop them. Whether a
// strip is revealed is the viewer's, never stored. An older version would
// lose the tapes of sheets it copies or restores, hence the number.
function migrateSheetTapes(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(notebook_sheets)").all() as { name: string }[]).some((c) => c.name === "tapes"))
    d.exec("ALTER TABLE notebook_sheets ADD COLUMN tapes TEXT NOT NULL DEFAULT '[]'");
}
function migrateCardActions(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(card_states)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("flag")) d.exec("ALTER TABLE card_states ADD COLUMN flag INTEGER NOT NULL DEFAULT 0");
  if (!columns.includes("leech")) d.exec("ALTER TABLE card_states ADD COLUMN leech INTEGER NOT NULL DEFAULT 0");
  if (!(d.prepare("PRAGMA table_info(study_prefs)").all() as { name: string }[]).some((c) => c.name === "options")) d.exec("ALTER TABLE study_prefs ADD COLUMN options TEXT");
  d.exec(`CREATE TABLE IF NOT EXISTS card_events(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL,row_id TEXT NOT NULL,sub TEXT NOT NULL,batch TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('suspend','unsuspend','bury','unbury','flag','reset','due','leech')),value TEXT,before TEXT NOT NULL,at INTEGER NOT NULL,day TEXT NOT NULL,undone_at INTEGER);
    CREATE INDEX IF NOT EXISTS card_events_card ON card_events(user_id,row_id,sub,at);
    CREATE INDEX IF NOT EXISTS card_events_batch ON card_events(batch);
    CREATE INDEX IF NOT EXISTS card_events_workspace ON card_events(workspace_id);`);
}
function migrateMyTaskTargetKind(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(my_task_targets)").all() as { name: string }[]).some((c) => c.name === "kind"))
    d.exec("ALTER TABLE my_task_targets ADD COLUMN kind TEXT NOT NULL DEFAULT 'database'");
}
// Schema 146 – access_requests (#528, lib/share-requests.ts): a reader of a
// page asks the people who may share it to give someone else read access
// ("Zugang für jemanden anfragen"). One row per page, address and person
// asking; the rows of one page and address are one request for those who
// decide. Only open requests are kept: a decision, a withdrawal or the
// expiry (expires_at, 30 days) deletes them. `email` is lowercase, `role`
// only ever 'viewer' (never more than the person asking has).
function migrateShareRequests(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS access_requests(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,email TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'viewer' CHECK(role IN ('viewer')),message TEXT NOT NULL DEFAULT '',requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS access_requests_page ON access_requests(page_id,email);
    CREATE INDEX IF NOT EXISTS access_requests_requester ON access_requests(requested_by,created_at);
    CREATE INDEX IF NOT EXISTS access_requests_expires ON access_requests(expires_at);`);
}
// Schema 145 – users.personal_look (#796, lib/workspace-theme.ts): this
// person's own accent and background tint as JSON { accent, background }
// (NULL: none), shown in every workspace while users.plain_look is 2 (0:
// the workspace's look, 1: Flowplan's own). An older version would read 2
// as Flowplan's own look and never show the colours, hence the number.
function migratePersonalLook(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "personal_look"))
    d.exec("ALTER TABLE users ADD COLUMN personal_look TEXT");
}
// Schema 144 – users.disabled_reason (lib/dormant-accounts.ts): 'inactive'
// for an account the inactivity check disabled (it rests and its owner can
// wake it up with a sign-in and an e-mail link), 'admin' for one an
// administrator, SCIM, the directory or a report locked (only an
// administrator enables it). NULL with disabled=1 counts as locked: the
// data step "disabled-reason-144" (lib/data-steps.ts) marks the accounts
// disabled before as 'admin', so nothing locked on purpose is reopened. An
// older version would ignore the reason, hence the number.
function migrateDisabledReason(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "disabled_reason"))
    d.exec("ALTER TABLE users ADD COLUMN disabled_reason TEXT");
}
// Schema 143 – content_reports (lib/content-reports.ts): what visitors
// reported about a published or shared page, a shared record or a public
// form ("Inhalt melden", notice and action in the spirit of the EU Digital
// Services Act, Art. 16/17). `target` is the kind of public address
// (publication, share_link, record_share, form) and `token` its token at
// the time; page_id, root_id and row_id what was reported, `published_by`
// the account that made it public. The notifier's name and e-mail address
// are optional (never for the CSAM reason) and are set to NULL when the
// report is closed; closed reports are deleted after two years
// (REPORT_KEEP_DAYS). No address of the notifier is ever stored.
function migrateContentReports(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS content_reports(id TEXT PRIMARY KEY,reference TEXT NOT NULL UNIQUE,target TEXT NOT NULL,token TEXT NOT NULL,page_id TEXT,root_id TEXT,row_id TEXT,published_by TEXT,url TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',reason TEXT NOT NULL,explanation TEXT NOT NULL,notifier_name TEXT,notifier_email TEXT,locale TEXT NOT NULL DEFAULT 'de',status TEXT NOT NULL DEFAULT 'open',decision TEXT,note TEXT,decided_by TEXT,decided_at INTEGER,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS content_reports_status ON content_reports(status,created_at);
    CREATE INDEX IF NOT EXISTS content_reports_page ON content_reports(page_id,created_at);
    CREATE INDEX IF NOT EXISTS content_reports_created ON content_reports(created_at);`);
}
// Schema 142 – users.sidebar_tools (#589, lib/sidebar-tools-pref.ts): the
// symbols of the sidebar's bottom row this person hid, as JSON (NULL:
// every symbol shown). An older version would show every symbol, hence
// the number.
function migrateSidebarToolsPref(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "sidebar_tools"))
    d.exec("ALTER TABLE users ADD COLUMN sidebar_tools TEXT");
}
// Schema 140 – workspaces.navigation (#564, lib/workspace-navigation.ts):
// JSON { library, hidden }, NULL = every space as it is set, every place of
// the sidebar shown. An older version would show the spaces as they are
// set and every place, hence the number.
function migrateWorkspaceNavigation(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]).some((c) => c.name === "navigation"))
    d.exec("ALTER TABLE workspaces ADD COLUMN navigation TEXT");
}
// Schema 139 – ai_model_rules.default_model (lib/ai/model-policy.ts): on a
// rule with the choice ("Bis … – frei wählbar"), which allowed model its
// members get until they pick one – 'smallest' (the cheapest by the price
// list) or 'largest' (the most capable); NULL, every older rule, is
// 'largest', so nothing changes for them. An older version would ignore it
// and give everyone the most capable, hence the number.
function migrateModelRuleDefault(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(ai_model_rules)").all() as { name: string }[]).some((c) => c.name === "default_model"))
    d.exec("ALTER TABLE ai_model_rules ADD COLUMN default_model TEXT");
}
// Schema 138 – ai_model_rules.choice (#538, lib/ai/model-policy.ts): 1
// on a group or role rule means "up to this model, your choice" – its
// members may also pick the instance's smaller models (allowedByRule); 0
// (the default, every older rule) exactly this model. Rules of directory
// groups the limits file wrote as aiModels "all" get it in a data step
// (lib/data-steps.ts MODEL_CHOICE_STEP). An older version would ignore
// the mark and give everyone the rule's model, hence the number.
function migrateModelRuleChoice(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(ai_model_rules)").all() as { name: string }[]).some((c) => c.name === "choice"))
    d.exec("ALTER TABLE ai_model_rules ADD COLUMN choice INTEGER NOT NULL DEFAULT 0");
}
// Schema 137 – today_favorites (#537, lib/today-favorites.ts): a journal
// whose "Heute" link sits in this person's favourites – it opens the day of
// the date it is clicked on, not a fixed page. Separate from `favorites`, so
// the journal page itself can be a favourite as well. Goes with the journal
// (trash purge, deletion) and the person; the bootstrap shows only journals
// the person may read. An older version would ignore it, hence the number.
function migrateTodayFavorites(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS today_favorites(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,created_at INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user_id,page_id));`);
}
// Schema 136 – notifications.actor_id, subtype, severity, params and
// excerpt: who caused a notification (a user id, no foreign key: the
// line stays when the person goes), its type within the kind ("assignment",
// "comment_mention", "incident" … – lib/notification-kinds.ts
// notificationSubtypes), the severity of an incident ("warn", "critical"),
// the values the inbox builds its line from in the reader's language (JSON,
// e.g. {"page":"Roadmap"}) and a short excerpt of a comment (plain text, at
// most 160 characters, what the recipient may read). `body` stays the
// German text for push, e-mail, chat apps and older rows. An older version
// would show only `body` again, hence the number.
function migrateNotificationFields(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(notifications)").all() as { name: string }[]).map((c) => c.name);
  for (const column of ["actor_id", "subtype", "severity", "params", "excerpt"])
    if (!columns.includes(column)) d.exec(`ALTER TABLE notifications ADD COLUMN ${column} TEXT`);
}
// Schema 135 – publications.appearance, share_links.appearance and
// record_shares.appearance (#526, lib/public-appearance.ts): the page icon
// placement, font and struck-through done tasks visitors see – the
// publisher's or link creator's settings when made, a publication's
// changeable in the share dialog (JSON; NULL: made before #526, the
// creator's current settings apply). An older version would show its
// visitors the defaults again, hence the number.
function migratePublicAppearance(d: DatabaseSync) {
  for (const table of ["publications", "share_links", "record_shares"])
    if (!(d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "appearance"))
      d.exec(`ALTER TABLE ${table} ADD COLUMN appearance TEXT`);
}
// Schema 134 – upstream_failures (#514, lib/error-details.ts): 5xx answers
// that report a failing third-party service (an HttpError marked
// `upstream`: the AI provider, a linked site, the image search, a calendar
// server …), one row per place (kind, route or worker/job, command),
// service and host – the last status and scrubbed message, count, first and
// last time and counts per 5 minutes and per hour (JSON). They are not
// counted as server errors. No address, body or person. Kept 14 days, at
// most 200 rows. An older version would count them as server errors again
// and leave the table alone, hence the number.
function migrateUpstreamFailures(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS upstream_failures(fingerprint TEXT PRIMARY KEY,kind TEXT NOT NULL DEFAULT 'request',route TEXT NOT NULL,action TEXT NOT NULL DEFAULT '',service TEXT NOT NULL,host TEXT NOT NULL DEFAULT '',status INTEGER NOT NULL DEFAULT 502,message TEXT NOT NULL DEFAULT '',count INTEGER NOT NULL DEFAULT 0,first_seen INTEGER NOT NULL,last_seen INTEGER NOT NULL,slots TEXT NOT NULL DEFAULT '{}');
    CREATE INDEX IF NOT EXISTS upstream_failures_last ON upstream_failures(last_seen);`);
}
// Schema 160 – users.text_size (#857, lib/text-size-pref.ts): how large
// this person reads the text of pages, records and comments (NULL: the
// default, normal; otherwise small, large or x-large). An older version
// would ignore it, hence the number.
function migrateTextSize(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "text_size"))
    d.exec("ALTER TABLE users ADD COLUMN text_size TEXT");
}
// Schema 133 – users.ui_font (#512, lib/personal-font.ts): the typeface
// this person reads Flowplan in (NULL: the default – the workspace's
// interface font or Flowplan's own –, otherwise an id of PERSONAL_FONTS).
// An older version would ignore it, hence the number.
function migratePersonalFont(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "ui_font"))
    d.exec("ALTER TABLE users ADD COLUMN ui_font TEXT");
}
// Schema 132 – users.my_tasks_unassigned (#511, lib/unassigned-tasks-pref.ts):
// whether My tasks also lists the unassigned tasks without a date in pages
// the person created (NULL: never chosen, off; 0: off; 1: on). An older
// version would ignore it, hence the number.
function migrateUnassignedTasksPref(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "my_tasks_unassigned"))
    d.exec("ALTER TABLE users ADD COLUMN my_tasks_unassigned INTEGER");
}
// Schema 131 – the staged parts of unfinished uploads per person (#493–#495,
// lib/staging-quota.ts): notebook recordings, meeting pieces and
// transcription chunks, one row per part with its size. The per-person
// limits (open uploads, bytes against the storage room) are checked and
// reserved here in one transaction under a lock per person, so parallel
// requests and other instances see each other. An older version would not
// keep it up to date, hence the number.
function migrateStagedUploads(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS staged_uploads(kind TEXT NOT NULL,upload_id TEXT NOT NULL,part TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,bytes INTEGER NOT NULL,active INTEGER NOT NULL DEFAULT 1,at INTEGER NOT NULL,PRIMARY KEY(kind,upload_id,part));
    CREATE INDEX IF NOT EXISTS staged_uploads_user ON staged_uploads(user_id,kind);`);
}
// Schema 130 – drafts of saved page templates (#461, lib/template-drafts.ts):
// pages.template_draft names the template whose content a page holds while
// someone edits it ("Inhalt bearbeiten"); NULL for every other page. Such a
// page is readable only by the person who opened it (its created_by,
// lib/permissions.ts) and is deleted when the template is saved, the draft
// discarded or left alone for TEMPLATE_DRAFT_DAYS. A change of either
// column moves the "roles" version (lib/cache-versions.ts). An older
// version would show drafts to everyone in the space, hence the number.
function migrateTemplateDrafts(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(pages)").all() as { name: string }[]).some((c) => c.name === "template_draft"))
    d.exec("ALTER TABLE pages ADD COLUMN template_draft TEXT");
  const roles = "INSERT INTO cache_versions(name,version) SELECT 'roles',0 WHERE NOT EXISTS(SELECT 1 FROM cache_versions WHERE name='roles'); UPDATE cache_versions SET version=(random() % 9007199254740991) WHERE name='roles';";
  d.exec(`CREATE INDEX IF NOT EXISTS pages_template_draft ON pages(template_draft) WHERE template_draft IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS cache_pages_draft AFTER UPDATE OF template_draft,created_by ON pages
      WHEN NEW.template_draft IS NOT OLD.template_draft OR (NEW.template_draft IS NOT NULL AND NEW.created_by IS NOT OLD.created_by) BEGIN ${roles} END;`);
}
// Schema 124 – the highlight colour of a text comment thread (#450,
// lib/comment-colors.ts): inline_threads.color holds a palette name of the
// text background colours ("blue", "green", …); NULL is the default yellow,
// so every older thread stays as it was. An older version would show every
// thread yellow and drop the colour on its next write, hence the number.
function migrateInlineThreadColor(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(inline_threads)").all() as { name: string }[]).some((c) => c.name === "color"))
    d.exec("ALTER TABLE inline_threads ADD COLUMN color TEXT");
}
// Schema 123 – directory group memberships made by hand by an administrator
// (#451, lib/directory-groups.ts, Administration → Benutzer and Grenzen pro
// Gruppe):
// - scim_group_members.added_by/added_at: who added this member of a SCIM
//   group by hand and when (NULL: the SCIM client did). Such members are
//   ordinary members of the SCIM group – SCIM clients see them in GET
//   /Groups when the person is a SCIM user – and a SCIM DELETE /Users
//   keeps them.
// - directory_group_members: hand-made memberships of directory groups that
//   come from LDAP or the SSO sign-in (no SCIM group of that name). Those
//   sources are recomputed on every sync and sign-in, so the hand-made
//   membership is kept apart and merged in by lib/person-groups.ts. The
//   name is the exact group name (the key "dir:<name>").
// An older version would ignore both (the hand-made members of LDAP/SSO
// groups would lose their limits, SCIM ones would lose their marker),
// hence the number.
function migrateDirectoryGroupMembers(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(scim_group_members)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("added_by")) d.exec("ALTER TABLE scim_group_members ADD COLUMN added_by TEXT");
  if (!columns.includes("added_at")) d.exec("ALTER TABLE scim_group_members ADD COLUMN added_at INTEGER");
  d.exec(`CREATE TABLE IF NOT EXISTS directory_group_members(name TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,added_by TEXT,added_at INTEGER NOT NULL,PRIMARY KEY(name,user_id));
    CREATE INDEX IF NOT EXISTS directory_group_members_user ON directory_group_members(user_id);`);
}
// Schema 122 – a limit for the continuation after a used-up AI quota
// ("Danach: weiter mit <Modell>", after_model):
// - ai_quota_rules.after_limits: per period (JSON like limits, in the
//   quota's unit) how much a person may use with that model once the
//   rule's own limits are used up; NULL or {}: unlimited, as before.
// - ai_quota_after_usage: the tokens of the requests sent with the model
//   after the quota, per day in the quota's time zone, person and model –
//   besides ai_quota_usage, where they count as before (the person, the
//   instance ceiling). Kept 400 days like ai_quota_usage. An older version
//   would neither stop at the limit nor count the continuation, hence the
//   number.
// Schema 127 – mentions in comment pins on whiteboards (#455,
// lib/whiteboard-comments-server.ts notifyBoardMentions): one row per board,
// message and person told of it, so nobody hears of the same message twice –
// not after a restart, not on another server process, and not when the
// message is edited (only people newly mentioned by the edit are told).
// Rows go with the board's page and the person, and after 400 days
// (BOARD_MENTION_KEEP_DAYS). An older version would ignore the table and
// keep its own memory, hence the number.
// Schema 129 – two personal choices:
// - my_task_targets (#457, lib/my-task-target.ts): the task database a
//   person's "Aufgabe hinzufügen" in My tasks writes into, per workspace.
//   No row: the own page "Aufgaben" (personal_task_pages), as before. A
//   database purged from the trash takes its row with it (back to the page).
// - users.strike_done_tasks (#458, lib/done-strike-pref.ts): whether done
//   tasks are struck through (NULL: never chosen, on; 0: off; 1: on).
// An older version would ignore both, hence the number.
function migrateMyTaskTarget(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS my_task_targets(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,database_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,workspace_id));
    CREATE INDEX IF NOT EXISTS my_task_targets_database ON my_task_targets(database_id);`);
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "strike_done_tasks"))
    d.exec("ALTER TABLE users ADD COLUMN strike_done_tasks INTEGER");
}
// Schema 128 – calendar sync with CalDAV servers (#460, lib/calendar-sync.ts):
// calendar_sync_items.etag is the version of the event last read or written,
// sent as If-Match when Flowplan changes or deletes it, so a change made in
// the calendar meanwhile is not overwritten. NULL for Google and Microsoft
// (their APIs need none) and for every item synced before. An older version
// would leave it stale, hence the number.
function migrateCalendarSyncEtags(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(calendar_sync_items)").all() as { name: string }[]).some((c) => c.name === "etag"))
    d.exec("ALTER TABLE calendar_sync_items ADD COLUMN etag TEXT");
}
function migrateBoardMentionNotices(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS whiteboard_mention_notices(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,message_id TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,notified_at INTEGER NOT NULL,PRIMARY KEY(page_id,message_id,user_id));
    CREATE INDEX IF NOT EXISTS whiteboard_mention_notices_at ON whiteboard_mention_notices(notified_at);
    CREATE INDEX IF NOT EXISTS whiteboard_mention_notices_user ON whiteboard_mention_notices(user_id);`);
}
// Schema 126 – page and record comments can be edited and deleted by their
// author (#450), as text comments: comments.version counts the edits (an
// edit or deletion names the version it saw, a stale one is refused like
// inline_messages.version) and comments.edited_at is when the comment was
// last edited ("bearbeitet"; NULL: never). Deleting removes the row. An
// older version would ignore both, hence the number.
function migrateCommentEdits(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(comments)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("version")) d.exec("ALTER TABLE comments ADD COLUMN version INTEGER NOT NULL DEFAULT 1");
  if (!columns.includes("edited_at")) d.exec("ALTER TABLE comments ADD COLUMN edited_at TEXT");
}
// Schema 200 – "Kommentare nach dem Absenden nicht mehr änderbar" (#1090,
// lib/comment-lock.ts): comments.locked_at stamps a comment written in a
// database with the setting on (or there when it was switched on); it
// stays locked wherever its record goes, also once the setting is off
// again. A record comment a workspace owner removed keeps its place as a
// marker: comments.removed_by is the name of who removed it (as shown:
// "Kommentar entfernt von …"), comments.removed_at when; the text, the
// formatted content and the reactions are gone. NULL for every other
// comment. An older version would let authors edit such comments again
// and show a removed one as empty, hence the number.
function migrateCommentRemoved(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(comments)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("removed_by")) d.exec("ALTER TABLE comments ADD COLUMN removed_by TEXT");
  if (!columns.includes("removed_at")) d.exec("ALTER TABLE comments ADD COLUMN removed_at TEXT");
  if (!columns.includes("locked_at")) d.exec("ALTER TABLE comments ADD COLUMN locked_at TEXT");
}
// Schema 125 – page and record comments like text comments (#450):
// comments.rich_body holds the formatted comment (lib/comment-content.ts)
// with its attachments, page mentions and link previews, as
// inline_messages.rich_body does; `body` stays its plain text (search,
// exports, older versions). NULL for every comment written before. An
// older version shows such a comment as its plain text without the files,
// hence the number.
function migrateCommentRichBody(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(comments)").all() as { name: string }[]).some((c) => c.name === "rich_body"))
    d.exec("ALTER TABLE comments ADD COLUMN rich_body TEXT");
}
function migrateAiAfterLimits(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(ai_quota_rules)").all() as { name: string }[]).some((c) => c.name === "after_limits"))
    d.exec("ALTER TABLE ai_quota_rules ADD COLUMN after_limits TEXT");
  d.exec(`CREATE TABLE IF NOT EXISTS ai_quota_after_usage(day TEXT NOT NULL,user_id TEXT NOT NULL,model TEXT NOT NULL DEFAULT '',requests INTEGER NOT NULL DEFAULT 0,tokens_in INTEGER NOT NULL DEFAULT 0,tokens_out INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(day,user_id,model));
    CREATE INDEX IF NOT EXISTS ai_quota_after_usage_user ON ai_quota_after_usage(user_id,day);`);
}
// Schema 121 – deleting accounts whose e-mail address was never confirmed
// (#436, lib/unconfirmed-deletion.ts): one row per marked account with the
// day of deletion, when the reminder went out, who marked it (NULL: the
// automatic rule) and, once an administrator cancelled it, when – the
// automatic rule does not mark such an account again. Confirming the
// address removes the row. An older version would neither delete nor
// remind, hence the number.
function migrateUnconfirmedDeletions(d: DatabaseSync) {
  d.exec("CREATE TABLE IF NOT EXISTS unconfirmed_deletions(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,due_at INTEGER NOT NULL,marked_at INTEGER NOT NULL,marked_by TEXT,reminder_at INTEGER,cancelled_at INTEGER)");
}
// Schema 120 – limits per group and the model after a used-up AI quota:
// - group_limits: storage, own workspaces and the largest upload (JSON, the
//   fields of users.limits) for the members of a group – target a
//   workspace group's id or "dir:<name>" for a directory group (SCIM, LDAP
//   or the groups of an SSO sign-in, lib/person-groups.ts). A person gets
//   their own value, else the most generous of their groups', else the
//   instance's default (lib/user-limits.ts).
// - ai_quota_rules.after_model/after_kind: once the personal limit of a
//   rule is used up, requests continue with this model of the instance's
//   provider (chosen for that provider kind) instead of being refused –
//   counted, not limited; the instance ceiling still applies. NULL: AI
//   stops (as before). An older version would ignore both, hence the
//   number.
function migrateGroupLimits(d: DatabaseSync) {
  d.exec("CREATE TABLE IF NOT EXISTS group_limits(target TEXT PRIMARY KEY,limits TEXT NOT NULL DEFAULT '{}',updated_at INTEGER NOT NULL)");
  const columns = (d.prepare("PRAGMA table_info(ai_quota_rules)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("after_model")) d.exec("ALTER TABLE ai_quota_rules ADD COLUMN after_model TEXT");
  if (!columns.includes("after_kind")) d.exec("ALTER TABLE ai_quota_rules ADD COLUMN after_kind TEXT");
}
// Schema 119 – changing one's own e-mail address (#405, lib/email-change.ts):
// auth_tokens.email, the new address a pending change waits for. Its two
// links (kinds 'email-change' to the new address, 'email-cancel' to the
// old one) carry it; the account's address changes only when the first is
// opened. An older version ignores the column (and the kinds), but its
// link would then confirm nothing – hence the number.
function migrateEmailChange(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(auth_tokens)").all() as { name: string }[]).some((c) => c.name === "email"))
    d.exec("ALTER TABLE auth_tokens ADD COLUMN email TEXT");
}
// Schema 118 – what the sidebar shows of a space (its place in the order,
// name, icon, colour, …) moves "pages:<workspace>" (lib/cache-versions.ts)
// like a page does: the workspace's live signal (lib/workspace-live.ts) then
// tells the other members' tabs to fetch the sidebar again. Before, a space
// moved or renamed by someone else showed up only with the minute's safety
// refresh. An older version does not move the version (the others then wait
// for that refresh), hence the number.
function migrateSpaceVersions(d: DatabaseSync) {
  const pages = (workspace: string) =>
    `INSERT INTO cache_versions(name,version) SELECT 'pages:'||COALESCE(${workspace},''),0 WHERE NOT EXISTS(SELECT 1 FROM cache_versions WHERE name='pages:'||COALESCE(${workspace},'')); UPDATE cache_versions SET version=(random() % 9007199254740991) WHERE name='pages:'||COALESCE(${workspace},'');`;
  d.exec(`CREATE TRIGGER IF NOT EXISTS cache_spaces_list_insert AFTER INSERT ON spaces BEGIN ${pages("NEW.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS cache_spaces_list_update AFTER UPDATE ON spaces BEGIN ${pages("NEW.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS cache_spaces_list_delete AFTER DELETE ON spaces BEGIN ${pages("OLD.workspace_id")} END;`);
}
// Schema 117 – the AI model per person, workspace group and role
// (lib/ai/model-policy.ts): ai_model_rules holds, per level (scope 'role',
// 'group', 'user'; target the role, group or account), the model of the
// instance's provider these people use instead of the instance's default
// ('' on a person: the instance's default, whatever their groups say), and
// the provider kind it was chosen for – a rule for another kind than the
// instance's current one does not apply. An older version would send every
// request with the instance's model, hence the number.
export function migrateAiModelRules(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS ai_model_rules(scope TEXT NOT NULL CHECK(scope IN ('role','group','user')),target TEXT NOT NULL,model TEXT NOT NULL DEFAULT '',kind TEXT NOT NULL DEFAULT '',updated_at INTEGER NOT NULL,PRIMARY KEY(scope,target));`);
}
// Schema 116 – PDFs attached to a notebook without becoming sheets (#392,
// lib/notebook.ts): notebooks.attachments, a JSON list of the files (of the
// notebook page) in their order. They open in the side panel beside the
// sheets. An older version ignores the column, but would drop the list
// when it copies or restores a notebook – hence the new number.
function migrateNotebookAttachments(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(notebooks)").all() as { name: string }[]).some((c) => c.name === "attachments"))
    d.exec("ALTER TABLE notebooks ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]'");
}
// Schema 115 – widget pushes (lib/widget-push.ts, iOS 26 WidgetKit push
// through the relay, type "widgets") and app profiles that stay registered
// while another one is active:
// - mobile_devices.push_enabled: 0 for an installation whose profile is not
//   the active one in the app (registered with `push: false`, or switched by
//   POST /api/mobile/device): it keeps its device token for the summary and
//   widgets, but gets no notifications (lib/push.ts drops its deliveries).
// - mobile_widget_push: the relay token of the app's widget push
//   registration (sealed, bound to the device), with when changes are
//   waiting (pending_since) and when the last push went (sent_at, the
//   budget: at most one per device every 5 minutes). Several profiles of
//   one app share the phone's widget token: one push reaches them all.
// - widget_push_dirty: what changed since the last round – a person ('u')
//   or a workspace ('w', for its members) – with the time of the first
//   change (the debounce). The triggers below only mark (one row per
//   person or workspace, never updated), and only while some app has a
//   widget push registration; the push worker expands and sends.
// An older version would send notifications to `push: false` installations,
// hence the new number.
function migrateWidgetPush(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(mobile_devices)").all() as { name: string }[]).some((c) => c.name === "push_enabled"))
    d.exec("ALTER TABLE mobile_devices ADD COLUMN push_enabled INTEGER NOT NULL DEFAULT 1");
  const guard = "EXISTS(SELECT 1 FROM mobile_widget_push)";
  const person = (user: string) =>
    `INSERT INTO widget_push_dirty(scope,key,at) SELECT 'u',${user},unixepoch()*1000 WHERE ${user} IS NOT NULL AND NOT EXISTS(SELECT 1 FROM widget_push_dirty x WHERE x.scope='u' AND x.key=${user});`;
  const workspace = (wid: string) =>
    `INSERT INTO widget_push_dirty(scope,key,at) SELECT 'w',${wid},unixepoch()*1000 WHERE ${wid} IS NOT NULL AND NOT EXISTS(SELECT 1 FROM widget_push_dirty x WHERE x.scope='w' AND x.key=${wid});`;
  const ofPage = (page: string) =>
    `INSERT INTO widget_push_dirty(scope,key,at) SELECT 'w',p.workspace_id,unixepoch()*1000 FROM pages p WHERE p.id=${page} AND p.workspace_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM widget_push_dirty x WHERE x.scope='w' AND x.key=p.workspace_id);`;
  d.exec(`CREATE TABLE IF NOT EXISTS mobile_widget_push(device_id TEXT PRIMARY KEY REFERENCES mobile_devices(id) ON DELETE CASCADE,relay_token TEXT NOT NULL,token_hash TEXT NOT NULL,created_at INTEGER NOT NULL,pending_since INTEGER,sent_at INTEGER);
    CREATE INDEX IF NOT EXISTS mobile_widget_push_token ON mobile_widget_push(token_hash);
    CREATE INDEX IF NOT EXISTS mobile_widget_push_pending ON mobile_widget_push(pending_since) WHERE pending_since IS NOT NULL;
    CREATE TABLE IF NOT EXISTS widget_push_dirty(scope TEXT NOT NULL CHECK(scope IN ('u','w')),key TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(scope,key));
    CREATE INDEX IF NOT EXISTS widget_push_dirty_at ON widget_push_dirty(at);
    CREATE TRIGGER IF NOT EXISTS widget_push_notification_insert AFTER INSERT ON notifications WHEN ${guard} BEGIN ${person("NEW.user_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_notification_read AFTER UPDATE OF read_at ON notifications WHEN ${guard} AND NEW.read_at IS NOT OLD.read_at BEGIN ${person("NEW.user_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_row_insert AFTER INSERT ON rows WHEN ${guard} BEGIN ${ofPage("NEW.page_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_row_update AFTER UPDATE OF cells,page_id ON rows WHEN ${guard} BEGIN ${ofPage("NEW.page_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_row_delete AFTER DELETE ON rows WHEN ${guard} BEGIN ${ofPage("OLD.page_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_page_insert AFTER INSERT ON pages WHEN ${guard} BEGIN ${workspace("NEW.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_page_update AFTER UPDATE OF title,icon,deleted_at,parent_id ON pages WHEN ${guard} BEGIN ${workspace("NEW.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_task_insert AFTER INSERT ON doc_tasks WHEN ${guard} BEGIN ${workspace("NEW.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_task_update AFTER UPDATE OF checked,text,due,assignee ON doc_tasks WHEN ${guard} BEGIN ${workspace("NEW.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_task_delete AFTER DELETE ON doc_tasks WHEN ${guard} BEGIN ${workspace("OLD.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_time_insert AFTER INSERT ON time_entries WHEN ${guard} BEGIN ${person("NEW.user_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_time_update AFTER UPDATE ON time_entries WHEN ${guard} BEGIN ${person("NEW.user_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_focus_insert AFTER INSERT ON widget_focus WHEN ${guard} BEGIN ${person("NEW.user_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_focus_update AFTER UPDATE ON widget_focus WHEN ${guard} BEGIN ${person("NEW.user_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_review_insert AFTER INSERT ON review_log WHEN ${guard} BEGIN ${person("NEW.user_id")} END;
    CREATE TRIGGER IF NOT EXISTS widget_push_dashboard_update AFTER UPDATE OF tiles ON dashboards WHEN ${guard} BEGIN ${ofPage("NEW.page_id")} END;`);
}
// Schema 108 – text links (lib/text-links.ts): text_links per source (a
// page's document: page_id, row_id ''; a record's text: page_id '',
// row_id) and target ('p:<page id>', 'r:<record id>'), text_link_dirty the
// sources to read again. No foreign keys (page_id or row_id is ''): the
// delete triggers drop the links of a source that is gone.
function migrateTextLinks(d: DatabaseSync) {
  const mark = (page: string, row: string) =>
    `INSERT INTO text_link_dirty(page_id,row_id) SELECT ${page},${row} WHERE NOT EXISTS(SELECT 1 FROM text_link_dirty WHERE page_id=${page} AND row_id=${row});`;
  d.exec(`CREATE TABLE IF NOT EXISTS text_links(page_id TEXT NOT NULL DEFAULT '',row_id TEXT NOT NULL DEFAULT '',target TEXT NOT NULL,PRIMARY KEY(target,page_id,row_id));
    CREATE INDEX IF NOT EXISTS text_links_source ON text_links(page_id,row_id);
    CREATE TABLE IF NOT EXISTS text_link_dirty(page_id TEXT NOT NULL DEFAULT '',row_id TEXT NOT NULL DEFAULT '',PRIMARY KEY(page_id,row_id));
    CREATE TRIGGER IF NOT EXISTS text_links_document_insert AFTER INSERT ON documents BEGIN ${mark("NEW.page_id", "''")} END;
    CREATE TRIGGER IF NOT EXISTS text_links_document_update AFTER UPDATE OF html ON documents WHEN NEW.html IS NOT OLD.html BEGIN ${mark("NEW.page_id", "''")} END;
    CREATE TRIGGER IF NOT EXISTS text_links_document_delete AFTER DELETE ON documents BEGIN DELETE FROM text_links WHERE page_id=OLD.page_id AND row_id=''; DELETE FROM text_link_dirty WHERE page_id=OLD.page_id AND row_id=''; END;
    CREATE TRIGGER IF NOT EXISTS text_links_row_insert AFTER INSERT ON rows WHEN COALESCE(NEW.content,'')<>'' BEGIN ${mark("''", "NEW.id")} END;
    CREATE TRIGGER IF NOT EXISTS text_links_row_update AFTER UPDATE OF content ON rows WHEN NEW.content IS NOT OLD.content BEGIN ${mark("''", "NEW.id")} END;
    CREATE TRIGGER IF NOT EXISTS text_links_row_delete AFTER DELETE ON rows BEGIN DELETE FROM text_links WHERE page_id='' AND row_id=OLD.id; DELETE FROM text_link_dirty WHERE page_id='' AND row_id=OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS text_links_row_document_insert AFTER INSERT ON row_documents BEGIN ${mark("''", "NEW.row_id")} END;
    CREATE TRIGGER IF NOT EXISTS text_links_row_document_update AFTER UPDATE OF html ON row_documents WHEN NEW.html IS NOT OLD.html BEGIN ${mark("''", "NEW.row_id")} END;
    CREATE TRIGGER IF NOT EXISTS text_links_row_document_delete AFTER DELETE ON row_documents BEGIN ${mark("''", "OLD.row_id")} END;`);
}
// Schema 109 – cache_versions (lib/cache-versions.ts): a version per name,
// set to a new random value by the triggers below with every change – not
// a count, so a rolled back transaction or a restored backup never brings
// back a value that stood for another state.
// - "roles": everything pageRole() reads (lib/permissions.ts): the place
//   of pages (workspace, space, parent, record), grants, memberships,
//   guests, groups, spaces (owner, visibility, trash), the access of
//   records and their grants, the record trash. Records that inherit their
//   database's access do not count (pageRole() gives them the database's
//   role, whatever else changes), unless the record trash knows them.
// - "pages:<workspace>": any change of a page of that workspace.
// - "people": what the member lists show of accounts (name, address,
//   avatar, disabled); memberships themselves move "roles".
// A missing row counts as 0.
function migrateCacheVersions(d: DatabaseSync) {
  const bump = (name: string) =>
    `INSERT INTO cache_versions(name,version) SELECT ${name},0 WHERE NOT EXISTS(SELECT 1 FROM cache_versions WHERE name=${name}); UPDATE cache_versions SET version=(random() % 9007199254740991) WHERE name=${name};`;
  const roles = bump("'roles'");
  const pages = (workspace: string) => bump(`'pages:'||COALESCE(${workspace},'')`);
  const always = (name: string, table: string) =>
    ["INSERT", "UPDATE", "DELETE"]
      .map((event) => `CREATE TRIGGER IF NOT EXISTS cache_${name}_${event.toLowerCase()} AFTER ${event} ON ${table} BEGIN ${roles} END;`)
      .join("\n    ");
  d.exec(`CREATE TABLE IF NOT EXISTS cache_versions(name TEXT PRIMARY KEY,version INTEGER NOT NULL DEFAULT 0);
    CREATE TRIGGER IF NOT EXISTS cache_pages_insert AFTER INSERT ON pages BEGIN ${roles} ${pages("NEW.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS cache_pages_delete AFTER DELETE ON pages BEGIN ${roles} ${pages("OLD.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS cache_pages_update AFTER UPDATE ON pages BEGIN ${pages("NEW.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS cache_pages_moved AFTER UPDATE OF workspace_id ON pages WHEN NEW.workspace_id IS NOT OLD.workspace_id BEGIN ${pages("OLD.workspace_id")} END;
    CREATE TRIGGER IF NOT EXISTS cache_pages_place AFTER UPDATE OF workspace_id,space_id,parent_id,parent_row_id ON pages
      WHEN NEW.workspace_id IS NOT OLD.workspace_id OR NEW.space_id IS NOT OLD.space_id OR NEW.parent_id IS NOT OLD.parent_id OR NEW.parent_row_id IS NOT OLD.parent_row_id BEGIN ${roles} END;
    ${always("grants", "grants")}
    ${always("members", "members")}
    ${always("guests", "workspace_guests")}
    ${always("group_members", "group_members")}
    ${always("row_grants", "row_grants")}
    ${always("row_trash", "row_trash")}
    CREATE TRIGGER IF NOT EXISTS cache_spaces_insert AFTER INSERT ON spaces BEGIN ${roles} END;
    CREATE TRIGGER IF NOT EXISTS cache_spaces_delete AFTER DELETE ON spaces BEGIN ${roles} END;
    CREATE TRIGGER IF NOT EXISTS cache_spaces_update AFTER UPDATE OF workspace_id,visibility,owner_id,deleted_at ON spaces
      WHEN NEW.workspace_id IS NOT OLD.workspace_id OR NEW.visibility IS NOT OLD.visibility OR NEW.owner_id IS NOT OLD.owner_id OR NEW.deleted_at IS NOT OLD.deleted_at BEGIN ${roles} END;
    CREATE TRIGGER IF NOT EXISTS cache_rows_insert AFTER INSERT ON rows WHEN COALESCE(NEW.access,'inherit')<>'inherit' OR EXISTS(SELECT 1 FROM row_trash WHERE id=NEW.id) BEGIN ${roles} END;
    CREATE TRIGGER IF NOT EXISTS cache_rows_delete AFTER DELETE ON rows WHEN COALESCE(OLD.access,'inherit')<>'inherit' OR EXISTS(SELECT 1 FROM row_trash WHERE id=OLD.id) BEGIN ${roles} END;
    CREATE TRIGGER IF NOT EXISTS cache_rows_update AFTER UPDATE OF access,created_by,page_id ON rows
      WHEN NEW.access IS NOT OLD.access OR NEW.page_id IS NOT OLD.page_id OR (COALESCE(NEW.access,'inherit')<>'inherit' AND NEW.created_by IS NOT OLD.created_by) BEGIN ${roles} END;
    CREATE TRIGGER IF NOT EXISTS cache_users_update AFTER UPDATE OF name,email,avatar,disabled ON users
      WHEN NEW.name IS NOT OLD.name OR NEW.email IS NOT OLD.email OR NEW.avatar IS NOT OLD.avatar OR NEW.disabled IS NOT OLD.disabled BEGIN ${bump("'people'")} END;
    CREATE TRIGGER IF NOT EXISTS cache_users_delete AFTER DELETE ON users BEGIN ${bump("'people'")} END;`);
}
// Schema 110 – row_previews: a record's preview (lib/document-preview.ts)
// as JSON, with the format it was made in; row_preview_dirty the records
// whose text changed since (their record document or legacy content) –
// marked by the triggers, whatever writes them, and made anew when their
// database is opened next.
function migrateRecordPreviews(d: DatabaseSync) {
  const mark = (row: string) => `INSERT INTO row_preview_dirty(row_id) SELECT ${row} WHERE NOT EXISTS(SELECT 1 FROM row_preview_dirty WHERE row_id=${row});`;
  d.exec(`CREATE TABLE IF NOT EXISTS row_previews(row_id TEXT PRIMARY KEY REFERENCES rows(id) ON DELETE CASCADE,preview TEXT NOT NULL,format INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS row_preview_dirty(row_id TEXT PRIMARY KEY REFERENCES rows(id) ON DELETE CASCADE);
    CREATE TRIGGER IF NOT EXISTS row_previews_document_insert AFTER INSERT ON row_documents BEGIN ${mark("NEW.row_id")} END;
    CREATE TRIGGER IF NOT EXISTS row_previews_document_update AFTER UPDATE OF html ON row_documents WHEN NEW.html IS NOT OLD.html BEGIN ${mark("NEW.row_id")} END;
    CREATE TRIGGER IF NOT EXISTS row_previews_document_delete AFTER DELETE ON row_documents WHEN EXISTS(SELECT 1 FROM rows WHERE id=OLD.row_id) BEGIN ${mark("OLD.row_id")} END;
    CREATE TRIGGER IF NOT EXISTS row_previews_content_update AFTER UPDATE OF content ON rows WHEN NEW.content IS NOT OLD.content BEGIN ${mark("NEW.id")} END;`);
}
// Flashcards (docs/specs/flashcards.md §3.3, lib/study.ts):
// - study_cards: the derived index of cards (record × sub: '' the card, 'r'
//   its reverse) of every database with a card mapping
//   (databases.settings.study), rebuilt from rows/row_documents at any time.
//   study_dirty is its queue, filled by the triggers below only for
//   databases with a mapping (row_id '' = the whole database: the mapping
//   changed) and drained before a deck is read (lib/study.ts).
// - card_states: the learning state per person and card (no row = new;
//   state 0 since schema 105: a suspended new card);
//   gone with the membership (foreign key on members – guests of a shared
//   page are members too, lib/page-share.ts) and with the page.
// - review_log: every rating, never changed but for undone_at; the id comes
//   from the client (idempotent). No foreign key on the page: a person's own
//   statistics outlive the trash. zone: the person's time zone then, for
//   replaying the log (lib/fsrs replay).
// - study_prefs: a person's own limits and retention per deck, and with
//   page_id '' their time zone and day start.
// Private to the person: no view for owners or admins (§13.3). New tables
// only – an older version leaves them alone and ignores views of type
// "study" as it ignored "sprint" and "feed" before (lib/database-schema.ts)
// – so the schema number stays.
function migrateFlashcards(d: DatabaseSync) {
  const has = `EXISTS(SELECT 1 FROM databases d WHERE d.page_id=%PAGE% AND instr(d.settings,'"study"')>0)`;
  const deck = (page: string) => has.replace("%PAGE%", page);
  const dirty = (page: string, row: string) => `INSERT INTO study_dirty SELECT ${page},${row} WHERE NOT EXISTS(SELECT 1 FROM study_dirty WHERE page_id=${page} AND row_id=${row});`;
  d.exec(`CREATE TABLE IF NOT EXISTS study_cards(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL,sub TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('basic','cloze','typed','choice','occlusion')),position REAL NOT NULL,content_hash TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(page_id,row_id,sub));
    CREATE INDEX IF NOT EXISTS study_cards_row ON study_cards(row_id);
    CREATE TABLE IF NOT EXISTS study_dirty(page_id TEXT NOT NULL,row_id TEXT NOT NULL,PRIMARY KEY(page_id,row_id));
    CREATE TABLE IF NOT EXISTS card_states(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL,sub TEXT NOT NULL,state INTEGER NOT NULL CHECK(state IN (0,1,2,3)),step INTEGER NOT NULL DEFAULT 0,due INTEGER NOT NULL,due_day TEXT,stability REAL NOT NULL,difficulty REAL NOT NULL,reps INTEGER NOT NULL DEFAULT 0,lapses INTEGER NOT NULL DEFAULT 0,last_review INTEGER NOT NULL,suspended INTEGER NOT NULL DEFAULT 0,buried_day TEXT,orphaned_at INTEGER,version INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,row_id,sub),FOREIGN KEY(workspace_id,user_id) REFERENCES members(workspace_id,user_id) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS card_states_due ON card_states(user_id,page_id,due) WHERE suspended=0 AND orphaned_at IS NULL;
    CREATE INDEX IF NOT EXISTS card_states_user_due ON card_states(user_id,due) WHERE suspended=0 AND orphaned_at IS NULL;
    CREATE INDEX IF NOT EXISTS card_states_row ON card_states(row_id);
    CREATE INDEX IF NOT EXISTS card_states_member ON card_states(workspace_id,user_id);
    CREATE TABLE IF NOT EXISTS review_log(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL,row_id TEXT NOT NULL,sub TEXT NOT NULL,rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 4),state_before INTEGER NOT NULL,reviewed_at INTEGER NOT NULL,day TEXT NOT NULL,zone TEXT NOT NULL,elapsed_days REAL NOT NULL,scheduled_days REAL NOT NULL,duration_ms INTEGER,stability REAL NOT NULL,difficulty REAL NOT NULL,due INTEGER NOT NULL,source TEXT NOT NULL CHECK(source IN ('web','app','offline','import','api')),undone_at INTEGER,received_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS review_log_user_day ON review_log(user_id,day);
    CREATE INDEX IF NOT EXISTS review_log_card ON review_log(user_id,row_id,sub,reviewed_at);
    CREATE INDEX IF NOT EXISTS review_log_page ON review_log(page_id,user_id,day);
    CREATE INDEX IF NOT EXISTS review_log_workspace ON review_log(workspace_id);
    CREATE TABLE IF NOT EXISTS study_prefs(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL,new_per_day INTEGER,reviews_per_day INTEGER,retention REAL,params TEXT,params_at INTEGER,extra TEXT NOT NULL DEFAULT '{}',time_zone TEXT,day_start INTEGER NOT NULL DEFAULT 4,remind_at TEXT,reminded_day TEXT,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,page_id));
    CREATE TRIGGER IF NOT EXISTS study_row_insert AFTER INSERT ON rows WHEN ${deck("NEW.page_id")} BEGIN ${dirty("NEW.page_id", "NEW.id")} END;
    CREATE TRIGGER IF NOT EXISTS study_row_update AFTER UPDATE OF cells,content,page_id ON rows WHEN ${deck("NEW.page_id")} OR ${deck("OLD.page_id")} BEGIN ${dirty("OLD.page_id", "OLD.id")} ${dirty("NEW.page_id", "NEW.id")} END;
    CREATE TRIGGER IF NOT EXISTS study_row_delete AFTER DELETE ON rows WHEN ${deck("OLD.page_id")} BEGIN ${dirty("OLD.page_id", "OLD.id")} END;
    CREATE TRIGGER IF NOT EXISTS study_row_document_insert AFTER INSERT ON row_documents WHEN EXISTS(SELECT 1 FROM rows r JOIN databases d ON d.page_id=r.page_id WHERE r.id=NEW.row_id AND instr(d.settings,'"study"')>0) BEGIN INSERT INTO study_dirty SELECT r.page_id,r.id FROM rows r WHERE r.id=NEW.row_id AND NOT EXISTS(SELECT 1 FROM study_dirty WHERE page_id=r.page_id AND row_id=r.id); END;
    CREATE TRIGGER IF NOT EXISTS study_row_document_update AFTER UPDATE OF html ON row_documents WHEN EXISTS(SELECT 1 FROM rows r JOIN databases d ON d.page_id=r.page_id WHERE r.id=NEW.row_id AND instr(d.settings,'"study"')>0) BEGIN INSERT INTO study_dirty SELECT r.page_id,r.id FROM rows r WHERE r.id=NEW.row_id AND NOT EXISTS(SELECT 1 FROM study_dirty WHERE page_id=r.page_id AND row_id=r.id); END;
    CREATE TRIGGER IF NOT EXISTS study_database_insert AFTER INSERT ON databases WHEN instr(NEW.settings,'"study"')>0 BEGIN ${dirty("NEW.page_id", "''")} END;
    CREATE TRIGGER IF NOT EXISTS study_database_settings AFTER UPDATE OF settings ON databases WHEN (instr(NEW.settings,'"study"')>0 OR instr(OLD.settings,'"study"')>0) AND NEW.settings IS NOT OLD.settings BEGIN ${dirty("NEW.page_id", "''")} END;`);
}
// Schema 105 – suspended new cards (#341): card_states allows state 0, a
// new card with a row of its own – only ever suspended (the Anki import
// keeps a suspended card that was never studied suspended; a card whose
// only rating is undone stays suspended the same way). Everything that
// counts new cards counts cards without a row, and every query of due or
// learning cards leaves suspended ones out, so a state-0 row is a
// suspended card and nothing else. SQLite copies the table (its CHECK);
// PostgreSQL gets the wider CHECK in a data step (lib/data-steps.ts,
// "card-states-new-105"). An older version would refuse to write such a
// row back after a rating, hence the new number.
// Schema 197 (#1040): which "Heute fällig" notices went out, per person,
// document, record ('' for a page's own document), task text and day. Two
// records of one database with the same task due the same day were one
// entry before. The rows from before are of documents (row_id ''); at
// worst a record's task due on the day of the update is announced again.
export function migrateTaskRemindersRow(d: DatabaseSync) {
  if ((d.prepare("PRAGMA table_info(task_reminders)").all() as { name: string }[]).some((c) => c.name === "row_id")) return;
  d.exec("SAVEPOINT task_reminders_row");
  try {
    d.exec(`CREATE TABLE task_reminders_197(user_id TEXT NOT NULL,page_id TEXT NOT NULL,row_id TEXT NOT NULL DEFAULT '',text TEXT NOT NULL,due TEXT NOT NULL,PRIMARY KEY(user_id,page_id,row_id,text,due));
      INSERT INTO task_reminders_197(user_id,page_id,row_id,text,due) SELECT user_id,page_id,'',text,due FROM task_reminders;
      DROP TABLE task_reminders;
      ALTER TABLE task_reminders_197 RENAME TO task_reminders;`);
  } catch (error) {
    d.exec("ROLLBACK TO task_reminders_row; RELEASE task_reminders_row");
    throw error;
  }
  d.exec("RELEASE task_reminders_row");
}
export function migrateSuspendedNewCards(d: DatabaseSync) {
  const table = d.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='card_states'").get() as { sql?: string } | undefined;
  if (!table?.sql || table.sql.includes("state IN (0,1,2,3)")) return;
  const columns = "user_id,workspace_id,page_id,row_id,sub,state,step,due,due_day,stability,difficulty,reps,lapses,last_review,suspended,buried_day,orphaned_at,version,updated_at";
  d.exec("SAVEPOINT card_states_new");
  try {
    d.exec(`CREATE TABLE card_states_105(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT NOT NULL,sub TEXT NOT NULL,state INTEGER NOT NULL CHECK(state IN (0,1,2,3)),step INTEGER NOT NULL DEFAULT 0,due INTEGER NOT NULL,due_day TEXT,stability REAL NOT NULL,difficulty REAL NOT NULL,reps INTEGER NOT NULL DEFAULT 0,lapses INTEGER NOT NULL DEFAULT 0,last_review INTEGER NOT NULL,suspended INTEGER NOT NULL DEFAULT 0,buried_day TEXT,orphaned_at INTEGER,version INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,row_id,sub),FOREIGN KEY(workspace_id,user_id) REFERENCES members(workspace_id,user_id) ON DELETE CASCADE);
      INSERT INTO card_states_105(${columns}) SELECT ${columns} FROM card_states;
      DROP TABLE card_states;
      ALTER TABLE card_states_105 RENAME TO card_states;
      CREATE INDEX IF NOT EXISTS card_states_due ON card_states(user_id,page_id,due) WHERE suspended=0 AND orphaned_at IS NULL;
      CREATE INDEX IF NOT EXISTS card_states_user_due ON card_states(user_id,due) WHERE suspended=0 AND orphaned_at IS NULL;
      CREATE INDEX IF NOT EXISTS card_states_row ON card_states(row_id);
      CREATE INDEX IF NOT EXISTS card_states_member ON card_states(workspace_id,user_id);`);
  } catch (error) {
    d.exec("ROLLBACK TO card_states_new; RELEASE card_states_new");
    throw error;
  }
  d.exec("RELEASE card_states_new");
}
// Study reminders (docs/specs/flashcards.md §10.3, lib/study-reminders.ts):
// - notifications.push_only: 1 for a notification that goes to push (and
//   the other channels a person turned on) but not into the inbox – a
//   study reminder while its inbox channel is off (the default). The
//   inbox, its unread count and the desktop app's feed leave such rows
//   out; the trigger notification_inbox_pref lets them pass.
// - study_prefs.reminder_paused_at: when the one "Lernerinnerungen
//   pausiert" notice went out after 30 days without studying; a rating
//   after it starts the reminders again (remind_at and reminded_day are
//   there since migrateFlashcards).
// Nullable columns and an index only – an older version ignores them (it
// would list a push-only reminder in its inbox, nothing worse) – so the
// schema number stays.
function migrateStudyReminders(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(notifications)").all() as { name: string }[]).some((c) => c.name === "push_only"))
    d.exec("ALTER TABLE notifications ADD COLUMN push_only INTEGER");
  if (!(d.prepare("PRAGMA table_info(study_prefs)").all() as { name: string }[]).some((c) => c.name === "reminder_paused_at"))
    d.exec("ALTER TABLE study_prefs ADD COLUMN reminder_paused_at INTEGER");
  d.exec("CREATE INDEX IF NOT EXISTS study_prefs_reminders ON study_prefs(remind_at) WHERE page_id='' AND remind_at IS NOT NULL");
}
// Server metrics and detailed AI statistics (lib/server-metrics.ts,
// lib/metrics.ts, Administration → Überwachung → Server and → KI):
// - metrics_server: one row per minute and instance (each process of a
//   host is one; '' for a single process) with the process's CPU time and memory, the limits of its
//   container (cgroup) or host, the parts of the memory (V8 heap, external
//   buffers), live documents and connections, the volume of the data and
//   the CPU time per area (JSON, µs). Kept 7 days.
// - metrics_routes: per hour and API route (a pattern, ids replaced; no
//   path a person typed) requests, 5xx, total time and the latency
//   histogram. Kept 7 days.
// - metrics_minute/metrics_hour.client_errors: answers 400–499.
// - metrics_ai_usage: AI requests per day, model, provider (instance or the
//   person's own), workspace, person and feature, with errors, timeouts and
//   response times – counts only, never a prompt or an answer. Kept 90
//   days (metrics_ai keeps the totals per feature longer). Existing
//   metrics_ai rows are copied once with an unknown model (lib/data-steps.ts
//   AI_DETAIL_STEP, both databases), so the detailed view starts with what
//   was counted before.
// New tables and columns with defaults only – an older version leaves them
// alone – so the schema number stays.
function migrateServerMetrics(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS metrics_server(at INTEGER NOT NULL,instance TEXT NOT NULL DEFAULT '',wall_ms INTEGER NOT NULL,cpu_us INTEGER NOT NULL,cpu_limit INTEGER NOT NULL,cpu_limited INTEGER NOT NULL DEFAULT 0,rss INTEGER NOT NULL,mem_limit INTEGER NOT NULL,mem_limited INTEGER NOT NULL DEFAULT 0,cgroup_mem INTEGER,heap_used INTEGER NOT NULL DEFAULT 0,heap_total INTEGER NOT NULL DEFAULT 0,external_mem INTEGER NOT NULL DEFAULT 0,array_buffers INTEGER NOT NULL DEFAULT 0,documents INTEGER NOT NULL DEFAULT 0,connections INTEGER NOT NULL DEFAULT 0,streams INTEGER NOT NULL DEFAULT 0,elu INTEGER NOT NULL DEFAULT 0,disk_total INTEGER,disk_free INTEGER,database_bytes INTEGER,upload_bytes INTEGER,active INTEGER,areas TEXT NOT NULL DEFAULT '{}',PRIMARY KEY(at,instance));
    CREATE TABLE IF NOT EXISTS metrics_routes(at INTEGER NOT NULL,route TEXT NOT NULL,requests INTEGER NOT NULL DEFAULT 0,errors INTEGER NOT NULL DEFAULT 0,ms_total INTEGER NOT NULL DEFAULT 0,hist TEXT NOT NULL DEFAULT '',PRIMARY KEY(at,route));`);
  // Per process (several on one host, FLOWPLAN_PROCESSES): the host the
  // row belongs to (its processes share the container, counted once), the
  // process number and pid, its uptime, the heaps of its worker threads and
  // the container's memory split into anonymous memory and file cache.
  const serverColumns = new Set((d.prepare("PRAGMA table_info(metrics_server)").all() as { name: string }[]).map((c) => c.name));
  for (const [name, type] of [
    ["host", "TEXT NOT NULL DEFAULT ''"],
    ["process_index", "INTEGER NOT NULL DEFAULT 0"],
    ["pid", "INTEGER"],
    ["uptime_s", "INTEGER"],
    ["worker_heap_used", "INTEGER"],
    ["worker_heap_total", "INTEGER"],
    ["cgroup_anon", "INTEGER"],
    ["cgroup_file", "INTEGER"],
    // The whole host's free memory (/proc/meminfo MemAvailable), for hosts
    // without a container limit (#1558).
    ["host_available", "INTEGER"],
  ])
    if (!serverColumns.has(name)) d.exec(`ALTER TABLE metrics_server ADD COLUMN ${name} ${type}`);
  for (const table of ["metrics_minute", "metrics_hour"])
    if (!(d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "client_errors"))
      d.exec(`ALTER TABLE ${table} ADD COLUMN client_errors INTEGER NOT NULL DEFAULT 0`);
  d.exec(`CREATE TABLE IF NOT EXISTS metrics_ai_usage(day TEXT NOT NULL,model TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',workspace_id TEXT NOT NULL DEFAULT '',user_id TEXT NOT NULL DEFAULT '',feature TEXT NOT NULL,requests INTEGER NOT NULL DEFAULT 0,tokens_in INTEGER NOT NULL DEFAULT 0,tokens_out INTEGER NOT NULL DEFAULT 0,errors INTEGER NOT NULL DEFAULT 0,timeouts INTEGER NOT NULL DEFAULT 0,ms_total INTEGER NOT NULL DEFAULT 0,hist TEXT NOT NULL DEFAULT '',PRIMARY KEY(day,model,source,workspace_id,user_id,feature));
    CREATE INDEX IF NOT EXISTS metrics_ai_usage_user ON metrics_ai_usage(user_id);`);
}
// AI quotas (#382, lib/ai/quota.ts):
// - ai_quota_usage: tokens of the answered requests with the instance's
//   provider per calendar day (in the quota's time zone), person ('' for the
//   search index and deleted accounts), model and kind ('person',
//   'workflow', 'system'). Written at once – the counts a request is refused
//   on – and kept 400 days. Counts only, never a prompt.
// - ai_quota_rules: the limits per level (scope 'instance', 'default',
//   'role', 'group', 'user'; target '' or the role, group or account) as
//   JSON per period, or exempt.
// - ai_quota_alerts: the highest level per period of the instance ceiling
//   the administrators were told about (warning, then 100 %).
// New tables only; an older version would not keep to the limits, hence
// the number.
export function migrateAiQuotas(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS ai_quota_usage(day TEXT NOT NULL,user_id TEXT NOT NULL DEFAULT '',model TEXT NOT NULL DEFAULT '',kind TEXT NOT NULL CHECK(kind IN ('person','workflow','system')),requests INTEGER NOT NULL DEFAULT 0,tokens_in INTEGER NOT NULL DEFAULT 0,tokens_out INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(day,user_id,model,kind));
    CREATE INDEX IF NOT EXISTS ai_quota_usage_user ON ai_quota_usage(user_id,day);
    CREATE TABLE IF NOT EXISTS ai_quota_rules(scope TEXT NOT NULL CHECK(scope IN ('instance','default','role','group','user')),target TEXT NOT NULL DEFAULT '',exempt INTEGER NOT NULL DEFAULT 0,limits TEXT NOT NULL DEFAULT '{}',updated_at INTEGER NOT NULL,PRIMARY KEY(scope,target));
    CREATE TABLE IF NOT EXISTS ai_quota_alerts(period_key TEXT PRIMARY KEY,level INTEGER NOT NULL,at INTEGER NOT NULL);`);
}
// Error details of the monitoring (lib/error-details.ts): one row per kind
// of 5xx (fingerprint: route, command, error name, top stack frame) with
// the scrubbed message, the frames, the database's code, count, first and
// last time, counts per 5 minutes and per hour (JSON) and the last 20
// occurrences (time, request id, status, instance, version, role – JSON).
// No address, body or person. Kept 14 days, at most 500 rows. A new table
// only – an older version leaves it alone – so the schema number stays.
function migrateErrorDetails(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS error_groups(fingerprint TEXT PRIMARY KEY,kind TEXT NOT NULL DEFAULT 'request',route TEXT NOT NULL,action TEXT NOT NULL DEFAULT '',name TEXT NOT NULL,message TEXT NOT NULL DEFAULT '',status INTEGER NOT NULL DEFAULT 500,frames TEXT NOT NULL DEFAULT '[]',db_code TEXT NOT NULL DEFAULT '',count INTEGER NOT NULL DEFAULT 0,first_seen INTEGER NOT NULL,last_seen INTEGER NOT NULL,slots TEXT NOT NULL DEFAULT '{}',occurrences TEXT NOT NULL DEFAULT '[]');
    CREATE INDEX IF NOT EXISTS error_groups_last ON error_groups(last_seen);`);
}
// State every instance must see (cluster mode, docs/architecture/database.md
// §14c), on both databases alike:
// - background_jobs.launched: 1 for work started with launchJob (the import
//   page polls its outcome; "an import is already running" counts these),
//   .instance the instance running it, .outcome the result or the error as
//   JSON once it ended, kept until .expires_at (an hour). The running
//   instance marks the row alive (updated_at); a job of another process not
//   marked for a minute counts as interrupted.
// - print_snapshots: a print view opened in Safari (lib/print-snapshots.ts):
//   the SHA-256 of its secret token, the person, its size, the cleaned view
//   itself – or, when large, NULL and the view in the staging area (data
//   folder, the bucket in cluster mode) – and when it expires (15 minutes).
// New columns with defaults and a new table only – an older version leaves
// them alone – so the schema number stays.
function migrateSharedJobState(d: DatabaseSync) {
  const jobColumns = new Set((d.prepare("PRAGMA table_info(background_jobs)").all() as { name: string }[]).map((c) => c.name));
  if (!jobColumns.has("launched")) d.exec("ALTER TABLE background_jobs ADD COLUMN launched INTEGER NOT NULL DEFAULT 0");
  if (!jobColumns.has("instance")) d.exec("ALTER TABLE background_jobs ADD COLUMN instance TEXT NOT NULL DEFAULT ''");
  if (!jobColumns.has("outcome")) d.exec("ALTER TABLE background_jobs ADD COLUMN outcome TEXT");
  if (!jobColumns.has("expires_at")) d.exec("ALTER TABLE background_jobs ADD COLUMN expires_at INTEGER");
  d.exec(`CREATE INDEX IF NOT EXISTS background_jobs_launched ON background_jobs(user_id,kind,status,launched);
    CREATE TABLE IF NOT EXISTS print_snapshots(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,html TEXT,bytes INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS print_snapshots_user ON print_snapshots(user_id);
    CREATE INDEX IF NOT EXISTS print_snapshots_expires ON print_snapshots(expires_at);`);
}
// The restart history of the monitoring (lib/restarts/history.ts): one row
// per previous run that ended – when it was noticed, when the run started
// and ended, its uptime, the reason (clean, crash, oom, killed), signal or
// exit code, the version, its last heartbeat (memory, JSON), the error
// (redacted) and, for an unexpected one, its last 200 log lines (redacted,
// JSON) with their count; `incident` names the alert it belongs to. No
// address, no person. Kept 30 days. A new table only – an older version
// leaves it alone – so the schema number stays.
function migrateRestartEvents(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS restart_events(id TEXT PRIMARY KEY,at INTEGER NOT NULL,ended_at INTEGER NOT NULL,instance TEXT NOT NULL DEFAULT '',host TEXT NOT NULL DEFAULT '',previous_start INTEGER NOT NULL,uptime_ms INTEGER NOT NULL DEFAULT 0,reason TEXT NOT NULL,signal TEXT,exit_code INTEGER,version TEXT,heartbeat TEXT,error TEXT,line_count INTEGER NOT NULL DEFAULT 0,log_lines TEXT,incident TEXT);
    CREATE INDEX IF NOT EXISTS restart_events_at ON restart_events(at);
    CREATE INDEX IF NOT EXISTS restart_events_incident ON restart_events(incident);`);
}
// Schema 102 – a workspace's look (#196): workspaces.theme (JSON, NULL =
// Flowplan's own: accent, background tint, typefaces; lib/workspace-theme.ts),
// the faces its owners uploaded (blobs like notebook_templates, counted in
// workspaceBytes and removed with the workspace; lib/workspace-fonts.ts)
// and per person users.plain_look (1 = Flowplan's own look everywhere).
// An older version would ignore the look, hence the new number.
function migrateWorkspaceTheme(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]).some((c) => c.name === "theme"))
    d.exec("ALTER TABLE workspaces ADD COLUMN theme TEXT");
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "plain_look"))
    d.exec("ALTER TABLE users ADD COLUMN plain_look INTEGER NOT NULL DEFAULT 0");
  d.exec(`CREATE TABLE IF NOT EXISTS workspace_fonts(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,name TEXT NOT NULL,mime TEXT NOT NULL,format TEXT NOT NULL CHECK(format IN ('woff2','woff','truetype','opentype')),variable INTEGER NOT NULL DEFAULT 0,data BLOB NOT NULL,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS workspace_fonts_workspace ON workspace_fonts(workspace_id);`);
}
// Schema 103 – meeting notes (#199, lib/meetings.ts): the "/meet" block
// keeps its title, attendees, agenda, summary and transcript in the
// document itself (lib/meeting-schema.ts) – so versions, exports, archives
// and share links carry them. meetings holds what the document cannot: the
// state of the recording and its processing, the sessions ("continue
// later") with their offsets and tracks, the audio kept as files of the
// page (removed after the workspace's retention, audio_until) and who
// confirmed the consent; meeting_reminders the reminder when the block's
// calendar event starts. workspaces.meeting_settings (JSON, NULL = the
// defaults): instructions, retention, consent. api_tokens.ai: the token's
// "KI und Transkription" permission (off unless chosen). An older version
// would not know the block, hence the new number.
function migrateMeetings(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS meetings(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,status TEXT NOT NULL DEFAULT 'new',error TEXT,sessions TEXT NOT NULL DEFAULT '[]',duration_ms INTEGER NOT NULL DEFAULT 0,audio TEXT NOT NULL DEFAULT '[]',audio_until INTEGER,consent_by TEXT REFERENCES users(id) ON DELETE SET NULL,consent_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,summarized_at INTEGER);
    CREATE INDEX IF NOT EXISTS meetings_page ON meetings(page_id);
    CREATE INDEX IF NOT EXISTS meetings_audio_until ON meetings(audio_until);`);
  if (!(d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]).some((c) => c.name === "meeting_settings"))
    d.exec("ALTER TABLE workspaces ADD COLUMN meeting_settings TEXT");
  if (!(d.prepare("PRAGMA table_info(api_tokens)").all() as { name: string }[]).some((c) => c.name === "ai"))
    d.exec("ALTER TABLE api_tokens ADD COLUMN ai INTEGER NOT NULL DEFAULT 0");
  // The reminder when the calendar event of a meeting block starts
  // (lib/meeting-reminders.ts): one per block, for whoever linked the event;
  // fired_at makes it fire once per event occurrence (event_key names it).
  d.exec(`CREATE TABLE IF NOT EXISTS meeting_reminders(meeting_id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT,event_key TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',remind_at INTEGER NOT NULL,fired_at INTEGER,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS meeting_reminders_due ON meeting_reminders(fired_at,remind_at);`);
}
// A person's stickers per workspace (a picture, or ink items) and a
// workspace's paper templates (a picture or one PDF page), as blobs like
// template_files: counted in workspaceBytes (lib/instance-ops.ts).
function migrateNotebookLibrary(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS notebook_stickers(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,mime TEXT NOT NULL,data BLOB,items TEXT,width REAL NOT NULL,height REAL NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS notebook_stickers_owner ON notebook_stickers(workspace_id,user_id);
    CREATE TABLE IF NOT EXISTS notebook_templates(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('image','pdf')),mime TEXT NOT NULL,data BLOB NOT NULL,width REAL NOT NULL,height REAL NOT NULL,fit TEXT NOT NULL DEFAULT 'stretch' CHECK(fit IN ('stretch','tile')),created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS notebook_templates_workspace ON notebook_templates(workspace_id);`);
}
// Schema 97 – Workflows (#168, renumbered at the final merge, docs/specs/workflows.md §4): one workflow
// per page of kind "workflow" (state, who runs it), its draft as a Yjs
// document, the activated versions (immutable), the triggers of the active
// version for a quick lookup, the event outbox, runs and their steps (the
// queue and the history at once), approvals, inbound hook addresses,
// credentials of HTTP nodes, the AI and e-mail use per day and the
// throttled notices to the people responsible. One block, all
// IF NOT EXISTS: test databases of earlier waves of the branch catch up.
export function migrateWorkflows(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS workflows(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','paused','auto_paused')),active_version_id TEXT,runner_id TEXT REFERENCES users(id) ON DELETE SET NULL,activated_at INTEGER,paused_at INTEGER,paused_by TEXT,pause_reason TEXT NOT NULL DEFAULT '',settings TEXT NOT NULL DEFAULT '{}',failure_streak INTEGER NOT NULL DEFAULT 0,throttled INTEGER NOT NULL DEFAULT 0,last_events TEXT NOT NULL DEFAULT '{}',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS workflows_workspace ON workflows(workspace_id,status);
    CREATE INDEX IF NOT EXISTS workflows_runner ON workflows(runner_id);
    CREATE TABLE IF NOT EXISTS workflow_drafts(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,state BLOB NOT NULL,generation TEXT NOT NULL,updated_by TEXT,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_versions(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,number INTEGER NOT NULL,graph TEXT NOT NULL,graph_hash TEXT NOT NULL,activated_by TEXT,activated_at INTEGER NOT NULL,note TEXT NOT NULL DEFAULT '',UNIQUE(page_id,number));
    CREATE TABLE IF NOT EXISTS workflow_triggers(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,node_id TEXT NOT NULL,version_id TEXT NOT NULL,workspace_id TEXT NOT NULL,kind TEXT NOT NULL,scope_id TEXT NOT NULL DEFAULT '',config TEXT NOT NULL,inline INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(page_id,node_id));
    CREATE INDEX IF NOT EXISTS workflow_triggers_lookup ON workflow_triggers(workspace_id,kind,scope_id);
    CREATE INDEX IF NOT EXISTS workflow_triggers_kind ON workflow_triggers(kind);
    CREATE TABLE IF NOT EXISTS workflow_events(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,kind TEXT NOT NULL,scope_id TEXT NOT NULL DEFAULT '',page_id TEXT,row_id TEXT,payload TEXT NOT NULL,actor_id TEXT,origin_run_id TEXT,depth INTEGER NOT NULL DEFAULT 0,dedupe_key TEXT UNIQUE,due_at INTEGER NOT NULL,lease_until INTEGER NOT NULL DEFAULT 0,dispatched_at INTEGER,created_at INTEGER NOT NULL,seq INTEGER);
    CREATE INDEX IF NOT EXISTS workflow_events_due ON workflow_events(dispatched_at,due_at,lease_until);
    CREATE TABLE IF NOT EXISTS workflow_runs(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,workspace_id TEXT NOT NULL,version_id TEXT NOT NULL,runner_id TEXT,mode TEXT NOT NULL DEFAULT 'live' CHECK(mode IN ('live','test','dry')),trigger_node_id TEXT NOT NULL,event_id TEXT,status TEXT NOT NULL CHECK(status IN ('queued','running','waiting','held','succeeded','failed','cancelled')),depth INTEGER NOT NULL DEFAULT 0,origin_run_id TEXT,steps INTEGER NOT NULL DEFAULT 0,ai_tokens INTEGER NOT NULL DEFAULT 0,failed_node_id TEXT,error TEXT,created_at INTEGER NOT NULL,started_at INTEGER,finished_at INTEGER,seq INTEGER);
    CREATE INDEX IF NOT EXISTS workflow_runs_page ON workflow_runs(page_id,created_at);
    CREATE INDEX IF NOT EXISTS workflow_runs_status ON workflow_runs(status,finished_at);
    CREATE INDEX IF NOT EXISTS workflow_runs_origin ON workflow_runs(origin_run_id);
    CREATE INDEX IF NOT EXISTS workflow_runs_workspace ON workflow_runs(workspace_id,created_at);
    CREATE TABLE IF NOT EXISTS workflow_steps(id TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,node_id TEXT NOT NULL,iteration TEXT NOT NULL DEFAULT '',via TEXT NOT NULL DEFAULT '',status TEXT NOT NULL CHECK(status IN ('queued','running','waiting','succeeded','failed','skipped','cancelled')),attempt INTEGER NOT NULL DEFAULT 0,due_at INTEGER NOT NULL,lease_until INTEGER NOT NULL DEFAULT 0,lease_token TEXT,claimed_by TEXT,open_children INTEGER NOT NULL DEFAULT 0,port TEXT,input TEXT,output TEXT,error TEXT,error_kind TEXT,started_at INTEGER,finished_at INTEGER,created_at INTEGER NOT NULL,seq INTEGER,UNIQUE(run_id,node_id,iteration,via));
    CREATE INDEX IF NOT EXISTS workflow_steps_claim ON workflow_steps(status,due_at);
    CREATE INDEX IF NOT EXISTS workflow_steps_run ON workflow_steps(run_id,seq);
    CREATE TABLE IF NOT EXISTS workflow_approvals(id TEXT PRIMARY KEY,step_id TEXT NOT NULL UNIQUE REFERENCES workflow_steps(id) ON DELETE CASCADE,run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,page_id TEXT NOT NULL,approvers TEXT NOT NULL,message TEXT NOT NULL,decision TEXT CHECK(decision IN ('approved','rejected','timeout','cancelled')),decided_by TEXT,comment TEXT NOT NULL DEFAULT '',expires_at INTEGER,created_at INTEGER NOT NULL,decided_at INTEGER);
    CREATE INDEX IF NOT EXISTS workflow_approvals_open ON workflow_approvals(decision,expires_at);
    CREATE INDEX IF NOT EXISTS workflow_approvals_page ON workflow_approvals(page_id,created_at);
    CREATE TABLE IF NOT EXISTS workflow_hooks(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,node_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,sealed TEXT NOT NULL,mode TEXT NOT NULL DEFAULT 'signed' CHECK(mode IN ('signed','token')),created_at INTEGER NOT NULL,rotated_at INTEGER,last_used_at INTEGER,last_error TEXT,UNIQUE(page_id,node_id));
    CREATE TABLE IF NOT EXISTS workflow_credentials(id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('bearer','basic','header','query')),host TEXT NOT NULL,sealed TEXT NOT NULL,created_by TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS workflow_credentials_page ON workflow_credentials(page_id);
    CREATE TABLE IF NOT EXISTS workflow_ai_usage(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,day TEXT NOT NULL,tokens INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(page_id,day));
    CREATE TABLE IF NOT EXISTS workflow_mail_usage(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,day TEXT NOT NULL,mails INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(page_id,day));
    CREATE TABLE IF NOT EXISTS workflow_notices(page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,kind TEXT NOT NULL,sent_at INTEGER NOT NULL DEFAULT 0,pending INTEGER NOT NULL DEFAULT 0,detail TEXT NOT NULL DEFAULT '',PRIMARY KEY(page_id,kind));`);
  // Wave 2: the kind of a run's failure (limit failures do not count towards the auto-pause).
  if (!(d.prepare("PRAGMA table_info(workflow_runs)").all() as { name: string }[]).some((c) => c.name === "error_kind"))
    d.exec("ALTER TABLE workflow_runs ADD COLUMN error_kind TEXT");
  // "Approve" on the apps' push notifications (§11.8): the verifier of the
  // installation's confirmation key – SHA-256 of a secret that only Face ID
  // / Touch ID / the fingerprint opens on the phone (lib/mobile-devices.ts).
  if (!(d.prepare("PRAGMA table_info(mobile_devices)").all() as { name: string }[]).some((c) => c.name === "approval_key"))
    d.exec("ALTER TABLE mobile_devices ADD COLUMN approval_key TEXT");
  // Insertion order (schema 94): created with seq above; databases from
  // before seq existed on these tables get it like the others.
  for (const table of WORKFLOW_SEQ_TABLES) {
    if (!(d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "seq"))
      d.exec(`ALTER TABLE ${table} ADD COLUMN seq INTEGER; UPDATE ${table} SET seq=rowid;`);
    d.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_seq AFTER INSERT ON ${table} WHEN NEW.seq IS NULL BEGIN UPDATE ${table} SET seq=NEW.rowid WHERE rowid=NEW.rowid; END;`);
  }
}
// Schema 95: the wider CHECK of issue_connections.provider. SQLite changes
// a CHECK only by copying the table; dropping the old one would delete the
// mappings that reference it (ON DELETE CASCADE), so they are kept aside
// and put back.
export function migrateIssueProviders(d: DatabaseSync) {
  const table = d.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='issue_connections'").get() as { sql?: string } | undefined;
  if (!table?.sql || table.sql.includes("'forgejo'")) return;
  const columns = "id,workspace_id,provider,base_url,repo,token,hook_token,hook_secret,people,state,created_by,created_at";
  const maps = "page_id,connection_id,repo,config,state,created_by,created_at";
  d.exec("SAVEPOINT issue_providers");
  try {
    d.exec(`CREATE TABLE issue_connections_95(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,provider TEXT NOT NULL CHECK(provider IN ('github','gitlab','forgejo')),base_url TEXT NOT NULL DEFAULT '',repo TEXT NOT NULL DEFAULT '',token TEXT NOT NULL,hook_token TEXT NOT NULL UNIQUE,hook_secret TEXT NOT NULL,people TEXT NOT NULL DEFAULT '[]',state TEXT NOT NULL DEFAULT '{}',created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at INTEGER NOT NULL);
    INSERT INTO issue_connections_95(${columns}) SELECT ${columns} FROM issue_connections;
    CREATE TEMP TABLE issue_sync_maps_95 AS SELECT ${maps} FROM issue_sync_maps;
    DROP TABLE issue_connections;
    ALTER TABLE issue_connections_95 RENAME TO issue_connections;
    CREATE INDEX IF NOT EXISTS issue_connections_workspace ON issue_connections(workspace_id);
    INSERT OR IGNORE INTO issue_sync_maps(${maps}) SELECT ${maps} FROM temp.issue_sync_maps_95;
    DROP TABLE temp.issue_sync_maps_95;`);
  } catch (error) {
    d.exec("ROLLBACK TO issue_providers; RELEASE issue_providers");
    throw error;
  }
  d.exec("RELEASE issue_providers");
}
export function migrateStatusLogUser(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(row_status_log)").all() as { name: string }[]).some((c) => c.name === "user_id"))
    d.exec("ALTER TABLE row_status_log ADD COLUMN user_id TEXT");
  if (!(d.prepare("PRAGMA table_info(page_view_prefs)").all() as { name: string }[]).some((c) => c.name === "completed_mine"))
    d.exec("ALTER TABLE page_view_prefs ADD COLUMN completed_mine INTEGER");
}
export function migrateRecordPropertyPrefs(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(page_view_prefs)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("record_properties_phone")) d.exec("ALTER TABLE page_view_prefs ADD COLUMN record_properties_phone INTEGER");
  if (!columns.includes("record_properties_desktop")) d.exec("ALTER TABLE page_view_prefs ADD COLUMN record_properties_desktop INTEGER");
}
// page_view_prefs.related_collapsed: whether the person folds "Verwandte
// Seiten" below the properties of a database's records (NULL: never chosen,
// folded).
// users.page_open (#859, lib/page-open-pref.ts): NULL = the default
// ("full"), or 'center' / 'side'. Only the interface reads it.
export function migratePageOpenPref(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "page_open"))
    d.exec("ALTER TABLE users ADD COLUMN page_open TEXT");
}
// users.sidebar_tabs (#1082, lib/sidebar-tabs-pref.ts): NULL = the default
// (tabs), 0 = off, 1 = on. Only the interface reads it.
export function migrateSidebarTabsPref(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "sidebar_tabs"))
    d.exec("ALTER TABLE users ADD COLUMN sidebar_tabs INTEGER");
}
// users.sidebar_tab_layout (#1082, lib/sidebar-tabs.ts): the tabs' order
// and the hidden ones as "pages,chat,-calendar,…"; NULL = the default.
// Only the interface reads it.
export function migrateSidebarTabLayout(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "sidebar_tab_layout"))
    d.exec("ALTER TABLE users ADD COLUMN sidebar_tab_layout TEXT");
}
// page_reminders.paused_at (#1025, lib/page-reminders.ts): when the worker
// last found the reminder due while its task was done (NULL: not paused).
// A paused reminder is kept – un-ticking the task brings it back – and is
// looked at again in turns, oldest check first.
export function migratePageReminderPaused(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(page_reminders)").all() as { name: string }[]).some((c) => c.name === "paused_at"))
    d.exec("ALTER TABLE page_reminders ADD COLUMN paused_at INTEGER");
}
// Schema 198 – files(page_id) (#1055): workspaceBytes() (every upload's quota
// check), workspaceUsage() and deleting a page (its files cascade) read the
// files of some pages; without an index each read the whole table.
// Schema 199 – the cards of whiteboards (#1072, lib/whiteboard-backlinks.ts):
// whiteboard_cards per board and card element the page and record ('' for
// a page) it shows, looked up by (page_id,row_id); whiteboard_card_dirty the
// boards to read again, marked by the triggers whenever a board's state is
// written and cleared with the board. The data step whiteboard-cards-199
// (lib/data-steps.ts) marks every board once. An older version would leave
// the index behind the boards, hence the number.
export function migrateWhiteboardCards(d: DatabaseSync) {
  const mark = "INSERT INTO whiteboard_card_dirty(board_id) SELECT NEW.page_id WHERE NOT EXISTS(SELECT 1 FROM whiteboard_card_dirty WHERE board_id=NEW.page_id);";
  d.exec(`CREATE TABLE IF NOT EXISTS whiteboard_cards(board_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,item_id TEXT NOT NULL,page_id TEXT NOT NULL,row_id TEXT NOT NULL DEFAULT '',PRIMARY KEY(board_id,item_id));
    CREATE INDEX IF NOT EXISTS whiteboard_cards_target ON whiteboard_cards(page_id,row_id);
    CREATE TABLE IF NOT EXISTS whiteboard_card_dirty(board_id TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS whiteboard_cards_insert AFTER INSERT ON whiteboards BEGIN ${mark} END;
    CREATE TRIGGER IF NOT EXISTS whiteboard_cards_update AFTER UPDATE OF state ON whiteboards BEGIN ${mark} END;
    CREATE TRIGGER IF NOT EXISTS whiteboard_cards_delete AFTER DELETE ON whiteboards BEGIN DELETE FROM whiteboard_cards WHERE board_id=OLD.page_id; DELETE FROM whiteboard_card_dirty WHERE board_id=OLD.page_id; END;`);
}
// Schema 201 – the activity of records (#1091, lib/row-activity.ts): every
// write of a record's cells or database notes the cells before and after
// in row_activity_queue (one insert per write, the person from
// rows.updated_by / created_by, the time in ms); a new record only its
// creation. lib/row-activity.ts drains the queue before each commit, before
// reading and in the retention job into row_activity: one entry per changed
// property (bounded values, coalesced per person and property within two
// minutes), created / duplicated / moved / imported / restored. No foreign
// key to rows: a restored version brings records back under their ids with
// their activity; the trash keeps a deleted record's entries, the
// retention job removes those of records that are gone.
export function migrateRowActivity(d: DatabaseSync) {
  const note = (old: string, before: string, after: string, editor: string) =>
    `INSERT INTO row_activity_queue(row_id,page_id,old_page,old_cells,new_cells,editor,at) VALUES(NEW.id,NEW.page_id,${old},${before},${after},${editor},unixepoch()*1000);`;
  d.exec(`CREATE TABLE IF NOT EXISTS row_activity(id INTEGER PRIMARY KEY AUTOINCREMENT,row_id TEXT NOT NULL,kind TEXT NOT NULL,field_id TEXT NOT NULL DEFAULT '',old_value TEXT,new_value TEXT,user_id TEXT REFERENCES users(id) ON DELETE SET NULL,via TEXT,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS row_activity_row ON row_activity(row_id,at);
    CREATE INDEX IF NOT EXISTS row_activity_at ON row_activity(at);
    CREATE TABLE IF NOT EXISTS row_activity_queue(id INTEGER PRIMARY KEY AUTOINCREMENT,row_id TEXT NOT NULL,page_id TEXT NOT NULL,old_page TEXT,old_cells TEXT,new_cells TEXT,editor TEXT,via TEXT,at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS row_activity_insert AFTER INSERT ON rows BEGIN ${note("NULL", "NULL", "NULL", "NEW.created_by")} END;
    CREATE TRIGGER IF NOT EXISTS row_activity_update AFTER UPDATE OF cells,page_id ON rows WHEN OLD.cells!=NEW.cells OR OLD.page_id!=NEW.page_id BEGIN ${note("OLD.page_id", "OLD.cells", "NEW.cells", "NEW.updated_by")} END;`);
}
// Schema 202 – replies to requesters by e-mail (#1093, lib/requester-mail.ts):
// - inbound_addresses.replies (1: records it creates can be answered by
//   e-mail) and requester_field (the e-mail property that takes the
//   sender's address); senders may hold "*" (everyone).
// - comments.kind: NULL an internal note (every comment so far),
//   'external_reply' a reply sent to the requester, 'external_answer' a
//   requester's answer received by e-mail (author_id NULL); external_from
//   the answer's sender and mail_original the whole mail text (quoted
//   history included), both cleared with the requester's address.
// - mail_queue.reply_to, message_id, refs (In-Reply-To/References as JSON)
//   and attachments (file ids as JSON, read when sending).
// - requester_threads: per record the reply token of its Reply-To
//   (token_hash for the lookup) and since when it counts as solved
//   (retention); requester_mails: the Message-IDs sent and received per
//   record (the second match, rate limits); inbound_review: mail held back
//   for an owner's decision (purged after INBOUND_REVIEW_DAYS);
//   inbound_sender_hits: per-sender counts of "everyone" addresses, the
//   sender only as a hash, kept a day.
// An older version would ignore the kinds (a received answer has no
// author) and send replies without their threading, hence the number.
export function migrateRequesterMail(d: DatabaseSync) {
  const columns = (table: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  const add = (table: string, wanted: [string, string][]) => {
    const have = columns(table);
    for (const [name, type] of wanted) if (!have.includes(name)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  };
  add("inbound_addresses", [["replies", "INTEGER NOT NULL DEFAULT 0"], ["requester_field", "TEXT"]]);
  add("comments", [["kind", "TEXT"], ["external_from", "TEXT"], ["mail_original", "TEXT"]]);
  add("mail_queue", [["reply_to", "TEXT"], ["message_id", "TEXT"], ["refs", "TEXT"], ["attachments", "TEXT"]]);
  d.exec(`CREATE TABLE IF NOT EXISTS requester_threads(row_id TEXT PRIMARY KEY,page_id TEXT NOT NULL,address_id TEXT,token TEXT,token_hash TEXT UNIQUE,solved_at INTEGER,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS requester_threads_page ON requester_threads(page_id);
    CREATE TABLE IF NOT EXISTS requester_mails(row_id TEXT NOT NULL,message_id TEXT NOT NULL,comment_id TEXT,direction TEXT NOT NULL,user_id TEXT REFERENCES users(id) ON DELETE SET NULL,at INTEGER NOT NULL,PRIMARY KEY(row_id,message_id));
    CREATE INDEX IF NOT EXISTS requester_mails_message ON requester_mails(message_id);
    CREATE INDEX IF NOT EXISTS requester_mails_user ON requester_mails(user_id,at);
    CREATE TABLE IF NOT EXISTS inbound_review(id TEXT PRIMARY KEY,address_id TEXT NOT NULL REFERENCES inbound_addresses(id) ON DELETE CASCADE,row_id TEXT,reason TEXT NOT NULL,sender TEXT NOT NULL,subject TEXT NOT NULL DEFAULT '',message_id TEXT NOT NULL,payload TEXT NOT NULL,received_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS inbound_review_address ON inbound_review(address_id,received_at);
    CREATE INDEX IF NOT EXISTS inbound_review_received ON inbound_review(received_at);
    CREATE TABLE IF NOT EXISTS inbound_sender_hits(address_id TEXT NOT NULL,sender TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS inbound_sender_hits_sender ON inbound_sender_hits(address_id,sender,at);
    CREATE INDEX IF NOT EXISTS inbound_sender_hits_at ON inbound_sender_hits(at);`);
}
// Schema 203 – replies go only to known requester addresses (#1093,
// lib/requester-mail.ts):
// - requester_known: per record the addresses that mailed in (the mail that
//   made the record or an answer to it, source 'mail'), sent a form of the
//   database ('form') or already got a reply ('reply'), each only as a hash
//   of the database and the address; address_id the inbound address a mail
//   came to (a sender of one record counts for every record of that
//   address). Cleared with the requester address (retention).
// - inbound_addresses.replies_unknown (1: replies may also go to addresses
//   typed in by hand; owners decide).
// - requester_mails.recipients: the number of recipients of a reply sent
//   from now on; NULL for replies sent before, whose recipients count as
//   known (ongoing threads keep working).
// An older version would send replies to any address, hence the number.
export function migrateRequesterKnown(d: DatabaseSync) {
  const columns = (table: string) => (d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  if (!columns("inbound_addresses").includes("replies_unknown")) d.exec("ALTER TABLE inbound_addresses ADD COLUMN replies_unknown INTEGER NOT NULL DEFAULT 0");
  if (!columns("requester_mails").includes("recipients")) d.exec("ALTER TABLE requester_mails ADD COLUMN recipients INTEGER");
  d.exec(`CREATE TABLE IF NOT EXISTS requester_known(row_id TEXT NOT NULL,page_id TEXT NOT NULL,address_id TEXT,hash TEXT NOT NULL,source TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(row_id,hash,source));
    CREATE INDEX IF NOT EXISTS requester_known_address ON requester_known(address_id,hash);`);
}
// page_record_origins (#1098): a page made from a record ("In Seite
// umwandeln" with the properties kept as a list) remembers, per listed
// property, the database, the property's id and type, the text the list
// shows and the value it had. Moving the page back into a database takes
// the value where the list still shows that text, so the round trip
// restores the values exactly. Goes with the page.
// Schema 205 – branding (#1127, lib/branding.ts): one row per branding (the
// instance's "instance", one per workspace, one per host name of a domain
// profile) with its texts as JSON, and its pictures (logo, the icon and its
// sizes, the sign-in background) as blobs, removed with the branding (and
// a workspace's with the workspace).
export function migrateBranding(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS brandings(id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('instance','workspace','host')),workspace_id TEXT UNIQUE REFERENCES workspaces(id) ON DELETE CASCADE,host TEXT UNIQUE,settings TEXT NOT NULL DEFAULT '{}',updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS branding_assets(branding_id TEXT NOT NULL REFERENCES brandings(id) ON DELETE CASCADE,slot TEXT NOT NULL,mime TEXT NOT NULL,data BLOB NOT NULL,version TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(branding_id,slot));`);
}
// Schema 206 – PDF templates (#1206, lib/pdf-templates.ts): Typst templates
// of a workspace (database_id NULL) or of one database, with their name,
// their Typst source, their logo ('' none, 'workspace' the workspace's logo,
// or /api/files/<id> – shown only to whoever may read that file) and
// whether they are the database's default. Removed with the workspace or
// the database.
export function migratePdfTemplates(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS pdf_templates(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,database_id TEXT REFERENCES pages(id) ON DELETE CASCADE,name TEXT NOT NULL,source TEXT NOT NULL,logo TEXT NOT NULL DEFAULT '',is_default INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 1,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS pdf_templates_scope ON pdf_templates(workspace_id,database_id);`);
}
// mail_queue (#1208, lib/mail-failures.ts): failed_at, when the last attempt
// failed; acked_at and acked_by, when and by whom an administrator marked a
// given-up e-mail as resolved (acked_by NULL: resolved by itself, a later
// e-mail to the same address went out). Acknowledged ones no longer count
// as given up; they are removed 30 days after the acknowledgement.
export function migrateMailFailureAck(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(mail_queue)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("failed_at")) d.exec("ALTER TABLE mail_queue ADD COLUMN failed_at INTEGER");
  if (!columns.includes("acked_at")) d.exec("ALTER TABLE mail_queue ADD COLUMN acked_at INTEGER");
  if (!columns.includes("acked_by")) d.exec("ALTER TABLE mail_queue ADD COLUMN acked_by TEXT");
}
// The text of a database's cells for its search (#1170, lib/cell-search.ts):
// one entry per record, `text` the texts of its cells lower case (as the
// view's search compares them) joined by U+0001, `fields` the properties
// they belong to (a JSON array, in the same order; a cell of no property
// under its own key). FTS5 with the trigram tokenizer, case-sensitive (the
// text and the query are already lower case): a phrase of three characters
// or more matches exactly where the text contains it, and never across two
// cells. A database's entry with an empty row_id holds how far its entries
// are (the change counter of row_seq, the properties they were written
// with), so the state goes wherever the entries go – a restore or a copy
// that leaves the derived index out leaves it out too. The index on the
// content table (c0 = page_id, c1 = row_id) finds a record's entry, and a
// database's for queries shorter than three characters. Postgres: a plain
// table (lib/db-driver/pg-schema.ts, lib/search-store.ts).
export function migrateCellSearch(d: DatabaseSync) {
  d.exec("CREATE VIRTUAL TABLE IF NOT EXISTS cell_search USING fts5(page_id UNINDEXED,row_id UNINDEXED,fields UNINDEXED,text,tokenize='trigram case_sensitive 1')");
  // Optional, as search_index_key: a connection that forbids changes to
  // shadow tables falls back to a scan.
  try {
    d.exec("CREATE INDEX IF NOT EXISTS cell_search_key ON cell_search_content(c0,c1)");
  } catch {}
}
export function migratePageRecordOrigins(d: DatabaseSync) {
  d.exec("CREATE TABLE IF NOT EXISTS page_record_origins(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,database_id TEXT NOT NULL,fields TEXT NOT NULL,at INTEGER NOT NULL)");
}
// file_credits (#1128): an Openverse work's title, its licence's name
// ("CC BY 2.0") and the licence's deed – what its licence asks to show.
// Empty for Pexels and Pixabay.
export function migrateFileCreditLicense(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(file_credits)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("title")) d.exec("ALTER TABLE file_credits ADD COLUMN title TEXT NOT NULL DEFAULT ''");
  if (!columns.includes("license")) d.exec("ALTER TABLE file_credits ADD COLUMN license TEXT NOT NULL DEFAULT ''");
  if (!columns.includes("license_url")) d.exec("ALTER TABLE file_credits ADD COLUMN license_url TEXT NOT NULL DEFAULT ''");
}
// files.former_names (#1143): the names a file had before it was renamed,
// as a JSON list (oldest first); NULL for a file never renamed.
export function migrateFileFormerNames(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(files)").all() as { name: string }[]).some((c) => c.name === "former_names"))
    d.exec("ALTER TABLE files ADD COLUMN former_names TEXT");
}
// Schema 218 – files.in_folder (#1658): 1 for a file that lies in the folder
// page it belongs to (files.page_id) – what the folder lists; 0 for every
// other file, also the cover of a folder or an attachment of a comment on
// it. Every sort order of a folder's list has its index, so a folder with
// thousands of files is read a window at a time.
export function migrateFolders(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(files)").all() as { name: string }[]).some((c) => c.name === "in_folder"))
    d.exec("ALTER TABLE files ADD COLUMN in_folder INTEGER NOT NULL DEFAULT 0");
  d.exec(`CREATE INDEX IF NOT EXISTS files_folder_name ON files(page_id,lower(name),id) WHERE in_folder=1 AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS files_folder_date ON files(page_id,created_at,id) WHERE in_folder=1 AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS files_folder_size ON files(page_id,size,id) WHERE in_folder=1 AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS files_folder_kind ON files(page_id,mime,lower(name),id) WHERE in_folder=1 AND deleted_at IS NULL;`);
}
// Schema 219 – versions of a file (#1659, lib/file-versions.ts).
// files.content_key: the name of the current content in the uploads folder
// and the bucket; NULL – every file never replaced – is the file's own id.
// files.version counts the contents (1 is the first), files.content_at says
// when the current one replaced another (ms; NULL: never), and
// files.version_session names the editing session that wrote it (saves of
// one session can become one version). files.created_by, created_at, size,
// mime, sha256 and the placeholder describe the current content.
// file_versions keeps the earlier contents with the same facts, since when
// they are replaced and the attribution of a picture from the image library;
// file_version_ink the annotations (every saved state, as file_ink_versions)
// a PDF had in that version. Triggers queue the bytes of a version or a
// replaced file that is deleted, whatever deletes it.
export function migrateFileVersions(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(files)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("content_key")) d.exec("ALTER TABLE files ADD COLUMN content_key TEXT");
  if (!columns.includes("version")) d.exec("ALTER TABLE files ADD COLUMN version INTEGER NOT NULL DEFAULT 1");
  if (!columns.includes("content_at")) d.exec("ALTER TABLE files ADD COLUMN content_at INTEGER");
  if (!columns.includes("version_session")) d.exec("ALTER TABLE files ADD COLUMN version_session TEXT");
  d.exec(`CREATE UNIQUE INDEX IF NOT EXISTS files_content_key ON files(content_key) WHERE content_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS files_content_at ON files(content_at) WHERE content_at IS NOT NULL;
    CREATE TABLE IF NOT EXISTS file_versions(id TEXT PRIMARY KEY,file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,version INTEGER NOT NULL,content_key TEXT NOT NULL UNIQUE,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL DEFAULT 0,sha256 TEXT,width INTEGER,height INTEGER,thumbhash TEXT,credit TEXT,created_by TEXT,created_at TEXT NOT NULL,replaced_at INTEGER NOT NULL,UNIQUE(file_id,version));
    CREATE INDEX IF NOT EXISTS file_versions_replaced ON file_versions(replaced_at);
    CREATE INDEX IF NOT EXISTS file_versions_created_by ON file_versions(created_by);
    CREATE TABLE IF NOT EXISTS file_version_ink(version_id TEXT NOT NULL REFERENCES file_versions(id) ON DELETE CASCADE,version INTEGER NOT NULL,data TEXT NOT NULL,text TEXT NOT NULL DEFAULT '',recognized TEXT NOT NULL DEFAULT '{}',created_by TEXT,created_at INTEGER NOT NULL,PRIMARY KEY(version_id,version));
    CREATE TRIGGER IF NOT EXISTS file_version_content_delete AFTER DELETE ON file_versions BEGIN INSERT INTO pending_file_deletions SELECT OLD.content_key WHERE NOT EXISTS(SELECT 1 FROM pending_file_deletions WHERE id=OLD.content_key); END;
    CREATE TRIGGER IF NOT EXISTS file_content_delete AFTER DELETE ON files WHEN OLD.content_key IS NOT NULL BEGIN INSERT INTO pending_file_deletions SELECT OLD.content_key WHERE NOT EXISTS(SELECT 1 FROM pending_file_deletions WHERE id=OLD.content_key); END;
    CREATE TRIGGER IF NOT EXISTS offline_file_content AFTER UPDATE OF content_key ON files WHEN NEW.page_id IS NOT NULL BEGIN DELETE FROM offline_changes WHERE page_id=NEW.page_id AND row_id=''; INSERT INTO offline_changes VALUES(NEW.page_id,'',CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)); END;`);
}
// Schema 220 – files.source_sha256 (#1660): the SHA-256 of a file as it was
// sent, where the server changed it (a photo loses its location,
// lib/upload-safety.ts); NULL: stored as sent, then sha256 says it. The same
// folder uploaded again is recognised by it and not sent twice.
export function migrateSourceHash(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(files)").all() as { name: string }[]).some((c) => c.name === "source_sha256"))
    d.exec("ALTER TABLE files ADD COLUMN source_sha256 TEXT");
}
// Schema 221 – "Collect files" (#1661).
// collect_links: a link people without an account send files through into
//   the folder page_id. token: its address, as share_links keeps theirs.
//   created_by: whose right and storage it uses; without that person it is
//   closed. options: its limits and questions (lib/collect-config.ts). files
//   and bytes count what has arrived, also what was moved or deleted since.
// collect_visits: one visit of the upload page. key_hash is the SHA-256 of
//   the visit's key, which only that page knows. email goes 90 days after
//   the last file. folder_id: the visit's own subfolder. told: how many of
//   its files the owner has heard of. It outlives its link while a file of
//   it is there.
// collect_files: a file on its way (file_id NULL: size is held for it,
//   upload_id names its parts in lib/chunked-upload.ts) or one that arrived,
//   with the name it was sent under.
export function migrateCollectLinks(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS collect_links(id TEXT PRIMARY KEY,token TEXT NOT NULL UNIQUE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,created_by TEXT,title TEXT NOT NULL,intro TEXT NOT NULL DEFAULT '',enabled INTEGER NOT NULL DEFAULT 1,password_hash TEXT,expires_at INTEGER,options TEXT NOT NULL DEFAULT '{}',files INTEGER NOT NULL DEFAULT 0,bytes INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS collect_links_page ON collect_links(page_id);
    CREATE INDEX IF NOT EXISTS collect_links_creator ON collect_links(created_by);
    CREATE TABLE IF NOT EXISTS collect_visits(id TEXT PRIMARY KEY,link_id TEXT REFERENCES collect_links(id) ON DELETE SET NULL,key_hash TEXT NOT NULL,name TEXT NOT NULL DEFAULT '',email TEXT NOT NULL DEFAULT '',folder_id TEXT REFERENCES pages(id) ON DELETE SET NULL,files INTEGER NOT NULL DEFAULT 0,bytes INTEGER NOT NULL DEFAULT 0,told INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,last_at INTEGER NOT NULL,done_at INTEGER);
    CREATE INDEX IF NOT EXISTS collect_visits_link ON collect_visits(link_id);
    CREATE INDEX IF NOT EXISTS collect_visits_folder ON collect_visits(folder_id) WHERE folder_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS collect_visits_last ON collect_visits(last_at);
    CREATE TABLE IF NOT EXISTS collect_files(id TEXT PRIMARY KEY,visit_id TEXT NOT NULL REFERENCES collect_visits(id) ON DELETE CASCADE,file_id TEXT UNIQUE REFERENCES files(id) ON DELETE CASCADE,upload_id TEXT,name TEXT NOT NULL,size INTEGER NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS collect_files_visit ON collect_files(visit_id);`);
}
// scim_user_aliases: the SCIM id of an account that was merged into another
// one with a SCIM id of its own. Only GET /Users/{id} follows it.
export function migrateScimAliases(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS scim_user_aliases(scim_id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS scim_user_aliases_user ON scim_user_aliases(user_id);`);
}
// Flowplan's own office editors (lib/office-live.ts).
// office_rooms: one editing session of a file. last_seq, saved_seq, state_seq:
//   the last update, and up to which one the file and the state hold them.
//   session: the saves become one version (files.version_session).
// office_updates: what the editors sent, in order. data NULL: part of the
//   state by now. user_id: whose storage it counts for.
export function migrateOfficeLive(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS office_rooms(file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,generation TEXT NOT NULL,session TEXT NOT NULL,version INTEGER NOT NULL,last_seq INTEGER NOT NULL DEFAULT 0,saved_seq INTEGER NOT NULL DEFAULT 0,state_seq INTEGER,state BLOB,state_size INTEGER NOT NULL DEFAULT 0,state_by TEXT,active_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS office_rooms_active ON office_rooms(active_at);
    CREATE INDEX IF NOT EXISTS office_rooms_state_by ON office_rooms(state_by);
    CREATE TABLE IF NOT EXISTS office_updates(file_id TEXT NOT NULL REFERENCES office_rooms(file_id) ON DELETE CASCADE,generation TEXT NOT NULL,seq INTEGER NOT NULL,op TEXT NOT NULL,client TEXT NOT NULL,user_id TEXT,size INTEGER NOT NULL DEFAULT 0,data BLOB,at INTEGER NOT NULL,PRIMARY KEY(file_id,seq));
    CREATE UNIQUE INDEX IF NOT EXISTS office_updates_op ON office_updates(file_id,op);
    CREATE INDEX IF NOT EXISTS office_updates_user ON office_updates(user_id);`);
}
// Schema 222 – editing office files over WOPI (#1664).
// office_tokens: what an office server shows with every request
//   (lib/office-sessions.ts). id is the SHA-256 of the token, which only the
//   browser and the office server know; it opens one file for one person,
//   as long as the web session it came from (session_hash, sessions.token)
//   lasts. may_edit: opened for editing, never more than the person's right
//   at the moment of a request. origin: the address the page was opened on.
// office_locks: the WOPI lock of a file (lib/office-locks.ts), 30 minutes
//   from the last request that keeps it. session: the saves under it become
//   one version (files.version_session). version: the file's version the
//   office server works on.
export function migrateOfficeEditing(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS office_tokens(id TEXT PRIMARY KEY,file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,user_id TEXT NOT NULL,session_hash TEXT NOT NULL,may_edit INTEGER NOT NULL DEFAULT 0,origin TEXT NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS office_tokens_file ON office_tokens(file_id);
    CREATE INDEX IF NOT EXISTS office_tokens_user ON office_tokens(user_id);
    CREATE INDEX IF NOT EXISTS office_tokens_expires ON office_tokens(expires_at);
    CREATE TABLE IF NOT EXISTS office_locks(file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,lock_id TEXT NOT NULL,session TEXT NOT NULL,version INTEGER NOT NULL,expires_at INTEGER NOT NULL);`);
}
// Schema 223 – folders over WebDAV (#1663).
// webdav_passwords: a person's app passwords (lib/webdav-passwords.ts); only
//   the hash is kept. spaces: the ids of the chosen spaces as JSON, NULL: all.
// webdav_locks: the locks clients hold (lib/webdav-locks.ts), an hour at
//   most. resource: "f:<file>", "p:<folder>" or "s:<path>" (webdav_scratch).
// webdav_scratch: what operating systems and programs put beside the files
//   for themselves (._x, .DS_Store, ~$x; lib/webdav-scratch.ts): readable for
//   the person who sent it, never part of a folder, gone after a day. data
//   NULL: a folder of that kind.
// webdav_aside: a file a program moved aside to save a new one under its
//   name (lib/webdav-aside.ts), for a few minutes. version NULL: nothing new
//   has come yet, else the version that was moved aside.
export function migrateWebdav(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS webdav_passwords(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,scope TEXT NOT NULL CHECK(scope IN ('read','write')),spaces TEXT,created_at INTEGER NOT NULL,expires_at INTEGER,last_used_at INTEGER);
    CREATE INDEX IF NOT EXISTS webdav_passwords_user ON webdav_passwords(user_id);
    CREATE TABLE IF NOT EXISTS webdav_locks(token TEXT PRIMARY KEY,password_id TEXT NOT NULL REFERENCES webdav_passwords(id) ON DELETE CASCADE,resource TEXT NOT NULL,shared INTEGER NOT NULL DEFAULT 0,deep INTEGER NOT NULL DEFAULT 0,owner TEXT NOT NULL DEFAULT '',href TEXT NOT NULL,expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS webdav_locks_resource ON webdav_locks(resource);
    CREATE INDEX IF NOT EXISTS webdav_locks_password ON webdav_locks(password_id);
    CREATE INDEX IF NOT EXISTS webdav_locks_expires ON webdav_locks(expires_at);
    CREATE TABLE IF NOT EXISTS webdav_scratch(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,path TEXT NOT NULL,size INTEGER NOT NULL DEFAULT 0,data BLOB,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,path));
    CREATE INDEX IF NOT EXISTS webdav_scratch_updated ON webdav_scratch(updated_at);
    CREATE TABLE IF NOT EXISTS webdav_aside(file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,version INTEGER,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS webdav_aside_user ON webdav_aside(user_id);`);
}
// Schema 224 – folders in end-to-end encrypted spaces (#1662).
// files.cipher: a file's name, type, size and pixels, encrypted in the
//   browser (lib/e2ee.ts encryptFileMeta); files.name stays "encrypted.bin".
//   Set for the files of folders there, NULL for every other file.
// file_versions.cipher: the same of an earlier version.
// e2ee_file_thumbs: the small picture the device drew of a file, encrypted.
export function migrateEncryptedFolders(d: DatabaseSync) {
  for (const table of ["files", "file_versions"])
    if (!(d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "cipher")) d.exec(`ALTER TABLE ${table} ADD COLUMN cipher TEXT`);
  d.exec("CREATE TABLE IF NOT EXISTS e2ee_file_thumbs(file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,data BLOB NOT NULL)");
  const kind = d.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='e2ee_page_kind'").get() as { sql: string } | undefined;
  if (!kind?.sql.includes("'folder'"))
    d.exec(`DROP TRIGGER IF EXISTS e2ee_page_kind;
      CREATE TRIGGER e2ee_page_kind BEFORE INSERT ON pages WHEN NEW.kind NOT IN ('document','folder') AND EXISTS(SELECT 1 FROM spaces s WHERE s.id=NEW.space_id AND s.encrypted=1) BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;`);
  // An entry of a folder there has its encrypted facts and no name.
  const bare = "NEW.in_folder=1 AND (NEW.cipher IS NULL OR NEW.name!='encrypted.bin') AND EXISTS(SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=NEW.page_id AND s.encrypted=1)";
  d.exec(`CREATE TRIGGER IF NOT EXISTS e2ee_files_insert BEFORE INSERT ON files WHEN ${bare} BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;
    CREATE TRIGGER IF NOT EXISTS e2ee_files_update BEFORE UPDATE OF page_id,name,in_folder,cipher ON files WHEN ${bare} BEGIN SELECT RAISE(ABORT,'e2ee: plaintext refused'); END;`);
}
export function migrateSpaceGitSubspaces(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(space_git_exports)").all() as { name: string }[]).some((c) => c.name === "subspaces"))
    d.exec("ALTER TABLE space_git_exports ADD COLUMN subspaces INTEGER NOT NULL DEFAULT 0");
}
export function migrateMcpUploadLinks(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS mcp_upload_links(link_hash TEXT PRIMARY KEY,token_id TEXT NOT NULL REFERENCES api_tokens(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,name TEXT NOT NULL,alt TEXT,expires_at INTEGER NOT NULL,claimed INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS mcp_upload_links_token ON mcp_upload_links(token_id);
    CREATE INDEX IF NOT EXISTS mcp_upload_links_user ON mcp_upload_links(user_id);
    CREATE INDEX IF NOT EXISTS mcp_upload_links_page ON mcp_upload_links(page_id);
    CREATE INDEX IF NOT EXISTS mcp_upload_links_expires ON mcp_upload_links(expires_at);`);
}
// Schema 226 – connected apps (#1862, lib/oauth.ts, lib/oauth-clients.ts).
// Secrets are stored as SHA-256 hashes only.
// oauth_connections: what a row of api_tokens is when an app made it (its
//   token_hash is then "app:<id>", which no token has): the app, the host it
//   sends people to, the address its tokens are for, and the generation of
//   its current refresh token with when it last changed.
// oauth_tokens: the connection's access and refresh tokens.
// oauth_codes: the answer to a consent, once and for two minutes; kept a day
//   longer, so that a second use is recognised.
// oauth_clients: apps that registered themselves (RFC 7591). Apps that name
//   themselves by a metadata document are not stored.
export function migrateConnectedApps(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS oauth_clients(id TEXT PRIMARY KEY,name TEXT NOT NULL,redirect_uris TEXT NOT NULL,created_at INTEGER NOT NULL,last_used_at INTEGER);
    CREATE TABLE IF NOT EXISTS oauth_connections(token_id TEXT PRIMARY KEY REFERENCES api_tokens(id) ON DELETE CASCADE,client_id TEXT NOT NULL,host TEXT NOT NULL,resource TEXT NOT NULL,generation INTEGER NOT NULL DEFAULT 1,rotated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS oauth_connections_client ON oauth_connections(client_id);
    CREATE TABLE IF NOT EXISTS oauth_tokens(token_hash TEXT PRIMARY KEY,connection_id TEXT NOT NULL REFERENCES oauth_connections(token_id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('access','refresh')),generation INTEGER NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS oauth_tokens_connection ON oauth_tokens(connection_id);
    CREATE TABLE IF NOT EXISTS oauth_codes(code_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL,name TEXT NOT NULL,redirect_uri TEXT NOT NULL,challenge TEXT NOT NULL,scope TEXT NOT NULL CHECK(scope IN ('read','write')),resource TEXT NOT NULL,expires_at INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0,connection_id TEXT);
    CREATE INDEX IF NOT EXISTS oauth_codes_user ON oauth_codes(user_id);
    CREATE INDEX IF NOT EXISTS oauth_codes_expires ON oauth_codes(expires_at);`);
}
export function migrateFilesPageIndex(d: DatabaseSync) {
  d.exec("CREATE INDEX IF NOT EXISTS files_page ON files(page_id)");
}
// Schema 198 – users.postpone_options (#1031, lib/postpone-options.ts): the
// options of "Verschieben nach …" in My tasks, each on or off with its
// time, as JSON; NULL = the defaults. An older version would offer its own
// fixed choices, hence the number.
export function migratePostponeOptions(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "postpone_options"))
    d.exec("ALTER TABLE users ADD COLUMN postpone_options TEXT");
}
// Schema 189 – users.clock (#986, lib/clock-pref.ts): times of day in 24 hours
// ('24') or 12 hours ('12'); NULL = automatic (the device's setting where
// an app reports it, else the language's). An older version would ignore
// it, hence the number.
export function migrateClockPref(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "clock"))
    d.exec("ALTER TABLE users ADD COLUMN clock TEXT");
}
// Schema 211 – users.device_hours24 (#1276, lib/user-clock.ts): the clock
// the person's devices last reported (PUT /api/me/device-clock; 1: 24
// hours, 0: 12 hours, NULL: none yet) and when (device_clock_at, ms).
// Texts without a request (push, e-mail, messengers) use it on
// "automatic". An older version would ignore it, hence the number.
export function migrateDeviceClock(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("device_hours24")) d.exec("ALTER TABLE users ADD COLUMN device_hours24 INTEGER");
  if (!columns.includes("device_clock_at")) d.exec("ALTER TABLE users ADD COLUMN device_clock_at INTEGER");
}
// Schema 186 – page_view_prefs.feed_folds (#981, lib/feed-folds.ts): the
// person's folded records in the database's feed views, a JSON object per
// view ({ all, rows }); NULL = none folded.
export function migrateFeedFolds(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(page_view_prefs)").all() as { name: string }[]).some((c) => c.name === "feed_folds"))
    d.exec("ALTER TABLE page_view_prefs ADD COLUMN feed_folds TEXT");
}
// Schema 187 – users.workspace_order (#991, lib/user-workspace-order.ts):
// the person's own order of their workspaces in the workspace menu, a JSON
// array of workspace ids; NULL = never arranged (oldest first). Workspaces
// not in it follow in the order they were created.
export function migrateWorkspaceOrder(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "workspace_order"))
    d.exec("ALTER TABLE users ADD COLUMN workspace_order TEXT");
}
// Schema 188 – voice rooms and video clips (calls package).
// chat_channels.voice – 1: a "Sprachraum" (lib/chat-rules.ts): its call is
//   always open, one click joins, no announcement and no ringing; the
//   text chat stays.
// video_clips – a recorded clip (lib/clips.ts): the file it is (a page's
//   or a conversation's, with that file's rights and quota), its length
//   in seconds, what was recorded (camera, screen, both) and its
//   transcript's state: 'pending' (waiting for the local Whisper),
//   'done' (the text in file_texts, status 'transcript'), 'none' (no
//   transcript: no local service, an encrypted space, the AI off),
//   'failed'.
// An older version would not know the table, hence the number.
export function migrateVoiceRoomsAndClips(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(chat_channels)").all() as { name: string }[]).some((c) => c.name === "voice"))
    d.exec("ALTER TABLE chat_channels ADD COLUMN voice INTEGER NOT NULL DEFAULT 0");
  d.exec(`CREATE TABLE IF NOT EXISTS video_clips(file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,seconds INTEGER NOT NULL,source TEXT NOT NULL,transcript TEXT NOT NULL,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,tried_at INTEGER);
    CREATE INDEX IF NOT EXISTS video_clips_pending ON video_clips(transcript) WHERE transcript='pending';`);
}
// Schema 195 – a version of a database (the whole database as JSON, about
// 50 MB at 70,000 records, kept daily for 180 days) is stored
// gzip-compressed (lib/version-payload.ts): snapshots.html_gzip holds the
// compressed JSON and html stays NULL; snapshots.html_bytes its size before
// compression (what an archive makes room for). NULL in both: the plain
// html as before. An older version would find a database version without
// content, hence the number.
export function migrateVersionCompression(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(snapshots)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("html_gzip")) d.exec("ALTER TABLE snapshots ADD COLUMN html_gzip BLOB");
  if (!columns.includes("html_bytes")) d.exec("ALTER TABLE snapshots ADD COLUMN html_bytes INTEGER");
}
// Schema 196 – the change log of a database's records (lib/row-delta.ts):
// an open tab fetches only the records changed, added or removed since its
// last answer instead of all of them.
// row_seq – per database a counter, raised by every write to one of its
//   records, and `reset`: the counter at a change a delta cannot describe
//   (the creator of a private record changed) – older cursors load all.
// row_changes – per database and record (also one deleted, moved to another
//   database or to the trash) the counter of its last change; `open_seq` the
//   last counter at which it was not private (seen by everyone who reads the
//   database), `creator` its creator then. A delta names a record that is
//   gone or hidden only to whoever may have seen it (lib/row-delta.ts).
// Written by triggers on rows and row_grants, whatever writes them. A
// record deleted with its database (the cascade) leaves nothing; the
// entries of a deleted database go with it. An older version would leave
// the log behind its writes, hence the number.
export function migrateRowChanges(d: DatabaseSync) {
  const bump = (page: string) => `INSERT INTO row_seq(page_id,seq) VALUES(${page},1) ON CONFLICT(page_id) DO UPDATE SET seq=row_seq.seq+1;`;
  const note = (page: string, row: string, open: string, creator: string) =>
    `INSERT INTO row_changes(page_id,row_id,seq,open_seq,creator) SELECT s.page_id,${row},s.seq,CASE WHEN ${open} THEN s.seq ELSE 0 END,${creator} FROM row_seq s WHERE s.page_id=${page}
       ON CONFLICT(page_id,row_id) DO UPDATE SET seq=excluded.seq,open_seq=CASE WHEN excluded.open_seq>row_changes.open_seq THEN excluded.open_seq ELSE row_changes.open_seq END,creator=excluded.creator;`;
  const open = (r: string) => `COALESCE(${r}.access,'inherit')<>'private'`;
  // A grant of a record changed: the record (its `grants`) for the delta.
  const grant = (r: string) =>
    `INSERT INTO row_seq(page_id,seq) SELECT page_id,1 FROM rows WHERE id=${r}.row_id ON CONFLICT(page_id) DO UPDATE SET seq=row_seq.seq+1;
     INSERT INTO row_changes(page_id,row_id,seq,open_seq,creator) SELECT r.page_id,r.id,s.seq,CASE WHEN ${open("r")} THEN s.seq ELSE 0 END,r.created_by FROM rows r JOIN row_seq s ON s.page_id=r.page_id WHERE r.id=${r}.row_id
       ON CONFLICT(page_id,row_id) DO UPDATE SET seq=excluded.seq,open_seq=CASE WHEN excluded.open_seq>row_changes.open_seq THEN excluded.open_seq ELSE row_changes.open_seq END,creator=excluded.creator;`;
  d.exec(`CREATE TABLE IF NOT EXISTS row_seq(page_id TEXT PRIMARY KEY,seq INTEGER NOT NULL DEFAULT 0,reset INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS row_changes(page_id TEXT NOT NULL,row_id TEXT NOT NULL,seq INTEGER NOT NULL,open_seq INTEGER NOT NULL DEFAULT 0,creator TEXT,PRIMARY KEY(page_id,row_id));
    CREATE INDEX IF NOT EXISTS row_changes_seq ON row_changes(page_id,seq);
    CREATE TRIGGER IF NOT EXISTS row_changes_insert AFTER INSERT ON rows BEGIN ${bump("NEW.page_id")} ${note("NEW.page_id", "NEW.id", open("NEW"), "NEW.created_by")} END;
    CREATE TRIGGER IF NOT EXISTS row_changes_update AFTER UPDATE ON rows BEGIN ${bump("NEW.page_id")} ${note("NEW.page_id", "NEW.id", `${open("NEW")} OR ${open("OLD")}`, "NEW.created_by")} END;
    CREATE TRIGGER IF NOT EXISTS row_changes_move AFTER UPDATE OF page_id ON rows WHEN NEW.page_id IS NOT OLD.page_id BEGIN ${bump("OLD.page_id")} ${note("OLD.page_id", "OLD.id", open("OLD"), "OLD.created_by")} END;
    CREATE TRIGGER IF NOT EXISTS row_changes_creator AFTER UPDATE OF created_by ON rows WHEN NEW.created_by IS NOT OLD.created_by AND COALESCE(OLD.access,'inherit')='private' BEGIN ${bump("NEW.page_id")} UPDATE row_seq SET reset=seq WHERE page_id=NEW.page_id; END;
    CREATE TRIGGER IF NOT EXISTS row_changes_delete AFTER DELETE ON rows WHEN EXISTS(SELECT 1 FROM pages WHERE id=OLD.page_id) BEGIN ${bump("OLD.page_id")} ${note("OLD.page_id", "OLD.id", open("OLD"), "OLD.created_by")} END;
    CREATE TRIGGER IF NOT EXISTS row_changes_grant_insert AFTER INSERT ON row_grants BEGIN ${grant("NEW")} END;
    CREATE TRIGGER IF NOT EXISTS row_changes_grant_delete AFTER DELETE ON row_grants BEGIN ${grant("OLD")} END;
    CREATE TRIGGER IF NOT EXISTS row_changes_page_delete AFTER DELETE ON pages BEGIN DELETE FROM row_changes WHERE page_id=OLD.id; DELETE FROM row_seq WHERE page_id=OLD.id; END;`);
}
// Schema 194 – rows_page_position: a database's records in their order
// (`WHERE page_id=? ORDER BY position`, every opening of a database) and the
// end of that order (rows.import: `MAX(position)`) come from the index
// instead of sorting every record – a database of 70,000 records sorted
// them on each opening. With `id` as its last column: as (page_id,position)
// alone it won over the partial index rows_restricted for the restricted
// records of a database while the tables had no statistics yet
// (tests/db-indexes-383.test.ts).
export function migrateRowOrder(d: DatabaseSync) {
  d.exec("CREATE INDEX IF NOT EXISTS rows_page_position ON rows(page_id,position,id)");
}
// users.subpage_list and users.page_comments (#1283, #1282,
// lib/page-layout-prefs.ts): the person's sub-page list and where the page's
// comments go (NULL: never chosen, the default).
export function migratePageLayoutPrefs(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("subpage_list")) d.exec("ALTER TABLE users ADD COLUMN subpage_list TEXT");
  if (!columns.includes("page_comments")) d.exec("ALTER TABLE users ADD COLUMN page_comments TEXT");
}
// users.discovery_folds (#1201, lib/discovery-folds.ts): which of
// "Verwandte Seiten" and "Verlinkt von" the person keeps folded below pages
// ({ related, backlinks } as JSON; NULL: never chosen, both open).
export function migrateDiscoveryFolds(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "discovery_folds"))
    d.exec("ALTER TABLE users ADD COLUMN discovery_folds TEXT");
}
// Schema 193 – the panels below pages and records (#1015,
// lib/discovery-panels.ts): users.discovery_panels, the person's own choice
// ({ related, backlinks, mentions } as JSON; NULL: none – the workspace's
// default applies), and workspaces.discovery_panels, that default set by the
// workspace's owners (NULL: all on). An older version would show panels a
// person switched off, hence the number.
export function migrateDiscoveryPanels(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "discovery_panels"))
    d.exec("ALTER TABLE users ADD COLUMN discovery_panels TEXT");
  if (!(d.prepare("PRAGMA table_info(workspaces)").all() as { name: string }[]).some((c) => c.name === "discovery_panels"))
    d.exec("ALTER TABLE workspaces ADD COLUMN discovery_panels TEXT");
}
// Schema 192 – statistics of chat and calls (Administration → Überwachung →
// Chat & Anrufe, lib/comms-stats.ts). Counts only – no person, call,
// conversation, workspace or content:
// metrics_comms_day – one row per local day, kept COMMS_KEEP_DAYS (365):
//   calls that ended, their seconds, the sum of each call's largest size
//   (people and guests), calls through the media server, with captions,
//   with an ICE report and over a TURN relay, the most calls and people at
//   once (sampled), recordings and their bytes, transcription seconds,
//   chat messages and conversations with a message that day, and the last
//   time a browser reported a relayed connection.
// metrics_calls_open – per running call what its statistics need until it
//   ends (its largest size, media server, captions, relay); removed when
//   the call is counted.
// chat_messages_created – the messages of the last hour, counted live.
export function migrateCommsStats(d: DatabaseSync) {
  d.exec(`CREATE TABLE IF NOT EXISTS metrics_comms_day(day TEXT PRIMARY KEY,calls INTEGER NOT NULL DEFAULT 0,call_seconds INTEGER NOT NULL DEFAULT 0,call_people INTEGER NOT NULL DEFAULT 0,call_guests INTEGER NOT NULL DEFAULT 0,calls_media_server INTEGER NOT NULL DEFAULT 0,calls_captions INTEGER NOT NULL DEFAULT 0,calls_ice INTEGER NOT NULL DEFAULT 0,calls_relay INTEGER NOT NULL DEFAULT 0,peak_calls INTEGER NOT NULL DEFAULT 0,peak_people INTEGER NOT NULL DEFAULT 0,recordings INTEGER NOT NULL DEFAULT 0,recording_bytes INTEGER NOT NULL DEFAULT 0,transcribed_seconds INTEGER NOT NULL DEFAULT 0,chat_messages INTEGER NOT NULL DEFAULT 0,active_channels INTEGER NOT NULL DEFAULT 0,last_relay_at INTEGER);
    CREATE TABLE IF NOT EXISTS metrics_calls_open(call_id TEXT PRIMARY KEY,started_at INTEGER NOT NULL,seen_at INTEGER NOT NULL,peak_people INTEGER NOT NULL DEFAULT 0,peak_guests INTEGER NOT NULL DEFAULT 0,media_server INTEGER,captions INTEGER NOT NULL DEFAULT 0,ice INTEGER NOT NULL DEFAULT 0,relay INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS chat_messages_created ON chat_messages(created_at);`);
}
// calls.spotlight: the tile a moderator put large for everyone – a
// person's id or "screen:<peer>" (NULL: none).
export function migrateCallSpotlight(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(calls)").all() as { name: string }[]).some((c) => c.name === "spotlight"))
    d.exec("ALTER TABLE calls ADD COLUMN spotlight TEXT");
}
// Schema 191 – calls.media_route: how a call's media travels, decided when
// it starts by the starter's limit `mediaServer` (lib/calls/route.ts):
// "livekit", "mesh" or "plan" (peer to peer although the instance has a
// media server). NULL: a call started before – it follows the instance's
// setup. An older version would start every call over the media server
// again, hence the number.
export function migrateCallMediaRoute(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(calls)").all() as { name: string }[]).some((c) => c.name === "media_route"))
    d.exec("ALTER TABLE calls ADD COLUMN media_route TEXT");
}
// Schema 190 – in-call features with server state (calls package):
// calls.co_moderators – the people a moderator made co-moderators of this
//   call (a JSON array of account ids); gone with the call.
// calls.captions – live captions switched on ({ by, byId, at } as JSON;
//   NULL: off). The captions themselves are never stored.
// call_polls / call_poll_votes – a call's polls (lib/calls/polls.ts):
//   question, options, single or multiple choice, anonymous or not; a vote
//   per voter (an account's or a guest's id – for an anonymous poll only a
//   hash of it, and no name). Removed when the call ends, after the
//   results went into the minutes or the conversation.
// call_page_shares – the page shared in a running call (lib/calls/
//   page-share.ts) with the right everyone in the call gets on it; removed
//   when the call ends (no foreign key: the end is audited from the row) –
//   the right counts only for who is in the call's call_members anyway. share_links.call_id – the call-scoped share link that
//   gives the call's guests the same right (never listed in the share
//   dialog; deleted with the share). `guests`: the guests in the call at
//   the last change – one leaving renews the link's secret (`rev`), so
//   their unlock ends with them.
// call_history / call_attendance / call_history_rings – who was in a
//   call and when (attendance of meetings, the call log of conversations,
//   lib/calls/history.ts): the call's context and times, each stay of a
//   person (a guest by the name they entered), who was rung and whether
//   they declined. Kept CALL_HISTORY_DAYS.
// An older version would not know the tables, hence the number.
export function migrateCallFeatures(d: DatabaseSync) {
  const callColumns = (d.prepare("PRAGMA table_info(calls)").all() as { name: string }[]).map((c) => c.name);
  if (!callColumns.includes("co_moderators")) d.exec("ALTER TABLE calls ADD COLUMN co_moderators TEXT");
  if (!callColumns.includes("captions")) d.exec("ALTER TABLE calls ADD COLUMN captions TEXT");
  if (!(d.prepare("PRAGMA table_info(share_links)").all() as { name: string }[]).some((c) => c.name === "call_id")) d.exec("ALTER TABLE share_links ADD COLUMN call_id TEXT");
  d.exec(`CREATE INDEX IF NOT EXISTS share_links_call ON share_links(call_id) WHERE call_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS call_polls(id TEXT PRIMARY KEY,call_id TEXT NOT NULL,question TEXT NOT NULL,options TEXT NOT NULL,multiple INTEGER NOT NULL DEFAULT 0,anonymous INTEGER NOT NULL DEFAULT 0,closed INTEGER NOT NULL DEFAULT 0,created_by TEXT REFERENCES users(id) ON DELETE SET NULL,created_at INTEGER NOT NULL,closed_at INTEGER);
    CREATE INDEX IF NOT EXISTS call_polls_call ON call_polls(call_id);
    CREATE INDEX IF NOT EXISTS call_polls_user ON call_polls(created_by);
    CREATE TABLE IF NOT EXISTS call_poll_votes(poll_id TEXT NOT NULL REFERENCES call_polls(id) ON DELETE CASCADE,voter TEXT NOT NULL,name TEXT,choices TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(poll_id,voter));
    CREATE TABLE IF NOT EXISTS call_page_shares(call_id TEXT PRIMARY KEY,page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,role TEXT NOT NULL,by_id TEXT REFERENCES users(id) ON DELETE SET NULL,started_at INTEGER NOT NULL,token TEXT,rev INTEGER NOT NULL DEFAULT 0,guests TEXT);
    CREATE INDEX IF NOT EXISTS call_page_shares_page ON call_page_shares(page_id);
    CREATE INDEX IF NOT EXISTS call_page_shares_user ON call_page_shares(by_id);
    CREATE TABLE IF NOT EXISTS call_history(call_id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,context_kind TEXT NOT NULL,context_id TEXT NOT NULL,started_by TEXT REFERENCES users(id) ON DELETE SET NULL,started_at INTEGER NOT NULL,ended_at INTEGER);
    CREATE INDEX IF NOT EXISTS call_history_context ON call_history(context_kind,context_id,started_at);
    CREATE INDEX IF NOT EXISTS call_history_started ON call_history(started_at);
    CREATE INDEX IF NOT EXISTS call_history_user ON call_history(started_by);
    CREATE INDEX IF NOT EXISTS call_history_workspace ON call_history(workspace_id);
    CREATE TABLE IF NOT EXISTS call_attendance(id TEXT PRIMARY KEY,call_id TEXT NOT NULL REFERENCES call_history(call_id) ON DELETE CASCADE,person_id TEXT NOT NULL,guest INTEGER NOT NULL DEFAULT 0,name TEXT NOT NULL,joined_at INTEGER NOT NULL,left_at INTEGER);
    CREATE INDEX IF NOT EXISTS call_attendance_call ON call_attendance(call_id,left_at);
    CREATE INDEX IF NOT EXISTS call_attendance_person ON call_attendance(person_id);
    CREATE TABLE IF NOT EXISTS call_history_rings(call_id TEXT NOT NULL REFERENCES call_history(call_id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,by_id TEXT,at INTEGER NOT NULL,declined INTEGER NOT NULL DEFAULT 0,notified INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(call_id,user_id));
    CREATE INDEX IF NOT EXISTS call_history_rings_user ON call_history_rings(user_id);`);
}
export function migratePasskeyVerification(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(passkeys)").all() as { name: string }[]).some((c) => c.name === "user_verified"))
    d.exec("ALTER TABLE passkeys ADD COLUMN user_verified INTEGER");
}
export function migrateRelatedPref(d: DatabaseSync) {
  if (!(d.prepare("PRAGMA table_info(page_view_prefs)").all() as { name: string }[]).some((c) => c.name === "related_collapsed"))
    d.exec("ALTER TABLE page_view_prefs ADD COLUMN related_collapsed INTEGER");
}
export function migrateGrantKinds(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(grants)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("resource_kind")) d.exec("ALTER TABLE grants ADD COLUMN resource_kind TEXT");
  if (!columns.includes("workspace_id")) d.exec("ALTER TABLE grants ADD COLUMN workspace_id TEXT");
  // A grant written without them (an older instance during a rolling
  // update, a direct insert) gets them from its resource – only when the id
  // is a page's or a space's, not both: such a grant counts for nothing.
  d.exec(`CREATE INDEX IF NOT EXISTS grants_workspace ON grants(workspace_id,resource_kind);
    CREATE TRIGGER IF NOT EXISTS grants_resource_kind AFTER INSERT ON grants WHEN NEW.resource_kind IS NULL BEGIN
      UPDATE grants SET resource_kind=CASE WHEN EXISTS(SELECT 1 FROM pages WHERE id=NEW.resource_id) THEN 'page' ELSE 'space' END,workspace_id=COALESCE((SELECT workspace_id FROM pages WHERE id=NEW.resource_id),(SELECT workspace_id FROM spaces WHERE id=NEW.resource_id)) WHERE resource_id IS NEW.resource_id AND user_id IS NEW.user_id AND group_id IS NEW.group_id AND resource_kind IS NULL AND EXISTS(SELECT 1 FROM pages WHERE id=NEW.resource_id)!=EXISTS(SELECT 1 FROM spaces WHERE id=NEW.resource_id);
    END;`);
}
export function migrateFileTrash(d: DatabaseSync) {
  const columns = (d.prepare("PRAGMA table_info(files)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("deleted_at")) d.exec("ALTER TABLE files ADD COLUMN deleted_at TEXT");
  if (!columns.includes("deleted_by")) d.exec("ALTER TABLE files ADD COLUMN deleted_by TEXT");
  d.exec(`CREATE INDEX IF NOT EXISTS files_trashed ON files(page_id) WHERE deleted_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS files_trashed_at ON files(deleted_at) WHERE deleted_at IS NOT NULL;`);
}
// Schema 91 – scopes of tags, property definitions and saved templates
// (#136, lib/meta-scope-server.ts): `space_id` NULL means the whole
// workspace (everything that existed before keeps that scope), otherwise
// the space ("Bereich") it belongs to. Names are
// unique per scope (the workspace, or one space) ignoring case – the rule
// across scopes (a space's names differ from the workspace's) is checked by
// the commands. The unique indexes of schema 82 (per workspace) give way.
export function migrateMetaScopes(d: DatabaseSync) {
  for (const table of ["page_tags", "page_property_defs", "templates"])
    if (!(d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "space_id"))
      // A deleted space takes its tags and definitions along (its pages are
      // gone); its templates stay as their creators' private ones
      // (keepSpaceTemplates in lib/workspace-lifecycle.ts, SET NULL as the
      // fallback).
      d.exec(`ALTER TABLE ${table} ADD COLUMN space_id TEXT REFERENCES spaces(id) ON DELETE ${table === "templates" ? "SET NULL" : "CASCADE"}`);
  // Schema 94: lower(name) instead of `name COLLATE NOCASE` (the same for
  // SQLite, which folds ASCII in both; PostgreSQL has no NOCASE): queries
  // compare `lower(name)=lower(?)` and use the index.
  for (const index of ["page_tags_scope_name", "page_property_defs_scope_name"])
    if (/NOCASE/i.test((d.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name=?").get(index) as { sql: string } | undefined)?.sql || ""))
      d.exec(`DROP INDEX ${index}`);
  d.exec(`DROP INDEX IF EXISTS page_tags_name;
    DROP INDEX IF EXISTS page_property_defs_name;
    CREATE UNIQUE INDEX IF NOT EXISTS page_tags_scope_name ON page_tags(workspace_id,ifnull(space_id,''),lower(name));
    CREATE UNIQUE INDEX IF NOT EXISTS page_property_defs_scope_name ON page_property_defs(workspace_id,ifnull(space_id,''),lower(name));
    CREATE INDEX IF NOT EXISTS page_tags_space ON page_tags(space_id);
    CREATE INDEX IF NOT EXISTS page_property_defs_space ON page_property_defs(space_id);
    CREATE INDEX IF NOT EXISTS templates_space ON templates(space_id);`);
}
// Schema 88 – sign-in identities of an account (#101, lib/identities.ts):
// every OpenID Connect identity (issuer and subject) an account signs in
// with, so one account can have several and a local account can be linked
// to SSO. users.subject stays the account's own stable key (local:…,
// ldap:…, scim:…, or issuer|subject of the identity it was created with);
// which account an SSO sign-in belongs to is decided here. The identities
// of existing SSO accounts are copied from their subject once, when the
// table is created. oidc_flows carry the account and session of a "Connect
// SSO" flow; oidc_pending_links hold a first SSO sign-in that waits for the
// person to prove the existing account with the same address.
export function migrateIdentities(d: DatabaseSync) {
  const fresh = !d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_identities'").get();
  d.exec(`CREATE TABLE IF NOT EXISTS user_identities(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,provider TEXT NOT NULL DEFAULT 'oidc',issuer TEXT NOT NULL,subject TEXT NOT NULL,email TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,last_used_at INTEGER,UNIQUE(issuer,subject));
    CREATE INDEX IF NOT EXISTS user_identities_user ON user_identities(user_id);
    CREATE TABLE IF NOT EXISTS oidc_pending_links(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,issuer TEXT NOT NULL,subject TEXT NOT NULL,email TEXT NOT NULL,name TEXT NOT NULL,picture TEXT,groups_json TEXT NOT NULL DEFAULT '[]',remember INTEGER NOT NULL DEFAULT 0,return_to TEXT,second_factor TEXT,expires INTEGER NOT NULL,created_at INTEGER NOT NULL);`);
  const flows = (d.prepare("PRAGMA table_info(oidc_flows)").all() as { name: string }[]).map((c) => c.name);
  if (!flows.includes("link_user_id")) d.exec("ALTER TABLE oidc_flows ADD COLUMN link_user_id TEXT REFERENCES users(id) ON DELETE CASCADE");
  if (!flows.includes("link_session")) d.exec("ALTER TABLE oidc_flows ADD COLUMN link_session TEXT");
  // Existing SSO accounts get their identity in a data step
  // (lib/data-steps.ts) – only where the table is new: a disconnected
  // identity of an older database must not come back.
  if (!fresh) {
    d.exec("CREATE TABLE IF NOT EXISTS data_migrations(name TEXT PRIMARY KEY,at INTEGER NOT NULL)");
    d.prepare("INSERT OR IGNORE INTO data_migrations(name,at) VALUES('identities-88',?)").run(Date.now());
  }
}
// Whether something stored under a key in the uploads folder is a file's
// current content or that of an earlier version (#1659); the key thrice.
export const CONTENT_IN_USE =
  "SELECT 1 FROM files WHERE id=? AND content_key IS NULL UNION ALL SELECT 1 FROM files WHERE content_key=? UNION ALL SELECT 1 FROM file_versions WHERE content_key=? LIMIT 1";
// Everything stored in the uploads folder for files: their current contents
// and the earlier versions (id: the key, size, mime). For FROM.
export const STORED_CONTENTS =
  "(SELECT COALESCE(content_key,id) AS id,COALESCE(size,0) AS size,mime FROM files UNION ALL SELECT content_key AS id,size,mime FROM file_versions)";
// Through one/all/run: the same on SQLite and on PostgreSQL.
async function cleanDeletedFiles() {
  let cursor = "";
  while (true) {
    const batch = await all<{ id: string }>(
      "SELECT id FROM pending_file_deletions WHERE id>? ORDER BY id LIMIT 1000",
      cursor,
    );
    if (!batch.length) return;
    for (const row of batch) {
      const fileId = String(row.id);
      cursor = fileId;
      if (
        !/^[a-f0-9-]{36}$/i.test(fileId) ||
        // Shown again meanwhile, or still a file's or a version's content.
        (await one(CONTENT_IN_USE, fileId, fileId, fileId))
      )
        continue;
      try {
        unlinkSync(
          resolve(/*turbopackIgnore: true*/ process.env.FLOWPLAN_DATA_DIR || "./data", "uploads", fileId),
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") continue;
      }
      dropSmallPictures(fileId);
      await run("DELETE FROM pending_file_deletions WHERE id=?", fileId);
    }
  }
}

// What every transaction of both drivers does besides its own statements
// (lib/db-driver/context.ts): the relation sync before the commit, the
// upload cleanup after it; on PostgreSQL's first use what opening the
// SQLite file does.
dbContext.hooks.beforeCommit = async (actor) => {
  await flushRelationChanges(actor as Identity | undefined);
  // The records' activity (#1091) – never a reason to fail the commit.
  await (await import("./row-activity")).drainRowActivitySafely();
};
dbContext.hooks.afterCommit = () => cleanDeletedFiles();
dbContext.hooks.open = async (backend) => {
  if (backend === "postgres") {
    // A new or older database gets this version's schema first.
    await ensureCurrentPostgresSchema(database());
    // A failed restore leaves the previous state (lib/db-restore.ts) and
    // must not keep the remaining steps from running. Cluster mode: only
    // the leader restores (lib/cluster/duties.ts) – later, once elected.
    if (clusterMode()) deferRestoreToLeader();
    else if (restoreAtThisStart()) await restorePendingIntoPostgres().catch((error) => console.error("Wiederherstellung fehlgeschlagen", error));
    await setupStorage();
    // The search's trigram indexes and the vector index (when the server has
    // pg_trgm and pgvector): what the translated schema leaves to them.
    // Neither stops the opening: the search works without them, slower.
    await (await import("./search-store")).ensureSearchStore().catch((error) => console.error("Search: indexes not made", error));
    await (await import("./ai/vector-store")).ensureVectorStore().catch((error) => console.error("pgvector: not used", error));
  }
  // Loaded here, not at the top: the steps' modules import this one.
  await (await import("./data-steps")).runDataSteps();
};

// How the SQLite file is used (#383, docs/architecture/database.md
// "Pragmas"), on top of WAL, foreign keys and the busy timeout:
// - synchronous=NORMAL: in WAL mode a commit no longer waits for the disk
//   (fsync at checkpoints only) – SQLite's and Litestream's recommendation
//   for WAL. A crash of the process loses nothing; a power loss or a crash
//   of the machine can lose the last commits, never the file's consistency.
// - cache_size: 64 MiB of page cache instead of 2 MiB (an upper bound,
//   taken as pages are read).
// - mmap_size: reads through 256 MiB of memory-mapped file instead of
//   copies (address space, not memory; WAL frames still go through read()).
// - temp_store=MEMORY: sorts and temporary indexes in memory, not in files.
const SQLITE_TUNING =
  "PRAGMA synchronous=NORMAL; PRAGMA cache_size=-65536; PRAGMA mmap_size=268435456; PRAGMA temp_store=MEMORY; PRAGMA analysis_limit=400;";
const OPTIMIZE_EVERY = 6 * 3600_000;
// FTS5 reads and clears its segments by key ranges of its own table
// (…_data). With statistics of an empty index ("2 rows", taken when an
// instance opens for the first time) SQLite reads that whole table instead,
// at every such step: indexing an import got slower with every entry and
// held up the server for minutes. These tables are only ever read by key, so
// the planner always gets a large number for them – a deleted row of the
// statistics would not reach a connection that has loaded it.
const FTS_DATA_ROWS = "1000000";
export const FTS_STATISTICS = `UPDATE sqlite_stat1 SET stat='${FTS_DATA_ROWS}' WHERE tbl IN ('search_index_data','cell_search_data') AND stat<>'${FTS_DATA_ROWS}'; ANALYZE sqlite_schema;`;
// `PRAGMA optimize` on the open connection every OPTIMIZE_EVERY ms, through
// the asynchronous driver (it waits for a transaction that holds the
// connection). Once per process; SQLite only.
function scheduleOptimize() {
  const runtime = globalThis as { flowplanOptimizeTimer?: NodeJS.Timeout };
  if (runtime.flowplanOptimizeTimer) return;
  runtime.flowplanOptimizeTimer = setInterval(() => {
    if (!globalDb.flowplanDb) return;
    void refreshPlannerStatistics();
  }, OPTIMIZE_EVERY);
  runtime.flowplanOptimizeTimer.unref();
}
// The planner's statistics for tables that grew a lot since they were taken;
// also after an import (lib/importers/batches.ts). PostgreSQL's autovacuum
// does this itself.
export async function refreshPlannerStatistics() {
  if (database().backend !== "sqlite") return;
  try {
    await database().exec(`PRAGMA optimize=0x10002; ${FTS_STATISTICS}`); // sqlite-only
  } catch (error) {
    console.error("PRAGMA optimize failed", error);
  }
}

export function db() {
  if (globalDb.flowplanDb) {
    if (!readerThread()) {
      migrate(globalDb.flowplanDb);
      finishOpening(globalDb.flowplanDb);
    }
    return globalDb.flowplanDb;
  }
  if (readerThread()) return (globalDb.flowplanDb = readerConnection());
  const dir = resolve(
    /* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data",
  );
  mkdirSync(dir, { recursive: true });
  // Several processes on the host: only process 1 at the host's start
  // (lib/cluster/processes.ts) – the others have the file open otherwise.
  const restored = restoreAtThisStart() ? applyPendingRestore(dir, { dumps: false }) : null;
  if (restored)
    console.log(`Instanz wiederhergestellt; vorheriger Stand in ${restored}`);
  const d = new DatabaseSync(resolve(dir, "flowplan.sqlite"));
  registerStorageKick(d);
  d.exec(
    `PRAGMA busy_timeout=${OPENING_TIMEOUT}; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;`,
  );
  d.exec(SQLITE_TUNING);
  d.exec(`
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,subject TEXT UNIQUE NOT NULL,name TEXT NOT NULL,email TEXT NOT NULL,disabled INTEGER DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,groups_json TEXT NOT NULL,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS oidc_flows(id TEXT PRIMARY KEY,state TEXT,verifier TEXT,nonce TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY,name TEXT NOT NULL,icon TEXT DEFAULT 'F',created_by TEXT REFERENCES users(id),created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS members(workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')),PRIMARY KEY(workspace_id,user_id));
 CREATE TABLE IF NOT EXISTS spaces(id TEXT PRIMARY KEY,workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,name TEXT NOT NULL,icon TEXT DEFAULT 'folder',visibility TEXT DEFAULT 'team',owner_id TEXT REFERENCES users(id));
 CREATE TABLE IF NOT EXISTS pages(id TEXT PRIMARY KEY,workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,space_id TEXT REFERENCES spaces(id),parent_id TEXT REFERENCES pages(id),title TEXT NOT NULL,icon TEXT DEFAULT 'file',cover TEXT DEFAULT '',kind TEXT DEFAULT 'document',position REAL DEFAULT 0,deleted_at TEXT,created_by TEXT REFERENCES users(id),updated_at TEXT DEFAULT CURRENT_TIMESTAMP,locked INTEGER DEFAULT 0,public_token TEXT UNIQUE,full_width INTEGER DEFAULT 0,font TEXT DEFAULT 'sans');
 CREATE TABLE IF NOT EXISTS grants(resource_id TEXT,user_id TEXT,group_id TEXT,role TEXT NOT NULL,UNIQUE(resource_id,user_id,group_id));
 CREATE TABLE IF NOT EXISTS groups(id TEXT PRIMARY KEY,workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,name TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS group_members(group_id TEXT REFERENCES groups(id) ON DELETE CASCADE,user_id TEXT REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(group_id,user_id));
 CREATE TABLE IF NOT EXISTS documents(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,state BLOB,html TEXT DEFAULT '',updated_at TEXT DEFAULT CURRENT_TIMESTAMP,generation TEXT DEFAULT '1');
 CREATE TABLE IF NOT EXISTS databases(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,fields TEXT NOT NULL,views TEXT NOT NULL,version INTEGER DEFAULT 1);
 CREATE TABLE IF NOT EXISTS rows(id TEXT PRIMARY KEY,page_id TEXT REFERENCES pages(id) ON DELETE CASCADE,cells TEXT NOT NULL,position REAL DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,created_by TEXT REFERENCES users(id),updated_by TEXT REFERENCES users(id),version INTEGER DEFAULT 1,content TEXT DEFAULT '');
 CREATE TABLE IF NOT EXISTS favorites(user_id TEXT REFERENCES users(id),page_id TEXT REFERENCES pages(id) ON DELETE CASCADE,PRIMARY KEY(user_id,page_id));
 CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY,page_id TEXT REFERENCES pages(id) ON DELETE CASCADE,row_id TEXT,author_id TEXT REFERENCES users(id),body TEXT NOT NULL,resolved INTEGER DEFAULT 0,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),body TEXT,page_id TEXT,read_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY,page_id TEXT REFERENCES pages(id) ON DELETE CASCADE,state BLOB,html TEXT,title TEXT,created_by TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,page_id TEXT REFERENCES pages(id) ON DELETE CASCADE,name TEXT,mime TEXT,size INTEGER,created_by TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS forms(page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,token TEXT UNIQUE,enabled INTEGER DEFAULT 0,internal INTEGER DEFAULT 1,anonymous INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY,actor_id TEXT,action TEXT,resource_id TEXT,detail TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS presence(page_id TEXT,user_id TEXT,seen INTEGER,PRIMARY KEY(page_id,user_id));
 CREATE TABLE IF NOT EXISTS templates(id TEXT PRIMARY KEY,workspace_id TEXT REFERENCES workspaces(id),name TEXT,kind TEXT,payload TEXT,created_by TEXT);
 CREATE TABLE IF NOT EXISTS form_submissions(id TEXT PRIMARY KEY,form_token TEXT,fingerprint TEXT,created_at INTEGER);
 CREATE TABLE IF NOT EXISTS invites(id TEXT PRIMARY KEY,workspace_id TEXT REFERENCES workspaces(id),email TEXT,role TEXT,created_by TEXT,UNIQUE(workspace_id,email));
 CREATE INDEX IF NOT EXISTS pages_workspace ON pages(workspace_id);
 CREATE INDEX IF NOT EXISTS rows_page ON rows(page_id);
 CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id);
 `);
  globalDb.flowplanDb = d;
  try {
    migrate(d);
  } finally {
    d.exec("PRAGMA busy_timeout=5000");
  }
  finishOpening(d);
  return d;
}
// Several processes and Litestream start at the same time and all write: the
// migrations of a start wait longer for the write lock than a request does.
const OPENING_TIMEOUT = 30_000;
// What follows the migrations, once per connection. When the migrations
// failed on a lock, the next use of the database runs them again and then
// this: the storage queue must not stay off until a restart.
function finishOpening(d: DatabaseSync) {
  if (globalDb.flowplanFinished === d) return;
  globalDb.flowplanFinished = d;
  // Statistics for the query planner (#383): the tables whose numbers are
  // missing or outdated, with a bounded analysis, then every few hours.
  try {
    d.exec("PRAGMA optimize=0x10002");
    // The table is missing until something was analysed.
    if (d.prepare("SELECT 1 FROM sqlite_master WHERE name='sqlite_stat1'").get()) d.exec(FTS_STATISTICS);
  } catch (error) {
    console.error("PRAGMA optimize failed", error);
  }
  scheduleOptimize();
  // After the open, through the asynchronous helpers (also on PostgreSQL,
  // dbContext.hooks.openPostgres below): uploads whose deletion was queued,
  // the object storage queue.
  void startStorage(d);
}
// Another process may hold the write lock for longer than the busy timeout
// (Litestream, a second server process): each step on its own, and the setup
// again until it worked, or nothing would reach the bucket until a restart.
const STORAGE_RETRY = 5_000;
async function startStorage(d: DatabaseSync, clean = true) {
  if (clean) await cleanDeletedFiles().catch((error) => console.error("Upload cleanup failed", error));
  if (globalDb.flowplanDb !== d) return;
  try {
    await setupStorage(d);
  } catch (error) {
    console.error("Dateispeicher: Einrichtung fehlgeschlagen, neuer Versuch folgt", error);
    setTimeout(() => {
      if (globalDb.flowplanDb === d) void startStorage(d, false);
    }, STORAGE_RETRY).unref();
  }
}
// A worker thread's connection (lib/worker-pool.ts, #383): the file the
// main thread opened and migrated, read-only – a WAL reader with snapshots
// of its own, which never waits for the main thread's transactions and
// never holds them up. Nothing is created, migrated or cleaned up here.
function readerConnection() {
  const d = new DatabaseSync(resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data", "flowplan.sqlite"), { readOnly: true });
  d.exec("PRAGMA busy_timeout=5000; PRAGMA cache_size=-16384; PRAGMA mmap_size=268435456; PRAGMA temp_store=MEMORY;");
  return d;
}
// The migrations on another SQLite file (a restored backup that is loaded
// into PostgreSQL, lib/db-restore.ts).
export function migrateFile(d: DatabaseSync) {
  const saved = globalDb.flowplanSchema;
  globalDb.flowplanSchema = undefined;
  try {
    migrate(d);
  } finally {
    globalDb.flowplanSchema = saved;
  }
}
// Closes the database and opens it again; a staged restore
// (<data>/restore-pending) is swapped in between. Only for the restore while
// the instance has no accounts yet (lib/setup-restore.ts): nothing else holds
// the old handle then.
export async function reopenDatabase() {
  await stopStorage();
  // PostgreSQL: the next use connects anew – to the schema configured now
  // (tests: another instance) – and loads a staged restore
  // (dbContext.hooks.openPostgres, lib/db-restore.ts).
  if (postgresUrl()) {
    await closeDatabase();
    noteWrite();
    return null;
  }
  // The data steps run again for the file opened next (dbContext.hooks.open).
  await closeDatabase();
  if (globalDb.flowplanDb) forgetStatements(globalDb.flowplanDb);
  try {
    globalDb.flowplanDb?.close();
  } catch {}
  globalDb.flowplanDb = undefined;
  globalDb.flowplanSchema = undefined;
  noteWrite();
  const reopened = db();
  // The worker threads still read the file that was there before.
  await (await import("./worker-pool")).renewWorkers();
  return reopened;
}
// Prepared statements of the SQLite helpers, per connection, least recently
// used first. Preparing is a good part of a short query's cost; the SQL texts
// are a fixed set (values go in as parameters), so a few hundred cover
// them. Keyed by the connection: a reopened database (restore, tests)
// starts with an empty cache, and the closed one's statements go with it.
// On globalThis because bundles may hold this module more than once.
const STATEMENT_CACHE_SIZE = 500;
// `tables`: the tables the statement names (what a read depends on),
// `writes`: what a write changes, with what its triggers and foreign keys
// change in turn; null: not known (counts as everything). Both worked out
// once per statement, when first needed (lib/kept-answers.ts).
type Cached = { statement: StatementSync; reads: boolean; names: string[] | null; tables?: readonly string[]; writes?: readonly string[] | null };
function statementCaches() {
  return ((globalThis as { flowplanStatements?: WeakMap<DatabaseSync, Map<string, Cached>> }).flowplanStatements ??= new WeakMap());
}
// Only reads: a SELECT, or a WITH … SELECT without INSERT/UPDATE/DELETE.
const READ_ONLY = /^\s*(SELECT\b|WITH\b(?![\s\S]*\b(INSERT|UPDATE|DELETE|REPLACE)\b))/i;
function statement(sql: string): Cached {
  const d = db();
  const caches = statementCaches();
  let cache = caches.get(d);
  if (!cache) caches.set(d, (cache = new Map()));
  let cached = cache.get(sql);
  if (cached) {
    // Most recently used last, so the first key is the one to drop.
    cache.delete(sql);
    cache.set(sql, cached);
    return cached;
  }
  const prepared = d.prepare(sql);
  // Rows come as arrays and are built into objects here (rowObject below);
  // not for a column called __proto__ (an assignment would not make it a
  // property).
  const arrays = typeof (prepared as { setReturnArrays?: unknown }).setReturnArrays === "function" && !columnNames(prepared).includes("__proto__");
  if (arrays) (prepared as StatementSync & { setReturnArrays(on: boolean): void }).setReturnArrays(true);
  cached = { statement: prepared, reads: READ_ONLY.test(sql), names: arrays ? columnNames(prepared) : null };
  cache.set(sql, cached);
  if (cache.size > STATEMENT_CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return cached;
}
// Forgets the cached statements of a connection: before it is closed, and
// after the schema changed (a cached `SELECT *` keeps the columns it was
// prepared with, see migrate()).
function forgetStatements(d: DatabaseSync) {
  statementCaches().delete(d);
  schemaShapes.delete(d);
}
// Moves with every write (run(), statements that are not plain reads, a
// rolled back transaction, a reopened database): what was read before may
// be outdated (lib/read-memo.ts).
export function writeGeneration() {
  return globalDb.flowplanWrites ?? 0;
}

// ---- Which tables were written when (lib/kept-answers.ts, #383) ----
//
// A clock that moves with every write, the clock reading of the last write
// per table, and of the last write whose tables are not known (a rollback,
// exec(), a reopened database: everything counts as written). A kept
// answer read from some tables is still current while none of them was
// written after it was computed. Only for SQLite, where every write of this
// process goes through the helpers below; writes of other processes on the
// same file show in PRAGMA data_version (sqliteDataVersion()).
type TableClock = { now: number; unknown: number; at: Map<string, number> };
const tableClock = (): TableClock => ((globalDb as { flowplanTableClock?: TableClock }).flowplanTableClock ??= { now: 0, unknown: 0, at: new Map() });
function noteTablesWritten(tables: readonly string[] | null | undefined) {
  const clock = tableClock();
  clock.now++;
  if (!tables) clock.unknown = clock.now;
  else for (const table of tables) clock.at.set(table, clock.now);
}
// The clock reading now: take it before reading what is to be kept.
export function tableClockNow() {
  return tableClock().now;
}
// Whether none of `tables` (nor anything unknown) was written after `stamp`.
export function tablesUnchangedSince(tables: Iterable<string>, stamp: number) {
  const clock = tableClock();
  if (clock.unknown > stamp) return false;
  for (const table of tables) if ((clock.at.get(table) ?? 0) > stamp) return false;
  return true;
}
// Something not tracked by table changed (in memory, e.g. who has a page
// open): a name of its own, read with noteNamesRead().
export function noteNamesWritten(names: readonly string[]) {
  noteTablesWritten(names);
}
export function noteNamesRead(names: readonly string[]) {
  const into = readTracker();
  if (into) for (const name of names) into.add(name);
}
// The tables read by the code running now, when it is being tracked
// (lib/read-memo.ts withTrackedReads; the store is on globalThis there).
const readTracker = () =>
  (globalThis as { flowplanReadMemo?: { getStore(): { tables?: Set<string> } | undefined } }).flowplanReadMemo?.getStore()?.tables;
// Writes of other connections to the SQLite file (scripts, the command
// line): PRAGMA data_version moves when one of them commits.
const dataVersions = new WeakMap<DatabaseSync, StatementSync>();
export function sqliteDataVersion(): number {
  const d = db();
  let statement = dataVersions.get(d);
  if (!statement) dataVersions.set(d, (statement = d.prepare("PRAGMA data_version")));
  return Number((statement.get() as { data_version: number }).data_version);
}

// The tables of the schema, and per table what a write to it changes as
// well, transitively: the tables its triggers write, and – for a delete
// (DELETE, REPLACE) – the tables whose foreign keys point at it with an
// ON DELETE action (CASCADE, SET NULL, SET DEFAULT); for any write those
// with an ON UPDATE action. Keyed "d:<table>" (rows deleted) and
// "w:<table>" (inserted or updated).
type SchemaShape = { tables: Set<string>; closure: Map<string, string[]> };
const schemaShapes = new WeakMap<DatabaseSync, SchemaShape>();
const WRITE_TARGET = /\b(INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+["`[]?([A-Za-z_][A-Za-z0-9_]*)/gi;
// The tables a statement writes, with "d:" when it may delete rows.
const writeTargets = (sqlText: string) =>
  [...sqlText.matchAll(WRITE_TARGET)].map((m) => `${/DELETE|REPLACE/i.test(m[1]) ? "d" : "w"}:${m[2].toLowerCase()}`);
const NO_ACTION = new Set(["NO ACTION", "RESTRICT"]);
function schemaShape(d: DatabaseSync): SchemaShape {
  let shape = schemaShapes.get(d);
  if (shape) return shape;
  const tables = new Set(
    (d.prepare("SELECT lower(name) name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name),
  );
  const edges = new Map<string, Set<string>>();
  const add = (from: string, to: string) => (edges.get(from) ?? edges.set(from, new Set()).get(from)!).add(to);
  for (const t of d.prepare("SELECT lower(tbl_name) tbl, sql FROM sqlite_master WHERE type='trigger' AND sql IS NOT NULL").all() as { tbl: string; sql: string }[]) {
    // What the trigger's body writes (after its BEGIN: "AFTER UPDATE OF x ON t" is no write).
    const begin = t.sql.search(/\bBEGIN\b/i);
    for (const target of writeTargets(begin >= 0 ? t.sql.slice(begin) : t.sql))
      if (tables.has(target.slice(2))) {
        add(`w:${t.tbl}`, target);
        add(`d:${t.tbl}`, target);
      }
  }
  for (const table of tables)
    for (const fk of d.prepare(`PRAGMA foreign_key_list("${table}")`).all() as { table: string; on_update: string; on_delete: string }[]) {
      const parent = fk.table.toLowerCase();
      if (!NO_ACTION.has(fk.on_delete.toUpperCase())) add(`d:${parent}`, `${fk.on_delete.toUpperCase() === "CASCADE" ? "d" : "w"}:${table}`);
      if (!NO_ACTION.has(fk.on_update.toUpperCase())) {
        add(`w:${parent}`, `w:${table}`);
        add(`d:${parent}`, `w:${table}`);
      }
    }
  const closure = new Map<string, string[]>();
  for (const table of tables)
    for (const start of [`w:${table}`, `d:${table}`]) {
      const seen = new Set([start]);
      const stack = [start];
      while (stack.length) for (const next of edges.get(stack.pop()!) ?? []) if (!seen.has(next)) seen.add(next), stack.push(next);
      closure.set(start, [...new Set([...seen].map((n) => n.slice(2)))]);
    }
  schemaShapes.set(d, (shape = { tables, closure }));
  return shape;
}
const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/g;
// PRAGMA statements that only report (table_info, data_version, …) or
// tune the connection change no table.
const QUIET_PRAGMA = /^\s*PRAGMA\s+[\w.]+\s*(\([^)]*\))?\s*;?\s*$/i;
function statementTables(cached: Cached, sqlText: string): readonly string[] {
  if (cached.tables) return cached.tables;
  const { tables } = schemaShape(db());
  return (cached.tables = [...new Set((sqlText.match(IDENTIFIER) ?? []).map((w) => w.toLowerCase()).filter((w) => tables.has(w)))]);
}
function statementWrites(cached: Cached, sqlText: string): readonly string[] | null {
  if (cached.writes !== undefined) return cached.writes;
  if (QUIET_PRAGMA.test(sqlText)) return (cached.writes = []);
  const { tables, closure } = schemaShape(db());
  const targets = writeTargets(sqlText);
  if (!targets.length || targets.some((t) => !tables.has(t.slice(2)))) return (cached.writes = null);
  return (cached.writes = [...new Set(targets.flatMap((t) => closure.get(t) ?? [t.slice(2)]))]);
}
// Reads of the statement for the tracking in place, if any.
function noteStatementRead(cached: Cached, sqlText: string) {
  const into = readTracker();
  if (into) for (const table of statementTables(cached, sqlText)) into.add(table);
}
// For the Postgres driver: what it writes outdates memoized reads
// (lib/read-memo.ts) as SQLite writes do.
export function noteWriteOf(sql: string, params: readonly Param[] = []) {
  if (READ_ONLY.test(sql)) return false;
  noteWrite();
  noteNotificationInsert(sql, params);
  return true;
}
// For the Postgres driver: a transaction that wrote is committed, or a
// writing statement outside a transaction is done. Its writes were noted
// when they were sent, but other connections only see them now – a read
// on another connection in between (a memoized read, the workspace live
// signal's version check, lib/workspace-live.ts) saw the old rows under the
// new write generation and would keep them. Noting the commit as a write
// again outdates those.
export function noteCommitted() {
  noteWrite();
}
// A new notification, whoever inserts it (some thirty places): the
// recipient's open tabs are told to fetch their notifications
// (lib/workspace-live.ts registers the hook). Found from the statement –
// `INSERT INTO notifications(…,user_id,…) VALUES(…)` with the recipient as
// a parameter; anything else (a SELECT as the source) is not followed and
// left to the timed refresh.
const NOTIFICATION_INSERT = /^\s*INSERT\s+INTO\s+notifications\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)/i;
const notificationParams = new Map<string, number>();
export function notificationParamIndex(sqlText: string): number {
  let index = notificationParams.get(sqlText);
  if (index !== undefined) return index;
  index = -1;
  const m = NOTIFICATION_INSERT.exec(sqlText);
  if (m) {
    const column = m[1].split(",").map((c) => c.trim().toLowerCase()).indexOf("user_id");
    const values = m[2].split(",").map((v) => v.trim());
    if (column >= 0 && values[column] === "?") index = values.slice(0, column).filter((v) => v === "?").length;
  }
  if (notificationParams.size > 500) notificationParams.clear();
  notificationParams.set(sqlText, index);
  return index;
}
function noteNotificationInsert(sqlText: string, params: readonly Param[]) {
  if (!/^\s*INSERT\s+INTO\s+notifications\b/i.test(sqlText)) return;
  const hook = (globalThis as { flowplanNotificationHook?: (userId: string) => void }).flowplanNotificationHook;
  const index = hook ? notificationParamIndex(sqlText) : -1;
  const userId = index >= 0 ? params[index] : null;
  if (hook && typeof userId === "string") hook(userId);
}
function noteWrite(tables?: readonly string[] | null) {
  globalDb.flowplanWrites = (globalDb.flowplanWrites ?? 0) + 1;
  noteTablesWritten(tables);
}
// A write whose tables are not known (exec() of the SQLite driver).
export function noteUnknownWrite() {
  noteWrite();
}
// Schema changes through run() (tests, one-time steps) outdate cached statements.
const SCHEMA_CHANGE = /^\s*(ALTER|DROP|CREATE)\s/i;

// node:sqlite returns each row as a fresh object without a prototype; it
// gets Object's prototype in place (#383), as the copy `{ ...row }` did
// before at more than twice the cost: plain objects for the rest of the code
// (React's serialisation to the client, deepStrictEqual, hasOwnProperty),
// still one object per row and call, owned by the caller.
//
// Faster still (#383, wave 3): the statement returns each row as an array
// and the object is built here, one property after the other in the order
// of the columns. Every row of a statement then has the same shape (V8's
// fast properties), where an object without a prototype and one whose
// prototype was set afterwards are dictionaries: reading their properties,
// copying them (`{ ...row }`) and JSON.stringify() cost two to three times
// as much. A column name that comes twice keeps its last value, as
// node:sqlite's own objects do.
const asPlain = (row: object) => Object.setPrototypeOf(row, Object.prototype) as object;
function columnNames(statement: StatementSync): string[] {
  return (statement as StatementSync & { columns(): { name: string }[] }).columns().map((c) => c.name);
}
function rowObject(cached: Cached, row: unknown): object {
  if (!cached.names) return asPlain(row as object);
  const values = row as unknown[];
  // The columns of a statement changed with the schema (SQLite prepares it
  // anew by itself): their names once more.
  if (values.length !== cached.names.length) cached.names = columnNames(cached.statement);
  const names = cached.names;
  const out: Record<string, unknown> = {};
  for (let i = 0; i < names.length; i++) out[names[i]] = values[i];
  return out;
}
// The synchronous SQLite statements behind the asynchronous SQLite driver
// (lib/db-driver/sqlite.ts) – only for it and SQLite-only code (the
// migrations, the file checks). Everything else uses one/all/run below.
export function sqliteOne<T = Record<string, unknown>>(sql: string, ...params: Param[]): T | undefined {
  const start = runtimeMetricsOn ? performance.now() : 0;
  const cached = statement(sql);
  if (dbContext.sqliteActive) outsideAsyncTransaction(!cached.reads);
  const row = cached.statement.get(...params);
  noteStatementRead(cached, sql);
  if (!cached.reads) {
    noteWrite(statementWrites(cached, sql));
    noteNotificationInsert(sql, params);
  }
  if (runtimeMetricsOn) noteStatement(start);
  return row ? (rowObject(cached, row) as T) : undefined;
}
export function sqliteAll<T = Record<string, unknown>>(sql: string, ...params: Param[]): T[] {
  const start = runtimeMetricsOn ? performance.now() : 0;
  const cached = statement(sql);
  if (dbContext.sqliteActive) outsideAsyncTransaction(!cached.reads);
  const rows = cached.statement.all(...params) as unknown[];
  for (let i = 0; i < rows.length; i++) rows[i] = rowObject(cached, rows[i]);
  noteStatementRead(cached, sql);
  if (!cached.reads) {
    noteWrite(statementWrites(cached, sql));
    noteNotificationInsert(sql, params);
  }
  if (runtimeMetricsOn) noteStatement(start);
  return rows as T[];
}
export function sqliteRun(sql: string, ...params: Param[]) {
  const start = runtimeMetricsOn ? performance.now() : 0;
  if (dbContext.sqliteActive) outsideAsyncTransaction(true);
  let result;
  const cached = statement(sql);
  try {
    result = cached.statement.run(...params);
  } finally {
    noteWrite(SCHEMA_CHANGE.test(sql) ? null : statementWrites(cached, sql));
  }
  noteNotificationInsert(sql, params);
  if (SCHEMA_CHANGE.test(sql)) forgetStatements(db());
  if (runtimeMetricsOn) noteStatement(start);
  return result;
}

// The database of this instance (lib/db-driver): SQLite, or PostgreSQL with
// DATABASE_URL=postgres://…. The first row, or undefined.
export function one<T = Record<string, unknown>>(sql: string, ...params: Param[]): Promise<T | undefined> {
  return database().one<T>(sql, ...params);
}
export function all<T = Record<string, unknown>>(sql: string, ...params: Param[]): Promise<T[]> {
  return database().all<T>(sql, ...params);
}
// A write; `changes` is the number of rows it touched.
export function run(sql: string, ...params: Param[]): Promise<{ changes: number }> {
  // A record write of an import, an automation, a restore …: its notes for
  // the activity (#1091) say so (lib/row-activity-context.ts).
  const scope = RECORD_WRITE.test(sql) ? activityScope() : undefined;
  if (scope) return stampedRecordWrite(scope, sql, params);
  return database().run(sql, ...params);
}
async function stampedRecordWrite(scope: NonNullable<ReturnType<typeof activityScope>>, sql: string, params: Param[]) {
  const before = Number((await one<{ n: number | null }>("SELECT MAX(id) n FROM row_activity_queue"))?.n ?? 0);
  const result = await database().run(sql, ...params);
  if (result.changes)
    await database().run(
      "UPDATE row_activity_queue SET via=?,editor=CASE WHEN ? THEN ? ELSE editor END WHERE id>? AND via IS NULL",
      JSON.stringify(scope.via),
      scope.by === undefined ? 0 : 1,
      scope.by ?? null,
      before,
    );
  return result;
}
const isPostgres = () => database().backend === "postgres";
// The schema as it is, read the same way on both databases (SQLite:
// sqlite_master and PRAGMA; PostgreSQL: the catalogue of the current schema).
export async function tableNames(): Promise<string[]> {
  if (isPostgres())
    return (
      await all<{ name: string }>(
        "SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE' AND table_name<>'flowplan_meta' ORDER BY table_name",
      )
    ).map((t) => t.name);
  return (
    await all<{ name: string }>(
      // sqlite-only
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name",
    )
  )
    .map((t) => t.name)
    .filter((name) => !/^(search_index|cell_search)_/.test(name));
}
export async function tableColumns(table: string): Promise<string[]> {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) throw new Error(`Not a table name: ${table}`);
  if (isPostgres())
    return (
      await all<{ name: string }>(
        "SELECT column_name AS name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=? ORDER BY ordinal_position",
        table,
      )
    ).map((c) => c.name);
  return (await all<{ name: string }>(`PRAGMA table_info("${table}")`)).map((c) => c.name); // sqlite-only
}
// The columns of `table` with a foreign key to `target`.
export async function foreignKeyColumns(table: string, target: string): Promise<string[]> {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) throw new Error(`Not a table name: ${table}`);
  if (isPostgres())
    return (
      await all<{ name: string }>(
        `SELECT a.attname AS name FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
       WHERE c.contype='f' AND c.conrelid=to_regclass(?) AND c.confrelid=to_regclass(?)`,
        table,
        target,
      )
    ).map((c) => c.name);
  return (await all<{ table: string; from: string }>(`PRAGMA foreign_key_list("${table}")`)) // sqlite-only
    .filter((f) => f.table === target)
    .map((f) => f.from);
}
// The bytes each table takes, indexes included (SQLite: dbstat, when the
// build has it; PostgreSQL: pg_total_relation_size).
export async function tableSizes(): Promise<{ table: string; bytes: number }[]> {
  if (isPostgres())
    return all<{ table: string; bytes: number }>(
      `SELECT c.relname AS "table",pg_total_relation_size(c.oid) AS bytes FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname=current_schema() AND c.relkind='r'`,
    );
  try {
    return await all<{ table: string; bytes: number }>(
      // sqlite-only
      `SELECT s.tbl_name AS "table", SUM(d.pgsize) AS bytes
       FROM dbstat d JOIN sqlite_schema s ON s.name=d.name
       GROUP BY s.tbl_name`,
    );
  } catch {
    // dbstat missing: no breakdown.
    return [];
  }
}
// The most memory SQLite's page cache of this connection may take (its
// cache_size: negative = KiB, positive = pages) – node:sqlite does not say
// how much of it is in use. Null on PostgreSQL (the cache lives in the
// database server, not in this process).
export async function sqliteCacheBytes(): Promise<number | null> {
  if (isPostgres()) return null;
  try {
    const size = Number((await one<{ cache_size: number }>("PRAGMA cache_size"))?.cache_size); // sqlite-only
    if (!Number.isFinite(size)) return null;
    if (size < 0) return -size * 1024;
    return size * Number((await one<{ page_size: number }>("PRAGMA page_size"))?.page_size || 4096); // sqlite-only
  } catch {
    return null;
  }
}
// The size of the database (SQLite: the file and its write-ahead log;
// PostgreSQL: the tables of this instance's schema).
export async function databaseBytes(): Promise<number> {
  if (isPostgres()) return (await tableSizes()).reduce((n, t) => n + Number(t.bytes), 0);
  const dir = resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data");
  let bytes = 0;
  for (const name of ["flowplan.sqlite", "flowplan.sqlite-wal"])
    try {
      bytes += statSync(resolve(/*turbopackIgnore: true*/ dir, name)).size;
    } catch {}
  return bytes;
}
// The primary key's columns of a table (none: []).
export async function tableKey(table: string): Promise<string[]> {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) throw new Error(`Not a table name: ${table}`);
  if (isPostgres())
    return (
      await all<{ name: string }>(
        `SELECT a.attname AS name FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
       WHERE i.indrelid=to_regclass(?) AND i.indisprimary ORDER BY array_position(i.indkey::int2[],a.attnum)`,
        table,
      )
    ).map((c) => c.name);
  return (await all<{ name: string; pk: number }>(`PRAGMA table_info("${table}")`)) // sqlite-only
    .filter((c) => c.pk)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name);
}
// Serialises a check-then-write section with every other one of the same
// key until the transaction ends (docs/architecture/database.md,
// "Isolation"): SQLite has one writer at a time anyway; PostgreSQL runs
// READ COMMITTED and takes a transaction-scoped advisory lock. Keys name
// what is checked, e.g. `tags:<workspace>`. The same as tx(fn, { lock }).
export async function lockFor(key: string) {
  if (isPostgres() && inTransaction()) await one("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", key);
}
// Changes to who belongs to a workspace (members, guests, grants, accepted
// invitations) read and then write: they take turns per workspace. Inside a
// transaction; nothing to do on SQLite.
export const lockMembership = (workspaceId: string) => lockFor(`membership:${workspaceId}`);
// Lifts the per-connection limits (statement_timeout, lock_timeout,
// lib/db-driver/postgres.ts) for the rest of the current transaction: for
// work that is long by nature – data steps, snapshots, restores. Nothing
// to do on SQLite or outside a transaction.
export async function untimed() {
  if (!isPostgres() || !inTransaction()) return;
  await run("SET LOCAL statement_timeout=0");
  await run("SET LOCAL lock_timeout=0");
}
// The schema version of the database in use: SQLite's migrations (as run
// in this process), on PostgreSQL the version its schema was made for
// (flowplan_meta, written by ensurePostgresSchema). 0 when unknown.
export async function schemaVersion(): Promise<number> {
  if (isPostgres()) return Number((await one<{ value: string }>("SELECT value FROM flowplan_meta WHERE key='sqlite_schema'"))?.value || 0);
  db();
  return Number(globalDb.flowplanSchema || 0);
}
// Whether the caller runs inside a transaction.
export function inTransaction() {
  return !!currentTx();
}
// Runs `fn` in a savepoint of the current transaction (both databases:
// a failed statement on PostgreSQL spoils the transaction unless it ran in
// one); a throw rolls back to it and is passed on. Outside a transaction
// `fn` just runs. For writes whose failure is caught and ignored.
export async function inSavepoint<T>(fn: () => T | Promise<T>): Promise<T> {
  if (!inTransaction()) return fn();
  return database().tx(async () => fn());
}
// Text PostgreSQL cannot hold – a NUL character (SQLite stores it): a
// value the sender made up, never one Flowplan writes; a 400, not a 500.
export const isUnstorableText = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "22021" || code === "22P05";
};
// Refused only for the moment (PostgreSQL): somebody held the row for longer
// than lock_timeout, or two transactions waited for each other. The same
// work goes through a little later.
export const isLockFailure = (e: unknown) => /^(55P03|40P01|40001)$/.test(String((e as { code?: unknown } | null)?.code || ""));
const isUniqueViolation = (e: unknown) => {
  const error = e as { code?: string; message?: string } | null;
  return !!error && (error.code === "23505" || /UNIQUE constraint failed/.test(error.message || ""));
};
// `UPDATE <table> SET <set> WHERE <where>` that leaves the rows a unique
// key refuses as they are – what SQLite's UPDATE OR IGNORE does, on both
// databases: all rows at once, and only if that collides, row by row.
// Inside a transaction.
export async function updateIgnoringConflicts(table: string, set: string, where: string, setParams: Param[], whereParams: Param[]) {
  try {
    return Number((await inSavepoint(() => run(`UPDATE "${table}" SET ${set} WHERE ${where}`, ...setParams, ...whereParams))).changes);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
  const primary = await tableKey(table);
  const key = primary.length ? primary : await tableColumns(table);
  const list = key.map((k) => `"${k}"`).join(",");
  let changed = 0;
  for (const row of await all<Record<string, Param>>(`SELECT ${list} FROM "${table}" WHERE ${where}`, ...whereParams))
    try {
      changed += Number(
        (
          await inSavepoint(() =>
            run(`UPDATE "${table}" SET ${set} WHERE ${key.map((k) => `"${k}" IS NOT DISTINCT FROM ?`).join(" AND ")}`, ...setParams, ...key.map((k) => row[k])),
          )
        ).changes,
      );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  return changed;
}
type Param = string | number | null | Uint8Array;
export const id = () => randomUUID();
// Listeners of the activity log (lib/security-events.ts turns the
// security-relevant entries into security events); a listener never
// disturbs the write.
type AuditListener = (actor: string, action: string, resource: string, detail: string) => void;
// A function, not a constant: modules may register while this one is
// still being evaluated (import cycles). Keyed by name: the production
// build evaluates a module once per route bundle that includes it, and each
// copy registers again – the last one replaces the others, so an entry is
// handled once (not once per bundle: duplicated security events).
export function auditListeners() {
  const holder = globalThis as { flowplanAuditHandlers?: Map<string, AuditListener> };
  return (holder.flowplanAuditHandlers ??= new Map());
}
export function onAudit(name: string, listener: AuditListener) {
  auditListeners().set(name, listener);
}
// A worker thread (lib/worker-pool.ts) does not write: the audit entries
// of its job go back with the result, and the main thread writes them
// once the job has succeeded (writeAudits).
export type AuditEntry = [actor: string, action: string, resource: string, detail: string];
const auditHolder = globalThis as { flowplanAuditCollector?: AsyncLocalStorage<AuditEntry[]> };
const auditCollector = (auditHolder.flowplanAuditCollector ??= new AsyncLocalStorage<AuditEntry[]>());
export async function collectingAudits<T>(fn: () => Promise<T>): Promise<{ value: T; audits: AuditEntry[] }> {
  const audits: AuditEntry[] = [];
  const value = await auditCollector.run(audits, fn);
  return { value, audits };
}
export async function writeAudits(entries: readonly AuditEntry[]) {
  for (const [actor, action, resource, detail] of entries) await audit(actor, action, resource, detail);
}
export async function audit(
  actor: string,
  action: string,
  resource: string,
  detail = "",
) {
  const collected = readerThread() ? auditCollector.getStore() : undefined;
  if (collected) {
    collected.push([actor, action, resource, detail]);
    return;
  }
  await run(
    "INSERT INTO audit(id,actor_id,action,resource_id,detail) VALUES(?,?,?,?,?)",
    id(),
    actor,
    action,
    resource,
    detail,
  );
  for (const listener of auditListeners().values())
    try {
      listener(actor, action, resource, detail);
    } catch {}
}
// Runs `fn` in a transaction of the database (lib/db-driver: BEGIN
// IMMEDIATE on SQLite, READ COMMITTED on PostgreSQL); inside another one a
// savepoint. Every call made inside – also in helpers – takes part in it.
// The relation sync runs before the commit (with `actor`), the upload
// cleanup after it, onTransactionRollback() callbacks after a rollback.
export function transaction<T>(fn: () => T | Promise<T>, actor?: Identity): Promise<T> {
  return database().tx(async () => fn(), { actor });
}
// The bookkeeping of the drivers (lib/db-driver): a rollback outdates
// memoized reads and runs the rollback callbacks of the transaction; a
// transaction's time goes to the runtime metrics.
export function noteRollback(root?: { rollback?: (() => void)[] }) {
  noteWrite();
  if (!root) return;
  for (const cleanup of root.rollback ?? [])
    try {
      cleanup();
    } catch {
      /* preserve the original failure */
    }
  root.rollback = undefined;
}
export function noteTransaction(start: number) {
  if (runtimeMetricsOn) noteTransactionMetric(start);
}
// ---- Refusals that keep their bookkeeping ----
//
// A wrong PIN checked inside a command throws, and the throw rolls the
// command's transaction back – with the row that counted the failure and
// the alert to the owner, so the limit never filled up. Such a check throws
// refuseKeeping(error, writes) instead: inside transactionKeepingRefusals
// the work done so far is undone (a savepoint), the writes are made and
// committed, and then the error is passed on. The check's own lock goes
// with the savepoint (PostgreSQL releases locks of a rolled back
// subtransaction), so the caller names it in `locks`: taken before the
// savepoint, held until the writes are committed, parallel attempts see
// them. Outside a transaction the writes are made
// right away; inside another one they take part in it (and go with a
// rollback, as before).
type KeptWrite = [sql: string, ...params: Param[]];
const keptWrites = new WeakMap<object, KeptWrite[]>();
const keepingRoots = new WeakSet<object>();
export async function refuseKeeping(error: Error, ...writes: KeptWrite[]): Promise<never> {
  const scope = currentTx();
  if (scope && keepingRoots.has(scope.root)) {
    keptWrites.set(error, [...(keptWrites.get(error) ?? []), ...writes]);
    throw error;
  }
  for (const [statement, ...params] of writes) await run(statement, ...params);
  throw error;
}
export async function transactionKeepingRefusals<T>(fn: () => T | Promise<T>, actor?: Identity, locks: string[] = []): Promise<T> {
  let refusal: { error: unknown } | null = null;
  const value = await transaction(async () => {
    const scope = currentTx();
    // Only the outermost transaction can commit the writes.
    if (scope && scope.depth === 0) keepingRoots.add(scope.root);
    for (const key of locks) await lockFor(key);
    try {
      return await database().tx(async () => fn());
    } catch (error) {
      const writes = error && typeof error === "object" ? keptWrites.get(error) : undefined;
      if (!writes) throw error;
      for (const [statement, ...params] of writes) await run(statement, ...params);
      refusal = { error };
      return undefined as T;
    }
  }, actor);
  if (refusal) throw (refusal as { error: unknown }).error;
  return value;
}
// Undoes something outside the database (a written upload) when the
// current transaction rolls back.
export function onTransactionRollback(cleanup: () => void) {
  const scope = currentTx();
  if (!scope) throw new Error("No active transaction");
  (scope.root.rollback ??= []).push(cleanup);
}
