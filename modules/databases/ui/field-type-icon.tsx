"use client";
// One icon per property type in the table's column headers (#242), so
// columns are told apart at a glance; AI properties show a sparkle. The
// same icons mark the property chips of My tasks, its "Aufgabe hinzufügen …"
// and the start page's widget (#1121, PropertyChipIcon).
import {
  ArrowUpRight, ArrowBendDownRight, At, Bell, CalendarBlank, CaretCircleDown, ChartPieSlice, CheckSquare, Circle, Clock, Function as FunctionIcon, Hash,
  LinkSimple, ListBullets, ListChecks, MagnifyingGlass, Paperclip, PersonSimpleRun, Phone, Quotes, Repeat, Sparkle, TextT, Ticket, Timer, TrafficSignal, User,
  UserCircle, ChatsCircle, type Icon,
} from "@phosphor-icons/react";
import type { Field, FieldType } from "@/modules/shared/types";
import { createElement } from "react";

export const FIELD_TYPE_ICONS = {
  text: TextT,
  number: Hash,
  date: CalendarBlank,
  select: CaretCircleDown,
  multiselect: ListBullets,
  checkbox: CheckSquare,
  url: LinkSimple,
  email: At,
  phone: Phone,
  checklist: ListChecks,
  person: User,
  relation: ArrowUpRight,
  rollup: MagnifyingGlass,
  formula: FunctionIcon,
  created_at: Clock,
  updated_at: Clock,
  created_by: UserCircle,
  updated_by: UserCircle,
  files: Paperclip,
  id: Ticket,
  progress: ChartPieSlice,
  time: Timer,
  sprint: PersonSimpleRun,
  aliases: Quotes,
  sla: TrafficSignal,
  last_contact: ChatsCircle,
  next_step: ArrowBendDownRight,
} satisfies Record<FieldType, Icon>;
// A type without an icon of its own (none today): a neutral one – the plain
// circle the shell already carries (CircleDashed would add its paths to
// every signed-in page for a case that does not occur).
export const DEFAULT_FIELD_TYPE_ICON: Icon = Circle;
// What a chip shows besides properties (#1121): a reminder is no property
// type, a repeat neither.
export const REMINDER_ICON: Icon = Bell;
export const REPEAT_ICON: Icon = Repeat;

const hasFieldTypeIcon = (type: string): type is keyof typeof FIELD_TYPE_ICONS => Object.hasOwn(FIELD_TYPE_ICONS, type);
export function fieldTypeIcon(type: string): Icon {
  return hasFieldTypeIcon(type) ? FIELD_TYPE_ICONS[type] : DEFAULT_FIELD_TYPE_ICON;
}

export function FieldTypeIcon({ field }: { field: Pick<Field, "type" | "ai"> }) {
  return createElement(field.ai ? Sparkle : fieldTypeIcon(field.type), { size: 13, "aria-hidden": true });
}

// The icon at the start of a chip (#1121): decorative, as large as the
// chip's text and in its muted colour (app/globals.css .chip-type-icon).
export function PropertyChipIcon({ type, icon }: { type?: string; icon?: Icon }) {
  return createElement(icon ?? fieldTypeIcon(type ?? ""), { className: "chip-type-icon", size: "1em", "aria-hidden": "true", focusable: "false" });
}
