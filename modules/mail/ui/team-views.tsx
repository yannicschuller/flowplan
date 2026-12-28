"use client";
// The team inbox in the message list of a shared mailbox (#1442,
// modules/mail/mail-app/team-inbox.ts): the views Alle, Meine, Nicht zugewiesen,
// Offen, Wartet, Erledigt with their counts, and what a row shows (to whom
// it is assigned, its status). The conversation's panel is ./team-inbox.tsx.
import { useCallback, useState } from "react";
import type { ThreadRow } from "@/modules/mail/mail-app/inbox";
import { conversationKey, effectiveStatus, inTeamView, reopened, rootMessageId, TEAM_VIEWS, type TeamInbox, type TeamItem, type TeamView } from "@/modules/mail/mail-app/team-inbox";
import type { MailSharePerson } from "@/modules/mail/mail-shares";
import { useT } from "@/modules/i18n/ui/i18n";
import { Chip } from "@/modules/ui/ui/ui-kit";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { warnFailure } from "./runtime";

type T = (de: string, en: string) => string;

// Each row's conversation key (a hash of its root Message-ID), once known.
export function useConversationKeys(rows: ThreadRow[], on: boolean): Map<string, string> {
  const [keys, setKeys] = useState<Map<string, string>>(() => new Map());
  const hashKeys = useCallback(async () => {
    if (!on) return null;
    const found = new Map<string, string>();
    await Promise.all(
      rows.map(async (row) => {
        const root = rootMessageId(row.messages);
        const key = root && (await conversationKey(root));
        if (key) found.set(row.key, key);
      }),
    );
    return found;
  }, [rows, on]);
  useAbortableTask(hashKeys, {
    onSuccess: (found) => {
      if (found) setKeys(found);
    },
    onError: warnFailure("Mail: conversation keys not computed"),
  });
  return keys;
}

export const teamItemOf = (inbox: TeamInbox | undefined, keys: Map<string, string>, row: ThreadRow): TeamItem | undefined => {
  const key = keys.get(row.key);
  return key && inbox ? inbox.items[key] : undefined;
};

export const viewName = (view: TeamView, t: T) =>
  ({
    all: t("Alle", "All"),
    mine: t("Meine", "Mine"),
    unassigned: t("Nicht zugewiesen", "Unassigned"),
    open: t("Offen", "Open||status"),
    waiting: t("Wartet", "Waiting"),
    done: t("Erledigt", "Done||state"),
  })[view];

export const personName = (members: MailSharePerson[], userId: string, me: string, t: T) =>
  userId === me ? t("Du", "You") : members.find((m) => m.userId === userId)?.name || t("Ehemaliges Mitglied", "Former member");

export function TeamViews({ view, rows, inbox, keys, me, onView }: { view: TeamView; rows: ThreadRow[]; inbox: TeamInbox | undefined; keys: Map<string, string>; me: string; onView: (view: TeamView) => void }) {
  const t = useT();
  return (
    <div className="mail-team-views" role="group" aria-label={t("Team-Ansicht", "Team view")}>
      {TEAM_VIEWS.map((v) => {
        const count = v === "all" ? rows.length : rows.filter((r) => inTeamView(v, teamItemOf(inbox, keys, r), r.latest.date, me)).length;
        return (
          <Chip key={v} pressed={view === v} onClick={() => onView(v)}>
            {viewName(v, t)}
            {v !== "all" && count > 0 && <span className="mail-team-view-count"> {count}</span>}
          </Chip>
        );
      })}
    </div>
  );
}

// What a row of a shared mailbox shows: the person it is assigned to and,
// unless open, its status.
export function TeamBadge({ item, latest, members, me }: { item: TeamItem | undefined; latest: number; members: MailSharePerson[]; me: string }) {
  const t = useT();
  if (!item) return null;
  const status = effectiveStatus(item, latest);
  const parts: string[] = [];
  if (item.assignee) parts.push(personName(members, item.assignee, me, t));
  if (status !== "open") parts.push(viewName(status, t));
  else if (reopened(item, latest)) parts.push(t("Neue Antwort", "New reply"));
  if (!parts.length) return null;
  return (
    <span className="mail-row-team" data-status={status} data-mine={item.assignee === me ? "" : undefined}>
      <span className="sr-only">{t("Team: ", "Team: ")}</span>
      {parts.join(" · ")}
    </span>
  );
}
