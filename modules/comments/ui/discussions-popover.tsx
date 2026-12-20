"use client";
// The comments button of the top bar: with the panel closed it opens a small
// popover under the button – "Diskussionen", the last open comments of the
// page and "Alle anzeigen", which opens the panel at the right edge
// (modules/comments/ui/comment-hub.tsx). With the panel open the button
// closes it. A dot marks open comments.
import { useState } from "react";
import { Bell, ChatCircle } from "@phosphor-icons/react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { api, Avatar } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { pageLocationHash } from "@/modules/ui/page-location";
import { cn } from "@/modules/ui/cn";
import type { Comment } from "@/modules/shared/types";
import type { InlineThread } from "@/modules/document-model/inline-comment-types";
import { threadsUrl } from "./thread-feed";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";

const SHOWN = 3;
type Entry = { id: string; at: string; name: string; text: string; threadId?: string };

// The newest open comments of the page and of its text passages.
function RecentList({ pageId, comments, textComments, onSeeAll, close }: { pageId: string; comments: Comment[]; textComments: boolean; onSeeAll: () => void; close: () => void }) {
  const t = useT();
  const [threads, setThreads] = useState<InlineThread[] | null>(null);
  useAbortableTask(() => (textComments ? api<InlineThread[]>(threadsUrl(pageId)) : Promise.resolve<InlineThread[]>([])), {
    onSuccess: setThreads,
    onError: () => setThreads([]),
  });
  const entries: Entry[] = [
    ...comments.filter((c) => !c.row_id && !c.resolved && !c.removed).map((c) => ({ id: c.id, at: c.created_at, name: c.name, text: c.body })),
    ...(threads || []).filter((x) => !x.resolved).map((x) => ({ id: x.id, at: x.created_at, name: x.messages[0]?.name || t("Unbekannt", "Unknown"), text: x.messages[0]?.body || x.anchor.quote, threadId: x.id })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, SHOWN);
  return (
    <>
      {entries.map((entry) => (
        <Dropdown.Item
          key={entry.id}
          className="dropdown-item"
          onSelect={() => {
            if (entry.threadId) location.hash = pageLocationHash({ pageId, threadId: entry.threadId });
            else onSeeAll();
          }}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span className="flex-none [&_.avatar]:size-5 [&_.avatar]:text-[0.5rem]">
              <Avatar name={entry.name} small />
            </span>
            <strong className="flex-none font-semibold">{entry.name}</strong>
            <span className="min-w-0 flex-1 truncate text-secondary-text">{entry.text}</span>
          </span>
        </Dropdown.Item>
      ))}
      {!entries.length && threads !== null && <p className="muted m-0 px-2.5 py-2 text-sm">{t("Keine offenen Kommentare.", "No open comments.")}</p>}
      <Dropdown.Item className="dropdown-item mx-1 mt-1" onSelect={() => { close(); onSeeAll(); }}>
        <span className="block w-full rounded-control bg-hover py-0.5 text-center font-medium">{t("Alle anzeigen", "See all")}</span>
      </Dropdown.Item>
    </>
  );
}

export function DiscussionsButton({
  pageId,
  comments,
  textComments,
  active,
  openCount,
  className,
  onSeeAll,
  onClosePanel,
  following,
  onFollow,
}: {
  pageId: string;
  comments: Comment[];
  textComments: boolean;
  // The panel is open: a click closes it.
  active: boolean;
  openCount: number;
  className: string;
  onSeeAll: () => void;
  onClosePanel: () => void;
  // The page's bell: following it notifies about new comments.
  following?: boolean;
  onFollow?: (follow: boolean) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const label = openCount ? t(`Kommentare (${openCount})`, `Comments (${openCount})`) : t("Kommentare", "Comments");
  return (
    <Dropdown.Root modal={false} open={open && !active} onOpenChange={(next) => !active && setOpen(next)}>
      <Dropdown.Trigger
        className={cn(className, "relative")}
        title={t("Kommentare", "Comments")}
        aria-label={label}
        onClick={() => {
          if (active) onClosePanel();
        }}
        onKeyDown={(e) => {
          // Radix takes Enter and Space for its own toggle (and stops the click).
          if (!active || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          onClosePanel();
        }}
      >
        <ChatCircle size={20} />
        {openCount > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-destructive" aria-hidden />}
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent className="dropdown w-114 max-w-[calc(100vw-1rem)]" align="end" sideOffset={6} collisionPadding={safeCollisionPadding()} aria-label={t("Diskussionen", "Discussions")}>
          <div className="flex items-center justify-between px-2.5 pt-1.5 pb-1">
            <h2 className="m-0 text-md font-semibold">{t("Diskussionen", "Discussions")}</h2>
            {onFollow && following !== undefined && (
              <button
                type="button"
                className="icon-button"
                aria-pressed={following}
                aria-label={following ? t("Seite nicht mehr folgen", "Unfollow this page") : t("Seite folgen", "Follow this page")}
                title={following ? t("Seite nicht mehr folgen", "Unfollow this page") : t("Seite folgen", "Follow this page")}
                onClick={() => onFollow(!following)}
              >
                <Bell weight={following ? "fill" : "regular"} aria-hidden />
              </button>
            )}
          </div>
          <RecentList pageId={pageId} comments={comments} textComments={textComments} onSeeAll={onSeeAll} close={() => setOpen(false)} />
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
