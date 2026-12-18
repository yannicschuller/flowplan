"use client";
// The inbox: notifications by day and, within a day, by group (what
// asks for something first), compact rows with the person or the type,
// similar ones collapsed, the action that fits as a button, read/unread and
// remove on hover (one ⋯ menu by touch), and older ones page by page.
import { formatDateTime } from "@/modules/ui/clock";
import { formatDateValueHere, meetingWhenHere } from "@/modules/ui/clock-date";
import { useClockVersion } from "@/modules/ui/use-clock";
import { Fragment, useRef, useState } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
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
import { api, Avatar, friendlyError } from "@/modules/ui/ui/ui";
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

type Note = Bootstrap["notifications"][number];
type Item = { n: Note; line: NotificationLine; unread: boolean; date: Date };
type Day = "today" | "yesterday" | "week" | "older";
const DAYS: Day[] = ["today", "yesterday", "week", "older"];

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
// by touch (hover-none) the ⋯ menu instead. In a main area of 640px and
// below (inbox-narrow) the text takes two lines and the action goes below.
const ITEM =
  "group relative flex items-center gap-1 border-none rounded-control hover:bg-hover focus-within:bg-hover touch-hover:bg-transparent touch-hover:bg-position-[0_0] inbox-narrow:flex-wrap inbox-narrow:items-start";
const ROW =
  "flex flex-1 min-w-0 items-center gap-2.75 pt-2 pr-2.5 pb-2 pl-1 border-none rounded-control text-left [font-size:inherit] inbox-narrow:items-start inbox-narrow:flex-wrap inbox-narrow:gap-x-2.5 inbox-narrow:gap-y-0.5 inbox-narrow:basis-[calc(100%-3.25rem)]";
const DOT = "inbox-dot flex-none size-2 ml-0.5 rounded-[50%] inbox-narrow:mt-3.25";
const TIME =
  "flex-none text-muted-foreground text-sm whitespace-nowrap tabular-nums group-hover:hidden hover-hover:group-focus-within:hidden inbox-narrow:text-xs inbox-narrow:order-last inbox-narrow:basis-full inbox-narrow:pl-16";
const TEXT = "flex-1 min-w-0 flex flex-col gap-px";
const LINE =
  "inbox-line text-md-plus text-secondary-text overflow-hidden text-ellipsis whitespace-nowrap [&_strong]:text-foreground inbox-narrow:whitespace-normal inbox-narrow:line-clamp-2 inbox-narrow:leading-[1.4]";
const PLACE = "text-muted-foreground";
const DETAIL = "inbox-detail block text-sm-plus text-muted-foreground overflow-hidden text-ellipsis whitespace-nowrap";
const CARET = "text-muted-foreground flex-none";
const TOOLS = "hidden gap-0.5 pr-1.5 group-hover:flex hover-hover:group-focus-within:flex";
// The face: the person (an avatar of a fixed size, #639) or the type, tinted by its group.
const FACE =
  "relative flex-none inline-flex size-8.5 items-center justify-center rounded-[50%] [&_.avatar]:size-8.5 [&_.avatar]:text-[0.75rem]";
// A micro badge on the face (fixed on phones too, #639): the type, or how many.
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
const CTA =
  "flex-none flex items-center gap-1.5 inbox-narrow:order-3 inbox-narrow:basis-full inbox-narrow:-mt-0.5 inbox-narrow:pt-0 inbox-narrow:pr-0 inbox-narrow:pb-2 inbox-narrow:pl-17 pointer-coarse:[&>button]:min-h-11";
// The filter (All, Unread) and its count (a badge of a fixed size, #639).
const FILTER =
  "inline-flex gap-1.5 items-center min-h-8 px-2.5 py-1 rounded-control text-base text-secondary-text hover-any:not-aria-checked:bg-hover hover-any:text-foreground aria-checked:bg-surface aria-checked:text-foreground aria-checked:font-semibold pointer-coarse:min-h-11";
const COUNT =
  "inbox-count inline-flex min-w-4.5 h-4.5 px-1.25 rounded-control items-center justify-center text-[0.6875rem] font-semibold bg-hover text-secondary-text";

const iconOf = (line: NotificationLine) => (line.subtype && subtypeIcon.get(line.subtype)) || categoryIcon[line.category] || Bell;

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
  const shown = items.filter((i) => filter === "all" || i.unread);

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
    const face = (
      <span className={cn(FACE, toneOf(i.line.category, i.line.severity))} data-category={i.line.category} data-severity={i.line.severity}>
        {i.line.actor ? <Avatar name={i.line.actor.name} userId={i.line.actor.id} /> : <Glyph size={17} weight="bold" aria-hidden />}
        {i.line.actor && (
          <span className={cn("inbox-face-badge", BADGE, toneOf(i.line.category))} data-category={i.line.category} aria-hidden>
            <Glyph size={10} weight="bold" />
          </span>
        )}
      </span>
    );
    const time = (
      <time className={TIME} dateTime={i.date.toISOString()} title={formatDateTime(i.date, undefined)}>
        {relativeTime(i.n.created_at, now, props.locale)}
      </time>
    );
    const severity = i.line.severity && (
      <span className={cn(SEVERITY, i.line.severity === "critical" ? CRITICAL_TONE : WARN_TONE)} data-severity={i.line.severity}>
        {i.line.severity === "critical" ? t("Kritisch", "Critical") : t("Warnung", "Warning")}
      </span>
    );
    const text = (
      <span className={TEXT}>
        <span className={cn(LINE, i.unread ? "[&_strong]:font-semibold" : "[&_strong]:font-medium")}>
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
      <li key={i.n.id} className={cn("notification-item", ITEM, i.unread && "unread", nested && "ml-7 inbox-narrow:ml-3.5")} data-notification={i.n.id}>
        {i.n.markup ? (
          // A formatted message (#330) has its own links and person chips –
          // no controls inside a button: the row opens on a click beside
          // them, the arrow is the button.
          <div
            className={cn("notification-row", ROW, "cursor-pointer")}
            data-notification-formatted
            onClick={(e) => {
              if (!(e.target instanceof Element) || e.target.closest("a, button, [data-mention], .math-inline") || window.getSelection()?.toString()) return;
              open(i);
            }}
          >
            <span className={cn(DOT, i.unread && "bg-primary")} aria-hidden="true" />
            {i.unread && <span className="sr-only">{t("Ungelesen", "Unread")}</span>}
            {face}
            <span className={TEXT}>
              <span className={cn(LINE, "whitespace-normal text-foreground", i.unread ? "[&_strong]:font-semibold" : "[&_strong]:font-medium")}>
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
            <span className={cn(DOT, i.unread && "bg-primary")} aria-hidden="true" />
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
            className={cn(CTA, !(workspace || i.line.subtype === "approval" || i.line.subtype === "incident") && "inbox-narrow:hidden")}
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
          <button type="button" className="icon-button" aria-label={removeLabel(i)} title={t("Entfernen", "Remove")} onClick={() => change([i], "delete")}>
            <Trash aria-hidden />
          </button>
        </span>
        {/* The shared dropdown (as the page's ⋯ menu): arrow keys, Home/End,
            Escape back to ⋯, its own layer above the rows (#697). */}
        <Dropdown.Root open={menu === i.n.id} onOpenChange={(open) => setMenu(open ? i.n.id : null)}>
          <Dropdown.Trigger className="icon-button inbox-more hidden hover-none:inline-flex hover-none:flex-none hover-none:mr-0.5 inbox-narrow:mt-1 pointer-coarse:size-11" aria-label={t(`Aktionen: ${lineText(i.line)}`, `Actions: ${lineText(i.line)}`)}>
            <DotsThree weight="bold" aria-hidden />
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content
              className="dropdown"
              align="end"
              loop
              collisionPadding={safeCollisionPadding()}
              // Tab leaves the menu (Radix keeps the focus in it otherwise).
              onKeyDown={(e) => e.key === "Tab" && (e.preventDefault(), setMenu(null))}
            >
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
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
      </li>
    );
  };

  // Similar ones of a day and group as one row that opens.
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
          <button type="button" className={cn("notification-row", ROW)} aria-expanded={isOpen} onClick={toggle}>
            <span className={cn(DOT, unread > 0 && "bg-primary")} aria-hidden="true" />
            {unread > 0 && <span className="sr-only">{t(`${unread} ungelesen`, `${unread} unread`)}</span>}
            <span className={cn(FACE, toneOf(first.line.category, severity))} data-category={first.line.category} data-severity={severity}>
              <Glyph size={17} weight="bold" aria-hidden />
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
            <time className={TIME} dateTime={first.date.toISOString()}>{relativeTime(first.n.created_at, now, props.locale)}</time>
            {isOpen ? <CaretDown className={CARET} aria-hidden /> : <CaretRight className={CARET} aria-hidden />}
          </button>
          <span className={cn(TOOLS, "group-focus-within:flex hover-none:flex inbox-narrow:pl-17 pointer-coarse:[&>button]:size-11")}>
            {unread > 0 && (
              <button type="button" className="icon-button" aria-label={t("Alle davon als gelesen markieren", "Mark all of these as read")} title={t("Alle davon als gelesen markieren", "Mark all of these as read")} onClick={() => change(list, "read")}>
                <Checks aria-hidden />
              </button>
            )}
            <button type="button" className="icon-button" aria-label={t("Alle davon entfernen", "Remove all of these")} title={t("Alle davon entfernen", "Remove all of these")} onClick={() => change(list, "delete")}>
              <Trash aria-hidden />
            </button>
          </span>
        </li>
        {isOpen && list.map((i) => row(i, true))}
      </Fragment>
    );
  };

  const dayLabel = (d: Day) =>
    ({ today: t("Heute", "Today"), yesterday: t("Gestern", "Yesterday"), week: t("Diese Woche", "This week"), older: t("Älter", "Older") })[d];
  const unreadTotal = Math.max(props.unread, items.filter((i) => i.unread).length);

  return (
    <div className="inbox inbox-tints max-w-215">
      <header className="flex items-center justify-between gap-x-4 gap-y-3 flex-wrap mb-5">
        <h1 className="m-0 text-[1.75rem] leading-[1.2] inbox-narrow:text-[1.5rem]">{t("Posteingang", "Inbox")}</h1>
        <div className="flex gap-2 items-center flex-wrap inbox-narrow:w-full inbox-narrow:justify-between">
          <div className="inline-flex gap-0.5" role="radiogroup" aria-label={t("Benachrichtigungen filtern", "Filter notifications")}>
            <button type="button" role="radio" aria-checked={filter === "all"} className={FILTER} onClick={() => setFilter("all")}>
              {t("Alle", "All")}
            </button>
            <button type="button" role="radio" aria-checked={filter === "unread"} className={FILTER} onClick={() => setFilter("unread")}>
              {t("Ungelesen", "Unread")} <span className={COUNT}>{unreadTotal}</span>
            </button>
          </div>
          {unreadTotal > 0 && (
            <button type="button" className="button compact border-transparent bg-transparent text-secondary-text hover-any:bg-hover hover-any:text-foreground pointer-coarse:min-h-11" disabled={loading || markingAll} onClick={markAll}>
              <Checks aria-hidden />
              {t("Alle als gelesen markieren", "Mark all as read")}
            </button>
          )}
        </div>
      </header>
      {commandError && <p role="alert">{commandError}</p>}
      {groupBy(shown, (i) => dayOf(i.date, now), DAYS).map(([day, list]) => (
        <section key={day} className="[&+&]:mt-6.5" aria-labelledby={`inbox-day-${day}`}>
          <h2 id={`inbox-day-${day}`} className="mx-0 mt-0 mb-1.5 pb-1.5 border-b border-b-border text-md font-semibold">{dayLabel(day)}</h2>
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
              <div key={category}>
                <h3 id={`inbox-${day}-${category}`} className="flex items-center gap-1.5 mx-0 mt-3 mb-0.5 pl-2.5 text-sm font-medium text-muted-foreground">
                  <Glyph size={13} weight="bold" aria-hidden />
                  {categoryLabel(category, t)}
                </h3>
                <ul className="m-0 p-0 list-none" aria-labelledby={`inbox-day-${day} inbox-${day}-${category}`}>
                  {clusters.map((c) => (c.length > 1 ? cluster(c) : row(c[0])))}
                </ul>
              </div>
            );
          })}
        </section>
      ))}
      {filter === "unread" && !!items.length && !items.some((i) => i.unread) && (
        <p className="muted mx-2.5 my-4">{t("Keine ungelesenen Benachrichtigungen.", "No unread notifications.")}</p>
      )}
      {!items.length && (
        <div className="empty-state text-center items-center">
          <Bell size={38} />
          <h3>{t("Du bist auf dem Laufenden", "You are all caught up")}</h3>
          <p>{t("Erwähnungen, Kommentare, Aufgaben und Freigaben erscheinen hier.", "Mentions, comments, tasks and shares appear here.")}</p>
        </div>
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
  );
}
