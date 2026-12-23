"use client";
// "Nicht gesendet" in the top bar (#1561): the pages whose changes are only
// on this device, with what each one waits for. Sent by
// components/unsent-sync.ts; nothing is shown for the moment a save takes.
import dynamic from "next/dynamic";
import { useState } from "react";
import { CloudArrowUp } from "@phosphor-icons/react";
import type { WaitingPage } from "@/lib/unsent";
import { useT } from "./i18n";
import { loadView } from "./view-fallback";

const UnsentPanel = dynamic(() => loadView(() => import("./unsent-panel"), { quiet: true }), { ssr: false });

export function UnsentNote({
  userId,
  waiting,
  online,
  titleOf,
  onOpen,
}: {
  userId: string;
  waiting: WaitingPage[];
  online: boolean;
  titleOf: (pageId: string) => string | undefined;
  onOpen: (pageId: string, rowId?: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const count = waiting.length;
  const label = count === 1 ? t("Änderungen auf 1 Seite nicht gesendet", "Changes on 1 page not sent") : t(`Änderungen auf ${count} Seiten nicht gesendet`, `Changes on ${count} pages not sent`);
  return (
    <>
      <span className="sr-only" role="status">
        {count ? label : ""}
      </span>
      {(count > 0 || open) && (
        <button type="button" className="icon-button unsent-note-button" aria-label={label} title={label} onClick={() => setOpen(true)}>
          <CloudArrowUp size={18} weight="bold" />
          <span aria-hidden="true">{count}</span>
        </button>
      )}
      {open && <UnsentPanel userId={userId} waiting={waiting} online={online} titleOf={titleOf} onOpen={onOpen} onClose={() => setOpen(false)} />}
    </>
  );
}
