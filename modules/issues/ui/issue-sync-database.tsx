"use client";
import { formatDateTime } from "@/modules/ui/clock";
import { useCallback, useState } from "react";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { errorMessage } from "@/modules/platform/error-message";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { ArrowsClockwise, GithubLogo } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { ISSUE_PROVIDER_NAMES, IssueProviderLogo } from "./issue-provider";
import type { IssueProvider as Provider } from "@/modules/shared/issue-types";
import type { IssueSyncConfig as Config } from "@/modules/database-model/issue-sync-config";
import type { MapState } from "../issue-connections";
import { Select } from "@/modules/ui/ui/select";
import { api, Modal } from "@/modules/ui/ui/ui";
import type { Database, Field, Page } from "@/modules/shared/types";
import { recordPart } from "@/modules/databases/record-context-client";

// GitHub/GitLab/Forgejo issue sync of a database (modules/issues/issue-sync.ts): the
// entry in the "…" menu, the mapping dialog with the sync status, and the
// "GitHub #123" chip on records.

type StatusEntry = NonNullable<Config["status"]>["map"][number];
type Status = {
  manage: boolean;
  connections: { id: string; provider: Provider; baseUrl: string; repo: string }[];
  map: { connectionId: string; provider: Provider; repo: string; config: Config; state: MapState; links: number } | null;
};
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

function defaults(fields: Field[]): Config {
  const of = (type: string) => fields.find((f) => f.type === type)?.id || "";
  const status = fields.find((f) => f.type === "select");
  return {
    direction: "both",
    title: fields[0]?.id || "",
    body: "@document",
    status: status
      ? {
          field: status.id,
          map: (status.options || []).map((value, index, all) => ({ value, state: index === all.length - 1 ? "closed" : "open", label: "" })),
        }
      : null,
    labels: of("multiselect"),
    assignee: of("person"),
    milestone: "",
    number: "",
    url: "",
    comments: { pull: true, push: false },
    importExisting: false,
  };
}

// The dialog: opened from the menu item, mounted once next to the menu.
type DialogProps = { page: Page; database: Database; editable: boolean };
export function IssueSyncDialog(props: DialogProps) {
  const [open, setOpen] = useState(false);
  useWindowListener(OPEN_EVENT, (event) => {
    if ("detail" in event && event.detail === props.page.id) setOpen(true);
  });
  return <PageIssueDialog key={props.page.id} {...props} open={open} onClose={() => setOpen(false)} />;
}

function PageIssueDialog({ page, database, editable, open, onClose }: DialogProps & { open: boolean; onClose: () => void }) {
  const t = useT();
  const [status, setStatus] = useState<Status | null>(null);
  const [connectionId, setConnectionId] = useState("");
  const [repo, setRepo] = useState("");
  const [config, setConfig] = useState<Config>(() => defaults(database.fields));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useCallback(
    (signal?: AbortSignal) => api<Status>(`/api/issue-sync?page=${page.id}`, undefined, {}, signal),
    [page.id],
  );
  const loadWhenOpen = useCallback(
    (signal: AbortSignal): Promise<Status | undefined> => open ? request(signal) : Promise.resolve(undefined),
    [open, request],
  );
  const applyStatus = (next: Status) => {
    setStatus(next);
    if (next.map) {
      setConnectionId(next.map.connectionId);
      setRepo(next.map.repo);
      setConfig({ ...defaults(database.fields), ...next.map.config });
    } else if (next.connections[0]) {
      setConnectionId(next.connections[0].id);
      setRepo(next.connections[0].repo);
    }
  };
  useAbortableTask(loadWhenOpen, {
    onSuccess: (next) => {
      if (next !== undefined) applyStatus(next);
    },
    onError: (error) => setMessage(error.message),
  });
  const work = async <Result,>(fn: () => Promise<Result>) => {
    setBusy(true);
    setMessage("");
    try {
      await fn();
      applyStatus(await request());
    } catch (error) {
      setMessage(errorMessage(error) ?? "");
    } finally {
      setBusy(false);
    }
  };
  const fields = database.fields;
  const choose = (types: string[], value: string, set: (id: string) => void, extra?: { value: string; label: string }) => (
    <Select value={value} onChange={(e) => set(e.target.value)} disabled={busy || !status?.manage}>
      <option value="">{t("– nicht zuordnen –", "– not mapped –")}</option>
      {extra && <option value={extra.value}>{extra.label}</option>}
      {fields
        .filter((f) => types.includes(f.type))
        .map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
    </Select>
  );
  const statusField = fields.find((f) => f.id === config.status?.field);
  const setStatusField = (id: string) => {
    const field = fields.find((f) => f.id === id);
    setConfig({ ...config, status: field ? defaults([field]).status : null });
  };
  const setEntry = (value: string, patch: Partial<StatusEntry>) => {
    if (!config.status || !statusField) return;
    const map = (statusField.options || []).map((option) => {
      const entry = config.status!.map.find((m) => m.value === option) || { value: option, state: "open" as const, label: "" };
      return option === value ? { ...entry, ...patch } : entry;
    });
    setConfig({ ...config, status: { ...config.status, map } });
  };
  const when = (at?: number) => (at ? formatDateTime(new Date(at), LOCALE_TAG) : "–");
  const state = status?.map?.state;
  const connection = status?.connections.find((c) => c.id === connectionId);
  return (
    <Modal sheet open={open} onClose={onClose} title={t(`Issues synchronisieren · ${page.title}`, `Sync issues · ${page.title}`)} wide>
      {!status ? (
        <p className="muted">{message || t("Wird geladen …", "Loading …")}</p>
      ) : (
        <div className="display-grid gap-3 [&_label]:display-grid [&_label]:gap-1">
          <p className="muted">
            {t(
              "Einträge dieser Datenbank und die Issues eines Repositorys auf GitHub, GitLab oder Forgejo/Gitea halten sich gegenseitig aktuell. Ändern sich beide Seiten, gewinnt die spätere Änderung (im Prüfprotokoll vermerkt). Neue Einträge werden zu Issues, sobald die Zuordnung gespeichert ist.",
              "Records of this database and the issues of a repository on GitHub, GitLab or Forgejo/Gitea keep each other up to date. When both sides change, the later change wins (noted in the audit log). New records become issues once the mapping is saved.",
            )}
          </p>
          {status.map && (
            <p className={state?.error ? "error [&_svg]:align-[-0.125rem]" : "muted [&_svg]:align-[-0.125rem]"} role="status">
              <IssueProviderLogo provider={status.map.provider} /> {status.map.repo} · {status.map.links}{" "}
              {t("verknüpfte Einträge", "linked records")} · {t("Zuletzt abgerufen", "Last pull")} {when(state?.lastPull)} · {t("Zuletzt übertragen", "Last push")}{" "}
              {when(state?.lastPush)}
              {state?.conflicts ? ` · ${t(`${state.conflicts} Konflikte`, `${state.conflicts} conflicts`)}` : ""}
              {state?.skipped ? ` · ${t(`${state.skipped} übersprungen (keine Leserechte)`, `${state.skipped} skipped (no read access)`)}` : ""}
              {state?.error ? ` · ${state.error}` : ""}
            </p>
          )}
          {!status.manage ? (
            !status.map && <p className="muted">{t("Nicht verbunden. Eigentümer des Arbeitsbereichs richten das ein.", "Not connected. Workspace owners set this up.")}</p>
          ) : !status.connections.length ? (
            <p className="callout-inline">
              {t("Verbinde zuerst GitHub, GitLab oder Forgejo unter Einstellungen → Kalender & Issues.", "First connect GitHub, GitLab or Forgejo under Settings → Calendars & issues.")}
            </p>
          ) : (
            <>
              <div className="display-grid grid-cols-[repeat(auto-fit,minmax(13.75rem,1fr))] gap-x-3.5 gap-y-2.5">
                <label>
                  {t("Verbindung", "Connection")}
                  <Select
                    value={connectionId}
                    onChange={(e) => {
                      setConnectionId(e.target.value);
                      setRepo(status.connections.find((c) => c.id === e.target.value)?.repo || "");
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
                </label>
                <label>
                  {connection?.provider === "gitlab" ? t("Projekt", "Project") : t("Repository", "Repository")}
                  <input value={repo} onChange={(e) => setRepo(e.target.value)} maxLength={300} disabled={busy} placeholder="owner/name" />
                </label>
                <label>
                  {t("Richtung", "Direction")}
                  <Select value={config.direction} onChange={(e) => {
                    const direction = e.target.value;
                    if (direction === "both" || direction === "pull" || direction === "push") setConfig({ ...config, direction });
                  }} disabled={busy}>
                    <option value="both">{t("In beide Richtungen", "Both ways")}</option>
                    <option value="pull">{t("Nur Issues → Datenbank", "Only issues → database")}</option>
                    <option value="push">{t("Nur Datenbank → Issues", "Only database → issues")}</option>
                  </Select>
                </label>
                <label>
                  {t("Titel", "Title")}
                  {choose(["text", "url", "email", "phone"], config.title, (title) => setConfig({ ...config, title }))}
                </label>
                <label>
                  {t("Beschreibung (Markdown)", "Description (Markdown)")}
                  {choose(["text"], config.body, (body) => setConfig({ ...config, body }), { value: "@document", label: t("Dokument des Eintrags", "The record's document") })}
                </label>
                <label>
                  {t("Status ↔ offen/geschlossen", "Status ↔ open/closed")}
                  {choose(["select"], config.status?.field || "", setStatusField)}
                </label>
                <label>
                  {t("Labels", "Labels")}
                  {choose(["multiselect"], config.labels, (labels) => setConfig({ ...config, labels }))}
                </label>
                <label>
                  {t("Zuständig ↔ Assignee", "Assignee")}
                  {choose(["person"], config.assignee, (assignee) => setConfig({ ...config, assignee }))}
                </label>
                <label>
                  {t("Datum ↔ Fälligkeit des Meilensteins", "Date ↔ milestone due date")}
                  {choose(["date"], config.milestone, (milestone) => setConfig({ ...config, milestone }))}
                </label>
                <label>
                  {t("Issue-Nummer (nur lesen)", "Issue number (read-only)")}
                  {choose(["number", "text"], config.number, (number) => setConfig({ ...config, number }))}
                </label>
                <label>
                  {t("Issue-Adresse (nur lesen)", "Issue address (read-only)")}
                  {choose(["url", "text"], config.url, (url) => setConfig({ ...config, url }))}
                </label>
              </div>
              {config.status && statusField && (
                <table className="w-full border-collapse text-md">
                  <thead>
                    <tr>
                      <th className="border-t border-t-border px-1.5 py-1 text-left">{statusField.name}</th>
                      <th className="border-t border-t-border px-1.5 py-1 text-left">{t("Issue", "Issue")}</th>
                      <th className="border-t border-t-border px-1.5 py-1 text-left">{t("Label (optional)", "Label (optional)")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(statusField.options || []).map((option) => {
                      const entry = config.status!.map.find((m) => m.value === option);
                      return (
                        <tr key={option}>
                          <td className="border-t border-t-border px-1.5 py-1 text-left">{option}</td>
                          <td className="border-t border-t-border px-1.5 py-1 text-left">
                            <Select value={entry?.state || "open"} onChange={(e) => {
                              const state = e.target.value;
                              if (state === "open" || state === "closed") setEntry(option, { state });
                            }} disabled={busy}>
                              <option value="open">{t("offen", "open")}</option>
                              <option value="closed">{t("geschlossen", "closed")}</option>
                            </Select>
                          </td>
                          <td className="border-t border-t-border px-1.5 py-1 text-left">
                            <input value={entry?.label || ""} onChange={(e) => setEntry(option, { label: e.target.value })} maxLength={100} disabled={busy} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              <label className="checkbox-label">
                <input type="checkbox" checked={config.comments.pull} onChange={(e) => setConfig({ ...config, comments: { ...config.comments, pull: e.target.checked } })} disabled={busy} />
                <span>{t("Issue-Kommentare als Kommentare am Eintrag übernehmen", "Take issue comments over as record comments")}</span>
              </label>
              <label className="checkbox-label">
                <input type="checkbox" checked={config.comments.push} onChange={(e) => setConfig({ ...config, comments: { ...config.comments, push: e.target.checked } })} disabled={busy} />
                <span>{t("Kommentare am Eintrag als Issue-Kommentare senden", "Send record comments as issue comments")}</span>
              </label>
              <label className="checkbox-label">
                <input type="checkbox" checked={config.importExisting} onChange={(e) => setConfig({ ...config, importExisting: e.target.checked })} disabled={busy} />
                <span>{t("Auch bestehende Issues übernehmen", "Also take over existing issues")}</span>
              </label>
            </>
          )}
          {message && (
            <p className="error" role="alert">
              {message}
            </p>
          )}
          <div className="modal-actions">
            {status.map && editable && (
              <button type="button" className="button" disabled={busy} onClick={() => work(() => api("/api/issue-sync", { op: "run", pageId: page.id }))}>
                <ArrowsClockwise /> {t("Jetzt synchronisieren", "Sync now")}
              </button>
            )}
            {status.manage && status.map && (
              <button type="button" className="button danger" disabled={busy} onClick={() => work(() => api("/api/command", { action: "issueSync.unmap", pageId: page.id }))}>
                {t("Trennen", "Disconnect")}
              </button>
            )}
            {status.manage && status.connections.length > 0 && (
              <button
                type="button"
                className="button primary"
                disabled={busy || !connectionId || !config.title}
                onClick={() => work(() => api("/api/command", { action: "issueSync.map", pageId: page.id, connectionId, repo: repo.trim(), config }))}
              >
                {t("Zuordnung speichern", "Save mapping")}
              </button>
            )}
          </div>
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
