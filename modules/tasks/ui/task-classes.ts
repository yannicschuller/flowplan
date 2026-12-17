// The classes My tasks shares between its files (unit U4+, Tailwind): a
// row of the list (a task or a record), its parts and the bits the board's
// cards show as well. Variants: modules/ui/ui/tailwind.css ("My tasks").

// A row in a due group (.my-tasks-group li): the last two columns are the
// bell and "Verschieben nach …", wider on touch. No "×" since #1118: the
// date chip's menu removes the date.
const ROW_BASE =
  "relative display-grid items-center border-b border-b-border [--my-task-move:1.5rem] [--my-task-bell:1.5rem] tasks-touch:[--my-task-move:2.75rem] tasks-touch:[--my-task-bell:2.5rem] data-menu-open:bg-hover pointer-coarse:[-webkit-touch-callout:none]";
const ROW = `${ROW_BASE} py-[0.5625rem] px-1`;

// In the start page's widget (#1029) the rows always take the narrow
// arrangement – the text next to the box, below it the page or record, the
// state and the date; "⋯" for the row's menu at the end of the first line.
export const TASK_ROW_COMPACT = `${ROW_BASE} grid-cols-[auto_minmax(0,1fr)_auto_auto_var(--my-task-move)] gap-x-2 gap-y-0.5 py-1.5 px-0.5 last:border-b-0`;
// A record there as a task (#1110): the title next to the box, below it
// the database and, on the same line, its status, people and date.
export const RECORD_ROW_COMPACT = `${ROW_BASE} grid-cols-[auto_minmax(0,1fr)_auto_auto_var(--my-task-move)] gap-x-2 gap-y-0.5 py-1.5 px-0.5 text-[length:inherit] last:border-b-0`;

// A task: in two lines in a narrow main area (the text above, the rest below).
export const TASK_ROW = `${ROW} grid-cols-[auto_1fr_auto_auto_var(--my-task-bell)_var(--my-task-move)] gap-2.5 tasks-narrow:grid-cols-[auto_minmax(0,1fr)_auto_var(--my-task-bell)_var(--my-task-move)] tasks-narrow:gap-x-1.5 tasks-narrow:gap-y-2`;
// …with a status (one column more).
export const TASK_ROW_STATUS = `${ROW} grid-cols-[auto_1fr_auto_auto_auto_var(--my-task-bell)_var(--my-task-move)] gap-2.5 tasks-narrow:grid-cols-[auto_minmax(0,1fr)_auto_auto_var(--my-task-bell)_var(--my-task-move)] tasks-narrow:gap-x-1.5 tasks-narrow:gap-y-2`;
// A record: its title and database, the meta, then a task's columns – the
// bell and "Verschieben nach …" (#1110). Narrow as a task's row: the title
// on the first line, the rest flush right on the second.
export const RECORD_ROW = `${ROW} grid-cols-[auto_minmax(0,1fr)_auto_var(--my-task-bell)_var(--my-task-move)] gap-x-2.5 gap-y-1 text-md-plus tasks-narrow:gap-x-1.5 tasks-narrow:gap-y-2`;

// The states of a row or card (the class names stay as hooks).
export const ROW_DRAGGING = "dragging opacity-45";
export const ROW_FLASH = "flash animate-my-task-flash";
export const ROW_SELECTED = "selected bg-blue-light shadow-meeting-current";
export const ROW_DRAGGABLE = "cursor-grab";

// The date chip that opens its row's menu (#1118), a task's or a record's:
// on touch screens as big to hit as the picker's field.
export const DUE_CHIP_HIT = "relative m-0 tasks-touch:after:absolute tasks-touch:after:inset-x-[-0.25rem] tasks-touch:after:inset-y-[-0.625rem] tasks-touch:after:content-['']";

// A row's checkbox.
export const ROW_CHECK = "size-4 accent-primary";

// The page of a task (also in "Erinnerungen"); `my-task-source` moves it.
export const TASK_PAGE =
  "my-task-page inline-flex items-center gap-1.25 max-w-[13.75rem] text-sm-plus text-secondary-text overflow-hidden text-ellipsis whitespace-nowrap hover-any:text-primary [&>:not(.my-task-page-name)]:shrink-0";
export const TASK_PAGE_NAME = "my-task-page-name min-w-0 overflow-hidden text-ellipsis";
export const TASK_SOURCE = "my-task-source hover-any:underline hover-any:underline-offset-2";

// The repeat sign after a task's or record's title.
export const TASK_REPEAT = "my-task-repeat ml-1.5 text-sm leading-none cursor-default";

// The people of a record (row and card) and "+n".
// With the person type's icon first (#1121). `my-record-people` has no
// style of its own: the hook the browser specs find the people by.
export const PEOPLE =
  "my-record-people inline-flex items-center [&_.avatar+.avatar]:-ml-1.5 [&_.avatar+.avatar]:shadow-avatar-ring [&>.chip-type-icon]:mr-1 [&>.chip-type-icon]:text-muted-foreground [&>.chip-type-icon]:text-[0.75rem] [&>.chip-type-icon]:opacity-100";
export const PEOPLE_MORE = "ml-1 text-muted-foreground text-xs-plus";
// #1131: the chip as the button that opens "Zuweisen …". Touch screens get a
// bigger hit area that leaves the row as high as before and reaches neither
// up into the gap below the title nor over it – a tap in the middle of the
// row still opens the record.
export const PEOPLE_BUTTON =
  "my-record-people-button [border:0] [background:none] font-inherit text-inherit py-0.5 px-1 -my-0.5 -mx-1 rounded-full cursor-pointer hover:not-disabled:bg-hover aria-expanded:bg-hover pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:content-[''] pointer-coarse:after:inset-x-[-0.25rem] pointer-coarse:after:top-0 pointer-coarse:after:bottom-[-0.625rem]";

// The workspace of a task or record in "Alle Arbeitsbereiche": after the
// text, in a record's main part or in a card's meta.
const WORKSPACE =
  "my-task-workspace inline-flex items-center gap-1 max-w-[11.25rem] py-px pl-0.5 pr-[0.4375rem] rounded-control bg-hover text-secondary-text text-xs-plus font-medium leading-[1.125rem] [&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis [&>span:last-child]:whitespace-nowrap";
export const WORKSPACE_IN = {
  text: `${WORKSPACE} ml-2 align-[0.0625rem]`,
  record: `${WORKSPACE} ml-0 align-[0.0625rem] [justify-self:start]`,
  card: `${WORKSPACE} ml-0 align-[0]`,
} as const;
// A workspace's letter or icon at 18px (in the label and the chips above the list).
export const WORKSPACE_LETTER =
  "[&_.workspace-letter.small]:size-4.5 [&_.workspace-letter.small]:rounded-[0.3125rem] [&_.workspace-letter.small]:text-2xs [&_.workspace-letter.small]:flex-none [&_.workspace-letter.small_svg]:size-3";

// A task in a record's document (#1027): "Database › Record" in the place
// of the page's label. Both names are cut with an ellipsis, the database
// first: the record says more.
export const TASK_WHERE =
  "my-task-where inline-flex items-center gap-1 min-w-0 text-sm-plus text-secondary-text [&>.my-task-page]:flex-[0_3_auto] [&>.my-task-page]:min-w-[2.5em] [&>.my-task-page]:max-w-none";
export const TASK_WHERE_SEP = "my-task-where-sep flex-none text-muted-foreground";
export const TASK_RECORD =
  "my-task-record inline-flex flex-[0_1_auto] items-center gap-1.25 min-w-0 text-foreground text-[length:inherit] whitespace-nowrap hover-any:text-primary hover-any:underline hover-any:underline-offset-2 [&>*]:shrink-0 [&>.my-task-record-name]:shrink [&>.my-task-record-name]:min-w-0 [&>.my-task-record-name]:overflow-hidden [&>.my-task-record-name]:text-ellipsis";

// The repeat, reminder and due date a new task's text sets.
export const DRAFT_CHIP =
  "inline-flex items-center gap-1 shrink-0 py-0.5 px-2 rounded-control bg-blue-light text-accent-strong text-sm whitespace-nowrap";

// A group's heading (list) and a column's (board).
export const GROUP_HEADING = "flex items-baseline gap-2 text-sm font-[650] tracking-[0.06em] uppercase";

// A checkbox with its text in "Filter" and "Eigenschaften".
export const DONE_LABEL = "my-tasks-done flex flex-row items-center gap-2 m-0 font-normal text-secondary-text";
