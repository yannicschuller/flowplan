"use client";
// The weekly digest e-mail (modules/notifications/weekly-digest.ts): on or off, and – only
// while AI summaries are usable for this person – with a short AI summary.
// The browser's time zone is saved with it (Monday 07:00 local time).
import { useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { aiUsable } from "@/modules/shared/ai-usable";
import { formatClockTime } from "@/modules/ui/clock";
import type { AiStatus } from "@/modules/shared/features";
import type { WeeklyDigestPrefs } from "@/modules/notifications/weekly-digest";
import { SettingGroup, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, StatusBadge } from "@/modules/ui/ui/form-primitives";

import { useNotificationSaves } from "./notification-settings";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";

export function WeeklyDigestSettings({
  prefs,
  ai,
  mail,
  save,
}: {
  prefs: WeeklyDigestPrefs | undefined;
  ai: AiStatus | null | undefined;
  // The instance can send e-mail.
  mail: boolean;
  save: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
}) {
  const t = useT();
  const { status, enqueue, saving } = useNotificationSaves();
  const [draft, setDraft] = useState<WeeklyDigestPrefs>(prefs || { enabled: false, aiSummary: false, timeZone: "UTC" });
  const local = saving || !prefs ? draft : prefs;
  const aiOk = aiUsable(ai, "summarize");
  const change = (next: Partial<WeeklyDigestPrefs>) => {
    const value = { ...local, ...next };
    setDraft(value);
    let timeZone = value.timeZone;
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || timeZone;
    } catch {
      timeZone = value.timeZone;
    }
    enqueue("weekly", () => save({ action: "notification.weekly", enabled: value.enabled, aiSummary: value.aiSummary, timeZone }));
  };
  return (
    <SettingGroup
      id="weekly-digest"
      title={t("Wöchentliche Zusammenfassung", "Weekly digest")}
      description={t(
        `Jeden Montag um ${formatClockTime("07:00")} (deine Zeitzone) eine E-Mail: was sich in Seiten geändert hat, denen du folgst, und deine offenen und überfälligen Aufgaben.`,
        `Every Monday at ${formatClockTime("07:00")} (your time zone) an e-mail: what changed in pages you follow, and your open and overdue tasks.`,
      )}
      actions={
        <>
          <SaveState status={status} />
          {!mail && <StatusBadge tone="warn">{t("Kein E-Mail-Versand", "No e-mail sending")}</StatusBadge>}
        </>
      }
    >
      <SwitchRow
        label={t("Wöchentliche Zusammenfassung per E-Mail", "Weekly digest by e-mail")}
        description={!mail ? t("Diese Instanz versendet zurzeit keine E-Mails.", "This instance does not send e-mail at the moment.") : undefined}
        checked={local.enabled}
        onChange={(enabled) => change({ enabled })}
      />
      {aiOk && (
        <SwitchRow
          label={t("Mit kurzer KI-Zusammenfassung der Änderungen", "With a short AI summary of the changes")}
          description={t("Die Inhalte gehen an deinen KI-Anbieter – nur, was die KI lesen darf.", "The content goes to your AI provider – only what the AI may read.")}
          checked={local.aiSummary}
          disabled={!local.enabled}
          onChange={(aiSummary) => change({ aiSummary })}
        />
      )}
    </SettingGroup>
  );
}
