// The one route file under app/api: every API address reaches its handler
// through this catch-all (lib/api-routes.ts). Each route file was a server
// entry of its own, with its own copy of the shared core (database,
// permissions, rate limits …, about 1.2 MB) in the build – with the other
// entries and the dynamic imports 95 copies, 113 MB of the image (see also
// turbopackServerSideNestedAsyncChunking in next.config.ts). The handlers
// stay as they were, next to their address (app/api/<address>/handler.ts);
// the table below names each one under the pattern its route file had, and
// the matching, params and methods follow Next.js's routing. Addresses
// without a handler of their own go to the general one (./handler.ts), as
// they came to this catch-all before. A new API route is a handler.ts and a
// line here, not a route.ts (tests/api-routes.test.ts).
//
// Route files of their own stay where Next.js needs them or where the core
// is not involved: pages and metadata files, proxy.ts and instrumentation.ts,
// and the routes outside /api (/.well-known/…, /i18n, /llms.txt,
// and the files served from packages: /ironcalc, /libredwg, /occt, /pdfjs,
// /typst, and the shipped draw.io, /drawio) –
// moving those here would need rewrites, which give each a second address
// under /api (with the API's headers and proxy rules), for little gain: of
// them only /.well-known/flowplan-push, /.well-known/oauth-… and /llms.txt
// load the core.
import type { NextRequest } from "next/server";
import { apiRoutes, matchApiRoute, routeMethod, type RouteModule } from "@/lib/api-routes";
import { blockedRequest } from "@/lib/security-events";
import { isBrandingAssetRead, isPublicApiPath, publicPagesHost, requestHost } from "@/lib/public-pages";
import * as general from "./handler";
import * as adminBackups from "../admin/backups/handler";
import * as adminDirectory from "../admin/directory/handler";
import * as adminDisplays from "../admin/displays/handler";
import * as adminInstanceBackup from "../admin/instance-backup/handler";
import * as adminInstanceMove from "../admin/instance-move/handler";
import * as adminMessengers from "../admin/messengers/handler";
import * as adminMonitoring from "../admin/monitoring/handler";
import * as adminOperations from "../admin/operations/handler";
import * as adminPush from "../admin/push/handler";
import * as adminReports from "../admin/reports/handler";
import * as adminSecurity from "../admin/security/handler";
import * as adminSftpBackup from "../admin/sftp-backup/handler";
import * as adminSummary from "../admin/summary/handler";
import * as aiPath from "../ai/[...path]/handler";
import * as authAction from "../auth/[action]/handler";
import * as backup from "../backup/handler";
import * as banners from "../banners/handler";
import * as brandingPath from "../branding/[...path]/handler";
import * as calendarProfile from "../calendar-profile/handler";
import * as calendarSyncPath from "../calendar-sync/[...path]/handler";
import * as callsPath from "../calls/[...path]/handler";
import * as chatPath from "../chat/[...path]/handler";
import * as chatWebhooksToken from "../chat/webhooks/[token]/handler";
import * as clipperAction from "../clipper/[action]/handler";
import * as clipsPath from "../clips/[...path]/handler";
import * as mcpUploadToken from "../mcp/upload/[token]/handler";
import * as oauthAction from "../oauth/[action]/handler";
import * as officeAction from "../office/[action]/handler";
import * as officeFilesIdAction from "../office/files/[id]/[action]/handler";
import * as webdavPath from "../webdav/[[...path]]/handler";
import * as wopiFilesPath from "../wopi/files/[id]/[[...path]]/handler";
import * as contacts from "../contacts/handler";
import * as deviceCalendarsPath from "../device-calendars/[[...path]]/handler";
import * as displayPath from "../display/[...path]/handler";
import * as displaysPath from "../displays/[[...path]]/handler";
import * as exportConfluence from "../export/confluence/handler";
import * as exportDocx from "../export/docx/handler";
import * as exportEpub from "../export/epub/handler";
import * as exportFile from "../export/file/handler";
import * as exportJira from "../export/jira/handler";
import * as exportPdf from "../export/pdf/handler";
import * as exportPdfFile from "../export/pdf-file/handler";
import * as fileNames from "../file-names/handler";
import * as filesIdHtml from "../files/[id]/html/handler";
import * as filesIdInk from "../files/[id]/ink/handler";
import * as filesIdName from "../files/[id]/name/handler";
import * as filesIdOffice from "../files/[id]/office/handler";
import * as mailAi from "../mail/ai/handler";
import * as mailVault from "../mail/vault/handler";
import * as mailShares from "../mail/shares/handler";
import * as mailIcons from "../mail/icons/handler";
import * as mailFetch from "../mail/fetch/handler";
import * as mailCard from "../mail/card/handler";
import * as mailSerial from "../mail/serial/handler";
import * as mailUnsubscribe from "../mail/unsubscribe/handler";
import * as nextcloudPath from "../nextcloud/[[...path]]/handler";
import * as shareTokenNextcloudPath from "../share/[token]/nextcloud/[[...path]]/handler";
import * as filesIdOfficeImage from "../files/[id]/office/image/handler";
import * as filesIdSheet from "../files/[id]/sheet/handler";
import * as filesIdVersions from "../files/[id]/versions/handler";
import * as filesIdVersionsId from "../files/[id]/versions/[versionId]/handler";
import * as filesIdVersionsIdRestore from "../files/[id]/versions/[versionId]/restore/handler";
import * as formsTokenFontsFontId from "../forms/[token]/fonts/[fontId]/handler";
import * as formsToken from "../forms/[token]/handler";
import * as formsTokenChallenge from "../forms/[token]/challenge/handler";
import * as formsTokenSuggestions from "../forms/[token]/suggestions/handler";
import * as gitToken from "../git/[token]/handler";
import * as healthLive from "../health/live/handler";
import * as healthReady from "../health/ready/handler";
import * as health from "../health/handler";
import * as imageLibraryPath from "../image-library/[...path]/handler";
import * as inboundMailToken from "../inbound-mail/[token]/handler";
import * as issueSyncHookToken from "../issue-sync/hook/[token]/handler";
import * as issueSyncPreview from "../issue-sync/preview/handler";
import * as issueSync from "../issue-sync/handler";
import * as maintenance from "../maintenance/handler";
import * as markdownExport from "../markdown-export/handler";
import * as mcp from "../mcp/handler";
import * as collectTokenPath from "../collect/[token]/[[...path]]/handler";
import * as bookPath from "../book/[...path]/handler";
import * as meetPath from "../meet/[...path]/handler";
import * as meetingsPath from "../meetings/[[...path]]/handler";
import * as messengers from "../messengers/handler";
import * as metrics from "../metrics/handler";
import * as meAction from "../me/[action]/handler";
import * as mobileAction from "../mobile/[action]/handler";
import * as mobileCaptureAction from "../mobile/capture/[action]/handler";
import * as mobileIntentsAction from "../mobile/intents/[action]/handler";
import * as mobileNotifications from "../mobile/notifications/handler";
import * as mobileShareAction from "../mobile/share/[action]/handler";
import * as mobileWidgetsAction from "../mobile/widgets/[action]/handler";
import * as watchAction from "../watch/[action]/handler";
import * as movePath from "../move/[...path]/handler";
import * as openapiJson from "../openapi.json/handler";
import * as pagesIdInk from "../pages/[id]/ink/handler";
import * as pagesIdLinkCheck from "../pages/[id]/link-check/handler";
import * as pagesIdRecordings from "../pages/[id]/recordings/handler";
import * as pdfTemplatesPreview from "../pdf-templates/preview/handler";
import * as pdfFiles from "../pdf-files/handler";
import * as printToken from "../print/[token]/handler";
import * as print from "../print/handler";
import * as publicTemplatesIdFilesFileId from "../public-templates/[id]/files/[fileId]/handler";
import * as recordHistory from "../record-history/handler";
import * as related from "../related/handler";
import * as report from "../report/handler";
import * as roomsPath from "../rooms/[[...path]]/handler";
import * as schedulingPath from "../scheduling/[...path]/handler";
import * as scimV2Path from "../scim/v2/[...path]/handler";
import * as serverErrors from "../server-errors/handler";
import * as setupRestore from "../setup/restore/handler";
import * as shareScreenAction from "../share-screen/[action]/handler";
import * as shareTokenBoard from "../share/[token]/board/handler";
import * as shareTokenFilesFileIdHtml from "../share/[token]/files/[fileId]/html/handler";
import * as shareTokenFilesFileIdInk from "../share/[token]/files/[fileId]/ink/handler";
import * as shareTokenFilesFileIdOffice from "../share/[token]/files/[fileId]/office/handler";
import * as shareTokenFilesFileIdOfficeImage from "../share/[token]/files/[fileId]/office/image/handler";
import * as shareTokenFilesFileIdSheet from "../share/[token]/files/[fileId]/sheet/handler";
import * as shareTokenFilesFileId from "../share/[token]/files/[fileId]/handler";
import * as shareTokenFiles from "../share/[token]/files/handler";
import * as shareTokenFontsFontId from "../share/[token]/fonts/[fontId]/handler";
import * as shareTokenInk from "../share/[token]/ink/handler";
import * as shareTokenLive from "../share/[token]/live/handler";
import * as shareTokenNotebook from "../share/[token]/notebook/handler";
import * as shareToken from "../share/[token]/handler";
import * as shareTokenSearch from "../share/[token]/search/handler";
import * as shareTokenShareImagePageId from "../share/[token]/share-image/[pageId]/handler";
import * as shareTokenUnlock from "../share/[token]/unlock/handler";
import * as siteInfo from "../site-info/handler";
import * as ticketsToken from "../tickets/[token]/handler";
import * as timeReports from "../time-reports/handler";
import * as transcribePath from "../transcribe/[...path]/handler";
import * as uploadsPath from "../uploads/[[...path]]/handler";
import * as webhooksSlackId from "../webhooks/slack/[id]/handler";
import * as webhooksLivekit from "../webhooks/livekit/handler";
import * as whiteboardsIdComments from "../whiteboards/[id]/comments/handler";
import * as whiteboardsIdFacilitation from "../whiteboards/[id]/facilitation/handler";
import * as whiteboardsIdLinks from "../whiteboards/[id]/links/handler";
import * as workflowHooksToken from "../workflow-hooks/[token]/handler";

// Every handler ran as nodejs and dynamic (most said so, the others are
// dynamic by their [params] and use the request); none sets more route
// segment options.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const routes = apiRoutes([
  ["admin/backups", adminBackups],
  ["admin/directory", adminDirectory],
  ["admin/displays", adminDisplays],
  ["admin/instance-backup", adminInstanceBackup],
  ["admin/instance-move", adminInstanceMove],
  ["admin/messengers", adminMessengers],
  ["admin/monitoring", adminMonitoring],
  ["admin/operations", adminOperations],
  ["admin/push", adminPush],
  ["admin/reports", adminReports],
  ["admin/security", adminSecurity],
  ["admin/sftp-backup", adminSftpBackup],
  ["admin/summary", adminSummary],
  ["ai/[...path]", aiPath],
  ["auth/[action]", authAction],
  ["backup", backup],
  ["banners", banners],
  ["branding/[...path]", brandingPath],
  ["calendar-profile", calendarProfile],
  ["calendar-sync/[...path]", calendarSyncPath],
  ["calls/[...path]", callsPath],
  ["chat/[...path]", chatPath],
  ["chat/webhooks/[token]", chatWebhooksToken],
  ["clipper/[action]", clipperAction],
  ["clips/[...path]", clipsPath],
  ["contacts", contacts],
  ["device-calendars/[[...path]]", deviceCalendarsPath],
  ["display/[...path]", displayPath],
  ["displays/[[...path]]", displaysPath],
  ["export/confluence", exportConfluence],
  ["export/docx", exportDocx],
  ["export/epub", exportEpub],
  ["export/file", exportFile],
  ["export/jira", exportJira],
  ["export/pdf", exportPdf],
  ["export/pdf-file", exportPdfFile],
  ["file-names", fileNames],
  ["files/[id]/html", filesIdHtml],
  ["files/[id]/ink", filesIdInk],
  ["files/[id]/name", filesIdName],
  ["files/[id]/office", filesIdOffice],
  ["files/[id]/office/image", filesIdOfficeImage],
  ["files/[id]/sheet", filesIdSheet],
  ["files/[id]/versions", filesIdVersions],
  ["files/[id]/versions/[versionId]", filesIdVersionsId],
  ["files/[id]/versions/[versionId]/restore", filesIdVersionsIdRestore],
  ["forms/[token]/fonts/[fontId]", formsTokenFontsFontId],
  ["forms/[token]", formsToken],
  ["forms/[token]/challenge", formsTokenChallenge],
  ["forms/[token]/suggestions", formsTokenSuggestions],
  ["git/[token]", gitToken],
  ["health/live", healthLive],
  ["health/ready", healthReady],
  ["health", health],
  ["image-library/[...path]", imageLibraryPath],
  ["inbound-mail/[token]", inboundMailToken],
  ["issue-sync/hook/[token]", issueSyncHookToken],
  ["issue-sync/preview", issueSyncPreview],
  ["issue-sync", issueSync],
  ["mail/ai", mailAi],
  ["mail/vault", mailVault],
  ["mail/shares", mailShares],
  ["mail/icons", mailIcons],
  ["mail/fetch", mailFetch],
  ["mail/card", mailCard],
  ["mail/serial", mailSerial],
  ["mail/unsubscribe", mailUnsubscribe],
  ["maintenance", maintenance],
  ["markdown-export", markdownExport],
  ["mcp/upload/[token]", mcpUploadToken],
  ["mcp", mcp],
  ["me/[action]", meAction],
  ["book/[...path]", bookPath],
  ["collect/[token]/[[...path]]", collectTokenPath],
  ["oauth/[action]", oauthAction],
  ["office/[action]", officeAction],
  ["office/files/[id]/[action]", officeFilesIdAction],
  ["webdav/[[...path]]", webdavPath],
  ["wopi/files/[id]/[[...path]]", wopiFilesPath],
  ["meet/[...path]", meetPath],
  ["meetings/[[...path]]", meetingsPath],
  ["messengers", messengers],
  ["metrics", metrics],
  ["mobile/[action]", mobileAction],
  ["mobile/capture/[action]", mobileCaptureAction],
  ["mobile/intents/[action]", mobileIntentsAction],
  ["mobile/notifications", mobileNotifications],
  ["mobile/share/[action]", mobileShareAction],
  ["mobile/widgets/[action]", mobileWidgetsAction],
  ["move/[...path]", movePath],
  ["nextcloud/[[...path]]", nextcloudPath],
  ["openapi.json", openapiJson],
  ["pages/[id]/ink", pagesIdInk],
  ["pages/[id]/link-check", pagesIdLinkCheck],
  ["pages/[id]/recordings", pagesIdRecordings],
  ["pdf-templates/preview", pdfTemplatesPreview],
  ["pdf-files", pdfFiles],
  ["print/[token]", printToken],
  ["print", print],
  ["public-templates/[id]/files/[fileId]", publicTemplatesIdFilesFileId],
  ["record-history", recordHistory],
  ["related", related],
  ["report", report],
  ["rooms/[[...path]]", roomsPath],
  ["scheduling/[...path]", schedulingPath],
  ["scim/v2/[...path]", scimV2Path],
  ["server-errors", serverErrors],
  ["setup/restore", setupRestore],
  ["share-screen/[action]", shareScreenAction],
  ["share/[token]/board", shareTokenBoard],
  ["share/[token]/files/[fileId]/html", shareTokenFilesFileIdHtml],
  ["share/[token]/files/[fileId]/ink", shareTokenFilesFileIdInk],
  ["share/[token]/files/[fileId]/office", shareTokenFilesFileIdOffice],
  ["share/[token]/files/[fileId]/office/image", shareTokenFilesFileIdOfficeImage],
  ["share/[token]/files/[fileId]/sheet", shareTokenFilesFileIdSheet],
  ["share/[token]/files/[fileId]", shareTokenFilesFileId],
  ["share/[token]/files", shareTokenFiles],
  ["share/[token]/fonts/[fontId]", shareTokenFontsFontId],
  ["share/[token]/ink", shareTokenInk],
  ["share/[token]/live", shareTokenLive],
  ["share/[token]/nextcloud/[[...path]]", shareTokenNextcloudPath],
  ["share/[token]/notebook", shareTokenNotebook],
  ["share/[token]", shareToken],
  ["share/[token]/search", shareTokenSearch],
  ["share/[token]/share-image/[pageId]", shareTokenShareImagePageId],
  ["share/[token]/unlock", shareTokenUnlock],
  ["site-info", siteInfo],
  ["tickets/[token]", ticketsToken],
  ["time-reports", timeReports],
  ["transcribe/[...path]", transcribePath],
  ["uploads/[[...path]]", uploadsPath],
  ["watch/[action]", watchAction],
  ["webhooks/livekit", webhooksLivekit],
  ["webhooks/slack/[id]", webhooksSlackId],
  ["whiteboards/[id]/comments", whiteboardsIdComments],
  ["whiteboards/[id]/facilitation", whiteboardsIdFacilitation],
  ["whiteboards/[id]/links", whiteboardsIdLinks],
  ["workflow-hooks/[token]", workflowHooksToken],
] as [string, RouteModule][]);

type Context = { params: Promise<{ path: string[] }> };
async function dispatch(request: NextRequest, context: Context) {
  // Blocked addresses (Administration → Sicherheit) get only a refusal.
  // proxy.ts does that for requests without a body; its matcher leaves out
  // those with one, so the block applies here too, before any handler.
  if (await blockedRequest(request.headers))
    return new Response("Forbidden", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  // The address for public pages (PUBLIC_PAGES_URL, #819) answers only the
  // public APIs – proxy.ts sends the rest away, but requests with a body
  // do not pass it.
  const publicHost = publicPagesHost();
  if (publicHost && requestHost(request.headers.get("host")) === publicHost && !isPublicApiPath(request.nextUrl.pathname) && !isBrandingAssetRead(request.nextUrl.pathname, request.method))
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const { path } = await context.params;
  const hit = matchApiRoute(routes, path);
  if (!hit) return routeMethod(general as RouteModule, request.method)(request, context);
  return routeMethod(hit.route.module, request.method)(request, { params: Promise.resolve(hit.params) });
}
export const GET = dispatch;
export const HEAD = dispatch;
export const OPTIONS = dispatch;
export const POST = dispatch;
export const PUT = dispatch;
export const DELETE = dispatch;
export const PATCH = dispatch;
