// A single shared or published record (#231, lib/record-share.ts): its
// cover, icon, title, the properties chosen for visitors and its document –
// no database, no views, no other records. The path above starts at the
// record itself; links inside its document to other pages and records are
// removed (publishedHtml with the share's pages, none yet).
import { coloredChoices } from "./option-chips";
import { LinkFileIcon } from "./link-cell";
import { linkIconHref, showsLinkIcon } from "@/lib/cell-links";
import { databaseSettings } from "@/lib/database-settings";
import { requestClockHours, requestLocale, serverT } from "@/lib/i18n-server";
import type { ClockHours } from "@/lib/clock-pref";
import { localeTag } from "@/lib/i18n";
import { imageFileId } from "@/lib/page-appearance";
import { isPlainView, splitViewSource } from "@/lib/image-view";
import { CoverView } from "./cover-frame";
import { CoverCreditLine } from "./cover-credit";
import { fileCredit } from "@/lib/file-credits";
import { ReadOnlyDocument } from "./read-only-document";
import { PublicOutline } from "./document-outline";
import { PageIcon } from "./ui";
import { publicFile, publishedHtml, publishedLinkPages, shareAppearance } from "@/lib/publication";
import { publicAppearanceClasses } from "@/lib/public-appearance";
import { PersonalFontStyle } from "./personal-font-style";
import { recordHtml, recordPropertiesPlace, recordReferenceNames, recordSharePages, recordSubPagesPlace, recordTitle, type RecordScope } from "@/lib/record-share";
import { publicHiddenFieldIds, stripCells } from "@/lib/field-access";
import { computedCells } from "@/lib/database";
import { publicText, type PublicReader } from "@/lib/public-value";
import { isFormattedText } from "@/lib/inline-markdown";
import { fileIdOf, fileUrls } from "@/lib/file-cells";
import { publicPluginIds } from "@/lib/plugins";
import { flowletIdsIn } from "@/lib/flowlet-copy";
import { withFlowletFigures } from "@/lib/flowlet-snapshots";
import { cleanHtml } from "@/lib/document-server";
import { workspaceLook } from "@/lib/workspace-fonts";
import { one } from "@/lib/db";
import { sharedContent } from "@/lib/shared-content";
import { mapAsync } from "@/lib/each-async";
import { withInkPictures } from "@/lib/ink-export";
import { InlineText } from "./inline-text";
import { WorkspaceThemeStyle } from "./workspace-theme-style";
import { SharedInteractions } from "./shared-interactions";
import { LocalDay } from "./local-day";
import { around, DAY } from "@/lib/text-around";
import { PublicThemeToggle } from "./public-theme-toggle";
import { PublicWidthToggle } from "./public-width-toggle";
import { publicWidthScript } from "@/lib/public-width";
import { headers } from "next/headers";
import { truncateTitle } from "@/lib/public-nav";
import { publicBranding } from "@/lib/publication-meta";
import type { Field, Row } from "@/lib/types";
import { shownPageIcon } from "@/lib/page-link-icons";

const empty = (value: unknown) =>
  value === null || value === undefined || value === "" || value === false || (Array.isArray(value) && value.length === 0);

// Called (not rendered as a component) inside withShareCookie(), like
// renderPublishedPage: every check below needs the link's unlock cookie,
// which lives in the request's async context.
export async function renderPublicRecord(scope: RecordScope) {
  const t = await serverT();
  // Times of date properties without their own format (#1276).
  const locale = await requestLocale();
  const reader: PublicReader = { t, tag: localeTag(locale), hours: await requestClockHours(locale), sprints: (await databaseSettings(scope.page.id)).sprints };
  const { token, page, row } = scope;
  // Images only through this share, and only the record's own.
  const shareImage = async (value: string | undefined) => {
    const fid = imageFileId(value || "");
    if (!fid) return undefined;
    try {
      await publicFile(token, fid);
      return `/api/share/${token}/files/${fid}`;
    } catch {
      return undefined;
    }
  };
  const iconUrl = imageFileId(row.icon || "") ? (await shareImage(row.icon)) || "" : row.icon || "";
  const coverColor = /^#[a-f\d]{3,8}$/i.test(row.cover || "") ? row.cover : undefined;
  const coverUrl = coverColor ? undefined : await shareImage(row.cover);
  // A cover from the image library (#831) names its photographer.
  const coverCredit = coverUrl ? await fileCredit(imageFileId(row.cover || "")) : null;
  const title = recordTitle(scope) || t("Ohne Titel", "Untitled");
  // Formulas see the record's public cells; visitors see only the chosen ones.
  const base = stripCells(JSON.parse(row.cells || "{}"), publicHiddenFieldIds(scope.fields)) as Record<string, unknown>;
  const values = computedCells({ ...(row as unknown as Row), cells: base }, scope.fields);
  const names = await recordReferenceNames(scope);
  const shown = scope.shown.filter((f) =>
    f.type === "relation" ? !!names.relations[f.id]?.length : ["person", "created_by", "updated_by"].includes(f.type) ? !!names.people[f.id]?.length : !empty(values[f.id]),
  );
  const pages = await recordSharePages(scope);
  const children = pages.filter((p) => p.parent_id === page.id && p.parent_row_id === row.id);
  // Links to the included sub-pages show their icons (#96).
  const linkPages = await publishedLinkPages(token, pages);
  const linkIcon = (pageId: string) => {
    const target = linkPages.find((l) => l.id === pageId);
    return shownPageIcon(target?.icon, target?.kind);
  };
  const html = await recordHtml(scope);
  // Its sub-pages, when the share includes them (#231): below the document
  // or, as the database's record layout says (#449), above it.
  const subPagesPlace = await recordSubPagesPlace(page.id);
  // Its properties above the document or, as the record layout says
  // (#1070), in a column right of it on wide screens (app/globals.css).
  const beside = (await recordPropertiesPlace(page.id)) === "side" && shown.length > 0;
  const subPages = children.length > 0 && (
    <nav className={`public-children${subPagesPlace === "top" ? " public-children-top" : ""}`} aria-label={t("Unterseiten", "Sub-pages")}>
      <h2>{t("Unterseiten", "Sub-pages")}</h2>
      {children.map((p) => (
        <a key={p.id} href={`/share/${token}/${p.id}`}>
          <PageIcon name={linkIcon(p.id)} /> {p.title}
          <span>→</span>
        </a>
      ))}
    </nav>
  );
  const shownPlugins = await publicPluginIds(page.workspace_id);
  const withPlugins = (value: string) =>
    value.includes("data-plugin")
      ? cleanHtml(value, (tagName, attribs) => {
          if (!attribs["data-plugin"] || shownPlugins.has(attribs["data-plugin"])) return { tagName, attribs };
          const attrs = { ...attribs };
          for (const key of ["data-plugin", "data-plugin-type", "data-plugin-data", "data-plugin-bindings", "data-plugin-version"]) delete attrs[key];
          return { tagName, attribs: attrs };
        })
      : value;
  const recordDocument = async () => {
    const published = await publishedHtml(html, token, pages);
    for (const flowlet of await flowletIdsIn(published)) shownPlugins.add(flowlet);
    return await withFlowletFigures(withPlugins(await withInkPictures(published, page, { row: row.id })), { page, rowId: row.id });
  };
  const properties = shown.length > 0 && (
    <dl className="public-properties">
      {await mapAsync(shown, async (f) => (
        <div key={f.id}>
          <dt>{f.name}</dt>
          <dd>
            {f.type === "relation" ? (
              <span className="public-relations">{names.relations[f.id].map((name, i) => <span key={i}>{name}</span>)}</span>
            ) : ["person", "created_by", "updated_by"].includes(f.type) ? (
              names.people[f.id].join(", ")
            ) : f.type === "files" ? (
              await recordFiles(values[f.id], token, page.id)
            ) : f.type === "checkbox" ? (
              t("Ja", "Yes")
            ) : (
              propertyValue(f, values[f.id], scope.fields, reader)
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
  const body = (
    <>
      {subPagesPlace === "top" && subPages}
      <PublicOutline />
      <ReadOnlyDocument
        className={`font-${page.font}`}
        shareToken={token}
        linkPages={linkPages}
        title={title}
        html={await recordDocument()}
      />
      {subPagesPlace === "bottom" && subPages}
    </>
  );
  const tag = localeTag(locale);
  const look = await shareAppearance(token);
  // The workspace's own logo, else the host's or the instance's (#1127).
  const branding = await publicBranding(page.workspace_id);
  const date = (value: number | string | null | undefined) => value && <LocalDay long at={typeof value === "number" ? value : Date.parse(value.replace(" ", "T") + "Z")} tag={tag} />;
  return (
    <main className={["public-page", "public-record", page.full_width && "public-wide", ...publicAppearanceClasses(look)].filter(Boolean).join(" ")} suppressHydrationWarning>
      {/* The reader's width before the text is painted (#2084, lib/public-width.ts). */}
      <script nonce={(await headers()).get("x-nonce") || undefined} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: publicWidthScript(row.id) }} />
      <WorkspaceThemeStyle look={await workspaceLook(page.workspace_id)} fontUrl={(id) => `/api/share/${token}/fonts/${id}`} />
      {/* The sharer's font, icon placement and done tasks (#526). */}
      <PersonalFontStyle font={look.font} />
      <header className="public-header">
        <a href="/" className={branding.logo ? "public-brand public-logo" : "public-brand"}>
          {branding.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={branding.logo} alt={branding.own ? branding.workspaceName : "flowplan"} />
          ) : (
            "flowplan"
          )}{" "}
          <span className="muted">
            / {scope.publication ? t("Veröffentlichter Eintrag", "Published record") : t("Geteilter Eintrag", "Shared record")}
          </span>
        </a>
        <span className="public-header-tools">
          <PublicWidthToggle id={row.id} own={!!page.full_width} />
          <PublicThemeToggle />
        </span>
      </header>
      {scope.publication && (
        <div className="publication-meta">
          <span className="muted">
            {around(t(`Veröffentlicht am ${DAY} · `, `Published on ${DAY} · `), date(scope.share.created_at))}
            {t("Zuletzt geändert am", "Last changed on")} {date(row.updated_at)}
          </span>
        </div>
      )}
      {/* The path starts at the shared record (its sub-pages follow it). */}
      <nav className="public-breadcrumb" aria-label={t("Pfad", "Path")}>
        <a href={`/share/${token}`} aria-current="page" className="public-breadcrumb-current" title={title}>
          {truncateTitle(title)}
        </a>
      </nav>
      {row.cover && (coverColor || coverUrl) && (
        <div className="public-cover" style={{ backgroundColor: coverColor }}>
          {coverUrl &&
            (isPlainView(splitViewSource(row.cover || "").view) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={coverUrl} alt={t("Cover des Eintrags", "Record cover")} />
            ) : (
              // Cropped or turned (#804).
              <CoverView src={coverUrl} view={splitViewSource(row.cover || "").view} alt={t("Cover des Eintrags", "Record cover")} />
            ))}
          {coverCredit && <CoverCreditLine credit={coverCredit} t={t} />}
        </div>
      )}
      {iconUrl && look.pageIcon === "inline" ? (
        <div className="public-title">
          <span className="public-title-icon">
            <PageIcon name={iconUrl} size={40} />
          </span>
          <h1>{title}</h1>
        </div>
      ) : (
        <>
          {iconUrl && <PageIcon name={iconUrl} size={40} />}
          <h1>{title}</h1>
        </>
      )}
      {beside ? (
        <div className="public-record-columns">
          <aside className="public-record-aside" aria-label={t("Eigenschaften", "Properties")}>
            {properties}
          </aside>
          <div className="public-record-main">{body}</div>
        </div>
      ) : (
        <>
          {properties}
          {body}
        </>
      )}
      {/* A publication only reads: no permission line, no guest comments. */}
      {!scope.publication && <SharedInteractions key={row.id} token={token} initial={await sharedContent(token, page.id, row.id)} />}
      <footer className="home-footnote">{t("Mit Flowplan geteilt", "Shared with Flowplan")}</footer>
    </main>
  );
}
function propertyValue(f: Field, value: unknown, fields: Field[], reader: PublicReader) {
  const chips = coloredChoices(f, value);
  if (chips) return chips;
  // "Als Symbol" (#1079): a web address as an icon (a formula's other
  // results show nothing; a URL property's other values stay text).
  if (showsLinkIcon(f)) {
    const href = linkIconHref(f, value);
    if (href) return <LinkFileIcon href={href} text={typeof value === "string" ? value : href} />;
    if (f.type === "formula") return "";
  }
  if (!isFormattedText(f, fields)) return publicText(f, value, { ...reader, fields });
  if (typeof value !== "string" || !value.trim()) return "";
  return <InlineText value={value} links oneLine={false} />;
}
// The record's files through the share; web links stay external.
async function recordFiles(value: unknown, token: string, pageId: string) {
  return (
    <span className="public-relations">
      {await mapAsync(fileUrls(value), async (url) => {
        const fid = fileIdOf(url);
        if (!fid)
          return (
            <a key={url} href={url} rel="noopener noreferrer" target="_blank">
              {url}
            </a>
          );
        const file = await one<{ name: string }>("SELECT name FROM files WHERE id=? AND page_id=?", fid, pageId);
        try {
          await publicFile(token, fid);
        } catch {
          return null;
        }
        return file ? (
          <a key={url} href={`/api/share/${token}/files/${fid}`}>
            {file.name}
          </a>
        ) : null;
      })}
    </span>
  );
}
