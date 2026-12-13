"use client";
// Settings → Benachrichtigungen → "Ton bei neuen Benachrichtigungen" (#401,
// modules/shared/notification-sound.ts): off or one of three short sounds, played in
// the open app when a new notification arrives; "Anhören" plays the chosen
// one (the click itself allows the browser to make sound). Below it
// "Ton beim Abhaken von Aufgaben" (#960, modules/notifications/task-done-sound.ts): on or off.
import { useRef } from "react";
import { useQuerySession } from "@/modules/ui/ui/query-boundary";
import { SpeakerHigh } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { NOTIFICATION_SOUNDS, type NotificationSound } from "@/modules/shared/notification-sound";
import { notificationSound, playNotificationSound, setNotificationSoundLocal, useNotificationSound } from "@/modules/notifications/notification-sound-client";
import { playTaskDoneSound, setTaskDoneSoundLocal, taskDoneSound, useTaskDoneSound } from "@/modules/notifications/task-done-sound-client";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, Switch, useSaveState } from "@/modules/ui/ui/form-primitives";

type SoundChange =
  | { action: "profile.notificationSound"; notificationSound: NotificationSound }
  | { action: "profile.taskDoneSound"; taskDoneSound: boolean };

export function NotificationSoundSettings<T>({ save }: { save: (body: SoundChange) => Promise<T> }) {
  const session = useQuerySession();
  const changing = useRef(false);
  const changingDone = useRef(false);
  const t = useT();
  const sound = useNotificationSound();
  const [status, run] = useSaveState();
  const doneSound = useTaskDoneSound();
  const [doneStatus, runDone] = useSaveState();
  const chooseDone = async (on: boolean) => {
    if (changingDone.current || session?.signal.aborted) return;
    changingDone.current = true;
    const before = taskDoneSound();
    setTaskDoneSoundLocal(on);
    // Switching it on lets you hear it.
    if (on) playTaskDoneSound();
    await runDone(async () => {
      try {
        await save({ action: "profile.taskDoneSound", taskDoneSound: on });
      } catch {
        if (!session?.signal.aborted && taskDoneSound() === on) setTaskDoneSoundLocal(before);
        throw new Error(t("Nicht gespeichert", "Not saved"));
      } finally {
        changingDone.current = false;
      }
    });
  };
  const names = {
    off: t("Aus", "Off"),
    soft: t("Sanft", "Soft"),
    clear: t("Klar", "Clear||sound"),
    bell: t("Glocke", "Bell"),
  } satisfies Record<NotificationSound, string>;
  const choose = async (value: NotificationSound) => {
    if (changing.current || session?.signal.aborted) return;
    changing.current = true;
    const before = notificationSound();
    setNotificationSoundLocal(value);
    // Choosing a sound lets you hear it.
    if (value !== "off") playNotificationSound(value, true);
    await run(async () => {
      try {
        await save({ action: "profile.notificationSound", notificationSound: value });
      } catch {
        if (!session?.signal.aborted && notificationSound() === value) setNotificationSoundLocal(before);
        throw new Error(t("Nicht gespeichert", "Not saved"));
      } finally {
        changing.current = false;
      }
    });
  };
  return (
    <SettingGroup id="notification-sound" title={t("Ton", "Sound")} actions={<SaveState status={status} />}>
      <SettingRow
        wide
        label={t("Ton bei neuen Benachrichtigungen", "Sound for new notifications")}
        description={t(
          "Ein kurzer, leiser Ton, solange K-Note offen ist – im Browser und im Fenster der Desktop-App. Nur ein Tab spielt ihn, nie für das, was du selbst ausgelöst hast. Der Browser erlaubt ihn erst, nachdem du einmal in K-Note geklickt oder getippt hast. Gilt auf allen Geräten.",
          "A short, quiet sound while K-Note is open – in the browser and in the desktop app's window. Only one tab plays it, never for what you set off yourself. The browser allows it only after you clicked or typed in K-Note once. Applies on all devices.",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="segmented max-w-full" role="radiogroup" aria-label={t("Ton bei neuen Benachrichtigungen", "Sound for new notifications")}>
            {NOTIFICATION_SOUNDS.map((value) => (
              <label key={value} data-active={sound === value}>
                <input type="radio" name="notification-sound" disabled={status.state === "saving"} checked={sound === value} onChange={() => choose(value)} /> {names[value]}
              </label>
            ))}
          </div>
          <button type="button" className="button" disabled={sound === "off"} onClick={() => playNotificationSound(sound, true)}>
            <SpeakerHigh size={16} aria-hidden /> {t("Anhören", "Listen")}
          </button>
        </div>
      </SettingRow>
      <SettingRow
        anchor="task-done-sound"
        label={t("Ton beim Abhaken von Aufgaben", "Sound when ticking off tasks")}
        description={t(
          "Ein kurzer, leiser Klang, wenn du in Meine Aufgaben oder im Aufgaben-Widget der Startseite eine Aufgabe abhakst – nicht beim Zurücknehmen, nicht in Dokumenten und Datenbanken. Das Kästchen hüpft dabei kurz, auch ohne Ton (nicht bei reduzierten Animationen). Gilt auf allen Geräten.",
          "A short, quiet chime when you tick a task off in My tasks or the start page's task widget – not when unticking, not in documents and databases. The box gives a short bounce too, also without the sound (not with reduced motion). Applies on all devices.",
        )}
      >
        <SaveState status={doneStatus} />
        <Switch disabled={doneStatus.state === "saving"} checked={doneSound} label={t("Ton beim Abhaken von Aufgaben", "Sound when ticking off tasks")} onChange={chooseDone} />
      </SettingRow>
    </SettingGroup>
  );
}
