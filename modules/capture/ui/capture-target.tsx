"use client";
// The database a capture goes into, with the person's default capture
// database preselected; "Use as default" remembers another choice.
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { useCallback, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { api, friendlyError, isTransient } from "@/modules/ui/ui/ui";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { useTimeout } from "@/modules/ui/ui/browser-effects";
import { CONTROL, SaveState, type SaveStatus } from "@/modules/ui/ui/form-primitives";

export type CaptureDatabase = { id: string; title: string; icon: string; space: string };
export type CaptureTargets = { databases: CaptureDatabase[]; default: string | null };

export function useCaptureTargets(workspaceId: string) {
  const [loaded, setLoaded] = useState<{ workspaceId: string; targets: CaptureTargets; offline: boolean } | null>(null);
  const load = useCallback(async (signal: AbortSignal) => {
    if (!workspaceId) return null;
    const targets = await api<CaptureTargets>(`/api/capture?workspace=${workspaceId}`, undefined, {}, signal);
    return { workspaceId, targets, offline: false };
  }, [workspaceId]);
  useAbortableTask(load, {
    onStart: () => setLoaded(null),
    onSuccess: setLoaded,
    onError: (error) => setLoaded({ workspaceId, targets: { databases: [], default: null }, offline: isTransient(error) }),
  });
  const current = loaded?.workspaceId === workspaceId ? loaded : null;
  function setTargets(targets: CaptureTargets) {
    setLoaded({ workspaceId, targets, offline: false });
  }
  return [current?.targets ?? null, setTargets, !!current?.offline] as const;
}

// After saving: remembers the chosen database as default when asked.
export async function rememberCaptureTarget(workspaceId: string, pageId: string, targets: CaptureTargets | null) {
  if (targets?.default === pageId) return;
  await api("/api/command", { action: "capture.target", workspaceId, pageId });
}

export function CaptureTargetPicker({
  targets,
  value,
  onChange,
  makeDefault,
  onMakeDefault,
  disabled = false,
}: {
  targets: CaptureTargets | null;
  value: string;
  onChange: (id: string) => void;
  makeDefault: boolean;
  onMakeDefault: (on: boolean) => void;
  disabled?: boolean;
}) {
  const t = useT();
  if (!targets) return <p className="muted small">{t("Datenbanken werden geladen …", "Loading databases …")}</p>;
  if (!targets.databases.length)
    return <p className="muted small">{t("Es gibt keine Datenbank, in die du schreiben darfst.", "There is no database you may write to.")}</p>;
  const spaces = new Set(targets.databases.map((d) => d.space)).size > 1;
  return (
    <>
      <label>
        {t("Datenbank", "Database")}
        <Select disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
          {targets.databases.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title || t("Ohne Titel", "Untitled")}
              {spaces && d.space ? ` · ${d.space}` : ""}
            </option>
          ))}
        </Select>
      </label>
      {value && value !== targets.default && (
        <label className="checkbox-label">
          <input type="checkbox" disabled={disabled} checked={makeDefault} onChange={(e) => onMakeDefault(e.target.checked)} />
          {t("Als Standard zum Erfassen verwenden", "Use as default for capturing")}
        </label>
      )}
    </>
  );
}

// Settings → Web-Clipper: the default capture database of this workspace,
// as a card with one row; saves on change.
export function CaptureDefaultSetting({ workspaceId }: { workspaceId: string }) {
  return <DefaultDatabase key={workspaceId} workspaceId={workspaceId} />;
}

function DefaultDatabase({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const [targets, setTargets] = useCaptureTargets(workspaceId);
  const [status, setStatus] = useState<SaveStatus>({ state: "idle" });
  const saving = useRef(false);
  useTimeout(() => setStatus({ state: "idle" }), status.state === "saved" ? 3000 : null);
  if (!targets?.databases.length) return null;
  return (
    <SettingGroup id="capture" title={t("Erfassen", "Capture")}>
      <SettingRow
        id="capture-default"
        label={t("Datenbank zum Erfassen", "Database for capturing")}
        description={t(
          `Teilen, Web-Clipper und „Schnell erfassen“${keyHints.action("capture") && ` (${keyHints.action("capture")})`} erstellen Einträge in dieser Datenbank, etwa in deinem Eingang. Die Standardvorlage der Datenbank wird übernommen.`,
          `Share, the web clipper and “Quick capture”${keyHints.action("capture") && ` (${keyHints.action("capture")})`} create records in this database, e.g. your inbox. The database's default record template applies.`,
        )}
      >
        <Select
          id="capture-default"
          className={CONTROL.lg}
          value={targets.default || ""}
          disabled={status.state === "saving"}
          onChange={(e) => {
            const pageId = e.target.value || null;
            if (saving.current) return;
            saving.current = true;
            setStatus({ state: "saving" });
            api("/api/command", { action: "capture.target", workspaceId, pageId })
              .then(() => {
                setTargets({ ...targets, default: pageId });
                setStatus({ state: "saved" });
              })
              .catch((error) => setStatus({ state: "error", error: friendlyError(error) }))
              .finally(() => { saving.current = false; });
          }}
        >
          <option value="">{t("Keine – als Seite speichern", "None – save as a page")}</option>
          {targets.databases.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title || t("Ohne Titel", "Untitled")}
              {d.space ? ` · ${d.space}` : ""}
            </option>
          ))}
        </Select>
        <SaveState status={status} />
      </SettingRow>
    </SettingGroup>
  );
}
