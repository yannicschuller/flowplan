"use client";
// Content made offline (#370): the small mark beside a page that is not on
// the server yet (sidebar, lists), and the note on such a page – waiting
// for the connection, or refused by the server with the reason and what
// the person can do (try again, copy the text, save a file, discard).
import { CloudArrowUp, WarningCircle } from "@phosphor-icons/react";
import { useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { downloadBlob } from "@/modules/ui/ui/ui";
import { keptUpload } from "./offline-uploads";
import type { FailedChange } from "@/modules/offline/offline-create";

export function OfflineMark({ state }: { state: "pending" | "failed" }) {
  const t = useT();
  const label =
    state === "failed"
      ? t("Nicht synchronisiert – der Server hat abgelehnt", "Not synced – the server refused")
      : t("Noch nicht synchronisiert", "Not yet synced");
  const Icon = state === "failed" ? WarningCircle : CloudArrowUp;
  return (
    <span
      className={
        state === "failed"
          ? "offline-mark offline-mark-failed ms-1 inline-flex flex-none items-center text-offline-refused"
          : "offline-mark offline-mark-pending ms-1 inline-flex flex-none items-center text-muted-foreground"
      }
      title={label}
    >
      <Icon size={13} aria-hidden="true" weight={state === "failed" ? "fill" : "regular"} />
      <span className="sr-only">{label}</span>
    </span>
  );
}

// The note on such a page (a dashed box; solid and red once refused), its
// icon, and its row of buttons (no-select: the chrome rule of app/globals.css
// that the old class name, *-actions, matched). offline-page-note and failed
// stay as hooks of the browser specs.
const PENDING_NOTE =
  "offline-page-note mt-0 mb-3.5 flex items-start gap-2 rounded-md border border-dashed border-border px-3 py-2.25 text-md leading-[1.45] text-secondary-text";
const REFUSED_NOTE =
  "offline-page-note failed mt-0 mb-3.5 flex items-start gap-2 rounded-md border border-solid border-offline-refused-border bg-offline-refused-bg px-3 py-2.25 text-md leading-[1.45] text-secondary-text";
const NOTE_ICON = "mt-0.5 flex-none";
const REFUSED_ICON = "mt-0.5 flex-none text-offline-refused";
const ACTIONS = "no-select mt-2 flex flex-wrap gap-1.5";

// Plain text of the editor's HTML, for "Copy text".
function plainText(html: string) {
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    for (const block of doc.body.querySelectorAll("p, h1, h2, h3, h4, li, blockquote, pre, tr")) block.append("\n");
    return (doc.body.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
  } catch {
    return "";
  }
}

// On a page made offline: waiting (with the sending state), or failed.
export function OfflinePageNotice({
  state,
  reason,
  syncing,
  online,
  kind,
  html,
  onRetry,
  onDiscard,
}: {
  state: "pending" | "failed";
  reason?: string;
  syncing: boolean;
  online: boolean;
  kind: string;
  html: () => string;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  if (state === "pending")
    return (
      <p className={PENDING_NOTE} role="status">
        <CloudArrowUp size={16} aria-hidden="true" className={NOTE_ICON} />
        <span>
          {online && syncing
            ? t("Noch nicht synchronisiert – wird gerade übertragen …", "Not yet synced – being sent …")
            : t(
                "Noch nicht synchronisiert: Diese Seite gibt es bisher nur auf diesem Gerät. Sie wird erstellt, sobald die Verbindung zurück ist.",
                "Not yet synced: so far this page exists only on this device. It is created as soon as the connection is back.",
              )}
        </span>
      </p>
    );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plainText(html()));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className={REFUSED_NOTE} role="alert">
      <WarningCircle size={16} weight="fill" aria-hidden="true" className={REFUSED_ICON} />
      <div>
        <p className="m-0">
          {t("Diese Seite konnte nicht synchronisiert werden", "This page could not be synced")}
          {reason ? `: ${reason}` : "."}{" "}
          {t("Ihr Inhalt bleibt auf diesem Gerät, bis du es erneut versuchst oder sie verwirfst.", "Its content stays on this device until you try again or discard it.")}
        </p>
        <div className={ACTIONS}>
          <button type="button" className="button compact" onClick={onRetry}>
            {t("Erneut versuchen", "Try again")}
          </button>
          {kind === "document" && (
            <button type="button" className="button compact" onClick={copy}>
              {copied ? t("Kopiert", "Copied") : t("Text kopieren", "Copy text")}
            </button>
          )}
          <button type="button" className="button compact danger" onClick={onDiscard}>
            {t("Verwerfen", "Discard")}
          </button>
        </div>
      </div>
    </div>
  );
}

// Pictures and files of this page that could not be uploaded.
export function OfflineFailedUploads({
  failed,
  onRetry,
  onDiscard,
}: {
  failed: FailedChange[];
  onRetry: (fileId: string) => void;
  onDiscard: (fileId: string) => void;
}) {
  const t = useT();
  if (!failed.length) return null;
  return (
    <div className={REFUSED_NOTE} role="alert">
      <WarningCircle size={16} weight="fill" aria-hidden="true" className={REFUSED_ICON} />
      <ul className="m-0 display-grid list-none gap-2.5 p-0">
        {failed.map(({ change, reason }) =>
          change.kind === "upload" ? (
            <li key={change.fileId}>
              <p className="m-0">
                {t(`„${change.name}“ konnte nicht hochgeladen werden`, `“${change.name}” could not be uploaded`)}
                {reason ? `: ${reason}` : "."}
              </p>
              <div className={ACTIONS}>
                <button type="button" className="button compact" onClick={() => onRetry(change.fileId)}>
                  {t("Erneut versuchen", "Try again")}
                </button>
                <button
                  type="button"
                  className="button compact"
                  onClick={async () => {
                    const kept = await keptUpload(change.fileId);
                    if (kept) downloadBlob(kept.name, kept.blob);
                  }}
                >
                  {t("Datei speichern", "Save file")}
                </button>
                <button type="button" className="button compact danger" onClick={() => onDiscard(change.fileId)}>
                  {t("Verwerfen", "Discard")}
                </button>
              </div>
            </li>
          ) : null,
        )}
      </ul>
    </div>
  );
}
