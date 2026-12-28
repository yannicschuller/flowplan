"use client";
// What frames a page's view, the same in the main frame
// (modules/app-shell/ui/workspace-app.tsx) and in the split view's right frame
// (modules/app-shell/ui/split-pane.tsx, #652): the article's classes, the cover, the
// head with icon and title, the tags and properties, the panels below the
// page ("Verwandte Seiten", unlinked mentions, "Verlinkt von") and its
// sub-pages. What only the main frame has (the page menu in the top bar,
// the breadcrumbs, the icon and cover pickers) stays there and comes in
// through the callbacks.
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { ArrowUpRight, CaretRight, ChatCircle, Image as ImageIcon, Lock, Plus, Smiley, Sparkle, X } from "@phosphor-icons/react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { CoverFrame } from "@/modules/document-model/ui/cover-frame";
import { CoverCreditLine } from "@/modules/document-model/ui/cover-credit";
import { HiddenFeatureHint } from "@/modules/feature-modules/ui/hidden-feature-hint";
import { offlinePendingText } from "@/modules/ui/offline-pending-text";
import { useT } from "@/modules/i18n/ui/i18n";
import { OfflineMark } from "@/modules/offline/ui/offline-mark";
import { PageReview } from "./page-review";
import { PagePropertyBar } from "./page-properties";
import { PageTitleField } from "./page-title-field";
import { documentFailed } from "./document-action";
import { useTitleSave, type SaveTitle, type TitleSaveState } from "./title-save";
import { RelatedPages } from "./related-pages";
import { api, PageIcon, reportError } from "@/modules/ui/ui/ui";
import { UnlinkedMentions } from "./unlinked-mentions";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { useDiscoveryPanels } from "@/modules/document-model/discovery-panels-prefs";
import { saveDiscoveryFold, useDiscoveryFolds } from "@/modules/document-model/discovery-folds-client";
import { documentKey, useDocumentLinks, useSubpageList } from "@/modules/ui/page-layout-prefs-client";
import { listedSubPages } from "@/modules/ui/linked-pages";
import { iconPixels, imageFileId, type PageImage } from "@/modules/ui/page-appearance";
import { coverCredit } from "@/modules/ui/cover-credit";
import { usePageIconPref } from "@/modules/documents/page-icon-pref-client";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import type { PageMeta } from "@/modules/document-model/page-properties";
import type { AiRoute } from "@/modules/ui/device";
import { dismissTitleHint, looksLikeFileName, titleHintDismissed } from "@/modules/document-model/title-hint";
import type { Page } from "@/modules/shared/types";
import { PAGE_KIND_MODULE } from "@/modules/instance/feature-modules";
import { OnWhiteboards } from "@/modules/whiteboards/ui/on-whiteboards";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { z } from "zod";

type Act = (b: z.core.$loose["in"]) => Promise<CommandAnswer>;
const command = (body: z.core.$loose["in"]) => api("/api/command", body);
// "Titel mit KI vorschlagen" (#805): the popover loads when it opens.
const AiTitleSuggest = dynamic(() => loadView(() => import("@/modules/ai/ui/ai-title-suggest").then((m) => ({ default: m.AiTitleSuggest }))), { ssr: false });
type Member = Parameters<typeof PagePropertyBar>[0]["members"][number];
const noSubscription = () => () => {};

// The classes of the page's <article class="page-content …">.
export function pageContentClass(
  page: Pick<Page, "kind" | "font">,
  { fullWidth, blockRoom, smallText = false, extra = "" }: { fullWidth: boolean; blockRoom: boolean; smallText?: boolean; extra?: string },
) {
  return [
    "page-content",
    page.kind === "database" && "database-page",
    page.kind === "whiteboard" && "whiteboard-page",
    page.kind === "notebook" && "notebook-page",
    page.kind === "workflow" && "workflow-page-content",
    fullWidth && "full-width",
    smallText && "small-text",
    extra,
    blockRoom && "with-block-room",
    `font-${page.font || "sans"}`,
  ]
    .filter(Boolean)
    .join(" ");
}

// credit: who made a cover from the image library (#831, modules/ui/cover-credit.ts).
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
}: {
  page: Page;
  readOnly: boolean;
  // Switched off for the instance (#386): read-only with a notice.
  kindOff: boolean;
  // Opens the icon picker; without it the icon only shows.
  onIcon?: () => void;
  // "Cover hinzufügen", for a page without a cover.
  onAddCover?: () => void;
  // "Kommentar hinzufügen": opens the comments with a field for the page.
  onAddComment?: () => void;
  // Saves the title while one types (#1408, modules/documents/ui/title-save.ts).
  onTitle: SaveTitle;
  // The save state of the title ("Speichern …" while a change waits).
  onTitleState?: (state: TitleSaveState) => void;
  // Instead of the title field (an encrypted title, modules/screens/ui/encrypted-page.tsx).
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
  const [dismissedPage, setDismissedPage] = useState<string | null>(null);
  // A title applied from the popover: the field shows it at once.
  const [applied, setApplied] = useState<{ pageId: string; title: string; n: number } | null>(null);
  const titles = !!aiTitle && !readOnly && !title;
  const titleSave = useTitleSave({ pageId: page.id, title: page.title, onTitle, onState: onTitleState });
  const [hintFor, setHintFor] = useState(page.id);
  if (hintFor !== page.id) {
    setHintFor(page.id);
    setSuggest(false);
    setDismissedPage(null);
  }
  useSubscription(() => {
    if (!titles) return () => {};
    const open = (e: Event) => (e instanceof CustomEvent ? e.detail : undefined) === page.id && setSuggest(true);
    window.addEventListener("flowplan:suggest-title", open);
    return () => window.removeEventListener("flowplan:suggest-title", open);
  }, [titles, page.id]);
  const shownTitle = applied?.pageId === page.id ? applied.title : page.title;
  const hintable = titles && !!aiTitle?.hasContent && !page.journal_date && looksLikeFileName(shownTitle);
  const storedDismissed = useSyncExternalStore(noSubscription, () => hintable && titleHintDismissed(page.id), () => true);
  const chip = hintable && !suggest && !storedDismissed && dismissedPage !== page.id;
  return (
    <div className={`document-header relative grid-cols-[auto_minmax(0,_1fr)]${iconPlace === "inline" ? " icon-inline" : ""}`}>
      <button className="large-page-icon" title={t("Seitensymbol ändern", "Change page icon")} onClick={() => onIcon?.()}>
        <PageIcon name={shownPageIcon(page.icon, page.kind)} size={iconPixels[page.icon_size || ""]} />
      </button>
      {/* Above the title, on hovering the header or with the focus in it: what
          the page can still be given, as in Notion. */}
      {((onIcon && !page.icon) || (onAddCover && !page.cover) || onAddComment) && (
        <div className="add-cover header-actions" role="group" aria-label={t("Zur Seite hinzufügen", "Add to page")}>
          {onIcon && !page.icon && (
            <button type="button" className="text-button" onClick={onIcon}>
              <Smiley size={16} aria-hidden />
              {t("Icon hinzufügen", "Add icon")}
            </button>
          )}
          {onAddCover && !page.cover && (
            <button type="button" className="text-button" onClick={onAddCover}>
              <ImageIcon size={16} aria-hidden />
              {t("Cover hinzufügen", "Add cover")}
            </button>
          )}
          {onAddComment && (
            <button type="button" className="text-button" onClick={onAddComment}>
              <ChatCircle size={16} aria-hidden />
              {t("Kommentar hinzufügen", "Add comment")}
            </button>
          )}
        </div>
      )}
      {title ?? (
        <PageTitleField
          key={`${page.id}-title-${applied?.pageId === page.id ? applied.n : 0}`}
          className="page-title"
          aria-label={t("Seitentitel", "Page title")}
          defaultValue={shownTitle}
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
          <button type="button" className="title-hint-chip inline-flex items-center gap-fixed-5 min-h-fixed-28 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-10)]" onClick={() => setSuggest(true)}>
            <Sparkle size={13} weight="fill" aria-hidden />
            {t("Besseren Titel vorschlagen?", "Suggest a better title?")}
          </button>
          <button
            type="button"
            className="title-hint-close inline-grid place-items-center w-fixed-28 h-fixed-28 p-[0]"
            aria-label={t("Hinweis ausblenden", "Hide this hint")}
            title={t("Hinweis ausblenden", "Hide this hint")}
            onClick={() => {
              dismissTitleHint(page.id);
              setDismissedPage(page.id);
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
            onTitle(next, page.id).catch(reportError);
            setApplied((a) => ({ pageId: page.id, title: next, n: (a?.n || 0) + 1 }));
          }}
          onClose={() => setSuggest(false)}
        />
      )}
      {page.locked === 1 && (
        <div className="locked-notice gap-fixed-5 items-center text-muted-foreground">
          <Lock size={14} />
          {t("Diese Seite ist schreibgeschützt.", "This page is read-only.")}
        </div>
      )}
      {/* Hidden for this person or switched off in this workspace (#836). */}
      {!kindOff && <HiddenFeatureHint module={page.journal_date ? "journal" : PAGE_KIND_MODULE[page.kind]} />}
      {kindOff && (
        <div className="locked-notice gap-fixed-5 items-center text-muted-foreground" role="note">
          <Lock size={14} />
          {t("Auf dieser Instanz ausgeschaltet – die Seite bleibt erhalten und lässt sich nur lesen.", "Switched off on this instance – the page is kept and can only be read.")}
        </div>
      )}
    </div>
  );
}

// "Kompakter Kopf" (#1078, modules/database-model/compact-header.ts): the title of a database
// page small, on one line, at the start of the view tabs' row
// (modules/screens/ui/database-view.tsx, `headTitle`). Still editable; a lock or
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
  onTitle: SaveTitle;
  onTitleState?: (state: TitleSaveState) => void;
  // Instead of the title field (an encrypted title, modules/auth/ui/e2ee.tsx).
  title?: ReactNode;
}) {
  const t = useT();
  const note =
    kindOff
      ? t("Auf dieser Instanz ausgeschaltet – die Seite bleibt erhalten und lässt sich nur lesen.", "Switched off on this instance – the page is kept and can only be read.")
      : page.locked === 1
        ? t("Diese Seite ist schreibgeschützt.", "This page is read-only.")
        : "";
  const titleSave = useTitleSave({ pageId: page.id, title: page.title, onTitle, onState: onTitleState });
  const field = useRef<HTMLInputElement>(null);
  // The title when the field took the focus: Escape goes back to it.
  const before = useRef(page.title);
  // Renamed elsewhere (the sidebar, another window): shown unless one types here.
  useLayoutSync(() => {
    const el = field.current;
    if (el && document.activeElement !== el) el.value = page.title;
  }, [page.title]);
  return (
    <div className="compact-page-head flex items-center gap-fixed-4 min-w-[0]">
      {title ?? (
        <input
          // Not keyed by the title: a save while typing must not replace the field.
          key={page.id}
          ref={field}
          className="compact-page-title min-w-[0] max-w-full h-fixed-34 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-6)] -ml-fixed-6 [font-weight:650] [letter-spacing:-0.01em] text-ellipsis field-sizing-content"
          aria-label={t("Seitentitel", "Page title")}
          defaultValue={page.title}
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
          onBlur={(e) => {
            titleSave.flush();
            if (!e.target.value.trim()) e.target.value = page.title;
          }}
        />
      )}
      {note && (
        <span className="compact-page-note inline-flex flex-none text-muted-foreground" role="note" title={note} aria-label={note}>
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
}) {
  const { page, members, editable, act } = props;
  return (
    <>
      <PageReview page={page} members={members} editable={editable} act={act} userId={props.userId} />
      <PagePropertyBar page={page} taxonomy={props.taxonomy} meta={props.meta} collapsedChoice={props.collapsedChoice} members={members} editable={editable} act={act} spaces={props.spaces} />
    </>
  );
}

export type Backlink = { id: string; title: string; icon: string; kind?: string; rowId?: string; pageTitle?: string };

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
  onError: (cause: unknown) => void;
}) {
  // Each panel on its own (#1015, modules/shared/discovery-panels.ts): turned off it
  // is neither shown nor loaded.
  const shown = useDiscoveryPanels();
  if (!shown.related && !shown.backlinks && !shown.mentions) return null;
  return (
    <div className="backlinks">
      {!closed && shown.related && <RelatedPages key={`related-${page.id}`} pageId={page.id} onOpen={onOpenRelated} pageFold />}
      {!closed && shown.mentions && <UnlinkedMentions key={page.id} pageId={page.id} editable={editable} onOpen={onOpenMention} onLinked={onLinked} onError={onError} />}
      {/* "Auf Whiteboards" (#1072): boards with a card or pin of the page. */}
      {!closed && shown.backlinks && <OnWhiteboards key={`boards-${page.id}`} pageId={page.id} />}
      {shown.backlinks && !!backlinks?.length && <LinkedFrom backlinks={backlinks} onOpen={onOpenBacklink} />}
    </div>
  );
}

// "Verlinkt von · 3" (#1201): folds like "Verwandte Seiten" above it, open
// unless the person folded it – one choice for all pages, kept in the
// account (modules/shared/discovery-folds.ts).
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
          onClick={() => {
            saveDiscoveryFold(command, "backlinks", !collapsed).catch(documentFailed);
          }}
        >
          <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
          <span className="related-pages-label">{heading}</span> <span className="related-pages-count">· {backlinks.length}</span>
        </button>
      </h3>
      <div id={bodyId} className="linked-from-list" hidden={collapsed}>
        {backlinks.map((p) => (
          <button key={`${p.id}-${p.rowId || ""}`} onClick={() => onOpen(p)}>
            <PageIcon name={shownPageIcon(p.icon, p.kind || (p.rowId ? "record" : "document"))} />
            {p.title}
            {p.pageTitle && <small className="muted">{p.pageTitle}</small>}
          </button>
        ))}
      </div>
    </section>
  );
}

// The page's sub-pages and "Unterseite hinzufügen". The person's
// "Unterseiten-Liste" (#1283, modules/shared/page-layout-prefs.ts) leaves out the
// sub-pages the text already links, mentions or embeds (the default), or
// all of them; "Unterseite hinzufügen" stays while the page is editable.
export function SubPages({
  page,
  pages,
  recordParents,
  onOpen,
  onAdd,
}: {
  page: Page;
  pages: Page[];
  recordParents: { pageId: string; rowId: string }[] | undefined;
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
  if (!listed.length && !onAdd) return null;
  return (
    <div className="subpages">
      {listed
        .map((p) => (
          <button key={p.id} onClick={() => onOpen(p.id)}>
            <PageIcon name={shownPageIcon(p.icon, p.kind)} />
            {p.title}
            {p.offline && <OfflineMark state={p.offline} />}
            <ArrowUpRight />
          </button>
        ))}
      {onAdd && (
        <button className="text-button" onClick={onAdd}>
          <Plus size={16} />
          {t("Unterseite hinzufügen", "Add sub-page")}
        </button>
      )}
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
