"use client";
// Administration → Erweiterungen & Domains → Flowlets (#1318,
// lib/flowlets.ts): whether the instance allows them, which network
// origins they may reach (FLOWLETS_NETWORK=off keeps them off the network
// regardless) and a switch per Flowlet that blocks it everywhere.
import { useEffect, useId, useState } from "react";
import { PuzzlePiece } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { api } from "../../ui";
import { EmptyState, GroupLoading, SettingGroup, SettingRow, StatusBadge, useSaveButton, SaveActions } from "../../settings-ui";
import { useLoad } from "../../use-load";
import { InstanceSwitch, useInstanceSettings } from "./parts";

type Row = { id: string; name: string; version: string; workspace: string; enabled: boolean; blocked: boolean; publisher: string | null };

export function FlowletAdminSettings() {
  const t = useT();
  const id = useId();
  const { settings, save } = useInstanceSettings();
  const stored = (settings?.flowletNetworkOrigins ?? []).join("\n");
  const [draft, setDraft] = useState(stored);
  const [status, run] = useSaveButton();
  const [error, setError] = useState("");
  const { data: rows, error: failed, reload: load } = useLoad(async () => (await api<{ flowlets: Row[] }>("/api/admin/flowlets")).flowlets, { onError: setError });
  useEffect(() => setDraft(stored), [stored]);
  return (
    <SettingGroup
      id="flowlets"
      title="Flowlets"
      description={t(
        "Eigene Blöcke, deren Code Flowplan selbst ausliefert – abgeschottet, mit einer eigenen Sicherheitsrichtlinie und nur mit den Rechten der lesenden Person.",
        "Custom blocks whose code Flowplan serves itself – isolated, with a security policy of their own and only with the rights of the person reading.",
      )}
    >
      <InstanceSwitch
        field="flowlets"
        label={t("Flowlets erlauben", "Allow Flowlets")}
        description={
          <>
            {t("Ausgeschaltet laden keine Flowlets und niemand kann neue hochladen. Abgeschaltet mit", "When off, no Flowlet loads and nobody can upload new ones. Switched off with")} <code>FLOWLETS=off</code>.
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
              "Ein Ursprung pro Zeile, etwa https://api.example.org. Ein Flowlet erreicht nur Ursprünge, die es anfragt, die beim Einfügen freigegeben wurden und die hier stehen. Leer: kein Netzwerk. Immer aus mit",
              "One origin per line, e.g. https://api.example.org. A Flowlet reaches only origins it asks for, that were approved when inserted and that are listed here. Empty: no network. Always off with",
            )}{" "}
            <code>FLOWLETS_NETWORK=off</code>.
          </>
        }
      >
        <div className="admin-text-setting multiline">
          <textarea id={id} rows={3} value={draft} placeholder="https://api.example.org" onChange={(e) => setDraft(e.target.value)} />
          <SaveActions dirty={draft !== stored} status={status} onDiscard={() => setDraft(stored)} onSave={() => void run(() => save({ flowletNetworkOrigins: draft.split(/[\s,]+/).filter(Boolean) }))} />
        </div>
      </SettingRow>
      <SettingRow wide label={t("Flowlets dieser Instanz", "Flowlets of this instance")} description={t("Gesperrt lädt ein Flowlet nicht mehr. Eines aus dem Marketplace ist dann in allen Arbeitsbereichen gesperrt und lässt sich nicht neu installieren.", "Blocked, a Flowlet no longer loads. One from the Marketplace is then blocked in every workspace and can't be installed again.")}>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!rows ? (
          <GroupLoading error={failed} onRetry={load} />
        ) : rows.length ? (
          <ul className="flowlet-versions">
            {rows.map((row) => (
              <li key={row.id} className="flowlet-version">
                <strong>{row.name}</strong>
                <span className="ws-note">
                  {row.version} · {row.workspace}
                  {row.publisher && ` · ${t(`Marketplace, von ${row.publisher}`, `Marketplace, by ${row.publisher}`)}`}
                </span>
                {row.blocked && <StatusBadge tone="off">{t("Gesperrt", "Blocked")}</StatusBadge>}
                <span className="flowlet-version-actions">
                  <button
                    type="button"
                    className="button"
                    aria-label={`${row.blocked ? t("Freigeben", "Unblock") : t("Sperren", "Block||account")}: ${row.name}`}
                    onClick={() => {
                      setError("");
                      void api("/api/command", { action: "admin.flowlet.block", pluginId: row.id, blocked: !row.blocked }).then(load, (e: Error) => setError(e.message));
                    }}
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
