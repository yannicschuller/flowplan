"use client";
// A screen whose building block is switched off (an old link or bookmark to
// the chat, the meetings, the calendar): what is off and for whom, and the
// way to switch it on for whoever may (lib/feature-levels.ts; the small
// line on a page is components/hidden-feature-hint-body.tsx).
import { PuzzlePiece } from "@phosphor-icons/react";
import { settingsHash } from "@/lib/settings-sections";
import { blockLabel } from "@/lib/feature-block-texts";
import { featureAnchor, switchBlock } from "@/lib/feature-block-graph";
import { resolveLevels } from "@/lib/feature-levels";
import type { FeatureModule } from "@/lib/feature-modules";
import { saveFeatureModules, useFeatureModules } from "@/lib/feature-modules-client";
import { useT } from "./i18n";
import { api, reportError } from "./ui";
import { Button, EmptyState } from "./ui-kit";

export default function FeatureOff({ module, guest, owner, admin }: { module: FeatureModule; guest: boolean; owner: boolean; admin: boolean }) {
  const t = useT();
  const state = useFeatureModules();
  const label = blockLabel(t, module);
  const icon = <PuzzlePiece />;
  if (guest)
    return (
      <EmptyState
        icon={icon}
        title={t(`„${label}“ gibt es nur für Mitglieder`, `“${label}” is for members only`)}
        text={t("Als Gast öffnest du die Seiten, die mit dir geteilt sind.", "As a guest you open the pages shared with you.")}
      />
    );
  const levels = resolveLevels({ instanceOff: state.off, workspaceOff: state.workspaceOff, hidden: state.hidden });
  const byInstance = levels.instance.includes(module);
  const byWorkspace = !byInstance && levels.workspace.includes(module);
  if (byInstance || byWorkspace) {
    const may = byInstance ? admin : owner;
    return (
      <EmptyState
        icon={icon}
        title={t(`„${label}“ ist ausgeschaltet`, `“${label}” is switched off`)}
        text={
          byInstance
            ? may
              ? t("Auf dieser Instanz nutzt das niemand, bis du es einschaltest.", "Nobody on this instance uses it until you switch it on.")
              : t("Auf dieser Instanz gibt es das nicht. Einschalten kann es deine Administration.", "This instance does not offer it. Your administrators can switch it on.")
            : may
              ? t("In diesem Arbeitsbereich nutzt das niemand, bis du es einschaltest.", "Nobody in this workspace uses it until you switch it on.")
              : t("In diesem Arbeitsbereich gibt es das nicht. Einschalten können es seine Eigentümer.", "This workspace does not have it. Its owners can switch it on.")
        }
        action={
          may && (
            <Button variant="primary" onClick={() => (location.hash = settingsHash(byInstance ? { area: "admin", section: "general", anchor: featureAnchor(module) } : { area: "settings", section: "workspacefeatures", anchor: featureAnchor(module) }))}>
              {t("In den Einstellungen einschalten", "Switch on in the settings")}
            </Button>
          )
        }
      />
    );
  }
  const turnOn = () => {
    const { off } = switchBlock(state.hidden, module, true);
    void saveFeatureModules((body) => api("/api/command", body), off).catch(reportError);
  };
  return (
    <EmptyState
      icon={icon}
      title={t(`„${label}“ ist für dich ausgeblendet`, `“${label}” is hidden for you`)}
      // Whoever never chose has the instance's default. A choice of one's own
      // is the whole list and may still hold what the default hid when it
      // was made: who hid this block it does not say, so neither do we.
      text={
        state.own
          ? t("Einschalten gilt nur für dich.", "Turning it on applies to you only.")
          : t("So ist es auf dieser Instanz voreingestellt. Einschalten gilt nur für dich.", "That is this instance's default. Turning it on applies to you only.")
      }
      action={
        <Button variant="primary" onClick={turnOn}>
          {t("Einschalten", "Turn on")}
        </Button>
      }
    />
  );
}
