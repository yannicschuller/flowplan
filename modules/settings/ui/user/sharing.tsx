"use client";
// Settings → Freigaben (#1232, GET /api/sharing, modules/workspaces/sharing-overview.ts):
// everything one has shared, one row per page or database with every way it
// is shared – published on the web (with its own domain), links, people and
// groups, open invitations, public forms – with filters, a search by title
// and the share dialog's own actions right in the row. Administrators switch
// between "Nur meine" and "Alle" (every share of the instance;
// #settings/sharing/all opens it there, the link of Offene Zugänge).
// Anchor: #settings/sharing/shares.
import { useCallback, useRef, useState, type ReactNode } from "react";
import { ArrowSquareOut, ClipboardText, EnvelopeSimple, Globe, Link as LinkIcon, MagnifyingGlass, TrayArrowDown, ShareNetwork, User, UsersThree } from "@phosphor-icons/react";
import type { ShareRole, SharingItem, SharingOverview, SharingRow, SharingScope } from "@/modules/workspaces/sharing-overview";
import { pageLocationHash } from "@/modules/ui/page-location";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { displayDate } from "@/modules/shared/display-date";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Select } from "@/modules/ui/ui/select";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, StatusBadge } from "@/modules/ui/ui/form-primitives";
import { settingsError, useUserSettings, type SettingsCommand } from "../user-context";
import { AdminLoading } from "../shell";

type T = (de: string, en: string) => string;
type Question = { text: string; confirm: string };
// A command of the share dialog (POST /api/command), or for an
// administrator in "Alle" one of Offene Zugänge (POST /api/admin/security).
type Act = (body: SettingsCommand, question?: Question, admin?: boolean) => void;
type KindFilter = "all" | "web" | "link" | "people" | "invitation" | "form" | "collect";
const RIGHT_FILTERS = ["all", "viewer", "commenter", "editor"] as const;
type RightFilter = (typeof RIGHT_FILTERS)[number];
const SORTS = ["date", "page"] as const;
type Sort = (typeof SORTS)[number];

const readScope = (): SharingScope => (typeof location !== "undefined" && /^#settings\/sharing\/all$/.test(location.hash) ? "all" : "mine");
const day = (at: number) => displayDate(at);
const kindOf = (s: SharingItem): Exclude<KindFilter, "all"> => (s.kind === "person" || s.kind === "group" ? "people" : s.kind);
const roleOf = (s: SharingItem): ShareRole | null => ("role" in s ? s.role : null);

export default function SharingSection() {
  const t = useT();
  const { boot, mutate, onError } = useUserSettings();
  const admin = !!boot.user.isAdmin;
  const [scope, setScope] = useState<SharingScope>(() => (admin ? readScope() : "mine"));
  const [data, setData] = useState<SharingOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [place, setPlace] = useState("all");
  const [right, setRight] = useState<RightFilter>("all");
  const [sort, setSort] = useState<Sort>("date");
  // Only a list of the scope on screen, and never an older one over a newer:
  // a reload that ends after a switch of "Nur meine"/"Alle", or after a later
  // request's answer, is dropped.
  const scopeRef = useLiveRef(scope);
  const requests = useRef({ sent: 0, shown: 0 });
  const fetchList = useCallback(async (which: SharingScope, signal?: AbortSignal) => {
    const request = ++requests.current.sent;
    const answer = await api<SharingOverview>(`/api/sharing?scope=${which}`, undefined, {}, signal);
    if (signal?.aborted || request < requests.current.shown || scopeRef.current !== which) return;
    requests.current.shown = request;
    setData(answer);
  }, [scopeRef]);
  const load = useCallback((signal: AbortSignal) => fetchList(scope, signal), [fetchList, scope]);
  // A new scope starts from loading: an earlier list of it is never shown in its place.
  useAbortableTask(load, { onStart: () => setData(null), onError: (cause) => onError(settingsError(cause)) });
  // Only the list of the scope on screen: after a switch, loading until it arrives.
  const current = data?.scope === scope ? data : null;
  // The address of Offene Zugänge (#settings/sharing/all) while open.
  useSubscription(() => {
    const sync = () => {
      if (admin && /^#settings\/sharing(\/|$)/.test(location.hash)) setScope(readScope());
    };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [admin]);
  const run = async (body: SettingsCommand, question?: Question, asAdmin?: boolean) => {
    if (question && !(await confirmDanger(question.text, question.confirm))) return;
    setBusy(true);
    try {
      if (asAdmin) await api("/api/admin/security", body);
      else await mutate(body);
      // The list on screen now, which may be the other scope than where the action started.
      await fetchList(scopeRef.current ?? scope);
    } finally {
      setBusy(false);
    }
  };
  const act: Act = (body, question, asAdmin) => {
    run(body, question, asAdmin).catch((cause) => onError(settingsError(cause)));
  };
  const rows = current?.rows ?? [];
  // The workspaces and spaces of the list, for the place filter.
  const workspaces = new Map<string, string>();
  const spaces = new Map<string, string>();
  for (const r of rows) {
    workspaces.set(r.workspaceId, r.workspace);
    if (r.spaceId) spaces.set(r.spaceId, `${r.workspace} · ${r.space || t("Ohne Bereich", "No space")}`);
  }
  const places = { workspaces: [...workspaces].sort((a, b) => a[1].localeCompare(b[1])), spaces: [...spaces].sort((a, b) => a[1].localeCompare(b[1])) };
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const filtered = rows
    .filter((r) => words.every((w) => (r.title || "").toLocaleLowerCase().includes(w)))
    .filter((r) => place === "all" || (place.startsWith("ws:") ? r.workspaceId === place.slice(3) : r.spaceId === place.slice(6)))
    .map((r) => ({ ...r, shares: r.shares.filter((s) => (kind === "all" || kindOf(s) === kind) && (right === "all" || roleOf(s) === right)) }))
    .filter((r) => r.shares.length);
  const shown = sort === "page" ? [...filtered].sort((a, b) => (a.title || "").localeCompare(b.title || "", LOCALE_TAG)) : filtered;
  const counts = { all: rows.length, web: 0, link: 0, people: 0, invitation: 0, form: 0, collect: 0 } satisfies Record<KindFilter, number>;
  for (const r of rows) for (const k of new Set(r.shares.map(kindOf))) counts[k]++;
  const switchScope = (next: SharingScope) => {
    setScope(next);
    history.replaceState(null, "", `${location.pathname}${location.search}#settings/sharing${next === "all" ? "/all" : ""}`);
  };
  return (
    <div className="sharing-overview" aria-busy={busy}>
      <SettingGroup
        id="shares"
        title={scope === "all" ? t("Alle Freigaben der Instanz", "All shares of the instance") : t("Was du geteilt hast", "What you shared")}
        description={
          scope === "all"
            ? t("Jede veröffentlichte, per Link oder mit Personen geteilte Seite aller Arbeitsbereiche. Was nicht mehr gebraucht wird, schließt du hier mit deinen Rechten als Administrator.", "Every page of every workspace that is published, shared by link or with people. Close what is no longer needed here with your rights as an administrator.")
            : t("Seiten und Datenbanken, die du veröffentlicht, per Link oder mit Personen geteilt hast – aus allen deinen Arbeitsbereichen. Du änderst sie hier wie im Teilen-Dialog der Seite.", "Pages and databases you published, shared by link or with people – from all your workspaces. You change them here as in the page's share dialog.")
        }
        actions={
          admin && (
            <div className="sharing-scope" role="group" aria-label={t("Wessen Freigaben", "Whose shares")}>
              <button type="button" className={`admin-user-filter inline-flex flex-none items-center gap-fixed-6 p-[0_theme(--spacing-fixed-12)] whitespace-nowrap${scope === "mine" ? " on" : ""}`} aria-pressed={scope === "mine"} onClick={() => switchScope("mine")}>
                {t("Nur meine", "Only mine")}
              </button>
              <button type="button" className={`admin-user-filter inline-flex flex-none items-center gap-fixed-6 p-[0_theme(--spacing-fixed-12)] whitespace-nowrap${scope === "all" ? " on" : ""}`} aria-pressed={scope === "all"} onClick={() => switchScope("all")}>
                {t("Alle", "Everyone's")}
              </button>
            </div>
          )
        }
      >
        {!current ? (
          <AdminLoading />
        ) : !rows.length ? (
          <EmptyState icon={<ShareNetwork size={20} />} title={scope === "all" ? t("Nichts geteilt", "Nothing shared") : t("Du hast nichts geteilt", "You have not shared anything")}>
            {scope === "all"
              ? t("Auf dieser Instanz ist keine Seite veröffentlicht, per Link oder einzeln mit Personen geteilt.", "No page on this instance is published, shared by link or shared with single people.")
              : t("Veröffentlichst du eine Seite, erstellst einen Link oder teilst sie mit Personen (über „Teilen“ oben auf der Seite), erscheint sie hier – mit allem, was du daran wieder ändern kannst.", "When you publish a page, create a link or share it with people (with “Share” at the top of the page), it shows up here – with everything you can change about it again.")}
          </EmptyState>
        ) : (
          <>
            <Toolbar
              query={query}
              setQuery={setQuery}
              kind={kind}
              setKind={setKind}
              counts={counts}
              place={place}
              setPlace={setPlace}
              places={places}
              right={right}
              setRight={setRight}
              sort={sort}
              setSort={setSort}
            />
            {current.truncated && <p className="muted sharing-note">{t("Es werden die 500 zuletzt geänderten geteilten Seiten gezeigt.", "Showing the 500 most recently changed shared pages.")}</p>}
            {shown.length ? (
              <ul className="sharing-list" aria-label={t("Geteilte Seiten", "Shared pages")}>
                {shown.map((r) => (
                  <ShareRow key={r.pageId} row={r} all={scope === "all"} act={act} busy={busy} />
                ))}
              </ul>
            ) : (
              <EmptyState icon={<MagnifyingGlass size={20} />} title={t("Nichts gefunden", "Nothing found")}>
                {t("Keine Freigabe passt zu Suche und Filtern.", "No share matches the search and filters.")}
              </EmptyState>
            )}
          </>
        )}
      </SettingGroup>
    </div>
  );
}

function Toolbar(props: {
  query: string;
  setQuery: (q: string) => void;
  kind: KindFilter;
  setKind: (k: KindFilter) => void;
  counts: Record<KindFilter, number>;
  place: string;
  setPlace: (p: string) => void;
  places: { workspaces: [string, string][]; spaces: [string, string][] };
  right: RightFilter;
  setRight: (r: RightFilter) => void;
  sort: Sort;
  setSort: (s: Sort) => void;
}) {
  const t = useT();
  const kinds: [KindFilter, string][] = [
    ["all", t("Alle", "All")],
    ["web", t("Web", "Web")],
    ["link", t("Links", "Links")],
    ["people", t("Personen & Gruppen", "People & groups")],
    ["invitation", t("Einladungen", "Invitations")],
    ["form", t("Formulare", "Forms")],
    ["collect", t("Dateien sammeln", "Collecting files")],
  ];
  return (
    <div className="sharing-toolbar">
      <span className="admin-search sharing-search inline-flex items-center gap-fixed-8 p-[0_theme(--spacing-fixed-10)] [background:var(--bg)] text-muted-foreground">
        <MagnifyingGlass size={16} aria-hidden />
        <input type="search" aria-label={t("Nach Seitentitel suchen", "Search by page title")} placeholder={t("Seite suchen …", "Search page …")} value={props.query} onChange={(e) => props.setQuery(e.target.value)} />
      </span>
      <div className="admin-user-filters gap-fixed-6 [overflow:auto_hidden] overscroll-x-contain scrollbar-none p-[theme(--spacing-fixed-3)_theme(--spacing-fixed-2)] m-[calc(-1*theme(--spacing-fixed-3))_calc(-1*theme(--spacing-fixed-2))]" role="group" aria-label={t("Nach Art filtern", "Filter by kind")}>
        {kinds
          .filter(([key]) => key === "all" || props.counts[key])
          .map(([key, label]) => (
            <button key={key} type="button" className={`admin-user-filter inline-flex flex-none items-center gap-fixed-6 p-[0_theme(--spacing-fixed-12)] whitespace-nowrap${props.kind === key ? " on" : ""}`} aria-pressed={props.kind === key} onClick={() => props.setKind(key)}>
              {label}
              <span>{props.counts[key]}</span>
            </button>
          ))}
      </div>
      <div className="sharing-selects">
        <label>
          <span>{t("Arbeitsbereich oder Bereich", "Workspace or space")}</span>
          <Select aria-label={t("Nach Arbeitsbereich oder Bereich filtern", "Filter by workspace or space")} value={props.place} onChange={(e) => props.setPlace(e.target.value)}>
            <option value="all">{t("Alle Arbeitsbereiche", "All workspaces")}</option>
            {props.places.workspaces.length > 1 &&
              props.places.workspaces.map(([id, name]) => (
                <option key={id} value={`ws:${id}`}>
                  {name}
                </option>
              ))}
            {props.places.spaces.map(([id, name]) => (
              <option key={id} value={`space:${id}`}>
                {name}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span>{t("Recht", "Right||permission")}</span>
          <Select aria-label={t("Nach Recht filtern", "Filter by right")} value={props.right} onChange={(e) => props.setRight(RIGHT_FILTERS.find((r) => r === e.target.value) ?? "all")}>
            <option value="all">{t("Alle Rechte", "All rights")}</option>
            <option value="viewer">{t("Ansehen", "View||role")}</option>
            <option value="commenter">{t("Kommentieren", "Comment")}</option>
            <option value="editor">{t("Bearbeiten", "Edit")}</option>
          </Select>
        </label>
        <label>
          <span>{t("Sortieren", "Sort")}</span>
          <Select aria-label={t("Sortieren nach", "Sort by")} value={props.sort} onChange={(e) => props.setSort(SORTS.find((s) => s === e.target.value) ?? "date")}>
            <option value="date">{t("Zuletzt geteilt", "Shared most recently")}</option>
            <option value="page">{t("Seite (A–Z)", "Page (A–Z)")}</option>
          </Select>
        </label>
      </div>
    </div>
  );
}

const itemKey = (s: SharingItem, i: number) =>
  `${s.kind}:${s.kind === "link" || s.kind === "collect" ? s.id : s.kind === "person" ? s.userId : s.kind === "group" ? s.groupId : s.kind === "invitation" ? s.email : s.kind === "web" ? s.rowId || "page" : i}`;

function roleName(role: string, t: T) {
  return role === "editor" ? t("bearbeiten", "edit") : role === "commenter" ? t("kommentieren", "comment") : t("ansehen", "view");
}

function ShareRow({ row, all, act, busy }: { row: SharingRow; all: boolean; act: Act; busy: boolean }) {
  const t = useT();
  const title = row.title || t("Ohne Titel", "Untitled");
  const where = [row.workspace, row.space, all && row.owner ? t(`erstellt von ${row.owner}`, `created by ${row.owner}`) : ""].filter(Boolean).join(" · ");
  return (
    <li className="sharing-row">
      <div className="sharing-row-head">
        <div className="sharing-row-title">
          {row.can.open ? <a href={pageLocationHash({ pageId: row.pageId })}>{title}</a> : <strong>{title}</strong>}
          <small className="muted">
            {row.pageKind === "database" ? `${t("Datenbank", "Database")} · ` : ""}
            {where}
            {row.sharedAt ? ` · ${t(`zuletzt geteilt ${day(row.sharedAt)}`, `last shared ${day(row.sharedAt)}`)}` : ""}
          </small>
        </div>
        {row.can.open && (
          <div className="sharing-row-actions">
            <a className="button compact" href={pageLocationHash({ pageId: row.pageId })} aria-label={t("Seite öffnen", "Open page")}>
              <ArrowSquareOut size={16} aria-hidden /> <span className="sharing-label-long">{t("Seite öffnen", "Open page")}</span>
              <span className="sharing-label-short">{t("Öffnen", "Open")}</span>
            </a>
            <a className="button compact" href={pageLocationHash({ pageId: row.pageId, share: true })} aria-label={t("Teilen-Dialog öffnen", "Open share dialog")}>
              <ShareNetwork size={16} aria-hidden /> <span className="sharing-label-long">{t("Teilen-Dialog öffnen", "Open share dialog")}</span>
              <span className="sharing-label-short">{t("Teilen", "Share")}</span>
            </a>
          </div>
        )}
      </div>
      <ul className="sharing-items">
        {row.shares.map((s, i) => (
          <ShareItem key={itemKey(s, i)} row={row} share={s} all={all} act={act} busy={busy} />
        ))}
      </ul>
    </li>
  );
}

function ShareItem({ row, share: s, all, act, busy }: { row: SharingRow; share: SharingItem; all: boolean; act: Act; busy: boolean }) {
  const t = useT();
  const title = row.title || t("Ohne Titel", "Untitled");
  const pageId = row.pageId;
  // "Alle": what the administrator may not change as a member goes through
  // Offene Zugänge's actions (links and publications only).
  const adminFallback = all && !row.can.write;
  let icon: ReactNode, label: ReactNode, details: (string | ReactNode)[] = [], control: ReactNode = null, action: ReactNode = null;
  const button = (text: string, onClick: () => void) => (
    <button type="button" className="text-button danger" disabled={busy} onClick={onClick}>
      {text}
    </button>
  );
  const protection = (password: boolean, expiresAt: number | null) => {
    const kept: string[] = [];
    if (password) kept.push(t("Passwort", "Password"));
    if (expiresAt) kept.push(t(`bis ${day(expiresAt)}`, `until ${day(expiresAt)}`));
    return kept;
  };
  switch (s.kind) {
    case "web": {
      icon = <Globe size={18} aria-hidden />;
      label = s.rowId ? t("Ein Eintrag ist im Web veröffentlicht", "A record is published on the web") : t("Im Web veröffentlicht", "Published on the web");
      details = [s.domain ? t(`eigene Domain ${s.domain}`, `own domain ${s.domain}`) : "", ...protection(s.password, s.expiresAt), s.since ? t(`seit ${day(s.since)}`, `since ${day(s.since)}`) : "", s.by ? t(`von ${s.by}`, `by ${s.by}`) : ""];
      const question = { text: t(`„${title}“ nicht mehr veröffentlichen? Die öffentliche Adresse funktioniert dann nicht mehr.`, `Stop publishing “${title}”? The public address stops working.`), confirm: t("Nicht mehr veröffentlichen", "Stop publishing") };
      if (row.can.write) action = button(t("Veröffentlichung beenden", "Stop publishing"), () => act(s.rowId ? { action: "record.publish", pageId, rowId: s.rowId, enabled: false } : { action: "page.publish", pageId, enabled: false }, question));
      else if (adminFallback) action = button(t("Veröffentlichung beenden", "Stop publishing"), () => act(s.rowId ? { action: "share.revoke", id: s.id } : { action: "publication.end", pageId }, question, true));
      break;
    }
    case "link": {
      icon = <LinkIcon size={18} aria-hidden />;
      label = (
        <>
          {s.rowId ? t(`Link „${s.name}“ zu einem Eintrag`, `Link “${s.name}” to a record`) : t(`Link „${s.name}“`, `Link “${s.name}”`)}
          {!s.password && !s.expiresAt && s.role === "editor" && (
            <>
              {" "}
              <StatusBadge tone="warn">{t("ohne Schutz", "unprotected")}</StatusBadge>
            </>
          )}
        </>
      );
      details = [s.subpages ? t("mit Unterseiten", "with sub-pages") : "", ...protection(s.password, s.expiresAt), s.since ? t(`seit ${day(s.since)}`, `since ${day(s.since)}`) : "", s.by ? t(`von ${s.by}`, `by ${s.by}`) : ""];
      control =
        row.can.write && s.token && !s.rowId ? (
          <Select aria-label={t(`Recht des Links „${s.name}“`, `Right of the link “${s.name}”`)} value={s.role} disabled={busy} onChange={(e) => act({ action: "share.role", pageId, token: s.token, role: e.target.value })}>
            <option value="viewer">{t("Ansehen", "View||role")}</option>
            <option value="commenter">{t("Kommentieren", "Comment")}</option>
            <option value="editor">{t("Bearbeiten", "Edit")}</option>
          </Select>
        ) : (
          <span className="sharing-role">{roleName(s.role, t)}</span>
        );
      const question = { text: t(`Den Link „${s.name}“ zu „${title}“ löschen? Wer ihn hat, kommt nicht mehr hinein.`, `Delete the link “${s.name}” to “${title}”? Whoever has it can no longer get in.`), confirm: t("Löschen", "Delete") };
      if (row.can.write && s.token)
        action = button(t("Link löschen", "Delete link"), () => act(s.rowId ? { action: "record.share.revoke", pageId, rowId: s.rowId, token: s.token } : { action: "share.revoke", pageId, token: s.token }, question));
      else if (adminFallback) action = button(t("Link löschen", "Delete link"), () => act({ action: "share.revoke", id: s.id }, question, true));
      break;
    }
    case "person": {
      icon = <User size={18} aria-hidden />;
      label = (
        <>
          {s.name || s.email}
          {s.guest && (
            <>
              {" "}
              <StatusBadge tone="info">{t("Gast", "Guest")}</StatusBadge>
            </>
          )}
        </>
      );
      details = [s.name && s.email ? s.email : ""];
      control = row.can.share ? (
        <Select aria-label={t(`Recht von ${s.name || s.email}`, `Right of ${s.name || s.email}`)} value={s.role} disabled={busy} onChange={(e) => act({ action: "page.shareUpdate", pageId, userId: s.userId, role: e.target.value })}>
          <option value="viewer">{t("Ansehen", "View||role")}</option>
          <option value="editor">{t("Bearbeiten", "Edit")}</option>
        </Select>
      ) : (
        <span className="sharing-role">{roleName(s.role, t)}</span>
      );
      if (row.can.share)
        action = button(t("Entfernen", "Remove"), () =>
          act({ action: "page.shareUpdate", pageId, userId: s.userId, role: "remove" }, { text: t(`${s.name || s.email} den Zugriff auf „${title}“ entziehen?`, `Remove the access of ${s.name || s.email} to “${title}”?`), confirm: t("Entfernen", "Remove") }),
        );
      break;
    }
    case "group": {
      icon = <UsersThree size={18} aria-hidden />;
      label = t(`Gruppe „${s.name}“`, `Group “${s.name}”`);
      control = <span className="sharing-role">{roleName(s.role, t)}</span>;
      if (row.can.owner)
        action = button(t("Entfernen", "Remove"), () =>
          act({ action: "grant.set", resourceId: pageId, groupId: s.groupId, role: "remove" }, { text: t(`Der Gruppe „${s.name}“ den Zugriff auf „${title}“ entziehen?`, `Remove the access of the group “${s.name}” to “${title}”?`), confirm: t("Entfernen", "Remove") }),
        );
      break;
    }
    case "invitation": {
      icon = <EnvelopeSimple size={18} aria-hidden />;
      label = (
        <>
          {s.email} <StatusBadge tone="info">{t("eingeladen", "invited")}</StatusBadge>
        </>
      );
      details = [s.since ? t(`seit ${day(s.since)}`, `since ${day(s.since)}`) : ""];
      control = <span className="sharing-role">{roleName(s.role, t)}</span>;
      if (row.can.share)
        action = button(t("Einladung zurückziehen", "Withdraw invitation"), () =>
          act({ action: "page.shareUpdate", pageId, email: s.email, role: "remove" }, { text: t(`Die Einladung von ${s.email} zu „${title}“ zurückziehen?`, `Withdraw the invitation of ${s.email} to “${title}”?`), confirm: t("Zurückziehen", "Withdraw") }),
        );
      break;
    }
    case "collect": {
      icon = <TrayArrowDown size={18} aria-hidden />;
      label = (
        <>
          {t(`Dateien sammeln: „${s.name}“`, `Collect files: “${s.name}”`)}
          {!s.open && (
            <>
              {" "}
              <StatusBadge tone="info">{t("geschlossen", "closed")}</StatusBadge>
            </>
          )}
        </>
      );
      details = [
        t("Leute ohne Konto schicken Dateien in diesen Ordner", "People without an account send files into this folder"),
        s.files === 1 ? t("1 Datei angekommen", "1 file arrived") : t(`${s.files} Dateien angekommen`, `${s.files} files arrived`),
        ...protection(s.password, s.expiresAt),
        s.since ? t(`seit ${day(s.since)}`, `since ${day(s.since)}`) : "",
        s.by ? t(`von ${s.by}`, `by ${s.by}`) : "",
      ];
      const question = { text: t(`Den Link „${s.name}“ löschen? Niemand kann darüber mehr Dateien schicken. Was schon da ist, bleibt.`, `Delete the link “${s.name}”? Nobody can send files through it any more. What has arrived stays.`), confirm: t("Löschen", "Delete") };
      if (row.can.write) action = button(t("Link löschen", "Delete link"), () => void act({ action: "collect.delete", pageId, id: s.id }, question));
      else if (adminFallback) action = button(t("Link löschen", "Delete link"), () => void act({ action: "share.revoke", id: s.id }, question, true));
      break;
    }
    case "form": {
      icon = <ClipboardText size={18} aria-hidden />;
      label = t("Öffentliches Formular", "Public form");
      details = [t("Jeder mit dem Link kann Einträge senden", "Anyone with the link can send entries")];
      if (row.can.write)
        action = button(t("Formular schließen", "Close form"), () =>
          act({ action: "form.update", pageId, enabled: false }, { text: t(`Das Formular von „${title}“ schließen? Es nimmt dann keine Antworten mehr an.`, `Close the form of “${title}”? It no longer accepts answers.`), confirm: t("Schließen", "Close") }),
        );
      break;
    }
  }
  const shownDetails = details.filter(Boolean);
  return (
    <li className={`sharing-item sharing-item-${s.kind}`}>
      <span className="sharing-item-icon">{icon}</span>
      <div className="sharing-item-text">
        <span>{label}</span>
        {!!shownDetails.length && <small className="muted">{shownDetails.map((d, i) => <span key={i}>{d}</span>)}</small>}
      </div>
      {control && <div className="sharing-item-control">{control}</div>}
      {action && <div className="sharing-item-action">{action}</div>}
    </li>
  );
}

