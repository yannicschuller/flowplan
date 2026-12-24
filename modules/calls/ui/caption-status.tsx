"use client";
// What the call screen says about where captions come from (#1481):
//
//   CaptionNotes   below "Untertitel an": in an encrypted space what is
//                  missing to read them (unlocking, the key), that this
//                  person gives no captions and why, and who else does not.
//   CaptionTools   in the "Werkzeuge" tab, where the app around the page
//                  recognises speech: the language spoken here, its download
//                  and another try.
//
// How it is recognised: modules/calls/ui/device-captions.ts.
import { useId, useState } from "react";
import { cn } from "@/modules/ui/cn";
import { DEVICE_SELECT, hint } from "./call-parts";
import { ArrowClockwise, DownloadSimple, LockKey } from "@phosphor-icons/react";
import type { CaptionBlock } from "@/modules/calls/caption-path";
import { chooseSpeechLanguage, downloadSpeech } from "@/modules/ui/native-speech";
import { E2eeUnlockDialog } from "@/modules/auth/ui/e2ee";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { captionsPossible, retryDeviceCaptions, useOwnCaptions } from "./device-captions";
import type { CallView } from "@/modules/document-model/call-view";
import type { CallSession, SessionView } from "./call-session";

type T = ReturnType<typeof useT>;
// A line of the notes: its button and bold part flow with the text, also in
// the captions' bar, whose lines are flex rows.
const note = (kind?: "subtle") => cn(hint(kind), "[.call-caption-notes_&]:block");

// Why this device does not recognise what is said here.
function blockText(t: T, block: CaptionBlock): string {
  switch (block) {
    case "permission":
      return t("K-Note darf auf diesem Gerät keine Sprache erkennen. Erlaube es in den Systemeinstellungen.", "K-Note may not recognise speech on this device. Allow it in the system settings.");
    case "language":
      return t("Dieses Gerät erkennt die Sprache der Oberfläche nicht. Wähle unter „Werkzeuge“, welche du sprichst.", "This device does not recognise the interface language. Choose under “Tools” which one you speak.");
    case "download":
      return t("Die Spracherkennung für deine Sprache ist auf diesem Gerät noch nicht geladen.", "The speech recognition for your language is not downloaded to this device yet.");
    case "failed":
      return t("Die Spracherkennung auf diesem Gerät ist ausgefallen.", "The speech recognition on this device has failed.");
    case "locked":
      return t("Deine verschlüsselten Bereiche sind gesperrt.", "Your encrypted spaces are locked.");
    case "no-key":
      return t("Dir fehlt der Schlüssel dieses Bereichs.", "You do not have the key of this space.");
    default:
      return t("Dieses Gerät erkennt hier keine Sprache.", "This device does not recognise speech here.");
  }
}

export function CaptionNotes({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const own = useOwnCaptions();
  const [unlock, setUnlock] = useState(false);
  const call = view.call;
  if (!call) return null;
  const encrypted = !!call.captionInfo?.encrypted;
  const server = !!call.captionInfo?.server;
  // I speak and nobody recognises it.
  const silent = view.speaker && !view.added && !own.path && own.block && own.block !== "checking" ? own.block : null;
  const others = call.people.filter((p) => p.id !== view.self.id && p.speaker && p.media.mic && !p.media.speech && !server).map((p) => p.name);
  const reading = encrypted && own.key !== "open";
  if (!encrypted && !silent && !others.length) return null;
  return (
    <div className="call-caption-notes flex flex-[1_1_100%] flex-col gap-1">
      {encrypted && (
        <p className={note("subtle")}>
          {t(
            "Verschlüsselter Bereich: Untertitel kommen nur von Geräten, die Sprache selbst erkennen, und sind Ende-zu-Ende-verschlüsselt.",
            "Encrypted space: captions only come from devices that recognise speech themselves, and they are end-to-end encrypted.",
          )}
        </p>
      )}
      {reading && own.key === "locked" && (
        <p className={note()}>
          {t("Entsperre deine verschlüsselten Bereiche, um die Untertitel zu lesen.", "Unlock your encrypted spaces to read the captions.")}{" "}
          <button type="button" className="button compact" onClick={() => setUnlock(true)}>
            <LockKey size={14} aria-hidden /> {t("Entsperren", "Unlock")}
          </button>
        </p>
      )}
      {reading && own.key === "missing" && (
        <p className={note()}>
          {session.guest
            ? t("Als Gast kannst du die Untertitel hier nicht lesen: Dafür braucht es den Schlüssel des Bereichs.", "As a guest you cannot read the captions here: that takes the key of the space.")
            : t("Du kannst die Untertitel nicht lesen: Dir fehlt der Schlüssel dieses Bereichs.", "You cannot read the captions: you do not have the key of this space.")}
        </p>
      )}
      {silent && (
        <p className={note()}>
          <strong>{t("Von dir gibt es keine Untertitel.", "There are no captions of what you say.")}</strong> {blockText(t, silent)}
          {silent === "failed" && (
            <>
              {" "}
              <button type="button" className="button compact" onClick={retryDeviceCaptions}>
                <ArrowClockwise size={14} aria-hidden /> {t("Erneut versuchen", "Try again")}
              </button>
            </>
          )}
        </p>
      )}
      {others.length > 0 && <p className={note("subtle")}>{t(`Keine Untertitel von: ${others.join(", ")}`, `No captions from: ${others.join(", ")}`)}</p>}
      <E2eeUnlockDialog open={unlock} onClose={() => setUnlock(false)} />
    </div>
  );
}

// The explanation below "Live-Untertitel für alle".
export function captionHint(t: T, call: CallView): string {
  const encrypted = !!call.captionInfo?.encrypted;
  if (!captionsPossible(call))
    return encrypted
      ? t(
          "Gerade nicht möglich: In verschlüsselten Bereichen kommen Untertitel nur von Geräten, die Sprache selbst erkennen – im Anruf ist keins dabei, oder der Bereich ist dort gesperrt.",
          "Not possible right now: in encrypted spaces captions only come from devices that recognise speech themselves – there is none in the call, or the space is locked there.",
        )
      : t(
          "Gerade nicht möglich: Untertitel brauchen eingeschaltete KI und die eigene Spracherkennung des Servers oder ein Gerät im Anruf, das Sprache selbst erkennt.",
          "Not possible right now: captions need AI switched on and the server's own speech recognition, or a device in the call that recognises speech itself.",
        );
  const everyone = t("Alle sehen „Untertitel an“; ausblenden kann jede Person für sich.", "Everyone sees “Captions on”; each person can hide them for themselves.");
  const where = encrypted
    ? t("Erkannt wird nur auf den Geräten, die das können; der Server sieht weder Ton noch Text der Untertitel. Nichts wird gespeichert.", "Speech is only recognised on the devices that can; the server sees neither the sound nor the text of the captions. Nothing is stored.")
    : call.captionInfo?.server
      ? t("Erkannt wird auf dem Gerät, das spricht, wo es das kann, sonst auf dem eigenen Server. Nichts wird gespeichert.", "Speech is recognised on the speaker's device where it can, otherwise on your own server. Nothing is stored.")
      : t("Erkannt wird nur auf den Geräten, die das können. Nichts wird gespeichert.", "Speech is only recognised on the devices that can. Nothing is stored.");
  return `${where} ${everyone}`;
}

export function CaptionTools({ view }: { view: SessionView }) {
  const t = useT();
  const locale = useLocale();
  const own = useOwnCaptions();
  const id = useId();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  if (!own.bridge || !own.languages.length || !view.speaker || view.added) return null;
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([locale], { type: "language" });
  } catch {}
  const name = (tag: string) => {
    try {
      return names?.of(tag) || tag;
    } catch {
      return tag;
    }
  };
  const languages = own.languages.map((l) => ({ ...l, name: name(l.tag) })).sort((a, b) => a.name.localeCompare(b.name, locale));
  const download = async () => {
    if (!own.language) return;
    setLoading(true);
    setError(false);
    await downloadSpeech(own.language.tag).catch(() => setError(true));
    setLoading(false);
  };
  return (
    <div className="call-caption-device flex flex-col items-start gap-1">
      <label className="m-0 text-sm" htmlFor={id}>{t("Diese Sprache spreche ich", "The language I speak")}</label>
      <select className={DEVICE_SELECT} id={id} value={own.language?.tag ?? ""} onChange={(e) => chooseSpeechLanguage(e.target.value)}>
        {!own.language && <option value="">{t("Bitte wählen", "Please choose")}</option>}
        {languages.map((l) => (
          <option key={l.tag} value={l.tag}>
            {l.name}
          </option>
        ))}
      </select>
      <p className={hint("subtle")} role="status">
        {own.path === "device"
          ? t("Deine Worte erkennt dieses Gerät; sie zählen nicht zu deinen Transkriptionsminuten.", "This device recognises your words; they do not count towards your transcription minutes.")
          : own.block && own.block !== "checking"
            ? `${blockText(t, own.block)}${own.path === "server" ? ` ${t("Deine Worte erkennt der Server.", "The server recognises your words.")}` : ""}`
            : ""}
      </p>
      {own.block === "download" && (
        <button type="button" className="button compact" disabled={loading} onClick={download}>
          <DownloadSimple size={14} aria-hidden /> {loading ? t("Wird geladen …", "Loading …") : t("Spracherkennung laden", "Download speech recognition")}
        </button>
      )}
      {own.block === "failed" && (
        <button type="button" className="button compact" onClick={retryDeviceCaptions}>
          <ArrowClockwise size={14} aria-hidden /> {t("Erneut versuchen", "Try again")}
        </button>
      )}
      {error && (
        <p className={hint("warn")} role="alert">
          {t("Das Laden hat nicht geklappt.", "The download did not work.")}
        </p>
      )}
    </div>
  );
}
