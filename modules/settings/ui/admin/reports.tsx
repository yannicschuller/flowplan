"use client";
// Administration → Meldungen (/api/admin/reports, modules/publishing/content-reports.ts):
// what visitors reported through "Inhalt melden" under published and shared
// pages and public forms – open ones first, filtered by state and reason,
// searchable – and one report on its own page with the decision: end the
// publication or link, additionally suspend the account that published, or
// dismiss; each with an optional note that goes into the notices. Below the
// list the switch "Meldungen auf öffentlichen Seiten" and a contact line.
// Anchors: #settings/instance/reports/<list|settings>; a report's page:
// #settings/instance/reports/report/<id>.
import { isOneOf } from "@/modules/shared/is-one-of";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { usePanelKey, waitForInput } from "@/modules/ui/ui/query-boundary";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useSettingsResource } from "../panel-resource";
import { useState } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { ArrowLeft, Flag, MagnifyingGlass, WarningCircle } from "@phosphor-icons/react";
import type { ReportDetail, reportList } from "@/modules/publishing/content-reports";
import { isReportReason, REPORT_REASON_TEXTS, REPORT_REASONS, type ReportDecision, type ReportTarget } from "@/modules/publishing/content-report-reasons";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { adminRequestError } from "../admin-directory";
import { api } from "@/modules/ui/ui/ui";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, StatusBadge } from "@/modules/ui/ui/form-primitives";
import { useAdmin, useAdminData } from "../admin-context";
import { AdminLoading } from "../shell";
import { dateTime } from "./monitoring-format";
import { InstanceSwitch, InstanceText } from "./parts";

type List = Awaited<ReturnType<typeof reportList>>;
type Item = List["items"][number];
type T = (de: string, en: string) => string;
const URL = "/api/admin/reports";
const PAGE = 30;

const reasonText = (reason: string, t: T) => (isReportReason(reason) ? t(REPORT_REASON_TEXTS[reason].de, REPORT_REASON_TEXTS[reason].en) : reason);
const targetText = (target: ReportTarget, t: T) =>
  target === "share_link"
    ? t("Freigabelink", "Share link")
    : target === "record_share"
      ? t("Geteilter Eintrag", "Shared record")
      : target === "form"
        ? t("Öffentliches Formular", "Public form")
        : target === "collect"
          ? t("Link zum Sammeln von Dateien", "Link to collect files")
          : t("Veröffentlichung", "Publication");
// The restriction's name for the kind of address.
const restrictLabel = (target: ReportTarget, t: T) =>
  target === "publication"
    ? t("Veröffentlichung beenden", "End publication")
    : target === "form"
      ? t("Formular schließen", "Close form")
      : target === "collect"
        ? t("Link löschen", "Delete link")
      : t("Freigabe deaktivieren", "Disable sharing");
const decisionText = (decision: ReportDecision | null, target: ReportTarget, t: T) =>
  decision === "dismissed"
    ? t("Abgewiesen", "Dismissed")
    : decision === "suspended"
      ? t("Eingeschränkt und Konto gesperrt", "Restricted and account suspended")
      : target === "publication"
        ? t("Veröffentlichung beendet", "Publication ended")
        : target === "form"
          ? t("Formular geschlossen", "Form closed")
          : target === "collect"
            ? t("Link gelöscht", "Link deleted")
          : t("Freigabe deaktiviert", "Sharing disabled");
const stateBadge = (i: Pick<Item, "status" | "decision" | "target" | "reason">, t: T) =>
  i.status === "open" ? (
    <StatusBadge tone={i.reason === "csam" ? "error" : "warn"}>{t("offen", "open")}</StatusBadge>
  ) : (
    <StatusBadge tone="off">{decisionText(i.decision, i.target, t)}</StatusBadge>
  );

function useReportRoute() {
  const read = () => (globalThis.location === undefined ? null : /^#(?:settings\/instance|admin)\/reports\/report\/([0-9a-f-]{36})$/.exec(location.hash)?.[1] ?? null);
  const [id, setId] = useState(read);
  useWindowListener("hashchange", () => setId(read()));
  return id;
}

export default function ReportsSection() {
  const id = useReportRoute();
  if (id) return <ReportPage key={id} id={id} />;
  return (
    <div className="content-reports">
      <ReportList />
      <ReportSettings />
    </div>
  );
}

type Filter = { status: "open" | "closed" | "all"; reason: string; q: string };

function ReportList() {
  const t = useT();
  const [filter, setFilter] = useState<Filter>({ status: "open", reason: "all", q: "" });
  const query = filter.q;
  const search = { ...filter, q: query.trim() };
  const queryKey = usePanelKey(["admin-reports", search]);
  const list = useInfiniteQuery({
    queryKey,
    enabled: !!queryKey[1],
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      if (!pageParam && search.q) await waitForInput(signal, 300);
      const params = new URLSearchParams({ ...search, offset: String(pageParam), limit: String(PAGE) });
      return api<List>(`${URL}?${params}`, undefined, {}, signal);
    },
    getNextPageParam: (last, _pages, offset) => {
      const next = offset + last.items.length;
      return last.items.length && next < last.total ? next : undefined;
    },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: "always",
  });
  const data = list.data?.pages[0];
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <SettingGroup
      id="list"
      title={t("Meldungen", "Reports")}
      description={t(
        "Was Besucher über „Inhalt melden“ unter veröffentlichten und geteilten Seiten und öffentlichen Formularen gemeldet haben. Offene zuerst – die älteste oben.",
        "What visitors reported through “Report content” under published and shared pages and public forms. Open ones first – the oldest on top.",
      )}
    >
      <div className="content-report-body p-[0_theme(--spacing-fixed-22)_theme(--spacing-fixed-20)]">
      <div className="content-report-filters flex flex-wrap gap-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)] [align-items:end] mb-fixed-16">
        <label>
          {t("Status", "Status")}
          <select value={filter.status} onChange={(e) => {
            const { value } = e.target;
            if (isOneOf(["open", "closed", "all"], value)) setFilter({ ...filter, status: value });
          }}>
            <option value="open">{t("Offen", "Open||task status")}</option>
            <option value="closed">{t("Entschieden", "Decided")}</option>
            <option value="all">{t("Alle", "All")}</option>
          </select>
        </label>
        <label>
          {t("Grund", "Reason")}
          <select value={filter.reason} onChange={(e) => setFilter({ ...filter, reason: e.target.value })}>
            <option value="all">{t("Alle Gründe", "All reasons")}</option>
            {REPORT_REASONS.map((r) => (
              <option key={r} value={r}>
                {reasonText(r, t)}
              </option>
            ))}
          </select>
        </label>
        <label className="content-report-search flex-[1_1_theme(--spacing-fixed-240)]">
          {t("Suchen", "Search")}
          <span className="content-report-search-field relative block">
            <MagnifyingGlass size={14} aria-hidden />
            <input type="search" value={query} onChange={(e) => setFilter({ ...filter, q: e.target.value })} placeholder={t("Nummer, Titel, Adresse, Text", "Number, title, address, text")} aria-label={t("Meldungen durchsuchen", "Search reports")} />
          </span>
        </label>
      </div>
      {list.isError && <p role="alert">{adminRequestError(list.error, t)}</p>}
      {!data ? (
        !list.isError && <AdminLoading />
      ) : !items.length ? (
        <EmptyState icon={<Flag size={20} />} title={filter.status === "open" && !filter.q && filter.reason === "all" ? t("Keine offenen Meldungen", "No open reports") : t("Keine Meldungen gefunden", "No reports found")}>
          {!data.enabled && t("Meldungen sind ausgeschaltet – unter öffentlichen Seiten steht kein Link „Inhalt melden“.", "Reports are switched off – public pages show no “Report content” link.")}
        </EmptyState>
      ) : (
        <>
          <ul className="content-report-list display-grid gap-fixed-8 m-[0_0_theme(--spacing-fixed-10)] p-[0] [list-style:none]" aria-label={t("Meldungen", "Reports")}>
            {items.map((i) => (
              <li key={i.id} className={i.status === "open" ? "open" : "closed"}>
                <a href={`#settings/instance/reports/report/${i.id}`}>
                  <span className="content-report-line flex flex-wrap items-center gap-fixed-8">
                    {stateBadge(i, t)}
                    <strong>{reasonText(i.reason, t)}</strong>
                    <span className="muted">{i.reference}</span>
                  </span>
                  <span className="content-report-title wrap-anywhere">{i.title || t("Ohne Titel", "Untitled")}</span>
                  <small className="muted">
                    {[targetText(i.target, t), dateTime(i.createdAt), i.status === "open" && !i.active ? t("nicht mehr öffentlich", "no longer public") : ""].filter(Boolean).join(" · ")}
                  </small>
                </a>
              </li>
            ))}
          </ul>
          <p className="muted small" role="status">
            {t(`${items.length} von ${data.total}`, `${items.length} of ${data.total}`)}
          </p>
          {list.hasNextPage && (
            <button type="button" className="button" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage({ cancelRefetch: false })}>
              {t("Weitere laden", "Load more")}
            </button>
          )}
        </>
      )}
      </div>
    </SettingGroup>
  );
}

function ReportSettings() {
  const t = useT();
  // The switch and the contact are instance settings (/api/admin).
  const { data } = useAdminData();
  return (
    <SettingGroup
      id="settings"
      title={t("Meldungen auf öffentlichen Seiten", "Reports on public pages")}
      description={t(
        "Unter veröffentlichten und geteilten Seiten, geteilten Einträgen und öffentlichen Formularen steht ein unauffälliger Link „Inhalt melden“. Jede Meldung kommt hierher und als Benachrichtigung an alle Administratoren (Einstellungen → Benachrichtigungen → Meldungen zu öffentlichen Inhalten).",
        "Under published and shared pages, shared records and public forms there is an unobtrusive “Report content” link. Every report arrives here and as a notification to all administrators (Settings → Notifications → Reports of public content).",
      )}
    >
      {!data && <AdminLoading />}
      <InstanceSwitch
        disabled={!data}
        field="contentReports"
        label={t("Meldungen auf öffentlichen Seiten", "Reports on public pages")}
        description={t(
          "Aus: Kein Link „Inhalt melden“, das Meldeformular gibt es nicht. Vorhandene Meldungen bleiben hier und lassen sich weiter entscheiden.",
          "Off: no “Report content” link, the report form does not exist. Existing reports stay here and can still be decided.",
        )}
      />
      <InstanceText
        field="contentReportsContact"
        maxLength={300}
        label={t("Kontakt für Meldungen", "Contact for reports")}
        placeholder={t("z. B. abuse@example.org", "e.g. abuse@example.org")}
        description={t(
          "Steht im Meldeformular und in den Benachrichtigungen als Ansprechpartner für Rückfragen und Widerspruch. Leer: „die Administration dieser Instanz“.",
          "Shown on the report form and in the notices as the contact for questions and objections. Empty: “the administration of this instance”.",
        )}
      />
    </SettingGroup>
  );
}

// One report: what was reported, by whom (until decided), and the decision.
function ReportPage({ id }: { id: string }) {
  const t = useT();
  const { onError } = useAdmin();
  const { query, replace: setD } = useSettingsResource<ReportDetail>(`${URL}?report=${encodeURIComponent(id)}`);
  const d = query.data;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ notified: number; notifierMailed: boolean } | null>(null);
  useLayoutSync(() => {
    if (id && d?.id) document.getElementById("report-title")?.focus({ preventScroll: false });
  }, [id, d?.id]);
  const back = (
    <a className="security-back inline-flex items-center gap-fixed-6 [justify-self:start] [text-decoration:none]" href="#settings/instance/reports/list">
      <ArrowLeft size={16} aria-hidden /> {t("Alle Meldungen", "All reports")}
    </a>
  );
  if (query.isError)
    return (
      <div className="content-report-page display-grid gap-fixed-18">
        {back}
        <EmptyState icon={<WarningCircle size={20} />} title={t("Meldung nicht verfügbar", "Report not available")}>
          {adminRequestError(query.error, t)}
        </EmptyState>
      </div>
    );
  if (!d)
    return (
      <div className="content-report-page display-grid gap-fixed-18" aria-busy="true">
        {back}
        <AdminLoading />
      </div>
    );
  const decide = async (decision: ReportDecision) => {
    const name = d.responsible ? d.responsible.name || d.responsible.email : "";
    const question =
      decision === "dismissed"
        ? null
        : decision === "suspended"
          ? {
              text: t(
                `${restrictLabel(d.target, t)} und das Konto von ${name} sperren? Die Person wird abgemeldet und kann sich nicht mehr anmelden, bis du das Konto unter Konten wieder entsperrst. Sie bekommt eine Begründung per E-Mail.`,
                `${restrictLabel(d.target, t)} and suspend the account of ${name}? The person is signed out and cannot sign in until you unlock the account under Accounts. They get a statement of reasons by e-mail.`,
              ),
              confirm: t("Konto sperren", "Suspend account"),
            }
          : {
              text: t(
                `${restrictLabel(d.target, t)}? Die Adresse ${d.url} ist danach nicht mehr erreichbar. Wer den Inhalt veröffentlicht hat, bekommt eine Begründung.`,
                `${restrictLabel(d.target, t)}? The address ${d.url} will no longer work. Whoever published the content gets a statement of reasons.`,
              ),
              confirm: restrictLabel(d.target, t),
            };
    let requesting = false;
    try {
      if (question && !(await confirmDanger(question.text, question.confirm))) return;
      setBusy(true);
      requesting = true;
      const result = await api<ReportDetail & { notified: number; notifierMailed: boolean }>(URL, { id: d.id, decision, note });
      requesting = false;
      await setD(result);
      setSent({ notified: result.notified, notifierMailed: result.notifierMailed });
      setNote("");
    } catch (error) {
      onError(adminRequestError(requesting ? error : undefined, t));
    } finally {
      setBusy(false);
    }
  };
  const person = (p: { name: string; email: string; disabled: boolean } | null) =>
    p ? `${p.name}${p.email ? ` <${p.email}>` : ""}${p.disabled ? ` · ${t("gesperrt", "suspended")}` : ""}` : "–";
  return (
    <div className={`content-report-page display-grid gap-fixed-18 ${d.status}`} aria-busy={busy}>
      {back}
      <header className="content-report-head">
        {stateBadge(d, t)}
        <h2 id="report-title" tabIndex={-1}>
          {reasonText(d.reason, t)}
        </h2>
        <p className="muted">
          {d.reference} · {t(`gemeldet ${dateTime(d.createdAt)}`, `reported ${dateTime(d.createdAt)}`)}
        </p>
      </header>
      <dl className="content-report-facts display-grid m-[0]">
        <dt>{t("Gemeldete Adresse", "Reported address")}</dt>
        <dd>
          {d.active ? (
            <a href={d.url} target="_blank" rel="noopener noreferrer">
              {d.url}
            </a>
          ) : (
            <>
              <span className="content-report-url">{d.url}</span> <StatusBadge tone="off">{t("nicht mehr öffentlich", "no longer public")}</StatusBadge>
            </>
          )}
        </dd>
        <dt>{t("Art", "Kind")}</dt>
        <dd>{targetText(d.target, t)}</dd>
        <dt>{t("Seite", "Page")}</dt>
        <dd>
          {d.page ? (
            <>
              <a href={`/#page=${d.page.id}`}>{d.title || d.page.title || t("Ohne Titel", "Untitled")}</a>
              <span className="muted"> · {d.page.workspace}</span>
              {d.page.deleted && <StatusBadge tone="off">{t("im Papierkorb oder gelöscht", "in the trash or deleted")}</StatusBadge>}
            </>
          ) : (
            d.title || "–"
          )}
        </dd>
        <dt>{t("Öffentlich gemacht von", "Made public by")}</dt>
        <dd>{person(d.responsible)}</dd>
        {d.owner && (
          <>
            <dt>{t("Eigentümer der Seite", "Owner of the page")}</dt>
            <dd>{person(d.owner)}</dd>
          </>
        )}
        <dt>{t("Meldende Person", "Notifier")}</dt>
        <dd>
          {d.notifier
            ? [d.notifier.name, d.notifier.email].filter(Boolean).join(" · ")
            : d.status === "open"
              ? t("ohne Namen und E-Mail-Adresse", "without name and e-mail address")
              : t("gelöscht nach der Entscheidung", "deleted after the decision")}
        </dd>
        {d.others > 0 && (
          <>
            <dt>{t("Weitere Meldungen", "Other reports")}</dt>
            <dd>{d.others === 1 ? t("1 weitere zu dieser Seite", "1 more about this page") : t(`${d.others} weitere zu dieser Seite`, `${d.others} more about this page`)}</dd>
          </>
        )}
      </dl>
      <section className="content-report-text" aria-labelledby="report-explanation">
        <h3 id="report-explanation">{t("Begründung der meldenden Person", "Explanation of the notifier")}</h3>
        <p>{d.explanation}</p>
      </section>
      {d.status === "open" ? (
        <section className="content-report-decide" aria-labelledby="report-decide">
          <h3 id="report-decide">{t("Entscheiden", "Decide")}</h3>
          <label>
            {t("Anmerkung (freiwillig)", "Note (optional)")}
            <small className="muted">
              {t(
                "Geht mit der Begründung an die Person, die den Inhalt veröffentlicht hat, und an die meldende Person (wenn sie eine E-Mail-Adresse angegeben hat).",
                "Goes with the statement of reasons to the person who published the content, and to the notifier (if they gave an e-mail address).",
              )}
            </small>
            <textarea value={note} maxLength={2000} rows={3} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="content-report-actions flex flex-wrap gap-fixed-8 m-[theme(--spacing-fixed-6)_0_theme(--spacing-fixed-10)]">
            <button type="button" className="button danger" disabled={busy || !d.active} onClick={() => decide("restricted")}>
              {restrictLabel(d.target, t)}
            </button>
            <button type="button" className="button danger" disabled={busy || !d.responsible || d.responsible.disabled} onClick={() => decide("suspended")}>
              {t("Konto sperren", "Suspend account")}
            </button>
            <button type="button" className="button" disabled={busy} onClick={() => decide("dismissed")}>
              {t("Abweisen", "Dismiss||reject")}
            </button>
          </div>
          <p className="muted small">
            {t(
              "„Konto sperren“ beendet auch die Veröffentlichung bzw. Freigabe. Jede Entscheidung steht im Aktivitätsprotokoll; Name und E-Mail-Adresse der meldenden Person werden danach gelöscht.",
              "“Suspend account” ends the publication or sharing as well. Every decision is in the activity log; the notifier's name and e-mail address are deleted afterwards.",
            )}
          </p>
        </section>
      ) : (
        <section className="content-report-decision" aria-labelledby="report-decision">
          <h3 id="report-decision">{t("Entscheidung", "Decision")}</h3>
          <p>
            <strong>{decisionText(d.decision, d.target, t)}</strong>
            {d.decidedAt && ` · ${dateTime(d.decidedAt)}`}
            {d.decidedBy && ` · ${d.decidedBy}`}
          </p>
          {d.note && <p className="content-report-note">{d.note}</p>}
          {sent && (
            <p className="muted small" role="status">
              {[
                sent.notified ? (sent.notified === 1 ? t("1 Person hat eine Begründung bekommen.", "1 person got a statement of reasons.") : t(`${sent.notified} Personen haben eine Begründung bekommen.`, `${sent.notified} people got a statement of reasons.`)) : "",
                sent.notifierMailed ? t("Die meldende Person bekommt die Entscheidung per E-Mail.", "The notifier gets the decision by e-mail.") : "",
              ]
                .filter(Boolean)
                .join(" ")}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
