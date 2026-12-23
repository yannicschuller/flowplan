"use client";
// Flowlets of a workspace (#1318, modules/flowlets/flowlets.ts): upload a bundle as a ZIP
// (owners and groups with "Flowlets erstellen"), see its blocks, grants and
// network origins, its versions (immutable, by SHA-256) and which one is
// active, switch it off or remove it. The approval of the grants happens
// where a block is inserted (modules/flowlets/ui/flowlet-block.ts).
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useRef, useState } from "react";
import { PencilSimple, Plus, PuzzlePiece, Storefront, Trash, UploadSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { displayDate } from "@/modules/shared/display-date";
import { api } from "@/modules/ui/ui/ui";
import { confirmDanger, promptText } from "@/modules/ui/ui/confirm-dialog";
import { FLOWLETS_CHANGED, flowletsChanged, openFlowletEditor } from "@/modules/ui/ui/flowlet-editor-open";
import { showToast } from "@/modules/ui/ui/toast";
import { serverMessage } from "@/modules/i18n/server-message";
import { SettingGroup, SettingRow, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, StatusBadge } from "@/modules/ui/ui/form-primitives";
import { grantLabel } from "./flowlet-block";
import { MarketplaceLink, PublishButton } from "@/modules/editor-kit/ui/marketplace";
import type { MarketplaceClientConfig } from "@/modules/shared/marketplace-client-config";
import type { FlowletOrigin } from "@/modules/flowlets/flowlet-signature";
import type { ConsentState } from "@/modules/flowlets/flowlets";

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
type Version = { hash: string; version: string; name: string; grants: string[]; approved: string[] | null; size: number; files: number; createdAt: number; note: string; author: string; source: string; marketplace: FlowletOrigin | null };
// The person's own drafts (modules/flowlets/flowlet-drafts.ts myDrafts).
type Draft = { pluginId: string; name: string; savedAt: number; published: boolean };

// A version from the Marketplace that is newer there than the active one.
const isUpdate = (v: Version, info?: { active: string | null; versions: Version[] }) => {
  const active = info?.versions.find((x) => x.hash === info.active)?.marketplace;
  return !!v.marketplace && !!active && v.marketplace.version > active.version;
};

export function FlowletSettings({ workspaceId, owner, marketplace, onError }: { workspaceId: string; owner: boolean; marketplace?: MarketplaceClientConfig | null; onError: (message: string) => void }) {
  const t = useT();
  const [flowlets, setFlowlets] = useState<Flowlet[]>([]),
    [state, setState] = useState<{ on: boolean; canCreate: boolean; drafts: Draft[] }>({ on: true, canCreate: false, drafts: [] }),
    [busy, setBusy] = useState(""),
    [versions, setVersions] = useState<Record<string, { active: string | null; canManage: boolean; versions: Version[] }>>({});
  const file = useRef<HTMLInputElement>(null);
  const target = useRef<string>("");
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const r = await api<{ plugins: (Flowlet | { kind: "url" })[]; flowlets?: { on: boolean; canCreate: boolean; drafts: Draft[] } }>(`/api/plugins?workspace=${workspaceId}`, undefined, {}, signal);
      if (signal?.aborted) return;
      const list = r.plugins.filter((p): p is Flowlet => p.kind === "bundle");
      setFlowlets(list);
      if (r.flowlets) setState(r.flowlets);
      const all: typeof versions = {};
      for (const f of list) all[f.id] = await api(`/api/flowlets/versions?plugin=${f.id}`, undefined, {}, signal);
      if (signal?.aborted) return;
      setVersions(all);
    } catch (e) {
      if (!signal?.aborted) onError(e instanceof Error ? e.message : String(e));
    }
  }, [workspaceId, onError]);
  const [changes, setChanges] = useState(0);
  useAbortableTask(load, { reload: changes, onError: (error) => onError(error.message) });
  // Published or saved in the editor (modules/flowlets/ui/flowlet-editor.tsx).
  useSubscription(() => {
    const changed = () => setChanges((n) => n + 1);
    window.addEventListener(FLOWLETS_CHANGED, changed);
    return () => window.removeEventListener(FLOWLETS_CHANGED, changed);
  }, []);
  const act = async (body:
    | { action: "plugin.delete"; pluginId: string }
    | { action: "plugin.update"; pluginId: string; enabled: boolean }
    | { action: "flowlet.activate" | "flowlet.version.delete"; pluginId: string; hash: string }
  ) => {
    try {
      await api("/api/command", body);
      await load();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };
  const begin = async () => {
    const name = await promptText(t("Wie soll das Flowlet heißen?", "What should the Flowlet be called?"), { confirm: t("Erstellen", "Create"), maxLength: 60 });
    if (!name) return;
    setBusy("begin");
    try {
      const { pluginId } = await api<{ pluginId: string }>("/api/flowlets/drafts/new", { workspaceId, name });
      openFlowletEditor({ pluginId });
      await load();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };
  const discard = async (draft: Draft) => {
    if (!(await confirmDanger(t("Dieses Flowlet verwerfen? Es wurde noch nicht veröffentlicht und ist danach weg.", "Discard this Flowlet? It was not published yet and is gone afterwards."), t("Verwerfen", "Discard")))) return;
    try {
      await api("/api/flowlets/drafts/delete", { pluginId: draft.pluginId });
      await load();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };
  const day = (at: number) => displayDate(at);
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
      onError(e instanceof Error ? e.message : String(e));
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
          if (picked) return upload(picked, target.current);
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
            <p className="ws-note m-[0] text-secondary-text [font-size:var(--text-md)] [line-height:1.5]">{t("Flowlets sind auf dieser Instanz ausgeschaltet.", "Flowlets are switched off on this instance.")}</p>
          </div>
        )}
        {state.on && state.canCreate && (
          <SettingRow
            label={t("Flowlet schreiben", "Write a Flowlet")}
            description={t("Im Editor mit Vorschau, auf Wunsch schreibt die KI mit. Andere sehen es erst, wenn du es veröffentlichst.", "In the editor with a preview, with the AI if you like. Others see it once you publish it.")}
          >
            <button type="button" className="button primary" disabled={!!busy} onClick={begin}>
              <Plus aria-hidden />
              {t("Neues Flowlet", "New Flowlet")}
            </button>
          </SettingRow>
        )}
        {state.drafts
          .filter((d) => !d.published)
          .map((d) => (
            <SettingRow key={d.pluginId} label={d.name} description={t(`Dein Entwurf vom ${day(d.savedAt)}, noch nicht veröffentlicht`, `Your draft of ${day(d.savedAt)}, not published yet`)}>
              <span className="flowlet-version-actions">
                <button type="button" className="button" onClick={() => discard(d)}>
                  {t("Verwerfen", "Discard")}
                </button>
                <button type="button" className="button" onClick={() => openFlowletEditor({ pluginId: d.pluginId })}>
                  {t("Weiterschreiben", "Continue")}
                </button>
              </span>
            </SettingRow>
          ))}
        {state.on && state.canCreate && (
          <SettingRow
            label={t("Flowlet hochladen", "Upload a Flowlet")}
            id="flowlet-upload"
            description={t("Ein ZIP mit flowplan-plugin.json (manifestVersion 2) und seinen Dateien, höchstens 5 MB.", "A ZIP with flowplan-plugin.json (manifestVersion 2) and its files, at most 5 MB.")}
          >
            <button id="flowlet-upload" type="button" className="button" disabled={!!busy} onClick={() => pick("")}>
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
                ? t("Schreib dein erstes im Editor oder lade eins als ZIP hoch, etwa das Beispiel aus examples/flowlet-tasks.", "Write your first one in the editor or upload one as a ZIP, such as the example in examples/flowlet-tasks.")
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
                        await act({ action: "plugin.delete", pluginId: flowlet.id });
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
                  <span className="ws-value max-w-[44ch] text-secondary-text [font-size:var(--text-md)]">{flowlet.publisher ? t(`Marketplace, von ${flowlet.publisher}`, `Marketplace, by ${flowlet.publisher}`) : t("Die aktive Version wurde hier hochgeladen", "The active version was uploaded here")}</span>
                  <MarketplaceLink config={marketplace} path={`/t/${flowlet.marketplace.slug}`} className="button compact">
                    <Storefront aria-hidden /> {t("Nach Updates sehen", "Look for updates")}
                  </MarketplaceLink>
                </span>
              </SettingRow>
            )}
            <SettingRow label={t("Blöcke", "Blocks")}>
              <span className="ws-value max-w-[44ch] text-secondary-text [font-size:var(--text-md)]">{flowlet.blocks.map((b) => `${b.icon ? b.icon + " " : ""}${b.label}`).join(", ")}</span>
            </SettingRow>
            <SettingRow label={t("Fragt nach", "Asks for")} description={flowlet.consent.approved ? t("Freigegeben für die aktive Version.", "Approved for the active version.") : t("Wartet auf die Freigabe beim Einfügen.", "Waits for the approval when inserted.")}>
              <span className="ws-value max-w-[44ch] text-secondary-text [font-size:var(--text-md)]">{flowlet.requested.length ? flowlet.requested.map((g) => grantLabel(g, t)).join(" · ") : t("nur sich selbst zeigen", "only show itself")}</span>
            </SettingRow>
            <SettingRow label={t("Netzwerk", "Network")} description={t("Nur Ursprünge, die das Flowlet anfragt, die freigegeben sind und die die Administration erlaubt.", "Only origins the Flowlet asks for, that were approved and that the administrators allow.")}>
              <span className="ws-value max-w-[44ch] text-secondary-text [font-size:var(--text-md)]">{flowlet.consent.network.length ? flowlet.consent.network.join(", ") : t("Kein Netzwerkzugriff", "No network access")}</span>
            </SettingRow>
            {owner && (
              <SwitchRow
                label={t("Aktiv", "Active")}
                description={t("Ausgeschaltet zeigen seine Blöcke nur ihren Text und seine Dateien werden nicht mehr ausgeliefert.", "Switched off, its blocks only show their text and its files are no longer served.")}
                checked={flowlet.enabled}
                onChange={(enabled) => act({ action: "plugin.update", pluginId: flowlet.id, enabled })}
              />
            )}
            <SettingRow wide label={t("Versionen", "Versions")}>
              <ul className="flowlet-versions">
                {(info?.versions || []).map((v) => (
                  <li key={v.hash} className="flowlet-version">
                    <strong>{v.version}</strong>
                    <code title={v.hash}>{v.hash.slice(0, 12)}</code>
                    <span className="ws-note m-[0] text-secondary-text [font-size:var(--text-md)] [line-height:1.5]">
                      {[
                        day(v.createdAt),
                        v.author,
                        v.marketplace ? t(`Marketplace, von ${v.marketplace.publisher}`, `Marketplace, by ${v.marketplace.publisher}`) : v.source === "ai" && t("mit KI", "with AI"),
                        t(`${v.files} Dateien`, `${v.files} files`),
                        size(v.size),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    {info?.active === v.hash && <StatusBadge tone="ok">{t("Aktiv", "Active")}</StatusBadge>}
                    {isUpdate(v, info) && <StatusBadge tone="info">{t("Update", "Update")}</StatusBadge>}
                    {manage && info?.active !== v.hash && (
                      <span className="flowlet-version-actions">
                        {state.canCreate && (
                          <button type="button" className="button" title={t("Mit dieser Version weiterschreiben", "Go on from this version")} onClick={() => openFlowletEditor({ pluginId: flowlet.id, version: v.hash })}>
                            {t("Öffnen", "Open")}
                          </button>
                        )}
                        <button type="button" className="button" onClick={() => act({ action: "flowlet.activate", pluginId: flowlet.id, hash: v.hash }).then(flowletsChanged)}>
                          {t("Aktivieren", "Activate")}
                        </button>
                        <button type="button" className="button" onClick={() => act({ action: "flowlet.version.delete", pluginId: flowlet.id, hash: v.hash })}>
                          {t("Löschen", "Delete")}
                        </button>
                      </span>
                    )}
                    {v.note && <p className="flowlet-version-note">{v.note}</p>}
                  </li>
                ))}
              </ul>
              {manage && (
                <div className="flowlet-upload">
                  {state.canCreate && !flowlet.blocked && (
                    <button type="button" className="button" disabled={!!busy} onClick={() => openFlowletEditor({ pluginId: flowlet.id })}>
                      <PencilSimple aria-hidden />
                      {state.drafts.some((d) => d.pluginId === flowlet.id) ? t("Entwurf weiterschreiben", "Continue your draft") : t("Bearbeiten", "Edit")}
                    </button>
                  )}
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
