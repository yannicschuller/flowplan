"use client";
// "Aufgabe hinzufügen …" at the top of My tasks (#208) and its target chip
// (#457 a task database, #803 today's journal day): the open tasks like the
// one being typed (#865), the repeat (#978) and the reminder (#973) the text
// asks for as chips, and the notes on what an add did.
//
// #1023: Tab in the field searches the destination as quick capture does
// (modules/capture/capture-target-keys.ts): the target chip's panel opens
// with a search field; Alt+↓/↑ switch the destination directly.
//
// #1024: the due date the text names ("morgen", "Freitag 15:00", or the
// first day of a repeat) shows as a date chip before the repeat and
// reminder ones (modules/tasks/task-draft-due.ts), each with the icon of
// its property's type (#1121).
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { usePanelKey, usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { displayTime, displayWeekdayDate } from "@/modules/shared/display-date";
import { useEffectEvent, useRef, useState, useMemo } from "react";
import { MagnifyingGlass, Plus, Tray } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api, PageIcon, reportError } from "@/modules/ui/ui/ui";
import { ChipPopover } from "@/modules/ui/ui/chip-popover";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { dueLabel, dueState } from "@/modules/document-model/task-due";
import { taskRepeatText } from "@/modules/document-model/task-repeat";
import { PAGE_REMINDERS_CHANGED } from "@/modules/notifications/ui/page-reminder-open";
import { similarTasks } from "@/modules/tasks/task-search";
import { repeatInText } from "@/modules/tasks/task-repeat-parse";
import { draftDue } from "@/modules/tasks/task-draft-due";
import { captureFieldKey, captureSearchKey, filterCaptureTargets, stepCaptureTarget } from "@/modules/tasks/capture-target-keys";
import { quickReminder, reminderLocalDate } from "@/modules/tasks/task-reminder-parse";
import type { TaskTarget, TaskTargetProblem } from "@/modules/tasks/my-task-target";
import { DRAFT_CHIP } from "./task-classes";
import { PropertyChipIcon, REMINDER_ICON, REPEAT_ICON } from "@/modules/databases/ui/field-type-icon";
import { deviceZone, personalPageName, searchTexts, taskSourceIcon, today, type Entry, type Personal } from "./my-tasks-data";

type T = (de: string, en: string) => string;
type TargetDatabase = { id: string; title: string; icon: string; space: string };
// The destinations in the panel's order: the own page, the task databases,
// the journals (#1023: what the search and Alt+↑/↓ go through).
type TargetChoice = { key: string; databaseId: string | null; journalId: string | null; name: string; detail: string; icon: string | null };
export type AddResult = {
  // Where it went; a record's id with a database chosen.
  pageId?: string;
  rowId?: string | null;
  target?: "page" | "database" | "journal";
  title?: string;
  unassigned?: string | null;
  unassignedReason?: "access" | "property" | null;
  fallback?: TaskTargetProblem | null;
  // #973: when the reminder "!" asked for goes off (null: its time had passed).
  reminder?: string | null;
};
// The notes above the filters (a target that takes no tasks, what an add did).
const NOTICE = "my-tasks-notice mt-[-0.25rem] mx-0 mb-3 text-md text-secondary-text";
// …in the start page's widget (#1029).
const NOTICE_COMPACT = "my-tasks-notice mt-0 mx-0 mb-2 text-sm text-secondary-text";

const journalName = (t: T, title: string) => title || t("Journal", "Journal");
export const targetName = (t: T, target: TaskTarget | undefined, pageName: string) =>
  target?.kind === "journal"
    ? t(`${journalName(t, target.title)} · heute`, `${journalName(t, target.title)} · today`)
    : target?.kind === "database"
      ? target.title || t("Ohne Titel", "Untitled")
      : pageName;
// The target's name in "„…“ öffnen" and the hint: a journal without "· heute".
export const targetLinkName = (t: T, target: TaskTarget | undefined, pageName: string) => (target?.kind === "journal" ? journalName(t, target.title) : targetName(t, target, pageName));
// The database or journal new tasks go to, when it takes tasks now.
export const intoTarget = (target: TaskTarget | undefined) => (target && target.kind !== "page" && !target.problem ? target : null);

// Why a chosen database or journal takes no tasks now.
function fallbackText(t: T, problem: TaskTargetProblem, target: TaskTarget | undefined, pageName: string) {
  const name = targetLinkName(t, target, pageName);
  const why =
    target?.kind === "journal"
      ? problem === "locked"
        ? t(`Das Journal „${name}“ ist gesperrt – gib zuerst seine PIN ein`, `The journal “${name}” is locked – enter its PIN first`)
        : problem === "encrypted"
          ? t(`Das Journal „${name}“ liegt in einem verschlüsselten Bereich`, `The journal “${name}” is in an encrypted space`)
          : problem === "readonly"
            ? t(`In das Journal „${name}“ darfst du nicht mehr schreiben`, `You can no longer write in the journal “${name}”`)
            : t(`Das Journal „${name}“ ist im Papierkorb oder gelöscht`, `The journal “${name}” is in the trash or deleted`)
      : problem === "missing"
        ? t(`Die Datenbank „${name}“ gibt es nicht mehr`, `The database “${name}” no longer exists`)
        : problem === "readonly"
          ? t(`In „${name}“ darfst du keine Einträge mehr erstellen`, `You can no longer add records to “${name}”`)
          : t(`„${name}“ hat keinen Status und kein Erledigt-Häkchen mehr`, `“${name}” no longer has a status or a done checkbox`);
  return t(`${why} – neue Aufgaben landen auf deiner Seite „${pageName}“.`, `${why} – new tasks go to your page “${pageName}”.`);
}
function unassignedText(t: T, result: AddResult, pageName: string) {
  const who = result.unassigned!;
  if (result.target !== "database" && result.target !== "journal")
    return t(
      `${who} kann deine Seite „${pageName}“ nicht öffnen, der Name bleibt im Text. Aufgaben für andere schreibst du in ein Dokument, das ihr beide seht.`,
      `${who} cannot open your page “${pageName}”, so the name stays in the text. Write tasks for others in a document you both can see.`,
    );
  const name = result.title || t("Ohne Titel", "Untitled");
  return result.unassignedReason === "property"
    ? t(`„${name}“ hat keine Personen-Eigenschaft, die du ausfüllen darfst – ${who} bleibt im Text.`, `“${name}” has no person property you may fill – ${who} stays in the text.`)
    : t(`${who} kann „${name}“ nicht öffnen, der Name bleibt im Text.`, `${who} cannot open “${name}”, so the name stays in the text.`);
}

function useTaskTargets(workspaceId: string, open: boolean, personal: Personal, onTarget: (target: TaskTarget) => void, onError: (message: string) => void) {
  type Targets = { databases: TargetDatabase[]; journals?: TargetDatabase[]; target: TaskTarget };
  const key = ["task-targets", workspaceId];
  const { target, canAdd } = personal;
  const active = open && canAdd;
  const targets = usePanelQuery([...key, active], (signal) =>
    api<Targets>(`/api/tasks/targets?workspace=${workspaceId}`, undefined, {}, signal), active);
  const scope = JSON.stringify(usePanelKey(key));
  const context = useMemo(() => ({ scope, canAdd }), [scope, canAdd]);
  const selection = target && target.kind !== "page" ? `${target.kind}:${target.id}` : "page";
  const latestRef = useLiveRef({ context, selection, active, onError, onTarget });
  const currentField = () => latestRef.current?.context === context ? latestRef.current : null;

  const { isFetching, error, isError } = targets;
  const current = targets.data?.target;
  const pending = useRef<{ context: typeof context; selection: string } | null>(null);
  const applyTarget = useEffectEvent(onTarget);
  const reportFailure = useEffectEvent(onError);
  useLayoutSync(() => {
    if (!active || isFetching) {
      pending.current = active ? latestRef.current : null;
      return;
    }
    const started = pending.current;
    pending.current = null;
    if (isError) reportFailure(error instanceof Error ? error.message : String(error));
    else if (current && started?.context === context && started.selection === latestRef.current?.selection) applyTarget(current);
  }, [context, active, isFetching, error, isError, current, latestRef]);

  const readForShortcut = async () => {
    const result = await targets.refetch({ cancelRefetch: false });
    const field = currentField();
    if (!field || field.active !== active || field.selection !== selection) return;
    if (!active && result.isError) {
      field.onError(result.error instanceof Error ? result.error.message : String(result.error));
      return;
    }
    return result.data;
  };
  return { targets, readForShortcut, currentField };
}

export function MyTasksAdd({
  workspaceId,
  personal,
  entries,
  compact = false,
  uid,
  onTarget,
  onShow,
  onAdded,
  onError,
}: {
  workspaceId: string;
  personal: Personal;
  // The list's entries: the open ones like the new task show below the field.
  entries: Entry[];
  // The start page's widget (#1029): narrower, and no list of similar tasks.
  compact?: boolean;
  // Ids and radio groups of their own: a start page may hold two widgets.
  uid: (name: string) => string;
  onTarget: (target: TaskTarget) => void;
  // A similar task chosen: shown in the list.
  onShow: (key: string) => void;
  // Added: the filters let it through and the list loads again.
  // `text`: what was written, to find the new task in the list.
  onAdded: (result: AddResult, text: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  // The target chip: its panel and the databases it offers (loaded on opening).
  const [targetOpen, setTargetOpen] = useState(false);
  const [targetBusy, setTargetBusy] = useState(false);
  // #1023: the panel's destination search – what is typed and the highlighted
  // one (-1: the current destination); opened with Tab from the field, Esc
  // goes back to the field.
  const [targetQuery, setTargetQuery] = useState("");
  const [targetActive, setTargetActive] = useState(-1);
  const targetFromField = useRef(false);
  // The open tasks like the one being typed: shown while the field has the
  // focus; the one chosen with the arrow keys (-1: none, Enter adds).
  const [addFocused, setAddFocused] = useState(false);
  const [similarActive, setSimilarActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const target = personal.target;
  const pageName = personalPageName(t, personal);
  const { targets, readForShortcut, currentField } = useTaskTargets(workspaceId, targetOpen, personal, onTarget, onError);
  const targetDatabases = targets.data?.databases;
  const targetJournals = targets.data?.journals ?? [];
  const openTargets = (open: boolean) => {
    if (open) {
      setTargetQuery("");
      setTargetActive(-1);
    }
    setTargetOpen(open);
  };
  const chooseTarget = async (databaseId: string | null, journalId: string | null = null) => {
    setTargetBusy(true);
    const work = async () => {
      try {
        const r = await api<{ target: TaskTarget }>("/api/command", { action: "task.target", workspaceId, databaseId, journalId });
        const field = currentField();
        if (!field) return;
        field.onTarget(r.target);
        setNotice("");
        setTargetOpen(false);
        requestAnimationFrame(() => input.current?.focus());
      } catch (e) {
        currentField()?.onError(e instanceof Error ? e.message : String(e));
      }
    };
    await work().finally(() => {
      setTargetBusy(false);
    });
  };
  // "Journal · heute" – with the journal's name when there are several (#803).
  const journalChoice = (title: string, count: number) =>
    count > 1 ? t(`${journalName(t, title)} · heute`, `${journalName(t, title)} · today`) : t("Journal · heute", "Journal · today");
  const targetChoices = (databases: TargetDatabase[], journals: TargetDatabase[]): TargetChoice[] => [
    { key: "page", databaseId: null, journalId: null, name: pageName, detail: t("Ein Dokument in deinem privaten Bereich", "A document in your private space"), icon: (personal.pageId && personal.pageIcon) || null },
    ...databases.map((d) => ({ key: `database:${d.id}`, databaseId: d.id, journalId: null, name: d.title || t("Ohne Titel", "Untitled"), detail: d.space, icon: shownPageIcon(d.icon, "database") })),
    ...journals.map((j) => ({
      key: `journal:${j.id}`,
      databaseId: null,
      journalId: j.id,
      name: journalChoice(j.title, journals.length),
      detail: [t("Seite von heute", "Today's page"), j.space].filter(Boolean).join(" · "),
      icon: shownPageIcon(j.icon, "journal"),
    })),
  ];
  const isCurrentTarget = (choice: TargetChoice) => {
    if (choice.databaseId) return target?.kind === "database" && target.id === choice.databaseId;
    if (choice.journalId) return target?.kind === "journal" && target.id === choice.journalId;
    return !target || target.kind === "page";
  };
  // Alt+↓ / Alt+↑ in the field (#1023): the next or previous destination at once.
  const cycleTarget = async (step: number) => {
    if (targetBusy || targets.isFetching) return;
    const data = targets.data ?? await readForShortcut();
    if (!data) return;
    const choices = targetChoices(data.databases, data.journals ?? []);
    const next = choices[stepCaptureTarget(Math.max(0, choices.findIndex(isCurrentTarget)), step, choices.length)];
    if (next && !isCurrentTarget(next)) await chooseTarget(next.databaseId, next.journalId);
  };
  // #1024: the due date the text names ("morgen", "Freitag 15:00"), or the
  // first day of a repeat, shown as a chip before saving: "Morgen, Fr. 11. Dez.".
  const draftDate = (() => {
    const now = today();
    const found = draftDue(draft, { today: now, locale, zone: deviceZone() });
    if (!found) return "";
    const days = Math.round((Date.parse(`${found.date}T00:00:00Z`) - Date.parse(`${now}T00:00:00Z`)) / 864e5);
    const date = displayWeekdayDate(new Date(`${found.date}T00:00:00Z`), locale, "short", "UTC");
    const relative = days === 0 ? t("Heute", "Today") : days === 1 ? t("Morgen", "Tomorrow") : "";
    const time = found.time ? ` ${found.time}` : "";
    return `${relative ? `${relative}, ` : ""}${date}${time}`;
  })();
  // #973: the reminder the text asks for, shown as a chip before saving.
  const draftReminder = (() => {
    const found = quickReminder(draft, { today: today(), locale, zone: deviceZone() });
    if (!found) return "";
    const at = reminderLocalDate(found.wall, 0);
    if (!at) return "";
    const time = displayTime(at);
    return found.wall.slice(0, 10) === today() ? time : `${displayWeekdayDate(at, locale, "short")} ${time}`;
  })();
  // #978: the repeat the text names ("jeden Montag"), shown as a chip
  // before saving – a database's record counts from its date, without
  // "nach Erledigung".
  const draftRepeat = useMemo(() => {
    const { rule } = repeatInText(draft);
    if (!rule) return "";
    return taskRepeatText(target?.kind === "database" ? { ...rule, done: undefined } : rule, t);
  }, [draft, target?.kind, t]);
  const add = async () => {
    const text = draft.trim();
    if (!text || adding) return;
    setAdding(true);
    setNotice("");
    try {
      const result = await api<AddResult>("/api/command", {
        action: "task.add",
        workspaceId,
        text,
        today: today(),
        // Which day is today for a journal (#803).
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...((locale === "de" || locale === "en" || locale === "fr") && { locale }),
      });
      setDraft("");
      const lines: string[] = [];
      // The chosen database could not take it: on the own page instead.
      if (result.fallback) lines.push(fallbackText(t, result.fallback, target, pageName));
      // "@name" who cannot open the page or database: not given to them.
      if (result.unassigned) lines.push(unassignedText(t, result, pageName));
      // #973: the reminder "!" asked for – or why there is none.
      if (result.reminder) window.dispatchEvent(new Event(PAGE_REMINDERS_CHANGED));
      else if (result.reminder === null) lines.push(t("Der Zeitpunkt der Erinnerung ist schon vorbei – sie wurde nicht gestellt.", "The reminder's time has already passed – it was not set."));
      setNotice(lines.join(" "));
      await onAdded(result, text);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
    setAdding(false);
    // Ready for the next one (the list may stand at the new task).
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  };
  const show = (key: string) => {
    setSimilarActive(-1);
    onShow(key);
  };
  // While a new task is typed: the open ones like it (#865).
  const similar = addFocused && !targetOpen && !compact ? similarTasks(draft, entries.filter((entry) => !entry.checked), (entry) => searchTexts(entry)[0] || "") : [];
  const intoDatabase = target?.kind === "database" && !target.problem;
  const intoJournal = target?.kind === "journal" && !target.problem;
  const linkName = targetLinkName(t, target, pageName);
  // Where "Aufgabe hinzufügen" writes: the own page or a task database. #1023:
  // a search above the choices, as in quick capture – it has the focus when
  // the panel opens (Tab in the field opens it); typing filters, ↑/↓ move the
  // highlight, Enter or Tab take it, Esc goes back.
  const targetChip = () => {
    const choices = targetDatabases ? targetChoices(targetDatabases, targetJournals) : [];
    const shown = filterCaptureTargets(choices, targetQuery, (c) => [c.name, c.detail]);
    const current = shown.findIndex(isCurrentTarget);
    const active = shown.length ? (targetActive >= 0 ? Math.min(targetActive, shown.length - 1) : Math.max(0, current)) : -1;
    const searching = targetQuery.trim().length > 0;
    const backToField = () => {
      setTargetOpen(false);
      requestAnimationFrame(() => input.current?.focus());
    };
    const take = (choice: TargetChoice | undefined) => {
      if (!choice) return;
      if (isCurrentTarget(choice)) backToField();
      else chooseTarget(choice.databaseId, choice.journalId).catch(reportError);
    };
    return (
      <ChipPopover
        icon={<Tray size={15} />}
        label={targetName(t, target, pageName)}
        name={t(`Ziel: ${targetName(t, target, pageName)}`, `Goes to: ${targetName(t, target, pageName)}`)}
        active={!!target && target.kind !== "page"}
        panelLabel={t("Neue Aufgaben landen in", "New tasks go to")}
        className={`my-tasks-target [&>button>span]:overflow-hidden [&>button>span]:text-ellipsis [&>button>span]:whitespace-nowrap ${compact ? "[&>button]:max-w-32" : "[&>button]:max-w-[12.5rem]"}`}
        panelClassName="my-tasks-target-panel max-h-tasks-target-panel [&>div]:p-1.5"
        open={targetOpen}
        onOpenChange={(open) => {
          // Opened or closed with the chip: Esc goes back to the chip.
          targetFromField.current = false;
          openTargets(open);
        }}
      >
        <div className="chip-panel my-tasks-target-search flex items-center gap-1.5 mt-0 mx-0 mb-1.5 px-2.5 border border-border rounded-md text-muted-foreground focus-within:border-primary">
          <MagnifyingGlass size={14} aria-hidden="true" />
          <input
            type="search"
            role="combobox"
            className="flex-1 [.my-tasks-add_&]:py-[0.4375rem] [.my-tasks-add_&]:text-md"
            value={targetQuery}
            disabled={targetBusy}
            placeholder={t("Ziel suchen …", "Search destinations …")}
            aria-label={t("Ziel suchen", "Search destinations")}
            aria-expanded="true"
            aria-controls={uid("my-tasks-targets")}
            aria-activedescendant={active >= 0 ? `${uid("my-tasks-target")}-${shown[active].key}` : undefined}
            enterKeyHint="go"
            onChange={(e) => {
              setTargetQuery(e.target.value);
              setTargetActive(0);
            }}
            onKeyDown={(e) => {
              const key = captureSearchKey({ ...e, isComposing: e.nativeEvent.isComposing });
              if (key === "down" || key === "up") {
                e.preventDefault();
                setTargetActive(stepCaptureTarget(Math.max(0, active), key === "down" ? 1 : -1, shown.length));
              } else if (key === "choose") {
                e.preventDefault();
                take(shown[active]);
              } else if (key === "close" && targetFromField.current) {
                e.preventDefault();
                e.stopPropagation();
                backToField();
              }
            }}
          />
        </div>
        <fieldset
          id={uid("my-tasks-targets")}
          className="chip-panel chip-options my-tasks-targets [&>label[data-highlight]]:outline-2 [&>label[data-highlight]]:outline-primary [&>label[data-highlight]]:-outline-offset-2"
          disabled={targetBusy}
          // Enter on a choice does not add the half-typed task (the panel sits in the form).
          onKeyDown={(e) => e.key === "Enter" && e.target instanceof HTMLInputElement && e.preventDefault()}
        >
          <legend className="sr-only">{t("Neue Aufgaben landen in", "New tasks go to")}</legend>
          {!targetDatabases && (
            <label data-active={!target || target.kind === "page"}>
              <input type="radio" name={uid("my-tasks-target")} checked={!target || target.kind === "page"} onChange={() => chooseTarget(null).catch(reportError)} />
              <span>
                {pageName}
                <small>{t("Ein Dokument in deinem privaten Bereich", "A document in your private space")}</small>
              </span>
            </label>
          )}
          {!searching && target && target.kind !== "page" && !(target.kind === "database" ? targetDatabases : targetDatabases && targetJournals)?.some((d) => d.id === target.id) && (
            <label data-active="true">
              <input type="radio" name={uid("my-tasks-target")} checked readOnly />
              <span>
                {targetName(t, target, pageName)}
                <small>
                  {target.problem
                    ? t("Nimmt gerade keine Aufgaben an", "Takes no tasks right now")
                    : target.kind === "journal"
                      ? t("Seite von heute", "Today's page")
                      : t("Datenbank", "Database")}
                </small>
              </span>
            </label>
          )}
          {!targetDatabases && targets.isError ? (
            <button type="button" className="button" disabled={targets.isFetching} onClick={() => targets.refetch().catch(reportError)}>
              {t("Erneut versuchen", "Retry")}
            </button>
          ) : !targetDatabases ? (
            <p className="muted mt-1 mx-2.5 mb-1.5 text-sm">{t("Wird geladen …", "Loading …")}</p>
          ) : (
            shown.map((choice, index) => (
              <label key={choice.key} data-active={isCurrentTarget(choice)} data-highlight={index === active || undefined}>
                <input
                  id={`${uid("my-tasks-target")}-${choice.key}`}
                  type="radio"
                  name={uid("my-tasks-target")}
                  tabIndex={-1}
                  checked={isCurrentTarget(choice)}
                  onChange={() => chooseTarget(choice.databaseId, choice.journalId).catch(reportError)}
                />
                <span>
                  {choice.icon === null ? (
                    choice.name
                  ) : (
                    <span className="my-tasks-target-name inline-flex items-center gap-1.5">
                      <PageIcon name={choice.icon} size={14} />
                      {choice.name}
                    </span>
                  )}
                  <small>{choice.detail}</small>
                </span>
              </label>
            ))
          )}
          {targetDatabases && searching && !shown.length && <p className="muted mt-1 mx-2.5 mb-1.5 text-sm">{t("Kein Ziel gefunden.", "No destination found.")}</p>}
          {targetDatabases && !targetDatabases.length && !searching && (
            <p className="muted mt-1 mx-2.5 mb-1.5 text-sm">
              {t(
                "Keine Datenbank mit Status oder Erledigt-Häkchen, in der du Einträge erstellen darfst.",
                "No database with a status or a done checkbox that you may add records to.",
              )}
            </p>
          )}
        </fieldset>
      </ChipPopover>
    );
  };
  return (
    <>
      {personal.canAdd && (
        <form
          className={`my-tasks-add relative display-grid grid-cols-[auto_1fr_auto] items-center gap-x-2.5 gap-y-1 mt-0 mx-0 ${compact ? "mb-2" : "mb-3"} py-0 pr-1.5 pl-3 border border-border rounded-control bg-surface text-muted-foreground focus-within:border-primary focus-within:shadow-field-glow [&_input]:min-w-0 ${compact ? "[&_input]:py-2 [&_input]:text-md" : "[&_input]:py-[0.6875rem] [&_input]:text-base"} [&_input]:px-0 [&_input]:[border:0] [&_input]:[outline:0] [&_input]:[background:transparent] [&_input]:text-foreground [&_input]:shadow-off`}
          // The hint shows while there is text: not on focus alone, which
          // would move the filter below away from a click that blurs the field.
          data-typing={draft.length > 0 || undefined}
          onSubmit={(e) => {
            e.preventDefault();
            add().catch(reportError);
          }}
        >
          <Plus size={16} aria-hidden="true" />
          <input
            ref={input}
            type="text"
            value={draft}
            maxLength={500}
            disabled={adding}
            enterKeyHint="done"
            placeholder={t("Aufgabe hinzufügen …", "Add a task …")}
            aria-label={t("Aufgabe hinzufügen", "Add a task")}
            aria-describedby={uid("my-tasks-add-hint")}
            // The open tasks like it (#865): ↓ goes into the list, Enter on
            // an untouched list still adds the new task.
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={similar.length > 0}
            aria-controls="my-tasks-similar"
            aria-activedescendant={similar[similarActive] ? `my-tasks-similar-${similarActive}` : undefined}
            onChange={(e) => {
              setDraft(e.target.value);
              setSimilarActive(-1);
            }}
            onFocus={() => setAddFocused(true)}
            onBlur={() => {
              setAddFocused(false);
              setSimilarActive(-1);
            }}
            onKeyDown={(e) => {
              // #1023: Tab searches the destination, Alt+↓/↑ switches it – as in quick capture.
              const capture = captureFieldKey({ ...e, isComposing: e.nativeEvent.isComposing });
              if (capture === "open") {
                e.preventDefault();
                targetFromField.current = true;
                openTargets(true);
                return;
              }
              if (capture) {
                e.preventDefault();
                cycleTarget(capture === "next" ? 1 : -1).catch(reportError);
                return;
              }
              if (e.key === "ArrowDown" && similar.length) {
                e.preventDefault();
                setSimilarActive((i) => Math.min(i + 1, similar.length - 1));
              } else if (e.key === "ArrowUp" && similarActive >= 0) {
                e.preventDefault();
                setSimilarActive((i) => i - 1);
              } else if (e.key === "Enter" && similar[similarActive]) {
                e.preventDefault();
                show(similar[similarActive].key);
              } else if (e.key === "Escape") {
                if (similarActive >= 0) setSimilarActive(-1);
                else setDraft("");
              }
            }}
          />
          {targetChip()}
          {/* What the text sets besides the task: its due date (#1024), its
              repeat (#978) and its reminder (#973), on a line of their own
              below the field – with the icons of the property chips (#1121). */}
          {(draftDate || draftRepeat || draftReminder) && (
            <span className="my-tasks-add-chips col-start-2 flex flex-wrap gap-1.5 no-select">
              {draftDate && (
                <span className={`my-tasks-date-chip ${DRAFT_CHIP}`} title={t("Fälligkeit", "Due date")}>
                  <PropertyChipIcon type="date" />
                  {draftDate}
                </span>
              )}
              {draftRepeat && (
                <span className={`my-tasks-repeat-chip ${DRAFT_CHIP}`} title={t("Wiederholung", "Repeat||noun")}>
                  <PropertyChipIcon icon={REPEAT_ICON} />
                  {draftRepeat}
                </span>
              )}
              {draftReminder && (
                <span className={`my-tasks-reminder-chip ${DRAFT_CHIP}`} title={t("Erinnerung", "Reminder")}>
                  <PropertyChipIcon icon={REMINDER_ICON} />
                  {draftReminder}
                </span>
              )}
            </span>
          )}
          <small id={uid("my-tasks-add-hint")} className={`my-tasks-add-hint col-start-2 pb-[0.5625rem] text-sm text-muted-foreground ${draft.length > 0 ? "block" : "hidden"}`}>
            {intoJournal
              ? t(
                  `Enter erstellt sie im heutigen Tag von „${linkName}“ – „morgen“ oder „Freitag“ setzen das Datum.`,
                  `Enter adds it to today in “${linkName}” – “tomorrow” or “Friday” set the date.`,
                )
              : intoDatabase
                ? t(
                    `Enter erstellt sie als Eintrag in „${targetName(t, target, pageName)}“ – „morgen“ oder „Freitag“ setzen das Fälligkeitsdatum, @Name die Person.`,
                    `Enter adds it as a record to “${targetName(t, target, pageName)}” – “tomorrow” or “Friday” set the due date, @name the person.`,
                  )
                : t(`Enter erstellt sie auf deiner Seite „${pageName}“ – „morgen“ oder „Freitag“ setzen das Datum.`, `Enter adds it to your page “${pageName}” – “tomorrow” or “Friday” set the date.`)}{" "}
            {t("„jeden Montag“ oder „alle 2 Wochen“ wiederholen sie.", "“every Monday” or “every 2 weeks” repeat it.")}{" "}
            {t("„!“ erinnert zur Fälligkeit, „!30m“, „!1h“, „!1d“ so lange vorher.", "“!” reminds at the due time, “!30m”, “!1h”, “!1d” that long before.")}
          </small>
          {similar.length > 0 && (
            <div className="my-tasks-similar absolute top-[calc(100%+0.25rem)] left-0 right-0 z-20 p-1.5 border border-border rounded-md bg-surface shadow-similar">
              <p className="mt-0.5 mx-2 mb-1 text-sm text-muted-foreground" id="my-tasks-similar-head">
                {t("Schon offen – ↓ zum Auswählen", "Already open – ↓ to choose")}
              </p>
              <div id="my-tasks-similar" role="listbox" aria-labelledby="my-tasks-similar-head" className="m-0 p-0 list-none">
                {similar.map((entry, index) => {
                  const [title, where] = searchTexts(entry);
                  return (
                    <div
                      key={entry.key}
                      id={`my-tasks-similar-${index}`}
                      role="option"
                      aria-selected={index === similarActive}
                      className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-h-9 py-1.5 px-2 rounded-control cursor-pointer hover-any:bg-hover aria-selected:bg-hover aria-selected:outline-2 aria-selected:outline-primary aria-selected:-outline-offset-2"
                      // The field keeps the focus.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => show(entry.key)}
                    >
                      <span className="flex-[1_1_12.5rem] min-w-0 text-foreground wrap-anywhere">{title || t("Ohne Text", "No text")}</span>
                      <span className="inline-flex items-center gap-1.25 min-w-0 text-sm text-secondary-text">
                        {entry.kind === "task" ? <PageIcon name={taskSourceIcon(entry.task)} size={13} /> : <PageIcon name={shownPageIcon(entry.record.icon, "database")} size={13} />}
                        <span className="max-w-55 overflow-hidden text-ellipsis whitespace-nowrap">{where || t("Ohne Titel", "Untitled")}</span>
                        {entry.due && <span className={`task-due task-due-${dueState(entry.due, false)} m-0`}>{dueLabel(entry.due)}</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </form>
      )}
      {personal.canAdd && target && target.kind !== "page" && target.problem && !notice && (
        <p className={`${compact ? NOTICE_COMPACT : NOTICE} my-tasks-target-problem`} role="status">
          {fallbackText(t, target.problem, target, pageName)}
        </p>
      )}
      {notice && (
        <p className={compact ? NOTICE_COMPACT : NOTICE} role="status">
          {notice}
        </p>
      )}
    </>
  );
}
