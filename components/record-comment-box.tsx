"use client";
// The comment box of a record (#450) with "Intern" / "Antwort an
// Anfragende" above it (#1093, lib/requester-mail.ts): a reply goes out by
// e-mail to the record's requester(s). Offered only when an inbound address
// into this database has replies on, the record has a requester address and
// this person may edit the record; "Intern" is always the default. Without
// outgoing mail on the instance the choice shows, but can't be taken; the
// same when none of the record's addresses wrote in yet (replies go only to
// known addresses unless an owner allowed others).
import { useEffect, useState } from "react";
import { EnvelopeSimple, LockSimple } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { api } from "./ui";
import { PageCommentField } from "./page-comment-field";

type Status = { enabled: boolean; requesters: string[]; recipients?: string[]; mayReply: boolean; mail: boolean; field?: string | null };

export function RecordCommentBox({
  pageId,
  rowId,
  act,
  refreshKey,
}: {
  pageId: string;
  rowId: string;
  act: (body: Record<string, unknown>) => Promise<unknown>;
  // Changes when the record changes: its requester may have changed.
  refreshKey: string | number;
}) {
  const t = useT();
  const [status, setStatus] = useState<Status | null>(null);
  const [reply, setReply] = useState(false);
  useEffect(() => {
    let live = true;
    api<Status>(`/api/pages/${pageId}/rows/${rowId}/requester`)
      .then((s) => live && setStatus(s))
      .catch(() => live && setStatus(null));
    return () => {
      live = false;
    };
  }, [pageId, rowId, refreshKey]);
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
    <div className={`record-comment-box${replying ? " replying" : ""}`}>
      {offered && (
        <div className="segmented record-comment-kind" role="group" aria-label={t("Art des Kommentars", "Kind of comment")}>
          <button type="button" aria-pressed={!replying} className={!replying ? "selected" : ""} onClick={() => setReply(false)}>
            <LockSimple aria-hidden /> {t("Intern", "Internal")}
          </button>
          <button
            type="button"
            aria-pressed={replying}
            className={replying ? "selected" : ""}
            disabled={!status!.mail || !recipients.length}
            onClick={() => setReply(true)}
          >
            <EnvelopeSimple aria-hidden /> {t("Antwort an Anfragende", "Reply to requester")}
          </button>
        </div>
      )}
      {offered && !(status!.mail && recipients.length > 0) && <p className="record-comment-reply-note">{status!.mail ? unknown : noMail}</p>}
      {replying && (
        <p className="record-comment-reply-note">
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
