"use client";
// Placeholders in the shape of the page that comes (#1354): a document's
// column with icon, title, properties, toolbar and text; a database's
// head, view tabs, toolbar and table; a whiteboard's canvas with its tool
// rail and title card; the settings with their sidebar, a section's head
// and cards; the lists of Meetings and My tasks with their heading. Each is
// built from the loaded page's own containers and classes (.page-layout,
// .page-content via pageContentClass, .document-header, .page-title,
// .database-tabs, .whiteboard, .sv-layout, .setting-group …), so widths,
// margins and breakpoints come from one place and the content replaces the
// placeholder where it stands – on phones too. Only the bars themselves are
// styled here (app/page-loading.css). Screen readers hear once that the
// page loads (role="status"); the shapes are hidden from them. Title and icon
// that the page tree knows stand there as they will on the page, so the page
// only fills in below its name.
import { CalendarCheck, CheckSquare } from "@phosphor-icons/react";
import { pageContentClass } from "./page-chrome";
import { useT } from "./i18n";
import { ListSkeleton, SettingsSkeleton, ViewShapeBody, type ViewShape } from "./skeleton";
import { usePlaceholderFollows } from "@/lib/placeholder-chain";
import { usePageIconPref } from "@/lib/page-icon-pref-client";
import { showsFormattingToolbar } from "@/lib/toolbar-pref";
import { useFormattingToolbar } from "@/lib/toolbar-pref-client";
import { knownPageHead, pageSkeletonVariant, skeletonBlockRoom, type KnownPageHead, type PageSkeletonVariant } from "@/lib/page-skeleton";
import type { Page, PageKind } from "@/lib/types";
import { PageIcon } from "./ui";

type Variant = PageSkeletonVariant;

// The page's head: icon, title, "+ Tag + Eigenschaft" (only where they can
// be added – a read-only page has no such row).
function HeadShape({ properties, known, cover }: { properties: boolean; known: KnownPageHead; cover: boolean }) {
  const iconPlace = usePageIconPref();
  return (
    <>
      {cover && <span className="sk sk-page-cover" aria-hidden="true" />}
      <div className={`sk-head${iconPlace === "inline" ? " icon-inline" : ""}`} aria-hidden="true">
        <span className={`sk-icon-box${known?.chosen ? " sk-chosen-icon" : ""}`}>{known ? <PageIcon name={known.icon} size={known.size} /> : <span className="sk sk-page-icon" />}</span>
        <div className="sk-title-box">{known ? known.title : <span className="sk sk-text sk-page-title" />}</div>
      </div>
      {properties && (
        <div className="sk-page-properties" aria-hidden="true">
          <div className="sk-properties-row">
            <span className="sk-prop-add">
              <span className="sk sk-chip" />
            </span>
            <span className="sk-prop-add">
              <span className="sk sk-chip" />
            </span>
          </div>
        </div>
      )}
    </>
  );
}

// A document's text below the head: the formatting toolbar (where the page
// can be edited and the person shows it, lib/toolbar-pref.ts) and a few
// paragraphs, in the editor's own type. `toolbar`: the person's choice where
// the server already knows it.
function DocumentBodyShape({ editable, toolbar }: { editable: boolean; toolbar?: boolean }) {
  const shown = showsFormattingToolbar(useFormattingToolbar(), false);
  return (
    <div className="sk-editor" aria-hidden="true">
      <div className="document-writing-surface">
        {editable && (toolbar ?? shown) && (
          <div className="sk-toolbar">
            <span className="sk" />
          </div>
        )}
        <div className="sk-paragraphs">
          {[4, 3, 0, 5, 2].map((lines, p) =>
            lines ? (
              <p key={p} className="sk-paragraph">
                {Array.from({ length: lines }, (_, i) => (
                  <span key={i} className="sk sk-text" />
                ))}
              </p>
            ) : (
              <p key={p} className="sk-heading">
                <span className="sk sk-text" />
              </p>
            ),
          )}
        </div>
      </div>
    </div>
  );
}

// A database below its head: the view tabs, the toolbar's chips and the
// view (a table unless this tab saw another view type last).
function DatabaseBodyShape({ view }: { view?: ViewShape }) {
  return (
    <div className="sk-database" aria-hidden="true">
      <div className="database-tab-row">
        <div className="sk-tabs">
          {[0, 1, 2].map((i) => (
            <span key={i} className={`sk-view-tab${i === 0 ? " sk-view-tab-current" : ""}`}>
              <span className="sk sk-text" />
            </span>
          ))}
        </div>
      </div>
      <div className="sk-db-toolbar">
        <div className="toolbar-left toolbar-chips">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="sk sk-toolbar-chip" />
          ))}
        </div>
      </div>
      <ViewShapeBody type={view} />
    </div>
  );
}

// The board: its canvas and the tool rail at the left edge (at the bottom
// on phones), no text. With `label` it stands alone (the board's code
// loads below a head that is there) and says what loads.
function BoardShape({ label, follows }: { label?: string; follows?: true }) {
  const rail = (
    <div className="sk-board-rail" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className="sk sk-board-tool" />
      ))}
    </div>
  );
  if (!label)
    return (
      <div className="sk-board-canvas" aria-hidden="true">
        {rail}
      </div>
    );
  return (
    <div className="sk-board-canvas page-skeleton" data-skeleton="whiteboard" data-follows={follows} role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      {rail}
    </div>
  );
}

// The whiteboard's title card over the board's top left.
function BoardTitleCardShape({ known }: { known: KnownPageHead }) {
  return (
    <div className="sk-board-card" aria-hidden="true">
      {known ? (
        <>
          <span className="sk-board-card-mark">
            <PageIcon name={known.icon} size={20} />
          </span>
          <span className="sk-board-card-name">{known.title}</span>
        </>
      ) : (
        <>
          <span className="sk sk-board-card-icon" />
          <span className="sk sk-board-card-title" />
        </>
      )}
    </div>
  );
}

function BodyShape({ variant, view, editable, toolbar }: { variant: Variant; view?: ViewShape; editable: boolean; toolbar?: boolean }) {
  switch (variant) {
    case "database":
      return <DatabaseBodyShape view={view} />;
    case "whiteboard":
      return <BoardShape />;
    case "canvas":
      return <span className="sk sk-canvas" aria-hidden="true" />;
    case "list":
      return (
        <div aria-hidden="true" className="sk-page-list">
          <ViewShapeBody type="list" />
        </div>
      );
    default:
      return <DocumentBodyShape editable={editable} toolbar={toolbar} />;
  }
}

function useLabel(variant: Variant) {
  const t = useT();
  return variant === "whiteboard" ? t("Whiteboard wird geöffnet …", "Opening whiteboard …") : t("Seite wird geöffnet …", "Opening page …");
}

type PageLoadingProps = {
  page?: Partial<Pick<Page, "kind" | "font" | "locked" | "title" | "icon" | "icon_size" | "cover" | "journal_date">> | null;
  variant?: Variant;
  fullWidth?: boolean;
  editable?: boolean;
  // Whether the person shows the formatting toolbar, for the server's HTML
  // (components/route-pending.tsx); left out: as the browser knows it.
  toolbar?: boolean;
  view?: ViewShape;
  // false: not the page's placeholder for what looks for one (.page-skeleton)
  // – the server's copies of every shape before the first paint
  // (components/route-pending.tsx), of which only one is ever meant.
  marker?: boolean;
};

/** The classes of the .page-layout around a page that opens (a whiteboard
 *  fills the frame). The frame keeps this element when the page arrives, so
 *  nothing fades in a second time (components/workspace-app.tsx). */
export function pageLoadingLayoutClass(variant: Variant) {
  return `page-layout page-loading${variant === "whiteboard" ? " board-full" : ""}`;
}

/** A page that opens, inside its .page-layout (pageLoadingLayoutClass):
 *  the page's column with the shape of its kind. `page`: what the page tree
 *  knows of it (kind, font, lock, title and icon) – unknown: a document. */
export function PageLoadingContent({ page, variant: given, fullWidth = false, editable = true, toolbar, view, marker = true }: PageLoadingProps) {
  const variant = given ?? pageSkeletonVariant(page?.kind);
  const label = useLabel(variant);
  const follows = usePlaceholderFollows(!marker);
  const board = variant === "whiteboard";
  const known = knownPageHead(page);
  // Locked pages show no handles, no toolbar and no "+ Tag".
  const writable = editable && !page?.locked;
  const kind = variant === "database" ? "database" : board ? "whiteboard" : (page?.kind ?? "document");
  const className = pageContentClass(
    { kind: kind as PageKind, font: page?.font || "sans" },
    { fullWidth, blockRoom: skeletonBlockRoom({ kind: variant, locked: page?.locked }, editable), extra: `${marker ? "page-skeleton" : "route-skeleton"}${board ? " board-full" : ""}` },
  );
  return (
    <div className={className} data-skeleton={variant} data-follows={follows} role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      {board ? (
        <>
          <BoardShape />
          <BoardTitleCardShape known={known} />
        </>
      ) : (
        <>
          {/* A database's compact head, which the tree does not know, has no cover. */}
          <HeadShape properties={writable} known={known} cover={!!page?.cover && variant !== "database"} />
          <BodyShape variant={variant} view={view} editable={writable} toolbar={toolbar} />
        </>
      )}
    </div>
  );
}

/** A page that opens, with its .page-layout. */
export function PageLoading(props: PageLoadingProps) {
  const variant = props.variant ?? pageSkeletonVariant(props.page?.kind);
  return (
    <div className={pageLoadingLayoutClass(variant)}>
      <PageLoadingContent {...props} variant={variant} />
    </div>
  );
}

/** The part of a page whose code still loads (next/dynamic), below the
 *  page's head that is already there: the editor, a database's views, the
 *  board. The element itself takes the loaded part's place (no wrapper:
 *  a whiteboard's canvas is the board's own box). */
export function PageBodyLoading({ variant, view, editable = true }: { variant: Variant; view?: ViewShape; editable?: boolean }) {
  const t = useT();
  const follows = usePlaceholderFollows();
  const label =
    variant === "whiteboard"
      ? t("Whiteboard wird geöffnet …", "Opening whiteboard …")
      : variant === "database"
        ? t("Ansicht wird geladen …", "Loading view …")
        : variant === "document"
          ? t("Dokument wird geöffnet …", "Opening document …")
          : t("Wird geladen …", "Loading …");
  if (variant === "whiteboard") return <BoardShape label={label} follows={follows} />;
  return (
    <div className="page-skeleton page-body-skeleton" data-skeleton={variant} data-follows={follows} role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{label}</span>
      <BodyShape variant={variant} view={view} editable={editable} />
    </div>
  );
}

/** The settings while their code loads: the sidebar's card and, beside it,
 *  a section's head and cards (`home`: the start page's head and tiles). */
export function SettingsScreenLoading({ home = false, marker = true }: { home?: boolean; marker?: boolean }) {
  const t = useT();
  const follows = usePlaceholderFollows(!marker);
  return (
    <div className={`utility-content settings-shell settings-page sv ${marker ? "page-skeleton" : "route-skeleton"}`} data-skeleton="settings" data-follows={follows} data-area="settings" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{t("Wird geladen …", "Loading …")}</span>
      <div className="sv-layout" data-home={home ? "true" : "false"} aria-hidden="true">
        <div className="sk-settings-side">
          <div className="sk-settings-side-scroll">
            <span className="sk sk-settings-search" />
            {[4, 3, 5].map((rows, g) => (
              <div key={g} className="sk-settings-nav-group">
                <span className="sk sk-text sk-settings-nav-heading" />
                {Array.from({ length: rows }, (_, i) => (
                  <span key={i} className="sk-settings-nav-row">
                    <span className="sk sk-settings-nav-icon" />
                    <span className="sk sk-text" />
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="sv-main">
          {home ? (
            <div className="sk-settings-start">
              <header className="settings-home-head">
                <span className="settings-head-icon sk-settings-icon">
                  <span className="sk" />
                </span>
                <div className="sk-settings-head-text">
                  <h1>
                    <span className="sk sk-text" />
                  </h1>
                  <p>
                    <span className="sk sk-text" />
                  </p>
                </div>
              </header>
              <ul className="sk-settings-tiles">
                {Array.from({ length: 6 }, (_, i) => (
                  <li key={i} className="sk sk-settings-tile" />
                ))}
              </ul>
            </div>
          ) : (
            <div className="sk-settings-detail">
              <div className="sk-settings-bar">
                <span className="sk-settings-back">
                  <span className="sk sk-text sk-settings-back" />
                </span>
              </div>
              <nav className="sk-settings-crumbs">
                <span className="sk sk-text sk-settings-crumb" />
              </nav>
              <div className="settings-detail-layout">
                <div className="settings-detail-main">
                  <header className="sk-settings-head">
                    <span className="settings-head-icon sk-settings-icon">
                      <span className="sk" />
                    </span>
                    <div className="sk-settings-head-text">
                      <h1>
                        <span className="sk sk-text" />
                      </h1>
                      <p>
                        <span className="sk sk-text" />
                      </p>
                    </div>
                  </header>
                  <div className="settings-body">
                    <SettingsSkeleton announce={false} />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** "Meetings" while its code or its list loads: the screen's own header and
 *  list area (components/scheduling/meeting-view.tsx shows the same while
 *  the list loads). */
export function MeetingsLoading() {
  const t = useT();
  return (
    <div className="utility-content meetings-screen" data-selected="false">
      <header className="utility-title">
        <CalendarCheck size={30} aria-hidden />
        <h1>{t("Meetings", "Meetings")}</h1>
        <p>{t("Wird geladen …", "Loading …")}</p>
      </header>
      <div className="meetings-body">
        <ListSkeleton rows={4} />
      </div>
    </div>
  );
}

/** "Meine Aufgaben" while its code loads: the screen's heading, the list
 *  below it. */
export function MyTasksLoading() {
  const t = useT();
  return (
    <div className="utility-content">
      <div className="utility-title">
        <CheckSquare size={30} />
        <h1>{t("Meine Aufgaben", "My tasks")}</h1>
        <p>
          {t(
            "Aufgaben, die dir mit @Name gegeben wurden, deine eigenen, die aus deinen Journalen und Einträge aus Datenbanken mit Status, in denen du als Person eingetragen bist.",
            "Tasks given to you with @name, your own, those from your journals and records from databases with a status that list you in a person property.",
          )}
        </p>
      </div>
      <ListSkeleton rows={4} label={t("Aufgaben werden geladen …", "Loading tasks …")} />
    </div>
  );
}

/** A list screen of the app (the inbox, the trash, a tag …) before the
 *  first paint knows which: the utility screens' column, a heading, rows. */
export function UtilityListLoading({ marker = true }: { marker?: boolean }) {
  const t = useT();
  const follows = usePlaceholderFollows(!marker);
  return (
    <div className={`utility-content ${marker ? "page-skeleton" : "route-skeleton"}`} data-skeleton="list" data-follows={follows} role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">{t("Wird geladen …", "Loading …")}</span>
      <div className="sk-utility-head" aria-hidden="true">
        <span className="sk sk-text sk-utility-title" />
        <span className="sk sk-text sk-utility-line" />
      </div>
      <div aria-hidden="true">
        <ViewShapeBody type="list" />
      </div>
    </div>
  );
}
