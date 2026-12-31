"use client";
// The entries of "Verlinkt von", "Nicht verlinkte Erwähnungen" and
// "Verwandte Seiten" – below pages, in records and as blocks – as the person
// chose to see them (#2011, lib/discovery-lists.ts): one list, or groups by
// space or database that fold, each with its count.
import { useId, type ReactNode } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { groupDiscovery, type DiscoverySource } from "@/lib/discovery-lists";
import { groupFolded, toggleGroupFold, useDiscoveryLists, useGroupFolds } from "@/lib/discovery-lists-client";

export type DiscoveryPlace = { space?: { id: string; name: string }; rowId?: string; pageTitle?: string; pageId?: string; id?: string };
// A record is in its database (its page), a page in none.
const sourceOf = (item: DiscoveryPlace): DiscoverySource => ({
  space: item.space,
  database: item.rowId ? { id: item.pageId ?? item.id ?? "", name: item.pageTitle ?? "" } : undefined,
});

export function DiscoveryGroups<T extends DiscoveryPlace>({ list, items, children }: { list: "related" | "backlinks" | "mentions"; items: T[]; children: (items: T[], grouped: "none" | "space" | "database") => ReactNode }) {
  const t = useT();
  const id = useId();
  const { group } = useDiscoveryLists();
  useGroupFolds();
  if (group === "none") return children(items, group);
  return (
    <div className="discovery-groups">
      {groupDiscovery(items, group, sourceOf).map((g) => {
        const folded = groupFolded(list, g.key);
        const name = g.name || (g.key ? t("Ohne Titel", "Untitled") : t("Seiten", "Pages"));
        const body = `${id}-${g.key || "pages"}`;
        return (
          <div key={g.key} role="group" aria-label={name} className={`discovery-group${folded ? " collapsed" : ""}`}>
            <button type="button" className="related-pages-toggle" aria-expanded={!folded} aria-controls={body} onClick={() => toggleGroupFold(list, g.key)}>
              <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
              <span className="discovery-group-name">{name}</span> <span className="related-pages-count">· {g.items.length}</span>
            </button>
            <div id={body} className="discovery-group-body" hidden={folded}>
              {children(g.items, group)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
