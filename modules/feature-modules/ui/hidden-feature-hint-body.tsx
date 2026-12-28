"use client";
// The hint where a link or route leads to a building block that is hidden
// (#836, modules/feature-modules/feature-levels.ts): a page of a hidden kind, the share
// dialog's public links. Hidden by the person: "„Whiteboards“ ist für dich
// ausgeblendet – Einschalten" (turns the block back on, with what it
// needs). Switched off by the workspace's owners: the reason, no switch –
// what exists stays editable. Switched off for the instance the callers
// show their own read-only notice, so nothing here. Loaded only when the
// block is off for this person (modules/feature-modules/ui/hidden-feature-hint.tsx).
import { Eye, Lock } from "@phosphor-icons/react";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { blockLabel } from "@/modules/feature-modules/feature-block-texts";
import { switchBlock } from "@/modules/feature-modules/feature-block-graph";
import { resolveLevels } from "@/modules/feature-modules/feature-levels";
import type { FeatureModule } from "@/modules/instance/feature-modules";
import { saveFeatureModules, useFeatureModules } from "@/modules/feature-modules/feature-modules-client";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";

export default function HiddenFeatureHintBody({ module, className = "", owner = false }: { module: FeatureModule | undefined; className?: string; owner?: boolean }) {
  const t = useT();
  const state = useFeatureModules();
  if (!module) return null;
  const levels = resolveLevels({ instanceOff: state.off, workspaceOff: state.workspaceOff, hidden: state.hidden });
  if (levels.instance.includes(module)) return null;
  const label = blockLabel(t, module);
  if (levels.workspace.includes(module))
    return (
      <div className={`hidden-feature-hint ${className}`.trim()} role="note" data-block={module}>
        <Lock size={14} aria-hidden />
        <span>{t(`„${label}“ ist in diesem Arbeitsbereich ausgeschaltet.`, `“${label}” is switched off in this workspace.`)}</span>
        {owner && (
          <a className="text-button" href={settingsHash({ area: "settings", section: "workspacefeatures" })}>
            {t("Funktionen öffnen", "Open features")}
          </a>
        )}
      </div>
    );
  if (!levels.person.includes(module)) return null;
  const turnOn = async () => {
    const { off } = switchBlock(state.hidden, module, true);
    try {
      await saveFeatureModules((body) => api("/api/command", body), off);
    } catch {
      return;
    }
  };
  return (
    <div className={`hidden-feature-hint ${className}`.trim()} role="note" data-block={module}>
      <Eye size={14} aria-hidden />
      <span>{t(`„${label}“ ist für dich ausgeblendet.`, `“${label}” is hidden for you.`)}</span>
      <button type="button" className="text-button" onClick={turnOn}>
        {t("Einschalten", "Turn on")}
      </button>
    </div>
  );
}
