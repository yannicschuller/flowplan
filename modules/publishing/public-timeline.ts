// What a published timeline (#390) hands to the reader's browser
// (modules/publishing/ui/public-timeline.tsx): every record of the view in its order
// – with its period when it has one –, the view's window and zoom, and the
// dependencies and critical path. Relations are never public properties,
// but the view's self-relations only link records the reader sees anyway
// (links to filtered or hidden records are dropped); a self-relation is
// left out when a field rule restricts reading it. That holds for the
// dependencies and for the hierarchy (#394: parents with summary bars);
// groups and bar colours come only from public properties. The arrow
// settings (#395) come along; nothing can be changed. Server side, for the
// tests.
import {
  criticalPath,
  dayKey,
  defaultTimeline,
  dependencyFields,
  rowRange,
  scheduleFields,
  timelineDependencies,
} from "@/modules/database-model/database-timeline";
import { publicHiddenFieldIds, readRestricted } from "@/modules/record-access/field-access";
import { publicFieldIds } from "@/modules/record-access/public-fields";
import { cellLabel } from "@/modules/database-model/cell-label";
import { timelineSettings } from "@/modules/database-model/timeline-plan";
import { barColor, timelineColorField, timelineGroupField, timelineGroups } from "@/modules/databases/timeline-groups";
import { z } from "zod";
import type { Field, Row, View } from "@/modules/shared/types";
import type { ClockHours } from "@/modules/shared/clock-pref";

const parentId = z.string();

// `hours`: the reader's clock for dates without their own format (#1276).
export function publicTimelineData(pageId: string, records: Row[], fields: Field[], view: View, t?: (de: string, en: string) => string, hours?: ClockHours, tag?: string, sprints?: readonly { id: string; name: string }[]) {
  const config = view.timeline || defaultTimeline;
  const { start, end } = scheduleFields(fields, view);
  const hidden = publicHiddenFieldIds(fields);
  const selfRelations = dependencyFields(fields, pageId).filter((f) => !readRestricted(f) && !hidden.has(f.id));
  const dependency = selfRelations.find((f) => f.id === config.dependencyField);
  const hierarchy = selfRelations.find((f) => f.id === config.hierarchyField && f.id !== dependency?.id);
  const linkType = config.dependencyType || "fs";
  // Milestones and the properties beside the title: only public ones.
  const publicIds = publicFieldIds(fields);
  const milestone = fields.find((f) => f.id === config.milestoneField && f.type === "checkbox" && publicIds.has(f.id));
  const labels = (config.labelFields || []).filter((id) => publicIds.has(id)).map((id) => fields.find((f) => f.id === id)).filter((f): f is Field => !!f);
  const groupField = timelineGroupField(fields, view.groupBy),
    grouping = groupField && publicIds.has(groupField.id) ? timelineGroups(records, groupField, t, { tag }) : null;
  const colorField = timelineColorField(fields, config.colorField),
    color = colorField && publicIds.has(colorField.id) ? colorField : undefined;
  const shown = new Set(records.map((r) => r.id));
  const { links } = timelineDependencies(records, dependency, start, end, linkType);
  const critical = config.criticalPath ? criticalPath(records, dependency, start, end, linkType) : new Set<string>();
  const settings = timelineSettings(config);
  return {
    rows: records.map((row) => {
      const range = rowRange(row, start, end);
      const rawParent = hierarchy ? row.cells[hierarchy.id] : undefined;
      const parent = (Array.isArray(rawParent) ? rawParent : []).find((v): v is string => parentId.safeParse(v).success && v !== row.id && shown.has(v));
      const tint = barColor(color, row);
      return {
        row,
        milestone: !!milestone && row.cells[milestone.id] === true,
        detail: labels
          // Formatted like the published cards (dates, numbers in UTC).
          .map((f) => cellLabel(f, row.cells[f.id], { fields, zone: "UTC", t, hours, tag, sprints }))
          .filter(Boolean)
          .join(" · "),
        ...(!!parent && { parent }),
        ...(!!grouping && { group: grouping.keyOf.get(row.id) }),
        ...(!!tint && { color: tint }),
        ...(!!range && {
          start: range.start,
          end: range.end,
          label: range.end > range.start ? `${dayKey(range.start)} – ${dayKey(range.end)}` : dayKey(range.start),
        }),
      };
    }),
    links,
    critical: [...critical],
    linkType,
    range: config.range,
    dayWidth: config.dayWidth,
    scale: config.scale,
    weekends: config.showWeekends,
    ...(!!grouping && { groups: grouping.groups }),
    arrows: { visibility: settings.arrowVisibility, overlap: settings.arrowOverlap, routing: settings.arrowRouting },
    milestoneOnly: !!config.milestoneOnlyField,
    summaryBaseline: !!config.summaryBaseline && !!hierarchy,
  };
}
