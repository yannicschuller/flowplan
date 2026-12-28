// Settings of a database beyond its properties and views, all optional:
// when a record counts as done, workflow rules, automations, sprints, time
// tracking and the Git connection. Client-safe (schemas and helpers only).
import { automationAction, automationSchema, sprintSchema } from "@/modules/shared/database-settings-schema";
export { workflowSchema, automationTrigger, automationAction, automationSchema, sprintSchema, settingsSchema, type DatabaseSettings } from "@/modules/shared/database-settings-schema";
import { z } from "zod";
import { doneSchema, dueSchema, plainName, doneRule, guessDueField, dueSetting, dueField, dueDates, rangeEndOf, shownDue, recordDueField, writableDueField, isDone, type RangeView } from "@/modules/shared/done-rule";
import type { DatabaseSettings } from "@/modules/shared/database-settings-schema";

export type Automation = z.infer<typeof automationSchema>;
export type AutomationAction = z.infer<typeof automationAction>;
export type TaskAction = Extract<AutomationAction, { type: "task" }>;
export type ScheduleTrigger = Extract<Automation["trigger"], { type: "schedule" }>;

export type Sprint = z.infer<typeof sprintSchema>;

export { doneSchema, dueSchema, plainName, doneRule, guessDueField, dueSetting, dueField, dueDates, rangeEndOf, shownDue, recordDueField, writableDueField, isDone, type RangeView };

// Settings for a person who does not read the story points: without the
// property and the sums the closed sprints keep of it.
export function withoutHiddenPoints<S extends Pick<DatabaseSettings, "sprints" | "pointsField">>(settings: S, hidden: ReadonlySet<string>): S {
  if (!settings.pointsField || !hidden.has(settings.pointsField)) return settings;
  return { ...settings, pointsField: undefined, sprints: settings.sprints?.map(({ completed: _completed, committed: _committed, ...sprint }) => sprint) };
}
