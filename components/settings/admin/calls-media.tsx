"use client";
// Settings → Instance → Name & version → Calls (#954): how long recordings of calls are
// kept and which speech recognition makes their transcripts. The media
// server itself (LiveKit) is set up with environment variables only; its
// state shows in the monitoring. While calls reach Google's STUN server
// (no STUN or TURN of the instance, lib/calls/turn.ts), a hint says so.
import { Info } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { SettingGroup } from "../../settings-ui";
import { useAdminData } from "../admin-context";
import { InstanceNumber, InstanceSelect, useDocs } from "./parts";

export function CallsMedia() {
  const t = useT();
  const docs = useDocs();
  const { data } = useAdminData();
  return (
    <SettingGroup
      id="calls-media"
      title={t("Anrufe", "Calls")}
      description={t(
        "Aufzeichnungen, Transkripte und große Anrufe brauchen einen Medienserver (LiveKit, über LIVEKIT_URL, LIVEKIT_API_KEY und LIVEKIT_API_SECRET). Seinen Zustand zeigt die Überwachung.",
        "Recordings, transcripts and large calls need a media server (LiveKit, through LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET). The monitoring shows its state.",
      )}
    >
      {data?.callsGoogleStun && (
        <div className="callout admin-update" role="status">
          <Info size={20} aria-hidden="true" />
          <span>
            {t(
              "Calls nutzen Googles STUN-Server; dabei sieht Google die IP-Adressen der Teilnehmenden. Richte einen eigenen TURN/STUN ein (Compose-Profil calls) oder schalte es mit STUN_URLS=none ab.",
              "Calls use Google's STUN server; Google sees the IP addresses of the participants. Set up your own TURN/STUN (Compose profile calls) or switch it off with STUN_URLS=none.",
            )}
          </span>
          <span className="admin-update-links">
            <a href={docs("media-server", "fuer-admins-stun-und-turn", "for-admins-stun-and-turn")} target="_blank" rel="noreferrer">
              {t("STUN und TURN einrichten", "Set up STUN and TURN")}
            </a>
          </span>
        </div>
      )}
      <InstanceNumber
        field="callRecordingDays"
        label={t("Aufzeichnungen aufbewahren", "Keep recordings")}
        description={t("Danach wird die Datei einer Aufzeichnung gelöscht (0: bis jemand sie löscht). Transkripte bleiben.", "After this, a recording's file is deleted (0: until someone deletes it). Transcripts stay.")}
        unit={t("Tage", "days")}
        min={0}
        max={3650}
        fallback={30}
      />
      <InstanceSelect
        field="callTranscription"
        label={t("Spracherkennung für Transkripte", "Speech recognition for transcripts")}
        description={t(
          "Lokal: Whisper auf dem eigenen Server (CALLS_WHISPER_URL), nichts verlässt ihn. Extern: ein OpenAI-kompatibler Dienst (CALLS_TRANSCRIBE_URL) – dorthin geht nur der Ton.",
          "Local: Whisper on your own server (CALLS_WHISPER_URL), nothing leaves it. External: an OpenAI-compatible service (CALLS_TRANSCRIBE_URL) – only the audio goes there.",
        )}
        standard={t("Lokal, wenn eingerichtet", "Local, when set up")}
        options={[
          { value: "local", label: t("Lokal (Whisper)", "Local (Whisper)") },
          { value: "external", label: t("Externer Dienst", "External service") },
          { value: "off", label: t("Aus", "Off") },
        ]}
      />
    </SettingGroup>
  );
}
