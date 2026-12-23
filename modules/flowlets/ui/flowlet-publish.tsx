"use client";
// Publishing a draft from the Flowlet editor (#1318, modules/flowlets/flowlet-drafts.ts
// publishDraft): what changed since the active version, the permissions the
// blocks will ask for – new ones marked –, the version number and a note.
import { useCallback, useId, useState } from "react";
import { Check } from "@phosphor-icons/react";
import { errorText } from "@/modules/platform/error-message";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api, reportError } from "@/modules/ui/ui/ui";
import { grantLabel } from "./flowlet-block";
import type { FlowletState } from "./flowlet-editor-state";

// The manifest's number, or the next free one after it.
export function nextVersion(current: string, taken: string[]) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(current);
  if (!match || !taken.includes(current)) return current || "1.0.0";
  let patch = Number(match[3]);
  let next = current;
  while (taken.includes(next)) next = `${match[1]}.${match[2]}.${++patch}`;
  return next;
}

export function FlowletPublish({ state, manifest, onClose, onPublished }: { state: FlowletState; manifest: { version: string; grants: string[] }; onClose: () => void; onPublished: () => void }) {
  const t = useT();
  const id = useId();
  const [version, setVersion] = useState(() => nextVersion(manifest.version, state.published)),
    [note, setNote] = useState(""),
    [activate, setActivate] = useState(true),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState(""),
    [before, setBefore] = useState<FlowletState["files"] | null>(null);
  const active = state.active;
  const { pluginId } = state;
  const activeHash = active?.hash;
  const loadActive = useCallback(
    async (signal: AbortSignal) => (activeHash ? (await api<FlowletState>(`/api/flowlets/editor?plugin=${pluginId}&version=${activeHash}`, undefined, {}, signal)).files : null),
    [activeHash, pluginId],
  );
  // Without the active version's files the list of changes stays away.
  useAbortableTask(loadActive, { onSuccess: setBefore, onError: console.error });
  const old = new Map((before || []).map((f) => [f.path, f.sum]));
  const changes = before
    ? [
        ...state.files.filter((f) => old.get(f.path) !== f.sum).map((f) => ({ path: f.path, word: old.has(f.path) ? t("geändert", "changed") : t("neu", "new") })),
        ...before.filter((f) => !state.files.some((g) => g.path === f.path)).map((f) => ({ path: f.path, word: t("entfernt", "removed") })),
      ]
    : [];
  const added = active ? manifest.grants.filter((g) => !active.grants.includes(g)) : [];
  async function publish() {
    setBusy(true);
    setProblem("");
    try {
      await api("/api/flowlets/drafts/publish", { pluginId: state.pluginId, hash: state.draft!.hash, version: version.trim(), note: note.trim(), activate });
      onPublished();
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={t("Version veröffentlichen", "Publish a version")}>
      <form
        className="flowlet-publish"
        onSubmit={(e) => {
          e.preventDefault();
          publish().catch(reportError);
        }}
      >
        {state.draft?.source === "ai" && (
          <p className="flowlet-notice">{t("An diesem Entwurf hat die KI geschrieben. Sieh dir Code und Berechtigungen an, bevor du ihn veröffentlichst.", "The AI wrote on this draft. Look at the code and the permissions before you publish it.")}</p>
        )}
        <section>
          <h3 className="flowlet-heading">{t("Berechtigungen", "Permissions")}</h3>
          {manifest.grants.length ? (
            <ul className="flowlet-consent-list">
              {manifest.grants.map((grant) => (
                <li key={grant} className={added.includes(grant) ? "is-new" : undefined}>
                  <Check size={16} aria-hidden />
                  <span>
                    {grantLabel(grant, t)}
                    {added.includes(grant) && <small> {t("(neu)", "(new)")}</small>}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flowlet-muted">{t("Keine", "None")}</p>
          )}
          {(added.length > 0 || (!active && manifest.grants.length > 0)) && (
            <p className="flowlet-muted">{t("Die Blöcke laden erst, wenn jemand diese Berechtigungen dort freigibt.", "The blocks load once somebody approves these permissions there.")}</p>
          )}
        </section>
        {before && (
          <section>
            <h3 className="flowlet-heading">{t("Seit der aktiven Version", "Since the active version")}</h3>
            {changes.length ? (
              <ul className="flowlet-changes">
                {changes.map((c) => (
                  <li key={c.path}>
                    <span>{c.path}</span> <small>{c.word}</small>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flowlet-muted">{t("Nichts geändert", "Nothing changed")}</p>
            )}
          </section>
        )}
        <div className="flowlet-field is-row">
          <label htmlFor={`${id}v`}>{t("Versionsnummer", "Version number")}</label>
          <input id={`${id}v`} value={version} maxLength={50} required inputMode="decimal" onChange={(e) => setVersion(e.target.value)} />
        </div>
        <div className="flowlet-field">
          <label htmlFor={`${id}n`}>{t("Was ist neu? (freiwillig)", "What is new? (optional)")}</label>
          <textarea id={`${id}n`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {active && (
          <label className="checkbox-label">
            <input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} />
            <span>
              {t("Gleich aktivieren", "Activate at once")}
              <small className="muted">{t("Alle Blöcke ohne angeheftete Version laden sie.", "All blocks without a pinned version load it.")}</small>
            </span>
          </label>
        )}
        {problem && (
          <p className="flowlet-problem" role="alert">
            {problem}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !version.trim()}>
            {busy ? t("Wird veröffentlicht …", "Publishing …") : t("Veröffentlichen", "Publish")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
