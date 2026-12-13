"use client";
// "In der Terminsuche zeigen" (#953, Settings → Benachrichtigungen, while
// meetings are on): whether others who plan a meeting see when this person
// is busy – only busy blocks, never titles (modules/scheduling/freebusy.ts).
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { api, reportError } from "@/modules/ui/ui/ui";

export function FreeBusySetting() {
  const t = useT();
  const shown = moduleShownIn(useHiddenModules(), "scheduling");
  const [off, setOff] = useState<boolean | null>(null);
  const load = useCallback(async (signal: AbortSignal) => {
    if (!shown) return;
    const settings = await api<{ freebusyOff: boolean }>("/api/scheduling/settings", undefined, {}, signal);
    if (!signal.aborted) setOff(settings.freebusyOff);
  }, [shown]);
  useAbortableTask(load, {
    onError: () => {
      console.error("The free/busy setting could not be loaded");
      setOff(null);
    },
  });
  if (!shown || off === null) return null;
  return (
    <SettingGroup id="freebusy" title={t("Meetings", "Meetings")}>
      <SwitchRow
        label={t("In der Terminsuche zeigen, wann ich beschäftigt bin", "Show when I'm busy in finding a time")}
        description={t(
          "Wer ein Meeting plant, sieht nur belegte Zeiten aus deinen Meetings und Kalendern – nie Titel oder Inhalte. Ausgeschaltet sieht niemand etwas davon.",
          "Whoever plans a meeting sees only busy times from your meetings and calendars – never titles or contents. Switched off, nobody sees any of it.",
        )}
        checked={!off}
        onChange={async (on) => {
          setOff(!on);
          try {
            await api("/api/command", { action: "scheduling.freebusy", off: !on });
          } catch (e) {
            setOff(on);
            reportError(e);
          }
        }}
      />
    </SettingGroup>
  );
}
