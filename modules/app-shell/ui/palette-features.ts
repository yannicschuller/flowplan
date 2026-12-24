import { ToggleLeft } from "@phosphor-icons/react";
import { showToast } from "@/modules/ui/ui/toast";
import { api, reportError } from "@/modules/ui/ui/ui";
import { featureModules, saveFeatureModules } from "@/modules/feature-modules/feature-modules-client";
import { BLOCK_CORE, switchBlock } from "@/modules/feature-modules/feature-block-graph";
import { blockLabel } from "@/modules/feature-modules/feature-block-texts";
import { resolveLevels } from "@/modules/feature-modules/feature-levels";
import type { FeatureModule } from "@/modules/instance/feature-modules";

// The quick search finds the building blocks this person has hidden (a new
// account starts with the everyday ones, CALM_START_HIDDEN in
// modules/instance/feature-modules.ts) and switches them on right there. Blocks an
// administrator or the workspace's owners switched off are not theirs to
// switch on and stay out.
type T = (de: string, en: string) => string;
const words = (t: T): Partial<Record<FeatureModule, string>> => ({
  notebooks: t("heft zeichnen stift skizze", "notebook drawing pencil sketch handwriting"),
  pdf: t("kommentieren markieren unterschreiben", "annotate highlight sign"),
  whiteboards: t("canvas zeichnen", "canvas board drawing"),
  drawio: t("diagramm flussdiagramm", "diagram flowchart"),
  flashcards: t("karteikarten lernen stapel anki", "flashcard study learn deck anki"),
  workflows: t("automation automatisierung regel", "automation automate rule workflow"),
  dashboards: t("kennzahlen übersicht kacheln", "metrics overview tiles dashboard"),
  forms: t("formular umfrage fragebogen", "form survey questionnaire"),
  meetings: t("meeting protokoll aufnahme", "meeting minutes recording"),
  timetracking: t("stoppuhr timer stunden", "timer stopwatch hours"),
  marketplace: t("erweiterungen vorlagen", "extensions templates marketplace"),
  calendar: t("ical caldav termine", "ical caldav events"),
});

export function hiddenFeatureCommands(t: T) {
  const state = featureModules();
  const levels = resolveLevels({ instanceOff: state.off, workspaceOff: state.workspaceOff, hidden: state.hidden });
  const more = words(t);
  return BLOCK_CORE.filter((b) => !b.fixed && levels.person.includes(b.id as FeatureModule) && !levels.instance.includes(b.id as FeatureModule) && !levels.workspace.includes(b.id as FeatureModule)).map((b) => {
    const label = blockLabel(t, b.id);
    return {
      label: t(`„${label}“ einschalten`, `Switch on “${label}”`),
      keywords: `${more[b.id as FeatureModule] ?? ""} ${t("funktion ausgeblendet", "feature hidden")}`,
      icon: ToggleLeft,
      run: () => {
        const { off } = switchBlock(featureModules().hidden, b.id as FeatureModule, true);
        saveFeatureModules((body) => api("/api/command", body), off).then(
          () => showToast({ text: t(`„${label}“ ist eingeschaltet.`, `“${label}” is switched on.`) }),
          reportError,
        );
      },
    };
  });
}
