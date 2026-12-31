"use client";
// What leads to a record: "Verknüpft von", "Auf Whiteboards", unlinked
// mentions and related pages – below its properties, or below its content
// when the person chose so (#2011, lib/discovery-lists.ts). A list the
// record's text shows as a block is not repeated here.
import { useEffect, useState } from "react";
import { useT } from "./i18n";
import { api } from "./ui";
import { DiscoveryGroups } from "./discovery-groups";
import { OnWhiteboards } from "./on-whiteboards";
import { RelatedPages } from "./related-pages";
import { UnlinkedMentions } from "./unlinked-mentions";
import { useDiscoveryPanels } from "@/lib/discovery-panels-prefs";
import { useDiscoveryLists, useDiscoveryListsSaved } from "@/lib/discovery-lists-client";
import { documentKey, useDocumentLinks } from "@/lib/page-layout-prefs-client";
import { pageLocationHash } from "@/lib/page-location";
import { recordPart } from "@/lib/record-context-client";
import type { Backlink } from "@/lib/relation-backlinks";

export function RecordLists({
  place,
  pageId,
  rowId,
  version,
  editable,
  relatedChoice,
  onRefresh,
  onError,
}: {
  // Where this one sits; only the chosen place shows the lists.
  place: "properties" | "bottom";
  pageId: string;
  rowId: string;
  version: number;
  editable: boolean;
  relatedChoice: boolean | null | undefined;
  onRefresh: () => void;
  onError: (message: string) => void;
}) {
  const shown = useDiscoveryPanels();
  const { records } = useDiscoveryLists();
  const { lists } = useDocumentLinks(documentKey(pageId, rowId));
  if (records !== place || (!shown.backlinks && !shown.mentions && !shown.related)) return null;
  const parts = (
    <>
      {shown.backlinks && !lists.has("backlinks") && <RelationBacklinks key={`backlinks-${rowId}-${version}`} pageId={pageId} rowId={rowId} />}
      {/* "Auf Whiteboards" (#1072): boards with a card or pin of the record. */}
      {shown.backlinks && <OnWhiteboards key={`boards-${rowId}`} pageId={pageId} rowId={rowId} />}
      {shown.mentions && !lists.has("mentions") && (
        <UnlinkedMentions
          key={`unlinked-${rowId}`}
          pageId={pageId}
          rowId={rowId}
          editable={editable}
          onOpen={(id, row) => {
            location.hash = pageLocationHash({ pageId: id, rowId: row });
          }}
          onLinked={onRefresh}
          onError={onError}
        />
      )}
      {shown.related && <RelatedPages key={`related-${rowId}`} pageId={pageId} rowId={rowId} fold={{ choice: relatedChoice }} />}
    </>
  );
  return place === "bottom" ? <div className="record-lists-bottom">{parts}</div> : parts;
}

// Incoming relations of a record and links in texts ("Verknüpft von").
function RelationBacklinks({ pageId, rowId }: { pageId: string; rowId: string }) {
  const t = useT();
  const [links, setLinks] = useState<Backlink[] | null>(null);
  const saved = useDiscoveryListsSaved();
  useEffect(() => {
    let active = true;
    recordPart(pageId, rowId, "backlinks", () => api<Backlink[]>(`/api/pages/${pageId}/rows/${rowId}/backlinks`))
      .then((result) => active && setLinks(result))
      .catch(() => active && setLinks([]));
    return () => {
      active = false;
    };
  }, [pageId, rowId, saved]);
  if (!links?.length) return null;
  return (
    <section className="row-backlinks" aria-label={t("Verknüpft von", "Linked from")}>
      <h3>{t("Verknüpft von", "Linked from")}</h3>
      <DiscoveryGroups list="backlinks" items={links}>
        {(items, grouped) => (
          <ul>
            {items.map((link) => (
              <li key={`${link.pageId}-${link.rowId || ""}-${link.field}`}>
                <a href={pageLocationHash({ pageId: link.pageId, rowId: link.rowId })}>{link.title}</a>
                <small className="muted">
                  {[grouped === "database" ? "" : link.pageTitle, link.field || t("im Text verlinkt", "linked in the text")].filter(Boolean).join(" · ")}
                </small>
              </li>
            ))}
          </ul>
        )}
      </DiscoveryGroups>
    </section>
  );
}
