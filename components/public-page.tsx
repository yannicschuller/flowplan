import { PublicOutline } from "./document-outline";
import { moduleOff, pageModule } from "@/lib/instance-modules";
import { instanceSettings } from "@/lib/instance-settings";
import { EmbedPolicy } from "./consent-embed";
import { coloredChoices } from "./option-chips";
import { LinkFileIcon } from "./link-cell";
import { linkIconHref, showsLinkIcon } from "@/lib/cell-links";
import { choiceChipClass, columnTint } from "@/lib/option-colors";
import { requestClockHours, requestLocale, serverT } from "@/lib/i18n-server";
import { localeTag } from "@/lib/i18n";
import { imageFileId } from "@/lib/page-appearance";
import { isPlainView, splitViewSource } from "@/lib/image-view";
import { CoverView } from "./cover-frame";
import { CoverCreditLine } from "./cover-credit";
import { fileCredit } from "@/lib/file-credits";
import { shownPageIcon } from "@/lib/page-link-icons";
import { pageLocationHash } from "@/lib/page-location";
import { ReadOnlyDocument } from "./read-only-document";
import { publicNotebookSheets } from "@/lib/ink-export";
import { publicBoardItems } from "@/lib/share-canvas";
import { rowOrderRanks } from "@/lib/row-order";
import { PageIcon } from "./ui";
import { notFound } from "next/navigation";
import { cookies, headers } from "next/headers";
import { SHARE_COOKIE, shareState, withShareCookie } from "@/lib/share-access";
import { SharePasswordForm } from "./share-password-form";
import { all, one } from "@/lib/db";
import { database, publicRows as rows, publicRowTitles } from "@/lib/api";
import { publicPage, publicFile, publishedLinkPages, publicationNotice, shareAppearance, type PublicSite } from "@/lib/publication";
import { PersonalFontStyle } from "./personal-font-style";
import { renderedTheme } from "@/lib/custom-domains";
import { workspaceLook } from "@/lib/workspace-fonts";
import { WorkspaceThemeStyle } from "./workspace-theme-style";
import { withPublicationAccent } from "@/lib/workspace-theme";
import { publicPluginIds } from "@/lib/plugins";
import { publicDocumentHtml } from "@/lib/public-document";
import { cellText, computedCells, queryRows } from "@/lib/database";
import { documentPreview } from "@/lib/document-preview";
import {
  configuredGroups,
  databaseGroups,
  groupingField,
} from "@/lib/database-groups";
import { publicText, type PublicReader } from "@/lib/public-value";
import type { ClockHours } from "@/lib/clock-pref";
import { isFormattedText } from "@/lib/inline-markdown";
import { InlineText } from "./inline-text";
import { PublicationCopy } from "./publication-copy";
import { HttpError } from "@/lib/auth";
import { wrapsColumn } from "@/lib/wrap-columns";
import type { Field, Page, Row, View } from "@/lib/types";
import {
  guestFields,
  sharedContent,
  publicFieldIds,
  publicFieldsOf,
  publicTitles,
} from "@/lib/shared-content";
import { fileIdOf, fileUrls } from "@/lib/file-cells";
import { defaultColumnWidth } from "@/lib/column-widths";
import { isViewableImage } from "@/lib/file-image-group";
import { FileThumbnails } from "./file-thumbnails";
import { cardFields, cardRows } from "@/lib/card-fields";
import { CardCheck } from "./card-check";
import { FeedCompact, PublicNotebook, PublicStudy, SharedCanvas, SharedInteractions, WhiteboardStatic } from "./public-parts";
import { isEncryptedPage } from "@/lib/e2ee-server";
import { folderWideFromAbove } from "@/lib/folder-width-server";
import {
  PublicCalendar,
  PublicChart,
  PublicChecklist,
  PublicTimeline,
  publicLayout,
  publicMonth,
} from "./public-views";
import { PublicViewTabs } from "./public-view-tabs";
import { mapAsync } from "../lib/each-async";
import { recordScope } from "@/lib/record-share";
import { renderPublicRecord } from "./public-record";
import { PublicFolder } from "./public-folder";
import { publicFolder, publicFolderState } from "@/lib/folder-share";
import { publicPageClass } from "@/lib/public-page-class";
import { PUBLIC_RECORDS, recordCrumb, recordHref, recordsShown, viewHref, viewScrollKey, viewStateOf, type ViewState } from "@/lib/public-nav";
import { LocalDay } from "./local-day";
import { around, DAY } from "@/lib/text-around";
import { PublicThemeToggle } from "./public-theme-toggle";
import { PublicWidthToggle } from "./public-width-toggle";
import { hasReadingWidth, publicWidthScript } from "@/lib/public-width";
import { PublicSiteNav } from "./public-site-nav";
import { showsSidebar, siteAncestors, siteNodes } from "@/lib/public-site";
import { PublicBackLink, PublicViewMemory } from "./public-view-memory";
import { PublicRecordPeek } from "./public-record-peek";
import { sharedStudyCards } from "@/lib/shared-study";
import { activeUser } from "@/lib/auth";
import { appOrigin } from "@/lib/public-pages";
import { servedOnPublicHost } from "@/lib/public-pages-server";
import { pageRole } from "@/lib/permissions";
import { compactHeaderOn } from "@/lib/compact-header";
import { brandHead, publicBranding } from "@/lib/publication-meta";
import { PublicBrand } from "./public-brand";
import { smallPictureUrl } from "@/lib/small-picture-address";

// A property value on a published page; formatted text (#126) with its
// formatting (no links inside a card that is itself a link; line breaks
// only in the record's properties).
// `reader`: the visitor's language and clock (#1276), the database's sprints.
function publicValue(f: Field, value: unknown, fields: Field[], options: { links: boolean; block?: boolean; reader: PublicReader }) {
  const chips = coloredChoices(f, value);
  if (chips) return chips;
  // "Als Symbol" (#1079): a web address as an icon (a formula's other
  // results show nothing; a URL property's other values stay text).
  if (showsLinkIcon(f)) {
    const href = linkIconHref(f, value);
    if (href) return <LinkFileIcon href={href} text={typeof value === "string" ? value : href} link={options.links} />;
    if (f.type === "formula") return "";
  }
  if (!isFormattedText(f, fields)) return publicText(f, value, { ...options.reader, fields });
  if (typeof value !== "string" || !value.trim()) return "";
  return <InlineText value={value} links={options.links} oneLine={!options.block} />;
}
// The same on a card or in a list, which are links themselves: a checkbox
// with its name, for a box or a "Yes" alone says nothing there.
function cardValue(f: Field, row: Pick<Row, "cells">, fields: Field[], reader: PublicReader) {
  const value = row.cells[f.id];
  if (f.type === "checkbox")
    return <CardCheck name={f.name} checked={value === true} state={value === true ? reader.t("Abgehakt", "Checked") : reader.t("Nicht abgehakt", "Not checked")} />;
  const text = publicValue(f, value, fields, { links: false, reader });
  return typeof value === "boolean" ? <>{f.name}: {text}</> : text;
}

type PublishedPageProps = {
  token: string;
  // The verified custom domain the page is served under (lib/custom-domains.ts):
  // short addresses, no copying into a workspace.
  customHost?: string | null;
  pageId?: string;
  rowId?: string;
  viewId?: string;
  month?: string;
  // The part of a deck's cards shown by its study view (1, 2, …).
  cards?: string;
  // The address's query: the view's state that a record opened from it
  // keeps for "← Back to …" (#393, lib/public-nav.ts).
  query?: Record<string, string | string[] | undefined>;
};
// A link with an end date or a password (lib/share-access.ts): after its end
// a short note, without the unlock cookie the password form. Everything
// else is rendered with the cookie in hand, so every check sees it.
export async function PublishedPage(props: PublishedPageProps) {
  const unlock = (await cookies()).get(SHARE_COOKIE)?.value;
  const state = await shareState(props.token, unlock);
  if (state === "missing") notFound();
  if (state !== "open") {
    const t = await serverT();
    return (
      <main className="public-page share-gate">
        <PublicBrand brand={await brandHead()} place={t("Geteilte Seite", "Shared page")} />
        <section className="share-gate-card">
          {state === "expired" ? (
            <>
              <h1>{t("Link abgelaufen", "Link expired")}</h1>
              <p className="muted">
                {t("Dieser Link ist abgelaufen. Bitte frage die Person, die ihn geteilt hat, nach einem neuen.", "This link has expired. Please ask the person who shared it for a new one.")}
              </p>
            </>
          ) : (
            <>
              <h1>{t("Passwort erforderlich", "Password required")}</h1>
              <p className="muted">{t("Diese Seite ist mit einem Passwort geschützt.", "This page is protected with a password.")}</p>
              <SharePasswordForm token={props.token} />
            </>
          )}
        </section>
      </main>
    );
  }
  return withShareCookie(unlock, async () => {
    // A shared or published record (#231): that record alone, at the
    // link's own address – another page id or ?row= is not found.
    let record;
    try {
      record = await recordScope(props.token);
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) notFound();
      throw e;
    }
    if (record) {
      // An included sub-page of the record (#231): a page of the share
      // (publicPage answers 404 for anything else).
      if (props.pageId) return renderPublishedPage(props);
      if (props.rowId && props.rowId !== record.row.id) notFound();
      return await renderPublicRecord(record);
    }
    return renderPublishedPage(props);
  });
}
async function renderPublishedPage({
  token,
  customHost,
  pageId,
  rowId,
  viewId,
  month: monthParam,
  cards: cardsParam,
  query,
}: PublishedPageProps) {
  const t = await serverT();
  // On the address for public pages (#819): no session of the app.
  const publicHost = await servedOnPublicHost();
  let context;
  try {
    context = await publicPage(token, pageId);
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) notFound();
    throw e;
  }
  const { page, root, pages } = context;
  // A page whose kind is switched off for the instance (#386): not available.
  if (await moduleOff(pageModule(page)))
    return (
      <main className="public-page">
        <PublicBrand brand={await brandHead(root.workspace_id)} />
        <h1>{page.title || t("Ohne Titel", "Untitled")}</h1>
        <p>{t("Diese Seite ist nicht verfügbar: Seiten dieser Art sind auf dieser Instanz ausgeschaltet.", "This page is not available: pages of this kind are switched off on this instance.")}</p>
      </main>
    );
  // Links between the published pages show their icons (#96).
  const linkPages = await publishedLinkPages(token, pages);
  const linkIcon = (pageId: string) => {
    const target = linkPages.find((l) => l.id === pageId);
    return shownPageIcon(target?.icon, target?.kind);
  };
  const d = page.kind === "database" ? (await database(page.id)) : null;
  const visible = d?.fields.filter(publicFieldsOf(d.fields));
  // Views are published with their filters, sorting and order when their
  // layout only needs public properties; forms are never listed.
  const publicViews = (d?.views || []).filter((v) =>
    publicLayout(v, d!.fields, d!.settings?.study, d!.settings),
  );
  const month = publicMonth(monthParam);
  // Without a publishable view the first one is shown as a plain table.
  const activeView: View | undefined =
    publicViews.find((v) => v.id === viewId) ||
    publicViews[0] ||
    (d?.views[0] && { ...d.views[0], type: "table", flowlet: undefined });
  // The view's state (#393): records opened from the view keep it in their
  // address, and their page links back to it.
  const viewState: ViewState = { ...viewStateOf({ view: viewId, month: monthParam, cards: cardsParam, ...query }), view: activeView?.id };
  const ranks = rowOrderRanks(activeView?.rowOrder);
  const allRecords = d ? (await rows(page.id)) : [];
  const records =
    d && activeView
      ? queryRows(
          allRecords.map((r) => ({ ...r, cells: computedCells(r, d.fields) })),
          d.fields,
          activeView,
        )
      : allRecords.sort(
          (a, b) =>
            (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity) ||
            a.position - b.position,
        );
  // Table, list and gallery show the records in parts (the feed has its own).
  const show = recordsShown(viewState.show);
  const part = records.slice(0, show);
  // Table, list, gallery and feed; the other views say it themselves.
  const none = !records.length && <p className="muted">{t("Keine Einträge.", "No records.")}</p>;
  // Images are shown only when the publication serves them.
  const publicImage = async (url: unknown) => {
    const fid = typeof url === "string" ? imageFileId(url) : undefined;
    if (!fid) return undefined;
    try {
      await publicFile(token, fid);
      return `/api/share/${token}/files/${fid}`;
    } catch {
      return undefined;
    }
  };
  const record = rowId && d ? allRecords.find((r) => r.id === rowId) : null;
  if (rowId && !record) notFound();
  // Files cells of a published table with "Zellen umbrechen" (#1311):
  // thumbnails of the images. The names and types of the database's own
  // uploads, read for all rows at once; other files stay names.
  const wraps = (f: Field) => !!activeView && wrapsColumn(activeView, f.id);
  const filesFields = d && !record ? (visible || []).filter((f) => f.type === "files" && wraps(f)) : [];
  const tableFiles = new Map<string, { name: string; mime: string }>();
  if (filesFields.length) {
    const ids = [...new Set(part.flatMap((r) => filesFields.flatMap((f) => fileUrls(r.cells[f.id]).map(fileIdOf).filter((x): x is string => !!x))))];
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      for (const file of await all<{ id: string; name: string; mime: string }>(
        `SELECT id,name,mime FROM files WHERE page_id=? AND deleted_at IS NULL AND id IN (${part.map(() => "?").join(",")})`,
        page.id,
        ...part,
      ))
        tableFiles.set(file.id, { name: file.name, mime: file.mime });
    }
  }
  const publicFileCell = (f: Field, value: unknown) => {
    const files = fileUrls(value).flatMap((url) => {
      const fid = fileIdOf(url);
      const file = fid ? tableFiles.get(fid) : undefined;
      if (!fid) return [{ url, name: url, image: false }];
      return file ? [{ url: `/api/share/${token}/files/${fid}`, name: file.name, image: isViewableImage(file.mime) }] : [];
    });
    if (!files.length) return "";
    return (
      <FileThumbnails
        files={files}
        columnWidth={activeView?.columnWidths?.[f.id] || defaultColumnWidth(f, false)}
        t={t}
        chip={(file) => (
          <a key={file.url} className="file-chip" href={file.url} rel="noopener noreferrer" target="_blank">
            <span className="file-chip-name">{file.name}</span>
          </a>
        )}
      />
    );
  };
  // "Kompakter Kopf" (#1078): a published database follows the setting.
  const compactHead = !!d && !record && compactHeaderOn(page, d.settings);
  const html = record
    ? String(
        (await one("SELECT html FROM row_documents WHERE row_id=?", record.id))?.html ||
          record.content ||
          "",
      )
    : String(
        (await one("SELECT html FROM documents WHERE page_id=?", page.id))?.html || "",
      );
  let iconUrl = page.icon;
  const iconId = imageFileId(page.icon);
  if (iconId) {
    try {
      await publicFile(token, iconId);
      iconUrl = `/api/share/${token}/files/${iconId}`;
    } catch {
      iconUrl = "";
    }
  }
  let coverUrl: string | undefined;
  const coverView = splitViewSource(page.cover || "").view;
  const coverId = imageFileId(page.cover);
  if (coverId) {
    try {
      await publicFile(token, coverId);
      coverUrl = `/api/share/${token}/files/${coverId}`;
    } catch {}
  }
  // A cover from the image library (#831) names its photographer.
  const coverCredit = coverUrl ? await fileCredit(coverId) : null;
  // Only real publications (not private share links) show metadata and
  // copying, and follow the publisher's choice of the arrow after links to
  // the web (#217: a class on the root, app/globals.css).
  const publication =
    root.public_token === token
      ? await publicationNotice(root.id)
      : undefined;
  const readerLocale = await requestLocale();
  const tag = localeTag(readerLocale);
  // Times of date properties without their own format (#1276).
  const hours = await requestClockHours(readerLocale);
  const reader: PublicReader = { t, tag, hours, sprints: d?.settings?.sprints };
  const titles = publicTitles(d?.fields || [], reader);
  const titleOf = (r: Row) => titles(r.cells) || t("Ohne Titel", "Untitled");
  const date = (value: string | null | undefined) => value && <LocalDay long at={Date.parse(value.replace(" ", "T") + "Z")} tag={tag} />;
  const href = (id: string) =>
    customHost ? `/${id === root.id ? "" : id}` : `/share/${token}${id === root.id ? "" : "/" + id}`;
  const rowHref = (rowId: string) => recordHref(href(page.id), rowId, viewState);
  const moreHref = viewHref(href(page.id), { ...viewState, show: String(show + PUBLIC_RECORDS) });
  const more = <MoreRecords left={records.length - show} href={`${moreHref}#more`} t={t} />;
  const viewTabs = publicViews.length > 1 && (
    <PublicViewTabs
      label={t("Ansichten", "Views")}
      tabs={publicViews.map((v) => ({ id: v.id, name: v.name, href: `${href(page.id)}?view=${encodeURIComponent(v.id)}`, active: v.id === activeView?.id }))}
    />
  );
  // A record opened from one of the views (its address names it, #393):
  // "← Back to <view>" with the same month, scale and scroll position.
  const fromView = record && d && viewId && activeView?.id === viewId ? activeView : undefined;
  const viewKey = viewScrollKey(page.id, viewState);
  // The record's title as the path's last item, unless visitors may not read it.
  const crumb = record && d ? recordCrumb(record.cells, d.fields, publicFieldIds(d.fields)) : null;
  const crumbFull = record && d && crumb ? recordCrumb(record.cells, d.fields, publicFieldIds(d.fields), Infinity) : null;
  // The look an owner chose for the publication (logo, accent, footer).
  const theme = publication ? (await renderedTheme(token, root.id)) : null;
  // The workspace's own logo (#1127, lib/branding.ts), else the host's or
  // the instance's; the publication's own logo comes first.
  const branding = await publicBranding(root.workspace_id);
  // Page icon placement, font and done tasks as the person who shared or
  // published the page sees them (#526, lib/public-appearance.ts).
  const look = await shareAppearance(token);
  // Blocks of block extensions their owners did not allow on published
  // pages keep only their text (lib/public-document.ts).
  const shownPlugins = await publicPluginIds(root.workspace_id);
  // The page's or a record's content, the same way everywhere it is shown (#899).
  const documentHtml = (value: string, row?: string) =>
    publicDocumentHtml(value, { token, pages, page, row, plugins: shownPlugins, customHost: !!customHost, hours, locale: readerLocale });
  const children = pages.filter((p) => p.parent_id === page.id);
  // The side bar (lib/public-site.ts): a publication with more than one
  // page, unless its publisher switched it off. A published space is named
  // after the space.
  const site: PublicSite | null = publication && "site" in context ? (context.site as PublicSite | null) : null;
  const siteTitle = site?.space?.name || root.title;
  const nodes = showsSidebar(site, pages.length)
    ? siteNodes(pages, root.id).map((n) => ({ ...n, href: href(n.id), icon: linkIcon(n.id) }))
    : null;
  const above = nodes ? siteAncestors(nodes, page.id) : [];
  // Edit links of whiteboards and notebooks: the app's editor through the
  // link (#280, components/shared-canvas.tsx), the picture until it starts.
  const liveCanvas =
    (page.kind === "notebook" || page.kind === "whiteboard") && context.role === "editor" && !page.locked && !(await isEncryptedPage(page));
  // Normal or full width for readers (#2084, lib/public-width.ts): from the
  // owner's setting; databases, whiteboards and notebooks have no choice.
  const wide = !!page.full_width || (await folderWideFromAbove(page));
  const widthChoice = hasReadingWidth(page.kind);
  const canvas = (picture: React.ReactNode) =>
    liveCanvas ? (
      <SharedCanvas
        token={token}
        pageId={page.id}
        kind={page.kind as "whiteboard" | "notebook"}
        title={page.title}
        pages={pages.map((p) => ({ id: p.id, title: p.title, kind: p.kind }))}
      >
        {picture}
      </SharedCanvas>
    ) : (
      picture
    );
  return (
    <main
      className={`${publicPageClass({ wide, database: page.kind === "database", compactHeader: compactHead, externalLinkIcon: !publication || !!publication.external_link_icon, appearance: look })}${nodes ? " with-site-nav" : ""}`}
      suppressHydrationWarning
    >
      {/* The reader's width before the text is painted. */}
      {widthChoice && <script nonce={(await headers()).get("x-nonce") || undefined} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: publicWidthScript(root.id) }} />}
      {/* Past the tree of pages: the first Tab stop of a published site. */}
      {nodes && (
        <a className="skip-link" href="#page-title">
          {t("Zum Inhalt", "Skip to content")}
        </a>
      )}
      {/* The look of the workspace (#196) with the publication's own accent
          over it – its palette derived for light and dark (#732). */}
      <WorkspaceThemeStyle look={withPublicationAccent(await workspaceLook(root.workspace_id), theme?.accent)} fontUrl={(id) => `/api/share/${token}/fonts/${id}`} />
      {/* The sharer's font over it (#512, #526): only the bundled faces. */}
      <PersonalFontStyle font={look.font} />
      {/* Google embeds (#1095): a link card while the administrators switched them off. */}
      <EmbedPolicy google={(await instanceSettings()).googleEmbeds} />
      <header className="public-header">
        {nodes && (
          <PublicSiteNav
            title={siteTitle}
            homeHref={href(root.id)}
            nodes={nodes}
            currentId={page.id}
            open={[page.id, ...above]}
            searchUrl={`/api/share/${token}/search`}
          />
        )}
        {theme?.logo ? (
          <a href={href(root.id)} className="public-brand public-logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={theme.logo} alt={siteTitle} />
          </a>
        ) : branding.logo ? (
          <a href={href(root.id)} className="public-brand public-logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={branding.logo} alt={branding.own ? branding.workspaceName : siteTitle} />
            {!customHost && <span className="muted">/ {t("Geteilte Seite", "Shared page")}</span>}
          </a>
        ) : customHost ? (
          <a href="/" className="public-brand">
            {siteTitle}
          </a>
        ) : (
          <PublicBrand brand={{ logo: null, name: branding.siteName }} place={t("Geteilte Seite", "Shared page")} />
        )}
        <span className="public-header-tools">
          {widthChoice && <PublicWidthToggle id={root.id} own={wide} />}
          <PublicThemeToggle />
        </span>
      </header>
      {publication && (
        <div className="publication-meta">
          <span className="muted">
            {publication.published_at && around(t(`Veröffentlicht am ${DAY} · `, `Published on ${DAY} · `), date(publication.published_at))}
            {t("Zuletzt geändert am", "Last changed on")}{" "}{date(page.updated_at)}
          </span>
          {/* On the address for public pages (#819) there is no session: the
              copy happens on the app's address. */}
          {!!publication.allow_copy && !customHost && (
            <PublicationCopy token={token} appHref={publicHost ? `${appOrigin()}/share/${token}?copy=1` : undefined} autoOpen={query?.copy === "1"} />
          )}
        </div>
      )}
      {fromView && (
        <PublicBackLink href={viewHref(href(page.id), viewState)} storageKey={viewKey}>
          <span aria-hidden="true">←</span> {t(`Zurück zu ${fromView.name}`, `Back to ${fromView.name}`)}
        </PublicBackLink>
      )}
      {(page.id !== root.id || record) && (
        <nav className="public-breadcrumb" aria-label={t("Pfad", "Path")}>
          {nodes ? (
            // With the side bar: every page above this one (a published
            // space starts with its name).
            <>
              {site?.space && <a href={href(root.id)}>{site.space.name}</a>}
              {[...above].reverse().map((pid, i) => (
                <span key={pid}>
                  {(i > 0 || site?.space) && " / "}
                  <a href={href(pid)}>{nodes.find((n) => n.id === pid)?.title}</a>
                </span>
              ))}
              {(above.length > 0 || site?.space) && " / "}
              <a href={href(page.id)}>{page.title}</a>
            </>
          ) : (
            <a href={href(root.id)}>{root.title}</a>
          )}
          {!nodes && page.id !== root.id && (
            <>
              {" "}
              / <a href={href(page.id)}>{page.title}</a>
            </>
          )}
          {record && (
            <>
              {" / "}
              <span className="public-breadcrumb-current" aria-current="page" title={crumbFull || undefined}>
                {crumb || t("Eintrag", "Record")}
              </span>
            </>
          )}
        </nav>
      )}
      {page.cover && !compactHead && (
        <div
          className="public-cover"
          style={{
            backgroundColor: /^#[a-f\d]{3,8}$/i.test(page.cover)
              ? page.cover
              : undefined,
          }}
        >
          {coverUrl &&
            (isPlainView(coverView) ? (
              <img
                src={coverUrl}
                alt={t("Seiten-Cover", "Page cover")}
                style={{ objectPosition: `50% ${page.cover_position ?? 50}%` }}
              />
            ) : (
              // Cropped or turned (#804).
              <CoverView src={coverUrl} view={coverView} position={`50% ${page.cover_position ?? 50}%`} alt={t("Seiten-Cover", "Page cover")} />
            ))}
          {coverCredit && <CoverCreditLine credit={coverCredit} t={t} />}
        </div>
      )}
      {compactHead ? (
        // "Kompakter Kopf" (#1078): the title and the views in one row,
        // without icon and cover.
        <div className="public-compact-head">
          <h1 id="page-title" tabIndex={-1}>{page.title}</h1>
          {viewTabs}
        </div>
      ) : !record && look.pageIcon === "inline" ? (
        // "Neben dem Titel" (#214, #526, app/page-icon-inline.css).
        <div className="public-title">
          <span className="public-title-icon">
            <PageIcon name={shownPageIcon(iconUrl, page.kind)} size={40} />
          </span>
          <h1 id="page-title" tabIndex={-1}>{page.title}</h1>
        </div>
      ) : (
        <>
          {!record && <PageIcon name={shownPageIcon(iconUrl, page.kind)} size={40} />}
          <h1 id="page-title" tabIndex={-1}>{record && d ? titles(computedCells(record, d.fields)) || t("Ohne Titel", "Untitled") : page.title}</h1>
        </>
      )}
      {d && !record && !compactHead && viewTabs}
      {page.kind === "folder" ? (
        <PublicFolder
          {...await publicFolder(token, page, publicFolderState(query))}
          state={publicFolderState(query)}
          path={href(page.id)}
          empty={!pages.some((p) => p.parent_id === page.id)}
          folders={pages.some((p) => p.parent_id === page.id && p.kind === "folder")}
          zip={`/api/share/${token}/folders/${page.id}/zip`}
        />
      ) : page.kind === "notebook" ? (
        canvas(<PublicNotebook label={page.title} sheets={await publicNotebookSheets(page, token)} />)
      ) : page.kind === "whiteboard" ? (
        canvas(<WhiteboardStatic
          height={640}
          pages={pages.map((p) => ({ id: p.id, title: p.title, kind: p.kind }))}
          // What the link's live projection shows (lib/share-canvas.ts):
          // images and preview pictures only through the share (#898).
          items={await publicBoardItems(token, page, new Set(pages.map((p) => p.id)))}
        />)
      ) : d && !record && activeView?.type === "study" ? (
        await publicStudySection({
          token,
          page,
          view: activeView,
          part: cardsParam,
          link: (part) => `${href(page.id)}?view=${encodeURIComponent(activeView.id)}${part > 1 ? `&cards=${part}` : ""}`,
          member: !customHost && !publicHost,
        })
      ) : d && !record && activeView?.type === "calendar" ? (
        <PublicCalendar
          records={records}
          titleOf={titleOf}
          fields={d.fields}
          view={activeView}
          month={month}
          monthLink={(m) =>
            `${href(page.id)}?view=${encodeURIComponent(activeView.id)}&month=${m}`
          }
          recordLink={(r) => rowHref(r.id)}
          editable={context.role === "editor" && !page.locked}
          token={token}
          pageId={page.id}
        />
      ) : d && !record && activeView?.type === "timeline" ? (
        <PublicTimeline
          pageId={page.id}
          records={records}
          titleOf={titleOf}
          fields={d.fields}
          view={activeView}
          recordLink={(r) => rowHref(r.id)}
          sprints={reader.sprints}
        />
      ) : d && !record && activeView?.type === "feed" ? (
        <div className={activeView.feed?.columns === 2 ? "public-feed two-columns" : "public-feed"}>
          {none}
          {await mapAsync(records.slice(0, 50), async (r) => {
            const body = String(
              (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", r.id))?.html || r.content || "",
            );
            return (
              <article key={r.id} className="public-feed-entry">
                <h2>
                  <a href={rowHref(r.id)}>
                    {titleOf(r)}
                  </a>
                </h2>
                <p className="public-feed-meta">
                  {(visible || [])
                    .filter((f) => f.id !== d.fields[0]?.id && r.cells[f.id] != null && r.cells[f.id] !== "")
                    .slice(0, 4)
                    .map((f) => (
                      <span key={f.id}>
                        {f.name}: {publicValue(f, r.cells[f.id], d.fields, { links: true, reader })}
                      </span>
                    ))}
                </p>
                {body.trim() &&
                  (activeView.feed?.content === "compact" ? (
                    // Compact content (#939): cut to a fixed height, as in the app.
                    <FeedCompact>
                      <ReadOnlyDocument shareToken={token} linkPages={linkPages} html={await documentHtml(body, r.id)} />
                    </FeedCompact>
                  ) : (
                    <ReadOnlyDocument shareToken={token} linkPages={linkPages} html={await documentHtml(body, r.id)} />
                  ))}
              </article>
            );
          })}
          {records.length > 50 && (
            <p className="muted">{records.length === 51 ? t("1 weiterer Eintrag – in der Tabelle oder Liste zu sehen.", "1 more record – visible in the table or list.") : <>{records.length - 50} {t("weitere Einträge – in der Tabelle oder Liste zu sehen.", "more records – visible in the table or list.")}</>}</p>
          )}
        </div>
      ) : d && !record && activeView?.type === "checklist" ? (
        <PublicChecklist
          records={records}
          titleOf={titleOf}
          fields={d.fields}
          view={activeView}
          settings={d.settings}
          value={(f, r) => cardValue(f, r, d.fields, reader)}
          recordLink={(r) => rowHref(r.id)}
        />
      ) : d && !record && activeView?.type === "chart" ? (
        <PublicChart records={records} fields={d.fields} view={activeView} sprints={reader.sprints} />
      ) : d && !record && activeView?.type === "board" ? (
        <PublicBoard
          records={records}
          titleOf={titleOf}
          fields={d.fields}
          view={activeView}
          visible={visible || []}
          link={(r) => rowHref(r.id)}
          reader={reader}
          show={show}
          more={moreHref}
        />
      ) : d && !record && activeView?.type === "gallery" ? (
        <>
        <div className="gallery gallery-size-medium public-gallery">
          {none}
          {await mapAsync(part, async (r, i) => {
            const image =
              await publicImage(r.cover) ||
              await publicImage(documentPreview(String(r.content || "")).image);
            return (
              <a
                key={r.id}
                id={i && i === show - PUBLIC_RECORDS ? "more" : undefined}
                className="record-card"
                href={rowHref(r.id)}
              >
                {image && (
                  <span className="gallery-cover">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={smallPictureUrl(image, 960)} alt="" loading="lazy" decoding="async" />
                  </span>
                )}
                <strong>
                  {titleOf(r)}
                </strong>
                <span className="card-properties">
                  {cardRows(cardFields(visible || [], r.cells, [d.fields[0]?.id])).map((row) => (
                    <span key={row.kind} className={`card-row card-row-${row.kind}`}>
                      {row.fields.map((f) => (
                        <span key={f.id}>{cardValue(f, r, d.fields, reader)}</span>
                      ))}
                    </span>
                  ))}
                </span>
              </a>
            );
          })}
        </div>
        {more}
        </>
      ) : d && !record && activeView?.type === "list" ? (
        <>
        <div className="record-list public-list">
          {none}
          {part.map((r, i) => (
            <a
              key={r.id}
              id={i && i === show - PUBLIC_RECORDS ? "more" : undefined}
              className="record-list-item"
              href={rowHref(r.id)}
            >
              <span>{titleOf(r)}</span>
              <span className="record-list-properties">
                {cardFields(visible || [], r.cells, [d.fields[0]?.id], { unticked: false })
                  .map((f) => (
                    <span key={f.id}>
                      {cardValue(f, r, d.fields, reader)}
                    </span>
                  ))}
              </span>
            </a>
          ))}
        </div>
        {more}
        </>
      ) : d && !record ? (
        <>
        <div className="data-table-scroll">
          {/* "Zellen umbrechen" (#638): the view's setting, as in the app. */}
          <table className={visible?.some(wraps) ? "data-table some-wrap" : "data-table"}>
            <thead>
              <tr>
                {visible?.map((f) => (
                  <th key={f.id}>{f.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {part.map((r: Row, i) => (
                <tr key={r.id} id={i && i === show - PUBLIC_RECORDS ? "more" : undefined}>
                  {visible?.map((f) => {
                    const value =
                      f.id === "title" ? (
                        <a href={rowHref(r.id)}>
                          {(f.id === d.fields[0].id ? titles(r.cells) : cellText(r.cells[f.id])) || t("Ohne Titel", "Untitled")}
                        </a>
                      ) : filesFields.includes(f) ? (
                        publicFileCell(f, r.cells[f.id])
                      ) : (
                        publicValue(f, r.cells[f.id], d.fields, { links: true, block: wraps(f), reader })
                      );
                    return (
                      <td key={f.id} className={wraps(f) ? "wrap-cell" : undefined}>
                        {wraps(f) ? <span className={f.type === "files" ? "cell-wrap cell-files" : "cell-wrap"}>{value}</span> : value}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {none}
        </div>
        {more}
        </>
      ) : (
        <>
          {record && d && (
            <dl className="public-properties">
              {guestFields(d.fields, pages)
                .filter((f) => f.id !== d.fields[0]?.id)
                .map((f) => (
                  <div key={f.id}>
                    <dt>{f.name}</dt>
                    <dd>
                      {f.type === "relation" ? (
                        <PublicRelation
                          ids={record.cells[f.id]}
                          target={f.relationPage!}
                          reader={reader}
                          link={(pid, rid) => `${href(pid)}?row=${rid}`}
                        />
                      ) : f.type === "files" ? (
                        <PublicFiles
                          value={record.cells[f.id]}
                          token={token}
                          pageId={page.id}
                        />
                      ) : (
                        publicValue(f, record.cells[f.id], d.fields, { links: true, block: true, reader }) || "—"
                      )}
                    </dd>
                  </div>
                ))}
            </dl>
          )}
          <PublicOutline windowMin={nodes ? 1280 : undefined} />
          <ReadOnlyDocument
            className={`font-${page.font}`}
            captionNumbers={!record && !!page.caption_numbers}
            shareToken={token}
            linkPages={linkPages}
            title={page.title}
            html={await documentHtml(html, record?.id)}
          />
        </>
      )}
      {/* The list of sub-pages; with the side bar only below 1024 px, where
          the side bar is a closed drawer (app/public-site.css). */}
      {!record && children.length > 0 && (
        <nav className={`public-children${nodes ? " with-site-nav" : ""}`} aria-label={t("Unterseiten", "Sub-pages")}>
          <h2>{t("Unterseiten", "Sub-pages")}</h2>
          {children.map((p) => (
            <a key={p.id} href={href(p.id)}>
              <PageIcon name={linkIcon(p.id)} /> {p.title}
              <span>→</span>
            </a>
          ))}
        </nav>
      )}
      {d && !record && <PublicViewMemory storageKey={viewKey} />}
      {/* Wide windows: records open beside the view (#392). */}
      {d && !record && <PublicRecordPeek />}
      <SharedInteractions
        key={`${page.id}:${rowId || ""}`}
        token={token}
        initial={await sharedContent(token, page.id, rowId)}
        guestComments={root.public_token !== token}
      />
      {theme?.footer && <footer className="public-theme-footer">{theme.footer}</footer>}
      {/* The attribution stays with every workspace or instance branding
          (#1127); only a publication's own "hide branding" on its custom
          domain (older, per publication) leaves it out. */}
      {!theme?.hideBranding && (
        <footer className="home-footnote">{t("Mit Flowplan veröffentlicht", "Published with Flowplan")}</footer>
      )}
    </main>
  );
}
async function PublicBoard({
  records,
  titleOf,
  fields,
  view,
  visible,
  link,
  reader,
  show,
  more,
}: {
  records: Row[];
  fields: Field[];
  view: View;
  visible: Field[];
  link: (row: Row) => string;
  titleOf: (row: Row) => string;
  reader: PublicReader;
  // So many cards per column, and the address of the same board with more.
  show: number;
  more: string;
}) {
  const t = await serverT();
  const field = groupingField(fields, view);
  // Groups by people or relations would reveal hidden data.
  const groups =
    field && visible.some((f) => f.id === field.id)
      ? configuredGroups(databaseGroups(records, field, {}, [], t, { fields, zone: "UTC", hours: reader.hours, tag: reader.tag }), view)
      : [{ key: "all", label: t("Alle Einträge", "All records"), value: null, rows: records }];
  const tint = (g: { value: unknown; label: string }) => {
    const color = view.tintColumns !== false && field?.optionColors ? columnTint(field, g.value === null ? null : g.label) : undefined;
    return color ? ` column-tinted opt-${color}` : "";
  };
  return (
    <div className={`board public-board${view.tintColumns !== false && field?.optionColors ? " board-tinted" : ""}`}>
      {groups.map((g, column) => (
        <section
          // Tinted with the option's colour (#1014) unless the view says not.
          className={`board-column${tint(g)}`}
          key={g.key}
          aria-label={t(`Gruppe ${g.label}`, `Group ${g.label}`)}
        >
          <header>
            <span className={field && g.value !== null && field.optionColors ? choiceChipClass(field, g.label) : "tag tag-gray"} title={g.label}>{g.label}</span>
            <span className="muted">{g.rows.length}</span>
          </header>
          {g.rows.slice(0, show).map((r, i) => (
            <a key={r.id} id={i && i === show - PUBLIC_RECORDS ? `more-${column}` : undefined} className="record-card" href={link(r)}>
              <strong>
                {titleOf(r)}
              </strong>
              {/* In fixed lines, as in the app (#1014). */}
              <span className="card-properties">
                {cardRows(cardFields(visible, r.cells, [fields[0]?.id, field?.id])).map((row) => (
                  <span key={row.kind} className={`card-row card-row-${row.kind}`}>
                    {row.fields.map((f) => (
                      <span key={f.id}>{cardValue(f, r, fields, reader)}</span>
                    ))}
                  </span>
                ))}
              </span>
            </a>
          ))}
          <MoreRecords left={g.rows.length - show} href={`${more}#more-${column}`} t={t} />
        </section>
      ))}
    </div>
  );
}
// The rest of a view: a link, so it needs no JavaScript and is followed by
// search engines. It leads to the first record that was not there yet.
function MoreRecords({ left, href, t }: { left: number; href: string; t: PublicReader["t"] }) {
  if (left <= 0) return null;
  return (
    <a className="button public-more" href={href}>
      {t(`Weitere anzeigen (${left})`, `Show more (${left})`)}
    </a>
  );
}

// Related records of a shared database, linked to their public pages.
async function PublicRelation({
  ids,
  target,
  link,
  reader,
}: {
  ids: unknown;
  target: string;
  reader: PublicReader;
  link: (pageId: string, rowId: string) => string;
}) {
  const t = await serverT();
  const list = Array.isArray(ids) ? (ids as string[]).slice(0, 50) : [];
  if (!list.length) return <>—</>;
  const titles = await publicRowTitles(target, list);
  const { fields } = await database(target);
  const titleOf = publicTitles(fields, reader);
  return (
    <span className="public-relations">
      {list
        .filter((rid) => titles.has(rid))
        .map((rid) => (
          <a key={rid} href={link(target, rid)}>
            {titleOf({ [fields[0]?.id]: titles.get(rid) }) || t("Ohne Titel", "Untitled")}
          </a>
        ))}
    </span>
  );
}
// Files of a published record; external links stay external.
async function PublicFiles({
  value,
  token,
  pageId,
}: {
  value: unknown;
  token: string;
  pageId: string;
}) {
  const urls = fileUrls(value);
  if (!urls.length) return <>—</>;
  return (
    <span className="public-relations">
      {await mapAsync(urls, async (url) => {
        const fid = fileIdOf(url);
        if (!fid)
          return (
            <a key={url} href={url} rel="noopener noreferrer" target="_blank">
              {url}
            </a>
          );
        const file = await one<{ name: string }>(
          "SELECT name FROM files WHERE id=? AND page_id=?",
          fid,
          pageId,
        );
        return file ? (
          <a key={url} href={`/api/share/${token}/files/${fid}`}>
            {file.name}
          </a>
        ) : null;
      })}
    </span>
  );
}

// The study view of a shared deck (lib/shared-study.ts): its cards in parts
// of 100 to browse, practice in the browser, and for a signed-in member of
// the workspace "In Flowplan lernen" (not on a custom domain, which has no
// session of the app): the deck in the app on this view with the session
// started, the person's own learning state (#340).
const BROWSE_PART = 100;
async function publicStudySection({
  token,
  page,
  view,
  part: partParam,
  link,
  member,
}: {
  token: string;
  page: { id: string; title: string };
  view: View;
  part?: string;
  link: (part: number) => string;
  member: boolean;
}) {
  const part = Math.max(1, Math.min(10_000, Math.floor(Number(partParam) || 1)));
  const answer = await sharedStudyCards(token, { pageId: page.id, viewId: view.id, offset: (part - 1) * BROWSE_PART, limit: BROWSE_PART });
  let memberHref: string | undefined;
  if (member) {
    const user = await activeUser().catch(() => null);
    const full = user ? await one<Page>("SELECT * FROM pages WHERE id=?", page.id) : null;
    if (user && full && (await pageRole(user, full).catch(() => null))) memberHref = `/${pageLocationHash({ pageId: page.id, viewId: view.id, study: true })}`;
  }
  return (
    <PublicStudy
      token={token}
      pageId={page.id}
      viewId={view.id}
      title={page.title}
      cards={answer.cards}
      total={answer.total}
      first={answer.offset + 1}
      pages={{ previous: part > 1 ? link(part - 1) : undefined, next: answer.offset + BROWSE_PART < answer.total ? link(part + 1) : undefined }}
      memberHref={memberHref}
    />
  );
}
