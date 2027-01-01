"use client";
import { formatDateTime } from "@/lib/clock";
import { useEffect, useMemo, useRef, useState } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { ArrowsClockwise, GithubLogo, Plus, X } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { ConfirmButton } from "./confirm-button";
import { confirmDanger } from "./confirm-dialog";
import { useT } from "./i18n";
import { ISSUE_PROVIDER_NAMES, IssueProviderLogo, type IssueProvider as Provider } from "./issue-provider";
import { Select } from "./select";
import { ApiError, api, Modal } from "./ui";
import { LoadState } from "./load-state";
import { confirmOf, CONTROL, EmptyState, ResponsiveTable, SettingGroup, SettingRow, StatusBadge, SwitchRow, useSaveButton, type Column } from "./settings-ui";
import { serverMessage } from "@/lib/server-message";
import { pageLocationHash, parsePageLocation } from "@/lib/page-location";
import { completeStatusMap, currentMapping, ISSUE_FIELD_TYPES, ISSUE_FIELDS, mappedProperty, suggestedMapping, type IssueField, type IssueMapping, type StatusEntry } from "@/lib/issue-sync-mapping";
import type { Database, Field, Page } from "@/lib/types";
import { recordPart } from "@/lib/record-context-client";

// GitHub/GitLab/Forgejo issue sync of a database (lib/issue-sync.ts): the
// entry in the "…" menu, the mapping dialog with the sync status, and the
// "GitHub #123" chip on records.

type MapState = { lastPull?: number; lastPush?: number; error?: string | null; pulled?: number; pushed?: number; conflicts?: number; skipped?: number; repos?: { repo: string; lastPull?: number; error?: string | null }[] };
type Status = {
  manage: boolean;
  connections: { id: string; provider: Provider; baseUrl: string; repo: string }[];
  map: { connectionId: string; provider: Provider; repo: string; repos: string[]; config: IssueMapping; state: MapState; links: number } | null;
};
// The database a repository is already synced with (409), when the person may open it.
// `repo`: which one, when several were entered.
type Taken = { id: string; title: string; repo?: string } | null;
// As many as the server takes (lib/issue-sync-repos.ts).
const MAX_REPOS = 20;
const OPEN_EVENT = "flowplan:issue-sync";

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

// The dialog: opened from the menu item (or "&issueSync=1" in the address),
// mounted once next to the menu. Cards as in the settings: connection,
// mapping, sync options, status.
export function IssueSyncDialog({ page, database, editable }: { page: Page; database: Database; editable: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [saveStatus, confirmSave] = useSaveButton();
  const [connectionId, setConnectionId] = useState("");
  // One line per repository, at least one.
  const [repos, setRepos] = useState<string[]>([""]);
  // The repositories whose labels are loaded (the lines once left).
  const [labelRepos, setLabelRepos] = useState("");
  // An added line takes the focus.
  const [focusNew, setFocusNew] = useState(false);
  const [labels, setLabels] = useState<string[]>([]);
  const [config, setConfig] = useState<IssueMapping>(() => suggestedMapping(database.fields));
  // Properties created here, until the database shows them (deleted there
  // later on, they do not come back from here).
  const [added, setAdded] = useState<Field[]>([]);
  useEffect(() => {
    const shown = new Set(database.fields.map((f) => f.id));
    setAdded((list) => (list.some((a) => shown.has(a.id)) ? list.filter((a) => !shown.has(a.id)) : list));
  }, [database.fields]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [taken, setTaken] = useState<Taken>(null);
  useEffect(() => {
    const listener = (event: Event) => {
      if ((event as CustomEvent<string>).detail === page.id) setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, listener);
    // "&issueSync=1" (#1184, the link of "schon mit … verbunden"): open,
    // and the parameter leaves the address.
    const fromAddress = () => {
      const target = parsePageLocation(location.hash);
      if (target?.pageId !== page.id || !target.issueSync) return;
      history.replaceState(null, "", `${location.pathname}${location.search}${pageLocationHash({ pageId: page.id })}`);
      setOpen(true);
    };
    fromAddress();
    window.addEventListener("hashchange", fromAddress);
    return () => {
      window.removeEventListener(OPEN_EVENT, listener);
      window.removeEventListener("hashchange", fromAddress);
    };
  }, [page.id]);
  const fields = useMemo(() => [...database.fields, ...added.filter((a) => !database.fields.some((f) => f.id === a.id))], [database.fields, added]);
  const entered = repos.map((r) => r.trim()).filter(Boolean);
  const fillRepos = (list: string[]) => {
    setRepos(list.length ? list : [""]);
    setLabelRepos(list.join("\n"));
  };
  // `keep`: only the status – what is entered and not saved yet stays.
  // Only the newest answer counts: an older one would undo what was entered since.
  const run = useRef(0);
  const load = async (keep = false) => {
    const mine = ++run.current;
    const next = await api<Status>(`/api/issue-sync?page=${page.id}`);
    if (mine !== run.current) return;
    setStatus(next);
    if (keep) return;
    if (next.map) {
      setConnectionId(next.map.connectionId);
      fillRepos(next.map.repos);
      setConfig({ ...suggestedMapping(fields), ...next.map.config });
      return;
    }
    // The dialog is there as long as the database: its properties of now.
    setConfig((current) => currentMapping(current, fields));
    if (next.connections[0] && !connectionId) {
      setConnectionId(next.connections[0].id);
      fillRepos([next.connections[0].repo].filter(Boolean));
    }
  };
  // Nothing shown yet: the dialog itself says that it failed.
  const loadShown = async () => {
    setFailed(null);
    await load().catch((error) => (status ? setMessage((error as Error).message) : setFailed(error)));
  };
  useEffect(() => {
    if (!open) return;
    setTaken(null);
    setMessage("");
    void loadShown();
  }, [open, page.id]);
  // The repositories' labels: the suggested labels of the statuses in between.
  const manage = !!status?.manage;
  useEffect(() => {
    if (!open || !manage || !connectionId) return;
    let alive = true;
    void api<{ labels: string[] }>("/api/issue-sync", { op: "labels", pageId: page.id, connectionId, repos: labelRepos.split("\n").filter(Boolean) })
      .then((answer) => alive && setLabels(answer.labels))
      .catch(() => alive && setLabels([]));
    return () => {
      alive = false;
    };
  }, [open, manage, connectionId, labelRepos, page.id]);
  const work = async (fn: () => Promise<unknown>, keep = false) => {
    setBusy(true);
    setMessage("");
    setTaken(null);
    try {
      const result = await fn();
      await load(keep);
      return result;
    } catch (error) {
      // Already synced with another database: named and linked when the person may open it.
      // Anyone else gets the neutral message alone.
      const other = error instanceof ApiError && error.status === 409 ? (error.data?.database as Taken | undefined) : undefined;
      const which = error instanceof ApiError && error.status === 409 && typeof error.data?.repo === "string" ? error.data.repo : undefined;
      if (other?.id && other.title !== undefined) setTaken({ id: other.id, title: other.title, repo: which });
      else setMessage(which ? `${which}: ${(error as Error).message}` : (error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    const name = page.title || t("Ohne Titel", "Untitled");
    const question = t(
      `Synchronisierung von „${name}“ trennen? Die Zuordnung und die Verknüpfungen zwischen Einträgen und Issues werden gelöscht; Einträge und Issues bleiben.`,
      `Disconnect the sync of “${name}”? The mapping and the links between records and issues are deleted; records and issues stay.`,
    );
    if (await confirmDanger(question, t("Trennen", "Disconnect"))) await work(() => api("/api/command", { action: "issueSync.unmap", pageId: page.id }));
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
  const synced = status?.map?.repos || [];
  const several = synced.length > 1;
  // Of the run as a whole (a rate limit, missing rights), not of one repository.
  const runError = state?.error && !(several && state.repos?.some((r) => r.error === state.error)) ? state.error : "";
  const connection = status?.connections.find((c) => c.id === connectionId);
  const canCreate = manage && editable && !!status?.connections.length;
  const missing = ISSUE_FIELDS.filter((key) => !mappedProperty(config, key));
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
    { key: "repository", label: t("Repository", "Repository"), hint: t("Auswahl, nötig ab zwei Repositorys", "Select, needed from two repositories"), create: t("Repository", "Repository") },
  ];
  // "Eigenschaft erstellen" / "Alle fehlenden erstellen": created on the
  // server with the property dialog's checks, then mapped here.
  const create = (keys: IssueField[]) =>
    work(async () => {
      const answer = await api<{ fields: Partial<Record<IssueField, string>>; properties: Field[]; status: { field: string; map: StatusEntry[] } | null }>("/api/issue-sync", {
        op: "createFields",
        pageId: page.id,
        connectionId: connectionId || undefined,
        repos: entered,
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
    }, true);
  const choose = (key: IssueField) => {
    const types = ISSUE_FIELD_TYPES[key];
    const value = mappedProperty(config, key);
    const row = rows.find((r) => r.key === key)!;
    return (
      <Select className={CONTROL.md} value={value} onChange={(e) => setKey(key, e.target.value)} disabled={disabled} aria-label={row.label}>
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
        <span className="issue-sync-field">
          <strong>{row.label}</strong>
          <small>{row.hint}</small>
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
              mappedProperty(config, row.key) ? null : (
                <button type="button" className="button compact" disabled={busy} onClick={() => void create([row.key])}>
                  <Plus aria-hidden /> {t("Eigenschaft erstellen", "Create property")}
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
        <Select className={CONTROL.sm} value={m.state} onChange={(e) => setEntry(m.value, { state: e.target.value as StatusEntry["state"] })} disabled={disabled} aria-label={t(`Issue bei „${m.value}“`, `Issue for “${m.value}”`)}>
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
    confirmSave(async () => {
      if (!(await work(store))) throw new Error();
    });
  const store = async () => {
    await api("/api/command", {
      action: "issueSync.map",
      pageId: page.id,
      connectionId,
      repos: entered,
      config: { ...config, status: config.status && statusField ? { field: config.status.field, map: statusMap } : null },
    });
    return true;
  };
  const failing = !!state?.error;
  const badge = !status?.map ? (
    <StatusBadge tone="off">{t("Nicht verbunden", "Not connected")}</StatusBadge>
  ) : failing ? (
    <StatusBadge tone="error">{t("Fehler", "Error")}</StatusBadge>
  ) : (
    <StatusBadge tone="ok">{t("Verbunden", "Connected")}</StatusBadge>
  );
  const takenNote = taken ? (
      <div className="callout-inline issue-sync-taken" role="alert">
        <p>
          {taken.repo
            ? t(`„${taken.repo}“ ist schon mit „${taken.title}“ verbunden.`, `“${taken.repo}” is already synced with “${taken.title}”.`)
            : t(`Dieses Repository ist schon mit „${taken.title}“ verbunden.`, `This repository is already synced with “${taken.title}”.`)}
        </p>
        <p>
          <a href={`/${pageLocationHash({ pageId: taken.id, issueSync: true })}`} onClick={() => setOpen(false)}>
            {t(`„${taken.title}“ und seine Synchronisierung öffnen`, `Open “${taken.title}” and its sync`)}
          </a>
        </p>
    </div>
  ) : null;
  // Without a saved mapping the entries stay for the next opening.
  const unsaved = !busy && manage && !!status?.map && JSON.stringify([connectionId, entered, config]) !== JSON.stringify([status.map.connectionId, status.map.repos, { ...suggestedMapping(fields), ...status.map.config }]);
  return (
    <Modal sheet open={open} onClose={() => setOpen(false)} title={t("Issues synchronisieren", "Sync issues")} subtitle={page.title} wide className="issue-sync-modal" dirty={unsaved}>
      {!status ? (
        <LoadState size="sm" error={failed} onRetry={() => void loadShown()}>
          <p className="muted" role="status">
            {t("Wird geladen …", "Loading …")}
          </p>
        </LoadState>
      ) : (
        <div className="issue-sync-dialog">
          <p className="muted">
            {t(
              "Einträge dieser Datenbank und die Issues deiner Repositorys auf GitHub, GitLab oder Forgejo/Gitea halten sich gegenseitig aktuell. Ändern sich beide Seiten, gewinnt die spätere Änderung (im Prüfprotokoll vermerkt). Neue Einträge werden zu Issues, sobald die Zuordnung gespeichert ist.",
              "Records of this database and the issues of your repositories on GitHub, GitLab or Forgejo/Gitea keep each other up to date. When both sides change, the later change wins (noted in the audit log). New records become issues once the mapping is saved.",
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
                  label={status.map ? `${ISSUE_PROVIDER_NAMES[status.map.provider]} · ${several ? t(`${synced.length} Repositorys`, `${synced.length} repositories`) : status.map.repo}` : t("Noch nicht synchronisiert", "Not synced yet")}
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
                          fillRepos(next?.repo ? [next.repo] : []);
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
                      id={`issue-repo-${page.id}-0`}
                      label={
                        connection?.provider === "gitlab"
                          ? repos.length > 1 ? t("Projekte", "Projects") : t("Projekt", "Project")
                          : repos.length > 1 ? t("Repositorys", "Repositories") : t("Repository", "Repository")
                      }
                      description={
                        <>
                          {connection?.provider === "gitlab" ? t("gruppe/projekt", "group/project") : t("besitzer/name", "owner/name")}
                          {repos.length > 1 && (
                            <span className="issue-sync-repos-note">
                              {t(
                                "Alle über diese Verbindung, mit derselben Zuordnung. Die Eigenschaft „Repository“ sagt, wohin ein Eintrag gehört.",
                                "All through this connection, with the same mapping. The “Repository” property says where a record belongs.",
                              )}
                            </span>
                          )}
                        </>
                      }
                    >
                      <div className="issue-sync-repos">
                        {repos.map((value, index) => (
                          <div key={index} className="issue-sync-repo">
                            <input
                              id={`issue-repo-${page.id}-${index}`}
                              className={CONTROL.lg}
                              value={value}
                              onChange={(e) => {
                                setRepos(repos.map((r, i) => (i === index ? e.target.value : r)));
                                setTaken(null);
                              }}
                              onBlur={() => setLabelRepos(entered.join("\n"))}
                              maxLength={300}
                              disabled={busy}
                              placeholder="owner/name"
                              autoComplete="off"
                              autoFocus={focusNew && index === repos.length - 1}
                              aria-label={index ? t(`Repository ${index + 1}`, `Repository ${index + 1}`) : undefined}
                            />
                            {repos.length > 1 && (
                              <button
                                type="button"
                                className="icon-button"
                                disabled={busy}
                                aria-label={value.trim() ? t(`„${value.trim()}“ entfernen`, `Remove “${value.trim()}”`) : t("Entfernen", "Remove")}
                                title={t("Entfernen", "Remove")}
                                onClick={() => {
                                  setFocusNew(false);
                                  fillRepos(repos.filter((_, i) => i !== index));
                                  setTaken(null);
                                }}
                              >
                                <X aria-hidden />
                              </button>
                            )}
                          </div>
                        ))}
                        {repos.length < MAX_REPOS && (
                          <button
                            type="button"
                            className="button compact"
                            disabled={busy || !repos[repos.length - 1].trim()}
                            onClick={() => {
                              setFocusNew(true);
                              setRepos([...repos, ""]);
                            }}
                          >
                            <Plus aria-hidden /> {connection?.provider === "gitlab" ? t("Projekt hinzufügen", "Add project") : t("Repository hinzufügen", "Add repository")}
                          </button>
                        )}
                      </div>
                    </SettingRow>
                  </>
                )}
                {takenNote && <div className="setting-row wide">{takenNote}</div>}
              </SettingGroup>

              <SettingGroup
                title={t("Zuordnung", "Mapping")}
                description={t(
                  "Welche Eigenschaft welchem Teil eines Issues entspricht. Fehlt eine, erstellst du sie hier mit dem passenden Typ.",
                  "Which property matches which part of an issue. If one is missing, create it here with the fitting type.",
                )}
                actions={
                  canCreate && missing.length > 0 ? (
                    <button type="button" className="button" disabled={busy} onClick={() => void create(missing)}>
                      <Plus aria-hidden /> {t(`Alle fehlenden erstellen (${missing.length})`, `Create all missing (${missing.length})`)}
                    </button>
                  ) : undefined
                }
              >
                <div className="setting-row wide issue-sync-mapping">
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
                    <div className="issue-sync-mapping">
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

              <SettingGroup title={t("Synchronisierung", "Sync||noun")}>
                <SettingRow id={`issue-direction-${page.id}`} label={t("Richtung", "Direction")}>
                  <Select id={`issue-direction-${page.id}`} className={CONTROL.lg} value={config.direction} onChange={(e) => setConfig({ ...config, direction: e.target.value as IssueMapping["direction"] })} disabled={disabled}>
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
                      <ConfirmButton
                        className="button"
                        disabled={busy}
                        icon={<ArrowsClockwise aria-hidden />}
                        done={t("Synchronisiert", "Synced")}
                        onClick={async () => !!((await work(() => api("/api/issue-sync", { op: "run", pageId: page.id }), true)) as { ok?: boolean } | undefined)?.ok}
                      >
                        {t("Jetzt synchronisieren", "Sync now")}
                      </ConfirmButton>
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
                      label={t("Hinweise", "Notes||hints")}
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
                  {several &&
                    state?.repos?.map((r) => (
                      <SettingRow key={r.repo} label={r.repo} description={r.error ? <span className="error">{serverMessage(r.error)}</span> : undefined}>
                        {r.error ? <StatusBadge tone="error">{t("Fehler", "Error")}</StatusBadge> : <span className="muted">{when(r.lastPull)}</span>}
                      </SettingRow>
                    ))}
                  {runError && (
                    <SettingRow label={t("Letzter Fehler", "Last error")} description={<span className="error">{serverMessage(runError)}</span>}>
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
              {manage && status.map && (
                <button type="button" className="button danger" disabled={busy} onClick={() => void disconnect()}>
                  {t("Trennen", "Disconnect")}
                </button>
              )}
              {manage && status.connections.length > 0 && (
                <ConfirmButton className="button primary" disabled={busy || !connectionId || !config.title} state={confirmOf(saveStatus)} done={t("Gespeichert", "Saved")} onClick={() => void save()}>
                  {status.map ? t("Zuordnung speichern", "Save mapping") : t("Verbinden", "Connect")}
                </ConfirmButton>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// "GitHub #123" on a record with a linked issue.
export function IssueSyncChip({ pageId, rowId }: { pageId: string; rowId: string }) {
  const [link, setLink] = useState<{ provider: Provider; label: string; url: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void recordPart(pageId, rowId, "issue", () => api<{ provider: Provider; label: string; url: string } | null>(`/api/issue-sync?page=${pageId}&row=${rowId}`))
      .then((next) => alive && setLink(next))
      .catch(() => alive && setLink(null));
    return () => {
      alive = false;
    };
  }, [pageId, rowId]);
  if (!link) return null;
  return (
    <a className="issue-sync-chip" href={link.url} target="_blank" rel="noreferrer">
      <IssueProviderLogo provider={link.provider} />
      {link.label}
    </a>
  );
}
