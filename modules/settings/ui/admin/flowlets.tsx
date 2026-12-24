"use client";
// Administration → Erweiterungen & Domains → Flowlets (#1318,
// modules/flowlets/flowlets.ts): whether the instance allows them, which network
// origins they may reach (FLOWLETS_NETWORK=off keeps them off the network
// regardless) and a switch per Flowlet that blocks it everywhere.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useId, useState } from "react";
import { PuzzlePiece } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, SaveState, StatusBadge, useSaveState } from "@/modules/ui/ui/form-primitives";
import { InstanceSwitch, useInstanceSettings } from "./parts";

type Row = { id: string; name: string; version: string; workspace: string; enabled: boolean; blocked: boolean; publisher: string | null };

export function FlowletAdminSettings() {
  const t = useT();
  const id = useId();
  const { settings, save } = useInstanceSettings();
  const [status, run] = useSaveState();
  const stored = (settings?.flowletNetworkOrigins ?? []).join("\n");
  const [edit, setEdit] = useState<{ base: string; text: string } | null>(null);
  if (edit && edit.base !== stored) setEdit(null);
  const draft = edit?.text ?? stored;
  const [error, setError] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await api<{ flowlets: Row[] }>("/api/admin/flowlets", undefined, {}, signal);
      if (!signal?.aborted) setRows(result.flowlets);
    } catch (e) {
      if (!signal?.aborted) setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useAbortableTask(load, { onError: (error) => setError(error.message) });
  return (
    <SettingGroup
      id="flowlets"
      title="Flowlets"
      description={t("Eigene Blöcke, abgeschottet und nur mit den Rechten der lesenden Person.", "Own blocks, isolated and only with the rights of the person reading.")}
    >
      <InstanceSwitch
        field="flowlets"
        label={t("Flowlets erlauben", "Allow Flowlets")}
        description={
          <>
            {t("Ausgeschaltet laden keine, und niemand kann neue hochladen. Immer aus mit", "When off, none load and nobody can upload new ones. Always off with")} <code>FLOWLETS=off</code>.
          </>
        }
      />
      <SettingRow
        wide
        id={id}
        label={t("Erlaubte Netzwerkziele", "Allowed network origins")}
        description={
          <>
            {t(
              "Ein Ursprung pro Zeile. Ein Flowlet erreicht nur, was es anfragt, was beim Einfügen freigegeben wurde und was hier steht. Leer: kein Netzwerk. Immer aus mit",
              "One origin per line. A Flowlet reaches only what it asks for, what was approved when inserted and what is listed here. Empty: no network. Always off with",
            )}{" "}
            <code>FLOWLETS_NETWORK=off</code>.
          </>
        }
      >
        <div className="admin-text-setting multiline flex-wrap items-center gap-fixed-8 w-full">
          <textarea id={id} rows={3} value={draft} readOnly={status.state === "saving"} placeholder="https://api.example.org" onChange={(e) => setEdit({ base: stored, text: e.target.value })} />
          {(draft !== stored || status.state !== "idle") && (
            <span className="admin-text-actions flex flex-wrap items-center justify-end gap-fixed-8">
              {draft !== stored && (
                <>
                  <button type="button" className="button" onClick={() => setEdit(null)} disabled={status.state === "saving"}>
                    {t("Verwerfen", "Discard")}
                  </button>
                  <button
                    type="button"
                    className="button primary"
                    disabled={status.state === "saving"}
                    onClick={() => run(() => save({ flowletNetworkOrigins: draft.split(/[\s,]+/).filter(Boolean) }))}
                  >
                    {t("Speichern", "Save")}
                  </button>
                </>
              )}
              <SaveState status={status} />
            </span>
          )}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </div>
      </SettingRow>
      <SettingRow wide label={t("Flowlets dieser Instanz", "Flowlets of this instance")} description={t("Sperrst du eines aus dem Marketplace, gilt das in allen Arbeitsbereichen, und es lässt sich nicht neu installieren.", "Blocking one from the Marketplace blocks it in every workspace, and it can't be installed again.")}>
        {rows.length ? (
          <ul className="flowlet-versions">
            {rows.map((row) => (
              <li key={row.id} className="flowlet-version">
                <span className="flowlet-version-text">
                  <strong>
                    {row.name}
                    {row.blocked && <StatusBadge tone="off">{t("Gesperrt", "Blocked")}</StatusBadge>}
                  </strong>
                  <small>
                    {row.version} · {row.workspace}
                    {row.publisher && ` · ${t(`Marketplace, von ${row.publisher}`, `Marketplace, by ${row.publisher}`)}`}
                  </small>
                </span>
                <span className="flowlet-version-actions">
                  <button
                    type="button"
                    className="button compact"
                    onClick={() => api("/api/command", { action: "admin.flowlet.block", pluginId: row.id, blocked: !row.blocked }).then(() => load(), (e: Error) => setError(e.message))}
                  >
                    {row.blocked ? t("Freigeben", "Unblock") : t("Sperren", "Block||account")}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={<PuzzlePiece size={20} />} title={t("Noch keine Flowlets", "No Flowlets yet")} />
        )}
      </SettingRow>
    </SettingGroup>
  );
}
