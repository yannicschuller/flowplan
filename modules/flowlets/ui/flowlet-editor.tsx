"use client";
// The Flowlet editor (#1318, modules/flowlets/flowlet-drafts.ts): the files of a Flowlet
// with their code, the manifest as a form, a live preview in the usual
// sandbox with sample records (modules/flowlets/ui/flowlet-preview.ts), changes from
// a description (modules/ai/flowlet-builder.ts) and publishing with a note.
// What is typed is saved as the person's own draft; everyone else keeps the
// active version until it is published. Opened by openFlowletEditor
// (flowlet-editor-open.ts) from the settings and from a block.
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { ArrowClockwise, File as FileIcon, FileCss, FileHtml, FileJs, FilePlus, PencilSimple, SlidersHorizontal, Sparkle, Trash, UploadSimple } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { ApiError, Modal, api, reportError } from "@/modules/ui/ui/ui";
import { confirmAsk, confirmDanger, promptText } from "@/modules/ui/ui/confirm-dialog";
import { errorText } from "@/modules/platform/error-message";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Select } from "@/modules/ui/ui/select";
import { showToast } from "@/modules/ui/ui/toast";
import { AiProviderFooter, useAiAvailability } from "@/modules/ui/ui/ai-context";
import { aiLocale } from "@/modules/i18n/i18n";
import { BUNDLE_PATH, PLAIN_GRANTS, isNetworkGrant } from "@/modules/shared/flowlet-manifest";
import { grantLabel } from "./flowlet-block";
import { mountPreview } from "./flowlet-preview";
import { CODE_FIELD, FlowletCodeField } from "./flowlet-code-field";
import type { FlowletState } from "./flowlet-editor-state";
import { FlowletPublish } from "./flowlet-publish";
import { flowletsChanged, type FlowletEditorTarget } from "@/modules/ui/ui/flowlet-editor-open";
import type { PluginInfo } from "@/modules/shared/plugin-info";

// A file in the editor; one that is no text is named by where it is in the
// saved files (`from`) or brought along (`base64`).
type EditorFile = { id: number; path: string; text: string | null; from?: string; base64?: string };
type AiResult = { state: FlowletState; explanation: string; changed: string[]; removed: string[]; skipped: string[]; network: string[] };
const MANIFEST = "flowplan-plugin.json";
const TEXT = /\.(html?|m?js|css|json|map|txt|md|svg)$/i;
let serial = 0;
const editorFiles = (state: FlowletState): EditorFile[] => state.files.map((f) => ({ id: ++serial, path: f.path, text: f.text, ...(f.text === null && { from: f.path }) }));
const payload = (files: EditorFile[]) => files.map((f) => (f.text !== null ? { path: f.path, text: f.text } : f.base64 !== undefined ? { path: f.path, base64: f.base64 } : { path: f.path, from: f.from || f.path }));
const FILE_ICONS = new Map(
  Object.entries({
    html: <FileHtml size={16} aria-hidden />,
    htm: <FileHtml size={16} aria-hidden />,
    js: <FileJs size={16} aria-hidden />,
    mjs: <FileJs size={16} aria-hidden />,
    css: <FileCss size={16} aria-hidden />,
  }),
);
const fileIcon = (path: string) => (path === MANIFEST ? <SlidersHorizontal size={16} aria-hidden /> : (FILE_ICONS.get(path.split(".").pop()?.toLowerCase() || "") ?? <FileIcon size={16} aria-hidden />));
// Typed by hand: any object, its parts looked at one by one.
const anyManifest = z.looseObject({});
type Manifest = z.infer<typeof anyManifest>;
function readManifest(text: string | null | undefined): Manifest | null {
  try {
    return anyManifest.parse(JSON.parse(text || ""));
  } catch {
    return null;
  }
}
const anyText = z.string();
const words = (value: Manifest[string]) => anyText.safeParse(value).data ?? "";
const grantsOf = (manifest: Manifest | null) => (Array.isArray(manifest?.grants) ? manifest.grants.flatMap((grant) => anyText.safeParse(grant).data ?? []) : []);
type AiRequest = { prompt: string; locale: ReturnType<typeof aiLocale>; database?: string };

export default function FlowletEditor({ target, onClose }: { target: FlowletEditorTarget; onClose: () => void }) {
  const t = useT();
  const [state, setState] = useState<FlowletState | null>(null),
    [files, setFiles] = useState<EditorFile[]>([]),
    [selected, setSelected] = useState(0),
    [status, setStatus] = useState<"idle" | "dirty" | "saving" | "saved" | "error" | "conflict">("idle"),
    [problem, setProblem] = useState(""),
    [failed, setFailed] = useState(""),
    [pane, setPane] = useState<"files" | "code" | "preview" | "ai">("code"),
    [thinking, setThinking] = useState(false),
    [publishing, setPublishing] = useState(false);
  const ai = useAiAvailability("flowlets", null) === "ok";
  // What the next save sends: kept beside the rendered state, saves run one
  // after the other while typing goes on.
  const now = useRef<{ files: EditorFile[]; base: string | null; draft: string | null; revision: number; saved: number; conflict: boolean }>({ files: [], base: null, draft: null, revision: 0, saved: 0, conflict: false });
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const picker = useRef<HTMLInputElement>(null);

  const show = (next: FlowletState, keep?: string) => {
    const list = editorFiles(next);
    now.current = { files: list, base: next.base, draft: next.draft?.hash ?? null, revision: 0, saved: 0, conflict: false };
    setState(next);
    setFiles(list);
    setSelected((list.find((f) => f.path === keep) || list.find((f) => f.path === "app.js") || list.find((f) => f.path.endsWith(".js")) || list[0]).id);
    setStatus(next.draft?.hash === next.base ? "saved" : "idle");
    setProblem("");
  };
  const { pluginId, version } = target;
  const editorUrl = `/api/flowlets/editor?plugin=${encodeURIComponent(pluginId)}`;
  const load = useCallback(
    async (signal: AbortSignal) => {
      const loaded = await api<FlowletState>(version ? `${editorUrl}&version=${version}` : editorUrl, undefined, {}, signal);
      // Going on from a version replaces the draft with the first change.
      if (signal.aborted || !version || !loaded.draft) return loaded;
      if (await confirmAsk(t("Du hast schon einen Entwurf. Soll diese Version ihn ersetzen?", "You already have a draft. Should this version replace it?"), t("Ersetzen", "Replace"))) return loaded;
      return await api<FlowletState>(editorUrl, undefined, {}, signal);
    },
    [editorUrl, version, t],
  );
  useAbortableTask(load, { onSuccess: show, onError: (error) => setFailed(error.message) });

  const change = useCallback((next: EditorFile[]) => {
    now.current.files = next;
    now.current.revision++;
    setFiles(next);
    setStatus((s) => (s === "conflict" ? s : "dirty"));
  }, []);
  const save = useCallback(() => {
    const run = async () => {
      const at = now.current.revision;
      if (now.current.conflict) return false;
      if (at === now.current.saved && now.current.draft && now.current.draft === now.current.base) return true;
      const sent = now.current.files;
      setStatus("saving");
      try {
        const next = await api<FlowletState>("/api/flowlets/drafts", { pluginId, files: payload(sent), base: now.current.base, expect: now.current.draft });
        now.current.base = next.base;
        now.current.draft = next.draft!.hash;
        now.current.saved = at;
        // Pictures and fonts are in the saved files now, under the name sent.
        now.current.files = now.current.files.map((f) => {
          const before = f.text === null ? sent.find((s) => s.id === f.id) : undefined;
          return before ? { ...f, from: before.path, base64: undefined } : f;
        });
        setFiles(now.current.files);
        setState(next);
        setProblem("");
        setStatus(now.current.revision === at ? "saved" : "dirty");
        return true;
      } catch (error) {
        const conflict = error instanceof ApiError && error.status === 409;
        now.current.conflict = conflict;
        setProblem(errorText(error));
        setStatus(conflict ? "conflict" : "error");
        return false;
      }
    };
    return (chain.current = chain.current.then(run, run));
  }, [pluginId]);
  // Saved and shown in the preview a moment after typing stops.
  useSubscription(() => {
    if (status !== "dirty" || thinking || !files.length) return () => {};
    const timer = setTimeout(() => {
      save().catch(reportError);
    }, 1200);
    return () => clearTimeout(timer);
  }, [status, files, thinking, save]);
  useSubscription(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (now.current.revision !== now.current.saved) event.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);
  async function openPublish() {
    if (await save()) setPublishing(true);
  }
  async function reload() {
    try {
      const saved = await api<FlowletState>(editorUrl);
      show(saved, current?.path);
    } catch (error) {
      setProblem(errorText(error));
    }
  }
  async function close() {
    if (now.current.revision !== now.current.saved && !(await save()))
      if (!(await confirmDanger(t("Deine letzten Änderungen lassen sich so nicht speichern. Trotzdem schließen?", "Your last changes cannot be saved like this. Close anyway?"), t("Schließen", "Close")))) return;
    // The settings list the draft.
    if (now.current.draft) flowletsChanged();
    onClose();
  }

  const current = files.find((f) => f.id === selected) || files[0];
  const manifestFile = files.find((f) => f.path === MANIFEST);
  const manifest = useMemo(() => readManifest(manifestFile?.text), [manifestFile?.text]);
  const setText = (id: number, text: string) => change(now.current.files.map((f) => (f.id === id ? { ...f, text } : f)));
  const nameProblem = (path: string, own?: number) =>
    !BUNDLE_PATH.test(path)
      ? t("Nur Buchstaben, Ziffern, Punkt, Binde- und Unterstrich, Ordner mit /.", "Only letters, digits, dots, dashes and underscores, folders with /.")
      : files.some((f) => f.path === path && f.id !== own)
        ? t("Diese Datei gibt es schon.", "This file exists already.")
        : null;
  async function addFile() {
    const path = await promptText(t("Name der neuen Datei", "Name of the new file"), { value: "script.js", confirm: t("Anlegen", "Create"), maxLength: 200, check: (value) => nameProblem(value) || (TEXT.test(value) ? null : t("Eine Textdatei wie .js, .css oder .html.", "A text file such as .js, .css or .html.")) });
    if (!path) return;
    const file = { id: ++serial, path, text: "" };
    change([...now.current.files, file]);
    setSelected(file.id);
    setPane("code");
  }
  async function rename(file: EditorFile) {
    const path = await promptText(t("Neuer Name", "New name"), { value: file.path, confirm: t("Umbenennen", "Rename"), maxLength: 200, check: (value) => nameProblem(value, file.id) });
    if (path && path !== file.path) change(now.current.files.map((f) => (f.id === file.id ? { ...f, path } : f)));
  }
  async function remove(file: EditorFile) {
    if (await confirmDanger(t(`„${file.path}“ löschen?`, `Delete “${file.path}”?`), t("Löschen", "Delete"))) change(now.current.files.filter((f) => f.id !== file.id));
  }
  async function bring(list: File[]) {
    const next = [...now.current.files];
    for (const file of list) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let text: string | null = null;
      if (TEXT.test(file.name))
        try {
          text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
        } catch {}
      let binary = "";
      if (text === null) for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const entry: EditorFile = { id: ++serial, path: file.name.replace(/[^A-Za-z0-9_.-]+/g, "-").replace(/^[.-]+/, "") || "file", text, ...(text === null && { base64: btoa(binary) }) };
      const at = next.findIndex((f) => f.path === entry.path);
      if (at >= 0) next[at] = { ...entry, id: next[at].id };
      else next.push(entry);
    }
    change(next);
  }
  async function discard() {
    if (!(await confirmDanger(state?.active ? t("Deinen Entwurf verwerfen? Die veröffentlichten Versionen bleiben.", "Discard your draft? The published versions stay.") : t("Dieses Flowlet verwerfen? Es wurde noch nicht veröffentlicht und ist danach weg.", "Discard this Flowlet? It was not published yet and is gone afterwards."), t("Verwerfen", "Discard"))))
      return;
    await chain.current;
    try {
      if (now.current.draft) await api("/api/flowlets/drafts/delete", { pluginId });
      flowletsChanged();
      onClose();
    } catch (error) {
      setProblem(errorText(error));
    }
  }
  const statusText = {
    idle: "",
    dirty: t("Ungespeichert", "Not saved"),
    saving: t("Speichert …", "Saving …"),
    saved: t("Entwurf gespeichert", "Draft saved"),
    error: t("Nicht gespeichert", "Not saved"),
    conflict: t("Nicht gespeichert", "Not saved"),
  }[status];
  const tabs: [typeof pane, string][] = [
    ["files", t("Dateien", "Files")],
    ["code", t("Code", "Code")],
    ["preview", t("Vorschau", "Preview")],
  ];
  if (ai) tabs.push(["ai", t("KI", "AI")]);
  return (
    <Modal
      open
      sheet={false}
      className="flowlet-editor"
      onClose={() => { close().catch(reportError); }}
      onEscapeKeyDown={(event) => {
        // In the code, Escape lets Tab leave the field.
        if (event.target instanceof Element && event.target.classList.contains(CODE_FIELD)) event.preventDefault();
      }}
      title={words(manifest?.name) || "Flowlet"}
      subtitle={statusText}
      actions={
        state && (
          <>
            {status !== "idle" && (
              <button type="button" className="button compact" disabled={thinking} onClick={() => { discard().catch(reportError); }}>
                {t("Verwerfen", "Discard")}
              </button>
            )}
            <button type="button" className="button primary compact" disabled={thinking} onClick={() => { openPublish().catch(reportError); }}>
              {t("Veröffentlichen …", "Publish …")}
            </button>
          </>
        )
      }
    >
      {failed && (
        <p className="flowlet-problem" role="alert">
          {failed}
        </p>
      )}
      {problem && (
        <div className="flowlet-problem" role="alert">
          <span>{problem}</span>
          {status === "conflict" && (
            <button type="button" className="button compact" onClick={() => { reload().catch(reportError); }}>
              {t("Neu laden", "Reload")}
            </button>
          )}
        </div>
      )}
      {state && current && (
        <>
          <div className="segmented flowlet-editor-tabs" role="group" aria-label={t("Bereich", "Area")}>
            {tabs.map(([key, label]) => (
              <button key={key} type="button" aria-pressed={pane === key} className={pane === key ? "active" : undefined} onClick={() => setPane(key)}>
                {label}
              </button>
            ))}
          </div>
          <div
            className="flowlet-editor-body"
            data-pane={pane}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                save().catch(reportError);
              }
            }}
          >
            <nav className="flowlet-files" aria-label={t("Dateien", "Files")}>
              <ul>
                {[...files]
                  .sort((a, b) => a.path.localeCompare(b.path))
                  .map((file) => (
                    <li key={file.id} className={file.id === current.id ? "active" : undefined}>
                      <button
                        type="button"
                        className="flowlet-file"
                        aria-current={file.id === current.id || undefined}
                        onClick={() => {
                          setSelected(file.id);
                          setPane("code");
                        }}
                      >
                        {fileIcon(file.path)}
                        <span>{file.path === MANIFEST ? t("Manifest", "Manifest") : file.path}</span>
                      </button>
                      {file.path !== MANIFEST && (
                        <span className="flowlet-file-actions">
                          <button type="button" className="icon-button" disabled={thinking} aria-label={t(`${file.path} umbenennen`, `Rename ${file.path}`)} title={t("Umbenennen", "Rename")} onClick={() => { rename(file).catch(reportError); }}>
                            <PencilSimple size={14} />
                          </button>
                          <button type="button" className="icon-button" disabled={thinking} aria-label={t(`${file.path} löschen`, `Delete ${file.path}`)} title={t("Löschen", "Delete")} onClick={() => { remove(file).catch(reportError); }}>
                            <Trash size={14} />
                          </button>
                        </span>
                      )}
                    </li>
                  ))}
              </ul>
              <div className="flowlet-files-add">
                <button type="button" className="flowlet-file" disabled={thinking} onClick={() => { addFile().catch(reportError); }}>
                  <FilePlus size={16} aria-hidden /> <span>{t("Neue Datei", "New file")}</span>
                </button>
                <button type="button" className="flowlet-file" disabled={thinking} onClick={() => picker.current?.click()}>
                  <UploadSimple size={16} aria-hidden /> <span>{t("Hochladen", "Upload")}</span>
                </button>
                <input
                  ref={picker}
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => {
                    const list = [...(e.target.files || [])];
                    e.target.value = "";
                    if (list.length) bring(list).catch(reportError);
                  }}
                />
              </div>
            </nav>
            <section className="flowlet-editor-source" aria-label={current.path}>
              {current.path === MANIFEST && <ManifestForm manifest={manifest} disabled={thinking} onChange={(next) => setText(current.id, JSON.stringify(next, null, 2) + "\n")} />}
              {current.text === null ? (
                <p className="flowlet-muted">{t("Diese Datei lässt sich hier nicht als Text bearbeiten.", "This file cannot be edited as text here.")}</p>
              ) : (
                <FlowletCodeField
                  path={current.path}
                  value={current.text}
                  readOnly={thinking}
                  label={t(`Code von ${current.path}`, `Code of ${current.path}`)}
                  hint={t("Tab rückt ein. Mit Escape und dann Tab verlässt du das Feld.", "Tab indents. Escape and then Tab leaves the field.")}
                  onChange={(text) => setText(current.id, text)}
                />
              )}
            </section>
            <div className="flowlet-side">
              <Preview state={state} onStart={() => { save().catch(reportError); }} />
              {ai && (
                <AiPanel
                  state={state}
                  busy={thinking}
                  run={async (body, signal) => {
                    setThinking(true);
                    try {
                      await chain.current;
                      const before = now.current.files;
                      const result = await api<AiResult>("/api/ai/flowlet", { pluginId, files: payload(before), base: now.current.base, expect: now.current.draft, ...body }, {}, signal);
                      show(result.state, result.changed.find((path) => path !== MANIFEST) || result.changed[0]);
                      return {
                        result,
                        // Everything as it was; files that are no text did not change.
                        undo: () => change(before.map((f) => (f.text === null ? { ...f, from: f.path, base64: undefined } : f))),
                      };
                    } finally {
                      setThinking(false);
                    }
                  }}
                />
              )}
            </div>
          </div>
        </>
      )}
      {publishing && state?.draft && (
        <FlowletPublish
          state={state}
          manifest={{ version: words(readManifest(state.files.find((f) => f.path === MANIFEST)?.text)?.version), grants: grantsOf(readManifest(state.files.find((f) => f.path === MANIFEST)?.text)) }}
          onClose={() => setPublishing(false)}
          onPublished={() => {
            showToast({ text: t("Version veröffentlicht.", "Version published.") });
            flowletsChanged();
            onClose();
          }}
        />
      )}
    </Modal>
  );
}

// The manifest's everyday parts as a form; everything else in the JSON below.
function ManifestForm({ manifest, disabled, onChange }: { manifest: Manifest | null; disabled: boolean; onChange: (next: Manifest) => void }) {
  const t = useT();
  const id = useId();
  if (!manifest) return <p className="flowlet-muted">{t("Das Manifest ist gerade kein gültiges JSON. Korrigiere es unten.", "The manifest is no valid JSON right now. Correct it below.")}</p>;
  const grants = grantsOf(manifest);
  return (
    <div className="flowlet-manifest">
      <div className="flowlet-field is-row">
        <label htmlFor={`${id}n`}>{t("Name", "Name")}</label>
        <input id={`${id}n`} maxLength={60} disabled={disabled} value={words(manifest.name)} onChange={(e) => onChange({ ...manifest, name: e.target.value })} />
      </div>
      <div className="flowlet-field is-row">
        <label htmlFor={`${id}d`}>{t("Beschreibung", "Description")}</label>
        <input id={`${id}d`} maxLength={300} disabled={disabled} value={words(manifest.description)} onChange={(e) => onChange({ ...manifest, description: e.target.value || undefined })} />
      </div>
      <fieldset className="flowlet-grants" disabled={disabled}>
        <legend className="flowlet-heading">{t("Berechtigungen", "Permissions")}</legend>
        {PLAIN_GRANTS.map((grant) => (
          <label key={grant} className="checkbox-label">
            <input type="checkbox" checked={grants.includes(grant)} onChange={(e) => onChange({ ...manifest, grants: e.target.checked ? [...grants, grant] : grants.filter((g) => g !== grant) })} />
            <span>{grantLabel(grant, t)}</span>
          </label>
        ))}
        {grants.filter(isNetworkGrant).map((grant) => (
          <label key={grant} className="checkbox-label">
            <input type="checkbox" checked onChange={() => onChange({ ...manifest, grants: grants.filter((g) => g !== grant) })} />
            <span>{grantLabel(grant, t)}</span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}

function Preview({ state, onStart }: { state: FlowletState; onStart: () => void }) {
  const t = useT();
  const frame = useRef<HTMLDivElement>(null);
  // Lives as long as the editor: the draft's own state and what the author bound.
  const kept = useRef({ data: "null", bindings: "" });
  const [plugin, setPlugin] = useState<PluginInfo | null>(null),
    [type, setType] = useState(""),
    [round, setRound] = useState(0),
    [problem, setProblem] = useState("");
  const hash = state.draft?.hash;
  const { pluginId, workspaceId } = state;
  const load = useCallback(async (signal: AbortSignal) => (hash ? await api<PluginInfo>("/api/flowlets/drafts/preview", { pluginId, hash }, {}, signal) : null), [pluginId, hash]);
  useAbortableTask(load, {
    reload: round,
    onSuccess: (draft) => {
      if (!draft) return;
      setPlugin(draft);
      setProblem("");
    },
    onError: (error) => setProblem(error.message),
  });
  const block = plugin?.blocks.find((b) => b.type === type) || plugin?.blocks[0];
  useSubscription(() => {
    if (!plugin || !block || !frame.current) return () => {};
    const handle = mountPreview(frame.current, {
      plugin,
      blockType: block.type,
      workspaceId,
      ...kept.current,
      onData: (data) => (kept.current.data = data),
      onBindings: (bindings) => (kept.current.bindings = bindings),
    });
    return () => handle.destroy();
  }, [plugin, block, workspaceId]);
  return (
    <section className="flowlet-preview" aria-label={t("Vorschau", "Preview")}>
      <header>
        <h3 className="flowlet-heading">{t("Vorschau", "Preview")}</h3>
        {plugin && plugin.blocks.length > 1 && (
          <Select aria-label={t("Block", "Block")} value={block?.type} onChange={(e) => setType(e.target.value)}>
            {plugin.blocks.map((b) => (
              <option key={b.type} value={b.type}>
                {b.label}
              </option>
            ))}
          </Select>
        )}
        {hash && (
          <button type="button" className="icon-button" aria-label={t("Vorschau neu laden", "Reload the preview")} title={t("Vorschau neu laden", "Reload the preview")} onClick={() => setRound((n) => n + 1)}>
            <ArrowClockwise size={16} />
          </button>
        )}
      </header>
      {problem && (
        <p className="flowlet-problem" role="alert">
          {problem}
        </p>
      )}
      {hash ? (
        <>
          <div ref={frame} />
          <p className="flowlet-muted">{t("Beispieldaten, bis du unter „Datenquellen“ eine Datenbank verknüpfst. Nur lesend, ohne Netzwerk.", "Sample data until you bind a database under “Data sources”. Read-only, without network.")}</p>
        </>
      ) : (
        <p className="flowlet-preview-start">
          <span>{t("Die Vorschau zeigt deinen Entwurf. Er beginnt mit deiner ersten Änderung.", "The preview shows your draft. It begins with your first change.")}</span>
          <button type="button" className="button compact" onClick={onStart}>
            {t("Entwurf beginnen", "Begin a draft")}
          </button>
        </p>
      )}
    </section>
  );
}

function AiPanel({ state, busy, run }: { state: FlowletState; busy: boolean; run: (body: AiRequest, signal: AbortSignal) => Promise<{ result: AiResult; undo: () => void }> }) {
  const t = useT();
  const locale = useLocale();
  const [prompt, setPrompt] = useState(""),
    [database, setDatabase] = useState(""),
    [databases, setDatabases] = useState<{ id: string; title: string }[]>([]),
    [answer, setAnswer] = useState<{ result: AiResult; undo: () => void } | null>(null),
    [problem, setProblem] = useState("");
  const stop = useRef<AbortController | null>(null);
  const { workspaceId } = state;
  const loadDatabases = useCallback(
    async (signal: AbortSignal) => (await api<{ databases: { id: string; title: string }[] }>(`/api/flowlets/bindings?workspace=${encodeURIComponent(workspaceId)}`, undefined, {}, signal)).databases,
    [workspaceId],
  );
  // Without them the prompt works as well.
  useAbortableTask(loadDatabases, { onSuccess: setDatabases, onError: console.error });
  // Closing the editor ends a request on its way.
  const abortOnLeave = useCallback(() => () => stop.current?.abort(), []);
  async function ask() {
    setProblem("");
    setAnswer(null);
    stop.current = new AbortController();
    try {
      setAnswer(await run({ prompt: prompt.trim(), locale: aiLocale(locale), ...(!!database && { database }) }, stop.current.signal));
      setPrompt("");
    } catch (error) {
      if (!stop.current?.signal.aborted) setProblem(errorText(error));
    }
  }
  const ready = !busy && prompt.trim().length >= 3;
  const result = answer?.result;
  return (
    <section ref={abortOnLeave} className="flowlet-ai" aria-label={t("Mit KI ändern", "Change with AI")}>
      <h3 className="flowlet-heading">
        <Sparkle size={16} aria-hidden /> {t("Mit KI ändern", "Change with AI")}
      </h3>
      <textarea
        aria-label={t("Was soll das Flowlet tun?", "What should the Flowlet do?")}
        rows={3}
        maxLength={2000}
        value={prompt}
        disabled={busy}
        placeholder={t("Zeig die Einträge als Karten mit Fortschrittsbalken und einem Filter oben.", "Show the records as cards with a progress bar and a filter at the top.")}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ready) ask().catch(reportError);
        }}
      />
      <div className="flowlet-ai-row">
        <Select aria-label={t("Passend zu dieser Datenbank (freiwillig)", "To fit this database (optional)")} value={database} disabled={busy} onChange={(e) => setDatabase(e.target.value)}>
          <option value="">{t("Ohne Datenbank", "No database")}</option>
          {databases.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title || t("Ohne Titel", "Untitled")}
            </option>
          ))}
        </Select>
        {busy && (
          <button type="button" className="button compact" onClick={() => stop.current?.abort()}>
            {t("Abbrechen", "Cancel")}
          </button>
        )}
        <button type="button" className="button compact" disabled={!ready} onClick={() => { ask().catch(reportError); }}>
          {busy ? t("Schreibt …", "Writing …") : t("Ändern", "Change")}
        </button>
      </div>
      <p className="flowlet-muted">
        {t("Die KI sieht Beschreibung und Code, von der Datenbank nur die Eigenschaften, keine Einträge.", "The AI sees the description and the code, of the database only its properties, no records.")}
      </p>
      {problem && (
        <p className="flowlet-problem" role="alert">
          {problem}
        </p>
      )}
      {result && (
        <div className="flowlet-ai-result" aria-live="polite">
          {result.explanation && <p>{result.explanation}</p>}
          <p className="flowlet-muted">
            {t("Geändert:", "Changed:")} {[...result.changed, ...result.removed.map((path) => `${path} (${t("entfernt", "removed")})`)].join(", ") || "–"}
          </p>
          {result.skipped.length > 0 && (
            <p className="flowlet-muted">
              {t("Nicht übernommen:", "Not taken over:")} {result.skipped.join(", ")}
            </p>
          )}
          {result.network.length > 0 && (
            <p className="flowlet-notice">
              {t("Netzwerkzugriff wurde aus dem Entwurf entfernt. Trag ihn im Manifest selbst ein, wenn du ihn willst:", "Network access was removed from the draft. Add it to the manifest yourself if you want it:")} {result.network.join(", ")}
            </p>
          )}
          <button
            type="button"
            className="button compact"
            disabled={busy}
            onClick={() => {
              answer.undo();
              setAnswer(null);
            }}
          >
            {t("Änderung zurücknehmen", "Undo the change")}
          </button>
        </div>
      )}
      <AiProviderFooter />
    </section>
  );
}
