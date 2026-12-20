"use client";
// The tools of a comment in the comments panel as a pill at its top-right
// corner, shown on hover and focus (always by touch): Reply, Reaction, Resolve
// and ⋯ (edit, delete, copy link …). The group (`group relative`) is the
// comment's own element.
import type { ReactNode } from "react";
import { ArrowBendUpLeft, Check, DotsThree } from "@phosphor-icons/react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { Reactions } from "@/modules/ui/ui/reactions";
import { useT } from "@/modules/i18n/ui/i18n";
import type { Reaction } from "@/modules/shared/types";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";

export const COMMENT_HOVER = "group relative -mx-1.5 rounded-control px-1.5 py-1 hover:bg-hover/40 focus-within:bg-hover/40";

export function CommentPill({
  onReply,
  reactions,
  resolve,
  more,
}: {
  onReply?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  reactions?: { list: Reaction[]; onToggle: (emoji: string, active: boolean) => void | Promise<CommandAnswer> };
  resolve?: { resolved: boolean; run: () => void };
  // The items of the ⋯ menu (Dropdown.Item …); none: no ⋯.
  more?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="absolute -top-2 right-0 z-10 flex items-center gap-0.5 rounded-control border border-border bg-background p-0.5 opacity-0 shadow-md group-hover:opacity-100 group-focus-within:opacity-100 hover-none:opacity-100 [&_.reactions]:m-0 [&_.reaction-add_.icon-button]:size-6">
      {onReply && (
        <button type="button" className="icon-button size-6" aria-label={t("Antworten", "Reply")} title={t("Antworten", "Reply")} onClick={onReply}>
          <ArrowBendUpLeft aria-hidden />
        </button>
      )}
      {reactions && <Reactions reactions={reactions.list} chips={false} onToggle={reactions.onToggle} />}
      {resolve && (
        <button
          type="button"
          className="icon-button size-6"
          aria-pressed={resolve.resolved}
          aria-label={resolve.resolved ? t("Wieder öffnen", "Reopen") : t("Als erledigt markieren", "Mark as resolved")}
          title={resolve.resolved ? t("Wieder öffnen", "Reopen") : t("Als erledigt markieren", "Mark as resolved")}
          onClick={resolve.run}
        >
          <Check aria-hidden />
        </button>
      )}
      {more && (
        <Dropdown.Root modal={false}>
          <Dropdown.Trigger className="icon-button size-6" aria-label={t("Weitere Aktionen", "More actions")} title={t("Weitere Aktionen", "More actions")}>
            <DotsThree weight="bold" aria-hidden />
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent className="dropdown" align="end" sideOffset={4} loop collisionPadding={safeCollisionPadding()}>
              {more}
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      )}
    </div>
  );
}
