# Date pickers – audit and the shared picker (#1137)

Internal design note (not part of the docs site). Issue #1137 asked for one
consistent date picker. This note lists every place in the web app where a
date is picked, what each supported before the change, what it looks like
now, and which ones keep their own layout.

## The shared picker

| Piece | File | What it is |
| --- | --- | --- |
| Grid logic | `modules/shared/date-grid.ts` | Pure functions: `monthWeeks` (full weeks incl. outside days, Monday/Sunday first), `moveFocus` (keyboard), `clampDay`/`inBounds` (min/max), `pickRange`/`rangePart` (ranges), `dayPart`/`withDayPart` (keep a time when the day changes). Tested in `tests/date-grid.test.ts`. |
| Month grid | `modules/ui/ui/calendar-grid.tsx` | `CalendarGrid`: header (previous/next month, month name, optional extra line), weekday header from `Intl` in `LOCALE_TAG`, days as `<table role="grid">` with one roving `tabIndex=0` day. Today (`aria-current="date"`), picked day (`aria-selected`, filled accent), range (band in `--blue-light`, ends filled), outside days (muted, or hidden), disabled days (`aria-disabled`, still focusable), per-day label/class/title through `dayState`. |
| Picker | `modules/ui/ui/date-picker.tsx` | `DatePickerPanel` (grid + optional time row + foot with **Heute** / **Leeren**), `DatePickerPopover` (floating, `role="dialog"`, `data-layer`, rendered into `layerHost`, placed through `--date-picker-left/top`), `CalendarButton`, `DateField` (native field + calendar button, single or range, `date` or `datetime-local`), `DatePill` (an invisible native field over a pill). |
| Non-React host | `modules/ui/ui/calendar-mount.tsx` | Mounts `CalendarGrid` into an element built with DOM code (the editor's task date popover). |
| Styles | `modules/ui/ui/date-picker.css` | Tokens only (`--bg`, `--border`, `--hover`, `--blue`, `--blue-light`, `--accent-strong`, `--surface`, `--muted`), so light and dark follow the theme and a workspace accent. Size through `--calendar-cell` (34 px; 44 px on the phone sheet). |

Keyboard (WAI-ARIA date picker pattern): ←/→ a day, ↑/↓ a week (across
months), Page Up/Down a month, Shift+Page Up/Down a year, Home/End start and
end of the week, Enter/Space pick (native buttons), Escape to the caller
(`onEscape`). Alt+↓ in a `DateField`, `DatePill` or `DateInput` field opens
the calendar. Keys the grid handles do not reach tables or page shortcuts
(`stopPropagation`).

Locale and week start: `WEEK_START` and `LOCALE_TAG` from `modules/i18n/locale-tag.ts`
(the page's language). Month and weekday names come from `Intl`, not from
translated strings.

Time zones: the grid only picks calendar days (`YYYY-MM-DD`, no zone). Fields
with a time keep it: `DateInput` still resolves the value through
`modules/shared/date-values.ts` in the field's zone (repeated local times, "Jetzt",
storage as before), `DateField type="datetime-local"` replaces only the day
part. "Today" is the field's zone in `DateInput`, the device's elsewhere.

Native fields stay: every migrated place keeps its `<input type="date">` (or
`datetime-local`) for typing, autofill and the browser specs' `fill()`. With
a mouse (`pointer: fine`) the browser's own calendar icon is hidden inside
`.date-field`, `.date-input` and `.task-due-row` (Chromium/WebKit; Firefox
has no such pseudo-element and keeps its icon). Touch screens keep the
system picker on a tap (iOS wheel, Android sheet), the calendar button opens
the shared one.

## Audit

"Before" is the state at 0.14.3. Native = `<input type="date">` with the
browser's picker (look, week start and keyboard depend on browser and OS
language, not on Flowplan's language).

### Moved to the shared picker

| Place | File | Before | Now |
| --- | --- | --- | --- |
| Date property: table cell popover, record editor (desktop), field default value, calendar view's event dialog | `modules/ui/ui/date-input.tsx` (via `cell-input.tsx`, `cell-popover.tsx`, `field-default-editor.tsx`, `database-calendar.tsx`) | Native date + native time, field zone, "Jetzt", "Datum entfernen", "+ Uhrzeit", repeated-time choice. Keyboard: native. | Same field and buttons, plus **Kalender** (`.date-calendar-toggle`): the month grid below the field (inline – no floating layer inside the cell popover). A picked day saves at once (blur mode) and keeps the time. Escape closes the grid, not the popover. |
| Date chip dialog (inline dates in documents) | `modules/documents/ui/date-chip-dialog.tsx` | `DateInput` in a sheet. | `DateInput` with the calendar open from the start. |
| My tasks "Move to … → Pick a date …" | `modules/tasks/ui/move-to-menu.tsx` (`PickDateDialog`) | `DateInput` (date only for document tasks). | Calendar open from the start. |
| Phone date sheet (full-screen record, quick add / quick capture of a property) | `modules/databases/ui/database-phone-date.tsx` | Own month grid (`modules/shared/journal-nav.ts` `monthGrid`), 44 px round days, hard-coded two-letter weekdays, no keyboard grid, `aria-pressed`. | `CalendarGrid` at 44 px with round days; quick chips, time selects, reminder rows unchanged. |
| Journal day navigation ("Oktober 2026" month picker) | `modules/journal/ui/journal-nav.tsx` | Own grid (`div role=grid`), arrows, Page Up/Down, Home/End = month start/end, Escape; marks for entries / creatable past days. | `CalendarGrid` with `dayState` (has-entry, can-create, disabled future days, labels), outside days hidden, entry count in the header. Home/End now go to the start/end of the week like everywhere else. |
| Task date in the editor ("Fälligkeit setzen", due chip) | `modules/editor-kit/task-due-picker.ts` | DOM popover: native date field, `showPicker()`, "Datum entfernen", repeat. | Same popover with the month (`calendar-mount.tsx`) between the field and the repeat; no `showPicker()` any more. The field stays (`.task-due-picker`). |
| My tasks "+ Datum" pill on a task without a date | `modules/tasks/ui/my-tasks.tsx` → `DatePill` | Invisible native field over the pill, `showPicker()` on any click (#863). | Mouse: shared picker below the pill (with **Leeren**). Touch: system picker as before. |
| My tasks bulk "Fällig" row | `modules/tasks/ui/my-tasks.tsx` → `DateField` | Native field. | `DateField`. |
| Database filter values (date fields, before/after) | `modules/databases/ui/database-filter-editor.tsx` → `DateField` | Native fields; "between" as two independent fields. Relative dates in a select. | `DateField`; for "between" on dates both fields open a range picker (two clicks set start and end). Relative options unchanged (select + days + zone). |
| Page reminder "Eigene Zeit …" | `modules/notifications/ui/page-reminder.tsx` → `DateField type="datetime-local"` | Native `datetime-local`, `min` now. | `DateField` with the time row; past days disabled. |
| Sidebar mini calendar | `modules/scheduling/ui/sidebar-calendar.tsx` | Own compact table (24 px rows, event dots, today filled, picked ringed), every day a tab stop. | Own layout kept (see below); its month comes from `modules/shared/date-grid.ts` and it got the shared keyboard (one tab stop, arrows/Page/Home/End across months). |

### Kept as they are (and why)

| Place | File | Picker | Reason |
| --- | --- | --- | --- |
| Calendar view (month/week/day) | `modules/screens/ui/database-calendar.tsx`, `modules/database-model/database-calendar.ts` | Big calendar with its own week start setting; "go to date" native field in the toolbar | Specialised full-size calendar (issue: keep). The event dialog's fields use `DateInput`, so they have the shared grid. |
| Timeline | `modules/databases/ui/database-timeline.tsx`, `modules/databases/ui/timeline-frame.tsx` | Native "from/to" and "go to" fields, bar dialog | Specialised scale (issue: keep). Candidates for `DateField` later. |
| Journal calendar view | `modules/journal/ui/journal-view.tsx` | Month of day tiles (`journal-calendar-grid`) | A view, not a picker; shares `monthGrid` (now built on `modules/shared/date-grid.ts`). |
| Sidebar mini calendar layout | `modules/scheduling/ui/sidebar-calendar.tsx` | Compact table | Fits the sidebar width (24 px rows) and shows event dots; the shared grid's 34 px cells and header do not fit. Logic and keys are shared. |
| Public calendar (move an event) | `modules/publishing/ui/public-calendar-grid.tsx` | Native field in a small form | Public pages load a minimal bundle; form-post semantics. |
| Meetings scheduling | `modules/scheduling/ui/meeting-dialog.tsx`, `meeting-wizard.tsx`, `guest-meeting.tsx` | Native date/time/datetime-local, recurrence "until" | Separate scheduling flow with own slot logic and time-zone handling; can adopt `DateField` without changes to its values. |
| Meeting block in documents | `modules/meetings/ui/meeting-block.tsx` | Native date | Same as meetings. |
| Recurrence "ends on" / "skip occurrence" | `modules/screens/ui/database-view.tsx` | Native, uncontrolled (`defaultValue` + blur) | Uncontrolled save-on-blur semantics; low traffic. |
| Sprints, time tracking, time report, query block task filter, whiteboard timeline item, flashcard "due on", content review date, page review | `database-sprints.tsx`, `record-time.tsx`, `time-report.tsx`, `query-block-view.tsx`, `whiteboard/timeline-item.tsx`, `study/card-dialogs.tsx`, `content-manager.tsx`, `page-review.tsx` | Native | Not in the scope of #1137; drop-in `DateField` candidates. |
| Admin and settings (audit range, banners, maintenance, share link expiry, link protection, chat "send later", survey close time, automation schedule times) | `settings/admin/*.tsx`, `share-links.tsx`, `link-protection.tsx`, `chat/chat-composer.tsx`, `survey-builder.tsx`, `automation-schedule.tsx` | Native date/datetime-local/time | Rare admin forms; native is enough. |
| Forms and surveys answered by visitors | `survey-runner.tsx`, `form-*.tsx` | Native | Public, minimal bundle, autofill. |
| Automation "set date" values | `database-automations.tsx` | Native or relative offsets | Relative values; native for fixed ones. |
| Collections filters | `collection-editor.tsx` | Native date / from–to | Candidate for `DateField` range. |
| Quick capture text | `quick-capture.tsx`, `modules/tasks/task-date-suggest.ts`, `modules/documents/date-chip-parse.ts` | Dates from words ("morgen", "next friday") | Not a picker; a property edited after capture on the phone uses the phone date sheet (moved). |

### Differences found

- Week start: native pickers follow the browser/OS, the custom grids
  followed `WEEK_START`. Now every moved picker follows `WEEK_START`.
- Weekday names: phone sheet and journal used translated "Mo Di …" strings;
  the sidebar used `Intl`. Now `Intl` everywhere (abbreviation in the
  header, full name as `abbr`).
- Selected state: phone `aria-pressed`, journal `.current` + `aria-current`,
  sidebar `aria-pressed`. Now `aria-selected` on the gridcell and
  `aria-current="date"` for today.
- Keyboard: only the journal picker had arrow keys; the phone sheet and the
  sidebar were plain buttons. Now one model (above).
- Look: three different day shapes (8 px squares, 44 px circles, 22 px
  circles) and three ways to mark today. The shared grid uses rounded
  squares, a tinted today and the filled accent for the picked day; the
  phone keeps circles at finger size.

## Tests

- `tests/date-grid.test.ts`: weeks for both week starts, leap years, the
  journal/sidebar grids built on it, keyboard moves with min/max, ranges,
  day parts.
- Gallery: `page-reminder-calendar` (floating picker with time row),
  `record-date-cell` (inline in a cell, open at once), plus the existing
  `date-chip-dialog`, `tasks-postpone-pick`, `phone-database-property-sheet`,
  `journal-pick-day` scenes, which now show the shared grid.
- Browser specs that touch pickers: `journal-nav.spec.ts`,
  `journal-past-day.spec.ts` (data-date, aria-disabled, labels kept),
  `my-tasks.spec.ts` (the "+ Datum" pill: shared picker on desktop, system
  picker on phones), `postpone-options.spec.ts`, `mobile-input.spec.ts`,
  `date-chip.spec.ts`, `ux-feel.spec.ts`, `safe-areas.spec.ts` (fields kept).
