"use client";
// Offering offline use on this device (#295, lib/offline-offer.ts): the
// panel of the introduction's step and the one-time card on other devices.
// "Offline nutzen" does what Settings → Offline & devices does
// (components/offline-settings.tsx, enableOffline), with its progress.
import { useEffect, useRef, useState } from "react";
import { CloudArrowDown, X } from "@phosphor-icons/react";
import { nativeApp } from "@/lib/native-app";
import { offlineOfferPossible, readOfferAnswer, saveOfferAnswer, shouldOfferOffline } from "@/lib/offline-offer";
import { settingsHash } from "@/lib/settings-sections";
import { OFFLINE_CHANGED, enableOffline, offlineMarker, offlineSupported } from "./offline";
import { isStorageRefusal } from "@/lib/offline-store";
import { PHONE_MEDIA } from "@/lib/phone-media";
import { useT } from "./i18n";
import { useMedia } from "./use-media";

// Whether this device may be asked; null while it is being found out.
export function useOfflineOffer(userId: string, guest: boolean, demo: boolean, respectAnswer: boolean) {
  const [show, setShow] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const supported = offlineSupported();
      const marker = supported ? await offlineMarker().catch(() => null) : null;
      const facts = { supported, nativeApp: !!nativeApp(), guest, demo, enabled: marker?.user === userId };
      const answer = respectAnswer ? shouldOfferOffline({ ...facts, stored: readOfferAnswer(), now: Date.now() }) : offlineOfferPossible(facts);
      if (live) setShow(answer);
    })();
    return () => {
      live = false;
    };
  }, [userId, guest, demo, respectAnswer]);
  return show;
}

export function OfflineOfferPanel({
  userId,
  workspaceId,
  onStart,
  onAnswered,
  headingId,
  brief = false,
}: {
  userId: string;
  workspaceId: string;
  // "Offline nutzen" was pressed here.
  onStart?: () => void;
  onAnswered?: (answer: "enabled" | "later" | "never") => void;
  headingId?: string;
  // One sentence instead of all of it: the card on a phone.
  brief?: boolean;
}) {
  const t = useT();
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  // Offline use is on, but the copy is not there: only the person can help.
  const [stuck, setStuck] = useState(false);
  const answer = (value: "enabled" | "later" | "never") => {
    saveOfferAnswer(value);
    onAnswered?.(value);
  };
  // The device took nothing (#417, lib/offline-store.ts OfflineRefused).
  const storageText = () =>
    t(
      "Auf diesem Gerät ist zu wenig Speicher für die Offline-Kopie frei – gib etwas Speicher frei und aktualisiere dann erneut.",
      "There is too little storage left on this device for the offline copy – free up some space, then update again.",
    );
  const enable = async () => {
    onStart?.();
    setBusy(true);
    setMessage("");
    try {
      const result = await enableOffline(userId, workspaceId, (n, total) => setProgress([n, total]));
      const pages = (await offlineMarker())?.pages ?? result.fetched;
      setMessage(
        result.status === "signed-out"
          ? t("Du wurdest abgemeldet – melde dich erneut an, um die Offline-Kopie zu aktualisieren.", "You were signed out – sign in again to update the offline copy.")
          : result.status === "storage"
            ? storageText()
            : result.status === "disabled"
              ? t("Offline-Nutzung konnte nicht eingeschaltet werden.", "Offline use could not be switched on.")
              : result.status === "incomplete"
                ? t("Nicht alle Seiten konnten gespeichert werden – sie werden beim nächsten Aktualisieren nachgeholt.", "Not every page could be stored – they follow with the next update.")
                : pages === 1 ? t("1 Seite auf diesem Gerät offline verfügbar.", "1 page available offline on this device.") : t(`${pages} Seiten auf diesem Gerät offline verfügbar.`, `${pages} pages available offline on this device.`),
      );
      const failed = result.status === "signed-out" || result.status === "storage" || result.status === "disabled";
      setStuck(failed);
      if (failed) return;
      setDone(true);
      answer("enabled");
    } catch (error) {
      setMessage(isStorageRefusal(error) ? storageText() : (error as Error).message || t("Offline-Nutzung konnte nicht eingeschaltet werden.", "Offline use could not be switched on."));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };
  return (
    <div className="offline-offer-panel">
      <p id={headingId ? `${headingId}-text` : undefined}>
        {brief ? t(
          "Flowplan speichert dann die App (etwa 60 MB) und die Seiten dieses Arbeitsbereichs auf diesem Gerät.",
          "Flowplan then stores the app (about 60 MB) and this workspace's pages on this device.",
        ) : t(
          "Offline-Nutzung ist auf jedem Gerät zuerst aus. Eingeschaltet speichert Flowplan die App (einmal je Version, etwa 60 MB) und die Seiten dieses Arbeitsbereichs auf diesem Gerät, damit du sie ohne Verbindung öffnen kannst; Einträge in Datenbanken lassen sich auch offline ändern und werden nachgereicht, sobald du wieder online bist. Solange Flowplan geöffnet ist, bleibt die Kopie aktuell.",
          "Offline use starts switched off on every device. Switched on, Flowplan stores the app (once per version, about 60 MB) and this workspace's pages on this device, so you can open them without a connection; database records can be changed offline too and are sent once you are back online. While Flowplan is open, the copy stays current.",
        )}
      </p>
      <p className="muted small">
        {t(
          "Nur auf eigenen Geräten einschalten: Die Kopie bleibt bis zum Abmelden oder Ausschalten. Ändern kannst du das jederzeit unter Einstellungen → Offline & Geräte.",
          "Only switch it on for your own devices: the copy stays until you sign out or turn it off. You can change this at any time under Settings → Offline & devices.",
        )}{" "}
        <a href={settingsHash({ area: "settings", section: "devices", anchor: "offline" })}>{t("Zu den Einstellungen", "To the settings")}</a>
      </p>
      {progress && (
        <div className="import-sources-progress">
          <progress max={progress[1] || 1} value={progress[0]} aria-label={t("Fortschritt", "Progress")} />
          <span role="status">{t("Wird gespeichert …", "Saving …")}</span>
          <span>{`${progress[0]} ${t("von", "of")} ${progress[1]}`}</span>
        </div>
      )}
      {message && (
        <p className="offline-offer-message" role="status">
          {message}
        </p>
      )}
      {!done && (
        <div className="offline-offer-actions">
          <button type="button" className="button primary" disabled={busy} onClick={() => void enable()}>
            <CloudArrowDown size={16} aria-hidden /> {stuck ? t("Erneut versuchen", "Try again") : t("Offline nutzen", "Use offline")}
          </button>
          {!stuck && (
            <>
              <button type="button" className="button" disabled={busy} onClick={() => answer("later")}>
                {t("Später", "Later")}
              </button>
              <button type="button" className="text-button" disabled={busy} onClick={() => answer("never")}>
                {t("Nicht mehr fragen", "Don't ask again")}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// The card on a device that was not asked yet (not while the introduction
// runs: it has the question as a step). `request`: asked for now – the
// desktop app's "File → Available Offline" while offline use is off here
// (desktop 1.5.0) – at once, whatever was answered before. `onEnabled`:
// switched on; `onClosed`: the card went.
export default function OfflineOfferPrompt({
  userId,
  workspaceId,
  guest,
  demo,
  request = false,
  onEnabled,
  onClosed,
}: {
  userId: string;
  workspaceId: string;
  guest: boolean;
  demo: boolean;
  request?: boolean;
  onEnabled?: () => void;
  onClosed?: () => void;
}) {
  const t = useT();
  const phone = useMedia(PHONE_MEDIA);
  const show = useOfflineOffer(userId, guest, demo, !request);
  const [ready, setReady] = useState(request);
  const [closed, setClosed] = useState(false);
  // A moment after the workspace is there, not over its first paint.
  useEffect(() => {
    if (request) return;
    const timer = window.setTimeout(() => setReady(true), 2500);
    return () => window.clearTimeout(timer);
  }, [request]);
  const close = () => {
    setClosed(true);
    onClosed?.();
  };
  // Switched on elsewhere meanwhile (Settings → Offline & devices): nothing
  // left to ask. Switched on here, the card shows its progress and outcome.
  const own = useRef(false);
  useEffect(() => {
    if (request) return;
    const check = () => {
      if (own.current) return;
      void offlineMarker()
        .catch(() => null)
        .then((marker) => {
          if (marker?.user === userId && !own.current) setClosed(true);
        });
    };
    window.addEventListener(OFFLINE_CHANGED, check);
    return () => window.removeEventListener(OFFLINE_CHANGED, check);
  }, [userId, request]);
  // Asked for where it cannot be (a guest, the demo, no offline support).
  useEffect(() => {
    if (request && show === false) onClosed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, show]);
  if (!show || !ready || closed) return null;
  return (
    <section className={`offline-offer${request ? " requested" : ""}`} aria-labelledby="offline-offer-title">
      <div className="offline-offer-head">
        <CloudArrowDown size={20} weight="duotone" aria-hidden />
        <h2 id="offline-offer-title">{t("Auf diesem Gerät auch offline arbeiten?", "Work offline on this device too?")}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t("Später fragen", "Ask later")}
          title={t("Später fragen", "Ask later")}
          onClick={() => {
            if (!request) saveOfferAnswer("later");
            close();
          }}
        >
          <X size={16} />
        </button>
      </div>
      {request && (
        <p className="offline-offer-request">
          {t(
            "„Offline verfügbar“ braucht die Offline-Nutzung auf diesem Gerät. Schalte sie ein, dann behält Flowplan die Seite hier.",
            "“Available offline” needs offline use on this device. Switch it on and Flowplan keeps the page here.",
          )}
        </p>
      )}
      <OfflineOfferPanel
        userId={userId}
        workspaceId={workspaceId}
        brief={phone}
        onStart={() => (own.current = true)}
        onAnswered={(answer) => {
          // After switching on the outcome stays a moment; without a copy
          // the card stays with its message and another try.
          if (answer === "enabled") {
            onEnabled?.();
            window.setTimeout(close, 5000);
          } else close();
        }}
      />
    </section>
  );
}
