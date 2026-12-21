"use client";
// Settings → Funktionen (#378, #836, modules/instance/feature-modules.ts,
// modules/feature-modules/feature-blocks.ts): the building blocks as cards
// (modules/feature-modules/ui/feature-cards.tsx); off takes a block's ways in out of the
// interface for this person, never what exists. Blocks the administration
// switched off for the instance, or the owners for this workspace, show
// greyed with the reason. "Assistent öffnen" asks the feature assistant's
// questions again (#838, modules/feature-modules/ui/feature-assistant.tsx). The same cards
// set the workspace's switches
// (modules/settings/ui/user/workspace-features.tsx) and the instance's
// (modules/settings/ui/admin/modules-default.tsx).
import { useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import type { FeatureModule } from "@/modules/instance/feature-modules";
import { resolveLevels } from "@/modules/feature-modules/feature-levels";
import { saveFeatureModules, useFeatureModules } from "@/modules/feature-modules/feature-modules-client";
import { useT } from "@/modules/i18n/ui/i18n";
import { FeatureCards, useFeatureCounts } from "@/modules/feature-modules/ui/feature-cards";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState } from "@/modules/ui/ui/form-primitives";
import { useSettingsSave, useUserSettings } from "../user-context";
import { Sparkle } from "@phosphor-icons/react";
import { aiUsable } from "@/modules/ai/client";
import { moduleShownIn } from "@/modules/instance/feature-modules";

// The feature assistant (#838) loads when it is opened.
const FeatureAssistantDialog = dynamic(() => import("@/modules/feature-modules/ui/feature-assistant").then((m) => m.FeatureAssistantDialog), { ssr: false });

export function FeatureModulesSettings() {
  const t = useT();
  const { boot, mutate } = useUserSettings();
  const state = useFeatureModules();
  // The feature assistant (#838): the questions and the proposal again.
  const [assistant, setAssistant] = useState(false);
  const [status, run] = useSettingsSave();
  const counts = useFeatureCounts(mutate, { scope: "me" });
  const save = (hidden: FeatureModule[] | null) => run(() => saveFeatureModules(mutate, hidden));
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
      {/* The AI switched off (#1374): no assistant either. */}
      {moduleShownIn(state.effective, "ai") && (
      <SettingRow
        anchor="feature-assistant"
        label={t("Funktionsassistent", "Feature assistant")}
        description={t(
          "Ein paar Fragen dazu, wofür du K-Note nutzt – dann ein Vorschlag mit Grund für jede Funktion. Geändert wird erst, wenn du übernimmst.",
          "A few questions about what you use K-Note for – then a proposal with a reason for every feature. Nothing changes until you apply it.",
        )}
      >
        <button type="button" className="button compact" onClick={() => setAssistant(true)}>
          <Sparkle size={14} aria-hidden /> {t("Assistent öffnen", "Open assistant")}
        </button>
      </SettingRow>
      )}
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
