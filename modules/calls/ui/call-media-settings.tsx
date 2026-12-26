"use client";
// The call's media settings beside the devices (modules/calls/ui/
// call-settings.tsx): the camera's background – off, blurred lightly
// or strongly, a picture of Flowplan's or the person's own (kept only on
// this device) –, the stronger noise suppression and whether a shared
// screen sends its sound. What is chosen stays on this device
// (modules/calls/ui/media.ts readCallPrefs).
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Trash, UploadSimple } from "@phosphor-icons/react";
import { videoAllowed } from "@/modules/shared/limits";
import { BACKGROUNDS, sameEffect, type Background, type VideoEffect } from "@/modules/calls/video-effects";
import { showError } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { SettingsBlock, SettingsGroup, SettingsToggle } from "@/modules/settings-kit/ui/settings-dialog";
import { hint } from "./call-parts";
import type { CallSession, SessionView } from "./call-session";
import { BACKGROUND_URL } from "./effects";
import { readOwnBackground, screenSupported } from "./media";

type T = ReturnType<typeof useT>;
// A background to choose: its picture (or a sample of the blur) and its name;
// from the top, so the pictures of a row line up when a name takes two lines.
const EFFECT = cn(
  "flex min-w-0 cursor-pointer flex-col items-stretch justify-start gap-0.75 rounded-control border border-border [background:var(--surface)] p-0.75 font-call-xs text-foreground",
  "enabled:hover-any:[background:var(--hover)] hover:[background:var(--hover)] disabled:cursor-default disabled:opacity-(--disabled-opacity)",
);
const SAMPLE = cn("block aspect-video h-auto w-full rounded-[calc(var(--radius)-0.125rem)] object-cover");
const backgroundName = (t: T, id: Background) =>
  id === "dawn" ? t("Morgenrot", "Dawn") : id === "forest" ? t("Wald", "Forest") : id === "sea" ? t("Meer", "Sea") : id === "studio" ? t("Studio", "Studio") : id === "night" ? t("Nacht", "Night") : t("Eigenes Bild", "Own picture");

// The own picture as an address for its thumbnail (a blob: URL of this tab).
function useOwnPicture(stored: boolean) {
  const [blob, setBlob] = useState<Blob | null>(null);
  if (!stored && blob) setBlob(null);
  const read = useCallback(async () => stored ? readOwnBackground() : null, [stored]);
  useAbortableTask(read, { onSuccess: setBlob, onError: () => setBlob(null) });
  const preview = useCallback((image: HTMLImageElement | null) => {
    if (!image || !blob) return;
    const url = URL.createObjectURL(blob);
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return blob ? preview : null;
}

// The section "Video und Hintergrund": what stands behind the person.
export function CallBackgroundSettings({ view, session }: { view: SessionView; session: CallSession }) {
  const t = useT();
  const video = videoAllowed(view.mode);
  const own = useOwnPicture(view.ownBackground);
  const option = (effect: VideoEffect, label: string, picture?: string | null) => {
    const on = sameEffect(view.effect, effect);
    const preview = effect.kind === "image" && effect.image === "own" ? own : null;
    return (
      <button key={label} type="button" className={cn(EFFECT, on && "border-primary shadow-call-chosen")} aria-pressed={on} title={label} disabled={!video} onClick={() => session.setEffect(effect).catch(() => showError("unknown"))}>
        {picture || preview ? <img className={SAMPLE} ref={preview} src={picture ?? undefined} alt="" width={64} height={36} /> : <span className={cn(SAMPLE, effect.kind === "blur" ? (effect.strength === "light" ? "bg-call-sample-light" : "bg-call-sample-strong") : "bg-call-sample")} aria-hidden />}
        <span className="text-center leading-tight wrap-anywhere">{label}</span>
      </button>
    );
  };
  const notice = view.effectNotice;
  return (
    <div data-effect-pipeline={view.effectPipeline ?? "off"}>
      <SettingsGroup title={t("Hintergrund", "Background")}>
        <SettingsBlock>
          <div className="call-effects display-grid grid-cols-4 gap-1.5" role="group" aria-label={t("Hintergrund", "Background")}>
            {option({ kind: "none" }, t("Aus", "Off"))}
            {option({ kind: "blur", strength: "light" }, t("Leicht weichzeichnen", "Blur slightly"))}
            {option({ kind: "blur", strength: "strong" }, t("Stark weichzeichnen", "Blur strongly"))}
            {BACKGROUNDS.map((id) => option({ kind: "image", image: id }, backgroundName(t, id), BACKGROUND_URL(id)))}
            {own && option({ kind: "image", image: "own" }, backgroundName(t, "own"))}
          </div>
          <div className="flex items-center gap-1.5">
            <label className={cn("button compact m-0 cursor-pointer flex-row focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-ring", !video && "cursor-default opacity-50")}>
              <UploadSimple size={14} aria-hidden /> {view.ownBackground ? t("Anderes eigenes Bild …", "Another own picture …") : t("Eigenes Bild …", "Own picture …")}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                className="sr-only"
                disabled={!video}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) session.setOwnBackground(file).catch(() => showError("unknown"));
                }}
              />
            </label>
            {view.ownBackground && (
              <button type="button" className="icon-button" title={t("Eigenes Bild entfernen", "Remove own picture")} aria-label={t("Eigenes Bild entfernen", "Remove own picture")} onClick={() => session.removeOwnBackground().catch(() => showError("unknown"))}>
                <Trash size={16} />
              </button>
            )}
          </div>
          <p className={hint("subtle")}>{t("Dein eigenes Bild bleibt auf diesem Gerät – es wird nicht hochgeladen.", "Your own picture stays on this device – it is not uploaded.")}</p>
          {view.cam && view.effectPipeline === "native" && <p className={hint("subtle")}>{t("Deine Kamera zeichnet den Hintergrund selbst weich.", "Your camera blurs the background itself.")}</p>}
          {notice === "unavailable" && (
            <p className={hint("warn")} role="status">
              {t("In diesem Browser lässt sich der Hintergrund nicht ändern – die anderen sehen ihn so, wie er ist.", "The background can't be changed in this browser – the others see it as it is.")}
            </p>
          )}
          {notice === "simple" && (
            <p className={hint("warn")} role="status">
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
          onChange={() => session.toggleNoise().catch(() => showError("unknown"))}
        />
        {view.noise && view.mic && !view.noiseActive && (
          <SettingsBlock>
            <p className={hint("warn")}>{t("Läuft gerade nicht – es bleibt die Rauschunterdrückung des Browsers.", "Not running right now – the browser's own noise suppression stays on.")}</p>
          </SettingsBlock>
        )}
        {screenSupported() && (
          <SettingsToggle
            label={t("Ton teilen", "Share sound")}
            hint={t("Beim Teilen eines Tabs oder Bildschirms auch dessen Ton senden – wo der Browser es kann (Chrome, Edge; den ganzen Bildschirm mit Ton unter Windows und ChromeOS).", "Send the sound of a shared tab or screen too – where the browser can (Chrome, Edge; the whole screen with sound on Windows and ChromeOS).")}
            checked={view.shareAudio}
            onChange={() => session.toggleShareAudio().catch(() => showError("unknown"))}
          />
        )}
      </SettingsGroup>
    </div>
  );
}
