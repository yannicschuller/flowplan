// The date picker of a task in the editor (lib/task-due-plugin.ts), loaded
// on first use: the due date (typed, or picked in the shared month grid of
// the date pickers, components/calendar-grid.tsx, #1137), "Datum
// entfernen", and whether the task
// repeats (#810, lib/task-repeat.ts) – the choices of a repeating record
// (components/record-repeat.tsx): daily, every weekday, weekly on chosen
// days, monthly on the due date's day or the last day, yearly, every N …,
// counted from the due date or from when it was ticked off.
import { tr } from "./locale-tag";
import { localToday, dueLabel } from "./task-due";
import { REPEAT_WEEKDAYS, firstTaskDue, formatTaskRepeat, nextTaskDue, parseTaskRepeat, type TaskRepeat } from "./task-repeat";
import { followScroll, stopFollowing } from "./scroll-follow";
import type { EditorView } from "@tiptap/pm/view";
import { addBackCloser } from "./back-layers";
import { popoverRoom } from "./popover-room";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
// i18n-table: 2 4 – [value, German, English, German unit, English unit]
const CHOICES: [string, string, string, string, string][] = [
  ["", "Nicht wiederholen", "Does not repeat", "", ""],
  ["daily", "Täglich", "Daily", "Tage", "days"],
  ["weekdays", "Werktags (Mo–Fr)", "Every weekday (Mon–Fri)", "Wochen", "weeks"],
  ["weekly", "Wöchentlich", "Weekly", "Wochen", "weeks"],
  ["monthly", "Monatlich", "Monthly", "Monate", "months"],
  ["yearly", "Jährlich", "Yearly", "Jahre", "years"],
];
const isWorkweek = (rule: TaskRepeat) => rule.freq === "weekly" && rule.weekdays?.join() === "1,2,3,4,5";

export function pickDate(view: EditorView, pos: number, anchor: HTMLElement) {
  document.querySelector(".task-due-popover")?.remove();
  const task = () => {
    const node = view.state.doc.nodeAt(pos);
    return node?.type.name === "taskItem" ? node : null;
  };
  const start = task();
  if (!start) return;
  const current = (start.attrs.due as string | null) || null;
  const box = el("div", "task-due-popover");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", tr("Fälligkeit und Wiederholung", "Due date and repeat"));
  const dateRow = el("div", "task-due-row");
  const input = el("input", "task-due-picker");
  input.type = "date";
  input.setAttribute("aria-label", tr("Fällig am", "Due on"));
  input.value = current || localToday();
  dateRow.append(input);
  box.append(dateRow);
  // The month: a day picked there is the due date.
  const month = el("div", "task-due-calendar");
  box.append(month);
  let unmountMonth: (() => void) | null = null;
  let gone = false;
  const rect = anchor.getBoundingClientRect();
  // Its days are larger for a finger (app/mobile-ux.css).
  const room = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? 330 : 300;
  Object.assign(box.style, {
    position: "fixed",
    left: `${Math.max(8, Math.min(rect.left, window.innerWidth - room))}px`,
    top: `${rect.bottom + 4}px`,
    zIndex: "1000",
  });
  const patch = (attrs: Record<string, unknown>) => {
    const node = task();
    if (!node) return;
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
  };
  const set = (value: string | null) => {
    patch({ due: value });
    view.focus();
  };
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    gone = true;
    // After the click that may have closed it: not while React handles it.
    const unmount = unmountMonth;
    setTimeout(() => unmount?.());
    stopFollowing(box);
    box.remove();
    unregister();
    grown?.disconnect();
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", escape, true);
  };
  const outside = (event: Event) => {
    if (!box.contains(event.target as Node)) finish();
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape") finish();
  };
  if (current) {
    const remove = el("button", "task-due-remove", tr("Datum entfernen", "Remove date"));
    remove.type = "button";
    remove.addEventListener("click", (event) => {
      event.preventDefault();
      set(null);
      finish();
    });
    dateRow.append(remove);
  }

  // Repeat (#810).
  const repeatBox = el("div", "task-repeat");
  box.append(repeatBox);
  const saveRule = (rule: TaskRepeat | null) => {
    const node = task();
    if (!node) return;
    const attrs: Record<string, unknown> = { repeat: rule ? formatTaskRepeat(rule) : null };
    // A recurring task without a date gets its first one.
    if (rule && !node.attrs.due) attrs.due = firstTaskDue(rule, localToday());
    patch(attrs);
    render();
  };
  const render = () => {
    const node = task();
    if (!node) return finish();
    const rule = parseTaskRepeat(node.attrs.repeat);
    const due = (node.attrs.due as string | null) || null;
    repeatBox.replaceChildren();
    const head = el("label", "task-repeat-head");
    const icon = el("span", "task-due-icon", "🔁");
    icon.setAttribute("aria-hidden", "true");
    const select = el("select", "task-repeat-freq");
    select.setAttribute("aria-label", tr("Wiederholen", "Repeat"));
    const value = !rule ? "" : isWorkweek(rule) && rule.interval === 1 ? "weekdays" : rule.freq;
    for (const [key, de, en] of CHOICES) {
      const option = el("option", "", tr(de, en));
      option.value = key;
      option.selected = key === value;
      select.append(option);
    }
    select.addEventListener("change", () => {
      const key = select.value;
      const day = Number((due || localToday()).slice(8, 10));
      saveRule(
        !key
          ? null
          : key === "weekdays"
            ? { freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5], done: rule?.done }
            : { freq: key as TaskRepeat["freq"], interval: 1, day: key === "monthly" || key === "yearly" ? day : undefined, done: rule?.done },
      );
    });
    head.append(icon, select);
    repeatBox.append(head);
    if (!rule) return;
    const choice = CHOICES.find(([key]) => key === value)!;
    // "alle [1] Wochen" (not for every weekday).
    if (value !== "weekdays") {
      const every = el("label", "task-repeat-every", tr("alle", "every"));
      const number = el("input");
      number.type = "number";
      number.min = "1";
      number.max = "99";
      number.value = String(rule.interval);
      number.setAttribute("aria-label", tr("Intervall der Wiederholung", "Repeat interval"));
      number.addEventListener("change", () => {
        const interval = Math.min(99, Math.max(1, Math.round(Number(number.value) || 1)));
        if (interval !== rule.interval) saveRule({ ...rule, interval });
      });
      every.append(number, tr(choice[3], choice[4]));
      repeatBox.append(every);
    }
    if (value === "weekly") {
      const days = el("span", "record-repeat-days");
      days.setAttribute("role", "group");
      days.setAttribute("aria-label", tr("Wochentage", "Weekdays"));
      REPEAT_WEEKDAYS.forEach(([de, en], i) => {
        const on = rule.weekdays?.includes(i + 1) || false;
        const chip = el("button", "chip", tr(de, en));
        chip.type = "button";
        chip.setAttribute("aria-pressed", String(on));
        chip.addEventListener("click", () =>
          saveRule({ ...rule, weekdays: on ? (rule.weekdays || []).filter((d) => d !== i + 1) : [...(rule.weekdays || []), i + 1] }),
        );
        days.append(chip);
      });
      repeatBox.append(days);
    }
    if (value === "monthly") {
      const day = Number((due || localToday()).slice(8, 10));
      const which = el("select", "task-repeat-day");
      which.setAttribute("aria-label", tr("Tag im Monat", "Day of the month"));
      for (const [key, label] of [
        [String(day), tr(`am ${day}.`, `on day ${day}`)],
        ["31", tr("am letzten Tag", "on the last day")],
      ] as const) {
        if (key === "31" && day === 31) continue;
        const option = el("option", "", label);
        option.value = key;
        option.selected = Number(key) === (rule.day ?? day);
        which.append(option);
      }
      which.addEventListener("change", () => saveRule({ ...rule, day: Number(which.value) }));
      repeatBox.append(which);
    }
    const after = el("label", "task-repeat-done");
    const check = el("input");
    check.type = "checkbox";
    check.checked = !!rule.done;
    check.addEventListener("change", () => saveRule({ ...rule, done: check.checked }));
    after.append(check, tr("Ab Erledigung rechnen", "Count from completion"));
    repeatBox.append(after);
    const next = nextTaskDue(rule, due, localToday());
    repeatBox.append(
      el(
        "small",
        "muted",
        rule.done
          ? tr("Wenn erledigt, folgt die nächste Aufgabe ab dem Tag des Abhakens.", "Once done, the next task follows, counted from the day it was ticked off.")
          : tr(`Wenn erledigt, folgt die nächste Aufgabe am ${dueLabel(next)}.`, `Once done, the next task follows on ${dueLabel(next)}.`),
      ),
    );
  };
  render();

  document.body.append(box);
  // Below the date, or where there is room; again as its month and the
  // choices of a repeat come and go. It moves with the task while the page
  // scrolls (#1189).
  const place = () => {
    if (!anchor.isConnected) return;
    const at = popoverRoom(box, anchor.getBoundingClientRect());
    box.style.top = `${Math.round(at.top)}px`;
    box.style.maxHeight = `${Math.round(at.maxHeight)}px`;
    followScroll(box, anchor);
  };
  place();
  const grown = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
  for (const part of box.children) grown?.observe(part);
  const unregister = addBackCloser(finish);
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", escape, true);
  input.addEventListener("change", () => {
    set(input.value || null);
    finish();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      set(input.value || null);
      finish();
    }
  });
  void import("../components/calendar-mount").then(({ mountCalendar }) => {
    if (gone) return;
    unmountMonth = mountCalendar(month, {
      selected: current,
      today: localToday(),
      onSelect: (day) => {
        set(day);
        finish();
      },
    });
  });
  // The month replaces the browser's own picker. Touch screens: no focus
  // in the field, the system picker (a sheet on Android, a popover on iOS)
  // would cover the popover and swallow the tap.
  if (typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches) return;
  input.focus();
}
