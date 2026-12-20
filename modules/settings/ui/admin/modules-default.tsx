"use client";
// "Funktionen für neue Konten" in Administration → Instanz (#378,
// modules/instance/feature-modules.ts): the features hidden for every account without a
// choice of its own (instance setting modulesDefault), with the cards of
// the personal setting (#836, modules/feature-modules/ui/feature-cards.tsx), and "Allen
// bestehenden Konten zuweisen", which puts every account on this default
// (their own choices go). Above it "Funktionen dieser Instanz" (#386,
// modules/feature-modules/instance-modules.ts): switched off there, a feature is off on the
// server for everyone – the same cards at the instance's level. Its
// "Assistent öffnen" asks the feature assistant's questions for the
// instance (#838, modules/feature-modules/ui/feature-assistant.tsx).
import { z } from "zod";
import { adminRequestError } from "../admin-directory";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useRef, useState } from "react";
import { hiddenModulesOf, type FeatureModule } from "@/modules/instance/feature-modules";
import { resolveLevels } from "@/modules/feature-modules/feature-levels";
import { setFeatureModulesOff, setFeatureModulesStandard, useFeatureModules } from "@/modules/feature-modules/feature-modules-client";
import { Sparkle } from "@phosphor-icons/react";
import { aiUsable } from "@/modules/ai/client";
import { useUserSettings } from "../user-context";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState } from "@/modules/ui/ui/form-primitives";
import { useAdmin } from "../admin-context";
import { FeatureCards, blockLabel, useFeatureCounts } from "@/modules/feature-modules/ui/feature-cards";
import { useAdminAction, useAdminSave, useInstanceSettings } from "./parts";

// The feature assistant (#838) loads when it is opened.
const FeatureAssistantDialog = dynamic(() => import("@/modules/feature-modules/ui/feature-assistant").then((m) => m.FeatureAssistantDialog), { ssr: false });

// A list of features as an instance setting: saved one after the other, a
// failed save goes back; `after` once saved.
function useModulesSetting(field: "modulesDefault" | "modulesOff", after: (next: FeatureModule[]) => void) {
  const { settings, save } = useInstanceSettings();
  const [local, setLocal] = useState<FeatureModule[] | null>(null);
  const [status, run] = useAdminSave();
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const confirmed = useRef<FeatureModule[] | null>(null);
  const list = local ?? hiddenModulesOf(settings?.[field]);
  const change = (next: FeatureModule[]) => {
    setLocal(next);
    const previousSave = queue.current;
    const persist = async () => {
      await previousSave;
      return run(async () => {
        try {
          await save({ [field]: next });
        } catch (error) {
          const previous = confirmed.current;
          setLocal((current) => current === next ? previous : current);
          throw error;
        }
        confirmed.current = next;
        after(next);
      });
    };
    queue.current = persist();
    return queue.current;
  };
  return { settings, list, change, status };
}

// What switching a block off for the instance means – the first sentence of
// the question before it (FeatureCards adds what exists and what goes along).
function offForEveryone(t: (de: string, en: string) => string, module: FeatureModule) {
  // Comments (#794) go out of sight as well, they are not read-only.
  if (module === "comments")
    return t(
      "Kommentare für die ganze Instanz ausschalten? Niemand sieht oder schreibt dann Kommentare, und Links „Lesen und kommentieren“ erlauben nur noch das Lesen. Die Kommentare bleiben gespeichert und erscheinen wieder, wenn du sie einschaltest.",
      "Switch comments off for the whole instance? Nobody sees or writes comments then, and “Read and comment” links only allow reading. The comments stay stored and come back when you switch them on.",
    );
  const label = blockLabel(t, module);
  return t(
    `„${label}“ für die ganze Instanz ausschalten? Niemand kann es dann nutzen oder Neues erstellen, Hintergrundarbeit dafür pausiert und öffentliche Links dazu sind nicht erreichbar. Vorhandenes bleibt unverändert erhalten und lässt sich nur lesen, exportieren und löschen.`,
    `Switch “${label}” off for the whole instance? Nobody can use it or create anything new, background work for it pauses and public links to it are not available. What exists is kept unchanged and can only be read, exported and deleted.`,
  );
}

// "Funktionen dieser Instanz" (#386): off is off for everyone, on the
// server as well – what exists is kept and comes back when switched on.
// Switching off always asks first.
export function InstanceModulesOff({ onAssistantApplied }: { onAssistantApplied?: () => void } = {}) {
  const t = useT();
  const { mutate, load, onError } = useAdmin();
  const { boot } = useUserSettings();
  const own = useFeatureModules();
  // The feature assistant for the instance (#838).
  const [assistant, setAssistant] = useState(false);
  // The administrator's own interface follows at once.
  const { settings, list: off, change, status } = useModulesSetting("modulesOff", setFeatureModulesOff);
  const counts = useFeatureCounts(mutate, { scope: "instance" });
  return (
    <SettingGroup
      id="modules-off"
      title={t("Funktionen dieser Instanz", "Features of this instance")}
      description={t(
        "Ausgeschaltet ist eine Funktion für alle aus – nicht nur ausgeblendet: Der Server lehnt sie ab, ihre Hintergrundarbeit pausiert, öffentliche Links und Formulare dazu sind geschlossen. Vorhandene Seiten bleiben erhalten, öffnen sich nur zum Lesen und lassen sich weiter exportieren, sichern und löschen. Eingeschaltet ist alles wieder wie vorher.",
        "Switched off, a feature is off for everyone – not only hidden: the server refuses it, its background work pauses, public links and forms of it are closed. Existing pages are kept, open read-only and can still be exported, backed up and deleted. Switched on again, everything is as before.",
      )}
    >
      <SettingRow
        anchor="instance-feature-assistant"
        label={t("Funktionsassistent", "Feature assistant")}
        description={t(
          "Fragen dazu, wofür diese Instanz da ist und wer sie nutzt – dann ein Vorschlag: für alle abschalten oder nur für neue Konten ausblenden, dazu passende Schutz-Einstellungen. Geändert wird erst, wenn du übernimmst.",
          "Questions about what this instance is for and who uses it – then a proposal: switch off for everyone or hide for new accounts only, with matching protective settings. Nothing changes until you apply it.",
        )}
      >
        <button type="button" className="button compact" disabled={status.state === "saving"} onClick={() => setAssistant(true)}>
          <Sparkle size={14} aria-hidden /> {t("Assistent öffnen", "Open assistant")}
        </button>
      </SettingRow>
      {assistant && (
        <FeatureAssistantDialog
          mode="instance"
          mutate={mutate}
          workspaceId={boot.workspace.id}
          ai={aiUsable(boot.ai, "assistant") && !own.effective.includes("ai")}
          onClose={() => setAssistant(false)}
          onApplied={() => {
            load().catch((error) => onError(adminRequestError(error, t)));
            onAssistantApplied?.();
          }}
        />
      )}
      <SettingRow label={t("Auf dieser Instanz eingeschaltet", "On for this instance")}>
        <SaveState status={status} />
      </SettingRow>
      <FeatureCards level="instance" off={off} resolved={resolveLevels({ instanceOff: off })} onChange={change} counts={counts} disabled={!settings} confirmIntro={(m) => offForEveryone(t, m)} />
      <ChatDefault />
    </SettingGroup>
  );
}

const bulkChange = z.object({ changed: z.number() });
const appliedModules = bulkChange.extend({ standard: z.unknown() });

// Chat (#951) is off in a workspace until its owners switch it on: here
// for new workspaces from the start, or now in all of them.
function ChatDefault() {
  const t = useT();
  const { mutate, onError } = useAdmin();
  const { settings, save } = useInstanceSettings();
  const [status, run] = useAdminSave();
  const [done, setDone] = useState<number | null>(null);
  const [busy, runBulk] = useAdminAction(onError);
  const allOn = () =>
    runBulk(async () => {
      if (!(await confirmDanger(t("Chat in allen Arbeitsbereichen einschalten? Die Eigentümer können ihn danach wieder ausschalten.", "Switch chat on in all workspaces? Owners can switch it off again afterwards."), t("Einschalten", "Switch on")))) return;
      setDone(bulkChange.parse(await mutate({ action: "admin.chatOnAll" })).changed);
    });
  return (
    <>
      <SettingRow
        label={t("Chat in neuen Arbeitsbereichen", "Chat in new workspaces")}
        description={t("Neue Arbeitsbereiche haben den Chat gleich eingeschaltet. Sonst schalten ihn die Eigentümer selbst ein.", "New workspaces have chat switched on from the start. Otherwise their owners switch it on themselves.")}
      >
        <SaveState status={status} />
        <input
          type="checkbox"
          aria-label={t("Chat in neuen Arbeitsbereichen", "Chat in new workspaces")}
          checked={!!settings?.chatDefault}
          disabled={!settings || status.state === "saving"}
          onChange={(e) => run(() => save({ chatDefault: e.target.checked }))}
        />
      </SettingRow>
      <SettingRow
        label={t("Chat überall einschalten", "Switch chat on everywhere")}
        description={done === null ? t("In allen bestehenden Arbeitsbereichen.", "In all existing workspaces.") : t(`Eingeschaltet in ${done} Arbeitsbereichen.`, `Switched on in ${done} workspaces.`)}
      >
        <button type="button" className="button compact" disabled={busy} onClick={allOn}>
          {t("Jetzt einschalten", "Switch on now")}
        </button>
      </SettingRow>
    </>
  );
}

export function InstanceModules() {
  const t = useT();
  const { mutate, onError } = useAdmin();
  const [applied, setApplied] = useState<number | null>(null);
  const [busy, runBulk] = useAdminAction(onError);
  // An administrator without a choice of their own sees it at once.
  const { settings, list: hidden, change: save, status } = useModulesSetting("modulesDefault", (next) => setFeatureModulesStandard(next));
  const change = (next: FeatureModule[]) => {
    setApplied(null);
    return save(next);
  };
  const applyAll = () =>
    runBulk(async () => {
      if (
        !(await confirmDanger(
          t(
            "Allen bestehenden Konten diese Auswahl zuweisen? Eigene Auswahlen gehen verloren; alle folgen ab jetzt dem Standard der Instanz. Jede Person kann danach wieder selbst wählen.",
            "Apply this choice to all existing accounts? Their own choices are lost; everyone follows the instance default from now on. Everyone can choose for themselves again afterwards.",
          ),
          t("Zuweisen", "Apply"),
        ))
      )
        return;
      const result = appliedModules.parse(await mutate({ action: "admin.modulesApplyAll" }));
      setApplied(result.changed);
      // The administrator's own choice went as well.
      setFeatureModulesStandard(hiddenModulesOf(result.standard), true);
    });
  return (
    <SettingGroup
      id="modules-default"
      title={t("Funktionen für neue Konten", "Features for new accounts")}
      description={t(
        "Welche Funktionen neue Konten sehen. Ausgeblendet heißt nur: kein Eintrag in „Neue Seite“, im „/“-Menü, in der Seitenleiste und der Schnellsuche – vorhandene Seiten bleiben für alle sichtbar und nutzbar, an den Rechten ändert sich nichts. Jede Person kann es unter Einstellungen → Funktionen selbst ändern. Konten von vor dieser Einstellung sehen weiter alles.",
        "Which features new accounts see. Hidden only means: no entry in “New page”, the “/” menu, the sidebar and the quick search – existing pages stay visible and usable for everyone, permissions do not change. Everyone can change it under Settings → Features. Accounts from before this setting keep seeing everything.",
      )}
    >
      <FeatureCards level="person" off={hidden} resolved={resolveLevels({ instanceOff: hiddenModulesOf(settings?.modulesOff), hidden })} onChange={change} disabled={!settings || busy} />
      <SettingRow
        label={t("Allen bestehenden Konten zuweisen", "Apply to all existing accounts")}
        description={
          applied === null
            ? t("Setzt alle Konten auf diesen Standard zurück, auch spätere Änderungen gelten dann für sie.", "Puts every account on this default; later changes then apply to them as well.")
            : t(`Zugewiesen – ${applied} Konten hatten eine eigene Auswahl.`, `Applied – ${applied} accounts had a choice of their own.`)
        }
      >
        <SaveState status={status} />
        <button type="button" className="button compact" disabled={busy || !settings || status.state === "saving"} onClick={applyAll}>
          {t("Allen zuweisen", "Apply to all")}
        </button>
      </SettingRow>
    </SettingGroup>
  );
}
