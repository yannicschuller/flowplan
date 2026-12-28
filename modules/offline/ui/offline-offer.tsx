"use client";
// Offering offline use on this device (#295, modules/offline/offline-offer.ts): the
// panel of the introduction's step and the one-time card on other devices.
// "Offline nutzen" does what Settings → Offline & devices does
// (modules/offline/ui/offline-settings.tsx, enableOffline), with its progress.
import { useTimeout, useWindowListener } from "@/modules/ui/ui/browser-effects";
import { errorMessage } from "@/modules/platform/error-message";
import { observeOfflineRead } from "./offline-read";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useRef, useState } from "react";
import { CloudArrowDown, X } from "@phosphor-icons/react";
import { nativeApp } from "@/modules/ui/native-app";
import { offlineOfferPossible, readOfferAnswer, saveOfferAnswer, shouldOfferOffline } from "@/modules/offline/offline-offer";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { enableOffline } from "./offline";
import { refreshProblem, storageText } from "./offline-messages";
import { offlineMarker, offlineSupported } from "@/modules/ui/offline-marker";
import { OFFLINE_CHANGED, isStorageRefusal } from "@/modules/ui/offline-store";
import { useT } from "@/modules/i18n/ui/i18n";

function readEnabled(userId: string) {
  return offlineMarker().then((marker) => marker?.user === userId, () => false);
}

// Whether this device may be asked; null while it is being found out.
export function useOfflineOffer(userId: string, guest: boolean, demo: boolean, respectAnswer: boolean) {
  const [show, setShow] = useState<boolean | null>(null);
  useSubscription(() => {
    const supported = offlineSupported();
    if (!supported) {
      setShow(false);
      return () => {};
    }
    return observeOfflineRead(readEnabled(userId), (enabled) => {
      const facts = { supported, nativeApp: !!nativeApp(), guest, demo, enabled };
      setShow(respectAnswer ? shouldOfferOffline({ ...facts, stored: readOfferAnswer(), now: Date.now() }) : offlineOfferPossible(facts));
    });
  }, [userId, guest, demo, respectAnswer]);
  return show;
}

export function OfflineOfferPanel({
  userId,
  workspaceId,
  onStart,
  onAnswered,
  headingId,
}: {
  userId: string;
  workspaceId: string;
  // "Offline nutzen" was pressed here.
  onStart?: () => void;
  onAnswered?: (answer: "enabled" | "later" | "never") => void;
  headingId?: string;
}) {
  const t = useT();
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const answer = (value: "enabled" | "later" | "never") => {
    saveOfferAnswer(value);
    onAnswered?.(value);
  };
  const enable = async () => {
    onStart?.();
    setBusy(true);
    setMessage("");
    try {
      const result = await enableOffline(userId, workspaceId, (n, total) => setProgress([n, total]));
      const pages = (await offlineMarker())?.pages ?? result.fetched;
      setMessage(refreshProblem(t, result.status, true) ?? t(`${pages} Seiten auf diesem Gerät offline verfügbar.`, `${pages} pages available offline on this device.`));
      setDone(true);
      answer("enabled");
    } catch (error) {
      setMessage(isStorageRefusal(error) ? storageText(t) : errorMessage(error) || t("Offline-Nutzung konnte nicht eingeschaltet werden.", "Offline use could not be switched on."));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };
  return (
    <div>
      <p className="leading-prose" id={headingId ? `${headingId}-text` : undefined}>
        {t(
          "Offline-Nutzung ist auf jedem Gerät zuerst aus. Eingeschaltet speichert K-Note die App (einmal je Version, etwa 60 MB) und die Seiten dieses Arbeitsbereichs auf diesem Gerät, damit du sie ohne Verbindung öffnen kannst; Einträge in Datenbanken lassen sich auch offline ändern und werden nachgereicht, sobald du wieder online bist. Solange K-Note geöffnet ist, bleibt die Kopie aktuell.",
          "Offline use starts switched off on every device. Switched on, K-Note stores the app (once per version, about 60 MB) and this workspace's pages on this device, so you can open them without a connection; database records can be changed offline too and are sent once you are back online. While K-Note is open, the copy stays current.",
        )}
      </p>
      <p className="muted small leading-prose">
        {t(
          "Nur auf eigenen Geräten einschalten: Die Kopie bleibt bis zum Abmelden oder Ausschalten. Ändern kannst du das jederzeit unter Einstellungen → Offline & Geräte.",
          "Only switch it on for your own devices: the copy stays until you sign out or turn it off. You can change this at any time under Settings → Offline & devices.",
        )}{" "}
        <a href={settingsHash({ area: "settings", section: "devices", anchor: "offline" })}>{t("Zu den Einstellungen", "To the settings")}</a>
      </p>
      {progress && (
        <div className="import-sources-progress flex items-center gap-fixed-10 text-muted-foreground" role="status">
          <progress max={progress[1] || 1} value={progress[0]} />
          <span>{`${t("Wird gespeichert …", "Saving …")} ${progress[0]} ${t("von", "of")} ${progress[1]}`}</span>
        </div>
      )}
      {message && (
        <p className="leading-prose font-semibold" role="status">
          {message}
        </p>
      )}
      {!done && (
        <div className="no-select mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-2">
          <button type="button" className="button primary inline-flex items-center gap-1.5" disabled={busy} onClick={enable}>
            <CloudArrowDown size={16} aria-hidden /> {t("Offline nutzen", "Use offline")}
          </button>
          <button type="button" className="button inline-flex items-center gap-1.5" disabled={busy} onClick={() => answer("later")}>
            {t("Später", "Later")}
          </button>
          <button type="button" className="text-button" disabled={busy} onClick={() => answer("never")}>
            {t("Nicht mehr fragen", "Don't ask again")}
          </button>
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
  const show = useOfflineOffer(userId, guest, demo, !request);
  const [ready, setReady] = useState(request);
  const [closed, setClosed] = useState(false);
  // A moment after the workspace is there, not over its first paint.
  useTimeout(() => setReady(true), request ? null : 2500);
  const close = () => {
    setClosed(true);
    onClosed?.();
  };
  // Switched on elsewhere meanwhile (Settings → Offline & devices): nothing
  // left to ask. Switched on here, the card shows its progress and outcome.
  const own = useRef(false);
  useWindowListener(OFFLINE_CHANGED, async () => {
    if (request || own.current) return;
    if ((await readEnabled(userId)) && !own.current) setClosed(true);
  });
  // Asked for where it cannot be (a guest, the demo, no offline support).
  // The parent's state changes after this render, not during it.
  useTimeout(() => onClosed?.(), request && show === false ? 0 : null);
  if (!show || !ready || closed) return null;
  return (
    <section
      className="position-fixed right-[max(1rem,var(--safe-right,0rem))] bottom-[max(1rem,var(--safe-bottom,0rem))] z-60 max-h-[calc(100vh-2rem)] w-[min(26.25rem,calc(100vw-2rem))] overflow-auto rounded-[0.75rem] border border-border bg-background px-4 py-3.5 text-md-plus shadow-raised [&>:last-child>p:first-child]:mt-2"
      aria-labelledby="offline-offer-title"
    >
      <div className="flex items-center gap-2">
        <CloudArrowDown size={20} weight="duotone" aria-hidden className="flex-none text-primary" />
        <h2 id="offline-offer-title" className="m-0 flex-1 text-lg">{t("Auf diesem Gerät auch offline arbeiten?", "Work offline on this device too?")}</h2>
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
          <X size={16} className="flex-none text-primary" />
        </button>
      </div>
      {request && (
        <p className="mt-2 mb-0 mx-0 font-semibold">
          {t(
            "„Offline verfügbar“ braucht die Offline-Nutzung auf diesem Gerät. Schalte sie ein, dann behält K-Note die Seite hier.",
            "“Available offline” needs offline use on this device. Switch it on and K-Note keeps the page here.",
          )}
        </p>
      )}
      <OfflineOfferPanel
        userId={userId}
        workspaceId={workspaceId}
        onStart={() => { own.current = true; }}
        onAnswered={(answer) => {
          // After switching on the outcome stays a moment.
          if (answer === "enabled") {
            onEnabled?.();
            window.setTimeout(close, 5000);
          } else close();
        }}
      />
    </section>
  );
}
