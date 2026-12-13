"use client";
// The dialogs of the editor: activating (check and summary, §9.1/§10.2),
// starting a test or dry run with its data (§10.3), connecting a node by
// keyboard ("C") and appending one ("A", "+" on a connection).
import { useId, useMemo, useState } from "react";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { Lightning, Warning, WarningCircle } from "@phosphor-icons/react";
import { useLocale } from "@/modules/i18n/ui/i18n";
import { Modal, api } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { SettingsBlock, SettingsDisclosure, SettingsGroup, SettingsRow, SettingsToggle } from "@/modules/settings-kit/ui/settings-dialog";
import { isTrigger, nodeSpec } from "@/modules/workflows/catalog";
import { nodePorts, outgoing, type WorkflowGraph } from "@/modules/workflows/graph";
import { displayContext, nodeSummary, portLabel, typeName, type Issue, type Person, type Workspace, useStableT } from "./model";
import { Palette } from "./palette";
import { PageSelect } from "./config-form";
import { inlineNodes } from "./node-card";
import type { DatabaseInfo } from "./use-databases";
import { z } from "zod";
import { isConfigText } from "@/modules/workflows/node-schema";
import type { WorkflowErrorHandler } from "./workflow-error-handler";
import { cn } from "@/modules/ui/cn";
import { CHECK, DIALOG, FIELD, FIELD_LABEL, INLINE_BADGE, ISSUE, ISSUE_ERROR, ISSUES, NOTE_BOX, WARNING_BOX } from "./styles";

// What the activation will do, as a list.
const SUMMARY = cn("m-0 flex flex-col gap-1 ps-4.5 text-md-plus");

function IssueList({ issues, labels, onPick }: { issues: Issue[]; labels: Map<string, string>; onPick?: (nodeId: string) => void }) {
  const t = useStableT();
  if (!issues.length) return null;
  return (
    <ul className={ISSUES}>
      {issues.map((i, n) => (
        <li key={n} className={cn(ISSUE, i.level === "error" && ISSUE_ERROR)}>
          {i.level === "error" ? <WarningCircle weight="fill" aria-hidden /> : <Warning aria-hidden />}
          <span>
            <span className="sr-only">{i.level === "error" ? t("Fehler: ", "Error: ") : t("Warnung: ", "Warning: ")}</span>
            {i.nodeId && labels.get(i.nodeId) ? (
              onPick ? (
                <button type="button" className="link-button underline" onClick={() => onPick(i.nodeId!)}>
                  {labels.get(i.nodeId)}
                </button>
              ) : (
                <strong>{labels.get(i.nodeId)}</strong>
              )
            ) : null}
            {i.nodeId && labels.get(i.nodeId) ? ": " : ""}
            {i.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ActivateDialog({
  open,
  pageId,
  graph,
  ws,
  me,
  runner,
  flush,
  onClose,
  onDone,
  onPick,
  onError,
}: {
  open: boolean;
  pageId: string;
  graph: WorkflowGraph;
  ws: Workspace;
  me: Person;
  runner: Person | null;
  flush: () => Promise<void>;
  onClose: () => void;
  onDone: () => void;
  onPick: (nodeId: string) => void;
  onError: WorkflowErrorHandler;
}) {
  const t = useStableT();
  const locale = useLocale();
  const noteId = useId();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const draft = useMemo(() => open ? JSON.stringify(graph) : null, [open, graph]);
  const [check, setCheck] = useState({ pageId, draft, attempt: 0 });
  const [rejection, setRejection] = useState<{ attempt: number; issues: Issue[] } | null>(null);
  if (check.pageId !== pageId || check.draft !== draft) {
    if (!open || check.pageId !== pageId) setNote("");
    setCheck({ pageId, draft, attempt: check.attempt + 1 });
  }
  const validation = usePanelQuery(["workflow.validate", pageId, noteId, check.attempt], async (signal) => {
    try {
      await flush();
      signal.throwIfAborted();
      const result = await api<{ issues: Issue[] }>("/api/command", { action: "workflow.validate", pageId }, {}, signal);
      return result.issues;
    } catch (error) {
      if (!signal.aborted) onError(error, () => setCheck((current) => current === check ? { ...current, attempt: current.attempt + 1 } : current));
      throw error;
    }
  }, open);
  const issues = rejection?.attempt === check.attempt ? rejection.issues : validation.data ?? null;
  const ctx = useMemo(() => displayContext(graph, locale, ws), [graph, locale, ws]);
  const labels = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const triggers = graph.nodes.filter((n) => isTrigger(n.type) && !n.disabled);
  const writes = graph.nodes.filter((n) => !n.disabled && (n.type.startsWith("action.") || n.type.startsWith("notify.")));
  const inline = inlineNodes(graph);
  const errors = (issues || []).filter((i) => i.level === "error");
  return (
    <Modal sheet open={open} onClose={onClose} title={t("Workflow aktivieren", "Activate the workflow")} wide>
      <div className={DIALOG}>
        {issues === null && validation.isError ? null : issues === null ? (
          <p className="muted" role="status">
            {t("Wird geprüft …", "Checking …")}
          </p>
        ) : errors.length ? (
          <>
            <p>{t("Vor dem Aktivieren ist noch etwas zu tun:", "Something needs fixing before activating:")}</p>
            <IssueList issues={issues} labels={labels} onPick={(id) => (onPick(id), onClose())} />
          </>
        ) : (
          <>
            <h3>{t("Reagiert auf", "Reacts to")}</h3>
            <ul className={SUMMARY}>
              {triggers.map((n) => (
                <li key={n.id}>
                  <strong>{typeName(n.type, t)}</strong> {nodeSummary(n, ws, ctx, t)}
                </li>
              ))}
            </ul>
            <h3>{t("Tut dann", "Then does")}</h3>
            <ul className={SUMMARY}>
              {writes.length ? (
                writes.map((n) => (
                  <li key={n.id}>
                    <strong>{n.label}</strong> · {typeName(n.type, t)} {nodeSummary(n, ws, ctx, t)}
                    {inline.has(n.id) && (
                      <span className={cn(INLINE_BADGE, "ms-1.5")}>
                        <Lightning weight="fill" aria-hidden /> {t("sofort beim Speichern", "right when saved")}
                      </span>
                    )}
                  </li>
                ))
              ) : (
                <li className="muted">{t("Nichts, was Daten ändert.", "Nothing that changes data.")}</li>
              )}
            </ul>
            {(() => {
              // What leaves Flowplan (§9.1): hosts, e-mail, chat, AI.
              const hosts = [...new Set(graph.nodes.filter((n) => n.type === "http.request" && !n.disabled).map((n) => /^https?:\/\/([^/?#{}]+)/i.exec(String(n.config.url || ""))?.[1] || "?"))];
              const mails = graph.nodes.some((n) => n.type === "notify.email" && !n.disabled);
              const chat = graph.nodes.some((n) => n.type === "notify.chat" && !n.disabled);
              const ai = graph.nodes.some((n) => n.type.startsWith("ai.") && !n.disabled);
              if (!hosts.length && !mails && !chat && !ai) return null;
              return (
                <>
                  <h3>{t("Nach außen", "Outside")}</h3>
                  <ul className={SUMMARY}>
                    {hosts.length > 0 && <li>{t(`HTTP-Anfragen an ${hosts.join(", ")}`, `HTTP requests to ${hosts.join(", ")}`)}</li>}
                    {mails && <li>{t("E-Mails (höchstens 100 je Tag)", "E-mails (at most 100 a day)")}</li>}
                    {chat && <li>{t("Nachrichten in Chat-Webhooks", "Messages to chat webhooks")}</li>}
                    {ai && <li>{t("KI: Texte gehen an den KI-Anbieter der Instanz (kostet Tokens des Workflows)", "AI: texts go to the instance’s AI provider (uses the workflow’s tokens)")}</li>}
                  </ul>
                </>
              );
            })()}
            <p className={NOTE_BOX}>
              {t(
                `Läuft als du (${me.name}) – mit deinen Rechten. Er reagiert nur auf das, was du sehen darfst, und ändert nur, was du ändern darfst.`,
                `Runs as you (${me.name}) – with your rights. It reacts only to what you may see and changes only what you may change.`,
              )}
              {runner && runner.id !== me.id ? t(` Bisher lief er als ${runner.name}.`, ` It ran as ${runner.name} so far.`) : ""}
            </p>
            {issues.length > 0 && (
              <>
                <h3>{t("Hinweise", "Notes")}</h3>
                <IssueList issues={issues} labels={labels} onPick={(id) => (onPick(id), onClose())} />
              </>
            )}
            <div className={FIELD}>
              <label className={FIELD_LABEL} htmlFor={noteId}>
                {t("Notiz zur Version (optional)", "Note for this version (optional)")}
              </label>
              <input id={noteId} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </div>
          </>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            type="button"
            className="button primary"
            disabled={busy || issues === null || errors.length > 0}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api<{ ok: boolean; issues: Issue[] }>("/api/command", { action: "workflow.activate", pageId, note });
                if (r.ok) onDone();
                else setRejection({ attempt: check.attempt, issues: r.issues });
              } catch (e) {
                onError(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("Aktivieren", "Activate")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

const sourceSchema = z.enum(["sample", "last", "page", "record", "custom"]);
type Source = z.infer<typeof sourceSchema>;
const manualInputs = z.array(z.object({ name: z.string(), type: z.string().optional(), required: z.boolean().optional() }));
type TestData =
  | { kind: Source }
  | { kind: "page"; pageId: string }
  | { kind: "record"; rowId: string }
  | { kind: "custom"; output: Record<string, z.core.util.JSONType> };

type TestDialogProps = {
  open: boolean;
  mode: "test" | "dry";
  pageId: string;
  graph: WorkflowGraph;
  ws: Workspace;
  databases: Map<string, DatabaseInfo>;
  flush: () => Promise<void>;
  onClose: () => void;
  onStarted: (runId: string) => void;
  onError: WorkflowErrorHandler;
};

export function TestDialog(props: TestDialogProps) {
  return <TestRunForm key={props.pageId} {...props} />;
}

function TestRunForm({ open, mode, pageId, graph, ws, databases, flush, onClose, onStarted, onError }: TestDialogProps) {
  const t = useStableT();
  const ids = { trigger: useId(), source: useId(), target: useId(), json: useId() };
  const triggers = graph.nodes.filter((n) => isTrigger(n.type));
  const [nodeId, setNodeId] = useState("");
  const [source, setSource] = useState<Source>("sample");
  const [json, setJson] = useState("{}");
  // Own values in the trigger's own form (§10.3): its inputs, a mail, a webhook body.
  const [form, setForm] = useState<Record<string, string>>({});
  const [assume, setAssume] = useState<"approved" | "rejected">("approved");
  const [busy, setBusy] = useState(false);
  const trigger = triggers.find((n) => n.id === nodeId) || triggers[0];
  const db = trigger && isConfigText(trigger.config.database) ? trigger.config.database : "";
  const recordTrigger = !!db;
  const pageTrigger = !!trigger && /^trigger\.(page|comment|mention)/.test(trigger.type);
  const triggerId = trigger?.id;
  const [selection, setSelection] = useState({ open, source, triggerId, db, target: "", issues: new Array<Issue>() });
  const { target, issues } = selection;
  const setTarget = (value: string) => setSelection({ ...selection, target: value, issues: [] });
  const setIssues = (next: Issue[]) => setSelection((current) => current === selection ? { ...current, issues: next } : current);
  const missingTarget = target && (source === "record"
    ? !databases.get(db)?.rows.some((row) => row.id === target)
    : !ws.pages.some((page) => page.id === target && page.kind !== "workflow"));
  if (selection.open !== open || selection.source !== source || selection.triggerId !== triggerId || selection.db !== db || missingTarget) {
    setSelection({ open, source, triggerId, db, target: "", issues: [] });
  }
  if ((source === "record" && !recordTrigger) || (source === "page" && !pageTrigger)) setSource("sample");
  const labels = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const start = async () => {
    let data: TestData = { kind: source };
    if (source === "page") data = { kind: "page", pageId: target };
    if (source === "record") data = { kind: "record", rowId: target };
    if (source === "custom") {
      const type = trigger?.type;
      try {
        if (type === "trigger.manual") {
          const inputs: Record<string, string | number | boolean> = {};
          for (const f of manualInputs.parse(trigger.config.inputs ?? [])) {
            const v = form[`input:${f.name}`] ?? "";
            if (v === "") continue;
            inputs[f.name] = f.type === "number" ? Number(v) : f.type === "boolean" ? v === "true" : v;
          }
          data = { kind: "custom", output: { inputs, startedBy: null, source: "workflow" } };
        } else if (type === "trigger.mail.received")
          data = {
            kind: "custom",
            output: {
              mail: { from: form.from || "", to: [], subject: form.subject || "", text: form.text || "", html: "", date: new Date().toISOString(), messageId: "test", attachments: [] },
              authenticated: form.authenticated || "pass",
            },
          };
        else if (type === "trigger.webhook") data = { kind: "custom", output: { body: JSON.parse(json || "null"), query: {}, headers: {}, receivedAt: new Date().toISOString() } };
        else if (type === "trigger.schedule") data = { kind: "custom", output: { slot: { date: form.date || new Date().toISOString().slice(0, 10), time: String(trigger!.config.time || "09:00") } } };
        else data = { kind: "custom", output: JSON.parse(json) };
      } catch {
        setIssues([{ level: "error", code: "json", message: t("Kein gültiges JSON.", "Not valid JSON.") }]);
        return;
      }
    }
    setBusy(true);
    try {
      await flush();
      const r = await api<{ ok: boolean; runId: string | null; issues: Issue[] }>("/api/command", { action: "workflow.test", pageId, mode, nodeId: trigger?.id, data, assume });
      if (r.ok && r.runId) onStarted(r.runId);
      else setIssues(r.issues);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal sheet open={open} onClose={onClose} title={mode === "test" ? t("Testlauf", "Test run") : t("Probelauf", "Dry run")}>
      <div className={DIALOG}>
        <p className={mode === "test" ? WARNING_BOX : "muted"}>
          {mode === "test"
            ? t("Ein Testlauf ändert echte Daten – als du, mit dem Entwurf.", "A test run changes real data – as you, with the draft.")
            : t("Ein Probelauf zeigt nur, was die Knoten täten: nichts wird geschrieben oder gesendet.", "A dry run only shows what the nodes would do: nothing is written or sent.")}
        </p>
        {!triggers.length ? (
          <p>{t("Der Workflow braucht zuerst einen Auslöser.", "The workflow needs a trigger first.")}</p>
        ) : (
          <>
            {triggers.length > 1 && (
              <div className={FIELD}>
                <label className={FIELD_LABEL} htmlFor={ids.trigger}>
                  {t("Auslöser", "Trigger")}
                </label>
                <Select id={ids.trigger} value={trigger?.id} onChange={(e) => setNodeId(e.target.value)}>
                  {triggers.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
                </Select>
              </div>
            )}
            <div className={FIELD}>
              <label className={FIELD_LABEL} htmlFor={ids.source}>
                {t("Daten des Auslösers", "Data of the trigger")}
              </label>
              <Select key={triggerId} id={ids.source} value={source} onChange={(e) => setSource(sourceSchema.parse(e.target.value))}>
                <option value="sample">{t("Beispiel", "Example")}</option>
                <option value="last">{t("Letztes echtes Ereignis", "Last real event")}</option>
                {pageTrigger && <option value="page">{t("Seite wählen …", "Choose a page …")}</option>}
                {recordTrigger && <option value="record">{t("Eintrag wählen …", "Choose a record …")}</option>}
                <option value="custom">{["trigger.manual", "trigger.mail.received", "trigger.schedule"].includes(trigger?.type || "") ? t("Eigene Werte", "Own values") : t("Eigene Werte (JSON)", "Own values (JSON)")}</option>
              </Select>
            </div>
            {source === "page" && (
              <div className={FIELD}>
                <label className={FIELD_LABEL} htmlFor={ids.target}>
                  {t("Seite", "Page")}
                </label>
                <PageSelect key={triggerId} id={ids.target} value={target} ws={ws} disabled={false} onChange={setTarget} t={t} />
              </div>
            )}
            {source === "record" && (
              <div className={FIELD}>
                <label className={FIELD_LABEL} htmlFor={ids.target}>
                  {t("Eintrag", "Record||database noun")}
                </label>
                <Select key={JSON.stringify([triggerId, db])} id={ids.target} value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">{t("Eintrag wählen …", "Choose a record …")}</option>
                  {(databases.get(db)?.rows || []).map((r) => <option key={r.id} value={r.id}>{r.title || t("Ohne Titel", "Untitled")}</option>)}
                </Select>
              </div>
            )}
            {source === "custom" && <CustomValues trigger={trigger!} form={form} setForm={setForm} json={json} setJson={setJson} jsonId={ids.json} t={t} />}
            {mode === "dry" && graph.nodes.some((n) => n.type === "logic.approval") && (
              <div className={FIELD}>
                <label className={FIELD_LABEL} htmlFor={`${ids.source}-assume`}>
                  {t("Freigaben im Probelauf", "Approvals in the dry run")}
                </label>
                <Select id={`${ids.source}-assume`} value={assume} onChange={(e) => setAssume(e.target.value === "rejected" ? "rejected" : "approved")}>
                  <option value="approved">{t("Als genehmigt annehmen", "Assume approved")}</option>
                  <option value="rejected">{t("Als abgelehnt annehmen", "Assume rejected")}</option>
                </Select>
              </div>
            )}
          </>
        )}
        <IssueList issues={issues} labels={labels} />
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={busy || !triggers.length || ((source === "page" || source === "record") && !target)} onClick={start}>
            {mode === "test" ? t("Testlauf starten", "Start the test run") : t("Probelauf starten", "Start the dry run")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function ConnectDialog({ graph, nodeId, onConnect, onRemove, onClose }: { graph: WorkflowGraph; nodeId: string | null; onConnect: (port: string, to: string) => void; onRemove: (edgeId: string) => void; onClose: () => void }) {
  const t = useStableT();
  const ids = { port: useId(), to: useId() };
  const node = graph.nodes.find((n) => n.id === nodeId);
  const ports = node ? nodePorts(node) : [];
  const first = ports[0] || "out";
  const [connection, setConnection] = useState({ nodeId: node?.id, port: first, to: "" });
  const { port, to } = connection;
  const labels = new Map(graph.nodes.map((n) => [n.id, n.label]));
  const targets = graph.nodes.filter((n) => n.id !== nodeId && !isTrigger(n.type) && !outgoing(graph, nodeId || "", port).some((e) => e.to.node === n.id));
  if (connection.nodeId !== node?.id || (port !== first && !ports.includes(port))) {
    setConnection({ nodeId: node?.id, port: first, to: "" });
  } else if (to && !targets.some((n) => n.id === to)) {
    setConnection({ ...connection, to: "" });
  }
  const setTo = (id: string) => setConnection({ ...connection, to: id });
  return (
    <Modal sheet open={!!node} onClose={onClose} title={t(`„${node?.label || ""}“ verbinden`, `Connect “${node?.label || ""}”`)}>
      <div key={nodeId} className={DIALOG}>
        {node && outgoing(graph, node.id).length > 0 && (
          <ul className={SUMMARY}>
            {outgoing(graph, node.id).map((e) => (
              <li key={e.id}>
                {portLabel(e.from.port, t)} → <strong>{labels.get(e.to.node)}</strong>{" "}
                <button type="button" className="text-button" onClick={() => onRemove(e.id)}>
                  {t("Trennen", "Disconnect")}
                </button>
              </li>
            ))}
          </ul>
        )}
        {ports.length > 1 && (
          <div className={FIELD}>
            <label className={FIELD_LABEL} htmlFor={ids.port}>
              {t("Ausgang", "Output")}
            </label>
            <Select id={ids.port} value={port} onChange={(e) => setConnection({ ...connection, port: e.target.value })}>
              {ports.map((p) => <option key={p} value={p}>{portLabel(p, t, node)}</option>)}
            </Select>
          </div>
        )}
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={ids.to}>
            {t("Verbinden mit", "Connect to")}
          </label>
          <Select key={port} id={ids.to} value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">{t("Knoten wählen …", "Choose a node …")}</option>
            {targets.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
          </Select>
        </div>
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Fertig", "Done")}
          </button>
          <button type="button" className="button primary" disabled={!to} onClick={() => (onConnect(port, to), setTo(""))}>
            {t("Verbinden", "Connect")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function AppendDialog({ open, title, triggers, onPick, onClose }: { open: boolean; title: string; triggers: boolean; onPick: (type: string) => void; onClose: () => void }) {
  return (
    <Modal sheet open={open} onClose={onClose} title={title}>
      <Palette autoFocus triggers={triggers} onPick={onPick} />
    </Modal>
  );
}

export const writesData = (type: string) => !!nodeSpec(type) && (type.startsWith("action.") || type.startsWith("notify."));

// The trigger's own form for "own values" of a test run.
function CustomValues({ trigger, form, setForm, json, setJson, jsonId, t }: { trigger: WorkflowGraph["nodes"][number]; form: Record<string, string>; setForm: (f: Record<string, string>) => void; json: string; setJson: (v: string) => void; jsonId: string; t: (de: string, en: string) => string }) {
  const id = useId();
  const field = (key: string, label: string, type = "text") => (
    <div className={FIELD} key={key}>
      <label className={FIELD_LABEL} htmlFor={`${id}-${key}`}>
        {label}
      </label>
      {type === "textarea" ? (
        <textarea id={`${id}-${key}`} rows={4} value={form[key] || ""} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      ) : (
        <input id={`${id}-${key}`} type={type} value={form[key] || ""} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      )}
    </div>
  );
  if (trigger.type === "trigger.manual") {
    const inputs = manualInputs.safeParse(trigger.config.inputs).data ?? [];
    if (!inputs.length) return <p className="muted">{t("Dieser Auslöser hat keine Eingabefelder.", "This trigger has no input fields.")}</p>;
    return <>{inputs.map((f) => field(`input:${f.name}`, `${f.name}${f.required ? " *" : ""}`, f.type === "number" ? "number" : f.type === "date" ? "date" : "text"))}</>;
  }
  if (trigger.type === "trigger.mail.received")
    return (
      <>
        {field("from", t("Absender", "From"), "email")}
        {field("subject", t("Betreff", "Subject"))}
        {field("text", t("Text", "Text"), "textarea")}
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={`${id}-auth`}>
            {t("Absender geprüft", "Sender verified")}
          </label>
          <Select id={`${id}-auth`} value={form.authenticated || "pass"} onChange={(e) => setForm({ ...form, authenticated: e.target.value })}>
            <option value="pass">{t("Bestanden", "Passed")}</option>
            <option value="unknown">{t("Unbekannt", "Unknown")}</option>
            <option value="fail">{t("Durchgefallen", "Failed")}</option>
          </Select>
        </div>
      </>
    );
  if (trigger.type === "trigger.schedule") return field("date", t("Termin (Datum)", "Slot (date)"), "date");
  return (
    <div className={FIELD}>
      <label className={FIELD_LABEL} htmlFor={jsonId}>
        {trigger.type === "trigger.webhook" ? t("Inhalt des Aufrufs (JSON)", "Body of the call (JSON)") : t("Ausgabe des Auslösers", "Output of the trigger")}
      </label>
      <textarea id={jsonId} className="[font-family:var(--font-mono)] text-sm!" rows={6} value={json} onChange={(e) => setJson(e.target.value)} />
    </div>
  );
}

// The workflow's own settings (versioned with the graph): whether outside
// data may choose recipients and targets (modules/workflows/provenance.ts).
// Off is the absent setting: the graph is the same as before it existed.
export function withUntrustedTargets(graph: WorkflowGraph, on: boolean): WorkflowGraph {
  const { untrustedTargets: _off, ...rest } = graph.settings;
  return { ...graph, settings: on ? { ...rest, untrustedTargets: true } : rest };
}
export function SettingsDialog({ open, graph, editable, onChange, onClose }: { open: boolean; graph: WorkflowGraph; editable: boolean; onChange: (change: (graph: WorkflowGraph) => WorkflowGraph) => void; onClose: () => void }) {
  const t = useStableT();
  const id = useId();
  const allowed = !!graph.settings?.untrustedTargets;
  const set = (on: boolean) => onChange((g) => withUntrustedTargets(g, on));
  const zone = graph.settings?.timeZone || "UTC";
  const browser = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  // The browser's zone and UTC first, the workflow's own always listed.
  const zones = useMemo(() => [...new Set([browser, "UTC", zone, ...Intl.supportedValuesOf("timeZone")])], [browser, zone]);
  return (
    <Modal open={open} onClose={onClose} title={t("Einstellungen des Workflows", "Workflow settings")} sheet>
      <div className={DIALOG}>
        <SettingsGroup>
          <SettingsRow
            label={t("Zeitzone", "Time zone")}
            htmlFor={`${id}-zone`}
            hintId={`${id}-zone-help`}
            hint={
              <>
                {t(
                  "Gilt für Zeitpläne ohne eigene Zeitzone, für „Heute“ und „Gestern“ (etwa bei Journaltagen) und für Datumswerte. „Heute“ ist der Tag, an dem ein Lauf beginnt. Wirkt nach dem Aktivieren.",
                  "Applies to schedules without a time zone of their own, to “Today” and “Yesterday” (journal days, say) and to date values. “Today” is the day a run starts. Takes effect once activated.",
                )}
                {zone !== browser && <> {t(`Deine Zeitzone ist ${browser}.`, `Your time zone is ${browser}.`)}</>}
              </>
            }
            wide
          >
            <Select id={`${id}-zone`} value={zone} disabled={!editable} aria-describedby={`${id}-zone-help`} onChange={(e) => { const value = e.target.value; onChange((g) => ({ ...g, settings: { ...g.settings, timeZone: value } })); }}>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </Select>
          </SettingsRow>
        </SettingsGroup>
        <SettingsGroup title={t("Empfänger und Ziele", "Recipients and targets")}>
          <SettingsToggle
            label={t("KI und Auslöser-Daten dürfen Empfänger und Ziele bestimmen", "AI and trigger data may choose recipients and targets")}
            hint={t(
              "Aus (Standard) schützt davor, dass Daten von außen bestimmen, an wen der Workflow schreibt oder was er ändert.",
              "Off (default) keeps data from outside from deciding whom the workflow writes to or what it changes.",
            )}
            checked={allowed}
            disabled={!editable}
            describedBy={`${id}-help`}
            onChange={set}
          />
          <SettingsBlock>
            <SettingsDisclosure label={t("Mehr dazu", "More about this")}>
              <div id={`${id}-help`} className="muted text-sm-plus leading-[1.5] [&_p]:mx-0 [&_p]:mt-0 [&_p]:mb-1.5">
                <p>
                  {t(
                    "Aus (Standard): Wen der Workflow benachrichtigt, wem er E-Mails schickt, wer freigibt und welche Seite oder welchen Eintrag er ändert, darf nicht aus einer KI-Antwort, einer HTTP-Antwort oder aus Daten kommen, die der Auslöser von außen bringt – Formularantworten, Webhook-Inhalte, eingehende E-Mails, Kommentartexte. Wer solche Daten schickt, kann darin Anweisungen verstecken und so bestimmen, an wen der Workflow schreibt oder was er ändert.",
                    "Off (default): whom the workflow notifies or e-mails, who approves and which page or record it changes must not come from an AI answer, an HTTP answer or data the trigger brings from outside – form answers, webhook bodies, inbound e-mails, comment texts. Whoever sends such data can hide instructions in it and so decide whom the workflow writes to or what it changes.",
                  )}
                </p>
                <p>
                  {t(
                    "Schalte es nur ein, wenn genau das gewollt ist – etwa eine Bestätigung an die Adresse aus dem Formular. Die Prüfung zeigt dann jede solche Stelle als Hinweis; auch eingeschaltet bleiben Ziele im Arbeitsbereich des Workflows.",
                    "Turn it on only when that is exactly what you want – a confirmation to the address from the form, say. The check then shows each such place as a note; even with it on, targets stay in the workflow’s workspace.",
                  )}
                </p>
              </div>
            </SettingsDisclosure>
          </SettingsBlock>
        </SettingsGroup>
        <div className="modal-actions">
          <button type="button" className="button primary" onClick={onClose}>
            {t("Fertig", "Done")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// Pausing (§8.11, open question 8): open runs are held – or cancelled.
export function PauseDialog({ open, pageId, onClose, onDone, onError }: { open: boolean; pageId: string; onClose: () => void; onDone: () => void; onError: WorkflowErrorHandler }) {
  const t = useStableT();
  const [cancel, setCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const runs = usePanelQuery(["workflow.openRuns", pageId, open], async (signal) => {
    const result = await api<{ runs: { id: string }[] }>(`/api/workflows/${pageId}/runs?status=open&mode=live&limit=200`, undefined, {}, signal);
    return result.runs.length;
  }, open);
  const openRuns = runs.isSuccess && !runs.isFetching ? runs.data : 0;
  if (cancel && (!open || !openRuns)) setCancel(false);
  return (
    <Modal sheet open={open} onClose={onClose} title={t("Workflow pausieren", "Pause the workflow")}>
      <div className={DIALOG}>
        <p>{t("Pausiert startet der Workflow keine neuen Läufe; Ereignisse in der Zwischenzeit werden nicht nachgeholt.", "While paused the workflow starts no new runs; events in the meantime are not made up for.")}</p>
        {openRuns > 0 && (
          <>
            <p>{openRuns === 1 ? t("1 Lauf ist noch offen. Er wird angehalten und läuft nach dem Aktivieren weiter.", "1 run is still open. It is held and goes on after activating.") : t(`${openRuns} Läufe sind noch offen. Sie werden angehalten und laufen nach dem Aktivieren weiter.`, `${openRuns} runs are still open. They are held and go on after activating.`)}</p>
            <label className={CHECK}>
              <input type="checkbox" checked={cancel} onChange={(e) => setCancel(e.target.checked)} />
              <span>{t("Offene Läufe stattdessen abbrechen (auch wartende Freigaben)", "Cancel the open runs instead (waiting approvals too)")}</span>
            </label>
          </>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api("/api/command", { action: "workflow.pause", pageId, cancelRuns: cancel });
                onDone();
              } catch (e) {
                onError(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {cancel ? t("Pausieren und abbrechen", "Pause and cancel") : t("Pausieren", "Pause")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
