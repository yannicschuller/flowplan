"use client";
// The comment box of a record (#450) with "Intern" / "Antwort an
// Anfragende" above it (#1093, modules/capture/requester-mail.ts): a reply goes out by
// e-mail to the record's requester(s). Offered only when an inbound address
// into this database has replies on, the record has a requester address and
// this person may edit the record; "Intern" is always the default. Without
// outgoing mail on the instance the choice shows, but can't be taken; the
// same when none of the record's addresses wrote in yet (replies go only to
// known addresses unless an owner allowed others).
import { useCallback, useState } from "react";
import { EnvelopeSimple, LockSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";
import { PageCommentField } from "./page-comment-field";

// Replying: the comment field is ringed in the reply colour.
const REPLYING = [
  "[&_textarea]:rounded-[0.5rem] [&_textarea]:outline-2 [&_textarea]:outline-offset-2 [&_textarea]:outline-blue-light",
  "[&_.page-comment-form]:rounded-[0.5rem] [&_.page-comment-form]:outline-2 [&_.page-comment-form]:outline-offset-2 [&_.page-comment-form]:outline-blue-light",
].join(" ");
type Status = { enabled: boolean; requesters: string[]; recipients?: string[]; mayReply: boolean; mail: boolean; field?: string | null };

export function RecordCommentBox({
  pageId,
  rowId,
  act,
  refreshKey,
}: {
  pageId: string;
  rowId: string;
  act: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
  // Changes when the record changes: its requester may have changed.
  refreshKey: string | number;
}) {
  const t = useT();
  const [status, setStatus] = useState<Status | null>(null);
  const [reply, setReply] = useState(false);
  // refreshKey: asked again when the record changed (its requester may have).
  const loadStatus = useCallback(
    (signal: AbortSignal) => api<Status>(`/api/pages/${pageId}/rows/${rowId}/requester?v=${encodeURIComponent(String(refreshKey))}`, undefined, {}, signal),
    [pageId, rowId, refreshKey],
  );
  useAbortableTask(loadStatus, { onSuccess: setStatus, onError: () => setStatus(null) });
  const offered = !!status?.enabled && status.mayReply && status.requesters.length > 0;
  const recipients = status?.recipients ?? [];
  const blocked = status?.requesters.filter((a) => !recipients.includes(a)) ?? [];
  const replying = offered && status!.mail && recipients.length > 0 && reply;
  const noMail = t("Dafür braucht die Instanz den E-Mail-Versand (SMTP) und INBOUND_MAIL_DOMAIN.", "This needs outgoing mail (SMTP) and INBOUND_MAIL_DOMAIN on the instance.");
  const unknown = t(
    "Diese Adresse hat noch nicht an den E-Mail-Eingang geschrieben – Antworten gehen nur an bekannte Adressen.",
    "This address hasn't written to the inbound address yet – replies only go to known addresses.",
  );
  return (
    <div className={replying ? REPLYING : undefined}>
      {offered && (
        <div className="segmented record-comment-kind mx-0 mt-2.5 mb-1.5 [&>button]:inline-flex [&>button]:items-center [&>button]:gap-1.25 [&>button]:px-2.5 [&>button]:py-1 [&>button]:text-sm" role="group" aria-label={t("Art des Kommentars", "Kind of comment")}>
          <button type="button" aria-pressed={!replying} className={!replying ? "selected" : ""} onClick={() => setReply(false)}>
            <LockSimple aria-hidden /> {t("Intern", "Internal")}
          </button>
          <button
            type="button"
            aria-pressed={replying}
            className={replying ? "selected" : ""}
            disabled={!status!.mail || !recipients.length}
            title={!status!.mail ? noMail : !recipients.length ? unknown : undefined}
            onClick={() => setReply(true)}
          >
            <EnvelopeSimple aria-hidden /> {t("Antwort an Anfragende", "Reply to requester")}
          </button>
        </div>
      )}
      {replying && (
        <p className="record-comment-reply-note mx-0 mt-0 mb-1.5 text-sm text-secondary-text wrap-anywhere">
          {t(
            `Geht per E-Mail an ${recipients.join(", ")} – nur dieser Text und seine Anhänge, keine internen Notizen oder Eigenschaften. Lässt sich danach nicht mehr ändern.`,
            `Goes by e-mail to ${recipients.join(", ")} – only this text and its attachments, no internal notes or properties. Can't be changed afterwards.`,
          )}
          {blocked.length > 0 &&
            ` ${t(
              `Nicht an ${blocked.join(", ")}: hat noch nicht an den E-Mail-Eingang geschrieben.`,
              `Not to ${blocked.join(", ")}: hasn't written to the inbound address yet.`,
            )}`}
        </p>
      )}
      <PageCommentField
        key={`comment-${rowId}`}
        placeholder={replying ? t("Antwort an Anfragende schreiben …", "Write a reply to the requester …") : t("Kommentar schreiben …", "Write a comment …")}
        pageId={pageId}
        rowId={rowId}
        act={act}
        submitLabel={replying ? t("Per E-Mail senden", "Send by e-mail") : t("Senden", "Send")}
        extra={replying ? { kind: "external_reply" } : undefined}
      />
    </div>
  );
}
