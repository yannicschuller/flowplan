"use client";
import { formatDateTime } from "@/modules/ui/clock";
import { useCallback, useMemo, useState } from "react";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { errorMessage } from "@/modules/platform/error-message";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { ArrowsClockwise, GithubLogo, Plus } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { ISSUE_PROVIDER_NAMES, IssueProviderLogo } from "./issue-provider";
import type { IssueProvider as Provider } from "@/modules/shared/issue-types";
import type { IssueSyncConfig as Config } from "@/modules/database-model/issue-sync-config";
import type { MapState } from "../issue-connections";
import { Select } from "@/modules/ui/ui/select";
import { ApiError, api, Modal } from "@/modules/ui/ui/ui";
import { SettingGroup, SettingRow, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { CONTROL, EmptyState, ResponsiveTable, StatusBadge, type Column } from "@/modules/ui/ui/form-primitives";
import { serverMessage } from "@/modules/i18n/server-message";
import { pageLocationHash, parsePageLocation } from "@/modules/ui/page-location";
import { completeStatusMap, ISSUE_FIELD_TYPES, ISSUE_FIELDS, type IssueField, type StatusEntry } from "@/modules/issues/issue-sync-mapping";
import type { Database, Field, Page } from "@/modules/shared/types";
import { recordPart } from "@/modules/databases/record-context-client";

// GitHub/GitLab/Forgejo issue sync of a database (modules/issues/issue-sync.ts): the
// entry in the "…" menu, the mapping dialog with the sync status, and the
// "GitHub #123" chip on records.

type Status = {
  manage: boolean;
  connections: { id: string; provider: Provider; baseUrl: string; repo: string }[];
  map: { connectionId: string; provider: Provider; repo: string; config: Config; state: MapState; links: number } | null;
};
// The database a repository is already synced with (409), when the person may open it.
type Taken = { id: string; title: string } | null;
const OPEN_EVENT = "flowplan:issue-sync";

// The dialog's cards as in the settings (#1184).
const DIALOG = "display-grid gap-4 [&>p]:m-0 [&_.setting-group]:mb-0 [&_.modal-actions]:mt-0 [&_.setting-control>svg]:flex-none";
// The mapping tables; on phones each line is a small card (the dialog is
// outside the main container the settings tables answer to).
const MAPPING = [
  "min-w-0 [&_.responsive-table_tr:last-child_td]:border-b-0 [&_.responsive-table_td.end_.button]:whitespace-nowrap",
  "max-[43.75rem]:[&_.responsive-table_thead]:hidden max-[43.75rem]:[&_.responsive-table]:block max-[43.75rem]:[&_.responsive-table_tbody]:block",
  "max-[43.75rem]:[&_.responsive-table_tr]:display-grid max-[43.75rem]:[&_.responsive-table_tr]:gap-1.5 max-[43.75rem]:[&_.responsive-table_tr]:py-2.5 max-[43.75rem]:[&_.responsive-table_tr]:border-b max-[43.75rem]:[&_.responsive-table_tr]:border-b-border max-[43.75rem]:[&_.responsive-table_tr:last-child]:border-b-0",
  "max-[43.75rem]:[&_.responsive-table_td]:block max-[43.75rem]:[&_.responsive-table_td]:p-0 max-[43.75rem]:[&_.responsive-table_td]:border-0 max-[43.75rem]:[&_.responsive-table_td]:text-left",
  "max-[43.75rem]:[&_.responsive-table_td[data-label]]:display-grid max-[43.75rem]:[&_.responsive-table_td[data-label]]:grid-cols-[minmax(0,1fr)] max-[43.75rem]:[&_.responsive-table_td[data-label]]:gap-0.75",
  "max-[43.75rem]:[&_.responsive-table_td[data-label]]:before:content-[attr(data-label)] max-[43.75rem]:[&_.responsive-table_td[data-label]]:before:text-muted-foreground max-[43.75rem]:[&_.responsive-table_td[data-label]]:before:text-xs-plus",
  "max-[43.75rem]:[&_.responsive-table_td[data-label='']]:before:content-none max-[43.75rem]:[&_:is(.control-sm,.control-md,.control-lg)]:w-full",
].join(" ");

// One line in the "…" menu of a database.
export function IssueSyncMenuItem({ pageId }: { pageId: string }) {
  const t = useT();
  return (
    <Dropdown.Item className="dropdown-item" onSelect={() => window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: pageId }))}>
      <GithubLogo />
      <span>{t("Issues synchronisieren", "Sync issues")}</span>
    </Dropdown.Item>
  );
}

// A new mapping: the title, the record's document and the first property
// of each fitting type; the status mapping is suggested (completeStatusMap).
function defaults(fields: Field[]): Config {
  const of = (type: string) => fields.find((f) => f.type === type)?.id || "";
  const status = fields.find((f) => f.type === "select");
  return {
    direction: "both",
    title: fields[0]?.id || "",
    body: "@document",
    status: status ? { field: status.id, map: [] } : null,
    labels: of("multiselect"),
    assignee: of("person"),
    milestone: "",
    number: "",
    url: "",
    comments: { pull: true, push: false },
    importExisting: false,
  };
}
// The field a mapping key points at ("" when none).
const mapped = (config: Config, key: IssueField) => (key === "status" ? config.status?.field || "" : key === "body" && config.body === "@document" ? "@document" : config[key]);

// The dialog: opened from the menu item (or "&issueSync=1" in the address),
// mounted once next to the menu. Cards as in the settings: connection,
// mapping, sync options, status.
type DialogProps = { page: Page; database: Database; editable: boolean };
export function IssueSyncDialog(props: DialogProps) {
  const [open, setOpen] = useState(false);
  const pageId = props.page.id;
  useWindowListener(OPEN_EVENT, (event) => {
    if ("detail" in event && event.detail === pageId) setOpen(true);
  });
  // "&issueSync=1" (#1184, the link of "schon mit … verbunden"): open,
  // and the parameter leaves the address.
  const fromAddress = useCallback(() => {
    const target = parsePageLocation(location.hash);
    if (target?.pageId !== pageId || !target.issueSync) return;
    history.replaceState(null, "", `${location.pathname}${location.search}${pageLocationHash({ pageId })}`);
    setOpen(true);
  }, [pageId]);
  useWindowListener("hashchange", fromAddress);
  useSubscription(() => {
    fromAddress();
    return () => {};
  }, [fromAddress]);
  return <PageIssueDialog key={pageId} {...props} open={open} onClose={() => setOpen(false)} />;
}

function PageIssueDialog({ page, database, editable, open, onClose }: DialogProps & { open: boolean; onClose: () => void }) {
  const t = useT();
  const [status, setStatus] = useState<Status | null>(null);
  const [connectionId, setConnectionId] = useState("");
  const [repo, setRepo] = useState("");
  // The repository whose labels are loaded (the field's value once left).
  const [labelRepo, setLabelRepo] = useState("");
  const [labels, setLabels] = useState<string[]>([]);
  const [config, setConfig] = useState<Config>(() => defaults(database.fields));
  // Properties created here, until the database shows them.
  const [added, setAdded] = useState<Field[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [taken, setTaken] = useState<Taken>(null);
  const fields = useMemo(() => [...database.fields, ...added.filter((a) => !database.fields.some((f) => f.id === a.id))], [database.fields, added]);
  const request = useCallback(
    (signal?: AbortSignal) => api<Status>(`/api/issue-sync?page=${page.id}`, undefined, {}, signal),
    [page.id],
  );
  const loadWhenOpen = useCallback(
    (signal: AbortSignal): Promise<Status | undefined> => (open ? request(signal) : Promise.resolve(undefined)),
    [open, request],
  );
  const applyStatus = (next: Status) => {
    setStatus(next);
    if (next.map) {
      setConnectionId(next.map.connectionId);
      setRepo(next.map.repo);
      setLabelRepo(next.map.repo);
      setConfig({ ...defaults(fields), ...next.map.config });
    } else if (next.connections[0] && !connectionId) {
      setConnectionId(next.connections[0].id);
      setRepo(next.connections[0].repo);
      setLabelRepo(next.connections[0].repo);
    }
  };
  useAbortableTask(loadWhenOpen, {
    onStart: () => {
      setTaken(null);
      setMessage("");
    },
    onSuccess: (next) => {
      if (next !== undefined) applyStatus(next);
    },
    onError: (error) => setMessage(error.message),
  });
  // The repository's labels: the suggested labels of the statuses in between.
  const manage = !!status?.manage;
  const loadLabels = useCallback(
    (signal: AbortSignal): Promise<string[]> =>
      open && manage && connectionId
        ? api<{ labels: string[] }>("/api/issue-sync", { op: "labels", pageId: page.id, connectionId, repo: labelRepo.trim() || undefined }, {}, signal).then((answer) => answer.labels)
        : Promise.resolve([]),
    [open, manage, connectionId, labelRepo, page.id],
  );
  useAbortableTask(loadLabels, { onSuccess: setLabels, onError: () => setLabels([]) });
  const work = async <Result,>(fn: () => Promise<Result>) => {
    setBusy(true);
    setMessage("");
    setTaken(null);
    try {
      await fn();
      applyStatus(await request());
    } catch (error) {
      // Already synced with another database: named and linked when the person may open it.
      // Anyone else gets the neutral message alone.
      const other = error instanceof ApiError && error.status === 409 ? error.data?.database : undefined;
      const otherId = other && typeof other === "object" && !Array.isArray(other) ? other.id : undefined;
      const otherTitle = other && typeof other === "object" && !Array.isArray(other) ? other.title : undefined;
      if (typeof otherId === "string" && otherId && typeof otherTitle === "string") setTaken({ id: otherId, title: otherTitle });
      else setMessage(errorMessage(error) ?? "");
    }
    setBusy(false);
  };
  const done = database.settings?.done || null;
  const statusField = fields.find((f) => f.id === config.status?.field);
  // What the table shows and the save sends: the stored entries, the suggestion for the others.
  const statusMap = statusField && config.status ? completeStatusMap(statusField, config.status.map, labels, done) : [];
  const setEntry = (value: string, patch: Partial<StatusEntry>) => {
    if (!config.status) return;
    setConfig({ ...config, status: { ...config.status, map: statusMap.map((m) => (m.value === value ? { ...m, ...patch } : m)) } });
  };
  const setKey = (key: IssueField, id: string) => {
    if (key === "status") setConfig({ ...config, status: id ? { field: id, map: [] } : null });
    else setConfig({ ...config, [key]: id });
  };
  const disabled = busy || !manage;
  const when = (at?: number) => (at ? formatDateTime(new Date(at), LOCALE_TAG) : t("noch nie", "never"));
  const state = status?.map?.state;
  const connection = status?.connections.find((c) => c.id === connectionId);
  const canCreate = manage && editable && !!status?.connections.length;
  const missing = ISSUE_FIELDS.filter((key) => !mapped(config, key));
  // The issue fields: their name, what fits, and the name of a new property.
  const rows: { key: IssueField; label: string; hint: string; create: string }[] = [
    { key: "title", label: t("Titel", "Title"), hint: t("Text", "Text"), create: t("Titel", "Title") },
    { key: "body", label: t("Beschreibung", "Description"), hint: t("Text (Markdown) oder das Dokument des Eintrags", "Text (Markdown) or the record's document"), create: t("Beschreibung", "Description") },
    { key: "status", label: t("Offen / geschlossen", "Open / closed"), hint: t("Auswahl", "Select||property type"), create: t("Status", "Status") },
    { key: "labels", label: t("Labels", "Labels"), hint: t("Mehrfachauswahl", "Multi-select"), create: t("Labels", "Labels") },
    { key: "assignee", label: t("Zuständige", "Assignees"), hint: t("Person", "Person"), create: t("Zuständig", "Assignees") },
    { key: "milestone", label: t("Fälligkeit des Meilensteins", "Milestone due date"), hint: t("Datum", "Date"), create: t("Meilenstein fällig", "Milestone due") },
    { key: "number", label: t("Issue-Nummer", "Issue number"), hint: t("Zahl, nur lesen", "Number, read-only"), create: t("Issue-Nummer", "Issue number") },
    { key: "url", label: t("Issue-Adresse", "Issue address"), hint: t("URL, nur lesen", "URL, read-only"), create: t("Issue-Adresse", "Issue address") },
  ];
  // "Eigenschaft anlegen" / "Alle fehlenden anlegen": created on the
  // server with the property dialog's checks, then mapped here.
  const create = (keys: IssueField[]) =>
    work(async () => {
      const answer = await api<{ fields: Partial<Record<IssueField, string>>; properties: Field[]; status: { field: string; map: StatusEntry[] } | null }>("/api/issue-sync", {
        op: "createFields",
        pageId: page.id,
        connectionId: connectionId || undefined,
        repo: repo.trim() || undefined,
        fields: keys,
        names: Object.fromEntries(rows.filter((r) => keys.includes(r.key)).map((r) => [r.key, r.create])),
        states: { open: t("Offen", "Open||status"), closed: t("Geschlossen", "Closed") },
      });
      setAdded((list) => [...list, ...answer.properties]);
      setConfig((current) => {
        const next = { ...current };
        for (const key of keys) {
          const id = answer.fields[key];
          if (!id) continue;
          if (key === "status") next.status = answer.status || { field: id, map: [] };
          else next[key] = id;
        }
        return next;
      });
    });
  const choose = (key: IssueField) => {
    const types = ISSUE_FIELD_TYPES[key];
    const value = mapped(config, key);
    const label = rows.find((r) => r.key === key)?.label;
    return (
      <Select className={CONTROL.md} value={value} onChange={(e) => setKey(key, e.target.value)} disabled={disabled} aria-label={label}>
        <option value="">{t("– nicht zuordnen –", "– not mapped –")}</option>
        {key === "body" && <option value="@document">{t("Dokument des Eintrags", "The record's document")}</option>}
        {fields
          .filter((f) => types.includes(f.type))
          .map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
      </Select>
    );
  };
  const columns: Column<(typeof rows)[number]>[] = [
    {
      key: "field",
      header: t("Issue", "Issue"),
      primary: true,
      render: (row) => (
        <span className="display-grid gap-0.5">
          <strong className="[font-weight:550]">{row.label}</strong>
          <small className="text-xs-plus [font-weight:400] text-muted-foreground">{row.hint}</small>
        </span>
      ),
    },
    { key: "property", header: t("Eigenschaft", "Property"), render: (row) => choose(row.key) },
    ...(canCreate
      ? [
          {
            key: "create",
            header: "",
            align: "end" as const,
            render: (row: (typeof rows)[number]) =>
              mapped(config, row.key) ? null : (
                <button type="button" className="button compact" disabled={busy} onClick={() => create([row.key])}>
                  <Plus aria-hidden /> {t("Eigenschaft anlegen", "Create property")}
                </button>
              ),
          },
        ]
      : []),
  ];
  const statusColumns: Column<StatusEntry>[] = [
    { key: "value", header: statusField?.name || t("Status", "Status"), primary: true, render: (m) => m.value },
    {
      key: "state",
      header: t("Issue", "Issue"),
      render: (m) => (
        <Select
          className={CONTROL.sm}
          value={m.state}
          onChange={(e) => {
            const next = e.target.value;
            if (next === "open" || next === "closed") setEntry(m.value, { state: next });
          }}
          disabled={disabled}
          aria-label={t(`Issue bei „${m.value}“`, `Issue for “${m.value}”`)}
        >
          <option value="open">{t("offen", "open")}</option>
          <option value="closed">{t("geschlossen", "closed")}</option>
        </Select>
      ),
    },
    {
      key: "label",
      header: t("Label (optional)", "Label (optional)"),
      render: (m) => (
        <input
          className={CONTROL.md}
          value={m.label}
          onChange={(e) => setEntry(m.value, { label: e.target.value })}
          maxLength={100}
          disabled={disabled}
          list={labels.length ? `issue-labels-${page.id}` : undefined}
          aria-label={t(`Label bei „${m.value}“`, `Label for “${m.value}”`)}
        />
      ),
    },
  ];
  const save = () =>
    work(async () => {
      await api("/api/command", {
        action: "issueSync.map",
        pageId: page.id,
        connectionId,
        repo: repo.trim(),
        config: { ...config, status: config.status && statusField ? { field: config.status.field, map: statusMap } : null },
      });
    });
  const failing = !!state?.error;
  const badge = !status?.map ? (
    <StatusBadge tone="off">{t("Nicht verbunden", "Not connected")}</StatusBadge>
  ) : failing ? (
    <StatusBadge tone="error">{t("Fehler", "Error")}</StatusBadge>
  ) : (
    <StatusBadge tone="ok">{t("Verbunden", "Connected")}</StatusBadge>
  );
  const takenNote = taken ? (
    <div className="callout-inline display-grid gap-1 [&_p]:m-0" role="alert">
      <p>{t(`Dieses Repository ist schon mit „${taken.title}“ verbunden.`, `This repository is already synced with “${taken.title}”.`)}</p>
      <p>
        <a className="text-primary font-medium" href={`/${pageLocationHash({ pageId: taken.id, issueSync: true })}`} onClick={onClose}>
          {t(`„${taken.title}“ und seine Synchronisierung öffnen`, `Open “${taken.title}” and its sync`)}
        </a>
      </p>
    </div>
  ) : null;
  return (
    <Modal sheet open={open} onClose={onClose} title={t("Issues synchronisieren", "Sync issues")} subtitle={page.title} wide>
      {!status ? (
        <p className={message ? "error" : "muted"} role={message ? "alert" : "status"}>
          {message || t("Wird geladen …", "Loading …")}
        </p>
      ) : (
        <div className={DIALOG}>
          <p className="muted">
            {t(
              "Einträge dieser Datenbank und die Issues eines Repositorys auf GitHub, GitLab oder Forgejo/Gitea halten sich gegenseitig aktuell. Ändern sich beide Seiten, gewinnt die spätere Änderung (im Prüfprotokoll vermerkt). Neue Einträge werden zu Issues, sobald die Zuordnung gespeichert ist.",
              "Records of this database and the issues of a repository on GitHub, GitLab or Forgejo/Gitea keep each other up to date. When both sides change, the later change wins (noted in the audit log). New records become issues once the mapping is saved.",
            )}
          </p>
          {!status.map && !manage ? (
            <EmptyState icon={<GithubLogo size={20} />} title={t("Nicht verbunden", "Not connected")}>
              {t("Eigentümer des Arbeitsbereichs richten das ein.", "Workspace owners set this up.")}
            </EmptyState>
          ) : !status.map && !status.connections.length ? (
            <EmptyState icon={<GithubLogo size={20} />} title={t("Noch keine Verbindung", "No connection yet")}>
              {t("Verbinde zuerst GitHub, GitLab oder Forgejo unter Einstellungen → Kalender & Issues.", "First connect GitHub, GitLab or Forgejo under Settings → Calendars & issues.")}
            </EmptyState>
          ) : (
            <>
              <SettingGroup title={t("Verbindung", "Connection")}>
                <SettingRow
                  label={status.map ? `${ISSUE_PROVIDER_NAMES[status.map.provider]} · ${status.map.repo}` : t("Noch nicht synchronisiert", "Not synced yet")}
                  description={
                    status.map
                      ? t(`${status.map.links} verknüpfte Einträge`, `${status.map.links} linked records`)
                      : t("Wähle Verbindung und Repository und speichere die Zuordnung.", "Pick the connection and repository and save the mapping.")
                  }
                >
                  {status.map && <IssueProviderLogo provider={status.map.provider} />}
                  {badge}
                </SettingRow>
                {manage && status.connections.length > 0 && (
                  <>
                    <SettingRow id={`issue-connection-${page.id}`} label={t("Verbindung", "Connection")} description={t("Unter Einstellungen → Kalender & Issues eingerichtet.", "Set up under Settings → Calendars & issues.")}>
                      <Select
                        id={`issue-connection-${page.id}`}
                        className={CONTROL.lg}
                        value={connectionId}
                        onChange={(e) => {
                          const next = status.connections.find((c) => c.id === e.target.value);
                          setConnectionId(e.target.value);
                          setRepo(next?.repo || "");
                          setLabelRepo(next?.repo || "");
                          setTaken(null);
                        }}
                        disabled={busy}
                      >
                        {status.connections.map((c) => (
                          <option key={c.id} value={c.id}>
                            {ISSUE_PROVIDER_NAMES[c.provider]}
                            {c.baseUrl ? ` · ${c.baseUrl}` : ""}
                            {c.repo ? ` · ${c.repo}` : ""}
                          </option>
                        ))}
                      </Select>
                    </SettingRow>
                    <SettingRow
                      id={`issue-repo-${page.id}`}
                      label={connection?.provider === "gitlab" ? t("Projekt", "Project") : t("Repository", "Repository")}
                      description={connection?.provider === "gitlab" ? t("gruppe/projekt", "group/project") : t("besitzer/name", "owner/name")}
                    >
                      <input
                        id={`issue-repo-${page.id}`}
                        className={CONTROL.lg}
                        value={repo}
                        onChange={(e) => {
                          setRepo(e.target.value);
                          setTaken(null);
                        }}
                        onBlur={() => setLabelRepo(repo)}
                        maxLength={300}
                        disabled={busy}
                        placeholder="owner/name"
                        autoComplete="off"
                      />
                    </SettingRow>
                  </>
                )}
                {takenNote && <div className="setting-row wide">{takenNote}</div>}
              </SettingGroup>

              <SettingGroup
                title={t("Zuordnung", "Mapping")}
                description={t(
                  "Welche Eigenschaft welchem Teil eines Issues entspricht. Fehlt eine, legst du sie hier mit dem passenden Typ an.",
                  "Which property matches which part of an issue. If one is missing, create it here with the fitting type.",
                )}
                actions={
                  canCreate && missing.length > 0 ? (
                    <button type="button" className="button" disabled={busy} onClick={() => create(missing)}>
                      <Plus aria-hidden /> {t(`Alle fehlenden anlegen (${missing.length})`, `Create all missing (${missing.length})`)}
                    </button>
                  ) : undefined
                }
              >
                <div className={`setting-row wide ${MAPPING}`}>
                  <ResponsiveTable label={t("Zuordnung", "Mapping")} columns={columns} rows={rows} rowKey={(row) => row.key} />
                </div>
                {statusField && statusMap.length > 0 && (
                  <SettingRow
                    wide
                    label={t(`${statusField.name} ↔ offen/geschlossen`, `${statusField.name} ↔ open/closed`)}
                    description={t(
                      "Vorgeschlagen: Erledigt, Geschlossen und Abgebrochen schließen das Issue, alle anderen lassen es offen. Ein Label unterscheidet Status mit demselben Zustand.",
                      "Suggested: done, closed and cancelled close the issue, all others keep it open. A label tells statuses with the same state apart.",
                    )}
                  >
                    <div className={MAPPING}>
                      <ResponsiveTable label={t("Status und Issues", "Statuses and issues")} columns={statusColumns} rows={statusMap} rowKey={(m) => m.value} />
                      {labels.length > 0 && (
                        <datalist id={`issue-labels-${page.id}`}>
                          {labels.map((l) => (
                            <option key={l} value={l} />
                          ))}
                        </datalist>
                      )}
                    </div>
                  </SettingRow>
                )}
              </SettingGroup>

              <SettingGroup title={t("Synchronisierung", "Sync")}>
                <SettingRow id={`issue-direction-${page.id}`} label={t("Richtung", "Direction")}>
                  <Select
                    id={`issue-direction-${page.id}`}
                    className={CONTROL.lg}
                    value={config.direction}
                    onChange={(e) => {
                      const direction = e.target.value;
                      if (direction === "both" || direction === "pull" || direction === "push") setConfig({ ...config, direction });
                    }}
                    disabled={disabled}
                  >
                    <option value="both">{t("In beide Richtungen", "Both ways")}</option>
                    <option value="pull">{t("Nur Issues → Datenbank", "Only issues → database")}</option>
                    <option value="push">{t("Nur Datenbank → Issues", "Only database → issues")}</option>
                  </Select>
                </SettingRow>
                <SwitchRow
                  label={t("Issue-Kommentare übernehmen", "Take over issue comments")}
                  description={t("Als Kommentare am Eintrag.", "As comments on the record.")}
                  checked={config.comments.pull}
                  onChange={(pull) => setConfig({ ...config, comments: { ...config.comments, pull } })}
                  disabled={disabled}
                />
                <SwitchRow
                  label={t("Kommentare am Eintrag senden", "Send record comments")}
                  description={t("Als Kommentare am Issue.", "As comments on the issue.")}
                  checked={config.comments.push}
                  onChange={(push) => setConfig({ ...config, comments: { ...config.comments, push } })}
                  disabled={disabled}
                />
                <SwitchRow
                  label={t("Bestehende Issues übernehmen", "Take over existing issues")}
                  description={t("Sonst nur Issues, die sich nach dem Speichern ändern.", "Otherwise only issues that change after saving.")}
                  checked={config.importExisting}
                  onChange={(importExisting) => setConfig({ ...config, importExisting })}
                  disabled={disabled}
                />
              </SettingGroup>

              {status.map && (
                <SettingGroup
                  title={t("Status", "Status")}
                  actions={
                    editable ? (
                      <button type="button" className="button" disabled={busy} onClick={() => work(() => api("/api/issue-sync", { op: "run", pageId: page.id }))}>
                        <ArrowsClockwise aria-hidden /> {t("Jetzt synchronisieren", "Sync now")}
                      </button>
                    ) : undefined
                  }
                >
                  <SettingRow label={t("Zuletzt abgerufen", "Last pull")}>
                    <span className="muted">{when(state?.lastPull)}</span>
                  </SettingRow>
                  <SettingRow label={t("Zuletzt übertragen", "Last push")}>
                    <span className="muted">{when(state?.lastPush)}</span>
                  </SettingRow>
                  {(!!state?.conflicts || !!state?.skipped) && (
                    <SettingRow
                      label={t("Hinweise", "Notes")}
                      description={[
                        state?.conflicts ? t(`${state.conflicts} Konflikte (die spätere Änderung gewann)`, `${state.conflicts} conflicts (the later change won)`) : "",
                        state?.skipped ? t(`${state.skipped} übersprungen (keine Leserechte)`, `${state.skipped} skipped (no read access)`) : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    >
                      <StatusBadge tone="warn">{t("Hinweis", "Notice")}</StatusBadge>
                    </SettingRow>
                  )}
                  {state?.error && (
                    <SettingRow label={t("Letzter Fehler", "Last error")} description={<span className="error">{serverMessage(state.error)}</span>}>
                      <StatusBadge tone="error">{t("Fehler", "Error")}</StatusBadge>
                    </SettingRow>
                  )}
                </SettingGroup>
              )}
            </>
          )}
          {message && (
            <p className="error" role="alert">
              {message}
            </p>
          )}
          {manage && (
            <div className="modal-actions">
              {status.map && (
                <button type="button" className="button danger" disabled={busy} onClick={() => work(() => api("/api/command", { action: "issueSync.unmap", pageId: page.id }))}>
                  {t("Trennen", "Disconnect")}
                </button>
              )}
              {status.connections.length > 0 && (
                <button type="button" className="button primary" disabled={busy || !connectionId || !config.title} onClick={() => save()}>
                  {status.map ? t("Zuordnung speichern", "Save mapping") : t("Verbinden", "Connect")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// "GitHub #123" on a record with a linked issue.
type ChipProps = { pageId: string; rowId: string };
export function IssueSyncChip(props: ChipProps) {
  return <RecordIssueChip key={JSON.stringify([props.pageId, props.rowId])} {...props} />;
}

function RecordIssueChip({ pageId, rowId }: ChipProps) {
  type Link = { provider: Provider; label: string; url: string } | null;
  const [link, setLink] = useState<Link>(null);
  const request = useCallback(
    (signal: AbortSignal) => recordPart(pageId, rowId, "issue", () =>
      api<Link>(`/api/issue-sync?page=${pageId}&row=${rowId}`, undefined, {}, signal)),
    [pageId, rowId],
  );
  useAbortableTask(request, { onSuccess: setLink, onError: () => setLink(null) });
  if (!link) return null;
  return (
    <a
      className="no-select inline-flex w-fit items-center gap-1 rounded-control border border-border px-2 py-0.5 text-sm text-secondary-text no-underline hover:border-accent-strong hover:text-accent-strong touch-hover:border-accent-strong touch-hover:text-accent-strong"
      href={link.url}
      target="_blank"
      rel="noreferrer"
    >
      <IssueProviderLogo provider={link.provider} />
      {link.label}
    </a>
  );
}
