"use client";
// Administration → Benutzer: the accounts of the instance as a dense,
// sortable and paged table (a card list on phones) with their state, their
// workspaces, storage and activity; actions for several at once, a menu of
// quick actions per row, and one account's details and every action in a
// side panel (a bottom sheet on phones). Registration is set under
// Anmeldung & SSO.
import "@/app/admin-users.css";
import { formatDateTime } from "@/lib/clock";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { ConfirmButton, CopyButton } from "../../confirm-button";
import { MenuContent } from "../../menu-sheet";
import {
  ArrowCounterClockwise,
  ArrowDown,
  ArrowsLeftRight,
  ArrowsMerge,
  ArrowUp,
  Copy,
  CaretDown,
  CaretRight,
  CaretUp,
  CaretUpDown,
  CircleNotch,
  DotsThree,
  EnvelopeSimple,
  IdentificationCard,
  Key,
  LockOpen,
  MagnifyingGlass,
  PencilSimple,
  Prohibit,
  SealCheck,
  SignOut,
  Stack,
  Trash,
  UserPlus,
  Users,
} from "@phosphor-icons/react";
import type { MergePreview } from "@/lib/account-merge";
import type { SsoGroupReport } from "@/lib/sso-group-report";
import type { User } from "@/lib/types";
import { UPDATE_NOTES_LEVELS, updateNotesLevelOf, type UpdateNotesLevel } from "@/lib/update-notes-pref";
import { SETTINGS_LEVELS, isSettingsLevel } from "@/lib/settings-level";
import { useLevelName } from "../../settings-level";
import { hiddenModulesOf, type FeatureModule } from "@/lib/feature-modules";
import { moduleLabels } from "@/lib/feature-block-texts";
import { useInlineForm } from "../../focus-after";
import { useT } from "../../i18n";
import { confirmAsk, confirmDanger } from "../../confirm-dialog";
import { Avatar, friendlyError, isTransient, Modal, showNotice } from "../../ui";
import { useChanged } from "../../use-changed";
import { putBack, Select } from "../../select";
import { SettingsGroup, SettingsRow, SettingsToggle } from "../../settings-dialog";
import { EmptyState, NumberField, SaveState, StatusBadge, confirmOf, useSaveButton, type Tone } from "../../settings-ui";
import { AiUserSwitch } from "../../ai-settings";
import { AiRulePanel } from "./ai-rule";
import { PersonDirectoryGroups } from "./directory-groups";
import { groupLabel } from "./group-picker";
import { useAdminData, type AdminData } from "../admin-context";
import { NAME_MAX, useNameLockText } from "../../member-rename";
import { fadeAtEnd } from "../../scroll-fade";
import { AdminPending } from "../shell";
import { AdminStatus, FixLink, Pager, type StatusItem } from "./parts";
import { ago, duration, mbText } from "./format";
import { activityState, type UserActivity } from "@/lib/user-activity-state";
import { activeSince, activityCounts, isLive, midnightIn } from "@/lib/user-activity-counts";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { settingsHash } from "@/lib/settings-sections";
import { explainStorage } from "@/lib/limit-explain";
import { MAX_UPLOAD_MB } from "@/lib/upload-limit";
import { MAX_RECORDING_MINUTES } from "@/lib/transcription-quota-text";
import { adminOnlyAction } from "@/lib/admin-only-actions";
import { eachItem, someNames } from "@/lib/each-item";

type Local = {
  admin: boolean;
  verified: boolean;
  passkeys: number;
  totp?: boolean;
  password?: boolean;
  // Created by an administrator, no password and no sign-in yet (#433).
  invited?: boolean;
};
type Usage = NonNullable<AdminData["userUsage"]>[number];
type Activity = Pick<UserActivity, "openAt" | "activeAt">;
// live: open and in use now; today: used since midnight (the viewer's time
// zone); active: signed in within INACTIVE_DAYS (#1056).
type Filter = "all" | "live" | "today" | "active" | "inactive" | "disabled" | "admins" | "unconfirmed";
type SortKey = "name" | "status" | "workspaces" | "storage" | "last" | "created";
type Sort = { key: SortKey; dir: "asc" | "desc" };
type BulkKind = "revoke" | "unblock" | "block";
// A selection done faster than this shows no count, and a screen reader
// hears the count only this often.
const COUNT_AFTER_MS = 400;
const SAY_EVERY_MS = 4000;
// The direction a column starts with: names A–Z, the rest largest or newest first.
const FIRST_DIR: Record<SortKey, Sort["dir"]> = { name: "asc", status: "asc", workspaces: "desc", storage: "desc", last: "desc", created: "desc" };
// No sign-in for this long counts as inactive (the instance may disable such
// accounts automatically after its own number of days).
const INACTIVE_DAYS = 30;
const DAY = 86_400_000;
// dormant: disabled by the inactivity check, its owner can wake it up
// (lib/dormant-accounts.ts); otherwise a disabled account is locked.
type State = { key: "active" | "inactive" | "disabled"; days: number; dormant?: boolean };

const createdAt = (u: User) => Date.parse(u.created_at.includes("T") ? u.created_at : `${u.created_at.replace(" ", "T")}Z`);
// The state of one account, as a badge.
function stateOf(u: User, now: number): State {
  const last = u.last_login_at ?? createdAt(u);
  const days = Number.isFinite(last) ? Math.floor((now - last) / DAY) : 0;
  if (u.disabled) return { key: "disabled", days, dormant: u.disabled_reason === "inactive" };
  return { key: days >= INACTIVE_DAYS ? "inactive" : "active", days };
}
const dateText = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toLocaleDateString(LOCALE_TAG, { day: "2-digit", month: "2-digit", year: "numeric" }) : "–");
// Bytes as KB, MB or GB; a limit in MB likewise.
const sizeText = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })}\u00a0GB`
    : bytes > 0 && bytes < 1024 * 1024
      ? `${Math.max(1, Math.round(bytes / 1024)).toLocaleString(LOCALE_TAG)}\u00a0KB`
      : bytes === 0
        ? "0\u00a0KB"
        : mbText(bytes);
const limitText = (mb: number) => (mb ? sizeText(mb * 1024 * 1024) : "∞");

// A notification's link to one account (lib/dormant-accounts.ts):
// #settings/instance/users/user/<id>.
const linkedUser = () => /\/users\/user\/([\w-]+)$/.exec(location.hash)?.[1] ?? null;

export default function UsersSection() {
  const t = useT();
  const { data, mutate, load, act, ensure, onError } = useAdminData("base", "people");
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState<Filter>("all"),
    [sort, setSort] = useState<Sort>({ key: "last", dir: "desc" }),
    [page, setPage] = useState(1),
    [perPage, setPerPage] = useState(25),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [open, setOpen] = useState<string | null>(null),
    // The account a link led to, until the search has found it.
    [linked, setLinked] = useState<string | null>(null),
    // The action running for the selection, and how many are done once it
    // takes a moment (`said`: for screen readers).
    [bulk, setBulk] = useState<{ kind: BulkKind; count: string; said?: string } | null>(null),
    [creating, setCreating] = useState(false),
    // "Zur Löschung vormerken …" (#436): the accounts the dialog is for.
    [marking, setMarking] = useState<User[] | null>(null);
  const now = useMemo(() => Date.now(), [data]);
  const live = useLiveActivity();
  const scroll = useEdgeShadows();
  // A link followed while the section shows opens its account as well, with
  // its state of now. The account leaves the address at once: the same link
  // works again, and "back" does not open it a second time – with a
  // hashchange, so that the tabs do not keep the old address as their step.
  useEffect(() => {
    const follow = () => {
      const id = linkedUser();
      if (!id) return;
      setOpen(id);
      setLinked(id);
      ensure("base", "people");
      location.replace(settingsHash({ area: "admin", section: "users" }));
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [ensure]);
  // … and the search finds it.
  const found = linked ? data?.users.find((u) => u.id === linked) : undefined;
  useEffect(() => {
    if (!found) return;
    setLinked(null);
    setQuery(found.email || found.name);
    setFilter("all");
    setPage(1);
  }, [found]);
  if (!data) return <AdminPending />;
  // The live times (every 30 s) over the ones the page was loaded with.
  const activityOf = (u: User): Activity => live.users.get(u.id) ?? { openAt: u.last_open_at ?? null, activeAt: u.last_active_at ?? null };
  const liveNow = live.now || now;
  const local = data.localAccounts || {};
  const admins = new Set(data.adminIds || []);
  const isAdmin = (id: string) => admins.has(id) || !!local[id]?.admin;
  const states = new Map(data.users.map((u) => [u.id, stateOf(u, now)]));
  const usages = new Map((data.userUsage || []).map((x) => [x.id, x]));
  // Unconfirmed addresses (#436, lib/unconfirmed-deletion.ts).
  const unconfirmed = data.unconfirmed;
  const unconfirmedIds = new Set(unconfirmed?.ids || []);
  const markable = new Set(unconfirmed?.available ? unconfirmed.markable : []);
  const marks = unconfirmed?.marks || {};
  // Live, today, DAU / WAU / MAU (#1056) over the accounts that can sign in.
  const midnight = midnightIn(liveNow);
  const usage = activityCounts(
    data.users.filter((u) => !u.disabled).map(activityOf),
    liveNow,
    midnight,
  );
  const count = (f: Filter) => data.users.filter((u) => matches(u, f)).length;
  function matches(u: User, f: Filter) {
    const s = states.get(u.id)!.key;
    if (f === "unconfirmed") return unconfirmedIds.has(u.id);
    if (f === "live") return !u.disabled && isLive(activityOf(u), liveNow);
    if (f === "today") return !u.disabled && activeSince(activityOf(u), midnight);
    return f === "all" || (f === "admins" ? isAdmin(u.id) : s === f);
  }
  // What a column sorts by; ties by name.
  const statusRank = (u: User) => (u.disabled ? 3 : u.deletion_due_at || marks[u.id] ? 2 : states.get(u.id)!.key === "inactive" ? 1 : 0);
  const sortValue: Record<SortKey, (u: User) => number | string> = {
    name: (u) => u.name.toLocaleLowerCase(LOCALE_TAG),
    status: statusRank,
    workspaces: (u) => usages.get(u.id)?.memberOf?.length ?? 0,
    storage: (u) => usages.get(u.id)?.bytes ?? 0,
    last: (u) => activityOf(u).activeAt ?? activityOf(u).openAt ?? 0,
    created: (u) => createdAt(u) || 0,
  };
  const needle = query.trim().toLocaleLowerCase();
  const shown = data.users
    .filter((u) => matches(u, filter) && (!needle || `${u.name} ${u.email}`.toLocaleLowerCase().includes(needle)))
    .map((u) => ({ u, v: sortValue[sort.key](u) }))
    .sort((a, b) => {
      const d = typeof a.v === "string" ? a.v.localeCompare(b.v as string, LOCALE_TAG) : a.v - (b.v as number);
      return (sort.dir === "asc" ? d : -d) || a.u.name.localeCompare(b.u.name, LOCALE_TAG);
    })
    .map((x) => x.u);
  const pages = Math.max(1, Math.ceil(shown.length / perPage));
  const current = Math.min(page, pages);
  const first = (current - 1) * perPage;
  const rows = shown.slice(first, first + perPage);
  // A new search, filter, order or page size starts on the first page.
  const changeQuery = (q: string) => (setQuery(q), setPage(1));
  const changeFilter = (f: Filter) => (setFilter(f), setPage(1));
  const changeSort = (next: Sort) => (setSort(next), setPage(1));
  const sortBy = (key: SortKey) => changeSort(sort.key === key ? { key, dir: sort.dir === "asc" ? "desc" : "asc" } : { key, dir: FIRST_DIR[key] });
  const chosen = data.users.filter((u) => selected.has(u.id));
  const allRows = rows.length > 0 && rows.every((u) => selected.has(u.id));
  const someRows = !allRows && rows.some((u) => selected.has(u.id));
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  // One command per selected account, then one reload – of the app as well,
  // when it changed what the app shows (who is a member …).
  const runBulk = async (kind: BulkKind, body: (u: User) => Record<string, unknown> | null) => {
    const todo = chosen.flatMap((u) => {
      const b = body(u);
      return b ? [{ u, b }] : [];
    });
    const started = Date.now();
    let said = "",
      saidAt = -Infinity;
    const progress = (done: number) => {
      const now = Date.now();
      if (now - started <= COUNT_AFTER_MS) return;
      const count = t(`${done} von ${todo.length}`, `${done} of ${todo.length}`);
      if (now - saidAt >= SAY_EVERY_MS) [said, saidAt] = [count, now];
      setBulk({ kind, count, said });
    };
    setBulk({ kind, count: "" });
    try {
      const { failed, error } = await eachItem(todo, ({ b }) => mutate(b, { refresh: false }), {
        onDone: progress,
        stops: isTransient,
      });
      // What was not done stays selected, to try again.
      setSelected(new Set(failed.map(({ u }) => u.id)));
      if (failed.length) {
        const names = someNames(failed.map(({ u }) => u.name));
        onError(t(`${todo.length - failed.length} von ${todo.length} Konten erledigt. Nicht geklappt hat es bei: ${names}. ${friendlyError(error)}`, `${todo.length - failed.length} of ${todo.length} accounts done. It did not work for: ${names}. ${friendlyError(error)}`));
      }
      if (failed.length < todo.length && !todo.every(({ b }) => adminOnlyAction(b))) window.dispatchEvent(new Event("flowplan:pages-changed"));
    } finally {
      await load();
      setBulk(null);
    }
  };
  const bulkLabel = (kind: BulkKind, label: string) =>
    bulk?.kind === kind && bulk.count ? (
      <>
        <CircleNotch size={16} className="spin" aria-hidden /> {bulk.count}
      </>
    ) : (
      label
    );
  const block = async (u: User) => {
    if (await confirmAsk(t(`${u.name} sperren? Alle Sitzungen enden; die Person kann sich nicht mehr anmelden.`, `Block ${u.name}? All sessions end; the person can no longer sign in.`), t("Sperren", "Block||account")))
      void act({ action: "admin.user", userId: u.id, disabled: true });
  };
  const signOut = async (u: User) => {
    if ((await act({ action: "admin.revoke", userId: u.id })) !== undefined) showNotice(t(`${u.name} ist auf allen Geräten abgemeldet.`, `${u.name} is signed out on every device.`));
  };
  // "Als bestätigt markieren …" (#1600).
  const confirmEmail = async (u: User) => {
    if (!(await confirmAsk(`${t(`${u.email} als bestätigt markieren?`, `Mark ${u.email} as confirmed?`)} ${confirmedMeaning(t)}`, t("Als bestätigt markieren", "Mark as confirmed")))) return;
    if ((await act({ action: "admin.confirmEmail", userId: u.id })) !== undefined) showNotice(t(`${u.email} ist bestätigt.`, `${u.email} is confirmed.`));
  };
  // "Abbrechen" next to "Löschung am …".
  const cancelMark = async (u: User) => {
    if ((await act({ action: "admin.unconfirmedCancel", userId: u.id })) !== undefined) showNotice(t(`Löschung von ${u.name} abgebrochen.`, `Deletion of ${u.name} cancelled.`));
  };
  const inactive = count("inactive"),
    disabled = count("disabled");
  const items: StatusItem[] = [
    {
      tone: "ok",
      label: data.users.length === 1 ? t("1 Konto", "1 account") : t(`${data.users.length} Konten`, `${data.users.length} accounts`),
    },
    {
      tone: "info",
      label: `DAU ${usage.dau.toLocaleString(LOCALE_TAG)} · WAU ${usage.wau.toLocaleString(LOCALE_TAG)} · MAU ${usage.mau.toLocaleString(LOCALE_TAG)}`,
      title: t(
        "Konten, die in den letzten 24 Std. / 7 / 30 Tagen aktiv waren (nach ihrer letzten Aktivität)",
        "Accounts active in the last 24 h / 7 / 30 days (by their last activity)",
      ),
    },
    {
      tone: usage.live ? "ok" : "off",
      label: t(`${usage.live} live`, `${usage.live} live`),
      title: t("Flowplan gerade geöffnet und in Benutzung", "Flowplan open and in use right now"),
    },
  ];
  if (inactive)
    items.push({
      tone: "warn",
      label: t(`${inactive} inaktiv`, `${inactive} inactive`),
    });
  if (disabled)
    items.push({
      tone: "error",
      label: t(`${disabled} gesperrt`, `${disabled} blocked`),
    });
  if (data.localLogin)
    items.push(
      data.settings.allowSignup
        ? { tone: "info", label: t("Registrierung offen", "Sign-up open") }
        : {
            tone: "off",
            label: t("Registrierung geschlossen", "Sign-up closed"),
          },
    );
  const person = data.users.find((u) => u.id === open) || null;
  const columns: [SortKey, string, string?][] = [
    ["name", t("Person", "Person"), "who"],
    ["status", t("Status", "Status"), "state"],
    ["workspaces", t("Arbeitsbereiche", "Workspaces"), "end"],
    ["storage", t("Speicher", "Storage")],
    ["last", t("Zuletzt aktiv", "Last active")],
    ["created", t("Erstellt", "Created")],
  ];
  return (
    <>
      <AdminStatus items={items} action={data.localLogin ? <FixLink href="#settings/instance/signin/registration">{t("Registrierung einstellen", "Set up sign-up")}</FixLink> : undefined}>
        {data.sessions === 1 ? t("1 aktive Sitzung.", "1 active session.") : t(`${data.sessions} aktive Sitzungen.`, `${data.sessions} active sessions.`)}{" "}
        {t(`Inaktiv heißt: ${INACTIVE_DAYS} Tage oder länger ohne Anmeldung.`, `Inactive means: ${INACTIVE_DAYS} days or more without signing in.`)}
        {!data.localLogin && (
          <>
            {" "}
            {t(
              "Konten mit E-Mail und Passwort sind auf dieser Instanz ausgeschaltet (FLOWPLAN_LOCAL_LOGIN=false): Neue Personen kommen über SSO, deshalb gibt es hier kein „Konto erstellen“.",
              "Accounts with e-mail and password are turned off on this instance (FLOWPLAN_LOCAL_LOGIN=false): new people come through SSO, so there is no “Create account” here.",
            )}
          </>
        )}
      </AdminStatus>
      <section className="admin-users" aria-labelledby="admin-users-title">
        <header className="admin-users-head">
          <h2 id="admin-users-title">
            {t("Benutzer", "Users")} <span className="muted">· {data.users.length}</span>
          </h2>
          <div className="admin-users-tools">
            <span className="admin-search">
              <MagnifyingGlass size={16} aria-hidden />
              <input
                type="search"
                aria-label={t("Benutzer suchen", "Search users")}
                placeholder={t("Name oder E-Mail suchen …", "Search name or e-mail …")}
                value={query}
                onChange={(e) => changeQuery(e.target.value)}
              />
            </span>
            {/* Icon and label; on phones the icon only (the label stays the accessible name). */}
            {data.localLogin && (
              <button type="button" className="button compact ux-create" aria-haspopup="dialog" aria-label={t("Konto erstellen", "Create account")} title={t("Konto erstellen", "Create account")} onClick={() => setCreating(true)}>
                <UserPlus size={16} aria-hidden /> <span className="ux-create-label">{t("Konto erstellen", "Create account")}</span>
              </button>
            )}
          </div>
          {/* Buttons, not a select: one tap on phones, and the system picker
              of some phones did not pass the choice on. */}
          <div ref={fadeAtEnd} className="admin-user-filters" role="group" aria-label={t("Nach Status filtern", "Filter by status")}>
            {(
              [
                ["all", t("Alle", "All"), data.users.length],
                ["live", t("Live", "Live"), usage.live],
                ["today", t("Heute aktiv", "Active today"), usage.today],
                ["active", t(`Aktiv (${INACTIVE_DAYS} Tage)`, `Active (${INACTIVE_DAYS} days)`), count("active")],
                ["inactive", t("Inaktiv", "Inactive"), inactive],
                ["disabled", t("Gesperrt", "Blocked"), disabled],
                ["admins", t("Admins", "Admins"), count("admins")],
                ["unconfirmed", t("E-Mail unbestätigt", "E-mail unconfirmed"), count("unconfirmed")],
              ] as [Filter, string, number][]
            ).map(([key, label, n]) => (
              <button key={key} type="button" className={`admin-user-filter${filter === key ? " on" : ""}`} aria-pressed={filter === key} onClick={() => changeFilter(key)}>
                {key === "live" && <i className="presence-dot" aria-hidden="true" />}
                {label}
                <span>{n}</span>
              </button>
            ))}
          </div>
          {/* Phones have no column headers: the order is chosen here. */}
          <div className="ux-sort-bar">
            <label className="ux-sort-label" htmlFor="admin-users-sort">
              {t("Sortieren nach", "Sort by")}
            </label>
            <Select id="admin-users-sort" value={sort.key} onChange={(e) => changeSort({ key: e.target.value as SortKey, dir: FIRST_DIR[e.target.value as SortKey] })}>
              {columns.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
            <button
              type="button"
              className="icon-button"
              aria-label={sort.dir === "asc" ? t("Aufsteigend – absteigend sortieren", "Ascending – sort descending") : t("Absteigend – aufsteigend sortieren", "Descending – sort ascending")}
              title={sort.dir === "asc" ? t("Aufsteigend", "Ascending") : t("Absteigend", "Descending")}
              onClick={() => changeSort({ key: sort.key, dir: sort.dir === "asc" ? "desc" : "asc" })}
            >
              {sort.dir === "asc" ? <ArrowUp size={16} aria-hidden /> : <ArrowDown size={16} aria-hidden />}
            </button>
          </div>
        </header>
        {filter === "unconfirmed" && (
          <div className="admin-unconfirmed-bar" role="region" aria-label={t("Unbestätigte Adressen", "Unconfirmed addresses")}>
            {unconfirmed?.available ? (
              <>
                <span className="muted">
                  {t(
                    "Konten mit E-Mail und Passwort, deren Adresse nie bestätigt wurde. Vorgemerkte Konten bekommen eine E-Mail und werden nach 14 Tagen gelöscht, wenn sie die Adresse nicht bestätigen. Admins, SSO-, LDAP- und SCIM-Konten nie.",
                    "Accounts with e-mail and password whose address was never confirmed. Marked accounts get an e-mail and are deleted after 14 days unless they confirm the address. Never admins, SSO, LDAP or SCIM accounts.",
                  )}
                </span>
                <button type="button" className="button danger" disabled={!shown.some((u) => markable.has(u.id))} onClick={() => setMarking(shown.filter((u) => markable.has(u.id)))}>
                  <Trash size={16} aria-hidden /> {t("Alle gefilterten zur Löschung vormerken …", "Mark all filtered for deletion …")}
                </button>
              </>
            ) : (
              <span className="muted">
                {t(
                  "Zur Löschung vormerken gibt es nur, wenn diese Instanz E-Mails versendet (Einstellungen → Instanz → E-Mail): Niemand wird ohne Vorwarnung gelöscht.",
                  "Marking for deletion is only offered while this instance sends e-mail (Settings → Instance → E-mail): nobody is deleted without a warning.",
                )}
              </span>
            )}
          </div>
        )}
        {chosen.length > 0 && (
          <div className="admin-bulk" role="region" aria-label={t("Aktionen für die Auswahl", "Actions for the selection")}>
            <strong>{chosen.length === 1 ? t("1 ausgewählt", "1 selected") : t(`${chosen.length} ausgewählt`, `${chosen.length} selected`)}</strong>
            <span className="sr-only" role="status">{bulk?.said}</span>
            <button type="button" className="button" disabled={!!bulk} onClick={async () => {
              const n = chosen.length;
              if (n === 1 || (await confirmAsk(t(`Sitzungen von ${n} Personen beenden? Alle müssen sich neu anmelden.`, `End the sessions of ${n} people? They all have to sign in again.`), t("Sitzungen beenden", "End sessions"))))
                void runBulk("revoke", (u) => ({ action: "admin.revoke", userId: u.id }));
            }}>
              {bulkLabel("revoke", t("Sitzungen beenden", "End sessions"))}
            </button>
            {chosen.some((u) => u.disabled) && (
              <button type="button" className="button" disabled={!!bulk} onClick={() => void runBulk("unblock", (u) => (u.disabled ? { action: "admin.user", userId: u.id, disabled: false } : null))}>
                {bulkLabel("unblock", t("Entsperren", "Unblock"))}
              </button>
            )}
            {chosen.some((u) => !u.disabled) && (
              <button
                type="button"
                className="button"
                disabled={!!bulk}
                onClick={async () => {
                  const n = chosen.filter((u) => !u.disabled).length;
                  if (await confirmAsk(t(`${n} Konten sperren? Ihre Sitzungen enden, sie können sich nicht mehr anmelden.`, `Block ${n} accounts? Their sessions end and they can no longer sign in.`), t("Sperren", "Block||account")))
                    void runBulk("block", (u) =>
                      u.disabled
                        ? null
                        : {
                            action: "admin.user",
                            userId: u.id,
                            disabled: true,
                          },
                    );
                }}
              >
                {bulkLabel("block", t("Sperren", "Block||account"))}
              </button>
            )}
            {chosen.some((u) => markable.has(u.id)) && (
              <button type="button" className="button danger" disabled={!!bulk} onClick={() => setMarking(chosen.filter((u) => markable.has(u.id)))}>
                {t("Zur Löschung vormerken …", "Mark for deletion …")}
              </button>
            )}
            <button type="button" className="button" disabled={!!bulk} onClick={() => setSelected(new Set())}>
              {t("Auswahl aufheben", "Clear selection")}
            </button>
          </div>
        )}
        {shown.length === 0 ? (
          <EmptyState icon={<Users size={18} />} title={t("Keine Konten gefunden", "No accounts found")}>
            {t("Ändere die Suche oder den Status-Filter.", "Change the search or the status filter.")}
          </EmptyState>
        ) : (
          <>
            <div className="ux-scroll" ref={scroll.ref} data-start={scroll.start || undefined} data-end={scroll.end || undefined}>
              <table className="admin-user-table ux-table" aria-label={t("Benutzer", "Users")} aria-rowcount={shown.length + 1}>
                <thead>
                  <tr>
                    <th scope="col" className="check">
                      <input
                        type="checkbox"
                        aria-label={t("Alle angezeigten auswählen", "Select all shown")}
                        checked={allRows}
                        ref={(el) => {
                          if (el) el.indeterminate = someRows;
                        }}
                        onChange={(e) => setSelected(e.target.checked ? new Set([...selected, ...rows.map((u) => u.id)]) : new Set([...selected].filter((id) => !rows.some((u) => u.id === id))))}
                      />
                    </th>
                    {columns.map(([key, label, cls]) => {
                      const on = sort.key === key;
                      const Icon = !on ? CaretUpDown : sort.dir === "asc" ? CaretUp : CaretDown;
                      return (
                        <th key={key} scope="col" className={`${cls || key}${on ? " sorted" : ""}`} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                          <button type="button" className="ux-sort" onClick={() => sortBy(key)}>
                            {label}
                            <Icon size={11} weight="bold" aria-hidden className="ux-sort-ind" />
                          </button>
                        </th>
                      );
                    })}
                    <th scope="col" className="ux-menu">
                      <span className="sr-only">{t("Aktionen", "Actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((u, i) => (
                    <UserRow
                      key={u.id}
                      index={first + i + 2}
                      user={u}
                      local={local[u.id]}
                      admin={isAdmin(u.id)}
                      usage={usages.get(u.id)}
                      state={states.get(u.id)!}
                      activity={activityOf(u)}
                      now={liveNow}
                      selected={selected.has(u.id)}
                      opened={open === u.id}
                      onSelect={(on) => toggle(u.id, on)}
                      onOpen={() => setOpen(u.id)}
                      onSignOut={() => void signOut(u)}
                      onBlock={() => (u.disabled ? void act({ action: "admin.user", userId: u.id, disabled: false }) : block(u))}
                      onConfirm={local[u.id] && !local[u.id].verified ? () => void confirmEmail(u) : undefined}
                      markDue={marks[u.id]}
                      onMark={markable.has(u.id) ? () => setMarking([u]) : undefined}
                      onCancelMark={() => void cancelMark(u)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            <Pager total={shown.length} first={first} shown={rows.length} page={current} pages={pages} perPage={perPage} onPage={setPage} onPerPage={(n) => (setPerPage(n), setPage(1))} />
          </>
        )}
      </section>
      {person && (
        <UserDrawer
          key={person.id}
          user={person}
          data={data}
          state={states.get(person.id)!}
          activity={activityOf(person)}
          now={liveNow}
          onClose={() => setOpen(null)}
          onMark={markable.has(person.id) ? () => setMarking([person]) : undefined}
          onCancelMark={() => void cancelMark(person)}
          onBlock={() => void block(person)}
          onConfirm={() => void confirmEmail(person)}
        />
      )}
      {marking && (
        <MarkDialog
          users={marking}
          onClose={() => setMarking(null)}
          onDone={() => {
            setMarking(null);
            setSelected(new Set());
          }}
        />
      )}
      {creating && <CreateAccountDialog mail={!!data.mail?.configured} onClose={() => setCreating(false)} />}
    </>
  );
}

// What a confirmed address means (#1600), in one sentence: next to the
// checkbox, the button in the panel and in the question of the menu entry.
const confirmedMeaning = (t: (de: string, en: string) => string) =>
  t(
    "Bestätigt heißt, das Postfach gehört der Person: Wartende Einladungen greifen sofort, und SSO oder SCIM mit dieser Adresse können sich mit dem Konto verbinden.",
    "Confirmed means the mailbox belongs to the person: waiting invitations take effect right away, and SSO or SCIM with this address can connect to the account.",
  );

// "Kontoname" → "Adas Arbeitsbereich" / "Ada's workspace": the first name.
function workspaceNameFor(name: string, t: (de: string, en: string) => string) {
  const first = name.trim().split(/\s+/)[0] || "";
  if (!first) return "";
  const genitive = /[sßxz]$/i.test(first) ? `${first}’` : `${first}s`;
  return t(`${genitive} Arbeitsbereich`, `${first}'s workspace`);
}

// "Konto erstellen" (#433, lib/account-create.ts): name, address, role and
// optionally a workspace; afterwards what happens next – the e-mail that
// went out, or the link to hand over.
function CreateAccountDialog({ mail, onClose }: { mail: boolean; onClose: () => void }) {
  const t = useT();
  const { mutate, load } = useAdminData("base", "people");
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [role, setRole] = useState<"member" | "admin">("member"),
    [withWorkspace, setWithWorkspace] = useState(true),
    [workspace, setWorkspace] = useState<string | null>(null),
    // Without e-mail nobody can confirm it by link (#1600).
    [confirmed, setConfirmed] = useState(!mail),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [created, setCreated] = useState<{ email: string; mailed: boolean; url?: string; confirmed: boolean } | null>(null);
  // Follows the name until it is edited.
  const workspaceName = workspace ?? workspaceNameFor(name, t);
  const changed = useChanged([name, email, role, withWorkspace, workspace, confirmed]);
  return (
    <Modal open dirty={changed && !created && !busy} sheet className="ws-sheet" title={t("Konto erstellen", "Create account")} onClose={() => !busy && onClose()}>
      {created ? (
        <div className="ws-form">
          {created.mailed ? (
            <p className="ws-note" role="status">
              {t(
                `Konto erstellt. ${created.email} bekommt eine E-Mail mit einem Link zum Festlegen des Passworts. Er gilt 7 Tage und nur einmal; einen neuen gibt es im Konto mit „Link erneut senden“.`,
                `Account created. ${created.email} gets an e-mail with a link to set the password. It is valid for 7 days and only once; you get a new one in the account with “Resend link”.`,
              )}
            </p>
          ) : (
            <div className="ws-field">
              <label htmlFor="create-account-link">{t("Link zum Festlegen des Passworts", "Link to set the password")}</label>
              <input id="create-account-link" readOnly value={created.url || ""} onFocus={(e) => e.currentTarget.select()} />
              <small>
                {created.confirmed
                  ? t(
                      `Konto erstellt. Diese Instanz versendet keine E-Mails: Gib den Link ${created.email} selbst weiter. Er gilt 7 Tage und nur einmal – wer ihn hat, legt das Passwort fest.`,
                      `Account created. This instance sends no e-mail: hand the link to ${created.email} yourself. It is valid for 7 days and only once – whoever has it sets the password.`,
                    )
                  : t(
                      `Konto erstellt. Diese Instanz versendet keine E-Mails: Gib den Link ${created.email} selbst weiter. Er gilt 7 Tage und nur einmal – wer ihn hat, legt das Passwort fest. Die Adresse bleibt unbestätigt, bis du sie im Konto als bestätigt markierst.`,
                      `Account created. This instance sends no e-mail: hand the link to ${created.email} yourself. It is valid for 7 days and only once – whoever has it sets the password. The address stays unconfirmed until you mark it as confirmed in the account.`,
                    )}
              </small>
            </div>
          )}
          <div className="modal-actions ws-form-actions">
            <button type="button" className="button" onClick={onClose}>
              {t("Fertig", "Done")}
            </button>
            {created.url && (
              <CopyButton className="button primary" value={created.url!}>{t("Link kopieren", "Copy link")}</CopyButton>
            )}
          </div>
        </div>
      ) : (
        <form
          className="ws-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const result = (await mutate({ action: "admin.createAccount", name, email, role, workspace: withWorkspace ? workspaceName : null, confirmed })) as { email: string; mailed: boolean; url?: string };
              setCreated({ ...result, confirmed });
              await load();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="ws-field">
            <label htmlFor="create-account-name">{t("Name", "Name")}</label>
            <input id="create-account-name" required maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
          </div>
          <div className="ws-field">
            <label htmlFor="create-account-email">{t("E-Mail-Adresse", "E-mail address")}</label>
            <input id="create-account-email" required type="email" maxLength={200} autoComplete="off" placeholder={t("name@unternehmen.de", "name@company.com")} value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} />
          </div>
          <div className="ws-field">
            <label htmlFor="create-account-role">{t("Rolle", "Role")}</label>
            <Select id="create-account-role" value={role} onChange={(e) => setRole(e.target.value === "admin" ? "admin" : "member")} disabled={busy}>
              <option value="member">{t("Mitglied", "Member")}</option>
              <option value="admin">{t("Admin", "Admin")}</option>
            </Select>
            <small>{t("Admins verwalten die ganze Instanz.", "Admins manage the whole instance.")}</small>
          </div>
          <SettingsGroup className="ws-create-workspace">
            <SettingsToggle label={t("Adresse ist bestätigt", "Address is confirmed")} hint={confirmedMeaning(t)} checked={confirmed} disabled={busy} onChange={setConfirmed} />
            <SettingsToggle
              label={t("Auch einen Arbeitsbereich für die Person erstellen", "Also create a workspace for this person")}
              hint={t("Mit den Startinhalten neuer Konten. Ohne ihn bekommt die Person bei der ersten Anmeldung einen eigenen, wenn sie in keinem Mitglied ist.", "With the starter content of new accounts. Without it, the person gets one of their own at the first sign-in unless they are a member of one.")}
              checked={withWorkspace}
              disabled={busy}
              onChange={setWithWorkspace}
            />
            {withWorkspace && (
              <SettingsRow label={t("Name des Arbeitsbereichs", "Workspace name")} htmlFor="create-account-workspace" wide>
                <input id="create-account-workspace" required maxLength={100} autoComplete="off" value={workspaceName} onChange={(e) => setWorkspace(e.target.value)} disabled={busy} />
              </SettingsRow>
            )}
          </SettingsGroup>
          <p className="ws-note">
            {mail
              ? t(
                  "Das Konto hat noch kein Passwort. Die Person bekommt eine E-Mail mit einem Link, der 7 Tage gilt: Damit legt sie ihr Passwort fest und ist angemeldet. Die Adresse gilt danach als bestätigt.",
                  "The account has no password yet. The person gets an e-mail with a link valid for 7 days: with it they set their password and are signed in. The address then counts as confirmed.",
                )
              : t(
                  "Das Konto hat noch kein Passwort. Diese Instanz versendet keine E-Mails: Danach siehst du einen Link, der 7 Tage gilt, und gibst ihn der Person. Damit legt sie ihr Passwort fest und ist angemeldet.",
                  "The account has no password yet. This instance sends no e-mail: afterwards you see a link valid for 7 days and hand it to the person. With it they set their password and are signed in.",
                )}
          </p>
          <div className="modal-actions ws-form-actions">
            <button type="button" className="button" onClick={onClose} disabled={busy}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button className="button primary" disabled={busy || !name.trim() || !email.trim() || (withWorkspace && !workspaceName.trim())}>
              <UserPlus size={16} aria-hidden /> {t("Konto erstellen", "Create account")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// The table scrolls sideways; a shadow shows on the side with more columns
// (data-start: scrolled away from the start, data-end: more at the end).
function useEdgeShadows() {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  useEffect(() => {
    if (!el) return;
    const measure = () => {
      // Negative in right-to-left layouts.
      const left = Math.abs(el.scrollLeft);
      const next = { start: left > 1, end: left + el.clientWidth < el.scrollWidth - 1 };
      setEdges((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    const table = el.firstElementChild;
    if (table) ro?.observe(table);
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
  }, [el]);
  return { ref: setEl, ...edges };
}

// Who is here, refreshed every 30 seconds while the list is open and shown.
function useLiveActivity() {
  const [live, setLive] = useState<{ now: number; users: Map<string, UserActivity> }>({ now: 0, users: new Map() });
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const res = await fetch("/api/admin/activity", { cache: "no-store" });
        if (!res.ok || stop) return;
        const body = (await res.json()) as { now: number; users: UserActivity[] };
        // The server's clock, moved to this moment.
        const skew = Date.now() - body.now;
        setLive({
          now: Date.now(),
          users: new Map(body.users.map((a) => [a.id, { ...a, openAt: a.openAt && a.openAt + skew, activeAt: a.activeAt && a.activeAt + skew }])),
        });
      } catch {}
    };
    // The first time shortly after opening, so this tab's own ping is in;
    // then every 30 seconds while the tab shows (hidden: paused, shown
    // again: at once).
    const first = window.setTimeout(load, 1500);
    let timer: number | undefined;
    const start = () => {
      window.clearInterval(timer);
      timer = window.setInterval(load, 30_000);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void load();
        start();
      } else window.clearInterval(timer);
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  return live;
}

// Here and in use, open but idle (and for how long), or when last here.
// Short (in the table): an idle account shows when it was last in use.
// Only live (here and in use) has a coloured dot (#1056).
function Presence({ activity, now, long }: { activity: Activity; now: number; long?: boolean }) {
  const t = useT();
  const state = activityState(activity, now);
  const idle = activity.activeAt ? duration(Math.max(60, (now - activity.activeAt) / 1000), t) : null;
  const idleText = idle ? t(`Geöffnet · inaktiv seit ${idle}`, `Open · idle for ${idle}`) : t("Geöffnet · inaktiv", "Open · idle");
  const text =
    state === "active"
      ? t("Jetzt aktiv", "Active now")
      : state === "idle"
        ? long || !activity.activeAt
          ? idleText
          : ago(activity.activeAt, t, now)
        : state === "offline"
          ? activity.activeAt
            ? long
              ? t(`Zuletzt aktiv ${ago(activity.activeAt, t, now)}`, `Last active ${ago(activity.activeAt, t, now)}`)
              : ago(activity.activeAt, t, now)
            : t("offline", "offline")
          : t("noch nie da", "never here");
  return (
    <span className={`presence presence-${state}`} title={state === "idle" && !long ? idleText : undefined}>
      <i aria-hidden="true" />
      {text}
    </span>
  );
}

// Inactive for too long: deleted on this day unless the person comes back
// (or an admin enables a blocked account). Short in the table.
function DeletionBadge({ due, short }: { due?: number | null; short?: boolean }) {
  const t = useT();
  if (!due) return null;
  const date = new Date(due).toLocaleDateString(LOCALE_TAG, { day: "numeric", month: "short" });
  const long = t(`Wird am ${date} gelöscht`, `Deleted on ${date}`);
  return (
    <StatusBadge tone={short ? "warn" : "error"} title={short ? long : undefined}>
      {short ? t(`Löschung ${date}`, `Deletion ${date}`) : long}
    </StatusBadge>
  );
}

// Marked for deletion while the address is unconfirmed (#436): the day
// and "Abbrechen". `inline` (the table): cancelling is a small undo button
// at the end of the pill, so the row keeps its height.
function UnconfirmedMark({ due, name, onCancel, inline }: { due: number; name: string; onCancel: () => void; inline?: boolean }) {
  const t = useT();
  const date = new Date(due).toLocaleDateString(LOCALE_TAG, { day: "numeric", month: "short", year: "numeric" });
  if (inline)
    return (
      <span className="status-badge error ux-mark">
        <span title={t("E-Mail-Adresse unbestätigt", "E-mail address unconfirmed")}>{t(`Löschung am ${date}`, `Deletion on ${date}`)}</span>
        <button type="button" className="ux-mark-cancel" aria-label={t("Löschung abbrechen", "Cancel deletion")} title={t("Löschung abbrechen", "Cancel deletion")} onClick={onCancel}>
          <ArrowCounterClockwise size={12} weight="bold" aria-hidden />
        </button>
      </span>
    );
  return (
    <span className="admin-unconfirmed-mark">
      <StatusBadge tone="error" title={t("E-Mail-Adresse unbestätigt", "E-mail address unconfirmed")}>
        {t(`Löschung am ${date}`, `Deletion on ${date}`)}
      </StatusBadge>
      <button type="button" className="button compact" aria-label={t(`Löschung von ${name} abbrechen`, `Cancel the deletion of ${name}`)} onClick={onCancel}>
        {t("Abbrechen", "Cancel")}
      </button>
    </span>
  );
}

// "Zur Löschung vormerken …" (#436, lib/unconfirmed-deletion.ts): how many,
// the day, how many wrote in shared workspaces, then marking.
function MarkDialog({ users, onClose, onDone }: { users: User[]; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const { mutate, load } = useAdminData("base", "people");
  const [plan, setPlan] = useState<{ count: number; skipped: number; shared: number; due: number } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const ids = users.map((u) => u.id);
  useEffect(() => {
    let stop = false;
    mutate({ action: "admin.unconfirmedPlan", userIds: ids })
      .then((p) => !stop && setPlan(p as typeof plan))
      .catch((e) => !stop && setError((e as Error).message));
    return () => {
      stop = true;
    };
  }, [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const date = plan ? new Date(plan.due).toLocaleDateString(LOCALE_TAG, { day: "numeric", month: "long", year: "numeric" }) : "";
  const title = users.length === 1 ? t(`${users[0].name} zur Löschung vormerken`, `Mark ${users[0].name} for deletion`) : t(`${users.length} Konten zur Löschung vormerken`, `Mark ${users.length} accounts for deletion`);
  return (
    <Modal sheet open onClose={() => !busy && onClose()} title={title}>
      <div className="delete-account">
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!plan ? (
          !error && <p className="muted">{t("Wird geladen …", "Loading …")}</p>
        ) : (
          <ul>
            <li>
              {plan.count === 1
                ? t(`1 Konto mit unbestätigter Adresse wird am ${date} gelöscht, wenn die Person ihre Adresse bis dahin nicht bestätigt.`, `1 account with an unconfirmed address is deleted on ${date} unless the person confirms their address by then.`)
                : t(`${plan.count} Konten mit unbestätigter Adresse werden am ${date} gelöscht, wenn die Personen ihre Adresse bis dahin nicht bestätigen.`, `${plan.count} accounts with an unconfirmed address are deleted on ${date} unless the people confirm their address by then.`)}
            </li>
            <li>{t("Jede Person bekommt jetzt eine E-Mail mit einem Bestätigungslink und 3 Tage vorher eine Erinnerung. Anmelden allein verhindert die Löschung nicht.", "Each person gets an e-mail with a confirmation link now and a reminder 3 days before. Signing in alone does not stop the deletion.")}</li>
            {plan.shared > 0 && (
              <li>
                {plan.shared === 1
                  ? t("1 davon hat Inhalte in gemeinsamen Arbeitsbereichen – sie bleiben und erscheinen als „Gelöschtes Konto“.", "1 of them has content in shared workspaces – it stays and appears as “Deleted account”.")
                  : t(`${plan.shared} davon haben Inhalte in gemeinsamen Arbeitsbereichen – sie bleiben und erscheinen als „Gelöschtes Konto“.`, `${plan.shared} of them have content in shared workspaces – it stays and appears as “Deleted account”.`)}
              </li>
            )}
            {plan.skipped > 0 && (
              <li>{t(`${plan.skipped} ausgelassen: Admins, dein eigenes Konto und schon vorgemerkte Konten.`, `${plan.skipped} left out: admins, your own account and accounts already marked.`)}</li>
            )}
          </ul>
        )}
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            type="button"
            className="button danger-solid"
            disabled={busy || !plan || plan.count === 0}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                const result = (await mutate({ action: "admin.unconfirmedMark", userIds: ids })) as { marked: string[] };
                await load();
                showNotice(result.marked.length === 1 ? t("1 Konto vorgemerkt, die E-Mail ist unterwegs.", "1 account marked, the e-mail is on its way.") : t(`${result.marked.length} Konten vorgemerkt, die E-Mails sind unterwegs.`, `${result.marked.length} accounts marked, the e-mails are on their way.`));
                onDone();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? t("Merkt vor …", "Marking …") : t("Zur Löschung vormerken", "Mark for deletion")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function StateBadge({ state }: { state: State }) {
  const t = useT();
  const tone: Tone = state.dormant ? "warn" : state.key === "disabled" ? "error" : state.key === "inactive" ? "off" : "ok";
  return (
    <StatusBadge tone={tone}>
      {state.dormant ? t("Ruht (inaktiv)", "Dormant (inactive)") : state.key === "disabled" ? t("Gesperrt", "Blocked") : state.key === "inactive" ? t(`Inaktiv · ${state.days} T.`, `Inactive · ${state.days} d`) : t("Aktiv", "Active")}
    </StatusBadge>
  );
}

// How the account signs in: e-mail and password (with passkeys and a second
// factor), or through the identity provider / directory.
function signIn(local: Local | undefined, t: (de: string, en: string) => string, sso = 0, ldap = false) {
  // SSO identities (#101): a local account may be connected to SSO too.
  const ssoText = sso ? (sso === 1 ? "SSO" : `SSO × ${sso}`) : null;
  if (!local) return [ssoText, ldap ? "LDAP" : null].filter(Boolean).join(" · ") || t("SSO / Verzeichnis", "SSO / directory");
  if (local.invited) return t("E-Mail + Passwort · noch nicht festgelegt", "E-mail + password · not set yet");
  return [
    local.password === false ? null : t("E-Mail + Passwort", "E-mail + password"),
    ssoText,
    ldap ? "LDAP" : null,
    local.passkeys ? (local.passkeys === 1 ? "Passkey" : `${local.passkeys} Passkeys`) : null,
    local.totp ? "2FA" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

// Used storage against the limit: a thin bar, amber from 75 %, red from 90 %.
function StorageBar({ usage, wide }: { usage: Usage; wide?: boolean }) {
  const limit = usage.effective.storageMb * 1024 * 1024;
  const share = limit ? Math.min(1, usage.bytes / limit) : 0;
  const tone = share >= 0.9 ? " high" : share >= 0.75 ? " mid" : "";
  return (
    <span className={`ux-bar${wide ? " wide" : ""}${tone}`} aria-hidden>
      <b style={{ width: `${limit ? Math.max(share * 100, usage.bytes ? 2 : 0) : usage.bytes ? 2 : 0}%` }} />
    </span>
  );
}

function UserRow({
  index,
  user: u,
  local,
  admin,
  usage,
  state,
  activity,
  now,
  selected,
  opened,
  onSelect,
  onOpen,
  onSignOut,
  onBlock,
  onConfirm,
  markDue,
  onMark,
  onCancelMark,
}: {
  index: number;
  user: User;
  local?: Local;
  admin: boolean;
  usage?: Usage;
  state: State;
  activity: Activity;
  now: number;
  selected: boolean;
  opened: boolean;
  onSelect: (on: boolean) => void;
  onOpen: () => void;
  onSignOut: () => void;
  onBlock: () => void;
  // Unconfirmed address (#1600): the administrator vouches for it.
  onConfirm?: () => void;
  // Marked for deletion (unconfirmed address, #436): the day; and the actions.
  markDue?: number;
  onMark?: () => void;
  onCancelMark: () => void;
}) {
  const t = useT();
  const all = usage?.memberOf?.length ?? 0,
    own = usage?.workspaces ?? 0;
  const wsTitle =
    (all === 1 ? t("1 Arbeitsbereich", "1 workspace") : t(`${all} Arbeitsbereiche`, `${all} workspaces`)) +
    (own ? ` · ${own === 1 ? t("1 eigener", "1 owned") : t(`${own} eigene`, `${own} owned`)}` : "");
  return (
    <tr
      className={`user-row ux-row${u.disabled ? " is-disabled" : ""}${selected ? " is-selected" : ""}${opened ? " is-open" : ""}`}
      aria-rowindex={index}
      onClick={(e) => {
        // The whole row opens the panel, except its own controls.
        if ((e.target as HTMLElement).closest("input, button, a, label, [role='menuitem']")) return;
        if (window.getSelection()?.toString()) return;
        onOpen();
      }}
    >
      <td className="check">
        <label className="hit-check">
          <input type="checkbox" aria-label={t(`${u.name} auswählen`, `Select ${u.name}`)} checked={selected} onChange={(e) => onSelect(e.target.checked)} />
        </label>
      </td>
      <td className="who">
        <div className="admin-who">
          <Avatar name={u.name} userId={u.id} />
          <span>
            <strong>
              <button type="button" className="ux-name" aria-haspopup="dialog" onClick={onOpen} title={u.name}>
                <span>{u.name}</span>
              </button>
              {admin && <StatusBadge tone="info">{t("Admin", "Admin")}</StatusBadge>}
              {local?.invited ? (
                <StatusBadge tone="warn" title={t("Konto erstellt, Passwort noch nicht festgelegt", "Account created, password not set yet")}>
                  {t("Eingeladen", "Invited||account")}
                </StatusBadge>
              ) : (
                local && !local.verified && <StatusBadge tone="warn">{t("E-Mail unbestätigt", "E-mail unconfirmed")}</StatusBadge>
              )}
            </strong>
            <small title={u.email}>{u.email}</small>
          </span>
        </div>
      </td>
      <td className="state">
        {markDue ? (
          <UnconfirmedMark due={markDue} name={u.name} onCancel={onCancelMark} inline />
        ) : u.deletion_due_at && !u.disabled ? (
          <DeletionBadge due={u.deletion_due_at} short />
        ) : (
          <StateBadge state={state} />
        )}
      </td>
      <td className="end ux-num" title={wsTitle}>
        <Stack size={14} aria-hidden className="ux-card-icon" />
        {all}
        <span className="ux-card-label">{all === 1 ? t("Arbeitsbereich", "workspace") : t("Arbeitsbereiche", "workspaces")}</span>
      </td>
      <td className="ux-storage">
        {usage ? (
          <>
            <StorageBar usage={usage} />
            <span className="ux-storage-text">
              {sizeText(usage.bytes)} <span className="muted">/ {limitText(usage.effective.storageMb)}</span>
            </span>
          </>
        ) : (
          "–"
        )}
      </td>
      <td className="last">
        <Presence activity={activity} now={now} />
      </td>
      <td className="ux-created">{dateText(createdAt(u))}</td>
      <td className="ux-menu">
        <Dropdown.Root modal={false}>
          <Dropdown.Trigger className="icon-button" aria-label={t(`Aktionen für ${u.name}`, `Actions for ${u.name}`)}>
            <DotsThree size={18} weight="bold" />
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent className="dropdown" align="end">
              <Dropdown.Item className="dropdown-item" onSelect={onOpen}>
                {t("Details und Einstellungen", "Details and settings")}
              </Dropdown.Item>
              <Dropdown.Item className="dropdown-item" onSelect={onSignOut}>
                <SignOut size={16} aria-hidden /> {t("Überall abmelden", "Sign out everywhere")}
              </Dropdown.Item>
              {onConfirm && (
                <Dropdown.Item className="dropdown-item" onSelect={onConfirm}>
                  <SealCheck size={16} aria-hidden /> {t("Als bestätigt markieren …", "Mark as confirmed …")}
                </Dropdown.Item>
              )}
              <Dropdown.Separator className="dropdown-separator" />
              {markDue ? (
                <Dropdown.Item className="dropdown-item" onSelect={onCancelMark}>
                  {t("Löschung abbrechen", "Cancel deletion")}
                </Dropdown.Item>
              ) : (
                onMark && (
                  <Dropdown.Item className="dropdown-item danger" onSelect={onMark}>
                    <Trash size={16} aria-hidden /> {t("Zur Löschung vormerken …", "Mark for deletion …")}
                  </Dropdown.Item>
                )
              )}
              <Dropdown.Item className="dropdown-item" onSelect={onBlock}>
                {u.disabled ? <LockOpen size={16} aria-hidden /> : <Prohibit size={16} aria-hidden />} {u.disabled ? t("Entsperren", "Unblock") : t("Sperren …", "Block …")}
              </Dropdown.Item>
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      </td>
    </tr>
  );
}

// One row of the panel: what it is (with a hint) and its control.
// What the SSO provider sent at the latest sign-in (#289): to see why
// someone is or is not an admin.
function SsoGroups({ report: r, now }: { report?: SsoGroupReport; now: number }) {
  const t = useT();
  return (
    <section className="ux-block ux-sso-groups" aria-label={t("Gruppen vom Anbieter (letzte Anmeldung)", "Groups from the provider (last sign-in)")}>
      <div className="ux-usage">
        <span>{t("Gruppen vom Anbieter (letzte Anmeldung)", "Groups from the provider (last sign-in)")}</span>
        {r && <strong title={formatDateTime(new Date(r.at), LOCALE_TAG)}>{ago(r.at, t, now)}</strong>}
      </div>
      {!r ? (
        <p className="ux-more-note muted">{t("Noch keine SSO-Anmeldung aufgezeichnet. Sie erscheint nach der nächsten Anmeldung.", "No SSO sign-in recorded yet. It appears after the next sign-in.")}</p>
      ) : (
        <>
          <p className="ux-more-note muted">
            {t("Claim", "Claim")} <code>{r.claim}</code>
            {r.claimMissing ? ` · ${t("fehlte in Token und Userinfo", "missing from token and userinfo")}` : ""}
          </p>
          {r.groups.length ? (
            <ul className="ux-sso-group-list" aria-label={t("Gruppen", "Groups")}>
              {r.groups.map((g, i) => (
                <li key={`${i}-${g}`} className={g === r.adminGroup ? "tag ux-sso-admin" : "tag"}>
                  {g}
                </li>
              ))}
              {r.groupCount > r.groups.length && <li className="tag muted">{t(`+ ${r.groupCount - r.groups.length} weitere`, `+ ${r.groupCount - r.groups.length} more`)}</li>}
            </ul>
          ) : (
            <p className="ux-more-note">{t("keine Gruppen erhalten – prüfe OIDC_GROUPS_CLAIM und den Gruppen-Mapper deines Anbieters", "no groups received – check OIDC_GROUPS_CLAIM and your provider's group mapper")}</p>
          )}
          <p className="ux-more-note">
            {t(`Admin-Gruppe „${r.adminGroup}“ enthalten:`, `Admin group “${r.adminGroup}” included:`)}{" "}
            <StatusBadge tone={r.hasAdminGroup ? "ok" : "off"}>{r.hasAdminGroup ? t("ja", "yes") : t("nein", "no")}</StatusBadge>
          </p>
        </>
      )}
    </section>
  );
}
function PanelRow({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="ux-row-item">
      <span className="ux-row-text">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <strong>{label}</strong>}
        {hint && <small>{hint}</small>}
      </span>
      <span className="ux-row-control">{children}</span>
    </div>
  );
}

// One account in a side panel (a bottom sheet on phones): facts, storage,
// role, limits, sessions and password; further settings folded; blocking
// and deleting at the end.
function UserDrawer({
  user: u,
  data,
  state,
  activity,
  now,
  onClose,
  onMark,
  onCancelMark,
  onBlock,
  onConfirm,
}: {
  user: User;
  data: AdminData;
  state: State;
  activity: Activity;
  now: number;
  onClose: () => void;
  onMark?: () => void;
  onCancelMark: () => void;
  onBlock: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  const { act, mutate, load, onError } = useAdminData("base", "people");
  const local = data.localAccounts?.[u.id];
  const identities = (data.identities || []).filter((i) => i.user_id === u.id);
  const ssoGroups = data.ssoGroups?.find((r) => r.userId === u.id);
  const ldap = !!data.ldapAccounts?.includes(u.id);
  const [merging, setMerging] = useState(false);
  const admin = !!local?.admin || !!data.adminIds?.includes(u.id);
  const usage = data.userUsage?.find((x) => x.id === u.id);
  const ai = data.aiPolicy?.enabled && data.aiPolicy.access === "selected" ? { allowed: data.aiPolicy.allowed.includes(u.id) } : null;
  const sessions = data.userSessions?.[u.id] ?? 0;
  const names = new Map(data.workspaces.map((w) => [w.id, w.name]));
  const memberOf = (usage?.memberOf || []).map((id) => names.get(id)).filter((n): n is string => !!n);
  const [resetLink, setResetLink] = useState("");
  // "Link erneut senden" of an account still waiting for its first sign-in (#433).
  const [accountLink, setAccountLink] = useState("");
  // "E-Mail ändern …" (#405): only without e-mail on the instance – with it,
  // the person changes the address and confirms it by link.
  const [newEmail, setNewEmail] = useState<string | null>(null),
    [emailError, setEmailError] = useState(""),
    [emailBusy, setEmailBusy] = useState(false);
  useInlineForm(newEmail !== null);
  // "Namen ändern …" (#975): locked where the name comes from SCIM, LDAP or SSO.
  const nameLock = data.managedNames?.[u.id] ?? null;
  const lockText = useNameLockText();
  const [newName, setNewName] = useState<string | null>(null),
    [nameError, setNameError] = useState(""),
    [nameBusy, setNameBusy] = useState(false);
  useInlineForm(newName !== null);
  const [note, setNote] = useState("");
  const [plan, setPlan] = useState<{
    removed: { name: string }[];
    handedOver: { name: string; to: string }[];
    kept: { name: string; disabled: number }[];
    privateSpaces: number;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [limits, setLimits] = useState(usage?.limits || {});
  const [saveStatus, save] = useSaveButton();
  const clean = (l: object) =>
    JSON.stringify(
      Object.entries(l)
        .filter(([, v]) => v !== null && v !== undefined)
        .sort(),
    );
  const limitsChanged = clean(limits) !== clean(usage?.limits || {});
  const td = data.groupLimits?.transcriptionDefaults;
  const defaults = {
    storage: data.settings.defaultUserStorageMb ? `${data.settings.defaultUserStorageMb} MB` : t("unbegrenzt", "unlimited"),
    workspaces: data.settings.defaultUserWorkspaces ? String(data.settings.defaultUserWorkspaces) : t("unbegrenzt", "unlimited"),
    upload: `${data.settings.maxUploadMb} MB`,
    // Transcription (#817): the instance's defaults from the environment.
    transcription: td?.transcriptionMinutes ? t(`${td.transcriptionMinutes} Min.`, `${td.transcriptionMinutes} min`) : t("unbegrenzt", "unlimited"),
    recording: t(`${td?.recordingMaxMinutes || MAX_RECORDING_MINUTES} Min.`, `${td?.recordingMaxMinutes || MAX_RECORDING_MINUTES} min`),
    live: td?.liveTranscription === false ? t("aus", "off") : t("an", "on||switch"),
    // The media server for calls (lib/calls/route.ts): CALLS_DEFAULT_MEDIA_SERVER.
    mediaServer: data.groupLimits?.mediaServerDefault === false ? t("aus", "off") : t("an", "on||switch"),
    // Public sharing (#819).
    publicAge: data.settings.publicMinAgeDays ? t(`${data.settings.publicMinAgeDays} Tage`, `${data.settings.publicMinAgeDays} days`) : t("sofort", "right away"),
    publicDaily: data.settings.publicDailyLimit ? String(data.settings.publicDailyLimit) : t("unbegrenzt", "unlimited"),
  };
  // Without an own value: what applies instead – a group's value (with the
  // group, lib/user-limits.ts) or the instance's default.
  const groupName = (key: string | null) => {
    const g = key ? data.groupLimits?.groups.find((x) => x.id === key) : null;
    return g ? groupLabel(g, t) : t("Gelöschte Gruppe", "Deleted group");
  };
  type Field = "storageMb" | "workspaces" | "uploadMb" | "transcriptionMinutes" | "recordingMaxMinutes" | "liveTranscription" | "mediaServer" | "publicMinAgeDays" | "publicDaily";
  const fieldText = (field: Field, value: number | boolean | undefined) =>
    typeof value === "boolean" || value === undefined
      ? value
        ? t("an", "on||switch")
        : t("aus", "off")
      : field === "uploadMb"
        ? `${value} MB`
        : field === "publicMinAgeDays" && value === 0
          ? t("sofort", "right away")
        : value === 0
          ? t("unbegrenzt", "unlimited")
          : field === "storageMb"
            ? `${value} MB`
            : field === "publicMinAgeDays"
              ? t(`${value} Tage`, `${value} days`)
              : field === "transcriptionMinutes" || field === "recordingMaxMinutes"
              ? t(`${value} Min.`, `${value} min`)
              : String(value);
  const inheritedHint = (field: Field, fallback: string) => {
    const source = usage?.sources?.[field];
    const sum = explainStorage(source, t, groupName, LOCALE_TAG);
    if (sum) return t(`${sum} (Standard: ${fallback})`, `${sum} (default: ${fallback})`);
    if (source?.from === "user" && source.ignoredAddons?.length)
      return t(`Eigener Wert – Add-ons der Gruppen werden nicht dazugezählt (Standard: ${fallback})`, `The person's own value – group add-ons are not added (default: ${fallback})`);
    if (source?.from === "group" && usage) {
      const text = fieldText(field, usage.effective[field]);
      return t(`Aus Gruppe ${groupName(source.group)}: ${text} (Standard: ${fallback})`, `From group ${groupName(source.group)}: ${text} (default: ${fallback})`);
    }
    return null;
  };
  const storageSource = usage?.sources?.storageMb;
  const changeEmail = async () => {
    const email = (newEmail || "").trim();
    if (!email) return;
    setEmailBusy(true);
    setEmailError("");
    try {
      await mutate({ action: "admin.changeEmail", userId: u.id, email });
      setNewEmail(null);
      setNote(t(`E-Mail-Adresse geändert: ${email}`, `E-mail address changed: ${email}`));
      await load();
    } catch (e) {
      setEmailError((e as Error).message);
    } finally {
      setEmailBusy(false);
    }
  };
  const changeName = async () => {
    const name = (newName || "").trim();
    if (!name || name === u.name) return;
    setNameBusy(true);
    setNameError("");
    try {
      await mutate({ action: "admin.changeName", userId: u.id, name });
      setNewName(null);
      setNote(t(`Name geändert: ${name}. Die Person wurde benachrichtigt.`, `Name changed: ${name}. The person was notified.`));
      await load();
    } catch (e) {
      setNameError((e as Error).message);
    } finally {
      setNameBusy(false);
    }
  };
  const run = async (body: Record<string, unknown>, done?: string) => {
    setNote("");
    const result = await act(body);
    if (result !== undefined && done) setNote(done);
    return result;
  };
  // "Neuigkeiten nach Updates" (#223): the person's own level, or the
  // instance's default without one (lib/user-update-notes.ts).
  const notesLabels: Record<UpdateNotesLevel, string> = {
    all: t("Alle anzeigen", "Show all"),
    breaking: t("Nur Breaking Changes", "Only breaking changes"),
    never: t("Nie", "Never"),
  };
  const notesValue = u.update_notes === null || u.update_notes === undefined ? "default" : updateNotesLevelOf(u.update_notes);
  // The settings level (#294): the person's own, or the instance's default
  // without one (lib/user-settings-level.ts).
  const levelName = useLevelName();
  const settingsLevelValue = isSettingsLevel(u.settings_level) ? u.settings_level : "default";
  // The switched-off features (#378): the person's own choice, or the
  // instance's default without one. Only the person chooses; here they can
  // be put back on the default (lib/user-feature-modules.ts).
  const moduleTitles = moduleLabels(t);
  const ownModules = u.modules === null || u.modules === undefined ? null : hiddenModulesOf(u.modules);
  const modulesSummary = (list: FeatureModule[]) => (list.length ? list.map((m) => moduleTitles[m]).join(", ") : t("keine", "none"));
  const more = [t("Grenzen", "limits"), t("Neuigkeiten", "what’s new"), t("Einstellungsstufe", "settings level"), t("Funktionen", "features"), ai ? t("KI-Zugang", "AI access") : null, local?.totp ? "2FA" : null, t("Anmeldemethoden", "sign-in methods"), t("Zusammenführen", "merging")].filter(Boolean).join(", ");
  const storageMb = usage?.effective.storageMb ?? 0;
  return (
    <Modal open onClose={onClose} dirty={limitsChanged || !!newEmail?.trim() || (newName !== null && newName.trim() !== u.name)} title={u.name} className="modal-side ux-drawer" sheet>
      <header className="ux-drawer-head">
        <Avatar name={u.name} userId={u.id} />
        <span className="ux-drawer-who">
          <strong aria-hidden>{u.name}</strong>
          <small>{u.email}</small>
          <span className="admin-user-badges">
            <StateBadge state={state} />
            {admin && <StatusBadge tone="info">{t("Admin", "Admin")}</StatusBadge>}
            {local?.invited && <StatusBadge tone="warn">{t("Eingeladen · Passwort noch nicht festgelegt", "Invited · password not set yet")}</StatusBadge>}
            {local && !local.verified && <StatusBadge tone="warn">{t("E-Mail unbestätigt", "E-mail unconfirmed")}</StatusBadge>}
            <DeletionBadge due={u.deletion_due_at} />
            <DeletionBadge due={data.unconfirmed?.marks[u.id]} />
            <Presence activity={activity} now={now} long />
          </span>
        </span>
      </header>
      {note && (
        <p className="admin-user-note" role="status">
          {note}
        </p>
      )}
      <dl className="ux-facts">
        <div>
          <dt>{t("Arbeitsbereiche", "Workspaces")}</dt>
          <dd>
            {memberOf.length || usage?.memberOf?.length || 0}
            {memberOf.length > 0 && <span className="muted"> · {memberOf.join(", ")}</span>}
            {!!usage?.workspaces && <small className="ux-fact-note">{usage.workspaces === 1 ? t("davon 1 eigener", "1 of them owned") : t(`davon ${usage.workspaces} eigene`, `${usage.workspaces} of them owned`)}</small>}
          </dd>
        </div>
        <div>
          <dt>{t("Zuletzt aktiv", "Last active")}</dt>
          <dd>
            {activity.activeAt ? ago(activity.activeAt, t, now) : t("noch nie", "never")}
            {u.last_login_at ? <small className="ux-fact-note">{t(`angemeldet ${ago(u.last_login_at, t, now)}`, `signed in ${ago(u.last_login_at, t, now)}`)}</small> : null}
          </dd>
        </div>
        <div>
          <dt>{t("Erstellt", "Created")}</dt>
          <dd>{dateText(createdAt(u))}</dd>
        </div>
        <div>
          <dt>{t("Anmeldung", "Sign-in")}</dt>
          <dd>{signIn(local, t, identities.length, ldap)}</dd>
        </div>
      </dl>
      {usage && (
        <section className="ux-block" aria-label={t("Speicher", "Storage")}>
          <div className="ux-usage">
            <span>{t("Speicher", "Storage")}</span>
            <strong>
              {sizeText(usage.bytes)} <span className="muted">/ {storageMb ? limitText(storageMb) : t("unbegrenzt", "unlimited")}</span>
            </strong>
          </div>
          <StorageBar usage={usage} wide />
          {storageSource && (storageSource.from !== "default" || storageSource.addons?.length) && (
            <small className="limit-source">
              {explainStorage(storageSource, t, groupName, LOCALE_TAG) ??
                (storageSource.from === "group" ? t(`aus Gruppe ${groupName(storageSource.group)}`, `from group ${groupName(storageSource.group)}`) : t("eigene Grenze", "custom limit"))}
            </small>
          )}
        </section>
      )}
      {(ssoGroups || identities.length > 0) && <SsoGroups report={ssoGroups} now={now} />}
      <PersonDirectoryGroups user={u} />
      {data.aiPolicy?.enabled && <AiRulePanel scope="user" target={u.id} name={u.name} className="ux-block" />}
      <form
        className="ux-block ux-rows"
        aria-label={t(`Einstellungen für ${u.name}`, `Settings for ${u.name}`)}
        onSubmit={(e) => {
          e.preventDefault();
          void save(async () => {
            await mutate({ action: "admin.userLimits", userId: u.id, limits });
            await load();
          });
        }}
      >
        <PanelRow
          label={t("Rolle", "Role")}
          htmlFor={local ? `role-${u.id}` : undefined}
          hint={local ? t("Admins verwalten die ganze Instanz.", "Admins manage the whole instance.") : t(`Vergeben über die Gruppe „${data.adminGroup}“ der Anmeldung.`, `Given by the sign-in group “${data.adminGroup}”.`)}
        >
          {local ? (
            <Select id={`role-${u.id}`} className="ux-select" value={local.admin ? "admin" : "member"} onChange={async (e) => {
              const select = e.target;
              const admin = select.value === "admin";
              const ask = t(`${u.name} zum Admin machen? Admins verwalten die ganze Instanz, auch alle Konten und Einstellungen.`, `Make ${u.name} an admin? Admins manage the whole instance, all accounts and settings included.`);
              if (admin && !(await confirmAsk(ask, t("Zum Admin machen", "Make admin")))) return putBack(select, "member");
              await run({ action: "admin.localAdmin", userId: u.id, admin });
            }}>
              <option value="member">{t("Mitglied", "Member")}</option>
              <option value="admin">{t("Admin", "Admin")}</option>
            </Select>
          ) : (
            <StatusBadge tone={admin ? "info" : "off"}>{admin ? t("Admin", "Admin") : t("Mitglied", "Member")}</StatusBadge>
          )}
        </PanelRow>
        <PanelRow label={t("Speicherlimit", "Storage limit")} htmlFor={`limit-storage-${u.id}`} hint={inheritedHint("storageMb", defaults.storage) ?? t(`Standard der Instanz: ${defaults.storage}`, `Instance default: ${defaults.storage}`)}>
          <NumberField id={`limit-storage-${u.id}`} label={t(`Speicher für ${u.name}`, `Storage for ${u.name}`)} value={limits.storageMb} unit="MB" placeholder={defaults.storage} onChange={(storageMb) => setLimits({ ...limits, storageMb })} />
        </PanelRow>
        <PanelRow
          label={t("Sitzungen", "Sessions")}
          hint={sessions === 0 ? t("Nirgends angemeldet", "Not signed in anywhere") : sessions === 1 ? t("1 Gerät angemeldet", "Signed in on 1 device") : t(`${sessions} Geräte angemeldet`, `Signed in on ${sessions} devices`)}
        >
          <button type="button" className="button compact" onClick={() => void run({ action: "admin.revoke", userId: u.id }, t("Alle Sitzungen beendet.", "All sessions ended."))}>
            <SignOut size={15} aria-hidden /> {t("Abmelden", "Sign out")}
          </button>
        </PanelRow>
        <div className={`ux-row-item${newName !== null ? " wide" : ""}`}>
          <span className="ux-row-text">
            <strong>{t("Name", "Name")}</strong>
            <small>
              {nameLock
                ? lockText(nameLock)
                : t(
                    "Gilt im ganzen Konto. Die Person wird benachrichtigt und kann ihn jederzeit selbst wieder ändern.",
                    "Applies to the whole account. The person is notified and can change it back themselves at any time.",
                  )}
            </small>
          </span>
          {nameLock ? null : newName === null ? (
            <button
              type="button"
              className="button compact"
              onClick={() => {
                setNameError("");
                setNewName(u.name);
              }}
            >
              <PencilSimple size={15} aria-hidden /> {t("Namen ändern …", "Change name …")}
            </button>
          ) : (
            <span className="ux-email-change">
              <input
                className="ux-email-input"
                required
                maxLength={NAME_MAX}
                autoComplete="off"
                autoFocus
                aria-label={t(`Neuer Name für ${u.name}`, `New name for ${u.name}`)}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  // Not the panel's form (limits) – this field's own change.
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void changeName();
                  }
                }}
              />
              <button type="button" className="button compact primary" disabled={nameBusy || !newName.trim() || newName.trim() === u.name} onClick={() => void changeName()}>
                {t("Ändern", "Change")}
              </button>
              <button type="button" className="button compact" disabled={nameBusy} onClick={() => setNewName(null)}>
                {t("Abbrechen", "Cancel")}
              </button>
              {nameError && (
                <span role="alert" className="error ux-email-error">
                  {nameError}
                </span>
              )}
            </span>
          )}
        </div>
        {local?.invited && (
          <div className={`ux-row-item${accountLink ? " wide" : ""}`}>
            <span className="ux-row-text">
              <strong>{t("Link zum Festlegen des Passworts", "Link to set the password")}</strong>
              <small>
                {data.mail?.configured
                  ? t("Noch nicht angemeldet. Eine neue E-Mail mit einem Link, 7 Tage gültig – der bisherige gilt dann nicht mehr.", "Not signed in yet. A new e-mail with a link, valid for 7 days – the previous one stops working.")
                  : t("Noch nicht angemeldet. Ein neuer Link, 7 Tage gültig, zum Weitergeben – der bisherige gilt dann nicht mehr.", "Not signed in yet. A new link, valid for 7 days, to hand over – the previous one stops working.")}
              </small>
            </span>
            {accountLink ? (
              <span className="ux-email-change">
                <input className="ux-reset-link" readOnly aria-label={t(`Link zum Festlegen des Passworts für ${u.name}`, `Link to set the password for ${u.name}`)} value={accountLink} onFocus={(e) => e.currentTarget.select()} />
                <CopyButton className="button compact" value={accountLink} />
              </span>
            ) : (
              <ConfirmButton
                className="button compact"
                icon={<EnvelopeSimple size={15} aria-hidden />}
                done={t("Unterwegs", "On its way")}
                onClick={async () => {
                  const result = (await run({ action: "admin.accountLink", userId: u.id })) as { mailed?: boolean; url?: string } | undefined;
                  if (result?.url) setAccountLink(result.url);
                  else if (result?.mailed) setNote(t(`Neuer Link an ${u.email} verschickt.`, `New link sent to ${u.email}.`));
                  return !!result?.mailed;
                }}
              >
                {t("Link erneut senden", "Resend link")}
              </ConfirmButton>
            )}
          </div>
        )}
        {local && !local.invited && (
          <div className={`ux-row-item${resetLink ? " wide" : ""}`}>
            <span className="ux-row-text">
              <strong>{t("Passwort", "Password")}</strong>
              <small>{t("Link zum Zurücksetzen, 2 Std. gültig – zum Weitergeben.", "Reset link, valid for 2 h – to hand over.")}</small>
            </span>
            {resetLink ? (
              <input className="ux-reset-link" readOnly aria-label={t(`Link zum Zurücksetzen für ${u.name}`, `Reset link for ${u.name}`)} value={resetLink} onFocus={(e) => e.currentTarget.select()} />
            ) : (
              <button
                type="button"
                className="button compact"
                onClick={async () => {
                  const result = (await act({ action: "admin.resetLink", userId: u.id })) as { url?: string } | undefined;
                  if (result?.url) setResetLink(result.url);
                }}
              >
                <Key size={15} aria-hidden /> {t("Link erstellen", "Create link")}
              </button>
            )}
          </div>
        )}
        {local && !data.mail?.configured && (
          <div className={`ux-row-item${newEmail !== null ? " wide" : ""}`}>
            <span className="ux-row-text">
              <strong>{t("E-Mail-Adresse ändern", "Change e-mail address")}</strong>
              <small>
                {t(
                  "Ohne E-Mail-Versand änderst du sie hier. Die Person meldet sich danach mit der neuen Adresse an und bleibt angemeldet.",
                  "Without e-mail you change it here. The person then signs in with the new address and stays signed in.",
                )}
              </small>
            </span>
            {newEmail === null ? (
              <button
                type="button"
                className="button compact"
                onClick={() => {
                  setEmailError("");
                  setNewEmail("");
                }}
              >
                <EnvelopeSimple size={15} aria-hidden /> {t("E-Mail ändern …", "Change e-mail …")}
              </button>
            ) : (
              <span className="ux-email-change">
                <input
                  className="ux-email-input"
                  type="email"
                  required
                  maxLength={200}
                  autoComplete="off"
                  autoFocus
                  aria-label={t(`Neue E-Mail-Adresse für ${u.name}`, `New e-mail address for ${u.name}`)}
                  placeholder={u.email}
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  onKeyDown={(e) => {
                    // Not the panel's form (limits) – this field's own change.
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void changeEmail();
                    }
                  }}
                />
                <button type="button" className="button compact primary" disabled={emailBusy || !newEmail.trim()} onClick={() => void changeEmail()}>
                  {t("Ändern", "Change")}
                </button>
                <button type="button" className="button compact" disabled={emailBusy} onClick={() => setNewEmail(null)}>
                  {t("Abbrechen", "Cancel")}
                </button>
                {emailError && (
                  <span role="alert" className="error ux-email-error">
                    {emailError}
                  </span>
                )}
              </span>
            )}
          </div>
        )}
        {local && !local.verified && (
          <PanelRow label={t("E-Mail-Adresse", "E-mail address")} hint={confirmedMeaning(t)}>
            <button type="button" className="button compact" onClick={onConfirm}>
              {t("Als bestätigt markieren", "Mark as confirmed")}
            </button>
          </PanelRow>
        )}
        {/* Unconfirmed address (#436): mark for deletion, or the marked day with "Abbrechen". */}
        {data.unconfirmed?.marks[u.id] ? (
          <PanelRow
            label={t("Löschung vorgemerkt", "Marked for deletion")}
            hint={t(
              "Die Person hat eine E-Mail mit einem Link bekommen. Bestätigt sie ihre Adresse, bleibt das Konto; Anmelden allein reicht nicht.",
              "The person got an e-mail with a link. Confirming the address keeps the account; signing in alone is not enough.",
            )}
          >
            <UnconfirmedMark due={data.unconfirmed.marks[u.id]} name={u.name} onCancel={onCancelMark} />
          </PanelRow>
        ) : (
          data.unconfirmed?.ids.includes(u.id) && (
            <PanelRow
              label={t("Zur Löschung vormerken", "Mark for deletion")}
              hint={
                !data.unconfirmed.available
                  ? t("Nur wenn diese Instanz E-Mails versendet: Niemand wird ohne Vorwarnung gelöscht.", "Only while this instance sends e-mail: nobody is deleted without a warning.")
                  : onMark
                    ? t("Die Person bekommt eine E-Mail; ohne Bestätigung der Adresse wird das Konto nach 14 Tagen gelöscht.", "The person gets an e-mail; without confirming the address the account is deleted after 14 days.")
                    : t("Admins und dein eigenes Konto werden nie vorgemerkt.", "Admins and your own account are never marked.")
              }
            >
              {onMark && (
                <button type="button" className="button compact danger" onClick={onMark}>
                  <Trash size={15} aria-hidden /> {t("Vormerken …", "Mark …")}
                </button>
              )}
            </PanelRow>
          )
        )}
        <details className="ux-more">
          <summary>
            <CaretRight size={12} aria-hidden className="ux-more-caret ux-flip" />
            {t(`Weitere: ${more}`, `More: ${more}`)}
          </summary>
          <PanelRow label={t("Eigene Arbeitsbereiche", "Owned workspaces")} htmlFor={`limit-workspaces-${u.id}`} hint={inheritedHint("workspaces", defaults.workspaces) ?? t(`Standard: ${defaults.workspaces}`, `Default: ${defaults.workspaces}`)}>
            <NumberField
              id={`limit-workspaces-${u.id}`}
              label={t(`Eigene Arbeitsbereiche für ${u.name}`, `Owned workspaces for ${u.name}`)}
              value={limits.workspaces}
              max={10000}
              placeholder={defaults.workspaces}
              onChange={(workspaces) => setLimits({ ...limits, workspaces })}
            />
          </PanelRow>
          <PanelRow label={t("Größte Datei", "Largest file")} htmlFor={`limit-upload-${u.id}`} hint={inheritedHint("uploadMb", defaults.upload) ?? t(`Standard: ${defaults.upload}`, `Default: ${defaults.upload}`)}>
            <NumberField
              id={`limit-upload-${u.id}`}
              label={t(`Größte Datei für ${u.name}`, `Largest file for ${u.name}`)}
              value={limits.uploadMb}
              min={1}
              max={MAX_UPLOAD_MB}
              unit="MB"
              placeholder={defaults.upload}
              onChange={(uploadMb) => setLimits({ ...limits, uploadMb })}
            />
          </PanelRow>
          {data.groupLimits?.transcription && (
            <>
              <PanelRow
                label={t("Transkription je Monat", "Transcription per month")}
                htmlFor={`limit-transcription-${u.id}`}
                hint={
                  (inheritedHint("transcriptionMinutes", defaults.transcription) ?? t(`Standard: ${defaults.transcription}`, `Default: ${defaults.transcription}`)) +
                  t(` · diesen Monat ${Math.floor((usage?.transcriptionSeconds ?? 0) / 60)} Min. genutzt`, ` · ${Math.floor((usage?.transcriptionSeconds ?? 0) / 60)} min used this month`)
                }
              >
                <NumberField
                  id={`limit-transcription-${u.id}`}
                  label={t(`Transkriptionsminuten je Monat für ${u.name}`, `Transcription minutes per month for ${u.name}`)}
                  value={limits.transcriptionMinutes}
                  max={1_000_000}
                  unit={t("Min.", "min")}
                  placeholder={defaults.transcription}
                  onChange={(transcriptionMinutes) => setLimits({ ...limits, transcriptionMinutes })}
                />
              </PanelRow>
              <PanelRow label={t("Längste Aufnahme", "Longest recording")} htmlFor={`limit-recording-${u.id}`} hint={inheritedHint("recordingMaxMinutes", defaults.recording) ?? t(`Standard: ${defaults.recording}`, `Default: ${defaults.recording}`)}>
                <NumberField
                  id={`limit-recording-${u.id}`}
                  label={t(`Längste Aufnahme für ${u.name}`, `Longest recording for ${u.name}`)}
                  value={limits.recordingMaxMinutes}
                  max={MAX_RECORDING_MINUTES}
                  unit={t("Min.", "min")}
                  placeholder={defaults.recording}
                  onChange={(recordingMaxMinutes) => setLimits({ ...limits, recordingMaxMinutes })}
                />
              </PanelRow>
              <PanelRow label={t("Live-Transkription", "Live transcription")} htmlFor={`limit-live-${u.id}`} hint={inheritedHint("liveTranscription", defaults.live) ?? t(`Standard: ${defaults.live}`, `Default: ${defaults.live}`)}>
                <Select
                  id={`limit-live-${u.id}`}
                  className="ux-select"
                  value={limits.liveTranscription === true ? "on" : limits.liveTranscription === false ? "off" : ""}
                  onChange={(e) => setLimits({ ...limits, liveTranscription: e.target.value === "on" ? true : e.target.value === "off" ? false : null })}
                >
                  <option value="">{t(`Gruppe oder Standard (${defaults.live})`, `Group or default (${defaults.live})`)}</option>
                  <option value="on">{t("An", "On")}</option>
                  <option value="off">{t("Aus", "Off")}</option>
                </Select>
              </PanelRow>
            </>
          )}
          {/* The media server for calls this person starts (lib/calls/route.ts) – only where the instance has one. */}
          {data.groupLimits?.mediaServerConfigured && (
            <PanelRow
              label={t("Medienserver für Anrufe", "Media server for calls")}
              htmlFor={`limit-media-server-${u.id}`}
              hint={inheritedHint("mediaServer", defaults.mediaServer) ?? t(`Standard: ${defaults.mediaServer}`, `Default: ${defaults.mediaServer}`)}
            >
              <Select
                id={`limit-media-server-${u.id}`}
                className="ux-select"
                value={limits.mediaServer === true ? "on" : limits.mediaServer === false ? "off" : ""}
                onChange={(e) => setLimits({ ...limits, mediaServer: e.target.value === "on" ? true : e.target.value === "off" ? false : null })}
              >
                <option value="">{t(`Gruppe oder Standard (${defaults.mediaServer})`, `Group or default (${defaults.mediaServer})`)}</option>
                <option value="on">{t("An", "On")}</option>
                <option value="off">{t("Aus", "Off")}</option>
              </Select>
            </PanelRow>
          )}
          {/* Who may share publicly (#819, lib/public-sharing.ts). */}
          <PanelRow label={t("Öffentlich teilen ab", "Public sharing after")} htmlFor={`limit-public-age-${u.id}`} hint={inheritedHint("publicMinAgeDays", defaults.publicAge) ?? t(`Standard: ${defaults.publicAge}`, `Default: ${defaults.publicAge}`)}>
            <NumberField
              id={`limit-public-age-${u.id}`}
              label={t(`Öffentlich teilen ab Tagen nach dem Erstellen für ${u.name}`, `Public sharing from days after sign-up for ${u.name}`)}
              value={limits.publicMinAgeDays}
              max={3650}
              unit={t("Tage", "days")}
              placeholder={String(data.settings.publicMinAgeDays ?? 0)}
              onChange={(publicMinAgeDays) => setLimits({ ...limits, publicMinAgeDays })}
            />
          </PanelRow>
          <PanelRow label={t("Öffentliche Links pro Tag", "Public links per day")} htmlFor={`limit-public-daily-${u.id}`} hint={inheritedHint("publicDaily", defaults.publicDaily) ?? t(`Standard: ${defaults.publicDaily}`, `Default: ${defaults.publicDaily}`)}>
            <NumberField
              id={`limit-public-daily-${u.id}`}
              label={t(`Neue öffentliche Links pro Tag für ${u.name}`, `New public links per day for ${u.name}`)}
              value={limits.publicDaily}
              max={10_000}
              placeholder={defaults.publicDaily}
              onChange={(publicDaily) => setLimits({ ...limits, publicDaily })}
            />
          </PanelRow>
          <p className="ux-more-note muted">{t("Leer = Wert der Gruppen oder Standard der Instanz, 0 = unbegrenzt. Für Admins gelten keine Grenzen.", "Empty = the groups' value or the instance default, 0 = unlimited. Admins are not limited.")}</p>
          <PanelRow
            label={t("Neuigkeiten nach Updates", "What’s new after updates")}
            htmlFor={`update-notes-${u.id}`}
            hint={t(
              `Ob ${u.name} nach einem Update einmal „Neu in Flowplan“ sieht. Instanz-Standard: ${notesLabels[data.settings.updateNotesDefault]}. Die Person kann es unter Darstellung & Sprache selbst ändern.`,
              `Whether ${u.name} sees “New in Flowplan” once after an update. Instance default: ${notesLabels[data.settings.updateNotesDefault]}. The person can change it under Appearance & language.`,
            )}
          >
            <Select
              id={`update-notes-${u.id}`}
              className="ux-select"
              value={notesValue}
              onChange={(e) => void run({ action: "admin.updateNotes", userId: u.id, level: e.target.value === "default" ? null : e.target.value }, t("Gespeichert.", "Saved."))}
            >
              <option value="default">{t("Instanz-Standard", "Instance default")}</option>
              {UPDATE_NOTES_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {notesLabels[level]}
                </option>
              ))}
            </Select>
          </PanelRow>
          <PanelRow
            label={t("Einstellungsstufe", "Settings level")}
            htmlFor={`settings-level-${u.id}`}
            hint={t(
              `Welche Einstellungen ${u.name} sieht: Einsteiger, Normal oder Experte. Die Suche findet immer alle. Instanz-Standard: ${levelName(data.settings.settingsLevelDefault)}. Die Person kann es oben in den Einstellungen selbst ändern.`,
              `Which settings ${u.name} sees: Beginner, Normal or Expert. The search always finds all of them. Instance default: ${levelName(data.settings.settingsLevelDefault)}. The person can change it at the top of Settings.`,
            )}
          >
            <Select
              id={`settings-level-${u.id}`}
              className="ux-select"
              value={settingsLevelValue}
              onChange={(e) => void run({ action: "admin.settingsLevel", userId: u.id, level: e.target.value === "default" ? null : e.target.value }, t("Gespeichert.", "Saved."))}
            >
              <option value="default">{t("Instanz-Standard", "Instance default")}</option>
              {SETTINGS_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {levelName(level)}
                </option>
              ))}
            </Select>
          </PanelRow>
          <PanelRow
            label={t("Funktionen", "Features")}
            hint={
              ownModules
                ? t(`Eigene Auswahl von ${u.name}, ausgeblendet: ${modulesSummary(ownModules)}. Nur die Oberfläche – Rechte ändern sich nicht.`, `${u.name}’s own choice, hidden: ${modulesSummary(ownModules)}. The interface only – permissions do not change.`)
                : t(`Instanz-Standard, ausgeblendet: ${modulesSummary(hiddenModulesOf(data.settings.modulesDefault))}. Die Person kann es unter Darstellung & Sprache selbst ändern.`, `Instance default, hidden: ${modulesSummary(hiddenModulesOf(data.settings.modulesDefault))}. The person can change it under Appearance & language.`)
            }
          >
            {ownModules ? (
              <button type="button" className="button compact" onClick={() => void run({ action: "admin.modules", userId: u.id }, t("Auf den Instanz-Standard gesetzt.", "Put on the instance default."))}>
                {t("Instanz-Standard", "Instance default")}
              </button>
            ) : (
              <span className="muted">{t("Instanz-Standard", "Instance default")}</span>
            )}
          </PanelRow>
          {ai && (
            <PanelRow label={t("KI-Funktionen", "AI features")} hint={t("Nur ausgewählte Personen dürfen KI nutzen (Einstellungen → Instanz → KI).", "Only selected people may use AI (Settings → Instance → AI).")}>
              <AiUserSwitch userId={u.id} name={u.name} allowed={ai.allowed} onChange={() => void load()} onError={onError} />
            </PanelRow>
          )}
          {local?.totp && (
            <PanelRow label={t("Zwei-Faktor-Anmeldung", "Two-factor sign-in")} hint={t("Etwa bei verlorenem Telefon. Die Person wird per E-Mail informiert.", "E.g. for a lost phone. The person is told by e-mail.")}>
              <button
                type="button"
                className="button compact"
                onClick={async () => {
                  if (
                    await confirmDanger(
                      t(
                        `Authenticator-App für ${u.name} ausschalten? Danach meldet sich ${u.name} nur mit Passwort (oder Passkey) an und kann sie neu einrichten.`,
                        `Turn off the authenticator app for ${u.name}? ${u.name} then signs in with the password (or a passkey) and can set it up again.`,
                      ),
                      t("Ausschalten", "Turn off"),
                    )
                  )
                    void run({ action: "admin.twoFactorReset", userId: u.id }, t("Zwei-Faktor zurückgesetzt.", "Two-factor reset."));
                }}
              >
                {t("Zurücksetzen", "Reset")}
              </button>
            </PanelRow>
          )}
          <PanelRow
            label={t("Anmeldemethoden", "Sign-in methods")}
            hint={t("Verbinden und trennen kann die Person SSO-Konten selbst unter Einstellungen → Konto.", "The person connects and disconnects SSO identities under Settings → Account.")}
          >
            <span className="admin-user-badges">
              <StatusBadge tone={local && local.password !== false ? "ok" : "off"}>
                {local ? (local.invited ? t("Passwort noch nicht festgelegt", "Password not set yet") : local.password === false ? t("Passwort entfernt", "Password removed") : t("Passwort", "Password")) : t("Kein Passwort", "No password")}
              </StatusBadge>
              {ldap && <StatusBadge tone="ok">LDAP</StatusBadge>}
              <StatusBadge tone={identities.length ? "ok" : "off"}>{identities.length ? `SSO × ${identities.length}` : t("Kein SSO", "No SSO")}</StatusBadge>
            </span>
          </PanelRow>
          {identities.length > 0 && (
            <ul className="passkey-list identity-list ux-identities" aria-label={t(`SSO-Konten von ${u.name}`, `SSO identities of ${u.name}`)}>
              {identities.map((i) => (
                <li key={i.id}>
                  <IdentificationCard size={18} aria-hidden />
                  <span>
                    {i.email || hostOf(i.issuer)}
                    <small>
                      {i.issuer} · {t("verbunden", "connected")} {ago(i.created_at, t)}
                      {i.last_used_at ? ` · ${t("zuletzt benutzt", "last used")} ${ago(i.last_used_at, t)}` : ""}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <PanelRow
            label={t("Konten zusammenführen", "Merge accounts")}
            hint={t("Zwei Konten derselben Person werden eines. Vorher siehst du, was übernommen wird.", "Two accounts of the same person become one. You see first what is taken over.")}
          >
            <button type="button" className="button compact danger" onClick={() => setMerging(true)}>
              <ArrowsMerge size={15} aria-hidden /> {t("Zusammenführen …", "Merge …")}
            </button>
          </PanelRow>
        </details>
        {(limitsChanged || saveStatus.state !== "idle") && (
          <div className="ux-save">
            <SaveState status={saveStatus} errorOnly />
            <ConfirmButton type="submit" className="button primary compact" state={confirmOf(saveStatus)} done={t("Gespeichert", "Saved")} disabled={!limitsChanged || saveStatus.state === "saving"}>
              {t("Grenzen speichern", "Save limits")}
            </ConfirmButton>
          </div>
        )}
      </form>
      <section className="ux-block ux-danger" aria-label={t("Sperren und Löschen", "Blocking and deleting")}>
        <PanelRow
          label={u.disabled ? t("Konto entsperren", "Unblock account") : t("Konto sperren", "Block account")}
          hint={u.disabled ? t("Die Person kann sich wieder anmelden.", "The person can sign in again.") : t("Beendet alle Sitzungen, lässt sich rückgängig machen.", "Ends all sessions, can be undone.")}
        >
          <button type="button" className="button compact" onClick={() => (u.disabled ? void act({ action: "admin.user", userId: u.id, disabled: false }) : onBlock())}>
            {u.disabled ? <LockOpen size={15} aria-hidden /> : <Prohibit size={15} aria-hidden />} {u.disabled ? t("Entsperren", "Unblock") : t("Sperren", "Block||account")}
          </button>
        </PanelRow>
        <PanelRow
          label={t("Konto löschen", "Delete account")}
          hint={u.disabled ? t("Endgültig – vorher siehst du, was mit den Arbeitsbereichen geschieht.", "Permanent – you see first what happens to the workspaces.") : t("Erst möglich, wenn das Konto gesperrt ist.", "Only possible once the account is blocked.")}
        >
          <button
            type="button"
            className="button compact danger"
            disabled={!u.disabled}
            onClick={async () => {
              const result = (await act({ action: "admin.deletePlan", userId: u.id })) as typeof plan;
              if (result) setPlan(result);
            }}
          >
            <Trash size={15} aria-hidden /> {t("Löschen …", "Delete …")}
          </button>
        </PanelRow>
      </section>
      {merging && <MergeDialog user={u} users={data.users} onClose={() => setMerging(false)} onMerged={onClose} />}
      <Modal sheet open={!!plan} onClose={() => !deleting && setPlan(null)} title={t(`${u.name} löschen?`, `Delete ${u.name}?`)}>
        {plan && (
          <div className="delete-account">
            <p>{t("Das lässt sich nicht rückgängig machen.", "This cannot be undone.")}</p>
            <ul>
              <li>
                {t(
                  "Name, E-Mail-Adresse, Passwort, Passkeys, Sitzungen und persönliche Einstellungen werden gelöscht.",
                  "Name, e-mail address, password, passkeys, sessions and personal settings are deleted.",
                )}
              </li>
              {plan.removed.length > 0 && (
                <li>
                  {plan.removed.length === 1
                    ? t(
                        "Dieser Arbeitsbereich hatte nur diese Person als Mitglied und wird mit allen Inhalten gelöscht:",
                        "This workspace had only this person as a member and is deleted with all content:",
                      )
                    : t(
                        "Diese Arbeitsbereiche hatten nur diese Person als Mitglied und werden mit allen Inhalten gelöscht:",
                        "These workspaces had only this person as a member and are deleted with all content:",
                      )}{" "}
                  <strong>{plan.removed.map((w) => w.name).join(", ")}</strong>
                </li>
              )}
              {plan.handedOver.map((w) => (
                <li key={w.name}>{t(`„${w.name}“ bekommt ${w.to} als Eigentümer.`, `“${w.name}” gets ${w.to} as owner.`)}</li>
              ))}
              {plan.kept.map((w) => (
                <li key={w.name}>
                  {w.disabled === 1
                    ? t(`„${w.name}“ bleibt erhalten – 1 gesperrtes Mitglied.`, `“${w.name}” is kept – 1 blocked member.`)
                    : t(`„${w.name}“ bleibt erhalten – ${w.disabled} gesperrte Mitglieder.`, `“${w.name}” is kept – ${w.disabled} blocked members.`)}
                </li>
              ))}
              {plan.privateSpaces > 0 && <li>{plan.privateSpaces === 1 ? t("1 privater Bereich wird gelöscht.", "1 private space is deleted.") : t(`${plan.privateSpaces} private Bereiche werden gelöscht.`, `${plan.privateSpaces} private spaces are deleted.`)}</li>}
              <li>
                {t(
                  "Beiträge in gemeinsamen Arbeitsbereichen (Seiten, Einträge, Kommentare, Dateien) bleiben und erscheinen als „Gelöschtes Konto“.",
                  "Contributions to shared workspaces (pages, records, comments, files) stay and appear as “Deleted account”.",
                )}
              </li>
            </ul>
            <div className="modal-actions">
              <button type="button" className="button" disabled={deleting} onClick={() => setPlan(null)}>
                {t("Abbrechen", "Cancel")}
              </button>
              <button
                type="button"
                className="button danger-solid"
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true);
                  try {
                    if (await act({ action: "admin.deleteUser", userId: u.id })) {
                      setPlan(null);
                      onClose();
                    }
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                {deleting ? t("Löscht …", "Deleting …") : t("Endgültig löschen", "Delete permanently")}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </Modal>
  );
}

const hostOf = (issuer: string) => {
  try {
    return new URL(issuer).host;
  } catch {
    return issuer;
  }
};

// Merging two accounts of one person (#101, lib/account-merge.ts): pick the
// other account and which one stays, see what moves, then merge.
function MergeDialog({ user: u, users, onClose, onMerged }: { user: User; users: User[]; onClose: () => void; onMerged: () => void }) {
  const t = useT();
  const { act, mutate, onError } = useAdminData("base", "people");
  const [query, setQuery] = useState(""),
    [other, setOther] = useState<User | null>(null),
    // false: this account is merged into the other one (and deleted).
    [keepThis, setKeepThis] = useState(false),
    [preview, setPreview] = useState<MergePreview | null>(null),
    [busy, setBusy] = useState(false);
  const needle = query.trim().toLocaleLowerCase();
  const candidates = users
    .filter((x) => x.id !== u.id && (!needle || `${x.name} ${x.email}`.toLocaleLowerCase().includes(needle)))
    // The same address first: the likely duplicates.
    .sort((a, b) => Number(b.email.toLowerCase() === u.email.toLowerCase()) - Number(a.email.toLowerCase() === u.email.toLowerCase()))
    .slice(0, 8);
  const source = other && (keepThis ? other : u),
    target = other && (keepThis ? u : other);
  useEffect(() => {
    setPreview(null);
    if (!source || !target) return;
    let stop = false;
    mutate({ action: "admin.mergePlan", sourceId: source.id, targetId: target.id })
      .then((p) => !stop && setPreview(p as MergePreview))
      .catch((e) => !stop && onError((e as Error).message));
    return () => {
      stop = true;
    };
  }, [source?.id, target?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = preview?.summary;
  const line = (n: number | undefined, one: string, many: (k: number) => string) => (n ? (n === 1 ? one : many(n)) : null);
  const items = s
    ? [
        line(s.workspaces, t("1 Arbeitsbereich (die höhere Rolle bleibt)", "1 workspace (the higher role stays)"), (k) => t(`${k} Arbeitsbereiche (die höhere Rolle bleibt)`, `${k} workspaces (the higher role stays)`)),
        line(s.ownedPages, t("1 eigene Seite", "1 page of their own"), (k) => t(`${k} eigene Seiten`, `${k} pages of their own`)),
        line(s.ownedSpaces, t("1 eigener Bereich", "1 space of their own"), (k) => t(`${k} eigene Bereiche`, `${k} spaces of their own`)),
        line(s.groups, t("1 Gruppe", "1 group"), (k) => t(`${k} Gruppen`, `${k} groups`)),
        line(s.comments, t("1 Kommentar", "1 comment"), (k) => t(`${k} Kommentare`, `${k} comments`)),
        line(s.records, t("1 Eintrag mit dieser Person (Personen-Eigenschaft)", "1 record naming this person (person property)"), (k) => t(`${k} Einträge mit dieser Person (Personen-Eigenschaft)`, `${k} records naming this person (person property)`)),
        line(s.documents, t("1 Dokument mit Erwähnungen", "1 document with mentions"), (k) => t(`${k} Dokumente mit Erwähnungen`, `${k} documents with mentions`)),
        line(s.favorites, t("1 Favorit", "1 favourite"), (k) => t(`${k} Favoriten`, `${k} favourites`)),
        line(s.notifications, t("1 Benachrichtigung", "1 notification"), (k) => t(`${k} Benachrichtigungen`, `${k} notifications`)),
        line(s.identities, t("1 SSO-Konto", "1 SSO identity"), (k) => t(`${k} SSO-Konten`, `${k} SSO identities`)),
        line(s.passkeys, t("1 Passkey", "1 passkey"), (k) => t(`${k} Passkeys`, `${k} passkeys`)),
      ].filter(Boolean)
    : [];
  return (
    <Modal sheet open onClose={() => !busy && onClose()} title={t(`${u.name} zusammenführen`, `Merge ${u.name}`)} className="merge-dialog" wide>
      <div className="merge-accounts">
        {!other ? (
          <>
            <p className="muted">{t("Mit welchem Konto derselben Person?", "With which account of the same person?")}</p>
            <span className="admin-search">
              <MagnifyingGlass size={16} aria-hidden />
              <input type="search" autoFocus aria-label={t("Konto suchen", "Search account")} placeholder={t("Name oder E-Mail suchen …", "Search name or e-mail …")} value={query} onChange={(e) => setQuery(e.target.value)} />
            </span>
            <ul className="merge-candidates">
              {candidates.map((x) => (
                <li key={x.id}>
                  <button type="button" className="merge-candidate" onClick={() => setOther(x)}>
                    <Avatar name={x.name} userId={x.id} />
                    <span className="merge-candidate-text">
                      <strong>{x.name}</strong>
                      <small>{x.email}</small>
                    </span>
                    {x.email.toLowerCase() === u.email.toLowerCase() && <StatusBadge tone="info">{t("Gleiche E-Mail", "Same e-mail")}</StatusBadge>}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <div className="merge-pair">
              <div>
                <small>{t("Wird übernommen und gelöscht", "Taken over and deleted")}</small>
                <strong>{source!.name}</strong>
                <span className="muted">{source!.email}</span>
              </div>
              <button type="button" className="icon-button" aria-label={t("Richtung tauschen", "Swap direction")} title={t("Richtung tauschen", "Swap direction")} onClick={() => setKeepThis(!keepThis)}>
                <ArrowsLeftRight size={18} />
              </button>
              <div>
                <small>{t("Bleibt bestehen", "Stays")}</small>
                <strong>{target!.name}</strong>
                <span className="muted">{target!.email}</span>
              </div>
            </div>
            {!preview ? (
              <p className="muted">{t("Wird geladen …", "Loading …")}</p>
            ) : (
              <>
                <p>{t(`Zu ${target!.name} wechselt:`, `Moving to ${target!.name}:`)}</p>
                <ul className="merge-summary">
                  {items.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                  <li>{t("Alles Weitere: Zuweisungen, Journal, Sammlungen, Seitenleiste, Webhooks, Kalender, Kontakte, Zeiterfassung und Verlauf.", "Everything else: assignments, journal, collections, sidebar, webhooks, calendars, contacts, time tracking and history.")}</li>
                </ul>
                <ul className="merge-notes">
                  <li>{t(`${source!.name} wird überall abgemeldet; das Konto wird danach gelöscht.`, `${source!.name} is signed out everywhere; the account is then deleted.`)}</li>
                  {preview.notes.includes("tokens") && <li>{t(`Die ${s?.apiTokens} API-Tokens von ${source!.name} werden widerrufen – Skripte brauchen ein neues Token.`, `The ${s?.apiTokens} API tokens of ${source!.name} are revoked – scripts need a new token.`)}</li>}
                  {preview.notes.includes("password") && <li>{t(`Das Passwort von ${target!.name} bleibt; das von ${source!.name} entfällt.`, `The password of ${target!.name} stays; the one of ${source!.name} goes.`)}</li>}
                  {preview.notes.includes("totp-moved") && <li>{t("Die Authenticator-App wird übernommen; Wiederherstellungscodes bitte neu erzeugen.", "The authenticator app is taken over; please create new recovery codes.")}</li>}
                  {preview.notes.includes("totp-dropped") && <li>{t(`Die Authenticator-App von ${source!.name} entfällt; die von ${target!.name} bleibt.`, `The authenticator app of ${source!.name} goes; the one of ${target!.name} stays.`)}</li>}
                  {preview.notes.includes("e2ee") && <li>{t(`Beide haben Schlüssel für Ende-zu-Ende-Verschlüsselung: die von ${target!.name} bleiben; verschlüsselte Bereiche nur von ${source!.name} müssen neu freigegeben werden.`, `Both have end-to-end encryption keys: those of ${target!.name} stay; encrypted spaces only ${source!.name} had must be shared again.`)}</li>}
                </ul>
              </>
            )}
          </>
        )}
        <div className="modal-actions">
          {other && (
            <button type="button" className="button" disabled={busy} onClick={() => setOther(null)}>
              {t("Anderes Konto wählen", "Choose another account")}
            </button>
          )}
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          {other && (
            <button
              type="button"
              className="button danger-solid"
              disabled={busy || !preview}
              onClick={async () => {
                setBusy(true);
                try {
                  if (await act({ action: "admin.mergeUsers", sourceId: source!.id, targetId: target!.id })) {
                    onClose();
                    onMerged();
                  }
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? t("Führt zusammen …", "Merging …") : t("Endgültig zusammenführen", "Merge permanently")}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
