"use client";
import { z } from "zod";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { columnCalculations, type CalculationChoice } from "@/modules/shared/column-calculations";
import { rollupAggregates } from "@/modules/shared/rollup-aggregates";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { displayDateTime } from "@/modules/shared/display-date";
import { useWorkspaceChanges } from "@/modules/ui/ui/use-workspace-changes";
import { CopyButton } from "@/modules/ui/ui/confirm-button";
import { SlaChip } from "@/modules/sla/ui/sla-chip";
import { postUpload } from "@/modules/ui/upload-progress";
import { takeDropped, type Dropped } from "@/modules/files/dropped-files";
import { carriesFiles } from "@/modules/files/file-page-uploads";
import { useFullWidthPages } from "@/modules/document-model/page-width-pref-client";
import { rowChanges } from "@/modules/databases/row-queue";
import { ROWS_BULK_MAX } from "@/modules/shared/bulk-limits";
import { patchBase } from "@/modules/databases/row-patch";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { serverMessage } from "@/modules/i18n/server-message";
import { setPageModeOverride } from "@/modules/document-model/read-mode";
import { useOpenMode } from "@/modules/document-model/page-mode-client";
import { ADD_COLUMN_WITH_MORE, pinnedColumnLefts, pinnedColumnWidth, SELECTION_COLUMN, stickyLeft, tableWidth } from "@/modules/databases/pinned-column";
import { frozenFirst, frozenIds, toggleFrozen } from "@/modules/databases/frozen-columns";
import { clampPage, PAGE_SIZES, pageSizeOf } from "@/modules/databases/table-pages";
import { clampColumnWidth, COLUMN_MAX, COLUMN_MIN, defaultColumnWidth, draggedColumnWidth } from "@/modules/databases/column-widths";
import { formulaHref, isLinkField, LINK_FORMAT, linkIconHref, linkIconOffered, showsLinkIcon } from "@/modules/database-model/cell-links";
import { isCellNumber, isCellText, isEmptyValue } from "@/modules/database-model/empty-value";
import { RecordPropertyValue } from "@/modules/databases/ui/record-property-value";
import { LinkCellDisplay, LinkFileIcon, LinkValue } from "@/modules/databases/ui/link-cell";
import { type CsvContext, csvImporter, databaseCsv, parseCsvFile, viewCsvFields } from "@/modules/databases/database-csv";
import { takeDatabaseImport } from "@/modules/import-export/ui/pending-database-import";
import { type BatchAnswer, type ImportProgress, IMPORT_BATCH_ROWS, IMPORT_CONTENT_MAX, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_ROWS, IMPORT_NEW_OPTIONS_LIMIT, countNewOptions, importInBatches, mapInSlices } from "@/modules/databases/import-batches";
import { recordsClipboard, type ClipboardContext } from "@/modules/databases/database-clipboard";
import { suggestedPrefix } from "@/modules/database-model/ticket-ids";
import { NextTicketNumber, TicketTakeover, useTicketPreview, type TakeoverChoice } from "@/modules/databases/ui/ticket-numbers";
import { importTicketNumbers } from "@/modules/databases/import-mapping";
import { addSummaries, emptySummary, fileKeys, importKey, isRelationMatchField, updateCells, type MatchAnswer, type RelationMatchAnswer } from "@/modules/databases/import-keys";
import type { MappedImport, MatchPreview, RelationPreview } from "@/modules/databases/ui/import-mapping";
import { skippedReasons, summaryLine } from "@/modules/databases/ui/import-summary";
import { parentField, treeOrder } from "@/modules/database-model/subtasks";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { fieldWritable, recordsWritable, recordWritable, scheduleWritable } from "@/modules/database-model/record-rights";
import { headerSelection, toggleShown } from "@/modules/documents/table-selection";
import { useT } from "@/modules/i18n/ui/i18n";
import { useClockVersion } from "@/modules/ui/use-clock";
import { confirmAsk, confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { FlowletSelect, newPlacement, useSurfaceBlocks, type SurfaceBlock } from "@/modules/flowlets/ui/flowlet-picker";
import { guessProperties } from "@/modules/shared/flowlet-fields";
import { Select } from "@/modules/ui/ui/select";
import { RowAccess, rowAccessSummary } from "@/modules/databases/ui/row-access";
import TicketThread from "@/modules/forms/ui/ticket-thread";
import { RecordRecurrence } from "@/modules/databases/ui/record-recurrence";
import { RecordRepeat } from "@/modules/databases/ui/record-repeat";
import { CalendarEventSettings } from "@/modules/calendar/ui/calendar-event-settings";
import { CalendarSubscribe, SubscribeDialog, useCalendarSubscribeShown } from "@/modules/calendar/ui/calendar-subscribe";
import { useViewTabFit } from "@/modules/databases/ui/view-tab-fit";
import { DatabaseTools } from "./database-tools";
import { RecordSubtasks } from "@/modules/databases/ui/record-subtasks";
import { BoardWipSettings, WipCount } from "@/modules/databases/ui/board-wip";
import { RecordTime } from "@/modules/timetracking/ui/record-time";
import { RowTimerButton, addTimerCopy, useRunningTimer } from "@/modules/ui/ui/row-timer";
import { TIMER_VIEWS, timerButtonShown, viewTimerField } from "@/modules/databases/view-timer";
import { RecordGit } from "@/modules/databases/ui/record-git";
import { IssueSyncChip } from "@/modules/issues/ui/issue-sync-database";
import { RecordMenu, TransferDialog } from "@/modules/databases/ui/record-transfer";
import { openPageReminder } from "@/modules/notifications/ui/page-reminder-open";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import { recordContentTip } from "@/modules/databases/content-mark";
import { appCache, rowKey } from "@/modules/shared/swr-cache";
import { ContextMenu, type ContextMenuItem } from "@/modules/ui/ui/context-menu";
import { formatDuration } from "@/modules/shared/durations";
import { tagByName, useTagOptions } from "@/modules/document-model/ui/tag-options-context";
import { TagSymbol } from "@/modules/document-model/ui/tag-symbol";
import { tagLabel } from "@/modules/shared/tag-paths";
import { isTagField } from "@/modules/shared/tag-field";
import { convertsToOptions, optionsFromValues, plainValue } from "@/modules/database-model/select-conversion";
import { cleanOptions, hasOwnSettings, mergesOf, optionRenames, type OptionRename } from "@/modules/databases/option-renames";
import { OPTION_COLORS, carryColors, choiceChipClass, colorOptions, columnTint, hasOwnOptions, legacyOptionColor, optionColor, type OptionColor } from "@/modules/database-model/option-colors";
import { foldOption } from "@/modules/database-model/option-search";
import { SprintContext } from "@/modules/databases/ui/sprint-context";
import { RecordLayoutEditor } from "@/modules/databases/ui/record-layout-editor";
import { RecordMoreMenu, RecordPeekMenu, type RecordMenuEntry } from "@/modules/screens/ui/record-head";
import { RecordAddProperty } from "@/modules/screens/ui/record-add-property";
import { RecordPropertyList } from "@/modules/databases/ui/record-property-order";
import { RecordPropertiesFold, useRecordDevice } from "@/modules/databases/ui/record-properties-fold";
import { RecordSideColumnToggle, useSideColumnFolded } from "@/modules/databases/ui/record-side-column";
import { recordDateExtras, reminderRowLabel, summaryFields, SUMMARY_VALUES, SUMMARY_VALUES_NARROW } from "@/modules/databases/record-properties";
import { doneRule, isDone } from "@/modules/database-model/database-settings-schema";
import {
  defaultRecordLayout,
  emptyCell,
  orderRecordFields,
  propertiesBeside,
  recordOpenLabels,
  recordOpenModes,
  recordTooNarrowForSide,
  type RecordOpenMode,
} from "@/modules/database-model/record-layout";
import { sortByColumn } from "@/modules/databases/column-fit";
import { canHideField, filterChipLabel, groupChipLabel, hasNestedFilterGroups, sortChipLabel, visibleViewTabs, viewHiddenFields, viewRecordOpenMode } from "@/modules/databases/view-toolbar";
import { recordOpenFor } from "@/modules/database-model/page-open-pref";
import { usePageOpen } from "@/modules/database-model/page-open-pref-client";
import { isMacPlatform, shortcutLetter } from "@/modules/ui/keymap";
import { DatabaseToolbarChips, FilterChipBody, FilterChipRow, GroupChipBody, PropertyVisibilityBody, SearchChip, SearchScope, SortChipBody } from "@/modules/databases/ui/database-toolbar";
import { requestSidebarViewShortcut } from "@/modules/ui/sidebar-view-shortcut";
import { PanelRow, PanelSection, ViewSettingsPanel } from "@/modules/screens/ui/view-settings-panel";
import type { ToolPanel } from "@/modules/screens/ui/tool-panel";
import { PhoneCard, PhoneFieldsSetting, PhoneGroupHeader, PhoneQuickAdd, PhoneRecordMenu, PhoneRecordPager, PhoneSelectBar, PhoneTools, PhoneViewMenu, PhoneViewRename, cardActions, useLongPress, usePhoneGroupFolds, usePhoneTables, useRecordSwipe, type BulkField, type PhoneSheet, type SheetAction } from "@/modules/screens/ui/database-phone";
import { PhoneDatePanel, type PhoneReminder } from "@/modules/databases/ui/database-phone-date";
import { PHONE_CARD_MAX, filterChipText, filterChips, phoneCardFields, quickAddCells, quickAddFields, showsPhoneTable, swipeRightChange, withoutFilterChip, type SwipeChange } from "@/modules/database-model/database-phone";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { useMedia } from "@/modules/ui/ui/use-media";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { parsePageLocation, pageLocationHash } from "@/modules/ui/page-location";
import { plainClick, relationClick } from "@/modules/ui/related-record";
import { RelatedRecord, useRelatedRecord } from "@/modules/databases/ui/related-record";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { goToStep, leaveTo, openPlace, replaceHash } from "@/modules/settings-kit/history-nav";
import { cameFrom, recordPosition, type LastPlace } from "@/modules/databases/record-step";
import { RecordCameFrom, RecordPager } from "@/modules/databases/ui/record-pager";
import { useHistorySteps } from "@/modules/settings-kit/ui/history-buttons";
import { NEW_TIMELINE, placeableBy, scheduleFields } from "@/modules/database-model/database-timeline";
import { RECORD_DROP_EVENT, RECORD_OVER_EVENT, usePointerDrag, type DragPoint, type RecordDropDetail } from "@/modules/ui/ui/pointer-drag";
import { keyboardStep, nearestIndex, placementIn, slotFor, type KeyPosition } from "@/modules/ui/pointer-drag";
import { startBoardCardDrag, type BoardCardDrag } from "@/modules/databases/ui/board-card-drag";
import { ListTitleResizer, useListTitleLayout } from "@/modules/databases/ui/list-title-width";
import { addGroupSource } from "@/modules/databases/board-group-source";
import FormulaEditor from "@/modules/databases/ui/formula-editor";
import {
  validateFormula,
  rewriteFormulaReferences,
  FORMULA_MAX_LENGTH,
  hasClockFormulas,
} from "@/modules/shared/formula";
import {
  columnSummary,
  calculationFor,
  calculationName,
  calculationOptions,
  summaryText,
  type ColumnSummary,
} from "@/modules/databases/database-summary";
import {
  browserZone,
  isTimed,
  validDateValue,
} from "@/modules/shared/date-values";
import { viewTypePatch } from "@/modules/database-model/view-type";
import { defaultGallery, galleryColor, galleryImage, galleryShowsCovers, newGallery } from "@/modules/database-model/database-gallery";
import { cardFields, cardRows } from "@/modules/database-model/card-fields";
import { CardCheck } from "@/modules/ui/ui/card-check";
import { GalleryCover } from "@/modules/databases/ui/gallery-cover";
import { fileImageProps, isViewableImage } from "@/modules/databases/ui/file-image-viewer";
import { FileThumbnails } from "@/modules/files/ui/file-thumbnails";
import { DOCKABLE_VIEWS as dockableViews, neighbourRecord, recordDocks } from "@/modules/ui/side-panel";
import { useRecordDock } from "@/modules/databases/ui/record-dock";
import { slot } from "@/modules/ui/host-slots";
// The docked side panel (#392) loads with its first record: a slot, filled
// by modules/app-shell/ui/host-registration.ts (lazy there).
const SidePanel = slot("SidePanel");
// A column header's menu (#796) loads when first opened.
const ColumnHeaderMenu = lazy(() => import("@/modules/databases/ui/column-header-menu"));
const loadColumnHeaderMenu = () => import("@/modules/databases/ui/column-header-menu");
// The "+" at the end of the header and "Insert left / right": a popover with
// the property types, loaded when first opened.
const PropertyTypePicker = lazy(() => import("@/modules/databases/ui/property-type-picker"));
// The Excel import (#779) loads with the first workbook chosen.
const SheetRecordsImport = lazy(() => import("@/modules/import-export/ui/sheet-records-import"));
// Which column goes where (#779): loads with the first CSV or sheet.
const ImportMapping = lazy(() => import("@/modules/databases/ui/import-mapping"));
// "Datei hochladen …" in "Neue Seite" with the kind "Datenbank" (#779):
// the workspace loads it through this chunk (modules/app-shell/ui/workspace-app.tsx),
// from the Excel import's.
export const loadSheetDatabaseUpload = () => import("@/modules/import-export/ui/sheet-records-import").then((m) => ({ default: m.SheetDatabaseUpload }));
import { CoverFrame } from "@/modules/document-model/ui/cover-frame";
import { primePlaceholder, type PlaceholderInfo } from "@/modules/files/ui/image-placeholder";
import { ScrollFade } from "@/modules/databases/ui/scroll-fade";
import { useStickyTableHead } from "@/modules/databases/ui/sticky-table-head";
import {
  Fragment,
  lazy,
  Suspense,
  type CSSProperties,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
  useRef,
  useEffectEvent,
  startTransition,
  ViewTransition,
} from "react";
import {
  appear,
  FLIP_LIMIT,
  flash,
  glide,
  layoutPosition,
  pointerHeld,
  prefersReducedMotion,
  typedRecently,
} from "@/modules/ui/motion";
import { defaultFeed } from "@/modules/database-model/database-feed";
import { checklistBulkCommands, checklistConfig, checklistNewRecord, checklistRule, groupableForChecklist, tickValue, type ChecklistBulk } from "@/modules/database-model/checklist-view";
import { CHECKLIST_META_MAX } from "@/modules/shared/checklist-schema";
import { EMPTY_PERSONAL, hasPersonalFilters, readyPersonal, replacePersonalRule, withPersonalFilters } from "@/modules/database-model/personal-filters";
import { PersonalFilterBar, ViewSortLine } from "@/modules/databases/ui/personal-filters";
import { dropCommitted, dropTicker, keepSame } from "@/modules/ui/drag-feedback";
import { useFilterClock } from "@/modules/databases/ui/use-filter-clock";
import DatabaseFilterEditor from "@/modules/databases/ui/database-filter-editor";
import {
  effectiveFilterGroup,
  filterCount,
  hasRelativeFilters,
} from "@/modules/database-model/database-filters";
import RowDocument from "@/modules/databases/ui/row-document";
import { useAi, useAiAvailability, useAiBlockedHint, useAiRoute } from "@/modules/ui/ui/ai-context";
import { FIELD_MODULE, moduleShownIn, VIEW_MODULE } from "@/modules/instance/feature-modules";
import { moduleOffHere, useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import type { AiSummaryTarget } from "@/modules/ai/ui/ai-summary";
import { UnlinkedMentions } from "@/modules/documents/ui/unlinked-mentions";
import { DuplicateHint, RelatedPages } from "@/modules/documents/ui/related-pages";
import { useDiscoveryPanels } from "@/modules/document-model/discovery-panels-prefs";
import { MarkdownRecordsImport } from "@/modules/import-export/ui/markdown-records-import";
import { DatabaseExportMenu } from "@/modules/import-export/ui/record-export";
import { DatabaseImportInput, DatabaseImportMenu, DatabaseImportSub } from "@/modules/databases/ui/database-import-menu";
import { hasBookmarkLinks, useLinkCheck } from "@/modules/capture/ui/link-check";
import { ContactCard, ContactsMenu, LdapMarker, contactLocked } from "@/modules/contacts/ui/contacts";
import { DeviceCalendarNotice, deviceLocked } from "@/modules/calendar/ui/device-calendar-notice";
import { RecordToPage } from "@/modules/databases/ui/record-to-page";
import { RollupValue } from "@/modules/databases/ui/rollup-value";
import {
  allowedAggregates,
  aggregateNames,
  percentAggregate,
} from "@/modules/database-model/rollups";
import {
  databaseGroups,
  groupCellValue,
  groupingField,
  configuredGroups,
  canGroupField,
  moveGroupOrder,
  subgroupingField,
  databaseSubgroups,
  nestedKey,
  splitNestedKey,
  subgroupCollapseKey,
  pathCollapseKey,
  deeperGroupingFields,
  type DatabaseGroup,
} from "@/modules/database-model/database-groups";
import { CellInput, FieldLabel } from "@/modules/databases/ui/cell-input";
import { CellPopover } from "@/modules/databases/ui/cell-popover";
import { InlineCellEditor } from "@/modules/databases/ui/inline-cell-editor";
import { useTableScrollWidth } from "@/modules/databases/ui/table-scroll-width";
import { useStickyTableFoot } from "@/modules/databases/ui/sticky-table-foot";
import { TablePager } from "@/modules/databases/ui/table-pager";
import { isMultiPerson, personIds, recordsWithSeveralPeople } from "@/modules/database-model/person-values";
import { FieldAccessEditor, FieldLock } from "@/modules/databases/ui/field-access-editor";
import { FieldDefaultEditor } from "@/modules/databases/ui/field-default-editor";
import { FieldRequiredEditor, RequiredMark, RequiredMissing } from "@/modules/databases/ui/field-required";
import { FieldSearchEditor } from "@/modules/databases/ui/field-search";
import { isMissing, isRequired } from "@/modules/database-model/field-required";
import { renameDefault, withDefaults } from "@/modules/database-model/field-defaults";
import { describeRule } from "@/modules/shared/field-access-rules";
export { CellInput } from "@/modules/databases/ui/cell-input";
import { AI_OUTPUT_TYPES, AiCellControl, AiFieldEditor, AiFillAll, AiFillDialog, unknownReferences, useAiDatabaseStatus } from "@/modules/ai/ui/ai-database";
import { aiPageReadable, aiUsable } from "@/modules/ai/client";
import type { AiStatus } from "@/modules/shared/features";
import {
  Plus,
  Sparkle,
  ArrowSquareOut,
  TextAlignLeft,
  SidebarSimple,
  Eye,
  Lightning,
  DotsThree,
  Trash,
  CalendarBlank,
  CaretLeft,
  CaretRight,
  Check,
  SlidersHorizontal,
  Link as LinkIcon,
  DotsSixVertical,
  CaretUp,
  CaretDown,
  Star,
  Funnel,
  SortAscending,
  Rows,
  ArrowsOut,
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  LockSimple,
  LockSimpleOpen,
  UsersThree,
  Smiley,
  Image as ImageIcon,
  PencilSimple,
  ArrowsOutLineHorizontal,
  BookOpen,
  Copy,
  CopySimple,
  ArrowLeft,
  ArrowRight,
  ShareNetwork,
  QrCode,
  Bell as BellIcon,
  ArrowsClockwise as RecurrenceIcon,
  TrayArrowDown,
  GearSix,
  Columns,
  ArrowsDownUp,
  Repeat,
  PushPin,
  EyeSlash,
  ChatCircle,
  File as FileIcon,
  CalendarPlus,
  Hash,
  EnvelopeSimple,
} from "@phosphor-icons/react";
import { RecordSubPages } from "@/modules/databases/ui/record-sub-pages";
import { isFormattedText } from "@/modules/shared/inline-markdown";
import { studyViewSchema } from "@/modules/shared/study-schema";
import { InlineText } from "@/modules/ui/ui/inline-text";
import { ChoiceCards, SettingsBlock, SettingsDialog, SettingsGroup, SettingsNote, SettingsRow, SettingsSection, SettingsToggle, type SettingsSectionItem } from "@/modules/settings-kit/ui/settings-dialog";
import { Modal, viewIcons, download, Avatar, api, ApiError, PageIcon, reportError, requireConnection } from "@/modules/ui/ui/ui";
import { Button, EmptyState } from "@/modules/ui/ui/ui-kit";
import { CoverCreditLine } from "@/modules/document-model/ui/cover-credit";
import { coverCredit } from "@/modules/ui/cover-credit";
import { fileIdOf, fileLabel, fileUrls } from "@/modules/database-model/file-cells";
import { cellLabel } from "@/modules/database-model/cell-label";
import type { Backlink } from "@/modules/databases/relation-backlinks";
import {
  parseRecurrence,
  parseRepeat,
} from "@/modules/shared/recurrence";
import {
  formatFieldDate,
  formatTimestamp,
  isTimestampType,
  formatFieldNumber,
  FORMULA_DATE_FORMAT,
  formulaDateText,
  formulaFormats,
  formulaNumberText,
  numberFormats,
  ratingMax,
  UNIT_MAX,
  unitFormat,
} from "@/modules/database-model/field-format";
import { DraftInput } from "@/modules/databases/ui/draft-input";
import dynamic from "@/modules/ui/ui/lazy-view";
import { RecordActivity } from "@/modules/screens/ui/record-activity";
import { recordAddresses } from "@/modules/database-model/record-mail";
import { RecordCommentBox } from "@/modules/comments/ui/record-comment-box";
import { usePageCommentsPlace } from "@/modules/ui/page-layout-prefs-client";
import { PageComment } from "@/modules/comments/ui/page-comment";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { mailAvailable, mailClient } from "@/modules/mail/mail-known";
import { RecordSkeleton, rememberViewType, ViewSkeleton } from "@/modules/ui/ui/skeleton";
import { showToast, showUndo, toastSerial, undoShownSince } from "@/modules/ui/ui/toast";
import { colorLabel } from "@/modules/document-model/ui/color-label";
import { FieldTypeIcon } from "@/modules/databases/ui/field-type-icon";
// The meeting room of a dated record (#1472).
const RecordRoom = dynamic(() => loadView(() => import("@/modules/rooms/ui/record-room").then((m) => ({ default: m.RecordRoom })), { quiet: true }), { ssr: false });
// The views besides table, board, gallery and list load when a database
// shows one; their placeholder has the view's shape.
const DatabaseSprints = dynamic(() => loadView(() => import("@/modules/databases/ui/database-sprints").then((m) => ({ default: m.DatabaseSprints }))), {
  ssr: false,
  loading: () => <ViewSkeleton type="sprint" />,
});
// "Mail" on a record with e-mail properties (CRM, #1439): loaded with the first such record.
const RecordMail = dynamic(() => import("@/modules/mail/ui/record-mail").then((m) => ({ default: m.RecordMail })), { ssr: false, loading: () => null });
const DatabaseStudy = dynamic(() => loadView(() => import("@/modules/study/ui/database-study")), { ssr: false, loading: () => <ViewSkeleton type="study" /> });
const DatabaseFeed = dynamic(() => loadView(() => import("@/modules/screens/ui/database-feed")), { ssr: false, loading: () => <ViewSkeleton type="feed" /> });
const FlowletHost = dynamic(() => loadView(() => import("@/modules/flowlets/ui/flowlet-host").then((m) => ({ default: m.FlowletHost }))), { ssr: false });
const DatabaseChecklist = dynamic(() => loadView(() => import("./database-checklist")), { ssr: false, loading: () => <ViewSkeleton type="checklist" /> });
const DatabaseCalendar = dynamic(() => loadView(() => import("./database-calendar")), { ssr: false, loading: () => <ViewSkeleton type="calendar" /> });
const DatabaseTimeline = dynamic(() => loadView(() => import("@/modules/databases/ui/database-timeline")), { ssr: false, loading: () => <ViewSkeleton type="timeline" /> });
const DatabaseChart = dynamic(() => loadView(() => import("@/modules/databases/ui/database-chart")), { ssr: false, loading: () => <ViewSkeleton type="chart" /> });
// The AI summary dialog (Markdown and code highlighting): loaded with its
// first opening and kept mounted from then on.
const AiSummaryDialog = dynamic(() => loadView(() => import("@/modules/ai/ui/ai-summary").then((m) => ({ default: m.AiSummaryDialog }))), { ssr: false });
const DatabaseForm = dynamic(() => loadView(() => import("@/modules/forms/ui/database-form")), { ssr: false, loading: () => <ViewSkeleton type="form" /> });
const CoverPicker = dynamic(() => loadView(() => import("@/modules/documents/ui/cover-picker").then((m) => ({ default: m.CoverPicker }))), { ssr: false });
const RecordShareDialog = dynamic(() => loadView(() => import("@/modules/publishing/ui/record-share-dialog").then((m) => ({ default: m.RecordShareDialog }))), { ssr: false });
const ApplyTemplateDialog = dynamic(() => loadView(() => import("@/modules/databases/ui/apply-template").then((m) => ({ default: m.ApplyTemplateDialog }))), { ssr: false });
// A record's QR code and the QR label sheets (#448): loaded on first use.
const ItemQrDialog = dynamic(() => loadView(() => import("@/modules/documents/ui/item-qr")), { ssr: false });
// "Titel mit KI vorschlagen" for a record (#805), below its title.
const AiTitleSuggest = dynamic(() => loadView(() => import("@/modules/ai/ui/ai-title-suggest").then((m) => ({ default: m.AiTitleSuggest }))), { ssr: false });
const QrLabelsDialog = dynamic(() => loadView(() => import("@/modules/databases/ui/qr-labels")), { ssr: false });
// "An diese Ansicht senden …" (#1441): serial mail from the mail client.
const SerialMailDialog = dynamic(() => loadView(() => import("@/modules/mail/ui/serial-mail-dialog")), { ssr: false });
// "Links prüfen …" (#1176): whether the links of a URL property still work.
const LinkCheckDialog = dynamic(() => loadView(() => import("@/modules/databases/ui/link-check")), { ssr: false });
// The database's PDF templates (#1206), loaded when opened.
const PdfTemplateEditor = dynamic(() => loadView(() => import("@/modules/import-export/ui/pdf-template-editor").then((m) => ({ default: m.PdfTemplateEditor }))), { ssr: false });
import { cellText, computedCells, createQueryCache, queryRows } from "@/modules/database-model/database";
import { useAppliedSearch } from "@/modules/databases/ui/use-applied-search";
import { RowTitle, TypedTitle } from "./record-title-editors";
import { titleDisplayText, titleMode } from "@/modules/database-model/title-input";
import type {
  Database,
  Row,
  Field,
  FieldType,
  FilterGroup,
  View,
  Page,
  MemberProfile,
} from "@/modules/shared/types";
import { draftKey, draftSent, idempotencyHeaders, idempotencyKeyOf, keyed } from "@/modules/platform/idempotency-key";
import { commentSendScope } from "@/modules/document-model/comment-content";
import {
  ARM_GRACE_MS,
  reminderLabel,
  reminderOffsets,
  reminderTarget,
} from "@/modules/database-model/date-reminder-options";
import { recordPart } from "@/modules/databases/record-context-client";
import { OnWhiteboards } from "@/modules/whiteboards/ui/on-whiteboards";
import { DatabaseOptions, useDatabaseGroups } from "@/modules/database-model/ui/database-picker";
import { ThisRecordContext } from "@/modules/databases/ui/this-record-context";
import { RelationFilterBar } from "@/modules/databases/ui/relation-filter-bar";
import { relationFilterFields } from "@/modules/database-model/relation-matching-schema";
import { initialPickerFilter, readyPickerFilter } from "@/modules/database-model/relation-default-filter";
import { RelationDefaultFilter } from "@/modules/databases/ui/relation-default-filter";
import { resolveThisRecord, thisRecordCells } from "@/modules/database-model/this-record";
import type { DatabaseData } from "@/modules/database-model/database-data";
import { cellsFromFilters } from "@/modules/database-model/filter-cells";
import { resolveMe } from "@/modules/database-model/me-filter";
import { useRowWindow, type RowsUpdate } from "@/modules/databases/ui/row-window";
import type { ApplyMode } from "@/modules/database-model/record-placeholders";
import { windowSpec } from "@/modules/database-model/ui/page-rows";
import { downloadExport, downloadPdf } from "@/modules/import-export/ui/export-download";
import { requestPrint } from "@/modules/import-export/ui/print-dialog";
import { VirtualRows, VIRTUAL_MIN, holdRow, revealRow, rowBeside, virtualDrawn, virtualKeys } from "@/modules/ui/ui/virtual-rows";
import { exportName } from "@/modules/shared/export-name";
import { PDF_MAX_RECORDS } from "@/modules/shared/print-options";
// What the server answers for the file's unique keys (rows.import.match).
const matchAnswer = z.object({ matched: z.number(), readOnly: z.number(), ambiguous: z.number(), missing: z.number(), ambiguousKeys: z.array(z.string()) }) satisfies z.ZodType<MatchAnswer>;
// What a relation column's values find (rows.import.relations, #1268).
const relationMatchAnswer = z.object({ matched: z.number(), missing: z.number(), ambiguous: z.number(), missingValues: z.array(z.string()), ambiguousValues: z.array(z.string()) }) satisfies z.ZodType<RelationMatchAnswer>;
import { PullToRefresh } from "@/modules/ui/ui/pull-to-refresh-lazy";
// Loads when the dialog opens (#788): neither the shell nor the database
// view carries the icon tabs.
// The options of a select in the property settings, with their colours
// and drag reordering (#1105): loaded when the settings open.
const OptionColorList = dynamic(() => loadView(() => import("@/modules/databases/ui/option-color-list").then((m) => ({ default: m.OptionColorList }))), { ssr: false });
const IconChoice = dynamic(() => loadView(() => import("@/modules/ui/ui/icon-choice").then((m) => ({ default: m.IconChoice }))), { ssr: false });
// i18n-table: 1 – [German, English] pairs
const fieldNames = {
  text: ["Text", "Text"],
  number: ["Zahl", "Number"],
  date: ["Datum", "Date"],
  select: ["Auswahl", "Select||property type"],
  multiselect: ["Mehrfachauswahl", "Multi-select"],
  checkbox: ["Checkbox", "Checkbox"],
  url: ["URL", "URL"],
  email: ["E-Mail", "Email"],
  phone: ["Telefon", "Phone"],
  checklist: ["Checkliste", "Checklist"],
  person: ["Person", "Person"],
  relation: ["Relation", "Relation"],
  rollup: ["Rollup", "Rollup"],
  formula: ["Formel", "Formula"],
  created_at: ["Erstellt am", "Created at"],
  updated_at: ["Bearbeitet am", "Edited at"],
  created_by: ["Erstellt von", "Created by"],
  updated_by: ["Bearbeitet von", "Edited by"],
  files: ["Dateien", "Files"],
  id: ["ID (Ticketnummer)", "ID (ticket number)"],
  progress: ["Fortschritt der Unteraufgaben", "Subtask progress"],
  time: ["Zeiterfassung", "Time tracking"],
  sprint: ["Sprint", "Sprint"],
  aliases: ["Aliasse (andere Namen)", "Aliases (other names)"],
  sla: ["SLA (Ampel)", "SLA (traffic light)"],
  last_contact: ["Letzter Kontakt", "Last contact"],
  next_step: ["Nächster Schritt", "Next step"],
} satisfies Record<FieldType, [string, string]>;
type RowCommand = Parameters<CommandRunner>[1];
type CellValue = Row["cells"][string];
type RowMove = {
  viewId: string;
  version: number;
  rowId: string;
  rowVersion: number;
  targetId?: string;
  placement: "before" | "after" | "start" | "end";
  group?: { from: string; to: string };
  subgroup?: { from: string; to: string };
};
// Where a dragged record would land in the view.
type RowDrop = {
  targetId?: string;
  placement: "before" | "after" | "end";
  groupKey?: string;
  // A group's header or cell: after its last record.
  zone?: string;
};
// The record a dragged one would land before or after, marked by a line.
type DropHint = { id: string; groupKey?: string; placement: "before" | "after" };
// The boxes of the records in the view during one drag (#777), measured
// once when it starts instead of all of them on every move. When the page
// or a box around the view scrolls (also near its edges, every frame) they
// all move alike: shifted by how far the view's own box moved, one read. A
// box inside the view that scrolls (a wide table sideways) has them
// measured again when next needed.
type Box = { left: number; top: number; right: number; bottom: number };
type RowBoxes = ReturnType<typeof rowBoxes>;
function rowBoxes(root: HTMLElement) {
  let rects: Map<HTMLElement, Box> | null = null;
  let origin = { left: 0, top: 0 };
  let moved = false;
  // A long table draws other rows as it scrolls (#1417): measured anew.
  let drawn = virtualDrawn();
  const measure = () => {
    drawn = virtualDrawn();
    const next = new Map<HTMLElement, Box>();
    for (const el of root.querySelectorAll<HTMLElement>("[data-row-id]")) {
      const r = el.getBoundingClientRect();
      next.set(el, { left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
    const o = root.getBoundingClientRect();
    origin = { left: o.left, top: o.top };
    moved = false;
    return (rects = next);
  };
  const current = (known: Map<HTMLElement, Box>) => {
    if (!moved) return known;
    moved = false;
    const o = root.getBoundingClientRect(),
      dx = o.left - origin.left,
      dy = o.top - origin.top;
    origin = { left: o.left, top: o.top };
    if (!dx && !dy) return known;
    const next = new Map<HTMLElement, Box>();
    for (const [el, r] of known) next.set(el, { left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy });
    return (rects = next);
  };
  return {
    measure,
    /** All records' boxes. */
    all: () => (rects && drawn === virtualDrawn() ? current(rects) : measure()),
    /** One record's box (read from the layout while the boxes are out of date). */
    of: (el: HTMLElement): Box => (rects && drawn === virtualDrawn() && current(rects).get(el)) || el.getBoundingClientRect(),
    /** Something scrolled (a scroll event's target). */
    scrolled(target: EventTarget | null) {
      if (target === document || (target instanceof Node && target !== root && target.contains(root))) moved = true;
      else rects = null;
    },
  };
}
// A record lifted with the keyboard (Space on its handle).
type KeyLift = {
  rowId: string;
  groupKey?: string;
  lists: { key?: string; label?: string; ids: string[] }[];
  from: KeyPosition;
  at: KeyPosition;
  across: boolean;
};
type SettingsPage = "root" | "layout" | "properties" | "filter" | "sort" | "group" | "date" | "more";
// i18n-table: 1 – [German, English] pairs
const viewTypeNames = {
  table: ["Tabelle", "Table"],
  board: ["Board", "Board"],
  calendar: ["Kalender", "Calendar"],
  gallery: ["Galerie", "Gallery"],
  list: ["Liste", "List"],
  timeline: ["Zeitleiste", "Timeline"],
  form: ["Formular", "Form"],
  chart: ["Diagramm", "Chart"],
  feed: ["Feed", "Feed"],
  sprint: ["Sprints", "Sprints"],
  study: ["Lernen", "Study"],
  checklist: ["Checkliste", "Checklist"],
  flowlet: ["Flowlet", "Flowlet"],
} satisfies Record<View["type"], [string, string]>;
// i18n-table: 1 – [German, English] pairs
const viewTypeHints = {
  table: ["Zeilen und Spalten", "Rows and columns"],
  board: ["Karten in Spalten, z. B. nach Status", "Cards in columns, e.g. by status"],
  calendar: ["Einträge an ihrem Datum", "Records on their date"],
  gallery: ["Karten mit Bildern", "Cards with pictures"],
  list: ["Kompakte Liste", "Compact list"],
  timeline: ["Balken über die Zeit", "Bars over time"],
  form: ["Fragen, die Einträge erstellen", "Questions that create records"],
  chart: ["Balken, Linien, Torten", "Bars, lines, pies"],
  feed: ["Einträge mit Inhalt untereinander", "Records with their content"],
  sprint: ["Backlog und Sprintplanung", "Backlog and sprint planning"],
  study: ["Karten mit Wiederholung in Abständen lernen", "Learn cards with spaced repetition"],
  checklist: ["Zum Abhaken, z. B. Einkauf oder Packliste", "To tick off, e.g. shopping or packing"],
  flowlet: ["Ein installiertes Flowlet zeigt die Einträge", "An installed Flowlet shows the records"],
} satisfies Record<View["type"], [string, string]>;
const gallerySources = ["none", "document", "record", "auto"] as const;
const computedTypes = [
  "id",
  "progress",
  "last_contact",
  "next_step",
  "time",
  "formula",
  "rollup",
  "created_at",
  "updated_at",
  "created_by",
  "updated_by",
];
// A view picked from More can land outside the visible strip. Keep it in
// view as the tools expand, without scrolling the document or pane.
function revealCurrentTab(tab: HTMLButtonElement | null) {
  const strip = tab?.parentElement;
  if (!tab || !strip) return;
  const observer = new ResizeObserver(() => {
    const bounds = strip.getBoundingClientRect();
    const button = tab.getBoundingClientRect();
    if (button.left < bounds.left || button.width > bounds.width) strip.scrollLeft += button.left - bounds.left;
    else if (button.right > bounds.right) strip.scrollLeft += button.right - bounds.right;
  });
  observer.observe(strip);
  return () => observer.disconnect();
}

function isViewType(name: string): name is View["type"] {
  return Object.hasOwn(viewTypeNames, name);
}

function isFieldType(name: string): name is FieldType {
  return Object.hasOwn(fieldNames, name);
}

function useCurrentRow(rowsRef: React.RefObject<Row[]>) {
  return useCallback((id: string | null) => rowsRef.current.find((row) => row.id === id), [rowsRef]);
}

function commandError(error: Parameters<typeof reportError>[0]) {
  return z.util.isObject(error) && isCellText(error.message) ? error.message : String(error);
}

function isWindowSummary(value: NonNullable<ReturnType<typeof useRowWindow>["summaries"]>[string] | undefined): value is ColumnSummary {
  return z.util.isObject(value) && columnCalculations.some((name) => name === value.calculation)
    && isCellNumber(value.errors) && (value.overflow === true || value.overflow === false);
}

const importedOptions = z.array(z.object({ id: z.string(), name: z.string(), options: z.array(z.string()) }));
const importSkipped = z.object({ duplicateInFile: z.number(), duplicateInDatabase: z.number(), noKey: z.number(), readOnly: z.number(), notAdded: z.number() });

function batchAnswer(result: Awaited<ReturnType<CommandRunner>>): BatchAnswer {
  if (!z.util.isObject(result)) return null;
  const { imported, newOptions, updated, unchanged, skipped } = result;
  const skippedRows = importSkipped.safeParse(skipped).data;
  return {
    imported: isCellNumber(imported) ? imported : undefined,
    newOptions: importedOptions.safeParse(newOptions).data,
    ...(isCellNumber(updated) && { updated }),
    ...(isCellNumber(unchanged) && { unchanged }),
    ...(skippedRows && { skipped: skippedRows }),
  };
}

function clearAfterSlide(el: HTMLElement, animation: ReturnType<typeof glide>) {
  const clear = () => el.classList.remove("row-sliding");
  if (animation) animation.finished.then(clear, clear).catch(reportError);
  else clear();
}

function watchRowRefresh(request: ReturnType<DatabaseViewProps["onRefresh"]>, refreshed: () => void, failed: (message: string) => void) {
  let active = true;
  request.then(() => {
    if (active) refreshed();
  }).catch((error) => {
    if (active) failed(error instanceof Error ? error.message : String(error));
  });
  return () => { active = false; };
}

function openHash(hash: string) {
  location.hash = hash;
}

// A small sketch of a table style for its card in "Tabellenstil" (#1347):
// a header, a group and two rows, drawn by CSS only (app/globals.css).
function TableStyleSketch({ style }: { style: "classic" | "minimal" }) {
  return (
    <span className={`table-style-sketch ${style}`}>
      <span className="tss-head" />
      <span className="tss-group" />
      <span className="tss-row" />
      <span className="tss-row" />
    </span>
  );
}
// Every view sets the record it sits in for its filter controls (#649); a
// view nested in another starts without one.
export default function DatabaseView(props: DatabaseViewProps) {
  // Times of date properties without their own format follow the clock
  // (#1276): the setting, the app's device clock.
  useClockVersion();
  return (
    <ThisRecordContext.Provider value={props.data.thisRecord ?? null}>
      <DatabaseViewBody {...props} />
    </ThisRecordContext.Provider>
  );
}
type DatabaseViewProps = Parameters<typeof DatabaseViewBody>[0];
function DatabaseViewBody({
  data,
  page,
  userId,
  onRefresh,
  members,
  pages,
  editable,
  viewEditable = editable,
  favoriteRows = [],
  allowFieldChanges = true,
  compact = false,
  searchRequest = 0,
  routeNavigation = false,
  personalTarget,
  mutate,
  onError,
  ai,
  record,
  onRecordView,
  onPageDrop,
  onFilesDrop,
  onFilesPick,
  onSortInbox,
  onRows,
  headTitle,
}: {
  // "Kompakter Kopf" (#1078, modules/database-model/compact-header.ts): the page's title, small,
  // at the start of the row with the view tabs and the toolbar, which wraps
  // where the row is too narrow. Only from the database opened as a page
  // (main frame and split view); without it the view looks as before.
  headTitle?: ReactNode;
  // Where a large database's records go that the view loads itself
  // (modules/databases/ui/row-window.ts); without it the page has all of them.
  onRows?: (update: RowsUpdate) => void;
  // The database is the person's capture inbox (#940): "Sortieren" opens
  // the sort view (modules/capture/ui/inbox-sort.tsx).
  onSortInbox?: () => void;
  // Dropped on the view's background (#905): a page from the sidebar (the
  // workspace asks before it moves it into the database), or files from the
  // device (each becomes a record). A drop on a record, a cell or a text
  // keeps what it did before.
  onPageDrop?: (pageId: string) => void;
  onFilesDrop?: (dropped: Dropped) => void;
  // Files picked with "Importieren" → "Dateien (je ein Eintrag)" (#931):
  // the same flow as files dropped, also where nothing can be dragged.
  onFilesPick?: (files: File[]) => void;
  // The open record as the workspace shows it (#231): the breadcrumb's last
  // segment and, as a page of its own ("full"), in place of the database's
  // title and actions. null once no record is open. Only with routeNavigation.
  onRecordView?: (view: { rowId: string; title: string; icon: string; full: boolean } | null) => void;
  // AI features of the person (bootstrap); without it no AI controls.
  ai?: AiStatus;
  // Only this record's dialog, on top of another view: a related record
  // opened from a relation cell (#192, modules/databases/ui/related-record.tsx).
  // Closing the dialog calls onClose; the views are not shown.
  record?: { id: string; onClose: () => void; onOpenInDatabase: (full?: boolean) => void };
  data: DatabaseData;
  page: Page;
  userId: string;
  onRefresh: Parameters<typeof useAiDatabaseStatus>[2];
  members: MemberProfile[];
  pages: Page[];
  editable: boolean;
  viewEditable?: boolean;
  favoriteRows?: { pageId: string; rowId: string; title: string }[];
  allowFieldChanges?: boolean;
  // A compact linked database (#852, modules/databases/ui/linked-database.tsx): no
  // view tabs and no toolbar; each new searchRequest opens the search field
  // on its own.
  compact?: boolean;
  searchRequest?: number;
  routeNavigation?: boolean;
  // Where this person's own filters are kept (#1347,
  // modules/databases/personal-filters-server.ts): the database, or the host of a linked
  // database. Without it none can be added.
  personalTarget?: { pageId: string; rowId?: string; blockId?: string };
  // `refresh: false` (where the caller supports it): no reload after this
  // change – the batches of a large import reload once at the end.
  mutate: (b: RowCommand, options?: { refresh?: boolean }) => Promise<CommandAnswer>;
  // Failures only; confirmations go to showToast().
  onError: (s: string) => void;
}) {
  const t = useT();
  const tagOptions = useTagOptions();
  const keyHints = useKeyboardHints();
  const stickyHead = useStickyTableHead();
  // Group headers and the footer stay in view while it scrolls sideways (#718).
  const scrollWidth = useTableScrollWidth();
  // The footer and the sideways scrollbar stay at the bottom while a long
  // table goes on below it (#1099).
  const stickyFoot = useStickyTableFoot();
  const tableRef = (el: HTMLTableElement | null) => {
    stickyHead(el);
    scrollWidth(el);
    stickyFoot(el);
  };
  // "Mit KI zusammenfassen" for the view's records or one record.
  const aiSummarize = useAiAvailability("summarize", page.id);
  // "Titel mit KI vorschlagen" (#805): the record whose popover is open, and
  // a title applied from it (the title field shows it at once).
  const aiTitles = useAiRoute("titles", page.id);
  const [titleSuggest, setTitleSuggest] = useState<string | null>(null);
  const [titleApplied, setTitleApplied] = useState(0);
  const aiBlockedHint = useAiBlockedHint();
  // Record backlinks, unlinked mentions and related pages (#191), each
  // turned off on its own (#1015).
  const discoveryPanels = useDiscoveryPanels();
  // View types of switched-off features are not offered (#378); views that
  // exist keep showing.
  const hiddenModules = useHiddenModules();
  // Comments hidden (#794): no record section, feed counts or feed field.
  const commentsShown = !hiddenModules.includes("comments");
  // "Seitenkommentare: über dem Text" (#1282): a record opened as a page shows its comments above its content.
  const commentsAbove = usePageCommentsPlace() === "above";
  const [aiSummary, setAiSummary] = useState<AiSummaryTarget | null>();
  // The server sends this database's rows once (as rows); relations to
  // itself and rollups read them from here.
  const related = useMemo(() => ({ ...data.related, [page.id]: data.rows }), [data.related, data.rows, page.id]);
  // The databases a relation can link, grouped by space (#520).
  const linkableDatabases = pages.filter((p) => p.kind === "database" && !p.deleted_at);
  const linkableGroups = useDatabaseGroups(linkableDatabases, { pages });
  // A compact view's search field (#852): open from a request until it folds.
  const [foldedSearch, setFoldedSearch] = useState(0);
  const compactSearch = !!searchRequest && searchRequest !== foldedSearch;
  const [viewId, setViewId] = useState((data.database.views.find((v) => v.default) || data.database.views[0]).id),
    [query, setQuery] = useState(""),
    // The one column the search looks in (#1171); "" every column.
    [searchIn, setSearchIn] = useState(""),
    // Raised by ⌘F / Ctrl+F: the search field opens and takes the focus.
    [searchFocus, setSearchFocus] = useState(0),
    // Large databases: rows are drawn in steps (see MoreRows).
    [rowSteps, setRowLimit] = useState(ROW_STEP),
    [groupLimits, setGroupLimits] = useState<Record<string, number>>({}),
    // "Ansicht konfigurieren": the section shown; every opening starts at "Allgemein".
    [viewSection, setViewSection] = useState<"general" | "date" | "columns" | null>(null),
    // The view settings panel (larger screens) and the page it shows.
    [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null),
    [filterOpen, setFilterOpen] = useState(false),
    // The view whose filter row the toolbar's icon showed, and its "+ Filter" panel.
    [filterRowView, setFilterRowView] = useState<string | null>(null),
    [filterPicker, setFilterPicker] = useState(false),
    [newField, setNewField] = useState(false),
    [newView, setNewView] = useState(false),
    [rowId, setLocalRowId] = useState<string | null>(record?.id ?? null),
    [fieldDraft, setFieldDraft] = useState<
      Field & { bidirectional?: boolean; inverseName?: string; fromRecord?: string }
    >({
      id: "",
      name: "",
      type: "text",
    }),
    // The options field as typed while it has the focus (#304): rebuilt
    // from the trimmed options on every key, a space after a word vanished
    // before the next word came.
    [optionsText, setOptionsText] = useState<string | null>(null),
    [viewName, setViewName] = useState(""),
    // The name typed in the "+" popover beside the view tabs.
    [addViewName, setAddViewName] = useState(""),
    [viewType, setViewType] = useState<View["type"]>("table"),
    // Occurrence of a repeating record opened from the calendar.
    [occurrence, setOccurrence] = useState<{
      rowId: string;
      date: string;
      // The calendar's zone, which the date is a day in.
      zone?: string;
    } | null>(null);
  // Everything in the view is dragged with pointer events
  // (modules/ui/ui/pointer-drag.ts, #100): rows, cards, columns, view tabs. A
  // click or tap without movement still opens the record or the position
  // dialog. Board cards also open a gap where they land (board-card-drag.ts).
  const startDrag = usePointerDrag();
  const cardDrag = useRef<BoardCardDrag | null>(null),
    // A dropped card waits in its gap until the re-render with the move.
    cardLanding = useRef<{ drag: BoardCardDrag; rows: Row[] } | null>(null);
  // The group headers and cells a record can be dropped on (after their
  // last record), filled while rendering.
  const zones = new Map<string, DatabaseGroup>();
  const rowZones = useRef(new Map<string, DatabaseGroup>());
  // What is being dragged over the view's background (#905).
  const [backgroundDrop, setBackgroundDrop] = useState<"page" | "files" | null>(null);
  // Records, cells, texts and dialogs keep their own drops.
  const ownDrop = (target: EventTarget | null, files: boolean) =>
    target instanceof Element &&
    !!target.closest(
      files
        ? "[data-row-id], td, .ProseMirror, input, textarea, [contenteditable=true], .modal, .side-panel, [role=dialog]"
        : ".ProseMirror, input, textarea, [contenteditable=true], .modal, .side-panel, [role=dialog]",
    );
  const dropKind = (e: React.DragEvent) => {
    if (!editable || record) return null;
    const types = e.dataTransfer.types;
    if (onPageDrop && types.includes("application/x-flowplan-page")) return ownDrop(e.target, false) ? null : "page";
    if (onFilesDrop && carriesFiles(types)) return ownDrop(e.target, true) ? null : "files";
    return null;
  };
  const [zoneHint, setZoneHint] = useState<string | null>(null),
    [fieldDrop, setFieldDrop] = useState<string | null>(null),
    [keyLift, setKeyLift] = useState<KeyLift | null>(null);
  // A record just created opens with its title ready for typing.
  const [freshRowId, setFreshRowId] = useState<string | null>(null);
  // The address asks for the record as a page of its own (#231, "&full=1").
  const [fullFromUrl, setFullFromUrl] = useState(false);
  // The record last opened: its row or card takes the focus back after closing.
  const lastOpened = useRef<string | null>(null);
  // `as`: opened as chosen in the right-click menu or the record's head (#859).
  // `replace`: the record before or after it (#1200) takes the open one's
  // entry in the history instead of adding a step.
  function setRowId(id: string | null, occurrence?: string, zone?: string, as?: RecordOpenMode, replace?: boolean) {
    if (id) lastOpened.current = id;
    setRecordOpenAs(id ? (as ?? (rowId ? recordOpenAs : null)) : null);
    const mode = as ? modeOnScreen(as) : openMode;
    // A record opened from a record shown as a page stays a page (#231).
    const full = !!id && !phoneLayout && routeNavigation && !record && (mode === "full" || (!as && pageRecord));
    setOccurrence(id && occurrence ? { rowId: id, date: occurrence, zone } : null);
    setLocalRowId(id);
    setFullFromUrl(full);
    if (routeNavigation) {
      const hash = pageLocationHash({
        pageId: page.id,
        rowId: id || undefined,
        full,
      });
      ownHash.current = hash;
      // Closing goes back to the database it was opened from – no step of
      // its own in the history; opened by a link from elsewhere, the
      // database is a new step (modules/settings-kit/history-nav.ts).
      if (id && replace) replaceHash(hash);
      else if (id) openPlace(hash);
      else leaveTo(hash);
    }
  }
  // Board and gallery cards open their record as a dialog, which fades and
  // scales in like every dialog (#260: nothing flies from the card).
  // On a phone a record opened from elsewhere (My tasks, a link, the
  // search) closes to there; its database is a tap away at its top.
  function closeRecord() {
    if (phoneRecord && backStep) return goToStep(backStep);
    setRowId(null);
  }
  // "In der Mitte / Daneben / Ganz öffnen" (#859): a record as chosen.
  // "Ganz" where the database is not the page itself (a linked database, a
  // frame beside, a page in the middle): the database's page with the
  // record as its page, as "Als Seite öffnen" does.
  function openRecordAs(id: string, mode: RecordOpenMode) {
    if (mode === "full" && !phoneLayout && (!routeNavigation || record)) {
      setLocalRowId(null);
      openHash(pageLocationHash({ pageId: page.id, rowId: id, full: true }));
      return;
    }
    setRowId(id, undefined, undefined, mode);
  }
  const { fields, views } = data.database;
  const boardRef = useRef<HTMLDivElement | null>(null);
  const ownHash = useRef("");
  // A link to a view (#340, "&view=<id>", with "&study=1" its focus mode):
  // the view opens, a study view starts its session (DatabaseStudy). The
  // view then leaves the address, so a reload does not start it again.
  const [studyRequest, setStudyRequest] = useState<string | null>(null);
  const [fieldVersion, setFieldVersion] = useState(data.database.version),
    [fieldError, setFieldError] = useState("");
  // "&properties=1" (#853, from a page's "+ Eigenschaft"): the dialog for a
  // new property where properties may be changed, else the view's settings
  // with the list of properties. The parameter then leaves the address.
  // The view settings: a docked panel, on phones the dialog.
  const canSetDefault = viewEditable && data.database.views.length > 1;
  function openViewSettings(page: SettingsPage = "root") {
    if (phoneLayout) setViewSection(page === "properties" ? "columns" : page === "date" ? "date" : "general");
    else setSettingsPage(page);
  }
  function closeViewSettings() {
    setViewSection(null);
    setSettingsPage(null);
  }
  function openProperties() {
    if (editable && allowFieldChanges) {
      setFieldVersion(data.database.version);
      setFieldError("");
      setFieldDraft({ id: crypto.randomUUID(), name: "", type: "text" });
      setNewField(true);
    } else openViewSettings("properties");
  }
  const readLocation = useEffectEvent(() => {
    const target = parsePageLocation(location.hash);
    if (target?.pageId === page.id && target.properties) {
      window.history.replaceState(null, "", `${location.pathname}${location.search}${pageLocationHash({ pageId: page.id })}`);
      openProperties();
    }
    if (target?.pageId === page.id && target.viewId) {
      const wanted = views.find((v) => v.id === target.viewId);
      const shown = wanted || (target.study ? views.find((v) => v.type === "study") : undefined);
      if (shown) setViewId(shown.id);
      if (wanted?.type === "study" && target.study) setStudyRequest(wanted.id);
      if (!wanted)
        showToast({ text: t("Diese Ansicht gibt es nicht mehr – die Datenbank ist geöffnet.", "This view no longer exists – the database is open.") });
      window.history.replaceState(null, "", `${location.pathname}${location.search}${pageLocationHash({ pageId: page.id })}`);
    }
    const rowId = target?.pageId === page.id ? target.rowId || null : null;
    setLocalRowId(rowId);
    setFullFromUrl(!!rowId && !!target?.full);
    // Arriving by a link to a record: its card or row in the view flashes
    // briefly where it is visible, for orientation behind the record.
    if (rowId && location.hash !== ownHash.current)
      requestAnimationFrame(() => {
        const el = boardRef.current?.querySelector(`[data-row-id="${CSS.escape(rowId)}"]`);
        const box = el?.getBoundingClientRect();
        if (box && box.bottom > 0 && box.top < window.innerHeight) flash(el);
      });
    ownHash.current = "";
  });
  const [editingCell, setEditingCell] = useState<{
    rowId: string;
    fieldId: string;
    groupKey?: string;
  } | null>(null);
  // A click opened the cell being edited: further clicks of the same
  // double-click land on its editor and are ignored (see tableRow).
  const cellOpenedByClick = useRef(false);
  const [selection, setSelection] = useState<Map<string, number>>(new Map());
  // Right-click on records, and copying or moving them elsewhere.
  // `occurrence`: opened on a repeating entry's later date in a calendar.
  // `cellsOf`: opened on a table row (its group, if grouped) – "Edit property" opens its cells.
  const [recordMenu, setRecordMenu] = useState<{ x: number; y: number; rowIds: string[]; occurrence?: boolean; cellsOf?: { groupKey?: string } } | null>(null);
  // "Edit icon" from a record's menu: the record whose icon is chosen.
  const [menuIconRow, setMenuIconRow] = useState<string | null>(null);
  // "Termin bearbeiten …" in a calendar's record menu: the calendar opens
  // that record's date dialog. "Kalender abonnieren …" in a view's menu.
  const [editDateRequest, setEditDateRequest] = useState<{ rowId: string }>();
  const [subscribeView, setSubscribeView] = useState<string | null>(null);
  const subscribeShown = useCalendarSubscribeShown();
  // The board or gallery card whose title is edited in place.
  // The card or list item being renamed: its record and group (a record
  // shown in two groups has one field open, not two fighting for focus).
  const [renamingCard, setRenamingCard] = useState<string | null>(null);
  const renameKey = (r: Row, groupKey?: string) => `${groupKey ?? ""}\u0000${r.id}`;
  // View tabs: right-click menu, renaming in place, reordering by dragging.
  // On phones the menu is a bottom sheet (`sheet`), opened from the view
  // chips or by a long press on a tab.
  const [viewMenu, setViewMenu] = useState<{ x: number; y: number; id: string; sheet?: boolean } | null>(null);
  // A table column's header menu (#796).
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  // The menu of an option's chip (right-click): its colour (#242).
  const [optionMenu, setOptionMenu] = useState<{ x: number; y: number; field: string; option: string } | null>(null);
  const [renamingView, setRenamingView] = useState<string | null>(null);
  const [draggedView, setDraggedView] = useState<string | null>(null);
  const [viewDrop, setViewDrop] = useState<{ id: string; after: boolean } | null>(null);
  const [transfer, setTransfer] = useState<{ rowIds: string[]; mode: "copy" | "move" } | null>(null);
  // "Turn into page": the record whose dialog is open.
  const [toPage, setToPage] = useState<string | null>(null);
  // A record's QR code, and the label sheet: the given records (a
  // selection), or the view's when none are given (#448).
  const [recordQr, setRecordQr] = useState<{ id: string; title: string } | null>(null);
  const [qrLabels, setQrLabels] = useState<{ rowIds: string[] | null } | null>(null);
  const [serialMail, setSerialMail] = useState(false);
  const [linkDialog, setLinkDialog] = useState(false);
  const [pdfTemplates, setPdfTemplates] = useState(false);
  // "Vorlage anwenden" on an existing record (modules/databases/ui/apply-template.tsx);
  // a template opened for editing (its draft record and the template).
  const [applyTo, setApplyTo] = useState<string | null>(null);
  const [templateDraft, setTemplateDraft] = useState<{ rowId: string; templateId: string } | null>(null);
  const [documentRevision, setDocumentRevision] = useState(0);
  const [bulk, setBulk] = useState<"update" | "delete" | null>(null),
    [bulkField, setBulkField] = useState(""),
    [bulkValue, setBulkValue] = useState<CellValue>(undefined),
    [bulkBusy, setBulkBusy] = useState(false);
  // Flowlets made for database views (#1318), once they can be chosen.
  const [addViewMenu, setAddViewMenu] = useState(false);
  const flowletBlocks = useSurfaceBlocks(page.id, "database", newView || addViewMenu || !!viewSection || !!settingsPage);
  const [newFlowlet, setNewFlowlet] = useState<SurfaceBlock | undefined>();
  // AI in this database: may the person use it here, the queue, fresh cells.
  // From the props or, e.g. for linked databases, from the workspace's AI context.
  const contextAi = useAi().status;
  ai = ai ?? contextAi ?? undefined;
  const canAi = aiUsable(ai, "database") && aiPageReadable(ai, page.id);
  const hasAiFields = data.database.fields.some((f) => f.ai);
  const [aiFill, setAiFill] = useState(false),
    [aiWatch, setAiWatch] = useState(false);
  const aiStatus = useAiDatabaseStatus(page.id, hasAiFields || aiWatch, onRefresh);
  // "Links prüfen" of a bookmarks database (#1176): the records the view shows.
  const linkCheck = useLinkCheck(page.id, () => {
    onRefresh().catch(reportError);
  });
  const aiQueued = (queued: number, skipped = 0) => {
    setAiWatch(true);
    aiStatus.watch();
    showToast({
      text: skipped
        ? t(`${queued} Werte werden von der KI berechnet, ${skipped} übersprungen (schon ausgefüllt, schreibgeschützt oder für die KI gesperrt).`, `${queued} values are being computed by the AI, ${skipped} skipped (already filled, read-only or closed to the AI).`)
        : t(`${queued} Werte werden von der KI berechnet.`, `${queued} values are being computed by the AI.`),
    });
  };
  const [resize, setResize] = useState<{
    id: string;
    startX: number;
    startWidth: number;
    width: number;
  } | null>(null);
  const [manageTemplates, setManageTemplates] = useState(false);
  const [readerCollapsed, setReaderCollapsed] = useState<
    Record<string, boolean>
  >({});
  const [schemaBusy, setSchemaBusy] = useState(false);
  // The calculation menu under a footer cell (anchored, no dialog).
  const [calculationMenu, setCalculationMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  // The property types popover: under the header's "+", or beside a column
  // ("Insert left / right").
  const [propertyPicker, setPropertyPicker] = useState<{ x: number; y: number; at?: { id: string; side: "left" | "right" } } | null>(null);
  // Renamed or merged options waiting for "take the records along?".
  const [optionConfirm, setOptionConfirm] = useState<OptionRename[] | null>(null);
  const fieldForm = useRef<HTMLFormElement>(null),
    carryRenames = useRef<boolean | undefined>(undefined);
  // Saves the property again with the panel's answer.
  function answerRenames(carry: boolean) {
    carryRenames.current = carry;
    fieldForm.current?.requestSubmit();
  }
  // The linked database changed while the property dialog is open.
  const [targetChanges, setTargetChanges] = useState(0);
  const [relationTarget, setRelationTarget] = useState<{
    id: string;
    version?: number;
    fields?: Field[];
    error?: string;
  }>();
  const [orderBusy, setOrderBusy] = useState(false),
    orderPending = useRef(false),
    orderSaving = useRef<Promise<void> | null>(null);
  const [moveDialog, setMoveDialog] = useState<{
    id: string;
    groupKey?: string;
  } | null>(null);
  const [moveTarget, setMoveTarget] = useState(""),
    [movePlacement, setMovePlacement] = useState<"before" | "after">("before");
  const [sortMove, setSortMove] = useState<RowMove | null>(null);
  const [groupDrop, setGroupDrop] = useState<string | null>(null);
  const [reminderBusy, setReminderBusy] = useState(false);
  // Record pages open as the view says (else as the database layout says);
  // "Als Seite öffnen" widens the open record to a page until it closes.
  const recordLayout = data.database.recordLayout || defaultRecordLayout;
  // What a new record is called: a task in a task list (modules/workspaces/seed.ts), a
  // document where records open as a page (notes), otherwise an entry.
  const newRecordTitle = recordLayout.card === "contact"
    ? t("Neuer Kontakt", "New contact")
    : data.database.fields.some((f) => f.id === "status")
    ? t("Neue Aufgabe", "New task")
    : recordLayout.open === "full"
      ? t("Neues Dokument", "New document")
      : t("Neuer Eintrag", "New entry");
  const [showEmpty, setShowEmpty] = useState(false),
    // The recurrence or repeating task added from the date's panel (#521):
    // its row shows for this record, `open` with its controls opened.
    [addedExtras, setAddedExtras] = useState<{ rowId: string; recurrence?: boolean; repeat?: boolean; open?: "recurrence" | "repeat" } | null>(null),
    [layoutOpen, setLayoutOpen] = useState(false),
    [accessOpen, setAccessOpen] = useState(false);
  // The record's Share menu (#231): links and publishing of this record only.
  const [shareRecord, setShareRecord] = useState<{ id: string; title: string } | null>(null);
  // Records open for reading as the person switched them on this device
  // (same list as pages, by record id), else as the database's space or the
  // personal setting says (#938, modules/shared/page-mode.ts); records as full pages
  // across the whole width (issue #25).
  const recordModeOf = useOpenMode();
  const rowReading = (row: { id: string }) => recordModeOf({ id: row.id, spaceId: page.space_id }) === "read";
  const [recordWide, setRecordWide] = useState(() => {
    try {
      return localStorage.getItem("flowplan-record-wide") === "1";
    } catch {
      return false;
    }
  }),
    [markdownFiles, setMarkdownFiles] = useState<File[] | null>(null),
    [sheetFile, setSheetFile] = useState<File | null>(null),
    [importing, setImporting] = useState<{ rows: Record<string, string>[]; columns: string[]; truncated?: boolean } | null>(null);
  const toggleRecordReading = (row: { id: string }) =>
    setPageModeOverride(row.id, rowReading(row) ? "edit" : "read");
  const toggleRecordWide = () => {
    setRecordWide(!recordWide);
    try {
      if (recordWide) localStorage.removeItem("flowplan-record-wide");
      else localStorage.setItem("flowplan-record-wide", "1");
    } catch (error) {
      reportError(error, { toast: true });
    }
  };
  // "Seiten in voller Breite anzeigen" (#257): every record as a page at
  // full width for this person; the switch then shows as on and locked.
  const allWide = useFullWidthPages();
  const recordFullWidth = recordWide || allWide;
  const [rowIconPicker, setRowIconPicker] = useState(false),
    [rowCoverPicker, setRowCoverPicker] = useState(false);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  // Whether a record is dragged by its handle right now: the FLIP census
  // below waits until it is dropped (#777).
  const rowDragging = useRef(false);
  // Moved records glide to their new place (see the FLIP effect below).
  const cardPositions = useRef(new Map<string, { x: number; y: number }>()),
    cardWidth = useRef(0),
    cardView = useRef(""),
    // virtualDrawn() at the last census: a long table drew other rows since.
    cardDrawn = useRef(0),
    lastMove = useRef(0),
    lastMovedId = useRef<string | null>(null);
  const [orderStatus, setOrderStatus] = useState("");
  const importRef = useRef<HTMLInputElement>(null);
  // The picker behind Import ▸ "Dateien (je ein Eintrag)" in the "…" menu.
  const importFilesRef = useRef<HTMLInputElement>(null);
  // The dialog of the "…" menu that the toolbar's automations icon and the view settings open too.
  const [toolsPanel, setToolsPanel] = useState<ToolPanel | null>(null);
  // A CSV for the import (the Import button, or a file the import
  // assistant handed over with a new database, modules/import-export/ui/pending-
  // database-import.ts): read here, mapped and imported in batches.
  async function readCsvImport(f: File) {
    // Up to IMPORT_MAX_ROWS records (modules/databases/import-batches.ts): they go
    // to the server in batches.
    const mb = Math.round(IMPORT_MAX_FILE_BYTES / 1024 / 1024);
    if (f.size > IMPORT_MAX_FILE_BYTES) {
      onError(t(`Die CSV-Datei ist zu groß (höchstens ${mb} MB).`, `The CSV file is too large (at most ${mb} MB).`));
      return;
    }
    const result = parseCsvFile(await f.text());
    if (result.unreadable) {
      onError(t("CSV konnte nicht gelesen werden.", "The CSV could not be read."));
      return;
    }
    if (result.rows.length > IMPORT_MAX_ROWS) {
      const [rows, max] = [result.rows.length.toLocaleString(LOCALE_TAG), IMPORT_MAX_ROWS.toLocaleString(LOCALE_TAG)];
      onError(
        t(
          `Die CSV-Datei hat ${rows} Datensätze; ein Import nimmt höchstens ${max}. Teile die Datei auf.`,
          `The CSV file has ${rows} records; one import takes at most ${max}. Split the file.`,
        ),
      );
      return;
    }
    setImporting(result);
  }
  const importPage = useRef<string | null>(null);
  const readPendingCsv = useEffectEvent((pageId: string) => {
    if (importPage.current === pageId) return;
    importPage.current = pageId;
    const handed = takeDatabaseImport(pageId);
    if (handed) readCsvImport(handed).catch(reportError);
  });
  useSubscription(() => {
    const followHash = () => readLocation();
    if (routeNavigation) {
      followHash();
      window.addEventListener("hashchange", followHash);
    }
    readPendingCsv(page.id);
    return () => {
      if (routeNavigation) window.removeEventListener("hashchange", followHash);
    };
  }, [routeNavigation, page.id]);
  const view = views.find((v) => v.id === viewId) || views[0];
  const orderedFields = useMemo(() => {
    const order = view.fieldOrder || fields.map((f) => f.id);
    return [...fields].sort((a, b) =>
      (order.includes(a.id) ? order.indexOf(a.id) : 999) -
      (order.includes(b.id) ? order.indexOf(b.id) : 999),
    );
  }, [fields, view.fieldOrder]);
  // The title stays shown (#710), also in views stored with it hidden.
  const hiddenFields = useMemo(() => viewHiddenFields(view, fields), [view, fields]);
  const shownFields = orderedFields.filter((f) => !hiddenFields.includes(f.id));
  // A table's frozen columns (#1172, modules/databases/frozen-columns.ts): first, in order.
  const frozenColumns = view.type === "table" ? frozenIds(view, shownFields.map((f) => f.id)) : [];
  const visibleFields = frozenFirst(shownFields, frozenColumns);
  // How records open: as chosen in the right-click menu ("In der Mitte /
  // Daneben / Ganz öffnen", #859) or in the open record's head, until it
  // closes; else the person's "Seiten öffnen" (modules/database-model/page-open-pref.ts) – its
  // default leaves the view's (or the database's) choice.
  const pageOpenChoice = usePageOpen();
  const [recordOpenAs, setRecordOpenAs] = useState<RecordOpenMode | null>(null);
  // Closed by any way (Back, a link): the choice goes with it.
  if (recordOpenAs && !rowId) setRecordOpenAs(null);
  const viewSettingsSections: SettingsSectionItem<"general" | "date" | "columns">[] = [
    { id: "general", label: t("Allgemein", "General"), icon: GearSix },
    { id: "date", label: t("Datum", "Date"), icon: CalendarBlank },
    { id: "columns", label: t("Spalten", "Columns"), icon: Columns },
  ];
  // On a phone a record opens the same way from every view and every link:
  // across the whole screen, whatever is chosen for wider windows.
  const phoneLayout = useMedia(PHONE_MEDIA);
  const viewRecordMode = recordOpenAs ?? recordOpenFor(pageOpenChoice, viewRecordOpenMode(view, recordLayout));
  // "Zellen umbrechen" (#638): the table's cells show their whole content
  // (app/globals.css .wrap-cells caps each at ten lines).
  const wrapCells = view.type === "table" && !!view.wrapCells;
  // "Inhaltshinweis anzeigen" (#1096, on unless turned off): the table's
  // title cell marks records with content, its tooltip the start of the
  // record's preview (modules/databases/record-previews.ts) – no document is read for it.
  const contentMarks = view.type === "table" && view.contentMark !== false;
  const contentTip = (r: Row) => (contentMarks ? recordContentTip(r.preview, t("Hat Inhalt", "Has content")) : "");
  // "Zeiterfassung-Knopf zeigen" (#963, modules/ui/ui/row-timer.tsx): ▶️/⏹️
  // on every record for the view's time property.
  const timerField = viewTimerField(view, fields);
  const timeFields = fields.filter((f) => f.type === "time");
  const runningTimer = useRunningTimer(!!timerField, data);
  // A list's title width (#932, modules/databases/ui/list-title-width.tsx): saved
  // with the view, or the one being dragged; unset is automatic.
  const [groupChipOpen, setGroupChipOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const [listTitleDrag, setListTitleDrag] = useState<number | null>(null);
  const listTitleWidth = view.type === "list" ? (listTitleDrag ?? view.listTitleWidth) : undefined;
  useListTitleLayout(listRef, listTitleWidth, view.type === "list");
  // A board with nothing to group by (#933, modules/databases/board-group-source.ts):
  // its hint opens the Group page of the view settings (on phones the Group chip).
  // The phone's filter sheet or the filter row opened by a column's menu,
  // with a condition on that property; the phone's seed holds for the view
  // it was made in, until the sheet closes.
  const [phoneFilterSeed, setPhoneFilterSeed] = useState<{ view: string; field: string } | null>(null);
  // The seed is used once, when the row starts; `filterRowMount` restarts the
  // row for each column menu's "Filter" and stays as it is afterwards.
  const [filterRowSeed, setFilterRowSeed] = useState<{ view: string; field: string } | null>(null);
  const [filterRowMount, setFilterRowMount] = useState(0);
  const clearFilterRowSeed = useCallback(() => setFilterRowSeed(null), []);
  // Where no filter row or sheet takes the condition: the column the full
  // editor opens with a new condition on (#1793), until it closes.
  const [filterStart, setFilterStart] = useState<string>();
  // "Seitenleiste" beside the view (#392): the view narrows, the panel
  // takes the right column. Too narrow for that: a page of its own (a
  // dialog across the window where the database is not the page itself).
  // A side peek docks beside the view (nothing dimmed, the rows stay usable)
  // unless the view chose "Over".
  const docksIn = (mode: RecordOpenMode) => mode === "side" && recordDocks(view.type, view.sidePanel ?? "beside");
  const docking = docksIn(viewRecordMode);
  const dockRoom = useRecordDock();
  const modeOnScreen = (mode: RecordOpenMode): RecordOpenMode => (docksIn(mode) && !dockRoom ? "full" : mode);
  const openMode: RecordOpenMode = phoneLayout ? "center" : modeOnScreen(viewRecordMode);
  // The open record as a page of its own in the main area (#231): asked
  // for by the address or by the view's setting "Ganze Seite" – only for
  // the database opened as the page itself. Elsewhere (a linked database,
  // a related record on top) "Ganze Seite" stays a dialog across the window.
  const pageRecord = !phoneLayout && routeNavigation && !record && !!rowId && (fullFromUrl || openMode === "full") && data.rows.some((r) => r.id === rowId);
  const recordMode: RecordOpenMode = pageRecord ? "full" : openMode;
  const docked = !phoneLayout && docking && dockRoom && !record && !pageRecord && !!rowId;
  // The properties in a column right of the text (#1070): as the record
  // layout says, never on phones or in the side panel; the record's width
  // decides the rest (watchRecordWidth, app/globals.css).
  const [sideFolded, setSideFolded] = useSideColumnFolded(page.id);
  // The frozen columns (the first one unless the view chose others, #1172)
  // and the selection cell before them stay in place while the table scrolls
  // sideways, each right of the ones before it, next to the selection column
  // (wider on touch screens: --selection-column). On phones the selection
  // column scrolls away, the first frozen column is at most about 40 % of the
  // table wide (modules/databases/pinned-column.ts, #98) and further ones scroll
  // (.sticky-col-more, app/globals.css). Where each sticks is a custom
  // property (--sticky-left), not `left` itself: on phones the further ones
  // are positioned without an offset (a stuck header moved them sideways).
  const frozenCount = frozenColumns.length;
  const stickyCell = (field: Field, index: number): { className: string; style: (CSSProperties & { "--sticky-left": string }) | undefined } =>
    index < frozenCount
      ? {
          className: `sticky-col ${index ? "sticky-col-more" : "sticky-col-lead"}${index === frozenCount - 1 ? " sticky-col-end" : ""}`,
          style: { "--sticky-left": stickyLeft(frozenLefts[index]) },
        }
      : { className: "", style: undefined };
  const formulaFields = fields.some((f) => f.id === fieldDraft.id)
    ? fields.map((f) => (f.id === fieldDraft.id ? fieldDraft : f))
    : [...fields, fieldDraft];
  const formulaProblem =
    fieldDraft.type === "formula"
      ? validateFormula(
          fieldDraft.formula || "",
          formulaFields.flatMap((f) => [f.id, f.name]),
        )
      : null;
  const formulaTooLong =
    fieldDraft.type === "formula" &&
    rewriteFormulaReferences(fieldDraft.formula || "", formulaFields, "store")
      .length > FORMULA_MAX_LENGTH;
  // The search as applied to the records: after a pause in typing in a
  // large database (modules/databases/ui/use-applied-search.ts).
  // A paged database (#383) searches on the server: also after a pause.
  const appliedQuery = useAppliedSearch(query, data.rowsPaged ? Number.MAX_SAFE_INTEGER : data.rows.length);
  // The column searched while it is still a property of the database.
  const searchField = fields.some((f) => f.id === searchIn) ? searchIn : "";
  // Computed cells, search texts and sort ranks kept between searches
  // (modules/database-model/database.ts QueryCache).
  const [queryCache] = useState(createQueryCache);
  const filterKey = JSON.stringify(effectiveFilterGroup(view));
  const [selectionFor, setSelectionFor] = useState({ view: view.id, appliedQuery, searchField, filterKey });
  if (selectionFor.view !== view.id || selectionFor.appliedQuery !== appliedQuery || selectionFor.searchField !== searchField || selectionFor.filterKey !== filterKey) {
    setSelectionFor({ view: view.id, appliedQuery, searchField, filterKey });
    setSelection(new Map());
  }
  // The next placeholder of this database has the shape of this view.
  useLayoutSync(() => {
    const pageId = boardRef.current?.dataset.databasePage;
    if (pageId === page.id) rememberViewType(pageId, view.type);
  }, [page.id, view.type]);
  const activeFilterCount = filterCount(effectiveFilterGroup(view));
  // In a window, "select all" may hold records not loaded: as id and version.
  const selectionRows = data.rowsPaged
    ? (() => {
        const byId = new Map(data.rows.map((r) => [r.id, r]));
        return [...selection].map(([rid, version]) => byId.get(rid) ?? { id: rid, version, cells: {} });
      })()
    : data.rows.filter((r) => selection.has(r.id));
  // Bulk actions run all or nothing on the server, up to ROWS_BULK_MAX
  // records (#675): above it they are disabled instead of failing.
  const tooManyRows = selectionRows.length > ROWS_BULK_MAX;
  function selectRow(row: Row, enabled: boolean) {
    setSelection((previous) => {
      const next = new Map(previous);
      if (enabled) next.set(row.id, row.version);
      else next.delete(row.id);
      return next;
    });
  }
  function columnWidth(field: Field) {
    return resize?.id === field.id
      ? resize.width
      : view.columnWidths?.[field.id] ||
          // A date column as wide as its format needs (#523).
          defaultColumnWidth(field, field.id === fields[0].id);
  }
  const frozenLefts = pinnedColumnLefts(visibleFields.slice(0, frozenCount).map(columnWidth), editable);
  // "Spalte fixieren / Fixierung lösen" (#1172): stored with the order the
  // table then shows.
  function freezeColumn(id: string) {
    updateView(toggleFrozen(view, id, shownFields.map((f) => f.id), orderedFields.map((f) => f.id))).catch(reportError);
  }
  // The property types a menu or popover offers, in the order of the type
  // picker; `current` is the property whose type is being changed (the
  // title keeps a type it can type or derive from, #463).
  function propertyTypes(current?: Field) {
    const order = ["text", "number", "select", "multiselect", "date", "person", "files", "checkbox", "url", "phone", "email", "relation", "rollup", "formula", "id", "created_at", "updated_at", "created_by", "updated_by", "checklist", "progress", "time", "sprint", "aliases"];
    const automatic = ["created_at", "updated_at", "created_by", "updated_by"];
    return Object.keys(fieldNames)
      .filter(isFieldType)
      .filter((k) => k === current?.type || (k !== "sla" && moduleShownIn(hiddenModules, FIELD_MODULE[k])))
      .sort((a, b) => (order.includes(a) ? order.indexOf(a) : 99) - (order.includes(b) ? order.indexOf(b) : 99))
      .map((k) => ({
        type: k,
        label: t(...fieldNames[k]),
        group: automatic.includes(k) ? ("automatic" as const) : ["checklist", "progress", "time", "sprint", "aliases"].includes(k) ? ("other" as const) : ("common" as const),
        // One aliases property per database; the title stays a property one can type or derive, not an ID (#463).
        disabled:
          (k === "aliases" && fields.some((f) => f.type === "aliases" && f.id !== current?.id)) ||
          (computedTypes.includes(k) && k !== "formula" && k !== "rollup" && k !== fields[0]?.type && (!current ? !fields.length : fields[0]?.id === current.id)),
      }));
  }
  // Types that need settings before they work (what they point at, a
  // formula, a prefix): the dialog opens with them chosen.
  const needsSetup = (type: string) => ["relation", "rollup", "formula", "id"].includes(type);
  const typeReset = (f: Field, type: FieldType): Field => ({
    ...f,
    type,
    parent: undefined,
    ai: undefined,
    // Another type starts without a default (#411).
    defaultValue: type === f.type ? f.defaultValue : undefined,
    // "Link" is a format of formulas only (#1047).
    ...(f.format === LINK_FORMAT && type !== "formula" && { format: undefined }),
    // "Als Symbol" belongs to the type it was chosen for (#1079).
    linkDisplay: undefined,
    ...(type === "id" && !f.prefix && { prefix: suggestedPrefix(page.title) }),
  });
  // "Change type" of a column's menu: applied at once; asked first when
  // records hold values in it; a type with settings opens the dialog.
  async function changeFieldType(f: Field, type: string) {
    if (!isFieldType(type) || type === f.type || !editable || !allowFieldChanges || schemaBusy) return;
    const next = typeReset(f, type);
    if (needsSetup(type)) {
      setFieldDraft({ ...next, ...(!!next.formula && { formula: rewriteFormulaReferences(next.formula, fields, "display") }) });
      setFieldVersion(data.database.version);
      setFieldError("");
      setNewField(true);
      return;
    }
    // A large database (#383) has only some records here: asked always.
    const filled = !!data.rowsPaged || data.rows.some((r) => !isEmptyValue(r.cells[f.id]));
    const to = t(...fieldNames[type]);
    if (filled && !(await confirmDanger(t(`Typ von „${f.name}“ in „${to}“ ändern? Werte, die nicht passen, können verloren gehen.`, `Change the type of “${f.name}” to “${to}”? Values that do not fit may be lost.`), t("Typ ändern", "Change type")))) return;
    await updateSchema(fields.map((x) => (x.id === f.id ? next : x)));
  }
  // A column's names must differ, however they are typed: "Status 2".
  function freeFieldName(base: string) {
    const taken = new Set(fields.map((f) => f.name.trim().toLowerCase()));
    let name = base.slice(0, 100);
    for (let n = 2; taken.has(name.trim().toLowerCase()); n++) name = `${base.slice(0, 94)} ${n}`;
    return name;
  }
  // The view's column order with `id` placed beside `beside`.
  function orderBeside(id: string, beside: string, side: "left" | "right") {
    const order = orderedFields.map((f) => f.id).filter((x) => x !== id);
    order.splice(order.indexOf(beside) + (side === "right" ? 1 : 0), 0, id);
    return data.database.views.map((v) => (v.id === view.id ? { ...v, fieldOrder: order } : v));
  }
  // A property added from the type popover: named as typed or after the
  // type, beside a column where "Insert left / right" asked for it.
  async function addProperty(type: string, name: string, at?: { id: string; side: "left" | "right" }) {
    if (!isFieldType(type) || !editable || !allowFieldChanges || schemaBusy) return;
    const draft: Field = { id: crypto.randomUUID(), name: freeFieldName(name || t(...fieldNames[type])), type, ...(type === "id" && { prefix: suggestedPrefix(page.title) }) };
    if (needsSetup(type)) {
      setFieldDraft(draft);
      setFieldVersion(data.database.version);
      setFieldError("");
      setNewField(true);
      return;
    }
    await updateSchema([...fields, draft], at ? orderBeside(draft.id, at.id, at.side) : undefined);
  }
  const canDuplicateField = (f: Field) => !f.parent && !["relation", "id", "aliases", "sla", "progress", "time", "sprint"].includes(f.type);
  // "Duplicate property": the same settings and options under a new name,
  // beside the original – without its values.
  async function duplicateField(f: Field) {
    if (!editable || !allowFieldChanges || schemaBusy || !canDuplicateField(f)) return;
    const copy: Field = { ...structuredClone(f), id: crypto.randomUUID(), name: freeFieldName(t(`${f.name} (Kopie)`, `${f.name} (copy)`)) };
    const saved = await updateSchema([...fields, copy], orderBeside(copy.id, f.id, "right"));
    if (saved) showToast({ text: t(`„${copy.name}“ angelegt – ohne die Werte von „${f.name}“.`, `“${copy.name}” added without the values of “${f.name}”.`) });
  }
  async function deleteField(f: Field) {
    if (!editable || !allowFieldChanges || schemaBusy || f.id === fields[0]?.id) return;
    if (!(await confirmDanger(t(`Eigenschaft „${f.name}“ löschen? Ihre Werte werden in allen Einträgen entfernt.`, `Delete the property “${f.name}”? Its values are removed from all records.`), t("Löschen", "Delete")))) return;
    await updateSchema(fields.filter((x) => x.id !== f.id));
  }
  // "Group" of a column's menu: groups by it, or ungroups when it already does.
  function groupByColumn(f: Field) {
    const off = view.groupBy === f.id;
    return updateView({
      groupBy: off ? undefined : f.id,
      ...((view.subGroupBy === f.id || off) && { subGroupBy: undefined, groupLevels: undefined }),
      // A grouped table is no tree any more.
      ...(!off && view.tree && { tree: undefined }),
      groupSettings: { ...groupSettings, collapsed: [], order: [] },
    });
  }
  // The choices of a column's calculation: automatic, none, the field's own.
  const calculationChoices = (f: Field) => [
    { id: "auto", label: t(calculationName("auto")) },
    { id: "none", label: t(calculationName("none")) },
    ...calculationOptions(f).map((choice) => ({ id: choice, label: t(calculationName(choice)) })),
  ];
  function calculateColumn(f: Field, choice: string) {
    if (!viewEditable || schemaBusy) return;
    const picked: CalculationChoice | undefined = choice === "none" ? "none" : calculationOptions(f).find((x) => x === choice);
    // A spread key, not an assignment: a property named "__proto__" stays
    // an own key instead of setting the object's prototype.
    const calculations = { ...view.calculations, ...(picked && { [f.id]: picked }) };
    if (!picked) delete calculations[f.id];
    return updateView({ calculations }).catch(reportError);
  }
  // "Fit width to content" (#796): measured in the rows on screen, saved
  // like a drag.
  async function fitColumns(ids: string[]) {
    const { measureColumn } = await loadColumnHeaderMenu();
    const root = boardRef.current;
    if (!root) return;
    const widths = { ...view.columnWidths };
    for (const id of ids) {
      const width = measureColumn(root, id, id === fields[0].id);
      if (width) widths[id] = width;
    }
    await updateView({ columnWidths: widths });
  }
  async function moveColumn(source: string, target: string) {
    const order = orderedFields.map((f) => f.id).filter((id) => id !== source);
    order.splice(order.indexOf(target), 0, source);
    await updateView({ fieldOrder: order });
  }
  // "Erledigte löschen" / "Alle wieder öffnen" of a checklist (#1050): after
  // asking, in batches of rows.bulk online (the workspace offers "Undo"; the
  // deleted records go to the trash), one record change each offline – those
  // wait in the offline queue (modules/database-model/checklist-view.ts checklistBulkCommands).
  async function checklistBulk(kind: ChecklistBulk, list: Row[]) {
    const rule = checklistRuleNow;
    if (!rule || !list.length) return;
    const n = list.length;
    const asked =
      kind === "delete"
        ? await confirmDanger(
            n === 1 ? t("Den erledigten Eintrag löschen? Er kommt in den Papierkorb.", "Delete the completed record? It goes to the trash.") : t(`${n} erledigte Einträge löschen? Sie kommen in den Papierkorb.`, `Delete ${n} completed records? They go to the trash.`),
            t("Löschen", "Delete"),
          )
        : await confirmAsk(
            n === 1 ? t("Den erledigten Eintrag wieder öffnen?", "Mark the completed record as open?") : t(`${n} erledigte Einträge wieder öffnen?`, `Mark ${n} completed records as open?`),
            t("Wieder öffnen", "Mark as open"),
          );
    if (!asked) return;
    const online = globalThis.navigator?.onLine !== false;
    const commands = checklistBulkCommands(kind, list, rule, { editable, readOnlyFields: data.readOnlyFields, online });
    const since = toastSerial();
    let ok = true;
    if (online) {
      for (const command of commands) if (!(await act(command))) { ok = false; break; }
    } else ok = (await Promise.all(commands.map((command) => act(command)))).every(Boolean);
    if (ok && commands.length && !undoShownSince(since))
      showToast({
        text:
          kind === "delete"
            ? n === 1 ? t("1 Eintrag in den Papierkorb gelegt.", "1 record moved to the trash.") : t(`${n} Einträge in den Papierkorb gelegt.`, `${n} records moved to the trash.`)
            : n === 1 ? t("1 Eintrag wieder geöffnet.", "1 record marked as open.") : t(`${n} Einträge wieder geöffnet.`, `${n} records marked as open.`),
      });
  }
  // A checklist in a database without "done": a checkbox "Erledigt" for it.
  async function addDoneProperty() {
    await updateSchema([...fields, { id: crypto.randomUUID(), name: t("Erledigt", "Done||state"), type: "checkbox" }]);
  }
  // Duplicate or delete the records of the right-click menu.
  // Selected records go with the version they had when selected – also
  // those of a paged "select all" that are not loaded (as the bulk bar).
  async function recordsAction(rowIds: string[], operation: "duplicate" | "delete") {
    const loaded = new Map(data.rows.map((r) => [r.id, r.version]));
    const list = rowIds.flatMap((id) => {
      const version = selection.get(id) ?? loaded.get(id);
      return version === undefined ? [] : [{ id, version }];
    });
    // All or nothing on the server, up to ROWS_BULK_MAX records (#675).
    if (list.length > ROWS_BULK_MAX) return onError(t(`Höchstens ${ROWS_BULK_MAX} Einträge auf einmal.`, `At most ${ROWS_BULK_MAX} records at a time.`));
    if (operation === "delete" && list.length > 1 && !(await confirmDanger(t(`${list.length} Einträge löschen?`, `Delete ${list.length} records?`), t("Löschen", "Delete")))) return;
    const since = toastSerial();
    if (operation === "delete") setSelection(new Map());
    const result = await act({ action: "rows.bulk", operation, rows: list });
    if (result) {
      setSelection(new Map());
      // The workspace offers "Rückgängig" (modules/app-shell/undo.ts); this
      // notice only where no notice came since – not over the undo's own
      // "Rückgängig gemacht" when it was used before the reload ended.
      if (toastSerial() === since)
        showToast({
          text:
            operation === "delete"
              ? list.length === 1
                ? t("1 Eintrag in den Papierkorb gelegt.", "1 record moved to the trash.")
                : t(`${list.length} Einträge in den Papierkorb gelegt.`, `${list.length} records moved to the trash.`)
              : list.length === 1
                ? t("1 Eintrag dupliziert.", "1 record duplicated.")
                : t(`${list.length} Einträge dupliziert.`, `${list.length} records duplicated.`),
        });
    }
  }
  async function bulkAction(operation: "update" | "duplicate" | "delete") {
    if (tooManyRows) return onError(t(`Höchstens ${ROWS_BULK_MAX} Einträge auf einmal.`, `At most ${ROWS_BULK_MAX} records at a time.`));
    setBulkBusy(true);
    const since = toastSerial();
    const result = await act({
      action: "rows.bulk",
      operation,
      rows: selectionRows.map((r) => ({
        id: r.id,
        version: selection.get(r.id),
      })),
      ...(operation === "update" && { cells: { [bulkField]: bulkValue } }),
    });
    setBulkBusy(false);
    if (result) {
      setSelection(new Map());
      setBulk(null);
      if (toastSerial() === since)
        showToast({
          text:
            operation === "update"
              ? t(`${selectionRows.length} Einträge aktualisiert. Vorheriger Stand im Versionsverlauf gesichert.`, `${selectionRows.length} records updated. The previous state was saved in the version history.`)
              : operation === "duplicate"
                ? t(`${selectionRows.length} Einträge dupliziert. Vorheriger Stand im Versionsverlauf gesichert.`, `${selectionRows.length} records duplicated. The previous state was saved in the version history.`)
                : t(`${selectionRows.length} Einträge gelöscht. Vorheriger Stand im Versionsverlauf gesichert.`, `${selectionRows.length} records deleted. The previous state was saved in the version history.`),
        });
    }
  }
  const [limitsFor, setLimitsFor] = useState({ viewId, appliedQuery });
  if (limitsFor.viewId !== viewId || limitsFor.appliedQuery !== appliedQuery) {
    setLimitsFor({ viewId, appliedQuery });
    setRowLimit(ROW_STEP);
    setGroupLimits({});
  }
  // Databases on phones (#992, modules/screens/ui/database-phone.tsx): a table view
  // of the database opened as the page shows its records as cards, unless
  // "Tabelle" was chosen for it on this device. Desktop: never.
  // The filters as a row under the tabs (not on phones, where the filter icon opens a sheet).
  const filterRowShown = !phoneLayout && (filterRowView === view.id || filterChipLabel(view, t).active);
  const [phoneTables, setPhoneTable] = usePhoneTables();
  const phoneBar = phoneLayout && routeNavigation && !compact && !record;
  // The compact tools (#1605) belong to every view of that page.
  const phoneTableView = phoneBar && view.type === "table";
  // The "…" after the table header's "+": where the toolbar with its Properties chip is shown.
  const headerMore = editable && !compact && !phoneTableView;
  const phoneCards = phoneTableView && !showsPhoneTable(phoneTables, view.id);
  // "Seiten" (#1173): the table (not grouped, not the phone's cards) in
  // pages; back to the first one whenever what it shows changes – the view,
  // the search, filters, sorting or the page size.
  const pageSize = phoneCards || groupingField(fields, view) ? null : pageSizeOf(view);
  const [pageState, setPageState] = useState({ key: "", page: 0 });
  // Personal filters (#1347): where the view may not be changed, the
  // person's own filters on top of its saved ones, kept in their account.
  // Shown at once; saved shortly after the last change, conditions still
  // being filled in stay here until they filter something.
  const [personalMap, setPersonalMap] = useState<Record<string, FilterGroup>>(() => data.personalFilters || {});
  const personalTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const personalSaves = useRef(new Map<string, Promise<void>>());
  const storedPersonal = JSON.stringify(data.personalFilters || {});
  useLayoutSync(() => {
    if (personalTimers.current.size || personalSaves.current.size) return;
    const stored = data.personalFilters || {};
    setPersonalMap((current) => {
      const mine = Object.fromEntries(Object.entries(current).flatMap(([id, g]) => (hasPersonalFilters(readyPersonal(g)) ? [[id, readyPersonal(g)]] : [])));
      return JSON.stringify(mine) === storedPersonal ? current : stored;
    });
  }, [storedPersonal, data.personalFilters]);
  const personalOn = !viewEditable && !!personalTarget;
  const personal = personalOn ? personalMap[view.id] || EMPTY_PERSONAL : undefined;
  const personalApplied = useMemo(() => personal ? readyPersonal(personal) : undefined, [personal]);
  const filterNow = useFilterClock(
    hasRelativeFilters(effectiveFilterGroup(view)) ||
      (!!personalApplied && hasRelativeFilters(personalApplied)) ||
      hasClockFormulas(fields, data.relatedSchemas),
  );
  function changePersonal(next: FilterGroup) {
    if (!personalTarget) return;
    const viewId = view.id;
    setPersonalMap((current) => ({ ...current, [viewId]: next }));
    // Editing a second view must not cancel the first view's pending save.
    const key = JSON.stringify([personalTarget, viewId]);
    clearTimeout(personalTimers.current.get(key));
    personalTimers.current.set(key, setTimeout(() => {
      personalTimers.current.delete(key);
      const ready = readyPersonal(next);
      const previous = personalSaves.current.get(key) ?? Promise.resolve();
      const save = previous.then(async () => {
        await api("/api/command", {
          action: "view.personalFilters",
          ...personalTarget,
          viewId,
          filters: hasPersonalFilters(ready) ? ready : null,
        });
      }).catch((error) => onError(error instanceof Error ? error.message : String(error)))
        .finally(() => {
          if (personalSaves.current.get(key) === save) personalSaves.current.delete(key);
        });
      personalSaves.current.set(key, save);
    }, 400));
  }
  const [personalAdvanced, setPersonalAdvanced] = useState<number | null | false>(false);
  const [quietPanel, setQuietPanel] = useState<"filter" | "sort" | null>(null);
  // Filter, sort and search as plain icons beside the tabs (#1347).
  const quiet = !viewEditable;
  const personalActive = hasPersonalFilters(personalApplied);
  const pageKey = JSON.stringify([view.id, appliedQuery, view.filters, view.filterGroup, personalApplied, view.sorts, view.tree, pageSize]);
  const pageIndex = pageState.key === pageKey ? pageState.page : 0;
  const goToPage = (next: number) => setPageState({ key: pageKey, page: Math.max(0, next) });
  // A large database (#383): the table and list views show windows loaded
  // from the server; the other views (and grouped ones) every record
  // (modules/databases/ui/row-window.ts).
  const viewSpec = useMemo(() => windowSpec(view), [view]);
  const paging = useRowWindow({
    pageId: page.id,
    paged: !!data.rowsPaged,
    cursor: data.rowsCursor,
    role: data.role,
    viewId: view.id,
    query: appliedQuery,
    searchIn: searchField,
    all: !["table", "list", "flowlet"].includes(view.type) || !!groupingField(fields, view),
    // A changed filter, sort or order loads the view's new result from the
    // server, never filters the window it has (#1169).
    spec: viewSpec,
    version: data.database.version,
    settling: schemaBusy,
    info: data.rowsWindow,
    loaded: data.rows.length,
    rowId,
    onRows,
    page: pageSize ? { offset: pageIndex * pageSize, size: pageSize } : null,
    footer: view.type === "table",
  });
  // Drawn in steps of ROW_STEP; a window is drawn whole (the next one
  // loads on scrolling), a page too.
  const rowLimit = paging.window || pageSize ? Number.MAX_SAFE_INTEGER : rowSteps;
  const shown = useMemo(
    () =>
      !paging.ready ? [] : queryRows(
        data.rows,
        fields,
        // A window comes filtered from the server, which knows only the
        // view's own filters: personal ones are not offered there.
        resolveThisRecord(paging.window ? view : withPersonalFilters(view, personalApplied), fields, data.thisRecord),
        appliedQuery,
        related,
        data.relatedSchemas,
        new Date(filterNow),
        { members, sprints: data.database.settings?.sprints, me: userId, ...(!!searchField && { searchIn: searchField }) },
        queryCache,
      ),
    [data, fields, view, personalApplied, appliedQuery, searchField, filterNow, members, related, queryCache, paging.ready, paging.window, userId],
  );
  // How many records the view shows: all of them, also beyond the window.
  const shownCount = paging.window && paging.total !== null ? paging.total : shown.length;
  // A long table draws only the rows near the visible part (#1417,
  // modules/ui/ui/virtual-rows.tsx); shorter ones and the other views draw in
  // steps. Decided when the view, its filters or the search change: a record
  // coming in meanwhile must not draw the table anew under an open editor.
  const long = view.type === "table" && !phoneCards && (pageSize ? Math.min(pageSize, shownCount) : shownCount) >= VIRTUAL_MIN;
  const longFor = JSON.stringify([view.id, view.type, view.groupBy, view.subGroupBy, view.filters, view.pageSize, phoneCards, appliedQuery, personalApplied]);
  const [longNow, setLongNow] = useState({ key: "", long: false });
  let virtual = longNow.long;
  // Stored while rendering (no effect): what was decided for this view.
  if (longNow.key !== longFor) {
    virtual = long;
    const key = shownCount ? longFor : "";
    if (longNow.key !== key || longNow.long !== long) setLongNow({ key, long });
  }
  // Far more at once (an import, a search cleared whose result arrives later).
  else if (long && !virtual && !editingCell && shownCount >= VIRTUAL_MIN + ROW_STEP) {
    virtual = true;
    setLongNow({ key: longFor, long: true });
  }
  // A window of a large database: the records it has not loaded yet,
  // loaded as the drawn rows near them.
  const unloaded = paging.window && !pageSize ? Math.max(0, shownCount - data.rows.length) : 0;
  const loadUntil = paging.loadMore;
  // The page shown (#1173): kept inside the pages there are (records went
  // away); a window holds exactly its page, else it is cut from the rest.
  const pageNow = pageSize ? clampPage(pageIndex, shownCount, pageSize) : 0;
  // Stored while rendering (no effect): a page past the end loads the last one.
  if (pageSize && pageNow !== pageIndex && paging.ready) setPageState({ key: pageKey, page: pageNow });
  function onPage<T>(list: T[]): T[] {
    return !pageSize || paging.window ? list : list.slice(pageNow * pageSize, (pageNow + 1) * pageSize);
  }
  // Another page: its first rows in view (the footer sticks to the bottom).
  function turnPage(next: number) {
    goToPage(next);
    const table = boardRef.current?.querySelector("table.configurable-table");
    if (table && table.getBoundingClientRect().top < 0) table.scrollIntoView({ block: "start" });
  }
  // How the event settings' preview names people, related records and sprints (#844).
  const eventLabels = useMemo(() => ({
    fields,
    members,
    sprints: data.database.settings?.sprints,
    schemas: data.relatedSchemas,
    related: Object.fromEntries(
      Object.entries(related).map(([pid, rows]) => {
        const key = (pid === page.id ? fields : data.relatedSchemas?.[pid])?.[0]?.id || "title";
        return [pid, rows.map((r) => ({ id: r.id, cells: { title: cellText(r.cells[key]) } }))];
      }),
    ),
  }), [fields, members, data.database.settings?.sprints, related, data.relatedSchemas, page.id]);
  // (Outside a large database's window: loaded on its own.)
  const selected = data.rows.find((r) => r.id === rowId) ?? paging.extra ?? undefined;
  const rowIdNowRef = useLiveRef(rowId);
  // Records whose creation the server has not answered yet (#608, createRow):
  // "template" while a record template fills them in there.
  const [creatingRows, setCreatingRows] = useState<Map<string, "blank" | "template">>(() => new Map());
  const selectedCreating = selected ? creatingRows.get(selected.id) : undefined;
  // While a record is docked: ↑/↓ open the one before or after it in the
  // view's order (as shown), and its row, card or bar is marked.
  const dockedId = docked && selected ? selected.id : null;
  useEventListener(dockedId ? globalThis.document : null, "keydown", (e) => {
    if (!dockedId) return;
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const target = e.target;
    if ((target instanceof Element && target.closest("input, textarea, select, [contenteditable=true], [role=listbox], [role=menu], .modal")) || document.querySelector('[aria-modal="true"]')) return;
    const root = boardRef.current;
    // A long table draws only a part of its rows (#1417).
    const ids = virtualKeys(root) ?? [...(root?.querySelectorAll<HTMLElement>("[data-row-id]") || [])].map((el) => el.dataset.rowId || "");
    const next = neighbourRecord(ids, dockedId, e.key === "ArrowDown" ? 1 : -1);
    if (!next) return;
    e.preventDefault();
    setRowId(next);
    revealRow(root, next);
    root?.querySelector(`[data-row-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  // The database as it is now, for "Undo" after it changed (#242).
  const databaseRef = useRef(data.database);
  const rowsNow = useRef(data.rows);
  const currentRow = useCurrentRow(rowsNow);
  const versionNow = useRef(data.database.version);
  function attachBoard(root: HTMLDivElement | null) {
    boardRef.current = root;
    if (!root) return;
    rowZones.current = zones;
    rowsNow.current = data.rows;
    versionNow.current = data.database.version;
    databaseRef.current = data.database;
    for (const el of root.querySelectorAll<HTMLElement>("[data-docked]")) if (el.dataset.rowId !== dockedId) delete el.dataset.docked;
    if (dockedId) for (const el of root.querySelectorAll<HTMLElement>(`[data-row-id="${CSS.escape(dockedId)}"]`)) el.dataset.docked = "";
  }
  // A related record on top of another view (#192): it closes with its
  // dialog (or once it is gone: deleted, moved, turned into a page).
  const recordGone = !!record && !selected;
  const closeGoneRecord = useEffectEvent(() => record?.onClose());
  // Records of other databases from relation cells open on top (#192).
  const rowDetailRef = useRef<HTMLDivElement>(null);
  const relatedRecord = useRelatedRecord();
  const selectedEditable = editable && selected?.role !== "viewer";
  // Open for reading: the text without editing, handles or block menus.
  const readingRecord = !!selected && selectedEditable && rowReading(selected);
  const toggleReading = useEffectEvent(() => {
    if (selected && selectedEditable) toggleRecordReading(selected);
  });
  useSubscription(() => {
    if (recordGone) closeGoneRecord();
    if (!selected) return () => {};
    // ⌘⌥E as for pages; caught before the page's own shortcut.
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.code === "KeyE") {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleReading();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [selected, recordGone]);
  // The open record for the workspace (#231): its breadcrumb and, as a
  // page, the page around it. Before painting, so the database's title
  // never flashes above a record page.
  // The title as text, formatted like the table's first column (#529): a
  // date title "23.11.2026", a number with its unit, a formula's result.
  function computedTitleText(row: Row) {
    return titleDisplayText(fields[0], computedCells(row, fields, related, data.relatedSchemas)[fields[0].id], { members });
  }
  function recordTitleText(row: Row) {
    const mode = titleMode(fields[0]);
    if (mode === "readonly") return computedTitleText(row);
    const v = row.cells[fields[0]?.id || "title"];
    return mode === "text" ? cellText(v) : titleDisplayText(fields[0], v, { members });
  }
  // A property as one line of text (timeline labels): people by name,
  // related records by title, as the cards show them.
  const labelContext = { fields, members, related, schemas: { ...data.relatedSchemas, [page.id]: fields }, sprints: data.database.settings?.sprints, files: data.files, t };
  const valueText = (row: Row, f: Field) => cellLabel(f, row.cells[f.id], labelContext);
  // A title of another type than text (#529) reads as in the table.
  const recordTitle = selected ? recordTitleText(selected) || t("Ohne Titel", "Untitled") : "";
  const reportRecordRef = useLiveRef(onRecordView);
  const clearRecord = useEffectEvent(() => onRecordView?.(null));
  const selectedId = selected?.id, selectedIcon = selected?.icon;
  useLayoutSync(() => {
    reportRecordRef.current?.(selectedId && !record ? { rowId: selectedId, title: recordTitle, icon: selectedIcon || "", full: pageRecord } : null);
  }, [selectedId, selectedIcon, recordTitle, pageRecord, record, reportRecordRef]);
  useLayoutSync(() => {
    if (!boardRef.current) return;
    return () => clearRecord();
  }, []);
  // A record page starts at its top; back on the database, the view is
  // where it was.
  const viewScroll = useRef(0);
  useLayoutSync(() => {
    const scroller = boardRef.current?.closest<HTMLElement>(".main-scroll");
    if (!scroller) return;
    if (pageRecord && selectedId) {
      scroller.scrollTop = 0;
      return;
    }
    const top = viewScroll.current;
    if (top) scroller.scrollTop = top;
    const keep = () => { viewScroll.current = scroller.scrollTop; };
    scroller.addEventListener("scroll", keep, { passive: true });
    return () => scroller.removeEventListener("scroll", keep);
  }, [pageRecord, selectedId]);
  // Subtasks: the parent property and, in tables, the tree.
  const subtaskParent = parentField(fields);
  const treeParent = view.type === "table" && view.tree ? subtaskParent : undefined;
  const [treeCollapsed, setTreeCollapsed] = useState<Set<string>>(() => new Set());
  // Another record: its permissions panel starts closed.
  const [accessFor, setAccessFor] = useState(selected?.id);
  if (accessFor !== selected?.id) {
    setAccessFor(selected?.id);
    setAccessOpen(false);
  }
  const canManageAccess = (row: Row) =>
    editable && (data.role === "owner" || row.created_by === userId);
  // The record's header, as Notion lays it out: at the left "Open in full
  // page", "Switch peek mode" and the arrows to the records before and after
  // it, at the right Share, Copy link, Favourite and "More actions" (reading
  // mode, permissions, layout, export, trash).
  const recordLink = (row: Row) => `${location.origin}${location.pathname}${pageLocationHash({ pageId: page.id, rowId: row.id, full: pageRecord })}`;
  const copyRecordLink = async (row: Row) => {
    try {
      await navigator.clipboard.writeText(recordLink(row));
      showToast({ text: t("Link kopiert", "Link copied") });
    } catch {
      onError(t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard."));
    }
  };
  // How this record opens from now on, for this view.
  const setViewRecordDefault = (mode: RecordOpenMode) =>
    updateView({ recordOpen: mode })
      .then((saved) => {
        if (saved) showToast({ text: t(`Einträge dieser Ansicht öffnen jetzt: ${t(recordOpenLabels[mode])}.`, `Records of this view now open as “${t(recordOpenLabels[mode])}”.`) });
      })
      .catch(reportError);
  const recordActions = (row: Row) => {
    const starred = favoriteRows.some((f) => f.rowId === row.id);
    const access = row.access || "inherit";
    const AccessIcon =
      access === "inherit" ? UsersThree : access === "private" ? LockSimple : LockSimpleOpen;
    const changes = editable && row.role !== "viewer";
    const rowTitle = cellText(row.cells[fields[0]?.id || "title"]) || t("Eintrag", "Record||database noun");
    // The record as a page of its own (#231): a real link, so it also
    // opens in a new tab or window.
    const pageHash = pageLocationHash({ pageId: page.id, rowId: row.id, full: true });
    const chooseMode = (mode: RecordOpenMode) => {
      if (mode === "full") {
        if (record) return record.onOpenInDatabase(true);
        if (!pageRecord) openRecordAs(row.id, "full");
        return;
      }
      if (mode === recordMode && !pageRecord) return;
      setRowId(row.id, undefined, undefined, mode);
    };
    const moreGroups: RecordMenuEntry[][] = [
      [
        { id: "link", icon: <LinkIcon />, label: t("Link kopieren", "Copy link"), run: () => copyRecordLink(row) },
        ...(changes ? [{ id: "duplicate", icon: <CopySimple />, label: t("Eintrag duplizieren", "Duplicate record"), run: () => recordsAction([row.id], "duplicate").catch(reportError) }] : []),
        ...(changes
          ? [
              {
                id: "reading",
                icon: rowReading(row) ? <PencilSimple /> : <BookOpen />,
                label: t("Lesemodus", "Reading mode"),
                hint: keyHints.keys("Mod+Alt+E"),
                checked: rowReading(row),
                run: () => toggleRecordReading(row),
              },
            ]
          : []),
        ...(aiSummarize !== "hidden"
          ? [
              {
                id: "summary",
                icon: <Sparkle />,
                label: t("Mit KI zusammenfassen", "Summarise with AI"),
                disabled: aiSummarize !== "ok",
                run: () => setAiSummary({ pageId: page.id, rowId: row.id, title: rowTitle, kind: "record" }),
              },
            ]
          : []),
        ...(canManageAccess(row)
          ? [
              {
                id: "access",
                icon: <AccessIcon />,
                label: t("Rechte des Eintrags", "Record permissions"),
                hint: access === "inherit" ? undefined : rowAccessSummary(row, t),
                checked: accessOpen,
                run: () => {
                  setAccessOpen((v) => !v);
                  setLayoutOpen(false);
                },
              },
            ]
          : []),
      ],
      editable && allowFieldChanges && !phoneRecord
        ? [{ id: "layout", icon: <SlidersHorizontal />, label: t("Darstellung und Layout", "Appearance & layout"), run: () => (setLayoutOpen(true), setAccessOpen(false)) }]
        : [],
    ];
    return (
      <>
        <div className="record-head-group record-head-left">
          {!pageRecord && (
            <a
              className="icon-button record-page-toggle"
              href={pageHash}
              aria-label={t("Als Seite öffnen", "Open in full page")}
              title={t("Als Seite öffnen", "Open in full page")}
              onClick={(e) => {
                if (!plainClick(e)) return;
                e.preventDefault();
                if (record) return record.onOpenInDatabase(true);
                if (!routeNavigation) setLocalRowId(null);
                openHash(pageHash);
              }}
            >
              <ArrowsOut size={17} />
            </a>
          )}
          {!record && (
            <RecordPeekMenu
              mode={recordMode}
              onChoose={chooseMode}
              onNewTab={() => window.open(`${location.origin}${location.pathname}${pageHash}`, "_blank", "noopener")}
              onSetDefault={viewEditable && editable ? () => setViewRecordDefault(recordMode) : undefined}
            />
          )}
          {stepPosition && stepPosition.total > 1 && (
            <RecordPager
              onPrevious={stepPrevious}
              onNext={stepNext}
              also={docked ? () => boardRef.current : undefined}
            />
          )}
          {recordMode === "full" && (
            <button
              type="button"
              className={`icon-button${recordFullWidth ? " active" : ""}`}
              aria-pressed={recordFullWidth}
              aria-label={t("Volle Breite", "Full width")}
              title={
                allWide
                  ? t("Volle Breite – deine Einstellung „Seiten in voller Breite anzeigen“ ist an", "Full width – your setting “Show pages at full width” is on")
                  : t("Volle Breite", "Full width")
              }
              disabled={allWide}
              onClick={toggleRecordWide}
            >
              <ArrowsOutLineHorizontal size={17} />
            </button>
          )}
        </div>
        <div className="record-head-group record-head-right">
          {canManageAccess(row) && access !== "inherit" && (
            <button
              type="button"
              className="icon-button record-access-button restricted"
              aria-expanded={accessOpen}
              aria-label={t(`${rowAccessSummary(row, t)} · Rechte des Eintrags`, `${rowAccessSummary(row, t)} · record permissions`)}
              title={t(`${rowAccessSummary(row, t)} · Rechte des Eintrags`, `${rowAccessSummary(row, t)} · record permissions`)}
              onClick={() => {
                setAccessOpen((v) => !v);
                setLayoutOpen(false);
              }}
            >
              <AccessIcon size={17} />
              <span>{access === "private" ? t("Privat", "Private") : t("Nur lesen", "Read only")}</span>
            </button>
          )}
          {changes && (
            // Share this record alone (#231); the database's Share stays with the database.
            <button
              type="button"
              className="button compact share-button record-share-button"
              aria-label={t("Eintrag teilen", "Share record")}
              title={t("Eintrag teilen", "Share record")}
              onClick={() => setShareRecord({ id: row.id, title: cellText(row.cells[fields[0]?.id || "title"]) || t("Ohne Titel", "Untitled") })}
            >
              <ShareNetwork size={15} />
              {t("Teilen", "Share")}
            </button>
          )}
          <CopyButton
            className="icon-button"
            label={t("Link kopieren", "Copy link")}
            icon={<LinkIcon size={17} />}
            value={() => recordLink(row)}
            onRefused={onError}
          />
          <button
            type="button"
            className={`icon-button record-star${starred ? " active" : ""}`}
            aria-pressed={starred}
            aria-label={starred ? t("Aus Favoriten entfernen", "Remove from favourites") : t("Zu Favoriten", "Add to favourites")}
            title={starred ? t("Aus Favoriten entfernen", "Remove from favourites") : t("Zu Favoriten", "Add to favourites")}
            onClick={() => act({ action: "favorite.row", rowId: row.id, value: !starred })}
          >
            <Star size={17} weight={starred ? "fill" : "regular"} />
          </button>
          <RecordMoreMenu
            groups={moreGroups}
            exportProps={{
              pageId: page.id,
              rowId: row.id,
              title: rowTitle,
              printRoot: () => rowDetailRef.current,
              onError,
              onToPage: changes ? () => setToPage(row.id) : undefined,
              onApplyTemplate: changes && !rowReading(row) && data.rowTemplates?.length ? () => setApplyTo(row.id) : undefined,
              onQr: () => setRecordQr({ id: row.id, title: cellText(row.cells[fields[0]?.id || "title"]) || t("Ohne Titel", "Untitled") }),
              onSuggestTitle:
                changes && aiTitles.availability === "ok" && fields[0] && titleMode(fields[0]) === "text" && !fieldLocked(row, fields[0])
                  ? () => setTitleSuggest(row.id)
                  : undefined,
            }}
            last={
              // Not while reading (#1837): back to editing first.
              rowEditable(row) && !rowReading(row)
                ? [
                    {
                      id: "trash",
                      icon: <Trash />,
                      label: t("In den Papierkorb", "Move to trash"),
                      danger: true,
                      run: () => {
                        // Gone at once; "Rückgängig" in the toast brings it back.
                        setRowId(null);
                        act({ action: "row.delete", rowId: row.id }).catch(reportError);
                      },
                    },
                  ]
                : undefined
            }
            footer={t(`Bearbeitet ${new Date(row.updated_at).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}`, `Edited ${new Date(row.updated_at).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}`)}
            panel={
              editable && allowFieldChanges && !phoneRecord && recordDevice !== "phone"
                ? {
                    open: layoutOpen,
                    onClose: () => setLayoutOpen(false),
                    label: t("Layout der Einträge", "Record layout"),
                    children: <RecordLayoutEditor layout={recordLayout} fields={fields} save={(layout) => act({ action: "database.recordLayout", layout })} />,
                  }
                : undefined
            }
          />
        </div>
      </>
    );
  };
  // The full-screen record on phones (#992): a compact top bar – ✕, "2 von
  // 7" with the arrows as one pill, and ⋯ with everything else as a sheet.
  const [phoneArrange, setPhoneArrange] = useState(false);
  const phoneRecordBar = (row: Row) => {
    const starred = favoriteRows.some((f) => f.rowId === row.id);
    const title = cellText(row.cells[fields[0]?.id || "title"]) || t("Ohne Titel", "Untitled");
    const changes = editable && row.role !== "viewer";
    const quick: SheetAction[] = [
      {
        id: "favorite",
        icon: <Star size={22} weight={starred ? "fill" : "regular"} />,
        label: starred ? t("Favorit", "Favourite") : t("Zu Favoriten", "Add to favourites"),
        active: starred,
        run: () => act({ action: "favorite.row", rowId: row.id, value: !starred }).catch(reportError),
      },
      {
        id: "link",
        icon: <LinkIcon size={22} />,
        label: t("Link kopieren", "Copy link"),
        run: async () => {
          try {
            await navigator.clipboard.writeText(`${location.origin}${location.pathname}${pageLocationHash({ pageId: page.id, rowId: row.id })}`);
            showToast({ text: t("Link kopiert", "Link copied") });
          } catch {
            onError(t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard."));
          }
        },
      },
      ...(changes
        ? [{ id: "share", icon: <ShareNetwork size={22} />, label: t("Teilen", "Share"), run: () => setShareRecord({ id: row.id, title }) }]
        : []),
    ];
    const open: SheetAction[] = [
      ...(changes
        ? [{ id: "reading", icon: <BookOpen size={18} />, label: t("Lesemodus", "Reading mode"), active: rowReading(row), run: () => toggleRecordReading(row) }]
        : []),
      ...(aiSummarize !== "hidden"
        ? [
            {
              id: "summary",
              icon: <Sparkle size={18} />,
              label: t("Mit KI zusammenfassen", "Summarise with AI"),
              disabled: aiSummarize !== "ok",
              run: () => setAiSummary({ pageId: page.id, rowId: row.id, title, kind: "record" }),
            },
          ]
        : []),
    ];
    const look: SheetAction[] = changes
      ? [
          // Icon and cover not while reading (#1836).
          ...(rowReading(row) ? [] : [
            { id: "icon", icon: <Smiley size={18} />, label: row.icon ? t("Symbol ändern", "Change icon") : t("Symbol hinzufügen", "Add icon"), run: () => setRowIconPicker(true) },
            { id: "cover", icon: <ImageIcon size={18} />, label: row.cover ? t("Cover ändern", "Change cover") : t("Cover hinzufügen", "Add cover"), run: () => setRowCoverPicker(true) },
          ]),
          ...(allowFieldChanges
            ? [
                { id: "arrange", icon: <ArrowsDownUp size={18} />, label: t("Eigenschaften anordnen", "Arrange properties"), active: phoneArrange, run: () => setPhoneArrange((v) => !v) },
                {
                  id: "layout",
                  icon: <SlidersHorizontal size={18} />,
                  label: t("Layout anpassen", "Adjust layout"),
                  active: layoutOpen,
                  run: () => {
                    setLayoutOpen((v) => !v);
                    setAccessOpen(false);
                  },
                },
              ]
            : []),
          ...(canManageAccess(row)
            ? [
                {
                  id: "access",
                  icon: <UsersThree size={18} />,
                  label: t("Rechte des Eintrags", "Record permissions"),
                  active: accessOpen,
                  run: () => {
                    setAccessOpen((v) => !v);
                    setLayoutOpen(false);
                  },
                },
              ]
            : []),
        ]
      : [];
    return (
      <>
        {stepPosition && stepPosition.total > 1 && (
          <PhoneRecordPager
            index={Math.min(stepPosition.index, stepPosition.total - 1)}
            total={moreAhead ? shownCount : stepPosition.total}
            onPrevious={stepPrevious}
            onNext={stepNext}
          />
        )}
        <PhoneRecordMenu
          title={title}
          quick={quick}
          groups={[open, look]}
          exportProps={{
            pageId: page.id,
            rowId: row.id,
            title,
            printRoot: () => rowDetailRef.current,
            onError,
            onToPage: changes ? () => setToPage(row.id) : undefined,
            onApplyTemplate: changes && !rowReading(row) && data.rowTemplates?.length ? () => setApplyTo(row.id) : undefined,
            onQr: () => setRecordQr({ id: row.id, title }),
            onSuggestTitle:
              changes && aiTitles.availability === "ok" && fields[0] && titleMode(fields[0]) === "text" && !fieldLocked(row, fields[0])
                ? () => setTitleSuggest(row.id)
                : undefined,
          }}
          danger={
            rowEditable(row) && !rowReading(row)
              ? {
                  id: "delete",
                  icon: <Trash size={18} />,
                  label: t("In den Papierkorb", "Move to trash"),
                  run: () => {
                    // Gone at once; "Rückgängig" in the toast brings it back.
                    closeRecord();
                    act({ action: "row.delete", rowId: row.id }).catch(reportError);
                  },
                }
              : null
          }
        />
      </>
    );
  };
  // Properties shown on the record page (layout: their order, hidden and
  // empty ones).
  const layoutFields = orderRecordFields(fields, recordLayout.order).filter(
    (f, i) => i === 0 || !recordLayout.hidden.includes(f.id),
  );
  const emptyFields = new Set(
    recordLayout.hideEmpty && selected
      ? layoutFields
          .filter(
            (f, i) =>
              i > 0 &&
              !computedTypes.includes(f.type) &&
              // A required property without a value stays in sight (#443).
              !isRequired(f) &&
              emptyCell(selected.cells[f.id], f.type),
          )
          .map((f) => f.id)
      : [],
  );
  // The title is edited in the heading, not again among the properties.
  const recordFields = (
    showEmpty ? layoutFields : layoutFields.filter((f) => !emptyFields.has(f.id))
  ).filter((f) => f.id !== fields[0]?.id);
  // The recurrence and repeating task below the first date (#521): a row
  // only once set (or added from the date's panel), where they apply.
  const firstDateId = fields.find((f) => f.type === "date")?.id;
  // Another record: what was added for the last one goes.
  if (addedExtras && addedExtras.rowId !== selected?.id) setAddedExtras(null);
  const dateExtras =
    selected && firstDateId && layoutFields.some((f) => f.id === firstDateId)
      ? recordDateExtras({
          hideEmpty: recordLayout.hideEmpty,
          showEmpty,
          hasRecurrence: !!parseRecurrence(selected.recurrence),
          hasRepeat: !!parseRepeat(selected.repeat),
          canRepeat: !!doneRule(fields, data.database.settings),
          revealed: addedExtras?.rowId === selected.id ? addedExtras : {},
        })
      : null;
  const openExtra = selected && addedExtras?.rowId === selected.id ? addedExtras.open : undefined;
  const emptyHidden = emptyFields.size + (dateExtras?.hiddenEmpty ?? 0);
  // The folded properties (#186): a few values as chips, most telling first.
  const recordDevice = useRecordDevice();
  const recordSummary = selected
    ? summaryFields(
        recordFields.filter((f) => !computedTypes.includes(f.type) && !isFormattedText(f, fields)),
        selected.cells,
        recordDevice === "phone" ? SUMMARY_VALUES_NARROW : SUMMARY_VALUES,
        doneRule(fields, data.database.settings)?.field.id,
      )
    : null;
  // A link to a record this tab has not loaded yet (just made in another
  // tab, by a rule or through the API): the live signal brings it, but the
  // open page is fetched at most every few seconds
  // (modules/ui/ui/use-workspace-signals.ts). Ask once at once; only a record
  // still missing then is gone.
  const missingRow = selected ? null : rowId;
  const [rowAskedFor, setRowAskedFor] = useState<string | null>(null);
  if (rowAskedFor && rowAskedFor !== missingRow) setRowAskedFor(null);
  const rowAsking = useRef<{ id: string; request: ReturnType<DatabaseViewProps["onRefresh"]> } | null>(null);
  const refreshMissingRow = useEffectEvent(onRefresh);
  const reportRowError = useEffectEvent((message?: string) => {
    onError(message ?? t("Dieser Datensatz ist nicht mehr verfügbar.", "This record is no longer available."));
  });
  useSubscription(() => {
    if (!missingRow) {
      rowAsking.current = null;
      return () => {};
    }
    if (rowAskedFor === missingRow) {
      reportRowError();
      return () => {};
    }
    if (rowAsking.current?.id !== missingRow)
      rowAsking.current = { id: missingRow, request: refreshMissingRow() };
    return watchRowRefresh(rowAsking.current.request, () => setRowAskedFor(missingRow), reportRowError);
  }, [missingRow, rowAskedFor]);
  // A checklist ticks the database's done property (#1050); the view type is
  // offered only when there is one.
  const checklistRuleNow = checklistRule(fields, data.database.settings);
  const groupField = groupingField(fields, view);
  const dateField =
    fields.find((f) => f.id === view.dateField) ||
    fields.find((f) => f.type === "date");
  // Board columns (and swimlane cells) lightly tinted with their option's
  // colour (#1014, "Spalten einfärben", on unless the view turns it off);
  // "no value" and columns without colours stay neutral.
  const tintColumns = view.type === "board" && view.tintColumns !== false;
  function columnClass(g: { value: CellValue; missing?: boolean; label: string }) {
    if (!tintColumns || g.missing) return "";
    const color = columnTint(groupField, g.value === null ? null : g.label, (name) => tagByName(tagOptions.tags, name).color);
    return color ? ` column-tinted opt-${color}` : "";
  }
  const allGroups = databaseGroups(shown, groupField, related, members, undefined, labelContext);
  const groups = configuredGroups(allGroups, view);
  const grouped = !!groupField && ["table", "list", "gallery"].includes(view.type);
  const groupSettings = view.groupSettings || {
    hideEmpty: view.type !== "board",
    sort: "manual" as const,
    collapsed: [],
  };
  // The board's group list: every column in its order, the hidden and empty
  // ones too (they are switched in that list).
  const listedGroups =
    view.type === "board" || view.type === "gallery"
      ? configuredGroups(allGroups, { ...view, groupSettings: { ...groupSettings, hideEmpty: false, hidden: [] } })
      : groups;
  const hiddenGroups = new Set(groupSettings.hidden);
  const collapsed = (key: string) =>
    !viewEditable &&
    readerCollapsed[JSON.stringify([view.id, view.groupBy, key])] !== undefined
      ? readerCollapsed[JSON.stringify([view.id, view.groupBy, key])]
      : groupSettings.collapsed.includes(key);
  const subField =
    grouped || view.type === "board"
      ? subgroupingField(fields, view, groupField)
      : undefined;
  const lanes =
    view.type === "board" && subField
      ? databaseGroups(shown, subField, related, members, undefined, labelContext).filter(
          (lane) => lane.rows.length,
        )
      : null;
  // Plain boards (no swimlanes) drag cards with pointer events.
  const plainBoard = view.type === "board" && !lanes;
  // A board's "Ohne Gruppe" without cards stays out of the way (design
  // review); it shows while a card is dragged or lifted, to drop it there
  // (app/globals.css).
  const ungroupedEmpty = (g: DatabaseGroup) =>
    g.value === null && !g.missing && !g.rows.length && groups.length > 1
      ? " ungrouped-empty"
      : "";
  const subgroups = new Map<string, DatabaseGroup[]>(
    subField
      ? groups.map((g) => [
          g.key,
          databaseSubgroups(g, subField, related, members, labelContext),
        ])
      : [],
  );
  const subCollapsed = (group: string, subgroup: string) =>
    collapsed(subgroupCollapseKey(group, subgroup));
  // A view's menu: at the pointer, on phones as a sheet. A finger held on
  // a tab opens it too (touch screens send no right-click).
  const openViewMenu = (id: string, at: { x: number; y: number }) => viewEditable && setViewMenu({ ...at, id, sheet: phoneLayout });
  const pressTab = useLongPress(openViewMenu);
  // A new view of a type, shown at once (the "+" beside the tabs, the phone's sheet).
  const addView = async (type: View["type"], name: string, flowlet?: SurfaceBlock) => {
    const vid = crypto.randomUUID();
    const r = await updateSchema(fields, [
      ...data.database.views,
      {
        id: vid,
        name,
        type,
        filters: [],
        sorts: [],
        // New timelines draw calm arrows (#395).
        ...(type === "timeline" && { timeline: NEW_TIMELINE }),
        // New galleries show the cover, else the first image (#982).
        ...(type === "gallery" && { gallery: newGallery }),
        ...(type === "flowlet" && !!flowlet && { flowlet: viewPlacement(flowlet, vid) }),
      },
    ]);
    if (r) setViewId(vid);
    return !!r;
  };
  const offeredViewTypes = () => Object.keys(viewIcons).filter(isViewType).filter((type) => moduleShownIn(hiddenModules, VIEW_MODULE[type]) && (type !== "checklist" || !!checklistRuleNow) && (type !== "flowlet" || (!!flowletBlocks?.length && data.sourceVersion === undefined)));
  // The layouts a view can change to, its own among them.
  const layoutTypes = () => {
    const types = offeredViewTypes();
    return types.includes(view.type) ? types : [...types, view.type];
  };
  const [phoneSheet, setPhoneSheet] = useState<PhoneSheet>(null);
  // The sheet's body spends the seed when it goes (the sheet closed, the
  // phone turned past the breakpoint): no later sheet takes it again.
  const spendPhoneFilterSeed = useCallback(() => () => setPhoneFilterSeed(null), []);
  // "Filter" in a column header's menu (#1793): the filter row (the sheet on
  // phones) with a new condition on the column; the full editor for nested
  // groups and where there is neither row nor sheet.
  function addFilter(id: string) {
    if (compact || (phoneLayout && !phoneBar) || hasNestedFilterGroups(effectiveFilterGroup(view))) {
      setFilterStart(id);
      return setFilterOpen(true);
    }
    if (phoneBar) {
      setPhoneFilterSeed({ view: view.id, field: id });
      return setPhoneSheet("filter");
    }
    setFilterRowView(view.id);
    setFilterRowSeed({ view: view.id, field: id });
    setFilterRowMount((n) => n + 1);
  }
  function closeFilters() {
    setFilterStart(undefined);
    setFilterOpen(false);
  }
  const choosePhoneSheet = (next: PhoneSheet) => {
    setPhoneSheet(next);
    setPhoneFilterSeed(null);
  };
  // ⌘F / Ctrl+F in a database opened as a page (#1171): its search field
  // (on a phone's table its search sheet) instead of the find on the page –
  // which the same keys reach from the field itself, or with a record open.
  // The workspace's own shortcut leaves an event marked handled alone.
  const searchShortcut = routeNavigation && !compact && !record && !rowId && view.type !== "study";
  useSubscription(() => {
    if (!searchShortcut) return () => {};
    const down = (e: KeyboardEvent) => {
      const mac = isMacPlatform();
      if (e.defaultPrevented || e.altKey || e.shiftKey || !(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || shortcutLetter(e) !== "f") return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest(".toolbar-chip-search, .phone-search, [role='dialog'], .ProseMirror")) return;
      e.preventDefault();
      if (phoneBar) setPhoneSheet("search");
      else setSearchFocus((n) => n + 1);
    };
    document.addEventListener("keydown", down, true);
    return () => document.removeEventListener("keydown", down, true);
  }, [searchShortcut, phoneBar]);
  // The title first, then the view's order: the properties of the cards.
  const phoneFields = useMemo(() => phoneCards ? phoneCardFields(view, [fields[0], ...orderedFields.filter((f) => f.id !== fields[0]?.id)], hiddenFields, shown, data.database.settings) : [], [phoneCards, view, fields, orderedFields, hiddenFields, shown, data.database.settings]);
  const phoneFolds = usePhoneGroupFolds(page.id, view.id, data.feedFolds, collapsed);
  // A record on a phone fills the screen: "3 von 24", and a
  // swipe sideways (or the arrows) opens the one before or after it in the
  // view's order and filter.
  const [phoneRecordEl, setPhoneRecordEl] = useState<HTMLDivElement | null>(null);
  const phoneRecord = phoneLayout && !!selected;
  const attachRowDetail = useCallback((el: HTMLDivElement | null) => {
    rowDetailRef.current = el;
    if (phoneRecord) setPhoneRecordEl(el);
    const stop = watchRecordWidth(el);
    return () => {
      stop?.();
      rowDetailRef.current = null;
      if (phoneRecord) setPhoneRecordEl(null);
    };
  }, [phoneRecord]);
  const besideText = propertiesBeside(recordLayout.properties, { phone: phoneRecord || recordDevice === "phone", panel: docked || recordMode === "side" });
  // Elsewhere (#1200): the arrows at the top of the record, Alt+↑ / Alt+↓
  // and K / J – the record before or after it in the view's order. A
  // record that left the order (edited out of the filter) keeps the
  // neighbours of its last place; at the end of a large database's
  // window, "next" loads the next window first.
  const [lastPlace, setLastPlace] = useState<LastPlace | null>(null);
  const stepIds = selected && !record ? viewOrder().map((r) => r.id) : null;
  const stepAt = stepIds && selected ? stepIds.indexOf(selected.id) : -1;
  // Stored while rendering (no effect): the place of the record while it is in the order.
  if (selected && stepAt >= 0 && (lastPlace?.id !== selected.id || lastPlace.index !== stepAt)) setLastPlace({ id: selected.id, index: stepAt });
  const stepPosition = stepIds && selected ? recordPosition(stepIds, selected.id, lastPlace) : null;
  const moreAhead = paging.window && shownCount > data.rows.length;
  // The record whose "next" waits for the next window; dropped when another record opens.
  const [pendingStep, setPendingStep] = useState<string | null>(null);
  if (pendingStep && selected?.id !== pendingStep) setPendingStep(null);
  const stepTo = (id: string) => {
    setPendingStep(null);
    setRowId(id, undefined, undefined, undefined, true);
    // The view behind (a side peek beside it) shows where it is.
    revealRow(boardRef.current, id);
    boardRef.current?.querySelector(`[data-row-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const stepNext = stepPosition?.next
    ? () => stepTo(stepPosition.next!)
    : stepPosition && moreAhead && selected
      ? () => {
          setPendingStep(selected.id);
          paging.loadMore().catch(reportError);
        }
      : null;
  const loadedStep = pendingStep && selected?.id === pendingStep ? stepPosition?.next ?? null : null;
  const stepWhenLoaded = useEffectEvent((next: string) => stepTo(next));
  useSubscription(() => {
    if (!loadedStep) return () => {};
    const frame = requestAnimationFrame(() => stepWhenLoaded(loadedStep));
    return () => cancelAnimationFrame(frame);
  }, [loadedStep]);
  const previousId = stepPosition?.previous;
  const stepPrevious = previousId ? () => stepTo(previousId) : null;
  useRecordSwipe(phoneRecord ? phoneRecordEl : null, stepPrevious, stepNext);
  // Opened from somewhere else (a page linking it, a mention, the search):
  // "Zurück zu …" at its top.
  const historySteps = useHistorySteps();
  const backStep = routeNavigation && !record && selected ? cameFrom(historySteps, page.id, selected.id) : null;
  const deeperFields = subField
    ? deeperGroupingFields(fields, view, [groupField, subField])
    : [];
  // The selected records as the clipboard gets them (issue #119): the
  // visible properties in view order, the records in the order the table
  // shows them (groups, subtask tree), with their computed values.
  // The records in the order the view shows them (groups, subtask tree),
  // each once; with `only`, just those.
  function viewOrder(only?: { has: (id: string) => boolean }) {
    const order = grouped
      ? groups.flatMap((g) =>
          subgroups.has(g.key)
            ? subgroups.get(g.key)!.flatMap((sg) => sg.rows)
            : g.rows,
        )
      : treeParent
        ? treeOrder(shown, treeParent).map((x) => x.row)
        : shown;
    const seen = new Set<string>();
    return [...order, ...shown].filter(
      (r) => (!only || only.has(r.id)) && !seen.has(r.id) && !!seen.add(r.id),
    );
  }
  function selectionClipboard() {
    const rows = viewOrder(selection);
    if (!rows.length) return null;
    return {
      count: rows.length,
      ...recordsClipboard(visibleFields, rows, clipboardContext()),
    };
  }
  // Cells as people read them (names, formatted numbers and dates): the
  // clipboard and the QR labels (#448).
  function clipboardContext(): ClipboardContext {
    return {
      members,
      related,
      files: data.files,
      sprints: data.database.settings?.sprints,
      fields,
      schemas: labelContext.schemas,
      t,
      yes: t("Ja", "Yes"),
      no: t("Nein", "No"),
      untitled: t("Ohne Titel", "Untitled"),
      unavailable: t("Nicht verfügbar", "Not available"),
    };
  }
  // Names for the ids in cells, for the CSV export and import.
  const csvContext = (): CsvContext => ({
    members,
    related,
    // Relations to this database itself find its titles here.
    relatedSchemas: { ...data.relatedSchemas, [page.id]: fields },
    files: data.files,
    sprints: data.database.settings?.sprints,
    untitled: t("Ohne Titel", "Untitled"),
    unavailable: t("Nicht verfügbar", "Not available"),
  });
  // The import of a CSV's rows by column name – also an Excel sheet's
  // (#779, modules/import-export/sheet-records.ts): properties with a column in the file;
  // names become ids again; rows.import checks and adds missing options –
  // and first the new properties the mapping step asked for
  // (modules/databases/ui/import-mapping.tsx). A large file goes in batches of 5,000
  // (modules/databases/import-batches.ts) with its progress in the dialog; the view
  // reloads once at the end. Refused before anything was imported: throws
  // (the dialog stays open with the message).
  // With `match` (#1175, modules/databases/import-keys.ts): rows whose key matches a
  // record update it. Rows without a key and keys the file has more than
  // once stay here (counted as skipped); with "Leere Zellen leeren" off,
  // empty cells are left out, so the records keep those values.
  async function importCsvRows(
    result: MappedImport,
    progress?: (p: ImportProgress) => void,
    signal?: AbortSignal,
  ) {
    const columns = new Set(result.columns);
    const all = [...fields, ...result.newFields];
    const importFields = all.filter((f) => !computedTypes.includes(f.type) && columns.has(f.name));
    const mapped = await mapInSlices(result.rows, csvImporter(importFields, all, csvContext()), 2000, signal);
    if (!mapped) return;
    // Relations matched by another property (#1268): their cells go as the
    // file has them; the server finds the records (rows.import).
    const relationMatch = result.relationMatch;
    for (const fieldId of Object.keys(relationMatch ?? {})) {
      const field = importFields.find((f) => f.id === fieldId);
      if (field) mapped.forEach((cells, i) => (cells[fieldId] = result.rows[i][field.name] ?? ""));
    }
    const match = result.match;
    const keyProperty = match ? all.find((f) => f.id === match.fieldId) : undefined;
    if (match && (!keyProperty || result.ticket)) throw new Error(t("Die Schlüsselspalte passt nicht.", "The key column does not fit."));
    const file = keyProperty ? fileKeys(mapped.map((cells) => importKey(cells[keyProperty.id], keyProperty, all))) : null;
    const records = file && match ? file.unique.map((i) => updateCells(mapped[i], result.rows[i], importFields, match.fieldId, match.clearEmpty)) : mapped;
    const contents = result.contents;
    if (file && contents) result = { ...result, contents: file.unique.map((i) => contents[i]) };
    // A column for the ticket number (#1087): its numbers go with the
    // records, the file's highest with every batch.
    const ticket = result.ticket ? importTicketNumbers(result.ticket.values) : null;
    if (ticket && result.ticket) records.forEach((cells, i) => (cells[result.ticket!.fieldId] = ticket.numbers[i]));
    // The limit of new options holds for the whole file, not per batch.
    const options = countNewOptions(all, records);
    if (options > IMPORT_NEW_OPTIONS_LIMIT)
      throw new Error(
        t(
          `Der Import würde ${options} neue Auswahl-Optionen erstellen (höchstens ${IMPORT_NEW_OPTIONS_LIMIT}). Passt die Spalte zur Eigenschaft?`,
          `The import would add ${options} new select options (at most ${IMPORT_NEW_OPTIONS_LIMIT}). Does the column match the property?`,
        ),
      );
    // The records' content from a column (#1096): too long a text stops
    // the import before anything is sent.
    const tooLong = result.contents?.findIndex((c) => !!c && c.length > IMPORT_CONTENT_MAX) ?? -1;
    if (tooLong >= 0)
      throw new Error(
        t(
          `Der Inhalt von Datensatz ${(tooLong + 1).toLocaleString(LOCALE_TAG)} ist zu lang (höchstens ${IMPORT_CONTENT_MAX.toLocaleString(LOCALE_TAG)} Zeichen).`,
          `The content of record ${(tooLong + 1).toLocaleString(LOCALE_TAG)} is too long (at most ${IMPORT_CONTENT_MAX.toLocaleString(LOCALE_TAG)} characters).`,
        ),
      );
    const timeZone = browserZone();
    const outcome = await importInBatches({
      records,
      contents: result.contents,
      newFields: result.newFields,
      onProgress: progress,
      signal,
      send: async (batch) =>
        batchAnswer(
          await rowChange(
            {
              action: "rows.import",
              ...batch,
              timeZone,
              ...(!!ticket && { ticketFloor: ticket.floor }),
              ...(match && { match: { fieldId: match.fieldId, addMissing: match.addMissing } }),
              ...(relationMatch && { relationMatch }),
            },
            (sent) => mutate({ pageId: page.id, ...sent }, { refresh: false }),
          ),
        ),
    });
    const count = (n: number) => n.toLocaleString(LOCALE_TAG);
    // The result of an update by key: updated, added, skipped and why.
    if (file) {
      const summary = addSummaries(outcome.summary ?? emptySummary(), {
        skipped: { duplicateInFile: file.duplicates.reduce((n, d) => n + d.rows.length, 0), noKey: file.noKey.length, duplicateInDatabase: 0, readOnly: 0, notAdded: 0 },
      });
      if (outcome.failed && !outcome.processed) throw new Error(outcome.failed.message);
      if (outcome.processed) await onRefresh().catch((error) => reportError(error, { toast: true }));
      const unchanged = summary.unchanged
        ? t(` ${count(summary.unchanged)} passende Einträge hatten schon dieselben Werte.`, ` ${count(summary.unchanged)} matching records already had the same values.`)
        : "";
      const head = outcome.failed
        ? t(
            `Import gestoppt nach ${count(outcome.processed ?? 0)} von ${count(outcome.total)} Zeilen (${outcome.failed.message}).`,
            `Import stopped after ${count(outcome.processed ?? 0)} of ${count(outcome.total)} rows (${outcome.failed.message}).`,
          )
        : outcome.cancelled
          ? t(`Import abgebrochen nach ${count(outcome.processed ?? 0)} von ${count(outcome.total)} Zeilen.`, `Import cancelled after ${count(outcome.processed ?? 0)} of ${count(outcome.total)} rows.`)
          : t("Import fertig.", "Import finished.");
      const text = `${head} ${summaryLine(t, summary)}.${unchanged} ${skippedReasons(t, summary).join(" ")}`.trim();
      if (outcome.failed) onError(text);
      else showToast({ text });
    } else {
      if (outcome.failed && !outcome.imported) throw new Error(outcome.failed.message);
      if (outcome.imported) await onRefresh().catch((error) => reportError(error, { toast: true }));
      if (outcome.failed) {
        const { from, to, message } = outcome.failed;
        onError(
          t(
            `Import gestoppt: ${count(outcome.imported)} von ${count(outcome.total)} Datensätzen sind importiert. Die Datensätze ${count(from)}–${count(to)} der Datei konnten nicht importiert werden (${message}); die folgenden wurden nicht mehr versucht.`,
            `Import stopped: ${count(outcome.imported)} of ${count(outcome.total)} records were imported. Records ${count(from)}–${count(to)} of the file could not be imported (${message}); the ones after them were not attempted.`,
          ),
        );
      } else if (outcome.cancelled)
        showToast({
          text: t(
            `Import abgebrochen: ${count(outcome.imported)} von ${count(outcome.total)} Datensätzen sind importiert.`,
            `Import cancelled: ${count(outcome.imported)} of ${count(outcome.total)} records were imported.`,
          ),
        });
      else if (outcome.total > IMPORT_BATCH_ROWS)
        showToast({ text: t(`${count(outcome.imported)} Datensätze importiert.`, `${count(outcome.imported)} records imported.`) });
    }
    // Values that were not options yet were added as options: say where.
    const added = outcome.newOptions;
    if (added.length)
      showToast({
        text: added
          .map((f) =>
            f.options.length === 1
              ? t(`Neue Option „${f.options[0]}“ in „${f.name}“ erstellt.`, `New option “${f.options[0]}” added to “${f.name}”.`)
              : t(`${f.options.length} neue Optionen in „${f.name}“ erstellt.`, `${f.options.length} new options added to “${f.name}”.`),
          )
          .join(" "),
      });
  }
  // The preview of an update by key (#1175): the file's keys as the
  // import reads them, and what the server says about the unique ones.
  const previewMatch: MatchPreview = async (mapped, fieldId) => {
    const all = [...fields, ...mapped.newFields];
    const keyProperty = all.find((f) => f.id === fieldId);
    if (!keyProperty) throw new Error("key");
    const cells = (await mapInSlices(mapped.rows, csvImporter([keyProperty], all, csvContext()), 5000)) || [];
    const keys = cells.map((c) => importKey(c[fieldId], keyProperty, all));
    const unique = fileKeys(keys).unique.map((i) => keys[i]);
    const answer = matchAnswer.parse(await mutate({ pageId: page.id, action: "rows.import.match", fieldId, keys: unique }, { refresh: false }));
    return { keys, answer };
  };
  // Relations matched by another property (#1268): the properties of the
  // related database the person may read that can identify a record, and
  // what a column's values would link.
  const relationProperties = (field: Field) => {
    const schema = field.relationPage === page.id ? fields : field.relationPage ? data.relatedSchemas?.[field.relationPage] : undefined;
    const title = schema?.[0];
    return { title, properties: (schema ?? []).filter((f) => f !== title && isRelationMatchField(f)) };
  };
  const relationTitlesMiss = (field: Field, values: string[]) => {
    const read = csvImporter([field], fields, csvContext());
    return values.some((v) => {
      if (!v.trim()) return false;
      const linked = read({ [field.name]: v })[field.id];
      return !Array.isArray(linked) || !linked.length;
    });
  };
  const previewRelations: RelationPreview = async (fieldId, propertyId, values) =>
    relationMatchAnswer.parse(await mutate({ pageId: page.id, action: "rows.import.relations", fieldId, propertyId, values }, { refresh: false }));
  const copiedMessage = (count: number) =>
    count === 1 ? t("1 Eintrag kopiert", "1 record copied") : t(`${count} Einträge kopiert`, `${count} records copied`);
  async function copySelection() {
    const copy = selectionClipboard();
    if (!copy) return;
    try {
      if (globalThis.ClipboardItem !== undefined && navigator.clipboard?.write)
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([copy.text], { type: "text/plain" }),
            "text/html": new Blob([copy.html], { type: "text/html" }),
          }),
        ]);
      else await navigator.clipboard.writeText(copy.text);
      showToast({ text: copiedMessage(copy.count) });
    } catch {
      onError(t("Die Zwischenablage ist nicht verfügbar.", "The clipboard is not available."));
    }
  }
  // ⌘C / Ctrl+C (and Edit › Copy) with selected records and nothing else to
  // copy: no text selected, the focus not in a field or editable cell.
  const copyEnabled = editable && view.type === "table" && selection.size > 0;
  useEventListener(copyEnabled ? globalThis.document : null, "copy", (e) => {
    if (!copyEnabled || e.defaultPrevented || !e.clipboardData) return;
    const active = document.activeElement;
    // A ticked checkbox keeps the focus: that still copies the records.
    const textInput =
      active instanceof HTMLInputElement &&
      !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(active.type);
    if (
      textInput ||
      active?.closest("textarea, select, [contenteditable]:not([contenteditable='false']), [role='dialog']") ||
      (window.getSelection()?.toString() || "") !== ""
    )
      return;
    const result = selectionClipboard();
    if (!result) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", result.text);
    e.clipboardData.setData("text/html", result.html);
    showToast({ text: copiedMessage(result.count) });
  });
  const selectableRows = grouped
    ? [
        ...new Map(
          groups
            .filter((g) => !collapsed(g.key))
            .flatMap((g) =>
              subgroups.has(g.key)
                ? subgroups
                    .get(g.key)!
                    .filter((sg) => !subCollapsed(g.key, sg.key))
                    .flatMap((sg) => sg.rows)
                : g.rows,
            )
            .map((r) => [r.id, r]),
        ).values(),
      ]
    : shown;
  // "Select all" (modules/documents/table-selection.ts): in pages (#1173) or while a large
  // database loads on scrolling (#383) the header checkbox takes the records
  // the table shows – the page, or those loaded so far – and the selection
  // bar offers every record of the view. Otherwise what it shows, as before.
  const partialTable = view.type === "table" && !phoneCards && (!!pageSize || paging.window);
  const headerRows = !partialTable
    ? selectableRows
    : pageSize
      ? treeParent
        ? onPage(treeOrder(shown, treeParent, treeCollapsed)).map((x) => x.row)
        : onPage(shown)
      : shown;
  const header = headerSelection({ shownIds: headerRows.map((r) => r.id), total: shownCount, selected: selection, partial: partialTable });
  function selectWholeView() {
    // A window: every record of the view, from the server.
    if (!paging.window) return setSelection(new Map(shown.map((r) => [r.id, r.version])));
    paging
      .selectAll()
      .then((ids) => {
        // Unless the selection changed while the records were read.
        const all = new Map(ids.map((r) => [r.id, r.version]));
        setSelection((current) => (current === selection ? all : current));
      })
      .catch((error) => onError(error instanceof Error ? error.message : String(error)));
  }
  // What this person may change (modules/database-model/record-rights.ts), also of properties
  // a device calendar keeps.
  const rights = { editable, readOnlyFields: [...(data.readOnlyFields || []), ...(data.deviceCalendar?.fields || [])] };
  const canGroupEdit = fieldWritable(rights, groupField);
  const canSubEdit = canGroupEdit && fieldWritable(rights, subField);
  // In a view grouped by a property that can be changed, a move sets the
  // record's group with it: not of a record this person only reads.
  const canMoveInGroups = (row: Row, groupKey?: string) => groupKey === undefined || !canGroupEdit || recordWritable(rights, row);
  // Row moves address subgroups with a nested key; the server receives both levels.
  function groupChange(from: string, to: string) {
    const a = splitNestedKey(from),
      b = splitNestedKey(to);
    return {
      group: { from: a.group, to: b.group },
      ...(a.subgroup !== undefined && b.subgroup !== undefined && {
        subgroup: { from: a.subgroup, to: b.subgroup },
      }),
    };
  }
  // The cells a record gets when it moves from one group (and lane) to
  // another without a place in the view's order (reading mode, #1347);
  // null when it stays where it is.
  function regroupCells(row: Row, change: ReturnType<typeof groupChange>) {
    const cells: Row["cells"] = {};
    if (groupField && change.group.from !== change.group.to) {
      const to = allGroups.find((g) => g.key === change.group.to);
      if (!to) return null;
      cells[groupField.id] = groupCellValue(groupField, to.value, row.cells[groupField.id], change.group.from);
    }
    if (subField && canSubEdit && change.subgroup && change.subgroup.from !== change.subgroup.to) {
      const to = subgroups.get(change.group.to)?.find((g) => g.key === change.subgroup!.to);
      if (to) cells[subField.id] = groupCellValue(subField, to.value, row.cells[subField.id], change.subgroup.from);
    }
    return Object.keys(cells).length ? cells : null;
  }
  function rowsOfGroup(key: string) {
    const { group, subgroup } = splitNestedKey(key);
    return subgroup === undefined
      ? groups.find((g) => g.key === group)?.rows
      : subgroups.get(group)?.find((sg) => sg.key === subgroup)?.rows;
  }
  const rollupRelation = fields.find(
    (f) => f.id === fieldDraft.relationField && f.type === "relation",
  );
  const rollupFields = rollupRelation?.relationPage
    ? data.relatedSchemas?.[rollupRelation.relationPage] || []
    : [];
  const rollupProperty = rollupFields.find(
    (f) => f.id === fieldDraft.rollupField,
  );
  const relationPair = data.relationPairs?.find(
    (p) =>
      (p.left_page === page.id && p.left_field === fieldDraft.id) ||
      (p.right_page === page.id && p.right_field === fieldDraft.id),
  );
  const bidirectional = fieldDraft.bidirectional ?? !!relationPair;
  const relationChanged =
    fieldDraft.type === "relation" && bidirectional !== !!relationPair;
  const inverseField =
    relationPair &&
    (relationPair.left_page === page.id &&
    relationPair.left_field === fieldDraft.id
      ? relationPair.right_field
      : relationPair.left_field);
  const inverseName =
    fieldDraft.relationPage &&
    data.relatedSchemas?.[fieldDraft.relationPage]?.find(
      (f) => f.id === inverseField,
    )?.name;
  useWorkspaceChanges(() => setTargetChanges((n) => n + 1), [fieldDraft.relationPage], newField && fieldDraft.type === "relation" && !!fieldDraft.relationPage);
  const targetId = newField && fieldDraft.type === "relation" ? fieldDraft.relationPage : undefined;
  const loadTarget = useCallback(async (signal: AbortSignal) => {
    if (!targetId) return;
    try {
      const target = await api<{ database: Database; page: Page; role: string }>(`/api/pages/${targetId}`, undefined, {}, signal);
      return { id: targetId, target };
    } catch (error) {
      return { id: targetId, error: commandError(error) };
    }
  }, [targetId]);
  useAbortableTask(loadTarget, {
    // Read again after a change elsewhere: what is known stays meanwhile.
    reload: targetChanges,
    onStart: () => setRelationTarget((known) => (targetId ? (known?.id === targetId ? known : { id: targetId }) : undefined)),
    onSuccess: (loaded) => {
      if (!loaded || loaded.id !== targetId) return;
      if ("error" in loaded) {
        setRelationTarget({ id: loaded.id, error: loaded.error });
        return;
      }
      const { id, target } = loaded;
      setRelationTarget({
        id,
        version: target.database.version,
        fields: target.database.fields,
        error:
          target.role === "viewer"
            ? t("Für Rückrelationen brauchst du Bearbeitungsrechte auf beide Datenbanken.", "Two-way relations need edit rights on both databases.")
            : target.page.locked
              ? t("Die verknüpfte Datenbank ist schreibgeschützt.", "The linked database is read-only.")
              : undefined,
      });
    },
    onError: (error) => {
      if (targetId) setRelationTarget({ id: targetId, error: error.message });
    },
  });
  // "Vorhandene Nummern übernehmen?" (#1087): a text or number property
  // that becomes the ticket number, with the preview of its values.
  const [takeover, setTakeover] = useState<TakeoverChoice>({ keep: true, keepOld: true });
  const storedField = fields.find((f) => f.id === fieldDraft.id);
  // A text property that becomes a select or multi-select (#1410): its
  // values (of the records loaded here; saving adds the others) fill the
  // options, so they show before saving.
  const optionsOfValues = (type: FieldType, f: Field): string[] | undefined => {
    if (!storedField || (f.options || []).some((o) => o.trim()) || !convertsToOptions(storedField, { type, tagOptions: f.tagOptions })) return undefined;
    const values = data.rows.flatMap((r) => {
      const v = plainValue(r.cells[storedField.id], storedField, fields);
      return v === null ? [] : [v];
    });
    const { options } = optionsFromValues(values, type === "multiselect");
    return options.length ? options : undefined;
  };
  const converting =
    newField && editable && allowFieldChanges && !!storedField && fieldDraft.type === "id" && ["text", "number"].includes(storedField.type) && fields[0]?.id !== storedField.id;
  const takeoverAnswer = useTicketPreview(page.id, converting ? { fieldId: storedField!.id } : null);
  const draftId = newField ? fieldDraft.id : null;
  const [editingField, setEditingField] = useState(draftId);
  if (editingField !== draftId) {
    setEditingField(draftId);
    setOptionsText(null);
    setOptionConfirm(null);
    setTakeover({ keep: true, keepOld: true });
  }
  const relationReady =
    relationTarget?.id === fieldDraft.relationPage &&
    !!relationTarget?.version &&
    !relationTarget?.error;
  // Records can be read-only for this person (record permissions).
  const rowEditable = (r: Row) => recordWritable(rights, r);
  // Changes of several records are made of all or none: not with one among
  // them that this person only reads.
  const writableIds = (ids: string[]) => recordsWritable(rights, data.rows.filter((r) => ids.includes(r.id)));
  const selectionWritable = editable && (selection.size === 0 || writableIds([...selection.keys()]));
  const selectionHint = editable && !selectionWritable ? t("Die Auswahl enthält Einträge, die du nur lesen darfst.", "The selection contains records you may only read.") : undefined;
  // Properties only some people change (field-level permissions).
  const lockedFields = new Set(data.readOnlyFields || []);
  // The time tracking button of a record (#963): only for people who may
  // change the record and the time property, like the record's timer.
  const timerButton = (r: Row, title: string) =>
    timerField && timerButtonShown({ editable, locked: !!page.locked, rowRole: r.role, readOnlyFields: data.readOnlyFields, fieldId: timerField.id }) ? (
      <RowTimerButton pageId={page.id} rowId={r.id} fieldId={timerField.id} title={title} running={runningTimer} onChanged={() => onRefresh().catch(reportError)} onError={onError} />
    ) : null;
  const lockedTitle = (f: Field, r?: Row) =>
    lockedFields.has(f.id)
      ? describeRule(f.access?.write, "write", data.groups || [], t)
      : r && contactLocked(data.contacts, r.id, f.id)
        ? t("Kommt aus dem LDAP-Verzeichnis und wird dort gepflegt.", "Comes from the LDAP directory and is kept there.")
        : r && deviceLocked(data.deviceCalendar, r.id, f.id)
          ? t("Kommt aus dem Kalender auf dem Gerät und wird dort geändert.", "Comes from the calendar on the device and is changed there.")
          : undefined;
  // Also properties of contacts the LDAP directory keeps (modules/contacts/contacts.ts)
  // and of events a device calendar keeps (modules/calendar/device-calendars.ts).
  const fieldLocked = (r: Row, f: Field) => lockedFields.has(f.id) || contactLocked(data.contacts, r.id, f.id) || deviceLocked(data.deviceCalendar, r.id, f.id);
  // The calendar and the timeline move whole records: there the device's
  // properties are locked for every record.
  // Its entries show in the device calendar's colour (#1737).
  const deviceColor = data.deviceCalendar?.color;
  const scheduleLocked = data.deviceCalendar ? [...(data.readOnlyFields || []), ...data.deviceCalendar.fields] : data.readOnlyFields;
  // The database's version once this person's last change of the schema
  // is saved (see updateSchema).
  const expectedVersion = useRef(0);
  // Changes of one record go through one path (modules/databases/row-queue.ts): one after
  // the other, each with the newest version known – the server's answer to
  // the previous change, not only the reloaded data, which may arrive later
  // (#104). A change of properties also says which values it was made on,
  // so a newer version that changed only other properties does not refuse it.
  const rowChange = <T,>(b: RowCommand, send: (body: RowCommand) => Promise<T>) => {
    const rowId = isCellText(b.rowId) ? b.rowId : null;
    const shown = () => currentRow(rowId)?.version;
    const key = idempotencyKeyOf(b);
    // The page along with it, for a change kept when the window goes.
    const run = (change: RowCommand) => {
      const body = { pageId: page.id, ...change };
      return rowChanges.run(key ? keyed(body, key) : body, shown, send);
    };
    if (b.action === "row.update" && rowId && b.base === undefined && (z.util.isObject(b.cells) || Array.isArray(b.cells))) {
      const cells = currentRow(rowId)?.cells;
      const base = Array.isArray(b.cells)
        ? Object.fromEntries(Object.keys(b.cells).map((key) => [key, cells?.[key] ?? null]))
        : patchBase(cells, b.cells);
      return run({ ...b, base });
    }
    return run(b);
  };
  const sendCommand = (sent: RowCommand) => {
    // The action's Idempotency-Key stays with it (modules/platform/idempotency-key.ts).
    const key = idempotencyKeyOf(sent);
    const body = { pageId: page.id, ...sent };
    return mutate(key ? keyed(body, key) : body);
  };
  const act = async (b: RowCommand) => {
    try {
      return await rowChange(b, sendCommand);
    } catch (e) {
      onError(commandError(e));
      return null;
    }
  };
  // "Termin entfernen" in a record's context menu in a timeline or calendar
  // (#970): both date properties of the view emptied, with the rights
  // their change needs; the workspace offers "Rückgängig" (modules/app-shell/undo.ts).
  const unscheduleCommand = (rowId: string) => {
    if (!editable || (view.type !== "timeline" && view.type !== "calendar")) return null;
    const row = data.rows.find((r) => r.id === rowId);
    const { start, end, invalidEnd, computed } = scheduleFields(fields, view);
    const locked = new Set(data.readOnlyFields || []);
    // Placed by a formula (#1385): its date is computed.
    if (!row || !start || invalidEnd || computed || row.role === "viewer" || locked.has(start.id) || (end && locked.has(end.id))) return null;
    if (![start, end].some((f) => !!f && isCellText(row.cells[f.id]) && row.cells[f.id] !== "")) return null;
    return { action: "row.schedule", viewId: view.id, version: data.database.version, rowId, rowVersion: row.version, change: { operation: "clear" } };
  };
  const unschedule = recordMenu?.rowIds.length === 1 && !recordMenu.occurrence ? unscheduleCommand(recordMenu.rowIds[0]) : null;
  // A calendar's record whose date this person may change.
  const calendarDateEditable = (rowId: string) => {
    if (!editable || view.type !== "calendar") return false;
    const row = data.rows.find((r) => r.id === rowId);
    const { start, end, invalidEnd, computed } = scheduleFields(fields, view);
    const locked = new Set(data.readOnlyFields || []);
    return !!row && !!start && !invalidEnd && !computed && row.role !== "viewer" && !locked.has(start.id) && !(end && locked.has(end.id));
  };
  async function updateSchema(
    nextFields: Field[] = fields,
    nextViews?: View[],
    relation?: {
      fieldId: string;
      enabled: boolean;
      name?: string;
      targetVersion?: number;
    },
    version?: number,
    optionRenames?: OptionRename[],
    extra?: RowCommand,
  ) {
    if (nextViews === undefined) nextViews = data.database.views;
    if (version === undefined) version = data.database.version;
    setSchemaBusy(true);
    // Sent: the views shown carry it at once (modules/app-shell/optimistic-commands.ts),
    // the server counts one version on when it takes it (a relation may
    // change more); a refused change leaves the version to the data.
    if (!relation) expectedVersion.current = Math.max(expectedVersion.current, version + 1);
    const work = async () => {
      const result = await act({
        action: "database.update",
        version,
        fields: nextFields,
        views: nextViews,
        relation,
        ...(!!optionRenames?.length && { optionRenames }),
        ...extra,
      });
      if (!result) expectedVersion.current = 0;
      return result;
    };
    return await work().finally(() => {
      setSchemaBusy(false);
    });
  }
  // As many tabs as the strip has room for (modules/databases/ui/view-tab-fit.ts).
  const [tabMeasure, tabFit] = useViewTabFit();
  // A phone keeps its scrolling strip of up to five tabs.
  const viewTabs = visibleViewTabs(views, view.id, phoneLayout ? undefined : tabFit);
  function renameView(id: string, name: string) {
    return updateSchema(fields, views.map((v) => (v.id === id ? { ...v, name } : v)));
  }
  function reorderView(id: string, beside: string, after: boolean) {
    const moving = views.find((v) => v.id === id);
    if (!moving || id === beside) return;
    const rest = views.filter((v) => v.id !== id);
    const at = rest.findIndex((v) => v.id === beside) + (after ? 1 : 0);
    return updateSchema(fields, [...rest.slice(0, at), moving, ...rest.slice(at)]);
  }
  async function duplicateView(id: string) {
    const source = views.find((v) => v.id === id);
    if (!source) return;
    const copy: View = { ...structuredClone(source), id: crypto.randomUUID(), default: undefined, name: t(`${source.name} (Kopie)`, `${source.name} (copy)`).slice(0, 80) };
    const at = views.indexOf(source) + 1;
    if (await updateSchema(fields, [...views.slice(0, at), copy, ...views.slice(at)])) setViewId(copy.id);
  }
  // One view per database opens first; choosing it again goes back to the first tab.
  function setDefaultView(id: string) {
    const on = !views.find((v) => v.id === id)?.default;
    return updateSchema(fields, views.map((v) => ({ ...v, default: on && v.id === id ? true : undefined })));
  }
  async function deleteView(id: string) {
    if (views.length < 2) return;
    const gone = views.find((v) => v.id === id);
    if (!gone || !(await confirmDanger(t(`Ansicht „${gone.name}“ löschen? Die Einträge bleiben erhalten.`, `Delete the view “${gone.name}”? The records are kept.`), t("Löschen", "Delete")))) return;
    const rest = views.filter((v) => v.id !== id);
    if (await updateSchema(fields, rest)) if (viewId === id) setViewId(rest[Math.max(0, views.indexOf(gone) - 1)].id);
  }
  // A Flowlet for a view (#1318): the view is its first data source, and
  // properties of the same name are mapped already.
  const viewPlacement = (chosen: SurfaceBlock, id: string) => {
    const key = chosen.block.dataSources?.[0],
      source = key && chosen.plugin.dataSources?.[key];
    return newPlacement(chosen, source ? JSON.stringify({ [key]: { database: page.id, view: id, properties: guessProperties(source, fields) } }) : "");
  };
  // Another layout for the same view (#1818): filters, sorting and grouping stay.
  function changeLayout(type: View["type"]) {
    if (type === view.type) return;
    const block = type === "flowlet" && !view.flowlet ? flowletBlocks?.[0] : undefined;
    updateView({
      ...viewTypePatch(view, type, { old: [...viewTypeNames[view.type], t(...viewTypeNames[view.type])], next: t(...viewTypeNames[type]) }),
      ...(block && { flowlet: viewPlacement(block, view.id) }),
    }).catch(reportError);
  }
  async function updateView(patch: Partial<View>) {
    return updateSchema(
      fields,
      data.database.views.map((v) =>
        v.id === view.id ? { ...v, ...patch } : v,
      ),
      undefined,
      // Two settings in a row: the views shown already carry the first
      // while its reload, and with it the database's new version, may still
      // be on its way.
      Math.max(data.database.version, expectedVersion.current),
    );
  }
  const moveRow = data.rows.find((r) => r.id === moveDialog?.id);
  const moveSiblings =
    moveDialog?.groupKey !== undefined
      ? rowsOfGroup(moveDialog.groupKey) || []
      : shown;
  const moveIndex = moveSiblings.findIndex((r) => r.id === moveDialog?.id);
  function openMove(row: Row, groupKey?: string) {
    setMoveDialog({ id: row.id, groupKey });
    setMoveTarget("");
    setMovePlacement("before");
  }
  // A move is an intent – this record into that group, at that place. When
  // the server refuses it only because the versions it carried are out of
  // date (someone else's change not shown yet, e.g. without live updates
  // behind a proxy, #445), it goes once more with the current ones. The
  // server still refuses it when the record left its group or the target
  // moved meanwhile, so nobody's concurrent change is overwritten.
  async function sendMove(b: RowCommand & RowMove) {
    const send = (body: RowCommand) =>
      rowChange(body, (sent) => mutate({ pageId: page.id, ...sent }));
    try {
      return await send(b);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409 || b.clearSorts || !(await caughtUp(b))) {
        onError(commandError(e));
        return null;
      }
    }
    try {
      const row = currentRow(b.rowId);
      if (!row) return null;
      return await send({ ...b, version: versionNow.current, rowVersion: row.version });
    } catch (e) {
      onError(commandError(e));
      return null;
    }
  }
  // Reloads the data; true once it shows a newer version of the database
  // or of the record than the move was sent with.
  async function caughtUp(b: RowMove) {
    const newer = () =>
      versionNow.current !== b.version ||
      (currentRow(b.rowId)?.version ?? b.rowVersion) !== b.rowVersion;
    try {
      await onRefresh();
    } catch {
      return false;
    }
    // The reloaded data reaches the refs with the next render.
    for (let i = 0; i < 20 && !newer(); i++) await new Promise((done) => setTimeout(done, 25));
    return newer() && rowsNow.current.some((r) => r.id === b.rowId);
  }
  async function submitMove(move: RowMove, clearSorts = false) {
    if (orderPending.current) return;
    lastMove.current = Date.now();
    lastMovedId.current = move.rowId;
    if (view.sorts.length && !clearSorts) {
      setMoveDialog(null);
      setSortMove(move);
      return;
    }
    orderPending.current = true;
    setOrderBusy(true);
    setDropHint(null);
    const work = async () => {
      const result = await sendMove({ action: "row.move", ...move, clearSorts });
      if (result) {
        setMoveDialog(null);
        setSortMove(null);
        setOrderStatus(t(`Reihenfolge in „${view.name}“ gespeichert.`, `Order in “${view.name}” saved.`));
      }
    };
    const saving = work().finally(() => {
      orderPending.current = false;
      setOrderBusy(false);
    });
    orderSaving.current = saving;
    await saving;
  }
  function moveTo(
    row: Row,
    targetId: string | undefined,
    placement: RowMove["placement"],
    groupKey?: string,
  ) {
    return submitMove({
      viewId: view.id,
      version: data.database.version,
      rowId: row.id,
      rowVersion: row.version,
      targetId,
      placement,
      ...(groupKey !== undefined && canGroupEdit && groupChange(groupKey, groupKey)),
    });
  }
  // A record dropped at `drop`: the same move (and group change) as the
  // position dialog. The drop is placed on the layout when it ends, so it
  // goes with the database's version then – not the one when the drag
  // began, which the save of a move just before may have replaced.
  function commitRowDrop(
    row: Row,
    from: string | undefined,
    drop: RowDrop,
    version?: number,
  ) {
    if (version === undefined) version = versionNow.current;
    if (drop.targetId === row.id) return;
    const change =
      drop.groupKey !== undefined && from !== undefined
        ? groupChange(from, drop.groupKey)
        : undefined;
    if (
      change &&
      ((change.group.from !== change.group.to && !canGroupEdit) ||
        (change.subgroup &&
          change.subgroup.from !== change.subgroup.to &&
          !canSubEdit))
    ) {
      onError(t("Diese Gruppierung kann nicht bearbeitet werden.", "This grouping cannot be edited."));
      return;
    }
    return submitMove({
      viewId: view.id,
      version,
      rowId: row.id,
      rowVersion: row.version,
      targetId: drop.targetId,
      placement: drop.targetId ? drop.placement : "end",
      ...(canGroupEdit && change),
    });
  }
  // What is under the pointer while a record is dragged: another record
  // (before or after it, by the half), a group's header or cell (after its
  // last record), a database in the sidebar, or nothing. `boxes` holds the
  // records' boxes for one drag (#777) – not all of them read on every move.
  function rowDropAt(
    point: DragPoint,
    row: Row,
    boxes?: RowBoxes,
  ): RowDrop | { page: string } | null {
    const el = point.target;
    if (!el) return null;
    const target = pageAt(point);
    if (target) return { page: target };
    const root = boardRef.current;
    if (!root?.contains(el)) return null;
    const at = (item: HTMLElement): RowDrop | null =>
      item.dataset.rowId === row.id
        ? null
        : {
            targetId: item.dataset.rowId,
            groupKey: item.dataset.rowGroup,
            placement: placementIn(boxes ? boxes.of(item) : item.getBoundingClientRect(), point.x, point.y),
          };
    const item = el.closest<HTMLElement>("[data-row-id]");
    if (item && root.contains(item)) return at(item);
    const zone = el.closest<HTMLElement>("[data-row-zone]");
    const group = zone && rowZones.current.get(zone.dataset.rowZone!);
    if (group) {
      const last = group.rows.filter((r) => r.id !== row.id).at(-1);
      return {
        targetId: last?.id,
        placement: last ? "after" : "end",
        groupKey: group.key,
        zone: group.key,
      };
    }
    // In the gap between two cards or rows: the nearest one.
    const measured = (boxes || rowBoxes(root)).all();
    const items = [...measured.keys()];
    const near = nearestIndex([...measured.values()], point.x, point.y, 24);
    return near >= 0 ? at(items[near]) : null;
  }
  const busyNowRef = useLiveRef({ order: orderBusy, schema: schemaBusy });
  const pageAt = (point: DragPoint) =>
    point.target?.closest<HTMLElement>("[data-record-drop-page]")?.dataset.recordDropPage ?? null;
  function dropOnPage(row: Row, targetPageId: string, copy: boolean) {
    window.dispatchEvent(
      new CustomEvent<RecordDropDetail>(RECORD_DROP_EVENT, {
        detail: { pageId: page.id, rowId: row.id, targetPageId, copy },
      }),
    );
  }
  function recordOver(targetPageId: string | null) {
    window.dispatchEvent(
      new CustomEvent(RECORD_OVER_EVENT, { detail: { targetPageId } }),
    );
  }
  // Rows, list and feed entries and cards (except on a plain board, see
  // beginCardDrag) by their handle or, with the mouse, the card itself.
  function beginRowDrag(
    e: React.PointerEvent<HTMLElement>,
    row: Row,
    groupKey: string | undefined,
    touch: "hold" | "none",
  ) {
    if (!editable || !viewEditable || !canMoveInGroups(row, groupKey)) return;
    const item = e.currentTarget.closest<HTMLElement>("[data-row-id]");
    if (!item) return;
    let over: string | null = null;
    const boxes = boardRef.current ? rowBoxes(boardRef.current) : undefined;
    const rescroll = (event: Event) => boxes?.scrolled(event.target);
    const tick = dropTicker();
    const clear = () => {
      rowDragging.current = false;
      holdRow(null);
      window.removeEventListener("scroll", rescroll, true);
      setDropHint(null);
      setZoneHint(null);
      if (over) recordOver((over = null));
    };
    startDrag(e, {
      touch,
      // A card's face, without the wrapper around it.
      preview: item.querySelector<HTMLElement>(":scope > .record-card") || item,
      // A card's timer button sits beside its face (#1039).
      decorate: (face) => addTimerCopy(item, face),
      source: item,
      onStart: () => {
        if (busyNowRef.current?.order !== false) return false;
        setKeyLift(null);
        rowDragging.current = true;
        holdRow(row.id);
        boxes?.measure();
        window.addEventListener("scroll", rescroll, { capture: true, passive: true });
      },
      // At most once per frame (modules/ui/ui/pointer-drag.ts); the view
      // renders only when the target changed (#777).
      onMove: (point) => {
        const drop = rowDropAt(point, row, boxes);
        const page = drop && "page" in drop ? drop.page : null;
        if (page !== over) recordOver((over = page));
        if (!drop || "page" in drop) {
          tick(page && `page:${page}`);
          setDropHint(null);
          setZoneHint(null);
          return;
        }
        const hint =
          drop.targetId && drop.placement !== "end"
            ? { id: drop.targetId, groupKey: drop.groupKey, placement: drop.placement }
            : null;
        tick(hint || drop.zone ? `${drop.targetId}|${drop.groupKey}|${drop.placement}|${drop.zone ?? ""}` : null);
        setZoneHint(drop.zone ?? null);
        setDropHint(keepSame<DropHint>(hint));
      },
      onDrop: (point) => {
        const drop = rowDropAt(point, row, boxes);
        clear();
        if (!drop) return;
        if ("page" in drop) {
          dropCommitted();
          return dropOnPage(row, drop.page, point.altKey);
        }
        const move = commitRowDrop(row, groupKey, drop);
        if (move) {
          dropCommitted();
          move.catch(reportError);
        }
      },
      onCancel: clear,
    });
  }
  function dropClass(row: Row, groupKey?: string) {
    return `${
      dropHint?.id === row.id && dropHint.groupKey === groupKey
        ? `order-drop-${dropHint.placement}`
        : ""
    }${keyLift?.rowId === row.id && keyLift.groupKey === groupKey ? " row-lifted" : ""}`;
  }
  // Group headers and cells take a dropped record after their last one.
  function rowZone(group: DatabaseGroup) {
    zones.set(group.key, group);
    return {
      "data-row-zone": group.key,
      "data-zone-hint": zoneHint === group.key ? "" : undefined,
    };
  }
  const hasSelection = selection.size > 0;
  // Only after a render that can move records (#777) – not for a drop
  // hint, a menu or a dialog. A changed width is noticed inside.
  const layout = useMemo(() => ({
    data, view, shown, rowLimit, groupLimits, readerCollapsed, treeCollapsed, editingCell,
    creatingRows, showEmpty, resize, rowId, recordFullWidth, keyLift, hasSelection,
  }), [
    data, view, shown, rowLimit, groupLimits, readerCollapsed, treeCollapsed, editingCell,
    creatingRows, showEmpty, resize, rowId, recordFullWidth, keyLift, hasSelection,
  ]);
  // Records glide to their new places (FLIP) instead of jumping: after a
  // move, a sort or filter change, a move between columns and live changes
  // from others. Positions are relative to the view's content, so scrolling
  // does not count as movement. Nothing glides on the first render, for
  // changes made by typing (search field) or while a pointer is held
  // (resizing, dragging), in large views or with reduced motion.
  useLayoutSync(() => {
    const root = boardRef.current;
    if (!root) return;
    const { data, view } = layout;
    // Mid-drag nothing moves by layout; the drag places the cards itself.
    // A record dragged by its handle only marks its target (no layout), so
    // the census of all records waits for the drop (#777): the positions
    // from before the drag are the ones moved records glide from.
    if (cardDrag.current || (rowDragging.current && pointerHeld())) return;
    // The committed move of a dropped card: cards glide on from where the
    // drag left them on screen.
    let seeds: Map<string, { left: number; top: number }> | undefined;
    const landing = cardLanding.current;
    if (landing && landing.rows !== data.rows) {
      cardLanding.current = null;
      seeds = landing.drag.settle();
    }
    const items = [
      ...root.querySelectorAll<HTMLElement>(
        ".record-card-wrap[data-row-id], tr[data-row-id], .record-list-item[data-row-id]",
      ),
    ];
    if (items.length > 500) {
      cardPositions.current = new Map();
      return;
    }
    const origin = root.getBoundingClientRect();
    const own = Date.now() - lastMove.current < 3000,
      width = root.offsetWidth,
      resized = width !== cardWidth.current;
    cardWidth.current = width;
    const animate =
      items.length <= FLIP_LIMIT &&
      !resized &&
      !prefersReducedMotion() &&
      (own || (!typedRecently() && !pointerHeld()));
    const seen = new Map<string, number>(),
      next = new Map<string, { x: number; y: number }>(),
      previous = cardView.current === view.id ? cardPositions.current : new Map<string, { x: number; y: number }>();
    cardView.current = view.id;
    // Rows a long table drew on scrolling (#1417) are not new records.
    const scrolledIn = cardDrawn.current !== virtualDrawn();
    cardDrawn.current = virtualDrawn();
    const fresh: HTMLElement[] = [];
    for (const el of items) {
      const id = el.dataset.rowId!,
        n = seen.get(id) || 0;
      seen.set(id, n + 1);
      const key = `${view.id}:${id}:${n}`,
        at = layoutPosition(el, root, origin),
        seed = n === 0 ? seeds?.get(id) : undefined;
      let before = previous.get(key);
      if (seed) {
        const rect = el.getBoundingClientRect();
        before = { x: at.x + seed.left - rect.left, y: at.y + seed.top - rect.top };
      }
      next.set(key, at);
      if (!animate) continue;
      if (!before) {
        if (previous.size) fresh.push(el);
        continue;
      }
      // Its place may have shifted with the heights measured on the way.
      if (scrolledIn && !own) continue;
      const dx = before.x - at.x,
        dy = before.y - at.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      const moved = own && id === lastMovedId.current;
      if (moved) el.classList.add("row-sliding");
      const glided = glide(el, { x: dx, y: dy }, { duration: moved ? 320 : 220 });
      if (moved) clearAfterSlide(el, glided);
    }
    // Records that came in (a filter loosened, someone else added one)
    // fade in; not a whole page of them.
    if (fresh.length <= 20 && !scrolledIn) for (const el of fresh) appear(el);
    cardPositions.current = next;
  }, [layout]);
  // A card on a plain board: the board opens a gap where it would land
  // (board-card-drag.ts). With the mouse on the card, by touch on its handle
  // once held (a swipe over the handle scrolls the board, #166).
  function beginCardDrag(
    e: React.PointerEvent<HTMLElement>,
    row: Row,
    groupKey: string,
  ) {
    // Reading mode (#1347): the view's order stays as saved, but a card
    // still moves to another column – its record changes, not the view.
    if (!editable || (!viewEditable && !canGroupEdit) || !canMoveInGroups(row, groupKey) || cardDrag.current) return;
    const wrap = e.currentTarget.closest<HTMLElement>(".record-card-wrap"),
      board = e.currentTarget.closest<HTMLElement>(".board");
    if (!wrap || !board) return;
    const x0 = e.clientX,
      y0 = e.clientY;
    let drag: BoardCardDrag | null = null;
    let over: string | null = null;
    const tick = dropTicker();
    startDrag(e, {
      touch: "hold",
      source: null,
      onStart: () => {
        if (busyNowRef.current?.order !== false || cardDrag.current) return false;
        setKeyLift(null);
        drag = startBoardCardDrag({
          board,
          wrap,
          rowId: row.id,
          groupKey,
          x: x0,
          y: y0,
          // The timer button travels in the lifted copy (#1039).
          decorate: (face) => addTimerCopy(wrap, face),
          // Once per target change (board-card-drag.ts), with a tick in
          // the app (#777).
          onHint: (hint) => {
            tick(hint && `${hint.id}|${hint.groupKey}|${hint.placement}`);
            setDropHint(keepSame<DropHint>(hint));
          },
        });
        if (!drag) return false;
        cardDrag.current = drag;
      },
      onMove: (point) => {
        drag?.move(point.x, point.y);
        const page = pageAt(point);
        if (page !== over) recordOver((over = page));
      },
      onCancel: () => {
        cardDrag.current = null;
        setDropHint(null);
        if (over) recordOver((over = null));
        drag?.cancel();
      },
      onDrop: (point) => {
        cardDrag.current = null;
        setDropHint(null);
        if (over) recordOver((over = null));
        if (!drag) return;
        // Onto a database in the sidebar: the card goes back, the record
        // moves there.
        const target = pageAt(point);
        if (target) {
          drag.cancel();
          dropCommitted();
          return dropOnPage(row, target, point.altKey);
        }
        const drop = drag.drop();
        if (!drop) return;
        const change = groupChange(groupKey, drop.groupKey);
        if (change.group.from !== change.group.to && !canGroupEdit) {
          onError(t("Diese Gruppierung kann nicht bearbeitet werden.", "This grouping cannot be edited."));
          return drag.cancel();
        }
        if (!viewEditable) {
          // Only the column changes: the record gets the column's value,
          // the card goes where the view's saved order puts it.
          drag.cancel();
          const cells = regroupCells(row, change);
          if (!cells) return;
          dropCommitted();
          act({ action: "row.update", rowId: row.id, version: row.version, cells }).catch(reportError);
          return;
        }
        dropCommitted();
        const landed = drag;
        cardLanding.current = { drag: landed, rows: rowsNow.current };
        submitMove({
          viewId: view.id,
          version: versionNow.current,
          rowId: row.id,
          rowVersion: row.version,
          targetId: drop.targetId,
          placement: drop.placement,
          ...(canGroupEdit && change),
        }).finally(() =>
          // React commits the moved data shortly after the request resolves.
          // Without such a re-render (error, or the sort question first) the
          // card returns to its place.
          setTimeout(() => {
            if (cardLanding.current?.drag === landed) {
              cardLanding.current = null;
              landed.cancel();
            }
          }, 250),
        ).catch(reportError);
      },
    });
  }
  // Keyboard: Space on a handle lifts the record, the arrows move it (on a
  // board left and right to the next column), Space or Enter drops it and
  // Escape puts it back. Each step is announced.
  function liftLists(row: Row, groupKey?: string): Pick<KeyLift, "lists" | "across"> {
    if (plainBoard && groupKey !== undefined)
      return {
        lists: groups.map((g) => ({ key: g.key, label: g.label, ids: g.rows.map((r) => r.id) })),
        across: true,
      };
    const siblings =
      groupKey !== undefined
        ? allGroups.find((g) => g.key === groupKey)?.rows || rowZones.current.get(groupKey)?.rows || []
        : shown;
    return { lists: [{ key: groupKey, ids: siblings.map((r) => r.id) }], across: false };
  }
  function liftSizes(lift: Pick<KeyLift, "lists" | "rowId">) {
    return lift.lists.map((l) => l.ids.filter((id) => id !== lift.rowId).length + 1);
  }
  function liftSlot(lift: KeyLift, at?: KeyPosition) {
    if (at === undefined) at = lift.at;
    const list = lift.lists[at.list];
    const others = list.ids.filter((id) => id !== lift.rowId);
    return { list, ...slotFor(others, at.index) };
  }
  function announceLift(lift: KeyLift, title: string) {
    const size = liftSizes(lift)[lift.at.list],
      label = lift.lists[lift.at.list].label,
      position = lift.at.index + 1;
    setOrderStatus(
      label
        ? t(`${title}: Position ${position} von ${size} in „${label}“.`, `${title}: position ${position} of ${size} in “${label}”.`)
        : t(`${title}: Position ${position} von ${size}.`, `${title}: position ${position} of ${size}.`),
    );
  }
  function handleKey(e: React.KeyboardEvent<HTMLElement>, row: Row, groupKey?: string) {
    const title = cellText(row.cells[fields[0].id]) || t("Ohne Titel", "Untitled");
    const lift = keyLift?.rowId === row.id && keyLift.groupKey === groupKey ? keyLift : null;
    if (!lift) {
      if (e.key !== " " || e.altKey || e.ctrlKey || e.metaKey || !editable || orderBusy) return false;
      e.preventDefault();
      e.stopPropagation();
      const { lists, across } = liftLists(row, groupKey);
      const list = Math.max(0, lists.findIndex((l) => l.key === groupKey));
      const index = Math.max(0, lists[list].ids.indexOf(row.id));
      const next: KeyLift = { rowId: row.id, groupKey, lists, across, from: { list, index }, at: { list, index } };
      setKeyLift(next);
      setOrderStatus(
        t(
          `${title} angehoben. Position ${index + 1} von ${liftSizes(next)[list]}. Pfeiltasten verschieben, Leertaste oder Eingabe legt ab, Escape bricht ab.`,
          `${title} lifted. Position ${index + 1} of ${liftSizes(next)[list]}. Arrow keys move, Space or Enter drops, Escape cancels.`,
        ),
      );
      return true;
    }
    if (e.key === "Tab") {
      setKeyLift(null);
      setDropHint(null);
      return false;
    }
    const step = keyboardStep(lift.at, e.key, liftSizes(lift), lift.across);
    if (step.command === "none") return false;
    e.preventDefault();
    e.stopPropagation();
    if (step.command === "move") {
      const next = { ...lift, at: step.position };
      setKeyLift(next);
      const same = next.at.list === next.from.list && next.at.index === next.from.index;
      const slot = liftSlot(next);
      setDropHint(
        !same && slot.targetId
          ? { id: slot.targetId, groupKey: slot.list.key, placement: slot.placement }
          : null,
      );
      announceLift(next, title);
      return true;
    }
    setKeyLift(null);
    setDropHint(null);
    if (step.command === "cancel" || (lift.at.list === lift.from.list && lift.at.index === lift.from.index)) {
      setOrderStatus(
        step.command === "cancel"
          ? t(`Verschieben von ${title} abgebrochen.`, `Moving ${title} cancelled.`)
          : t(`${title} bleibt an seiner Position.`, `${title} stays where it was.`),
      );
      return true;
    }
    const slot = liftSlot(lift);
    commitRowDrop(row, groupKey, {
      targetId: slot.targetId,
      placement: slot.placement,
      groupKey: slot.list.key,
    })?.finally(() => {
      // The handle was disabled while saving: the focus comes back to it.
      setTimeout(() => {
        revealRow(boardRef.current, row.id);
        boardRef.current
          ?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(row.id)}"] .row-order-handle`)
          ?.focus();
      });
    }).catch(reportError);
    return true;
  }
  function orderHandle(row: Row, groupKey?: string) {
    if (!viewEditable || !canMoveInGroups(row, groupKey)) return null;
    const siblings =
      groupKey !== undefined
        ? rowsOfGroup(groupKey) || []
        : shown;
    const index = siblings.findIndex((r) => r.id === row.id);
    return (
      <button
        type="button"
        className="row-order-handle"
        aria-label={t(`Eintrag verschieben: ${cellText(row.cells[fields[0].id]) || t("Ohne Titel", "Untitled")}`, `Move record: ${cellText(row.cells[fields[0].id]) || t("Ohne Titel", "Untitled")}`)}
        title={t("Ziehen (auf Touchscreens kurz halten) oder Position wählen · Leertaste hebt an, Pfeiltasten verschieben · Alt + Pfeil hoch/runter", "Drag (on touch screens hold briefly) or choose a position · Space lifts, arrow keys move · Alt + arrow up/down")}
        aria-keyshortcuts="Space Alt+ArrowUp Alt+ArrowDown"
        aria-pressed={keyLift?.rowId === row.id && keyLift.groupKey === groupKey ? true : undefined}
        disabled={orderBusy}
        // Held to lift it: the drawer's edge swipe leaves it alone.
        data-no-edge-swipe=""
        onPointerDown={(e) => {
          e.stopPropagation();
          if (plainBoard && groupKey !== undefined) beginCardDrag(e, row, groupKey);
          else beginRowDrag(e, row, groupKey, "hold");
        }}
        onClick={(e) => {
          e.stopPropagation();
          openMove(row, groupKey);
        }}
        onBlur={() => {
          if (keyLift?.rowId === row.id) {
            setKeyLift(null);
            setDropHint(null);
          }
        }}
        onKeyUp={(e) => {
          // Space lifts; it does not also open the position dialog.
          if (e.key === " ") e.preventDefault();
        }}
        onKeyDown={(e) => {
          if (handleKey(e, row, groupKey)) return;
          if (e.altKey && ["ArrowUp", "ArrowDown"].includes(e.key)) {
            e.preventDefault();
            e.stopPropagation();
            const target = siblings[index + (e.key === "ArrowUp" ? -1 : 1)];
            if (target)
              moveTo(
                row,
                target.id,
                e.key === "ArrowUp" ? "before" : "after",
                groupKey,
              ).catch(reportError);
          }
        }}
      >
        <DotsSixVertical size={17} aria-hidden="true" />
      </button>
    );
  }
  // The edit of that cell ends – not one opened meanwhile (#711).
  function closeCell(rowId: string, fieldId: string, groupKey?: string) {
    setEditingCell((open) => (open && open.rowId === rowId && open.fieldId === fieldId && open.groupKey === groupKey ? null : open));
  }
  // `keepOpen`: the cell's editor stays (a multi-select's search, #423).
  async function updateCell(row: Row, field: Field, value: CellValue, keepOpen = false) {
    if (JSON.stringify(row.cells[field.id]) === JSON.stringify(value)) return;
    // The cell's edit this change came from (the same cell opened again
    // meanwhile is a new one and stays open).
    const session = editingCell;
    const result = await act({
      action: "row.update",
      rowId: row.id,
      version: row.version,
      cells: { [field.id]: value },
    });
    // Only the cell that was saved closes: on a slow connection another one
    // (the next cell, after the record's title) may be open by now.
    if (result && !keepOpen) setEditingCell((open) => (open && open === session && open.rowId === row.id && open.fieldId === field.id ? null : open));
    return result;
  }
  // In a linked view filtered by "Relation = this record" (#649) the new
  // record is related to the record the view sits in – also when the
  // property is hidden in the view.
  function creationCells(given: Row["cells"], rawTemplate = false) {
    const cells = { ...given, ...thisRecordCells(view, fields, data.thisRecord, given, data.readOnlyFields) };
    // In a filtered view the record gets the values the filters ask for
    // (#828), so it does not vanish from the view; the server checks them
    // and leaves out what this person may not set. What is given wins.
    const filterCells: Row["cells"] = rawTemplate
      ? {}
      : Object.fromEntries(Object.entries(cellsFromFilters(fields, resolveMe(view, fields, userId), data.readOnlyFields)).filter(([key]) => !(key in cells)));
    return { cells, filterCells };
  }
  async function createRow(
    cells: Row["cells"] = {},
    open = true,
    templateId?: string | null,
    // Editing a template: its placeholders stay (as the current names).
    rawTemplate = false,
    // The record's own ID, where the caller needs it before the answer.
    rowIdOverride?: string,
  ) {
    const withTemplate = templateId || (templateId !== null && data.rowTemplates?.some((t) => t.is_default));
    // The id is chosen here (#608): the record is shown (modules/app-shell/optimistic-
    // commands.ts) and its dialog opens at once, while the server creates
    // it; what is changed in it meanwhile waits behind the creation
    // (modules/databases/row-queue.ts). Until the server has it, the parts it loads –
    // the document, comments and the like – wait; with a template, which
    // only the server fills in, the whole record does.
    const prepared = creationCells(cells, rawTemplate);
    cells = prepared.cells;
    const filterCells = prepared.filterCells;
    const id = rowIdOverride ?? crypto.randomUUID();
    let reportRefusal: (() => void) | undefined;
    const created = rowChange({
      action: "row.create",
      rowId: id,
      // Only a text title is called "Neue Aufgabe" (a date or number title
      // starts empty and the record opens with it focused, #529); a
      // computed one takes no value.
      cells: withTemplate || titleMode(fields[0]) !== "text" ? cells : { [fields[0].id]: newRecordTitle, ...cells },
      ...(Object.keys(filterCells).length > 0 && { filterCells }),
      templateId,
      // Dates of placeholders ({{Heute}}) and of "Heute" defaults (#411)
      // in the person's time zone.
      timeZone: browserZone(),
      ...(rawTemplate && { rawTemplate: true }),
    }, sendCommand).catch((error) => {
      if (error) reportRefusal = () => reportError(error, { toast: true });
      return null;
    });
    setCreatingRows((current) => new Map(current).set(id, withTemplate ? "template" : "blank"));
    if (open) {
      setFreshRowId(id);
      setRowId(id);
    }
    const r = await created;
    setCreatingRows((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
    // Refused: the record is gone again, and so is its dialog; the server's
    // message as a toast – shown in the dialog, it would go with it.
    if (!r) {
      setFreshRowId((fresh) => (fresh === id ? null : fresh));
      if (rowIdNowRef.current === id) setRowId(null);
      reportRefusal?.();
    }
    return r;
  }
  // "+ New row" below the table: the row appears in place and its title is
  // typed at once, no dialog (the row's "Open" opens the record). A title
  // that is no plain text (a date, a derived one) still opens the record.
  const [inlineNewRow, setInlineNewRow] = useState<string | null>(null);
  // The appended record is drawn only when it lands in view: not in a grouped,
  // sorted or paged table, nor past the rows drawn so far – there the record
  // opens as a dialog, as before.
  const inlineRowShows = !groupField && !view.sorts.length && !pageSize && !paging.window && shown.length < rowLimit;
  // The new record as the view first sees it (createRow, and the shown
  // record of modules/app-shell/optimistic-commands.ts): does the search or
  // a filter its values do not meet hide it?
  function newRowFound(given: Row["cells"]) {
    const { cells, filterCells } = creationCells(given);
    const withTemplate = data.rowTemplates?.some((t) => t.is_default);
    // A default template's values are the server's: with a search or a
    // filter they may hide the record, so it opens as a dialog.
    if (withTemplate && (appliedQuery || activeFilterCount)) return false;
    const named = withTemplate ? cells : { [fields[0].id]: newRecordTitle, ...cells };
    const at = new Date().toISOString().replace("T", " ").slice(0, 19);
    const row: Row = {
      id: "new",
      page_id: page.id,
      cells: withDefaults(fields, { ...filterCells, ...named }, { creator: userId, now: Date.now(), timeZone: browserZone() }),
      position: Number.MAX_SAFE_INTEGER,
      created_at: at,
      updated_at: at,
      created_by: userId,
      updated_by: userId,
      version: 1,
    };
    const labels = { members, sprints: data.database.settings?.sprints, me: userId, ...(!!searchField && { searchIn: searchField }) };
    return queryRows([row], fields, resolveThisRecord(view, fields, data.thisRecord), appliedQuery, related, data.relatedSchemas, new Date(filterNow), labels).length > 0;
  }
  async function createInlineRow(cells: Row["cells"] = {}) {
    // Hidden at once by the search or the filters: the record opens as a
    // dialog, so what was made is seen.
    if (titleMode(fields[0]) !== "text" || phoneLayout || !inlineRowShows || !newRowFound(cells)) return createRow(cells);
    const id = crypto.randomUUID();
    setInlineNewRow(id);
    setEditingCell({ rowId: id, fieldId: fields[0].id });
    const created = await createRow(cells, false, undefined, false, id);
    if (!created) setEditingCell((open) => (open?.rowId === id ? null : open));
    return created;
  }
  // The "+" at a row's left: a row right below it, its title typed at once.
  // Moved there once the server has it – not in a sorted view (the sort
  // decides where it lands), a group's row stays in its group.
  async function insertRowBelow(after: Row, groupKey?: string) {
    const group = groupKey !== undefined && canGroupEdit && groupField ? allGroups.find((g) => g.key === groupKey) : undefined;
    const cells = group && groupField ? { [groupField.id]: groupCellValue(groupField, group.value) } : {};
    // A nested (sub-group) key, a group that cannot be set or one whose
    // drawn rows end before the new one: the record opens as a dialog.
    const groupShows = groupKey === undefined ? inlineRowShows : !!group && group.rows.length < (groupLimits[group.key] ?? ROW_STEP);
    if (titleMode(fields[0]) !== "text" || phoneLayout || !groupShows) return createRow(cells);
    const id = crypto.randomUUID();
    // Hidden at once by the search or the filters: the record opens as a
    // dialog, and is still moved below the row once the server has it.
    const hidden = !newRowFound(cells);
    if (!hidden) {
      setInlineNewRow(id);
      setEditingCell({ rowId: id, fieldId: fields[0].id, groupKey });
    }
    const created = await createRow(cells, hidden, undefined, false, id);
    if (!created) {
      if (!hidden) setEditingCell((open) => (open?.rowId === id ? null : open));
      return created;
    }
    if (view.sorts.length || groupKey !== undefined) return created;
    for (let i = 0; i < 20 && !currentRow(id); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    // A reorder still saving would drop this move (submitMove): wait for it.
    while (orderPending.current && orderSaving.current) await Promise.allSettled([orderSaving.current]);
    const row = currentRow(id);
    if (row) await moveTo(row, after.id, "after");
    return created;
  }
  // A record template on an existing record; the previous text becomes a
  // version that "Undo" restores (modules/app-shell/undo.ts).
  async function applyTemplate(rowId: string, templateId: string, mode: ApplyMode) {
    await flushOpenDocuments();
    const result = await act({
      action: "row.template.apply",
      rowId,
      templateId,
      mode,
      timeZone: browserZone(),
      snapshotId: crypto.randomUUID(),
    });
    if (!result) return false;
    // The record's text has a new version: load it fresh, not the kept copy.
    appCache().delete(rowKey(page.id, rowId));
    setDocumentRevision((n) => n + 1);
    return true;
  }
  async function uploadFile(file: File): Promise<string> {
    if (file.size > 10 * 1024 * 1024)
      throw new Error(t(`${file.name}: maximal 10 MB pro Datei.`, `${file.name}: at most 10 MB per file.`));
    requireConnection();
    const body = new FormData();
    body.set("pageId", page.id);
    body.set("file", file);
    const response = await postUpload(body, { headers: idempotencyHeaders() });
    const result: { url: string; placeholder?: PlaceholderInfo; error?: string } = await response.json();
    if (!response.ok) throw new Error(serverMessage(result.error) || t("Upload fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."));
    primePlaceholder(result.url, result.placeholder);
    return result.url;
  }
  // Chips of options; the workspace's tags with their colours (#79).
  // Own options with their colours (#242), others as before.
  function chipClass(f: Field | undefined, value: string) {
    return choiceChipClass(f, value, (name) => tagByName(tagOptions.tags, name).color);
  }
  // A chip whose colour its menu changes (right-click, #242).
  const optionsEditable = editable && allowFieldChanges;
  function optionData(f: Field | undefined, value: string) {
    return optionsEditable && hasOwnOptions(f) && f!.options?.includes(value) ? { "data-option-field": f!.id, "data-option": value } : {};
  }
  // An option typed into a select or multi-select that is not there yet
  // (#423): added to the property as from the column header or a new board
  // column, so colours, versions and the server's checks work as there.
  async function createOption(fieldId: string, name: string) {
    const current = databaseRef.current;
    const f = current.fields.find((x) => x.id === fieldId);
    if (!f || !hasOwnOptions(f) || f.options?.some((o) => foldOption(o) === foldOption(name))) return false;
    const saved = await updateSchema(
      current.fields.map((x) => (x.id === fieldId ? { ...x, options: [...(x.options || []), name] } : x)),
      current.views,
      undefined,
      Math.max(current.version, expectedVersion.current),
    );
    return !!saved;
  }
  // The search of select and multi-select values; creating only for people
  // who may change the properties.
  const optionPicker = (f: Field) => ({
    create: optionsEditable && hasOwnOptions(f) ? (name: string) => createOption(f.id, name) : undefined,
  });
  // "+ Create …" in a relation's picker (#1517): the record is made with
  // row.create in the related database, as its own "+ New" does (defaults,
  // the default record template, automations), and stays closed. Straight to
  // `mutate`, not through the record's queue (modules/databases/row-queue.ts): nobody edits
  // it yet, and a refused attempt may be tried again with the same id.
  const relationCreate = (f: Field) => {
    const target = f.type === "relation" ? f.relationPage : undefined;
    if (!target || !data.relatedCreate?.includes(target)) return undefined;
    return {
      database: target === page.id ? page.title : pages.find((p) => p.id === target)?.title || "",
      create: async (rowId: string, title: string) =>
        !!(await mutate({ action: "row.create", pageId: target, rowId, cells: { title }, timeZone: browserZone() })),
    };
  };
  // The filter in a relation's picker (#1694), by the properties of the
  // related database this person sees (the server sends no others).
  const relationFilter = (f: Field) => {
    const target = f.type === "relation" ? f.relationPage : undefined;
    if (!target) return undefined;
    const offered = relationFilterFields(target === page.id ? fields : data.relatedSchemas?.[target]);
    return offered.length ? { pageId: target, fields: offered, Bar: RelationFilterBar, initial: initialPickerFilter(f, offered) } : undefined;
  };
  // "+ Add a property" in an open record: the types of the table header's
  // dialog; one chosen creates the property at once (a type that needs
  // settings opens that dialog with name and type filled in) and the value
  // of the open record takes the focus.
  const recordPropertyTypes = Object.entries(fieldNames)
    .filter(([k]) => k !== "sla" && moduleShownIn(hiddenModules, FIELD_MODULE[k]) && !(k === "aliases" && fields.some((f) => f.type === "aliases")))
    .map(([k, n]) => ({ id: k, label: t(n[0], n[1]) }));
  async function addRecordProperty(type: string, name: string) {
    if (!isFieldType(type) || !editable || !allowFieldChanges) return;
    const base = name || t(...fieldNames[type]);
    let unique = base;
    for (let n = 2; fields.some((f) => f.name.toLowerCase() === unique.toLowerCase()); n++) unique = `${base} ${n}`;
    const id = crypto.randomUUID();
    const needsSettings = !["text", "number", "date", "select", "multiselect", "checkbox", "url", "email", "phone", "checklist", "person", "created_at", "updated_at", "created_by", "updated_by", "files"].includes(type);
    if (needsSettings) {
      const draft: typeof fieldDraft = { id, name: unique, type, fromRecord: selected?.id };
      if (type === "id") draft.prefix = suggestedPrefix(page.title);
      setFieldDraft(draft);
      setFieldVersion(data.database.version);
      setFieldError("");
      setNewField(true);
      return;
    }
    const created: Field = { id, name: unique, type };
    if (type === "select" || type === "multiselect") created.options = [];
    const saved = await updateSchema([...fields, created]);
    if (saved) await revealRecordProperty(id);
  }
  async function revealRecordProperty(id: string) {
    // New, it is empty: shown even where empty properties are hidden.
    setShowEmpty(true);
    // The new row appears with the refreshed data: its value takes the focus.
    for (let tries = 0; tries < 30; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const value = document.querySelector<HTMLElement>(`[data-property="${CSS.escape(id)}"] .record-value, [data-property="${CSS.escape(id)}"] .row-property-value :is(button, input, select)`);
      if (value) return value.focus();
    }
  }
  function openFieldSettings(f: Field) {
    setFieldDraft({
      ...f,
      ...(!!f.formula && { formula: rewriteFormulaReferences(f.formula, fields, "display") }),
    });
    setFieldVersion(data.database.version);
    setFieldError("");
    setNewField(true);
  }
  // One option's colour, saved at once; "Undo" puts the previous one back.
  async function setOptionColor(fieldId: string, option: string, color: OptionColor) {
    const f = fields.find((x) => x.id === fieldId);
    if (!f || optionColor(f, option) === color) return;
    const previous = { ...f.optionColors };
    const withColors = (colors: Record<string, OptionColor>) => (list: Field[]) =>
      list.map((x) => (x.id === fieldId ? { ...x, optionColors: colors } : x));
    const saved = await updateSchema(withColors({ ...previous, [option]: color })(fields));
    if (saved)
      showUndo(t(`„${option}“ ist jetzt ${colorLabel(color, t)}.`, `“${option}” is now ${colorLabel(color, t).toLowerCase()}.`), () =>
        updateSchema(withColors(previous)(databaseRef.current.fields), databaseRef.current.views, undefined, databaseRef.current.version),
      );
  }
  // A value of the folded record properties (#186): a small chip, named
  // for screen readers.
  function summaryChip(r: Row, f: Field) {
    const v = r.cells[f.id];
    let text = "";
    let className = "record-properties-chip";
    if (f.type === "select" || f.type === "multiselect") {
      const values = (Array.isArray(v) ? v : [v]).filter((x) => x !== null && x !== undefined && String(x).trim());
      text = values.length > 1 ? `${values[0]} +${values.length - 1}` : String(values[0] ?? "");
      className = `${chipClass(f, String(values[0] ?? ""))} page-tag-small record-properties-chip`;
    } else if (f.type === "date") text = isCellText(v) ? formatFieldDate(v, f) : "";
    else if (f.type === "person") {
      const ids = Array.isArray(v) ? v : [v];
      text = ids.map((uid) => members.find((m) => m.id === uid)?.name).filter(Boolean).join(", ");
    } else if (f.type === "sprint") text = data.database.settings?.sprints?.find((x) => x.id === v)?.name || "";
    if (!text) return null;
    return (
      <span key={f.id} className={className} title={`${f.name}: ${text}`}>
        <span className="sr-only">{f.name}: </span>
        {text}
      </span>
    );
  }
  // `place`: a table cell (links open, line breaks as spaces), a card or
  // list entry (a button: no links inside, line breaks as spaces) or a
  // block (the feed: line breaks shown).
  function display(r: Pick<Row, "cells" | "sla">, f: Field, place: "cell" | "button" | "block" = "cell") {
    const v = r.cells[f.id];
    // Formatted text (#126).
    if (isFormattedText(f, fields))
      return cellText(v).trim() ? <InlineText value={cellText(v)} links={place !== "button"} oneLine={place === "button" || (place === "cell" && !wrapCells)} /> : <span className="muted">—</span>;
    if (f.type === "files") {
      const names = new Map((data.files || []).map((x) => [x.url, x.name]));
      const urls = fileUrls(v);
      // "Zellen umbrechen" (#1311): the images as thumbnails that follow
      // the column's width, the other files as chips.
      if (place === "cell" && wrapCells && urls.length > 0) {
        const mimes = new Map((data.files || []).map((x) => [x.url, x.mime]));
        return (
          <FileThumbnails
            files={urls.map((url) => ({ url, name: fileLabel(url, names), image: !!fileIdOf(url) && isViewableImage(mimes.get(url)) }))}
            columnWidth={columnWidth(f)}
            t={t}
            chip={(file) => (
              <span key={file.url} className="file-chip">
                <span className="file-chip-name">{file.name}</span>
              </span>
            )}
          />
        );
      }
      return (
        urls.length > 0 && (
          <span className="file-cell inline-flex flex-wrap gap-fixed-4">
            {urls.slice(0, 3).map((url) => (
              <span key={url} className="file-chip inline-flex items-center gap-fixed-4 min-w-[0] p-[theme(--spacing-fixed-1)_theme(--spacing-fixed-6)] overflow-hidden whitespace-nowrap">
                {data.files
                  ?.find((x) => x.url === url)
                  ?.mime.startsWith("image/") && (
                  <img src={url} alt="" />
                )}
                <span className="file-chip-name min-w-[0] overflow-hidden text-ellipsis">{fileLabel(url, names)}</span>
              </span>
            ))}
            {urls.length > 3 && (
              <span className="muted">+{urls.length - 3}</span>
            )}
          </span>
        )
      );
    }
    if (f.type === "rollup") return <RollupValue field={f} value={v} names={labelContext} />;
    // A checklist by its ticked items, as calendars say it: "1/3".
    if (f.type === "checklist") return cellLabel(f, v, labelContext) || <span className="muted">—</span>;
    // Web, mail and phone links open (issue #67).
    // "Als Symbol" (#1079): web addresses of URL properties as an icon.
    if (isLinkField(f.type))
      return cellText(v).trim() ? <LinkValue type={f.type} value={cellText(v)} icon={showsLinkIcon(f)} /> : <span className="muted">—</span>;
    if (f.type === "sprint") {
      const sprint = data.database.settings?.sprints?.find((s) => s.id === v);
      return sprint ? <span className={`sprint-chip sprint-${sprint.state}`}>{sprint.name}</span> : null;
    }
    // SLA tracking (#1264): the traffic light with the time left.
    if (f.type === "sla") return <SlaChip value={v} info={r.sla} sla={data.database.settings?.sla} compact={place === "button"} />;
    if (f.type === "time") {
      const spent = isCellNumber(v) ? v : 0;
      const estimate = f.estimateField ? Number(r.cells[f.estimateField]) : NaN;
      if (!spent && !Number.isFinite(estimate)) return null;
      return (
        <span className={`time-cell [font-variant-numeric:tabular-nums]${Number.isFinite(estimate) && spent > estimate * 3600 ? " over" : ""}`}>
          {formatDuration(spent)}
          {Number.isFinite(estimate) && <span className="muted"> / {estimate} h</span>}
        </span>
      );
    }
    if (f.type === "progress")
      return isCellNumber(v) ? (
        <span className="progress-cell inline-flex items-center gap-fixed-8 [font-variant-numeric:tabular-nums] [font-size:var(--text-md)]" title={`${Math.round(v * 100)} %`}>
          <span className="progress-track overflow-hidden [background:var(--hover)]">
            <span style={{ width: `${Math.round(v * 100)}%` }} />
          </span>
          {Math.round(v * 100)} %
        </span>
      ) : null;
    if (["person", "created_by", "updated_by"].includes(f.type)) {
      // One person or several ("Mehrere Personen", #535): each with the avatar.
      const people = personIds(v)
        .map((id) => members.find((m) => m.id === id))
        .filter((u): u is MemberProfile => !!u);
      if (!people.length) return <span className="muted">—</span>;
      if (people.length === 1)
        return (
          <span className="person-cell">
            <Avatar name={people[0].name} userId={people[0].id} small />
            {people[0].name}
          </span>
        );
      return (
        <span className="person-cells inline-flex flex-wrap items-center gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-10)] min-w-[0] max-w-full">
          {people.map((u) => (
            <span key={u.id} className="person-cell">
              <Avatar name={u.name} userId={u.id} small />
              {u.name}
            </span>
          ))}
        </span>
      );
    }
    if (f.type === "select" || f.type === "multiselect") {
      const values = Array.isArray(v) ? v : v ? [v] : [];
      return (
        <span className="tags">
          {values.map((s, i) => (
            <span
              key={String(s) + i}
              className={chipClass(f, String(s))}
              {...optionData(f, String(s))}
              // A deep tag path shortened ("…/Skin/Eczema", #1045), whole in the title.
              title={isTagField(f) && tagLabel(String(s)) !== String(s) ? String(s) : undefined}
            >
              {isTagField(f) && <TagSymbol icon={tagByName(tagOptions.tags, String(s)).icon} />}
              {isTagField(f) ? tagLabel(String(s)) : String(s)}
            </span>
          ))}
        </span>
      );
    }
    if (f.type === "checkbox")
      return (
        <span className={`check-display ${v ? "checked" : ""}`}>
          {/* Bold: a thin tick on the coloured box read poorly (#1347). */}
          {!!v && <Check size={12} weight="bold" />}
        </span>
      );
    if (f.type === "relation") {
      const ids = Array.isArray(v) ? v : [];
      // Each related record links to its own entry.
      return (
        <span className="relation-links inline-flex flex-wrap gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-8)]">
          {ids.map((rid) => {
            const target = related[f.relationPage || ""]?.find(
              (x) => x.id === rid,
            );
            return target && f.relationPage ? (
              <a
                key={rid}
                href={pageLocationHash({
                  pageId: f.relationPage,
                  rowId: rid,
                })}
                // The record's own icon in front of its title (#190).
                // On cards one without an icon gets a small dot (#1014).
                className={target.icon || place === "button" ? "relation-with-icon" : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  // A plain click stays in this view (#192): a record of
                  // another database opens on top of it; Ctrl/⌘- and
                  // middle clicks keep the link.
                  const how = relationClick(e, f.relationPage!, page.id);
                  if (how === "native") return;
                  e.preventDefault();
                  if (how === "here") setRowId(rid);
                  else relatedRecord.open({ pageId: f.relationPage!, rowId: rid }, e.currentTarget);
                }}
              >
                {target.icon ? (
                  <PageIcon name={target.icon} size={place === "button" ? 13 : 15} className="relation-icon" />
                ) : (
                  place === "button" && <span className="relation-dot" aria-hidden="true" />
                )}
                {cellText(target.cells.title) || t("Ohne Titel", "Untitled")}
              </a>
            ) : (
              <span key={rid} className="muted">
                {t("Nicht verfügbar", "Not available")}
              </span>
            );
          })}
        </span>
      );
    }
    // CRM (#1440, modules/shared/record-contact.ts): dates the server fills in.
    if ((f.type === "last_contact" || f.type === "next_step") && isCellText(v) && v) {
      return (
        <span className="date-cell inline-flex items-center gap-fixed-5 [font-size:var(--text-sm)]">
          <CalendarBlank size={14} />
          <span className="date-cell-text">{formatFieldDate(v, f)}</span>
        </span>
      );
    }
    if (f.type === "date" && v) {
      return (
        <span className="date-cell inline-flex items-center gap-fixed-5 [font-size:var(--text-sm)]">
          <CalendarBlank size={14} />
          <span className="date-cell-text">{formatFieldDate(v, f)}</span>
        </span>
      );
    }
    // Created and edited time in the viewer's time zone, like a date with time.
    if (isTimestampType(f.type) && v) {
      return (
        <span className="date-cell inline-flex items-center gap-fixed-5 [font-size:var(--text-sm)]">
          <CalendarBlank size={14} />
          <span className="date-cell-text">{formatTimestamp(v, f)}</span>
        </span>
      );
    }
    if (f.type === "number" && v !== undefined) {
      if (v === null || v === "") return <span className="muted">—</span>;
      if (f.rollupDisplay && f.rollupDisplay !== "number")
        return <RollupValue field={f} value={Number(v)} />;
      return formatFieldNumber(Number(v), f);
    }
    // "Als Symbol" (#1079): an http(s) address as an icon; any other result
    // shows nothing.
    if (f.type === "formula" && showsLinkIcon(f)) {
      const href = linkIconHref(f, v);
      if (href) return <LinkFileIcon href={href} text={cellText(v)} />;
      return place === "cell" ? <span className="muted">—</span> : null;
    }
    // Formulas with the format "Link" (#1047): an http(s) address opens,
    // like a URL property; any other result stays text.
    if (formulaHref(f, v)) return <LinkValue type="url" value={v} />;
    // Formulas with the format "Datum" and a date result (#1385): like a
    // date property.
    const formulaDate = formulaDateText(f, v);
    if (formulaDate !== null)
      return (
        <span className="date-cell inline-flex items-center gap-fixed-5 [font-size:var(--text-sm)]">
          <CalendarBlank size={14} />
          <span className="date-cell-text">{formulaDate}</span>
        </span>
      );
    // Formulas with a number result take the chosen number format and unit.
    const formulaNumber = formulaNumberText(f, v);
    if (formulaNumber !== null) return formulaNumber;
    return cellText(v) || <span className="muted">—</span>;
  }
  // A record's property, compact (#519): the value as text or chips on a
  // button that opens today's editor (modules/databases/ui/record-property-value.tsx);
  // checkboxes, stars and checklists stay one-tap controls. Values that may
  // not be changed are only shown – with their links.
  function recordValueText(r: Row, f: Field): string {
    const text = valueText(r, f);
    return text.length > 80 ? `${text.slice(0, 79)}…` : text;
  }
  function recordFileLinks(v: CellValue) {
    const names = new Map((data.files || []).map((x) => [x.url, x.name]));
    return (
      <span className="record-value-links">
        {fileUrls(v).map((url) => (
          <a key={url} className="file-chip inline-flex items-center gap-fixed-4 min-w-[0] p-[theme(--spacing-fixed-1)_theme(--spacing-fixed-6)] overflow-hidden whitespace-nowrap" href={url} target="_blank" rel="noreferrer noopener" {...fileImageProps(data.files?.find((x) => x.url === url)?.mime)}>
            {data.files?.find((x) => x.url === url)?.mime.startsWith("image/") && (
              <img src={url} alt="" />
            )}
            <span className="file-chip-name min-w-[0] overflow-hidden text-ellipsis">{fileLabel(url, names)}</span>
          </a>
        ))}
      </span>
    );
  }
  function recordValueDisplay(r: Row, f: Field) {
    const v = r.cells[f.id];
    if (isFormattedText(f, fields)) return <span className="record-value-text"><InlineText value={cellText(v)} links={false} /></span>;
    if (f.type === "date") return isCellText(v) ? formatFieldDate(v, f) : null;
    if (f.type === "relation")
      return (
        <span className="tags">
          {(Array.isArray(v) ? v : []).map((rid) => {
            const target = related[f.relationPage || ""]?.find((x) => x.id === rid);
            return target ? (
              <span key={rid} className="relation-chip inline-flex items-center gap-fixed-4 max-w-full min-h-fixed-22 rounded-control overflow-hidden text-ellipsis whitespace-nowrap underline-offset-3">
                {target.icon && <PageIcon name={target.icon} size={14} className="relation-icon" />}
                {cellText(target.cells.title) || t("Ohne Titel", "Untitled")}
              </span>
            ) : (
              <span key={rid} className="relation-chip inline-flex items-center gap-fixed-4 max-w-full min-h-fixed-22 rounded-control overflow-hidden text-ellipsis whitespace-nowrap underline-offset-3 muted">
                {t("Nicht verfügbar", "Not available")}
              </span>
            );
          })}
        </span>
      );
    if (f.type === "text" || f.type === "aliases") return <span className="record-value-text">{cellText(v)}</span>;
    return display(r, f, "button");
  }
  function recordPropertyValue(r: Row, f: Field) {
    const v = r.cells[f.id];
    const locked = !rowEditable(r) || fieldLocked(r, f);
    // One tap changes these.
    if (f.type === "checkbox" || f.type === "checklist" || (f.type === "number" && f.rollupDisplay === "rating"))
      return (
        <span className={`record-value-direct record-value-${f.type}`}>
          <CellInput field={f} value={v} members={members} related={related} disabled={locked} onChange={(next) => updateCell(r, f, next)} keepRequired />
        </span>
      );
    if (locked)
      return (
        <span className="record-value box-border m-[0] [line-height:1.5] readonly">
          {isEmptyValue(v, f.type) ? (
            <span className="record-value-empty">{t("Leer", "Empty")}</span>
          ) : f.type === "files" ? (
            recordFileLinks(v)
          ) : isFormattedText(f, fields) ? (
            <span className="record-value-text"><InlineText value={cellText(v)} /></span>
          ) : f.type === "text" || f.type === "aliases" ? (
            <span className="record-value-text">{cellText(v)}</span>
          ) : (
            display(r, f, "cell")
          )}
        </span>
      );
    // The full-screen record on phones (#992): its own date sheet – quick
    // choices, a month, the time and the reminder in one place; the
    // reminder shows as a second line under the date.
    if (phoneRecord && f.type === "date") {
      const reminder = phoneReminder(r, f);
      const offset = reminder?.value ? reminder.options.find((o) => o.value === reminder.value)?.label : null;
      const shown = recordValueDisplay(r, f);
      const more = f.id === firstDateId && r.id === selected?.id && dateExtras && (dateExtras.canAddRecurrence || dateExtras.canAddRepeat) ? dateExtras : null;
      return (
        <RecordPropertyValue
          name={f.name}
          text={offset ? t(`${recordValueText(r, f)}, Erinnerung ${offset}`, `${recordValueText(r, f)}, reminder ${offset}`) : recordValueText(r, f)}
          display={
            shown && (
              <span className="phone-date-value inline-flex flex-col items-end gap-fixed-1">
                <span>{shown}</span>
                {offset && (
                  <small>
                    <BellIcon size={12} aria-hidden />
                    {offset}
                  </small>
                )}
              </span>
            )
          }
          editor={(done, leave) => (
            <PhoneDatePanel
              name={f.name}
              value={v}
              allowTime={!f.noTime}
              onChange={(next) => updateCell(r, f, next)}
              reminder={reminder}
              onDone={done}
              extras={
                more && (
                  <>
                    {more.canAddRecurrence && (
                      <button
                        type="button"
                        className="phone-row w-full m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-14)] text-left phone-row-button"
                        onClick={() => {
                          setAddedExtras((x) => ({ ...(x?.rowId === r.id && x), rowId: r.id, recurrence: true, open: "recurrence" }));
                          leave();
                        }}
                      >
                        <span className="phone-row-label flex-1 inline-flex items-center gap-fixed-12 min-w-[0]">
                          <RecurrenceIcon size={18} aria-hidden />
                          <span>{t("Wiederholung", "Recurrence")}</span>
                        </span>
                        <Plus size={16} className="phone-row-chevron" aria-hidden />
                      </button>
                    )}
                    {more.canAddRepeat && (
                      <button
                        type="button"
                        className="phone-row w-full m-[0] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-14)] text-left phone-row-button"
                        onClick={() => {
                          setAddedExtras((x) => ({ ...(x?.rowId === r.id && x), rowId: r.id, repeat: true, open: "repeat" }));
                          leave();
                        }}
                      >
                        <span className="phone-row-label flex-1 inline-flex items-center gap-fixed-12 min-w-[0]">
                          <Repeat size={18} aria-hidden />
                          <span>{t("Wiederkehrende Aufgabe", "Repeating task")}</span>
                        </span>
                        <Plus size={16} className="phone-row-chevron" aria-hidden />
                      </button>
                    )}
                  </>
                )
              }
            />
          )}
        />
      );
    }
    // Values of one choice or one line: the panel closes once it is saved.
    const closes =
      ["sprint", "number", "aliases", "url", "email", "phone"].includes(f.type) ||
      // One person; several (#535) stay open for more.
      (f.type === "person" && !isMultiPerson(f)) ||
      (f.type === "text" && !isFormattedText(f, fields)) ||
      (f.type === "relation" && !!f.parent);
    return (
      <RecordPropertyValue
        name={f.name}
        text={recordValueText(r, f)}
        display={recordValueDisplay(r, f)}
        links={isLinkField(f.type) ? <LinkValue type={f.type} value={cellText(v)} icon={showsLinkIcon(f)} /> : f.type === "files" ? recordFileLinks(v) : undefined}
        wide={f.type === "relation" || f.type === "files" || isFormattedText(f, fields)}
        editor={(done, leave) => (
          <>
          <CellInput
            field={f}
            value={v}
            members={members}
            related={related}
            links
            editing
            onCancel={done}
            formatted={isFormattedText(f, fields)}
            multiline
            optionPicker={optionPicker(f)}
            relationCreate={relationCreate(f)}
            relationFilter={relationFilter(f)}
            onChange={(next) => {
              const result = updateCell(r, f, next);
              if (closes) done();
              return result;
            }}
            keepRequired
            upload={uploadFile}
            files={data.files}
          />
          {f.id === firstDateId && r.id === selected?.id && dateExtras && (dateExtras.canAddRecurrence || dateExtras.canAddRepeat) && (
            // Not set yet, so no rows of their own (#521): added here.
            <span className="record-date-more flex-wrap pt-fixed-6 [border-top:theme(--spacing-fixed-1)_solid_var(--border)]">
              {dateExtras.canAddRecurrence && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setAddedExtras((x) => ({ ...(x?.rowId === r.id && x), rowId: r.id, recurrence: true, open: "recurrence" }));
                    leave();
                  }}
                >
                  <Plus size={13} aria-hidden /> {t("Wiederholung", "Recurrence")}
                </button>
              )}
              {dateExtras.canAddRepeat && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setAddedExtras((x) => ({ ...(x?.rowId === r.id && x), rowId: r.id, repeat: true, open: "repeat" }));
                    leave();
                  }}
                >
                  <Plus size={13} aria-hidden /> {t("Wiederkehrende Aufgabe", "Repeating task")}
                </button>
              )}
            </span>
          )}
          </>
        )}
      />
    );
  }
  const galleryConfig = view.gallery || defaultGallery;
  const galleryImages = new Set((data.images || []).map((image) => image.url));
  // No cover boxes while no record has an image (or a colour) to show.
  const galleryCovers = view.type === "gallery" && galleryShowsCovers(shown, galleryConfig, fields, galleryImages);
  // Comments per record, for the count at the foot of a card.
  const commentCounts = new Map<string, number>();
  for (const c of data.comments || []) if (c.row_id) commentCounts.set(c.row_id, (commentCounts.get(c.row_id) || 0) + 1);
  // The quiet "+ New" card at the end of a gallery (or of its section).
  function galleryNewCard(group?: DatabaseGroup) {
    return (
      <button
        type="button"
        className="gallery-new-card"
        title={group ? t(`Eintrag in ${group.label} hinzufügen`, `Add record in ${group.label}`) : undefined}
        onClick={() =>
          createRow(group && groupField && canGroupEdit ? { [groupField.id]: groupCellValue(groupField, group.value) } : {}).catch(reportError)
        }
      >
        <Plus size={16} aria-hidden />
        {newRecordTitle}
      </button>
    );
  }
  function card(r: Row, groupKey?: string, renameGroup = groupKey) {
    const renaming = renamingCard === renameKey(r, renameGroup);
    const titleText = recordTitleText(r) || t("Ohne Titel", "Untitled");
    const renamable = rowEditable(r) && titleMode(fields[0]) === "text" && !fieldLocked(r, fields[0]);
    const comments = commentCounts.get(r.id) || 0;
    const body = (
      <>
        {galleryCovers && (
          <GalleryCover
            key={
              galleryImage(r, galleryConfig, fields, galleryImages) || "empty"
            }
            url={galleryImage(r, galleryConfig, fields, galleryImages)}
            fit={galleryConfig.fit}
            color={galleryColor(r, galleryConfig)}
          />
        )}
        {/* No pictures to show: a quiet area above the title, so the
            gallery still reads as cards. */}
        {view.type === "gallery" && !galleryCovers && <span className="gallery-preview" aria-hidden="true" />}
        <strong>
          {r.icon && <PageIcon name={r.icon} size={16} className="row-icon" />}
          {renaming ? (
            <input
              className="card-title-input"
              autoFocus
              aria-label={t("Titel des Eintrags", "Record title")}
              defaultValue={cellText(r.cells[fields[0].id])}
              onFocus={(e) => e.currentTarget.select()}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  e.currentTarget.value = cellText(r.cells[fields[0].id]);
                  e.currentTarget.blur();
                }
              }}
              onBlur={(e) => {
                const title = e.currentTarget.value;
                setRenamingCard(null);
                if (title !== cellText(r.cells[fields[0].id])) updateCell(r, fields[0], title).catch(reportError);
              }}
            />
          ) : (
            titleText
          )}
        </strong>
        {/* Every visible property with a value (#130) in fixed lines
            (#1014): related records, people, dates, the rest; a checkbox
            ticked or not (#1823). A hidden date stays hidden like any
            other property (#1822). */}
        {(() => {
          const rows = cardRows(cardFields(visibleFields, r.cells, [fields[0].id]));
          return (
            (rows.length > 0 || comments > 0) && (
              <div className="card-properties">
                {rows.map((row) => (
                  <div key={row.kind} className={`card-row card-row-${row.kind}`}>
                    {row.fields.map((f) => (
                      <span key={f.id}>
                        {f.type === "checkbox" ? (
                          <CardCheck name={f.name} checked={r.cells[f.id] === true} state={r.cells[f.id] === true ? t("Abgehakt", "Checked") : t("Nicht abgehakt", "Not checked")} />
                        ) : (
                          display(r, f, "button")
                        )}
                      </span>
                    ))}
                  </div>
                ))}
                {comments > 0 && (
                  <div className="card-row card-row-comments">
                    <span title={t(`${comments} Kommentare`, `${comments} comments`)}>
                      <ChatCircle size={13} aria-hidden />
                      {comments}
                    </span>
                  </div>
                )}
              </div>
            )
          );
        })()}
        {/* Room for the time tracking button (#963). */}
        {timerField && <span className="card-bottom flex items-center justify-between gap-fixed-8" aria-hidden="true" />}
      </>
    );
    return (
      <div
        key={r.id}
        className={`record-card-wrap ${dropClass(r, groupKey)}${timerField ? " has-row-timer" : ""}`}
        data-row-id={r.id}
        data-row-group={groupKey}
      >
        {renaming ? (
          <div className="record-card">{body}</div>
        ) : (
          <button
            className="record-card"
            // The mouse drags the whole card; fingers scroll over it and use
            // the handle.
            onPointerDown={(e) => {
              if (e.pointerType === "touch") return;
              if (plainBoard && groupKey !== undefined) beginCardDrag(e, r, groupKey);
              else beginRowDrag(e, r, groupKey, "none");
            }}
            onClick={() => setRowId(r.id)}
          >
            {body}
          </button>
        )}
        {timerButton(r, titleText)}
        {!renaming && (
          // Pencil and "…" at the top right of the card, on hover or focus
          // (a mouse): the rename in place and the record's menu.
          <span className="card-actions">
            {renamable && (
              <button
                type="button"
                className="icon-button"
                title={t("Titel umbenennen", "Rename")}
                aria-label={t(`Eintrag umbenennen: ${titleText}`, `Rename record: ${titleText}`)}
                onClick={() => setRenamingCard(renameKey(r, renameGroup))}
              >
                <PencilSimple size={14} aria-hidden />
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              title={t("Weitere Aktionen", "More actions")}
              aria-label={t(`Menü des Eintrags: ${titleText}`, `Record menu: ${titleText}`)}
              aria-haspopup="menu"
              onClick={(e) => {
                const at = e.currentTarget.getBoundingClientRect();
                setRecordMenu({ x: at.left, y: at.bottom + 4, rowIds: [r.id] });
              }}
            >
              <DotsThree size={16} weight="bold" aria-hidden />
            </button>
          </span>
        )}
        {editable && orderHandle(r, groupKey)}
      </div>
    );
  }

  // A date's reminder (#521): what it is set to, the offsets that fit the
  // date, a hint, and how to change it; null without a date or reminder.
  function reminderModel(row: Row, field: Field) {
    const value = row.cells[field.id];
    const reminder = data.reminders?.find(
      (r) => r.rowId === row.id && r.fieldId === field.id,
    );
    if (!validDateValue(value) && !reminder) return null;
    const offsets = reminderOffsets(value);
    const target =
      reminder && reminderTarget(value, reminder.offset, reminder.timeZone);
    // A done record (#1025) is not reminded of; the reminder stays for when it is open again.
    const paused = !!reminder && isDone(doneRule(fields, data.database.settings), row.cells);
    const hint = !reminder
      ? ""
      : paused
        ? t("Erledigt – Erinnerung pausiert", "Done – reminder paused")
        : !target
        ? t("Diese Erinnerung passt nicht zum aktuellen Datum und ist inaktiv.", "This reminder does not fit the current date and is inactive.")
        : target.epochMilliseconds < Date.now() - ARM_GRACE_MS
          ? t("Der Erinnerungszeitpunkt liegt in der Vergangenheit.", "The reminder time is in the past.")
          : t(`Erinnerung am ${displayDateTime(target.epochMilliseconds, reminder.timeZone)}`, `Reminder on ${displayDateTime(target.epochMilliseconds, reminder.timeZone)}`);
    const options: { value: string; label: string; disabled?: boolean }[] = [
      { value: "", label: t("Keine Erinnerung", "No reminder") },
      ...(reminder && !offsets.includes(reminder.offset)
        ? [{ value: String(reminder.offset), label: reminderLabel(reminder.offset, !isTimed(value)), disabled: true }]
        : []),
      ...offsets.map((o) => ({ value: String(o), label: reminderLabel(o, isTimed(value)) })),
    ];
    const change = async (next: string) => {
      setReminderBusy(true);
      const work = async () => {
        await act({
          action: "reminder.set",
          rowId: row.id,
          fieldId: field.id,
          offset: next === "" ? null : Number(next),
          timeZone: reminder?.timeZone || browserZone(),
        });
      };
      await work().finally(() => {
        setReminderBusy(false);
      });
    };
    return { reminder, value, options, hint, change, paused };
  }
  // In the date sheet of the full-screen record on phones (#992).
  function phoneReminder(row: Row, field: Field): PhoneReminder | null {
    const model = reminderModel(row, field);
    if (!model) return null;
    return {
      value: model.reminder ? String(model.reminder.offset) : "",
      options: model.options,
      hint: model.hint,
      disabled: reminderBusy || !validDateValue(model.value),
      onChange: (next) => model.change(next).catch(reportError),
    };
  }
  function reminderControl(row: Row, field: Field) {
    const model = reminderModel(row, field);
    if (!model) return null;
    const { reminder, value, options, hint, change, paused } = model;
    // Several dates with a reminder row: each says which one (#521).
    const rows = recordFields.filter(
      (d) => d.type === "date" && (validDateValue(row.cells[d.id]) || data.reminders?.some((x) => x.rowId === row.id && x.fieldId === d.id)),
    ).length;
    return (
      <label className="row-property [font-weight:400] reminder-property">
        <span className="row-property-name min-w-[0]">
          <BellIcon size={13} aria-hidden />
          <span className="row-property-label min-w-[0]">{reminderRowLabel(t("Erinnerung", "Reminder"), field.name, rows)}</span>
        </span>
        <span className={`reminder-choice gap-fixed-4${paused ? " paused" : ""}`}>
          <Select
            aria-label={t(`Erinnerung für ${field.name}`, `Reminder for ${field.name}`)}
            disabled={reminderBusy || !validDateValue(value)}
            value={reminder ? String(reminder.offset) : ""}
            onChange={(e) => change(e.target.value).catch(reportError)}
          >
            {options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
          </Select>
          {hint && <small className="muted">{hint}</small>}
        </span>
      </label>
    );
  }
  async function setGroupsCollapsed(keys: string[], value: boolean) {
    if (!viewEditable) {
      setReaderCollapsed((previous) => ({
        ...previous,
        ...Object.fromEntries(
          keys.map((key) => [
            JSON.stringify([view.id, view.groupBy, key]),
            value,
          ]),
        ),
      }));
      return;
    }
    const next = new Set(groupSettings.collapsed);
    for (const key of keys) {
      if (value) next.add(key);
      else next.delete(key);
    }
    if (next.size > 1000) {
      onError(t("Maximal 1.000 eingeklappte Gruppen je Ansicht.", "At most 1,000 collapsed groups per view."));
      return;
    }
    await updateView({
      groupSettings: { ...groupSettings, collapsed: [...next] },
    });
  }
  // The eye of a group in the group list: its column is left out of the
  // board while hidden, its records stay.
  async function hideGroups(keys: string[], value: boolean) {
    if (!viewEditable) return;
    const next = new Set(groupSettings.hidden);
    for (const key of keys) {
      if (value) next.add(key);
      else next.delete(key);
    }
    if (next.size > 1000) {
      onError(t("Maximal 1.000 ausgeblendete Gruppen je Ansicht.", "At most 1,000 hidden groups per view."));
      return;
    }
    await updateView({ groupSettings: { ...groupSettings, hidden: [...next] } });
  }
  const hideGroup = (key: string, value: boolean) => hideGroups([key], value);
  async function moveGroup(key: string, target: number, list: DatabaseGroup[] = groups) {
    if (!viewEditable) return;
    const order = moveGroupOrder(
      list.map((g) => g.key),
      groupSettings.order,
      key,
      target,
    );
    if (!order) return;
    await updateView({
      groupSettings: { ...groupSettings, sort: "manual", order },
    });
  }
  // A group's "…" at the right of a board column's header or a gallery's
  // section header, on hover or focus: fold it, move it, hide it, hide the
  // counts, open the group settings and pick the option's colour.
  function boardColumnMenu(group: DatabaseGroup, section = false) {
    const index = groups.findIndex((g) => g.key === group.key);
    const colorable =
      optionsEditable &&
      !!groupField &&
      (groupField.type === "select" || groupField.type === "multiselect") &&
      !isTagField(groupField) &&
      group.value !== null &&
      !group.missing;
    const current = colorable ? optionColor(groupField, group.label) : undefined;
    return (
      <Dropdown.Root>
        <Dropdown.Trigger asChild>
          <button
            type="button"
            className="icon-button column-menu"
            title={section ? t("Gruppe", "Group") : t("Spalte", "Column")}
            aria-label={t(`Menü der Gruppe ${group.label}`, `Menu of group ${group.label}`)}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <DotsThree size={16} weight="bold" aria-hidden />
          </button>
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown group-menu" align="end" sideOffset={4}>
            {viewEditable && !compact && (
              <Dropdown.Item className="dropdown-item" onSelect={() => (phoneBar ? choosePhoneSheet("group") : phoneLayout ? setGroupChipOpen(true) : openViewSettings("group"))}>
                <SlidersHorizontal aria-hidden />
                <span>{t("Gruppen bearbeiten", "Edit groups")}</span>
              </Dropdown.Item>
            )}
            {viewEditable && (
              <Dropdown.Item
                className="dropdown-item"
                disabled={schemaBusy}
                onSelect={() => updateView({ groupSettings: { ...groupSettings, hideCounts: groupSettings.hideCounts ? undefined : true } }).catch(reportError)}
              >
                <Hash aria-hidden />
                <span>{groupSettings.hideCounts ? t("Anzahl anzeigen", "Show count") : t("Anzahl ausblenden", "Hide count")}</span>
              </Dropdown.Item>
            )}
            {!section && (
              <Dropdown.Item className="dropdown-item" disabled={schemaBusy} onSelect={() => setGroupsCollapsed([group.key], true).catch(reportError)}>
                <CaretRight aria-hidden />
                <span>{t("Spalte einklappen", "Collapse column")}</span>
              </Dropdown.Item>
            )}
            {viewEditable && (
              <>
                <Dropdown.Item className="dropdown-item" disabled={schemaBusy || index <= 0} onSelect={() => moveGroup(group.key, index - 1).catch(reportError)}>
                  {section ? <CaretUp aria-hidden /> : <CaretLeft aria-hidden />}
                  <span>{section ? t("Nach oben verschieben", "Move up") : t("Nach links verschieben", "Move to the left")}</span>
                </Dropdown.Item>
                <Dropdown.Item className="dropdown-item" disabled={schemaBusy || index >= groups.length - 1} onSelect={() => moveGroup(group.key, index + 1).catch(reportError)}>
                  {section ? <CaretDown aria-hidden /> : <CaretRight aria-hidden />}
                  <span>{section ? t("Nach unten verschieben", "Move down") : t("Nach rechts verschieben", "Move to the right")}</span>
                </Dropdown.Item>
                {!compact && (
                  <Dropdown.Item className="dropdown-item" disabled={schemaBusy} onSelect={() => hideGroup(group.key, true).catch(reportError)}>
                    <EyeSlash aria-hidden />
                    <span>{t("Gruppe ausblenden", "Hide group")}</span>
                  </Dropdown.Item>
                )}
              </>
            )}
            {colorable && groupField && (
              <>
                <Dropdown.Separator className="dropdown-separator" />
                <Dropdown.Label className="dropdown-label">{t("Farben", "Colours")}</Dropdown.Label>
                {OPTION_COLORS.map((color) => (
                  <Dropdown.CheckboxItem
                    key={color}
                    className="dropdown-item"
                    checked={current === color}
                    disabled={schemaBusy}
                    onSelect={() => setOptionColor(groupField.id, group.label, color).catch(reportError)}
                  >
                    <span className={`option-swatch opt-${color}`} aria-hidden />
                    <span>{colorLabel(color, t)}</span>
                    {current === color && <Check className="dropdown-check" aria-hidden />}
                  </Dropdown.CheckboxItem>
                ))}
              </>
            )}
          </MenuContent>
        </Dropdown.Portal>
      </Dropdown.Root>
    );
  }
  const groupChip = (g: DatabaseGroup) => (
    <span className={g.missing ? "tag tag-choice group-missing" : g.value === null ? `tag tag-choice tag-${legacyOptionColor(g.label)}` : chipClass(groupField, g.label)}>
      {g.value !== null && groupField && isTagField(groupField) && <TagSymbol icon={tagByName(tagOptions.tags, g.label).icon} />}
      {g.label}
    </span>
  );
  // What the Group chip adds on a board: the colour switch, the list of
  // columns (reorder, eye, "Hide all") and "+ New group".
  const canAddGroup =
    viewEditable &&
    !!groupField &&
    (groupField.type === "select" || groupField.type === "multiselect") &&
    (!isTagField(groupField) || tagOptions.createTags);
  // A new column of the workspace's tags is a new tag (#79); otherwise a new
  // option of the grouping property.
  async function addBoardGroupOption(name: string) {
    if (!groupField) return null;
    if (isTagField(groupField)) {
      const saved = await act({ action: "tag.save", workspaceId: page.workspace_id, name });
      if (saved !== null) await onRefresh().catch((error) => reportError(error, { toast: true }));
      return saved;
    }
    return updateSchema(
      fields.map((f) => (f.id === groupField.id ? { ...f, options: [...(f.options || []), name] } : f)),
    );
  }
  const boardGroupPanel =
    (view.type === "board" || view.type === "gallery") && groupField ? (
      <BoardGroupList
        items={listedGroups.map((g) => ({ key: g.key, chip: groupChip(g), label: g.label, hidden: hiddenGroups.has(g.key) }))}
        editable={viewEditable}
        busy={schemaBusy}
        tint={tintColumns}
        onTint={view.type === "board" ? (on) => updateView({ tintColumns: on ? undefined : false }).catch(reportError) : undefined}
        onHide={(keys, value) => hideGroups(keys, value).catch(reportError)}
        onMove={(key, target) => moveGroup(key, target, listedGroups).catch(reportError)}
        add={
          canAddGroup && groupField ? (
            <AddBoardGroup row disabled={schemaBusy} existing={groupField.options || []} onAdd={addBoardGroupOption} />
          ) : null
        }
      />
    ) : undefined;
  function groupMoveButtons(group: DatabaseGroup, horizontal = false) {
    if (!viewEditable) return null;
    const index = groups.findIndex((g) => g.key === group.key);
    const Before = horizontal ? CaretLeft : CaretUp;
    const After = horizontal ? CaretRight : CaretDown;
    const before = horizontal ? t("nach links", "to the left") : t("nach oben", "up");
    const after = horizontal ? t("nach rechts", "to the right") : t("nach unten", "down");
    return (
      <span className="group-move inline-flex gap-(--action-gap)">
        <button
          className="icon-button"
          aria-label={t(`Gruppe ${group.label} ${before} verschieben`, `Move group ${group.label} ${before}`)}
          title={t(`Gruppe ${before} verschieben`, `Move group ${before}`)}
          disabled={schemaBusy || index <= 0}
          onClick={() => moveGroup(group.key, index - 1).catch(reportError)}
        >
          <Before size={14} />
        </button>
        <button
          className="icon-button"
          aria-label={t(`Gruppe ${group.label} ${after} verschieben`, `Move group ${group.label} ${after}`)}
          title={t(`Gruppe ${after} verschieben`, `Move group ${after}`)}
          disabled={schemaBusy || index >= groups.length - 1}
          onClick={() => moveGroup(group.key, index + 1).catch(reportError)}
        >
          <After size={14} />
        </button>
      </span>
    );
  }
  // View tabs move sideways: before or after the tab under the pointer.
  // Fingers keep scrolling the tabs; a long press opens the view menu with
  // "Move left/right".
  function beginViewDrag(e: React.PointerEvent<HTMLElement>, id: string) {
    if (!viewEditable) return;
    const tab = e.currentTarget;
    const dropAt = (point: DragPoint) => {
      const over = point.target?.closest<HTMLElement>(".database-tabs [data-view-id]");
      const beside = over?.dataset.viewId;
      if (!over || !beside || beside === id) return null;
      return { id: beside, after: placementIn(over.getBoundingClientRect(), point.x, point.y, "x") === "after" };
    };
    startDrag(e, {
      touch: "none",
      preview: tab,
      source: tab,
      onStart: () => {
        setDraggedView(id);
      },
      onMove: (point) => setViewDrop(dropAt(point)),
      onDrop: (point) => {
        const drop = dropAt(point);
        setViewDrop(null);
        setDraggedView(null);
        if (drop) reorderView(id, drop.id, drop.after)?.catch(reportError);
      },
      onCancel: () => {
        setViewDrop(null);
        setDraggedView(null);
      },
    });
  }
  // Table columns: dropped on another column, before it (as before).
  function beginFieldDrag(e: React.PointerEvent<HTMLElement>, id: string) {
    if (!viewEditable) return;
    const header = e.currentTarget;
    const dropAt = (point: DragPoint) => {
      const target = point.target?.closest<HTMLElement>("th[data-field-id]")?.dataset.fieldId;
      return target && target !== id ? target : null;
    };
    const { clientX: x, clientY: y, pointerType } = e;
    startDrag(e, {
      preview: header,
      source: header,
      onMove: (point) => setFieldDrop(dropAt(point)),
      onDrop: (point) => {
        const target = dropAt(point);
        setFieldDrop(null);
        if (target) moveColumn(id, target).catch(reportError);
        // A finger held on the header and let go where it was: its menu (#796).
        else if (pointerType === "touch" && Math.hypot(point.x - x, point.y - y) < 12) setHeaderMenu({ x, y, id });
      },
      onCancel: () => setFieldDrop(null),
    });
  }
  const columnAt = (x: number, y: number) =>
    document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>(".board-column[data-group-key]")?.dataset.groupKey;
  // A board column by its header (mouse) or its handle (touch, once held);
  // the board scrolls sideways at its edges.
  function beginColumnDrag(e: React.PointerEvent<HTMLElement>, group: DatabaseGroup) {
    if (!viewEditable) return;
    const column = e.currentTarget.closest<HTMLElement>(".board-column");
    startDrag(e, {
      touch: e.currentTarget.classList.contains("group-drag") ? "hold" : "none",
      preview: column?.querySelector<HTMLElement>(":scope > header") || column,
      source: column,
      onStart: () => busyNowRef.current?.schema === false,
      onMove: (point) => {
        const target = columnAt(point.x, point.y);
        setGroupDrop(target && target !== group.key ? target : null);
      },
      onDrop: (point) => {
        setGroupDrop(null);
        const target = columnAt(point.x, point.y),
          index = groups.findIndex((x) => x.key === target);
        if (target !== group.key && index >= 0) moveGroup(group.key, index).catch(reportError);
      },
      onCancel: () => setGroupDrop(null),
    });
  }
  // A group's calculations. With a single one the column is clear – the
  // footer shows the same calculation below it – so its name is only read
  // out (and in the tooltip); with several each says its column (#1347).
  function summaries(rows: Row[]) {
    const list = visibleFields.flatMap((f) => {
      const summary = columnSummary(
        f,
        rows,
        calculationFor(view.calculations, f.id),
      );
      return summary ? [{ f, text: summaryText(summary, f, t) }] : [];
    });
    const named = list.length > 1;
    return list.map(({ f, text }) => (
      <span key={f.id} title={named ? undefined : `${f.name}: ${text}`}>
        {named ? `${f.name}: ` : <span className="sr-only">{f.name}: </span>}
        {text}
      </span>
    ));
  }
  // The rows of a long table (a group's, or all of them), drawn near the
  // visible part only (#1417). Kept drawn: the open record and the row of
  // the edited cell or lifted handle. `more`: a window of a large database
  // stands for more records than it has loaded.
  // Screen readers get each row's place in the whole table (aria-rowindex,
  // counted while the table renders: the header, then the rows and the
  // groups' own rows in their order).
  const tableRows = { last: 1 };
  function virtualRows(rows: Row[], render: (r: Row, at?: number) => ReactNode, key?: string, more = 0) {
    const from = tableRows.last + 1;
    tableRows.last += rows.length + more;
    const colSpan = Math.max(1, visibleFields.length + (editable ? 2 : 0));
    return (
      <VirtualRows
        key={key}
        first={Math.max(0, 40 - from)}
        keys={rows.map((r) => r.id)}
        total={rows.length + more}
        render={(i) => render(rows[i], from + i)}
        notPrinted={(n) => (
          <tr key="not-printed">
            <td colSpan={colSpan}>{t(`${n} weitere Einträge sind nicht mitgedruckt.`, `${n} more records are not printed.`)}</td>
          </tr>
        )}
        colSpan={colSpan}
        keep={[selected?.id, editingCell?.rowId, keyLift?.rowId]}
        onNeed={more ? loadUntil : undefined}
      />
    );
  }
  function nestedRows(
    group: DatabaseGroup,
    render: (r: Row, key: string, renameGroup?: string, at?: number) => ReactNode,
    table: boolean,
  ) {
    const list = subgroups.get(group.key);
    if (!list && virtual) return virtualRows(group.rows, (r, at) => render(r, group.key, undefined, at));
    if (!list) {
      const limit = groupLimits[group.key] ?? ROW_STEP;
      return (
        <>
          {group.rows.slice(0, limit).map((r) => render(r, group.key))}
          {group.rows.length > limit && (
            <MoreRows
              table={table}
              colSpan={Math.max(1, visibleFields.length + (editable ? 2 : 0))}
              remaining={group.rows.length - limit}
              onMore={() =>
                setGroupLimits((current) => ({ ...current, [group.key]: limit + ROW_STEP }))
              }
            />
          )}
        </>
      );
    }
    return list.map((sg) => {
      const key = nestedKey(group.key, sg.key),
        header = subgroupHeader(group, sg);
      tableRows.last++;
      return (
        <Fragment key={key}>
          {table ? (
            <tr className="database-group-row database-subgroup-row">
              <th
                colSpan={Math.max(1, visibleFields.length + (editable ? 2 : 0))}
              >
                {header}
              </th>
            </tr>
          ) : (
            header
          )}
          {!subCollapsed(group.key, sg.key) &&
            deepRows(sg.rows, [group, sg], render, table, key)}
        </Fragment>
      );
    });
  }
  // Levels 3 to 5 below a subgroup. Moves keep addressing the first two
  // levels; new records take the values of every level.
  function deepRows(
    rows: Row[],
    path: DatabaseGroup[],
    render: (r: Row, key: string, renameGroup?: string, at?: number) => ReactNode,
    table: boolean,
    key: string,
  ): ReactNode {
    const field = deeperFields[path.length - 2];
    if (!field) {
      const renameGroup = pathCollapseKey(path.map((group) => group.key));
      return virtual ? virtualRows(rows, (r, at) => render(r, key, renameGroup, at), key) : rows.map((r) => render(r, key, renameGroup));
    }
    return databaseGroups(rows, field, related, members, undefined, labelContext)
      .filter((g) => g.rows.length)
      .map((g) => {
        const keys = [...path.map((p) => p.key), g.key],
          closed = collapsed(pathCollapseKey(keys)),
          header = deepHeader([...path, g], closed);
        tableRows.last++;
        return (
          <Fragment key={JSON.stringify(keys)}>
            {table ? (
              <tr className="database-group-row database-subgroup-row">
                <th
                  colSpan={Math.max(
                    1,
                    visibleFields.length + (editable ? 2 : 0),
                  )}
                >
                  {header}
                </th>
              </tr>
            ) : (
              header
            )}
            {!closed && deepRows(g.rows, [...path, g], render, table, key)}
          </Fragment>
        );
      });
  }
  function deepCells(path: DatabaseGroup[]) {
    const levels = [groupField, subField, ...deeperFields];
    return Object.fromEntries(
      path.map((g, i) => [levels[i]!.id, groupCellValue(levels[i]!, g.value)]),
    );
  }
  function deepHeader(path: DatabaseGroup[], closed: boolean) {
    const g = path.at(-1)!,
      where = path
        .slice(0, -1)
        .map((p) => p.label)
        .join(" / ");
    const level = path.length;
    const canCreate =
      canSubEdit &&
      deeperFields
        .slice(0, level - 2)
        .every((f) => fieldWritable(rights, f));
    return (
      <div
        className={`database-group-header database-subgroup-header database-group-level-${level}`}
        role="group"
        aria-label={t(`Gruppe ${g.label} in ${where}`, `Group ${g.label} in ${where}`)}
      >
        <button
          className="group-toggle"
          aria-expanded={!closed}
          aria-label={closed ? t(`Gruppe ${g.label} in ${where} ausklappen`, `Expand group ${g.label} in ${where}`) : t(`Gruppe ${g.label} in ${where} einklappen`, `Collapse group ${g.label} in ${where}`)}
          disabled={schemaBusy}
          onClick={() =>
            setGroupsCollapsed(
              [pathCollapseKey(path.map((p) => p.key))],
              !closed,
            ).catch(reportError)
          }
        >
          <CaretRight
            size={13}
            style={{ transform: closed ? undefined : "rotate(90deg)" }}
          />
          <span className={g.missing ? "group-missing" : undefined}>{g.label}</span>
          <span className="muted">{g.rows.length}</span>
        </button>
        <span className="group-summary flex gap-fixed-12 [font-size:var(--text-sm)]">{summaries(g.rows)}</span>
        {canCreate && (
          <button
            className="icon-button"
            title={t(`Eintrag in ${where} / ${g.label} hinzufügen`, `Add record in ${where} / ${g.label}`)}
            onClick={() => createRow(deepCells(path))}
          >
            <Plus size={16} />
          </button>
        )}
      </div>
    );
  }
  // Board swimlane cells: sections for levels 3 to 5.
  function deepCards(
    rows: Row[],
    path: DatabaseGroup[],
    key: string,
  ): ReactNode {
    const field = deeperFields[path.length - 2];
    if (!field) {
      const renameGroup = pathCollapseKey(path.map((group) => group.key));
      return rows.map((r) => card(r, key, renameGroup));
    }
    return databaseGroups(rows, field, related, members, undefined, labelContext)
      .filter((g) => g.rows.length)
      .map((g) => {
        const keys = [...path.map((p) => p.key), g.key],
          closed = collapsed(pathCollapseKey(keys));
        return (
          <section
            key={JSON.stringify(keys)}
            className={`board-card-section database-group-level-${keys.length}`}
            aria-label={t(`Abschnitt ${g.label}`, `Section ${g.label}`)}
          >
            <button
              className="group-toggle"
              aria-expanded={!closed}
              aria-label={closed ? t(`Abschnitt ${g.label} ausklappen`, `Expand section ${g.label}`) : t(`Abschnitt ${g.label} einklappen`, `Collapse section ${g.label}`)}
              disabled={schemaBusy}
              onClick={() =>
                setGroupsCollapsed([pathCollapseKey(keys)], !closed).catch(reportError)
              }
            >
              <CaretRight
                size={12}
                style={{ transform: closed ? undefined : "rotate(90deg)" }}
              />
              <span className={g.missing ? "group-missing" : undefined}>{g.label}</span>
              <span className="muted">{g.rows.length}</span>
            </button>
            {!closed && deepCards(g.rows, [...path, g], key)}
          </section>
        );
      });
  }
  // A gallery section's cards, a step at a time; below a sub-group the levels
  // 3 to 5 with their headers, as in tables and lists. `key` is the group
  // (and sub-group) moves address.
  function galleryCards(rows: Row[], path: DatabaseGroup[], key: string, newCard?: ReactNode): ReactNode {
    const field = path.length > 1 ? deeperFields[path.length - 2] : undefined;
    if (!field) {
      const pathKey = path.length > 2 ? pathCollapseKey(path.map((p) => p.key)) : key;
      const limit = groupLimits[pathKey] ?? ROW_STEP;
      return (
        <div className={`gallery gallery-size-${galleryConfig.size}${galleryCovers ? "" : " gallery-plain"}`}>
          {rows.slice(0, limit).map((r) => card(r, key, pathKey))}
          {rows.length > limit && (
            <MoreRows
              remaining={rows.length - limit}
              onMore={() => setGroupLimits((current) => ({ ...current, [pathKey]: limit + ROW_STEP }))}
            />
          )}
          {newCard}
        </div>
      );
    }
    return databaseGroups(rows, field, related, members, undefined, labelContext)
      .filter((g) => g.rows.length)
      .map((g) => {
        const below = [...path, g],
          closed = collapsed(pathCollapseKey(below.map((p) => p.key)));
        return (
          <Fragment key={g.key}>
            {deepHeader(below, closed)}
            {!closed && galleryCards(g.rows, below, key)}
          </Fragment>
        );
      });
  }
  function subgroupHeader(group: DatabaseGroup, sub: DatabaseGroup) {
    const closed = subCollapsed(group.key, sub.key),
      target = { ...sub, key: nestedKey(group.key, sub.key) };
    return (
      <div
        className="database-group-header database-subgroup-header"
        role="group"
        aria-label={t(`Untergruppe ${sub.label} in ${group.label}`, `Sub-group ${sub.label} in ${group.label}`)}
        {...rowZone(target)}
      >
        <button
          className="group-toggle"
          aria-expanded={!closed}
          aria-label={closed ? t(`Untergruppe ${sub.label} in ${group.label} ausklappen`, `Expand sub-group ${sub.label} in ${group.label}`) : t(`Untergruppe ${sub.label} in ${group.label} einklappen`, `Collapse sub-group ${sub.label} in ${group.label}`)}
          disabled={schemaBusy}
          onClick={() =>
            setGroupsCollapsed(
              [subgroupCollapseKey(group.key, sub.key)],
              !closed,
            ).catch(reportError)
          }
        >
          <CaretRight
            size={14}
            style={{ transform: closed ? undefined : "rotate(90deg)" }}
          />
          <span className={sub.missing ? "group-missing" : undefined}>{sub.label}</span>
          <span className="muted">{sub.rows.length}</span>
        </button>
        <span className="group-summary flex gap-fixed-12 [font-size:var(--text-sm)]">{summaries(sub.rows)}</span>
        {canSubEdit && (
          <button
            className="icon-button"
            title={t(`Eintrag in ${group.label} / ${sub.label} hinzufügen`, `Add record in ${group.label} / ${sub.label}`)}
            onClick={() =>
              createRow({
                [groupField!.id]: groupCellValue(groupField!, group.value),
                [subField!.id]: groupCellValue(subField!, sub.value),
              })
            }
          >
            <Plus size={16} />
          </button>
        )}
      </div>
    );
  }
  // A group's header row in a table or list; a gallery's section header
  // (`section`) shows the coloured chip and a "…" menu instead of the move
  // buttons.
  function groupHeader(group: DatabaseGroup, section = false) {
    return (
      <div
        className={`database-group-header${section ? " gallery-group-header" : ""}`}
        {...rowZone(group)}
      >
        {/* A table's group checkbox stands in the selection column, right
            above the rows' checkboxes and below "select all" (#1347): the
            same structure (handle's room, checkbox) as theirs. */}
        {editable && view.type === "table" && (
          <div className="row-selection-controls group-selection-controls flex items-center justify-center">
            {viewEditable && <span className="row-insert-spacer" aria-hidden="true" />}
            {viewEditable && <span className="row-order-handle-spacer" aria-hidden="true" />}
            <label className="hit-check">
              <input
                type="checkbox"
                aria-label={t(`Gruppe ${group.label} auswählen`, `Select group ${group.label}`)}
                disabled={bulkBusy || !group.rows.length}
                checked={
                  group.rows.length > 0 &&
                  group.rows.every((r) => selection.has(r.id))
                }
                onChange={(e) => {
                  const checked = e.target.checked;
                  setSelection((previous) => {
                    const next = new Map(previous);
                    for (const r of group.rows) {
                      if (checked) next.set(r.id, r.version);
                      else next.delete(r.id);
                    }
                    return next;
                  });
                }}
              />
            </label>
          </div>
        )}
        <button
          className="group-toggle"
          aria-expanded={!collapsed(group.key)}
          aria-label={collapsed(group.key) ? t(`Gruppe ${group.label} ausklappen`, `Expand group ${group.label}`) : t(`Gruppe ${group.label} einklappen`, `Collapse group ${group.label}`)}
          disabled={schemaBusy}
          onClick={() =>
            setGroupsCollapsed([group.key], !collapsed(group.key)).catch(reportError)
          }
        >
          <CaretRight
            size={16}
            style={{
              transform: collapsed(group.key) ? undefined : "rotate(90deg)",
            }}
          />
          {section ? groupChip(group) : <span className={group.missing ? "group-missing" : undefined}>{group.label}</span>}
          {!(section && groupSettings.hideCounts) && <span className="muted">{group.rows.length}</span>}
        </button>
        {!section && <span className="group-summary flex gap-fixed-12 [font-size:var(--text-sm)]">{summaries(group.rows)}</span>}
        {section ? boardColumnMenu(group, true) : groupMoveButtons(group)}
        {editable && canGroupEdit && (
          <button
            className="icon-button"
            title={t(`Eintrag in ${group.label} hinzufügen`, `Add record in ${group.label}`)}
            onClick={() =>
              createRow({
                [groupField!.id]: groupCellValue(groupField!, group.value),
              })
            }
          >
            <Plus size={16} />
          </button>
        )}
      </div>
    );
  }
  // Arrow up/down move between rows, Enter opens the focused row. Typing in
  // a cell editor is left alone.
  function rowKeyDown(e: React.KeyboardEvent<HTMLTableRowElement>, r: Row) {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest("input, textarea, select, [contenteditable=true], .inline-cell")) return;
    const cell = target.closest<HTMLElement>("td[data-keyboard-cell]");
    // The focused row itself (or its title): ⌘D / Ctrl+D duplicates it,
    // Delete or Backspace moves it to the trash (undo in the notice) – the
    // selected records when it is one of them, as in the row's menu.
    // A held key does it once.
    if ((target === e.currentTarget || target.classList.contains("row-title-link")) && rowEditable(r) && !e.altKey && !e.shiftKey && !e.repeat) {
      const mac = isMacPlatform();
      const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const operation = mod && shortcutLetter(e) === "d" ? "duplicate" : !e.metaKey && !e.ctrlKey && (e.key === "Delete" || e.key === "Backspace") ? "delete" : null;
      if (operation) {
        e.preventDefault();
        recordsAction(selection.has(r.id) && selection.size > 1 ? [...selection.keys()] : [r.id], operation).catch(reportError);
        return;
      }
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (cell && target !== cell) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      // A row title remains the table's Tab stop; arrows reach its cells.
      if (!cell && !target.classList.contains("row-title-link")) return;
      const cells = [...e.currentTarget.querySelectorAll<HTMLElement>("td[data-keyboard-cell]")];
      const index = cell ? cells.indexOf(cell) : -1;
      const next = cells[index + (e.key === "ArrowRight" ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); }
      else if (cell && index === 0 && e.key === "ArrowLeft") {
        e.preventDefault();
        e.currentTarget.querySelector<HTMLElement>(".row-title-link")?.focus();
      }
      return;
    }
    if (cell && target === cell && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      cell.click();
      return;
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey) {
      const by = e.key === "ArrowDown" ? 1 : -1;
      // A long table draws only a part of its rows (#1417).
      let next = rowBeside(boardRef.current, e.currentTarget, by);
      if (next === undefined) {
        const rows = [...(boardRef.current?.querySelectorAll<HTMLElement>("tr[data-row-id]") || [])];
        next = rows[rows.indexOf(e.currentTarget) + by];
      }
      if (!next) return;
      e.preventDefault();
      const column = cell ? [...e.currentTarget.querySelectorAll<HTMLElement>("td[data-keyboard-cell]")].indexOf(cell) : -1;
      (column >= 0 ? next.querySelectorAll<HTMLElement>("td[data-keyboard-cell]")[column] : null)?.focus();
      if (column < 0) (next.querySelector<HTMLElement>(".row-title-link") || next).focus();
      if (docked && next.dataset.rowId) setRowId(next.dataset.rowId);
    } else if (e.key === "Enter" && target === e.currentTarget) {
      e.preventDefault();
      setRowId(r.id);
    }
  }
  // The title cell of a table row is edited where it stands (a mouse click
  // on its text) when it is a plain text property of a record one may change.
  const titleEditable = (r: Row) => rowEditable(r) && !phoneLayout && titleMode(fields[0]) === "text" && !fieldLocked(r, fields[0]);
  const titleEditsInPlace = (r: Row) => titleEditable(r) && !!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;
  // The record icon dialog (#788: the page icon dialog's tabs Emoji ·
  // Symbole · Bild), from the open record or from a record's menu.
  function rowIconDialog(row: Row, onClose: () => void) {
    const save = async (icon: string) => {
      if (await act({ action: "row.appearance", rowId: row.id, version: row.version, icon })) onClose();
    };
    return (
      <Modal sheet open title={t("Symbol des Eintrags", "Record icon")} onClose={onClose}>
        <IconChoice
          current={row.icon || ""}
          image={{ pageId: page.id, images: data.images || [] }}
          onSelect={save}
          onRemove={row.icon ? () => save("") : undefined}
        />
      </Modal>
    );
  }
  function tableRow(r: Row, groupKey?: string, tree?: { depth: number; children: number }, at?: number) {
    const title = cellText(r.cells[fields[0].id]) || t("Ohne Titel", "Untitled");
    return (
      <tr
        key={r.id}
        aria-rowindex={at}
        tabIndex={-1}
        className={`${selection.has(r.id) ? "row-selected" : ""}${recordMenu?.rowIds.includes(r.id) ? " row-menu-target" : ""} ${dropClass(r, groupKey)}`}
        data-row-id={r.id}
        data-row-group={groupKey}
        onKeyDown={(e) => rowKeyDown(e, r)}
      >
        {editable && (
          <td className="selection-cell sticky-col" style={{ left: 0 }}>
            <div className="row-selection-controls flex items-center justify-center">
              {viewEditable && (
                <button
                  type="button"
                  className="row-insert-below"
                  aria-label={t(`Zeile unter ${title} einfügen`, `Insert a row below ${title}`)}
                  title={t("Zeile darunter einfügen", "Insert a row below")}
                  disabled={orderBusy}
                  onClick={(e) => {
                    e.stopPropagation();
                    insertRowBelow(r, groupKey).catch(reportError);
                  }}
                >
                  <Plus size={15} aria-hidden="true" />
                </button>
              )}
              {orderHandle(r, groupKey)}
              {/* The label is the checkbox's larger touch area (app/mobile-ux.css). */}
              <label className="hit-check">
                <input
                  type="checkbox"
                  aria-label={t(`${title} auswählen`, `Select ${title}`)}
                  disabled={bulkBusy}
                  checked={selection.has(r.id)}
                  onChange={(e) => selectRow(r, e.target.checked)}
                />
              </label>
            </div>
          </td>
        )}
        {visibleFields.map((f, i) => (
          <td
            key={f.id}
            tabIndex={f.id !== fields[0].id ? -1 : undefined}
            data-keyboard-cell={f.id !== fields[0].id ? "" : undefined}
            className={`${stickyCell(f, i).className}${aiStatus.fresh.has(`${r.id}:${f.id}`) ? " ai-filled" : ""}`.trim() || undefined}
            style={stickyCell(f, i).style}
            title={lockedTitle(f, r)}
            onClick={(e) => {
              // A thumbnail opens its image (#1311), not the cell.
              if (e.target instanceof Element && e.target.closest(".file-thumb")) return;
              // The title: a click on its text edits it (with a mouse; a
              // finger opens the record); "Öffnen" at the cell's end and
              // Enter on it open the record.
              if (f.id === fields[0].id && titleEditsInPlace(r)) {
                cellOpenedByClick.current = true;
                setEditingCell({ rowId: r.id, fieldId: f.id, groupKey });
              } else if (
                !rowEditable(r) ||
                f.id === fields[0].id ||
                computedTypes.includes(f.type) ||
                fieldLocked(r, f)
              )
                setRowId(r.id);
              else if (f.type === "checkbox")
                updateCell(r, f, !r.cells[f.id]).catch(reportError);
              else {
                cellOpenedByClick.current = true;
                setEditingCell({ rowId: r.id, fieldId: f.id, groupKey });
              }
            }}
          >
            {editingCell?.rowId === r.id &&
            editingCell?.fieldId === f.id &&
            editingCell?.groupKey === groupKey &&
            f.type === "date" ? (
              // A date opens its whole editor next to the cell (#607): in
              // the cell it was clipped by narrow columns and, with a time,
              // spilled out of the row.
              <CellPopover label={f.name} display={display(r, f)} onClose={() => setEditingCell(null)}>
                {(active) => (
                  <CellInput
                    field={f}
                    value={r.cells[f.id]}
                    members={members}
                    related={related}
                    onChange={(v) => (active() ? updateCell(r, f, v) : undefined)}
                    dateGrid
                    keepRequired
                  />
                )}
              </CellPopover>
            ) : editingCell?.rowId === r.id &&
              editingCell?.fieldId === f.id &&
              editingCell?.groupKey === groupKey ? (
              <InlineCellEditor
                // Only this cell's edit ends (another may be open by now).
                onClose={() => closeCell(r.id, f.id, groupKey)}
                selectText={inlineNewRow === r.id && f.id === fields[0].id}
                // The first click of a double-click opens the cell; the
                // second one lands on the editor that is now under the
                // pointer (an option of a multi-select) and must not pick it.
                onClickCapture={(e) => {
                  if (cellOpenedByClick.current && e.detail > 1) {
                    e.preventDefault();
                    e.stopPropagation();
                  } else cellOpenedByClick.current = false;
                }}
              >
                <CellInput
                  field={f}
                  value={r.cells[f.id]}
                  members={members}
                  me={userId}
                  related={related}
                  // A multi-select's search stays open for more (#423), several people too (#535).
                  onChange={(v) => updateCell(r, f, v, (f.type === "multiselect" && !f.tagOptions) || isMultiPerson(f))}
                  keepRequired
                  upload={editable ? uploadFile : undefined}
                  files={data.files}
                  links
                  editing
                  formatted={isFormattedText(f, fields)}
                  optionPicker={optionPicker(f)}
                  relationCreate={relationCreate(f)}
                  relationFilter={relationFilter(f)}
                  onCancel={() => {
                    const cell = document.activeElement?.closest<HTMLElement>("td[data-keyboard-cell]");
                    closeCell(r.id, f.id, groupKey);
                    if (cell) requestAnimationFrame(() => cell.isConnected && cell.focus({ preventScroll: true }));
                  }}
                />
              </InlineCellEditor>
            ) : (
              <span
                className={f.id === fields[0].id ? "title-cell" : wrapCells ? (f.type === "files" ? "cell-wrap cell-files" : "cell-wrap") : ""}
                style={tree && f.id === fields[0].id ? { paddingLeft: tree.depth * 18 } : undefined}
              >
                {tree && f.id === fields[0].id && (
                  <button
                    type="button"
                    className="tree-toggle"
                    aria-label={
                      treeCollapsed.has(r.id)
                        ? t(`${tree.children} Unteraufgaben zeigen`, `Show ${tree.children} subtasks`)
                        : t("Unteraufgaben ausblenden", "Hide subtasks")
                    }
                    aria-expanded={!treeCollapsed.has(r.id)}
                    style={{ visibility: tree.children ? "visible" : "hidden" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setTreeCollapsed((current) => {
                        const next = new Set(current);
                        if (next.has(r.id)) next.delete(r.id);
                        else next.add(r.id);
                        return next;
                      });
                    }}
                  >
                    <CaretRight size={12} />
                  </button>
                )}
                {f.id === fields[0].id ? (
                  // The title opens the record: a real button, so Enter and
                  // Space work and the dialog can hand the focus back here.
                  <>
                  <span className="row-title-main" data-editable={titleEditable(r) || undefined}>
                    {r.icon && <PageIcon name={r.icon} size={15} className="row-icon" />}
                    <span className="row-title-text flex-1 min-w-[0]">{display(r, f)}</span>
                    {contentTip(r) && (
                      // The record has content (#1096): the start of its
                      // preview on hover.
                      <span className="row-content-mark" title={contentTip(r)}>
                        <TextAlignLeft size={13} aria-hidden="true" />
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="row-title-link row-open-pill"
                    aria-label={
                      contentTip(r)
                        ? t(`Eintrag öffnen: ${title} (hat Inhalt)`, `Open record: ${title} (has content)`)
                        : t(`Eintrag öffnen: ${title}`, `Open record: ${title}`)
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      setRowId(r.id);
                    }}
                  >
                    <ArrowSquareOut size={12} aria-hidden="true" />
                    <span className="row-open-pill-text" data-label={t("Öffnen", "Open")} aria-hidden="true" />
                  </button>
                  {timerButton(r, title)}
                  </>
                ) : isLinkField(f.type) && rowEditable(r) && !fieldLocked(r, f) ? (
                  <LinkCellDisplay
                    type={f.type}
                    name={f.name}
                    value={cellText(r.cells[f.id])}
                    icon={showsLinkIcon(f)}
                    onEdit={() => setEditingCell({ rowId: r.id, fieldId: f.id, groupKey })}
                  />
                ) : isMissing(f, r.cells) ? (
                  // A required property without a value (#443).
                  <RequiredMissing />
                ) : (
                  display(r, f)
                )}
              </span>
            )}
          </td>
        ))}
        {editable && <td />}
      </tr>
    );
  }
  function listRow(r: Row, groupKey?: string, renameGroup = groupKey) {
    const renaming = renamingCard === renameKey(r, renameGroup);
    const titleText = recordTitleText(r) || t("Ohne Titel", "Untitled");
    const renamable = rowEditable(r) && titleMode(fields[0]) === "text" && !fieldLocked(r, fields[0]);
    const inner = (
      <>
        <span className="record-list-title">
          {r.icon && <PageIcon name={r.icon} size={16} className="row-icon" />}
          {renaming ? (
            <input
              className="card-title-input"
              autoFocus
              aria-label={t("Titel des Eintrags", "Record title")}
              defaultValue={cellText(r.cells[fields[0].id])}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  // The list keeps Escape: the field closes, nothing else.
                  e.stopPropagation();
                  e.currentTarget.value = cellText(r.cells[fields[0].id]);
                  e.currentTarget.blur();
                }
              }}
              onBlur={(e) => {
                const title = e.currentTarget.value;
                setRenamingCard(null);
                if (title !== cellText(r.cells[fields[0].id])) updateCell(r, fields[0], title).catch(reportError);
              }}
            />
          ) : (
            titleText
          )}
        </span>
        <span className="record-list-properties">
          {/* Every visible property with a value: as many as fit into the
              line (#1825), three on phones (app/globals.css). */}
          {cardFields(visibleFields, r.cells, [fields[0].id], { unticked: false }).map((f) => (
            <span key={f.id}>{display(r, f, "button")}</span>
          ))}
        </span>
      </>
    );
    return (
      <div
        key={r.id}
        className={`record-list-item ${dropClass(r, groupKey)}`}
        data-row-id={r.id}
        data-row-group={groupKey}
      >
        {editable && orderHandle(r, groupKey)}
        {renaming ? <div className="record-list-body">{inner}</div> : <button onClick={() => setRowId(r.id)}>{inner}</button>}
        {!renaming && renamable && (
          // The title renamed in place, on hover or focus (a mouse).
          <button
            type="button"
            className="icon-button list-rename"
            title={t("Titel umbenennen", "Rename")}
            aria-label={t(`Eintrag umbenennen: ${titleText}`, `Rename record: ${titleText}`)}
            onClick={() => setRenamingCard(renameKey(r, renameGroup))}
          >
            <PencilSimple size={14} aria-hidden />
          </button>
        )}
        {timerButton(r, titleText)}
      </div>
    );
  }

  // ---- Databases on phones (#992) ----
  const phoneLocked = !!page.locked;
  const phoneReadOnly = data.readOnlyFields || [];
  const phoneTitleFirst = [fields[0], ...orderedFields.filter((f) => f.id !== fields[0]?.id)];
  // A swipe to the right (and its ⋯ entry): complete, reopen, next status.
  function phonePrimary(r: Row) {
    if (!rowEditable(r) || phoneLocked) return null;
    const change = swipeRightChange(fields, phoneFields, r, data.database.settings, phoneReadOnly);
    if (!change || fieldLocked(r, change.field)) return null;
    const label =
      change.kind === "complete"
        ? t("Erledigt", "Done||state")
        : change.kind === "reopen"
          ? t("Wieder öffnen", "Reopen")
          : t(`Auf „${String(change.value)}“ setzen`, `Set to “${String(change.value)}”`);
    // The ⋯ menu names actions: ticking off or reopening; the next status is
    // only the swipe's, the menu has "Status ändern …" with every choice.
    const menu = change.kind === "complete" ? t("Als erledigt markieren", "Mark as done") : change.kind === "reopen" ? label : undefined;
    return { label, menu, done: change.kind !== "reopen", run: () => phoneSwipe(r, change).catch(reportError) };
  }
  // The database's status (a choice): in the ⋯ menu as "Status ändern …".
  const phoneStatusField = [doneRule(fields, data.database.settings)?.field, ...phoneFields].find((f) => f?.type === "select" && !f.ai && !phoneReadOnly.includes(f.id));
  function phoneStatus(r: Row) {
    const f = phoneStatusField;
    if (!f || !rowEditable(r) || phoneLocked || fieldLocked(r, f)) return null;
    return {
      name: f.name,
      label: f.name.trim().toLowerCase() === "status" ? t("Status ändern …", "Change status …") : t(`„${f.name}“ ändern …`, `Change “${f.name}” …`),
      editor: (done: () => void) => phoneQuickEditor(f.id, r.cells[f.id], (value) => {
        updateCell(r, f, value).catch(reportError);
      }, done),
    };
  }
  async function phoneSwipe(r: Row, change: SwipeChange) {
    const before = r.cells[change.field.id];
    const title = recordTitleText(r) || t("Ohne Titel", "Untitled");
    const result = await updateCell(r, change.field, change.value);
    if (!result) return;
    const message =
      change.kind === "complete"
        ? t(`„${title}“ erledigt`, `“${title}” done`)
        : change.kind === "reopen"
          ? t(`„${title}“ wieder offen`, `“${title}” reopened`)
          : t(`„${title}“: ${change.field.name} ist jetzt „${String(change.value)}“`, `“${title}”: ${change.field.name} is now “${String(change.value)}”`);
    showUndo(message, () =>
      act({
        action: "row.update",
        rowId: r.id,
        version: currentRow(r.id)?.version ?? r.version + 1,
        cells: { [change.field.id]: before ?? (change.field.type === "checkbox" ? false : null) },
      }),
    );
  }
  function phoneChips(r: Row) {
    const cells = phoneFields.some((f) => computedTypes.includes(f.type)) ? computedCells(r, fields, related, data.relatedSchemas) : r.cells;
    return phoneFields
      .filter((f) => !isEmptyValue(cells[f.id], f.type))
      .map((f) => (
        <span key={f.id} className="phone-card-chip inline-flex items-center max-w-full min-w-[0]" data-type={f.type}>
          {display({ ...r, cells }, f, "button")}
        </span>
      ));
  }
  function phoneCard(r: Row, groupKey?: string) {
    const canChange = rowEditable(r) && !phoneLocked;
    return (
      <PhoneCard
        key={r.id}
        id={r.id}
        groupKey={groupKey}
        title={recordTitleText(r) || t("Ohne Titel", "Untitled")}
        icon={r.icon ? <PageIcon name={r.icon} size={16} className="row-icon" /> : undefined}
        chips={phoneChips(r)}
        selected={selection.has(r.id)}
        selecting={selection.size > 0}
        docked={dockedId === r.id}
        primary={phonePrimary(r)}
        status={phoneStatus(r)}
        actions={cardActions(t, {
          move: canChange ? () => setTransfer({ rowIds: [r.id], mode: "move" }) : undefined,
          duplicate: editable && !phoneLocked ? () => recordsAction([r.id], "duplicate").catch(reportError) : undefined,
          remove: canChange ? () => act({ action: "row.delete", rowId: r.id }).catch(reportError) : undefined,
        })}
        onOpen={() => setRowId(r.id)}
        onSelect={(on) => selectRow(r, on)}
      />
    );
  }
  // The selection's bar: status, person and date, each with its editor.
  const phoneBulkFields: BulkField[] = (() => {
    if (!phoneCards || !selectionWritable || phoneLocked) return [];
    const open = (f: Field | undefined) => !!f && !computedTypes.includes(f.type) && !lockedFields.has(f.id);
    const rule = doneRule(fields, data.database.settings)?.field;
    const status = [rule, ...phoneFields, ...fields].find((f) => f?.type === "select" && open(f));
    const person = [...phoneFields, ...fields].find((f) => f?.type === "person" && open(f));
    const date = [dateField, ...phoneFields, ...fields].find((f) => f?.type === "date" && open(f));
    return [
      ...(status ? [{ kind: "status" as const, fieldId: status.id, name: status.name }] : []),
      ...(person ? [{ kind: "person" as const, fieldId: person.id, name: person.name }] : []),
      ...(date ? [{ kind: "date" as const, fieldId: date.id, name: date.name }] : []),
    ];
  })();
  async function phoneBulkUpdate(fieldId: string, value: CellValue) {
    if (tooManyRows) return null;
    setBulkBusy(true);
    const count = selectionRows.length;
    const since = toastSerial();
    const result = await act({
      action: "rows.bulk",
      operation: "update",
      rows: selectionRows.map((r) => ({ id: r.id, version: selection.get(r.id) })),
      cells: { [fieldId]: value },
    });
    setBulkBusy(false);
    if (!result) return null;
    setSelection(new Map());
    if (!undoShownSince(since))
      showToast({ text: count === 1 ? t("1 Eintrag aktualisiert.", "1 record updated.") : t(`${count} Einträge aktualisiert.`, `${count} records updated.`) });
    return result;
  }
  // A property's editor in the quick-add and selection sheets.
  const phoneEditor = (fieldId: string, value: CellValue, onChange: (value: CellValue) => void, done?: () => void) => {
    const f = fields.find((x) => x.id === fieldId);
    if (!f) return null;
    return (
      <CellInput
        key={f.id}
        field={f}
        value={value}
        members={members}
        related={related}
        onChange={onChange}
        optionPicker={optionPicker(f)}
        // One choice in a sheet of its own: the options are there at once.
        editing={!!done}
        onCancel={done}
        relationCreate={relationCreate(f)}
        relationFilter={relationFilter(f)}
        upload={uploadFile}
        files={data.files}
        formatted={isFormattedText(f, fields)}
        commit="change"
      />
    );
  };
  // Quick add (#992): each property in a sheet of its own – the date sheet
  // for dates; one choice (a status, a person) closes it at once.
  const phoneQuickEditor = (fieldId: string, value: CellValue, onChange: (value: CellValue) => void, done: () => void) => {
    const f = fields.find((x) => x.id === fieldId);
    if (!f) return null;
    if (f.type === "date")
      return <PhoneDatePanel name={f.name} value={value} allowTime={!f.noTime} onChange={(next) => onChange(next || undefined)} onDone={done} />;
    const once = f.type === "select" || (f.type === "person" && !isMultiPerson(f)) || f.type === "checkbox";
    return (
      <>
        {phoneEditor(
          fieldId,
          value,
          (next) => {
            onChange(next);
            if (once) done();
          },
          f.type === "select" ? done : undefined,
        )}
        <div className="phone-sheet-footer position-sticky z-4 flex items-center justify-end gap-fixed-8 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--modal-bg,_var(--bg))]">
          <button type="button" className="button primary" onClick={done}>
            {t("Fertig", "Done")}
          </button>
        </div>
      </>
    );
  };
  // A value chosen in quick add, as the row shows it.
  const phoneQuickPreview = (fieldId: string, value: CellValue) => {
    const f = fields.find((x) => x.id === fieldId);
    if (!f || isEmptyValue(value, f.type)) return null;
    return display({ cells: { [f.id]: value } }, f, "button");
  };
  // What the bottom bar's "+" opens on a phone, in every view (#1606).
  function phoneQuickAdd() {
    if (!editable || phoneLocked || selection.size > 0) return null;
    const quick = quickAddFields(view, phoneTitleFirst, hiddenFields, phoneReadOnly, data.database.settings);
    return (
      <PhoneQuickAdd
        titleName={fields[0]?.name || t("Titel", "Title")}
        fields={quick.map((f) => ({ id: f.id, name: f.name, icon: <FieldTypeIcon field={f} /> }))}
        editor={phoneQuickEditor}
        preview={phoneQuickPreview}
        onSave={(title, values) => createRow(quickAddCells(fields, title, values), false)}
      />
    );
  }
  function phoneList() {
    const groupedCards = grouped && !treeParent;
    const all = groupedCards ? [] : viewOrder();
    return (
      <section className="phone-cards flex flex-col gap-fixed-8 pb-fixed-72" aria-label={t(`${view.name} – Karten`, `${view.name} – cards`)}>
        {groupedCards
          ? groups
              .filter((g) => g.rows.length || !groupSettings.hideEmpty)
              .map((g) => {
                const folded = phoneFolds.folded(g.key);
                const limit = groupLimits[g.key] ?? ROW_STEP;
                const value = g.value === null || g.value === undefined ? "" : String(g.value);
                return (
                  <section key={g.key} className={`phone-group flex flex-col gap-fixed-8${folded ? " folded" : ""}`} aria-label={g.label}>
                    <PhoneGroupHeader
                      label={g.label}
                      count={g.rows.length}
                      folded={folded}
                      onFold={(next) => phoneFolds.setFolded(g.key, next)}
                      chip={groupField && value && (groupField.type === "select" || groupField.type === "multiselect") ? <span className={chipClass(groupField, value)}>{g.label}</span> : undefined}
                    />
                    {!folded && (
                      <div className="phone-group-cards flex flex-col gap-fixed-8">
                        {g.rows.slice(0, limit).map((r) => phoneCard(r, g.key))}
                        {g.rows.length > limit && (
                          <MoreRows auto remaining={g.rows.length - limit} onMore={() => setGroupLimits((l) => ({ ...l, [g.key]: limit + ROW_STEP }))} />
                        )}
                      </div>
                    )}
                  </section>
                );
              })
          : (
            <>
              {all.slice(0, rowLimit).map((r) => phoneCard(r))}
              {all.length > rowLimit && <MoreRows auto remaining={all.length - rowLimit} onMore={() => setRowLimit((l) => l + ROW_STEP)} />}
              {paging.window && shownCount > data.rows.length && <MoreRows auto remaining={shownCount - data.rows.length} onMore={() => paging.loadMore().catch(reportError)} />}
            </>
          )}
        {selection.size > 0 && (
          <PhoneSelectBar
            count={selection.size}
            fields={phoneBulkFields}
            editor={phoneEditor}
            busy={bulkBusy}
            tooMany={tooManyRows}
            onApply={phoneBulkUpdate}
            onMove={selectionWritable && !phoneLocked ? () => setTransfer({ rowIds: [...selection.keys()], mode: "move" }) : undefined}
            onDelete={selectionWritable && !phoneLocked ? () => recordsAction([...selection.keys()], "delete").catch(reportError) : undefined}
            onClear={() => setSelection(new Map())}
          />
        )}
      </section>
    );
  }
  // The export menu: a button of its own on phones and for readers, an entry of the "…" menu otherwise.
  function exportMenu(sub: boolean) {
    return (
          <DatabaseExportMenu
              sub={sub}
              pageId={page.id}
              title={page.title}
              onError={onError}
              onQrLabels={() => setQrLabels({ rowIds: selection.size ? [...selection.keys()] : null })}
              // A PDF file from the server (#1205): the selected records, else
              // the view's – in the order shown when every record is loaded
              // (also grouped), else filtered, sorted and searched on the server.
              selected={selection.size}
              onPdfTemplates={editable && data.sourceVersion === undefined && data.role !== "viewer" ? () => setPdfTemplates(true) : undefined}
              onPdf={
                data.sourceVersion === undefined
                  ? () => {
                      const shownIds = viewOrder(selection.size ? selection : undefined).map((r) => r.id);
                      const target = selection.size
                        ? { pageId: page.id, rowIds: data.rowsPaged ? [...selection.keys()] : shownIds }
                        : !data.rowsPaged && shownIds.length && shownIds.length <= PDF_MAX_RECORDS
                          ? { pageId: page.id, rowIds: shownIds }
                          : { pageId: page.id, viewId: view.id, query: appliedQuery, ...(!!searchField && { searchIn: searchField }) };
                      requestPrint({
                        kind: "book",
                        download: true,
                        templates: { workspaceId: page.workspace_id, databaseId: page.id },
                        run: (options, templateId) => downloadPdf(target, options, `${exportName(page.title)}.pdf`, templateId),
                      });
                    }
                  : undefined
              }
              // The records' content as a column (#1096): read by the server
              // with the reader's rights – not in an embedded view, whose
              // views the source database does not have.
              contentColumn={data.sourceVersion === undefined}
              onCsv={(content) =>
                paging.window || content
                  ? // Every record of the view, written by the server (modules/api/row-window.ts).
                    (content ? flushOpenDocuments() : Promise.resolve())
                      .then(() => downloadExport(paging.csvUrl(viewCsvFields(view, fields, visibleFields).map((f) => f.id), content), `${page.title}.csv`))
                      .catch((error) => onError(error instanceof Error ? error.message : String(error)))
                  : download(
                      `${page.title}.csv`,
                      // The view's columns, people and records by name (modules/databases/database-csv.ts).
                      databaseCsv(viewCsvFields(view, fields, visibleFields), fields, shown, csvContext()),
                      "text/csv",
                    )
              }
            />
    );
  }
  // "Neu": the button creates a record (from the default template, if any);
  // the chevron beside it lists the record templates, "+ New template" and
  // "Add shortcut to sidebar" (the database as a favourite).
  function newRecordButton() {
    const templates = data.rowTemplates || [];
    return (
      <span className="new-split">
        <button className="button primary compact new-split-main" onClick={() => createRow()}>
          <Plus size={16} />
          {t("Neu", "New")}
        </button>
        <Dropdown.Root>
          <Dropdown.Trigger asChild>
            <button className="button primary compact new-split-more" aria-label={t("Vorlagen für neue Einträge", "Templates for new records")}>
              <CaretDown size={12} weight="bold" aria-hidden="true" />
            </button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown new-templates-menu" align="end" sideOffset={4}>
              <Dropdown.Label className="view-add-menu-title">{t(`Vorlagen für ${page.title || t("Ohne Titel", "Untitled")}`, `Templates for ${page.title || t("Ohne Titel", "Untitled")}`)}</Dropdown.Label>
              {templates.length === 0 && (
                <p className="new-templates-hint">{t("Lege eine wiederverwendbare Vorlage für Einträge dieser Datenbank an.", "Create a reusable template for this database's records.")}</p>
              )}
              {templates.map((template) => (
                <Dropdown.Item key={template.id} className="dropdown-item" onSelect={() => createRow({}, true, template.id).catch(reportError)}>
                  <Copy />
                  <span>{template.name}</span>
                  {!!template.is_default && <small className="dropdown-hint">{t("Standard", "Default")}</small>}
                </Dropdown.Item>
              ))}
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item className="dropdown-item" onSelect={() => createRow({}, true, null).catch(reportError)}>
                <FileIcon />
                <span>{t("Leerer Eintrag", "Empty record")}</span>
              </Dropdown.Item>
              <Dropdown.Item className="dropdown-item" onSelect={() => setManageTemplates(true)}>
                <Plus />
                <span>{t("Neue Vorlage", "New template")}</span>
              </Dropdown.Item>
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item
                className="dropdown-item"
                onSelect={() => {
                  Promise.resolve(mutate({ action: "favorite", pageId: page.id, value: true }))
                    .then(() => showToast({ text: t("In der Seitenleiste abgelegt", "Added to the sidebar") }))
                    .catch(reportError);
                }}
              >
                <SidebarSimple />
                <span>{t("Verknüpfung in der Seitenleiste", "Add shortcut to sidebar")}</span>
              </Dropdown.Item>
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      </span>
    );
  }
  // The toolbar's actions on the right (AI summary, export, import, new,
  // tools); on phones with cards in the tools row.
  function toolbarRightItems(phone = false) {
    // One mail per record of the view (#1441, modules/mail/ui/serial-mail-dialog.tsx).
    const mayMailView = editable && data.sourceVersion === undefined && !!mailClient()?.boot.serial && fields.some((f) => f.type === "email");
    return (
      <>
          {aiSummarize !== "hidden" && (
            <button
              aria-disabled={aiSummarize === "blocked" || undefined}
              aria-label={t("Mit KI zusammenfassen", "Summarise with AI")}
              title={
                aiSummarize === "blocked"
                  ? aiBlockedHint
                  : t(`Mit KI zusammenfassen – die ${shown.length} Einträge dieser Ansicht (mit Filtern)`, `Summarise with AI – the ${shown.length} records of this view (with filters)`)
              }
              onClick={() => {
                if (aiSummarize !== "ok") return;
                setAiSummary({ pageId: page.id, rowIds: shown.map((r) => r.id), title: `${page.title} · ${view.name}`, kind: "database" });
              }}
            >
              <Sparkle size={17} />
            </button>
          )}
          {(phone || !editable) && exportMenu(false)}
          {phone && mayMailView && (
            <button aria-label={t("An diese Ansicht senden …", "Send to this view …")} title={t("An diese Ansicht senden … – eine Mail je Datensatz", "Send to this view … – one mail per record")} onClick={() => setSerialMail(true)}>
              <EnvelopeSimple size={17} />
            </button>
          )}

          {recordLayout.card === "contact" && (
            <ContactsMenu
              pageId={page.id}
              title={page.title}
              editable={editable}
              selected={[...selection.keys()]}
              onChanged={async () => { await onRefresh(); }}
              onError={onError}
            />
          )}
          {editable && onSortInbox && (
            <button className="button compact database-sort-inbox" onClick={onSortInbox} aria-label={t("Eingang sortieren", "Sort the inbox")}>
              <TrayArrowDown size={16} aria-hidden="true" />
              <span className="database-sort-label">{t("Sortieren", "Sort")}</span>
            </button>
          )}
          {editable && (
            <>
              {phone && <DatabaseImportMenu onTable={() => importRef.current?.click()} onFiles={onFilesPick} />}
              {/* A database page on phones: the bottom bar's "+" (quick add)
                  instead (#1606). */}
              {!phoneBar &&
                (phone ? (
                  <button className="button primary compact" onClick={() => createRow()}>
                    <Plus size={16} />
                    {t("Neu", "New")}
                  </button>
                ) : (
                  newRecordButton()
                ))}{" "}
              <DatabaseTools
                onAddProperty={allowFieldChanges ? openProperties : undefined}
                page={page}
                database={data.database}
                members={members}
                editable={editable}
                act={act}
                panel={toolsPanel}
                onPanel={setToolsPanel}
                exportImport={
                  phone ? undefined : (
                    <>
                      {exportMenu(true)}
                      {mayMailView && (
                        <Dropdown.Item className="dropdown-item" onSelect={() => setSerialMail(true)}>
                          <EnvelopeSimple />
                          <span>{t("An diese Ansicht senden …", "Send to this view …")}</span>
                        </Dropdown.Item>
                      )}
                      <DatabaseImportSub onTable={() => importRef.current?.click()} onFiles={onFilesPick ? onFilesPick : undefined} inputRef={importFilesRef} />
                    </>
                  )
                }
                onTemplates={() => setManageTemplates(true)}
                // Not in an embedded view: the source database has it. A
                // bookmarks database writes into its own properties; any
                // other with a URL property opens the dialog.
                onCheckLinks={
                  data.sourceVersion !== undefined
                    ? undefined
                    : hasBookmarkLinks(fields)
                      ? linkCheck.running
                        ? undefined
                        : () => linkCheck.start(shown.map((r) => r.id)).catch(reportError)
                      : editable && fields.some((f) => f.type === "url")
                        ? () => setLinkDialog(true)
                        : undefined
                }
                checkLinksDialog={!hasBookmarkLinks(fields)}
                templates={data.rowTemplates}
                databases={pages.filter((p) => p.kind === "database" && !p.deleted_at && p.workspace_id === page.workspace_id).map((p) => ({ id: p.id, title: p.title, space_id: p.space_id, parent_id: p.parent_id }))}
              />
              {!phone && onFilesPick && <DatabaseImportInput inputRef={importFilesRef} onFiles={onFilesPick} />}
            </>
          )}
      </>
    );
  }
  // "Open records as" and, for the side peek, how it sits beside the view:
  // in the dialog's General page, in the panel's Layout page.
  function openAsRows() {
    return (
      <>
      <SettingsRow label={t("Einträge öffnen als", "Open records as")}>
        <Select
          aria-label={t("Einträge öffnen als", "Open records as")}
          disabled={!viewEditable}
          value={view.recordOpen || ""}
          onChange={(e) =>
            updateView({
              recordOpen: recordOpenModes.find((mode) => mode === e.target.value),
            })
          }
        >
          <option value="">{t(`Wie die Datenbank (${t(recordOpenLabels[recordLayout.open])})`, `Like the database (${t(recordOpenLabels[recordLayout.open])})`)}</option>
          {recordOpenModes.map((mode) => (
            <option key={mode} value={mode}>
              {t(recordOpenLabels[mode])}
            </option>
          ))}
        </Select>
      </SettingsRow>
      {viewRecordMode === "side" && dockableViews.some((type) => type === view.type) && (
        <SettingsRow label={t("Seitenleiste", "Side peek")}>
          <Select
            aria-label={t("Seitenleiste", "Side peek")}
            disabled={!viewEditable}
            value={recordDocks(view.type, view.sidePanel ?? "beside") ? "beside" : "over"}
            onChange={(e) => updateView({ sidePanel: z.enum(["beside", "over"]).parse(e.target.value) })}
          >
            <option value="beside">{t("Daneben – die Ansicht wird schmaler", "Beside – the view narrows")}</option>
            <option value="over">{t("Darüber – über der Ansicht", "Over – on top of the view")}</option>
          </Select>
        </SettingsRow>
      )}
      </>
    );
  }
  // The sections of the view settings: the dialog on phones (General, Date,
  // Columns) and the pages of the panel on larger screens (`panel`: More
  // settings and Date; the name and "Open records as" have their own places there).
  function viewSettingsBody(section: "general" | "date" | "columns", panel: boolean) {
    return (
      <>
      {section === "general" && (
        <SettingsSection
          title={t("Allgemein", "General")}
          hint={
            <span className="view-type-line flex items-center gap-fixed-6">
              {(() => {
                const Icon = viewIcons[view.type];
                return <Icon size={15} aria-hidden="true" />;
              })()}
              {t(...viewTypeNames[view.type])} · {t(...viewTypeHints[view.type])}
            </span>
          }
        >
          {!panel && (
            <SettingsNote>
              {t(
                "Filter, Sortierung, Gruppierung und sichtbare Eigenschaften stellst du über die Leiste oberhalb der Ansicht ein.",
                "Filters, sorting, grouping and visible properties are set from the bar above the view.",
              )}
            </SettingsNote>
          )}
          {(!panel || canSetDefault) && (
            <SettingsGroup title={t("Ansicht", "View")}>
              {!panel && (
                <SettingsRow label={t("Name", "Name")} htmlFor={`view-name-${view.id}`} wide>
                  {/* Saved on Enter, on leaving the field and when the panel
                      closes while it has focus (like the WIP limits, #131). */}
                  <DraftInput
                    id={`view-name-${view.id}`}
                    key={view.id}
                    value={view.name}
                    disabled={!viewEditable}
                    onCommit={(name) => {
                      const next = name.trim();
                      if (next && next !== view.name) updateView({ name: next }).catch(reportError);
                    }}
                  />
                </SettingsRow>
              )}
              {!panel && (
                <SettingsRow label={t("Layout", "Layout")}>
                  <Select
                    aria-label={t("Layout", "Layout")}
                    disabled={!viewEditable}
                    value={view.type}
                    onChange={(e) => {
                      if (isViewType(e.target.value)) changeLayout(e.target.value);
                    }}
                  >
                    {layoutTypes().map((type) => (
                      <option key={type} value={type}>
                        {t(...viewTypeNames[type])}
                      </option>
                    ))}
                  </Select>
                </SettingsRow>
              )}
              {!panel && openAsRows()}
              {canSetDefault && (
                <SettingsToggle label={t("Standardansicht – öffnet sich zuerst", "Default view – opens first")} checked={!!view.default} onChange={() => setDefaultView(view.id).catch(reportError)} />
              )}
            </SettingsGroup>
          )}
          {view.type === "flowlet" && (
            <SettingsGroup title="Flowlet">
              <SettingsRow label={t("Flowlet", "Flowlet")}>
                <FlowletSelect
                  aria-label={t("Flowlet", "Flowlet")}
                  disabled={!viewEditable}
                  blocks={flowletBlocks || []}
                  value={view.flowlet}
                  onChange={(chosen) => updateView({ flowlet: viewPlacement(chosen, view.id) })}
                />
              </SettingsRow>
            </SettingsGroup>
          )}
          {view.type === "study" && (
            <SettingsGroup title={t("Lernen", "Study")}>
              <SettingsRow label={t("Neue Karten", "New cards")}>
                <Select
                  aria-label={t("Neue Karten", "New cards")}
                  disabled={!viewEditable}
                  value={view.study?.mixNew || "mixed"}
                  onChange={(e) => updateView({ study: { ...studyViewSchema.parse(view.study || {}), mixNew: z.enum(["mixed", "after", "before"]).parse(e.target.value) } })}
                >
                  <option value="mixed">{t("Zwischen den Wiederholungen", "Between the reviews")}</option>
                  <option value="before">{t("Vor den Wiederholungen", "Before the reviews")}</option>
                  <option value="after">{t("Nach den Wiederholungen", "After the reviews")}</option>
                </Select>
              </SettingsRow>
              <SettingsRow label={t("Reihenfolge neuer Karten", "Order of new cards")}>
                <Select
                  aria-label={t("Reihenfolge neuer Karten", "Order of new cards")}
                  disabled={!viewEditable}
                  value={view.study?.newOrder || "added"}
                  onChange={(e) => updateView({ study: { ...studyViewSchema.parse(view.study || {}), newOrder: z.enum(["added", "random"]).parse(e.target.value) } })}
                >
                  <option value="added">{t("Wie hinzugefügt", "As added")}</option>
                  <option value="random">{t("Zufällig", "Random")}</option>
                </Select>
              </SettingsRow>
              <SettingsBlock>
                <p className="muted">
                  {t(
                    "Die Filter dieser Ansicht wählen, welche Karten des Stapels sie lernt. Was auf die Karten kommt, gilt für die ganze Datenbank.",
                    "The filters of this view choose which cards of the deck it studies. What goes on the cards applies to the whole database.",
                  )}
                </p>
              </SettingsBlock>
            </SettingsGroup>
          )}
          {view.type === "feed" && (
            <SettingsGroup title={t("Feed-Darstellung", "Feed layout")}>
              <SettingsRow label={t("Dokumentinhalt", "Document content")}>
                <Select
                  aria-label={t("Feed-Dokumentinhalt", "Feed document content")}
                  disabled={!viewEditable}
                  value={(view.feed || defaultFeed).content}
                  onChange={(e) =>
                    updateView({
                      feed: {
                        ...(view.feed || defaultFeed),
                        content: z.enum(["full", "compact", "hidden"]).parse(e.target.value),
                      },
                    })
                  }
                >
                  <option value="full">{t("Vollständig anzeigen", "Show in full")}</option>
                  <option value="compact">{t("Kompakte Textvorschau", "Compact text preview")}</option>
                  <option value="hidden">{t("Ausblenden", "Hide")}</option>
                </Select>
              </SettingsRow>
              {(
                [
                  ["showAuthor", t("Verfasser anzeigen", "Show author")],
                  ["showDate", t("Erstellungsdatum anzeigen", "Show creation date")],
                  ["showComments", t("Kommentaranzahl anzeigen", "Show comment count")],
                ] as const
              )
                .filter(([key]) => commentsShown || key !== "showComments")
                .map(([key, label]) => (
                  <SettingsToggle
                    key={key}
                    label={label}
                    disabled={!viewEditable}
                    checked={(view.feed || defaultFeed)[key]}
                    onChange={(checked) =>
                      updateView({
                        feed: {
                          ...(view.feed || defaultFeed),
                          [key]: checked,
                        },
                      })
                    }
                  />
                ))}
            </SettingsGroup>
          )}
          {view.type === "checklist" && (() => {
            // The checklist (#1050): grouping by a select property, where
            // the done records go and the small properties per line.
            const config = checklistConfig(view);
            const selects = groupableForChecklist(fields);
            const groupBy = selects.some((f) => f.id === view.groupBy) ? view.groupBy! : "";
            const choosable = fields.filter((f) => f.id !== fields[0]?.id && f.id !== checklistRuleNow?.field.id);
            const baseGroups = view.groupSettings || { hideEmpty: false, sort: "manual" as const, collapsed: [] };
            return (
              <SettingsGroup labelled title={t("Checkliste", "Checklist")} className="checklist-settings">
                <SettingsRow label={t("Gruppieren nach", "Group by")}>
                  <Select
                    aria-label={t("Checkliste gruppieren nach", "Group checklist by")}
                    disabled={!viewEditable}
                    value={groupBy}
                    onChange={(e) =>
                      updateView({
                        groupBy: e.target.value || undefined,
                        subGroupBy: undefined,
                        groupLevels: undefined,
                        groupSettings: { ...baseGroups, collapsed: [], order: [], hidden: [] },
                      })
                    }
                  >
                    <option value="">{t("Keine Gruppierung", "No grouping")}</option>
                    {selects.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </Select>
                </SettingsRow>
                {groupBy && (
                  <SettingsToggle
                    label={t("Leere Gruppen ausblenden", "Hide empty groups")}
                    disabled={!viewEditable}
                    checked={!!view.groupSettings?.hideEmpty}
                    onChange={(checked) => updateView({ groupSettings: { ...baseGroups, hideEmpty: checked } })}
                  />
                )}
                <SettingsRow label={t("Erledigte Einträge", "Completed records")}>
                  <Select
                    aria-label={t("Erledigte Einträge", "Completed records")}
                    disabled={!viewEditable}
                    value={config.completed}
                    onChange={(e) => updateView({ checklist: { ...view.checklist, completed: z.enum(["group", "end"]).parse(e.target.value) } })}
                  >
                    <option value="group">{t("Eingeklappt am Ende jeder Gruppe", "Folded at the end of each group")}</option>
                    <option value="end">{t("Eingeklappt am Ende der Liste", "Folded at the end of the list")}</option>
                  </Select>
                </SettingsRow>
                <SettingsBlock>
                  <fieldset className="checklist-meta-setting flex flex-col gap-fixed-6 m-[0] p-[0] [border:0]" disabled={!viewEditable}>
                    <legend>{t(`Unter dem Titel zeigen (bis zu ${CHECKLIST_META_MAX})`, `Show below the title (up to ${CHECKLIST_META_MAX})`)}</legend>
                    {choosable.map((f) => {
                      const on = config.meta.includes(f.id);
                      return (
                        <label key={f.id} className="checkbox-label">
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={!on && config.meta.length >= CHECKLIST_META_MAX}
                            onChange={(e) =>
                              updateView({
                                checklist: {
                                  ...view.checklist,
                                  meta: e.target.checked ? [...config.meta, f.id].slice(0, CHECKLIST_META_MAX) : config.meta.filter((id) => id !== f.id),
                                },
                              })
                            }
                          />
                          {f.name}
                        </label>
                      );
                    })}
                  </fieldset>
                </SettingsBlock>
              </SettingsGroup>
            );
          })()}
          {view.type === "gallery" && (
            <SettingsGroup labelled title={t("Galerie-Cover", "Gallery cover")} className="gallery-settings">
              <SettingsRow label={t("Bildquelle", "Image source")}>
                <Select
                  aria-label={t("Galerie-Bildquelle", "Gallery image source")}
                  disabled={!viewEditable}
                  value={galleryConfig.cover === "field" ? `field:${galleryConfig.fieldId}` : galleryConfig.cover}
                  onChange={(event) =>
                    updateView({
                      gallery: {
                        ...galleryConfig,
                        cover: gallerySources.find((source) => source === event.target.value) ?? "field",
                        fieldId: gallerySources.some((source) => source === event.target.value) ? undefined : event.target.value.slice(6),
                      },
                    })
                  }
                >
                  <option value="none">{t("Keine Bilder", "No images")}</option>
                  <option value="auto">{t("Cover, sonst erstes Bild", "Cover, else first image")}</option>
                  <option value="record">{t("Datensatz-Cover", "Record cover")}</option>
                  <option value="document">{t("Erstes Bild im Eintragsinhalt", "First image in the record content")}</option>
                  {fields
                    .filter((field) => field.type === "files")
                    .map((field) => (
                      <option key={field.id} value={`field:${field.id}`}>
                        {field.name}
                      </option>
                    ))}
                </Select>
              </SettingsRow>
              <SettingsRow label={t("Bilddarstellung", "Image display")}>
                <Select
                  aria-label={t("Galerie-Bilddarstellung", "Gallery image display")}
                  disabled={!viewEditable}
                  value={galleryConfig.fit}
                  onChange={(event) =>
                    updateView({
                      gallery: {
                        ...galleryConfig,
                        fit: z.enum(["cover", "contain"]).parse(event.target.value),
                      },
                    })
                  }
                >
                  <option value="cover">{t("Fläche ausfüllen", "Fill the area")}</option>
                  <option value="contain">{t("Ganzes Bild anzeigen", "Show the whole image")}</option>
                </Select>
              </SettingsRow>
              <SettingsRow label={t("Kartengröße", "Card size")}>
                <Select
                  aria-label={t("Galerie-Kartengröße", "Gallery card size")}
                  disabled={!viewEditable}
                  value={galleryConfig.size}
                  onChange={(event) =>
                    updateView({
                      gallery: {
                        ...galleryConfig,
                        size: z.enum(["small", "medium", "large"]).parse(event.target.value),
                      },
                    })
                  }
                >
                  <option value="small">{t("Klein", "Small")}</option>
                  <option value="medium">{t("Mittel", "Medium")}</option>
                  <option value="large">{t("Groß", "Large")}</option>
                </Select>
              </SettingsRow>
            </SettingsGroup>
          )}
          {view.type === "board" && groupField && (
            <SettingsGroup className="sd-embed">
              <SettingsBlock>
                <BoardWipSettings
                  key={`${view.id}-${groupField.id}`}
                  columns={groups.map((g) => ({ key: g.key, label: g.label }))}
                  wip={view.wip || {}}
                  disabled={!viewEditable}
                  onChange={(wip) => updateView({ wip })}
                />
              </SettingsBlock>
            </SettingsGroup>
          )}
          {(view.type === "table" || (view.type === "board" && !!groupField) || (TIMER_VIEWS.includes(view.type) && timeFields.length > 0)) && (
            <SettingsGroup title={t("Darstellung", "Display")}>
              {view.type === "board" && groupField && (
                // #1014: on unless turned off.
                <SettingsToggle
                  label={t("Spalten einfärben", "Tint columns")}
                  disabled={!viewEditable}
                  checked={view.tintColumns !== false}
                  onChange={(checked) => updateView({ tintColumns: checked ? undefined : false })}
                />
              )}
              {view.type === "table" && (
                // "Tabellenstil" (#1347): classic unless minimal is chosen.
                <SettingsRow wide label={t("Tabellenstil", "Table style")}>
                  <ChoiceCards<"classic" | "minimal">
                    compact
                    name={`table-style-${view.id}`}
                    label={t("Tabellenstil", "Table style")}
                    value={view.tableStyle === "minimal" ? "minimal" : "classic"}
                    disabled={!viewEditable}
                    onPick={(style) => updateView({ tableStyle: style === "minimal" ? "minimal" : undefined })}
                    options={[
                      {
                        value: "classic",
                        title: t("Klassisch", "Classic"),
                        hint: t("Mit Rahmen, Spaltenlinien und hinterlegten Kopfzeilen", "With a frame, column lines and shaded header rows"),
                        preview: <TableStyleSketch style="classic" />,
                      },
                      {
                        value: "minimal",
                        title: t("Minimal", "Minimal"),
                        hint: t("Nur feine Linien zwischen den Zeilen", "Only light lines between the rows"),
                        preview: <TableStyleSketch style="minimal" />,
                      },
                    ]}
                  />
                </SettingsRow>
              )}
              {view.type === "table" && (
                <SettingsToggle
                  label={t("Zellen umbrechen", "Wrap cells")}
                  disabled={!viewEditable}
                  checked={!!view.wrapCells}
                  onChange={(checked) => updateView({ wrapCells: checked || undefined })}
                />
              )}
              {view.type === "table" && (
                // Zebra rows: every other row lightly shaded.
                <SettingsToggle
                  label={t("Zeilen abwechselnd hinterlegen", "Alternate row shading")}
                  disabled={!viewEditable}
                  checked={!!view.zebra}
                  onChange={(checked) => updateView({ zebra: checked || undefined })}
                />
              )}
              {view.type === "table" && (
                // "Seiten" (#1173): pages instead of loading while scrolling.
                <SettingsRow label={t("Seiten", "Pages")}>
                  <Select
                    aria-label={t("Seiten", "Pages")}
                    disabled={!viewEditable}
                    value={String(view.pageSize || "")}
                    onChange={(e) => updateView({ pageSize: PAGE_SIZES.find((n) => n === Number(e.target.value)) })}
                  >
                    <option value="">{t("Beim Scrollen laden", "Load while scrolling")}</option>
                    {PAGE_SIZES.map((n) => (
                      <option key={n} value={n}>
                        {t(`${n} Einträge pro Seite`, `${n} records per page`)}
                      </option>
                    ))}
                  </Select>
                </SettingsRow>
              )}
              {view.type === "table" && (
                // #1096: on unless turned off.
                <SettingsToggle
                  label={t("Inhaltshinweis anzeigen", "Show content mark")}
                  disabled={!viewEditable}
                  checked={view.contentMark !== false}
                  onChange={(checked) => updateView({ contentMark: checked ? undefined : false })}
                />
              )}
              {view.type === "table" && (
                // Databases on phones (#992): the cards' properties.
                <SettingsRow wide label={t("Auf dem Handy zeigen", "Show on phones")}>
                  <PhoneFieldsSetting
                    fields={phoneTitleFirst.slice(1).map((f) => ({ id: f.id, name: f.name, icon: <FieldTypeIcon field={f} /> }))}
                    chosen={view.phoneFields}
                    automatic={phoneCardFields({}, phoneTitleFirst, hiddenFields, shown, data.database.settings).map((f) => f.id)}
                    max={PHONE_CARD_MAX}
                    disabled={!viewEditable}
                    onChange={(phoneFields) => updateView({ phoneFields }).catch(reportError)}
                  />
                </SettingsRow>
              )}
              {TIMER_VIEWS.includes(view.type) && timeFields.length > 0 && (
                <SettingsToggle
                  label={t("Zeiterfassung-Knopf zeigen", "Show time tracking button")}
                  disabled={!viewEditable}
                  checked={!!timerField}
                  onChange={(checked) => updateView({ timerField: checked ? timeFields[0].id : undefined })}
                />
              )}
              {TIMER_VIEWS.includes(view.type) && timerField && timeFields.length > 1 && (
                <SettingsRow label={t("Zeiterfassung für", "Time tracking for")}>
                  <Select
                    aria-label={t("Eigenschaft des Zeiterfassung-Knopfs", "Property of the time tracking button")}
                    disabled={!viewEditable}
                    value={timerField.id}
                    onChange={(e) => updateView({ timerField: e.target.value })}
                  >
                    {timeFields.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </Select>
                </SettingsRow>
              )}
              {view.type === "table" && subtaskParent && (
                <SettingsToggle
                  label={t("Unteraufgaben als Baum zeigen", "Show subtasks as a tree")}
                  disabled={!viewEditable}
                  checked={!!view.tree}
                  onChange={(checked) => updateView({ tree: checked || undefined, ...(checked && { groupBy: undefined, subGroupBy: undefined, groupLevels: undefined }) })}
                />
              )}
            </SettingsGroup>
          )}
          {subField && ["table", "list", "board", "gallery"].includes(view.type) && (
            <SettingsGroup title={t("Weitere Gruppenebenen", "Further group levels")}>
              {Array.from({ length: Math.min(3, deeperFields.length + 1) }, (_, i) => {
                const used = new Set([groupField!.id, subField.id, ...deeperFields.slice(0, i).map((f) => f.id)]);
                const label = t(`Gruppenebene ${i + 3}`, `Group level ${i + 3}`);
                return (
                  <SettingsRow key={label} label={view.type === "board" ? t(`Abschnitte (Ebene ${i + 3})`, `Sections (level ${i + 3})`) : label}>
                    <Select
                      aria-label={label}
                      disabled={!viewEditable}
                      value={deeperFields[i]?.id || ""}
                      onChange={(e) =>
                        updateView({
                          groupLevels: [...deeperFields.slice(0, i).map((f) => f.id), ...(e.target.value ? [e.target.value] : [])],
                          groupSettings: {
                            ...groupSettings,
                            // Keys below the subgroups belong to the old levels.
                            collapsed: groupSettings.collapsed.filter((key) => {
                              try {
                                const parts = JSON.parse(key);
                                return !(Array.isArray(parts) && parts[0] === "sub" && parts.length > 3 + i);
                              } catch {
                                return true;
                              }
                            }),
                          },
                        })
                      }
                    >
                      <option value="">{t("Keine weitere Ebene", "No further level")}</option>
                      {fields
                        .filter((f) => canGroupField(f) && !used.has(f.id))
                        .map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                    </Select>
                  </SettingsRow>
                );
              })}
            </SettingsGroup>
          )}
          {panel && view.type === "table" && (
            // The pixels of each shown column (the panel's property list has no
            // width field; the dialog's Columns page does).
            <SettingsGroup title={t("Spaltenbreiten", "Column widths")}>
              {orderedFields
                .filter((f) => !hiddenFields.includes(f.id))
                .map((f) => (
                  <SettingsRow key={f.id} label={f.name}>
                    <DraftInput
                      type="number"
                      className="column-width-input"
                      aria-label={t(`${f.name} Breite in Pixeln`, `${f.name} width in pixels`)}
                      min={COLUMN_MIN}
                      max={COLUMN_MAX}
                      disabled={!viewEditable}
                      key={`${view.id}-${f.id}-${view.columnWidths?.[f.id]}`}
                      value={columnWidth(f)}
                      onCommit={(text) => {
                        const width = Number(text);
                        if (width >= COLUMN_MIN && width <= COLUMN_MAX && width !== columnWidth(f))
                          updateView({ columnWidths: { ...view.columnWidths, [f.id]: Math.round(width) } }).catch(reportError);
                      }}
                    />
                  </SettingsRow>
                ))}
            </SettingsGroup>
          )}
          {viewEditable && data.database.views.length > 1 && (
            <SettingsGroup title={t("Gefahrenzone", "Danger zone")} danger>
              <SettingsRow
                label={t("Ansicht löschen", "Delete view")}
                hint={t("Die Einträge bleiben – nur diese Ansicht mit ihren Filtern und Spalten geht.", "The records stay – only this view with its filters and columns goes.")}
              >
                <button
                  type="button"
                  className="button sd-danger-button"
                  onClick={async () => {
                    await updateSchema(
                      fields,
                      data.database.views.filter((v) => v.id !== view.id),
                    );
                    closeViewSettings();
                  }}
                >
                  <Trash size={15} aria-hidden="true" />
                  {t("Ansicht löschen", "Delete view")}
                </button>
              </SettingsRow>
            </SettingsGroup>
          )}
        </SettingsSection>
      )}
      {section === "date" && (
        <SettingsSection
          title={t("Datum", "Date")}
          hint={t(
            "Welche Eigenschaften Beginn und Ende eines Eintrags sind – für Kalender, Zeitleiste und Termine.",
            "Which properties are a record's start and end – for calendar, timeline and events.",
          )}
        >
          <SettingsGroup title={t("Datum", "Date")}>
            <SettingsRow label={t("Datumsfeld", "Date field")}>
              <Select aria-label={t("Datumsfeld", "Date field")} value={view.dateField || ""} onChange={(e) => updateView({ dateField: e.target.value })}>
                <option value="">{t("Automatisch", "Automatic")}</option>
                {/* A calendar also by a formula with the format "Datum" (#1385). */}
                {fields
                  .filter((f) => placeableBy(f, view))
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </Select>
            </SettingsRow>
            <SettingsRow label={t("Enddatum", "End date")}>
              <Select aria-label={t("Enddatum", "End date")} value={view.endDateField || ""} onChange={(e) => updateView({ endDateField: e.target.value })}>
                <option value="">{t("Kein Enddatum", "No end date")}</option>
                {fields
                  .filter((f) => f.type === "date")
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </Select>
            </SettingsRow>
          </SettingsGroup>
          {(view.type === "calendar" || view.type === "timeline") && (
            // Properties in the events of external calendars (#844).
            <SettingsGroup className="sd-embed">
              <SettingsBlock>
                <CalendarEventSettings
                  fields={fields}
                  value={view.eventText}
                  disabled={!viewEditable}
                  sample={shown[0] ? { title: computedTitleText(shown[0]), cells: computedCells(shown[0], fields, related, data.relatedSchemas) } : null}
                  labels={eventLabels}
                  onChange={(eventText) => updateView({ eventText }).catch(reportError)}
                />
              </SettingsBlock>
            </SettingsGroup>
          )}
        </SettingsSection>
      )}
      {section === "columns" && (
        <SettingsSection
          title={t("Spalten", "Columns")}
          hint={t("Welche Eigenschaften die Ansicht zeigt, in welcher Reihenfolge und wie breit.", "Which properties the view shows, in which order and how wide.")}
        >
          <SettingsGroup title={t("Eigenschaften und Spalten", "Properties and columns")} className="property-order-list">
            {orderedFields.map((f, index) => (
              <div className="sd-row property-order" key={f.id}>
                <label className="checkbox-label property-order-name">
                  <input
                    type="checkbox"
                    disabled={!viewEditable || !canHideField(fields, f.id)}
                    checked={!hiddenFields.includes(f.id)}
                    aria-describedby={canHideField(fields, f.id) ? undefined : `title-shown-${view.id}`}
                    onChange={(e) =>
                      updateView({
                        hiddenFields: e.target.checked ? hiddenFields.filter((x) => x !== f.id) : [...hiddenFields, f.id],
                      })
                    }
                  />
                  {canHideField(fields, f.id) ? (
                    f.name
                  ) : (
                    // The title cannot be hidden (#710), and says why.
                    <span>
                      {f.name}
                      <small className="muted" id={`title-shown-${view.id}`}>
                        {t("Der Titel bleibt sichtbar – über ihn öffnest du einen Eintrag.", "The title stays visible – it is how you open a record.")}
                      </small>
                    </span>
                  )}
                </label>
                <div className="sd-row-control property-order-controls">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t(`${f.name} nach oben`, `${f.name} up`)}
                    disabled={!viewEditable || index === 0}
                    onClick={() => moveColumn(f.id, orderedFields[index - 1].id)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t(`${f.name} nach unten`, `${f.name} down`)}
                    disabled={!viewEditable || index === orderedFields.length - 1}
                    onClick={() => moveColumn(orderedFields[index + 1].id, f.id)}
                  >
                    ↓
                  </button>
                  {/* The property's own dialog (rename, type, delete)
                      from every kind of view, not only from a table's
                      column header (#1021). */}
                  {editable && allowFieldChanges && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={t(`${f.name} bearbeiten`, `Edit ${f.name}`)}
                      title={t("Eigenschaft bearbeiten oder löschen", "Edit or delete the property")}
                      onClick={() => {
                        if (!panel) closeViewSettings();
                        openFieldSettings(f);
                      }}
                    >
                      <PencilSimple size={15} aria-hidden="true" />
                    </button>
                  )}
                  {view.type === "table" && !hiddenFields.includes(f.id) && (
                    // "Spalte fixieren" (#1172): kept at the left.
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={t(`${f.name} fixieren`, `Freeze ${f.name}`)}
                      aria-pressed={frozenColumns.includes(f.id)}
                      title={frozenColumns.includes(f.id) ? t("Fixierung lösen", "Unfreeze column") : t("Spalte fixieren", "Freeze column")}
                      disabled={!viewEditable}
                      onClick={() => freezeColumn(f.id)}
                    >
                      {frozenColumns.includes(f.id) ? <PushPin size={15} weight="fill" aria-hidden="true" /> : <PushPin size={15} aria-hidden="true" />}
                    </button>
                  )}
                  {view.type === "table" && (
                    <DraftInput
                      type="number"
                      className="column-width-input"
                      aria-label={t(`${f.name} Breite in Pixeln`, `${f.name} width in pixels`)}
                      min={COLUMN_MIN}
                      max={COLUMN_MAX}
                      disabled={!viewEditable}
                      key={`${view.id}-${f.id}-${view.columnWidths?.[f.id]}`}
                      value={columnWidth(f)}
                      onCommit={(text) => {
                        const width = Number(text);
                        if (width >= COLUMN_MIN && width <= COLUMN_MAX && width !== columnWidth(f))
                          updateView({
                            columnWidths: {
                              ...view.columnWidths,
                              [f.id]: Math.round(width),
                            },
                          }).catch(reportError);
                      }}
                    />
                  )}
                </div>
              </div>
            ))}
          </SettingsGroup>
        </SettingsSection>
      )}
      </>
    );
  }
  async function copyViewLink() {
    try {
      await navigator.clipboard.writeText(`${location.origin}${location.pathname}${pageLocationHash({ pageId: page.id, viewId: view.id })}`);
      showToast({ text: t("Link kopiert", "Link copied") });
    } catch {
      onError(t("Link konnte nicht kopiert werden.", "The link could not be copied."));
    }
  }
  // The view settings on larger screens: a panel docked at the right, its
  // front page a list of rows, each opening a page of its own.
  function viewSettingsPanel() {
    const current = settingsPage ?? "root";
    const Icon = viewIcons[view.type];
    const filter = filterChipLabel(view, t),
      sort = sortChipLabel(view, fields, t),
      group = groupChipLabel(view, fields, t);
    const groupable = ["table", "list", "board", "gallery"].includes(view.type);
    const study = view.type === "study";
    const propertiesShown = ["table", "board", "gallery", "list", "calendar", "timeline", "feed"].includes(view.type);
    const shownCount = fields.length - viewHiddenFields(view, fields).length;
    const titles = {
      root: t("Ansichtseinstellungen", "View settings"),
      layout: t("Layout", "Layout"),
      properties: t("Sichtbarkeit der Eigenschaften", "Property visibility"),
      filter: t("Filter", "Filter"),
      sort: t("Sortieren", "Sort"),
      group: t("Gruppieren", "Group"),
      date: t("Datum", "Date"),
      more: t("Weitere Einstellungen", "More settings"),
    } satisfies Record<SettingsPage, string>;
    const types = layoutTypes();
    const body = (() => {
      switch (current) {
        case "layout":
          return (
            <>
              <div className="layout-tiles" role="radiogroup" aria-label={t("Layout", "Layout")}>
                {types.map((type) => {
                  const TypeIcon = viewIcons[type];
                  return (
                    <button
                      key={type}
                      type="button"
                      role="radio"
                      aria-checked={type === view.type}
                      className="layout-tile"
                      disabled={!viewEditable}
                      title={t(...viewTypeHints[type])}
                      onClick={() => changeLayout(type)}
                    >
                      <TypeIcon size={22} aria-hidden="true" />
                      <span>{t(...viewTypeNames[type])}</span>
                    </button>
                  );
                })}
              </div>
              <fieldset className="schema-settings sd-fieldset" disabled={schemaBusy}>
                <SettingsGroup>{openAsRows()}</SettingsGroup>
              </fieldset>
            </>
          );
        case "properties":
          return (
            <PropertyVisibilityBody
              view={view}
              fields={fields}
              editable={viewEditable}
              updateView={updateView}
              onEditField={allowFieldChanges ? (f) => openFieldSettings(f) : undefined}
            />
          );
        case "filter":
          return (
            <FilterChipBody
              key={view.id}
              view={view}
              fields={fields}
              rows={data.rows}
              related={related}
              relatedSchemas={data.relatedSchemas}
              members={members}
              me={userId}
              editable={viewEditable}
              save={(filterGroup) => updateView({ filters: [], filterGroup })}
              onAdvanced={() => setFilterOpen(true)}
            />
          );
        case "sort":
          return <SortChipBody view={view} fields={fields} editable={viewEditable} updateView={updateView} />;
        case "group":
          return <GroupChipBody view={view} fields={fields} editable={viewEditable} groupSettings={groupSettings} updateView={updateView} extras={boardGroupPanel} onConfigure={() => setSettingsPage("more")} />;
        case "date":
        case "more":
          return (
            <fieldset className="schema-settings sd-fieldset" disabled={schemaBusy} aria-busy={schemaBusy}>
              {viewSettingsBody(current === "date" ? "date" : "general", true)}
            </fieldset>
          );
        default:
          return (
            <>
              <div className="view-settings-name">
                <Icon size={17} aria-hidden="true" />
                {/* Saved on Enter, on leaving the field and when the panel closes
                    while it has focus (like the WIP limits, #131). */}
                <DraftInput
                  aria-label={t("Name der Ansicht", "View name")}
                  key={view.id}
                  value={view.name}
                  disabled={!viewEditable}
                  maxLength={80}
                  onCommit={(name) => {
                    const next = name.trim();
                    if (next && next !== view.name) updateView({ name: next }).catch(reportError);
                  }}
                />
              </div>
              <PanelSection>
                <PanelRow icon={<Icon size={16} aria-hidden="true" />} label={titles.layout} value={t(...viewTypeNames[view.type])} onClick={() => setSettingsPage("layout")} />
                {propertiesShown && <PanelRow icon={<Eye size={16} aria-hidden="true" />} label={titles.properties} value={String(shownCount)} onClick={() => setSettingsPage("properties")} />}
                <PanelRow icon={<Funnel size={16} aria-hidden="true" />} label={titles.filter} value={filter.active ? filter.label : ""} onClick={() => setSettingsPage("filter")} />
                {!study && <PanelRow icon={<SortAscending size={16} aria-hidden="true" />} label={titles.sort} value={sort.active ? sort.label : ""} onClick={() => setSettingsPage("sort")} />}
                {groupable && <PanelRow icon={<Rows size={16} aria-hidden="true" />} label={titles.group} value={group.active ? group.label : ""} onClick={() => setSettingsPage("group")} />}
                <PanelRow icon={<CalendarBlank size={16} aria-hidden="true" />} label={titles.date} onClick={() => setSettingsPage("date")} />
                <PanelRow icon={<LinkIcon size={16} aria-hidden="true" />} label={t("Link zur Ansicht kopieren", "Copy link to view")} chevron={false} onClick={() => copyViewLink()} />
              </PanelSection>
              <PanelSection title={t("Einstellungen der Datenquelle", "Data source settings")}>
                {editable && allowFieldChanges && <PanelRow icon={<Plus size={16} aria-hidden="true" />} label={t("Eigenschaft hinzufügen", "Add property")} onClick={() => openProperties()} />}
                {editable && <PanelRow icon={<Copy size={16} aria-hidden="true" />} label={t("Datensatzvorlagen", "Record templates")} onClick={() => setManageTemplates(true)} />}
                {editable && <PanelRow icon={<Lightning size={16} aria-hidden="true" />} label={t("Automationen", "Automations")} onClick={() => setToolsPanel("automations")} />}
                <PanelRow icon={<DotsThree size={16} aria-hidden="true" />} label={titles.more} onClick={() => setSettingsPage("more")} />
              </PanelSection>
            </>
          );
      }
    })();
    return (
      <ViewSettingsPanel
        title={current === "root" ? titles.root : titles[current]}
        pageKey={current}
        onBack={current === "root" ? undefined : () => setSettingsPage("root")}
        onClose={() => setSettingsPage(null)}
      >
        {body}
      </ViewSettingsPanel>
    );
  }
  function phoneTools() {
    const filterGroup = effectiveFilterGroup(view);
    const sort = sortChipLabel(view, fields, t),
      group = groupChipLabel(view, fields, t),
      filter = filterChipLabel(view, t);
    return (
      <PhoneTools
        views={views.map((v) => {
          const Icon = viewIcons[v.type];
          return { id: v.id, name: v.name, icon: <Icon size={15} aria-hidden /> };
        })}
        current={view.id}
        onViewMenu={viewEditable ? (id) => openViewMenu(id, { x: 0, y: 0 }) : undefined}
        onView={(id) => {
          if (id === view.id) return;
          if (prefersReducedMotion()) setViewId(id);
          else startTransition(() => setViewId(id));
        }}
        onAddView={
          viewEditable
            ? () => {
                const type = viewType !== "flowlet" && moduleShownIn(hiddenModules, VIEW_MODULE[viewType]) ? viewType : "table";
                setViewType(type);
                setViewName(t(...viewTypeNames[type]));
                setNewView(true);
              }
            : undefined
        }
        sheet={phoneSheet}
        onSheet={choosePhoneSheet}
        active={{ filter: filter.active || (quiet && personalActive), sort: sort.active, group: group.active }}
        filterChips={filterChips(filterGroup).map((chip) => ({ ...chip, text: filterChipText(chip, fields, t, members) }))}
        onRemoveFilter={viewEditable ? (index) => updateView({ filters: [], filterGroup: withoutFilterChip(filterGroup, index) }).catch(reportError) : undefined}
        query={query}
        onQuery={setQuery}
        onConfigure={viewEditable ? () => openViewSettings() : undefined}
        table={phoneTableView ? !phoneCards : undefined}
        onTable={phoneTableView ? (table) => setPhoneTable(view.id, table) : undefined}
        without={[
          // As the toolbar's chips (modules/databases/ui/database-toolbar.tsx).
          ...(view.type === "study" ? (["search", "sort"] as const) : []),
          ...(["table", "list", "board", "gallery"].includes(view.type) ? [] : (["group"] as const)),
        ]}
        onReset={
          viewEditable
            ? {
                sort: () => updateView({ sorts: [] }).catch(reportError),
                group: () => updateView({ groupBy: undefined, subGroupBy: undefined, groupLevels: undefined, groupSettings: { ...groupSettings, collapsed: [], order: [], hidden: [] } }).catch(reportError),
              }
            : undefined
        }
        extra={<span className="phone-tool-extra inline-flex items-center gap-(--action-gap)">{toolbarRightItems(true)}</span>}
        sheetBody={(sheet) =>
          sheet === "search" ? (
            <>
              <SearchScope fields={fields} value={searchField} onChange={setSearchIn} />
              <p className="phone-search-count muted" role="status">
                {shownCount === 1 ? t("1 Eintrag", "1 record") : t(`${shownCount} Einträge`, `${shownCount} records`)}
              </p>
            </>
          ) : sheet === "filter" && quiet ? (
            // Whoever may not change the view filters it for themselves (#1347).
            <PersonalFilterBar
              view={view}
              fields={fields}
              related={related}
              members={members}
              personal={personal && !paging.window ? personal : undefined}
              onChange={changePersonal}
              onAdvanced={(index) => {
                choosePhoneSheet(null);
                setPersonalAdvanced(index);
              }}
            />
          ) : sheet === "filter" ? (
            <>
            <span hidden ref={spendPhoneFilterSeed} />
            <FilterChipBody
              key={view.id}
              view={view}
              fields={fields}
              rows={data.rows}
              related={related}
              relatedSchemas={data.relatedSchemas}
              members={members}
              me={userId}
              editable={viewEditable}
              save={(filterGroup) => updateView({ filters: [], filterGroup })}
              seed={phoneFilterSeed?.view === view.id ? phoneFilterSeed.field : undefined}
              onAdvanced={() => {
                choosePhoneSheet(null);
                setFilterOpen(true);
              }}
              phone={{ onDone: () => choosePhoneSheet(null) }}
            />
            </>
          ) : sheet === "sort" ? (
            <SortChipBody view={view} fields={fields} editable={viewEditable} updateView={updateView} />
          ) : (
            <GroupChipBody
              view={view}
              fields={fields}
              editable={viewEditable}
              groupSettings={groupSettings}
              updateView={updateView}
              extras={boardGroupPanel}
              onConfigure={() => {
                setPhoneSheet(null);
                setViewSection("general");
              }}
            />
          )
        }
      />
    );
  }

  const formRelated = (() => {
    if (view.type !== "form") return;
    return Object.fromEntries(Object.entries(related).map(([id, rows]) => [
      id,
      rows.map((row) => ({ id: row.id, icon: row.icon, cells: { title: cellText(row.cells.title) } })),
    ]));
  })();
  const tableAccessibility = {
    role: "grid",
    "aria-label": t(`${view.name} – Tabelle`, `${view.name} – table`),
  } satisfies React.ComponentProps<"table">;
  return (
    <SprintContext.Provider value={data.database.settings?.sprints || []}>
    <div
      className={`${view.type === "study" ? "database study-view" : "database"}${backgroundDrop ? " database-drop" : ""}`}
      ref={attachBoard}
      hidden={!!record}
      data-database-page={page.id}
      data-drop={backgroundDrop ?? undefined}
      onDragOver={(e) => {
        const kind = dropKind(e);
        if (!kind) {
          if (backgroundDrop) setBackgroundDrop(null);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = kind === "page" ? "move" : "copy";
        if (backgroundDrop !== kind) setBackgroundDrop(kind);
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setBackgroundDrop(null);
      }}
      onDrop={(e) => {
        const kind = dropKind(e);
        setBackgroundDrop(null);
        if (!kind) return;
        e.preventDefault();
        e.stopPropagation();
        if (kind === "page") {
          const source = e.dataTransfer.getData("application/x-flowplan-page");
          if (source && source !== page.id) onPageDrop?.(source);
        } else onFilesDrop?.(takeDropped(e.dataTransfer));
      }}
      onContextMenu={(e) => {
        // Records (rows, cards, list items) get their own menu; fields
        // being edited keep the browser's.
        const target = e.target;
        if (!(target instanceof Element)) return;
        if (target.closest("input, textarea, select, [contenteditable=true], .modal, .side-panel, .ProseMirror")) return;
        // An option's chip: its colour (#242).
        const chip = target.closest<HTMLElement>("[data-option-field]");
        if (chip && optionsEditable) {
          e.preventDefault();
          setOptionMenu({ x: e.clientX, y: e.clientY, field: chip.dataset.optionField!, option: chip.dataset.option! });
          return;
        }
        const record = target.closest<HTMLElement>("[data-row-id]");
        const rowId = record?.dataset.rowId;
        if (!rowId || !data.rows.some((r) => r.id === rowId)) return;
        e.preventDefault();
        const rowIds = selection.has(rowId) && selection.size > 1 ? [...selection.keys()] : [rowId];
        setRecordMenu({
          x: e.clientX, y: e.clientY, rowIds,
          ...(record.tagName === "TR" && { cellsOf: { groupKey: record.dataset.rowGroup } }),
          ...(record.dataset.occurrence !== undefined && { occurrence: true }),
        });
      }}
    >
      {/* Pull to refresh on phones (#1354): a table or list opened as its page. */}
      {phoneLayout && routeNavigation && !compact && !record && (view.type === "table" || view.type === "list") && <PullToRefresh onRefresh={async () => { await onRefresh(); }} />}
      {backgroundDrop && (
        <div className="database-drop-hint absolute top-fixed-8 left-[50%] z-5 max-w-[calc(100%-theme(--spacing-fixed-16))] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-12)] [background:var(--blue-light)] text-foreground [font-size:var(--text-fixed-md)] [font-weight:500] pointer-events-none" aria-hidden="true">
          {backgroundDrop === "page"
            ? t("Loslassen, um die Seite in diese Datenbank zu verschieben", "Drop to move the page into this database")
            : t("Loslassen: jede Datei wird ein Eintrag", "Drop: each file becomes a record")}
        </div>
      )}
      {/* A related record on top of another view: its dialog only (#192);
          a record as a page of its own (#231): only the record. */}
      {!record && !pageRecord && (<>
      {data.deviceCalendar && !compact && <DeviceCalendarNotice device={data.deviceCalendar} />}
      {/* Compact (#852): only a search field, while asked for or searching. */}
      {compact && (compactSearch || !!query) && (
        <div className="database-compact-search flex p-[0_theme(--spacing-fixed-40)_theme(--spacing-fixed-10)_0]">
          <SearchChip key={searchRequest} query={query} onQuery={setQuery} fields={fields} searchIn={searchField} onSearchIn={setSearchIn} startOpen onFold={() => setFoldedSearch(searchRequest)} />
        </div>
      )}
      {/* Phones (#992, #1013): the same view chips and tools for the cards,
          the real table and every other view (#1605). */}
      {phoneBar && headTitle && <div className="database-compact-head database-compact-head-phone">{headTitle}</div>}
      {phoneBar && phoneTools()}
      {!compact && !phoneBar && (<div className={headTitle ? "database-compact-head" : "database-view-head"}>
      {headTitle}
      {/* The view tabs and, at the row's end, the search – in reading mode
          (and wherever the view may not be changed, #1347) with filter and
          sort as plain icons beside it, their details below the tabs. */}
      <div className={`database-tab-row${quiet ? " quiet" : ""}`}>
      <ScrollFade
        className="database-tabs"
        role="group"
        aria-label={t("Ansichten", "Views")}
        after={
          <div className="database-tabs-measure" ref={tabMeasure} aria-hidden="true" inert>
            {views.map((v) => {
              const Icon = viewIcons[v.type];
              return (
                <span key={v.id}>
                  <Icon size={15} />
                  {v.name}
                </span>
              );
            })}
          </div>
        }
      >
        {viewTabs.shown.map((v) => {
          const Icon = viewIcons[v.type];
          if (renamingView === v.id && !phoneLayout)
            return (
              <span key={v.id} className="view-tab-rename flex flex-none items-center gap-fixed-6 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-8)]">
                <Icon size={17} />
                <input
                  autoFocus
                  aria-label={t("Name der Ansicht", "View name")}
                  defaultValue={v.name}
                  maxLength={80}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      e.currentTarget.value = v.name;
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={(e) => {
                    const name = e.currentTarget.value.trim();
                    setRenamingView(null);
                    if (name && name !== v.name) renameView(v.id, name).catch(reportError);
                  }}
                />
              </span>
            );
          return (
            <button
              key={v.id}
              ref={v.id === view.id ? revealCurrentTab : undefined}
              aria-current={v.id === view.id ? "true" : undefined}
              aria-haspopup={v.id === view.id && viewEditable ? "menu" : undefined}
              className={`${v.id === view.id ? "selected" : ""}${viewDrop?.id === v.id ? (viewDrop.after ? " view-drop-after" : " view-drop-before") : ""}${draggedView === v.id ? " dragging" : ""}`}
              onClick={(e) => {
                if (pressTab.swallowed()) return;
                // The view already shown: a click opens its menu, like a right-click.
                if (v.id === view.id) {
                  const r = e.currentTarget.getBoundingClientRect();
                  openViewMenu(v.id, { x: r.left, y: r.bottom + 4 });
                  return;
                }
                // A transition lets <ViewTransition> cross-fade the views.
                if (prefersReducedMotion()) setViewId(v.id);
                else startTransition(() => setViewId(v.id));
              }}
              // A double click renames the view shown; on another tab it only switches.
              onDoubleClick={() => {
                if (!viewEditable || v.id !== view.id) return;
                setViewMenu(null);
                setRenamingView(v.id);
              }}
              // A right-click, or a finger held on the tab (touch screens
              // send no right-click; Android's own one comes after it).
              onContextMenu={viewEditable ? pressTab.bind(v.id).onContextMenu : undefined}
              data-view-id={v.id}
              onPointerDown={(e) => {
                if (viewEditable) pressTab.bind(v.id).onPointerDown(e);
                beginViewDrag(e, v.id);
              }}
              onPointerMove={pressTab.bind(v.id).onPointerMove}
              onTouchEnd={pressTab.bind(v.id).onTouchEnd}
              onPointerUp={pressTab.bind(v.id).onPointerUp}
              onPointerCancel={pressTab.bind(v.id).onPointerCancel}
            >
              <Icon size={15} />
              {v.name}
              {v.default && views.length > 1 && (
                <Star className="view-default-mark" size={11} weight="fill" aria-hidden />
              )}
              {/* The shown view opens its menu on a click: a caret on hover says so. */}
              {v.id === view.id && viewEditable && <CaretDown className="view-tab-caret" size={11} aria-hidden="true" />}
            </button>
          );
        })}
        {viewTabs.more.length > 0 && (
          <Dropdown.Root>
            <Dropdown.Trigger asChild>
              <button
                className="view-tab-more"
                aria-label={t(`Weitere Ansichten (${viewTabs.more.length})`, `More views (${viewTabs.more.length})`)}
              >
                {t(`Weitere (${viewTabs.more.length})`, `More (${viewTabs.more.length})`)}
                <CaretDown size={12} aria-hidden="true" />
              </button>
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown" align="start" sideOffset={4}>
                {viewTabs.more.map((v) => {
                  const Icon = viewIcons[v.type];
                  return (
                    <Dropdown.Item
                      key={v.id}
                      className="dropdown-item"
                      onSelect={() => {
                        if (prefersReducedMotion()) setViewId(v.id);
                        else startTransition(() => setViewId(v.id));
                      }}
                    >
                      <Icon />
                      <span>{v.name}</span>
                      {v.default && <Star className="view-default-mark" size={11} weight="fill" aria-hidden />}
                    </Dropdown.Item>
                  );
                })}
              </MenuContent>
            </Dropdown.Portal>
          </Dropdown.Root>
        )}
        {viewEditable && (
          // A popover at the "+": an optional name, then one click adds a
          // view of that type, named as typed or after the type (a
          // double-click on its tab renames it).
          <Dropdown.Root onOpenChange={(open) => { setAddViewMenu(open); if (open) setAddViewName(""); }}>
            <Dropdown.Trigger asChild>
              <button className="icon-button" title={t("Ansicht hinzufügen", "Add view")} aria-label={t("Ansicht hinzufügen", "Add view")}>
                <Plus />
              </button>
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown view-add-menu" align="start" sideOffset={4} aria-label={t("Neue Ansicht", "New view")}>
                <Dropdown.Label className="view-add-menu-title">{t("Neue Ansicht", "Add a new view")}</Dropdown.Label>
                <input
                  className="view-add-name"
                  data-menu-autofocus=""
                  aria-label={t("Name der Ansicht", "View name")}
                  placeholder={t("Name (optional)", "Name (optional)")}
                  maxLength={80}
                  value={addViewName}
                  onChange={(e) => setAddViewName(e.target.value)}
                  // Typing stays in the field: the menu's letter search and
                  // Space/Enter selection do not take the keys. Escape closes
                  // the menu, the arrows move to the types.
                  onKeyDown={(e) => {
                    if (e.key !== "Escape" && e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Tab") e.stopPropagation();
                  }}
                />
                <div
                  className="view-add-grid"
                  // ArrowUp on the first type goes back into the name field.
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowUp" || e.target !== e.currentTarget.querySelector('[role="menuitem"]')) return;
                    const name = e.currentTarget.parentElement?.querySelector<HTMLInputElement>(".view-add-name");
                    if (!name) return;
                    e.preventDefault();
                    e.stopPropagation();
                    name.focus();
                  }}
                >
                  {offeredViewTypes().map((type) => {
                    const Icon = viewIcons[type];
                    return (
                      <Dropdown.Item key={type} className="view-add-item" title={t(...viewTypeHints[type])} onSelect={() => {
                        addView(type, addViewName.trim() || t(...viewTypeNames[type]), flowletBlocks?.[0]).catch(reportError);
                      }}>
                        <Icon size={20} aria-hidden />
                        <span>{t(...viewTypeNames[type])}</span>
                      </Dropdown.Item>
                    );
                  })}
                </div>
              </MenuContent>
            </Dropdown.Portal>
          </Dropdown.Root>
        )}
      </ScrollFade>
        {(quiet || (grouped && view.type === "table")) && <div className="database-tab-tools">
          {/* A grouped table folds all its groups from here (#1347): small
              icons, shown on hover or keyboard focus (always on touch
              screens). Lists keep their buttons above the groups. */}
          {grouped && view.type === "table" && (
            <span className="group-fold-tools">
              <button
                type="button"
                className="icon-button quiet-tool"
                disabled={schemaBusy}
                aria-label={t("Alle Gruppen einklappen", "Collapse all groups")}
                title={t("Alle Gruppen einklappen", "Collapse all groups")}
                onClick={() => setGroupsCollapsed(groups.map((g) => g.key), true).catch(reportError)}
              >
                <ArrowsInLineVertical size={16} />
              </button>
              <button
                type="button"
                className="icon-button quiet-tool"
                disabled={schemaBusy}
                aria-label={t("Alle Gruppen ausklappen", "Expand all groups")}
                title={t("Alle Gruppen ausklappen", "Expand all groups")}
                onClick={() => setGroupsCollapsed(groups.map((g) => g.key), false).catch(reportError)}
              >
                <ArrowsOutLineVertical size={16} />
              </button>
            </span>
          )}
          {quiet && (
            <>
              <button
                type="button"
                className={`icon-button quiet-tool${personalActive ? " active" : ""}`}
                aria-expanded={quietPanel === "filter"}
                aria-label={personalActive ? t("Filter · eigene Filter aktiv", "Filter · your own filters active") : t("Filter", "Filter||noun")}
                title={personalActive ? t("Filter · eigene Filter aktiv", "Filter · your own filters active") : t("Filter", "Filter||noun")}
                onClick={() => setQuietPanel((open) => (open === "filter" ? null : "filter"))}
              >
                <Funnel size={17} weight={personalActive ? "fill" : "regular"} />
              </button>
              {view.type !== "study" && (
                <button
                  type="button"
                  className="icon-button quiet-tool"
                  aria-expanded={quietPanel === "sort"}
                  aria-label={t("Sortierung", "Sorting")}
                  title={t("Sortierung", "Sorting")}
                  onClick={() => setQuietPanel((open) => (open === "sort" ? null : "sort"))}
                >
                  <SortAscending size={17} />
                </button>
              )}
              <div className="toolbar-right">{toolbarRightItems()}</div>
            </>
          )}
          {quiet && view.type !== "study" && (
            <SearchChip plain={quiet} query={query} onQuery={setQuery} fields={fields} searchIn={searchField} onSearchIn={setSearchIn} focusRequest={searchFocus} />
          )}
        </div>}
      </div>
      {quiet && quietPanel === "filter" && (
        <PersonalFilterBar
          view={view}
          fields={fields}
          related={related}
          members={members}
          personal={personal && !paging.window ? personal : undefined}
          onChange={changePersonal}
          onAdvanced={setPersonalAdvanced}
        />
      )}
      {quiet && quietPanel === "sort" && <ViewSortLine view={view} fields={fields} />}
      {!quiet && (
      <div className="database-toolbar">
        <div className="toolbar-left toolbar-chips flex-wrap min-w-[0]">
          <DatabaseToolbarChips
            key={view.id}
            view={view}
            fields={fields}
            rows={data.rows}
            related={related}
            relatedSchemas={data.relatedSchemas}
            members={members}
            me={userId}
            editable={viewEditable}
            updateView={updateView}
            saveFilters={(filterGroup) => updateView({ filters: [], filterGroup })}
            onAdvancedFilters={() => setFilterOpen(true)}
            onConfigure={() => (settingsPage ? setSettingsPage(null) : openViewSettings())}
            configureOpen={!!settingsPage}
            onAutomations={editable ? () => setToolsPanel("automations") : undefined}
            filterRow={filterRowShown}
            onFilterRow={() => {
              // Shows the row with its "+ Filter" panel open; another click
              // opens the panel again, or hides an empty row.
              if (filterRowShown && !filterChipLabel(view, t).active) {
                setFilterRowView(null);
                setFilterPicker(false);
              } else {
                setFilterRowView(view.id);
                setFilterPicker(true);
              }
            }}
            phone={phoneLayout}
            groupSettings={groupSettings}
            groupOpen={groupChipOpen}
            onGroupOpenChange={setGroupChipOpen}
            query={query}
            onQuery={setQuery}
            searchIn={searchField}
            onSearchIn={setSearchIn}
            searchFocus={searchFocus}
            groupExtras={boardGroupPanel}
          />
        </div>
        <div className="toolbar-right">
          {toolbarRightItems()}
        </div>
      </div>
      )}
      {!quiet && filterRowShown && (
        <FilterChipRow
          key={`${view.id}:${filterRowMount}`}
          seed={filterRowSeed?.view === view.id ? filterRowSeed.field : undefined}
          onSeedUsed={clearFilterRowSeed}
          view={view}
          fields={fields}
          related={related}
          relatedSchemas={data.relatedSchemas}
          rows={data.rows}
          members={members}
          me={userId}
          editable={viewEditable}
          save={(filterGroup) => updateView({ filters: [], filterGroup })}
          onAdvanced={() => setFilterOpen(true)}
          pickerOpen={filterPicker}
          onPickerOpenChange={setFilterPicker}
        />
      )}
      </div>)}
      {editable && view.type === "table" && !phoneCards && selectionRows.length > 0 && (
        <div
          className="bulk-toolbar flex items-center flex-wrap gap-fixed-8 p-fixed-12 [background:var(--surface)] mb-fixed-12"
          role="toolbar"
          aria-label={t("Ausgewählte Einträge", "Selected records")}
        >
          {header.offer ? (
            // Gmail-like (modules/documents/table-selection.ts): the page (or what has
            // loaded) is selected – the whole view is one click away.
            <span className="bulk-toolbar-scope" role="status">
              <strong>
                {header.offer === "all"
                  ? t(`Alle ${shownCount.toLocaleString(LOCALE_TAG)} ausgewählt`, `All ${shownCount.toLocaleString(LOCALE_TAG)} selected`)
                  : selectionRows.length !== headerRows.length
                    ? `${selectionRows.length.toLocaleString(LOCALE_TAG)} ${t("ausgewählt", "selected")}`
                    : pageSize
                    ? t(`${selectionRows.length.toLocaleString(LOCALE_TAG)} auf dieser Seite ausgewählt`, `${selectionRows.length.toLocaleString(LOCALE_TAG)} on this page selected`)
                    : t(`${selectionRows.length.toLocaleString(LOCALE_TAG)} geladene Einträge ausgewählt`, `${selectionRows.length.toLocaleString(LOCALE_TAG)} loaded records selected`)}
              </strong>
              <span aria-hidden="true">·</span>
              {header.offer === "all" ? (
                <button type="button" className="text-button" onClick={() => setSelection(new Map())}>
                  {t("Auswahl aufheben", "Clear selection")}
                </button>
              ) : (
                <button type="button" className="text-button" disabled={bulkBusy} onClick={selectWholeView}>
                  {t(`Alle ${shownCount.toLocaleString(LOCALE_TAG)} auswählen`, `Select all ${shownCount.toLocaleString(LOCALE_TAG)}`)}
                </button>
              )}
            </span>
          ) : (
            <strong>{selectionRows.length} {t("ausgewählt", "selected")}</strong>
          )}
          {tooManyRows && (
            <span className="bulk-toolbar-limit basis-full order-1 text-muted-foreground [font-size:var(--text-xs)]" role="status">
              {t(`Höchstens ${ROWS_BULK_MAX} Einträge auf einmal.`, `At most ${ROWS_BULK_MAX} records at a time.`)}
            </span>
          )}
          <button
            className="button compact"
            disabled={bulkBusy || tooManyRows || !selectionWritable}
            title={selectionHint}
            onClick={() => {
              setBulkField(
                fields.find((f) => !computedTypes.includes(f.type) && !lockedFields.has(f.id))?.id || "",
              );
              setBulkValue(undefined);
              setBulk("update");
            }}
          >
            {t("Gemeinsam bearbeiten", "Edit together")}
          </button>
          <button
            className="button compact"
            disabled={bulkBusy || tooManyRows}
            onClick={() => bulkAction("duplicate")}
          >
            {t("Duplizieren", "Duplicate")}
          </button>
          <button
            className="button compact"
            title={t("In die Zwischenablage kopieren – zum Einfügen in Excel, Numbers oder ein Dokument · ⌘C / Strg+C", "Copy to the clipboard – to paste into Excel, Numbers or a document · ⌘C / Ctrl+C")}
            onClick={() => copySelection().catch(reportError)}
          >
            <Copy size={14} /> {t("Kopieren", "Copy")}
          </button>
          {canAi && (
            <button className="button compact" disabled={bulkBusy} onClick={() => setAiFill(true)}>
              <Sparkle size={14} /> {t("Mit KI ausfüllen", "Fill in with AI")}
            </button>
          )}
          <button className="button compact" disabled={bulkBusy || tooManyRows} onClick={() => setTransfer({ rowIds: [...selection.keys()], mode: "move" })}>
            {t("Verschieben / kopieren nach …", "Move / copy to …")}
          </button>
          <button className="button compact" onClick={() => setQrLabels({ rowIds: [...selection.keys()] })}>
            <QrCode size={14} /> {t("QR-Etiketten drucken", "Print QR labels")}
          </button>
          <button
            className="button compact danger"
            disabled={bulkBusy || tooManyRows || !selectionWritable}
            title={selectionHint}
            onClick={() => setBulk("delete")}
          >
            {t("Löschen", "Delete")}
          </button>
          <button
            className="button compact"
            onClick={() => setSelection(new Map())}
          >
            {t("Auswahl aufheben", "Clear selection")}
          </button>
        </div>
      )}
      {linkCheck.bar}
      {!!aiStatus.status?.pending && (
        <div className="ai-pending inline-flex items-center gap-fixed-6 m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-8)] p-[theme(--spacing-fixed-3)_theme(--spacing-fixed-10)] rounded-control [background:var(--blue-light)] text-accent-strong [font-size:var(--text-md)]" role="status">
          <Sparkle size={14} /> {t(`KI berechnet ${aiStatus.status.pending} Werte …`, `AI is computing ${aiStatus.status.pending} values …`)}
        </div>
      )}
      <AiFillDialog
        open={aiFill}
        pageId={page.id}
        fields={fields}
        rowIds={selectionRows.map((r) => r.id)}
        ai={ai}
        onClose={() => setAiFill(false)}
        onQueued={(queued, skipped) => {
          setSelection(new Map());
          aiQueued(queued, skipped);
        }}
        onError={onError}
      />
      {/* A table's are on the tab row (#1347); on phones, which show no tab
          row, still here. */}
      {grouped && !compact && !phoneCards && (view.type !== "table" || phoneTableView) && (
        <div className="group-view-toolbar flex justify-end items-center gap-fixed-8 flex-wrap p-[theme(--spacing-fixed-10)_0] [font-size:var(--text-sm)] text-secondary-text">
          {/* A table says the counts once, in its footer (#1347). */}
          {view.type !== "table" && (
            <span>
              {groups.length} {t("Gruppen ·", "Groups ·")}{" "}{shown.length === 1 ? t("1 Eintrag", "1 record") : `${shown.length} ${t("Einträge", "records")}`}
            </span>
          )}
          <button
            className="button compact"
            disabled={schemaBusy}
            onClick={() =>
              setGroupsCollapsed(
                groups.map((g) => g.key),
                true,
              ).catch(reportError)
            }
          >
            {t("Alle einklappen", "Collapse all")}
          </button>
          <button
            className="button compact"
            disabled={schemaBusy}
            onClick={() =>
              setGroupsCollapsed(
                groups.map((g) => g.key),
                false,
              ).catch(reportError)
            }
          >
            {t("Alle ausklappen", "Expand all")}
          </button>
        </div>
      )}
      {/* Outside the cross-fade below: the "+" tapped while it runs opens a
          sheet that stays when the new view takes over. */}
      {phoneBar && phoneQuickAdd()}
      {/* Switching views cross-fades (React view transitions, started by the
          tabs; browsers without the API switch instantly): only the old
          view takes part and fades out over the new one. While a
          transition runs the browser hit-tests past every element taking
          part in it – a new view taking part would lose the clicks and
          taps of its first 100–200 ms to the .database around it (#338). */}
      <ViewTransition key={view.id} enter="none" exit="db-view-out" default="none">
      <>
      {phoneCards && phoneList()}
      {view.type === "table" && !phoneCards && (
        <ScrollFade
          className="data-table-scroll pinned-table-scroll"
          after={
            // A stand-in for the table's scrollbar while that is below the
            // visible bottom (#1099): a mouse can still drag it sideways.
            // Hidden from assistive technology – the table scrolls itself.
            <div className="table-hscroll" aria-hidden="true" tabIndex={-1}>
              <div className="table-hscroll-track" />
            </div>
          }
          onScroll={(e) => {
            // Scrolled sideways: the pinned first column casts a shadow.
            const el = e.currentTarget;
            el.classList.toggle("scrolled-x", el.scrollLeft > 0);
          }}
        >
          <table
            ref={tableRef}
            {...tableAccessibility}
            // Rows are missing from the page (#1417): how many there are
            // (-1: not said, with the groups' rows between them).
            aria-rowcount={virtual ? (grouped ? -1 : 1 + (treeParent ? onPage(treeOrder(shown, treeParent, treeCollapsed)) : shown).length + unloaded) : undefined}
            className={`data-table border-collapse text-left configurable-table table-fixed${editable ? " with-selection" : ""}${wrapCells ? " wrap-cells" : ""}${view.zebra ? " zebra-rows" : ""}${view.tableStyle === "minimal" ? " table-minimal" : ""}`}
            style={{
              // The selection column is wider on touch screens
              // (--selection-column, app/mobile-ux.css); the pinned first
              // column narrower on phones (modules/databases/pinned-column.ts).
              width: tableWidth(visibleFields.map(columnWidth), editable, frozenCount > 0, headerMore ? ADD_COLUMN_WITH_MORE : undefined),
            }}
          >
            <colgroup>
              {editable && <col style={{ width: SELECTION_COLUMN }} />}
              {visibleFields.map((f, index) => (
                <col
                  key={f.id}
                  style={{
                    width: index === 0 && frozenCount > 0 ? pinnedColumnWidth(columnWidth(f)) : columnWidth(f),
                  }}
                />
              ))}
              {/* The "+" column: 44 px, a whole touch target (app/mobile-ux.css);
                  with the "…" beside it 68 px. */}
              {editable && <col style={{ width: headerMore ? ADD_COLUMN_WITH_MORE + 2 : 44 }} />}
            </colgroup>
            <thead>
              <tr>
                {editable && (
                  <th className="selection-cell sticky-col" style={{ left: 0 }}>
                    {/* The rows' structure (handle, checkbox): "select all"
                        stands right above their checkboxes (#676). */}
                    <div className="row-selection-controls flex items-center justify-center">
                      {viewEditable && <span className="row-insert-spacer" aria-hidden="true" />}
                      {viewEditable && <span className="row-order-handle-spacer" aria-hidden="true" />}
                      <label className="hit-check">
                        <input
                          type="checkbox"
                          aria-label={t("Alle sichtbaren Einträge auswählen", "Select all visible records")}
                          disabled={bulkBusy}
                          checked={header.checked}
                          ref={(el) => {
                            if (el) el.indeterminate = header.indeterminate;
                          }}
                          onChange={(e) =>
                            setSelection((previous) =>
                              toggleShown({ selection: previous, shown: headerRows, checked: e.target.checked, partial: partialTable, offer: header.offer }),
                            )
                          }
                        />
                      </label>
                    </div>
                  </th>
                )}
                {visibleFields.map((f, index) => (
                  <th
                    key={f.id}
                    data-field-id={f.id}
                    className={stickyCell(f, index).className || undefined}
                    style={stickyCell(f, index).style}
                    data-field-drop={fieldDrop === f.id ? "" : undefined}
                    onPointerDown={(e) => beginFieldDrag(e, f.id)}
                    // Its menu (#796); a finger held on it lifts the column
                    // instead (beginFieldDrag, the menu when let go there).
                    onContextMenu={(e) => {
                      if (e.defaultPrevented || (!optionsEditable && !viewEditable)) return;
                      e.preventDefault();
                      const box = e.currentTarget.getBoundingClientRect();
                      setHeaderMenu(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY, id: f.id } : { x: box.left + 12, y: box.bottom, id: f.id });
                    }}
                  >
                    <button
                      // Without the menu either, nothing to do here; else it
                      // stays reachable for Shift+F10 (#796).
                      disabled={!allowFieldChanges && !viewEditable}
                      aria-disabled={!allowFieldChanges || undefined}
                      className={
                        !allowFieldChanges ? "source-property-label" : undefined
                      }
                      title={
                        !allowFieldChanges
                          ? t("Eigenschaften in der Quelldatenbank bearbeiten", "Edit properties in the source database")
                          : undefined
                      }
                      // The column's menu opens under it (Edit property,
                      // Change type, Filter, Sort …), as on a right click.
                      onClick={(e) => {
                        const box = e.currentTarget.getBoundingClientRect();
                        setHeaderMenu({ x: box.left, y: box.bottom + 4, id: f.id });
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
                        if (!optionsEditable && !viewEditable) return;
                        e.preventDefault();
                        const box = e.currentTarget.getBoundingClientRect();
                        setHeaderMenu({ x: box.left, y: box.bottom, id: f.id });
                      }}
                    >
                      <span className="property-type inline-flex items-center [font-size:var(--text-sm)] text-muted-foreground">
                        <FieldTypeIcon field={f} />
                      </span>
                      {f.name}
                      <FieldLock field={f} groups={data.groups || []} />
                    </button>
                    {viewEditable && (
                      <span
                        className="column-resizer absolute top-[0] right-[0] w-fixed-8 h-full cursor-col-resize touch-none"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={t(`${f.name}: Spaltenbreite`, `${f.name}: column width`)}
                        aria-valuenow={columnWidth(f)}
                        aria-valuemin={COLUMN_MIN}
                        aria-valuemax={COLUMN_MAX}
                        tabIndex={0}
                        draggable={false}
                        onPointerDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          e.currentTarget.setPointerCapture(e.pointerId);
                          // From the width it has on screen: the pinned
                          // column may be cut short on phones.
                          const shown = Math.round(
                            e.currentTarget.closest("th")?.getBoundingClientRect().width || 0,
                          );
                          const startWidth =
                            index === 0 && frozenCount > 0 && shown >= COLUMN_MIN
                              ? Math.min(columnWidth(f), shown)
                              : columnWidth(f);
                          setResize({
                            id: f.id,
                            startX: e.clientX,
                            startWidth,
                            width: startWidth,
                          });
                        }}
                        onPointerMove={(e) => {
                          if (resize?.id === f.id)
                            setResize({
                              ...resize,
                              width: draggedColumnWidth(resize, e.clientX),
                            });
                        }}
                        onPointerUp={(e) => {
                          if (resize?.id === f.id && e.clientX === resize.startX) setResize(null);
                          else if (resize?.id === f.id) {
                            updateView({
                              columnWidths: {
                                ...view.columnWidths,
                                [f.id]: draggedColumnWidth(resize, e.clientX),
                              },
                            }).catch(reportError);
                            setResize(null);
                          }
                        }}
                        onPointerCancel={() => setResize(null)}
                        // Double-click: as wide as the content (#796).
                        onDoubleClick={() => fitColumns([f.id]).catch(reportError)}
                        onKeyDown={(e) => {
                          if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                            e.preventDefault();
                            updateView({
                              columnWidths: {
                                ...view.columnWidths,
                                [f.id]: clampColumnWidth(columnWidth(f) + (e.key === "ArrowRight" ? 20 : -20)),
                              },
                            }).catch(reportError);
                          }
                        }}
                      />
                    )}
                  </th>
                ))}
                {editable && (
                  <th className="add-property">
                    <button
                      aria-label={t("Eigenschaft hinzufügen", "Add property")}
                      disabled={!allowFieldChanges}
                      aria-haspopup="dialog"
                      onClick={(e) => {
                        const box = e.currentTarget.getBoundingClientRect();
                        setPropertyPicker({ x: box.left, y: box.bottom + 4 });
                      }}
                    >
                      <Plus size={16} />
                    </button>
                    {headerMore && (
                      <button
                        type="button"
                        className="add-property-more"
                        aria-label={t("Sichtbare Eigenschaften", "Visible properties")}
                        title={t("Sichtbare Eigenschaften", "Visible properties")}
                        aria-expanded={phoneLayout ? viewSection === "columns" : settingsPage === "properties"}
                        onClick={() => openViewSettings("properties")}
                      >
                        <DotsThree size={16} weight="bold" aria-hidden />
                      </button>
                    )}
                  </th>
                )}
              </tr>
            </thead>
            {grouped ? (
              groups.map((g) => ++tableRows.last && (
                <tbody key={g.key} aria-label={t(`Gruppe ${g.label}`, `Group ${g.label}`)}>
                  <tr className="database-group-row">
                    <th
                      colSpan={Math.max(
                        1,
                        visibleFields.length + (editable ? 2 : 0),
                      )}
                    >
                      {groupHeader(g)}
                    </th>
                  </tr>
                  {!collapsed(g.key) &&
                    nestedRows(g, (r, key, _renameGroup, at) => tableRow(r, key, undefined, at), true)}
                </tbody>
              ))
            ) : (
              <tbody>
                {virtual
                  ? (() => {
                      const tree = new Map((treeParent ? onPage(treeOrder(shown, treeParent, treeCollapsed)) : []).map((x) => [x.row.id, x]));
                      return virtualRows(
                        treeParent ? [...tree.values()].map((x) => x.row) : onPage(shown),
                        (r, at) => tableRow(r, undefined, tree.get(r.id), at),
                        undefined,
                        unloaded,
                      );
                    })()
                  : treeParent
                  ? onPage(treeOrder(shown, treeParent, treeCollapsed))
                      .slice(0, rowLimit)
                      .map((x) => tableRow(x.row, undefined, { depth: x.depth, children: x.children }))
                  : onPage(shown).slice(0, rowLimit).map((r) => tableRow(r))}
                {!virtual && shown.length > rowLimit && (
                  <MoreRows
                    table
                    auto
                    colSpan={Math.max(1, visibleFields.length + (editable ? 2 : 0))}
                    remaining={shown.length - rowLimit}
                    onMore={() => setRowLimit((l) => l + ROW_STEP)}
                  />
                )}
                {!virtual && paging.window && !pageSize && shownCount > data.rows.length && (
                  <MoreRows
                    table
                    auto
                    colSpan={Math.max(1, visibleFields.length + (editable ? 2 : 0))}
                    remaining={shownCount - data.rows.length}
                    onMore={() => paging.loadMore().catch(reportError)}
                  />
                )}
              </tbody>
            )}

            {/* The footer (#1174): "Neue Zeile" (and the pages, #1173) in one
                line, the count and the calculations in one more, below their
                columns. */}
            <tfoot>
              {(editable || (!!pageSize && shownCount > 0)) && (
                <tr className="table-footer-row">
                  <td colSpan={visibleFields.length + (editable ? 2 : 0)}>
                    <div className="table-footer-bar flex items-center gap-fixed-8 min-h-fixed-30">
                      {editable && (
                        <button className="new-record" onClick={() => createInlineRow().catch(reportError)}>
                          <Plus size={15} />
                          {t("Neue Zeile", "New row")}
                        </button>
                      )}
                      {!!pageSize && shownCount > 0 && <TablePager page={pageNow} size={pageSize} total={shownCount} busy={paging.busy} onPage={turnPage} />}
                    </div>
                  </td>
                </tr>
              )}
              <tr className="table-count column-calculations">
                {editable && <td className="selection-cell sticky-col" style={{ left: 0 }} />}
                {visibleFields.map((f, index) => {
                  // A window: over every record of the view, from the server.
                  const loaded = paging.summaries?.[f.id];
                  const summary = paging.window
                    ? (isWindowSummary(loaded) ? loaded : null)
                    : columnSummary(
                        f,
                        shown,
                        calculationFor(view.calculations, f.id),
                      );
                  return (
                    <td key={f.id} className={stickyCell(f, index).className || undefined} style={stickyCell(f, index).style}>
                      <div className="column-calculation-cell">
                        {/* The count below the first column; with pages the
                            pager says it. With no records the empty state
                            below says so (#606). */}
                        {index === 0 && !pageSize && shown.length > 0 && (
                          <span className="record-count [font-size:var(--text-sm)]">
                            {/* Grouped: the groups too – said once, here (#1347). */}
                            {grouped && `${groups.length.toLocaleString(LOCALE_TAG)} ${t("Gruppen ·", "Groups ·")} `}
                            {shownCount === 1 ? t("1 Eintrag", "1 record") : `${shownCount.toLocaleString(LOCALE_TAG)} ${t("Einträge", "records")}`}
                          </span>
                        )}
                        <button
                          className={`column-calculation${summary ? "" : " column-calculation-empty"}`}
                          title={summary ? `${f.name}: ${summaryText(summary, f, t)}` : undefined}
                          disabled={schemaBusy}
                          aria-haspopup="menu"
                          onClick={(e) => {
                            const box = e.currentTarget.getBoundingClientRect();
                            setCalculationMenu({ x: box.left, y: box.bottom + 4, id: f.id });
                          }}
                        >
                          {summary ? (
                            // Below its column the name is only read out.
                            <>
                              <span className="sr-only">{f.name}: </span>
                              <strong>{summaryText(summary, f, t)}</strong>
                            </>
                          ) : (
                            // The name says which column: "Status: Berechnen"
                            // – it contains the visible text (WCAG 2.5.3).
                            <>
                              <span className="sr-only">{f.name}: </span>
                              <span>{t("Berechnen", "Calculate")}</span>
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                  );
                })}
                {editable && <td />}
              </tr>
            </tfoot>
          </table>
        </ScrollFade>
      )}
      {lanes && (
        <div className={`board board-swimlanes${tintColumns ? " board-tinted" : ""}`}>
          <div className="board-lane-head position-sticky top-[0] z-2 [background:var(--bg)] pb-fixed-8 [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]">
            {groups.map((g) => (
              <header
                key={g.key}
                className={`board-lane-column flex gap-fixed-9${collapsed(g.key) ? " collapsed" : ""}${ungroupedEmpty(g)}`}
                aria-label={t(`Spalte ${g.label}`, `Column ${g.label}`)}
              >
                <button
                  className="icon-button group-toggle"
                  aria-expanded={!collapsed(g.key)}
                  aria-label={collapsed(g.key) ? t(`Gruppe ${g.label} ausklappen`, `Expand group ${g.label}`) : t(`Gruppe ${g.label} einklappen`, `Collapse group ${g.label}`)}
                  disabled={schemaBusy}
                  onClick={() =>
                    setGroupsCollapsed([g.key], !collapsed(g.key)).catch(reportError)
                  }
                >
                  <CaretRight
                    size={14}
                    style={{
                      transform: collapsed(g.key) ? undefined : "rotate(90deg)",
                    }}
                  />
                </button>
                <span className={g.missing ? "tag tag-choice group-missing" : g.value === null ? `tag tag-choice tag-${legacyOptionColor(g.label)}` : chipClass(groupField, g.label)} {...(g.value === null ? {} : optionData(groupField, g.label))}>
                  {g.value !== null && groupField && isTagField(groupField) && <TagSymbol icon={tagByName(tagOptions.tags, g.label).icon} />}
                  {g.label}
                </span>
                <WipCount count={g.rows.length} limit={view.wip?.[g.key]} />

                {!collapsed(g.key) && groupMoveButtons(g, true)}
              </header>
            ))}
          </div>
          {lanes.map((lane) => {
            const laneKey = subgroupCollapseKey("lane", lane.key),
              closed = collapsed(laneKey);
            return (
              <section
                key={lane.key}
                className="board-lane [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] p-[theme(--spacing-fixed-8)_0_theme(--spacing-fixed-12)]"
                aria-label={t(`Swimlane ${lane.label}`, `Swimlane ${lane.label}`)}
              >
                <div className="board-lane-title position-sticky left-[0] w-fit mb-fixed-8">
                  <button
                    className="group-toggle"
                    aria-expanded={!closed}
                    aria-label={closed ? t(`Swimlane ${lane.label} ausklappen`, `Expand swimlane ${lane.label}`) : t(`Swimlane ${lane.label} einklappen`, `Collapse swimlane ${lane.label}`)}
                    disabled={schemaBusy}
                    onClick={() => setGroupsCollapsed([laneKey], !closed).catch(reportError)}
                  >
                    <CaretRight
                      size={14}
                      style={{
                        transform: closed ? undefined : "rotate(90deg)",
                      }}
                    />
                    <span>{lane.label}</span>
                    <span className="muted">{lane.rows.length}</span>
                  </button>
                </div>
                {!closed && (
                  <div className="board-lane-cells">
                    {groups.map((g) => {
                      const key = nestedKey(g.key, lane.key),
                        cellRows =
                          subgroups
                            .get(g.key)
                            ?.find((sg) => sg.key === lane.key)?.rows || [],
                        target = { ...g, key, rows: cellRows };
                      return (
                        <div
                          key={g.key}
                          role="group"
                          aria-label={`${g.label} · ${lane.label}`}
                          className={`board-cell flex gap-fixed-8${collapsed(g.key) ? " collapsed" : ""}${ungroupedEmpty(g)}${columnClass(g)}`}
                          {...rowZone(target)}
                        >
                          {collapsed(g.key) ? (
                            <span className="muted">{cellRows.length}</span>
                          ) : (
                            <>
                              {deepCards(
                                cellRows,
                                [g, { ...lane, rows: cellRows }],
                                key,
                              )}
                              {canSubEdit && (
                                <button
                                  className="new-record"
                                  title={t(`Eintrag in ${g.label} / ${lane.label} hinzufügen`, `Add record in ${g.label} / ${lane.label}`)}
                                  onClick={() =>
                                    createRow({
                                      [groupField!.id]: groupCellValue(
                                        groupField!,
                                        g.value,
                                      ),
                                      [subField!.id]: groupCellValue(
                                        subField!,
                                        lane.value,
                                      ),
                                    })
                                  }
                                >
                                  <Plus size={16} />
                                  {t("Neu", "New")}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
      {view.type === "board" && !lanes && !groupField && viewEditable && !compact && (
        <p className="board-group-hint flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-10)] text-secondary-text [font-size:var(--text-base)]" role="note">
          <span>
            {t(
              "Die Spalten eines Boards kommen aus einer Auswahl-, Status- oder Personen-Eigenschaft.",
              "A board's columns come from a select, status or person property.",
            )}
          </span>
          <button type="button" className="button compact" onClick={() => (phoneBar ? choosePhoneSheet("group") : phoneLayout ? setGroupChipOpen(true) : openViewSettings("group"))}>
            <Rows size={15} aria-hidden />
            {t("Gruppieren nach", "Group by")}
          </button>
        </p>
      )}
      {view.type === "board" && !lanes && (
        <ScrollFade className={`board${keyLift ? " board-lifting" : ""}${tintColumns && groupField ? " board-tinted" : ""}`}>
          {groups.map((g) => (
            <section
              className={`board-column${collapsed(g.key) ? " collapsed" : ""}${groupDrop === g.key ? " group-drop" : ""}${ungroupedEmpty(g)}${columnClass(g)}`}
              key={g.key}
              data-group-key={g.key}
              aria-label={t(`Gruppe ${g.label}`, `Group ${g.label}`)}
            >
              <header
                className={viewEditable && !schemaBusy ? "column-draggable" : undefined}
                onPointerDown={(e) => {
                  // The mouse drags the column by its header; fingers use
                  // the handle.
                  if (e.pointerType !== "touch") beginColumnDrag(e, g);
                }}
              >
                {collapsed(g.key) && (
                  // Folded, the column is only this strip: the way back.
                  <button
                    className="icon-button group-toggle"
                    aria-expanded={false}
                    aria-label={t(`Gruppe ${g.label} ausklappen`, `Expand group ${g.label}`)}
                    disabled={schemaBusy}
                    onClick={() => setGroupsCollapsed([g.key], false).catch(reportError)}
                  >
                    <CaretRight size={14} />
                  </button>
                )}
                <span className={g.missing ? "tag tag-choice group-missing" : g.value === null ? `tag tag-choice tag-${legacyOptionColor(g.label)}` : chipClass(groupField, g.label)} {...(g.value === null ? {} : optionData(groupField, g.label))}>
                  {g.value !== null && groupField && isTagField(groupField) && <TagSymbol icon={tagByName(tagOptions.tags, g.label).icon} />}
                  {g.label}
                </span>
                {(!groupSettings.hideCounts || view.wip?.[g.key]) && <WipCount count={g.rows.length} limit={view.wip?.[g.key]} />}
                {viewEditable && (
                  <button
                    className="group-drag"
                    aria-label={t(`Gruppe ${g.label} ziehen`, `Drag group ${g.label}`)}
                    disabled={schemaBusy}
                    data-no-edge-swipe=""
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      beginColumnDrag(e, g);
                    }}
                  >
                    <DotsSixVertical size={14} />
                  </button>
                )}
                {!collapsed(g.key) && boardColumnMenu(g)}
              </header>
              {!collapsed(g.key) &&
                g.rows.slice(0, groupLimits[g.key] ?? ROW_STEP).map((r) => card(r, g.key))}
              {!collapsed(g.key) && g.rows.length > (groupLimits[g.key] ?? ROW_STEP) && (
                <MoreRows
                  remaining={g.rows.length - (groupLimits[g.key] ?? ROW_STEP)}
                  onMore={() =>
                    setGroupLimits((current) => ({
                      ...current,
                      [g.key]: (current[g.key] ?? ROW_STEP) + ROW_STEP,
                    }))
                  }
                />
              )}
              {editable && !collapsed(g.key) && (
                <button
                  className="new-record"
                  onClick={() =>
                    createRow(
                      groupField && canGroupEdit
                        ? {
                            [groupField.id]: groupCellValue(
                              groupField,
                              g.value,
                            ),
                          }
                        : {},
                    )
                  }
                >
                  <Plus size={16} />
                  {newRecordTitle}
                </button>
              )}
            </section>
          ))}
          {/* "+ New group" after the last column: a quiet button (the group
              list has the same row); an embedded board's dashed box. */}
          {canAddGroup && groupField && (
            <AddBoardGroup ghost={!compact} disabled={schemaBusy} existing={groupField.options || []} onAdd={addBoardGroupOption} />
          )}
          {/* Nothing to group by (#933): the first column creates a select
              property ("Status") and groups the board by it. */}
          {viewEditable && optionsEditable && !groupField && (
            <AddBoardGroup
              disabled={schemaBusy}
              existing={[]}
              onAdd={(name) => {
                const next = addGroupSource({ fields, views: data.database.views }, view.id, name, crypto.randomUUID());
                return updateSchema(next.fields, next.views);
              }}
            />
          )}
        </ScrollFade>
      )}
      {/* Flashcards or forms switched off for the instance (#386): the view
          stays, without its content. */}
      {(view.type === "study" || view.type === "form") && moduleOffHere(VIEW_MODULE[view.type]) && (
        <p className="muted empty-state text-center items-center" role="note">
          {view.type === "study" ? t("Lernkarten sind auf dieser Instanz ausgeschaltet. Die Karten und dein Lernstand bleiben erhalten.", "Flashcards are switched off on this instance. The cards and your progress are kept.") : t("Formulare sind auf dieser Instanz ausgeschaltet. Das Formular und seine Antworten bleiben erhalten.", "Forms are switched off on this instance. The form and its answers are kept.")}
        </p>
      )}
      {view.type === "study" && !moduleOffHere("flashcards") && (
        <DatabaseStudy
          key={view.id}
          page={page}
          database={data.database}
          view={view}
          rows={data.rows}
          editable={editable}
          act={act}
          onOpenRow={setRowId}
          startSession={studyRequest === view.id}
          onSessionStarted={() => setStudyRequest(null)}
        />
      )}
      {view.type === "sprint" && (
        <DatabaseSprints
          pageId={page.id}
          database={data.database}
          rows={shown}
          members={members}
          editable={editable}
          readOnlyFields={data.readOnlyFields}
          act={act}
          onOpen={setRowId}
        />
      )}
      {/* A Flowlet's frame over the view (#1318): it asks the server itself,
          which applies the view's filter and sort, this reader's own filters
          and the search. An embedded view has no view of the database to
          bind to. */}
      {view.type === "flowlet" &&
        (view.flowlet && data.sourceVersion === undefined ? (
          <FlowletHost
            key={view.id}
            pageId={page.id}
            blockId={view.id}
            placement={view.flowlet}
            surface="database"
            editable={editable && !page.locked}
            view={{
              databaseId: page.id,
              viewId: view.id,
              state: () => ({ ...(!!appliedQuery.trim() && { search: appliedQuery.slice(0, 200), ...(!!searchField && { searchIn: searchField }) }), ...(!!personalApplied && { filters: personalApplied }) }),
            }}
            revision={JSON.stringify([appliedQuery, searchField, personalApplied, view.filters, view.filterGroup, view.sorts])}
            onSave={async (patch) => {
              try {
                await api("/api/command", { action: "database.flowlet", pageId: page.id, viewId: view.id, ...patch });
                if (patch.bindings !== undefined) await onRefresh();
              } catch (error) {
                onError(commandError(error));
              }
            }}
          />
        ) : (
          <p className="muted empty-state text-center items-center" role="note">
            {data.sourceVersion === undefined ? t("Wähle in den Einstellungen der Ansicht ein Flowlet.", "Choose a Flowlet in the view's settings.") : t("Flowlet-Ansichten gibt es nur in der Datenbank selbst.", "Flowlet views exist only in the database itself.")}
          </p>
        ))}
      {view.type === "checklist" && (
        <DatabaseChecklist
          key={view.id}
          databaseId={page.id}
          view={view}
          fields={fields}
          rows={shown}
          rule={checklistRuleNow}
          folds={data.feedFolds}
          members={members}
          related={related}
          editable={editable}
          readOnlyFields={data.readOnlyFields}
          display={(r, f) => display(r, f, "button")}
          onOpen={setRowId}
          onTick={async (r, ticked) => {
            if (checklistRuleNow) await updateCell(r, checklistRuleNow.field, tickValue(checklistRuleNow, ticked));
          }}
          onAdd={(title, section) => createRow(checklistNewRecord(fields, view, title, section, data.readOnlyFields).cells, false).catch(reportError)}
          onBulk={checklistBulk}
          onAddDoneProperty={editable && allowFieldChanges && !page.locked ? () => addDoneProperty().catch(reportError) : undefined}
          orderHandle={(r, key) => (editable ? orderHandle(r, key) : null)}
          rowEvents={(r, key) => ({ className: dropClass(r, key) })}
        />
      )}
      {view.type === "feed" && (
        <DatabaseFeed
          key={view.id}
          databaseId={page.id}
          folds={data.feedFolds?.[view.id]}
          rows={shown}
          fields={fields}
          visibleFields={visibleFields}
          view={view}
          members={members}
          comments={data.comments}
          commentsShown={commentsShown}
          display={(row, field) => display(row, field, "block")}
          onOpen={setRowId}
          orderHandle={(r) => (editable ? orderHandle(r) : null)}
          query={appliedQuery}
          rowEvents={(r) => ({ className: dropClass(r) })}
          editor={
            editable
              ? (r) => rowEditable(r) ? ({
                  property: (f) =>
                    computedTypes.includes(f.type) || fieldLocked(r, f) ? (
                      <span title={lockedTitle(f, r)}>{display(r, f, "block")}</span>
                    ) : (
                      <CellInput
                        field={f}
                        value={r.cells[f.id]}
                        members={members}
                        related={related}
                        onChange={(v) => updateCell(r, f, v)}
                        keepRequired
                        upload={uploadFile}
                        files={data.files}
                        links
                        formatted={isFormattedText(f, fields)}
                        multiline
                        optionPicker={optionPicker(f)}
                        relationCreate={relationCreate(f)}
                        relationFilter={relationFilter(f)}
                      />
                    ),
                  document: (
                    <RowDocument
                      key={`${r.id}-${documentRevision}`}
                      pageId={page.id}
                      place={page}
                      rowId={r.id}
                      userId={userId}
                      pages={pages}
                      members={members}
                      editable
                      fields={fields}
                      templates={data.rowTemplates}
                      draftOf={templateDraft?.rowId === r.id ? templateDraft.templateId : undefined}
                      inline
                      onError={onError}
                      onChanged={onRefresh}
                    />
                  ),
                }) : undefined
              : undefined
          }
          onComment={async (r, body) => {
            // A double submit of the same draft posts it once.
            const draft = commentSendScope(page.id, r.id);
            const result = await act(keyed({ action: "comment.create", rowId: r.id, body }, draftKey(draft, body)));
            if (result) draftSent(draft);
            return result;
          }}
        />
      )}
      {view.type === "gallery" &&
        (grouped ? (
          // Grouped (#gallery sections): a header with the group's chip, its
          // count, "…" and "+", then its cards and a "+ New" card.
          <div className="gallery-groups">
            {groups.map((g) => (
              <section key={g.key} className="gallery-group" aria-label={t(`Gruppe ${g.label}`, `Group ${g.label}`)}>
                {groupHeader(g, true)}
                {!collapsed(g.key) &&
                  (subField
                    ? (subgroups.get(g.key) || []).map((sg) => (
                        <Fragment key={sg.key}>
                          {subgroupHeader(g, sg)}
                          {!subCollapsed(g.key, sg.key) && galleryCards(sg.rows, [g, sg], nestedKey(g.key, sg.key))}
                        </Fragment>
                      ))
                    : galleryCards(g.rows, [g], g.key, editable && (canGroupEdit || g.value === null) && galleryNewCard(g)))}
              </section>
            ))}
          </div>
        ) : (
          <div className={`gallery gallery-size-${galleryConfig.size}${galleryCovers ? "" : " gallery-plain"}`}>
            {shown.slice(0, rowLimit).map((r) => card(r))}
            {shown.length > rowLimit && (
              <MoreRows auto remaining={shown.length - rowLimit} onMore={() => setRowLimit((l) => l + ROW_STEP)} />
            )}
            {editable && shown.length <= rowLimit && galleryNewCard()}
          </div>
        ))}
      {view.type === "list" && (
        <div className={`record-list relative${listTitleWidth ? " record-list-sized" : ""}`} ref={listRef}>
          {viewEditable && shown.length > 0 && (
            <ListTitleResizer
              listRef={listRef}
              width={view.listTitleWidth}
              onLive={setListTitleDrag}
              onSave={(width) => updateView({ listTitleWidth: width })}
            />
          )}
          {grouped
            ? groups.map((g) => (
                <section
                  key={g.key}
                  aria-label={t(`Gruppe ${g.label}`, `Group ${g.label}`)}
                  className="database-list-group [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]"
                >
                  {groupHeader(g)}
                  {!collapsed(g.key) &&
                    nestedRows(g, listRow, false)}
                </section>
              ))
            : [
                ...shown.slice(0, rowLimit).map((r) => listRow(r)),
                shown.length > rowLimit && (
                  <MoreRows
                    key="more"
                    auto
                    remaining={shown.length - rowLimit}
                    onMore={() => setRowLimit((l) => l + ROW_STEP)}
                  />
                ),
                paging.window && shownCount > data.rows.length && (
                  <MoreRows key="window" auto remaining={shownCount - data.rows.length} onMore={() => paging.loadMore().catch(reportError)} />
                ),
              ]}
        </div>
      )}
      {view.type === "calendar" && (
        <DatabaseCalendar
          key={view.id}
          pageId={page.id}
          rows={shown}
          fields={fields}
          view={view}
          version={data.database.version}
          editable={editable}
          viewEditable={viewEditable}
          onOpen={(id, date, zone) => setRowId(id, date, zone)}
          onCreate={createRow}
          onView={updateView}
          onSchedule={(input) => rowChange(input, (sent) => mutate({ pageId: page.id, ...sent }))}
          titleText={recordTitleText}
          readOnlyFields={scheduleLocked}
          editDateRequest={editDateRequest}
          openSetting={
            <label className="calendar-setting">
              <span>{t("Einträge öffnen als", "Open records as")}</span>
              <Select
                aria-label={t("Einträge öffnen als", "Open records as")}
                disabled={!viewEditable}
                value={view.recordOpen || ""}
                onChange={(e) =>
                  updateView({
                    recordOpen: recordOpenModes.find((mode) => mode === e.target.value),
                  }).catch(reportError)
                }
              >
                <option value="">{t(`Wie die Datenbank (${t(recordOpenLabels[recordLayout.open])})`, `Like the database (${t(recordOpenLabels[recordLayout.open])})`)}</option>
                {recordOpenModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(recordOpenLabels[mode])}
                  </option>
                ))}
              </Select>
            </label>
          }
          colorOf={deviceColor ? () => deviceColor : undefined}
        />
      )}
      {view.type === "timeline" && (
        <DatabaseTimeline
          key={view.id}
          valueText={valueText}
          titleText={recordTitleText}
          pageId={page.id}
          rows={shown}
          fields={fields}
          view={view}
          version={data.database.version}
          editable={editable}
          viewEditable={viewEditable}
          selectedId={dockedId}
          readOnlyFields={scheduleLocked}
          headerExtra={phoneLayout ? undefined : <CalendarSubscribe pageId={page.id} viewId={view.id} />}
          onOpen={setRowId}
          onView={updateView}
          onSchedule={(input) => rowChange(input, (sent) => mutate({ pageId: page.id, ...sent }))}
          onSchema={
            allowFieldChanges
              ? (nextFields, patch) =>
                  updateSchema(
                    nextFields,
                    views.map((v) => (v.id === view.id ? { ...v, ...patch } : v)),
                  )
              : undefined
          }
        />
      )}
      {view.type === "chart" && (
        <DatabaseChart
          key={view.id}
          view={view}
          version={data.database.version}
          fields={fields}
          rows={shown}
          related={related}
          members={members}
          schemas={data.relatedSchemas}
          sprints={data.database.settings?.sprints}
          editable={viewEditable}
          onOpenRow={setRowId}
          onSave={(chart, version) =>
            updateSchema(
              fields,
              data.database.views.map((v) =>
                v.id === view.id ? { ...v, chart } : v,
              ),
              undefined,
              version,
            )
          }
        />
      )}
      {view.type === "form" && !moduleOffHere("forms") && (
        <DatabaseForm
          page={page}
          fields={fields}
          form={data.form}
          editable={editable}
          act={act}
          members={members}
          related={formRelated}
          upload={editable ? uploadFile : undefined}
          rows={data.rows}
          version={data.database.version}
        />
      )}
      {!paging.ready && (
        // A large database: the view's records are on their way.
        <p className="database-loading muted" role="status" aria-busy="true">
          {paging.failed ? t("Die Einträge konnten nicht geladen werden. Lade die Seite neu.", "The records could not be loaded. Reload the page.") : t("Einträge werden geladen …", "Loading records …")}
        </p>
      )}
      {paging.ready && shown.length === 0 && view.type !== "form" && view.type !== "chart" && view.type !== "study" && view.type !== "flowlet" && !(view.type === "checklist" && (editable || !checklistRuleNow)) && (
        // The view's one empty state (#717, #1601): the timeline, the feed
        // and the phone's cards show no notice of their own. The funnel only
        // while a search or filter hides records, with the way back (clear
        // the search, remove the filters);
        // "Add your first record" is a button.
        <EmptyState
          className="database-empty"
          icon={appliedQuery || activeFilterCount ? <Funnel /> : <Rows />}
          title={t("Keine Einträge", "No records")}
          text={
            appliedQuery || activeFilterCount
              ? t("Passe deine Suche oder Filter an.", "Adjust your search or filters.")
              : editable
                ? undefined
                : t("Diese Datenbank hat noch keine Einträge.", "This database has no records yet.")
          }
          action={
            appliedQuery || activeFilterCount ? (
              query ? (
                <Button onClick={() => setQuery("")}>{t("Suche leeren", "Clear search")}</Button>
              ) : activeFilterCount && viewEditable ? (
                <Button onClick={() => updateView({ filters: [], filterGroup: { kind: "group", join: "and", rules: [] } }).catch(reportError)}>{t("Filter entfernen", "Remove filters")}</Button>
              ) : undefined
            ) : editable ? (
              <Button variant="primary" size="sm" onClick={() => createRow().catch(reportError)}>
                {t("Füge deinen ersten Eintrag hinzu", "Add your first record")}
              </Button>
            ) : undefined
          }
        />
      )}
      </>
      </ViewTransition>
      </>)}
      <input
        type="file"
        accept=".csv,.xlsx,.numbers,.md,.markdown,.zip"
        multiple
        hidden
        ref={importRef}
        onChange={async (e) => {
          const picked = [...(e.target.files || [])];
          const f = picked[0];
          if (!f) return;
          // An Excel workbook (#779) or Numbers file: read on the server, a
          // sheet chosen, then imported like a CSV (importCsvRows).
          if (/\.(xlsx|numbers)$/i.test(f.name)) {
            setSheetFile(f);
            e.target.value = "";
            return;
          }
          // Markdown files (or a ZIP of them) become records with their frontmatter.
          if (!/\.csv$/i.test(f.name)) {
            setMarkdownFiles(picked);
            e.target.value = "";
            return;
          }
          e.target.value = "";
          await readCsvImport(f).catch(reportError);
        }}
      />
      {sheetFile && (
        <Suspense fallback={null}>
          <SheetRecordsImport
            pageId={page.id}
            file={sheetFile}
            onClose={() => setSheetFile(null)}
            onError={onError}
            onRows={async (sheet) => setImporting(sheet)}
          />
        </Suspense>
      )}
      {importing && (
        <Suspense fallback={null}>
          <ImportMapping
            pageId={page.id}
            data={importing}
            fields={fields}
            canCreate={editable && allowFieldChanges}
            previewMatch={editable && (data.rowsPaged || data.rows.length > 0) ? previewMatch : undefined}
            relationProperties={relationProperties}
            previewRelations={previewRelations}
            relationTitlesMiss={relationTitlesMiss}
            onClose={() => setImporting(null)}
            onError={onError}
            onImport={async (mapped, progress, signal) => {
              await importCsvRows(mapped, progress, signal);
              const max = IMPORT_MAX_ROWS.toLocaleString(LOCALE_TAG);
              if (importing.truncated)
                showToast({
                  text: t(
                    `Übernommen wurden höchstens die ersten ${max} Zeilen und 200 Spalten des Blatts.`,
                    `At most the first ${max} rows and 200 columns of the sheet were taken over.`,
                  ),
                });
            }}
          />
        </Suspense>
      )}
      {markdownFiles && (
        <MarkdownRecordsImport
          pageId={page.id}
          files={markdownFiles}
          onClose={() => setMarkdownFiles(null)}
          onError={onError}
          onDone={async (created, updated) => {
            setMarkdownFiles(null);
            await onRefresh();
            showToast({
              text: updated
                ? t(`${created} Einträge importiert, ${updated} aktualisiert.`, `${created} records imported, ${updated} updated.`)
                : created === 1
                  ? t("1 Eintrag importiert.", "1 record imported.")
                  : t(`${created} Einträge importiert.`, `${created} records imported.`),
            });
          }}
        />
      )}
      {filterOpen && (
        <Modal sheet
          open
          onClose={closeFilters}
          title={t("Filter bearbeiten", "Edit filters")}
          wide
        >
          <DatabaseFilterEditor
            key={view.id}
            view={view}
            version={data.database.version}
            fields={fields}
            rows={data.rows}
            related={related}
            relatedSchemas={data.relatedSchemas}
            members={members}
            me={userId}
            editable={viewEditable}
            start={filterStart}
            onClose={closeFilters}
            onSave={(filterGroup, version) =>
              updateSchema(
                fields,
                data.database.views.map((v) =>
                  v.id === view.id ? { ...v, filters: [], filterGroup } : v,
                ),
                undefined,
                version,
              )
            }
          />
        </Modal>
      )}
      {personalAdvanced !== false && personal && (
        // An advanced filter of one's own (#1347): one nested group, edited
        // in the full editor; on top of the view's saved filters.
        <Modal sheet
          open
          onClose={() => setPersonalAdvanced(false)}
          title={t("Erweiterter Filter", "Advanced filter")}
          wide
        >
          <DatabaseFilterEditor
            key={`${view.id}:${personalAdvanced}`}
            view={{
              ...view,
              filters: [],
              filterGroup:
                personalAdvanced !== null && personal.rules[personalAdvanced]?.kind === "group"
                  ? personal.rules[personalAdvanced]
                  : { kind: "group", join: "and", rules: [] },
            }}
            version={0}
            fields={fields}
            rows={data.rows}
            related={related}
            relatedSchemas={data.relatedSchemas}
            members={members}
            me={userId}
            editable
            onClose={() => setPersonalAdvanced(false)}
            onSave={async (group) => {
              const index = personalAdvanced;
              const empty = filterCount(group) === 0;
              changePersonal(
                index === null
                  ? empty
                    ? personal
                    : { kind: "group", join: "and", rules: [...personal.rules, group] }
                  : replacePersonalRule(personal, index, empty ? null : group),
              );
              return true;
            }}
          />
        </Modal>
      )}
      {viewSection && (
        <SettingsDialog
          title={t("Ansicht konfigurieren", "Configure view")}
          subtitle={view.name}
          onClose={() => setViewSection(null)}
          // Beside the view as a panel on the right (no backdrop); a sheet on phones.
          className={`view-settings${phoneLayout ? "" : " modal-side"}`}
          sections={viewSettingsSections}
          section={viewSection}
          onSection={setViewSection}
        >
          <fieldset className="schema-settings sd-fieldset" disabled={schemaBusy} aria-busy={schemaBusy}>
            {viewSettingsBody(viewSection, false)}
          </fieldset>
        </SettingsDialog>
      )}
      {settingsPage && !phoneLayout && viewSettingsPanel()}
      <Modal sheet
        open={bulk !== null}
        onClose={() => {
          if (!bulkBusy) setBulk(null);
        }}
        title={
          bulk === "delete"
            ? t("Einträge löschen", "Delete records")
            : t("Einträge gemeinsam bearbeiten", "Edit records together")
        }
      >
        <p>
          {selectionRows.length} {t("ausgewählte Einträge. Vor der Änderung wird eine Datenbankversion gesichert.", "selected records. A database version is saved before the change.")}
        </p>
        {bulk === "update" && (
          <>
            <label>
              {t("Eigenschaft", "Property")}
              <Select
                aria-label={t("Eigenschaft", "Property")}
                value={bulkField}
                onChange={(e) => {
                  setBulkField(e.target.value);
                  setBulkValue(undefined);
                }}
              >
                {fields
                  .filter((f) => !computedTypes.includes(f.type) && !lockedFields.has(f.id))
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </Select>
            </label>
            {fields.find((f) => f.id === bulkField) && (
              <FieldLabel field={fields.find((f) => f.id === bulkField)!}>
                {t("Neuer Wert", "New value")}
                <CellInput
                  key={bulkField}
                  field={fields.find((f) => f.id === bulkField)!}
                  value={bulkValue}
                  members={members}
                  related={related}
                  relationCreate={relationCreate(fields.find((f) => f.id === bulkField)!)}
                  relationFilter={relationFilter(fields.find((f) => f.id === bulkField)!)}
                  onChange={setBulkValue}
                  upload={editable ? uploadFile : undefined}
                  files={data.files}
                  formatted={isFormattedText(fields.find((f) => f.id === bulkField), fields)}
                  commit="change"
                />
              </FieldLabel>
            )}
          </>
        )}
        <button
          className={`button ${bulk === "delete" ? "danger" : "primary"}`}
          disabled={bulkBusy || (bulk === "update" && bulkValue === undefined)}
          onClick={(e) => {
            const invalid = e.currentTarget
              .closest('[role="dialog"]')
              ?.querySelector<HTMLInputElement>("input:invalid");
            if (invalid) {
              invalid.reportValidity();
              return;
            }
            bulkAction(bulk === "delete" ? "delete" : "update").catch(reportError);
          }}
        >
          {bulkBusy
            ? t("Wird gespeichert …", "Saving …")
            : bulk === "delete"
              ? t("Einträge löschen", "Delete records")
              : t("Änderung anwenden", "Apply change")}
        </button>
      </Modal>
      <p role="status" className="sr-only">
        {orderStatus}
      </p>
      <Modal sheet
        open={!!moveDialog}
        onClose={() => setMoveDialog(null)}
        title={t("Eintrag verschieben", "Move record")}
      >
        <p>
          {(() => {
            const title = moveRow ? cellText(moveRow.cells[fields[0].id]) || t("Ohne Titel", "Untitled") : t("Eintrag", "Record||database noun");
            return t(`„${title}“ in Ansicht „${view.name}“ anordnen.`, `Arrange “${title}” in the view “${view.name}”.`);
          })()}
        </p>
        <p className="muted">
          {t("Die Reihenfolge gilt für diese Ansicht. Ausgeblendete Einträge behalten ihre relative Reihenfolge.", "The order applies to this view. Hidden records keep their relative order.")}
        </p>
        <div className="row-move-actions display-grid grid-cols-[1fr_1fr] gap-fixed-8 m-[theme(--spacing-fixed-18)_0]">
          <button
            className="button"
            disabled={orderBusy || !moveRow || moveIndex <= 0}
            onClick={() =>
              moveRow &&
              moveTo(
                moveRow,
                moveSiblings[0]?.id,
                "before",
                moveDialog?.groupKey,
              )
            }
          >
            {t("An den Anfang", "To the top")}
          </button>
          <button
            className="button"
            disabled={orderBusy || !moveRow || moveIndex <= 0}
            onClick={() =>
              moveRow &&
              moveTo(
                moveRow,
                moveSiblings[moveIndex - 1]?.id,
                "before",
                moveDialog?.groupKey,
              )
            }
          >
            {t("Nach oben", "Up")}
          </button>
          <button
            className="button"
            disabled={
              orderBusy ||
              !moveRow ||
              moveIndex < 0 ||
              moveIndex === moveSiblings.length - 1
            }
            onClick={() =>
              moveRow &&
              moveTo(
                moveRow,
                moveSiblings[moveIndex + 1]?.id,
                "after",
                moveDialog?.groupKey,
              )
            }
          >
            {t("Nach unten", "Down")}
          </button>
          <button
            className="button"
            disabled={
              orderBusy ||
              !moveRow ||
              moveIndex < 0 ||
              moveIndex === moveSiblings.length - 1
            }
            onClick={() =>
              moveRow &&
              moveTo(
                moveRow,
                moveSiblings.at(-1)?.id,
                "after",
                moveDialog?.groupKey,
              )
            }
          >
            {t("Ans Ende", "To the end")}
          </button>
        </div>
        <label>
          {t("Position", "Position")}
          <Select
            aria-label={t("Verschiebeposition", "Move position")}
            value={movePlacement}
            onChange={(e) =>
              setMovePlacement(z.enum(["before", "after"]).parse(e.target.value))
            }
          >
            <option value="before">{t("Vor dem Eintrag", "Before the record")}</option>
            <option value="after">{t("Nach dem Eintrag", "After the record")}</option>
          </Select>
        </label>
        <label>
          {t("Bezugseintrag", "Reference record")}
          <Select
            aria-label={t("Bezugseintrag", "Reference record")}
            value={moveTarget}
            onChange={(e) => setMoveTarget(e.target.value)}
          >
            <option value="">{t("Eintrag auswählen …", "Choose record …")}</option>
            {moveSiblings
              .filter((r) => r.id !== moveRow?.id)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {recordTitleText(r) || t("Ohne Titel", "Untitled")}
                </option>
              ))}
          </Select>
        </label>
        <div className="modal-actions">
          <button
            className="button primary"
            disabled={orderBusy || !moveRow || !moveTarget}
            onClick={() =>
              moveRow &&
              moveTo(moveRow, moveTarget, movePlacement, moveDialog?.groupKey)
            }
          >
            {t("Hierhin verschieben", "Move here")}
          </button>
        </div>
      </Modal>
      <Modal sheet
        open={!!sortMove}
        onClose={() => setSortMove(null)}
        title={t("Sortierung aufheben?", "Remove sorting?")}
      >
        <p>
          {t("Diese Ansicht wird automatisch sortiert. Zum manuellen Verschieben werden ihre Sortierregeln aufgehoben. Die bisherige Sortierung wird als Ausgangsreihenfolge gespeichert.", "This view is sorted automatically. Moving by hand removes its sorting rules. The current sorting is saved as the starting order.")}
        </p>
        <div className="modal-actions">
          <button
            className="button"
            disabled={orderBusy}
            onClick={() => setSortMove(null)}
          >
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            className="button primary"
            disabled={orderBusy}
            onClick={() => sortMove && submitMove(sortMove, true)}
          >
            {t("Sortierung aufheben und verschieben", "Remove sorting and move")}
          </button>
        </div>
      </Modal>
      <Modal
        open={newField}
        onClose={() => setNewField(false)}
        sheet
        className="field-dialog"
        title={
          fields.some((f) => f.id === fieldDraft.id)
            ? t("Eigenschaft bearbeiten", "Edit property")
            : t("Eigenschaft hinzufügen", "Add property")
        }
      >
        <form
          ref={fieldForm}
          onSubmit={async (e) => {
            e.preventDefault();
            // The answer of the "Update existing records?" panel, if any.
            const carry = carryRenames.current;
            carryRenames.current = undefined;
            if (
              !editable ||
              !allowFieldChanges ||
              schemaBusy ||
              (relationChanged && !relationReady)
            )
              return;
            if (fieldDraft.ai && unknownReferences(fieldDraft.ai.prompt, fields, fieldDraft.id).length) {
              setFieldError(t("Der KI-Auftrag verweist auf unbekannte Eigenschaften.", "The AI instruction refers to unknown properties."));
              return;
            }
            if (formulaProblem || formulaTooLong) {
              setFieldError(
                formulaProblem?.message ||
                  t("Die Formel enthält zu viele Eigenschaftsbezüge.", "The formula contains too many property references."),
              );
              return;
            }
            setFieldError("");
            const {
              bidirectional: _bidirectional,
              inverseName: _inverseName,
              fromRecord,
              ...draft
            } = fieldDraft;
            if (draft.type === "formula")
              draft.formula = rewriteFormulaReferences(
                draft.formula || "",
                formulaFields,
                "store",
              );
            // Conditions still without a value are left out (#1709).
            if (draft.pickerFilter) draft.pickerFilter = readyPickerFilter(draft.pickerFilter);
            // Options edited as text: a renamed option takes its records
            // along, an existing name written in its place merges it. That
            // changes records, so it is confirmed first (`carry`); declining
            // saves the options alone and the records keep the old names.
            const stored = fields.find((f) => f.id === fieldDraft.id);
            let renames: OptionRename[] = [];
            if (["select", "multiselect"].includes(draft.type) && !draft.tagOptions && draft.options) {
              if (stored && ["select", "multiselect"].includes(stored.type) && !stored.tagOptions)
                renames = optionRenames(stored.options || [], draft.options).map((r) => ({ field: draft.id, ...r }));
              // A renamed option takes the default along (#411), also with
              // "Nur Optionen speichern".
              if (draft.defaultValue && renames.length) {
                const renamed = renameDefault(draft.defaultValue, renames);
                if (renamed !== draft.defaultValue && z.util.isObject(renamed) && renamed.kind === "value") {
                  const value = renamed.value;
                  if (isCellText(value) || (Array.isArray(value) && value.every(isCellText)))
                    draft.defaultValue = { kind: "value", value };
                }
              }
              draft.options = cleanOptions(draft.options);
              // Colours of the options left (#242); `{}` clears them.
              if (draft.optionColors)
                draft.optionColors = Object.fromEntries(Object.entries(draft.optionColors).filter(([o]) => draft.options!.includes(o)));
            }
            if (renames.length && carry === undefined) {
              setOptionConfirm(renames);
              return;
            }
            // "Mehrere Personen" off (#535): records with several people
            // keep the first one – said before it happens.
            if (stored && isMultiPerson(stored) && draft.type === "person" && !isMultiPerson(draft)) {
              const several = recordsWithSeveralPeople(data.rows, stored.id);
              if (
                several > 0 &&
                !(await confirmDanger(
                  several === 1
                    ? t(
                        "„Mehrere Personen“ ausschalten? 1 Eintrag hat mehr als eine Person – er behält nur die erste.",
                        "Turn off “Several people”? 1 record has more than one person – it keeps only the first.",
                      )
                    : t(
                        `„Mehrere Personen“ ausschalten? ${several} Einträge haben mehr als eine Person – sie behalten nur die erste.`,
                        `Turn off “Several people”? ${several} records have more than one person – they keep only the first.`,
                      ),
                  t("Ausschalten", "Turn off"),
                ))
              )
                return;
            }
            setOptionConfirm(null);
            const next = fields.some((f) => f.id === fieldDraft.id)
              ? fields.map((f) => (f.id === fieldDraft.id ? draft : f))
              : [...fields, draft];
            // The values become the ticket numbers (#1087), when asked for.
            const takenOver = converting && takeover.keep && takeoverAnswer && takeoverAnswer !== "error" && (takeoverAnswer.preview?.taken ?? 0) > 0;
            const copyName = t(`${draft.name} (alt)`, `${draft.name} (old)`).slice(0, 200);
            const r = await updateSchema(
              next,
              undefined,
              relationChanged
                ? {
                    fieldId: draft.id,
                    enabled: bidirectional,
                    name:
                      fieldDraft.inverseName?.trim() ||
                      page.title.slice(0, 100),
                    targetVersion: relationTarget?.version,
                  }
                : undefined,
              fieldVersion,
              carry ? renames : undefined,
              takenOver ? { ticketTakeover: { fieldId: draft.id, ...(takeover.keepOld && { copyName }) } } : undefined,
            );
            const numbers = z.util.isObject(r) ? r.ticketNumbers : undefined;
            if (z.util.isObject(numbers) && isCellNumber(numbers.taken))
              showToast({
                text:
                  numbers.taken === 1
                    ? t("1 Nummer übernommen.", "1 number kept.")
                    : t(`${numbers.taken.toLocaleString(LOCALE_TAG)} Nummern übernommen.`, `${numbers.taken.toLocaleString(LOCALE_TAG)} numbers kept.`),
              });
            if (r) {
              setNewField(false);
              if (fromRecord && fromRecord === selected?.id) await revealRecordProperty(draft.id);
            } else
              setFieldError(
                t("Die Eigenschaft konnte nicht gespeichert werden. Dein Entwurf bleibt erhalten.", "The property could not be saved. Your draft is kept."),
              );
          }}
        >
          <label>
            {t("Name", "Name")}
            <input
              required
              autoFocus
              aria-label={t("Eigenschaftsname", "Property name")}
              value={fieldDraft.name}
              disabled={!editable || !allowFieldChanges || schemaBusy}
              onChange={(e) =>
                setFieldDraft((f) => ({ ...f, name: e.target.value }))
              }
            />
          </label>
          <label>
            {t("Typ", "Type")}
            <Select
              aria-label={t("Eigenschaftstyp", "Property type")}
              value={fieldDraft.ai ? "@ai" : fieldDraft.parent ? "@parent" : fieldDraft.type}
              disabled={
                !editable || !allowFieldChanges || schemaBusy || !!relationPair
              }
              onChange={({ target: { value: chosen } }) =>
                setFieldDraft((f) =>
                  chosen === "@ai"
                    ? { ...f, type: AI_OUTPUT_TYPES.includes(f.type) ? f.type : "text", parent: undefined, ai: { prompt: f.ai?.prompt || "" } }
                    : chosen === "@parent"
                    ? { ...f, type: "relation", parent: true, relationPage: page.id, pickerFilter: undefined, ai: undefined }
                    : !isFieldType(chosen)
                    ? f
                    : {
                        ...f,
                        type: chosen,
                        parent: undefined,
                        pickerFilter: undefined,
                        ai: undefined,
                        ...(() => {
                          const options = optionsOfValues(chosen, f);
                          return options ? { options } : {};
                        })(),
                        // Another type starts without a default (#411).
                        defaultValue: chosen === f.type ? f.defaultValue : undefined,
                        // "Link" is a format of formulas only (#1047).
                        // So is "Datum" (#1385).
                        ...((f.format === LINK_FORMAT || f.format === FORMULA_DATE_FORMAT) && chosen !== "formula" && { format: undefined }),
                        // "Als Symbol" belongs to the type it was chosen for (#1079).
                        linkDisplay: undefined,
                        ...(chosen === "id" && !f.prefix && { prefix: suggestedPrefix(page.title) }),
                      },
                )
              }
            >
              {/* A type of a hidden block (time tracking, #836) only for the field that has it. */}
              {/* The SLA property comes with SLA tracking (… → SLA), never chosen here (#1264). */}
              {Object.entries(fieldNames).filter(([k]) => k === fieldDraft.type || (k !== "sla" && moduleShownIn(hiddenModules, FIELD_MODULE[k]))).map(([k, n]) => (
                <option
                  key={k}
                  value={k}
                  // One aliases property per database; the title stays a
                  // property one can type or derive, not an ID (#463).
                  disabled={
                    (k === "aliases" && fields.some((f) => f.type === "aliases" && f.id !== fieldDraft.id)) ||
                    (computedTypes.includes(k) && k !== "formula" && k !== "rollup" && k !== fields[0]?.type && (fields[0]?.id === fieldDraft.id || !fields.length))
                  }
                >
                  {t(n[0], n[1])}
                </option>
              ))}
              <option value="@parent">{t("Übergeordneter Eintrag (Unteraufgaben)", "Parent record (subtasks)")}</option>
              {(canAi || fieldDraft.ai) && <option value="@ai">{t("KI-Eigenschaft", "AI property")}</option>}
            </Select>
          </label>
          {fieldDraft.ai && (
            <AiFieldEditor
              draft={fieldDraft}
              fields={fields}
              disabled={!editable || !allowFieldChanges || schemaBusy || !canAi}
              onChange={(patch) => setFieldDraft((f) => ({ ...f, ...patch }))}
            />
          )}
          {fieldDraft.ai && canAi && editable && fields.some((f) => f.id === fieldDraft.id && f.ai?.prompt === fieldDraft.ai?.prompt && f.type === fieldDraft.type) && (
            <div className="ai-field-run mt-fixed-4">
              <AiFillAll pageId={page.id} field={fieldDraft} onError={onError} onQueued={(n) => aiQueued(n)} />
              <small className="muted">{t("Berechnet die Werte aller Einträge neu (im Hintergrund).", "Recomputes the values of all records (in the background).")}</small>
            </div>
          )}
          {fieldDraft.type === "id" && (
            <label>
              {t("Präfix (optional)", "Prefix (optional)")}
              <input
                maxLength={10}
                pattern="[A-Z][A-Z0-9]{0,9}"
                aria-describedby="ticket-prefix-hint"
                value={fieldDraft.prefix || ""}
                onChange={(e) =>
                  // Cleared: no prefix at all, the ID is the plain number (#313).
                  setFieldDraft((f) => ({ ...f, prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") || undefined }))
                }
              />
              <small id="ticket-prefix-hint" className="muted">
                {fieldDraft.prefix
                  ? t(
                      `Jeder Eintrag bekommt automatisch eine Nummer wie ${fieldDraft.prefix}-123. Im Text wird sie zum Link, in Git-Commits zur Referenz.`,
                      `Every record automatically gets a number like ${fieldDraft.prefix}-123. In text it becomes a link, in Git commits a reference.`,
                    )
                  : t(
                      "Ohne Präfix zählt die ID einfach hoch (1, 2, 3 …). Verweise wie WEB-123 in Texten und Git-Commits gibt es nur mit Präfix.",
                      "Without a prefix the ID simply counts up (1, 2, 3 …). References like WEB-123 in text and Git commits only work with a prefix.",
                    )}
              </small>
            </label>
          )}
          {converting && (
            <TicketTakeover
              answer={takeoverAnswer}
              choice={takeover}
              onChoice={setTakeover}
              copyName={t(`${fieldDraft.name} (alt)`, `${fieldDraft.name} (old)`)}
              prefix={fieldDraft.prefix}
              onPrefix={(prefix) => setFieldDraft((f) => ({ ...f, prefix }))}
              disabled={schemaBusy}
            />
          )}
          {fieldDraft.type === "id" && storedField?.type === "id" && editable && allowFieldChanges && (
            <NextTicketNumber pageId={page.id} disabled={!editable || !allowFieldChanges} onError={onError} />
          )}
          {fieldDraft.type === "multiselect" && (
            <label>
              {t("Optionen", "Options")}
              <Select
                aria-label={t("Herkunft der Optionen", "Source of the options")}
                aria-describedby="tag-options-hint"
                value={fieldDraft.tagOptions ? "tags" : "own"}
                onChange={(e) =>
                  setFieldDraft((f) => ({ ...f, tagOptions: e.target.value === "tags" ? true : undefined }))
                }
              >
                <option value="own">{t("Eigene Liste", "Own list")}</option>
                <option value="tags">{t("Tags des Arbeitsbereichs", "Workspace tags")}</option>
              </Select>
              <small id="tag-options-hint" className="muted">
                {fieldDraft.tagOptions
                  ? t(
                      "Die Tags des Arbeitsbereichs mit ihren Farben. Einträge erscheinen in der Tag-Ansicht und unter #Tag in der Suche; ein neuer Wert erstellt einen Tag.",
                      "The workspace's tags with their colours. Records appear in the tag view and under #tag in the search; a new value creates a tag.",
                    )
                  : t(
                      "Mit den Tags des Arbeitsbereichs werden die bisherigen Optionen zu Tags.",
                      "With the workspace's tags, the current options become tags.",
                    )}
              </small>
            </label>
          )}
          {["select", "multiselect"].includes(fieldDraft.type) && !(fieldDraft.type === "multiselect" && fieldDraft.tagOptions) && (
            <label>
              {t("Optionen, durch Komma getrennt", "Options, separated by commas")}
              <input
                aria-describedby="option-rename-hint"
                value={optionsText ?? (fieldDraft.options?.join(", ") || "")}
                onBlur={() => setOptionsText(null)}
                onChange={(e) => {
                  setOptionsText(e.target.value);
                  setOptionConfirm(null);
                  setFieldDraft((f) => {
                    const options = e.target.value.split(",").map((s) => s.trim());
                    // A renamed option keeps its colour while typing (#242).
                    return { ...f, options, optionColors: carryColors(f.optionColors, optionRenames(f.options || [], options)) };
                  });
                }}
              />
              <small id="option-rename-hint" className="muted">
                {storedField && convertsToOptions(storedField, fieldDraft)
                  ? t(
                      "Die bisherigen Werte der Einträge werden zu Optionen (höchstens 1000); beim Speichern kommen die Werte aller Einträge dazu.",
                      "The records' current values become options (at most 1,000); saving adds the values of all records.",
                    )
                  : t(
                      "Eine umbenannte Option nimmt ihre Einträge mit. Der Name einer anderen Option an ihrer Stelle führt beide zusammen.",
                      "A renamed option takes its records along. Writing another option's name in its place merges the two.",
                    )}
              </small>
            </label>
          )}
          {hasOwnOptions(fieldDraft) && (() => {
            const options = cleanOptions(fieldDraft.options || []);
            // The colours as saving stores them: new options with the
            // colour they will get.
            const stored = fields.find((f) => f.id === fieldDraft.id);
            const preview = colorOptions([{ ...fieldDraft, options, optionColors: fieldDraft.optionColors ?? stored?.optionColors ?? {} }], stored ? [stored] : [])[0].optionColors;
            return (
              <OptionColorList
                options={options}
                colors={preview}
                onChange={(option, color) => setFieldDraft((f) => ({ ...f, optionColors: { ...preview, ...f.optionColors, [option]: color } }))}
                onReplace={(colors) => setFieldDraft((f) => ({ ...f, optionColors: colors }))}
                // The options' order (#1105): saved with the property, the
                // text field shows it at once.
                onReorder={
                  editable && allowFieldChanges && !schemaBusy
                    ? (next) => {
                        setOptionsText(null);
                        setOptionConfirm(null);
                        setFieldDraft((f) => ({ ...f, options: next }));
                      }
                    : undefined
                }
              />
            );
          })()}
          {(fieldDraft.type === "number" || fieldDraft.type === "formula") && (
            <label>
              {t("Format", "Format")}
              <Select
                aria-label={fieldDraft.type === "formula" ? t("Format", "Format") : t("Zahlenformat", "Number format")}
                value={fieldDraft.format || ""}
                onChange={(e) =>
                  setFieldDraft((f) => ({
                    ...f,
                    format: e.target.value,
                    // "Als Symbol" only with "Link" (#1079).
                    ...(f.type === "formula" && e.target.value !== LINK_FORMAT && { linkDisplay: undefined }),
                  }))
                }
              >
                {/* "Link" only for formulas (#1047). */}
                {Object.entries(fieldDraft.type === "formula" ? formulaFormats : numberFormats).map(([key, label]) => (
                  <option key={key} value={key}>
                    {t(label)}
                  </option>
                ))}
              </Select>
            </label>
          )}
          {(fieldDraft.type === "number" || fieldDraft.type === "formula") &&
            unitFormat(fieldDraft.format) && (
              // Own unit (#522); currencies and percent carry their own sign.
              <label>
                {t("Einheit", "Unit")}
                <input
                  maxLength={UNIT_MAX}
                  placeholder={t("z. B. kg, m, h", "e.g. kg, m, h")}
                  value={fieldDraft.unit || ""}
                  onChange={(e) => setFieldDraft((f) => ({ ...f, unit: e.target.value || undefined }))}
                />
              </label>
            )}
          {/* #1079: addresses as a small icon by their file type. */}
          {linkIconOffered(fieldDraft) && (
            <>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={fieldDraft.linkDisplay === "icon"}
                  disabled={!editable || !allowFieldChanges}
                  onChange={(e) =>
                    setFieldDraft((f) => ({ ...f, linkDisplay: e.target.checked ? "icon" : undefined }))
                  }
                />
                {t("Als Symbol", "As icon")}
              </label>
              {fieldDraft.linkDisplay === "icon" && (
                <p className="muted">
                  {t(
                    "Statt der Adresse zeigt die Zelle ein kleines Symbol für den Dateityp (PDF, Bild, Dokument, Tabelle, Archiv …). Ein Klick öffnet die Adresse in einem neuen Tab; die volle Adresse steht im Tooltip. Exporte und API behalten die Adresse.",
                    "Instead of the address, the cell shows a small icon for the file type (PDF, image, document, spreadsheet, archive …). A click opens the address in a new tab; the full address is in the tooltip. Exports and the API keep the address.",
                  )}
                </p>
              )}
            </>
          )}
          {fieldDraft.type === "number" && (
            <>
              <label>
                {t("Nachkommastellen", "Decimal places")}
                <Select
                  aria-label={t("Nachkommastellen", "Decimal places")}
                  value={fieldDraft.decimals ?? ""}
                  onChange={(e) =>
                    setFieldDraft((f) => ({
                      ...f,
                      decimals:
                        e.target.value === ""
                          ? undefined
                          : Number(e.target.value),
                    }))
                  }
                >
                  <option value="">{t("Automatisch", "Automatic")}</option>
                  {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                {t("Darstellung", "Display")}
                <Select
                  aria-label={t("Zahlendarstellung", "Number display")}
                  value={fieldDraft.rollupDisplay || "number"}
                  onChange={(e) =>
                    setFieldDraft((f) => {
                      const display = z.enum(["number", "bar", "ring", "rating"]).parse(e.target.value);
                      // Stars start at five unless a small maximum exists.
                      return {
                        ...f,
                        rollupDisplay: display,
                        ...(display === "rating" && (f.rollupMax || 0) > 10 && { rollupMax: 5 }),
                      };
                    })
                  }
                >
                  <option value="number">{t("Zahl", "Number")}</option>
                  <option value="bar">{t("Fortschrittsbalken", "Progress bar")}</option>
                  <option value="ring">{t("Fortschrittsring", "Progress ring")}</option>
                  <option value="rating">{t("Bewertung (Sterne)", "Rating (stars)")}</option>
                </Select>
              </label>
              {fieldDraft.rollupDisplay === "rating" && (
                <label>
                  {t("Anzahl Sterne", "Number of stars")}
                  <input
                    aria-label={t("Anzahl Sterne", "Number of stars")}
                    type="number"
                    min="1"
                    max="10"
                    step="1"
                    required
                    value={ratingMax(fieldDraft)}
                    onChange={(e) =>
                      setFieldDraft((f) => ({
                        ...f,
                        rollupMax: Math.min(
                          10,
                          Math.max(1, Math.round(Number(e.target.value) || 5)),
                        ),
                      }))
                    }
                  />
                </label>
              )}
              {fieldDraft.rollupDisplay &&
                fieldDraft.rollupDisplay !== "number" &&
                fieldDraft.rollupDisplay !== "rating" && (
                  <label>
                    {t("Zielwert", "Target value")}
                    <input
                      aria-label={t("Zielwert", "Target value")}
                      type="number"
                      min="0.000001"
                      step="any"
                      required
                      value={fieldDraft.rollupMax || 100}
                      onChange={(e) =>
                        setFieldDraft((f) => ({
                          ...f,
                          rollupMax: Number(e.target.value),
                        }))
                      }
                    />
                  </label>
                )}
            </>
          )}
          {fieldDraft.type === "date" && (
            <>
              {/* #327: off, the date fields offer no time; values that
                  have one keep it (and can lose it). */}
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={!fieldDraft.noTime}
                  disabled={!editable || !allowFieldChanges}
                  onChange={(e) =>
                    setFieldDraft((f) => ({
                      ...f,
                      noTime: e.target.checked ? undefined : true,
                    }))
                  }
                />
                {t("Mit Uhrzeit", "With time")}
              </label>
              {fieldDraft.noTime && (() => {
                const timed = data.rows.filter((r) => isTimed(r.cells[fieldDraft.id])).length;
                return (
                  <p className="muted">
                    {t(
                      "Neue Werte haben nur ein Datum. Vorhandene Uhrzeiten bleiben erhalten und lassen sich entfernen.",
                      "New values have a date only. Existing times are kept and can be removed.",
                    )}
                    {timed > 0 && " "}
                    {timed === 1
                      ? t("1 Eintrag hat noch eine Uhrzeit.", "1 record still has a time.")
                      : timed > 1
                        ? t(`${timed} Einträge haben noch eine Uhrzeit.`, `${timed} records still have a time.`)
                        : null}
                  </p>
                );
              })()}
            </>
          )}
          {/* #535: several people per record; off keeps the first one
              (confirmed on saving). */}
          {fieldDraft.type === "person" && (
            <>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={!!fieldDraft.multiPerson}
                  disabled={!editable || !allowFieldChanges}
                  onChange={(e) =>
                    setFieldDraft((f) => ({
                      ...f,
                      multiPerson: e.target.checked ? true : undefined,
                    }))
                  }
                />
                {t("Mehrere Personen", "Several people")}
              </label>
              <p className="muted">
                {fieldDraft.multiPerson
                  ? t(
                      "Ein Eintrag kann mehrere Mitglieder haben. Wer neu eingetragen wird, bekommt die Benachrichtigung.",
                      "A record can have several members. Whoever is newly added gets the notification.",
                    )
                  : t("Ein Eintrag hat höchstens ein Mitglied.", "A record has at most one member.")}
              </p>
            </>
          )}
          {fieldDraft.type === "formula" && (
            <FormulaEditor
              field={fieldDraft}
              fields={fields}
              rows={data.rows}
              related={related}
              schemas={data.relatedSchemas || {}}
              disabled={!editable || !allowFieldChanges || schemaBusy}
              onChange={(formula) => setFieldDraft((f) => ({ ...f, formula }))}
            />
          )}
          {fieldDraft.parent && (
            <p className="muted">
              {t(
                "Einträge können unter einem anderen Eintrag dieser Datenbank stehen – Epic, Story, Aufgabe. Tabellen zeigen sie als Baum, Boards als Swimlanes, der Fortschritt läuft nach oben.",
                "Records can sit below another record of this database – epic, story, task. Tables show them as a tree, boards as swimlanes, progress rolls up.",
              )}
            </p>
          )}
          {fieldDraft.type === "time" && (
            <label>
              {t("Schätzung aus (optional)", "Estimate from (optional)")}
              <Select
                aria-label={t("Eigenschaft mit der Schätzung in Stunden", "Property with the estimate in hours")}
                value={fieldDraft.estimateField || ""}
                onChange={(e) => setFieldDraft((f) => ({ ...f, estimateField: e.target.value || undefined }))}
              >
                <option value="">{t("Keine Schätzung", "No estimate")}</option>
                {fields
                  .filter((f) => f.type === "number")
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </Select>
              <small className="muted">
                {t("Start/Stopp und Nachtragen im Eintrag; Auswertung über das Menü „…“.", "Start/stop and adding time in the record; report in the “…” menu.")}
              </small>
            </label>
          )}
          {fieldDraft.type === "progress" && (
            <p className="muted">
              {fields.some((f) => f.parent)
                ? t("Zeigt, wie viel der Unteraufgaben erledigt ist (über alle Ebenen).", "Shows how much of the subtasks is done (across all levels).")
                : t("Lege zuerst eine Eigenschaft „Übergeordneter Eintrag“ an.", "First add a “Parent record” property.")}
            </p>
          )}
          {fieldDraft.type === "relation" && !fieldDraft.parent && (
            <>
              <label>
                {t("Verknüpfte Datenbank", "Linked database")}
                <Select
                  aria-label={t("Verknüpfte Datenbank", "Linked database")}
                  required
                  value={fieldDraft.relationPage || ""}
                  disabled={!editable || !allowFieldChanges || !!relationPair}
                  onChange={(e) =>
                    setFieldDraft((f) => ({
                      ...f,
                      relationPage: e.target.value,
                      // Its conditions name properties of the database before (#1709).
                      pickerFilter: undefined,
                    }))
                  }
                >
                  <option value="">{t("Auswählen …", "Select …")}</option>
                  <DatabaseOptions groups={linkableGroups} selected={fieldDraft.relationPage} />
                </Select>
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={bidirectional}
                  disabled={
                    !editable || !allowFieldChanges || !fieldDraft.relationPage
                  }
                  onChange={(e) =>
                    setFieldDraft((f) => ({
                      ...f,
                      bidirectional: e.target.checked,
                    }))
                  }
                />
                {t("Bidirektional verknüpfen", "Link in both directions")}
              </label>
              {bidirectional && !relationPair && (
                <label>
                  {t("Name der Rückrelation", "Name of the reverse relation")}
                  <input
                    aria-label={t("Name der Rückrelation", "Name of the reverse relation")}
                    maxLength={100}
                    value={fieldDraft.inverseName ?? page.title.slice(0, 100)}
                    onChange={(e) =>
                      setFieldDraft((f) => ({
                        ...f,
                        inverseName: e.target.value,
                      }))
                    }
                  />
                  <small>
                    {t("Eine neue Eigenschaft in der Zieldatenbank zeigt die zugehörigen Einträge. Änderungen werden in beide Richtungen übernommen.", "A new property in the target database shows the related records. Changes apply in both directions.")}
                  </small>
                </label>
              )}
              {relationPair && (
                <p className="muted">
                  {t("Verknüpft mit „", "Linked with “")}{inverseName || t("Rückrelation", "Reverse relation")}{t("“. Beim Deaktivieren oder Löschen bleiben die andere Eigenschaft und ihre Werte erhalten. Zum Ändern des Typs oder Ziels zuerst deaktivieren und speichern.", "”. When disabling or deleting, the other property and its values stay. To change the type or target, disable and save first.")}
                </p>
              )}
              {relationChanged && (
                <p role="status" className="muted">
                  {serverMessage(relationTarget?.error) ||
                    (!relationReady
                      ? t("Berechtigungen werden geprüft …", "Checking permissions …")
                      : t("Bearbeitungsrechte für beide Datenbanken vorhanden.", "Edit rights for both databases are present."))}
                </p>
              )}
            </>
          )}
          {/* The conditions the picker opens with (#1709); also for the parent record of subtasks. */}
          {fieldDraft.type === "relation" && editable && allowFieldChanges && (
            <RelationDefaultFilter
              field={fieldDraft}
              fields={
                fieldDraft.relationPage === page.id
                  ? fields
                  : (relationTarget?.id === fieldDraft.relationPage && relationTarget?.fields) || data.relatedSchemas?.[fieldDraft.relationPage || ""]
              }
              members={members}
              onChange={(pickerFilter) => setFieldDraft((f) => ({ ...f, pickerFilter }))}
            />
          )}
          {fieldDraft.type === "rollup" && (
            <>
              <label>
                Relation
                <Select
                  aria-label={t("Rollup-Relation", "Rollup relation")}
                  required
                  value={fieldDraft.relationField || ""}
                  onChange={(e) =>
                    setFieldDraft((f) => ({
                      ...f,
                      relationField: e.target.value,
                      rollupField: "",
                      aggregate: "count",
                    }))
                  }
                >
                  <option value="">{t("Auswählen …", "Select …")}</option>
                  {fields
                    .filter((f) => f.type === "relation")
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                </Select>
              </label>
              <label>
                {t("Eigenschaft", "Property")}
                <Select
                  aria-label={t("Rollup-Eigenschaft", "Rollup property")}
                  value={fieldDraft.rollupField || ""}
                  onChange={(e) =>
                    setFieldDraft((f) => ({
                      ...f,
                      rollupField: e.target.value,
                      aggregate: "count",
                    }))
                  }
                >
                  <option value="">{t("Nur verknüpfte Einträge zählen", "Only linked records count")}</option>
                  {rollupFields.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} · {t(...fieldNames[f.type])}
                    </option>
                  ))}
                </Select>
                {rollupRelation && !rollupFields.length && (
                  <small>{t("Die verknüpfte Datenbank ist nicht zugänglich.", "The linked database is not accessible.")}</small>
                )}
              </label>
              <label>
                {t("Berechnung", "Calculation")}
                <Select
                  aria-label={t("Rollup-Berechnung", "Rollup calculation")}
                  value={fieldDraft.aggregate || "count"}
                  onChange={(e) =>
                    setFieldDraft((f) => ({
                      ...f,
                      aggregate: z.enum(rollupAggregates).parse(e.target.value),
                      rollupDisplay: "number",
                    }))
                  }
                >
                  {allowedAggregates(rollupProperty).map((a) => (
                    <option key={a} value={a}>
                      {t(aggregateNames[a])}
                    </option>
                  ))}
                </Select>
              </label>
              {![
                "show_original",
                "show_unique",
                "earliest_date",
                "latest_date",
              ].includes(fieldDraft.aggregate || "count") && (
                <>
                  <label>
                    {t("Darstellung", "Display")}
                    <Select
                      aria-label={t("Rollup-Darstellung", "Rollup display")}
                      value={fieldDraft.rollupDisplay || "number"}
                      onChange={(e) =>
                        setFieldDraft((f) => ({
                          ...f,
                          rollupDisplay: z.enum(["number", "bar", "ring"]).parse(e.target.value),
                        }))
                      }
                    >
                      <option value="number">{t("Zahl", "Number")}</option>
                      <option value="bar">{t("Fortschrittsbalken", "Progress bar")}</option>
                      <option value="ring">{t("Fortschrittsring", "Progress ring")}</option>
                    </Select>
                  </label>
                  {fieldDraft.rollupDisplay &&
                    fieldDraft.rollupDisplay !== "number" &&
                    !percentAggregate(fieldDraft.aggregate) && (
                      <label>
                        {t("Zielwert", "Target value")}
                        <input
                          aria-label={t("Rollup-Zielwert", "Rollup target value")}
                          type="number"
                          min="0.000001"
                          step="any"
                          required
                          value={fieldDraft.rollupMax || 100}
                          onChange={(e) =>
                            setFieldDraft((f) => ({
                              ...f,
                              rollupMax: Number(e.target.value),
                            }))
                          }
                        />
                      </label>
                    )}
                </>
              )}
            </>
          )}
          <FieldDefaultEditor
            draft={fieldDraft}
            disabled={!editable || !allowFieldChanges || schemaBusy}
            onChange={(value) =>
              setFieldDraft((f) => {
                const { defaultValue: _old, ...rest } = f;
                return value ? { ...rest, defaultValue: value } : rest;
              })
            }
          />
          <FieldRequiredEditor
            draft={fieldDraft}
            rows={data.rows}
            disabled={!editable || !allowFieldChanges || schemaBusy}
            onChange={(required) =>
              setFieldDraft((f) => {
                const { required: _old, ...rest } = f;
                return required ? { ...rest, required: true } : rest;
              })
            }
          />
          <FieldSearchEditor
            draft={fieldDraft}
            disabled={!editable || !allowFieldChanges || schemaBusy}
            onChange={(searchable) =>
              setFieldDraft((f) => {
                const { searchable: _old, ...rest } = f;
                return searchable ? rest : { ...rest, searchable: false };
              })
            }
          />
          <FieldAccessEditor
            draft={fieldDraft}
            groups={data.groups || []}
            owner={data.role === "owner"}
            isTitle={fields[0]?.id === fieldDraft.id || (!fields.length)}
            disabled={!editable || !allowFieldChanges || schemaBusy}
            onChange={(access) =>
              setFieldDraft((f) => {
                const { access: _old, ...rest } = f;
                return access ? { ...rest, access } : rest;
              })
            }
          />
          {(fieldError || fieldVersion !== data.database.version) && (
            <p role="alert" className="error">
              {fieldVersion !== data.database.version
                ? t("Die Datenbank wurde zwischenzeitlich geändert. Dein Entwurf bleibt erhalten. Schließe den Dialog und öffne die Eigenschaft erneut, um den aktuellen Stand zu bearbeiten.", "The database was changed in the meantime. Your draft is kept. Close the dialog and open the property again to edit the current state.")
                : fieldError}
            </p>
          )}
          {optionConfirm && editable && allowFieldChanges && (
            // Renamed or merged options change existing records: asked
            // here, in place of the dialog's buttons, before saving.
            <div className="option-rename-confirm mt-fixed-16 p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)]" role="group" aria-labelledby="option-rename-confirm-title">
              <h3 id="option-rename-confirm-title" className="settings-heading">
                {t("Vorhandene Einträge anpassen?", "Update existing records?")}
              </h3>
              <p>{t("Beim Speichern dieser Optionen ändern sich auch Einträge, Filter und Datenbankregeln:", "Saving these options also changes records, filters and database rules:")}</p>
              <ul>
                {(() => {
                  const merges = new Set(mergesOf(optionConfirm, (id) => fields.find((f) => f.id === id)?.options || []));
                  return optionConfirm.map((r) => {
                    const n = data.rows.filter((row) => {
                      const v = row.cells[r.field];
                      return v === r.from || (Array.isArray(v) && v.includes(r.from));
                    }).length;
                    const { from, to } = r;
                    return (
                      <li key={`${r.field}:${from}`}>
                        {merges.has(r)
                          ? n === 1
                            ? t(`„${from}“ mit „${to}“ zusammenführen (1 Eintrag).`, `Merge “${from}” into “${to}” in 1 record.`)
                            : t(`„${from}“ mit „${to}“ zusammenführen (${n} Einträge).`, `Merge “${from}” into “${to}” in ${n} records.`)
                          : n === 1
                            ? t(`„${from}“ in „${to}“ umbenennen (1 Eintrag).`, `Rename “${from}” to “${to}” in 1 record.`)
                            : t(`„${from}“ in „${to}“ umbenennen (${n} Einträge).`, `Rename “${from}” to “${to}” in ${n} records.`)}
                        {merges.has(r) &&
                          hasOwnSettings(data.database.settings, r.field, from) &&
                          ` ${t(`„${from}“ verliert seine eigenen Einstellungen unter „Statusregeln und Erledigt“.`, `“${from}” loses its own settings under “Status rules and done”.`)}`}
                      </li>
                    );
                  });
                })()}
              </ul>
              <p className="muted">
                {t("„Nur Optionen speichern“ lässt Einträge, Filter und Regeln bei den alten Namen.", "“Save options only” leaves records, filters and rules on the old names.")}
              </p>
              <div className="modal-actions">
                <button type="button" className="button" disabled={schemaBusy} onClick={() => setOptionConfirm(null)}>
                  {t("Abbrechen", "Cancel")}
                </button>
                <button type="button" className="button" disabled={schemaBusy} onClick={() => answerRenames(false)}>
                  {t("Nur Optionen speichern", "Save options only")}
                </button>
                <button type="button" className="button primary" autoFocus disabled={schemaBusy} onClick={() => answerRenames(true)}>
                  {t("Einträge anpassen", "Update records")}
                </button>
              </div>
            </div>
          )}
          {editable && allowFieldChanges && !optionConfirm && (
            <div className="modal-actions">
              {fields.some((f) => f.id === fieldDraft.id) &&
                fields[0].id !== fieldDraft.id && (
                  <button
                    type="button"
                    className="button danger"
                    disabled={schemaBusy}
                    onClick={async () => {
                      // Closes at once; a refusal opens the draft again.
                      setNewField(false);
                      const result = await updateSchema(
                        fields.filter((f) => f.id !== fieldDraft.id),
                        undefined,
                        undefined,
                        fieldVersion,
                      );
                      if (!result) {
                        setNewField(true);
                        setFieldError(
                          t("Die Eigenschaft konnte nicht gelöscht werden. Dein Entwurf bleibt erhalten.", "The property could not be deleted. Your draft is kept."),
                        );
                      }
                    }}
                  >
                    {t("Löschen", "Delete")}
                  </button>
                )}
              <button
                className="button primary"
                disabled={
                  schemaBusy ||
                  (relationChanged && !relationReady) ||
                  !!formulaProblem ||
                  formulaTooLong
                }
              >
                {t("Speichern", "Save")}
              </button>
            </div>
          )}
        </form>
      </Modal>
      {calculationMenu &&
        (() => {
          const f = fields.find((x) => x.id === calculationMenu.id);
          if (!f) return null;
          const current = calculationFor(view.calculations, f.id) ?? "auto";
          return (
            <ContextMenu
              x={calculationMenu.x}
              y={calculationMenu.y}
              label={t(`Berechnung: ${f.name}`, `Calculation: ${f.name}`)}
              onClose={() => setCalculationMenu(null)}
              items={calculationChoices(f).map((choice) => ({ icon: <span />, label: choice.label, checked: choice.id === current, disabled: !viewEditable || schemaBusy, run: () => calculateColumn(f, choice.id) }))}
            />
          );
        })()}
      {propertyPicker && (
        <Suspense fallback={null}>
          <PropertyTypePicker
            x={propertyPicker.x}
            y={propertyPicker.y}
            types={propertyTypes()}
            onPick={(type, name) => {
              const at = propertyPicker.at;
              setPropertyPicker(null);
              addProperty(type, name, at).catch(reportError);
            }}
            onClose={() => setPropertyPicker(null)}
          />
        </Suspense>
      )}
      <Modal
        open={newView}
        onClose={() => setNewView(false)}
        title={t("Ansicht hinzufügen", "Add view")}
        wide
        sheet
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (await addView(viewType, viewName, newFlowlet)) setNewView(false);
          }}
        >
          <fieldset className="view-type-picker m-[0_0_theme(--spacing-fixed-14)] p-[0] [border:0]">
            <legend>{t("Darstellung", "Display")}</legend>
            <div role="radiogroup" aria-label={t("Darstellung", "Display")} className="view-type-grid display-grid grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-150),_1fr))] gap-fixed-8">
              {offeredViewTypes().map((type) => {
                const Icon = viewIcons[type];
                return (
                  <label key={type} className="view-type-card relative display-grid grid-cols-[auto_minmax(0,_1fr)] items-center gap-[theme(--spacing-fixed-2)_theme(--spacing-fixed-10)] m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)]" data-active={viewType === type}>
                    <input
                      type="radio"
                      name="view-type"
                      value={type}
                      checked={viewType === type}
                      onChange={() => {
                        // The name follows the type until it is typed in.
                        if (!viewName || Object.values(viewTypeNames).some(([de, en]) => viewName === t(de, en))) setViewName(t(...viewTypeNames[type]));
                        setViewType(type);
                        if (type === "flowlet") setNewFlowlet(flowletBlocks?.[0]);
                      }}
                    />
                    <Icon size={20} aria-hidden />
                    <strong>{t(...viewTypeNames[type])}</strong>
                    <small>{t(...viewTypeHints[type])}</small>
                  </label>
                );
              })}
            </div>
          </fieldset>
          {viewType === "flowlet" && (
            <label>
              Flowlet
              <FlowletSelect blocks={flowletBlocks || []} value={newFlowlet && newPlacement(newFlowlet)} onChange={setNewFlowlet} />
            </label>
          )}
          <label>
            {t("Name", "Name")}
            <input required value={viewName} placeholder={t(...viewTypeNames[viewType])} onChange={(e) => setViewName(e.target.value)} />
          </label>
          <div className="modal-actions">
            <button type="button" className="button" onClick={() => setNewView(false)}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button className="button primary" disabled={viewType === "flowlet" && !newFlowlet}>{t("Ansicht erstellen", "Create view")}</button>
          </div>
        </form>
      </Modal>
      <Modal sheet
        open={manageTemplates}
        onClose={() => setManageTemplates(false)}
        title={t("Datensatzvorlagen", "Record templates")}
      >
        <p className="muted">
          {t("Speichere einen Eintrag mit seinen Eigenschaften und Inhalten als Vorlage. Platzhalter wie {{Firma}} oder {{Heute}} werden beim Anwenden durch die Werte des Eintrags ersetzt.", "Save a record with its properties and content as a template. Placeholders like {{Company}} or {{Today}} are replaced with the record's values when the template is applied.")}
        </p>
        <button
          className="button"
          onClick={() => {
            setManageTemplates(false);
            createRow({}, true, null).catch(reportError);
          }}
        >
          {t("Leeren Eintrag erstellen", "Create empty record")}
        </button>
        {data.rowTemplates?.map((template) => (
          <div className="row-template-item p-[theme(--spacing-fixed-18)_0] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]" key={template.id}>
            <strong>{template.name}</strong>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={!!template.is_default}
                onChange={(e) =>
                  act({
                    action: "row.template.default",
                    templateId: template.id,
                    enabled: e.target.checked,
                  })
                }
              />
              {t("Standardvorlage", "Default template")}
            </label>
            <div>
              <button
                className="button compact"
                onClick={() => {
                  setManageTemplates(false);
                  createRow({}, true, template.id).catch(reportError);
                }}
              >
                {t("Verwenden", "Use")}
              </button>
              <button
                className="button compact"
                title={t("Als Entwurf öffnen, ändern und mit „Als Vorlage speichern“ ersetzen", "Open as a draft, change it and replace it with “Save as template”")}
                onClick={async () => {
                  setManageTemplates(false);
                  const created = await createRow({}, true, template.id, true);
                  if (z.util.isObject(created) && isCellText(created.id)) setTemplateDraft({ rowId: created.id, templateId: template.id });
                }}
              >
                {t("Bearbeiten", "Edit")}
              </button>
              <button
                className="icon-button danger"
                title={t(`Vorlage ${template.name} löschen`, `Delete template ${template.name}`)}
                onClick={() =>
                  act({ action: "row.template.delete", templateId: template.id })
                }
              >
                <Trash />
              </button>
            </div>
          </div>
        ))}
      </Modal>
      {aiSummary !== undefined && <AiSummaryDialog target={aiSummary} onClose={() => setAiSummary(null)} />}
      {shareRecord && (
        <RecordShareDialog
          open
          onClose={() => setShareRecord(null)}
          pageId={page.id}
          rowId={shareRecord.id}
          title={shareRecord.title}
          mutate={(input) => mutate(input)}
          onError={onError}
        />
      )}
      {(() => {
        // The record's content, in its dialog or as a page of its own (#231).
        // The comments, and the record's activity beside them (#1091): below
        // the record, on a record opened as a page above its content with
        // "Seitenkommentare: über dem Text" (#1282, modules/shared/page-layout-prefs.ts).
        const commentsFirst = commentsAbove && recordMode === "full";
        // The record's e-mail addresses (#1439, modules/database-model/record-mail.ts): "Mail"
        // shows for people with the mail client; attached mails show for
        // everyone in the History tab (#1440).
        const recordMailAddresses = selected ? recordAddresses(fields, selected.cells) : [];
        const recordMailShown = !!selected && !selectedCreating && recordMailAddresses.length > 0 && mailAvailable();
        const recordComments = selected && commentsShown && (
          <RecordActivity
            pageId={page.id}
            rowId={selected.id}
            refreshKey={selected.version}
            comments={data.comments.filter((c) => c.row_id === selected.id)}
            addresses={mailAvailable() ? recordMailAddresses : []}
            editable={selectedEditable}
            renderComment={(c, time) => <PageComment key={c.id} comment={c} pageId={page.id} userId={userId} act={act} time={time} />}
            composer={
              /* Formatted, with attachments and page mentions (#450);
                 "Intern" / "Antwort an Anfragende" above it (#1093). */
              <RecordCommentBox key={`comment-${selected.id}`} pageId={page.id} rowId={selected.id} act={act} refreshKey={selected.version} />
            }
          />
        );
        // A new record from a template: until the server filled it in (#608).
        const detail = selected && selectedCreating === "template" ? (
          <div className="row-detail">
            <RecordSkeleton />
          </div>
        ) : selected && (
          <div className={`row-detail${phoneRecord ? " phone-record [touch-action:pan-y_pinch-zoom]" : ""}`} ref={attachRowDetail}>
            {phoneRecord && phoneArrange && (
              <div className="phone-arrange-bar position-sticky top-[var(--modal-heading-bottom,_theme(--spacing-fixed-0))] z-5 flex items-center gap-fixed-10 m-[0_0_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-8)_theme(--spacing-fixed-8)_theme(--spacing-fixed-14)] rounded-[theme(--spacing-fixed-12)] [background:var(--blue-light)] text-accent-strong [font-size:var(--text-md)]" role="status">
                <span>{t("Tippe auf einen Griff, um die Eigenschaft zu verschieben.", "Tap a handle to move the property.")}</span>
                <button type="button" className="button primary compact" onClick={() => setPhoneArrange(false)}>
                  {t("Fertig", "Done")}
                </button>
              </div>
            )}
            {backStep && !phoneRecord && <RecordCameFrom step={backStep} />}
            {backStep && phoneRecord && (
              <p className="related-record-origin flex flex-wrap items-center gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-8)] m-[0_0_theme(--spacing-fixed-12)] text-secondary-text [font-size:var(--text-md)]">
                <PageIcon name={shownPageIcon(page.icon, "database")} size={15} />
                <span>{page.title}</span>
                <button type="button" className="text-button record-to-database" onClick={() => setRowId(null)}>
                  <ArrowSquareOut size={14} aria-hidden />
                  {t("Zur Datenbank", "Go to database")}
                </button>
              </p>
            )}
            {record && (
              // Opened from a relation in another view (#192): where the
              // record lives, and the way there.
              <p className="related-record-origin flex flex-wrap items-center gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-8)] m-[0_0_theme(--spacing-fixed-12)] text-secondary-text [font-size:var(--text-md)]">
                <PageIcon name={shownPageIcon(page.icon, "database")} size={15} />
                <span>{pages.find((p) => p.id === page.id)?.title || page.title}</span>
                <a
                  href={pageLocationHash({ pageId: page.id, rowId: selected.id })}
                  onClick={(e) => {
                    if (!plainClick(e)) return;
                    e.preventDefault();
                    record.onOpenInDatabase();
                  }}
                >
                  <ArrowSquareOut size={14} aria-hidden />
                  {t("In Datenbank öffnen", "Open in database")}
                </a>
              </p>
            )}
            {occurrence?.rowId === selected.id &&
              parseRecurrence(selected.recurrence) && (
                <div className="occurrence-banner flex flex-wrap items-center justify-between gap-fixed-8 mb-fixed-12 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--surface)] [font-size:var(--text-md)]" role="status">
                  <span>
                    {t("Termin am", "Occurrence on")}{" "}
                    {occurrence.date}{" "}
                    {t("aus einer Serie. Änderungen hier gelten für alle Termine.", "from a series. Changes here apply to all occurrences.")}
                  </span>
                  {selectedEditable && scheduleWritable(rights, selected, scheduleFields(fields, view).start ?? fields.find((f) => f.type === "date"), scheduleFields(fields, view).end) && (
                    <span className="occurrence-actions flex flex-wrap gap-fixed-6">
                      {(
                        [
                          ["single", t("Nur diesen Termin bearbeiten", "Edit only this occurrence")],
                          ["following", t("Diesen und alle folgenden", "This and all following")],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          className="button compact"
                          onClick={async () => {
                            const { start, end } = scheduleFields(fields, view);
                            const series =
                              start || fields.find((f) => f.type === "date");
                            if (!series) return;
                            const result = await act({
                              action: "row.detachOccurrence",
                              rowId: selected.id,
                              version: selected.version,
                              date: occurrence.date,
                              timeZone: occurrence.zone || view.calendar?.timeZone || browserZone(),
                              startField: series.id,
                              mode,
                              ...(!!start && !!end && { endField: end.id }),
                            });
                            if (z.util.isObject(result) && isCellText(result.id) && result.id) setRowId(result.id);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </span>
                  )}
                </div>
              )}
            {selected.cover && (
              <CoverFrame className="row-cover" cover={selected.cover} image={!selected.cover.startsWith("#")}>
                {(() => {
                  // From the image library (#831): who made the photo.
                  const credit = coverCredit(selected.cover, data.images);
                  return credit && <CoverCreditLine credit={credit} t={t} />;
                })()}
                {selectedEditable && !readingRecord && (
                  <button
                    className="button compact cover-change"
                    onClick={() => setRowCoverPicker(true)}
                  >
                    {t("Cover ändern", "Change cover")}
                  </button>
                )}
              </CoverFrame>
            )}
            {layoutOpen && editable && allowFieldChanges && (phoneRecord || recordDevice === "phone") && (
              <RecordLayoutEditor
                layout={recordLayout}
                fields={fields}
                save={(layout) =>
                  act({ action: "database.recordLayout", layout })
                }
              />
            )}
            {selected.role === "viewer" && (
              <p className="row-access-note text-muted-foreground [font-size:var(--text-md)]" role="note">
                {t("Dieser Eintrag ist für dich schreibgeschützt.", "This record is read-only for you.")}
              </p>
            )}
            {accessOpen && canManageAccess(selected) && (
                <RowAccess
                  key={`access-${selected.id}`}
                  row={selected}
                  members={members}
                  groups={data.groups || []}
                  act={act}
                />
              )}
            {selectedEditable && !readingRecord && !phoneRecord && (
              <div className="row-title-tools flex gap-fixed-4">
                <button
                  className={`text-button${selected.icon ? "" : " row-icon-add"}`}
                  onClick={() => setRowIconPicker(true)}
                >
                  <Smiley size={15} />{" "}
                  {selected.icon ? t("Symbol ändern", "Change icon") : t("Symbol hinzufügen", "Add icon")}
                </button>
                {!selected.cover && (
                  <button
                    className="text-button"
                    onClick={() => setRowCoverPicker(true)}
                  >
                    <ImageIcon size={15} /> {t("Cover hinzufügen", "Add cover")}
                  </button>
                )}
              </div>
            )}
            <h2>
              {selected.icon && !(recordLayout.card === "contact" && selected.icon.startsWith("/api/")) && (
                <PageIcon
                  name={selected.icon}
                  size={30}
                  className="row-title-icon"
                />
              )}
              {titleMode(fields[0]) === "readonly" ? (
                // A formula or rollup title (or an ID made the title before
                // #463) is shown, formatted as in the table, not typed: the
                // server refuses changes of it.
                <span className="row-title-value">
                  {computedTitleText(selected) || t("Ohne Titel", "Untitled")}
                </span>
              ) : selectedEditable && !fieldLocked(selected, fields[0]) && titleMode(fields[0]) === "text" ? (
                <RowTitle
                  key={`${selected.id}-${titleApplied}`}
                  value={cellText(selected.cells[fields[0].id])}
                  focus={freshRowId === selected.id}
                  onSave={(title) => updateCell(selected, fields[0], title)}
                />
              ) : selectedEditable && !fieldLocked(selected, fields[0]) && titleMode(fields[0]) === "typed" ? (
                // A date, number, select or person title (#529): typed in
                // the writings the table reads, saved as the property's value.
                <TypedTitle
                  key={selected.id}
                  field={fields[0]}
                  value={selected.cells[fields[0].id]}
                  members={members}
                  focus={freshRowId === selected.id}
                  onSave={(v) => updateCell(selected, fields[0], v)}
                />
              ) : selectedEditable && !fieldLocked(selected, fields[0]) && titleMode(fields[0]) === "editor" ? (
                // Other types (a checkbox, relation, files …): the property's
                // own editor, as in the table.
                <span className="row-title-editor flex-1 min-w-[0] [font-size:var(--text-field)] [font-weight:400] [letter-spacing:normal]">
                  <CellInput
                    key={selected.id}
                    field={fields[0]}
                    value={selected.cells[fields[0].id]}
                    members={members}
                    related={related}
                    links
                    optionPicker={optionPicker(fields[0])}
                    relationFilter={relationFilter(fields[0])}
                    relationCreate={relationCreate(fields[0])}
                    onChange={(v) => updateCell(selected, fields[0], v)}
                    keepRequired
                    upload={uploadFile}
                    files={data.files}
                  />
                </span>
              ) : (
                <span className="row-title-value">
                  {titleMode(fields[0]) === "text"
                    ? cellText(selected.cells[fields[0].id]) || t("Ohne Titel", "Untitled")
                    : titleDisplayText(fields[0], selected.cells[fields[0].id], { members }) || t("Ohne Titel", "Untitled")}
                </span>
              )}
            </h2>
            {titleSuggest === selected.id && selectedEditable && !fieldLocked(selected, fields[0]) && titleMode(fields[0]) === "text" && (
              <div className="record-title-suggest">
                <AiTitleSuggest
                  pageId={page.id}
                  rowId={selected.id}
                  title={cellText(selected.cells[fields[0].id])}
                  route={aiTitles}
                  onApply={async (title) => {
                    await updateCell(selected, fields[0], title);
                    setTitleApplied((n) => n + 1);
                  }}
                  onClose={() => setTitleSuggest(null)}
                />
              </div>
            )}
            {freshRowId === selected.id && <DuplicateHint workspaceId={page.workspace_id} title={cellText(selected.cells[fields[0].id])} databaseId={page.id} excludeRowId={selected.id} />}
            {recordLayout.card === "contact" && (
              <ContactCard row={selected} fields={fields} pageId={page.id} contacts={data.contacts} onError={onError} />
            )}
            <div
              className={`row-columns${besideText ? ` properties-side${sideFolded ? " side-folded" : ""}` : ""}`}
            >
              <div className="row-properties">
                {besideText && <RecordSideColumnToggle folded={sideFolded} onToggle={() => setSideFolded(!sideFolded)} />}
                <RecordPropertiesFold
                  databaseId={page.id}
                  rowId={selected.id}
                  count={recordFields.length}
                  choice={data.recordPropertiesCollapsed}
                  device={recordDevice}
                  fresh={freshRowId === selected.id}
                  defaultOpen={phoneRecord}
                  summary={(recordSummary?.shown || []).map((f) => summaryChip(selected, f)).filter((x) => x !== null)}
                >
                  <RecordPropertyList
                    key={selected.id}
                    databaseId={page.id}
                    fields={recordFields}
                    allFields={fields}
                    order={recordLayout.order}
                    sections={recordLayout.sections}
                    // Phones arrange in a mode of their own ("Eigenschaften
                    // anordnen" in the ⋯ sheet), no handles otherwise.
                    arrange={!!editable && allowFieldChanges && (!phoneRecord || phoneArrange || layoutOpen)}
                    editSections={layoutOpen}
                    save={(arrangement) => act({ action: "database.recordLayout", layout: { ...recordLayout, ...arrangement } })}
                    render={(f) => (
                    <Fragment key={`${selected.id}-${f.id}`}>
                      <PropertyRow>
                        <span className="row-property-name min-w-[0]">
                          <FieldTypeIcon field={f} />
                          <span className="row-property-label min-w-[0]">{f.name}</span>
                          {isRequired(f) && <RequiredMark />}
                          {contactLocked(data.contacts, selected.id, f.id) && <LdapMarker />}
                          {isMissing(f, selected.cells) && <RequiredMissing label />}
                        </span>
                        {computedTypes.includes(f.type) ? (
                          // Computed: shown, never edited.
                          <span className="record-value box-border m-[0] [line-height:1.5] readonly">
                            {display(
                              {
                                ...selected,
                                cells: computedCells(
                                  selected,
                                  fields,
                                  related,
                                  data.relatedSchemas,
                                ),
                              },
                              f,
                            )}
                          </span>
                        ) : (
                          <span className="row-property-value" title={lockedTitle(f, selected)}>
                            {recordPropertyValue(selected, f)}
                          </span>
                        )}
                      </PropertyRow>
                      {f.ai && (
                        <AiCellControl
                          pageId={page.id}
                          field={f}
                          rowId={selected.id}
                          meta={aiStatus.status?.meta[selected.id]?.[f.id]}
                          editable={canAi && !!selectedEditable && aiPageReadable(ai, page.id)}
                          onDone={() => {
                            onRefresh().catch(reportError);
                            aiStatus.reload().catch(reportError);
                          }}
                          onError={onError}
                        />
                      )}
                      {f.type === "date" && !phoneRecord && reminderControl(selected, f)}
                      {f.id === firstDateId && dateExtras?.recurrence && (
                        <RecordRecurrence row={selected} editable={!!rowEditable(selected)} act={act} autoOpen={openExtra === "recurrence"} />
                      )}
                      {f.id === firstDateId && dateExtras?.repeat && (
                        <RecordRepeat row={selected} fields={fields} editable={!!rowEditable(selected)} act={act} autoOpen={openExtra === "repeat"} />
                      )}
                      {/* A meeting room for a dated record (#1472). */}
                      {f.id === firstDateId && !selectedCreating && (
                        <RecordRoom key={`room-${selected.id}`} workspaceId={page.workspace_id} pageId={page.id} row={selected} fields={fields} views={data.database.views} view={view} editable={!!rowEditable(selected)} />
                      )}
                    </Fragment>
                    )}
                  />
                  {selectedEditable && editable && allowFieldChanges && !phoneRecord && recordDevice !== "phone" && (
                    <RecordAddProperty types={recordPropertyTypes} onPick={(type, name) => addRecordProperty(type, name).catch(reportError)} />
                  )}
                  {emptyHidden > 0 && (
                    <button
                      className="text-button"
                      aria-expanded={showEmpty}
                      onClick={() => setShowEmpty((v) => !v)}
                    >
                      {showEmpty
                        ? t("Leere Eigenschaften ausblenden", "Hide empty properties")
                        : emptyHidden === 1
                          ? t("1 leere Eigenschaft anzeigen", "Show 1 empty property")
                          : t(`${emptyHidden} leere Eigenschaften anzeigen`, `Show ${emptyHidden} empty properties`)}
                    </button>
                  )}
                </RecordPropertiesFold>
                {/* Loaded from the server: once it has the record (#608). */}
                {!selectedCreating && (<>
                {discoveryPanels.backlinks && (
                <RelationBacklinks
                  key={`backlinks-${selected.id}-${selected.version}`}
                  pageId={page.id}
                  rowId={selected.id}
                />
                )}
                {/* "Auf Whiteboards" (#1072): boards with a card or pin of the record. */}
                {discoveryPanels.backlinks && <OnWhiteboards key={`boards-${selected.id}`} pageId={page.id} rowId={selected.id} />}
                {discoveryPanels.mentions && (
                <UnlinkedMentions
                  key={`unlinked-${selected.id}`}
                  pageId={page.id}
                  rowId={selected.id}
                  editable={selectedEditable}
                  onOpen={(id, rowId) => {
                    openHash(pageLocationHash({ pageId: id, rowId }));
                  }}
                  onLinked={onRefresh}
                  onError={onError}
                />
                )}
                {discoveryPanels.related && <RelatedPages key={`related-${selected.id}`} pageId={page.id} rowId={selected.id} fold={{ choice: data.recordRelatedCollapsed }} />}
                </>)}
              </div>
              <div className="row-main">
                {/* "Seitenkommentare: über dem Text" (#1282): on a record opened as a page above its content. */}
                {commentsFirst && recordComments}
                {/* Pages below the record (#231) above its document (#449). */}
                {!record && !selectedCreating && recordLayout.subpages === "top" && (
                  <RecordSubPages
                    key={`subpages-${selected.id}`}
                    database={page}
                    rowId={selected.id}
                    pages={pages}
                    editable={selectedEditable && !readingRecord && !page.locked}
                    mutate={mutate}
                    onError={onError}
                    place="top"
                  />
                )}
                <RowDocument
                  // Mounted afresh once the server has the record (#608).
                  key={`${selected.id}-${documentRevision}${selectedCreating ? "-creating" : ""}`}
                  creating={!!selectedCreating}
                  pageId={page.id}
                  place={page}
                  rowId={selected.id}
                  userId={userId}
                  pages={pages}
                  members={members}
                  editable={selectedEditable && !readingRecord}
                  readOnlyHint={readingRecord ? t("Im Lesemodus nicht änderbar", "Cannot be changed in reading mode") : undefined}
                  fields={fields}
                  templates={editable ? data.rowTemplates : undefined}
                  draftOf={templateDraft?.rowId === selected.id ? templateDraft.templateId : undefined}
                  onError={onError}
                  onChanged={onRefresh}
                />
                {/* Pages below the record (#231), like a page's sub-pages. */}
                {!record && !selectedCreating && recordLayout.subpages !== "top" && (
                  <RecordSubPages
                    key={`subpages-${selected.id}`}
                    database={page}
                    rowId={selected.id}
                    pages={pages}
                    editable={selectedEditable && !readingRecord && !page.locked}
                    mutate={mutate}
                    onError={onError}
                  />
                )}
                {!selectedCreating && (
                  <>
                    {fields
                      .filter((f) => f.type === "time")
                      .map((f) => (
                        <RecordTime
                          key={`time-${selected.id}-${f.id}`}
                          pageId={page.id}
                          row={selected}
                          field={f}
                          estimate={f.estimateField && Number.isFinite(Number(selected.cells[f.estimateField])) && selected.cells[f.estimateField] !== null && selected.cells[f.estimateField] !== "" ? Number(selected.cells[f.estimateField]) : null}
                          editable={timerButtonShown({ editable, locked: !!page.locked, rowRole: selected.role, readOnlyFields: data.readOnlyFields, fieldId: f.id })}
                          title={recordTitle}
                          onChanged={onRefresh}
                          onError={onError}
                        />
                      ))}
                    {subtaskParent && (
                      <RecordSubtasks
                        pageId={page.id}
                        row={selected}
                        rows={data.rows}
                        database={data.database}
                        parent={subtaskParent}
                        // A new subtask names this record in that relation.
                        editable={selectedEditable && fieldWritable(rights, subtaskParent)}
                        act={act}
                      />
                    )}
                    <IssueSyncChip key={`issue-${selected.id}`} pageId={page.id} rowId={selected.id} />
                    {data.database.settings?.git && <RecordGit key={`git-${selected.id}`} pageId={page.id} rowId={selected.id} />}
                    <TicketThread
                      key={`ticket-${selected.id}`}
                      pageId={page.id}
                      rowId={selected.id}
                      editable={selectedEditable}
                      onError={onError}
                    />
                    {recordMailShown && (
                      <RecordMail key={`mail-${selected.id}`} pageId={page.id} rowId={selected.id} refreshKey={selected.version} addresses={recordMailAddresses} editable={selectedEditable} />
                    )}
                  </>
                )}
                {!commentsFirst && recordComments}
              </div>
            </div>
          </div>
        );
        if (docked && selected)
          return (
            <Suspense fallback={null}>
              <SidePanel
                kind="record"
                owner={`record:${page.id}`}
                label={t(`Eintrag „${recordTitle}“`, `Record “${recordTitle}”`)}
                title={recordTitle}
                actions={recordActions(selected)}
                onClose={closeRecord}
                className="record-dock"
                bare
                // A new record keeps the focus in its title.
                autoFocus={freshRowId !== selected.id}
              >
                {detail}
              </SidePanel>
            </Suspense>
          );
        if (pageRecord && selected)
          return (
            <section className={`record-page${recordFullWidth ? " record-page-wide" : ""}${besideText ? " record-page-side" : ""}`} aria-label={t("Eintrag", "Record||database noun")}>
              <div className="record-page-bar">
                <div className="modal-heading-actions">{recordActions(selected)}</div>
              </div>
              {detail}
            </section>
          );
        return (
      <Modal
        open={!!selected && !pageRecord}
        onClose={closeRecord}
        // Escape closes the title suggestions first (#805), not the record.
        onEscapeKeyDown={(event) => {
          if (!titleSuggest) return;
          event.preventDefault();
          setTitleSuggest(null);
        }}
        // Back to the record's row or card, so the keyboard stays in the view.
        onCloseAutoFocus={(event) => {
          const row = lastOpened.current && boardRef.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(lastOpened.current)}"]`);
          const opener = row && (row.querySelector<HTMLElement>(".row-title-link, .row-open") || row.querySelector("button"));
          if (!opener) return;
          event.preventDefault();
          opener.focus();
        }}
        title={t("Eintrag", "Record||database noun")}
        wide
        // The header holds the actions only (not on phones: their own bar).
        bare={!phoneRecord}
        closeFirst={!phoneRecord && recordMode === "side"}
        // Centred records are bottom sheets on phones.
        sheet={!phoneRecord && recordMode !== "full" && recordMode !== "side"}
        actions={selected && (phoneRecord ? phoneRecordBar(selected) : recordActions(selected))}
        className={`record-dialog ${
          phoneRecord
            ? `modal-full record-dialog-phone${routeNavigation && !record ? " record-routed" : ""}`
            : recordMode === "full"
            ? `modal-full${recordFullWidth ? " modal-full-wide" : ""}`
            : recordMode === "side"
              ? "modal-side"
              : besideText
                ? "modal-record-wide"
                : ""
        }`}
      >
  {detail}
      </Modal>
        );
      })()}
      {selected && rowIconPicker && rowIconDialog(selected, () => setRowIconPicker(false))}
      {(() => {
        // "Edit icon" from a record's menu (a row, card or list item).
        const row = menuIconRow ? data.rows.find((r) => r.id === menuIconRow) : undefined;
        return row && rowIconDialog(row, () => setMenuIconRow(null));
      })()}
      {selected && rowCoverPicker && (
        <CoverPicker
          page={{ ...page, cover: selected.cover || "", cover_position: 50 }}
          images={data.images || []}
          positioned={false}
          rowId={selected.id}
          title={cellText(selected.cells[fields[0]?.id || "title"])}
          removeImage={(fileId) => mutate({ action: "file.delete", fileIds: [fileId], unusedOnly: true })}
          onClose={() => setRowCoverPicker(false)}
          onSave={async (appearance) =>
            !!(await act({
              action: "row.appearance",
              rowId: selected.id,
              version: selected.version,
              cover: appearance.cover,
            }))
          }
        />
      )}
      {viewMenu &&
        (() => {
          const index = views.findIndex((v) => v.id === viewMenu.id);
          const v = views[index];
          if (!v) return null;
          // The same items on desktop (at the pointer) and phones (a sheet).
          const items: ContextMenuItem[] = [
            { icon: <PencilSimple />, label: t("Umbenennen", "Rename"), run: () => setRenamingView(v.id) },
            { icon: <SlidersHorizontal />, label: t("Einstellungen …", "Settings …"), run: () => (setViewId(v.id), openViewSettings()) },
            "separator",
            {
              icon: <LinkIcon />,
              label: t("Link zur Ansicht kopieren", "Copy link to view"),
              run: () => {
                navigator.clipboard
                  .writeText(`${location.origin}${location.pathname}${pageLocationHash({ pageId: page.id, viewId: v.id })}`)
                  .then(() => showToast({ text: t("Link kopiert", "Link copied") }))
                  .catch(() => onError(t("Link konnte nicht kopiert werden.", "The link could not be copied.")));
              },
            },
            {
              icon: <SidebarSimple />,
              label: t("Ansicht zur Seitenleiste hinzufügen", "Add view to sidebar"),
              run: () => requestSidebarViewShortcut({ workspaceId: page.workspace_id, pageId: page.id, viewId: v.id }),
            },
            {
              icon: <Star weight={v.default ? "fill" : "regular"} />,
              label: v.default ? t("Nicht mehr Standardansicht", "No longer the default view") : t("Als Standardansicht festlegen", "Set as default view"),
              run: () => setDefaultView(v.id).catch(reportError),
            },
            ...((v.type === "calendar" || v.type === "timeline") && subscribeShown
              ? [{ icon: <CalendarPlus />, label: t("Kalender abonnieren …", "Subscribe to calendar …"), run: () => setSubscribeView(v.id) }]
              : []),
            "separator",
            { icon: <ArrowLeft />, label: t("Nach links", "Move left"), disabled: index === 0, run: () => reorderView(v.id, views[index - 1].id, false)?.catch(reportError) },
            { icon: <ArrowRight />, label: t("Nach rechts", "Move right"), disabled: index === views.length - 1, run: () => reorderView(v.id, views[index + 1].id, true)?.catch(reportError) },
            "separator",
            { icon: <CopySimple />, label: t("Duplizieren", "Duplicate"), run: () => duplicateView(v.id).catch(reportError) },
            { icon: <Trash />, label: t("Ansicht löschen", "Delete view"), danger: true, disabled: views.length < 2, run: () => deleteView(v.id).catch(reportError) },
          ];
          return viewMenu.sheet ? (
            <PhoneViewMenu title={v.name} items={items} onClose={() => setViewMenu(null)} />
          ) : (
            <ContextMenu x={viewMenu.x} y={viewMenu.y} label={t("Ansicht", "View")} className="view-menu" onClose={() => setViewMenu(null)} items={items} />
          );
        })()}
      {subscribeView && (
        <SubscribeDialog pageId={page.id} viewId={subscribeView} open onClose={() => setSubscribeView(null)} />
      )}
      {/* Renaming on phones: a sheet (the tabs rename in place). */}
      {renamingView &&
        phoneLayout &&
        (() => {
          const v = views.find((x) => x.id === renamingView);
          if (!v) return null;
          return <PhoneViewRename name={v.name} onSave={(name) => renameView(v.id, name).catch(reportError)} onClose={() => setRenamingView(null)} />;
        })()}
      {optionMenu &&
        (() => {
          const f = fields.find((x) => x.id === optionMenu.field);
          if (!f) return null;
          const current = optionColor(f, optionMenu.option);
          return (
            <ContextMenu
              x={optionMenu.x}
              y={optionMenu.y}
              label={t(`Option ${optionMenu.option}`, `Option ${optionMenu.option}`)}
              onClose={() => setOptionMenu(null)}
              items={[
                ...OPTION_COLORS.map((color) => ({
                  icon: <span className={`option-swatch opt-${color}`} aria-hidden />,
                  label: colorLabel(color, t),
                  checked: current === color,
                  run: () => setOptionColor(f.id, optionMenu.option, color).catch(reportError),
                })),
                "separator" as const,
                { icon: <SlidersHorizontal />, label: t("Optionen bearbeiten …", "Edit options …"), run: () => openFieldSettings(f) },
              ]}
            />
          );
        })()}
      {headerMenu &&
        (() => {
          const f = fields.find((x) => x.id === headerMenu.id);
          if (!f) return null;
          return (
            <Suspense fallback={null}>
              <ColumnHeaderMenu
                x={headerMenu.x}
                y={headerMenu.y}
                name={f.name}
                fieldChanges={optionsEditable}
                viewEditable={viewEditable}
                canHide={canHideField(fields, f.id)}
                type={f.type}
                types={editable && allowFieldChanges ? propertyTypes(f).map((x) => ({ id: x.type, label: x.label, disabled: x.disabled })) : []}
                sorted={view.sorts.find((x) => x.field === f.id)?.direction}
                grouped={view.groupBy === f.id}
                groupable={["table", "list", "board", "gallery"].includes(view.type) && canGroupField(f)}
                calculation={calculationFor(view.calculations, f.id) ?? "auto"}
                calculations={view.type === "table" ? calculationChoices(f) : []}
                canDelete={f.id !== fields[0]?.id}
                canDuplicate={canDuplicateField(f)}
                canInsertLeft={f.id !== fields[0]?.id}
                onEdit={() => openFieldSettings(f)}
                onChangeType={(type) => changeFieldType(f, type).catch(reportError)}
                onFilter={() => addFilter(f.id)}
                onGroup={() => groupByColumn(f).catch(reportError)}
                onCalculate={(choice) => calculateColumn(f, choice)}
                onInsert={(side) => {
                  const box = document.querySelector<HTMLElement>(`th[data-field-id="${CSS.escape(f.id)}"]`)?.getBoundingClientRect();
                  setPropertyPicker({ x: box ? box.left : headerMenu.x, y: box ? box.bottom + 4 : headerMenu.y, at: { id: f.id, side } });
                }}
                onDuplicate={() => duplicateField(f).catch(reportError)}
                onDelete={() => deleteField(f).catch(reportError)}
                onSort={(direction) => updateView({ sorts: direction ? sortByColumn(view.sorts, f.id, direction) : view.sorts.filter((x) => x.field !== f.id) }).catch(reportError)}
                onHide={() => updateView({ hiddenFields: [...hiddenFields, f.id] }).catch(reportError)}
                onFit={(all) => fitColumns(all ? visibleFields.map((x) => x.id) : [f.id]).catch(reportError)}
                frozen={frozenColumns.includes(f.id)}
                onFreeze={() => freezeColumn(f.id)}
                onClose={() => setHeaderMenu(null)}
              />
            </Suspense>
          );
        })()}
      {recordMenu && (
        <RecordMenu
          x={recordMenu.x}
          y={recordMenu.y}
          count={recordMenu.rowIds.length}
          editable={editable}
          changeable={writableIds(recordMenu.rowIds)}
          onOpen={(mode) => openRecordAs(recordMenu.rowIds[0], mode)}
          onDuplicate={() => recordsAction(recordMenu.rowIds, "duplicate").catch(reportError)}
          onDelete={() => recordsAction(recordMenu.rowIds, "delete").catch(reportError)}
          onTransfer={(mode) => setTransfer({ rowIds: recordMenu.rowIds, mode })}
          onToPage={
            editable && data.rows.find((r) => r.id === recordMenu.rowIds[0])?.role !== "viewer"
              ? () => setToPage(recordMenu.rowIds[0])
              : undefined
          }
          onApplyTemplate={
            editable && data.rowTemplates?.length && data.rows.find((r) => r.id === recordMenu.rowIds[0])?.role !== "viewer"
              ? () => setApplyTo(recordMenu.rowIds[0])
              : undefined
          }
          onQr={() => {
            const row = data.rows.find((r) => r.id === recordMenu.rowIds[0]);
            if (row) setRecordQr({ id: row.id, title: cellText(row.cells[fields[0]?.id || "title"]) || t("Ohne Titel", "Untitled") });
          }}
          onQrLabels={() => setQrLabels({ rowIds: recordMenu.rowIds })}
          onUnschedule={unschedule ? () => act(unschedule).catch(reportError) : undefined}
          onEditDate={recordMenu.rowIds.length === 1 && !recordMenu.occurrence && calendarDateEditable(recordMenu.rowIds[0]) ? () => setEditDateRequest({ rowId: recordMenu.rowIds[0] }) : undefined}
          onRemind={() => {
            const row = data.rows.find((r) => r.id === recordMenu.rowIds[0]);
            if (row) openPageReminder({ pageId: page.id, rowId: row.id, title: cellText(row.cells[fields[0]?.id || "title"]) });
          }}
          starred={favoriteRows.some((f) => f.rowId === recordMenu.rowIds[0])}
          onFavorite={() => {
            const id = recordMenu.rowIds[0];
            act({ action: "favorite.row", rowId: id, value: !favoriteRows.some((f) => f.rowId === id) }).catch(reportError);
          }}
          onCopyLink={() => {
            const id = recordMenu.rowIds[0];
            navigator.clipboard
              .writeText(`${location.origin}${location.pathname}${pageLocationHash({ pageId: page.id, rowId: id })}`)
              .then(() => showToast({ text: t("Link kopiert", "Link copied") }))
              .catch(() => reportError(new Error(t("Link konnte nicht kopiert werden.", "The link could not be copied."))));
          }}
          lastEdited={(() => {
            const row = data.rows.find((r) => r.id === recordMenu.rowIds[0]);
            const at = row ? new Date(row.updated_at) : null;
            return at && !Number.isNaN(at.getTime()) ? at.toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" }) : undefined;
          })()}
          {...(() => {
            // One record this person may change: its icon; on a table row
            // also its cells in place and the row's keys.
            const row = data.rows.find((r) => r.id === recordMenu.rowIds[0]);
            if (!row || !rowEditable(row)) return {};
            const cellsOf = recordMenu.cellsOf;
            const editableCells = cellsOf ? visibleFields.filter((f) => f.id !== fields[0].id && !computedTypes.includes(f.type) && !fieldLocked(row, f)) : [];
            return {
              onEditIcon: () => setMenuIconRow(row.id),
              hasIcon: !!row.icon,
              shortcuts: !!cellsOf,
              properties: editableCells.map((f) => ({ id: f.id, name: f.name, icon: <FieldTypeIcon field={f} /> })),
              onEditProperty: (fieldId: string) => {
                const f = editableCells.find((x) => x.id === fieldId);
                if (!f) return;
                if (f.type === "checkbox") updateCell(row, f, !row.cells[f.id]).catch(reportError);
                else {
                  cellOpenedByClick.current = false;
                  setEditingCell({ rowId: row.id, fieldId: f.id, groupKey: cellsOf?.groupKey });
                }
              },
            };
          })()}
          onClose={() => setRecordMenu(null)}
        />
      )}
      {recordQr && (
        <ItemQrDialog
          pageId={page.id}
          rowId={recordQr.id}
          title={recordQr.title}
          onClose={() => setRecordQr(null)}
        />
      )}
      {pdfTemplates && (
        <PdfTemplateEditor
          workspaceId={page.workspace_id}
          databaseId={page.id}
          records={viewOrder().slice(0, 50).map((r) => ({ id: r.id, title: cellText(r.cells[fields[0]?.id || "title"]) }))}
          onClose={() => setPdfTemplates(false)}
        />
      )}
      {serialMail && (
        <SerialMailDialog pageId={page.id} viewId={view.id} viewName={view.name} query={appliedQuery} onClose={() => setSerialMail(false)} onChanged={() => onRefresh()} />
      )}
      {linkDialog && (
        <LinkCheckDialog
          pageId={page.id}
          view={{ id: view.id, name: view.name }}
          query={appliedQuery}
          searchIn={searchField}
          fields={fields}
          readOnly={data.readOnlyFields || []}
          canAddFields={allowFieldChanges}
          rows={data.rowsPaged ? null : shown}
          act={act}
          onClose={() => setLinkDialog(false)}
        />
      )}
      {qrLabels && (
        <QrLabelsDialog
          pageId={page.id}
          rows={viewOrder(qrLabels.rowIds ? new Set(qrLabels.rowIds) : undefined)}
          fields={fields}
          context={clipboardContext()}
          selection={!!qrLabels.rowIds}
          viewName={view.name}
          onClose={() => setQrLabels(null)}
        />
      )}
      {applyTo && data.rowTemplates?.length > 0 && (
        <ApplyTemplateDialog
          templates={data.rowTemplates}
          hasContent={data.rows.find((r) => r.id === applyTo)?.preview?.hasContent}
          onApply={(templateId, mode) => applyTemplate(applyTo, templateId, mode)}
          onClose={() => setApplyTo(null)}
        />
      )}
      {toPage && (
        <RecordToPage
          pageId={page.id}
          rowId={toPage}
          onClose={() => setToPage(null)}
          onError={onError}
          onMoved={(created) => {
            setToPage(null);
            if (rowId === toPage) setLocalRowId(null);
            showToast({ text: t("In eine Seite umgewandelt.", "Turned into a page.") });
            onRefresh().catch(reportError);
            openHash(pageLocationHash({ pageId: created }));
          }}
        />
      )}
      {transfer && (
        <TransferDialog
          pageId={page.id}
          rowIds={transfer.rowIds}
          initialMode={transfer.mode}
          canMove={writableIds(transfer.rowIds)}
          act={act}
          onClose={() => setTransfer(null)}
          onDone={(message) => {
            setTransfer(null);
            setSelection(new Map());
            if (transfer.rowIds.includes(rowId || "")) setRowId(null);
            showToast({ text: message });
          }}
        />
      )}
    </div>
    {relatedRecord.target && (
      <RelatedRecord
        target={relatedRecord.target}
        onClose={relatedRecord.close}
        onOpenInDatabase={relatedRecord.openInDatabase}
        onChanged={onRefresh}
        onError={onError}
        userId={userId}
        members={members}
        pages={pages}
        ai={ai}
        favoriteRows={favoriteRows}
      />
    )}
    </SprintContext.Provider>
  );
}
// Rows drawn at once; more follow on scrolling or with the button, so a
// database with thousands of entries opens as fast as a small one.
const ROW_STEP = 100;
function MoreRows({
  remaining,
  onMore,
  table = false,
  colSpan = 1,
  auto = false,
}: {
  remaining: number;
  onMore: () => void;
  table?: boolean;
  colSpan?: number;
  auto?: boolean;
}) {
  const t = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const more = useEffectEvent(onMore);
  useSubscription(() => {
    const el = ref.current;
    if (!auto || !remaining || !el || globalThis.IntersectionObserver === undefined) return () => {};
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && more(),
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [auto, remaining]);
  const button = (
    <button ref={ref} type="button" className="text-button more-rows" onClick={() => onMore()}>
      {t(`Weitere ${Math.min(remaining, ROW_STEP)} von ${remaining} anzeigen`, `Show ${Math.min(remaining, ROW_STEP)} more of ${remaining}`)}
    </button>
  );
  return table ? (
    <tr className="more-rows-row">
      <td colSpan={colSpan}>{button}</td>
    </tr>
  ) : (
    button
  );
}

// Marks a narrow record (below RECORD_SIDE_MIN_WIDTH, #1070) with
// data-narrow: its side properties move above the text (app/globals.css,
// "A narrow record"). A container query would make the record the
// containing block of the fixed menus in its text (#75). The first
// measurement lands before the first paint.
function watchRecordWidth(el: HTMLDivElement | null) {
  if (!el || globalThis.ResizeObserver === undefined) return;
  const observer = new ResizeObserver(([entry]) => {
    const width = entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
    el.toggleAttribute("data-narrow", recordTooNarrowForSide(width));
  });
  observer.observe(el);
  return () => observer.disconnect();
}
// One property of an opened record: its name (with the type's icon) and
// its value (#519). No <label>: the value is a button or a one-tap control
// named on its own.
// Files cells contain several controls; a <label> would forward every click
// to the first one (the file chooser).
function PropertyRow({ children }: { children: ReactNode }) {
  return <div className="row-property [font-weight:400]">{children}</div>;
}
// Incoming relations of a record ("Verknüpft von").
function RelationBacklinks({
  pageId,
  rowId,
}: {
  pageId: string;
  rowId: string;
}) {
  const t = useT();
  const [links, setLinks] = useState<Backlink[] | null>(null);
  const loadLinks = useCallback((signal: AbortSignal) => recordPart(pageId, rowId, "backlinks", () =>
      api<Backlink[]>(`/api/pages/${pageId}/rows/${rowId}/backlinks`, undefined, {}, signal)), [pageId, rowId]);
  useAbortableTask(loadLinks, { onSuccess: setLinks, onError: () => setLinks([]) });
  if (!links?.length) return null;
  return (
    <section className="row-backlinks m-[theme(--spacing-fixed-12)_0]" aria-label={t("Verknüpft von", "Linked from")}>
      <h3>{t("Verknüpft von", "Linked from")}</h3>
      <ul>
        {links.map((link) => (
          <li key={`${link.pageId}-${link.rowId || ""}-${link.field}`}>
            <a
              href={pageLocationHash({
                pageId: link.pageId,
                rowId: link.rowId,
              })}
            >
              {link.title}
            </a>
            <small className="muted">
              {[link.pageTitle, link.field || t("im Text verlinkt", "linked in the text")]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </li>
        ))}
      </ul>
    </section>
  );
}

// The Group chip's list of a board's columns: reorder, the eye of each, "Hide
// all", the colour switch and "+ New group".
function BoardGroupList({
  items,
  editable,
  busy,
  tint,
  onTint,
  onHide,
  onMove,
  add,
}: {
  items: { key: string; label: string; chip: ReactNode; hidden: boolean }[];
  editable: boolean;
  busy: boolean;
  // A board's colour switch; a gallery has none.
  tint?: boolean;
  onTint?: (on: boolean) => void;
  onHide: (keys: string[], hidden: boolean) => void;
  onMove: (key: string, target: number) => void;
  add: ReactNode;
}) {
  const t = useT();
  const allHidden = items.length > 0 && items.every((g) => g.hidden);
  return (
    <div className="board-group-list">
      {onTint && (
        <label className="checkbox-label">
          <input type="checkbox" checked={!!tint} disabled={!editable} onChange={(e) => onTint(e.target.checked)} />
          {t("Spalten einfärben", "Colour columns")}
        </label>
      )}
      <div className="board-group-list-head">
        <strong>{t("Gruppen", "Groups")}</strong>
        {editable && items.length > 0 && (
          <button type="button" className="text-button" disabled={busy} onClick={() => onHide(items.map((g) => g.key), !allHidden)}>
            {allHidden ? t("Alle einblenden", "Show all") : t("Alle ausblenden", "Hide all")}
          </button>
        )}
      </div>
      <ul className="board-group-items">
        {items.map((g, index) => (
          <li key={g.key} data-hidden={g.hidden || undefined}>
            {editable && (
              <span className="board-group-move">
                <button
                  type="button"
                  className="icon-button"
                  disabled={busy || index === 0}
                  title={t("Nach oben", "Move up")}
                  aria-label={t(`Gruppe ${g.label} nach oben`, `Move group ${g.label} up`)}
                  onClick={() => onMove(g.key, index - 1)}
                >
                  <CaretUp size={12} aria-hidden />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  disabled={busy || index === items.length - 1}
                  title={t("Nach unten", "Move down")}
                  aria-label={t(`Gruppe ${g.label} nach unten`, `Move group ${g.label} down`)}
                  onClick={() => onMove(g.key, index + 1)}
                >
                  <CaretDown size={12} aria-hidden />
                </button>
              </span>
            )}
            {g.chip}
            <button
              type="button"
              className="icon-button board-group-eye"
              disabled={busy || !editable}
              aria-pressed={!g.hidden}
              title={g.hidden ? t("Einblenden", "Show") : t("Ausblenden", "Hide")}
              aria-label={g.hidden ? t(`Gruppe ${g.label} einblenden`, `Show group ${g.label}`) : t(`Gruppe ${g.label} ausblenden`, `Hide group ${g.label}`)}
              onClick={() => onHide([g.key], !g.hidden)}
            >
              {g.hidden ? <EyeSlash size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
      {add}
    </div>
  );
}

// A new status (option of the grouping property) straight from the board:
// it becomes its own column.
function AddBoardGroup({
  existing,
  disabled,
  onAdd,
  row,
  ghost,
}: {
  existing: string[];
  disabled: boolean;
  // A row of the group list ("+ New group") instead of the dashed box.
  row?: boolean;
  // After a board's last column: "+ New group" without a box.
  ghost?: boolean;
  onAdd: (name: string) => ReturnType<CommandRunner>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const revision = useRef(0);
  const close = () => {
    revision.current++;
    setOpen(false);
    setName("");
    setError("");
  };
  const submit = async () => {
    const value = name.trim();
    if (!value) return close();
    if (existing.some((o) => o.toLocaleLowerCase("de") === value.toLocaleLowerCase("de")))
      return setError(t("Diese Gruppe gibt es schon.", "This group already exists."));
    const submitted = ++revision.current;
    try {
      const result = await onAdd(value);
      if (result !== null && submitted === revision.current) close();
    } catch (error) {
      if (submitted === revision.current) setError(error instanceof Error ? error.message : String(error));
      else reportError(error, { toast: true });
    }
  };
  return open ? (
    <form
      className={`board-add-group self-start open${row ? " board-add-group-row" : ""}`}
      onSubmit={async (e) => {
        e.preventDefault();
        await submit();
      }}
    >
      <input
        autoFocus
        aria-label={t("Name der neuen Gruppe", "Name of the new group")}
        placeholder={t("Name der Gruppe", "Name of the group")}
        value={name}
        maxLength={100}
        disabled={disabled}
        onChange={(e) => {
          revision.current++;
          setName(e.target.value);
          setError("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
        }}
      />
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
      <div className="board-add-group-actions flex gap-fixed-6">
        <button type="submit" className="button primary compact" disabled={disabled || !name.trim()}>
          {t("Hinzufügen", "Add")}
        </button>
        <button
          type="button"
          className="button compact"
          onClick={close}
        >
          {t("Abbrechen", "Cancel")}
        </button>
      </div>
    </form>
  ) : (
    <button type="button" className={`board-add-group self-start${row ? " board-add-group-row" : ""}${ghost ? " board-add-group-ghost" : ""}`} onClick={() => setOpen(true)}>
      <Plus size={16} />
      {row || ghost ? t("Neue Gruppe", "New group") : t("Gruppe hinzufügen", "Add group")}
    </button>
  );
}
