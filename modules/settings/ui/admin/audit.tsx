"use client";
// Administration → Aktivitätsprotokoll: the latest changes, filtered by
// person, kind and text, as a table (a list on phones), and the export of any
// period as CSV or JSON.
import { useState, useMemo } from "react";
import { DownloadSimple, ListChecks, MagnifyingGlass } from "@phosphor-icons/react";
import { DatePart } from "@/modules/ui/ui/date-part";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, ResponsiveTable } from "@/modules/ui/ui/form-primitives";
import { useAdminData } from "../admin-context";
import { AdminLoading } from "../shell";
import { AdminStatus } from "./parts";
import { auditTime } from "./format";

const PAGE = 25;
const DAY = 86_400_000;
const parse = (value: string) => Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`);

export default function AuditSection() {
  const t = useT();
  const unconfirmedLabels = {
    "admin.markUnconfirmed": t("Zur Löschung vorgemerkt (E-Mail unbestätigt)", "Marked for deletion (e-mail unconfirmed)"),
    "user.unconfirmedMarked": t("Automatisch zur Löschung vorgemerkt (E-Mail unbestätigt)", "Automatically marked for deletion (e-mail unconfirmed)"),
    "admin.cancelUnconfirmedDeletion": t("Vorgemerkte Löschung abgebrochen", "Pending deletion cancelled"),
    "user.unconfirmedConfirmed": t("Adresse bestätigt, Löschung abgewendet", "Address confirmed, deletion averted"),
    "user.unconfirmedDeleted": t("Gelöscht (E-Mail unbestätigt)", "Deleted (e-mail unconfirmed)"),
    // An administrator vouched for the address (#1600).
    "admin.confirmEmail": t("E-Mail-Adresse als bestätigt markiert", "E-mail address marked as confirmed"),
    // Someone else's name changed (#975): with both names.
    "admin.changeName": t("Name geändert (Administration)", "Name changed (administrators)"),
    "member.changeName": t("Name geändert (Eigentümer des Arbeitsbereichs)", "Name changed (workspace owner)"),
  };
  const hasLabel = (action: string): action is keyof typeof unconfirmedLabels => action in unconfirmedLabels;
  const { data } = useAdminData("base", "audit");
  const [query, setQuery] = useState(""),
    [person, setPerson] = useState(""),
    [kind, setKind] = useState(""),
    [limit, setLimit] = useState(PAGE);
  const entries = useMemo(() => data?.audit ?? [], [data?.audit]);
  const people = useMemo(() => [...new Set(entries.map((a) => a.name || ""))].sort((a, b) => a.localeCompare(b)), [entries]);
  // "page.update" → "page": the kinds of change that occur.
  const kinds = useMemo(() => [...new Set(entries.map((a) => a.action.split(".")[0]))].sort(), [entries]);
  if (!data) return <AdminLoading />;
  const needle = query.trim().toLocaleLowerCase();
  const shown = entries.filter(
    (a) =>
      (!person || (a.name || "") === person) &&
      (!kind || a.action.split(".")[0] === kind) &&
      (!needle || `${a.name || t("System", "System")} ${a.action} ${a.resource_id}`.toLocaleLowerCase().includes(needle)),
  );
  const day = entries.filter((a) => Date.now() - parse(a.created_at) < DAY).length;
  const filtered = !!(needle || person || kind);
  return (
    <>
      <AdminStatus
        items={[
          {
            tone: "info",
            label: day === 1 ? t("1 Änderung in 24 Stunden", "1 change in 24 hours") : t(`${day} Änderungen in 24 Stunden`, `${day} changes in 24 hours`),
          },
        ]}
      >
        {t(`Hier stehen die letzten ${entries.length} Einträge; ältere enthält der Export.`, `The latest ${entries.length} entries are shown here; the export holds older ones.`)}
      </AdminStatus>
      <section className="admin-list-card" aria-labelledby="admin-audit-title">
        <header className="admin-users-head flex flex-wrap items-center justify-between gap-[theme(--spacing-fixed-10)_theme(--spacing-fixed-16)]">
          <h2 id="admin-audit-title">
            {t("Letzte Änderungen", "Latest changes")} <span className="muted">· {filtered ? `${shown.length} / ${entries.length}` : entries.length}</span>
          </h2>
        </header>
        <div className="admin-filters flex flex-wrap items-center gap-fixed-8" role="group" aria-label={t("Filter", "Filter||noun")}>
          <span className="admin-search inline-flex items-center gap-fixed-8 p-[0_theme(--spacing-fixed-10)] [background:var(--bg)] text-muted-foreground">
            <MagnifyingGlass size={16} aria-hidden />
            <input
              type="search"
              aria-label={t("Protokoll durchsuchen", "Search the log")}
              placeholder={t("Person, Aktion oder Kennung …", "Person, action or id …")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </span>
          <Select aria-label={t("Person", "Person")} value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">{t("Alle Personen", "Everyone")}</option>
            {people.map((p) => (
              <option key={p || "system"} value={p}>
                {p || t("System", "System")}
              </option>
            ))}
          </Select>
          <Select aria-label={t("Art", "Kind")} value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">{t("Alle Arten", "All kinds")}</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </Select>
          {filtered && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setQuery("");
                setPerson("");
                setKind("");
              }}
            >
              {t("Filter zurücksetzen", "Reset filters")}
            </button>
          )}
        </div>
        <ResponsiveTable
          label={t("Aktivitätsprotokoll", "Activity log")}
          rows={shown.slice(0, limit)}
          rowKey={(a) => a.id}
          empty={
            <EmptyState icon={<ListChecks size={18} />} title={filtered ? t("Keine passenden Einträge", "No matching entries") : t("Noch keine Einträge", "No entries yet")}>
              {filtered ? t("Ändere die Suche oder die Filter.", "Change the search or the filters.") : undefined}
            </EmptyState>
          }
          columns={[
            {
              key: "action",
              header: t("Aktion", "Action"),
              primary: true,
              render: (a) =>
                // An account an administrator created (#433): with its address.
                a.action === "admin.createAccount" ? (
                  <span className="admin-break wrap-anywhere [word-break:break-word]">
                    {t("Konto erstellt", "Account created")}: {a.detail} <code>{a.action}</code>
                  </span>
                ) : hasLabel(a.action) && unconfirmedLabels[a.action] ? (
                  // Accounts with an unconfirmed address (#436): each step with its account.
                  <span className="admin-break wrap-anywhere [word-break:break-word]">
                    {unconfirmedLabels[a.action]}
                    {a.detail ? `: ${a.detail}` : ""} <code>{a.action}</code>
                  </span>
                ) : (
                  <code className="admin-break wrap-anywhere [word-break:break-word]">{a.action}</code>
                ),
            },
            {
              key: "who",
              header: t("Person", "Person"),
              render: (a) => a.name || t("System", "System"),
            },
            {
              key: "when",
              header: t("Zeitpunkt", "Time||moment"),
              render: (a) => <span className="admin-nowrap whitespace-nowrap">{auditTime(a.created_at)}</span>,
            },
            {
              key: "resource",
              header: t("Ressource", "Resource"),
              hideOnPhone: true,
              render: (a) => <small title={a.resource_id}>{a.resource_id.slice(0, 8)}</small>,
            },
          ]}
        />
        {shown.length > limit && (
          <div className="admin-more flex justify-center p-fixed-12 [border-top:theme(--spacing-fixed-1)_solid_var(--border)]">
            <button type="button" className="button" onClick={() => setLimit(limit + PAGE)}>
              {t(`Weitere anzeigen (${shown.length - limit})`, `Show more (${shown.length - limit})`)}
            </button>
          </div>
        )}
      </section>
      <AuditExport />
    </>
  );
}

// The whole log for a period (UTC days, as stored) as CSV (semicolons, for
// Excel) or JSON.
function AuditExport() {
  const t = useT();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const href = (format: "csv" | "json") => {
    const params = new URLSearchParams({ export: "audit", format });
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return `/api/admin/operations?${params}`;
  };
  return (
    <SettingGroup
      id="export"
      title={t("Exportieren", "Export")}
      description={t("Das ganze Protokoll eines Zeitraums. Leer = von Anfang an bzw. bis heute.", "The whole log of a period. Empty = from the start or until today.")}
    >
      <SettingRow id="audit-from" label={t("Von (UTC)", "From (UTC)")}>
        <DatePart id="audit-from" className="control-md" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
      </SettingRow>
      <SettingRow id="audit-to" label={t("Bis (UTC)", "To (UTC)")}>
        <DatePart id="audit-to" className="control-md" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
      </SettingRow>
      <SettingRow label={t("Format", "Format")} description={t("CSV mit Semikolons (für Excel) oder JSON.", "CSV with semicolons (for Excel) or JSON.")}>
        <a className="button" href={href("csv")} download>
          <DownloadSimple size={16} aria-hidden /> CSV
        </a>
        <a className="button" href={href("json")} download>
          <DownloadSimple size={16} aria-hidden /> JSON
        </a>
      </SettingRow>
    </SettingGroup>
  );
}
