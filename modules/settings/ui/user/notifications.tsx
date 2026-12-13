"use client";
// Settings → Benachrichtigungen in two tabs (modules/settings/settings-tabs.ts): "Was &
// wo" – the kinds per channel – and "Kanäle" – the sound in the open app,
// chat apps, the weekly digest, push on this device and its test, and who
// sees when you are busy. Every switch saves at once; the state shows next
// to it.
import { useSettingsResource } from "../panel-resource";
import type { MessengerOverview } from "@/modules/notifications/messenger-services";
import { NotificationSettings } from "@/modules/notifications/ui/notification-settings";
import { MessengerSettings } from "@/modules/notifications/ui/messenger-settings";
import { WeeklyDigestSettings } from "@/modules/notifications/ui/weekly-digest-settings";
import { NotificationSoundSettings } from "@/modules/notifications/ui/notification-sound-settings";
import PushSettings from "@/modules/notifications/ui/push-settings";
import { settingsError, useUserSettings } from "../user-context";
import { NotificationPreview } from "../previews";
import { FreeBusySetting } from "@/modules/scheduling/ui/freebusy-setting";
import { SECTION_TABS } from "@/modules/settings/settings-tabs";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingsTabs } from "../settings-tabs";

export default function NotificationsSection() {
  const t = useT();
  const { boot, mutate, onRefresh, onError } = useUserSettings();
  const write: (body: Parameters<typeof mutate>[0], options: { refresh: false }) => ReturnType<typeof mutate> = mutate;
  const reload = async () => {
    try {
      await onRefresh();
    } catch (cause) {
      onError(settingsError(cause));
    }
  };
  // Chat apps (modules/notifications/messengers.ts): what the instance allows and what is
  // connected. Not in the demo and not with API tokens – then none.
  const { query, replace: setMessengers } = useSettingsResource<MessengerOverview>("/api/messengers", { enabled: !boot.user.demo });
  const messengers = !boot.user.demo && !query.isError ? query.data : undefined;
  const chatApps = !!messengers && messengers.services.length > 0;
  return (
    <SettingsTabs
      def={SECTION_TABS.notifications}
      label={t("Bereiche der Benachrichtigungen", "Parts of the notifications")}
      names={{ what: t("Was & wo", "What & where"), channels: t("Kanäle", "Channels") }}
    >
      {(tab) =>
        tab === "channels" ? (
          <>
            <NotificationSoundSettings save={mutate} />
            {query.isError && <p role="alert">{query.error.message}</p>}
            {chatApps && <MessengerSettings overview={messengers} onChange={setMessengers} />}
            <WeeklyDigestSettings prefs={boot.weeklyDigest} ai={boot.ai} mail={!!boot.instance?.mail} save={mutate} />
            <PushSettings group />
            <FreeBusySetting />
          </>
        ) : (
          <>
            <NotificationPreview />
            {boot.notificationPrefs && (
              <NotificationSettings
                prefs={boot.notificationPrefs}
                refresh={{ snapshot: boot.notificationPrefs, reload }}
                messenger={chatApps}
                admin={!!boot.user.isAdmin}
                threshold={boot.incidentThreshold}
                // Only what changed (#945): the server keeps the rest as stored.
                onThreshold={(threshold) => write({ action: "notification.prefs", kind: "incident", threshold }, { refresh: false })}
                onReset={() => write({ action: "notification.reset" }, { refresh: false })}
                onChange={(kind, change) => write({ action: "notification.prefs", kind, ...change }, { refresh: false })}
              />
            )}
          </>
        )
      }
    </SettingsTabs>
  );
}
