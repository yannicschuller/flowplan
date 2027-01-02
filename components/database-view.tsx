"use client";
import { useOnce } from "./use-once";
import { counted } from "@/lib/counted";
import { useWorkspaceChanges } from "./use-workspace-changes";
import { CopyButton } from "./confirm-button";
import { isSlaState, SlaChip, slaWords } from "./sla-chip";
import { clockOptions } from "@/lib/clock";
import { uploadFile as sendFile } from "./upload-file";
import type { Watch } from "@/lib/progress-fetch";
import { takeDropped, type Dropped } from "@/lib/dropped-files";
import { carriesFiles } from "@/lib/file-page-uploads";
import { useFullWidthPages } from "@/lib/page-width-pref-client";
import { rowChanges } from "@/lib/row-queue";
import { useMoveQueue, type WaitingMove } from "./move-queue";
import { ROWS_BULK_MAX } from "@/lib/bulk-limits";
import { chosenRecords } from "@/lib/chosen-records";
import { changedMeanwhile, patchBase, sameCell } from "@/lib/row-patch";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { safeCollisionPadding } from "./safe-area";
import { serverMessage } from "@/lib/server-message";
import { setPageModeOverride } from "@/lib/read-mode";
import { useOpenMode } from "@/lib/page-mode-client";
import { pinnedColumnLefts, pinnedColumnWidth, SELECTION_COLUMN, stickyLeft, tableWidth } from "@/lib/pinned-column";
import { frozenFirst, frozenIds, toggleFrozen } from "@/lib/frozen-columns";
import { withWrap, wrapsColumn } from "@/lib/wrap-columns";
import { DESCRIPTION_MAX } from "@/lib/field-descriptions";
import { described, showDescription } from "./description-tip";
import { clampPage, PAGE_SIZES, pageSizeOf } from "@/lib/table-pages";
import { defaultColumnWidth } from "@/lib/column-widths";
import { formulaHref, isLinkField, LINK_FORMAT, linkIconHref, linkIconOffered, showsLinkIcon, type LinkFieldType } from "@/lib/cell-links";
import { isEmptyValue } from "@/lib/empty-value";
import { RecordPropertyValue } from "./record-property-value";
import { LinkCellDisplay, LinkFileIcon, LinkValue } from "./link-cell";
import { type CsvContext, csvImporter, databaseCsv, parseCsvFile, viewCsvFields } from "@/lib/database-csv";
import { takeDatabaseImport } from "./pending-database-import";
import { type BatchAnswer, type ImportProgress, IMPORT_BATCH_ROWS, IMPORT_CONTENT_MAX, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_ROWS, IMPORT_NEW_OPTIONS_LIMIT, countNewOptions, importInBatches, mapInSlices } from "@/lib/import-batches";
import { recordsClipboard, type ClipboardContext } from "@/lib/database-clipboard";
import { suggestedPrefix } from "@/lib/ticket-ids";
import { NextTicketNumber, TicketTakeover, useTicketPreview, type TakeoverChoice } from "./ticket-numbers";
import { importTicketNumbers } from "@/lib/import-mapping";
import { addSummaries, emptySummary, fileKeys, importKey, isRelationMatchField, updateCells, type FileKeys, type MatchAnswer, type RelationMatchAnswer } from "@/lib/import-keys";
import type { AskUnread, MappedImport, MatchPreview, RelationPreview } from "./import-mapping";
import { skippedReasons, summaryLine } from "./import-summary";
import { parentField, treeOrder } from "@/lib/subtasks";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { fieldWritable, recordWritable, scheduleWritable, selectionWritable } from "@/lib/record-rights";
import { headerSelection, toggleShown } from "@/lib/table-selection";
import { useT } from "./i18n";
import { useUiSwitches } from "@/lib/ui-theme-client";
import { importRun } from "@/lib/upload-retry";
import { rowsImport } from "@/lib/unfinished-imports";
import { useClockVersion } from "@/lib/use-clock";
import { rowsSummary } from "./rows-summary";
import { useKeptView } from "./kept-view";
import { RecordsLoading } from "./records-loading";
import { confirmAsk, confirmDanger, mineCounts } from "./confirm-dialog";
import { mayComeIn } from "./import-again";
import { becomesNames, hidesLinks } from "@/lib/type-conversion";
import { FlowletSelect, newPlacement, useSurfaceBlocks, type SurfaceBlock } from "./flowlet-picker";
import { guessProperties } from "@/lib/flowlet-fields";
import { Select } from "./select";
import { RowAccess, rowAccessSummary } from "./row-access";
import TicketThread from "./ticket-thread";
import { RecordRepeat } from "./record-repeat";
import { CalendarEventSettings } from "./calendar-event-settings";
import { DatabaseTools } from "./database-tools";
import { RecordButton } from "./record-button";
import { isButton, withoutButtons, type PressResult } from "@/lib/record-button";
import { RecordSubtasks } from "./record-subtasks";
import { BoardWipSettings, WipCount } from "./board-wip";
import { RecordTime } from "./record-time";
import { RowTimerButton, addTimerCopy, useRunningTimer } from "./row-timer";
import { TIMER_VIEWS, timerButtonShown, viewTimerField } from "@/lib/view-timer";
import { RecordGit } from "./record-git";
import { IssueSyncChip } from "./issue-sync-database";
import { TransferDialog } from "./record-transfer";
import { RecordContextMenu, RecordMoreMenu, type RecordMenuActions } from "./record-menu";
import { openPageReminder } from "./page-reminder-open";
import { haptic } from "@/lib/haptics";
import { ApplyTemplateDialog } from "./apply-template";
import { flushOpenDocuments } from "@/lib/document-flush";
import { recordContentTip } from "@/lib/content-mark";
import { appCache, rowKey } from "@/lib/swr-cache";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { formatDuration } from "@/lib/durations";
import { tagByName, useTagOptions } from "./tag-options-context";
import { timelineColorField } from "@/lib/timeline-groups";
import { TagSymbol } from "./tag-symbol";
import { tagLabel } from "@/lib/tag-paths";
import { isTagField } from "@/lib/page-properties";
import { convertsToOptions, optionsFromValues, plainValue } from "@/lib/select-conversion";
import { cleanOptions, hasOwnSettings, mergesOf, optionRenames, type OptionRename } from "@/lib/option-renames";
import { carrySections, cleanSections, orderBySections } from "@/lib/option-sections";
import { OPTION_COLORS, carryColors, choiceChipClass, colorOptions, columnTint, hasOwnOptions, legacyOptionColor, optionColor, type OptionColor } from "@/lib/option-colors";
import { foldOption } from "@/lib/option-search";
import { SprintContext } from "./sprint-context";
import { RecordLayoutEditor } from "./record-layout-editor";
import { RecordPropertyList } from "./record-property-order";
import { RecordPropertiesFold, useRecordDevice } from "./record-properties-fold";
import { RecordSideColumnToggle, useSideColumnFolded } from "./record-side-column";
import { recordDateExtras, reminderRowLabel, summaryFields, SUMMARY_VALUES, SUMMARY_VALUES_NARROW } from "@/lib/record-properties";
import { doneRule, isDone } from "@/lib/database-settings-schema";
import type { RecordPropertiesChoice } from "@/lib/page-view-prefs";
import {
  defaultRecordLayout,
  emptyCell,
  orderRecordFields,
  propertiesBeside,
  recordOpenLabels,
  recordOpenModes,
  recordTooNarrowForSide,
  type RecordOpenMode,
} from "@/lib/record-layout";
import { sortByColumn } from "@/lib/column-fit";
import { canHideField, filterChipLabel, groupChipLabel, hasNestedFilterGroups, propertiesChipLabel, sortChipLabel, visibleViewTabs, viewHiddenFields, viewRecordOpenMode, viewToolsOf } from "@/lib/view-toolbar";
import { recordOpenFor } from "@/lib/page-open-pref";
import { usePageOpen } from "@/lib/page-open-pref-client";
import { isMacPlatform, shortcutLetter } from "@/lib/keymap";
import { DatabaseToolbarChips, FilterChipBody, GroupChipBody, PropertiesChipBody, SearchChip, SearchScope, SortChipBody } from "./database-toolbar";
import { PhoneCard, PhoneFieldsSetting, PhoneGroupHeader, PhoneQuickAdd, PhoneRecordMenu, PhoneRecordPager, PhoneSelectBar, PhoneToolSheet, PhoneTools, PhoneViewMenu, PhoneViewRename, cardActions, usePhoneGroupFolds, usePhoneTables, useRecordSwipe, type BulkField, type PhoneSheet, type SheetAction } from "./database-phone";
import { PhoneDatePanel, type PhoneReminder } from "./database-phone-date";
import { PhoneEmbedMore, PhoneEmbedTools, useCurrentTab } from "./database-phone-embed";
import { useLongPress } from "./long-press";
import { PHONE_CARD_MAX, filterChipText, filterChips, phoneCardFields, quickAddCells, quickAddFields, showsPhoneTable, swipeRightChange, withoutFilterChip, type SwipeChange } from "@/lib/database-phone";
import { PHONE_MEDIA } from "@/lib/phone-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { useMedia } from "./use-media";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "./menu-sheet";
import { parsePageLocation, pageLocationHash } from "@/lib/page-location";
import { plainClick, relationClick } from "@/lib/related-record";
import { RelatedRecord } from "./related-record";
import { useRelatedRecord } from "./use-related-record";
import { shownPageIcon } from "@/lib/page-link-icons";
import { goToStep, leaveTo, openPlace, replaceHash } from "@/lib/history-nav";
import { holdsOver, leaveFreely, leavesUnsaved, mayLeave, mayLeaveOver } from "@/lib/leave-guard";
import { cameFrom, recordPosition, type LastPlace } from "@/lib/record-step";
import { RecordCameFrom, RecordPager } from "./record-pager";
import { useHistorySteps } from "./history-buttons";
import { NEW_TIMELINE, placeableBy, scheduleFields } from "@/lib/database-timeline";
import { RECORD_DROP_EVENT, RECORD_OVER_EVENT, usePointerDrag, type DragPoint, type RecordDropDetail } from "./pointer-drag";
import { keyboardStep, nearestIndex, placementIn, slotFor, type KeyPosition } from "@/lib/pointer-drag";
import { startBoardCardDrag, type BoardCardDrag } from "./board-card-drag";
import { firstView, keepView, shownView, useSendPendingView } from "./last-view";
import { ListTitleResizer, useListTitleLayout } from "./list-title-width";
import { addGroupSource } from "@/lib/board-group-source";
import FormulaEditor from "./formula-editor";
import {
  validateFormula,
  rewriteFormulaReferences,
  FORMULA_MAX_LENGTH,
  hasClockFormulas,
} from "@/lib/formula";
import {
  columnSummary,
  calculationFor,
  summaryText,
  type CalculationChoice,
} from "@/lib/database-summary";
import CalculationEditor from "./calculation-editor";
import {
  browserZone,
  isTimed,
  validDateValue,
} from "@/lib/date-values";
import { viewTypePatch } from "@/lib/view-type";
import { defaultGallery, galleryColor, galleryImage, galleryShowsCovers, newGallery } from "@/lib/database-gallery";
import { cardFields, cardRows, listFields } from "@/lib/card-fields";
import { CardCheck } from "./card-check";
import { GalleryCover } from "./gallery-cover";
import { fileImageProps, isViewableImage } from "./file-image-viewer";
import { FileThumbnails } from "./file-thumbnails";
import { DOCKABLE_VIEWS as dockableViews, neighbourRecord, recordDocks } from "@/lib/side-panel";
import { useRecordDock } from "./record-dock";
// The docked side panel (#392) loads with its first record.
const SidePanel = lazy(() => loadView(() => import("./side-panel")));
// A column header's menu (#796) loads when first opened.
const ColumnHeaderMenu = lazy(() => loadView(() => import("./column-header-menu")));
// The Excel import (#779) loads with the first workbook chosen.
const SheetRecordsImport = lazy(() => loadView(() => import("./sheet-records-import")));
// Which column goes where (#779): loads with the first CSV or sheet.
const ImportMapping = lazy(() => loadView(() => import("./import-mapping")));
// "Datei hochladen …" in "Neue Seite" with the kind "Datenbank" (#779):
// the workspace loads it through this chunk (components/workspace-app.tsx),
// from the Excel import's.
export const loadSheetDatabaseUpload = () => import("./sheet-records-import").then((m) => ({ default: m.SheetDatabaseUpload }));
import { CoverFrame } from "./cover-frame";
import { primePlaceholder } from "./image-placeholder";
import { ScrollFade } from "./scroll-fade";
import { useStickyTableHead } from "./sticky-table-head";
import type { PageImage } from "@/lib/page-appearance";
import {
  Fragment,
  lazy,
  Suspense,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
  useLayoutEffect,
  useRef,
  useEffect,
  useId,
  startTransition,
  ViewTransition,
} from "react";
import { flushSync } from "react-dom";
import {
  appear,
  FLIP_LIMIT,
  flash,
  glide,
  layoutPosition,
  pointerHeld,
  prefersReducedMotion,
  typedRecently,
} from "@/lib/motion";
import { defaultFeed } from "@/lib/database-feed";
import { checklistBulkCommands, checklistConfig, checklistNewRecord, checklistRule, groupableForChecklist, tickValue, type ChecklistBulk } from "@/lib/checklist-view";
import { CHECKLIST_META_MAX } from "@/lib/checklist-schema";
import type { FeedFolds } from "@/lib/feed-folds";
import { EMPTY_PERSONAL, hasPersonalFilters, readyPersonal, replacePersonalRule, withPersonalFilters } from "@/lib/personal-filters";
import { recordNames } from "@/lib/rollup-records";
import { ownTemplate, viewTemplate } from "@/lib/view-template";
import { RecordTemplateMenu } from "./record-template-menu";
import { PersonalFilterBar, ViewSortLine } from "./personal-filters";
import { dropCommitted, dropTicker, keepSame } from "@/lib/drag-feedback";
import { useFilterClock } from "./use-filter-clock";
import { useChanged } from "./use-changed";
import DatabaseFilterEditor from "./database-filter-editor";
import {
  effectiveFilterGroup,
  filterCount,
  hasRelativeFilters,
  relativeDays,
} from "@/lib/database-filters";
import RowDocument from "./row-document";
import { useAi, useAiAvailability, useAiBlockedHint, useAiRoute } from "./ai-context";
import { FIELD_MODULE, moduleShownIn, VIEW_MODULE } from "@/lib/feature-modules";
import { moduleOffHere, useHiddenModules } from "@/lib/feature-modules-client";
import type { AiSummaryTarget } from "./ai-summary";
import { DuplicateHint } from "./related-pages";
import { RecordLists } from "./record-lists";
import { MarkdownRecordsImport } from "./markdown-records-import";
import { DatabaseExportMenu } from "./record-export";
import { DatabaseImportMenu } from "./database-import-menu";
import { ContactCard, ContactsMenu, LdapMarker, contactLocked, type ContactsData } from "./contacts";
import { DeviceCalendarNotice, deviceLocked, type DeviceCalendarData } from "./device-calendar-notice";
import { RecordToPage } from "./record-to-page";
import { MoreValues, CELL_VALUES } from "./more-values";
import { RollupValue } from "./rollup-value";
import {
  allowedAggregates,
  aggregateNames,
  percentAggregate,
} from "@/lib/rollups";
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
} from "@/lib/database-groups";
import { CellInput, FieldLabel } from "./cell-input";
import { CellPopover } from "./cell-popover";
import { InlineCellEditor } from "./inline-cell-editor";
import { focusOpener, focusSoon, lostFor } from "./focus-after";
import { announce } from "@/lib/announce";
import { useTableScrollWidth } from "./table-scroll-width";
import { useStickyTableFoot } from "./sticky-table-foot";
import { TablePager } from "./table-pager";
import { isMultiPerson, personIds, recordsWithSeveralPeople } from "@/lib/person-values";
import { FieldAccessEditor, FieldLock } from "./field-access-editor";
import { FieldDefaultEditor } from "./field-default-editor";
import { FieldRequiredEditor, RequiredMark, RequiredMissing } from "./field-required";
import { FieldSearchEditor } from "./field-search";
import { isMissing, requiredIn } from "@/lib/field-required";
import { renameDefault } from "@/lib/field-defaults";
import { describeRule } from "@/lib/field-access-rules";
export { CellInput } from "./cell-input";
import { AI_OUTPUT_TYPES, AiCellControl, AiFieldEditor, AiFillAll, AiFillDialog, unknownReferences, useAiDatabaseStatus } from "./ai-database";
import { aiPageReadable, aiUsable, type AiStatus } from "@/lib/ai/client";
import type { FormConfig } from "@/lib/form-settings";
import {
  Plus,
  Sparkle,
  ArrowSquareOut,
  TextAlignLeft,
  SidebarSimple,
  Trash,
  CalendarBlank,
  CaretLeft,
  CaretRight,
  Check,
  SlidersHorizontal,
  Link as LinkIcon,
  FileText,
  DotsSixVertical,
  CaretUp,
  CaretDown,
  Star,
  Funnel,
  SortAscending,
  Rows,
  ArrowsIn,
  ArrowsOut,
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  LockSimple,
  LockSimpleOpen,
  Smiley,
  Image as ImageIcon,
  PencilSimple,
  BookOpen,
  CopySimple,
  ArrowLeft,
  ArrowRight,
  ShareNetwork,
  Bell as BellIcon,
  ArrowsClockwise as RecurrenceIcon,
  TrayArrowDown,
  GearSix,
  Columns,
  Repeat,
  PushPin,
  EnvelopeSimple,
  UploadSimple,
} from "@phosphor-icons/react";
import { RecordShareDialog } from "./record-share-dialog";
import { RecordSubPages } from "./record-sub-pages";
import { isFormattedText } from "@/lib/inline-markdown";
import { studyViewSchema } from "@/lib/study-schema";
import { InlineText } from "./inline-text";
import { ChoiceCards, SettingsBlock, SettingsDialog, SettingsGroup, SettingsNote, SettingsRow, SettingsSection, SettingsToggle, type SettingsSectionItem } from "./settings-dialog";
import { Modal, viewIcons, download, Avatar, api, ApiError, PageIcon, reportError, requireConnection } from "./ui";
import { Button, EmptyState } from "./ui-kit";
import { CoverPicker } from "./cover-picker";
import { CoverCreditLine } from "./cover-credit";
import { coverCredit } from "@/lib/cover-credit";
import { fileIdOf, fileLabel, fileUrls } from "@/lib/file-cells";
import { cellLabel, linkedTitle, listedDatabase, numberField } from "@/lib/cell-label";
import {
  parseRecurrence,
  parseRepeat,
  recurrenceLabels,
  recurrenceText,
  type Recurrence,
} from "@/lib/recurrence";
import {
  dateFormats,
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
  timeFormats,
  UNIT_MAX,
  unitFormat,
} from "@/lib/field-format";
import { DraftInput, DraftTextarea } from "./draft-input";
import { NumberInput } from "./number-field";
import { SkipOccurrence } from "./skip-occurrence";
import dynamic from "next/dynamic";
import { RecordActivity } from "./record-activity";
import { recordAddresses } from "@/lib/record-mail";
import { mailAvailable } from "@/lib/mail-known";
import { RecordCommentBox } from "./record-comment-box";
import { usePageCommentsPlace } from "@/lib/page-layout-prefs-client";
import { PageComment } from "./page-comment";
import { loadView } from "@/components/load-view";
import { mailClient } from "@/lib/mail-known";
import { RecordSkeleton, rememberViewShape, ViewSkeleton } from "./skeleton";
import { showToast, showUndo, toastSerial, undoShownSince } from "./toast";
import { createRefusedValues, type RefusedValues } from "./refused-values";
import { colorLabel } from "./color-label";
import { FieldTypeIcon } from "./field-type-icon";
// The meeting room of a dated record (#1472).
const RecordRoom = dynamic(() => loadView(() => import("./rooms/record-room").then((m) => ({ default: m.RecordRoom })), { quiet: true }), { ssr: false });
// The views besides table, board, gallery and list load when a database
// shows one; their placeholder has the view's shape.
const DatabaseSprints = dynamic(() => loadView(() => import("./database-sprints").then((m) => ({ default: m.DatabaseSprints }))), {
  ssr: false,
  loading: () => <ViewSkeleton type="sprint" />,
});
// "Mail" on a record with e-mail properties (CRM, #1439): loaded with the first such record.
const RecordMail = dynamic(() => loadView(() => import("./record-mail").then((m) => ({ default: m.RecordMail })), { quiet: true }), { ssr: false, loading: () => null });
const DatabaseStudy = dynamic(() => loadView(() => import("./database-study")), { ssr: false, loading: () => <ViewSkeleton type="study" /> });
const DatabaseFeed = dynamic(() => loadView(() => import("./database-feed")), { ssr: false, loading: () => <ViewSkeleton type="feed" /> });
const FlowletHost = dynamic(() => loadView(() => import("./flowlet-host").then((m) => ({ default: m.FlowletHost }))), { ssr: false });
const DatabaseChecklist = dynamic(() => loadView(() => import("./database-checklist")), { ssr: false, loading: () => <ViewSkeleton type="checklist" /> });
const DatabaseCalendar = dynamic(() => loadView(() => import("./database-calendar")), { ssr: false, loading: () => <ViewSkeleton type="calendar" /> });
const DatabaseTimeline = dynamic(() => loadView(() => import("./database-timeline")), { ssr: false, loading: () => <ViewSkeleton type="timeline" /> });
const DatabaseChart = dynamic(() => loadView(() => import("./database-chart")), { ssr: false, loading: () => <ViewSkeleton type="chart" /> });
// The AI summary dialog (Markdown and code highlighting): loaded with its
// first opening and kept mounted from then on.
// A button's settings, and "Automation einrichten" (#2087).
const ButtonFieldSettings = dynamic(() => loadView(() => import("./button-field-settings").then((m) => ({ default: m.ButtonFieldSettings }))), { ssr: false });
const DatabaseToolPanels = dynamic(() => loadView(() => import("./database-tool-panels")), { ssr: false });
const AiSummaryDialog = dynamic(() => loadView(() => import("./ai-summary").then((m) => ({ default: m.AiSummaryDialog }))), { ssr: false });
const DatabaseForm = dynamic(() => loadView(() => import("./database-form")), { ssr: false, loading: () => <ViewSkeleton type="form" /> });
// A record's QR code and the QR label sheets (#448): loaded on first use.
const ItemQrDialog = dynamic(() => loadView(() => import("./item-qr")), { ssr: false });
// "Titel mit KI vorschlagen" for a record (#805), below its title.
const AiTitleSuggest = dynamic(() => loadView(() => import("./ai-title-suggest").then((m) => ({ default: m.AiTitleSuggest }))), { ssr: false });
const QrLabelsDialog = dynamic(() => loadView(() => import("./qr-labels")), { ssr: false });
// "An diese Ansicht senden …" (#1441): serial mail from the mail client.
const SerialMailDialog = dynamic(() => loadView(() => import("./mail/serial-mail-dialog")), { ssr: false });
// "Links prüfen …" (#1176): whether the links of a URL property still work.
const LinkCheckDialog = dynamic(() => loadView(() => import("./link-check")), { ssr: false });
// The database's PDF templates (#1206), loaded when opened.
const PdfTemplateEditor = dynamic(() => loadView(() => import("./pdf-template-editor").then((m) => ({ default: m.PdfTemplateEditor }))), { ssr: false });
import { cellText, computedCells, createQueryCache, queryRows } from "@/lib/database";
import { useAppliedSearch } from "./use-applied-search";
import { recordTitleText as titleTextOf } from "@/lib/record-title-text";
import { parseTitleInput, titleDisplayText, titleEditText, titleMode, titlePlaceholder } from "@/lib/title-input";
import type {
  Database,
  Row,
  Field,
  FieldType,
  FilterGroup,
  View,
  Page,
  User,
  Comment,
} from "@/lib/types";
import type { RelationPair } from "@/lib/relation-sync";
import { draftKey, draftSent, idempotencyKeyOf, keyed } from "@/lib/idempotency-key";
import {
  ARM_GRACE_MS,
  reminderLabel,
  reminderOffsets,
  reminderTarget,
  type DateReminder,
} from "@/lib/date-reminder-options";
import { DatabaseOptions, useDatabaseGroups } from "./database-picker";
import { ThisRecordContext } from "./this-record-context";
import { RelationFilterBar } from "./relation-filter-bar";
import { relationOrder } from "@/lib/relation-order";
import { relationFilterFields } from "@/lib/relation-matching-schema";
import { initialPickerFilter } from "@/lib/relation-default-filter";
import { RelationDefaultFilter } from "./relation-default-filter";
import { RelationSortSetting } from "./relation-sort-setting";
import { resolveThisRecord, thisRecordCells, type ThisRecord } from "@/lib/this-record";
import { cellsFromFilters } from "@/lib/filter-cells";
import { resolveMe } from "@/lib/me-filter";
import { copyOrShow, showCopyRefused } from "./copy-refused";
import { SlowLoad } from "./load-state";
import { useRowWindow, windowUrl, type RowsUpdate } from "./row-window";
import { windowSpec, type RowWindowInfo } from "./page-rows";
import { downloadExport, downloadPdf } from "./export-download";
import { requestPrint } from "./print-dialog";
import { VirtualRows, VIRTUAL_MIN, endRow, holdRow, revealRow, rowBeside, virtualDrawn, virtualKeys } from "./virtual-rows";
import { cellTarget, columnOf, focusCell, focusHeading, moveInRow } from "./table-cell-keys";
import { usingKeyboard } from "./input-modality";
import { exportName } from "@/lib/export-name";
import { PDF_MAX_RECORDS } from "@/lib/print-options";
import { PullToRefresh } from "./pull-to-refresh-lazy";
import { useToolbarKeys } from "./toolbar-keys";
import { smallPictureUrl } from "@/lib/small-picture-address";
// Loads when the dialog opens (#788): neither the shell nor the database
// view carries the icon tabs.
// The options of a select in the property settings, with their colours
// and drag reordering (#1105): loaded when the settings open.
const OptionColorList = dynamic(() => loadView(() => import("./option-color-list").then((m) => ({ default: m.OptionColorList }))), { ssr: false });
const IconChoice = dynamic(() => loadView(() => import("./icon-choice").then((m) => ({ default: m.IconChoice }))), { ssr: false });
export type DatabaseData = {
  images?: PageImage[];
  relationPairs?: RelationPair[];
  // The workflows a button property starts, by its id (#2087).
  buttonWorkflows?: Record<string, { id: string; title: string }[]>;
  database: Database;
  rows: Row[];
  rowTemplates: { id: string; name: string; is_default: number }[];
  reminders?: DateReminder[];
  files?: { url: string; name: string; mime: string }[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  // Related databases in which this person may create a record (#1517).
  relatedCreate?: string[];
  form: {
    token: string;
    enabled: number;
    internal: number;
    anonymous: number;
    config: FormConfig;
  } | null;
  comments: Comment[];
  role?: string;
  groups?: { id: string; name: string }[];
  // Visible properties this person may not change (lib/field-access.ts).
  readOnlyFields?: string[];
  // Contacts databases: records the LDAP directory keeps (lib/contacts.ts).
  contacts?: ContactsData;
  // A calendar on a phone or Mac fills it: records the device keeps (lib/device-calendars.ts).
  deviceCalendar?: DeviceCalendarData;
  // Whether this person folds the records' properties, on phones and on
  // larger screens (#186; null: the default applies).
  recordPropertiesCollapsed?: RecordPropertiesChoice;
  // Whether this person folds "Verwandte Seiten" below the records (null:
  // never chosen, folded).
  recordRelatedCollapsed?: boolean | null;
  // This person's own filters on top of the views' (#1347, per view).
  personalFilters?: Record<string, FilterGroup>;
  // The records this person folded in the feed views (#981, per view).
  feedFolds?: FeedFolds;
  // The view this person had open last (lib/page-view-prefs.ts).
  lastView?: string | null;
  // A linked view in a record's content (#649): the record it sits in, for
  // "Relation = this record" (lib/this-record.ts).
  thisRecord?: ThisRecord;
  // An embedded view (lib/linked-databases.ts): the source database's version.
  sourceVersion?: number;
  // A large database (lib/row-delta.ts, components/row-window.ts): the
  // records' cursor; `rowsPaged` when the page came without records, and
  // what the view loaded into `rows` since.
  rowsCursor?: string;
  rowsPaged?: { total: number };
  rowsWindow?: RowWindowInfo;
};
// i18n-table: 1 – [German, English] pairs
const fieldNames: Record<FieldType, [string, string]> = {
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
  button: ["Knopf", "Button"],
  id: ["ID (Ticketnummer)", "ID (ticket number)"],
  progress: ["Fortschritt der Unteraufgaben", "Subtask progress"],
  time: ["Zeiterfassung", "Time tracking"],
  sprint: ["Sprint", "Sprint"],
  aliases: ["Aliasse (andere Namen)", "Aliases (other names)"],
  sla: ["SLA (Ampel)", "SLA (traffic light)"],
  last_contact: ["Letzter Kontakt", "Last contact"],
  next_step: ["Nächster Schritt", "Next step"],
};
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
// i18n-table: 1 – [German, English] pairs
const viewTypeNames: Record<View["type"], [string, string]> = {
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
};
// i18n-table: 1 – [German, English] pairs
const viewTypeHints: Record<View["type"], [string, string]> = {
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
};
const computedTypes = [
  "id",
  "progress",
  "last_contact",
  "next_step",
  "button",
  "time",
  "formula",
  "rollup",
  "created_at",
  "updated_at",
  "created_by",
  "updated_by",
];
// "Kompakter Kopf" (#1078): with a title, the title, the view tabs and the
// toolbar share one wrapping row (app/globals.css, .database-compact-head);
// without one, nothing around them.
function CompactHead({ title, children }: { title?: ReactNode; children: ReactNode }) {
  if (!title) return <>{children}</>;
  return <div className="database-compact-head">{title}{children}</div>;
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
  data: loaded,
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
  rememberView = false,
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
  // "Kompakter Kopf" (#1078, lib/compact-header.ts): the page's title, small,
  // at the start of the row with the view tabs and the toolbar, which wraps
  // where the row is too narrow. Only from the database opened as a page
  // (main frame and split view); without it the view looks as before.
  headTitle?: ReactNode;
  // Where a large database's records go that the view loads itself
  // (components/row-window.ts); without it the page has all of them.
  onRows?: (update: RowsUpdate) => void;
  // The database is the person's capture inbox (#940): "Sortieren" opens
  // the sort view (components/inbox-sort.tsx).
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
  // opened from a relation cell (#192, components/related-record.tsx).
  // Closing the dialog calls onClose; the views are not shown.
  record?: { id: string; onClose: () => void; onOpenInDatabase: (full?: boolean) => void };
  data: DatabaseData;
  page: Page;
  userId: string;
  onRefresh: () => Promise<unknown>;
  members: User[];
  pages: Page[];
  editable: boolean;
  viewEditable?: boolean;
  favoriteRows?: { pageId: string; rowId: string; title: string }[];
  allowFieldChanges?: boolean;
  // A compact linked database (#852, components/linked-database.tsx): no
  // view tabs and no toolbar; each new searchRequest opens the search field
  // on its own.
  compact?: boolean;
  searchRequest?: number;
  routeNavigation?: boolean;
  // The database as a page of its own: it opens in the view the person had
  // open last (components/last-view.ts). Embedded ones keep their own way.
  rememberView?: boolean;
  // Where this person's own filters are kept (#1347,
  // lib/personal-filters-server.ts): the database, or the host of a linked
  // database. Without it none can be added.
  personalTarget?: { pageId: string; rowId?: string; blockId?: string };
  // `refresh: false` (where the caller supports it): no reload after this
  // change – the batches of a large import reload once at the end.
  mutate: (b: Record<string, unknown>, options?: { refresh?: boolean }) => Promise<unknown>;
  // Failures only; confirmations go to showToast().
  onError: (s: string) => void;
}) {
  const t = useT();
  // With the moves on their way to the server (components/move-queue.ts).
  const { data, queue: moves } = useMoveQueue<DatabaseData, RowMove & { clearSorts?: boolean }>(loaded, page);
  const tagOptions = useTagOptions();
  const keyHints = useKeyboardHints();
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  const stickyHead = useStickyTableHead();
  // Group headers and the footer stay in view while it scrolls sideways (#718).
  const scrollWidth = useTableScrollWidth();
  // The footer and the sideways scrollbar stay at the bottom while a long
  // table goes on below it (#1099).
  const stickyFoot = useStickyTableFoot();
  const tableRef = useCallback(
    (el: HTMLTableElement | null) => {
      stickyHead(el);
      scrollWidth(el);
      stickyFoot(el);
    },
    [stickyHead, scrollWidth, stickyFoot],
  );
  // "Mit KI zusammenfassen" for the view's records or one record.
  const aiSummarize = useAiAvailability("summarize", page.id);
  // "Titel mit KI vorschlagen" (#805): the record whose popover is open, and
  // a title applied from it (the title field shows it at once).
  const aiTitles = useAiRoute("titles", page.id);
  const [titleSuggest, setTitleSuggest] = useState<string | null>(null);
  const [titleApplied, setTitleApplied] = useState(0);
  const aiBlockedHint = useAiBlockedHint();
  // View types of switched-off features are not offered (#378); views that
  // exist keep showing.
  const hiddenModules = useHiddenModules();
  // Comments hidden (#794): no record section, feed counts or feed field.
  const commentsShown = !hiddenModules.includes("comments");
  // "Seitenkommentare: über dem Text" (#1282): a record opened as a page shows its comments above its content.
  const commentsAbove = usePageCommentsPlace() === "above";
  const [aiSummary, setAiSummary] = useState<AiSummaryTarget | null>(null);
  const [aiSummaryUsed, setAiSummaryUsed] = useState(false);
  useEffect(() => {
    if (aiSummary) setAiSummaryUsed(true);
  }, [aiSummary]);
  // The server sends this database's rows once (as rows); relations to
  // itself and rollups read them from here.
  const related = useMemo(
    () => ({ ...data.related, [page.id]: data.rows }),
    [data.related, data.rows, page.id],
  );
  // The records of each relation with an order of its own (#2137).
  const relationOrders = useMemo(
    () =>
      new Map(
        data.database.fields
          .filter((f) => f.type === "relation" && f.pickerSort)
          .map((f) => [f.id, relationOrder(f, related, { ...data.relatedSchemas, [page.id]: data.database.fields }, { members })]),
      ),
    [data.database.fields, data.relatedSchemas, related, members, page.id],
  );
  const relationOrderOf = (f: Field) => relationOrders.get(f.id);
  // The databases a relation can link, grouped by space (#520).
  const linkableDatabases = useMemo(() => pages.filter((p) => p.kind === "database" && !p.deleted_at), [pages]);
  const linkableGroups = useDatabaseGroups(linkableDatabases, { pages });
  // A compact view's search field (#852): open from a request until it folds.
  const [compactSearch, setCompactSearch] = useState(false);
  useEffect(() => {
    if (searchRequest) setCompactSearch(true);
  }, [searchRequest]);
  const [viewId, setShownView] = useState(() => firstView(data.database.views, rememberView ? shownView(page.id, data.lastView) : null).id),
    [query, setQuery] = useState(""),
    // The one column the search looks in (#1171); "" every column.
    [searchIn, setSearchIn] = useState(""),
    // Raised by ⌘F / Ctrl+F: the search field opens and takes the focus.
    [searchFocus, setSearchFocus] = useState(0),
    // Large databases: rows are drawn in steps (see MoreRows).
    [rowSteps, setRowLimit] = useState(ROW_STEP),
    [groupLimits, setGroupLimits] = useState<Record<string, number>>({}),
    [config, setConfig] = useState(false),
    // "Ansicht konfigurieren": the section shown; every opening starts at "Allgemein".
    [viewSection, setViewSection] = useState<"general" | "date" | "columns">("general"),
    [filterOpen, setFilterOpen] = useState(false),
    // The filter editor holds changes that are not applied yet.
    [filterUnsaved, setFilterUnsaved] = useState(false),
    [newField, setNewField] = useState(false),
    [newView, setNewView] = useState(false),
    creatingView = useOnce(),
    [rowId, setLocalRowId] = useState<string | null>(record?.id ?? null),
    [fieldDraft, setFieldDraft] = useState<
      Field & { bidirectional?: boolean; inverseName?: string }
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
    [viewType, setViewType] = useState<View["type"]>("table"),
    // Occurrence of a repeating record opened from the calendar.
    [occurrence, setOccurrence] = useState<{
      rowId: string;
      date: string;
      // The calendar's zone, which the date is a day in.
      zone?: string;
    } | null>(null);
  // Everything in the view is dragged with pointer events
  // (components/pointer-drag.ts, #100): rows, cards, columns, view tabs. A
  // click or tap without movement still opens the record or the position
  // dialog. Board cards also open a gap where they land (board-card-drag.ts).
  const startDrag = usePointerDrag();
  const cardDrag = useRef<BoardCardDrag | null>(null),
    // A dropped card waits in its gap until the re-render with the move.
    cardLanding = useRef<{ drag: BoardCardDrag; data: unknown } | null>(null);
  // The group headers and cells a record can be dropped on (after their
  // last record), filled while rendering.
  const rowZones = useRef(new Map<string, DatabaseGroup>());
  rowZones.current = new Map();
  // Whether a save is running, as of now: a drag is refused when it starts
  // (after the threshold), not when the button went down.
  const busyNow = useRef({ schema: false });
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
  // The record last opened: its row or card takes the focus back after closing.
  const lastOpened = useRef<string | null>(null);
  // `as`: opened as chosen in the right-click menu or the record's head (#859).
  // `replace`: the record before or after it (#1200) takes the open one's
  // entry in the history instead of adding a step.
  function setRowId(id: string | null, occurrence?: string, zone?: string, as?: RecordOpenMode, replace?: boolean) {
    // The open record goes before its address does, or has none: a file
    // still on its way into it asks here.
    const next = pageLocationHash({ pageId: page.id, rowId: id || undefined });
    if (rowId && id !== rowId && (routeNavigation ? leavesUnsaved(next) : holdsOver()))
      return void (routeNavigation ? mayLeave(next) : mayLeaveOver()).then((leave) => leave && setRowId(id, occurrence, zone, as, replace));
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
      // database is a new step (lib/history-nav.ts).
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
  // Deleted, moved away, or its place beside the page taken by another
  // panel: nothing on its way into it is asked about.
  function dropRecord() {
    leaveFreely();
    closeRecord();
  }
  // "In der Mitte / Daneben / Ganz öffnen" (#859): a record as chosen.
  // "Ganz" where the database is not the page itself (a linked database, a
  // frame beside, a page in the middle): the database's page with the
  // record as its page, as "Als Seite öffnen" does.
  function openRecordAs(id: string, mode: RecordOpenMode) {
    if (mode === "full" && !phoneLayout && (!routeNavigation || record)) {
      if (rowId && holdsOver()) return void mayLeaveOver().then((leave) => leave && openRecordAs(id, mode));
      setLocalRowId(null);
      location.hash = pageLocationHash({ pageId: page.id, rowId: id, full: true });
      return;
    }
    setRowId(id, undefined, undefined, mode);
  }
  // Another field (or a new one) starts from its saved options.
  useEffect(() => setOptionsText(null), [fieldDraft.id, newField]);
  const fieldChanged = useChanged(fieldDraft, newField);
  const ownHash = useRef("");
  // A link to a view (#340, "&view=<id>", with "&study=1" its focus mode):
  // the view opens, a study view starts its session (DatabaseStudy). The
  // view then leaves the address, so a reload does not start it again.
  const viewsRef = useRef(data.database.views);
  viewsRef.current = data.database.views;
  const [studyRequest, setStudyRequest] = useState<string | null>(null);
  // "&properties=1" (#853, from a page's "+ Eigenschaft"): the dialog for a
  // new property where properties may be changed, else the view's settings
  // with the list of properties. The parameter then leaves the address.
  const openPropertiesRef = useRef(() => {});
  openPropertiesRef.current = () => {
    if (editable && allowFieldChanges) {
      setFieldVersion(data.database.version);
      setFieldError("");
      setFieldDraft({ id: crypto.randomUUID(), name: "", type: "text" });
      setNewField(true);
    } else setConfig(true);
  };
  // Every change of the view goes through here. It is remembered at once, not
  // after drawing: a reload can come before a transition is drawn.
  const setViewId = (id: string) => {
    if (rememberView) keepView(page.id, id);
    setShownView(id);
  };
  useSendPendingView(page.id, viewId, rememberView);
  useEffect(() => {
    if (!routeNavigation) return;
    const navigate = () => {
      const target = parsePageLocation(location.hash);
      if (target?.pageId === page.id && target.properties) {
        window.history.replaceState(null, "", `${location.pathname}${location.search}${pageLocationHash({ pageId: page.id })}`);
        openPropertiesRef.current();
      }
      if (target?.pageId === page.id && target.viewId) {
        const views = viewsRef.current;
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
    };
    navigate();
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, [routeNavigation, page.id]);
  const [editingCell, setEditingCell] = useState<{
    rowId: string;
    fieldId: string;
    groupKey?: string;
    // Opened with a finger: nothing has the focus once it closes, as on any
    // phone (its keyboard's Enter is no sign of a real one).
    touch?: boolean;
  } | null>(null);
  const touched = () => !usingKeyboard() && window.matchMedia("(pointer: coarse)").matches;
  // A click opened the cell being edited: further clicks of the same
  // double-click land on its editor and are ignored (see tableRow).
  const cellOpenedByClick = useRef(false);
  // The table cell with the focus (its editor's fields and lists count as the
  // cell): what had it may go – the editor closes, the saved value moves the
  // record to another group – and the focus goes back to the cell then (#2033).
  const focusedCell = useRef<{ rowId: string; fieldId: string; groupKey?: string; el: Element } | null>(null);
  const [selection, setSelection] = useState<Map<string, number>>(new Map());
  // Right-click on records, and copying or moving them elsewhere.
  const [recordMenu, setRecordMenu] = useState<{ x: number; y: number; rowIds: string[] } | null>(null);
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
  const [linkCheck, setLinkCheck] = useState(false);
  const [pdfTemplates, setPdfTemplates] = useState(false);
  // "Vorlage anwenden" on an existing record (components/apply-template.tsx);
  // a template opened for editing (its draft record and the template).
  const [applyTo, setApplyTo] = useState<string | null>(null);
  const [templateDraft, setTemplateDraft] = useState<{ rowId: string; templateId: string } | null>(null);
  // Still a draft after a reload of this tab: "{{…}}" typed in it stays (#2006).
  const templateDraftKey = `flowplan-record-template-draft:${page.id}`;
  useEffect(() => {
    try {
      const kept = JSON.parse(sessionStorage.getItem(templateDraftKey) || "null") as typeof templateDraft;
      if (kept) setTemplateDraft((now) => now ?? kept);
    } catch {}
  }, [templateDraftKey]);
  const [documentRevision, setDocumentRevision] = useState(0);
  const [bulk, setBulk] = useState(false),
    [bulkField, setBulkField] = useState(""),
    [bulkValue, setBulkValue] = useState<unknown>(undefined),
    [bulkBusy, setBulkBusy] = useState(false);
  // AI in this database: may the person use it here, the queue, fresh cells.
  // Flowlets made for database views (#1318), once they can be chosen.
  const flowletBlocks = useSurfaceBlocks(page.id, "database", newView || config);
  const [newFlowlet, setNewFlowlet] = useState<SurfaceBlock | undefined>();
  // From the props or, e.g. for linked databases, from the workspace's AI context.
  const contextAi = useAi().status;
  ai = ai ?? contextAi ?? undefined;
  const canAi = aiUsable(ai, "database") && aiPageReadable(ai, page.id);
  const hasAiFields = data.database.fields.some((f) => f.ai);
  const [aiFill, setAiFill] = useState(false),
    [aiWatch, setAiWatch] = useState(false);
  const aiStatus = useAiDatabaseStatus(page.id, hasAiFields || aiWatch, onRefresh);
  const aiQueued = (queued: number, skipped = 0) => {
    setAiWatch(true);
    aiStatus.watch();
    showToast({
      text: skipped
        ? t(`${queued} Werte werden von der KI berechnet, ${skipped} übersprungen (schon ausgefüllt, schreibgeschützt oder für die KI gesperrt).`, `${queued} values are being computed by the AI, ${skipped} skipped (already filled, read-only or closed to the AI).`)
        : queued === 1 ? t("1 Wert wird von der KI berechnet.", "1 value is being computed by the AI.") : t(`${queued} Werte werden von der KI berechnet.`, `${queued} values are being computed by the AI.`),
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
  const [calculationEdit, setCalculationEdit] = useState<{
    field: Field;
    viewId: string;
    version: number;
    choice?: CalculationChoice;
  } | null>(null);
  // Renamed or merged options waiting for "take the records along?".
  const [optionConfirm, setOptionConfirm] = useState<OptionRename[] | null>(null);
  useEffect(() => {
    if (!newField) setOptionConfirm(null);
  }, [newField]);
  const fieldForm = useRef<HTMLFormElement>(null),
    carryRenames = useRef<boolean | undefined>(undefined);
  // Saves the property again with the panel's answer.
  function answerRenames(carry: boolean) {
    carryRenames.current = carry;
    fieldForm.current?.requestSubmit();
  }
  const [fieldVersion, setFieldVersion] = useState(data.database.version),
    [fieldError, setFieldError] = useState("");
  // The linked database changed while the property dialog is open.
  const [targetChanges, setTargetChanges] = useState(0);
  const [relationTarget, setRelationTarget] = useState<{
    id: string;
    version?: number;
    fields?: Field[];
    error?: string;
  }>();
  const [orderBusy, setOrderBusy] = useState(false),
    orderPending = useRef(false);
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
  // What a new record is called: a task in a task list (lib/seed.ts), a
  // document where records open as a page (notes), otherwise an entry.
  const newRecordTitle = recordLayout.card === "contact"
    ? t("Neuer Kontakt", "New contact")
    : data.database.fields.some((f) => f.id === "status")
    ? t("Neue Aufgabe", "New task")
    : recordLayout.open === "full"
      ? t("Neues Dokument", "New document")
      : t("Neuer Eintrag", "New record");
  // The address asks for the record as a page of its own (#231, "&full=1").
  const [fullFromUrl, setFullFromUrl] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false),
    // The recurrence or repeating task added from the date's panel (#521):
    // its row shows for this record, `open` with its controls opened.
    [addedExtras, setAddedExtras] = useState<{ rowId: string; recurrence?: boolean; repeat?: boolean; reminders?: string[]; open?: string } | null>(null),
    [layoutOpen, setLayoutOpen] = useState(false),
    [accessOpen, setAccessOpen] = useState(false);
  // The record's Share menu (#231): links and publishing of this record only.
  const [shareRecord, setShareRecord] = useState<{ id: string; title: string } | null>(null);
  // Records open for reading as the person switched them on this device
  // (same list as pages, by record id), else as the database's space or the
  // personal setting says (#938, lib/page-mode.ts); records as full pages
  // across the whole width (issue #25).
  const recordModeOf = useOpenMode();
  const rowReading = (row: { id: string }) => recordModeOf({ id: row.id, spaceId: page.space_id }) === "read";
  const [recordWide, setRecordWide] = useState(false),
    [markdownFiles, setMarkdownFiles] = useState<File[] | null>(null),
    [sheetFile, setSheetFile] = useState<File | null>(null),
    [importing, setImporting] = useState<{ rows: Record<string, string>[]; columns: string[]; truncated?: boolean } | null>(null);
  useEffect(() => {
    try {
      setRecordWide(localStorage.getItem("flowplan-record-wide") === "1");
    } catch {}
  }, []);
  const toggleRecordReading = (row: { id: string }) =>
    setPageModeOverride(row.id, rowReading(row) ? "edit" : "read");
  const toggleRecordWide = () =>
    setRecordWide((wide) => {
      try {
        if (wide) localStorage.removeItem("flowplan-record-wide");
        else localStorage.setItem("flowplan-record-wide", "1");
      } catch {}
      return !wide;
    });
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
  const boardRef = useRef<HTMLDivElement | null>(null),
    cardPositions = useRef(new Map<string, { x: number; y: number }>()),
    cardWidth = useRef(0),
    cardView = useRef(""),
    // virtualDrawn() at the last census: a long table drew other rows since.
    cardDrawn = useRef(0),
    lastMove = useRef(0),
    lastMovedId = useRef<string | null>(null);
  const [orderStatus, setOrderStatus] = useState("");
  const importRef = useRef<HTMLInputElement>(null);
  // A CSV for the import (the Import button, or a file the import
  // assistant handed over with a new database, components/pending-
  // database-import.ts): read here, mapped and imported in batches.
  async function readCsvImport(f: File) {
    // Up to IMPORT_MAX_ROWS records (lib/import-batches.ts): they go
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
          `Die CSV-Datei hat ${rows} Einträge; ein Import nimmt höchstens ${max}. Teile die Datei auf.`,
          `The CSV file has ${rows} records; one import takes at most ${max}. Split the file.`,
        ),
      );
      return;
    }
    setImporting(result);
  }
  useEffect(() => {
    const handed = takeDatabaseImport(page.id);
    if (handed) void readCsvImport(handed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);
  // The database as it is now, for "Undo" after it changed (#242).
  const databaseRef = useRef(data.database);
  databaseRef.current = data.database;
  const view =
      data.database.views.find((v) => v.id === viewId) ||
      data.database.views[0],
    fields = data.database.fields,
    orderedFields = [...fields].sort((a, b) => {
      const order = view.fieldOrder || fields.map((f) => f.id);
      return (
        (order.includes(a.id) ? order.indexOf(a.id) : 999) -
        (order.includes(b.id) ? order.indexOf(b.id) : 999)
      );
    }),
    // The title stays shown (#710), also in views stored with it hidden.
    hiddenFields = viewHiddenFields(view, fields),
    shownFields = orderedFields.filter((f) => !hiddenFields.includes(f.id)),
    // A table's frozen columns (#1172, lib/frozen-columns.ts): first, in order.
    frozenColumns = view.type === "table" ? frozenIds(view, shownFields.map((f) => f.id)) : [],
    visibleFields = frozenFirst(shownFields, frozenColumns);
  // A tab or chip was chosen.
  const switchView = (id: string) => {
    // A transition lets <ViewTransition> cross-fade the views.
    if (prefersReducedMotion()) setViewId(id);
    else startTransition(() => setViewId(id));
  };
  // How records open: as chosen in the right-click menu ("In der Mitte /
  // Daneben / Ganz öffnen", #859) or in the open record's head, until it
  // closes; else the person's "Seiten öffnen" (lib/page-open-pref.ts) – its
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
  useEffect(() => {
    if (config) setViewSection("general");
  }, [config]);
  // On a phone a record opens the same way from every view and every link:
  // across the whole screen, whatever is chosen for wider windows.
  const phoneLayout = useMedia(PHONE_MEDIA);
  const viewRecordMode = recordOpenAs ?? recordOpenFor(pageOpenChoice, viewRecordOpenMode(view, recordLayout));
  // "Zellen umbrechen" (#638): the table's cells show their whole content
  // (app/globals.css .wrap-cell caps each at ten lines), all of them or
  // single columns (#2136).
  const wraps = (f: Field) => view.type === "table" && wrapsColumn(view, f.id);
  const someWrap = visibleFields.some(wraps);
  // "Inhaltshinweis anzeigen" (#1096, on unless turned off): the table's
  // title cell marks records with content, its tooltip the start of the
  // record's preview (lib/record-previews.ts) – no document is read for it.
  const contentMarks = view.type === "table" && view.contentMark !== false;
  const contentTip = (r: Row) => (contentMarks ? recordContentTip(r.preview, t("Hat Inhalt", "Has content")) : "");
  // "Zeiterfassung-Knopf zeigen" (#963, components/row-timer.tsx): ▶️/⏹️
  // on every record for the view's time property.
  const timerField = viewTimerField(view, fields);
  const cardIds = useId();
  const timeFields = fields.filter((f) => f.type === "time");
  const runningTimer = useRunningTimer(!!timerField, data);
  // A list's title width (#932, components/list-title-width.tsx): saved
  // with the view, or the one being dragged; unset is automatic.
  const listRef = useRef<HTMLDivElement>(null);
  const [listTitleDrag, setListTitleDrag] = useState<number | null>(null);
  const listTitleWidth = view.type === "list" ? (listTitleDrag ?? view.listTitleWidth) : undefined;
  useListTitleLayout(listRef, listTitleWidth, view.type === "list");
  // A board with nothing to group by (#933, lib/board-group-source.ts):
  // its hint opens the Group chip.
  const [groupChipOpen, setGroupChipOpen] = useState(false);
  const [filterChipOpen, setFilterChipOpen] = useState(false);
  // "Add filter" in a column header's menu (#1793): the column the filters
  // open with a new condition on, until they close.
  const [filterStart, setFilterStart] = useState<string>();
  // "Seitenleiste" beside the view (#392): the view narrows, the panel
  // takes the right column. Too narrow for that: a page of its own (a
  // dialog across the window where the database is not the page itself).
  const docksIn = (mode: RecordOpenMode) => mode === "side" && recordDocks(view.type, view.sidePanel);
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
  // table wide (lib/pinned-column.ts, #98) and further ones scroll
  // (.sticky-col-more, app/globals.css). Where each sticks is a custom
  // property (--sticky-left), not `left` itself: on phones the further ones
  // are positioned without an offset (a stuck header moved them sideways).
  const frozenCount = frozenColumns.length;
  const stickyCell = (field: Field, index: number) =>
    index < frozenCount
      ? {
          className: `sticky-col ${index ? "sticky-col-more" : "sticky-col-lead"}${index === frozenCount - 1 ? " sticky-col-end" : ""}`,
          style: { "--sticky-left": stickyLeft(frozenLefts[index]) } as CSSProperties,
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
  // large database (components/use-applied-search.ts).
  // A paged database (#383) searches on the server: also after a pause.
  const appliedQuery = useAppliedSearch(query, data.rowsPaged ? Number.MAX_SAFE_INTEGER : data.rows.length);
  // The column searched while it is still a property of the database.
  const searchField = fields.some((f) => f.id === searchIn) ? searchIn : "";
  // Computed cells, search texts and sort ranks kept between searches
  // (lib/database.ts QueryCache).
  const [queryCache] = useState(createQueryCache);
  useEffect(
    () => setSelection(new Map()),
    [view.id, appliedQuery, searchField, JSON.stringify(effectiveFilterGroup(view))],
  );
  // The next placeholder of this database has the shape of this view.
  useEffect(() => rememberViewShape(page.id, view.type), [page.id, view.type]);
  const activeFilterCount = filterCount(effectiveFilterGroup(view));
  // In a window, "select all" may hold records not loaded: as id and version.
  const selectionRows = data.rowsPaged
    ? (() => {
        const byId = new Map(data.rows.map((r) => [r.id, r]));
        return [...selection].map(([rid, version]) => byId.get(rid) ?? ({ id: rid, version, cells: {} } as Row));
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
    void updateView(toggleFrozen(view, id, shownFields.map((f) => f.id), orderedFields.map((f) => f.id)));
  }
  // "Add filter" in a column header's menu (#1793): the toolbar's filters
  // (the sheet on phones) with a new condition on the column; the full
  // editor for nested groups and where there is no toolbar.
  function addFilter(id: string) {
    setFilterStart(id);
    if (compact || hasNestedFilterGroups(effectiveFilterGroup(view))) return setFilterOpen(true);
    if (phoneBar || phoneEmbed) return setPhoneSheet("filter");
    setToolsOpen(true);
    setFilterChipOpen(true);
  }
  function closeFilters() {
    setFilterStart(undefined);
    setFilterOpen(false);
  }
  // "Fit width to content" (#796): measured in the rows on screen, saved
  // like a drag.
  async function fitColumns(ids: string[]) {
    const { measureColumn } = await import("./column-header-menu");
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
  // "Erledigte in den Papierkorb" / "Alle wieder öffnen" of a checklist (#1050): after
  // asking, in batches of rows.bulk online (the workspace offers "Undo"; the
  // deleted records go to the trash), one record change each offline – those
  // wait in the offline queue (lib/checklist-view.ts checklistBulkCommands).
  async function checklistBulk(kind: ChecklistBulk, list: Row[]) {
    const rule = checklistRuleNow;
    if (!rule || !list.length) return;
    const n = list.length;
    const asked =
      kind === "delete"
        ? await confirmDanger(
            n === 1 ? t("Den erledigten Eintrag in den Papierkorb legen?", "Move the completed record to the trash?") : t(`${n} erledigte Einträge in den Papierkorb legen?`, `Move ${n} completed records to the trash?`),
            t("In den Papierkorb", "Move to trash"),
          )
        : await confirmAsk(
            n === 1 ? t("Den erledigten Eintrag wieder öffnen?", "Mark the completed record as open?") : t(`${n} erledigte Einträge wieder öffnen?`, `Mark ${n} completed records as open?`),
            t("Wieder öffnen", "Mark as open"),
          );
    if (!asked) return;
    const online = typeof navigator === "undefined" || navigator.onLine !== false;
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
  // The open record's last words belong to its copy, and move with it.
  const saveOpenRecord = async (rowIds: string[]) => {
    if (rowId && rowIds.includes(rowId)) await flushOpenDocuments().catch(() => {});
  };
  // Several records go to the trash after asking; for one "Rückgängig" does.
  const mayTrash = async (n: number) =>
    n < 2 || (await confirmDanger(t(`${n} Einträge in den Papierkorb legen?`, `Move ${n} records to the trash?`), t("In den Papierkorb", "Move to trash")));
  // Duplicate or delete the records of a record's menu.
  async function recordsAction(rowIds: string[], operation: "duplicate" | "delete") {
    const list = chosenRecords(rowIds, data.rows, data.rowsPaged ? selection : null);
    // All or nothing on the server, up to ROWS_BULK_MAX records (#675).
    if (list.length > ROWS_BULK_MAX) return onError(t(`Höchstens ${ROWS_BULK_MAX} Einträge auf einmal.`, `At most ${ROWS_BULK_MAX} records at a time.`));
    if (operation === "delete" && !(await mayTrash(list.length))) return;
    const since = toastSerial();
    if (operation === "delete") setSelection(new Map());
    else await saveOpenRecord(rowIds);
    const result = await act({ action: "rows.bulk", operation, rows: list });
    if (result) {
      setSelection(new Map());
      const [copy] = (result as { ids?: string[] }).ids || [];
      // From the open record its copy is not to be seen.
      if (operation === "duplicate" && copy && list.length === 1 && list[0].id === rowId)
        showToast({ text: t("1 Eintrag dupliziert.", "1 record duplicated."), action: { label: t("Öffnen", "Open"), run: () => setRowId(copy) } });
      // The workspace offers "Rückgängig" for the deletion itself.
      if ((list.length > 1 || operation === "delete") && !undoShownSince(since))
        showToast({
          text:
            operation === "delete"
              ? list.length === 1
                ? t("1 Eintrag in den Papierkorb gelegt.", "1 record moved to the trash.")
                : t(`${list.length} Einträge in den Papierkorb gelegt.`, `${list.length} records moved to the trash.`)
              : t(`${list.length} Einträge dupliziert.`, `${list.length} records duplicated.`),
        });
    }
  }
  // "Als Untereintrag duplizieren" (#1939): the copy sits below its original
  // and opens right away, to change what differs.
  async function duplicateBelow(rowId: string) {
    const row = data.rows.find((r) => r.id === rowId);
    if (!row) return;
    await saveOpenRecord([rowId]);
    const result = (await act({ action: "rows.bulk", operation: "duplicate", asSubRecord: true, rows: [{ id: row.id, version: row.version }] })) as { ids?: string[] } | null;
    if (result?.ids?.[0]) setRowId(result.ids[0]);
  }
  async function bulkAction(operation: "update" | "duplicate" | "delete") {
    if (tooManyRows) return onError(t(`Höchstens ${ROWS_BULK_MAX} Einträge auf einmal.`, `At most ${ROWS_BULK_MAX} records at a time.`));
    if (operation === "delete" && !(await mayTrash(selectionRows.length))) return;
    setBulkBusy(true);
    const since = toastSerial();
    const result = await act({
      action: "rows.bulk",
      operation,
      rows: selectionRows.map((r) => ({
        id: r.id,
        version: selection.get(r.id),
      })),
      ...(operation === "update" ? { cells: { [bulkField]: bulkValue } } : {}),
    });
    setBulkBusy(false);
    if (result) {
      setSelection(new Map());
      setBulk(false);
      if (!undoShownSince(since))
        showToast({
          text:
            operation === "update"
              ? selectionRows.length === 1 ? t("1 Eintrag aktualisiert.", "1 record updated.") : t(`${selectionRows.length} Einträge aktualisiert. Vorheriger Stand im Versionsverlauf gesichert.`, `${selectionRows.length} records updated. The previous state was saved in the version history.`)
              : operation === "duplicate"
                ? selectionRows.length === 1 ? t("1 Eintrag dupliziert.", "1 record duplicated.") : t(`${selectionRows.length} Einträge dupliziert. Vorheriger Stand im Versionsverlauf gesichert.`, `${selectionRows.length} records duplicated. The previous state was saved in the version history.`)
                : selectionRows.length === 1 ? t("1 Eintrag in den Papierkorb gelegt.", "1 record moved to the trash.") : t(`${selectionRows.length} Einträge in den Papierkorb gelegt.`, `${selectionRows.length} records moved to the trash.`),
        });
    }
  }
  useEffect(() => {
    setRowLimit(ROW_STEP);
    setGroupLimits({});
  }, [viewId, appliedQuery]);
  // Databases on phones (#992, components/database-phone.tsx): a table view
  // of the database opened as the page shows its records as cards, unless
  // "Tabelle" was chosen for it on this device. Desktop: never.
  const [phoneTables, setPhoneTable] = usePhoneTables();
  const phoneBar = phoneLayout && routeNavigation && !compact && !record;
  // Inside a page or record on a phone (#2063): the view tabs and the tools
  // on one row (components/database-phone-embed.tsx).
  const narrow = useMedia(SHEET_MEDIA);
  const phoneEmbed = narrow && !routeNavigation && !rememberView && !compact && !record;
  useCurrentTab(boardRef, phoneEmbed, view.id);
  // The compact tools (#1605) belong to every view of that page.
  const phoneTableView = phoneBar && view.type === "table";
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
  const personalDirty = useRef(false),
    personalTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const storedPersonal = JSON.stringify(data.personalFilters || {});
  useEffect(() => {
    if (personalDirty.current) return;
    const stored = JSON.parse(storedPersonal) as Record<string, FilterGroup>;
    setPersonalMap((current) => {
      const mine = Object.fromEntries(Object.entries(current).flatMap(([id, g]) => (hasPersonalFilters(readyPersonal(g)) ? [[id, readyPersonal(g)]] : [])));
      return JSON.stringify(mine) === JSON.stringify(stored) ? current : stored;
    });
  }, [storedPersonal]);
  const personalOn = !viewEditable && !!personalTarget;
  const personal = personalOn ? personalMap[view.id] || EMPTY_PERSONAL : undefined;
  const personalApplied = useMemo(() => (personal ? readyPersonal(personal) : undefined), [personal]);
  const filterNow = useFilterClock(
    hasRelativeFilters(effectiveFilterGroup(view)) ||
      (!!personalApplied && hasRelativeFilters(personalApplied)) ||
      hasClockFormulas(fields, data.relatedSchemas),
  );
  function changePersonal(next: FilterGroup) {
    if (!personalTarget) return;
    const viewId = view.id;
    setPersonalMap((current) => ({ ...current, [viewId]: next }));
    personalDirty.current = true;
    if (personalTimer.current) clearTimeout(personalTimer.current);
    personalTimer.current = setTimeout(() => {
      personalTimer.current = null;
      const ready = readyPersonal(next);
      void api("/api/command", {
        action: "view.personalFilters",
        ...personalTarget,
        viewId,
        filters: hasPersonalFilters(ready) ? ready : null,
      })
        .catch((error) => onError(error instanceof Error ? error.message : String(error)))
        .finally(() => {
          if (!personalTimer.current) personalDirty.current = false;
        });
    }, 400);
  }
  const [personalAdvanced, setPersonalAdvanced] = useState<number | null | false>(false);
  const [quietPanel, setQuietPanel] = useState<"filter" | "sort" | null>(null);
  // Filter, sort and search as plain icons beside the tabs (#1347).
  const quiet = !viewEditable;
  // The theme's switch viewTools "icons" (docs/specs/themes.md): for those
  // who may change the view too, the tools beside the tabs; the row of
  // filter, sort and group chips opens from the funnel and stays while the
  // view filters, sorts or groups.
  const iconTools = useUiSwitches().viewTools === "icons" && !quiet;
  const [toolsOpen, setToolsOpen] = useState(false);
  const viewShaped = (view.filters?.length ?? 0) > 0 || (view.filterGroup?.rules.length ?? 0) > 0 || (view.sorts?.length ?? 0) > 0 || !!view.groupBy;
  const personalActive = hasPersonalFilters(personalApplied);
  const pageKey = JSON.stringify([view.id, appliedQuery, view.filters, view.filterGroup, personalApplied, view.sorts, view.tree, pageSize]);
  const pageIndex = pageState.key === pageKey ? pageState.page : 0;
  const goToPage = (next: number) => setPageState({ key: pageKey, page: Math.max(0, next) });
  // A large database (#383): the table and list views show windows loaded
  // from the server; the other views (and grouped ones) every record
  // (components/row-window.ts).
  // At midnight a view with relative or moving dates loads its records of
  // the new day.
  const viewDay = relativeDays(effectiveFilterGroup(view), new Date(filterNow));
  const viewSpec = useMemo(() => windowSpec(view) + viewDay, [view, viewDay]);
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
    count: data.rowsPaged?.total,
    rowId,
    onRows,
    page: pageSize ? { offset: pageIndex * pageSize, size: pageSize } : null,
    footer: view.type === "table",
  });
  // The view itself, not its placeholder (or with what went wrong below it).
  const drawn = paging.ready || paging.stale || paging.failed !== null;
  // Drawn in steps of ROW_STEP; a window is drawn whole (the next one
  // loads on scrolling), a page too.
  const rowLimit = paging.window || pageSize ? Number.MAX_SAFE_INTEGER : rowSteps;
  const sprints = data.database.settings?.sprints;
  const { view: recordsView, query: recordsQuery, searchIn: recordsIn } = useKeptView(paging.ready, view, appliedQuery, searchField);
  // What the records shown were found by. Picked among those of the search or
  // filter before, a record is not picked any more once the new ones are there,
  // nor once there are none because they did not come.
  const foundBy = JSON.stringify([view.id, recordsQuery, recordsIn, effectiveFilterGroup(recordsView), paging.ready || paging.stale]);
  const foundByNow = useRef(foundBy);
  foundByNow.current = foundBy;
  useEffect(() => setSelection(new Map()), [foundBy]);
  const shown = useMemo(
    () =>
      !paging.ready && !paging.stale ? [] : queryRows(
        data.rows,
        fields,
        // A window comes filtered from the server, which knows only the
        // view's own filters: personal ones are not offered there.
        resolveThisRecord(paging.window ? recordsView : withPersonalFilters(recordsView, personalApplied), fields, data.thisRecord),
        recordsQuery,
        related,
        data.relatedSchemas,
        new Date(filterNow),
        { members, sprints, me: userId, ...(recordsIn ? { searchIn: recordsIn } : {}) },
        queryCache,
      ),
    // Not the whole of `data`: some callers build it anew on every render.
    [data.rows, data.relatedSchemas, data.thisRecord, sprints, fields, recordsView, personalApplied, recordsQuery, recordsIn, filterNow, members, related, queryCache, paging.ready, paging.stale, paging.window, userId],
  );
  // How many records the view shows: all of them, also beyond the window.
  const shownCount = paging.window && paging.total !== null ? paging.total : shown.length;
  // What a search or a filter leaves is said once it rests (on phones the
  // search sheet shows and says it).
  const narrowed = JSON.stringify([appliedQuery.trim(), appliedQuery.trim() && searchField, view.filters, view.filterGroup, personalApplied]);
  const toldNarrowed = useRef({ view: view.id, narrowed });
  useEffect(() => {
    const told = toldNarrowed.current;
    if (told.view !== view.id) return void (toldNarrowed.current = { view: view.id, narrowed });
    if (told.narrowed === narrowed || !paging.ready || paging.busy) return;
    const timer = setTimeout(() => {
      toldNarrowed.current = { view: view.id, narrowed };
      if (!phoneBar) announce(shownCount === 0 ? t("Keine Einträge", "No records") : shownCount === 1 ? t("1 Eintrag", "1 record") : t(`${shownCount} Einträge`, `${shownCount} records`), boardRef.current);
    }, 400);
    return () => clearTimeout(timer);
  }, [view.id, narrowed, shownCount, paging.ready, paging.busy, phoneBar, t]);
  // A long table draws only the rows near the visible part (#1417,
  // components/virtual-rows.tsx); shorter ones and the other views draw in
  // steps. Decided when the view, its filters or the search change: a record
  // coming in meanwhile must not draw the table anew under an open editor.
  const long = view.type === "table" && !phoneCards && (pageSize ? Math.min(pageSize, shownCount) : shownCount) >= VIRTUAL_MIN;
  const longFor = JSON.stringify([view.id, view.type, view.groupBy, view.subGroupBy, view.filters, view.pageSize, phoneCards, appliedQuery, personalApplied]);
  const longNow = useRef({ key: "", long: false });
  // (While a changed filter loads its records: as it was.)
  if (!paging.ready) longNow.current.key = "";
  else if (longNow.current.key !== longFor) longNow.current = { key: shownCount ? longFor : "", long };
  // Far more at once (an import, a search cleared whose result arrives later).
  else if (long && !editingCell && shownCount >= VIRTUAL_MIN + ROW_STEP) longNow.current.long = true;
  const virtual = longNow.current.long;
  // A window of a large database: the records it has not loaded yet,
  // loaded as the drawn rows near them.
  const unloaded = paging.window && !pageSize ? Math.max(0, shownCount - data.rows.length) : 0;
  const loadUntil = paging.loadMore;
  // The page shown (#1173): kept inside the pages there are (records went
  // away); a window holds exactly its page, else it is cut from the rest.
  const pageNow = pageSize ? clampPage(pageIndex, shownCount, pageSize) : 0;
  useEffect(() => {
    if (pageSize && pageNow !== pageIndex && paging.ready) setPageState({ key: pageKey, page: pageNow });
  }, [pageSize, pageNow, pageIndex, pageKey, paging.ready]);
  function onPage<T>(list: T[]): T[] {
    return !pageSize || paging.window ? list : list.slice(pageNow * pageSize, (pageNow + 1) * pageSize);
  }
  // Another page: its first rows in view (the footer sticks to the bottom).
  function turnPage(next: number) {
    goToPage(next);
    const table = boardRef.current?.querySelector("table.configurable-table");
    if (table && table.getBoundingClientRect().top < 0) table.scrollIntoView({ block: "start" });
  }
  // (Outside a large database's window: loaded on its own.)
  const selected = data.rows.find((r) => r.id === rowId) ?? paging.extra ?? undefined;
  const rowIdNow = useRef(rowId);
  rowIdNow.current = rowId;
  // Records whose creation the server has not answered yet (#608, createRow):
  // "template" while a record template fills them in there.
  const [creatingRows, setCreatingRows] = useState<Map<string, "blank" | "template">>(() => new Map());
  const selectedCreating = selected ? creatingRows.get(selected.id) : undefined;
  // A record just made that the view's filter or the search leaves out is
  // not simply gone: said once it is stored and its dialog is closed.
  const justCreated = useRef<string | null>(null);
  useEffect(() => {
    const made = justCreated.current;
    if (!made || rowId === made || creatingRows.has(made)) return;
    const stored = data.rows.some((r) => r.id === made);
    if (!stored) return;
    justCreated.current = null;
    if (paging.window || shown.some((r) => r.id === made)) return;
    showToast({
      text: t("Der neue Eintrag passt nicht zum Filter oder zur Suche und steht deshalb nicht in dieser Ansicht.", "The new record does not match the filter or the search, so this view does not show it."),
      duration: 10_000,
      action: { label: t("Öffnen", "Open"), run: () => setRowId(made) },
    });
  }, [rowId, creatingRows, data.rows, shown, paging.window, t]);
  // While a record is docked: ↑/↓ open the one before or after it in the
  // view's order (as shown), and its row, card or bar is marked.
  const dockedId = docked && selected ? selected.id : null;
  const openRow = useRef(setRowId);
  openRow.current = setRowId;
  useEffect(() => {
    if (!dockedId) return;
    const key = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const target = e.target as Element | null;
      if (target?.closest?.("input, textarea, select, [contenteditable=true], [role=listbox], [role=menu], .modal") || document.querySelector('[aria-modal="true"]')) return;
      const root = boardRef.current;
      // A long table draws only a part of its rows (#1417).
      const ids = virtualKeys(root) ?? [...(root?.querySelectorAll<HTMLElement>("[data-row-id]") || [])].map((el) => el.dataset.rowId || "");
      const next = neighbourRecord(ids, dockedId, e.key === "ArrowDown" ? 1 : -1);
      if (!next) return;
      e.preventDefault();
      openRow.current(next);
      revealRow(root, next);
      root?.querySelector(`[data-row-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [dockedId]);
  useEffect(() => {
    const root = boardRef.current;
    if (!root) return;
    for (const el of root.querySelectorAll<HTMLElement>("[data-docked]")) if (el.dataset.rowId !== dockedId) delete el.dataset.docked;
    if (dockedId) for (const el of root.querySelectorAll<HTMLElement>(`[data-row-id="${CSS.escape(dockedId)}"]`)) el.dataset.docked = "";
  });
  // A related record on top of another view (#192): it closes with its
  // dialog (or once it is gone: deleted, moved, turned into a page).
  const recordGone = !!record && !selected;
  const recordRef = useRef(record);
  recordRef.current = record;
  useEffect(() => {
    if (recordGone) recordRef.current?.onClose();
  }, [recordGone]);
  // Records of other databases from relation cells open on top (#192).
  const relatedRecord = useRelatedRecord();
  const selectedEditable = editable && selected?.role !== "viewer";
  // Open for reading: the text without editing, handles or block menus.
  const readingRecord = !!selected && selectedEditable && rowReading(selected);
  const toggleReadingRef = useRef<() => void>(() => {});
  toggleReadingRef.current = () => {
    if (selected && selectedEditable) toggleRecordReading(selected);
  };
  useEffect(() => {
    if (!selected) return;
    // ⌘⌥E as for pages; caught before the page's own shortcut.
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.code === "KeyE") {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleReadingRef.current();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [selected]);
  // The open record for the workspace (#231): its breadcrumb and, as a
  // page, the page around it. Before painting, so the database's title
  // never flashes above a record page.
  // The title as text, formatted like the table's first column (#529): a
  // date title "23.11.2026", a number with its unit, a formula's result.
  function computedTitleText(row: Row) {
    return titleDisplayText(fields[0], computedCells(row, fields, related, data.relatedSchemas)[fields[0].id], labelContext);
  }
  const recordTitleText = (row: Row) => titleTextOf(row, fields, labelContext, data.relatedSchemas);
  // A property as one line of text (timeline labels): people by name,
  // related records by title, as the cards show them.
  const labelContext = useMemo(
    () => ({ fields, members, related, schemas: { ...data.relatedSchemas, [page.id]: fields }, sprints, files: data.files, t }),
    [fields, members, related, data.relatedSchemas, page.id, sprints, data.files, t],
  );
  const valueText = (row: Row, f: Field) => cellLabel(f, row.cells[f.id], labelContext);
  // A title of another type than text (#529) reads as in the table.
  const recordTitle = selected ? recordTitleText(selected) || t("Ohne Titel", "Untitled") : "";
  // The open record for screen readers, however it is shown.
  const recordName = selected ? t(`Eintrag „${recordTitle}“`, `Record “${recordTitle}”`) : t("Eintrag", "Record");
  const reportRecord = useRef(onRecordView);
  reportRecord.current = onRecordView;
  useLayoutEffect(() => {
    reportRecord.current?.(selected && !record ? { rowId: selected.id, title: recordTitle, icon: selected.icon || "", full: pageRecord } : null);
  }, [selected?.id, selected?.icon, recordTitle, pageRecord, record]);
  useLayoutEffect(() => () => reportRecord.current?.(null), []);
  // A record page starts at its top; back on the database, the view is
  // where it was.
  const viewScroll = useRef(0);
  useLayoutEffect(() => {
    const scroller = boardRef.current?.closest<HTMLElement>(".main-scroll");
    if (!scroller) return;
    if (pageRecord) {
      scroller.scrollTop = 0;
      return;
    }
    const top = viewScroll.current;
    if (top) scroller.scrollTop = top;
    const keep = () => void (viewScroll.current = scroller.scrollTop);
    scroller.addEventListener("scroll", keep, { passive: true });
    return () => scroller.removeEventListener("scroll", keep);
  }, [pageRecord, selected?.id]);
  // The row or card a record was opened from (not its handle for moving).
  function recordOpener() {
    const row = lastOpened.current && boardRef.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(lastOpened.current)}"]`);
    return row ? (row.querySelector<HTMLElement>(".row-title-link, .card-opener") ?? row.querySelector<HTMLElement>("button:not(.row-order-handle)")) : null;
  }
  // The record page takes the view's place: it has the focus the view's row
  // lost (unless its title took it), and the row has it again afterwards.
  const recordPage = useRef<HTMLElement>(null);
  const pageOpen = useRef(pageRecord);
  useEffect(() => {
    const was = pageOpen.current;
    pageOpen.current = pageRecord;
    if (pageRecord && !was && lostFor(recordPage.current)) recordPage.current?.focus({ preventScroll: true });
    else if (was && !selected) focusSoon(recordOpener, document.body);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the page opens, closes or shows another record, not with every change of the record
  }, [pageRecord, selected?.id]);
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
  // What a record's menu does (components/record-menu.tsx), wherever it opens.
  const recordMenuActions = (row: Row): RecordMenuActions => {
    const name = recordTitleText(row);
    const title = name || t("Ohne Titel", "Untitled");
    const writes = rowEditable(row) && !page.locked;
    const creates = editable && !page.locked;
    return {
      duplicate: creates ? () => void recordsAction([row.id], "duplicate") : undefined,
      duplicateBelow: creates && subtaskParent && !lockedFields.has(subtaskParent.id) ? () => void duplicateBelow(row.id) : undefined,
      remind: () => openPageReminder({ pageId: page.id, rowId: row.id, title: name }),
      move: writes ? () => setTransfer({ rowIds: [row.id], mode: "move" }) : undefined,
      copy: () => setTransfer({ rowIds: [row.id], mode: "copy" }),
      exports: { pageId: page.id, rowId: row.id, title: name || t("Eintrag", "Record"), onError },
      qr: () => setRecordQr({ id: row.id, title }),
      applyTemplate: writes && data.rowTemplates?.length ? () => setApplyTo(row.id) : undefined,
      toPage: writes ? () => setToPage(row.id) : undefined,
      unschedule: unschedulable(row.id) || undefined,
      remove: writes ? () => void recordsAction([row.id], "delete") : undefined,
    };
  };
  // The open record: what needs it open comes on top; while reading nothing
  // changes it (#1837), back to editing first.
  const openRecordMenu = (row: Row, printRoot: string): RecordMenuActions => {
    const actions = recordMenuActions(row);
    const reading = rowReading(row);
    return {
      ...actions,
      ...(reading ? { move: undefined, applyTemplate: undefined, unschedule: undefined } : {}),
      exports: { ...actions.exports!, printRoot: () => document.querySelector<HTMLElement>(printRoot) },
      suggestTitle:
        rowEditable(row) && aiTitles.availability === "ok" && fields[0] && titleMode(fields[0]) === "text" && !fieldLocked(row, fields[0])
          ? () => setTitleSuggest(row.id)
          : undefined,
      access: canManageAccess(row) ? { on: accessOpen, run: () => toggleRecordPanel("access") } : undefined,
      layout: editable && allowFieldChanges ? { on: layoutOpen, run: () => toggleRecordPanel("layout") } : undefined,
      remove:
        actions.remove && !reading
          ? () => {
              // Gone at once; "Rückgängig" in the toast brings it back.
              dropRecord();
              void act({ action: "row.delete", rowId: row.id });
            }
          : undefined,
    };
  };
  // A right click, on one record or on several selected ones.
  const contextMenuActions = (rowIds: string[]): RecordMenuActions => {
    const row = rowIds.length === 1 && data.rows.find((r) => r.id === rowIds[0]);
    if (row) return { ...recordMenuActions(row), open: (mode) => openRecordAs(row.id, mode), opensOneWay: phoneLayout };
    const all = editable && writableIds(rowIds);
    return {
      count: rowIds.length,
      duplicate: editable ? () => void recordsAction(rowIds, "duplicate") : undefined,
      move: all ? () => setTransfer({ rowIds, mode: "move" }) : undefined,
      copy: () => setTransfer({ rowIds, mode: "copy" }),
      qr: () => setQrLabels({ rowIds }),
      remove: all ? () => void recordsAction(rowIds, "delete") : undefined,
    };
  };
  const toggleRecordPanel = (panel: "access" | "layout") => {
    setAccessOpen((open) => panel === "access" && !open);
    setLayoutOpen((open) => panel === "layout" && !open);
  };
  // The record's header: the rarer actions wait in its menu.
  const recordActions = (row: Row) => {
    const starred = favoriteRows.some((f) => f.rowId === row.id);
    const access = row.access || "inherit";
    const AccessIcon = access === "private" ? LockSimple : LockSimpleOpen;
    const backLabel = t(`Zurück zur Ansicht „${t(recordOpenLabels[viewRecordMode])}“`, `Back to “${t(recordOpenLabels[viewRecordMode])}”`);
    // The record as a page of its own (#231): a real link, so it also
    // opens in a new tab or window.
    const pageHash = pageLocationHash({ pageId: page.id, rowId: row.id, full: true });
    return (
      <>
        {stepPosition && stepPosition.total > 1 && (
          <>
            <RecordPager
              onPrevious={stepPrevious}
              onNext={stepNext}
              also={docked ? () => boardRef.current : undefined}
            />
            <span className="modal-heading-divider" aria-hidden="true" />
          </>
        )}
        {pageRecord ? (
          openMode !== "full" && (
            <button
              type="button"
              className="icon-button record-page-toggle active"
              aria-label={backLabel}
              title={backLabel}
              // Back to the dialog it came from, or to a new one.
              onClick={() => leaveTo(pageLocationHash({ pageId: page.id, rowId: row.id }))}
            >
              <ArrowsIn size={17} />
            </button>
          )
        ) : (
          <a
            className="icon-button record-page-toggle"
            href={pageHash}
            aria-label={t("Als Seite öffnen", "Open as page")}
            title={t("Als Seite öffnen", "Open as page")}
            onClick={(e) => {
              if (!plainClick(e)) return;
              e.preventDefault();
              if (record) return record.onOpenInDatabase(true);
              if (!routeNavigation) setLocalRowId(null);
              location.hash = pageHash;
            }}
          >
            <ArrowsOut size={17} />
          </a>
        )}
        {/* In the middle (#859): "Daneben öffnen" moves it beside the view. */}
        {recordMode === "center" && !record && !pageRecord && (
          <button
            type="button"
            className="icon-button record-open-beside"
            aria-label={t("Daneben öffnen", "Open beside")}
            title={t("Daneben öffnen", "Open beside")}
            onClick={() => setRowId(row.id, undefined, undefined, "side")}
          >
            <SidebarSimple size={17} />
          </button>
        )}
        <span className="modal-heading-divider" aria-hidden="true" />
        {editable && row.role !== "viewer" && (
          <button
            type="button"
            className={`icon-button read-mode-toggle${rowReading(row) ? " active" : ""}`}
            aria-label={rowReading(row) ? t("Bearbeiten", "Edit") : t("Lesemodus", "Reading mode")}
            title={(rowReading(row) ? t("Bearbeiten", "Edit") : t("Lesemodus", "Reading mode")) + keyHints.suffix("Mod+Alt+E")}
            onClick={() => toggleRecordReading(row)}
          >
            {rowReading(row) ? <PencilSimple size={17} /> : <BookOpen size={17} />}
          </button>
        )}
        <button
          type="button"
          className={`icon-button record-star${starred ? " active" : ""}`}
          aria-label={starred ? t("Aus Favoriten entfernen", "Remove from favourites") : t("Zu Favoriten", "Add to favourites")}
          title={starred ? t("Aus Favoriten entfernen", "Remove from favourites") : t("Zu Favoriten", "Add to favourites")}
          onClick={() =>
            act({ action: "favorite.row", rowId: row.id, value: !starred })
          }
        >
          <Star size={17} weight={starred ? "fill" : "regular"} />
        </button>
        <CopyButton
          className="icon-button"
          label={t("Link kopieren", "Copy link")}
          icon={<LinkIcon size={17} />}
          value={() => `${location.origin}${location.pathname}${pageLocationHash({ pageId: page.id, rowId: row.id, full: pageRecord })}`}
        />
        {editable && row.role !== "viewer" && (
          // Share this record alone (#231); the database's Share stays with the database.
          <button
            type="button"
            className={pageRecord ? "button compact share-button record-share-button" : "icon-button record-share-button"}
            aria-label={t("Eintrag teilen", "Share record")}
            title={t("Eintrag teilen", "Share record")}
            onClick={() => setShareRecord({ id: row.id, title: recordTitleText(row) || t("Ohne Titel", "Untitled") })}
          >
            <ShareNetwork size={pageRecord ? 15 : 17} />
            {pageRecord && t("Teilen", "Share")}
          </button>
        )}
        {aiSummarize !== "hidden" && (
          <button
            type="button"
            className="icon-button"
            aria-disabled={aiSummarize === "blocked" || undefined}
            aria-label={t("Mit KI zusammenfassen", "Summarise with AI")}
            title={aiSummarize === "blocked" ? aiBlockedHint : t("Mit KI zusammenfassen", "Summarise with AI")}
            onClick={() => {
              if (aiSummarize !== "ok") return;
              setAiSummary({ pageId: page.id, rowId: row.id, title: recordTitleText(row) || t("Eintrag", "Record"), kind: "record" });
            }}
          >
            <Sparkle size={17} />
          </button>
        )}
        <RecordMoreMenu
          actions={{
            ...openRecordMenu(row, pageRecord ? ".record-page .row-detail" : ".modal .row-detail"),
            fullWidth:
              recordMode === "full"
                ? {
                    on: recordFullWidth,
                    run: toggleRecordWide,
                    disabled: allWide,
                    title: allWide ? t("Volle Breite – deine Einstellung „Seiten in voller Breite anzeigen“ ist an", "Full width – your setting “Show pages at full width” is on") : undefined,
                  }
                : undefined,
          }}
        />
        {/* Only where it is restricted: that has to be seen. */}
        {canManageAccess(row) && access !== "inherit" && (
          <button
            type="button"
            className="icon-button record-access-button restricted"
            aria-expanded={accessOpen}
            aria-label={t(`${rowAccessSummary(row, t)} · Rechte des Eintrags`, `${rowAccessSummary(row, t)} · record permissions`)}
            title={t(`${rowAccessSummary(row, t)} · Rechte des Eintrags`, `${rowAccessSummary(row, t)} · record permissions`)}
            onClick={() => toggleRecordPanel("access")}
          >
            <AccessIcon size={17} />
            <span>{access === "private" ? t("Privat", "Private") : t("Nur lesen", "Read only")}</span>
          </button>
        )}
      </>
    );
  };
  // The full-screen record on phones (#992): a compact top bar – ✕, "2 von
  // 7" with the arrows as one pill, and ⋯ with everything else as a sheet.
  const [phoneArrange, setPhoneArrange] = useState(false);
  const phoneRecordBar = (row: Row) => {
    const starred = favoriteRows.some((f) => f.rowId === row.id);
    const title = recordTitleText(row) || t("Ohne Titel", "Untitled");
    const changes = editable && row.role !== "viewer";
    const quick: SheetAction[] = [
      {
        id: "favorite",
        icon: <Star size={22} weight={starred ? "fill" : "regular"} className={starred ? "starred" : undefined} />,
        label: starred ? t("Aus Favoriten entfernen", "Remove from favourites") : t("Zu Favoriten", "Add to favourites"),
        run: () => void act({ action: "favorite.row", rowId: row.id, value: !starred }),
      },
      {
        id: "link",
        icon: <LinkIcon size={22} />,
        label: t("Link kopieren", "Copy link"),
        run: async () => {
          if (await copyOrShow(`${location.origin}${location.pathname}${pageLocationHash({ pageId: page.id, rowId: row.id })}`)) showToast({ text: t("Link kopiert", "Link copied") });
        },
      },
      ...(changes
        ? [{ id: "share", icon: <ShareNetwork size={22} />, label: t("Teilen", "Share"), run: () => setShareRecord({ id: row.id, title }) }]
        : []),
    ];
    const reading = rowReading(row);
    const actions: RecordMenuActions = {
      ...openRecordMenu(row, ".modal .row-detail"),
      reading: changes ? { on: reading, run: () => toggleRecordReading(row) } : undefined,
      summarize: aiSummarize !== "hidden" ? { disabled: aiSummarize !== "ok", run: () => setAiSummary({ pageId: page.id, rowId: row.id, title, kind: "record" }) } : undefined,
      // Icon and cover not while reading (#1836).
      icon: changes && !reading ? { set: !!row.icon, run: () => setRowIconPicker(true) } : undefined,
      cover: changes && !reading ? { set: !!row.cover, run: () => setRowCoverPicker(true) } : undefined,
      arrange: changes && allowFieldChanges ? { on: phoneArrange, run: () => setPhoneArrange((v) => !v) } : undefined,
    };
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
        <PhoneRecordMenu title={title} quick={quick} actions={actions} />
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
              !requiredIn(f, selected.cells, fields) &&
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
  // A date's reminder has a row only once set or added from the date's panel
  // (#2080); where the date has no panel (read only), the row stays the way
  // to one's own reminder.
  const hasReminder = (row: Row, field: Field) => !!data.reminders?.some((x) => x.rowId === row.id && x.fieldId === field.id);
  const reminderRow = (row: Row, field: Field) =>
    hasReminder(row, field) ||
    (validDateValue(row.cells[field.id]) && (!rowEditable(row) || fieldLocked(row, field) || (addedExtras?.rowId === row.id && !!addedExtras.reminders?.includes(field.id))));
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
  // (components/use-workspace-signals.ts). Ask once at once; only a record
  // still missing then is gone.
  const [rowAskedFor, setRowAskedFor] = useState<string | null>(null);
  const rowAsking = useRef<string | null>(null);
  useEffect(() => {
    if (!rowId || selected) return;
    if (rowAsking.current !== rowId) {
      rowAsking.current = rowId;
      void onRefresh()
        .catch(() => {})
        .finally(() => setRowAskedFor(rowId));
      return;
    }
    if (rowAskedFor === rowId)
      onError(t("Dieser Eintrag ist nicht mehr verfügbar.", "This record is no longer available."));
  }, [rowId, selected, rowAskedFor, onError, onRefresh]);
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
  function columnClass(g: { value: unknown; missing?: boolean; label: string }) {
    if (!tintColumns || g.missing) return "";
    const color = columnTint(groupField, g.value === null ? null : g.label, (name) => tagByName(tagOptions.tags, name).color);
    return color ? ` column-tinted opt-${color}` : "";
  }
  const clock = useClockVersion();
  const allGroups = useMemo(
    () => databaseGroups(shown, groupField, related, members, undefined, labelContext),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `clock`: dates and times in the groups' names
    [shown, groupField, related, members, labelContext, clock],
  );
  const groups = useMemo(() => configuredGroups(allGroups, view), [allGroups, view]);
  const grouped = !!groupField && ["table", "list", "gallery"].includes(view.type);
  const groupSettings = view.groupSettings || {
    hideEmpty: view.type !== "board",
    sort: "manual" as const,
    collapsed: [],
  };
  const collapsed = (key: string) =>
    !viewEditable &&
    readerCollapsed[JSON.stringify([view.id, view.groupBy, key])] !== undefined
      ? readerCollapsed[JSON.stringify([view.id, view.groupBy, key])]
      : groupSettings.collapsed.includes(key);
  const subField =
    grouped || view.type === "board"
      ? subgroupingField(fields, view, groupField)
      : undefined;
  const lanes = useMemo(
    () =>
      view.type === "board" && subField
        ? databaseGroups(shown, subField, related, members, undefined, labelContext).filter((lane) => lane.rows.length)
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `clock`: as above
    [view.type, shown, subField, related, members, labelContext, clock],
  );
  // Plain boards (no swimlanes) drag cards with pointer events.
  const plainBoard = view.type === "board" && !lanes;
  // A board's "Ohne Gruppe" without cards stays out of the way (design
  // review); it shows while a card is dragged or lifted, to drop it there
  // (app/globals.css).
  const ungroupedEmpty = (g: DatabaseGroup) =>
    g.value === null && !g.missing && !g.rows.length && groups.length > 1
      ? " ungrouped-empty"
      : "";
  const subgroups = useMemo(
    () => new Map<string, DatabaseGroup[]>(subField ? groups.map((g) => [g.key, databaseSubgroups(g, subField, related, members, labelContext)]) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `clock`: as above
    [groups, subField, related, members, labelContext, clock],
  );
  const subCollapsed = (group: string, subgroup: string) =>
    collapsed(subgroupCollapseKey(group, subgroup));
  // A view's menu: at the pointer, on phones as a sheet. A finger held on
  // a tab opens it too (touch screens send no right-click).
  const openViewMenu = (id: string, at: { x: number; y: number }) => viewEditable && setViewMenu({ ...at, id, sheet: phoneLayout });
  const pressTab = useLongPress(openViewMenu);
  const [phoneSheet, setPhoneSheet] = useState<PhoneSheet>(null);
  // ⌘F / Ctrl+F in a database opened as a page (#1171): its search field
  // (on a phone's table its search sheet) instead of the find on the page –
  // which the same keys reach from the field itself, or with a record open.
  // The workspace's own shortcut leaves an event marked handled alone.
  const searchShortcut = routeNavigation && !compact && !record && !rowId && view.type !== "study";
  useEffect(() => {
    if (!searchShortcut) return;
    const down = (e: KeyboardEvent) => {
      const mac = isMacPlatform();
      if (e.defaultPrevented || e.altKey || e.shiftKey || !(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || shortcutLetter(e) !== "f") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.(".toolbar-chip-search, .phone-search, [role='dialog'], .ProseMirror")) return;
      e.preventDefault();
      if (phoneBar) setPhoneSheet("search");
      else setSearchFocus((n) => n + 1);
    };
    document.addEventListener("keydown", down, true);
    return () => document.removeEventListener("keydown", down, true);
  }, [searchShortcut, phoneBar]);
  // The title first, then the view's order: the properties of the cards.
  const phoneFields = useMemo(
    () => (phoneCards ? phoneCardFields(view, [fields[0], ...orderedFields.filter((f) => f.id !== fields[0]?.id)], hiddenFields, shown, data.database.settings) : []),
    [phoneCards, view, fields, shown, data.database.settings],
  );
  const phoneFolds = usePhoneGroupFolds(page.id, view.id, data.feedFolds, collapsed);
  // A record on a phone fills the screen: "3 von 24", and a
  // swipe sideways (or the arrows) opens the one before or after it in the
  // view's order and filter.
  const [phoneRecordEl, setPhoneRecordEl] = useState<HTMLDivElement | null>(null);
  const phoneRecordRef = useCallback((el: HTMLDivElement | null) => {
    watchRecordWidth(el);
    setPhoneRecordEl(el);
  }, []);
  const phoneRecord = phoneLayout && !!selected;
  const besideText = propertiesBeside(recordLayout.properties, { phone: phoneRecord || recordDevice === "phone", panel: docked || recordMode === "side" });
  // Elsewhere (#1200): the arrows at the top of the record, Alt+↑ / Alt+↓
  // and K / J – the record before or after it in the view's order. A
  // record that left the order (edited out of the filter) keeps the
  // neighbours of its last place; at the end of a large database's
  // window, "next" loads the next window first.
  const lastPlace = useRef<LastPlace | null>(null);
  const stepIds = selected && !record ? viewOrder().map((r) => r.id) : null;
  const stepAt = stepIds && selected ? stepIds.indexOf(selected.id) : -1;
  const stepPosition = stepIds && selected ? recordPosition(stepIds, selected.id, lastPlace.current) : null;
  useEffect(() => {
    if (selected && stepAt >= 0) lastPlace.current = { id: selected.id, index: stepAt };
  });
  const moreAhead = paging.window && shownCount > data.rows.length;
  const pendingStep = useRef<string | null>(null);
  const stepTo = (id: string) => {
    pendingStep.current = null;
    setRowId(id, undefined, undefined, undefined, true);
    // The view behind (a side peek beside it) shows where it is.
    revealRow(boardRef.current, id);
    boardRef.current?.querySelector(`[data-row-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const stepNext = stepPosition?.next
    ? () => stepTo(stepPosition.next!)
    : stepPosition && moreAhead && selected
      ? () => {
          pendingStep.current = selected.id;
          void paging.loadMore();
        }
      : null;
  const stepPrevious = stepPosition?.previous ? () => stepTo(stepPosition.previous!) : null;
  useRecordSwipe(phoneRecord ? phoneRecordEl : null, stepPrevious, stepNext);
  useEffect(() => {
    if (!pendingStep.current) return;
    if (selected?.id !== pendingStep.current) pendingStep.current = null;
    else if (stepPosition?.next) stepTo(stepPosition.next);
  });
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
  // What rows.import gets: the records with their content, and what goes with
  // every batch. `file`: the keys of an update by key. Undefined when it was
  // cancelled, false when the person does not want it after all.
  type PreparedRows = {
    records: Record<string, unknown>[];
    contents?: (string | null)[];
    newFields: Field[];
    file: FileKeys | null;
    options: Record<string, unknown>;
  };
  async function prepareCsvRows(result: MappedImport, signal: AbortSignal, askUnread: AskUnread): Promise<PreparedRows | false | undefined> {
    const columns = new Set(result.columns);
    const all = [...fields, ...result.newFields];
    const importFields = all.filter((f) => !computedTypes.includes(f.type) && columns.has(f.name));
    const mapped = await mapInSlices(result.rows, csvImporter(importFields, all, csvContext(), result.rows), 2000, signal);
    if (!mapped) return undefined;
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
    if (file) result = { ...result, ...(result.contents ? { contents: file.unique.map((i) => result.contents![i]) } : {}) };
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
          `Der Inhalt von Eintrag ${(tooLong + 1).toLocaleString(LOCALE_TAG)} ist zu lang (höchstens ${IMPORT_CONTENT_MAX.toLocaleString(LOCALE_TAG)} Zeichen).`,
          `The content of record ${(tooLong + 1).toLocaleString(LOCALE_TAG)} is too long (at most ${IMPORT_CONTENT_MAX.toLocaleString(LOCALE_TAG)} characters).`,
        ),
      );
    // Values their property cannot hold: asked about the whole file, before
    // anything is sent.
    const skip = await askUnread(all, records, (i) => (file ? file.unique[i] : i));
    if (skip === null) return false;
    return {
      records,
      contents: result.contents,
      newFields: result.newFields,
      file,
      options: {
        timeZone: browserZone(),
        ...(ticket ? { ticketFloor: ticket.floor } : {}),
        ...(match ? { match: { fieldId: match.fieldId, addMissing: match.addMissing } } : {}),
        ...(relationMatch ? { relationMatch } : {}),
        ...(skip ? { skipUnreadable: true } : {}),
      },
    };
  }
  // The import of a CSV's rows by column name – also an Excel sheet's
  // (#779, lib/sheet-records.ts): properties with a column in the file;
  // names become ids again; rows.import checks and adds missing options –
  // and first the new properties the mapping step asked for
  // (components/import-mapping.tsx). A large file goes in batches of 5,000
  // (lib/import-batches.ts) with its progress in the dialog; the view
  // reloads once at the end. Refused before anything was imported: throws
  // (the dialog stays open with the message).
  // With `match` (#1175, lib/import-keys.ts): rows whose key matches a
  // record update it. Rows without a key and keys the file has more than
  // once stay here (counted as skipped); with "Leere Zellen leeren" off,
  // empty cells are left out, so the records keep those values.
  async function importCsvRows(
    result: MappedImport,
    progress: (p: ImportProgress) => void,
    signal: AbortSignal,
    // Asks about values that cannot be read; null: do not import.
    askUnread: AskUnread,
    identity: string,
  ) {
    // Started once more after it broke off, the import goes on with the
    // batches it was made of then (lib/upload-retry.ts importRun).
    const run = importRun(rowsImport(page.id, identity));
    const batches = run.prepared<PreparedRows>() ?? (await prepareCsvRows(result, signal, askUnread));
    if (!batches) return batches;
    run.prepare(batches);
    const { records, contents, newFields, file, options } = batches;
    let unanswered = false;
    const outcome = await importInBatches({
      records,
      contents,
      newFields,
      onProgress: progress,
      signal,
      send: async (batch, onWait) => {
        unanswered = false;
        let earlier = false;
        const answer = (await run.send({ action: "rows.import", ...batch, ...options }, (body) => rowChange(body, (sent) => mutate(sent, { refresh: false })), {
          signal,
          onWait: () => ((unanswered = true), onWait()),
          onKnown: () => (earlier = true),
        })) as BatchAnswer;
        return earlier ? { ...answer, earlier } : answer;
      },
    });
    run.end(!outcome.failed && !outcome.cancelled);
    const { open } = outcome;
    void open?.late.then(onRefresh).catch(() => {});
    // A refused batch is refused again: there the message says what is wrong.
    const goOn =
      (outcome.cancelled && (outcome.processed || open)) || (outcome.failed && unanswered)
        ? ` ${t("Importiere dieselbe Datei noch einmal in diese Datenbank, mit denselben Zuordnungen, dann geht es mit dem Rest weiter.", "Import the same file into this database again, with the columns matched the same way, and it continues with the rest.")}`
        : "";
    const count = (n: number) => n.toLocaleString(LOCALE_TAG);
    const mayCome = open ? ` ${mayComeIn(open.from, open.to)}` : "";
    // The result of an update by key: updated, added, skipped and why.
    if (file) {
      const summary = addSummaries(outcome.summary ?? emptySummary(), {
        skipped: { duplicateInFile: file.duplicates.reduce((n, d) => n + d.rows.length, 0), noKey: file.noKey.length, duplicateInDatabase: 0, readOnly: 0, notAdded: 0 },
      });
      if (outcome.failed && !outcome.processed) throw new Error(outcome.failed.message);
      if (outcome.processed) await onRefresh().catch(() => {});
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
      const text = `${head} ${summaryLine(t, summary)}.${unchanged} ${skippedReasons(t, summary).join(" ")}`.trim() + mayCome + goOn;
      if (outcome.failed) onError(text);
      else showToast({ text });
    } else {
      if (outcome.failed && !outcome.imported) throw new Error(outcome.failed.message);
      if (outcome.imported) await onRefresh().catch(() => {});
      if (outcome.failed) {
        const { from, to, message } = outcome.failed;
        onError(
          t(
            `Import gestoppt: ${count(outcome.imported)} von ${count(outcome.total)} Einträgen sind importiert. Die Einträge ${count(from)}–${count(to)} der Datei konnten nicht importiert werden (${message}); die folgenden wurden nicht mehr versucht.`,
            `Import stopped: ${count(outcome.imported)} of ${count(outcome.total)} records were imported. Records ${count(from)}–${count(to)} of the file could not be imported (${message}); the ones after them were not attempted.`,
          ) + goOn,
        );
      } else if (outcome.cancelled)
        showToast({
          text: t(
            `Import abgebrochen: ${count(outcome.imported)} von ${count(outcome.total)} Einträgen sind importiert.`,
            `Import cancelled: ${count(outcome.imported)} of ${count(outcome.total)} records were imported.`,
          ) + mayCome + goOn,
        });
      else if (outcome.total > IMPORT_BATCH_ROWS) {
        const added = outcome.imported - outcome.earlier;
        showToast({ text: added === 1 ? t("1 Eintrag importiert.", "1 record imported.") : t(`${count(added)} Einträge importiert.`, `${count(added)} records imported.`) });
      }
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
    const cells = (await mapInSlices(mapped.rows, csvImporter([keyProperty], all, csvContext(), mapped.rows), 5000)) || [];
    const keys = cells.map((c) => importKey(c[fieldId], keyProperty, all));
    const unique = fileKeys(keys).unique.map((i) => keys[i]);
    const answer = (await mutate({ pageId: page.id, action: "rows.import.match", fieldId, keys: unique }, { refresh: false })) as MatchAnswer;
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
    return values.some((v) => !!v.trim() && !(read({ [field.name]: v })[field.id] as unknown[]).length);
  };
  const previewRelations: RelationPreview = async (fieldId, propertyId, values) =>
    (await mutate({ pageId: page.id, action: "rows.import.relations", fieldId, propertyId, values }, { refresh: false })) as RelationMatchAnswer;
  const copiedMessage = (count: number) =>
    count === 1 ? t("1 Eintrag kopiert", "1 record copied") : t(`${count} Einträge kopiert`, `${count} records copied`);
  async function copySelection() {
    const copy = selectionClipboard();
    if (!copy) return;
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write)
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([copy.text], { type: "text/plain" }),
            "text/html": new Blob([copy.html], { type: "text/html" }),
          }),
        ]);
      else await navigator.clipboard.writeText(copy.text);
      showToast({ text: copiedMessage(copy.count) });
    } catch {
      showCopyRefused(copy.text);
    }
  }
  // ⌘C / Ctrl+C (and Edit › Copy) with selected records and nothing else to
  // copy: no text selected, the focus not in a field or editable cell.
  const selectionCopy = useRef(selectionClipboard);
  selectionCopy.current = selectionClipboard;
  const copiedText = useRef(copiedMessage);
  copiedText.current = copiedMessage;
  const copyEnabled = editable && view.type === "table" && selection.size > 0;
  useEffect(() => {
    if (!copyEnabled) return;
    const copy = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !e.clipboardData) return;
      const active = document.activeElement as HTMLElement | null;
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
      const result = selectionCopy.current();
      if (!result) return;
      e.preventDefault();
      e.clipboardData.setData("text/plain", result.text);
      e.clipboardData.setData("text/html", result.html);
      showToast({ text: copiedText.current(result.count) });
    };
    document.addEventListener("copy", copy);
    return () => document.removeEventListener("copy", copy);
  }, [copyEnabled]);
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
  // "Select all" (lib/table-selection.ts): in pages (#1173) or while a large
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
    void paging
      .selectAll()
      .then((ids) => foundByNow.current === foundBy && setSelection(new Map(ids.map((r) => [r.id, r.version]))))
      .catch((error) => onError(error instanceof Error ? error.message : String(error)));
  }
  // What this person may change (lib/record-rights.ts), also of properties
  // a device calendar keeps.
  const rights = { editable, readOnlyFields: [...(data.readOnlyFields || []), ...(data.deviceCalendar?.fields || [])] };
  const canGroupEdit = fieldWritable(rights, groupField);
  // A new record in a board's column gets the column's value.
  const canGroupCreate = groupField ? canGroupEdit : editable;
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
      ...(a.subgroup !== undefined && b.subgroup !== undefined
        ? { subgroup: { from: a.subgroup, to: b.subgroup } }
        : {}),
    };
  }
  // The cells a record gets when it moves from one group (and lane) to
  // another without a place in the view's order (reading mode, #1347);
  // null when it stays where it is.
  function regroupCells(row: Row, change: ReturnType<typeof groupChange>) {
    const cells: Record<string, unknown> = {};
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
  // The database whose properties the dialog offers: read when it opens and
  // again after a change elsewhere, newer than what came with this one.
  const targetPage = !newField ? undefined : fieldDraft.type === "relation" ? fieldDraft.relationPage : fieldDraft.type === "rollup" ? rollupRelation?.relationPage : undefined;
  const targetFields = (pageId: string | undefined) =>
    pageId === page.id ? fields : (relationTarget?.id === pageId && relationTarget?.fields) || data.relatedSchemas?.[pageId || ""];
  const rollupFields = rollupRelation ? withoutButtons(targetFields(rollupRelation.relationPage) || []) : [];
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
  useWorkspaceChanges(() => setTargetChanges((n) => n + 1), [targetPage], !!targetPage);
  useEffect(() => {
    if (!targetPage) {
      setRelationTarget(undefined);
      return;
    }
    let active = true;
    const targetId = targetPage;
    // Read again after a change elsewhere: what is known stays meanwhile.
    setRelationTarget((known) => (known?.id === targetId ? known : { id: targetId }));
    api<{ database: Database; page: Page; role: string }>(
      `/api/pages/${targetId}?rows=none`,
    )
      .then((target) => {
        if (active)
          setRelationTarget({
            id: targetId,
            version: target.database.version,
            fields: target.database.fields,
            error:
              target.role === "viewer"
                ? t("Für Rückrelationen brauchst du Bearbeitungsrechte auf beide Datenbanken.", "Two-way relations need edit rights on both databases.")
                : target.page.locked
                  ? t("Die verknüpfte Datenbank ist schreibgeschützt.", "The linked database is read-only.")
                  : undefined,
          });
      })
      .catch((error) => {
        if (active)
          setRelationTarget({ id: targetId, error: (error as Error).message });
      });
    return () => {
      active = false;
    };
  }, [targetPage, targetChanges]);
  // "Vorhandene Nummern übernehmen?" (#1087): a text or number property
  // that becomes the ticket number, with the preview of its values.
  const [takeover, setTakeover] = useState<TakeoverChoice>({ keep: true, keepOld: true });
  const storedField = fields.find((f) => f.id === fieldDraft.id);
  // A text property that becomes a select or multi-select (#1410): its
  // values (of the records loaded here; saving adds the others) fill the
  // options, so they show before saving.
  const optionsOfValues = (type: FieldType, f: Field): string[] | undefined => {
    if (!storedField || storedField.type === "person" || storedField.type === "relation" || (f.options || []).some((o) => o.trim()) || !convertsToOptions(storedField, { type, tagOptions: f.tagOptions })) return undefined;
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
  useEffect(() => {
    setTakeover({ keep: true, keepOld: true });
  }, [newField, fieldDraft.id]);
  const relationReady =
    relationTarget?.id === fieldDraft.relationPage &&
    !!relationTarget?.version &&
    !relationTarget?.error;
  // Records can be read-only for this person (record permissions).
  const rowEditable = (r: Row) => recordWritable(rights, r);
  // Changes of several records are made of all or none: not with one among
  // them that this person only reads.
  const writableIds = (ids: string[]) => selectionWritable(rights, ids, data.rows, !!data.rowsPaged);
  const chosenWritable = editable && (selection.size === 0 || writableIds([...selection.keys()]));
  const selectionHint = editable && !chosenWritable ? t("Die Auswahl enthält Einträge, die du nur lesen darfst.", "The selection contains records you may only read.") : undefined;
  // Properties only some people change (field-level permissions).
  const lockedFields = new Set(data.readOnlyFields || []);
  // The time tracking button of a record (#963): only for people who may
  // change the record and the time property, like the record's timer.
  const timerButton = (r: Row, title: string) =>
    timerField && timerButtonShown({ editable, locked: !!page.locked, rowRole: r.role, readOnlyFields: data.readOnlyFields, fieldId: timerField.id }) ? (
      <RowTimerButton pageId={page.id} rowId={r.id} fieldId={timerField.id} title={title} running={runningTimer} onChanged={() => void onRefresh().catch(() => {})} onError={onError} />
    ) : null;
  // A button property (#2087): who may change it in this record may press it.
  const [ruleForButton, setRuleForButton] = useState<string | null>(null);
  const setUpButton = editable && allowFieldChanges && !page.locked && data.sourceVersion === undefined ? setRuleForButton : undefined;
  const recordButton = (r: Row, f: Field) => (
    <RecordButton
      key={f.id}
      rowId={r.id}
      field={f}
      allowed={!!editable && !page.locked && rowEditable(r) && !fieldLocked(r, f)}
      reason={lockedTitle(f, r)}
      press={async () => (await act({ action: "row.button", rowId: r.id, fieldId: f.id })) as PressResult | null}
      onSetUp={setUpButton && (() => setUpButton(f.id))}
    />
  );
  // On cards and list entries (buttons themselves) they stand beside them.
  const recordButtons = (r: Row, list: readonly Field[]) => {
    const own = list.filter(isButton);
    return own.length > 0 ? <span className="record-buttons">{own.map((f) => recordButton(r, f))}</span> : null;
  };
  const lockedTitle = (f: Field, r?: Row) =>
    lockedFields.has(f.id)
      ? describeRule(f.access?.write, "write", data.groups || [], t)
      : r && contactLocked(data.contacts, r.id, f.id)
        ? t("Kommt aus dem LDAP-Verzeichnis und wird dort gepflegt.", "Comes from the LDAP directory and is kept there.")
        : r && deviceLocked(data.deviceCalendar, r.id, f.id)
          ? t("Kommt aus dem Kalender auf dem Gerät und wird dort geändert.", "Comes from the calendar on the device and is changed there.")
          : undefined;
  // Also properties of contacts the LDAP directory keeps (lib/contacts.ts)
  // and of events a device calendar keeps (lib/device-calendars.ts).
  const fieldLocked = (r: Row, f: Field) => lockedFields.has(f.id) || contactLocked(data.contacts, r.id, f.id) || deviceLocked(data.deviceCalendar, r.id, f.id);
  // The calendar and the timeline move whole records: there the device's
  // properties are locked for every record.
  // Its entries show in the device calendar's colour (#1737).
  const deviceColor = data.deviceCalendar?.color;
  const scheduleLocked = data.deviceCalendar ? [...(data.readOnlyFields || []), ...data.deviceCalendar.fields] : data.readOnlyFields;
  // Changes of one record go through one path (lib/row-queue.ts): one after
  // the other, each with the newest version known – the server's answer to
  // the previous change, not only the reloaded data, which may arrive later
  // (#104). A change of properties also says which values it was made on,
  // so a newer version that changed only other properties does not refuse it.
  const rowsNow = useRef(data.rows);
  rowsNow.current = data.rows;
  // The database's version as last loaded: a drag ends in a later render
  // than it began (its own previous move may have been saved meanwhile).
  const versionNow = useRef(data.database.version);
  versionNow.current = data.database.version;
  // A move that waited for others is sent by the newest drawing's `mutate`.
  const mutateNow = useRef(mutate);
  mutateNow.current = mutate;
  const lifted = useRef(false);
  lifted.current = !!keyLift;
  // The database's version once this person's last change of the schema
  // is saved (see updateSchema).
  const expectedVersion = useRef(0);
  const rowChange = <T,>(b: Record<string, unknown>, send: (body: Record<string, unknown>) => Promise<T>) => {
    const rowId = typeof b.rowId === "string" ? b.rowId : null;
    const shown = () => rowsNow.current.find((r) => r.id === rowId)?.version;
    const cells = b.action === "row.update" && rowId && b.cells && typeof b.cells === "object" ? (b.cells as Record<string, unknown>) : null;
    const seen = () => rowsNow.current.find((r) => r.id === rowId)?.cells;
    const base = cells && ((b.base as Record<string, unknown> | undefined) ?? patchBase(seen(), cells));
    // Values somebody else changed while this one was typed (its editor says
    // what it was made on): which one counts is asked before it is sent. Kept
    // when the window goes meanwhile, with a version the server refuses, so
    // the question comes back (lib/offline-queue.ts mergeChange).
    const foreign = cells && base ? changedMeanwhile(seen() ?? base, base, cells) : [];
    // The page along with it, for a change kept when the window goes.
    const body = { pageId: page.id, ...b, ...(base ? { base } : {}), ...(foreign.length ? { version: 0 } : {}) };
    const key = idempotencyKeyOf(b);
    return rowChanges.run(key ? keyed(body, key) : body, shown, cells ? (sent) => sendAsking(sent, foreign, seen, send) : send);
  };
  // Sends a change of values. The server refuses it when somebody else saved
  // one of them first: asked as well, then sent again.
  const sendAsking = async <T,>(sent: Record<string, unknown>, foreign: string[], seen: () => Record<string, unknown> | undefined, send: (body: Record<string, unknown>) => Promise<T>): Promise<T> => {
    let body = sent;
    let theirs = seen() ?? {};
    for (let asked = foreign; ; ) {
      if (asked.length) {
        const cells = { ...(body.cells as Record<string, unknown>) };
        for (const id of asked) {
          const f = fields.find((x) => x.id === id);
          const text = (v: unknown) => (f ? cellLabel(f, v, labelContext) : cellText(v));
          if (!(await mineCounts(f?.name ?? "", text(cells[id]), text(theirs[id])))) delete cells[id];
        }
        // Nothing of their own is left: the other value stays.
        if (!Object.keys(cells).length) return {} as T;
        body = { ...body, cells, base: patchBase(theirs, cells) };
      }
      try {
        return await send(body);
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 409) throw e;
        const now = await api<{ rows?: Row[] }>(windowUrl(page.id, { row: String(body.rowId) })).catch(() => null);
        const row = now?.rows?.find((r) => r.id === body.rowId);
        asked = row ? changedMeanwhile(row.cells, body.base as Record<string, unknown>, body.cells as Record<string, unknown>) : [];
        if (!row || !asked.length) throw e;
        theirs = row.cells;
        void onRefresh().catch(() => {});
      }
    }
  };
  const sendCommand = (sent: Record<string, unknown>) => {
    // The action's Idempotency-Key stays with it (lib/idempotency-key.ts).
    const key = idempotencyKeyOf(sent);
    const body = { pageId: page.id, ...sent };
    return mutate(key ? keyed(body, key) : body);
  };
  const act = async (b: Record<string, unknown>) => {
    try {
      const result = await rowChange(b, sendCommand);
      if (b.action === "row.update") refused.current.sent(b);
      return result;
    } catch (e) {
      if (b.action === "row.update" && e instanceof ApiError && e.status >= 500) refused.current.keep(b, e.message);
      else onError((e as Error).message);
      return null;
    }
  };
  // Values the server failed to save stay in the message, with another try
  // (components/refused-values.ts): the field shows the saved value again,
  // and what was typed was gone.
  const refused = useRef<RefusedValues>(null!);
  refused.current ??= createRefusedValues();
  refused.current.context = {
    retry: (b) => void act(b),
    describe: (cells) =>
      Object.entries(cells)
        .map(([id, value]) => {
          const f = fields.find((x) => x.id === id);
          return f ? `${f.name}: ${cellLabel(f, value, labelContext) || "–"}` : "";
        })
        .filter(Boolean)
        .join(" · "),
  };
  // "Termin entfernen" in a record's context menu in a timeline or calendar
  // (#970): both date properties of the view emptied, with the rights
  // their change needs; the workspace offers "Rückgängig" (lib/undo.ts).
  const unschedulable = (rowId: string) => {
    if (!editable || (view.type !== "timeline" && view.type !== "calendar")) return null;
    const row = data.rows.find((r) => r.id === rowId);
    const { start, end, invalidEnd, computed } = scheduleFields(fields, view);
    const locked = new Set(data.readOnlyFields || []);
    // Placed by a formula (#1385): its date is computed.
    if (!row || !start || invalidEnd || computed || row.role === "viewer" || locked.has(start.id) || (end && locked.has(end.id))) return null;
    if (![start, end].some((f) => !!f && typeof row.cells[f.id] === "string" && row.cells[f.id] !== "")) return null;
    return () =>
      void act({ action: "row.schedule", viewId: view.id, version: data.database.version, rowId, rowVersion: row.version, change: { operation: "clear" } });
  };
  async function updateSchema(
    nextFields: Field[] = fields,
    nextViews: View[] = data.database.views,
    relation?: {
      fieldId: string;
      enabled: boolean;
      name?: string;
      targetVersion?: number;
    },
    version = data.database.version,
    optionRenames?: OptionRename[],
    extra?: Record<string, unknown>,
  ) {
    setSchemaBusy(true);
    // Records moved just before: their order is saved first.
    if (moves.pending()) ({ version, views: nextViews } = await moves.saved(version, nextViews, data.database.views));
    // Sent: the views shown carry it at once (lib/optimistic-commands.ts),
    // the server counts one version on when it takes it (a relation may
    // change more); a refused change leaves the version to the data.
    if (!relation) expectedVersion.current = Math.max(expectedVersion.current, version + 1);
    try {
      const result = await act({
        action: "database.update",
        version,
        fields: nextFields,
        views: nextViews,
        relation,
        ...(optionRenames?.length ? { optionRenames } : {}),
        ...extra,
      });
      if (!result) expectedVersion.current = 0;
      return result;
    } finally {
      setSchemaBusy(false);
    }
  }
  const views = data.database.views;
  const viewTabs = visibleViewTabs(views, view.id);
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
  async function setDefaultView(id: string) {
    const on = !views.find((v) => v.id === id)?.default;
    // Who sets the default view expects to see it next time as well.
    if ((await updateSchema(fields, views.map((v) => ({ ...v, default: on && v.id === id ? true : undefined })))) && on && rememberView) keepView(page.id, id);
  }
  // From the tab's menu and the view's settings; false: kept.
  async function deleteView(id: string) {
    if (views.length < 2) return false;
    const gone = views.find((v) => v.id === id);
    if (!gone || !(await confirmDanger(t(`Ansicht „${gone.name}“ löschen? Die Einträge bleiben erhalten.`, `Delete the view “${gone.name}”? The records are kept.`), t("Löschen", "Delete")))) return false;
    const rest = views.filter((v) => v.id !== id);
    if (!(await updateSchema(fields, rest))) return false;
    if (viewId === id) setViewId(rest[Math.max(0, views.indexOf(gone) - 1)].id);
    return true;
  }
  // A Flowlet for a view (#1318): the view is its first data source, and
  // properties of the same name are mapped already.
  const viewPlacement = (chosen: SurfaceBlock, id: string) => {
    const key = chosen.block.dataSources?.[0],
      source = key && chosen.plugin.dataSources?.[key];
    return newPlacement(chosen, source ? JSON.stringify({ [key]: { database: page.id, view: id, properties: guessProperties(source, fields) } }) : "");
  };
  // The layouts to choose from, for a new view and in a view's settings.
  const viewTypesHere = (Object.keys(viewIcons) as View["type"][]).filter((type) => moduleShownIn(hiddenModules, VIEW_MODULE[type]) && (type !== "checklist" || !!checklistRuleNow) && (type !== "flowlet" || (!!flowletBlocks?.length && data.sourceVersion === undefined)));
  function changeViewType(type: View["type"]) {
    if (type === view.type) return;
    const block = type === "flowlet" && !view.flowlet ? flowletBlocks?.[0] : undefined;
    return updateView({
      ...viewTypePatch(view, type, { old: [...viewTypeNames[view.type], t(...viewTypeNames[view.type])], next: t(...viewTypeNames[type]) }),
      ...(block ? { flowlet: viewPlacement(block, view.id) } : {}),
    });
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
  // It waits for the moves before it (components/move-queue.ts) as part of the
  // record's own changes (rowChange): a later one of the same record follows.
  async function sendMove(waiting: WaitingMove<RowMove & { clearSorts?: boolean }>) {
    const shownNow = () => ({ version: versionNow.current, row: rowsNow.current.find((r) => r.id === waiting.move.rowId)?.version });
    try {
      return await rowChange({ action: "row.move", ...waiting.move }, async (sent) => {
        if (!(await waiting.turn())) return null;
        const seen = shownNow();
        const b = { ...sent, ...waiting.move, rowVersion: Number(sent.rowVersion) };
        if (!b.clearSorts || waiting.second) b.version = moves.follow(versionNow.current);
        try {
          return moves.answered(b.version, await mutateNow.current(b));
        } catch (e) {
          if (!(e instanceof ApiError) || e.status !== 409 || b.clearSorts) throw e;
          moves.refused();
          if (!(await caughtUp(b, seen))) throw e;
        }
        const now = shownNow();
        const again = { ...b, version: now.version, rowVersion: now.row ?? b.rowVersion };
        return moves.answered(again.version, await mutateNow.current(again));
      });
    } catch (e) {
      // Deleted while its move waited: its place does not matter any more.
      if (!(e instanceof ApiError && e.status === 404 && shownNow().row === undefined)) onError((e as Error).message);
      return null;
    }
  }
  // Reloads the data; true once it shows a newer version of the database
  // or of the record than the move was sent with (`seen`: shown by then).
  async function caughtUp(b: RowMove, seen: { version: number; row?: number }) {
    const newer = () => {
      const now = rowsNow.current.find((r) => r.id === b.rowId)?.version ?? b.rowVersion;
      return (versionNow.current !== b.version && versionNow.current !== seen.version) || (now !== b.rowVersion && now !== seen.row);
    };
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
    // From a dialog, which stays open until its move is saved.
    const asked = clearSorts || !!moveDialog;
    if (asked && orderPending.current) return;
    lastMove.current = Date.now();
    lastMovedId.current = move.rowId;
    if (view.sorts.length && !clearSorts) {
      setMoveDialog(null);
      setSortMove(move);
      return;
    }
    if (asked) {
      orderPending.current = true;
      setOrderBusy(true);
    }
    setDropHint(null);
    try {
      const result = await moves.add({ ...move, clearSorts }, sendMove);
      if (!result) return;
      if (asked) {
        setMoveDialog(null);
        setSortMove(null);
      }
      // Not over what is said about the record being moved by then.
      if (!lifted.current && !moves.pending()) setOrderStatus(t(`Reihenfolge in „${view.name}“ gespeichert.`, `Order in “${view.name}” saved.`));
    } finally {
      if (asked) {
        orderPending.current = false;
        setOrderBusy(false);
      }
    }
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
      ...(groupKey !== undefined && canGroupEdit
        ? groupChange(groupKey, groupKey)
        : {}),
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
    version = versionNow.current,
  ) {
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
      ...(change && canGroupEdit ? change : {}),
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
  busyNow.current = { schema: schemaBusy };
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
        setKeyLift(null);
        rowDragging.current = true;
        holdRow(row.id);
        boxes?.measure();
        window.addEventListener("scroll", rescroll, { capture: true, passive: true });
      },
      // At most once per frame (components/pointer-drag.ts); the view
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
        if (commitRowDrop(row, groupKey, drop)) dropCommitted();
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
    rowZones.current.set(group.key, group);
    return {
      "data-row-zone": group.key,
      "data-zone-hint": zoneHint === group.key ? "" : undefined,
    };
  }
  // Records glide to their new places (FLIP) instead of jumping: after a
  // move, a sort or filter change, a move between columns and live changes
  // from others. Positions are relative to the view's content, so scrolling
  // does not count as movement. Nothing glides on the first render, for
  // changes made by typing (search field) or while a pointer is held
  // (resizing, dragging), in large views or with reduced motion.
  useLayoutEffect(() => {
    const root = boardRef.current;
    if (!root) return;
    // Mid-drag nothing moves by layout; the drag places the cards itself.
    // A record dragged by its handle only marks its target (no layout), so
    // the census of all records waits for the drop (#777): the positions
    // from before the drag are the ones moved records glide from.
    if (cardDrag.current || (rowDragging.current && pointerHeld())) return;
    // The committed move of a dropped card: cards glide on from where the
    // drag left them on screen.
    let seeds: Map<string, { left: number; top: number }> | undefined;
    const landing = cardLanding.current;
    if (landing && landing.data !== data) {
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
      if (moved) {
        const done = () => el.classList.remove("row-sliding");
        if (glided) glided.finished.then(done, done);
        else done();
      }
    }
    // Records that came in (a filter loosened, someone else added one)
    // fade in; not a whole page of them.
    if (fresh.length <= 20 && !scrolledIn) for (const el of fresh) appear(el);
    cardPositions.current = next;
    // Only after a render that can move records (#777) – not for a drop
    // hint, a menu or a dialog. A changed width is noticed inside.
  }, [
    data,
    view,
    shown,
    rowLimit,
    groupLimits,
    readerCollapsed,
    treeCollapsed,
    editingCell,
    creatingRows,
    showEmpty,
    resize,
    rowId,
    recordFullWidth,
    keyLift,
    selection.size > 0,
  ]);
  const latestData = useRef(data);
  latestData.current = data;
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
        // A card dropped a moment ago first takes its place.
        if (cardDrag.current || cardLanding.current) return false;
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
          void act({ action: "row.update", rowId: row.id, version: row.version, cells });
          return;
        }
        dropCommitted();
        const landed = drag;
        cardLanding.current = { drag: landed, data: latestData.current };
        void submitMove({
          viewId: view.id,
          version: versionNow.current,
          rowId: row.id,
          rowVersion: row.version,
          targetId: drop.targetId,
          placement: drop.placement,
          ...(canGroupEdit ? change : {}),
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
        );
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
  function liftSlot(lift: KeyLift, at = lift.at) {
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
    const title = recordTitleText(row) || t("Ohne Titel", "Untitled");
    const lift = keyLift?.rowId === row.id && keyLift.groupKey === groupKey ? keyLift : null;
    if (!lift) {
      if (e.key !== " " || e.altKey || e.ctrlKey || e.metaKey || !editable) return false;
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
    backToHandle(
      row.id,
      slot.list.key,
      commitRowDrop(row, groupKey, {
        targetId: slot.targetId,
        placement: slot.placement,
        groupKey: slot.list.key,
      }),
    );
    return true;
  }
  // The row stands elsewhere, and once more when its move is refused: the
  // focus comes back to its handle, in sight – not from a question asked
  // instead, nor from another record's handle.
  function backToHandle(id: string, groupKey?: string, moved?: Promise<unknown>) {
    void moved?.then(() => backToHandle(id, groupKey));
    setTimeout(() => {
      const held = document.activeElement?.matches(".row-order-handle") && document.activeElement.closest<HTMLElement>("[data-row-id]")?.dataset.rowId === id;
      if (!held && !lostFor()) return;
      revealRow(boardRef.current, id);
      const rows = [...(boardRef.current?.querySelectorAll<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`) ?? [])];
      const handle = (rows.find((el) => el.dataset.rowGroup === groupKey) ?? rows[0])?.querySelector<HTMLElement>(".row-order-handle");
      handle?.focus({ preventScroll: true });
      handle?.scrollIntoView({ block: "nearest" });
    });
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
        aria-label={t(`Eintrag verschieben: ${recordTitleText(row) || t("Ohne Titel", "Untitled")}`, `Move record: ${recordTitleText(row) || t("Ohne Titel", "Untitled")}`)}
        title={t("Ziehen (auf Touchscreens kurz halten) oder Position wählen · Leertaste hebt an, Pfeiltasten verschieben · Alt + Pfeil hoch/runter", "Drag (on touch screens hold briefly) or choose a position · Space lifts, arrow keys move · Alt + arrow up/down")}
        aria-keyshortcuts="Space Alt+ArrowUp Alt+ArrowDown"
        aria-pressed={keyLift?.rowId === row.id && keyLift.groupKey === groupKey ? true : undefined}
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
              backToHandle(row.id, groupKey, moveTo(
                row,
                target.id,
                e.key === "ArrowUp" ? "before" : "after",
                groupKey,
              ));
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
  // `from`: what a typed value was made on (rowChange asks when somebody
  // else changed it meanwhile).
  async function updateCell(row: Row, field: Field, value: unknown, from?: { value: unknown }, keepOpen = false) {
    if (JSON.stringify(row.cells[field.id]) === JSON.stringify(value)) return;
    // The cell's edit this change came from (the same cell opened again
    // meanwhile is a new one and stays open).
    const session = editingCell;
    const result = await act({
      action: "row.update",
      rowId: row.id,
      version: row.version,
      cells: { [field.id]: value },
      ...(from ? { base: { [field.id]: from.value ?? null } } : {}),
    });
    // Only the cell that was saved closes: on a slow connection another one
    // (the next cell, after the record's title) may be open by now.
    if (result && !keepOpen) setEditingCell((open) => (open && open === session && open.rowId === row.id && open.fieldId === field.id ? null : open));
    return result;
  }
  // Back to the cell once what had the focus is gone from the page; not after
  // a press elsewhere, nor when something else took the focus.
  useEffect(() => {
    const at = focusedCell.current;
    if (!at || editingCell || at.el.isConnected) return;
    focusedCell.current = null;
    // Drawing a row that is not drawn has to wait for the end of the effect.
    queueMicrotask(() => {
      const root = boardRef.current;
      if (!root || !usingKeyboard() || (document.activeElement && document.activeElement !== document.body)) return;
      const rows = () => [...root.querySelectorAll<HTMLTableRowElement>(`tr[data-row-id="${CSS.escape(at.rowId)}"]`)];
      if (!rows().length) revealRow(root, at.rowId);
      const row = rows().find((r) => r.dataset.rowGroup === at.groupKey) ?? rows()[0];
      const index = visibleFields.findIndex((f) => f.id === at.fieldId);
      if (row && index >= 0) focusCell(row, index + (editable ? 1 : 0));
    });
  });
  const setViewTemplate = viewEditable ? (template: string | undefined) => void updateView({ template }) : undefined;
  // "New" with the arrow that lists the record templates (#2004); without
  // templates there is nothing to list.
  function withTemplates(button: ReactNode) {
    if (!data.rowTemplates?.length) return button;
    return (
      <span className="new-record-split">
        {button}
        <RecordTemplateMenu templates={data.rowTemplates} view={view} onPick={(templateId) => void createRow({}, true, templateId)} onDefault={setViewTemplate}>
          <button type="button" className="button primary compact new-record-arrow" aria-label={t("Neu aus Vorlage", "New from a template")} title={t("Neu aus Vorlage", "New from a template")}>
            <CaretDown size={13} aria-hidden />
          </button>
        </RecordTemplateMenu>
      </span>
    );
  }
  async function createRow(
    cells: Record<string, unknown> = {},
    open = true,
    templateId?: string | null,
    // Editing a template: its placeholders stay (as the current names).
    rawTemplate = false,
  ) {
    // "New" without a choice: the view's own default template (#2004); one
    // deleted meanwhile counts as none on the server too.
    const own = templateId === undefined ? ownTemplate(view, data.rowTemplates)?.id : undefined;
    const withTemplate = templateId || (templateId !== null && !!viewTemplate(view, data.rowTemplates));
    // The id is chosen here (#608): the record is shown (lib/optimistic-
    // commands.ts) and its dialog opens at once, while the server creates
    // it; what is changed in it meanwhile waits behind the creation
    // (lib/row-queue.ts). Until the server has it, the parts it loads –
    // the document, comments and the like – wait; with a template, which
    // only the server fills in, the whole record does.
    // In a linked view filtered by "Relation = this record" (#649) the new
    // record is related to the record the view sits in – also when the
    // property is hidden in the view.
    cells = { ...cells, ...thisRecordCells(view, fields, data.thisRecord, cells, data.readOnlyFields) };
    // In a filtered view the record gets the values the filters ask for
    // (#828), so it does not vanish from the view; the server checks them
    // and leaves out what this person may not set. What is given wins.
    const filterCells = rawTemplate
      ? {}
      : Object.fromEntries(Object.entries(cellsFromFilters(fields, resolveMe(view, fields, userId), data.readOnlyFields)).filter(([key]) => !(key in cells)));
    const id = crypto.randomUUID();
    let refusal: unknown = null;
    const created = (rowChange({
      action: "row.create",
      rowId: id,
      // Only a text title is called "Neue Aufgabe" (a date or number title
      // starts empty and the record opens with it focused, #529); a
      // computed one takes no value.
      cells: withTemplate || titleMode(fields[0]) !== "text" ? cells : { [fields[0].id]: newRecordTitle, ...cells },
      ...(Object.keys(filterCells).length ? { filterCells } : {}),
      templateId: own ?? templateId,
      ...(own ? { templateOptional: true } : {}),
      // Dates of placeholders ({{Heute}}) and of "Heute" defaults (#411)
      // in the person's time zone.
      timeZone: browserZone(),
      ...(rawTemplate ? { rawTemplate: true } : {}),
    }, sendCommand) as Promise<{ id: string } | null>).catch((e: unknown) => {
      refusal = e;
      return null;
    });
    justCreated.current = id;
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
      if (rowIdNow.current === id) setRowId(null);
      if (refusal) reportError(refusal, { toast: true });
    }
    return r;
  }
  // A record template on an existing record; the previous text becomes a
  // version that "Undo" restores (lib/undo.ts).
  async function applyTemplate(rowId: string, templateId: string, mode: "empty" | "append") {
    await flushOpenDocuments();
    const result = (await act({
      action: "row.template.apply",
      rowId,
      templateId,
      mode,
      timeZone: browserZone(),
      snapshotId: crypto.randomUUID(),
    })) as { document: string } | null;
    if (!result) return false;
    // The record's text has a new version: load it fresh, not the kept copy.
    appCache().delete(rowKey(page.id, rowId));
    setDocumentRevision((n) => n + 1);
    return true;
  }
  async function uploadFile(file: File, watch?: Watch) {
    if (file.size > 10 * 1024 * 1024)
      throw new Error(t(`${file.name}: maximal 10 MB pro Datei.`, `${file.name}: at most 10 MB per file.`));
    requireConnection();
    const body = new FormData();
    body.set("pageId", page.id);
    body.set("file", file);
    const result = await sendFile<{ url: string; placeholder?: Parameters<typeof primePlaceholder>[1] }>(body, watch);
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
  // `mutate`, not through the record's queue (lib/row-queue.ts): nobody edits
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
  function openFieldSettings(f: Field) {
    setFieldDraft({
      ...f,
      ...(f.formula ? { formula: rewriteFormulaReferences(f.formula, fields, "display") } : {}),
    });
    setFieldVersion(data.database.version);
    setFieldError("");
    setNewField(true);
  }
  // One option's colour, saved at once; "Undo" puts the previous one back.
  async function setOptionColor(fieldId: string, option: string, color: OptionColor) {
    const f = fields.find((x) => x.id === fieldId);
    if (!f || optionColor(f, option) === color) return;
    const previous = { ...(f.optionColors || {}) };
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
    } else if (f.type === "date") text = typeof v === "string" ? formatFieldDate(v, f) : "";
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
  // `most`: how many values of one property are shown before "+3" (a table
  // row stays low, components/more-values.tsx).
  function display(r: Row, f: Field, place: "cell" | "button" | "block" = "cell", most = Infinity) {
    const v = r.cells[f.id];
    if (isButton(f)) return place === "button" ? null : recordButton(r, f);
    // Formatted text (#126).
    if (isFormattedText(f, fields))
      return cellText(v).trim() ? <InlineText value={cellText(v)} links={place !== "button"} oneLine={place === "button" || (place === "cell" && !wraps(f))} /> : <span className="muted">—</span>;
    if (f.type === "files") {
      const names = new Map((data.files || []).map((x) => [x.url, x.name]));
      const urls = fileUrls(v);
      // "Zellen umbrechen" (#1311): the images as thumbnails that follow
      // the column's width, the other files as chips.
      if (place === "cell" && wraps(f) && urls.length > 0) {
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
          <span className="file-cell">
            {urls.slice(0, 3).map((url) => (
              <span key={url} className="file-chip">
                {data.files
                  ?.find((x) => x.url === url)
                  ?.mime.startsWith("image/") && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={smallPictureUrl(url, 96)} alt="" loading="lazy" />
                )}
                <span className="file-chip-name">{fileLabel(url, names)}</span>
              </span>
            ))}
            {urls.length > 3 && (
              <MoreValues names={urls.slice(3).map((url) => fileLabel(url, names))} />
            )}
          </span>
        )
      );
    }
    // Records a rollup lists are links like those of a relation (#1945).
    const linkedPage = listedDatabase(f, labelContext);
    if (f.type === "rollup" && !(linkedPage && Array.isArray(v) && v.length)) return <RollupValue field={f} value={v} names={labelContext} />;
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
      const spent = typeof v === "number" ? v : 0;
      const estimate = f.estimateField ? Number(r.cells[f.estimateField]) : NaN;
      if (!spent && !Number.isFinite(estimate)) return null;
      return (
        <span className={`time-cell${Number.isFinite(estimate) && spent > estimate * 3600 ? " over" : ""}`}>
          {formatDuration(spent)}
          {Number.isFinite(estimate) && <span className="muted"> / {estimate} h</span>}
        </span>
      );
    }
    if (f.type === "progress")
      return typeof v === "number" ? (
        <span className="progress-cell" title={`${Math.round(v * 100)} %`}>
          <span className="progress-track">
            <span style={{ width: `${Math.round(v * 100)}%` }} />
          </span>
          {Math.round(v * 100)} %
        </span>
      ) : null;
    if (["person", "created_by", "updated_by"].includes(f.type)) {
      // One person or several ("Mehrere Personen", #535): each with the avatar.
      const people = personIds(v)
        .map((id) => members.find((m) => m.id === id))
        .filter((u): u is User => !!u);
      if (!people.length) return <span className="muted">—</span>;
      if (people.length === 1)
        return (
          <span className="person-cell">
            <Avatar name={people[0].name} userId={people[0].id} small />
            <span className="person-cell-name" title={people[0].name}>{people[0].name}</span>
          </span>
        );
      return (
        <span className="person-cells">
          {people.slice(0, most).map((u) => (
            <span key={u.id} className="person-cell">
              <Avatar name={u.name} userId={u.id} small />
              <span className="person-cell-name" title={u.name}>{u.name}</span>
            </span>
          ))}
          <MoreValues names={people.slice(most).map((u) => u.name)} />
        </span>
      );
    }
    if (f.type === "select" || f.type === "multiselect") {
      const values = Array.isArray(v) ? v : v ? [v] : [];
      return (
        <span className="tags">
          {values.slice(0, most).map((s, i) => (
            <span
              key={String(s) + i}
              className={chipClass(f, String(s))}
              {...optionData(f, String(s))}
              // Whole in the title: a chip ends in "…", a deep tag path is
              // shortened ("…/Skin/Eczema", #1045).
              title={String(s)}
            >
              {isTagField(f) && <TagSymbol icon={tagByName(tagOptions.tags, String(s)).icon} />}
              {isTagField(f) ? tagLabel(String(s)) : String(s)}
            </span>
          ))}
          <MoreValues names={values.slice(most).map(String)} />
        </span>
      );
    }
    // In a list or on a card a box alone says nothing: with its name.
    if (f.type === "checkbox" && place === "button") return <CardCheck name={f.name} checked={v === true} state={v === true ? t("Abgehakt", "Checked") : t("Nicht abgehakt", "Not checked")} />;
    if (f.type === "checkbox")
      return (
        <span className={`check-display ${v ? "checked" : ""}`} role="img" aria-label={v ? t("Abgehakt", "Checked") : t("Nicht abgehakt", "Not checked")}>
          {/* Bold: a thin tick on the coloured box read poorly (#1347). */}
          {!!v && <Check size={12} weight="bold" />}
        </span>
      );
    if (f.type === "relation" || f.type === "rollup") {
      const linked = Array.isArray(v) ? (v as string[]) : [];
      const ids = relationOrderOf(f)?.ids(linked) ?? linked;
      const nameOf = (target: Row | undefined) => (target ? linkedTitle(target, linkedPage, labelContext) || t("Ohne Titel", "Untitled") : t("Nicht verfügbar", "Not available"));
      // Each related record links to its own entry.
      return (
        <span className="relation-links">
          {ids.slice(0, most).map((rid) => {
            const target = related[linkedPage || ""]?.find(
              (x) => x.id === rid,
            );
            return target && linkedPage ? (
              <a
                key={rid}
                href={pageLocationHash({
                  pageId: linkedPage,
                  rowId: rid,
                })}
                // The record's own icon in front of its title (#190).
                // On cards one without an icon gets a small dot (#1014).
                className={target.icon || place === "button" ? "relation-with-icon" : undefined}
                onClick={(e) => openRelated(e, linkedPage, rid)}
              >
                {target.icon ? (
                  <PageIcon name={target.icon} size={place === "button" ? 13 : 15} className="relation-icon" />
                ) : (
                  place === "button" && <span className="relation-dot" aria-hidden="true" />
                )}
                <span className="relation-name" title={nameOf(target)}>{nameOf(target)}</span>
              </a>
            ) : (
              <span key={rid} className="muted">
                {nameOf(undefined)}
              </span>
            );
          })}
          <MoreValues names={ids.slice(most).map((rid) => nameOf(related[linkedPage || ""]?.find((x) => x.id === rid)))} />
        </span>
      );
    }
    // CRM (#1440, lib/record-contact.ts): dates the server fills in.
    if ((f.type === "last_contact" || f.type === "next_step") && typeof v === "string" && v) {
      return (
        <span className="date-cell">
          <CalendarBlank size={14} />
          <span className="date-cell-text">{formatFieldDate(v, f)}</span>
        </span>
      );
    }
    if (f.type === "date" && v) {
      return (
        <span className="date-cell">
          <CalendarBlank size={14} />
          <span className="date-cell-text">{formatFieldDate(v, f)}</span>
        </span>
      );
    }
    // Created and edited time in the viewer's time zone, like a date with time.
    if (isTimestampType(f.type) && v) {
      return (
        <span className="date-cell">
          <CalendarBlank size={14} />
          <span className="date-cell-text">{formatTimestamp(v, f)}</span>
        </span>
      );
    }
    if (f.type === "number" && v !== undefined) {
      if (v === null || v === "") return <span className="muted">—</span>;
      // Text left from before the property became a number ("ca. 5"): as it is.
      if (!Number.isFinite(Number(v))) return cellText(v);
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
        <span className="date-cell">
          <CalendarBlank size={14} />
          <span className="date-cell-text">{formulaDate}</span>
        </span>
      );
    // Formulas with a number result take the chosen number format and unit.
    const formulaNumber = formulaNumberText(f, v);
    if (formulaNumber !== null) return formulaNumber;
    // A yes/no result in words.
    if (typeof v === "boolean") return place === "button" ? `${f.name}: ${cellLabel(f, v, labelContext)}` : cellLabel(f, v, labelContext);
    return cellText(v) || <span className="muted">—</span>;
  }
  // A record's property, compact (#519): the value as text or chips on a
  // button that opens today's editor (components/record-property-value.tsx);
  // checkboxes, stars and checklists stay one-tap controls. Values that may
  // not be changed are only shown – with their links.
  function recordValueText(r: Row, f: Field): string {
    // The time left as the chip shows it, not only the state.
    const sla = r.cells[f.id];
    if (f.type === "sla" && isSlaState(sla)) return slaWords(sla, r.sla, data.database.settings?.sla, Date.now(), t).title;
    const text = valueText(r, f);
    return text.length > 80 ? `${text.slice(0, 79)}…` : text;
  }
  function recordFileLinks(v: unknown) {
    const names = new Map((data.files || []).map((x) => [x.url, x.name]));
    return (
      <span className="record-value-links">
        {fileUrls(v).map((url) => (
          <a key={url} className="file-chip" href={url} target="_blank" rel="noreferrer noopener" {...fileImageProps(data.files?.find((x) => x.url === url)?.mime)}>
            {data.files?.find((x) => x.url === url)?.mime.startsWith("image/") && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={smallPictureUrl(url, 96)} alt="" loading="lazy" />
            )}
            <span className="file-chip-name">{fileLabel(url, names)}</span>
          </a>
        ))}
      </span>
    );
  }
  // A plain click stays in this view (#192): a record of another database
  // opens on top of it; Ctrl/⌘- and middle clicks keep the link.
  function openRelated(e: React.MouseEvent<HTMLAnchorElement>, pageId: string, rowId: string) {
    e.stopPropagation();
    const how = relationClick(e, pageId, page.id);
    if (how === "native") return;
    e.preventDefault();
    if (how === "here") setRowId(rowId);
    else relatedRecord.open({ pageId, rowId }, e.currentTarget);
  }
  function recordValueDisplay(r: Row, f: Field) {
    const v = r.cells[f.id];
    if (isFormattedText(f, fields)) return <span className="record-value-text"><InlineText value={cellText(v)} links={false} /></span>;
    if (f.type === "date") return typeof v === "string" ? formatFieldDate(v, f) : null;
    const linkedPage = listedDatabase(f, labelContext);
    const linked = Array.isArray(v) ? (v as string[]) : [];
    if (f.type === "relation" || (f.type === "rollup" && linkedPage && linked.length))
      return (
        <span className="record-value-links">
          {(relationOrderOf(f)?.ids(linked) ?? linked).map((rid) => {
            const target = related[linkedPage || ""]?.find((x) => x.id === rid);
            return target ? (
              // Opens the linked record, as in the table (#1942); beside it the row edits.
              <a key={rid} className="relation-chip" href={pageLocationHash({ pageId: linkedPage!, rowId: rid })} onClick={(e) => openRelated(e, linkedPage!, rid)}>
                {target.icon && <PageIcon name={target.icon} size={14} className="relation-icon" />}
                {linkedTitle(target, linkedPage, labelContext) || t("Ohne Titel", "Untitled")}
              </a>
            ) : (
              <span key={rid} className="relation-chip muted">
                {t("Nicht verfügbar", "Not available")}
              </span>
            );
          })}
        </span>
      );
    if (f.type === "text" || f.type === "aliases") return <span className="record-value-text">{cellText(v)}</span>;
    // Its name is beside it already.
    if (f.type === "checkbox") return display(r, f);
    return display(r, f, "button");
  }
  function recordPropertyValue(r: Row, f: Field) {
    const v = r.cells[f.id];
    const locked = !rowEditable(r) || fieldLocked(r, f);
    // One tap changes these.
    if (f.type === "checkbox" || f.type === "checklist" || (f.type === "number" && f.rollupDisplay === "rating"))
      return (
        <span className={`record-value-direct record-value-${f.type}`}>
          <CellInput field={f} value={v} members={members} related={related} schemas={labelContext.schemas} disabled={locked} onChange={(next) => updateCell(r, f, next)} keepRequired={requiredIn(f, r.cells, fields)} />
        </span>
      );
    if (locked)
      return (
        <span className="record-value readonly">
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
              <span className="phone-date-value">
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
              timeFormat={f.timeFormat}
              onChange={(next) => updateCell(r, f, next)}
              reminder={reminder}
              onDone={done}
              extras={
                more && (
                  <>
                    {more.canAddRecurrence && (
                      <button
                        type="button"
                        className="phone-row phone-row-button"
                        onClick={() => {
                          setAddedExtras((x) => ({ ...(x?.rowId === r.id ? x : {}), rowId: r.id, recurrence: true, open: "recurrence" }));
                          leave();
                        }}
                      >
                        <span className="phone-row-label">
                          <RecurrenceIcon size={18} aria-hidden />
                          <span>{t("Wiederholung", "Recurrence")}</span>
                        </span>
                        <Plus size={16} className="phone-row-chevron" aria-hidden />
                      </button>
                    )}
                    {more.canAddRepeat && (
                      <button
                        type="button"
                        className="phone-row phone-row-button"
                        onClick={() => {
                          setAddedExtras((x) => ({ ...(x?.rowId === r.id ? x : {}), rowId: r.id, repeat: true, open: "repeat" }));
                          leave();
                        }}
                      >
                        <span className="phone-row-label">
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
    // What the panel of a date can add below it.
    const opened = f.type === "date" && r.id === selected?.id;
    const canAddReminder = opened && validDateValue(v) && !reminderRow(r, f);
    const added = opened && f.id === firstDateId ? dateExtras : null;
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
        links={isLinkField(f.type) ? <LinkValue type={f.type as LinkFieldType} value={cellText(v)} icon={showsLinkIcon(f)} /> : f.type === "files" ? recordFileLinks(v) : f.type === "relation" ? recordValueDisplay(r, f) : undefined}
        wide={f.type === "relation" || f.type === "files" || isFormattedText(f, fields)}
        editor={(done, leave) => (
          <>
          <CellInput
            field={f}
            value={v}
            members={members}
            related={related}
            schemas={labelContext.schemas}
            links
            editing
            onCancel={done}
            formatted={isFormattedText(f, fields)}
            multiline
            optionPicker={optionPicker(f)}
            relationCreate={relationCreate(f)}
            relationFilter={relationFilter(f)}
            relationOrder={relationOrderOf(f)}
            onChange={(next, from) => {
              const result = updateCell(r, f, next, from);
              if (closes) done();
              return result;
            }}
            keepRequired={requiredIn(f, r.cells, fields)}
            upload={uploadFile}
            files={data.files}
          />
          {(canAddReminder || added?.canAddRecurrence || added?.canAddRepeat) && (
            // Not set yet, so no rows of their own (#521, #2080): added here.
            <span className="record-date-more">
              {canAddReminder && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setAddedExtras((x) => {
                      const own = x?.rowId === r.id ? x : null;
                      return { ...own, rowId: r.id, reminders: [...(own?.reminders ?? []), f.id], open: `reminder:${f.id}` };
                    });
                    leave();
                  }}
                >
                  <Plus size={13} aria-hidden /> {t("Erinnerung", "Reminder")}
                </button>
              )}
              {added?.canAddRecurrence && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setAddedExtras((x) => ({ ...(x?.rowId === r.id ? x : {}), rowId: r.id, recurrence: true, open: "recurrence" }));
                    leave();
                  }}
                >
                  <Plus size={13} aria-hidden /> {t("Wiederholung", "Recurrence")}
                </button>
              )}
              {added?.canAddRepeat && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setAddedExtras((x) => ({ ...(x?.rowId === r.id ? x : {}), rowId: r.id, repeat: true, open: "repeat" }));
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
  function card(r: Row, groupKey?: string) {
    const rows = cardRows(cardFields(visibleFields, r.cells, [fields[0].id]));
    // Read out with the title, as when the whole card was the button.
    const about = rows.length ? `${cardIds}${r.id}-${encodeURIComponent(groupKey ?? "")}` : undefined;
    return (
      <div
        key={r.id}
        className={`record-card-wrap ${dropClass(r, groupKey)}${timerField ? " has-row-timer" : ""}${visibleFields.some(isButton) ? " has-record-buttons" : ""}`}
        data-row-id={r.id}
        data-row-group={groupKey}
      >
        {/* The title is the button that opens the record, and the links of
            its properties stand beside it, not in it (#2081). A click on
            the rest of the card opens it too. */}
        <div
          className="record-card opener-area"
          // The mouse drags the whole card; fingers scroll over it and use
          // the handle.
          onPointerDown={(e) => {
            if (e.pointerType === "touch") return;
            if (plainBoard && groupKey !== undefined) beginCardDrag(e, r, groupKey);
            else beginRowDrag(e, r, groupKey, "none");
          }}
          onClick={(e) => {
            focusOpener(e);
            setRowId(r.id);
          }}
        >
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
          <strong>
            <button type="button" className="card-opener" aria-describedby={about}>
              {r.icon && <PageIcon name={r.icon} size={16} className="row-icon" />}
              {recordTitleText(r) || t("Ohne Titel", "Untitled")}
            </button>
          </strong>
          {/* Every visible property with a value (#130) in fixed lines
              (#1014): related records, people, dates, the rest; a checkbox
              ticked or not (#1823). A hidden date stays hidden like any
              other property (#1822). */}
          {rows.length > 0 && (
            <div className="card-properties" id={about}>
              {rows.map((row) => (
                <div key={row.kind} className={`card-row card-row-${row.kind}`}>
                  {row.fields.map((f) => (
                    <span key={f.id}>
                      {display(r, f, "button")}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          )}
          {/* Room for the time tracking button (#963). */}
          {timerField && <span className="card-bottom" aria-hidden="true" />}
          <span className="card-open" aria-hidden="true">
            <ArrowSquareOut size={14} />
          </span>
        </div>
        {recordButtons(r, visibleFields)}
        {timerButton(r, recordTitleText(r) || t("Ohne Titel", "Untitled"))}
        {editable && orderHandle(r, groupKey)}
      </div>
    );
  }

  function recurrenceControl(row: Row) {
    const rule = parseRecurrence(row.recurrence);
    const save = (next: Recurrence | null) =>
      act({
        action: "row.recurrence",
        rowId: row.id,
        version: row.version,
        recurrence: next,
      });
    const base: Recurrence = rule || { freq: "weekly", interval: 1 };
    // The earliest date of the record: each of them can repeat.
    const seriesStart = fields
      .filter((f) => f.type === "date")
      .map((f) => String(row.cells[f.id] ?? "").slice(0, 10))
      .filter(validDateValue)
      .sort()[0];
    return (
      <div className="row-property recurrence-property">
        <span className="row-property-name">
          <RecurrenceIcon size={13} aria-hidden />
          <span className="row-property-label">{t("Wiederholung", "Recurrence")}</span>
        </span>
        {rowEditable(row) ? (
          // Compact like the properties (#519, #521): the rule as text,
          // its controls on click.
          <span className="row-property-value">
            <RecordPropertyValue
              name={t("Wiederholung", "Recurrence")}
              autoOpen={openExtra === "recurrence"}
              text={rule ? recurrenceText(rule, t) : ""}
              emptyText={t("Keine", "None")}
              display={rule ? recurrenceText(rule, t) : null}
              editor={() => (
                <span className="recurrence-choice">
                  <Select
                    aria-label={t("Wiederholung", "Recurrence")}
                    disabled={!rowEditable(row)}
                    value={rule?.freq || ""}
                    onChange={(e) =>
                      void save(
                        e.target.value
                          ? { ...base, freq: e.target.value as Recurrence["freq"] }
                          : null,
                      )
                    }
                  >
                    <option value="">{t("Keine", "None")}</option>
                    {Object.entries(recurrenceLabels).map(([key, [label]]) => (
                      <option key={key} value={key}>
                        {t(label)}
                      </option>
                    ))}
                  </Select>
                  {rule && (
                    <>
                      <label>
                        {t("Alle", "Every")}
                        <NumberInput
                          min={1}
                          max={99}
                          aria-label={t("Wiederholungsintervall", "Recurrence interval")}
                          disabled={!rowEditable(row)}
                          value={rule.interval}
                          onValue={(interval) => void save({ ...rule, interval })}
                        />
                        {t(recurrenceLabels[rule.freq][1])}
                      </label>
                      <label>
                        {t("Endet", "Ends")}
                        <input
                          type="date"
                          aria-label={t("Wiederholung endet am", "Recurrence ends on")}
                          disabled={!rowEditable(row)}
                          defaultValue={rule.until || ""}
                          onBlur={(e) => {
                            const until = e.target.value || undefined;
                            if (until !== rule.until)
                              void save({ ...rule, count: undefined, until });
                          }}
                        />
                      </label>
                      <label>
                        {t("Termin auslassen", "Skip occurrence")}
                        <SkipOccurrence
                          label={t("Termin auslassen am", "Skip occurrence on")}
                          disabled={!rowEditable(row)}
                          start={seriesStart}
                          onSkip={(date) => {
                            if (!rule.exclude?.includes(date))
                              void save({
                                ...rule,
                                exclude: [...(rule.exclude || []), date].sort(),
                              });
                          }}
                        />
                      </label>
                      {!!rule.exclude?.length && (
                        <span className="recurrence-exclusions">
                          {rule.exclude.map((date) => (
                            <button
                              key={date}
                              type="button"
                              className="chip"
                              disabled={!rowEditable(row)}
                              aria-label={t(`${date} wieder einplanen`, `Schedule ${date} again`)}
                              onClick={() =>
                                void save({
                                  ...rule,
                                  exclude: rule.exclude!.filter((d) => d !== date),
                                })
                              }
                            >
                              {date} ×
                            </button>
                          ))}
                        </span>
                      )}
                      <small className="muted">{recurrenceText(rule, t)}</small>
                    </>
                  )}
                </span>
              )}
            />
          </span>
        ) : (
          <span className="record-value readonly">
            {rule ? recurrenceText(rule, t) : <span className="record-value-empty">{t("Keine", "None")}</span>}
          </span>
        )}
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
          : t(`Erinnerung am ${new Date(target.epochMilliseconds).toLocaleString(
              LOCALE_TAG,
              clockOptions({
                timeZone: reminder.timeZone,
                dateStyle: "medium",
                timeStyle: "short",
              }),
            )}`, `Reminder on ${new Date(target.epochMilliseconds).toLocaleString(LOCALE_TAG, clockOptions({ timeZone: reminder.timeZone, dateStyle: "medium", timeStyle: "short" }))}`);
    const options: { value: string; label: string; disabled?: boolean }[] = [
      { value: "", label: t("Keine Erinnerung", "No reminder") },
      ...(reminder && !offsets.includes(reminder.offset)
        ? [{ value: String(reminder.offset), label: reminderLabel(reminder.offset, !isTimed(value)), disabled: true }]
        : []),
      ...offsets.map((o) => ({ value: String(o), label: reminderLabel(o, isTimed(value)) })),
    ];
    const change = async (next: string) => {
      setReminderBusy(true);
      try {
        await act({
          action: "reminder.set",
          rowId: row.id,
          fieldId: field.id,
          offset: next === "" ? null : Number(next),
          timeZone: reminder?.timeZone || browserZone(),
        });
      } finally {
        setReminderBusy(false);
      }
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
      onChange: (next) => void model.change(next),
    };
  }
  function reminderControl(row: Row, field: Field) {
    const model = reminderModel(row, field);
    if (!model) return null;
    const { reminder, value, options, hint, change, paused } = model;
    // Several dates with a reminder row: each says which one (#521).
    const rows = recordFields.filter((d) => d.type === "date" && reminderRow(row, d)).length;
    return (
      <label className="row-property reminder-property">
        <span className="row-property-name">
          <BellIcon size={13} aria-hidden />
          <span className="row-property-label">{reminderRowLabel(t("Erinnerung", "Reminder"), field.name, rows)}</span>
        </span>
        <span className={`reminder-choice${paused ? " paused" : ""}`}>
          <Select
            autoOpen={openExtra === `reminder:${field.id}`}
            aria-label={t(`Erinnerung für ${field.name}`, `Reminder for ${field.name}`)}
            disabled={reminderBusy || !validDateValue(value)}
            value={reminder ? String(reminder.offset) : ""}
            onChange={(e) => void change(e.target.value)}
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
  async function moveGroup(key: string, target: number) {
    if (!viewEditable) return;
    const order = moveGroupOrder(
      groups.map((g) => g.key),
      groupSettings.order,
      key,
      target,
    );
    if (!order) return;
    await updateView({
      groupSettings: { ...groupSettings, sort: "manual", order },
    });
  }
  function groupMoveButtons(group: DatabaseGroup, horizontal = false) {
    if (!viewEditable) return null;
    const index = groups.findIndex((g) => g.key === group.key);
    const Before = horizontal ? CaretLeft : CaretUp;
    const After = horizontal ? CaretRight : CaretDown;
    const before = horizontal ? t("nach links", "to the left") : t("nach oben", "up");
    const after = horizontal ? t("nach rechts", "to the right") : t("nach unten", "down");
    return (
      <span className="group-move">
        <button
          className="icon-button"
          aria-label={t(`Gruppe ${group.label} ${before} verschieben`, `Move group ${group.label} ${before}`)}
          title={t(`Gruppe ${before} verschieben`, `Move group ${before}`)}
          disabled={schemaBusy || index <= 0}
          onClick={() => void moveGroup(group.key, index - 1)}
        >
          <Before size={14} />
        </button>
        <button
          className="icon-button"
          aria-label={t(`Gruppe ${group.label} ${after} verschieben`, `Move group ${group.label} ${after}`)}
          title={t(`Gruppe ${after} verschieben`, `Move group ${after}`)}
          disabled={schemaBusy || index >= groups.length - 1}
          onClick={() => void moveGroup(group.key, index + 1)}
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
        if (drop) void reorderView(id, drop.id, drop.after);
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
        if (target) void moveColumn(id, target);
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
      onStart: () => !busyNow.current.schema,
      onMove: (point) => {
        const target = columnAt(point.x, point.y);
        setGroupDrop(target && target !== group.key ? target : null);
      },
      onDrop: (point) => {
        setGroupDrop(null);
        const target = columnAt(point.x, point.y),
          index = groups.findIndex((x) => x.key === target);
        if (target !== group.key && index >= 0) void moveGroup(group.key, index);
      },
      onCancel: () => setGroupDrop(null),
    });
  }
  // A group's calculations. With a single one the column is clear – the
  // footer shows the same calculation below it – so its name is only read
  // out (and in the tooltip); with several each says its column (#1347).
  function summaries(rows: Row[]) {
    const list = visibleFields.flatMap((f) => {
      const summary = rowsSummary(
        f,
        rows,
        calculationFor(view.calculations, f.id),
      );
      return summary ? [{ f, text: summaryText(summary, numberField(f, labelContext), t) }] : [];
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
  let tableRows = 1;
  function virtualRows(rows: Row[], render: (r: Row, at?: number) => ReactNode, key?: string, more = 0) {
    const from = tableRows + 1;
    tableRows += rows.length + more;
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
    render: (r: Row, key: string, at?: number) => ReactNode,
    table: boolean,
  ) {
    const list = subgroups.get(group.key);
    if (!list && virtual) return virtualRows(group.rows, (r, at) => render(r, group.key, at));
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
      tableRows++;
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
    render: (r: Row, key: string, at?: number) => ReactNode,
    table: boolean,
    key: string,
  ): ReactNode {
    const field = deeperFields[path.length - 2];
    if (!field) return virtual ? virtualRows(rows, (r, at) => render(r, key, at), key) : rows.map((r) => render(r, key));
    return databaseGroups(rows, field, related, members, undefined, labelContext)
      .filter((g) => g.rows.length)
      .map((g) => {
        const keys = [...path.map((p) => p.key), g.key],
          closed = collapsed(pathCollapseKey(keys)),
          header = deepHeader([...path, g], closed);
        tableRows++;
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
  // A group's name in its header: of a select or multi-select the option's
  // chip, as a board's columns have it (#2145), else plain text.
  function groupName(field: Field | undefined, group: DatabaseGroup) {
    const chip = !group.missing && group.value !== null && (field?.type === "select" || field?.type === "multiselect");
    return (
      <span className={group.missing ? "group-missing" : chip ? chipClass(field, group.label) : undefined} {...(chip ? optionData(field, group.label) : {})}>
        {chip && isTagField(field) && <TagSymbol icon={tagByName(tagOptions.tags, group.label).icon} />}
        {group.label}
      </span>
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
            void setGroupsCollapsed(
              [pathCollapseKey(path.map((p) => p.key))],
              !closed,
            )
          }
        >
          <CaretRight
            size={13}
            style={{ transform: closed ? undefined : "rotate(90deg)" }}
          />
          {groupName(deeperFields[level - 3], g)}
        </button>
        <span className="muted group-count">{g.rows.length}</span>
        <span className="group-summary">{summaries(g.rows)}</span>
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
    if (!field) return rows.map((r) => card(r, key));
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
                void setGroupsCollapsed([pathCollapseKey(keys)], !closed)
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
  // A gallery group's cards in the gallery's grid, a step at a time; below a
  // subgroup the levels 3 to 5 with their headers, as in tables and lists.
  // `key` is the group (and subgroup) moves address.
  function galleryCards(rows: Row[], path: DatabaseGroup[], key: string): ReactNode {
    const field = path.length > 1 ? deeperFields[path.length - 2] : undefined;
    if (!field) {
      const limitKey = path.length > 2 ? pathCollapseKey(path.map((p) => p.key)) : key;
      const limit = groupLimits[limitKey] ?? ROW_STEP;
      return (
        <>
          <div className={`gallery gallery-size-${galleryConfig.size}`}>{rows.slice(0, limit).map((r) => card(r, key))}</div>
          {rows.length > limit && (
            <MoreRows remaining={rows.length - limit} onMore={() => setGroupLimits((l) => ({ ...l, [limitKey]: limit + ROW_STEP }))} />
          )}
        </>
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
            void setGroupsCollapsed(
              [subgroupCollapseKey(group.key, sub.key)],
              !closed,
            )
          }
        >
          <CaretRight
            size={14}
            style={{ transform: closed ? undefined : "rotate(90deg)" }}
          />
          {groupName(subField, sub)}
        </button>
        <span className="muted group-count">{sub.rows.length}</span>
        <span className="group-summary">{summaries(sub.rows)}</span>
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
  function groupHeader(group: DatabaseGroup) {
    return (
      <div
        className="database-group-header"
        {...rowZone(group)}
      >
        {/* A table's group checkbox stands in the selection column, right
            above the rows' checkboxes and below "select all" (#1347): the
            same structure (handle's room, checkbox) as theirs. */}
        {editable && view.type === "table" && (
          <div className="row-selection-controls group-selection-controls">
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
            void setGroupsCollapsed([group.key], !collapsed(group.key))
          }
        >
          <CaretRight
            size={16}
            style={{
              transform: collapsed(group.key) ? undefined : "rotate(90deg)",
            }}
          />
          {groupName(groupField, group)}
        </button>
        <span className="muted group-count">{group.rows.length}</span>
        <span className="group-summary">{summaries(group.rows)}</span>
        {groupMoveButtons(group)}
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
  // The keys of the table (#2033): the arrows, Home and End move between the
  // cells, Enter and F2 do what a click on the cell does, Space ticks a
  // checkbox; on the row itself Enter opens it. Typing in a cell editor, also
  // in a list it shows elsewhere on the page, is left alone.
  function rowKeyDown(e: React.KeyboardEvent<HTMLTableRowElement>, r: Row) {
    const row = e.currentTarget,
      target = e.target as HTMLElement;
    if (e.defaultPrevented || e.altKey || !row.contains(target)) return;
    // Only inside the row: a linked database stands in a document's editor.
    if (row.contains(target.closest("input:not([type=checkbox]), textarea, select, [contenteditable=true], .inline-cell"))) return;
    const { key } = e,
      jump = e.ctrlKey || e.metaKey,
      column = columnOf(row, target);
    if (key === "ArrowDown" || key === "ArrowUp") {
      const by = key === "ArrowDown" ? 1 : -1;
      // A long table draws only a part of its rows (#1417).
      let next = rowBeside(boardRef.current, row, by);
      if (next === undefined) {
        const beside = () => {
          const rows = drawnRows();
          return rows[rows.indexOf(row) + by];
        };
        if (by > 0) drawGroup(row, false);
        next = beside();
        if (by < 0 && next && drawGroup(next, true)) next = beside();
      }
      if (next) toRow(next, column);
      else if (by > 0 || !focusHeading(row.closest("table")!, column)) return;
      e.preventDefault();
    } else if (jump && (key === "Home" || key === "End")) {
      e.preventDefault();
      toRow(endOfTable(key === "End") ?? row, column);
    } else if (!jump && moveInRow(row, column, key)) e.preventDefault();
    else if (key === "Enter" && target === row) {
      e.preventDefault();
      setRowId(r.id);
    } else if (!jump && (key === "Enter" || key === "F2" || key === " ")) {
      const cell = target.closest("td");
      if (!cell) return;
      const own = cellTarget(cell);
      // Buttons and links in the cell keep their Enter and Space.
      if (target !== cell && (key === "F2" ? own !== cell && target !== own : target !== own || own.matches("button"))) return;
      if (key === " ") {
        const f = own === cell ? visibleFields[column - (editable ? 1 : 0)] : undefined;
        if (f?.type !== "checkbox" || !rowEditable(r) || fieldLocked(r, f)) return;
      }
      e.preventDefault();
      if (!e.repeat) own.click();
    }
  }
  // From a column's heading down into the column.
  function headKeyDown(e: React.KeyboardEvent<HTMLTableSectionElement>) {
    const cell = (e.target as Element).closest("th");
    if (e.key !== "ArrowDown" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !cell || !e.currentTarget.contains(cell)) return;
    const first = endOfTable(false);
    if (!first) return;
    e.preventDefault();
    toRow(first, cell.cellIndex);
  }
  const drawnRows = () => [...(boardRef.current?.querySelectorAll<HTMLElement>("tr[data-row-id]") || [])];
  // A group draws its records in steps (MoreRows): from `row`, the last one
  // drawn, the keys go on to the next step, and from below to its real end.
  const drawGroup = (row: HTMLElement, whole: boolean) => {
    const key = row.dataset.rowGroup;
    if (key === undefined || !row.nextElementSibling?.matches(".more-rows-row")) return false;
    flushSync(() => setGroupLimits((l) => ({ ...l, [key]: whole ? Number.MAX_SAFE_INTEGER : (l[key] ?? ROW_STEP) + ROW_STEP })));
    return true;
  };
  const endOfTable = (last: boolean) => {
    // Drawn in steps (MoreRows): the last row needs all of them.
    if (last && !virtual && !grouped && shown.length > rowLimit) flushSync(() => setRowLimit(shown.length));
    const end = () => endRow(boardRef.current, last) ?? drawnRows().at(last ? -1 : 0);
    const row = end();
    return last && row && drawGroup(row, true) ? end() : row;
  };
  // The docked record follows the row.
  function toRow(row: HTMLElement, column: number) {
    focusCell(row as HTMLTableRowElement, column);
    if (docked && row.dataset.rowId) setRowId(row.dataset.rowId);
  }
  function tableRow(r: Row, groupKey?: string, tree?: { depth: number; children: number }, at?: number) {
    const title = recordTitleText(r) || t("Ohne Titel", "Untitled");
    return (
      <tr
        key={r.id}
        role="row"
        aria-rowindex={at}
        tabIndex={-1}
        className={`${selection.has(r.id) ? "row-selected" : ""} ${dropClass(r, groupKey)}`}
        data-row-id={r.id}
        data-row-group={groupKey}
        onKeyDown={(e) => rowKeyDown(e, r)}
      >
        {editable && (
          <td role="gridcell" className="selection-cell sticky-col" style={{ left: 0 }}>
            <div className="row-selection-controls">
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
            role="gridcell"
            tabIndex={-1}
            onFocus={(e) => (focusedCell.current = editingCell?.touch ? null : { rowId: r.id, fieldId: f.id, groupKey, el: e.target })}
            className={`${stickyCell(f, i).className}${wraps(f) ? " wrap-cell" : ""}${aiStatus.fresh.has(`${r.id}:${f.id}`) ? " ai-filled" : ""}`.trim() || undefined}
            style={stickyCell(f, i).style}
            title={lockedTitle(f, r)}
            onClick={(e) => {
              // A thumbnail opens its image (#1311), not the cell.
              if ((e.target as Element).closest?.(".file-thumb")) return;
              if (
                !rowEditable(r) ||
                f.id === fields[0].id ||
                computedTypes.includes(f.type) ||
                fieldLocked(r, f)
              )
                setRowId(r.id);
              else if (f.type === "checkbox")
                void updateCell(r, f, !r.cells[f.id]);
              else {
                cellOpenedByClick.current = true;
                setEditingCell({ rowId: r.id, fieldId: f.id, groupKey, touch: touched() });
              }
            }}
          >
            {editingCell?.rowId === r.id &&
            editingCell?.fieldId === f.id &&
            editingCell?.groupKey === groupKey &&
            f.type === "date" &&
            !narrow ? (
              // A date opens its whole editor next to the cell (#607): in
              // the cell it was clipped by narrow columns and, with a time,
              // spilled out of the row. On phones: cellDateSheet.
              <CellPopover label={f.name} display={display(r, f)} onClose={() => setEditingCell(null)}>
                {(active) => (
                  <CellInput
                    field={f}
                    value={r.cells[f.id]}
                    members={members}
                    related={related}
                    schemas={labelContext.schemas}
                    onChange={(v, from) => (active() ? updateCell(r, f, v, from) : undefined)}
                    keepRequired={requiredIn(f, r.cells, fields)}
                  />
                )}
              </CellPopover>
            ) : editingCell?.rowId === r.id &&
              editingCell?.fieldId === f.id &&
              editingCell?.groupKey === groupKey &&
              f.type !== "date" ? (
              <InlineCellEditor
                // Only this cell's edit ends (another may be open by now).
                onClose={() => closeCell(r.id, f.id, groupKey)}
                touch={editingCell.touch}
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
                  related={related}
                  schemas={labelContext.schemas}
                  // A multi-select's search stays open for more (#423), several people (#535), linked records (#1941) and a checklist too.
                  onChange={(v, from) => updateCell(r, f, v, from, f.type === "checklist" || (f.type === "multiselect" && !f.tagOptions) || isMultiPerson(f) || (f.type === "relation" && !f.parent))}
                  keepRequired={requiredIn(f, r.cells, fields)}
                  upload={editable ? uploadFile : undefined}
                  files={data.files}
                  links
                  editing
                  formatted={isFormattedText(f, fields)}
                  optionPicker={optionPicker(f)}
                  relationCreate={relationCreate(f)}
                  relationFilter={relationFilter(f)}
                  relationOrder={relationOrderOf(f)}
                  onCancel={() => closeCell(r.id, f.id, groupKey)}
                />
              </InlineCellEditor>
            ) : (
              <span
                className={f.id === fields[0].id ? "title-cell" : wraps(f) ? (f.type === "files" ? "cell-wrap cell-files" : "cell-wrap") : ""}
                style={tree && f.id === fields[0].id ? { paddingLeft: tree.depth * 18 } : undefined}
              >
                {tree && f.id === fields[0].id && (
                  <button
                    type="button"
                    className="tree-toggle"
                    aria-label={
                      treeCollapsed.has(r.id)
                        ? tree.children === 1 ? t("1 Unteraufgabe zeigen", "Show 1 subtask") : t(`${tree.children} Unteraufgaben zeigen`, `Show ${tree.children} subtasks`)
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
                  <button
                    type="button"
                    className="row-title-link"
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
                    {r.icon && <PageIcon name={r.icon} size={15} className="row-icon" />}
                    <span className="row-title-text">{display(r, f)}</span>
                    {contentTip(r) && (
                      // The record has content (#1096): the start of its
                      // preview on hover; a click opens the record, as on
                      // the title.
                      <span className="row-content-mark" title={contentTip(r)}>
                        <TextAlignLeft size={13} aria-hidden="true" />
                      </span>
                    )}
                    <ArrowSquareOut size={14} className="row-open-mark" aria-hidden="true" />
                  </button>
                  {timerButton(r, title)}
                  </>
                ) : isLinkField(f.type) && rowEditable(r) && !fieldLocked(r, f) ? (
                  <LinkCellDisplay
                    type={f.type}
                    name={f.name}
                    value={cellText(r.cells[f.id])}
                    icon={showsLinkIcon(f)}
                    onEdit={() => setEditingCell({ rowId: r.id, fieldId: f.id, groupKey, touch: touched() })}
                  />
                ) : isMissing(f, r.cells, fields) ? (
                  // A required property without a value (#443).
                  <RequiredMissing />
                ) : f.type === "checkbox" && rowEditable(r) && !fieldLocked(r, f) ? (
                  // Its click reaches the cell, which ticks it.
                  <button type="button" role="checkbox" aria-checked={!!r.cells[f.id]} aria-label={`${f.name}: ${title}`} className={`check-display ${r.cells[f.id] ? "checked" : ""}`}>
                    {!!r.cells[f.id] && <Check size={12} weight="bold" aria-hidden />}
                  </button>
                ) : (
                  display(r, f, "cell", wraps(f) ? undefined : CELL_VALUES)
                )}
              </span>
            )}
          </td>
        ))}
        {editable && <td role="gridcell" />}
      </tr>
    );
  }
  function listRow(r: Row, groupKey?: string) {
    const line = listFields(visibleFields, r.cells, fields[0].id);
    const property = (f: Field) => <span key={f.id}>{display(r, f, "button", CELL_VALUES)}</span>;
    const about = `${cardIds}${r.id}-${encodeURIComponent(groupKey ?? "")}`;
    const read = [line.before.length && `${about}-before`, line.after.length && about].filter(Boolean).join(" ");
    return (
      <div
        key={r.id}
        className={`record-list-item ${dropClass(r, groupKey)}`}
        data-row-id={r.id}
        data-row-group={groupKey}
      >
        {editable && orderHandle(r, groupKey)}
        {/* As on a card (#2081): the title is the button. */}
        <div
          className="record-list-main opener-area"
          onClick={(e) => {
            focusOpener(e);
            setRowId(r.id);
          }}
        >
          {line.before.length > 0 && (
            <span className="record-list-properties record-list-before" id={`${about}-before`}>
              {line.before.map(property)}
            </span>
          )}
          <button type="button" className="record-list-title card-opener" aria-describedby={read || undefined}>
            {r.icon && <PageIcon name={r.icon} size={16} className="row-icon" />}
            {recordTitleText(r) || t("Ohne Titel", "Untitled")}
          </button>
          <span className="record-list-properties" id={about}>
            {/* Every visible property with a value: as many as fit into the
                line (#1825), three on phones (app/globals.css). */}
            {line.after.map(property)}
          </span>
        </div>
        {recordButtons(r, visibleFields)}
        {timerButton(r, recordTitleText(r) || t("Ohne Titel", "Untitled"))}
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
    return { label, menu, done: change.kind !== "reopen", run: () => void phoneSwipe(r, change) };
  }
  // The database's status (a choice): in the ⋯ menu as "Status ändern …".
  const phoneStatusField = [doneRule(fields, data.database.settings)?.field, ...phoneFields].find((f) => f?.type === "select" && !f.ai && !phoneReadOnly.includes(f.id));
  function phoneStatus(r: Row) {
    const f = phoneStatusField;
    if (!f || !rowEditable(r) || phoneLocked || fieldLocked(r, f)) return null;
    return {
      name: f.name,
      label: f.name.trim().toLowerCase() === "status" ? t("Status ändern …", "Change status …") : t(`„${f.name}“ ändern …`, `Change “${f.name}” …`),
      editor: (done: () => void) => phoneQuickEditor(f.id, r.cells[f.id], (value) => void updateCell(r, f, value), done),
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
        version: rowsNow.current.find((x) => x.id === r.id)?.version ?? r.version + 1,
        cells: { [change.field.id]: before ?? (change.field.type === "checkbox" ? false : null) },
      }),
    );
  }
  function phoneChips(r: Row) {
    const cells = phoneFields.some((f) => computedTypes.includes(f.type)) ? computedCells(r, fields, related, data.relatedSchemas) : r.cells;
    return phoneFields
      .filter((f) => !isEmptyValue(cells[f.id], f.type))
      .map((f) => (
        <span key={f.id} className="phone-card-chip" data-type={f.type}>
          {display({ ...r, cells }, f, "button")}
        </span>
      ));
  }
  function phoneCard(r: Row, groupKey?: string) {
    const menu = recordMenuActions(r);
    // Deleting ticks in the hand (lib/haptics.ts).
    const remove = menu.remove && (() => {
      haptic("warning");
      void act({ action: "row.delete", rowId: r.id });
    });
    return (
      <PhoneCard
        key={r.id}
        id={r.id}
        groupKey={groupKey}
        title={recordTitleText(r) || t("Ohne Titel", "Untitled")}
        icon={r.icon ? <PageIcon name={r.icon} size={16} className="row-icon" /> : undefined}
        chips={phoneChips(r)}
        // The view's choice of properties, else the visible buttons.
        buttons={recordButtons(r, Array.isArray(view.phoneFields) ? phoneFields : visibleFields)}
        selected={selection.has(r.id)}
        selecting={selection.size > 0}
        docked={dockedId === r.id}
        primary={phonePrimary(r)}
        status={phoneStatus(r)}
        actions={cardActions(t, { ...menu, remove })}
        menu={{ ...menu, remove }}
        onOpen={() => setRowId(r.id)}
        onSelect={(on) => selectRow(r, on)}
      />
    );
  }
  // The selection's bar: status, person and date, each with its editor.
  const phoneBulkFields: BulkField[] = (() => {
    if (!phoneCards || !chosenWritable || phoneLocked) return [];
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
  async function phoneBulkUpdate(fieldId: string, value: unknown) {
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
  const phoneEditor = (fieldId: string, value: unknown, onChange: (value: unknown) => void, done?: () => void) => {
    const f = fields.find((x) => x.id === fieldId);
    if (!f) return null;
    return (
      <CellInput
        key={f.id}
        field={f}
        value={value}
        members={members}
        related={related}
        schemas={labelContext.schemas}
        onChange={onChange}
        optionPicker={optionPicker(f)}
        // One choice in a sheet of its own: the options are there at once.
        editing={!!done}
        onCancel={done}
        relationCreate={relationCreate(f)}
        relationFilter={relationFilter(f)}
        relationOrder={relationOrderOf(f)}
        upload={uploadFile}
        files={data.files}
        formatted={isFormattedText(f, fields)}
        commit="change"
      />
    );
  };
  // Quick add (#992): each property in a sheet of its own – the date sheet
  // for dates; one choice (a status, a person) closes it at once.
  const phoneQuickEditor = (fieldId: string, value: unknown, onChange: (value: unknown) => void, done: () => void) => {
    const f = fields.find((x) => x.id === fieldId);
    if (!f) return null;
    if (f.type === "date")
      return <PhoneDatePanel name={f.name} value={value} allowTime={!f.noTime} timeFormat={f.timeFormat} onChange={(next) => onChange(next || undefined)} onDone={done} />;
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
        <div className="phone-sheet-footer">
          <button type="button" className="button primary" onClick={done}>
            {t("Fertig", "Done")}
          </button>
        </div>
      </>
    );
  };
  // A value chosen in quick add, as the row shows it.
  const phoneQuickPreview = (fieldId: string, value: unknown) => {
    const f = fields.find((x) => x.id === fieldId);
    if (!f || isEmptyValue(value, f.type)) return null;
    return display({ id: "", cells: { [f.id]: value }, version: 0 } as unknown as Row, f, f.type === "checkbox" ? undefined : "button");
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
        templates={
          data.rowTemplates?.length
            ? (chosen, choose) => (
                <RecordTemplateMenu templates={data.rowTemplates} view={view} onPick={choose} onDefault={setViewTemplate}>
                  <button type="button" className="phone-row phone-row-button">
                    <span className="phone-row-label">
                      <FileText size={18} aria-hidden />
                      <span>{t("Vorlage", "Template")}</span>
                    </span>
                    <span className="phone-row-value">
                      {(chosen === undefined ? viewTemplate(view, data.rowTemplates) : data.rowTemplates.find((x) => x.id === chosen))?.name ?? t("Leerer Eintrag", "Empty record")}
                    </span>
                    <CaretRight size={15} className="phone-row-chevron" aria-hidden />
                  </button>
                </RecordTemplateMenu>
              )
            : undefined
        }
        onSave={(title, values, template) => createRow(quickAddCells(fields, title, values), false, template)}
      />
    );
  }
  function phoneList() {
    const groupedCards = grouped && !treeParent;
    const all = groupedCards ? [] : viewOrder();
    return (
      <section className="phone-cards" aria-busy={paging.stale || undefined} aria-label={t(`${view.name} – Karten`, `${view.name} – cards`)}>
        {groupedCards
          ? groups
              .filter((g) => g.rows.length || !groupSettings.hideEmpty)
              .map((g) => {
                const folded = phoneFolds.folded(g.key);
                const limit = groupLimits[g.key] ?? ROW_STEP;
                const value = g.value === null || g.value === undefined ? "" : String(g.value);
                return (
                  <section key={g.key} className={`phone-group${folded ? " folded" : ""}`} aria-label={g.label}>
                    <PhoneGroupHeader
                      label={g.label}
                      count={g.rows.length}
                      folded={folded}
                      onFold={(next) => phoneFolds.setFolded(g.key, next)}
                      chip={groupField && value && (groupField.type === "select" || groupField.type === "multiselect") ? <span className={chipClass(groupField, value)}>{g.label}</span> : undefined}
                    />
                    {!folded && (
                      <div className="phone-group-cards">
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
              {paging.window && shownCount > data.rows.length && <MoreRows auto remaining={shownCount - data.rows.length} onMore={() => void paging.loadMore()} />}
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
            onMove={chosenWritable && !phoneLocked ? () => setTransfer({ rowIds: [...selection.keys()], mode: "move" }) : undefined}
            onDelete={chosenWritable && !phoneLocked ? () => void recordsAction([...selection.keys()], "delete") : undefined}
            onClear={() => setSelection(new Map())}
          />
        )}
      </section>
    );
  }
  // The database's ⋯; on phones pinned beside the row of tools.
  function databaseTools(extra?: ReactNode) {
    if (!editable) return null;
    return (
      <DatabaseTools
        extra={extra}
        onAddProperty={allowFieldChanges ? () => openPropertiesRef.current() : undefined}
        // Not in an embedded view: the source database has it.
        onCheckLinks={editable && data.sourceVersion === undefined && fields.some((f) => f.type === "url") ? () => setLinkCheck(true) : undefined}
        page={page}
        database={data.database}
        members={members}
        editable={editable}
        act={act}
        onTemplates={() => setManageTemplates(true)}
        templates={data.rowTemplates}
        databases={pages.filter((p) => p.kind === "database" && !p.deleted_at && p.workspace_id === page.workspace_id).map((p) => ({ id: p.id, title: p.title, space_id: p.space_id, parent_id: p.parent_id }))}
      />
    );
  }
  // What the export menu offers (components/record-export.tsx).
  function exportOptions(): ComponentProps<typeof DatabaseExportMenu> {
    return {
      pageId: page.id,
      title: page.title,
      onError,
      onQrLabels: () => setQrLabels({ rowIds: selection.size ? [...selection.keys()] : null }),
      // A PDF file from the server (#1205): the selected records, else
      // the view's – in the order shown when every record is loaded
      // (also grouped), else filtered, sorted and searched on the server.
      selected: selection.size,
      onPdfTemplates: editable && data.sourceVersion === undefined && data.role !== "viewer" ? () => setPdfTemplates(true) : undefined,
      onPdf:
        data.sourceVersion === undefined
          ? () => {
              const shownIds = viewOrder(selection.size ? selection : undefined).map((r) => r.id);
              const target = selection.size
                ? { pageId: page.id, rowIds: data.rowsPaged ? [...selection.keys()] : shownIds }
                : !data.rowsPaged && shownIds.length && shownIds.length <= PDF_MAX_RECORDS
                  ? { pageId: page.id, rowIds: shownIds }
                  : { pageId: page.id, viewId: view.id, query: appliedQuery };
              requestPrint({
                kind: "book",
                download: true,
                templates: { workspaceId: page.workspace_id, databaseId: page.id },
                run: (options, templateId, watch) => downloadPdf(target, options, `${exportName(page.title)}.pdf`, templateId, watch),
              });
            }
          : undefined,
      // The records' content as a column (#1096): read by the server
      // with the reader's rights – not in an embedded view, whose
      // views the source database does not have.
      contentColumn: data.sourceVersion === undefined,
      onCsv: (content) =>
        paging.window || content
          ? // Every record of the view, written by the server (lib/row-window.ts).
            void (content ? flushOpenDocuments() : Promise.resolve())
              .then(() => downloadExport(paging.csvUrl(viewCsvFields(view, fields, visibleFields).map((f) => f.id), content), `${page.title}.csv`))
              .catch((error) => onError(error instanceof Error ? error.message : String(error)))
          : download(
              `${page.title}.csv`,
              // The view's columns, people and records by name (lib/database-csv.ts).
              databaseCsv(viewCsvFields(view, fields, visibleFields), fields, shown, csvContext()),
              "text/csv",
            ),
    };
  }
  const contactsOptions = () => ({ pageId: page.id, title: page.title, editable, selected: [...selection.keys()], onChanged: onRefresh, onError });
  const newRecordButton = () =>
    withTemplates(
      <button className="button primary compact" onClick={() => createRow()}>
        {!phoneEmbed && <Plus size={16} />}
        {t("Neu", "New")}
      </button>,
    );
  const summarize = () => {
    if (aiSummarize === "ok") setAiSummary({ pageId: page.id, rowIds: shown.map((r) => r.id), title: `${page.title} · ${view.name}`, kind: "database" });
  };
  const serialMailOffered = () => editable && data.sourceVersion === undefined && !!mailClient()?.boot.serial && fields.some((f) => f.type === "email");
  // The toolbar's actions on the right (AI summary, export, import, new,
  // the ⋯); on phones with cards in the tools row, without the ⋯.
  function toolbarRightItems(tools = true) {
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
              onClick={summarize}
            >
              <Sparkle size={17} />
            </button>
          )}
          <DatabaseExportMenu {...exportOptions()} />
          {serialMailOffered() && (
            <button
              className="database-serial-mail"
              aria-label={t("An diese Ansicht senden …", "Send to this view …")}
              title={t("An diese Ansicht senden … – eine Mail je Eintrag", "Send to this view … – one mail per record")}
              onClick={() => setSerialMail(true)}
            >
              <EnvelopeSimple size={17} />
            </button>
          )}
          {recordLayout.card === "contact" && <ContactsMenu {...contactsOptions()} />}
          {editable && onSortInbox && (
            <button className="button compact database-sort-inbox" onClick={onSortInbox} aria-label={t("Eingang sortieren", "Sort the inbox")}>
              <TrayArrowDown size={16} aria-hidden="true" />
              <span className="database-sort-label">{t("Sortieren", "Sort")}</span>
            </button>
          )}
          {editable && (
            <>
              <DatabaseImportMenu onTable={() => importRef.current?.click()} onFiles={onFilesPick} />
              {/* A database page on phones: the bottom bar's "+" (quick add)
                  instead (#1606). */}
              {!phoneBar && newRecordButton()}{" "}
              {tools && databaseTools()}
            </>
          )}
      </>
    );
  }
  // The body of a phone's open sheet: the toolbar's own panels.
  function phoneSheetBody(sheet: Exclude<PhoneSheet, null>) {
    return sheet === "search" ? (
      <>
        <SearchScope fields={withoutButtons(fields)} value={searchField} onChange={setSearchIn} />
        <p className="phone-search-count muted" role="status">
          {shownCount === 1 ? t("1 Eintrag", "1 record") : t(`${shownCount} Einträge`, `${shownCount} records`)}
        </p>
      </>
    ) : sheet === "filter" && quiet ? (
      // Whoever may not change the view filters it for themselves (#1347).
      <PersonalFilterBar
        view={view}
        fields={fields}
        rows={data.rows}
        related={related}
        relatedSchemas={data.relatedSchemas}
        members={members}
        personal={personal && !paging.window ? personal : undefined}
        onChange={changePersonal}
        onAdvanced={(index) => {
          setPhoneSheet(null);
          setPersonalAdvanced(index);
        }}
      />
    ) : sheet === "filter" ? (
      <FilterChipBody
        view={view}
        fields={fields}
        rows={data.rows}
        related={related}
        relatedSchemas={data.relatedSchemas}
        members={members}
        me={userId}
        partial={!!data.rowsPaged}
        editable={viewEditable}
        save={(filterGroup) => updateView({ filters: [], filterGroup })}
        onAdvanced={() => {
          setFilterStart(undefined);
          setPhoneSheet(null);
          setFilterOpen(true);
        }}
        start={filterStart}
        phone={{
          onDone: () => {
            setFilterStart(undefined);
            setPhoneSheet(null);
          },
        }}
      />
    ) : sheet === "sort" ? (
      <SortChipBody view={view} fields={fields} editable={viewEditable} updateView={updateView} phone />
    ) : sheet === "properties" ? (
      <PropertiesChipBody
        view={view}
        fields={fields}
        editable={viewEditable}
        updateView={updateView}
        onConfigure={() => {
          setPhoneSheet(null);
          setConfig(true);
        }}
      />
    ) : (
      <GroupChipBody
        view={view}
        fields={fields}
        editable={viewEditable}
        groupSettings={groupSettings}
        updateView={updateView}
        onConfigure={() => {
          setPhoneSheet(null);
          setConfig(true);
        }}
      />
    );
  }
  const openPhoneSheet = (next: PhoneSheet) => {
    setFilterStart(undefined);
    setPhoneSheet(next);
  };
  // The button at the sheet's foot, while there is something to remove.
  const resetPhoneSheet = () =>
    !viewEditable
      ? undefined
      : phoneSheet === "sort" && sortChipLabel(view, fields, t).active
        ? () => void updateView({ sorts: [] })
        : phoneSheet === "group" && groupChipLabel(view, fields, t).active
          ? () => void updateView({ groupBy: undefined, subGroupBy: undefined, groupLevels: undefined, groupSettings: { ...groupSettings, collapsed: [], order: [] } })
          : undefined;
  // A table's date cell on phones: the date sheet of the record (#2063).
  function cellDateSheet() {
    const f = narrow && editingCell ? fields.find((x) => x.id === editingCell.fieldId && x.type === "date") : undefined;
    const r = f && data.rows.find((x) => x.id === editingCell!.rowId);
    if (!f || !r) return null;
    const close = () => setEditingCell(null);
    return (
      <Modal sheet open title={t(`${f.name} ändern`, `Change ${f.name}`)} onClose={close} className="phone-quick-field-sheet">
        <PhoneDatePanel
          name={f.name}
          value={r.cells[f.id]}
          allowTime={!f.noTime}
          timeFormat={f.timeFormat}
          onChange={(next) => updateCell(r, f, next, undefined, true)}
          reminder={phoneReminder(r, f)}
          onDone={close}
        />
      </Modal>
    );
  }
  // The one row of a database inside a page (components/database-phone-embed.tsx).
  function phoneEmbedTools() {
    const chips = {
      sort: sortChipLabel(view, fields, t),
      filter: quiet && personalActive ? { label: t("eigene Filter aktiv", "your own filters active"), active: true } : filterChipLabel(view, t),
      group: groupChipLabel(view, fields, t),
      properties: propertiesChipLabel(view, fields, t),
    };
    const entry = (icon: ReactNode, label: string, onSelect: () => void, blocked?: string) => (
      <Dropdown.Item className="dropdown-item" disabled={!!blocked} title={blocked} onSelect={onSelect}>
        {icon}
        <span>{label}</span>
      </Dropdown.Item>
    );
    return (
      <PhoneEmbedTools
        query={query}
        onSearch={view.type === "study" ? undefined : () => openPhoneSheet("search")}
        tools={viewToolsOf(view.type, viewEditable).map((id) => ({ id, set: chips[id].active ? chips[id].label : undefined }))}
        onTool={openPhoneSheet}
        folds={grouped && view.type === "table" ? { busy: schemaBusy, fold: (collapsed) => void setGroupsCollapsed(groups.map((g) => g.key), collapsed) } : undefined}
        onConfigure={viewEditable ? () => setConfig(true) : undefined}
      >
        {editable && newRecordButton()}
        <PhoneEmbedMore
          menu={databaseTools}
          exports={exportOptions()}
          contacts={recordLayout.card === "contact" ? contactsOptions() : undefined}
          items={
            <>
              {aiSummarize !== "hidden" && entry(<Sparkle />, t("Mit KI zusammenfassen", "Summarise with AI"), summarize, aiSummarize === "blocked" ? aiBlockedHint : undefined)}
              {serialMailOffered() && entry(<EnvelopeSimple />, t("An diese Ansicht senden …", "Send to this view …"), () => setSerialMail(true))}
              {editable && entry(<UploadSimple />, t("Importieren …", "Import …"), () => importRef.current?.click())}
            </>
          }
        />
      </PhoneEmbedTools>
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
          return { id: v.id, name: v.name, description: v.description, icon: <Icon size={15} aria-hidden /> };
        })}
        current={view.id}
        onViewMenu={viewEditable ? (id) => openViewMenu(id, { x: 0, y: 0 }) : undefined}
        onView={(id) => {
          if (id === view.id) return;
          switchView(id);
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
        onSheet={openPhoneSheet}
        active={{ filter: filter.active || (quiet && personalActive), sort: sort.active, group: group.active }}
        filterChips={filterChips(filterGroup).map((chip) => ({ ...chip, text: filterChipText(chip, fields, t, members, recordNames(chip.field, labelContext, t)) }))}
        onRemoveFilter={viewEditable ? (index) => void updateView({ filters: [], filterGroup: withoutFilterChip(filterGroup, index) }) : undefined}
        query={query}
        onQuery={setQuery}
        onConfigure={viewEditable ? () => setConfig(true) : undefined}
        table={phoneTableView ? !phoneCards : undefined}
        onTable={phoneTableView ? (table) => setPhoneTable(view.id, table) : undefined}
        without={[
          // As the toolbar's chips (components/database-toolbar.tsx).
          ...(view.type === "study" ? (["search", "sort"] as const) : []),
          ...(["table", "list", "board", "gallery"].includes(view.type) ? [] : (["group"] as const)),
        ]}
        onReset={resetPhoneSheet()}
        extra={<span className="phone-tool-extra">{toolbarRightItems(false)}</span>}
        pinned={databaseTools()}
        sheetBody={phoneSheetBody}
      />
    );
  }

  return (
    <SprintContext.Provider value={data.database.settings?.sprints || []}>
    <div
      className={`${view.type === "study" ? "database study-view" : "database"}${backgroundDrop ? " database-drop" : ""}`}
      ref={boardRef}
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
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setBackgroundDrop(null);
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
        const target = e.target as HTMLElement;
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
        setRecordMenu({ x: e.clientX, y: e.clientY, rowIds });
      }}
    >
      {/* Pull to refresh on phones (#1354): a table or list opened as its page. */}
      {phoneLayout && routeNavigation && !compact && !record && (view.type === "table" || view.type === "list") && <PullToRefresh onRefresh={onRefresh} />}
      {backgroundDrop && (
        <div className="database-drop-hint" aria-hidden="true">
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
        <div className="database-compact-search">
          <SearchChip key={searchRequest} query={query} onQuery={setQuery} fields={withoutButtons(fields)} searchIn={searchField} onSearchIn={setSearchIn} startOpen onFold={() => setCompactSearch(false)} />
        </div>
      )}
      {/* Phones (#992, #1013): the same view chips and tools for the cards,
          the real table and every other view (#1605). */}
      {phoneBar && headTitle && <div className="database-compact-head database-compact-head-phone">{headTitle}</div>}
      {phoneBar && phoneTools()}
      {!compact && !phoneBar && (<CompactHead title={headTitle}>
      {/* The view tabs and, at the row's end, the search – in reading mode
          (and wherever the view may not be changed, #1347) with filter and
          sort as plain icons beside it, their details below the tabs. */}
      <div className={`database-tab-row${quiet ? " quiet" : ""}${phoneEmbed ? " phone-embed-row" : ""}`}>
        <ScrollFade className="database-tabs" role="group" aria-label={t("Ansichten", "Views")}>
          {viewTabs.shown.map((v) => {
            const Icon = viewIcons[v.type];
            if (renamingView === v.id && !phoneLayout)
              return (
                <span key={v.id} className="view-tab-rename">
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
                      if (name && name !== v.name) void renameView(v.id, name);
                    }}
                  />
                </span>
              );
            return (
              <button
                key={v.id}
                aria-current={v.id === view.id ? "true" : undefined}
                className={`${v.id === view.id ? "selected" : ""}${viewDrop?.id === v.id ? (viewDrop.after ? " view-drop-after" : " view-drop-before") : ""}${draggedView === v.id ? " dragging" : ""}`}
                {...described(v.name, v.description)}
                onClick={(e) => {
                  if (pressTab.swallowed()) return;
                  if (v.id !== view.id) switchView(v.id);
                  // A mouse has shown it already.
                  else if (v.description && (e.nativeEvent as PointerEvent).pointerType !== "mouse") showDescription(e.currentTarget, v.name, v.description);
                }}
                onDoubleClick={() => viewEditable && setRenamingView(v.id)}
                // A right-click, or a finger held on the tab (touch screens
                // send no right-click; Android's own one comes after it).
                onContextMenu={viewEditable ? pressTab.bind(v.id).onContextMenu : undefined}
                data-view-id={v.id}
                onPointerDown={(e) => {
                  if (viewEditable) pressTab.bind(v.id).onPointerDown(e);
                  beginViewDrag(e, v.id);
                }}
                onPointerMove={pressTab.bind(v.id).onPointerMove}
                onPointerUp={pressTab.bind(v.id).onPointerUp}
                onPointerCancel={pressTab.bind(v.id).onPointerCancel}
                onTouchEnd={pressTab.bind(v.id).onTouchEnd}
              >
                <Icon size={17} />
                {v.name}
                {v.default && views.length > 1 && (
                  <Star className="view-default-mark" size={11} weight="fill" aria-hidden />
                )}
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
                          switchView(v.id);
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
            <button
              className="icon-button"
              title={t("Ansicht hinzufügen", "Add view")}
              onClick={() => {
                // A type switched off meanwhile (#378): back to the table.
                const type = viewType !== "flowlet" && moduleShownIn(hiddenModules, VIEW_MODULE[viewType]) ? viewType : "table";
                setViewType(type);
                setViewName(t(...viewTypeNames[type]));
                setNewView(true);
              }}
            >
              <Plus />
            </button>
          )}
        </ScrollFade>
        {phoneEmbed ? phoneEmbedTools() : (
        <div className="database-tab-tools">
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
                onClick={() => void setGroupsCollapsed(groups.map((g) => g.key), true)}
              >
                <ArrowsInLineVertical size={16} />
              </button>
              <button
                type="button"
                className="icon-button quiet-tool"
                disabled={schemaBusy}
                aria-label={t("Alle Gruppen ausklappen", "Expand all groups")}
                title={t("Alle Gruppen ausklappen", "Expand all groups")}
                onClick={() => void setGroupsCollapsed(groups.map((g) => g.key), false)}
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
          {iconTools && (
            <>
              <button
                type="button"
                className={`icon-button quiet-tool view-tools-toggle${toolsOpen || viewShaped ? " active" : ""}`}
                aria-expanded={toolsOpen || viewShaped}
                aria-label={t("Filter, Sortierung und Gruppierung", "Filter, sort and group")}
                title={t("Filter, Sortierung und Gruppierung", "Filter, sort and group")}
                onClick={() => setToolsOpen((open) => !open)}
              >
                <Funnel size={17} weight={viewShaped ? "fill" : "regular"} />
              </button>
              <div className="toolbar-right">{toolbarRightItems()}</div>
            </>
          )}
          {view.type !== "study" && (
            <SearchChip plain={quiet} query={query} onQuery={setQuery} fields={withoutButtons(fields)} searchIn={searchField} onSearchIn={setSearchIn} focusRequest={searchFocus} />
          )}
        </div>
        )}
      </div>
      {phoneEmbed && phoneSheet && (
        <PhoneToolSheet sheet={phoneSheet} onClose={() => openPhoneSheet(null)} query={query} onQuery={setQuery} onReset={resetPhoneSheet()}>
          {phoneSheetBody(phoneSheet)}
        </PhoneToolSheet>
      )}
      {quiet && !phoneEmbed && quietPanel === "filter" && (
        <PersonalFilterBar
          view={view}
          fields={fields}
          rows={data.rows}
          related={related}
          relatedSchemas={data.relatedSchemas}
          members={members}
          personal={personal && !paging.window ? personal : undefined}
          onChange={changePersonal}
          onAdvanced={setPersonalAdvanced}
        />
      )}
      {quiet && !phoneEmbed && quietPanel === "sort" && <ViewSortLine view={view} fields={fields} />}
      {!quiet && !phoneEmbed && (!iconTools || toolsOpen || viewShaped) && (
        <div className="database-toolbar">
          <div className="toolbar-left toolbar-chips">
            <DatabaseToolbarChips
              key={view.id}
              view={view}
              fields={fields}
              rows={data.rows}
              related={related}
              relatedSchemas={data.relatedSchemas}
              members={members}
              me={userId}
              partial={!!data.rowsPaged}
              editable={viewEditable}
              groupSettings={groupSettings}
              updateView={updateView}
              saveFilters={(filterGroup) => updateView({ filters: [], filterGroup })}
              onAdvancedFilters={() => {
                setFilterStart(undefined);
                setFilterOpen(true);
              }}
              filterOpen={filterChipOpen}
              onFilterOpenChange={(open) => {
                setFilterChipOpen(open);
                if (!open) setFilterStart(undefined);
              }}
              filterStart={filterStart}
              onConfigure={() => setConfig(true)}
              groupOpen={groupChipOpen}
              onGroupOpenChange={setGroupChipOpen}
            />
          </div>
          {!iconTools && (
            <div className="toolbar-right">
              {toolbarRightItems()}
            </div>
          )}
        </div>
      )}
      </CompactHead>)}
      {editable && view.type === "table" && !phoneCards && selectionRows.length > 0 && (
        <div
          ref={toolbarKeys}
          className="bulk-toolbar"
          role="toolbar"
          aria-label={t("Ausgewählte Einträge", "Selected records")}
        >
          {header.offer ? (
            // Gmail-like (lib/table-selection.ts): the page (or what has
            // loaded) is selected – the whole view is one click away.
            <span className="bulk-toolbar-scope" role="status">
              <strong>
                {header.offer === "all"
                  ? t(`Alle ${shownCount.toLocaleString(LOCALE_TAG)} ausgewählt`, `All ${shownCount.toLocaleString(LOCALE_TAG)} selected`)
                  : selectionRows.length !== headerRows.length
                    ? `${selectionRows.length.toLocaleString(LOCALE_TAG)} ${t("ausgewählt", "selected")}`
                    : pageSize
                    ? t(`${selectionRows.length.toLocaleString(LOCALE_TAG)} auf dieser Seite ausgewählt`, `${selectionRows.length.toLocaleString(LOCALE_TAG)} on this page selected`)
                    : selectionRows.length === 1 ? t("1 geladener Eintrag ausgewählt", "1 loaded record selected") : t(`${selectionRows.length.toLocaleString(LOCALE_TAG)} geladene Einträge ausgewählt`, `${selectionRows.length.toLocaleString(LOCALE_TAG)} loaded records selected`)}
              </strong>
              <span aria-hidden="true">·</span>
              {header.offer === "all" ? (
                <button type="button" className="text-button" onClick={() => setSelection(new Map())}>
                  {t("Auswahl aufheben", "Clear selection")}
                </button>
              ) : (
                <button type="button" className="text-button" disabled={bulkBusy || paging.stale} onClick={selectWholeView}>
                  {t(`Alle ${shownCount.toLocaleString(LOCALE_TAG)} auswählen`, `Select all ${shownCount.toLocaleString(LOCALE_TAG)}`)}
                </button>
              )}
            </span>
          ) : (
            <strong>{selectionRows.length} {t("ausgewählt", "selected")}</strong>
          )}
          {/* With the whole view selected it stands beside the number. */}
          {header.offer !== "all" && (
            <button className="button compact" onClick={() => setSelection(new Map())}>
              {t("Auswahl aufheben", "Clear selection")}
            </button>
          )}
          {tooManyRows && (
            <span className="bulk-toolbar-limit" role="status">
              {t(`Höchstens ${ROWS_BULK_MAX} Einträge auf einmal.`, `At most ${ROWS_BULK_MAX} records at a time.`)}
            </span>
          )}
          <button
            className="button compact"
            disabled={bulkBusy || tooManyRows || !chosenWritable}
            title={selectionHint}
            onClick={() => {
              setBulkField(
                fields.find((f) => !computedTypes.includes(f.type) && !lockedFields.has(f.id))?.id || "",
              );
              setBulkValue(undefined);
              setBulk(true);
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
            title={t("In die Zwischenablage kopieren – zum Einfügen in Excel, Numbers oder ein Dokument", "Copy to the clipboard – to paste into Excel, Numbers or a document") + keyHints.suffix("Mod+C")}
            onClick={() => void copySelection()}
          >
            {t("Kopieren", "Copy")}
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
            {t("QR-Etiketten drucken", "Print QR labels")}
          </button>
          <button
            className="button compact danger"
            disabled={bulkBusy || tooManyRows || !chosenWritable}
            title={selectionHint}
            onClick={() => void bulkAction("delete")}
          >
            {t("In den Papierkorb", "Move to trash")}
          </button>
        </div>
      )}
      {!!aiStatus.status?.pending && (
        <div className="ai-pending" role="status">
          <Sparkle size={14} /> {aiStatus.status.pending === 1 ? t("KI berechnet 1 Wert …", "AI is computing 1 value …") : t(`KI berechnet ${aiStatus.status.pending} Werte …`, `AI is computing ${aiStatus.status.pending} values …`)}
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
        <div className="group-view-toolbar">
          {/* A table says the counts once, in its footer (#1347). */}
          {view.type !== "table" && (
            <span>
              {counted(t, "groups", groups.length)} · {counted(t, "records", shown.length)}
            </span>
          )}
          <button
            className="button compact"
            disabled={schemaBusy}
            onClick={() =>
              void setGroupsCollapsed(
                groups.map((g) => g.key),
                true,
              )
            }
          >
            {t("Alle einklappen", "Collapse all")}
          </button>
          <button
            className="button compact"
            disabled={schemaBusy}
            onClick={() =>
              void setGroupsCollapsed(
                groups.map((g) => g.key),
                false,
              )
            }
          >
            {t("Alle ausklappen", "Expand all")}
          </button>
        </div>
      )}
      {/* Switching views cross-fades (React view transitions, started by the
          tabs; browsers without the API switch instantly): only the old
          view takes part and fades out over the new one. While a
          transition runs the browser hit-tests past every element taking
          part in it – a new view taking part would lose the clicks and
          taps of its first 100–200 ms to the .database around it (#338). */}
      <ViewTransition key={view.id} enter="none" exit="db-view-out" default="none">
      <>
      {phoneCards && drawn && phoneList()}
      {phoneBar && phoneQuickAdd()}
      {view.type === "table" && !phoneCards && drawn && (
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
            role="grid"
            // Rows are missing from the page (#1417): how many there are
            // (-1: not said, with the groups' rows between them).
            aria-rowcount={virtual ? (grouped ? -1 : 1 + (treeParent ? onPage(treeOrder(shown, treeParent, treeCollapsed)) : shown).length + unloaded) : undefined}
            // Left on purpose: with a pointer or for something else.
            onBlur={(e) => {
              if (e.relatedTarget || !usingKeyboard()) focusedCell.current = null;
            }}
            aria-label={t(`${view.name} – Tabelle`, `${view.name} – table`)}
            aria-busy={paging.stale || undefined}
            className={`data-table configurable-table${editable ? " with-selection" : ""}${view.wrapCells ? " wrap-cells" : ""}${someWrap ? " some-wrap" : ""}${view.zebra ? " zebra-rows" : ""}${view.tableStyle === "minimal" ? " table-minimal" : ""}`}
            style={{
              // The selection column is wider on touch screens
              // (--selection-column, app/mobile-ux.css); the pinned first
              // column narrower on phones (lib/pinned-column.ts).
              width: tableWidth(visibleFields.map(columnWidth), editable, frozenCount > 0),
            }}
          >
            <colgroup>
              {editable && <col style={{ width: SELECTION_COLUMN }} />}
              {visibleFields.map((f, index) => (
                <col
                  key={f.id}
                  style={{
                    width: index === 0 && frozenCount ? pinnedColumnWidth(columnWidth(f)) : columnWidth(f),
                  }}
                />
              ))}
              {/* The "+" column: 44 px, a whole touch target (app/mobile-ux.css). */}
              {editable && <col style={{ width: 44 }} />}
            </colgroup>
            <thead onKeyDown={headKeyDown}>
              <tr>
                {editable && (
                  <th className="selection-cell sticky-col" style={{ left: 0 }}>
                    {/* The rows' structure (handle, checkbox): "select all"
                        stands right above their checkboxes (#676). */}
                    <div className="row-selection-controls">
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
                    aria-sort={view.sorts?.[0]?.field === f.id ? (view.sorts[0].direction === "desc" ? "descending" : "ascending") : undefined}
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
                      disabled={!allowFieldChanges && !viewEditable && !f.description}
                      aria-disabled={!allowFieldChanges || undefined}
                      {...described(f.name, f.description)}
                      className={
                        !allowFieldChanges ? "source-property-label" : undefined
                      }
                      title={
                        !allowFieldChanges && !f.description
                          ? t("Eigenschaften in der Quelldatenbank bearbeiten", "Edit properties in the source database")
                          : undefined
                      }
                      onClick={(e) => {
                        if (allowFieldChanges) openFieldSettings(f);
                        else if (f.description) showDescription(e.currentTarget, f.name, f.description);
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
                        if (!optionsEditable && !viewEditable) return;
                        e.preventDefault();
                        const box = e.currentTarget.getBoundingClientRect();
                        setHeaderMenu({ x: box.left, y: box.bottom, id: f.id });
                      }}
                    >
                      <span className="property-type">
                        <FieldTypeIcon field={f} />
                      </span>
                      <span className="th-name">{f.name}</span>
                      <FieldLock field={f} groups={data.groups || []} />
                    </button>
                    {viewEditable && (
                      <span
                        className="column-resizer"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={t(`${f.name}: Spaltenbreite`, `${f.name}: column width`)}
                        aria-valuenow={columnWidth(f)}
                        aria-valuemin={80}
                        aria-valuemax={800}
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
                            index === 0 && frozenCount && shown >= 80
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
                              width: Math.max(
                                80,
                                Math.min(
                                  800,
                                  Math.round(
                                    resize.startWidth +
                                      e.clientX -
                                      resize.startX,
                                  ),
                                ),
                              ),
                            });
                        }}
                        onPointerUp={(e) => {
                          if (resize?.id === f.id && e.clientX === resize.startX) setResize(null);
                          else if (resize?.id === f.id) {
                            void updateView({
                              columnWidths: {
                                ...view.columnWidths,
                                [f.id]: Math.max(
                                  80,
                                  Math.min(
                                    800,
                                    Math.round(
                                      resize.startWidth +
                                        e.clientX -
                                        resize.startX,
                                    ),
                                  ),
                                ),
                              },
                            });
                            setResize(null);
                          }
                        }}
                        onPointerCancel={() => setResize(null)}
                        // Double-click: as wide as the content (#796).
                        onDoubleClick={() => void fitColumns([f.id])}
                        onKeyDown={(e) => {
                          if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                            e.preventDefault();
                            void updateView({
                              columnWidths: {
                                ...view.columnWidths,
                                [f.id]: Math.max(
                                  80,
                                  Math.min(
                                    800,
                                    columnWidth(f) +
                                      (e.key === "ArrowRight" ? 20 : -20),
                                  ),
                                ),
                              },
                            });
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
                      onClick={() => {
                        setFieldVersion(data.database.version);
                        setFieldError("");
                        setFieldDraft({
                          id: crypto.randomUUID(),
                          name: "",
                          type: "text",
                        });
                        setNewField(true);
                      }}
                    >
                      <Plus size={16} />
                    </button>
                  </th>
                )}
              </tr>
            </thead>
            {grouped ? (
              groups.map((g) => ++tableRows && (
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
                    nestedRows(g, (r, key, at) => tableRow(r, key, undefined, at), true)}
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
                    onMore={() => void paging.loadMore()}
                  />
                )}
              </tbody>
            )}

            {/* The footer (#1174): "Neuer Eintrag" (and the pages, #1173) in one
                line, the count and the calculations in one more, below their
                columns. */}
            <tfoot>
              {(editable || (pageSize && shownCount > 0)) && (
                <tr className="table-footer-row">
                  <td colSpan={visibleFields.length + (editable ? 2 : 0)}>
                    <div className="table-footer-bar">
                      {editable && (
                        <button className="new-record" onClick={() => createRow()}>
                          <Plus size={15} />
                          {t("Neuer Eintrag", "New record")}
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
                  const summary = paging.window
                    ? ((paging.summaries?.[f.id] as ReturnType<typeof columnSummary> | undefined) ?? null)
                    : rowsSummary(
                        f,
                        shown,
                        calculationFor(view.calculations, f.id),
                      );
                  return (
                    <td key={f.id} className={stickyCell(f, index).className || undefined} style={stickyCell(f, index).style}>
                      {/* A button has nothing to calculate (#2087). */}
                      <div className="column-calculation-cell">
                        {/* The count below the first column; with pages the
                            pager says it. With no records the empty state
                            below says so (#606). */}
                        {index === 0 && !pageSize && shown.length > 0 && (
                          <span className="record-count">
                            {/* Grouped: the groups too – said once, here (#1347). */}
                            {grouped && `${counted(t, "groups", groups.length)} · `}
                            {counted(t, "records", shownCount)}
                          </span>
                        )}
                        {!isButton(f) && <button
                          className={`column-calculation${summary ? "" : " column-calculation-empty"}`}
                          title={summary ? `${f.name}: ${summaryText(summary, numberField(f, labelContext), t)}` : undefined}
                          disabled={schemaBusy}
                          onClick={() =>
                            setCalculationEdit({
                              field: f,
                              viewId: view.id,
                              version: data.database.version,
                              choice: calculationFor(view.calculations, f.id),
                            })
                          }
                        >
                          {summary ? (
                            // Below its column the name is only read out.
                            <>
                              <span className="sr-only">{f.name}: </span>
                              <strong>{summaryText(summary, numberField(f, labelContext), t)}</strong>
                            </>
                          ) : (
                            // The name says which column: "Status: Berechnen"
                            // – it contains the visible text (WCAG 2.5.3).
                            <>
                              <span className="sr-only">{f.name}: </span>
                              <span>{t("Berechnen", "Calculate")}</span>
                            </>
                          )}
                        </button>}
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
      {lanes && drawn && (
        <div className={`board board-swimlanes${tintColumns ? " board-tinted" : ""}`}>
          <div className="board-lane-head">
            {groups.map((g) => (
              <header
                key={g.key}
                className={`board-lane-column${collapsed(g.key) ? " collapsed" : ""}${ungroupedEmpty(g)}`}
                aria-label={t(`Spalte ${g.label}`, `Column ${g.label}`)}
              >
                <button
                  className="icon-button group-toggle"
                  aria-expanded={!collapsed(g.key)}
                  aria-label={collapsed(g.key) ? t(`Gruppe ${g.label} ausklappen`, `Expand group ${g.label}`) : t(`Gruppe ${g.label} einklappen`, `Collapse group ${g.label}`)}
                  disabled={schemaBusy}
                  onClick={() =>
                    void setGroupsCollapsed([g.key], !collapsed(g.key))
                  }
                >
                  <CaretRight
                    size={14}
                    style={{
                      transform: collapsed(g.key) ? undefined : "rotate(90deg)",
                    }}
                  />
                </button>
                <span className={g.missing ? "tag tag-choice group-missing" : g.value === null ? `tag tag-choice tag-${legacyOptionColor(g.label)}` : chipClass(groupField, g.label)} {...(g.value === null ? {} : optionData(groupField, g.label))} title={g.label}>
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
                className="board-lane"
                aria-label={t(`Swimlane ${lane.label}`, `Swimlane ${lane.label}`)}
              >
                <div className="board-lane-title">
                  <button
                    className="group-toggle"
                    aria-expanded={!closed}
                    aria-label={closed ? t(`Swimlane ${lane.label} ausklappen`, `Expand swimlane ${lane.label}`) : t(`Swimlane ${lane.label} einklappen`, `Collapse swimlane ${lane.label}`)}
                    disabled={schemaBusy}
                    onClick={() => void setGroupsCollapsed([laneKey], !closed)}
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
                          className={`board-cell${collapsed(g.key) ? " collapsed" : ""}${ungroupedEmpty(g)}${columnClass(g)}`}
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
        <p className="board-group-hint" role="note">
          <span>
            {t(
              "Die Spalten eines Boards kommen aus einer Auswahl-, Status- oder Personen-Eigenschaft.",
              "A board's columns come from a select, status or person property.",
            )}
          </span>
          <button type="button" className="button compact" onClick={() => (phoneBar || phoneEmbed ? setPhoneSheet("group") : setGroupChipOpen(true))}>
            <Rows size={15} aria-hidden />
            {t("Gruppieren nach", "Group by")}
          </button>
        </p>
      )}
      {view.type === "board" && !lanes && drawn && (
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
                <button
                  className="icon-button group-toggle"
                  aria-expanded={!collapsed(g.key)}
                  aria-label={collapsed(g.key) ? t(`Gruppe ${g.label} ausklappen`, `Expand group ${g.label}`) : t(`Gruppe ${g.label} einklappen`, `Collapse group ${g.label}`)}
                  disabled={schemaBusy}
                  onClick={() =>
                    void setGroupsCollapsed([g.key], !collapsed(g.key))
                  }
                >
                  <CaretRight
                    size={14}
                    style={{
                      transform: collapsed(g.key) ? undefined : "rotate(90deg)",
                    }}
                  />
                </button>
                <span className={g.missing ? "tag tag-choice group-missing" : g.value === null ? `tag tag-choice tag-${legacyOptionColor(g.label)}` : chipClass(groupField, g.label)} {...(g.value === null ? {} : optionData(groupField, g.label))} title={g.label}>
                  {g.value !== null && groupField && isTagField(groupField) && <TagSymbol icon={tagByName(tagOptions.tags, g.label).icon} />}
                  {g.label}
                </span>
                <WipCount count={g.rows.length} limit={view.wip?.[g.key]} />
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
                {!collapsed(g.key) && groupMoveButtons(g, true)}
                {canGroupCreate && !collapsed(g.key) && (
                  <button
                    className="icon-button"
                    title={t(`Eintrag in ${g.label} hinzufügen`, `Add record in ${g.label}`)}
                    onClick={() =>
                      createRow(
                        groupField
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
                  </button>
                )}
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
              {canGroupCreate && !collapsed(g.key) && (
                <button
                  className="new-record"
                  onClick={() =>
                    createRow(
                      groupField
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
          {viewEditable &&
            groupField &&
            (groupField.type === "select" ||
              groupField.type === "multiselect") &&
            (!isTagField(groupField) || tagOptions.createTags) && (
              <AddBoardGroup
                disabled={schemaBusy}
                existing={groupField.options || []}
                onAdd={(name) =>
                  // A new column of the workspace's tags is a new tag (#79).
                  isTagField(groupField)
                    ? act({ action: "tag.save", workspaceId: page.workspace_id, name }).then(() => onRefresh?.())
                    : updateSchema(
                    fields.map((f) =>
                      f.id === groupField.id
                        ? { ...f, options: [...(f.options || []), name] }
                        : f,
                    ),
                  )
                }
              />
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
        <p className="muted empty-state" role="note">
          {view.type === "study" ? t("Lernkarten sind auf dieser Instanz ausgeschaltet. Die Karten und dein Lernstand bleiben erhalten.", "Flashcards are switched off on this instance. The cards and your progress are kept.") : t("Formulare sind auf dieser Instanz ausgeschaltet. Das Formular und seine Antworten bleiben erhalten.", "Forms are switched off on this instance. The form and its answers are kept.")}
        </p>
      )}
      {view.type === "study" && !moduleOffHere("flashcards") && drawn && (
        <DatabaseStudy
          key={view.id}
          page={page}
          database={data.database}
          view={view}
          rows={data.rows}
          editable={editable}
          act={act}
          send={(b) => rowChange(b, sendCommand)}
          onOpenRow={setRowId}
          startSession={studyRequest === view.id}
          onSessionStarted={() => setStudyRequest(null)}
        />
      )}
      {view.type === "sprint" && drawn && (
        <DatabaseSprints
          pageId={page.id}
          database={data.database}
          rows={shown}
          allRows={data.rows}
          members={members}
          editable={editable}
          readOnlyFields={data.readOnlyFields}
          titleText={recordTitleText}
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
              state: () => ({ ...(appliedQuery.trim() ? { search: appliedQuery.slice(0, 200), ...(searchField ? { searchIn: searchField } : {}) } : {}), ...(personalApplied ? { filters: personalApplied } : {}) }),
            }}
            revision={JSON.stringify([appliedQuery, searchField, personalApplied, view.filters, view.filterGroup, view.sorts])}
            onSave={async (patch) => {
              try {
                await api("/api/command", { action: "database.flowlet", pageId: page.id, viewId: view.id, ...patch });
                if (patch.bindings !== undefined) await onRefresh();
              } catch (error) {
                onError((error as Error).message);
              }
            }}
          />
        ) : (
          <p className="muted empty-state" role="note">
            {data.sourceVersion === undefined ? t("Wähle in den Einstellungen der Ansicht ein Flowlet.", "Choose a Flowlet in the view's settings.") : t("Flowlet-Ansichten gibt es nur in der Datenbank selbst.", "Flowlet views exist only in the database itself.")}
          </p>
        ))}
      {view.type === "checklist" && drawn && (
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
          titleText={recordTitleText}
          onOpen={setRowId}
          onTick={(r, ticked) => {
            if (checklistRuleNow) return updateCell(r, checklistRuleNow.field, tickValue(checklistRuleNow, ticked));
          }}
          onAdd={(title, section) => void createRow(checklistNewRecord(fields, view, title, section, data.readOnlyFields).cells, false)}
          onBulk={(kind, list) => void checklistBulk(kind, list)}
          onAddDoneProperty={editable && allowFieldChanges && !page.locked ? () => void addDoneProperty() : undefined}
          orderHandle={(r, key) => (editable ? orderHandle(r, key) : null)}
          rowEvents={(r, key) => ({ className: dropClass(r, key) })}
        />
      )}
      {view.type === "feed" && drawn && (
        <DatabaseFeed
          key={view.id}
          titleText={recordTitleText}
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
                        schemas={labelContext.schemas}
                        onChange={(v, from) => updateCell(r, f, v, from)}
                        keepRequired={requiredIn(f, r.cells, fields)}
                        upload={uploadFile}
                        files={data.files}
                        links
                        formatted={isFormattedText(f, fields)}
                        multiline
                        optionPicker={optionPicker(f)}
                        relationCreate={relationCreate(f)}
                        relationFilter={relationFilter(f)}
                        relationOrder={relationOrderOf(f)}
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
            const draft = `comment:${r.id}`;
            const result = await act(keyed({ action: "comment.create", rowId: r.id, body }, draftKey(draft, body)));
            if (result) draftSent(draft);
            return result;
          }}
        />
      )}
      {view.type === "gallery" && drawn &&
        (grouped ? (
          <div className="gallery-groups">
            {groups.map((g) => (
              <section key={g.key} className="database-gallery-group" aria-label={t(`Gruppe ${g.label}`, `Group ${g.label}`)}>
                {groupHeader(g)}
                {!collapsed(g.key) &&
                  (subField
                    ? (subgroups.get(g.key) || []).map((sg) => (
                        <Fragment key={sg.key}>
                          {subgroupHeader(g, sg)}
                          {!subCollapsed(g.key, sg.key) && galleryCards(sg.rows, [g, sg], nestedKey(g.key, sg.key))}
                        </Fragment>
                      ))
                    : galleryCards(g.rows, [g], g.key))}
              </section>
            ))}
          </div>
        ) : (
          <div className={`gallery gallery-size-${galleryConfig.size}`}>
            {shown.slice(0, rowLimit).map((r) => card(r))}
            {shown.length > rowLimit && (
              <MoreRows auto remaining={shown.length - rowLimit} onMore={() => setRowLimit((l) => l + ROW_STEP)} />
            )}
          </div>
        ))}
      {view.type === "list" && drawn && (
        <div className={`record-list${listTitleWidth ? " record-list-sized" : ""}`} aria-busy={paging.stale || undefined} ref={listRef}>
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
                  className="database-list-group"
                >
                  {groupHeader(g)}
                  {!collapsed(g.key) &&
                    nestedRows(g, (r, key) => listRow(r, key), false)}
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
                  <MoreRows key="window" auto remaining={shownCount - data.rows.length} onMore={() => void paging.loadMore()} />
                ),
              ]}
        </div>
      )}
      {view.type === "calendar" && drawn && (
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
          colorOf={deviceColor ? () => deviceColor : undefined}
        />
      )}
      {view.type === "timeline" && drawn && (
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
      {view.type === "chart" && drawn && (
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
          related={Object.fromEntries(Object.entries(related).map(([pid, rows]) => [pid, rows.map((r) => ({ id: r.id, cells: { title: linkedTitle(r, pid, labelContext) } }))]))}
          upload={editable ? uploadFile : undefined}
          rows={data.rows}
          version={data.database.version}
        />
      )}
      {/* A large database: the view's records are on their way. */}
      {paging.stale && <SlowLoad onRetry={paging.retry} />}
      {!paging.ready && !paging.stale && (paging.failed !== null || !["form", "flowlet"].includes(view.type)) && (
        <RecordsLoading type={phoneCards ? "list" : view.type} progress={paging.progress} error={paging.failed} onRetry={paging.retry} />
      )}
      {(paging.ready || paging.stale) && shown.length === 0 && view.type !== "form" && view.type !== "chart" && view.type !== "study" && view.type !== "flowlet" && !(view.type === "checklist" && (editable || !checklistRuleNow)) && (
        // The view's one empty state (#717, #1601): the timeline, the feed
        // and the phone's cards show no notice of their own. The funnel only
        // while a search or filter hides records, with the way back (clear
        // the search, remove the filters);
        // "Add your first record" is a button.
        <EmptyState
          className="database-empty"
          icon={appliedQuery || activeFilterCount || personalActive ? <Funnel /> : <Rows />}
          title={t("Keine Einträge", "No records")}
          text={
            appliedQuery || activeFilterCount || personalActive
              ? t("Passe deine Suche oder Filter an.", "Adjust your search or filters.")
              : editable
                ? undefined
                : t("Diese Datenbank hat noch keine Einträge.", "This database has no records yet.")
          }
          action={
            appliedQuery || activeFilterCount || personalActive ? (
              query ? (
                <Button onClick={() => setQuery("")}>{t("Suche leeren", "Clear search")}</Button>
              ) : activeFilterCount && viewEditable ? (
                <Button onClick={() => void updateView({ filters: [], filterGroup: { kind: "group", join: "and", rules: [] } })}>{t("Filter entfernen", "Remove filters")}</Button>
              ) : personalActive ? (
                <Button onClick={() => changePersonal(EMPTY_PERSONAL)}>{t("Eigene Filter entfernen", "Remove your filters")}</Button>
              ) : undefined
            ) : editable ? (
              <Button variant="primary" size="sm" onClick={() => void createRow()}>
                {t("Füge deinen ersten Eintrag hinzu", "Add your first record")}
              </Button>
            ) : undefined
          }
        />
      )}
      </>
      </ViewTransition>
      </>)}
      {cellDateSheet()}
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
          await readCsvImport(f);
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
            onImport={async (mapped, progress, signal, askUnread, identity) => {
              if ((await importCsvRows(mapped, progress, signal, askUnread, identity)) === false) return;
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
                ? (created === 1 ? t(`1 Eintrag importiert, ${updated} aktualisiert.`, `1 record imported, ${updated} updated.`) : t(`${created} Einträge importiert, ${updated} aktualisiert.`, `${created} records imported, ${updated} updated.`))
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
          dirty={filterUnsaved}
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
            partial={!!data.rowsPaged}
            editable={viewEditable}
            start={filterStart}
            onClose={closeFilters}
            onDirty={setFilterUnsaved}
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
          dirty={filterUnsaved}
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
                  ? (personal.rules[personalAdvanced] as FilterGroup)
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
            onDirty={setFilterUnsaved}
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
      {config && (
        <SettingsDialog
          title={t("Ansicht konfigurieren", "Configure view")}
          subtitle={view.name}
          onClose={() => setConfig(false)}
          className="view-settings"
          sections={viewSettingsSections}
          section={viewSection}
          onSection={setViewSection}
        >
          <fieldset className="schema-settings sd-fieldset" disabled={schemaBusy} aria-busy={schemaBusy}>
            {viewSection === "general" && (
              <SettingsSection
                title={t("Allgemein", "General")}
                hint={
                  <span className="view-type-line">
                    {(() => {
                      const Icon = viewIcons[view.type];
                      return <Icon size={15} aria-hidden="true" />;
                    })()}
                    {t(...viewTypeNames[view.type])} · {t(...viewTypeHints[view.type])}
                  </span>
                }
              >
                <SettingsNote>
                  {t(
                    "Filter, Sortierung, Gruppierung und sichtbare Eigenschaften stellst du über die Leiste oberhalb der Ansicht ein.",
                    "Filters, sorting, grouping and visible properties are set from the bar above the view.",
                  )}
                </SettingsNote>
                <SettingsGroup title={t("Ansicht", "View")}>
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
                        if (next && next !== view.name) void updateView({ name: next });
                      }}
                    />
                  </SettingsRow>
                  <SettingsRow label={t("Beschreibung", "Description")} htmlFor={`view-description-${view.id}`} wide>
                    <DraftTextarea
                      id={`view-description-${view.id}`}
                      key={view.id}
                      rows={2}
                      maxLength={DESCRIPTION_MAX}
                      placeholder={t("Wofür ist diese Ansicht?", "What is this view for?")}
                      value={view.description ?? ""}
                      disabled={!viewEditable}
                      onCommit={(text) => {
                        const next = text.trim() || undefined;
                        if (next !== view.description) void updateView({ description: next });
                      }}
                    />
                  </SettingsRow>
                  <SettingsRow label={t("Darstellung", "Display")}>
                    <Select aria-label={t("Darstellung", "Display")} disabled={!viewEditable} value={view.type} onChange={(e) => void changeViewType(e.target.value as View["type"])}>
                      {(viewTypesHere.includes(view.type) ? viewTypesHere : [view.type, ...viewTypesHere]).map((type) => (
                        <option key={type} value={type}>
                          {t(...viewTypeNames[type])}
                        </option>
                      ))}
                    </Select>
                  </SettingsRow>
                  <SettingsRow label={t("Einträge öffnen als", "Open records as")}>
                    <Select
                      aria-label={t("Einträge öffnen als", "Open records as")}
                      disabled={!viewEditable}
                      value={view.recordOpen || ""}
                      onChange={(e) =>
                        updateView({
                          recordOpen: (e.target.value || undefined) as RecordOpenMode | undefined,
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
                  {viewRecordMode === "side" && (dockableViews as readonly string[]).includes(view.type) && (
                    <SettingsRow label={t("Seitenleiste", "Side peek")}>
                      <Select
                        aria-label={t("Seitenleiste", "Side peek")}
                        disabled={!viewEditable}
                        value={recordDocks(view.type, view.sidePanel) ? "beside" : "over"}
                        onChange={(e) => updateView({ sidePanel: e.target.value as "beside" | "over" })}
                      >
                        <option value="beside">{t("Daneben – die Ansicht wird schmaler", "Beside – the view narrows")}</option>
                        <option value="over">{t("Darüber – über der Ansicht", "Over – on top of the view")}</option>
                      </Select>
                    </SettingsRow>
                  )}
                  {viewEditable && data.database.views.length > 1 && (
                    <SettingsToggle label={t("Standardansicht – öffnet sich zuerst", "Default view – opens first")} checked={!!view.default} onChange={() => void setDefaultView(view.id)} />
                  )}
                </SettingsGroup>
                {view.type === "calendar" && (
                  <SettingsGroup title={t("Kalender", "Calendar")}>
                    <SettingsRow
                      label={t("Farbe nach", "Colour by")}
                      hint={fields.some((f) => timelineColorField([f], f.id)) ? t("Einträge haben die Farbe ihrer Option.", "Records have their option's colour.") : t("Dafür eine Auswahl-Eigenschaft erstellen.", "Create a select property for that.")}
                    >
                      <Select
                        aria-label={t("Farbe nach", "Colour by")}
                        disabled={!viewEditable || !fields.some((f) => timelineColorField([f], f.id))}
                        value={timelineColorField(fields, view.calendar?.colorField)?.id || ""}
                        onChange={(e) => {
                          const { colorField: _, ...rest } = view.calendar || { mode: "month" as const, timeZone: browserZone() };
                          void updateView({ calendar: e.target.value ? { ...rest, colorField: e.target.value } : rest });
                        }}
                      >
                        <option value="">{t("Einheitlich", "Uniform")}</option>
                        {fields.filter((f) => timelineColorField([f], f.id)).map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </Select>
                    </SettingsRow>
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
                    {(view.flowletInRecords || flowletBlocks?.some(({ plugin, block }) => plugin.id === view.flowlet?.pluginId && block.type === view.flowlet.blockType && block.surfaces?.includes("record"))) && (
                      <SettingsToggle
                        label={t("Auch in jedem Eintrag zeigen", "Show in every record too")}
                        disabled={!viewEditable}
                        checked={!!view.flowletInRecords}
                        onChange={(on) => void updateView({ flowletInRecords: on || undefined })}
                      />
                    )}
                  </SettingsGroup>
                )}
                {view.type === "study" && (
                  <SettingsGroup title={t("Lernen", "Study")}>
                    <SettingsRow label={t("Neue Karten", "New cards")}>
                      <Select
                        aria-label={t("Neue Karten", "New cards")}
                        disabled={!viewEditable}
                        value={view.study?.mixNew || "mixed"}
                        onChange={(e) => updateView({ study: { ...studyViewSchema.parse(view.study || {}), mixNew: e.target.value as "mixed" | "after" | "before" } })}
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
                        onChange={(e) => updateView({ study: { ...studyViewSchema.parse(view.study || {}), newOrder: e.target.value as "added" | "random" } })}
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
                              content: e.target.value as "full" | "compact" | "hidden",
                            },
                          })
                        }
                      >
                        <option value="full">{t("Vollständig anzeigen", "Show in full")}</option>
                        <option value="compact">{t("Kompakte Textvorschau", "Compact text preview")}</option>
                        <option value="hidden">{t("Ausblenden", "Hide")}</option>
                      </Select>
                    </SettingsRow>
                    <SettingsRow label={t("Spalten", "Columns")}>
                      <Select
                        aria-label={t("Feed-Spalten", "Feed columns")}
                        disabled={!viewEditable}
                        value={(view.feed || defaultFeed).columns ?? 1}
                        onChange={(e) => updateView({ feed: { ...(view.feed || defaultFeed), columns: e.target.value === "2" ? 2 : undefined } })}
                      >
                        <option value={1}>{t("Eine Spalte", "One column")}</option>
                        <option value={2}>{t("Zwei, wo Platz ist", "Two where there is room")}</option>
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
                  const choosable = withoutButtons(fields).filter((f) => f.id !== fields[0]?.id && f.id !== checklistRuleNow?.field.id);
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
                              groupSettings: { ...baseGroups, collapsed: [], order: [] },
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
                          onChange={(e) => updateView({ checklist: { ...view.checklist, completed: e.target.value as "group" | "end" } })}
                        >
                          <option value="group">{t("Eingeklappt am Ende jeder Gruppe", "Folded at the end of each group")}</option>
                          <option value="end">{t("Eingeklappt am Ende der Liste", "Folded at the end of the list")}</option>
                        </Select>
                      </SettingsRow>
                      <SettingsBlock>
                        <fieldset className="checklist-meta-setting" disabled={!viewEditable}>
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
                              cover: ["none", "document", "record", "auto"].includes(event.target.value) ? (event.target.value as "none" | "document" | "record" | "auto") : "field",
                              fieldId: ["none", "document", "record", "auto"].includes(event.target.value) ? undefined : event.target.value.slice(6),
                            },
                          })
                        }
                      >
                        <option value="none">{t("Keine Bilder", "No images")}</option>
                        <option value="auto">{t("Cover, sonst erstes Bild", "Cover, else first image")}</option>
                        <option value="record">{t("Cover des Eintrags", "Record cover")}</option>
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
                              fit: event.target.value as "cover" | "contain",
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
                              size: event.target.value as "small" | "medium" | "large",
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
                          onChange={(e) => updateView({ pageSize: (Number(e.target.value) || undefined) as View["pageSize"] })}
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
                          onChange={(phoneFields) => void updateView({ phoneFields })}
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
                        onChange={(checked) => updateView({ tree: checked || undefined, ...(checked ? { groupBy: undefined, subGroupBy: undefined, groupLevels: undefined } : {}) })}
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
                          if (await deleteView(view.id)) setConfig(false);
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
            {viewSection === "date" && (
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
                        labels={labelContext}
                        onChange={(eventText) => void updateView({ eventText })}
                      />
                    </SettingsBlock>
                  </SettingsGroup>
                )}
              </SettingsSection>
            )}
            {viewSection === "columns" && (
              <SettingsSection
                title={t("Spalten", "Columns")}
                hint={t("Welche Eigenschaften die Ansicht zeigt, in welcher Reihenfolge und wie breit.", "Which properties the view shows, in which order and how wide.")}
              >
                <SettingsGroup title={t("Eigenschaften und Spalten", "Properties and columns")} className="property-order-list">
                  {orderedFields.map((f, index) => (
                    <div className="sd-row inline property-order" key={f.id}>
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
                              setConfig(false);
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
                            min={80}
                            max={800}
                            disabled={!viewEditable}
                            key={`${view.id}-${f.id}-${view.columnWidths?.[f.id]}`}
                            value={columnWidth(f)}
                            onCommit={(text) => {
                              const width = Number(text);
                              if (width >= 80 && width <= 800 && width !== columnWidth(f))
                                void updateView({
                                  columnWidths: {
                                    ...view.columnWidths,
                                    [f.id]: Math.round(width),
                                  },
                                });
                            }}
                          />
                        )}
                      </div>
                    </div>
                  ))}
                </SettingsGroup>
              </SettingsSection>
            )}
          </fieldset>
        </SettingsDialog>
      )}
      <Modal sheet
        open={bulk}
        onClose={() => {
          if (!bulkBusy) setBulk(false);
        }}
        title={t("Einträge gemeinsam bearbeiten", "Edit records together")}
      >
        <p>
          {t("Ausgewählt:", "Selected:")} {counted(t, "records", selectionRows.length)}. {t("Vor der Änderung wird eine Datenbankversion gesichert.", "A database version is saved before the change.")}
        </p>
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
              schemas={labelContext.schemas}
              relationCreate={relationCreate(fields.find((f) => f.id === bulkField)!)}
              relationFilter={relationFilter(fields.find((f) => f.id === bulkField)!)}
              relationOrder={relationOrderOf(fields.find((f) => f.id === bulkField)!)}
              onChange={setBulkValue}
              upload={editable ? uploadFile : undefined}
              files={data.files}
              formatted={isFormattedText(fields.find((f) => f.id === bulkField), fields)}
              commit="change"
            />
          </FieldLabel>
        )}
        <button
          className="button primary"
          disabled={bulkBusy || bulkValue === undefined}
          onClick={(e) => {
            const invalid = e.currentTarget
              .closest('[role="dialog"]')
              ?.querySelector<HTMLInputElement>("input:invalid");
            if (invalid) {
              invalid.reportValidity();
              return;
            }
            void bulkAction("update");
          }}
        >
          {bulkBusy
            ? t("Wird gespeichert …", "Saving …")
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
            const title = moveRow ? recordTitleText(moveRow) || t("Ohne Titel", "Untitled") : t("Eintrag", "Record");
            return t(`„${title}“ in Ansicht „${view.name}“ anordnen.`, `Arrange “${title}” in the view “${view.name}”.`);
          })()}
        </p>
        <p className="muted">
          {t("Die Reihenfolge gilt für diese Ansicht. Ausgeblendete Einträge behalten ihre relative Reihenfolge.", "The order applies to this view. Hidden records keep their relative order.")}
        </p>
        <div className="row-move-actions">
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
              setMovePlacement(e.target.value as "before" | "after")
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
        dirty={fieldChanged && !schemaBusy}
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
              ...draft
            } = fieldDraft;
            if (draft.type === "formula")
              draft.formula = rewriteFormulaReferences(
                draft.formula || "",
                formulaFields,
                "store",
              );
            // Conditions still without a value are left out (#1709).
            draft.description = draft.description?.trim() || undefined;
            if (draft.pickerFilter) draft.pickerFilter = readyPersonal(draft.pickerFilter) as typeof draft.pickerFilter;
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
              if (draft.defaultValue && renames.length) draft.defaultValue = renameDefault(draft.defaultValue, renames) as typeof draft.defaultValue;
              draft.options = cleanOptions(draft.options);
              // Colours of the options left (#242); `{}` clears them.
              if (draft.optionColors)
                draft.optionColors = Object.fromEntries(Object.entries(draft.optionColors).filter(([o]) => draft.options!.includes(o)));
              // In the order shown, section by section (#2144).
              if (draft.optionSections) {
                draft.optionSections = cleanSections(draft.optionSections, draft.options);
                draft.options = orderBySections(draft.options, draft.optionSections);
              }
            }
            if (renames.length && carry === undefined) {
              setOptionConfirm(renames);
              return;
            }
            // "Mehrere Personen" off (#535): records with several people
            // keep the first one – said before it happens.
            if (stored && isMultiPerson(stored) && draft.type === "person" && !isMultiPerson(draft)) {
              // Of a large database only a part is here: said without a number.
              const several = recordsWithSeveralPeople(data.rows, stored.id);
              if (
                (several > 0 || !!data.rowsPaged) &&
                !(await confirmDanger(
                  data.rowsPaged
                    ? t("„Mehrere Personen“ ausschalten? Einträge mit mehr als einer Person behalten nur die erste.", "Turn off “Several people”? Records with more than one person keep only the first.")
                    : several === 1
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
            // People or linked records in a type that shows none of them: they
            // stay stored, and back in the old type they show again.
            if (
              stored &&
              hidesLinks({ before: stored, after: draft }) &&
              !(await confirmDanger(
                stored.type === "person"
                  ? t(
                      `„${stored.name}“ umwandeln? Die Personen passen nicht zum neuen Typ und werden nicht mehr angezeigt. Zurück im alten Typ sind sie wieder da.`,
                      `Convert “${stored.name}”? The people do not fit the new type and are no longer shown. They return when you change the type back.`,
                    )
                  : t(
                      `„${stored.name}“ umwandeln? Die verknüpften Einträge passen nicht zum neuen Typ und werden nicht mehr angezeigt. Zurück im alten Typ sind sie wieder da.`,
                      `Convert “${stored.name}”? The linked records do not fit the new type and are no longer shown. They return when you change the type back.`,
                    ),
                t("Umwandeln", "Convert"),
              ))
            )
              return;
            // People or linked records as something written (0.17.1): only
            // their names stay.
            if (
              stored &&
              becomesNames({ before: stored, after: draft }) &&
              !(await confirmDanger(
                ["select", "multiselect"].includes(draft.type)
                  ? stored.type === "person"
                    ? t(
                        `„${stored.name}“ in eine Auswahl umwandeln? Die Namen der Personen werden zu Optionen. Die Verknüpfung mit den Personen geht verloren.`,
                        `Turn “${stored.name}” into a choice? The people’s names become options. The link to the people is lost.`,
                      )
                    : t(
                        `„${stored.name}“ in eine Auswahl umwandeln? Die Titel der verknüpften Einträge werden zu Optionen. Die Verknüpfung geht verloren.`,
                        `Turn “${stored.name}” into a choice? The titles of the linked records become options. The link is lost.`,
                      )
                  : draft.type !== "text"
                  ? stored.type === "person"
                    ? t(
                        `„${stored.name}“ umwandeln? In den Einträgen stehen dann die Namen der Personen als Text. Die Verknüpfung mit den Personen geht verloren.`,
                        `Convert “${stored.name}”? The records then hold the people’s names as text. The link to the people is lost.`,
                      )
                    : t(
                        `„${stored.name}“ umwandeln? In den Einträgen stehen dann die Titel der verknüpften Einträge als Text. Die Verknüpfung geht verloren.`,
                        `Convert “${stored.name}”? The records then hold the titles of the linked records as text. The link is lost.`,
                      )
                  : stored.type === "person"
                  ? t(
                      `„${stored.name}“ in Text umwandeln? In den Einträgen stehen dann die Namen der Personen. Die Verknüpfung mit den Personen geht verloren.`,
                      `Turn “${stored.name}” into text? The records then hold the people’s names. The link to the people is lost.`,
                    )
                  : t(
                      `„${stored.name}“ in Text umwandeln? In den Einträgen stehen dann die Titel der verknüpften Einträge. Die Verknüpfung geht verloren.`,
                      `Turn “${stored.name}” into text? The records then hold the titles of the linked records. The link is lost.`,
                    ),
                t("Umwandeln", "Convert"),
              ))
            )
              return;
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
              takenOver ? { ticketTakeover: { fieldId: draft.id, ...(takeover.keepOld ? { copyName } : {}) } } : undefined,
            );
            if (r) setNewField(false);
            else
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
            {t("Beschreibung", "Description")}
            <textarea
              rows={2}
              maxLength={DESCRIPTION_MAX}
              placeholder={t("Wofür ist diese Eigenschaft?", "What is this property for?")}
              value={fieldDraft.description ?? ""}
              disabled={!editable || !allowFieldChanges || schemaBusy}
              onChange={(e) => setFieldDraft((f) => ({ ...f, description: e.target.value || undefined }))}
            />
          </label>
          <label>
            {t("Typ", "Type")}
            <Select
              aria-label={t("Eigenschaftstyp", "Property type")}
              value={fieldDraft.ai ? "@ai" : fieldDraft.parent ? "@parent" : fieldDraft.type}
              disabled={
                !editable || !allowFieldChanges || schemaBusy || !!relationPair || (isButton(fieldDraft) && fields.some((f) => f.id === fieldDraft.id))
              }
              onChange={(e) =>
                setFieldDraft((f) =>
                  e.target.value === "@ai"
                    ? { ...f, type: AI_OUTPUT_TYPES.includes(f.type) ? f.type : "text", parent: undefined, ai: { prompt: f.ai?.prompt || "" } }
                    : e.target.value === "@parent"
                    ? { ...f, type: "relation", parent: true, relationPage: page.id, pickerFilter: undefined, pickerSort: undefined, showWithSubPages: undefined, ai: undefined }
                    : {
                        ...f,
                        type: e.target.value as FieldType,
                        parent: undefined,
                        pickerFilter: undefined,
                        pickerSort: undefined,
                        showWithSubPages: undefined,
                        ai: undefined,
                        ...(() => {
                          const options = optionsOfValues(e.target.value as FieldType, f);
                          return options ? { options } : {};
                        })(),
                        // Another type starts without a default (#411).
                        defaultValue: e.target.value === f.type ? f.defaultValue : undefined,
                        // "Link" is a format of formulas only (#1047).
                        // So is "Datum" (#1385).
                        ...((f.format === LINK_FORMAT || f.format === FORMULA_DATE_FORMAT) && e.target.value !== "formula"
                          ? { format: undefined }
                          : {}),
                        // "Als Symbol" belongs to the type it was chosen for (#1079).
                        linkDisplay: undefined,
                        ...(e.target.value === "id" && !f.prefix ? { prefix: suggestedPrefix(page.title) } : {}),
                      },
                )
              }
            >
              {/* A type of a hidden block (time tracking, #836) only for the field that has it. */}
              {/* A property with values does not become a button, nor a button another property (#2087). */}
              {/* The SLA property comes with SLA tracking (… → SLA), never chosen here (#1264). */}
              {Object.entries(fieldNames).filter(([k]) => k === fieldDraft.type || (k !== "sla" && moduleShownIn(hiddenModules, FIELD_MODULE[k]) && !(k === "button" && fields.some((f) => f.id === fieldDraft.id)))).map(([k, n]) => (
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
            <div className="ai-field-run">
              <AiFillAll pageId={page.id} field={fieldDraft} onError={onError} onQueued={(n) => aiQueued(n)} />
              <small className="muted">{t("Berechnet die Werte aller Einträge neu (im Hintergrund).", "Recomputes the values of all records (in the background).")}</small>
            </div>
          )}
          {isButton(fieldDraft) && (
            <ButtonFieldSettings
              draft={fieldDraft}
              saved={fields.some((f) => f.id === fieldDraft.id)}
              automations={editable ? data.database.settings?.automations || [] : []}
              workflows={data.buttonWorkflows?.[fieldDraft.id] || []}
              disabled={!editable || !allowFieldChanges || schemaBusy}
              onChange={(buttonLabel) => setFieldDraft((f) => ({ ...f, buttonLabel: buttonLabel || undefined }))}
              // An unsaved change stays in the dialog: saved first.
              onSetUp={
                setUpButton && !fieldChanged
                  ? () => {
                      setNewField(false);
                      setUpButton(fieldDraft.id);
                    }
                  : undefined
              }
            />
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
                <option value="own">{t("Eigene Liste", "Custom list")}</option>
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
                    const renamed = optionRenames(f.options || [], options);
                    return { ...f, options, optionColors: carryColors(f.optionColors, renamed), optionSections: carrySections(f.optionSections, renamed, f.options) };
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
                sections={cleanSections(fieldDraft.optionSections, options)}
                // The options' order (#1105) and sections (#2144): saved with
                // the property, the text field shows the order at once.
                onArrange={
                  editable && allowFieldChanges && !schemaBusy
                    ? (next) => {
                        setOptionsText(null);
                        setOptionConfirm(null);
                        // An empty list removes the stored sections.
                        setFieldDraft((f) => ({ ...f, options: next.options, optionSections: next.sections.length || f.optionSections ? next.sections : undefined }));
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
                    ...(f.type === "formula" && e.target.value !== LINK_FORMAT ? { linkDisplay: undefined } : {}),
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
                      const display = e.target.value as Field["rollupDisplay"];
                      // Stars start at five unless a small maximum exists.
                      return {
                        ...f,
                        rollupDisplay: display,
                        ...(display === "rating" && (f.rollupMax || 0) > 10
                          ? { rollupMax: 5 }
                          : {}),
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
                  <NumberInput
                    aria-label={t("Anzahl Sterne", "Number of stars")}
                    min={1}
                    max={10}
                    required
                    value={ratingMax(fieldDraft)}
                    live
                    onValue={(rollupMax) => setFieldDraft((f) => ({ ...f, rollupMax }))}
                  />
                </label>
              )}
              {fieldDraft.rollupDisplay &&
                fieldDraft.rollupDisplay !== "number" &&
                fieldDraft.rollupDisplay !== "rating" && (
                  <label>
                    {t("Zielwert", "Target value")}
                    <NumberInput
                      aria-label={t("Zielwert", "Target value")}
                      min={0.000001}
                      step="any"
                      whole={false}
                      required
                      value={fieldDraft.rollupMax || 100}
                      live
                      onValue={(rollupMax) => setFieldDraft((f) => ({ ...f, rollupMax }))}
                    />
                  </label>
                )}
            </>
          )}
          {fieldDraft.type === "date" && (
            <>
              <label>
                {t("Datumsformat", "Date format")}
                <Select
                  aria-label={t("Datumsformat", "Date format")}
                  value={fieldDraft.format || ""}
                  onChange={(e) =>
                    setFieldDraft((f) => ({ ...f, format: e.target.value }))
                  }
                >
                  {Object.entries(dateFormats).map(([key, label]) => (
                    <option key={key} value={key}>
                      {t(label)}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                {t("Zeitformat", "Time format")}
                <Select
                  aria-label={t("Zeitformat", "Time format")}
                  value={fieldDraft.timeFormat || ""}
                  onChange={(e) =>
                    setFieldDraft((f) => ({
                      ...f,
                      // "" – automatic (#1276): the reader's clock.
                      timeFormat: (e.target.value || undefined) as "24" | "12" | undefined,
                    }))
                  }
                >
                  {timeFormats.map(([key, label]) => (
                    <option key={key} value={key}>
                      {t(label)}
                    </option>
                  ))}
                </Select>
              </label>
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
                const timed = data.rowsPaged ? 0 : data.rows.filter((r) => isTimed(r.cells[fieldDraft.id])).length;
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
              titleText={recordTitleText}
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
                : t("Erstelle zuerst eine Eigenschaft „Übergeordneter Eintrag“.", "First add a “Parent record” property.")}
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
                      pickerSort: undefined,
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
          {fieldDraft.type === "relation" && !fieldDraft.parent && (
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={!!fieldDraft.showWithSubPages}
                disabled={!editable || !allowFieldChanges || !fieldDraft.relationPage}
                onChange={(e) => setFieldDraft((f) => ({ ...f, showWithSubPages: e.target.checked || undefined }))}
              />
              <span>
                {t("Bei den Unterseiten zeigen", "Show with the sub-pages")}
                <small className="muted">{t("Die verknüpften Einträge stehen dann auch unter den Unterseiten des Eintrags.", "The linked records are then also listed below the record's sub-pages.")}</small>
              </span>
            </label>
          )}
          {/* The conditions the picker opens with (#1709); also for the parent record of subtasks. */}
          {fieldDraft.type === "relation" && editable && allowFieldChanges && (
            <RelationDefaultFilter
              field={fieldDraft}
              fields={targetFields(fieldDraft.relationPage)}
              members={members}
              onChange={(pickerFilter) => setFieldDraft((f) => ({ ...f, pickerFilter }))}
            />
          )}
          {/* The order of the picker and the cells (#2137). */}
          {fieldDraft.type === "relation" && editable && allowFieldChanges && (
            <RelationSortSetting field={fieldDraft} fields={targetFields(fieldDraft.relationPage)} onChange={(pickerSort) => setFieldDraft((f) => ({ ...f, pickerSort }))} />
          )}
          {fieldDraft.type === "rollup" && (
            <>
              <label>
                {t("Relation", "Relation")}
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
                  <option value="">{t("Nur verknüpfte Einträge zählen", "Only count linked records")}</option>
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
                      aggregate: e.target.value as Field["aggregate"],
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
                          rollupDisplay: e.target
                            .value as Field["rollupDisplay"],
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
                        <NumberInput
                          aria-label={t("Rollup-Zielwert", "Rollup target value")}
                          min={0.000001}
                          step="any"
                          whole={false}
                          required
                          value={fieldDraft.rollupMax || 100}
                          live
                          onValue={(rollupMax) => setFieldDraft((f) => ({ ...f, rollupMax }))}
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
            fields={fields}
            rows={data.rows}
            related={related}
            relatedSchemas={data.relatedSchemas}
            members={members}
            onConditions={(requiredWhen) =>
              setFieldDraft((f) => {
                const { requiredWhen: _old, ...rest } = f;
                return requiredWhen ? { ...rest, requiredWhen } : rest;
              })
            }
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
            <div className="option-rename-confirm" role="group" aria-labelledby="option-rename-confirm-title">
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
                        {data.rowsPaged
                          ? merges.has(r)
                            ? t(`„${from}“ mit „${to}“ zusammenführen.`, `Merge “${from}” into “${to}”.`)
                            : t(`„${from}“ in „${to}“ umbenennen.`, `Rename “${from}” to “${to}”.`)
                          : merges.has(r)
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
      {calculationEdit && (
        <CalculationEditor
          field={calculationEdit.field}
          labels={labelContext}
          initial={calculationEdit.choice}
          rows={shown}
          version={calculationEdit.version}
          currentVersion={data.database.version}
          editable={viewEditable}
          onClose={() => setCalculationEdit(null)}
          onSave={async (choice) => {
            if (!viewEditable || schemaBusy) return null;
            const target = data.database.views.find(
              (v) => v.id === calculationEdit.viewId,
            );
            if (!target)
              throw new Error(t("Diese Ansicht ist nicht mehr verfügbar.", "This view is no longer available."));
            const calculations = {
              ...target.calculations,
              ...(choice === undefined
                ? {}
                : { [calculationEdit.field.id]: choice }),
            };
            if (choice === undefined)
              delete calculations[calculationEdit.field.id];
            return updateSchema(
              fields,
              data.database.views.map((v) =>
                v.id === target.id ? { ...v, calculations } : v,
              ),
              undefined,
              calculationEdit.version,
            );
          }}
        />
      )}
      <Modal
        open={newView}
        onClose={() => setNewView(false)}
        title={t("Ansicht hinzufügen", "Add view")}
        wide
        sheet
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void creatingView.run(async () => {
              const vid = crypto.randomUUID();
              const r = await updateSchema(fields, [
                ...data.database.views,
                {
                  id: vid,
                  name: viewName,
                  type: viewType,
                  ...(viewType === "flowlet" && newFlowlet ? { flowlet: viewPlacement(newFlowlet, vid) } : {}),
                  filters: [],
                  sorts: [],
                  // New timelines draw calm arrows (#395).
                  ...(viewType === "timeline" ? { timeline: NEW_TIMELINE } : {}),
                  // New galleries show the cover, else the first image (#982).
                  ...(viewType === "gallery" ? { gallery: newGallery } : {}),
                },
              ]);
              if (r) {
                setViewId(vid);
                setNewView(false);
              }
            });
          }}
        >
          <fieldset className="view-type-picker">
            <legend>{t("Darstellung", "Display")}</legend>
            <div role="radiogroup" aria-label={t("Darstellung", "Display")} className="view-type-grid">
              {viewTypesHere.map((type) => {
                const Icon = viewIcons[type];
                return (
                  <label key={type} className="view-type-card" data-active={viewType === type}>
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
            <button className="button primary" disabled={creatingView.busy || (viewType === "flowlet" && !newFlowlet)}>{t("Ansicht erstellen", "Create view")}</button>
          </div>
        </form>
      </Modal>
      <Modal sheet
        open={manageTemplates}
        onClose={() => setManageTemplates(false)}
        title={t("Eintragsvorlagen", "Record templates")}
      >
        <p className="muted">
          {t("Speichere einen Eintrag mit seinen Eigenschaften und Inhalten als Vorlage. Platzhalter wie {{Firma}} oder {{Heute}} werden beim Anwenden durch die Werte des Eintrags ersetzt.", "Save a record with its properties and content as a template. Placeholders like {{Company}} or {{Today}} are replaced with the record's values when the template is applied.")}
        </p>
        <button
          className="button"
          onClick={() => {
            setManageTemplates(false);
            void createRow({}, true, null);
          }}
        >
          {t("Leeren Eintrag erstellen", "Create empty record")}
        </button>
        {data.rowTemplates?.map((template) => (
          // A group: "Verwenden", "Bearbeiten" and "Standardvorlage" are named alike in each.
          <div className="row-template-item" key={template.id} role="group" aria-label={template.name}>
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
                  void createRow({}, true, template.id);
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
                  if (!created) return;
                  const draft = { rowId: created.id, templateId: template.id };
                  setTemplateDraft(draft);
                  try {
                    sessionStorage.setItem(templateDraftKey, JSON.stringify(draft));
                  } catch {}
                }}
              >
                {t("Bearbeiten", "Edit")}
              </button>
              <button
                className="icon-button danger"
                title={t(`Vorlage ${template.name} löschen`, `Delete template ${template.name}`)}
                onClick={async () => {
                  if (await confirmDanger(t(`Vorlage „${template.name}“ löschen? Ihre Eigenschaften und ihr Inhalt gehen verloren. Bereits erstellte Einträge bleiben erhalten.`, `Delete the template “${template.name}”? Its properties and content are lost. Records already created are kept.`), t("Löschen", "Delete")))
                    void act({ action: "row.template.delete", templateId: template.id });
                }}
              >
                <Trash />
              </button>
            </div>
          </div>
        ))}
      </Modal>
      {(aiSummary || aiSummaryUsed) && <AiSummaryDialog target={aiSummary} onClose={() => setAiSummary(null)} />}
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
        // "Seitenkommentare: über dem Text" (#1282, lib/page-layout-prefs.ts).
        const commentsFirst = commentsAbove && recordMode === "full";
        // The record's e-mail addresses (#1439, lib/record-mail.ts): "Mail"
        // shows for people with the mail client; attached mails show for
        // everyone in the History tab (#1440).
        const recordMailAddresses = selected ? recordAddresses(fields, selected.cells) : [];
        const recordMailShown = !!selected && !selectedCreating && recordMailAddresses.length > 0 && mailAvailable();
        // What leads to the record: below its properties, or below its
        // content (#2011, lib/discovery-lists.ts).
        const recordLists = (place: "properties" | "bottom") =>
          selected && (
            <RecordLists
              place={place}
              pageId={page.id}
              rowId={selected.id}
              version={selected.version}
              editable={!!selectedEditable}
              relatedChoice={data.recordRelatedCollapsed}
              onRefresh={onRefresh}
              onError={onError}
            />
          );
        const recordComments = selected && commentsShown && (
          <RecordActivity
            key={`activity-${selected.id}`}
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
          <div className={`row-detail${phoneRecord ? " phone-record" : ""}`} ref={phoneRecord ? phoneRecordRef : watchRecordWidth}>
            {phoneRecord && phoneArrange && (
              <div className="phone-arrange-bar" role="status">
                <span>{t("Tippe auf einen Griff, um die Eigenschaft zu verschieben.", "Tap a handle to move the property.")}</span>
                <button type="button" className="button primary compact" onClick={() => setPhoneArrange(false)}>
                  {t("Fertig", "Done")}
                </button>
              </div>
            )}
            {backStep && !phoneRecord && <RecordCameFrom step={backStep} />}
            {backStep && phoneRecord && (
              <p className="related-record-origin">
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
              <p className="related-record-origin">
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
                <div className="occurrence-banner" role="status">
                  <span>
                    {t("Termin am", "Occurrence on")}{" "}
                    {new Date(`${occurrence.date}T00:00:00`).toLocaleDateString(
                      LOCALE_TAG,
                      {
                        weekday: "short",
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      },
                    )}{" "}
                    {t("aus einer Serie. Änderungen hier gelten für alle Termine.", "from a series. Changes here apply to all occurrences.")}
                  </span>
                  {selectedEditable && scheduleWritable(rights, selected, scheduleFields(fields, view).start ?? fields.find((f) => f.type === "date"), scheduleFields(fields, view).end) && (
                    <span className="occurrence-actions">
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
                              ...(start && end ? { endField: end.id } : {}),
                            });
                            const created = (result as { id?: string } | null)
                              ?.id;
                            if (created) setRowId(created);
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
            {layoutOpen && editable && allowFieldChanges && (
              <RecordLayoutEditor
                layout={recordLayout}
                fields={fields}
                save={(layout) =>
                  act({ action: "database.recordLayout", layout })
                }
              />
            )}
            {selected.role === "viewer" && (
              <p className="row-access-note" role="note">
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
              <div className="row-title-tools">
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
                  onSave={(title, from) => updateCell(selected, fields[0], title, from)}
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
                  onSave={(v, from) => updateCell(selected, fields[0], v, from)}
                />
              ) : selectedEditable && !fieldLocked(selected, fields[0]) && titleMode(fields[0]) === "editor" ? (
                // Other types (a checkbox, relation, files …): the property's
                // own editor, as in the table.
                <span className="row-title-editor">
                  <CellInput
                    field={fields[0]}
                    value={selected.cells[fields[0].id]}
                    members={members}
                    related={related}
                    schemas={labelContext.schemas}
                    links
                    optionPicker={optionPicker(fields[0])}
                    relationFilter={relationFilter(fields[0])}
                    relationOrder={relationOrderOf(fields[0])}
                    onChange={(v, from) => updateCell(selected, fields[0], v, from)}
                    keepRequired={requiredIn(fields[0], selected.cells, fields)}
                    upload={uploadFile}
                    files={data.files}
                  />
                </span>
              ) : (
                <span className="row-title-value">
                  {titleMode(fields[0]) === "text"
                    ? cellText(selected.cells[fields[0].id]) || t("Ohne Titel", "Untitled")
                    : titleDisplayText(fields[0], selected.cells[fields[0].id], labelContext) || t("Ohne Titel", "Untitled")}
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
                    onAddProperty={() => {
                      // The new, still empty property shows among folded ones too.
                      setShowEmpty(true);
                      openPropertiesRef.current();
                    }}
                    onEditProperty={openFieldSettings}
                    render={(f) => (
                    <Fragment key={`${selected.id}-${f.id}`}>
                      <PropertyRow>
                        <span className="row-property-name">
                          <FieldTypeIcon field={f} />
                          {f.description ? (
                            <button
                              type="button"
                              className="row-property-label described-name"
                              {...described(f.name, f.description)}
                              onClick={(e) => showDescription(e.currentTarget, f.name, f.description!)}
                            >
                              {f.name}
                            </button>
                          ) : (
                            <span className="row-property-label">{f.name}</span>
                          )}
                          {requiredIn(f, selected.cells, fields) && <RequiredMark />}
                          {contactLocked(data.contacts, selected.id, f.id) && <LdapMarker />}
                          {isMissing(f, selected.cells, fields) && <RequiredMissing label />}
                        </span>
                        {computedTypes.includes(f.type) ? (
                          // Computed: shown, never edited.
                          <span className="record-value readonly">
                            {/* Listed records as the chips a relation has (#1945). */}
                            {(f.type === "rollup" && listedDatabase(f, labelContext) ? recordValueDisplay : display)(
                              { ...selected, cells: computedCells(selected, fields, related, data.relatedSchemas) },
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
                            void onRefresh().catch(() => {});
                            void aiStatus.reload();
                          }}
                          onError={onError}
                        />
                      )}
                      {f.type === "date" && !phoneRecord && reminderRow(selected, f) && reminderControl(selected, f)}
                      {f.id === firstDateId && dateExtras?.recurrence && recurrenceControl(selected)}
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
                {/* Flowlet views that also stand in the records (#2092): the
                    view's block and settings, with this record alone. */}
                {!selectedCreating && data.sourceVersion === undefined && data.database.views.map((v) => v.type === "flowlet" && v.flowlet && v.flowletInRecords && (
                  <FlowletHost
                    key={`flowlet-${v.id}-${selected.id}`}
                    pageId={page.id}
                    blockId={v.id}
                    placement={v.flowlet}
                    surface="record"
                    editable={selectedEditable && !readingRecord}
                    view={{ databaseId: page.id, recordId: selected.id, state: () => ({}) }}
                    revision={JSON.stringify(selected.cells)}
                    onMenu={() => {}}
                    onSave={async ({ bindings }) => {
                      if (bindings === undefined) return;
                      try {
                        await api("/api/command", { action: "database.flowlet", pageId: page.id, viewId: v.id, bindings });
                        await onRefresh();
                      } catch (error) {
                        onError((error as Error).message);
                      }
                    }}
                  />
                ))}
                {/* Loaded from the server: once it has the record (#608). */}
                {!selectedCreating && recordLists("properties")}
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
                    linkedOf={{ fields, cells: selected.cells, names: labelContext, related, onOpen: openRelated }}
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
                    linkedOf={{ fields, cells: selected.cells, names: labelContext, related, onOpen: openRelated }}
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
                        titleText={recordTitleText}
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
                {!selectedCreating && recordLists("bottom")}
                {!commentsFirst && recordComments}
              </div>
            </div>
            {/* Not while reading (#1837): back to editing first. */}
            {selectedEditable && !readingRecord && !phoneRecord && (
              <button
                className="button danger"
                onClick={() => {
                  // Gone at once; "Rückgängig" in the toast brings it back.
                  const id = selected.id;
                  dropRecord();
                  void act({ action: "row.delete", rowId: id });
                }}
              >
                <Trash />
                {t("In den Papierkorb", "Move to trash")}
              </button>
            )}
          </div>
        );
        if (docked && selected)
          return (
            <Suspense fallback={null}>
              <SidePanel
                kind="record"
                owner={`record:${page.id}`}
                label={recordName}
                title={recordTitle}
                actions={recordActions(selected)}
                onClose={closeRecord}
                onEvict={dropRecord}
                className="record-dock"
                // A new record keeps the focus in its title.
                autoFocus={freshRowId !== selected.id}
              >
                {detail}
              </SidePanel>
            </Suspense>
          );
        if (pageRecord && selected)
          return (
            <section ref={recordPage} tabIndex={-1} className={`record-page${recordFullWidth ? " record-page-wide" : ""}${besideText ? " record-page-side" : ""}`} aria-label={recordName}>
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
          const opener = recordOpener();
          if (!opener) return;
          event.preventDefault();
          opener.focus();
        }}
        title={t("Eintrag", "Record")}
        name={recordName}
        wide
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
      {selected && rowIconPicker && (
        <Modal sheet
          open
          title={t("Symbol des Eintrags", "Record icon")}
          onClose={() => setRowIconPicker(false)}
        >
          {/* The page icon dialog's tabs Emoji · Symbole · Bild (#788). */}
          <IconChoice
            current={selected.icon || ""}
            image={{ pageId: page.id, images: data.images || [] }}
            onSelect={async (icon) => {
              if (
                await act({
                  action: "row.appearance",
                  rowId: selected.id,
                  version: selected.version,
                  icon,
                })
              )
                setRowIconPicker(false);
            }}
            onRemove={
              selected.icon
                ? async () => {
                    if (
                      await act({
                        action: "row.appearance",
                        rowId: selected.id,
                        version: selected.version,
                        icon: "",
                      })
                    )
                      setRowIconPicker(false);
                  }
                : undefined
            }
          />
        </Modal>
      )}
      {selected && rowCoverPicker && (
        <CoverPicker
          page={{ ...page, cover: selected.cover || "", cover_position: 50 }}
          images={data.images || []}
          positioned={false}
          rowId={selected.id}
          title={recordTitleText(selected)}
          removeImage={(fileId) => mutate({ action: "file.delete", fileIds: [fileId], unusedOnly: true })}
          restoreImage={(fileId) => mutate({ action: "file.restore", fileId })}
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
            { icon: <CopySimple />, label: t("Duplizieren", "Duplicate"), run: () => void duplicateView(v.id) },
            { icon: <SlidersHorizontal />, label: t("Einstellungen …", "Settings …"), run: () => (setViewId(v.id), setConfig(true)) },
            {
              icon: <Star weight={v.default ? "fill" : "regular"} />,
              label: v.default ? t("Nicht mehr Standardansicht", "No longer the default view") : t("Als Standardansicht festlegen", "Set as default view"),
              run: () => void setDefaultView(v.id),
            },
            "separator",
            { icon: <ArrowLeft />, label: t("Nach links", "Move left"), disabled: index === 0, run: () => void reorderView(v.id, views[index - 1].id, false) },
            { icon: <ArrowRight />, label: t("Nach rechts", "Move right"), disabled: index === views.length - 1, run: () => void reorderView(v.id, views[index + 1].id, true) },
            "separator",
            { icon: <Trash />, label: t("Ansicht löschen", "Delete view"), danger: true, disabled: views.length < 2, run: () => void deleteView(v.id) },
          ];
          return viewMenu.sheet ? (
            <PhoneViewMenu title={v.name} description={v.description} items={items} onClose={() => setViewMenu(null)} />
          ) : (
            <ContextMenu x={viewMenu.x} y={viewMenu.y} label={t("Ansicht", "View")} onClose={() => setViewMenu(null)} items={items} />
          );
        })()}
      {/* Renaming on phones: a sheet (the tabs rename in place). */}
      {renamingView &&
        phoneLayout &&
        (() => {
          const v = views.find((x) => x.id === renamingView);
          if (!v) return null;
          return <PhoneViewRename name={v.name} onSave={(name) => void renameView(v.id, name)} onClose={() => setRenamingView(null)} />;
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
                  run: () => void setOptionColor(f.id, optionMenu.option, color),
                })),
                "separator" as const,
                { icon: <SlidersHorizontal />, label: t("Optionen bearbeiten …", "Edit options …"), run: () => openFieldSettings(f) },
              ]}
            />
          );
        })()}
      {ruleForButton && (
        <DatabaseToolPanels
          panel="automations"
          setPanel={() => setRuleForButton(null)}
          startButton={ruleForButton}
          page={page}
          database={data.database}
          members={members}
          editable={!!editable}
          act={act}
          templates={data.rowTemplates}
          databases={pages.filter((p) => p.kind === "database" && !p.deleted_at && p.workspace_id === page.workspace_id).map((p) => ({ id: p.id, title: p.title }))}
        />
      )}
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
                sortable={!isButton(f)}
                fieldChanges={optionsEditable}
                viewEditable={viewEditable}
                canHide={canHideField(fields, f.id)}
                onEdit={() => openFieldSettings(f)}
                onSort={(direction) => void updateView({ sorts: sortByColumn(view.sorts, f.id, direction) })}
                onFilter={() => addFilter(f.id)}
                onHide={() => void updateView({ hiddenFields: [...hiddenFields, f.id] })}
                onFit={(all) => void fitColumns(all ? visibleFields.map((x) => x.id) : [f.id])}
                frozen={frozenColumns.includes(f.id)}
                onFreeze={() => freezeColumn(f.id)}
                wraps={wraps(f)}
                onWrap={() => void updateView({ wrapFields: withWrap(view, f.id, !wraps(f)) })}
                onClose={() => setHeaderMenu(null)}
              />
            </Suspense>
          );
        })()}
      {recordMenu && <RecordContextMenu x={recordMenu.x} y={recordMenu.y} actions={contextMenuActions(recordMenu.rowIds)} onClose={() => setRecordMenu(null)} />}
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
          records={viewOrder().slice(0, 50).map((r) => ({ id: r.id, title: recordTitleText(r) }))}
          onClose={() => setPdfTemplates(false)}
        />
      )}
      {serialMail && (
        <SerialMailDialog pageId={page.id} viewId={view.id} viewName={view.name} query={appliedQuery} onClose={() => setSerialMail(false)} onChanged={() => void onRefresh()} />
      )}
      {linkCheck && (
        <LinkCheckDialog
          pageId={page.id}
          titleText={recordTitleText}
          view={{ id: view.id, name: view.name }}
          query={appliedQuery}
          searchIn={searchField}
          fields={fields}
          readOnly={data.readOnlyFields || []}
          canAddFields={allowFieldChanges}
          rows={data.rowsPaged ? null : shown}
          act={act}
          onClose={() => setLinkCheck(false)}
        />
      )}
      {qrLabels && (
        <QrLabelsDialog
          pageId={page.id}
          titleText={recordTitleText}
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
            void onRefresh().catch(() => {});
            location.hash = pageLocationHash({ pageId: created });
          }}
        />
      )}
      {transfer && (
        <TransferDialog
          pageId={page.id}
          rowIds={transfer.rowIds}
          initialMode={transfer.mode}
          canMove={writableIds(transfer.rowIds)}
          act={async (b) => {
            await saveOpenRecord(transfer.rowIds);
            return act(b);
          }}
          onClose={() => setTransfer(null)}
          onDone={(message, mode) => {
            setTransfer(null);
            setSelection(new Map());
            // A copy leaves the open record open.
            if (mode === "move" && transfer.rowIds.includes(rowId || "")) dropRecord();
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
  const more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    const el = ref.current;
    if (!auto || !el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && more.current(),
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

// Files cells contain several controls; a <label> would forward every click
// to the first one (the file chooser).
// Title of a record, edited in place. Enter, leaving the field and closing
// the record save. Escape closes the record (the dialog hears it before the
// field) and unmounts the field without a blur, so what was typed is saved
// when the field goes – like the record's text.
function RowTitle({
  value,
  focus,
  onSave,
}: {
  value: string;
  focus: boolean;
  onSave: (title: string, from?: { value: unknown }) => unknown;
}) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLTextAreaElement>(null);
  // Typed and not saved yet.
  const typed = useRef<string | null>(null);
  // The title it was typed over: it stays typed when somebody else changes
  // the title meanwhile, and saving asks which one counts.
  const from = useRef(value);
  const latest = useRef({ value, onSave });
  useEffect(() => {
    latest.current = { value, onSave };
  });
  const save = useRef(() => {
    if (typed.current === null) return;
    const title = typed.current.replace(/\s+/g, " ").trim();
    typed.current = null;
    if (title === latest.current.value || title === from.current) setDraft(latest.current.value);
    else {
      const replaced = from.current !== latest.current.value;
      const result = latest.current.onSave(title, { value: from.current });
      if (replaced) void Promise.resolve(result).then(() => typed.current === null && setDraft(latest.current.value));
    }
  }).current;
  useEffect(() => () => save(), [save]);
  useEffect(() => {
    if (typed.current === null) setDraft(value);
  }, [value]);
  useEffect(() => {
    if (!focus) return;
    input.current?.focus();
    input.current?.select();
  }, [focus]);
  // One line that grows with long titles, also when the width changes
  // (the dialog opens with an animation, phones rotate).
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [draft]);
  return (
    <textarea
      ref={input}
      className="row-title-input"
      aria-label={t("Titel des Eintrags", "Record title")}
      placeholder={t("Ohne Titel", "Untitled")}
      rows={1}
      value={draft}
      onChange={(e) => {
        if (typed.current === null) from.current = value;
        typed.current = e.target.value.replace(/\n/g, "");
        setDraft(typed.current);
      }}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") e.stopPropagation();
      }}
    />
  );
}

// A title of another type than text (#529) – a date, number, select or
// person: shown as the table shows it ("23. Nov. 2026", "12,5 kg"), typed
// as text on focus ("23.11.2026") and read into the stored value
// (lib/title-input.ts). What cannot be read stays in the field with a hint
// below it; nothing is saved then.
function TypedTitle({
  field,
  value,
  members,
  focus,
  onSave,
}: {
  field: Field;
  value: unknown;
  members: User[];
  focus: boolean;
  onSave: (value: unknown, from?: { value: unknown }) => unknown;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => titleEditText(field, value, { members }));
  const [error, setError] = useState("");
  const errorId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  // Typed and not saved yet.
  const typed = useRef<string | null>(null);
  // The value it was typed over, as in RowTitle.
  const from = useRef(value);
  const latest = useRef({ field, value, members, onSave, t });
  useEffect(() => {
    latest.current = { field, value, members, onSave, t };
  });
  // Reads what was typed; true when it was saved or nothing changed.
  const save = useRef(() => {
    if (typed.current === null) return true;
    const { field, value, members, onSave, t } = latest.current;
    const result = parseTitleInput(field, typed.current, { t, members, current: value });
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    typed.current = null;
    setError("");
    if (sameCell(result.value, value) || sameCell(result.value, from.current)) setDraft(titleEditText(field, value, { members }));
    else {
      const replaced = !sameCell(from.current, value);
      const saved = onSave(result.value, { value: from.current });
      if (replaced) void Promise.resolve(saved).then(() => typed.current === null && setDraft(titleEditText(field, latest.current.value, { members })));
    }
    return true;
  }).current;
  useEffect(() => () => void save(), [save]);
  useEffect(() => {
    if (typed.current !== null) return;
    setDraft(titleEditText(field, value, { members }));
    setError("");
  }, [field, value, members]);
  useEffect(() => {
    if (!focus) return;
    input.current?.focus();
    input.current?.select();
  }, [focus]);
  const shown = editing || error ? draft : titleDisplayText(field, value, { members });
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [shown]);
  return (
    <span className="row-title-typed">
      <textarea
        ref={input}
        className="row-title-input"
        aria-label={t(`Titel des Eintrags (${field.name})`, `Record title (${field.name})`)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        placeholder={titlePlaceholder(field, t)}
        rows={1}
        value={shown}
        onFocus={() => setEditing(true)}
        onChange={(e) => {
          if (typed.current === null) from.current = value;
          typed.current = e.target.value.replace(/\n/g, "");
          setDraft(typed.current);
          setError("");
        }}
        onBlur={() => {
          save();
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            // A value that cannot be read keeps the focus with its hint.
            if (save()) e.currentTarget.blur();
          } else if (e.key === "Escape") e.stopPropagation();
        }}
      />
      {error && (
        <span id={errorId} className="row-title-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

// Marks a narrow record (below RECORD_SIDE_MIN_WIDTH, #1070) with
// data-narrow: its side properties move above the text (app/globals.css,
// "A narrow record"). A container query would make the record the
// containing block of the fixed menus in its text (#75). The first
// measurement lands before the first paint.
function watchRecordWidth(el: HTMLDivElement | null) {
  if (!el || typeof ResizeObserver === "undefined") return;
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
function PropertyRow({ children }: { children: ReactNode }) {
  return <div className="row-property">{children}</div>;
}
// A new status (option of the grouping property) straight from the board:
// it becomes its own column.
function AddBoardGroup({
  existing,
  disabled,
  onAdd,
}: {
  existing: string[];
  disabled: boolean;
  onAdd: (name: string) => Promise<unknown>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const adding = useOnce();
  const submit = async () => {
    const value = name.trim();
    if (!value) return setOpen(false);
    if (existing.some((o) => o.toLocaleLowerCase("de") === value.toLocaleLowerCase("de")))
      return setError(t("Diese Gruppe gibt es schon.", "This group already exists."));
    const result = await onAdd(value);
    if (result === null) return;
    setName("");
    setError("");
    setOpen(false);
  };
  return open ? (
    <form
      className="board-add-group open"
      onSubmit={(e) => {
        e.preventDefault();
        void adding.run(submit);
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
          setName(e.target.value);
          setError("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
            setName("");
            setError("");
          }
        }}
      />
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
      <div className="board-add-group-actions">
        <button type="submit" className="button primary compact" disabled={disabled || !name.trim()}>
          {t("Hinzufügen", "Add")}
        </button>
        <button
          type="button"
          className="button compact"
          onClick={() => {
            setOpen(false);
            setName("");
            setError("");
          }}
        >
          {t("Abbrechen", "Cancel")}
        </button>
      </div>
    </form>
  ) : (
    <button type="button" className="board-add-group" onClick={() => setOpen(true)}>
      <Plus size={16} />
      {t("Gruppe hinzufügen", "Add group")}
    </button>
  );
}
