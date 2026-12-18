// SLA tracking for tickets (#1264): per database, opt-in, a target for the
// first response and one for the resolution of each record, in working time
// (modules/shared/sla-time.ts). Client-safe: the settings' schema, the targets a record
// gets and its state – the server stores what happened (modules/sla/sla-server.ts),
// table and board show the state, the record counts the time left down.
//
// - The clock starts when the record is created (records from before SLA
//   was switched on have none).
// - First response: the status (`status`, by default the done rule's
//   select) changes away from the one the record started with, or a member
//   other than the record's creator comments on it (also a reply to the
//   requester by e-mail). Resolving it counts as a response too.
// - Resolution: the record is done (the done rule).
// - While the status is one of `pause`, the clock stops; the time paused
//   moves the deadlines. So does the time a record was done before it was
//   opened again.
// - At risk: `warn` before a deadline (a share of the target or minutes).
//   Missed: the deadline passed. Both notify the record's people and the
//   database's owners and trigger automations and workflows ("SLA at risk",
//   "SLA missed").
import { doneRule, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { addWorkingMs, hasWorkingTime, MINUTE, workingMs, type WorkCalendar } from "@/modules/shared/sla-time";
import type { SlaSettings, SlaState, SlaTarget } from "@/modules/shared/sla-schema";
export * from "@/modules/shared/sla-schema";
import { cellText } from "@/modules/shared/cell-text";
import type { Field } from "@/modules/shared/types";

export const slaOn = (settings: DatabaseSettings | undefined): SlaSettings | null => (settings?.sla?.enabled ? settings.sla : null);
export const slaCalendar = (sla: SlaSettings): WorkCalendar => ({ ...sla.hours, holidays: sla.holidays });
// The property that shows the state (the first of the type "sla").
export const slaField = (fields: readonly Field[]) => fields.find((f) => f.type === "sla");
// The status property: the configured select, else the done rule's.
export function slaStatusField(fields: Field[], settings: DatabaseSettings | undefined): Field | undefined {
  const id = settings?.sla?.status;
  const configured = id ? fields.find((f) => f.id === id && f.type === "select") : undefined;
  if (configured) return configured;
  const done = doneRule(fields, settings)?.field;
  return done?.type === "select" ? done : undefined;
}

// The targets of a record in ms of working time (null: none).
export function slaTargets(sla: SlaSettings, cells: Record<string, unknown>): Record<SlaTarget, number | null> {
  const value = sla.field ? cellText(cells[sla.field]) : "";
  const rule = value ? sla.rules.find((r) => r.value === value) : undefined;
  const pick = (key: SlaTarget) => {
    const m = rule ? rule[key] : sla[key];
    return m ? m * MINUTE : null;
  };
  return { response: pick("response"), resolution: pick("resolution") };
}
// How long before a deadline a target is at risk.
export function warnMs(sla: SlaSettings, target: number) {
  return sla.warn.unit === "percent" ? Math.round((target * sla.warn.value) / 100) : sla.warn.value * MINUTE;
}

// What the server keeps per record (row_sla). Elapsed times are working
// time without pauses; `respondedElapsed`/`resolvedElapsed` are taken at
// the moment of the response and the resolution.
export type SlaClock = {
  startedAt: number;
  respondedAt: number | null;
  respondedElapsed: number | null;
  resolvedAt: number | null;
  resolvedElapsed: number | null;
  pausedSince: number | null;
  pausedMs: number;
};
// The working time the clock ran until `at`.
export function slaElapsed(cal: WorkCalendar, clock: SlaClock, at: number) {
  const paused = clock.pausedMs + (clock.pausedSince !== null && clock.pausedSince < at ? workingMs(cal, clock.pausedSince, at) : 0);
  return Math.max(0, workingMs(cal, clock.startedAt, at) - paused);
}

export type SlaTargetStatus = {
  target: number;
  // Working time left (negative: overdue by), at `asOf`.
  left: number;
  met: boolean;
  missed: boolean;
  risk: boolean;
  done: boolean;
};
// The state of a record: overall, per target, and which target the light
// counts down (the response until it came, then the resolution). `left`
// is the working time left of that target at `asOf`; `running` whether it
// keeps counting (not paused, not finished) – the client subtracts the
// working time since `asOf` from it.
export type SlaStatus = {
  state: SlaState;
  active: SlaTarget | null;
  left: number | null;
  running: boolean;
  asOf: number;
  due: number | null;
  targets: Partial<Record<SlaTarget, SlaTargetStatus>>;
};
export function slaStatus(sla: SlaSettings, clock: SlaClock, cells: Record<string, unknown>, now: number): SlaStatus {
  const cal = slaCalendar(sla);
  const targets = slaTargets(sla, cells);
  const elapsedNow = slaElapsed(cal, clock, now);
  const out: SlaStatus["targets"] = {};
  for (const key of ["response", "resolution"] as const) {
    const target = targets[key];
    if (!target) continue;
    const finished = key === "response" ? clock.respondedElapsed : clock.resolvedElapsed;
    const elapsed = finished ?? elapsedNow;
    const left = target - elapsed;
    out[key] = {
      target,
      left,
      done: finished !== null,
      met: finished !== null && left >= 0,
      missed: left < 0,
      risk: finished === null && left >= 0 && left <= warnMs(sla, target),
    };
  }
  const active = (["response", "resolution"] as const).find((k) => out[k] && !out[k]!.done) ?? null;
  const paused = clock.pausedSince !== null && clock.resolvedAt === null;
  const missed = Object.values(out).some((s) => s.missed);
  const state: SlaState = missed ? "missed" : !active ? "met" : paused ? "paused" : out[active]!.risk ? "risk" : "ok";
  const left = active ? out[active]!.left : null;
  const running = !!active && !paused;
  const due = running && left !== null && left > 0 ? addWorkingMs(cal, now, left) : null;
  return { state, active, left, running, asOf: now, due, targets: out };
}
// Whether a record has any target at all (else it shows no state).
export const hasTargets = (sla: SlaSettings, cells: Record<string, unknown>) => {
  const t = slaTargets(sla, cells);
  return !!(t.response || t.resolution);
};
// The working time left of a status the client got at `asOf`, now.
export function slaLeftNow(sla: SlaSettings, info: Pick<SlaStatus, "left" | "running" | "asOf">, now: number) {
  if (info.left === null) return null;
  if (!info.running) return info.left;
  return info.left - workingMs(slaCalendar(sla), info.asOf, now);
}
export const slaCalendarUsable = (sla: SlaSettings) => hasWorkingTime(slaCalendar(sla));
