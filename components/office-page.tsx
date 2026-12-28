"use client";
// The page with the office editor (#1664, app/office/[id]): a slim bar and
// the editor in a frame. The token goes to the office server as WOPI wants
// it – in a form sent into the frame, never in an address of this page. Of
// the messages the editor sends only those of its own origin and frame are
// heard: that it is ready, and that somebody closed it.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowClockwise, FileDoc, FilePpt, FileXls, Warning, X } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { extensionOf } from "@/lib/file-kinds";
import { openOfficeFile } from "@/lib/office-client";
import { officeWayBack } from "@/lib/office-edit";
import type { OfficeSession } from "@/lib/office-sessions";
import "@/app/office-edit.css";

// The office server answers no later than this, or a hint says what to try.
const PATIENCE = 30_000;
// The token ends after ten hours; said this long before.
const ENDING = 15 * 60_000;
const FRAME = "flowplan-office-editor";

const iconOf = (name: string) => (/^(xls|ods)/.test(extensionOf(name)) ? FileXls : /^(ppt|odp)/.test(extensionOf(name)) ? FilePpt : FileDoc);

export function OfficePage({ id }: { id: string }) {
  const t = useT();
  const [session, setSession] = useState<OfficeSession | null>(null),
    [error, setError] = useState(""),
    [state, setState] = useState<"waiting" | "ready" | "slow">("waiting"),
    [ending, setEnding] = useState(false);
  const form = useRef<HTMLFormElement>(null),
    frame = useRef<HTMLIFrameElement>(null);
  const dark = typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";

  useEffect(() => {
    let left = false;
    openOfficeFile(id, document.documentElement.dataset.theme === "dark")
      .then((opened) => !left && setSession(opened))
      .catch((e) => !left && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      left = true;
    };
  }, [id]);
  useEffect(() => {
    if (!session) return;
    document.title = session.name;
    form.current?.submit();
    const slow = setTimeout(() => setState((s) => (s === "waiting" ? "slow" : s)), PATIENCE);
    const end = setTimeout(() => setEnding(true), Math.max(0, session.ttl - Date.now() - ENDING));
    return () => {
      clearTimeout(slow);
      clearTimeout(end);
    };
  }, [session]);

  // A tab opened from Flowplan closes. A window that stays (the phone apps
  // have only the one) goes back to the place the file was opened from, or to
  // the start; in place of the editor, so that back does not open it again.
  const close = useCallback(() => {
    window.close();
    setTimeout(() => location.replace(officeWayBack(location.hash)), 300);
  }, []);
  useEffect(() => {
    if (!session) return;
    const heard = (event: MessageEvent) => {
      if (event.origin !== session.origin || event.source !== frame.current?.contentWindow) return;
      let message: { MessageId?: unknown; Values?: { Status?: unknown } | null };
      try {
        message = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (message?.MessageId === "App_LoadingStatus") {
        setState("ready");
        // Collabora sends the rest of its messages only after this one.
        if (message.Values?.Status === "Frame_Ready")
          frame.current?.contentWindow?.postMessage(JSON.stringify({ MessageId: "Host_PostmessageReady", SendTime: Date.now(), Values: {} }), session.origin);
      } else if (message?.MessageId === "UI_Close") close();
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, [session, close]);

  const Icon = iconOf(session?.name ?? "");
  return (
    <main className="office-page-view">
      <header className="office-page-bar">
        <Icon size={20} aria-hidden />
        <h1 title={session?.name}>{session?.name ?? t("Office-Editor", "Office editor")}</h1>
        {session?.mode === "view" && <span className="office-page-mode">{t("Nur lesen", "Read only")}</span>}
        <button type="button" className="icon-button" onClick={close} aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")}>
          <X size={18} aria-hidden />
        </button>
      </header>
      {ending && (
        <p className="office-page-note" role="alert">
          <Warning size={16} aria-hidden />
          <span>{t("Diese Sitzung endet in wenigen Minuten. Speichere und lade die Seite neu, um weiterzuarbeiten.", "This session ends in a few minutes. Save and reload the page to go on working.")}</span>
          <button type="button" className="button compact" onClick={() => location.reload()}>
            <ArrowClockwise size={15} aria-hidden /> {t("Neu laden", "Reload")}
          </button>
        </p>
      )}
      <div className="office-page-stage">
        {session && (
          <>
            <form ref={form} action={session.action} method="post" target={FRAME} hidden>
              <input type="hidden" name="access_token" value={session.token} />
              <input type="hidden" name="access_token_ttl" value={session.ttl} />
              <input type="hidden" name="ui_theme" value={dark ? "dark" : "light"} />
            </form>
            {/* No way to navigate this page or to reach Flowplan's storage: the
                office server is another origin. */}
            <iframe
              ref={frame}
              name={FRAME}
              title={t(`Office-Editor: ${session.name}`, `Office editor: ${session.name}`)}
              className="office-page-frame"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
              allow={`clipboard-read ${session.origin}; clipboard-write ${session.origin}; fullscreen ${session.origin}`}
              allowFullScreen
            />
          </>
        )}
        {!error && !session && (
          <p className="office-page-message" role="status">
            {t("Editor wird geladen …", "Loading the editor …")}
          </p>
        )}
        {error && (
          <div className="office-page-message" role="alert">
            <p>{error}</p>
            <button type="button" className="button" onClick={() => location.reload()}>
              <ArrowClockwise size={16} aria-hidden /> {t("Erneut versuchen", "Try again")}
            </button>
          </div>
        )}
      </div>
      {session && state === "slow" && (
        <p className="office-page-note" role="status">
          <Warning size={16} aria-hidden />
          <span>{t("Der Office-Server meldet sich nicht. Bleibt der Editor leer, lade die Seite neu oder sag deiner Administration Bescheid.", "The office server doesn't answer. If the editor stays empty, reload the page or tell your administrators.")}</span>
        </p>
      )}
    </main>
  );
}
