import { recordTitle } from "./record-title";
import { MAX_PROPERTIES } from "./page-properties";
import { slaCommented } from "./sla-server";
import { fillPagePlaceholders } from "./page-placeholders";
import { replacedState } from "./document-lineage";
import { rescuePageDocument, rescueRowDocument } from "./document-rescue";
import { withReadMemo } from "./read-memo";
import { withRowActivity } from "./row-activity-context";
import { applyImportUpdates, importMatchInput, planImportMatch, previewImportMatch } from "./import-update";
import { UNREAD_SHOWN, unreadValue, type UnreadValue } from "./import-unread";
import { applyRelationMatch, previewRelationMatch, relationMatchInput } from "./import-relations";
import { checkedNewCells, checkImportedRows, relationMatchKeys } from "./client-cells";
import { importedAuthor, importedTime, importNotes, keepTicketNumbers, NOTES_PER_CALL, parseNotes, requireImportToken, type ImportNote } from "./record-import";
import { duplicateNewOptions } from "./option-search";
import { sidebarPages, withKeptParts, workspaceMembers } from "./bootstrap-pages";
import { noteRequestAction } from "./request-context";
import { noteCommand } from "./metrics";
import { shiftArea } from "./server-metrics";
import { setUserTextMenu, userTextMenu } from "./user-text-menu";
import { setUserPageIcon, userPageIcon } from "./user-page-icon";
import { setUserExternalLinkIcon, userExternalLinkIcon } from "./user-external-link-icon";
import { setUserVocabularyMarks, userVocabularyMarks } from "./user-vocabulary-marks";
import { hasVocabulary } from "./vocabulary-server";
import { moveVocabularySpaces, shownVocabularySpaces } from "./vocabulary-spaces";
import { discoveryPanelsBoot, setWorkspaceDiscoveryPanels } from "./discovery-panels-server";
import { discoveryFilter, setUserDiscoveryLists, setUserDiscoveryPanels, userDiscoveryLists } from "./discovery-lists-server";
import { setUserDiscoveryFold, userDiscoveryFolds } from "./discovery-folds-server";
import { setUserQuoteShortcut, userQuoteShortcut } from "./user-quote-shortcut";
import { setUserGoogleEmbedsAuto, userGoogleEmbedsAuto } from "./user-google-embeds";
import { setUserNextcloudEmbedsAuto, userNextcloudEmbedsAuto } from "./user-nextcloud-embeds";
import { setUserFormattingToolbar, userFormattingToolbar } from "./user-formatting-toolbar";
import { bootTheme, chooseTheme, deleteTheme, saveTheme, setWorkspaceTheme, themeToolbarDefault, themesView } from "./ui-themes-server";
import { setUserToolbarLayout, userToolbarLayoutState } from "./user-toolbar-layout";
import { setUserMotion, userMotion } from "./user-motion";
import { setUserCorners, userCorners } from "./user-corners";
import { setUserInstallHint, userInstallHint } from "./user-install-hint";
import { setUserFullWidthPages, userFullWidthPages } from "./user-page-width";
import { setUserCommentMargin, userCommentMargin } from "./user-comment-margin";
import { setUserPageComments, setUserSubpageList, userPageLayout } from "./user-page-layout";
import { setUserStrikeDoneTasks, userStrikeDoneTasks } from "./user-done-strike";
import { setUserWhiteboardCanvas, userWhiteboardCanvas } from "./user-whiteboard-canvas";
import { setUserPageOpen, userPageOpen } from "./user-page-open";
import { setUserSidebarTabLayout, setUserSidebarTabs, userSidebarTabLayout, userSidebarTabs } from "./user-sidebar-tabs";
import { inWorkspaceOrder, setWorkspaceOrder } from "./user-workspace-order";
import { setUserPageMode, userPageMode } from "./user-page-mode";
import { spacePageModeColumn, spacePageModeOf, spacePageModeSchema } from "./page-mode";
import { setUserFont, userFont } from "./user-font";
import { setUserTextSize, userTextSize } from "./user-text-size";
import { setUserHiddenSidebarTools, userHiddenSidebarTools } from "./user-sidebar-tools";
import { setUserNotificationSound, userNotificationSound } from "./user-notification-sound";
import { setUserTaskDoneSound, userTaskDoneSound } from "./user-task-done-sound";
import { deviceClock, deviceZone, setUserClock, userClock } from "./user-clock";
import { setUserWeekNumbers, userWeekNumbers } from "./user-week-numbers";
import { setUserFoldedGroups, userFoldedGroups } from "./user-my-tasks-folded";
import { setUserPostponeOptions, userPostponeOptions } from "./user-postpone-options";
import { feedFolds, setFeedFolds } from "./user-feed-folds";
import { setUserStartScreen, userStartScreen } from "./user-start-screen";
import { adminSetUpdateNotes, recentReleaseNotes, setUserUpdateNotes, userUpdateNotes } from "./user-update-notes";
import { adminSetSettingsLevel, setUserSettingsLevel, userSettingsLevel } from "./user-settings-level";
import { adminResetFeatureModules, applyModulesToAll, setUserFeatureModules, userFeatureModules } from "./user-feature-modules";
import { createTabSet, deleteTabSet, tabSets, updateTabSet } from "./tab-sets-server";
import { addIcal, readNewIcal, removeIcal, updateIcal } from "./ical-calendars";
import { addedOffFields, addedOffViews, kindModule, moduleOff, moduleOffError, modulesOff, pageModule, refuseOffCommand, requireModule } from "./instance-modules";
import { moduleOffIn, refuseWorkspaceOffCommand, requireModuleIn, setWorkspaceModules, storedWorkspaceModules, workspaceModuleOffError, workspaceModulesOff } from "./workspace-modules";
import { featureContentCounts } from "./feature-content";
import { deleteWorkspaceFont, importLook, renameWorkspaceFont, saveWorkspaceTheme, setPersonalLook, setPlainLook, userLook, workspaceLook } from "./workspace-fonts";
import { importLinkRules, saveWorkspaceLinkRules, workspaceLinkRules } from "./auto-link-rules";
import { importNavigation, saveWorkspaceNavigation, workspaceNavigation } from "./workspace-navigation-server";
import { spacesAsShown } from "./workspace-navigation";
import { importPrintPresets, saveWorkspacePrintPresets, setUserPrintSettings, userPrintSettings, workspacePrintPresets } from "./print-settings";
import { deletePdfTemplate, listPdfTemplates, savePdfTemplate, starterSource, usablePdfTemplate } from "./pdf-templates";
import { requireDocumentSize } from "./document-size";
import { patchStillApplies } from "./row-patch";
import { writeLinkResults } from "./link-check-write";
import { bannersFor } from "./instance-banners";
import type { TransactionHook } from "./idempotency";
import { teamReply } from "./service-desk";
import { deletePlugin, updatePlugin } from "./plugins";
import { activateFlowletVersion, approveFlowlet, blockFlowlet, deleteFlowletVersion, setGroupRights } from "./flowlets";
import { addDomain, removeDomain, savePublicationTheme } from "./custom-domains";
import { afterEncryptedPageCreate, e2eeCommand, encryptedPageData, guardEncryptedCommand, isEncryptedPage, makeSpaceEncrypted, requirePlaintext } from "./e2ee-server";
import { emergencyCommand } from "./emergency-access";
import { deadmanCommand } from "./dead-man-switch";
import { deleteSavedProvider, saveSavedProvider, switchProvider } from "./ai/saved-providers";
import { saveInstanceAi, saveUserAiPrefs, saveUserAiProvider, setUserAiPolicy } from "./ai/settings";
import { saveImageLibraryKey } from "./image-library";
import { saveQuotaConfig } from "./ai/quota";
import { saveAiRule } from "./ai/admin-rule";
import { setAiBlock, setAiRule } from "./ai/access";
import { aiStatus } from "./ai/resolve";
import { markdownSource } from "./markdown";
import { markdownToHtml } from "./markdown-import";
import { importContentHtml } from "./import-content";
import { IMPORT_CONTENT_MAX } from "./import-batches";
import { legalLinks } from "./legal-links";
import { aboutInfo } from "./about";
import { backendDiagnostics } from "./diagnostics";
import { checkUpdateNow, knownUpdate, putOffUpdate, updateHintFor } from "./update-check";
import { deleteAccount, deleteOwnAccount, deletionPlan, ownDeletionPlan, setUserDisabled } from "./account-deletion";
import { mergeAccounts, mergePreview } from "./account-merge";
import { cancelUnconfirmed, markUnconfirmed, pendingDeletionOf, resendKeepLink, unconfirmedPlan } from "./unconfirmed-deletion";
import { addToDirectoryGroup, directoryGroupMembers, directoryGroupNames, personDirectoryGroups, removeFromDirectoryGroup } from "./directory-groups";
import { transcriptionQuota } from "./transcription-quota";
import { mediaServerConfigured } from "./calls/media-config";
import { importEnvMb, importLimitMb } from "./importers/upload";
import { assertMayCreateWorkspace, MAX_RECORDING_MINUTES, limitGroupNames, ownedWorkspaces, setGroupLimits, setUserLimits, userBytes, userLimitDetails, userStorageCheckpoint } from "./user-limits";
import { exportLimitsFile, importLimitsFile } from "./limits-file";
import { exportSettingsFile, importSettingsFile } from "./settings-file";
import { instanceSettingsChanged } from "./instance-settings-events";
import { fixedLanguage, setFixedLanguage } from "./user-locale";
import { validateTicketPrefix } from "./ticket-refs";
import { conversionPreview, freePrefix, importPreview, importTicketNumbers, raiseTicketCounter, setNextTicketNumber, TAKEOVER_TYPES, takeOverTicketNumbers, ticketCounter } from "./ticket-numbers";
import { TICKET_MAX } from "./ticket-takeover";
import { prepareSubtaskFields } from "./subtasks-server";
import { timeCommand } from "./time-tracking";
import { sprintCommand } from "./sprints";
import { saveStudySettings, studyCommand, studyOptimize } from "./study";
import { chatCommand, isChatAction, UNAUDITED_CHAT_ACTIONS } from "./chat";
import { MAILING_ACTIONS, isSchedulingAction, schedulingCommand } from "./scheduling/commands";
import { askHandover } from "./appointments/hosts";
import { appointmentsCommand } from "./appointments/manage";
import { clearHtmlScripts, htmlScriptsHash, setHtmlScripts } from "./html-scripts-trust";
import { gitSetup } from "./git-integration";
import { gitAccessCommand } from "./git-backlinks";
import { issueSyncCommand } from "./issue-sync";
import { queueIssuePush } from "./issue-sync-queue";
import { deleteRecordView, saveRecordView } from "./cross-records";
import { createCalDavAccess, revokeCalDavAccess } from "./caldav";
import { deleteCalendarMapping, disconnectCalendar, saveCalendarMapping } from "./calendar-sync";
import { createMeetingNote } from "./meeting-notes";
import { createMonthSummary, saveAiSummary } from "./journal-summary";
import { restoreBlock } from "./restore-block";
import { saveSurvey } from "./survey-server";
import { transferRows } from "./row-transfer";
import { clientSettings, databaseSettings, updateDatabaseSettings } from "./database-settings";
import { commentLocked, lockStampFor, mayRemoveComments, stampLockedComments } from "./comment-lock-server";
import { COMMENT_LOCKED, COMMENT_REMOVED, COMMENT_REMOVE_OWNERS, COMMENT_REMOVE_UNLOCKED, commentsLockedBy } from "./comment-lock";
import {
  restoreWhiteboardSnapshot,
  syncWhiteboard,
  whiteboardData,
} from "./whiteboard";
import { journalDate, openJournalDay, rollJournal, rollJournals } from "./journal";
import { journalDayProperties } from "./journal-day-properties";
import { journalDayLink, journalZone, pageCounts, removeEmptyJournalDays } from "./journal-days";
import { OFFLINE_JOURNAL_MAX, offlineEntryHasText } from "./journal-offline";
import { recentVisits, recordPageEdit, setFollowing } from "./page-activity";
import { commentRecipients, commentTextMentions, mayHearComment } from "./comment-recipients";
import { MAX_ARCHIVE_ROWS } from "./archive-limits";
import { personalFilters, setPersonalFilters } from "./personal-filters-server";
import { lastView, propertiesCollapsed, recordPropertiesCollapsed, recordRelatedCollapsed, setLastView, setPropertiesCollapsed, setRecordPropertiesCollapsed, setRecordRelatedCollapsed } from "./page-view-prefs";
import { saveSidebarState, sidebarState } from "./sidebar-state";
import { changeDocTask, deleteDocTask, indexPageTasks, markTasksSeen, reindexRowTasks, restoreDocTask, syncDocTasks } from "./doc-tasks";
import { taskBadges } from "./task-badges";
import { dayIn, parseZone } from "./person-day";
import { addPersonalTask } from "./personal-tasks";
import { setMyTaskTarget } from "./my-task-target";
import { setUserUnassignedTasks } from "./unassigned-tasks-pref";
import { moveMyTask, taskMoveTargets, undoMoveMyTask } from "./my-task-move";
import { assignablePeople } from "./my-task-assign";
import { runTasksBatch, undoTasksBatch } from "./my-tasks-batch";
import { undoBatch } from "./undo-batch";
import { setTaskProperties } from "./my-task-properties";
import { syncedUsage } from "./synced-blocks";
import { linkMention } from "./page-graph";
import { followRename } from "./link-titles";
import { captureRecord, setCaptureTarget } from "./capture";
import { defaultSpace, setDefaultSpace } from "./default-space";
import { applySort, captureInboxBadge, saveSortRules } from "./inbox-sort";
import { decideInboundReview, deleteInboundAddress, rotateInboundToken, saveInboundAddress } from "./inbound-mail";
import { prepareReply, queueReply } from "./requester-mail";
import { pageToRecord, pagesToRecords, pagesToRecordsPlan } from "./page-to-record";
import { fileFieldChoiceSchema } from "./file-records";
import { recordToPage } from "./record-to-page";
import { textBacklinks } from "./text-backlinks";
import { notePresence, pagePresence } from "./page-presence";
import { hiddenFileIds } from "./row-files";
import { addBookmarks, bookmarksDatabase, parseBookmarksHtml } from "./web-clip";
import { transcriptionEnabled } from "./transcribe";
import { drawioServerConfig } from "./drawio-bundle";
import { officeOffer } from "./office-server";
import {
  dayEntry,
  inPinJournal,
  PIN_JOURNAL_NOT_SHARED,
  journalDayDetails,
  journalLocked,
  pageLock,
  journalUnlock,
  mayResetJournalLock,
  journalLockPasskey,
  journalAppUnlock,
  journalPinDigits,
  journalOf,
  journalSettings,
  journalSidebarModes,
  journalDayTitleFormats,
  lockJournalNow,
  pinAttemptKey,
  pinSchema,
  requireUnlocked,
  saveDayEntry,
  setJournalCalendar,
  setJournalLock,
  setJournalOptions,
  setJournalTemplate,
  setJournalTrackers,
  templateFromDay,
  trackerSchema,
  unlockJournal,
} from "./journal-extras";
import { lockSpaceNow, openProtection, PROTECTED_NO_TEMPLATE, protectedLockInfo, renewWhileEditing, protectionAttemptKey, protectionStatus, reindexIfShielded, requireProtectionIn, setPageProtected, setSpaceProtection, underProtection, unlockSpace } from "./protected-pages";
import { setCompletedMine } from "./journal-completed";
import { templateFromSaved } from "./journal-saved-template";
import { transferPages } from "./page-transfer";
import { demoAllows } from "./demo";
import { adminResetLink, isLocalAccount, setLocalAdmin } from "./local-auth";
import { adminConfirmEmail, adminCreateAccount, adminResendWelcome } from "./account-create";
import { adminChangeEmail } from "./email-change";
import { renameMember } from "./member-name";
import { cleanDefaults, creationTime, withDefaults } from "./field-defaults";
import { cleanRequired, copiedRequiredRules } from "./field-required";
import { isLdapAccount } from "./ldap-auth";
import { validWorkspaceIcon } from "./workspace-icon";
import { applyWorkspaceSetup, setupSummary, workspaceSetupSchema } from "./workspace-setup";
import { cleanRecordLayout, parseRecordLayout, recordLayoutSchema } from "./record-layout";
import { afterContactWrite, contactCellsFor, contactsPageData, deriveContactCells, isContactsDatabase } from "./contacts";
import { deviceCalendarPageData } from "./device-calendar-records";
import {
  assertRowAccess,
  hiddenRowIds,
  setRowAccess,
  visibleRows,
} from "./row-access";
import {
  assertFieldsWritable,
  hasFieldAccess,
  hiddenFieldsFor,
  readableDatabase,
  mergeHiddenFields,
  publicHiddenFieldIds,
  keepRequiredRules,
  ruledFields,
  readOnlyFieldIds,
  stripCells,
  unwritableFieldIds,
  validateFieldAccess,
  visibleFields,
} from "./field-access";
import { cellText } from "./cell-text";
import { scheduleRow, cascadeTimeline, linkTimeline, restoreTimeline, unlinkTimeline } from "./row-schedule";
import { recordDocumentAuthors } from "./document-authors";
import { importBibliography, removeFromBibliography } from "./citations-server";
import { rewriteFormulaReferences } from "./formula";
import { validateCalculations } from "./database-summary";
import { spaceColorSchema, spaceIconSchema } from "./space-appearance";
import { mutateLinkedDatabase } from "./linked-databases";
import { notesToRecords } from "./whiteboard-to-records";
import { tasksToDatabase, undoTasksToDatabase } from "./tasks-to-database";
import {
  manageSpace,
  duplicateSpace,
  manageWorkspace,
  canManageSpace,
  requireSpaceManager,
  removeFromWorkspace,
} from "./workspace-lifecycle";
import { saveSpaceGitExport, sweepSpaceGitCopies } from "./space-git-export";
import { reorderChildSpaces, reorderSpaces, SPACE_ORDER, visibleSpaces } from "./space-order";
import { moveSubspace, saveSpaceOverview, subspaceParent } from "./subspaces";
import { spaceMoveCheck } from "./space-move";
import {
  coverSchema,
  appearanceSchema,
  pageAppearance,
  pageIconSchema,
  iconSizeSchema,
} from "./page-appearance";
import {
  pageImages,
  pageFiles,
  validateCover,
  validateIcon,
  applyAppearance,
  snapshotAppearance,
} from "./page-covers";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";
import { inboxNotifications, notificationBulk, unreadNotifications } from "./notification-inbox";
import { appRows, presentRows, rowsCursor } from "./row-delta";
import {
  moveRow,
  maintainRowOrders,
  validateViewRowOrders,
} from "./row-order-server";
import { remapViewReferences } from "./view-references";
import { remapLinkedAttributes } from "./linked-view-references";
import { remapRecordValue } from "./record-value-node";
import { remapFlowletBindings, templateFlowlets } from "./flowlet-copy";
import { remapLibraryNav } from "./page-blocks";
import { transformFilterGroup } from "./database-filters";
import type { Filter } from "./types";
import { captureTemplateFiles } from "./template-files";
import { detachOccurrence } from "./recurrence-detach";
import { instanceSettings, saveInstanceSettings } from "./instance-settings";
import { ownDisplays, presentDisplays } from "./displays/store";
import { mailClientBoot } from "./mail-client-config";
import { adminBrandingView, createBrandingProfile, deleteBrandingProfile, removeBrandingAsset, saveBranding, workspaceBrand, workspaceBrandingView } from "./branding";
import { starterSettingsInput } from "./starter-content";
import { feedbackFor, feedbackSettingsInput } from "./feedback-target";
import { marketplaceConfig } from "./marketplace-config";
import { incidentThreshold, notificationPrefs, resetNotificationPrefs, setEmailForAll, setNotificationPref } from "./notification-prefs";
import { setWeeklyDigest, weeklyDigestPrefs } from "./weekly-digest";
import { saveShortcuts, userShortcuts } from "./user-shortcuts";
import { homeLayout, resetHomeLayout, saveHomeConfig, saveHomeLayout, saveHomeNote, setTeamDefault } from "./home-layout";
import { sharePage, updatePageShare } from "./page-share";
import { decideShareRequest, requestShare, withdrawShareRequest } from "./share-requests";
import { limitInviter, mailAllowed } from "./action-limits";
import { templateCategoryIds } from "./template-categories";
import {
  createCollection,
  deleteCollection,
  duplicateCollection,
  listCollections,
  reorderCollections,
  restoreCollection,
  saveSearchAsCollection,
  updateCollection,
} from "./collections";
import {
  requireTemplate,
  applyPageTemplate,
  databaseTemplateExtras,
  managePageTemplate,
  copyPageTemplate,
  pageTemplateDependencies,
  pageTemplateProperties,
  requireTemplateScope,
  spaceRefsMessage,
  stripSpaceRefs,
  templateSpaceRefs,
} from "./page-templates";
import { formSettings, saveFormSubmission } from "./forms";
import { keepTypeVersion, valuesBeforeTypes, versionBeforeTypes } from "./type-undo";
import { dropCells, holdsValues, restoreRemovedValues } from "./removed-field-values";
import { withBlockedAnswers } from "./form-protection";
import { formConfigSchema } from "./form-settings";
import { cleanFormConfigTexts } from "./form-text";
import {
  bulkRows,
  databaseSnapshot,
  autoDatabaseSnapshot,
  validateCellPatch,
  validFilterCells,
  validateImportedCells,
  addImportedOptions,
  importNewFields,
  assertDates,
  assertNoNewTimes,
  assertEditableTitle,
} from "./database-operations";
import { versionHtml } from "./version-payload";
import { cleanNoTime, validZone, withoutNewTimes } from "./date-values";
import { cleanShowWithSubPages } from "./linked-sub-pages";
import { cleanMultiPerson, personCell, personIds } from "./person-values";
import { convertPersonValues } from "./person-values-server";
import { copiedPickerFilter } from "./relation-default-filter";
import { keepPickerFilters, readablePickerFilters } from "./relation-default-filter-server";
import { field, view } from "./database-schema";
import { publishPage, publicationSettings, protectPublication } from "./publication";
import { publicAppearanceSchema } from "./public-appearance";
import { publishSpace, spacePublication } from "./space-publication";
import { protectionChanges } from "./share-access";
import { adminResetTwoFactor } from "./two-factor";
import { manageShareLink, shareLinksFor } from "./share-links";
import { assertMayPublish } from "./public-sharing";
import { recordShareCommand, recordShares } from "./record-share";
import { creatableRelations, relatedForView, validateDatabaseRelations } from "./related-data";
import { configureRelation } from "./two-way-relations";
import { pairedFields, relationPairs, restoreRelationPairs } from "./relation-sync";
import { duplicatePageTree, withDeferredCopyPlacement } from "./page-tree";
import { copiesAhead, withCopiesAhead } from "./copy-ahead";
import { movePlaces } from "./move-places";
import { hasConnectedApps } from "./oauth";
import { privateSpaceOf, requireCopyBeside, requireTakeOut } from "./private-spaces";
import { PAGES_BULK_MAX } from "./bulk-limits";
import { applyStarterTemplate, starterTemplates } from "./starter-templates";
import { catalogFor } from "./template-catalogs";
import { templateKeys } from "./template-catalog";
import { catalogRows } from "./template-rows";
import { claimPageId, claimRowIds, claimSheetId } from "./client-ids";
import {
  requireRow,
  rowTemplates,
  selectedRowTemplate,
  replaceRowDocument,
  syncRowDocument,
  snapshotRow,
  restoreRow,
  saveRowTemplate,
  manageRowTemplate,
} from "./row-documents";
import { applyTemplate, fillNewRecord, prepareManualApply, rawTemplate, storeTemplateNames } from "./record-template-apply";
import { z } from "zod";
import * as Y from "yjs";
import { todayFavoriteIds, setTodayFavorite } from "./today-favorites";
import { all, one, run, id, transaction, transactionKeepingRefusals, audit, db, nowText, sql, lockMembership } from "./db";
import { convertFormattedValues } from "./formatted-text";
import { convertTypes } from "./type-conversion-server";
import { applyOptionConversions, prepareOptionConversions } from "./select-conversion-server";
import { applyOptionRenames } from "./option-renames-server";
import { optionRenamesSchema } from "./option-renames";
import { colorOptions, fillOptionColors, withOptionColors } from "./option-colors";
import { restoreVersionSettings } from "./database-version-settings";
import { securityEvent } from "./security-events";
import { noteDangerousHtml } from "./security-events";
import { deleteGroup, groupUsage, renameGroup, spaceAccess } from "./workspace-groups";
import { HttpError, acceptInvite, acceptPendingInvites, inviteToken, type Invite } from "./auth";
import { chosenInviteGroups } from "./invite-groups";
import { createInviteLink, inviteLinksEnabled, revokeInviteLink } from "./invite-links";
import { documentRevision } from "./document-revision";
import { upgradePageChips } from "./page-chip-upgrade";
import {
  applyDocumentUpdate,
  cleanHtml,
  htmlState,
  storedDocument,
  stateHtml,
  escaped,
} from "./document-server";
import { importDocument, importedDocument, type ImportFormat } from "./document-import";
import { assertDocumentFits } from "./document-limits";
import {
  isGuest,
  requireAdmin,
  requireMember,
  requirePage,
  spaceRole,
  pageRole,
  workspaceRoles,
  canJoinGroup,
  writableSpaceIds,
  requireCommentRight,
  assertSharingRight,
} from "./permissions";
import {
  createPage,
  databaseKinds,
} from "./seed";
import type {
  Identity,
  Page,
  Space,
  Database,
  Row,
  Field,
  View,
} from "./types";
const str = z.string().min(1).max(500),
  uuid = z.string().uuid();
export async function database(pid: string): Promise<Database> {
  const raw = await one<{
    page_id: string;
    fields: string;
    views: string;
    version: number;
    record_layout?: string;
    settings?: string;
  }>("SELECT * FROM databases WHERE page_id=?", pid);
  if (!raw) throw new HttpError(404, "Datenbank nicht gefunden.");
  const { record_layout, settings: _settings, ...rest } = raw;
  return {
    ...rest,
    fields: JSON.parse(raw.fields),
    views: JSON.parse(raw.views),
    recordLayout: parseRecordLayout(record_layout),
    settings: clientSettings(await databaseSettings(pid)),
  };
}
export async function rows(pid: string): Promise<Row[]> {
  return (await all<Row & { cells: string }>(
    "SELECT * FROM rows WHERE page_id=? ORDER BY position",
    pid,
  )).map((r) => ({ ...r, cells: JSON.parse(r.cells) }));
}
// Records visible on public pages and share links: private ones stay hidden.
// Cells of properties with a read rule are left out (lib/field-access.ts).
export async function publicRows(pid: string): Promise<Row[]> {
  const hidden = publicHiddenFieldIds((await database(pid)).fields);
  return (await rows(pid))
    .filter((r) => r.access !== "private")
    .map((r) => ({ ...r, cells: stripCells(r.cells, hidden) }));
}
// Of these records the titles, as publicRows() has them: for the links of a
// relation, without reading the other database as a whole.
export async function publicRowTitles(pid: string, ids: string[]): Promise<Map<string, unknown>> {
  if (!ids.length) return new Map();
  const { fields } = await database(pid);
  const hidden = publicHiddenFieldIds(fields);
  const found = await all<{ id: string; access: string; cells: string }>(`SELECT id,access,cells FROM rows WHERE page_id=? AND id IN (${ids.map(() => "?").join(",")})`, pid, ...ids);
  return new Map(found.filter((r) => r.access !== "private").map((r) => [r.id, fields[0] && stripCells(JSON.parse(r.cells), hidden)[fields[0].id]]));
}
// `agent`: the request's user agent – the mobile apps get no sponsor link
// (lib/about.ts).
// Settings → Speicher & KI (and its tile): what applies, where it comes from
// (the names of the person's own groups only), the instance's link for more
// and the person's storage per workspace they belong to. Administrators are
// not limited (lib/user-limits.ts): 0 = unlimited, the instance's largest
// upload, no sources.
async function myLimits(user: Identity, memberOf: { id: string; name: string }[]) {
  const settings = await instanceSettings();
  const usage = {
    moreUrl: settings.moreLimitsUrl || null,
    usedBytes: await userBytes(user.id),
    ownedWorkspaces: await ownedWorkspaces(user.id),
    byWorkspace: await bytesPerWorkspace(user.id, memberOf),
    // Transcription minutes this month (#817); null without a service.
    transcription: transcriptionEnabled() ? await transcriptionQuota(user) : null,
    // The media server for calls (lib/calls/route.ts): only shown where the instance has one.
    mediaServerConfigured: mediaServerConfigured(),
  };
  // The largest import (lib/importers/upload.ts, #855): the import page
  // refuses a larger file before uploading it.
  const imports = (uploadMb: number) => ({ importMb: importLimitMb(uploadMb), importMbFixed: importEnvMb() !== null });
  if (user.isAdmin)
    return { storageMb: 0, workspaces: 0, uploadMb: settings.maxUploadMb, transcriptionMinutes: 0, recordingMaxMinutes: MAX_RECORDING_MINUTES, liveTranscription: true, mediaServer: true, publicMinAgeDays: 0, publicDaily: 0, admin: true, groupNames: {}, ...imports(settings.maxUploadMb), ...usage };
  const { values, sources } = await userLimitDetails(user.id);
  const groups = Object.values(sources).flatMap((s) => [...(s.group ? [s.group] : []), ...(s.addons || []).map((a) => a.group)]);
  return { ...values, sources, groupNames: groups.length ? await limitGroupNames(groups) : {}, ...imports(values.uploadMb), ...usage };
}
// The person's files per workspace they are a member of (names they see
// anyway); everything else – other workspaces, stickers, fonts – is not
// listed. Only when files lie in more than one workspace.
async function bytesPerWorkspace(userId: string, memberOf: { id: string; name: string }[]) {
  const rows = await all<{ workspace_id: string | null; n: number | null }>(
    "SELECT p.workspace_id, SUM(f.size) n FROM (SELECT page_id,size,created_by FROM files UNION ALL SELECT f.page_id,v.size,v.created_by FROM file_versions v JOIN files f ON f.id=v.file_id) f JOIN pages p ON p.id=f.page_id WHERE f.created_by=? GROUP BY p.workspace_id",
    userId,
  );
  const names = new Map(memberOf.map((w) => [w.id, w.name]));
  const list = rows.filter((r) => r.workspace_id && names.has(r.workspace_id) && Number(r.n) > 0).map((r) => ({ id: r.workspace_id!, name: names.get(r.workspace_id!)!, bytes: Number(r.n) }));
  return list.length > 1 ? list.sort((a, b) => b.bytes - a.bytes) : [];
}
// `zone`: the browser's time zone (lib/person-day.ts, the cookie
// `flowplan-zone`), for the person's "today" of the task count.
export async function bootstrap(user: Identity, wid?: string, agent?: string | null, zone?: string | null) {
  if (!user.demo && !user.apiScope) await acceptPendingInvites(user.id);
  // In the person's own order (#991, lib/user-workspace-order.ts): the
  // workspace menu, its shortcuts and the apps list them so.
  const workspaces = await inWorkspaceOrder(user.id, (await all<{
    id: string;
    name: string;
    icon: string;
    role: string;
    guest: number;
    theme?: string | null;
    link_rules?: string | null;
    print_presets?: string | null;
    navigation?: string | null;
  }>(
    "SELECT w.*,m.role,EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=w.id AND g.user_id=m.user_id) guest FROM workspaces w JOIN members m ON m.workspace_id=w.id WHERE m.user_id=? ORDER BY w.created_at",
    user.id,
    // The look and the link rules come once, parsed, for the open
    // workspace (`look` and `linkRules` below).
  )).map(({ theme: _theme, link_rules: _rules, print_presets: _print, navigation: _navigation, ...w }) => w));
  const workspace = workspaces.find((w) => w.id === wid) || workspaces[0];
  if (!workspace) throw new HttpError(404, "Kein Arbeitsbereich.");
  const personDay = dayIn(zone);
  // Workflow pages are not for guests (#168).
  const guestHere = !!workspace.guest;
  // The roles of all pages at once (#383); pageRole() below and in the
  // parts of the answer takes them from there. The readable pages are kept
  // across requests while nothing changed them (lib/bootstrap-pages.ts).
  await workspaceRoles(user, workspace.id);
  const { pages, stored: storedPages, tag: pagesTag } = await sidebarPages(user, workspace.id, guestHere);
  const visibleSpaceIds = new Set(pages.map((p) => p.space_id));
  // Guests only see themselves; members see who is a guest.
  const { members, tag: membersTag } = await workspaceMembers(user, workspace.id, guestHere);
  // The workspace as a library and its hidden places (#564).
  const navigation = await workspaceNavigation(workspace.id);
  const shownTheme = await bootTheme(user.id, workspace.id);
  return withKeptParts({
    // The session's unlock key stays on the server (#950).
    user: { ...user, unlockKey: undefined },
    // Signs in with e-mail and password (and passkeys) rather than SSO.
    localAccount: await isLocalAccount(user.id),
    // Sign-in methods (#101): a local account may have removed its
    // password; whether an SSO identity is connected.
    hasPassword: !!(await one("SELECT 1 FROM local_accounts WHERE user_id=? AND password_hash<>''", user.id)),
    ssoLinked: !!(await one("SELECT 1 FROM user_identities WHERE user_id=?", user.id)),
    ldapAccount: await isLdapAccount(user.id),
    workspaces,
    workspace,
    // The workspace's look (#196, lib/workspace-theme.ts) and whether this
    // person chose Flowplan's own look or their own colours instead (#796:
    // lookChoice, plainLook, personalLook).
    look: await workspaceLook(workspace.id),
    // The theme that applies here (docs/specs/themes.md, lib/ui-theme.ts):
    // this person's choice over the workspace's default over Flowplan's.
    uiTheme: shownTheme,
    // The workspace's own logo and icon (#1127, lib/branding.ts): the
    // sidebar's mark and the browser tab while it is open.
    branding: await workspaceBrand(workspace.id),
    ...(await userLook(user.id)),
    // "Schriftart" (#512, lib/personal-font.ts): this person's typeface,
    // over the workspace's interface font.
    uiFont: await userFont(user.id),
    // "Textgröße" (#857, lib/text-size-pref.ts): how large this person
    // reads the text of pages, records and comments.
    textSize: await userTextSize(user.id),
    // "Symbole unten in der Seitenleiste" (#589, lib/sidebar-tools-pref.ts):
    // the symbols this person hid from the sidebar's bottom row.
    hiddenSidebarTools: await userHiddenSidebarTools(user.id),
    // Automatic links (#202, lib/auto-link.ts) for the editors.
    linkRules: await workspaceLinkRules(workspace.id),
    // "Menü bei Textauswahl" (#200, lib/text-menu-pref.ts).
    textMenu: await userTextMenu(user.id),
    // Print options (#215, lib/print-options.ts): the person's last choice
    // and own presets, the workspace's presets.
    print: await userPrintSettings(user.id),
    printPresets: await workspacePrintPresets(workspace.id),
    // "Seitensymbol" (#214, lib/page-icon-pref.ts).
    pageIcon: await userPageIcon(user.id),
    // "Symbol bei externen Links" (#217, lib/external-link-icon-pref.ts).
    externalLinkIcon: await userExternalLinkIcon(user.id),
    // Vocabularies (#1799, lib/vocabulary.ts): whether there is one this
    // person may read (else the app loads nothing), and their switch.
    vocabulary: await hasVocabulary(user, workspace.id),
    vocabularyMarks: await userVocabularyMarks(user.id),
    // The panels below pages and records (#1015, lib/discovery-panels.ts):
    // what applies, the person's own choice and the workspace's default.
    discoveryPanels: await discoveryPanelsBoot(user.id, workspace.id),
    // "Verwandte Seiten" / "Verlinkt von" folded below pages (#1201, lib/discovery-folds.ts).
    discoveryFolds: await userDiscoveryFolds(user.id),
    // How these lists show their entries (#2011, lib/discovery-lists.ts).
    discoveryLists: await userDiscoveryLists(user.id),
    // "`>` erzeugt" (#230, lib/quote-shortcut-pref.ts).
    quoteShortcut: await userQuoteShortcut(user.id),
    // "Google-Einbettungen immer laden" (#1095, lib/google-embeds-pref.ts).
    googleEmbedsAuto: await userGoogleEmbedsAuto(user.id),
    // "Nextcloud-Einbettungen immer laden" (#1274, lib/nextcloud-embeds-pref.ts).
    nextcloudEmbedsAuto: await userNextcloudEmbedsAuto(user.id),
    // "Formatierungsleiste" (#235, lib/toolbar-pref.ts).
    // Never chosen: the theme's switch formattingToolbar, else the account's
    // default (hidden for accounts created since 0.17.0).
    formattingToolbar: await userFormattingToolbar(user.id, themeToolbarDefault(shownTheme)),
    // "Formatierungsleiste anpassen" (#292, lib/toolbar-layout.ts).
    // The layout, the default it falls back to (the instance's, else the
    // built-in one) and whether it is the person's own.
    ...(await userToolbarLayoutState(user.id).then(({ layout, standard, custom }) => ({ toolbarLayout: layout, toolbarLayoutDefault: standard, toolbarLayoutCustom: custom }))),
    // "Animationen" (#260, lib/motion-pref.ts).
    motion: await userMotion(user.id),
    // "Ecken" (#1374, lib/corners-pref.ts).
    corners: await userCorners(user.id),
    // "App installieren" in the sidebar: how often it was closed (#1374, lib/install-hint.ts).
    installHint: await userInstallHint(user.id),
    // "Seiten in voller Breite anzeigen" (#257, lib/page-width-pref.ts).
    fullWidthPages: await userFullWidthPages(user.id),
    // "Textkommentare: am Rand / unter dem Dokument" (#387, lib/comment-margin-pref.ts).
    commentMargin: await userCommentMargin(user.id),
    // "Unterseiten-Liste" (#1283) and "Seitenkommentare" (#1282, lib/page-layout-prefs.ts).
    ...(await userPageLayout(user.id)),
    // "Erledigte Aufgaben durchstreichen" (#458, lib/done-strike-pref.ts).
    strikeDoneTasks: await userStrikeDoneTasks(user.id),
    // "Whiteboard-Fläche: folgt dem Farbschema / immer hell" (#399, lib/whiteboard-canvas-pref.ts).
    whiteboardCanvas: await userWhiteboardCanvas(user.id),
    // "Seiten öffnen: ganz / in der Mitte / daneben" (#859, lib/page-open-pref.ts).
    pageOpen: await userPageOpen(user.id),
    // "Seitenleiste mit Tabs" (#1082, lib/sidebar-tabs-pref.ts).
    sidebarTabs: await userSidebarTabs(user.id),
    // Which of those tabs show, in which order (#1082, lib/sidebar-tabs.ts).
    sidebarTabLayout: await userSidebarTabLayout(user.id),
    // "Seiten öffnen zum: Bearbeiten / Lesen" (#938, lib/page-mode.ts).
    pageMode: await userPageMode(user.id),
    // "Ton bei neuen Benachrichtigungen" (#401, lib/notification-sound.ts).
    notificationSound: await userNotificationSound(user.id),
    // "Ton beim Abhaken von Aufgaben" (#960, lib/task-done-sound.ts).
    taskDoneSound: await userTaskDoneSound(user.id),
    // "Uhrzeit": automatic, 24 or 12 hours (#986, lib/clock-pref.ts).
    clock: await userClock(user.id),
    // "Kalenderwochen" in the small calendars (#1904, lib/week-numbers-pref.ts).
    weekNumbers: await userWeekNumbers(user.id),
    // The device clock the server knows for the person (#1276): the page
    // reports its own once per session when it differs (PUT /api/me/device-clock).
    deviceHours24: await deviceClock(user.id),
    // … and the device's time zone (#1994), reported the same way.
    deviceZone: await deviceZone(user.id),
    // The due groups folded in My tasks (#961, lib/my-tasks-folded.ts).
    myTasksFolded: await userFoldedGroups(user.id),
    // The postpone options of My tasks (#1031, lib/postpone-options.ts).
    postponeOptions: await userPostponeOptions(user.id),
    // "Beim Öffnen auf dem Handy" (lib/start-screen.ts).
    startScreen: await userStartScreen(user.id),
    // "Neuigkeiten nach Updates" (#223, lib/user-update-notes.ts): the level
    // and, once after an update, the release notes to show.
    updateNotes: await userUpdateNotes(user),
    // The settings level (#294, lib/settings-level.ts).
    settingsLevel: await userSettingsLevel(user.id),
    // An app is connected (#1862, lib/oauth.ts): Settings shows where to
    // disconnect it at every level.
    ...((await hasConnectedApps(user)) ? { connectedApps: true } : {}),
    // The features the person switched off (#378, lib/feature-modules.ts).
    modules: await userFeatureModules(user.id, workspace.id),
    pages,
    // The records pages sit under (#231, lib/record-pages.ts): the sidebar
    // shows them in their database, the breadcrumb and the record its pages.
    recordParents: await recordParents(user, pages),
    pageCounts: await pageCounts(user, workspace.id, pages),
    // The person's capture inbox with its records still to sort (#940,
    // lib/inbox-sort.ts): "N ungeordnet" in the sidebar; null without one.
    captureInbox: await captureInboxBadge(user, workspace.id),
    // "Tage in der Seitenleiste" of journals that differ from the default.
    journalSidebar: await journalSidebarModes(workspace.id),
    // "Titel des Tages" of journals whose new days get another form than
    // the long one, and their custom patterns (#560, #571).
    ...(await journalDayTitleFormats(workspace.id).then(({ formats, patterns }) => ({ journalDayTitle: formats, journalDayTitleCustom: patterns }))),
    // Pages owned by me whose review date has passed (lib/page-review.ts).
    reviewsDue: reviewsDue(user, pages),
    // The workspace as a library (#564, lib/workspace-navigation.ts): every
    // space shown as one, its own choice in own_library; the sidebar's
    // places the workspace hides.
    navigation,
    // In the workspace's order (lib/space-order.ts).
    spaces: spacesAsShown(await visibleSpaces(user, workspace.id, visibleSpaceIds), navigation),
    trashedSpaces: await filterAsync(await all<Space>(
      `SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NOT NULL ORDER BY ${SPACE_ORDER}`,
      workspace.id,
    ), async (s) => await canManageSpace(user, s)),
    // Days pages stay in the trash (0 = until emptied; lib/trash.ts).
    trashDays: await trashDays(),
    managedSpaces: await filterAsync(await all<Space>(
      `SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL ORDER BY ${SPACE_ORDER}`,
      workspace.id,
    ), async (s) => await canManageSpace(user, s)),
    // "Bereich für neue Seiten" (#1889, lib/default-space.ts).
    defaultSpace: await defaultSpace(user, workspace.id),
    // The spaces the person may write in (lib/permissions.ts spaceRole):
    // a sub-space's menu and dragging offer only what is allowed (#909).
    writableSpaces: await writableSpaceIds(user, workspace.id, await all<Space>(
      "SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL",
      workspace.id,
    )),
    favorites: (await all<{ page_id: string }>(
      "SELECT page_id FROM favorites WHERE user_id=?",
      user.id,
    )).map((f) => f.page_id),
    // Journals with a "Heute" favourite (#537, lib/today-favorites.ts).
    todayFavorites: await todayFavoriteIds(user.id, pages),
    // The person's tab sets (#1961, lib/tab-sets-server.ts).
    tabSets: await tabSets(user, workspace.id, pages),
    // Own and shared collections, in the person's order (lib/collections.ts).
    collections: await listCollections(user, workspace.id),
    // Tags and property definitions, and the tags of the pages shown
    // (lib/page-properties-server.ts).
    taxonomy: await workspaceTaxonomy(user, workspace.id, pages),
    recentVisits: await recentVisits(user, workspace.id, 8),
    // "Meine Aufgaben": due today or overdue (`dueTasks`, the number shown),
    // of them overdue (`overdueTasks`), counted on `taskDay` – the person's
    // day (#1112, lib/person-day.ts) – and new (#208).
    taskDay: personDay,
    ...(await taskBadges(user, workspace.id, personDay, parseZone(zone)).then((b) => ({ dueTasks: b.due, overdueTasks: b.overdue, newTasks: b.fresh }))),
    notificationPrefs: await notificationPrefs(user),
    ...(user.isAdmin ? { incidentThreshold: await incidentThreshold(user.id) } : {}),
    weeklyDigest: await weeklyDigestPrefs(user),
    // Own keyboard shortcuts (lib/keymap.ts), only those that differ.
    ...(await userShortcuts(user).then((own) => ({ shortcuts: own.bindings, singleKeys: own.singleKeys }))),
    // What this person folded and unfolded in the sidebar (#97,
    // lib/sidebar-state.ts); null: nothing yet.
    sidebar: await sidebarState(user, workspace.id),
    // The start page of this workspace (lib/home-layout.ts).
    home: await homeLayout(user, workspace.id),
    instance: {
      name: (await instanceSettings()).name,
      announcement: (await instanceSettings()).announcement,
      // Banners to click away once (lib/instance-banners.ts).
      banners: await bannersFor(user),
      allowWorkspaceCreation:
        (await instanceSettings()).allowWorkspaceCreation || user.isAdmin,
      transcription: transcriptionEnabled() && !user.demo,
      // The draw.io editor (DRAWIO_URL or the shipped copy, lib/drawio.ts); null when the
      // address set is not usable, or while draw.io is switched off for the
      // instance (#386): diagrams stay as pictures, the editor does not open.
      drawio: (await moduleOffIn("drawio", workspace.id)) ? null : drawioServerConfig(),
      mail: !!mailConfig(),
      // The mail client (docs/specs/mail.md, lib/mail-client-config.ts):
      // the relay's address, "KI für Mail", the public OAuth client ids and
      // the limits; left out while it is off or not for this account.
      ...(await mailClientBoot(user).then((mailClient) => (mailClient ? { mailClient } : {}))),
      // Invitation links (#320): for the configurator of a new workspace.
      inviteLinks: await inviteLinksEnabled(),
      // Google Drive and Docs as click-to-load embeds (#1095, lib/embed-providers.ts).
      googleEmbeds: (await instanceSettings()).googleEmbeds,
      // "Show on a display" (#1479): only for members, in the browser.
      ...((await presentDisplays(user, workspace.id)) ? { presentDisplays: true } : {}),
      // Settings → Offline & devices: displays of one's own (#1516).
      ...((await ownDisplays(user)) ? { ownDisplays: true } : {}),
      // The Nextcloud servers whose share links become embeds (#1274, lib/nextcloud.ts).
      nextcloudServers: (await instanceSettings()).nextcloudServers,
      // Which office files the instance's office server opens (#1664,
      // lib/office-server.ts); left out without one.
      ...(await officeOffer().then((office) => (office ? { office } : {}))),
      // Folders over WebDAV (#1663): without it its settings are not there.
      ...((await instanceSettings()).webdav && !user.demo ? { webdav: true } : {}),
      legal: legalLinks(),
      // The marketplace's origin and this version (lib/marketplace-config.ts); null: off.
      marketplace: (await moduleOffIn("marketplace", workspace.id)) ? null : await marketplaceConfig(),
      // Settings → Über Flowplan; a newer release for administrators.
      // `diagnostics`: the backend part of "Für Bug-Report kopieren" (#630,
      // lib/diagnostics.ts), with the instance details for administrators.
      about: { ...aboutInfo(agent), diagnostics: await backendDiagnostics(user), ...(user.isAdmin ? { update: await knownUpdate().catch(() => null) } : {}) },
      // Where the Feedback entries lead (#846, lib/feedback-target.ts).
      feedback: await feedbackFor(user),
    },
    // What applies to me: limits with my usage, and my fixed language.
    myLimits: await myLimits(user, workspaces),
    language: await fixedLanguage(user.id),
    // Marked for deletion because the address is unconfirmed (#436): the
    // notice after signing in, with the day.
    pendingDeletion: user.demo || user.apiScope ? null : await pendingDeletionOf(user.id),
    // New accounts see the introduction once (components/onboarding.tsx).
    onboarding: !user.demo && !(await one<{ onboarded_at: number | null }>("SELECT onboarded_at FROM users WHERE id=?", user.id))?.onboarded_at,
    // The checklist "Erste Schritte" after the introduction (null: none)
    // and the person's "Beispielbereich" (lib/getting-started.ts,
    // lib/sample-space.ts).
    gettingStarted: await gettingStarted(user, workspace.id),
    sampleSpace: user.demo ? null : await sampleSpaceOf(user, workspace.id),
    // Favourite records of readable databases in this workspace.
    favoriteRows: (await filterAsync(await all<Page & { row_id: string; row_icon: string | null; cells: string; fields: string }>(
      `SELECT p.*,r.id row_id,r.icon row_icon,r.cells,d.fields FROM row_favorites f
       JOIN rows r ON r.id=f.row_id JOIN pages p ON p.id=f.page_id
       JOIN databases d ON d.page_id=p.id
       WHERE f.user_id=? AND p.workspace_id=? AND p.deleted_at IS NULL`,
      user.id,
      workspace.id,
    ), async (p) => await pageRole(user, p)).then((list) =>
      mapAsync(list, async (p) => ({
        pageId: p.id,
        rowId: p.row_id,
        // The record's own icon (the sidebar shows the file icon without one).
        icon: p.row_icon || "",
        title: (await recordTitle(JSON.parse(p.fields), JSON.parse(p.cells), undefined, { reader: user })) || "Ohne Titel",
      })))),
    members,
    // Behind a journal PIN not entered: only that the journal is locked.
    // The newest 100 (older ones: GET /api/notifications/inbox) and
    // how many are unread in all, for the badges.
    ...(await (async () => {
      const { notifications, more } = await inboxNotifications(user);
      return { notifications, notificationsMore: more, notificationsUnread: await unreadNotifications(user.id) };
    })()),
    // Which AI features work here, with which provider, and which pages the
    // AI may not read (lib/ai). Never keys or addresses beyond the host.
    ai: await aiStatus(user, workspace.id, pages, { workspaceId: workspace.id, pages: storedPages }),
  }, { pages: pagesTag, members: membersTag });
}
// What a page's template holds (template.save, template.content #461):
// its content, appearance, tags and property values as this person sees
// them.
async function pageTemplatePayload(user: Identity, p: Page): Promise<string> {
  // Workflows start from the gallery's templates (lib/workflows/templates.ts)
  // or an export (lib/workflows/portable.ts), not from saved page templates.
  if (p.kind === "workflow") throw new HttpError(409, "Workflow-Seiten lassen sich noch nicht als Vorlage speichern.");
  // A template holds texts and records, not files (#1658).
  if (p.kind === "folder") throw new HttpError(409, "Ordner lassen sich nicht als Vorlage speichern. Dupliziere den Ordner, um seinen Inhalt mitzunehmen.");
  return templateFlowlets(
    p.kind === "database"
      ? JSON.stringify({
          appearance: pageAppearance(p),
          database: await (async () => {
            // Of the settings only the card mapping (flashcards §8.4) and that
            // it is a vocabulary (#1799).
            const { settings, ...rest } = await database(p.id);
            // Not the spaces it applies in (#1879).
            moveVocabularySpaces(settings?.vocabulary);
            return { ...rest, fields: await readablePickerFilters(user, await ruledFields(user, p, rest.fields)), ...(settings?.study || settings?.vocabulary ? { settings: { ...(settings.study ? { study: settings.study } : {}), ...(settings.vocabulary ? { vocabulary: settings.vocabulary } : {}) } } : {}) };
          })(),
          // Only the records this person sees go into the template.
          rows: await visibleRows(user, p, await rows(p.id)),
          ...(await databaseTemplateExtras(user, p)),
          // Tags and property values (lib/page-properties-server.ts).
          meta: await portableMeta(p.id),
        })
      : JSON.stringify({
          appearance: pageAppearance(p),
          html:
            (await one<{ html: string }>(
              "SELECT html FROM documents WHERE page_id=?",
              p.id,
            ))?.html || "",
          // Notebooks: their sheets' paper and handwriting.
          ...(p.kind === "notebook" ? { notebook: await notebookArchive(p.id) } : {}),
          meta: await portableMeta(p.id),
        })
  );
}
// `renew`: an opening (not a refresh) – it keeps the space of a protected
// page unlocked for another 15 minutes (#950).
// `rows` (databases): the app's records – "slim" (lib/row-delta.ts), with
// `rowsSince` only what changed since that cursor; "window": above the
// threshold none at all, the view loads them in windows (lib/row-window.ts);
// "none": only the page, the role and the properties, for a dialog that
// offers them. Without it, every visible record in the API's shape.
// `relatedSince`: the tags of the related databases the tab has
// (lib/related-data.ts); the records of those unchanged are left out.
// `haveText`: the document generation whose text the tab has already, as its
// editor does (components/page-text.ts): that text is left out.
export type PageRowsOptions = { rows?: "slim" | "window" | "none"; rowsSince?: string; relatedSince?: string[]; haveText?: string };
export async function pageData(user: Identity, pid: string, options: { presence?: boolean; renew?: boolean } & PageRowsOptions = {}) {
  const data = await pageContent(user, pid, options);
  // Tags and property values (#70); none behind a journal PIN or for
  // encrypted pages.
  if ((data as { locked?: unknown }).locked) return data;
  // Open behind its space's protection (#950): opening it keeps the space
  // unlocked for another 15 minutes; the page shows "Sperren".
  const protection = await openProtection(user, data.page, options.renew === true);
  // Inside a journal with a PIN: until when it stays unlocked.
  const pin = await journalUnlock(user, data.page);
  const shielded = { ...(protection ? { protection } : {}), ...(pin ? { journalUnlock: pin } : {}) };
  if ("rowsOmitted" in data) return { ...data, ...shielded };
  // Whether this person folds the properties of the records (#186), per
  // kind of device, so a record opens in the right state without a jump.
  // Likewise "Verwandte Seiten" below them (null: never chosen, folded).
  const records =
    "database" in data && data.database
      ? {
          recordPropertiesCollapsed: await recordPropertiesCollapsed(user, data.page.id),
          recordRelatedCollapsed: await recordRelatedCollapsed(user, data.page.id),
          // The records this person folded in the feed views (#981).
          feedFolds: await feedFolds(user, data.page.id),
          // This person's own filters on top of the views' (#1347).
          personalFilters: await personalFilters(user, data.page.id),
          // The view this person had open last (null: none yet).
          lastView: await lastView(user, data.page.id),
        }
      : {};
  const properties = await pageMetaFor(user, data.page);
  // A draft of a saved page template (#461): which one, for its bar.
  const draft = data.page.template_draft ? { templateDraft: await templateDraftInfo(user, data.page) } : {};
  // Whether this person collapsed the bar (#83; null: the default applies),
  // so the bar opens in the right state without a jump.
  return properties ? { ...data, ...records, ...draft, ...shielded, properties, propertiesCollapsed: await propertiesCollapsed(user, data.page.id) } : { ...data, ...records, ...draft, ...shielded };
}
async function journalLockInfo(user: Identity, journal: Page) {
  return {
    journalId: journal.id,
    // The lock screen's heading and icon, and how many boxes the PIN has.
    title: journal.title,
    icon: journal.icon,
    digits: await journalPinDigits(journal.id),
    canReset: await mayResetJournalLock(user, journal),
    passkey: await journalLockPasskey(user, journal),
    appUnlock: await journalAppUnlock(user, journal),
  };
}
// A database without its records (`rows=none`): its properties as the person
// may read them.
async function databaseSchemaData(user: Identity, p: Page, role: Awaited<ReturnType<typeof pageRole>>) {
  const data = await database(p.id);
  return {
    page: p,
    role,
    comments: [],
    database: await readableDatabase(user, p, data),
    readOnlyFields: await readOnlyFieldIds(user, p, data.fields),
    rowsOmitted: true as const,
  };
}
async function pageContent(user: Identity, pid: string, options: { presence?: boolean } & PageRowsOptions = {}) {
  const p = await requirePage(user, pid);
  const role = await pageRole(user, p);
  // Behind a journal PIN: only what the lock screen needs.
  // Any page below the journal shows the lock screen of that journal.
  // A protected page (#950) shows the lock screen of its space: the
  // password, or a passkey of the person.
  const lock = await pageLock(user, p);
  const lockedBy = lock?.id;
  if (lock && lockedBy)
    return {
      page: p,
      role,
      // Owners of the workspace may reset the PIN from the lock screen;
      // whoever set it may unlock with their passkey.
      locked: lock.protectedSpace
        ? { journalId: "", protected: await protectedLockInfo(user, lock.protectedSpace) }
        : await journalLockInfo(user, (await one<Page>("SELECT * FROM pages WHERE id=?", lockedBy))!),
      comments: [],
      snapshots: [],
      present: [],
      backlinks: [],
      images: [],
      shareLinks: [],
      html: "",
      state: null,
      generation: "1",
    };
  // End-to-end encrypted: the content comes as ciphertext through its own
  // log (lib/e2ee-server.ts); here only what the page shell needs.
  if (await isEncryptedPage(p)) return { ...(await encryptedPageData(user, p)) };
  // (Not part of this function's type, like the app's other answers below.)
  if (options.rows === "none" && p.kind === "database") return (await databaseSchemaData(user, p, role)) as never;
  // Pages and records whose text links here, as the person chose to see them (#2011).
  const backlinks = await textBacklinks(user, p, undefined, undefined, { filter: await discoveryFilter(user, p) });
  const hidden = p.kind === "database" ? (await hiddenRowIds(user, p)) : new Set();
  // Formatted comments (#450) as this person sees them: page mentions with
  // the titles they may read, missing files marked (lib/comment-extras.ts).
  const presentComment = commentPresenter(user, p.workspace_id);
  // "Kommentare nach dem Absenden nicht mehr änderbar" (#1090,
  // lib/comment-lock.ts): a record comment of such a database is `locked`,
  // `removable` for the workspace's owners; a removed one shows only who
  // removed it and when.
  const locking = p.kind === "database" && commentsLockedBy(await databaseSettings(pid));
  let remover: boolean | undefined;
  const guestReader = await isGuest(user, p.workspace_id);
  let reactions: Awaited<ReturnType<typeof pageCommentReactions>> | undefined;
  // Replies to requesters and their answers (#1093, lib/requester-mail.ts):
  // `kind`, an answer's sender (`external.from`, null once cleared) and,
  // when quoted history was stripped, the whole mail (`external.original`).
  // Both are always locked. Answers have no author: the name is the sender.
  const comments = await mapAsync((await all<{ id: string; row_id: string | null; author_id: string | null; body: string; rich_body: string | null; removed_by: string | null; removed_at: string | null; locked_at: string | null; kind: string | null; external_from: string | null; mail_original: string | null; import_author: string | null; internal: number | null; system: number | null }>(
    `SELECT c.id,c.page_id,c.row_id,c.author_id,c.body,c.rich_body,c.resolved,c.created_at,COALESCE(u.name,c.external_from,'') name,c.version,c.edited_at,c.removed_by,c.removed_at,c.locked_at,c.kind,c.external_from,c.mail_original,c.import_author,c.internal,c.system FROM comments c LEFT JOIN users u ON u.id=c.author_id WHERE page_id=? AND (u.id IS NOT NULL OR c.kind='external_answer')
     UNION ALL SELECT id,page_id,row_id,NULL author_id,body,NULL rich_body,resolved,created_at,name || ' (Gast)' name,1 version,NULL edited_at,NULL removed_by,NULL removed_at,NULL locked_at,NULL kind,NULL external_from,NULL mail_original,NULL import_author,NULL internal,NULL system FROM shared_comments WHERE page_id=? ORDER BY created_at`,
    pid,
    pid,
  ))
    .filter((c) => !c.row_id || !hidden.has(c.row_id))
    // Internal notes of a ticket import (#1285): only for the team, never
    // for the workspace's guests.
    .filter((c) => Number(c.internal) !== 1 || !guestReader), async ({ rich_body, removed_by, removed_at, locked_at, kind, external_from, mail_original, import_author, internal, system, ...c }) => {
      const external = kind === "external_reply" || kind === "external_answer";
      const locked = external || (!!c.author_id && (!!locked_at || (locking && !!c.row_id)));
      // An imported comment (#1263): its original author's name, shown as
      // "Name (importiert)"; `name` stays the member who imported it.
      const extra = {
        ...(external
          ? { kind, ...(kind === "external_answer" ? { external: { from: external_from, ...(mail_original && !removed_at ? { original: mail_original } : {}) } } : {}) }
          : {}),
        ...(import_author ? { importedAuthor: import_author } : {}),
        // Notes of a ticket import (#1285): "Intern", or a system line.
        ...(Number(internal) === 1 ? { internal: true } : {}),
        ...(Number(system) === 1 ? { system: true } : {}),
      };
      if (locked && !removed_at) remover ??= await mayRemoveComments(user, p.workspace_id);
      if (removed_at) return { ...c, ...extra, body: "", content: null, reactions: [], removed: { by: removed_by || "", at: removed_at }, ...(locked ? { locked: true } : {}) };
      reactions ??= await pageCommentReactions(user, pid);
      return {
        ...c,
        ...extra,
        ...(await presentComment(rich_body ? richCommentSchema.parse(JSON.parse(rich_body)) : null, c.body)),
        reactions: reactions.get(c.id) || [],
        ...(locked ? { locked: true, ...(remover ? { removable: true } : {}) } : {}),
      };
    });
  const snapshots = await all(
    "SELECT id,title,created_at,kind FROM snapshots WHERE page_id=? ORDER BY created_at DESC,seq DESC LIMIT 50",
    pid,
  );
  // Who else has the page open (lib/page-presence.ts: in memory, #383).
  const present = await pagePresence(pid, Date.now(), user.id);
  if (options.presence !== false) await notePresence(pid, user.id);
  if (p.kind === "database") {
    const data = await database(pid);
    // This database's own rows are already in rows (the client adds them);
    // of related databases only what the view needs (#383).
    const { ownRows, ...relations } = await relatedForView(user, p, options.rows ? { tags: { cursorOf: (page) => rowsCursor(user, page), known: new Set(options.relatedSince) } } : {});
    // Each record carries the viewer's role; hidden ones are left out.
    // `content` stays: saving a record document keeps the text there as
    // well, and API callers (and the browser specs) read it. The app's
    // records are slim, a delta or a window (lib/row-delta.ts).
    // (Typed as the API's answer: the app's answer only goes out as JSON.)
    const records = options.rows
      ? ((await appRows(user, p, role, { rows: options.rows as "slim" | "window", rowsSince: options.rowsSince, ownRows, hidden: hidden as Set<string> }, () => rows(pid))) as unknown as { rows: Awaited<ReturnType<typeof presentRows<Row>>> })
      : { rows: await presentRows(user, p, await rows(pid)) };
    return {
      page: p,
      images: await pageImages(pid),
      files: await pageFiles(pid, await hiddenFileIds(user, p)),
      publication: await publicationSettings(pid),
      shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
      role,
      comments,
      snapshots,
      present,
      backlinks,
      // Properties hidden from this person are left out (lib/field-access.ts).
      database: await readableDatabase(user, p, data),
      // Visible properties this person may not change.
      readOnlyFields: await readOnlyFieldIds(user, p, data.fields),
      relationPairs: await relationPairs(pid),
      // The workflows its buttons start (#2087), for the property's settings.
      ...(role !== "viewer" && data.fields.some((f) => f.type === "button") ? { buttonWorkflows: await buttonWorkflowNames(user, p, await visibleFields(user, p, data.fields)) } : {}),
      ...records,
      rowTemplates: await rowTemplates(pid),
      // Groups for record permissions.
      groups:
        role === "viewer"
          ? []
          : (await all<{ id: string; name: string }>(
              "SELECT id,name FROM groups WHERE workspace_id=? ORDER BY name",
              p.workspace_id,
            )),
      reminders: await listDateReminders(user, pid),
      ...relations,
      // Related databases in which this person may create a record from the
      // relation picker (#1517).
      relatedCreate: await creatableRelations(user, p, await visibleFields(user, p, data.fields)),
      form: await withBlockedAnswers(await formSettings(pid), role),
      // Contacts databases: records kept by the LDAP directory (lib/contacts.ts).
      contacts: await contactsPageData(pid),
      // Device calendars: records the phone's or Mac's calendar keeps (lib/device-calendar-records.ts).
      deviceCalendar: await deviceCalendarPageData(pid),
    };
  }
  if (p.kind === "dashboard")
    return {
      page: p,
      images: await pageImages(pid),
      publication: await publicationSettings(pid),
      shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
      role,
      comments,
      snapshots,
      present,
      backlinks,
      dashboard: await dashboardData(user, p, role),
      html: "",
    };
  // Workflow pages (#168): their state, draft and check (lib/workflows/store.ts);
  // never for guests, never shared or published.
  if (p.kind === "workflow")
    return {
      page: p,
      images: [],
      publication: null,
      shareLinks: [],
      role,
      comments,
      snapshots,
      present,
      backlinks,
      workflow: await workflowState(user, pid),
      html: "",
    };
  // Folders (#1658): their files come a window at a time from
  // GET /api/pages/<id>/folder (lib/folders.ts).
  if (p.kind === "folder")
    return {
      page: p,
      images: await pageImages(pid),
      publication: await publicationSettings(pid),
      shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
      role,
      comments,
      snapshots,
      present,
      backlinks,
      folder: { revision: await folderRevision(p) },
      html: "",
    };
  if (p.kind === "notebook")
    return {
      page: p,
      images: await pageImages(pid),
      publication: await publicationSettings(pid),
      shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
      role,
      comments,
      snapshots,
      present,
      backlinks,
      notebook: await notebookData(user, p),
      html: "",
    };
  if (p.kind === "whiteboard")
    return {
      page: p,
      images: await pageImages(pid),
      publication: await publicationSettings(pid),
      shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
      role,
      comments,
      snapshots,
      present,
      backlinks,
      whiteboard: await whiteboardData(p),
      // Texts on the board, for search and previews.
      html: await labelsFor(user, String((await one("SELECT html FROM documents WHERE page_id=?", pid))?.html || "")),
    };
  let doc = await one<{ state: Uint8Array | null; html: string; generation: string }>(
    "SELECT * FROM documents WHERE page_id=?",
    pid,
  );
  // Page links stored as link marks become chips (#466, lib/page-chip-upgrade.ts).
  if (doc?.state && await upgradePageChips(pid, null, doc.html))
    doc = await one<{ state: Uint8Array | null; html: string; generation: string }>("SELECT * FROM documents WHERE page_id=?", pid);
  if (doc && !doc.state) {
    const state = htmlState(doc.html);
    await run(
      "UPDATE documents SET state=? WHERE page_id=? AND state IS NULL",
      state,
      pid,
    );
    doc = await one<{ state: Uint8Array | null; html: string; generation: string }>(
      "SELECT * FROM documents WHERE page_id=?",
      pid,
    );
  }
  const textLeftOut = !!doc?.state && options.haveText === String(doc.generation);
  return {
    page: p,
    images: await pageImages(pid),
    publication: await publicationSettings(pid),
    shareLinks: role === "viewer" ? [] : (await shareLinksFor(user, pid)),
    role,
    comments,
    snapshots,
    present,
    backlinks,
    ...(textLeftOut ? { textLeftOut } : {}),
    ...(p.kind === "journal"
      ? {
          journal: {
            days: await journalDaysShown(user, p),
            settings: (({ icsUrl, ...rest }) =>
              role === "viewer" ? rest : { ...rest, icsUrl })(
              await journalSettings(p.id),
            ),
          },
        }
      : {}),
    ...(p.synced ? { syncedUsage: await syncedUsage(user, p) } : {}),
    ...(p.journal_date && await journalOf(p)
      ? {
          journalDay: {
            journalId: p.parent_id,
            date: p.journal_date,
            trackers: (await journalSettings(p.parent_id!)).trackers,
            options: (await journalSettings(p.parent_id!)).options,
            entry: await dayEntry(p.id),
          },
        }
      : {}),
    state: doc?.state && !textLeftOut ? Buffer.from(doc.state).toString("base64") : null,
    // With the link titles this person may read; the editor takes from here
    // which ones it may show (components/page-link-icons-store.tsx).
    html: textLeftOut ? "" : await labelsFor(user, doc?.html || ""),
    generation: doc?.generation || "1",
  };
}
// A journal's days with the page properties its list shows (#2015).
async function journalDaysShown(user: Identity, journal: Page) {
  const days = await journalDayDetails(user, journal.id);
  const properties = await journalDayProperties(user, journal, (await journalSettings(journal.id)).options.listProperties);
  return properties.size ? days.map((day) => (properties.has(day.id) ? { ...day, properties: properties.get(day.id) } : day)) : days;
}
// Where page.move (and page.moveCheck) puts a page.
async function moveDestination(user: Identity, p: Page, b: Record<string, unknown>) {
  const placement = z
    .enum(["before", "after", "inside"])
    .parse(b.placement || "inside");
  const target = b.targetId
    ? (await requirePage(user, uuid.parse(b.targetId), true))
    : null;
  const parent = target
    ? placement === "inside"
      ? target.id
      : target.parent_id
    : b.parentId
      ? uuid.parse(b.parentId)
      : null;
  const destinationParent = parent
    ? (await requirePage(user, parent, true))
    : null;
  // Not into a journal (or below one) behind a PIN the person has not entered.
  if (destinationParent) await requireUnlocked(user, destinationParent);
  // Below a record of the destination database (#231): asked for with
  // `parentRowId` (inside), or next to a page that sits below one.
  const parentRow: string | null =
    target && placement !== "inside"
      ? (target.parent_row_id ?? null)
      : b.parentRowId
        ? uuid.parse(b.parentRowId)
        : null;
  if (parentRow) {
    if (!destinationParent) throw new HttpError(400, "Ungültiges Verschieben.");
    await requireRecordParent(user, destinationParent, parentRow);
  }
  const sid: string =
    destinationParent?.space_id ||
    target?.space_id ||
    (b.spaceId ? uuid.parse(b.spaceId) : p.space_id);
  const destination = await one<Space>("SELECT * FROM spaces WHERE id=?", sid);
  if (destination) await requireTakeOut(user, p.space_id, destination);
  return { placement, target, parent, parentRow, destinationParent, sid, destination };
}
async function descendants(pid: string): Promise<string[]> {
  return (await all<{ id: string }>(
    "WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id) SELECT id FROM tree",
    pid,
  )).map((p) => p.id);
}
// The pages above a page, nearest first.
async function pageAncestors(pid: string): Promise<string[]> {
  return (await all<{ id: string }>(
    "WITH RECURSIVE up(id,depth) AS (SELECT parent_id,1 FROM pages WHERE id=? AND parent_id IS NOT NULL UNION ALL SELECT p.parent_id,u.depth+1 FROM pages p JOIN up u ON p.id=u.id WHERE p.parent_id IS NOT NULL AND u.depth<100) SELECT id FROM up ORDER BY depth",
    pid,
  )).map((p) => p.id);
}
// Snapshot images whose file was removed meanwhile are dropped, not restored.
async function restorableImage(
  pageId: string,
  value: unknown,
  validate: (pageId: string, value: string) => void | Promise<void>,
) {
  const parsed = pageIconSchema.safeParse(value);
  if (!parsed.success || !parsed.data) return "";
  try {
    await validate(pageId, parsed.data);
    return parsed.data;
  } catch {
    return "";
  }
}
// The commands that change the caller's own settings (#945): profile.*
// (but the reads), the notification settings, the own shortcuts, tab sets and
// the own start page with its notes (#1651: copied on one device, pasted on another). Their
// other tabs and apps hear of it over the live channel
// (lib/workspace-live.ts profileChanged) and load the bootstrap again.
const OWN_SETTINGS_READS = new Set(["profile.toolbarLayoutState"]);
const OWN_SETTINGS = new Set(["shortcuts.save", "notification.prefs", "notification.reset", "notification.email", "notification.weekly", "home.save", "home.reset", "home.note", "home.config", "tabSet.create", "tabSet.update", "tabSet.delete"]);
export const changesOwnSettings = (action: string) => (action.startsWith("profile.") && !OWN_SETTINGS_READS.has(action)) || OWN_SETTINGS.has(action);
const GIT_EXPORT_ENDS = new Set([
  "space.gitExport",
  "space.delete",
  "space.purge",
  "trash.empty",
  "workspace.delete",
  "workspace.leave",
  "member.role",
  "member.guest",
  "account.delete",
  "admin.deleteUser",
  "admin.mergeUsers",
]);
export async function command(
  user: Identity,
  input: unknown,
  withinTransaction = false,
  // An Idempotency-Key, reserved and answered in the action's transaction
  // (lib/idempotency.ts idempotencyHook).
  keyed?: TransactionHook,
  // Inside another command's transaction (withinTransaction): its work for
  // after the commit goes to the outer command's list instead of running
  // before the commit (lib/workspace-setup.ts).
  deferred?: (() => unknown)[],
): Promise<unknown> {
  // Time per action and the CPU of live sync for the monitoring
  // (lib/metrics.ts, lib/server-metrics.ts): two counters, no I/O.
  const action = typeof (input as { action?: unknown })?.action === "string" ? (input as { action: string }).action : "";
  const started = performance.now();
  const area = LIVE_ACTIONS.has(action) ? shiftArea("api", "live") : null;
  // The command a failing request ran, for the error details (lib/request-context.ts).
  if (action) noteRequestAction(action);
  let failed = false,
    upstream = false;
  try {
    // Permission lookups are remembered until the next write (lib/read-memo.ts).
    return await withReadMemo(async () => await runCommand(user, input, withinTransaction, keyed, deferred));
  } catch (error) {
    failed = !(error instanceof HttpError) || error.status >= 500;
    // A failing third-party service is not the command's error (#514).
    upstream = error instanceof HttpError && !!error.upstream;
    throw error;
  } finally {
    area?.();
    if (action) noteCommand(action, performance.now() - started, failed && !upstream);
    if (action && !failed) signalCommand(user, action, input);
  }
}
// What a command changed, for the workspace's live signal
// (lib/workspace-live.ts): its page – tabs that have it open fetch it
// again – and, for the notification commands, the person's notifications.
// Changes of the tree and the permissions are found by their versions.
// Typing and drawing (LIVE_ACTIONS) have their own channels – but for
// a record's text. Tabs fetch a page at most every 5 s (components/
// use-workspace-signals.ts), so typing does not refetch it per keystroke.
function signalCommand(user: Identity, action: string, input: unknown) {
  // A record's text shows in its database too (previews, feeds); a
  // document's own text reaches its editors live.
  if ((LIVE_ACTIONS.has(action) && action !== "row.document.sync") || action === "presence") return;
  // Text comment threads reach the open editors themselves (threadsChanged).
  if (action.startsWith("thread.")) return;
  const pageId = (input as { pageId?: unknown }).pageId;
  if (typeof pageId === "string") pagesChanged([pageId]);
  if (action.startsWith("notification.")) notificationsChanged([user.id]);
}
// "Jetzt prüfen" (lib/update-check.ts): administrators only; asks GitHub
// now, at most once a minute per instance; the hint with this
// administrator's "Später".
async function updateCheckNow(user: Identity) {
  requireAdmin(user);
  const checked = await checkUpdateNow();
  return { ...checked, update: await updateHintFor(user.id, checked.update) };
}
const LIVE_ACTIONS = new Set(["document.sync", "row.document.sync", "whiteboard.sync", "e2ee.append"]);
async function runCommand(
  user: Identity,
  input: unknown,
  withinTransaction: boolean,
  keyed: TransactionHook | undefined,
  deferred?: (() => unknown)[],
): Promise<unknown> {
  const base = z.object({ action: str }).passthrough().parse(input);
  const action = base.action;
  const b = base as Record<string, unknown>;
  // Read tokens only read; tokens never administer the instance.
  if (user.apiScope === "read")
    throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  // Emergency access (lib/emergency-access.ts), the inactivity message
  // (lib/dead-man-switch.ts) and protected pages (#950) are for the
  // signed-in person only.
  if (
    user.apiScope &&
    (action.startsWith("admin.") || action.startsWith("token.") || action.startsWith("ai.") || action.startsWith("emergency.") || action.startsWith("deadman.") || action.startsWith("protection.") || action.startsWith("webdav."))
  )
    throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (user.demo && !demoAllows(action, b))
    throw new HttpError(
      403,
      "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.",
    );
  // Features switched off for the instance (#386, lib/instance-modules.ts):
  // their commands are refused, whoever sends them. Switched off for a
  // workspace (#836, lib/workspace-modules.ts): nothing new of them there.
  await refuseOffCommand(action);
  await refuseWorkspaceOffCommand(action, b);
  // Fitting FSRS parameters takes up to half a minute (#344): never inside
  // a transaction – it reads, and stores its result in one of its own.
  if (action === "study.optimize" && !withinTransaction) return await studyOptimize(user, b);
  // "Jetzt prüfen" asks GitHub (up to 5 s): never inside a transaction.
  if (action === "admin.updateCheck" && !withinTransaction) return await updateCheckNow(user);
  // "Bei dieser Datei immer zulassen" (#425): the file's hash is read from
  // disk before the transaction, not inside it.
  const htmlHash = action === "profile.htmlScripts" && b.allow === true && !withinTransaction ? await htmlScriptsHash(user, b) : undefined;
  // An imported text is converted before the transaction (#383): a long
  // one in a worker thread, and the database is not held meanwhile.
  const preImported = action === "page.import" && !withinTransaction ? await pageImportConversion(user, b) : undefined;
  // Who could take over a team's booking (#1656): their calendars are asked
  // before the transaction, never inside it.
  const freeForBooking = action === "appointments.host" && !withinTransaction ? await askHandover(user, b) : undefined;
  // A calendar by iCal link (#1924): the other server is asked before the
  // transaction, never inside it.
  const newIcal = action === "icalCalendar.add" && !withinTransaction ? await readNewIcal(user, b) : undefined;
  const pid = () => uuid.parse(b.pageId);
  const wid = () => uuid.parse(b.workspaceId);
  const write = async () => {
    const p = await requirePage(user, pid(), true);
    await requireUnlocked(user, p);
    // Changing a protected page counts as activity: its space stays
    // unlocked for another 15 minutes (#950).
    await renewWhileEditing(user, p);
    // page.update checks itself: taking the write protection off goes through.
    // A duplicate leaves the original as it is; the copy may be edited (#1934).
    if (p.locked && !["page.update", "page.snapshot", "page.duplicate"].includes(action))
      throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
    // A page whose kind is switched off for the instance (#386) is kept
    // read-only: renaming, moving, deleting and versions stay.
    if (!["page.update", "page.move", "page.delete", "page.snapshot"].includes(action)) await requireModule(pageModule(p));
    return p;
  };
  // Work that must only happen once the transaction is committed.
  const afterCommit: (() => unknown)[] = [];
  // A page shared with a person (page.share, an approved request): the
  // invitation or the e-mail goes out once committed.
  // `mailed` says whether one does (not without SMTP): the dialog then
  // offers the invitation's link instead (pageShares, `inviteToken`).
  const sharedWithMail = (shared: Awaited<ReturnType<typeof sharePage>>) => {
    if (shared.status === "invited") {
      const { mail, send, ...rest } = shared;
      const mailed = send && !!mailConfig();
      if (mailed)
        afterCommit.push(async () => {
          if (await queueInviteMail(mail)) void dispatchMail();
        });
      return { ...rest, mailed };
    }
    if (shared.mailed) afterCommit.push(() => void dispatchMail());
    return shared;
  };
  // Workflow events of a move, once the page is in its new place.
  const afterMove: (() => Promise<unknown>)[] = [];
  const execute = async () => {
    let result: unknown = { ok: true };
    // A live sync that changed nothing – a board or document only opened –
    // is no edit (#1562).
    let edited = true;
    // Pages of encrypted spaces: only what works without plaintext.
    await guardEncryptedCommand(action, b);
    switch (action) {
      case "e2ee.identity.setup":
      case "e2ee.identity.update":
      case "e2ee.identity.reset":
      case "e2ee.member.add":
      case "e2ee.member.remove":
      case "e2ee.rotate":
      case "e2ee.append":
      case "e2ee.compact":
      case "e2ee.title":
      case "e2ee.file.meta":
      case "e2ee.file.move":
        result = await e2eeCommand(user, action, b, afterCommit);
        break;
      // Emergency access for trusted contacts (#281).
      case "emergency.designate":
      case "emergency.accept":
      case "emergency.leave":
      case "emergency.remove":
      case "emergency.request":
      case "emergency.cancel":
      case "emergency.deny":
      case "emergency.revoke":
      case "emergency.keys":
        result = await emergencyCommand(user, action, b);
        break;
      // Inactivity message per workspace ("dead man's switch", #282).
      case "deadman.save":
      case "deadman.remove":
      case "deadman.checkin":
      case "deadman.preview":
        result = await deadmanCommand(user, action, b);
        break;
      case "workspace.create":
        if (!(await instanceSettings()).allowWorkspaceCreation && !user.isAdmin)
          throw new HttpError(
            403,
            "Neue Arbeitsbereiche erstellen auf dieser Instanz nur Admins.",
          );
        await assertMayCreateWorkspace(user);
        // With the configurator's settings (lib/workspace-setup.ts): checked
        // before anything is made, applied in this transaction – a failing
        // step takes the new workspace back with it.
        if (b.setup !== undefined && b.setup !== null) {
          const setup = workspaceSetupSchema.parse(b.setup);
          const name = str.parse(b.name);
          const made = await applyWorkspaceSetup(
            {
              create: () => createWorkspaceInner(user.id, name),
              firstSpace: async (workspaceId) => (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", workspaceId))!.id,
              run: (body) => command(user, body, true, undefined, afterCommit),
            },
            setup,
          );
          await audit(user.id, "workspace.setup", made.id, setupSummary(setup));
          result = made;
          break;
        }
        result = { id: await createWorkspaceInner(user.id, str.parse(b.name)) };
        break;
      case "admin.settings": {
        requireAdmin(user);
        const previous = await instanceSettings();
        // Starter content (#381): only a space this administrator may read,
        // recorded as chosen by them.
        // The feedback form (#846): only an enabled form view this
        // administrator can read.
        result = await saveInstanceSettings(await feedbackSettingsInput(user, await starterSettingsInput(user, b.settings)));
        await instanceSettingsChanged(user, previous, result as Awaited<ReturnType<typeof instanceSettings>>);
        break;
      }
      // "Später" on the update hint (lib/update-check.ts): this administrator
      // puts off this version; a newer one shows again.
      // Branding (#1127, lib/branding.ts): the instance's logo, icon, app
      // name and sign-in look, and the domain branding profiles.
      case "admin.branding":
        result = await adminBrandingView(user);
        break;
      case "admin.branding.save":
        result = await saveBranding(user, { brandingId: b.brandingId, settings: b.settings });
        break;
      case "admin.branding.remove":
        result = await removeBrandingAsset(user, { brandingId: b.brandingId ?? "instance", slot: b.slot });
        break;
      case "admin.branding.profile.create":
        result = await createBrandingProfile(user, { host: b.host, name: b.name });
        break;
      case "admin.branding.profile.delete":
        result = await deleteBrandingProfile(user, { brandingId: b.brandingId });
        break;
      case "admin.updateLater":
        requireAdmin(user);
        result = await putOffUpdate(user.id, b.version);
        break;
      // "Jetzt prüfen" (lib/update-check.ts); normally answered before the
      // transaction (above), here only within a batch.
      case "admin.updateCheck":
        result = await updateCheckNow(user);
        break;
      // AI (lib/ai): administration, own settings, what the AI may read.
      case "admin.ai":
        result = await saveInstanceAi(user, b);
        break;
      // The instance's other saved providers (#1912, lib/ai/saved-providers.ts).
      case "admin.aiProvider.save":
        result = await saveSavedProvider(user, "instance", b);
        break;
      case "admin.aiProvider.use":
        result = await switchProvider(user, "instance", b);
        break;
      case "admin.aiProvider.delete":
        result = await deleteSavedProvider(user, "instance", b);
        break;
      // The Pexels or Pixabay key of the image library (#831, #1128, lib/image-library.ts).
      case "admin.imageLibrary":
        result = await saveImageLibraryKey(user, b);
        break;
      case "admin.aiUser":
        result = await setUserAiPolicy(user, b);
        break;
      // AI quotas (#382, lib/ai/quota.ts): settings and limits.
      case "admin.aiQuotas":
        result = await saveQuotaConfig(user, b);
        break;
      // The model and the limits of one person, group or role (lib/ai/admin-rule.ts).
      case "admin.aiRule":
        result = await saveAiRule(user, b);
        break;
      case "ai.settings":
        result = await saveUserAiPrefs(user, b);
        break;
      case "ai.provider":
        result = await saveUserAiProvider(user, b);
        break;
      // The person's other saved providers (#1912).
      case "ai.provider.save":
        result = await saveSavedProvider(user, "user", b);
        break;
      case "ai.provider.use":
        result = await switchProvider(user, "user", b);
        break;
      case "ai.provider.delete":
        result = await deleteSavedProvider(user, "user", b);
        break;
      case "ai.rule":
        result = await setAiRule(user, b);
        break;
      case "ai.block":
        result = await setAiBlock(user, b);
        break;
      case "profile.onboarded":
        await run("UPDATE users SET onboarded_at=? WHERE id=?", Date.now(), user.id);
        result = { ok: true };
        break;
      // The checklist "Erste Schritte" (lib/getting-started.ts).
      case "gettingStarted.start":
      case "gettingStarted.mark":
      case "gettingStarted.hide":
        result = await gettingStartedCommand(user, action, b);
        break;
      // The "Beispielbereich" of the introduction (lib/sample-space.ts).
      case "sample.create":
      case "sample.remove":
        result = await sampleSpaceCommand(user, action, b);
        break;
      case "notification.reset":
        result = await resetNotificationPrefs(user);
        break;
      case "notification.email":
        result = await setEmailForAll(user, b.email);
        break;
      // The weekly digest e-mail (lib/weekly-digest.ts).
      case "notification.weekly":
        result = await setWeeklyDigest(user, b);
        break;
      // Own keyboard shortcuts (lib/user-shortcuts.ts).
      case "shortcuts.save":
        result = await saveShortcuts(user, b);
        break;
      // The personal start page (lib/home-layout.ts).
      case "home.save":
        result = await saveHomeLayout(user, b);
        break;
      case "home.reset":
        result = await resetHomeLayout(user, b);
        break;
      case "home.note":
        result = await saveHomeNote(user, b);
        break;
      case "home.config":
        result = await saveHomeConfig(user, b);
        break;
      case "home.default":
        result = await setTeamDefault(user, b);
        break;
      // Tab sets (#1961, lib/tab-sets-server.ts).
      case "tabSet.create":
        result = await createTabSet(user, b);
        break;
      case "tabSet.update":
        await updateTabSet(user, b);
        break;
      case "tabSet.delete":
        await deleteTabSet(user, b);
        break;
      // Flowplan's own look instead of the workspaces' (#196).
      case "profile.plainLook":
        result = await setPlainLook(user, b.plain);
        break;
      // This person's own accent and background in every workspace (#796).
      case "profile.personalLook":
        result = await setPersonalLook(user, b.look, b.patch);
        break;
      // The typeface this person reads Flowplan in (#512, lib/personal-font.ts).
      case "profile.font":
        result = await setUserFont(user, b.font);
        break;
      // How large this person reads pages, records and comments (#857, lib/text-size-pref.ts).
      case "profile.textSize":
        result = await setUserTextSize(user, b.textSize);
        break;
      // The symbols hidden from the sidebar's bottom row (#589, lib/sidebar-tools-pref.ts).
      case "profile.sidebarTools":
        result = await setUserHiddenSidebarTools(user, b);
        break;
      // The text menu on selecting text (#200, lib/text-menu-pref.ts).
      case "profile.textMenu":
        result = await setUserTextMenu(user, b.textMenu);
        break;
      // Where the page icon sits in the page header (#214, lib/page-icon-pref.ts).
      case "profile.pageIcon":
        result = await setUserPageIcon(user, b.pageIcon);
        break;
      // The arrow after links to the web (#217, lib/external-link-icon-pref.ts).
      case "profile.externalLinkIcon":
        result = await setUserExternalLinkIcon(user, b.externalLinkIcon);
        break;
      // The marks of vocabulary terms (#1799, lib/vocabulary.ts).
      case "profile.vocabularyMarks":
        result = await setUserVocabularyMarks(user, b.vocabularyMarks);
        break;
      // The panels below pages and records, null for the workspace's
      // default (#1015, lib/discovery-panels.ts).
      case "profile.discoveryPanels":
        result = await setUserDiscoveryPanels(user, b.discoveryPanels);
        break;
      // "Verwandte Seiten" or "Verlinkt von" folded below every page (#1201,
      // lib/discovery-folds.ts).
      case "profile.discoveryFold":
        result = await setUserDiscoveryFold(user, b);
        break;
      // What these lists leave out and how they show the rest (#2011, lib/discovery-lists.ts).
      case "profile.discoveryLists":
        result = await setUserDiscoveryLists(user, b.discoveryLists);
        break;
      // What "> " typed at the start of a line creates (#230,
      // lib/quote-shortcut-pref.ts).
      case "profile.quoteShortcut":
        result = await setUserQuoteShortcut(user, b.quoteShortcut);
        break;
      // Google embeds load without their card first (#1095, lib/google-embeds-pref.ts).
      case "profile.googleEmbedsAuto":
        result = await setUserGoogleEmbedsAuto(user, b.googleEmbedsAuto);
        break;
      // Nextcloud embeds load without their card first (#1274, lib/nextcloud-embeds-pref.ts).
      case "profile.nextcloudEmbedsAuto":
        result = await setUserNextcloudEmbedsAuto(user, b.nextcloudEmbedsAuto);
        break;
      // The fixed formatting toolbar shown or hidden (#235, lib/toolbar-pref.ts).
      case "profile.formattingToolbar":
        result = await setUserFormattingToolbar(user, b.formattingToolbar);
        break;
      // The toolbar's buttons chosen, ordered and grouped (#292,
      // lib/toolbar-layout.ts); null resets.
      case "profile.toolbarLayout":
        result = await setUserToolbarLayout(user, b.toolbarLayout, b.base);
        break;
      // The layout as it applies now (#945): a client refused with 409 (its
      // change made on an older layout) loads it to make the change again.
      case "profile.toolbarLayoutState": {
        const state = await userToolbarLayoutState(user.id);
        result = { toolbarLayout: state.layout, standard: state.standard, custom: state.custom };
        break;
      }
      // "Animationen": normal, reduced or off (#260, lib/motion-pref.ts).
      case "profile.motion":
        result = await setUserMotion(user, b.motion);
        break;
      // "Ecken": sharp, medium or round (#1374, lib/corners-pref.ts).
      case "profile.corners":
        result = await setUserCorners(user, b.corners);
        break;
      // "App installieren" closed, off for good or on again (#1374, lib/install-hint.ts).
      case "profile.installHint":
        result = await setUserInstallHint(user, b.installHint);
        break;
      // Every page at full width for the caller (#257, lib/page-width-pref.ts).
      case "profile.fullWidthPages":
        result = await setUserFullWidthPages(user, b.fullWidthPages);
        break;
      // Text comments in the margin or below the document (#387, lib/comment-margin-pref.ts).
      case "profile.commentMargin":
        result = await setUserCommentMargin(user, b.commentMargin);
        break;
      // The automatic sub-page list: all, only the unlinked or hidden (#1283, lib/page-layout-prefs.ts).
      case "profile.subpageList":
        result = await setUserSubpageList(user, b.subpageList);
        break;
      // The page's comments in the panel on the right or above the text (#1282, lib/page-layout-prefs.ts).
      case "profile.pageComments":
        result = await setUserPageComments(user, b.pageComments);
        break;
      // Done tasks struck through or only ticked (#458, lib/done-strike-pref.ts).
      case "profile.strikeDoneTasks":
        result = await setUserStrikeDoneTasks(user, b.strikeDoneTasks);
        break;
      // The whiteboard canvas dark in dark mode or always light (#399, lib/whiteboard-canvas-pref.ts).
      case "profile.whiteboardCanvas":
        result = await setUserWhiteboardCanvas(user, b.whiteboardCanvas);
        break;
      // How clicks in overviews, database views and the search open pages (#859, lib/page-open-pref.ts).
      case "profile.pageOpen":
        result = await setUserPageOpen(user, b.pageOpen);
        break;
      // Tabs in the sidebar or one stacked list (#1082, lib/sidebar-tabs-pref.ts).
      case "profile.sidebarTabs":
        result = await setUserSidebarTabs(user, b.sidebarTabs);
        break;
      // Which sidebar tabs show and their order (#1082, lib/sidebar-tabs.ts).
      case "profile.sidebarTabLayout":
        result = await setUserSidebarTabLayout(user, b.sidebarTabLayout);
        break;
      // The own order of the workspaces (#991, lib/user-workspace-order.ts).
      case "profile.workspaceOrder":
        result = await setWorkspaceOrder(user, b);
        break;
      // Whether documents and records open for editing or reading (#938, lib/page-mode.ts).
      case "profile.pageMode":
        result = await setUserPageMode(user, b.pageMode);
        break;
      // The sound for new notifications in the open app, or none (#401, lib/notification-sound.ts).
      case "profile.notificationSound":
        result = await setUserNotificationSound(user, b.notificationSound);
        break;
      // A chime when ticking a task off in My tasks and the task widget, or none (#960, lib/task-done-sound.ts).
      // "Uhrzeit": automatic, 24 or 12 hours (#986, lib/clock-pref.ts).
      case "profile.clock":
        result = await setUserClock(user, b.clock);
        break;
      // "Kalenderwochen": the week numbers in the small calendars (#1904, lib/week-numbers-pref.ts).
      case "profile.weekNumbers":
        result = await setUserWeekNumbers(user, b.weekNumbers);
        break;
      // "Aufgaben verschieben": the options of "Verschieben nach …" in My tasks (#1031, lib/postpone-options.ts).
      case "profile.postponeOptions":
        result = await setUserPostponeOptions(user, b.postponeOptions);
        break;
      case "profile.taskDoneSound":
        result = await setUserTaskDoneSound(user, b.taskDoneSound);
        break;
      // The space new pages start in (#1889, lib/default-space.ts).
      case "profile.defaultSpace":
        result = await setDefaultSpace(user, wid(), b.spaceId ? uuid.parse(b.spaceId) : null);
        break;
      // What a phone opens with (lib/start-screen.ts).
      case "profile.startScreen":
        result = await setUserStartScreen(user, b.startScreen);
        break;
      // "Neuigkeiten nach Updates" and the dialog closed (#223,
      // lib/user-update-notes.ts).
      case "profile.updateNotes":
        result = await setUserUpdateNotes(user, { level: b.level, seen: b.seen });
        break;
      // The settings level: Einsteiger, Normal or Experte (#294,
      // lib/settings-level.ts).
      case "profile.settingsLevel":
        result = await setUserSettingsLevel(user, b.level);
        break;
      // Features switched off for a calmer interface, null for the
      // instance's default (#378, lib/feature-modules.ts).
      case "profile.modules":
        result = await setUserFeatureModules(user, b);
        break;
      // Building blocks switched off for a workspace by its owners (#836,
      // lib/workspace-modules.ts).
      case "workspace.modules":
        result = await setWorkspaceModules(user, b);
        // Every member's tabs take the new list with the bootstrap (#945).
        afterCommit.push(() => treeChanged(wid()));
        break;
      // The panels below pages and records for members without a choice
      // of their own (#1015, lib/discovery-panels-server.ts), owners only.
      case "workspace.discoveryPanels":
        result = await setWorkspaceDiscoveryPanels(user, wid(), b.discoveryPanels);
        // Every member's tabs take it with the bootstrap.
        afterCommit.push(() => treeChanged(wid()));
        break;
      // What exists of each block, for "Du hast 3 Stapel – trotzdem
      // ausblenden?" (#836, lib/feature-content.ts): own, a workspace's
      // (owners) or the instance's (administrators).
      case "features.counts":
        result = await featureContentCounts(user, b);
        break;
      // "Bei dieser Datei immer zulassen" in the HTML viewer (#425,
      // lib/html-scripts-trust.ts): a file's scripts remembered or
      // forgotten, or every remembered file forgotten.
      case "profile.htmlScripts":
        result = await setHtmlScripts(user, b, htmlHash);
        break;
      case "profile.htmlScriptsClear":
        result = await clearHtmlScripts(user);
        break;
      // "Was ist neu": the latest release notes up to the running version.
      case "releaseNotes.list":
        result = recentReleaseNotes({ limit: b.limit });
        break;
      // A workspace's look: read by its members (the settings list every
      // uploaded face), changed by its owners (lib/workspace-fonts.ts).
      case "workspace.look":
        await requireMember(user, wid());
        result = await workspaceLook(wid(), true);
        break;
      case "workspace.theme":
        result = await saveWorkspaceTheme(user, wid(), b.theme);
        break;
      // Themes (docs/specs/themes.md, lib/ui-themes-server.ts): the list,
      // saving and deleting (the instance's: administrators, a workspace's:
      // owners, one's own), a person's choice and the workspace's default.
      case "theme.list":
        result = await themesView(user, wid());
        break;
      case "theme.save":
        result = await saveTheme(user, { id: b.id, scope: b.scope, workspaceId: wid(), theme: b.theme });
        break;
      case "theme.delete":
        result = await deleteTheme(user, b.id);
        break;
      case "theme.choose":
        result = await chooseTheme(user, b.themeId, wid());
        break;
      case "workspace.uiTheme":
        result = await setWorkspaceTheme(user, wid(), b.themeId);
        break;
      // The workspace's own logo and icon (#1127, lib/branding.ts): members
      // read them, owners remove them (uploads: POST /api/branding/upload).
      case "workspace.branding":
        result = await workspaceBrandingView(user, wid());
        break;
      case "workspace.branding.remove":
        result = await removeBrandingAsset(user, { workspaceId: wid(), slot: b.slot });
        break;
      // Automatic link rules (#202): owners replace the list.
      case "workspace.linkRules":
        result = await saveWorkspaceLinkRules(user, wid(), b.rules);
        break;
      // Print presets (#215): owners replace the workspace's list; everyone
      // keeps their last choice and their own presets.
      case "workspace.printPresets":
        result = await saveWorkspacePrintPresets(user, wid(), { presets: b.presets, defaultId: b.defaultId });
        break;
      // PDF templates (#1206, lib/pdf-templates.ts): the workspace's and a
      // database's; owners and the database's editors change them.
      case "pdfTemplate.list":
        result = { templates: await listPdfTemplates(user, { workspaceId: b.workspaceId, databaseId: b.databaseId, full: b.full === true }), starter: starterSource() };
        break;
      case "pdfTemplate.get":
        // Ids as plain strings: String() of a deeply nested array overflows the stack.
        if (typeof b.id !== "string" || (b.databaseId != null && typeof b.databaseId !== "string")) throw new HttpError(400, "Ungültige Anfrage.");
        result = await usablePdfTemplate(user, b.id, b.databaseId || undefined);
        break;
      case "pdfTemplate.save":
        result = await savePdfTemplate(user, b.template);
        break;
      case "pdfTemplate.delete":
        result = await deletePdfTemplate(user, { id: b.id });
        break;
      case "profile.print":
        result = await setUserPrintSettings(user, { options: b.options, presets: b.presets });
        break;
      case "workspace.font.rename":
        result = await renameWorkspaceFont(user, wid(), b.fontId, b.name);
        break;
      case "workspace.font.delete":
        result = await deleteWorkspaceFont(user, wid(), b.fontId);
        break;
      case "profile.language":
        result = { language: await setFixedLanguage(user.id, b.language) };
        break;
      case "account.deletePlan":
        result = await ownDeletionPlan(user);
        break;
      case "account.delete":
        result = await deleteOwnAccount(user, b);
        break;
      case "admin.deletePlan":
        requireAdmin(user);
        result = await deletionPlan(z.uuid().parse(b.userId));
        break;
      case "admin.deleteUser":
        requireAdmin(user);
        result = await deleteAccount(user, z.uuid().parse(b.userId));
        break;
      // Two accounts of one person (#101, lib/account-merge.ts): the
      // preview, then the merge in this transaction.
      case "admin.mergePlan":
        requireAdmin(user);
        result = await mergePreview(user, z.uuid().parse(b.sourceId), z.uuid().parse(b.targetId));
        break;
      case "admin.mergeUsers": {
        requireAdmin(user);
        const merged = await mergeAccounts(user, z.uuid().parse(b.sourceId), z.uuid().parse(b.targetId));
        afterCommit.push(...merged.publish);
        result = merged.preview;
        break;
      }
      case "admin.confirmEmail":
        requireAdmin(user);
        await adminConfirmEmail(user, z.uuid().parse(b.userId), contentLocale());
        break;
      case "admin.userLimits":
        requireAdmin(user);
        result = await setUserLimits(z.uuid().parse(b.userId), b.limits);
        break;
      // Directory groups by hand (#451, lib/directory-groups.ts): a
      // person's groups, a group's members, adding and removing.
      case "admin.directoryGroups":
        requireAdmin(user);
        result = { groups: await personDirectoryGroups(z.uuid().parse(b.userId)), ...(await directoryGroupNames()) };
        break;
      case "admin.directoryGroupMembers":
        requireAdmin(user);
        result = await directoryGroupMembers(b.name);
        break;
      case "admin.directoryGroupAdd":
        requireAdmin(user);
        result = await addToDirectoryGroup(user.id, z.uuid().parse(b.userId), b.name);
        break;
      case "admin.directoryGroupRemove":
        requireAdmin(user);
        result = await removeFromDirectoryGroup(user.id, z.uuid().parse(b.userId), b.name);
        break;
      // Limits per group (lib/user-limits.ts): one workspace or directory group.
      case "admin.groupLimits":
        requireAdmin(user);
        result = await setGroupLimits(user.id, b);
        break;
      // Export / import of the limits and AI settings as one file (lib/limits-file.ts).
      case "admin.limitsExport":
        result = await exportLimitsFile(user);
        break;
      case "admin.limitsImport":
        result = await importLimitsFile(user, { file: b.file, dryRun: b.dryRun });
        break;
      // The instance settings file (#447, lib/settings-file.ts): instance,
      // AI and limits in one file, without secrets.
      case "admin.settingsExport":
        result = await exportSettingsFile(user);
        break;
      case "admin.settingsImport":
        result = await importSettingsFile(user, { file: b.file, dryRun: b.dryRun });
        break;
      // "Neuigkeiten nach Updates" of a person (#223): a level or null for
      // the instance's default (lib/user-update-notes.ts).
      // The settings level of a person (#294): a level or null for the
      // instance's default (lib/user-settings-level.ts).
      case "admin.settingsLevel": {
        requireAdmin(user);
        result = await adminSetSettingsLevel(b);
        securityEvent("admin.user", { actorId: user.id, detail: `settings level ${(result as { level: string | null }).level ?? "default"} ${b.userId}` });
        break;
      }
      // A person back on the instance's default features, or everyone
      // (#378, lib/user-feature-modules.ts); both in the activity log.
      case "admin.modules":
        requireAdmin(user);
        result = await adminResetFeatureModules(b);
        break;
      case "admin.modulesApplyAll":
        requireAdmin(user);
        result = await applyModulesToAll();
        break;
      // Chat (#951) switched on in every workspace at once; owners can
      // switch it off again. In the activity log.
      case "admin.chatOnAll": {
        requireAdmin(user);
        const { hiddenModulesOf } = await import("./feature-modules");
        let changed = 0;
        for (const w of await all<{ id: string; modules_on: string | null; modules_off: string | null }>("SELECT id,modules_on,modules_off FROM workspaces")) {
          const on = hiddenModulesOf(w.modules_on);
          if (on.includes("chat")) continue;
          await run("UPDATE workspaces SET modules_on=?,modules_off=? WHERE id=?", JSON.stringify([...on, "chat"]), JSON.stringify(hiddenModulesOf(w.modules_off).filter((m) => m !== "chat")), w.id);
          changed++;
        }
        await audit(user.id, "admin.chatOnAll", "instance", String(changed));
        result = { changed };
        break;
      }
      case "admin.updateNotes": {
        requireAdmin(user);
        result = await adminSetUpdateNotes(b);
        securityEvent("admin.user", { actorId: user.id, detail: `update notes ${(result as { level: string | null }).level ?? "default"} ${b.userId}` });
        break;
      }
      case "workspace.update": {
        await requireMember(user, wid(), "owner");
        if (b.name !== undefined)
          await run(
            "UPDATE workspaces SET name=? WHERE id=?",
            str.parse(b.name),
            wid(),
          );
        if (b.icon !== undefined) {
          const icon = validWorkspaceIcon(b.icon);
          if (icon === null)
            throw new HttpError(
              400,
              "Als Symbol sind ein Emoji, ein Bibliothekssymbol oder ein Bild (PNG, JPEG, WebP bis 100 KB) möglich.",
            );
          await run("UPDATE workspaces SET icon=? WHERE id=?", icon, wid());
        }
        // "Arbeitsbereich als Bibliothek" and the hidden places (#564).
        if (b.library !== undefined || b.hidden !== undefined)
          result = { ok: true, navigation: await saveWorkspaceNavigation(user, wid(), { library: b.library, hidden: b.hidden }) };
        break;
      }
      case "workspace.delete":
      case "workspace.leave":
        result = await manageWorkspace(user, b);
        break;
      case "space.delete":
      case "space.restore":
      case "space.purge":
        result = await manageSpace(user, b);
        break;
      case "page.import": {
        await requireMember(user, wid(), "editor");
        const sid = uuid.parse(b.spaceId),
          space = await one<Space>(
            "SELECT * FROM spaces WHERE id=? AND workspace_id=?",
            sid,
            wid(),
          );
        if (
          !space ||
          !["owner", "editor"].includes(await spaceRole(user, space) || "")
        )
          throw new HttpError(403, "Kein Zugriff");
        const content = z.string().max(2_000_000).parse(b.content);
        const title = str.parse(b.title);
        // Markdown: tags and properties of the frontmatter (#70); a
        // frontmatter with nothing else is not repeated in the text.
        const front = b.format === "markdown" ? splitFrontmatter(content) : null;
        const frontMeta = front
          ? (await frontmatterMeta(front.data, wid(), await memberByName(wid()), { createDefinitions: await canManageScope(user, wid(), sid), spaceId: sid, reader: user }))
          : null;
        const frontTaken =
          !!front &&
          Object.keys(front.data).length > 0 &&
          Object.keys(front.data).every((key) => frontMeta!.consumed.includes(key) || ["aliases", "alias"].includes(key.trim().toLowerCase()));
        if (b.format === "html") noteDangerousHtml(content, { actorId: user.id, detail: "page import" });
        // Converted before the page is made (a text beyond the limits of
        // lib/document-limits.ts leaves nothing behind), a long one in a
        // worker thread.
        const text = b.format === "markdown" && frontTaken ? front!.body : content;
        const converted = preImported?.text === text ? preImported.converted : importedDocument(pageImportFormat(b.format), text);
        const np = await createPage(wid(), sid, user.id, title);
        if (front && frontMeta) {
          await applyPortableMeta(user, { id: np, workspace_id: wid(), space_id: sid }, frontMeta.meta, { createDefinitions: await canManageScope(user, wid(), sid) });
          const aliases = frontmatterAliases(front.data);
          if (aliases.length) await run("UPDATE pages SET aliases=? WHERE id=?", storedAliases(aliases), np);
        }
        await run(
          "UPDATE documents SET html=?,state=? WHERE page_id=?",
          converted.html,
          converted.state,
          np,
        );
        // Tasks in the imported text appear under "Meine Aufgaben".
        await indexPageTasks(np);
        result = { id: np };
        break;
      }
      case "workspace.import": {
        await requireMember(user, wid(), "editor");
        const sid = uuid.parse(b.spaceId),
          space = await one<Space>(
            "SELECT * FROM spaces WHERE id=? AND workspace_id=?",
            sid,
            wid(),
          );
        if (
          !space ||
          !["owner", "editor"].includes(await spaceRole(user, space) || "")
        )
          throw new HttpError(403, "Kein Zugriff");
        const backup = z
          .object({
            format: z.literal("flowplan-1"),
            // Look and link rules (#196, #202): exports from before have
            // none; checked like the ZIP archive's further down.
            workspace: z.object({ theme: z.unknown().optional(), linkRules: z.unknown().optional(), printPresets: z.unknown().optional(), navigation: z.unknown().optional() }).optional(),
            pages: z
              .array(
                z.object({
                  id: str,
                  parent_id: z.string().nullable(),
                  title: str,
                  kind: z.enum(["document", "database"]),
                  data: z.unknown(),
                }),
              )
              .max(500),
          })
          .parse(b.backup);
        const mapped = new Map<string, string>();
        for (const p of backup.pages) {
          if (mapped.has(p.id)) throw new HttpError(400, "Doppelte Seiten-ID");
          const np = await createPage(wid(), sid, user.id, p.title, p.kind);
          mapped.set(p.id, np);
        }
        const rowIds = new Map<string, string>();
        for (const page of backup.pages)
          if (page.kind === "database") {
            const { rows } = z
              .object({
                rows: z
                  .array(z.object({ id: z.string().optional() }))
                  .max(MAX_ARCHIVE_ROWS),
              })
              .parse(page.data);
            for (const [index, row] of rows.entries()) {
              const key = row.id || `${page.id}:row:${index}`;
              if (rowIds.has(key))
                throw new HttpError(400, "Doppelte Eintrags-ID");
              rowIds.set(key, id());
            }
          }
        const rewriteHtml = (html: string) =>
          cleanHtml(html, (tagName, attribs) => {
            const attrs = remapLinkedAttributes(
              { ...attribs },
              mapped,
              rowIds,
              (source) => {
                const p = backup.pages.find(
                  (p) => p.id === source && p.kind === "database",
                );
                if (!p) return;
                const data = z
                  .object({
                    database: z.object({ fields: z.array(field) }),
                    rows: z.array(z.object({ id: z.string().optional() })),
                  })
                  .parse(p.data);
                return {
                  fields: data.database.fields,
                  rows: data.rows.flatMap((r) => (r.id ? [{ id: r.id }] : [])),
                };
              },
            );
            remapFlowletBindings(attrs, mapped);
            remapLibraryNav(attrs, mapped);
            remapRecordValue(attrs, mapped, rowIds);
            if (attrs.href) {
              // Page links and block links (#88) to copied pages.
              const match = /^\/?#page=([^&]+)((?:&block=[\w-]{1,64})?)$/.exec(attrs.href);
              if (match && mapped.has(match[1]))
                attrs.href = `/#page=${mapped.get(match[1])}${match[2]}`;
            }
            return { tagName, attribs: attrs };
          });
        for (const p of backup.pages) {
          const np = mapped.get(p.id)!;
          if (p.parent_id && mapped.has(p.parent_id)) {
            let parent = p.parent_id;
            const seen = new Set([p.id]);
            while (parent) {
              if (seen.has(parent))
                throw new HttpError(400, "Zyklischer Seitenbaum");
              seen.add(parent);
              parent =
                backup.pages.find((x) => x.id === parent)?.parent_id || "";
            }
            await run(
              "UPDATE pages SET parent_id=? WHERE id=?",
              mapped.get(p.parent_id)!,
              np,
            );
          }
          if (p.kind === "document") {
            const doc = z
              .object({ html: z.string().max(2_000_000) })
              .parse(p.data);
            assertDocumentFits(doc.html);
            const stored = storedDocument(rewriteHtml(doc.html));
            await run(
              "UPDATE documents SET html=?,state=? WHERE page_id=?",
              stored.html,
              stored.state,
              np,
            );
          } else {
            const d = z
              .object({
                database: z.object({
                  fields: z.array(field).min(1).max(80),
                  views: z.array(view).min(1).max(30),
                  // The record layout (#449), read leniently: exports
                  // from before have none.
                  recordLayout: z.unknown().optional(),
                }),
                rows: z
                  .array(
                    z.object({
                      id: z.string().optional(),
                      cells: z.record(z.string(), z.unknown()),
                      content: z.string().optional(),
                    }),
                  )
                  .max(MAX_ARCHIVE_ROWS),
              })
              .parse(p.data);
            const fields = copiedRequiredRules(
              d.database.fields.map((f) => copiedPickerFilter({ ...f, relationPage: f.relationPage ? mapped.get(f.relationPage) : undefined }, rowIds)),
              rowIds,
            );
            // Exports from before #868: their options get their colours.
            fillOptionColors(fields);
            await run(
              "UPDATE databases SET fields=?,views=? WHERE page_id=?",
              JSON.stringify(fields),
              JSON.stringify(
                remapViewReferences(
                  d.database.views,
                  d.database.fields,
                  rowIds,
                  d.rows.flatMap((r) => (r.id ? [{ id: r.id }] : [])),
                ),
              ),
              np,
            );
            if (d.database.recordLayout !== undefined)
              await run(
                "UPDATE databases SET record_layout=? WHERE page_id=?",
                JSON.stringify(cleanRecordLayout(parseRecordLayout(d.database.recordLayout), fields)),
                np,
              );
            for (const [i, r] of d.rows.entries())
              await run(
                "INSERT INTO rows(id,page_id,cells,content,position,created_by,updated_by) VALUES(?,?,?,?,?,?,?)",
                rowIds.get(r.id || `${p.id}:row:${i}`)!,
                np,
                JSON.stringify(
                  Object.fromEntries(
                    Object.entries(r.cells).map(([key, value]) => [
                      key,
                      d.database.fields.find((f) => f.id === key)?.type ===
                      "relation"
                        ? (Array.isArray(value)
                            ? value
                            : typeof value === "string"
                              ? [value]
                              : []
                          )
                            .map((v) => rowIds.get(String(v)))
                            .filter(Boolean)
                        : value,
                    ]),
                  ),
                ),
                rewriteHtml(r.content || ""),
                i,
                user.id,
                user.id,
              );
            // Tag-backed properties use this workspace's tags (#79).
            await reconcileTagFields(user, np);
          }
        }
        // The look without uploaded faces (a JSON export has none: those
        // slots stay at the default) and the link rules, as in the ZIP
        // archive (lib/archive.ts): owners only, a look only into a
        // workspace without one, rules added; invalid ones are counted.
        const look = backup.workspace?.theme ? await importLook(user, wid(), { theme: backup.workspace.theme, fonts: [] }) : { droppedTheme: false };
        // The workspace as a library (#564): like the look, into a
        // workspace without one of its own.
        await importNavigation(user, wid(), backup.workspace?.navigation);
        result = {
          pages: backup.pages.length,
          pageIds: Object.fromEntries(mapped),
          omittedSettings: {
            linkRules: (await importLinkRules(user, wid(), backup.workspace?.linkRules)).dropped,
            fonts: 0,
            theme: look.droppedTheme ? 1 : 0,
            printPresets: (await importPrintPresets(user, wid(), backup.workspace?.printPresets)).dropped,
          },
        };
        break;
      }
      case "space.duplicate":
        result = await duplicateSpace(user, b);
        break;
      // The overview page of a sub-space and moving one (#818, lib/subspaces.ts).
      case "space.overview":
        result = await saveSpaceOverview(user, b);
        break;
      case "space.move": {
        const s = await requireSpaceManager(user, uuid.parse(b.spaceId));
        if (s.workspace_id !== wid()) throw new HttpError(404, "Bereich nicht gefunden.");
        await requireMember(user, wid(), "editor");
        result = await moveSubspace(user, s, b.parentId === null ? null : uuid.parse(b.parentId));
        break;
      }
      // Where it may go and who gets or loses access there (lib/space-move.ts).
      case "space.moveCheck":
        result = await spaceMoveCheck(user, b);
        break;
      // The order of the spaces in the sidebar (lib/space-order.ts).
      case "space.reorder":
        result = await reorderSpaces(user, b);
        break;
      // The order of the sub-spaces in one space (#909).
      case "space.reorderChildren":
        result = await reorderChildSpaces(user, b);
        break;
      // Git export of the space, by its owner (lib/space-git-export.ts).
      case "space.gitExport":
        result = await saveSpaceGitExport(user, b);
        break;
      case "space.create": {
        // Not while the creator is being removed: no space of a departed member.
        await lockMembership(wid());
        await requireMember(user, wid(), "editor");
        // An encrypted space comes with its id chosen in the browser: the
        // sealed space key names the space it belongs to.
        const sid = b.encrypted && b.id !== undefined ? uuid.parse(b.id) : id();
        // Pages and spaces share one id space (grants, links, trash): a
        // chosen id must be new to both.
        if (await one("SELECT 1 FROM spaces WHERE id=? UNION ALL SELECT 1 FROM pages WHERE id=?", sid, sid))
          throw new HttpError(409, "Ungültige Eingabe.");
        // A sub-space (#818, lib/subspaces.ts): in a space the person may
        // write in; it inherits the parent's access unless `private`.
        const parent = b.parentId ? await subspaceParent(user, wid(), b.parentId) : null;
        if (parent && b.encrypted) throw new HttpError(409, "Verschlüsselte Bereiche haben keine Unterbereiche.");
        await run(
          "INSERT INTO spaces(id,workspace_id,name,visibility,owner_id,icon,icon_color,parent_id,page_mode) VALUES(?,?,?,?,?,?,?,?,?)",
          sid,
          wid(),
          str.parse(b.name),
          b.private ? "private" : "team",
          user.id,
          spaceIconSchema.parse(b.icon ?? "folder"),
          spaceColorSchema.parse(b.iconColor ?? "none"),
          parent?.id ?? null,
          // A sub-space opens its pages as its parent does (#938) until changed.
          spacePageModeOf(parent?.page_mode),
        );
        // "Verschlüsselter Bereich": the creator's sealed space key comes along.
        if (b.encrypted) await makeSpaceEncrypted(user, sid, b.encrypted);
        result = { id: sid };
        break;
      }
      case "space.update": {
        const sid = uuid.parse(b.spaceId);
        const s = await requireSpaceManager(user, sid);
        if (s.deleted_at)
          throw new HttpError(409, "Den Bereich zuerst wiederherstellen.");
        // Managing a space (#473) never opens it: only someone who can see a
        // private space makes it visible to the whole team.
        if (s.visibility === "private" && !b.private && !(await spaceRole(user, s)))
          throw new HttpError(403, "Nur wer den Bereich sehen darf, kann ihn für das Team öffnen.");
        if (b.version !== undefined && b.version !== s.version)
          throw new HttpError(
            409,
            "Der Bereich wurde inzwischen geändert. Bitte neu laden.",
          );
        // "Als Bibliothek anzeigen" (#329): left as it is when not sent.
        const library = b.library === undefined ? (s.library ? 1 : 0) : z.boolean().parse(b.library) ? 1 : 0;
        // "Seiten in diesem Bereich öffnen zum" (#938, lib/page-mode.ts): left as it is when not sent.
        const pageMode = b.pageMode === undefined ? spacePageModeOf(s.page_mode) : spacePageModeColumn(spacePageModeSchema.parse(b.pageMode));
        await run(
          "UPDATE spaces SET name=?,visibility=?,icon=?,icon_color=?,library=?,page_mode=?,version=version+1 WHERE id=?",
          str.parse(b.name),
          b.private ? "private" : "team",
          spaceIconSchema.parse(b.icon ?? s.icon),
          spaceColorSchema.parse(b.iconColor ?? s.icon_color ?? "none"),
          library,
          pageMode,
          sid,
        );
        break;
      }
      case "page.create": {
        await requireMember(user, wid(), "editor");
        const sid = uuid.parse(b.spaceId),
          s = await one<Space>(
            "SELECT * FROM spaces WHERE id=? AND workspace_id=?",
            sid,
            wid(),
          );
        if (!s || !["editor", "owner"].includes(await spaceRole(user, s) || ""))
          throw new HttpError(403, "Kein Zugriff auf Bereich.");
        const parent = b.parentId ? uuid.parse(b.parentId) : null;
        // Below a record of the parent database (#231, lib/record-pages.ts).
        const parentRow = b.parentRowId ? uuid.parse(b.parentRowId) : null;
        if (parentRow && !parent) throw new HttpError(400, "Die Datenbank des Eintrags fehlt.");
        if (parent) {
          const p = await requirePage(user, parent, true);
          // Nothing new below a journal behind a PIN not entered.
          await requireUnlocked(user, p);
          if (p.space_id !== sid)
            throw new HttpError(
              400,
              "Übergeordnete Seite liegt in anderem Bereich.",
            );
          if (parentRow) await requireRecordParent(user, p, parentRow);
        }
        const savedTemplate = b.templateId
          ? (await requireTemplate(user, b.templateId, wid()))
          : undefined;
        // The new page's property values, by property id or name (#653).
        const initialValues =
          b.properties === undefined || b.properties === null
            ? undefined
            : z
                .record(z.string().max(200), z.unknown())
                .refine((values) => Object.keys(values).length <= MAX_PROPERTIES, "Zu viele Eigenschaften.")
                .parse(b.properties);
        const kind =
          savedTemplate?.kind ||
          z
            .enum(["document", "database", "whiteboard", "journal", "dashboard", "notebook", "workflow", "folder"])
            .parse(b.kind || "document");
        // Workflows (#168): not when switched off on the instance; no kind
        // switched off for the instance (#386).
        if (kind === "workflow") await assertWorkflowsEnabled();
        // …nor switched off for this workspace (#836); a flashcard deck is
        // a database of the kind "Lernkarten".
        await requireModuleIn(kindModule(kind), wid());
        if (kind === "database" && b.databaseKind === "flashcards") await requireModuleIn("flashcards", wid());
        // From a template (#213): the given title wins; without one the
        // template's name.
        const givenTitle = typeof b.title === "string" && b.title.trim() ? b.title : undefined;
        const starterName =
          typeof b.starterTemplate === "string" && Object.hasOwn(starterTemplates, b.starterTemplate)
            ? catalogFor(contentLocale())[b.starterTemplate]?.name
            : undefined;
        // Made offline (#370): the device's id, so what was made in the
        // page meanwhile refers to it; the same page sent again is created
        // once (lib/client-ids.ts).
        const claimed = b.pageId !== undefined ? await claimPageId(user, wid(), sid, b.pageId) : null;
        if (claimed?.existing) {
          result = { id: claimed.id };
          break;
        }
        const exampleRows =
          b.rowIds !== undefined && typeof b.starterTemplate === "string" && Object.hasOwn(starterTemplates, b.starterTemplate)
            ? await claimRowIds(b.rowIds, catalogRows(b.starterTemplate, catalogFor(contentLocale())[b.starterTemplate], contentLocale()).length)
            : undefined;
        const firstSheet = kind === "notebook" && b.sheetId !== undefined ? await claimSheetId(b.sheetId) : undefined;
        const created = await createPage(
          wid(),
          sid,
          user.id,
          str.parse(givenTitle ?? savedTemplate?.name ?? starterName ?? b.title),
          kind,
          parent,
          b.aiDatabase !== undefined ? "empty" : z.enum(databaseKinds).default("tasks").parse(b.databaseKind ?? undefined),
          claimed?.id,
        );
        if (firstSheet) await run("UPDATE notebook_sheets SET id=? WHERE page_id=?", firstSheet, created);
        if (parentRow) await run("UPDATE pages SET parent_row_id=? WHERE id=?", parentRow, created);
        // A new workflow runs in the creator's time zone (their browser's):
        // "täglich · 23:55" and "today" mean their 23:55 and their day, not UTC's.
        if (kind === "workflow" && !savedTemplate && typeof b.timeZone === "string" && b.timeZone.length <= 100 && validZone(b.timeZone))
          await createWorkflowRecord(created, wid(), user.id, emptyGraph(b.timeZone));
        if (savedTemplate)
          await applyPageTemplate(
            user,
            await requirePage(user, created, true),
            savedTemplate,
            false,
            // Tags and definitions of the template's space (#136).
            parseMetaPlan(b.meta),
          );
        // Values typed in the "New page" dialog (#653): over the template's,
        // before its placeholders are filled, checked like page.properties
        // – with the same rights on the new page. All in this command's
        // transaction: a refused value creates nothing.
        if (initialValues && Object.keys(initialValues).length) {
          const page = await requirePage(user, created, true);
          if (await isEncryptedPage(page)) throw new HttpError(409, "Seiten verschlüsselter Bereiche haben keine Tags und Eigenschaften.");
          await setPageValues(user, page, initialValues);
        }
        // Placeholders of a document template, filled once from the new
        // page's title and properties (#653), in the creator's time zone.
        if (savedTemplate?.kind === "document")
          await fillPagePlaceholders(user, created, typeof b.timeZone === "string" && b.timeZone.length <= 100 ? b.timeZone : undefined);
        // A database proposed by the AI and reviewed by the person: checked
        // again here like any input (lib/ai/database-fields.ts).
        if (b.aiDatabase !== undefined) {
          if (kind !== "database" || savedTemplate || b.starterTemplate)
            throw new HttpError(400, "Ein KI-Vorschlag gilt nur für eine neue, leere Datenbank.");
          await applyDatabaseProposal(created, user.id, b.aiDatabase, { all: ct("Alle Einträge", "All records"), board: "Board" });
        }
        if (b.starterTemplate && savedTemplate)
          throw new HttpError(400, "Nur eine Vorlage auswählen.");
        if (b.starterTemplate) {
          const key = z.enum(templateKeys).parse(b.starterTemplate);
          if (starterTemplates[key].kind !== kind)
            throw new HttpError(400, "Vorlage passt nicht zum Seitentyp.");
          await applyStarterTemplate(created, user.id, key, exampleRows);
        }
        await afterEncryptedPageCreate(created, b);
        await pageCreatedEvent(created, user.id);
        result = { id: created };
        break;
      }
      case "page.update": {
        const p = await write();
        const data = z
          .object({
            title: str.optional(),
            icon: pageIconSchema.optional(),
            cover: coverSchema.optional(),
            cover_position: z.number().finite().min(0).max(100).optional(),
            locked: z.boolean().optional(),
            full_width: z.boolean().optional(),
            full_width_below: z.boolean().optional(),
            caption_numbers: z.boolean().optional(),
            font: z.enum(["sans", "serif", "mono"]).optional(),
            icon_size: iconSizeSchema.optional(),
          })
          .parse(b.patch);
        // A read-only page changes in nothing but that switch, its title, icon
        // and appearance included (#1934).
        if (p.locked && data.locked !== false && Object.keys(data).some((key) => key !== "locked"))
          throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
        if (data.full_width_below && p.kind !== "folder") throw new HttpError(400, NOT_A_FOLDER);
        if (data.cover !== undefined || data.cover_position !== undefined) {
          if (
            b.coverBase &&
            JSON.stringify(appearanceSchema.parse(b.coverBase)) !==
              JSON.stringify(pageAppearance(p))
          )
            throw new HttpError(
              409,
              "Das Cover wurde inzwischen geändert. Bitte neu öffnen.",
            );
          await validateCover(p.id, data.cover ?? p.cover);
          if (p.kind === "database") await databaseSnapshot(user, p);
          else
            await run(
              "INSERT INTO snapshots(id,page_id,state,html,title,created_by) SELECT ?,page_id,state,html,?,? FROM documents WHERE page_id=?",
              id(),
              p.title,
              user.id,
              p.id,
            );
        }
        if (data.icon !== undefined) await validateIcon(p.id, data.icon);
        if (data.title !== undefined && data.title !== p.title)
          afterCommit.push(...await followRename(user, p.workspace_id, { pageId: p.id }, p.title, data.title));
        for (const [key, val] of Object.entries(p.kind === "folder" ? folderWidthPatch(data) : data))
          await run(
            `UPDATE pages SET ${key}=?,updated_at=? WHERE id=?`,
            typeof val === "boolean" ? Number(val) : val, nowText(),
            p.id,
          );
        break;
      }
      case "pages.bulk": {
        // Runs the single-page actions inside this transaction: all or nothing.
        const operation = z
          .enum(["delete", "duplicate", "move", "lock", "unlock", "favorite", "unfavorite", "archive", "unarchive", "owner", "review"])
          .parse(b.operation);
        // Up to PAGES_BULK_MAX pages in one go (#675); more is refused with
        // a message that says so (the browser disables the actions first).
        if (Array.isArray(b.pageIds) && b.pageIds.length > PAGES_BULK_MAX)
          throw new HttpError(400, "Höchstens 1000 Seiten auf einmal.");
        const ids = [
          ...new Set(z.array(uuid).min(1).max(PAGES_BULK_MAX).parse(b.pageIds)),
        ];
        // The content manager's actions (#806) and archiving a selection
        // from the sidebar: page by page with the single command (its rights,
        // checks and audit entry); pages the person may not change are
        // skipped and counted. Archiving and restoring take the sub-pages
        // along, so pages below another selected one are left to it.
        if (operation === "archive" || operation === "unarchive" || operation === "owner" || operation === "review") {
          const extra =
            operation === "owner"
              ? { ownerId: z.string().min(1).max(60).nullable().parse(b.ownerId) }
              : operation === "review"
                ? {
                    ...(b.reviewAt !== undefined ? { reviewAt: b.reviewAt } : {}),
                    ...(b.everyDays !== undefined ? { everyDays: b.everyDays } : {}),
                  }
                : {};
          const chosen = new Set(ids);
          let count = 0,
            skipped = 0;
          for (const pageId of ids) {
            const p = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
            if (!p || p.workspace_id !== wid()) {
              if (p && (await pageRole(user, p))) throw new HttpError(400, "Seiten aus einem anderen Arbeitsbereich.");
              skipped++;
              continue;
            }
            if (operation === "archive" || operation === "unarchive") {
              // Below another selected page: goes (or comes back) with it.
              if ((await pageAncestors(p.id)).some((other) => other !== pageId && chosen.has(other))) continue;
              if (operation === "archive" ? p.archived_at : !p.archived_at) continue;
            }
            try {
              await command(
                user,
                {
                  action: operation === "archive" ? "page.archive" : operation === "unarchive" ? "page.unarchive" : operation === "owner" ? "page.owner" : "page.review",
                  pageId,
                  ...extra,
                },
                true,
              );
              count++;
            } catch (e) {
              if (e instanceof HttpError && [400, 403, 404, 409, 423].includes(e.status)) {
                // A person who may not be owner, a date that is not one: the
                // same for every page, so the whole action is refused.
                if (e.status === 400 && (operation === "owner" || operation === "review")) throw e;
                skipped++;
                continue;
              }
              throw e;
            }
          }
          result = { ok: true, count, skipped, created: [] };
          break;
        }
        if (operation === "lock" || operation === "unlock" || operation === "favorite" || operation === "unfavorite") {
          // Locking and favourites of a selection (#275): page by page with
          // the single command (its rights, checks and audit entry). Pages
          // the person may not change are skipped and counted instead of
          // refusing the whole selection; only the selected pages
          // themselves change, not what is below them.
          const locking = operation === "lock" || operation === "unlock";
          let count = 0,
            skipped = 0;
          for (const pageId of ids) {
            let p: Page;
            try {
              p = await requirePage(user, pageId, locking);
              if (locking) await requireUnlocked(user, p);
            } catch (e) {
              if (e instanceof HttpError && [403, 404, 423].includes(e.status)) {
                skipped++;
                continue;
              }
              throw e;
            }
            if (p.workspace_id !== wid())
              throw new HttpError(400, "Seiten aus einem anderen Arbeitsbereich.");
            if (locking) {
              const locked = operation === "lock";
              if (!!p.locked === locked) continue;
              await command(user, { action: "page.update", pageId, patch: { locked } }, true);
            } else
              await command(user, { action: "favorite", pageId, value: operation === "favorite" }, true);
            count++;
          }
          result = { ok: true, count, skipped, created: [] };
          break;
        }
        const pages = await mapAsync(ids, async (pid) => {
          const p = await requirePage(user, pid, true);
          if (p.workspace_id !== wid())
            throw new HttpError(
              400,
              "Seiten aus einem anderen Arbeitsbereich.",
            );
          return p;
        });
        // Pages inside another selected page travel with their ancestor.
        const covered = new Set<string>();
        for (const p of pages)
          for (const child of await descendants(p.id))
            if (child !== p.id) covered.add(child);
        const roots = pages.filter((p) => !covered.has(p.id));
        // Which one is read-only the single command's answer does not say (#1934).
        if ((operation === "delete" || operation === "move") && roots.some((p) => p.locked))
          throw new HttpError(409, "Die Auswahl enthält schreibgeschützte Seiten. Hebe zuerst ihren Schreibschutz auf.");
        const created: string[] = [];
        let previous: string | undefined;
        const each = async () => {
          for (const p of roots) {
            if (operation === "delete")
              await command(user, { action: "page.delete", pageId: p.id }, true);
            else if (operation === "duplicate")
              created.push(
                (
                  (await command(
                    user,
                    { action: "page.duplicate", pageId: p.id },
                    true,
                  )) as { id: string }
                ).id,
              );
            else {
              // Keep the selection order: the first root goes to the target,
              // every further root directly after the previous one.
              await command(
                user,
                previous
                  ? {
                      action: "page.move",
                      pageId: p.id,
                      targetId: previous,
                      placement: "after",
                      ...(b.meta !== undefined ? { meta: b.meta } : {}),
                    }
                  : {
                      action: "page.move",
                      pageId: p.id,
                      // Dropped before or after a page (#926): beside it.
                      ...(b.targetId && (b.placement === "before" || b.placement === "after")
                        ? { targetId: b.targetId, placement: b.placement }
                        : b.parentId
                        ? { targetId: b.parentId, placement: "inside", ...(b.parentRowId ? { parentRowId: b.parentRowId } : {}) }
                        : { spaceId: b.spaceId, parentId: null }),
                      ...(b.meta !== undefined ? { meta: b.meta } : {}),
                    },
                true,
              );
              previous = p.id;
            }
          }
        };
        // Copies are put after their sources once at the end (#675).
        if (operation === "duplicate") await withDeferredCopyPlacement(each);
        else await each();
        result = { ok: true, count: roots.length, created };
        break;
      }
      // What a move would bring that its destination lacks (#136): the
      // source space's tags and definitions, to map, copy or remove first.
      case "page.moveCheck": {
        const p = await write();
        const { sid, destination, destinationParent } = await moveDestination(user, p, b);
        if (!destination || destination.deleted_at) throw new HttpError(400, "Ungültiges Verschieben.");
        // The same destination rights as page.move: nothing about a space
        // the person may not write in (its name, tags, workspace).
        if (!destinationParent && !["editor", "owner"].includes(await spaceRole(user, destination) || ""))
          throw new HttpError(403, "Keine Schreibrechte im Zielbereich.");
        result = {
          foreign: destination.id === p.space_id ? [] : (await moveForeignMeta(await descendants(p.id), { workspaceId: destination.workspace_id, spaceId: sid })),
          target: { workspaceId: destination.workspace_id, spaceId: sid, spaceName: destination.name },
        };
        break;
      }
      // Which destinations of a workspace page.move accepts for the page or
      // a selection (lib/move-places.ts): the dialogs offer only those.
      case "page.movePlaces": {
        const ids = b.pageIds ? [...new Set(z.array(uuid).min(1).max(PAGES_BULK_MAX).parse(b.pageIds))] : [pid()];
        const pages = await mapAsync(ids, async (moving) => await requirePage(user, moving, true));
        if (pages.some((p) => p.locked)) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
        const subtree = new Set<string>();
        for (const p of pages) if (!subtree.has(p.id)) for (const child of await descendants(p.id)) subtree.add(child);
        result = await movePlaces(user, pages, [...subtree], b.toWorkspaceId ? uuid.parse(b.toWorkspaceId) : pages[0].workspace_id);
        break;
      }
      case "page.move": {
        const p = await write(),
          subtree = await descendants(p.id);
        afterMove.push(async () => await pageMovedEvent(p.id, user.id, p.parent_id, (await one<Page>("SELECT parent_id FROM pages WHERE id=?", p.id))?.parent_id ?? null));
        const { placement, target, parent, parentRow, destinationParent, sid, destination } = await moveDestination(user, p, b);
        if (
          !destination ||
          destination.deleted_at ||
          target?.id === p.id ||
          (parent && subtree.includes(parent))
        )
          throw new HttpError(400, "Ungültiges Verschieben.");
        if (destinationParent?.locked)
          throw new HttpError(409, "Zielseite ist schreibgeschützt.");
        if (
          !destinationParent &&
          !["editor", "owner"].includes(await spaceRole(user, destination) || "")
        )
          throw new HttpError(403, "Keine Schreibrechte im Zielbereich.");
        // Every page that goes along: editable, and behind no journal PIN
        // the person has not entered (a journal further down).
        await forEachAsync(subtree, async (child) => await requireUnlocked(user, await requirePage(user, child, true, true)));
        // Tags and definitions of the source space (or workspace) the
        // pages carry: mapped, copied or removed as chosen (`meta`), never
        // dropped silently (#136, lib/meta-scope-server.ts).
        const foreignMeta =
          sid === p.space_id ? [] : (await moveForeignMeta(subtree, { workspaceId: destination.workspace_id, spaceId: sid }));
        const metaPlan = parseMetaPlan(b.meta);
        if (foreignMeta.some((item) => !choiceFor(item, metaPlan))) throw new HttpError(409, needsPlanMessage(foreignMeta));
        // Into another workspace: rights, favourites and quota follow it.
        // Only full members take pages out; a guest edits what was shared
        // with them but cannot carry it off into a workspace of their own.
        if (destination.workspace_id !== p.workspace_id) {
          await requireMember(user, p.workspace_id, "editor");
          await transferPages(user, subtree, p.workspace_id, destination.workspace_id);
        }
        // Protected pages (#950) go only where a protection password keeps
        // them shut; the search index follows the move into or out of one.
        if (sid !== p.space_id) await requireProtectionIn(subtree, sid);
        const wasShielded = await underProtection(p.id);
        afterMove.push(async () => await reindexIfShielded(p.id, wasShielded));
        for (const child of subtree)
          await run("UPDATE pages SET space_id=? WHERE id=?", sid, child);
        await applyMovePlan(user, subtree, foreignMeta, metaPlan, { workspaceId: destination.workspace_id, spaceId: sid });
        await run(
          "UPDATE pages SET parent_id=?,parent_row_id=?,updated_at=? WHERE id=?",
          parent, parentRow, nowText(),
          p.id,
        );
        const siblingRows = await all<{ id: string; position: number }>(
          "SELECT id,position FROM pages WHERE space_id=? AND parent_id IS NOT DISTINCT FROM ? AND parent_row_id IS NOT DISTINCT FROM ? AND deleted_at IS NULL AND id!=? ORDER BY position,id",
          sid,
          parent,
          parentRow,
          p.id,
        );
        const siblings = siblingRows.map((x) => x.id);
        const positionOf = new Map(siblingRows.map((x) => [x.id, x.position]));
        const index =
          target && placement !== "inside"
            ? siblings.indexOf(target.id) + (placement === "after" ? 1 : 0)
            : siblings.length;
        siblings.splice(Math.max(0, index), 0, p.id);
        // Only the positions that change are written: moving many pages
        // one after the other to the end of a list (pages.bulk, #675)
        // stays linear instead of renumbering every sibling each time.
        await forEachAsync(siblings, async (sibling, i) => {
          if (positionOf.get(sibling) !== i) await run("UPDATE pages SET position=? WHERE id=?", i, sibling);
        });
        for (const task of afterMove.splice(0)) await task();
        break;
      }
      case "task.update": {
        afterCommit.push(await changeDocTask(user, b));
        if (typeof b.pageId === "string") await recordPageEdit(user, b.pageId);
        break;
      }
      // "Aufgabe löschen" in My tasks and its "Rückgängig" (#882).
      case "task.delete": {
        const deleted = await deleteDocTask(user, b);
        afterCommit.push(deleted.publish);
        if (typeof b.pageId === "string") await recordPageEdit(user, b.pageId);
        result = { removed: deleted.removed };
        break;
      }
      case "task.restore": {
        afterCommit.push(await restoreDocTask(user, b));
        if (typeof b.pageId === "string") await recordPageEdit(user, b.pageId);
        break;
      }
      // "In Seite verschieben …" in My tasks (#969, lib/my-task-move.ts).
      case "task.move":
        result = await moveMyTask(user, b, afterCommit);
        break;
      case "task.move.undo":
        result = await undoMoveMyTask(user, b, afterCommit);
        break;
      // Several tasks at once in My tasks (#971, lib/my-tasks-batch.ts).
      case "tasks.batch":
        result = await runTasksBatch(user, b);
        break;
      case "tasks.batch.undo":
        result = await undoTasksBatch(user, b, afterCommit);
        break;
      // "Rückgängig" for many records or pages (lib/undo-batch.ts).
      case "undo.batch":
        result = await undoBatch(user, b, afterCommit);
        break;
      // "Zuweisen …" in My tasks (#1089, lib/my-task-assign.ts): whom to offer.
      case "tasks.assignable":
        result = await assignablePeople(user, b);
        break;
      case "task.moveTargets":
        result = {
          targets: await taskMoveTargets(user, uuid.parse(b.workspaceId), typeof b.exclude === "string" ? b.exclude : null, {
            // "Heute (Journal)" (#1037): which day is today for the person.
            today: typeof b.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.today) ? b.today : undefined,
            zone: typeof b.zone === "string" && b.zone.length <= 100 ? b.zone : undefined,
          }),
        };
        break;
      // "Aufgabe hinzufügen" in My tasks (#208, lib/personal-tasks.ts).
      case "task.add":
        result = await addPersonalTask(user, b, afterCommit);
        break;
      // Where "Aufgabe hinzufügen" writes: the own page or a task database (#457).
      case "task.target":
        result = await setMyTaskTarget(user, b);
        break;
      // "Auch Aufgaben ohne Person aus meinen Seiten" in My tasks (#511).
      case "tasks.unassigned":
        result = await setUserUnassignedTasks(user, b.unassigned);
        break;
      // The due groups folded in My tasks (#961, lib/my-tasks-folded.ts).
      case "tasks.folded":
        result = await setUserFoldedGroups(user, b.folded);
        break;
      // The properties My tasks shows per task database (#820).
      case "tasks.properties":
        result = await setTaskProperties(user, b);
        break;
      // My tasks opened: what was new is seen (#208).
      case "tasks.seen":
        result = await markTasksSeen(user);
        break;
      case "synced.create": {
        // The content of a new synced block: a document under the page that
        // first shows it (and so with its permissions). On a journal day
        // under its journal instead (a day stays removable as empty), so
        // the journal's PIN covers it too.
        const host = await write();
        const html = z.string().max(500_000).optional().parse(b.html) || "";
        const sid = await createPage(
          host.workspace_id,
          host.space_id,
          user.id,
          "Synchronisierter Block",
          "document",
          host.journal_date ? host.parent_id : host.id,
        );
        await run("UPDATE pages SET synced=1 WHERE id=?", sid);
        if (html) {
          const stored = storedDocument(html);
          await run("UPDATE documents SET html=?,state=? WHERE page_id=?", stored.html, stored.state, sid);
        }
        result = { id: sid };
        break;
      }
      case "table.toDatabase": {
        // "In Datenbank umwandeln" (#118): a table of a document (or of a
        // record's content) becomes a new database with its records; the
        // browser then puts an embedded view of it in the table's place.
        const limits = TABLE_DATABASE_LIMITS;
        const cell = z.object({
          text: z.string().max(limits.text),
          href: z.string().max(limits.href).optional(),
          // The cell's inline formatting (#126) for text properties.
          markdown: z.string().max(limits.text * 2).optional(),
        });
        const table = z
          .array(z.array(cell).max(limits.columns + 1))
          .min(1)
          .max(limits.rows + 1)
          .parse(b.rows);
        if (table.length > limits.rows + 1 || table.some((row) => row.length > limits.columns))
          throw new HttpError(413, "Die Tabelle ist zu groß für eine Datenbank (höchstens 80 Spalten und 5.000 Zeilen).");
        // The host: written to (the embed replaces the table) – a document,
        // or a record whose database the person may change.
        const rowId = b.rowId ? uuid.parse(b.rowId) : undefined;
        const host = rowId ? (await requireRow(user, pid(), rowId, true)).page : (await write());
        if (!rowId && host.kind !== "document") throw new HttpError(400, "Kein Dokument.");
        // Created like any page (rights in the space, encrypted spaces …):
        // below the document, or below the record (#231).
        const title = z.string().trim().max(200).optional().parse(b.title) || ct("Tabelle", "Table");
        const created = (
          (await command(
            user,
            {
              action: "page.create",
              workspaceId: host.workspace_id,
              spaceId: host.space_id,
              ...(host.journal_date ? {} : { parentId: host.id, ...(rowId ? { parentRowId: rowId } : {}) }),
              title,
              kind: "database",
              databaseKind: "empty",
            },
            true,
          )) as { id: string }
        ).id;
        const converted = tableToDatabase(table, (n) => ct(`Spalte ${n}`, `Column ${n}`));
        const view: View = { id: id(), name: ct("Tabelle", "Table"), type: "table", filters: [], sorts: [] };
        await run(
          "UPDATE databases SET fields=?,views=?,version=version+1 WHERE page_id=?",
          JSON.stringify(converted.fields),
          JSON.stringify([view]),
          created,
        );
        const now = Date.now();
        await forEachAsync(converted.rows, async (cells, i) =>
          await run(
            "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)",
            id(),
            created,
            JSON.stringify(cells),
            now + i,
            user.id,
            user.id,
          ),
        );
        result = { id: created, view, fields: converted.fields.length, rows: converted.rows.length };
        break;
      }
      // "Aufgaben in Datenbank verschieben" (#420, lib/tasks-to-database.ts):
      // the document's tasks become records; "Rückgängig" takes it back.
      case "page.tasksToDatabase":
        result = await tasksToDatabase(user, b, afterCommit);
        await recordPageEdit(user, pid());
        break;
      case "page.tasksToDatabase.undo":
        result = await undoTasksToDatabase(user, b, afterCommit);
        await recordPageEdit(user, pid());
        break;
      case "mention.link": {
        afterCommit.push(
          await linkMention(
            user,
            { pageId: pid(), rowId: b.rowId ? uuid.parse(b.rowId) : undefined },
            { pageId: uuid.parse(b.targetId), rowId: b.targetRowId ? uuid.parse(b.targetRowId) : undefined },
          ),
        );
        await recordPageEdit(user, pid());
        break;
      }
      // Folded and unfolded in the sidebar (#97).
      case "sidebar.state":
        result = await saveSidebarState(user, b);
        break;
      // The bar with tags and properties, collapsed or open (#83).
      case "page.collapseProperties":
        result = await setPropertiesCollapsed(user, b);
        break;
      // The properties of a database's records, folded or open (#186).
      case "database.collapseRecordProperties":
        result = await setRecordPropertiesCollapsed(user, b);
        break;
      // "Verwandte Seiten" below a database's records, folded or open.
      case "database.collapseRelated":
        result = await setRecordRelatedCollapsed(user, b);
        break;
      // A person's own filters on top of a view's (#1347).
      case "view.personalFilters":
        result = await setPersonalFilters(user, b);
        break;
      // The view the person has open: the database opens there next time.
      case "database.lastView":
        result = await setLastView(user, b);
        break;
      // Records of a feed view folded or open (#981).
      case "database.feedFolds":
        result = await setFeedFolds(user, b);
        break;
      // "Alle / Nur meine" below a journal day (#169), the reader's choice.
      case "journal.completedMine":
        result = await setCompletedMine(user, b);
        break;
      case "page.follow": {
        const page = await requirePage(user, pid());
        await setFollowing(user, page.id, z.boolean().parse(b.follow));
        result = { following: z.boolean().parse(b.follow) };
        break;
      }
      case "journal.settings": {
        const journal = await write();
        if (journal.kind !== "journal")
          throw new HttpError(400, "Diese Seite ist kein Journal.");
        if (typeof b.template === "string") await setJournalTemplate(journal, b.template);
        if (b.options !== undefined) await setJournalOptions(journal, b.options);
        if (b.templateFromDay) await templateFromDay(journal, uuid.parse(b.templateFromDay));
        // A saved document template, copied (#316).
        if (b.templateFromSaved) await templateFromSaved(user, journal, uuid.parse(b.templateFromSaved));
        if (b.trackers !== undefined)
          await setJournalTrackers(journal, z.array(trackerSchema).parse(b.trackers));
        if (b.icsUrl !== undefined) {
          // The server would load foreign addresses for anonymous guests.
          if (user.demo)
            throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
          await setJournalCalendar(journal, z.string().parse(b.icsUrl));
        }
        result = await journalSettings(journal.id);
        break;
      }
      case "journal.lock": {
        // Not write(): its own PIN is checked by setJournalLock (the
        // current one, or a reset by a workspace owner).
        const journal = await requirePage(user, pid(), true);
        if (journal.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
        if (journal.kind !== "journal")
          throw new HttpError(400, "Diese Seite ist kein Journal.");
        // Setting a PIN revokes the journal's links and publications; the
        // answer says how many.
        result = await setJournalLock(
          user,
          journal,
          b.pin === null ? null : pinSchema.parse(b.pin),
          typeof b.current === "string" ? b.current : undefined,
        );
        break;
      }
      case "journal.unlock": {
        const journal = await requirePage(user, pid());
        if (journal.kind !== "journal")
          throw new HttpError(400, "Diese Seite ist kein Journal.");
        await unlockJournal(user, journal, z.string().max(20).parse(b.pin));
        break;
      }
      case "journal.relock": {
        const journal = await requirePage(user, pid());
        await lockJournalNow(user, journal);
        break;
      }
      // Protected pages (#950, lib/protected-pages.ts): the space's
      // protection password, unlocking and locking the space in this
      // session, and the "Geschützt" mark of a page. Never with an API token
      // (refused above with the other "protection." actions).
      case "protection.status":
        result = await protectionStatus(user, uuid.parse(b.spaceId));
        break;
      case "protection.set":
        result = await setSpaceProtection(
          user,
          uuid.parse(b.spaceId),
          b.password === null ? null : z.string().max(200).parse(b.password),
          b.current === undefined ? undefined : z.string().max(200).parse(b.current),
        );
        break;
      case "protection.unlock":
        result = await unlockSpace(user, uuid.parse(b.spaceId), z.string().max(200).parse(b.password));
        break;
      case "protection.lock":
        await lockSpaceNow(user, b.spaceId === undefined || b.spaceId === null ? null : uuid.parse(b.spaceId));
        break;
      case "protection.page": {
        const page = await requirePage(user, pid(), true);
        result = await setPageProtected(user, page, z.boolean().parse(b.protected));
        break;
      }
      case "journal.entry": {
        const day = await write();
        const journal = await journalOf(day);
        if (!journal || day.kind === "journal")
          throw new HttpError(400, "Diese Seite ist kein Journaltag.");
        result = await saveDayEntry(journal, day, b.entry);
        break;
      }
      case "journal.summary": {
        // A normal sub page with the month's review (lib/journal-summary.ts).
        result = await createMonthSummary(user, await write(), b);
        break;
      }
      case "journal.aiSummary": {
        // The review's AI summary, saved on request (#170, lib/journal-summary.ts).
        result = await saveAiSummary(user, await write(), b);
        break;
      }
      case "journal.roll": {
        // The client sends its own date: a new day starts at local midnight.
        const date = journalDate.parse(b.date);
        // The person's time zone: which day "An diesem Tag erledigt" covers
        // when the day before is judged empty (lib/journal.ts).
        const zone = typeof b.zone === "string" && b.zone.length <= 100 && validZone(b.zone) ? b.zone : undefined;
        if (b.pageId && b.day !== undefined) {
          // A day chosen in the day picker (#288): opened, or created
          // without carried tasks; never after today.
          result = await openJournalDay(user, await write(), journalDate.parse(b.day), date, undefined, zone);
        } else if (b.pageId) {
          const journal = await write();
          // `write`: the first keystroke, task, tracker value or file in a
          // draft day creates it (journals set to "beim ersten Schreiben").
          result = await rollJournal(user, journal, date, undefined, b.recreate === true, { write: b.write === true, zone });
        } else {
          await requireMember(user, wid());
          result = { changed: await rollJournals(user, wid(), date, zone) };
        }
        // Text written in the entry without a connection (#333,
        // lib/journal-offline.ts): appended to the day, sent like an edit.
        const append = b.pageId ? z.string().max(OFFLINE_JOURNAL_MAX).optional().parse(b.append) : undefined;
        const rolled = result as { dayId?: string; trashed?: boolean; draft?: boolean; changed?: boolean };
        if (append && offlineEntryHasText(append) && rolled.dayId && !rolled.trashed && !rolled.draft) {
          const { appendHtml } = await import("./ai/actions");
          await appendHtml(user, rolled.dayId, append);
          rolled.changed = true;
        }
        break;
      }
      // "@heute", "@gestern", "@2026-10-27": the journal day to link to.
      // Block links (#88): ids for the blocks of an older document, for an
      // editor who reads the page or links to it through "@" (an editable
      // editor gives a block its id itself). Readers and guests get the ids
      // a block has, never new ones (lib/block-links.ts).
      case "block.ids": {
        const ensured = await ensureBlockIds(
          user,
          pid(),
          b.rowId ? uuid.parse(b.rowId) : null,
          z.number().int().min(0).max(100000).catch(0).parse(b.index),
          z.string().max(500).catch("").parse(b.text ?? ""),
        );
        if ("publish" in ensured && ensured.publish) afterCommit.push(ensured.publish);
        result = { blockId: ensured.blockId };
        break;
      }
      case "journal.link": {
        await requireMember(user, wid());
        result = await journalDayLink(user, wid(), {
          date: z.string().parse(b.date),
          today: z.string().parse(b.today),
          fromPageId: b.fromPageId ? uuid.parse(b.fromPageId) : null,
        });
        break;
      }
      // "Leere Tage entfernen": the days chosen from the preview go to the trash.
      case "journal.removeEmpty": {
        const journal = await write();
        result = await removeEmptyJournalDays(
          user,
          journal,
          z.array(uuid).max(5000).parse(b.dayIds),
          journalDate.parse(b.today),
          journalZone(b.zone),
        );
        break;
      }
      case "page.delete": {
        const p = await write();
        await trashPageTree(user, p.id);
        break;
      }
      // What the trash would end for good (lib/page-trash.ts): asked before
      // a page or a selection goes there. Changes nothing.
      case "page.trashCheck": {
        const ids = [...new Set(z.array(uuid).min(1).max(PAGES_BULK_MAX).parse(b.pageIds))];
        const { linked, forms } = await publicPagesOf(user, ids);
        // A read-only page is refused now, not after the question; below
        // another chosen one it goes along (pages.bulk).
        const locked = linked.length || forms.length ? await all<{ id: string }>(`SELECT id FROM pages WHERE locked=1 AND id IN (${ids.map(() => "?").join(",")})`, ...ids) : [];
        for (const p of locked)
          if (!(await pageAncestors(p.id)).some((above) => ids.includes(above)))
            throw new HttpError(409, ids.length > 1 ? "Die Auswahl enthält schreibgeschützte Seiten. Hebe zuerst ihren Schreibschutz auf." : "Diese Seite ist schreibgeschützt.");
        result = { linked, forms };
        break;
      }
      case "page.restore":
        await restoreTrashedPage(user, b);
        break;
      // Archive (#806, lib/page-archive.ts): rights as for moving or
      // deleting the page.
      case "page.archive":
        result = await archivePageTree(user, b);
        break;
      case "page.unarchive":
        result = await restoreArchivedPage(user, b);
        break;
      case "page.purge":
        result = await purgeTrashedPage(user, b);
        break;
      case "trash.empty":
        result = await emptyTrash(user, b);
        break;
      // Files in the trash (#164, lib/file-trash.ts): from the media
      // library into the trash, back, or deleted for good.
      case "file.delete":
        result = await trashFiles(user, b, afterCommit);
        break;
      case "files.deleteUnused":
        result = await trashUnusedFiles(user, b);
        break;
      case "file.restore":
        result = await restoreFile(user, b, afterCommit);
        break;
      case "file.purge":
        result = await purgeTrashedFile(user, b);
        break;
      // A new stored name, the extension kept (#1138, lib/file-rename-server.ts).
      case "file.rename":
        result = await renameFile(user, b, afterCommit);
        break;
      // Files of folders (#1658, lib/folders.ts): into another folder, what
      // that would change, and copies into a folder.
      case "file.move":
        result = await moveFiles(user, b, afterCommit);
        break;
      case "file.moveCheck":
        result = await moveCheck(user, b);
        break;
      // Names a folder already has, before an upload into it (#1659).
      case "folder.sameNames":
        result = await (await import("./file-versions")).sameNames(user, b);
        break;
      // A folder with its subfolders on its way in (#1660, lib/folder-tree.ts):
      // what is there already, and the folders themselves, in one step.
      case "folder.checkTree":
        result = await (await import("./folder-tree")).checkTree(user, b);
        break;
      case "folder.createTree":
        result = await (await import("./folder-tree")).createTree(user, b, afterCommit);
        break;
      case "file.copy":
        result = await copyFiles(user, b, afterCommit);
        break;
      // Files of the media library used elsewhere, duplicates merged (#947,
      // lib/file-links.ts, lib/media-reuse.ts, lib/file-duplicates.ts).
      case "media.use":
        result = await useFile(user, b);
        break;
      case "media.toRecord":
        result = await mediaToRecord(user, b);
        break;
      case "media.toPage":
        result = await mediaToPage(user, b);
        break;
      case "files.merge":
        result = await mergeFiles(user, b);
        break;
      case "page.duplicate": {
        const source = await write();
        // Nothing new of a kind switched off for the instance (#386) or
        // for its workspace (#836).
        await requireModuleIn(kindModule(source.kind), source.workspace_id);
        await requireCopyBeside(user, source);
        result = await duplicatePageTree(user, source);
        break;
      }
      case "favorite":
        await requirePage(user, pid());
        if (b.value)
          await run("INSERT INTO favorites(user_id,page_id) VALUES(?,?) ON CONFLICT DO NOTHING", user.id, pid());
        else
          await run(
            "DELETE FROM favorites WHERE user_id=? AND page_id=?",
            user.id,
            pid(),
          );
        break;
      case "favorite.today":
        await setTodayFavorite(user, pid(), z.boolean().parse(b.value));
        break;
      case "linked.command":
        result = await mutateLinkedDatabase(user, b);
        break;
      case "document.sync": {
        const p = await write();
        if (p.kind !== "document") throw new HttpError(400, "Kein Dokument.");
        const update = z.string().max(8_000_000).parse(b.update);
        const d = new Y.Doc();
        // Locked until the commit (PostgreSQL): a second save of the same
        // document – another tab, another instance – waits and then merges
        // into this result instead of overwriting it from an older base.
        const existing = await one<{
          state: Uint8Array | null;
          html: string;
          generation: string;
        }>(`SELECT * FROM documents WHERE page_id=?${sql.forUpdate()}`, p.id);
        if (b.generation !== existing?.generation)
          throw new HttpError(
            409,
            "Eine neue Dokumentversion ist verfügbar. Die Seite wird neu geladen.",
          );
        // An editor of before an update (lib/document-format.ts): its answer would carry the text.
        requireKnownBlocks(b.olderEditor === true, existing?.html);
        // Writes without an editor (MCP update_page): based on the revision
        // they read, checked under the lock – a change saved since (also
        // from a collaborator's editor) refuses them (lib/document-revision.ts).
        if (typeof b.revision === "string" && b.revision !== documentRevision({ ...existing!, title: p.title, icon: p.icon }))
          throw new HttpError(409, "Die Seite wurde inzwischen geändert. Bitte neu lesen und erneut versuchen.");
        // Replacing text keeps the state before it as a version, however
        // recent the last one is (`keepVersion`); otherwise one per 5 minutes.
        if (
          (existing?.state || (b.keepVersion === true && existing?.html)) &&
          (b.keepVersion === true ||
            !(await one(
              "SELECT id FROM snapshots WHERE page_id=? AND created_at>?",
              p.id, nowText(Date.now() - 300_000),
            )))
        ) {
          await run(
            "INSERT INTO snapshots(id,page_id,state,html,title,created_by) VALUES(?,?,?,?,?,?)",
            id(),
            p.id,
            existing.state || htmlState(existing.html),
            existing.html,
            p.title,
            user.id,
          );
        }
        try {
          if (existing?.state) Y.applyUpdate(d, existing.state);
          const before = Y.encodeStateVector(d);
          const written = applyDocumentUpdate(d, Buffer.from(update, "base64"));
          // Who wrote what: the editor sessions in this update are this person's.
          await recordDocumentAuthors(p.id, null, existing!.generation, user.id, before, written);
          const merged = Y.encodeStateAsUpdate(d);
          // Refused above the size cap (lib/document-size.ts) – before the
          // document is rendered or anything is written.
          requireDocumentSize(merged, existing?.state?.byteLength || 0);
          const key = documentKey(p.id, null, existing!.generation);
          const canonical = stateHtml(d, key);
          // Tasks: people given a task are told once (not also as mention).
          const assigned = await syncDocTasks(user, p, null, d);
          for (const match of canonical.matchAll(/data-mention="([^"]+)"/g)) {
            const uid = match[1];
            if (
              uid !== user.id &&
              !assigned.has(uid) &&
              !existing?.html.includes('data-mention="' + uid + '"') &&
              await pageRole({ ...user, id: uid }, p)
            ) {
              await run(
                `INSERT INTO notifications(id,user_id,body,page_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,'mention',${NOTIFICATION_FIELD_VALUES})`,
                id(),
                uid,
                `${user.name} hat dich in „${p.title}“ erwähnt`,
                p.id,
                ...notificationFields({ actorId: user.id, subtype: "mention", params: { actor: user.name, page: p.title } }),
              );
              await mentionWebhook(p.workspace_id, p.id, null, uid, user.name, user.id);
            }
          }
          await run(
            "UPDATE documents SET state=?,html=?,updated_at=? WHERE page_id=?",
            merged,
            canonical, nowText(),
            p.id,
          );
          edited = canonical !== existing?.html;
          if (edited) await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), p.id);
          result = { state: liveState(d, merged, b.vector) };
          afterCommit.push(() => publishDocumentUpdate(key, update, liveClient(b.client), newerLayouts(canonical) > 0));
        } finally {
          d.destroy();
        }
        break;
      }
      // Changes a device kept under an older generation of the document
      // (#943, lib/document-rescue.ts): merged, or kept as a version.
      case "document.rescue": {
        const { update, ...rescued } = await rescuePageDocument(user, await write(), b);
        if (update) {
          const key = documentKey(pid(), null, rescued.generation);
          afterCommit.push(() => publishDocumentUpdate(key, update));
        }
        result = rescued;
        break;
      }
      // Source view (components/markdown-source.tsx): the page as Markdown,
      // with the blocks Markdown cannot hold kept aside. Reading suffices.
      case "document.markdown": {
        const p = await requirePage(user, pid());
        await requireUnlocked(user, p);
        if (p.kind !== "document") throw new HttpError(400, "Kein Dokument.");
        const linked = (await linkedBlockIds(p.workspace_id)).get(p.id);
        result = markdownSource(z.string().max(8_000_000).parse(b.html), (blockId) => !!linked?.has(blockId));
        break;
      }
      // …and back: the HTML the editor puts in place of its content (one
      // change, undoable there), and the kept blocks the text no longer
      // names. With check, only that; otherwise the page's current state is
      // kept as a version first.
      case "document.markdown.apply": {
        const p = await write();
        if (p.kind !== "document") throw new HttpError(400, "Kein Dokument.");
        const markdown = z.string().max(4_000_000).parse(b.markdown);
        const blocks = z.array(z.string().max(4_000_000)).max(5000).parse(b.blocks ?? []);
        const used = new Set<number>();
        const html = markdownToHtml(markdown, (href) => href, {
          source: true,
          // Each kept block once; a copied marker stays empty.
          blocks: (index) => {
            if (used.has(index) || blocks[index] === undefined) return null;
            used.add(index);
            return blocks[index];
          },
        });
        if (b.check !== true) {
          const current = await one<{ state: Uint8Array | null; html: string }>(
            "SELECT state,html FROM documents WHERE page_id=?",
            p.id,
          );
          if (current)
            await run(
              "INSERT INTO snapshots(id,page_id,state,html,title,created_by) VALUES(?,?,?,?,?,?)",
              id(),
              p.id,
              current.state || htmlState(current.html),
              current.html,
              p.title,
              user.id,
            );
        }
        result = { html, missing: blocks.map((_, index) => index).filter((index) => !used.has(index)) };
        break;
      }
      case "page.snapshot": {
        const p = await write(),
          d = await one<{ state: Uint8Array | null; html: string }>(
            "SELECT * FROM documents WHERE page_id=?",
            p.id,
          );
        if (p.kind === "database") {
          const sid = await databaseSnapshot(user, p);
          await run("UPDATE snapshots SET kind='manual' WHERE id=?", sid);
          result = { id: sid };
          break;
        }
        const sid = id();
        // Whiteboards and workflows (the draft, lib/workflows/store.ts) keep
        // their Yjs state in a table of their own.
        const own = p.kind === "workflow" ? "workflow_drafts" : p.kind === "whiteboard" ? "whiteboards" : null;
        const draft = own ? await one<{ state: Uint8Array }>(`SELECT state FROM ${own} WHERE page_id=?`, p.id) : undefined;
        await run(
          "INSERT INTO snapshots(id,page_id,state,html,title,created_by,kind) VALUES(?,?,?,?,?,?,'manual')",
          sid,
          p.id,
          draft?.state || d?.state || null,
          d?.html || "",
          p.title,
          user.id,
        );
        result = { id: sid };
        break;
      }
      case "snapshot.restoreBlock":
        // One paragraph from an older version back into the document.
        afterCommit.push(await restoreBlock(user, b));
        break;
      case "snapshot.restore": {
        const p = await write(),
          s = await one<{
            state: Uint8Array | null;
            html: string;
            html_gzip: Uint8Array | null;
            title: string;
            kind: string | null;
            appearance: string | null;
          }>(
            "SELECT * FROM snapshots WHERE id=? AND page_id=?",
            uuid.parse(b.snapshotId),
            p.id,
          );
        if (!s) throw new HttpError(404, "Version nicht gefunden.");
        const appearance = await snapshotAppearance(p.id, s.appearance);
        if (appearance) await applyAppearance(p.id, appearance);
        if (p.kind === "workflow") {
          // Back into the draft, never the active version (#168).
          if (!s.state) throw new HttpError(400, "Version ohne Inhalt.");
          result = await restoreVersion(user, { pageId: p.id, versionId: uuid.parse(b.snapshotId) });
        } else if (p.kind === "whiteboard") {
          if (!s.state) throw new HttpError(400, "Version ohne Inhalt.");
          await restoreWhiteboardSnapshot(p, s.state, user.id);
        } else if (p.kind === "dashboard" || p.kind === "notebook" || p.kind === "folder") {
          // Versions of a dashboard, notebook or folder only hold its
          // appearance (restored above); notebook sheets keep their own ink
          // versions, a folder's files are never brought back or removed.
        } else if (p.kind === "document") {
          // The current state is kept as a version first (#943), as record
          // documents do – unless the latest version holds it already.
          const current = await one<{ state: Uint8Array | null; html: string }>(
            `SELECT state,html FROM documents WHERE page_id=?${sql.forUpdate()}`,
            p.id,
          );
          const latest = await one<{ html: string }>(
            "SELECT html FROM snapshots WHERE page_id=? ORDER BY created_at DESC,seq DESC LIMIT 1",
            p.id,
          );
          if (current && (current.state || current.html) && latest?.html !== current.html)
            await run(
              "INSERT INTO snapshots(id,page_id,state,html,title,created_by) VALUES(?,?,?,?,?,?)",
              id(),
              p.id,
              current.state || htmlState(current.html),
              current.html,
              p.title,
              user.id,
            );
          // A new generation that keeps the document's lineage: what another
          // device has not sent yet still merges (lib/document-lineage.ts).
          const restored = replacedState(current?.state, s.html);
          await run(
            "UPDATE documents SET state=?,html=?,generation=? WHERE page_id=?",
            restored.state,
            restored.html,
            id(),
            p.id,
          );
          documentChanged(p.id);
        } else {
          // Compressed or not (schema 195, lib/version-payload.ts).
          const data = JSON.parse(versionHtml(s));
          // Versions with restricted records are restored by owners only.
          if (
            (await pageRole(user, p)) !== "owner" &&
            (await one(
              "SELECT 1 FROM rows WHERE page_id=? AND access!='inherit'",
              p.id,
            ) ||
              data.rows.some(
                (r: { access?: string }) => r.access && r.access !== "inherit",
              ))
          )
            throw new HttpError(
              403,
              "Diese Version enthält Einträge mit eigenen Rechten. Nur Besitzer stellen sie wieder her.",
            );
          // Likewise with properties only some people read or write.
          if (
            (await pageRole(user, p)) !== "owner" &&
            (hasFieldAccess((await database(p.id)).fields) ||
              hasFieldAccess(data.database?.fields || []))
          )
            throw new HttpError(
              403,
              "Diese Version enthält Eigenschaften mit eigener Sichtbarkeit. Nur Besitzer stellen sie wieder her.",
            );
          await run(
            "UPDATE databases SET fields=?,views=?,version=version+1 WHERE page_id=?",
            // A version from before #868: its options get their colours.
            JSON.stringify(withOptionColors(data.database.fields)),
            JSON.stringify(data.database.views),
            p.id,
          );
          if (data.database.recordLayout)
            await run(
              "UPDATE databases SET record_layout=? WHERE page_id=?",
              JSON.stringify(parseRecordLayout(data.database.recordLayout)),
              p.id,
            );
          if (Array.isArray(data.comments))
            await run("DELETE FROM comments WHERE page_id=?", p.id);
          await run("DELETE FROM rows WHERE page_id=?", p.id);
          // The records keep the ticket numbers of the version (#1087): a
          // version from before numbers were taken over brings the old ones
          // back. New records continue after the highest.
          const restoredNumbers = new Map<string, number>(),
            restoredUsed = new Set<number>();
          let restoredHighest = 0;
          for (const r of data.rows as { id: string; number?: unknown }[])
            if (
              typeof r.number === "number" && Number.isInteger(r.number) && r.number >= 1 && r.number <= TICKET_MAX &&
              !restoredNumbers.has(r.id) && !restoredUsed.has(r.number)
            ) {
              restoredNumbers.set(r.id, r.number);
              restoredUsed.add(r.number);
              restoredHighest = Math.max(restoredHighest, r.number);
            }
          await raiseTicketCounter(p.id, restoredHighest);
          // "Version wiederhergestellt" in each record's activity (#1091);
          // the records keep their earlier entries (same ids).
          for (const r of data.rows)
            await withRowActivity({ k: "version" }, async () => await run(
              "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,content,icon,cover,recurrence,access,repeat,number) VALUES(?,?,?,?,COALESCE((SELECT id FROM users WHERE id=?),?),?,?,?,?,?,?,?,?)",
              r.id,
              p.id,
              JSON.stringify(r.cells),
              r.position,
              typeof r.created_by === "string" ? r.created_by : "",
              user.id,
              user.id,
              r.content || "",
              await restorableImage(p.id, r.icon, validateIcon),
              await restorableImage(p.id, r.cover, validateCover),
              typeof r.recurrence === "string" ? r.recurrence : "",
              ["readonly", "private"].includes(r.access) ? r.access : "inherit",
              typeof r.repeat === "string" && parseRepeat(r.repeat) ? r.repeat : "",
              restoredNumbers.get(r.id) ?? null,
            ), user.id);
          for (const r of data.rows)
            for (const g of Array.isArray(r.grants) ? r.grants : [])
              await run(
                "INSERT INTO row_grants(row_id,user_id,group_id,role) SELECT ?,?,?,? WHERE ? IN ('viewer','editor') ON CONFLICT DO NOTHING",
                r.id,
                String(g.user_id || ""),
                String(g.group_id || ""),
                String(g.role),
                String(g.role),
              );
          // The restored records' tasks (removed with the old rows).
          await reindexRowTasks(user, p, data.rows.map((r: { id: string }) => r.id));
          if (Array.isArray(data.rowTemplates)) {
            await run("DELETE FROM row_templates WHERE page_id=?", p.id);
            for (const t of data.rowTemplates)
              await run(
                "INSERT INTO row_templates(id,page_id,name,cells,html,is_default,created_by) VALUES(?,?,?,?,?,?,?)",
                // Its own id where it is free: views and automations name it.
                uuid.safeParse(t.id).success && !(await one("SELECT 1 FROM row_templates WHERE id=?", t.id)) ? t.id : id(),
                p.id,
                t.name,
                JSON.stringify(t.cells),
                t.html,
                t.is_default,
                user.id,
              );
          }
          if (Array.isArray(data.inlineThreads)) {
            const restoredThreads = archivedThreadsSchema.parse(
              data.inlineThreads,
            );
            const restoredRows = new Map<string, string>(
              data.rows.map((r: { id: string }) => [r.id, r.id]),
            );
            for (const t of restoredThreads) {
              if (!t.row_id || !restoredRows.has(t.row_id))
                throw new HttpError(
                  400,
                  "Ungültiger Eintragskommentar in der Version.",
                );
              await ensureRowDocument((await requireRow(user, p.id, t.row_id)).row);
            }
            await importInlineComments(p.id, restoredThreads, restoredRows, user.id);
          }
          if (data.formConfig)
            await run(
              "UPDATE forms SET config=? WHERE page_id=?",
              JSON.stringify(cleanFormConfigTexts(formConfigSchema.parse(data.formConfig))),
              p.id,
            );
          // Done rule, workflow, automations and the issue sync's status
          // mapping as they were with these options (#173).
          await restoreVersionSettings(user, p.id, data);
          if (Array.isArray(data.comments))
            for (const c of data.comments)
              await run(
                "INSERT INTO comments(id,page_id,row_id,author_id,body,resolved,created_at,rich_body,version,edited_at,import_author,import_ref,internal,system) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                c.id,
                p.id,
                c.row_id,
                c.author_id,
                c.body,
                c.resolved,
                c.created_at,
                // Formatted comments (#450); versions before schema 125 have none.
                typeof c.rich_body === "string" ? c.rich_body : null,
                // Edits (#450); versions before schema 126 have none.
                Number(c.version) > 0 ? Number(c.version) : 1,
                typeof c.edited_at === "string" ? c.edited_at : null,
                // Imported comments (#1263); versions before schema 208 have none.
                typeof c.import_author === "string" ? c.import_author : null,
                // Notes of a ticket import (#1285); versions before schema 212 have none.
                typeof c.import_ref === "string" ? c.import_ref : null,
                Number(c.internal) === 1 ? 1 : null,
                Number(c.system) === 1 ? 1 : null,
              );
          await restoreRelationPairs(user, p.id, data.relationPairs);
          // Tag-backed properties: values become tags again where allowed (#79).
          await reconcileTagFields(user, p.id);
        }
        await run(
          "UPDATE pages SET title=?,updated_at=? WHERE id=?",
          // A version of unsent changes is named after the device, not the page.
          s.kind === "unsent" ? p.title : s.title, nowText(),
          p.id,
        );
        break;
      }
      case "database.update": {
        const autoKept = await autoDatabaseSnapshot(user, await write());
        const d = await database(pid());
        if (b.version !== d.version)
          throw new HttpError(
            409,
            "Die Datenbank wurde zwischenzeitlich geändert. Bitte neu laden.",
          );
        // Properties hidden from this person stay as they are; only owners
        // change who reads and writes a property (lib/field-access.ts).
        const fields = await mergeHiddenFields(
          user,
          await write(),
          z.array(field).min(1).max(80).parse(b.fields),
          d.fields,
        );
        if (fields.length > 80)
          throw new HttpError(400, "Zu viele Eigenschaften.");
        // The title stays a property one can type (#463).
        assertEditableTitle(fields, d.fields);
        await validateFieldAccess(user, await write(), fields, d.fields);
        // "Filter beim Auswählen" of relations (#1709): only conditions that
        // work, and those hidden from this person as they were.
        await keepPickerFilters(user, await write(), fields, d.fields);
        // "Pflichtfeld" with conditions (#1953): the same for its conditions.
        await keepRequiredRules(user, await write(), fields, d.fields);
        // A new option written like another one of its property (case and
        // accents aside) would be a second "Erledigt" (#423).
        const twin = duplicateNewOptions(fields, d.fields);
        if (twin)
          throw new HttpError(
            400,
            `Die Option „${twin.option}“ gibt es in „${fields.find((f) => f.id === twin.field)?.name ?? ""}“ schon.`,
          );
        // A button (#2087) stays one, and nothing becomes one: it has no values.
        cleanButtons(fields, d.fields);
        // "Mit Uhrzeit" off is stored as `noTime: true` on date properties only (#327).
        cleanNoTime(fields);
        // "Mehrere Personen" (#535) only on person properties.
        cleanMultiPerson(fields);
        // "Bei den Unterseiten zeigen" (#2013) only on relations.
        cleanShowWithSubPages(fields);
        // AI properties: references, output types, who automatic updates run as.
        const aiChanges = await prepareAiFields(user, await write(), fields, d.fields);
        if (
          d.fields.some((old) =>
            fields.some((next) => next.id === old.id && next.name !== old.name),
          )
        ) {
          // Record templates saved before placeholders were stored by id:
          // their "{{Old name}}" becomes the id, so the rename keeps them.
          await storeTemplateNames(pid(), d.fields);
          for (const next of fields) {
            const old = d.fields.find((f) => f.id === next.id);
            if (
              next.type === "formula" &&
              next.formula &&
              next.formula === old?.formula
            )
              next.formula = field.shape.formula.parse(
                rewriteFormulaReferences(next.formula, d.fields, "store"),
              );
          }
        }
        const currentFields = new Set(fields.map((f) => f.id)),
          deletedFields = new Set(
            d.fields.filter((f) => !currentFields.has(f.id)).map((f) => f.id),
          );
        // Another type: the database as it was stays a version "Rückgängig"
        // brings the values back from (lib/type-undo.ts).
        const typeVersion = await versionBeforeTypes(pid(), d.fields, fields);
        const typesBack =
          b.undoTypes === undefined ? null : await valuesBeforeTypes(user, pid(), uuid.parse(b.undoTypes), d.fields, fields);
        const versionKept = autoKept || !!typeVersion;
        // A removed property's values leave the records with it (its read
        // rule goes too, lib/removed-field-values.ts): the database as it
        // was stays a version first.
        if (!versionKept && ((await holdsValues(pid(), [...deletedFields])) || (await pairedFields(pid(), [...deletedFields]))))
          await databaseSnapshot(user, await write());
        // Conditions on properties hidden from this person: the ones a view
        // already had stay (they are its owner's), new ones are left out –
        // the person cannot see what they would select, and every read
        // treats those properties as empty for them (lib/field-access.ts).
        const hiddenProps = await hiddenFieldsFor(user, await write(), d.fields);
        const conditionKey = (f: Filter) =>
          JSON.stringify([f.field, f.op, f.value, f.timeZone ?? null, f.days ?? null, f.values ?? null, f.to ?? null]);
        const keptHidden = new Map<string, Set<string>>();
        if (hiddenProps.size)
          for (const old of d.views) {
            const keys = new Set<string>();
            const collect = (f: Filter) => {
              if (hiddenProps.has(f.field)) keys.add(conditionKey(f));
              return f;
            };
            (old.filters || []).forEach(collect);
            if (old.filterGroup) transformFilterGroup(old.filterGroup, collect);
            keptHidden.set(old.id, keys);
          }
        const cleanFilter = (viewId: string) => (f: Filter) => {
          if (deletedFields.has(f.field)) return null;
          if (!currentFields.has(f.field))
            throw new HttpError(
              400,
              "Filter verweist auf eine unbekannte Eigenschaft.",
            );
          if (hiddenProps.has(f.field) && !keptHidden.get(viewId)?.has(conditionKey(f))) return null;
          return f;
        };
        const views = z
          .array(view)
          .min(1)
          .max(30)
          .parse(b.views)
          .map((v) => ({
            ...v,
            filters: v.filters.flatMap((f) => (cleanFilter(v.id)(f) ? [f] : [])),
            sorts: v.sorts.filter((s) => !deletedFields.has(s.field)),
            ...(v.groupLevels
              ? {
                  groupLevels: v.groupLevels.filter(
                    (fid) => !deletedFields.has(fid),
                  ),
                }
              : {}),
            ...(v.filterGroup
              ? {
                  filterGroup: transformFilterGroup(v.filterGroup, cleanFilter(v.id)),
                }
              : {}),
          }));
        if (
          new Set(fields.map((f) => f.id)).size !== fields.length ||
          new Set(views.map((v) => v.id)).size !== views.length
        )
          throw new HttpError(400, "Doppelte Eigenschaft oder Ansicht.");
        // No new view of a type switched off for the instance (#386); the
        // views that exist stay as they are.
        // Nor of a type switched off for the workspace, nor a property of a
        // switched-off block (the time property, #836).
        const dbWorkspace = (await write()).workspace_id;
        const instanceOff = await modulesOff(),
          workspaceOff = await workspaceModulesOff(dbWorkspace);
        // A Flowlet's state and bindings stay as stored (database.flowlet).
        keepFlowletViews(views, d.views);
        const offView = addedOffViews(instanceOff, d.views, views) ?? addedOffFields(instanceOff, d.fields, fields);
        if (offView) throw moduleOffError(offView);
        const workspaceOffView = addedOffViews(workspaceOff, d.views, views) ?? addedOffFields(workspaceOff, d.fields, fields);
        if (workspaceOffView) throw workspaceModuleOffError(workspaceOffView);
        if (fields.filter((f) => f.type === "aliases").length > 1)
          throw new HttpError(400, "Eine Datenbank hat höchstens eine Alias-Eigenschaft.");
        // Aliases weigh like the title in the search: index the records again
        // when the aliases property changes.
        if (aliasField(fields)?.id !== aliasField(d.fields)?.id)
          await run("INSERT INTO search_dirty SELECT page_id,id FROM rows WHERE page_id=? ON CONFLICT DO NOTHING", pid());
        // Renamed options: records, views, settings and forms follow
        // (before the done rule is copied to progress properties).
        afterCommit.push(...(await applyOptionRenames(user, await write(), d.fields, fields, views, b.optionRenames)));
        prepareSubtaskFields(await write(), fields, await databaseSettings(pid()));
        // Multi-selects with the workspace's tags as options (#79).
        await prepareTagFields(user, await write(), fields, d.fields);
        // A text property that becomes a select or multi-select (#1410):
        // its values become the options (before they get their colours).
        const optionConversions = await prepareOptionConversions(user, await write(), d.fields, fields);
        // Option colours (#242): new options get the next colour, renamed
        // ones keep theirs.
        colorOptions(fields, d.fields, optionRenamesSchema.parse(b.optionRenames ?? []));
        // Defaults (#411): only where they fit the property; renamed
        // options take theirs along.
        cleanDefaults(fields, optionRenamesSchema.parse(b.optionRenames ?? []));
        // "Pflichtfeld" (#443): only where the property can be required.
        cleanRequired(fields, d.fields);
        await validateDatabaseRelations(user, await write(), fields, d.fields);
        await validateTicketPrefix(await write(), fields);
        for (const v of views) {
          try {
            if (v.calculations)
              v.calculations = validateCalculations(
                v.calculations,
                fields,
                d.fields,
              );
          } catch (error) {
            throw new HttpError(400, (error as Error).message);
          }
          if (
            v.gallery?.cover === "field" &&
            !fields.some(
              (f) => f.id === v.gallery!.fieldId && f.type === "files",
            )
          ) {
            if (d.fields.some((f) => f.id === v.gallery!.fieldId))
              v.gallery = { ...v.gallery, cover: "none", fieldId: undefined };
            else
              throw new HttpError(
                400,
                "Galerie verweist auf eine unbekannte Bildeigenschaft.",
              );
          }
        }
        await validateViewRowOrders(pid(), views);
        // Changed read rules change what search may index, so does "In
        // Suche einbeziehen" (#1170).
        if (
          JSON.stringify(d.fields.map((f) => [f.id, f.access?.read ?? null, f.searchable ?? true])) !==
          JSON.stringify(fields.map((f) => [f.id, f.access?.read ?? null, f.searchable ?? true]))
        ) {
          await run(
            "INSERT INTO search_dirty(page_id,row_id) SELECT page_id,id FROM rows WHERE page_id=? ON CONFLICT DO NOTHING",
            pid(),
          );
          await run(
            "INSERT INTO ai_embed_dirty(page_id,row_id) SELECT page_id,id FROM rows WHERE page_id=? UNION ALL SELECT ?,'' WHERE true ON CONFLICT DO NOTHING",
            pid(),
            pid(),
          );
        }
        // Another type: values the new one can hold are written its way.
        await convertTypes(user, await write(), d.fields, fields);
        // Formatted text (#126): a property that becomes or stops being
        // formatted text keeps its values' text.
        await convertFormattedValues(pid(), d.fields, fields);
        // "Mehrere Personen" switched on or off (#535): lists or the first person.
        await convertPersonValues(pid(), d.fields, fields);
        // …and the records' values take the options' spelling (#1410).
        await applyOptionConversions(pid(), optionConversions, fields);
        // "Vorhandene Nummern übernehmen" (#1087): a text or number property
        // that becomes the ticket number gives the records its values as
        // their numbers; `copyName` keeps the old values in a new text
        // property. The database as it was stays a version.
        if (b.ticketTakeover !== undefined && b.ticketTakeover !== null) {
          const takeover = z
            .object({ fieldId: z.string().max(100), copyName: z.string().trim().min(1).max(200).optional() })
            .parse(b.ticketTakeover);
          const before = d.fields.find((f) => f.id === takeover.fieldId),
            after = fields.find((f) => f.id === takeover.fieldId);
          if (!before || !after || after.type !== "id" || !TAKEOVER_TYPES.includes(before.type))
            throw new HttpError(400, "Nummern übernimmt nur eine Text- oder Zahl-Eigenschaft, die zur Ticketnummer wird.");
          let copy: Field | undefined;
          if (takeover.copyName) {
            if (fields.length >= 80) throw new HttpError(400, "Zu viele Eigenschaften.");
            const taken = new Set(fields.map((f) => f.name.trim().toLocaleLowerCase()));
            let name = takeover.copyName.replace(/\s+/g, " ");
            for (let n = 2; taken.has(name.toLocaleLowerCase()); n++) name = `${takeover.copyName.slice(0, 190)} ${n}`;
            copy = { id: crypto.randomUUID(), name, type: "text" };
            fields.splice(fields.indexOf(after) + 1, 0, copy);
          }
          if (!typeVersion) await databaseSnapshot(user, await write());
          // One entry per record in its activity, not one per value (#1091).
          const numbers = await withRowActivity({ k: "tickets" }, () => takeOverTicketNumbers(pid(), before, d.fields, copy), user.id);
          result = { ticketNumbers: numbers, ...(copy ? { copyField: copy.id } : {}) };
        }
        await typesBack?.values();
        if (typeVersion) result = { ...(result as object), typeVersion: await keepTypeVersion(user, await write(), typeVersion) };
        await run(
          "UPDATE databases SET fields=?,views=?,version=version+1 WHERE page_id=?",
          JSON.stringify(fields),
          JSON.stringify(views),
          pid(),
        );
        await typesBack?.pairs();
        await dropCells(pid(), (key) => deletedFields.has(key), [...deletedFields]);
        // "Rückgängig" of a removal (lib/undo.ts): the values come back
        // from the version kept above.
        if (b.restoreValues === true) await restoreRemovedValues(pid(), d.fields, fields, user);
        await forgetAiFields(pid(), aiChanges.removed);
        await configureRelation(user, pid(), d.version, b.relation);
        // A new "Letzter Kontakt" / "Nächster Schritt" (#1440): filled at once.
        if (fields.some((f) => (f.type === "last_contact" || f.type === "next_step") && !d.fields.some((o) => o.id === f.id && o.type === f.type)))
          await (await import("./record-contact-server")).refreshRecordContacts(pid());
        break;
      }
      case "row.schedule":
        result = await scheduleRow(user, pid(), b);
        break;
      case "timeline.cascade":
        result = await cascadeTimeline(user, pid(), b);
        break;
      case "timeline.link":
        result = await linkTimeline(user, pid(), b);
        break;
      case "timeline.unlink":
        result = await unlinkTimeline(user, pid(), b);
        break;
      case "timeline.restore":
        result = await restoreTimeline(user, pid(), b);
        break;
      // The workspace's bibliography (citations).
      case "citation.import":
        result = await importBibliography(user, b);
        break;
      case "citation.remove":
        result = await removeFromBibliography(user, b);
        break;
      case "row.move":
        result = await moveRow(user, pid(), b);
        break;
      case "rows.transfer": {
        // Copy or move records into another database.
        const p = await requirePage(user, pid());
        await autoDatabaseSnapshot(user, p);
        result = await transferRows(user, p.id, b);
        break;
      }
      case "rows.bulk":
        result = await bulkRows(user, pid(), b);
        break;
      case "rows.linkCheck": {
        // "Links prüfen" (#1176): results written into the records.
        const p = await write();
        // Several records at once: a version to go back to, as rows.bulk.
        if (Array.isArray(b.rows) && b.rows.length > 1) await databaseSnapshot(user, p);
        else await autoDatabaseSnapshot(user, p);
        result = await writeLinkResults(user, p, (await database(p.id)).fields, b);
        break;
      }
      case "row.create": {
        await autoDatabaseSnapshot(user, await write());
        const selectedTemplate = await selectedRowTemplate(pid(), b.templateId, b.templateOptional === true);
        const rid = b.rowId ? uuid.parse(b.rowId) : id();
        // A template opened for editing keeps its placeholders, with the
        // properties' current names (lib/record-template-apply.ts).
        const template =
          selectedTemplate && b.rawTemplate === true
            ? { ...selectedTemplate, ...rawTemplate(selectedTemplate, (await database(pid())).fields, rid) }
            : selectedTemplate;
        let given = z.record(z.string(), z.unknown()).parse(b.cells || {});
        // An API token's values are checked like every edit (#1563); not for
        // the repeat of a call that already made the record.
        if (user.apiScope && !withinTransaction && !(b.rowId && (await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", uuid.parse(b.rowId), pid()))))
          given = await checkedNewCells(user, await write(), (await database(pid())).fields, given);
        await assertFieldsWritable(user, await write(), (await database(pid())).fields, Object.keys(given));
        // No value for a button, e.g. of a record made on an older version (#2087).
        given = withoutButtonCells((await database(pid())).fields, given);
        // A date property without time takes no time (#327).
        assertNoNewTimes((await database(pid())).fields, given);
        // Anything else that is no date is refused as in row.update – not in
        // a record made offline (its `createdAt` is a number), which would
        // hold up the device's queue, and not from the server's own steps.
        if (!withinTransaction && typeof b.createdAt !== "number") assertDates((await database(pid())).fields, given);
        // Tag-backed properties: tag names, new ones only where allowed (#79).
        Object.assign(given, await tagCells(user, await write(), (await database(pid())).fields, given, true));
        // The record's notes (#1285, lib/record-import.ts): its comment
        // history, added as imported comments once the record is there.
        const notes = b.notes === undefined || b.notes === null ? null : parseNotes(user, b.notes);
        const withNotes = async (rowId: string) => (notes ? { notes: await importNotes(user, pid(), rowId, notes) } : {});
        // Importing tickets through the API (#1263, lib/record-import.ts):
        // `match` updates the one record whose key property has the key of
        // `cells` instead of adding a second one (as rows.import `match`,
        // lib/import-update.ts); several such records change nothing (409).
        if (b.match !== undefined && b.match !== null) {
          const match = importMatchInput.parse(b.match);
          const fieldsNow = (await database(pid())).fields;
          const [step] = await planImportMatch(user, await write(), fieldsNow, match, [given]);
          if (step.kind === "skip") {
            if (step.reason === "noKey") throw new HttpError(400, "Der Eintrag hat keinen Wert in der Schlüsseleigenschaft.");
            if (step.reason === "readOnly") throw new HttpError(403, "Den Eintrag mit diesem Schlüssel darfst du nur lesen.");
            if (step.reason === "notAdded") throw new HttpError(404, "Kein Eintrag hat diesen Schlüssel.");
            throw new HttpError(409, "Mehrere Einträge haben diesen Schlüssel, nichts wurde geändert.");
          }
          if (step.kind === "update") {
            validateImportedCells(fieldsNow, given, typeof b.timeZone === "string" ? b.timeZone : undefined);
            const changed = await applyImportUpdates(user, await write(), fieldsNow, match.fieldId, [{ id: step.id, cells: given }]);
            result = { id: step.id, status: changed.changed.has(step.id) ? "updated" : "unchanged", ...(await withNotes(step.id)) };
            break;
          }
        }
        // The original creation time (#1263): an ISO text from an API token
        // with write access. A number is the time a record was made offline
        // (only for its defaults, creationTime).
        const historical = typeof b.createdAt === "string" ? (requireImportToken(user), importedTime(b.createdAt)) : null;
        // Contacts: the display name from the names (lib/contacts.ts).
        // A template fills only properties this person may change, like
        // row.template.apply (lib/field-access.ts).
        // A template's date with a time keeps only its day for a property
        // without time (#327).
        const fromTemplate = template
          ? withoutNewTimes(
              (await database(pid())).fields,
              stripCells(JSON.parse(template.cells) as Record<string, unknown>, await unwritableFieldIds(user, await write(), (await database(pid())).fields)),
              typeof b.timeZone === "string" ? b.timeZone : undefined,
            )
          : {};
        // Properties still without a value get their default (#411); a
        // record made offline counts "Heute"/"Jetzt" from when it was made.
        // "+ Neu" in a filtered view (#828): the values its filters ask for
        // (lib/filter-cells.ts, worked out by the app), each checked with
        // this person's rights; one that does not pass is left out. Over the
        // template's, under the ones given.
        const fromFilters =
          b.filterCells && typeof b.filterCells === "object" && !Array.isArray(b.filterCells)
            ? await validFilterCells(
                user,
                await write(),
                (await database(pid())).fields,
                Object.fromEntries(Object.entries(b.filterCells as Record<string, unknown>).filter(([key]) => !(key in given))),
              )
            : {};
        const withDefault = withDefaults(await ruledFields(user, await write(), (await database(pid())).fields), { ...fromTemplate, ...fromFilters, ...given }, {
          creator: user.id,
          timeZone: typeof b.timeZone === "string" ? b.timeZone : undefined,
          now: historical ?? creationTime(b.createdAt),
        });
        const cells = await contactCellsFor(pid(), (await database(pid())).fields, {}, withDefault, Object.keys(given));
        // People in their property's shape (#535): a list with "Mehrere
        // Personen", else one id – whatever the template or caller gave.
        for (const f of (await database(pid())).fields)
          if (f.type === "person" && cells[f.id] !== undefined && cells[f.id] !== null) cells[f.id] = personCell(f, personIds(cells[f.id]));
        // Aliases follow their limits (lib/aliases.ts).
        const aliasProperty = aliasField((await database(pid())).fields);
        if (aliasProperty && cells[aliasProperty.id] !== undefined)
          cells[aliasProperty.id] = parseAliases(Array.isArray(cells[aliasProperty.id]) ? cells[aliasProperty.id] : aliasList(cells[aliasProperty.id]));
        if (JSON.stringify(cells).length > 200000)
          throw new HttpError(413, "Eintrag zu groß.");
        // Records created offline bring their own id; a repeat is a no-op.
        if (b.rowId) {
          const existing = await one<{ page_id: string }>(
            "SELECT page_id FROM rows WHERE id=?",
            rid,
          );
          if (existing?.page_id === pid()) {
            result = { id: rid, ...(await withNotes(rid)) };
            break;
          }
          if (
            existing ||
            await one("SELECT 1 FROM row_trash WHERE id=?", rid)
          )
            throw new HttpError(409, "Diese Kennung ist bereits vergeben.");
        }
        // An existing ticket number (#1263): kept when no record has it;
        // the counter moves past it.
        let number: number | null = null;
        if (b.ticketNumber !== undefined && b.ticketNumber !== null && b.ticketNumber !== "") {
          if (!(await database(pid())).fields.some((f) => f.type === "id")) throw new HttpError(400, "Diese Datenbank hat keine Ticketnummer.");
          const keep = await keepTicketNumbers(pid(), [b.ticketNumber], [0]);
          if (keep.errors.get(0) === "ticketTaken") throw new HttpError(409, "Diese Ticketnummer ist schon vergeben.");
          if (keep.errors.has(0)) throw new HttpError(400, "Keine gültige Ticketnummer.");
          number = keep.numbers.get(0) ?? null;
        }
        await run(
          `INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,number${historical !== null ? ",created_at" : ""}) VALUES(?,?,?,?,?,?,?${historical !== null ? ",?" : ""})`,
          rid,
          pid(),
          JSON.stringify(cells),
          Date.now(),
          user.id,
          user.id,
          number,
          ...(historical !== null ? [nowText(historical)] : []),
        );
        if (historical !== null) await audit(user.id, "row.import.createdAt", pid(), `row=${rid} createdAt=${new Date(historical).toISOString()}`);
        if (template)
          await replaceRowDocument(
            rid,
            b.rawTemplate === true
              ? template.html
              : (await fillNewRecord({ page: await write(), rowId: rid, template, actor: user, zone: typeof b.timeZone === "string" ? b.timeZone : undefined })),
            user.id,
          );
        // A record made offline (#370): its document starts blank with the
        // generation the device chose, so what was written in it offline
        // (row.document.sync right after) and an editor still open there
        // go on with the same document.
        else if (b.rowId && b.documentGeneration !== undefined)
          await run(
            "INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
            rid,
            htmlState(""),
            "<p></p>",
            uuid.parse(b.documentGeneration),
          );
        await afterContactWrite(pid(), rid);
        await rowCreated(user, await requirePage(user, pid()), rid);
        result = { id: rid, ...(b.match !== undefined && b.match !== null ? { status: "created" } : {}), ...(number !== null ? { number } : {}), ...(await withNotes(rid)) };
        break;
      }
      case "row.document.sync": {
        const { changed, newer, ...synced } = (await syncRowDocument(
          user,
          pid(),
          uuid.parse(b.rowId),
          b.generation,
          b.update,
          b.revision,
          b.olderEditor === true,
        )) as { state: string; changed: boolean; newer: boolean };
        edited = changed;
        {
          const stored = await one<{ state: Uint8Array }>(
            "SELECT state FROM row_documents WHERE row_id=?",
            uuid.parse(b.rowId),
          );
          if (stored) {
            const rowDoc = new Y.Doc();
            Y.applyUpdate(rowDoc, stored.state);
            await syncDocTasks(user, await requirePage(user, pid()), uuid.parse(b.rowId), rowDoc);
            rowDoc.destroy();
          }
        }
        result = { ...synced, state: liveDiff(synced.state, b.vector) };
        const key = documentKey(pid(), uuid.parse(b.rowId), String(b.generation));
        const update = String(b.update);
        afterCommit.push(() => publishDocumentUpdate(key, update, liveClient(b.client), newer));
        break;
      }
      case "row.document.rescue": {
        const rowId = uuid.parse(b.rowId);
        const { update, ...rescued } = await rescueRowDocument(user, pid(), rowId, b);
        if (update) {
          const key = documentKey(pid(), rowId, rescued.generation);
          afterCommit.push(() => publishDocumentUpdate(key, update));
        }
        result = rescued;
        break;
      }
      case "row.snapshot":
        result = await snapshotRow(user, pid(), uuid.parse(b.rowId));
        break;
      case "row.snapshot.restore":
        await restoreRow(user, pid(), uuid.parse(b.rowId), b.snapshotId);
        break;
      case "row.template.save":
        result = await saveRowTemplate(user, pid(), uuid.parse(b.rowId), b.name, b.replaceId);
        break;
      case "row.template.apply": {
        // A record template on an existing record, by hand: fills empty
        // properties and an empty document, or appends below the text.
        const { input, page: p, row, template } = await prepareManualApply(user, pid(), b);
        await autoDatabaseSnapshot(user, p);
        const fieldsNow = (await database(pid())).fields;
        const applied = await applyTemplate({
          page: p,
          row,
          template,
          actor: user,
          mode: input.mode,
          zone: input.timeZone,
          snapshotId: input.snapshotId,
          strict: true,
          // Only properties this person may change, with values that fit.
          keep: async (f, value) => {
            try {
              return (await validateCellPatch(user, p, fieldsNow, { [f.id]: value }))[f.id];
            } catch {
              return undefined;
            }
          },
        });
        if (Object.keys(applied.cells).length) {
          const before = JSON.parse(String(row.cells));
          const cells = await contactCellsFor(pid(), fieldsNow, before, { ...before, ...applied.cells }, Object.keys(applied.cells));
          await run(
            "UPDATE rows SET cells=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?",
            JSON.stringify(cells), nowText(),
            user.id,
            row.id,
          );
          await rowChanged(user, p, row.id, before, cells, fieldsNow);
          await afterContactWrite(pid(), row.id);
        }
        result = { document: applied.document, cells: Object.keys(applied.cells) };
        break;
      }
      case "row.template.default":
        await manageRowTemplate(
          user,
          pid(),
          b.templateId,
          "default",
          b.enabled === true,
        );
        break;
      case "row.template.delete":
        await manageRowTemplate(user, pid(), b.templateId, "delete");
        break;
      case "rows.import": {
        // The database's version before the import (once per editing
        // session): an import has no "Rückgängig", a large one comes in
        // several calls (lib/import-batches.ts).
        await autoDatabaseSnapshot(user, await write());
        const imported = z
          .array(z.record(z.string(), z.unknown()))
          .max(5000)
          .parse(b.rows);
        // An API token's rows are checked like every edit (#1563), before
        // anything changes.
        if (user.apiScope && !withinTransaction) {
          const now = (await database(pid())).fields;
          await checkImportedRows(user, await write(), [...now, ...importNewFields(now, b.newFields)], imported, relationMatchKeys(b.relationMatch));
        }
        // Columns no property took become properties first (#779,
        // lib/import-mapping.ts) – with the right database.update needs to
        // add one: writing the database page (above); an embedding never
        // changes its source's properties (lib/linked-databases.ts).
        const newFields = importNewFields((await database(pid())).fields, b.newFields);
        if (newFields.length) {
          await autoDatabaseSnapshot(user, await write());
          await run(
            "UPDATE databases SET fields=?,version=version+1 WHERE page_id=?",
            JSON.stringify([...(await database(pid())).fields, ...newFields]),
            pid(),
          );
        }
        await assertFieldsWritable(
          user,
          await write(),
          (await database(pid())).fields,
          new Set(imported.flatMap((cells) => Object.keys(cells))),
        );
        // Ticket numbers from the file (#1087): the cells of the ticket
        // number property hold them; with `ticketFloor` (the file's highest
        // number) they become the records' numbers, else they are dropped.
        // Update by a key column (#1175, lib/import-update.ts): no ticket
        // numbers from the file then (their records keep theirs).
        const match = b.match === undefined || b.match === null ? null : importMatchInput.parse(b.match);
        if (match && b.ticketFloor !== undefined && b.ticketFloor !== null)
          throw new HttpError(400, "Ticketnummern übernimmt nur ein Import, der neue Einträge hinzufügt.");
        const ticketField = (await database(pid())).fields.find((f) => f.type === "id");
        if (newFields.some((f) => f.type === "id")) await validateTicketPrefix(await write(), (await database(pid())).fields);
        const ticketValues = ticketField ? imported.map((cells) => cells[ticketField.id]) : [];
        if (ticketField) for (const cells of imported) delete cells[ticketField.id];
        // No values for buttons (#2087).
        for (const f of (await database(pid())).fields) if (f.type === "button") for (const cells of imported) delete cells[f.id];
        // Importing tickets through the API (#1263, lib/record-import.ts):
        // `keepTicketNumbers` keeps each added record's own number or
        // reports it (taken, unreadable) – instead of `ticketFloor`, which
        // gives such records new numbers; also with `match`.
        const keepTickets = b.keepTicketNumbers === true;
        if (keepTickets && b.ticketFloor !== undefined && b.ticketFloor !== null)
          throw new HttpError(400, "Ticketnummern behält ein Import entweder mit keepTicketNumbers oder mit ticketFloor.");
        if (keepTickets && !ticketField) throw new HttpError(400, "Diese Datenbank hat keine Ticketnummer.");
        const ticketNumbers =
          ticketField && b.ticketFloor !== undefined && b.ticketFloor !== null
            ? await importTicketNumbers(pid(), ticketValues, z.number().int().min(0).max(TICKET_MAX).parse(b.ticketFloor))
            : null;
        // Relations matched by another property of their database (#1268,
        // lib/import-relations.ts): those cells hold values of that
        // property, which become the ids of the one record each finds.
        const relationMatch = b.relationMatch === undefined || b.relationMatch === null ? null : relationMatchInput.parse(b.relationMatch);
        const relations = relationMatch ? await applyRelationMatch(user, await write(), (await database(pid())).fields, relationMatch, imported) : null;
        // The records' original creation times (#1263), by index: API
        // tokens with write access only, not in the future, not before 1970;
        // only for added records (an updated one keeps its own).
        const createdAt = b.createdAt === undefined || b.createdAt === null ? null : z.array(z.string().max(40).nullable()).max(imported.length).parse(b.createdAt);
        if (createdAt?.some((value) => value !== null)) requireImportToken(user);
        const createdTimes = createdAt?.map((value) => (value === null ? null : importedTime(value))) ?? [];
        // The records' notes (#1285), by index: each record's comment
        // history, added as imported comments after the records (API tokens
        // with write access only; at most NOTES_PER_CALL in one call).
        const notesGiven = b.notes === undefined || b.notes === null ? null : z.array(z.array(z.unknown()).nullable()).max(imported.length).parse(b.notes);
        if (notesGiven && notesGiven.reduce((n, list) => n + (list?.length ?? 0), 0) > NOTES_PER_CALL)
          throw new HttpError(413, "Höchstens 10.000 Notizen pro Aufruf.");
        const notesByIndex: (ImportNote[] | null)[] = notesGiven?.map((list) => (list === null ? null : parseNotes(user, list))) ?? [];
        // Values missing from select properties become options (and a
        // different letter case takes the option's spelling).
        const options = addImportedOptions((await database(pid())).fields, imported);
        const importFields = options.fields;
        // `skipUnreadable`: values their property cannot hold are left out
        // and counted, instead of refusing the import (lib/import-unread.ts).
        const unreadable = b.skipUnreadable === true ? { count: 0, values: [] as UnreadValue[] } : null;
        const leftOut = new Map<number, string[]>();
        imported.forEach((cells, i) =>
          validateImportedCells(
            importFields,
            cells,
            typeof b.timeZone === "string" ? b.timeZone : undefined,
            unreadable
              ? (f, value) => {
                  if (unreadable.count++ < UNREAD_SHOWN) unreadable.values.push(unreadValue(i, f, value));
                  leftOut.set(i, [...(leftOut.get(i) ?? []), f.id]);
                }
              : undefined,
          ),
        );
        if (options.added.length) {
          await autoDatabaseSnapshot(user, await write());
          await run(
            "UPDATE databases SET fields=?,version=version+1 WHERE page_id=?",
            JSON.stringify(importFields),
            pid(),
          );
        }
        // Optional: each record's document (HTML, sanitized), by the
        // index of its record – the AI flashcards of a deck that reads a
        // side from the documents (lib/ai/flashcards.ts, #342).
        const documents = z
          .array(z.string().max(200000).nullable())
          .max(imported.length)
          .optional()
          .parse(b.documents);
        // Optional: each record's content as text from a column of the
        // file (#1096, lib/import-content.ts) – Markdown converted, else a
        // paragraph per line; a document of `documents` wins.
        const contents = z
          .array(z.string().max(IMPORT_CONTENT_MAX).nullable())
          .max(imported.length)
          .optional()
          .parse(b.contents);
        // With `match`: the rows whose key has its record update it, the
        // others are added (or skipped); `contents` and `documents` go only
        // with the added ones.
        const plan = match ? await planImportMatch(user, await write(), importFields, match, imported) : null;
        // A record that is updated keeps the value it has there.
        plan?.forEach((p, i) => {
          if (p.kind === "update") for (const key of leftOut.get(i) ?? []) delete imported[i][key];
        });
        const updates = plan ? plan.flatMap((p, i) => (p.kind === "update" ? [{ id: p.id, cells: imported[i] }] : [])) : [];
        const toAdd = plan ? plan.flatMap((p, i) => (p.kind === "add" ? [i] : [])) : imported.map((_, i) => i);
        // Kept ticket numbers: a record whose number is taken or unreadable
        // is not added (an error of that record).
        const kept = keepTickets ? await keepTicketNumbers(pid(), ticketValues, toAdd) : null;
        const adding = kept ? toAdd.filter((i) => !kept.errors.has(i)) : toAdd;
        const changed = updates.length ? await applyImportUpdates(user, await write(), importFields, match!.fieldId, updates) : { updated: 0, unchanged: 0, changed: new Set<string>() };
        const newIds = new Map(adding.map((i) => [i, id()] as const));
        result = {
          imported: adding.length,
          newOptions: options.added,
          ...(newFields.length ? { newFields: newFields.map((f) => f.id) } : {}),
          ...(relations ? { relations } : {}),
          ...(unreadable ? { unreadable } : {}),
          ...(plan
            ? {
                updated: changed.updated,
                unchanged: changed.unchanged,
                skipped: Object.fromEntries(
                  (["duplicateInFile", "duplicateInDatabase", "noKey", "readOnly", "notAdded"] as const).map((reason) => [
                    reason,
                    plan.filter((p) => p.kind === "skip" && p.reason === reason).length,
                  ]),
                ),
              }
            : {}),
          // `report: true` (#1263): what became of each row, by its index –
          // an importer needs the new records' ids for their comments.
          ...(b.report === true
            ? {
                results: imported.map((_, i) => {
                  const step = plan?.[i];
                  const error = kept?.errors.get(i);
                  if (error) return { index: i, status: "error", reason: error };
                  if (step?.kind === "skip") return { index: i, status: step.reason === "notAdded" ? "skipped" : "error", reason: step.reason };
                  if (step?.kind === "update") return { index: i, id: step.id, status: changed.changed.has(step.id) ? "updated" : "unchanged" };
                  return { index: i, id: newIds.get(i)!, status: "created", ...(kept?.numbers.has(i) || ticketNumbers?.[i] ? { number: kept?.numbers.get(i) ?? ticketNumbers?.[i] } : {}) };
                }),
              }
            : {}),
        };
        if (adding.some((i) => createdTimes[i] != null))
          await audit(user.id, "row.import.createdAt", pid(), `records=${adding.filter((i) => createdTimes[i] != null).length}`);
        // After the database's last record – also after the batch before,
        // when the batches of one file follow each other within seconds.
        const last = (await one<{ p: number | null }>("SELECT MAX(position) AS p FROM rows WHERE page_id=?", pid()))?.p;
        const start = Math.max(Date.now(), Number(last ?? 0) + 1);
        // A contacts database (#1444): the title follows the imported names
        // and birthdays repeat, as for records typed in.
        const contactsImport = await isContactsDatabase(pid());
        // One "imported" entry per record in its activity (#1091).
        const ruledImport = await ruledFields(user, await write(), importFields);
        await withRowActivity({ k: "import" }, () => forEachAsync(adding, async (i, at) => {
          const cells = contactsImport ? deriveContactCells(importFields, {}, imported[i], Object.keys(imported[i])) : imported[i];
          const rid = newIds.get(i)!;
          const html = documents?.[i] || (contents?.[i] ? importContentHtml(contents[i]!) : "");
          const document = html ? storedDocument(html) : null;
          const created = createdTimes[i];
          await run(
            `INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,content,number${created != null ? ",created_at" : ""}) VALUES(?,?,?,?,?,?,?,?${created != null ? ",?" : ""})`,
            rid,
            pid(),
            // Tag-backed properties create missing tags where allowed (#79);
            // names that may not become tags are left out. Properties the
            // file has no column for get their default (#411); an empty
            // value of a column stays empty.
            JSON.stringify(
              withDefaults(ruledImport, await tagCells(user, await write(), importFields, cells, false), {
                creator: user.id,
                timeZone: typeof b.timeZone === "string" ? b.timeZone : undefined,
                mode: "missing",
              }),
            ),
            start + at,
            user.id,
            user.id,
            document?.html ?? "",
            // A number of the file, or the next one (the insert trigger).
            ticketNumbers?.[i] ?? kept?.numbers.get(i) ?? null,
            ...(created != null ? [nowText(created)] : []),
          );
          if (document?.html) await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", rid, document.state, document.html, id());
          if (contactsImport) await afterContactWrite(pid(), rid);
        }));
        // The notes (#1285): on each added or updated (or unchanged) record;
        // with `report`, how many each row got and skipped.
        if (notesGiven) {
          const totals = { created: 0, skipped: 0 };
          const perRow = new Map<number, { created: number; skipped: number }>();
          for (const [i, list] of notesByIndex.entries()) {
            const step = plan?.[i];
            const target = newIds.get(i) ?? (step?.kind === "update" ? step.id : undefined);
            if (!list?.length || !target) continue;
            const done = await importNotes(user, pid(), target, list);
            perRow.set(i, done);
            totals.created += done.created;
            totals.skipped += done.skipped;
          }
          const answer = result as { results?: { index: number }[] };
          result = {
            ...answer,
            notes: totals,
            ...(answer.results ? { results: answer.results.map((r) => (perRow.has(r.index) ? { ...r, notes: perRow.get(r.index) } : r)) } : {}),
          };
        }
        break;
      }
      case "row.update": {
        const p = await write();
        const rid = uuid.parse(b.rowId),
          row = await one<{
            id: string;
            version: number;
            cells: string;
            access: string;
            created_by: string;
          }>("SELECT * FROM rows WHERE id=? AND page_id=?", rid, pid());
        if (!row) throw new HttpError(404, "Eintrag fehlt.");
        await assertRowAccess(user, p, row, true);
        await autoDatabaseSnapshot(user, p);
        const before = JSON.parse(row.cells);
        // An older version still applies when the properties it changes
        // are as the person saw them (`base`, lib/row-patch.ts): the newer
        // version only changed others – e.g. their own save of the title
        // a moment ago (#104).
        if (
          b.version !== row.version &&
          !patchStillApplies(before, b.base, (b.cells as Record<string, unknown>) || {})
        )
          throw new HttpError(
            409,
            "Der Eintrag wurde geändert. Bitte neu laden.",
          );
        if (b.content !== undefined)
          throw new HttpError(
            400,
            "Dokumentinhalt über den Dokumenteditor bearbeiten.",
          );
        const fieldsNow = (await database(pid())).fields;
        const patch = await validateCellPatch(user, p, fieldsNow, b.cells || {}, before);
        const cells = await contactCellsFor(pid(), fieldsNow, before, { ...before, ...patch }, Object.keys(patch));
        if (JSON.stringify(cells).length > 200000)
          throw new HttpError(413, "Eintrag zu groß.");
        await run(
          "UPDATE rows SET cells=?,content=COALESCE(?,content),updated_at=?,updated_by=?,version=version+1 WHERE id=?",
          JSON.stringify(cells),
          b.content === undefined
            ? null
            : z.string().max(200000).parse(b.content), nowText(),
          user.id,
          rid,
        );
        await rowChanged(user, p, rid, before, cells, fieldsNow);
        await afterContactWrite(pid(), rid);
        const titleField = fieldsNow[0]?.id || "title";
        const [oldTitle, newTitle] = [cellText(before[titleField]), cellText(cells[titleField])];
        // People and linked records are stored as ids, which no link may show.
        if (oldTitle !== newTitle && fieldsNow[0]?.type !== "person" && fieldsNow[0]?.type !== "relation")
          afterCommit.push(...await followRename(user, p.workspace_id, { pageId: p.id, rowId: rid }, oldTitle, newTitle));
        break;
      }
      case "row.button": {
        // A button property pressed (#2087, lib/record-button-server.ts).
        const p = await write();
        await autoDatabaseSnapshot(user, p);
        const pressed = await pressButton(user, p, uuid.parse(b.rowId), str.parse(b.fieldId));
        if (pressed.record) await afterContactWrite(pid(), pressed.record.id);
        // Without a change of the record it is no edit of the database.
        else edited = false;
        result = pressed;
        break;
      }
      case "row.delete": {
        const p = await write();
        await requireRow(user, p.id, uuid.parse(b.rowId), true);
        await autoDatabaseSnapshot(user, p);
        await trashRow(user, p, uuid.parse(b.rowId));
        await maintainRowOrders(pid());
        break;
      }
      case "row.trash.restore":
        result = await restoreTrashedRow(user, b);
        break;
      case "database.settings": {
        // Optional settings (done rule, workflow, automations, sprints …).
        const p = await write();
        await autoDatabaseSnapshot(user, p);
        const before = (await database(p.id)).fields;
        const wasLocked = commentsLockedBy(await databaseSettings(p.id));
        const saved = await updateDatabaseSettings(user, p, before, b.settings);
        // Switched on (#1090): the existing record comments are stamped and
        // stay so, also when it is switched off again.
        if (!wasLocked && commentsLockedBy(saved)) await stampLockedComments(p.id);
        // Progress properties follow the done rule.
        const fieldsNow = prepareSubtaskFields(p, structuredClone(before), saved);
        // SLA tracking switched on (#1264): the property that shows the
        // state, once (it stays when switched off, with its last values).
        if (saved.sla?.enabled && !fieldsNow.some((f) => f.type === "sla")) {
          let fieldId = "sla";
          for (let n = 2; fieldsNow.some((f) => f.id === fieldId); n++) fieldId = `sla${n}`;
          fieldsNow.push({ id: fieldId, name: "SLA", type: "sla" });
        }
        if (JSON.stringify(fieldsNow) !== JSON.stringify(before))
          await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fieldsNow), p.id);
        result = clientSettings(await shownVocabularySpaces(user, p, saved));
        break;
      }
      case "database.recordLayout": {
        const p = await write();
        const fields = (await database(p.id)).fields;
        // The title stays visible, unknown properties are dropped, the
        // record page's order (#305) keeps known properties, each once.
        const layout = cleanRecordLayout(recordLayoutSchema.parse(b.layout), fields);
        // Kept in the database's versions like its other settings.
        await autoDatabaseSnapshot(user, p);
        await run(
          "UPDATE databases SET record_layout=? WHERE page_id=?",
          JSON.stringify(layout),
          p.id,
        );
        await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), p.id);
        result = layout;
        break;
      }
      case "whiteboard.sync":
        edited = false;
        result = await syncWhiteboard(user, b, () => (edited = true));
        break;
      // Workflows (#168, lib/workflows/commands.ts).
      case "workflow.sync":
      case "workflow.draft":
      case "workflow.validate":
      case "workflow.activate":
      case "workflow.pause":
      case "workflow.test":
      case "workflow.run":
      case "workflow.run.cancel":
      case "workflow.restore":
      case "workflow.fromRule":
      case "workflow.run.retry":
      case "workflow.approve":
      case "workflow.hook":
      case "workflow.credential.set":
      case "workflow.credential.remove":
      case "workflow.import":
      case "admin.workflowLimits":
        result = await workflowCommand(user, action, b);
        break;
      // Sticky notes → database records (lib/whiteboard-to-records.ts).
      case "whiteboard.toRecords":
        result = await notesToRecords(user, b);
        break;
      case "dashboard.save":
        result = await saveDashboard(user, await write(), b.tiles);
        break;
      // The state or the data sources of a Flowlet's tile and of a database
      // view "Flowlet" (#1318, lib/flowlet-surfaces.ts).
      case "dashboard.flowlet":
        result = await saveFlowletTile(await write(), b);
        break;
      case "database.flowlet":
        result = await saveFlowletView(await write(), b);
        break;
      // Notebooks: sheets, their order and paper, PDF import (lib/notebook.ts).
      case "notebook.paper":
      case "notebook.sheet.add":
      case "notebook.sheet.duplicate":
      case "notebook.sheet.delete":
      case "notebook.sheet.move":
      case "notebook.sheet.paper":
      case "notebook.import":
      // PDFs kept beside the sheets (#392).
      case "notebook.attach":
      case "notebook.detach":
      // The page overview (lib/notebook-organize.ts).
      case "notebook.sheet.meta":
      case "notebook.sheet.links":
      case "notebook.sheet.tapes":
      case "notebook.outline":
      case "notebook.outline.add":
      case "notebook.sheets.duplicate":
      case "notebook.sheets.delete":
      case "notebook.trash.restore":
        result = await notebookCommand(user, await write(), action, b);
        break;
      // Pictures, own stickers and paper templates of notebooks (lib/notebook-library.ts).
      case "notebook.pictures":
        result = { pictures: await notebookPictures(user, b.pageId) };
        break;
      case "notebook.stickers":
        result = { stickers: await listStickers(user, b.pageId) };
        break;
      case "notebook.sticker.save":
        result = await saveSticker(user, b);
        break;
      case "notebook.sticker.rename":
        result = await renameSticker(user, b);
        break;
      case "notebook.sticker.delete":
        result = await deleteSticker(user, b);
        break;
      case "notebook.sticker.insert":
        result = await insertSticker(user, b);
        break;
      case "notebook.templates":
        result = { templates: await listTemplates(user, b.pageId) };
        break;
      case "notebook.template.update":
        result = await updateTemplate(user, b);
        break;
      case "notebook.template.delete":
        result = await deleteTemplate(user, b);
        break;
      // Copy or move sheets into another notebook: rights on both checked there.
      case "notebook.sheets.transfer":
        result = await transferSheets(user, b);
        break;
      case "row.access":
        result = await setRowAccess(user, b);
        break;
      case "row.trash.purge":
        result = await purgeTrashedRow(user, b);
        break;
      // Saved searches became collections (#86); the old actions stay.
      case "search.save":
        result = await saveSearchAsCollection(user, b);
        break;
      case "search.delete":
        await deleteCollection(user, b.searchId);
        break;
      case "collection.create":
        result = await createCollection(user, b);
        break;
      case "collection.update":
        result = await updateCollection(user, b);
        break;
      case "collection.delete":
        result = await deleteCollection(user, b.collectionId);
        break;
      case "collection.restore":
        result = await restoreCollection(user, b.collectionId);
        break;
      case "collection.duplicate":
        result = await duplicateCollection(user, b);
        break;
      case "collection.reorder":
        await reorderCollections(user, b);
        break;
      case "favorite.row": {
        const { row } = await requireRow(user, pid(), uuid.parse(b.rowId));
        if (b.value)
          await run(
            "INSERT INTO row_favorites(user_id,row_id,page_id) VALUES(?,?,?) ON CONFLICT DO NOTHING",
            user.id,
            row.id,
            pid(),
          );
        else
          await run(
            "DELETE FROM row_favorites WHERE user_id=? AND row_id=?",
            user.id,
            row.id,
          );
        break;
      }
      case "thread.create":
      case "thread.reply":
      case "thread.resolve":
      case "thread.color":
      case "thread.reanchor":
      case "thread.edit":
      case "thread.deleteMessage":
      case "thread.react": {
        result = await inlineCommentCommand(user, b);
        // The open editors of the page or record fetch the threads (after the commit).
        const threadPage = String(b.pageId),
          threadRow = typeof b.rowId === "string" ? b.rowId : null;
        afterCommit.push(() => threadsChanged(threadPage, threadRow));
        break;
      }
      case "comment.react": {
        const p = await requirePage(user, pid());
        // Comments behind a journal PIN not entered stay as they are.
        await requireUnlocked(user, p);
        await requireCommentRight(user, p);
        const commentId = uuid.parse(b.commentId);
        const comment = await one<{ row_id: string | null; removed_at: string | null }>(
          "SELECT row_id,removed_at FROM comments WHERE id=? AND page_id=?",
          commentId,
          p.id,
        );
        if (!comment) throw new HttpError(404, "Kommentar nicht gefunden.");
        if (comment.row_id) await requireRow(user, p.id, comment.row_id);
        // A removed comment (#1090) has no reactions any more.
        if (comment.removed_at) throw new HttpError(409, COMMENT_REMOVED);
        const emoji = reactionEmoji.parse(b.emoji);
        if (b.active === false)
          await run(
            "DELETE FROM comment_reactions WHERE comment_id=? AND user_id=? AND emoji=?",
            commentId,
            user.id,
            emoji,
          );
        else {
          if (
            Number((await one<{ n: number }>("SELECT COUNT(DISTINCT emoji) n FROM comment_reactions WHERE comment_id=?", commentId))?.n || 0) >= 20 &&
            !(await one("SELECT 1 FROM comment_reactions WHERE comment_id=? AND emoji=?", commentId, emoji))
          )
            throw new HttpError(400, "Zu viele verschiedene Reaktionen.");
          await run(
            "INSERT INTO comment_reactions(comment_id,user_id,emoji,created_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
            commentId,
            user.id,
            emoji,
            Date.now(),
          );
        }
        result = { reactions: await commentReactions(user, commentId) };
        break;
      }
      case "comment.create": {
        const p = await requirePage(user, pid());
        await requireUnlocked(user, p);
        // Shared in a call with "Lesen" only (lib/calls/page-share.ts): no comments.
        await requireCommentRight(user, p);
        if (b.rowId) await requireRow(user, p.id, uuid.parse(b.rowId));
        // "Intern" (the default) or "Antwort an Anfragende" (#1093,
        // lib/requester-mail.ts): a reply goes out by e-mail to the
        // record's requester(s) – only from whoever may edit the record.
        const external = z.enum(["internal", "external_reply"]).default("internal").parse(b.kind ?? undefined) === "external_reply";
        if (external && !b.rowId) throw new HttpError(400, "Antworten an Anfragende gibt es nur bei Einträgen einer Datenbank.");
        // An imported comment (#1263, lib/record-import.ts): its original
        // time and its author's name ("Name (importiert)", never a member),
        // from an API token with write access. History: nobody is notified,
        // no webhook, workflow or issue sync hears of it, nothing is mailed.
        // Since #1285 also `internal` (only for the team, marked "Intern"),
        // `system` (a system line of the other tool) and `externalId` (the
        // comment's id there: a second import of it changes nothing).
        const given = (key: string) => b[key] !== undefined && b[key] !== null;
        const imported =
          given("createdAt") || given("authorName") || given("internal") || given("system") || given("externalId")
            ? (requireImportToken(user), {
                at: given("createdAt") ? importedTime(b.createdAt) : null,
                author: given("authorName") ? importedAuthor(b.authorName) : null,
                internal: given("internal") ? z.boolean().parse(b.internal) : false,
                system: given("system") ? z.boolean().parse(b.system) : false,
                ref: given("externalId") ? z.union([z.string().trim().min(1).max(200), z.number().int().transform(String)]).parse(b.externalId) : null,
              })
            : null;
        if (imported && external) throw new HttpError(400, "Importierte Kommentare werden nicht per E-Mail versendet.");
        if (imported?.ref != null) {
          const known = await one<{ id: string }>(
            "SELECT id FROM comments WHERE page_id=? AND row_id IS NOT DISTINCT FROM ? AND import_ref=?",
            p.id,
            b.rowId ? uuid.parse(b.rowId) : null,
            imported.ref,
          );
          if (known) {
            result = { id: known.id, skipped: true };
            break;
          }
        }
        // Plain text, or formatted like text comments (#450): people and
        // pages mentioned, attachments, link previews (lib/comment-extras.ts).
        const formatted = b.content == null ? null : await messageInput(b, p, user);
        const body = formatted ? formatted.body : z.string().trim().min(1).max(5000).parse(b.body);
        const reply = external ? await prepareReply(user, p, uuid.parse(b.rowId), formatted?.content ?? null) : null;
        const commentId = id();
        await run(
          `INSERT INTO comments(id,page_id,row_id,author_id,body,rich_body,locked_at,kind,import_author,import_ref,internal,system${imported?.at != null ? ",created_at" : ""}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?${imported?.at != null ? ",?" : ""})`,
          commentId,
          p.id,
          b.rowId ? uuid.parse(b.rowId) : null,
          user.id,
          body,
          formatted?.serialized ?? null,
          // Can't be changed after sending (#1090): stamped, so it stays so
          // wherever the record goes. A reply to the requester is sent: always.
          reply ? nowText() : await lockStampFor(p.id, b.rowId ? uuid.parse(b.rowId) : null),
          reply ? "external_reply" : null,
          imported?.author ?? null,
          imported?.ref ?? null,
          imported?.internal ? 1 : null,
          imported?.system ? 1 : null,
          ...(imported?.at != null ? [nowText(imported.at)] : []),
        );
        result = { id: commentId, ...(reply ? { kind: "external_reply" } : {}) };
        if (imported) {
          await audit(user.id, "comment.import", p.id, `comment=${commentId} row=${b.rowId ? uuid.parse(b.rowId) : ""}${imported.at != null ? ` createdAt=${new Date(imported.at).toISOString()}` : ""}`);
          break;
        }
        if (reply) await queueReply(user, reply, commentId, body, formatted?.content ?? null);
        const attachments = commentAttachments(formatted?.content).length;
        await emitWebhook(p.workspace_id, "comment.created", { pageId: p.id, rowId: b.rowId ? uuid.parse(b.rowId) : null, text: body, ...(attachments ? { attachments } : {}) }, user.name);
        await commentEvent(p.id, b.rowId ? uuid.parse(b.rowId) : null, user.id, { id: null, text: body, attachments });
        // SLA tracking (#1264): a member's comment is the first response.
        await slaCommented(p.id, b.rowId ? uuid.parse(b.rowId) : null, user.id);
        if (b.rowId) await queueIssuePush(p.id, uuid.parse(b.rowId));
        // Followers, the owner, the record's people, earlier commenters and
        // whoever "@Name" names – not the whole workspace, and only who may
        // read the page and the record (lib/comment-recipients.ts). A
        // mentioned person hears of it once, as a mention.
        const commentRow = b.rowId ? uuid.parse(b.rowId) : null;
        // Formatted: the mention nodes; plain: "@Name" in the text.
        const mentioned = formatted
          ? (await isGuest(user, p.workspace_id)) ? [] : commentMentions(formatted.content)
          : await commentTextMentions(user, p, body);
        const note = attachmentNote(formatted?.content);
        // The comment's first words for the inbox – not from an encrypted space.
        const excerpt = (await isEncryptedPage(p)) ? null : body;
        for (const recipient of await commentRecipients(user, p, commentRow, mentioned)) {
          const mention = mentioned.includes(recipient);
          await run(
            `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,?,${NOTIFICATION_FIELD_VALUES})`,
            id(),
            recipient,
            (mention ? `${user.name} hat dich in einem Kommentar in „${p.title}“ erwähnt` : `${user.name} kommentiert „${p.title}“`) + note,
            p.id,
            commentRow,
            mention ? "mention" : "comment",
            ...notificationFields({ actorId: user.id, subtype: mention ? "comment_mention" : "comment", params: { actor: user.name, page: p.title }, excerpt: excerpt && (await commentBodyFor(recipient, p.workspace_id, formatted?.content, excerpt)) }),
          );
          if (mention) await mentionWebhook(p.workspace_id, p.id, commentRow, recipient, user.name, user.id);
        }
        break;
      }
      case "comment.resolve": {
        const p = await requirePage(user, pid(), true);
        await requireUnlocked(user, p);
        // A record's comment: only with access to the record (as react).
        const commentId = uuid.parse(b.commentId);
        const comment =
          (await one<{ row_id: string | null }>("SELECT row_id FROM comments WHERE id=? AND page_id=?", commentId, p.id)) ??
          (await one<{ row_id: string | null }>("SELECT row_id FROM shared_comments WHERE id=? AND page_id=?", commentId, p.id));
        if (!comment) throw new HttpError(404, "Kommentar nicht gefunden.");
        const rowId = comment.row_id;
        if (rowId) await requireRow(user, p.id, rowId);
        await run(
          "UPDATE comments SET resolved=? WHERE id=? AND page_id=?",
          b.resolved ? 1 : 0,
          commentId,
          p.id,
        );
        await run(
          "UPDATE shared_comments SET resolved=? WHERE id=? AND page_id=?",
          b.resolved ? 1 : 0,
          commentId,
          p.id,
        );
        break;
      }
      // Editing and deleting a page or record comment (#450), as text
      // comments (lib/inline-comments.ts thread.edit / thread.deleteMessage):
      // only its author, with the version they saw; whoever may comment –
      // read the page and the record – may do so. Newly mentioned people
      // hear of an edit, nobody else; files the comment no longer has go
      // to the file trash when nothing else uses them.
      case "comment.edit":
      case "comment.delete": {
        const p = await requirePage(user, pid());
        await requireUnlocked(user, p);
        const commentId = uuid.parse(b.commentId);
        const comment = await one<{ row_id: string | null; author_id: string | null; body: string; rich_body: string | null; version: number; removed_at: string | null; locked_at: string | null; kind: string | null }>(
          "SELECT row_id,author_id,body,rich_body,version,removed_at,locked_at,kind FROM comments WHERE id=? AND page_id=?",
          commentId,
          p.id,
        );
        if (!comment) throw new HttpError(404, "Kommentar nicht gefunden.");
        if (comment.row_id) await requireRow(user, p.id, comment.row_id);
        if (comment.author_id !== user.id) throw new HttpError(403, "Nur eigene Kommentare können geändert werden.");
        // "Kommentare nach dem Absenden nicht mehr änderbar" (#1090,
        // lib/comment-lock.ts): a stamped comment stays as sent wherever its
        // record lives and after the switch is off again, a record comment
        // of a locked database too – also when the edit was queued before
        // the switch; a removed one stays a marker.
        if (comment.removed_at) throw new HttpError(409, COMMENT_REMOVED);
        if (await commentLocked(p.id, comment)) throw new HttpError(403, COMMENT_LOCKED);
        if (Number(comment.version) !== z.number().int().positive().parse(b.version))
          throw new HttpError(409, "Dieser Kommentar wurde inzwischen geändert. Dein Entwurf bleibt erhalten.");
        const stored = comment.rich_body ? richCommentSchema.parse(JSON.parse(comment.rich_body)) : null;
        if (b.action === "comment.edit") {
          await requireCommentRight(user, p);
          const formatted = b.content == null ? null : await messageInput(b, p, user, stored);
          const body = formatted ? formatted.body : z.string().trim().min(1).max(5000).parse(b.body);
          await run(
            "UPDATE comments SET body=?,rich_body=?,version=version+1,edited_at=? WHERE id=?",
            body,
            formatted?.serialized ?? null,
            nowText(),
            commentId,
          );
          // Only people the edit mentions anew, and only who may read the
          // page and the record and do not hide comments
          // (lib/comment-recipients.ts mayHearComment).
          const guest = await isGuest(user, p.workspace_id);
          const mentionsOf = async (content: typeof stored, text: string) =>
            content ? (guest ? [] : commentMentions(content)) : await commentTextMentions(user, p, text);
          const before = new Set(await mentionsOf(stored, comment.body));
          for (const recipient of new Set(await mentionsOf(formatted?.content ?? null, body)))
            if (recipient !== user.id && !before.has(recipient) && await mayHearComment(recipient, p, comment.row_id)) {
              await run(
                `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,?,${NOTIFICATION_FIELD_VALUES})`,
                id(),
                recipient,
                `${user.name} hat dich in einem Kommentar in „${p.title}“ erwähnt`,
                p.id,
                comment.row_id,
                "mention",
                ...notificationFields({ actorId: user.id, subtype: "comment_mention", params: { actor: user.name, page: p.title }, excerpt: (await isEncryptedPage(p)) ? null : await commentBodyFor(recipient, p.workspace_id, formatted?.content, body) }),
              );
              await mentionWebhook(p.workspace_id, p.id, comment.row_id, recipient, user.name, user.id);
            }
          await trashDroppedAttachments(user, p, stored, formatted?.content ?? null);
          result = { id: commentId, version: Number(comment.version) + 1 };
        } else {
          await run("DELETE FROM comment_reactions WHERE comment_id=?", commentId);
          await run("DELETE FROM comments WHERE id=?", commentId);
          await trashDroppedAttachments(user, p, stored, null);
          result = { ok: true };
        }
        break;
      }
      // A workspace owner removes a record comment that can't be changed
      // any more (#1090, lib/comment-lock.ts), e.g. for legal reasons: text,
      // formatted content and reactions go, its attachments to the file
      // trash when nothing else uses them; a marker with the owner's name
      // keeps its place. The audit log names the comment, the record and
      // the author – never the text.
      case "comment.remove": {
        const p = await requirePage(user, pid());
        await requireUnlocked(user, p);
        const commentId = uuid.parse(b.commentId);
        const comment = await one<{ row_id: string | null; author_id: string | null; rich_body: string | null; removed_at: string | null; locked_at: string | null; kind: string | null }>(
          "SELECT row_id,author_id,rich_body,removed_at,locked_at,kind FROM comments WHERE id=? AND page_id=?",
          commentId,
          p.id,
        );
        if (!comment) throw new HttpError(404, "Kommentar nicht gefunden.");
        if (comment.row_id) await requireRow(user, p.id, comment.row_id);
        if (!(await mayRemoveComments(user, p.workspace_id))) throw new HttpError(403, COMMENT_REMOVE_OWNERS);
        if (comment.removed_at) {
          result = { ok: true };
          break;
        }
        if (!(await commentLocked(p.id, comment))) throw new HttpError(400, COMMENT_REMOVE_UNLOCKED);
        const stored = comment.rich_body ? richCommentSchema.parse(JSON.parse(comment.rich_body)) : null;
        await run("DELETE FROM comment_reactions WHERE comment_id=?", commentId);
        await run(
          "UPDATE comments SET body='',rich_body=NULL,mail_original=NULL,removed_by=?,removed_at=?,version=version+1 WHERE id=?",
          user.name,
          nowText(),
          commentId,
        );
        if (comment.author_id) await trashDroppedAttachments(user, p, stored, null, comment.author_id);
        await audit(user.id, "comment.remove", p.id, `comment=${commentId} row=${comment.row_id ?? ""} author=${comment.author_id ?? ""}`);
        result = { ok: true };
        break;
      }
      case "row.appearance":
        result = await setRowAppearance(user, b);
        break;
      case "row.recurrence":
        result = await setRowRecurrence(user, b);
        break;
      case "row.repeat":
        result = await setRowRepeat(user, b);
        break;
      case "page.owner":
        result = await setPageOwner(user, b);
        break;
      case "page.review":
        result = await setPageReview(user, b);
        break;
      case "page.aliases":
        result = await setPageAliases(user, b);
        break;
      // Tags and custom properties (#70, lib/page-properties-server.ts).
      case "page.properties":
      case "pages.tag":
      case "tag.save":
      case "tag.delete":
      case "tag.merge":
      case "tag.reorder":
      case "property.save":
      case "property.target":
      case "property.delete":
      case "property.reorder":
        result = await pagePropertiesCommand(user, action, b, write);
        break;
      // Several tags at once (#1874, lib/tag-bulk-server.ts).
      case "tag.usage":
      case "tag.mergeMany":
      case "tag.deleteMany":
      case "tag.scopeMany":
        result = await tagBulkCommand(user, action, b);
        break;
      // Scopes (#136, lib/meta-scope-server.ts).
      case "tag.scope":
      case "property.scope":
        result = await changeScope(user, action === "tag.scope" ? "tag" : "property", b);
        break;
      case "meta.usage":
        result = await metaUsage(user, b);
        break;
      case "row.detachOccurrence":
        result = await detachOccurrence(user, b);
        break;
      case "reminder.set":
        result = await setDateReminder(user, b);
        break;
      // "Erinnern …" of a page or record (#810, lib/page-reminders.ts):
      // the person's own, private reminders.
      case "pageReminder.set":
        result = await setPageReminder(user, b);
        break;
      case "pageReminder.delete":
        result = await deletePageReminder(user, b);
        break;
      case "pageReminder.list":
        result = await listPageReminders(user, b);
        break;
      case "notification.prefs":
        result = await setNotificationPref(user, b);
        break;
      case "notification.read":
        await run(
          "UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL", nowText(),
          user.id,
        );
        break;
      // Several at once: read, unread or remove; only your own.
      case "notification.bulk":
        result = await notificationBulk(user, b);
        break;
      // Single notifications: mark read/unread or remove; only your own.
      case "notification.mark":
      case "notification.delete": {
        const nid = z.string().min(1).max(100).parse(b.notificationId);
        const changed =
          action === "notification.delete"
            ? (await run(
                "DELETE FROM notifications WHERE id=? AND user_id=?",
                nid,
                user.id,
              )).changes
            : (await run(
                "UPDATE notifications SET read_at=? WHERE id=? AND user_id=?",
                z.boolean().parse(b.read)
                  ? new Date().toISOString().replace("T", " ").slice(0, 19)
                  : null,
                nid,
                user.id,
              )).changes;
        if (!changed)
          throw new HttpError(404, "Benachrichtigung nicht gefunden.");
        break;
      }
      case "share.create":
      case "share.revoke":
      case "share.protect":
      case "share.role":
        result = await manageShareLink(user, b);
        break;
      // Links through which people without an account send files into a
      // folder (#1661, lib/collect-links.ts).
      case "collect.create":
      case "collect.update":
      case "collect.renew":
      case "collect.delete":
        result = await (await import("./collect-links")).collectCommand(user, action, b);
        break;
      // Sharing and publishing a single record (#231, lib/record-share.ts).
      case "record.shares":
        result = await recordShares(user, b);
        break;
      case "record.share.create":
      case "record.share.revoke":
      case "record.share.protect":
      case "record.share.fields":
      case "record.publish":
      case "record.publication.protect":
        result = await recordShareCommand(user, action, b);
        break;
      case "publication.protect": {
        const p = await write();
        await assertSharingRight(user, p);
        await protectPublication(p, protectionChanges(b));
        break;
      }
      case "page.publish": {
        const p = await write();
        const enabled = z.boolean().parse(b.enabled);
        await publishPage(
          user,
          p,
          enabled,
          // Not given: what the publication had when it was switched off
          // (#1413, lib/publication.ts), else the defaults.
          z.boolean().optional().parse(b.includeChildren),
          z.boolean().optional().parse(b.allowCopy),
          z.boolean().optional().parse(b.autoChildren),
          z.boolean().optional().parse(b.externalLinkIcon),
          // Page icon, font and done tasks for visitors (#526).
          b.appearance === undefined ? undefined : publicAppearanceSchema.parse(b.appearance),
          // The side bar with the published pages.
          z.boolean().optional().parse(b.sidebar),
        );
        if (enabled) securityEvent("share.public", { actorId: user.id, detail: `page ${p.id}${b.includeChildren === true ? (b.autoChildren === true ? " with subpages, new ones automatically" : " with subpages") : ""}` });
        break;
      }
      // A whole space as one publication (lib/space-publication.ts).
      case "space.publication":
        result = await spacePublication(user, z.string().parse(b.spaceId));
        break;
      case "space.publish":
        result = await publishSpace(user, b);
        if (b.enabled === true) securityEvent("share.public", { actorId: user.id, detail: `space ${String(b.spaceId).slice(0, 64)}` });
        break;
      case "publication.copy":
        result = await copyPublication(user, b);
        break;
      // The look of a publication and its own domain (lib/custom-domains.ts).
      case "publication.theme":
        result = await savePublicationTheme(user, b);
        break;
      case "domain.add":
        result = await addDomain(user, b);
        break;
      case "domain.remove":
        result = await removeDomain(user, b);
        break;
      // Block extensions (lib/plugins.ts); registering is POST /api/plugins.
      case "plugin.update":
        result = await updatePlugin(user, b);
        break;
      case "plugin.delete":
        result = await deletePlugin(user, b);
        break;
      // Flowlets (#1318, lib/flowlets.ts); uploading is POST /api/flowlets.
      case "flowlet.activate":
        result = await activateFlowletVersion(user, b);
        break;
      case "flowlet.version.delete":
        result = await deleteFlowletVersion(user, b);
        break;
      case "flowlet.approve":
        result = await approveFlowlet(user, b);
        break;
      case "admin.flowlet.block":
        requireAdmin(user);
        result = await blockFlowlet(user, b);
        break;
      case "form.update": {
        const formPage = await write();
        await database(pid());
        const previous = await formSettings(pid()),
          config =
            b.config === undefined
              ? previous?.config || formConfigSchema.parse({})
              : cleanFormConfigTexts(formConfigSchema.parse(b.config));
        const enabled = b.enabled === undefined ? previous?.enabled || 0 : b.enabled ? 1 : 0,
          internal = b.internal === undefined ? (previous?.internal ?? 1) : b.internal ? 1 : 0;
        // No public form in a journal with a PIN (lib/journal-extras.ts).
        if (enabled && !internal && await inPinJournal({ id: pid() })) throw new HttpError(423, PIN_JOURNAL_NOT_SHARED);
        // A public form is a link that outlives a call: not on a call's right alone.
        if (enabled && !internal) await assertSharingRight(user, formPage);
        // A form that becomes public counts against who may share publicly
        // (#819, lib/public-sharing.ts); one that stays public does not.
        if (enabled && !internal && !(previous?.enabled && !previous.internal)) await assertMayPublish(user, formPage.workspace_id);
        await run(
          "INSERT INTO forms(page_id,token,enabled,internal,anonymous,config) VALUES(?,?,?,?,?,?) ON CONFLICT(page_id) DO UPDATE SET enabled=excluded.enabled,internal=excluded.internal,anonymous=excluded.anonymous,config=excluded.config",
          pid(),
          id(),
          enabled,
          internal,
          b.anonymous === undefined
            ? previous?.anonymous || 0
            : b.anonymous
              ? 1
              : 0,
          JSON.stringify(config),
        );
        break;
      }
      case "sprint.setup":
      case "sprint.create":
      case "sprint.update":
      case "sprint.start":
      case "sprint.complete":
      case "sprint.delete":
      case "sprint.points": {
        const p = await write();
        if (p.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
        await autoDatabaseSnapshot(user, p);
        result = await sprintCommand(user, p, action, b);
        break;
      }
      // Flashcards (docs/specs/flashcards.md, lib/study.ts): the card
      // mapping needs write access; studying only read access – a rating
      // changes the person's own learning state, not the database.
      case "study.settings": {
        const p = await write();
        if (p.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
        result = await saveStudySettings(user, p, b);
        break;
      }
      // Image occlusion cards from a notebook's tape (#814): a record in
      // the deck, so write access to it.
      case "study.occlusion.create":
        result = await (await import("./study-tape-cards")).createTapeCards(user, await write(), b);
        break;
      case "study.queue":
      case "study.review":
      case "study.reviews":
      case "study.reminder":
      case "study.undo":
      case "study.prefs":
      case "study.history":
      case "study.params":
      case "study.optimize":
      case "study.cards":
      case "study.card":
      case "study.card.undo":
      case "study.info":
      case "study.custom":
      case "study.due":
      case "study.stats":
        result = await studyCommand(user, action, b);
        break;
      case "survey.save": {
        // The survey builder saves questions (properties) and settings at once.
        const p = await write();
        if (p.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
        await autoDatabaseSnapshot(user, p);
        result = await saveSurvey(p, b, await hiddenFieldsFor(user, p));
        break;
      }
      case "recordView.save":
        result = await saveRecordView(user, b);
        break;
      case "recordView.delete":
        result = await deleteRecordView(user, b);
        break;
      case "git.setup":
      case "git.disable":
        result = await gitSetup(await write(), action);
        break;
      // Access token for the back-link comments (#184, lib/git-backlinks.ts).
      case "git.token":
        result = await gitAccessCommand(user, await write(), b);
        break;
      // GitHub/GitLab/Forgejo issue sync: connections and database mappings.
      case "issueSync.connect":
      case "issueSync.disconnect":
      case "issueSync.map":
      case "issueSync.unmap":
        result = await issueSyncCommand(user, action, b);
        break;
      case "time.start":
      case "time.stop":
      case "time.add":
      case "time.delete":
      case "time.undoStart":
        result = await timeCommand(user, await requirePage(user, pid()), action, b);
        break;
      // Ticket numbers (#1087): the next number and the preview of taking
      // over existing numbers – of a property (`fieldId`) or of an import
      // (`numbers`). Only for whoever may change the properties.
      case "ticket.numbers": {
        const p = await write();
        const d = await database(pid());
        const counter = await ticketCounter(pid());
        let preview: Awaited<ReturnType<typeof conversionPreview>> | undefined;
        if (b.fieldId !== undefined) {
          const f = d.fields.find((x) => x.id === b.fieldId);
          if (!f || !TAKEOVER_TYPES.includes(f.type) || (await hiddenFieldsFor(user, p, d.fields)).has(f.id)) throw new HttpError(400, "Nummern übernimmt nur eine Text- oder Zahl-Eigenschaft, die zur Ticketnummer wird.");
          preview = await conversionPreview(pid(), f, d.fields);
        } else if (b.numbers !== undefined)
          preview = await importPreview(pid(), z.array(z.union([z.number(), z.string().max(40), z.null()])).max(100_000).parse(b.numbers));
        result = {
          ...counter,
          ...(preview
            ? {
                preview: {
                  taken: preview.taken,
                  invalid: preview.invalid,
                  duplicates: preview.duplicates,
                  highest: preview.highest,
                  prefix: await freePrefix(p.workspace_id, p.id, preview),
                },
              }
            : {}),
        };
        break;
      }
      case "rows.import.match": {
        // The preview of an import by a key column (#1175): what the
        // file's keys would update, add or skip.
        const p = await write();
        const fieldsNow = (await database(pid())).fields;
        await assertFieldsWritable(user, p, fieldsNow, [String(b.fieldId ?? "")]);
        result = await previewImportMatch(
          user,
          p,
          fieldsNow,
          z.string().min(1).max(100).parse(b.fieldId),
          z.array(z.union([z.string().max(1000), z.number()])).max(100_000).parse(b.keys),
        );
        break;
      }
      case "rows.import.relations": {
        // The preview of a relation column matched by another property of
        // its database (#1268): what the file's values would link.
        const p = await write();
        const fieldsNow = (await database(pid())).fields;
        const fieldId = z.string().min(1).max(100).parse(b.fieldId);
        await assertFieldsWritable(user, p, fieldsNow, [fieldId]);
        result = await previewRelationMatch(
          user,
          p,
          fieldsNow,
          fieldId,
          z.string().min(1).max(100).parse(b.propertyId),
          z.array(z.union([z.string().max(10000), z.number(), z.array(z.string().max(1000)).max(500)])).max(100_000).parse(b.values),
        );
        break;
      }
      case "ticket.next": {
        await write();
        if (!(await database(pid())).fields.some((f) => f.type === "id")) throw new HttpError(400, "Die Datenbank hat keine Ticketnummer.");
        result = await setNextTicketNumber(pid(), b.next);
        break;
      }
      case "ticket.reply":
        // A team answer to a customer request; e-mailed to the customer.
        await write();
        result = await teamReply(user, pid(), uuid.parse(b.rowId), b.body);
        break;
      case "form.submit":
        await write();
        await database(pid());
        result = await saveFormSubmission(
          pid(),
          user,
          z.record(z.string(), z.unknown()).parse(b.cells),
          true,
        );
        break;
      // Changes to who belongs to a workspace take turns per workspace
      // (lockMembership): first the lock, then every check – also of the
      // actor's own role, which a parallel command may be changing.
      case "member.invite": {
        await lockMembership(wid());
        await requireMember(user, wid(), "owner");
        limitInviter(user.id);
        const email = z.email().parse(b.email).toLowerCase(),
          role = z.enum(["editor", "viewer"]).parse(b.role);
        // Workspace groups that come with it (#861, lib/invite-groups.ts):
        // inviting the address again replaces them, like the role.
        const groupIds = await chosenInviteGroups(wid(), b.groupIds);
        await run(
          "INSERT INTO invites(id,workspace_id,email,role,created_by,guest,created_at,token,group_ids) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace_id,email) DO UPDATE SET role=excluded.role,guest=excluded.guest,created_at=excluded.created_at,token=COALESCE(invites.token,excluded.token),group_ids=excluded.group_ids",
          id(),
          wid(),
          email,
          role,
          user.id,
          b.guest === true ? 1 : 0,
          Date.now(),
          inviteToken(),
          groupIds,
        );
        securityEvent("invite.created", { actorId: user.id, subject: email, detail: `${role}${b.guest === true ? " guest" : ""} workspace ${wid()}${groupIds ? ` groups ${(JSON.parse(groupIds) as string[]).join(",")}` : ""}` });
        // An account whose address is confirmed (the rule of the take-over at
        // sign-in, lib/auth.ts acceptPendingInvites) becomes a member right
        // away (#320): the inbox says so with "Öffnen" and "Verlassen", the
        // open app finds the workspace with its next refresh. The answer
        // stays the same either way, so it does not tell whether the address
        // has an account; other addresses keep the invitation.
        const invited = (await one<Invite>("SELECT * FROM invites WHERE workspace_id=? AND email=?", wid(), email))!;
        const target = await one<{ id: string }>(
          "SELECT id FROM users WHERE lower(email)=? AND email_verified=1 AND disabled=0 AND demo_until IS NULL AND subject NOT LIKE 'deleted:%' ORDER BY created_at LIMIT 1",
          email,
        );
        const added = !!target && (await acceptInvite(target, invited));
        if (added) afterCommit.push(() => import("./push").then((m) => m.dispatchPush()));
        // With SMTP configured the person hears about it by e-mail (once a
        // member, without the invitation's own link, which is used up).
        {
          const ws = await one<{ name: string }>("SELECT name FROM workspaces WHERE id=?", wid());
          const token = target ? undefined : (await one<{ token: string }>("SELECT token FROM invites WHERE workspace_id=? AND email=?", wid(), email))?.token;
          const invite = { email, inviter: user.name, workspace: ws?.name || "Flowplan", guest: b.guest === true, token };
          if (mailAllowed(email))
            afterCommit.push(async () => {
              if (await queueInviteMail(invite)) void dispatchMail();
            });
        }
        break;
      }
      // Invitation links for several people (#320, lib/invite-links.ts).
      case "inviteLink.create":
        await lockMembership(wid());
        await requireMember(user, wid(), "owner");
        result = await createInviteLink(user, wid(), b);
        break;
      case "inviteLink.revoke":
        await lockMembership(wid());
        await requireMember(user, wid(), "owner");
        result = await revokeInviteLink(user, wid(), uuid.parse(b.linkId));
        break;
      // Open invitations: withdraw (with the pages waiting for them) or send again.
      case "invite.cancel":
      case "invite.resend": {
        await lockMembership(wid());
        await requireMember(user, wid(), "owner");
        const invite = await one<{ email: string; guest: number }>("SELECT email,guest FROM invites WHERE id=? AND workspace_id=?", uuid.parse(b.inviteId), wid());
        if (!invite) throw new HttpError(404, "Einladung nicht gefunden.");
        if (action === "invite.cancel") {
          await run("DELETE FROM invite_grants WHERE workspace_id=? AND lower(email)=lower(?)", wid(), invite.email);
          await run("DELETE FROM invites WHERE id=?", uuid.parse(b.inviteId));
        } else {
          const ws = await one<{ name: string }>("SELECT name FROM workspaces WHERE id=?", wid());
          const page = await one<{ title: string }>(
            "SELECT p.title FROM invite_grants g JOIN pages p ON p.id=g.resource_id WHERE g.workspace_id=? AND lower(g.email)=lower(?) AND p.deleted_at IS NULL",
            wid(),
            invite.email,
          );
          let token = (await one<{ token: string | null }>("SELECT token FROM invites WHERE id=?", uuid.parse(b.inviteId)))?.token;
          if (!token) {
            token = inviteToken();
            await run("UPDATE invites SET token=? WHERE id=?", token, uuid.parse(b.inviteId));
          }
          const mail = { email: invite.email, inviter: user.name, workspace: ws?.name || "Flowplan", guest: !!invite.guest, page: invite.guest ? page?.title : undefined, token };
          limitInviter(user.id);
          if (!mailAllowed(invite.email)) throw new HttpError(429, "Zu viele Einladungen in kurzer Zeit. Bitte später erneut versuchen.");
          await run("UPDATE invites SET created_at=? WHERE id=?", Date.now(), uuid.parse(b.inviteId));
          afterCommit.push(async () => {
            if (await queueInviteMail(mail)) void dispatchMail();
          });
          result = { mail: !!mailConfig() };
        }
        break;
      }
      case "member.role": {
        // "The last owner stays" is read, then written: two owners demoting
        // each other at once would both pass on PostgreSQL – one at a time.
        await lockMembership(wid());
        await requireMember(user, wid(), "owner");
        const target = uuid.parse(b.userId),
          role = z.enum(["owner", "editor", "viewer", "remove"]).parse(b.role);
        const old = await one<{ role: string }>(
          "SELECT role FROM members WHERE workspace_id=? AND user_id=?",
          wid(),
          target,
        );
        if (!old) throw new HttpError(404, "Mitglied nicht gefunden.");
        if (
          old.role === "owner" &&
          role !== "owner" &&
          (await all(
            "SELECT user_id FROM members WHERE workspace_id=? AND role=?",
            wid(),
            "owner",
          )).length <= 1
        )
          throw new HttpError(400, "Der letzte Eigentümer muss bleiben.");
        if (role === "owner" && await isGuest({ id: target }, wid()))
          throw new HttpError(
            400,
            "Gäste zuerst zu Mitgliedern machen, bevor sie Eigentümer werden.",
          );
        if (role === "remove") {
          // Grants, groups and spaces go too: re-inviting starts afresh.
          await removeFromWorkspace(target, wid(), user.id);
        } else {
          await run(
            "UPDATE members SET role=? WHERE workspace_id=? AND user_id=?",
            role,
            wid(),
            target,
          );
          securityEvent("role.changed", { actorId: user.id, severity: role === "owner" ? "warn" : "info", detail: `${target} → ${role} in workspace ${wid()}` });
          // An SSO-managed membership keeps its source: the next SSO
          // sign-in sets the mapped role again (lib/sso-mappings.ts).
        }
        break;
      }
      // The same by a workspace owner (#975): only for people who belong to
      // no workspace this owner does not own (lib/member-name.ts).
      case "member.changeName": {
        await requireMember(user, wid(), "owner");
        const uid = uuid.parse(b.userId);
        result = { name: (await renameMember(user, uid, b, { workspaceId: wid() }, contentLocale())).name };
        afterCommit.push(() => profileChanged([uid]));
        break;
      }
      // SSO groups → membership and groups of this workspace (lib/sso-mappings.ts).
      // Only instance admins map SSO groups: a mapping brings people of the
      // whole instance into a workspace (and shows their addresses there).
      case "sso.mapping.add":
        await requireMember(user, wid(), "owner");
        requireAdmin(user);
        result = await addSsoMapping(wid(), b, user.id);
        break;
      case "sso.mapping.delete":
        await requireMember(user, wid(), "owner");
        requireAdmin(user);
        await deleteSsoMapping(wid(), b.id, user.id);
        break;
      // The same for any workspace, from the administration.
      case "admin.ssoMapping.add":
        requireAdmin(user);
        result = await addSsoMapping(wid(), b, user.id);
        break;
      case "admin.ssoMapping.delete":
        requireAdmin(user);
        await deleteSsoMapping(wid(), b.id, user.id);
        break;
      case "member.guest": {
        await lockMembership(wid());
        await requireMember(user, wid(), "owner");
        const target = uuid.parse(b.userId),
          guest = z.boolean().parse(b.guest);
        const member = await one<{ role: string }>(
          "SELECT role FROM members WHERE workspace_id=? AND user_id=?",
          wid(),
          target,
        );
        if (!member) throw new HttpError(404, "Mitglied nicht gefunden.");
        if (guest && member.role === "owner")
          throw new HttpError(400, "Eigentümer können keine Gäste sein.");
        // A guest manages no space: their spaces go to the owner acting –
        // but not their private ones (with the sub-spaces that inherit from
        // them), whose content nobody else has seen.
        if (guest)
          for (const space of await all<Space>("SELECT * FROM spaces WHERE workspace_id=? AND owner_id=?", wid(), target))
            if ((await privateSpaceOf(space))?.owner_id !== target)
              await run("UPDATE spaces SET owner_id=?,version=version+1 WHERE id=?", user.id, space.id);
        if (guest)
          await run(
            "INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING",
            wid(),
            target,
          );
        else
          await run(
            "DELETE FROM workspace_guests WHERE workspace_id=? AND user_id=?",
            wid(),
            target,
          );
        break;
      }
      // One page with a person, without the whole workspace (lib/page-share.ts).
      case "page.share":
        result = sharedWithMail(await sharePage(user, b));
        break;
      case "page.shareUpdate":
        result = await updatePageShare(user, b);
        break;
      // "Zugang für jemanden anfragen" (#528, lib/share-requests.ts): a
      // reader asks, those who may share decide – approving is page.share.
      case "share.request":
        result = await requestShare(user, b);
        break;
      case "share.request.withdraw":
        result = await withdrawShareRequest(user, b);
        break;
      case "share.request.decide": {
        const { shared, ...decided } = await decideShareRequest(user, b);
        if (shared) sharedWithMail(shared);
        result = decided;
        break;
      }
      case "grant.set": {
        const resource = uuid.parse(b.resourceId);
        const p = await one<Page>("SELECT * FROM pages WHERE id=?", resource),
          s = await one<Space>("SELECT * FROM spaces WHERE id=?", resource);
        if (!p && !s) throw new HttpError(404, "Ressource fehlt.");
        await lockMembership((p || s)!.workspace_id);
        // Own access of a sub-space (#818): also by who manages it.
        if (s?.parent_id && !p && (await canManageSpace(user, s))) await requireMember(user, s.workspace_id, "editor");
        else await requireMember(user, (p || s)!.workspace_id, "owner");
        // Widening access needs read access, as for page.share (#473):
        // managing a workspace never opens other members' private spaces.
        // Removing a grant stays open to every owner.
        if (b.role !== "remove" && !(p ? await pageRole(user, p) : await spaceRole(user, s!)))
          throw new HttpError(403, "Rechte vergibt nur, wer die Seite oder den Bereich selbst sehen darf.");
        const uid = b.userId ? uuid.parse(b.userId) : "",
          gid = b.groupId ? uuid.parse(b.groupId) : "";
        if (!uid && !gid)
          throw new HttpError(400, "Mitglied oder Gruppe erforderlich.");
        if (
          uid &&
          !(await one(
            "SELECT 1 FROM members WHERE workspace_id=? AND user_id=?",
            (p || s)!.workspace_id,
            uid,
          ))
        )
          throw new HttpError(400, "Mitglied fehlt.");
        if (
          gid &&
          !(await one(
            "SELECT 1 FROM groups WHERE id=? AND workspace_id=?",
            gid,
            (p || s)!.workspace_id,
          ))
        )
          throw new HttpError(400, "Gruppe fehlt.");
        await run(
          "DELETE FROM grants WHERE resource_id=? AND user_id=? AND group_id=?",
          resource,
          uid,
          gid,
        );
        // Bound to the resource it is for: the page (as checked above) or the space.
        if (b.role !== "remove")
          await run(
            "INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?,?)",
            resource,
            uid,
            gid,
            z.enum(["editor", "viewer"]).parse(b.role),
            p ? "page" : "space",
            (p || s)!.workspace_id,
          );
        break;
      }
      case "group.create": {
        await requireMember(user, wid(), "owner");
        const gid = id();
        await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", gid, wid(), str.parse(b.name));
        result = { id: gid };
        break;
      }
      // Rename and delete a group, where it is used, and who has access to
      // a space (#816, lib/workspace-groups.ts).
      case "group.rename":
        result = await renameGroup(user, b);
        break;
      // Group permissions (#1318): "Flowlets erstellen".
      case "group.rights":
        result = await setGroupRights(user, b);
        break;
      case "group.delete":
        result = await deleteGroup(user, b);
        break;
      case "group.usage":
        result = await groupUsage(user, b);
        break;
      case "space.access":
        result = await spaceAccess(user, b);
        break;
      case "group.member": {
        const gid = uuid.parse(b.groupId),
          g = await one<{ workspace_id: string }>(
            "SELECT * FROM groups WHERE id=?",
            gid,
          );
        if (!g) throw new HttpError(404, "Gruppe fehlt");
        await lockMembership(g.workspace_id);
        await requireMember(user, g.workspace_id, "owner");
        const uid = uuid.parse(b.userId);
        if (
          !(await one(
            "SELECT 1 FROM members WHERE workspace_id=? AND user_id=?",
            g.workspace_id,
            uid,
          ))
        )
          throw new HttpError(400, "Mitglied fehlt");
        // Joining a group that holds grants on private content one cannot
        // see would open it (#473): owners manage the members of every
        // group, but add themselves only where it gives no new read access.
        if (b.enabled && uid === user.id && !(await canJoinGroup(user, gid, g.workspace_id)))
          throw new HttpError(403, "Diese Gruppe hat Rechte auf private Inhalte, die du nicht sehen darfst. Du kannst dich nicht selbst hinzufügen.");
        if (b.enabled)
          await run("INSERT INTO group_members VALUES(?,?) ON CONFLICT DO NOTHING", gid, uid);
        else
          await run(
            "DELETE FROM group_members WHERE group_id=? AND user_id=?",
            gid,
            uid,
          );
        break;
      }
      case "template.save": {
        const p = await write();
        // A protected page's copies stay protected (#950): no template of
        // it, which every member, their tokens – and as an instance or
        // public template everyone – would read.
        if (await underProtection(p.id)) throw new HttpError(409, PROTECTED_NO_TEMPLATE);
        const payload = await pageTemplatePayload(user, p);
        const templateId = id();
        if (payload.length > 20_000_000)
          throw new HttpError(413, "Vorlage zu groß.");
        // The scope (#136): the page's space by default, `spaceId: null` the
        // whole workspace – then only with the workspace's tags and
        // definitions (refused, or without the space's: `spaceMeta: "remove"`).
        const templateSpace = b.spaceId === null ? null : b.spaceId === undefined ? p.space_id : uuid.parse(b.spaceId);
        if (templateSpace && templateSpace !== p.space_id)
          throw new HttpError(400, "Eine Vorlage gehört zum Bereich ihrer Seite oder zum ganzen Arbeitsbereich.");
        await requireTemplateScope(user, p.workspace_id, templateSpace, b.private ? "private" : "workspace");
        let storedPayload = payload;
        if (!templateSpace) {
          const refs = await templateSpaceRefs(payload, p.workspace_id, p.space_id);
          if (refs.length && b.spaceMeta !== "remove") throw new HttpError(409, spaceRefsMessage(refs));
          if (refs.length) storedPayload = await stripSpaceRefs(payload, refs);
        }
        await run(
          "INSERT INTO templates(id,workspace_id,space_id,name,kind,payload,created_by,visibility,category) VALUES(?,?,?,?,?,?,?,?,?)",
          templateId,
          p.workspace_id,
          templateSpace,
          str.parse(b.name),
          p.kind,
          storedPayload,
          user.id,
          b.private ? "private" : "workspace",
          z
            .enum(templateCategoryIds)
            .or(z.literal(""))
            .catch("")
            .parse(b.category ?? ""),
        );
        const quota = await quotaCheckpoint(p.workspace_id);
        await captureTemplateFiles(user, templateId, storedPayload);
        await quota();
        result = { id: templateId };
        break;
      }
      // Editing a saved page template's content (#461, lib/template-drafts.ts).
      case "template.draft":
        result = await openTemplateDraft(user, b);
        break;
      case "template.draft.discard":
        result = await discardTemplateDraft(user, b);
        break;
      case "template.content": {
        const template = await requireEditableTemplate(user, wid(), b.templateId, b.version);
        const p = await write();
        await requirePlaintext(p);
        if (await underProtection(p.id)) throw new HttpError(409, PROTECTED_NO_TEMPLATE);
        result = await replaceTemplateContent(user, template, p, await pageTemplatePayload(user, p), b);
        break;
      }
      case "template.copy":
        result = await copyPageTemplate(user, b);
        break;
      case "template.dependencies":
        result = await pageTemplateDependencies(user, b);
        break;
      // The properties the "New page" dialog offers for a template (#653).
      case "template.properties":
        result = await pageTemplateProperties(user, b);
        break;
      case "template.purge":
        result = await purgeTemplate(user, b);
        break;
      case "template.update":
      case "template.delete":
      case "template.restore":
        result = await managePageTemplate(user, b);
        break;
      case "template.apply": {
        const p = await write();
        const template = await requireTemplate(user, b.templateId, p.workspace_id);
        if (p.kind === "database" && b.version !== (await database(p.id)).version)
          throw new HttpError(
            409,
            "Die Datenbank wurde zwischenzeitlich geändert. Bitte neu laden.",
          );
        result = await applyPageTemplate(user, p, template, true, parseMetaPlan(b.meta));
        break;
      }
      case "page.fromShare": {
        // "Teilen an Flowplan": text and link from another app as a page.
        await requireMember(user, wid(), "editor");
        const sid = uuid.parse(b.spaceId);
        const shareSpace = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL", sid, wid());
        if (!shareSpace) throw new HttpError(404, "Bereich nicht gefunden.");
        // A page (or bookmark) lands in the space: only for those who may
        // write there, as with page.create. A record goes into its database,
        // whose rights requirePage checks below.
        if (b.as !== "record" && !["editor", "owner"].includes(await spaceRole(user, shareSpace) || ""))
          throw new HttpError(403, "Kein Zugriff auf Bereich.");
        const shared = z
          .object({
            title: z.string().max(300).optional(),
            text: z.string().max(20_000).optional(),
            url: z.string().max(2000).optional(),
          })
          .parse(b);
        const esc = (v: string) =>
          v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
        // Apps often put the link into the text as well.
        const link = shared.url || shared.text?.match(/https?:\/\/\S+/)?.[0] || "";
        const text = (shared.text || "").replace(link, "").trim();
        const safeLink = /^https?:\/\//.test(link) ? link : "";
        const html = cleanHtml(
          [
            ...text.split(/\n{2,}/).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`),
            safeLink ? `<p><a href="${esc(safeLink)}">${esc(safeLink)}</a></p>` : "",
          ].join(""),
        );
        const title =
          shared.title?.trim() ||
          text.split("\n")[0].slice(0, 120) ||
          (safeLink ? new URL(safeLink).hostname : "Geteilt");
        // Clipped article text (from /api/clip) follows the link.
        const article = typeof b.article === "string" ? cleanHtml(b.article.slice(0, 250_000)) : "";
        const body = article ? `${html}<hr>${article}` : html;
        if (b.as === "record") {
          const target = await requirePage(user, uuid.parse(b.databaseId));
          if (target.workspace_id !== wid()) throw new HttpError(400, "Nur innerhalb eines Arbeitsbereichs.");
          result = await captureRecord(user, { pageId: target.id, title: shared.title, text: shared.text, url: shared.url, article: article || undefined });
          break;
        }
        if (b.as === "bookmark") {
          if (!safeLink) throw new HttpError(400, "Ein Lesezeichen braucht einen Link.");
          const db = await bookmarksDatabase(wid(), sid, user.id);
          // The bookmarks database may lie below a journal with a PIN, or
          // be locked (as for every other write, see write() above).
          const dbPage = await requirePage(user, db, true);
          await requireUnlocked(user, dbPage);
          if (dbPage.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
          const saved = await addBookmarks(
            db,
            user.id,
            [{ title: title.slice(0, 300), url: safeLink, note: text.slice(0, 2000), content: article }],
            await hiddenRowIds(user, dbPage),
          );
          if (!saved.added) throw new HttpError(409, "Dieser Link ist schon unter den Lesezeichen.");
          result = { id: db, rowId: saved.ids[0] };
          break;
        }
        const created = await createPage(wid(), sid, user.id, title.slice(0, 200), "document");
        const stored = storedDocument(body);
        await run("UPDATE documents SET html=?,state=? WHERE page_id=?", stored.html, stored.state, created);
        result = { id: created };
        break;
      }
      case "page.toRecord": {
        // A file page's file goes into a Files property (#905, lib/file-records.ts).
        const moved = await pageToRecord(user, pid(), uuid.parse(b.databaseId), fileFieldChoiceSchema.parse({ fileField: b.fileField, createFileField: b.createFileField }));
        afterCommit.push(...moved.publish);
        result = moved.result;
        break;
      }
      // Several pages into a database (#926): what changes, then the move.
      case "pages.toRecordsPlan":
      case "pages.toRecords": {
        if (Array.isArray(b.pageIds) && b.pageIds.length > PAGES_BULK_MAX) throw new HttpError(400, "Höchstens 1000 Seiten auf einmal.");
        const ids = [...new Set(z.array(uuid).min(1).max(PAGES_BULK_MAX).parse(b.pageIds))];
        await requireMember(user, wid());
        if (action === "pages.toRecordsPlan") {
          result = await pagesToRecordsPlan(user, wid(), ids, b.databaseId ? uuid.parse(b.databaseId) : undefined);
          break;
        }
        const moved = await pagesToRecords(user, wid(), ids, uuid.parse(b.databaseId), fileFieldChoiceSchema.parse({ fileField: b.fileField, createFileField: b.createFileField }));
        afterCommit.push(...moved.publish);
        result = moved.result;
        break;
      }
      case "record.toPage": {
        // The reverse: a record becomes a page (lib/record-to-page.ts).
        const moved = await recordToPage(user, pid(), uuid.parse(b.rowId), {
          spaceId: uuid.parse(b.spaceId),
          parentId: b.parentId ? uuid.parse(b.parentId) : null,
          keepProperties: b.keepProperties !== false,
        });
        afterCommit.push(...moved.publish);
        result = moved.result;
        break;
      }
      case "capture.record":
        result = await captureRecord(user, b);
        break;
      case "capture.target":
        result = await setCaptureTarget(user, wid(), b.pageId ? uuid.parse(b.pageId) : null);
        break;
      // "Eingang sortieren" (#940, lib/inbox-sort.ts): an item of the
      // person's capture inbox moved with rows.transfer / record.toPage
      // (run through command() here, in this transaction), and the rules.
      case "inbox.apply":
        result = await applySort(user, b, (u, input) => command(u, input, true));
        break;
      case "inbox.rules":
        result = await saveSortRules(user, b);
        break;
      case "bookmarks.import": {
        await requireMember(user, wid(), "editor");
        const sid = uuid.parse(b.spaceId);
        const importSpace = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL", sid, wid());
        if (!importSpace) throw new HttpError(404, "Bereich nicht gefunden.");
        // The bookmarks database is created in the space – rights first.
        if (!["editor", "owner"].includes(await spaceRole(user, importSpace) || ""))
          throw new HttpError(403, "Kein Zugriff auf Bereich.");
        const items = parseBookmarksHtml(z.string().max(20_000_000).parse(b.html));
        if (!items.length) throw new HttpError(400, "In der Datei wurden keine Lesezeichen gefunden.");
        const db = await bookmarksDatabase(wid(), sid, user.id);
        const dbPage = await requirePage(user, db, true);
        await requireUnlocked(user, dbPage);
        if (dbPage.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
        const saved = await addBookmarks(db, user.id, items, await hiddenRowIds(user, dbPage));
        result = { id: db, added: saved.added, skipped: saved.skipped };
        break;
      }
      case "calendar.feed":
        result = await createCalendarFeed(user, pid(), z.string().max(100).parse(b.viewId));
        break;
      case "calendar.feed.revoke":
        await revokeCalendarFeed(user, pid(), z.string().max(100).parse(b.viewId));
        break;
      case "calendar.caldav":
        result = await createCalDavAccess(user, pid(), z.string().max(100).parse(b.viewId));
        break;
      case "calendar.caldav.revoke":
        await revokeCalDavAccess(user, pid(), z.string().max(100).parse(b.viewId));
        break;
      // Google / Microsoft 365 calendar sync, per person (lib/calendar-sync.ts).
      case "calendarSync.map":
        result = await saveCalendarMapping(user, b);
        break;
      case "calendarSync.unmap":
        await deleteCalendarMapping(user, b);
        break;
      case "calendarSync.disconnect":
        await disconnectCalendar(user, b);
        break;
      // A person's calendars by iCal link (#1924, lib/ical-calendars.ts).
      case "icalCalendar.add":
        result = await addIcal(user, b, newIcal);
        break;
      case "icalCalendar.update":
        result = await updateIcal(user, b);
        break;
      case "icalCalendar.remove":
        await removeIcal(user, b);
        break;
      // A meeting note for an appointment of a journal day (lib/meeting-notes.ts).
      case "meeting.note":
        result = await createMeetingNote(user, b);
        break;
      case "token.create":
        result = await createApiToken(user, b);
        break;
      case "token.revoke":
        await revokeApiToken(user, b.id);
        break;
      // App passwords for folders over WebDAV (#1663, lib/webdav-passwords.ts).
      case "webdav.create":
        result = await (await import("./webdav-passwords")).createWebdavPassword(user, b);
        break;
      case "webdav.revoke":
        await (await import("./webdav-passwords")).revokeWebdavPassword(user, b.id);
        break;
      case "webhook.delete":
        await deleteWebhook(user, b);
        break;
      // E-mail inbound capture, by workspace owners (lib/inbound-mail.ts).
      case "inbound.save":
        result = await saveInboundAddress(user, b);
        break;
      case "inbound.rotate":
        result = await rotateInboundToken(user, b);
        break;
      case "inbound.review":
        // Approve or reject a held-back mail (#1093).
        result = await decideInboundReview(user, b);
        break;
      case "inbound.delete":
        result = await deleteInboundAddress(user, b);
        break;
      case "admin.user": {
        requireAdmin(user);
        const uid = uuid.parse(b.userId);
        if (uid === user.id)
          throw new HttpError(
            400,
            "Das eigene Konto kann nicht gesperrt werden.",
          );
        if (!(await one("SELECT 1 FROM users WHERE id=?", uid))) throw new HttpError(404, "Benutzer nicht gefunden.");
        await setUserDisabled(uid, !!b.disabled);
        securityEvent("admin.user", { actorId: user.id, detail: `${b.disabled ? "disabled" : "enabled"} ${uid}` });
        break;
      }
      case "admin.quota": {
        requireAdmin(user);
        const quota = z
          .number()
          .int()
          .min(0)
          .max(10_000_000)
          .nullable()
          .parse(b.quotaMb);
        await setWorkspaceQuota(uuid.parse(b.workspaceId), quota);
        break;
      }
      // Accounts with e-mail and password: admin right, reset link.
      case "admin.localAdmin": {
        requireAdmin(user);
        const uid = uuid.parse(b.userId);
        if (uid === user.id && !b.admin)
          throw new HttpError(400, "Das eigene Admin-Recht kann nur eine andere Person entziehen.");
        await setLocalAdmin(uid, b.admin === true);
        securityEvent(b.admin === true ? "admin.granted" : "admin.revoked", { actorId: user.id, detail: `local account ${uid}` });
        break;
      }
      // Lost phone: the authenticator app of an account is turned off.
      case "admin.twoFactorReset":
        requireAdmin(user);
        await adminResetTwoFactor(uuid.parse(b.userId));
        securityEvent("admin.user", { actorId: user.id, detail: `two-factor reset ${b.userId}` });
        break;
      // Without e-mail (#405, lib/email-change.ts): the address of an
      // account with e-mail and password, in the activity log with both.
      case "admin.changeEmail":
        requireAdmin(user);
        result = await adminChangeEmail(user, uuid.parse(b.userId), b, contentLocale());
        break;
      // "Namen ändern …" (#975, lib/member-name.ts): an account's display
      // name, in the activity log with both names and told to the person.
      case "admin.changeName": {
        requireAdmin(user);
        const uid = uuid.parse(b.userId);
        result = { name: (await renameMember(user, uid, b, { admin: true }, contentLocale())).name };
        afterCommit.push(() => profileChanged([uid]));
        break;
      }
      case "admin.resetLink":
        requireAdmin(user);
        result = { url: await adminResetLink(uuid.parse(b.userId)) };
        securityEvent("admin.user", { actorId: user.id, detail: `password reset link ${b.userId}` });
        break;
      // "Konto erstellen" (#433, lib/account-create.ts): an account with
      // e-mail and password for someone else, and its link once more.
      case "admin.createAccount":
        requireAdmin(user);
        result = await adminCreateAccount(user, b, contentLocale());
        break;
      case "admin.accountLink":
        requireAdmin(user);
        result = await adminResendWelcome(user, uuid.parse(b.userId), contentLocale());
        break;
      // Accounts with an unconfirmed address (#436,
      // lib/unconfirmed-deletion.ts): the dialog's numbers, marking for
      // deletion and cancelling; the person's own link once more.
      case "admin.unconfirmedPlan":
        requireAdmin(user);
        result = await unconfirmedPlan(user, b, contentLocale());
        break;
      case "admin.unconfirmedMark":
        requireAdmin(user);
        result = await markUnconfirmed(user, b, contentLocale());
        break;
      case "admin.unconfirmedCancel":
        requireAdmin(user);
        await cancelUnconfirmed(user, uuid.parse(b.userId));
        break;
      case "account.keepLink":
        result = await resendKeepLink(user, contentLocale());
        break;
      case "admin.revoke":
        requireAdmin(user);
        if (!(await one("SELECT 1 FROM users WHERE id=?", uuid.parse(b.userId)))) throw new HttpError(404, "Benutzer nicht gefunden.");
        await run("DELETE FROM sessions WHERE user_id=?", uuid.parse(b.userId));
        securityEvent("session.revoked", { actorId: user.id, detail: `all sessions of ${b.userId}` });
        break;
      // Chat (#951, lib/chat.ts): channels, direct messages, threads.
      case "chat.channel.create":
      case "chat.channel.update":
      case "chat.channel.delete":
      case "chat.channel.members":
      case "chat.channel.leave":
      case "chat.channel.join":
      case "chat.channel.admins":
      case "chat.dm.open":
      case "chat.send":
      case "chat.edit":
      case "chat.delete":
      case "chat.react":
      case "chat.read":
      case "chat.notify":
      case "chat.toTask":
      case "chat.toPage":
      case "chat.retention":
      case "chat.pin":
      case "chat.schedule":
      case "chat.schedule.cancel":
      case "chat.remind":
      case "chat.receipts":
      case "chat.status":
      case "chat.dnd":
      case "chat.quiet":
      case "chat.typing":
      case "chat.showTyping":
      case "chat.webhook.create":
      case "chat.webhook.regenerate":
      case "chat.webhook.revoke":
        if (!isChatAction(action)) throw new HttpError(400, "Unbekannte Aktion.");
        result = await chatCommand(user, action, b);
        break;
      // Scheduled meetings (#953, lib/scheduling/): invitations go out by
      // e-mail once the command committed.
      case "scheduling.create":
      case "scheduling.update":
      case "scheduling.cancel":
      case "scheduling.respond":
      case "scheduling.vote":
      case "scheduling.decide":
      case "scheduling.minutes":
      case "scheduling.actions":
      case "scheduling.guestLink":
      case "scheduling.guest":
      case "scheduling.freebusy":
        if (!isSchedulingAction(action)) throw new HttpError(400, "Unbekannte Aktion.");
        result = await schedulingCommand(user, action, b);
        if (MAILING_ACTIONS.includes(action)) afterCommit.push(() => void dispatchMail());
        break;
      // Booking pages (#1655, lib/appointments/): one's own page and types.
      case "appointments.page":
      case "appointments.create":
      case "appointments.update":
      case "appointments.delete":
      case "appointments.calendars":
      case "appointments.calendarAnswer":
      case "appointments.link":
      case "appointments.linkDelete":
      case "appointments.noShow":
      case "appointments.team":
      case "appointments.teamDelete":
      case "appointments.teamMember":
      case "appointments.teamAnswer":
      case "appointments.host":
      case "appointments.cancel":
        result = await appointmentsCommand(user, action, b, freeForBooking);
        break;
      default:
        throw new HttpError(400, "Unbekannte Aktion.");
    }
    // A change of one record answers with the record's version after it –
    // automations included –, so the next change of the same record can
    // carry it right away (lib/row-queue.ts, #104).
    if (rowVersionActions.has(action) && typeof b.rowId === "string" && result && typeof result === "object" && !Array.isArray(result)) {
      const changed = await one<{ version: number }>("SELECT version FROM rows WHERE id=?", b.rowId);
      if (changed) result = { ...result, rowVersion: changed.version };
    }
    // Content changes: who edited, and followers are told.
    if (edited && editActions.has(action) && typeof b.pageId === "string")
      await recordPageEdit(user, b.pageId);
    // A changed record is a change of its database: "Recently updated" on
    // the start page and the page lists sort by the database's time (#369).
    if (recordEditActions.has(action) && typeof b.pageId === "string" && (action !== "row.button" || edited))
      await run("UPDATE pages SET updated_at=? WHERE id=? AND kind='database'", nowText(), b.pageId);
    // Workflows: a page's content or title changed (debounced, lib/workflows/hooks.ts).
    if ((action === "document.sync" || action === "whiteboard.sync") && typeof b.pageId === "string" && edited)
      await pageChangedEvent(b.pageId, user.id, ["content"]);
    if (action === "page.update" && typeof b.pageId === "string" && (b.patch as { title?: unknown } | undefined)?.title !== undefined)
      await pageChangedEvent(b.pageId, user.id, ["title"]);
    // Whoever creates a page follows it.
    const createdId = (result as { id?: unknown } | null)?.id;
    if (action === "page.create" && typeof createdId === "string" && !user.apiScope)
      await setFollowing(user, createdId, true);
    if (
      ![
        // Written with the old and new address (lib/email-change.ts).
        "admin.changeEmail",
        // Written with the old and new name (lib/member-name.ts).
        "admin.changeName",
        "member.changeName",
        // Written with the new account and its address (lib/account-create.ts).
        "admin.createAccount",
        "admin.confirmEmail",
        // Written as approved or declined (lib/share-requests.ts).
        "share.request.decide",
        // Written per account with the address and the day (lib/unconfirmed-deletion.ts).
        "admin.unconfirmedPlan",
        "admin.unconfirmedMark",
        "admin.unconfirmedCancel",
        // Written per change (lib/limits-file.ts); a dry run changes nothing.
        "admin.limitsImport",
        // Written with the names and what went (lib/workspace-groups.ts);
        // the other two only read.
        "group.rename",
        "group.delete",
        "group.usage",
        "space.access",
        // Only reads where a space may go (#2014).
        "space.moveCheck",
        // Only reads what a folder has before an upload into it (#1660).
        "folder.checkTree",
        // Only reads which public links the trash would end (#2063).
        "page.trashCheck",
        // Only reads what a template would bring (#653).
        "template.properties",
        // Only reads the records a page's relation can point to (#1972).
        "property.target",
        // Only reads what moving pages into a database would change (#926).
        "pages.toRecordsPlan",
        // Written once per import (lib/settings-file.ts); a dry run changes nothing.
        "admin.settingsImport",
        "document.sync",
        "document.markdown",
        "row.document.sync",
        "whiteboard.sync",
        "workflow.sync",
        "workflow.validate",
        "notification.read",
        "favorite",
        "favorite.today",
        // Studying is private (docs/specs/flashcards.md §13.3): no trace in
        // the activity log.
        "study.queue",
        "study.review",
        "study.reviews",
        "study.reminder",
        "study.undo",
        // Logged with its details where it happens (#1090).
        "comment.remove",
        // Own reminders are private (#810): no trace in the activity log.
        "pageReminder.set",
        "pageReminder.delete",
        "pageReminder.list",
        "study.prefs",
        "study.history",
        "study.params",
        "study.optimize",
        "study.cards",
        "study.card",
        "study.card.undo",
        "study.info",
        "study.custom",
        "study.due",
        "study.stats",
      ].includes(action) &&
      // Chat messages, reactions and read marks are private (#951).
      !UNAUDITED_CHAT_ACTIONS.has(action) &&
      // Favourites of a selection: as unaudited as a single favourite.
      !(action === "pages.bulk" && (b.operation === "favorite" || b.operation === "unfavorite"))
    )
      await audit(
        user.id,
        action,
        // The first id the input names – ids are strings: String() of
        // another value from the body ({"toString":0}) would throw.
        [b.pageId, b.spaceId, b.workspaceId, b.userId].find((value): value is string => typeof value === "string" && value !== "") ?? "",
      );
    return result;
  };
  // Files copied by a command count towards the person's storage.
  const checked = async () => {
    const check = await userStorageCheckpoint(user);
    const value = await execute();
    await check();
    return value;
  };
  // Commands that may end the Git export of a space: its working copy goes
  // once the settings are gone.
  if (GIT_EXPORT_ENDS.has(action)) afterCommit.push(sweepSpaceGitCopies);
  // The person's own settings changed (#945): their other tabs and apps
  // load the bootstrap again – only theirs, and the signal names nothing.
  if (changesOwnSettings(action)) afterCommit.push(() => profileChanged([user.id]));
  const applied = async () => {
    await keyed?.begin(action);
    const value = await checked();
    await keyed?.end(value, action);
    return value;
  };
  // Commands that check a secret (a journal PIN) keep the count of wrong
  // ones although they refuse (lib/db.ts refuseKeeping).
  const keeps = KEEPS_REFUSALS.get(action);
  const result = withinTransaction
    ? await applied()
    : keeps
      ? await transactionKeepingRefusals(applied, user, keeps(user, b))
      : copiesAhead(action, b)
        ? await withCopiesAhead(user, action, b, async () => await transaction(applied, user))
        : await transaction(applied, user);
  try {
    await commandWebhooks(action, b, result, user.name);
  } catch (error) {
    console.error("Webhook-Ereignis fehlgeschlagen", error);
  }
  // What it means for the checklist "Erste Schritte" (lib/getting-started.ts).
  try {
    await gettingStartedAfterCommand(user, action, b, result);
  } catch (error) {
    console.error("Checkliste „Erste Schritte“ nicht aktualisiert", error);
  }
  if (deferred && withinTransaction) {
    deferred.push(...afterCommit);
    return result;
  }
  for (const task of afterCommit)
    try {
      await task();
    } catch (error) {
      console.error("Nachlauf eines Befehls fehlgeschlagen", error);
    }
  return result;
}
// page.import: the text's format, and its conversion ahead of the
// transaction – of the text the command will most likely take (the
// Markdown without its frontmatter when it has one; the command converts
// again in the rare case it keeps the frontmatter as text).
function pageImportFormat(format: unknown): ImportFormat {
  return format === "html" ? "html" : format === "markdown" ? "markdown" : "text";
}
async function pageImportConversion(user: Identity, b: Record<string, unknown>) {
  await requireMember(user, uuid.parse(b.workspaceId), "editor");
  const content = z.string().max(2_000_000).parse(b.content);
  str.parse(b.title);
  const front = b.format === "markdown" ? splitFrontmatter(content) : null;
  const text = front && Object.keys(front.data).length > 0 ? front.body : content;
  return { text, converted: await importDocument(pageImportFormat(b.format), text, { owner: user.id }) };
}
// One emoji (with modifiers and joiners), nothing else.
const reactionEmoji = z
  .string()
  .max(32)
  .regex(/^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\ufe0f)+$/u, "Nur ein Emoji.");
type StoredReaction = { emoji: string; user_id: string; name: string };
export async function commentReactions(user: Identity, commentId: string) {
  return groupedReactions(
    user,
    await all<StoredReaction>(
      "SELECT r.emoji,r.user_id,u.name FROM comment_reactions r JOIN users u ON u.id=r.user_id WHERE r.comment_id=? ORDER BY r.created_at",
      commentId,
    ),
  );
}
// Those of all comments of a page (a database: of all its records), in one
// query, by comment.
async function pageCommentReactions(user: Identity, pageId: string) {
  const byComment = new Map<string, StoredReaction[]>();
  for (const { comment_id, ...row } of await all<StoredReaction & { comment_id: string }>(
    "SELECT r.comment_id,r.emoji,r.user_id,u.name FROM comments c JOIN comment_reactions r ON r.comment_id=c.id JOIN users u ON u.id=r.user_id WHERE c.page_id=? ORDER BY r.created_at",
    pageId,
  )) {
    const rows = byComment.get(comment_id);
    if (rows) rows.push(row);
    else byComment.set(comment_id, [row]);
  }
  return new Map([...byComment].map(([commentId, rows]) => [commentId, groupedReactions(user, rows)]));
}
function groupedReactions(user: Identity, rows: StoredReaction[]) {
  const byEmoji = new Map<string, { emoji: string; count: number; mine: boolean; names: string[] }>();
  for (const row of rows) {
    const entry = byEmoji.get(row.emoji) || { emoji: row.emoji, count: 0, mine: false, names: [] };
    entry.count++;
    entry.names.push(row.name);
    if (row.user_id === user.id) entry.mine = true;
    byEmoji.set(row.emoji, entry);
  }
  return [...byEmoji.values()];
}
// Commands whose refusals keep their bookkeeping (wrong PINs counted,
// lib/journal-extras.ts): run in transactionKeepingRefusals, with the locks
// their checks take (held until the count is committed).
const pinLocks = (user: Identity, b: Record<string, unknown>) => (typeof b.pageId === "string" ? [pinAttemptKey(user, b.pageId)] : []);
const KEEPS_REFUSALS = new Map<string, (user: Identity, b: Record<string, unknown>) => string[]>([
  ["journal.unlock", pinLocks],
  ["journal.lock", pinLocks],
  // The protection password of a space (#950).
  ["protection.unlock", (user, b) => (typeof b.spaceId === "string" ? [protectionAttemptKey(user, b.spaceId)] : [])],
  ["protection.set", (user, b) => (typeof b.spaceId === "string" ? [protectionAttemptKey(user, b.spaceId)] : [])],
]);
// Commands that change one record (`rowId`) under its version.
const rowVersionActions = new Set([
  "row.update",
  "row.button",
  "row.appearance",
  "row.recurrence",
  "row.repeat",
  "row.detachOccurrence",
  "row.move",
  "row.schedule",
]);
// Commands that change a page's content (`pageId`): recorded as an edit
// (lib/page-activity.ts); "My activity" counts them from the activity log
// (lib/my-activity.ts).
// Actions that change a database's records (#369).
const recordEditActions = new Set([
  "row.create",
  "row.update",
  "row.button",
  "row.delete",
  "row.document.sync",
  "row.move",
  "row.schedule",
  "rows.bulk",
  "rows.linkCheck",
  "rows.transfer",
  "rows.import",
]);
export const editActions = new Set([
  "document.sync",
  "database.update",
  "database.settings",
  "study.settings",
  "survey.save",
  "row.schedule",
  "timeline.cascade",
  "timeline.link",
  "timeline.unlink",
  "timeline.restore",
  "row.move",
  "rows.bulk",
  "rows.linkCheck",
  "rows.transfer",
  "row.create",
  "row.document.sync",
  "rows.import",
  "row.update",
  "row.button",
  "row.delete",
  "whiteboard.sync",
  "notebook.sheet.add",
  "notebook.sheet.duplicate",
  "notebook.sheet.delete",
  "notebook.sheet.move",
  "notebook.sheet.paper",
  "notebook.paper",
  "notebook.import",
  "notebook.sheet.meta",
  "notebook.sheet.links",
  "notebook.sheet.tapes",
  "notebook.outline",
  "notebook.outline.add",
  "notebook.sheets.duplicate",
  "notebook.sheets.delete",
  "notebook.trash.restore",
  "notebook.sheets.transfer",
  "row.recurrence",
  "row.repeat",
  "row.detachOccurrence",
  "row.appearance",
  "snapshot.restore",
  "row.snapshot.restore",
  "page.update",
]);
// Webhooks for records and pages changed through commands.
async function commandWebhooks(action: string, b: Record<string, unknown>, result: unknown, actor?: string) {
  const created = (result as { id?: unknown } | null)?.id;
  // Shared or captured as a record (or bookmark): a new record, not a page.
  const capturedRow = (result as { rowId?: unknown } | null)?.rowId;
  if ((action === "page.fromShare" || action === "capture.record") && typeof capturedRow === "string")
    return await commandWebhooks("row.create", b, { id: capturedRow }, actor);
  if ((action === "page.create" || action === "page.fromShare") && typeof created === "string") {
    const page = await one<{ workspace_id: string; title: string; kind: string; parent_id: string | null }>(
      "SELECT workspace_id,title,kind,parent_id FROM pages WHERE id=?",
      created,
    );
    if (page)
      await emitWebhook(page.workspace_id, "page.created", {
        pageId: created,
        title: page.title,
        kind: page.kind,
        parentId: page.parent_id,
      }, actor);
    return;
  }
  // A pressed button (#2087): only when the record changed.
  const changedByButton = action === "row.button" && !!(result as { record?: unknown } | null)?.record;
  const rowId = action === "row.create" ? created : action === "row.update" || changedByButton ? b.rowId : null;
  if (typeof rowId !== "string") return;
  const row = await one<{ page_id: string; cells: string; workspace_id: string }>(
    "SELECT r.page_id,r.cells,p.workspace_id FROM rows r JOIN pages p ON p.id=r.page_id WHERE r.id=?",
    rowId,
  );
  if (!row) return;
  await emitWebhook(row.workspace_id, action === "row.create" ? "row.created" : "row.updated", {
    pageId: row.page_id,
    rowId,
    cells: JSON.parse(row.cells),
    ...(action === "row.update" ? { changed: Object.keys((b.cells as object) || {}) } : {}),
  }, actor);
}
// Live editing: clients send their state vector, so the answer only holds
// what they are missing instead of the whole document.
function liveVector(vector: unknown) {
  if (typeof vector !== "string" || !vector || vector.length > 200_000) return null;
  return Buffer.from(vector, "base64");
}
function liveState(doc: Y.Doc, merged: Uint8Array, vector: unknown) {
  const v = liveVector(vector);
  return Buffer.from(v ? Y.encodeStateAsUpdate(doc, v) : merged).toString("base64");
}
function liveDiff(state: string, vector: unknown) {
  const v = liveVector(vector);
  if (!v) return state;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, Buffer.from(state, "base64"));
    return Buffer.from(Y.encodeStateAsUpdate(doc, v)).toString("base64");
  } finally {
    doc.destroy();
  }
}
const liveClient = (client: unknown) =>
  typeof client === "string" && client.length <= 64 ? client : undefined;
async function createWorkspaceInner(user: string, name: string) {
  const wid = id(),
    sid = id();
  await run(
    "INSERT INTO workspaces(id,name,created_by) VALUES(?,?,?)",
    wid,
    name,
    user,
  );
  await run("INSERT INTO members VALUES(?,?,?)", wid, user, "owner");
  await run(
    "INSERT INTO spaces(id,workspace_id,name,owner_id) VALUES(?,?,?,?)",
    sid,
    wid,
    "Teamspace",
    user,
  );
  await createPage(wid, sid, user, "Willkommen");
  return wid;
}
import { inlineCommentCommand, messageInput } from "./inline-comments";
import { commentAttachments, commentMentions, richCommentSchema } from "./comment-content";
import { attachmentNote, commentBodyFor, commentPresenter, trashDroppedAttachments } from "./comment-extras";
import { gettingStarted, gettingStartedAfterCommand, gettingStartedCommand } from "./getting-started";
import { sampleSpaceCommand, sampleSpaceOf } from "./sample-space";
import {
  archivedThreadsSchema,
  importInlineComments,
} from "./inline-comment-archive";
import { ensureRowDocument } from "./row-documents";
import { newerLayouts } from "./document-format";
import { requireKnownBlocks } from "./document-format-guard";
import { createCalendarFeed, revokeCalendarFeed } from "./calendar-feed";
import { createApiToken, revokeApiToken } from "./api-tokens";
import { deleteWebhook, emitWebhook, mentionWebhook } from "./webhooks";
import { addSsoMapping, deleteSsoMapping } from "./sso-mappings";
import { dispatchMail, mailConfig, queueInviteMail } from "./mail";
import { documentChanged, documentKey, publishDocumentUpdate, threadsChanged } from "./document-live";
import { notificationsChanged, pagesChanged, profileChanged, treeChanged } from "./workspace-live";
import { listDateReminders, setDateReminder } from "./date-reminders";
import { deletePageReminder, listPageReminders, setPageReminder } from "./page-reminders";
import { setRowAppearance, setRowRecurrence } from "./row-appearance";
import { setRowRepeat } from "./repeat-records";
import { parseRepeat } from "./recurrence";
import { reviewsDue, setPageOwner, setPageReview } from "./page-review";
import { parseAliases, setPageAliases } from "./page-aliases";
import {
  applyPortableMeta,
  canManageScope,
  frontmatterMeta,
  memberByName,
  pageMetaFor,
  pagePropertiesCommand,
  setPageValues,
  portableMeta,
  workspaceTaxonomy,
} from "./page-properties-server";
import { prepareTagFields, reconcileTagFields, tagCells } from "./tag-fields";
import { applyMovePlan, changeScope, metaUsage, moveForeignMeta, needsPlanMessage, parseMetaPlan } from "./meta-scope-server";
import { tagBulkCommand } from "./tag-bulk-server";
import { choiceFor } from "./meta-scope";
import { splitFrontmatter } from "./frontmatter";
import { frontmatterAliases, storedAliases } from "./aliases";
import { aliasField, aliasList } from "./aliases";
import { copyPublication } from "./publication-copy";
import { purgeTrashedRow, restoreTrashedRow, trashRow } from "./row-trash";
import { purgeTrashedFile, restoreFile, trashFiles, trashUnusedFiles } from "./file-trash";
import { renameFile } from "./file-rename-server";
import { NOT_A_FOLDER, copyFiles, folderRevision, moveCheck, moveFiles } from "./folders";
import { folderWidthPatch } from "./folder-width";
import { useFile } from "./file-links";
import { mediaToPage, mediaToRecord } from "./media-reuse";
import { mergeFiles } from "./file-duplicates";
import { emptyTrash, purgeTemplate, purgeTrashedPage, restoreTrashedPage, trashDays } from "./trash";
import { dashboardData, saveDashboard, saveFlowletTile } from "./dashboard";
import { keepFlowletViews, saveFlowletView } from "./flowlet-view";
import { notebookArchive, notebookCommand, notebookData } from "./notebook";
import { discardTemplateDraft, openTemplateDraft, replaceTemplateContent, requireEditableTemplate, templateDraftInfo } from "./template-drafts";
import { deleteSticker, deleteTemplate, insertSticker, listStickers, listTemplates, notebookPictures, renameSticker, saveSticker, updateTemplate } from "./notebook-library";
import { transferSheets } from "./notebook-organize";
import { quotaCheckpoint, setWorkspaceQuota } from "./instance-ops";
import { rowChanged, rowCreated } from "./automations";
import { buttonWorkflowNames, cleanButtons, pressButton } from "./record-button-server";
import { withoutButtonCells } from "./record-button";
import { workflowCommand } from "./workflows/commands";
import { commentEvent, pageChangedEvent, pageCreatedEvent, pageMovedEvent } from "./workflows/hooks";
import { assertWorkflowsEnabled, createWorkflowRecord, restoreVersion, workflowState } from "./workflows/store";
import { emptyGraph } from "./workflows/graph";
import { applyDatabaseProposal, forgetAiFields, prepareAiFields } from "./ai/database-fields";
import { ct, contentLocale } from "./content-locale";
import { TABLE_DATABASE_LIMITS, tableToDatabase } from "./table-database";
import { ensureBlockIds, linkedBlockIds } from "./block-links";
import { filterAsync, forEachAsync, mapAsync } from "./each-async";
import { publicPagesOf, trashPageTree } from "./page-trash";
import { archivePageTree, restoreArchivedPage } from "./page-archive";
import { recordParents, requireRecordParent } from "./record-pages";
import { labelsFor } from "./link-labels-server";
