"use client";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useSubscription } from "@/modules/ui/ui/effects";
import { errorMessage } from "@/modules/platform/error-message";
import { displayDateTime } from "@/modules/shared/display-date";
import { useCallback, useState } from "react";
import { Copy, EnvelopeSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { recordPart } from "@/modules/databases/record-context-client";

type Thread = {
  ticket: { email: string | null; created_at: number; url: string | null } | null;
  messages: { id: string; author_name: string; body: string; created_at: number; team: boolean }[];
};

// The customer conversation of a record that came in through a form with
// the customer portal: shown only when there is one.
export default function TicketThread({
  pageId,
  rowId,
  editable,
  onError,
}: {
  pageId: string;
  rowId: string;
  editable: boolean;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [thread, setThread] = useState<Thread | null>(null),
    [body, setBody] = useState(""),
    [busy, setBusy] = useState(false),
    [copied, setCopied] = useState(false);
  const load = useCallback(() => api<Thread>(`/api/ticket-thread?page=${pageId}&row=${rowId}`), [pageId, rowId]);
  // The first load comes with the record view's other parts.
  const initial = useCallback(() => recordPart(pageId, rowId, "ticketThread", load), [pageId, rowId, load]);
  useAbortableTask(initial, { onSuccess: setThread, onError: () => setThread(null) });
  // Customer replies show up while the record is open.
  useSubscription(() => {
    let live = true;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        load().then(
          (result) => { if (live) setThread(result); },
          () => { if (live) setThread(null); },
        );
      }
    }, 30_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [load]);
  if (!thread?.ticket) return null;
  const date = (at: number) =>
    displayDateTime(new Date(at));
  return (
    <section className="settings-section" aria-label={t("Kundenanfrage", "Customer request")}>
      <h3>{t("Kundenanfrage", "Customer request")}</h3>
      <p className="muted mb-3 flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
        {thread.ticket.email ? (
          <>
            <EnvelopeSimple aria-hidden /> {thread.ticket.email}
          </>
        ) : (
          t("Ohne E-Mail-Adresse – die Antwort sieht die Person über ihren Link.", "No e-mail address – the person sees replies through their link.")
        )}
        {thread.ticket.url && (
          <button
            type="button"
            className="text-button inline-flex items-center gap-1"
            onClick={async () => {
              await navigator.clipboard.writeText(thread.ticket!.url!);
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            }}
          >
            <Copy aria-hidden /> {copied ? t("Link kopiert", "Link copied") : t("Kundenlink kopieren", "Copy customer link")}
          </button>
        )}
      </p>
      <ol className="ticket-messages mx-0 mt-0 mb-3.5 display-grid list-none gap-2.5 p-0">
        {thread.messages.map((m) => (
          <li key={m.id} className={m.team ? "team border-transparent bg-blue-light max-w-[88%] rounded-[0.75rem] border px-3.5 py-2.5 [justify-self:end]" : "customer border-border bg-background max-w-[88%] rounded-[0.75rem] border px-3.5 py-2.5"}>
            <div className="mb-1 flex items-baseline gap-2.5 text-sm-plus">
              <strong>{m.team ? m.author_name : t("Kunde", "Customer")}</strong>
              <time className="text-muted-foreground" dateTime={new Date(m.created_at).toISOString()}>{date(m.created_at)}</time>
            </div>
            <p className="m-0 whitespace-pre-wrap wrap-anywhere">{m.body}</p>
          </li>
        ))}
      </ol>
      {thread.messages.length === 0 && (
        <p className="muted">{t("Noch keine Nachrichten.", "No messages yet.")}</p>
      )}
      {editable && (
        <form
          className="display-grid gap-2 [.row-detail_&]:flex"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!body.trim()) return;
            setBusy(true);
            try {
              setThread(await api<Thread>("/api/command", { action: "ticket.reply", pageId, rowId, body }));
              setBody("");
            } catch (error) {
              onError(errorMessage(error) ?? "");
            } finally {
              setBusy(false);
            }
          }}
        >
          <textarea
            className="w-full resize-y"
            aria-label={t("Antwort an den Kunden", "Reply to the customer")}
            placeholder={
              thread.ticket.email
                ? t("Antwort an den Kunden – geht per E-Mail raus", "Reply to the customer – sent by e-mail")
                : t("Antwort an den Kunden", "Reply to the customer")
            }
            value={body}
            maxLength={5000}
            rows={3}
            disabled={busy}
            onChange={(e) => setBody(e.target.value)}
          />
          <button className="button primary [justify-self:start]" disabled={busy || !body.trim()}>
            {busy ? t("Wird gesendet …", "Sending …") : t("Antworten", "Reply")}
          </button>
        </form>
      )}
    </section>
  );
}
