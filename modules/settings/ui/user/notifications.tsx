"use client";
// Settings → Benachrichtigungen. Phones: two tabs (modules/settings/settings-tabs.ts):
// "Was & wo" – the kinds per channel – and "Kanäle" – the sound in the open
// app, chat apps, the weekly digest, push on this device and its test, and
// who sees when you are busy. The settings dialog (wide screens): one
// scrolling page by channel – in the app, push, e-mail, connected chat apps –
// with the kinds as an expandable block "Nach Art anpassen" after them.
// Every switch saves at once; the state shows next to it.
import { useState } from "react";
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
import { useSettingsDialog } from "@/modules/settings-kit/ui/settings-frame";
import { parseSettingsHash } from "@/modules/settings-kit/settings-sections";
import { CaretRight } from "@phosphor-icons/react";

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
  const dialog = useSettingsDialog();
  // An address of a kind's row (#1040: the inbox's "Turn off …") opens the block.
  const [opened] = useState(() => {
    const anchor = globalThis.location === undefined ? null : parseSettingsHash(location.hash)?.anchor;
    return anchor === "kinds" || !!anchor?.startsWith("kind-");
  });
  const kinds = boot.notificationPrefs && (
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
  );
  if (dialog)
    return (
      <>
        <NotificationSoundSettings save={mutate} />
        <PushSettings group />
        <WeeklyDigestSettings prefs={boot.weeklyDigest} ai={boot.ai} mail={!!boot.instance?.mail} save={mutate} />
        {query.isError && <p role="alert">{query.error.message}</p>}
        {chatApps && <MessengerSettings overview={messengers} onChange={setMessengers} />}
        {kinds && (
          <details className="settings-disclosure mb-8" open={opened || undefined}>
            <summary className="flex cursor-pointer list-none items-center gap-1.5 border-b border-b-border pb-2 text-[1.0625rem] font-semibold [&::-webkit-details-marker]:hidden">
              <CaretRight size={14} aria-hidden className="shrink-0 text-muted-foreground [details[open]>summary>&]:rotate-90" />
              {t("Nach Art anpassen", "Customize by type")}
            </summary>
            <div className="pt-4">{kinds}</div>
          </details>
        )}
        <FreeBusySetting />
      </>
    );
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
            {kinds}
          </>
        )
      }
    </SettingsTabs>
  );
}
