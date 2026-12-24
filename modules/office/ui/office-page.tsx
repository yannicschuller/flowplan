"use client";
// The page with the office editor (#1664, src/routes/office.$id.tsx): a slim bar and
// the editor in a frame. The token goes to the office server as WOPI wants
// it – in a form sent into the frame, never in an address of this page. Of
// the messages the editor sends only those of its own origin and frame are
// heard: that it is ready, and that somebody closed it.
import { useCallback, useRef, useState } from "react";
import { ArrowClockwise, FileDoc, FilePpt, FileXls, Warning, X } from "@phosphor-icons/react";
import { z } from "zod";
import { useT } from "@/modules/i18n/ui/i18n";
import { extensionOf } from "@/modules/files/file-kinds";
import { openOfficeFile } from "@/modules/office/office-calls";
import { useTimeout, useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { ViewerNote } from "@/modules/ui/ui/viewer-parts";

// The office server answers no later than this, or a hint says what to try.
const PATIENCE = 30_000;
// The token ends after ten hours; said this long before.
const ENDING = 15 * 60_000;
const FRAME = "flowplan-office-editor";

// What the editor says: an object, or the same as JSON.
const editorMessage = z.object({ MessageId: z.string(), Values: z.object({ Status: z.string().optional().catch(undefined) }).nullish().catch(null) });
function heardMessage(data: MessageEvent["data"]) {
  const text = z.string().safeParse(data);
  try {
    return editorMessage.safeParse(text.success ? JSON.parse(text.data) : data).data;
  } catch {
    return undefined;
  }
}

function FileIcon({ name }: { name: string }) {
  const extension = extensionOf(name);
  if (/^(xls|ods)/.test(extension)) return <FileXls size={20} aria-hidden />;
  return /^(ppt|odp)/.test(extension) ? <FilePpt size={20} aria-hidden /> : <FileDoc size={20} aria-hidden />;
}

async function openEditor(id: string) {
  const dark = document.documentElement.dataset.theme === "dark";
  const session = await openOfficeFile(id, dark);
  return { ...session, dark, warnIn: Math.max(0, session.ttl - Date.now() - ENDING) };
}
type Opened = Awaited<ReturnType<typeof openEditor>>;

// A tab opened from Flowplan closes; one that was not goes to the start.
function close() {
  window.close();
  setTimeout(() => location.assign("/"), 300);
}

export function OfficePage({ id }: { id: string }) {
  const t = useT();
  const [session, setSession] = useState<Opened | null>(null),
    [error, setError] = useState(""),
    [state, setState] = useState<"waiting" | "ready" | "slow">("waiting"),
    [ending, setEnding] = useState(false);
  const form = useRef<HTMLFormElement>(null),
    frame = useRef<HTMLIFrameElement>(null);

  const open = useCallback(() => openEditor(id), [id]);
  useAbortableTask(open, { onSuccess: setSession, onError: (e) => setError(e.message) });
  // The token goes into the frame as soon as both are there.
  useLayoutSync(() => {
    if (!session) return;
    document.title = session.name;
    form.current?.submit();
  }, [session]);
  useTimeout(() => setState("slow"), session && state === "waiting" ? PATIENCE : null);
  useTimeout(() => setEnding(true), session && !ending ? session.warnIn : null);
  useWindowListener("message", (event) => {
    if (!session || event.origin !== session.origin || event.source !== frame.current?.contentWindow) return;
    const message = heardMessage(event.data);
    if (message?.MessageId === "App_LoadingStatus") {
      setState("ready");
      // Collabora sends the rest of its messages only after this one.
      if (message.Values?.Status === "Frame_Ready")
        frame.current?.contentWindow?.postMessage(JSON.stringify({ MessageId: "Host_PostmessageReady", SendTime: Date.now(), Values: {} }), session.origin);
    } else if (message?.MessageId === "UI_Close") close();
  });

  return (
    <main data-window-view className="position-fixed inset-0 flex flex-col bg-background pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) text-foreground">
      <header
        data-window-bar
        className="flex min-h-[max(calc(2.75rem+var(--safe-top,0rem)),var(--desktop-room-top,0rem))] shrink-0 items-center gap-2 border-b border-b-border bg-background pt-(--safe-top) pr-[max(0.5rem,var(--desktop-room-right,0rem))] pl-[max(1rem,var(--desktop-inset,0rem))] [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
      >
        <FileIcon name={session?.name ?? ""} />
        <h1 className="m-0 min-w-0 truncate text-base font-medium" title={session?.name}>
          {session?.name ?? t("Office-Editor", "Office editor")}
        </h1>
        {session?.mode === "view" && <span className="shrink-0 text-sm text-muted-foreground">{t("Nur ansehen", "View only")}</span>}
        <button type="button" className="icon-button ml-auto" onClick={close} aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")}>
          <X size={18} aria-hidden />
        </button>
      </header>
      {ending && (
        <div role="alert">
          <ViewerNote div>
            <Warning size={16} aria-hidden />
            <span>{t("Diese Sitzung endet in wenigen Minuten. Speichere und lade die Seite neu, um weiterzuarbeiten.", "This session ends in a few minutes. Save and reload the page to go on working.")}</span>
            <button type="button" className="button compact ml-auto shrink-0" onClick={() => location.reload()}>
              <ArrowClockwise size={15} aria-hidden /> {t("Neu laden", "Reload")}
            </button>
          </ViewerNote>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        {session && (
          <>
            <form ref={form} action={session.action} method="post" target={FRAME} hidden>
              <input type="hidden" name="access_token" value={session.token} />
              <input type="hidden" name="access_token_ttl" value={session.ttl} />
              <input type="hidden" name="ui_theme" value={session.dark ? "dark" : "light"} />
            </form>
            {/* No way to navigate this page or to reach Flowplan's storage: the
                office server is another origin. */}
            <iframe
              ref={frame}
              name={FRAME}
              title={t(`Office-Editor: ${session.name}`, `Office editor: ${session.name}`)}
              className="office-page-frame w-full min-w-0 flex-1 border-0"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
              allow={`clipboard-read ${session.origin}; clipboard-write ${session.origin}; fullscreen ${session.origin}`}
              allowFullScreen
            />
          </>
        )}
        {!error && !session && (
          <p className="m-auto px-4 py-6 text-md text-muted-foreground" role="status">
            {t("Editor wird geladen …", "Loading the editor …")}
          </p>
        )}
        {error && (
          <div className="m-auto flex max-w-120 flex-col items-center gap-4 px-4 py-6 text-center text-secondary-text" role="alert">
            <p className="m-0">{error}</p>
            <button type="button" className="button" onClick={() => location.reload()}>
              <ArrowClockwise size={16} aria-hidden /> {t("Erneut versuchen", "Try again")}
            </button>
          </div>
        )}
      </div>
      {session && state === "slow" && (
        <div role="status">
          <ViewerNote>
            <Warning size={16} aria-hidden />
            <span>{t("Der Office-Server meldet sich nicht. Bleibt der Editor leer, lade die Seite neu oder sag deiner Administration Bescheid.", "The office server doesn't answer. If the editor stays empty, reload the page or tell your administrators.")}</span>
          </ViewerNote>
        </div>
      )}
    </main>
  );
}
