"use client";
// The linked records below a page (#2013), loaded once one of its relations
// shows them: a click opens the record over the page, as its chip among the
// page's properties does (components/page-property-links.tsx).
import { LinkedSubPages } from "./linked-sub-pages";
import type { RecordHost } from "./page-property-links";
import { RelatedRecord } from "./related-record";
import { useRelatedRecord } from "./use-related-record";
import type { LinkedSubPageGroup } from "@/lib/linked-sub-pages";
import { plainClick } from "@/lib/related-record";
import type { User } from "@/lib/types";

export function PageLinkedSubPages({ groups, records, members }: { groups: LinkedSubPageGroup[]; records: RecordHost; members: Pick<User, "id" | "name">[] }) {
  const related = useRelatedRecord();
  return (
    <>
      <LinkedSubPages
        groups={groups}
        place="page"
        level="h2"
        onOpen={(e, pageId, rowId) => {
          if (!plainClick(e)) return;
          e.preventDefault();
          related.open({ pageId, rowId }, e.currentTarget);
        }}
      />
      {related.target && (
        <RelatedRecord
          target={related.target}
          onClose={related.close}
          onOpenInDatabase={related.openInDatabase}
          onChanged={records.onChanged}
          onError={records.onError}
          userId={records.userId}
          members={members as User[]}
          pages={records.pages}
          ai={records.ai}
        />
      )}
    </>
  );
}
