"use client";
// Duplicating pages and spaces: the server makes the copy as a job
// (lib/copy-job.ts), so a large one outlasts a reverse proxy's patience and
// says how far it is, in a message or in the space's dialog
// (components/copy-progress.tsx). A small one is answered right away. The
// job's id is kept for this tab: after a reload its message is back.
import { flushOpenDocuments } from "@/lib/document-flush";
import { LOCALE_TAG, tr } from "@/lib/locale-tag";
import { busyToast } from "./busy-toast";
import { COPIES_KEPT } from "./duplicate-page";
import { cancelImport, ImportCancelled, waitForJob, type JobState, type JobStep } from "./import-client";
import { showToast } from "./toast";
import { api, ApiError, reportError } from "./ui";

type Command = Record<string, unknown>;
export type Copied = Record<string, unknown> & { cancelled?: true };
export type CopyStage = { job: string; share: number | null; step?: JobStep } & JobState;
type Watch = (stage: CopyStage) => void;
// What sends a command in the workspace (act() of components/workspace-app.tsx).
export type Act = (command: Command, retry?: () => void, options?: { send?: (command: Command) => Promise<Copied> }) => Promise<unknown>;

export async function sendCopy(command: Command, onStage: Watch): Promise<Copied> {
  const answer = await api<Copied>("/api/command?background=1", command);
  return typeof answer.job === "string" ? await follow(answer.job, onStage) : answer;
}

const followed = new Set<string>();
const kept = (): string[] => {
  try {
    const jobs: unknown = JSON.parse(sessionStorage.getItem(COPIES_KEPT) || "[]");
    return Array.isArray(jobs) ? jobs.filter((job) => typeof job === "string") : [];
  } catch {
    return [];
  }
};
const keep = (jobs: string[]) => {
  try {
    if (jobs.length) sessionStorage.setItem(COPIES_KEPT, JSON.stringify(jobs));
    else sessionStorage.removeItem(COPIES_KEPT);
  } catch {
    // Without storage a reload forgets the message, not the copy.
  }
};
async function follow(job: string, onStage: Watch): Promise<Copied> {
  followed.add(job);
  keep([...new Set([...kept(), job])]);
  try {
    return (await waitForJob(job, (share, step, state) => onStage({ job, share, step, ...state }))) as Copied;
  } catch (error) {
    if (error instanceof ImportCancelled) return { cancelled: true };
    throw said(error as Error & { code?: number });
  } finally {
    keep(kept().filter((other) => other !== job));
  }
}
// As the command's own answer would have said it.
function said(error: Error & { code?: number }) {
  if (error.message === "network") return new Error(tr("Keine Verbindung zum Server.", "No connection to the server."));
  if (!error.code) return error;
  return new ApiError(error.code >= 500 ? tr("Auf dem Server ist etwas schiefgelaufen. Bitte erneut versuchen.", "Something went wrong on the server. Try again.") : error.message, error.code);
}

// "312 of 1,240 pages", then the files, then saving.
export function copyStepText({ step }: Pick<CopyStage, "step">): string | undefined {
  if (!step) return undefined;
  const [done, total] = [step.done, step.total].map((n) => n.toLocaleString(LOCALE_TAG));
  if (step.phase === "write") return step.done ? tr(`${done} von ${total} Seiten gespeichert`, `${done} of ${total} pages saved`) : tr("Wird gespeichert …", "Saving …");
  if (step.total < 2) return undefined;
  return step.phase === "files" ? tr(`${done} von ${total} Dateien`, `${done} of ${total} files`) : tr(`${done} von ${total} Seiten`, `${done} of ${total} pages`);
}

async function withCopyToast(work: (onStage: Watch) => Promise<Copied | null>): Promise<Copied | null> {
  const toast = busyToast(tr("Wird dupliziert …", "Duplicating …"));
  let stopping = false;
  const show = (stage: CopyStage) => {
    const cancelling = stopping || stage.cancelling;
    toast.update({
      text: cancelling ? tr("Wird abgebrochen …", "Cancelling …") : tr("Wird dupliziert …", "Duplicating …"),
      detail: cancelling ? undefined : copyStepText(stage),
      action: stage.cancellable && !cancelling ? { label: tr("Abbrechen", "Cancel"), keeps: true, run: () => void stop(stage) } : undefined,
      // It may run for minutes: other messages only cover it.
      stays: true,
    });
  };
  const stop = async (stage: CopyStage) => {
    stopping = true;
    show(stage);
    try {
      // False: it writes already, and is done in a moment.
      if (await cancelImport(stage.job)) return;
    } catch (error) {
      reportError(error);
    }
    stopping = false;
  };
  try {
    const copied = await work(show);
    toast.end();
    if (copied?.cancelled) showToast({ text: tr("Duplizieren abgebrochen.", "Duplicating cancelled."), tone: "note" });
    return copied;
  } finally {
    toast.end();
  }
}

// Sends the command through `act` and shows a message while it runs. null:
// it failed, and `act` said so.
export const copyWithToast = (command: Command, act: Act) =>
  withCopyToast(async (onStage) => {
    // The server copies what is stored: the last words typed go first.
    await flushOpenDocuments();
    return (await act(command, undefined, { send: (b) => sendCopy(b, onStage) })) as Copied | null;
  });

// After a reload: the copies this tab was waiting for. One the server no
// longer knows (ended long ago, or someone else signed in) is left alone.
export function followKeptCopies(onDone: () => void) {
  for (const job of kept().filter((id) => !followed.has(id)))
    void withCopyToast((onStage) => follow(job, onStage)).then(
      (copied) => {
        if (copied?.cancelled) return;
        onDone();
        showToast({ text: tr("Kopie erstellt.", "Copy created.") });
      },
      (error) => {
        if (error instanceof ApiError) reportError(error);
      },
    );
}
