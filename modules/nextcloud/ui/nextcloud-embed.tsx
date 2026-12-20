"use client";
// Nextcloud embeds (#1274, modules/nextcloud/nextcloud.ts, modules/nextcloud/nextcloud-links.ts): a
// public share link of a Nextcloud server the administrators listed. The
// document stores a card with the link (div[data-nextcloud-embed],
// modules/document-model/document-schema.ts); here it shows the file's name, "Load from
// Nextcloud", "Open in Nextcloud" and a note that loading fetches the file
// from that server. Only a click (or the person's "always load", never on
// published pages, exports or print, never for a share with a password)
// makes this server fetch it; then it shows in Flowplan's own viewers: the
// PDF's pages, the picture, the Office preview, the text. A share with a
// password asks for it on the card; the password goes with that one load
// and is not kept. No frame of Nextcloud.
import { z } from "zod";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { createRoot, type Root } from "react-dom/client";
import { ArrowSquareOut, Cloud, File, FileDoc, FileImage, FilePdf, FileText, LockSimple, X } from "@phosphor-icons/react";
import { LocaleProvider, useT } from "@/modules/i18n/ui/i18n";
import { PdfInline } from "@/modules/ui/ui/pdf-loader";
import { openOffice } from "@/modules/viewers/ui/office-viewer";
import { api } from "@/modules/ui/ui/ui";
import { sizeText } from "@/modules/shared/size-text";
import { nextcloudShareOf, storedNextcloudShare } from "@/modules/nextcloud/nextcloud-links";
import { rememberNextcloud, rememberedNextcloud, setNextcloudConsent, useNextcloudConsent, type NextcloudOpened, type NextcloudContext } from "@/modules/nextcloud/nextcloud-consent";
import type { Locale } from "@/modules/i18n/i18n";
// This module loads only where a Nextcloud embed shows
// (modules/nextcloud/ui/nextcloud-embed-lazy.tsx): the document's bundle does not
// carry the card and its viewers.

type Failure = { code: string; message: string };
type State = { status: "idle" } | { status: "loading" } | { status: "password"; wrong: boolean } | { status: "failed"; failure: Failure } | { status: "ready"; file: NextcloudOpened };

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};
const keyOf = (src: string, context: NextcloudContext) => `${context.shareToken || ""}|${context.pageId || ""}|${context.rowId || ""}|${src}`;

// The person's "always load" from a card: saved for every device.
async function chooseAlways(on: boolean) {
  setNextcloudConsent({ always: on });
  try {
    await api("/api/command", { action: "profile.nextcloudEmbedsAuto", nextcloudEmbedsAuto: on });
  } catch {
    setNextcloudConsent({ always: !on });
  }
}

function FileIcon({ view, size = 26 }: { view?: NextcloudOpened["view"]; size?: number }) {
  const Icon = view === "pdf" ? FilePdf : view === "image" ? FileImage : view === "office" ? FileDoc : view === "text" ? FileText : view === "other" ? File : Cloud;
  return <Icon size={size} weight="duotone" />;
}

// A loaded text file: the first part of it.
function TextView({ src }: { src: string }) {
  const t = useT();
  const [text, setText] = useState<string | null>(null);
  const loadText = useCallback(async (signal: AbortSignal) => {
    const response = await fetch(src, { credentials: "same-origin", signal });
    return response.ok ? (await response.text()).slice(0, 100_000) : "";
  }, [src]);
  useAbortableTask(loadText, { onSuccess: setText, onError: () => setText("") });
  if (text === null) return <p className="nextcloud-embed-wait">{t("Wird geladen …", "Loading …")}</p>;
  return <pre className="nextcloud-embed-text">{text}</pre>;
}

export function NextcloudEmbed({ src, title, context, published = false }: { src: string; title?: string; context: NextcloudContext; published?: boolean }) {
  const t = useT();
  const consent = useNextcloudConsent();
  const share = storedNextcloudShare(src);
  const key = keyOf(src, context);
  const [state, setState] = useState<State>(() => {
    const kept = rememberedNextcloud(key);
    return kept ? { status: "ready", file: kept } : { status: "idle" };
  });
  const [password, setPassword] = useState("");
  const tried = useRef(false);
  // Known in the app: a server no longer listed shows as a link card.
  const off = !!consent.servers && !nextcloudShareOf(src, consent.servers);
  const where = host(src);

  const messages = new Map(Object.entries({
    off: t("Nextcloud-Einbettungen von diesem Server sind hier nicht freigegeben.", "Nextcloud embeds from this server are not allowed here."),
    missing: t("Die Freigabe gibt es nicht mehr: abgelaufen oder entfernt.", "The share no longer exists: it expired or was removed."),
    "no-download": t("Diese Freigabe erlaubt kein Herunterladen.", "This share does not allow downloads."),
    folder: t("Das ist ein Ordner. Flowplan zeigt einzelne Dateien; verlinke eine Datei daraus.", "This is a folder. Flowplan shows single files; link a file inside it."),
  }));
  const load = async (withPassword = "") => {
    if (!share) return;
    setState({ status: "loading" });
    try {
      const response = await fetch(context.shareToken ? `/api/share/${encodeURIComponent(context.shareToken)}/nextcloud` : "/api/nextcloud", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: src,
          password: withPassword || undefined,
          pageId: context.shareToken ? undefined : context.pageId,
          rowId: context.shareToken ? undefined : context.rowId,
        }),
      });
      const payload = await response.json();
      if (response.ok) {
        const file = z.object({
          src: z.string().nullable(),
          name: z.string(),
          size: z.number(),
          mime: z.string(),
          view: z.enum(["pdf", "image", "office", "text", "other"]),
        }).parse(payload);
        rememberNextcloud(key, file);
        setPassword("");
        return setState({ status: "ready", file });
      }
      const body = z.object({ error: z.string().optional(), code: z.string().optional() }).parse(payload);
      if (body.code === "password" || body.code === "wrong-password") return setState({ status: "password", wrong: body.code === "wrong-password" });
      const code = body.code || "failed";
      setState({ status: "failed", failure: { code, message: messages.get(code) || body.error || t("Nextcloud hat nicht geantwortet. Versuche es später noch einmal.", "Nextcloud did not answer. Try again later.") } });
    } catch {
      setState({ status: "failed", failure: { code: "failed", message: t("Nextcloud hat nicht geantwortet. Versuche es später noch einmal.", "Nextcloud did not answer. Try again later.") } });
    }
  };
  // "Always load": once, in the app only, never on published pages.
  const current = useLiveRef({ load, status: state.status });
  const autoLoad = useCallback(async () => {
    if (tried.current || off || published || !consent.always || !consent.account || current.current?.status !== "idle") return;
    tried.current = true;
    await current.current.load();
  }, [off, published, consent.always, consent.account, current]);
  useAbortableTask(autoLoad, { onError: console.error });
  if (!share) return null;

  const openLink = (
    <a className="consent-embed-open" href={src} target="_blank" rel="noopener noreferrer">
      <ArrowSquareOut size={14} /> {t("In Nextcloud öffnen", "Open in Nextcloud")}
    </a>
  );
  const name = (state.status === "ready" ? state.file.name : "") || title || share.file || t("Nextcloud-Freigabe", "Nextcloud share");

  if (state.status === "ready" && !off) {
    const file = state.file;
    const close = () => {
      rememberNextcloud(key, null);
      setState({ status: "idle" });
    };
    return (
      <div className="consent-embed-live nextcloud-embed-live" data-view={file.view}>
        <div className="consent-embed-bar">
          <FileIcon view={file.view} size={16} />
          <span>{file.name}</span>
          <small className="nextcloud-embed-meta">
            {sizeText(file.size)} · {file.mime}
          </small>
          {openLink}
          <button type="button" className="nextcloud-embed-close" onClick={close} aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")}>
            <X size={14} />
          </button>
        </div>
        {file.src && file.view === "pdf" ? (
          <PdfInline src={file.src} title={file.name} />
        ) : file.src && file.view === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="nextcloud-embed-image" src={file.src} alt={file.name} />
        ) : file.src && file.view === "office" ? (
          <div className="nextcloud-embed-office">
            <button type="button" className="consent-embed-load" onClick={() => openOffice(file.src!, file.name)}>
              {t("Vorschau öffnen", "Open preview")}
            </button>
          </div>
        ) : file.src && file.view === "text" ? (
          <TextView src={file.src} />
        ) : (
          <p className="nextcloud-embed-wait">{t("Diese Art von Datei kann Flowplan nicht anzeigen. Öffne sie in Nextcloud.", "Flowplan cannot show this kind of file. Open it in Nextcloud.")}</p>
        )}
      </div>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (password) return load(password);
  };
  return (
    <div className="consent-embed-card nextcloud-embed-card" data-off={off || undefined} data-state={state.status}>
      <span className="consent-embed-icon" aria-hidden>
        {state.status === "password" ? <LockSimple size={26} weight="duotone" /> : <Cloud size={26} weight="duotone" />}
      </span>
      <div className="consent-embed-text">
        <strong>{name}</strong>
        <a className="consent-embed-url" href={src} target="_blank" rel="noopener noreferrer">
          {src.replace(/^https:\/\//, "")}
        </a>
        <small className="consent-embed-note" role={state.status === "failed" ? "alert" : undefined}>
          {off
            ? t("Nextcloud-Einbettungen von diesem Server sind hier nicht freigegeben.", "Nextcloud embeds from this server are not allowed here.")
            : state.status === "failed"
              ? state.failure.message
              : state.status === "password"
                ? state.wrong
                  ? t("Das Passwort stimmt nicht.", "The password is wrong.")
                  : t("Diese Freigabe ist mit einem Passwort geschützt.", "This share is protected by a password.")
                : t(`Beim Laden holt Flowplan die Datei von ${where}.`, `Loading this makes Flowplan fetch the file from ${where}.`)}
        </small>
      </div>
      <div className="consent-embed-actions">
        {!off && state.status === "password" && (
          // POST to the no-script endpoint, never a GET with the password in the
          // address if scripts fail (tests/password-forms.test.ts).
          <form method="post" action="/api/auth/no-script" className="nextcloud-embed-password" onSubmit={submit}>
            <input
              type="password"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              aria-label={t("Passwort der Freigabe", "Password of the share")}
              placeholder={t("Passwort der Freigabe", "Password of the share")}
              aria-invalid={state.wrong || undefined}
            />
            <button type="submit" className="consent-embed-load" disabled={!password}>
              {t("Mit Nextcloud laden", "Load from Nextcloud")}
            </button>
          </form>
        )}
        {!off && state.status !== "password" && !(state.status === "failed" && state.failure.code === "missing") && (
          <button type="button" className="consent-embed-load" disabled={state.status === "loading"} onClick={() => load()}>
            {state.status === "loading" ? t("Wird geladen …", "Loading …") : t("Mit Nextcloud laden", "Load from Nextcloud")}
          </button>
        )}
        {openLink}
        {!off && consent.account && !published && state.status !== "password" && (
          <label className="checkbox-label consent-embed-always">
            <input type="checkbox" checked={consent.always} onChange={(e) => chooseAlways(e.currentTarget.checked)} />
            <span>{t("Nextcloud-Einbettungen immer laden", "Always load Nextcloud embeds")}</span>
          </label>
        )}
      </div>
    </div>
  );
}

// Read-only documents and published pages (modules/documents/ui/read-only-document.tsx):
// each stored card becomes the interactive one. `published`: never loads
// on its own.
const mountedRoots = new Map<HTMLElement, Root>();
export function mountNextcloudEmbeds(root: ParentNode, locale: Locale, context: NextcloudContext, published: boolean): () => void {
  for (const element of root.querySelectorAll<HTMLElement>("div.nextcloud-embed[data-nextcloud-embed]")) {
    const src = element.dataset.nextcloudEmbed || "";
    if (!storedNextcloudShare(src)) continue;
    const title = element.dataset.title || "";
    let mounted = mountedRoots.get(element);
    if (!mounted) {
      element.textContent = "";
      mounted = createRoot(element);
      mountedRoots.set(element, mounted);
    }
    mounted.render(
      <LocaleProvider locale={locale}>
        <NextcloudEmbed src={src} title={title} context={context} published={published} />
      </LocaleProvider>,
    );
  }
  return () => {
    setTimeout(() => {
      for (const [element, mounted] of mountedRoots)
        if (!element.isConnected) {
          mountedRoots.delete(element);
          mounted.unmount();
        }
    });
  };
}

export default NextcloudEmbed;
