"use client";
// Administration → Überwachung → Fehler im Detail (#settings/instance/monitoring/errors):
// where the 5xx answers come from – one row per kind of error (route or
// command, error name, short message, count in the range, trend, last
// time); opened, its occurrences (time, request id, status, instance,
// version, role) and the stack frames. Per group its build-independent
// signature, "GitHub-Issue öffnen" (a preview of exactly the public report –
// modules/platform/error-report.ts publicReport, no request ids or host names – then the
// new issue in a new tab, built in the browser), "Schon gemeldet?" (GitHub's
// search for the signature), "Als gemeldet markieren" and "Stummschalten"
// (for the weekly digest, modules/admin/error-digest.ts), and an internal plain-text
// report with request ids for this instance's log. The switch
// "Wöchentliche Fehlerübersicht" below the list. A click on the error chart
// above filters to that time slot.
// Data: /api/admin/monitoring?view=errors (modules/platform/error-details.ts), loaded
// when the section opens and whenever the dashboard counts new errors.
//
// Below it, "Fehler bei Fremddiensten" (#settings/instance/monitoring/upstream, #514):
// 5xx answers that report a failing third-party service (AI provider,
// linked site, image search, calendar server …) – counted apart from the
// server errors, per place, service and host with count and last time.
// Data: /api/admin/monitoring?view=upstream.
import { monitoringLabel } from "./monitoring-parts";
import { isOneOf } from "@/modules/shared/is-one-of";
import { detailSubhead } from "./monitoring-subhead";
import { monitoringCardBody } from "./monitoring-card-body";
import { monitoringRange } from "./monitoring-toolbar";
import { useState, useMemo } from "react";
import { ArrowClockwise, ArrowSquareOut, CheckCircle, Copy, GithubLogo, MagnifyingGlass, Trash, X } from "@phosphor-icons/react";
import type { ErrorDetails, UpstreamFailures } from "@/modules/platform/error-details";
import { frameText, githubSearchUrl, issueReport, publicReport, type BuildVersion, type ErrorGroupView, type ErrorOccurrence, type UpstreamFailureView } from "@/modules/platform/error-report";
import { disclosure } from "./monitoring-disclosure";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { classifyError, describeError } from "@/modules/shared/error-kinds";
import { api } from "@/modules/ui/ui/ui";
import { useSettingsResource } from "../panel-resource";
import { Sparkline } from "@/modules/ui/ui/sparkline";
import { SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, ResponsiveTable, SaveState, StatusBadge, Switch, useSaveState } from "@/modules/ui/ui/form-primitives";
import { useAdmin } from "../admin-context";
import { ago, clock, dateTime, num } from "./monitoring-format";
import { ErrorIssueDialog, MarkReportedDialog } from "./error-issue-dialog";

type T = (de: string, en: string) => string;
type Range = "1h" | "24h" | "7d";
// The range in the public report (always English, like the issue).
const RANGE_LABEL = { "1h": "the last hour", "24h": "the last 24 hours", "7d": "the last 7 days" } satisfies Record<Range, string>;
export type ErrorSlot = { from: number; to: number };

const roleName = (role: ErrorOccurrence["role"], t: T) =>
  monitoringLabel({
    admin: t("Administration", "Administrator"),
    member: t("Mitglied", "Member"),
    demo: t("Demo", "Demo"),
    guest: t("Gast (Freigabe)", "Guest (shared link)"),
    anonymous: t("nicht angemeldet", "not signed in"),
    token: t("API-Token", "API token"),
    mcp: "MCP",
  }, role) || "–";
const kindName = (g: ErrorGroupView, t: T) => (g.kind === "worker" ? t("Hintergrunddienst", "Background worker") : g.kind === "job" ? t("Hintergrundauftrag", "Background job") : null);

// Failures of a group inside [from, to): its buckets that overlap the slot.
function inSlot(g: ErrorGroupView, step: number, slot: ErrorSlot) {
  return g.buckets.reduce((a, [at, n]) => (at < slot.to && at + step > slot.from ? a + n : a), 0);
}
// The trend over the range: 12 values of 5 minutes (1 hour), 24 hours
// (24 hours) or 28 quarter days (7 days).
function trend(g: ErrorGroupView, since: number, now: number) {
  const span = now - since;
  const steps = span <= 3_600_000 ? 12 : span <= 86_400_000 ? 24 : 28;
  const size = span / steps;
  const values = Array.from({ length: steps }, () => 0);
  for (const [at, n] of g.buckets) {
    const i = Math.floor((at - since) / size);
    if (i >= 0 && i < steps) values[i] += n;
    else if (i < 0 && at + size > since) values[0] += n;
  }
  return values;
}

export function ErrorDetailsCard({ range, refreshKey, slot, onSlot }: { range: Range; refreshKey: number; slot: ErrorSlot | null; onSlot: (slot: ErrorSlot | null) => void }) {
  const t = useT();
  const { onError } = useAdmin();
  const { query, replace: setData } = useSettingsResource<ErrorDetails>(`/api/admin/monitoring?view=errors&range=${range}`, { refreshKey });
  const { refetch: load } = query;
  const data = query.isError ? undefined : query.data;
  const failed = query.isError ? describeError({ kind: classifyError(query.error).kind }, t).title : "";
  const [sort, setSort] = useState<"last" | "count">("last");
  const [busy, setBusy] = useState(false);
  const clear = async () => {
    const work = async () => {
      try {
        if (!(await confirmDanger(t("Alle Fehlerdetails löschen? Die Zählung der Fehler (5xx) bleibt.", "Clear all error details? The count of errors (5xx) stays."), t("Löschen", "Delete")))) return;
        setBusy(true);
        await setData(await api<ErrorDetails>("/api/admin/monitoring", { action: "errors.clear" }));
        onSlot(null);
      } catch (error) {
        onError(describeError({ kind: classifyError(error).kind }, t).title);
      }
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  // "Ago" is counted from when the data arrived: a read the compiler can key
  // on (a bare Date.now() is cached once and outlives every reload).
  const now = query.dataUpdatedAt;
  const groups = useMemo(() => {
    if (!data) return [];
    const list = data.groups.map((g) => ({ g, n: slot ? inSlot(g, data.step, slot) : g.inRange }));
    const shown = slot ? list.filter((x) => x.n > 0) : list;
    return shown.sort((a, b) => (sort === "count" ? b.n - a.n || b.g.lastSeen - a.g.lastSeen : b.g.lastSeen - a.g.lastSeen));
  }, [data, slot, sort]);
  const slotLabel = slot ? `${dateTime(slot.from)}–${clock(slot.to)}` : "";
  return (
    <section className="setting-group mon-card mon-errors-card" id="errors" aria-labelledby="errors-title">
      <header>
        <div>
          <h2 id="errors-title">{t("Fehler im Detail", "Errors in detail")}</h2>
          <p>
            {t("Woher die Fehler (5xx) kommen – je Art eines Fehlers mit Route, Meldung und Stelle im Code.", "Where the errors (5xx) come from – per kind of error with route, message and place in the code.")}
            {data ? ` ${t(`Aufbewahrt ${data.keep.days} Tage, höchstens ${data.keep.maxGroups} Arten.`, `Kept ${data.keep.days} days, at most ${data.keep.maxGroups} kinds.`)}` : ""}
          </p>
        </div>
        <div className="setting-group-actions flex flex-wrap gap-fixed-8">
          <button type="button" className="button compact" onClick={() => load()} aria-label={t("Neu laden", "Reload")} title={t("Neu laden", "Reload")}>
            <ArrowClockwise size={16} aria-hidden />
          </button>
          {!!data?.groups.length && (
            <button type="button" className="button compact danger" onClick={clear} disabled={busy}>
              <Trash size={15} aria-hidden /> {t("Zurücksetzen", "Clear")}
            </button>
          )}
        </div>
      </header>
      <div className={monitoringCardBody}>
        {!data ? (
          failed ? <p className="muted">{failed}</p> : <p className="muted">{t("Lädt …", "Loading …")}</p>
        ) : !data.groups.length ? (
          <EmptyState icon={<CheckCircle size={20} />} title={t("Keine Fehler in den letzten 14 Tagen.", "No errors in the last 14 days.")}>
            {t("Sobald der Server mit 500–599 antwortet, steht hier, wo es passiert ist.", "As soon as the server answers with 500–599, this shows where it happened.")}
          </EmptyState>
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-[0.8125rem]">
              {slot ? (
                <span className="inline-flex items-center gap-1 rounded-control border border-tile-edge-strong bg-blue-light py-0.5 pr-1 pl-2.5 text-foreground">
                  {t(`Nur ${slotLabel}`, `Only ${slotLabel}`)}
                  <button type="button" className="icon-button" onClick={() => onSlot(null)} aria-label={t("Filter aufheben", "Clear filter")} title={t("Filter aufheben", "Clear filter")}>
                    <X size={14} aria-hidden />
                  </button>
                </span>
              ) : (
                <span className="muted">{t("Tipp: Ein Klick ins Fehlerdiagramm zeigt nur diesen Zeitraum.", "Tip: a click into the error chart shows only that time slot.")}</span>
              )}
              <label className={monitoringRange}>
                <span>{t("Sortieren", "Sort")}</span>
                <select value={sort} onChange={(e) => {
                  const { value } = e.target;
                  if (isOneOf(["last", "count"], value)) setSort(value);
                }}>
                  <option value="last">{t("zuletzt aufgetreten", "last seen")}</option>
                  <option value="count">{t("Anzahl", "count")}</option>
                </select>
              </label>
            </div>
            {!groups.length ? (
              <p className="muted">{t("In diesem Zeitraum keine Fehler mit Details.", "No errors with details in this time slot.")}</p>
            ) : (
              <ul className={disclosure.list} aria-label={t("Fehlerarten", "Kinds of errors")}>
                {groups.map(({ g, n }) => (
                  <ErrorGroup key={g.fingerprint} g={g} n={n} values={trend(g, data.since, now)} t={t} now={now} build={data.build} range={data.range} onData={setData} />
                ))}
              </ul>
            )}
            {data.total > data.groups.length && (
              <p className="muted">{t(`Die ${num(data.groups.length)} zuletzt aufgetretenen von ${num(data.total)} Fehlerarten.`, `The ${num(data.groups.length)} most recent of ${num(data.total)} kinds of errors.`)}</p>
            )}
          </>
        )}
        {data?.digest && <DigestSwitch enabled={data.digest.enabled} onData={setData} />}
      </div>
    </section>
  );
}

// "Wöchentliche Fehlerübersicht": on Mondays one notification to the
// administrators (modules/admin/error-digest.ts).
function DigestSwitch({ enabled, onData }: { enabled: boolean; onData: (d: ErrorDetails) => Promise<void> | undefined }) {
  const t = useT();
  const [status, run] = useSaveState();
  const [on, setOn] = useState(enabled);
  const [previous, setPrevious] = useState(enabled);
  if (previous !== enabled) {
    setPrevious(enabled);
    setOn(enabled);
  }
  return (
    <div className="mt-3 border-t border-border pt-1">
      <SettingRow
        label={t("Wöchentliche Fehlerübersicht", "Weekly error summary")}
        description={t(
          "Montags eine Benachrichtigung an die Administration: Fehler, die in der letzten Woche neu waren oder nach vier ruhigen Wochen wiederkamen – nur Anzahl, Route und Fehlername. Gemeldete und stummgeschaltete fehlen.",
          "On Mondays one notification to the administrators: errors that were new in the last week or came back after four quiet weeks – only count, route and error name. Reported and muted ones are left out.",
        )}
      >
        <SaveState status={status} />
        <Switch
          checked={on}
          disabled={status.state === "saving"}
          label={t("Wöchentliche Fehlerübersicht", "Weekly error summary")}
          onChange={(next) => {
            setOn(next);
            return run(async () => {
              try {
                await onData(await api<ErrorDetails>("/api/admin/monitoring", { action: "errors.digest", enabled: next }));
              } catch {
                setOn(enabled);
                throw new Error(t("Nicht gespeichert", "Not saved"));
              }
            });
          }}
        />
      </SettingRow>
    </div>
  );
}

function ErrorGroup({
  g,
  n,
  values,
  t,
  now,
  build,
  range,
  onData,
}: {
  g: ErrorGroupView;
  n: number;
  values: number[];
  t: T;
  now: number;
  build: BuildVersion;
  range: Range;
  onData: (d: ErrorDetails) => Promise<void> | undefined;
}) {
  const { onError } = useAdmin();
  const [copied, setCopied] = useState<"" | "report" | "stack">("");
  const [dialog, setDialog] = useState<"" | "issue" | "reported">("");
  const [busy, setBusy] = useState(false);
  type ErrorAction = { action: "errors.mute"; weeks: number } | { action: "errors.reported"; reported: boolean; issueUrl?: string };
  const mark = async (body: ErrorAction) => {
    setBusy(true);
    const work = async () => {
      try {
        await onData(await api<ErrorDetails>("/api/admin/monitoring", { ...body, signature: g.signature }));
      } catch (error) {
        throw new Error(describeError({ kind: classifyError(error).kind }, t).title);
      }
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  const act = (body: ErrorAction) => mark(body).catch((error: Error) => onError(error.message));
  const reported = !!g.mark?.reportedAt;
  const muted = g.mark?.mutedUntil ?? null;
  const copy = async (what: "report" | "stack", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopied("");
      onError(t("Kopieren fehlgeschlagen.", "Copying failed."));
    }
  };
  const where = g.action ? `${g.route} · ${g.action}` : g.route;
  const kind = kindName(g, t);
  const stack = g.frames.map((f) => `at ${frameText(f)}`).join("\n");
  return (
    <li className={disclosure.row}>
      <details className="min-w-0">
        <summary className={disclosure.summary}>
          <span className={disclosure.main}>
            <code className={disclosure.where}>{where}</code>
            <span className={disclosure.what}>
              <strong className="font-semibold text-monitoring-error dark:text-monitoring-error-dark">{g.name}</strong>
              {g.message && <span> {g.message}</span>}
            </span>
            {(reported || muted) && (
              <span className="flex flex-wrap gap-1.5">
                {reported && <StatusBadge tone="info">{t("Gemeldet", "Reported")}</StatusBadge>}
                {muted && <StatusBadge tone="off">{t(`Stumm bis ${dateTime(muted)}`, `Muted until ${dateTime(muted)}`)}</StatusBadge>}
              </span>
            )}
            <small className="muted text-[0.75rem]">
              {kind ? `${kind} · ` : ""}
              {t(`Status ${g.status} · zuletzt ${ago(g.lastSeen, t, now)} · insgesamt ${num(g.count)}`, `status ${g.status} · last ${ago(g.lastSeen, t, now)} · ${num(g.count)} in total`)}
              {g.dbCode ? ` · ${g.dbCode}` : ""}
            </small>
          </span>
          <span className="display-grid w-23 justify-items-end gap-0.5 monitoring-narrow:w-auto monitoring-narrow:grid-flow-col monitoring-narrow:items-center monitoring-narrow:justify-start monitoring-narrow:gap-2.5">
            <strong className="text-[1.0625rem] font-semibold tabular-nums">{num(n)}</strong>
            <span className="block w-23" aria-hidden>
              <Sparkline values={values} label={t("Verlauf im Zeitraum", "Trend in the range")} tone={2} height={22} />
            </span>
          </span>
        </summary>
        <div className={disclosure.body}>
          <h3 className={detailSubhead}>{t("Stelle im Code", "Place in the code")}</h3>
          {g.frames.length ? (
            <>
              <pre className={`${disclosure.stack} overflow-x-auto whitespace-pre`} role="region" tabIndex={0} aria-label={t("Stack-Frames", "Stack frames")}>
                {stack}
              </pre>
              {!g.frames.some((f) => f.mapped) && (
                <p className={disclosure.hint}>
                  {t("Kompilierte Dateien: die Quellen stehen nur mit den Source-Maps des Builds daneben (nicht im Docker-Image).", "Compiled files: the sources show only with the build's source maps next to them (not in the Docker image).")}
                </p>
              )}
            </>
          ) : (
            <p className="muted">{t("Keine Ausnahme bekannt – die Antwort selbst hatte diesen Status.", "No exception known – the answer itself had this status.")}</p>
          )}
          <h3 className={detailSubhead}>{t("Vorkommen", "Occurrences")}</h3>
          <ResponsiveTable
            label={t("Vorkommen", "Occurrences")}
            rows={g.occurrences}
            rowKey={(o) => `${o.at}-${o.requestId}`}
            columns={[
              { key: "at", header: t("Zeit", "Time"), primary: true, render: (o) => dateTime(o.at) },
              { key: "id", header: t("Fehler-ID", "Error ID"), render: (o) => <code>{o.requestId || "–"}</code> },
              { key: "status", header: "Status", render: (o) => String(o.status) },
              { key: "node", header: t("Instanz", "Instance"), render: (o) => o.node || "–", hideOnPhone: true },
              { key: "version", header: "Version", render: (o) => o.version || "–" },
              { key: "role", header: t("Rolle", "Role"), render: (o) => roleName(o.role, t) },
            ]}
          />
          <h3 className={detailSubhead}>{t("Melden", "Report||verb")}</h3>
          <p className={disclosure.hint}>
            {t("Signatur – gleich in jedem Build, damit ein Issue zu finden ist:", "Signature – the same in every build, so an issue can be found:")} <code>{g.signature}</code>
            {reported && g.mark?.issueUrl && (
              <>
                {" · "}
                <a href={g.mark.issueUrl} target="_blank" rel="noopener noreferrer">
                  {t("Gemeldetes Issue", "Reported issue")} <ArrowSquareOut size={12} aria-hidden />
                </a>
              </>
            )}
          </p>
          <div className={disclosure.actions}>
            <button type="button" className="button compact primary" onClick={() => setDialog("issue")}>
              <GithubLogo size={15} aria-hidden /> {t("GitHub-Issue öffnen", "Open GitHub issue")}
            </button>
            <a className="button compact" href={githubSearchUrl(g.signature)} target="_blank" rel="noopener noreferrer">
              <MagnifyingGlass size={15} aria-hidden /> {t("Schon gemeldet?", "Already reported?")}
            </a>
            {reported ? (
              <button type="button" className="button compact" disabled={busy} onClick={() => act({ action: "errors.reported", reported: false })}>
                {t("Nicht mehr als gemeldet markieren", "Unmark as reported")}
              </button>
            ) : (
              <button type="button" className="button compact" disabled={busy} onClick={() => setDialog("reported")}>
                {t("Als gemeldet markieren", "Mark as reported")}
              </button>
            )}
            {muted ? (
              <button type="button" className="button compact" disabled={busy} onClick={() => act({ action: "errors.mute", weeks: 0 })}>
                {t("Stummschaltung aufheben", "Unmute")}
              </button>
            ) : (
              <label className={monitoringRange}>
                <span>{t("Stummschalten", "Mute||error")}</span>
                <select value="" disabled={busy} onChange={(e) => e.target.value && act({ action: "errors.mute", weeks: Number(e.target.value) })}>
                  <option value="">{t("nicht stumm", "not muted")}</option>
                  <option value="1">{t("1 Woche", "1 week")}</option>
                  <option value="4">{t("4 Wochen", "4 weeks")}</option>
                  <option value="12">{t("12 Wochen", "12 weeks")}</option>
                  <option value="52">{t("1 Jahr", "1 year")}</option>
                </select>
              </label>
            )}
          </div>
          <div className={disclosure.actions}>
            <button
              type="button"
              className="button compact"
              onClick={() => copy("report", issueReport(g))}
              title={t("Mit Fehler-IDs und Instanznamen – zum Suchen im Log dieser Instanz, nicht für ein öffentliches Issue.", "With error IDs and instance names – to search this instance's log, not for a public issue.")}
            >
              <Copy size={15} aria-hidden /> {copied === "report" ? t("Kopiert", "Copied") : t("Intern kopieren (mit Fehler-IDs)", "Copy internal report (with error IDs)")}
            </button>
            {!!g.frames.length && (
              <button type="button" className="button compact" onClick={() => copy("stack", stack)}>
                {copied === "stack" ? t("Kopiert", "Copied") : t("Stack kopieren", "Copy stack")}
              </button>
            )}
          </div>
        </div>
      </details>
      {dialog === "issue" && <ErrorIssueDialog report={publicReport(g, build, RANGE_LABEL[range])} onClose={() => setDialog("")} />}
      {dialog === "reported" && <MarkReportedDialog onClose={() => setDialog("")} onSave={(issueUrl) => mark({ action: "errors.reported", reported: true, ...(!!issueUrl && { issueUrl }) })} />}
    </li>
  );
}

// The third-party service by its key (modules/auth/auth.ts HttpError `upstream`).
const serviceName = (service: string, t: T) =>
  monitoringLabel({
    ai: t("KI-Anbieter", "AI provider"),
    oembed: t("Verlinkte Seite (Einbettung)", "Linked site (embed)"),
    web: t("Website", "Website"),
    "image-search": t("Bildsuche", "Image search"),
    "image-library": t("Bildbibliothek", "Image library"),
    "gif-search": t("GIF-Suche", "GIF search"),
    calendar: t("Kalenderanbieter", "Calendar provider"),
    "calendar-feed": t("Kalender-Abo (ICS)", "Calendar feed (ICS)"),
    telegram: "Telegram",
    git: t("Git-Anbieter", "Git provider"),
    sftp: t("SFTP-Server", "SFTP server"),
    s3: t("S3-Speicher", "S3 storage"),
    netbox: "NetBox",
    ldap: t("Verzeichnisdienst (LDAP)", "Directory service (LDAP)"),
    notion: "Notion",
    bookstack: "BookStack",
    "instance-move": t("Quell-Instanz (Umzug)", "Source instance (move)"),
    doi: t("DOI-Auflösung", "DOI resolver"),
    smtp: t("Mailserver (SMTP)", "Mail server (SMTP)"),
    transcription: t("Transkriptionsdienst", "Transcription service"),
  }, service) || service;

export function UpstreamFailuresCard({ range, refreshKey }: { range: Range; refreshKey: number }) {
  const t = useT();
  const { query } = useSettingsResource<UpstreamFailures>(`/api/admin/monitoring?view=upstream&range=${range}`, { refreshKey });
  const { refetch: load } = query;
  const data = query.isError ? undefined : query.data;
  const failed = query.isError ? describeError({ kind: classifyError(query.error).kind }, t).title : "";
  // "Ago" is counted from when the data arrived: a read the compiler can key
  // on (a bare Date.now() is cached once and outlives every reload).
  const now = query.dataUpdatedAt;
  return (
    <section className="setting-group mon-card" id="upstream" aria-labelledby="upstream-title">
      <header>
        <div>
          <h2 id="upstream-title">{t("Fehler bei Fremddiensten", "Errors from external services")}</h2>
          <p>
            {t(
              "Antworten mit 502–504, weil ein anderer Dienst versagt hat – etwa der KI-Anbieter, eine verlinkte Seite oder die Bildsuche. Sie zählen nicht als Serverfehler (5xx) oben.",
              "Answers with 502–504 because another service failed – such as the AI provider, a linked site or the image search. They do not count as server errors (5xx) above.",
            )}
          </p>
        </div>
        <div className="setting-group-actions flex flex-wrap gap-fixed-8">
          <button type="button" className="button compact" onClick={() => load()} aria-label={t("Neu laden", "Reload")} title={t("Neu laden", "Reload")}>
            <ArrowClockwise size={16} aria-hidden />
          </button>
        </div>
      </header>
      <div className={monitoringCardBody}>
        {!data ? (
          failed ? <p className="muted">{failed}</p> : <p className="muted">{t("Lädt …", "Loading …")}</p>
        ) : !data.items.length ? (
          <EmptyState icon={<CheckCircle size={20} />} title={t("Keine Fehler bei Fremddiensten in den letzten 14 Tagen.", "No errors from external services in the last 14 days.")} />
        ) : (
          <ResponsiveTable<UpstreamFailureView>
            label={t("Fehler bei Fremddiensten", "Errors from external services")}
            rows={data.items}
            rowKey={(u) => u.key}
            columns={[
              { key: "service", header: t("Dienst", "Service"), primary: true, render: (u) => <span title={u.message || undefined}>{serviceName(u.service, t)}</span> },
              { key: "host", header: "Host", render: (u) => (u.host ? <code>{u.host}</code> : "–") },
              {
                key: "where",
                header: t("Wo", "Where"),
                render: (u) => <code>{u.action ? `${u.route} · ${u.action}` : u.route}</code>,
                hideOnPhone: true,
              },
              { key: "status", header: "Status", render: (u) => String(u.status), hideOnPhone: true },
              { key: "count", header: t("Anzahl", "Count"), align: "end", render: (u) => (u.inRange === u.count ? num(u.count) : t(`${num(u.inRange)} (insgesamt ${num(u.count)})`, `${num(u.inRange)} (${num(u.count)} in total)`)) },
              { key: "last", header: t("Zuletzt", "Last"), render: (u) => ago(u.lastSeen, t, now) },
            ]}
          />
        )}
      </div>
    </section>
  );
}
