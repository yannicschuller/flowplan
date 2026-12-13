"use client";
// A plan in "KI fragen" (#462): the steps the AI proposes for an
// instruction, each with a preview and a checkbox, in the conversation of
// the panel (on phones inside its sheet). Nothing changes before
// "Ausführen"; the server checks every step again and runs it as the person
// (modules/ai/plan.ts). Steps that use what another step creates are deselected
// with it, and say why; what is not possible is greyed out with the reason.
// Right after running, "Alles rückgängig" takes the whole plan back.
// Keyboard: ↑/↓ move between the steps, Space ticks, ⌘/Ctrl+Enter runs.
// Loaded only when a plan is shown (modules/ai/ui/ai-ask.tsx).
import { aiError } from "./ai-error";
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowCounterClockwise,
  ArrowRight,
  ArrowSquareOut,
  ArrowsLeftRight,
  Check,
  CheckSquare,
  Database,
  FilePlus,
  LinkSimple,
  ListChecks,
  PencilSimple,
  PencilSimpleLine,
  Play,
  Table,
  Tag,
  TextAlignLeft,
  TextT,
  TreeStructure,
  Warning,
  X,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { serverMessage } from "@/modules/i18n/server-message";
import { runAiPlan, undoAiPlan } from "@/modules/ai/client";
import { dependents, effectiveSelection, readItemText, type PlanPreview, type PlanReadItem, type PlanStepResult, type PlanTokens, type PlanUndoResult } from "@/modules/ai/plan-shared";
import { cn } from "@/modules/ui/cn";

// A line under a step: a warning, why it cannot run, its result.
const STEP_LINE = "m-0 flex flex-wrap items-center gap-1.25 text-sm";
const NOTE = "m-0 text-sm-plus text-muted-foreground";
const DONE = "ai-plan-done text-sm-plus text-secondary-text";
// The arrow line of a move or link.
const MOVE = "flex flex-wrap items-center gap-1 text-secondary-text";
const CHIP_LIST = "flex flex-wrap gap-1";

// The plan as the conversation keeps it (session storage of the tab).
export type PlanState = {
  summary: string;
  steps: PlanPreview[];
  read: PlanReadItem[];
  tokens: PlanTokens;
  stopped?: "rounds" | "quota" | "size";
  // The AI quota is nearly used up (reading went on).
  quotaLow?: boolean;
  // What the person ticked (a dependent step shows unticked while what it needs is not).
  chosen: number[];
  phase: "preview" | "running" | "done" | "undoing" | "undone";
  results?: PlanStepResult[];
  undone?: PlanUndoResult[];
  error?: string;
};

const ICONS = {
  create_page: FilePlus,
  create_database: Database,
  create_tasks: ListChecks,
  append_text: TextAlignLeft,
  create_record: Table,
  update_record: PencilSimple,
  insert_link: LinkSimple,
  set_relation: ArrowsLeftRight,
  rename_page: TextT,
  move_page: TreeStructure,
  set_properties: Tag,
  edit_text: PencilSimpleLine,
} as const;
const isTool = (tool: string): tool is keyof typeof ICONS => Object.hasOwn(ICONS, tool);

export function AiPlanCard({
  workspaceId,
  plan,
  onChange,
  onOpen,
}: {
  workspaceId: string;
  plan: PlanState;
  onChange: (next: PlanState) => void;
  onOpen: (pageId: string, rowId?: string) => void;
}) {
  const t = useT();
  const list = useRef<HTMLUListElement | null>(null);
  const [showRead, setShowRead] = useState(false);
  const { selected, blockedBy } = useMemo(() => effectiveSelection(plan.steps, plan.chosen), [plan.steps, plan.chosen]);
  const results = new Map((plan.results || []).map((r) => [r.index, r]));
  const undone = new Map((plan.undone || []).map((r) => [r.index, r]));
  const editing = plan.phase === "preview";
  const count = selected.size;

  const label = (step: PlanPreview) =>
    ({
      create_page: step.step && step.step.parentId ? t("Unterseite anlegen", "Create sub-page") : t("Seite anlegen", "Create page"),
      create_database: t("Datenbank anlegen", "Create database"),
      create_tasks: t("Aufgaben anlegen", "Create tasks"),
      append_text: t("Text anfügen", "Append text"),
      create_record: t("Eintrag anlegen", "Create record"),
      update_record: t("Eintrag ändern", "Change record"),
      insert_link: t("Link einfügen", "Insert link"),
      set_relation: t("Einträge verknüpfen", "Link records"),
      rename_page: t("Umbenennen", "Rename"),
      move_page: t("Verschieben", "Move"),
      set_properties: t("Tags und Eigenschaften", "Tags and properties"),
      edit_text: t("Text ändern (als Vorschlag)", "Change text (as suggestions)"),
    })[step.tool] || t("Schritt", "Step");

  const toggle = (index: number, on: boolean) => {
    const chosen = new Set(plan.chosen);
    if (on) chosen.add(index);
    else chosen.delete(index);
    onChange({ ...plan, chosen: [...chosen].sort((a, b) => a - b) });
  };
  const pending = useRef(false);
  const run = async () => {
    if (!editing || !count || pending.current) return;
    pending.current = true;
    const steps = plan.steps.filter((s) => selected.has(s.index) && s.step).map((s) => ({ index: s.index, step: s.step }));
    onChange({ ...plan, phase: "running", error: undefined });
    try {
      onChange({ ...plan, phase: "done", results: await runAiPlan(workspaceId, steps), error: undefined });
    } catch (e) {
      onChange({ ...plan, phase: "preview", error: aiError(e) });
    } finally {
      pending.current = false;
    }
  };
  const undoAll = async () => {
    const undo = (plan.results || []).filter((r) => r.ok && r.undo).map((r) => ({ index: r.index, undo: r.undo! }));
    if (!undo.length || pending.current || plan.phase !== "done") return;
    pending.current = true;
    onChange({ ...plan, phase: "undoing", error: undefined });
    try {
      onChange({ ...plan, phase: "undone", undone: await undoAiPlan(workspaceId, undo), error: undefined });
    } catch (e) {
      onChange({ ...plan, phase: "done", error: aiError(e) });
    } finally {
      pending.current = false;
    }
  };
  // ↑/↓ between the steps that can be ticked; ⌘/Ctrl+Enter runs.
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && editing) {
      e.preventDefault();
      return run();
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const boxes = [...(list.current?.querySelectorAll<HTMLInputElement>("input[type=checkbox]:not(:disabled)") || [])];
    const at = boxes.findIndex((box) => box === document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    boxes[Math.max(0, Math.min(boxes.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  const ok = (plan.results || []).filter((r) => r.ok).length;
  const undoable = (plan.results || []).some((r) => r.ok && r.undo);
  const readText = (item: PlanReadItem) => readItemText(item, t, true);

  return (
    <section className="ai-plan display-grid min-w-0 gap-2" aria-label={t("Plan der KI", "The AI’s plan")} onKeyDown={keys}>
      <header className="display-grid gap-1">
        <p className="m-0 text-sm text-muted-foreground [&_strong]:font-semibold [&_strong]:text-foreground">
          <strong>{plan.steps.length === 1 ? t("1 Schritt", "1 step") : t(`${plan.steps.length} Schritte`, `${plan.steps.length} steps`)}</strong>
          <span> · </span>
          <span>{t(`${(plan.tokens.input + plan.tokens.output).toLocaleString()} Tokens`, `${(plan.tokens.input + plan.tokens.output).toLocaleString()} tokens`)}</span>
          {plan.read.length > 0 && (
            <>
              <span> · </span>
              <button type="button" className="p-0 text-accent-strong underline underline-offset-2" aria-expanded={showRead} onClick={() => setShowRead((v) => !v)}>
                {t(`Gelesen (${plan.read.length})`, `What the AI read (${plan.read.length})`)}
              </button>
            </>
          )}
        </p>
        {showRead && (
          <ul className="m-0 pl-4.5 text-sm text-muted-foreground">
            {plan.read.map((item, i) => (
              <li key={i}>{readText(item)}</li>
            ))}
          </ul>
        )}
        {plan.stopped === "quota" && (
          <p className={NOTE}>{t("Dein KI-Kontingent ist aufgebraucht – die KI hat mit dem geplant, was sie bis dahin gelesen hatte.", "Your AI quota is used up – the AI planned with what it had read so far.")}</p>
        )}
        {plan.quotaLow && plan.stopped !== "quota" && <p className={NOTE}>{t("Dein KI-Kontingent ist fast aufgebraucht", "Your AI quota is almost used up")}</p>}
        {editing && plan.steps.length > 0 && (
          <p className={NOTE}>{t("Erst „Ausführen“ ändert etwas – mit deinen Rechten. Prüfe die Schritte und wähle ab, was nicht passieren soll.", "Nothing changes before “Run” – and only with your permissions. Check the steps and untick what should not happen.")}</p>
        )}
        {!plan.steps.length && <p className={NOTE}>{t("Die KI hat keinen Schritt vorgeschlagen.", "The AI proposed no step.")}</p>}
      </header>
      <ul className="m-0 display-grid list-none gap-1.5 p-0" ref={list}>
        {plan.steps.map((step) => {
          const Icon = isTool(step.tool) ? ICONS[step.tool] : CheckSquare;
          const waiting = blockedBy.get(step.index);
          const result = results.get(step.index);
          const back = undone.get(step.index);
          const ticked = selected.has(step.index);
          const others = dependents(plan.steps, step.index).filter((i) => plan.chosen.includes(i));
          return (
            <li key={step.index} className={cn(
                "ai-plan-step display-grid min-w-0 gap-1.5 rounded-md border border-border bg-background px-2.5 py-2",
                step.unmentioned && "border-signal-edge",
                (!step.ok || (!ticked && editing)) && "opacity-60",
              )}>
              <label className="flex min-w-0 cursor-pointer flex-wrap items-center gap-1.5 text-md [&>input]:m-0 [&>svg]:flex-none [&>svg]:text-secondary-text">
                <input
                  type="checkbox"
                  disabled={!step.ok || !editing || waiting !== undefined}
                  checked={step.ok && ticked}
                  aria-describedby={`plan-step-${step.index}-why`}
                  onChange={(e) => toggle(step.index, e.target.checked)}
                />
                <span className="min-w-4 text-right text-xs-plus tabular-nums text-muted-foreground" aria-hidden="true">
                  {step.index + 1}
                </span>
                <Icon size={15} aria-hidden="true" />
                <strong>{label(step)}</strong>
                {step.view.target && <span className="min-w-0 truncate text-muted-foreground before:content-['·_']">{step.view.target}</span>}
              </label>
              {step.unmentioned && step.ok && (
                <p className={cn("ai-plan-flag text-signal", STEP_LINE)}>
                  <Warning size={13} aria-hidden="true" /> {t("Ändert eine Seite, die du nicht genannt hast.", "Changes a page you did not name.")}
                </p>
              )}
              {step.ok && <StepPreview step={step} />}
              <div id={`plan-step-${step.index}-why`}>
                {!step.ok && <p className={cn(STEP_LINE, "text-muted-foreground")}>{serverMessage(step.problem || "Der Schritt ist nicht möglich.")}</p>}
                {step.ok && waiting !== undefined && editing && (
                  <p className={cn(STEP_LINE, "text-muted-foreground")}>
                    {t(`Hängt von Schritt ${waiting + 1} ab, der nicht ausgeführt wird.`, `Depends on step ${waiting + 1}, which will not run.`)}
                  </p>
                )}
                {step.ok && editing && !ticked && waiting === undefined && others.length > 0 && (
                  <p className={cn(STEP_LINE, "text-muted-foreground")}>
                    {t(
                      `Abgewählt – damit entfallen auch die Schritte ${others.map((i) => i + 1).join(", ")}.`,
                      `Unticked – steps ${others.map((i) => i + 1).join(", ")} depend on it and are left out too.`,
                    )}
                  </p>
                )}
              </div>
              {result && (
                <p className={cn("ai-plan-result", STEP_LINE, result.ok ? "text-accent-strong" : "text-signal")} role="status">
                  {back ? (
                    back.ok ? (
                      <>
                        <ArrowCounterClockwise size={13} aria-hidden="true" /> {t("Zurückgenommen", "Undone")}
                      </>
                    ) : (
                      <>
                        <X size={13} aria-hidden="true" /> {serverMessage(back.error || "Der Schritt ist nicht möglich.")}
                      </>
                    )
                  ) : result.ok ? (
                    <>
                      <Check size={13} aria-hidden="true" /> {t("Erledigt", "Done")}
                      {result.pageId && (
                        <button type="button" className="gap-0.75 px-1 py-0 text-accent-strong" onClick={() => onOpen(result.pageId!, result.rowId)}>
                          <ArrowSquareOut size={13} aria-hidden="true" /> {t("Öffnen", "Open")}
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <X size={13} aria-hidden="true" /> {serverMessage(result.error || "Der Schritt ist nicht möglich.")}
                    </>
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {plan.error && (
        <p className="error m-0" role="alert">
          {plan.error}
        </p>
      )}
      <footer className="no-select position-sticky bottom-0 flex flex-wrap items-center gap-2 bg-background px-0 pt-1.5 pb-0.5">
        {(plan.phase === "preview" || plan.phase === "running") && plan.steps.some((s) => s.ok) && (
          <>
            <button type="button" className="button primary compact" disabled={!count || plan.phase === "running"} onClick={run}>
              <Play size={14} aria-hidden="true" /> {plan.phase === "running" ? t("Wird ausgeführt …", "Running …") : t(`Ausführen (${count})`, `Run (${count})`)}
            </button>
            <span className="text-xs-plus text-muted-foreground" aria-hidden="true">
              ⌘↵
            </span>
          </>
        )}
        {(plan.phase === "done" || plan.phase === "undoing") && (
          <>
            <span className={DONE} role="status">
              {t(`${ok} von ${plan.results?.length || 0} Schritten ausgeführt.`, `${ok} of ${plan.results?.length || 0} steps run.`)}
            </span>
            {undoable && (
              <button type="button" className="button compact" disabled={plan.phase === "undoing"} onClick={undoAll}>
                <ArrowCounterClockwise size={14} aria-hidden="true" /> {plan.phase === "undoing" ? t("Wird zurückgenommen …", "Undoing …") : t("Alles rückgängig", "Undo all")}
              </button>
            )}
          </>
        )}
        {plan.phase === "undone" && (
          <span className={DONE} role="status">
            {t("Der Plan ist zurückgenommen. Frühere Stände findest du im Versionsverlauf der Seiten.", "The plan is undone. Earlier states are in the pages’ version history.")}
          </span>
        )}
      </footer>
    </section>
  );
}

// What one step will do: the new page and its text, the link, from → to,
// the properties, the text changes.
function StepPreview({ step }: { step: PlanPreview }) {
  const t = useT();
  const v = step.view;
  const parts: ReactNode[] = [];
  if (v.title && step.tool !== "rename_page") parts.push(<p key="title" className="font-semibold">{v.title}</p>);
  if (v.from !== undefined && v.to !== undefined)
    parts.push(
      <p key="move" className={MOVE}>
        <span>{v.from || "–"}</span> <ArrowRight size={12} aria-label={t("zu", "to")} /> <span>{v.to}</span>
      </p>,
    );
  if (v.link)
    parts.push(
      <p key="link" className={MOVE}>
        <LinkSimple size={12} aria-hidden="true" /> <span>{v.link.to}</span>
        <span className="muted"> {v.link.heading ? t(`unter „${v.link.heading}“`, `under “${v.link.heading}”`) : t("am Ende", "at the end")}</span>
      </p>,
    );
  if (v.markdown) parts.push(<pre key="text" className="max-h-35 overflow-auto rounded-[0.375rem] bg-surface px-2 py-1.5 font-ui text-sm whitespace-pre-wrap wrap-anywhere">{v.markdown}</pre>);
  if (v.tasks)
    parts.push(
      <ul key="tasks" className="list-none pl-1">
        {v.tasks.map((task, i) => (
          <li key={i}>
            ☐ {task.text}
            {task.assignee && <span className="chip">@{task.assignee}</span>}
            {task.due && <span className="chip">{task.due}</span>}
          </li>
        ))}
      </ul>,
    );
  if (v.fields)
    parts.push(
      <p key="fields">
        {v.fields.map((f) => f.name).join(" · ")}
        {!!v.records && <span className="muted"> · {v.records === 1 ? t("1 Beispieleintrag", "1 example record") : t(`${v.records} Beispieleinträge`, `${v.records} example records`)}</span>}
      </p>,
    );
  if (v.tags)
    parts.push(
      <p key="tags" className={CHIP_LIST}>
        {v.tags.add.map((tag) => (
          <span key={`+${tag}`} className="chip">
            + {tag}
          </span>
        ))}
        {v.tags.remove.map((tag) => (
          <span key={`-${tag}`} className="chip line-through">
            − {tag}
          </span>
        ))}
      </p>,
    );
  if (v.cells)
    parts.push(
      <dl key="cells" className="display-grid gap-0.5 [&_dd]:m-0 [&_dd]:wrap-anywhere [&_dt]:text-muted-foreground [&>div]:flex [&>div]:gap-1.5">
        {v.cells.map((cell, i) => (
          <div key={i}>
            <dt>{cell.name}</dt>
            <dd>{cell.value || "–"}</dd>
          </div>
        ))}
      </dl>,
    );
  if (v.diff)
    parts.push(
      <div key="diff" className="display-grid max-h-55 gap-1.5 overflow-auto [&_del]:text-muted-foreground [&_del]:decoration-signal [&_ins]:bg-inserted [&_ins]:no-underline">
        {v.diff.map((d, i) => (
          <div key={i} className="display-grid gap-0.5 whitespace-pre-wrap wrap-anywhere">
            {d.before && <del>{d.before}</del>}
            {d.after && <ins>{d.after}</ins>}
          </div>
        ))}
      </div>,
    );
  return parts.length ? <div className="display-grid min-w-0 gap-1 text-sm-plus [&>*]:m-0">{parts}</div> : null;
}
