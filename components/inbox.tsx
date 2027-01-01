"use client";
// The inbox: notifications by day and, within a day, by group (what
// asks for something first), compact rows with the person or the type,
// similar ones collapsed, the action that fits as a button, read/unread and
// remove on hover (one ⋯ menu by touch), and older ones page by page.
import { formatDateTime } from "@/lib/clock";
import { formatDateValueHere, meetingWhenHere } from "@/lib/clock-date";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useClockVersion } from "@/lib/use-clock";
import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "./menu-sheet";
import {
  Alarm,
  ArrowRight,
  At,
  Bell,
  BellSlash,
  CalendarBlank,
  CalendarCheck,
  CaretDown,
  CaretRight,
  ChatCircle,
  CheckSquare,
  Checks,
  DotsThree,
  EnvelopeSimple,
  EnvelopeSimpleOpen,
  PencilSimple,
  ShareNetwork,
  ShieldWarning,
  Stamp,
  Trash,
  UserPlus,
  Wrench,
  type Icon,
} from "@phosphor-icons/react";
import { api, Avatar } from "./ui";
import { confirmDanger } from "./confirm-dialog";
import { choiceKeys } from "./choice-keys";
import { EmptyState } from "./ui-kit";
import { safeCollisionPadding } from "./safe-area";
import { useT } from "./i18n";
import { NotificationText } from "./notification-text";
import { relativeTime } from "./home/format";
import { serverMessage } from "@/lib/server-message";
import { categoryLabel, notificationActionLabel, notificationLine, notificationParams, notificationSwitchOff, similarKey, type NotificationLine } from "@/lib/notification-display";
import { notificationCategories, type NotificationCategory } from "@/lib/notification-kinds";
import type { Locale } from "@/lib/i18n";
import type { Bootstrap } from "@/lib/types";
import { PullToRefresh } from "./pull-to-refresh-lazy";
import { useNextRow } from "./focus-after";

type Note = Bootstrap["notifications"][number];
type Item = { n: Note; line: NotificationLine; unread: boolean; date: Date };
type Day = "today" | "yesterday" | "week" | "older";
const DAYS: Day[] = ["today", "yesterday", "week", "older"];

const subtypeIcon: Partial<Record<string, Icon>> = {
  mention: At,
  record_mention: At,
  comment_mention: At,
  comment: ChatCircle,
  comment_text: ChatCircle,
  comment_reply: ChatCircle,
  assignment: CheckSquare,
  // A due date, not a tick and not a reminder's alarm clock (#1040).
  task_due: CalendarCheck,
  share: ShareNetwork,
  workspace_added: UserPlus,
  date_reminder: Alarm,
  approval: Stamp,
  incident: ShieldWarning,
  change: PencilSimple,
};
const categoryIcon: Record<NotificationCategory, Icon> = {
  mention: At,
  comment: ChatCircle,
  task: CheckSquare,
  share: Stamp,
  meeting: CalendarBlank,
  security: ShieldWarning,
  system: Wrench,
};
const iconOf = (line: NotificationLine) => (line.subtype && subtypeIcon[line.subtype]) || categoryIcon[line.category] || Bell;

const parseTime = (value: string) => new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value.replace(" ", "T") + "Z");
function dayOf(date: Date, now: number): Day {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const diff = (start.getTime() - date.getTime()) / 86_400_000;
  if (diff <= 0) return "today";
  if (diff <= 1) return "yesterday";
  if (diff <= 6) return "week";
  return "older";
}
function groupBy<K extends string>(items: Item[], key: (i: Item) => K, order: readonly K[]) {
  const map = new Map<K, Item[]>();
  for (const i of items) map.set(key(i), [...(map.get(key(i)) || []), i]);
  return order.filter((k) => map.has(k)).map((k) => [k, map.get(k)!] as const);
}
// The line as one text: names of buttons, the formatted row's open button.
const lineText = (line: NotificationLine) =>
  [line.actor ? `${line.actor.name} ${line.title}` : line.title, line.place].filter(Boolean).join(" · ");

export type InboxProps = {
  notifications: Note[];
  more: boolean;
  unread: number;
  members: Bootstrap["members"];
  workspaces: Bootstrap["workspaces"];
  clock: number | null;
  locale: Locale;
  act: (b: Record<string, unknown>) => Promise<unknown>;
  onOpen: (n: Note) => void;
  // Added to a workspace (#320): open it, or leave it.
  onWorkspace: (n: Note, workspaceId: string, hash?: string) => void;
  // Pull to refresh on phones (#1354): loads the notifications again.
  onRefresh?: () => Promise<unknown>;
};

export function Inbox(props: InboxProps) {
  const t = useT();
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [menu, setMenu] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // Older pages (GET /api/notifications/inbox), kept here; changes to them
  // are applied here too, as the bootstrap's are by the app.
  const [older, setOlder] = useState<Note[]>([]);
  const [olderMore, setOlderMore] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const now = props.clock ?? Date.now();
  const all = useMemo(() => {
    const seen = new Set(props.notifications.map((n) => n.id));
    return [...props.notifications, ...older.filter((n) => !seen.has(n.id))];
  }, [props.notifications, older]);
  // A date reminder's date follows the clock (#1157).
  const clockVersion = useClockVersion();
  const items: Item[] = useMemo(
    () => all.map((n) => ({ n, line: notificationLine(n, t, props.members, serverMessage, formatDateValueHere, meetingWhenHere), unread: !n.read_at, date: parseTime(n.created_at) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- clockVersion: re-render when the clock changes
    [all, t, props.members, clockVersion],
  );
  const more = olderMore ?? props.more;
  const shown = items.filter((i) => filter === "all" || i.unread);

  const patchOlder = (ids: Set<string>, op: "read" | "unread" | "delete") =>
    setOlder((list) =>
      op === "delete"
        ? list.filter((n) => !ids.has(n.id))
        : list.map((n) => (ids.has(n.id) ? { ...n, read_at: op === "read" ? n.read_at || new Date().toISOString() : null } : n)),
    );
  // The button that removed a row goes with it: on to the next one.
  const root = useRef<HTMLDivElement>(null);
  const leave = useNextRow(() => root.current?.querySelectorAll("button.notification-row, .notification-open"));
  // One or several at once: one command (notification.bulk).
  const change = (list: Item[], op: "read" | "unread" | "delete") => {
    const target = op === "read" ? list.filter((i) => i.unread) : op === "unread" ? list.filter((i) => !i.unread) : list;
    if (!target.length) return;
    const ids = target.map((i) => i.n.id);
    if (op === "delete" || filter === "unread")
      leave(root.current?.querySelector(list.length > 1 ? `[data-cluster="${list[0].n.id}"]` : `[data-notification="${ids[0]}"]`));
    patchOlder(new Set(ids), op);
    void props.act(
      ids.length === 1 && op !== "delete"
        ? { action: "notification.mark", notificationId: ids[0], read: op === "read" }
        : ids.length === 1
          ? { action: "notification.delete", notificationId: ids[0] }
          : { action: "notification.bulk", notificationIds: ids, op },
    );
  };
  // A whole group goes for good with one press: asked. A single one does not
  // ask, what it tells about is still there.
  const removeAll = async (list: Item[]) => {
    if (await confirmDanger(t(`${list.length} Benachrichtigungen entfernen? Sie lassen sich nicht wiederherstellen.`, `Remove ${list.length} notifications? They can't be restored.`), t("Entfernen", "Remove"))) change(list, "delete");
  };
  const open = (i: Item) => {
    if (i.unread) patchOlder(new Set([i.n.id]), "read");
    props.onOpen(i.n);
  };
  const markAll = () => {
    setOlder((list) => list.map((n) => (n.read_at ? n : { ...n, read_at: new Date().toISOString() })));
    void props.act({ action: "notification.read" });
  };
  const loadMore = async () => {
    const last = all[all.length - 1];
    if (!last || loading) return;
    setLoading(true);
    setError(false);
    try {
      const page = await api<{ notifications: Note[]; more: boolean }>(`/api/notifications/inbox?before=${encodeURIComponent(last.id)}`);
      setOlder((list) => [...list, ...page.notifications]);
      setOlderMore(page.more);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  const markLabel = (i: Item) => (i.unread ? t("Als gelesen markieren", "Mark as read") : t("Als ungelesen markieren", "Mark as unread"));
  const removeLabel = (i: Item) => t(`Benachrichtigung entfernen: ${lineText(i.line)}`, `Remove notification: ${lineText(i.line)}`);

  // The ⋯ of a row, single or grouped: the shared dropdown (as the page's ⋯
  // menu): arrow keys, Home/End, Escape back to ⋯, its own layer above the
  // rows (#697).
  const moreMenu = (id: string, name: string, items: ReactNode) => (
    <Dropdown.Root open={menu === id} onOpenChange={(open) => setMenu(open ? id : null)}>
      <Dropdown.Trigger className="icon-button inbox-more" aria-label={t(`Aktionen: ${name}`, `Actions: ${name}`)}>
        <DotsThree weight="bold" aria-hidden />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent
          className="dropdown inbox-menu"
          align="end"
          loop
          collisionPadding={safeCollisionPadding()}
          // Tab leaves the menu (Radix keeps the focus in it otherwise).
          onKeyDown={(e) => e.key === "Tab" && (e.preventDefault(), setMenu(null))}
        >
          {items}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );

  const row = (i: Item, nested = false) => {
    const Glyph = iconOf(i.line);
    const action = notificationActionLabel(i.line, t);
    // "Heute fällig" (#1040): where to switch it off, next to its button.
    const switchOff = notificationSwitchOff(i.line, t);
    // Filled only where something waits for you: an approval, an incident.
    const added = /^workspace:([0-9a-f-]{36})$/i.exec(i.n.link || "")?.[1];
    const workspace = added ? props.workspaces.find((w) => w.id === added) : undefined;
    // Someone asks for access for a person (#528): decided right here.
    const request = i.line.subtype === "share_request" && i.n.page_id ? notificationParams(i.n).email : undefined;
    const decide = (decision: "approve" | "decline") => {
      leave(root.current?.querySelector(`[data-notification="${i.n.id}"]`));
      void props.act({ action: "share.request.decide", pageId: i.n.page_id, email: request, decision }).then((done) => done && patchOlder(new Set([i.n.id]), "delete"));
    };
    const face = (
      <span className="inbox-face" data-category={i.line.category} data-severity={i.line.severity}>
        {i.line.actor ? <Avatar name={i.line.actor.name} userId={i.line.actor.id} /> : <Glyph size={17} weight="bold" aria-hidden />}
        {i.line.actor && (
          <span className="inbox-face-badge" data-category={i.line.category} aria-hidden>
            <Glyph size={10} weight="bold" />
          </span>
        )}
      </span>
    );
    const time = (
      <time dateTime={i.date.toISOString()} title={formatDateTime(i.date, LOCALE_TAG)}>
        {relativeTime(i.n.created_at, now, props.locale)}
      </time>
    );
    const severity = i.line.severity && (
      <span className="inbox-severity" data-severity={i.line.severity}>
        {i.line.severity === "critical" ? t("Kritisch", "Critical") : t("Warnung", "Warning")}
      </span>
    );
    const text = (
      <span className="inbox-text">
        <span className="inbox-line">
          {i.line.plain ? (
            <span className="inbox-plain">{i.line.title}</span>
          ) : i.line.actor ? (
            <>
              <strong>{i.line.actor.name}</strong> {i.line.title}
            </>
          ) : (
            <strong>{i.line.title}</strong>
          )}
          {/* The dot stays with the title: a wrapped line never starts with it. */}
          {i.line.place && <span className="inbox-place">{"\u00a0"}· {i.line.place}</span>}
        </span>
        {(i.line.detail || severity) && (
          <span className="inbox-detail">
            {severity}
            {i.line.detail}
          </span>
        )}
      </span>
    );
    return (
      <li key={i.n.id} className={`notification-item${i.unread ? " unread" : ""}${nested ? " nested" : ""}`} data-notification={i.n.id}>
        {i.n.markup ? (
          // A formatted message (#330) has its own links and person chips –
          // no controls inside a button: the row opens on a click beside
          // them, the arrow is the button.
          <div
            className="notification-row formatted"
            data-notification-formatted
            onClick={(e) => {
              if ((e.target as Element).closest("a, button, [data-mention], .math-inline") || window.getSelection()?.toString()) return;
              open(i);
            }}
          >
            <span className="inbox-dot" aria-hidden="true" />
            {i.unread && <span className="sr-only">{t("Ungelesen", "Unread")}</span>}
            {face}
            <span className="inbox-text">
              <span className="inbox-line formatted">
                <NotificationText value={i.n.markup} members={props.members} />
              </span>
            </span>
            {time}
            <button type="button" className="icon-button notification-open" aria-label={t(`Öffnen: ${i.n.body}`, `Open: ${i.n.body}`)} onClick={() => open(i)}>
              <ArrowRight aria-hidden />
            </button>
          </div>
        ) : (
          <button type="button" className="notification-row" onClick={() => open(i)}>
            <span className="inbox-dot" aria-hidden="true" />
            {i.unread && <span className="sr-only">{t("Ungelesen", "Unread")}</span>}
            {face}
            {text}
            {time}
          </button>
        )}
        {request ? (
          <span className="inbox-cta" data-urgent="">
            <button type="button" className={`button compact${i.unread ? " primary" : ""}`} data-share-request="approve" aria-label={t(`Zugang für ${request} genehmigen`, `Approve access for ${request}`)} onClick={() => decide("approve")}>
              {t("Genehmigen", "Approve")}
            </button>
            <button type="button" className="button compact" data-share-request="decline" aria-label={t(`Anfrage für ${request} ablehnen`, `Decline the request for ${request}`)} onClick={() => decide("decline")}>
              {t("Ablehnen", "Decline")}
            </button>
          </span>
        ) : (action || workspace) && (
          // On a phone only what waits for you keeps its button; the row and its ⋯ menu open the rest.
          <span className="inbox-cta" data-urgent={workspace || i.line.subtype === "approval" || i.line.subtype === "incident" ? "" : undefined}>
            {workspace ? (
              <>
                <button type="button" className="button compact" data-notification-open onClick={() => props.onWorkspace(i.n, workspace.id)}>
                  {t("Öffnen", "Open")}
                </button>
                <button type="button" className="button compact" data-notification-leave aria-label={t(`„${workspace.name}“ verlassen`, `Leave “${workspace.name}”`)} onClick={() => props.onWorkspace(i.n, workspace.id, "settings/workspace/danger")}>
                  {t("Verlassen", "Leave")}
                </button>
              </>
            ) : (
              <>
                <button type="button" className={`button compact${i.unread && (i.line.subtype === "approval" || i.line.subtype === "incident") ? " primary" : ""}`} aria-label={`${action}: ${lineText(i.line)}`} onClick={() => open(i)}>
                  {action}
                </button>
                {switchOff && (
                  <a className="icon-button" href={switchOff.href} aria-label={switchOff.label} title={switchOff.label} data-notification-switch-off>
                    <BellSlash aria-hidden />
                  </a>
                )}
              </>
            )}
          </span>
        )}
        <span className="inbox-tools">
          <button type="button" className="icon-button" aria-label={markLabel(i)} title={markLabel(i)} onClick={() => change([i], i.unread ? "read" : "unread")}>
            {i.unread ? <EnvelopeSimpleOpen aria-hidden /> : <EnvelopeSimple aria-hidden />}
          </button>
          <button type="button" className="icon-button" aria-label={removeLabel(i)} title={t("Entfernen", "Remove")} onClick={() => change([i], "delete")}>
            <Trash aria-hidden />
          </button>
        </span>
        {moreMenu(i.n.id, lineText(i.line), (
          <>
            <Dropdown.Item className="dropdown-item" onSelect={() => open(i)}>
              <ArrowRight aria-hidden /> {action || t("Öffnen", "Open")}
            </Dropdown.Item>
            <Dropdown.Item className="dropdown-item" onSelect={() => change([i], i.unread ? "read" : "unread")}>
              {i.unread ? <EnvelopeSimpleOpen aria-hidden /> : <EnvelopeSimple aria-hidden />} {markLabel(i)}
            </Dropdown.Item>
            <Dropdown.Item className="dropdown-item" onSelect={() => change([i], "delete")}>
              <Trash aria-hidden /> {t("Entfernen", "Remove")}
            </Dropdown.Item>
            {switchOff && (
              <Dropdown.Item className="dropdown-item" asChild>
                <a href={switchOff.href} data-notification-switch-off>
                  <BellSlash aria-hidden /> {switchOff.label}
                </a>
              </Dropdown.Item>
            )}
          </>
        ))}
      </li>
    );
  };

  // Similar ones of a day and group as one row that opens. `key` is what they
  // have in common, so it stays open when one arrives or goes.
  const cluster = (key: string, list: Item[]) => {
    const first = list[0];
    const isOpen = expanded.has(key);
    const unread = list.filter((i) => i.unread).length;
    const Glyph = iconOf(first.line);
    const toggle = () =>
      setExpanded((s) => {
        const next = new Set(s);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    const title =
      first.line.subtype === "incident"
        ? t(`${list.length} Sicherheitsvorfälle: ${first.line.title}`, `${list.length} security incidents: ${first.line.title}`)
        : first.line.actor
          ? t(`${first.line.actor.name}: ${list.length}× ${first.line.title}`, `${first.line.actor.name}: ${list.length}× ${first.line.title}`)
          : `${list.length}× ${first.line.title}`;
    return (
      <Fragment key={key}>
        <li className={`notification-item inbox-cluster${unread ? " unread" : ""}`} data-cluster={first.n.id}>
          <button type="button" className="notification-row" aria-expanded={isOpen} onClick={toggle}>
            <span className="inbox-dot" aria-hidden="true" />
            {unread > 0 && <span className="sr-only">{t(`${unread} ungelesen`, `${unread} unread`)}</span>}
            <span className="inbox-face" data-category={first.line.category} data-severity={list.some((i) => i.line.severity === "critical") ? "critical" : first.line.severity}>
              <Glyph size={17} weight="bold" aria-hidden />
              <span className="inbox-stack" aria-hidden>
                {list.length}
              </span>
            </span>
            <span className="inbox-text">
              <span className="inbox-line">
                <strong>{title}</strong>
                {first.line.place && <span className="inbox-place">{"\u00a0"}· {first.line.place}</span>}
              </span>
              <span className="inbox-detail">
                {first.line.severity && (
                  <span className="inbox-severity" data-severity={list.some((i) => i.line.severity === "critical") ? "critical" : first.line.severity}>
                    {list.some((i) => i.line.severity === "critical") ? t("Kritisch", "Critical") : t("Warnung", "Warning")}
                  </span>
                )}
                {list
                  .map((i) => i.line.detail)
                  .filter(Boolean)
                  .slice(0, 2)
                  .join(" · ")}
              </span>
            </span>
            <time dateTime={first.date.toISOString()}>{relativeTime(first.n.created_at, now, props.locale)}</time>
            {isOpen ? <CaretDown className="inbox-caret" aria-hidden /> : <CaretRight className="inbox-caret" aria-hidden />}
          </button>
          <span className="inbox-tools">
            {unread > 0 && (
              <button type="button" className="icon-button" aria-label={t("Alle davon als gelesen markieren", "Mark all of these as read")} title={t("Alle davon als gelesen markieren", "Mark all of these as read")} onClick={() => change(list, "read")}>
                <Checks aria-hidden />
              </button>
            )}
            <button type="button" className="icon-button" aria-label={t("Alle davon entfernen", "Remove all of these")} title={t("Alle davon entfernen", "Remove all of these")} onClick={() => void removeAll(list)}>
              <Trash aria-hidden />
            </button>
          </span>
          {/* By touch the same ⋯ menu as a single one (#1594). */}
          {moreMenu(`cluster:${key}`, title, (
            <>
              <Dropdown.Item className="dropdown-item" onSelect={toggle}>
                {isOpen ? <CaretDown aria-hidden /> : <CaretRight aria-hidden />} {isOpen ? t("Einklappen", "Collapse") : t("Aufklappen", "Expand")}
              </Dropdown.Item>
              {unread > 0 && (
                <Dropdown.Item className="dropdown-item" onSelect={() => change(list, "read")}>
                  <Checks aria-hidden /> {t("Alle davon als gelesen markieren", "Mark all of these as read")}
                </Dropdown.Item>
              )}
              <Dropdown.Item className="dropdown-item" onSelect={() => void removeAll(list)}>
                <Trash aria-hidden /> {t("Alle davon entfernen", "Remove all of these")}
              </Dropdown.Item>
            </>
          ))}
        </li>
        {isOpen && list.map((i) => row(i, true))}
      </Fragment>
    );
  };

  const dayLabel = (d: Day) =>
    ({ today: t("Heute", "Today"), yesterday: t("Gestern", "Yesterday"), week: t("Diese Woche", "This week"), older: t("Älter", "Older") })[d];
  const unreadTotal = Math.max(props.unread, items.filter((i) => i.unread).length);

  return (
    <div className="inbox" ref={root}>
      {props.onRefresh && <PullToRefresh onRefresh={props.onRefresh} />}
      <header className="inbox-header">
        <div>
          <h1>{t("Posteingang", "Inbox")}</h1>
          <p>{unreadTotal ? t(`${unreadTotal} ungelesen`, `${unreadTotal} unread`) : t("Alles gelesen", "All caught up")}</p>
        </div>
        <div className="inbox-toolbar">
          <div className="inbox-filter" role="radiogroup" aria-label={t("Benachrichtigungen filtern", "Filter notifications")} onKeyDown={choiceKeys}>
            <button type="button" role="radio" aria-checked={filter === "all"} tabIndex={filter === "all" ? 0 : -1} onClick={() => setFilter("all")}>
              {t("Alle", "All")}
            </button>
            <button type="button" role="radio" aria-checked={filter === "unread"} tabIndex={filter === "unread" ? 0 : -1} onClick={() => setFilter("unread")}>
              {t("Ungelesen", "Unread")} <span className="inbox-count">{unreadTotal}</span>
            </button>
          </div>
          {unreadTotal > 0 && (
            <button type="button" className="button compact" onClick={markAll}>
              <Checks aria-hidden />
              {t("Alle als gelesen markieren", "Mark all as read")}
            </button>
          )}
        </div>
      </header>
      {groupBy(shown, (i) => dayOf(i.date, now), DAYS).map(([day, list]) => (
        <section key={day} className="inbox-day" aria-labelledby={`inbox-day-${day}`}>
          <h2 id={`inbox-day-${day}`}>{dayLabel(day)}</h2>
          {groupBy(list, (i) => i.line.category, notificationCategories).map(([category, group]) => {
            const Glyph = categoryIcon[category];
            // Similar ones together, in the order of their newest.
            const clusters: Item[][] = [];
            const byKey = new Map<string, Item[]>();
            for (const i of group) {
              const k = similarKey(i.n, i.line);
              const found = byKey.get(k);
              if (found) found.push(i);
              else {
                const fresh = [i];
                byKey.set(k, fresh);
                clusters.push(fresh);
              }
            }
            return (
              <div key={category} className="inbox-group">
                <h3 id={`inbox-${day}-${category}`}>
                  <Glyph size={13} weight="bold" aria-hidden />
                  {categoryLabel(category, t)}
                </h3>
                <ul aria-labelledby={`inbox-day-${day} inbox-${day}-${category}`}>
                  {clusters.map((c) => (c.length > 1 ? cluster(`${day}:${category}:${similarKey(c[0].n, c[0].line)}`, c) : row(c[0])))}
                </ul>
              </div>
            );
          })}
        </section>
      ))}
      {filter === "unread" && !!items.length && !items.some((i) => i.unread) && (
        <p className="muted inbox-note">{t("Keine ungelesenen Benachrichtigungen.", "No unread notifications.")}</p>
      )}
      {!items.length && (
        <EmptyState
          icon={<Bell />}
          title={t("Du bist auf dem Laufenden", "You are all caught up")}
          text={t("Erwähnungen, Kommentare, Aufgaben und Freigaben erscheinen hier.", "Mentions, comments, tasks and shares appear here.")}
        />
      )}
      {more && !!items.length && (
        <div className="inbox-load">
          <button type="button" className="button" onClick={() => void loadMore()} disabled={loading} aria-busy={loading}>
            {loading ? t("Wird geladen …", "Loading …") : t("Ältere laden", "Load older")}
          </button>
          {error && <p className="muted" role="status">{t("Konnte nicht geladen werden. Bitte noch einmal versuchen.", "Could not load. Please try again.")}</p>}
        </div>
      )}
    </div>
  );
}
