import { readPair } from "@/modules/platform/read-pair";
import { storedObject } from "@/modules/shared/stored-object";
import { ACCOUNT_CHANGED, otherAccount } from "@/modules/shared/account-header";
import { after, cookies } from "@/modules/platform/http-context";
import { currentRequestId, serverError } from "@/modules/platform/request-context";
// The hooks the notification channels ask the features through (modules/notifications/notification-hooks.ts).
import "@/modules/api/notification-hooks";
import { RepositoryTaken } from "@/modules/issues/issue-connections";
import { requireModule } from "@/modules/feature-modules/instance-modules";
import { e2eBuild } from "@/modules/platform/e2e-build";
import { e2eFailure, failForE2e } from "@/modules/platform/e2e-failure";
import { CSV_FORMULA } from "@/modules/shared/cell-text";
import { jsonTextWithTag, jsonWithTag } from "@/modules/platform/etag";
import { openDatabase, rowsKind, type RowsKind } from "@/modules/databases/page-open";
import { windowCsv, windowRows } from "@/modules/api/row-window";
import { matchingRecords } from "@/modules/databases/relation-matching";
import { bootstrapResponse } from "@/modules/workspaces/bootstrap-pages";
import { keepAnswer, keptNotModified, trackedAnswer } from "@/modules/platform/kept-answers";
import { linkTargets } from "@/modules/document-model/link-targets";
import { navigationAncestors, navigationChildren, navigationParams, navigationSection, navigationSectionParams, StaleCursor, withSummaries } from "@/modules/api/navigation";
import { vocabularyExplanation, workspaceVocabulary } from "@/modules/vocabulary/vocabulary-server";
import { pageExcerpts } from "@/modules/search/page-excerpts";
import { contentLocale, withRequestLocale } from "@/modules/platform/content-locale";
import { notePresence } from "@/modules/document-model/page-presence";
import { listPlugins, pinnedFlowlet, pluginsForHome, pluginsForPage, publicPlugin, queryPluginDatabase, registerPlugin } from "@/modules/marketplace/plugins";
import { flowletLive } from "@/modules/flowlets/flowlet-live";
import { createDraftFlowlet, deleteDraft, draftRecords, flowletEditorState, previewDraft, publishDraft, saveDraft } from "@/modules/flowlets/flowlet-drafts";
import { flowletSnapshots, saveFlowletSnapshot } from "@/modules/flowlets/flowlet-snapshots";
import { MAX_SNAPSHOT_BYTES } from "@/modules/document-model/flowlet-snapshot";
import { emitFlowletEvent } from "@/modules/workflows/flowlet-events";
import { adminFlowlets, bindingOptions, flowletContext, flowletRecords, flowletVersions, uploadFlowlet } from "@/modules/flowlets/flowlets";
import { domainAllowed, domainRobots, domainSettings, domainSitemap, verifyDomain } from "@/modules/publishing/custom-domains";
import { aiAllowedUsers, instanceAiSettings } from "@/modules/ai/settings";
import { teamThread } from "@/modules/forms/service-desk";
import { readablePrefixes, resolveTicket } from "@/modules/database-model/ticket-refs";
import { recordTime, runningTimer, timeReport } from "@/modules/timetracking/time-tracking";
import { sprintCharts } from "@/modules/databases/sprints";
import { gitConfig, gitLinks } from "@/modules/issues/git-integration";
import { crossRecords, recordViews } from "@/modules/tasks/cross-records";
import { hasCalDavAccess } from "@/modules/calendar/caldav";
import { withMeetingNotes } from "@/modules/meetings/meeting-notes";
import { transferTargets } from "@/modules/databases/row-transfer";
import { computeMetric, metricSchema, metricSources } from "@/modules/databases/dashboard-metric";
import { limitedRequest, readFormData, readJsonLimited, readTextLimited } from "@/modules/platform/request-body";
import { requireBodySize } from "@/modules/files/upload-safety";
import { uploadsDir } from "@/modules/platform/storage";
import { readMultipartStream, sweepIncoming } from "@/modules/files/multipart-stream";
import { boardCursors, moveCursor, watchBoard } from "@/modules/whiteboards/whiteboard-presence";
import { notebookPeers, sheetTrash } from "@/modules/notebooks/notebook-organize";
import { storageOverview } from "@/modules/admin/storage-overview";
import { backendDiagnostics, installMethod } from "@/modules/admin/diagnostics";
import { offlineChanges, parseSince } from "@/modules/offline/offline-changes";
import { offlineAssets } from "@/modules/offline/offline-assets-server";
import { notificationFeed } from "@/modules/notifications/notification-feed";
import { notificationAction } from "@/modules/notifications/notification-actions";
import { INBOX_PAGE, inboxNotifications } from "@/modules/notifications/notification-inbox";
import { avatarFor, deleteAvatar, uploadAvatar } from "@/modules/auth/avatars";
import { workspaceIconOf } from "@/modules/workspaces/workspace-icon-file";
import { mediaLibrary, mediaNames } from "@/modules/files/media-library";
import { resolveEmbed } from "@/modules/document-model/oembed";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { publicSharingStatus } from "@/modules/publishing/public-sharing";
import { pendingRestore } from "@/modules/admin/instance-backup";
import { linkedDatabaseData } from "@/modules/databases/linked-databases";
import { carriedPresence, editorLeft, editorPresence, presenceAfterSync, publishEditorPresence } from "@/modules/documents/editor-presence";
import { marketplaceOrigin, requireMarketplace } from "@/modules/marketplace/marketplace-config";
import { officeServerFromEnv } from "@/modules/instance/office-server-address";
import { MAX_PACKAGE_BYTES } from "@/modules/shared/marketplace-handover";
import { MARKETPLACE_KINDS } from "@/modules/shared/marketplace-format";
import { buildPackage, importPackage, packageDraft, packagePreviewFor, readPackage } from "@/modules/marketplace/marketplace-package";
import { checkPackage, requireMarketplaceCheck } from "@/modules/marketplace/marketplace-check";
import { inlineThreads, inlineMentionCandidates } from "@/modules/comments/inline-comments";
import {
  pushKeys,
  subscribePush,
  unsubscribePush,
  dispatchPush,
} from "@/modules/notifications/push";
import { sendTestPush } from "@/modules/notifications/push-test";
import { listPageTemplates } from "@/modules/templates/page-templates";
import { fileResponse } from "@/modules/files/file-response";
import { requestedFile } from "@/modules/file-versions/file-versions";
import { MAX_PLACEHOLDER_IDS, placeholderForUpload, placeholdersFor } from "@/modules/files/image-placeholders";
import { publicFile } from "@/modules/publishing/publication";
import { withShareRequest } from "@/modules/publishing/share-access";
import { rowDocumentData } from "@/modules/document-model/row-document";
import { requireRow } from "@/modules/record-access/require-row";
import { publishCursor, watchDocument } from "@/modules/document-model/document-live";
import { documentKey } from "@/modules/shared/live-key";
import { documentCatchUp, vectorParam } from "@/modules/document-model/document-catch-up";
import { watchChanges } from "@/modules/workspaces/workspace-live";
import { watchWorkspace } from "@/modules/app-shell/watch-workspace";
import { calendarFeed, hasCalendarFeed } from "@/modules/calendar/calendar-feed";
import { listApiTokens } from "@/modules/auth/api-tokens";
import { createWebhook, listWebhooks, testWebhook, updateWebhook, webhookEvents } from "@/modules/notifications/webhooks";
import { listSsoMappings, ssoSources } from "@/modules/auth/sso-mappings";
import { mailStatus, sendTestMail } from "@/modules/notifications/mail";
import { mailFailures } from "@/modules/notifications/mail-failures";
import { runScheduledBackup, scheduledBackupStatus } from "@/modules/admin/scheduled-backup";
import { encryptExisting, encryptionOverview } from "@/modules/admin/encryption-status";
import { recordActivity, userActivity } from "@/modules/admin/user-activity";
import { pageShares } from "@/modules/workspaces/page-share";
import { documentLog, encryptedArchive, identityOf, requirePlaintext, requirePlaintextSpace, spaceKeys } from "@/modules/auth/e2ee-server";
import { markdownExportStatus, setMarkdownExport } from "@/modules/admin/scheduled-markdown-export";
import { exportablePages, runMarkdownExports } from "@/modules/import-export/scheduled-markdown-export-run";
import { runSpaceGitExport, spaceGitOverview, spaceGitStatus } from "@/modules/import-export/space-git-export";
import { libraryOverview, searchLibrary, spaceLibrary } from "@/modules/documents/library-server";
import { z } from "zod";
import { storeUpload } from "@/modules/files/page-upload";
import { acceptUpload, checkUploadFields, uploadTooLarge } from "@/modules/databases/upload-request";
import { createTemplate, libraryFile } from "@/modules/notebooks/notebook-library";
import { FONT_LIMITS, fontResponse, uploadWorkspaceFont, workspaceFontFile } from "@/modules/appearance/workspace-fonts";
import {
  requireUser,
  checkOrigin,
  adminGroup,
  adminUserIds,
  cookieName,
  rememberPolicy,
  hash,
  inviteToken,
} from "@/modules/auth/auth";
import {
  HttpError,
} from "@/modules/platform/http-error";
import { bootstrap, pageData, command, rows, database, type PageRowsOptions } from "@/modules/api/api";
import { idempotencyHook, withIdempotency } from "@/modules/platform/idempotency";
import {
  requirePage,
  requireMember,
  requireAdmin,
  pageRole,
} from "@/modules/workspaces/permissions";
import { one, all, run, id, sql, isUnstorableText, transaction } from "@/modules/platform/db";
import type { Identity, Page } from "@/modules/shared/types";
import { noOfflineCopy, requireOpenProtected, streamProtection } from "@/modules/page-locks/protected-pages";
import { guardUnlockedStream } from "@/modules/workspaces/unlock-streams";
import { searchWorkspace, recentlyVisited, refreshSearchIndex } from "@/modules/search/search-index";
import { listContent } from "@/modules/documents/content-manager";
import { offThread } from "@/modules/platform/worker-pool";
import { recordSearchVisit } from "@/modules/document-model/search-visits";
import { COLLECTION_RESULTS, COLLECTION_RESULTS_MAX, listCollections, previewQuery, runCollection } from "@/modules/search/collections";
import { queryBlockOptions, queryBlockParams, runQueryBlock } from "@/modules/documents/query-block-server";
import { pageList, pageListParams } from "@/modules/document-model/page-blocks-server";
import { spaceCardValues } from "@/modules/workspaces/subspaces";
import { pageEmbed, pageEmbedParams } from "@/modules/document-model/page-embed-server";
import { tagListing } from "@/modules/documents/page-properties-server";
import { rowSnapshotChanges, snapshotChanges } from "@/modules/documents/version-history";
import { importZip } from "@/modules/import-export/zip-import";
import { noteGettingStarted } from "@/modules/onboarding/getting-started";
import { importWhiteboardFile } from "@/modules/whiteboards/whiteboard-import-server";
import { documentAuthors } from "@/modules/document-model/document-authors";
import { bibliography, bibliographyForDoi, resolveDoi } from "@/modules/documents/citations-server";
import { BOARD_IMPORT_LIMITS } from "@/modules/whiteboards/whiteboard-import";
import { importMarkdownRecords, markdownEntries } from "@/modules/import-export/markdown-records";
import { captureTargets } from "@/modules/capture/capture";
import { sortQueue } from "@/modules/capture/inbox-sort";
import { captureFields, captureRecords, captureUndo, capturePreview, desktopCaptureSave, desktopCaptureTargets } from "@/modules/capture/desktop-capture";
import { MAX_CAPTURE_FILES } from "@/modules/mobile/mobile-capture";
import { listInboundAddresses } from "@/modules/capture/inbound-mail";
import { endMySessions, mySessions } from "@/modules/auth/my-sessions";
import { appUsage } from "@/modules/mobile/app-usage";
import { SIGNED_OUT_HEADERS } from "@/modules/auth/sign-out";
import { sessionSettings } from "@/modules/auth/session-policy";
import { mySecurity, type MySecurity } from "@/modules/auth/my-security";
import { htmlScriptsList } from "@/modules/viewers/html-scripts-trust";
import { sharingOverview } from "@/modules/workspaces/sharing-overview";
import { pageToRecordPlan } from "@/modules/databases/page-to-record";
import { fileFieldOptions } from "@/modules/databases/file-records";
import { tasksToDatabasePlan } from "@/modules/tasks/tasks-to-database";
import { recordToPagePlan } from "@/modules/databases/record-to-page";
import { importTracker } from "@/modules/import-export/tracker-import";
import { trackJob } from "@/modules/platform/background-jobs";
import { recordBacklinks } from "@/modules/databases/relation-backlinks";
import { recordContext } from "@/modules/api/record-context";
import { pagePreview } from "@/modules/documents/page-preview";
import { blockPreview, searchBlocks } from "@/modules/documents/block-links";
import { withActivity } from "@/modules/documents/page-activity";
import { myTasks, otherWorkspaceTasks } from "@/modules/tasks/doc-tasks";
import { allWorkspaceTasks } from "@/modules/tasks/all-workspace-tasks";
import { userUnassignedTasks } from "@/modules/tasks/unassigned-tasks-pref";
import { personalTasks } from "@/modules/tasks/personal-tasks";
import { myTaskTarget, taskTargetDatabases, taskTargetJournals } from "@/modules/tasks/my-task-target";
import { allCalendars } from "@/modules/home/all-calendars";
import { homeAction, homeData, homeOptions } from "@/modules/home/home-widgets";
import { localAccountInfo, localLoginEnabled } from "@/modules/auth/local-auth";
import { unconfirmedOverview } from "@/modules/auth/unconfirmed-deletion";
import { listSyncedBlocks } from "@/modules/documents/synced-blocks";
import { pageGraph, unlinkedMentions } from "@/modules/documents/page-graph";
import { clipArticle } from "@/modules/capture/web-clip";
import { downloadImage, searchImages } from "@/modules/files/image-search";
import { imageLibraryAdminView } from "@/modules/files/image-library";
import { GIF_MAX_BYTES, gifProvider, searchGifs } from "@/modules/files/gif-search";
import { deleteBoardTemplate, listBoardTemplates, saveBoardTemplate } from "@/modules/whiteboards/whiteboard-user-templates";
import { deleteRackTemplate, listRackTemplates, netboxImport, saveRackTemplate } from "@/modules/whiteboards/whiteboard-rack-server";
import { whiteboardRowCards } from "@/modules/whiteboards/whiteboard-cards";
import { relationGraphFor, relationGraphProperties } from "@/modules/whiteboards/whiteboard-relation-graph-server";
import { RELATION_GRAPH_MAX_DEPTH, RELATION_GRAPH_MAX_NODES, relationGraphSpecSchema } from "@/modules/whiteboards/whiteboard-relation-graph";
import { boardBacklinks } from "@/modules/whiteboards/whiteboard-backlinks";
import { rowActivity } from "@/modules/databases/row-activity";
import { transcribe } from "@/modules/transcription/transcribe";
import { requireTokenAi } from "@/modules/ai/token-access";
import { journalDate } from "@/modules/journal/journal";
import { emptyJournalDays, journalDraftPage, journalZone } from "@/modules/journal/journal-days";
import { dayOrDraft } from "@/modules/journal/journal-day-state";
import {
  calendarEvents,
  databaseEvents,
  journalEventChoice,
  journalEventSources,
  journalReview,
} from "@/modules/journal/journal-extras";
import {
  requireUnlocked,
  lockedPageIds,
} from "@/modules/page-locks/page-locks";
import { journalDayCompleted } from "@/modules/journal/journal-completed";
import { existingAiSummary, existingSummary } from "@/modules/journal/journal-summary";
import { wholeMonth } from "@/modules/shared/journal-nav";
import { visibleRows } from "@/modules/record-access/row-access";
import { readableDatabase } from "@/modules/database-model/visible-fields";
import { listRowTrash } from "@/modules/databases/row-trash";
import { trashCounts, trashDays } from "@/modules/documents/trash";
import { listFileTrash } from "@/modules/files/file-trash";
import { ARCHIVE_LIMIT, jsonExportWorkspace } from "@/modules/import-export/archive";
import { buildInfo } from "@/modules/platform/build-info";
import { plainHttpInstance } from "@/modules/platform/instance-https";
import { googleStunUsed } from "@/modules/instance/turn";
import { mediaServerConfig } from "@/modules/instance/media-config";
import { lastUpdateCheck, updateCheckForcedOff, updateHintFor, updateStatus } from "@/modules/admin/update-check";
import { groupLimitsView, maxUploadMbFor, usersUsage } from "@/modules/admin/user-limits";
import { exportTemplate, importTemplate } from "@/modules/templates/template-exchange";
import {
  instanceMetrics,
  workspaceUsage,
} from "@/modules/admin/instance-ops";
import { filterAsync, mapAsync } from "@/modules/shared/each-async";
import { onShutdown } from "@/modules/platform/cluster/runtime";
import { workflowGet } from "@/modules/workflows/commands";
import { workflowPost } from "@/modules/workflows/rest";
import { withReadMemo } from "@/modules/platform/read-memo";
import { managedNames, ownerRenameRefusals } from "@/modules/auth/member-name";
import { inviteLinksEnabled, inviteLinksForcedOff, listInviteLinks } from "@/modules/workspaces/invite-links";
import { inviteGroupNames, workspaceGroupMap } from "@/modules/workspaces/invite-groups";
import { starterSpaceChoices, starterSpaceStatus } from "@/modules/workspaces/starter-content";
import { feedbackFormChoices, feedbackStatus } from "@/modules/admin-console/feedback-target";
import { emergencyForcedOff, emergencyContent, emergencyExport, emergencyKeys, emergencyLog, emergencyOverview, emergencyPage } from "@/modules/auth/emergency-access";
import { emergencyDenied, emergencyDenyPage } from "@/modules/auth/emergency-deny-page";
import { deadmanForcedOff, deadmanOverview } from "@/modules/auth/dead-man-switch";
import { deadmanHere, deadmanHerePage } from "@/modules/auth/dead-man-page";
import { ssoGroupReports } from "@/modules/auth/sso-group-report";
import { studyAnkiExport, studyExport } from "@/modules/study/study-export";
import { studyOffline, studyQueue } from "@/modules/study/study-session";
import { studyDue, studyStats } from "@/modules/study/study-stats";
import { zoneFromCookies } from "@/modules/shared/person-day";

type ImportFile = { name: string; path: string };

function error(cause: unknown) {
  if (cause instanceof z.ZodError)
    return Response.json(
      { error: "Ungültige Eingabe.", details: cause.issues.map((i) => i.message) },
      { status: 400 },
    );
  // A body that is not JSON (JSON.parse, req.json()): the sender's mistake,
  // as in the other route handlers – not a server error.
  if (cause instanceof SyntaxError || isUnstorableText(cause)) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  const status = cause instanceof HttpError ? cause.status : serverError(cause);
  // The request id (also in X-Request-Id) for a person to quote (modules/platform/error-details.ts).
  const requestId = status >= 500 ? currentRequestId() : undefined;
  return Response.json(
    {
      error:
        cause instanceof HttpError
          ? cause.message
          : "Die Anfrage konnte nicht verarbeitet werden.",
      ...(!!requestId && { requestId }),
      // The database a repository is already synced with, for a person who may open it (#1184).
      ...(cause instanceof RepositoryTaken && cause.extra),
      // A page cursor of the navigation API whose list changed (code stale_cursor).
      ...(cause instanceof StaleCursor && cause.extra),
    },
    { status },
  );
}
export const GET = withRequestLocale(handleGET);
async function handleGET(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  // The browser specs' failing endpoint (modules/platform/e2e-failure.ts); `e2eBuild` is
  // the constant `false` in every other build.
  if (e2eBuild) {
    const kind = e2eFailure((await params).path, new URL(req.url));
    if (kind === "uncaught") failForE2e();
    if (kind === "caught")
      try {
        failForE2e();
      } catch (e) {
        return error(e);
      }
  }
  try {
    const { path } = await params;
    const url = new URL(req.url);
    // Block extensions on published pages (modules/marketplace/plugins.ts): only those the
    // owners allowed there.
    if (path.length === 4 && path[0] === "share" && path[2] === "plugins")
      return Response.json(await withShareRequest(req, async () => await publicPlugin(path[1], z.uuid().parse(path[3]))), {
        headers: { "Cache-Control": "no-store" },
      });
    // Custom domains (modules/publishing/custom-domains.ts): Caddy's on-demand TLS asks
    // whether a certificate may be requested – 200 only for verified domains.
    if (path.length === 2 && path[0] === "domains" && path[1] === "allowed") {
      const allowed = await domainAllowed(url.searchParams.get("domain") || "");
      return new Response(allowed ? "ok" : "unknown", {
        status: allowed ? 200 : 404,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    // robots.txt and sitemap.xml of a custom domain (the proxy rewrites them
    // here); the Host decides, other hosts get nothing.
    if (path.length === 2 && path[0] === "domains" && (path[1] === "sitemap" || path[1] === "robots")) {
      const host = req.headers.get("host") || "";
      const body = path[1] === "sitemap" ? (await domainSitemap(host)) : (await domainRobots(host));
      if (body === null) throw new HttpError(404, "Nicht gefunden.");
      return new Response(body, {
        headers: {
          "Content-Type": path[1] === "sitemap" ? "application/xml; charset=utf-8" : "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }
    // Keep public asset authorization identical when the catch-all handles the URL.
    if (path.length === 4 && path[0] === "share" && path[2] === "files")
      return await fileResponse(req, await withShareRequest(req, async () => await publicFile(path[1], path[3])));
    // A shared folder's files as one ZIP (#1660, modules/folders/folder-zip.ts).
    if (path.length === 5 && path[0] === "share" && path[2] === "folders" && path[4] === "zip") {
      const { publicFolderZip } = await import("@/modules/folders/folder-zip");
      return await withShareRequest(req, async () => await publicFolderZip(req, path[1], z.uuid().parse(path[3])));
    }
    // Calendar subscriptions: the secret link is the authorization.
    if (path.length === 2 && path[0] === "calendar" && path[1].endsWith(".ics"))
      return new Response(await calendarFeed(path[1].slice(0, -4)), {
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Cache-Control": "private, no-store",
          "Content-Disposition": 'inline; filename="flowplan.ics"',
        },
      });
    // Denying a request for emergency access from the e-mail (#281,
    // modules/auth/emergency-access.ts): the signed link is the authorization; this
    // page only asks, the button below sends the denial.
    if (path.length === 2 && path[0] === "emergency" && path[1] === "deny") return await emergencyDenyPage(url.searchParams.get("token") || "");
    // "Ich bin da" from a warning about the inactivity message (#282,
    // modules/auth/dead-man-switch.ts): the signed link is the authorization; this
    // page only asks, its button checks in.
    if (path.length === 2 && path[0] === "deadman" && path[1] === "here") return await deadmanHerePage(url.searchParams.get("token") || "");
    const user = await requireUser();
    // Protected pages (#950): below /api/pages/{id}/… nothing while the
    // page's space is locked for this session; answers about them never go
    // into the offline copy (public/sw.js).
    // API tokens get a clear refusal for the page itself too (no lock screen).
    if (path[0] === "pages" && (path.length >= 3 || (path.length === 2 && user.apiScope))) await requireOpenProtected(user, path[1]);
    if (path[0] === "pages" && path.length >= 2 && (await noOfflineCopy(path[1])))
      return withNoCopy(await handleUserGET(req, url, path, user));
    return await handleUserGET(req, url, path, user);
  } catch (e) {
    return error(e);
  }
}
// An answer the service worker does not keep (and drops a kept copy of).
function withNoCopy(response: Response) {
  try {
    response.headers.set("X-Flowplan-No-Copy", "1");
    return response;
  } catch {
    const headers = new Headers(response.headers);
    headers.set("X-Flowplan-No-Copy", "1");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
}
async function handleUserGET(req: Request, url: URL, path: string[], user: Identity) {
  try {
    if (path.length === 1 && path[0] === "tokens")
      return Response.json(await listApiTokens(user));
    // App passwords for folders over WebDAV (#1663, modules/webdav/webdav-passwords.ts).
    if (path.length === 1 && path[0] === "webdav-passwords") {
      if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
      return Response.json(await (await import("@/modules/webdav/webdav-passwords")).webdavSettings(user), { headers: { "Cache-Control": "no-store" } });
    }
    // Installation details for bug reports (#630, modules/admin/diagnostics.ts): the
    // backend part, the instance details only for administrators.
    if (path.length === 1 && path[0] === "diagnostics")
      return Response.json(await backendDiagnostics(user), { headers: { "Cache-Control": "no-store" } });
    // Workflows (#168, modules/workflows/commands.ts): list, state, runs, versions, catalogue, administration.
    if (path[0] === "workflows" || path[0] === "workflow-runs" || path[0] === "workflow-approvals" || (path[0] === "admin" && path[1] === "workflows")) {
      const answer = await withReadMemo(async () => await workflowGet(user, path, url));
      if (answer !== undefined) return Response.json(answer, { headers: { "Cache-Control": "no-store" } });
    }
    // An import started with background=1 (#163): running with its
    // progress, done with the preview or result, failed with the error as the
    // import would have answered it.
    if (path.length === 3 && path[0] === "import" && path[1] === "source" && path[2] === "job") {
      const { jobOutcome } = await import("@/modules/platform/background-jobs");
      const outcome = await jobOutcome(user, z.uuid().parse(url.searchParams.get("id")));
      if (!outcome) throw new HttpError(410, "Der Import wurde unterbrochen, zum Beispiel durch einen Neustart des Servers. Bitte starte ihn erneut.");
      const headers = { "Cache-Control": "no-store" };
      if (outcome.status === "running") return Response.json(outcome, { headers });
      if (outcome.status === "done") return Response.json({ status: "done", result: outcome.value }, { headers });
      const failed = error(outcome.error);
      return Response.json({ status: "failed", code: failed.status, ...(await failed.json()) }, { headers });
    }
    // Choices for the start page's widget settings (modules/home/home-widgets.ts).
    if (path.length === 2 && path[0] === "home" && path[1] === "options")
      return Response.json(
        await homeOptions(user, { workspaceId: url.searchParams.get("workspace"), kind: url.searchParams.get("kind"), pageId: url.searchParams.get("page"), q: url.searchParams.get("q") }),
        { headers: { "Cache-Control": "no-store" } },
      );
    // Block extensions of a workspace (settings), of a page's workspace
    // (editor) or the Flowlets of the start page (`home`, #1496).
    if (path.length === 1 && path[0] === "plugins")
      return Response.json(
        url.searchParams.get("page")
          ? (await pluginsForPage(user, z.uuid().parse(url.searchParams.get("page"))))
          : url.searchParams.get("home")
            ? (await pluginsForHome(user, z.uuid().parse(url.searchParams.get("home"))))
            : (await listPlugins(user, z.uuid().parse(url.searchParams.get("workspace")))),
        { headers: { "Cache-Control": "no-store" } },
      );
    // Flowlets (#1318, modules/flowlets/flowlets.ts): a Flowlet's versions (settings), the
    // databases and properties a block may be bound to (block settings) and
    // the context a frame may read (page title, the reader – by grant).
    if (path.length === 2 && path[0] === "flowlets" && path[1] === "versions")
      return Response.json(await flowletVersions(user, z.uuid().parse(url.searchParams.get("plugin"))), { headers: { "Cache-Control": "no-store" } });
    if (path.length === 2 && path[0] === "flowlets" && path[1] === "bindings")
      return Response.json(await bindingOptions(user, { pageId: url.searchParams.get("page"), workspaceId: url.searchParams.get("workspace"), database: url.searchParams.get("database") || undefined }), {
        headers: { "Cache-Control": "no-store" },
      });
    // The version a block is pinned to; and the in-app editor's files
    // (modules/flowlets/flowlet-drafts.ts): the caller's own draft or a version.
    if (path.length === 2 && path[0] === "flowlets" && path[1] === "pinned")
      return Response.json(await pinnedFlowlet(user, { pluginId: url.searchParams.get("plugin"), pageId: url.searchParams.get("page"), version: url.searchParams.get("version") }), {
        headers: { "Cache-Control": "no-store" },
      });
    if (path.length === 2 && path[0] === "flowlets" && path[1] === "editor")
      return Response.json(await flowletEditorState(user, { pluginId: url.searchParams.get("plugin"), version: url.searchParams.get("version") || undefined }), { headers: { "Cache-Control": "no-store" } });
    if (path.length === 2 && path[0] === "flowlets" && path[1] === "context")
      return Response.json(await flowletContext(user, { pluginId: url.searchParams.get("plugin"), version: url.searchParams.get("version") || undefined, pageId: url.searchParams.get("page") || undefined, workspaceId: url.searchParams.get("workspace") || undefined }), {
        headers: { "Cache-Control": "no-store" },
      });
    // The still pictures of a page's Flowlets (modules/flowlets/flowlet-snapshots.ts).
    if (path.length === 2 && path[0] === "flowlets" && path[1] === "snapshots")
      return Response.json(await flowletSnapshots(user, { pageId: url.searchParams.get("page"), rowId: url.searchParams.get("row") || undefined }), { headers: { "Cache-Control": "no-store" } });
    // Every Flowlet of the instance, for the administrators' kill switch.
    if (path.length === 2 && path[0] === "admin" && path[1] === "flowlets") {
      requireAdmin(user);
      return Response.json({ flowlets: await adminFlowlets() }, { headers: { "Cache-Control": "no-store" } });
    }
    // A frame's database query: the reader's own rights, granted databases only.
    if (path.length === 3 && path[0] === "plugins" && path[2] === "query")
      return Response.json(
        await queryPluginDatabase(user, {
          pluginId: path[1],
          pageId: url.searchParams.get("page"),
          databaseId: url.searchParams.get("database"),
          limit: url.searchParams.get("limit") || undefined,
        }),
        { headers: { "Cache-Control": "no-store" } },
      );
    // The custom domain and look of a publication.
    if (path.length === 1 && path[0] === "domains")
      return Response.json(await domainSettings(user, z.uuid().parse(url.searchParams.get("page"))), {
        headers: { "Cache-Control": "no-store" },
      });
    if (path.length === 1 && path[0] === "webhooks")
      return Response.json({
        webhooks: await listWebhooks(user, z.uuid().parse(url.searchParams.get("workspace"))),
        events: webhookEvents,
      });
    if (path.length === 1 && path[0] === "calendar-feed")
      return Response.json({
        active: await hasCalendarFeed(
          user,
          z.uuid().parse(url.searchParams.get("page")),
          z.string().max(100).parse(url.searchParams.get("view")),
        ),
        caldav: await hasCalDavAccess(user, z.uuid().parse(url.searchParams.get("page")), z.string().max(100).parse(url.searchParams.get("view"))),
      });
    if (path.length === 2 && path[0] === "admin" && path[1] === "audit.csv") {
      requireAdmin(user);
      const cell = (v: string | null) => {
        const text = String(v ?? "");
        // Spreadsheet programs must not run formulas from the log.
        const safe = CSV_FORMULA.test(text) ? `'${text}` : text;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const rowsCsv = await all<{ created_at: string | null; name: string | null; email: string | null; action: string | null; resource_id: string | null; detail: string | null }>(
        "SELECT a.created_at,u.name,u.email,a.action,a.resource_id,a.detail FROM audit a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 100000",
      );
      const csv = [
        ["Zeitpunkt", "Person", "E-Mail", "Aktion", "Ressource", "Details"].map(cell).join(";"),
        ...rowsCsv.map((r) =>
          [r.created_at, r.name, r.email, r.action, r.resource_id, r.detail].map(cell).join(";"),
        ),
      ].join("\r\n");
      return new Response("\ufeff" + csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="flowplan-aktivitaet-${new Date().toISOString().slice(0, 10)}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }
    // Pages and records for "@" in comments (#450).
    if (path.length === 2 && path[0] === "threads" && path[1] === "pages") {
      const { commentPageCandidates } = await import("@/modules/comments/comment-page-mentions");
      return Response.json(
        await commentPageCandidates(
          user,
          z.uuid().parse(url.searchParams.get("page")),
          url.searchParams.get("row") ? z.uuid().parse(url.searchParams.get("row")) : undefined,
          url.searchParams.get("q") || "",
        ),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (path.length === 2 && path[0] === "threads" && path[1] === "mentions")
      return Response.json(
        await inlineMentionCandidates(
          user,
          z.uuid().parse(url.searchParams.get("page")),
          url.searchParams.get("row")
            ? z.uuid().parse(url.searchParams.get("row"))
            : undefined,
          url.searchParams.get("q") || "",
        ),
        { headers: { "Cache-Control": "no-store" } },
      );
    if (path.length === 1 && path[0] === "threads")
      return Response.json(
        await inlineThreads(
          user,
          z.uuid().parse(url.searchParams.get("page")),
          url.searchParams.get("row")
            ? z.uuid().parse(url.searchParams.get("row"))
            : undefined,
          true,
          url.searchParams.get("thread")
            ? z.uuid().parse(url.searchParams.get("thread"))
            : undefined,
        ),
        { headers: { "Cache-Control": "no-store" } },
      );
    // What "Empty trash" would delete for this person, and the trash period (#123).
    if (path.length === 2 && path[0] === "trash" && path[1] === "summary") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      return Response.json({ ...(await trashCounts(user, wid)), days: await trashDays() });
    }
    // Files in the trash this person may restore or delete (#164).
    if (path.length === 2 && path[0] === "trash" && path[1] === "files") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      return Response.json(await listFileTrash(user, wid), { headers: { "Cache-Control": "no-store" } });
    }
    if (path[0] === "trash" && path[1] === "rows") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      await requireMember(user, wid);
      return Response.json(await listRowTrash(user, wid));
    }
    // The newest notifications in short, for the desktop app (no push in
    // Electron, modules/notifications/notification-feed.ts).
    // Older inbox notifications, after the bootstrap's first page
    // (modules/notifications/notification-inbox.ts): the same rows, 50 at a time.
    if (path.length === 2 && path[0] === "notifications" && path[1] === "inbox")
      return Response.json(
        await inboxNotifications(user, { before: url.searchParams.get("before")?.slice(0, 100) || null, limit: INBOX_PAGE }),
        { headers: { "Cache-Control": "no-store" } },
      );
    if (path.length === 1 && path[0] === "notifications")
      return Response.json(await notificationFeed(user, parseSince(url.searchParams.get("since")), { pushOnly: url.searchParams.get("push") === "1", acceptLanguage: req.headers.get("accept-language") }), {
        headers: { "Cache-Control": "no-store" },
      });
    // Tags and property definitions of pages (#70); /api/tags/<id> also
    // lists the readable pages with that tag.
    if (path[0] === "tags" && path.length <= 2)
      return Response.json(
        await tagListing(
          user,
          z.uuid().parse(url.searchParams.get("workspace")),
          path[1] ? z.uuid().parse(path[1]) : undefined,
          url.searchParams.get("sameName") === "1",
        ),
        { headers: { "Cache-Control": "no-store" } },
      );
    // The sub-page list and "recently updated" blocks (#807,
    // modules/document-model/page-blocks-server.ts): their pages for the reader of `page`.
    if (path.length === 1 && path[0] === "page-list")
      return Response.json(
        await pageList(
          user,
          pageListParams.parse({ page: url.searchParams.get("page"), kind: url.searchParams.get("kind"), config: url.searchParams.get("config") ?? undefined }),
        ),
        { headers: { "Cache-Control": "no-store" } },
      );
    // The property values the cards of a sub-space's overview show (#858,
    // modules/workspaces/subspaces.ts): only of the pages the person may open.
    if (path.length === 1 && path[0] === "space-cards")
      return Response.json(
        await spaceCardValues(user, z.uuid().parse(url.searchParams.get("space")), url.searchParams.has("properties") ? (url.searchParams.get("properties") || "").split(",").filter(Boolean) : undefined),
        { headers: { "Cache-Control": "no-store" } },
      );
    // Collections (#86, modules/search/collections.ts): the list, a collection's
    // current results (as this person may read them) and the results of a
    // query not saved yet. `tz` is the reader's time zone for "today".
    if (path[0] === "collections" && path.length <= 2) {
      const timeZone = url.searchParams.get("tz") || undefined;
      const headers = { "Cache-Control": "no-store" };
      if (path[1] === "preview")
        return Response.json(
          await previewQuery(user, z.uuid().parse(url.searchParams.get("workspace")), z.string().max(1000).parse(url.searchParams.get("q") || ""), { timeZone }),
          { headers },
        );
      // Paged (#270): `offset` where to start, `limit` how many (default 500).
      if (path[1])
        return Response.json(
          await runCollection(user, z.uuid().parse(path[1]), {
            timeZone,
            offset: z.coerce.number().int().min(0).catch(0).parse(url.searchParams.get("offset") ?? 0),
            limit: z.coerce.number().int().min(1).max(COLLECTION_RESULTS_MAX).catch(COLLECTION_RESULTS).parse(url.searchParams.get("limit") ?? COLLECTION_RESULTS),
          }),
          { headers },
        );
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      await requireMember(user, wid);
      return Response.json(await listCollections(user, wid), { headers });
    }
    // The query block (#808, modules/documents/query-block-server.ts): its results for the
    // reader of the page `page`, and what its settings offer.
    if (path[0] === "query-block" && (path.length === 1 || (path.length === 2 && path[1] === "options"))) {
      const params = queryBlockParams.parse({
        page: url.searchParams.get("page"),
        config: url.searchParams.get("config") ?? undefined,
        tz: url.searchParams.get("tz") || undefined,
        today: url.searchParams.get("today") || undefined,
        limit: url.searchParams.get("limit") || undefined,
      });
      const headers = { "Cache-Control": "no-store" };
      if (path[1] === "options") return Response.json(await queryBlockOptions(user, params.page), { headers });
      return Response.json(await runQueryBlock(user, params.page, params.config, { timeZone: params.tz, today: params.today, limit: params.limit }), { headers });
    }
    // A live embed (#809, modules/document-model/page-embed-server.ts): the page or section
    // `source` for the reader, with their rights.
    if (path[0] === "page-embed" && path.length === 1) {
      const params = pageEmbedParams.parse({
        source: url.searchParams.get("source"),
        block: url.searchParams.get("block") || undefined,
        heading: url.searchParams.get("heading") || undefined,
        outline: url.searchParams.get("outline") || undefined,
      });
      return Response.json(await pageEmbed(user, params.source, { block: params.block, heading: params.heading, outline: params.outline === "1" }), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    // With an ETag: the app's timed refresh gets 304 while nothing changed –
    // right away while nothing its last answer was read from was written
    // since (modules/platform/kept-answers.ts), else after building it.
    if (path[0] === "bootstrap") {
      const wid = url.searchParams.get("workspace") || undefined,
        // The person's time zone for "today" of the task count (#1112).
        zone = zoneFromCookies(req.headers.get("cookie"));
      const key = `bootstrap\n${wid ?? ""}\n${zone ?? ""}\n${contentLocale()}\n${JSON.stringify(user)}`;
      const unchanged = keptNotModified(key, req.headers.get("if-none-match"));
      if (unchanged) return unchanged;
      const tracked = await trackedAnswer(() => bootstrap(user, wid, zone));
      return keepAnswer(key, tracked, bootstrapResponse(req, tracked.value));
    }
    // Offline copies on a device: readable pages and what changed since.
    if (path.length === 2 && path[0] === "offline" && path[1] === "changes") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      return Response.json(
        await offlineChanges(user, wid, parseSince(url.searchParams.get("since"))),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // The app's own files for the offline copy (#47): every file of the
    // client build, so parts never opened online load offline as well.
    if (path.length === 2 && path[0] === "offline" && path[1] === "assets")
      return Response.json(offlineAssets(), { headers: { "Cache-Control": "no-store" } });
    // Openly licensed images (Openverse) for boards and documents.
    if (path.length === 2 && path[0] === "images" && path[1] === "search") {
      if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
      return Response.json(
        { results: await searchImages(url.searchParams.get("q") || "", Number(url.searchParams.get("page") || 1)) },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // GIFs for boards (GIPHY or Tenor, only with a key; modules/files/gif-search.ts).
    if (path.length === 2 && path[0] === "images" && path[1] === "gifs") {
      const q = url.searchParams.get("q");
      if (q === null) return Response.json({ enabled: !user.demo && !!gifProvider() }, { headers: { "Cache-Control": "no-store" } });
      if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
      return Response.json({ results: await searchGifs(q) }, { headers: { "Cache-Control": "no-store" } });
    }
    // Own whiteboard templates of the board's workspace.
    if (path.length === 3 && path[0] === "whiteboards" && path[2] === "templates")
      return Response.json({ templates: await listBoardTemplates(user, path[1]) }, { headers: { "Cache-Control": "no-store" } });
    // Own devices of the workspace for racks on boards (#90).
    if (path.length === 3 && path[0] === "whiteboards" && path[2] === "rack-templates")
      return Response.json({ templates: await listRackTemplates(user, path[1]) }, { headers: { "Cache-Control": "no-store" } });
    // Live data of database records shown as cards on a whiteboard.
    if (path.length === 3 && path[0] === "whiteboards" && path[2] === "cards") {
      await requirePage(user, z.uuid().parse(path[1]));
      const refs = (url.searchParams.get("rows") || "")
        .split(",")
        .filter(Boolean)
        .slice(0, 200)
        .map((ref) => {
          const [pageId, rowId] = ref.split(":");
          return { pageId: z.uuid().parse(pageId), rowId: z.uuid().parse(rowId) };
        });
      return Response.json({ cards: await whiteboardRowCards(user, refs) }, { headers: { "Cache-Control": "no-store" } });
    }
    // "Relationen als Diagramm" (#1073): without `follow` the relation
    // properties the start record offers, with it the records and links
    // along them – only what the caller may read.
    if (path.length === 3 && path[0] === "whiteboards" && path[2] === "relation-graph") {
      await requirePage(user, z.uuid().parse(path[1]));
      const start = { pageId: z.uuid().parse(url.searchParams.get("page")), rowId: z.uuid().parse(url.searchParams.get("row")) };
      const raw = url.searchParams.get("follow");
      if (!raw) return Response.json(await relationGraphProperties(user, start), { headers: { "Cache-Control": "no-store" } });
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new HttpError(400, "Ungültige Eingabe.");
      }
      const follow = relationGraphSpecSchema.shape.follow.parse(parsed);
      const depth = (name: string) => z.coerce.number().int().min(0).max(RELATION_GRAPH_MAX_DEPTH).parse(url.searchParams.get(name) ?? "0");
      const limit = z.coerce.number().int().min(1).max(RELATION_GRAPH_MAX_NODES).parse(url.searchParams.get("limit") ?? String(RELATION_GRAPH_MAX_NODES));
      return Response.json(
        { ...(await relationGraphFor(user, start, follow, { up: depth("up"), down: depth("down"), limit })), limit },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // Links between pages as a graph; texts naming a page without a link.
    if (path.length === 1 && path[0] === "graph") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      await requireMember(user, wid);
      // Journal days: hidden, one dot per month or each day.
      const days = z.enum(["hide", "month", "show"]).catch("hide").parse(url.searchParams.get("days") || "hide");
      return Response.json(await pageGraph(user, wid, { days }), { headers: { "Cache-Control": "no-store" } });
    }
    // The page overview of a notebook (modules/notebooks/notebook-organize.ts): pages for
    // its pickers, or its deleted sheets.
    if (path.length === 3 && path[0] === "pages" && path[2] === "notebook") {
      const page = await requirePage(user, z.uuid().parse(path[1]));
      await requireUnlocked(user, page);
      if (page.kind !== "notebook") throw new HttpError(400, "Kein Notizbuch.");
      const part = z.enum(["peers", "trash"]).parse(url.searchParams.get("part"));
      return Response.json(part === "peers" ? await notebookPeers(user, page) : { trash: await sheetTrash(page) }, { headers: { "Cache-Control": "no-store" } });
    }
    // Flashcards (modules/study/study-session.ts): the person's own counts and next cards of a
    // deck – the command study.queue as a read, for read tokens too. With
    // offline=1 the whole deck for the offline copy (modules/offline/offline-plan.ts).
    if (path.length === 3 && path[0] === "pages" && path[2] === "study") {
      // Flashcards switched off for the instance (#386): no studying.
      await requireModule("flashcards");
      if (url.searchParams.get("offline") === "1")
        return Response.json(await studyOffline(user, { pageId: path[1], zone: url.searchParams.get("zone") || undefined }), { headers: { "Cache-Control": "no-store" } });
      const limit = url.searchParams.get("limit");
      return Response.json(
        await studyQueue(user, {
          pageId: path[1],
          viewId: url.searchParams.get("view") || undefined,
          zone: url.searchParams.get("zone") || undefined,
          limit: limit === null ? undefined : Number(limit),
          ahead: url.searchParams.get("ahead") === "1" || undefined,
        }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // A deck's cards as CSV, with the person's own learning state on
    // request – or (format=apkg) as an Anki package, without it.
    if (path.length === 4 && path[0] === "pages" && path[2] === "study" && path[3] === "export") {
      if (url.searchParams.get("format") === "apkg") {
        const out = await studyAnkiExport(user, { pageId: path[1], zone: url.searchParams.get("zone") || undefined, viewId: url.searchParams.get("view") || undefined });
        return new Response(new Uint8Array(out.bytes), {
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(out.name)}`,
            "Cache-Control": "no-store",
          },
        });
      }
      const out = await studyExport(user, {
        pageId: path[1],
        state: url.searchParams.get("state") === "1",
        zone: url.searchParams.get("zone") || undefined,
        viewId: url.searchParams.get("view") || undefined,
      });
      return new Response(out.csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(out.name)}`,
          "Cache-Control": "no-store",
        },
      });
    }
    // All decks of a workspace: what is due, and the statistics.
    if (path.length === 2 && path[0] === "study" && (path[1] === "due" || path[1] === "stats")) {
      const zone = url.searchParams.get("zone") || undefined;
      const workspaceId = url.searchParams.get("workspace") || undefined;
      return Response.json(
        path[1] === "due" ? await studyDue(user, { workspaceId, zone }) : await studyStats(user, { workspaceId, pageId: url.searchParams.get("page") || undefined, zone }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // "Auf Whiteboards" (#1072): the boards with a card of the page or record.
    if ((path.length === 3 || path.length === 5) && path[0] === "pages" && path.at(-1) === "whiteboards" && (path.length === 3 || path[2] === "rows"))
      return Response.json(
        { boards: await boardBacklinks(user, z.uuid().parse(path[1]), path.length === 5 ? z.uuid().parse(path[3]) : undefined) },
        { headers: { "Cache-Control": "no-store" } },
      );
    if (path.length === 3 && path[0] === "pages" && path[2] === "unlinked") {
      const page = await requirePage(user, z.uuid().parse(path[1]));
      await requireUnlocked(user, page);
      return Response.json({ mentions: await unlinkedMentions(user, page) }, { headers: { "Cache-Control": "no-store" } });
    }
    // "Antwort an Anfragende" for the record's comment box (#1093,
    // modules/capture/requester-mail.ts): whether it is offered, to whom, and whether
    // this person may send one.
    if (path.length === 5 && path[0] === "pages" && path[2] === "rows" && path[4] === "requester") {
      const { requesterStatus } = await import("@/modules/capture/requester-mail");
      return Response.json(await requesterStatus(user, z.uuid().parse(path[1]), z.uuid().parse(path[3])), { headers: { "Cache-Control": "no-store" } });
    }
    // The record's SLA (#1264, modules/sla/sla-server.ts).
    if (path.length === 5 && path[0] === "pages" && path[2] === "rows" && path[4] === "sla") {
      const { rowSla } = await import("@/modules/sla/sla-server");
      return Response.json(await rowSla(user, z.uuid().parse(path[1]), z.uuid().parse(path[3])), { headers: { "Cache-Control": "no-store" } });
    }
    // The record's activity (#1091, modules/databases/row-activity.ts): newest first,
    // ?before=<next of the last page>&limit=1..200.
    if (path.length === 5 && path[0] === "pages" && path[2] === "rows" && path[4] === "activity") {
      const limit = url.searchParams.get("limit");
      return Response.json(
        await rowActivity(user, z.uuid().parse(path[1]), z.uuid().parse(path[3]), {
          before: url.searchParams.get("before"),
          limit: limit === null ? undefined : z.coerce.number().int().min(1).max(200).parse(limit),
        }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (path.length === 5 && path[0] === "pages" && path[2] === "rows" && path[4] === "unlinked") {
      const page = await requirePage(user, z.uuid().parse(path[1]));
      await requireUnlocked(user, page);
      const rowId = z.uuid().parse(path[3]);
      await requireRow(user, page.id, rowId);
      return Response.json({ mentions: await unlinkedMentions(user, page, rowId) }, { headers: { "Cache-Control": "no-store" } });
    }
    // Whether the person uses the iPhone/Android app or the desktop app –
    // the hint for "In der App öffnen" in the browser (#972, modules/mobile/app-usage.ts).
    if (path.length === 1 && path[0] === "app-usage")
      return Response.json(await appUsage(user), { headers: { "Cache-Control": "no-store" } });
    // The person's own sessions (devices).
    if (path.length === 1 && path[0] === "sessions") {
      const token = (await cookies()).get(cookieName)?.value;
      const [sessions, policy] = await readPair(() => mySessions(user, token), rememberPolicy);
      return Response.json({ sessions, rememberAvailable: !!policy }, { headers: { "Cache-Control": "no-store" } });
    }
    // Settings → Sicherheitscheck: one's own account, shares and sign-ins.
    if (path.length === 1 && path[0] === "security")
      return Response.json({ ...(await mySecurity(user, (await cookies()).get(cookieName)?.value)), htmlScripts: await htmlScriptsList(user) } satisfies MySecurity, {
        headers: { "Cache-Control": "no-store" },
      });
    // Settings → Freigaben (#1232): everything one shared; `?scope=all`
    // every share of the instance, for administrators only.
    if (path.length === 1 && path[0] === "sharing")
      return Response.json(await sharingOverview(user, z.enum(["mine", "all"]).catch("mine").parse(url.searchParams.get("scope") ?? "mine")), { headers: { "Cache-Control": "no-store" } });
    // Who has access to exactly this page (the share dialog).
    if (path.length === 3 && path[0] === "pages" && path[2] === "shares")
      return Response.json(await pageShares(user, z.uuid().parse(path[1])), { headers: { "Cache-Control": "no-store" } });
    // What moving a page into a database would change (confirmation).
    if (path.length === 3 && path[0] === "pages" && path[2] === "to-record") {
      const plan = await pageToRecordPlan(user, z.uuid().parse(path[1]));
      const { page, ...rest } = plan;
      return Response.json({ ...rest, title: page.title }, { headers: { "Cache-Control": "no-store" } });
    }
    // Where files dropped on a database go (#905): its Files properties the
    // person may change, and whether they may add one.
    if (path.length === 3 && path[0] === "pages" && path[2] === "file-fields") {
      const database = await requirePage(user, z.uuid().parse(path[1]));
      if (database.kind !== "database") throw new HttpError(400, "Einträge gibt es nur in Datenbanken.");
      return Response.json(await fileFieldOptions(user, database), { headers: { "Cache-Control": "no-store" } });
    }
    // A folder's files and pages, sorted, filtered and a window at a time
    // (#1658, modules/folders/folders.ts).
    if (path.length === 3 && path[0] === "pages" && path[2] === "folder") {
      const { listFolder } = await import("@/modules/folders/folders");
      return Response.json(await listFolder(user, z.uuid().parse(path[1]), Object.fromEntries([...url.searchParams].filter(([, value]) => value))), { headers: { "Cache-Control": "no-store" } });
    }
    // The links to collect files in a folder (#1661, modules/collect/collect-links.ts).
    if (path.length === 3 && path[0] === "pages" && path[2] === "collect-links") {
      const { listCollectLinks } = await import("@/modules/collect/collect-links");
      return Response.json(await listCollectLinks(user, path[1]), { headers: { "Cache-Control": "no-store" } });
    }
    // A folder with its subfolders, or a selection of it, as one ZIP
    // (#1660, modules/folders/folder-zip.ts).
    if (path.length === 3 && path[0] === "pages" && path[2] === "zip") {
      const { folderZip } = await import("@/modules/folders/folder-zip");
      return await folderZip(req, user, z.uuid().parse(path[1]));
    }
    // The tasks of a document and the databases they can move to (#420).
    if (path.length === 3 && path[0] === "pages" && path[2] === "tasks-to-database")
      return Response.json(await tasksToDatabasePlan(user, z.uuid().parse(path[1])), { headers: { "Cache-Control": "no-store" } });
    // What turning a record into a page would change (confirmation).
    if (path.length === 5 && path[0] === "pages" && path[2] === "rows" && path[4] === "to-page") {
      const plan = await recordToPagePlan(user, z.uuid().parse(path[1]), z.uuid().parse(path[3]));
      return Response.json(
        {
          title: plan.title,
          properties: plan.properties.map(({ name, text }) => ({ name, text })),
          comments: plan.comments,
          versions: plan.versions,
          restricted: plan.restricted,
          relations: plan.relations,
          targets: plan.targets,
          target: plan.target,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // E-mail inbound addresses of a workspace (owners, modules/capture/inbound-mail.ts).
    if (path.length === 1 && path[0] === "inbound-mail")
      return Response.json(await listInboundAddresses(user, z.uuid().parse(url.searchParams.get("workspace"))), { headers: { "Cache-Control": "no-store" } });
    // Quick capture of the desktop app: targets with what the shorthand can
    // fill there (modules/capture/desktop-capture.ts).
    if (path.length === 2 && path[0] === "capture" && path[1] === "targets")
      return Response.json(await desktopCaptureTargets(user), { headers: { "Cache-Control": "no-store" } });
    // "+ Eigenschaft" (#821): the properties a capture into a target can
    // set, and records of a relation by title (modules/capture/capture-fields.ts).
    if (path.length === 2 && path[0] === "capture" && path[1] === "fields")
      return Response.json(await captureFields(user, { target: url.searchParams.get("target") || undefined }), { headers: { "Cache-Control": "no-store" } });
    if (path.length === 2 && path[0] === "capture" && path[1] === "records")
      return Response.json(
        await captureRecords(user, { target: url.searchParams.get("target") || undefined, field: url.searchParams.get("field"), q: url.searchParams.get("q") || "" }),
        { headers: { "Cache-Control": "no-store" } },
      );
    // "Eingang sortieren" (#940, modules/capture/inbox-sort.ts): the items of the
    // person's capture inbox with suggestions, the destinations and rules.
    if (path.length === 2 && path[0] === "capture" && path[1] === "sort")
      return Response.json(await sortQueue(user, z.uuid().parse(url.searchParams.get("page"))), { headers: { "Cache-Control": "no-store" } });
    // Databases to capture into, and the person's default.
    if (path.length === 1 && path[0] === "capture") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      return Response.json(await captureTargets(user, wid), { headers: { "Cache-Control": "no-store" } });
    }
    // Synced blocks that can be inserted into another page.
    if (path.length === 1 && path[0] === "synced") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      await requireMember(user, wid);
      return Response.json({ blocks: await listSyncedBlocks(user, wid) }, { headers: { "Cache-Control": "no-store" } });
    }
    // Tasks in documents assigned to the person ("Meine Aufgaben").
    if (path.length === 1 && path[0] === "tasks") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      await requireMember(user, wid);
      const done = url.searchParams.get("done") === "1";
      return Response.json(
        {
          tasks: await myTasks(user, wid, done, { records: true }),
          others: await otherWorkspaceTasks(user, wid, done, { records: true }),
          // The own task page ("Aufgabe hinzufügen", #208): its id, name and
          // icon once made, and whether the person may add tasks here (not guests, readers).
          // Where the field writes (#457): the page or a task database.
          personal: await personalTasks(user, wid),
          // "Auch Aufgaben ohne Person aus meinen Seiten" (#511, command `tasks.unassigned`).
          unassigned: await userUnassignedTasks(user.id),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // My tasks → "Alle Arbeitsbereiche" (#564): tasks and task records of
    // all the person's workspaces at once (modules/tasks/all-workspace-tasks.ts);
    // `workspace` is the current one, for "Aufgabe hinzufügen".
    if (path.length === 2 && path[0] === "tasks" && path[1] === "all") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      await requireMember(user, wid);
      let filter: unknown;
      try {
        filter = JSON.parse(url.searchParams.get("filter") || "{}");
      } catch {
        throw new HttpError(400, "Ungültiger Filter.");
      }
      const workspaces = (url.searchParams.get("workspaces") || "").split(",").filter(Boolean);
      return Response.json(
        {
          ...(await allWorkspaceTasks(user, {
            done: url.searchParams.get("done") === "1",
            records: url.searchParams.get("records") !== "0",
            workspaces,
            filter,
          })),
          personal: await personalTasks(user, wid),
          unassigned: await userUnassignedTasks(user.id),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // The task databases "Aufgabe hinzufügen" can write into (#457), and
    // the journals whose today it can write into (#803).
    if (path.length === 2 && path[0] === "tasks" && path[1] === "targets") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      await requireMember(user, wid, "editor");
      const databases = await taskTargetDatabases(user, wid);
      const [journals, target] = await readPair(() => taskTargetJournals(user, wid), () => myTaskTarget(user, wid));
      return Response.json(
        { databases, journals, target },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // Journal: review of a period, appointments of a day.
    if (path.length === 3 && path[0] === "journals" && path[2] === "review") {
      const journal = await requirePage(user, z.uuid().parse(path[1]));
      if (journal.kind !== "journal") throw new HttpError(400, "Kein Journal.");
      await requireUnlocked(user, journal);
      const from = journalDate.parse(url.searchParams.get("from"));
      const to = journalDate.parse(url.searchParams.get("to"));
      // A whole month: its summary page, when there is one (modules/journal/journal-summary.ts).
      const month = wholeMonth(from, to);
      const review = await journalReview(journal, from, to);
      const [summaryId, aiSummaryId] = await readPair(
        async () => month ? existingSummary(user, journal, month) : null,
        () => existingAiSummary(user, journal, from, to),
      );
      return Response.json({ ...review, ...(month && { summaryId }), aiSummaryId }, { headers: { "Cache-Control": "no-store" } });
    }
    // "Leere Tage entfernen": the preview of what would go to the trash.
    if (path.length === 3 && path[0] === "journals" && path[2] === "empty") {
      const journal = await requirePage(user, z.uuid().parse(path[1]), true);
      await requireUnlocked(user, journal);
      return Response.json(
        // `zone`: the person's time zone, for "An diesem Tag erledigt" (the
        // same rule as the automatic tidying, modules/journal/journal-days.ts).
        { days: await emptyJournalDays(user, journal, journalDate.parse(url.searchParams.get("today")), journalZone(url.searchParams.get("zone"))) },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // "An diesem Tag erledigt" (#169): records that became done on the day
    // (modules/journal/journal-completed.ts), for a stored day and for today's draft.
    if (path.length === 3 && path[0] === "journals" && path[2] === "completed") {
      const zone = z.string().max(100).catch("UTC").parse(url.searchParams.get("zone") || "UTC");
      // mine=1 "Nur meine", mine=0 "Alle"; without it the reader's choice
      // for the journal, "Nur meine" when they never chose.
      const mineParam = url.searchParams.get("mine");
      const mine = mineParam === null ? undefined : !["0", "false"].includes(mineParam);
      return Response.json(await journalDayCompleted(user, z.uuid().parse(path[1]), zone, mine), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    // "Termine aus" (#830): the databases with a date the person may read,
    // for the journal's settings (only who may change them).
    if (path.length === 3 && path[0] === "journals" && path[2] === "event-sources") {
      const journal = await requirePage(user, z.uuid().parse(path[1]), true);
      if (journal.kind !== "journal") throw new HttpError(400, "Diese Seite ist kein Journal.");
      await requireUnlocked(user, journal);
      return Response.json({ databases: await journalEventSources(user, journal) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (path.length === 3 && path[0] === "journals" && path[2] === "events") {
      // A draft day (not stored yet) shows the appointments of its date too.
      const draft = await dayOrDraft(user, z.uuid().parse(path[1]));
      if (draft) {
        await requireUnlocked(user, draft.journal);
        const zone = z.string().max(100).catch("UTC").parse(url.searchParams.get("zone") || "UTC");
        // Without the sources the journal leaves out (#830).
        const events = await databaseEvents(user, draft.journal.workspace_id, draft.date, zone, await journalEventChoice(draft.journal.id));
        let calendarError = "";
        try {
          if (!user.demo) events.push(...await calendarEvents(draft.journal.id, draft.date, zone));
        } catch (e) {
          calendarError = e instanceof HttpError ? e.message : "Der Kalender konnte nicht geladen werden.";
        }
        events.sort((a, b) => Number(a.timed) - Number(b.timed) || a.start.localeCompare(b.start));
        return Response.json({ events, calendarError }, { headers: { "Cache-Control": "no-store" } });
      }
      const day = await requirePage(user, z.uuid().parse(path[1]));
      const { journal_date: date, parent_id: journalId } = day;
      if (!date || !journalId) throw new HttpError(400, "Kein Journaltag.");
      await requireUnlocked(user, day);
      const zone = z.string().max(100).catch("UTC").parse(url.searchParams.get("zone") || "UTC");
      let calendarError = "";
      const [events, external] = await readPair(
        async () => databaseEvents(user, day.workspace_id, date, zone, await journalEventChoice(journalId)),
        async () => {
          if (user.demo) return [];
          try {
            return await calendarEvents(journalId, date, zone);
          } catch (e) {
            calendarError = e instanceof HttpError ? e.message : "Der Kalender konnte nicht geladen werden.";
            return [];
          }
        },
      );
      events.push(...external);
      events.sort((a, b) => Number(a.timed) - Number(b.timed) || a.start.localeCompare(b.start));
      return Response.json({ events: await withMeetingNotes(user, day, events), calendarError }, { headers: { "Cache-Control": "no-store" } });
    }
    // A pasted block link: title and start of the block (#88).
    if (path[0] === "pages" && path[1] && path[2] === "blocks" && path[3] && !path[4]) {
      const row = url.searchParams.get("row");
      return Response.json(await blockPreview(user, z.uuid().parse(path[1]), path[3], row ? z.uuid().parse(row) : null), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    // Headings and blocks of other pages for "@" (#88).
    if (path[0] === "blocks" && !path[1]) {
      const wid = url.searchParams.get("workspace") || "";
      await requireMember(user, wid);
      const exclude = url.searchParams.get("exclude");
      return Response.json(await searchBlocks(user, wid, url.searchParams.get("q") || "", exclude && /^[0-9a-f-]{36}$/i.test(exclude) ? exclude : null), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    // The icons of link targets (#96): pages and records one may read;
    // with include=summary also the title, space and place in the tree of
    // the pages (modules/api/navigation.ts).
    if (path[0] === "link-targets" && !path[1]) {
      const targets = await linkTargets(user, (url.searchParams.get("ids") || "").split(",").filter(Boolean));
      return Response.json(
        { targets: url.searchParams.get("include") === "summary" ? await withSummaries(user, targets) : targets },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // The page tree one level at a time, the way up from a page, the
    // favourites and recent pages (modules/api/navigation.ts).
    if (path[0] === "navigation" && path.length === 1) {
      const params = navigationParams.parse({
        workspace: url.searchParams.get("workspace"),
        parent: url.searchParams.get("parent"),
        sort: url.searchParams.get("sort") || undefined,
        cursor: url.searchParams.get("cursor") || undefined,
        limit: url.searchParams.get("limit") || undefined,
      });
      return Response.json(await navigationChildren(user, params.workspace, params.parent, params), { headers: { "Cache-Control": "no-store" } });
    }
    if (path[0] === "navigation" && path[1] === "ancestors" && path.length === 2)
      return Response.json(await navigationAncestors(user, url.searchParams.get("page") || ""), { headers: { "Cache-Control": "no-store" } });
    if (path[0] === "navigation" && path[1] === "section" && path.length === 2) {
      const params = navigationSectionParams.parse({
        workspace: url.searchParams.get("workspace"),
        name: url.searchParams.get("name"),
        cursor: url.searchParams.get("cursor") || undefined,
        limit: url.searchParams.get("limit") || undefined,
      });
      return Response.json(await navigationSection(user, params.workspace, params.name, params), { headers: { "Cache-Control": "no-store" } });
    }
    // The terms marked in the workspace's texts (#1799, modules/document-model/vocabulary.ts),
    // with an ETag: 304 right away while nothing they were read from
    // changed; and what one term means.
    if (path[0] === "vocabulary" && !path[1]) {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      const key = `vocabulary\n${wid}\n${JSON.stringify(user)}`;
      const unchanged = keptNotModified(key, req.headers.get("if-none-match"));
      if (unchanged) return unchanged;
      const tracked = await trackedAnswer(async () => {
        await requireMember(user, wid);
        return await workspaceVocabulary(user, wid);
      });
      return keepAnswer(key, tracked, jsonWithTag(req, tracked.value));
    }
    if (path[0] === "vocabulary" && path[1] && path[2] && !path[3])
      return Response.json(await vocabularyExplanation(user, z.uuid().parse(path[1]), z.uuid().parse(path[2])), { headers: { "Cache-Control": "no-store" } });
    // The start of the text of documents in the document list (#1010):
    // pages one may read, outside encrypted spaces and locks.
    if (path[0] === "page-excerpts" && !path[1])
      return Response.json(
        { excerpts: await pageExcerpts(user, (url.searchParams.get("ids") || "").split(",").filter(Boolean)) },
        { headers: { "Cache-Control": "no-store" } },
      );
    if (path[0] === "pages" && path[1] && path[2] === "preview") {
      // With ?full=1 the whole document (page cards on whiteboards, #549),
      // with an ETag: the cards' refresh gets 304 while nothing changed.
      if (url.searchParams.get("full") === "1") return jsonWithTag(req, await pagePreview(user, z.uuid().parse(path[1]), { full: true }));
      return Response.json(await pagePreview(user, z.uuid().parse(path[1])), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (path[0] === "pages" && path[2] === "linked" && path[3])
      return Response.json(await linkedDatabaseData(user, path[1], path[3]));
    // Embeddings inside a record document.
    if (
      path[0] === "pages" &&
      path[2] === "rows" &&
      path[3] &&
      path[4] === "linked" &&
      path[5]
    )
      return Response.json(
        await linkedDatabaseData(user, path[1], path[5], z.uuid().parse(path[3])),
      );
    if (
      path[0] === "pages" &&
      path[2] === "snapshots" &&
      path[3] &&
      path[4] === "changes"
    )
      return Response.json(
        await snapshotChanges(
          user,
          z.uuid().parse(path[1]),
          z.uuid().parse(path[3]),
          url.searchParams.get("against")
            ? z.uuid().parse(url.searchParams.get("against"))
            : undefined,
        ),
      );
    if (
      path[0] === "pages" &&
      path[2] === "rows" &&
      path[4] === "snapshots" &&
      path[5] &&
      path[6] === "changes"
    )
      return Response.json(
        await rowSnapshotChanges(
          user,
          z.uuid().parse(path[1]),
          z.uuid().parse(path[3]),
          z.uuid().parse(path[5]),
          url.searchParams.get("against")
            ? z.uuid().parse(url.searchParams.get("against"))
            : undefined,
        ),
      );
    // The record view's surroundings in one request (modules/databases/record-context.ts).
    if (path.length === 5 && path[0] === "pages" && path[2] === "rows" && path[4] === "context")
      return Response.json(await recordContext(user, z.uuid().parse(path[1]), z.uuid().parse(path[3])), {
        headers: { "Cache-Control": "no-store" },
      });
    if (
      path[0] === "pages" &&
      path[2] === "rows" &&
      path[3] &&
      path[4] === "backlinks"
    )
      return Response.json(
        await recordBacklinks(
          user,
          z.uuid().parse(path[1]),
          z.uuid().parse(path[3]),
        ),
      );
    // A large database's records in windows of a view, "select all" and
    // the CSV export of the view (modules/api/row-window.ts).
    if (path.length === 3 && path[0] === "pages" && path[2] === "rows") {
      const pageId = z.uuid().parse(path[1]);
      const params = url.searchParams;
      const number = (name: string) => (params.get(name) === null ? undefined : z.coerce.number().int().min(0).max(10_000_000).parse(params.get(name)));
      if (params.get("format") === "csv") {
        const out = await windowCsv(user, pageId, {
          view: params.get("view") || undefined,
          query: params.get("q") || undefined,
          searchIn: params.get("in")?.slice(0, 200) || undefined,
          columns: (params.get("columns") || "").split(",").filter(Boolean).slice(0, 500),
          content: params.get("content") === "1",
        });
        const encoder = new TextEncoder();
        const chunks = out.chunks();
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            const next = await chunks.next();
            if (next.done) controller.close();
            else controller.enqueue(encoder.encode(next.value));
          },
        });
        return new Response(body, {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(out.name)}`,
            "Cache-Control": "no-store",
          },
        });
      }
      return Response.json(
        await windowRows(user, pageId, {
          view: params.get("view") || undefined,
          query: params.get("q") || undefined,
          searchIn: params.get("in")?.slice(0, 200) || undefined,
          offset: number("offset"),
          limit: number("limit"),
          all: params.get("all") === "1",
          ids: params.get("select") === "ids",
          row: params.get("row") ? z.uuid().parse(params.get("row")) : undefined,
          summaries: params.get("summaries") === "1",
        }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (path[0] === "pages" && path[2] === "rows" && path[3]) {
      const data = await rowDocumentData(user, path[1], path[3]);
      // Opening a record (dialog or full page, X-Flowplan-Visit) counts for
      // the person's own quick search (#243); reloads and prefetches do not.
      if (req.headers.get("x-flowplan-visit") === "1") await recordSearchVisit(user, path[1], path[3]);
      return jsonWithTag(req, data);
    }
    // Opening a page (header X-Flowplan-Visit) records the visit: read
    // receipts and changes since then. Reloads and embeds do not.
    // Today's journal day while it is a draft (modules/journal/journal-days.ts).
    if (path[0] === "pages" && path[1] && path.length === 2 && z.uuid().safeParse(path[1]).success && !(await one("SELECT 1 FROM pages WHERE id=?", path[1]))) {
      const draft = await journalDraftPage(user, path[1]);
      if (draft && "existing" in draft) return Response.json(await pageData(user, draft.existing, { presence: false }), { headers: { "Cache-Control": "no-store" } });
      if (draft) return Response.json(draft.data, { headers: { "Cache-Control": "no-store" } });
    }
    if (path[0] === "pages" && path[1]) {
      // Offline refreshes (X-Flowplan-Offline) and loading ahead on hover
      // (X-Flowplan-Prefetch, modules/app-shell/ui/prefetch.ts) do not count as presence.
      const presence = req.headers.get("x-flowplan-offline") !== "1" && req.headers.get("x-flowplan-prefetch") !== "1",
        visit = req.headers.get("x-flowplan-visit") === "1";
      // The app's records of a database (modules/databases/row-delta.ts): slim, only
      // what changed since a cursor, or in windows above the threshold.
      const rowsOptions = pageRowsOptions(url);
      // The refresh of an open page (no visit): 304 right away while
      // nothing its last answer was read from changed (modules/platform/kept-answers.ts);
      // the person stays present on the page as with a full answer.
      const key = !visit && path.length === 2 ? `page\n${path[1]}\n${presence ? 1 : 0}\n${contentLocale()}\n${JSON.stringify(user)}\n${JSON.stringify(rowsOptions)}` : null;
      if (key) {
        const unchanged = keptNotModified(key, req.headers.get("if-none-match"));
        if (unchanged) {
          if (presence) await notePresence(path[1], user.id);
          return unchanged;
        }
      }
      // Opening a database: built in a worker thread when one is free (modules/databases/page-open.ts).
      if (visit && path.length === 2) {
        const opened = await openDatabase(user, path[1], presence, rowsOptions);
        if (opened) return jsonTextWithTag(req, new Uint8Array(opened.body), { headers: rowsHeader(opened.rows) }, opened.etag);
      }
      const tracked = await trackedAnswer(async () => await withActivity(user, await pageData(user, path[1], { presence, renew: visit && presence, ...rowsOptions }), visit));
      const response = jsonWithTag(req, tracked.value, { headers: rowsHeader(rowsKind(tracked.value)) });
      return key ? keepAnswer(key, tracked, response) : response;
    }
    if (path[0] === "settings") {
      const wid = url.searchParams.get("workspace") || "";
      await requireMember(user, wid, "owner");
      return Response.json({
        // With who invited, when, the pages waiting for them, the groups
        // that come with it (#861) and the link.
        invites: await (async () => {
          type Invite = { id: string; email: string; role: string; guest: number; created_at: number | null; token: string; inviter: string | null; pages: string | null; group_ids: string | null };
          const groups = await workspaceGroupMap(wid);
          for (const open of await all<{ id: string }>("SELECT id FROM invites WHERE workspace_id=? AND token IS NULL", wid))
            await run("UPDATE invites SET token=? WHERE id=?", inviteToken(), open.id);
          return (await all<Invite>(
          `SELECT i.id,i.email,i.role,i.guest,i.created_at,i.token,i.group_ids,u.name inviter,
             (SELECT ${sql.jsonGroupArray("p.title")} FROM invite_grants g JOIN pages p ON p.id=g.resource_id WHERE g.workspace_id=i.workspace_id AND lower(g.email)=lower(i.email) AND p.deleted_at IS NULL) pages
           FROM invites i LEFT JOIN users u ON u.id=i.created_by WHERE i.workspace_id=? ORDER BY i.created_at DESC`,
          wid,
        )).map(({ group_ids, ...i }) => ({ ...i, pages: z.array(z.string()).parse(JSON.parse(i.pages || "[]")), groups: inviteGroupNames(group_ids, groups) }));
        })(),
        // Invitation links for several people (#320, modules/workspaces/invite-links.ts).
        inviteLinks: await listInviteLinks(wid),
        inviteLinksEnabled: await inviteLinksEnabled(),
        groups: await all("SELECT * FROM groups WHERE workspace_id=?", wid),
        groupMembers: await all(
          "SELECT gm.* FROM group_members gm JOIN groups g ON g.id=gm.group_id WHERE g.workspace_id=?",
          wid,
        ),
        grants: await all(
          "SELECT g.resource_id,g.user_id,g.group_id,g.role FROM grants g WHERE g.workspace_id=?",
          wid,
        ),
        // SSO groups mapped to membership and groups, and what they granted.
        sso: !!process.env.OIDC_ISSUER,
        ssoMappings: await listSsoMappings(wid),
        ssoSources: await ssoSources(wid),
        // Members whose name this owner may not change, with why (#975).
        nameRefusals: await ownerRenameRefusals(user.id, wid),
      });
    }
    // The content manager and the archive of a space (#806,
    // modules/documents/content-manager.ts).
    if (path[0] === "content" && path.length === 1) {
      const params = Object.fromEntries(
        ["filter", "months", "offset", "limit"].flatMap((k) => (url.searchParams.get(k) ? [[k, url.searchParams.get(k)]] : [])),
      );
      return Response.json(
        await listContent(user, {
          workspaceId: url.searchParams.get("workspace") || "",
          spaceId: url.searchParams.get("space") || undefined,
          ...params,
        }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // The quick search with nothing typed (#243): the person's own
    // recently visited pages and records.
    if (path[0] === "search" && path[1] === "recent" && path.length === 2) {
      const wid = url.searchParams.get("workspace") || "";
      await requireMember(user, wid);
      return Response.json(
        await recentlyVisited(user, wid, {
          kind: z
            .enum(["all", "document", "database", "whiteboard", "row", "comment", "file"])
            .catch("all")
            .parse(url.searchParams.get("kind") || "all"),
          spaceId: url.searchParams.get("space") ? z.uuid().parse(url.searchParams.get("space")) : undefined,
          limit: z.coerce.number().int().min(1).max(50).catch(20).parse(url.searchParams.get("limit") || 20),
        }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (path[0] === "search") {
      const wid = url.searchParams.get("workspace") || "";
      await requireMember(user, wid);
      const query = url.searchParams.get("q") || "";
      const options = {
        kind: z
          .enum(["all", "document", "database", "whiteboard", "row", "comment", "file"])
          .catch("all")
          .parse(url.searchParams.get("kind") || "all"),
        spaceId: url.searchParams.get("space")
          ? z.uuid().parse(url.searchParams.get("space"))
          : undefined,
        // "Ohne Journaltage"
        excludeDays: url.searchParams.get("days") === "0",
        // For created:today and the like (#86).
        timeZone: url.searchParams.get("tz") || undefined,
        // Best match (default), last change or creation (#243).
        sort: z.enum(["relevance", "edited", "created"]).catch("relevance").parse(url.searchParams.get("sort") || "relevance"),
        // Archived pages too (#806); left out by default.
        archived: url.searchParams.get("archived") === "1",
        // The quick search's filters: creator, page, last edit, title only.
        createdBy: z.string().min(1).max(64).optional().catch(undefined).parse(url.searchParams.get("by") || undefined),
        inPage: z.uuid().optional().catch(undefined).parse(url.searchParams.get("inpage") || undefined),
        edited: z.string().regex(/^[a-z0-9-]{1,20}$/).optional().catch(undefined).parse(url.searchParams.get("edited") || undefined),
        titleOnly: url.searchParams.get("title") === "1",
        refresh: false,
      };
      // The index brought up to date here (it writes), the search itself
      // in a worker thread when one is free (#383 wave 3, modules/platform/worker-pool.ts).
      await refreshSearchIndex();
      return Response.json(
        await offThread("search.workspace", [user, wid, query, options], () => searchWorkspace(user, wid, query, options), { ifFree: true }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // Link previews and players for pasted URLs (server-side, SSRF-safe).
    if (path[0] === "embed") {
      // Link cards make the server load foreign pages; anonymous demo
      // guests must not use it as a fetch service (players work without).
      if (user.demo)
        throw new HttpError(
          403,
          "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.",
        );
      const raw = z
        .string()
        .min(8)
        .max(2000)
        .parse(url.searchParams.get("url"));
      return Response.json(await resolveEmbed(raw), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    // The workspace's bibliography for citations.
    if (path.length === 1 && path[0] === "citations")
      return Response.json(
        { items: await bibliography(user, z.uuid().parse(url.searchParams.get("workspace"))) },
        { headers: { "Cache-Control": "no-store" } },
      );
    // Who wrote what: the people behind the editor sessions of a document.
    if (path.length === 1 && path[0] === "document-authors") {
      const row = url.searchParams.get("row");
      return Response.json(
        await documentAuthors(user, z.uuid().parse(url.searchParams.get("page")), row ? z.uuid().parse(row) : null),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // Dashboards: one number from a database, and the databases to choose from.
    if (path[0] === "dashboard-metric") {
      const query = metricSchema.parse(Object.fromEntries(url.searchParams));
      return Response.json(await computeMetric(user, query), { headers: { "Cache-Control": "no-store" } });
    }
    // My running timer (#963): the ▶️/⏹️ buttons of database views.
    if (path[0] === "time-entries" && path[1] === "running")
      return Response.json({ running: await runningTimer(user) }, { headers: { "Cache-Control": "no-store" } });
    if (path[0] === "time-entries") {
      // Time worked on a record (time tracking property).
      const page = await requirePage(user, z.uuid().parse(url.searchParams.get("page")));
      return Response.json(
        await recordTime(user, page, z.uuid().parse(url.searchParams.get("row")), z.string().max(500).parse(url.searchParams.get("field"))),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (path[0] === "transfer-targets")
      return Response.json(await transferTargets(user, z.uuid().parse(url.searchParams.get("page"))), { headers: { "Cache-Control": "no-store" } });
    if (path[0] === "records") {
      // Records across all databases (My tasks → records).
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      let filter: unknown;
      try {
        filter = JSON.parse(url.searchParams.get("filter") || "{}");
      } catch {
        throw new HttpError(400, "Ungültiger Filter.");
      }
      return Response.json(
        // With the properties My tasks shows per database (#820).
        { ...(await crossRecords(user, wid, filter, undefined, { properties: true })), views: await recordViews(user, wid) },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // The workspace's library (#329): the shelves (library spaces) with
    // their books and "continue reading"; its search grouped by level.
    if (path.length === 1 && path[0] === "library")
      return Response.json(await libraryOverview(user, z.uuid().parse(url.searchParams.get("workspace"))), { headers: { "Cache-Control": "no-store" } });
    if (path.length === 2 && path[0] === "library" && path[1] === "search")
      return Response.json(
        await searchLibrary(user, z.uuid().parse(url.searchParams.get("workspace")), url.searchParams.get("q") || "", {
          timeZone: url.searchParams.get("tz") || undefined,
        }),
        { headers: { "Cache-Control": "no-store" } },
      );
    // A space as a library (#329): books, chapters and pages one may see.
    if (path.length === 3 && path[0] === "spaces" && path[2] === "library")
      return Response.json(await spaceLibrary(user, z.uuid().parse(path[1])), { headers: { "Cache-Control": "no-store" } });
    // Git export of a space: only its owner sees the settings (no token).
    if (path.length === 3 && path[0] === "spaces" && path[2] === "git-export")
      return Response.json(await spaceGitStatus(user, z.uuid().parse(path[1])), { headers: { "Cache-Control": "no-store" } });
    if (path[0] === "git-config")
      return Response.json(await gitConfig(user, z.uuid().parse(url.searchParams.get("page"))), { headers: { "Cache-Control": "no-store" } });
    if (path[0] === "git-links")
      return Response.json(await gitLinks(user, z.uuid().parse(url.searchParams.get("page")), z.uuid().parse(url.searchParams.get("row"))), {
        headers: { "Cache-Control": "no-store" },
      });
    if (path[0] === "sprint-charts") {
      return Response.json(
        await sprintCharts(user, z.uuid().parse(url.searchParams.get("page")), z.string().max(60).parse(url.searchParams.get("sprint"))),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (path[0] === "time-report") {
      const weeks = Math.min(26, Math.max(1, Number(url.searchParams.get("weeks")) || 8));
      return Response.json(await timeReport(user, z.uuid().parse(url.searchParams.get("page")), weeks), { headers: { "Cache-Control": "no-store" } });
    }
    if (path[0] === "ticket-refs" || path[0] === "ticket-ref") {
      // Ticket numbers (WEB-123) in the workspace of a page.
      const page = await requirePage(user, z.uuid().parse(url.searchParams.get("page")));
      if (path[0] === "ticket-refs")
        return Response.json(await readablePrefixes(user, page.workspace_id), { headers: { "Cache-Control": "no-store" } });
      const found = await resolveTicket(user, page.workspace_id, z.string().max(30).parse(url.searchParams.get("key")));
      if (!found) throw new HttpError(404, "Eintrag nicht gefunden.");
      return Response.json(found, { headers: { "Cache-Control": "no-store" } });
    }
    if (path[0] === "ticket-thread") {
      // The customer conversation of a record (service desk).
      const pageId = z.uuid().parse(url.searchParams.get("page")),
        rowId = z.uuid().parse(url.searchParams.get("row"));
      return Response.json(await teamThread(user, pageId, rowId), { headers: { "Cache-Control": "no-store" } });
    }
    if (path[0] === "dashboard-sources") {
      // The workspace of the page the dashboard is on.
      const wid = (await requirePage(user, z.uuid().parse(url.searchParams.get("page")))).workspace_id;
      await requireMember(user, wid);
      return Response.json(await metricSources(user, wid), { headers: { "Cache-Control": "no-store" } });
    }
    // Whether this person may make something public right now (#819,
    // modules/publishing/public-sharing.ts), for the share dialogs.
    if (path.length === 1 && path[0] === "public-sharing")
      return Response.json(await publicSharingStatus(user), { headers: { "Cache-Control": "no-store" } });
    // Duplicates in the media library (#947, modules/whiteboards/file-duplicates.ts).
    if (path.length === 2 && path[0] === "media" && path[1] === "duplicates") {
      const { duplicateGroups } = await import("@/modules/whiteboards/file-duplicates");
      return Response.json(
        await duplicateGroups(user, z.uuid().parse(url.searchParams.get("workspace")), {
          kind: z
            .enum(["all", "image", "video", "audio", "pdf", "model", "other"])
            .catch("all")
            .parse(url.searchParams.get("kind") || "all"),
          query: url.searchParams.get("q") || "",
        }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (path[0] === "media") {
      const wid = url.searchParams.get("workspace") || "";
      const filter = {
        kind: z
          .enum(["all", "image", "video", "audio", "pdf", "model", "other"])
          .catch("all")
          .parse(url.searchParams.get("kind") || "all"),
        query: url.searchParams.get("q") || "",
        // Only the files of one page (the cover dialog, #396).
        pageId: url.searchParams.get("page") ? z.uuid().parse(url.searchParams.get("page")) : undefined,
      };
      if (url.searchParams.get("names") === "1")
        return Response.json(await mediaNames(user, wid, filter), { headers: { "Cache-Control": "no-store" } });
      return Response.json(
        await mediaLibrary(user, wid, {
          ...filter,
          offset: Number(url.searchParams.get("offset") || 0) || 0,
          usage: z.enum(["all", "unused"]).catch("all").parse(url.searchParams.get("usage") || "all"),
          // The media library itself: also the files uploaded into chat
          // conversations (#951, modules/chat/chat-files.ts).
          chat: url.searchParams.get("chat") === "1",
        }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (path[0] === "push") {
      const sessionToken = hash((await cookies()).get(cookieName)?.value || "");
      return Response.json({
        publicKey: pushKeys().publicKey,
        subscribed: !!(await one(
          "SELECT id FROM push_subscriptions WHERE session_token=? AND user_id=?",
          sessionToken,
          user.id,
        )),
      });
    }
    // The marketplace (modules/marketplace/marketplace-package.ts): what a package of this
    // template, workflow, whiteboard template, look or link rules would
    // carry – for the publish dialog; permission-checked like building it.
    if (path.length === 2 && path[0] === "marketplace" && path[1] === "draft") {
      await requireMarketplace();
      return Response.json(
        await packageDraft(user, {
          kind: z.enum(MARKETPLACE_KINDS).parse(url.searchParams.get("kind")),
          workspaceId: z.uuid().parse(url.searchParams.get("workspace")),
          id: url.searchParams.get("id") || null,
        }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (path[0] === "templates" && path[1] && path[2] === "export") {
      const exported = await exportTemplate(
        user,
        z.uuid().parse(url.searchParams.get("workspace")),
        z.uuid().parse(path[1]),
      );
      return new Response(new Uint8Array(exported.zip), {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(
            exported.name.replace(/[\\/:*?"<>|]/g, "_"),
          )}.flowplan-template.zip`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (path[0] === "templates") {
      const wid = url.searchParams.get("workspace") || "";
      return Response.json(await listPageTemplates(user, wid));
    }
    // The workspace's live signal (modules/workspaces/workspace-live.ts): what changed –
    // the tree, the person's notifications, pages they may read – so the
    // tab asks for just that instead of every 10 s. One stream per browser
    // and workspace (modules/ui/ui/workspace-live.ts shares it between tabs).
    if (path.length === 1 && path[0] === "live") {
      const wid = z.uuid().parse(url.searchParams.get("workspace"));
      const check = async () => await requireMember(user, wid);
      await check();
      const allowed = streamGuard(hash((await cookies()).get(cookieName)?.value || ""), check);
      const encoder = new TextEncoder();
      let stop = () => {};
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (chunk: string) => controller.enqueue(encoder.encode(chunk));
          const unwatch = watchWorkspace(user, wid, send);
          // The instance stops: the browser reconnects to another one.
          const forget = onShutdown(() => stop());
          // Session and membership checked again with every keepalive:
          // whoever loses them stops receiving signals within 30 seconds.
          const ping = setInterval(async () => {
            try {
              if (!(await allowed())) {
                send(`data: ${JSON.stringify({ type: "revoked" })}\n\n`);
                return stop();
              }
              send(": ping\n\n");
            } catch {
              stop();
            }
          }, 30_000);
          stop = () => {
            clearInterval(ping);
            unwatch();
            forget();
            try {
              controller.close();
            } catch {}
          };
          req.signal.addEventListener("abort", () => stop());
        },
        cancel() {
          stop();
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }
    // Live stream of an open document or record content: changes and cursor
    // moves of the others arrive as they happen (modules/document-model/document-live.ts).
    if (path.length === 2 && path[0] === "documents" && path[1] === "live") {
      const pageId = z.uuid().parse(url.searchParams.get("page"));
      const rowId = url.searchParams.get("row")
        ? z.uuid().parse(url.searchParams.get("row"))
        : null;
      const generation = z.string().min(1).max(100).parse(url.searchParams.get("generation"));
      const clientId = z.uuid().parse(url.searchParams.get("client"));
      // The editor's state vector: "ready" carries what it lacks (modules/document-model/document-catch-up.ts).
      const vector = vectorParam(url.searchParams.get("vector"));
      const check = async () => {
        if (rowId) await requireRow(user, pageId, rowId);
        else {
          const page = await requirePage(user, pageId);
          if (page.kind !== "document") throw new HttpError(400, "Kein Dokument.");
          await requireUnlocked(user, page);
        }
      };
      await check();
      // Behind a protection: ends with the session's unlock (modules/page-locks/unlock-streams.ts).
      const shield = await streamProtection(user, pageId);
      const session = hash((await cookies()).get(cookieName)?.value || "");
      const allowed = streamGuard(session, check);
      const encoder = new TextEncoder();
      let stop = () => {};
      // The tab closed the channel: its cursor goes with it, also when its
      // own departure request is lost (modules/documents/editor-presence.ts, editorLeft).
      let gone = false;
      const left = () => {
        if (gone) return;
        gone = true;
        editorLeft(session, clientId)
          .then((gone) => gone && publishCursor(gone.key, { id: gone.id, cursor: null }, clientId, true))
          .catch(() => console.warn("Editor presence cleanup failed"));
      };
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const raw = (chunk: string) => controller.enqueue(encoder.encode(chunk));
          const guard =
            shield &&
            guardUnlockedStream({
              ...shield,
              send: raw,
              revoke: () => {
                try {
                  raw(`data: ${JSON.stringify({ type: "revoked" })}\n\n`);
                } catch {}
                stop();
              },
            });
          const send = guard ? guard.send : raw;
          const unwatch = watchDocument(
            documentKey(pageId, rowId, generation),
            clientId,
            send,
            vector ? () => documentCatchUp(pageId, rowId, generation, vector) : undefined,
          );
          // The instance stops: the browser reconnects to another one.
          const forget = onShutdown(() => stop());
          // Every keepalive checks session and read access again, and so does
          // every change of permissions, memberships or accounts: whoever
          // loses access stops receiving changes at once.
          const look = async () => {
            try {
              if (!(await allowed())) {
                send(`data: ${JSON.stringify({ type: "revoked" })}\n\n`);
                return stop();
              }
              send(": ping\n\n");
            } catch {
              stop();
            }
          };
          const recheck = () => {
            look().catch(() => stop());
          };
          const ping = setInterval(recheck, 15_000);
          const unfollow = watchChanges(({ trees }) => {
            if (trees.has("*")) recheck();
          });
          stop = () => {
            clearInterval(ping);
            unfollow();
            guard?.forget();
            unwatch();
            forget();
            try {
              controller.close();
            } catch {}
          };
          req.signal.addEventListener("abort", () => {
            stop();
            left();
          });
        },
        cancel() {
          stop();
          left();
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }
    if (path.length === 3 && path[0] === "whiteboards" && path[2] === "cursors") {
      const page = await requirePage(user, z.uuid().parse(path[1]));
      // Notebooks share the channel: presenting and following (modules/notebooks/ui).
      if (page.kind !== "whiteboard" && page.kind !== "notebook") throw new HttpError(400, "Kein Whiteboard.");
      await requireUnlocked(user, page);
      const boardAllowed = streamGuard(
        hash((await cookies()).get(cookieName)?.value || ""),
        async () => await requireUnlocked(user, await requirePage(user, page.id)),
      );
      if (!(req.headers.get("accept") || "").includes("text/event-stream"))
        return Response.json(boardCursors(page.id, user.id), {
          headers: { "Cache-Control": "no-store" },
        });
      // Live stream of the other cursors on this board; behind a protection
      // it ends with the session's unlock (modules/page-locks/unlock-streams.ts).
      const shield = await streamProtection(user, page.id);
      const encoder = new TextEncoder();
      let stop = () => {};
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const raw = (chunk: string) => controller.enqueue(encoder.encode(chunk));
          const guard = shield && guardUnlockedStream({ ...shield, send: raw, revoke: () => stop() });
          const send = guard ? guard.send : raw;
          const unwatch = watchBoard(page.id, user.id, send);
          // The instance stops: the browser reconnects to another one.
          const forget = onShutdown(() => stop());
          const ping = setInterval(async () => {
            try {
              if (!(await boardAllowed())) return stop();
              send(": ping\n\n");
            } catch {
              stop();
            }
          }, 15_000);
          stop = () => {
            clearInterval(ping);
            guard?.forget();
            unwatch();
            forget();
            try {
              controller.close();
            } catch {}
          };
          req.signal.addEventListener("abort", () => stop());
        },
        cancel() {
          stop();
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }
    // Who is here right now (Administration → Users, refreshed while open).
    if (path.length === 2 && path[0] === "admin" && path[1] === "activity")
      return Response.json({ now: Date.now(), users: await userActivity(user) }, { headers: { "Cache-Control": "no-store" } });
    if (path.length === 2 && path[0] === "admin" && path[1] === "storage") {
      requireAdmin(user);
      return Response.json(await storageOverview(), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (path.length === 2 && path[0] === "admin" && path[1] === "export-pages") {
      requireAdmin(user);
      return Response.json({ pages: await exportablePages(user) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (path[0] === "admin") {
      requireAdmin(user);
      const asked = url.searchParams.get("view");
      const views = asked ? asked.split(",") : null;
      const parts = views ? ADMIN_VIEWS.filter((v) => views.includes(v)) : ADMIN_VIEWS;
      if (!parts.length) throw new HttpError(400, "Ungültige Angaben.");
      return Response.json(await adminAnswer(user, parts), { headers: { "Cache-Control": "no-store" } });
    }
    // End-to-end encrypted spaces (modules/auth/e2ee-server.ts): my wrapped key
    // pair, a space's sealed keys, a document's encrypted log and the
    // encrypted archive of a space. Ciphertext only.
    if (path[0] === "e2ee") {
      if (path.length === 2 && path[1] === "identity") return Response.json({ identity: await identityOf(user.id) });
      if (path.length === 3 && path[1] === "spaces") return Response.json(await spaceKeys(user, z.uuid().parse(path[2])));
      if (path.length === 4 && path[1] === "spaces" && path[3] === "archive")
        return Response.json(await encryptedArchive(user, z.uuid().parse(path[2])), {
          headers: { "Content-Disposition": 'attachment; filename="flowplan-encrypted-archive.json"', "Cache-Control": "private, no-store" },
        });
      // A folder's files and their small pictures (#1662).
      if (path.length === 4 && path[1] === "pages" && (path[3] === "folder" || path[3] === "thumbs")) {
        const { encryptedThumbs, listEncryptedFolder } = await import("@/modules/encrypted-folders/e2ee-folders");
        const pageId = z.uuid().parse(path[2]);
        return Response.json(path[3] === "folder" ? await listEncryptedFolder(user, pageId) : await encryptedThumbs(user, pageId, url.searchParams.get("ids") || ""), { headers: { "Cache-Control": "private, no-store" } });
      }
      if (path.length === 4 && path[1] === "pages" && path[3] === "log") {
        const after = z.coerce.number().int().min(0).parse(url.searchParams.get("after") || "0");
        return Response.json(await documentLog(user, z.uuid().parse(path[2]), after));
      }
      throw new HttpError(404, "Nicht gefunden.");
    }
    // Emergency access (#281): the overview of the settings and, for a
    // contact whose access is granted, the holder's content to read and
    // export. In the browser only, never with an API token.
    if (path[0] === "emergency") {
      if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
      const headers = { "Cache-Control": "private, no-store" };
      if (path.length === 1) return Response.json(await emergencyOverview(user), { headers });
      if (path.length === 3 && path[2] === "content") return Response.json(await emergencyContent(user, path[1]), { headers });
      if (path.length === 3 && path[2] === "keys") return Response.json(await emergencyKeys(user, path[1]), { headers });
      if (path.length === 4 && path[2] === "pages") return Response.json(await emergencyPage(user, path[1], path[3]), { headers });
      if (path.length === 5 && path[2] === "pages" && path[4] === "log") {
        const after = z.coerce.number().int().min(0).parse(url.searchParams.get("after") || "0");
        return Response.json(await emergencyLog(user, path[1], path[3], after), { headers });
      }
      if (path.length === 3 && path[2] === "export") {
        const result = await emergencyExport(user, path[1], z.uuid().parse(url.searchParams.get("space")));
        const name = encodeURIComponent(result.name).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
        return new Response(new Uint8Array(result.bytes), {
          headers: {
            ...headers,
            "Content-Type": result.mime,
            "Content-Disposition": `attachment; filename="flowplan.zip"; filename*=UTF-8''${name}`,
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      throw new HttpError(404, "Nicht gefunden.");
    }
    // The inactivity message (#282): the overview for the settings, in the
    // browser only.
    if (path.length === 1 && path[0] === "deadman") {
      if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
      return Response.json(await deadmanOverview(user), { headers: { "Cache-Control": "private, no-store" } });
    }
    if (path.length === 2 && path[0] === "avatars") {
      const picture = await avatarFor(user, z.uuid().parse(path[1]));
      if (!picture) throw new HttpError(404, "Kein Profilbild.");
      return new Response(Buffer.from(picture.data), {
        headers: {
          "Content-Type": picture.mime,
          // The URL carries the version, so it can be cached for long.
          "Cache-Control": "private, max-age=604800, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    // Image placeholders (size and ThumbHash) of files and profile pictures
    // this person may see: ?ids=<file id>,avatar:<user id>,…
    if (path.length === 2 && path[0] === "files" && path[1] === "placeholders") {
      const ids = (url.searchParams.get("ids") || "").split(",").filter(Boolean);
      if (ids.length > MAX_PLACEHOLDER_IDS) throw new HttpError(400, "Ungültige Eingabe.");
      return Response.json({ placeholders: await placeholdersFor(user, ids) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    // A workspace's uploaded symbol as an image (the desktop app's instance
    // rail, modules/workspaces/desktop-identity.ts): for its members and guests. The address
    // carries the version (?v=), so it is kept for long.
    if (path.length === 2 && path[0] === "workspace-icon") {
      const file = await workspaceIconOf(user, path[1]);
      return new Response(new Uint8Array(file.data), {
        headers: {
          "Content-Type": file.mime,
          "Content-Length": String(file.data.length),
          "Cache-Control": "private, max-age=604800, immutable",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Cross-Origin-Resource-Policy": "same-origin",
        },
      });
    }
    // A face uploaded for a workspace's look (#196): for its members and guests.
    if (path.length === 2 && path[0] === "workspace-fonts") return fontResponse(await workspaceFontFile(path[1], { user }));
    // Pictures of own stickers and paper templates of notebooks.
    if (path.length === 2 && path[0] === "notebook-library") {
      const asset = await libraryFile(user, path[1]);
      return new Response(new Uint8Array(asset.data), {
        headers: {
          "Content-Type": /^image\/(png|jpeg|gif|webp)$/.test(asset.mime) ? asset.mime : "application/octet-stream",
          "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(asset.name)}`,
          "Cache-Control": "private, max-age=3600",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Cross-Origin-Resource-Policy": "same-origin",
        },
      });
    }
    if (path[0] === "files" && path[1]) {
      // ?fileVersion=<id>: an earlier version (#1659), for those who may change the file.
      const file = await requestedFile(req, user, path[1]);
      const response = await fileResponse(req, file);
      // Files of protected pages (#950) stay out of the offline copy.
      return file.page_id && (await noOfflineCopy(file.page_id)) ? withNoCopy(response) : response;
    }
    if (path[0] === "export") {
      const wid = url.searchParams.get("workspace") || "";
      await requireMember(user, wid);
      // Readable pages outside the trash, no journal behind a PIN, and only
      // the records this person may see.
      const locked = await lockedPageIds(user, wid);
      const pages = await filterAsync(await all<Page>(
        "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL",
        wid,
      ), async (p) => !locked.has(p.id) && await pageRole(user, p));
      return Response.json(
        {
          format: "flowplan-1",
          exportedAt: new Date().toISOString(),
          // Name, icon, look and link rules (modules/import-export/archive.ts).
          workspace: await jsonExportWorkspace(wid),
          // Scheduled meetings this person organises, is invited to or
          // moderates (#953), as the meeting screen shows them.
          meetings: await (await import("@/modules/calls/meetings")).exportMeetings(user, wid),
          // Their booking page with its types and bookings (#1655).
          appointments: await (await import("@/modules/appointments/manage")).exportAppointments(user, wid),
          pages: await mapAsync(pages, async (p) => ({
            ...p,
            data:
              p.kind === "database"
                ? { database: await readableDatabase(user, p, await database(p.id)), rows: await visibleRows(user, p, await rows(p.id)) }
                : (await one("SELECT html FROM documents WHERE page_id=?", p.id)),
          })),
        },
        {
          headers: {
            "Content-Disposition":
              'attachment; filename="flowplan-export.json"',
          },
        },
      );
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
}
// Idempotency-Key (modules/platform/idempotency.ts): /api/command reserves the key in
// the action's transaction; every other change around its handler. Reads
// with a body, cursors and presence go without one.
const readsWithBody = new Set(["home/data", "home/calendars", "presence", "clip", "transcribe", "capture/preview", "activity"]);
export const POST = withRequestLocale(
  withIdempotency(handlePOST, {
    skip: (req) => {
      const path = new URL(req.url).pathname.replace(/^\/api\//, "");
      return readsWithBody.has(path) || /^whiteboards\/[^/]+\/cursor$/.test(path) || /^pages\/[^/]+\/matching$/.test(path);
    },
    atomic: (req) => new URL(req.url).pathname === "/api/command",
    check: checkOrigin,
  }),
);
async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  try {
    await checkOrigin(req);
    const { path } = await params;
    // ZIP imports may be as large as content archives. File uploads must
    // state their size, so the limit holds before anything is read. A raw
    // upload to /api/import/source is checked against the person's import
    // limit below (modules/import-export/importers/upload.ts).
    const rawImport =
      path.length === 2 && path[0] === "import" && path[1] === "source" && !req.headers.get("content-type")?.startsWith("multipart/form-data");
    // File uploads (/api/upload) are streamed to disk and checked against
    // the person's upload limit there (up to 10 GB) – before, the general
    // 12 MB below cut every larger upload off, whatever the limit said. So
    // is the Markdown/Notion ZIP (/api/import/zip), against the import limit.
    const zipImport = path.length === 2 && path[0] === "import" && path[1] === "zip";
    // The Slack export (#951, modules/chat/chat-slack-import.ts) as the raw body,
    // checked against FLOWPLAN_SLACK_IMPORT_MAX_MB below.
    const slackUpload = path.length === 2 && path[0] === "import" && path[1] === "slack" && !req.headers.get("content-type")?.startsWith("application/json");
    const maxBody = rawImport || zipImport || slackUpload || (path.length === 1 && path[0] === "upload")
      ? Number.MAX_SAFE_INTEGER
      : path[0] === "import" || path[1] === "import" || path[2] === "import-markdown" || path[2] === "import-sheet" || (path[0] === "marketplace" && path[1] === "check")
        ? ARCHIVE_LIMIT + 1_000_000
        : path[0] === "capture" && path[1] === "save"
          ? 100 * 1024 * 1024 + 1_000_000
          : 12_000_000;
    if (req.headers.get("content-type")?.startsWith("multipart/form-data"))
      requireBodySize(req, maxBody, "Anfrage zu groß.");
    // Other bodies are counted while they are read – also a chunked one
    // without Content-Length (modules/platform/request-body.ts).
    else if (maxBody < Number.MAX_SAFE_INTEGER) req = limitedRequest(req, maxBody);
    // The denial from the e-mail's confirmation page (#281): no sign-in,
    // the signed link decides. The form holds only the token.
    if (path.length === 2 && path[0] === "emergency" && path[1] === "deny") {
      const form = await readFormData(limitedRequest(req, 16_384));
      return await emergencyDenied(String(form.get("token") || ""));
    }
    if (path.length === 2 && path[0] === "deadman" && path[1] === "here") {
      const form = await readFormData(limitedRequest(req, 16_384));
      return await deadmanHere(String(form.get("token") || ""));
    }
    const user = await requireUser();
    // Kept on a device by another account (modules/shared/account-header.ts, #1561).
    if (otherAccount(req.headers, user.id))
      return Response.json({ error: "Du bist inzwischen mit einem anderen Konto angemeldet.", code: ACCOUNT_CHANGED }, { status: 409, headers: { "Cache-Control": "no-store" } });
    // Protected pages (#950): nothing below /api/pages/{id}/… while locked.
    if (path[0] === "pages" && path.length >= 3) await requireOpenProtected(user, path[1]);
    // Every POST here changes something; read tokens only read (the
    // Markdown export has a route of its own).
    // One's own profile picture (#559, modules/auth/avatars.ts): the image as the
    // raw body; local accounts in the browser only.
    if (path.length === 1 && path[0] === "avatars")
      return Response.json(await uploadAvatar(user, req), { headers: { "Cache-Control": "no-store" } });
    // The start page: data of its widgets (reads, but with the layout in
    // the body) and what its widgets do (modules/home/home-widgets.ts).
    if (path.length === 2 && path[0] === "home" && path[1] === "data")
      return Response.json(await homeData(user, await req.json()), { headers: { "Cache-Control": "no-store" } });
    // "Alle Kalender" (#1738, modules/home/all-calendars.ts): reads as well.
    if (path.length === 2 && path[0] === "home" && path[1] === "calendars")
      return Response.json(await allCalendars(user, await readJsonLimited(req, 50_000, "Anfrage zu groß.")), { headers: { "Cache-Control": "no-store" } });
    // The filter of the relation picker (#1694, modules/databases/relation-matching.ts):
    // reads, with the conditions in the body.
    if (path.length === 3 && path[0] === "pages" && path[2] === "matching")
      return Response.json(await matchingRecords(user, z.uuid().parse(path[1]), await readJsonLimited(req, 1_000_000, "Anfrage zu groß.")), { headers: { "Cache-Control": "no-store" } });
    // The open app reports that it is open and how long it has been idle.
    if (path.length === 1 && path[0] === "activity") {
      const [body] = await Promise.allSettled([req.json()]);
      return Response.json(await recordActivity(user, body.status === "fulfilled" ? body.value : null), { headers: { "Cache-Control": "no-store" } });
    }
    // The import check of a marketplace package (modules/marketplace/marketplace-check.ts):
    // reads it like the import and imports it in a transaction that is rolled
    // back. Tokens need the permission "Marketplace-Prüfung" – read tokens
    // too, since nothing is kept. Never a real import.
    if (path.length === 2 && path[0] === "marketplace" && path[1] === "check") {
      await requireMarketplace();
      requireMarketplaceCheck(user);
      const data = await readFormData(req);
      const file = data.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
      if (file.size > MAX_PACKAGE_BYTES) throw new HttpError(413, "Die Vorlage darf höchstens 25 MB groß sein.");
      return Response.json(
        await checkPackage(user, Buffer.from(await file.arrayBuffer()), { workspaceId: data.get("workspaceId") || null, dryRun: data.get("dryRun") !== "0" }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    // The buttons on the desktop app's system notifications (flowplan-desktop
    // 1.5.0): "done", "tomorrow", "reply" and "read" on one of the person's
    // notifications, with the session of its profile – what the phone's
    // buttons do with the device token (POST /api/mobile/notifications,
    // modules/notifications/notification-actions.ts), without approvals.
    if (path.length === 2 && path[0] === "notifications" && path[1] === "action") {
      const [body] = await Promise.allSettled([req.json()]);
      return Response.json(await notificationAction(user, body.status === "fulfilled" ? body.value : null), { headers: { "Cache-Control": "no-store" } });
    }
    // Workflows (#168, modules/workflows/rest.ts): the commands as REST routes.
    if (path[0] === "workflows" || path[0] === "workflow-runs" || path[0] === "workflow-approvals") {
      const answer = await workflowPost(user, path, await req.json().catch(() => ({})));
      if (answer !== undefined) return Response.json(answer, { headers: { "Cache-Control": "no-store" } });
    }
    if (path.length === 2 && path[0] === "home" && path[1] === "action")
      return Response.json(await homeAction(user, await req.json()), { headers: { "Cache-Control": "no-store" } });
    // Block extensions: the manifest is fetched and checked (modules/marketplace/plugins.ts).
    if (path.length === 1 && path[0] === "plugins")
      return Response.json(await registerPlugin(user, await req.json()));
    // Flowlets (#1318, modules/flowlets/flowlets.ts): a bundle as a ZIP (a new Flowlet, or
    // a version of `flowletId`), and a frame's record requests – read,
    // change, create (never delete) with the reader's own rights.
    if (path.length === 1 && path[0] === "flowlets") {
      const data = await readFormData(limitedRequest(req, 6 * 1024 * 1024, "Das Flowlet-Paket darf höchstens 5 MB groß sein."));
      const file = data.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
      if (file.size > 5 * 1024 * 1024) throw new HttpError(413, "Das Flowlet-Paket darf höchstens 5 MB groß sein.");
      return Response.json(
        await uploadFlowlet(user, { workspaceId: data.get("workspaceId"), flowletId: data.get("flowletId") || undefined, zip: Buffer.from(await file.arrayBuffer()) }),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // The in-app editor (modules/flowlets/flowlet-drafts.ts): a new Flowlet, saving the
    // caller's draft, its signed preview, the records it reads there,
    // publishing and discarding it.
    if (path.length >= 2 && path[0] === "flowlets" && path[1] === "drafts") {
      const noStore = { headers: { "Cache-Control": "no-store" } };
      // The files as text or base64: 10 MB unpacked at most.
      const input = await readJsonLimited(req, 16 * 1024 * 1024, "Das entpackte Flowlet-Paket ist größer als 10 MB.");
      if (path.length === 2) return Response.json(await saveDraft(user, input), noStore);
      if (path.length === 3 && path[2] === "new") return Response.json(await createDraftFlowlet(user, input), noStore);
      if (path.length === 3 && path[2] === "preview") return Response.json(await previewDraft(user, input), noStore);
      if (path.length === 3 && path[2] === "records") return Response.json(await draftRecords(user, input), noStore);
      if (path.length === 3 && path[2] === "publish") return Response.json(await publishDraft(user, input), noStore);
      if (path.length === 3 && path[2] === "delete") return Response.json(await deleteDraft(user, input), noStore);
    }
    // The still picture an editor took of a Flowlet's block (modules/flowlets/flowlet-snapshots.ts).
    if (path.length === 2 && path[0] === "flowlets" && path[1] === "snapshot")
      return Response.json(await saveFlowletSnapshot(user, await readJsonLimited(req, MAX_SNAPSHOT_BYTES * 2, "Das Standbild des Flowlets ist ungültig oder größer als 100 KB.")), { headers: { "Cache-Control": "no-store" } });
    if (path.length === 2 && path[0] === "flowlets" && path[1] === "records")
      return Response.json(await flowletRecords(user, await req.json()), { headers: { "Cache-Control": "no-store" } });
    // A frame's live messages to the others who have the block open: passed
    // on, never stored (modules/flowlets/flowlet-live.ts).
    if (path.length === 2 && path[0] === "flowlets" && path[1] === "live")
      return Response.json(await flowletLive(user, await limitedRequest(req, 8 * 1024).json()), { headers: { "Cache-Control": "no-store" } });
    if (path.length === 2 && path[0] === "flowlets" && path[1] === "events")
      return Response.json(await emitFlowletEvent(user, await req.json()), { headers: { "Cache-Control": "no-store" } });
    // Custom domains: checks the DNS TXT record (the only proof accepted).
    if (path.length === 2 && path[0] === "domains" && path[1] === "verify")
      return Response.json(await verifyDomain(user, await req.json()));
    // Owners register webhooks, also with a write API token (n8n trigger).
    if (path.length === 1 && path[0] === "webhooks")
      return Response.json(await createWebhook(user, await req.json()));
    // Changing a webhook (format, templates, …) and its test message.
    if (path.length === 2 && path[0] === "webhooks" && path[1] === "update")
      return Response.json(await updateWebhook(user, await req.json()));
    if (path.length === 2 && path[0] === "webhooks" && path[1] === "test")
      return Response.json(await testWebhook(user, await req.json()));
    if (path.length === 2 && path[0] === "admin" && path[1] === "mail-test") {
      requireAdmin(user);
      const to = z.email().parse((await req.json()).to);
      await sendTestMail(to);
      return Response.json({ ok: true });
    }
    // The pages of the scheduled Markdown export (modules/admin/scheduled-markdown-export.ts).
    if (path.length === 2 && path[0] === "admin" && path[1] === "markdown-export") {
      requireAdmin(user);
      return Response.json(await setMarkdownExport(user, (await req.json().catch(() => ({}))).pageIds));
    }
    // Uploads the objects in the bucket that are not yet encrypted again.
    if (path.length === 2 && path[0] === "admin" && path[1] === "encrypt-existing") {
      requireAdmin(user);
      return Response.json(await encryptExisting(user));
    }
    // "Run now" in the Git export settings of a space.
    if (path.length === 4 && path[0] === "spaces" && path[2] === "git-export" && path[3] === "run")
      return Response.json(await trackJob(user, "git", "Git", () => runSpaceGitExport(user, z.uuid().parse(path[1]))));
    if (path.length === 2 && path[0] === "admin" && path[1] === "backup-run") {
      requireAdmin(user);
      const backup = await runScheduledBackup();
      return Response.json({ ...backup, exports: await runMarkdownExports(Date.now(), { attempts: 1 }) });
    }
    // Saving or deleting an own whiteboard template.
    // Whiteboards switched off for the instance (#386): their templates,
    // racks and imports are not changed.
    if (path.length === 3 && path[0] === "whiteboards" && ["templates", "rack-templates", "netbox"].includes(path[2])) await requireModule("whiteboards");
    if (path.length === 3 && path[0] === "whiteboards" && path[2] === "templates") {
      if (user.apiScope) throw new HttpError(403, "Hier nicht verfügbar.");
      const body = z.object({ action: z.enum(["save", "delete"]) }).passthrough().parse(await req.json());
      return Response.json(
        body.action === "save" ? (await saveBoardTemplate(user, path[1], body)) : (await deleteBoardTemplate(user, path[1], body.templateId)),
      );
    }
    // Own devices of the rack library: save or delete (#90).
    if (path.length === 3 && path[0] === "whiteboards" && path[2] === "rack-templates") {
      if (user.apiScope) throw new HttpError(403, "Hier nicht verfügbar.");
      const body = z.object({ action: z.enum(["save", "delete"]) }).passthrough().parse(await req.json());
      return Response.json(
        body.action === "save" ? (await saveRackTemplate(user, path[1], body)) : (await deleteRackTemplate(user, path[1], body.templateId)),
      );
    }
    // Racks from NetBox: address and token are used for this request only.
    if (path.length === 3 && path[0] === "whiteboards" && path[2] === "netbox") {
      if (user.apiScope) throw new HttpError(403, "Hier nicht verfügbar.");
      return Response.json(await netboxImport(user, path[1], await req.json()), { headers: { "Cache-Control": "no-store" } });
    }
    if (path.length === 3 && path[0] === "whiteboards" && path[2] === "cursor") {
      const cursor = await readJsonLimited(req, 512, "Cursoranfrage zu groß.");
      const page = await requirePage(user, z.uuid().parse(path[1]));
      if (page.kind !== "whiteboard" && page.kind !== "notebook") throw new HttpError(400, "Kein Whiteboard.");
      // A notebook's presenter: the sheet shown and since when (follow mode).
      if (page.kind === "notebook") await requireUnlocked(user, page);
      const body = z
        .object({
          x: z.number().finite().min(-1e7).max(1e7),
          y: z.number().finite().min(-1e7).max(1e7),
          laser: z.boolean().optional(),
          sheet: z.string().regex(/^[\w-]{1,40}$/).optional(),
          present: z.number().int().min(0).max(1e14).optional(),
          mark: z.boolean().optional(),
          view: z
            .object({
              x: z.number().finite().min(-1e7).max(1e7),
              y: z.number().finite().min(-1e7).max(1e7),
              w: z.number().finite().min(1).max(1e6),
              h: z.number().finite().min(1).max(1e6),
            })
            .optional(),
        })
        .nullable()
        .parse(cursor);
      moveCursor(page.id, user, body);
      return new Response(null, { status: 204 });
    }
    if (path.length === 1 && path[0] === "presence") {
      if (Number(req.headers.get("content-length") || 0) > 4096)
        throw new HttpError(413, "Cursoranfrage zu groß.");
      const reader = req.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (reader)
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 4096) {
            await reader.cancel();
            throw new HttpError(413, "Cursoranfrage zu groß.");
          }
          chunks.push(value);
        }
      let data: z.JSONType;
      try {
        data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        throw new HttpError(400, "Ungültige Cursoranfrage.");
      }
      const presence = await editorPresence(
        user,
        hash((await cookies()).get(cookieName)?.value || ""),
        data,
      );
      publishEditorPresence(presence);
      return Response.json(
        { peers: presence.peers },
        {
          headers: { "Cache-Control": "no-store" },
        },
      );
    }
    // An image from the image search, stored like an upload.
    if (path.length === 2 && path[0] === "images" && path[1] === "import") {
      if (user.demo || user.apiScope) throw new HttpError(403, "Hier nicht verfügbar.");
      const body = z
        .object({ pageId: z.uuid(), url: z.string().max(2000), credit: z.string().max(500).optional(), gif: z.boolean().optional() })
        .parse(await req.json());
      const p = await requirePage(user, body.pageId, true);
      if (p.locked) throw new HttpError(409, "Seite ist schreibgeschützt");
      await requirePlaintext(p);
      const maxUpload = await maxUploadMbFor(user);
      const image = await downloadImage(body.url, Math.min(maxUpload * 1024 * 1024, body.gif ? GIF_MAX_BYTES : 15 * 1024 * 1024));
      const fid = id();
      const name = `${(body.credit || "Bild").replace(/[\\/:*?"<>|]+/g, " ").slice(0, 80)}.${image.ext}`;
      await storeUpload(user, p, { id: fid, name, mime: image.type, content: image.data });
      const placeholder = await placeholderForUpload(fid, image.type, p.id, image.data);
      return Response.json({ id: fid, url: `/api/files/${fid}`, name, mime: image.type, ...(!!placeholder && { placeholder }) });
    }
    // Voice notes: the recording goes to the local Whisper service.
    if (path.length === 1 && path[0] === "transcribe") {
      if (user.demo) throw new HttpError(403, "Hier nicht verfügbar.");
      // API tokens only with "KI und Transkription" (#199).
      await requireTokenAi(user);
      const data = await readFormData(req);
      // The recording would reach the transcription service as plaintext.
      await requirePlaintext(await requirePage(user, z.uuid().parse(data.get("pageId")), true));
      const file = data.get("file");
      if (!(file instanceof Blob) || !file.type.startsWith("audio/"))
        throw new HttpError(400, "Keine Aufnahme.");
      // Counted against the person's minutes (#817); the browser's length is
      // booked only when the service does not say how long it was.
      const seconds = Number(data.get("seconds"));
      return Response.json(
        await transcribe(file, file instanceof File ? file.name : undefined, { user, ...(Number.isFinite(seconds) && seconds > 0 && { durationHint: Math.min(seconds, 24 * 60 * 60) }) }),
      );
    }
    // Web clipper: the readable text of an article (server-side, SSRF-safe).
    if (path.length === 1 && path[0] === "clip") {
      if (user.demo)
        throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
      const body = z.object({ url: z.string().max(2000) }).parse(await req.json());
      return Response.json(await clipArticle(body.url));
    }
    // Quick capture of the desktop app (modules/capture/desktop-capture.ts): the
    // shorthand as chips, saving (JSON, or multipart with up to 10 "file"),
    // and taking a capture back.
    if (path.length === 2 && path[0] === "capture") {
      if (path[1] === "preview") {
        const text = await readTextLimited(req, 100_000);
        return Response.json(await capturePreview(user, JSON.parse(text || "{}"), req.headers.get("accept-language")), { headers: { "Cache-Control": "no-store" } });
      }
      if (path[1] === "undo") return Response.json(await captureUndo(user, await req.json()));
      if (path[1] === "save") {
        if (!(req.headers.get("content-type") || "").startsWith("multipart/form-data")) {
          const text = await readTextLimited(req, 150_000);
          const saved = await desktopCaptureSave(user, JSON.parse(text || "{}"));
          after(dispatchPush);
          return Response.json(saved);
        }
        requireBodySize(req, Math.min(100 * 1024 * 1024, (await maxUploadMbFor(user)) * 1024 * 1024 * MAX_CAPTURE_FILES) + 1_000_000, "Anfrage zu groß.");
        const form = await readFormData(req);
        const files = [];
        for (const file of form.getAll("file"))
          if (file instanceof File) files.push({ name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
        const fields = Object.fromEntries([...form.entries()].filter(([key, value]) => key !== "file" && !(value instanceof File)));
        const saved = await desktopCaptureSave(user, fields, files);
        after(dispatchPush);
        return Response.json(saved);
      }
    }
    if (path[0] === "command") {
      const text = await readTextLimited(req, 10_000_000);
      const body = JSON.parse(text);
      // The editor's cursor carried in its save (#418): checked before,
      // applied after it; its answer brings the others' cursors.
      const cursor = carriedPresence(body);
      const result = await command(user, body, false, idempotencyHook());
      const peers = cursor && (await presenceAfterSync(user, hash((await cookies()).get(cookieName)?.value || ""), cursor));
      after(dispatchPush);
      return Response.json(peers ? { ...storedObject.parse(result), peers } : result);
    }
    if (path[0] === "push") {
      const sessionToken = hash((await cookies()).get(cookieName)?.value || "");
      const text = await readTextLimited(req, 10000);
      const body = JSON.parse(text);
      const result =
        body.action === "unsubscribe"
          ? (await unsubscribePush(user, body.endpoint))
          : body.action === "test"
            ? // Waits (≤ 10 s) for the outcome per device (modules/notifications/push-test.ts).
              await sendTestPush(user, sessionToken)
            : body.action === "subscribe"
              ? (await subscribePush(user, sessionToken, body.subscription))
              : (() => {
                  throw new HttpError(400, "Unbekannte Push-Aktion.");
                })();
      after(dispatchPush);
      return Response.json(result);
    }
    // The marketplace: a package built here (publish dialog: the details and
    // up to four pictures) or one read and imported – from the marketplace's
    // hand-over or a file; `preview=1` only answers what it would create.
    // Nothing here ever contacts the marketplace.
    if (path.length === 2 && path[0] === "marketplace" && path[1] === "package") {
      await requireMarketplace();
      const data = await readFormData(req);
      const previews: Buffer[] = [];
      for (const entry of data.getAll("preview")) {
        if (!(entry instanceof File)) continue;
        if (entry.size > 1024 * 1024) throw new HttpError(413, "Ein Vorschaubild ist größer als 1 MB.");
        previews.push(Buffer.from(await entry.arrayBuffer()));
      }
      let meta: unknown;
      try {
        meta = JSON.parse(String(data.get("meta") || "{}"));
      } catch {
        throw new HttpError(400, "Ungültige Angaben.");
      }
      const built = await buildPackage(
        user,
        {
          kind: z.enum(MARKETPLACE_KINDS).parse(data.get("kind")),
          workspaceId: z.uuid().parse(data.get("workspaceId")),
          id: data.get("id") ? String(data.get("id")) : null,
        },
        meta,
        previews,
      );
      return new Response(new Uint8Array(built.bytes), {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(built.name)}`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (path.length === 2 && path[0] === "marketplace" && path[1] === "import") {
      await requireMarketplace();
      const data = await readFormData(req);
      const file = data.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
      if (file.size > MAX_PACKAGE_BYTES) throw new HttpError(413, "Die Vorlage darf höchstens 25 MB groß sein.");
      const pkg = await readPackage(Buffer.from(await file.arrayBuffer()));
      if (data.get("preview") === "1") return Response.json(await packagePreviewFor(user, pkg), { headers: { "Cache-Control": "no-store" } });
      return Response.json(
        await importPackage(user, pkg, {
          workspaceId: data.get("workspaceId"),
          spaceId: data.get("spaceId") || null,
          parentId: data.get("parentId") || null,
          private: data.get("private") === "true",
        }),
      );
    }
    if (path[0] === "templates" && path[1] === "import") {
      const data = await readFormData(req);
      const file = data.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
      if (file.size > ARCHIVE_LIMIT)
        throw new HttpError(413, "Vorlage darf maximal 100 MB groß sein.");
      return Response.json(
        await importTemplate(
          user,
          z.uuid().parse(data.get("workspaceId")),
          Buffer.from(await file.arrayBuffer()),
          data.get("private") === "true" ? "private" : "workspace",
          // The space the template belongs to (#136); without it the workspace.
          data.get("spaceId") ? z.uuid().parse(data.get("spaceId")) : null,
        ),
      );
    }
    // Cancels a running import while it still reads (#1819); `cancelled` is
    // false once it writes or has ended.
    if (path.length === 3 && path[0] === "import" && path[1] === "source" && path[2] === "job") {
      const { cancelJob } = await import("@/modules/platform/background-jobs");
      const { id: jobId } = z.object({ id: z.uuid(), action: z.literal("cancel") }).parse(await req.json());
      return Response.json({ cancelled: await cancelJob(user, jobId) });
    }
    if (path[0] === "import" && path[1] === "tracker") {
      // Jira (CSV) or Trello (JSON) into a new database.
      const data = await readFormData(req);
      const file = data.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
      if (file.size > 30 * 1024 * 1024) throw new HttpError(413, "Die Datei darf maximal 30 MB groß sein.");
      await requirePlaintextSpace({ id: z.uuid().parse(data.get("spaceId")) });
      const text = await file.text();
      const kind = /\.json$/i.test(file.name) || text.trimStart().startsWith("{") ? "trello" : "jira";
      return Response.json(
        await trackJob(user, "import", file.name, async () =>
          await importTracker(user, z.uuid().parse(data.get("workspaceId")), z.uuid().parse(data.get("spaceId")), kind, text, file.name),
        ),
      );
    }
    // Markdown files (one, several or a ZIP) as records of a database.
    if (path.length === 3 && path[0] === "pages" && path[2] === "import-markdown") {
      const data = await readFormData(req);
      const files = data.getAll("file").filter((f): f is File => f instanceof File);
      if (!files.length) throw new HttpError(400, "Datei fehlt.");
      if (files.reduce((sum, f) => sum + f.size, 0) > ARCHIVE_LIMIT)
        throw new HttpError(413, "Die Dateien dürfen zusammen maximal 100 MB groß sein.");
      const entries = new Map<string, Buffer>();
      for (const file of files)
        for (const [name, bytes] of await markdownEntries(file.name, Buffer.from(await file.arrayBuffer())))
          entries.set(entries.has(name) ? `${entries.size}-${name}` : name, bytes);
      const records = async () =>
        await importMarkdownRecords(user, z.uuid().parse(path[1]), entries, {
          dryRun: data.get("dryRun") === "1",
          createMissing: data.get("createMissing") === "1",
          updateExisting: data.get("updateExisting") === "1",
        });
      return Response.json(data.get("dryRun") === "1" ? (await records()) : await trackJob(user, "import", files[0].name, records));
    }
    // An Excel workbook or Numbers file for a database's import (#779,
    // modules/import-export/sheet-database.ts):
    // the cells of one sheet (`sheet`, the first by default) and the names
    // of all; the browser imports them like a CSV. Nothing is kept.
    if (path.length === 3 && path[0] === "pages" && path[2] === "import-sheet") {
      const data = await readFormData(req);
      const file = data.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
      const { importSheetCells } = await import("@/modules/import-export/sheet-database");
      return Response.json(
        await importSheetCells(user, z.uuid().parse(path[1]), { name: file.name, size: file.size, bytes: async () => Buffer.from(await file.arrayBuffer()) }, data.get("sheet")),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // A .csv, .xlsx or .numbers as a new database ("Neue Seite", kind "Datenbank",
    // "Datei hochladen …"; #779, modules/import-export/sheet-database.ts): in the space,
    // below `parentId`; a workbook with several sheets and no `sheet`
    // answers with their names. Nothing of the file is kept.
    if (path.length === 2 && path[0] === "import" && path[1] === "sheet-database") {
      const data = await readFormData(req);
      const file = data.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
      const { uploadedSheetToDatabase } = await import("@/modules/import-export/sheet-database");
      return Response.json(
        await uploadedSheetToDatabase(
          user,
          { name: file.name, size: file.size, bytes: async () => Buffer.from(await file.arrayBuffer()) },
          { spaceId: data.get("spaceId"), parentId: data.get("parentId"), sheet: data.get("sheet") },
        ),
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    // AFFiNE, Confluence, Evernote, Google Docs, GoodNotes (PDF), Microsoft
    // Word and Obsidian (modules/import-export/importers):
    // dryRun=1 answers with a preview (counts and warnings) only. The file
    // comes as a form (up to 100 MB, held in memory) or as the raw request
    // body with the fields in the query (up to the import limit, streamed
    // to disk; modules/import-export/importers/upload.ts). A raw preview keeps the upload and
    // answers with its id: the import then names it as "upload" instead of
    // sending the file again, "discard=1" drops it.
    if (path.length === 2 && path[0] === "import" && path[1] === "source") {
      const { importFromSource } = await import("@/modules/import-export/importers");
      const upload = await import("@/modules/import-export/importers/upload");
      const limitMb = await upload.importLimitFor(user);
      let fields: { get(name: string): FormDataEntryValue | null };
      let file: { name: string; bytes: Buffer } | { name: string; path: string };
      let kept: string | null = null;
      if (!rawImport) {
        const data = await readFormData(req);
        const form = data.get("file");
        if (!(form instanceof File)) throw new HttpError(400, "Datei fehlt.");
        if (form.size > Math.min(ARCHIVE_LIMIT, upload.importLimitBytes(limitMb)))
          throw form.size > upload.importLimitBytes(limitMb)
            ? upload.importTooLarge(limitMb)
            : new HttpError(413, "Als Formular darf die Datei höchstens 100 MB groß sein; größere Dateien als Anfragekörper senden.");
        fields = data;
        file = { name: form.name, bytes: Buffer.from(await form.arrayBuffer()) };
      } else {
        const query = new URL(req.url).searchParams;
        fields = query;
        const name = (query.get("name") || "import").slice(0, 300);
        const earlier = query.get("upload");
        if (earlier && query.get("discard") === "1") {
          upload.discardImportUpload(user.id, earlier);
          return Response.json({ ok: true });
        }
        // Cluster mode: the preview may have run on another instance.
        if (earlier) file = { name, path: await upload.importUploadFile(user.id, earlier) };
        else {
          // Rights before a large body is read.
          const { requireSpace } = await import("@/modules/import-export/importers/write");
          await requireSpace(user, z.uuid().parse(query.get("workspaceId")), z.uuid().parse(query.get("spaceId")));
          // The size must be stated (a body without it would pass proxy.ts).
          requireBodySize(req, Number.MAX_SAFE_INTEGER, "Anfrage zu groß.");
          if (Number(req.headers.get("content-length")) > upload.importLimitBytes(limitMb)) throw upload.importTooLarge(limitMb);
          if (!req.body) throw new HttpError(400, "Datei fehlt.");
          const saved = await upload.saveImportUpload(user.id, req.body, upload.importLimitBytes(limitMb), () => upload.importTooLarge(limitMb));
          file = { name, path: saved.path };
          kept = saved.id;
        }
        kept = earlier || kept;
      }
      const dryRun = fields.get("dryRun") === "1";
      const importWorkspace = () => z.uuid().parse(fields.get("workspaceId"));
      // The worker queue (modules/platform/worker-pool.ts, #504) counts the person's jobs;
      // a request that waits gives its abort signal (not a background job).
      const imported = (signal?: AbortSignal) =>
        importFromSource(
          user,
          importWorkspace(),
          z.uuid().parse(fields.get("spaceId")),
          file,
          {
            source: z.enum(["auto", "affine", "anki", "anytype", "confluence", "evernote", "gdocs", "goodnotes", "obsidian", "word"]).catch("auto").parse(fields.get("source") || "auto"),
            mode: fields.get("mode") === "database" ? "database" : "pages",
            dryRun,
            // AFFiNE (#167): "0" keeps documents linked from one other
            // document at the top.
            nestLinked: fields.get("nestLinked") !== "0",
            // Obsidian: "0" keeps daily notes and the templates folder as
            // pages (#668), "1" inserts embedded notes as content (#672).
            dailyNotes: fields.get("dailyNotes") !== "0",
            templates: fields.get("templates") !== "0",
            embeds: fields.get("embeds") === "1",
            // PDFs only recognised as GoodNotes exports (#936): file pages
            // unless "notebook".
            pdfAs: fields.get("pdfAs") === "notebook" ? "notebook" : "file",
            // Anki (modules/import-export/importers/anki.ts): the mapping of the wizard and the
            // person's time zone for the learning state.
            anki: fields.get("anki") || undefined,
            zone: z.string().safeParse(fields.get("zone")).data,
            job: { owner: user.id, signal },
          },
        ).then(async (result) => {
          // An import ticks "Importieren" in "Erste Schritte" (modules/onboarding/getting-started.ts).
          if (!dryRun) await Promise.allSettled([noteGettingStarted(user.id, importWorkspace(), "import")]);
          return result;
        });
      // background=1 (the import page, #163): a large file takes longer than
      // a reverse proxy waits (504). The answer is the job's id at once; the
      // work runs after it, the page asks GET /api/import/source/job for
      // progress and outcome.
      if (fields.get("background") === "1") {
        const { launchJob, blockingJob } = await import("@/modules/platform/background-jobs");
        const running = await blockingJob(user, "import");
        if (running) {
          if (kept && !fields.get("upload")) upload.discardImportUpload(user.id, kept);
          return importBusy(running);
        }
        const keptId = kept;
        const job = await launchJob(
          user,
          "import",
          file.name,
          async () => {
            let keep = false;
            try {
              const result = await imported();
              keep = dryRun && !!keptId;
              return keep ? { ...result, upload: keptId } : result;
            } finally {
              if (keptId && !keep) upload.discardImportUpload(user.id, keptId);
            }
          },
          (task) => after(task),
          // A preview changes nothing and never looks whether to stop.
          { cancellable: !dryRun },
        );
        return Response.json({ job }, { status: 202 });
      }
      let keep = false;
      try {
        const result = dryRun ? await imported(req.signal) : await trackJob(user, "import", file.name, () => imported(req.signal));
        // After a preview the upload waits for the import.
        keep = dryRun && !!kept;
        return Response.json(keep ? { ...result, upload: kept } : result);
      } finally {
        if (kept && !keep) upload.discardImportUpload(user.id, kept);
      }
    }
    // A Slack export into the chat (#951, modules/chat/chat-slack-import.ts), for the
    // workspace's owners: the ZIP as the raw body (query workspaceId, name)
    // answers with a preview and keeps the upload; then JSON
    // {action:"import", upload, workspaceId, spaceId, users?, conversations?}
    // starts the import as a background job (its state at GET
    // /api/import/source/job), {action:"discard", upload} drops the upload.
    if (path.length === 2 && path[0] === "import" && path[1] === "slack") {
      const slack = await import("@/modules/chat/chat-slack-import");
      const upload = await import("@/modules/import-export/importers/upload");
      if (slackUpload) {
        const query = new URL(req.url).searchParams;
        const workspaceId = z.uuid().parse(query.get("workspaceId"));
        // Rights before a large body is read; the size must be stated.
        await slack.requireSlackImport(user, workspaceId);
        requireBodySize(req, Number.MAX_SAFE_INTEGER, "Anfrage zu groß.");
        const limitMb = slack.slackImportMaxMb();
        if (Number(req.headers.get("content-length")) > upload.importLimitBytes(limitMb)) throw slack.slackTooLarge(limitMb);
        if (!req.body) throw new HttpError(400, "Datei fehlt.");
        const saved = await upload.saveImportUpload(user.id, req.body, upload.importLimitBytes(limitMb), () => slack.slackTooLarge(limitMb));
        try {
          return Response.json({ upload: saved.id, ...(await slack.slackPreview(user, workspaceId, saved.path)) }, { headers: { "Cache-Control": "no-store" } });
        } catch (e) {
          upload.discardImportUpload(user.id, saved.id);
          throw e;
        }
      }
      const body = z
        .object({ action: z.enum(["import", "discard"]), upload: z.uuid(), workspaceId: z.uuid().optional(), spaceId: z.uuid().optional() })
        .passthrough()
        .parse(await req.json());
      if (body.action === "discard") {
        upload.discardImportUpload(user.id, body.upload);
        return Response.json({ ok: true });
      }
      await slack.requireSlackImport(user, z.uuid().parse(body.workspaceId), z.uuid().parse(body.spaceId));
      const { launchJob, blockingJob } = await import("@/modules/platform/background-jobs");
      const running = await blockingJob(user, "import");
      if (running) return importBusy(running);
      // Cluster mode: the preview may have run on another instance.
      const file = await upload.importUploadFile(user.id, body.upload);
      const job = await launchJob(
        user,
        "import",
        "Slack",
        async () => {
          try {
            return await slack.importSlack(user, body, file);
          } finally {
            upload.discardImportUpload(user.id, body.upload);
          }
        },
        (task) => after(task),
      );
      return Response.json({ job }, { status: 202 });
    }
    // Notion through its API: "list" the pages and databases the token
    // sees, "import" the chosen ones as a background job (#163), its state
    // at GET /api/import/source/job. The token comes in the body and stays
    // in this request (or the job's memory): never stored or logged.
    if (path.length === 2 && path[0] === "import" && path[1] === "notion") {
      const body = z
        .object({
          action: z.enum(["list", "import"]),
          workspaceId: z.uuid(),
          spaceId: z.uuid(),
          token: z.string().max(300),
          items: z.array(z.object({ id: z.string().regex(/^[0-9a-f-]{32,36}$/i), kind: z.enum(["page", "database"]) })).max(200).optional(),
          // The page the import goes below (else the space's top level).
          parentId: z.uuid().optional(),
        })
        .parse(await req.json());
      const { importNotion, listNotion } = await import("@/modules/import-export/importers/notion-import");
      if (body.action === "list") return Response.json(await listNotion(user, body.workspaceId, body.spaceId, body.token), { headers: { "Cache-Control": "no-store" } });
      const { requireImportParent, requireSpace } = await import("@/modules/import-export/importers/write");
      await requireSpace(user, body.workspaceId, body.spaceId);
      if (body.parentId) await requireImportParent(user, body.workspaceId, body.spaceId, body.parentId);
      const { launchJob, blockingJob } = await import("@/modules/platform/background-jobs");
      const running = await blockingJob(user, "import");
      if (running) return importBusy(running);
      const job = await launchJob(user, "import", "Notion", () => importNotion(user, body.workspaceId, body.spaceId, body.token, body.items || [], {}, body.parentId), (task) => after(task), { cancellable: true });
      return Response.json({ job }, { status: 202 });
    }
    // BookStack through its API (#329): "list" the shelves and books the
    // token sees, "preview" (counts, nothing downloaded) and "import" the
    // chosen ones – both as a background job unless background is false,
    // its state at GET /api/import/source/job. The token comes in the body
    // and stays in this request (or the job's memory): never stored or
    // logged.
    if (path.length === 2 && path[0] === "import" && path[1] === "bookstack") {
      const body = z
        .object({
          action: z.enum(["list", "preview", "import"]),
          workspaceId: z.uuid(),
          spaceId: z.uuid(),
          url: z.string().max(500),
          tokenId: z.string().max(200),
          tokenSecret: z.string().max(200),
          shelves: z.array(z.number().int().positive()).max(5000).optional(),
          books: z.array(z.number().int().positive()).max(20000).optional(),
          background: z.boolean().optional(),
        })
        .parse(await req.json());
      const { importBookStack, listBookStackFor } = await import("@/modules/import-export/importers/bookstack-import");
      const input = { url: body.url, tokenId: body.tokenId, tokenSecret: body.tokenSecret, shelves: body.shelves, books: body.books };
      if (body.action === "list") return Response.json(await listBookStackFor(user, body.workspaceId, body.spaceId, input), { headers: { "Cache-Control": "no-store" } });
      const { requireSpace } = await import("@/modules/import-export/importers/write");
      await requireSpace(user, body.workspaceId, body.spaceId);
      const dryRun = body.action === "preview";
      const work = () =>
        (dryRun ? importBookStack(user, body.workspaceId, body.spaceId, input, { dryRun: true }) : importBookStack(user, body.workspaceId, body.spaceId, input)).then(async (result) => {
          // An import ticks "Importieren" in "Erste Schritte" (modules/onboarding/getting-started.ts).
          if (!dryRun) await Promise.allSettled([noteGettingStarted(user.id, body.workspaceId, "import")]);
          return result;
        });
      const { launchJob, blockingJob } = await import("@/modules/platform/background-jobs");
      const running = await blockingJob(user, "import");
      if (running) return importBusy(running);
      if (body.background === false) return Response.json(dryRun ? await work() : await trackJob(user, "import", "BookStack", work));
      const job = await launchJob(user, "import", "BookStack", work, (task) => after(task), { cancellable: true });
      return Response.json({ job }, { status: 202 });
    }
    // The Markdown/Notion ZIP (modules/import-export/zip-import.ts): the form is streamed,
    // its file to disk (modules/import-export/importers/upload.ts), up to the person's import
    // limit (FLOWPLAN_IMPORT_MAX_MB), and read from there; removed after
    // the import.
    if (path[0] === "import" && path[1] === "zip") {
      const upload = await import("@/modules/import-export/importers/upload");
      const limitMb = await upload.importLimitFor(user);
      const tooLarge = () => upload.importTooLarge(limitMb);
      // The form's fields add a little to the file.
      const length = req.headers.get("content-length");
      if (length && Number(length) > upload.importLimitBytes(limitMb) + 1024 * 1024) throw tooLarge();
      const target = (fields: Map<string, string>) => ({ workspaceId: z.uuid().parse(fields.get("workspaceId")), spaceId: z.uuid().parse(fields.get("spaceId")) });
      const form = await upload.saveImportForm(user.id, req.body, req.headers.get("content-type"), upload.importLimitBytes(limitMb), tooLarge, async (fields) => {
        // Rights before the file is read (the app sends the ids first).
        if (!fields.has("workspaceId") || !fields.has("spaceId")) return;
        const { workspaceId, spaceId } = target(fields);
        const { requireSpace } = await import("@/modules/import-export/importers/write");
        await requireSpace(user, workspaceId, spaceId);
      });
      // A file that came in parts (/api/uploads, purpose "import", #862)
      // is named by its upload id instead of being sent.
      const staged = form.file ? null : form.fields.get("upload");
      try {
        const { workspaceId, spaceId } = target(form.fields);
        let file: ImportFile;
        if (staged) {
          const { requireSpace } = await import("@/modules/import-export/importers/write");
          await requireSpace(user, workspaceId, spaceId);
          file = { name: (form.fields.get("name") || "import.zip").slice(0, 300), path: await upload.importUploadFile(user.id, staged) };
        } else {
          if (!form.file?.size) throw new HttpError(400, "Datei fehlt.");
          file = form.file;
        }
        await requirePlaintextSpace({ id: spaceId });
        const result = await trackJob(user, "import", file.name, () => importZip(user, workspaceId, spaceId, { path: file.path }), "zip");
        // An import ticks "Importieren" in "Erste Schritte" (modules/onboarding/getting-started.ts).
        await Promise.allSettled([noteGettingStarted(user.id, workspaceId, "import")]);
        return Response.json(result);
      } finally {
        form.discard();
        if (staged) upload.discardImportUpload(user.id, staged);
      }
    }
    // A DOI as a citation: metadata via DOI content negotiation (cached),
    // then into the workspace's bibliography.
    if (path.length === 2 && path[0] === "citations" && path[1] === "doi") {
      // The server would fetch for anonymous demo guests.
      if (user.demo || user.apiScope) throw new HttpError(403, "Hier nicht verfügbar.");
      const body = z.object({ workspaceId: z.uuid(), doi: z.string().min(4).max(400) }).parse(await req.json());
      await requireMember(user, body.workspaceId, "editor");
      const data = await resolveDoi(body.doi);
      return Response.json({ item: await transaction(async () => await bibliographyForDoi(user, body.workspaceId, data), user) });
    }
    // Excalidraw and draw.io files: onto a board (pageId) or as a new one.
    if (path.length === 2 && path[0] === "whiteboards" && path[1] === "import") {
      if (user.apiScope) throw new HttpError(403, "Hier nicht verfügbar.");
      const data = await readFormData(req);
      const file = data.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
      if (file.size > BOARD_IMPORT_LIMITS.bytes)
        throw new HttpError(413, "Die Datei ist zu groß (höchstens 20 MB).");
      for (const key of ["pageId", "parentId"]) {
        const value = z.string().min(1).safeParse(data.get(key));
        if (value.success) await requirePlaintext(await one<Page>("SELECT * FROM pages WHERE id=?", value.data));
      }
      const spaceId = z.string().min(1).safeParse(data.get("spaceId"));
      if (spaceId.success) await requirePlaintextSpace({ id: spaceId.data });
      const fields = Object.fromEntries(
        ["pageId", "workspaceId", "spaceId", "parentId"]
          .map((key) => [key, data.get(key)])
          .filter(([, value]) => z.string().min(1).safeParse(value).success),
      );
      return Response.json(
        await importWhiteboardFile(user, file.name, Buffer.from(await file.arrayBuffer()), fields),
      );
    }
    // Signs out one of the person's devices, or all others.
    if (path.length === 2 && path[0] === "sessions" && path[1] === "end") {
      const jar = await cookies();
      const result = await endMySessions(user, jar.get(cookieName)?.value, await req.json().catch(() => ({})));
      if (result.current) jar.delete(cookieName);
      // This device signed out: the browser drops its cache too (#501).
      return Response.json(result, result.current ? { headers: SIGNED_OUT_HEADERS } : undefined);
    }
    // A face for the workspace's look (owners; modules/appearance/workspace-fonts.ts).
    if (path.length === 1 && path[0] === "workspace-fonts") {
      if (user.demo || user.apiScope === "clipper") throw new HttpError(403, "Hier nicht verfügbar.");
      requireBodySize(req, FONT_LIMITS.bytes + 100_000, "Höchstens 5 MB pro Schrift.");
      const data = await readFormData(req);
      const file = data.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
      const bytes = Buffer.from(await file.arrayBuffer());
      const workspaceId = z.uuid().parse(data.get("workspaceId"));
      return Response.json(await transaction(async () => await uploadWorkspaceFont(user, workspaceId, { name: data.get("name"), file: { name: file.name, bytes } }), user));
    }
    // A new own paper template of notebooks (modules/notebooks/notebook-library.ts).
    if (path.length === 1 && path[0] === "notebook-library") {
      if (user.demo || user.apiScope === "clipper") throw new HttpError(403, "Hier nicht verfügbar.");
      requireBodySize(req, 21 * 1024 * 1024, "Maximal 20 MB pro Vorlage.");
      const data = await readFormData(req);
      const file = data.get("file");
      if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
      const bytes = Buffer.from(await file.arrayBuffer());
      return Response.json(
        await transaction(
          async () =>
            await createTemplate(user, {
              pageId: data.get("pageId"),
              name: data.get("name"),
              fit: data.get("fit"),
              pdfPage: data.get("pdfPage"),
              file: { name: file.name, type: file.type, bytes },
            }),
          user,
        ),
      );
    }
    if (path[0] === "upload") {
      // Streamed (modules/files/multipart-stream.ts): the file goes to a temporary
      // file as it arrives, never into memory – uploads of up to 10 GB.
      // Larger files come in parts (/api/uploads, modules/files/chunked-upload.ts,
      // #862); both end in acceptUpload (modules/databases/upload-request.ts).
      const maxUpload = await maxUploadMbFor(user);
      const tooLarge = () => uploadTooLarge(maxUpload, user);
      // Refused before the body is read (the form's fields add a little);
      // without a Content-Length the limit applies while it is read.
      const length = req.headers.get("content-length");
      if (length && Number(length) > maxUpload * 1024 * 1024 + 1024 * 1024) throw tooLarge();
      sweepIncoming(uploadsDir());
      const data = await readMultipartStream(req.body, req.headers.get("content-type"), {
        uploads: uploadsDir(),
        maxFileBytes: maxUpload * 1024 * 1024,
        tooLarge,
        beforeFile: (fields) => checkUploadFields(user, fields),
      });
      try {
        return Response.json(await acceptUpload(user, data.fields, data.file));
      } finally {
        data.discard();
      }
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
}

export const HEAD = GET;

// A second import while one runs: refused, with the one to wait for (#1819).
const importBusy = (running: { job: string; label: string }) =>
  Response.json({ error: "Es läuft schon ein Import. Bitte warte, bis er fertig ist.", running }, { status: 409 });

// DELETE /api/avatars (#559): back to the initials, for one's own local
// account. A change like any POST: same origin, not while read-only.
export const DELETE = withRequestLocale(handleDELETE);
async function handleDELETE(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  // Other addresses answer as before this handler had a DELETE.
  if (!(path.length === 1 && path[0] === "avatars")) return new Response(null, { status: 405 });
  try {
    await checkOrigin(req);
    const user = await requireUser();
    return Response.json(await deleteAvatar(user), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return error(e);
  }
}

// Long-lived streams: whether the session is still valid, the account
// active and the resource still readable. Used on every keepalive.
function streamGuard<Result>(sessionToken: string, check: () => Result) {
  return async () => {
    const session = await one<{ ok: number }>(
      "SELECT 1 ok FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.disabled=0",
      sessionToken,
      Date.now(),
    );
    if (!session) return false;
    try {
      await check();
      return true;
    } catch {
      return false;
    }
  };
}
// `?rows=slim|window` and `rowsSince=<cursor>` of GET /api/pages/{id}
// (modules/databases/row-delta.ts); anything else is the API's full answer.
function pageRowsOptions(url: URL): PageRowsOptions {
  const rows = url.searchParams.get("rows");
  if (rows !== "slim" && rows !== "window") return {};
  const since = url.searchParams.get("rowsSince");
  return { rows, ...(!!since && since.length <= 40 && { rowsSince: since }) };
}
// What an answer with `rows` holds (X-Flowplan-Rows): every record ("all"),
// a delta or none ("window") – the service worker keeps only "all" for
// offline use (public/sw.js).
function rowsHeader(kind: RowsKind | null): Record<string, string> {
  return kind ? { "X-Flowplan-Rows": kind } : {};
}

// Administration (GET /api/admin): what the sections of the instance read,
// in parts – one function per field, run together. `?view=` picks a part
// (modules/settings/ui/admin-context.tsx): "base" what every section
// needs (settings, mail, backups, workspaces …, a few KB), "people" the
// accounts with their usage, sessions, sign-in methods and SSO groups (the
// list of people: about 1 KB per account, MB on a large instance), "audit"
// the last 100 changes. Without `view` all of them, as before (scripts,
// specs and the feature assistant read it so).
const ADMIN_VIEWS = ["base", "people", "audit"] as const;
type AdminView = (typeof ADMIN_VIEWS)[number];
function adminParts(user: Identity) {
  return {
    base: {
      build: async () => buildInfo(),
      // A newer release (modules/admin/update-check.ts), with this administrator's "Später".
      update: async () => await updateHintFor(user.id, await updateStatus()),
      updateCheckForcedOff: async () => updateCheckForcedOff(),
      // When GitHub was last asked ("Zuletzt geprüft"), and how this
      // instance is installed (the update hint's command, modules/admin/update-howto.ts).
      updateCheckedAt: async () => await lastUpdateCheck(),
      installMethod: async () => installMethod().method,
      plainHttp: async () => plainHttpInstance(),
      // Calls reach Google's STUN server: the calls settings say so.
      callsGoogleStun: async () => googleStunUsed(!!mediaServerConfig()),
      groupLimits: async () => await groupLimitsView(),
      // With the given-up e-mails, open and resolved (#1208, modules/notifications/mail-failures.ts).
      mail: async () => ({ ...(await mailStatus()), failures: await mailFailures() }),
      backup: async () => await scheduledBackupStatus(),
      markdownExport: async () => await markdownExportStatus(),
      spaceGitExport: async () => await spaceGitOverview(),
      encryption: async () => await encryptionOverview(),
      // With the people who own each workspace (owner role; usually one).
      workspaces: async () => (await all<{ id: string; name: string; members: number; pages: number; owners: string }>(
            `SELECT w.id,w.name,(SELECT count(*) FROM members WHERE workspace_id=w.id) members,(SELECT count(*) FROM pages WHERE workspace_id=w.id AND deleted_at IS NULL AND journal_date IS NULL) pages,(SELECT count(*) FROM pages WHERE workspace_id=w.id AND deleted_at IS NULL AND journal_date IS NOT NULL) days,(SELECT ${sql.jsonGroupArray(sql.jsonObject("'id'", "u.id", "'name'", "u.name", "'email'", "u.email"))} FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=w.id AND m.role='owner') owners FROM workspaces w ORDER BY lower(w.name)`,
          )).map((w) => ({ ...w, owners: z.array(z.object({ id: z.string(), name: z.string(), email: z.string().nullable() })).parse(JSON.parse(w.owners || "[]")) })),
      adminGroup: async () => adminGroup(),
      oidcConfigured: async () => !!process.env.OIDC_ISSUER,
      // SSO group mappings of every workspace, with the groups to pick from.
      ssoMappings: async () => await listSsoMappings(),
      workspaceGroups: async () => await all("SELECT id,workspace_id,name FROM groups ORDER BY name"),
      metrics: async () => await instanceMetrics(),
      usage: async () => await workspaceUsage(),
      settings: async () => await instanceSettings(),
      // Starter content for new accounts (#381): the spaces this
      // administrator may choose, and how the chosen one stands.
      starterSpaces: async () => await starterSpaceChoices(user),
      starter: async () => await starterSpaceStatus(),
      // "Feedback geht an" (#846): the forms to choose and how the chosen one stands.
      feedbackForms: async () => await feedbackFormChoices(user),
      feedback: async () => await feedbackStatus(),
      // FLOWPLAN_MARKETPLACE_URL's origin; null: "off" or unusable.
      marketplaceOrigin: async () => marketplaceOrigin(),
      // OFFICE_SERVER_URL (#1664): the setting cannot change it then ("" – "off").
      officeServerFixed: async () => {
        const fixed = officeServerFromEnv();
        return fixed === undefined ? null : (fixed?.url ?? "");
      },
      // The image library (#831, #1128): provider and where its keys come from, never a key.
      imageLibrary: async () => await imageLibraryAdminView(),
      // How long sessions last, and what the environment would give (#133).
      sessionPolicy: async () => await sessionSettings(),
      localLogin: async () => localLoginEnabled(),
      emergencyForcedOff: async () => emergencyForcedOff(),
      // FLOWPLAN_INVITE_LINKS=off (#320): the switch cannot turn them on.
      inviteLinksForcedOff: async () => inviteLinksForcedOff(),
      deadManForcedOff: async () => deadmanForcedOff(),
      restorePending: async () => pendingRestore(),
      // Who may use AI when the administration chose "selected people".
      aiPolicy: async () => {
        const ai = await instanceAiSettings();
        return { access: ai.access, enabled: ai.enabled, allowed: await aiAllowedUsers() };
      },
    },
    people: {
      userUsage: async () => await usersUsage(),
      users: async () => await all(
            "SELECT id,name,email,disabled,disabled_reason,created_at,last_login_at,deletion_due_at,last_open_at,update_notes,settings_level,modules,COALESCE(last_active_at,(SELECT max(s.last_seen) FROM sessions s WHERE s.user_id=users.id)) last_active_at FROM users WHERE demo_until IS NULL AND subject NOT LIKE 'deleted:%' ORDER BY created_at DESC",
          ),
      sessions: async () => (await one(
            "SELECT count(*) count FROM sessions WHERE expires>?",
            Date.now(),
          ))?.count,
      userSessions: async () => Object.fromEntries(
            (await all<{ id: string; n: number }>("SELECT user_id id, count(*) n FROM sessions WHERE expires>? GROUP BY user_id", Date.now())).map((r) => [r.id, Number(r.n)]),
          ),
      localAccounts: async () => await localAccountInfo(),
      // Unconfirmed addresses and accounts marked for deletion (#436).
      unconfirmed: async () => await unconfirmedOverview(user),
      // Connected SSO identities of every account (#101).
      identities: async () => await all<{ user_id: string; id: string; issuer: string; email: string; created_at: number; last_used_at: number | null }>(
            "SELECT user_id,id,issuer,email,created_at,last_used_at FROM user_identities ORDER BY created_at",
          ),
      ldapAccounts: async () => (await all<{ user_id: string }>("SELECT user_id FROM ldap_accounts")).map((r) => r.user_id),
      // Accounts whose name comes from SCIM, LDAP or the SSO provider (#975):
      // "Namen ändern …" is locked for them.
      managedNames: async () => await managedNames(),
      // Groups the SSO provider sent at each account's latest sign-in (#289).
      ssoGroups: async () => await ssoGroupReports(user),
      // Administrators of every kind of sign-in (SSO groups included).
      adminIds: async () => await adminUserIds(),
    },
    audit: {
      audit: async () => await all(
            "SELECT a.*,u.name FROM audit a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 100",
          ),
    },
  };
}
async function adminAnswer(user: Identity, views: readonly AdminView[] = ADMIN_VIEWS) {
  const parts = adminParts(user);
  const entries = views.flatMap((v) => Object.entries(parts[v]));
  return Object.fromEntries(await Promise.all(entries.map(async ([key, part]) => [key, await part()] as const)));
}
