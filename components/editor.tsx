"use client";
import { useOnce } from "./use-once";
import { copyOrShow } from "./copy-refused";
import { mailCardNode } from "./mail-card-view";
import { announcePageSaved } from "@/lib/page-saved";
import { flushSync } from "react-dom";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { safeCollisionPadding } from "./safe-area";
import { TaskStatusMenu, type TaskStatusTarget } from "./task-status-menu";
import { DocumentOutline, OutlineToggle, useOutline } from "./document-outline";
import { chatTextToHtml, listsFromWordHtml, looksLikeChatText, mathFromPastedHtml, plainLines } from "@/lib/chat-paste";
import { serverMessage } from "@/lib/server-message";
import { reveal } from "@/lib/motion";
import { nativeScan, nativeScanAvailable } from "@/lib/native-app";
import { useLocale, useT } from "./i18n";
import { layerHost, takeTextEscape } from "./layer-host";
import { useToolbarKeys } from "./toolbar-keys";
import { MentionPicker, linkJournalDay, useServerHits, type MentionChoice, type ReferenceOptionProps } from "./mention-picker";
import { DateChipDialog } from "./date-chip-dialog";
import { DATE_CHIP, DateChip, chipValue } from "@/lib/date-chip-node";
import type { DateChipValue } from "@/lib/date-chip";
import { localDate as todayLocal } from "@/lib/journal-links";
import { TaskDue, pickTaskDue, taskLineAt } from "@/lib/task-due-plugin";
import { withTaskAssignee } from "@/lib/task-assignee";
import { CalcHint, calcHintShown } from "@/lib/calc-hint-plugin";
import { atOpensMention, typedMenu } from "@/lib/mention-trigger";
import type { AnnotationResult } from "./image-annotator";
import dynamic from "next/dynamic";
import { loadView } from "./load-view";
// The mask editor of flashcards (image occlusion) loads when it opens.
// Only after "Annotate image": its own chunk, out of the document page's first load.
// A page link this person puts in: they know its text.
function ownLink(...[href, title, display]: Parameters<typeof pageChipContent>) {
  keepLinkText(href, title);
  return pageChipContent(href, title, display);
}
const ImageAnnotator = dynamic(() => loadView(() => import("./image-annotator").then((m) => m.ImageAnnotator)), { ssr: false });
const DocumentPictureDialog = dynamic(() => loadView(() => import("./ai-picture-document")), { ssr: false });
const OcclusionEditor = dynamic(() => loadView(() => import("./study/occlusion-editor").then((m) => m.OcclusionEditor)), { ssr: false });
// "In Tabelle umwandeln" of a spreadsheet card (#790): its dialog and the embed.
const SheetToTable = dynamic(() => loadView(() => import("./sheet-to-table")), { ssr: false });
// "Aus der Mediathek" (#947): loaded when opened.
const MediaPickerDialog = dynamic(() => loadView(() => import("./media-picker")), { ssr: false });
import { FunctionPlotView } from "./function-plot-view";
import { FlowDiagramView, openNextFlowDiagram } from "./flow-diagram-view";
import { MetricView } from "./metric-view";
import { QueryBlockNodeView, openNextQueryBlock } from "./query-block-node";
import { insertPageBlock, pageBlockNodes } from "./page-blocks-node";
import { PageEmbedNodeView, openNextPageEmbed } from "./page-embed-node";
import { TicketRefs } from "@/lib/ticket-ref-plugin";
import { AutoLinkRules } from "@/lib/auto-link-plugin";
import { MathDollars, outsideDollarMath } from "@/lib/math-input";
import {
  changesSuggestions,
  resolveSuggestions,
  suggestionGroups,
  Suggestion,
  SuggestChanges,
} from "@/lib/suggestions";
import { syncedBlockNode, type PagePlace, type SyncedContext } from "./synced-block";
import { dialogMarksPlugin } from "@/lib/dialog-marks";
import { meetingNode, MeetingCiteView, MeetingTranscriptView, type MeetingContext } from "./meeting-block";
import { MeetingAgenda, MeetingSegmentNode, MeetingSummary } from "@/lib/meeting-schema";
import { VoiceRecorder } from "./voice-recorder";
// A video clip (lib/clips.ts): the recorder loads when "/Clip" opens it.
const ClipRecorder = dynamic(() => loadView(() => import("./clip-recorder").then((m) => ({ default: m.ClipRecorder }))), { ssr: false });
import { TextMenu } from "./text-menu";
import { TableControls } from "./table-controls";
import { ImageTools } from "./image-tools";
import { TableShortcuts } from "@/lib/table-commands";
import { AiWriter, blocksFromHtml, type AiWriterRequest } from "./ai-writer";
import { useAi, useAiAvailability, useAiBlockedHint } from "./ai-context";
import { AiResultsPanel, type AiResultsRequest } from "./ai-results";
import { transcribeRecording } from "@/lib/transcribe-client";
import { voiceTextBelow } from "@/lib/voice-text";
import { canRecordInApp, recordInApp } from "@/lib/native-voice";
import type { Transcript } from "@/lib/transcribe";
import { aiTargetPlugin } from "@/lib/ai/target";
import { aiInsertedPlugin, aiInsertTransaction, aiMarkdownToHtml, selectionText } from "@/lib/ai/insert";
import { registerAiInserter, registerAiReader } from "@/lib/ai/editor-bridge";
import { BlockReactionAttribute, BlockReactions } from "@/lib/block-reactions";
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
} from "@/lib/block-ids";
import { BlockIds, HeadingLinks } from "@/lib/block-ids-plugin";
import { showToast, showUndo } from "./toast";
import { opensKeyboard } from "./dialog-focus";
import { useNextRow } from "./focus-after";
import { documentStoreName, DOCUMENT_FORMAT, formatHeaders } from "@/lib/document-format";
import { markUnsent, rescueOlderGenerations } from "./unsent-rescue";
import { accountHeaders, openWriter, type Writer } from "./unsent-store";
import { noteLocked } from "@/lib/unlock-signal";
import { copyImage } from "@/lib/copy-image";
import { whiteboardEmbedNode } from "./whiteboard/embed";
import { drawBlockNode } from "./ink/draw-block";
import { queueDrawingStart } from "./ink/drawing-start";
import { newDrawBlockId } from "@/lib/draw-block-node";
import { Select } from "./select";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import {
  FlowCode,
  Subscript,
  Superscript,
  TextColor,
} from "@/lib/text-marks";
import { embedFromUrl } from "@/lib/embed-providers";
import { nextcloudShareOf } from "@/lib/nextcloud-links";
import { nextcloudConsentState } from "@/lib/nextcloud-consent";
import {
  mermaidNodeView,
  DiagramEditorDialog,
  type DiagramTarget,
} from "./mermaid-editor";
import { exampleDiagram } from "@/lib/mermaid-source";
import { drawioNodeView, DrawioEditorDialog, type DrawioTarget } from "./drawio-editor";
import { drawioEditor, drawioOpenQueued, takeDrawioOpen } from "@/lib/drawio-prefs";
import { DocumentBlockControls } from "./document-block-controls";
import { DocumentPreviewText, previewable, rememberTextOffset } from "./document-preview";
import { renameFileAt } from "./file-rename";
import {
  BlockShortcuts,
  PlainNewLine,
  applyBlockChange,
  moveSelectedBlock,
} from "@/lib/block-shortcuts";
import { BlockGaps, caretBelow } from "@/lib/block-gaps";
import { TextTurnShortcut, turnIntoText } from "@/lib/block-turn";
import { useCanCreatePages } from "./create-rights";
import { readTable, tableTitle } from "@/lib/table-read";
import { TABLE_DATABASE_LIMITS } from "@/lib/table-database";
import { flushOpenDocuments, registerDocumentFlush } from "@/lib/document-flush";
import { subPageCreator } from "./sub-page-create";
import { insertNewDatabase, type NewDatabaseView } from "./new-database-block";
import { HeadingFolds } from "@/lib/heading-folds-plugin";
import { togglesAround, undoInTitle, withTitleFocus } from "@/lib/toggle-view";
import { toggleDocumentKey } from "@/lib/toggle-memory";
import { Tab, Tabs } from "@/lib/tabs-block";
import { newTabs } from "@/lib/tabs-commands";
import { ColumnKeys, MAX_COLUMNS, MAX_COLUMN_LEVELS, NESTED_COLUMNS, columnLevel } from "@/lib/columns-block";
import { ShortcutBlockquote } from "@/lib/quote-shortcut";
import { quoteShortcut } from "@/lib/quote-shortcut-pref-client";
import { useFormattingToolbar } from "@/lib/toolbar-pref-client";
import { showsFormattingToolbar } from "@/lib/toolbar-pref";
import { textLoaded } from "@/lib/typed-ahead";
import { shownText } from "@/lib/shown-text";
import { useLinkTargetsVersion } from "./page-link-icons-store";
import { floatingMenuOpened, onOtherFloatingMenu } from "@/lib/floating-menu";
import { useToolbarLayout } from "@/lib/toolbar-layout-client";
import { moduleShownIn, SLASH_MODULE, VIEW_MODULE } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { TOOLBAR_DIVIDER, isToolbarBlock, isToolbarGroup, phoneToolbar, slashIdOf, toolbarEntries, type GroupableButton, type GroupableItem, type ToolbarBlock, type ToolbarButton, type ToolbarItem, type PhoneToolbarContext } from "@/lib/toolbar-layout";
import { toolbarGroupLabel } from "@/lib/toolbar-layout-labels";
import { collaborationCursors } from "@/lib/collaboration-cursors";
import { registerSave, takeRide, type Ride } from "@/lib/cursor-ride";
import type { CursorPeer } from "@/lib/cursor-protocol";
import { AUDIENCE_EVENT, audienceOthers, CURSOR_EVENT, setAudience, setLiveState, THREADS_EVENT, threadsKey, type LiveCursor, type LiveState } from "@/lib/live-state";
import { sameAsServer } from "@/lib/yjs-compare";
import { MAX_VECTOR_CHARS } from "@/lib/live-vector";
import { RemoteSelection } from "@/lib/remote-selection";
import {
  commentMarkedNodeView,
  inlineCommentExtension,
  setCommentHighlights,
} from "@/lib/inline-comment-plugin";
import { InlineComments } from "./inline-comments";
import { EditableCodeBlock } from "./code-block";
import {
  linkedDatabaseNode,
  type LinkedEditorContext,
} from "./linked-database";
import { freshLinkedIds } from "@/lib/linked-paste";
import { NodeSelection, Selection, TextSelection, type Transaction, type EditorState } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import { useEditor, EditorContent, useEditorState } from "@tiptap/react";
import { CLIP_TYPE, clipFileName, clipHref, getClip, registerClipTarget, trackClipTarget, type PdfClip } from "@/lib/pdf-clip";
import { PlainTextCopy } from "@/lib/block-plain-text";
import { NativeUndo } from "@/lib/native-undo";
import StarterKit from "@tiptap/starter-kit";
import { SafeCommands } from "@/lib/safe-commands";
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
import { SlashMenu, type SlashItem } from "./slash-menu";
import { EmojiSuggest, useEmojiSuggest } from "./emoji-suggest";
import { TaskDateSuggest, useTaskDateSuggest } from "./task-date-suggest";
import { TagSuggest, useTagSuggest } from "./tag-mention-suggest";
import { TagMentionView, useMentionTags } from "./tag-mention-view";
import { mentionPeople, PERSON_BUTTON } from "./person-mentions";
import { PersonMentionButtons } from "@/lib/person-mention-buttons";
import { WideTables } from "@/lib/wide-tables-editor";
import { RecordValueView } from "./record-value-view";
import { RECORD_VALUE, recordValueHref, suitableProperty } from "@/lib/record-value-node";
import { RecordValueInput, type OwnRecord } from "@/lib/record-value-input";
import { tagsForPage } from "@/lib/tag-mention";
import { useTagOptions } from "./tag-options-context";
import { AlignMenu, ColourItems, FormatMenuContent, HeadingMenu, ListMenu, ToolbarDropdown, ToolbarGroupMenu, ToolbarMoreMenu, type ToolbarGroupEntry } from "./format-menus";
import { slashSections, SUB_PAGE_KEYWORDS, type SlashSection } from "@/lib/slash-commands";
import type { SaveStatus } from "@/lib/save-status";
import { Fragment, memo, type FocusEvent as ReactFocusEvent, type ReactNode, type SyntheticEvent, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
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
  LinkSimple,
  TextAa,
  Code,
  CodeSimple,
  Image as ImageIcon,
  Table as TableIcon,
  PresentationChart,
  Scribble,
  ArrowDown,
  ArrowUp,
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
import { Cloze } from "@/lib/cloze-mark";
import { canShiftText, pressTab } from "@/lib/block-indent";
import { closeKeyboard } from "./close-keyboard";
import { useSoftKeyboard } from "./mobile-tab-bar";
import { followKeyboard, keepCaretAboveKeyboard } from "./keep-caret";
import { fitsSurface, pagePlugins, type PluginInfo } from "./plugin-block";
import { PluginBlockView } from "./plugin-block-node";
import { WorkflowButtonView } from "./workflow-button-node";
import { useNotSaved } from "./not-saved";
import { useEditorWork } from "./editor-work";
import { api, ApiError, apiIfChanged, avatarPicture, deviceOffline, endedSession, heldBySession, isTransient, Modal, needsConnection, PageIcon, requireConnection, sessionEnded, showNotice } from "./ui";
import { hasPendingUploads, isPendingPage, offlineUploader, onPendingChange } from "@/lib/offline-pending";
import { calloutDescriptions, calloutLabels } from "@/lib/callout-types";
import { pageLocationHash, parsePageLocation } from "@/lib/page-location";
import { withPdfView } from "./pdf-node";
import { LiveFileNames } from "./file-live-names";
import type { Field, Page, User } from "@/lib/types";
import { relatedRecordsView } from "@/lib/this-record";
import {
  mathNodeViews,
  MathEditorDialog,
  type MathTarget,
} from "./math-editor";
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
} from "@/lib/document-schema";
import { BlockCaptions, refreshCaptions } from "./block-captions-view";
import { PageBreak } from "@/lib/page-break-node";
import { compressImage, isCompressibleImage, markedPicture } from "@/lib/image-compress";
import { uploadTurn } from "@/lib/turns";
import { primePlaceholder } from "./image-placeholder";
import { imagePlaceholderView } from "./image-placeholder-view";
import { handlesWhileEditable, LAZY_IMAGE, viewedImageNodeView, viewedImageNodeViews } from "./image-view-node";
import { boardFileName } from "@/lib/whiteboard-file-name";
import { Authorship, authorshipKey, type AuthorShares } from "@/lib/authorship-plugin";
import { authorColor, authorColors } from "@/lib/authorship";
import { BibliographyView, CitationView } from "./citation-views";
import { CitationDialog } from "./citation-dialog";
import { Footnote, footnoteText, MAX_FOOTNOTE, type FootnoteEdit } from "@/lib/footnotes";
import { heldNode, heldRange, holdNode, holdRange, type HeldNode, type HeldRange } from "@/lib/held-position";
import { followSlash } from "@/lib/slash-follow";
import { beginUndoStep } from "@/lib/node-target";
import { applyLinkEdit, linkTarget, removeLink, targetFits, typedAddress, type LinkTarget } from "@/lib/link-edit";
import { BlockDirectionExtension } from "@/lib/text-direction";
import { HeadingLevels } from "@/lib/heading-levels";
import { BlockColorAttribute } from "@/lib/block-colors";
import { blockForInsert, blockRange, emptyBlockNear } from "@/lib/document-blocks";
import type { Node as PMNode } from "@tiptap/pm/model";
import { ListTidy, TabStaysInText } from "@/lib/list-tidy";
import { MarkdownSourceView } from "./markdown-source";
import { PageLinkIcons, keepLinkText, keepLinkTexts, tabIconOptions } from "./page-link-icons";
import { TabsTools } from "./tabs-tools";
import { VocabularyMarks } from "./vocabulary-plugin";
import { withoutVocabularyMarks } from "@/lib/vocabulary-mark";
import { ImeGuards } from "@/lib/ime-guard";
import { MarkShortcuts } from "@/lib/mark-shortcuts";
import { IssueLinkStates, issueStateLabel } from "./issue-links";
import { chipTitle, pageChipContent } from "@/lib/page-chip";
import { idempotencyHeaders } from "@/lib/idempotency-key";
import { isCancelled, sendWithProgress, postUpload } from "@/lib/upload-progress";
import { trayUpload } from "./tray-upload";
import { resolveDropped, takeDropped, type Dropped } from "@/lib/dropped-files";
import { ensureReadable } from "@/lib/unreadable-file";
import { addPlaceholder, belowTyped, announce, placeholderAtCaret, placeholderPosition, removePlaceholder, UploadPlaceholders } from "@/lib/upload-placeholders";
import { blockPaste, syncDomSelection, syncDomSelectionOnKey } from "@/lib/block-paste";
import { shortcutLetter } from "@/lib/keymap";
import { editorHtml, editorWords } from "@/lib/editor-html";
import { registerWords } from "@/lib/word-count";
import { fileBlock } from "@/lib/file-blocks";
import { useDatabaseEntries } from "./database-picker";
import { useMedia } from "./use-media";
import { TOUCH_PHONE_MEDIA } from "@/lib/phone-media";
import { checkDocument } from "./document-check";
import { LiveSource } from "./live-source";
import { claimStream } from "./stream-budget";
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
      <span className="plugin-slash-icon" style={{ fontSize: Math.round(size * 0.9) }} aria-hidden="true">
        {symbol}
      </span>
    );
  }
  return Icon;
}
// Rendered again only when its props change (#1314): the app around it
// renders for many reasons – opening the phone's navigation among them –
// and the editor with its block controls walks the whole document each
// time. Its parents hand it stable props (components/workspace-app.tsx).
export default memo(DocumentEditor);
function DocumentEditor({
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
  recordFields,
  onSourceClose,
  draft,
  captionNumbers = false,
  toolbarInPlace = false,
  place,
}: {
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
  // A journal day that is only a draft (lib/journal-days.ts): nothing is
  // stored until the person changes something; then ensure() creates the
  // day under this page id and generation (false: it opens another page).
  // A page made offline (#370) is a draft too: ensure() waits until the
  // offline queue created it. `journal`: a journal day (files need the
  // server there).
  draft?: { ensure: () => Promise<boolean>; journal?: boolean };
  // The draft of a template: it cannot hold a database of its own.
  templateDraft?: boolean;
  // A record's text: the properties of the record this person may read,
  // offered as "This record" after "@" and for "{{Name}}" (#2006).
  recordFields?: Pick<Field, "id" | "name" | "type">[];
  // "Als Markdown bearbeiten": the page as Markdown instead of the editor.
  source?: boolean;
  // Why the source can only be read (locked page …), if so.
  sourceNotice?: string;
  // Why task boxes cannot be ticked while not editable (#278): "Im
  // Lesemodus nicht änderbar"; without it a general note.
  readOnlyHint?: string;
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
  members: User[];
  state: string | null;
  html: string;
  generation: string;
  editable: boolean;
  // Saving state as a key (lib/save-status.ts), put into words where shown.
  onStatus: (v: SaveStatus) => void;
  onError: (v: string) => void;
  onHtml: (v: string) => void;
}) {
  const t = useT();
  // The link texts this person may read, as the server sent them (lib/link-labels.ts).
  useMemo(() => keepLinkTexts(html), [html]);
  const home: PagePlace = pages.find((p) => p.id === pageId) ?? place;
  const homeRef = useRef(home);
  homeRef.current = home;
  const workspaceId = home.workspace_id;
  const keyHints = useKeyboardHints();
  const locale = useLocale();
  const readOnlyHintRef = useRef(readOnlyHint);
  readOnlyHintRef.current = readOnlyHint;
  // On a phone the toolbar docks above the on-screen keyboard; a button at
  // its end closes the keyboard to see what it covered (#120).
  const keyboardOpen = useSoftKeyboard();
  const touchPhone = useTouchPhone();
  // "Formatierungsleiste" (#235, lib/toolbar-pref.ts): hidden, the text
  // menu offers the whole set; the row docked on a phone's keyboard stays.
  const toolbarShown = showsFormattingToolbar(useFormattingToolbar(), touchPhone);
  // While one works in a linked database of the page (a click or the focus
  // inside it), the toolbar has nothing to format and rests – out of sight
  // but keeping its place, so nothing moves (#1347). Back with the next
  // click or focus in the text. Not on a touch phone: there it is the
  // keyboard's row (with "hide keyboard").
  const [toolbarResting, setToolbarResting] = useState(false);
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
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
  // Its buttons as the person chose them (#292, lib/toolbar-layout.ts); on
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
  useEffect(() => () => void (writingEnds.current && clearTimeout(writingEnds.current)), []);
  // For the live channel's "ready" (its effect does not restart for it).
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  // The text the page came with shows at once (also a kept copy, see
  // lib/swr-cache.ts); the device's stored changes and the server's newer
  // ones merge into it as they arrive (applying a state twice is harmless).
  const doc = useMemo(() => {
    const created = new Y.Doc();
    try {
      if (state) Y.applyUpdate(created, from64(state), "remote");
    } catch {}
    return created;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, rowId]);
  // A newer state of the same document as a prop – the fresh answer after a
  // kept copy, the reload after a change – merges at once. Without this the
  // kept copy stayed on screen until the editor's own sync (after the live
  // channel opened, seconds later), and what one did meanwhile acted on the
  // old text: e.g. a formula changed elsewhere could not be deleted.
  const mergedState = useRef(state);
  useEffect(() => {
    if (!state || state === mergedState.current) return;
    mergedState.current = state;
    try {
      Y.applyUpdate(doc, from64(state), "remote");
    } catch {}
  }, [doc, state]);
  // One id per open editor: the live channel does not echo its own changes
  // and cursor moves back to it.
  const liveId = useMemo(() => crypto.randomUUID(), [pageId, rowId, generation]);
  const ready = useRef(false),
    dirty = useRef(false),
    // The device refused to store this document (no room, #370).
    notKept = useRef(false),
    inflight = useRef(false),
    // Live editing (lib/document-live.ts): local changes not yet stored,
    // whether the next save must carry the whole state (first save, after
    // an error), the push channel and the last full poll.
    pending = useRef<Uint8Array[]>([]),
    sendAll = useRef(true),
    // This document's store on the device, and whether it is marked as
    // holding unsent changes (components/unsent-rescue.ts, #943).
    stored = useRef<IndexeddbPersistence | null>(null),
    marked = useRef(false),
    // Its note for the sender in the background (#1561, components/unsent-sync.ts).
    writer = useRef<Writer | null>(null),
    // The server has a newer generation (409): nothing more is sent from
    // this editor; it is replaced by one of the new generation.
    outdated = useRef(false),
    live = useRef(false),
    lastPoll = useRef(0),
    // The live channel's "ready" brought what the server had (lib/document-catch-up.ts).
    caughtUp = useRef(false),
    saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    lastHtml = useRef(html),
    initial = useRef({ state, html }),
    // Draft days: whether the day exists, whether the person did something
    // (a key, a click, a paste …) and whether that changed the document.
    created = useRef(!draft),
    touched = useRef(false),
    changedByUser = useRef(false),
    creating = useRef<Promise<boolean> | null>(null),
    draftRef = useRef(draft);
  draftRef.current = draft;
  // The push channel and polling start once the day exists.
  const [liveOn, setLiveOn] = useState(!draft);
  // Creates the draft day once (several callers may ask at the same time).
  const ensureCreated = useCallback(async () => {
    if (created.current || !draftRef.current) return true;
    // The text as it is now (onHtml runs at most once a second): an entry
    // written offline sends it along (#333).
    currentHtml.current();
    creating.current ??= draftRef.current.ensure().then(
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
  }, []);
  // "/" menu: typed in the text (inline) or opened from the toolbar (button,
  // with its own search field). `from` is where the "/" sits; `sub` is the
  // entry whose second level (the callout kinds) is open.
  const [slash, setSlash] = useState<{
      from: number;
      held?: HeldRange;
      mode: "inline" | "button";
      query: string;
      // Opened with a finger (#298): the search field waits for a tap, so
      // the list scrolls right away and no keyboard comes up.
      touch?: boolean;
      sub?: string | null;
    } | null>(null),
    [slashActive, setSlashActive] = useState(0),
    [link, setLink] = useState(false),
    [linkUrl, setLinkUrl] = useState(""),
    [linkError, setLinkError] = useState(false),
    // The link's text, edited together with its address (#530).
    [linkText, setLinkText] = useState(""),
    [linkEdit, setLinkEdit] = useState<(LinkTarget & { held: HeldRange }) | null>(null),
    [diagram, setDiagram] = useState<DiagramTarget | null>(null),
    [drawio, setDrawio] = useState<DrawioTarget | null>(null),
    [math, setMath] = useState<MathTarget | null>(null),
    // The image being marked up (its node and attributes).
    [annotate, setAnnotate] = useState<{ image: HeldNode | null; src: string; original: string | null; annotations: string | null } | null>(null),
    [occlusion, setOcclusion] = useState<{ image: HeldNode | null; src: string; alt: string; value: string | null } | null>(null),
    // The note being written: an existing one (node) or a new one at `at`.
    [footnote, setFootnote] = useState<{ node: HeldNode | null; note: string; at: HeldRange; original: string } | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  // "Aus der Mediathek" (#947, components/media-picker.tsx).
  const [mediaPicker, setMediaPicker] = useState(false);
  // The table of contents: beside the text, or a popover where the text
  // column is too narrow for both (components/document-outline.tsx).
  // Open text comments in the margin beside the text (#387): the table of
  // contents gives way to them (components/inline-comments.tsx).
  const [commentMargin, setCommentMargin] = useState(false);
  const outline = useOutline(commentMargin && !embedded);
  const [, setTick] = useState(0);
  // The toolbar and menus follow the selection and the stored marks: at
  // most once per frame, however many transactions a keystroke brings
  // (input, input rules, the save's answer, decorations).
  const tickFrame = useRef(0);
  const tickSoon = useRef(() => {});
  tickSoon.current = () => {
    if (tickFrame.current) return;
    tickFrame.current = requestAnimationFrame(() => {
      tickFrame.current = 0;
      setTick((t) => t + 1);
    });
  };
  useEffect(() => () => cancelAnimationFrame(tickFrame.current), []);
  // The document as HTML (for the page's export and presentation, and the
  // pages it links): not on every keystroke but at most once a second, and
  // only the blocks that changed (lib/editor-html.ts). The server makes its
  // own from the saved state.
  const htmlStale = useRef(false),
    htmlTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const currentHtml = useRef(() => lastHtml.current);
  useEffect(() => () => clearTimeout(htmlTimer.current), []);
  const [references, setReferences] = useState(false),
    [referenceQuery, setReferenceQuery] = useState(""),
    [embed, setEmbed] = useState(false),
    [embedUrl, setEmbedUrl] = useState(""),
    [embedBusy, setEmbedBusy] = useState(false);
  // The embed being looked up; closing the dialog gives it up.
  const embedRun = useRef(0);
  const closeEmbed = () => {
    embedRun.current++;
    setEmbedBusy(false);
    setEmbed(false);
  };
  // The mention dialog was opened by typing "@" (not from the "/" menu):
  // Escape, or Enter without a hit, types the "@" and the search instead.
  const referenceByAt = useRef(false);
  // Opened by "/Seitenlink als Karte" (#1000): a page or record picked is
  // inserted as a card; any other opening of the dialog clears it.
  const referenceAsCard = useRef(false);
  // Opened by "/Eigenschaft eines Eintrags" (#1885): records only, and one
  // picked goes on to its properties.
  const [referenceProperty, setReferenceProperty] = useState(false);
  useEffect(() => {
    if (references) return;
    referenceAsCard.current = false;
    setReferenceProperty(false);
  }, [references]);
  // …in a task's line (#997, #998): people first, a person picked is who
  // the task is given to (lib/task-assignee.ts), not a mention in its text.
  const [referenceTask, setReferenceTask] = useState(false);
  // The key of the last keydown: Android's on-screen keyboards report
  // "Unidentified", so "@" and "/" open their menus from the text (#207).
  const lastKey = useRef("");
  const boardSearchField = useRef<HTMLInputElement>(null);
  const [boardPicker, setBoardPicker] = useState(false),
    [boardSearch, setBoardSearch] = useState("");
  const creatingBoard = useOnce();
  const [voice, setVoice] = useState(false);
  const [clipping, setClipping] = useState(false);
  const [citeOpen, setCiteOpen] = useState(false);
  // "Autoren anzeigen": who wrote what, as colours (lib/authorship.ts).
  const [authorsOn, setAuthorsOn] = useState(false),
    [authorPeople, setAuthorPeople] = useState<Record<string, string>>({}),
    [authorShares, setAuthorShares] = useState<AuthorShares["shares"]>([]);
  const authorFetch = useRef({ at: 0, unknown: "" });
  const authorSharesRef = useRef((_result: AuthorShares) => {});
  // The writing assistant (components/ai-writer.tsx): its panel and what it
  // works on. Hidden without the feature, disabled on pages the AI may not
  // read.
  const [aiRequest, setAiRequest] = useState<AiWriterRequest | null>(null);
  const aiWrite = useAiAvailability("write", pageId, { device: true });
  // "Lernkarten erstellen" from a selection (components/study/ai-cards.tsx).
  // "Mit KI auswerten" on an image (#1536): the image's position.
  const aiImages = useAiAvailability("images", pageId);
  const [aiPicture, setAiPicture] = useState<number | null>(null);
  const aiCards = useAiAvailability("flashcards", pageId);
  const aiSummarize = useAiAvailability("summarize", pageId, { device: true });
  // Results of a voice note's transcript, the page or a selection
  // (components/ai-results.tsx, #1317).
  const aiActions = useAiAvailability("actions", pageId);
  const aiWorkspace = useAi().workspaceId;
  const hiddenModules = useHiddenModules();
  // Comments hidden (#794, by the person or for the instance): no comment
  // bar, margin or highlights and no way to comment.
  const commentsShown = !hiddenModules.includes("comments");
  const [transcriptActions, setTranscriptActions] = useState<AiResultsRequest | null>(null);
  // "Ergebnisse ableiten" from the page menu (components/workspace-app.tsx)
  // and the inbox notice of results prepared after a recording
  // ("&results=1", lib/page-location.ts).
  useEffect(() => {
    if (embedded || rowId || !aiWorkspace) return;
    const ask = (event: Event) => {
      if ((event as CustomEvent<{ pageId?: string }>).detail?.pageId === pageId) setTranscriptActions({ source: { kind: "page", pageId } });
    };
    window.addEventListener("flowplan:extract-results", ask);
    if (parsePageLocation(location.hash)?.results && parsePageLocation(location.hash)?.pageId === pageId) {
      setTranscriptActions({ source: { kind: "page", pageId } });
      history.replaceState(history.state, "", pageLocationHash({ pageId }));
    }
    return () => window.removeEventListener("flowplan:extract-results", ask);
  }, [embedded, rowId, pageId, aiWorkspace]);
  const aiBlockedHint = useAiBlockedHint();
  const aiWriteRef = useRef(aiWrite);
  aiWriteRef.current = aiWrite;
  // ⌘J, the text menu and /ki: the selection, else the current line, else
  // (an empty line) a free prompt.
  const openAi = useRef((_prompt?: boolean) => {});
  // "Vorschlagen": changes become suggestions others can accept or reject.
  const [suggesting, setSuggesting] = useState(false);
  const suggestingRef = useRef(false);
  suggestingRef.current = suggesting && editable;
  const [suggestionList, setSuggestionList] = useState(false);
  // Accepted or rejected, a suggestion's row goes: the same button of the next
  // one has the focus, after the last one the text (not on a touch screen,
  // where that opens the keyboard).
  const suggestionBar = useRef<HTMLDivElement>(null);
  const suggestionButton = useRef("");
  const nextSuggestion = useNextRow(() => {
    const buttons = suggestionBar.current?.querySelectorAll<HTMLElement>(`.suggestion-actions ${suggestionButton.current || "button"}`);
    const text = editor && !editor.isDestroyed ? editor.view.dom : null;
    return buttons?.length || !text || opensKeyboard(text) ? buttons : [text];
  });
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
  // The linked view's sources, sorted by space, twins named apart (#520).
  const linkedSources = useDatabaseEntries(useMemo(() => pages.filter((p) => p.kind === "database" && !p.deleted_at), [pages]), { pages });
  const linkedShown = linkedSources.filter((d) => `${d.label} ${d.space}`.toLowerCase().includes(linkedSearch.trim().toLowerCase()));
  const colorSelection = useRef<HeldRange | null>(null);
  const colorChain = () => {
    const saved = editor && colorSelection.current ? heldRange(editor.state, colorSelection.current) : null,
      chain = editor?.chain().focus();
    return saved ? chain?.setTextSelection(saved) : chain;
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
  // this page (of a record: below the record, #231) – a single text block its title, a toggle its title and
  // content, other blocks its content – and a link to the new page takes
  // their place, in one step (undo brings the blocks back; the page stays).
  const turnIntoPage = useRef(async (_positions: number[]) => {});
  turnIntoPage.current = async (positions: number[]) => {
    if (!editor || editor.isDestroyed) return;
    const host = homeRef.current;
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
      content = first.content.content as PMNode[];
    } else title = first.textContent.replace(/\s+/g, " ").trim();
    title = title.slice(0, 200) || t("Ohne Titel", "Untitled");
    // A record just made has to be on the server before a page goes below it.
    if (rowId && !(await ensureCreated())) return;
    const created = await api<{ id: string }>("/api/command", {
      action: "page.create",
      workspaceId: host.workspace_id,
      spaceId: host.space_id,
      parentId: host.id,
      ...(rowId ? { parentRowId: rowId } : {}),
      title,
      kind: "document",
    });
    if (content.length) {
      const { prosemirrorJSONToYDoc } = await import("@tiptap/y-tiptap");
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
  // renames (lib/link-titles.ts).
  const addSubPage = useRef(async () => {});
  addSubPage.current = async () => {
    const creator = subPageCreator();
    if (!editor || editor.isDestroyed || !creator) return;
    const before = editor.state.doc,
      at = editor.state.selection.from;
    let created: { id: string; title: string } | null = null;
    try {
      created = await creator.create(pageId, rowId ?? null);
    } catch (error) {
      onError((error as Error).message);
      return;
    }
    if (!created || editor.isDestroyed) return;
    const link = ownLink(`/#page=${created.id}`, created.title);
    // Typed on meanwhile: where the cursor is now.
    const chain = editor.chain().focus();
    (editor.state.doc === before ? chain.insertContentAt(at, link) : chain.insertContent(link)).run();
    if (navigator.onLine)
      await Promise.race([flushOpenDocuments().catch(() => undefined), new Promise((done) => setTimeout(done, 4000))]);
    creator.open(created.id, editor.isDestroyed ? null : editor.view.dom);
  };
  // "In Datenbank umwandeln" (#118): the table around the cursor becomes a
  // database below this document (the server creates it with its records);
  // an embedded view of it takes the table's place in one step, so undo
  // brings the table back – the database stays.
  const canCreatePages = useCanCreatePages();
  const [convertingTable, setConvertingTable] = useState(false);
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
    try {
      const created = await api<{ id: string; view: import("@/lib/types").View }>("/api/command", {
        action: "table.toDatabase",
        pageId,
        ...(rowId ? { rowId } : {}),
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
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setConvertingTable(false);
    }
  }
  // The spreadsheet card being converted to a table (#790).
  const [sheetToTable, setSheetToTable] = useState<{ pos: number; card: PMNode } | null>(null);
  const linkedContext = useRef<LinkedEditorContext>(null!);
  linkedContext.current = {
    pageId,
    rowId,
    userId,
    pages,
    members,
    generation,
    update: () => bytesTo64(Y.encodeStateAsUpdate(doc)),
    receive: (state) => Y.applyUpdate(doc, from64(state), "remote"),
  };
  // Names for reaction tooltips (read by the reactions plugin).
  const memberNames = useRef(new Map<string, string>());
  memberNames.current = new Map(members.map((m) => [m.id, m.name]));
  // The page's "Number captions" switch (not in record documents).
  const numberCaptions = !rowId && captionNumbers;
  const captionsNumbered = useRef(numberCaptions);
  captionsNumbered.current = numberCaptions;
  // The record this text belongs to, for its own values in it (#2006).
  const ownRecord = useMemo<OwnRecord | null>(
    () => (rowId && recordFields ? { pageId, rowId, fields: recordFields.filter(suitableProperty) } : null),
    [pageId, rowId, recordFields],
  );
  // In a template's draft "{{Name}}" stays: it is filled in when a record is made.
  const typedRecord = useRef<OwnRecord | null>(null);
  typedRecord.current = templateDraft ? null : ownRecord;
  const syncedContext = useRef<SyncedContext>(null!);
  syncedContext.current = { userId, place: home, pages, members, editable, onError };
  // The meeting block (#199, components/meeting-block.tsx).
  const meetingContext = useRef<MeetingContext>(null!);
  meetingContext.current = {
    userId,
    pageId,
    rowId,
    workspaceId,
    members,
    editable,
    onError,
    copyLink: (pos) => void copyBlockLink.current(pos),
  };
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
  const openFootnote = useRef((_target: FootnoteEdit) => {});
  // The dialog of a date chip (#983): where the chip is (mapped through
  // every change, also others' while the dialog is open) and its value.
  const [dateChip, setDateChip] = useState<{ pos: number; value: DateChipValue } | null>(null);
  const dateChipPos = useRef(-1);
  const dateChipNode = useRef<HeldNode | null>(null);
  const openDateChip = useRef((_pos: number) => {});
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
  const mentionSpace = home.space_id;
  const mentionTagChoices = useMemo(() => tagsForPage(allMentionTags, mentionSpace), [allMentionTags, mentionSpace]);
  const createMentionTag = async (name: string) => {
    const host = homeRef.current;
    try {
      // A new tag of the page's space, as one added in its properties bar;
      // the server checks the rights (tag.save).
      const made = await api<{ id: string }>("/api/command", { action: "tag.save", workspaceId: host.workspace_id, name, spaceId: host.space_id ?? null });
      window.dispatchEvent(new Event("flowplan:pages-changed"));
      return { id: made.id, name };
    } catch (error) {
      onError((error as Error).message);
      return null;
    }
  };
  const slashState = useRef(slash);
  slashState.current = slash;
  const slashActiveRef = useRef(slashActive);
  slashActiveRef.current = slashActive;
  const slashItems = useRef<SlashItem[]>([]);
  // Block extensions of the workspace (lib/plugins.ts) for the block menu.
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  useEffect(() => {
    if (!editable || !pageId || !liveOn) return;
    let live = true;
    void pagePlugins(pageId).then((list) => live && setPlugins(list));
    return () => {
      live = false;
    };
  }, [pageId, editable, liveOn]);
  const pluginCommands = useMemo(
    () =>
      plugins.flatMap((plugin) =>
        plugin.blocks.map((block) => ({
          plugin,
          block,
          icon: block.icon && !/[a-z0-9]/i.test(block.icon) ? emojiIcon(block.icon) : PuzzlePiece,
        })),
      ),
    [plugins],
  );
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
  const uploadFile = useRef(async (_file: File, _caption?: { text: string; href: string }) => {});
  // Dropped or pasted files, a package zipped and a folder refused (#799).
  const uploadDropped = useRef((_dropped: Dropped) => {});
  const slashPick = useRef((_index: number) => {});
  const slashBack = useRef(() => {});
  // Keeps the typed query in step with the text; leaving the "/…" word,
  // a line break or a query without any match closes the menu.
  const slashFollow = useRef((current: TiptapEditor) => {
    const menu = slashState.current;
    if (menu?.mode !== "inline") return;
    const word = followSlash(current.state, menu);
    if (!word) return setSlash(null);
    if (word === menu) return;
    // Typing on leaves a second level: the matches cover every entry.
    const typed = word.query !== menu.query;
    setSlash({ ...menu, ...word, sub: typed ? null : menu.sub });
    if (typed) setSlashActive(0);
  });
  // Block links (#88): copy the link of a block, paste one as "Page › text".
  const copyBlockLink = useRef(async (_pos: number) => {});
  const pasteBlockLink = useRef(async (_target: BlockTarget) => {});
  const editor = useEditor(
    {
      immediatelyRender: false,
      editable,
      extensions: [
        SafeCommands,
        PlainTextCopy,
        NativeUndo,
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
        FlowTaskItem.configure({ nested: true, translate: t, onStatusMenu: (pos, anchor, state) => setStatusMenu({ task: holdNode(state, pos), anchor }), readOnlyHint: () => readOnlyHintRef.current || t("Nicht änderbar", "Cannot be changed") }),
        ListTidy,
        // Last of the Tab handlers: Tab never leaves the text (#254).
        TabStaysInText,
        // The people a task is given to (#998) by their current name and picture.
        TaskDue.configure({
          person: (id) => {
            const name = memberNames.current.get(id);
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
          enabled: () => suggestingRef.current,
          user: () => ({
            id: userId,
            name: memberNames.current.get(userId) || t("Jemand", "Someone"),
          }),
        }),
        BlockReactionAttribute,
        // Stable block ids and their links (#88).
        BlockIdAttribute,
        BlockIds,
        HeadingLinks.configure({ copy: (pos) => void copyBlockLink.current(pos), enabled: () => !embedded }),
        BlockReactions.configure({
          userId,
          names: () => memberNames.current,
        }),
        CaptionedTable.configure({ resizable: true }),
        WideTables,
        TableRow,
        TableCell,
        TableHeader,
        // Images are resized by their side handles, keeping proportions.
        // Uploaded images show their blurred placeholder while they load.
        // Cropped or turned images (#804) in a box of their own.
        AnnotatedImage.extend({
          addNodeView() {
            const render = this.parent?.();
            const resize = this.options.resize && this.options.resize.enabled ? this.options.resize : false;
            // The handles come and go with writing (#1991): a page opened
            // for reading is written in later, with the same views.
            return handlesWhileEditable(viewedImageNodeViews(
              imagePlaceholderView(render ? commentMarkedNodeView(render, "img") : null),
              commentMarkedNodeView(viewedImageNodeView(resize && { directions: resize.directions as never, minWidth: resize.minWidth }, this.options.HTMLAttributes), "img"),
            ));
          },
        }).configure({
          allowBase64: false,
          // Loaded when they come near the screen, decoded off the main
          // thread (components/image-view-node.ts LAZY_IMAGE).
          HTMLAttributes: LAZY_IMAGE,
          resize: {
            enabled: true,
            directions: ["left", "right", "bottom-left", "bottom-right"],
            minWidth: 60,
            alwaysPreserveAspectRatio: true,
          },
        }),
        // Captions below images, tables and code (lib/block-captions.ts),
        // numbered when the page says so.
        BlockCaptions.configure({ numbered: () => captionsNumbered.current }),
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
        TextAlign.extend({
          addKeyboardShortcuts() {
            const { "Mod-Shift-l": _left, ...rest } = this.parent?.() || {};
            return rest;
          },
        }).configure({ types: ["heading", "paragraph"] }),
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
        ...pageBlockNodes(pageId, rowId),
        // Live embeds of pages and sections (#809): the content loads on demand.
        PageEmbedNodeView.configure({ pageId, pages: () => linkedContext.current?.pages ?? [] }),
        PluginBlockView.configure({ pageId, rowId, title: () => linkedContext.current?.pages.find((p) => p.id === pageId)?.title || "" }),
        // The workflow button (#168): starts a workflow with a manual trigger.
        WorkflowButtonView.configure({ pageId, workspaceId: () => homeRef.current.workspace_id }),
        Mention,
        // Read only, a button for the person's card (#2081).
        PersonMentionButtons.configure({ people: mentionPeople, attributes: PERSON_BUTTON }),
        // Page links as chips (#466): one piece of the text.
        PageLink,
        // Tags in the text (#984): chips in the tag's look that open its pages.
        TagMentionView,
        // Properties of records (#1885): their current values, a click opens the record.
        RecordValueView,
        // "{{Name}}" typed in a record's text: its own property (#2006).
        RecordValueInput.configure({ record: () => typedRecord.current }),
        // Dates (#983): a click opens the chip's dialog.
        DateChip.configure({ onOpen: (pos) => openDateChip.current(pos) }),
        // The linked page's or record's own icon in front of the link (#96).
        PageLinkIcons,
        // Vocabulary terms (#1799): marked as shown, never in the document;
        // a term's own record does not mark itself.
        VocabularyMarks.configure({ skip: rowId || undefined, space: () => homeRef.current.space_id }),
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
          ...tabIconOptions,
          storageKey: embedded || !pageId ? null : toggleDocumentKey(userId, pageId, rowId),
          onTabDeleted: (title, undo) => showUndo(t(`Tab „${title}“ gelöscht`, `Tab “${title}” deleted`), undo),
        }),
        Tab.configure(tabIconOptions),
        withPdfView(Media, { pageId, rowId }),
        // Images and links that name a renamed file show its current name (#1143).
        LiveFileNames,
        LinkCard,
        // A mail from the mail client (docs/specs/mail.md "Mail cards").
        mailCardNode(t),
        linkedDatabaseNode(() => linkedContext.current),
        syncedBlockNode(() => syncedContext.current),
        meetingNode(() => meetingContext.current),
        MeetingSummary,
        MeetingAgenda,
        MeetingTranscriptView,
        MeetingSegmentNode,
        MeetingCiteView,
        whiteboardEmbedNode(),
        // Handwriting; in a record's document the ink is the record's (#812).
        drawBlockNode({ pageId, rowId: rowId || "", enabled: true }),
        Footnote.configure({ edit: (target) => openFootnote.current(target) }),
        BlockDirectionExtension.configure({ auto: true }),
        HeadingLevels,
        BlockColorAttribute,
        // Folding headings, per person and device (not in a synced block).
        HeadingFolds.configure({ pageId, rowId, enabled: !embedded }),
        Collaboration.configure({ document: doc }),
        RemoteSelection,
        collaborationCursors({ pageId, rowId, generation }, liveId),
        inlineCommentExtension(generation),
        CitationView,
        BibliographyView,
        Authorship.configure({ onShares: (result) => authorSharesRef.current(result) }),
        // Marks the text the writing assistant works on (lib/ai/target.ts) and
        // briefly what it inserted (lib/ai/insert.ts).
        Extension.create({ name: "aiTarget", addProseMirrorPlugins: () => [aiTargetPlugin, aiInsertedPlugin] }),
        // An open dialog's marks on the page are no edits (lib/dialog-marks.ts).
        Extension.create({ name: "dialogMarks", addProseMirrorPlugins: () => [dialogMarksPlugin()] }),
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
        transformPastedHTML: (html) => mathFromPastedHtml(listsFromWordHtml(withoutVocabularyMarks(html))),
        attributes: {
          class: "document-editor",
          "aria-label": t("Dokumentinhalt", "Document content"),
          // Tab indents. (In a record Escape closes it.)
          ...(!embedded && !rowId && { "aria-description": t("Esc, Esc, Tab verlässt den Text", "Esc, Esc, Tab leaves the text") }),
        },
        // With the on-screen keyboard docked, the caret stays above it and
        // its toolbar (#181, components/keep-caret.ts).
        handleScrollToSelection: (view) => keepCaretAboveKeyboard(view),
        // The caret moved by a key just before ⌘V/⌘C/⌘X, or by a click just
        // before a key (lib/block-paste.ts).
        handleDOMEvents: {
          paste: syncDomSelection,
          copy: syncDomSelection,
          cut: syncDomSelection,
          keydown: syncDomSelectionOnKey,
        },
        // Images and files from the clipboard or dropped on the page are
        // uploaded and inserted where the caret is.
        // The handlers below ask the view whether one may write, never the
        // component: the editor keeps the functions it was made with, and a
        // page opened for reading or locked is written in later (#1928).
        handlePaste: (_view, event, slice) => {
          const data = event.clipboardData;
          const files = [...(data?.files || [])];
          // A picture or another block that is still selected stays: what is
          // pasted goes into a new line below it (as lib/insert-below.ts).
          const chosen = _view.state.selection;
          if (_view.editable && !files.length && chosen instanceof NodeSelection && chosen.node.isBlock && chosen.node.isAtom && data?.types.length) {
            const line = _view.state.schema.nodes.paragraph.create();
            const parent = chosen.$from.parent;
            if (parent.canReplaceWith(chosen.$from.index() + 1, chosen.$from.index() + 1, line.type)) {
              const tr = _view.state.tr.insert(chosen.to, line);
              _view.dispatch(tr.setSelection(TextSelection.create(tr.doc, chosen.to + 1)));
            }
          }
          // Answers copied from ChatGPT & co. as text: formulas, lists and
          // tables formatted (rich HTML from a page goes the usual way).
          const plain = data?.getData("text/plain") || "";
          const rich = data?.getData("text/html") || "";
          // A block link of this Flowplan: a link with "Page › text" (#88).
          const blockLink = _view.editable && !files.length ? parseBlockLink(plain, location.origin) : null;
          if (blockLink && _view.state.selection.$from.parent.type.name !== "codeBlock") {
            event.preventDefault();
            void pasteBlockLink.current(blockLink);
            return true;
          }
          // A Nextcloud share link (#1274) of a listed server, pasted alone
          // into an empty paragraph: its embed card.
          const cloudShare = _view.editable && !files.length && /^\S+$/.test(plain.trim()) ? nextcloudShareOf(plain, nextcloudConsentState().servers ?? []) : null;
          const pasteParent = _view.state.selection.$from.parent;
          if (cloudShare && pasteParent.type.name === "paragraph" && pasteParent.content.size === 0 && _view.state.selection.empty) {
            event.preventDefault();
            const media = _view.state.schema.nodes.media.create({ src: cloudShare.url, kind: "nextcloud", title: cloudShare.file });
            _view.dispatch(_view.state.tr.replaceSelectionWith(media).scrollIntoView().setMeta("uiEvent", "paste"));
            return true;
          }
          if (
            _view.editable &&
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
          // (lib/block-paste.ts).
          const blocks = _view.editable && !files.length ? blockPaste(_view.state, slice) : null;
          if (blocks) {
            event.preventDefault();
            _view.dispatch(blocks.setMeta("paste", true).setMeta("uiEvent", "paste"));
            return true;
          }
          if (!_view.editable || !files.length) return false;
          // Copied web content brings text along; then paste it as usual.
          if (data?.getData("text/plain").trim()) return false;
          event.preventDefault();
          uploadDropped.current(takeDropped(data));
          return true;
        },
        handleDrop: (view, event, _slice, moved) => {
          // Folders apart (#799): a Pages package goes up zipped.
          const dropped = takeDropped(event.dataTransfer);
          // A region of a PDF from the side panel (#392, lib/pdf-clip.ts).
          const clip = view.editable && !moved ? getClip(event.dataTransfer?.getData(CLIP_TYPE) || "") : null;
          if (clip) {
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (at) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at.pos))));
            event.preventDefault();
            void insertClip.current(clip);
            return true;
          }
          if (!view.editable || moved || !dropped.length) return false;
          event.preventDefault();
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (at)
            view.dispatch(
              view.state.tr.setSelection(
                Selection.near(view.state.doc.resolve(at.pos)),
              ),
            );
          uploadDropped.current(dropped);
          return true;
        },
        // Double-clicking a photo opens it for marking up.
        // "@" and "/" typed without a key that names them – Android's
        // on-screen keyboards, also inside an IME composition (#207): the
        // menus open as for the key. The "@" goes into the text first (the
        // keyboard has put it there) and comes out again once the
        // composition is over, as if the dialog had caught the key.
        handleTextInput: (view, from, to, text) => {
          const menu = view.editable ? typedMenu(view.state, from, to, text, lastKey.current) : null;
          lastKey.current = "";
          if (menu === "slash") {
            setSlash({ from, mode: "inline", query: "" });
            setSlashActive(0);
          } else if (menu === "mention") {
            referenceByAt.current = true;
            setReferenceTask(!!taskLineAt(view.state));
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
          if (!_view.editable || node.type.name !== "image") return false;
          setAnnotate({ image: holdNode(_view.state, nodePos), src: node.attrs.src, original: node.attrs.original, annotations: node.attrs.annotations });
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
            _view.editable &&
            aiWriteRef.current !== "hidden"
          ) {
            event.preventDefault();
            openAi.current();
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
            if (block) void copyBlockLink.current(block.pos);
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
          // (lib/mention-trigger.ts) – inside a word, as in an e-mail
          // address, it is typed.
          if (event.key === "@" && _view.editable && atOpensMention(_view.state)) {
            referenceByAt.current = true;
            setReferenceTask(!!taskLineAt(_view.state));
            setReferences(true);
            return true;
          }
          const menu = slashState.current;
          if (menu?.mode === "inline") {
            const count = slashItems.current.length;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              if (count)
                setSlashActive(
                  (i) => (i + (event.key === "ArrowDown" ? 1 : -1) + count) % count,
                );
              return true;
            }
            if ((event.key === "Enter" || event.key === "Tab") && count) {
              slashPick.current(slashActiveRef.current);
              return true;
            }
            // Right opens an entry's second level, Left returns from it.
            if (event.key === "ArrowRight" && !menu.sub && slashItems.current[slashActiveRef.current]?.children) {
              slashPick.current(slashActiveRef.current);
              return true;
            }
            if (event.key === "ArrowLeft" && menu.sub) {
              slashBack.current();
              return true;
            }
            // Escape closes the menu; the caret and the typed text stay.
            if (event.key === "Escape") {
              setSlash(null);
              return true;
            }
          }
          // The "/" stays in the text; what follows filters the menu.
          if (event.key === "/" && _view.editable && _view.state.selection.empty) {
            setSlash({ from: _view.state.selection.from, mode: "inline", query: "" });
            setSlashActive(0);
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
            lastHtml.current = editorHtml(editor.state.doc);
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
      // also where the caret stays put (lib/suggestions.ts).
      onTransaction: ({ transaction, appendedTransactions }) => {
        if ((!transaction.docChanged && !transaction.selectionSet) || changesSuggestions([transaction, ...appendedTransactions]))
          tickSoon.current();
      },
    },
    [doc],
  );
  // Comments hidden meanwhile (#794): the passages lose their highlights.
  useEffect(() => {
    if (!commentsShown && editor) setCommentHighlights(editor, [], null);
  }, [commentsShown, editor]);
  // Where the text starts below the editor's frame, for the stored text
  // shown while the editor loads next time (components/document-preview.tsx).
  useEffect(() => {
    if (!editor || embedded || rowId) return;
    const frame = requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      const writing = editor.view.dom.closest(".document-writing-surface"),
        surface = editor.view.dom.closest(".block-editor-surface");
      if (writing && surface) rememberTextOffset(editable, toolbarShown, surface.getBoundingClientRect().top - writing.getBoundingClientRect().top);
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, embedded, rowId, editable, toolbarShown]);
  // Leaving the page (#604): Tiptap's <EditorContent> resets the view's
  // node views as it unmounts, while the editor is still alive (it is
  // destroyed a tick later) – ProseMirror then draws the whole old document
  // anew, in the page, and the next read forced a style and layout pass
  // over it in the middle of the switch. The text leaves the page first
  // (this cleanup runs before the children's), so that redraw touches
  // nothing on screen. Mounted again (React's development double run), it
  // goes back to its place.
  const detached = useRef<{ dom: HTMLElement; parent: Node; next: Node | null } | null>(null);
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    const away = detached.current;
    if (away?.dom === dom && !dom.isConnected && away.parent.isConnected) away.parent.insertBefore(dom, away.next);
    detached.current = null;
    return () => {
      if (editor.isDestroyed || !dom.parentNode) return;
      detached.current = { dom, parent: dom.parentNode, next: dom.nextSibling };
      dom.remove();
    };
  }, [editor]);
  useEffect(() => {
    if (editor && !editor.isDestroyed) refreshCaptions(editor.view);
  }, [editor, numberCaptions]);
  // Escape for the "/" menu beside the caret and a calculation hint: ahead
  // of the dialog of a record, which would close.
  useEffect(() => {
    if (!editor || !editable) return;
    return takeTextEscape(
      () => (editor.isDestroyed ? null : editor.view),
      () => slashState.current?.mode === "inline" || calcHintShown(editor.state),
    );
  }, [editor, editable]);
  // The caret follows the keyboard as it comes up and moves (#181).
  useEffect(() => {
    if (!editor || editor.isDestroyed || !editable || !keyboardOpen) return;
    return followKeyboard(editor.view);
  }, [editor, editable, keyboardOpen]);
  // A page just created from the "Diagramm-Seite" template: draw.io opens
  // for its empty diagram as soon as the content is in the editor (the
  // Yjs binding fills it a moment after the editor exists).
  useEffect(() => {
    if (!editor || editor.isDestroyed || !editable || rowId || embedded || !drawioEditor() || !drawioOpenQueued(pageId)) return;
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
    if (open()) return;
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
  // Who wrote what: the people behind the sessions, from the server (only
  // for people who may read the page); this session counts as oneself.
  const loadAuthors = useCallback(async () => {
    if (!editor || editor.isDestroyed) return;
    authorFetch.current.at = Date.now();
    const params = new URLSearchParams({ page: pageId });
    if (rowId) params.set("row", rowId);
    const response = await fetch(`/api/document-authors?${params}`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(serverMessage(data.error) || t("Autoren konnten nicht geladen werden.", "Authors could not be loaded."));
    const names: Record<string, string> = Object.fromEntries(
      (data.people as { id: string; name: string }[]).map((p) => [p.id, p.name]),
    );
    names[userId] ||= memberNames.current.get(userId) || t("Du", "You");
    setAuthorPeople(names);
    if (editor.isDestroyed) return;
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
  }, [editor, pageId, rowId, userId, doc]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (!authorsOn) {
      if (authorshipKey.getState(editor.state)?.info)
        editor.view.dispatch(editor.state.tr.setMeta(authorshipKey, { info: null }));
      setAuthorShares([]);
      return;
    }
    loadAuthors().catch((e) => {
      setAuthorsOn(false);
      onError((e as Error).message);
    });
  }, [authorsOn, editor, loadAuthors]);
  authorSharesRef.current = ({ shares, unknown }) => {
    setAuthorShares(shares);
    // Sessions of others that arrived meanwhile: ask again (at most every 5 s).
    const key = [...unknown].sort().join(",");
    if (unknown.length && key !== authorFetch.current.unknown && Date.now() - authorFetch.current.at > 5000) {
      authorFetch.current.unknown = key;
      void loadAuthors().catch(() => {});
    }
  };
  // The page menu's "Autoren anzeigen".
  useEffect(() => {
    if (embedded || rowId) return;
    const toggle = (event: Event) => {
      if ((event as CustomEvent).detail === pageId) setAuthorsOn((on) => !on);
    };
    window.addEventListener("flowplan:authors", toggle);
    return () => window.removeEventListener("flowplan:authors", toggle);
  }, [pageId, rowId, embedded]);
  // Changes of others, from the push channel or a save/poll answer.
  const applyRemote = useCallback(
    (state: string) => {
      Y.applyUpdate(doc, from64(state), "remote");
    },
    [doc, editor],
  );
  const notSaved = useNotSaved();
  const saveAgain = useRef(() => {});
  const sync = useCallback(async () => {
    // Signed out: the changes wait on this device until the next sign-in.
    if (!editor || !ready.current || inflight.current || outdated.current || !navigator.onLine || sessionEnded())
      return;
    // A draft day: nothing to poll; created by the first change the person made.
    if (!created.current && !(dirty.current && editable && changedByUser.current)) return;
    // Pictures added offline are uploaded first (components/offline-queue.tsx):
    // the shared document never points at a file the server lacks (#370).
    if (hasPendingUploads(pageId)) return;
    inflight.current = true;
    // A cursor waiting to go out rides along with this save (#418).
    let ride: Ride | null = null;
    // Something is waiting to be saved; otherwise this only checks.
    const unsaved = editable && dirty.current;
    try {
      if (!created.current) {
        if (!(await ensureCreated())) return;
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
          const result = await api<{ state: string; peers?: CursorPeer[] }>("/api/command", {
            action: rowId ? "row.document.sync" : "document.sync",
            rowId,
            pageId,
            generation,
            update: bytesTo64(update),
            vector: bytesTo64(Y.encodeStateVector(doc)),
            client: liveId,
            ...(ride ? { presence: ride.presence } : {}),
          }, accountHeaders());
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
        notSaved.clear();
        onStatus(dirty.current ? "unsaved" : "saved");
      } else {
        // A hidden tab does not check (#383): the check follows once it is
        // shown again (visibilitychange below). Saves still go out.
        if (document.visibilityState === "hidden") return;
        // With the live channel open, changes arrive by push; the full
        // check (new document version, missed updates) runs less often.
        if (live.current && Date.now() - lastPoll.current < 20_000) return;
        lastPoll.current = Date.now();
        // Only what this editor lacks (components/document-check.ts).
        // Unchanged it is the same object, and its state was applied already.
        const result = await checkDocument(doc, { pageId, rowId, generation });
        if (result !== lastChecked.current) {
          lastChecked.current = result;
          // A restored or guest-edited document has a new CRDT identity. The parent
          // remounts this editor with that generation; merging it into this one duplicates content.
          if (result.generation !== generation) {
            onStatus("reloading");
            return;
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
      if (unsaved) {
        dirty.current = true;
        sendAll.current = true;
      } else {
        // Only the check failed: asked again with the next tick.
        checkPending.current = true;
        lastPoll.current = 0;
      }
      // A new generation of the document (a version restored meanwhile,
      // #943): the changes stay in this device's store (marked unsent) and
      // go to the server once the editor of the new generation opens
      // (components/unsent-rescue.ts). The page is loaded anew.
      if (e instanceof ApiError && e.status === 409 && created.current) {
        const now = await apiIfChanged<{ generation?: string }>(rowId ? `/api/pages/${pageId}/rows/${rowId}` : `/api/pages/${pageId}`).catch(() => null);
        if (now?.generation && now.generation !== generation) {
          outdated.current = true;
          onStatus("reloading");
          window.dispatchEvent(new Event("flowplan:pages-changed"));
          return;
        }
      }
      // Server briefly away (e.g. restarting): the changes stay here and
      // go out with the next try, without an error message.
      const away = !navigator.onLine || isTransient(e);
      // Signed out: the banner says it once; the text stays here (IndexedDB).
      // Locked (a protection or a journal PIN): the lock screen follows
      // (components/unlock-watch.ts); the text stays here, marked unsent,
      // and goes out after the next unlock.
      if (sessionEnded() || (e instanceof ApiError && e.status === 423)) onStatus("unsaved");
      else {
        // Offline with nothing of one's own waiting: only the check failed,
        // the server has everything ("Gespeichert", #1990).
        const waiting = unsaved || marked.current || pending.current.length > 0 || !!draftRef.current;
        onStatus(!navigator.onLine ? (notKept.current ? "not-kept" : waiting ? "saved-offline" : "saved") : away || !unsaved ? "retrying" : "failed");
        if (!away && unsaved) notSaved.show("text", (e as Error).message, () => saveAgain.current());
        else if (!away) onError((e as Error).message);
      }
    } finally {
      ride?.done(null);
      inflight.current = false;
      // Typing went on during the request: send the rest right away.
      if (dirty.current && editable && navigator.onLine && !sendAll.current)
        saveSoon.current();
    }
  }, [doc, editor, editable, pageId, rowId, generation, liveId, applyRemote, onStatus, onError, ensureCreated, notSaved]);
  saveAgain.current = () => void sync();
  // Changes go out shortly after typing instead of on the next interval.
  const saveSoon = useRef(() => {});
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
  const liveKey = `${pageId}:${rowId || ""}:${generation}`;
  const firstUnsaved = useRef(0);
  // When the save waiting in saveTimer goes out (lib/cursor-ride.ts).
  const saveAt = useRef(0);
  useEffect(() => registerSave(liveId, () => (saveTimer.current ? saveAt.current : Infinity)), [liveId]);
  saveSoon.current = () => {
    const now = Date.now();
    if (audienceOthers(liveKey)) {
      if (saveTimer.current) return;
      saveAt.current = now + SAVE_SOON_MS;
      saveTimer.current = setTimeout(() => {
        saveTimer.current = undefined;
        void sync();
      }, SAVE_SOON_MS);
      return;
    }
    if (!saveTimer.current) firstUnsaved.current = now;
    clearTimeout(saveTimer.current);
    const wait = Math.max(0, Math.min(SAVE_ALONE_PAUSE_MS, firstUnsaved.current + SAVE_ALONE_MAX_MS - now));
    saveAt.current = now + wait;
    saveTimer.current = setTimeout(() => {
      saveTimer.current = undefined;
      void sync();
    }, wait);
  };
  useEffect(() => () => clearTimeout(saveTimer.current), []);
  // Someone else opened the document: what waits goes out now.
  useEffect(() => {
    const joined = (e: Event) => {
      const { key, open } = (e as CustomEvent<LiveState>).detail;
      if (key !== liveKey || !open || !saveTimer.current) return;
      clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
      void sync();
    };
    window.addEventListener(AUDIENCE_EVENT, joined);
    return () => window.removeEventListener(AUDIENCE_EVENT, joined);
  }, [liveKey, sync]);
  // A change beyond typing (a task ticked off, its status, a block moved):
  // what was typed before goes out first, in a save of its own. The server
  // tells "ticked off now" from "written already done" by comparing two
  // saves (lib/doc-tasks.ts), which one merged save would hide.
  useEffect(() => {
    if (!editor) return;
    const before = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged || !saveTimer.current) return;
      if (transaction.steps.every((step) => step instanceof ReplaceStep)) return;
      clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
      void sync();
    };
    editor.on("beforeTransaction", before);
    return () => {
      editor.off("beforeTransaction", before);
    };
  }, [editor, sync]);
  // Uploads of this page done, or the page created (#370): what waited goes out.
  useEffect(
    () =>
      onPendingChange(() => {
        if (hasPendingUploads(pageId) || isPendingPage(pageId)) return;
        // A page made offline is on the server now: the editor goes on as
        // for any page (live channel, polling).
        if (!created.current && draftRef.current && !draftRef.current.journal)
          void ensureCreated()
            .then((ok) => ok && saveSoon.current())
            .catch(() => {});
        else if (dirty.current) saveSoon.current();
      }),
    [pageId, ensureCreated],
  );
  // Push channel: changes and cursor moves of the others arrive at once.
  useEffect(() => {
    if (typeof EventSource === "undefined" || !liveOn) return;
    // Synced blocks beyond the second do without where streams are scarce.
    const claimed = embedded ? claimStream() : undefined;
    if (claimed === null) return;
    const params = new URLSearchParams({ page: pageId, generation, client: liveId });
    if (rowId) params.set("row", rowId);
    // What this editor has: "ready" brings what it lacks of the stored
    // document (lib/document-catch-up.ts) instead of a full check of the
    // page right after it opened. Too long an address: the check as before.
    // Only for a document that opened from the server's state: one written
    // before it existed there (a draft, a page or record made offline) has
    // its own first paragraph, and the server's blank one must not merge
    // into it ahead of the first save – that save replaces the blank page
    // (lib/document-server.ts), the catch-up would have kept both.
    caughtUp.current = false;
    const catchUp = !!initial.current.state && created.current && !draftRef.current;
    params.set("format", String(DOCUMENT_FORMAT));
    const source = new LiveSource(() => {
      const vector = catchUp ? bytesTo64(Y.encodeStateVector(doc)) : "";
      if (vector && vector.length <= MAX_VECTOR_CHARS) params.set("vector", vector);
      else params.delete("vector");
      return `/api/documents/live?${params}`;
    });
    const key = `${pageId}:${rowId || ""}:${generation}`;
    source.onmessage = (event) => {
      let message: { type: string; update?: string; generation?: string; others?: boolean; peer?: LiveCursor["peer"] };
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.type === "revoked") {
        // Access ended: no reconnect; the next check reports it. Ended by
        // the lock of a protected page (lib/unlock-streams.ts): the page
        // shows its lock screen now (components/unlock-watch.ts).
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
            } catch {}
          if (checkPending.current && !dirty.current) {
            checkPending.current = false;
            onStatusRef.current("saved");
          }
        }
        // Without it, anything missed while the channel was down comes
        // with a full check. Changes kept on this device go out either way.
        else lastPoll.current = 0;
        void sync();
      } else if (message.type === "update" && message.update)
        applyRemote(message.update);
      else if (message.type === "check") {
        lastPoll.current = 0;
        void sync();
      } else if (message.type === "presence")
        window.dispatchEvent(new CustomEvent("flowplan:presence", { detail: key }));
      // Someone else's cursor (lib/collaboration-cursors.ts draws it), and
      // whether anyone else is here at all.
      else if (message.type === "cursor" && message.peer)
        window.dispatchEvent(new CustomEvent<LiveCursor>(CURSOR_EVENT, { detail: { key, peer: message.peer } }));
      else if (message.type === "audience") setAudience(key, message.others !== false);
      // The comment threads changed (components/inline-comments.tsx).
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
      claimed?.();
    };
  }, [doc, pageId, rowId, generation, liveId, sync, applyRemote, liveOn, embedded]);
  useEffect(
    () =>
      registerDocumentFlush(async () => {
        if (!editable || !created.current) return;
        if (!ready.current)
          throw new Error(t("Das Dokument wird noch geladen. Bitte kurz warten.", "The document is still loading. Please wait a moment."));
        if (!navigator.onLine)
          throw new Error(
            t("Zum Exportieren bitte die Verbindung wiederherstellen.", "Please restore the connection to export."),
          );
        if (!dirty.current && !inflight.current) return;
        const result = await api<{ state: string }>("/api/command", {
          action: rowId ? "row.document.sync" : "document.sync",
          pageId,
          rowId,
          generation,
          update: bytesTo64(Y.encodeStateAsUpdate(doc)),
        });
        Y.applyUpdate(doc, from64(result.state), "remote");
      }),
    [doc, editable, pageId, rowId, generation],
  );
  const persistOnLeave = useCallback(() => {
    // A draft keeps its text on this device (IndexedDB) until it is created.
    if (!editable || !ready.current || !dirty.current || !navigator.onLine || !created.current || sessionEnded() || hasPendingUploads(pageId))
      return;
    const body = JSON.stringify({
      action: rowId ? "row.document.sync" : "document.sync",
      pageId,
      rowId,
      generation,
      update: bytesTo64(Y.encodeStateAsUpdate(doc)),
    });
    // SPA navigation must flush before effect cleanup marks the editor unready.
    // IndexedDB remains the retry source if the request cannot finish: the
    // note stays until the answer is here, and the page is sent again in the
    // background (components/unsent-sync.ts).
    const store = stored.current,
      note = writer.current,
      last = pending.current.at(-1);
    void fetch("/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...formatHeaders, ...accountHeaders() },
      body,
      keepalive: new TextEncoder().encode(body).length < 60000,
    })
      .then((r) => {
        if (!r.ok) return;
        // The place one went to may show this text and have read it before
        // the save arrived (a book's overview, components/library-view.tsx).
        if (!rowId) announcePageSaved(pageId);
        // Nothing written since (the editor may still be open: a tab that stayed).
        if (pending.current.at(-1) !== last) return;
        if (store) markUnsent(store, false);
        note?.clear();
      })
      .catch(() => {});
  }, [doc, editable, pageId, rowId, generation]);
  useEffect(() => {
    if (!editor) return;
    let alive = true;
    const persistence = new IndexeddbPersistence(
      documentStoreName(userId, pageId, rowId, generation),
      doc,
    );
    stored.current = persistence;
    marked.current = false;
    const note = editable
      ? openWriter({ kind: "document", name: documentStoreName(userId, pageId, rowId, generation), pageId, ...(rowId ? { rowId } : {}), generation })
      : null;
    writer.current = note;
    // A draft day is not on the server: it waits in its own place (lib/journal-offline.ts).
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
      lastHtml.current = editorHtml(editor.state.doc);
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
      const status = !kept && editable && (!navigator.onLine || isPendingPage(pageId) || !!draftRef.current) ? "not-kept" : navigator.onLine ? (editable && !(caughtUp.current && !dirty.current) ? "syncing" : "saved") : dirty.current ? "saved-offline" : "saved";
      // Opened offline: checked with the server once it is back.
      checkPending.current = status === "syncing" || !navigator.onLine;
      onStatus(status);
      // Changes this device kept under an older generation (#943).
      if (editable && created.current && !draftRef.current) void rescueOlderGenerations(userId, pageId, rowId, generation);
    };
    void persistence.whenSynced.then(() => start(true));
    (persistence as unknown as { _db: Promise<unknown> })._db.catch(() => start(false));
    const update = (change: Uint8Array, origin: unknown) => {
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
        saveSoon.current();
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
      void persistence.destroy().catch(() => {});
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
  ]);
  useEffect(() => {
    // The regular check; a save that waits for a pause in typing (#515)
    // is not sent early by it.
    const interval = setInterval(() => {
      if (!saveTimer.current) void sync();
    }, 1800);
    const shown = () => {
      if (document.visibilityState !== "hidden") void sync();
    };
    window.addEventListener("online", sync);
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
      window.removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("beforeunload", unload);
      void sync();
    };
  }, [sync, persistOnLeave]);
  // The block handles read the editor's own state: rendered again once it
  // changed (#1928).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setEditable(editable);
    tickSoon.current();
  }, [editable, editor]);
  // A draft day counts as written only after the person did something:
  // typing, pasting, dropping, ticking a task or a toolbar button.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !draft) return;
    const dom = editor.view.dom;
    const wrapper = dom.closest(".editor-wrapper") || dom;
    const mark = () => {
      touched.current = true;
    };
    const key = (event: Event) => {
      const { key: name, ctrlKey, metaKey } = event as KeyboardEvent;
      if (name.length === 1 || ["Enter", "Backspace", "Delete", "Tab"].includes(name) || ctrlKey || metaKey) mark();
    };
    const press = (event: Event) => {
      if ((event.target as Element | null)?.closest?.("button, input, [role=menuitem], [role=option]")) mark();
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, !!draft]);
  uploadFile.current = (file: File, caption?: { text: string; href: string }) => upload(file, caption).then(() => {});
  uploadDropped.current = (dropped: Dropped) =>
    void resolveDropped(dropped).then(async ({ files, errors }) => {
      for (const error of errors) onError(error.message);
      // Each has its place before the next one gets one: a file is read first,
      // and the one read fastest came before the others. Without a connection
      // there are no places: one after the other then.
      for (const file of files) await new Promise<void>((placed) => void upload(file, undefined, undefined, placed).finally(placed));
    });
  async function importDrawing(file: File) {
    const host = homeRef.current;
    if (needsConnection()) return;
    try {
      onStatus("importing");
      const form = new FormData();
      form.set("workspaceId", host.workspace_id);
      form.set("spaceId", host.space_id);
      form.set("parentId", host.id);
      if (rowId) form.set("parentRowId", rowId);
      form.set("file", file);
      const r = await fetch("/api/whiteboards/import", { method: "POST", body: form });
      const data = await r.json();
      if (!r.ok) throw new Error(serverMessage(data.error) || t("Import fehlgeschlagen.", "Import failed."));
      insertBoard(data.pageId);
    } catch (error) {
      onError((error as Error).message);
    }
  }
  openAi.current = (prompt = false) => {
    if (!editor || editor.isDestroyed || !editable || embedded) return;
    if (aiWriteRef.current === "blocked") return onError(aiBlockedHint);
    if (aiWriteRef.current !== "ok") return;
    const { from, to, empty, $from } = editor.state.selection;
    if (!prompt && !empty && editor.state.doc.textBetween(from, to, " ").trim())
      return setAiRequest({ kind: "selection", from, to });
    // The current line when it has text.
    if (!prompt && $from.parent.isTextblock && $from.parent.textContent.trim())
      return setAiRequest({ kind: "selection", from: $from.start(), to: $from.end() });
    setAiRequest({ kind: "prompt", from, to: from });
  };
  // On-device summaries read the document from here.
  useEffect(() => {
    if (!editor || embedded) return;
    return registerAiReader(pageId, rowId, () => (editor.isDestroyed ? "" : selectionText(editor.state.doc, 0, editor.state.doc.content.size)));
  }, [editor, pageId, rowId, embedded]);
  useEffect(() => {
    if (!editor || embedded || rowId) return;
    return registerWords(pageId, () => (ready.current && !editor.isDestroyed ? editorWords(editor.state.doc) : undefined));
  }, [editor, pageId, rowId, embedded]);
  // Summaries from the side panel or a record's dialog land here.
  useEffect(() => {
    if (!editor || !editable || embedded) return;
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
  // "Einfügen" in the PDF side panel (#392): the region as a picture where
  // the cursor is, below it its caption linking back to the PDF page.
  const insertClip = useRef(async (clip: PdfClip) => {
    await uploadFile.current(new File([clip.blob], clipFileName(clip.title, clip.page), { type: "image/png" }), {
      text: t(`${clip.title}, S. ${clip.page}`, `${clip.title}, p. ${clip.page}`),
      href: clipHref(clip.src, clip.page),
    });
    return true;
  });
  useEffect(() => {
    const dom = editor && !editor.isDestroyed ? editor.view.dom : null;
    if (!dom || !editable) return;
    const id = `editor:${pageId}:${rowId || ""}`;
    const off = registerClipTarget({ id, element: () => (!editor || editor.isDestroyed ? null : editor.view.dom), insert: (clip) => insertClip.current(clip) });
    const untrack = trackClipTarget(id, dom);
    return () => {
      off();
      untrack();
    };
  }, [editor, editable, pageId, rowId]);
  const beginWork = useEditorWork(() => (editor && !editor.isDestroyed ? editor.view.dom : null));
  // `as`: "clip" – a recorded video clip becomes a clip block (lib/clips.ts).
  // Answers the stored file's address (undefined: not uploaded, null: cancelled).
  // `placed`: called once the file has its placeholder.
  async function upload(original: File, caption?: { text: string; href: string }, as?: "clip", placed?: () => void): Promise<string | null | undefined> {
    // A file that cannot be read (#799): its own message, not "No connection".
    try {
      await ensureReadable(original);
    } catch (error) {
      onError((error as Error).message);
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
    const queue = later && !draftRef.current?.journal ? offlineUploader() : null;
    if (later && !queue && needsConnection()) return;
    // Going to the server (#561): a placeholder where the file will go,
    // with the progress and a cancel button; the file lands there even if
    // the caret moved on meanwhile.
    let request: ReturnType<typeof sendWithProgress<{ url: string; placeholder?: Parameters<typeof primePlaceholder>[1] }>> | null = null;
    let cancelled = false;
    let done: (() => void) | undefined;
    const cancel = () => {
      cancelled = true;
      request?.cancel();
      slot?.remove();
    };
    let arrived: (() => void) | undefined;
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
            cancel,
          )
        : null;
    if (slot) placed?.();
    try {
      // A file in a draft day creates the day first.
      if (!queue)
        try {
          if (!(await ensureCreated())) return;
        } catch (error) {
          onError((error as Error).message);
          return;
        }
      // From here on leaving would lose it. Not before: a draft day that
      // somebody created meanwhile opens in place of this one by itself.
      if (!queue) arrived = beginWork({ file: original.name, cancel });
      // Many at once take turns; the placeholder stays, with its cancel button.
      done = await uploadTurn(isCompressibleImage(original));
      if (cancelled) return null;
      // Photos shrink before upload; the alt text keeps the original name.
      const file = await compressImage(original);
      if (cancelled) return null;
      let data: { url: string; placeholder?: Parameters<typeof primePlaceholder>[1] };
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
        // Signed out: answered here, as fetch() does (components/workspace-app.tsx).
        if (heldBySession("/api/upload")) throw new Error(serverMessage("Bitte melde dich an."));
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
        data = await request.done;
        if (cancelled) return null;
      }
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
      // Any other file: the block for its kind (lib/file-blocks.ts, shared
      // with pages made from a file, #569).
      else if (as === "clip") content = { type: "media", attrs: { src: data.url, kind: "clip", title: file.name } };
      else content = fileBlock({ url: data.url, name: file.name, type: file.type }) as JSONContent;
      // Gone meanwhile, e.g. another version of the page was restored. The
      // editor goes a moment after its page does.
      if (!editor || editor.isDestroyed || !editor.view.dom.isConnected) {
        showNotice(t(`„${original.name}“ wurde hochgeladen, aber nicht in die Seite eingefügt. Bitte füge die Datei noch einmal ein.`, `“${original.name}” was uploaded but not added to the page. Please add the file again.`));
        return;
      }
      const below = slot ? belowTyped(editor.state, slot.id, (Array.isArray(content) ? content[0] : content).type!) : null;
      const at = below ?? (slot ? placeholderPosition(editor.state, slot.id) : null);
      const drop = (tr: Transaction) => (slot && removePlaceholder(tr, slot.id), true);
      // A step of its own in the undo history: a file that arrives while
      // someone types on was taken back together with the typing.
      beginUndoStep(editor.state);
      // Still where the file was dropped (or no placeholder): as before, at
      // the selection; moved on or still writing: at the placeholder or below
      // the text, the caret stays.
      if (at === null || (below === null && slot && placeholderAtCaret(editor.state, slot.id))) editor.chain().focus().insertContent(content).command(({ tr }) => drop(tr) && caretBelow(tr)).run();
      else editor.chain().insertContentAt(at, content, { updateSelection: false }).command(({ tr }) => drop(tr)).run();
      beginUndoStep(editor.state);
      if (slot) announce(t(`„${original.name}“ hochgeladen`, `“${original.name}” uploaded`));
      return data.url;
    } catch (e) {
      if (isCancelled(e)) return null;
      onError((e as Error).message);
    } finally {
      done?.();
      arrived?.();
      slot?.remove();
    }
  }
  const calloutLabel = calloutLabels(t),
    calloutDescription = calloutDescriptions(t);
  // A voice note: the audio, below it the spoken words (from the server's
  // transcription, or from the app's on the device) and, when asked, the
  // AI's summary or tasks.
  // `uploaded`: the audio is on the page (not called when that failed: its
  // dialog stays open with the recording, nothing is made into text yet).
  const insertVoice = async (file: File, toText: boolean, summarize: boolean, actions: boolean, transcript: Transcript | null = null, seconds?: number, uploaded?: () => void) => {
    const url = await upload(file);
    if (url) uploaded?.();
    else if (url === null || uploaded) return;
    if (!toText) return;
    try {
      const said = await voiceTextBelow(editor, {
        file,
        url,
        t,
        ready: transcript,
        begin: beginWork,
        transcribe: (options) => transcribeRecording(file, pageId, { seconds, ...options }),
        lost: (text) => showNotice(t("Die Sprachnotiz ist jetzt Text, konnte aber nicht in die Seite eingefügt werden. Du kannst ihn hier kopieren.", "The voice note is text now, but it could not be added to the page. You can copy it here."), text),
      });
      if (said === "empty") return onError(t("In der Aufnahme wurde keine Sprache erkannt.", "No speech was recognised in the recording."));
      if (!said) return;
      // The summary goes below the transcript, through the preview.
      if (summarize) setAiRequest({ kind: "transcript", from: said.at, to: said.at, text: said.text });
      if (actions && aiWorkspace) setTranscriptActions({ source: { kind: "page", pageId, text: said.text.slice(0, 120_000), date: todayLocal() } });
    } catch (error) {
      onError((error as Error).message);
    }
  };
  // In the app the recording is native (lib/native-voice.ts).
  const recordVoice = async () => {
    const note = await recordInApp({ summarize: !embedded && aiSummarize === "ok", serverTranscription: transcription }, onError);
    if (note) await insertVoice(note.file, !!note.transcript || (note.text && transcription), note.summarize && aiSummarize === "ok", false, note.transcript);
  };
  // A columns block (lib/columns-block.ts) with an empty paragraph in each
  // column; writing starts in the first. In a column once more, not deeper.
  const insertColumns = (count: number) => {
    if (!editor) return;
    if (columnLevel(editor.state.doc, editor.state.selection.from) >= MAX_COLUMN_LEVELS) return onError(serverMessage(NESTED_COLUMNS));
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
  // Every block of the "/" menu, with a stable id (remembered as recently
  // used) and its section. Second levels (the callout kinds) are reached
  // by choosing the entry or found directly when typing. Entries of a
  // switched-off feature (#378, lib/feature-modules.ts) are left out – and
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
  async function addDatabase(type: NewDatabaseView) {
    if (!editor || addingDatabase.current) return;
    addingDatabase.current = true;
    try {
      await insertNewDatabase({
        editor,
        pageId,
        rowId: rowId ?? null,
        type,
        save: flushOpenDocuments,
        onNoRoom: () =>
          onError(t("Hier passt keine Datenbank hinein. Sie liegt als Unterseite bereit.", "A database does not fit here. It is ready as a sub-page.")),
      });
    } catch (error) {
      onError((error as Error).message);
    } finally {
      addingDatabase.current = false;
    }
  }
  const allCommands: SlashItem[] = [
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
            run: () => openAi.current(true),
          },
        ]
      : []),
    {
      id: "text",
      group: "text",
      name: t("Text", "Text"),
      keywords: ["text", "p", "absatz", "paragraph"],
      description: t("Einfach losschreiben", "Just start writing"),
      icon: TextAlignLeft,
      run: () => editor?.chain().focus().command(turnIntoText).run(),
    },
    {
      id: "h1",
      group: "text",
      name: t("Überschrift 1", "Heading 1"),
      keywords: ["h1", "#", "titel", "heading1"],
      description: t("Große Überschrift", "Large heading"),
      icon: TextHOne,
      run: () => editor?.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      id: "h2",
      group: "text",
      name: t("Überschrift 2", "Heading 2"),
      keywords: ["h2", "##", "heading2"],
      description: t("Mittlere Überschrift", "Medium heading"),
      icon: TextHTwo,
      run: () => editor?.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      id: "h3",
      group: "text",
      name: t("Überschrift 3", "Heading 3"),
      keywords: ["h3", "###", "heading3"],
      description: t("Kleine Überschrift", "Small heading"),
      icon: TextHThree,
      run: () => editor?.chain().focus().toggleHeading({ level: 3 }).run(),
    },
    {
      id: "h4",
      group: "text",
      name: t("Überschrift 4", "Heading 4"),
      keywords: ["h4", "####", "heading4"],
      description: t("Kleinste Überschrift", "Smallest heading"),
      icon: TextHFour,
      run: () => editor?.chain().focus().toggleHeading({ level: 4 }).run(),
    },
    {
      id: "todo",
      group: "lists",
      name: t("Aufgabenliste", "Task list"),
      keywords: ["todo", "aufgabe", "task", "checkbox", "[]"],
      description: t("Schritt für Schritt abhaken", "Tick off step by step"),
      icon: CheckSquare,
      run: () => editor?.chain().focus().toggleTaskList().run(),
    },
    {
      id: "bullets",
      group: "lists",
      name: t("Aufzählung", "Bulleted list"),
      keywords: ["ul", "liste", "bullet", "punkte", "-"],
      description: t("Eine Liste mit Punkten", "A list with bullets"),
      icon: ListBullets,
      run: () => editor?.chain().focus().toggleBulletList().run(),
    },
    {
      id: "numbered",
      group: "lists",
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
      group: "text",
      name: t("Zitat", "Quote"),
      keywords: ["quote", ">"],
      description: t("Einen Gedanken hervorheben", "Highlight a thought"),
      icon: Quotes,
      run: () => editor?.chain().focus().toggleBlockquote().run(),
    },
    {
      id: "citation",
      group: "blocks",
      name: t("Literaturzitat", "Citation"),
      keywords: ["zitat", "cite", "citation", "doi", "bibtex", "zotero", "literatur", "quelle", "source", "reference"],
      description: t("Quelle zitieren: DOI, BibTeX oder Zotero", "Cite a source: DOI, BibTeX or Zotero"),
      icon: Books,
      run: () => setCiteOpen(true),
    },
    {
      id: "bibliography",
      group: "blocks",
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
    // One callout entry; its kinds (the five GitHub alerts) are the second
    // level. Inside a callout a kind changes the callout instead.
    {
      id: "callout",
      group: "blocks",
      name: t("Callout", "Callout"),
      keywords: ["callout", "hinweis", "note", "info", "alert", "admonition", "box"],
      description: t("Hervorgehobener Kasten: Hinweis, Tipp, Wichtig, Warnung oder Achtung", "Highlighted box: note, tip, important, warning or caution"),
      icon: Info,
      run: () => {},
      children: CALLOUT_TYPES.map((type) => ({
        id: `callout-${type}`,
        group: "blocks" as const,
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
          if (editor?.isActive("callout")) return void editor.chain().focus().updateAttributes("callout", { type }).run();
          // An empty paragraph (the placeholder invites typing), never sample text.
          editor
            ?.chain()
            .focus()
            .insertContent({ type: "callout", attrs: { type }, content: [{ type: "paragraph" }] })
            .run();
        },
      })),
    },
    {
      id: "toggle",
      group: "blocks",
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
    // Knowledge-base blocks (#807, components/page-blocks-node.tsx).
    {
      id: "toc",
      group: "blocks",
      name: t("Inhaltsverzeichnis", "Table of contents"),
      keywords: ["toc", "inhalt", "contents", "outline", "gliederung", "headings"],
      description: t("Die Überschriften dieser Seite, zum Springen", "This page's headings, to jump to"),
      icon: TreeView,
      run: () => insertPageBlock(editor, { type: "tocBlock", attrs: { config: "3" } }),
    },
    {
      id: "sub-pages",
      group: "blocks",
      name: t("Unterseiten", "Sub-pages"),
      keywords: ["unterseiten", "subpages", "children", "seitenbaum", "pages"],
      description: t("Die Unterseiten dieser Seite, immer aktuell", "This page's sub-pages, always up to date"),
      icon: Rows,
      run: () => insertPageBlock(editor, { type: "subPages" }),
    },
    {
      id: "recent-pages",
      group: "blocks",
      name: t("Zuletzt geändert", "Recently updated"),
      keywords: ["recent", "zuletzt", "updated", "changes", "aenderungen"],
      description: t("Die zuletzt bearbeiteten Seiten dieses Bereichs", "The pages of this space edited last"),
      icon: ClockCounterClockwise,
      run: () => insertPageBlock(editor, { type: "recentPages" }),
    },
    // What names or links this page or record (#2011, lib/page-blocks.ts).
    {
      id: "backlinks",
      group: "blocks",
      name: t("Verlinkt von", "Linked from"),
      keywords: ["backlinks", "rückverweise", "verknüpft von", "linked from", "verlinkt"],
      description: t("Seiten und Einträge, die hierher verlinken, immer aktuell", "Pages and records that link here, always up to date"),
      icon: LinkSimple,
      run: () => insertPageBlock(editor, { type: "recentPages", attrs: { config: '{"list":"backlinks"}' } }),
    },
    {
      id: "unlinked-mentions",
      group: "blocks",
      name: t("Nicht verlinkte Erwähnungen", "Unlinked mentions"),
      keywords: ["erwähnungen", "mentions", "unlinked", "backlinks", "nennungen"],
      description: t("Texte, die den Titel nennen, ohne zu verlinken", "Texts that mention the title without linking to it"),
      icon: TextAa,
      run: () => insertPageBlock(editor, { type: "recentPages", attrs: { config: '{"list":"mentions"}' } }),
    },
    {
      id: "library-nav",
      group: "blocks",
      name: t("Buch oder Regal", "Book or shelf"),
      keywords: ["bibliothek", "library", "buch", "book", "regal", "shelf", "kapitel", "chapters", "navigation"],
      description: t("Kapitel und Seiten eines Buchs oder die Bücher eines Regals zum Navigieren", "A book's chapters and pages or a shelf's books, to navigate"),
      icon: Books,
      run: () => insertPageBlock(editor, { type: "libraryNav" }),
    },
    {
      id: "status",
      group: "blocks",
      name: t("Status-Badge", "Status badge"),
      keywords: ["status", "badge", "lozenge", "label", "etikett"],
      description: t("Ein farbiges Etikett im Text", "A coloured label in the text"),
      icon: Tag,
      run: () => insertPageBlock(editor, { type: "statusBadge", attrs: { text: t("In Arbeit", "In progress"), color: "blue" } }),
    },
    {
      id: "code",
      group: "blocks",
      name: "Code",
      keywords: ["codeblock", "```"],
      description: t("Codeblock einfügen", "Insert a code block"),
      icon: Code,
      run: () => editor?.chain().focus().toggleCodeBlock().run(),
    },
    {
      id: "table",
      group: "blocks",
      name: t("Tabelle", "Table"),
      keywords: ["table"],
      description: t("Zeilen und Spalten", "Rows and columns"),
      icon: TableIcon,
      run: () =>
        editor
          ?.chain()
          .focus()
          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
          .run(),
    },
    {
      id: "file",
      group: "media",
      name: t("Bild oder Datei", "Image or file"),
      keywords: ["bild", "image", "img", "datei", "file", "upload", "foto"],
      description: t("Datei vom Gerät hochladen", "Upload a file from your device"),
      icon: ImageIcon,
      run: () => uploadRef.current?.click(),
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
      group: "media",
      name: t("Mermaid-Diagramm", "Mermaid diagram"),
      keywords: ["mermaid", "diagramm", "flowchart", "chart"],
      description: t("Abläufe, Sequenzen und Beziehungen", "Flows, sequences and relationships"),
      icon: Code,
      run: () => setDiagram({ source: exampleDiagram() }),
    },
    {
      id: "flow",
      group: "media",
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
            group: "media" as const,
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
      group: "math",
      name: t("Formel", "Formula"),
      keywords: ["math", "latex", "katex", "tex"],
      description: t("Mathematischer Ausdruck", "Mathematical expression"),
      icon: FunctionIcon,
      run: () => setMath({ type: "mathBlock", expression: "" }),
    },
    {
      id: "inline-math",
      group: "math",
      name: t("Inline-Formel", "Inline formula"),
      keywords: ["inlinemath"],
      description: t("Mathematik direkt im Satz", "Maths right inside a sentence"),
      icon: FunctionIcon,
      run: () => openInlineMath(),
    },
    {
      id: "plot",
      group: "math",
      name: t("Funktionsgraph", "Function graph"),
      keywords: ["graph", "plot", "funktion", "function", "kurve", "diagramm"],
      description: t("Funktionen von x zeichnen, live bearbeitbar", "Draw functions of x, editable live"),
      icon: ChartLine,
      run: () =>
        editor
          ?.chain()
          .focus()
          .insertContent({ type: "functionPlot", attrs: { plot: JSON.stringify({ functions: [{ expr: "x²", color: "#3b3fd8" }] }) } })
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
      group: "math",
      name: t("Bruch", "Fraction"),
      keywords: ["fraction", "bruch", "frac", "geteilt"],
      description: t("Zähler über Nenner, im Satz", "Numerator over denominator, inside a sentence"),
      icon: FunctionIcon,
      run: () => setMath({ type: "mathInline", expression: "\\frac{}{}" }),
    },
    {
      id: "footnote",
      group: "blocks",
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
            group: "blocks" as const,
            name: t("Seite", "Page"),
            keywords: SUB_PAGE_KEYWORDS,
            description: rowId
              ? t("Neue Unterseite des Eintrags erstellen und hier verlinken", "Create a sub-page of the record and link it here")
              : t("Neue Unterseite erstellen und hier verlinken", "Create a sub-page and link it here"),
            icon: FilePlus,
            run: () => void addSubPage.current(),
          } satisfies SlashItem,
          // A database right in the page, with the view that is asked for
          // (components/new-database-block.tsx); "/kanban", "/calendar" …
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
              run: () => void addDatabase(type),
            })),
          } satisfies SlashItem,
        ]
      : []),
    {
      id: "mention",
      group: "database",
      name: t("Seite, Eintrag oder Person erwähnen", "Mention a page, record or person"),
      keywords: ["mention", "link", "@", "seite", "person", "eintrag", "record"],
      description: t("Mit @ Wissen verknüpfen", "Connect knowledge with @"),
      icon: LinkIcon,
      run: () => {
        referenceByAt.current = false;
        setReferenceTask(false);
        setReferences(true);
      },
    },
    // A record's property, shown live in the sentence (#1885).
    {
      id: "record-property",
      group: "database",
      name: t("Eigenschaft eines Eintrags", "Property of a record"),
      keywords: ["eigenschaft", "property", "propriété", "wert", "value", "eintrag", "record", "live", "feld", "field", "status"],
      description: t("Den aktuellen Wert einer Eigenschaft im Text zeigen", "Show a property's current value in the text"),
      icon: Tag,
      run: () => {
        referenceByAt.current = false;
        setReferenceTask(false);
        setReferenceProperty(true);
        setReferences(true);
      },
    },
    // A page link as a card over the full width (#1000): the same choice
    // of a page or record, inserted as a card.
    {
      id: "page-link-card",
      group: "database",
      name: t("Seitenlink als Karte", "Page link as card"),
      keywords: ["page link card", "seitenlink karte", "karte", "card", "kapitel", "chapter", "link", "verlinken"],
      description: t("Eine Seite als Karte über die ganze Breite verlinken", "Link a page as a card across the full width"),
      icon: Rectangle,
      run: () => {
        referenceByAt.current = false;
        referenceAsCard.current = true;
        setReferenceTask(false);
        setReferences(true);
      },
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
      keywords: ["meet", "besprechung", "meeting", "protokoll", "minutes", "transkript", "transcript", "aufnahme", "notes", "réunion", "会议", "회의"],
      description: t("Aufnehmen, transkribieren und automatisch zusammenfassen", "Record, transcribe and summarise automatically"),
      icon: UsersThree,
      run: () =>
        editor
          ?.chain()
          .focus()
          .insertContent({
            type: "meeting",
            attrs: { meetingId: crypto.randomUUID(), title: "", date: todayLocal(), attendees: JSON.stringify([{ id: userId, name: memberNames.current.get(userId) || "" }].filter((a) => a.name)) },
            content: [
              { type: "meetingSummary", content: [{ type: "paragraph" }] },
              { type: "meetingAgenda", content: [{ type: "paragraph" }] },
              { type: "meetingTranscript" },
            ],
          })
          .run(),
    },
    // A video clip (lib/clips.ts): camera, screen or both, up to five minutes.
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
      run: () => (canRecordInApp() ? void recordVoice() : setVoice(true)),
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
          onError((error as Error).message);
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
          onError((error as Error).message);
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
    // Columns (2 to 4) side by side; the toolbar's button inserts two.
    {
      id: "columns",
      group: "blocks",
      name: t("Spalten", "Columns"),
      keywords: ["spalten", "columns", "cols", "nebeneinander", "side by side"],
      description: t("Inhalte nebeneinander, auf dem Handy untereinander", "Content side by side, stacked on phones"),
      icon: ColumnsIcon,
      run: () => insertColumns(2),
      children: Array.from({ length: MAX_COLUMNS - 1 }, (_, i) => i + 2).map((count) => ({
        id: `columns-${count}`,
        group: "blocks" as const,
        name: [t("2 Spalten", "2 columns"), t("3 Spalten", "3 columns"), t("4 Spalten", "4 columns")][count - 2],
        keywords: ["spalten", "columns", "cols", String(count)],
        description: [t("Zwei Spalten nebeneinander", "Two columns side by side"), t("Drei Spalten nebeneinander", "Three columns side by side"), t("Vier Spalten nebeneinander", "Four columns side by side")][count - 2],
        icon: count === 2 ? ColumnsIcon : Kanban,
        run: () => insertColumns(count),
      })),
    },
    {
      id: "tabs",
      group: "blocks",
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
      group: "text",
      name: t("Lücke (Lernkarte)", "Cloze (flashcard)"),
      keywords: ["lücke", "lückentext", "cloze", "lernkarte", "flashcard", "karteikarte"],
      description: t("Markierten Text auf einer Lernkarte abfragen", "Ask for the selected text on a flashcard"),
      icon: Cards,
      run: () => editor?.chain().focus().setCloze().run(),
    },
    {
      id: "spoiler",
      group: "text",
      name: t("Spoiler", "Spoiler"),
      keywords: ["verdecken", "versteckt", "hide", "geheim"],
      description: t("Text verdecken, bis jemand darauf klickt", "Hide text until someone clicks it"),
      icon: EyeSlash,
      run: () => editor?.chain().focus().toggleMark("spoiler").run(),
    },
    {
      id: "divider",
      group: "text",
      name: t("Trennlinie", "Divider"),
      keywords: ["hr", "divider", "linie", "---"],
      description: t("Inhalte voneinander trennen", "Separate content"),
      icon: Minus,
      run: () => editor?.chain().focus().setHorizontalRule().run(),
    },
    {
      id: "page-break",
      group: "text",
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
  const commands = allCommands.filter((command) => moduleShownIn(hiddenModules, SLASH_MODULE[command.id]));
  // The sections shown: a second level alone, or the common blocks and groups
  // (filtered by the typed query). Arrow keys move over the flat list.
  const slashParent = slash?.sub ? commands.find((command) => command.id === slash.sub) || null : null;
  const slashSectionList: SlashSection<SlashItem>[] = !slash
    ? []
    : slashParent
      ? [{ group: slashParent.group || "blocks", items: slashParent.children || [] }]
      : slashSections(commands, slash.query);
  const slashMatches = slashSectionList.flatMap((section) => section.items);
  slashItems.current = slashMatches;
  // Runs a block command; typed "/…" text is removed first. An entry with a
  // second level opens it instead.
  slashPick.current = (index: number) => {
    const list = slashItems.current,
      item = list[Math.min(index, list.length - 1)],
      menu = slashState.current;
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
  slashBack.current = () => {
    const menu = slashState.current;
    if (!menu?.sub) return;
    const parentIndex = slashSections(commands, menu.query)
      .flatMap((section) => section.items)
      .findIndex((item) => item.id === menu.sub);
    setSlash({ ...menu, sub: null });
    setSlashActive(Math.max(0, parentIndex));
  };
  // A typed query that matches nothing closes the menu ("und/oder").
  useEffect(() => {
    if (slash?.mode === "inline" && slash.query && !slashMatches.length)
      setSlash(null);
  }, [slash, slashMatches.length]);
  // One floating menu at a time (lib/floating-menu.ts).
  const slashOpen = !!slash;
  useEffect(() => {
    if (!slashOpen || !editor || editor.isDestroyed) return;
    const { dom } = editor.view;
    floatingMenuOpened(dom, "slash");
    return onOtherFloatingMenu(dom, "slash", () => setSlash(null));
  }, [slashOpen, editor]);
  // While the page scrolls the menu follows the "/" on its own
  // (components/slash-menu.tsx, #1189) – the editor does not render again.
  let slashAnchor: { left: number; top: number; bottom: number } | null =
    null;
  if (slash && editor && !editor.isDestroyed)
    try {
      slashAnchor = editor.view.coordsAtPos(
        Math.min(slash.from, editor.state.doc.content.size),
      );
    } catch {}
  openFootnote.current = (target) => {
    if (!editor) return;
    const { to } = editor.state.selection;
    setFootnote({ node: target.pos === null ? null : holdNode(editor.state, target.pos), note: target.note, at: holdRange(editor.state, { from: to, to }), original: target.note });
  };
  // Saves the note being written: changes it, or adds the marker.
  function saveFootnote(remove = false) {
    if (!editor || !footnote) return;
    const note = footnoteText(footnote.note);
    // A step of its own in the undo history (lib/node-target.ts): saved
    // less than half a second after typing or another change, Yjs merged it
    // with that – ⌘Z after removing a note took the whole text back.
    beginUndoStep(editor.state);
    if (!footnote.node) {
      // The line it was meant for is gone: where the caret is.
      const at = heldRange(editor.state, footnote.at)?.to ?? editor.state.selection.to;
      if (note && !remove) editor.chain().focus().insertContentAt(at, { type: "footnote", attrs: { note } }).run();
      setFootnote(null);
      return;
    }
    const pos = heldNode(editor.state, footnote.node);
    const current = pos === undefined ? null : editor.state.doc.nodeAt(pos);
    if (pos === undefined || current?.type.name !== "footnote" || String(current.attrs.note || "") !== footnote.original) {
      onError(t("Die Fußnote wurde inzwischen geändert. Bitte erneut öffnen.", "The footnote was changed in the meantime. Please open it again."));
      setFootnote(null);
      return;
    }
    const tr = editor.state.tr;
    if (remove || !note) tr.delete(pos, pos + current.nodeSize);
    else tr.setNodeMarkup(pos, undefined, { ...current.attrs, note });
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
  // it covers that can move (lib/block-indent.ts).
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
    const image = holdNode(editor.state, pos);
    try {
      const file = await compressImage(original);
      const form = new FormData();
      form.set("pageId", pageId);
      form.set("file", file);
      const stop = new AbortController();
      const arrived = beginWork({ file: original.name, cancel: () => stop.abort() });
      const data = await trayUpload<{ url: string; placeholder?: Parameters<typeof primePlaceholder>[1] }>(form, undefined, stop.signal).finally(arrived);
      primePlaceholder(data.url, data.placeholder);
      if (editor.isDestroyed) return;
      const now = heldNode(editor.state, image);
      const node = now === undefined ? null : editor.state.doc.nodeAt(now);
      if (now === undefined || node?.type.name !== "image") return;
      beginUndoStep(editor.state);
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(now, undefined, { ...node.attrs, src: data.url, alt: original.name, original: null, annotations: null, occlusion: null, height: null, crop: null, rotate: null, flip: null }),
      );
      beginUndoStep(editor.state);
    } catch (e) {
      if (!isCancelled(e)) onError((e as Error).message);
    }
  }
  // The markup window open: the editor lets go of the focus and the native
  // selection. On the iPad a focused editor kept its keyboard and text menu
  // (copy, cut …) over the window, and taps on its tools went there.
  const annotating = !!annotate;
  useEffect(() => {
    if (!annotating || !editor || editor.isDestroyed) return;
    if (editor.view.dom.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    window.getSelection()?.removeAllRanges();
  }, [annotating, editor]);
  // Marks up the selected image (toolbar button).
  function annotateSelectedImage() {
    if (!editor) return;
    const { selection } = editor.state;
    const node = "node" in selection ? (selection as unknown as { node: { type: { name: string }; attrs: Record<string, string | null> } }).node : null;
    if (node?.type.name !== "image") return;
    setAnnotate({ image: holdNode(editor.state, selection.from), src: node.attrs.src || "", original: node.attrs.original, annotations: node.attrs.annotations });
  }
  // Image occlusion (flashcards): the masks of an image, kept on it as
  // data-occlusion; the picture stays.
  function editOcclusion(pos: number) {
    const node = editor?.state.doc.nodeAt(pos);
    if (!editor || node?.type.name !== "image") return;
    setOcclusion({ image: holdNode(editor.state, pos), src: String(node.attrs.src || ""), alt: String(node.attrs.alt || ""), value: node.attrs.occlusion || null });
  }
  function saveOcclusion(target: NonNullable<typeof occlusion>, result: { occlusion: string | null; alt: string }) {
    const pos = editor ? heldNode(editor.state, target.image) : undefined;
    const current = pos === undefined ? null : editor?.state.doc.nodeAt(pos);
    if (!editor || pos === undefined || current?.type.name !== "image" || current.attrs.src !== target.src) {
      onError(t("Das Bild wurde inzwischen geändert. Bitte erneut öffnen.", "The image was changed in the meantime. Please open it again."));
      return;
    }
    beginUndoStep(editor.state);
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, occlusion: result.occlusion, alt: result.alt || current.attrs.alt }));
    beginUndoStep(editor.state);
  }
  // Copies the selected image to the system clipboard (toolbar button; the
  // right-click menu does not exist on a phone).
  async function copySelectedImage() {
    if (!editor) return;
    const { selection } = editor.state;
    const node = "node" in selection ? (selection as unknown as { node: { type: { name: string }; attrs: Record<string, string | null> } }).node : null;
    if (node?.type.name !== "image" || !node.attrs.src) return;
    try {
      const result = await copyImage(node.attrs.src);
      if (result === "copied") showToast({ text: t("Bild kopiert", "Image copied") });
      else if (result === "unsupported") onError(t("Dieses Gerät kann Bilder nicht in die Zwischenablage kopieren.", "This device cannot copy images to the clipboard."));
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      onError(t("Das Bild konnte nicht kopiert werden.", "The image could not be copied."));
    }
  }
  // Uploads the marked-up image and keeps original and markings on it.
  async function saveAnnotation(target: NonNullable<typeof annotate>, result: AnnotationResult) {
    // Asked again after the upload: others may have written, moved or
    // removed the image meanwhile.
    const now = () => {
      const pos = editor && !editor.isDestroyed ? heldNode(editor.state, target.image) : undefined;
      const node = pos === undefined ? null : editor?.state.doc.nodeAt(pos);
      if (!editor || pos === undefined || node?.type.name !== "image" || node.attrs.src !== target.src)
        throw new Error(t("Das Bild wurde inzwischen geändert. Bitte erneut öffnen.", "The image was changed in the meantime. Please open it again."));
      return { editor, pos, attrs: node.attrs };
    };
    const current = now();
    requireConnection();
    const form = new FormData();
    form.set("pageId", pageId);
    form.set("file", await markedPicture(result.blob, current.attrs.alt));
    const response = await postUpload(form, { headers: idempotencyHeaders() });
    const data = await response.json();
    if (!response.ok) throw new Error(serverMessage(data.error));
    primePlaceholder(data.url, data.placeholder);
    // Without markings the original comes back.
    const place = now();
    const attrs = result.shapes
      ? { ...place.attrs, src: data.url, original: result.original, annotations: result.shapes }
      : { ...place.attrs, src: result.original, original: null, annotations: null };
    beginUndoStep(place.editor.state);
    place.editor.view.dispatch(place.editor.state.tr.setNodeMarkup(place.pos, undefined, attrs));
    beginUndoStep(place.editor.state);
  }
  const imageSelected = useEditorState({
    editor,
    selector: ({ editor: current }) => !!current?.isActive("image"),
  });
  // What the phone's short bar is for right now (lib/toolbar-layout.ts).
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
  // Link texts in them change when the store learns who may read what.
  useLinkTargetsVersion();
  const headings: { text: string; pos: number; level: number }[] = [];
  editor?.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading")
      headings.push({ text: shownText(node), pos, level: node.attrs.level });
  });
  // The mention dialog's day of the journal (components/mention-picker.tsx).
  async function insertDayLink(date: string) {
    try {
      const link = await linkJournalDay(workspaceId, pageId, date);
      editor
        ?.chain()
        .focus()
        .insertContent(ownLink(`/#page=${link.dayId}`, link.title))
        .run();
      setReferences(false);
      setReferenceQuery("");
    } catch (e) {
      onError((e as Error).message);
    }
  }
  // The id of the block at `pos`: its own, a new one (written into the
  // document, not undone with ⌘Z), or – reading only – one the server
  // gives the blocks of the stored document (only to people who may edit
  // the page; readers get a refusal for a block without id).
  async function blockIdAt(pos: number) {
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
      ...(rowId ? { rowId } : {}),
      index: blocks.indexOf(block),
      text: blockText(block.node, 200),
    });
    return result.blockId ? { id: result.blockId, node: block.node } : null;
  }
  // The link dialog works on the selection grown to the whole link it
  // touches: text and address prefilled (#530).
  const linkField = useRef<HTMLInputElement>(null);
  const linkErrorId = useId();
  const openLinkDialog = () => {
    if (!editor || editor.isDestroyed) return;
    const target = linkTarget(editor.state);
    setLinkEdit({ ...target, held: holdRange(editor.state, target) });
    setLinkText(target.text);
    setLinkUrl(target.href || String(editor.getAttributes("link").href || ""));
    setLinkError(false);
    setLink(true);
  };
  // What the dialog was opened for, where it is now; null when its text
  // was changed meanwhile.
  const linkEditNow = (state: EditorState): LinkTarget | null => {
    const range = linkEdit && heldRange(state, linkEdit.held);
    const target = linkEdit && range ? { ...linkEdit, ...range } : null;
    return target && targetFits(state, target) ? target : null;
  };
  copyBlockLink.current = async (pos: number) => {
    try {
      const found = await blockIdAt(pos);
      if (!found) throw new Error(t("Dieser Block lässt sich nicht verlinken.", "This block cannot be linked."));
      const url = `${location.origin}${blockLinkHref({ pageId, ...(rowId ? { rowId } : {}), blockId: found.id })}`;
      const label = blockLinkLabel(pages.find((p) => p.id === pageId)?.title || "", blockText(found.node));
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
        if (!(await copyOrShow(url))) return;
      }
      showToast({ text: t("Link zum Block kopiert", "Link to block copied") });
    } catch (e) {
      onError(serverMessage((e as Error).message));
    }
  };
  // The mention dialog's hits in the order they are shown; mouse and
  // keyboard pick through the same list.
  const referenceBlockSearch = useBlockReferences(workspaceId, references ? referenceQuery : "", pageId);
  const referenceBlocks = [
    ...ownHeadingReferences(rowId ? [] : headings, referenceQuery, pageId, pages.find((p) => p.id === pageId)?.title || ""),
    ...referenceBlockSearch.hits,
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
      if (!blockId) throw new Error(t("Dieser Block lässt sich nicht verlinken.", "This block cannot be linked."));
      editor
        ?.chain()
        .focus()
        .insertContent(ownLink(blockLinkHref({ pageId: hit.pageId, blockId }), blockLinkLabel(hit.pageTitle || t("Ohne Titel", "Untitled"), hit.text)))
        .run();
      setReferences(false);
      setReferenceQuery("");
    } catch (e) {
      onError(serverMessage((e as Error).message) || t("Der Link konnte nicht eingefügt werden.", "The link could not be inserted."));
    }
  };
  // A hit of the mention dialog goes into the text as a page chip, a person
  // as a mention.
  const pickReference = (choice: MentionChoice) => {
    if (choice.kind === "day") return void insertDayLink(choice.date);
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
    // A record's property (#1885): the reference and a space after it.
    if (choice.kind === "property") {
      editor
        ?.chain()
        .focus()
        .insertContent([{ type: RECORD_VALUE, attrs: { href: recordValueHref({ pageId: choice.record.id, rowId: choice.record.rowId }), field: choice.fieldId } }, { type: "text", text: " " }])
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
      void api<{ url: string; name: string }>("/api/command", { action: "media.use", fileId: chosen.id, pageId })
        .then((file) =>
          editor
            ?.chain()
            .focus()
            .insertContent([{ type: "text", text: file.name, marks: [{ type: "link", attrs: { href: file.url } }] }, { type: "text", text: " " }])
            .run(),
        )
        .catch((e) => onError(serverMessage((e as Error).message) || t("Die Datei konnte nicht eingefügt werden.", "The file could not be inserted.")));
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
      // Someone who may not see the page hears nothing of the task: say so
      // (as "Zuweisen …" in My tasks does). Without an answer, nothing.
      const { id, name } = choice.member;
      if (id !== userId)
        void api<{ unseeing: { id: string }[] }>("/api/command", { action: "tasks.assignable", items: [{ kind: "task", pageId, rowId: rowId ?? null, index: 0 }] })
          .then((r) => {
            if (r.unseeing.some((p) => p.id === id))
              showToast({ text: t(`${name} sieht diese Seite nicht.`, `${name} can't see this page.`), detail: t("Teile zuerst die Seite, sonst erfährt niemand von der Aufgabe.", "Share the page first, or the task goes unnoticed."), tone: "note" });
          })
          .catch(() => undefined);
      return;
    }
    const chain = editor?.chain().focus();
    const display = referenceAsCard.current ? "card" : "chip";
    if (choice.kind === "page") chain?.insertContent(ownLink(`/#page=${choice.page.id}`, choice.title, display));
    else if (choice.kind === "record")
      chain?.insertContent(ownLink(`/${pageLocationHash({ pageId: choice.record.id, rowId: choice.record.rowId })}`, choice.title, display));
    else chain?.insertContent({ type: "mention", attrs: { userId: choice.member.id, label: choice.member.name } });
    chain?.run();
    setReferences(false);
    setReferenceQuery("");
  };
  const referenceBlockItems = referenceBlocks.map((hit) => ({ key: blockReferenceKey(hit), pick: () => void pickBlock(hit) }));
  const blocksLabelId = useId();
  // Opened by "@" and left without a hit: the "@" and what was searched
  // are typed into the text, as without the dialog.
  // A date chip's dialog (#983): opened on the chip at `pos`, it follows
  // the chip while the text changes; when the chip is gone, it closes.
  openDateChip.current = (pos: number) => {
    const node = editor?.state.doc.nodeAt(pos);
    const value = node?.type.name === DATE_CHIP ? chipValue(node) : null;
    if (!value) return;
    dateChipPos.current = pos;
    dateChipNode.current = editor ? holdNode(editor.state, pos) : null;
    setDateChip({ pos, value });
  };
  const dateChipOpen = !!dateChip;
  useEffect(() => {
    if (!editor || !dateChipOpen) return;
    // Mapped from its left side: changing the chip (setNodeMarkup) replaces
    // the node, which counts as deleted from the right side and would close
    // the dialog after every change. A chip that is really gone leaves
    // something else at the position, so the node's type decides.
    const follow = ({ transaction }: { transaction: { mapping: { mapResult: (pos: number, assoc?: number) => { pos: number; deleted: boolean } } } }) => {
      // Others' changes replace the whole document: then the chip's own
      // element tells (lib/held-position.ts).
      const pos = heldNode(editor.state, dateChipNode.current) ?? transaction.mapping.mapResult(dateChipPos.current, -1).pos;
      const node = editor.state.doc.nodeAt(pos);
      const value = node?.type.name === DATE_CHIP ? chipValue(node) : null;
      dateChipPos.current = value ? pos : -1;
      if (value) dateChipNode.current = holdNode(editor.state, pos);
      setDateChip(value ? { pos, value } : null);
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
    void linkJournalDay(workspaceId, pageId, date)
      .then((link) => {
        window.location.hash = `page=${link.dayId}`;
      })
      .catch((e) => onError(serverMessage((e as Error).message) || t("Der Journal-Tag konnte nicht geöffnet werden.", "The journal day could not be opened.")));
  };
  const typeReferenceAt = () => {
    referenceByAt.current = false;
    editor?.chain().focus().insertContent({ type: "text", text: `@${referenceQuery}` }).run();
    setReferences(false);
    setReferenceQuery("");
  };
  // A pasted block link: "Page › start of the block" as a page link. The
  // server answers only with what this person may read.
  pasteBlockLink.current = async (target: BlockTarget) => {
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
    editor.chain().focus().insertContentAt(at, ownLink(href, label)).run();
  };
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
              if (rowId && !event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusInside(false);
            }
          : undefined
      }
    >
      <div className={`document-writing-surface${suggesting && editable ? " suggesting" : ""}`}>
        {editable && !embedded && !source && toolbarShown && (
          <div
            // An opened record's toolbar docks at the bottom edge on a
            // phone like a document's (app/globals.css, #648).
            className={`editor-toolbar${rowId && !toolbarInPlace ? " record-toolbar" : ""}${toolbarResting && !touchPhone ? " editor-toolbar-resting" : ""}`}
            role="toolbar"
            ref={toolbarKeys}
            aria-label={t("Textformatierung", "Text formatting")}
            // Buttons keep the caret and selection in the text; fields and
            // pickers still take focus.
            onMouseDown={(event) => {
              if ((event.target as HTMLElement).closest("button"))
                event.preventDefault();
            }}
          >
            {/* The buttons in the person's order, hidden ones left out,
                dividers between groups (#292, lib/toolbar-layout.ts).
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
                const pointer = event?.nativeEvent as PointerEvent | undefined;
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
                colorSelection.current = holdRange(editor.state);
              };
              const colourItems = () => (
                <ColourItems
                  editor={editor}
                  onText={(color) => colorChain()?.setTextColor(color).run()}
                  onHighlight={(color) => colorChain()?.setHighlight({ color }).run()}
                  onClear={() => colorChain()?.unsetTextColor().unsetHighlight().run()}
                />
              );
              const stepBack = (step: "undo" | "redo") => {
                if (editor && !undoInTitle(editor.view, step)) editor.chain().focus()[step]().run();
              };
              const buttons: Record<ToolbarButton, () => ReactNode> = {
                undo: () => (
                  <button
                    title={t("Rückgängig", "Undo")}
                    onClick={() => stepBack("undo")}
                  >
                    <ArrowUUpLeft />
                  </button>
                ),
                redo: () => (
                  <button
                    title={t("Wiederholen", "Redo")}
                    onClick={() => stepBack("redo")}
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
                      onClick={() => void copySelectedImage()}
                    >
                      <CopySimple />
                    </button>
                  </>
                ),
                bold: () => (
                  <button
                    title={t("Fett", "Bold")}
                    aria-pressed={!!editor?.isActive("bold")}
                    className={editor?.isActive("bold") ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleBold().run()}
                  >
                    <TextB />
                  </button>
                ),
                italic: () => (
                  <button
                    title={t("Kursiv", "Italic")}
                    aria-pressed={!!editor?.isActive("italic")}
                    className={editor?.isActive("italic") ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleItalic().run()}
                  >
                    <TextItalic />
                  </button>
                ),
                underline: () => (
                  <button
                    title={t("Unterstrichen", "Underline")}
                    aria-pressed={!!editor?.isActive("underline")}
                    className={editor?.isActive("underline") ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleUnderline().run()}
                  >
                    <TextUnderline />
                  </button>
                ),
                strike: () => (
                  <button
                    title={t("Durchgestrichen", "Strikethrough")}
                    aria-pressed={!!editor?.isActive("strike")}
                    className={editor?.isActive("strike") ? "active" : ""}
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
                    aria-pressed={!!editor?.isActive("highlight")}
                    className={editor?.isActive("highlight") ? "active" : ""}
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
                      <FormatMenuContent collisionPadding={safeCollisionPadding()} className="dropdown color-menu" sideOffset={6}>
                        {colourItems()}
                      </FormatMenuContent>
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
                    aria-pressed={!!editor?.isActive("superscript")}
                    className={editor?.isActive("superscript") ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleSuperscript().run()}
                  >
                    <TextSuperscript />
                  </button>
                ),
                subscript: () => (
                  <button
                    title={t("Tiefgestellt", "Subscript")}
                    aria-pressed={!!editor?.isActive("subscript")}
                    className={editor?.isActive("subscript") ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleSubscript().run()}
                  >
                    <TextSubscript />
                  </button>
                ),
                spoiler: () => (
                  <button
                    title={t("Verdecken (Spoiler)", "Hide (spoiler)") + (keyHints.keys("Mod+Alt+H") && ` · ${keyHints.keys("Mod+Alt+H")}`)}
                    aria-pressed={!!editor?.isActive("spoiler")}
                    className={editor?.isActive("spoiler") ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleMark("spoiler").run()}
                  >
                    <EyeSlash />
                  </button>
                ),
                // Flashcards (lib/cloze-mark.ts): the selection as a gap with
                // a new number, or the gap at the cursor removed.
                cloze: () => (
                  <button
                    title={t("Lücke (Lernkarte)", "Cloze (flashcard)") + (keyHints.keys("Mod+Alt+G") && ` · ${keyHints.keys("Mod+Alt+G")}`)}
                    aria-pressed={!!editor?.isActive("cloze")}
                    className={editor?.isActive("cloze") ? "active" : ""}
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
                    className={`suggest-toggle${suggesting ? " active" : ""}`}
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
                    aria-pressed={!!editor?.isActive("bulletList")}
                    className={editor?.isActive("bulletList") ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleBulletList().run()}
                  >
                    <ListBullets />
                  </button>
                ),
                orderedList: () => (
                  <button
                    title={t("Nummerierte Liste", "Numbered list")}
                    aria-pressed={!!editor?.isActive("orderedList")}
                    className={editor?.isActive("orderedList") ? "active" : ""}
                    onClick={() => editor?.chain().focus().toggleOrderedList().run()}
                  >
                    <ListNumbers />
                  </button>
                ),
                taskList: () => (
                  <button
                    title={t("Aufgabenliste", "Task list")}
                    aria-pressed={!!editor?.isActive("taskList")}
                    className={editor?.isActive("taskList") ? "active" : ""}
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
                  <button title={t("Block nach oben", "Move block up")} aria-label={t("Block nach oben", "Move block up")} onClick={() => moveBlock(-1)}>
                    <ArrowUp />
                  </button>
                ),
                blockDown: () => (
                  <button title={t("Block nach unten", "Move block down")} aria-label={t("Block nach unten", "Move block down")} onClick={() => moveBlock(1)}>
                    <ArrowDown />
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
              };
              const applies = (item: ToolbarItem) =>
                isToolbarBlock(item)
                  ? !!commandOf(item)
                  : item === "imageTools"
                  ? !!imageSelected
                  : item === "mediaWidth"
                    ? !!editor && selectedMediaWidth !== null
                    : item === "taskDue"
                      ? !!editor?.isActive("taskItem")
                      : item === "cloze"
                        ? !hiddenModules.includes("flashcards")
                        : item === "comment"
                          ? commentsShown
                          : true;
              // A group: one button opening a menu of its buttons.
              const chain = () => editor?.chain().focus();
              const grouped: Record<GroupableButton, Omit<ToolbarGroupEntry, "key">> = {
                undo: { label: t("Rückgängig", "Undo"), icon: <ArrowUUpLeft />, run: () => stepBack("undo") },
                redo: { label: t("Wiederholen", "Redo"), icon: <ArrowUUpRight />, run: () => stepBack("redo") },
                bold: { label: t("Fett", "Bold"), icon: <TextB />, run: () => chain()?.toggleBold().run(), active: !!editor?.isActive("bold") },
                italic: { label: t("Kursiv", "Italic"), icon: <TextItalic />, run: () => chain()?.toggleItalic().run(), active: !!editor?.isActive("italic") },
                underline: { label: t("Unterstrichen", "Underline"), icon: <TextUnderline />, run: () => chain()?.toggleUnderline().run(), active: !!editor?.isActive("underline") },
                strike: { label: t("Durchgestrichen", "Strikethrough"), icon: <TextStrikethrough />, run: () => chain()?.toggleStrike().run(), active: !!editor?.isActive("strike") },
                code: { label: t("Inline-Code", "Inline code"), icon: <CodeSimple />, run: () => chain()?.toggleCode().run(), active: inlineCode === "on", disabled: inlineCode === "block" },
                highlight: { label: t("Markieren", "Highlight"), icon: <Highlighter />, run: () => chain()?.toggleHighlight().run(), active: !!editor?.isActive("highlight") },
                comment: { label: t("Kommentieren", "Comment"), icon: <ChatCircle />, run: () => editor?.view.dom.dispatchEvent(new CustomEvent("comment-create")) },
                superscript: { label: t("Hochgestellt", "Superscript"), icon: <TextSuperscript />, run: () => chain()?.toggleSuperscript().run(), active: !!editor?.isActive("superscript") },
                subscript: { label: t("Tiefgestellt", "Subscript"), icon: <TextSubscript />, run: () => chain()?.toggleSubscript().run(), active: !!editor?.isActive("subscript") },
                spoiler: { label: t("Verdecken (Spoiler)", "Hide (spoiler)"), icon: <EyeSlash />, run: () => chain()?.toggleMark("spoiler").run(), active: !!editor?.isActive("spoiler") },
                cloze: { label: t("Lücke (Lernkarte)", "Cloze (flashcard)"), icon: <Cards />, run: () => (editor?.isActive("cloze") ? chain()?.unsetCloze().run() : chain()?.setCloze().run()), active: !!editor?.isActive("cloze") },
                suggest: { label: t("Vorschlagen", "Suggest"), icon: <PencilLine />, run: () => setSuggesting(!suggesting), active: suggesting },
                authors: { label: t("Autoren anzeigen", "Show authors"), icon: <UsersThree />, run: () => setAuthorsOn(!authorsOn), active: authorsOn },
                link: {
                  label: "Link",
                  icon: <LinkIcon />,
                  run: () => {
                    openLinkDialog();
                  },
                },
                bulletList: { label: t("Aufzählung", "Bulleted list"), icon: <ListBullets />, run: () => chain()?.toggleBulletList().run(), active: !!editor?.isActive("bulletList") },
                orderedList: { label: t("Nummerierte Liste", "Numbered list"), icon: <ListNumbers />, run: () => chain()?.toggleOrderedList().run(), active: !!editor?.isActive("orderedList") },
                taskList: { label: t("Aufgabenliste", "Task list"), icon: <CheckSquare />, run: () => chain()?.toggleTaskList().run(), active: !!editor?.isActive("taskList") },
                blockUp: { label: t("Block nach oben", "Move block up"), icon: <ArrowUp />, run: () => moveBlock(-1) },
                blockDown: { label: t("Block nach unten", "Move block down"), icon: <ArrowDown />, run: () => moveBlock(1) },
                indent: { label: t("Einrücken", "Indent"), icon: <TextIndent />, run: () => shiftText(false), disabled: !shiftable?.includes("i") },
                outdent: { label: t("Ausrücken", "Outdent"), icon: <TextOutdent />, run: () => shiftText(true), disabled: !shiftable?.includes("o") },
                inlineMath: { label: t("Inline-Formel", "Inline formula"), icon: <FunctionIcon />, run: openInlineMath },
                addBlock: { label: t("Block hinzufügen", "Add block"), icon: <Plus />, run: addBlockHere },
              };
              const groupedOf = (item: GroupableItem): Omit<ToolbarGroupEntry, "key"> => {
                if (!isToolbarBlock(item)) return grouped[item];
                const command = commandOf(item);
                const Icon = command?.icon ?? Plus;
                return { label: command?.name ?? "", icon: <Icon />, run: () => insertBlock(item), disabled: !!command?.disabled };
              };
              // On a phone about eight buttons for what one is doing, the
              // rest behind "Mehr" (lib/toolbar-layout.ts).
              const compact = touchPhone ? phoneToolbar(layout, phoneContext ?? "text", applies) : null;
              if (compact) {
                const own: Partial<Record<ToolbarButton, () => ReactNode>> = {
                  heading: () => <HeadingMenu editor={editor} row />,
                  list: () => <ListMenu editor={editor} row />,
                  align: () => <AlignMenu editor={editor} row />,
                  color: colourItems,
                };
                const single: Partial<Record<ToolbarButton, Omit<ToolbarGroupEntry, "key">>> = {
                  ...grouped,
                  outline: { label: t("Inhaltsverzeichnis", "Table of contents"), icon: <TreeView />, run: () => outline.toggle() },
                  taskDue: {
                    label: t("Fälligkeit setzen", "Set due date"),
                    icon: <CalendarBlank />,
                    run: () => {
                      const anchor = editor?.view.dom.closest(".editor-wrapper")?.querySelector<HTMLElement>(".toolbar-more-button");
                      if (editor && anchor) pickTaskDue(editor.view, anchor);
                    },
                  },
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
                        nodes: items.flatMap((item) => (own[item] ? [{ key: item, node: own[item]!() }] : [])),
                        entries: items.flatMap((item) => (single[item] ? [{ key: item, ...single[item]! }] : [])),
                      }))}
                    />
                  </>
                );
              }
              return toolbarEntries(layout, applies).map((entry, i) =>
                entry === TOOLBAR_DIVIDER ? (
                  <span key={`divider-${i}`} className="toolbar-separator" role="separator" />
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
                // Text and selection stay (ProseMirror keeps its selection), a
                // tap into the text brings the keyboard back.
                onClick={closeKeyboard}
              >
                <span className="editor-hide-keyboard-icon" aria-hidden="true">
                  <Keyboard />
                  <CaretDown weight="bold" />
                </span>
              </button>
            )}
          </div>
        )}
        {(() => {
          if (!editor || embedded) return null;
          const groups = suggestionGroups(editor.state.doc);
          if (!groups.length) return null;
          const ids = new Set(groups.map((g) => g.id));
          const apply = (accept: boolean, test: (a: { id: string; kind: string }) => boolean) =>
            editor.view.dispatch(resolveSuggestions(editor.state, accept, test));
          return (
            <div className="suggestion-bar" ref={suggestionBar} role="region" aria-label={t("Vorschläge", "Suggestions")}>
              <button type="button" className="suggestion-count" aria-expanded={suggestionList} onClick={() => setSuggestionList(!suggestionList)}>
                <PencilLine size={15} />
                {ids.size} {ids.size === 1 ? t("Vorschlag", "Suggestion") : t("Vorschläge", "Suggestions")}
              </button>
              {editable && (
                <>
                  <button type="button" className="text-button" onClick={() => (nextSuggestion(suggestionBar.current), apply(true, () => true))}>
                    {t("Alle annehmen", "Accept all")}
                  </button>
                  <button type="button" className="text-button" onClick={() => (nextSuggestion(suggestionBar.current), apply(false, () => true))}>
                    {t("Alle ablehnen", "Reject all")}
                  </button>
                </>
              )}
              {suggestionList && (
                <ul className="suggestion-list">
                  {groups.map((g) => {
                    const text = g.text.length > 80 ? `${g.text.slice(0, 78)}…` : g.text;
                    const decide = (button: HTMLElement, accept: boolean) => {
                      suggestionButton.current = accept ? "button:first-child" : "button:last-child";
                      nextSuggestion(button.closest("li"));
                      apply(accept, (a) => a.id === g.id);
                    };
                    return (
                    <li key={`${g.id}:${g.kind}`} className={`suggestion-item ${g.kind}`}>
                      <button
                        type="button"
                        className="suggestion-jump"
                        onClick={() => {
                          editor.chain().focus().setTextSelection(g.from).run();
                          const node = editor.view.domAtPos(g.from).node as HTMLElement;
                          reveal(node.nodeType === 1 ? (node as Element) : node.parentElement);
                        }}
                      >
                        <strong>{g.name || t("Jemand", "Someone")}</strong>
                        <span>{g.kind === "insert" ? t("fügt ein", "inserts") : t("löscht", "deletes")}</span>
                        <q>{text}</q>
                      </button>
                      {editable && (
                        <span className="suggestion-actions">
                          <button type="button" aria-label={t(`Annehmen: ${text}`, `Accept: ${text}`)} title={t("Annehmen", "Accept")} onClick={(e) => decide(e.currentTarget, true)}>
                            <Check size={15} />
                          </button>
                          <button type="button" aria-label={t(`Ablehnen: ${text}`, `Reject: ${text}`)} title={t("Ablehnen", "Reject")} onClick={(e) => decide(e.currentTarget, false)}>
                            <X size={15} />
                          </button>
                        </span>
                      )}
                    </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })()}
        {authorsOn && !embedded && (
          <aside className="author-legend" aria-label={t("Autoren", "Authors")}>
            <div className="author-legend-head">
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
                  const colors = authorColors(authorShares.map(([uid]) => uid));
                  return authorShares.map(([uid, chars]) => (
                    <li key={uid ?? "earlier"}>
                      <span
                        className={`author-swatch${uid ? "" : " earlier"}`}
                        style={uid ? { background: authorColor(colors, uid, 0.6) } : undefined}
                        aria-hidden
                      />
                      <span className="author-name">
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
            onCopyLink={(pos) => void copyBlockLink.current(pos)}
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
              onReplace={(pos, file) => void replaceImage(pos, file)}
              onAnnotate={(pos) => {
                // Selected without the focus (see the effect on `annotate`).
                editor.commands.setNodeSelection(pos);
                annotateSelectedImage();
              }}
              onCopyImage={(pos) => {
                editor.chain().focus().setNodeSelection(pos).run();
                void copySelectedImage();
              }}
              // Masks for flashcards: in a record's document, or on an
              // image that has them.
              onOcclusion={(pos) => editOcclusion(pos)}
              occlusionOffered={(pos) => !!rowId || !!editor.state.doc.nodeAt(pos)?.attrs.occlusion}
              onCopyLink={(pos) => void copyBlockLink.current(pos)}
              onAi={editable && aiImages !== "hidden" ? (pos) => (aiImages === "blocked" ? onError(aiBlockedHint) : setAiPicture(pos)) : undefined}
              comments={commentsShown}
            />
          )}
          {/* The menu of a tabs block's tab, its icon and text colour (#1954). */}
          {editor && editable && <TabsTools editor={editor} />}
          {/* The handles, menus and "+" bars of tables (#240). */}
          {editor && editable && (
            <TableControls
              editor={editor}
              convert={canCreatePages && !embedded && !draft ? { run: () => void convertTableToDatabase(), busy: convertingTable } : undefined}
            />
          )}
          {embedded ? (
            <EditorContent editor={editor} />
          ) : (
            <DocumentBlockControls
              editor={editor}
              onCopyLink={(pos) => void copyBlockLink.current(pos)}
              onTurnIntoPage={editable && canCreatePages && !(rowId && templateDraft) ? (positions) => turnIntoPage.current(positions) : undefined}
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
                      openAi.current();
                    }
                  : undefined
              }
              onRenameFile={
                editable && !draft
                  ? (pos) => {
                      const block = editor?.state.doc.nodeAt(pos);
                      if (block) void renameFileAt(String(block.attrs.src || ""), String(block.attrs.title || block.attrs.alt || ""), t);
                    }
                  : undefined
              }
              comments={commentsShown}
              editableHint={editable}
            >
              {/* Until the editor's view exists (a moment after its code
                  ran): the stored text in its place (components/document-preview.tsx). */}
              {!editor && !rowId && previewable(initial.current.html) ? <DocumentPreviewText html={initial.current.html} /> : <EditorContent editor={editor} />}
            </DocumentBlockControls>
          )}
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
            // The same block as an upload of the file (lib/file-blocks.ts).
            editor?.chain().focus().insertContent(fileBlock({ url: file.url, name: file.name, type: file.mime }) as JSONContent).command(({ tr }) => caretBelow(tr)).run();
          }}
        />
      )}
      <input
        ref={uploadRef}
        type="file"
        hidden
        onChange={(e) => {
          if (e.target.files?.[0]) void upload(e.target.files[0]);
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
          focusSearch={!slash.touch}
          parent={slashParent}
          onBack={() => slashBack.current()}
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
              slashPick.current(slashActive);
            } else if (event.key === "ArrowRight" && !slash.sub && slashMatches[slashActive]?.children) {
              event.preventDefault();
              slashPick.current(slashActive);
            } else if (event.key === "ArrowLeft" && slash.sub) {
              event.preventDefault();
              slashBack.current();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setSlash(null);
              editor?.commands.focus();
            }
          }}
          onPick={(index) => slashPick.current(index)}
          onHover={setSlashActive}
          onClose={() => setSlash(null)}
          container={editor && !editor.isDestroyed ? layerHost(editor.view.dom) : null}
        />
      )}
      <EmojiSuggest suggest={emojiSuggest} />
      <TaskDateSuggest suggest={taskDateSuggest} />
      {editable && <TagSuggest suggest={tagSuggest} tags={mentionTagChoices} createTags={createTags} create={createMentionTag} />}
      {!embedded && (
        <TextMenu
          editor={editor}
          userId={userId}
          editable={editable}
          ai={aiWrite}
          aiHint={aiBlockedHint}
          onAi={() => openAi.current()}
          cards={aiCards}
          comments={commentsShown}
          onCards={(text) => window.dispatchEvent(new CustomEvent("flowplan:flashcards-ai", { detail: { pageId, rowId: rowId || null, text } }))}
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
          aside
          useLabel={t("Einfügen", "Insert")}
          onClose={() => setClipping(false)}
          onUse={async (clip) => {
            const url = await upload(clip.file, undefined, "clip");
            if (!url) return; // The recorder still has the clip.
            setClipping(false);
            const fileId = /^\/api\/files\/([0-9a-f-]{36})$/.exec(url)?.[1];
            if (fileId) void import("./clip-client").then(({ registerClip }) => registerClip(fileId, clip.seconds, clip.source));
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
        onInsert={(file, toText, summarize, actions, seconds, transcript) =>
          new Promise<void>((done) => {
            void insertVoice(file, toText, summarize, actions, transcript, seconds, () => (setVoice(false), done())).finally(done);
          })
        }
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
        <div className="linked-source-list">
          {syncedPicker?.length ? (
            syncedPicker.map((block) => (
              <button key={block.id} className="synced-choice" onClick={() => insertSynced(block.id)}>
                <strong>{block.preview}</strong>
                {block.origin && <small>{t(`aus „${block.origin}“`, `from “${block.origin}”`)}</small>}
              </button>
            ))
          ) : (
            <p className="muted">
              {t("Noch keine synchronisierten Blöcke. Erstelle einen mit /sync.", "No synced blocks yet. Create one with /sync.")}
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
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          boardSearchField.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor?.commands.focus();
        }}
      >
        <input
          ref={boardSearchField}
          aria-label={t("Whiteboard suchen", "Search whiteboard")}
          value={boardSearch}
          onChange={(event) => setBoardSearch(event.target.value)}
          placeholder={t("Whiteboard suchen …", "Search whiteboards …")}
        />
        <div className="linked-source-list">
          {canCreatePages && <button
            className="button primary"
            disabled={creatingBoard.busy}
            onClick={() => {
              void creatingBoard.run(async () => {
                const host = homeRef.current;
                try {
                  const created = await api<{ id: string }>("/api/command", {
                    action: "page.create",
                    workspaceId: host.workspace_id,
                    spaceId: host.space_id,
                    parentId: host.id,
                    ...(rowId ? { parentRowId: rowId } : {}),
                    title: boardSearch.trim() || t("Whiteboard", "Whiteboard"),
                    kind: "whiteboard",
                  });
                  insertBoard(created.id);
                } catch (error) {
                  onError((error as Error).message);
                }
              });
            }}
          >
            {t("Neues Whiteboard erstellen", "Create new whiteboard")}
          </button>}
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
                  void addDatabase(type);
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
        <div className="linked-source-list">
          {linkedShown.map((source) => (
              <button
                className="button"
                key={source.id}
                aria-description={source.space || undefined}
                disabled={linking}
                onClick={async () => {
                  setLinking(true);
                  try {
                    const data = await api<{
                      database: { views: import("@/lib/types").View[]; fields: import("@/lib/types").Field[] };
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
                          `„${source.label}“ hat keine Relation zu dieser Datenbank. Erstelle dort zuerst eine Relation.`,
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
                  } catch (error) {
                    onError((error as Error).message);
                  } finally {
                    setLinking(false);
                  }
                }}
              >
                <span className="transfer-target-name">
                  <span>{source.label}</span>
                  {source.space && <small aria-hidden="true">{source.space}</small>}
                </span>
              </button>
            ))}
          {!linkedShown.length && <p className="muted">{t("Keine passende Datenbank.", "No matching database.")}</p>}
        </div>
      </Modal>
      <Modal sheet open={link} onClose={() => setLink(false)} title={linkEdit?.href ? t("Link bearbeiten", "Edit link") : t("Link einfügen", "Insert link")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const href = typedAddress(linkUrl);
            if (href) {
              if (editor && !editor.isDestroyed) {
                // Someone may have edited the text meanwhile: then the
                // selection decides again.
                const state = editor.state;
                const target = linkEditNow(state) ?? linkTarget(state);
                const tr = applyLinkEdit(state, target, { text: linkText, href });
                if (tr) {
                  beginUndoStep(state);
                  editor.view.dispatch(tr);
                  beginUndoStep(editor.state);
                }
                editor.commands.focus();
              }
              setLink(false);
            } else {
              setLinkError(true);
              linkField.current?.focus();
            }
          }}
        >
          {linkEdit?.textEditable && (
            <label>
              {t("Text", "Text")}
              <input
                value={linkText}
                onChange={(e) => setLinkText(e.target.value)}
                placeholder={linkEdit.from === linkEdit.to ? t("Leer: die Adresse", "Empty: the address") : undefined}
              />
            </label>
          )}
          <label>
            {t("Adresse", "Address")}
            <input
              ref={linkField}
              autoFocus
              inputMode="url"
              value={linkUrl}
              aria-invalid={linkError || undefined}
              aria-describedby={linkError ? linkErrorId : undefined}
              onChange={(e) => {
                setLinkUrl(e.target.value);
                setLinkError(false);
              }}
              placeholder="https://…"
            />
          </label>
          {linkError && (
            <p className="error" role="alert" id={linkErrorId}>
              {t("Bitte eine gültige URL eingeben.", "Please enter a valid URL.")}
            </p>
          )}
          <div className="modal-actions">
            {linkEdit?.href && (
              <button
                type="button"
                className="button"
                onClick={() => {
                  if (editor && !editor.isDestroyed) {
                    const state = editor.state;
                    const now = linkEditNow(state);
                    const tr = now ? removeLink(state, now) : null;
                    if (tr) editor.view.dispatch(tr);
                    else editor.chain().focus().extendMarkRange("link").unsetLink().run();
                    editor.commands.focus();
                  }
                  setLink(false);
                }}
              >
                {t("Link entfernen", "Remove link")}
              </button>
            )}
            <button className="button primary">{linkEdit?.href ? t("Speichern", "Save") : t("Einfügen", "Insert")}</button>
          </div>
        </form>
      </Modal>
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
        properties={referenceProperty ? "only" : "too"}
        own={ownRecord}
        peopleFirst={referenceTask}
        selfId={userId}
        extra={{
          items: referenceBlockItems,
          search: referenceBlockSearch,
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
        onClose={closeEmbed}
        title={t("Inhalt einbetten", "Embed content")}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (embedBusy) return;
            const run = ++embedRun.current;
            setEmbedBusy(true);
            try {
              // A Nextcloud share link of a listed server (#1274): its card.
              const cloud = nextcloudShareOf(embedUrl, nextcloudConsentState().servers ?? []);
              if (cloud) {
                const node = { type: "media", attrs: { src: cloud.url, kind: "nextcloud", title: cloud.file } };
                const selection = editor?.state.selection;
                if (selection instanceof NodeSelection) editor?.chain().focus().insertContentAt(selection.to, node).run();
                else editor?.chain().focus().insertContent(node).run();
                closeEmbed();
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
              if (run !== embedRun.current || editor?.isDestroyed) return;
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
                closeEmbed();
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
              closeEmbed();
            } catch (err) {
              if (run !== embedRun.current) return;
              setEmbedBusy(false);
              onError((err as Error).message);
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
              readOnly={embedBusy}
              onChange={(e) => setEmbedUrl(e.target.value)}
            />
          </label>
          <div className="modal-actions">
            <button type="button" className="button" onClick={closeEmbed}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button className="button primary" disabled={embedBusy}>
              {embedBusy ? t("Wird geladen …", "Loading …") : t("Einbetten", "Embed")}
            </button>
          </div>
        </form>
      </Modal>
      <Modal sheet
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          editor?.commands.focus();
        }}
        open={!!footnote}
        onClose={() => setFootnote(null)}
        title={!footnote?.node ? t("Fußnote einfügen", "Insert footnote") : t("Fußnote bearbeiten", "Edit footnote")}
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
          {/* The note's own small syntax (lib/footnote-format.ts). */}
          <p id="footnote-format-hint" className="muted footnote-format-hint">
            {t("**fett**, *kursiv*, `Code` und Links: [Text](https://…) oder einfach die Webadresse", "**bold**, *italic*, `code` and links: [text](https://…) or just the web address")}
          </p>
          <p id="footnote-place-hint" className="muted footnote-format-hint">
            {t("Erscheint nummeriert unter „Fußnoten“ am Ende der Seite.", "Appears numbered under “Footnotes” at the end of the page.")}
          </p>
          <div className="modal-actions">
            {!!footnote?.node && (
              <button type="button" className="button" onClick={() => saveFootnote(true)}>
                {t("Fußnote entfernen", "Remove footnote")}
              </button>
            )}
            <button className="button primary">{!footnote?.node ? t("Einfügen", "Insert") : t("Speichern", "Save")}</button>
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
type BlockHit = {
  pageId: string;
  pageTitle: string;
  blockId: string | null;
  // Among the page's linkable blocks (for a block without an id yet).
  index: number;
  text: string;
  level: number | null;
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
  const term = query.trim();
  return useServerHits(
    workspaceId && [...term].length >= 2 ? `/api/blocks?workspace=${workspaceId}&q=${encodeURIComponent(term)}&exclude=${pageId}` : null,
    250,
    (found: BlockHit[]) => found.slice(0, 20),
  );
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
