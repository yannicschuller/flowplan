"use client";
// Settings → Instance → Name & version → Calls (#954): how long recordings of calls are
// kept and which speech recognition makes their transcripts. The media
// server itself (LiveKit) is set up with environment variables only; its
// state shows in the monitoring.
import { useT } from "../../i18n";
import { SettingGroup } from "../../settings-ui";
import { InstanceNumber, InstanceSelect } from "./parts";

export function CallsMedia() {
  const t = useT();
  return (
    <SettingGroup
      id="calls-media"
      title={t("Anrufe", "Calls")}
      description={t(
        "Aufzeichnungen, Transkripte und große Anrufe brauchen einen Medienserver (LiveKit, über LIVEKIT_URL, LIVEKIT_API_KEY und LIVEKIT_API_SECRET). Seinen Zustand zeigt die Überwachung.",
        "Recordings, transcripts and large calls need a media server (LiveKit, through LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET). The monitoring shows its state.",
      )}
    >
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
