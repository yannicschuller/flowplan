"use client";
// The round sign before a row of the message list when website icons are on
// (#1903): the initials at once, the website's icon in their place as soon
// as this Flowplan server has it (lib/mail-icons.ts).
import { useEffect, useSyncExternalStore } from "react";
import type { ListedEnvelope } from "@/lib/mail-app/inbox";
import { initialsOf, rowDomain, rowPerson } from "@/lib/mail-app/site-icons";
import { useMail } from "./use-mail";

export function RowAvatar({ envelope: e }: { envelope: ListedEnvelope }) {
  const { runtime, snapshot } = useMail();
  const folder = (snapshot.folders[e.account] ?? []).find((f) => f.path === e.folder) ?? null;
  const domain = snapshot.settings.iconAccounts.includes(e.account) ? rowDomain(e, folder) : null;
  const icons = runtime.siteIcons;
  useEffect(() => {
    if (domain) icons.want(domain);
  }, [icons, domain]);
  const icon = useSyncExternalStore(icons.subscribe, () => icons.get(domain), () => null);
  return (
    <span className="mail-row-avatar" data-icon={icon ? "" : undefined} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {icon ? <img src={icon} alt="" width={20} height={20} draggable={false} /> : initialsOf(rowPerson(e, folder))}
    </span>
  );
}
