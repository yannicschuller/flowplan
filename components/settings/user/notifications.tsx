"use client";
// Settings → Benachrichtigungen in two tabs (lib/settings-tabs.ts): "Was &
// wo" – the kinds per channel – and "Kanäle" – the sound in the open app,
// chat apps, the weekly digest, push on this device and its test, and who
// sees when you are busy. Every switch saves at once; the state shows next
// to it.
import { useEffect, useRef, useState } from "react";
import type { MessengerOverview } from "@/lib/messenger-services";
import { NotificationSettings } from "../../notification-settings";
import { MessengerSettings } from "../../messenger-settings";
import { WeeklyDigestSettings } from "../../weekly-digest-settings";
import { NotificationSoundSettings } from "../../notification-sound-settings";
import PushSettings from "../../push-settings";
import { api } from "../../ui";
import { useUserSettings } from "../user-context";
import { NotificationPreview } from "../previews";
import { FreeBusySetting } from "../../scheduling/freebusy-setting";
import { SECTION_TABS } from "@/lib/settings-tabs";
import { useT } from "../../i18n";
import { SettingsTabs } from "../settings-tabs";

export default function NotificationsSection() {
  const t = useT();
  const { boot, mutate, onError } = useUserSettings();
  // Chat apps (lib/messengers.ts): what the instance allows and what is
  // connected. Not in the demo and not with API tokens – then none.
  const [messengers, setMessengers] = useState<MessengerOverview | null>(null);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  useEffect(() => {
    if (boot.user.demo) return;
    api<MessengerOverview>("/api/messengers")
      .then(setMessengers)
      .catch((e) => errorRef.current((e as Error).message));
  }, [boot.user.demo]);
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
                mail={!!boot.instance?.mail}
                messenger={chatApps}
                admin={!!boot.user.isAdmin}
                threshold={boot.incidentThreshold}
                // Only what changed (#945): the server keeps the rest as stored.
                onThreshold={(threshold) => mutate({ action: "notification.prefs", kind: "incident", threshold })}
                onReset={() => mutate({ action: "notification.reset" })}
                onChange={(kind, change) => mutate({ action: "notification.prefs", kind, ...change })}
              />
            )}
          </>
        )
      }
    </SettingsTabs>
  );
}
