// Live Activities (iOS) updated by push through the relay (PROTOCOL.md §3,
// type "liveactivity"): the focus session and the running timer, whose
// state the instance changes itself (modules/notifications/live-activity-queue.ts marks the
// change; modules/notifications/push.ts calls flushLiveActivities with its queue).
//
// The app draws its activities with expo-widgets, whose ActivityKit content
// state is { name: <the view>, props: <the view's props as a JSON string> }
// (expo-widgets ios/Widgets/WidgetLiveActivity.swift). A push replaces the
// whole state, so it carries every prop the view reads, exactly as the app
// sets them itself (flowplan-app src/activities.ts → focusActivity,
// src/summary.ts → timerProps): the texts in the app's language and time
// zone come from the app (liveActivityLabels, modules/mobile/mobile-devices.ts).
//
// The content state is rendered by iOS and cannot be encrypted, so it passes
// the relay and Apple in plain text. By default it holds only times, the
// phase and the app's own labels – the view's title is the label ("Focus",
// "Time tracking"), the link opens the app's start page. Only with
// MOBILE_PUSH_CONTENT=on does it carry the task's title, database and link.
//
//   FlowplanFocus  { phase, label, title, endsAt, startedAt, untilLabel, stopLabel, url }   (ms)
//   FlowplanTimer  { title, database, start, label, url }                                   (ms)
//
// Without the app's labels (older app versions) only the end of an activity
// is pushed – it disappears at once, so its texts do not matter.
import { z } from "zod";
import { displayTime } from "@/modules/shared/display-date";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { changes, orm } from "@/modules/platform/orm";
import { mobileLiveActivitiesTable } from "@/modules/notifications/db-schema/mobile-live-activities";
import { pushLiveQueueTable } from "@/modules/notifications/db-schema/push-live-queue";
import { deviceIdentity, liveLabelsSchema, openLiveToken, type LiveActivityKind, type LiveLabels } from "./mobile-devices";
import { focusState, runningTimer } from "./mobile-widgets";
import { pushContent, sendBatched, type RelayMessage, type RelayResult, type RelaySender } from "@/modules/notifications/push-relay";
import type { Identity } from "@/modules/shared/types";
import { forEachAsync } from "@/modules/shared/each-async";
import type { ClockHours } from "@/modules/shared/clock-pref";
import { personClockHours } from "@/modules/notifications/user-clock";

const MAX_ATTEMPTS = 5;
const backoff = (attempts: number) => Math.min(600_000, 30_000 * 2 ** attempts);
const seconds = (ms: number) => Math.floor(ms / 1000);
// The relay's limit for a content state is 2 KB (JSON).
const MAX_STATE_BYTES = 1900;

// The views of the app (createLiveActivity names in src/widgets/ios.tsx).
export const LIVE_ACTIVITY_VIEWS = { focus: "FlowplanFocus", timer: "FlowplanTimer" } as const;
// The app's links (src/navigation.ts → appLink).
export const appLink = (path: string) => `flowplan://open?path=${encodeURIComponent(path)}`;
const activityPath = z.string();
const appPath = (url: string) => (activityPath.safeParse(url).success && url.startsWith("/") && !url.startsWith("//") && !/[\\\s]/.test(url) ? url : "/");

export type FocusViewProps = { phase: "focus" | "break"; label: string; title: string; endsAt: number; startedAt: number; untilLabel: string; stopLabel: string; url: string };
export type TimerViewProps = { title: string; database: string; start: number; label: string; url: string };

// What the app's clock() shows (src/activities.ts), in the phone's time
// zone. `hours` is the person's clock (#1276: their setting, else the clock
// their devices last reported); this fork shows 24 hours ("21:05") in
// every case.
const clock = (ms: number, labels: LiveLabels, _hours: ClockHours = null) =>
  displayTime(ms, labels.timeZone);

// Texts for an end without the app's labels (shown for no time at all).
const NO_LABELS: LiveLabels = { locale: "en", timeZone: "UTC", focus: { focus: "Flowplan", break: "Flowplan", until: "{time}", stop: "End" }, timer: { label: "Flowplan" } };

export function parseLiveLabels(raw: string | null | undefined): LiveLabels | null {
  if (!raw) return null;
  try {
    const parsed = liveLabelsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// The content state, kept under the relay's limit by shortening the title.
export function contentState(kind: LiveActivityKind, props: FocusViewProps | TimerViewProps): NonNullable<RelayMessage["liveActivity"]>["contentState"] {
  let current = { ...props };
  for (;;) {
    const state = { name: LIVE_ACTIVITY_VIEWS[kind], props: JSON.stringify(current) };
    if (Buffer.byteLength(JSON.stringify(state), "utf8") <= MAX_STATE_BYTES || !current.title) return state;
    current = { ...current, title: [...current.title].slice(0, Math.max(0, [...current.title].length - 20)).join("") };
  }
}

export function focusProps(
  state: { phase: "focus" | "break"; startedAt: number; focusEndsAt: number; breakEndsAt: number; task: { title: string; url: string } | null },
  labels: LiveLabels,
  content: boolean,
  hours: ClockHours = null,
): FocusViewProps {
  const inBreak = state.phase === "break";
  const endsAt = inBreak ? state.breakEndsAt : state.focusEndsAt;
  const label = inBreak ? labels.focus.break : labels.focus.focus;
  const task = content ? state.task : null;
  return {
    phase: state.phase,
    label,
    title: task?.title ? task.title.slice(0, 120) : label,
    endsAt,
    startedAt: inBreak ? state.focusEndsAt : state.startedAt,
    untilLabel: labels.focus.until.replace("{time}", clock(endsAt, labels, hours)),
    stopLabel: labels.focus.stop,
    url: appLink(task ? appPath(task.url) : "/"),
  };
}

export function timerProps(timer: { start: number; title: string; database: string; url: string }, labels: LiveLabels, content: boolean): TimerViewProps {
  const label = labels.timer.label;
  if (!content) return { title: label, database: "", start: timer.start, label, url: appLink("/") };
  return {
    title: (timer.title || timer.database || label).slice(0, 120),
    database: timer.title ? timer.database.slice(0, 120) : "",
    start: timer.start,
    label,
    url: appLink(appPath(timer.url)),
  };
}

type Built = { message: Omit<RelayMessage, "to">; end: boolean };

// The push for this activity now; null when nothing may be sent (an update
// without the app's labels).
export async function liveActivityMessage(kind: LiveActivityKind, user: Identity, labels: LiveLabels | null, now = Date.now()): Promise<Built | null> {
  const content = pushContent("live");
  const end = (props: FocusViewProps | TimerViewProps): Built => ({
    end: true,
    message: {
      type: "liveactivity",
      category: null,
      collapseId: null,
      badge: null,
      priority: "high",
      ttl: 3600,
      // Gone at once, as the app ends them itself ("immediate").
      liveActivity: { event: "end", contentState: contentState(kind, props), staleDate: null, dismissalDate: seconds(now) },
    },
  });
  const update = (props: FocusViewProps | TimerViewProps, staleAt: number | null): Built => ({
    end: false,
    message: {
      type: "liveactivity",
      category: null,
      collapseId: null,
      badge: null,
      priority: "high",
      ttl: staleAt ? Math.max(60, Math.min(2_419_200, seconds(staleAt - now))) : 3600,
      liveActivity: { event: "update", contentState: contentState(kind, props), staleDate: staleAt ? Math.ceil(staleAt / 1000) : null, dismissalDate: null },
    },
  });
  const texts = labels ?? NO_LABELS;
  if (kind === "focus") {
    const state = await focusState(user, now);
    if (state.phase === "idle")
      return end(focusProps({ phase: "focus", startedAt: now, focusEndsAt: now, breakEndsAt: now, task: null }, texts, false));
    if (!labels) return null;
    const props = focusProps(
      { phase: state.phase, startedAt: state.startedAt, focusEndsAt: state.focusEndsAt, breakEndsAt: state.breakEndsAt, task: state.task },
      labels,
      content,
      await personClockHours(user.id),
    );
    return update(props, props.endsAt);
  }
  const timer = await runningTimer(user);
  if (!timer) return end(timerProps({ start: now, title: "", database: "", url: "/" }, texts, false));
  if (!labels) return null;
  return update(timerProps(timer, labels, content), null);
}

async function retry(deviceId: string, kind: string, at: number, attempts: number) {
  if (attempts >= MAX_ATTEMPTS) return;
  await orm.insert(pushLiveQueueTable).values({ device_id: deviceId, kind, available_at: Math.floor(at), attempts }).onConflictDoNothing();
}
const forget = async (deviceId: string, kind: string) =>
  await orm.delete(mobileLiveActivitiesTable).where(and(eq(mobileLiveActivitiesTable.device_id, deviceId), eq(mobileLiveActivitiesTable.kind, kind)));

export async function flushLiveActivities(send: RelaySender, now = Date.now()) {
  const q = pushLiveQueueTable,
    l = mobileLiveActivitiesTable;
  const due = await orm
    .select({ device_id: q.device_id, kind: sql<LiveActivityKind>`${q.kind}`, attempts: sql<number>`max(${q.attempts})` })
    .from(q)
    .where(lte(q.available_at, now))
    .groupBy(q.device_id, q.kind)
    .orderBy(asc(sql`min(${q.available_at})`))
    .limit(100);
  const batch: { device_id: string; kind: LiveActivityKind; attempts: number; end: boolean; message: RelayMessage }[] = [];
  for (const item of due) {
    // Claimed by removing what is due; later entries (a phase end) stay.
    if (!(await changes(orm.delete(q).where(and(eq(q.device_id, item.device_id), eq(q.kind, item.kind), lte(q.available_at, now)))))) continue;
    const [stored] = await orm
      .select({ relay_token: l.relay_token, labels: l.labels })
      .from(l)
      .where(and(eq(l.device_id, item.device_id), eq(l.kind, item.kind)))
      .limit(1);
    if (!stored) continue;
    const user = await deviceIdentity(item.device_id);
    if (!user) continue;
    let to: string;
    try {
      to = openLiveToken(item.device_id, item.kind, stored.relay_token);
    } catch {
      await forget(item.device_id, item.kind);
      continue;
    }
    const built = await liveActivityMessage(item.kind, user, parseLiveLabels(stored.labels), now);
    if (!built) continue;
    batch.push({ ...item, end: built.end, message: { to, ...built.message } });
  }
  if (!batch.length) return;
  const results = await sendBatched(
    batch.map((b) => b.message),
    send,
  );
  await forEachAsync(batch, async (item, i) => await outcome(item, results[i]));
}

async function outcome(item: { device_id: string; kind: LiveActivityKind; attempts: number; end: boolean }, result: RelayResult) {
  switch (result.status) {
    case "ok":
      // An ended activity takes no more pushes; a new one brings a new token.
      if (item.end) await forget(item.device_id, item.kind);
      return;
    case "gone":
      await forget(item.device_id, item.kind);
      return;
    case "forbidden":
    case "invalid":
      console.warn(`push relay: removed a Live Activity registration (${result.status})`);
      await forget(item.device_id, item.kind);
      return;
    case "rate_limited":
      await retry(item.device_id, item.kind, Date.now() + (result.retryAfter ?? 60) * 1000, item.attempts);
      return;
    default:
      await retry(item.device_id, item.kind, Date.now() + backoff(item.attempts), item.attempts + 1);
  }
}
