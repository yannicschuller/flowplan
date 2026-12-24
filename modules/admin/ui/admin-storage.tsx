"use client";
// Administration → Speicher & Sicherung: what is stored where – the local
// database and files, the S3 bucket – as stacked bars with their parts, and
// the counts of everything in the instance (/api/admin/storage).
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { ArrowClockwise } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import type { StorageOverview } from "@/modules/admin/storage-overview";
import { cn } from "@/modules/ui/cn";
import { STORAGE_PARTS } from "./admin-parts";

// The parts' colours come from the theme (STORAGE_PARTS, #713): ten, then they repeat.
const PART_COLORS = STORAGE_PARTS.length;
// The stacked bar and its legend (Tailwind, unit U4+).
const BAR = "flex h-2.5 rounded-[62.4375rem] overflow-hidden bg-hover gap-0.5";
const BAR_PART = "block h-full [transition:width_0.4s_var(--ease-out,ease)]";
const LEGEND_ITEM = "display-grid grid-cols-[0.625rem_1fr_auto_auto] items-center gap-2 text-sm-plus";
// The counts: a grid of tiles parted by 1px lines (the background through
// the gap); the last thing in its group, it takes the group's round corners.
const COUNTS =
  "display-grid grid-cols-[repeat(auto-fill,minmax(9.375rem,1fr))] gap-px m-0 border-t border-t-border bg-border [.setting-group_&:last-child]:rounded-b-[0.875rem] [.setting-group_&:last-child]:overflow-hidden";
export function bytes(value: number) {
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = value / 1024,
    i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString(LOCALE_TAG, { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}
const number = (n: number) => n.toLocaleString(LOCALE_TAG);

// /api/admin/storage, loaded when the section opens; `load` checks again.
export function useStorageOverview(onError: (message: string) => void) {
  const query = usePanelQuery(["admin-storage"], async (signal) => {
    try {
      return await api<StorageOverview>("/api/admin/storage", undefined, {}, signal);
    } catch (error) {
      if (!signal.aborted) onError(error instanceof Error ? error.message : String(error));
      throw error;
    }
  });
  return { data: query.isError ? null : query.data ?? null, busy: query.isFetching, load: query.refetch };
}

// The server names the parts in German (modules/admin/storage-overview.ts); they are
// shown in the page's language here (#121).
function partLabel(t: Awaited<ReturnType<typeof useT>>, label: string): string {
  switch (label) {
    case "Dokumente": return t("Dokumente", "Documents");
    case "Datenbanken und Einträge": return t("Datenbanken und Einträge", "Databases and records");
    case "Whiteboards": return t("Whiteboards", "Whiteboards");
    case "Versionen": return t("Versionen", "Versions");
    case "Kommentare": return t("Kommentare", "Comments");
    case "Suchindex und Texterkennung": return t("Suchindex und Texterkennung", "Search index and text recognition");
    case "Vorlagen": return t("Vorlagen", "Templates");
    case "Profilbilder": return t("Profilbilder", "Profile pictures");
    case "Protokoll und Benachrichtigungen": return t("Protokoll und Benachrichtigungen", "Log and notifications");
    case "Konten, Rechte und Verwaltung": return t("Konten, Rechte und Verwaltung", "Accounts, permissions and administration");
    case "Bilder": return t("Bilder", "Images");
    case "Videos": return t("Videos", "Videos");
    case "Audio": return t("Audio", "Audio");
    case "Dokumente (PDF, Office, Text)": return t("Dokumente (PDF, Office, Text)", "Documents (PDF, Office, text)");
    case "Sonstige Dateien": return t("Sonstige Dateien", "Other files");
    default: return label;
  }
}

// A stacked bar with its legend: shares of a total.
function Breakdown({
  parts,
  label,
}: {
  parts: { key: string; label: string; bytes: number; files?: number; tables?: { table: string; bytes: number }[] }[];
  label: string;
}) {
  const t = useT();
  const total = parts.reduce((sum, p) => sum + p.bytes, 0);
  const shown = parts.filter((p) => p.bytes > 0).map((p) => ({ ...p, label: partLabel(t, p.label) }));
  return (
    <div className="display-grid gap-2">
      <div className={BAR} role="img" aria-label={`${label}: ${shown.map((p) => `${p.label} ${bytes(p.bytes)}`).join(", ") || t("leer", "empty")}`}>
        {shown.map((p, i) => (
          <span
            key={p.key}
            title={`${p.label}: ${bytes(p.bytes)}`}
            className={cn(BAR_PART, STORAGE_PARTS[i % PART_COLORS])}
            style={{ width: `${Math.max(1, (p.bytes / Math.max(1, total)) * 100)}%` }}
          />
        ))}
      </div>
      <ul className="list-none m-0 p-0 display-grid gap-1">
        {shown.length ? (
          shown.map((p, i) => (
            <li key={p.key} className={LEGEND_ITEM}>
              <i className={cn("size-2.5 rounded-[0.1875rem]", STORAGE_PARTS[i % PART_COLORS])} />
              <span>{p.label}</span>
              {p.files !== undefined && (
                <small className="text-muted-foreground tabular-nums">
                  {number(p.files)} {t("Dateien", "Files")}
                </small>
              )}
              <strong className="font-[550] tabular-nums min-w-16 text-right">{bytes(p.bytes)}</strong>
            </li>
          ))
        ) : (
          <li className={cn(LEGEND_ITEM, "block text-muted-foreground")}>{t("Noch nichts gespeichert", "Nothing stored yet")}</li>
        )}
      </ul>
      {shown
        .filter((p) => p.tables?.length)
        .map((p) => (
          <details key={`${p.key}-tables`} className="mt-2 text-sm-plus">
            <summary className="cursor-pointer text-muted-foreground">{t("Größte Tabellen in „{group}“", "Largest tables in “{group}”").replace("{group}", p.label)}</summary>
            <ul className="list-none m-0 mt-1.5 pl-4.5 display-grid gap-1">
              {p.tables!.map((row) => (
                <li key={row.table} className="display-grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-sm-plus">
                  <code className="text-sm wrap-anywhere">{row.table}</code>
                  <strong className="font-[550] tabular-nums min-w-16 text-right">{bytes(row.bytes)}</strong>
                </li>
              ))}
            </ul>
          </details>
        ))}
    </div>
  );
}

export function StorageUsage({ storage }: { storage: Awaited<ReturnType<typeof useStorageOverview>> }) {
  const t = useT();
  const { data, busy, load } = storage;
  const refresh = (
    <button type="button" className="button compact" onClick={() => load()} disabled={busy}>
      <ArrowClockwise size={15} className={busy ? "spin" : undefined} aria-hidden />
      {busy ? t("Prüfe …", "Checking …") : t("Neu berechnen", "Recalculate")}
    </button>
  );
  if (!data)
    return (
      <SettingGroup id="usage" title={t("Belegung", "Usage")} actions={refresh}>
        <SettingRow label={t("Speicher wird geprüft …", "Checking storage …")}>
          <span />
        </SettingRow>
      </SettingGroup>
    );
  const s3 = data.objectStorage;
  const local = data.local.databaseBytes + data.local.uploads.bytes;
  const remote = s3.enabled && s3.reachable && s3.uploads ? s3.uploads.bytes + (s3.backup?.bytes || 0) + (s3.other?.bytes || 0) : null;
  return (
    <SettingGroup
      id="usage"
      title={t("Belegung", "Usage")}
      description={
        remote !== null ? t(`Lokal ${bytes(local)} · im Bucket ${bytes(remote)}`, `Local ${bytes(local)} · in the bucket ${bytes(remote)}`) : t(`Lokal ${bytes(local)}`, `Local ${bytes(local)}`)
      }
      actions={refresh}
    >
      <SettingRow wide label={t("SQLite-Datenbank", "SQLite database")} description={bytes(data.local.databaseBytes)}>
        <Breakdown parts={data.local.database} label={t("Aufteilung der Datenbank", "Database breakdown")} />
      </SettingRow>
      <SettingRow wide label={t("Hochgeladene Dateien", "Uploaded files")} description={`${bytes(data.local.uploads.bytes)} · ${number(data.local.uploads.files)} ${t("Dateien", "Files")}`}>
        <Breakdown parts={data.local.uploads.byType} label={t("Dateien nach Art", "Files by kind")} />
        <p className="muted">
          {data.local.uploads.versions.files
            ? t(
                `Davon frühere Versionen: ${bytes(data.local.uploads.versions.bytes)} in ${number(data.local.uploads.versions.files)} Dateien.`,
                `Of these, earlier versions: ${bytes(data.local.uploads.versions.bytes)} in ${number(data.local.uploads.versions.files)} files.`,
              )
            : t("Davon frühere Versionen: keine.", "Of these, earlier versions: none.")}{" "}
          <a href="#settings/instance/limits">{t("Grenzen ändern", "Change the limits")}</a>
        </p>
      </SettingRow>
      {s3.enabled && s3.cache && (
        <SettingRow
          label={t("Lokaler Zwischenspeicher", "Local cache")}
          description={
            s3.cache.limitBytes
              ? t(
                  `Die Dateien liegen im Bucket; lokal bleiben die zuletzt benutzten, bis zu ${bytes(s3.cache.limitBytes)} (S3_LOCAL_CACHE). Fehlt eine Datei, holt K-Note sie beim Aufruf aus dem Bucket.`,
                  `The files are in the bucket; the most recently used stay local, up to ${bytes(s3.cache.limitBytes)} (S3_LOCAL_CACHE). A missing file is fetched from the bucket when it is opened.`,
                )
              : t("Die Dateien liegen im Bucket; lokal bleiben die benutzten, ohne Grenze.", "The files are in the bucket; the ones in use stay local, without a limit.")
          }
        >
          <span>
            {s3.cache.limitBytes
              ? t(`${bytes(s3.cache.bytes)} von ${bytes(s3.cache.limitBytes)} lokal`, `${bytes(s3.cache.bytes)} of ${bytes(s3.cache.limitBytes)} local`)
              : t(`${bytes(s3.cache.bytes)} lokal`, `${bytes(s3.cache.bytes)} local`)}
            {" · "}
            {t(
              `${number(s3.cache.onlyInBucketFiles)} Dateien (${bytes(s3.cache.onlyInBucketBytes)}) nur im Bucket`,
              `${number(s3.cache.onlyInBucketFiles)} files (${bytes(s3.cache.onlyInBucketBytes)}) only in the bucket`,
            )}
          </span>
        </SettingRow>
      )}
      {s3.enabled && s3.reachable && s3.uploads && (
        <SettingRow
          wide
          label={t("Im S3-Bucket", "In the S3 bucket")}
          description={`${t("Dateien", "Files")} ${bytes(s3.uploads.bytes)} · ${number(s3.uploads.objects)} · ${t("Datenbanksicherung (Litestream)", "Database backup (Litestream)")} ${bytes(s3.backup?.bytes || 0)}${s3.partial ? ` · ${t("Mehr als 50 000 Objekte – Werte unvollständig.", "More than 50,000 objects – values incomplete.")}` : ""}`}
        >
          <Breakdown parts={s3.uploads.byType} label={t("Dateien im Bucket nach Art", "Files in the bucket by kind")} />
        </SettingRow>
      )}
    </SettingGroup>
  );
}

// Everything the instance holds, counted.
export function StorageCounts({ data }: { data: StorageOverview }) {
  const t = useT();
  const c = data.counts;
  const rows: [string, number | string][] = [
    [t("Arbeitsbereiche", "Workspaces"), c.workspaces],
    [t("Bereiche", "Spaces"), c.spaces],
    [t("Dokumente", "Documents"), c.documents],
    [t("Datenbanken", "Databases"), c.databases],
    [t("Datensätze", "Records"), c.rows],
    [t("Whiteboards", "Whiteboards"), c.whiteboards],
    [t("Journale", "Journals"), t(`${number(c.journals)} · ${number(c.journalDays)} Tage`, `${number(c.journals)} · ${number(c.journalDays)} days`)],
    [t("Dateien", "Files"), c.files],
    [t("Kommentare", "Comments"), c.comments],
    [t("Versionen", "Versions"), c.versions],
    [t("Vorlagen", "Templates"), c.templates],
    [t("Im Papierkorb", "In trash"), c.trashedPages],
    [t("Gastlinks", "Guest links"), c.shareLinks],
    [t("Veröffentlicht", "Published"), c.publications],
    [t("Aktive Formulare", "Active forms"), c.forms],
    [t("Benutzer", "Users"), `${number(c.users)}${c.disabledUsers ? t(` · ${number(c.disabledUsers)} deaktiviert`, ` · ${number(c.disabledUsers)} disabled`) : ""}`],
    [t("Aktive Sitzungen", "Active sessions"), c.sessions],
  ];
  return (
    <SettingGroup id="contents" title={t("Inhalte", "Content")} description={t("Was in der Instanz liegt, gezählt.", "What the instance holds, counted.")}>
      <dl className={COUNTS}>
        {rows.map(([label, value]) => (
          <div key={label} className="display-grid gap-0.5 py-3 px-5.5 bg-background admin-main-narrow:py-2.5 admin-main-narrow:px-4">
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="m-0 text-lg font-semibold tabular-nums">{value.toLocaleString(LOCALE_TAG)}</dd>
          </div>
        ))}
      </dl>
    </SettingGroup>
  );
}
