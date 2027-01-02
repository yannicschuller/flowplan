"use client";
// The call's media settings beside the devices (components/calls/
// call-settings.tsx): the camera's background – off, blurred lightly
// or strongly, a picture of Flowplan's or the person's own (kept only on
// this device) –, the stronger noise suppression and whether a shared
// screen sends its sound. What is chosen stays on this device
// (components/calls/media.ts readCallPrefs).
import { useEffect, useState } from "react";
import { Trash, UploadSimple } from "@phosphor-icons/react";
import { videoAllowed } from "@/lib/calls/limits";
import { BACKGROUNDS, sameEffect, type Background, type VideoEffect } from "@/lib/calls/video-effects";
import { useT } from "../i18n";
import { SettingsBlock, SettingsGroup, SettingsToggle } from "../settings-dialog";
import { noticeText, useNoticeRole } from "./call-extras";
import type { CallSession, SessionView } from "./call-session";
import { BACKGROUND_URL } from "./effects";
import { readOwnBackground, screenSupported } from "./media";

type T = ReturnType<typeof useT>;
const backgroundName = (t: T, id: Background) =>
  id === "dawn" ? t("Morgenrot", "Dawn") : id === "forest" ? t("Wald", "Forest") : id === "sea" ? t("Meer", "Sea") : id === "studio" ? t("Studio", "Studio") : id === "night" ? t("Nacht", "Night") : t("Eigenes Bild", "Your own picture");

// The own picture as an address for its thumbnail (a blob: URL of this tab).
function useOwnPicture(stored: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!stored) return setUrl(null);
    let live = true;
    let made: string | null = null;
    void readOwnBackground().then((blob) => {
      if (!live || !blob) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [stored]);
  return url;
}

// The section "Video und Hintergrund": what stands behind the person.
export function CallBackgroundSettings({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const video = videoAllowed(view.mode);
  const own = useOwnPicture(view.ownBackground);
  const option = (effect: VideoEffect, label: string, picture?: string | null) => {
    const on = sameEffect(view.effect, effect);
    return (
      <button key={label} type="button" className={`call-effect${on ? " on" : ""}${picture ? " picture" : ""}`} aria-pressed={on} title={label} disabled={!video} onClick={() => void session.setEffect(effect)}>
        {picture ? <img src={picture} alt="" width={64} height={36} /> : <span className={`call-effect-sample ${effect.kind === "blur" ? `blur-${effect.strength}` : "none"}`} aria-hidden />}
        <span className="call-effect-name">{label}</span>
      </button>
    );
  };
  const notice = view.effectNotice;
  // A picture chosen here that could not be used: said at its button, the
  // call's own notice lies behind the dialog.
  const [since] = useState(() => Date.now());
  const last = session.notice();
  const refused = last?.text === "effect:picture" && last.at >= since ? last : null;
  const role = useNoticeRole(refused);
  return (
    <div data-effect-pipeline={view.effectPipeline ?? "off"}>
      <SettingsGroup title={t("Hintergrund", "Background")}>
        <SettingsBlock>
          <div className="call-effects" role="group" aria-label={t("Hintergrund", "Background")}>
            {option({ kind: "none" }, t("Aus", "Off"))}
            {option({ kind: "blur", strength: "light" }, t("Leicht weichzeichnen", "Blur slightly"))}
            {option({ kind: "blur", strength: "strong" }, t("Stark weichzeichnen", "Blur strongly"))}
            {BACKGROUNDS.map((id) => option({ kind: "image", image: id }, backgroundName(t, id), BACKGROUND_URL(id)))}
            {own && option({ kind: "image", image: "own" }, backgroundName(t, "own"), own)}
          </div>
          <div className="call-effect-own">
            <label className={`button compact${video ? "" : " disabled"}`}>
              <UploadSimple size={14} aria-hidden /> {view.ownBackground ? t("Anderes eigenes Bild …", "Another picture of your own …") : t("Eigenes Bild …", "Your own picture …")}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                className="sr-only"
                disabled={!video}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void session.setOwnBackground(file);
                }}
              />
            </label>
            {view.ownBackground && (
              <button type="button" className="icon-button" title={t("Eigenes Bild entfernen", "Remove your own picture")} aria-label={t("Eigenes Bild entfernen", "Remove your own picture")} onClick={() => void session.removeOwnBackground()}>
                <Trash size={16} />
              </button>
            )}
          </div>
          {refused && (
            <p key={refused.at} className="call-hint warn" role={role}>
              {noticeText(t, refused.text)}
            </p>
          )}
          <p className="call-hint subtle">{t("Dein eigenes Bild bleibt auf diesem Gerät – es wird nicht hochgeladen.", "Your own picture stays on this device – it is not uploaded.")}</p>
          {view.cam && view.effectPipeline === "native" && <p className="call-hint subtle">{t("Deine Kamera zeichnet den Hintergrund selbst weich.", "Your camera blurs the background itself.")}</p>}
          {notice === "unavailable" && (
            <p className="call-hint warn" role="status">
              {t("In diesem Browser lässt sich der Hintergrund nicht ändern – die anderen sehen ihn so, wie er ist.", "The background can't be changed in this browser – the others see it as it is.")}
            </p>
          )}
          {notice === "simple" && (
            <p className="call-hint warn" role="status">
              {t("Die Personenerkennung ließ sich nicht laden – der Hintergrund wird nur rund um die Bildmitte weichgezeichnet.", "Person detection could not be loaded – the background is only blurred around the middle of the picture.")}
            </p>
          )}
        </SettingsBlock>
      </SettingsGroup>
    </div>
  );
}

// The section "Audio": the stronger noise suppression and a shared screen's sound.
export function CallSoundSettings({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  return (
    <div data-noise={view.noiseActive ? "on" : "off"}>
      <SettingsGroup>
        <SettingsToggle
          label={t("Rauschunterdrückung (verstärkt)", "Noise suppression (enhanced)")}
          hint={t("Zusätzlich zu der des Browsers: filtert Tippen, Lüfter und Straßenlärm stärker heraus. Läuft auf deinem Gerät.", "On top of the browser's own: filters out typing, fans and street noise more strongly. Runs on your device.")}
          checked={view.noise}
          onChange={() => void session.toggleNoise()}
        />
        {view.noise && view.mic && !view.noiseActive && (
          <SettingsBlock>
            <p className="call-hint warn">{t("Läuft gerade nicht – es bleibt die Rauschunterdrückung des Browsers.", "Not running right now – the browser's own noise suppression stays on.")}</p>
          </SettingsBlock>
        )}
        {screenSupported() && (
          <SettingsToggle
            label={t("Ton teilen", "Share sound")}
            hint={t("Beim Teilen eines Tabs oder Bildschirms auch dessen Ton senden – wo der Browser es kann (Chrome, Edge; den ganzen Bildschirm mit Ton unter Windows und ChromeOS).", "Send the sound of a shared tab or screen too – where the browser can (Chrome, Edge; the whole screen with sound on Windows and ChromeOS).")}
            checked={view.shareAudio}
            onChange={() => void session.toggleShareAudio()}
          />
        )}
      </SettingsGroup>
    </div>
  );
}
