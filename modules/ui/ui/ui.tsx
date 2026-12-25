"use client";
import { useSubscription, useLayoutSync } from "./effects";
import { cn } from "@/modules/ui/cn";
import { serverMessage } from "@/modules/i18n/server-message";
import { IDEMPOTENCY_CODES, IDEMPOTENCY_HEADER, idempotencyKeyOf } from "@/modules/platform/idempotency-key";
import {
  classifyError,
  describeError,
  NETWORK_ERRORS,
  rememberError,
  type ErrorKind,
  type ErrorText,
} from "@/modules/shared/error-kinds";
import { tr } from "@/modules/i18n/locale-tag";
import { noticeBuild } from "@/modules/platform/stale-copy";
import { nativeApp, nativeRefresh, nativeSaveFile } from "@/modules/ui/native-app";
import { noteOwnAction } from "@/modules/ui/own-action";
import { appCopyUnreachable } from "@/modules/ui/offline-store";
import { useT } from "@/modules/i18n/ui/i18n";
import { LibraryIcon } from "./library-icons";
import { ViewSkeletonBody, type SkeletonViewType } from "./skeleton";
import { useSheetDrag } from "./sheet-drag";
import { SHEET_HANDLE } from "./sheet-drag-shared";
import { useImagePlaceholder } from "@/modules/ui/ui/image-placeholder";
import { showToast } from "./toast";
import { keepDialogForLayer } from "./layer-host";
import { noteCreated } from "@/modules/ui/page-mode-client";
import { noteLocked } from "@/modules/ui/unlock-signal";
import { usingKeyboard } from "./input-modality";
import { Dialog } from "@base-ui/react/dialog";
import { keepKeysGoing, useEscapeLayer, useOutsidePressArmed, useUnmountOnClose } from "./escape-layers";
import { useAboveModalMenus } from "./modal-menu";
import {
  X,
  Cards,
  FileText,
  Table,
  BookOpen,
  Rocket,
  HandWaving,
  Folder,
  Flag,
  Lightbulb,
  Notebook,
  Stack,
  PresentationChart,
  Gauge,
  NotePencil,
  FlowArrow,
  CalendarBlank,
  Kanban,
  SquaresFour,
  List,
  ChartBarHorizontal,
  ChartBar,
  Article,
  ClipboardText,
  ListChecks,
  PuzzlePiece,
  WarningCircle,
  Info,
  Rows,
  CaretDoubleRight,
} from "@phosphor-icons/react";
import { useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";
const icons = {
  file: FileText,
  table: Table,
  book: BookOpen,
  rocket: Rocket,
  hand: HandWaving,
  folder: Folder,
  flag: Flag,
  idea: Lightbulb,
  notes: Notebook,
  stack: Stack,
  whiteboard: PresentationChart,
  dashboard: Gauge,
  notebook: NotePencil,
  workflow: FlowArrow,
  journal: Notebook,
  day: CalendarBlank,
  // Records without an icon of their own (links to them, #96).
  record: Rows,
};
const knownIcon = (name: string): name is keyof typeof icons => Object.hasOwn(icons, name);
// The emoji of a page in the sidebar's rows (the tree, Favoriten): as large
// to the eye as the 17–18 px line icons beside it (#619).
export const SIDEBAR_EMOJI = 14;
// Shared with --sidebar-list-icon-size for inline emoji and uploaded images.
export const SIDEBAR_LIST_ICON = 20;
export function PageIcon({
  name,
  size = 18,
  emojiSize,
  ...props
}: {
  name: string;
  size?: number;
  // An emoji fills its box more than a line icon fills its own: rows of
  // icons (the sidebar, #619) draw it smaller in the same box.
  emojiSize?: number;
  className?: string;
}) {
  if (name?.startsWith("icon:"))
    return <LibraryIcon value={name} size={size} className={props.className} />;
  // Uploaded page images; public pages pass their share URL instead.
  if (/^\/api\/(?:files|share\/[\w-]+\/files)\/[\w-]+$/.test(name || ""))
    return (
      <img
        src={name}
        alt=""
        aria-hidden="true"
        className={`page-image-icon ${props.className || ""}`}
        style={{ width: size, height: size }}
      />
    );
  if (
    name &&
    name.length <= 64 &&
    /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3/u.test(
      name,
    )
  )
    return (
      <span
        {...props}
        className={`page-emoji ${props.className || ""}`}
        style={{ fontSize: emojiSize ?? size, width: size, height: size }}
        aria-hidden="true"
      >
        {name}
      </span>
    );
  const Icon = knownIcon(name) ? icons[name] : FileText;
  return <Icon size={size} {...props} />;
}
export const viewIcons = {
  table: Table,
  board: Kanban,
  calendar: CalendarBlank,
  gallery: SquaresFour,
  list: List,
  timeline: ChartBarHorizontal,
  form: ClipboardText,
  chart: ChartBar,
  feed: Article,
  sprint: Flag,
  study: Cards,
  checklist: ListChecks,
  flowlet: PuzzlePiece,
};
// Where a Modal with `sheet` is a bottom sheet (app/mobile-ux.css, "Sheets").
import { SHEET_MEDIA } from "@/modules/ui/sheet-media";
export { SHEET_MEDIA };
export function Modal({
  open,
  onClose,
  title,
  children,
  wide = false,
  onCloseAutoFocus,
  onOpenAutoFocus,
  onEscapeKeyDown,
  className: classNow = "",
  actions,
  sheet: sheetNow = true,
  subtitle,
  bare = false,
  closeFirst = false,
}: {
  className?: string;
  // The heading holds only the actions (the title stays as the dialog's
  // name for screen readers): a record's header. `closeFirst`: the close
  // button is the first of them, as "»" (a panel at the edge).
  bare?: boolean;
  closeFirst?: boolean;
  // Quieter words after the title ("Blatt 3"); not part of the dialog's name.
  subtitle?: string;
  actions?: ReactNode;
  // Phones (up to 600 px): a bottom sheet with a grab handle that is
  // dragged down to close (modules/ui/ui/sheet-drag.ts) – every dialog by
  // default (#1354); false only for what fills the phone's screen anyway
  // (editors with a canvas, wizards, the command palette).
  sheet?: boolean;
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
  onCloseAutoFocus?: (event: Event) => void;
  // Where focus goes on opening (default: the first focusable element).
  onOpenAutoFocus?: (event: Event) => void;
  // Escape, before the dialog closes (preventDefault keeps it open).
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
}) {
  const t = useT();
  // Closing keeps the look: another one (a phone's full-screen record turning
  // into a sheet once no record is chosen) starts that look's animation, which
  // the dialog waits for – an empty sheet moved in, and the closing dialog took
  // the tap that opened the next record as one beside it and closed that too.
  const [kept, setKept] = useState({ className: classNow, sheet: sheetNow });
  if (open && (kept.className !== classNow || kept.sheet !== sheetNow)) setKept({ className: classNow, sheet: sheetNow });
  const { className, sheet } = open ? { className: classNow, sheet: sheetNow } : kept;
  // Failures while the dialog is open show at its top instead of as a toast
  // behind it (see showError below); confirmations likewise, as a neutral
  // notice (showNotice).
  const [alert, setAlert] = useState<ShownError | null>(null),
    [notice, setNotice] = useState<string | null>(null),
    content = useRef<HTMLDivElement>(null),
    alertRef = useRef<HTMLDivElement>(null),
    overlay = useRef<HTMLDivElement>(null);
  // The content element as state too: the drag attaches once it is there.
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const contentRef = (node: HTMLDivElement | null) => {
    content.current = node;
    setElement(node);
    if (node) restoreFocusLikeRadix(node);
  };
  useSheetDrag(element, sheet && open, { onDismiss: onClose, media: SHEET_MEDIA, backdrop: () => overlay.current });
  useSubscription(() => {
    if (!open) return () => {};
    const sink: DialogSink = {
      el: () => content.current,
      show: (error) => {
        setAlert(error);
        setNotice(null);
      },
      notice: (text) => {
        setAlert(null);
        setNotice(text);
      },
    };
    dialogSinks.push(sink);
    return () => {
      const i = dialogSinks.indexOf(sink);
      if (i >= 0) dialogSinks.splice(i, 1);
      setAlert(null);
      setNotice(null);
    };
  }, [open]);
  useLayoutSync(() => {
    if (alert || notice) alertRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [alert, notice]);
  // The heading sticks to the dialog's top edge (app/globals.css,
  // .modal-heading, #139): a line below it once the content has scrolled
  // (the sentinel at the very top left the dialog's view), and its lower
  // edge as --modal-heading-bottom for sticky parts of the content.
  const [stuck, setStuck] = useState(false);
  useSubscription(() => {
    if (!element) return () => {};
    const heading = element.querySelector<HTMLElement>(":scope > .modal-heading");
    const sentinel = element.querySelector<HTMLElement>(":scope > .modal-scroll-sentinel");
    const observers: { disconnect: () => void }[] = [];
    if (sentinel && typeof IntersectionObserver !== "undefined") {
      const io = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting), { root: element });
      io.observe(sentinel);
      observers.push(io);
    }
    if (heading && typeof ResizeObserver !== "undefined") {
      const measure = () => {
        const top = parseFloat(getComputedStyle(heading).top) || 0;
        element.style.setProperty("--modal-heading-bottom", `${Math.round(top + heading.offsetHeight)}px`);
      };
      const ro = new ResizeObserver(measure);
      ro.observe(heading);
      observers.push(ro);
    }
    return () => {
      observers.forEach((o) => o.disconnect());
      setStuck(false);
    };
  }, [element]);
  // Base UI's Dialog with Radix's behaviour, which callers and specs rely
  // on (the props below take Radix's cancelable events):
  // - Escape the Radix way (modules/ui/ui/escape-layers.ts): onEscapeKeyDown
  //   first, a menu or popover inside closes first (#232), preventDefault()
  //   keeps the dialog open;
  // - opening: nothing when the focus is inside already (autoFocus), else
  //   onOpenAutoFocus, else the first focusable element that is no link,
  //   else the dialog;
  // - closing: onCloseAutoFocus, and no focus return of its own (Radix
  //   returns it only to a Dialog.Trigger, which a Modal has none of).
  useEscapeLayer(open, (event) => {
    onEscapeKeyDown?.(event);
    if (!event.defaultPrevented) keepDialogForLayer(content.current, event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    onClose();
  });
  const unmount = useUnmountOnClose(open);
  const outsidePressCounts = useOutsidePressArmed(open);
  useAboveModalMenus(open);
  const initialFocus = (): HTMLDivElement | false | null => {
    // An autoFocus field took it already: Radix then neither asks nor moves.
    if (content.current?.contains(document.activeElement)) return false;
    const event = new CustomEvent("focusScope.autoFocusOnMount", { cancelable: true });
    // Dispatched on the dialog, as Radix does: a caller finds it in currentTarget.
    if (onOpenAutoFocus) {
      content.current?.addEventListener(event.type, onOpenAutoFocus, { once: true });
      content.current?.dispatchEvent(event);
    }
    if (event.defaultPrevented) return false;
    if (!usingKeyboard()) {
      // Opened by a tap or click: the dialog itself takes the focus (its
      // name is announced, Tab reaches ✕ next) instead of ✕ with a focus
      // ring (modules/ui/ui/input-modality.ts, #346).
      return content.current;
    }
    const first = firstFocusable(content.current);
    if (!first) return content.current;
    // As Radix: without scrolling, and a text field's text selected.
    first.focus({ preventScroll: true });
    if (first instanceof HTMLInputElement) first.select();
    return false;
  };
  // Set while the Modal itself goes away: a dialog rendered only while shown
  // unmounts with open still true, and Radix called onCloseAutoFocus then too.
  const unmounting = useRef(false);
  useLayoutSync(() => {
    // Strict Mode runs this effect twice; the first cleanup is no unmount.
    unmounting.current = false;
    return () => {
      unmounting.current = true;
    };
  }, []);
  const finalFocus = (): false => {
    // Base UI may ask while the dialog stays open (a re-run of its focus effect).
    if (open && !unmounting.current) return false;
    // After React's commit, which asks this while it removes the dialog: React
    // drops the focus events it sees meanwhile, and the focus moved here would
    // reach no onFocus (the phone's writing bar of modules/screens/ui/editor.tsx
    // stayed hidden with the caret in the text). Still within the tap (iOS
    // opens the keyboard only then), unlike Radix's timeout.
    const event = new CustomEvent("focusScope.autoFocusOnUnmount", { cancelable: true });
    if (onCloseAutoFocus) queueMicrotask(() => onCloseAutoFocus(event));
    return false;
  };
  return (
    <Dialog.Root
      open={open}
      actionsRef={unmount}
      onOpenChange={(v, details) => {
        if (v) return;
        // Escape is the layer's (above); focus leaving a modal dialog closes
        // nothing; nor does the end of a press that began before it opened.
        // A toast action (such as undoing a timer start) leaves the record open.
        const target = details.event.target;
        if (details.reason === "escape-key" || details.reason === "focus-out" ||
          (details.reason === "outside-press" && (!outsidePressCounts(details.event) || (target instanceof Element && target.closest(".toast"))))) {
          details.cancel();
          details.allowPropagation();
          return;
        }
        onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="modal-overlay" ref={overlay} forceRender data-state={open ? "open" : "closed"} />
        <Dialog.Popup
          className={`modal ${wide ? "modal-wide" : ""}${sheet ? " modal-sheet" : ""} ${className}`}
          aria-describedby={undefined}
          aria-labelledby={undefined}
          aria-label={title}
          aria-modal="true"
          tabIndex={-1}
          data-state={open ? "open" : "closed"}
          initialFocus={initialFocus}
          finalFocus={finalFocus}
          onKeyDown={keepKeysGoing}
          ref={contentRef}
        >
          <div className="modal-scroll-sentinel" aria-hidden />
          {sheet && <div className={SHEET_HANDLE} aria-hidden />}
          <div className={`modal-heading${bare ? " modal-heading-bare" : ""}`} data-stuck={stuck || undefined}>
            <Dialog.Title className={bare ? "sr-only" : undefined}>
              {title}
              {/* The full text as a tooltip: dialogs may cut a long one short (#1036). */}
              {subtitle && (
                <span className="modal-subtitle [font-size:var(--text-md)] [font-weight:400] text-muted-foreground" title={subtitle}>
                  {subtitle}
                </span>
              )}
            </Dialog.Title>
            <Dialog.Close className={`icon-button${closeFirst ? " modal-close-first" : ""}`} aria-label={t("Schließen", "Close")}>
              {closeFirst ? <CaretDoubleRight size={17} /> : <X size={20} />}
            </Dialog.Close>
            {/* After the close button in the DOM, so opening focuses that
                one as before; CSS puts the actions in front of it. */}
            {actions && <div className="modal-heading-actions">{actions}</div>}
          </div>
          {alert && <ErrorAlert ref={alertRef} error={alert} onDismiss={() => setAlert(null)} />}
          {notice && <DialogNotice ref={alertRef} text={notice} onDismiss={() => setNotice(null)} />}
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// When the element with the focus disappears (a popover or picker in the
// dialog closes), Base UI gives the focus back to the dialog with a plain
// focus(), once at once and once more a frame later. Radix focused the
// dialog once, with preventScroll. The plain focus() scrolled (it stopped
// the outline's smooth jump to a heading, record-floating-menus.spec.ts),
// and the second one took the focus from the field the closing picker had
// just focused (automations-placeholders, option-picker, record-sections
// specs). Here a focus() without options on the dialog keeps preventScroll
// and does nothing while another element has the focus.
function restoreFocusLikeRadix(node: HTMLElement) {
  node.focus = (options?: FocusOptions) => {
    if (options === undefined) {
      const active = document.activeElement;
      if (active && active !== document.body && active !== node && active.isConnected) return;
    }
    HTMLElement.prototype.focus.call(node, { preventScroll: true, ...options });
  };
}

// Radix's first focus in a dialog: the first element Tab reaches that is
// not a link (focus-scope's focusFirst with removeLinks).
function firstFocusable(container: HTMLElement | null): HTMLElement | null {
  if (!container) return null;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => {
      const el = node;
      if (!(el instanceof HTMLElement) || ("disabled" in el && el.disabled) || el.hidden || (el instanceof HTMLInputElement && el.type === "hidden")) return NodeFilter.FILTER_SKIP;
      return el.tabIndex >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node;
    if (!(el instanceof HTMLElement) || el.tagName === "A" || hiddenIn(el, container)) continue;
    return el;
  }
  return null;
}
function hiddenIn(el: HTMLElement, upTo: HTMLElement) {
  if (getComputedStyle(el).visibility === "hidden") return true;
  for (let node: HTMLElement | null = el; node && node !== upTo; node = node.parentElement) {
    if (getComputedStyle(node).display === "none") return true;
  }
  return false;
}
// ---------------------------------------------------------------------------
// Error presentation: one path for every failure the reader sees.
//   showError(kind, detail, { retry })  – a classified failure
//   reportError(error, { retry })       – anything thrown (ApiError, TypeError, message)
// While the reader works in an open dialog (focus inside it) the message is an
// inline alert at the dialog's top; otherwise an error toast of the shell.
//   showNotice(text)                    – a confirmation, the same way: a neutral
//                                         notice in the dialog, else an info toast
// (an alert inside the dialog is read where the reader works; a toast's
// action above a modal still takes clicks, see the Modal's onOpenChange).
export type ShownError = ErrorText & { kind: ErrorKind; retry?: () => void };
type DialogSink = { el: () => HTMLElement | null; show: (e: ShownError) => void; notice: (text: string) => void };
const dialogSinks: DialogSink[] = [];
let toaster: ((e: ShownError) => void) | null = null;
// The workspace shell renders the error toasts; returns the unregister function.
export function setErrorToaster(show: (e: ShownError) => void) {
  toaster = show;
  return () => {
    if (toaster === show) toaster = null;
  };
}
export function errorView(kind: ErrorKind, detail?: string, retry?: () => void): ShownError {
  // Errors thrown in the browser (date, timeline, comment checks) carry the
  // server's German texts too: shown in the reader's language.
  return { kind, ...describeError({ kind, detail: serverMessage(detail) }, tr), ...(!!retry && { retry }) };
}
// The topmost open dialog the reader is working in, if any.
function activeDialog() {
  const sink = dialogSinks[dialogSinks.length - 1];
  const el = sink?.el();
  if (!sink || !el || typeof document === "undefined") return null;
  const focus = document.activeElement;
  return !focus || focus === document.body || el.contains(focus) ? sink : null;
}
// `background`: a request the reader did not ask for (a revalidation, a
// refresh): when it failed only because the device is offline, the offline
// icon in the top bar already says so – no toast on top of it (#332). Any
// other failure, and every failure while online, is still shown.
export type ErrorOptions = { retry?: () => void; toast?: boolean; background?: boolean };
// Offline as the top bar shows it (modules/app-shell/ui/workspace-app.tsx `online`).
export const deviceOffline = () =>
  (typeof navigator !== "undefined" && navigator.onLine === false) || appCopyUnreachable();
export function showError(kind: ErrorKind, detail?: string, options: ErrorOptions = {}) {
  if (options.background && kind === "offline" && deviceOffline()) return;
  const view = errorView(kind, detail, options.retry);
  const dialog = options.toast ? null : activeDialog();
  if (dialog) dialog.show(view);
  else if (toaster) toaster(view);
  else console.error(view.title, view.detail || "");
}
export function reportError(cause: unknown, options: ErrorOptions = {}) {
  // Something new that needs the server, asked for offline: a calm note.
  if (isOfflineNotice(cause)) return showNotice(offlineNotice());
  const { kind, detail } = classifyError(cause);
  showError(kind, detail, options);
}
// What cannot work offline (#333) – a journal, dashboard or workflow, a
// saved template, an import, a file over 25 MB, a page of an encrypted
// space – says so in the same calm words instead of doing nothing or
// showing a red error. Editing what the device keeps, database records,
// today's journal entry and – since #370 – new documents, databases,
// whiteboards, notebooks and uploads in documents work offline.
export const offlineNotice = () => tr("Geht nur mit Verbindung – du bist gerade offline.", "Needs a connection – you're offline right now.");
// Offline: shows the note and returns true (the caller stops there).
export function needsConnection() {
  if (!deviceOffline()) return false;
  showNotice(offlineNotice());
  return true;
}
// Thrown where a caller expects a failure (an upload): reportError() and the
// onError handlers that hand its message on show the note instead.
export class OfflineNotice extends Error {
  constructor() {
    super(offlineNotice());
    this.name = "OfflineNotice";
  }
}
export const isOfflineNotice = (cause: unknown) =>
  cause instanceof OfflineNotice || (z.string().safeParse(cause).data ?? (cause instanceof Error ? cause.message : "")) === offlineNotice();
// Offline: throws OfflineNotice.
export function requireConnection() {
  if (deviceOffline()) throw new OfflineNotice();
}
// Stays in the dialog until dismissed or the dialog closes.
export function showNotice(text: string) {
  const dialog = activeDialog();
  if (dialog) dialog.notice(text);
  else showToast({ text });
}
function DialogNotice({ text, onDismiss, ref }: { text: string; onDismiss: () => void; ref?: Ref<HTMLDivElement> }) {
  const t = useT();
  return (
    <div className="error-alert items-start gap-fixed-10 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-size:var(--text-md)] [line-height:1.4] dialog-notice" role="status" ref={ref}>
      <Info size={18} weight="fill" aria-hidden="true" />
      <div className="error-alert-text flex gap-fixed-2 min-w-[0]">
        <span>{text}</span>
      </div>
      <button type="button" className="icon-button" aria-label={t("Meldung schließen", "Dismiss message")} onClick={onDismiss}>
        <X size={16} />
      </button>
    </div>
  );
}
export function ErrorAlert({
  error,
  onDismiss,
  ref,
  className = "",
}: {
  error: ShownError;
  onDismiss?: () => void;
  ref?: Ref<HTMLDivElement>;
  className?: string;
}) {
  const t = useT();
  return (
    <div className={`error-alert ${cn("items-start gap-fixed-10 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] text-md leading-[1.4]", className)}`} role="alert" ref={ref} data-kind={error.kind}>
      <WarningCircle size={18} weight="fill" aria-hidden="true" />
      <div className="error-alert-text flex gap-fixed-2 min-w-[0]">
        <strong>{error.title}</strong>
        {error.detail && <span>{error.detail}</span>}
      </div>
      {error.retry && (
        <button
          type="button"
          className="button error-alert-retry"
          onClick={() => {
            onDismiss?.();
            error.retry?.();
          }}
        >
          {t("Erneut versuchen", "Retry")}
        </button>
      )}
      {onDismiss && (
        <button
          type="button"
          className="icon-button"
          aria-label={t("Meldung schließen", "Dismiss message")}
          onClick={onDismiss}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}
// Placeholder while a page opens: the outline of a document or a table
// with a soft shimmer (still for reduced motion).
// A database shows the shape of the view it opens with (the one seen last).
export function PageSkeleton({
  kind = "document",
  label,
  compact = false,
  knownTitle,
  inlineIcon = false,
  cover = false,
  view,
}: {
  kind?: "document" | "database";
  label?: string;
  compact?: boolean;
  knownTitle?: string;
  inlineIcon?: boolean;
  cover?: boolean;
  view?: SkeletonViewType;
}) {
  const t = useT();
  return (
    <div
      className={`page-skeleton${compact ? " compact" : ""}`}
      role="status"
      aria-live="polite"
    >
      <span className="sr-only">{label ?? t("Seite wird geöffnet …", "Opening page …")}</span>
      <div aria-hidden="true" className="page-skeleton-body">
        {!compact && (
          <>
            {cover && <span className="sk page-cover" />}
            <div className={`sk-heading${inlineIcon ? " inline-icon" : ""}${cover ? " has-cover" : ""}`}>
              <span className="sk sk-icon" />
              <span className="sk-title-slot display-grid flex-1 min-w-[0] [font-weight:700] [line-height:1.2] [letter-spacing:-0.025em] wrap-anywhere" data-known-title={knownTitle}>
                <span className="sk sk-title min-h-compact-line [mask-image:repeating-linear-gradient(to_bottom,_transparent,_transparent_0.16em,_black_0.16em,_black_1.04em,_transparent_1.04em,_transparent_1.2em)]" />
              </span>
            </div>
            <div className="sk-meta">
              <span className="sk" />
              <span className="sk" />
            </div>
          </>
        )}
        {kind === "database" ? (
          <>
            <div className="sk-tabs items-center">
              <span className="sk" />
              <span className="sk" />
              <span className="sk" />
              <span className="sk sk-tools" />
            </div>
            <ViewSkeletonBody type={view} />
          </>
        ) : (
          <div className="sk-document display-grid gap-fixed-12">
            {!compact && (
              <div className="sk-editor-toolbar items-center gap-fixed-12 h-fixed-64 mb-fixed-12 [border-block:theme(--spacing-fixed-1)_solid_var(--border)]">
                <span className="sk" />
                <span className="sk" />
                <span className="sk" />
              </div>
            )}
            {[92, 100, 84, 96, 60, 0, 88, 72].map((w, i) =>
              w ? <span key={i} className="sk sk-line" style={{ width: `${w}%` }} /> : <span key={i} className="sk-gap h-fixed-8" />,
            )}
          </div>
        )}
      </div>
    </div>
  );
}
// Profile pictures of the people in the current workspace (from the identity
// provider), keyed by user id. The app fills it from the member list.
const pictures = { byId: new Map<string, string>(), byName: new Map<string, string>() };
const pictureListeners = new Set<() => void>();
const subscribePictures = (listener: () => void) => {
  pictureListeners.add(listener);
  return () => {
    pictureListeners.delete(listener);
  };
};
const pictureOf = (userId: string | null | undefined, name: string) =>
  (userId && pictures.byId.get(userId)) || pictures.byName.get(name);
export function setAvatarDirectory(
  people: { id: string; name: string; avatar?: string | null }[],
) {
  const byId = new Map<string, string>(),
    byName = new Map<string, string>(),
    names = new Map<string, number>();
  for (const p of people) names.set(p.name, (names.get(p.name) || 0) + 1);
  for (const p of people)
    if (p.avatar) {
      const src = `/api/avatars/${p.id}?v=${p.avatar}`;
      byId.set(p.id, src);
      // Places that only know a name use it when the name is unique.
      if (names.get(p.name) === 1) byName.set(p.name, src);
    }
  const changed = !sameMap(pictures.byId, byId) || !sameMap(pictures.byName, byName);
  pictures.byId = byId;
  pictures.byName = byName;
  // Called while the workspace renders: tell the avatars afterwards.
  if (changed) queueMicrotask(() => pictureListeners.forEach((l) => l()));
}
const sameMap = (a: Map<string, string>, b: Map<string, string>) =>
  a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
// A person's picture for places drawn without React (a task's avatar in
// the editor, #998, modules/editor-kit/task-due-plugin.ts).
export const avatarPicture = (userId: string) => pictures.byId.get(userId) || null;
// The same in React: follows the directory as it loads or changes.
export const useAvatarPicture = (userId: string) => useSyncExternalStore(subscribePictures, () => avatarPicture(userId), () => avatarPicture(userId));
export function Avatar({
  name,
  userId,
  small = false,
  eager = false,
}: {
  name: string;
  userId?: string | null;
  small?: boolean;
  // Always in view (the account in the sidebar): loaded with the page, so
  // a cached picture is in the first paint; lists keep loading lazily.
  eager?: boolean;
}) {
  // The snapshot is the picture itself: the compiler caches a plain read of the module state.
  const src = useSyncExternalStore(subscribePictures, () => pictureOf(userId, name), () => pictureOf(userId, name));
  const [broken, setBroken] = useState<string | null>(null);
  // The picture's blurred placeholder until it has loaded; no fade-in, so
  // a cached picture is there from the first paint (the server renders it).
  const placeholder = useImagePlaceholder(src && broken !== src ? src : null, { fade: false });
  const initials = name
    .split(" ")
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  // One of four pastels by name, light and dark (--avatar-tint-0…3, globals.css).
  const tint = `var(--avatar-tint-${(name.charCodeAt(0) || 0) % 4})`;
  return (
    <span
      title={name}
      className={`avatar ${small ? "small" : ""} ${src && broken !== src ? "has-picture" : ""}`}
      style={{
        // The pastel by name; a workspace's accent takes its place for the
        // initials (--avatar-bg, globals.css .avatar, #277).
        ["--avatar-tint"]: tint,
        // The thin ring around a picture (globals.css .avatar.has-picture).
        outlineColor: tint,
        ...placeholder.frameStyle,
      }}
    >
      {src && broken !== src ? (
        <img src={src} alt="" loading={eager ? "eager" : "lazy"} onError={() => setBroken(src)} {...placeholder.imgProps} />
      ) : (
        initials
      )}
    </span>
  );
}
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    // No answer from Flowplan itself (e.g. the proxy's error page while the
    // server restarts): worth trying again shortly.
    readonly transient = false,
    // The error's JSON beyond the message (a call's device choice, #956).
    readonly data: Record<string, JsonValue | undefined> | null = null,
  ) {
    super(message);
  }
}
export const unavailableMessage =
  "Der Server ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.";
// A request that did not reach Flowplan or got no answer from it.
export const isTransient = (cause: unknown) =>
  cause instanceof TypeError || (cause instanceof ApiError && cause.transient);
// The session ended (signed out elsewhere, expired): in the app, reload once –
// "/" then shows the sign-in page and returns to the same page afterwards.
// A listener that cancels the "flowplan:signed-out" event shows a banner
// instead, so unsaved changes stay on this device until the reader signs in.
let signingIn = false;
// Once the session ended, the tab sends nothing more to the API until the
// person signs in again (which reloads the page): saving, polling and the
// offline queue would otherwise keep knocking with 401s – every 1.8 seconds
// for an open document – and look like probing to the security rules.
// The changes stay on this device (IndexedDB, the offline queue).
let sessionGone = false;
export const sessionEnded = () => sessionGone;
// Whether a request to this address waits for the next sign-in.
export const heldBySession = (url: string) => sessionGone && sessionPath(url);
const sessionPath = (url: string) => {
  const path = url.startsWith("http") ? new URL(url).pathname : url;
  return path.startsWith("/api/") && !path.startsWith("/api/auth/");
};
export const SIGNED_OUT_EVENT = "flowplan:signed-out";
export const signedOutMessage = () =>
  tr("Du wurdest abgemeldet – melde dich erneut an, um deine Änderungen zu behalten.", "You were signed out – sign in again to keep your changes.");
export function endedSession(url: string, status: number) {
  if (status !== 401 || typeof window === "undefined" || location.pathname !== "/") return false;
  if (!sessionPath(url)) return false;
  sessionGone = true;
  if (!window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT, { cancelable: true }))) return false;
  if (!signingIn) {
    signingIn = true;
    location.reload();
  }
  return true;
}
export const connectionMessage = () => tr("Keine Verbindung – bitte erneut versuchen.", "No connection – try again.");
// One line for a failed request (e.g. in a status text): network and server
// failures get plain words; the server's own 4xx messages stay as they are.
export function friendlyError(cause: unknown) {
  const text = z.string().safeParse(cause).data;
  if (text !== undefined && NETWORK_ERRORS.test(text)) return connectionMessage();
  const { title, detail } = describeError(classifyError(cause), tr);
  return detail ? `${title} ${detail}` : title;
}
// While the server still works on the same Idempotency-Key (a retry that
// overtook the first attempt), wait as it asks and send again.
async function stillProcessing(r: Response) {
  if (r.status !== 409) return false;
  try {
    return (await r.clone().json())?.code === IDEMPOTENCY_CODES.processing;
  } catch {
    return false;
  }
}
// A GET the app repeats (the 10 s refresh), with the ETag of the last
// answer; an unchanged one (304) returns the very same object, so state
// set from it does not change and nothing renders again. Each caller makes
// its own (at module scope) for one answer type: the cache keeps the last
// few URLs of that caller, typed as that caller reads them.
export function conditionalGet<T>() {
  const tagged = new Map<string, { tag: string; data: T }>();
  return async (url: string, headers: Record<string, string> = {}): Promise<T> => {
    const known = tagged.get(url);
    if (heldBySession(url)) throw new ApiError(signedOutMessage(), 401);
    const r = await fetch(url, { cache: "no-store", headers: { ...headers, ...(!!known && { "If-None-Match": known.tag }) } });
    if (r.status === 304 && known) {
      noticeBuild(r.headers);
      return known.data;
    }
    const data = await readAnswer<T>(r, url, undefined);
    const tag = r.headers.get("ETag");
    tagged.delete(url);
    if (tag) {
      tagged.set(url, { tag, data });
      for (const key of tagged.keys()) if (tagged.size > 6) tagged.delete(key);
    }
    return data;
  };
}
export async function api<T = Record<string, JsonValue | undefined>>(
  url: string,
  body?: z.core.$loose["in"],
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<T> {
  // Every change carries an Idempotency-Key (modules/platform/idempotency-key.ts): the
  // body's own when the action already has one (retries, the offline queue).
  const key = body && !headers[IDEMPOTENCY_HEADER] ? idempotencyKeyOf(body, true) : undefined;
  const init: RequestInit = body
    ? {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(!!key && { [IDEMPOTENCY_HEADER]: key }), ...headers },
        body: JSON.stringify(body),
        signal,
      }
    : { cache: "no-store", headers };
  if (signal) init.signal = signal;
  if (heldBySession(url)) throw new ApiError(signedOutMessage(), 401);
  // A change of one's own: a rule or workflow it sets off makes no sound
  // (#401). Noted again with the answer –
  // what it set off may come in only then.
  if (body) noteOwnAction();
  let r = await fetch(url, init);
  for (let attempt = 0; body && attempt < 5 && (await stillProcessing(r)); attempt++) {
    const wait = Math.min(Number(r.headers.get("Retry-After")) || 1, 5);
    await new Promise((done) => setTimeout(done, wait * 1000));
    r = await fetch(url, init);
  }
  if (body) noteOwnAction();
  const answer = await readAnswer<T>(r, url, body);
  // A page or record made here opens for editing (#938, modules/document-model/page-mode-client.ts).
  if (body && url === "/api/command") noteCreated(body, answer);
  return answer;
}
// A 5xx names its request id (X-Request-Id, modules/platform/request-context.ts), so a
// person can quote it to the administrator ("Fehler-ID: …").
function withRequestId(message: string, r: Response, data: { requestId?: unknown } | null) {
  const id = r.headers.get("X-Request-Id") || (z.string().safeParse(data?.requestId).data ?? "");
  return /^[A-Za-z0-9]{4,32}$/.test(id) ? `${message} ${tr(`Fehler-ID: ${id}`, `Error ID: ${id}`)}` : message;
}
async function readAnswer<T>(r: Response, url: string, body: z.core.$loose["in"] | undefined): Promise<T> {
  // The server may run a newer build than this page (#182, modules/platform/stale-copy.ts).
  noticeBuild(r.headers);
  let data;
  try {
    data = await r.json();
  } catch {
    // An HTML page instead of JSON: a proxy or gateway answered.
    const error = new ApiError(serverMessage(unavailableMessage), r.ok ? 502 : r.status, true);
    rememberError(error.message, error.status, true);
    throw error;
  }
  // No "please sign in" message: the sign-in page is on its way.
  if (endedSession(url, r.status)) return new Promise<T>(() => {});
  const transient = [502, 503, 504].includes(r.status);
  if (!r.ok) {
    const error = new ApiError(
      r.status === 401 && !url.includes("/api/auth/")
        ? signedOutMessage()
        : r.status >= 500 && !transient
          ? withRequestId(tr("Auf dem Server ist etwas schiefgelaufen. Bitte erneut versuchen.", "Something went wrong on the server. Try again."), r, data)
          : serverMessage(data?.error || "Anfrage fehlgeschlagen"),
      r.status,
      transient,
      storedObject.safeParse(data).data ?? null,
    );
    // onError props receive only the message; its status stays findable.
    rememberError(error.message, error.status, error.transient);
    // Locked (a protection or a journal PIN, #950): an open page it is
    // about shows its lock screen (modules/documents/ui/unlock-watch.ts).
    if (r.status === 423) noteLocked(url, body);
    throw error;
  }
  // The mobile app updates its widgets and badge after a change.
  if (body) nativeRefresh();
  return data;
}
export function download(name: string, content: string, type = "text/plain") {
  downloadBlob(name, new Blob([content], { type }));
}
// In the mobile app the file goes to the share sheet: its web view cannot
// download.
export function downloadBlob(name: string, blob: Blob) {
  if (nativeApp()?.saveFile) {
    nativeSaveFile(name, blob).catch((error) => {
      throw error;
    });
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
