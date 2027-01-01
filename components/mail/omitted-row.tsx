"use client";
// An attachment that did not come with a large mail (lib/mail/partial.ts):
// its row among the attachments (./mail-reader.tsx). A click on its name or
// on "Herunterladen" fetches it; after a moment the row shows how much is
// here, and its button gives up. Once here it is not fetched again while
// the mail is open.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DownloadSimple, X } from "@phosphor-icons/react";
import { attachmentView } from "@/lib/mail-app/attachment-view";
import type { OmittedAttachment } from "@/lib/mail/mime";
import { sizeText } from "@/lib/size-text";
import { useT } from "../i18n";
import { IconButton } from "../ui-kit";
import { UploadBar } from "../upload-bar";

export type LoadAttachment = (file: OmittedAttachment, options: { signal: AbortSignal; onProgress: (done: number, total: number) => void }) => Promise<Uint8Array>;

// Said only when it takes longer than this.
const WAIT_MS = 400;

export function OmittedRow({
  file,
  name,
  size,
  load,
  onError,
  opener,
  save,
}: {
  file: OmittedAttachment;
  name: string;
  size: string;
  load: LoadAttachment;
  onError: (error: unknown) => void;
  // The name as a button, which does something with the attachment's bytes.
  opener: (withBytes: (take: (bytes: Uint8Array) => unknown) => void) => ReactNode;
  save: (bytes: Uint8Array) => void;
}) {
  const t = useT();
  const [share, setShare] = useState<number | null>(null);
  const running = useRef<{ stop: AbortController; view: boolean } | null>(null);
  const bytes = useRef<Uint8Array | null>(null);
  // The mail was left: nothing opens any more, but a download still comes.
  useEffect(() => () => void (running.current?.view && running.current.stop.abort()), []);
  const fetchFor = async (take: (bytes: Uint8Array) => unknown, view: boolean) => {
    if (bytes.current) return void take(bytes.current);
    if (running.current) return;
    const mine = { stop: new AbortController(), view };
    running.current = mine;
    let now = 0,
      shown = false;
    const timer = setTimeout(() => {
      shown = true;
      if (running.current === mine) setShare(now);
    }, WAIT_MS);
    try {
      const got = await load(file, {
        signal: mine.stop.signal,
        onProgress: (done, total) => {
          now = total ? done / total : 0;
          if (shown && running.current === mine) setShare(now);
        },
      });
      bytes.current = got;
      await take(got);
    } catch (error) {
      if (!mine.stop.signal.aborted) onError(error);
    } finally {
      clearTimeout(timer);
      if (running.current === mine) {
        running.current = null;
        setShare(null);
      }
    }
  };
  const cancel = () => {
    running.current?.stop.abort();
    running.current = null;
    setShare(null);
  };
  const going = share !== null;
  const amount = going ? t(`${sizeText(share * file.size)} von ${sizeText(file.size)}`, `${sizeText(share * file.size)} of ${sizeText(file.size)}`) : size;
  const download = t(`${name} herunterladen`, `Download ${name}`);
  return (
    <li className="mail-attachment">
      {opener((take) => void fetchFor(take, !!attachmentView(file)))}
      <span className="muted">{amount}</span>
      {going && <UploadBar share={share} label={download} text={amount} />}
      <IconButton
        size="sm"
        label={going ? t("Abbrechen", "Cancel") : download}
        icon={going ? <X size={16} /> : <DownloadSimple size={16} />}
        onClick={going ? cancel : () => void fetchFor(save, false)}
      />
    </li>
  );
}
