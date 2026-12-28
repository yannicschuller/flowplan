"use client";
// The traffic light of a record's SLA (#1264, lib/sla.ts): in table cells,
// on cards and in the record's properties. Green on track, amber at risk,
// red missed, grey paused, ✓ met – with the working time left (or over) of
// the target that counts now, counted down every half minute from what the
// server sent (Row.sla). The colour is never the only sign: the state's
// name is the chip's label (and its text where there is room).
import { useEffect, useState } from "react";
import { CheckCircle, PauseCircle, WarningCircle, XCircle, Circle } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { SLA_STATE_TEXT, SLA_STATES, SLA_TARGET_TEXT, slaCalendar, slaLeftNow, warnMs, type SlaSettings, type SlaState, type SlaStatus } from "@/lib/sla";
import { formatWorkTime } from "@/lib/sla-time";

const ICONS = { ok: Circle, risk: WarningCircle, missed: XCircle, paused: PauseCircle, met: CheckCircle } as const;

// The current minute, renewed every 30 seconds while shown.
function useNow(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

export const isSlaState = (value: unknown): value is SlaState => typeof value === "string" && (SLA_STATES as readonly string[]).includes(value);

type Translate = (de: string, en: string) => string;

/** What the chip says: the state, the target that counts and the time left. */
export function slaWords(value: SlaState, info: SlaStatus | null | undefined, sla: SlaSettings | null | undefined, now: number, t: Translate) {
  const running = !!info?.running && !!sla;
  // Counted down here: amber or red as soon as the time says so, before the
  // server's round writes it.
  const left = info && sla ? slaLeftNow(sla, info, now) : null;
  let state: SlaState = value;
  const target = info?.active && info.targets[info.active]?.target;
  if (running && left !== null && state !== "missed") state = left < 0 ? "missed" : target && sla && left <= warnMs(sla, target) ? "risk" : state;
  const name = t(...SLA_STATE_TEXT[state]);
  const cal = sla ? slaCalendar(sla) : null;
  const time =
    left === null || state === "met"
      ? ""
      : left < 0
        ? t(`${formatWorkTime(left, cal, t)} über`, `${formatWorkTime(left, cal, t)} over`)
        : t(`noch ${formatWorkTime(left, cal, t)}`, `${formatWorkTime(left, cal, t)} left`);
  const which = info?.active ? t(...SLA_TARGET_TEXT[info.active]) : "";
  return { state, name, time, which, title: [name, time, which].filter(Boolean).join(" · ") };
}

export function SlaChip({ value, info, sla, compact = false }: { value: unknown; info?: SlaStatus | null; sla?: SlaSettings | null; compact?: boolean }) {
  const t = useT();
  const running = !!info?.running && !!sla;
  const now = useNow(running);
  if (!isSlaState(value)) return <span className="muted">—</span>;
  const { state, name, time, which, title } = slaWords(value, info, sla, now, t);
  const Icon = ICONS[state];
  return (
    <span className={`sla-chip sla-${state}${compact ? " sla-compact" : ""}`} title={title} aria-label={`SLA: ${title}`} data-sla={state}>
      <Icon className="sla-icon" weight={state === "ok" ? "fill" : "bold"} aria-hidden />
      <span className="sla-label">{time && state !== "paused" ? time : name}</span>{" "}
      {!compact && which && state !== "met" && <span className="sla-target">{which}</span>}
    </span>
  );
}
