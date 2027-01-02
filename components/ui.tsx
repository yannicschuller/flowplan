"use client";
import { serverMessage } from "@/lib/server-message";
import { IDEMPOTENCY_CODES, IDEMPOTENCY_HEADER, idempotencyKeyOf } from "@/lib/idempotency-key";
import {
  classifyError,
  describeError,
  NETWORK_ERRORS,
  rememberError,
  type ErrorKind,
  type ErrorText,
} from "@/lib/error-kinds";
import { tr } from "@/lib/locale-tag";
import { serverFetch } from "@/lib/server-fetch";
import { noticeBuild } from "@/lib/stale-copy";
import { formatHeaders } from "@/lib/document-format";
import { nativeApp, nativeRefresh, nativeSaveFile } from "@/lib/native-app";
import { noteOwnAction } from "@/lib/notification-sound-client";
import { recordsDeleted } from "@/lib/unfinished-imports";
import { appCopyUnreachable } from "@/lib/offline-store";
import { confirmDiscard } from "./confirm-dialog";
import { useT } from "./i18n";
import { LibraryIcon } from "./library-icons";
import { useSheetDrag } from "./sheet-drag";
import { DialogHeader, SheetHeader } from "./ui-kit/panels";
import { useImagePlaceholder } from "./image-placeholder";
import { CopyByHand } from "./clipboard-fallback";
import { showToast } from "./toast";
import { keepDialogForLayer } from "./layer-host";
import { noteCreated } from "@/lib/page-mode-client";
import { noteLocked } from "@/lib/unlock-signal";
import { usingKeyboard } from "./input-modality";
import { markFocus, returnFocus, type FocusMark } from "./dialog-focus";
import * as Dialog from "@radix-ui/react-dialog";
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
} from "@phosphor-icons/react";
import {
  createContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type SyntheticEvent,
} from "react";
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
// The emoji of a page in the sidebar's rows (the tree, Favoriten): as large
// to the eye as the 17–18 px line icons beside it (#619).
export const SIDEBAR_EMOJI = 14;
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
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={smallPictureUrl(name, size > 32 ? 480 : 96)}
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
  const Icon = icons[name as keyof typeof icons] || FileText;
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
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { smallPictureUrl } from "@/lib/small-picture-address";
export { SHEET_MEDIA };
// The element that last had the focus in each dialog, or was about to get
// it: an open dialog keeps the focus until the one above it has mounted, so
// it takes back what a field there gets from autoFocus. Radix does so on
// "focusin", or already on the "focusout" before it, which names the field
// (browsers then never send its "focusin").
const focusedIn = new WeakMap<Element, HTMLElement>();
if (typeof document !== "undefined") {
  const remember = (target: EventTarget | null) => {
    const dialog = target instanceof HTMLElement && target.closest(".modal");
    if (dialog && dialog !== target) focusedIn.set(dialog, target);
  };
  document.addEventListener("focusin", (event) => remember(event.target), true);
  document.addEventListener("focusout", (event) => remember(event.relatedTarget), true);
}
const swallow = (event: SyntheticEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

export function Modal({
  open,
  onClose,
  title,
  name = title,
  children,
  wide = false,
  onCloseAutoFocus,
  onOpenAutoFocus,
  onEscapeKeyDown,
  className: classNow = "",
  actions,
  footer,
  sheet: sheetNow = true,
  subtitle,
  dirty = false,
  discardText,
  question,
}: {
  className?: string;
  // Asks before something is lost for good, like confirmDanger (components/
  // confirm-dialog.tsx), with more to show than its one line: the id of the
  // text that asks. An alert dialog, the focus on its first button (Cancel).
  question?: string;
  // Quieter words after the title ("Blatt 3"); not part of the dialog's name.
  subtitle?: string;
  // Tools beside the close button. Cancel and the main button go in `footer`.
  actions?: ReactNode;
  // The buttons at the bottom right, in view while longer content scrolls.
  footer?: ReactNode;
  // Phones (up to 600 px): a bottom sheet with a grab handle that is
  // dragged down to close (components/sheet-drag.ts) – every dialog by
  // default (#1354); false only for what fills the phone's screen anyway
  // (editors with a canvas, wizards, the command palette).
  sheet?: boolean;
  open: boolean;
  onClose: () => void;
  // It holds input that is not saved: Escape, the X, a click beside it,
  // swiping down and the phone's back ask first (`discardText` where naming
  // the loss says more). Its own buttons call onClose themselves.
  dirty?: boolean;
  discardText?: string;
  title: string;
  // The dialog's name for screen readers, where the heading says only what
  // it is ("Eintrag") and not which one.
  name?: string;
  children: ReactNode;
  wide?: boolean;
  onCloseAutoFocus?: (event: Event) => void;
  // Where focus goes on opening (default: the first focusable element).
  onOpenAutoFocus?: (event: Event) => void;
  // Escape, before the dialog closes (preventDefault keeps it open).
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
}) {
  // Closing keeps the look: another one (a phone's full-screen record turning
  // into a sheet once no record is chosen) starts that look's animation, which
  // Radix waits for – an empty sheet moved in, and the closing dialog took the
  // tap that opened the next record as one beside it and closed that too.
  const look = useRef({ className: classNow, sheet: sheetNow });
  if (open) look.current = { className: classNow, sheet: sheetNow };
  const { className, sheet } = look.current;
  // Failures while the dialog is open show at its top instead of as a toast
  // behind it (see showError below); confirmations likewise, as a neutral
  // notice (showNotice).
  const [alert, setAlert] = useState<ShownError | null>(null),
    [notice, setNotice] = useState<{ text: string; copy?: string } | null>(null),
    content = useRef<HTMLDivElement>(null),
    alertRef = useRef<HTMLDivElement>(null),
    overlay = useRef<HTMLDivElement>(null),
    opener = useRef<FocusMark>([]),
    pressedInside = useRef(false),
    // The newest message, since when it stands here (0: not painted yet), and
    // how to say it again outside of this dialog.
    last = useRef<{ at: number; again: () => void } | null>(null);
  // Noted as it happens: what was pressed may be gone with the click.
  useEffect(() => {
    if (!open) return;
    const press = (event: PointerEvent) => void (pressedInside.current = !!content.current?.contains(event.target as Node | null));
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, [open]);
  // One message at a time: the newer one replaces the other.
  const showAlert = useCallback((e: ShownError | null) => {
    setAlert(e);
    if (e) setNotice(null);
    last.current = e && { at: 0, again: () => present(e) };
  }, []);
  // The content element as state too: the drag attaches once it is there.
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const contentRef = useCallback((node: HTMLDivElement | null) => {
    content.current = node;
    // Here already: with a field that has autoFocus, onOpenAutoFocus is
    // never called.
    if (node) opener.current = markFocus(node);
    setElement(node);
  }, []);
  const requestClose = async () => {
    if (!dirty || (await confirmDiscard(discardText))) onClose();
  };
  useSheetDrag(element, sheet && open, { onDismiss: () => void requestClose(), media: SHEET_MEDIA, backdrop: () => overlay.current });
  // A field with autoFocus has the focus before the dialog's focus trap
  // listens, so the trap knows no place to give it back to. A menu that
  // closes late then took it to its button behind the dialog ("Als Vorlage
  // speichern …"), and what was typed went nowhere. The trap is told once.
  useEffect(() => {
    const field = document.activeElement;
    if (element && field !== element && element.contains(field)) field!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  }, [element]);
  useEffect(() => {
    if (!open) return;
    const sink: DialogSink = {
      el: () => content.current,
      show: showAlert,
      notice: (text, copy) => {
        setAlert(null);
        setNotice({ text, copy });
        last.current = { at: 0, again: () => showNotice(text, copy) };
      },
    };
    dialogSinks.push(sink);
    return () => {
      const i = dialogSinks.indexOf(sink);
      if (i >= 0) dialogSinks.splice(i, 1);
      setAlert(null);
      setNotice(null);
      // Said as the work ended and the dialog with it ("Import gestoppt …"
      // in the progress window): nobody could read it there.
      const message = last.current;
      last.current = null;
      if (message && (!message.at || Date.now() - message.at < UNREAD_MS)) message.again();
    };
  }, [open, showAlert]);
  useEffect(() => {
    if (!alert && !notice) return;
    alertRef.current?.scrollIntoView?.({ block: "nearest" });
    if (last.current && !last.current.at) last.current.at = Date.now();
  }, [alert, notice]);
  // The heading sticks to the dialog's top edge (app/globals.css,
  // .modal-heading, #139): a line below it once the content has scrolled
  // (the sentinel at the very top left the dialog's view), and its lower
  // edge as --modal-heading-bottom for sticky parts of the content.
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!element) return;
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
  return (
    <DialogErrorContext.Provider value={showAlert}>
    <Dialog.Root open={open} onOpenChange={(v) => !v && void requestClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" ref={overlay} />
        <Dialog.Content
          role={question ? "alertdialog" : "dialog"}
          className={`modal ${wide ? "modal-wide" : ""}${sheet ? " modal-sheet" : ""} ${className}`}
          aria-describedby={question}
          aria-labelledby={undefined}
          aria-label={name}
          aria-modal="true"
          onCloseAutoFocus={(event) => {
            // On a busy page this comes late (React runs the clean-up of the
            // closed dialog before its next render at the latest). Opened
            // again by then ("@", Escape, "@"), the focus belongs to the new
            // one: taken from it, what is typed went into the page.
            if (content.current && content.current !== event.target) return event.preventDefault();
            onCloseAutoFocus?.(event);
            if (event.defaultPrevented) return;
            event.preventDefault();
            returnFocus(opener.current, event.target as Element | null);
          }}
          onOpenAutoFocus={(event) => {
            opener.current = markFocus(content.current);
            onOpenAutoFocus?.(event);
            if (event.defaultPrevented) return;
            if (question) {
              event.preventDefault();
              return content.current?.querySelector<HTMLElement>(".modal-actions .button")?.focus({ preventScroll: true });
            }
            // A field with autoFocus had it already, and the dialog below (a
            // record) took it back: what was typed went nowhere (#2006).
            const field = content.current && focusedIn.get(content.current);
            if (field?.isConnected) {
              event.preventDefault();
              return field.focus();
            }
            if (usingKeyboard()) return;
            // Opened by a tap or click: the dialog itself takes the focus
            // (its name is announced, Tab reaches ✕ next) instead of ✕
            // with a focus ring (components/input-modality.ts, #346).
            event.preventDefault();
            content.current?.focus({ preventScroll: true });
          }}
          onInteractOutside={(event) => {
            // In the dialog, only not in its part of React's tree: a file
            // viewer drawn in it (components/viewer-layer.tsx).
            if (pressedInside.current) return event.preventDefault();
            // The toast's action ("Rückgängig" after starting a timer in a
            // record, #1030) sits above the dialog and takes clicks
            // (app/globals.css .toast): pressing it keeps the dialog open.
            // The find bar is drawn into the dialog from outside of it. So do
            // the uploads at the window's corner with their "Cancel".
            if (event.target instanceof Element && event.target.closest(".toast, .find-bar, .upload-panels")) event.preventDefault();
          }}
          onEscapeKeyDown={(event) => {
            onEscapeKeyDown?.(event);
            // A menu or popover inside the dialog closes first (#232).
            if (!event.defaultPrevented) keepDialogForLayer(content.current, event);
          }}
          ref={contentRef}
          // The second of two quick clicks on “Create” still hits the form
          // while the closed dialog moves out: it does nothing any more.
          onSubmitCapture={open ? undefined : swallow}
        >
          <div className="modal-scroll-sentinel" aria-hidden />
          {/* The shared heading of the building blocks (components/ui-kit):
              on phones the sheet's grab handle above it. */}
          {sheet ? (
            <SheetHeader title={title} subtitle={subtitle} actions={actions} stuck={stuck} titleAs={Dialog.Title} closeAs={Dialog.Close} />
          ) : (
            <DialogHeader title={title} subtitle={subtitle} actions={actions} stuck={stuck} titleAs={Dialog.Title} closeAs={Dialog.Close} />
          )}
          {alert && <ErrorAlert ref={alertRef} error={alert} onDismiss={() => showAlert(null)} />}
          {notice && <DialogNotice ref={alertRef} {...notice} onDismiss={() => ((last.current = null), setNotice(null))} />}
          {children}
          {footer && <div className="modal-actions modal-foot">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    </DialogErrorContext.Provider>
  );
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
// action above a modal still takes clicks, see the Modal's onInteractOutside).
// A dialog that closes right after its message hands it on: to the dialog
// below it, or as a toast.
const UNREAD_MS = 500;
export type ShownError = ErrorText & { kind: ErrorKind; retry?: () => void };
type DialogSink = { el: () => HTMLElement | null; show: (e: ShownError) => void; notice: (text: string, copy?: string) => void };
const dialogSinks: DialogSink[] = [];
const DialogErrorContext = createContext<((e: ShownError | null) => void) | null>(null);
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
  return { kind, ...describeError({ kind, detail: serverMessage(detail) }, tr), ...(retry ? { retry } : {}) };
}
// The topmost open dialog the reader is working in, if any.
function activeDialog() {
  const sink = dialogSinks[dialogSinks.length - 1];
  const el = sink?.el();
  if (!sink || !el || typeof document === "undefined") return null;
  const focus = document.activeElement;
  // In a file viewer drawn in the dialog the message would stand behind it.
  return !focus || focus === document.body || (el.contains(focus) && focus.closest('[aria-modal="true"]') === el) ? sink : null;
}
// `background`: a request the reader did not ask for (a revalidation, a
// refresh): when it failed only because the device is offline, the offline
// icon in the top bar already says so – no toast on top of it (#332). Any
// other failure, and every failure while online, is still shown.
export type ErrorOptions = { retry?: () => void; toast?: boolean; background?: boolean };
// Offline as the top bar shows it (components/workspace-app.tsx `online`).
export const deviceOffline = () =>
  (typeof navigator !== "undefined" && navigator.onLine === false) || appCopyUnreachable();
export function showError(kind: ErrorKind, detail?: string, options: ErrorOptions = {}) {
  if (options.background && kind === "offline" && deviceOffline()) return;
  present(errorView(kind, detail, options.retry), options.toast);
}
function present(view: ShownError, toast = false) {
  const dialog = toast ? null : activeDialog();
  if (dialog) dialog.show(view);
  else if (toaster) toaster(view);
  else console.error(view.title, view.detail || "");
}
export function reportError(error: unknown, options: ErrorOptions = {}) {
  // Something new that needs the server, asked for offline: a calm note.
  if (isOfflineNotice(error)) return showNotice(offlineNotice());
  const { kind, detail } = classifyError(error);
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
export const isOfflineNotice = (error: unknown) =>
  error instanceof OfflineNotice || (typeof error === "string" ? error : error instanceof Error ? error.message : "") === offlineNotice();
// Offline: throws OfflineNotice.
export function requireConnection() {
  if (deviceOffline()) throw new OfflineNotice();
}
// Stays in the dialog until dismissed or the dialog closes.
// `copy`: a text to select and copy by hand (components/copy-refused.tsx).
export function showNotice(text: string, copy?: string) {
  const dialog = activeDialog();
  if (dialog) dialog.notice(text, copy);
  else showToast(copy === undefined ? { text } : { text, copy, duration: 30_000 });
}
function DialogNotice({ text, copy, onDismiss, ref }: { text: string; copy?: string; onDismiss: () => void; ref?: Ref<HTMLDivElement> }) {
  const t = useT();
  return (
    <div className="error-alert dialog-notice" role="status" ref={ref}>
      <Info size={18} weight="fill" aria-hidden="true" />
      <div className="error-alert-text">
        <span>{text}</span>
        {copy !== undefined && <CopyByHand text={copy} />}
      </div>
      <button type="button" className="icon-button" aria-label={t("Meldung schließen", "Close message")} onClick={onDismiss}>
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
    <div className={`error-alert ${className}`} role="alert" ref={ref} data-kind={error.kind}>
      <WarningCircle size={18} weight="fill" aria-hidden="true" />
      <div className="error-alert-text">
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
          {t("Erneut versuchen", "Try again")}
        </button>
      )}
      {onDismiss && (
        <button
          type="button"
          className="icon-button"
          aria-label={t("Meldung schließen", "Close message")}
          onClick={onDismiss}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}
// Profile pictures of the people in the current workspace (from the identity
// provider), keyed by user id. The app fills it from the member list.
const pictures = { byId: new Map<string, string>(), byName: new Map<string, string>() };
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
  pictures.byId = byId;
  pictures.byName = byName;
}
// A person's picture for places drawn without React (a task's avatar in
// the editor, #998, lib/task-due-plugin.ts).
export const avatarPicture = (userId: string) => pictures.byId.get(userId) || null;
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
  const src =
    (userId && pictures.byId.get(userId)) || pictures.byName.get(name);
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
        ["--avatar-tint" as string]: tint,
        // The thin ring around a picture (globals.css .avatar.has-picture).
        outlineColor: tint,
        ...placeholder.frameStyle,
      }}
    >
      {src && broken !== src ? (
        // eslint-disable-next-line @next/next/no-img-element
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
    readonly data: Record<string, unknown> | null = null,
    // A 502/503/504 Flowplan itself explains (an AI provider or a mail
    // server that does not answer), not a gateway in front of it.
    readonly explained = false,
  ) {
    super(message);
  }
}
export const unavailableMessage =
  "Der Server ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.";
// A request that did not reach Flowplan or got no answer from it.
export const isTransient = (e: unknown) =>
  e instanceof TypeError || (e instanceof ApiError && e.transient);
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
export function friendlyError(error: unknown) {
  if (typeof error === "string" && NETWORK_ERRORS.test(error)) return connectionMessage();
  const { title, detail } = describeError(classifyError(error), tr);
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
// Answers kept for conditional requests (apiIfChanged): the last few URLs –
// the workspace, the open page, up to three frames beside it, an open record.
const TAGGED_MAX = 12;
const tagged = new Map<string, { tag: string; data: unknown }>();
// A GET the app repeats (the 10 s refresh): with the ETag of the last
// answer; an unchanged one (304) returns the very same object, so state
// set from it does not change and nothing renders again.
export async function apiIfChanged<T = Record<string, unknown>>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const known = tagged.get(url);
  if (heldBySession(url)) throw new ApiError(signedOutMessage(), 401);
  const r = await serverFetch(tr, url, { cache: "no-store", headers: { ...formatHeaders, ...headers, ...(known ? { "If-None-Match": known.tag } : {}) } });
  if (r.status === 304 && known) {
    noticeBuild(r.headers);
    // Still asked for: others go first.
    tagged.delete(url);
    tagged.set(url, known);
    return known.data as T;
  }
  const data = await readAnswer<T>(r, url, undefined);
  const tag = r.headers.get("ETag");
  tagged.delete(url);
  if (tag) {
    tagged.set(url, { tag, data });
    for (const key of tagged.keys()) if (tagged.size > TAGGED_MAX) tagged.delete(key);
  }
  return data;
}
// The same for who keeps the last answer and its ETag itself (an embedded
// database, a dashboard tile): null when `tag` still names the answer.
export async function apiWithTag<T = Record<string, unknown>>(url: string, tag?: string | null, headers: Record<string, string> = {}): Promise<{ data: T; tag: string | null } | null> {
  if (heldBySession(url)) throw new ApiError(signedOutMessage(), 401);
  const r = await serverFetch(tr, url, { cache: "no-store", headers: { ...formatHeaders, ...headers, ...(tag ? { "If-None-Match": tag } : {}) } });
  if (r.status === 304 && tag) {
    noticeBuild(r.headers);
    return null;
  }
  return { data: await readAnswer<T>(r, url, undefined), tag: r.headers.get("ETag") };
}
export async function api<T = Record<string, unknown>>(
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
  // Ends the request, and what the server does for it (the link check).
  signal?: AbortSignal,
): Promise<T> {
  // Every change carries an Idempotency-Key (lib/idempotency-key.ts): the
  // body's own when the action already has one (retries, the offline queue).
  const key = body && !headers[IDEMPOTENCY_HEADER] ? idempotencyKeyOf(body, true) : undefined;
  const init: RequestInit = body
    ? {
        method: "POST",
        headers: { "Content-Type": "application/json", ...formatHeaders, ...(key ? { [IDEMPOTENCY_HEADER]: key } : {}), ...headers },
        body: JSON.stringify(body),
        signal,
      }
    : { cache: "no-store", headers: { ...formatHeaders, ...headers }, signal };
  if (heldBySession(url)) throw new ApiError(signedOutMessage(), 401);
  if (body && url === "/api/command") recordsDeleted(body);
  // A change of one's own: a rule or workflow it sets off makes no sound
  // (#401, lib/notification-sound-client.ts). Noted again with the answer –
  // what it set off may come in only then.
  if (body) noteOwnAction();
  let r = await serverFetch(tr, url, init);
  for (let attempt = 0; body && attempt < 5 && (await stillProcessing(r)); attempt++) {
    const wait = Math.min(Number(r.headers.get("Retry-After")) || 1, 5);
    await new Promise((done) => setTimeout(done, wait * 1000));
    r = await serverFetch(tr, url, init);
  }
  if (body) noteOwnAction();
  const answer = await readAnswer<T>(r, url, body);
  // A page or record made here opens for editing (#938, lib/page-mode-client.ts).
  if (body && url === "/api/command") noteCreated(body, answer);
  return answer;
}
// A 5xx names its request id (X-Request-Id, lib/request-context.ts), so a
// person can quote it to the administrator ("Fehler-ID: …").
function withRequestId(message: string, r: Response, data: { requestId?: unknown } | null) {
  const id = r.headers.get("X-Request-Id") || (typeof data?.requestId === "string" ? data.requestId : "");
  return /^[A-Za-z0-9]{4,32}$/.test(id) ? `${message} ${tr(`Fehler-ID: ${id}`, `Error ID: ${id}`)}` : message;
}
async function readAnswer<T>(r: Response, url: string, body: unknown): Promise<T> {
  // The server may run a newer build than this page (#182, lib/stale-copy.ts).
  noticeBuild(r.headers);
  let data;
  try {
    data = await r.json();
  } catch (cause) {
    // Ended by who asked (api()'s signal) while the answer was coming in.
    if ((cause as Error | null)?.name === "AbortError") throw cause;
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
      data && typeof data === "object" ? (data as Record<string, unknown>) : null,
      transient && typeof data?.error === "string" && r.headers.has("X-Request-Id"),
    );
    // onError props receive only the message; its status stays findable.
    rememberError(error.message, error.status, error.transient, error.explained);
    // Locked (a protection or a journal PIN, #950): an open page it is
    // about shows its lock screen (components/unlock-watch.ts).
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
    void nativeSaveFile(name, blob);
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
