"use client";
// "Meeting planen" in the toolbar of a calendar view (#953): opens the
// meeting dialog of the workspace (components/workspace-app.tsx listens for
// PLAN_MEETING_EVENT), with a record in this calendar for the meeting.
// Shown while the feature "scheduling" is on.
import { CalendarCheck } from "@phosphor-icons/react";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { useT } from "../i18n";

export const PLAN_MEETING_EVENT = "flowplan:plan-meeting";
export type PlanMeeting = { calendar?: { pageId: string; viewId: string }; start?: number };
export const planMeeting = (detail: PlanMeeting = {}) => window.dispatchEvent(new CustomEvent<PlanMeeting>(PLAN_MEETING_EVENT, { detail }));

export function ScheduleButton({ pageId, viewId, editable }: { pageId: string; viewId: string; editable: boolean }) {
  const t = useT();
  const shown = moduleShownIn(useHiddenModules(), "scheduling");
  if (!shown) return null;
  return (
    <button type="button" className="button compact" onClick={() => planMeeting(editable ? { calendar: { pageId, viewId } } : {})}>
      <CalendarCheck size={15} /> {t("Meeting planen", "Plan a meeting")}
    </button>
  );
}
