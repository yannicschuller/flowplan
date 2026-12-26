"use client";
// The hint where a link or route leads to a building block that is hidden
// (#836, lib/feature-levels.ts): a page of a hidden kind, the share
// dialog's public links. Hidden by the person: "„Whiteboards“ ist für dich
// ausgeblendet – Einschalten" (turns the block back on, with what it
// needs). Switched off by the workspace's owners: the reason, no switch –
// what exists stays editable. Switched off for the instance the callers
// show their own read-only notice, so nothing here. Loaded only when the
// block is off for this person (components/hidden-feature-hint.tsx).
import { Eye, Lock } from "@phosphor-icons/react";
import { settingsHash } from "@/lib/settings-sections";
import { blockLabel } from "@/lib/feature-block-texts";
import { switchBlock } from "@/lib/feature-block-graph";
import { resolveLevels } from "@/lib/feature-levels";
import type { FeatureModule } from "@/lib/feature-modules";
import { saveFeatureModules, useFeatureModules } from "@/lib/feature-modules-client";
import { useT } from "./i18n";
import { api } from "./ui";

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
  const turnOn = () => {
    const { off } = switchBlock(state.hidden, module, true);
    void saveFeatureModules((body) => api("/api/command", body), off).catch(() => undefined);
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
