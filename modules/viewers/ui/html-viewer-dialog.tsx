"use client";
// The HTML viewer (#398), opened by openHtml() through HtmlViewerHost
// (modules/viewers/ui/html-viewer.tsx) and loaded on first use. The file is shown
// as it is in an <iframe sandbox="">: an empty sandbox runs no scripts,
// sends no forms, opens no popups and never navigates the app, and the
// page has an origin of its own (never the app's). The preview route
// (modules/viewers/html-preview.ts) adds a policy that loads nothing from anywhere –
// external pictures, styles and fonts stay away, which the note says. No
// verdict on the file: it is shown inert, not judged. Larger files than
// the server's preview limit (FLOWPLAN_HTML_PREVIEW_MB) are only downloaded.
//
// "Run scripts" (for this opening only, unless remembered – see below): the frame is
// replaced by one with sandbox="allow-scripts" – never the same origin,
// top navigation, popups, forms or modals – that loads the preview with
// ?scripts=1, whose policy runs the file's inline scripts and still loads
// nothing from anywhere. The page's origin stays opaque: no access to the
// app, the session or its data. "Stop scripts" loads it inert again. The
// button is there only if the server allows it (FLOWPLAN_HTML_PREVIEW_SCRIPTS,
// told by the HEAD request's X-Flowplan-Preview-Scripts).
//
// "Bei dieser Datei immer zulassen" (#425, modules/viewers/html-scripts-trust.ts): the
// person's own files (/api/files/<id>, never shared links or published
// pages) can be remembered in their account – the viewer then starts with
// scripts running on all their devices, isolated just the same. The HEAD
// request says whether it is (X-Flowplan-Preview-Remembered, "yes"/"no";
// the header is missing where the box is not offered or scripts are off).
// The server keys it to the file's content: a changed file asks again.
// Unticking forgets it (scripts keep running for this opening).
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { errorMessage } from "@/modules/platform/error-message";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useCallback, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { DownloadSimple, FileHtml, Info, Play, Stop, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { HTML_PREVIEW_REMEMBERED_HEADER, HTML_PREVIEW_SCRIPTS_HEADER, htmlPreviewUrl } from "@/modules/files/html-files";
import { api } from "@/modules/ui/ui/ui";
import { useViewerDialog } from "@/modules/ui/ui/use-viewer-dialog";
import { cn } from "@/modules/ui/cn";
import { ViewerBar, ViewerDialog, ViewerMessage, ViewerNote, ViewerProblem, ViewerStage, previewProblem, type PreviewProblem } from "@/modules/ui/ui/viewer-parts";

type State = "loading" | "ready" | PreviewProblem;

// The id of one's own uploaded file (/api/files/<id>), else null.
const ownFileId = (src: string) => /\/api\/files\/([0-9a-f-]{36})(?:[?#]|$)/i.exec(src)?.[1] ?? null;

export default function HtmlViewerDialog({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  const t = useT();
  const [state, setState] = useState<State>("loading");
  const [scriptsAllowed, setScriptsAllowed] = useState(false);
  const [scripts, setScripts] = useState(false);
  // The box: offered (null = not), and whether it is ticked.
  const [always, setAlways] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const fileId = ownFileId(src);
  const name = title || "HTML";
  const preview = htmlPreviewUrl(src);

  // Asked first (HEAD): a file too large or gone gets a message here, not
  // an error page in the frame.
  const checkPreview = useCallback((signal: AbortSignal) =>
    fetch(preview, { method: "HEAD", credentials: "same-origin", signal }), [preview]);
  useAbortableTask(checkPreview, {
    onSuccess(response) {
      const allowed = response.ok && response.headers.get(HTML_PREVIEW_SCRIPTS_HEADER) === "allowed";
      setScriptsAllowed(allowed);
      const remembered = response.headers.get(HTML_PREVIEW_REMEMBERED_HEADER);
      const offered = allowed && !!fileId && (remembered === "yes" || remembered === "no");
      setAlways(offered ? remembered === "yes" : null);
      // Remembered with this content: scripts from the start.
      setScripts(offered && remembered === "yes");
      setState(response.ok ? "ready" : previewProblem(response.status));
    },
    onError: () => setState("failed"),
  });

  const remember = async (allow: boolean) => {
    if (!fileId) return;
    // Shown at once; undone if the server refuses.
    setSaving(true);
    setProblem("");
    setAlways(allow);
    if (allow) setScripts(true);
    try {
      await api("/api/command", { action: "profile.htmlScripts", fileId, allow });
    } catch (e) {
      setAlways(!allow);
      setProblem(errorMessage(e) || t("Konnte nicht gespeichert werden.", "Could not be saved."));
    } finally {
      setSaving(false);
    }
  };

  // Keys, focus in and back to the opener, the page held (#727).
  const dialog = useViewerDialog((event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") onClose();
  });
  // Keys pressed in the frame never reach this page: the page in it has an
  // origin of its own (#731). A click into the frame gives it the focus
  // (the window here hears "blur"): shown inert, nothing in it takes keys,
  // so the focus comes back to the dialog at once and Escape closes. With
  // scripts running, the page may want its keys (a field, a game): it
  // keeps them, and the note says how to get out.
  const scriptsRef = useLiveRef(scripts);
  const [inFrame, setInFrame] = useState(false);
  useSubscription(() => {
    let timer = 0;
    const blur = () => {
      clearTimeout(timer);
      // The frame is the active element only once the blur is through.
      timer = window.setTimeout(() => {
        const box = dialog.current;
        const active = document.activeElement;
        if (!box || !(active instanceof HTMLIFrameElement) || !box.contains(active)) return;
        if (scriptsRef.current) setInFrame(true);
        else box.focus({ preventScroll: true });
      });
    };
    const back = () => setInFrame(false);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", back);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", back);
    };
  }, [dialog, scriptsRef]);

  const download = (
    <a className="icon-button" href={src} download={name} aria-label={t("Herunterladen", "Download")} title={t("Original herunterladen", "Download the original")}>
      <DownloadSimple size={18} />
    </a>
  );
  return (
    // On the viewers' frame (viewer-parts.tsx; Tailwind, the fork, units U1
    // and U2). The page in the frame keeps its own look: a white sheet, as a
    // browser shows a page without a background of its own, in light and
    // dark mode. `html-viewer-frame` is kept as a hook for the tests, without styles.
    <ViewerDialog label={name} dialogRef={dialog}>
      <ViewerBar icon={<FileHtml size={20} aria-hidden />} name={name} format="HTML">
        {download}
        <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
          <X size={18} />
        </button>
      </ViewerBar>
      {/* On a short phone the note scrolls and the page keeps 8rem; the status text has a row of its own there, the controls below it. */}
      <ViewerNote div className={cn("overflow-y-auto max-sm:flex-wrap", scripts && "[&_svg]:text-primary")}>
        <Info size={16} aria-hidden />
        <span className="flex-1 min-w-0 max-sm:basis-[calc(100%-2rem)]" role="status">
          {scripts
            ? t("Skripte laufen abgeschottet, ohne Netzwerk.", "Scripts run isolated, without network.")
            : t("Skripte und externe Inhalte sind abgeschaltet.", "Scripts and external content are switched off.")}
          {always && state === "ready" && (
            <span>
              {" "}
              {t(
                "Für diese Datei immer zugelassen, auf all deinen Geräten – ändert sich die Datei, fragt K-Note erneut.",
                "Always allowed for this file, on all your devices – if the file changes, K-Note asks again.",
              )}
            </span>
          )}
          {!scripts && !always && scriptsAllowed && state === "ready" && (
            <span>
              {" "}
              {t(
                "Skripte ausführen lässt sie abgeschottet laufen: ohne Zugriff auf K-Note, deine Sitzung oder Daten, ohne Netzwerk, Pop-ups oder Weiterleitungen.",
                "Run scripts lets them run isolated: no access to K-Note, your session or data, no network, no pop-ups or redirects.",
              )}
            </span>
          )}
        </span>
        {inFrame && scripts && (
          // Focus in a frame running scripts (#731): its keys stay there.
          <span className="shrink-0 text-foreground font-medium" role="status">
            {t("Tasten gehen jetzt an die Vorschau – Esc schließt, sobald du daneben klickst.", "Keys go to the preview now – Esc closes once you click beside it.")}
          </span>
        )}
        {problem && (
          <span className="shrink-0 text-danger" role="alert">
            {problem}
          </span>
        )}
        {always !== null && scriptsAllowed && state === "ready" && (
          // "Bei dieser Datei immer zulassen" (#425): next to the button.
          <label className="inline-flex shrink-0 flex-row items-center gap-1.5 text-foreground cursor-pointer select-none" title={t("Nur für dich; ändert sich die Datei, fragt K-Note erneut.", "Only for you; if the file changes, K-Note asks again.")}>
            <input className="m-0" type="checkbox" checked={always} disabled={saving} onChange={(event) => remember(event.target.checked)} />
            {t("Bei dieser Datei immer zulassen", "Always allow for this file")}
          </label>
        )}
        {scriptsAllowed && state === "ready" && (
          <button type="button" className="button shrink-0 min-h-7.5 py-1 px-2.5 text-md" onClick={() => setScripts(!scripts)}>
            {scripts ? <Stop size={14} aria-hidden /> : <Play size={14} aria-hidden />}
            {scripts ? t("Skripte anhalten", "Stop scripts") : t("Skripte ausführen", "Run scripts")}
          </button>
        )}
      </ViewerNote>
      <ViewerStage className="flex min-h-32 p-4 max-sm:p-0">
        {state === "ready" &&
          (scripts ? (
            // Scripts only (see above); keyed, so the page starts afresh.
            <iframe
              key="scripts"
              className="html-viewer-frame flex-1 w-full min-w-0 h-full border border-border rounded-[0.5rem] bg-white scheme-light shadow-sheet max-sm:border-none max-sm:border-current max-sm:rounded-none max-sm:shadow-off"
              src={htmlPreviewUrl(src, true)}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              title={t(`Vorschau von ${name}`, `Preview of ${name}`)}
            />
          ) : (
            // An empty sandbox: everything off (see above).
            <iframe key="inert" className="html-viewer-frame flex-1 w-full min-w-0 h-full border border-border rounded-[0.5rem] bg-white scheme-light shadow-sheet max-sm:border-none max-sm:border-current max-sm:rounded-none max-sm:shadow-off" src={preview} sandbox="" referrerPolicy="no-referrer" title={t(`Vorschau von ${name}`, `Preview of ${name}`)} />
          ))}
        {state === "loading" && (
          <ViewerMessage role="status">{t("Vorschau wird geladen …", "Loading preview …")}</ViewerMessage>
        )}
        {state !== "loading" && state !== "ready" && <ViewerProblem problem={state} src={src} name={name} />}
      </ViewerStage>
    </ViewerDialog>
  );
}
