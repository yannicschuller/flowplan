"use client";
// Settings → Funktionen (#378, #836, lib/feature-modules.ts,
// lib/feature-blocks.ts): the building blocks as cards
// (components/feature-cards.tsx); off takes a block's ways in out of the
// interface for this person, never what exists. Blocks the administration
// switched off for the instance, or the owners for this workspace, show
// greyed with the reason. "Assistent öffnen" asks the feature assistant's
// questions again (#838, components/feature-assistant.tsx). The same cards
// set the workspace's switches
// (components/settings/user/workspace-features.tsx) and the instance's
// (components/settings/admin/modules-default.tsx).
import { useState } from "react";
import { FEATURE_MODULES, type FeatureModule } from "@/lib/feature-modules";
import { featureBlock } from "@/lib/feature-blocks";
import { resolveLevels } from "@/lib/feature-levels";
import { saveFeatureModules, useFeatureModules } from "@/lib/feature-modules-client";
import { useT } from "../../i18n";
import { FeatureCards, blockText, useFeatureCounts } from "../../feature-cards";
import { SaveState, SettingGroup, SettingRow, useSaveState } from "../../settings-ui";
import { useUserSettings } from "../user-context";
import { Sparkle } from "@phosphor-icons/react";
import { aiUsable } from "@/lib/ai/client";
import { FeatureAssistantDialog } from "../../feature-assistant";

type T = (de: string, en: string) => string;
// Name and sentence of every switchable block (lists elsewhere: the start
// page of the instance, a person's line in Administration → Benutzer).
export function moduleTexts(t: T): Record<FeatureModule, { label: string; description: string }> {
  return Object.fromEntries(
    FEATURE_MODULES.map((m) => {
      const block = featureBlock(m);
      return [m, { label: blockText(t, block.label), description: blockText(t, block.description) }];
    }),
  ) as Record<FeatureModule, { label: string; description: string }>;
}

// Moved to components/feature-cards.tsx (#838); kept here for the imports.
export { useFeatureCounts };

export function FeatureModulesSettings() {
  const t = useT();
  const { boot, mutate } = useUserSettings();
  const state = useFeatureModules();
  // The feature assistant (#838): the questions and the proposal again.
  const [assistant, setAssistant] = useState(false);
  const [status, run] = useSaveState();
  const counts = useFeatureCounts(mutate, { scope: "me" });
  const save = (hidden: FeatureModule[] | null) => void run(() => saveFeatureModules(mutate, hidden));
  const resolved = resolveLevels({ instanceOff: state.off, workspaceOff: state.workspaceOff, hidden: state.hidden });
  return (
    <SettingGroup
      id="modules"
      title={t("Funktionen", "Features")}
      description={t(
        "Was du nicht brauchst, blendest du hier aus – aus „Neue Seite“, dem „/“-Menü, der Seitenleiste, der Schnellsuche, den Widgets und den Ansichten. Vorhandenes bleibt: Seiten dieser Art, auch von anderen, siehst und öffnest du weiter über Links, die Seitenleiste und die Suche. Gilt auf allen Geräten.",
        "Hide what you don’t need – from “New page”, the “/” menu, the sidebar, the quick search, the widgets and the views. What exists stays: pages of that kind, also other people’s, still show and open from links, the sidebar and the search. Applies on all devices.",
      )}
    >
      <SettingRow
        anchor="feature-assistant"
        label={t("Funktionsassistent", "Feature assistant")}
        description={t(
          "Ein paar Fragen dazu, wofür du Flowplan nutzt – dann ein Vorschlag mit Grund für jede Funktion. Geändert wird erst, wenn du übernimmst.",
          "A few questions about what you use Flowplan for – then a proposal with a reason for every feature. Nothing changes until you apply it.",
        )}
      >
        <button type="button" className="button compact" onClick={() => setAssistant(true)}>
          <Sparkle size={14} aria-hidden /> {t("Assistent öffnen", "Open assistant")}
        </button>
      </SettingRow>
      {assistant && (
        <FeatureAssistantDialog
          mode="person"
          mutate={mutate}
          workspaceId={boot.workspace.id}
          ai={aiUsable(boot.ai, "assistant") && !boot.user.demo && !state.effective.includes("ai")}
          onClose={() => setAssistant(false)}
        />
      )}
      <SettingRow
        label={state.own ? t("Deine Auswahl", "Your choice") : t("Standard der Instanz", "Instance default")}
        description={
          state.own
            ? t("Du hast selbst gewählt. „Standard“ übernimmt wieder, was die Administration für neue Konten vorgibt.", "You chose yourself. “Default” goes back to what the administration sets for new accounts.")
            : t("Die Administration gibt diese Auswahl für neue Konten vor. Sobald du etwas umschaltest, gilt deine eigene.", "The administration sets this choice for new accounts. Once you switch something, your own applies.")
        }
      >
        <SaveState status={status} />
        {state.own && (
          <button type="button" className="button compact" onClick={() => save(null)}>
            {t("Standard", "Default")}
          </button>
        )}
      </SettingRow>
      <FeatureCards level="person" off={state.hidden} resolved={resolved} onChange={save} counts={counts} workspaceBy={state.workspaceOffBy} />
    </SettingGroup>
  );
}

export default function FeaturesSection() {
  return <FeatureModulesSettings />;
}
