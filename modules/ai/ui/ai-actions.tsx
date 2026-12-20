"use client";
// AI actions: what the AI proposes (pages, tasks, text, records) as a
// preview with checkboxes. Nothing is written before "Ausführen"; the
// server checks every action again and runs it as the person
// (modules/ai/actions.ts). Created pages and records can be moved to the trash
// right here; appended text and changed records have their version history.
import { useSubscription } from "@/modules/ui/ui/effects";
import { aiError } from "./ai-error";
import { useCallback, useRef, useState } from "react";
import { ArrowCounterClockwise, ArrowSquareOut, CheckSquare, FilePlus, ListChecks, Play, Sparkle, TextAlignLeft, Table, PencilSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api } from "@/modules/ui/ui/ui";
import { AiProviderFooter } from "@/modules/ui/ui/ai-context";
import { proposeAiActions, runAiActions, type ActionPreview, type ActionResult } from "@/modules/ai/client";
import { serverMessage } from "@/modules/i18n/server-message";
import { pageLocationHash } from "@/modules/ui/page-location";
import type { DatabaseNote } from "@/modules/ai/database-note";
import { DatabaseNotes } from "./ai-database-notes";
import { cn } from "@/modules/ui/cn";
import { THINKING } from "./ai-parts";
import { ACTION_RESULTS } from "./ai-action-parts";

// The list of actions (proposed, then run) and one action in it.
const LIST = "display-grid list-none gap-2 p-0";
const ITEM = "display-grid min-w-0 gap-1.5 rounded-md border border-border bg-background px-3 py-2.5";
// A chip after a task (who, when).
const TASK_CHIP = "chip ml-1.5";

export type AiActionsRequest = {
  instruction: string;
  // The answer, text or transcript the actions are made from.
  context?: string;
  pageId?: string | null;
  sources?: { pageId: string; rowId?: string | null }[];
  mode?: "general" | "transcript";
};

// Hosts of the web addresses a proposed text names (shown before running).
function linkHosts(markdown: string) {
  return [...new Set([...markdown.matchAll(/https?:\/\/([^\s/?#)>\]"'<]+)/gi)].map((m) => m[1].toLowerCase()))].slice(0, 10);
}

const ICONS = { create_page: FilePlus, create_tasks: ListChecks, append_text: TextAlignLeft, create_record: Table, update_record: PencilSimple } as const;
const isTool = (tool: string): tool is keyof typeof ICONS => Object.hasOwn(ICONS, tool);

function openHash(hash: string) {
  location.hash = hash;
}

export function AiActionsPanel({
  workspaceId,
  request,
  onClose,
  onFinished,
  onOpen,
}: {
  workspaceId: string;
  request: AiActionsRequest | null;
  onClose: () => void;
  // Closing after the actions ran (instead of onClose): the writing
  // assistant that asked is then done as well (#400).
  onFinished?: () => void;
  // Opens a created page or record (default: by the address).
  onOpen?: (pageId: string, rowId?: string) => void;
}) {
  const t = useT();
  const [phase, setPhase] = useState<"proposing" | "preview" | "running" | "done" | "error">("proposing");
  const [previews, setPreviews] = useState<ActionPreview[]>([]);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [results, setResults] = useState<ActionResult[]>([]);
  const [undone, setUndone] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  // Databases whose records were in the prompt.
  const [databases, setDatabases] = useState<DatabaseNote[]>([]);
  const controller = useRef<AbortController | null>(null);

  const toolLabel = (tool: string) =>
    ({
      create_page: t("Seite erstellen", "Create page"),
      create_tasks: t("Aufgaben erstellen", "Create tasks"),
      append_text: t("Text anfügen", "Append text"),
      create_record: t("Eintrag erstellen", "Create record"),
      update_record: t("Eintrag ändern", "Change record"),
    })[tool] || t("Aktion", "Action");

  const [undoing, setUndoing] = useState<number | null>(null);
  const propose = useCallback(() => {
    if (!request) return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setPhase("proposing");
    setError("");
    setResults([]);
    setUndone(new Set());
    setUndoing(null);
    setDatabases([]);
    proposeAiActions({ workspaceId, ...request, signal: abort.signal }).then(({ actions: list, databases: read }) => {
      if (abort.signal.aborted) return;
      setPreviews(list);
      setDatabases(read);
      setChosen(new Set(list.filter((p) => p.ok).map((p) => p.index)));
      setPhase("preview");
    }).catch((e) => {
      if (abort.signal.aborted) return;
      setError(aiError(e));
      setPhase("error");
    });
  }, [request, workspaceId]);
  useSubscription(() => {
    propose();
    return () => controller.current?.abort();
  }, [propose]);

  const execute = async () => {
    const picked = previews.filter((p) => p.ok && p.action && chosen.has(p.index));
    const current = controller.current;
    if (!picked.length || phase !== "preview" || !current || current.signal.aborted) return;
    setPhase("running");
    setError("");
    try {
      const done = await runAiActions(
        workspaceId,
        picked.map((p) => p.action),
      );
      if (current.signal.aborted) return;
      // Results come back in the order sent: map them to the previews.
      setResults(done.map((r, i) => ({ ...r, index: picked[i].index })));
      setPhase("done");
    } catch (e) {
      if (current.signal.aborted) return;
      setError(aiError(e));
      setPhase("preview");
    }
  };
  const undo = async (result: ActionResult) => {
    const current = controller.current;
    if (!result.undo || undoing !== null || !current || current.signal.aborted) return;
    setUndoing(result.index);
    setError("");
    try {
      await api("/api/command", result.undo);
      if (!current.signal.aborted) setUndone((set) => new Set(set).add(result.index));
    } catch (e) {
      if (!current.signal.aborted) setError(aiError(e));
    }
    if (!current.signal.aborted) setUndoing(null);
  };
  const close = () => (phase === "done" && onFinished ? onFinished() : onClose());
  const open = (pageId: string, rowId?: string) => {
    if (onOpen) onOpen(pageId, rowId);
    else openHash(pageLocationHash({ pageId, rowId }));
    close();
  };

  const okCount = results.filter((r) => r.ok).length;
  return (
    <Modal sheet open={!!request} onClose={close} title={t("KI-Aktionen", "AI actions")} wide className="ai-actions">
      {phase === "proposing" && (
        <p className={THINKING} aria-live="polite">
          <Sparkle size={14} /> {t("Die KI schlägt Aktionen vor …", "The AI is proposing actions …")}
        </p>
      )}
      {phase === "error" && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {(phase === "preview" || phase === "running") && (
        <>
          <p className="muted">
            {previews.length
              ? t("Wähle, was ausgeführt werden soll. Erst „Ausführen“ ändert etwas – mit deinen Rechten.", "Choose what to run. Nothing changes before “Run” – and only with your permissions.")
              : t("Die KI hat keine Aktion vorgeschlagen.", "The AI proposed no action.")}
          </p>
          <DatabaseNotes notes={databases} />
          <ul className={cn("ai-action-list", LIST, "mx-0 my-2.5")}>
            {previews.map((p) => {
              const Icon = isTool(p.tool) ? ICONS[p.tool] : CheckSquare;
              return (
                <li key={p.index} className={cn(ITEM, !p.ok && "opacity-75")}>
                  <label className="flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={!p.ok || phase === "running"}
                      checked={p.ok && chosen.has(p.index)}
                      onChange={(e) =>
                        setChosen((set) => {
                          const next = new Set(set);
                          if (e.target.checked) next.add(p.index);
                          else next.delete(p.index);
                          return next;
                        })
                      }
                    />
                    <Icon size={16} aria-hidden />
                    <strong>{toolLabel(p.tool)}</strong>
                    {p.view.target && <span className="muted"> · {p.view.target}</span>}
                  </label>
                  {p.problem && <p className="error small">{serverMessage(p.problem)}</p>}
                  {p.view.title && <p className="m-0 font-semibold">{p.view.title}</p>}
                  {p.view.tasks && (
                    <ul className="m-0 list-none pl-1">
                      {p.view.tasks.map((task, i) => (
                        <li key={i}>
                          ☐ {task.text}
                          {task.assignee && <span className={TASK_CHIP}>@{task.assignee}</span>}
                          {task.due && <span className={TASK_CHIP}>{task.due}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {p.view.cells && (
                    <dl className="m-0 display-grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5">
                      {p.view.cells.map((cell, i) => (
                        <div key={i} className="contents">
                          <dt className="text-muted-foreground">{cell.name}</dt>
                          <dd className="m-0 wrap-anywhere">{cell.value || "–"}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {/* The whole text (scrolls), and the addresses its links lead to – images are never kept (modules/ai/actions.ts). */}
                  {p.view.markdown && <pre className="m-0 max-h-45 overflow-auto rounded-[0.5rem] bg-surface p-2 font-ui text-md whitespace-pre-wrap">{p.view.markdown}</pre>}
                  {p.view.markdown && linkHosts(p.view.markdown).length > 0 && (
                    <p className="mx-0 mt-1 mb-0 text-sm wrap-anywhere text-muted-foreground">
                      {t("Enthält Links zu:", "Contains links to:")} {linkHosts(p.view.markdown).join(", ")}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
      {phase === "done" && (
        <div className={ACTION_RESULTS} role="status">
          <p>
            <strong>
              {okCount === 1 ? t("1 Aktion ausgeführt.", "1 action run.") : t(`${okCount} Aktionen ausgeführt.`, `${okCount} actions run.`)}
            </strong>{" "}
            {t(
              "Erstellte Seiten und Einträge kannst du hier oder im Papierkorb zurücknehmen; angefügter Text und geänderte Einträge stehen im Versionsverlauf.",
              "Created pages and records can be undone here or in the trash; appended text and changed records are in the version history.",
            )}
          </p>
          <ul className={cn("ai-action-list", LIST, "m-0")}>
            {results.map((r) => (
              <li key={r.index} className={cn(ITEM, !r.ok && "opacity-75")}>
                <span>
                  <strong>{toolLabel(r.tool)}</strong>
                  {r.title && <span className="muted"> · {r.title}</span>}
                </span>
                {r.ok ? (
                  <span className="flex flex-wrap items-center gap-1.5">
                    {r.pageId && !undone.has(r.index) && (
                      <button type="button" className="button compact" onClick={() => open(r.pageId!, r.rowId)}>
                        <ArrowSquareOut size={14} /> {t("Öffnen", "Open")}
                      </button>
                    )}
                    {r.undo &&
                      (undone.has(r.index) ? (
                        <span className="muted">{t("In den Papierkorb verschoben", "Moved to the trash")}</span>
                      ) : (
                        <button type="button" className="button compact" disabled={undoing !== null} onClick={() => undo(r)}>
                          <ArrowCounterClockwise size={14} /> {t("Rückgängig", "Undo")}
                        </button>
                      ))}
                  </span>
                ) : (
                  <span className="error small">{serverMessage(r.error || "Die Aktion ist nicht möglich.")}</span>
                )}
              </li>
            ))}
          </ul>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
      <div className="modal-actions">
        {phase === "done" ? (
          <button type="button" className="button primary" onClick={close}>
            {t("Fertig", "Done")}
          </button>
        ) : (
          <>
            <button type="button" className="button" onClick={onClose}>
              {t("Abbrechen", "Cancel")}
            </button>
            {phase === "error" && (
              <button type="button" className="button" onClick={propose}>
                {t("Erneut", "Retry")}
              </button>
            )}
            {(phase === "preview" || phase === "running") && previews.some((p) => p.ok) && (
              <button type="button" className="button primary" disabled={!chosen.size || phase === "running"} onClick={execute}>
                <Play size={14} /> {phase === "running" ? t("Wird ausgeführt …", "Running …") : t(`Ausführen (${chosen.size})`, `Run (${chosen.size})`)}
              </button>
            )}
          </>
        )}
      </div>
      <AiProviderFooter />
    </Modal>
  );
}
