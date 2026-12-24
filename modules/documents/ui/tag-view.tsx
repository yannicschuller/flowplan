"use client";
// "Tags" (#tags, issue #70): the workspace's tags with how many pages carry
// each, and – for a tag (#tags/<id>, a click on a tag chip) – the pages with
// it, newest change first, narrowed by further tags or a few words. Only
// pages one may read appear (the bootstrap's page list and tag links).
// Records of databases whose multi-select has the tags as options (#79)
// come from GET /api/tags (the server applies the record permissions).
//
// Who manages a tag changes its colour and icon here too (#948, "Farbe und
// Symbol", modules/documents/ui/tag-look-dialog.tsx, loaded when it opens).
//
// Tags named as paths ("Health/Skin/Eczema", #1045, modules/shared/tag-paths.ts) show
// as a tree: each below its parent, by its last segment, the counts with
// the tags below; a tag's list holds the pages and records of those too.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useState, useMemo } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { GearSix, MagnifyingGlass, Rows, Smiley, Tag as TagIcon } from "@phosphor-icons/react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, PageIcon } from "@/modules/ui/ui/ui";
import { EmptyState } from "@/modules/ui/ui/ui-kit";
import { pageLocationHash } from "@/modules/ui/page-location";
import { TagChip } from "./tag-picker";
import { ScopeBadge } from "./meta-scope";
import { TagSymbol } from "@/modules/document-model/ui/tag-symbol";
import { loadView } from "@/modules/ui/ui/view-fallback";
import type { PageTag } from "@/modules/document-model/page-properties";
import { foldName } from "@/modules/shared/fold-name";
import { tagCredits, tagIdsWithin, tagTree, type TagTreeNode } from "@/modules/shared/tag-paths";
import type { Bootstrap, Page } from "@/modules/shared/types";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";

const TagLookDialog = dynamic(() => loadView(() => import("./tag-look-dialog")), { ssr: false });

const goToHash = (hash: string) => {
  location.hash = hash;
};
const tagOfHash = () => /^#tags\/([0-9a-f-]{36})$/.exec(location.hash)?.[1] ?? null;

type TaggedRecord = { page_id: string; row_id: string; title: string; icon: string; database: string; space_id: string; updated_at: string; tags: string[] };
type Listing = { tags: { id: string; records?: number; recordsWithin?: number }[]; records?: TaggedRecord[] };

export function TagView({
  boot,
  pages,
  onOpen,
  act,
}: {
  boot: Bootstrap;
  pages: Page[];
  onOpen: (pageId: string) => void;
  onError?: (cause: unknown) => void;
  // Runs a command and loads the workspace again (colour and icon, #948).
  act?: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
}) {
  const t = useT();
  const taxonomy = boot.taxonomy;
  const [look, setLook] = useState(false);
  const [selected, setSelected] = useState<string | null>(null),
    [also, setAlso] = useState<string[]>([]),
    [filter, setFilter] = useState(""),
    // A tag is one id (#136); on request also the same-named tags of the
    // other spaces.
    [sameName, setSameName] = useState(false);
  useSubscription(() => {
    const follow = () => {
      setSelected(tagOfHash());
      setAlso([]);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  const links = useMemo(() => taxonomy?.links ?? {}, [taxonomy]);
  // Records with tags: counts for the cloud, the records of the chosen tag.
  const [listing, setListing] = useState<Listing | null>(null);
  const loadListing = useCallback(() => {
    const path = selected ? `/api/tags/${selected}` : "/api/tags";
    return api<Listing>(`${path}?workspace=${boot.workspace.id}${selected && sameName ? "&sameName=1" : ""}`);
  }, [selected, boot.workspace.id, sameName]);
  const [taxonomyRound, setTaxonomyRound] = useState({ taxonomy, round: 0 });
  if (taxonomyRound.taxonomy !== taxonomy) setTaxonomyRound({ taxonomy, round: taxonomyRound.round + 1 });
  useAbortableTask(loadListing, { reload: taxonomyRound.round, onSuccess: setListing, onError: () => setListing(null) });
  const tags = useMemo(() => taxonomy?.tags ?? [], [taxonomy]);
  // With the tags below each (#1045): a page or record counts once.
  const recordCounts = new Map((listing?.tags ?? []).map((x) => [x.id, x.recordsWithin ?? x.records ?? 0]));
  const counts = (() => {
    const live = new Set(pages.map((p) => p.id));
    const credited = tagCredits(tags);
    const map = new Map<string, number>();
    for (const [pageId, ids] of Object.entries(links))
      if (live.has(pageId)) for (const id of new Set(ids.flatMap((x) => credited.get(x) ?? [x]))) map.set(id, (map.get(id) || 0) + 1);
    return map;
  })();
  const tree = useMemo(() => tagTree(tags), [tags]);
  const branches = tags.some((x) => x.name.includes("/"));
  // The ids a tag stands for: itself and the tags below it.
  const within = useMemo(() => new Map(tags.map((x) => [x.id, new Set(tagIdsWithin(tags, x))])), [tags]);
  const tag = tags.find((x) => x.id === selected);
  const namesakes = tag ? tags.filter((x) => x.id !== tag.id && foldName(x.name) === foldName(tag.name)) : [];
  const tagIds = useMemo(() => tag ? [tag.id, ...(sameName ? tags.filter((x) => x.id !== tag.id && foldName(x.name) === foldName(tag.name)).map((x) => x.id) : [])] : [], [tag, tags, sameName]);
  const spaceName = (id: string) => boot.spaces.find((s) => s.id === id)?.name ?? "";
  const tagged = useMemo(() => {
    if (!tag) return [];
    const words = foldName(filter);
    const carries = (ids: string[] | undefined, tagId: string) => !!ids?.some((x) => within.get(tagId)?.has(x) ?? x === tagId);
    return pages
      .filter((p) => tagIds.some((id) => carries(links[p.id], id)) && also.every((id) => carries(links[p.id], id)))
      .filter((p) => !words || foldName(p.title).includes(words))
      .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  }, [tag, tagIds, also, filter, pages, links, within]);
  const records = (() => {
    if (!tag || !listing?.records) return [];
    const words = foldName(filter);
    const carries = (ids: string[], tagId: string) => ids.some((x) => within.get(tagId)?.has(x) ?? x === tagId);
    return listing.records
      .filter((r) => also.every((id) => carries(r.tags, id)))
      .filter((r) => !words || foldName(`${r.title} ${r.database}`).includes(words));
  })();
  // Further tags that occur on these pages and records narrow the list.
  const related = useMemo(() => {
    if (!tag) return [];
    const ids = new Set([...tagged.flatMap((p) => links[p.id] || []), ...records.flatMap((r) => r.tags)]);
    return tags.filter((x) => ids.has(x.id) && x.id !== tag.id && !also.includes(x.id));
  }, [tag, tagged, records, tags, links, also]);
  const open = (id: string | null) => {
    goToHash(id ? `tags/${id}` : "tags");
  };
  // A tag of the tree: its chip (a missing ancestor only as a label), the
  // tags below it after it, indented. A chip below another shows its last
  // segment, the full path in its title.
  const node = (n: TagTreeNode<PageTag>) => {
    const x = n.tag;
    return (
      <span role="listitem" key={n.key} className={[x && x.id === selected ? "current" : "", n.children.length ? "tag-view-branch" : ""].filter(Boolean).join(" ") || undefined}>
        {x ? (
          <button
            type="button"
            className={`page-tag page-tag-${x.color} tag-view-chip`}
            aria-current={x.id === selected ? "page" : undefined}
            onClick={() => open(x.id === selected ? null : x.id)}
            title={
              [n.depth ? `#${x.name}` : "", x.spaceId ? t(`Nur im Bereich „${spaceName(x.spaceId)}“`, `Only in the space “${spaceName(x.spaceId)}”`) : ""]
                .filter(Boolean)
                .join(" · ") || undefined
            }
          >
            <span className="page-tag-name">
              <TagSymbol icon={x.icon} />
              {n.label}
            </span>
            {x.spaceId && <span className="tag-view-space">{spaceName(x.spaceId)}</span>}
            <span className="tag-view-count">{(counts.get(x.id) || 0) + (recordCounts.get(x.id) || 0)}</span>
          </button>
        ) : (
          <span className="tag-view-path" title={`#${n.name}`}>
            {n.label}
          </span>
        )}
        {n.children.length > 0 && (
          <span className="tag-view-subtree" role="list" aria-label={t(`Unter #${n.name}`, `Below #${n.name}`)}>
            {n.children.map(node)}
          </span>
        )}
      </span>
    );
  };
  // Workspace owners manage every tag, space owners their space's (#136).
  const mayManage = (x: PageTag) => !!taxonomy?.manage || (!!x.spaceId && !!taxonomy?.manageSpaces?.includes(x.spaceId));
  return (
    <div className="utility-content tag-view">
      <div className="utility-title">
        <TagIcon size={30} />
        <h1>
          {tag?.icon && (
            <span className={`tag-view-title-icon page-tag-${tag.color}`}>
              <TagSymbol icon={tag.icon} size={24} />
            </span>
          )}
          {tag ? `#${tag.name}` : t("Tags", "Tags")}
          {tag && <ScopeBadge spaceId={tag.spaceId} spaces={boot.spaces} />}
          {tag && act && mayManage(tag) && (
            <button type="button" className="text-button tag-view-look" onClick={() => setLook(true)}>
              <Smiley size={15} aria-hidden /> {t("Farbe und Symbol", "Colour and icon")}
            </button>
          )}
        </h1>
        <p>
          {tag
            ? (tagged.length === 1
                ? t("1 Seite mit diesem Tag.", "1 page with this tag.")
                : tagged.length || !records.length
                  ? t(`${tagged.length} Seiten mit diesem Tag.`, `${tagged.length} pages with this tag.`)
                  : "") +
              (records.length && tagged.length
                ? " " +
                  (records.length === 1
                    ? t("1 Eintrag aus Datenbanken.", "1 record from databases.")
                    : t(`${records.length} Einträge aus Datenbanken.`, `${records.length} records from databases.`))
                : records.length
                  ? records.length === 1
                    ? t("1 Eintrag mit diesem Tag.", "1 record with this tag.")
                    : t(`${records.length} Einträge mit diesem Tag.`, `${records.length} records with this tag.`)
                  : "")
            : t("Seiten und Einträge nach Tags. In der Suche findet #Tag dasselbe.", "Pages and records by tag. In the search, #tag finds the same.")}
        </p>
      </div>
      <div className={`tag-view-cloud${branches ? " tag-view-tree" : ""}`} role="list" aria-label={t("Alle Tags", "All tags")}>
        {tree.map(node)}
        {(taxonomy?.manage || !!taxonomy?.manageSpaces?.length) && (
          <a className="text-button tag-view-manage" href="#settings/tags">
            <GearSix size={14} aria-hidden /> {t("Tags verwalten", "Manage tags")}
          </a>
        )}
      </div>
      {!tags.length && (
        <EmptyState
          icon={<TagIcon />}
          title={t("Noch keine Tags", "No tags yet")}
          text={t("Unter dem Titel einer Seite fügst du mit „+ Tag“ einen hinzu.", "Add one under a page's title with “+ Tag”.")}
        />
      )}
      {tag && (
        <>
          <div className="tag-view-filters">
            {also.map((id) => {
              const x = tags.find((y) => y.id === id);
              if (!x) return null;
              return <TagChip key={id} tag={x} onRemove={() => setAlso((list) => list.filter((y) => y !== id))} />;
            })}
            <label className="tag-view-search">
              <MagnifyingGlass size={15} aria-hidden />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("Filtern", "Filter")} aria-label={t("Seiten und Einträge filtern", "Filter pages and records")} />
            </label>
            {namesakes.length > 0 && (
              <label className="checkbox-label tag-view-same-name">
                <input type="checkbox" checked={sameName} onChange={(e) => setSameName(e.target.checked)} />
                {namesakes.length === 1
                  ? t("Auch den gleichnamigen Tag eines anderen Bereichs", "Also the tag of the same name in another space")
                  : t(`Auch ${namesakes.length} gleichnamige Tags anderer Bereiche`, `Also ${namesakes.length} tags of the same name in other spaces`)}
              </label>
            )}
            {related.length > 0 && (
              <span className="tag-view-related">
                <span className="muted">{t("Und:", "And:")}</span>
                {related.slice(0, 12).map((x) => (
                  <button key={x.id} type="button" className={`page-tag page-tag-${x.color}`} onClick={() => setAlso((list) => [...list, x.id])} aria-label={t(`Auch #${x.name}`, `Also #${x.name}`)}>
                    <span className="page-tag-name">
                      + <TagSymbol icon={x.icon} />
                      {x.name}
                    </span>
                  </button>
                ))}
              </span>
            )}
          </div>
          <ul className="tag-view-pages" aria-label={t("Seiten", "Pages")}>
            {tagged.map((p) => (
              <li key={p.id}>
                <button type="button" className="utility-row flex items-center tag-view-page" onClick={() => onOpen(p.id)}>
                  <PageIcon name={shownPageIcon(p.icon, p.kind)} />
                  <strong>
                    {p.title || t("Ohne Titel", "Untitled")}
                    <small>{spaceName(p.space_id)}</small>
                  </strong>
                  <span className="tag-view-page-tags">
                    {(links[p.id] || [])
                      .filter((id) => id !== tag.id)
                      .map((id) => tags.find((x) => x.id === id))
                      .filter((x): x is PageTag => !!x)
                      .slice(0, 4)
                      .map((x) => (
                        <TagChip key={x.id} tag={x} />
                      ))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {records.length > 0 && (
            <>
              <h2 className="tag-view-heading">{t("Einträge", "Records")}</h2>
              <ul className="tag-view-pages tag-view-records" aria-label={t("Einträge", "Records")}>
                {records.map((r) => (
                  <li key={r.row_id}>
                    <a className="utility-row flex items-center tag-view-page" href={pageLocationHash({ pageId: r.page_id, rowId: r.row_id })}>
                      {r.icon ? <PageIcon name={r.icon} /> : <Rows size={18} aria-hidden />}
                      <strong>
                        {r.title || t("Ohne Titel", "Untitled")}
                        <small>
                          {r.database}
                          {spaceName(r.space_id) ? ` · ${spaceName(r.space_id)}` : ""}
                        </small>
                      </strong>
                      <span className="tag-view-page-tags">
                        {r.tags
                          .filter((id) => id !== tag.id)
                          .map((id) => tags.find((x) => x.id === id))
                          .filter((x): x is PageTag => !!x)
                          .slice(0, 4)
                          .map((x) => (
                            <TagChip key={x.id} tag={x} />
                          ))}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!tagged.length && !records.length && <p className="muted">{t("Keine Seiten oder Einträge gefunden.", "No pages or records found.")}</p>}
        </>
      )}
      {look && tag && act && (
        <TagLookDialog
          tag={tag}
          onClose={() => setLook(false)}
          save={(patch) => act({ action: "tag.save", workspaceId: boot.workspace.id, tagId: tag.id, name: tag.name, ...patch })}
        />
      )}
    </div>
  );
}
