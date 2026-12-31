"use client";
// Settings → API & KI-Assistenten → Verbundene Apps (#1862, lib/oauth.ts):
// the apps this person connected by signing in, and how to end that.
import { useState } from "react";
import { PlugsConnected } from "@phosphor-icons/react";
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { ConnectedApps } from "@/lib/oauth";
import { confirmDanger } from "./confirm-dialog";
import { useT } from "./i18n";
import { EmptyState, GroupLoading, ResponsiveTable, SettingGroup, StatusBadge } from "./settings-ui";
import { api } from "./ui";
import { useLoad } from "./use-load";

export function useConnectedApps(onError: (message: string) => void) {
  const { data: state, error, reload: load } = useLoad(() => api<ConnectedApps>("/api/oauth/apps"), { onError });
  return { state, error, load };
}

export function ConnectedAppsSettings({ state, error, load, onError }: ReturnType<typeof useConnectedApps> & { onError: (message: string) => void }) {
  const t = useT();
  const [busy, setBusy] = useState("");
  const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString(LOCALE_TAG, clockOptions({ dateStyle: "short", timeStyle: "short" })) : t("nie", "never"));
  const disconnect = async ({ id, name }: { id: string; name: string }) => {
    if (!(await confirmDanger(t(`${name} trennen? Der Zugriff der App endet sofort; danach musst du sie neu anmelden.`, `Disconnect ${name}? The app's access ends at once; you then have to sign it in again.`), t("Trennen", "Disconnect")))) return;
    setBusy(id);
    await api("/api/command", { action: "token.revoke", id }).catch((e) => onError((e as Error).message));
    await load();
    setBusy("");
  };
  if (!state)
    return (
      <SettingGroup id="connected-apps" title={t("Verbundene Apps", "Connected apps")}>
        <GroupLoading error={error} onRetry={load} />
      </SettingGroup>
    );
  return (
    <SettingGroup
      id="connected-apps"
      title={t("Verbundene Apps", "Connected apps")}
      description={t(
        "Apps wie ChatGPT, denen du per Anmeldung Zugriff gegeben hast. Sie handeln mit deinen Rechten. Trennst du eine App, endet ihr Zugriff sofort. Nach 90 Tagen ohne Nutzung endet er von selbst.",
        "Apps such as ChatGPT that you gave access by signing in. They act with your permissions. When you disconnect an app, its access ends at once. After 90 days without use it ends by itself.",
      )}
    >
      <div className="setting-row wide">
        {!state.apps.length ? (
          <EmptyState icon={<PlugsConnected size={20} />} title={t("Keine verbundenen Apps", "No connected apps")}>
            {state.available === "yes"
              ? t("Füge in der App die Adresse unter „KI-Assistenten (MCP)“ hinzu und melde dich an, wenn sie danach fragt.", "Add the address under “AI assistants (MCP)” in the app and sign in when it asks you to.")
              : state.available === "off"
                ? t("Die Administration hat das Verbinden per Anmeldung ausgeschaltet. API-Tokens gehen weiterhin.", "Your administrators have switched off connecting by signing in. API tokens still work.")
                : t("Verbinden per Anmeldung braucht eine Flowplan-Adresse mit https. API-Tokens gehen weiterhin.", "Connecting by signing in needs a Flowplan address with https. API tokens still work.")}
          </EmptyState>
        ) : (
          <div className="integration-list">
            <ResponsiveTable
              label={t("Verbundene Apps", "Connected apps")}
              rows={state.apps}
              rowKey={(app) => app.id}
              columns={[
                {
                  key: "name",
                  header: t("Name", "Name"),
                  primary: true,
                  render: (app) => (
                    <span className="api-token-name">
                      <strong>{app.name}</strong>
                      <code>{app.host ?? t("Programm auf deinem Gerät", "Program on your device")}</code>
                    </span>
                  ),
                },
                {
                  key: "scope",
                  header: t("Rechte", "Permissions"),
                  render: (app) =>
                    app.scope === "write" ? <StatusBadge tone="warn">{t("Lesen und schreiben", "Read and write")}</StatusBadge> : <StatusBadge tone="info">{t("Nur lesen", "Read only")}</StatusBadge>,
                },
                { key: "since", header: t("Verbunden seit", "Connected since"), render: (app) => when(app.createdAt) },
                { key: "used", header: t("Zuletzt benutzt", "Last used"), render: (app) => when(app.lastUsedAt) },
                {
                  key: "actions",
                  header: t("Aktionen", "Actions"),
                  align: "end",
                  render: (app) => (
                    <button type="button" className="button compact" disabled={!!busy} aria-label={t(`${app.name} trennen`, `Disconnect ${app.name}`)} onClick={() => void disconnect(app)}>
                      {t("Trennen", "Disconnect")}
                    </button>
                  ),
                },
              ]}
            />
          </div>
        )}
      </div>
      {!!state.apps.length && state.available !== "yes" && (
        <p className="setting-note">
          {state.available === "off"
            ? t("Die Administration hat das Verbinden per Anmeldung ausgeschaltet: Diese Apps haben gerade keinen Zugriff.", "Your administrators have switched off connecting by signing in: these apps have no access at the moment.")
            : t("Diese Flowplan-Adresse hat kein https: Diese Apps haben gerade keinen Zugriff.", "This Flowplan address has no https: these apps have no access at the moment.")}
        </p>
      )}
    </SettingGroup>
  );
}
