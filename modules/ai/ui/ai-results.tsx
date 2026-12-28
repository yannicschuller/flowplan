"use client";
// Results ("Ergebnisse", #1317): what a meeting, a recording, a voice note,
// a page or a selection leads to – tasks, decisions, records, follow-up
// meetings, pages – grouped as cards. Every item can be edited, accepted
// or discarded on its own or all at once; where tasks and decisions go
// (the meeting's summary, this page, a database and its properties) can be
// switched and remembered for the source. Nothing is written before
// "Annehmen": the server checks every item again and writes it as the
// person (modules/meetings/results.ts). Created pages, records and meetings can be
// taken back here.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useMemo, useRef, useState } from "react";
import { ArrowCounterClockwise, ArrowSquareOut, CalendarPlus, CaretDown, Database, FileText, Gavel, ListChecks, Sparkle, Table, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { AiProviderFooter } from "@/modules/ui/ui/ai-context";
import { proposeAiResults, runAiResults, type ResultRunItem, type ResultSourceInput, type ResultsProposal } from "@/modules/ai/client";
import { serverMessage } from "@/modules/i18n/server-message";
import { pageLocationHash } from "@/modules/ui/page-location";
import { RESULT_GROUPS, groupOf, guessFieldMap, timestampLabel, type ResultFieldMap, type ResultGroup, type ResultItem, type ResultTarget } from "@/modules/ai/results-core";

export type AiResultsRequest = { source: ResultSourceInput };

const ICONS = { tasks: ListChecks, decisions: Gavel, records: Table, followups: CalendarPlus, pages: FileText } satisfies Record<ResultGroup, typeof ListChecks>;
type Catalog = ResultsProposal["catalog"];
type Db = Catalog["databases"][number];

export function AiResultsPanel({
  workspaceId,
  request,
  onClose,
  onOpen,
}: {
  workspaceId: string;
  request: AiResultsRequest | null;
  onClose: () => void;
  onOpen?: (pageId: string, rowId?: string) => void;
}) {
  const t = useT();
  const [phase, setPhase] = useState<"loading" | "review" | "running" | "done" | "error">("loading");
  const [proposal, setProposal] = useState<ResultsProposal | null>(null);
  const [items, setItems] = useState<ResultItem[]>([]);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [targets, setTargets] = useState<ResultsProposal["targets"]>({ tasks: null, decisions: null });
  const [remember, setRemember] = useState<{ tasks: boolean; decisions: boolean }>({ tasks: false, decisions: false });
  const [spaceId, setSpaceId] = useState<string | null>(null);
  // Phones: a database target's property mapping folds away under "Felder"
  // (the sheet stays short); it opens when a database is picked here.
  const [fieldsOpen, setFieldsOpen] = useState<{ tasks: boolean; decisions: boolean }>({ tasks: false, decisions: false });
  const [results, setResults] = useState<ResultRunItem[]>([]);
  const [told, setTold] = useState(0);
  const [undone, setUndone] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);

  const load = useCallback((fresh = false) => {
    if (!request) return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setPhase("loading");
    setError("");
    setResults([]);
    setUndone(new Set());
    proposeAiResults(workspaceId, request.source, { fresh, signal: abort.signal }).then((answer) => {
      if (abort.signal.aborted || controller.current !== abort) return;
      setProposal(answer);
      setItems(answer.items);
      setAccepted(new Set(answer.items.filter((i) => !i.done && !i.problem).map((i) => i.id)));
      setTargets(answer.targets);
      setRemember({ tasks: answer.remembered.tasks, decisions: answer.remembered.decisions });
      setSpaceId(answer.spaceId);
      setPhase("review");
    }).catch((e) => {
      if (abort.signal.aborted || controller.current !== abort) return;
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    });
  }, [request, workspaceId]);
  useSubscription(() => {
    load();
    return () => controller.current?.abort();
  }, [load]);

  const catalog = proposal?.catalog;
  const members = catalog?.members ?? [];
  const groupLabel = (group: ResultGroup) =>
    ({
      tasks: t("Aufgaben", "Tasks"),
      decisions: t("Entscheidungen", "Decisions"),
      records: t("Einträge", "Records"),
      followups: t("Folgetermine", "Follow-ups"),
      pages: t("Seiten", "Pages"),
    })[group];
  const grouped = useMemo(() => RESULT_GROUPS.map((group) => ({ group, list: items.filter((i) => groupOf(i.type) === group) })).filter((g) => g.list.length), [items]);
  const usable = (item: ResultItem) => !item.done && !item.problem;
  const edit = (id: string, change: Partial<ResultItem>) => setItems((list) => list.map((i) => (i.id === id ? { ...i, ...change } : i)));
  const toggle = (ids: string[], on: boolean) =>
    setAccepted((set) => {
      const next = new Set(set);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const discard = (id: string) => {
    setItems((list) => list.filter((i) => i.id !== id));
    toggle([id], false);
  };
  const chosen = items.filter((i) => usable(i) && accepted.has(i.id));

  const accept = async () => {
    if (!request || !chosen.length) return;
    setPhase("running");
    setError("");
    try {
      const answer = await runAiResults({ workspaceId, source: request.source, items: chosen, targets, remember, spaceId });
      setResults(answer.results);
      setTold(answer.told);
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("review");
    }
  };
  const undo = async (result: ResultRunItem) => {
    if (!result.undo) return;
    try {
      await api("/api/command", result.undo);
      setUndone((set) => new Set(set).add(result.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const open = (pageId: string, rowId?: string) => {
    if (onOpen) onOpen(pageId, rowId);
    else location.hash = pageLocationHash({ pageId, rowId });
    onClose();
  };

  // Where tasks or decisions go: the summary, this page or a database.
  const targetValue = (target: ResultTarget | null) => (!target ? "" : target.kind === "database" ? `db:${target.databaseId}` : target.kind === "page" ? "page" : "summary");
  const setTarget = (group: "tasks" | "decisions", value: string) => {
    const db = value.startsWith("db:") ? catalog?.databases.find((d) => d.id === value.slice(3)) : undefined;
    const next: ResultTarget | null = db
      ? { kind: "database", databaseId: db.id, fields: guessFieldMap(db.fields, group) }
      : value === "page" && catalog?.currentPage
        ? { kind: "page", pageId: catalog.currentPage.id }
        : value === "summary"
          ? { kind: "summary" }
          : null;
    setTargets((current) => ({ ...current, [group]: next }));
    if (db) setFieldsOpen((o) => ({ ...o, [group]: true }));
  };
  const setField = (group: "tasks" | "decisions", key: keyof ResultFieldMap, fieldId: string) =>
    setTargets((current) => {
      const target = current[group];
      if (target?.kind !== "database") return current;
      const fields = { ...target.fields };
      if (fieldId) fields[key] = fieldId;
      else delete fields[key];
      return { ...current, [group]: { ...target, fields } };
    });
  const fieldKeys = (group: "tasks" | "decisions"): [keyof ResultFieldMap, string, string][] =>
    group === "tasks"
      ? [
          ["title", "text", t("Titel", "Title")],
          ["assignee", "person", t("Zuständig", "Assignee")],
          ["due", "date", t("Fällig", "Due")],
        ]
      : [
          ["title", "text", t("Titel", "Title")],
          ["reason", "text", t("Begründung", "Reason")],
          ["date", "date", t("Datum", "Date")],
        ];

  const targetPicker = (group: "tasks" | "decisions") => {
    const target = targets[group];
    const db: Db | undefined = target?.kind === "database" ? catalog?.databases.find((d) => d.id === target.databaseId) : undefined;
    const keys = fieldKeys(group);
    const mapped = db && target?.kind === "database" ? keys.map(([key]) => db.fields.find((f) => f.id === target.fields[key])?.name || "–").join(" · ") : "";
    return (
      <div className="ai-results-target display-grid gap-2.5 border-b border-border bg-surface px-3.5 py-2.5 at-sheet:px-3">
        <div className="ai-results-target-row flex flex-wrap items-center gap-x-4 gap-y-2 at-sheet:display-grid at-sheet:gap-x-2">
          <label className="ai-results-target-pick min-w-0">
            <span>{t("Ziel", "Target||destination")}</span>
            <Select value={targetValue(target)} onChange={(e) => setTarget(group, e.target.value)} disabled={phase === "running"}>
              <option value="">{t("Bitte wählen", "Please choose")}</option>
              {proposal?.source.summarized && <option value="summary">{t("In der Zusammenfassung lassen", "Keep in the summary")}</option>}
              {catalog?.currentPage && <option value="page">{t("Als Liste auf dieser Seite", "As a list on this page")}</option>}
              {catalog?.databases.map((d) => (
                <option key={d.id} value={`db:${d.id}`}>
                  {t(`Datenbank: ${d.title}`, `Database: ${d.title}`)}
                </option>
              ))}
            </Select>
          </label>
          {target && target.kind !== "summary" && (
            <label className="ai-results-remember">
              <input type="checkbox" checked={remember[group]} onChange={(e) => setRemember((r) => ({ ...r, [group]: e.target.checked }))} />
              <span>{t("Für diese Quelle merken", "Remember for this source")}</span>
            </label>
          )}
        </div>
        {db && target?.kind === "database" && (
          <>
            <button
              type="button"
              className="ai-results-fields-toggle"
              aria-expanded={fieldsOpen[group]}
              onClick={() => setFieldsOpen((o) => ({ ...o, [group]: !o[group] }))}
            >
              <span>{t("Felder", "Fields")}</span>
              <span className="muted">{mapped}</span>
              <CaretDown size={13} aria-hidden />
            </button>
            <div className={`ai-results-map${fieldsOpen[group] ? " open" : ""}`}>
              {keys.map(([key, type, label]) => (
                <label key={key}>
                  <span>{label}</span>
                  <Select value={target.fields[key] || ""} onChange={(e) => setField(group, key, e.target.value)} disabled={phase === "running"}>
                    <option value="">–</option>
                    {db.fields
                      .filter((f) => f.type === type)
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                  </Select>
                </label>
              ))}
            </div>
          </>
        )}
        {group === "tasks" && target?.kind === "summary" && proposal?.source.pendingAssignees && (
          <p className="muted small">{t("Beim Annehmen werden die Zuständigen benachrichtigt.", "Accepting notifies the assignees.")}</p>
        )}
      </div>
    );
  };

  const sourceChip = (item: ResultItem) => {
    const at = item.source?.start !== undefined ? timestampLabel(item.source.start) : null;
    return at ? (
      <span className="chip ai-results-source" title={t("Stelle in der Quelle", "Place in the source")}>
        {at}
      </span>
    ) : item.fromSummary ? (
      <span className="chip ai-results-source">{t("Zusammenfassung", "Summary")}</span>
    ) : null;
  };

  const itemEditor = (item: ResultItem) => {
    const off = !usable(item) || phase === "running";
    const textLabel = item.type === "task" || item.type === "decision" ? t("Text", "Text") : t("Titel", "Title");
    return (
      <>
        <span className="ai-results-textbox relative flex min-w-0 flex-auto at-sheet:contents">
          <input
            className="ai-results-text"
            aria-label={textLabel}
            value={item.text}
            maxLength={item.type === "database" ? 100 : 500}
            disabled={off || item.type === "record"}
            onChange={(e) => edit(item.id, { text: e.target.value })}
          />
          {item.done && <span className="ai-results-note">{t("Schon hinzugefügt", "Already added")}</span>}
        </span>
        <div className="ai-results-meta flex min-w-0 flex-none items-center gap-1.5 empty:hidden">
          {item.type === "task" && (
            <>
              <Select className="ai-results-person" aria-label={t("Zuständig", "Assignee")} value={item.assignee || ""} disabled={off} onChange={(e) => edit(item.id, { assignee: e.target.value || null })}>
                <option value="">{t("Niemand", "Nobody")}</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
              <input className="ai-results-due" type="date" aria-label={t("Fällig", "Due")} value={item.due || ""} disabled={off} onChange={(e) => edit(item.id, { due: e.target.value || null })} />
            </>
          )}
          {item.type === "decision" && (
            <input className="ai-results-reason" aria-label={t("Begründung", "Reason")} placeholder={t("Begründung", "Reason")} value={item.reason || ""} maxLength={1000} disabled={off} onChange={(e) => edit(item.id, { reason: e.target.value || null })} />
          )}
          {item.type === "followup" && (
            <>
              <input
                className="ai-results-start"
                type="datetime-local"
                aria-label={t("Beginn", "Start")}
                value={item.start || ""}
                disabled={off && !item.problem}
                onChange={(e) => edit(item.id, { start: e.target.value || null, problem: undefined })}
              />
              <input
                className="ai-results-minutes"
                type="number"
                min={5}
                max={1440}
                step={5}
                aria-label={t("Dauer in Minuten", "Duration in minutes")}
                value={item.duration || 30}
                disabled={off}
                onChange={(e) => edit(item.id, { duration: Math.max(5, Math.min(1440, Math.round(Number(e.target.value) || 30))) })}
              />
              <span className="ai-results-unit" aria-hidden>
                {t("Min.", "min")}
              </span>
            </>
          )}
          {sourceChip(item)}
        </div>
      </>
    );
  };

  const itemDetails = (item: ResultItem) => {
    if (item.type === "record") {
      const db = catalog?.databases.find((d) => d.id === item.databaseId);
      const cells = Object.entries(item.cells || {});
      return (
        <dl className="ai-action-cells">
          <div>
            <dt>{t("Datenbank", "Database")}</dt>
            <dd>{db?.title || "–"}</dd>
          </div>
          {cells.map(([fid, value]) => {
            const field = db?.fields.find((f) => f.id === fid);
            const shown = field?.type === "person" ? members.find((m) => m.id === value)?.name || "" : Array.isArray(value) ? value.join(", ") : String(value ?? "");
            return field ? (
              <div key={fid}>
                <dt>{field.name}</dt>
                <dd>{shown || "–"}</dd>
              </div>
            ) : null;
          })}
        </dl>
      );
    }
    if (item.type === "followup" && item.attendees?.length)
      return <p className="muted small">{members.filter((m) => item.attendees!.includes(m.id)).map((m) => m.name).join(", ")}</p>;
    if (item.type === "page" && item.markdown)
      return (
        <textarea className="ai-action-text" aria-label={t("Inhalt", "Content")} rows={5} value={item.markdown} disabled={!usable(item) || phase === "running"} onChange={(e) => edit(item.id, { markdown: e.target.value })} />
      );
    if (item.type === "database" && item.proposal)
      return (
        <p className="muted small">
          <Database size={13} aria-hidden /> {item.proposal.fields.map((f) => f.name).join(", ")}
        </p>
      );
    return null;
  };

  const okCount = results.filter((r) => r.ok).length;
  const title = t("Ergebnisse", "Results");
  return (
    <Modal sheet open={!!request} onClose={onClose} title={title} wide className="ai-actions ai-results">
      {phase === "loading" && (
        <p className="flex items-center gap-2 text-muted-foreground" aria-live="polite">
          <Sparkle size={14} /> {t("Ergebnisse werden gesucht …", "Looking for results …")}
        </p>
      )}
      {phase === "error" && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {(phase === "review" || phase === "running") && proposal && (
        <>
          <p className="ai-results-from muted">
            <span>{t(`Aus „${proposal.source.title}“ vom ${proposal.source.date}`, `From “${proposal.source.title}” of ${proposal.source.date}`)}</span>
            {proposal.prepared && (
              <button type="button" className="button compact" onClick={() => load(true)} disabled={phase === "running"}>
                <Sparkle size={13} /> {t("Neu vorschlagen", "Suggest again")}
              </button>
            )}
          </p>
          <p className="muted">
            {items.length
              ? t("Prüfe und bearbeite die Vorschläge. Erst „Annehmen“ ändert etwas – mit deinen Rechten.", "Review and edit the suggestions. Nothing changes before “Accept” – and only with your permissions.")
              : t("Keine Ergebnisse gefunden.", "No results found.")}
          </p>
          {grouped.map(({ group, list }) => {
            const Icon = ICONS[group];
            const open = list.filter(usable).map((i) => i.id);
            const all = open.length > 0 && open.every((id) => accepted.has(id));
            return (
              <section key={group} className="ai-results-card mb-3 min-w-0 overflow-hidden rounded-md border border-border bg-background" aria-label={groupLabel(group)}>
                <header className="ai-results-head flex min-h-11 items-center gap-2 border-b border-border px-3.5 py-2 text-secondary-text at-sheet:px-3">
                  <Icon size={16} aria-hidden />
                  <h3>{groupLabel(group)}</h3>
                  <span className="ai-results-count min-w-5 rounded-full bg-hover px-2 text-center text-xs font-semibold leading-5 text-secondary-text tabular-nums">{list.length}</span>
                  <label className="ai-results-all">
                    <input type="checkbox" checked={all} disabled={!open.length || phase === "running"} onChange={(e) => toggle(open, e.target.checked)} />
                    <span>{t("Alle annehmen", "Accept all")}</span>
                  </label>
                </header>
                {(group === "tasks" || group === "decisions") && targetPicker(group)}
                {group === "pages" && catalog && catalog.spaces.length > 1 && (
                  <div className="ai-results-target display-grid gap-2.5 border-b border-border bg-surface px-3.5 py-2.5 at-sheet:px-3">
                    <label className="ai-results-target-pick min-w-0">
                      <span>{t("Bereich", "Space")}</span>
                      <Select value={spaceId || ""} onChange={(e) => setSpaceId(e.target.value || null)} disabled={phase === "running"}>
                        {catalog.spaces.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </Select>
                    </label>
                  </div>
                )}
                <ul className="ai-results-items m-0 display-grid list-none gap-0.5 py-2 pr-2 pl-3.5 at-sheet:gap-0 at-sheet:py-1 at-sheet:px-3">
                  {list.map((item) => (
                    <li key={item.id} className={`${usable(item) ? "" : "blocked"} ai-results-${item.type}`}>
                      <div className="ai-results-row flex min-w-0 items-center gap-2 at-sheet:display-grid at-sheet:gap-y-0">
                        <input
                          type="checkbox"
                          aria-label={t("Annehmen", "Accept")}
                          checked={usable(item) && accepted.has(item.id)}
                          disabled={!usable(item) || phase === "running"}
                          onChange={(e) => toggle([item.id], e.target.checked)}
                        />
                        {itemEditor(item)}
                        <button type="button" className="icon-button" aria-label={t("Verwerfen", "Discard")} title={t("Verwerfen", "Discard")} disabled={phase === "running"} onClick={() => discard(item.id)}>
                          <X size={14} />
                        </button>
                      </div>
                      {item.problem && <p className="error small">{serverMessage(item.problem)}</p>}
                      {itemDetails(item)}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
      {phase === "done" && (
        <div className="display-grid gap-2" role="status">
          <p>
            <strong>{okCount === 1 ? t("1 Ergebnis angenommen.", "1 result accepted.") : t(`${okCount} Ergebnisse angenommen.`, `${okCount} results accepted.`)}</strong>{" "}
            {told > 0 && (told === 1 ? t("1 Person benachrichtigt.", "1 person notified.") : t(`${told} Personen benachrichtigt.`, `${told} people notified.`))}
          </p>
          <ul className="ai-action-list">
            {results.map((r) => {
              const item = items.find((i) => i.id === r.id);
              return (
                <li key={r.id} className={r.ok ? "" : "blocked"}>
                  <span>
                    <strong>{groupLabel(groupOf(r.type))}</strong>
                    {item && <span className="muted"> · {r.title || item.text}</span>}
                  </span>
                  {r.ok ? (
                    <span className="flex flex-wrap items-center gap-1.5">
                      {r.pageId && !undone.has(r.id) && (
                        <button type="button" className="button compact" onClick={() => open(r.pageId!, r.rowId)}>
                          <ArrowSquareOut size={14} /> {t("Öffnen", "Open")}
                        </button>
                      )}
                      {r.undo &&
                        (undone.has(r.id) ? (
                          <span className="muted">{t("Zurückgenommen", "Undone")}</span>
                        ) : (
                          <button type="button" className="button compact" onClick={() => undo(r)}>
                            <ArrowCounterClockwise size={14} /> {t("Rückgängig", "Undo")}
                          </button>
                        ))}
                    </span>
                  ) : (
                    <span className="error small">{serverMessage(r.error || "Die Aktion ist nicht möglich.")}</span>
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
        </div>
      )}
      <div className="modal-actions">
        {phase === "done" ? (
          <button type="button" className="button primary" onClick={onClose}>
            {t("Fertig", "Done")}
          </button>
        ) : (
          <>
            <button type="button" className="button" onClick={onClose}>
              {t("Abbrechen", "Cancel")}
            </button>
            {phase === "error" && (
              <button type="button" className="button" onClick={() => load(true)}>
                {t("Erneut", "Retry")}
              </button>
            )}
            {(phase === "review" || phase === "running") && items.some(usable) && (
              <button type="button" className="button primary" disabled={!chosen.length || phase === "running"} onClick={accept}>
                {phase === "running" ? t("Wird übernommen …", "Adding …") : t(`Annehmen (${chosen.length})`, `Accept (${chosen.length})`)}
              </button>
            )}
          </>
        )}
      </div>
      <AiProviderFooter />
    </Modal>
  );
}
