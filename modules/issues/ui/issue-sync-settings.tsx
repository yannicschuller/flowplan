"use client";
import { formatDateTime } from "@/modules/ui/clock";
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { errorMessage } from "@/modules/platform/error-message";
import { Copy, GithubLogo, Plus, Trash } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";
import { copyRefusedText, copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { ISSUE_PROVIDER_NAMES, IssueProviderLogo, ProviderServerFields } from "./issue-provider";
import type { IssueProvider as Provider } from "@/modules/shared/issue-types";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { CONTROL, EmptyState, StatusBadge } from "@/modules/ui/ui/form-primitives";
import { api } from "@/modules/ui/ui/ui";

type MapState = { lastPull?: number; lastPush?: number; error?: string | null; pulled?: number; pushed?: number; conflicts?: number };
type Connection = {
  id: string;
  provider: Provider;
  baseUrl: string;
  repo: string;
  tokenSet: boolean;
  people: { login: string; email: string }[];
  hookUrl: string;
  hookSecret: string;
  connectedBy: string;
  active: boolean;
  checkedAt: number | null;
  error: string | null;
  backoffUntil: number | null;
  // `locked`: behind a protection or a journal PIN this session has not
  // unlocked – the server leaves out repository and sync state.
  databases: { pageId: string; title: string; repo: string; state: MapState; locked?: boolean }[];
};
type Overview = { available: false } | { available: true; allowedHosts: string[]; connections: Connection[] };
type Draft = { id?: string; provider: Provider; baseUrl: string; repo: string; token: string; people: string };

const emptyDraft: Draft = { provider: "github", baseUrl: "", repo: "", token: "", people: "" };
// "login = e-mail" per line.
const parsePeople = (text: string) =>
  text
    .split("\n")
    .map((line) => line.split(/[=,;\s]+/).filter(Boolean))
    .filter((parts) => parts.length >= 2)
    .map(([login, email]) => ({ login, email }));
const when = (at?: number | null) => (at ? formatDateTime(new Date(at), LOCALE_TAG) : "");

// Settings → Kalender & Issues: GitHub, GitLab and Forgejo/Gitea
// connections for the issue sync (modules/issues/issue-sync.ts). Owners and
// administrators only; others see nothing.
type SettingsProps = { workspaceId: string; onError: (message: string) => void };
export function IssueSyncSettings(props: SettingsProps) {
  return <WorkspaceIssueSettings key={props.workspaceId} {...props} />;
}

function WorkspaceIssueSettings({ workspaceId, onError }: SettingsProps) {
  const t = useT();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [tested, setTested] = useState("");
  const [copied, setCopied] = useState("");
  const request = useCallback(
    (signal?: AbortSignal) => api<Overview>(`/api/issue-sync?workspace=${workspaceId}`, undefined, {}, signal),
    [workspaceId],
  );
  useAbortableTask(request, { onSuccess: setOverview, onError: () => setOverview(null) });
  const load = () => request().then(setOverview).catch(() => setOverview(null));
  if (!overview?.available) return null;
  const work = async (fn: () => Promise<void>) => {
    setBusy(true);
    const run = async () => {
      try {
        await fn();
        return true;
      } catch (error) {
        onError(serverMessage(errorMessage(error) ?? ""));
        return false;
      }
    };
    return await run().finally(() => {
      setBusy(false);
    });
  };
  const input = (d: Draft) => ({
    id: d.id,
    provider: d.provider,
    baseUrl: d.baseUrl.trim(),
    repo: d.repo.trim(),
    ...(!!d.token.trim() && { token: d.token.trim() }),
    people: parsePeople(d.people),
  });
  const test = (d: Draft) =>
    work(async () => {
      setTested("");
      const result = await api<{ repo: string }>("/api/issue-sync", { op: "test", workspaceId, ...input(d) });
      setTested(t(`Verbunden mit ${result.repo}.`, `Connected to ${result.repo}.`));
    });
  const save = (d: Draft) =>
    work(async () => {
      await api("/api/command", { action: "issueSync.connect", workspaceId, ...input(d) });
      setDraft(null);
      setTested("");
      await load();
    });
  const remove = async (c: Connection) => {
    if (!(await confirmDanger(t("Verbindung entfernen? Die Synchronisierung der verbundenen Datenbanken endet; Einträge und Issues bleiben.", "Remove the connection? The sync of the connected databases ends; records and issues stay."), t("Entfernen", "Remove")))) return;
    await work(async () => {
      await api("/api/command", { action: "issueSync.disconnect", workspaceId, id: c.id });
      await load();
    });
  };
  // A refused clipboard (#747): the field gets the focus, which selects it.
  const copy = async (field: Element | null, text: string, what: string) => {
    if (await copyToClipboard(text)) {
      setCopied(what);
      setTimeout(() => setCopied(""), 1500);
    } else {
      if (field instanceof HTMLInputElement) field.focus();
      onError(copyRefusedText(t));
    }
  };
  const forgejo = draft?.provider === "forgejo";
  // Where the webhook is set up, per provider.
  const hookHint = (provider: Provider) =>
    provider === "github"
      ? t(
          "Repository → Settings → Webhooks: Adresse, Content type application/json, Secret, Ereignisse „Issues“ und „Issue comments“.",
          "Repository → Settings → Webhooks: address, content type application/json, secret, events “Issues” and “Issue comments”.",
        )
      : provider === "gitlab"
        ? t("Projekt → Einstellungen → Webhooks: Adresse, Secret token, Trigger „Issues events“ und „Comments“.", "Project → Settings → Webhooks: address, secret token, triggers “Issues events” and “Comments”.")
        : t(
            "Repository → Einstellungen → Webhooks → Webhook hinzufügen → Forgejo (bzw. Gitea): Adresse, POST, Content type application/json, Secret, eigene Ereignisse „Issues“ und „Issue-Kommentare“.",
            "Repository → Settings → Webhooks → Add webhook → Forgejo (or Gitea): address, POST, content type application/json, secret, custom events “Issues” and “Issue comments”.",
          );
  const connectButton = (
    <button
      type="button"
      className="button"
      onClick={() => {
        setTested("");
        setDraft({ ...emptyDraft });
      }}
    >
      <Plus aria-hidden /> {t("GitHub, GitLab oder Forgejo verbinden", "Connect GitHub, GitLab or Forgejo")}
    </button>
  );
  const copyField = (id: string, label: string, value: string, what: string) => (
    <SettingRow wide id={id} label={label}>
      <div className="copy-field flex gap-fixed-6">
        <input id={id} readOnly value={value} onFocus={(e) => e.target.select()} />
        <button type="button" className="button" onClick={(e) => copy(e.currentTarget.previousElementSibling, value, what)}>
          <Copy aria-hidden /> {copied === what ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
        </button>
      </div>
    </SettingRow>
  );
  return (
    <SettingGroup
      id="issues"
      title={t("Issues aus GitHub, GitLab und Forgejo/Gitea", "GitHub, GitLab and Forgejo/Gitea issues")}
      description={t(
        "Verbinde einen Anbieter, um Datenbanken mit den Issues eines Repositorys zu synchronisieren – in beide Richtungen oder nur in eine. Die Zuordnung legst du in der Datenbank fest („…“ → Issues synchronisieren). Die Synchronisierung handelt als die Person, die die Verbindung einrichtet.",
        "Connect a provider to sync databases with the issues of a repository – both ways or only one. The mapping is set in the database (“…” → Sync issues). The sync acts as the person who sets up the connection.",
      )}
      actions={!draft && overview.connections.length > 0 ? connectButton : undefined}
    >
      {!overview.connections.length && !draft && (
        <div className="setting-row wide">
          <EmptyState icon={<GithubLogo size={20} />} title={t("Noch keine Verbindung", "No connection yet")} action={connectButton}>
            {t("Ein Zugangstoken mit dem Recht, Issues zu lesen und zu schreiben, genügt.", "An access token that may read and write issues is enough.")}
          </EmptyState>
        </div>
      )}
      {overview.connections.map((c) => {
        const failing = !c.active || !!c.error;
        return (
          <div key={c.id} className="issue-sync-connection [.issue-sync-connection+&]:border-t-4 [.issue-sync-connection+&]:border-t-hover [&_.setting-row.wide]:pt-1 [&_.setting-row.wide]:[border-top:0]">
            <SettingRow
              label={`${ISSUE_PROVIDER_NAMES[c.provider]}${c.baseUrl ? ` · ${c.baseUrl}` : ""}${c.repo ? ` · ${c.repo}` : ""}`}
              description={
                <>
                  {t("Verbunden von", "Connected by")} {c.connectedBy || "?"}
                  {!c.active && ` · ${t("pausiert: die Person ist nicht mehr Eigentümer – bitte das Token neu speichern", "paused: the person is no longer an owner – please save the token again")}`}
                  {c.error ? <span className="error"> · {serverMessage(c.error)}</span> : ""}
                  {c.backoffUntil ? ` · ${t("Ratenlimit bis", "Rate limit until")} ${when(c.backoffUntil)}` : ""}
                </>
              }
            >
              <StatusBadge tone={failing ? (c.active ? "error" : "warn") : "ok"}>{!c.active ? t("Pausiert", "Paused") : c.error ? t("Fehler", "Error") : t("Verbunden", "Connected")}</StatusBadge>
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => {
                  setTested("");
                  setDraft({ id: c.id, provider: c.provider, baseUrl: c.baseUrl, repo: c.repo, token: "", people: c.people.map((p) => `${p.login} = ${p.email}`).join("\n") });
                }}
              >
                {t("Bearbeiten", "Edit")}
              </button>
              <button type="button" className="button danger" disabled={busy} onClick={() => remove(c)}>
                <Trash aria-hidden /> {t("Entfernen", "Remove")}
              </button>
            </SettingRow>
            {copyField(`hook-url-${c.id}`, t("Webhook-Adresse (Ereignisse: Issues, Kommentare)", "Webhook address (events: issues, comments)"), c.hookUrl, `url-${c.id}`)}
            {c.hookSecret && copyField(`hook-secret-${c.id}`, c.provider === "gitlab" ? t("Secret token", "Secret token") : t("Secret", "Secret"), c.hookSecret, `secret-${c.id}`)}
            <div className="setting-row wide">
              <small className="muted">{hookHint(c.provider)}</small>
            </div>
            {c.databases.length > 0 && (
              <div className="setting-row wide">
                <ul className="m-0 display-grid gap-1 pl-4.5 text-md">
                  {c.databases.map((d) => (
                    <li key={d.pageId}>
                      <IssueProviderLogo provider={c.provider} /> <strong>{d.title}</strong> {d.locked ? <span className="muted">· {t("gesperrt", "locked")}</span> : `↔ ${d.repo}`}
                      <span className={d.state.error ? "error" : "muted"}>
                        {d.state.lastPull ? ` · ${t("Abgerufen", "Pulled")} ${when(d.state.lastPull)}` : ""}
                        {d.state.lastPush ? ` · ${t("Übertragen", "Pushed")} ${when(d.state.lastPush)}` : ""}
                        {d.state.error ? ` · ${serverMessage(d.state.error)}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        );
      })}
      {draft && (
        <div className="setting-row wide display-grid gap-3 bg-surface [&_label]:m-0 [&_label]:display-grid [&_label]:gap-1.25 [&_label]:text-md [&_label]:text-secondary-text" role="group" aria-label={draft.id ? t("Verbindung bearbeiten", "Edit connection") : t("Neue Verbindung", "New connection")}>
          <ProviderServerFields provider={draft.provider} baseUrl={draft.baseUrl} allowedHosts={overview.allowedHosts} busy={busy} onChange={(patch) => setDraft({ ...draft, ...patch })} />
          <label>
            {draft.provider === "gitlab" ? t("Projekt (gruppe/projekt)", "Project (group/project)") : t("Repository (besitzer/name)", "Repository (owner/name)")}
            <input className={CONTROL.lg} value={draft.repo} onChange={(e) => setDraft({ ...draft, repo: e.target.value })} placeholder={draft.provider === "gitlab" ? "team/app" : "acme/web"} maxLength={300} disabled={busy} autoComplete="off" />
          </label>
          <label>
            {forgejo
              ? t("Zugangstoken (Berechtigungen write:issue und read:repository)", "Access token (permissions write:issue and read:repository)")
              : t("Zugangstoken (Issues lesen und schreiben)", "Access token (read and write issues)")}
            <input
              className={CONTROL.lg}
              type="password"
              value={draft.token}
              onChange={(e) => setDraft({ ...draft, token: e.target.value })}
              placeholder={draft.id ? t("Gespeichert – leer lassen, um es zu behalten", "Stored – leave empty to keep it") : ""}
              maxLength={1000}
              disabled={busy}
              autoComplete="new-password"
            />
          </label>
          <label>
            {t("Personen: je Zeile „Login = E-Mail“ eines Mitglieds (für Zuständige)", "People: one “login = e-mail” of a member per line (for assignees)")}
            <textarea className="w-full" value={draft.people} onChange={(e) => setDraft({ ...draft, people: e.target.value })} rows={3} disabled={busy} placeholder="octocat = ada@example.org" />
          </label>
          {tested && (
            <p className="save-state gap-fixed-6 min-h-fixed-20 saved" role="status">
              {tested}
            </p>
          )}
          <div className="account-form-actions flex flex-wrap gap-fixed-8">
            <button type="button" className="button" disabled={busy || !draft.repo.trim() || (!draft.token.trim() && !draft.id) || (forgejo && !draft.baseUrl.trim())} onClick={() => test(draft)}>
              {t("Verbindung testen", "Test connection")}
            </button>
            <button type="button" className="button primary" disabled={busy || (!draft.token.trim() && !draft.id) || (forgejo && !draft.baseUrl.trim())} onClick={() => save(draft)}>
              {t("Speichern", "Save")}
            </button>
            <button type="button" className="button" disabled={busy} onClick={() => setDraft(null)}>
              {t("Abbrechen", "Cancel")}
            </button>
          </div>
        </div>
      )}
    </SettingGroup>
  );
}
