"use client";
// The inbox: notifications by day (Today, Last week, Older) in one list,
// compact rows with the person or the type, similar ones collapsed, the
// action that fits as a button, read/unread, settings and remove on hover
// (one ⋯ menu by touch), and older ones page by page. Its head holds the
// filter (status and type) and a menu of bulk actions as icon buttons. It
// opens as a panel beside the sidebar (modules/app-shell/ui/inbox-panel.tsx);
// the phone shows it as a screen.
import { formatDateTime } from "@/modules/ui/clock";
import { formatDateValueHere, meetingWhenHere } from "@/modules/ui/clock-date";
import { useClockVersion } from "@/modules/ui/use-clock";
import { Fragment, useRef, useState, type ReactNode } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import {
  Alarm,
  ArrowRight,
  At,
  Bell,
  BellSlash,
  CalendarBlank,
  CalendarCheck,
  CaretDoubleLeft,
  CaretDown,
  CaretRight,
  ChatCircle,
  Check,
  CheckSquare,
  Checks,
  DotsThree,
  EnvelopeSimple,
  EnvelopeSimpleOpen,
  Funnel,
  Gear,
  PencilSimple,
  ShareNetwork,
  ShieldWarning,
  Stamp,
  Trash,
  UserPlus,
  Wrench,
  type Icon,
} from "@phosphor-icons/react";
import { api, Avatar, friendlyError } from "@/modules/ui/ui/ui";
import { EmptyState } from "@/modules/ui/ui/ui-kit";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { useT } from "@/modules/i18n/ui/i18n";
import { NotificationText } from "./notification-text";
import { relativeTime } from "@/modules/ui/ui/format";
import { serverMessage } from "@/modules/i18n/server-message";
import { categoryLabel, notificationActionLabel, notificationLine, notificationParams, notificationSwitchOff, similarKey, type NotificationLine } from "@/modules/notifications/notification-display";
import { notificationCategories, type NotificationCategory } from "@/modules/platform/notification-kinds";
import type { Locale } from "@/modules/i18n/i18n";
import type { Bootstrap } from "@/modules/shared/types";
import { cn } from "@/modules/ui/cn";
import { PullToRefresh } from "@/modules/ui/ui/pull-to-refresh-lazy";

type Note = Bootstrap["notifications"][number];
type Item = { n: Note; line: NotificationLine; unread: boolean; date: Date };
type Day = "today" | "week" | "older";
const DAYS: Day[] = ["today", "week", "older"];

const subtypeIcon = new Map<string, Icon>(Object.entries({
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
} satisfies Partial<Record<NonNullable<NotificationLine["subtype"]>, Icon>>));
const categoryIcon = {
  mention: At,
  comment: ChatCircle,
  task: CheckSquare,
  share: Stamp,
  meeting: CalendarBlank,
  security: ShieldWarning,
  system: Wrench,
} satisfies Record<NotificationCategory, Icon>;
// The styles of the inbox (Tailwind, unit U4+; formerly app/inbox.css).
// A row (li, `group`): hover and focus show its tools in place of the time;
// by touch (hover-none) the ⋯ menu instead. With a mouse nothing moves under
// the pointer (#1765): the time keeps its room while the tools stand over it,
// and a row with a control at its end (ASIDE) keeps the room of the tools
// free all the time. Its text takes the full width
// (the panel is 390px wide); the action stands below the text.
const ITEM =
  "group relative flex flex-wrap border-b border-border last:border-b-0 hover:bg-hover focus-within:bg-hover touch-hover:bg-transparent touch-hover:bg-position-[0_0]";
const ROW =
  "flex basis-full min-w-0 items-start gap-2.5 pt-3 pr-3 pb-3 pl-3 border-none text-left [font-size:inherit] hover-none:pr-10 pointer-coarse:pr-14";
const TIME =
  "flex-none pt-0.5 text-muted-foreground text-xs whitespace-nowrap tabular-nums group-hover:invisible hover-hover:group-focus-within:invisible";
const ASIDE = "hover-hover:pr-28";
const TIME_ASIDE = "hover-hover:absolute hover-hover:top-3 hover-hover:right-3";
const TEXT = "flex-1 min-w-0 flex flex-col gap-0.5";
const LINE =
  "inbox-line text-md-plus text-secondary-text line-clamp-2 leading-[1.4] [&_strong]:text-foreground";
const PLACE = "text-muted-foreground";
const DETAIL = "inbox-detail text-sm-plus text-muted-foreground line-clamp-2";
const CARET = "inbox-caret text-muted-foreground flex-none";
const TOOLS =
  "inbox-tools absolute top-1.5 right-2 hidden gap-0.5 rounded-control bg-hover group-hover:flex hover-hover:group-focus-within:flex";
// The face: the person (an avatar of a fixed size, #639) or the type, tinted by its group.
const FACE =
  "relative flex-none inline-flex size-6 items-center justify-center rounded-[50%] [&_.avatar]:size-6 [&_.avatar]:text-[0.625rem]";
// A micro badge on the face (fixed on phones too, #639): how many.
const BADGE =
  "absolute -right-1.25 -bottom-1.25 min-w-4.25 h-4.25 px-0.75 rounded-control inline-flex items-center justify-center border-2 border-background text-[0.59375rem] font-bold group-hover-any:border-hover group-focus-within:border-hover";
const TONES = {
  mention: "text-accent-strong bg-blue-light",
  comment: "text-accent-strong bg-blue-light",
  task: "text-inbox-green bg-inbox-green-bg",
  share: "text-inbox-violet bg-inbox-violet-bg",
  // Meetings (#1121) keep the plain face, as upstream's inbox.css has no tone for them.
  meeting: "text-secondary-text bg-surface",
  security: "text-inbox-amber bg-inbox-amber-bg",
  system: "text-secondary-text bg-surface",
} satisfies Record<NotificationCategory, string>;
const CRITICAL_TONE = "text-inbox-red bg-inbox-red-bg";
const WARN_TONE = "text-inbox-amber bg-inbox-amber-bg";
const toneOf = (category: NotificationCategory, severity?: string) => (severity === "critical" ? CRITICAL_TONE : TONES[category]);
const SEVERITY = "inline-flex items-center mr-1.5 px-1.5 rounded-control text-xs font-bold tracking-[0.03em] uppercase";
const CTA = "flex basis-full flex-none items-center gap-1.5 -mt-1.5 pt-0 pr-3 pb-3 pl-11 pointer-coarse:[&>button]:min-h-11";
// The filter's menu: 250px, rows of the app's menu.
const MENU = "dropdown w-62.5";

// The mark of a chosen entry in the filter's menu: a slot of fixed width, so unchosen ones line up.
const Tick = ({ on }: { on: boolean }) => <span className="inline-flex size-3.5 flex-none">{on && <Check size={14} aria-hidden />}</span>;

const iconOf = (line: NotificationLine) => (line.subtype && subtypeIcon.get(line.subtype)) || categoryIcon[line.category] || Bell;

const parseTime = (value: string) => new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value.replace(" ", "T") + "Z");
function dayOf(date: Date, now: number): Day {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const diff = (start.getTime() - date.getTime()) / 86_400_000;
  if (diff <= 0) return "today";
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

type InboxCommand =
  | { action: "notification.read" }
  | { action: "notification.mark"; notificationId: string; read: boolean }
  | { action: "notification.delete"; notificationId: string }
  | { action: "notification.bulk"; notificationIds: string[]; op: "read" | "unread" | "delete" }
  | { action: "share.request.decide"; pageId: string | null; email?: string; decision: "approve" | "decline" };

export type InboxProps = {
  notifications: Note[];
  more: boolean;
  unread: number;
  members: Bootstrap["members"];
  workspaces: Bootstrap["workspaces"];
  clock: number | null;
  locale: Locale;
  act: (b: InboxCommand) => Promise<object | null>;
  onOpen: (n: Note) => void;
  // Added to a workspace (#320): open it, or leave it.
  onWorkspace: (n: Note, workspaceId: string, hash?: string) => void;
  // As a panel: the head gets its close button and the list scrolls itself.
  onClose?: () => void;
  // Pull to refresh on phones (#1354): loads the notifications again.
  onRefresh?: () => Promise<void>;
};

export function Inbox(props: InboxProps) {
  const t = useT();
  const [status, setStatus] = useState<"all" | "unread">("all");
  const [types, setTypes] = useState<ReadonlySet<NotificationCategory>>(() => new Set(notificationCategories));
  const [menu, setMenu] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // Older pages (GET /api/notifications/inbox), kept here; changes to them
  // are applied here too, as the bootstrap's are by the app.
  const [older, setOlder] = useState<Note[]>([]);
  const [olderMore, setOlderMore] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState(false);
  const [commandError, setCommandError] = useState("");
  const pending = useRef(new Set<string>());
  const paging = useRef(false);
  const now = props.clock ?? Date.now();
  const all = (() => {
    const seen = new Set(props.notifications.map((n) => n.id));
    return [...props.notifications, ...older.filter((n) => !seen.has(n.id))];
  })();
  // A date reminder's date follows the clock (#1157): a change of the clock renders again.
  useClockVersion();
  const items: Item[] = all.map((n) => ({ n, line: notificationLine(n, t, props.members, serverMessage, formatDateValueHere, meetingWhenHere), unread: !n.read_at, date: parseTime(n.created_at) }));
  const more = olderMore ?? props.more;
  const shown = items.filter((i) => (status === "all" || i.unread) && types.has(i.line.category));
  const filtering = status !== "all" || types.size !== notificationCategories.length;

  const patchOlder = (ids: Set<string>, op: "read" | "unread" | "delete") =>
    setOlder((list) =>
      op === "delete"
        ? list.filter((n) => !ids.has(n.id))
        : list.map((n) => (ids.has(n.id) ? { ...n, read_at: op === "read" ? n.read_at || new Date().toISOString() : null } : n)),
    );
  const command = async (ids: string[], body: InboxCommand, apply: () => void) => {
    const active = pending.current;
    const allRows = body.action === "notification.read";
    if (active.has("*") || (allRows && (active.size || paging.current)) || ids.some((id) => active.has(id))) return;
    if (allRows) setMarkingAll(true);
    ids.forEach((id) => active.add(id));
    setCommandError("");
    try {
      if (await props.act(body)) apply();
      else setCommandError(friendlyError(null));
    } catch {
      setCommandError(friendlyError(null));
    }
    ids.forEach((id) => active.delete(id));
    if (allRows) setMarkingAll(false);
  };
  // One or several at once: one command (notification.bulk).
  const change = (list: Item[], op: "read" | "unread" | "delete") => {
    const target = op === "read" ? list.filter((i) => i.unread) : op === "unread" ? list.filter((i) => !i.unread) : list;
    if (!target.length) return;
    const ids = target.map((i) => i.n.id);
    return command(ids,
      ids.length === 1 && op !== "delete"
        ? { action: "notification.mark", notificationId: ids[0], read: op === "read" }
        : ids.length === 1
          ? { action: "notification.delete", notificationId: ids[0] }
          : { action: "notification.bulk", notificationIds: ids, op },
      () => patchOlder(new Set(ids), op),
    );
  };
  const open = (i: Item) => {
    if (i.unread) patchOlder(new Set([i.n.id]), "read");
    props.onOpen(i.n);
  };
  const markAll = () => command(["*"], { action: "notification.read" }, () => {
    setOlder((list) => list.map((n) => (n.read_at ? n : { ...n, read_at: new Date().toISOString() })));
  });
  // "Gelesene entfernen": the loaded ones that are read, in batches the server takes (500).
  const removeRead = async () => {
    const read = shown.filter((i) => !i.unread);
    for (let at = 0; at < read.length; at += 500) await change(read.slice(at, at + 500), "delete");
  };
  const loadMore = async () => {
    const last = all[all.length - 1];
    if (!last || paging.current || pending.current.has("*")) return;
    paging.current = true;
    setLoading(true);
    setError(false);
    try {
      const page = await api<{ notifications: Note[]; more: boolean }>(`/api/notifications/inbox?before=${encodeURIComponent(last.id)}`);
      setOlder((list) => [...list, ...page.notifications]);
      setOlderMore(page.more);
    } catch {
      setError(true);
    }
    paging.current = false;
    setLoading(false);
  };

  const markLabel = (i: Item) => (i.unread ? t("Als gelesen markieren", "Mark as read") : t("Als ungelesen markieren", "Mark as unread"));
  const removeLabel = (i: Item) => t(`Benachrichtigung entfernen: ${lineText(i.line)}`, `Remove notification: ${lineText(i.line)}`);
  const settingsLabel = t("Benachrichtigungseinstellungen", "Notification settings");

  // The ⋯ of a row, single or grouped: the shared dropdown (as the page's ⋯
  // menu): arrow keys, Home/End, Escape back to ⋯, its own layer above the
  // rows (#697).
  const moreMenu = (id: string, name: string, items: ReactNode) => (
    <Dropdown.Root open={menu === id} onOpenChange={(open) => setMenu(open ? id : null)}>
      <Dropdown.Trigger className="icon-button inbox-more absolute top-1.5 right-1.5 hidden hover-none:inline-flex pointer-coarse:size-11" aria-label={t(`Aktionen: ${name}`, `Actions: ${name}`)}>
        <DotsThree weight="bold" aria-hidden />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent
          className="dropdown"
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
    const decide = (decision: "approve" | "decline") =>
      command([i.n.id], { action: "share.request.decide", pageId: i.n.page_id, email: request, decision }, () => patchOlder(new Set([i.n.id]), "delete"));
    // The person's avatar; a row without one shows its type, tinted.
    const face = (
      <span className={cn(FACE, !i.line.actor && toneOf(i.line.category, i.line.severity))} data-category={i.line.category} data-severity={i.line.severity}>
        {i.line.actor ? <Avatar name={i.line.actor.name} userId={i.line.actor.id} /> : <Glyph size={14} weight="bold" aria-hidden />}
      </span>
    );
    const time = (
      <time className={cn(TIME, !!i.n.markup && TIME_ASIDE)} dateTime={i.date.toISOString()} title={formatDateTime(i.date, undefined)}>
        {relativeTime(i.n.created_at, now, props.locale)}
      </time>
    );
    const severity = i.line.severity && (
      <span className={cn(SEVERITY, i.line.severity === "critical" ? CRITICAL_TONE : WARN_TONE)} data-severity={i.line.severity}>
        {i.line.severity === "critical" ? t("Kritisch", "Critical") : t("Warnung", "Warning")}
      </span>
    );
    // Unread is a bold text, not a dot.
    const strong = i.unread ? "[&_strong]:font-semibold" : "[&_strong]:font-medium";
    const text = (
      <span className={TEXT}>
        <span className={cn(LINE, strong)}>
          {i.line.plain ? (
            <span className={cn("text-foreground", i.unread ? "font-semibold" : "font-medium")}>{i.line.title}</span>
          ) : i.line.actor ? (
            <>
              <strong>{i.line.actor.name}</strong> {i.line.title}
            </>
          ) : (
            <strong>{i.line.title}</strong>
          )}
          {i.line.place && <span className={PLACE}> · {i.line.place}</span>}
        </span>
        {(i.line.detail || severity) && (
          <span className={DETAIL}>
            {severity}
            {i.line.detail}
          </span>
        )}
      </span>
    );
    return (
      <li key={i.n.id} className={cn("notification-item", ITEM, i.unread && "unread", nested && "[&_.notification-row]:pl-9")} data-notification={i.n.id}>
        {i.n.markup ? (
          // A formatted message (#330) has its own links and person chips –
          // no controls inside a button: the row opens on a click beside
          // them, the arrow is the button.
          <div
            className={cn("notification-row", ROW, ASIDE, "cursor-pointer")}
            data-notification-formatted
            onClick={(e) => {
              if (!(e.target instanceof Element) || e.target.closest("a, button, [data-mention], .math-inline") || window.getSelection()?.toString()) return;
              open(i);
            }}
          >
            {i.unread && <span className="sr-only">{t("Ungelesen", "Unread")}</span>}
            {face}
            <span className={TEXT}>
              <span className={cn(LINE, "line-clamp-none whitespace-normal text-foreground", strong)}>
                <NotificationText value={i.n.markup} members={props.members} />
              </span>
            </span>
            {time}
            <button type="button" className="icon-button" aria-label={t(`Öffnen: ${i.n.body}`, `Open: ${i.n.body}`)} onClick={() => open(i)}>
              <ArrowRight aria-hidden />
            </button>
          </div>
        ) : (
          <button type="button" className={cn("notification-row", ROW)} onClick={() => open(i)}>
            {i.unread && <span className="sr-only">{t("Ungelesen", "Unread")}</span>}
            {face}
            {text}
            {time}
          </button>
        )}
        {request ? (
          <span className={CTA} data-urgent="">
            <button type="button" className={`button compact${i.unread ? " primary" : ""}`} data-share-request="approve" aria-label={t(`Zugang für ${request} genehmigen`, `Approve access for ${request}`)} onClick={() => decide("approve")}>
              {t("Genehmigen", "Approve")}
            </button>
            <button type="button" className="button compact" data-share-request="decline" aria-label={t(`Anfrage für ${request} ablehnen`, `Decline the request for ${request}`)} onClick={() => decide("decline")}>
              {t("Ablehnen", "Decline")}
            </button>
          </span>
        ) : (action || workspace) && (
          // On a phone only what waits for you keeps its button; the row and its ⋯ menu open the rest.
          <span
            className={cn(CTA, !(workspace || i.line.subtype === "approval" || i.line.subtype === "incident") && "max-phone:hidden")}
            data-urgent={workspace || i.line.subtype === "approval" || i.line.subtype === "incident" ? "" : undefined}
          >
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
        <span className={TOOLS}>
          <button type="button" className="icon-button" aria-label={markLabel(i)} title={markLabel(i)} onClick={() => change([i], i.unread ? "read" : "unread")}>
            {i.unread ? <EnvelopeSimpleOpen aria-hidden /> : <EnvelopeSimple aria-hidden />}
          </button>
          <a className="icon-button" href="#settings/notifications/kinds" aria-label={settingsLabel} title={settingsLabel} data-notification-settings>
            <Gear aria-hidden />
          </a>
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

  // Similar ones of a day as one row that opens.
  const cluster = (list: Item[]) => {
    const first = list[0];
    const key = `${first.n.id}:${list.length}`;
    const isOpen = expanded.has(first.n.id);
    const unread = list.filter((i) => i.unread).length;
    const Glyph = iconOf(first.line);
    const severity = list.some((i) => i.line.severity === "critical") ? "critical" : first.line.severity;
    const toggle = () =>
      setExpanded((s) => {
        const next = new Set(s);
        if (next.has(first.n.id)) next.delete(first.n.id);
        else next.add(first.n.id);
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
        <li className={cn("notification-item inbox-cluster", ITEM, unread && "unread")}>
          <button type="button" className={cn("notification-row", ROW, ASIDE)} aria-expanded={isOpen} onClick={toggle}>
            {unread > 0 && <span className="sr-only">{t(`${unread} ungelesen`, `${unread} unread`)}</span>}
            <span className={cn(FACE, toneOf(first.line.category, severity))} data-category={first.line.category} data-severity={severity}>
              <Glyph size={14} weight="bold" aria-hidden />
              <span className={cn("inbox-stack", BADGE, toneOf(first.line.category, severity))} aria-hidden>
                {list.length}
              </span>
            </span>
            <span className={TEXT}>
              <span className={cn(LINE, unread ? "[&_strong]:font-semibold" : "[&_strong]:font-medium")}>
                <strong>{title}</strong>
                {first.line.place && <span className={PLACE}> · {first.line.place}</span>}
              </span>
              <span className={DETAIL}>
                {first.line.severity && (
                  <span className={cn(SEVERITY, severity === "critical" ? CRITICAL_TONE : WARN_TONE)} data-severity={list.some((i) => i.line.severity === "critical") ? "critical" : first.line.severity}>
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
            <time className={cn(TIME, TIME_ASIDE)} dateTime={first.date.toISOString()}>{relativeTime(first.n.created_at, now, props.locale)}</time>
            {isOpen ? <CaretDown className={CARET} aria-hidden /> : <CaretRight className={CARET} aria-hidden />}
          </button>
          <span className={TOOLS}>
            {unread > 0 && (
              <button type="button" className="icon-button" aria-label={t("Alle davon als gelesen markieren", "Mark all of these as read")} title={t("Alle davon als gelesen markieren", "Mark all of these as read")} onClick={() => change(list, "read")}>
                <Checks aria-hidden />
              </button>
            )}
            <button type="button" className="icon-button" aria-label={t("Alle davon entfernen", "Remove all of these")} title={t("Alle davon entfernen", "Remove all of these")} onClick={() => change(list, "delete")}>
              <Trash aria-hidden />
            </button>
          </span>
          {/* By touch the same ⋯ menu as a single one (#1594). */}
          {moreMenu(`cluster:${first.n.id}`, title, (
            <>
              <Dropdown.Item className="dropdown-item" onSelect={toggle}>
                {isOpen ? <CaretDown aria-hidden /> : <CaretRight aria-hidden />} {isOpen ? t("Einklappen", "Collapse") : t("Aufklappen", "Expand")}
              </Dropdown.Item>
              {unread > 0 && (
                <Dropdown.Item className="dropdown-item" onSelect={() => change(list, "read")}>
                  <Checks aria-hidden /> {t("Alle davon als gelesen markieren", "Mark all of these as read")}
                </Dropdown.Item>
              )}
              <Dropdown.Item className="dropdown-item" onSelect={() => change(list, "delete")}>
                <Trash aria-hidden /> {t("Alle davon entfernen", "Remove all of these")}
              </Dropdown.Item>
            </>
          ))}
        </li>
        {isOpen && list.map((i) => row(i, true))}
      </Fragment>
    );
  };

  const dayLabel = (d: Day) => ({ today: t("Heute", "Today"), week: t("Letzte Woche", "Last week"), older: t("Älter", "Older") })[d];
  const unreadTotal = Math.max(props.unread, items.filter((i) => i.unread).length);
  const toggleType = (category: NotificationCategory) =>
    setTypes((now) => {
      const next = new Set(now);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  const keepOpen = (e: Event) => e.preventDefault();
  const panel = !!props.onClose;

  return (
    <div className={cn("inbox inbox-tints", panel ? "flex h-full min-h-0 flex-col" : "max-w-215")}>
      <header className="flex flex-none items-center gap-0.5 px-3 pt-2.5 pb-1.5">
        <h1 className="m-0 mr-auto text-md-plus font-bold leading-[1.2]">{t("Posteingang", "Inbox")}</h1>
        {props.onClose && (
          <button type="button" className="icon-button pointer-coarse:size-11" aria-label={t("Posteingang schließen", "Close inbox")} title={t("Posteingang schließen", "Close inbox")} onClick={props.onClose}>
            <CaretDoubleLeft aria-hidden />
          </button>
        )}
        <Dropdown.Root modal={false}>
          <Dropdown.Trigger className="icon-button relative pointer-coarse:size-11" aria-label={t("Benachrichtigungen filtern", "Filter notifications")} title={t("Filtern", "Filter")}>
            <Funnel aria-hidden weight={filtering ? "fill" : "regular"} className={filtering ? "text-accent-strong" : undefined} />
            {filtering && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-accent-strong" aria-hidden />}
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent className={MENU} align="end" sideOffset={4} loop collisionPadding={safeCollisionPadding()}>
              <div role="presentation" className="px-2.5 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">{t("Status", "Status")}</div>
              <Dropdown.RadioGroup value={status} onValueChange={(v) => (v === "all" || v === "unread") && setStatus(v)} aria-label={t("Status", "Status")}>
                <Dropdown.RadioItem value="all" className="dropdown-item" onSelect={keepOpen}>
                  {t("Ungelesen und gelesen", "Unread & read")}
                </Dropdown.RadioItem>
                <Dropdown.RadioItem value="unread" className="dropdown-item" onSelect={keepOpen}>
                  {t("Ungelesen", "Unread")} ({unreadTotal})
                </Dropdown.RadioItem>
              </Dropdown.RadioGroup>
              <Dropdown.Separator className="dropdown-separator" />
              <div role="presentation" className="px-2.5 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">{t("Art", "Type")}</div>
              {notificationCategories.map((category) => {
                const Glyph = categoryIcon[category];
                return (
                  <Dropdown.CheckboxItem key={category} className="dropdown-item" checked={types.has(category)} onCheckedChange={() => toggleType(category)} onSelect={keepOpen}>
                    <Tick on={types.has(category)} />
                    <Glyph aria-hidden />
                    {categoryLabel(category, t)}
                  </Dropdown.CheckboxItem>
                );
              })}
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
        <Dropdown.Root modal={false}>
          <Dropdown.Trigger className="icon-button pointer-coarse:size-11" aria-label={t("Weitere Aktionen", "More actions")} title={t("Weitere Aktionen", "More actions")}>
            <DotsThree weight="bold" aria-hidden />
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent className={MENU} align="end" sideOffset={4} loop collisionPadding={safeCollisionPadding()}>
              <Dropdown.Item className="dropdown-item" disabled={unreadTotal === 0 || loading || markingAll} onSelect={markAll}>
                <Checks aria-hidden /> {t("Alle als gelesen markieren", "Mark all as read")}
              </Dropdown.Item>
              <Dropdown.Item className="dropdown-item" disabled={!shown.some((i) => !i.unread)} onSelect={removeRead}>
                <Trash aria-hidden /> {t("Gelesene entfernen", "Remove read")}
              </Dropdown.Item>
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      </header>
      <div className={cn(panel && "min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6")}>
        {props.onRefresh && <PullToRefresh onRefresh={props.onRefresh} />}
        {commandError && <p role="alert" className="mx-3">{commandError}</p>}
        {groupBy(shown, (i) => dayOf(i.date, now), DAYS).map(([day, list]) => {
          // Similar ones together, in the order of their newest.
          const clusters: Item[][] = [];
          const byKey = new Map<string, Item[]>();
          for (const i of list) {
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
            <section key={day} className="[&+&]:mt-2" aria-labelledby={`inbox-day-${day}`}>
              <h2 id={`inbox-day-${day}`} className="mx-0 mt-0 mb-0 px-3 pt-2 pb-1 text-sm font-medium text-muted-foreground">{dayLabel(day)}</h2>
              <ul className="m-0 p-0 list-none" aria-labelledby={`inbox-day-${day}`}>
                {clusters.map((c) => (c.length > 1 ? cluster(c) : row(c[0])))}
              </ul>
            </section>
          );
        })}
        {!!items.length && !shown.length && (
          <p className="muted mx-3 my-4">
            {status === "unread" && !items.some((i) => i.unread) ? t("Keine ungelesenen Benachrichtigungen.", "No unread notifications.") : t("Keine Benachrichtigungen für diesen Filter.", "No notifications for this filter.")}
          </p>
        )}
        {!items.length && (
          <EmptyState
            size={panel ? "sm" : "md"}
            icon={<Bell />}
            title={t("Du bist auf dem Laufenden", "You are all caught up")}
            text={t("Erwähnungen, Kommentare, Aufgaben und Freigaben erscheinen hier.", "Mentions, comments, tasks and shares appear here.")}
          />
        )}
        {more && !!items.length && (
          <div className="flex flex-col items-center gap-1.5 mt-5.5">
            <button type="button" className="button" onClick={loadMore} disabled={loading || markingAll} aria-busy={loading}>
              {loading ? t("Lädt …", "Loading …") : t("Ältere laden", "Load older")}
            </button>
            {error && <p className="muted" role="status">{t("Konnte nicht geladen werden. Bitte noch einmal versuchen.", "Could not load. Please try again.")}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
