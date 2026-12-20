"use client";
// Approvals of a workflow (docs/specs/workflows.md §8.7, §10.9): what is
// asked, of whom, and the decision – the approvers decide here with a
// comment (also on a phone; the notification opens this page). The first
// decision wins; a cancelled run says "no longer needed".
import { displayDateTime } from "@/modules/shared/display-date";
import { useInterval } from "@/modules/ui/ui/browser-effects";
import { usePanelQuery, useQuerySession } from "@/modules/ui/ui/query-boundary";
import { useId, useState } from "react";
import { Check, X } from "@phosphor-icons/react";
import type { WorkflowErrorHandler } from "./workflow-error-handler";
import { api } from "@/modules/ui/ui/ui";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import { type Approval, useStableT, type T } from "./model";
import { cn } from "@/modules/ui/cn";
import { FIELD, FIELD_LABEL } from "./styles";

const SECTION_TITLE = cn("mx-0 mt-3.5 mb-1.5 text-md font-demibold text-muted-foreground");
// A decision button: half the row each on a phone, a large target.
const DECIDE = cn("button wf-phone:min-h-11 wf-phone:flex-1 wf-phone:justify-center");

export function useApprovals(pageId: string, onError: WorkflowErrorHandler) {
  const session = useQuerySession();
  const { data, refetch } = usePanelQuery(["workflow.approvals", pageId], async (signal) => {
    try {
      return await api<{ approvals: Approval[] }>(`/api/workflows/${pageId}/approvals`, undefined, {}, signal);
    } catch (error) {
      if (!signal.aborted) onError(error);
      throw error;
    }
  });
  useInterval(() => {
    if (document.visibilityState === "visible") return refetch({ cancelRefetch: false });
  }, session ? 10_000 : null);
  return { approvals: data?.approvals ?? null, reload: refetch };
}

const decisionText = (a: Approval, t: T) =>
  a.decision === "approved"
    ? t("Genehmigt", "Approved")
    : a.decision === "rejected"
      ? t("Abgelehnt", "Rejected")
      : a.decision === "timeout"
        ? t("Frist abgelaufen", "Timed out")
        : a.decision === "cancelled"
          ? t("Nicht mehr nötig", "No longer needed")
          : t("Offen", "Open||task status");

export function ApprovalList({ approvals, onDecided, onOpenRun, onError }: { approvals: Approval[]; onDecided: () => void; onOpenRun: (runId: string) => void; onError: WorkflowErrorHandler }) {
  const t = useStableT();
  const mine = approvals.filter((a) => a.canDecide);
  const rest = approvals.filter((a) => !a.canDecide);
  return (
    <section className="mt-2.5 flex max-w-180 flex-col gap-2.5" aria-label={t("Freigaben", "Approvals")}>
      {!approvals.length && <p className="muted px-0 py-6">{t("Noch keine Freigaben.", "No approvals yet.")}</p>}
      {mine.length > 0 && <h2 className={SECTION_TITLE}>{t("Wartet auf dich", "Waiting for you")}</h2>}
      {mine.map((a) => (
        <ApprovalCard key={a.id} approval={a} onDecided={onDecided} onOpenRun={onOpenRun} onError={onError} />
      ))}
      {rest.length > 0 && mine.length > 0 && <h2 className={SECTION_TITLE}>{t("Weitere", "Others")}</h2>}
      {rest.map((a) => (
        <ApprovalCard key={a.id} approval={a} onDecided={onDecided} onOpenRun={onOpenRun} onError={onError} />
      ))}
    </section>
  );
}

function ApprovalCard({ approval: a, onDecided, onOpenRun, onError }: { approval: Approval; onDecided: () => void; onOpenRun: (runId: string) => void; onError: WorkflowErrorHandler }) {
  const t = useStableT();
  const id = useId();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const decide = async (decision: "approved" | "rejected") => {
    setBusy(true);
    try {
      await api("/api/command", { action: "workflow.approve", approvalId: a.id, decision, comment });
      onDecided();
    } catch (e) {
      onError(e);
      onDecided();
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className={cn("wf-approval flex flex-col gap-2 rounded-md border border-border bg-background px-3.5 py-3", a.canDecide && "open border-primary shadow-wf-ring")} aria-labelledby={`${id}-msg`}>
      <header className="flex flex-wrap items-center gap-2.5 text-sm-plus">
        <StatusBadge tone={a.decision === "approved" ? "ok" : a.decision === "rejected" || a.decision === "timeout" ? "error" : a.decision ? "off" : "info"}>{decisionText(a, t)}</StatusBadge>
        <span className="muted">
          {displayDateTime(a.createdAt)}
          {a.expiresAt && !a.decision ? t(` · Frist bis ${displayDateTime(a.expiresAt)}`, ` · deadline ${displayDateTime(a.expiresAt)}`) : ""}
        </span>
      </header>
      <p id={`${id}-msg`} className="m-0 text-lg whitespace-pre-wrap wrap-anywhere">
        {a.message || t("Bitte genehmigen oder ablehnen.", "Please approve or reject.")}
      </p>
      <p className="muted small">
        {t("Freigebende: ", "Approvers: ")}
        {a.approvers.map((p) => p.name).join(", ")}
        {a.decidedBy ? t(` · entschieden von ${a.decidedBy.name}`, ` · decided by ${a.decidedBy.name}`) : ""}
        {a.decidedAt ? ` · ${displayDateTime(a.decidedAt)}` : ""}
      </p>
      {a.comment && <blockquote className="m-0 border-s-3 border-s-border px-2.5 py-1.5 text-muted-foreground">{a.comment}</blockquote>}
      {a.canDecide && (
        <>
          <div className={FIELD}>
            <label className={FIELD_LABEL} htmlFor={`${id}-comment`}>
              {t("Kommentar (optional)", "Comment (optional)")}
            </label>
            <textarea id={`${id}-comment`} rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>
          <div className="no-select flex flex-wrap justify-end gap-2">
            <button type="button" className={DECIDE} disabled={busy} onClick={() => decide("rejected")}>
              <X /> {t("Ablehnen", "Reject")}
            </button>
            <button type="button" className={cn(DECIDE, "primary")} disabled={busy} onClick={() => decide("approved")}>
              <Check /> {t("Genehmigen", "Approve")}
            </button>
          </div>
          <p className="muted small">{t("Der Workflow läuft danach weiter als die Person, als die er läuft – nicht als du.", "The workflow then goes on as the person it runs as – not as you.")}</p>
        </>
      )}
      <button type="button" className="text-button self-start" onClick={() => onOpenRun(a.runId)}>
        {t("Lauf ansehen", "View the run")}
      </button>
    </article>
  );
}
