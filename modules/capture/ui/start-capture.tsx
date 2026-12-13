"use client";
// The capture start screen (modules/shared/start-screen.ts "Beim Öffnen auf
// dem Handy: Schnellerfassung"): the quick capture shown at once instead of
// the workspace, which modules/app-shell/ui/start-gate.tsx decides on the
// device and loads in the background. Saving offline waits in the offline
// queue (modules/offline/ui/offline-queue.tsx), which the workspace sends later.
import { useCallback, useState, useSyncExternalStore } from "react";
import { Check } from "@phosphor-icons/react";
import { nativeRefresh } from "@/modules/ui/native-app";
import { AiProvider } from "@/modules/ui/ui/ai-context";
import { useT } from "@/modules/i18n/ui/i18n";
import { isQueueable, useOfflineQueue } from "@/modules/offline/ui/offline-queue";
import { QuickCapture, type CaptureCommand } from "./quick-capture";
import { WorkspaceThemeStyle } from "@/modules/appearance/ui/workspace-theme-style";
import { shownLook } from "@/modules/appearance/workspace-theme";
import { PersonalFontStyle } from "@/modules/appearance/ui/personal-font-style";
import { api, friendlyError, isTransient } from "@/modules/ui/ui/ui";
import type { Bootstrap } from "@/modules/shared/types";

function subscribeOnline(sync: () => void) {
  window.addEventListener("online", sync);
  window.addEventListener("offline", sync);
  return () => {
    window.removeEventListener("online", sync);
    window.removeEventListener("offline", sync);
  };
}

function focusButton(button: HTMLButtonElement | null) {
  button?.focus();
}

type StartCaptureProps = { initial: Bootstrap; onApp: () => void };

export function StartCapture(props: StartCaptureProps) {
  return <AccountCapture key={props.initial.user.id} {...props} />;
}

function AccountCapture({ initial, onApp }: StartCaptureProps) {
  const t = useT();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const [round, setRound] = useState(0);
  const [saved, setSaved] = useState<null | { offline: boolean }>(null);
  const [message, setMessage] = useState("");
  const notify = useCallback((text: string) => setMessage(text), []);
  const onSynced = useCallback(async () => undefined, []);
  const queue = useOfflineQueue({ userId: initial.user.id, onSynced, notify });
  const mutate = async (b: CaptureCommand) => {
    if (isQueueable(b) && !navigator.onLine) return queue.enqueue(b, []);
    try {
      return await api("/api/command", b);
    } catch (e) {
      // No answer: the record waits on this device like in the workspace.
      if (isQueueable(b) && isTransient(e)) return queue.enqueue(b, []);
      throw new Error(friendlyError(e));
    }
  };
  return (
    <AiProvider status={initial.ai || null} workspaceId={initial.workspace.id}>
      {/* The workspace's look and this person's typeface, as in the
          workspace (modules/app-shell/ui/workspace-app.tsx), which is not mounted
          while the capture start screen shows (#626). */}
      <WorkspaceThemeStyle look={shownLook(initial)} />
      <PersonalFontStyle font={initial.uiFont} />
      <main className="start-capture mx-auto min-h-dvh max-w-140 bg-background p-start-capture text-foreground" aria-labelledby="start-capture-title">
        <header className="mb-4 flex items-baseline justify-between gap-3">
          <h1 className="m-0 text-[1.375rem] leading-[1.2]" id="start-capture-title">{t("Erfassen", "Capture")}</h1>
          <span className="muted small overflow-hidden text-ellipsis whitespace-nowrap">{initial.workspace.name}</span>
        </header>
        {saved ? (
          <div>
            <p role="status" className="mt-2 mb-0 flex items-center gap-2 text-lg">
              <Check size={18} weight="bold" aria-hidden />{" "}
              {saved.offline
                ? t("Gespeichert auf diesem Gerät – wird erfasst, sobald die Verbindung zurück ist.", "Saved on this device – captured once the connection is back.")
                : t("Erfasst.", "Captured.")}
            </p>
            <div className="modal-actions">
              <button type="button" className="button min-h-11 flex-[1_1_0]" onClick={onApp}>
                {t("Zur App", "To the app")}
              </button>
              <button
                ref={focusButton}
                type="button"
                className="button primary min-h-11 flex-[1_1_0]"
                onClick={() => {
                  setSaved(null);
                  setMessage("");
                  setRound((n) => n + 1);
                }}
              >
                {t("Noch eins", "One more")}
              </button>
            </div>
          </div>
        ) : (
          <QuickCapture
            key={round}
            screen
            workspaceId={initial.workspace.id}
            online={online}
            mutate={mutate}
            onError={(error) => setMessage(friendlyError(error))}
            onClose={onApp}
            onSaved={(_pageId, _rowId, offline) => {
              setMessage("");
              setSaved({ offline });
              if (!offline) nativeRefresh();
            }}
          />
        )}
        {message && (
          <p className="error mt-3" role="alert">
            {message}
          </p>
        )}
      </main>
    </AiProvider>
  );
}
