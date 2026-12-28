import { MAX_RECORDING_MINUTES } from "@/modules/shared/transcription";
import { MAX_PROPERTIES } from "@/modules/document-model/page-properties";
import { slaCommented } from "@/modules/sla/sla-server";
import { fillPagePlaceholders } from "@/modules/templates/page-placeholders";
import { replacedState } from "@/modules/document-model/document-lineage";
import { rescuePageDocument, rescueRowDocument } from "@/modules/documents/document-rescue";
import { withReadMemo } from "@/modules/platform/read-memo";
import { withRowActivity } from "@/modules/platform/row-activity-context";
import { applyImportUpdates, importMatchInput, planImportMatch, previewImportMatch } from "@/modules/databases/import-update";
import { applyRelationMatch, previewRelationMatch, relationMatchInput } from "@/modules/databases/import-relations";
import { checkedNewCells, checkImportedRows, relationMatchKeys } from "@/modules/databases/client-cells";
import { importedAuthor, importedTime, importNotes, keepTicketNumbers, NOTES_PER_CALL, parseNotes, requireImportToken, type ImportNote } from "@/modules/databases/record-import";
import { duplicateNewOptions } from "@/modules/database-model/option-search";
import { sidebarPages, withKeptParts, workspaceMembers } from "@/modules/workspaces/bootstrap-pages";
import { noteRequestAction } from "@/modules/platform/request-context";
import { noteCommand } from "@/modules/platform/metrics";
import { shiftArea } from "@/modules/platform/server-metrics";
import { setUserTextMenu, userTextMenu } from "@/modules/documents/user-text-menu";
import { setUserPageIcon, userPageIcon } from "@/modules/documents/user-page-icon";
import { setUserExternalLinkIcon, userExternalLinkIcon } from "@/modules/document-model/user-external-link-icon";
import { setUserVocabularyMarks, userVocabularyMarks } from "@/modules/vocabulary/user-vocabulary-marks";
import { hasVocabulary } from "@/modules/vocabulary/vocabulary-server";
import { discoveryPanelsBoot, setUserDiscoveryPanels, setWorkspaceDiscoveryPanels } from "@/modules/document-model/discovery-panels-server";
import { setUserDiscoveryFold, userDiscoveryFolds } from "@/modules/document-model/discovery-folds-server";
import { setUserQuoteShortcut, userQuoteShortcut } from "@/modules/documents/user-quote-shortcut";
import { setUserGoogleEmbedsAuto, userGoogleEmbedsAuto } from "@/modules/document-model/user-google-embeds";
import { setUserNextcloudEmbedsAuto, userNextcloudEmbedsAuto } from "@/modules/nextcloud/user-nextcloud-embeds";
import { setUserFormattingToolbar, userFormattingToolbar } from "@/modules/documents/user-formatting-toolbar";
import { bootTheme, chooseTheme, deleteTheme, saveTheme, setWorkspaceTheme, themeToolbarDefault, themesView } from "@/modules/appearance/ui-themes-server";
import { setUserToolbarLayout, userToolbarLayoutState } from "@/modules/documents/user-toolbar-layout";
import { setUserMotion, userMotion } from "@/modules/appearance/user-motion";
import { setUserCorners, userCorners } from "@/modules/appearance/user-corners";
import { setUserInstallHint, userInstallHint } from "@/modules/mobile/user-install-hint";
import { cornersSchema } from "@/modules/shared/corners-pref";
import { installHintStepSchema } from "@/modules/shared/install-hint";
import { setUserFullWidthPages, userFullWidthPages } from "@/modules/documents/user-page-width";
import { setUserCommentMargin, userCommentMargin } from "@/modules/comments/user-comment-margin";
import { setUserPageComments, setUserSubpageList, userPageLayout } from "@/modules/document-model/user-page-layout";
import { pageCommentsSchema, subpageListSchema } from "@/modules/shared/page-layout-prefs";
import { setUserStrikeDoneTasks, userStrikeDoneTasks } from "@/modules/documents/user-done-strike";
import { setUserWhiteboardCanvas, userWhiteboardCanvas } from "@/modules/whiteboards/user-whiteboard-canvas";
import { setUserPageOpen, userPageOpen } from "@/modules/documents/user-page-open";
import { setUserSidebarTabLayout, setUserSidebarTabs, userSidebarTabLayout, userSidebarTabs } from "@/modules/app-shell/user-sidebar-tabs";
import { setUserSidebarLayout, userSidebarLayout } from "@/modules/app-shell/user-sidebar-layout";
import { sidebarLayoutInput } from "@/modules/shared/sidebar-layout";
import { inWorkspaceOrder, setWorkspaceOrder } from "@/modules/workspaces/user-workspace-order";
import { setUserPageMode, userPageMode } from "@/modules/documents/user-page-mode";
import { pageModeSchema, spacePageModeColumn, spacePageModeOf, spacePageModeSchema } from "@/modules/shared/page-mode";
import { clockPrefSchema } from "@/modules/shared/clock-pref";
import { personalFontSchema } from "@/modules/appearance/personal-font";
import { motionPrefSchema } from "@/modules/shared/motion-pref";
import { textSizeSchema } from "@/modules/shared/text-size-pref";
import { strikeDoneTasksSchema } from "@/modules/ui/done-strike-pref";
import { formattingToolbarSchema } from "@/modules/shared/toolbar-pref";
import { pageIconPrefSchema } from "@/modules/shared/page-icon-pref";
import { pageOpenSchema } from "@/modules/database-model/page-open-pref";
import { fullWidthPagesSchema } from "@/modules/document-model/page-width-pref";
import { quoteShortcutSchema } from "@/modules/shared/quote-shortcut-pref";
import { textMenuPrefSchema } from "@/modules/shared/text-menu-pref";
import { toolbarLayoutSchema } from "@/modules/shared/toolbar-layout";
import { commentMarginSchema } from "@/modules/comments/comment-margin-pref";
import { setUserFont, userFont } from "@/modules/appearance/user-font";
import { setUserTextSize, userTextSize } from "@/modules/appearance/user-text-size";
import { setUserHiddenSidebarTools, userHiddenSidebarTools } from "@/modules/app-shell/user-sidebar-tools";
import { setUserNotificationSound, userNotificationSound } from "@/modules/notifications/user-notification-sound";
import { setUserTaskDoneSound, userTaskDoneSound } from "@/modules/notifications/user-task-done-sound";
import { deviceClock, setUserClock, userClock } from "@/modules/notifications/user-clock";
import { setUserFoldedGroups, userFoldedGroups } from "@/modules/tasks/user-my-tasks-folded";
import { setUserPostponeOptions, userPostponeOptions } from "@/modules/tasks/user-postpone-options";
import { setFeedFolds } from "@/modules/databases/user-feed-folds";
import { setUserStartScreen, userStartScreen } from "@/modules/mobile/user-start-screen";
import { adminSetUpdateNotes, recentReleaseNotes, setUserUpdateNotes, userUpdateNotes } from "@/modules/admin/user-update-notes";
import { adminSetSettingsLevel, setUserSettingsLevel, userSettingsLevel } from "@/modules/settings/user-settings-level";
import { adminResetFeatureModules, applyModulesToAll, setUserFeatureModules, userFeatureModules } from "@/modules/feature-modules/user-feature-modules";
import { addedOffFields, addedOffViews, kindModule, moduleOffError, modulesOff, pageModule, refuseOffCommand, requireModule } from "@/modules/feature-modules/instance-modules";
import { moduleOffIn, refuseWorkspaceOffCommand, requireModuleIn, setWorkspaceModules, workspaceModuleOffError, workspaceModulesOff } from "@/modules/feature-modules/workspace-modules";
import { featureContentCounts } from "@/modules/feature-modules/feature-content";
import { deleteWorkspaceFont, fontNameSchema, importLook, renameWorkspaceFont, saveWorkspaceTheme, setPersonalLook, setPlainLook, userLook, workspaceLook } from "@/modules/appearance/workspace-fonts";
import { personalLookPatchSchema, personalLookSchema, workspaceThemeSchema } from "@/modules/appearance/workspace-theme";
import { importLinkRules, linkRulesImport, linkRulesInput, saveWorkspaceLinkRules, workspaceLinkRules } from "@/modules/editor-kit/auto-link-rules";
import { importNavigation, saveWorkspaceNavigation, workspaceNavigation } from "@/modules/workspaces/workspace-navigation-server";
import { spacesAsShown } from "@/modules/workspaces/workspace-navigation";
import { importPrintPresets, saveWorkspacePrintPresets, setUserPrintSettings, userPrintSettings, workspacePrintPresets } from "@/modules/import-export/print-settings";
import { deletePdfTemplate, listPdfTemplates, savePdfTemplate, starterSource, usablePdfTemplate } from "@/modules/import-export/pdf-templates";
import { requireDocumentSize } from "@/modules/document-model/document-size";
import { patchStillApplies } from "@/modules/databases/row-patch";
import { writeLinkResults } from "./link-check-write";
import { bannersFor } from "@/modules/admin/banners-for";
import type { TransactionHook } from "@/modules/platform/idempotency";
import { teamReply } from "@/modules/forms/service-desk";
import { deletePlugin, updatePlugin } from "@/modules/marketplace/plugins";
import { activateFlowletVersion, approveFlowlet, blockFlowlet, deleteFlowletVersion, setGroupRights } from "@/modules/flowlets/flowlets";
import { addDomain, removeDomain, savePublicationTheme } from "@/modules/publishing/custom-domains";
import { afterEncryptedPageCreate, e2eeCommand, guardEncryptedCommand, isEncryptedPage, makeSpaceEncrypted, requirePlaintext } from "@/modules/auth/e2ee-server";
import { emergencyCommand } from "@/modules/auth/emergency-access";
import { deadmanCommand } from "@/modules/auth/dead-man-switch";
import { saveInstanceAi, saveUserAiProvider, setUserAiPolicy } from "@/modules/ai/settings";
import { saveUserAiPrefs } from "@/modules/ai/model-policy";
import { saveImageLibraryKey } from "@/modules/files/image-library-key";
import { saveAiRule, saveQuotaConfig } from "@/modules/ai/admin-rule";
import { setAiBlock, setAiRule } from "@/modules/ai/access";
import { aiStatus } from "@/modules/ai/resolve";
import { markdownSource } from "@/modules/import-export/markdown";
import { markdownToHtml } from "@/modules/import-export/markdown-import";
import { importContentHtml } from "@/modules/document-model/import-content";
import { IMPORT_CONTENT_MAX } from "@/modules/databases/import-batches";
import { legalLinks } from "@/modules/platform/legal-links";
import { aboutInfo } from "@/modules/instance/about";
import { backendDiagnostics } from "@/modules/admin/diagnostics";
import { checkUpdateNow, knownUpdate, putOffUpdate, updateHintFor } from "@/modules/admin/update-check";
import { deleteAccount, deleteOwnAccount, deletionPlan, ownDeletionPlan, setUserDisabled } from "@/modules/auth/account-deletion";
import { mergeAccounts, mergePreview } from "@/modules/auth/account-merge";
import { cancelUnconfirmed, markUnconfirmed, pendingDeletionOf, resendKeepLink, unconfirmedPlan } from "@/modules/auth/unconfirmed-deletion";
import { addToDirectoryGroup, directoryGroupMembers, directoryGroupNames, personDirectoryGroups, removeFromDirectoryGroup } from "@/modules/auth/directory-groups";
import { transcriptionQuota } from "@/modules/transcription/transcription-quota";
import { mediaServerConfigured } from "@/modules/instance/media-config";
import { importEnvMb, importLimitMb } from "@/modules/import-export/importers/upload";
import { assertMayCreateWorkspace, limitGroupNames, ownedWorkspaces, setGroupLimits, setUserLimits, userBytes, userLimitDetails, userStorageCheckpoint } from "@/modules/admin/user-limits";
import { exportLimitsFile, importLimitsFile } from "@/modules/admin-console/limits-file";
import { exportSettingsFile, importSettingsFile } from "@/modules/admin-console/settings-file";
import { instanceSettingsChanged } from "@/modules/admin/instance-settings-events";
import { fixedLanguage, setFixedLanguage } from "@/modules/platform/user-locale";
import { validateTicketPrefix } from "@/modules/database-model/ticket-refs";
import { conversionPreview, freePrefix, importPreview, importTicketNumbers, raiseTicketCounter, setNextTicketNumber, TAKEOVER_TYPES, takeOverTicketNumbers, ticketCounter } from "@/modules/database-model/ticket-numbers";
import { TICKET_MAX } from "@/modules/database-model/ticket-takeover";
import { prepareSubtaskFields } from "@/modules/databases/subtasks-server";
import { timeCommand } from "@/modules/timetracking/time-tracking";
import { sprintCommand } from "@/modules/databases/sprints";
import { studyCommand } from "@/modules/study/study";
import { saveStudySettings } from "@/modules/study/study-deck";
import { studyOptimize } from "@/modules/study/study-optimize";
import { chatCommand, isChatAction, UNAUDITED_CHAT_ACTIONS } from "@/modules/chat/chat";
// The chat's conversations as the context of a call, what calls ask of the chat and where their recordings go (modules/chat/chat-registrations.ts).
import "@/modules/chat/chat-registrations";
// The displays of a call and the calls of a booked room (modules/calls/call-extras-registry.ts, modules/rooms/meeting-calls.ts).
import "@/modules/displays/call-registration";
import "@/modules/calls/room-calls";
// The booking of a meeting and whose bookings start a workflow (modules/calls/meeting-bookings.ts, modules/workflows/booking-triggers.ts).
import "@/modules/appointments/registrations";
// The calendar statuses of the chat's presence register from scheduling (modules/chat/presence.ts).
import "@/modules/scheduling/calendar-status";
// Install the document search port for command and data-step entry points.
// Collections now depend only on index maintenance.
import "@/modules/search/search-index";
import { MAILING_ACTIONS, isSchedulingAction, schedulingCommand } from "@/modules/scheduling/commands";
import { askHandover } from "@/modules/appointments/hosts";
import { appointmentsCommand } from "@/modules/appointments/manage";
import { clearHtmlScripts, htmlScriptsHash, setHtmlScripts } from "@/modules/viewers/html-scripts-trust";
import { gitSetup } from "@/modules/issues/git-setup";
import { gitAccessCommand } from "@/modules/issues/git-backlinks";
import { issueSyncCommand } from "@/modules/issues/issue-connections";
import { queueIssuePush } from "@/modules/database-model/issue-sync-queue";
import { deleteRecordView, saveRecordView } from "@/modules/tasks/cross-records";
import { createCalDavAccess, revokeCalDavAccess } from "@/modules/calendar/caldav-access";
import { deleteCalendarMapping, disconnectCalendar, saveCalendarMapping } from "@/modules/calendar/calendar-mappings";
import { createMeetingNote } from "@/modules/meetings/meeting-notes";
import { createMonthSummary, saveAiSummary } from "@/modules/journal/journal-summary";
import { restoreBlock, restoreBlockInput } from "@/modules/documents/restore-block";
import { saveSurvey } from "@/modules/forms/survey-server";
import { transferRows } from "@/modules/databases/row-transfer";
import { databaseSettings, updateDatabaseSettings } from "@/modules/databases/database-settings";
import { clientSettings } from "@/modules/databases/database-settings-store";
import { commentLocked, lockStampFor, mayRemoveComments, stampLockedComments } from "@/modules/databases/comment-lock-server";
import { COMMENT_LOCKED, COMMENT_REMOVED, COMMENT_REMOVE_OWNERS, COMMENT_REMOVE_UNLOCKED, commentsLockedBy } from "@/modules/databases/comment-lock";
import { database, publicRows, rows } from "@/modules/databases/database-row";
export { database, publicRows, rows };
export { pageData, type PageRowsOptions } from "./page-data";
import { commentReactions } from "./page-data";
import { restoreWhiteboardSnapshot, syncWhiteboard } from "@/modules/whiteboards/whiteboard";
import { journalDate, openJournalDay, rollJournal, rollJournals } from "@/modules/journal/journal";
import { journalDayLink, journalZone, pageCounts, removeEmptyJournalDays } from "@/modules/journal/journal-days";
import { OFFLINE_JOURNAL_MAX, offlineEntryHasText } from "@/modules/journal/journal-offline";
import { editActions, recentVisits, recordPageEdit, setFollowing } from "@/modules/document-model/page-activity";
import { commentRecipients, commentTextMentions, mayHearComment } from "@/modules/document-model/comment-recipients";
import { MAX_ARCHIVE_ROWS } from "@/modules/import-export/archive-limits";
import { setPersonalFilters } from "@/modules/databases/personal-filters-server";
import { setPropertiesCollapsed, setRecordPropertiesCollapsed, setRecordRelatedCollapsed } from "@/modules/document-model/page-view-prefs";
import { saveSidebarState, sidebarState, sidebarStateInput } from "@/modules/app-shell/sidebar-state";
import { changeDocTask, deleteDocTask, indexPageTasks, markTasksSeen, reindexRowTasks, restoreDocTask, syncDocTasks } from "@/modules/tasks/doc-tasks";
import { taskBadges } from "@/modules/tasks/task-badges";
import { dayIn, parseZone } from "@/modules/shared/person-day";
import { addPersonalTask } from "@/modules/tasks/personal-tasks";
import { setMyTaskTarget } from "@/modules/tasks/my-task-target";
import { setUserUnassignedTasks } from "@/modules/tasks/unassigned-tasks-pref";
import { moveMyTask, taskMoveTargets, undoMoveMyTask } from "@/modules/api/my-task-move";
import { assignablePeople } from "@/modules/tasks/my-task-assign";
import { runTasksBatch, undoTasksBatch } from "@/modules/api/my-tasks-batch";
import { setTaskProperties } from "@/modules/tasks/my-task-properties";
import { linkMention } from "@/modules/documents/page-graph";
import { followRename } from "@/modules/documents/link-titles";
import { captureRecord, setCaptureTarget } from "@/modules/capture/capture";
import { applySort, captureInboxBadge, saveSortRules } from "@/modules/capture/inbox-sort";
import { decideInboundReview, deleteInboundAddress, rotateInboundToken, saveInboundAddress } from "@/modules/capture/inbound-mail";
import { prepareReply, queueReply } from "@/modules/capture/requester-mail";
import { pageToRecord, pagesToRecords, pagesToRecordsPlan } from "@/modules/databases/page-to-record";
import { fileFieldChoiceSchema } from "@/modules/databases/file-records";
import { recordToPage } from "@/modules/databases/record-to-page";
import { addBookmarks, bookmarksDatabase, parseBookmarksHtml } from "@/modules/capture/web-clip";
import { transcriptionEnabled } from "@/modules/transcription/transcribe";
import { drawioServerConfig } from "@/modules/drawio/drawio-bundle";
import { officeOffer } from "@/modules/office/office-server";
import { journalOf, journalSettings, journalSidebarModes, journalDayTitleFormats, lockJournalNow, pinAttemptKey, pinSchema, revokePublicAccess, saveDayEntry, setJournalCalendar, setJournalLock, setJournalOptions, setJournalTemplate, setJournalTrackers, templateFromDay, trackerSchema, unlockJournal } from "@/modules/journal/journal-extras";
import { inPinJournal, PIN_JOURNAL_NOT_SHARED, requireUnlocked } from "@/modules/page-locks/page-locks";
import { underProtection } from "@/modules/workspaces/lock-ancestors";
import { lockSpaceNow, PROTECTED_NO_TEMPLATE, renewWhileEditing, protectionAttemptKey, protectionStatus, reindexIfShielded, requireProtectionIn, setPageProtected, setSpaceProtection, unlockSpace } from "@/modules/page-locks/protected-pages";
import { setCompletedMine } from "@/modules/journal/journal-completed";
import { templateFromSaved } from "@/modules/templates/journal-saved-template";
import { transferPages } from "@/modules/documents/page-transfer";
import { demoAllows } from "@/modules/auth/demo";
import { adminResetLink, isLocalAccount, setLocalAdmin } from "@/modules/auth/local-auth";
import { adminConfirmEmail, adminCreateAccount, adminResendWelcome } from "@/modules/admin/account-create";
import { adminChangeEmail } from "@/modules/auth/email-change";
import { renameMember } from "@/modules/auth/member-name";
import { cleanDefaults, creationTime, withDefaults } from "@/modules/database-model/field-defaults";
import { cleanRequired } from "@/modules/database-model/field-required";
import { isLdapAccount } from "@/modules/auth/ldap-auth";
import { validWorkspaceIcon } from "@/modules/workspaces/workspace-icon";
import { applyWorkspaceSetup, setupSummary, workspaceSetupSchema } from "@/modules/feature-modules/workspace-setup";
import { cleanRecordLayout, parseRecordLayout, recordLayoutSchema } from "@/modules/database-model/record-layout";
import { afterContactWrite, contactCellsFor, deriveContactCells, isContactsDatabase } from "@/modules/contacts/contacts";
import {
  assertRowAccess,
  hiddenRowIds,
  setRowAccess,
  visibleRows,
} from "@/modules/record-access/row-access";
import { assertFieldsWritable, hasFieldAccess, hiddenFieldsFor, mergeHiddenFields, stripCells, unwritableFieldIds, validateFieldAccess } from "@/modules/record-access/field-access";
import { cellText } from "@/modules/shared/cell-text";
import { scheduleRow, cascadeTimeline, linkTimeline, restoreTimeline, unlinkTimeline } from "@/modules/databases/row-schedule";
import { recordDocumentAuthors } from "@/modules/document-model/document-authors";
import { importBibliography, removeFromBibliography } from "@/modules/documents/bibliography-server";
import { rewriteFormulaReferences } from "@/modules/shared/formula";
import { validateCalculations } from "@/modules/databases/database-summary";
import { spaceColorSchema, spaceIconSchema } from "@/modules/workspaces/space-appearance";
import { mutateLinkedDatabase } from "@/modules/databases/linked-databases";
import { notesToRecords } from "@/modules/whiteboards/whiteboard-to-records";
import { tasksToDatabase, undoTasksToDatabase } from "@/modules/tasks/tasks-to-database";
import {
  manageSpace,
  duplicateSpace,
  manageWorkspace,
  canManageSpace,
  requireSpaceManager,
  removeFromWorkspace,
} from "@/modules/workspaces/workspace-lifecycle";
import { saveSpaceGitExport, sweepSpaceGitCopies } from "@/modules/import-export/space-git-export";
import { reorderChildSpaces, reorderSpaces, SPACE_ORDER, visibleSpaces } from "@/modules/workspaces/space-order";
import { moveSubspace, saveSpaceOverview, subspaceParent } from "@/modules/workspaces/subspaces";
import {
  coverSchema,
  appearanceSchema,
  pageAppearance,
  pageIconSchema,
  iconSizeSchema,
} from "@/modules/ui/page-appearance";
import { validateCover, validateIcon, applyAppearance, snapshotAppearance } from "@/modules/document-model/page-covers";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { inboxNotifications, notificationBulk, unreadNotifications } from "@/modules/notifications/notification-inbox";
import {
  moveRow,
  maintainRowOrders,
  validateViewRowOrders,
} from "@/modules/databases/row-order-server";
import { remapViewReferences } from "@/modules/database-model/view-references";
import { remapLinkedAttributes } from "@/modules/databases/linked-view-references";
import { remapFlowletBindings, templateFlowlets } from "@/modules/document-model/flowlet-copy";
import { transformFilterGroup } from "@/modules/database-model/database-filters";
import type { Filter, Identity, Page, Space, Field, Row, View, Workspace } from "@/modules/shared/types";
import { captureTemplateFiles } from "@/modules/templates/template-files";
import { detachOccurrence } from "@/modules/calendar/recurrence-detach";
import { instanceSettings, saveInstanceSettings } from "@/modules/instance/instance-settings";
import { ownDisplays, presentDisplays } from "@/modules/displays/store";
import { mailClientBoot } from "@/modules/mail/mail-client-config";
import { adminBrandingView, createBrandingProfile, deleteBrandingProfile, removeBrandingAsset, saveBranding, workspaceBrand, workspaceBrandingView } from "@/modules/publishing/branding";
import { starterSettingsInput } from "@/modules/workspaces/starter-content";
import { feedbackFor, feedbackSettingsInput } from "@/modules/admin-console/feedback-target";
import { marketplaceConfig } from "@/modules/marketplace/marketplace-config";
import { incidentThreshold, notificationPrefs, resetNotificationPrefs, setEmailForAll, setNotificationPref } from "@/modules/notifications/notification-prefs";
import { setWeeklyDigest, weeklyDigestPrefs } from "@/modules/notifications/weekly-digest";
import { saveShortcuts, shortcutsInput, userShortcuts } from "@/modules/app-shell/user-shortcuts";
import { homeLayout, resetHomeLayout, saveHomeConfig, saveHomeLayout, saveHomeNote, setTeamDefault } from "@/modules/home/home-layout";
import { sharePage, updatePageShare } from "@/modules/workspaces/page-share";
import { decideShareRequest, requestShare, withdrawShareRequest } from "@/modules/workspaces/share-requests";
import { limitInviter, mailAllowed } from "@/modules/platform/action-limits";
import { templateCategoryIds } from "@/modules/platform/template-categories";
import {
  createCollection,
  deleteCollection,
  duplicateCollection,
  listCollections,
  reorderCollections,
  restoreCollection,
  saveSearchAsCollection,
  updateCollection,
} from "@/modules/search/collections";
import {
  requireTemplate,
  applyPageTemplate,
  databaseTemplateExtras,
  managePageTemplate,
  copyPageTemplate,
  pageTemplateDependencies,
  pageTemplateProperties,
  requireTemplateScope,
  stripSpaceRefs,
  templateSpaceRefs,
} from "@/modules/templates/page-templates";
import { MAX_TEMPLATE_PAYLOAD, spaceRefsMessage } from "@/modules/shared/template-rules";
import { formSettings, saveFormSubmission } from "@/modules/forms/forms";
import { dropCells, holdsValues, restoreRemovedValues } from "@/modules/databases/removed-field-values";
import { formConfigSchema } from "@/modules/database-model/form-settings";
import { cleanFormConfigTexts } from "@/modules/forms/form-text";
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
} from "@/modules/databases/database-operations";
import { versionHtml } from "@/modules/document-model/version-payload";
import { cleanNoTime, validZone, withoutNewTimes } from "@/modules/shared/date-values";
import { cleanMultiPerson, personCell, personIds } from "@/modules/database-model/person-values";
import { convertPersonValues } from "@/modules/databases/person-values-server";
import { copiedPickerFilter } from "@/modules/database-model/relation-default-filter";
import { keepPickerFilters, readablePickerFilters } from "@/modules/database-model/relation-default-filter-server";
import { field, view } from "@/modules/databases/database-schema";
import { publishPage, protectPublication } from "@/modules/publishing/publication";
import { publicAppearanceSchema } from "@/modules/publishing/public-appearance";
import { publishSpace, spacePublication, spacePublishInput } from "@/modules/publishing/space-publication";
import { protectionChanges } from "@/modules/publishing/share-access";
import { adminResetTwoFactor } from "@/modules/auth/two-factor";
import { manageShareLink } from "@/modules/publishing/share-links";
import { assertMayPublish } from "@/modules/publishing/public-sharing";
import { recordShareCommand, recordShares } from "@/modules/publishing/record-share";
import { validateDatabaseRelations } from "@/modules/database-model/related-data";
import { configureRelation } from "@/modules/databases/two-way-relations";
import { restoreRelationPairs } from "@/modules/database-model/relation-sync";
import { duplicatePageTree, withDeferredCopyPlacement } from "@/modules/documents/page-tree";
import { PAGES_BULK_MAX } from "@/modules/shared/bulk-limits";
import { applyStarterTemplate, starterTemplates } from "./starter-templates";
import { restrictedRows } from "./api-indexes";
import { catalogFor } from "@/modules/templates/template-catalogs";
import { templateKeys } from "@/modules/templates/template-catalog";
import { catalogRows } from "@/modules/templates/template-rows";
import { claimPageId, claimRowIds, claimSheetId } from "@/modules/offline/client-ids";
import {
  selectedRowTemplate,
  saveRowTemplate,
  manageRowTemplate,
} from "@/modules/databases/row-documents";
import {
  replaceRowDocument,
  syncRowDocument,
  restoreRow,
  snapshotRow,
  ensureRowDocument,
} from "@/modules/document-model/row-document";
import { requireRow } from "@/modules/record-access/require-row";
import { applyTemplate, fillNewRecord, prepareManualApply, rawTemplate, storeTemplateNames } from "@/modules/databases/record-template-apply";
import { z } from "zod";
import * as Y from "yjs";
import { todayFavoriteIds, setTodayFavorite } from "@/modules/journal/today-favorites";
import { all, one, run, id, transaction, transactionKeepingRefusals, audit, nowText, sql, lockMembership } from "@/modules/platform/db";
import { emptyDocumentHtml } from "@/modules/document-model/empty-document";
// ---- Drizzle query builder (modules/platform/orm.ts) ----
import { and, countDistinct, desc, eq, gt, isNull, max, ne, notLike, sql as dsql } from "drizzle-orm";
import { orm, changes } from "@/modules/platform/orm";
import { commentReactionsTable } from "@/modules/platform/db-schema/comment-reactions";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { favoritesTable } from "@/modules/platform/db-schema/favorites";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { grantsTable } from "@/modules/platform/db-schema/grants";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { inviteGrantsTable } from "@/modules/platform/db-schema/invite-grants";
import { invitesTable } from "@/modules/platform/db-schema/invites";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { membersTable } from "@/modules/platform/db-schema/members";
import { notebookSheetsTable } from "@/modules/platform/db-schema/notebook-sheets";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowFavoritesTable } from "@/modules/platform/db-schema/row-favorites";
import { rowTemplatesTable } from "@/modules/platform/db-schema/row-templates";
import { rowTrashTable } from "@/modules/platform/db-schema/row-trash";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { sharedCommentsTable } from "@/modules/platform/db-schema/shared-comments";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { userIdentitiesTable } from "@/modules/platform/db-schema/user-identities";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workflowDraftsTable } from "@/modules/workflows/db-schema/workflow-drafts";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
// ---- end Drizzle ----
import { convertFormattedValues } from "@/modules/platform/formatted-text";
import { convertTypes } from "@/modules/databases/type-conversion-server";
import { applyOptionConversions, prepareOptionConversions } from "@/modules/database-model/select-conversion-server";
import { applyOptionRenames } from "@/modules/databases/option-renames-server";
import { optionRenamesSchema } from "@/modules/databases/option-renames";
import { colorOptions, fillOptionColors, withOptionColors } from "@/modules/database-model/option-colors";
import { restoreVersionSettings } from "@/modules/databases/database-version-settings";
import { securityEvent, noteDangerousHtml } from "@/modules/auth/security-events";
import { deleteGroup, groupUsage, renameGroup, spaceAccess } from "@/modules/workspaces/workspace-groups";
import { acceptInvite, acceptPendingInvites, inviteToken, type Invite } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { chosenInviteGroups } from "@/modules/workspaces/invite-groups";
import { createInviteLink, inviteLinksEnabled, revokeInviteLink } from "@/modules/workspaces/invite-links";
import { documentRevision } from "@/modules/document-model/document-revision";
import { applyDocumentUpdate, cleanHtml, htmlState, storedDocument, stateHtml } from "@/modules/document-model/document-server";
import { importDocument, importedDocument, type ImportFormat } from "@/modules/import-export/document-import";
import { assertDocumentFits } from "@/modules/import-export/document-limits";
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
  withSteadyRights,
  assertSharingRight,
} from "@/modules/workspaces/permissions";
import {
  createPage,
  databaseKinds,
} from "@/modules/workspaces/seed";
const str = z.string().min(1).max(500),
  uuid = z.string().uuid();
const commandSchema = z.object({ action: str }).passthrough();
const createdPage = z.object({ id: z.string() });
type CommandBody = Parameters<CommandRunner>[1];
type CommandResult = Awaited<ReturnType<CommandRunner>>;
type CommandTask<Result = unknown> = () => Result;
type CreatedRow = { id: string; status?: "created"; number?: number };

function isText(value: CommandBody[string]): value is string {
  return Object(value) !== value && z.util.getParsedType(value) === "string";
}

function commandFields(value: Parameters<typeof commandSchema.parse>[0]): CommandBody | undefined {
  return value == null ? undefined : Object(value);
}

function inviteGroupList(encoded: string) {
  const groups: string[] = JSON.parse(encoded);
  return groups.join(",");
}

function startMailDispatch() {
  dispatchMail().catch((error) => console.error("E-Mail-Versand fehlgeschlagen", error));
}

// Settings → Speicher & KI (and its tile): what applies, where it comes from
// (the names of the person's own groups only), the instance's link for more
// and the person's storage per workspace they belong to. Administrators are
// not limited (modules/admin/user-limits.ts): 0 = unlimited, the instance's largest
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
    // The media server for calls (modules/calls/route.ts): only shown where the instance has one.
    mediaServerConfigured: mediaServerConfigured(),
  };
  // The largest import (modules/import-export/importers/upload.ts, #855): the import page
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
function favoriteTitleField(encoded: string) {
  const fields: Field[] = JSON.parse(encoded);
  return fields[0]?.id || "title";
}

async function bootstrapUpdate() {
  try {
    return await knownUpdate();
  } catch {
    return null;
  }
}

// `zone`: the browser's time zone (modules/shared/person-day.ts, the cookie
// `flowplan-zone`), for the person's "today" of the task count.
// Checked against changes of rights by other processes while it is read
// (modules/workspaces/permissions.ts, withSteadyRights).
export async function bootstrap(user: Identity, wid?: string, zone?: string | null) {
  return await withSteadyRights(async () => await bootstrapOnce(user, wid, zone));
}
async function bootstrapOnce(user: Identity, wid?: string, zone?: string | null) {
  if (!user.demo && !user.apiScope) await acceptPendingInvites(user.id);
  // In the person's own order (#991, modules/workspaces/user-workspace-order.ts): the
  // workspace menu, its shortcuts and the apps list them so.
  // w.* goes into the response: raw, so no column is left out.
  const workspaces = await inWorkspaceOrder(user.id, (await all<{
    id: string;
    name: string;
    icon: string;
    role: Workspace["role"];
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
  // across requests while nothing changed them (modules/workspaces/bootstrap-pages.ts).
  await workspaceRoles(user, workspace.id);
  const { pages, stored: storedPages, tag: pagesTag } = await sidebarPages(user, workspace.id, guestHere);
  const visibleSpaceIds = new Set(pages.map((p) => p.space_id));
  // Guests only see themselves; members see who is a guest.
  const { members, tag: membersTag } = await workspaceMembers(user, workspace.id, guestHere);
  // The workspace as a library and its hidden places (#564).
  const navigation = await workspaceNavigation(workspace.id);
  const settings = await instanceSettings();
  const shownTheme = await bootTheme(user.id, workspace.id);
  return withKeptParts({
    // The session's unlock key stays on the server (#950).
    user: { ...user, unlockKey: undefined },
    // Signs in with e-mail and password (and passkeys) rather than SSO.
    localAccount: await isLocalAccount(user.id),
    // Sign-in methods (#101): a local account may have removed its
    // password; whether an SSO identity is connected.
    hasPassword: (await orm.select({ user_id: localAccountsTable.user_id }).from(localAccountsTable).where(and(eq(localAccountsTable.user_id, user.id), ne(localAccountsTable.password_hash, ""))).limit(1)).length > 0,
    ssoLinked: (await orm.select({ user_id: userIdentitiesTable.user_id }).from(userIdentitiesTable).where(eq(userIdentitiesTable.user_id, user.id)).limit(1)).length > 0,
    ldapAccount: await isLdapAccount(user.id),
    workspaces,
    workspace,
    // The workspace's look (#196, modules/appearance/workspace-theme.ts) and whether this
    // person chose Flowplan's own look or their own colours instead (#796:
    // lookChoice, plainLook, personalLook).
    look: await workspaceLook(workspace.id),
    // The theme that applies here (docs/specs/themes.md, modules/appearance/ui-theme.ts):
    // this person's choice over the workspace's default over Flowplan's.
    uiTheme: shownTheme,
    // The workspace's own logo and icon (#1127, modules/publishing/branding.ts): the
    // sidebar's mark and the browser tab while it is open.
    branding: await workspaceBrand(workspace.id),
    ...(await userLook(user.id)),
    // "Schriftart" (#512, modules/appearance/personal-font.ts): this person's typeface,
    // over the workspace's interface font.
    uiFont: await userFont(user.id),
    // "Textgröße" (#857, modules/shared/text-size-pref.ts): how large this person
    // reads the text of pages, records and comments.
    textSize: await userTextSize(user.id),
    // "Symbole unten in der Seitenleiste" (#589, modules/shared/sidebar-tools-pref.ts):
    // the symbols this person hid from the sidebar's bottom row.
    hiddenSidebarTools: await userHiddenSidebarTools(user.id),
    // Automatic links (#202, modules/editor-kit/auto-link.ts) for the editors.
    linkRules: await workspaceLinkRules(workspace.id),
    // "Menü bei Textauswahl" (#200, modules/shared/text-menu-pref.ts).
    textMenu: await userTextMenu(user.id),
    // Print options (#215, modules/shared/print-options.ts): the person's last choice
    // and own presets, the workspace's presets.
    print: await userPrintSettings(user.id),
    printPresets: await workspacePrintPresets(workspace.id),
    // "Seitensymbol" (#214, modules/shared/page-icon-pref.ts).
    pageIcon: await userPageIcon(user.id),
    // "Symbol bei externen Links" (#217, modules/document-model/external-link-icon-pref.ts).
    externalLinkIcon: await userExternalLinkIcon(user.id),
    // Vocabularies (#1799, modules/document-model/vocabulary.ts): whether there is one this
    // person may read (else the app loads nothing), and their switch.
    vocabulary: await hasVocabulary(user, workspace.id),
    vocabularyMarks: await userVocabularyMarks(user.id),
    // The panels below pages and records (#1015, modules/shared/discovery-panels.ts):
    // what applies, the person's own choice and the workspace's default.
    discoveryPanels: await discoveryPanelsBoot(user.id, workspace.id),
    // "Verwandte Seiten" / "Verlinkt von" folded below pages (#1201, modules/shared/discovery-folds.ts).
    discoveryFolds: await userDiscoveryFolds(user.id),
    // "`>` erzeugt" (#230, modules/shared/quote-shortcut-pref.ts).
    quoteShortcut: await userQuoteShortcut(user.id),
    // "Google-Einbettungen immer laden" (#1095, modules/shared/google-embeds-pref.ts).
    googleEmbedsAuto: await userGoogleEmbedsAuto(user.id),
    // "Nextcloud-Einbettungen immer laden" (#1274, modules/nextcloud/nextcloud-embeds-pref.ts).
    nextcloudEmbedsAuto: await userNextcloudEmbedsAuto(user.id),
    // "Formatierungsleiste" (#235, modules/shared/toolbar-pref.ts).
    // Never chosen: the theme's switch formattingToolbar, else the account's
    // default (hidden for accounts created since 0.17.0).
    formattingToolbar: await userFormattingToolbar(user.id, themeToolbarDefault(shownTheme)),
    // "Formatierungsleiste anpassen" (#292, modules/shared/toolbar-layout.ts).
    // The layout, the default it falls back to (the instance's, else the
    // built-in one) and whether it is the person's own.
    ...(await userToolbarLayoutState(user.id).then(({ layout, standard, custom }) => ({ toolbarLayout: layout, toolbarLayoutDefault: standard, toolbarLayoutCustom: custom }))),
    // "Animationen" (#260, modules/shared/motion-pref.ts).
    motion: await userMotion(user.id),
    // "Ecken" (#1374, modules/shared/corners-pref.ts).
    corners: await userCorners(user.id),
    // "App installieren" in the sidebar: how often it was closed (#1374, modules/shared/install-hint.ts).
    installHint: await userInstallHint(user.id),
    // "Seiten in voller Breite anzeigen" (#257, modules/document-model/page-width-pref.ts).
    fullWidthPages: await userFullWidthPages(user.id),
    // "Textkommentare: am Rand / unter dem Dokument" (#387, modules/comments/comment-margin-pref.ts).
    commentMargin: await userCommentMargin(user.id),
    // "Unterseiten-Liste" (#1283) and "Seitenkommentare" (#1282, modules/shared/page-layout-prefs.ts).
    ...(await userPageLayout(user.id)),
    // "Erledigte Aufgaben durchstreichen" (#458, modules/ui/done-strike-pref.ts).
    strikeDoneTasks: await userStrikeDoneTasks(user.id),
    // "Whiteboard-Fläche: folgt dem Farbschema / immer hell" (#399, modules/shared/whiteboard-canvas-pref.ts).
    whiteboardCanvas: await userWhiteboardCanvas(user.id),
    // "Seiten öffnen: ganz / in der Mitte / daneben" (#859, modules/database-model/page-open-pref.ts).
    pageOpen: await userPageOpen(user.id),
    // "Seitenleiste mit Tabs" (#1082, modules/shared/sidebar-tabs-pref.ts).
    sidebarTabs: await userSidebarTabs(user.id),
    // Which of those tabs show, in which order (#1082, modules/chat/sidebar-tabs.ts).
    sidebarTabLayout: await userSidebarTabLayout(user.id),
    // The person's sidebar: tabs, shortcuts and sections (modules/shared/sidebar-layout.ts).
    sidebarLayout: await userSidebarLayout(user.id),
    // "Seiten öffnen zum: Bearbeiten / Lesen" (#938, modules/shared/page-mode.ts).
    pageMode: await userPageMode(user.id),
    // "Ton bei neuen Benachrichtigungen" (#401, modules/shared/notification-sound.ts).
    notificationSound: await userNotificationSound(user.id),
    // "Ton beim Abhaken von Aufgaben" (#960, modules/notifications/task-done-sound.ts).
    taskDoneSound: await userTaskDoneSound(user.id),
    // "Uhrzeit": automatic, 24 or 12 hours (#986, modules/shared/clock-pref.ts).
    clock: await userClock(user.id),
    // The device clock the server knows for the person (#1276): the page
    // reports its own once per session when it differs (PUT /api/me/device-clock).
    deviceHours24: await deviceClock(user.id),
    // The due groups folded in My tasks (#961, modules/shared/my-tasks-folded.ts).
    myTasksFolded: await userFoldedGroups(user.id),
    // The postpone options of My tasks (#1031, modules/shared/postpone-options.ts).
    postponeOptions: await userPostponeOptions(user.id),
    // "Beim Öffnen auf dem Handy" (modules/shared/start-screen.ts).
    startScreen: await userStartScreen(user.id),
    // "Neuigkeiten nach Updates" (#223, modules/admin/user-update-notes.ts): the level
    // and, once after an update, the release notes to show.
    updateNotes: await userUpdateNotes(user),
    // The settings level (#294, modules/settings-kit/settings-level.ts).
    settingsLevel: await userSettingsLevel(user.id),
    // The features the person switched off (#378, modules/instance/feature-modules.ts).
    modules: await userFeatureModules(user.id, workspace.id),
    pages,
    // The records pages sit under (#231, modules/databases/record-pages.ts): the sidebar
    // shows them in their database, the breadcrumb and the record its pages.
    recordParents: await recordParents(user, pages),
    pageCounts: await pageCounts(user, workspace.id, pages),
    // The person's capture inbox with its records still to sort (#940,
    // modules/capture/inbox-sort.ts): "N ungeordnet" in the sidebar; null without one.
    captureInbox: await captureInboxBadge(user, workspace.id),
    // "Tage in der Seitenleiste" of journals that differ from the default.
    journalSidebar: await journalSidebarModes(workspace.id),
    // "Titel des Tages" of journals whose new days get another form than
    // the long one, and their custom patterns (#560, #571).
    ...(await journalDayTitleFormats(workspace.id).then(({ formats, patterns }) => ({ journalDayTitle: formats, journalDayTitleCustom: patterns }))),
    // Pages owned by me whose review date has passed (modules/documents/page-review.ts).
    reviewsDue: reviewsDue(user, pages),
    // The workspace as a library (#564, modules/workspaces/workspace-navigation.ts): every
    // space shown as one, its own choice in own_library; the sidebar's
    // places the workspace hides.
    navigation,
    // In the workspace's order (modules/workspaces/space-order.ts).
    spaces: spacesAsShown(await visibleSpaces(user, workspace.id, visibleSpaceIds), navigation),
    // Whole space rows go into the response: raw.
    trashedSpaces: await filterAsync(await all<Space>(
      `SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NOT NULL ORDER BY ${SPACE_ORDER}`,
      workspace.id,
    ), async (s) => await canManageSpace(user, s)),
    // Days pages stay in the trash (0 = until emptied; modules/documents/trash.ts).
    trashDays: await trashDays(),
    managedSpaces: await filterAsync(await all<Space>(
      `SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL ORDER BY ${SPACE_ORDER}`,
      workspace.id,
    ), async (s) => await canManageSpace(user, s)),
    // The spaces the person may write in (modules/workspaces/permissions.ts spaceRole):
    // a sub-space's menu and dragging offer only what is allowed (#909).
    writableSpaces: await writableSpaceIds(user, workspace.id, await all<Space>(
      "SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL",
      workspace.id,
    )),
    favorites: (await orm.select({ page_id: favoritesTable.page_id }).from(favoritesTable).where(eq(favoritesTable.user_id, user.id))).map((f) => f.page_id),
    // Journals with a "Heute" favourite (#537, modules/journal/today-favorites.ts).
    todayFavorites: await todayFavoriteIds(user.id, pages),
    // Own and shared collections, in the person's order (modules/search/collections.ts).
    collections: await listCollections(user, workspace.id),
    // Tags and property definitions, and the tags of the pages shown
    // (modules/documents/page-properties-server.ts).
    taxonomy: await workspaceTaxonomy(user, workspace.id, pages),
    recentVisits: await recentVisits(user, workspace.id, 8),
    // "Meine Aufgaben": due today or overdue (`dueTasks`, the number shown),
    // of them overdue (`overdueTasks`), counted on `taskDay` – the person's
    // day (#1112, modules/shared/person-day.ts) – and new (#208).
    taskDay: personDay,
    ...(await taskBadges(user, workspace.id, personDay, parseZone(zone)).then((b) => ({ dueTasks: b.due, overdueTasks: b.overdue, newTasks: b.fresh }))),
    notificationPrefs: await notificationPrefs(user),
    ...(user.isAdmin && { incidentThreshold: await incidentThreshold(user.id) }),
    weeklyDigest: await weeklyDigestPrefs(user),
    // Own keyboard shortcuts (modules/ui/keymap.ts), only those that differ.
    shortcuts: await userShortcuts(user),
    // What this person folded and unfolded in the sidebar (#97,
    // modules/app-shell/sidebar-state.ts); null: nothing yet.
    sidebar: await sidebarState(user, workspace.id),
    // The start page of this workspace (modules/home/home-layout.ts).
    home: await homeLayout(user, workspace.id),
    instance: {
      name: settings.name,
      announcement: settings.announcement,
      displayTimeZone: settings.displayTimeZone,
      // Banners to click away once (modules/admin/instance-banners.ts).
      banners: await bannersFor(user),
      allowWorkspaceCreation: settings.allowWorkspaceCreation || user.isAdmin,
      transcription: transcriptionEnabled() && !user.demo,
      // The draw.io editor (DRAWIO_URL or the shipped copy, modules/document-model/drawio.ts); null when the
      // address set is not usable, or while draw.io is switched off for the
      // instance (#386): diagrams stay as pictures, the editor does not open.
      drawio: (await moduleOffIn("drawio", workspace.id)) ? null : drawioServerConfig(),
      mail: !!mailConfig(),
      // The mail client (docs/specs/mail.md, modules/mail/mail-client-config.ts):
      // the relay's address, "KI für Mail", the public OAuth client ids and
      // the limits; left out while it is off or not for this account.
      ...(await mailClientBoot(user).then((mailClient) => (mailClient ? { mailClient } : {}))),
      // Invitation links (#320): for the configurator of a new workspace.
      inviteLinks: await inviteLinksEnabled(),
      // Google Drive and Docs as click-to-load embeds (#1095, modules/document-model/embed-providers.ts).
      googleEmbeds: (await instanceSettings()).googleEmbeds,
      // "Show on a display" (#1479): only for members, in the browser.
      ...((await presentDisplays(user, workspace.id)) && { presentDisplays: true }),
      // Settings → Offline & devices: displays of one's own (#1516).
      ...((await ownDisplays(user)) && { ownDisplays: true }),
      // The Nextcloud servers whose share links become embeds (#1274, modules/nextcloud/nextcloud.ts).
      nextcloudServers: (await instanceSettings()).nextcloudServers,
      // Which office files the instance's office server opens (#1664,
      // modules/office/office-server.ts); left out without one.
      ...(await officeOffer().then((office) => (office ? { office } : {}))),
      // Folders over WebDAV (#1663): without it its settings are not there.
      ...((await instanceSettings()).webdav && !user.demo && { webdav: true }),
      legal: legalLinks(),
      // The marketplace's origin and this version (modules/marketplace/marketplace-config.ts); null: off.
      marketplace: (await moduleOffIn("marketplace", workspace.id)) ? null : await marketplaceConfig(),
      // Settings → Über Flowplan; a newer release for administrators.
      // `diagnostics`: the backend part of "Für Bug-Report kopieren" (#630,
      // modules/admin/diagnostics.ts), with the instance details for administrators.
      about: { ...aboutInfo(), diagnostics: await backendDiagnostics(user), ...(user.isAdmin && { update: await bootstrapUpdate() }) },
      // Where the Feedback entries lead (#846, modules/admin-console/feedback-target.ts).
      feedback: await feedbackFor(user),
    },
    // What applies to me: limits with my usage, and my fixed language.
    myLimits: await myLimits(user, workspaces),
    language: await fixedLanguage(user.id),
    // Marked for deletion because the address is unconfirmed (#436): the
    // notice after signing in, with the day.
    pendingDeletion: user.demo || user.apiScope ? null : await pendingDeletionOf(user.id),
    // New accounts see the introduction once (modules/onboarding/ui/onboarding.tsx).
    onboarding: !user.demo && !(await orm.select({ onboarded_at: usersTable.onboarded_at }).from(usersTable).where(eq(usersTable.id, user.id)).limit(1))[0]?.onboarded_at,
    // The checklist "Erste Schritte" after the introduction (null: none)
    // and the person's "Beispielbereich" (modules/onboarding/getting-started.ts,
    // modules/api/sample-space.ts).
    gettingStarted: await gettingStarted(user, workspace.id),
    sampleSpace: user.demo ? null : await sampleSpaceOf(user, workspace.id),
    // p.* goes into the response: raw.
    // Favourite records of readable databases in this workspace.
    favoriteRows: (await filterAsync(await all<Page & { row_id: string; row_icon: string | null; cells: string; fields: string }>(
      `SELECT p.*,r.id row_id,r.icon row_icon,r.cells,d.fields FROM row_favorites f
       JOIN rows r ON r.id=f.row_id JOIN pages p ON p.id=f.page_id
       JOIN databases d ON d.page_id=p.id
       WHERE f.user_id=? AND p.workspace_id=? AND p.deleted_at IS NULL`,
      user.id,
      workspace.id,
    ), async (p) => await pageRole(user, p)))
      .map((p) => ({
        pageId: p.id,
        rowId: p.row_id,
        // The record's own icon (the sidebar shows the file icon without one).
        icon: p.row_icon || "",
        title: cellText(JSON.parse(p.cells)[favoriteTitleField(p.fields)]) || "Ohne Titel",
      })),
    members,
    // Behind a journal PIN not entered: only that the journal is locked.
    // The newest 100 (older ones: GET /api/notifications/inbox) and
    // how many are unread in all, for the badges.
    ...(await (async () => {
      const { notifications, more } = await inboxNotifications(user);
      return { notifications, notificationsMore: more, notificationsUnread: await unreadNotifications(user.id) };
    })()),
    // Which AI features work here, with which provider, and which pages the
    // AI may not read (modules/ai). Never keys or addresses beyond the host.
    ai: await aiStatus(user, workspace.id, pages, { workspaceId: workspace.id, pages: storedPages }),
  }, { pages: pagesTag, members: membersTag });
}
// What a page's template holds (template.save, template.content #461):
// its content, appearance, tags and property values as this person sees
// them.
async function pageTemplatePayload(user: Identity, p: Page): Promise<string> {
  // Workflows start from the gallery's templates (modules/workflows/templates.ts)
  // or an export (modules/workflows/portable.ts), not from saved page templates.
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
            const kept = { ...(!!settings?.study && { study: settings.study }), ...(!!settings?.vocabulary && { vocabulary: settings.vocabulary }) };
            return { ...rest, fields: await readablePickerFilters(user, rest.fields), ...(Object.keys(kept).length > 0 && { settings: kept }) };
          })(),
          // Only the records this person sees go into the template.
          rows: await visibleRows(user, p, await rows(p.id)),
          ...(await databaseTemplateExtras(user, p)),
          // Tags and property values (modules/documents/page-properties-server.ts).
          meta: await portableMeta(p.id),
        })
      : JSON.stringify({
          appearance: pageAppearance(p),
          html:
            (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, p.id)).limit(1))[0]?.html || "",
          // Notebooks: their sheets' paper and handwriting.
          ...(p.kind === "notebook" && { notebook: await notebookArchive(p.id) }),
          meta: await portableMeta(p.id),
        })
  );
}
// Where page.move (and page.moveCheck) puts a page.
async function moveDestination(user: Identity, p: Page, b: CommandBody) {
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
  // Whole rows go to permission checks or other modules: raw.
  const destination = await one<Space>("SELECT * FROM spaces WHERE id=?", sid);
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
  value: Parameters<typeof pageIconSchema.safeParse>[0],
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
// (but the reads), the notification settings, the own shortcuts and the own
// start page with its notes (#1651: copied on one device, pasted on another). Their
// other tabs and apps hear of it over the live channel
// (modules/workspaces/workspace-live.ts profileChanged) and load the bootstrap again.
const OWN_SETTINGS_READS = new Set(["profile.toolbarLayoutState", "profile.sidebarLayoutState"]);
const OWN_SETTINGS = new Set(["shortcuts.save", "notification.prefs", "notification.reset", "notification.email", "notification.weekly", "home.save", "home.reset", "home.note", "home.config"]);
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
  input: Parameters<typeof commandSchema.parse>[0],
  withinTransaction = false,
  // An Idempotency-Key, reserved and answered in the action's transaction
  // (modules/platform/idempotency.ts idempotencyHook).
  keyed?: TransactionHook,
  // Inside another command's transaction (withinTransaction): its work for
  // after the commit goes to the outer command's list instead of running
  // before the commit (modules/feature-modules/workspace-setup.ts).
  deferred?: CommandTask[],
): ReturnType<CommandRunner> {
  // Time per action and the CPU of live sync for the monitoring
  // (modules/platform/metrics.ts, modules/platform/server-metrics.ts): two counters, no I/O.
  const fields = commandFields(input);
  const action = isText(fields?.action) ? fields.action : "";
  const started = performance.now();
  const area = LIVE_ACTIONS.has(action) ? shiftArea("api", "live") : null;
  // The command a failing request ran, for the error details (modules/platform/request-context.ts).
  if (action) noteRequestAction(action);
  let failed = false,
    upstream = false;
  try {
    // Permission lookups are remembered until the next write (modules/platform/read-memo.ts).
    return await withReadMemo(async () => await runCommand(user, input, withinTransaction, keyed, deferred));
  } catch (error) {
    failed = !(error instanceof HttpError) || error.status >= 500;
    // A failing third-party service is not the command's error (#514).
    upstream = error instanceof HttpError && !!error.upstream;
    throw error;
  } finally {
    area?.();
    if (action) noteCommand(action, performance.now() - started, failed && !upstream);
    if (action && !failed) signalCommand(user, action, fields);
  }
}
// The runner the task actions of the database rules write through
// (modules/workflows/automation-task.ts): workflows defines the slot
// (modules/workflows/command-runner.ts), this file registers command
// when it loads – every entry that loads api.ts has it registered.
registerCommandRunner(command);
// What a command changed, for the workspace's live signal
// (modules/workspaces/workspace-live.ts): its page – tabs that have it open fetch it
// again – and, for the notification commands, the person's notifications.
// Changes of the tree and the permissions are found by their versions.
// Typing and drawing (LIVE_ACTIONS) have their own channels – but for
// a record's text. Tabs fetch a page at most every 5 s (modules/app-shell/ui/
// use-workspace-signals.ts), so typing does not refetch it per keystroke.
function signalCommand(user: Identity, action: string, input: CommandBody | undefined) {
  // A record's text shows in its database too (previews, feeds); a
  // document's own text reaches its editors live.
  if ((LIVE_ACTIONS.has(action) && action !== "row.document.sync") || action === "presence") return;
  // Text comment threads reach the open editors themselves (threadsChanged).
  if (action.startsWith("thread.")) return;
  const pageId = input?.pageId;
  if (isText(pageId)) pagesChanged([pageId]);
  if (action.startsWith("notification.")) notificationsChanged([user.id]);
}
// "Jetzt prüfen" (modules/admin/update-check.ts): administrators only; asks GitHub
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
  input: Parameters<typeof commandSchema.parse>[0],
  withinTransaction: boolean,
  keyed: TransactionHook | undefined,
  deferred?: CommandTask[],
): ReturnType<CommandRunner> {
  const base = commandSchema.parse(input);
  const action = base.action;
  const b: CommandBody = base;
  // Read tokens only read; tokens never administer the instance.
  if (user.apiScope === "read")
    throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  // Emergency access (modules/auth/emergency-access.ts), the inactivity message
  // (modules/auth/dead-man-switch.ts) and protected pages (#950) are for the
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
  // Features switched off for the instance (#386, modules/feature-modules/instance-modules.ts):
  // their commands are refused, whoever sends them. Switched off for a
  // workspace (#836, modules/feature-modules/workspace-modules.ts): nothing new of them there.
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
  const pid = () => uuid.parse(b.pageId);
  const wid = () => uuid.parse(b.workspaceId);
  const write = async () => {
    const p = await requirePage(user, pid(), true);
    await requireUnlocked(user, p);
    // Changing a protected page counts as activity: its space stays
    // unlocked for another 15 minutes (#950).
    await renewWhileEditing(user, p);
    if (
      p.locked &&
      !["page.update", "page.delete", "page.snapshot"].includes(action)
    )
      throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
    // A page whose kind is switched off for the instance (#386) is kept
    // read-only: renaming, moving, deleting and versions stay.
    if (!["page.update", "page.move", "page.delete", "page.snapshot"].includes(action)) await requireModule(pageModule(p));
    return p;
  };
  // Work that must only happen once the transaction is committed.
  const afterCommit: CommandTask[] = [];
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
          if (await queueInviteMail(mail)) startMailDispatch();
        });
      return { ...rest, mailed };
    }
    if (shared.mailed) afterCommit.push(startMailDispatch);
    return shared;
  };
  // Workflow events of a move, once the page is in its new place.
  const afterMove: CommandTask<Promise<void>>[] = [];
  const execute = async () => {
    let result: CommandResult = { ok: true };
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
        // With the configurator's settings (modules/feature-modules/workspace-setup.ts): checked
        // before anything is made, applied in this transaction – a failing
        // step takes the new workspace back with it.
        if (b.setup !== undefined && b.setup !== null) {
          const setup = workspaceSetupSchema.parse(b.setup);
          const name = str.parse(b.name);
          const made = await applyWorkspaceSetup(
            {
              create: () => createWorkspaceInner(user.id, name),
              firstSpace: async (workspaceId) => (await orm.select({ id: spacesTable.id }).from(spacesTable).where(eq(spacesTable.workspace_id, workspaceId)).limit(1))[0]!.id,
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
        const saved = await saveInstanceSettings(await feedbackSettingsInput(user, await starterSettingsInput(user, b.settings)));
        result = saved;
        await instanceSettingsChanged(user, previous, saved);
        break;
      }
      // "Später" on the update hint (modules/admin/update-check.ts): this administrator
      // puts off this version; a newer one shows again.
      // Branding (#1127, modules/publishing/branding.ts): the instance's logo, icon, app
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
      // "Jetzt prüfen" (modules/admin/update-check.ts); normally answered before the
      // transaction (above), here only within a batch.
      case "admin.updateCheck":
        result = await updateCheckNow(user);
        break;
      // AI (modules/ai): administration, own settings, what the AI may read.
      case "admin.ai":
        result = await saveInstanceAi(user, b);
        break;
      // The Pexels or Pixabay key of the image library (#831, #1128, modules/files/image-library.ts).
      case "admin.imageLibrary":
        result = await saveImageLibraryKey(user, b);
        break;
      case "admin.aiUser":
        result = await setUserAiPolicy(user, b);
        break;
      // AI quotas (#382, modules/ai/quota.ts): settings and limits.
      case "admin.aiQuotas":
        result = await saveQuotaConfig(user, b);
        break;
      // The model and the limits of one person, group or role (modules/ai/admin-rule.ts).
      case "admin.aiRule":
        result = await saveAiRule(user, b);
        break;
      case "ai.settings":
        result = await saveUserAiPrefs(user, b);
        break;
      case "ai.provider":
        result = await saveUserAiProvider(user, b);
        break;
      case "ai.rule":
        result = await setAiRule(user, b);
        break;
      case "ai.block":
        result = await setAiBlock(user, b);
        break;
      case "profile.onboarded":
        await orm.update(usersTable).set({ onboarded_at: Date.now() }).where(eq(usersTable.id, user.id));
        result = { ok: true };
        break;
      // The checklist "Erste Schritte" (modules/onboarding/getting-started.ts).
      case "gettingStarted.start":
      case "gettingStarted.mark":
      case "gettingStarted.hide":
        result = await gettingStartedCommand(user, action, b);
        break;
      // The "Beispielbereich" of the introduction (modules/api/sample-space.ts).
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
      // The weekly digest e-mail (modules/notifications/weekly-digest.ts).
      case "notification.weekly":
        result = await setWeeklyDigest(user, b);
        break;
      // Own keyboard shortcuts (modules/app-shell/user-shortcuts.ts).
      case "shortcuts.save":
        result = await saveShortcuts(user, shortcutsInput.parse(b));
        break;
      // The personal start page (modules/home/home-layout.ts).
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
      // Flowplan's own look instead of the workspaces' (#196).
      case "profile.plainLook":
        result = await setPlainLook(user, z.boolean().parse(b.plain));
        break;
      // This person's own accent and background in every workspace (#796).
      case "profile.personalLook": {
        const patch = b.patch === undefined ? undefined : personalLookPatchSchema.parse(b.patch);
        result = await setPersonalLook(user, b.look === null || (patch && b.look === undefined) ? null : personalLookSchema.parse(b.look), patch);
        break;
      }
      // The typeface this person reads Flowplan in (#512, modules/appearance/personal-font.ts).
      case "profile.font":
        result = await setUserFont(user, personalFontSchema.parse(b.font));
        break;
      // How large this person reads pages, records and comments (#857, modules/shared/text-size-pref.ts).
      case "profile.textSize":
        result = await setUserTextSize(user, textSizeSchema.parse(b.textSize));
        break;
      // The symbols hidden from the sidebar's bottom row (#589, modules/shared/sidebar-tools-pref.ts).
      case "profile.sidebarTools":
        result = await setUserHiddenSidebarTools(user, b);
        break;
      // The text menu on selecting text (#200, modules/shared/text-menu-pref.ts).
      case "profile.textMenu":
        result = await setUserTextMenu(user, textMenuPrefSchema.parse(b.textMenu));
        break;
      // Where the page icon sits in the page header (#214, modules/shared/page-icon-pref.ts).
      case "profile.pageIcon":
        result = await setUserPageIcon(user, pageIconPrefSchema.parse(b.pageIcon));
        break;
      // The arrow after links to the web (#217, modules/document-model/external-link-icon-pref.ts).
      case "profile.externalLinkIcon":
        result = await setUserExternalLinkIcon(user, b.externalLinkIcon);
        break;
      // The marks of vocabulary terms (#1799, modules/document-model/vocabulary.ts).
      case "profile.vocabularyMarks":
        result = await setUserVocabularyMarks(user, b.vocabularyMarks);
        break;
      // The panels below pages and records, null for the workspace's
      // default (#1015, modules/shared/discovery-panels.ts).
      case "profile.discoveryPanels":
        result = await setUserDiscoveryPanels(user, b.discoveryPanels);
        break;
      // "Verwandte Seiten" or "Verlinkt von" folded below every page (#1201,
      // modules/shared/discovery-folds.ts).
      case "profile.discoveryFold":
        result = await setUserDiscoveryFold(user, b);
        break;
      // What "> " typed at the start of a line creates (#230,
      // modules/shared/quote-shortcut-pref.ts).
      case "profile.quoteShortcut":
        result = await setUserQuoteShortcut(user, quoteShortcutSchema.parse(b.quoteShortcut));
        break;
      // Google embeds load without their card first (#1095, modules/shared/google-embeds-pref.ts).
      case "profile.googleEmbedsAuto":
        result = await setUserGoogleEmbedsAuto(user, b.googleEmbedsAuto);
        break;
      // Nextcloud embeds load without their card first (#1274, modules/nextcloud/nextcloud-embeds-pref.ts).
      case "profile.nextcloudEmbedsAuto":
        result = await setUserNextcloudEmbedsAuto(user, b.nextcloudEmbedsAuto);
        break;
      // The fixed formatting toolbar shown or hidden (#235, modules/shared/toolbar-pref.ts).
      case "profile.formattingToolbar":
        result = await setUserFormattingToolbar(user, formattingToolbarSchema.parse(b.formattingToolbar));
        break;
      // The toolbar's buttons chosen, ordered and grouped (#292,
      // modules/shared/toolbar-layout.ts); null resets.
      case "profile.toolbarLayout":
        result = await setUserToolbarLayout(user, toolbarLayoutSchema.parse(b.toolbarLayout), b.base === undefined ? undefined : toolbarLayoutSchema.parse(b.base));
        break;
      // The layout as it applies now (#945): a client refused with 409 (its
      // change made on an older layout) loads it to make the change again.
      case "profile.toolbarLayoutState": {
        const state = await userToolbarLayoutState(user.id);
        result = { toolbarLayout: state.layout, standard: state.standard, custom: state.custom };
        break;
      }
      // "Animationen": normal, reduced or off (#260, modules/shared/motion-pref.ts).
      case "profile.motion":
        result = await setUserMotion(user, motionPrefSchema.parse(b.motion));
        break;
      // "Ecken": sharp, medium or round (#1374, modules/shared/corners-pref.ts).
      case "profile.corners":
        result = await setUserCorners(user, cornersSchema.parse(b.corners));
        break;
      // "App installieren" closed, off for good or on again (#1374, modules/shared/install-hint.ts).
      case "profile.installHint":
        result = await setUserInstallHint(user, installHintStepSchema.parse(b.installHint));
        break;
      // Every page at full width for the caller (#257, modules/document-model/page-width-pref.ts).
      case "profile.fullWidthPages":
        result = await setUserFullWidthPages(user, fullWidthPagesSchema.parse(b.fullWidthPages));
        break;
      // Text comments in the margin or below the document (#387, modules/comments/comment-margin-pref.ts).
      case "profile.commentMargin":
        result = await setUserCommentMargin(user, commentMarginSchema.parse(b.commentMargin));
        break;
      // The automatic sub-page list: all, only the unlinked or hidden (#1283, modules/shared/page-layout-prefs.ts).
      case "profile.subpageList":
        result = await setUserSubpageList(user, subpageListSchema.parse(b.subpageList));
        break;
      // The page's comments in the panel on the right or above the text (#1282, modules/shared/page-layout-prefs.ts).
      case "profile.pageComments":
        result = await setUserPageComments(user, pageCommentsSchema.parse(b.pageComments));
        break;
      // Done tasks struck through or only ticked (#458, modules/ui/done-strike-pref.ts).
      case "profile.strikeDoneTasks":
        result = await setUserStrikeDoneTasks(user, strikeDoneTasksSchema.parse(b.strikeDoneTasks));
        break;
      // The whiteboard canvas dark in dark mode or always light (#399, modules/shared/whiteboard-canvas-pref.ts).
      case "profile.whiteboardCanvas":
        result = await setUserWhiteboardCanvas(user, b.whiteboardCanvas);
        break;
      // How clicks in overviews, database views and the search open pages (#859, modules/database-model/page-open-pref.ts).
      case "profile.pageOpen":
        result = await setUserPageOpen(user, pageOpenSchema.parse(b.pageOpen));
        break;
      // Tabs in the sidebar or one stacked list (#1082, modules/shared/sidebar-tabs-pref.ts).
      case "profile.sidebarTabs":
        result = await setUserSidebarTabs(user, b.sidebarTabs);
        break;
      // Which sidebar tabs show and their order (#1082, modules/chat/sidebar-tabs.ts).
      case "profile.sidebarTabLayout":
        result = await setUserSidebarTabLayout(user, b.sidebarTabLayout);
        break;
      // The person's sidebar (modules/shared/sidebar-layout.ts): validated
      // strictly (400), refused when `base` is not the layout in effect
      // (409); null resets.
      case "profile.sidebarLayout":
        result = await setUserSidebarLayout(user.id, sidebarLayoutInput.nullable().parse(b.sidebarLayout), sidebarLayoutInput.parse(b.base));
        break;
      // The layout in effect: a client refused with 409 loads it to make its change again.
      case "profile.sidebarLayoutState":
        result = { sidebarLayout: await userSidebarLayout(user.id) };
        break;
      // The own order of the workspaces (#991, modules/workspaces/user-workspace-order.ts).
      case "profile.workspaceOrder":
        result = await setWorkspaceOrder(user, b);
        break;
      // Whether documents and records open for editing or reading (#938, modules/shared/page-mode.ts).
      case "profile.pageMode":
        result = await setUserPageMode(user, pageModeSchema.parse(b.pageMode));
        break;
      // The sound for new notifications in the open app, or none (#401, modules/shared/notification-sound.ts).
      case "profile.notificationSound":
        result = await setUserNotificationSound(user, b.notificationSound);
        break;
      // A chime when ticking a task off in My tasks and the task widget, or none (#960, modules/notifications/task-done-sound.ts).
      // "Uhrzeit": automatic, 24 or 12 hours (#986, modules/shared/clock-pref.ts).
      case "profile.clock":
        result = await setUserClock(user, clockPrefSchema.parse(b.clock));
        break;
      // "Aufgaben verschieben": the options of "Verschieben nach …" in My tasks (#1031, modules/shared/postpone-options.ts).
      case "profile.postponeOptions":
        result = await setUserPostponeOptions(user, b.postponeOptions);
        break;
      case "profile.taskDoneSound":
        result = await setUserTaskDoneSound(user, b.taskDoneSound);
        break;
      // What a phone opens with (modules/shared/start-screen.ts).
      case "profile.startScreen":
        result = await setUserStartScreen(user, b.startScreen);
        break;
      // "Neuigkeiten nach Updates" and the dialog closed (#223,
      // modules/admin/user-update-notes.ts).
      case "profile.updateNotes":
        result = await setUserUpdateNotes(user, { level: b.level, seen: b.seen });
        break;
      // The settings level: Einsteiger, Normal or Experte (#294,
      // modules/settings-kit/settings-level.ts).
      case "profile.settingsLevel":
        result = await setUserSettingsLevel(user, b.level);
        break;
      // Features switched off for a calmer interface, null for the
      // instance's default (#378, modules/instance/feature-modules.ts).
      case "profile.modules":
        result = await setUserFeatureModules(user, b);
        break;
      // Building blocks switched off for a workspace by its owners (#836,
      // modules/feature-modules/workspace-modules.ts).
      case "workspace.modules":
        result = await setWorkspaceModules(user, b);
        // Every member's tabs take the new list with the bootstrap (#945).
        afterCommit.push(() => treeChanged(wid()));
        break;
      // The panels below pages and records for members without a choice
      // of their own (#1015, modules/document-model/discovery-panels-server.ts), owners only.
      case "workspace.discoveryPanels":
        result = await setWorkspaceDiscoveryPanels(user, wid(), b.discoveryPanels);
        // Every member's tabs take it with the bootstrap.
        afterCommit.push(() => treeChanged(wid()));
        break;
      // What exists of each block, for "Du hast 3 Stapel – trotzdem
      // ausblenden?" (#836, modules/feature-modules/feature-content.ts): own, a workspace's
      // (owners) or the instance's (administrators).
      case "features.counts":
        result = await featureContentCounts(user, b);
        break;
      // "Bei dieser Datei immer zulassen" in the HTML viewer (#425,
      // modules/viewers/html-scripts-trust.ts): a file's scripts remembered or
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
      // uploaded face), changed by its owners (modules/appearance/workspace-fonts.ts).
      case "workspace.look":
        await requireMember(user, wid());
        result = await workspaceLook(wid(), true);
        break;
      case "workspace.theme":
        result = await saveWorkspaceTheme(user, wid(), b.theme === null ? null : workspaceThemeSchema.parse(b.theme));
        break;
      // Themes (docs/specs/themes.md, modules/appearance/ui-themes-server.ts): the list,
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
      // The workspace's own logo and icon (#1127, modules/publishing/branding.ts): members
      // read them, owners remove them (uploads: POST /api/branding/upload).
      case "workspace.branding":
        result = await workspaceBrandingView(user, wid());
        break;
      case "workspace.branding.remove":
        result = await removeBrandingAsset(user, { workspaceId: wid(), slot: b.slot });
        break;
      // Automatic link rules (#202): owners replace the list.
      case "workspace.linkRules":
        result = await saveWorkspaceLinkRules(user, wid(), linkRulesInput.parse(b.rules));
        break;
      // Print presets (#215): owners replace the workspace's list; everyone
      // keeps their last choice and their own presets.
      case "workspace.printPresets":
        result = await saveWorkspacePrintPresets(user, wid(), { presets: b.presets, defaultId: b.defaultId });
        break;
      // PDF templates (#1206, modules/import-export/pdf-templates.ts): the workspace's and a
      // database's; owners and the database's editors change them.
      case "pdfTemplate.list":
        result = { templates: await listPdfTemplates(user, { workspaceId: b.workspaceId, databaseId: b.databaseId, full: b.full === true }), starter: starterSource() };
        break;
      case "pdfTemplate.get":
        // Ids as plain strings: String() of a deeply nested array overflows the stack.
        if (!isText(b.id) || (b.databaseId != null && !isText(b.databaseId))) throw new HttpError(400, "Ungültige Anfrage.");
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
        result = await renameWorkspaceFont(user, wid(), z.uuid().parse(b.fontId), fontNameSchema.parse(b.name));
        break;
      case "workspace.font.delete":
        result = await deleteWorkspaceFont(user, wid(), z.uuid().parse(b.fontId));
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
      // Two accounts of one person (#101, modules/auth/account-merge.ts): the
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
      // Directory groups by hand (#451, modules/auth/directory-groups.ts): a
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
      // Limits per group (modules/admin/user-limits.ts): one workspace or directory group.
      case "admin.groupLimits":
        requireAdmin(user);
        result = await setGroupLimits(user.id, b);
        break;
      // Export / import of the limits and AI settings as one file (modules/admin-console/limits-file.ts).
      case "admin.limitsExport":
        result = await exportLimitsFile(user);
        break;
      case "admin.limitsImport":
        result = await importLimitsFile(user, { file: b.file, dryRun: b.dryRun });
        break;
      // The instance settings file (#447, modules/admin-console/settings-file.ts): instance,
      // AI and limits in one file, without secrets.
      case "admin.settingsExport":
        result = await exportSettingsFile(user);
        break;
      case "admin.settingsImport":
        result = await importSettingsFile(user, { file: b.file, dryRun: b.dryRun });
        break;
      // "Neuigkeiten nach Updates" of a person (#223): a level or null for
      // the instance's default (modules/admin/user-update-notes.ts).
      // The settings level of a person (#294): a level or null for the
      // instance's default (modules/settings/user-settings-level.ts).
      case "admin.settingsLevel": {
        requireAdmin(user);
        const saved = await adminSetSettingsLevel(b);
        result = saved;
        securityEvent("admin.user", { actorId: user.id, detail: `settings level ${saved.level ?? "default"} ${String(b.userId)}` });
        break;
      }
      // A person back on the instance's default features, or everyone
      // (#378, modules/feature-modules/user-feature-modules.ts); both in the activity log.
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
        const { hiddenModulesOf } = await import("@/modules/instance/feature-modules");
        let changed = 0;
        for (const w of await orm.select({ id: workspacesTable.id, modules_on: workspacesTable.modules_on, modules_off: workspacesTable.modules_off }).from(workspacesTable)) {
          const on = hiddenModulesOf(w.modules_on);
          if (on.includes("chat")) continue;
          await orm
            .update(workspacesTable)
            .set({ modules_on: JSON.stringify([...on, "chat"]), modules_off: JSON.stringify(hiddenModulesOf(w.modules_off).filter((m) => m !== "chat")) })
            .where(eq(workspacesTable.id, w.id));
          changed++;
        }
        await audit(user.id, "admin.chatOnAll", "instance", String(changed));
        result = { changed };
        break;
      }
      case "admin.updateNotes": {
        requireAdmin(user);
        const saved = await adminSetUpdateNotes(b);
        result = saved;
        securityEvent("admin.user", { actorId: user.id, detail: `update notes ${saved.level ?? "default"} ${String(b.userId)}` });
        break;
      }
      case "workspace.update": {
        await requireMember(user, wid(), "owner");
        if (b.name !== undefined)
          await orm.update(workspacesTable).set({ name: str.parse(b.name) }).where(eq(workspacesTable.id, wid()));
        if (b.icon !== undefined) {
          const icon = validWorkspaceIcon(b.icon);
          if (icon === null)
            throw new HttpError(
              400,
              "Als Symbol sind ein Emoji, ein Bibliothekssymbol oder ein Bild (PNG, JPEG, WebP bis 100 KB) möglich.",
            );
          await orm.update(workspacesTable).set({ icon }).where(eq(workspacesTable.id, wid()));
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
        // Whole rows go to permission checks or other modules: raw.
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
          ? (await frontmatterMeta(front.data, wid(), await memberByName(wid()), { createDefinitions: await canManageScope(user, wid(), sid), spaceId: sid }))
          : null;
        const frontTaken =
          !!front &&
          Object.keys(front.data).length > 0 &&
          Object.keys(front.data).every((key) => frontMeta!.consumed.includes(key) || ["aliases", "alias"].includes(key.trim().toLowerCase()));
        if (b.format === "html") noteDangerousHtml(content, { actorId: user.id, detail: "page import" });
        // Converted before the page is made (a text beyond the limits of
        // modules/import-export/document-limits.ts leaves nothing behind), a long one in a
        // worker thread.
        const text = b.format === "markdown" && frontTaken ? front!.body : content;
        const converted = preImported?.text === text ? preImported.converted : importedDocument(pageImportFormat(b.format), text);
        const np = await createPage(wid(), sid, user.id, title);
        if (front && frontMeta) {
          await applyPortableMeta(user, { id: np, workspace_id: wid(), space_id: sid }, frontMeta.meta, { createDefinitions: await canManageScope(user, wid(), sid) });
          const aliases = frontmatterAliases(front.data);
          if (aliases.length) await orm.update(pagesTable).set({ aliases: storedAliases(aliases) }).where(eq(pagesTable.id, np));
        }
        await orm.update(documentsTable).set({ html: converted.html, state: converted.state }).where(eq(documentsTable.page_id, np));
        // Tasks in the imported text appear under "Meine Aufgaben".
        await indexPageTasks(np);
        result = { id: np };
        break;
      }
      case "workspace.import": {
        await requireMember(user, wid(), "editor");
        // Whole rows go to permission checks or other modules: raw.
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
            workspace: z.object({ theme: z.unknown().optional(), linkRules: linkRulesImport, printPresets: z.unknown().optional(), navigation: z.unknown().optional() }).optional(),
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
                throw new HttpError(400, "Doppelte Datensatz-ID");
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
            await orm.update(pagesTable).set({ parent_id: mapped.get(p.parent_id)! }).where(eq(pagesTable.id, np));
          }
          if (p.kind === "document") {
            const doc = z
              .object({ html: z.string().max(2_000_000) })
              .parse(p.data);
            assertDocumentFits(doc.html);
            await orm.update(documentsTable).set(storedDocument(rewriteHtml(doc.html))).where(eq(documentsTable.page_id, np));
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
            const fields = d.database.fields.map((f) =>
              copiedPickerFilter({ ...f, relationPage: f.relationPage ? mapped.get(f.relationPage) : undefined }, rowIds),
            );
            // Exports from before #868: their options get their colours.
            fillOptionColors(fields);
            await orm
              .update(databasesTable)
              .set({
                fields: JSON.stringify(fields),
                views: JSON.stringify(
                  remapViewReferences(
                    d.database.views,
                    d.database.fields,
                    rowIds,
                    d.rows.flatMap((r) => (r.id ? [{ id: r.id }] : [])),
                  ),
                ),
              })
              .where(eq(databasesTable.page_id, np));
            if (d.database.recordLayout !== undefined)
              await orm
                .update(databasesTable)
                .set({ record_layout: JSON.stringify(cleanRecordLayout(parseRecordLayout(d.database.recordLayout), fields)) })
                .where(eq(databasesTable.page_id, np));
            for (const [i, r] of d.rows.entries())
              await orm.insert(rowsTable).values({
                id: rowIds.get(r.id || `${p.id}:row:${i}`)!,
                page_id: np,
                cells: JSON.stringify(
                  Object.fromEntries(
                    Object.entries(r.cells).map(([key, value]) => [
                      key,
                      d.database.fields.find((f) => f.id === key)?.type ===
                      "relation"
                        ? (Array.isArray(value)
                            ? value
                            : isText(value)
                              ? [value]
                              : []
                          )
                            .map((v) => rowIds.get(String(v)))
                            .filter(Boolean)
                        : value,
                    ]),
                  ),
                ),
                content: rewriteHtml(r.content || ""),
                position: i,
                created_by: user.id,
                updated_by: user.id,
              });
            // Tag-backed properties use this workspace's tags (#79).
            await reconcileTagFields(user, np);
          }
        }
        // The look without uploaded faces (a JSON export has none: those
        // slots stay at the default) and the link rules, as in the ZIP
        // archive (modules/import-export/archive.ts): owners only, a look only into a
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
      // The overview page of a sub-space and moving one (#818, modules/workspaces/subspaces.ts).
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
      // The order of the spaces in the sidebar (modules/workspaces/space-order.ts).
      case "space.reorder":
        result = await reorderSpaces(user, b);
        break;
      // The order of the sub-spaces in one space (#909).
      case "space.reorderChildren":
        result = await reorderChildSpaces(user, b);
        break;
      // Git export of the space, by its owner (modules/import-export/space-git-export.ts).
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
        // UNION ALL across two tables: raw.
        if (await one("SELECT 1 FROM spaces WHERE id=? UNION ALL SELECT 1 FROM pages WHERE id=?", sid, sid))
          throw new HttpError(409, "Ungültige Eingabe.");
        // A sub-space (#818, modules/workspaces/subspaces.ts): in a space the person may
        // write in; it inherits the parent's access unless `private`.
        const parent = b.parentId ? await subspaceParent(user, wid(), b.parentId) : null;
        if (parent && b.encrypted) throw new HttpError(409, "Verschlüsselte Bereiche haben keine Unterbereiche.");
        await orm.insert(spacesTable).values({
          id: sid,
          workspace_id: wid(),
          name: str.parse(b.name),
          visibility: b.private ? "private" : "team",
          owner_id: user.id,
          icon: spaceIconSchema.parse(b.icon ?? "folder"),
          icon_color: spaceColorSchema.parse(b.iconColor ?? "none"),
          parent_id: parent?.id ?? null,
          // A sub-space opens its pages as its parent does (#938) until changed.
          page_mode: spacePageModeOf(parent?.page_mode),
        });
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
        // "Seiten in diesem Bereich öffnen zum" (#938, modules/shared/page-mode.ts): left as it is when not sent.
        const pageMode = b.pageMode === undefined ? spacePageModeOf(s.page_mode) : spacePageModeColumn(spacePageModeSchema.parse(b.pageMode));
        await orm
          .update(spacesTable)
          .set({
            name: str.parse(b.name),
            visibility: b.private ? "private" : "team",
            icon: spaceIconSchema.parse(b.icon ?? s.icon),
            icon_color: spaceColorSchema.parse(b.iconColor ?? s.icon_color ?? "none"),
            library,
            page_mode: pageMode,
            version: dsql`${spacesTable.version} + 1`,
          })
          .where(eq(spacesTable.id, sid));
        break;
      }
      case "page.create": {
        await requireMember(user, wid(), "editor");
        // Whole rows go to permission checks or other modules: raw.
        const sid = uuid.parse(b.spaceId),
          s = await one<Space>(
            "SELECT * FROM spaces WHERE id=? AND workspace_id=?",
            sid,
            wid(),
          );
        if (!s || !["editor", "owner"].includes(await spaceRole(user, s) || ""))
          throw new HttpError(403, "Kein Zugriff auf Bereich.");
        const parent = b.parentId ? uuid.parse(b.parentId) : null;
        // Below a record of the parent database (#231, modules/databases/record-pages.ts).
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
        const givenTitle = isText(b.title) && b.title.trim() ? b.title : undefined;
        const starterName =
          isText(b.starterTemplate) && Object.hasOwn(starterTemplates, b.starterTemplate)
            ? catalogFor(contentLocale())[b.starterTemplate]?.name
            : undefined;
        // Made offline (#370): the device's id, so what was made in the
        // page meanwhile refers to it; the same page sent again is created
        // once (modules/offline/client-ids.ts).
        const claimed = b.pageId !== undefined ? await claimPageId(user, wid(), sid, b.pageId) : null;
        if (claimed?.existing) {
          result = { id: claimed.id };
          break;
        }
        const exampleRows =
          b.rowIds !== undefined && isText(b.starterTemplate) && Object.hasOwn(starterTemplates, b.starterTemplate)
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
        if (firstSheet) await orm.update(notebookSheetsTable).set({ id: firstSheet }).where(eq(notebookSheetsTable.page_id, created));
        if (parentRow) await orm.update(pagesTable).set({ parent_row_id: parentRow }).where(eq(pagesTable.id, created));
        // A new workflow runs in the creator's time zone (their browser's):
        // "täglich · 23:55" and "today" mean their 23:55 and their day, not UTC's.
        if (kind === "workflow" && !savedTemplate && isText(b.timeZone) && b.timeZone.length <= 100 && validZone(b.timeZone))
          await createWorkflowRecord(created, wid(), user.id, emptyGraph(b.timeZone));
        if (savedTemplate)
          await applyPageTemplate(
            user,
            await requirePage(user, created, true),
            savedTemplate,
            false,
            // Tags and definitions of the template's space (#136).
            metaPlanInput.parse(b.meta),
          );
        // Values typed in the "New page" dialog (#653): over the template's,
        // before its placeholders are filled, checked like page.properties
        // – with the same rights on the new page. All in this command's
        // transaction: a refused value creates nothing.
        if (initialValues && Object.keys(initialValues).length) {
          const page = await requirePage(user, created, true);
          if (await isEncryptedPage(page)) throw new HttpError(409, "Seiten verschlüsselter Bereiche haben keine Tags und Eigenschaften.");
          await setPageValues(page, initialValues);
        }
        // Placeholders of a document template, filled once from the new
        // page's title and properties (#653), in the creator's time zone.
        if (savedTemplate?.kind === "document")
          await fillPagePlaceholders(user, created, isText(b.timeZone) && b.timeZone.length <= 100 ? b.timeZone : undefined);
        // A database proposed by the AI and reviewed by the person: checked
        // again here like any input (modules/ai/database-fields.ts).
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
            caption_numbers: z.boolean().optional(),
            font: z.enum(["sans", "serif", "mono"]).optional(),
            icon_size: iconSizeSchema.optional(),
          })
          .parse(b.patch);
        if (data.cover !== undefined || data.cover_position !== undefined) {
          if (p.locked && data.locked !== false)
            throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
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
          // INSERT … SELECT: Drizzle's needs every column of the table; raw.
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
        // The column is the key: raw.
        for (const [key, val] of Object.entries(data))
          await run(
            `UPDATE pages SET ${key}=?,updated_at=? WHERE id=?`,
            val === true || val === false ? Number(val) : val, nowText(),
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
                    ...(b.reviewAt !== undefined && { reviewAt: b.reviewAt }),
                    ...(b.everyDays !== undefined && { everyDays: b.everyDays }),
                  }
                : {};
          const chosen = new Set(ids);
          let count = 0,
            skipped = 0;
          for (const pageId of ids) {
            // Whole rows go to permission checks or other modules: raw.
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
        const created: string[] = [];
        let previous: string | undefined;
        const each = async () => {
          for (const p of roots) {
            if (operation === "delete")
              await command(user, { action: "page.delete", pageId: p.id }, true);
            else if (operation === "duplicate")
              created.push(createdPage.parse(await command(user, { action: "page.duplicate", pageId: p.id }, true)).id);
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
                      ...(b.meta !== undefined && { meta: b.meta }),
                    }
                  : {
                      action: "page.move",
                      pageId: p.id,
                      // Dropped before or after a page (#926): beside it.
                      ...(b.targetId && (b.placement === "before" || b.placement === "after")
                        ? { targetId: b.targetId, placement: b.placement }
                        : b.parentId
                        ? { targetId: b.parentId, placement: "inside", ...(!!b.parentRowId && { parentRowId: b.parentRowId }) }
                        : { spaceId: b.spaceId, parentId: null }),
                      ...(b.meta !== undefined && { meta: b.meta }),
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
      case "page.move": {
        const p = await write(),
          subtree = await descendants(p.id);
        afterMove.push(async () => await pageMovedEvent(p.id, user.id, p.parent_id, (await orm.select({ parent_id: pagesTable.parent_id }).from(pagesTable).where(eq(pagesTable.id, p.id)).limit(1))[0]?.parent_id ?? null));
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
        // dropped silently (#136, modules/documents/meta-scope-server.ts).
        const foreignMeta =
          sid === p.space_id ? [] : (await moveForeignMeta(subtree, { workspaceId: destination.workspace_id, spaceId: sid }));
        const metaPlan = metaPlanInput.parse(b.meta);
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
          await orm.update(pagesTable).set({ space_id: sid }).where(eq(pagesTable.id, child));
        await applyMovePlan(user, subtree, foreignMeta, metaPlan, { workspaceId: destination.workspace_id, spaceId: sid });
        await orm.update(pagesTable).set({ parent_id: parent, parent_row_id: parentRow, updated_at: nowText() }).where(eq(pagesTable.id, p.id));
        const siblingRows = await orm
          .select({ id: pagesTable.id, position: pagesTable.position })
          .from(pagesTable)
          .where(
            and(
              eq(pagesTable.space_id, sid),
              dsql`${pagesTable.parent_id} IS NOT DISTINCT FROM ${parent}`,
              dsql`${pagesTable.parent_row_id} IS NOT DISTINCT FROM ${parentRow}`,
              isNull(pagesTable.deleted_at),
              ne(pagesTable.id, p.id),
            ),
          )
          .orderBy(pagesTable.position, pagesTable.id);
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
          if (positionOf.get(sibling) !== i) await orm.update(pagesTable).set({ position: i }).where(eq(pagesTable.id, sibling));
        });
        for (const task of afterMove.splice(0)) await task();
        break;
      }
      case "task.update": {
        afterCommit.push(await changeDocTask(user, b));
        if (isText(b.pageId)) await recordPageEdit(user, b.pageId);
        break;
      }
      // "Aufgabe löschen" in My tasks and its "Rückgängig" (#882).
      case "task.delete": {
        const deleted = await deleteDocTask(user, b);
        afterCommit.push(deleted.publish);
        if (isText(b.pageId)) await recordPageEdit(user, b.pageId);
        result = { removed: deleted.removed };
        break;
      }
      case "task.restore": {
        afterCommit.push(await restoreDocTask(user, b));
        if (isText(b.pageId)) await recordPageEdit(user, b.pageId);
        break;
      }
      // "In Seite verschieben …" in My tasks (#969, modules/api/my-task-move.ts).
      case "task.move":
        result = await moveMyTask(user, b, afterCommit, command);
        break;
      case "task.move.undo":
        result = await undoMoveMyTask(user, b, afterCommit, command);
        break;
      // Several tasks at once in My tasks (#971, modules/api/my-tasks-batch.ts).
      case "tasks.batch":
        result = await runTasksBatch(user, b, command);
        break;
      case "tasks.batch.undo":
        result = await undoTasksBatch(user, b, command, afterCommit);
        break;
      // "Zuweisen …" in My tasks (#1089, modules/tasks/my-task-assign.ts): whom to offer.
      case "tasks.assignable":
        result = await assignablePeople(user, b);
        break;
      case "task.moveTargets":
        result = {
          targets: await taskMoveTargets(user, uuid.parse(b.workspaceId), isText(b.exclude) ? b.exclude : null, {
            // "Heute (Journal)" (#1037): which day is today for the person.
            today: isText(b.today) && /^\d{4}-\d{2}-\d{2}$/.test(b.today) ? b.today : undefined,
            zone: isText(b.zone) && b.zone.length <= 100 ? b.zone : undefined,
          }),
        };
        break;
      // "Aufgabe hinzufügen" in My tasks (#208, modules/tasks/personal-tasks.ts).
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
      // The due groups folded in My tasks (#961, modules/shared/my-tasks-folded.ts).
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
        await orm.update(pagesTable).set({ synced: 1 }).where(eq(pagesTable.id, sid));
        if (html) await orm.update(documentsTable).set(storedDocument(html)).where(eq(documentsTable.page_id, sid));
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
        // below the document, or for a record at the top of its space.
        const title = z.string().trim().max(200).optional().parse(b.title) || ct("Tabelle", "Table");
        const created = createdPage.parse(
          await command(
            user,
            {
              action: "page.create",
              workspaceId: host.workspace_id,
              spaceId: host.space_id,
              ...(!(rowId || host.journal_date) && { parentId: host.id }),
              title,
              kind: "database",
              databaseKind: "empty",
            },
            true,
          ),
        ).id;
        const converted = tableToDatabase(table, (n) => ct(`Spalte ${n}`, `Column ${n}`));
        const view: View = { id: id(), name: ct("Tabelle", "Table"), type: "table", filters: [], sorts: [] };
        await orm
          .update(databasesTable)
          .set({ fields: JSON.stringify(converted.fields), views: JSON.stringify([view]), version: dsql`${databasesTable.version} + 1` })
          .where(eq(databasesTable.page_id, created));
        const now = Date.now();
        await forEachAsync(converted.rows, async (cells, i) =>
          await orm.insert(rowsTable).values({ id: id(), page_id: created, cells: JSON.stringify(cells), position: now + i, created_by: user.id, updated_by: user.id }),
        );
        result = { id: created, view, fields: converted.fields.length, rows: converted.rows.length };
        break;
      }
      // "Aufgaben in Datenbank verschieben" (#420, modules/tasks/tasks-to-database.ts):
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
        result = await saveSidebarState(user, sidebarStateInput.parse(b));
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
        if (isText(b.template)) await setJournalTemplate(journal, b.template);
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
          isText(b.current) ? b.current : undefined,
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
      // Protected pages (#950, modules/page-locks/protected-pages.ts): the space's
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
        result = await setPageProtected(user, page, z.boolean().parse(b.protected), revokePublicAccess);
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
        // A normal sub page with the month's review (modules/journal/journal-summary.ts).
        result = await createMonthSummary(user, await write(), b);
        break;
      }
      case "journal.aiSummary": {
        // The review's AI summary, saved on request (#170, modules/journal/journal-summary.ts).
        result = await saveAiSummary(user, await write(), b);
        break;
      }
      case "journal.roll": {
        // The client sends its own date: a new day starts at local midnight.
        const date = journalDate.parse(b.date);
        // The person's time zone: which day "An diesem Tag erledigt" covers
        // when the day before is judged empty (modules/journal/journal.ts).
        const zone = isText(b.zone) && b.zone.length <= 100 && validZone(b.zone) ? b.zone : undefined;
        let rolled: Awaited<ReturnType<typeof rollJournal>> | undefined;
        if (b.pageId && b.day !== undefined) {
          // A day chosen in the day picker (#288): opened, or created
          // without carried tasks; never after today.
          rolled = await openJournalDay(user, await write(), journalDate.parse(b.day), date, undefined, zone);
          result = rolled;
        } else if (b.pageId) {
          const journal = await write();
          // `write`: the first keystroke, task, tracker value or file in a
          // draft day creates it (journals set to "beim ersten Schreiben").
          rolled = await rollJournal(user, journal, date, undefined, b.recreate === true, { write: b.write === true, zone });
          result = rolled;
        } else {
          await requireMember(user, wid());
          result = { changed: await rollJournals(user, wid(), date, zone) };
        }
        // Text written in the entry without a connection (#333,
        // modules/journal/journal-offline.ts): appended to the day, sent like an edit.
        const append = b.pageId ? z.string().max(OFFLINE_JOURNAL_MAX).optional().parse(b.append) : undefined;
        if (append && offlineEntryHasText(append) && rolled?.dayId && !rolled.trashed && !rolled.draft) {
          const { appendHtml } = await import("@/modules/ai/actions");
          await appendHtml(user, rolled.dayId, append);
          rolled.changed = true;
        }
        break;
      }
      // "@heute", "@gestern", "@2026-10-27": the journal day to link to.
      // Block links (#88): ids for the blocks of an older document, for an
      // editor who reads the page or links to it through "@" (an editable
      // editor gives a block its id itself). Readers and guests get the ids
      // a block has, never new ones (modules/documents/block-links.ts).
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
        // "Datenbank" on an empty page (#14): only while it is still empty –
        // checked here, in the transaction that trashes it. The page's row
        // is locked so no sub-page joins it meanwhile.
        if (b.onlyIfEmpty === true) {
          const current = await one<Page>(`SELECT * FROM pages WHERE id=?${sql.forUpdate()}`, p.id);
          const meta = await pageMeta(p.id);
          const doc = await one<{ html: string }>(`SELECT html FROM documents WHERE page_id=?${sql.forUpdate()}`, p.id);
          const child = await one("SELECT id FROM pages WHERE parent_id=? AND deleted_at IS NULL LIMIT 1", p.id);
          // An encrypted page's text is not readable here: it never counts as empty.
          if (!current || current.kind !== "document" || current.protected_at || meta.tags.length || Object.keys(meta.values).length ||
              (await isEncryptedPage(current)) || !emptyDocumentHtml(doc?.html ?? "") || child) throw new HttpError(412, "Die Seite hat inzwischen Inhalt und bleibt, wie sie ist.");
        }
        await trashPageTree(user, p.id);
        break;
      }
      case "page.restore":
        await restoreTrashedPage(user, b);
        break;
      // Archive (#806, modules/document-model/page-archive.ts): rights as for moving or
      // deleting the page, a locked page too.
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
      // Files in the trash (#164, modules/files/file-trash.ts): from the media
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
      // A new stored name, the extension kept (#1138, modules/databases/file-rename-server.ts).
      case "file.rename":
        result = await renameFile(user, b, afterCommit);
        break;
      // Files of folders (#1658, modules/folders/folders.ts): into another folder, what
      // that would change, and copies into a folder.
      case "file.move":
        result = await moveFiles(user, b, afterCommit);
        break;
      case "file.moveCheck":
        result = await moveCheck(user, b);
        break;
      // Names a folder already has, before an upload into it (#1659).
      case "folder.sameNames":
        result = await (await import("@/modules/folders/folder-same-names")).sameNames(user, b);
        break;
      // A folder with its subfolders on its way in (#1660, modules/folders/folder-tree.ts):
      // what is there already, and the folders themselves, in one step.
      case "folder.checkTree":
        result = await (await import("@/modules/folders/folder-tree")).checkTree(user, b);
        break;
      case "folder.createTree":
        result = await (await import("@/modules/folders/folder-tree")).createTree(user, b, afterCommit);
        break;
      case "file.copy":
        result = await copyFiles(user, b, afterCommit);
        break;
      // Files of the media library used elsewhere, duplicates merged (#947,
      // modules/files/file-links.ts, modules/databases/media-reuse.ts, modules/whiteboards/file-duplicates.ts).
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
        result = await duplicatePageTree(user, source);
        break;
      }
      case "favorite":
        await requirePage(user, pid());
        if (b.value)
          await orm.insert(favoritesTable).values({ user_id: user.id, page_id: pid() }).onConflictDoNothing();
        else
          await orm.delete(favoritesTable).where(and(eq(favoritesTable.user_id, user.id), eq(favoritesTable.page_id, pid())));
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
        // The whole row goes to documentRevision(): raw.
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
        // Writes without an editor (MCP update_page): based on the revision
        // they read, checked under the lock – a change saved since (also
        // from a collaborator's editor) refuses them (modules/document-model/document-revision.ts).
        if (isText(b.revision) && b.revision !== documentRevision({ ...existing!, title: p.title, icon: p.icon }))
          throw new HttpError(409, "Die Seite wurde inzwischen geändert. Bitte neu lesen und erneut versuchen.");
        // Replacing text keeps the state before it as a version, however
        // recent the last one is (`keepVersion`); otherwise one per 5 minutes.
        if (
          (existing?.state || (b.keepVersion === true && existing?.html)) &&
          (b.keepVersion === true ||
            !(await orm.select({ id: snapshotsTable.id }).from(snapshotsTable).where(and(eq(snapshotsTable.page_id, p.id), gt(snapshotsTable.created_at, nowText(Date.now() - 300_000)))).limit(1)).length)
        ) {
          await orm.insert(snapshotsTable).values({
            id: id(),
            page_id: p.id,
            state: existing.state || htmlState(existing.html),
            html: existing.html,
            title: p.title,
            created_by: user.id,
          });
        }
        try {
          if (existing?.state) Y.applyUpdate(d, existing.state);
          const before = Y.encodeStateVector(d);
          const written = applyDocumentUpdate(d, Buffer.from(update, "base64"));
          // Who wrote what: the editor sessions in this update are this person's.
          await recordDocumentAuthors(p.id, null, existing!.generation, user.id, before, written);
          const merged = Y.encodeStateAsUpdate(d);
          // Refused above the size cap (modules/document-model/document-size.ts) – before the
          // document is rendered or anything is written.
          requireDocumentSize(merged, existing?.state?.byteLength || 0);
          const canonical = stateHtml(d);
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
              // NOTIFICATION_FIELDS: raw.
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
          await orm.update(documentsTable).set({ state: merged, html: canonical, updated_at: nowText() }).where(eq(documentsTable.page_id, p.id));
          edited = canonical !== existing?.html;
          if (edited) await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, p.id));
          result = { state: liveState(d, merged, b.vector) };
          const key = documentKey(p.id, null, existing!.generation);
          afterCommit.push(() => publishDocumentUpdate(key, update, liveClient(b.client)));
        } finally {
          d.destroy();
        }
        break;
      }
      // Changes a device kept under an older generation of the document
      // (#943, modules/documents/document-rescue.ts): merged, or kept as a version.
      case "document.rescue": {
        const { update, ...rescued } = await rescuePageDocument(user, await write(), b);
        if (update) {
          const key = documentKey(pid(), null, rescued.generation);
          afterCommit.push(() => publishDocumentUpdate(key, update));
        }
        result = rescued;
        break;
      }
      // Source view (modules/documents/ui/markdown-source.tsx): the page as Markdown,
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
          const [current] = await orm.select({ state: documentsTable.state, html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, p.id)).limit(1);
          if (current)
            await orm.insert(snapshotsTable).values({
              id: id(),
              page_id: p.id,
              state: current.state || htmlState(current.html ?? ""),
              html: current.html,
              title: p.title,
              created_by: user.id,
            });
        }
        result = { html, missing: blocks.map((_, index) => index).filter((index) => !used.has(index)) };
        break;
      }
      case "page.snapshot": {
        const p = await write(),
          [d] = await orm.select({ state: documentsTable.state, html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, p.id)).limit(1);
        if (p.kind === "database") {
          const sid = await databaseSnapshot(user, p);
          await orm.update(snapshotsTable).set({ kind: "manual" }).where(eq(snapshotsTable.id, sid));
          result = { id: sid };
          break;
        }
        const sid = id();
        // Workflow pages: the draft's Yjs state (modules/workflows/store.ts).
        const draft = p.kind === "workflow" ? (await orm.select({ state: workflowDraftsTable.state }).from(workflowDraftsTable).where(eq(workflowDraftsTable.page_id, p.id)).limit(1))[0] : undefined;
        await orm.insert(snapshotsTable).values({
          id: sid,
          page_id: p.id,
          state: draft?.state || d?.state || null,
          html: d?.html || "",
          title: p.title,
          created_by: user.id,
          kind: "manual",
        });
        result = { id: sid };
        break;
      }
      case "snapshot.restoreBlock":
        // One paragraph from an older version back into the document.
        afterCommit.push(await restoreBlock(user, restoreBlockInput.parse(b)));
        break;
      case "snapshot.restore": {
        // The whole version row goes to versionHtml(): raw.
        const p = await write(),
          s = await one<{
            state: Uint8Array | null;
            html: string;
            html_gzip: Uint8Array | null;
            title: string;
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
          await restoreWhiteboardSnapshot(p, s.state);
        } else if (p.kind === "dashboard" || p.kind === "notebook" || p.kind === "folder") {
          // Versions of a dashboard, notebook or folder only hold its
          // appearance (restored above); notebook sheets keep their own ink
          // versions, a folder's files are never brought back or removed.
        } else if (p.kind === "document") {
          // The current state is kept as a version first (#943), as record
          // documents do – unless the latest version holds it already.
          const [current] = await orm.select({ state: documentsTable.state, html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, p.id)).limit(1).for("update");
          const [latest] = await orm
            .select({ html: snapshotsTable.html })
            .from(snapshotsTable)
            .where(eq(snapshotsTable.page_id, p.id))
            .orderBy(desc(snapshotsTable.created_at), desc(snapshotsTable.seq))
            .limit(1);
          if (current && (current.state || current.html) && latest?.html !== current.html)
            await orm.insert(snapshotsTable).values({
              id: id(),
              page_id: p.id,
              state: current.state || htmlState(current.html ?? ""),
              html: current.html,
              title: p.title,
              created_by: user.id,
            });
          // A new generation that keeps the document's lineage: what another
          // device has not sent yet still merges (modules/document-model/document-lineage.ts).
          const restored = replacedState(current?.state, s.html);
          await orm.update(documentsTable).set({ state: restored.state, html: restored.html, generation: id() }).where(eq(documentsTable.page_id, p.id));
          documentChanged(p.id);
        } else {
          // Compressed or not (schema 195, modules/document-model/version-payload.ts).
          const data = JSON.parse(versionHtml(s));
          // Versions with restricted records are restored by owners only.
          if (
            (await pageRole(user, p)) !== "owner" &&
            ((await orm.select({ id: rowsTable.id }).from(rowsTable).where(and(eq(rowsTable.page_id, p.id), restrictedRows())).limit(1)).length > 0 ||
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
          await orm
            .update(databasesTable)
            .set({
              // A version from before #868: its options get their colours.
              fields: JSON.stringify(withOptionColors(data.database.fields)),
              views: JSON.stringify(data.database.views),
              version: dsql`${databasesTable.version} + 1`,
            })
            .where(eq(databasesTable.page_id, p.id));
          if (data.database.recordLayout)
            await orm.update(databasesTable).set({ record_layout: JSON.stringify(parseRecordLayout(data.database.recordLayout)) }).where(eq(databasesTable.page_id, p.id));
          if (Array.isArray(data.comments))
            await orm.delete(commentsTable).where(eq(commentsTable.page_id, p.id));
          await orm.delete(rowsTable).where(eq(rowsTable.page_id, p.id));
          // The records keep the ticket numbers of the version (#1087): a
          // version from before numbers were taken over brings the old ones
          // back. New records continue after the highest.
          const restoredNumbers = new Map<string, number>(),
            restoredUsed = new Set<number>();
          let restoredHighest = 0;
          const ticketRows: Pick<Row, "id" | "number">[] = data.rows;
          for (const r of ticketRows)
            if (
              r.number != null && Number.isInteger(r.number) && r.number >= 1 && r.number <= TICKET_MAX &&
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
            // `?? null`: a value the version lacks is NULL, as with the raw
            // statement (Drizzle would write the column's DEFAULT).
            await withRowActivity({ k: "version" }, async () => await orm.insert(rowsTable).values({
              id: r.id ?? null,
              page_id: p.id,
              cells: JSON.stringify(r.cells),
              position: r.position ?? null,
              created_by: dsql`COALESCE((SELECT ${usersTable.id} FROM ${usersTable} WHERE ${usersTable.id}=${isText(r.created_by) ? r.created_by : ""}),${user.id})`,
              updated_by: user.id,
              content: r.content || "",
              icon: await restorableImage(p.id, r.icon, validateIcon),
              cover: await restorableImage(p.id, r.cover, validateCover),
              recurrence: isText(r.recurrence) ? r.recurrence : "",
              access: ["readonly", "private"].includes(r.access) ? r.access : "inherit",
              number: restoredNumbers.get(r.id) ?? null,
              repeat: isText(r.repeat) && parseRepeat(r.repeat) ? r.repeat : "",
            }), user.id);
          // INSERT … SELECT … WHERE: raw.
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
            await orm.delete(rowTemplatesTable).where(eq(rowTemplatesTable.page_id, p.id));
            for (const t of data.rowTemplates)
              await orm.insert(rowTemplatesTable).values({
                id: id(),
                page_id: p.id,
                name: t.name ?? null,
                cells: JSON.stringify(t.cells) ?? null,
                html: t.html ?? null,
                is_default: t.is_default ?? null,
                created_by: user.id,
              });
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
                  "Ungültiger Datensatzkommentar in der Version.",
                );
              await ensureRowDocument((await requireRow(user, p.id, t.row_id)).row);
            }
            await importInlineComments(p.id, restoredThreads, restoredRows, user.id);
          }
          if (data.formConfig)
            await orm.update(formsTable).set({ config: JSON.stringify(cleanFormConfigTexts(formConfigSchema.parse(data.formConfig))) }).where(eq(formsTable.page_id, p.id));
          // Done rule, workflow, automations and the issue sync's status
          // mapping as they were with these options (#173).
          await restoreVersionSettings(user, p.id, data);
          if (Array.isArray(data.comments))
            for (const c of data.comments)
              await orm.insert(commentsTable).values({
                id: c.id ?? null,
                page_id: p.id,
                row_id: c.row_id ?? null,
                author_id: c.author_id ?? null,
                body: c.body ?? null,
                resolved: c.resolved ?? null,
                created_at: c.created_at ?? null,
                // Formatted comments (#450); versions before schema 125 have none.
                rich_body: isText(c.rich_body) ? c.rich_body : null,
                // Edits (#450); versions before schema 126 have none.
                version: Number(c.version) > 0 ? Number(c.version) : 1,
                edited_at: isText(c.edited_at) ? c.edited_at : null,
                // Imported comments (#1263); versions before schema 208 have none.
                import_author: isText(c.import_author) ? c.import_author : null,
                // Notes of a ticket import (#1285); versions before schema 212 have none.
                import_ref: isText(c.import_ref) ? c.import_ref : null,
                internal: Number(c.internal) === 1 ? 1 : null,
                system: Number(c.system) === 1 ? 1 : null,
              });
          await restoreRelationPairs(user, p.id, data.relationPairs);
          // Tag-backed properties: values become tags again where allowed (#79).
          await reconcileTagFields(user, p.id);
        }
        await orm.update(pagesTable).set({ title: s.title ?? null, updated_at: nowText() }).where(eq(pagesTable.id, p.id));
        break;
      }
      case "database.update": {
        const versionKept = await autoDatabaseSnapshot(user, await write());
        const d = await database(pid());
        if (b.version !== d.version)
          throw new HttpError(
            409,
            "Die Datenbank wurde zwischenzeitlich geändert. Bitte neu laden.",
          );
        // Properties hidden from this person stay as they are; only owners
        // change who reads and writes a property (modules/record-access/field-access.ts).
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
        // A new option written like another one of its property (case and
        // accents aside) would be a second "Erledigt" (#423).
        const twin = duplicateNewOptions(fields, d.fields);
        if (twin)
          throw new HttpError(
            400,
            `Die Option „${twin.option}“ gibt es in „${fields.find((f) => f.id === twin.field)?.name ?? ""}“ schon.`,
          );
        // "Mit Uhrzeit" off is stored as `noTime: true` on date properties only (#327).
        cleanNoTime(fields);
        // "Mehrere Personen" (#535) only on person properties.
        cleanMultiPerson(fields);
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
              next.formula = field.pick({ formula: true }).parse({
                formula: rewriteFormulaReferences(
                  next.formula,
                  d.fields,
                  "store",
                ),
              }).formula;
          }
        }
        const currentFields = new Set(fields.map((f) => f.id)),
          deletedFields = new Set(
            d.fields.filter((f) => !currentFields.has(f.id)).map((f) => f.id),
          );
        // A removed property's values leave the records with it (its read
        // rule goes too, modules/databases/removed-field-values.ts): the database as it
        // was stays a version first.
        if (!versionKept && (await holdsValues(pid(), [...deletedFields])))
          await databaseSnapshot(user, await write());
        // Conditions on properties hidden from this person: the ones a view
        // already had stay (they are its owner's), new ones are left out –
        // the person cannot see what they would select, and every read
        // treats those properties as empty for them (modules/record-access/field-access.ts).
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
            ...(!!v.groupLevels &&
                {
                  groupLevels: v.groupLevels.filter(
                    (fid) => !deletedFields.has(fid),
                  ),
                }),
            ...(!!v.filterGroup &&
                {
                  filterGroup: transformFilterGroup(v.filterGroup, cleanFilter(v.id)),
                }),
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
        // INSERT … SELECT: raw (here and below).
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
        cleanRequired(fields);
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
            if (!(error instanceof Error)) throw error;
            throw new HttpError(400, error.message);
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
          // INSERT … SELECT: raw.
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
        await convertTypes(user.id, pid(), d.fields, fields, async () => versionKept || databaseSnapshot(user, await write()));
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
          await assertFieldsWritable(user, await write(), d.fields, [before.id]);
          let copy: Field | undefined;
          if (takeover.copyName) {
            if (fields.length >= 80) throw new HttpError(400, "Zu viele Eigenschaften.");
            const taken = new Set(fields.map((f) => f.name.trim().toLocaleLowerCase()));
            let name = takeover.copyName.replace(/\s+/g, " ");
            for (let n = 2; taken.has(name.toLocaleLowerCase()); n++) name = `${takeover.copyName.slice(0, 190)} ${n}`;
            // The old values keep the source property's visibility and write rules.
            copy = { id: crypto.randomUUID(), name, type: "text", ...(!!before.access && { access: before.access }) };
            fields.splice(fields.indexOf(after) + 1, 0, copy);
          }
          await databaseSnapshot(user, await write());
          // One entry per record in its activity, not one per value (#1091).
          const numbers = await withRowActivity({ k: "tickets" }, () => takeOverTicketNumbers(pid(), before, d.fields, copy), user.id);
          result = { ticketNumbers: numbers, ...(!!copy && { copyField: copy.id }) };
        }
        await orm
          .update(databasesTable)
          .set({ fields: JSON.stringify(fields), views: JSON.stringify(views), version: dsql`${databasesTable.version} + 1` })
          .where(eq(databasesTable.page_id, pid()));
        await dropCells(pid(), (key) => deletedFields.has(key), [...deletedFields]);
        // "Rückgängig" of a removal (modules/app-shell/undo.ts): the values come back
        // from the version kept above.
        if (b.restoreValues === true) await restoreRemovedValues(pid(), d.fields, fields);
        await forgetAiFields(pid(), aiChanges.removed);
        await configureRelation(user, pid(), d.version, b.relation);
        // A new "Letzter Kontakt" / "Nächster Schritt" (#1440): filled at once.
        if (fields.some((f) => (f.type === "last_contact" || f.type === "next_step") && !d.fields.some((o) => o.id === f.id && o.type === f.type)))
          await (await import("@/modules/databases/record-contact-server")).refreshRecordContacts(pid());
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
        const selectedTemplate = await selectedRowTemplate(pid(), b.templateId);
        // A template opened for editing keeps its placeholders, with the
        // properties' current names (modules/databases/record-template-apply.ts).
        const template =
          selectedTemplate && b.rawTemplate === true
            ? { ...selectedTemplate, ...rawTemplate(selectedTemplate, (await database(pid())).fields) }
            : selectedTemplate;
        let given = z.record(z.string(), z.unknown()).parse(b.cells || {});
        // An API token's values are checked like every edit (#1563); not for
        // the repeat of a call that already made the record.
        if (user.apiScope && !withinTransaction && !(b.rowId && (await orm.select({ id: rowsTable.id }).from(rowsTable).where(and(eq(rowsTable.id, uuid.parse(b.rowId)), eq(rowsTable.page_id, pid()))).limit(1)).length))
          given = await checkedNewCells(user, await write(), (await database(pid())).fields, given);
        await assertFieldsWritable(user, await write(), (await database(pid())).fields, Object.keys(given));
        // A date property without time takes no time (#327).
        assertNoNewTimes((await database(pid())).fields, given);
        // Anything else that is no date is refused as in row.update – not in
        // a record made offline (its `createdAt` is a number), which would
        // hold up the device's queue, and not from the server's own steps.
        if (!withinTransaction && !z.number().safeParse(b.createdAt).success) assertDates((await database(pid())).fields, given);
        // Tag-backed properties: tag names, new ones only where allowed (#79).
        Object.assign(given, await tagCells(user, await write(), (await database(pid())).fields, given, true));
        // The record's notes (#1285, modules/databases/record-import.ts): its comment
        // history, added as imported comments once the record is there.
        const notes = b.notes === undefined || b.notes === null ? null : parseNotes(user, b.notes);
        const withNotes = async (rowId: string) => (notes ? { notes: await importNotes(user, pid(), rowId, notes) } : {});
        // Importing tickets through the API (#1263, modules/databases/record-import.ts):
        // `match` updates the one record whose key property has the key of
        // `cells` instead of adding a second one (as rows.import `match`,
        // modules/databases/import-update.ts); several such records change nothing (409).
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
            validateImportedCells(fieldsNow, given, isText(b.timeZone) ? b.timeZone : undefined);
            const changed = await applyImportUpdates(user, await write(), fieldsNow, match.fieldId, [{ id: step.id, cells: given }]);
            result = { id: step.id, status: changed.changed.has(step.id) ? "updated" : "unchanged", ...(await withNotes(step.id)) };
            break;
          }
        }
        // The original creation time (#1263): an ISO text from an API token
        // with write access. A number is the time a record was made offline
        // (only for its defaults, creationTime).
        const historical = isText(b.createdAt) ? (requireImportToken(user), importedTime(b.createdAt)) : null;
        // Contacts: the display name from the names (modules/contacts/contacts.ts).
        // A template fills only properties this person may change, like
        // row.template.apply (modules/record-access/field-access.ts).
        // A template's date with a time keeps only its day for a property
        // without time (#327).
        const fromTemplate = template
          ? withoutNewTimes(
              (await database(pid())).fields,
              stripCells(JSON.parse(template.cells), await unwritableFieldIds(user, await write(), (await database(pid())).fields)),
              isText(b.timeZone) ? b.timeZone : undefined,
            )
          : {};
        // Properties still without a value get their default (#411); a
        // record made offline counts "Heute"/"Jetzt" from when it was made.
        // "+ Neu" in a filtered view (#828): the values its filters ask for
        // (modules/database-model/filter-cells.ts, worked out by the app), each checked with
        // this person's rights; one that does not pass is left out. Over the
        // template's, under the ones given.
        const fromFilters =
          z.util.isObject(b.filterCells)
            ? await validFilterCells(
                user,
                await write(),
                (await database(pid())).fields,
                Object.fromEntries(Object.entries(b.filterCells).filter(([key]) => !(key in given))),
              )
            : {};
        const withDefault = withDefaults((await database(pid())).fields, { ...fromTemplate, ...fromFilters, ...given }, {
          creator: user.id,
          timeZone: isText(b.timeZone) ? b.timeZone : undefined,
          now: historical ?? creationTime(b.createdAt),
        });
        const cells = await contactCellsFor(pid(), (await database(pid())).fields, {}, withDefault, Object.keys(given));
        // People in their property's shape (#535): a list with "Mehrere
        // Personen", else one id – whatever the template or caller gave.
        for (const f of (await database(pid())).fields)
          if (f.type === "person" && cells[f.id] !== undefined && cells[f.id] !== null) cells[f.id] = personCell(f, personIds(cells[f.id]));
        // Aliases follow their limits (modules/shared/aliases.ts).
        const aliasProperty = aliasField((await database(pid())).fields);
        if (aliasProperty && cells[aliasProperty.id] !== undefined)
          cells[aliasProperty.id] = parseAliases(Array.isArray(cells[aliasProperty.id]) ? cells[aliasProperty.id] : aliasList(cells[aliasProperty.id]));
        if (JSON.stringify(cells).length > 200000)
          throw new HttpError(413, "Datensatz zu groß.");
        // Records created offline bring their own id; a repeat is a no-op.
        const rid = b.rowId ? uuid.parse(b.rowId) : id();
        if (b.rowId) {
          const [existing] = await orm.select({ page_id: rowsTable.page_id }).from(rowsTable).where(eq(rowsTable.id, rid)).limit(1);
          if (existing?.page_id === pid()) {
            result = { id: rid, ...(await withNotes(rid)) };
            break;
          }
          if (
            existing ||
            (await orm.select({ id: rowTrashTable.id }).from(rowTrashTable).where(eq(rowTrashTable.id, rid)).limit(1)).length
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
        await orm.insert(rowsTable).values({
          id: rid,
          page_id: pid(),
          cells: JSON.stringify(cells),
          position: Date.now(),
          created_by: user.id,
          updated_by: user.id,
          number,
          ...(historical !== null && { created_at: nowText(historical) }),
        });
        if (historical !== null) await audit(user.id, "row.import.createdAt", pid(), `row=${rid} createdAt=${new Date(historical).toISOString()}`);
        if (template)
          await replaceRowDocument(
            rid,
            b.rawTemplate === true
              ? template.html
              : (await fillNewRecord({ page: await write(), rowId: rid, template, actor: user, zone: isText(b.timeZone) ? b.timeZone : undefined })),
            user.id,
          );
        // A record made offline (#370): its document starts blank with the
        // generation the device chose, so what was written in it offline
        // (row.document.sync right after) and an editor still open there
        // go on with the same document.
        else if (b.rowId && b.documentGeneration !== undefined)
          await orm
            .insert(rowDocumentsTable)
            .values({ row_id: rid, state: htmlState(""), html: "<p></p>", generation: uuid.parse(b.documentGeneration) })
            .onConflictDoNothing();
        await afterContactWrite(pid(), rid);
        await rowCreated(user, await requirePage(user, pid()), rid);
        const created: CreatedRow = { id: rid };
        if (b.match !== undefined && b.match !== null) created.status = "created";
        if (number !== null) created.number = number;
        result = { ...created, ...(await withNotes(rid)) };
        break;
      }
      case "row.document.sync": {
        const { changed, ...synced } = await syncRowDocument(
          user,
          pid(),
          uuid.parse(b.rowId),
          b.generation,
          b.update,
          b.revision,
        );
        edited = changed;
        {
          const [stored] = await orm.select({ state: rowDocumentsTable.state }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, uuid.parse(b.rowId))).limit(1);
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
        afterCommit.push(() => publishDocumentUpdate(key, update, liveClient(b.client)));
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
          await orm
            .update(rowsTable)
            .set({ cells: JSON.stringify(cells), updated_at: nowText(), updated_by: user.id, version: dsql`${rowsTable.version} + 1` })
            .where(eq(rowsTable.id, row.id));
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
        // several calls (modules/databases/import-batches.ts).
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
        // modules/databases/import-mapping.ts) – with the right database.update needs to
        // add one: writing the database page (above); an embedding never
        // changes its source's properties (modules/databases/linked-databases.ts).
        const newFields = importNewFields((await database(pid())).fields, b.newFields);
        if (newFields.length) {
          await autoDatabaseSnapshot(user, await write());
          const fields = [...(await database(pid())).fields, ...newFields];
          // Validate before storing the prefix. A stored prefix counts as unchanged.
          if (newFields.some((f) => f.type === "id")) await validateTicketPrefix(await write(), fields);
          await orm
            .update(databasesTable)
            .set({ fields: JSON.stringify(fields), version: dsql`${databasesTable.version} + 1` })
            .where(eq(databasesTable.page_id, pid()));
        }
        const targetFields = (await database(pid())).fields;
        const ticketField = targetFields.find((f) => f.type === "id");
        const touched = new Set(imported.flatMap((cells) => Object.keys(cells)));
        // Even a batch without numbers can raise the counter.
        if (ticketField && b.ticketFloor != null) touched.add(ticketField.id);
        await assertFieldsWritable(user, await write(), targetFields, touched);
        // Ticket numbers from the file (#1087): the cells of the ticket
        // number property hold them; with `ticketFloor` (the file's highest
        // number) they become the records' numbers, else they are dropped.
        // Update by a key column (#1175, modules/databases/import-update.ts): no ticket
        // numbers from the file then (their records keep theirs).
        const match = b.match === undefined || b.match === null ? null : importMatchInput.parse(b.match);
        if (match && b.ticketFloor !== undefined && b.ticketFloor !== null)
          throw new HttpError(400, "Ticketnummern übernimmt nur ein Import, der neue Einträge hinzufügt.");
        const ticketValues = ticketField ? imported.map((cells) => cells[ticketField.id]) : [];
        if (ticketField) for (const cells of imported) delete cells[ticketField.id];
        // Importing tickets through the API (#1263, modules/databases/record-import.ts):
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
        // modules/databases/import-relations.ts): those cells hold values of that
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
        const options = addImportedOptions(targetFields, imported);
        const importFields = options.fields;
        for (const cells of imported) validateImportedCells(importFields, cells, isText(b.timeZone) ? b.timeZone : undefined);
        if (options.added.length) {
          await autoDatabaseSnapshot(user, await write());
          await orm
            .update(databasesTable)
            .set({ fields: JSON.stringify(importFields), version: dsql`${databasesTable.version} + 1` })
            .where(eq(databasesTable.page_id, pid()));
        }
        // Optional: each record's document (HTML, sanitized), by the
        // index of its record – the AI flashcards of a deck that reads a
        // side from the documents (modules/ai/flashcards.ts, #342).
        const documents = z
          .array(z.string().max(200000).nullable())
          .max(imported.length)
          .optional()
          .parse(b.documents);
        // Optional: each record's content as text from a column of the
        // file (#1096, modules/document-model/import-content.ts) – Markdown converted, else a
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
        const updates = plan ? plan.flatMap((p, i) => (p.kind === "update" ? [{ id: p.id, cells: imported[i] }] : [])) : [];
        const toAdd = plan ? plan.flatMap((p, i) => (p.kind === "add" ? [i] : [])) : imported.map((_, i) => i);
        // Kept ticket numbers: a record whose number is taken or unreadable
        // is not added (an error of that record).
        const kept = keepTickets ? await keepTicketNumbers(pid(), ticketValues, toAdd) : null;
        const adding = kept ? toAdd.filter((i) => !kept.errors.has(i)) : toAdd;
        const changed = match && updates.length ? await applyImportUpdates(user, await write(), importFields, match.fieldId, updates) : { updated: 0, unchanged: 0, changed: new Set<string>() };
        const newIds = new Map(adding.map((i) => [i, id()] as const));
        // `report: true` (#1263): what became of each row, by its index –
        // an importer needs the new records' ids for their comments.
        const results =
          b.report === true
            ? imported.map((_, i) => {
                const step = plan?.[i];
                const error = kept?.errors.get(i);
                if (error) return { index: i, status: "error", reason: error };
                if (step?.kind === "skip") return { index: i, status: step.reason === "notAdded" ? "skipped" : "error", reason: step.reason };
                if (step?.kind === "update") return { index: i, id: step.id, status: changed.changed.has(step.id) ? "updated" : "unchanged" };
                const number = kept?.numbers.get(i) ?? ticketNumbers?.[i];
                return { index: i, id: newIds.get(i), status: "created", ...(number != null && { number }) };
              })
            : null;
        const answer = {
          imported: adding.length,
          newOptions: options.added,
          ...(!!newFields.length && { newFields: newFields.map((f) => f.id) }),
          ...(!!relations && { relations }),
          ...(plan && {
            updated: changed.updated,
            unchanged: changed.unchanged,
            skipped: Object.fromEntries(
              (["duplicateInFile", "duplicateInDatabase", "noKey", "readOnly", "notAdded"] as const).map((reason) => [
                reason,
                plan.filter((p) => p.kind === "skip" && p.reason === reason).length,
              ]),
            ),
          }),
          ...(results && { results }),
        };
        result = answer;
        if (adding.some((i) => createdTimes[i] != null))
          await audit(user.id, "row.import.createdAt", pid(), `records=${adding.filter((i) => createdTimes[i] != null).length}`);
        // After the database's last record – also after the batch before,
        // when the batches of one file follow each other within seconds.
        const last = (await orm.select({ p: max(rowsTable.position) }).from(rowsTable).where(eq(rowsTable.page_id, pid())))[0]?.p;
        const start = Math.max(Date.now(), Number(last ?? 0) + 1);
        // A contacts database (#1444): the title follows the imported names
        // and birthdays repeat, as for records typed in.
        const contactsImport = await isContactsDatabase(pid());
        // One "imported" entry per record in its activity (#1091).
        await withRowActivity({ k: "import" }, () => forEachAsync(adding, async (i, at) => {
          const cells = contactsImport ? deriveContactCells(importFields, {}, imported[i], Object.keys(imported[i])) : imported[i];
          const rid = newIds.get(i) ?? id();
          const html = documents?.[i] || (contents?.[i] ? importContentHtml(contents[i]) : "");
          const document = html ? storedDocument(html) : null;
          const created = createdTimes[i];
          await orm.insert(rowsTable).values({
            id: rid,
            page_id: pid(),
            // Tag-backed properties create missing tags where allowed (#79);
            // names that may not become tags are left out. Properties the
            // file has no column for get their default (#411); an empty
            // value of a column stays empty.
            cells: JSON.stringify(
              withDefaults(importFields, await tagCells(user, await write(), importFields, cells, false), {
                creator: user.id,
                timeZone: isText(b.timeZone) ? b.timeZone : undefined,
                mode: "missing",
              }),
            ),
            position: start + at,
            created_by: user.id,
            updated_by: user.id,
            content: document?.html ?? "",
            // A number of the file, or the next one (the insert trigger).
            number: ticketNumbers?.[i] ?? kept?.numbers.get(i) ?? null,
            ...(created != null && { created_at: nowText(created) }),
          });
          if (document?.html) await orm.insert(rowDocumentsTable).values({ row_id: rid, ...document, generation: id() });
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
          result = {
            ...answer,
            notes: totals,
            ...(results && { results: results.map((r) => (perRow.has(r.index) ? { ...r, notes: perRow.get(r.index) } : r)) }),
          };
        }
        break;
      }
      case "row.update": {
        const p = await write();
        // Optional (#1176): the update holds only under this database schema
        // version; locking the database row after write() keeps the lock order
        // of database.update, which then waits for this commit.
        if (b.databaseVersion !== undefined) {
          const schema = await one<{ version: number }>(`SELECT version FROM databases WHERE page_id=?${sql.forUpdate()}`, pid());
          if (!schema || Number(schema.version) !== z.number().int().parse(b.databaseVersion))
            throw new HttpError(409, "Die Datenbank wurde geändert. Bitte erneut prüfen.");
        }
        // The whole row goes to assertRowAccess(): raw.
        const rid = uuid.parse(b.rowId),
          row = await one<{
            id: string;
            version: number;
            cells: string;
            access: string;
            created_by: string;
          }>("SELECT * FROM rows WHERE id=? AND page_id=?", rid, pid());
        if (!row) throw new HttpError(404, "Datensatz fehlt.");
        await assertRowAccess(user, p, row, true);
        await autoDatabaseSnapshot(user, p);
        const before = JSON.parse(row.cells);
        // An older version still applies when the properties it changes
        // are as the person saw them (`base`, modules/databases/row-patch.ts): the newer
        // version only changed others – e.g. their own save of the title
        // a moment ago (#104).
        if (
          b.version !== row.version &&
          !patchStillApplies(before, b.base, commandFields(b.cells) ?? {})
        )
          throw new HttpError(
            409,
            "Datensatz wurde geändert. Bitte neu laden.",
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
          throw new HttpError(413, "Datensatz zu groß.");
        const written = await orm
          .update(rowsTable)
          .set({
            cells: JSON.stringify(cells),
            content: dsql`COALESCE(${b.content === undefined ? null : z.string().max(200000).parse(b.content)},${rowsTable.content})`,
            updated_at: nowText(),
            updated_by: user.id,
            version: dsql`${rowsTable.version} + 1`,
          })
          .where(eq(rowsTable.id, rid))
          .returning({ id: rowsTable.id });
        // Deleted while this waited for the record (PostgreSQL, e.g. the
        // undo of a duplicate holding it): refused, not answered as saved.
        if (!written.length) throw new HttpError(404, "Datensatz fehlt.");
        await rowChanged(user, p, rid, before, cells, fieldsNow);
        await afterContactWrite(pid(), rid);
        const titleField = fieldsNow[0]?.id || "title";
        const [oldTitle, newTitle] = [cellText(before[titleField]), cellText(cells[titleField])];
        if (oldTitle !== newTitle)
          afterCommit.push(...await followRename(user, p.workspace_id, { pageId: p.id, rowId: rid }, oldTitle, newTitle));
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
          await orm.update(databasesTable).set({ fields: JSON.stringify(fieldsNow) }).where(eq(databasesTable.page_id, p.id));
        result = clientSettings(saved);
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
        await orm.update(databasesTable).set({ record_layout: JSON.stringify(layout) }).where(eq(databasesTable.page_id, p.id));
        await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, p.id));
        result = layout;
        break;
      }
      case "whiteboard.sync":
        edited = false;
        result = await syncWhiteboard(user, b, () => (edited = true));
        break;
      // Workflows (#168, modules/workflows/commands.ts).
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
      // Sticky notes → database records (modules/whiteboards/whiteboard-to-records.ts).
      case "whiteboard.toRecords":
        result = await notesToRecords(user, b);
        break;
      case "dashboard.save":
        result = await saveDashboard(user, await write(), b.tiles);
        break;
      // The state or the data sources of a Flowlet's tile and of a database
      // view "Flowlet" (#1318, modules/shared/flowlet-surfaces.ts).
      case "dashboard.flowlet":
        result = await saveFlowletTile(await write(), b);
        break;
      case "database.flowlet":
        result = await saveFlowletView(await write(), b);
        break;
      // Notebooks: sheets, their order and paper, PDF import (modules/notebooks/notebook.ts).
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
      // The page overview (modules/notebooks/notebook-organize.ts).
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
      // Pictures, own stickers and paper templates of notebooks (modules/notebooks/notebook-library.ts).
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
          await orm.insert(rowFavoritesTable).values({ user_id: user.id, row_id: row.id, page_id: pid() }).onConflictDoNothing();
        else
          await orm.delete(rowFavoritesTable).where(and(eq(rowFavoritesTable.user_id, user.id), eq(rowFavoritesTable.row_id, row.id)));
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
          threadRow = isText(b.rowId) ? b.rowId : null;
        afterCommit.push(() => threadsChanged(threadPage, threadRow));
        break;
      }
      case "comment.react": {
        const p = await requirePage(user, pid());
        // Comments behind a journal PIN not entered stay as they are.
        await requireUnlocked(user, p);
        await requireCommentRight(user, p);
        const commentId = uuid.parse(b.commentId);
        const [comment] = await orm.select({ row_id: commentsTable.row_id, removed_at: commentsTable.removed_at }).from(commentsTable).where(and(eq(commentsTable.id, commentId), eq(commentsTable.page_id, p.id))).limit(1);
        if (!comment) throw new HttpError(404, "Kommentar nicht gefunden.");
        if (comment.row_id) await requireRow(user, p.id, comment.row_id);
        // A removed comment (#1090) has no reactions any more.
        if (comment.removed_at) throw new HttpError(409, COMMENT_REMOVED);
        const emoji = reactionEmoji.parse(b.emoji);
        const cr = commentReactionsTable;
        if (b.active === false)
          await orm.delete(cr).where(and(eq(cr.comment_id, commentId), eq(cr.user_id, user.id), eq(cr.emoji, emoji)));
        else {
          if (
            Number((await orm.select({ n: countDistinct(cr.emoji) }).from(cr).where(eq(cr.comment_id, commentId)))[0]?.n || 0) >= 20 &&
            !(await orm.select({ emoji: cr.emoji }).from(cr).where(and(eq(cr.comment_id, commentId), eq(cr.emoji, emoji))).limit(1)).length
          )
            throw new HttpError(400, "Zu viele verschiedene Reaktionen.");
          await orm.insert(cr).values({ comment_id: commentId, user_id: user.id, emoji, created_at: Date.now() }).onConflictDoNothing();
        }
        result = { reactions: await commentReactions(user, commentId) };
        break;
      }
      case "comment.create": {
        const p = await requirePage(user, pid());
        await requireUnlocked(user, p);
        // Shared in a call with "Lesen" only (modules/calls/page-share.ts): no comments.
        await requireCommentRight(user, p);
        if (b.rowId) await requireRow(user, p.id, uuid.parse(b.rowId));
        // "Intern" (the default) or "Antwort an Anfragende" (#1093,
        // modules/capture/requester-mail.ts): a reply goes out by e-mail to the
        // record's requester(s) – only from whoever may edit the record.
        const external = z.enum(["internal", "external_reply"]).default("internal").parse(b.kind ?? undefined) === "external_reply";
        if (external && !b.rowId) throw new HttpError(400, "Antworten an Anfragende gibt es nur bei Einträgen einer Datenbank.");
        // An imported comment (#1263, modules/databases/record-import.ts): its original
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
        // pages mentioned, attachments, link previews (modules/document-model/comment-extras.ts).
        const formatted = b.content == null ? null : await messageInput(b, p, user);
        const body = formatted ? formatted.body : z.string().trim().min(1).max(MAX_COMMENT_TEXT).parse(b.body);
        const reply = external ? await prepareReply(user, p, uuid.parse(b.rowId), formatted?.content ?? null) : null;
        const commentId = id();
        await orm.insert(commentsTable).values({
          id: commentId,
          page_id: p.id,
          row_id: b.rowId ? uuid.parse(b.rowId) : null,
          author_id: user.id,
          body,
          rich_body: formatted?.serialized ?? null,
          // Can't be changed after sending (#1090): stamped, so it stays so
          // wherever the record goes. A reply to the requester is sent: always.
          locked_at: reply ? nowText() : await lockStampFor(p.id, b.rowId ? uuid.parse(b.rowId) : null),
          kind: reply ? "external_reply" : null,
          import_author: imported?.author ?? null,
          import_ref: imported?.ref ?? null,
          internal: imported?.internal ? 1 : null,
          system: imported?.system ? 1 : null,
          ...(imported?.at != null && { created_at: nowText(imported.at) }),
        });
        result = { id: commentId, ...(!!reply && { kind: "external_reply" }) };
        if (imported) {
          await audit(user.id, "comment.import", p.id, `comment=${commentId} row=${b.rowId ? uuid.parse(b.rowId) : ""}${imported.at != null ? ` createdAt=${new Date(imported.at).toISOString()}` : ""}`);
          break;
        }
        if (reply) await queueReply(user, reply, commentId, body, formatted?.content ?? null);
        const attachments = commentAttachments(formatted?.content).length;
        await emitWebhook(p.workspace_id, "comment.created", { pageId: p.id, rowId: b.rowId ? uuid.parse(b.rowId) : null, text: body, ...(!!attachments && { attachments }) }, user.name);
        await commentEvent(p.id, b.rowId ? uuid.parse(b.rowId) : null, user.id, { id: null, text: body, attachments });
        // SLA tracking (#1264): a member's comment is the first response.
        await slaCommented(p.id, b.rowId ? uuid.parse(b.rowId) : null, user.id);
        if (b.rowId) await queueIssuePush(p.id, uuid.parse(b.rowId));
        // Followers, the owner, the record's people, earlier commenters and
        // whoever "@Name" names – not the whole workspace, and only who may
        // read the page and the record (modules/document-model/comment-recipients.ts). A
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
          // NOTIFICATION_FIELDS: raw.
          await run(
            `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,?,${NOTIFICATION_FIELD_VALUES})`,
            id(),
            recipient,
            (mention ? `${user.name} hat dich in einem Kommentar in „${p.title}“ erwähnt` : `${user.name} kommentiert „${p.title}“`) + note,
            p.id,
            commentRow,
            mention ? "mention" : "comment",
            ...notificationFields({ actorId: user.id, subtype: mention ? "comment_mention" : "comment", params: { actor: user.name, page: p.title }, excerpt }),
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
          (await orm.select({ row_id: commentsTable.row_id }).from(commentsTable).where(and(eq(commentsTable.id, commentId), eq(commentsTable.page_id, p.id))).limit(1))[0] ??
          (await orm.select({ row_id: sharedCommentsTable.row_id }).from(sharedCommentsTable).where(and(eq(sharedCommentsTable.id, commentId), eq(sharedCommentsTable.page_id, p.id))).limit(1))[0];
        if (!comment) throw new HttpError(404, "Kommentar nicht gefunden.");
        const rowId = comment.row_id;
        if (rowId) await requireRow(user, p.id, rowId);
        await orm.update(commentsTable).set({ resolved: b.resolved ? 1 : 0 }).where(and(eq(commentsTable.id, commentId), eq(commentsTable.page_id, p.id)));
        await orm.update(sharedCommentsTable).set({ resolved: b.resolved ? 1 : 0 }).where(and(eq(sharedCommentsTable.id, commentId), eq(sharedCommentsTable.page_id, p.id)));
        break;
      }
      // Editing and deleting a page or record comment (#450), as text
      // comments (modules/comments/inline-comments.ts thread.edit / thread.deleteMessage):
      // only its author, with the version they saw; whoever may comment –
      // read the page and the record – may do so. Newly mentioned people
      // hear of an edit, nobody else; files the comment no longer has go
      // to the file trash when nothing else uses them.
      case "comment.edit":
      case "comment.delete": {
        const p = await requirePage(user, pid());
        await requireUnlocked(user, p);
        const commentId = uuid.parse(b.commentId);
        const c = commentsTable;
        const [comment] = await orm
          .select({ row_id: c.row_id, author_id: c.author_id, body: c.body, rich_body: c.rich_body, version: c.version, removed_at: c.removed_at, locked_at: c.locked_at, kind: c.kind })
          .from(c)
          .where(and(eq(c.id, commentId), eq(c.page_id, p.id)))
          .limit(1);
        if (!comment) throw new HttpError(404, "Kommentar nicht gefunden.");
        if (comment.row_id) await requireRow(user, p.id, comment.row_id);
        if (comment.author_id !== user.id) throw new HttpError(403, "Nur eigene Kommentare können geändert werden.");
        // "Kommentare nach dem Absenden nicht mehr änderbar" (#1090,
        // modules/databases/comment-lock.ts): a stamped comment stays as sent wherever its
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
          const body = formatted ? formatted.body : z.string().trim().min(1).max(MAX_COMMENT_TEXT).parse(b.body);
          await orm
            .update(c)
            .set({ body, rich_body: formatted?.serialized ?? null, version: dsql`${c.version} + 1`, edited_at: nowText() })
            .where(eq(c.id, commentId));
          // Only people the edit mentions anew, and only who may read the
          // page and the record and do not hide comments
          // (modules/document-model/comment-recipients.ts mayHearComment).
          const guest = await isGuest(user, p.workspace_id);
          const mentionsOf = async (content: typeof stored, text: string) =>
            content ? (guest ? [] : commentMentions(content)) : await commentTextMentions(user, p, text);
          const before = new Set(await mentionsOf(stored, comment.body));
          for (const recipient of new Set(await mentionsOf(formatted?.content ?? null, body)))
            if (recipient !== user.id && !before.has(recipient) && await mayHearComment(recipient, p, comment.row_id)) {
              // NOTIFICATION_FIELDS: raw.
              await run(
                `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,?,${NOTIFICATION_FIELD_VALUES})`,
                id(),
                recipient,
                `${user.name} hat dich in einem Kommentar in „${p.title}“ erwähnt`,
                p.id,
                comment.row_id,
                "mention",
                ...notificationFields({ actorId: user.id, subtype: "comment_mention", params: { actor: user.name, page: p.title }, excerpt: (await isEncryptedPage(p)) ? null : body }),
              );
              await mentionWebhook(p.workspace_id, p.id, comment.row_id, recipient, user.name, user.id);
            }
          await trashDroppedAttachments(user, p, stored, formatted?.content ?? null);
          result = { id: commentId, version: Number(comment.version) + 1 };
        } else {
          await orm.delete(commentReactionsTable).where(eq(commentReactionsTable.comment_id, commentId));
          await orm.delete(c).where(eq(c.id, commentId));
          await trashDroppedAttachments(user, p, stored, null);
          result = { ok: true };
        }
        break;
      }
      // A workspace owner removes a record comment that can't be changed
      // any more (#1090, modules/databases/comment-lock.ts), e.g. for legal reasons: text,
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
        result = await setPageOwner(user, pageOwnerInput.parse(b));
        break;
      case "page.review":
        result = await setPageReview(user, pageReviewInput.parse(b));
        break;
      case "page.aliases":
        result = await setPageAliases(user, b);
        break;
      // Tags and custom properties (#70, modules/documents/page-properties-server.ts).
      case "page.properties":
      case "pages.tag":
      case "tag.save":
      case "tag.delete":
      case "tag.merge":
      case "tag.reorder":
      case "property.save":
      case "property.delete":
      case "property.reorder":
        result = await pagePropertiesCommand(user, action, b, write);
        break;
      // Scopes (#136, modules/documents/meta-scope-server.ts).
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
      // "Erinnern …" of a page or record (#810, modules/notifications/page-reminders.ts):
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
        await orm.update(notificationsTable).set({ read_at: nowText() }).where(and(eq(notificationsTable.user_id, user.id), isNull(notificationsTable.read_at)));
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
            ? await changes(orm.delete(notificationsTable).where(and(eq(notificationsTable.id, nid), eq(notificationsTable.user_id, user.id))))
            : await changes(
                orm
                  .update(notificationsTable)
                  .set({ read_at: z.boolean().parse(b.read) ? new Date().toISOString().replace("T", " ").slice(0, 19) : null })
                  .where(and(eq(notificationsTable.id, nid), eq(notificationsTable.user_id, user.id))),
              );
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
      // folder (#1661, modules/collect/collect-links.ts).
      case "collect.create":
      case "collect.update":
      case "collect.renew":
      case "collect.delete":
        result = await (await import("@/modules/collect/collect-links")).collectCommand(user, action, b);
        break;
      // Sharing and publishing a single record (#231, modules/publishing/record-share.ts).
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
          // (#1413, modules/publishing/publication.ts), else the defaults.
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
      // A whole space as one publication (modules/publishing/space-publication.ts).
      case "space.publication":
        result = await spacePublication(user, z.string().parse(b.spaceId));
        break;
      case "space.publish":
        result = await publishSpace(user, spacePublishInput.parse(b));
        if (b.enabled === true) securityEvent("share.public", { actorId: user.id, detail: `space ${String(b.spaceId).slice(0, 64)}` });
        break;
      case "publication.copy":
        result = await copyPublication(user, b);
        break;
      // The look of a publication and its own domain (modules/publishing/custom-domains.ts).
      case "publication.theme":
        result = await savePublicationTheme(user, b);
        break;
      case "domain.add":
        result = await addDomain(user, b);
        break;
      case "domain.remove":
        result = await removeDomain(user, b);
        break;
      // Block extensions (modules/marketplace/plugins.ts); registering is POST /api/plugins.
      case "plugin.update":
        result = await updatePlugin(user, b);
        break;
      case "plugin.delete":
        result = await deletePlugin(user, b);
        break;
      // Flowlets (#1318, modules/flowlets/flowlets.ts); uploading is POST /api/flowlets.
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
        // No public form in a journal with a PIN (modules/page-locks/page-locks.ts).
        if (enabled && !internal && await inPinJournal({ id: pid() })) throw new HttpError(423, PIN_JOURNAL_NOT_SHARED);
        // A public form is a link that outlives a call: not on a call's right alone.
        if (enabled && !internal) await assertSharingRight(user, formPage);
        // A form that becomes public counts against who may share publicly
        // (#819, modules/publishing/public-sharing.ts); one that stays public does not.
        if (enabled && !internal && !(previous?.enabled && !previous.internal)) await assertMayPublish(user, formPage.workspace_id);
        await orm
          .insert(formsTable)
          .values({
            page_id: pid(),
            token: id(),
            enabled,
            internal,
            anonymous:
              b.anonymous === undefined
                ? previous?.anonymous || 0
                : b.anonymous
                  ? 1
                  : 0,
            config: JSON.stringify(config),
          })
          .onConflictDoUpdate({
            target: formsTable.page_id,
            set: { enabled: dsql`excluded.enabled`, internal: dsql`excluded.internal`, anonymous: dsql`excluded.anonymous`, config: dsql`excluded.config` },
          });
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
      // Flashcards (docs/specs/flashcards.md, modules/study/study.ts): the card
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
        result = await (await import("@/modules/study/study-tape-cards")).createTapeCards(user, await write(), b);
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
      // Access token for the back-link comments (#184, modules/issues/git-backlinks.ts).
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
          if (!f || !TAKEOVER_TYPES.includes(f.type) || (await hiddenFieldsFor(user, p, d.fields)).has(f.id))
            throw new HttpError(400, "Nummern übernimmt nur eine Text- oder Zahl-Eigenschaft, die zur Ticketnummer wird.");
          preview = await conversionPreview(pid(), f, d.fields);
        } else if (b.numbers !== undefined)
          preview = await importPreview(pid(), z.array(z.union([z.number(), z.string().max(40), z.null()])).max(100_000).parse(b.numbers));
        result = {
          ...counter,
          ...(!!preview &&
              {
                preview: {
                  taken: preview.taken,
                  invalid: preview.invalid,
                  duplicates: preview.duplicates,
                  highest: preview.highest,
                  prefix: await freePrefix(p.workspace_id, p.id, preview),
                },
              }),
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
        const p = await write();
        const { fields } = await database(pid());
        const ticket = fields.find((f) => f.type === "id");
        if (!ticket) throw new HttpError(400, "Die Datenbank hat keine Ticketnummer.");
        await assertFieldsWritable(user, p, fields, [ticket.id]);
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
        // Workspace groups that come with it (#861, modules/workspaces/invite-groups.ts):
        // inviting the address again replaces them, like the role.
        const groupIds = await chosenInviteGroups(wid(), b.groupIds);
        await orm
          .insert(invitesTable)
          .values({ id: id(), workspace_id: wid(), email, role, created_by: user.id, guest: b.guest === true ? 1 : 0, created_at: Date.now(), token: inviteToken(), group_ids: groupIds })
          .onConflictDoUpdate({
            target: [invitesTable.workspace_id, invitesTable.email],
            set: {
              role: dsql`excluded.role`,
              guest: dsql`excluded.guest`,
              created_at: dsql`excluded.created_at`,
              token: dsql`COALESCE(${invitesTable.token},excluded.token)`,
              group_ids: dsql`excluded.group_ids`,
            },
          });
        securityEvent("invite.created", { actorId: user.id, subject: email, detail: `${role}${b.guest === true ? " guest" : ""} workspace ${wid()}${groupIds ? ` groups ${inviteGroupList(groupIds)}` : ""}` });
        // An account whose address is confirmed (the rule of the take-over at
        // sign-in, modules/auth/auth.ts acceptPendingInvites) becomes a member right
        // away (#320): the inbox says so with "Öffnen" and "Verlassen", the
        // open app finds the workspace with its next refresh. The answer
        // stays the same either way, so it does not tell whether the address
        // has an account; other addresses keep the invitation.
        // The whole invitation goes to acceptInvite(): raw.
        const invited = (await one<Invite>("SELECT * FROM invites WHERE workspace_id=? AND email=?", wid(), email))!;
        const u = usersTable;
        const [target] = await orm
          .select({ id: u.id })
          .from(u)
          .where(and(eq(dsql`lower(${u.email})`, email), eq(u.email_verified, 1), eq(u.disabled, 0), isNull(u.demo_until), notLike(u.subject, "deleted:%")))
          .orderBy(u.created_at)
          .limit(1);
        const added = !!target && (await acceptInvite(target, invited));
        if (added) afterCommit.push(() => import("@/modules/notifications/push-dispatch").then((m) => m.dispatchPushNow()));
        // With SMTP configured the person hears about it by e-mail (once a
        // member, without the invitation's own link, which is used up).
        {
          const [ws] = await orm.select({ name: workspacesTable.name }).from(workspacesTable).where(eq(workspacesTable.id, wid())).limit(1);
          const token = target
            ? undefined
            : (await orm.select({ token: invitesTable.token }).from(invitesTable).where(and(eq(invitesTable.workspace_id, wid()), eq(invitesTable.email, email))).limit(1))[0]?.token ?? undefined;
          const invite = { email, inviter: user.name, workspace: ws?.name || "K-Note", guest: b.guest === true, token };
          if (mailAllowed(email))
            afterCommit.push(async () => {
              if (await queueInviteMail(invite)) startMailDispatch();
            });
        }
        break;
      }
      // Invitation links for several people (#320, modules/workspaces/invite-links.ts).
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
        const ig = inviteGrantsTable;
        const [invite] = await orm
          .select({ email: invitesTable.email, guest: invitesTable.guest })
          .from(invitesTable)
          .where(and(eq(invitesTable.id, uuid.parse(b.inviteId)), eq(invitesTable.workspace_id, wid())))
          .limit(1);
        if (!invite) throw new HttpError(404, "Einladung nicht gefunden.");
        if (action === "invite.cancel") {
          await orm.delete(ig).where(and(eq(ig.workspace_id, wid()), dsql`lower(${ig.email})=lower(${invite.email})`));
          await orm.delete(invitesTable).where(eq(invitesTable.id, uuid.parse(b.inviteId)));
        } else {
          const [ws] = await orm.select({ name: workspacesTable.name }).from(workspacesTable).where(eq(workspacesTable.id, wid())).limit(1);
          const [page] = await orm
            .select({ title: pagesTable.title })
            .from(ig)
            .innerJoin(pagesTable, eq(pagesTable.id, ig.resource_id))
            .where(and(eq(ig.workspace_id, wid()), dsql`lower(${ig.email})=lower(${invite.email})`, isNull(pagesTable.deleted_at)))
            .limit(1);
          let token = (await orm.select({ token: invitesTable.token }).from(invitesTable).where(eq(invitesTable.id, uuid.parse(b.inviteId))).limit(1))[0]?.token;
          if (!token) {
            token = inviteToken();
            await orm.update(invitesTable).set({ token }).where(eq(invitesTable.id, uuid.parse(b.inviteId)));
          }
          const mail = { email: invite.email!, inviter: user.name, workspace: ws?.name || "K-Note", guest: !!invite.guest, page: invite.guest ? page?.title : undefined, token };
          limitInviter(user.id);
          if (!mailAllowed(invite.email!)) throw new HttpError(429, "Zu viele Einladungen in kurzer Zeit. Bitte später erneut versuchen.");
          await orm.update(invitesTable).set({ created_at: Date.now() }).where(eq(invitesTable.id, uuid.parse(b.inviteId)));
          afterCommit.push(async () => {
            if (await queueInviteMail(mail)) startMailDispatch();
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
        const m = membersTable;
        const [old] = await orm.select({ role: m.role }).from(m).where(and(eq(m.workspace_id, wid()), eq(m.user_id, target))).limit(1);
        if (!old) throw new HttpError(404, "Mitglied nicht gefunden.");
        if (
          old.role === "owner" &&
          role !== "owner" &&
          (await orm.select({ user_id: m.user_id }).from(m).where(and(eq(m.workspace_id, wid()), eq(m.role, "owner")))).length <= 1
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
          await orm.update(m).set({ role }).where(and(eq(m.workspace_id, wid()), eq(m.user_id, target)));
          securityEvent("role.changed", { actorId: user.id, severity: role === "owner" ? "warn" : "info", detail: `${target} → ${role} in workspace ${wid()}` });
          // An SSO-managed membership keeps its source: the next SSO
          // sign-in sets the mapped role again (modules/auth/sso-mappings.ts).
        }
        break;
      }
      // The same by a workspace owner (#975): only for people who belong to
      // no workspace this owner does not own (modules/auth/member-name.ts).
      case "member.changeName": {
        await requireMember(user, wid(), "owner");
        const uid = uuid.parse(b.userId);
        result = { name: (await renameMember(user, uid, b, { workspaceId: wid() }, contentLocale())).name };
        afterCommit.push(() => profileChanged([uid]));
        break;
      }
      // SSO groups → membership and groups of this workspace (modules/auth/sso-mappings.ts).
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
        const [member] = await orm
          .select({ role: membersTable.role })
          .from(membersTable)
          .where(and(eq(membersTable.workspace_id, wid()), eq(membersTable.user_id, target)))
          .limit(1);
        if (!member) throw new HttpError(404, "Mitglied nicht gefunden.");
        if (guest && member.role === "owner")
          throw new HttpError(400, "Eigentümer können keine Gäste sein.");
        // A guest manages no space: their spaces go to the owner acting.
        if (guest)
          await orm
            .update(spacesTable)
            .set({ owner_id: user.id, version: dsql`${spacesTable.version} + 1` })
            .where(and(eq(spacesTable.workspace_id, wid()), eq(spacesTable.owner_id, target)));
        if (guest)
          await orm.insert(workspaceGuestsTable).values({ workspace_id: wid(), user_id: target }).onConflictDoNothing();
        else
          await orm.delete(workspaceGuestsTable).where(and(eq(workspaceGuestsTable.workspace_id, wid()), eq(workspaceGuestsTable.user_id, target)));
        break;
      }
      // One page with a person, without the whole workspace (modules/workspaces/page-share.ts).
      case "page.share":
        result = sharedWithMail(await sharePage(user, b));
        break;
      case "page.shareUpdate":
        result = await updatePageShare(user, b);
        break;
      // "Zugang für jemanden anfragen" (#528, modules/workspaces/share-requests.ts): a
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
        // Whole rows go to the permission checks: raw.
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
          !(await orm.select({ user_id: membersTable.user_id }).from(membersTable).where(and(eq(membersTable.workspace_id, (p || s)!.workspace_id), eq(membersTable.user_id, uid))).limit(1)).length
        )
          throw new HttpError(400, "Mitglied fehlt.");
        if (
          gid &&
          !(await orm.select({ id: groupsTable.id }).from(groupsTable).where(and(eq(groupsTable.id, gid), eq(groupsTable.workspace_id, (p || s)!.workspace_id))).limit(1)).length
        )
          throw new HttpError(400, "Gruppe fehlt.");
        await orm.delete(grantsTable).where(and(eq(grantsTable.resource_id, resource), eq(grantsTable.user_id, uid), eq(grantsTable.group_id, gid)));
        // Bound to the resource it is for: the page (as checked above) or the space.
        if (b.role !== "remove")
          await orm.insert(grantsTable).values({
            resource_id: resource,
            user_id: uid,
            group_id: gid,
            role: z.enum(["editor", "viewer"]).parse(b.role),
            resource_kind: p ? "page" : "space",
            workspace_id: (p || s)!.workspace_id,
          });
        break;
      }
      case "group.create": {
        await requireMember(user, wid(), "owner");
        const gid = id();
        await orm.insert(groupsTable).values({ id: gid, workspace_id: wid(), name: str.parse(b.name) });
        result = { id: gid };
        break;
      }
      // Rename and delete a group, where it is used, and who has access to
      // a space (#816, modules/workspaces/workspace-groups.ts).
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
          [g] = (await orm.select({ workspace_id: groupsTable.workspace_id }).from(groupsTable).where(eq(groupsTable.id, gid)).limit(1));
        if (!g?.workspace_id) throw new HttpError(404, "Gruppe fehlt");
        await lockMembership(g.workspace_id);
        await requireMember(user, g.workspace_id, "owner");
        const uid = uuid.parse(b.userId);
        if (
          !(await orm.select({ user_id: membersTable.user_id }).from(membersTable).where(and(eq(membersTable.workspace_id, g.workspace_id), eq(membersTable.user_id, uid))).limit(1)).length
        )
          throw new HttpError(400, "Mitglied fehlt");
        // Joining a group that holds grants on private content one cannot
        // see would open it (#473): owners manage the members of every
        // group, but add themselves only where it gives no new read access.
        if (b.enabled && uid === user.id && !(await canJoinGroup(user, gid, g.workspace_id)))
          throw new HttpError(403, "Diese Gruppe hat Rechte auf private Inhalte, die du nicht sehen darfst. Du kannst dich nicht selbst hinzufügen.");
        if (b.enabled)
          await orm.insert(groupMembersTable).values({ group_id: gid, user_id: uid }).onConflictDoNothing();
        else
          await orm.delete(groupMembersTable).where(and(eq(groupMembersTable.group_id, gid), eq(groupMembersTable.user_id, uid)));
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
        if (payload.length > MAX_TEMPLATE_PAYLOAD)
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
        await orm.insert(templatesTable).values({
          id: templateId,
          workspace_id: p.workspace_id,
          space_id: templateSpace,
          name: str.parse(b.name),
          kind: p.kind,
          payload: storedPayload,
          created_by: user.id,
          visibility: b.private ? "private" : "workspace",
          category: z
            .enum(templateCategoryIds)
            .or(z.literal(""))
            .catch("")
            .parse(b.category ?? ""),
        });
        const quota = await quotaCheckpoint(p.workspace_id);
        await captureTemplateFiles(user, templateId, storedPayload);
        await quota();
        result = { id: templateId };
        break;
      }
      // Editing a saved page template's content (#461, modules/templates/template-drafts.ts).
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
        result = await applyPageTemplate(user, p, template, true, metaPlanInput.parse(b.meta));
        break;
      }
      case "page.fromShare": {
        // "Teilen an Flowplan": text and link from another app as a page.
        await requireMember(user, wid(), "editor");
        const sid = uuid.parse(b.spaceId);
        // Whole rows go to permission checks or other modules: raw.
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
        const article = isText(b.article) ? cleanHtml(b.article.slice(0, 250_000)) : "";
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
        await orm.update(documentsTable).set(storedDocument(body)).where(eq(documentsTable.page_id, created));
        result = { id: created };
        break;
      }
      case "page.toRecord": {
        // A file page's file goes into a Files property (#905, modules/databases/file-records.ts).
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
        // The reverse: a record becomes a page (modules/databases/record-to-page.ts).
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
      // "Eingang sortieren" (#940, modules/capture/inbox-sort.ts): an item of the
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
        // Whole rows go to permission checks or other modules: raw.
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
      // Google / Microsoft 365 calendar sync, per person (modules/calendar/calendar-sync.ts).
      case "calendarSync.map":
        result = await saveCalendarMapping(user, b);
        break;
      case "calendarSync.unmap":
        await deleteCalendarMapping(user, b);
        break;
      case "calendarSync.disconnect":
        await disconnectCalendar(user, b);
        break;
      // A meeting note for an appointment of a journal day (modules/meetings/meeting-notes.ts).
      case "meeting.note":
        result = await createMeetingNote(user, b);
        break;
      case "token.create":
        result = await createApiToken(user, b);
        break;
      case "token.revoke":
        await revokeApiToken(user, b.id);
        break;
      // App passwords for folders over WebDAV (#1663, modules/webdav/webdav-passwords.ts).
      case "webdav.create":
        result = await (await import("@/modules/webdav/webdav-passwords")).createWebdavPassword(user, b);
        break;
      case "webdav.revoke":
        await (await import("@/modules/webdav/webdav-passwords")).revokeWebdavPassword(user, b.id);
        break;
      case "webhook.delete":
        await deleteWebhook(user, b);
        break;
      // E-mail inbound capture, by workspace owners (modules/capture/inbound-mail.ts).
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
            "Eigenes Konto kann nicht deaktiviert werden.",
          );
        if (!(await orm.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, uid)).limit(1)).length) throw new HttpError(404, "Benutzer nicht gefunden.");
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
        securityEvent("admin.user", { actorId: user.id, detail: `two-factor reset ${String(b.userId)}` });
        break;
      // Without e-mail (#405, modules/auth/email-change.ts): the address of an
      // account with e-mail and password, in the activity log with both.
      case "admin.changeEmail":
        requireAdmin(user);
        result = await adminChangeEmail(user, uuid.parse(b.userId), b, contentLocale());
        break;
      // "Namen ändern …" (#975, modules/auth/member-name.ts): an account's display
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
        securityEvent("admin.user", { actorId: user.id, detail: `password reset link ${String(b.userId)}` });
        break;
      // "Konto erstellen" (#433, modules/admin/account-create.ts): an account with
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
      // modules/auth/unconfirmed-deletion.ts): the dialog's numbers, marking for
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
        if (!(await orm.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, uuid.parse(b.userId))).limit(1)).length) throw new HttpError(404, "Benutzer nicht gefunden.");
        await orm.delete(sessionsTable).where(eq(sessionsTable.user_id, uuid.parse(b.userId)));
        securityEvent("session.revoked", { actorId: user.id, detail: `all sessions of ${String(b.userId)}` });
        break;
      // Chat (#951, modules/chat/chat.ts): channels, direct messages, threads.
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
      // Scheduled meetings (#953, modules/scheduling/): invitations go out by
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
        if (MAILING_ACTIONS.includes(action)) afterCommit.push(startMailDispatch);
        break;
      // Booking pages (#1655, modules/appointments/): one's own page and types.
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
    // Save the new Yjs positions before committing this exact document
    // revision. A second request can be cancelled by an immediate reload.
    if (b.movedComments && (action === "document.sync" || action === "row.document.sync")) {
      const pageId = pid(), rowId = action === "row.document.sync" ? uuid.parse(b.rowId) : undefined;
      const moves = commentMovesInput.safeParse(b.movedComments).data;
      if (moves && (await syncCommentMoves(user, pageId, rowId, moves)))
        afterCommit.push(() => threadsChanged(pageId, rowId ?? null));
    }
    // A change of one record answers with the record's version after it –
    // automations included –, so the next change of the same record can
    // carry it right away (modules/databases/row-queue.ts, #104).
    if (rowVersionActions.has(action) && isText(b.rowId) && z.util.isObject(result)) {
      const [changed] = await orm.select({ version: rowsTable.version }).from(rowsTable).where(eq(rowsTable.id, b.rowId)).limit(1);
      if (changed) result = { ...result, rowVersion: changed.version };
    }
    // Content changes: who edited, and followers are told.
    if (edited && editActions.has(action) && isText(b.pageId))
      await recordPageEdit(user, b.pageId);
    // A changed record is a change of its database: "Recently updated" on
    // the start page and the page lists sort by the database's time (#369).
    if (recordEditActions.has(action) && isText(b.pageId))
      await orm.update(pagesTable).set({ updated_at: nowText() }).where(and(eq(pagesTable.id, b.pageId), eq(pagesTable.kind, "database")));
    // Workflows: a page's content or title changed (debounced, modules/workflows/hooks.ts).
    if ((action === "document.sync" || action === "whiteboard.sync") && isText(b.pageId) && edited)
      await pageChangedEvent(b.pageId, user.id, ["content"]);
    if (action === "page.update" && isText(b.pageId) && commandFields(b.patch)?.title !== undefined)
      await pageChangedEvent(b.pageId, user.id, ["title"]);
    // Whoever creates a page follows it.
    const createdId = commandFields(result)?.id;
    if (action === "page.create" && isText(createdId) && !user.apiScope)
      await setFollowing(user, createdId, true);
    if (
      ![
        // Written with the old and new address (modules/auth/email-change.ts).
        "admin.changeEmail",
        // Written with the old and new name (modules/auth/member-name.ts).
        "admin.changeName",
        "member.changeName",
        // Written with the new account and its address (modules/admin/account-create.ts).
        "admin.createAccount",
        "admin.confirmEmail",
        // Written as approved or declined (modules/workspaces/share-requests.ts).
        "share.request.decide",
        // Written per account with the address and the day (modules/auth/unconfirmed-deletion.ts).
        "admin.unconfirmedPlan",
        "admin.unconfirmedMark",
        "admin.unconfirmedCancel",
        // Written per change (modules/admin-console/limits-file.ts); a dry run changes nothing.
        "admin.limitsImport",
        // Written with the names and what went (modules/workspaces/workspace-groups.ts);
        // the other two only read.
        "group.rename",
        "group.delete",
        "group.usage",
        "space.access",
        // Only reads what a folder has before an upload into it (#1660).
        "folder.checkTree",
        // Only reads what a template would bring (#653).
        "template.properties",
        // Only reads what moving pages into a database would change (#926).
        "pages.toRecordsPlan",
        // Written once per import (modules/admin-console/settings-file.ts); a dry run changes nothing.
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
        [b.pageId, b.spaceId, b.workspaceId, b.userId].find((value): value is string => isText(value) && value !== "") ?? "",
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
  // ones although they refuse (modules/platform/db.ts refuseKeeping).
  const keeps = KEEPS_REFUSALS.get(action);
  const result = withinTransaction
    ? await applied()
    : keeps
      ? await transactionKeepingRefusals(applied, user, keeps(user, b))
      : await transaction(applied, user);
  try {
    await commandWebhooks(action, b, result, user.name);
  } catch (error) {
    console.error("Webhook-Ereignis fehlgeschlagen", error);
  }
  // What it means for the checklist "Erste Schritte" (modules/onboarding/getting-started.ts).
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
function pageImportFormat(format: CommandBody["format"]): ImportFormat {
  return format === "html" ? "html" : format === "markdown" ? "markdown" : "text";
}
async function pageImportConversion(user: Identity, b: CommandBody) {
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
// Commands whose refusals keep their bookkeeping (wrong PINs counted,
// modules/journal/journal-extras.ts): run in transactionKeepingRefusals, with the locks
// their checks take (held until the count is committed).
const pinLocks = (user: Identity, b: CommandBody) => (isText(b.pageId) ? [pinAttemptKey(user, b.pageId)] : []);
const KEEPS_REFUSALS = new Map<string, (user: Identity, b: CommandBody) => string[]>([
  ["journal.unlock", pinLocks],
  ["journal.lock", pinLocks],
  // The protection password of a space (#950).
  ["protection.unlock", (user, b) => (isText(b.spaceId) ? [protectionAttemptKey(user, b.spaceId)] : [])],
  ["protection.set", (user, b) => (isText(b.spaceId) ? [protectionAttemptKey(user, b.spaceId)] : [])],
]);
// Commands that change one record (`rowId`) under its version.
const rowVersionActions = new Set([
  "row.update",
  "row.appearance",
  "row.recurrence",
  "row.repeat",
  "row.detachOccurrence",
  "row.move",
  "row.schedule",
]);
// Actions that change a database's records (#369).
const recordEditActions = new Set([
  "row.create",
  "row.update",
  "row.delete",
  "row.document.sync",
  "row.move",
  "row.schedule",
  "rows.bulk",
  "rows.linkCheck",
  "rows.transfer",
  "rows.import",
]);
// Webhooks for records and pages changed through commands.
async function commandWebhooks(action: string, b: CommandBody, result: CommandResult, actor?: string) {
  const fields = commandFields(result);
  const created = fields?.id;
  // Shared or captured as a record (or bookmark): a new record, not a page.
  const capturedRow = fields?.rowId;
  if ((action === "page.fromShare" || action === "capture.record") && isText(capturedRow))
    return await commandWebhooks("row.create", b, { id: capturedRow }, actor);
  if ((action === "page.create" || action === "page.fromShare") && isText(created)) {
    const [page] = await orm
      .select({ workspace_id: pagesTable.workspace_id, title: pagesTable.title, kind: pagesTable.kind, parent_id: pagesTable.parent_id })
      .from(pagesTable)
      .where(eq(pagesTable.id, created))
      .limit(1);
    if (page?.workspace_id)
      await emitWebhook(page.workspace_id, "page.created", {
        pageId: created,
        title: page.title,
        kind: page.kind,
        parentId: page.parent_id,
      }, actor);
    return;
  }
  const rowId = action === "row.create" ? created : action === "row.update" ? b.rowId : null;
  if (!isText(rowId)) return;
  const [row] = await orm
    .select({ page_id: pagesTable.id, cells: rowsTable.cells, workspace_id: pagesTable.workspace_id })
    .from(rowsTable)
    .innerJoin(pagesTable, eq(pagesTable.id, rowsTable.page_id))
    .where(eq(rowsTable.id, rowId))
    .limit(1);
  if (!row?.workspace_id) return;
  await emitWebhook(row.workspace_id, action === "row.create" ? "row.created" : "row.updated", {
    pageId: row.page_id,
    rowId,
    cells: JSON.parse(row.cells),
    ...(action === "row.update" && { changed: Object.keys(b.cells || {}) }),
  }, actor);
}
// Live editing: clients send their state vector, so the answer only holds
// what they are missing instead of the whole document.
function liveVector(vector: CommandBody["vector"]) {
  if (!isText(vector) || !vector || vector.length > 200_000) return null;
  return Buffer.from(vector, "base64");
}
function liveState(doc: Y.Doc, merged: Uint8Array, vector: CommandBody["vector"]) {
  const v = liveVector(vector);
  return Buffer.from(v ? Y.encodeStateAsUpdate(doc, v) : merged).toString("base64");
}
function liveDiff(state: string, vector: CommandBody["vector"]) {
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
const liveClient = (client: CommandBody["client"]) =>
  isText(client) && client.length <= 64 ? client : undefined;
async function createWorkspaceInner(user: string, name: string) {
  const wid = id(),
    sid = id();
  await orm.insert(workspacesTable).values({ id: wid, name, created_by: user });
  await orm.insert(membersTable).values({ workspace_id: wid, user_id: user, role: "owner" });
  await orm.insert(spacesTable).values({ id: sid, workspace_id: wid, name: "Teamspace", owner_id: user });
  await createPage(wid, sid, user, "Willkommen");
  return wid;
}
import { commentMovesInput, inlineCommentCommand, messageInput, syncCommentMoves } from "@/modules/comments/inline-comments";
import { commentAttachments, commentMentions, MAX_COMMENT_TEXT, richCommentSchema } from "@/modules/document-model/comment-content";
import { attachmentNote, trashDroppedAttachments } from "@/modules/document-model/comment-extras";
import { gettingStartedAfterCommand } from "@/modules/onboarding/getting-started-events";
import { gettingStarted, gettingStartedCommand } from "@/modules/onboarding/getting-started";
import { sampleSpaceCommand, sampleSpaceOf } from "@/modules/api/sample-space";
import {
  archivedThreadsSchema,
  importInlineComments,
} from "@/modules/document-model/inline-comment-archive";
import { createCalendarFeed, revokeCalendarFeed } from "@/modules/calendar/calendar-feed";
import { createApiToken, revokeApiToken } from "@/modules/auth/api-tokens";
import { deleteWebhook, emitWebhook, mentionWebhook } from "@/modules/notifications/webhooks";
import { addSsoMapping, deleteSsoMapping } from "@/modules/auth/sso-mappings";
import { dispatchMail, mailConfig, queueInviteMail } from "@/modules/notifications/mail";
import { documentChanged, publishDocumentUpdate, threadsChanged } from "@/modules/document-model/document-live";
import { documentKey } from "@/modules/shared/live-key";
import { notificationsChanged, pagesChanged, profileChanged, treeChanged } from "@/modules/workspaces/workspace-live";
import { setDateReminder } from "@/modules/databases/date-reminders";
import { deletePageReminder, listPageReminders, setPageReminder } from "@/modules/notifications/page-reminders";
import { setRowAppearance, setRowRecurrence } from "@/modules/databases/row-appearance";
import { setRowRepeat } from "@/modules/database-model/repeat-records";
import { parseRepeat } from "@/modules/shared/recurrence";
import { pageOwnerInput, pageReviewInput, reviewsDue, setPageOwner, setPageReview } from "@/modules/documents/page-review";
import { parseAliases, setPageAliases } from "@/modules/documents/page-aliases";
import { applyPortableMeta, canManageScope, frontmatterMeta, memberByName, pageMeta, pagePropertiesCommand, setPageValues, portableMeta, workspaceTaxonomy } from "@/modules/documents/page-properties-server";
import { prepareTagFields, reconcileTagFields, tagCells } from "@/modules/databases/tag-fields";
import { applyMovePlan, changeScope, metaUsage, moveForeignMeta, needsPlanMessage, metaPlanInput } from "@/modules/documents/meta-scope-server";
import { choiceFor } from "@/modules/document-model/meta-scope";
import { splitFrontmatter } from "@/modules/import-export/frontmatter";
import { frontmatterAliases, storedAliases, aliasField, aliasList } from "@/modules/shared/aliases";
import { copyPublication } from "@/modules/publishing/publication-copy";
import { purgeTrashedRow, restoreTrashedRow, trashRow } from "@/modules/databases/row-trash";
import { purgeTrashedFile, restoreFile, trashFiles, trashUnusedFiles } from "@/modules/files/file-trash";
import { renameFile } from "@/modules/databases/file-rename-server";
import { copyFiles, moveCheck, moveFiles } from "@/modules/folders/folders";
import { useFile } from "@/modules/files/file-links";
import { mediaToPage, mediaToRecord } from "@/modules/databases/media-reuse";
import { mergeFiles } from "@/modules/whiteboards/file-duplicates";
import { emptyTrash, purgeTemplate, purgeTrashedPage, restoreTrashedPage, trashDays } from "@/modules/documents/trash";
import { saveDashboard, saveFlowletTile } from "@/modules/home/dashboard";
import { keepFlowletViews, saveFlowletView } from "@/modules/flowlets/flowlet-view";
import { notebookArchive, notebookCommand } from "@/modules/notebooks/notebook";
import { discardTemplateDraft, openTemplateDraft, replaceTemplateContent, requireEditableTemplate } from "@/modules/templates/template-drafts";
import { deleteSticker, deleteTemplate, insertSticker, listStickers, listTemplates, notebookPictures, renameSticker, saveSticker, updateTemplate } from "@/modules/notebooks/notebook-library";
import { transferSheets } from "@/modules/notebooks/notebook-organize";
import { setWorkspaceQuota } from "@/modules/admin/instance-ops";
import { quotaCheckpoint } from "@/modules/instance/workspace-quota";
import { rowChanged, rowCreated } from "@/modules/workflows/automations";
import { registerCommandRunner, type CommandRunner } from "@/modules/workflows/command-runner";
import "./file-containers-registration";
// The steps of the features that auth asks for (account deletion and merge, …): registered when this file loads.
import "./auth-hooks";
import { workflowCommand } from "@/modules/workflows/commands";
import { commentEvent, pageChangedEvent, pageCreatedEvent, pageMovedEvent } from "@/modules/workflows/hooks";
import { assertWorkflowsEnabled, createWorkflowRecord, restoreVersion } from "@/modules/workflows/store";
import { emptyGraph } from "@/modules/workflows/graph";
import { applyDatabaseProposal, forgetAiFields, prepareAiFields } from "@/modules/ai/database-fields";
import { ct, contentLocale } from "@/modules/platform/content-locale";
import { TABLE_DATABASE_LIMITS, tableToDatabase } from "@/modules/database-model/table-database";
import { ensureBlockIds, linkedBlockIds } from "@/modules/documents/block-links";
import { filterAsync, forEachAsync, mapAsync } from "@/modules/shared/each-async";
import { trashPageTree } from "@/modules/documents/page-trash";
import { archivePageTree, restoreArchivedPage } from "@/modules/document-model/page-archive";
import { recordParents, requireRecordParent } from "@/modules/databases/record-pages";
