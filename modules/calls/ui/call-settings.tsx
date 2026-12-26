"use client";
// "Geräte und Einstellungen" of a call: a dialog over the page with the
// sections Audio, Video and General (modules/settings-kit/ui/settings-dialog.tsx), so the
// call's column keeps its people, chat and tools in place. Opened from
// "Mehr" and from the arrows beside the microphone and the camera
// (modules/calls/ui/call-panel.tsx), each at its section. Every change
// applies at once.
import { GearSix, SpeakerHigh, VideoCamera, VideoCameraSlash } from "@phosphor-icons/react";
import { videoAllowed } from "@/modules/shared/limits";
import { showError } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingsBlock, SettingsDialog, SettingsGroup, SettingsRow, SettingsSection } from "@/modules/settings-kit/ui/settings-dialog";
import { noticeText } from "./call-extras";
import { CallBackgroundSettings, CallSoundSettings } from "./call-media-settings";
import { hint } from "./call-parts";
import type { CallSession, SessionView } from "./call-session";
import { Video } from "./call-stage";
import { CallViewSettings } from "./call-view-controls";
import { mediaSupported, outputSelectable, type Device } from "./media";

export type CallSettingsSection = "audio" | "video" | "general";

export function CallSettings({ view, session, section, onSection, onClose, onCloseAutoFocus }: { view: SessionView; session: CallSession; section: CallSettingsSection; onSection: (section: CallSettingsSection) => void; onClose: () => void; onCloseAutoFocus: (event: Event) => void }) {
  const t = useT();
  const sends = view.speaker && mediaSupported();
  const notice = session.notice();
  // A device or effect that would not start: said here too, the call's own
  // notice lies behind the dialog.
  const problem = notice && (notice.text.startsWith("media:") || notice.text === "effect:unavailable") ? noticeText(t, notice.text) : null;
  return (
    <SettingsDialog
      title={t("Geräte und Einstellungen", "Devices and settings")}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      sections={[
        { id: "audio", label: t("Audio", "Audio"), icon: SpeakerHigh },
        { id: "video", label: t("Video und Hintergrund", "Video and background"), icon: VideoCamera },
        { id: "general", label: t("Allgemein", "General"), icon: GearSix },
      ]}
      section={section}
      onSection={onSection}
      className="above-sheet:w-[min(52.5rem,calc(100%-2rem))]"
    >
      {section === "audio" && (
        <SettingsSection title={t("Audio", "Audio")}>
          {problem && <Problem text={problem} />}
          <SettingsGroup>
            <DeviceRow view={view} session={session} kind="audioinput" label={t("Mikrofon", "Microphone")} />
            {outputSelectable() && <DeviceRow view={view} session={session} kind="audiooutput" label={t("Lautsprecher", "Speaker")} />}
            {!view.devices.some((d) => d.kind !== "videoinput") && <NoDevices />}
          </SettingsGroup>
          {sends && <CallSoundSettings view={view} session={session} />}
        </SettingsSection>
      )}
      {section === "video" && (
        <SettingsSection title={t("Video und Hintergrund", "Video and background")}>
          {problem && <Problem text={problem} />}
          {/* The picture with the camera beside it, so the backgrounds below stay in view. */}
          <div className="flex flex-wrap items-start gap-4">
            {sends && <Preview view={view} session={session} />}
            <SettingsGroup className="flex-[1_1_13.75rem]">
              <DeviceRow view={view} session={session} kind="videoinput" label={t("Kamera", "Camera")} />
              {!view.devices.some((d) => d.kind === "videoinput") && <NoDevices />}
            </SettingsGroup>
          </div>
          {sends && <CallBackgroundSettings view={view} session={session} />}
        </SettingsSection>
      )}
      {section === "general" && (
        <SettingsSection title={t("Allgemein", "General")}>
          <CallViewSettings view={view} session={session} />
          <div className="flex flex-col gap-2">
            {view.googleStun && <p className={hint()}>{t("Verbindungsaufbau über Googles STUN-Server – dabei sieht Google deine IP-Adresse.", "Connections are set up through Google's STUN server – Google sees your IP address.")}</p>}
            <p className={hint()}>
              {view.context.kind === "page"
                ? t("Ton und Bild gehen direkt zwischen den Browsern, verschlüsselt. K-Note speichert nichts davon – auch den Chat nicht.", "Sound and picture go directly between the browsers, encrypted. K-Note stores none of it – not the chat either.")
                : t("Ton und Bild gehen direkt zwischen den Browsern, verschlüsselt. K-Note speichert nichts davon – der Chat des Anrufs geht in die Unterhaltung.", "Sound and picture go directly between the browsers, encrypted. K-Note stores none of it – the call's chat goes into the conversation.")}
            </p>
          </div>
        </SettingsSection>
      )}
    </SettingsDialog>
  );
}

const Problem = ({ text }: { text: string }) => (
  <p className={hint("warn")} role="alert">
    {text}
  </p>
);

function NoDevices() {
  const t = useT();
  return (
    <SettingsBlock>
      <p className={hint()}>{t("Die Geräte zeigen sich, sobald du Mikrofon oder Kamera einmal erlaubt hast.", "The devices show once you have allowed the microphone or camera.")}</p>
    </SettingsBlock>
  );
}

function DeviceRow({ view, session, kind, label }: { view: SessionView; session: CallSession; kind: Device["kind"]; label: string }) {
  const t = useT();
  const id = `call-device-${kind}`;
  const list = view.devices.filter((d) => d.kind === kind);
  if (!list.length) return null;
  return (
    <SettingsRow label={label} htmlFor={id} wide>
      <select id={id} className="input w-full min-w-0" value={view.choice[kind] ?? ""} onChange={(e) => session.choose(kind, e.target.value).catch(() => showError("unknown"))}>
        <option value="">{t("Standard", "Default")}</option>
        {list.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label}
          </option>
        ))}
      </select>
    </SettingsRow>
  );
}

// The own camera as the others see it (mirrored, as in the own tile), so a
// background is chosen by looking at it.
function Preview({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const live = view.cam && view.preview;
  return (
    <div className="call-settings-preview flex aspect-video max-w-100 flex-[1_1_17.5rem] flex-col items-center justify-center gap-2 overflow-hidden rounded-md border border-border bg-surface text-sm text-secondary-text" role="group" aria-label={t("Vorschau deiner Kamera", "Preview of your camera")}>
      {live ? (
        <Video stream={live} mirrored />
      ) : (
        <>
          <VideoCameraSlash size={24} aria-hidden />
          <span>{t("Kamera aus", "Camera off")}</span>
          {videoAllowed(view.mode) && (
            <button type="button" className="button compact" onClick={() => session.toggleCam().catch(() => showError("unknown"))}>
              {t("Kamera an", "Camera on")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
