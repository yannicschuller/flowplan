"use client";
// "Geräte und Einstellungen" of a call: a dialog over the page with the
// sections Audio, Video and General (components/settings-dialog.tsx), so the
// call's column keeps its people, chat and tools in place. Opened from
// "Mehr" and from the arrows beside the microphone and the camera
// (components/calls/call-panel.tsx), each at its section. Every change
// applies at once.
import { GearSix, SpeakerHigh, VideoCamera, VideoCameraSlash } from "@phosphor-icons/react";
import { videoAllowed } from "@/lib/calls/limits";
import { useT } from "../i18n";
import { Select } from "../select";
import { SettingsBlock, SettingsDialog, SettingsGroup, SettingsRow, SettingsSection } from "../settings-dialog";
import { noticeText, useNoticeRole } from "./call-extras";
import { CallBackgroundSettings, CallSoundSettings } from "./call-media-settings";
import type { CallSession, Notice, SessionView } from "./call-session";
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
  const problem = notice && (notice.text.startsWith("media:") || notice.text === "effect:unavailable") ? notice : null;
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
      className="call-settings-dialog"
    >
      {section === "audio" && (
        <SettingsSection title={t("Audio", "Audio")}>
          {problem && <Problem notice={problem} />}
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
          {problem && <Problem notice={problem} />}
          <div className="call-settings-camera">
            {sends && <Preview view={view} session={session} />}
            <SettingsGroup>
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
          <div className="call-settings-privacy">
            {view.googleStun && <p className="call-hint">{t("Verbindungsaufbau über Googles STUN-Server – dabei sieht Google deine IP-Adresse.", "Connections are set up through Google's STUN server – Google sees your IP address.")}</p>}
            <p className="call-hint">
              {view.context.kind === "page"
                ? t("Ton und Bild gehen direkt zwischen den Browsern, verschlüsselt. Flowplan speichert nichts davon – auch den Chat nicht.", "Sound and picture go directly between the browsers, encrypted. Flowplan stores none of it – not the chat either.")
                : t("Ton und Bild gehen direkt zwischen den Browsern, verschlüsselt. Flowplan speichert nichts davon – der Chat des Anrufs geht in die Unterhaltung.", "Sound and picture go directly between the browsers, encrypted. Flowplan stores none of it – the call's chat goes into the conversation.")}
            </p>
          </div>
        </SettingsSection>
      )}
    </SettingsDialog>
  );
}

function Problem({ notice }: { notice: Notice }) {
  const t = useT();
  const role = useNoticeRole(notice);
  return (
    <p key={notice.at} className="call-hint warn" role={role}>
      {noticeText(t, notice.text)}
    </p>
  );
}

function NoDevices() {
  const t = useT();
  return (
    <SettingsBlock>
      <p className="call-hint">{t("Die Geräte zeigen sich, sobald du Mikrofon oder Kamera einmal erlaubt hast.", "The devices show once you have allowed the microphone or camera.")}</p>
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
      <Select id={id} className="input call-settings-select" value={list.find((d) => d.id === view.choice[kind])?.id ?? ""} onChange={(e) => void session.choose(kind, e.target.value)}>
        <option value="">{t("Standard", "Default")}</option>
        {list.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label}
          </option>
        ))}
      </Select>
    </SettingsRow>
  );
}

// The own camera as the others see it (mirrored, as in the own tile), so a
// background is chosen by looking at it.
function Preview({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const live = view.cam && view.preview;
  return (
    <div className="call-settings-preview" role="group" aria-label={t("Vorschau deiner Kamera", "Preview of your camera")}>
      {live ? (
        <Video stream={live} mirrored />
      ) : (
        <>
          <VideoCameraSlash size={24} aria-hidden />
          <span>{t("Kamera aus", "Camera off")}</span>
          {videoAllowed(view.mode) && (
            <button type="button" className="button compact" onClick={() => void session.toggleCam()}>
              {t("Kamera an", "Camera on")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
