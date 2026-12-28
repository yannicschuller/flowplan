"use client";
import { mailCardNode } from "@/modules/mail/ui/mail-card-view";
import { z } from "zod";
import { elementOf, htmlElementOf } from "@/modules/ui/dom-target";
import { announcePageSaved } from "@/modules/document-model/page-saved";
import { flushSync } from "react-dom";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { TaskStatusMenu, type TaskStatusTarget } from "@/modules/editor-kit/ui/task-status-menu";
import { DocumentOutline, OutlineToggle, useOutline } from "@/modules/documents/ui/document-outline";
import { chatTextToHtml, looksLikeChatText, mathFromPastedHtml, plainLines } from "@/modules/documents/chat-paste";
import { classifyError, describeError, kindForStatus } from "@/modules/shared/error-kinds";
import { reveal } from "@/modules/ui/motion";
import { nativeScan, nativeScanAvailable } from "@/modules/ui/native-app";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { layerHost } from "@/modules/ui/ui/layer-host";
import type { BlockHit as BlockSearchHit } from "@/modules/documents/block-links";
import { MentionPicker, linkJournalDay, type MentionChoice, type ReferenceOptionProps } from "@/modules/documents/ui/mention-picker";
import { DateChipDialog } from "@/modules/documents/ui/date-chip-dialog";
import { DATE_CHIP, DateChip, chipValue } from "@/modules/document-model/date-chip-node";
import type { DateChipValue } from "@/modules/document-model/date-chip";
import { localDate as todayLocal } from "@/modules/shared/journal-links";
import { TaskDue, pickTaskDue, taskLineAt } from "@/modules/editor-kit/task-due-plugin";
import { withTaskAssignee } from "@/modules/document-model/task-assignee";
import { CalcHint, calcHintShown } from "@/modules/math/calc-hint-plugin";
import { atOpensMention, typedMenu } from "@/modules/editor-kit/mention-trigger";
import type { AnnotationResult } from "@/modules/documents/ui/image-annotator";
import dynamic from "@/modules/ui/ui/lazy-view";
// The mask editor of flashcards (image occlusion) loads when it opens.
// Only after "Annotate image": its own chunk, out of the document page's first load.
const ImageAnnotator = dynamic(() => import("@/modules/documents/ui/image-annotator").then((m) => m.ImageAnnotator), { ssr: false });
const DocumentPictureDialog = dynamic(() => import("@/modules/ai/ui/ai-picture-document"), { ssr: false });
const OcclusionEditor = dynamic(() => import("@/modules/study/ui/occlusion-editor").then((m) => m.OcclusionEditor), { ssr: false });
// "In Tabelle umwandeln" of a spreadsheet card (#790): its dialog and the embed.
const SheetToTable = dynamic(() => import("@/modules/import-export/ui/sheet-to-table"), { ssr: false });
const MarkdownSourceView = dynamic(() => import("@/modules/documents/ui/markdown-source").then((m) => m.MarkdownSourceView), { ssr: false });
const CitationDialog = dynamic(() => import("@/modules/documents/ui/citation-dialog").then((m) => m.CitationDialog), { ssr: false });
const LinkPopover = dynamic(() => import("@/modules/documents/ui/link-popover").then((m) => m.LinkPopover), { ssr: false });
// "Aus der Mediathek" (#947): loaded when opened.
const MediaPickerDialog = dynamic(() => import("@/modules/files/ui/media-picker"), { ssr: false });
import { FunctionPlotView } from "@/modules/math/ui/function-plot-view";
import { FlowDiagramView, openNextFlowDiagram } from "@/modules/editor-kit/ui/flow-diagram-view";
import { MetricView } from "@/modules/editor-kit/ui/metric-view";
import { QueryBlockNodeView, openNextQueryBlock } from "@/modules/documents/ui/query-block-node";
import { insertPageBlock, pageBlockNodes } from "@/modules/documents/ui/page-blocks-node";
import { PageEmbedNodeView, openNextPageEmbed } from "@/modules/documents/ui/page-embed-node";
import { TicketRefs } from "@/modules/editor-kit/ticket-ref-plugin";
import { AutoLinkRules } from "@/modules/editor-kit/auto-link-plugin";
import { MathDollars, outsideDollarMath } from "@/modules/math/math-input";
import { newPlot } from "@/modules/math/plot-config";
import {
  changesSuggestions,
  resolveSuggestions,
  suggestionGroups,
  Suggestion,
  SuggestChanges,
} from "@/modules/document-model/suggestions";
import { syncedBlockNode, type PagePlace, type SyncedContext } from "@/modules/documents/ui/synced-block";
import { meetingNode, MeetingCiteView, MeetingTranscriptView, type MeetingContext } from "@/modules/meetings/ui/meeting-block";
import { MeetingAgenda, MeetingSegmentNode, MeetingSummary } from "@/modules/document-model/meeting-schema";
import { VoiceRecorder } from "@/modules/transcription/ui/voice-recorder";
// A video clip (modules/calls/clips.ts): the recorder loads when "/Clip" opens it.
const ClipRecorder = dynamic(() => import("@/modules/files/ui/clip-recorder").then((m) => ({ default: m.ClipRecorder })), { ssr: false });
import { TextMenu } from "@/modules/documents/ui/text-menu";
import { TableControls } from "@/modules/documents/ui/table-controls";
import { ImageTools } from "@/modules/documents/ui/image-tools";
import { TableShortcuts } from "@/modules/documents/table-commands";
import { AiWriter, blocksFromHtml, type AiWriterRequest } from "@/modules/ai/ui/ai-writer";
import { useAi, useAiAvailability, useAiBlockedHint } from "@/modules/ui/ui/ai-context";
import { AiResultsPanel, type AiResultsRequest } from "@/modules/ai/ui/ai-results";
import { transcribeRecording } from "@/modules/transcription/transcribe-client";
import { transcriptHtml, transcriptText } from "@/modules/transcription/transcript";
import { insertBelow } from "@/modules/editor-kit/insert-below";
import { canRecordInApp, recordInApp } from "@/modules/mobile/native-voice";
import type { Transcript } from "@/modules/shared/transcription";
import { aiTargetPlugin } from "@/modules/editor-kit/target";
import { aiInsertedPlugin, aiInsertTransaction, aiMarkdownToHtml, selectionText } from "@/modules/ai/insert";
import { registerAiInserter, registerAiReader } from "@/modules/editor-kit/editor-bridge";
import { BlockReactionAttribute, BlockReactions } from "@/modules/document-model/block-reactions";
import {
  BlockIdAttribute,
  blockLinkHref,
  blockLinkLabel,
  blockText,
  linkableBlockAt,
  linkableBlocks,
  newBlockId,
  parseBlockLink,
  validBlockId,
  withoutTakenBlockIds,
  type BlockTarget,
} from "@/modules/document-model/block-ids";
import { BlockIds, HeadingLinks } from "@/modules/document-model/block-ids-plugin";
import { showToast, showUndo } from "@/modules/ui/ui/toast";
import { documentStoreName, markUnsent, rescueOlderGenerations } from "@/modules/documents/ui/unsent-rescue";
import { accountHeaders, openWriter, type Writer } from "@/modules/unsent/ui/unsent-store";
import { noteLocked } from "@/modules/page-locks/unlock-signal";
import { copyImage } from "@/modules/documents/copy-image";
import { whiteboardEmbedNode } from "@/modules/whiteboards/ui/embed";
import { drawBlockNode } from "@/modules/notebooks/ui/ink/draw-block";
import { queueDrawingStart } from "@/modules/ui/ui/ink/drawing-start";
import { newDrawBlockId } from "@/modules/document-model/draw-block-node";
import { Select } from "@/modules/ui/ui/select";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import {
  FlowCode,
  highlightColors,
  Subscript,
  Superscript,
  TextColor,
  textColors,
} from "@/modules/document-model/text-marks";
import { embedFromUrl } from "@/modules/document-model/embed-providers";
import { nextcloudShareOf } from "@/modules/shared/nextcloud-links";
import { nextcloudConsentState } from "@/modules/nextcloud/nextcloud-consent";
import {
  mermaidNodeView,
  DiagramEditorDialog,
  type DiagramTarget,
} from "@/modules/editor-kit/ui/mermaid-editor";
import { DEFAULT_DIAGRAM } from "@/modules/document-model/mermaid-source";
import { drawioNodeView, DrawioEditorDialog, type DrawioTarget } from "@/modules/drawio/ui/drawio-editor";
import { drawioEditor, drawioOpenQueued, takeDrawioOpen } from "@/modules/drawio/editor-session";
import { DocumentBlockControls } from "@/modules/documents/ui/document-block-controls";
import { DocumentPreviewText, previewable, rememberTextOffset } from "@/modules/documents/ui/document-preview";
import { renameFileAt } from "@/modules/files/ui/file-rename";
import {
  BlockShortcuts,
  PlainNewLine,
  applyBlockChange,
  moveSelectedBlock,
} from "@/modules/documents/block-shortcuts";
import { BlockGaps } from "@/modules/editor-kit/block-gaps";
import { TextTurnShortcut, turnIntoText } from "@/modules/documents/block-turn";
import { useCanCreatePages } from "@/modules/workspaces/ui/create-rights";
import { readTable, tableTitle } from "@/modules/documents/table-read";
import { TABLE_DATABASE_LIMITS } from "@/modules/database-model/table-database";
import { flushOpenDocuments, registerDocumentFlush } from "@/modules/document-model/document-flush";
import { subPageCreator } from "@/modules/documents/ui/sub-page-create";
import { insertNewDatabase, type NewDatabaseView } from "@/modules/databases/ui/new-database-block";
import { HeadingFolds } from "@/modules/editor-kit/heading-folds-plugin";
import { SlashHint, showSlashHint } from "@/modules/editor-kit/slash-hint-plugin";
import { togglesAround, withTitleFocus } from "@/modules/document-model/toggle-view";
import { toggleDocumentKey } from "@/modules/document-model/toggle-memory";
import { Tab, Tabs } from "@/modules/document-model/tabs-block";
import { newTabs } from "@/modules/document-model/tabs-commands";
import { ColumnKeys, insideColumn } from "@/modules/document-model/columns-block";
import { ShortcutBlockquote } from "@/modules/documents/quote-shortcut";
import { quoteShortcut } from "@/modules/documents/quote-shortcut-pref-client";
import { useFormattingToolbar } from "@/modules/documents/toolbar-pref-client";
import { showsFormattingToolbar } from "@/modules/shared/toolbar-pref";
import { textLoaded } from "@/modules/editor-kit/typed-ahead";
import { floatingMenuOpened, onOtherFloatingMenu } from "@/modules/editor-kit/floating-menu";
import { useToolbarLayout } from "@/modules/documents/toolbar-layout-client";
import { moduleShownIn, SLASH_MODULE, VIEW_MODULE } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { TOOLBAR_DIVIDER, isGroupableItem, isToolbarBlock, isToolbarGroup, phoneToolbar, slashIdOf, toolbarEntries, type GroupableButton, type GroupableItem, type ToolbarBlock, type ToolbarButton, type ToolbarItem, type PhoneToolbarContext } from "@/modules/shared/toolbar-layout";
import { toolbarGroupLabel } from "@/modules/documents/toolbar-layout-labels";
import { collaborationCursors } from "@/modules/editor-kit/collaboration-cursors";
import { registerSave, takeRide, type Ride } from "@/modules/editor-kit/cursor-ride";
import type { CursorPeer } from "@/modules/document-model/cursor-protocol";
import { AUDIENCE_EVENT, audienceOthers, CURSOR_EVENT, PRESENCE_EVENT, setAudience, setLiveState, THREADS_EVENT, threadsKey, type LiveCursor, type LiveState } from "@/modules/editor-kit/live-state";
import { documentKey } from "@/modules/shared/live-key";
import { sameAsServer } from "@/modules/documents/yjs-compare";
import { MAX_VECTOR_CHARS } from "@/modules/document-model/live-vector";
import { RemoteSelection } from "@/modules/editor-kit/remote-selection";
import {
  commentMarkedNodeView,
  inlineCommentExtension,
  pendingCommentMoves,
} from "@/modules/comments/inline-comment-plugin";
import { InlineComments } from "@/modules/comments/ui/inline-comments";
import { EditableCodeBlock } from "@/modules/documents/ui/code-block";
import {
  linkedDatabaseNode,
  type LinkedEditorContext,
} from "@/modules/databases/ui/linked-database";
import { freshLinkedIds } from "@/modules/documents/linked-paste";
import { NodeSelection, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import { useEditor, EditorContent, useEditorState } from "@tiptap/react";
import { CLIP_TYPE, clipFileName, clipHref, getClip, registerClipTarget, trackClipTarget, type PdfClip } from "@/modules/ui/pdf-clip";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import {
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table";
import Placeholder from "@tiptap/extension-placeholder";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import Typography from "@tiptap/extension-typography";
import Collaboration from "@tiptap/extension-collaboration";
import { Extension } from "@tiptap/core";
import type { Editor as TiptapEditor, JSONContent } from "@tiptap/core";
import { SlashMenu, type SlashItem } from "@/modules/editor-kit/ui/slash-menu";
import { EmojiSuggest, useEmojiSuggest } from "@/modules/ui/ui/emoji-suggest";
import { TaskDateSuggest, useTaskDateSuggest } from "@/modules/tasks/ui/task-date-suggest";
import { TagSuggest, useTagSuggest } from "@/modules/documents/ui/tag-mention-suggest";
import { TagMentionView, useMentionTags } from "@/modules/documents/ui/tag-mention-view";
import { tagsForPage } from "@/modules/document-model/tag-mention";
import { useTagOptions } from "@/modules/document-model/ui/tag-options-context";
import { AlignMenu, HeadingMenu, ListMenu, ToolbarGroupMenu, ToolbarMoreMenu, type ToolbarGroupEntry } from "@/modules/documents/ui/format-menus";
import { ToolbarDropdown } from "@/modules/ui/ui/toolbar-dropdown";
import { readSlashRecents, rememberSlashCommand, slashSections, SUB_PAGE_KEYWORDS, type SlashSection } from "@/modules/editor-kit/slash-commands";
import type { SaveStatus } from "@/modules/document-model/save-status";
import { Fragment, memo, type FocusEvent as ReactFocusEvent, type SyntheticEvent, type ReactNode, type RefObject, useCallback, useImperativeHandle, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { errorMessage } from "@/modules/platform/error-message";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import {
  TextB,
  TextItalic,
  TextUnderline,
  TextStrikethrough,
  Highlighter,
  ChatCircle,
  Palette,
  TextSubscript,
  TextSuperscript,
  EyeSlash,
  Cards,
  Link as LinkIcon,
  Rows,
  Rectangle,
  ListBullets,
  TreeView,
  ClockCounterClockwise,
  Tag,
  ListNumbers,
  Books,
  CheckSquare,
  Quotes,
  Code,
  CodeSimple,
  Image as ImageIcon,
  Table as TableIcon,
  PresentationChart,
  Scribble,
  ArrowUUpLeft,
  ArrowUUpRight,
  TextHOne,
  TextHTwo,
  TextHThree,
  TextHFour,
  Minus,
  FileDashed,
  FilePlus,
  Plus,
  Info,
  ChatCenteredText,
  WarningOctagon,
  Warning,
  Lightbulb,
  CaretRight,
  Tabs as TabsIcon,
  Function as FunctionIcon,
  TextAlignLeft,
  ArrowsClockwise,
  Microphone,
  Scan,
  PencilLine,
  Check,
  X,
  CalendarBlank,
  PencilSimpleLine,
  CopySimple,
  ChartLine,
  PlayCircle,
  FlowArrow,
  ArrowsSplit,
  FunnelSimple,
  UsersThree,
  Note,
  Sparkle,
  PuzzlePiece,
  Keyboard,
  CaretDown,
  TextIndent,
  TextOutdent,
  Columns as ColumnsIcon,
  Kanban,
  VideoCamera,
  Database as DatabaseIcon,
} from "@phosphor-icons/react";
import { Cloze } from "@/modules/document-model/cloze-mark";
import { canShiftText, pressTab } from "@/modules/documents/block-indent";
import { slot } from "@/modules/ui/host-slots";
// Whether the on-screen keyboard is open: the shell's hook, a slot filled by
// modules/app-shell/ui/host-registration.ts (the hook function itself, read
// once here, so every render calls the same hook).
const useSoftKeyboard = slot("useSoftKeyboard");
import { followKeyboard, keepCaretAboveKeyboard } from "@/modules/documents/ui/keep-caret";
import type { PluginInfo } from "@/modules/shared/plugin-info";
import { fitsSurface, PluginBlockView, pagePlugins } from "@/modules/flowlets/ui/plugin-block";
import { WorkflowButtonView } from "@/modules/editor-kit/ui/workflow-button";
import { api, ApiError, avatarPicture, conditionalGet, deviceOffline, endedSession, heldBySession, isTransient, Modal, needsConnection, requireConnection, sessionEnded, showNotice } from "@/modules/ui/ui/ui";
// The editor's check of its document (304: the answer it applied already).
const apiIfChanged = conditionalGet<{ state: string | null; generation: string }>();
import { hasPendingUploads, isPendingPage, offlineUploader, onPendingChange as subscribePendingChange } from "@/modules/ui/offline-pending";
import { calloutDescriptions, calloutLabels } from "@/modules/document-model/callout-types";
import { pageLocationHash, parsePageLocation } from "@/modules/ui/page-location";
import { withPdfView } from "@/modules/documents/ui/pdf-node";
import { LiveFileNames } from "@/modules/files/ui/file-live-names";
import type { Page, MemberProfile } from "@/modules/shared/types";
import { relatedRecordsView } from "@/modules/database-model/this-record";
import {
  mathNodeViews,
  MathEditorDialog,
  type MathTarget,
} from "@/modules/math/ui/math-editor";
import {
  Callout,
  Toggle,
  Mention,
  PageLink,
  Columns,
  Column,
  Media,
  LinkCard,
  FlowTaskItem,
  Spoiler,
  Indent,
  MEDIA_WIDTHS,
  CALLOUT_TYPES,
  AnnotatedImage,
  CaptionedTable,
} from "@/modules/document-model/document-schema";
import { BlockCaptions, refreshCaptions } from "@/modules/editor-kit/ui/block-captions-view";
import { PageBreak } from "@/modules/document-model/page-break-node";
import { compressImage } from "@/modules/files/image-compress";
import { primePlaceholder } from "@/modules/files/ui/image-placeholder";
import { imagePlaceholderView } from "@/modules/documents/ui/image-placeholder-view";
import { LAZY_IMAGE, viewedImageNodeView, viewedImageNodeViews } from "@/modules/documents/ui/image-view-node";
import { boardFileName } from "@/modules/shared/whiteboard-file-name";
import { Authorship, authorshipKey, type AuthorShares } from "@/modules/documents/authorship-plugin";
import { authorColor } from "@/modules/document-model/authorship";
import { BibliographyView, CitationView } from "@/modules/documents/ui/citation-views";
import { Footnote, footnoteText, MAX_FOOTNOTE, type FootnoteEdit } from "@/modules/document-model/footnotes";
import { beginUndoStep } from "@/modules/editor-kit/node-target";
import { applyLinkEdit, linkTarget, removeLink, targetFits, type LinkTarget } from "@/modules/documents/link-edit";
import { BlockDirectionExtension } from "@/modules/document-model/text-direction";
import { BlockColorAttribute, blockColorLabels } from "@/modules/document-model/block-colors";
import { blockForInsert, blockRange, emptyBlockNear } from "@/modules/document-model/document-blocks";
import type { Node as PMNode } from "@tiptap/pm/model";
import { ListTidy, TabStaysInText } from "@/modules/document-model/list-tidy";
import { PageLinkIcons } from "@/modules/editor-kit/ui/page-link-icons";
import { VocabularyMarks } from "@/modules/vocabulary/ui/vocabulary-plugin";
import { withoutVocabularyMarks } from "@/modules/shared/vocabulary-mark";
import { ImeGuards } from "@/modules/document-model/ime-guard";
import { MarkShortcuts } from "@/modules/document-model/mark-shortcuts";
import { IssueLinkStates } from "@/modules/editor-kit/ui/issue-links";
import { issueStateLabel } from "@/modules/editor-kit/ui/issue-links-store";
import { chipTitle, pageChipContent } from "@/modules/document-model/page-chip";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import { isCancelled, sendWithProgress, postUpload } from "@/modules/ui/upload-progress";
import { FolderNotUploadable, resolveDropped, takeDropped, type Dropped } from "@/modules/files/dropped-files";
import { ensureReadable, UnreadableFile } from "@/modules/ui/unreadable-file";
import { addPlaceholder, announce, placeholderPosition, removePlaceholder, UploadPlaceholders } from "@/modules/documents/upload-placeholders";
import { blockPaste, syncDomSelection, syncDomSelectionOnKey } from "@/modules/documents/block-paste";
import { shortcutLetter } from "@/modules/ui/keymap";
import { fileBlock } from "@/modules/files/file-blocks";
import { useDatabaseEntries } from "@/modules/database-model/ui/database-picker";
import { useMedia } from "@/modules/ui/ui/use-media";
import { TOUCH_PHONE_MEDIA } from "@/modules/ui/phone-media";
import { openFlashcardsAi } from "@/modules/ui/ui/flashcards-ai";
// The caret's place in the window, for a popover there (the "@" picker).
function caretAnchor(view: { dom: Element; state: { selection: { from: number } }; coordsAtPos: (pos: number) => { left: number; top: number; bottom: number } }) {
  try {
    const at = view.coordsAtPos(view.state.selection.from);
    return { left: at.left, top: at.top, bottom: at.bottom, host: view.dom };
  } catch {
    return null;
  }
}
// Blocks of the toolbar (#292) that go in at the caret, not in a block of
// their own: they belong in the sentence.
// Delay of a save after a change: with others in the document, and alone (#515).
const SAVE_SOON_MS = 80;
// Alone: after a pause in typing, and at the latest this long after the
// first unsaved change while typing on.
const SAVE_ALONE_PAUSE_MS = 2000;
const SAVE_ALONE_MAX_MS = 10_000;
const BLOCKS_AT_CARET = new Set<ToolbarBlock>(["block:mention", "block:fraction", "block:footnote", "block:citation"]);
// Text styles turn the current block into that style, as "Aa" does.
const BLOCKS_IN_PLACE = new Set<ToolbarBlock>(["block:text", "block:h1", "block:h2", "block:h3", "block:h4", "block:quote"]);
// A touch screen as wide as a phone: where the toolbar docks at the bottom,
// above the on-screen keyboard (app/globals.css, max-width: 767.98px).
const useTouchPhone = () => useMedia(TOUCH_PHONE_MEDIA);

// The symbol a plugin's manifest names for a block type, as a menu icon.
function emojiIcon(symbol: string) {
  function Icon({ size = 18 }: { size?: number }) {
    return (
      <span className="plugin-slash-icon inline-flex items-center justify-center [line-height:1]" style={{ fontSize: Math.round(size * 0.9) }} aria-hidden="true">
        {symbol}
      </span>
    );
  }
  return Icon;
}

function whenStoreOpens(persistence: IndexeddbPersistence, start: (kept: boolean) => void, failed: () => void) {
  persistence.whenSynced.then(() => start(true)).catch(failed);
  persistence._db.catch(() => start(false)).catch(failed);
}
function pluginBlockCommands(plugins: PluginInfo[]) {
  return plugins.flatMap((plugin) =>
    plugin.blocks.map((block) => ({
      plugin,
      block,
      icon: block.icon && !/[a-z0-9]/i.test(block.icon) ? emojiIcon(block.icon) : PuzzlePiece,
    })),
  );
}
function hasSelectedNode(selection: Selection): selection is Selection & Pick<NodeSelection, "node"> {
  return "node" in selection;
}

type EditorDraft = { ensure: () => Promise<boolean>; journal?: boolean };

type EditorPluginData = {
  draft?: EditorDraft;
  linked: LinkedEditorContext;
  synced: SyncedContext;
  meeting: MeetingContext;
  names: Map<string, string>;
  readOnlyHint: string;
  suggesting: boolean;
  numberCaptions: boolean;
};

type EditorPluginActions = {
  copyLink: (pos: number) => void;
  openDateChip: (pos: number) => void;
  openFootnote: (target: FootnoteEdit) => void;
  onShares: (result: AuthorShares) => void;
};

function editorPluginBindings(doc: Y.Doc, initial: EditorPluginData) {
  let data = initial;
  let actions: EditorPluginActions | undefined;
  const copyLink = (pos: number) => actions?.copyLink(pos);
  let meeting = { ...initial.meeting, copyLink };
  return {
    doc,
    commit(next: EditorPluginData, handlers: EditorPluginActions) {
      data = next;
      meeting = { ...next.meeting, copyLink };
      actions = handlers;
    },
    draft: () => data.draft,
    linked: () => data.linked,
    synced: () => data.synced,
    meeting: () => meeting,
    workspaceId: () => data.meeting.workspaceId,
    names: () => data.names,
    readOnlyHint: () => data.readOnlyHint,
    suggesting: () => data.suggesting,
    numberCaptions: () => data.numberCaptions,
    copyLink,
    openDateChip: (pos: number) => actions?.openDateChip(pos),
    openFootnote: (target: FootnoteEdit) => actions?.openFootnote(target),
    onShares: (result: AuthorShares) => actions?.onShares(result),
  };
}

// The editor's keyboard handlers and extensions must see the same committed menu and document.
function useEditorPluginCommit<T>(
  bindings: ReturnType<typeof editorPluginBindings>,
  data: EditorPluginData,
  actions: EditorPluginActions,
  slashStateRef: RefObject<T>,
  slash: T,
  slashActiveRef: RefObject<number>,
  slashActive: number,
) {
  useLayoutSync(() => {
    slashStateRef.current = slash;
    slashActiveRef.current = slashActive;
    bindings.commit(data, actions);
  }, [bindings, data, actions, slashStateRef, slash, slashActiveRef, slashActive]);
}

type DocumentEditorProps = {
  // The open page as it was loaded (of a record: its database; of a synced
  // block: the page that shows it). `pages` may not have it yet – a page
  // just created elsewhere (#1582) – and its workspace must not come out
  // empty then.
  place: PagePlace;
  // The page numbers the captions of images, tables and code blocks.
  captionNumbers?: boolean;
  // A record written inline in a feed, one of many: on a phone its toolbar
  // stays in place until one writes in it (an opened record's docks at the
  // bottom edge like a document's, app/globals.css, #648).
  toolbarInPlace?: boolean;
  // A journal day that is only a draft (modules/journal/journal-days.ts): nothing is
  // stored until the person changes something; then ensure() creates the
  // day under this page id and generation (false: it opens another page).
  // A page made offline (#370) is a draft too: ensure() waits until the
  // offline queue created it. `journal`: a journal day (files need the
  // server there).
  draft?: EditorDraft;
  // The draft of a template: it cannot hold a database of its own.
  templateDraft?: boolean;
  // "Als Markdown bearbeiten": the page as Markdown instead of the editor.
  source?: boolean;
  // Why the source can only be read (locked page …), if so.
  sourceNotice?: string;
  // Why task boxes cannot be ticked while not editable (#278): "Im
  // Lesemodus nicht änderbar"; without it a general note.
  readOnlyHint?: string;
  // Shown below the text while the document is empty (the start chips of a
  // new page, modules/documents/ui/empty-page-start.tsx); gone with the first character.
  emptyStart?: ReactNode;
  onSourceClose?: () => void;
  // The server turns voice notes into text (Whisper).
  transcription?: boolean;
  // Shown inside another document (synced block): no toolbar, outline,
  // block management or comment bar.
  embedded?: boolean;
  pageId: string;
  rowId?: string;
  userId: string;
  pages: Page[];
  members: MemberProfile[];
  state: string | null;
  html: string;
  generation: string;
  editable: boolean;
  // Saving state as a key (modules/document-model/save-status.ts), put into words where shown.
  onStatus: (v: SaveStatus) => void;
  onError: (v: string) => void;
  onHtml: (v: string) => void;
};

// Where the caret sits on screen. `tick` only keys the React Compiler's cache:
// the redraws after a transaction or a scroll move the point, the editor
// object and its state do not change then.
function caretCoordinates(editor: TiptapEditor, from: number, _tick: number) {
  return editor.view.coordsAtPos(Math.min(from, editor.state.doc.content.size));
}

export default memo(DocumentEditor);
function DocumentEditor(props: DocumentEditorProps) {
  const { pageId, rowId, generation, pages, members, place } = props;
  const liveKey = documentKey(pageId, rowId, generation);
  const host = pages.find((p) => p.id === pageId);
  const names = new Map(members.map((m) => [m.id, m.name]));
  // The linked view's sources, sorted by space, twins named apart (#520).
  const databases = pages.filter((p) => p.kind === "database" && !p.deleted_at);
  const linkedSources = useDatabaseEntries(databases, { pages });
  return (
    <TiptapSession
      key={liveKey}
      {...props}
      liveKey={liveKey}
      host={host}
      home={host ?? place}
      names={names}
      linkedSources={linkedSources}
    />
  );
}

function documentHeadings(doc: PMNode | undefined) {
  const headings: { text: string; pos: number; level: number }[] = [];
  doc?.descendants((node, pos) => {
    if (node.type.name === "heading")
      headings.push({ text: node.textContent, pos, level: node.attrs.level });
  });
  return headings;
}

function useDocumentIndex(doc: PMNode | undefined, embedded: boolean) {
  "use memo";
  return { headings: documentHeadings(doc), groups: doc && !embedded ? suggestionGroups(doc) : [] };
}

const loadYAdapter = () => import("@tiptap/y-tiptap");
const loadClipClient = () => import("@/modules/files/ui/clip-client");

const editorImage = () => AnnotatedImage.extend({
  addNodeView() {
    const render = this.parent?.();
    const resize = this.options.resize && this.options.resize.enabled ? this.options.resize : false;
    return viewedImageNodeViews(
      imagePlaceholderView(render ? commentMarkedNodeView(render, "img") : null),
      commentMarkedNodeView(viewedImageNodeView(resize && { directions: resize.directions, minWidth: resize.minWidth }, this.options.HTMLAttributes), "img"),
    );
  },
});

const editorAlignment = () => TextAlign.extend({
  addKeyboardShortcuts() {
    const { "Mod-Shift-l": _left, ...rest } = this.parent?.() || {};
    return rest;
  },
});

function TiptapSession({
  pageId,
  rowId,
  userId,
  pages,
  members,
  state,
  html,
  generation,
  editable,
  onStatus,
  onError,
  onHtml,
  embedded = false,
  transcription = false,
  source = false,
  sourceNotice,
  readOnlyHint,
  templateDraft,
  emptyStart,
  onSourceClose,
  draft,
  captionNumbers = false,
  toolbarInPlace = false,
  liveKey,
  host,
  home,
  names,
  linkedSources,
}: Omit<DocumentEditorProps, "place"> & {
  liveKey: string;
  host: Page | undefined;
  home: PagePlace;
  names: Map<string, string>;
  linkedSources: ReturnType<typeof useDatabaseEntries>;
}) {
  const t = useT();
  const workspaceId = home.workspace_id;
  const actionFailed = useCallback((cause: unknown, fallback?: string) => {
    if (isCancelled(cause) || (cause instanceof Error && cause.name === "AbortError")) return;
    if (cause instanceof UnreadableFile || cause instanceof FolderNotUploadable) return onError(cause.message);
    const kind = cause instanceof ApiError ? kindForStatus(cause.status) : "unknown";
    // A refusal the server explains ("Only public HTTPS addresses are
    // allowed.", HTTP 400) shows that reason; other messages stay private.
    const reason = cause instanceof ApiError && kind === "unknown" && (cause.status === 400 || cause.status === 422) ? classifyError(cause).detail : undefined;
    if (reason) return onError(reason);
    onError(kind === "unknown" && fallback ? fallback : describeError({ kind }, t).title);
  }, [onError, t]);
  const runAction = useCallback((action: Promise<unknown>) => {
    action.catch(actionFailed);
  }, [actionFailed]);
  // The swatches' names, translated (#1294).
  const keyHints = useKeyboardHints();
  const colorNames = blockColorLabels(t);
  const locale = useLocale();
  // On a phone the toolbar docks above the on-screen keyboard; a button at
  // its end closes the keyboard to see what it covered (#120).
  const keyboardOpen = useSoftKeyboard();
  const touchPhone = useTouchPhone();
  // "Formatierungsleiste" (#235, modules/shared/toolbar-pref.ts): hidden, the text
  // menu offers the whole set; the row docked on a phone's keyboard stays.
  const toolbarShown = showsFormattingToolbar(useFormattingToolbar(), touchPhone);
  // While one works in a linked database of the page (a click or the focus
  // inside it), the toolbar has nothing to format and rests – out of sight
  // but keeping its place, so nothing moves (#1347). Back with the next
  // click or focus in the text. Not on a touch phone: there it is the
  // keyboard's row (with "hide keyboard").
  const [toolbarResting, setToolbarResting] = useState(false);
  const lastPointer = useRef(0);
  const noteInteraction = (event: SyntheticEvent) => {
    const target = event.target;
    // Menus and dialogs in portals are not inside the wrapper: no change.
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
    if (event.type === "pointerdown") lastPointer.current = performance.now();
    // A click on a part of the view that takes no focus focuses the text
    // around it: the click decides, not that focus.
    else if ((event.type === "focus" || event.type === "focusin") && performance.now() - lastPointer.current < 600) return;
    setToolbarResting(!!target.closest(".linked-database"));
  };
  // Its buttons as the person chose them (#292, modules/shared/toolbar-layout.ts); on
  // a touch phone the default is a short bar for what one is doing.
  const layout = useToolbarLayout();
  // With the keyboard open a record's toolbar docks above it (and offers the
  // button) only while one writes in that record (app/globals.css,
  // .row-document … :focus-within, .record-toolbar); a document's is docked
  // anyway. Focus in the toolbar's own menus counts (React's focus events
  // come through portals).
  const [focusInside, setFocusInside] = useState(false);
  // On a phone the bar shows only while one writes: the focus in the text or
  // one of its fields, or in the bar's own menus and sheets (they are
  // portals, outside the wrapper) opened from there. Ticking a task off
  // while reading brings no bar.
  const [writing, setWriting] = useState(false);
  const writingEnds = useRef<ReturnType<typeof setTimeout> | null>(null);
  const followWriting = (event: ReactFocusEvent<HTMLElement>) => {
    if (writingEnds.current) clearTimeout(writingEnds.current);
    writingEnds.current = null;
    const target = event.target;
    const into = event.type === "focus" || event.type === "focusin";
    if (into && !event.currentTarget.contains(target)) return;
    if (into && target.closest(".editor-toolbar")) return;
    if (into && (target.isContentEditable || target.matches("textarea, input:not([type=checkbox], [type=radio], [type=button], [type=file])"))) return setWriting(true);
    // A moment later: the focus may only be on its way into a menu.
    writingEnds.current = setTimeout(() => setWriting(false), 150);
  };
  // The text the page came with shows at once (also a kept copy, see
  // modules/shared/swr-cache.ts); the device's stored changes and the server's newer
  // ones merge into it as they arrive (applying a state twice is harmless).
  const [{ doc, commentMoves, liveId }] = useState(() => {
    const created = new Y.Doc();
    try {
      if (state) Y.applyUpdate(created, from64(state), "remote");
    } catch {
      console.warn("Initial document state could not be applied");
    }
    return { doc: created, commentMoves: pendingCommentMoves(), liveId: crypto.randomUUID() };
  });
  // A newer state of the same document as a prop – the fresh answer after a
  // kept copy, the reload after a change – merges at once. Without this the
  // kept copy stayed on screen until the editor's own sync (after the live
  // channel opened, seconds later), and what one did meanwhile acted on the
  // old text: e.g. a formula changed elsewhere could not be deleted.
  const mergedState = useRef(state);
  useLayoutSync(() => {
    if (!state || state === mergedState.current) return;
    try {
      Y.applyUpdate(doc, from64(state), "remote");
      mergedState.current = state;
    } catch {
      console.warn("Updated document state could not be applied");
    }
  }, [doc, state]);
  const ready = useRef(false),
    dirty = useRef(false),
    // The device refused to store this document (no room, #370).
    notKept = useRef(false),
    inflight = useRef(false),
    // Live editing (modules/document-model/document-live.ts): local changes not yet stored,
    // whether the next save must carry the whole state (first save, after
    // an error), the push channel and the last full poll.
    pending = useRef<Uint8Array[]>([]),
    sendAll = useRef(true),
    // This document's store on the device, and whether it is marked as
    // holding unsent changes (modules/documents/ui/unsent-rescue.ts, #943).
    stored = useRef<IndexeddbPersistence | null>(null),
    marked = useRef(false),
    // Its note for the sender in the background (#1561, modules/unsent/ui/unsent-sync.ts).
    writer = useRef<Writer | null>(null),
    // The server has a newer generation (409): nothing more is sent from
    // this editor; it is replaced by one of the new generation.
    outdated = useRef(false),
    live = useRef(false),
    lastPoll = useRef(0),
    // The live channel's "ready" brought what the server had (modules/document-model/document-catch-up.ts).
    caughtUp = useRef(false),
    saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    lastHtml = useRef(html),
    initial = useRef({ state, html }),
    // Draft days: whether the day exists, whether the person did something
    // (a key, a click, a paste …) and whether that changed the document.
    created = useRef(!draft),
    touched = useRef(false),
    changedByUser = useRef(false),
    creating = useRef<Promise<boolean> | null>(null);
  // The push channel and polling start once the day exists.
  const [liveOn, setLiveOn] = useState(!draft);
  const currentHtml = useRef(() => lastHtml.current);
  // "/" menu: typed in the text (inline) or opened from the toolbar (button,
  // with its own search field). `from` is where the "/" sits; `sub` is the
  // entry whose second level (the callout kinds) is open.
  const [slash, setSlash] = useState<{
      from: number;
      mode: "inline" | "button";
      // Opened by a block's "+": no "/" stands in the text, the typed text
      // is the query.
      bare?: boolean;
      query: string;
      // Opened with a finger (#298): the search field waits for a tap, so
      // the list scrolls right away and no keyboard comes up.
      touch?: boolean;
      sub?: string | null;
    } | null>(null),
    [slashActive, setSlashActive] = useState(0),
    // Recently used blocks of this browser, shown first in the menu.
    [slashRecents, setSlashRecents] = useState<string[]>([]),
    [link, setLink] = useState(false),
    [linkUrl, setLinkUrl] = useState(""),
    // The link's text, edited together with its address (#530).
    [linkText, setLinkText] = useState(""),
    [linkEdit, setLinkEdit] = useState<LinkTarget | null>(null),
    [linkAnchor, setLinkAnchor] = useState<{ left: number; top: number; bottom: number } | null>(null),
    [diagram, setDiagram] = useState<DiagramTarget | null>(null),
    [drawio, setDrawio] = useState<DrawioTarget | null>(null),
    [math, setMath] = useState<MathTarget | null>(null),
    // The image being marked up (position and its attributes).
    [annotate, setAnnotate] = useState<{ pos: number; src: string; original: string | null; annotations: string | null } | null>(null),
    [occlusion, setOcclusion] = useState<{ pos: number; src: string; alt: string; value: string | null } | null>(null),
    // The note being written: an existing one (pos) or a new one at `at`.
    [footnote, setFootnote] = useState<{ pos: number | null; note: string; at: number; original: string } | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  // "Aus der Mediathek" (#947, modules/files/ui/media-picker.tsx).
  const [mediaPicker, setMediaPicker] = useState(false);
  // The table of contents: beside the text, or a popover where the text
  // column is too narrow for both (modules/documents/ui/document-outline.tsx).
  // Open text comments in the margin beside the text (#387): the table of
  // contents gives way to them (modules/comments/ui/inline-comments.tsx).
  const [commentMargin, setCommentMargin] = useState(false);
  const outline = useOutline(commentMargin && !embedded);
  const [tick, setTick] = useState(0);
  // The toolbar and menus follow the selection and the stored marks: at
  // most once per frame, however many transactions a keystroke brings
  // (input, input rules, the save's answer, decorations).
  const tickFrame = useRef(0);
  const tickSoon = useRef(() => {
    if (tickFrame.current) return;
    tickFrame.current = requestAnimationFrame(() => {
      tickFrame.current = 0;
      setTick((t) => t + 1);
    });
  });
  // The document as HTML (for the save, the page's export and print): the
  // whole document serialised, so not on every keystroke – when saving, and
  // otherwise at most once a second.
  const htmlStale = useRef(false),
    htmlTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Where the caret was when "@" opened the mention picker: a popover there.
  const [referenceAnchor, setReferenceAnchor] = useState<{ left: number; top: number; bottom: number; host?: Element | null } | null>(null);
  const [references, setReferences] = useState(false),
    [referenceQuery, setReferenceQuery] = useState(""),
    [embed, setEmbed] = useState(false),
    [embedUrl, setEmbedUrl] = useState("");
  // The mention dialog was opened by typing "@" (not from the "/" menu):
  // Escape, or Enter without a hit, types the "@" and the search instead.
  const referenceByAt = useRef(false);
  // Opened by "/Seitenlink als Karte" (#1000): a page or record picked is
  // inserted as a card; any other opening of the dialog clears it.
  const [referenceAsCard, setReferenceAsCard] = useState(false);
  if (!references && referenceAsCard) setReferenceAsCard(false);
  // …in a task's line (#997, #998): people first, a person picked is who
  // the task is given to (modules/document-model/task-assignee.ts), not a mention in its text.
  const [referenceTask, setReferenceTask] = useState(false);
  // The key of the last keydown: Android's on-screen keyboards report
  // "Unidentified", so "@" and "/" open their menus from the text (#207).
  const lastKey = useRef("");
  const [boardPicker, setBoardPicker] = useState(false),
    [boardSearch, setBoardSearch] = useState("");
  const [voice, setVoice] = useState(false);
  const [clipping, setClipping] = useState(false);
  const [citeOpen, setCiteOpen] = useState(false);
  // "Autoren anzeigen": who wrote what, as colours (modules/document-model/authorship.ts).
  const [authorsOn, setAuthorsOn] = useState(false),
    [authorPeople, setAuthorPeople] = useState<Record<string, string>>({}),
    [authorShares, setAuthorShares] = useState<AuthorShares["shares"]>([]);
  const authorFetch = useRef({ at: 0, unknown: "" });
  const latestAuthorLoad = useRef(0);
  // The writing assistant (modules/ai/ui/ai-writer.tsx): its panel and what it
  // works on. Hidden without the feature, disabled on pages the AI may not
  // read.
  const [aiRequest, setAiRequest] = useState<AiWriterRequest | null>(null);
  const aiWrite = useAiAvailability("write", pageId, { device: true });
  // "Lernkarten erstellen" from a selection (modules/study/ui/ai-cards.tsx).
  // "Mit KI auswerten" on an image (#1536): the image's position.
  const aiImages = useAiAvailability("images", pageId);
  const [aiPicture, setAiPicture] = useState<number | null>(null);
  const aiCards = useAiAvailability("flashcards", pageId);
  const aiSummarize = useAiAvailability("summarize", pageId, { device: true });
  // Results of a voice note's transcript, the page or a selection
  // (modules/ai/ui/ai-results.tsx, #1317).
  const aiActions = useAiAvailability("actions", pageId);
  const aiWorkspace = useAi().workspaceId;
  const hiddenModules = useHiddenModules();
  // Comments hidden (#794, by the person or for the instance): no comment
  // bar, margin or highlights and no way to comment.
  const commentsShown = !hiddenModules.includes("comments");
  const [transcriptActions, setTranscriptActions] = useState<AiResultsRequest | null>(null);
  // "Ergebnisse ableiten" from the page menu (modules/app-shell/ui/workspace-app.tsx)
  // and the inbox notice of results prepared after a recording
  // ("&results=1", modules/ui/page-location.ts).
  useSubscription(() => {
    if (embedded || rowId || !aiWorkspace) return () => {};
    const ask = (event: Event) => {
      if (event instanceof CustomEvent && event.detail?.pageId === pageId) setTranscriptActions({ source: { kind: "page", pageId } });
    };
    window.addEventListener("flowplan:extract-results", ask);
    if (parsePageLocation(location.hash)?.results && parsePageLocation(location.hash)?.pageId === pageId) {
      setTranscriptActions({ source: { kind: "page", pageId } });
      history.replaceState(history.state, "", pageLocationHash({ pageId }));
    }
    return () => window.removeEventListener("flowplan:extract-results", ask);
  }, [embedded, rowId, pageId, aiWorkspace]);
  const aiBlockedHint = useAiBlockedHint();
  // ⌘J, the text menu and /ki: the selection, else the current line, else
  // (an empty line) a free prompt.
  const editorInput = useRef<{
    aiVisible: boolean;
    requestAi: () => void;
    handleDropped: (dropped: Dropped) => void;
    insertClip: (clip: PdfClip) => Promise<boolean>;
    pasteLink: (target: BlockTarget) => Promise<void>;
    slashMatches: SlashItem[];
    pickSlashCommand: (index: number) => void;
    backInSlashMenu: () => void;
  } | null>(null);
  // "Vorschlagen": changes become suggestions others can accept or reject.
  const [suggesting, setSuggesting] = useState(false);
  const [suggestionList, setSuggestionList] = useState(false);
  const [syncedPicker, setSyncedPicker] = useState<
    { id: string; preview: string; origin: string }[] | null
  >(null);
  // A database being made in the page: the title gets the focus afterwards.
  const addingDatabase = useRef(false);
  const [linkedPicker, setLinkedPicker] = useState(false),
    [linking, setLinking] = useState(false),
    [linkedSearch, setLinkedSearch] = useState(""),
    // In a record's content: only the records related to this record (#649).
    [linkedRelated, setLinkedRelated] = useState(false),
    [linkedProblem, setLinkedProblem] = useState("");
  const linkedShown = linkedSources.filter((d) => `${d.label} ${d.space}`.toLowerCase().includes(linkedSearch.trim().toLowerCase()));
  const canCreatePages = useCanCreatePages();
  const [convertingTable, setConvertingTable] = useState(false);
  // The spreadsheet card being converted to a table (#790).
  const [sheetToTable, setSheetToTable] = useState<{ pos: number; card: PMNode } | null>(null);
  const numberCaptions = !rowId && captionNumbers;
  const pluginData = useMemo<EditorPluginData>(() => ({
    draft,
    linked: {
      pageId,
      rowId,
      userId,
      pages,
      members,
      generation,
      update: () => bytesTo64(Y.encodeStateAsUpdate(doc)),
      receive: (state) => Y.applyUpdate(doc, from64(state), "remote"),
    },
    synced: { userId, place: home, pages, members, editable, onError },
    meeting: {
      userId,
      pageId,
      rowId,
      workspaceId,
      members,
      editable,
      onError,
    },
    names,
    readOnlyHint: readOnlyHint || t("Nicht änderbar", "Cannot be changed"),
    suggesting: suggesting && editable,
    numberCaptions,
  }), [draft, pageId, rowId, userId, pages, members, generation, doc, editable, onError, home, workspaceId, names, readOnlyHint, t, suggesting, numberCaptions]);
  const [bindings, setBindings] = useState(() => editorPluginBindings(doc, pluginData));
  if (bindings.doc !== doc) setBindings(editorPluginBindings(doc, pluginData));
  // Creates the draft day once (several callers may ask at the same time).
  const ensureCreated = useCallback(async () => {
    const currentDraft = bindings.draft();
    if (created.current || !currentDraft) return true;
    // The text as it is now (onHtml runs at most once a second): an entry
    // written offline sends it along (#333).
    currentHtml.current();
    if (!creating.current) creating.current = currentDraft.ensure().then(
      (ok) => {
        if (ok) {
          created.current = true;
          setLiveOn(true);
        } else creating.current = null;
        return ok;
      },
      (error) => {
        creating.current = null;
        throw error;
      },
    );
    return creating.current;
  }, [bindings]);
  const slashState = useRef(slash);
  const slashActiveRef = useRef(slashActive);
  // The dialog of a date chip (#983): where the chip is (mapped through
  // every change, also others' while the dialog is open) and its value.
  const [dateChip, setDateChip] = useState<{ pos: number; value: DateChipValue } | null>(null);
  const dateChipPos = useRef(-1);
  // The menu of a task's states (#201): right click or long press on its box.
  const [statusMenu, setStatusMenu] = useState<TaskStatusTarget | null>(null);
  // Emoji suggestions after ":" (#388).
  const emojiSuggest = useEmojiSuggest();
  const taskDateSuggest = useTaskDateSuggest();
  // Tag suggestions after "#" (#984): the tags the open page may use.
  const tagSuggest = useTagSuggest();
  // Those of this editor's own page's space (the split view may show a
  // page of another space than the main view's); creating one may be
  // allowed at all (createTags), the server checks the space.
  const createTags = useTagOptions().createTags;
  const allMentionTags = useMentionTags();
  const createMentionTag = async (name: string) => {
    try {
      // A new tag of the page's space, as one added in its properties bar;
      // the server checks the rights (tag.save).
      const made = await api<{ id: string }>("/api/command", { action: "tag.save", workspaceId, name, spaceId: home.space_id ?? null });
      window.dispatchEvent(new Event("flowplan:pages-changed"));
      return { id: made.id, name };
    } catch (error) {
      actionFailed(error);
      return null;
    }
  };
  // Block extensions of the workspace (modules/marketplace/plugins.ts) for the block menu.
  const [pluginCommands, setPluginCommands] = useState<ReturnType<typeof pluginBlockCommands>>([]);
  const loadPluginCommands = useCallback(
    async () => (editable && pageId && liveOn ? pluginBlockCommands(await pagePlugins(pageId)) : null),
    [pageId, editable, liveOn],
  );
  useAbortableTask(loadPluginCommands, {
    onSuccess: (list) => {
      if (list) setPluginCommands(list);
    },
    onError: () => console.warn("Document plugins could not be loaded"),
  });
  const uploadsInProgress = useRef(0);
  // Dropped or pasted files, a package zipped and a folder refused (#799).
  // Keeps the typed query in step with the text; leaving the "/…" word,
  // a line break or a space after a query without any match closes the menu.
  const slashFollow = useRef((current: TiptapEditor) => {
    const menu = slashState.current;
    if (menu?.mode !== "inline") return;
    const { selection, doc: content } = current.state;
    const close = () => setSlash(null);
    if (!selection.empty || selection.from < menu.from || (!menu.bare && selection.from === menu.from)) return close();
    if (content.resolve(menu.from).parent !== selection.$from.parent)
      return close();
    const text = content.textBetween(menu.from, selection.from, "\n", "\ufffc");
    if ((!menu.bare && !text.startsWith("/")) || /[\n\ufffc]/.test(text) || text.length > 40)
      return close();
    const query = menu.bare ? text : text.slice(1);
    // "/ " is a plain slash: a space right after it closes the menu.
    if (/^\s/.test(query)) return close();
    if (query !== menu.query) {
      // Typing on leaves a second level: the matches cover every entry.
      setSlash({ ...menu, query, sub: null });
      setSlashActive(0);
    }
  });
  // Block links (#88): copy the link of a block, paste one as "Page › text".
  const editor = useEditor(
    {
      immediatelyRender: false,
      editable,
      extensions: [
        StarterKit.configure({
          code: false,
          codeBlock: false,
          // Below, with its typing shortcuts: "> " makes a toggle or a
          // quote, as the person chose (#230).
          blockquote: false,
          undoRedo: false,
          link: {
            openOnClick: false,
            // Links are left out of the spellchecker (#1001): its red squiggle over
            // the link underline made link colours look inconsistent.
            HTMLAttributes: { rel: "noopener noreferrer", spellcheck: "false" },
          },
        }),
        FlowCode,
        ShortcutBlockquote.configure({ creates: quoteShortcut }),
        EditableCodeBlock,
        BlockShortcuts,
        TextTurnShortcut,
        // Room for a new block between tables, images and embeds (#261).
        BlockGaps,
        // Rows and columns of tables: move and duplicate the selected ones (#240).
        TableShortcuts,
        PlainNewLine,
        TaskList,
        FlowTaskItem.configure({ nested: true, translate: t, onStatusMenu: (pos, anchor) => setStatusMenu({ pos, anchor }), readOnlyHint: bindings.readOnlyHint }),
        ListTidy,
        // Last of the Tab handlers: Tab never leaves the text (#254).
        TabStaysInText,
        // The people a task is given to (#998) by their current name and picture.
        TaskDue.configure({
          person: (id) => {
            const name = bindings.names().get(id);
            return name ? { name, picture: avatarPicture(id) } : null;
          },
        }),
        // A date typed at the end of a task's line, offered as its due date (#996).
        taskDateSuggest.extension,
        CalcHint.configure({ locale }),
        TicketRefs.configure({ pageId }),
        // The workspace's automatic links (#202) while typing and pasting.
        AutoLinkRules,
        // $…$ and $$…$$ become formulas as they are typed; "$$" + space or
        // Enter in an empty line opens the formula dialog (#446).
        MathDollars.configure({ openBlock: () => setMath({ type: "mathBlock", expression: "" }) }),
        emojiSuggest.extension,
        tagSuggest.extension,
        Suggestion,
        SuggestChanges.configure({
          enabled: bindings.suggesting,
          user: () => ({
            id: userId,
            name: bindings.names().get(userId) || t("Jemand", "Someone"),
          }),
        }),
        BlockReactionAttribute,
        // Stable block ids and their links (#88).
        BlockIdAttribute,
        BlockIds,
        HeadingLinks.configure({ copy: bindings.copyLink, enabled: () => !embedded }),
        BlockReactions.configure({
          userId,
          names: bindings.names,
        }),
        CaptionedTable.configure({ resizable: true }),
        TableRow,
        TableCell,
        TableHeader,
        // Images are resized by their side handles, keeping proportions.
        // Uploaded images show their blurred placeholder while they load.
        // Cropped or turned images (#804) in a box of their own.
        editorImage().configure({
          allowBase64: false,
          // Loaded when they come near the screen, decoded off the main
          // thread (modules/documents/ui/image-view-node.ts LAZY_IMAGE).
          HTMLAttributes: LAZY_IMAGE,
          resize: editable
            ? {
                enabled: true,
                directions: ["left", "right", "bottom-left", "bottom-right"],
                minWidth: 60,
                alwaysPreserveAspectRatio: true,
              }
            : false,
        }),
        // Captions below images, tables and code (modules/document-model/block-captions.ts),
        // numbered when the page says so.
        BlockCaptions.configure({ numbered: bindings.numberCaptions }),
        // Not on a code block that is the page's only block (#113): its own
        // header (language, copy) sits where the hint would be drawn.
        Placeholder.configure({
          placeholder: ({ node }) =>
            node.type.name === "codeBlock" ? "" : t("Schreibe etwas oder tippe / für Befehle …", "Write something or type / for commands …"),
        }),
        Highlight.configure({ multicolor: true }),
        TextColor,
        Superscript,
        Subscript,
        Spoiler,
        Cloze,
        Indent,
        // ⌘⇧L copies the block's link (#88), not "align left" (the
        // default alignment, also in the toolbar).
        editorAlignment().configure({ types: ["heading", "paragraph"] }),
        // Not inside a formula being typed between dollars (#446).
        outsideDollarMath(Typography),
        // A new page in print, PDF and Word (#216).
        PageBreak,
        Callout,
        // Closed toggles stay closed after a reload, per person and device
        // (#230; not in an embedded view of another document).
        Toggle.configure({ storageKey: embedded || !pageId ? null : toggleDocumentKey(userId, pageId, rowId) }),
        ...mathNodeViews(setMath),
        mermaidNodeView(setDiagram),
        drawioNodeView(setDrawio),
        FunctionPlotView,
        FlowDiagramView,
        MetricView.configure({ pageId }),
        // The query block (#808): its results and settings load on demand.
        QueryBlockNodeView.configure({ pageId }),
        // Table of contents, sub-pages, recently updated, status badge (#807).
        ...pageBlockNodes(pageId),
        // Live embeds of pages and sections (#809): the content loads on demand.
        PageEmbedNodeView.configure({ pageId, pages: () => bindings.linked().pages }),
        PluginBlockView.configure({ pageId, rowId, title: () => bindings.linked().pages.find((p) => p.id === pageId)?.title || "" }),
        // The workflow button (#168): starts a workflow with a manual trigger.
        WorkflowButtonView.configure({ pageId, workspaceId: bindings.workspaceId }),
        Mention,
        // Page links as chips (#466): one piece of the text.
        PageLink,
        // Tags in the text (#984): chips in the tag's look that open its pages.
        TagMentionView,
        // Dates (#983): a click opens the chip's dialog.
        DateChip.configure({ onOpen: bindings.openDateChip }),
        // The linked page's or record's own icon in front of the link (#96).
        PageLinkIcons,
        // Vocabulary terms (#1799): marked as shown, never in the document;
        // a term's own record does not mark itself.
        VocabularyMarks.configure({ skip: rowId || undefined }),
        // Android keyboards next to mentions and badges (#916).
        ImeGuards,
        // Markdown shortcuts with Android keyboards, menu formatting without
        // the spaces at the ends of a selection (#918).
        MarkShortcuts,
        // The status of linked issues and pull requests (#654).
        IssueLinkStates.configure({ label: (state) => issueStateLabel(state, t) }),
        Columns,
        Column,
        // Backspace or Delete in an empty column removes it.
        ColumnKeys,
        // Tabs (#272): the tab shown is remembered per person and device,
        // like closed toggles; a deleted tab can be taken back.
        Tabs.configure({
          storageKey: embedded || !pageId ? null : toggleDocumentKey(userId, pageId, rowId),
          onTabDeleted: (title, undo) => showUndo(t(`Tab „${title}“ gelöscht`, `Tab “${title}” deleted`), undo),
        }),
        Tab,
        withPdfView(Media, { pageId, rowId }),
        // Images and links that name a renamed file show its current name (#1143).
        LiveFileNames,
        LinkCard,
        // A mail from the mail client (docs/specs/mail.md "Mail cards").
        mailCardNode(t),
        linkedDatabaseNode(bindings.linked),
        syncedBlockNode(bindings.synced),
        meetingNode(bindings.meeting),
        MeetingSummary,
        MeetingAgenda,
        MeetingTranscriptView,
        MeetingSegmentNode,
        MeetingCiteView,
        whiteboardEmbedNode(),
        // Handwriting; in a record's document the ink is the record's (#812).
        drawBlockNode({ pageId, rowId: rowId || "", enabled: true }),
        Footnote.configure({ edit: bindings.openFootnote }),
        BlockDirectionExtension.configure({ auto: true }),
        BlockColorAttribute,
        // Folding headings, per person and device (not in a synced block).
        HeadingFolds.configure({ pageId, rowId, enabled: !embedded }),
        SlashHint.configure({ label: () => t("Tippen zum Suchen …", "Type to search …") }),
        Collaboration.configure({ document: doc }),
        RemoteSelection,
        collaborationCursors({ pageId, rowId, generation }, liveId),
        inlineCommentExtension(generation),
        CitationView,
        BibliographyView,
        Authorship.configure({ onShares: bindings.onShares }),
        // Marks the text the writing assistant works on (modules/editor-kit/target.ts) and
        // briefly what it inserted (modules/ai/insert.ts).
        Extension.create({ name: "aiTarget", addProseMirrorPlugins: () => [aiTargetPlugin, aiInsertedPlugin] }),
        // Files on their way to the server (#561).
        UploadPlaceholders,
      ],
      editorProps: {
        // Copies of blocks pasted into the same document get new ids;
        // moved (dragged or cut) blocks keep theirs.
        transformPasted: (slice, view) => {
          const fresh = freshLinkedIds(slice);
          return view.dragging?.move ? fresh : withoutTakenBlockIds(fresh, view.state.doc);
        },
        // Formulas rendered with KaTeX on copied pages come back as LaTeX.
        transformPastedHTML: (html) => mathFromPastedHtml(withoutVocabularyMarks(html)),
        attributes: {
          class: "document-editor",
          "aria-label": t("Dokumentinhalt", "Document content"),
        },
        // With the on-screen keyboard docked, the caret stays above it and
        // its toolbar (#181, modules/documents/ui/keep-caret.ts).
        handleScrollToSelection: (view) => keepCaretAboveKeyboard(view),
        // The caret moved by a key just before ⌘V/⌘C/⌘X, or by a click just
        // before a key (modules/documents/block-paste.ts).
        handleDOMEvents: {
          paste: syncDomSelection,
          copy: syncDomSelection,
          cut: syncDomSelection,
          keydown: syncDomSelectionOnKey,
        },
        // Images and files from the clipboard or dropped on the page are
        // uploaded and inserted where the caret is.
        handlePaste: (_view, event, slice) => {
          const data = event.clipboardData;
          const files = [...(data?.files || [])];
          // Answers copied from ChatGPT & co. as text: formulas, lists and
          // tables formatted (rich HTML from a page goes the usual way).
          const plain = data?.getData("text/plain") || "";
          const rich = data?.getData("text/html") || "";
          // A block link of this Flowplan: a link with "Page › text" (#88).
          const blockLink = editable && !files.length ? parseBlockLink(plain, location.origin) : null;
          const input = editorInput.current;
          if (blockLink && input && _view.state.selection.$from.parent.type.name !== "codeBlock") {
            event.preventDefault();
            runAction(input.pasteLink(blockLink));
            return true;
          }
          // A Nextcloud share link (#1274) of a listed server, pasted alone
          // into an empty paragraph: its embed card.
          const cloudShare = editable && !files.length && /^\S+$/.test(plain.trim()) ? nextcloudShareOf(plain, nextcloudConsentState().servers ?? []) : null;
          const pasteParent = _view.state.selection.$from.parent;
          if (cloudShare && pasteParent.type.name === "paragraph" && pasteParent.content.size === 0 && _view.state.selection.empty) {
            event.preventDefault();
            const media = _view.state.schema.nodes.media.create({ src: cloudShare.url, kind: "nextcloud", title: cloudShare.file });
            _view.dispatch(_view.state.tr.replaceSelectionWith(media).scrollIntoView().setMeta("uiEvent", "paste"));
            return true;
          }
          if (
            editable &&
            !files.length &&
            plain &&
            (!/<(p|li|table|h[1-6]|div|br)[\s>]|katex|<math/i.test(rich) || plainLines(rich)) &&
            _view.state.selection.$from.parent.type.name !== "codeBlock" &&
            looksLikeChatText(plain)
          ) {
            event.preventDefault();
            _view.pasteHTML(chatTextToHtml(plain));
            return true;
          }
          // Copied or cut blocks: above, in place of or below the text
          // (modules/documents/block-paste.ts).
          const blocks = editable && !files.length ? blockPaste(_view.state, slice) : null;
          if (blocks) {
            event.preventDefault();
            _view.dispatch(blocks.setMeta("paste", true).setMeta("uiEvent", "paste"));
            return true;
          }
          if (!editable || !files.length || !input) return false;
          // Copied web content brings text along; then paste it as usual.
          if (data?.getData("text/plain").trim()) return false;
          event.preventDefault();
          input.handleDropped(takeDropped(data));
          return true;
        },
        handleDrop: (view, event, _slice, moved) => {
          // Folders apart (#799): a Pages package goes up zipped.
          const input = editorInput.current;
          if (!input) return false;
          const dropped = takeDropped(event.dataTransfer);
          // A region of a PDF from the side panel (#392, modules/ui/pdf-clip.ts).
          const clip = editable && !moved ? getClip(event.dataTransfer?.getData(CLIP_TYPE) || "") : null;
          if (clip) {
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (at) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at.pos))));
            event.preventDefault();
            runAction(input.insertClip(clip));
            return true;
          }
          if (!editable || moved || !dropped.length) return false;
          event.preventDefault();
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (at)
            view.dispatch(
              view.state.tr.setSelection(
                Selection.near(view.state.doc.resolve(at.pos)),
              ),
            );
          input.handleDropped(dropped);
          return true;
        },
        // Double-clicking a photo opens it for marking up.
        // "@" and "/" typed without a key that names them – Android's
        // on-screen keyboards, also inside an IME composition (#207): the
        // menus open as for the key. The "@" goes into the text first (the
        // keyboard has put it there) and comes out again once the
        // composition is over, as if the dialog had caught the key.
        handleTextInput: (view, from, to, text) => {
          const menu = editable ? typedMenu(view.state, from, to, text, lastKey.current) : null;
          lastKey.current = "";
          if (menu === "slash") {
            setSlash({ from, mode: "inline", query: "" });
            setSlashActive(0);
            setSlashRecents(readSlashRecents());
          } else if (menu === "mention") {
            referenceByAt.current = true;
            setReferenceTask(!!taskLineAt(view.state));
            setReferenceAnchor(caretAnchor(view));
            setReferences(true);
            const drop = (attempt: number) =>
              window.setTimeout(() => {
                if (view.isDestroyed) return;
                if (view.composing && attempt < 40) return drop(attempt + 1);
                const { selection, doc: content } = view.state;
                const head = selection.from;
                if (selection.empty && head > 0 && content.textBetween(head - 1, head) === "@")
                  view.dispatch(view.state.tr.delete(head - 1, head));
                // Not found: Escape must not type a second "@".
                else referenceByAt.current = false;
              }, attempt ? 50 : 0);
            drop(0);
          }
          return false;
        },
        // `nodePos`, not the clicked position: they differ when the click
        // lands on the image's far side (seen without the editor's focus).
        handleDoubleClickOn: (_view, _pos, node, nodePos) => {
          if (!editable || node.type.name !== "image") return false;
          setAnnotate({ pos: nodePos, src: node.attrs.src, original: node.attrs.original, annotations: node.attrs.annotations });
          return true;
        },
        handleKeyDown: (_view, event) => {
          lastKey.current = event.key;
          // The emoji row after ":" (#388) takes its keys first.
          if (emojiSuggest.controller.keyDown(_view, event)) {
            event.preventDefault();
            return true;
          }
          // So does the tag list after "#" (#984).
          if (tagSuggest.controller.keyDown(_view, event)) {
            event.preventDefault();
            return true;
          }
          // And the date suggestion of a task line (#996).
          if (taskDateSuggest.controller.keyDown(_view, event)) {
            event.preventDefault();
            return true;
          }
          // ⌘J / Ctrl+J: the writing assistant for the selection or line.
          if (
            (event.metaKey || event.ctrlKey) &&
            !event.altKey &&
            !event.shiftKey &&
            shortcutLetter(event) === "j" &&
            editable &&
            editorInput.current?.aiVisible
          ) {
            event.preventDefault();
            editorInput.current.requestAi();
            return true;
          }
          // ⌘⇧L / Ctrl+Shift+L: the link of the block at the cursor (#88).
          if (
            (event.metaKey || event.ctrlKey) &&
            event.shiftKey &&
            !event.altKey &&
            shortcutLetter(event) === "l" &&
            !embedded
          ) {
            event.preventDefault();
            const { selection } = _view.state;
            const block = linkableBlockAt(_view.state.doc, selection instanceof NodeSelection ? selection.from : selection.$from.pos);
            if (block) bindings.copyLink(block.pos);
            return true;
          }
          if (_view.state.selection.$from.parent.type.name === "codeBlock")
            return false;
          // Tab and Escape belong to a visible calculation hint ("3/4 =" also
          // opened the slash menu with its "/").
          if ((event.key === "Tab" || event.key === "Escape") && calcHintShown(_view.state)) {
            setSlash(null);
            return false;
          }
          // "@" opens the mention dialog only where a mention can start
          // (modules/editor-kit/mention-trigger.ts) – inside a word, as in an e-mail
          // address, it is typed.
          if (event.key === "@" && editable && atOpensMention(_view.state)) {
            referenceByAt.current = true;
            setReferenceTask(!!taskLineAt(_view.state));
            setReferenceAnchor(caretAnchor(_view));
            setReferences(true);
            return true;
          }
          const menu = slashState.current;
          const input = editorInput.current;
          if (menu?.mode === "inline" && input) {
            const count = input.slashMatches.length;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              if (!count) return false;
              setSlashActive(
                (i) => (i + (event.key === "ArrowDown" ? 1 : -1) + count) % count,
              );
              return true;
            }
            if ((event.key === "Enter" || event.key === "Tab") && count) {
              input.pickSlashCommand(slashActiveRef.current);
              return true;
            }
            // Right opens an entry's second level, Left returns from it.
            if (event.key === "ArrowRight" && !menu.sub && input.slashMatches[slashActiveRef.current]?.children) {
              input.pickSlashCommand(slashActiveRef.current);
              return true;
            }
            if (event.key === "ArrowLeft" && menu.sub) {
              input.backInSlashMenu();
              return true;
            }
            // Escape closes the menu; the caret and the typed text stay.
            if (event.key === "Escape") {
              setSlash(null);
              return true;
            }
          }
          // The "/" stays in the text; what follows filters the menu.
          if (event.key === "/" && editable && _view.state.selection.empty) {
            setSlash({ from: _view.state.selection.from, mode: "inline", query: "" });
            setSlashActive(0);
            setSlashRecents(readSlashRecents());
          }
          return false;
        },
      },
      onBlur: () => {
        if (slashState.current?.mode === "inline") setSlash(null);
      },
      onUpdate: ({ editor, transaction }) => {
        htmlStale.current = true;
        currentHtml.current = () => {
          if (htmlStale.current && !editor.isDestroyed) {
            htmlStale.current = false;
            lastHtml.current = editor.getHTML();
            onHtml(lastHtml.current);
          }
          return lastHtml.current;
        };
        if (!htmlTimer.current)
          htmlTimer.current = setTimeout(() => {
            htmlTimer.current = undefined;
            currentHtml.current();
          }, 1000);
        if (
          ready.current &&
          editable &&
          !transaction.getMeta("y-sync$")?.isChangeOrigin
        ) {
          dirty.current = true;
          onStatus(navigator.onLine ? "unsaved" : notKept.current ? "not-kept" : "saved-offline");
        }
        slashFollow.current(editor);
      },
      onSelectionUpdate: ({ editor }) => {
        tickSoon.current();
        slashFollow.current(editor);
      },
      // Toggling a format without a selection only changes the marks for the
      // next character; the toolbar has to show that right away. The
      // suggestion bar follows suggestions added, accepted or rejected,
      // also where the caret stays put (modules/document-model/suggestions.ts).
      onTransaction: ({ transaction, appendedTransactions }) => {
        if ((!transaction.docChanged && !transaction.selectionSet) || changesSuggestions([transaction, ...appendedTransactions]))
          tickSoon.current();
      },
    },
    [doc],
  );
  const colorSelection = useRef<{ from: number; to: number } | null>(null);
  const colorChain = () => {
    const saved = colorSelection.current,
      chain = editor?.chain().focus();
    return saved && editor && saved.to <= editor.state.doc.content.size
      ? chain?.setTextSelection(saved)
      : chain;
  };
  function insertBoard(id: string) {
    editor
      ?.chain()
      .focus()
      .command(({ tr, state }) => {
        if (state.selection instanceof NodeSelection)
          tr.setSelection(Selection.near(tr.doc.resolve(state.selection.to)));
        return true;
      })
      .insertContent({ type: "whiteboardEmbed", attrs: { pageId: id } })
      .run();
    setBoardPicker(false);
  }
  // "Umwandeln in → Seite" (#238): the chosen blocks become a sub-page of
  // this page – a single text block its title, a toggle its title and
  // content, other blocks its content – and a link to the new page takes
  // their place, in one step (undo brings the blocks back; the page stays).
  const convertBlocksToPage = async (positions: number[]) => {
    if (!editor || editor.isDestroyed) return;
    const range = blockRange(editor.state.doc, positions);
    const first = range.blocks[0].node;
    const single = range.blocks.length === 1;
    let title = "",
      content: PMNode[] = range.blocks.map((b) => b.node);
    if (single && (first.type.name === "paragraph" || first.type.name === "heading")) {
      title = first.textContent.replace(/\s+/g, " ").trim();
      content = [];
    } else if (single && first.type.name === "toggle") {
      title = String(first.attrs.title || "").trim();
      content = [...first.content.content];
    } else title = first.textContent.replace(/\s+/g, " ").trim();
    title = title.slice(0, 200) || t("Unbenannt", "Untitled");
    const created = await api<{ id: string }>("/api/command", {
      action: "page.create",
      workspaceId,
      spaceId: home.space_id,
      ...(!rowId && { parentId: home.id }),
      title,
      kind: "document",
    });
    if (content.length) {
      const { prosemirrorJSONToYDoc } = await loadYAdapter();
      const json = { type: "doc", content: content.map((node) => node.toJSON()) };
      const fresh = await api<{ generation: string }>(`/api/pages/${created.id}`);
      await api("/api/command", {
        action: "document.sync",
        pageId: created.id,
        generation: fresh.generation,
        update: bytesTo64(Y.encodeStateAsUpdate(prosemirrorJSONToYDoc(editor.schema, json, "default"))),
      });
    }
    window.dispatchEvent(new Event("flowplan:pages-changed"));
    const open = () => {
      window.location.hash = `page=${created.id}`;
    };
    // The blocks again – unchanged in the meantime, else they stay.
    const now = range.blocks.every((b) => editor.state.doc.nodeAt(b.pos)?.eq(b.node));
    if (!now || editor.isDestroyed) {
      showToast({
        text: t("Die Blöcke wurden inzwischen geändert.", "The blocks have changed in the meantime."),
        detail: t("Die neue Seite liegt als Unterseite bereit.", "The new page is ready as a sub-page."),
        action: { label: t("Seite öffnen", "Open page"), run: open },
      });
      return;
    }
    const link = editor.schema.nodes.paragraph.create(
      first.isTextblock ? { blockId: first.attrs.blockId } : null,
      editor.schema.nodes.pageLink.create({ href: `/#page=${created.id}`, title: chipTitle(title) || title }),
    );
    const tr = editor.state.tr.replaceWith(range.from, range.to, link);
    editor.view.dispatch(tr.scrollIntoView());
    showToast({ text: t("In eine Seite umgewandelt.", "Turned into a page."), action: { label: t("Seite öffnen", "Open page"), run: open } });
  };
  // "/Seite" (#444): a new, empty sub-page of this page (of a record: below
  // the record, #231), asked nothing – "Ohne Titel" – linked where the
  // cursor is, in one step (undo takes the link away; the page stays, as
  // with "Umwandeln in → Seite"). Once the link is stored the new page
  // opens with its title ready for typing; the link text follows its
  // renames (modules/documents/link-titles.ts).
  const createSubPage = async () => {
    const creator = subPageCreator();
    if (!editor || editor.isDestroyed || !creator) return;
    const before = editor.state.doc,
      at = editor.state.selection.from;
    let created: { id: string; title: string } | null = null;
    try {
      created = await creator.create(pageId, rowId ?? null);
    } catch (error) {
      actionFailed(error);
      return;
    }
    if (!created || editor.isDestroyed) return;
    const link = pageChipContent(`/#page=${created.id}`, created.title);
    // Typed on meanwhile: where the cursor is now.
    const chain = editor.chain().focus();
    (editor.state.doc === before ? chain.insertContentAt(at, link) : chain.insertContent(link)).run();
    if (navigator.onLine) {
      const flush = flushOpenDocuments().catch((cause) => actionFailed(cause, t("Speichern fehlgeschlagen", "Saving failed")));
      await Promise.race([flush, new Promise((done) => setTimeout(done, 4000))]);
    }
    creator.open(created.id, editor.isDestroyed ? null : editor.view.dom);
  };
  // Who wrote what: the people behind the sessions, from the server (only
  // for people who may read the page); this session counts as oneself.
  const loadAuthors = useCallback(() => {
    if (!editor || editor.isDestroyed) return Promise.resolve();
    authorFetch.current.at = Date.now();
    const run = ++latestAuthorLoad.current;
    const params = new URLSearchParams({ page: pageId });
    if (rowId) params.set("row", rowId);
    return fetch(`/api/document-authors?${params}`, { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new ApiError("Document authors unavailable", response.status);
      const data = await response.json();
      const names: Record<string, string> = Object.fromEntries(
        (z.array(z.object({ id: z.string(), name: z.string() })).parse(data.people)).map((p) => [p.id, p.name]),
      );
      if (!names[userId]) names[userId] = bindings.names().get(userId) || t("Du", "You");
      if (editor.isDestroyed || run !== latestAuthorLoad.current) return;
      setAuthorPeople(names);
      editor.view.dispatch(
        editor.state.tr.setMeta(authorshipKey, {
          info: {
            clients: data.clients,
            self: { client: doc.clientID, userId },
            names,
            earlier: t("Früher geschrieben (vor der Aufzeichnung)", "Written earlier (before tracking)"),
          },
        }),
      );
    });
  }, [editor, pageId, rowId, userId, doc, t, bindings]);
  const updateAuthorShares = useCallback(({ shares, unknown }: AuthorShares) => {
    setAuthorShares(shares);
    // Sessions of others that arrived meanwhile: ask again (at most every 5 s).
    const key = [...unknown].sort().join(",");
    if (unknown.length && key !== authorFetch.current.unknown && Date.now() - authorFetch.current.at > 5000) {
      authorFetch.current.unknown = key;
      loadAuthors().catch(() => {
        if (editor?.isDestroyed || authorFetch.current.unknown !== key) return;
        authorFetch.current.unknown = "";
        console.warn("Document authors could not be refreshed");
      });
    }
  }, [loadAuthors, editor]);
  const openFootnote = useCallback((target: FootnoteEdit) => {
    if (!editor) return;
    setFootnote({ ...target, at: editor.state.selection.to, original: target.note });
  }, [editor]);
  // A date chip's dialog (#983): opened on the chip at `pos`, it follows
  // the chip while the text changes; when the chip is gone, it closes.
  const openDateChip = useCallback((pos: number) => {
    const node = editor?.state.doc.nodeAt(pos);
    const value = node?.type.name === DATE_CHIP ? chipValue(node) : null;
    if (!value) return;
    dateChipPos.current = pos;
    setDateChip({ pos, value });
  }, [editor, setDateChip]);
  // The id of the block at `pos`: its own, a new one (written into the
  // document, not undone with ⌘Z), or – reading only – one the server
  // gives the blocks of the stored document (only to people who may edit
  // the page; readers get a refusal for a block without id).
  const blockIdAt = useCallback(async (pos: number) => {
    if (!editor) return null;
    const doc = editor.state.doc;
    const blocks = linkableBlocks(doc);
    const block = blocks.find((b) => b.pos === pos) || linkableBlockAt(doc, pos);
    if (!block) return null;
    const own = validBlockId(block.node.attrs.blockId);
    if (own) return { id: own, node: block.node };
    if (editor.isEditable) {
      const id = newBlockId();
      editor.view.dispatch(
        editor.state.tr.setNodeAttribute(block.pos, "blockId", id).setMeta("addToHistory", false),
      );
      return { id, node: block.node };
    }
    const result = await api<{ blockId: string | null }>("/api/command", {
      action: "block.ids",
      pageId,
      ...(!!rowId && { rowId }),
      index: blocks.indexOf(block),
      text: blockText(block.node, 200),
    });
    return result.blockId ? { id: result.blockId, node: block.node } : null;
  }, [editor, pageId, rowId]);
  const copyBlockLink = useCallback(async (pos: number): Promise<void> => {
    try {
      const found = await blockIdAt(pos);
      if (!found) return onError(t("Dieser Block lässt sich nicht verlinken.", "This block cannot be linked."));
      const url = `${location.origin}${blockLinkHref({ pageId, ...(!!rowId && { rowId }), blockId: found.id })}`;
      const label = blockLinkLabel(host?.title || "", blockText(found.node));
      const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
      // As text the address; as rich text a link with "Page › text".
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([url], { type: "text/plain" }),
            "text/html": new Blob([`<a href="${escape(url)}">${escape(label)}</a>`], { type: "text/html" }),
          }),
        ]);
      } catch {
        await navigator.clipboard.writeText(url);
      }
      showToast({ text: t("Link zum Block kopiert", "Link to block copied") });
    } catch (e) {
      actionFailed(e, t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard."));
    }
  }, [blockIdAt, onError, t, pageId, rowId, host, actionFailed]);
  const pluginActions = useMemo<EditorPluginActions>(() => ({
    copyLink: (pos) => runAction(copyBlockLink(pos)),
    openDateChip,
    openFootnote,
    onShares: updateAuthorShares,
  }), [runAction, copyBlockLink, openDateChip, openFootnote, updateAuthorShares]);
  useEditorPluginCommit(bindings, pluginData, pluginActions, slashState, slash, slashActiveRef, slashActive);
  function insertSynced(id: string) {
    editor
      ?.chain()
      .focus()
      .command(({ tr, state }) => {
        if (state.selection instanceof NodeSelection)
          tr.setSelection(Selection.near(tr.doc.resolve(state.selection.to)));
        return true;
      })
      .insertContent([{ type: "syncedBlock", attrs: { pageId: id } }, { type: "paragraph" }])
      .run();
    setSyncedPicker(null);
  }
  // Leaving the page (#604): Tiptap's <EditorContent> resets the view's
  // node views as it unmounts, while the editor is still alive (it is
  // destroyed a tick later) – ProseMirror then draws the whole old document
  // anew, in the page, and the next read forced a style and layout pass
  // over it in the middle of the switch. The text leaves the page first
  // (this cleanup runs before the children's), so that redraw touches
  // nothing on screen. Mounted again (React's development double run), it
  // goes back to its place.
  const detached = useRef<{ dom: HTMLElement; parent: Node; next: Node | null } | null>(null);
  useLayoutSync(() => {
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    const away = detached.current;
    if (away?.dom === dom && !dom.isConnected && away.parent.isConnected) away.parent.insertBefore(dom, away.next);
    detached.current = null;
    return () => {
      // The offline journal is sent from its HTML copy. Flush the last
      // second of typing before the editor and its timer disappear.
      if (bindings.draft()?.journal && generation === "offline") currentHtml.current();
      if (editor.isDestroyed || !dom.parentNode) return;
      detached.current = { dom, parent: dom.parentNode, next: dom.nextSibling };
      dom.remove();
    };
  }, [editor, generation, bindings]);
  useLayoutSync(() => {
    if (editor && !editor.isDestroyed && !detached.current && bindings.numberCaptions() === numberCaptions) refreshCaptions(editor.view);
  }, [editor, bindings, numberCaptions]);
  // Where the text starts below the editor's frame, for the stored text
  // shown while the editor loads next time (modules/documents/ui/document-preview.tsx).
  useSubscription(() => {
    if (!editor || embedded || rowId) return () => {};
    const frame = requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      const writing = editor.view.dom.closest(".document-writing-surface"),
        surface = editor.view.dom.closest(".block-editor-surface");
      if (writing && surface) rememberTextOffset(editable, toolbarShown, surface.getBoundingClientRect().top - writing.getBoundingClientRect().top);
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, embedded, rowId, editable, toolbarShown]);
  // The caret follows the keyboard as it comes up and moves (#181).
  useSubscription(() => {
    if (!editor || editor.isDestroyed || !editable || !keyboardOpen) return () => {};
    return followKeyboard(editor.view);
  }, [editor, editable, keyboardOpen]);
  // A page just created from the "Diagramm-Seite" template: draw.io opens
  // for its empty diagram as soon as the content is in the editor (the
  // Yjs binding fills it a moment after the editor exists).
  useSubscription(() => {
    if (!editor || editor.isDestroyed || !editable || rowId || embedded || !drawioEditor() || !drawioOpenQueued(pageId)) return () => {};
    const open = () => {
      let found: number | undefined;
      editor.state.doc.descendants((node, pos) => {
        if (found !== undefined) return false;
        if (node.type.name === "drawioBlock" && !node.attrs.xml) found = pos;
        return found === undefined;
      });
      if (found === undefined) return false;
      const at = found;
      takeDrawioOpen(pageId);
      setDrawio({ xml: "", getPos: () => at });
      return true;
    };
    if (open()) return () => {};
    const check = () => {
      if (open()) stop();
    };
    const timer = setTimeout(() => {
      takeDrawioOpen(pageId);
      stop();
    }, 10_000);
    const stop = () => {
      clearTimeout(timer);
      editor.off("transaction", check);
    };
    editor.on("transaction", check);
    return stop;
  }, [editor, editable, pageId, rowId, embedded]);
  const [authorsFor, setAuthorsFor] = useState({ authorsOn, editor });
  if (authorsFor.authorsOn !== authorsOn || authorsFor.editor !== editor) {
    setAuthorsFor({ authorsOn, editor });
    if (!authorsOn && editor && !editor.isDestroyed) setAuthorShares([]);
  }
  const showAuthors = useCallback(async () => {
    latestAuthorLoad.current += 1;
    if (!editor || editor.isDestroyed) return;
    if (!authorsOn) {
      if (authorshipKey.getState(editor.state)?.info)
        editor.view.dispatch(editor.state.tr.setMeta(authorshipKey, { info: null }));
      return;
    }
    await loadAuthors();
  }, [authorsOn, editor, loadAuthors]);
  useAbortableTask(showAuthors, {
    onError: (cause) => {
      setAuthorsOn(false);
      actionFailed(cause, t("Autoren konnten nicht geladen werden.", "Authors could not be loaded."));
    },
  });
  // The page menu's "Autoren anzeigen".
  useSubscription(() => {
    if (embedded || rowId) return () => {};
    const toggle = (event: Event) => {
      if ((event instanceof CustomEvent ? event.detail : undefined) === pageId) setAuthorsOn((on) => !on);
    };
    window.addEventListener("flowplan:authors", toggle);
    return () => window.removeEventListener("flowplan:authors", toggle);
  }, [pageId, rowId, embedded]);
  // Changes of others, from the push channel or a save/poll answer.
  const applyRemote = useCallback((state: string) => {
      Y.applyUpdate(doc, from64(state), "remote");
    }, [doc]);
  // Changes go out shortly after typing instead of on the next interval.
  const saveSoon = useRef<(() => void) | null>(null);
  const sync = useCallback(async () => {
    // Signed out: the changes wait on this device until the next sign-in.
    if (!editor || !ready.current || inflight.current || outdated.current || !navigator.onLine || sessionEnded())
      return;
    // A draft day: nothing to poll; created by the first change the person made.
    if (!created.current && !(dirty.current && editable && changedByUser.current)) return;
    // Pictures added offline are uploaded first (modules/offline/ui/offline-queue.tsx):
    // the shared document never points at a file the server lacks (#370).
    if (hasPendingUploads(pageId)) return;
    inflight.current = true;
    // A cursor waiting to go out rides along with this save (#418).
    let ride: Ride | null = null;
    const finish = () => {
      ride?.done(null);
      inflight.current = false;
      // Typing went on during the request: send the rest right away.
      if (dirty.current && editable && navigator.onLine && !sendAll.current)
        saveSoon.current?.();
    };
    attempt: try {
      if (!created.current) {
        if (!(await ensureCreated())) break attempt;
        sendAll.current = true;
        if (!notKept.current) writer.current?.mark();
      }
      if (dirty.current && editable) {
        dirty.current = false;
        // Normally only the changes since the last save; the whole state
        // on the first save and after a failed one.
        const all = sendAll.current,
          sent = pending.current.length;
        const update = all
          ? Y.encodeStateAsUpdate(doc)
          : sent
            ? Y.mergeUpdates(pending.current)
            : null;
        if (update) {
          onStatus("saving");
          ride = takeRide(liveId);
          const movedComments = commentMoves.snapshot();
          const result = await api<{ state: string; peers?: CursorPeer[] }>("/api/command", {
            action: rowId ? "row.document.sync" : "document.sync",
            rowId,
            pageId,
            generation,
            update: bytesTo64(update),
            movedComments,
            vector: bytesTo64(Y.encodeStateVector(doc)),
            client: liveId,
            html: currentHtml.current(),
            ...(!!ride && { presence: ride.presence }),
          }, accountHeaders(userId));
          commentMoves.acknowledge(movedComments);
          ride?.done(result.peers || null);
          ride = null;
          pending.current.splice(0, sent);
          if (all) sendAll.current = false;
          // Everything is on the server: the store holds nothing unsent.
          if (!pending.current.length && !dirty.current) {
            if (marked.current && stored.current) {
              marked.current = false;
              markUnsent(stored.current, false);
            }
            writer.current?.clear();
          }
          applyRemote(result.state);
          // Page cards of whiteboards in this window show it anew (#549).
          if (!rowId) announcePageSaved(pageId);
        }
        checkPending.current = false;
        onStatus(dirty.current ? "unsaved" : "saved");
      } else {
        const poll = () => {
          // A hidden tab does not check (#383): the check follows once it is
          // shown again (visibilitychange below). Saves still go out.
          if (document.visibilityState === "hidden") return;
          // With the live channel open, changes arrive by push; the full
          // check (new document version, missed updates) runs less often.
          if (live.current && Date.now() - lastPoll.current < 20_000) return;
          lastPoll.current = Date.now();
          // With the ETag of the last answer: unchanged (304) is the same
          // object, and its state was applied already.
          return apiIfChanged(
            rowId ? `/api/pages/${pageId}/rows/${rowId}` : `/api/pages/${pageId}`,
          );
        };
        const request = poll();
        if (!request) break attempt;
        const result = await request;
        if (result !== lastChecked.current) {
          lastChecked.current = result;
          // A restored or guest-edited document has a new CRDT identity. The parent
          // remounts this editor with that generation; merging it into this one duplicates content.
          if (result.generation !== generation) {
            onStatus("reloading");
            break attempt;
          }
          if (result.state) applyRemote(result.state);
        }
        // Opened unchanged: "Synchronisieren …" until the first check with
        // the server, then "Gespeichert" – not "Synchronisieren …" for as
        // long as nobody types.
        if (checkPending.current && !dirty.current) {
          checkPending.current = false;
          onStatus("saved");
        }
      }
    } catch (e) {
      try {
        dirty.current = true;
        sendAll.current = true;
        // A new generation of the document (a version restored meanwhile,
        // #943): the changes stay in this device's store (marked unsent) and
        // go to the server once the editor of the new generation opens
        // (modules/documents/ui/unsent-rescue.ts). The page is loaded anew.
        if (e instanceof ApiError && e.status === 409 && created.current) {
          const now = await apiIfChanged(rowId ? `/api/pages/${pageId}/rows/${rowId}` : `/api/pages/${pageId}`).catch(() => {
            console.warn("Document generation check failed");
            return null;
          });
          if (now?.generation && now.generation !== generation) {
            outdated.current = true;
            onStatus("reloading");
            window.dispatchEvent(new Event("flowplan:pages-changed"));
            break attempt;
          }
        }
        // Server briefly away (e.g. restarting): the changes stay here and
        // go out with the next try, without an error message.
        const away = !navigator.onLine || isTransient(e);
        // Signed out: the banner says it once; the text stays here (IndexedDB).
        // Locked (a protection or a journal PIN): the lock screen follows
        // (modules/documents/ui/unlock-watch.ts); the text stays here, marked unsent,
        // and goes out after the next unlock.
        if (sessionEnded() || (e instanceof ApiError && e.status === 423)) onStatus("unsaved");
        else {
          onStatus(!navigator.onLine ? (notKept.current ? "not-kept" : "saved-offline") : away ? "retrying" : "failed");
          if (!away) actionFailed(e, t("Speichern fehlgeschlagen", "Saving failed"));
        }
      } catch (cause) {
        finish();
        throw cause;
      }
    }
    finish();
  }, [doc, commentMoves, editor, editable, pageId, rowId, userId, generation, liveId, applyRemote, onStatus, actionFailed, ensureCreated, t]);
  // "In Datenbank umwandeln" (#118): the table around the cursor becomes a
  // database below this document (the server creates it with its records);
  // an embedded view of it takes the table's place in one step, so undo
  // brings the table back – the database stays.
  async function convertTableToDatabase() {
    if (!editor || convertingTable) return;
    const { $from } = editor.state.selection;
    let depth = $from.depth;
    while (depth > 0 && $from.node(depth).type.name !== "table") depth--;
    if (!depth) return;
    const table = $from.node(depth),
      pos = $from.before(depth);
    const rows = readTable(table);
    if (rows.length > TABLE_DATABASE_LIMITS.rows + 1 || (rows[0]?.length || 0) > TABLE_DATABASE_LIMITS.columns) {
      onError(
        t(
          `Die Tabelle ist zu groß für eine Datenbank (höchstens ${TABLE_DATABASE_LIMITS.columns} Spalten und ${TABLE_DATABASE_LIMITS.rows} Zeilen).`,
          `The table is too large for a database (at most ${TABLE_DATABASE_LIMITS.columns} columns and ${TABLE_DATABASE_LIMITS.rows} rows).`,
        ),
      );
      return;
    }
    setConvertingTable(true);
    const convert = async () => {
      const created = await api<{ id: string; view: import("@/modules/shared/types").View }>("/api/command", {
        action: "table.toDatabase",
        pageId,
        ...(!!rowId && { rowId }),
        title: tableTitle(editor.state.doc, pos),
        rows,
      });
      window.dispatchEvent(new Event("flowplan:pages-changed"));
      const open = () => {
        window.location.hash = `page=${created.id}`;
      };
      // The table again – it may have moved while the database was made.
      const doc = editor.state.doc;
      let at = doc.nodeAt(pos) === table ? pos : -1;
      if (at < 0)
        doc.descendants((node, p) => {
          if (at >= 0) return false;
          if (node === table || (node.type.name === "table" && node.eq(table))) {
            at = p;
            return false;
          }
          return true;
        });
      if (at < 0) {
        showToast({
          text: t("Die Tabelle wurde inzwischen geändert.", "The table has changed in the meantime."),
          detail: t("Die Datenbank liegt als Unterseite bereit.", "The database is ready as a sub-page."),
          action: { label: t("Datenbank öffnen", "Open database"), run: open },
        });
        return;
      }
      const embed = editor.schema.nodes.linkedDatabase.create({
        id: crypto.randomUUID(),
        source: created.id,
        version: "1",
        views: JSON.stringify([{ ...created.view, id: crypto.randomUUID() }]),
        // The table's block id: links to the block keep working, and no
        // later id step stands between the conversion and its undo.
        blockId: validBlockId(table.attrs.blockId) || newBlockId(),
      });
      const tr = editor.state.tr.replaceWith(at, at + table.nodeSize, embed);
      // The blocks next to it get their ids in this step too (BlockIds
      // would name them a moment later – a second undo step).
      const seen = new Set<string>();
      for (const { node, pos: blockPos } of linkableBlocks(tr.doc)) {
        const own = validBlockId(node.attrs.blockId);
        if (own && !seen.has(own)) {
          seen.add(own);
          continue;
        }
        if (blockPos > at + embed.nodeSize || blockPos + node.nodeSize < at) continue;
        let fresh = newBlockId();
        while (seen.has(fresh)) fresh = newBlockId();
        seen.add(fresh);
        tr.setNodeAttribute(blockPos, "blockId", fresh);
      }
      tr.setSelection(NodeSelection.create(tr.doc, at));
      applyBlockChange(editor, tr.scrollIntoView());
      editor.commands.focus();
      await sync();
      showToast({
        text: t("Tabelle in Datenbank umgewandelt", "Table converted to database"),
        detail: t(
          "Rückgängig machen holt die Tabelle zurück; die Datenbank bleibt als Unterseite erhalten.",
          "Undo brings the table back; the database stays as a sub-page.",
        ),
        duration: 10000,
        action: { label: t("Datenbank öffnen", "Open database"), run: open },
      });
    };
    await convert().catch((error) => actionFailed(error)).finally(() => setConvertingTable(false));
  }
  // The last answer of the full check (apiIfChanged).
  const lastChecked = useRef<unknown>(null);
  // "Synchronisieren …" shows since the document opened: the first save or
  // check with the server turns it into "Gespeichert".
  const checkPending = useRef(false);
  // With others in the document, changes go out at once (80 ms) so they
  // see the typing live. Alone (#515), once typing pauses for 2 s, and while
  // typing on at the latest 10 s after the first unsaved change. Until then
  // the text is kept on this device (IndexedDB); leaving the page, a tick or
  // a moved block (below) send it at once.
  const firstUnsaved = useRef(0);
  // When the save waiting in saveTimer goes out (modules/editor-kit/cursor-ride.ts).
  const saveAt = useRef(0);
  useSubscription(() => registerSave(liveId, () => (saveTimer.current ? saveAt.current : Infinity)), [liveId]);
  useImperativeHandle(saveSoon, () => {
    return () => {
      const now = Date.now();
      if (audienceOthers(liveKey)) {
        if (saveTimer.current) return;
        saveAt.current = now + SAVE_SOON_MS;
        saveTimer.current = setTimeout(() => {
          saveTimer.current = undefined;
          runAction(sync());
        }, SAVE_SOON_MS);
        return;
      }
      if (!saveTimer.current) firstUnsaved.current = now;
      clearTimeout(saveTimer.current);
      const wait = Math.max(0, Math.min(SAVE_ALONE_PAUSE_MS, firstUnsaved.current + SAVE_ALONE_MAX_MS - now));
      saveAt.current = now + wait;
      saveTimer.current = setTimeout(() => {
        saveTimer.current = undefined;
        runAction(sync());
      }, wait);
    };
  }, [liveKey, runAction, sync]);
  const surfaceRef = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    return () => {
      cancelAnimationFrame(tickFrame.current);
      clearTimeout(htmlTimer.current);
      clearTimeout(saveTimer.current);
    };
  }, []);
  // Someone else opened the document: what waits goes out now.
  useSubscription(() => {
    const joined = (e: CustomEvent<LiveState>) => {
      const { key, open } = e.detail;
      if (key !== liveKey || !open || !saveTimer.current) return;
      clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
      runAction(sync());
    };
    window.addEventListener(AUDIENCE_EVENT, joined);
    return () => window.removeEventListener(AUDIENCE_EVENT, joined);
  }, [liveKey, sync, runAction]);
  // A change beyond typing (a task ticked off, its status, a block moved):
  // what was typed before goes out first, in a save of its own. The server
  // tells "ticked off now" from "written already done" by comparing two
  // saves (modules/tasks/doc-tasks.ts), which one merged save would hide.
  useSubscription(() => {
    if (!editor) return () => {};
    const before = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged || !saveTimer.current) return;
      if (transaction.steps.every((step) => step instanceof ReplaceStep)) return;
      clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
      runAction(sync());
    };
    editor.on("beforeTransaction", before);
    return () => {
      editor.off("beforeTransaction", before);
    };
  }, [editor, sync, runAction]);
  // Uploads of this page done, or the page created (#370): what waited goes out.
  useSubscription(
    () =>
      subscribePendingChange(() => {
        if (hasPendingUploads(pageId) || isPendingPage(pageId)) return;
        // A page made offline is on the server now: the editor goes on as
        // for any page (live channel, polling).
        if (!created.current && bindings.draft() && !bindings.draft()?.journal)
          runAction(ensureCreated().then((ok) => {
            if (ok) saveSoon.current?.();
          }));
        else if (dirty.current) saveSoon.current?.();
      }),
    [pageId, ensureCreated, runAction, bindings],
  );
  // The live channel's "ready" (its effect does not restart for onStatus).
  const showStatus = useEffectEvent(onStatus);
  // Push channel: changes and cursor moves of the others arrive at once.
  useSubscription(() => {
    if (typeof EventSource === "undefined" || !liveOn) return () => {};
    const params = new URLSearchParams({ page: pageId, generation, client: liveId });
    if (rowId) params.set("row", rowId);
    // What this editor has: "ready" brings what it lacks of the stored
    // document (modules/document-model/document-catch-up.ts) instead of a full check of the
    // page right after it opened. Too long an address: the check as before.
    // Only for a document that opened from the server's state: one written
    // before it existed there (a draft, a page or record made offline) has
    // its own first paragraph, and the server's blank one must not merge
    // into it ahead of the first save – that save replaces the blank page
    // (modules/document-model/document-server.ts), the catch-up would have kept both.
    caughtUp.current = false;
    const vector = initial.current.state && created.current && !bindings.draft() ? bytesTo64(Y.encodeStateVector(doc)) : "";
    if (vector && vector.length <= MAX_VECTOR_CHARS) params.set("vector", vector);
    const source = new EventSource(`/api/documents/live?${params}`);
    const key = documentKey(pageId, rowId, generation);
    source.onmessage = (event) => {
      let message: { type: string; update?: string; generation?: string; others?: boolean; peer?: LiveCursor["peer"] };
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.type === "revoked") {
        // Access ended: no reconnect; the next check reports it. Ended by
        // the lock of a protected page (modules/page-locks/unlock-streams.ts): the page
        // shows its lock screen now (modules/documents/ui/unlock-watch.ts).
        live.current = false;
        setLiveState(key, false);
        source.close();
        lastPoll.current = 0;
        noteLocked(source.url, { pageId });
      } else if (message.type === "ready") {
        live.current = true;
        setLiveState(key, true);
        if (message.update && message.generation === generation) {
          // Caught up by the channel itself: what the editor lacked (also
          // what it missed while the channel was down) is in the message.
          applyRemote(message.update);
          lastPoll.current = Date.now();
          caughtUp.current = true;
          // Before the device's store was read: it is part of what the
          // server has (the editor's start compares against that).
          if (!ready.current && initial.current.state)
            try {
              initial.current = { ...initial.current, state: bytesTo64(Y.mergeUpdates([from64(initial.current.state), from64(message.update)])) };
            } catch (cause) {
              console.warn("The caught-up state could not join the opened one", cause);
            }
          if (checkPending.current && !dirty.current) {
            checkPending.current = false;
            showStatus("saved");
          }
        }
        // Without it, anything missed while the channel was down comes
        // with a full check. Changes kept on this device go out either way.
        else lastPoll.current = 0;
        runAction(sync());
      } else if (message.type === "update" && message.update)
        applyRemote(message.update);
      else if (message.type === "check") {
        lastPoll.current = 0;
        runAction(sync());
      } else if (message.type === "presence")
        window.dispatchEvent(new CustomEvent(PRESENCE_EVENT, { detail: key }));
      // Someone else's cursor (modules/editor-kit/collaboration-cursors.ts draws it), and
      // whether anyone else is here at all.
      else if (message.type === "cursor" && message.peer)
        window.dispatchEvent(new CustomEvent<LiveCursor>(CURSOR_EVENT, { detail: { key, peer: message.peer } }));
      else if (message.type === "audience") setAudience(key, message.others !== false);
      // The comment threads changed (modules/comments/ui/inline-comments.tsx).
      else if (message.type === "threads")
        window.dispatchEvent(new CustomEvent(THREADS_EVENT, { detail: threadsKey(pageId, rowId) }));
    };
    source.onerror = () => {
      live.current = false;
      setLiveState(key, false);
    };
    return () => {
      live.current = false;
      setLiveState(key, false);
      source.close();
    };
  }, [pageId, rowId, generation, liveId, sync, runAction, applyRemote, liveOn, doc, bindings]);
  useSubscription(
    () =>
      registerDocumentFlush(pageId, async (movingRecord) => {
        // Online uploads only have a local placeholder until insertion.
        if (movingRecord && uploadsInProgress.current)
          throw new Error(t("Bitte warte, bis die Anhänge hochgeladen sind.", "Please wait until the attachments are uploaded."));
        if (movingRecord && !created.current)
          throw new Error(t("Geht, sobald der Eintrag synchronisiert ist.", "Available once the record is synced."));
        if (!editable || !created.current) return;
        if (!ready.current)
          throw new Error(t("Das Dokument wird noch geladen. Bitte kurz warten.", "The document is still loading. Please wait a moment."));
        if (!navigator.onLine)
          throw new Error(
            t("Zum Exportieren bitte die Verbindung wiederherstellen.", "Please restore the connection to export."),
          );
        const movedComments = commentMoves.snapshot();
        if (!dirty.current && !inflight.current && !movedComments) return;
        const result = await api<{ state: string }>("/api/command", {
          action: rowId ? "row.document.sync" : "document.sync",
          pageId,
          rowId,
          generation,
          update: bytesTo64(Y.encodeStateAsUpdate(doc)),
          movedComments,
        });
        commentMoves.acknowledge(movedComments);
        Y.applyUpdate(doc, from64(result.state), "remote");
      }, rowId),
    [doc, commentMoves, editable, pageId, rowId, generation, t],
  );
  const persistOnLeave = useCallback(() => {
    // A draft keeps its text on this device (IndexedDB) until it is created.
    const movedComments = commentMoves.snapshot();
    if (!editable || !ready.current || (!dirty.current && !movedComments) || !navigator.onLine || !created.current || sessionEnded() || hasPendingUploads(pageId))
      return;
    const body = JSON.stringify({
      action: rowId ? "row.document.sync" : "document.sync",
      pageId,
      rowId,
      generation,
      update: bytesTo64(Y.encodeStateAsUpdate(doc)),
      movedComments,
    });
    // SPA navigation must flush before effect cleanup marks the editor unready.
    // IndexedDB remains the retry source if the request cannot finish: the
    // note stays until the answer is here, and the page is sent again in the
    // background (modules/unsent/ui/unsent-sync.ts).
    const store = stored.current,
      note = writer.current,
      last = pending.current.at(-1);
    const failed = () => console.warn("Document save on leave was not confirmed");
    fetch("/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...accountHeaders(userId) },
      body,
      keepalive: new TextEncoder().encode(body).length < 60000,
    }).then((response) => {
      if (!response.ok) return failed();
      // Nothing written since (the editor may still be open: a tab that stayed).
      if (pending.current.at(-1) !== last) return;
      if (store) {
        if (stored.current === store) marked.current = false;
        markUnsent(store, false);
      }
      note?.clear();
    }).catch(failed);
  }, [commentMoves, editable, pageId, rowId, userId, generation, doc]);
  useSubscription(() => {
    if (!editor) return () => {};
    let alive = true;
    const persistence = new IndexeddbPersistence(
      documentStoreName(userId, pageId, rowId, generation),
      doc,
    );
    stored.current = persistence;
    marked.current = false;
    const note = editable
      ? openWriter({ kind: "document", name: documentStoreName(userId, pageId, rowId, generation), pageId, ...(!!rowId && { rowId }), generation })
      : null;
    writer.current = note;
    // A draft day is not on the server: it waits in its own place (modules/journal/journal-offline.ts).
    const wrote = () => {
      if (created.current && !notKept.current) note?.mark();
    };
    let started = false;
    // `kept`: the device holds the document (IndexedDB). Without room (the
    // device refuses to open the store, #370) the editor works in memory
    // all the same and says the text lives only in this window until sent.
    const start = (kept: boolean) => {
      if (!alive || started) return;
      started = true;
      notKept.current = !kept;
      if (initial.current.state)
        Y.applyUpdate(doc, from64(initial.current.state), "remote");
      if (
        !doc.getXmlFragment("default").length &&
        initial.current.html &&
        editable
      )
        editor.commands.setContent(initial.current.html);
      lastHtml.current = editor.getHTML();
      htmlStale.current = false;
      onHtml(lastHtml.current);
      ready.current = true;
      textLoaded(editor.view.dom);
      // Only what this device has beyond the server's state needs a save
      // right away (changes kept in IndexedDB, content set from the HTML):
      // opening an unchanged document asks nothing.
      dirty.current = editable && !sameAsServer(doc, initial.current.state);
      if (dirty.current && kept) {
        if (!marked.current) {
          marked.current = true;
          markUnsent(persistence, true);
        }
        wrote();
      } else if (editable && !dirty.current) note?.clear();
      // Caught up by the live channel already (its "ready"): nothing to check.
      const status = !kept && editable && (!navigator.onLine || isPendingPage(pageId) || !!bindings.draft()) ? "not-kept" : navigator.onLine ? (editable && !(caughtUp.current && !dirty.current) ? "syncing" : "saved") : "saved-offline";
      checkPending.current = status === "syncing";
      onStatus(status);
      // Changes this device kept under an older generation (#943).
      if (editable && created.current && !bindings.draft())
        rescueOlderGenerations(userId, pageId, rowId, generation).catch(() => console.warn("Document recovery failed"));
    };
    const startupFailed = () => {
      if (!alive) return;
      onStatus("failed");
      console.warn("Document initialization failed");
    };
    whenStoreOpens(persistence, start, startupFailed);
    const update = (change: Uint8Array, origin: Y.Transaction["origin"]) => {
      if (origin === "remote" || origin === persistence || !editable) return;
      if (touched.current) changedByUser.current = true;
      // Kept even before loading finished: the first save sends everything.
      pending.current.push(change);
      if (!marked.current) {
        marked.current = true;
        markUnsent(persistence, true);
      }
      wrote();
      if (ready.current) {
        dirty.current = true;
        saveSoon.current?.();
      }
    };
    doc.on("update", update);
    return () => {
      persistOnLeave();
      alive = false;
      ready.current = false;
      doc.off("update", update);
      if (stored.current === persistence) stored.current = null;
      if (writer.current === note) writer.current = null;
      note?.close();
      persistence.destroy().catch(() => console.warn("Document storage could not be closed"));
    };
  }, [
    doc,
    editor,
    pageId,
    rowId,
    generation,
    userId,
    editable,
    onHtml,
    onStatus,
    persistOnLeave,
    bindings,
  ]);
  useSubscription(() => {
    // The regular check; a save that waits for a pause in typing (#515)
    // is not sent early by it.
    const interval = setInterval(() => {
      if (!saveTimer.current) runAction(sync());
    }, 1800);
    const shown = () => {
      if (document.visibilityState !== "hidden") runAction(sync());
    };
    const online = () => runAction(sync());
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", shown);
    const unload = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        persistOnLeave();
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", unload);
    return () => {
      clearInterval(interval);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("beforeunload", unload);
      runAction(sync());
    };
  }, [sync, runAction, persistOnLeave]);
  useLayoutSync(() => {
    if (editor && !editor.isDestroyed && !detached.current) editor.setEditable(editable);
  }, [editable, editor]);
  // A draft day counts as written only after the person did something:
  // typing, pasting, dropping, ticking a task or a toolbar button.
  const isDraft = !!draft;
  useSubscription(() => {
    if (!editor || editor.isDestroyed || !isDraft) return () => {};
    const dom = editor.view.dom;
    const wrapper = dom.closest(".editor-wrapper") || dom;
    const mark = () => {
      touched.current = true;
    };
    const key = (event: Event) => {
      if (!(event instanceof KeyboardEvent)) return;
      const { key: name, ctrlKey, metaKey } = event;
      if (name.length === 1 || ["Enter", "Backspace", "Delete", "Tab"].includes(name) || ctrlKey || metaKey) mark();
    };
    const press = (event: Event) => {
      if (elementOf(event.target)?.closest("button, input, [role=menuitem], [role=option]")) mark();
    };
    const events: [EventTarget, string, EventListener][] = [
      [dom, "keydown", key],
      [dom, "beforeinput", mark],
      [dom, "paste", mark],
      [dom, "drop", mark],
      [dom, "change", mark],
      [wrapper, "pointerdown", press],
    ];
    for (const [target, name, listener] of events) target.addEventListener(name, listener, true);
    return () => {
      for (const [target, name, listener] of events) target.removeEventListener(name, listener, true);
    };
  }, [editor, isDraft]);
  function checkUploadResponse(response: Response, message: string) {
    if (!response.ok) throw new ApiError(message, response.status);
  }
  async function importDrawing(file: File) {
    if (needsConnection()) return;
    try {
      onStatus("importing");
      const form = new FormData();
      form.set("workspaceId", workspaceId);
      form.set("spaceId", home.space_id);
      if (!rowId) form.set("parentId", home.id);
      form.set("file", file);
      const r = await fetch("/api/whiteboards/import", { method: "POST", body: form });
      const data = await r.json();
      checkUploadResponse(r, "Document import failed");
      insertBoard(data.pageId);
    } catch (error) {
      actionFailed(error, t("Import fehlgeschlagen.", "Import failed."));
    }
  }
  const requestAi = (prompt = false) => {
    if (!editor || editor.isDestroyed || !editable || embedded) return;
    if (aiWrite === "blocked") return onError(aiBlockedHint);
    if (aiWrite !== "ok") return;
    const { from, to, empty, $from } = editor.state.selection;
    if (!prompt && !empty && editor.state.doc.textBetween(from, to, " ").trim())
      return setAiRequest({ kind: "selection", from, to });
    // The current line when it has text.
    if (!prompt && $from.parent.isTextblock && $from.parent.textContent.trim())
      return setAiRequest({ kind: "selection", from: $from.start(), to: $from.end() });
    setAiRequest({ kind: "prompt", from, to: from });
  };
  // On-device summaries read the document from here.
  useSubscription(() => {
    if (!editor || embedded) return () => {};
    return registerAiReader(pageId, rowId, () => (editor.isDestroyed ? "" : selectionText(editor.state.doc, 0, editor.state.doc.content.size)));
  }, [editor, pageId, rowId, embedded]);
  // Summaries from the side panel or a record's dialog land here.
  useSubscription(() => {
    if (!editor || !editable || embedded) return () => {};
    return registerAiInserter(pageId, rowId, (markdown, place) => {
      if (editor.isDestroyed) return false;
      const { from, to } = editor.state.selection;
      const tr = aiInsertTransaction(
        editor.state,
        blocksFromHtml(editor.schema, aiMarkdownToHtml(markdown)),
        place === "top" ? { from: 0, to: 0 } : { from, to },
        place === "top" ? "top" : "below",
      );
      if (!tr) return false;
      editor.view.dispatch(tr);
      editor.commands.focus();
      return true;
    });
  }, [editor, editable, embedded, pageId, rowId]);
  async function insertUpload(original: File, caption?: { text: string; href: string }, as?: "clip"): Promise<string | undefined> {
    // A file that cannot be read (#799): its own message, not "No connection".
    try {
      await ensureReadable(original);
    } catch (error) {
      actionFailed(error);
      return;
    }
    // Excalidraw and draw.io drawings become a new whiteboard shown here.
    if (
      boardFileName(original.name) ||
      (/\.(xml|svg)$/i.test(original.name) &&
        /mxfile|mxGraphModel/.test(await original.slice(0, 1_000_000).text()))
    ) {
      await importDrawing(original);
      return;
    }
    // Offline (or in a page made offline that is not on the server yet,
    // #370): the file waits on this device – up to 25 MB, 200 MB in all –
    // and is uploaded once the connection is back; the document refers to
    // it by the id it will have. A journal draft and bigger files need the
    // server (#333): a note says so.
    const later = deviceOffline() || isPendingPage(pageId);
    const queue = later && !bindings.draft()?.journal ? offlineUploader() : null;
    if (later && !queue && needsConnection()) return;
    // Going to the server (#561): a placeholder where the file will go,
    // with the progress and a cancel button; the file lands there even if
    // the caret moved on meanwhile.
    let request: ReturnType<typeof sendWithProgress> | null = null;
    let cancelled = false;
    const slot =
      !queue && editor && !editor.isDestroyed
        ? addPlaceholder(
            editor.view,
            original.name,
            original.size,
            {
              label: (name) => t(`Hochladen von „${name}“`, `Uploading “${name}”`),
              cancel: (name) => t(`Hochladen von „${name}“ abbrechen`, `Cancel uploading “${name}”`),
              of: (loaded, total) => t(`${loaded} von ${total}`, `${loaded} of ${total}`),
            },
            () => {
              cancelled = true;
              request?.cancel();
              slot?.remove();
            },
          )
        : null;
    const transfer = async () => {
      // A file in a draft day creates the day first.
      if (!queue)
        try {
          if (!(await ensureCreated())) return;
        } catch (error) {
          if (!cancelled) actionFailed(error);
          return;
        }
      // Photos shrink before upload; the alt text keeps the original name.
      const file = await compressImage(original);
      if (cancelled) return;
      type UploadedFile = { url: string; placeholder?: Parameters<typeof primePlaceholder>[1] };
      let data: UploadedFile;
      if (queue) {
        const kept = await queue(pageId, file);
        if ("refused" in kept) {
          showNotice(
            kept.refused === "file"
              ? t("Dateien über 25 MB gehen nur mit Verbindung – du bist gerade offline.", "Files over 25 MB need a connection – you're offline right now.")
              : kept.refused === "total"
                ? t("Auf diesem Gerät warten schon 200 MB an Dateien – weitere gehen erst mit Verbindung.", "200 MB of files are already waiting on this device – more need a connection.")
                : t("Dieses Gerät kann die Datei nicht für später aufbewahren – sie geht nur mit Verbindung.", "This device cannot keep the file for later – it needs a connection."),
          );
          return;
        }
        data = { url: kept.url };
      } else {
        // Signed out: answered here, as fetch() does (modules/app-shell/ui/workspace-app.tsx).
        if (heldBySession("/api/upload")) throw new ApiError("Sign-in required", 401);
        const form = new FormData();
        form.set("pageId", pageId);
        form.set("file", file);
        slot?.progress(0, file.size);
        request = sendWithProgress("/api/upload", form, {
          headers: idempotencyHeaders(),
          size: file.size,
          onProgress: ({ loaded, total }) => slot?.progress(loaded, total),
          onStatus: (status) => endedSession("/api/upload", status),
        });
        data = z.object({ url: z.string(), placeholder: z.object({ w: z.number(), h: z.number(), hash: z.string().optional() }).nullish() }).parse(await request.done);
      }
      if (cancelled) return;
      primePlaceholder(data.url, data.placeholder);
      let content: JSONContent | JSONContent[];
      if (file.type.startsWith("image/"))
        // With a caption (a region of a PDF): the picture and the line
        // below it in one step.
        content = caption
          ? [
              { type: "image", attrs: { src: data.url, alt: caption.text } },
              { type: "paragraph", content: [{ type: "text", text: caption.text, marks: [{ type: "link", attrs: { href: caption.href } }] }] },
            ]
          : { type: "image", attrs: { src: data.url, alt: original.name } };
      // Any other file: the block for its kind (modules/files/file-blocks.ts, shared
      // with pages made from a file, #569).
      else if (as === "clip") content = { type: "media", attrs: { src: data.url, kind: "clip", title: file.name } };
      else content = fileBlock({ url: data.url, name: file.name, type: file.type });
      if (!editor || editor.isDestroyed) return;
      const at = slot ? placeholderPosition(editor.state, slot.id) : null;
      const drop = (tr: Transaction) => (slot && removePlaceholder(tr, slot.id), true);
      // Still where the file was dropped (or no placeholder): as before, at
      // the selection; moved on: at the placeholder, the caret stays.
      if (at === null || editor.state.selection.from === at) editor.chain().focus().insertContent(content).command(({ tr }) => drop(tr)).run();
      else editor.chain().insertContentAt(at, content, { updateSelection: false }).command(({ tr }) => drop(tr)).run();
      if (slot) announce(t(`„${original.name}“ hochgeladen`, `“${original.name}” uploaded`));
      return data.url;
    };
    return transfer().catch((e) => {
      if (!cancelled) actionFailed(e, t("Upload fehlgeschlagen.", "Upload failed."));
      return undefined;
    }).finally(() => slot?.remove());
  }
  // `as`: "clip" – a recorded video clip becomes a clip block (modules/calls/clips.ts).
  // Answers the stored file's address (undefined: not uploaded).
  function upload(original: File, caption?: { text: string; href: string }, as?: "clip"): Promise<string | undefined> {
    uploadsInProgress.current++;
    return insertUpload(original, caption, as).finally(() => {
      uploadsInProgress.current--;
    });
  }
  const handleDropped = (dropped: Dropped) => {
    resolveDropped(dropped).then(({ files, errors }) => {
      for (const error of errors) actionFailed(error, t("Upload fehlgeschlagen.", "Upload failed."));
      for (const file of files) runAction(upload(file));
    }).catch(actionFailed);
  };
  // "Einfügen" in the PDF side panel (#392): the region as a picture where
  // the cursor is, below it its caption linking back to the PDF page.
  const insertClip = async (clip: PdfClip) => {
    await upload(new File([clip.blob], clipFileName(clip.title, clip.page), { type: "image/png" }), {
      text: t(`${clip.title}, S. ${clip.page}`, `${clip.title}, p. ${clip.page}`),
      href: clipHref(clip.src, clip.page),
    });
    return true;
  };
  const insertFromPanel = useEffectEvent(insertClip);
  useSubscription(() => {
    const dom = editor && !editor.isDestroyed ? editor.view.dom : null;
    if (!dom || !editable) return () => {};
    const id = `editor:${pageId}:${rowId || ""}`;
    const off = registerClipTarget({ id, element: () => (!editor || editor.isDestroyed ? null : editor.view.dom), insert: (clip) => insertFromPanel(clip) });
    const untrack = trackClipTarget(id, dom);
    return () => {
      off();
      untrack();
    };
  }, [editor, editable, pageId, rowId]);
  const calloutLabel = calloutLabels(t),
    calloutDescription = calloutDescriptions(t);
  // A voice note: the audio, below it the spoken words (from the server's
  // transcription, or from the app's on the device) and, when asked, the
  // AI's summary or tasks.
  const insertVoice = async (file: File, toText: boolean, summarize: boolean, actions: boolean, transcript: Transcript | null = null, seconds?: number) => {
    await upload(file);
    if (!toText) return;
    onStatus("transcribing");
    const transcribe = async () => {
      // Long recordings go up in chunks (modules/transcription/transcribe-client.ts); the
      // app may have transcribed on the device already.
      const data = transcript || (await transcribeRecording(file, pageId, { seconds }));
      const speaker = (n: number) => t(`Sprecher ${n}`, `Speaker ${n}`);
      // With segments: a toggle with timestamps (and speakers, when the
      // service separated them) instead of plain paragraphs.
      const block = transcriptHtml(data, { title: t("Transkript", "Transcript"), speaker });
      if (block && editor && !editor.isDestroyed) {
        insertBelow(editor, block);
        const at = editor.state.selection.from;
        if (summarize) setAiRequest({ kind: "transcript", from: at, to: at, text: transcriptText(data, speaker) });
        if (actions && aiWorkspace)
          setTranscriptActions({ source: { kind: "page", pageId, text: transcriptText(data, speaker).slice(0, 120_000), date: todayLocal() } });
        return;
      }
      const paragraphs = String(data.text || "")
        .split(/\n{2,}|(?<=[.!?])\s+(?=[A-ZÄÖÜ])/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (paragraphs.length) {
        if (editor && !editor.isDestroyed) insertBelow(editor, paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })));
        // The summary goes below the transcript, through the preview.
        if (summarize && editor && !editor.isDestroyed) {
          const at = editor.state.selection.from;
          setAiRequest({ kind: "transcript", from: at, to: at, text: paragraphs.join("\n\n") });
        }
        if (actions && aiWorkspace)
          setTranscriptActions({ source: { kind: "page", pageId, text: paragraphs.join("\n\n").slice(0, 120_000), date: todayLocal() } });
      } else onError(t("In der Aufnahme wurde keine Sprache erkannt.", "No speech was recognised in the recording."));
    };
    await transcribe().catch(actionFailed).finally(() => onStatus("saved"));
  };
  // In the app the recording is native (modules/mobile/native-voice.ts).
  const recordVoice = async () => {
    const note = await recordInApp({ summarize: !embedded && aiSummarize === "ok", serverTranscription: transcription }, onError);
    if (note) await insertVoice(note.file, !!note.transcript || (note.text && transcription), note.summarize && aiSummarize === "ok", false, note.transcript);
  };
  // A columns block (modules/document-model/columns-block.ts) with an empty paragraph in each
  // column; writing starts in the first. Not inside another one.
  const insertColumns = (count: number) => {
    if (!editor) return;
    if (insideColumn(editor.state.doc, editor.state.selection.from))
      return onError(t("Spalten lassen sich nicht verschachteln.", "Columns cannot be nested."));
    editor
      .chain()
      .focus()
      .insertContent({
        type: "columns",
        content: Array.from({ length: count }, () => ({ type: "column", content: [{ type: "paragraph" }] })),
      })
      .run();
    const { $from } = editor.state.selection;
    for (let depth = $from.depth; depth > 0; depth--)
      if ($from.node(depth).type.name === "columns") {
        editor.commands.setTextSelection($from.before(depth) + 3);
        break;
      }
  };
  const slashActions = {
    ai: () => requestAi(true),
    file: () => uploadRef.current?.click(),
    subpage: () => runAction(createSubPage()),
    mention: () => {
      referenceByAt.current = false;
      setReferenceTask(false);
      setReferenceAnchor(editor && !editor.isDestroyed ? caretAnchor(editor.view) : null);
      setReferences(true);
    },
    "page-link-card": () => {
      referenceByAt.current = false;
      setReferenceAsCard(true);
      setReferenceTask(false);
      setReferenceAnchor(null);
      setReferences(true);
    },
    voice: () => (canRecordInApp() ? runAction(recordVoice()) : setVoice(true)),
  };
  type SlashActionItem = Omit<SlashItem, "id" | "run"> & { id: keyof typeof slashActions };
  // Every block of the "/" menu, with a stable id (remembered as recently
  // used) and its section. Second levels (the callout kinds) are reached
  // by choosing the entry or found directly when typing. Entries of a
  // switched-off feature (#378, modules/instance/feature-modules.ts) are left out – and
  // with them their toolbar buttons; blocks already in the page stay.
  // The kinds of a new database in the page; "Weitere Ansichten" switched
  // off leaves the table.
  const newDatabases = (
    [
      ["table", t("Datenbank als Tabelle", "Database as a table"), t("Tabelle", "Table"), ["table", "tabelle", "datenbank", "database"], TableIcon],
      ["board", t("Datenbank als Board", "Database as a board"), t("Board", "Board"), ["kanban", "board", "datenbank", "database"], Kanban],
      ["calendar", t("Datenbank als Kalender", "Database as a calendar"), t("Kalender", "Calendar"), ["calendar", "kalender", "datenbank", "database"], CalendarBlank],
    ] as const
  )
    .map(([type, name, short, keywords, icon]) => ({ type, name, short, keywords: [...keywords], icon }))
    .filter(({ type }) => moduleShownIn(hiddenModules, VIEW_MODULE[type]));
  // Made on the server, as a sub-page: where that cannot be, the entry says so.
  const databaseBlocked = templateDraft
    ? t("Eine Vorlage kann keine eigene Datenbank enthalten.", "A template cannot hold a database of its own.")
    : deviceOffline() || isPendingPage(pageId) ? t("Eine neue Datenbank braucht eine Verbindung.", "A new database needs a connection.") : "";
  const canAddDatabase = editable && canCreatePages && !embedded && !draft?.journal && !!subPageCreator();
  function addDatabase(type: NewDatabaseView) {
    if (!editor || addingDatabase.current) return;
    addingDatabase.current = true;
    insertNewDatabase({
      editor,
      pageId,
      rowId: rowId ?? null,
      type,
      save: flushOpenDocuments,
      onNoRoom: () =>
        onError(t("Hier passt keine Datenbank hinein. Sie liegt als Unterseite bereit.", "A database does not fit here. It is ready as a sub-page.")),
    })
      .catch((error) => onError(errorMessage(error) ?? ""))
      .finally(() => {
        addingDatabase.current = false;
      });
  }
  // Flowlets (#1318): below one "Flowlet" entry of the block menu.
  // Only the blocks made for pages (`surfaces`).
  const flowletCommands = pluginCommands.filter(({ plugin, block }) => plugin.kind === "bundle" && fitsSurface(block, "page"));
  const pluginSlashItem = (plugin: PluginInfo, block: PluginInfo["blocks"][number], icon: SlashItem["icon"]): SlashItem => ({
    id: `plugin-${plugin.id}-${block.type}`,
    group: "extensions",
    name: block.label,
    keywords: [plugin.name, block.type, "plugin", "erweiterung", "extension", ...(plugin.kind === "bundle" ? ["flowlet"] : [])],
    description: block.description || `${plugin.name} ${plugin.version}`,
    icon,
    run: () =>
      editor
        ?.chain()
        .focus()
        .insertContent({
          type: "pluginBlock",
          attrs: { pluginId: plugin.id, blockType: block.type, label: block.label, data: "null", text: "", bindings: "" },
        })
        .run(),
  });
  const allCommands: (SlashItem | SlashActionItem)[] = [
    ...(aiWrite !== "hidden" && !embedded
      ? [
          {
            id: "ai",
            group: "ai" as const,
            name: t("KI-Assistent", "AI assistant"),
            keywords: ["ki", "ai", "assistent", "assistant", "schreiben", "write", "gpt"],
            description: aiWrite === "blocked" ? aiBlockedHint : t("Text von der KI schreiben lassen", "Let the AI write text") + keyHints.suffix("Mod+J"),
            icon: Sparkle,
            disabled: aiWrite === "blocked",
          } satisfies SlashActionItem,
        ]
      : []),
    {
      id: "text",
      group: "basic",
      name: t("Text", "Text"),
      keywords: ["text", "p", "absatz", "paragraph"],
      description: t("Einfach losschreiben", "Just start writing"),
      icon: TextAlignLeft,
      run: () => editor?.chain().focus().command(turnIntoText).run(),
    },
    {
      id: "h1",
      group: "basic",
      shortcut: "#",
      name: t("Überschrift 1", "Heading 1"),
      keywords: ["h1", "#", "titel", "heading1"],
      description: t("Große Überschrift", "Large heading"),
      icon: TextHOne,
      run: () => editor?.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      id: "h2",
      group: "basic",
      shortcut: "##",
      name: t("Überschrift 2", "Heading 2"),
      keywords: ["h2", "##", "heading2"],
      description: t("Mittlere Überschrift", "Medium heading"),
      icon: TextHTwo,
      run: () => editor?.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      id: "h3",
      group: "basic",
      shortcut: "###",
      name: t("Überschrift 3", "Heading 3"),
      keywords: ["h3", "###", "heading3"],
      description: t("Kleine Überschrift", "Small heading"),
      icon: TextHThree,
      run: () => editor?.chain().focus().toggleHeading({ level: 3 }).run(),
    },
    {
      id: "h4",
      group: "basic",
      shortcut: "####",
      name: t("Überschrift 4", "Heading 4"),
      keywords: ["h4", "####", "heading4"],
      description: t("Kleinste Überschrift", "Smallest heading"),
      icon: TextHFour,
      run: () => editor?.chain().focus().toggleHeading({ level: 4 }).run(),
    },
    {
      id: "todo",
      group: "basic",
      shortcut: "[]",
      name: t("Aufgabenliste", "Task list"),
      keywords: ["todo", "aufgabe", "task", "checkbox", "[]"],
      description: t("Schritt für Schritt abhaken", "Tick off step by step"),
      icon: CheckSquare,
      run: () => editor?.chain().focus().toggleTaskList().run(),
    },
    {
      id: "bullets",
      group: "basic",
      shortcut: "-",
      name: t("Aufzählung", "Bulleted list"),
      keywords: ["ul", "liste", "bullet", "punkte", "-"],
      description: t("Eine Liste mit Punkten", "A list with bullets"),
      icon: ListBullets,
      run: () => editor?.chain().focus().toggleBulletList().run(),
    },
    {
      id: "numbered",
      group: "basic",
      shortcut: "1.",
      name: t("Nummerierte Liste", "Numbered list"),
      keywords: ["ol", "1.", "nummer", "numbered"],
      description: t("Eine geordnete Liste", "An ordered list"),
      icon: ListNumbers,
      run: () => editor?.chain().focus().toggleOrderedList().run(),
    },
    // Before the citation: several languages call both the same ("Cita",
    // "Cytat", "引用"), and that word means the quote first (#1587).
    {
      id: "quote",
      group: "basic",
      shortcut: "\"",
      name: t("Zitat", "Quote"),
      keywords: ["quote", ">"],
      description: t("Einen Gedanken hervorheben", "Highlight a thought"),
      icon: Quotes,
      run: () => editor?.chain().focus().toggleBlockquote().run(),
    },
    {
      id: "citation",
      group: "advanced",
      name: t("Literaturzitat", "Citation"),
      keywords: ["zitat", "cite", "citation", "doi", "bibtex", "zotero", "literatur", "quelle", "source", "reference"],
      description: t("Quelle zitieren: DOI, BibTeX oder Zotero", "Cite a source: DOI, BibTeX or Zotero"),
      icon: Books,
      run: () => setCiteOpen(true),
    },
    {
      id: "bibliography",
      group: "advanced",
      name: t("Literaturverzeichnis", "Bibliography"),
      keywords: ["bibliography", "literatur", "references", "quellen", "bibliographie", "literaturliste"],
      description: t("Alle zitierten Werke als Liste", "All cited works as a list"),
      icon: Books,
      run: () =>
        editor
          ?.chain()
          .focus()
          .insertContent({ type: "bibliography", attrs: { title: t("Literaturverzeichnis", "References") } })
          .run(),
    },
    // One callout entry (Notion's): a plain box with a light bulb. The kinds
    // (the five GitHub alerts) are found by typing their name; inside a
    // callout a kind changes the callout instead.
    {
      id: "callout",
      group: "basic",
      name: t("Callout", "Callout"),
      keywords: ["callout", "hinweis", "note", "info", "alert", "admonition", "box"],
      description: t("Hervorgehobener Kasten mit einem Emoji", "Highlighted box with an emoji"),
      icon: Info,
      run: () => {
        if (editor?.isActive("callout")) return;
        editor
          ?.chain()
          .focus()
          .insertContent({ type: "callout", attrs: { type: "note", icon: "💡" }, content: [{ type: "paragraph" }] })
          .run();
      },
    },
    ...CALLOUT_TYPES.map((type) => ({
      id: `callout-${type}`,
      group: "basic" as const,
      searchOnly: true,
      name: calloutLabel[type],
      keywords: {
        note: ["info", "note", "hinweis"],
        tip: ["tip", "tipp", "hint"],
        important: ["important", "wichtig"],
        warning: ["warning", "warnung"],
        caution: ["caution", "danger", "achtung", "gefahr"],
      }[type],
      description: calloutDescription[type],
      icon: { note: Info, tip: Lightbulb, important: ChatCenteredText, warning: Warning, caution: WarningOctagon }[type],
      run: () => {
        if (editor?.isActive("callout")) {
          editor.chain().focus().updateAttributes("callout", { type, icon: null }).run();
          return;
        }
        // An empty paragraph (the placeholder invites typing), never sample text.
        editor
          ?.chain()
          .focus()
          .insertContent({ type: "callout", attrs: { type }, content: [{ type: "paragraph" }] })
          .run();
      },
    })),
    {
      id: "toggle",
      group: "basic",
      shortcut: ">",
      name: t("Aufklappbarer Block", "Toggle"),
      keywords: ["toggle", "details", "aufklappen"],
      description: t("Details ein- und ausblenden", "Show and hide details"),
      icon: CaretRight,
      // Inserted right away (#230): the caret in its empty title.
      run: () => {
        if (!editor) return;
        const inserted = editor
          .chain()
          .focus()
          .insertContent({ type: "toggle", attrs: { title: "", blockId: newBlockId() }, content: [{ type: "paragraph" }] })
          .run();
        if (!inserted) return;
        const { state } = editor;
        const inner = togglesAround(state.doc, state.selection.from).at(-1);
        if (inner) editor.view.dispatch(withTitleFocus(state.tr, inner.pos));
      },
    },
    // Knowledge-base blocks (#807, modules/documents/ui/page-blocks-node.tsx).
    {
      id: "toc",
      group: "advanced",
      name: t("Inhaltsverzeichnis", "Table of contents"),
      keywords: ["toc", "inhalt", "contents", "outline", "gliederung", "headings"],
      description: t("Die Überschriften dieser Seite, zum Springen", "This page's headings, to jump to"),
      icon: TreeView,
      run: () => insertPageBlock(editor, { type: "tocBlock", attrs: { config: "3" } }),
    },
    {
      id: "sub-pages",
      group: "advanced",
      name: t("Unterseiten", "Sub-pages"),
      keywords: ["unterseiten", "subpages", "children", "seitenbaum", "pages"],
      description: t("Die Unterseiten dieser Seite, immer aktuell", "This page's sub-pages, always up to date"),
      icon: Rows,
      run: () => insertPageBlock(editor, { type: "subPages" }),
    },
    {
      id: "recent-pages",
      group: "advanced",
      name: t("Zuletzt geändert", "Recently updated"),
      keywords: ["recent", "zuletzt", "updated", "changes", "aenderungen"],
      description: t("Die zuletzt bearbeiteten Seiten dieses Bereichs", "The pages of this space edited last"),
      icon: ClockCounterClockwise,
      run: () => insertPageBlock(editor, { type: "recentPages" }),
    },
    {
      id: "status",
      group: "inline",
      name: t("Status-Badge", "Status badge"),
      keywords: ["status", "badge", "lozenge", "label", "etikett"],
      description: t("Ein farbiges Etikett im Text", "A coloured label in the text"),
      icon: Tag,
      run: () => insertPageBlock(editor, { type: "statusBadge", attrs: { text: t("In Arbeit", "In progress"), color: "blue" } }),
    },
    {
      id: "code",
      group: "media",
      shortcut: "```",
      name: "Code",
      keywords: ["codeblock", "```"],
      description: t("Codeblock einfügen", "Insert a code block"),
      icon: Code,
      run: () => editor?.chain().focus().toggleCodeBlock().run(),
    },
    {
      id: "table",
      group: "basic",
      name: t("Tabelle", "Table"),
      keywords: ["table"],
      description: t("Zeilen und Spalten", "Rows and columns"),
      icon: TableIcon,
      run: () =>
        editor
          ?.chain()
          .focus()
          // A plain grid (Notion's): the header row is a switch in its menu.
          .insertTable({ rows: 3, cols: 3, withHeaderRow: false })
          .run(),
    },
    {
      id: "file",
      group: "media",
      name: t("Bild oder Datei", "Image or file"),
      keywords: ["bild", "image", "img", "datei", "file", "upload", "foto"],
      description: t("Datei vom Gerät hochladen", "Upload a file from your device"),
      icon: ImageIcon,
    },
    {
      id: "media-library",
      group: "media",
      name: t("Aus der Mediathek", "From the media library"),
      keywords: ["mediathek", "medien", "media", "library", "bild", "image", "datei", "file", "vorhanden", "existing"],
      description: t("Ein Bild oder eine Datei, die schon da ist", "An image or file that's already there"),
      icon: ImageIcon,
      run: () => setMediaPicker(true),
    },
    {
      id: "mermaid",
      group: "advanced",
      name: t("Mermaid-Diagramm", "Mermaid diagram"),
      keywords: ["mermaid", "diagramm", "flowchart", "chart"],
      description: t("Abläufe, Sequenzen und Beziehungen", "Flows, sequences and relationships"),
      icon: Code,
      run: () => setDiagram({ source: DEFAULT_DIAGRAM }),
    },
    {
      id: "flow",
      group: "advanced",
      name: t("Sankey-Diagramm (Flüsse)", "Sankey diagram (flows)"),
      keywords: ["sankey", "fluss", "flow", "geldfluss", "budget", "cashflow", "energiefluss", "diagramm", "diagram"],
      description: t("Beträge, die sich aufteilen – als Sankey-Diagramm", "Amounts that split up – as a Sankey diagram"),
      icon: ArrowsSplit,
      run: () => {
        openNextFlowDiagram();
        editor?.chain().focus().insertContent({ type: "flowDiagram", attrs: { source: "", unit: "" } }).run();
      },
    },
    ...(drawioEditor()
      ? [
          {
            id: "drawio",
            group: "advanced" as const,
            name: t("draw.io-Diagramm", "draw.io diagram"),
            keywords: ["drawio", "draw.io", "diagrams.net", "diagramm", "diagram", "flowchart", "uml", "visio", "schema"],
            description: t("Diagramme zeichnen mit draw.io", "Draw diagrams with draw.io"),
            icon: FlowArrow,
            run: () => setDrawio({ xml: "" }),
          },
        ]
      : []),
    {
      id: "math",
      group: "advanced",
      name: t("Formel", "Formula"),
      keywords: ["math", "latex", "katex", "tex"],
      description: t("Mathematischer Ausdruck", "Mathematical expression"),
      icon: FunctionIcon,
      run: () => setMath({ type: "mathBlock", expression: "" }),
    },
    {
      id: "inline-math",
      group: "inline",
      name: t("Inline-Formel", "Inline formula"),
      keywords: ["inlinemath"],
      description: t("Mathematik direkt im Satz", "Maths right inside a sentence"),
      icon: FunctionIcon,
      run: () => openInlineMath(),
    },
    {
      id: "plot",
      group: "advanced",
      name: t("Funktionsgraph", "Function graph"),
      keywords: ["graph", "plot", "funktion", "function", "kurve", "diagramm"],
      description: t("Funktionen von x zeichnen, live bearbeitbar", "Draw functions of x, editable live"),
      icon: ChartLine,
      run: () =>
        editor
          ?.chain()
          .focus()
          .insertContent({ type: "functionPlot", attrs: { plot: newPlot(["x²"]) } })
          .run(),
    },
    // The query block (#808): pages and records of a collection or filter,
    // or tasks – live, for whoever reads the page.
    {
      id: "query",
      group: "database",
      name: t("Abfrage", "Query"),
      keywords: ["query", "abfrage", "dataview", "sammlung", "collection", "filter", "suche", "search", "liste"],
      description: t("Seiten und Einträge einer Sammlung oder eines Filters, live", "Pages and records of a collection or filter, live"),
      icon: FunnelSimple,
      run: () => {
        openNextQueryBlock();
        editor?.chain().focus().insertContent({ type: "queryBlock", attrs: { config: "" } }).run();
      },
    },
    {
      id: "task-query",
      group: "database",
      name: t("Aufgaben-Abfrage", "Task query"),
      keywords: ["tasks", "aufgaben", "todo", "query", "abfrage", "fällig", "due", "offen"],
      description: t("Offene oder erledigte Aufgaben aus Dokumenten und Datenbanken, live", "Open or done tasks from documents and databases, live"),
      icon: CheckSquare,
      run: () => {
        openNextQueryBlock();
        editor?.chain().focus().insertContent({ type: "queryBlock", attrs: { config: '{"v":1,"mode":"tasks"}' } }).run();
      },
    },
    {
      id: "metric",
      group: "database",
      name: t("Kennzahl", "Metric"),
      keywords: ["metric", "kpi", "zahl", "anzahl", "summe", "dashboard"],
      description: t("Eine Zahl aus einer Datenbank, aktuell gehalten", "A number from a database, kept up to date"),
      icon: ChartLine,
      run: () => editor?.chain().focus().insertContent({ type: "metricBlock" }).run(),
    },
    {
      id: "dashboard",
      group: "database",
      name: t("Dashboard", "Dashboard"),
      keywords: ["dashboard", "kennzahlen", "metrics", "kpi", "übersicht", "overview"],
      description: t("Drei Kennzahlen nebeneinander, darunter Diagramme einbinden", "Three metrics side by side, embed charts below"),
      icon: ChartLine,
      run: () =>
        editor
          ?.chain()
          .focus()
          .insertContent([
            {
              type: "columns",
              content: [0, 1, 2].map(() => ({ type: "column", content: [{ type: "metricBlock" }, { type: "paragraph" }] })),
            },
            {
              type: "paragraph",
              content: [
                {
                  type: "text",
                  text: t(
                    "Diagramme: /Verknüpfte Datenbank einfügen und dort eine Diagramm-Ansicht wählen.",
                    "Charts: insert /Linked database and choose a chart view there.",
                  ),
                },
              ],
            },
          ])
          .run(),
    },
    {
      id: "fraction",
      group: "inline",
      name: t("Bruch", "Fraction"),
      keywords: ["fraction", "bruch", "frac", "geteilt"],
      description: t("Zähler über Nenner, im Satz", "Numerator over denominator, inside a sentence"),
      icon: FunctionIcon,
      run: () => setMath({ type: "mathInline", expression: "\\frac{}{}" }),
    },
    {
      id: "footnote",
      group: "advanced",
      name: t("Fußnote", "Footnote"),
      keywords: ["fussnote", "footnote", "fn", "anmerkung", "quelle", "note"],
      description: t("Nummerierte Anmerkung am Seitenende", "Numbered note at the end of the page"),
      icon: Note,
      run: () => editor?.chain().focus().openFootnote().run(),
    },
    ...(editable && canCreatePages && !embedded && !draft?.journal && subPageCreator()
      ? [
          {
            id: "subpage",
            group: "basic" as const,
            name: t("Seite", "Page"),
            keywords: SUB_PAGE_KEYWORDS,
            description: rowId
              ? t("Neue Unterseite des Eintrags erstellen und hier verlinken", "Create a sub-page of the record and link it here")
              : t("Neue Unterseite erstellen und hier verlinken", "Create a sub-page and link it here"),
            icon: FilePlus,
          } satisfies SlashActionItem,
          // A database right in the page, with the view that is asked for
          // (modules/databases/ui/new-database-block.tsx); "/kanban", "/calendar" …
          // find the kinds directly.
          {
            id: "database",
            group: "database" as const,
            name: t("Datenbank", "Database"),
            keywords: ["datenbank", "database"],
            description: databaseBlocked || t("Neu in dieser Seite, als Tabelle, Board oder Kalender", "New in this page, as a table, board or calendar"),
            icon: DatabaseIcon,
            disabled: !!databaseBlocked,
            run: () => {},
            children: newDatabases.map(({ type, name, keywords, icon }) => ({
              id: `database-${type}`,
              group: "database" as const,
              name,
              keywords,
              description: databaseBlocked || t("Neue Datenbank in dieser Seite", "New database in this page"),
              icon,
              disabled: !!databaseBlocked,
              run: () => addDatabase(type),
            })),
          } satisfies SlashItem,
        ]
      : []),
    {
      id: "mention",
      group: "inline",
      name: t("Seite, Eintrag oder Person erwähnen", "Mention a page, record or person"),
      keywords: ["mention", "link", "@", "seite", "person", "eintrag", "record"],
      description: t("Mit @ Wissen verknüpfen", "Connect knowledge with @"),
      icon: LinkIcon,
    },
    // A page link as a card over the full width (#1000): the same choice
    // of a page or record, inserted as a card.
    {
      id: "page-link-card",
      group: "basic",
      name: t("Seitenlink als Karte", "Page link as card"),
      keywords: ["page link card", "seitenlink karte", "karte", "card", "kapitel", "chapter", "link", "verlinken"],
      description: t("Eine Seite als Karte über die ganze Breite verlinken", "Link a page as a card across the full width"),
      icon: Rectangle,
    },
    {
      id: "draw",
      group: "media" as const,
      name: t("Zeichnen", "Draw"),
      keywords: ["zeichnen", "draw", "dessin", "dessiner", "handschrift", "handwriting", "sketch", "skizze", "croquis", "stift", "pencil", "ink", "tinte", "scribble"],
      description: t("Handschrift und Skizzen mit Stift oder Finger", "Handwriting and sketches with a pen or finger"),
      icon: Scribble,
      run: () => {
        const id = newDrawBlockId();
        // The new block starts in drawing mode (#311): no tap first.
        queueDrawingStart(id);
        editor
          ?.chain()
          .focus()
          .command(({ tr, state }) => {
            if (state.selection instanceof NodeSelection) tr.setSelection(Selection.near(tr.doc.resolve(state.selection.to)));
            return true;
          })
          .insertContent([{ type: "drawBlock", attrs: { id, page: pageId, height: 300, paper: "lined" } }, { type: "paragraph" }])
          .run();
      },
    },
    {
      id: "whiteboard",
      group: "media",
      name: t("Whiteboard", "Whiteboard"),
      keywords: ["board", "canvas"],
      description: t("Board anzeigen oder neu erstellen", "Show or create a board"),
      icon: PresentationChart,
      run: () => {
        setBoardSearch("");
        setBoardPicker(true);
      },
    },
    {
      // A meeting with recording, transcript and AI notes (#199).
      id: "meet",
      group: "media",
      name: t("Besprechung", "Meeting"),
      keywords: ["meet", "besprechung", "meeting", "protokoll", "minutes", "transkript", "transcript", "aufnahme", "notes", "réunion", "会议"],
      description: t("Aufnehmen, transkribieren und automatisch zusammenfassen", "Record, transcribe and summarise automatically"),
      icon: UsersThree,
      run: () =>
        editor
          ?.chain()
          .focus()
          .insertContent({
            type: "meeting",
            attrs: { meetingId: crypto.randomUUID(), title: "", date: todayLocal(), attendees: JSON.stringify([{ id: userId, name: bindings.names().get(userId) || "" }].filter((a) => a.name)) },
            content: [
              { type: "meetingSummary", content: [{ type: "paragraph" }] },
              { type: "meetingAgenda", content: [{ type: "paragraph" }] },
              { type: "meetingTranscript" },
            ],
          })
          .run(),
    },
    // A video clip (modules/calls/clips.ts): camera, screen or both, up to five minutes.
    {
      id: "clip",
      group: "media",
      name: t("Clip", "Clip"),
      keywords: ["clip", "video", "aufnahme", "kamera", "bildschirm", "screen", "camera", "loom", "record"],
      description: t("Kamera oder Bildschirm aufnehmen, bis fünf Minuten", "Record camera or screen, up to five minutes"),
      icon: VideoCamera,
      run: () => setClipping(true),
    },
    {
      id: "voice",
      group: "media",
      name: t("Sprachnotiz", "Voice note"),
      keywords: ["audio", "aufnahme", "mikrofon", "diktat", "voice", "sprache"],
      description: transcription ? t("Aufnehmen und als Text einfügen", "Record and insert as text") : t("Aufnehmen und als Audio einfügen", "Record and insert as audio"),
      icon: Microphone,
    },
    // A live, read-only embed of another page or one of its sections (#809).
    {
      id: "page-embed",
      group: "advanced",
      name: t("Seite einbetten", "Embed page"),
      keywords: ["einbetten", "embed", "transclusion", "transklusion", "seite", "page", "abschnitt", "section", "![["],
      description: t("Eine andere Seite oder einen Abschnitt live zeigen", "Show another page or a section, live"),
      icon: Quotes,
      run: () => {
        openNextPageEmbed();
        editor?.chain().focus().insertContent({ type: "pageEmbed", attrs: { pageId: "", sectionId: "", heading: "" } }).run();
      },
    },
    {
      id: "synced",
      group: "advanced",
      name: t("Synchronisierter Block", "Synced block"),
      keywords: ["sync", "synced", "synchron", "wiederverwenden"],
      description: t("Inhalt, der auf mehreren Seiten gleich bleibt", "Content that stays the same on several pages"),
      icon: ArrowsClockwise,
      run: async () => {
        try {
          const created = await api<{ id: string }>("/api/command", {
            action: "synced.create",
            pageId,
          });
          insertSynced(created.id);
        } catch (error) {
          actionFailed(error);
        }
      },
    },
    {
      id: "workflow-button",
      group: "advanced",
      name: t("Workflow-Knopf", "Workflow button"),
      keywords: ["workflow", "knopf", "button", "automation", "starten", "run"],
      description: t("Startet einen Workflow mit manuellem Auslöser", "Starts a workflow with a manual trigger"),
      icon: PlayCircle,
      run: () => editor?.chain().focus().insertContent({ type: "workflowButton", attrs: { workflow: "", label: "" } }).run(),
    },
    {
      id: "synced-insert",
      group: "advanced",
      name: t("Synchronisierten Block einfügen", "Insert synced block"),
      keywords: ["sync", "synced", "einfuegen", "kopie"],
      description: t("Einen bestehenden synchronisierten Block zeigen", "Show an existing synced block"),
      icon: ArrowsClockwise,
      run: async () => {
        try {
          const list = await api<{ blocks: { id: string; preview: string; origin: string }[] }>(
            `/api/synced?workspace=${workspaceId}`,
          );
          setSyncedPicker(list.blocks);
        } catch (error) {
          actionFailed(error);
        }
      },
    },
    {
      id: "linked-database",
      group: "database",
      name: t("Verknüpfte Datenbank", "Linked database"),
      keywords: ["datenbank", "db", "database", "linked"],
      description: t("Bestehende Einträge mit eigener Ansicht", "Existing records with a view of their own"),
      icon: TableIcon,
      run: () => {
        setLinkedSearch("");
        setLinkedProblem("");
        setLinkedPicker(true);
      },
    },
    // Columns (2 or 3) side by side; the toolbar's button inserts two.
    {
      id: "columns",
      group: "layout",
      name: t("Spalten", "Columns"),
      keywords: ["spalten", "columns", "cols", "nebeneinander", "side by side"],
      description: t("Inhalte nebeneinander, auf dem Handy untereinander", "Content side by side, stacked on phones"),
      icon: ColumnsIcon,
      run: () => insertColumns(2),
      children: [2, 3].map((count) => ({
        id: `columns-${count}`,
        group: "layout" as const,
        name: count === 2 ? t("2 Spalten", "2 columns") : t("3 Spalten", "3 columns"),
        keywords: ["spalten", "columns", "cols", String(count)],
        description: count === 2 ? t("Zwei Spalten nebeneinander", "Two columns side by side") : t("Drei Spalten nebeneinander", "Three columns side by side"),
        icon: count === 2 ? ColumnsIcon : Kanban,
        run: () => insertColumns(count),
      })),
    },
    {
      id: "tabs",
      group: "layout",
      name: t("Tabs", "Tabs"),
      keywords: ["tabs", "reiter", "registerkarten"],
      description: t("Inhalte in Tabs umschalten", "Switch between content in tabs"),
      icon: TabsIcon,
      run: () => {
        if (!editor) return;
        const tabs = newTabs(editor.schema, [t("Tab 1", "Tab 1"), t("Tab 2", "Tab 2")]);
        if (!editor.chain().focus().insertContent(tabs.toJSON()).run()) return;
        // Writing starts in the first tab.
        const { $from } = editor.state.selection;
        for (let depth = $from.depth; depth > 0; depth--)
          if ($from.node(depth).type.name === "tabs") {
            editor.commands.setTextSelection($from.before(depth) + 3);
            break;
          }
      },
    },
    {
      id: "embed",
      group: "media",
      name: t("Einbetten", "Embed"),
      keywords: ["embed", "youtube", "video", "figma", "loom"],
      description: t("YouTube, Vimeo, Loom, Spotify, Figma oder CodePen", "YouTube, Vimeo, Loom, Spotify, Figma or CodePen"),
      icon: ImageIcon,
      run: () => setEmbed(true),
    },
    {
      id: "cloze",
      group: "advanced",
      name: t("Lücke (Lernkarte)", "Cloze (flashcard)"),
      keywords: ["lücke", "lückentext", "cloze", "lernkarte", "flashcard", "karteikarte"],
      description: t("Markierten Text auf einer Lernkarte abfragen", "Ask for the selected text on a flashcard"),
      icon: Cards,
      run: () => editor?.chain().focus().setCloze().run(),
    },
    {
      id: "spoiler",
      group: "advanced",
      name: t("Spoiler", "Spoiler"),
      keywords: ["verdecken", "versteckt", "hide", "geheim"],
      description: t("Text verdecken, bis jemand darauf klickt", "Hide text until someone clicks it"),
      icon: EyeSlash,
      run: () => editor?.chain().focus().toggleMark("spoiler").run(),
    },
    {
      id: "divider",
      group: "basic",
      shortcut: "---",
      name: t("Trennlinie", "Divider"),
      keywords: ["hr", "divider", "linie", "---"],
      description: t("Inhalte voneinander trennen", "Separate content"),
      icon: Minus,
      run: () => editor?.chain().focus().setHorizontalRule().run(),
    },
    {
      id: "page-break",
      group: "advanced",
      name: t("Seitenumbruch", "Page break"),
      keywords: ["seitenumbruch", "pagebreak", "page break", "umbruch", "newpage", "break", "drucken", "print", "pdf"],
      description: t("Beim Drucken und im PDF auf einer neuen Seite weiter", "Continue on a new page in print and PDF"),
      icon: FileDashed,
      run: () => editor?.chain().focus().setPageBreak().run(),
    },
    // In the iPhone and iPad app: the document scanner; the app adds the
    // PDF with its recognised text at the end of this page.
    ...(editable && nativeScanAvailable()
      ? [
          {
            id: "scan",
            group: "media",
            name: t("Dokument scannen", "Scan document"),
            keywords: ["scan", "scanner", "kamera", "camera", "pdf", "ocr", "beleg", "receipt"],
            description: t("Mit der Kamera, als durchsuchbares PDF", "With the camera, as a searchable PDF"),
            icon: Scan,
            run: () => nativeScan(pageId, rowId),
          } satisfies SlashItem,
        ]
      : []),
    ...pluginCommands
      .filter(({ plugin }) => plugin.kind !== "bundle")
      .map(({ plugin, block, icon }): SlashItem => pluginSlashItem(plugin, block, icon)),
    // Flowlets (#1318): one entry "Flowlet" with the blocks of every Flowlet
    // of the workspace below it.
    ...(flowletCommands.length
      ? [
          {
            id: "flowlet",
            group: "extensions" as const,
            name: "Flowlet",
            keywords: ["flowlet", "flowlets", "custom block", "eigener block", "erweiterung", "extension", ...flowletCommands.map(({ block }) => block.label)],
            description: t("Eigene Blöcke des Arbeitsbereichs", "The workspace's own blocks"),
            icon: PuzzlePiece,
            run: () => {},
            children: flowletCommands.map(({ plugin, block, icon }) => pluginSlashItem(plugin, block, icon)),
          } satisfies SlashItem,
        ]
      : []),
  ];
  const commands = allCommands
    .filter((command) => moduleShownIn(hiddenModules, SLASH_MODULE[command.id]))
    .map((command): SlashItem => "run" in command ? command : { ...command, run: slashActions[command.id] });
  // The sections shown: a second level alone, or recents and groups
  // (filtered by the typed query). Arrow keys move over the flat list.
  const slashParent = slash?.sub ? commands.find((command) => command.id === slash.sub) || null : null;
  const slashSectionList: SlashSection<SlashItem>[] = !slash
    ? []
    : slashParent
      ? [{ group: slashParent.group || "basic", items: slashParent.children || [] }]
      : slashSections(commands, slash.query, slashRecents);
  const slashMatches = slashSectionList.flatMap((section) => section.items);
  // Runs a block command; typed "/…" text is removed first. An entry with a
  // second level opens it instead.
  const pickSlashCommand = (index: number) => {
    const item = slashMatches[Math.min(index, slashMatches.length - 1)],
      menu = slash;
    if (!item || !menu || item.disabled) return;
    if (item.children) {
      setSlash({ ...menu, sub: item.id });
      setSlashActive(0);
      return;
    }
    // The phone's sheet is gone before the text takes the focus again (its
    // focus trap would keep it), still within the tap: iOS opens the
    // keyboard only then.
    if (menu.mode === "button") flushSync(() => setSlash(null));
    else setSlash(null);
    setSlashRecents(rememberSlashCommand(item.id));
    if (menu.mode === "inline" && editor) {
      // The command is an undo step of its own (#464): less than half a
      // second after typing or another change, Yjs merged it with that, and
      // ⌘Z took both back.
      beginUndoStep(editor.state);
      const to = editor.state.selection.from;
      if (to > menu.from)
        editor.chain().focus().deleteRange({ from: menu.from, to }).run();
    } else editor?.commands.focus();
    item.run();
    if (editor) beginUndoStep(editor.state);
  };
  // Back from a second level to the entry that opened it.
  const backInSlashMenu = () => {
    const menu = slash;
    if (!menu?.sub) return;
    const parentIndex = slashSections(commands, menu.query, slashRecents)
      .flatMap((section) => section.items)
      .findIndex((item) => item.id === menu.sub);
    setSlash({ ...menu, sub: null });
    setSlashActive(Math.max(0, parentIndex));
  };
  // A typed query that matches nothing keeps the menu open with "No results"
  // (as Notion does); a space after it ends the "/" word ("und/oder weiter"),
  // as do Escape and Backspace past the "/".
  if (slash?.mode === "inline" && /\s$/.test(slash.query) && !slashMatches.length)
    setSlash(null);
  // One floating menu at a time (modules/editor-kit/floating-menu.ts).
  const slashOpen = !!slash;
  useSubscription(() => {
    if (!slashOpen || !editor || editor.isDestroyed) return () => {};
    const { dom } = editor.view;
    floatingMenuOpened(dom, "slash");
    return onOtherFloatingMenu(dom, "slash", () => setSlash(null));
  }, [slashOpen, editor]);
  // While the page scrolls the menu follows the "/" on its own
  // (modules/editor-kit/ui/slash-menu.tsx, #1189) – the editor does not render again.
  let slashAnchor: { left: number; top: number; bottom: number } | null =
    null;
  if (slash && editor && !editor.isDestroyed)
    try {
      slashAnchor = caretCoordinates(editor, slash.from, tick);
    } catch {
      slashAnchor = null;
    }
  // Saves the note being written: changes it, or adds the marker.
  function saveFootnote(remove = false) {
    if (!editor || !footnote) return;
    const note = footnoteText(footnote.note);
    // A step of its own in the undo history (modules/editor-kit/node-target.ts): saved
    // less than half a second after typing or another change, Yjs merged it
    // with that – ⌘Z after removing a note took the whole text back.
    beginUndoStep(editor.state);
    if (footnote.pos === null) {
      if (note && !remove)
        editor
          .chain()
          .focus()
          .insertContentAt(Math.min(footnote.at, editor.state.doc.content.size), { type: "footnote", attrs: { note } })
          .run();
      setFootnote(null);
      return;
    }
    const current = editor.state.doc.nodeAt(footnote.pos);
    if (current?.type.name !== "footnote" || String(current.attrs.note || "") !== footnote.original) {
      onError(t("Die Fußnote wurde inzwischen geändert. Bitte erneut öffnen.", "The footnote was changed in the meantime. Please open it again."));
      setFootnote(null);
      return;
    }
    const tr = editor.state.tr;
    if (remove || !note) tr.delete(footnote.pos, footnote.pos + current.nodeSize);
    else tr.setNodeMarkup(footnote.pos, undefined, { ...current.attrs, note });
    editor.view.dispatch(tr);
    editor.commands.focus();
    setFootnote(null);
  }
  function openInlineMath() {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    setMath({
      type: "mathInline",
      expression: editor.state.doc.textBetween(from, to, " "),
    });
  }
  function moveBlock(direction: -1 | 1) {
    moveSelectedBlock(editor, direction);
  }
  // Indent / outdent (#302): Tab / ⇧Tab at the selection, for every block
  // it covers that can move (modules/documents/block-indent.ts).
  function shiftText(out: boolean) {
    if (!editor?.isEditable) return;
    editor.commands.focus();
    pressTab(editor.view, out);
  }
  // A new file for an image (#240, its corner toolbar): uploaded like a
  // dropped one, the image keeps its place, width, caption and alignment;
  // markings belonged to the old picture and go.
  async function replaceImage(pos: number, original: File) {
    if (!editor || !original.type.startsWith("image/") || needsConnection()) return;
    try {
      const file = await compressImage(original);
      const form = new FormData();
      form.set("pageId", pageId);
      form.set("file", file);
      const r = await postUpload(form, { headers: idempotencyHeaders() });
      const data = await r.json();
      checkUploadResponse(r, "Image upload failed");
      primePlaceholder(data.url, data.placeholder);
      if (editor.isDestroyed) return;
      const node = editor.state.doc.nodeAt(pos);
      if (node?.type.name !== "image") return;
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: data.url, alt: original.name, original: null, annotations: null, occlusion: null, height: null, crop: null, rotate: null, flip: null }),
      );
    } catch (e) {
      actionFailed(e);
    }
  }
  // The markup window open: the editor lets go of the focus and the native
  // selection. On the iPad a focused editor kept its keyboard and text menu
  // (copy, cut …) over the window, and taps on its tools went there.
  const annotating = !!annotate;
  useLayoutSync(() => {
    if (!annotating || !editor || editor.isDestroyed) return;
    if (editor.view.dom.contains(document.activeElement)) htmlElementOf(document.activeElement)?.blur();
    window.getSelection()?.removeAllRanges();
  }, [annotating, editor]);
  // Marks up the selected image (toolbar button).
  function annotateSelectedImage() {
    if (!editor) return;
    const { selection } = editor.state;
    const node = hasSelectedNode(selection) ? selection.node : null;
    if (node?.type.name !== "image") return;
    setAnnotate({ pos: selection.from, src: node.attrs.src || "", original: node.attrs.original, annotations: node.attrs.annotations });
  }
  // Image occlusion (flashcards): the masks of an image, kept on it as
  // data-occlusion; the picture stays.
  function editOcclusion(pos: number) {
    const node = editor?.state.doc.nodeAt(pos);
    if (node?.type.name !== "image") return;
    setOcclusion({ pos, src: String(node.attrs.src || ""), alt: String(node.attrs.alt || ""), value: node.attrs.occlusion || null });
  }
  function saveOcclusion(target: NonNullable<typeof occlusion>, result: { occlusion: string | null; alt: string }) {
    const current = editor?.state.doc.nodeAt(target.pos);
    if (!editor || current?.type.name !== "image" || current.attrs.src !== target.src) {
      onError(t("Das Bild wurde inzwischen geändert. Bitte erneut öffnen.", "The image was changed in the meantime. Please open it again."));
      return;
    }
    editor.view.dispatch(editor.state.tr.setNodeMarkup(target.pos, undefined, { ...current.attrs, occlusion: result.occlusion, alt: result.alt || current.attrs.alt }));
  }
  // Copies the selected image to the system clipboard (toolbar button; the
  // right-click menu does not exist on a phone).
  async function copySelectedImage() {
    if (!editor) return;
    const { selection } = editor.state;
    const node = hasSelectedNode(selection) ? selection.node : null;
    if (node?.type.name !== "image" || !node.attrs.src) return;
    try {
      const result = await copyImage(node.attrs.src);
      if (result === "copied") showToast({ text: t("Bild kopiert", "Image copied") });
      else if (result === "unsupported") onError(t("Dieses Gerät kann Bilder nicht in die Zwischenablage kopieren.", "This device cannot copy images to the clipboard."));
    } catch (e) {
      actionFailed(e, t("Das Bild konnte nicht kopiert werden.", "The image could not be copied."));
    }
  }
  // Uploads the marked-up image and keeps original and markings on it.
  async function saveAnnotation(target: NonNullable<typeof annotate>, result: AnnotationResult) {
    const current = editor?.state.doc.nodeAt(target.pos);
    if (!editor || current?.type.name !== "image" || current.attrs.src !== target.src)
      throw new Error(t("Das Bild wurde inzwischen geändert. Bitte erneut öffnen.", "The image was changed in the meantime. Please open it again."));
    requireConnection();
    const form = new FormData();
    form.set("pageId", pageId);
    form.set("file", new File([result.blob], `${(current.attrs.alt || "bild").replace(/\.[a-z0-9]+$/i, "")}-markiert.${result.blob.type === "image/png" ? "png" : "jpg"}`, { type: result.blob.type }));
    const response = await postUpload(form, { headers: idempotencyHeaders() });
    const data = await response.json();
    if (!response.ok) throw new Error(t("Die Anmerkungen konnten nicht gespeichert werden.", "The annotations could not be saved."));
    primePlaceholder(data.url, data.placeholder);
    // Without markings the original comes back.
    const attrs = result.shapes
      ? { ...current.attrs, src: data.url, original: result.original, annotations: result.shapes }
      : { ...current.attrs, src: result.original, original: null, annotations: null };
    editor.view.dispatch(editor.state.tr.setNodeMarkup(target.pos, undefined, attrs));
  }
  const documentEmpty = useEditorState({ editor, selector: ({ editor: current }) => !!current && current.isEmpty });
  const activeFormats = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: !!current?.isActive("bold"),
      bulletList: !!current?.isActive("bulletList"),
      cloze: !!current?.isActive("cloze"),
      highlight: !!current?.isActive("highlight"),
      image: !!current?.isActive("image"),
      italic: !!current?.isActive("italic"),
      orderedList: !!current?.isActive("orderedList"),
      spoiler: !!current?.isActive("spoiler"),
      strike: !!current?.isActive("strike"),
      subscript: !!current?.isActive("subscript"),
      superscript: !!current?.isActive("superscript"),
      taskItem: !!current?.isActive("taskItem"),
      taskList: !!current?.isActive("taskList"),
      underline: !!current?.isActive("underline"),
    }),
  });
  // What the phone's short bar is for right now (modules/shared/toolbar-layout.ts).
  const phoneContext = useEditorState({
    editor,
    selector: ({ editor: current }): PhoneToolbarContext => {
      if (!current) return "text";
      const { selection } = current.state;
      if (current.isActive("image") || current.isActive("media")) return "media";
      if (!selection.empty && selection instanceof TextSelection) return "selection";
      return ["taskItem", "listItem"].some((name) => current.isActive(name)) ? "list" : "text";
    },
  });
  // The toolbar follows the selection for the width of videos and embeds.
  const selectedMediaWidth = useEditorState({
    editor,
    selector: ({ editor: current }) =>
      current?.isActive("media")
        ? Number(current.getAttributes("media").width || 100)
        : null,
  });
  // Inline code at the selection (#465): pressed on code, off in a code
  // block (it takes no marks) – followed per selection, as the toolbar does
  // not re-render on every transaction.
  const inlineCode = useEditorState({
    editor,
    selector: ({ editor: current }) => (current?.isActive("codeBlock") ? "block" : current?.isActive("code") ? "on" : "off"),
  });
  // Whether the toolbar's indent and outdent would move anything at the
  // selection (only worked out while the toolbar shows them). They are
  // always shown (#785): in a list they nest the item, elsewhere they indent
  // the block, as Tab / ⇧Tab – greyed out where the keys would do nothing.
  const shiftShown = !layout.hidden.includes("indent") || !layout.hidden.includes("outdent");
  const shiftable = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      if (!shiftShown || !current?.isEditable) return "";
      return `${canShiftText(current.state, false) ? "i" : ""}${canShiftText(current.state, true) ? "o" : ""}`;
    },
  });
  const { headings, groups } = useDocumentIndex(editor?.state.doc, embedded);
  // "Type to search …" after a "/" with nothing typed yet.
  const slashHintAt = slash && slash.mode === "inline" && !slash.bare && !slash.query ? slash.from : null;
  const shownSlashHint = useRef<number | null>(null);
  useLayoutSync(() => {
    if (!editor || editor.isDestroyed || shownSlashHint.current === slashHintAt) return;
    shownSlashHint.current = slashHintAt;
    showSlashHint(editor.view, slashHintAt);
  }, [editor, slashHintAt]);
  // The mention dialog's day of the journal (modules/documents/ui/mention-picker.tsx).
  async function insertDayLink(date: string) {
    try {
      const link = await linkJournalDay(workspaceId, pageId, date);
      editor
        ?.chain()
        .focus()
        .insertContent(pageChipContent(`/#page=${link.dayId}`, link.title))
        .run();
      setReferences(false);
      setReferenceQuery("");
    } catch (e) {
      actionFailed(e);
    }
  }
  // The link dialog works on the selection grown to the whole link it
  // touches: text and address prefilled (#530).
  const openLinkDialog = () => {
    if (!editor || editor.isDestroyed) return;
    const target = linkTarget(editor.state);
    setLinkEdit(target);
    setLinkText(target.text);
    setLinkUrl(target.href || String(editor.getAttributes("link").href || ""));
    // Under the end of the selection (Notion's link popover).
    const size = editor.state.doc.content.size;
    try {
      const start = editor.view.coordsAtPos(Math.min(target.from, size));
      const end = editor.view.coordsAtPos(Math.min(target.to, size));
      setLinkAnchor({ left: start.left, top: Math.min(start.top, end.top), bottom: Math.max(start.bottom, end.bottom) });
    } catch {
      // A position that no longer draws: under the editor's top edge.
      const box = editor.view.dom.getBoundingClientRect();
      setLinkAnchor({ left: box.left, top: box.top, bottom: box.top });
    }
    setLink(true);
  };
  const closeLinkPopover = useCallback(() => {
    setLink(false);
    if (editor && !editor.isDestroyed && !editor.isFocused) editor.commands.focus();
  }, [editor]);
  // The mention dialog's hits in the order they are shown; mouse and
  // keyboard pick through the same list.
  const referenceBlockHits = useBlockReferences(workspaceId, references ? referenceQuery : "", pageId);
  const referenceBlocks = [
    ...ownHeadingReferences(rowId ? [] : headings, referenceQuery, pageId, host?.title || ""),
    ...referenceBlockHits,
  ];
  const pickBlock = async (hit: BlockHit) => {
    try {
      let blockId = hit.blockId;
      // This page's heading: its id here (a new one if needed).
      if (hit.pos !== undefined) blockId = (await blockIdAt(hit.pos))?.id || null;
      else if (!blockId) {
        const result = await api<{ blockId: string | null }>("/api/command", {
          action: "block.ids",
          pageId: hit.pageId,
          index: hit.index,
          text: hit.text,
        });
        blockId = result.blockId;
      }
      if (!blockId) return onError(t("Dieser Block lässt sich nicht verlinken.", "This block cannot be linked."));
      editor
        ?.chain()
        .focus()
        .insertContent(pageChipContent(blockLinkHref({ pageId: hit.pageId, blockId }), blockLinkLabel(hit.pageTitle || t("Ohne Titel", "Untitled"), hit.text)))
        .run();
      setReferences(false);
      setReferenceQuery("");
    } catch (e) {
      actionFailed(e, t("Der Link konnte nicht eingefügt werden.", "The link could not be inserted."));
    }
  };
  // A hit of the mention dialog goes into the text as a page chip, a person
  // as a mention.
  const pickReference = (choice: MentionChoice) => {
    if (choice.kind === "day") {
      runAction(insertDayLink(choice.date));
      return;
    }
    // A date (#983): the chip and a space after it.
    if (choice.kind === "date") {
      editor
        ?.chain()
        .focus()
        .insertContent([{ type: DATE_CHIP, attrs: choice.value }, { type: "text", text: " " }])
        .run();
      setReferences(false);
      setReferenceQuery("");
      return;
    }
    // A file of the media library (#947): linked to this page (media.use),
    // then its name as a link to the file.
    if (choice.kind === "file") {
      const chosen = choice.file;
      setReferences(false);
      setReferenceQuery("");
      api<{ url: string; name: string }>("/api/command", { action: "media.use", fileId: chosen.id, pageId })
        .then((file) =>
          editor
            ?.chain()
            .focus()
            .insertContent([{ type: "text", text: file.name, marks: [{ type: "link", attrs: { href: file.url } }] }, { type: "text", text: " " }])
            .run(),
        )
        .catch((e) => actionFailed(e, t("Die Datei konnte nicht eingefügt werden.", "The file could not be inserted.")));
      return;
    }
    // A person picked with "@" in a task's line (#998): the task is given
    // to them – an avatar next to its date, no name in its text.
    const task = choice.kind === "person" && referenceTask && editor ? taskLineAt(editor.state) : null;
    if (task && editor && choice.kind === "person") {
      const { pos, node } = task;
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, assignees: withTaskAssignee(node.attrs.assignees, { id: choice.member.id, name: choice.member.name }) }));
      editor.commands.focus();
      setReferences(false);
      setReferenceQuery("");
      return;
    }
    const chain = editor?.chain().focus();
    const display = referenceAsCard ? "card" : "chip";
    if (choice.kind === "page") chain?.insertContent(pageChipContent(`/#page=${choice.page.id}`, choice.title, display));
    else if (choice.kind === "record")
      chain?.insertContent(pageChipContent(`/${pageLocationHash({ pageId: choice.record.id, rowId: choice.record.rowId })}`, choice.title, display));
    else chain?.insertContent({ type: "mention", attrs: { userId: choice.member.id, label: choice.member.name } });
    chain?.run();
    setReferences(false);
    setReferenceQuery("");
  };
  const referenceBlockItems = referenceBlocks.map((hit) => ({ key: blockReferenceKey(hit), pick: () => runAction(pickBlock(hit)) }));
  const blocksLabelId = useId();
  // Opened by "@" and left without a hit: the "@" and what was searched
  // are typed into the text, as without the dialog.
  const dateChipOpen = !!dateChip;
  useSubscription(() => {
    if (!editor || !dateChipOpen) return () => {};
    // Mapped from its left side: changing the chip (setNodeMarkup) replaces
    // the node, which counts as deleted from the right side and would close
    // the dialog after every change. A chip that is really gone leaves
    // something else at the position, so the node's type decides.
    const follow = ({ transaction }: { transaction: { mapping: { mapResult: (pos: number, assoc?: number) => { pos: number; deleted: boolean } } } }) => {
      const mapped = transaction.mapping.mapResult(dateChipPos.current, -1);
      const node = editor.state.doc.nodeAt(mapped.pos);
      const value = node?.type.name === DATE_CHIP ? chipValue(node) : null;
      dateChipPos.current = value ? mapped.pos : -1;
      setDateChip(value ? { pos: mapped.pos, value } : null);
    };
    editor.on("transaction", follow);
    return () => {
      editor.off("transaction", follow);
    };
  }, [editor, dateChipOpen]);
  const changeDateChip = (value: DateChipValue) => {
    const pos = dateChipPos.current;
    const node = pos >= 0 ? editor?.state.doc.nodeAt(pos) : null;
    if (!editor || node?.type.name !== DATE_CHIP) return;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...value }));
  };
  const removeDateChip = () => {
    const pos = dateChipPos.current;
    const node = pos >= 0 ? editor?.state.doc.nodeAt(pos) : null;
    setDateChip(null);
    if (!editor || node?.type.name !== DATE_CHIP) return;
    editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize));
  };
  // "Journal-Tag öffnen": the day's entry (today's is created when missing).
  const openDateChipDay = (date: string) => {
    setDateChip(null);
    linkJournalDay(workspaceId, pageId, date)
      .then((link) => {
        window.location.hash = `page=${link.dayId}`;
      })
      .catch((e) => actionFailed(e, t("Der Journal-Tag konnte nicht geöffnet werden.", "The journal day could not be opened.")));
  };
  const typeReferenceAt = () => {
    referenceByAt.current = false;
    editor?.chain().focus().insertContent({ type: "text", text: `@${referenceQuery}` }).run();
    setReferences(false);
    setReferenceQuery("");
  };
  // A pasted block link: "Page › start of the block" as a page link. The
  // server answers only with what this person may read.
  const pasteLink = async (target: BlockTarget) => {
    if (!editor) return;
    const href = blockLinkHref(target);
    const { from, to, empty } = editor.state.selection;
    if (!empty) {
      editor.chain().focus().setTextSelection({ from, to }).setLink({ href }).run();
      return;
    }
    let label = "";
    const here = target.pageId === pageId && (target.rowId || "") === (rowId || "");
    try {
      const preview = await api<{ workspaceId: string; title: string; text: string; found: boolean }>(
        `/api/pages/${target.pageId}/blocks/${encodeURIComponent(target.blockId)}${target.rowId ? `?row=${target.rowId}` : ""}`,
      );
      // Another workspace: a plain link with the address.
      if (preview.workspaceId && workspaceId && preview.workspaceId !== workspaceId) label = "";
      else {
        const local = here ? linkableBlocks(editor.state.doc).find((b) => b.node.attrs.blockId === target.blockId) : undefined;
        const title = preview.title || pages.find((p) => p.id === target.pageId)?.title || "";
        label = blockLinkLabel(title || t("Ohne Titel", "Untitled"), local ? blockText(local.node) : preview.text);
      }
    } catch {
      label = t("Verlinkter Block", "Linked block");
    }
    if (editor.isDestroyed) return;
    const at = Math.min(editor.state.selection.empty ? editor.state.selection.from : from, editor.state.doc.content.size);
    if (!label) {
      const url = `${location.origin}${href}`;
      editor.chain().focus().insertContentAt(at, { type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).run();
      return;
    }
    editor.chain().focus().insertContentAt(at, pageChipContent(href, label)).run();
  };
  useImperativeHandle(editorInput, () => ({
    aiVisible: aiWrite !== "hidden",
    requestAi,
    handleDropped,
    insertClip,
    pasteLink,
    slashMatches,
    pickSlashCommand,
    backInSlashMenu,
  }));
  return (
    <div
      ref={embedded ? undefined : outline.anchorRef}
      className={`editor-wrapper${embedded ? " embedded" : ""}${!embedded && outline.docked ? " with-outline" : ""}${!embedded && commentMargin ? " with-comment-margin" : ""}${rowId && focusInside ? " focus-inside" : ""}${touchPhone && writing ? " writing" : ""}`}
      onPointerDownCapture={editable && !embedded && !touchPhone ? noteInteraction : undefined}
      onFocusCapture={editable && !embedded && !touchPhone ? noteInteraction : undefined}
      onKeyDownCapture={editable && !embedded && !touchPhone && toolbarResting ? noteInteraction : undefined}
      onFocus={
        rowId || touchPhone
          ? (event) => {
              if (rowId) setFocusInside(true);
              if (touchPhone) followWriting(event);
            }
          : undefined
      }
      onBlur={
        rowId || touchPhone
          ? (event) => {
              if (touchPhone) followWriting(event);
              if (rowId && !event.currentTarget.contains(event.relatedTarget)) setFocusInside(false);
            }
          : undefined
      }
    >
      <div ref={surfaceRef} className={`document-writing-surface${suggesting && editable ? " suggesting" : ""}`}>
        {editable && !embedded && !source && toolbarShown && (
          <div
            // An opened record's toolbar docks at the bottom edge on a
            // phone like a document's (app/globals.css, #648).
            className={`editor-toolbar${rowId && !toolbarInPlace ? " record-toolbar" : ""}${toolbarResting && !touchPhone ? " editor-toolbar-resting" : ""}`}
            role="toolbar"
            aria-label={t("Textformatierung", "Text formatting")}
            // Buttons keep the caret and selection in the text; fields and
            // pickers still take focus.
            onMouseDown={(event) => {
              if (elementOf(event.target)?.closest("button"))
                event.preventDefault();
            }}
          >
            {/* The buttons in the person's order, hidden ones left out,
                dividers between groups (#292, modules/shared/toolbar-layout.ts).
                Some apply only to what is selected. */}
            {(() => {
              // A new block below the current one (#261), not the current
              // one turned into another ("Turn into" in the block menu
              // does that); an empty paragraph is itself the place.
              const placeNewBlock = () => {
                if (!editor) return;
                const block = blockForInsert(editor.state);
                const placed = block && editor.isEditable ? emptyBlockNear(editor.state, block) : null;
                if (placed) editor.view.dispatch(placed.tr.setSelection(TextSelection.create(placed.tr.doc, placed.caret)).scrollIntoView());
              };
              const openSlash = (event?: { nativeEvent?: Event }, sub?: string) => {
                if (!editor) return;
                const pointer = event?.nativeEvent instanceof PointerEvent ? event.nativeEvent : undefined;
                setSlash({
                  from: editor.state.selection.from,
                  mode: "button",
                  query: "",
                  touch: pointer?.pointerType === "touch",
                  sub: sub ?? null,
                });
                setSlashActive(0);
              };
              const addBlockHere = (event?: { nativeEvent?: Event }) => {
                if (!editor) return;
                placeNewBlock();
                openSlash(event);
              };
              // A block of the "/" menu as a button of its own (#292): a
              // click does what choosing it in the menu of "+" does – the
              // block goes below the current one (mentions, fractions,
              // footnotes and citations stay at the caret, they belong in
              // the sentence; text, headings and quote turn the current
              // block, as "Aa" does); an entry with a second level (the
              // callout kinds) opens that level there.
              const commandOf = (block: ToolbarBlock) => commands.find((command) => command.id === slashIdOf(block));
              const insertBlock = (block: ToolbarBlock, event?: { nativeEvent?: Event }) => {
                const command = commandOf(block);
                if (!editor || !command || command.disabled) return;
                if (!BLOCKS_AT_CARET.has(block) && !BLOCKS_IN_PLACE.has(block)) placeNewBlock();
                if (command.children) return openSlash(event, command.id);
                setSlashRecents(rememberSlashCommand(command.id));
                editor.commands.focus();
                command.run();
              };
              const blockButton = (block: ToolbarBlock) => {
                const command = commandOf(block);
                if (!command) return null;
                const Icon = command.icon;
                return (
                  <button
                    title={command.disabled ? `${command.name} – ${command.description}` : command.name}
                    aria-label={command.name}
                    aria-haspopup={command.children ? "dialog" : undefined}
                    disabled={command.disabled}
                    data-block={slashIdOf(block)}
                    onClick={(event) => insertBlock(block, event)}
                  >
                    <Icon />
                  </button>
                );
              };
              const rememberSelection = () => {
                // The menu takes focus; colours apply to the remembered text.
                if (!editor) return;
                const { from, to } = editor.state.selection;
                colorSelection.current = { from, to };
              };
              const colourItems = () => (
                <>
                  <div className="color-menu-label [font-size:var(--text-fixed-sm)] text-secondary-text m-[theme(--spacing-fixed-4)_theme(--spacing-fixed-2)]">{t("Textfarbe", "Text colour")}</div>
                  <div className="color-swatches display-grid grid-cols-[repeat(9,_theme(--spacing-fixed-26))] gap-fixed-5 mb-fixed-8">
                    {textColors.map(([id, color]) => (
                      <Dropdown.Item
                        key={color}
                        className="color-swatch"
                        aria-label={t(`Textfarbe ${colorNames[id]}`, `Text colour ${colorNames[id]}`)}
                        title={colorNames[id]}
                        style={{ color }}
                        onSelect={() => colorChain()?.setTextColor(color).run()}
                      >
                        A
                      </Dropdown.Item>
                    ))}
                  </div>
                  <div className="color-menu-label [font-size:var(--text-fixed-sm)] text-secondary-text m-[theme(--spacing-fixed-4)_theme(--spacing-fixed-2)]">{t("Hintergrund", "Background")}</div>
                  <div className="color-swatches display-grid grid-cols-[repeat(9,_theme(--spacing-fixed-26))] gap-fixed-5 mb-fixed-8">
                    {highlightColors.map(([id, color]) => (
                      <Dropdown.Item
                        key={color}
                        className="color-swatch"
                        aria-label={t(`Hintergrund ${colorNames[id]}`, `Background ${colorNames[id]}`)}
                        title={colorNames[id]}
                        style={{ background: color }}
                        onSelect={() =>
                          editor?.chain().focus().setHighlight({ color }).run()
                        }
                      >
                        A
                      </Dropdown.Item>
                    ))}
                  </div>
                  <Dropdown.Item
                    className="dropdown-item"
                    onSelect={() =>
                      colorChain()?.unsetTextColor().unsetHighlight().run()
                    }
                  >
                    {t("Farben entfernen", "Remove colours")}
                  </Dropdown.Item>
                </>
              );
              const buttons = {
                undo: () => (
                  <button
                    title={t("Rückgängig", "Undo")}
                    onClick={() => editor?.chain().focus().undo().run()}
                  >
                    <ArrowUUpLeft />
                  </button>
                ),
                redo: () => (
                  <button
                    title={t("Wiederholen", "Redo")}
                    onClick={() => editor?.chain().focus().redo().run()}
                  >
                    <ArrowUUpRight />
                  </button>
                ),
                imageTools: () => (
                  <>
                    <button
                      title={t("Bild markieren (Doppelklick)", "Mark up image (double-click)")}
                      aria-label={t("Bild markieren", "Mark up image")}
                      onClick={annotateSelectedImage}
                    >
                      <PencilSimpleLine />
                    </button>
                    <button
                      title={t("Bild kopieren", "Copy image")}
                      aria-label={t("Bild kopieren", "Copy image")}
                      onClick={() => runAction(copySelectedImage())}
                    >
                      <CopySimple />
                    </button>
                  </>
                ),
                bold: () => (
                  <button
                    title={t("Fett", "Bold")}
                    className={activeFormats?.bold ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleBold().run()}
                  >
                    <TextB />
                  </button>
                ),
                italic: () => (
                  <button
                    title={t("Kursiv", "Italic")}
                    onClick={() => editor?.chain().focus().toggleItalic().run()}
                  >
                    <TextItalic />
                  </button>
                ),
                underline: () => (
                  <button
                    title={t("Unterstrichen", "Underline")}
                    onClick={() => editor?.chain().focus().toggleUnderline().run()}
                  >
                    <TextUnderline />
                  </button>
                ),
                strike: () => (
                  <button
                    title={t("Durchgestrichen", "Strikethrough")}
                    onClick={() => editor?.chain().focus().toggleStrike().run()}
                  >
                    <TextStrikethrough />
                  </button>
                ),
                // Inline code (#465, ⌘E): on a phone this toolbar is the
                // only way to it. A code block takes no marks, so there it
                // is off.
                code: () => (
                  <button
                    title={t("Inline-Code", "Inline code") + keyHints.suffix("Mod+E")}
                    aria-label={t("Inline-Code", "Inline code")}
                    aria-pressed={inlineCode === "on"}
                    className={inlineCode === "on" ? "active" : ""}
                    disabled={inlineCode === "block"}
                    onClick={() => editor?.chain().focus().toggleCode().run()}
                  >
                    <CodeSimple />
                  </button>
                ),
                highlight: () => (
                  <button
                    title={t("Markieren", "Highlight")}
                    onClick={() => editor?.chain().focus().toggleHighlight().run()}
                  >
                    <Highlighter />
                  </button>
                ),
                // Comment on the selection or the current block (#200): on a
                // phone this toolbar, docked on the keyboard, is where it is
                // reachable while selecting shows no text menu.
                comment: () => (
                  <button
                    title={t("Kommentieren", "Comment") + keyHints.suffix("Mod+Alt+M")}
                    aria-label={t("Kommentieren", "Comment")}
                    onClick={() => editor?.view.dom.dispatchEvent(new CustomEvent("comment-create"))}
                  >
                    <ChatCircle />
                  </button>
                ),
                // A finger opens it with a tap, a swipe scrolls the bar (#784).
                color: () => (
                  <ToolbarDropdown
                    onOpen={rememberSelection}
                    trigger={
                      <button type="button" className="toolbar-menu-button" title={t("Farbe", "Colour")} aria-label={t("Text- und Hintergrundfarbe", "Text and background colour")}>
                        <Palette />
                        <CaretDown className="toolbar-menu-caret" weight="bold" aria-hidden />
                      </button>
                    }
                  >
                    <Dropdown.Portal>
                      <MenuContent collisionPadding={safeCollisionPadding()}
                        className="dropdown color-menu"
                        sideOffset={6}
                        onCloseAutoFocus={(event) => event.preventDefault()}
                      >
                        {colourItems()}
                      </MenuContent>
                    </Dropdown.Portal>
                  </ToolbarDropdown>
                ),
                mediaWidth: () => (
                  <Select
                    aria-label={t("Medienbreite", "Media width")}
                    title={t("Breite des Videos oder der Einbettung", "Width of the video or embed")}
                    value={String(selectedMediaWidth)}
                    onChange={(e) => editor?.chain().focus().updateAttributes("media", { width: Number(e.target.value) }).run()}
                  >
                    {MEDIA_WIDTHS.map((w) => (
                      <option key={w} value={w}>
                        {w} %
                      </option>
                    ))}
                  </Select>
                ),
                superscript: () => (
                  <button
                    title={t("Hochgestellt", "Superscript")}
                    className={activeFormats?.superscript ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleSuperscript().run()}
                  >
                    <TextSuperscript />
                  </button>
                ),
                subscript: () => (
                  <button
                    title={t("Tiefgestellt", "Subscript")}
                    className={activeFormats?.subscript ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleSubscript().run()}
                  >
                    <TextSubscript />
                  </button>
                ),
                spoiler: () => (
                  <button
                    title={t("Verdecken (Spoiler)", "Hide (spoiler)") + (keyHints.keys("Mod+Alt+H") && ` · ${keyHints.keys("Mod+Alt+H")}`)}
                    aria-pressed={!!activeFormats?.spoiler}
                    className={activeFormats?.spoiler ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleMark("spoiler").run()}
                  >
                    <EyeSlash />
                  </button>
                ),
                // Flashcards (modules/document-model/cloze-mark.ts): the selection as a gap with
                // a new number, or the gap at the cursor removed.
                cloze: () => (
                  <button
                    title={t("Lücke (Lernkarte)", "Cloze (flashcard)") + (keyHints.keys("Mod+Alt+G") && ` · ${keyHints.keys("Mod+Alt+G")}`)}
                    aria-pressed={!!activeFormats?.cloze}
                    className={activeFormats?.cloze ? "active" : ""}
                    onClick={() => (editor?.isActive("cloze") ? editor.chain().focus().unsetCloze().run() : editor?.chain().focus().setCloze().run())}
                  >
                    <Cards />
                  </button>
                ),
                suggest: () => (
                  <button
                    title={suggesting ? t("Vorschlagen beenden – wieder direkt bearbeiten", "Stop suggesting – edit directly again") : t("Vorschlagen: Änderungen als Vorschläge markieren", "Suggest: mark changes as suggestions")}
                    aria-label={t("Vorschlagen", "Suggest")}
                    aria-pressed={suggesting}
                    className={`suggest-toggle items-center gap-fixed-5${suggesting ? " active" : ""}`}
                    onClick={() => setSuggesting(!suggesting)}
                  >
                    <PencilLine />
                    {suggesting && <span>{t("Vorschlagen", "Suggest")}</span>}
                  </button>
                ),
                authors: () => (
                  <button
                    title={authorsOn ? t("Autoren ausblenden", "Hide authors") : t("Autoren anzeigen: Text nach Person einfärben", "Show authors: colour the text by person")}
                    aria-label={t("Autoren anzeigen", "Show authors")}
                    aria-pressed={authorsOn}
                    className={authorsOn ? "active" : ""}
                    onClick={() => setAuthorsOn(!authorsOn)}
                  >
                    <UsersThree />
                  </button>
                ),
                link: () => (
                  <button
                    title="Link"
                    onClick={() => {
                      openLinkDialog();
                    }}
                  >
                    <LinkIcon />
                  </button>
                ),
                // Text, H1–H4 and the alignment as small menus (#278).
                heading: () => <HeadingMenu editor={editor} />,
                // The lists as one small menu (#785).
                list: () => <ListMenu editor={editor} />,
                bulletList: () => (
                  <button
                    title={t("Aufzählung", "Bulleted list")}
                    className={activeFormats?.bulletList ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleBulletList().run()}
                  >
                    <ListBullets />
                  </button>
                ),
                orderedList: () => (
                  <button
                    title={t("Nummerierte Liste", "Numbered list")}
                    className={activeFormats?.orderedList ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleOrderedList().run()}
                  >
                    <ListNumbers />
                  </button>
                ),
                taskList: () => (
                  <button
                    title={t("Aufgabenliste", "Task list")}
                    onClick={() => editor?.chain().focus().toggleTaskList().run()}
                  >
                    <CheckSquare />
                  </button>
                ),
                taskDue: () => (
                  <button
                    title={t("Fälligkeit setzen", "Set due date")}
                    aria-label={t("Fälligkeit setzen", "Set due date")}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => editor && pickTaskDue(editor.view, e.currentTarget)}
                  >
                    <CalendarBlank />
                  </button>
                ),
                align: () => <AlignMenu editor={editor} />,
                blockUp: () => (
                  <button title={t("Block nach oben", "Move block up")} onClick={() => moveBlock(-1)}>
                    ↑
                  </button>
                ),
                blockDown: () => (
                  <button title={t("Block nach unten", "Move block down")} onClick={() => moveBlock(1)}>
                    ↓
                  </button>
                ),
                indent: () => (
                  <button
                    title={t("Einrücken", "Indent") + keyHints.suffix("Tab")}
                    aria-label={t("Einrücken", "Indent")}
                    aria-keyshortcuts="Tab"
                    disabled={!shiftable?.includes("i")}
                    onClick={() => shiftText(false)}
                  >
                    <TextIndent />
                  </button>
                ),
                outdent: () => (
                  <button
                    title={t("Ausrücken", "Outdent") + keyHints.suffix("Shift+Tab")}
                    aria-label={t("Ausrücken", "Outdent")}
                    aria-keyshortcuts="Shift+Tab"
                    disabled={!shiftable?.includes("o")}
                    onClick={() => shiftText(true)}
                  >
                    <TextOutdent />
                  </button>
                ),
                outline: () => (
                  <button
                    title={t("Inhaltsverzeichnis", "Table of contents")}
                    data-outline-toggle
                    onClick={outline.toggle}
                  >
                    <TreeView />
                  </button>
                ),
                inlineMath: () => (
                  <button title={t("Inline-Formel", "Inline formula")} onClick={openInlineMath}>
                    <FunctionIcon />
                  </button>
                ),
                addBlock: () => (
                  <button title={t("Block hinzufügen", "Add block")} onClick={addBlockHere}>
                    <Plus />
                  </button>
                ),
              } satisfies Record<ToolbarButton, () => ReactNode>;
              const applies = (item: ToolbarItem) =>
                isToolbarBlock(item)
                  ? !!commandOf(item)
                  : item === "imageTools"
                  ? !!activeFormats?.image
                  : item === "mediaWidth"
                    ? !!editor && selectedMediaWidth !== null
                    : item === "taskDue"
                      ? !!activeFormats?.taskItem
                      : item === "cloze"
                        ? !hiddenModules.includes("flashcards")
                        : item === "comment"
                          ? commentsShown
                          : true;
              // A group: one button opening a menu of its buttons.
              const chain = () => editor?.chain().focus();
              const grouped = {
                undo: { label: t("Rückgängig", "Undo"), icon: <ArrowUUpLeft />, run: () => chain()?.undo().run() },
                redo: { label: t("Wiederholen", "Redo"), icon: <ArrowUUpRight />, run: () => chain()?.redo().run() },
                bold: { label: t("Fett", "Bold"), icon: <TextB />, run: () => chain()?.toggleBold().run(), active: !!activeFormats?.bold },
                italic: { label: t("Kursiv", "Italic"), icon: <TextItalic />, run: () => chain()?.toggleItalic().run(), active: !!activeFormats?.italic },
                underline: { label: t("Unterstrichen", "Underline"), icon: <TextUnderline />, run: () => chain()?.toggleUnderline().run(), active: !!activeFormats?.underline },
                strike: { label: t("Durchgestrichen", "Strikethrough"), icon: <TextStrikethrough />, run: () => chain()?.toggleStrike().run(), active: !!activeFormats?.strike },
                code: { label: t("Inline-Code", "Inline code"), icon: <CodeSimple />, run: () => chain()?.toggleCode().run(), active: inlineCode === "on", disabled: inlineCode === "block" },
                highlight: { label: t("Markieren", "Highlight"), icon: <Highlighter />, run: () => chain()?.toggleHighlight().run(), active: !!activeFormats?.highlight },
                comment: { label: t("Kommentieren", "Comment"), icon: <ChatCircle />, run: () => editor?.view.dom.dispatchEvent(new CustomEvent("comment-create")) },
                superscript: { label: t("Hochgestellt", "Superscript"), icon: <TextSuperscript />, run: () => chain()?.toggleSuperscript().run(), active: !!activeFormats?.superscript },
                subscript: { label: t("Tiefgestellt", "Subscript"), icon: <TextSubscript />, run: () => chain()?.toggleSubscript().run(), active: !!activeFormats?.subscript },
                spoiler: { label: t("Verdecken (Spoiler)", "Hide (spoiler)"), icon: <EyeSlash />, run: () => chain()?.toggleMark("spoiler").run(), active: !!activeFormats?.spoiler },
                cloze: { label: t("Lücke (Lernkarte)", "Cloze (flashcard)"), icon: <Cards />, run: () => (editor?.isActive("cloze") ? chain()?.unsetCloze().run() : chain()?.setCloze().run()), active: !!activeFormats?.cloze },
                suggest: { label: t("Vorschlagen", "Suggest"), icon: <PencilLine />, run: () => setSuggesting(!suggesting), active: suggesting },
                authors: { label: t("Autoren anzeigen", "Show authors"), icon: <UsersThree />, run: () => setAuthorsOn(!authorsOn), active: authorsOn },
                link: {
                  label: "Link",
                  icon: <LinkIcon />,
                  run: () => {
                    openLinkDialog();
                  },
                },
                bulletList: { label: t("Aufzählung", "Bulleted list"), icon: <ListBullets />, run: () => chain()?.toggleBulletList().run(), active: !!activeFormats?.bulletList },
                orderedList: { label: t("Nummerierte Liste", "Numbered list"), icon: <ListNumbers />, run: () => chain()?.toggleOrderedList().run(), active: !!activeFormats?.orderedList },
                taskList: { label: t("Aufgabenliste", "Task list"), icon: <CheckSquare />, run: () => chain()?.toggleTaskList().run(), active: !!activeFormats?.taskList },
                blockUp: { label: t("Block nach oben", "Move block up"), icon: <span aria-hidden>↑</span>, run: () => moveBlock(-1) },
                blockDown: { label: t("Block nach unten", "Move block down"), icon: <span aria-hidden>↓</span>, run: () => moveBlock(1) },
                indent: { label: t("Einrücken", "Indent"), icon: <TextIndent />, run: () => shiftText(false), disabled: !shiftable?.includes("i") },
                outdent: { label: t("Ausrücken", "Outdent"), icon: <TextOutdent />, run: () => shiftText(true), disabled: !shiftable?.includes("o") },
                inlineMath: { label: t("Inline-Formel", "Inline formula"), icon: <FunctionIcon />, run: openInlineMath },
                addBlock: { label: t("Block hinzufügen", "Add block"), icon: <Plus />, run: addBlockHere },
              } satisfies Record<GroupableButton, Omit<ToolbarGroupEntry, "key">>;
              const groupedOf = (item: GroupableItem): Omit<ToolbarGroupEntry, "key"> => {
                if (!isToolbarBlock(item)) return grouped[item];
                const command = commandOf(item);
                const Icon = command?.icon ?? Plus;
                return { label: command?.name ?? "", icon: <Icon />, run: () => insertBlock(item), disabled: !!command?.disabled };
              };
              // On a phone about eight buttons for what one is doing, the
              // rest behind "Mehr" (modules/shared/toolbar-layout.ts).
              const compact = touchPhone ? phoneToolbar(layout, phoneContext ?? "text", applies) : null;
              if (compact) {
                // What brings a row of its own in "Mehr" (styles, lists,
                // alignment, colours), and the rest as entries.
                const ownNode = (item: ToolbarButton): ReactNode => {
                  if (item === "heading") return <HeadingMenu editor={editor} row />;
                  if (item === "list") return <ListMenu editor={editor} row />;
                  if (item === "align") return <AlignMenu editor={editor} row />;
                  if (item === "color") return colourItems();
                  return null;
                };
                const singleEntry = (item: ToolbarButton): Omit<ToolbarGroupEntry, "key"> | null => {
                  if (item === "outline") return { label: t("Inhaltsverzeichnis", "Table of contents"), icon: <TreeView />, run: () => outline.toggle() };
                  if (item === "taskDue")
                    return {
                      label: t("Fälligkeit setzen", "Set due date"),
                      icon: <CalendarBlank />,
                      run: () => {
                        const anchor = editor?.view.dom.closest(".editor-wrapper")?.querySelector<HTMLElement>(".toolbar-more-button");
                        if (editor && anchor) pickTaskDue(editor.view, anchor);
                      },
                    };
                  return isGroupableItem(item) && !isToolbarBlock(item) ? grouped[item] : null;
                };
                const titles = { format: t("Formatierung", "Formatting"), paragraph: t("Absatz", "Paragraph"), page: t("Seite", "Page") };
                return (
                  <>
                    {compact.bar.map((item) => (
                      <Fragment key={item}>{isToolbarBlock(item) ? blockButton(item) : buttons[item]()}</Fragment>
                    ))}
                    <ToolbarMoreMenu
                      onOpen={rememberSelection}
                      sections={compact.more.map(({ group, items }) => ({
                        key: group,
                        title: titles[group],
                        nodes: items.flatMap((item) => {
                          const node = ownNode(item);
                          return node ? [{ key: item, node }] : [];
                        }),
                        entries: items.flatMap((item) => {
                          const entry = singleEntry(item);
                          return entry ? [{ key: item, ...entry }] : [];
                        }),
                      }))}
                    />
                  </>
                );
              }
              return toolbarEntries(layout, applies).map((entry, i) =>
                entry === TOOLBAR_DIVIDER ? (
                  <span key={`divider-${i}`} className="toolbar-separator pointer-events-none h-fixed-16 w-fixed-1 [background:var(--border)]" role="separator" />
                ) : isToolbarGroup(entry) ? (
                  <ToolbarGroupMenu
                    key={entry.join("+")}
                    editor={editor}
                    label={toolbarGroupLabel(entry, (item) => groupedOf(item).label, t)}
                    entries={entry.map((item) => ({ key: item, ...groupedOf(item) }))}
                  />
                ) : (
                  <Fragment key={entry}>{isToolbarBlock(entry) ? blockButton(entry) : buttons[entry]()}</Fragment>
                ),
              );
            })()}
            {keyboardOpen && touchPhone && (!rowId || focusInside) && (
              <button
                type="button"
                className="editor-hide-keyboard"
                title={t("Tastatur ausblenden", "Hide keyboard")}
                aria-label={t("Tastatur ausblenden", "Hide keyboard")}
                // The tap must not move the focus first (that would keep the
                // keyboard up); the toolbar's mousedown guard does not cover
                // every touch browser.
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  // Ending the input closes the keyboard; text and selection
                  // stay (ProseMirror keeps its selection), a tap into the
                  // text brings the keyboard back.
                  const active = htmlElementOf(document.activeElement);
                  if (editor && !editor.isDestroyed && editor.view.dom.contains(active)) {
                    editor.view.dom.blur();
                    // Safari keeps the caret blinking otherwise.
                    window.getSelection()?.removeAllRanges();
                  } else active?.blur();
                }}
              >
                <span className="editor-hide-keyboard-icon inline-flex flex-col items-center [line-height:0]" aria-hidden="true">
                  <Keyboard />
                  <CaretDown weight="bold" />
                </span>
              </button>
            )}
          </div>
        )}
        {(() => {
          if (!editor || embedded) return null;
          if (!groups.length) return null;
          const ids = new Set(groups.map((g) => g.id));
          const apply = (accept: boolean, test: (a: { id: string; kind: string }) => boolean) =>
            editor.view.dispatch(resolveSuggestions(editor.state, accept, test));
          return (
            <div className="suggestion-bar" role="region" aria-label={t("Vorschläge", "Suggestions")}>
              <button type="button" className="suggestion-count" aria-expanded={suggestionList} onClick={() => setSuggestionList(!suggestionList)}>
                <PencilLine size={15} />
                {ids.size} {ids.size === 1 ? t("Vorschlag", "Suggestion") : t("Vorschläge", "Suggestions")}
              </button>
              {editable && (
                <>
                  <button type="button" className="text-button" onClick={() => apply(true, () => true)}>
                    {t("Alle annehmen", "Accept all")}
                  </button>
                  <button type="button" className="text-button" onClick={() => apply(false, () => true)}>
                    {t("Alle ablehnen", "Reject all")}
                  </button>
                </>
              )}
              {suggestionList && (
                <ul className="suggestion-list">
                  {groups.map((g) => (
                    <li key={`${g.id}:${g.kind}`} className={`suggestion-item ${g.kind}`}>
                      <button
                        type="button"
                        className="suggestion-jump"
                        onClick={() => {
                          editor.chain().focus().setTextSelection(g.from).run();
                          const node = editor.view.domAtPos(g.from).node;
                          reveal(node instanceof Element ? node : node.parentElement);
                        }}
                      >
                        <strong>{g.name || t("Jemand", "Someone")}</strong>
                        <span>{g.kind === "insert" ? t("fügt ein", "inserts") : t("löscht", "deletes")}</span>
                        <q>{g.text.length > 80 ? `${g.text.slice(0, 78)}…` : g.text}</q>
                      </button>
                      {editable && (
                        <span className="suggestion-actions">
                          <button type="button" aria-label={t("Annehmen", "Accept")} title={t("Annehmen", "Accept")} onClick={() => apply(true, (a) => a.id === g.id)}>
                            <Check size={15} />
                          </button>
                          <button type="button" aria-label={t("Ablehnen", "Reject")} title={t("Ablehnen", "Reject")} onClick={() => apply(false, (a) => a.id === g.id)}>
                            <X size={15} />
                          </button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })()}
        {authorsOn && !embedded && (
          <aside className="author-legend position-fixed z-30 w-fixed-250 max-h-half-screen overflow-auto p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--bg)] shadow-raised [font-size:var(--text-md)]" aria-label={t("Autoren", "Authors")}>
            <div className="author-legend-head flex items-center justify-between mb-fixed-6">
              <strong>{t("Autoren", "Authors")}</strong>
              <button
                type="button"
                aria-label={t("Autoren ausblenden", "Hide authors")}
                onClick={() => setAuthorsOn(false)}
              >
                <X size={14} />
              </button>
            </div>
            {authorShares.length ? (
              <ul>
                {(() => {
                  const total = authorShares.reduce((sum, [, n]) => sum + n, 0) || 1;
                  return authorShares.map(([uid, chars]) => (
                    <li key={uid ?? "earlier"}>
                      <span
                        className={`author-swatch size-fixed-12 shrink-0${uid ? "" : " earlier"}`}
                        style={uid ? { background: authorColor(uid, 0.6) } : undefined}
                        aria-hidden
                      />
                      <span className="author-name flex-1 min-w-[0] overflow-hidden text-ellipsis whitespace-nowrap">
                        {uid ? authorPeople[uid] || t("Unbekannt", "Unknown") : t("früher", "earlier")}
                      </span>
                      <small>{Math.max(chars / total < 0.005 ? 0 : 1, Math.round((chars / total) * 100))} %</small>
                    </li>
                  ));
                })()}
              </ul>
            ) : (
              <p className="muted">{t("Noch kein Text.", "No text yet.")}</p>
            )}
            <p className="muted author-legend-note">
              {t(
                "Wer was geschrieben hat, wird erst seit Einführung dieser Anzeige aufgezeichnet. Älterer Text erscheint als „früher“.",
                "Who wrote what is only recorded since this view was introduced. Older text appears as “earlier”.",
              )}
            </p>
          </aside>
        )}
        {!embedded && !source && (outline.shown || headings.length > 0) && (
          <OutlineToggle open={outline.shown} count={headings.length} onToggle={outline.toggle} popover={outline.narrow} buttonRef={outline.buttonRef} />
        )}
        {!embedded && outline.shown && (
          <DocumentOutline
            editor={editor}
            headings={headings}
            onClose={outline.close}
            onCopyLink={bindings.copyLink}
            popover={outline.narrow ? { button: outline.button } : undefined}
          />
        )}
        {source && !embedded && editor && (
          <MarkdownSourceView
            editor={editor}
            pageId={pageId}
            editable={editable}
            notice={sourceNotice}
            onClose={() => onSourceClose?.()}
            onError={onError}
          />
        )}
        <div className="editor-content-holder" hidden={source && !embedded}>
          {/* The corner toolbar of images (#240). */}
          {editor && !embedded && (
            <ImageTools
              editor={editor}
              editable={editable}
              onReplace={(pos, file) => runAction(replaceImage(pos, file))}
              onAnnotate={(pos) => {
                // Selected without the focus (see the effect on `annotate`).
                editor.commands.setNodeSelection(pos);
                annotateSelectedImage();
              }}
              onCopyImage={(pos) => {
                editor.chain().focus().setNodeSelection(pos).run();
                runAction(copySelectedImage());
              }}
              // Masks for flashcards: in a record's document, or on an
              // image that has them.
              onOcclusion={(pos) => editOcclusion(pos)}
              occlusionOffered={(pos) => !!rowId || !!editor.state.doc.nodeAt(pos)?.attrs.occlusion}
              onCopyLink={bindings.copyLink}
              onAi={editable && aiImages !== "hidden" ? (pos) => (aiImages === "blocked" ? onError(aiBlockedHint) : setAiPicture(pos)) : undefined}
              comments={commentsShown}
            />
          )}
          {/* The handles, menus and "+" bars of tables (#240). */}
          {editor && editable && (
            <TableControls
              editor={editor}
              convert={canCreatePages && !embedded && !draft ? { run: () => runAction(convertTableToDatabase()), busy: convertingTable } : undefined}
            />
          )}
          {embedded ? (
            <EditorContent editor={editor} />
          ) : (
            <DocumentBlockControls
              editor={editor}
              onPickBlock={
                editable
                  ? (pos) => {
                      setSlash({ from: pos, mode: "inline", bare: true, query: "" });
                      setSlashActive(0);
                      setSlashRecents(readSlashRecents());
                    }
                  : undefined
              }
              onCopyLink={bindings.copyLink}
              onTurnIntoPage={editable && canCreatePages && !rowId ? convertBlocksToPage : undefined}
              onTableToDatabase={
                editable && canCreatePages && !embedded && !draft
                  ? (pos) => {
                      if (!editor || editor.isDestroyed) return;
                      // The conversion takes the table around the caret.
                      editor.commands.setTextSelection(Math.min(pos + 4, editor.state.doc.content.size));
                      runAction(convertTableToDatabase());
                    }
                  : undefined
              }
              onSheetToTable={
                editable && canCreatePages && !rowId && !draft
                  ? (pos) => {
                      const card = editor?.state.doc.nodeAt(pos);
                      if (card) setSheetToTable({ pos, card });
                    }
                  : undefined
              }
              onAskAi={
                aiWrite !== "hidden"
                  ? (from, to) => {
                      if (!editor || editor.isDestroyed) return;
                      editor.chain().focus().setTextSelection({ from, to }).run();
                      requestAi();
                    }
                  : undefined
              }
              onRenameFile={
                editable && !draft
                  ? (pos) => {
                      const block = editor?.state.doc.nodeAt(pos);
                      if (block) renameFileAt(String(block.attrs.src || ""), String(block.attrs.title || block.attrs.alt || ""), t).catch(console.error);
                    }
                  : undefined
              }
              comments={commentsShown}
              editableHint={editable}
            >
              {/* Until the editor's view exists (a moment after its code
                  ran): the stored text in its place (modules/documents/ui/document-preview.tsx). */}
              {!editor && !rowId && previewable(html) ? <DocumentPreviewText html={html} /> : <EditorContent editor={editor} />}
            </DocumentBlockControls>
          )}
          {emptyStart && documentEmpty && editable && !source && !embedded && emptyStart}
        </div>
        <TaskStatusMenu editor={editor} target={statusMenu} onClose={() => setStatusMenu(null)} />
        {sheetToTable && editor && (
          <SheetToTable editor={editor} pageId={pageId} pos={sheetToTable.pos} card={sheetToTable.card} sync={sync} onClose={() => setSheetToTable(null)} />
        )}
      </div>
      {!embedded && commentsShown && (
      <InlineComments
        editor={editor}
        pageId={pageId}
        rowId={rowId}
        generation={generation}
        userId={userId}
        onMove={commentMoves.add}
        onMargin={setCommentMargin}
      />
      )}
      {mediaPicker && (
        <MediaPickerDialog
          open
          workspaceId={workspaceId}
          pageId={pageId}
          onClose={() => setMediaPicker(false)}
          onUpload={() => uploadRef.current?.click()}
          onPick={(file) => {
            setMediaPicker(false);
            // The same block as an upload of the file (modules/files/file-blocks.ts).
            editor?.chain().focus().insertContent(fileBlock({ url: file.url, name: file.name, type: file.mime })).run();
          }}
        />
      )}
      <input
        ref={uploadRef}
        type="file"
        hidden
        onChange={(e) => {
          if (e.target.files?.[0]) runAction(upload(e.target.files[0]));
          e.target.value = "";
        }}
      />
      {slash && slashAnchor && (
        <SlashMenu
          sections={slashSectionList}
          active={Math.min(slashActive, Math.max(0, slashMatches.length - 1))}
          anchor={slashAnchor}
          measureAnchor={() => {
            if (!editor || editor.isDestroyed) return null;
            try {
              return editor.view.coordsAtPos(Math.min(slash.from, editor.state.doc.content.size));
            } catch {
              return null;
            }
          }}
          scrollAnchor={editor && !editor.isDestroyed ? editor.view.dom : null}
          sheet={touchPhone && slash.mode === "button"}
          search={slash.mode === "button" ? slash.query : undefined}
          owner={editor && !editor.isDestroyed ? editor.view.dom : null}
          focusSearch={!slash.touch}
          parent={slashParent}
          onBack={backInSlashMenu}
          onSearch={(query) => {
            setSlash({ ...slash, query, sub: null });
            setSlashActive(0);
          }}
          onKey={(event) => {
            const count = slashMatches.length;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (count)
                setSlashActive(
                  (i) => (i + (event.key === "ArrowDown" ? 1 : -1) + count) % count,
                );
            } else if ((event.key === "Enter" || event.key === "Tab") && count) {
              event.preventDefault();
              pickSlashCommand(slashActive);
            } else if (event.key === "ArrowRight" && !slash.sub && slashMatches[slashActive]?.children) {
              event.preventDefault();
              pickSlashCommand(slashActive);
            } else if (event.key === "ArrowLeft" && slash.sub) {
              event.preventDefault();
              backInSlashMenu();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setSlash(null);
              editor?.commands.focus();
            }
          }}
          onPick={pickSlashCommand}
          onHover={setSlashActive}
          onClose={() => setSlash(null)}
          container={editor && !editor.isDestroyed ? layerHost(editor.view.dom) : null}
        />
      )}
      <EmojiSuggest suggest={emojiSuggest} />
      <TaskDateSuggest suggest={taskDateSuggest} />
      {editable && tagSuggest.trigger && (
        <TagSuggest
          suggest={tagSuggest}
          tags={tagsForPage(allMentionTags, home.space_id)}
          createTags={createTags}
          create={createMentionTag}
        />
      )}
      {!embedded && (
        <TextMenu
          editor={editor}
          userId={userId}
          editable={editable}
          ai={aiWrite}
          aiHint={aiBlockedHint}
          onAi={() => requestAi()}
          cards={aiCards}
          comments={commentsShown}
          onCards={(text) => openFlashcardsAi({ pageId, rowId: rowId || null, text })}
          results={embedded || rowId || !aiWorkspace ? "hidden" : aiActions}
          onResults={(text) => setTranscriptActions({ source: { kind: "page", pageId, text: text.slice(0, 120_000) } })}
          tools={{
            inlineMath: openInlineMath,
            suggesting,
            setSuggesting,
            authors: authorsOn,
            setAuthors: setAuthorsOn,
            outline: outline.toggle,
            moveBlock,
          }}
          onLink={() => {
            openLinkDialog();
          }}
        />
      )}
      {aiRequest && editor && !editor.isDestroyed && (
        <AiWriter
          key={`${aiRequest.kind}-${aiRequest.from}-${aiRequest.to}`}
          editor={editor}
          pageId={pageId}
          rowId={rowId}
          request={aiRequest}
          onClose={() => setAiRequest(null)}
        />
      )}
      {aiPicture !== null && editor && !editor.isDestroyed && (
        <DocumentPictureDialog editor={editor} pageId={pageId} rowId={rowId} pos={aiPicture} onClose={() => setAiPicture(null)} />
      )}
      {clipping && (
        <ClipRecorder
          open
          useLabel={t("Einfügen", "Insert")}
          onClose={() => setClipping(false)}
          onUse={async (clip) => {
            setClipping(false);
            const url = await upload(clip.file, undefined, "clip").catch(actionFailed);
            const fileId = url && /^\/api\/files\/([0-9a-f-]{36})$/.exec(url)?.[1];
            if (!fileId) return;
            const failed = () => onError(t("Upload konnte nicht verarbeitet werden.", "The upload could not be processed."));
            loadClipClient()
              .then(({ registerClip }) => registerClip(fileId, clip.seconds, clip.source))
              .then((registered) => { if (!registered) failed(); })
              .catch(failed);
          }}
        />
      )}
      <VoiceRecorder
        open={voice}
        transcription={transcription}
        summarize={embedded ? "hidden" : aiSummarize}
        summarizeHint={aiBlockedHint}
        actions={embedded || rowId ? "hidden" : aiActions}
        onClose={() => setVoice(false)}
        onInsert={(file, toText, summarize, actions, seconds, transcript) => {
          setVoice(false);
          runAction(insertVoice(file, toText, summarize, actions, transcript, seconds));
        }}
      />
      {aiWorkspace && <AiResultsPanel workspaceId={aiWorkspace} request={transcriptActions} onClose={() => setTranscriptActions(null)} />}
      <Modal sheet
        open={!!syncedPicker}
        title={t("Synchronisierten Block einfügen", "Insert synced block")}
        onClose={() => setSyncedPicker(null)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor?.commands.focus();
        }}
      >
        <div className="linked-source-list display-grid gap-fixed-8 max-h-fixed-360 overflow-y-auto mt-fixed-16">
          {syncedPicker?.length ? (
            syncedPicker.map((block) => (
              <button key={block.id} className="synced-choice display-grid gap-fixed-2 w-full p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] text-left" onClick={() => insertSynced(block.id)}>
                <strong>{block.preview}</strong>
                {block.origin && <small>{t("aus „", "from “")}{block.origin}“</small>}
              </button>
            ))
          ) : (
            <p className="muted">
              {t("Noch keine synchronisierten Blöcke. Lege mit /sync einen an.", "No synced blocks yet. Create one with /sync.")}
            </p>
          )}
        </div>
      </Modal>
      {citeOpen && (
        <CitationDialog
          open
          workspaceId={workspaceId}
          onClose={() => setCiteOpen(false)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            editor?.commands.focus();
          }}
          onError={onError}
          onInsert={(item, locator) =>
            editor
              ?.chain()
              .focus()
              .insertContent({
                type: "citation",
                attrs: { key: item.id, item: JSON.stringify(item), locator },
              })
              .run()
          }
        />
      )}
      <Modal sheet
        open={boardPicker}
        title={t("Whiteboard einbetten", "Embed whiteboard")}
        onClose={() => setBoardPicker(false)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor?.commands.focus();
        }}
      >
        <input
          aria-label={t("Whiteboard suchen", "Search whiteboard")}
          autoFocus
          value={boardSearch}
          onChange={(event) => setBoardSearch(event.target.value)}
          placeholder={t("Whiteboard suchen …", "Search whiteboards …")}
        />
        <div className="linked-source-list display-grid gap-fixed-8 max-h-fixed-360 overflow-y-auto mt-fixed-16">
          <button
            className="button primary"
            onClick={async () => {
              try {
                const created = await api<{ id: string }>("/api/command", {
                  action: "page.create",
                  workspaceId,
                  spaceId: home.space_id,
                  ...(!rowId && { parentId: home.id }),
                  title: boardSearch.trim() || t("Whiteboard", "Whiteboard"),
                  kind: "whiteboard",
                });
                insertBoard(created.id);
              } catch (error) {
                actionFailed(error);
              }
            }}
          >
            {t("Neues Whiteboard erstellen", "Create new whiteboard")}
          </button>
          {pages
            .filter(
              (p) =>
                p.kind === "whiteboard" &&
                !p.deleted_at &&
                p.title.toLowerCase().includes(boardSearch.toLowerCase()),
            )
            .map((board) => (
              <button
                className="button"
                key={board.id}
                onClick={() => insertBoard(board.id)}
              >
                {board.title}
              </button>
            ))}
        </div>
      </Modal>
      <Modal sheet
        open={linkedPicker}
        title={t("Datenbank verknüpfen", "Link database")}
        onClose={() => {
          if (!linking) setLinkedPicker(false);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!addingDatabase.current) editor?.commands.focus();
        }}
      >
        <p>
          {t("Einträge bleiben in der Quelldatenbank. Filter und Darstellung gelten nur für diese Einbettung.", "Records stay in the source database. Filters and layout only apply to this embed.")}
        </p>
        {canAddDatabase && (
          <div className="linked-create" role="group" aria-label={t("Neu erstellen", "Create new")}>
            <span>{t("Neu erstellen", "Create new")}</span>
            {newDatabases.map(({ type, short, icon: Icon }) => (
              <button
                key={type}
                type="button"
                className="button compact"
                disabled={linking || !!databaseBlocked}
                title={databaseBlocked || undefined}
                onClick={() => {
                  setLinkedPicker(false);
                  addDatabase(type);
                }}
              >
                <Icon size={15} aria-hidden />
                {short}
              </button>
            ))}
            {databaseBlocked && <small>{databaseBlocked}</small>}
          </div>
        )}
        <input
          aria-label={t("Datenquelle suchen", "Search data source")}
          autoFocus
          value={linkedSearch}
          onChange={(event) => setLinkedSearch(event.target.value)}
          placeholder={t("Datenbank suchen …", "Search databases …")}
        />
        {rowId && (
          <label className="checkbox-label linked-related-choice">
            <input
              type="checkbox"
              checked={linkedRelated}
              onChange={(event) => {
                setLinkedRelated(event.target.checked);
                setLinkedProblem("");
              }}
            />
            {t("Nur Einträge zeigen, die mit diesem Eintrag verknüpft sind", "Only show records related to this record")}
          </label>
        )}
        {linkedProblem && <p role="alert">{linkedProblem}</p>}
        <div className="linked-source-list display-grid gap-fixed-8 max-h-fixed-360 overflow-y-auto mt-fixed-16">
          {linkedShown.map((source) => (
              <button
                className="button"
                key={source.id}
                aria-describedby={source.space ? `linked-source-space-${source.id}` : undefined}
                disabled={linking}
                onClick={async () => {
                  setLinking(true);
                  const link = async () => {
                    const data = await api<{
                      database: { views: import("@/modules/shared/types").View[]; fields: import("@/modules/shared/types").Field[] };
                    }>(`/api/pages/${source.id}`);
                    // "Relation = this record" on the source's first
                    // relation to this record's database (#649).
                    const view =
                      rowId && linkedRelated
                        ? relatedRecordsView(data.database.views[0], data.database.fields, pageId)
                        : data.database.views[0];
                    if (!view) {
                      setLinkedProblem(
                        t(
                          `„${source.label}“ hat keine Relation zu dieser Datenbank. Lege dort zuerst eine Relation an.`,
                          `“${source.label}” has no relation to this database. Add a relation there first.`,
                        ),
                      );
                      return;
                    }
                    editor
                      ?.chain()
                      .focus()
                      .command(({ tr, state }) => {
                        if (state.selection instanceof NodeSelection)
                          tr.setSelection(
                            Selection.near(tr.doc.resolve(state.selection.to)),
                          );
                        return true;
                      })
                      .insertContent({
                        type: "linkedDatabase",
                        attrs: {
                          id: crypto.randomUUID(),
                          source: source.id,
                          version: "1",
                          views: JSON.stringify([
                            {
                              ...view,
                              id: crypto.randomUUID(),
                            },
                          ]),
                        },
                      })
                      .run();
                    await sync();
                    setLinkedPicker(false);
                  };
                  await link().catch((error) => actionFailed(error)).finally(() => setLinking(false));
                }}
              >
                <span className="transfer-target-name display-grid min-w-[0]">
                  <span>{source.label}</span>
                  {source.space && <small id={`linked-source-space-${source.id}`} aria-hidden="true">{source.space}</small>}
                </span>
              </button>
            ))}
          {!linkedShown.length && <p className="muted">{t("Keine passende Datenbank.", "No matching database.")}</p>}
        </div>
      </Modal>
      {link && linkAnchor && editor && !editor.isDestroyed && (
        <LinkPopover
          anchor={linkAnchor}
          host={editor.view.dom}
          pages={pages}
          initialUrl={linkUrl}
          initialText={linkText}
          textEditable={!!linkEdit?.textEditable}
          editing={!!linkEdit?.href}
          onApply={({ href, text }) => {
            if (!(/^https?:\/\//i.test(href) || /^mailto:/i.test(href) || href.startsWith("/"))) {
              onError(t("Bitte eine gültige URL eingeben.", "Please enter a valid URL."));
              return false;
            }
            if (editor.isDestroyed) return true;
            // Someone may have edited the text meanwhile: then the
            // selection decides again.
            const state = editor.state;
            const target = linkEdit && targetFits(state, linkEdit) ? linkEdit : linkTarget(state);
            const tr = applyLinkEdit(state, target, { text, href });
            if (tr) {
              beginUndoStep(state);
              editor.view.dispatch(tr);
              beginUndoStep(editor.state);
            }
            editor.commands.focus();
            return true;
          }}
          onRemove={() => {
            if (editor.isDestroyed) return;
            const state = editor.state;
            const tr = linkEdit && targetFits(state, linkEdit) ? removeLink(state, linkEdit) : null;
            if (tr) editor.view.dispatch(tr);
            else editor.chain().focus().extendMarkRange("link").unsetLink().run();
            editor.commands.focus();
          }}
          onClose={closeLinkPopover}
        />
      )}
      {diagram && (
        <DiagramEditorDialog
          editor={editor}
          target={diagram}
          onClose={() => setDiagram(null)}
        />
      )}
      {drawio && <DrawioEditorDialog editor={editor} target={drawio} onClose={() => setDrawio(null)} />}
      {annotate && (
        <ImageAnnotator
          src={annotate.src}
          original={annotate.original}
          annotations={annotate.annotations}
          onSave={(result) => saveAnnotation(annotate, result)}
          onClose={() => setAnnotate(null)}
        />
      )}
      {occlusion && (
        <OcclusionEditor src={occlusion.src} alt={occlusion.alt} value={occlusion.value} onSave={(result) => saveOcclusion(occlusion, result)} onClose={() => setOcclusion(null)} />
      )}
      {math && (
        <MathEditorDialog
          editor={editor}
          target={math}
          onClose={() => setMath(null)}
        />
      )}
      <MentionPicker
        open={references}
        query={referenceQuery}
        onQuery={setReferenceQuery}
        onPick={pickReference}
        onUnmatched={() => {
          if (referenceByAt.current) typeReferenceAt();
        }}
        onClose={() => {
          setReferences(false);
          setReferenceQuery("");
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor?.commands.focus();
        }}
        pages={pages}
        members={members}
        workspaceId={workspaceId}
        excludePageId={pageId}
        excludeRowId={rowId}
        files
        dates
        peopleFirst={referenceTask}
        selfId={userId}
        anchor={referenceAnchor}
        onCreatePage={
          editable && canCreatePages && !embedded && !draft?.journal && subPageCreator()
            ? () => {
                referenceByAt.current = false;
                setReferences(false);
                setReferenceQuery("");
                runAction(createSubPage());
              }
            : undefined
        }
        extra={{
          items: referenceBlockItems,
          render: (option) => <BlockReferences hits={referenceBlocks} labelId={`${blocksLabelId}-blocks`} option={option} />,
        }}
      />
      <DateChipDialog
        value={dateChip?.value ?? null}
        onChange={changeDateChip}
        onRemove={removeDateChip}
        onClose={() => setDateChip(null)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor?.commands.focus(undefined, { scrollIntoView: false });
        }}
        journal={
          dateChip && !embedded
            ? {
                available: dateChip.value.date === todayLocal() || pages.some((p) => p.journal_date === dateChip.value.date),
                open: () => openDateChipDay(dateChip.value.date),
              }
            : null
        }
      />
      <Modal sheet
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor?.commands.focus();
        }}
        open={embed}
        onClose={() => setEmbed(false)}
        title={t("Inhalt einbetten", "Embed content")}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              // A Nextcloud share link of a listed server (#1274): its card.
              const cloud = nextcloudShareOf(embedUrl, nextcloudConsentState().servers ?? []);
              if (cloud) {
                const node = { type: "media", attrs: { src: cloud.url, kind: "nextcloud", title: cloud.file } };
                const selection = editor?.state.selection;
                if (selection instanceof NodeSelection) editor?.chain().focus().insertContentAt(selection.to, node).run();
                else editor?.chain().focus().insertContent(node).run();
                setEmbed(false);
                return;
              }
              const known = embedFromUrl(embedUrl);
              // Other pages are resolved on the server: player or link card.
              const resolved = known
                ? ({ kind: "player", ...known } as const)
                : await api<
                    | { kind: "player"; src: string; provider: string }
                    | {
                        kind: "card";
                        url: string;
                        title: string;
                        provider: string;
                        description: string;
                        image: string;
                      }
                  >(`/api/embed?url=${encodeURIComponent(embedUrl)}`);
              if (resolved.kind === "card") {
                const { kind: _kind, ...card } = resolved;
                const selection = editor?.state.selection;
                const node = { type: "linkCard", attrs: card };
                if (selection instanceof NodeSelection)
                  editor
                    ?.chain()
                    .focus()
                    .insertContentAt(selection.to, node)
                    .run();
                else editor?.chain().focus().insertContent(node).run();
                setEmbed(false);
                return;
              }
              const embedded = {
                src: resolved.src,
                provider: resolved.provider,
              };
              const media = {
                type: "media",
                attrs: {
                  src: embedded.src,
                  kind: "embed",
                  title: embedded.provider,
                },
              };
              // A selected block (e.g. the previous embed) is kept; the new
              // one goes after it.
              const selection = editor?.state.selection;
              if (selection instanceof NodeSelection)
                editor
                  ?.chain()
                  .focus()
                  .insertContentAt(selection.to, media)
                  .run();
              else editor?.chain().focus().insertContent(media).run();
              setEmbed(false);
            } catch (err) {
              actionFailed(err);
            }
          }}
        >
          <label>
            {t("Link (YouTube, Vimeo, Loom, Spotify, Figma, CodePen oder jede andere Seite als Vorschaukarte)", "Link (YouTube, Vimeo, Loom, Spotify, Figma, CodePen or any other page as a preview card)")}
            <input
              autoFocus
              type="text"
              inputMode="url"
              value={embedUrl}
              onChange={(e) => setEmbedUrl(e.target.value)}
            />
          </label>
          <button className="button primary">{t("Einbetten", "Embed")}</button>
        </form>
      </Modal>
      <Modal sheet
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor?.commands.focus();
        }}
        open={!!footnote}
        onClose={() => setFootnote(null)}
        title={footnote?.pos === null ? t("Fußnote einfügen", "Insert footnote") : t("Fußnote bearbeiten", "Edit footnote")}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveFootnote();
          }}
        >
          <label>
            {t("Text der Fußnote", "Footnote text")}
            <textarea
              autoFocus
              rows={4}
              aria-describedby="footnote-format-hint footnote-place-hint"
              maxLength={MAX_FOOTNOTE}
              value={footnote?.note || ""}
              onChange={(e) => footnote && setFootnote({ ...footnote, note: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  saveFootnote();
                }
              }}
            />
          </label>
          {/* The note's own small syntax (modules/document-model/footnote-format.ts). */}
          <p id="footnote-format-hint" className="muted footnote-format-hint">
            {t("**fett**, *kursiv*, `Code` und Links: [Text](https://…) oder einfach die Webadresse", "**bold**, *italic*, `code` and links: [text](https://…) or just the web address")}
          </p>
          <p id="footnote-place-hint" className="muted footnote-format-hint">
            {t("Erscheint nummeriert unter „Fußnoten“ am Ende der Seite.", "Appears numbered under “Footnotes” at the end of the page.")}
          </p>
          <div className="modal-actions">
            {footnote?.pos !== null && (
              <button type="button" className="button" onClick={() => saveFootnote(true)}>
                {t("Fußnote entfernen", "Remove footnote")}
              </button>
            )}
            <button className="button primary">{footnote?.pos === null ? t("Einfügen", "Insert") : t("Speichern", "Save")}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
function bytesTo64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++)
    binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}
function from64(value: string) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

// Headings and blocks for "@" (#88): this page's headings, and the
// headings and blocks of other pages the server finds ("Page › Heading").
type BlockHit = BlockSearchHit & {
  // A heading of this page: its position here.
  pos?: number;
};
const blockReferenceKey = (hit: BlockHit) => `block:${hit.pageId}-${hit.pos ?? ""}-${hit.blockId || hit.index}`;
function ownHeadingReferences(
  headings: { text: string; pos: number; level: number }[],
  query: string,
  pageId: string,
  pageTitle: string,
): BlockHit[] {
  const term = query.trim().toLowerCase();
  return term
    ? headings
        .filter((h) => h.text.trim() && h.text.toLowerCase().includes(term))
        .slice(0, 8)
        .map((h) => ({ pageId, pageTitle, blockId: null, index: -1, text: h.text.trim(), level: h.level, pos: h.pos }))
    : [];
}
function useBlockReferences(workspaceId: string, query: string, pageId: string) {
  const [hits, setHits] = useState<BlockSearchHit[]>([]);
  const term = query.trim();
  useSubscription(() => {
    if (!workspaceId || [...term].length < 2) {
      setHits([]);
      return () => {};
    }
    let active = true;
    const timer = setTimeout(() => {
      api<BlockSearchHit[]>(`/api/blocks?workspace=${workspaceId}&q=${encodeURIComponent(term)}&exclude=${pageId}`)
        .then((found) => active && setHits(found.slice(0, 20)))
        .catch(() => active && setHits([]));
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [workspaceId, term, pageId]);
  return hits;
}
function BlockReferences({
  hits,
  labelId,
  option,
}: {
  hits: BlockHit[];
  labelId: string;
  option: (key: string) => ReferenceOptionProps;
}) {
  const t = useT();
  if (!hits.length) return null;
  return (
    <div role="group" aria-labelledby={labelId}>
      <h3 id={labelId} role="presentation">{t("Überschriften und Blöcke", "Headings and blocks")}</h3>
      {hits.map((hit) => (
        <button key={blockReferenceKey(hit)} {...option(blockReferenceKey(hit))}>
          {hit.level ? <TextHTwo /> : <Rows />}
          <span>
            <small className="muted">{hit.pos !== undefined ? t("Diese Seite", "This page") : hit.pageTitle || t("Ohne Titel", "Untitled")} › </small>
            {hit.text || t("Ohne Text", "No text")}
          </span>
        </button>
      ))}
    </div>
  );
}
