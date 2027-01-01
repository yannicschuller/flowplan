"use client";
// Mails on their way (lib/mail-app/send-queue.ts). Once the undo time is
// over, "Wird gesendet …" stands on every page until the mail is through or
// did not go out; in Mail a large one shows how much of it has gone up.
import { useSyncExternalStore } from "react";
import type { RunningSend, UndoSendQueue } from "@/lib/mail-app/send-queue";
import { sizeText } from "@/lib/size-text";
import { tr } from "@/lib/locale-tag";
import { useT } from "../i18n";
import { dismissToast, showToast } from "../toast";
import { UploadBar } from "../upload-bar";
import type { SendJob } from "./runtime";

type Queue = Pick<UndoSendQueue<SendJob>, "running" | "watch">;

export function sayWhileSending(queue: Queue) {
  let toast: number | null = null;
  queue.watch(() => {
    const busy = queue.running().length > 0;
    if (busy === (toast !== null)) return;
    if (busy) toast = showToast({ text: tr("Wird gesendet …", "Sending …"), tone: "note", duration: 24 * 3_600_000 });
    else {
      // What was said about the mail meanwhile stays.
      dismissToast(toast!);
      toast = null;
    }
  });
}

// Smaller ones are through before a bar would say anything.
const LARGE = 1 << 20;
const NOTHING: readonly RunningSend<SendJob>[] = [];

export function SendingRows({ queue }: { queue: Queue }) {
  const t = useT();
  const running = useSyncExternalStore((changed) => queue.watch(changed), () => queue.running(), () => NOTHING);
  return running
    .filter((mail) => mail.total > LARGE)
    .map((mail) => {
      const text = t(`${sizeText(mail.done)} von ${sizeText(mail.total)}`, `${sizeText(mail.done)} of ${sizeText(mail.total)}`);
      return (
        <div key={mail.id} className="mail-sending">
          <span className="mail-sending-subject">{mail.job.message.subject || t("(ohne Betreff)", "(no subject)")}</span>
          <span className="muted">{text}</span>
          <UploadBar share={mail.done / mail.total} label={t("Wird gesendet …", "Sending …")} text={text} />
        </div>
      );
    });
}
