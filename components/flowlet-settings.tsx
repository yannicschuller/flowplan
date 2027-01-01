"use client";
// Flowlets of a workspace (#1318, lib/flowlets.ts): upload a bundle as a ZIP
// (owners and groups with "Flowlets erstellen"), see its blocks, grants and
// network origins, its versions (immutable, by SHA-256) and which one is
// active, switch it off or remove it. The approval of the grants happens
// where a block is inserted (components/flowlet-block.ts).
import { useEffect, useRef, useState } from "react";
import { ArrowsClockwise, DownloadSimple, PencilSimple, Plus, PuzzlePiece, Storefront, Trash, UploadSimple } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { api } from "./ui";
import { confirmDanger, promptText } from "./confirm-dialog";
import { FLOWLETS_CHANGED, flowletsChanged, openFlowletEditor } from "./flowlet-editor-open";
import { showToast } from "./toast";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { serverJson } from "@/lib/server-fetch";
import { EmptyState, GroupLoading, SaveState, SettingGroup, SettingRow, StatusBadge, SwitchRow, useSaveState } from "./settings-ui";
import { useLoad } from "./use-load";
import { grantLabel } from "./flowlet-block";
import { MarketplaceLink, PublishButton, openFromMarketplace } from "./marketplace";
import type { MarketplaceClientConfig } from "@/lib/marketplace-config";
import type { FlowletOrigin } from "@/lib/flowlet-signature";
import type { ConsentState } from "@/lib/flowlets";
import type { FlowletUpdates } from "@/lib/flowlet-updates";
import { counted } from "@/lib/counted";
import { ago } from "./settings/admin/monitoring-format";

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
// The person's own drafts (lib/flowlet-drafts.ts myDrafts).
type Draft = { pluginId: string; name: string; savedAt: number; published: boolean };

// A version from the Marketplace that is newer there than the active one.
const isUpdate = (v: Version, info?: { active: string | null; versions: Version[] }) => {
  const active = info?.versions.find((x) => x.hash === info.active)?.marketplace;
  return !!v.marketplace && !!active && v.marketplace.version > active.version;
};

export function FlowletSettings({ workspaceId, owner, marketplace, onError }: { workspaceId: string; owner: boolean; marketplace?: MarketplaceClientConfig | null; onError: (message: string) => void }) {
  const t = useT();
  const { data, error, reload: load, set } = useLoad(
    async () => {
      const r = await api<{ plugins: (Flowlet | { kind: "url" })[]; flowlets?: { on: boolean; canCreate: boolean; drafts: Draft[] } }>(`/api/plugins?workspace=${workspaceId}`);
      const flowlets = r.plugins.filter((p): p is Flowlet => p.kind === "bundle");
      const versions: Record<string, { active: string | null; canManage: boolean; versions: Version[] }> = {};
      for (const f of flowlets) versions[f.id] = await api(`/api/flowlets/versions?plugin=${f.id}`);
      // Newer versions in the Marketplace, as last asked (lib/flowlet-updates.ts).
      // The list shows without them when only this fails.
      const updates = flowlets.some((f) => f.marketplace)
        ? await api<FlowletUpdates | null>(`/api/flowlets/updates?workspace=${workspaceId}`).catch((e: Error) => {
            onError(e.message);
            return null;
          })
        : null;
      return { flowlets, versions, state: r.flowlets, updates };
    },
    { key: workspaceId, onError },
  );
  const { flowlets = [], versions = {}, state = { on: true, canCreate: false, drafts: [] as Draft[] }, updates = null } = data ?? {};
  const setUpdates = (next: FlowletUpdates) => set((now) => ({ ...now, updates: next }));
  const [busy, setBusy] = useState("");
  // The Flowlet whose change saves right now, or did last.
  const [status, run] = useSaveState();
  const [savedIn, setSavedIn] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const target = useRef<string>("");
  // Published or saved in the editor (components/flowlet-editor.tsx).
  useEffect(() => {
    const changed = () => void load();
    window.addEventListener(FLOWLETS_CHANGED, changed);
    return () => window.removeEventListener(FLOWLETS_CHANGED, changed);
  }, [load]);
  const act = (body: { action: string; pluginId: string } & Record<string, unknown>) => {
    setSavedIn(body.pluginId);
    return run(async () => {
      await api("/api/command", body);
      await load();
      return true;
    });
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
      onError((e as Error).message);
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
      onError((e as Error).message);
    }
  };
  const lookForUpdates = async () => {
    setBusy("updates");
    try {
      const found = await api<FlowletUpdates>("/api/flowlets/updates", { workspaceId });
      setUpdates(found);
      const count = Object.keys(found.updates).length;
      showToast(
        !found.reached
          ? { text: t("Der Marketplace ist gerade nicht erreichbar. Versuche es später noch einmal.", "The Marketplace cannot be reached right now. Try again later."), tone: "error" }
          : { text: !count ? t("Alle Flowlets sind aktuell.", "All Flowlets are up to date.") : count === 1 ? t("Für 1 Flowlet gibt es eine neue Version.", "There is a new version of 1 Flowlet.") : t(`Für ${count} Flowlets gibt es neue Versionen.`, `There are new versions of ${count} Flowlets.`) },
      );
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const setDaily = async (daily: boolean) => {
    try {
      setUpdates(await api<FlowletUpdates>("/api/flowlets/updates", { workspaceId, daily }));
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const fetchUpdate = async (flowlet: Flowlet) => {
    if (!marketplace || !flowlet.marketplace) return;
    setBusy(`update-${flowlet.id}`);
    try {
      await openFromMarketplace(marketplace, flowlet.marketplace.slug);
    } catch {
      onError(t("Die neue Version ließ sich nicht laden. Versuche es noch einmal oder öffne sie im Marketplace.", "The new version could not be loaded. Try again or open it in the Marketplace."));
    } finally {
      setBusy("");
    }
  };
  const sources: Record<string, string> = { ai: t("mit KI", "with AI") };
  const day = (at: number) => new Date(at).toLocaleDateString(LOCALE_TAG, { dateStyle: "medium" });
  const upload = async (picked: File, flowletId: string) => {
    setBusy(flowletId || "new");
    try {
      const form = new FormData();
      form.set("workspaceId", workspaceId);
      if (flowletId) form.set("flowletId", flowletId);
      form.set("file", picked);
      const body = await serverJson<{ existed?: boolean }>(t, "/api/flowlets", { method: "POST", body: form });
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
          "Custom blocks whose code Flowplan serves itself: isolated in a frame, bindable to databases and always only with the rights of the person reading. Whoever inserts a block approves its permissions.",
        )}
      >
        {!state.on && (
          <div className="setting-row wide">
            <p className="ws-note">{t("Flowlets sind auf dieser Instanz ausgeschaltet.", "Flowlets are switched off on this instance.")}</p>
          </div>
        )}
        {state.on && state.canCreate && (
          <SettingRow
            label={t("Flowlet schreiben", "Write a Flowlet")}
            description={t("Im Editor mit Vorschau, auf Wunsch schreibt die KI mit. Andere sehen es erst, wenn du es veröffentlichst.", "In the editor with a preview, with the AI if you like. Others see it once you publish it.")}
          >
            <button type="button" className="button primary" disabled={!!busy} onClick={() => void begin()}>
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
                <button type="button" className="button" onClick={() => void discard(d)}>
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
        {state.on && marketplace && updates?.may && (
          <SettingRow
            label={t("Neue Versionen", "New versions")}
            anchor="flowlet-updates"
            description={updates.checkedAt ? t(`Zuletzt geprüft: ${ago(updates.checkedAt, t)}`, `Last checked: ${ago(updates.checkedAt, t)}`) : t("Fragt den Marketplace nach neueren Versionen deiner Flowlets.", "Asks the Marketplace for newer versions of your Flowlets.")}
          >
            <button type="button" className="button" disabled={!!busy} onClick={() => void lookForUpdates()}>
              <ArrowsClockwise aria-hidden />
              {busy === "updates" ? t("Wird geprüft …", "Checking …") : t("Nach Updates suchen", "Look for updates")}
            </button>
          </SettingRow>
        )}
        {state.on && marketplace && updates && owner && (
          <SwitchRow
            label={t("Täglich nachsehen", "Check every day")}
            description={t(
              "Der Server fragt einmal am Tag beim Marketplace nach und sagt den Eigentümern im Posteingang Bescheid. Über deine Instanz und deine Flowlets wird dabei nichts übertragen.",
              "The server asks the Marketplace once a day and tells the owners in their inbox. Nothing about your instance or your Flowlets is sent.",
            )}
            checked={updates.daily}
            onChange={(daily) => void setDaily(daily)}
          />
        )}
        {!data && <GroupLoading error={error} onRetry={load} />}
        {data && !flowlets.length && (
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
        const update = updates?.updates[flowlet.id];
        return (
          <SettingGroup
            key={flowlet.id}
            id={`flowlet-${flowlet.id}`}
            title={`${flowlet.name} ${flowlet.version}`}
            description={flowlet.description || undefined}
            actions={
              <>
                {savedIn === flowlet.id && status.state !== "idle" && <SaveState status={status} />}
                <StatusBadge tone={flowlet.blocked ? "off" : flowlet.enabled ? "ok" : "off"}>
                  {flowlet.blocked ? t("Von der Administration gesperrt", "Blocked by the administrators") : flowlet.enabled ? t("Aktiv", "Active") : t("Aus", "Off")}
                </StatusBadge>
                {owner && (
                  <button
                    type="button"
                    className="icon-button ws-danger-icon"
                    title={t("Flowlet entfernen", "Remove Flowlet")}
                    aria-label={`${t("Flowlet entfernen", "Remove Flowlet")}: ${flowlet.name}`}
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
                description={
                  update?.needs
                    ? t(`Die neue Version braucht Flowplan ${update.needs}.`, `The new version needs Flowplan ${update.needs}.`)
                    : update
                      ? t("Du siehst erst eine Vorschau. Die neue Version lädt, sobald du sie aktivierst.", "You see a preview first. The new version loads once you activate it.")
                      : undefined
                }
              >
                <span className="flowlet-source">
                  <span className="ws-value">{flowlet.publisher ? t(`Marketplace, von ${flowlet.publisher}`, `Marketplace, by ${flowlet.publisher}`) : t("Die aktive Version wurde hier hochgeladen", "The active version was uploaded here")}</span>
                  {update && <StatusBadge tone="info">{t("Neue Version verfügbar", "New version available")}</StatusBadge>}
                  {update && !update.needs && manage && marketplace && (
                    <button type="button" className="button compact primary" disabled={!!busy} onClick={() => void fetchUpdate(flowlet)}>
                      <DownloadSimple aria-hidden /> {busy === `update-${flowlet.id}` ? t("Wird geladen …", "Loading …") : t("Neue Version holen", "Get the new version")}
                    </button>
                  )}
                  <MarketplaceLink config={marketplace} path={`/t/${flowlet.marketplace.slug}`} className="button compact">
                    <Storefront aria-hidden /> {t("Im Marketplace ansehen", "View in the marketplace")}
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
                      {[
                        day(v.createdAt),
                        v.author,
                        v.marketplace ? t(`Marketplace, von ${v.marketplace.publisher}`, `Marketplace, by ${v.marketplace.publisher}`) : sources[v.source],
                        counted(t, "files", v.files),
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
                        <button type="button" className="button" onClick={() => void act({ action: "flowlet.activate", pluginId: flowlet.id, hash: v.hash }).then((done) => done && flowletsChanged())}>
                          {t("Aktivieren", "Activate")}
                        </button>
                        <button
                          type="button"
                          className="button danger"
                          onClick={async () => {
                            const ask = t(`Version ${v.version} löschen? Sie lässt sich danach nicht mehr öffnen oder aktivieren.`, `Delete version ${v.version}? It can no longer be opened or activated afterwards.`);
                            if ((await confirmDanger(ask, t("Löschen", "Delete"))) && (await act({ action: "flowlet.version.delete", pluginId: flowlet.id, hash: v.hash }))) showToast({ text: t(`Version ${v.version} gelöscht.`, `Version ${v.version} deleted.`) });
                          }}
                        >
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
