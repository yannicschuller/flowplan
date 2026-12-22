"use client";
// Flowlets of a workspace (#1318, lib/flowlets.ts): upload a bundle as a ZIP
// (owners and groups with "Flowlets erstellen"), see its blocks, grants and
// network origins, its versions (immutable, by SHA-256) and which one is
// active, switch it off or remove it. The approval of the grants happens
// where a block is inserted (components/flowlet-block.ts).
import { useCallback, useEffect, useRef, useState } from "react";
import { PuzzlePiece, Storefront, Trash, UploadSimple } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { api } from "./ui";
import { confirmDanger } from "./confirm-dialog";
import { showToast } from "./toast";
import { serverMessage } from "@/lib/server-message";
import { EmptyState, SettingGroup, SettingRow, StatusBadge, SwitchRow } from "./settings-ui";
import { grantLabel } from "./flowlet-block";
import { MarketplaceLink, PublishButton } from "./marketplace";
import type { MarketplaceClientConfig } from "@/lib/marketplace-config";
import type { FlowletOrigin } from "@/lib/flowlet-signature";
import type { ConsentState } from "@/lib/flowlets";

type Flowlet = {
  id: string;
  kind: "bundle";
  name: string;
  version: string;
  description: string;
  blocks: { type: string; label: string; icon: string }[];
  requested: string[];
  enabled: boolean;
  blocked: boolean;
  hash: string;
  consent: ConsentState;
  // Its package in the Marketplace, and who published the active version.
  marketplace: FlowletOrigin | null;
  publisher: string | null;
};
type Version = { hash: string; version: string; name: string; grants: string[]; approved: string[] | null; size: number; files: number; createdAt: number; marketplace: FlowletOrigin | null };

// A version from the Marketplace that is newer there than the active one.
const isUpdate = (v: Version, info?: { active: string | null; versions: Version[] }) => {
  const active = info?.versions.find((x) => x.hash === info.active)?.marketplace;
  return !!v.marketplace && !!active && v.marketplace.version > active.version;
};

export function FlowletSettings({ workspaceId, owner, marketplace, onError }: { workspaceId: string; owner: boolean; marketplace?: MarketplaceClientConfig | null; onError: (message: string) => void }) {
  const t = useT();
  const [flowlets, setFlowlets] = useState<Flowlet[]>([]),
    [state, setState] = useState<{ on: boolean; canCreate: boolean }>({ on: true, canCreate: false }),
    [busy, setBusy] = useState(""),
    [versions, setVersions] = useState<Record<string, { active: string | null; canManage: boolean; versions: Version[] }>>({});
  const file = useRef<HTMLInputElement>(null);
  const target = useRef<string>("");
  const load = useCallback(async () => {
    try {
      const r = await api<{ plugins: (Flowlet | { kind: "url" })[]; flowlets?: { on: boolean; canCreate: boolean } }>(`/api/plugins?workspace=${workspaceId}`);
      const list = r.plugins.filter((p): p is Flowlet => p.kind === "bundle");
      setFlowlets(list);
      if (r.flowlets) setState(r.flowlets);
      const all: typeof versions = {};
      for (const f of list) all[f.id] = await api(`/api/flowlets/versions?plugin=${f.id}`);
      setVersions(all);
    } catch (e) {
      onError((e as Error).message);
    }
  }, [workspaceId, onError]);
  useEffect(() => void load(), [load]);
  const act = async (body: Record<string, unknown>) => {
    try {
      await api("/api/command", body);
      await load();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const upload = async (picked: File, flowletId: string) => {
    setBusy(flowletId || "new");
    try {
      const form = new FormData();
      form.set("workspaceId", workspaceId);
      if (flowletId) form.set("flowletId", flowletId);
      form.set("file", picked);
      const response = await fetch("/api/flowlets", { method: "POST", body: form });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(serverMessage(body.error) || t("Hochladen fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."));
      showToast({
        text: body.existed
          ? t("Diese Version gibt es schon.", "This version exists already.")
          : flowletId
            ? t("Neue Version hochgeladen. Aktiviere sie, wenn sie laden soll.", "New version uploaded. Activate it to load it.")
            : t("Flowlet hochgeladen.", "Flowlet uploaded."),
      });
      await load();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const pick = (flowletId: string) => {
    target.current = flowletId;
    file.current?.click();
  };
  const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
  return (
    <>
      <input
        ref={file}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = "";
          if (picked) void upload(picked, target.current);
        }}
      />
      <SettingGroup
        id="flowlets"
        title="Flowlets"
        description={t(
          "Eigene Blöcke, deren Code Flowplan selbst ausliefert: abgeschottet in einem Rahmen, mit Datenbanken verknüpfbar und immer nur mit den Rechten der lesenden Person. Wer einen Block einfügt, gibt seine Berechtigungen frei.",
          "Own blocks whose code Flowplan serves itself: isolated in a frame, bindable to databases and always only with the rights of the person reading. Whoever inserts a block approves its permissions.",
        )}
      >
        {!state.on && (
          <div className="setting-row wide">
            <p className="ws-note">{t("Flowlets sind auf dieser Instanz ausgeschaltet.", "Flowlets are switched off on this instance.")}</p>
          </div>
        )}
        {state.on && state.canCreate && (
          <SettingRow
            label={t("Flowlet hochladen", "Upload a Flowlet")}
            id="flowlet-upload"
            description={t("Ein ZIP mit flowplan-plugin.json (manifestVersion 2) und seinen Dateien, höchstens 5 MB.", "A ZIP with flowplan-plugin.json (manifestVersion 2) and its files, at most 5 MB.")}
          >
            <button id="flowlet-upload" type="button" className="button primary" disabled={!!busy} onClick={() => pick("")}>
              <UploadSimple aria-hidden />
              {busy === "new" ? t("Wird geprüft …", "Checking …") : t("ZIP hochladen", "Upload ZIP")}
            </button>
          </SettingRow>
        )}
        {state.on && state.canCreate && marketplace && (
          <SettingRow
            label={t("Aus dem Marketplace", "From the Marketplace")}
            description={t("Geprüfte und signierte Flowlets anderer. Auf der Seite eines Flowlets holt „In Flowplan öffnen“ es hierher.", "Reviewed and signed Flowlets by others. On a Flowlet's page, “Open in Flowplan” brings it here.")}
          >
            <MarketplaceLink config={marketplace} path="/?kind=flowlet" className="button">
              <Storefront aria-hidden /> {t("Flowlets ansehen", "Browse Flowlets")}
            </MarketplaceLink>
          </SettingRow>
        )}
        {!flowlets.length && (
          <div className="setting-row wide">
            <EmptyState icon={<PuzzlePiece size={20} />} title={t("Noch keine Flowlets", "No Flowlets yet")}>
              {state.canCreate
                ? t("Lade ein Flowlet als ZIP hoch, etwa das Beispiel aus examples/flowlet-tasks.", "Upload a Flowlet as a ZIP, such as the example in examples/flowlet-tasks.")
                : t("Eigentümer und Gruppen mit dem Recht „Flowlets erstellen“ laden Flowlets hoch.", "Owners and groups with the permission “Create Flowlets” upload Flowlets.")}
            </EmptyState>
          </div>
        )}
      </SettingGroup>
      {flowlets.map((flowlet) => {
        const info = versions[flowlet.id];
        const manage = !!info?.canManage;
        return (
          <SettingGroup
            key={flowlet.id}
            id={`flowlet-${flowlet.id}`}
            title={`${flowlet.name} ${flowlet.version}`}
            description={flowlet.description || undefined}
            actions={
              <>
                <StatusBadge tone={flowlet.blocked ? "off" : flowlet.enabled ? "ok" : "off"}>
                  {flowlet.blocked ? t("Von der Administration gesperrt", "Blocked by the administrators") : flowlet.enabled ? t("Aktiv", "Active") : t("Aus", "Off")}
                </StatusBadge>
                {owner && (
                  <button
                    type="button"
                    className="icon-button ws-danger-icon"
                    title={t("Flowlet entfernen", "Remove Flowlet")}
                    aria-label={t("Flowlet entfernen", "Remove Flowlet")}
                    onClick={async () => {
                      if (await confirmDanger(t("Flowlet mit allen Versionen entfernen? Seine Blöcke zeigen danach nur noch ihren Text.", "Remove the Flowlet with all its versions? Its blocks then only show their text."), t("Entfernen", "Remove")))
                        void act({ action: "plugin.delete", pluginId: flowlet.id });
                    }}
                  >
                    <Trash size={18} />
                  </button>
                )}
              </>
            }
          >
            {flowlet.marketplace && (
              <SettingRow
                label={t("Herkunft", "Source")}
                description={t("Neue Versionen stehen auf der Seite im Marketplace; „In Flowplan öffnen“ holt sie hierher. Flowplan fragt dort nicht selbst nach.", "New versions are on its page in the Marketplace; “Open in Flowplan” brings them here. Flowplan never asks there by itself.")}
              >
                <span className="flowlet-source">
                  <span className="ws-value">{flowlet.publisher ? t(`Marketplace, von ${flowlet.publisher}`, `Marketplace, by ${flowlet.publisher}`) : t("Die aktive Version wurde hier hochgeladen", "The active version was uploaded here")}</span>
                  <MarketplaceLink config={marketplace} path={`/t/${flowlet.marketplace.slug}`} className="button compact">
                    <Storefront aria-hidden /> {t("Nach Updates sehen", "Look for updates")}
                  </MarketplaceLink>
                </span>
              </SettingRow>
            )}
            <SettingRow label={t("Blöcke", "Blocks")}>
              <span className="ws-value">{flowlet.blocks.map((b) => `${b.icon ? b.icon + " " : ""}${b.label}`).join(", ")}</span>
            </SettingRow>
            <SettingRow label={t("Fragt nach", "Asks for")} description={flowlet.consent.approved ? t("Freigegeben für die aktive Version.", "Approved for the active version.") : t("Wartet auf die Freigabe beim Einfügen.", "Waits for the approval when inserted.")}>
              <span className="ws-value">{flowlet.requested.length ? flowlet.requested.map((g) => grantLabel(g, t)).join(" · ") : t("nur sich selbst zeigen", "only show itself")}</span>
            </SettingRow>
            <SettingRow label={t("Netzwerk", "Network")} description={t("Nur Ursprünge, die das Flowlet anfragt, die freigegeben sind und die die Administration erlaubt.", "Only origins the Flowlet asks for, that were approved and that the administrators allow.")}>
              <span className="ws-value">{flowlet.consent.network.length ? flowlet.consent.network.join(", ") : t("Kein Netzwerkzugriff", "No network access")}</span>
            </SettingRow>
            {owner && (
              <SwitchRow
                label={t("Aktiv", "Active")}
                description={t("Ausgeschaltet zeigen seine Blöcke nur ihren Text und seine Dateien werden nicht mehr ausgeliefert.", "Switched off, its blocks only show their text and its files are no longer served.")}
                checked={flowlet.enabled}
                onChange={(enabled) => void act({ action: "plugin.update", pluginId: flowlet.id, enabled })}
              />
            )}
            <SettingRow wide label={t("Versionen", "Versions")}>
              <ul className="flowlet-versions">
                {(info?.versions || []).map((v) => (
                  <li key={v.hash} className="flowlet-version">
                    <strong>{v.version}</strong>
                    <code title={v.hash}>{v.hash.slice(0, 12)}</code>
                    <span className="ws-note">
                      {t(`${v.files} Dateien`, `${v.files} files`)} · {size(v.size)}
                      {v.marketplace && ` · ${t(`Marketplace, von ${v.marketplace.publisher}`, `Marketplace, by ${v.marketplace.publisher}`)}`}
                    </span>
                    {info?.active === v.hash && <StatusBadge tone="ok">{t("Aktiv", "Active")}</StatusBadge>}
                    {isUpdate(v, info) && <StatusBadge tone="info">{t("Update", "Update")}</StatusBadge>}
                    {manage && info?.active !== v.hash && (
                      <span className="flowlet-version-actions">
                        <button type="button" className="button" onClick={() => void act({ action: "flowlet.activate", pluginId: flowlet.id, hash: v.hash })}>
                          {t("Aktivieren", "Activate")}
                        </button>
                        <button type="button" className="button" onClick={() => void act({ action: "flowlet.version.delete", pluginId: flowlet.id, hash: v.hash })}>
                          {t("Löschen", "Delete")}
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {manage && (
                <div className="flowlet-upload">
                  <button type="button" className="button" disabled={!!busy} onClick={() => pick(flowlet.id)}>
                    <UploadSimple aria-hidden />
                    {busy === flowlet.id ? t("Wird geprüft …", "Checking …") : t("Neue Version hochladen", "Upload a new version")}
                  </button>
                  {!flowlet.publisher && !flowlet.blocked && <PublishButton config={marketplace} source={{ kind: "flowlet", workspaceId, id: flowlet.id, title: flowlet.name }} className="button" />}
                </div>
              )}
            </SettingRow>
          </SettingGroup>
        );
      })}
    </>
  );
}
