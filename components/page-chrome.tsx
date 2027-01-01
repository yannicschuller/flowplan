"use client";
// What frames a page's view, the same in the main frame
// (components/workspace-app.tsx) and in the split view's right frame
// (components/split-pane.tsx, #652): the article's classes, the cover, the
// head with icon and title, the tags and properties, the panels below the
// page ("Verwandte Seiten", unlinked mentions, "Verlinkt von") and its
// sub-pages. What only the main frame has (the page menu in the top bar,
// the breadcrumbs, the icon and cover pickers) stays there and comes in
// through the callbacks.
import { ArrowUpRight, CaretRight, ChatCircle, Lock, Plus, Sparkle, X } from "@phosphor-icons/react";
import dynamic from "next/dynamic";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CoverFrame } from "./cover-frame";
import { CoverCreditLine } from "./cover-credit";
import { HiddenFeatureHint } from "./hidden-feature-hint";
import { offlinePendingText } from "@/lib/offline-pending-text";
import { useT } from "./i18n";
import { OfflineMark } from "./offline-mark";
import { PageReview } from "./page-review";
import { PagePropertyBar } from "./page-properties";
import { PageTitleField } from "./page-title-field";
import { titleInField } from "@/lib/untitled";
import { useTitleSave, type TitleSaveState } from "./title-save";
import { RelatedPages } from "./related-pages";
import { api, PageIcon } from "./ui";
import { UnlinkedMentions } from "./unlinked-mentions";
import { DiscoveryGroups } from "./discovery-groups";
import { loadView } from "./load-view";
import { useDiscoveryPanels } from "@/lib/discovery-panels-prefs";
import { saveDiscoveryFold, useDiscoveryFolds } from "@/lib/discovery-folds-client";
import { documentKey, useDocumentLinks, useSubpageList } from "@/lib/page-layout-prefs-client";
import { listedSubPages } from "@/lib/linked-pages";
import { linkedSubPageGroups } from "@/lib/linked-sub-pages";
import { SubPageFold } from "./linked-sub-pages";
import { iconPixels, imageFileId, type PageImage } from "@/lib/page-appearance";
import { coverCredit } from "@/lib/cover-credit";
import { usePageIconPref } from "@/lib/page-icon-pref-client";
import { hasChosenIcon, shownPageIcon } from "@/lib/page-link-icons";
import { contextOf, type PageMeta } from "@/lib/page-properties";
import type { AiRoute } from "@/lib/ai/device";
import { dismissTitleHint, looksLikeFileName, titleHintDismissed } from "@/lib/title-hint";
import type { Page } from "@/lib/types";
import { PAGE_KIND_MODULE } from "@/lib/feature-modules";
import { OnWhiteboards } from "./on-whiteboards";

type Act = (b: Record<string, unknown>) => Promise<unknown>;
const command = (body: Record<string, unknown>) => api("/api/command", body);
// "Titel mit KI vorschlagen" (#805): the popover loads when it opens.
const AiTitleSuggest = dynamic(() => loadView(() => import("./ai-title-suggest").then((m) => ({ default: m.AiTitleSuggest }))), { ssr: false });
// The records of relations that show with the sub-pages (#2013).
const PageLinkedSubPages = dynamic(() => loadView(() => import("./page-linked-sub-pages").then((m) => ({ default: m.PageLinkedSubPages }))), { ssr: false });
type Member = Parameters<typeof PagePropertyBar>[0]["members"][number];

// The classes of the page's <article class="page-content …">.
export function pageContentClass(
  page: Pick<Page, "kind" | "font">,
  { fullWidth, blockRoom, extra = "" }: { fullWidth: boolean; blockRoom: boolean; extra?: string },
) {
  return [
    "page-content",
    page.kind === "database" && "database-page",
    page.kind === "whiteboard" && "whiteboard-page",
    page.kind === "notebook" && "notebook-page",
    page.kind === "workflow" && "workflow-page-content",
    fullWidth && "full-width",
    extra,
    blockRoom && "with-block-room",
    `font-${page.font || "sans"}`,
  ]
    .filter(Boolean)
    .join(" ");
}

// credit: who made a cover from the image library (#831, lib/cover-credit.ts).
export function PageCover({ page, onChange, images }: { page: Page; onChange?: () => void; images?: PageImage[] }) {
  const t = useT();
  if (!page.cover) return null;
  const credit = coverCredit(page.cover, images);
  return (
    <CoverFrame className="page-cover" cover={page.cover} image={!!imageFileId(page.cover)} alt={t("Seiten-Cover", "Page cover")} position={`50% ${page.cover_position ?? 50}%`}>
      {credit && <CoverCreditLine credit={credit} t={t} />}
      {onChange && (
        <button className="button cover-change" onClick={onChange}>
          {t("Cover ändern", "Change cover")}
        </button>
      )}
    </CoverFrame>
  );
}

// "Seitensymbol" (#214, app/page-icon-inline.css): the large icon above the
// title, or small on the title's first line; the title; the notices.
export function PageHeader({
  page,
  readOnly,
  kindOff,
  onIcon,
  onAddCover,
  onAddComment,
  onTitle,
  onTitleState,
  title,
  aiTitle,
  hideDefaultIcon,
}: {
  page: Page;
  readOnly: boolean;
  // The theme shows no icon for a page without one of its own
  // (defaultPageIcon, docs/specs/themes.md): "Symbol hinzufügen" instead.
  hideDefaultIcon?: boolean;
  // Switched off for the instance (#386): read-only with a notice.
  kindOff: boolean;
  // Opens the icon picker; without it the icon only shows.
  onIcon?: () => void;
  // "Cover hinzufügen", for a page without a cover.
  onAddCover?: () => void;
  // "Kommentar hinzufügen" (#1332), with the page's comments above the text
  // and none open yet: beside "Cover hinzufügen", on hover and focus.
  onAddComment?: () => void;
  // Saves the title while one types (#1408, components/title-save.ts).
  onTitle: (title: string, pageId: string) => unknown;
  // The save state of the title ("Speichern …" while a change waits).
  onTitleState?: (state: TitleSaveState) => void;
  // Instead of the title field (an encrypted title, components/e2ee.tsx).
  title?: ReactNode;
  // "Titel mit KI vorschlagen" (#805): where it runs, and whether the page
  // has content – then a file-like title gets the chip "Besseren Titel
  // vorschlagen?". The page menu opens it with the event
  // "flowplan:suggest-title" (detail: the page's id).
  aiTitle?: { route: AiRoute; hasContent: boolean };
}) {
  const t = useT();
  const iconPlace = usePageIconPref();
  const [suggest, setSuggest] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  // A title applied from the popover: the field shows it at once.
  const [applied, setApplied] = useState<{ pageId: string; title: string; n: number } | null>(null);
  const titles = !!aiTitle && !readOnly && !title;
  const titleSave = useTitleSave({ pageId: page.id, title: page.title, untitled: t("Ohne Titel", "Untitled"), onTitle, onState: onTitleState });
  useEffect(() => {
    setSuggest(false);
    setDismissed(titleHintDismissed(page.id));
  }, [page.id]);
  useEffect(() => {
    if (!titles) return;
    const open = (e: Event) => (e as CustomEvent<string>).detail === page.id && setSuggest(true);
    window.addEventListener("flowplan:suggest-title", open);
    return () => window.removeEventListener("flowplan:suggest-title", open);
  }, [titles, page.id]);
  const shownTitle = applied?.pageId === page.id ? applied.title : page.title;
  const chip = titles && !!aiTitle?.hasContent && !suggest && !dismissed && !page.journal_date && looksLikeFileName(shownTitle);
  const pageIcon = <PageIcon name={shownPageIcon(page.icon, page.kind)} size={iconPixels[page.icon_size || ""]} />;
  const noIcon = !!hideDefaultIcon && !hasChosenIcon(page.icon, page.kind);
  return (
    <div className={`document-header${iconPlace === "inline" ? " icon-inline" : ""}${noIcon ? " no-icon" : ""}`}>
      {/* A button only where the icon can be changed. */}
      {!noIcon &&
        (onIcon ? (
          <button className="large-page-icon" title={t("Seitensymbol ändern", "Change page icon")} onClick={onIcon}>
            {pageIcon}
          </button>
        ) : (
          <span className="large-page-icon">{pageIcon}</span>
        ))}
      {((noIcon && onIcon) || (onAddCover && !page.cover) || onAddComment) && (
        <div className="page-header-actions">
          {noIcon && onIcon && (
            <button className="add-icon text-button" onClick={onIcon}>
              {t("Symbol hinzufügen", "Add icon")}
            </button>
          )}
          {onAddCover && !page.cover && (
            <button className="add-cover text-button" onClick={onAddCover}>
              {t("Cover hinzufügen", "Add cover")}
            </button>
          )}
          {onAddComment && (
            <button className="add-comment text-button" onClick={onAddComment}>
              <ChatCircle size={14} aria-hidden />
              {t("Kommentar hinzufügen", "Add a comment")}
            </button>
          )}
        </div>
      )}
      {title ?? (
        <PageTitleField
          key={`${page.id}-title-${applied?.pageId === page.id ? applied.n : 0}`}
          className="page-title"
          aria-label={t("Seitentitel", "Page title")}
          placeholder={t("Ohne Titel", "Untitled")}
          defaultValue={titleInField(shownTitle)}
          readOnly={readOnly}
          onChange={(e) => {
            if (!readOnly) titleSave.change(e.target.value);
          }}
          onBlur={titleSave.flush}
        />
      )}
      {chip && (
        // Nothing goes to the AI until the chip is tapped.
        <div className="title-hint">
          <button type="button" className="title-hint-chip" onClick={() => setSuggest(true)}>
            <Sparkle size={13} weight="fill" aria-hidden />
            {t("Besseren Titel vorschlagen?", "Suggest a better title?")}
          </button>
          <button
            type="button"
            className="title-hint-close"
            aria-label={t("Hinweis ausblenden", "Hide this hint")}
            title={t("Hinweis ausblenden", "Hide this hint")}
            onClick={() => {
              dismissTitleHint(page.id);
              setDismissed(true);
            }}
          >
            <X size={12} />
          </button>
        </div>
      )}
      {titles && suggest && (
        <AiTitleSuggest
          pageId={page.id}
          title={shownTitle}
          route={aiTitle!.route}
          onApply={(next) => {
            titleSave.cancel();
            void onTitle(next, page.id);
            setApplied((a) => ({ pageId: page.id, title: next, n: (a?.n || 0) + 1 }));
          }}
          onClose={() => setSuggest(false)}
        />
      )}
      {page.locked === 1 && (
        <div className="locked-notice">
          <Lock size={14} />
          {t("Diese Seite ist schreibgeschützt.", "This page is read-only.")}
        </div>
      )}
      {/* Hidden for this person or switched off in this workspace (#836). */}
      {!kindOff && <HiddenFeatureHint module={page.journal_date ? "journal" : PAGE_KIND_MODULE[page.kind]} />}
      {kindOff && (
        <div className="locked-notice" role="note">
          <Lock size={14} />
          {t("Auf dieser Instanz ausgeschaltet – die Seite bleibt erhalten und lässt sich nur lesen.", "Switched off on this instance – the page is kept and can only be read.")}
        </div>
      )}
    </div>
  );
}

// "Kompakter Kopf" (#1078, lib/compact-header.ts): the title of a database
// page small, on one line, at the start of the view tabs' row
// (components/database-view.tsx, `headTitle`). Still editable; a lock or
// the instance's switch-off shows as a small mark with its reason.
export function CompactPageTitle({
  page,
  readOnly,
  kindOff,
  onTitle,
  onTitleState,
  title,
}: {
  page: Page;
  readOnly: boolean;
  kindOff: boolean;
  onTitle: (title: string, pageId: string) => unknown;
  onTitleState?: (state: TitleSaveState) => void;
  // Instead of the title field (an encrypted title, components/e2ee.tsx).
  title?: ReactNode;
}) {
  const t = useT();
  const note =
    kindOff
      ? t("Auf dieser Instanz ausgeschaltet – die Seite bleibt erhalten und lässt sich nur lesen.", "Switched off on this instance – the page is kept and can only be read.")
      : page.locked === 1
        ? t("Diese Seite ist schreibgeschützt.", "This page is read-only.")
        : "";
  const titleSave = useTitleSave({ pageId: page.id, title: page.title, untitled: t("Ohne Titel", "Untitled"), onTitle, onState: onTitleState });
  const field = useRef<HTMLInputElement>(null);
  // The title when the field took the focus: Escape goes back to it.
  const before = useRef(titleInField(page.title));
  // Renamed elsewhere (the sidebar, another window): shown unless one types here.
  useEffect(() => {
    const el = field.current;
    if (el && document.activeElement !== el) el.value = titleInField(page.title);
  }, [page.title]);
  return (
    <div className="compact-page-head">
      {title ?? (
        <input
          // Not keyed by the title: a save while typing must not replace the field.
          key={page.id}
          ref={field}
          className="compact-page-title"
          aria-label={t("Seitentitel", "Page title")}
          placeholder={t("Ohne Titel", "Untitled")}
          defaultValue={titleInField(page.title)}
          title={page.title}
          // As wide as the title (no `field-sizing` everywhere yet), the
          // row's share at most (app/globals.css).
          size={Math.min(Math.max(page.title.length + 1, 6), 48)}
          readOnly={readOnly}
          maxLength={500}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
            if (e.key === "Escape") {
              e.currentTarget.value = before.current;
              titleSave.change(before.current);
              e.currentTarget.blur();
            }
          }}
          onFocus={(e) => {
            before.current = e.target.value;
          }}
          onChange={(e) => {
            if (!readOnly) titleSave.change(e.target.value.trim());
          }}
          onBlur={titleSave.flush}
        />
      )}
      {note && (
        <span className="compact-page-note" role="note" title={note} aria-label={note}>
          <Lock size={13} aria-hidden />
        </span>
      )}
    </div>
  );
}

// The review reminder and the tags and properties (#70).
export function PageMetaBar(props: {
  page: Page;
  members: Member[];
  editable: boolean;
  act: Act;
  taxonomy: Parameters<typeof PagePropertyBar>[0]["taxonomy"];
  meta: PageMeta | undefined;
  collapsedChoice?: boolean | null;
  spaces?: { id: string; name: string }[];
  // The reader: the owner may mark the review as done ("Als geprüft markieren").
  userId?: string;
  // For opening the records of a relation (#1972).
  records?: Parameters<typeof PagePropertyBar>[0]["records"];
}) {
  const { page, members, editable, act } = props;
  return (
    <>
      <PageReview page={page} members={members} editable={editable} act={act} userId={props.userId} />
      <PagePropertyBar page={page} taxonomy={props.taxonomy} meta={props.meta} collapsedChoice={props.collapsedChoice} members={members} editable={editable} act={act} spaces={props.spaces} records={props.records} />
    </>
  );
}

export type Backlink = { id: string; title: string; icon: string; kind?: string; rowId?: string; pageTitle?: string; space?: { id: string; name: string } };

// Below the page: related pages, unlinked mentions and the pages linking
// here – each unless it is turned off (#1015).
export function PageDiscovery({
  page,
  closed,
  editable,
  backlinks,
  onOpenRelated,
  onOpenMention,
  onOpenBacklink,
  onLinked,
  onError,
}: {
  page: Page;
  // Locked or encrypted: nothing to relate or mention.
  closed: boolean;
  editable: boolean;
  backlinks: Backlink[] | undefined;
  onOpenRelated?: (pageId: string, rowId?: string) => void;
  onOpenMention: (pageId: string, rowId?: string) => void;
  onOpenBacklink: (link: Backlink) => void;
  onLinked: () => void;
  onError: (error: unknown) => void;
}) {
  const t = useT();
  // Each panel on its own (#1015, lib/discovery-panels.ts): turned off it
  // is neither shown nor loaded.
  const shown = useDiscoveryPanels();
  // One the text shows as a block (#2011) is not repeated here.
  const { lists } = useDocumentLinks(documentKey(page.id));
  if (!shown.related && !shown.backlinks && !shown.mentions) return null;
  return (
    <div className="backlinks">
      {!closed && shown.related && <RelatedPages key={`related-${page.id}`} pageId={page.id} onOpen={onOpenRelated} pageFold />}
      {!closed && shown.mentions && !lists.has("mentions") && <UnlinkedMentions key={page.id} pageId={page.id} editable={editable} onOpen={onOpenMention} onLinked={onLinked} onError={onError} />}
      {/* "Auf Whiteboards" (#1072): boards with a card or pin of the page. */}
      {!closed && shown.backlinks && <OnWhiteboards key={`boards-${page.id}`} pageId={page.id} />}
      {shown.backlinks && !lists.has("backlinks") && !!backlinks?.length && <LinkedFrom backlinks={backlinks} onOpen={onOpenBacklink} />}
    </div>
  );
}

// "Verlinkt von · 3" (#1201): folds like "Verwandte Seiten" above it, open
// unless the person folded it – one choice for all pages, kept in the
// account (lib/discovery-folds.ts).
function LinkedFrom({ backlinks, onOpen }: { backlinks: Backlink[]; onOpen: (link: Backlink) => void }) {
  const t = useT();
  const bodyId = useId();
  const collapsed = useDiscoveryFolds().backlinks;
  const heading = t("Verlinkt von", "Linked from");
  return (
    <section className={`linked-from${collapsed ? " collapsed" : ""}`} aria-label={heading}>
      <h3>
        <button
          type="button"
          className="related-pages-toggle"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          title={collapsed ? t(`„${heading}“ aufklappen`, `Expand “${heading}”`) : t(`„${heading}“ einklappen`, `Collapse “${heading}”`)}
          onClick={() => void saveDiscoveryFold(command, "backlinks", !collapsed)}
        >
          <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
          <span className="related-pages-label">{heading}</span> <span className="related-pages-count">· {backlinks.length}</span>
        </button>
      </h3>
      <div id={bodyId} className="linked-from-list" hidden={collapsed}>
        <DiscoveryGroups list="backlinks" items={backlinks}>
          {(items, grouped) =>
            items.map((p) => (
              <button key={`${p.id}-${p.rowId || ""}`} onClick={() => onOpen(p)}>
                <PageIcon name={shownPageIcon(p.icon, p.kind || (p.rowId ? "record" : "document"))} />
                {p.title}
                {p.pageTitle && grouped !== "database" && <small className="muted">{p.pageTitle}</small>}
              </button>
            ))
          }
        </DiscoveryGroups>
      </div>
    </section>
  );
}

// The page's sub-pages and "Unterseite hinzufügen". The person's
// "Unterseiten-Liste" (#1283, lib/page-layout-prefs.ts) leaves out the
// sub-pages the text already links, mentions or embeds (the default), or
// all of them; "Unterseite hinzufügen" stays while the page is editable.
export function SubPages({
  page,
  pages,
  recordParents,
  linkedOf,
  onOpen,
  onAdd,
}: {
  page: Page;
  pages: Page[];
  recordParents: { pageId: string; rowId: string }[] | undefined;
  // For the records of its relations that show here too (#2013).
  linkedOf: { taxonomy: Parameters<typeof PagePropertyBar>[0]["taxonomy"]; meta: PageMeta | undefined; members: Member[]; records: NonNullable<Parameters<typeof PagePropertyBar>[0]["records"]> };
  onOpen: (id: string) => void;
  // Shown while the page is editable.
  onAdd?: () => void;
}) {
  const t = useT();
  const pref = useSubpageList();
  const linked = useDocumentLinks(documentKey(page.id));
  const listed = listedSubPages(
    pages
      // Journal days are listed by the journal itself.
      // Pages below a record show with the record (#231).
      .filter(
        (p) =>
          p.parent_id === page.id && !p.journal_date && !(p.parent_row_id && recordParents?.some((r) => r.pageId === page.id && r.rowId === p.parent_row_id)),
      ),
    pref,
    linked,
  );
  const { taxonomy, meta } = linkedOf;
  const groups = taxonomy && meta?.related ? linkedSubPageGroups(contextOf(taxonomy.properties, page.space_id), meta.values, meta.related, pref, linked, { related: meta.related, schemas: meta.relatedSchemas, members: linkedOf.members }) : [];
  if (!listed.length && !groups.length && !onAdd) return null;
  const list = listed.map((p) => (
    <button key={p.id} onClick={() => onOpen(p.id)}>
      <PageIcon name={shownPageIcon(p.icon, p.kind)} />
      {p.title}
      {p.offline && <OfflineMark state={p.offline} />}
      <ArrowUpRight />
    </button>
  ));
  return (
    <div className="subpages">
      {/* A heading to fold them once linked records follow (#2013). */}
      {groups.length > 0 && listed.length > 0 ? (
        <SubPageFold foldKey="page:" level="h2" heading={t("Unterseiten", "Sub-pages")} count={listed.length}>
          {list}
        </SubPageFold>
      ) : (
        list
      )}
      {onAdd && (
        <button className="text-button" onClick={onAdd}>
          <Plus size={16} />
          {t("Unterseite hinzufügen", "Add sub-page")}
        </button>
      )}
      {groups.length > 0 && <PageLinkedSubPages key={page.id} groups={groups} records={linkedOf.records} members={linkedOf.members} />}
    </div>
  );
}

// Above a database: how many changes made offline wait for the connection.
export function OfflinePending({ count, syncing }: { count: number; syncing: boolean }) {
  const t = useT();
  if (!count) return null;
  return (
    <p className="offline-pending" role="status">
      {offlinePendingText(t, count)}
      {syncing ? t(" · werden übertragen …", " · being sent …") : "."}
    </p>
  );
}
