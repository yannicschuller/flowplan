"use client";
// "Auf Whiteboards" (#1072, modules/whiteboards/whiteboard-backlinks.ts): below a page and
// in a record's "Verknüpft von" area, the whiteboards that show a card or
// pin of it – only boards the reader may open. A click opens the board
// zoomed to the card, which lights up for a moment
// (modules/whiteboards/ui/board-extras.tsx). Shown with the backlinks
// (#1015: off when they are off), nothing while there is none.
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, PageIcon } from "@/modules/ui/ui/ui";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { pageLocationHash } from "@/modules/ui/page-location";
import { recordPart } from "@/modules/databases/record-context-client";
import type { BoardBacklink } from "@/modules/whiteboards/whiteboard-backlinks";

type Answer = { boards: BoardBacklink[] };

export function OnWhiteboards({ pageId, rowId }: { pageId: string; rowId?: string }) {
  const t = useT();
  const { data: boards = [] } = usePanelQuery(["whiteboard-backlinks", pageId, rowId], async (signal) => {
    const own = () => api<Answer>(rowId ? `/api/pages/${pageId}/rows/${rowId}/whiteboards` : `/api/pages/${pageId}/whiteboards`, undefined, {}, signal);
    const answer = await (rowId ? recordPart<Answer>(pageId, rowId, "whiteboards", own) : own());
    return Array.isArray(answer?.boards) ? answer.boards : [];
  });
  if (!boards.length) return null;
  const label = t("Auf Whiteboards", "On whiteboards");
  const href = (board: BoardBacklink) => pageLocationHash({ pageId: board.id, itemId: board.itemId });
  const count = (board: BoardBacklink) =>
    board.cards > 1 ? <small className="muted">{t(`${board.cards} Karten auf dem Board`, `${board.cards} cards on the board`)}</small> : null;
  // A record: a list like "Verknüpft von" above it.
  if (rowId)
    return (
      <section className="row-backlinks m-[theme(--spacing-fixed-12)_0] on-whiteboards" aria-label={label}>
        <h3>{label}</h3>
        <ul>
          {boards.map((board) => (
            <li key={board.id}>
              <PageIcon name={shownPageIcon(board.icon, "whiteboard")} size={14} />
              <a href={href(board)}>{board.title || t("Ohne Titel", "Untitled")}</a>
              {count(board)}
            </li>
          ))}
        </ul>
      </section>
    );
  // A page: buttons like "Verlinkt von" (modules/documents/ui/page-chrome.tsx).
  return (
    <>
      <h3>{label}</h3>
      {boards.map((board) => (
        <button key={board.id} onClick={() => (location.hash = href(board))}>
          <PageIcon name={shownPageIcon(board.icon, "whiteboard")} />
          {board.title || t("Ohne Titel", "Untitled")}
          {count(board)}
        </button>
      ))}
    </>
  );
}
