"use client";
// The mail screen (docs/specs/mail.md, part 3): #mail and #mail/<account>/
// <folder>[/<uid>]. Setup and unlock first; then the message list of a
// folder or the unified inbox (newest first, conversations, paged, synced
// on open and kept current with IDLE) next to the reader – on phones one
// after the other – the editor, search (cache at once, then the server),
// and the keyboard shortcuts j/k, r, a, f, e, #, Delete, s, u, c, / and
// Enter (a draft: back into the editor, flowplan#1409). Several rows are
// chosen with Ctrl/Cmd-click, Shift-click or x and Shift+x, on phones with a
// long press and taps (#1902). Loaded on
// demand (components/workspace-app.tsx), with everything of the mail
// client in this chunk.
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadView } from "../load-view";
import { ArrowClockwise, Check, ClockCountdown, EnvelopeSimple, GearSix, MagnifyingGlass, NotePencil, Paperclip, Flag, Plus, Trash, X } from "@phosphor-icons/react";
import type { OutgoingMessage, ParsedMail } from "@/lib/mail/mime";
import { accountLabel, type MailAccount } from "@/lib/mail-app/accounts";
import { envelopeKey, isFlagged, isUnread, threadRows, type ListedEnvelope, type ThreadRow } from "@/lib/mail-app/inbox";
import { withChanges } from "@/lib/mail-app/envelope-changes";
import { chooseRange, chosenRows, finalRemoval, mailGroups, NOTHING, pruneChosen, rowChosen, toggleRow, type Chosen } from "@/lib/mail-app/selection";
import { isMacPlatform, singleKeyOff } from "@/lib/keymap";
import { INBOX, mailHash, UNIFIED, type MailPlace } from "@/lib/mail-app/route";
import type { DevicePrefs } from "@/lib/mail-app/prefs";
import { clockOptions, formatDateTime } from "@/lib/clock";
import { LOCALE_TAG, tr } from "@/lib/locale-tag";
import { useClockVersion } from "@/lib/use-clock";
import { useLocale, useT } from "../i18n";
import { dismissToast, showToast } from "../toast";
import { useToolbarKeys } from "../toolbar-keys";
import { Button, EmptyState, IconButton } from "../ui-kit";
import { AccountDialog } from "./account-dialog";
import { devicePrefs, installMailBackground } from "./background";
import { SendingRows } from "./sending";
import { folderName } from "./folder-icon";
import { blankDraft, editDraft, MailCompose, replyDraft, type ComposeDraft } from "./mail-compose";
import { isEditableDraft } from "@/lib/mail-app/draft";
import { MailCardDialog, MailLinkDialog, type MailLinkAction } from "./mail-actions";
import { pendingMailCardOpen, pendingMailCompose, subscribeMailKnown, takeMailCardOpen, takeMailCompose } from "@/lib/mail-known";
import { MailReader, type ReplyKind } from "./mail-reader";
import { removeText } from "./mail-menu";
import { MailRowMenu } from "./mail-row-menu";
import { MailSelectBar } from "./mail-select-bar";
import { useBackLayer } from "../use-back-layer";
import { focusSoon } from "../focus-after";
import { confirmRemoval } from "./confirm-removal";
import { RowAvatar } from "./row-avatar";
import { haptic } from "@/lib/haptics";
import { moving } from "./undo-move";
import { MailSettingsDialog } from "./mail-settings";
import { listKey, type MailRuntime, type SendJob } from "./runtime";
import type { Organiser } from "./organise";
import { labelsOf } from "@/lib/mail-app/organise";
import { MailCtx, mailErrorText, useMail, useMailContext, type MailContext } from "./use-mail";
import { ScreenHeading } from "../screen-heading";
import { ListSkeleton } from "../skeleton";
import { MailLoadFailed, MailSetup, MailUnlock } from "./vault-screens";
import { PasskeyOffer } from "./passkey-offer";
import { TeamBadge, TeamViews, teamItemOf, useConversationKeys } from "./team-views";
import { assignedTo, inTeamView } from "@/lib/mail-app/team-inbox";
import "@/app/mail.css";

// A conversation of several mails (./mail-thread.tsx), loaded when the first opens.
const MailConversation = lazy(() => loadView(() => import("./mail-thread")));
// Organising (components/mail/organise.ts, organise-ui.tsx): loaded with
// the screen, its dialogs only when one opens.
const ScheduledDialog = lazy(() => loadView(() => import("./organise-ui").then((m) => ({ default: m.ScheduledDialog }))));
const RulesDialog = lazy(() => loadView(() => import("./organise-ui").then((m) => ({ default: m.RulesDialog }))));
const SendLaterDialog = lazy(() => loadView(() => import("./organise-ui").then((m) => ({ default: m.SendLaterDialog }))));
const SnoozeDialog = lazy(() => loadView(() => import("./organise-ui").then((m) => ({ default: m.SnoozeDialog }))));
const OverdueBar = lazy(() => loadView(() => import("./organise-ui").then((m) => ({ default: m.OverdueBar })), { quiet: true }));
function useOrganiser(runtime: MailRuntime): Organiser | null {
  const [org, setOrg] = useState<Organiser | null>(null);
  useEffect(() => {
    let live = true;
    void import("./organise").then((m) => live && setOrg(m.organiser(runtime)));
    return () => {
      live = false;
    };
  }, [runtime]);
  return org;
}
// The team inbox of a conversation in a shared mailbox (./team-inbox.tsx).
const TeamPanel = lazy(() => loadView(() => import("./team-inbox")));

// What a mail being sent was written as, for putting it back.
const sendDrafts = new WeakMap<SendJob, ComposeDraft>();
// Mails that are nowhere but here: closed and not stored, or not sent while
// another one is open. One toast stands for all of them: it opens the last
// one again, from any page; after it come the ones before.
type Adrift = { draft: ComposeDraft; text: string; detail?: string; open: (draft: ComposeDraft) => void };
const adrift: Adrift[] = [];
let offered: number | undefined;
function offerDraft(mail?: Adrift) {
  if (mail) adrift.push(mail);
  const last = adrift.at(-1);
  if (offered !== undefined) dismissToast(offered);
  offered = undefined;
  if (!last) return;
  offered = showToast({
    text: last.text,
    detail: last.detail,
    tone: "error",
    duration: 24 * 3_600_000,
    stays: true,
    action: {
      label: tr("Entwurf öffnen", "Open draft"),
      run: () => {
        adrift.splice(adrift.indexOf(last), 1);
        last.open(last.draft);
        offerDraft();
      },
    },
  });
}

export default function MailView({ ctx, place }: { ctx: MailContext; place: MailPlace }) {
  return (
    <MailCtx.Provider value={ctx}>
      <MailScreen place={place} />
    </MailCtx.Provider>
  );
}

function MailScreen({ place }: { place: MailPlace }) {
  const t = useT();
  const { runtime, snapshot } = useMail();
  useEffect(() => installMailBackground(runtime), [runtime]);
  // Sending later, snoozing, reminders and rules work while unlocked.
  useOrganiser(runtime);
  let content;
  if (snapshot.phase === "loading")
    content = (
      <div className="mail-loading">
        <ListSkeleton rows={8} />
      </div>
    );
  else if (snapshot.phase === "error") content = <MailLoadFailed />;
  else if (snapshot.phase === "none") content = <MailSetup />;
  else if (snapshot.phase === "locked") content = <MailUnlock />;
  else
    content = (
      <>
        <PasskeyOffer />
        <MailWorkspace place={place} />
      </>
    );
  return (
    <div className="mail-screen" data-phase={snapshot.phase}>
      {snapshot.phase !== "unlocked" && <ScreenHeading title={t("Mail", "Mail")} />}
      {content}
    </div>
  );
}


function useDateFormat() {
  const locale = useLocale();
  const clock = useClockVersion();
  return useMemo(() => {
    const tag = LOCALE_TAG;
    const time = new Intl.DateTimeFormat(tag, clockOptions({ hour: "2-digit", minute: "2-digit" }));
    const day = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short" });
    const full = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", year: "numeric" });
    return (ms: number) => {
      const date = new Date(ms);
      const now = new Date();
      if (date.toDateString() === now.toDateString()) return time.format(date);
      return date.getFullYear() === now.getFullYear() ? day.format(date) : full.format(date);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the clock is read inside
  }, [locale, clock]);
}

// A finger held still this long on a row opens its menu, on phones selects it.
const LONG_PRESS_MS = 480;

function MessageRow({
  row,
  selected,
  chosen,
  phone,
  selecting,
  avatar,
  unified,
  accounts,
  team,
  onOpen,
  onChoose,
  onMenu,
}: {
  row: ThreadRow;
  selected: boolean;
  // One of several rows chosen at once (#1902).
  chosen: boolean;
  // On a phone a long press selects the row; while rows are selected, a tap
  // does (the bar's "Mehr" has the menu, ./mail-select-bar.tsx).
  phone: boolean;
  selecting: boolean;
  // Website icons are on for an account of this list (#1903).
  avatar: boolean;
  unified: boolean;
  accounts: MailAccount[];
  // A shared mailbox's team inbox: to whom it is assigned, its status.
  team?: ReactNode;
  onOpen: (e: ListedEnvelope) => void;
  onChoose: (row: ThreadRow, range: boolean) => void;
  onMenu: (row: ThreadRow, x: number, y: number, from: HTMLElement) => void;
}) {
  const t = useT();
  const format = useDateFormat();
  // A long press by a finger (iOS sends no contextmenu for it); the click
  // that ends it, and Android's contextmenu after it, do nothing more.
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout>; opened: boolean } | null>(null);
  useEffect(() => () => clearTimeout(press.current?.timer), []);
  const lastPointer = useRef("mouse");
  const held = (x: number, y: number, target: HTMLElement) => {
    if (!press.current || press.current.opened) return;
    clearTimeout(press.current.timer);
    press.current.opened = true;
    haptic("light");
    if (phone) onChoose(row, false);
    else onMenu(row, x, y, target);
  };
  const e = row.latest;
  const unread = row.unread > 0;
  const account = unified && accounts.length > 1 ? accounts.find((a) => a.id === e.account) : null;
  const href = `#${mailHash({ account: unified ? UNIFIED : e.account, folder: e.folder, uid: e.uid, messageAccount: unified ? e.account : null })}`;
  return (
    <li className="mail-row" data-unread={unread ? "" : undefined} data-selected={selected ? "" : undefined} data-chosen={chosen ? "" : undefined} data-key={row.key}>
      <a
        href={href}
        aria-current={selected ? "true" : undefined}
        role={selecting ? "checkbox" : undefined}
        aria-checked={selecting ? chosen : undefined}
        aria-haspopup={phone ? undefined : "menu"}
        data-click-chooses=""
        onClick={(event) => {
          if (press.current?.opened) {
            event.preventDefault();
            press.current = null;
            return;
          }
          if (event.button !== 0 || event.altKey) return;
          // Choosing several (#1902): Ctrl, on a Mac Cmd, and Shift. A middle
          // click still opens a new tab.
          if (event.shiftKey || (isMacPlatform() ? event.metaKey : event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            onChoose(row, event.shiftKey);
            return;
          }
          if (event.metaKey || event.ctrlKey) return;
          event.preventDefault();
          if (selecting) onChoose(row, false);
          else onOpen(e);
        }}
        // Shift+click would select the page's text up to here.
        onMouseDown={(event) => {
          if (event.shiftKey) event.preventDefault();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          if (press.current?.opened) return;
          // Android's own long press; one that became a scroll is none.
          if (phone && lastPointer.current !== "mouse") return held(event.clientX, event.clientY, event.currentTarget);
          onMenu(row, event.clientX, event.clientY, event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (selecting && event.key === " ") {
            event.preventDefault();
            onChoose(row, false);
            return;
          }
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          const box = event.currentTarget.getBoundingClientRect();
          onMenu(row, box.left + 24, box.top + box.height / 2, event.currentTarget);
        }}
        onPointerDown={(event) => {
          clearTimeout(press.current?.timer);
          press.current = null;
          lastPointer.current = event.pointerType;
          if (event.pointerType === "mouse" || !event.isPrimary) return;
          const target = event.currentTarget;
          const at = { x: event.clientX, y: event.clientY };
          press.current = {
            ...at,
            opened: false,
            timer: setTimeout(() => held(at.x, at.y, target), LONG_PRESS_MS),
          };
        }}
        onPointerMove={(event) => {
          const p = press.current;
          if (p && !p.opened && Math.hypot(event.clientX - p.x, event.clientY - p.y) > 10) {
            clearTimeout(p.timer);
            press.current = null;
          }
        }}
        onPointerUp={() => {
          if (press.current && !press.current.opened) {
            clearTimeout(press.current.timer);
            press.current = null;
          }
        }}
        onPointerCancel={() => {
          clearTimeout(press.current?.timer);
          press.current = null;
        }}
      >
        {selecting ? (
          <span className="mail-row-check" data-checked={chosen ? "" : undefined} aria-hidden="true">
            {chosen && <Check size={14} weight="bold" />}
          </span>
        ) : (
          avatar && <RowAvatar envelope={e} />
        )}
        <span className="mail-row-top">
          <span className="mail-row-from">
            {unread && <span className="mail-row-dot" aria-hidden="true" />}
            {row.senders.join(", ") || t("(kein Absender)", "(no sender)")}
            {row.messages.length > 1 && <span className="mail-row-count">{row.messages.length}</span>}
          </span>
          <time className="mail-row-date" dateTime={new Date(e.date).toISOString()}>
            {format(e.date)}
          </time>
        </span>
        <span className="mail-row-subject">
          {e.subject || t("(ohne Betreff)", "(no subject)")}
          {row.attachments && <Paperclip size={13} aria-label={t("Mit Anhang", "With attachment")} />}
          {row.flagged && <Flag size={13} weight="fill" className="mail-row-flag" aria-label={t("Markiert", "Flagged")} />}
          {labelsOf(e.flags).map((label) => (
            <span key={label} className="mail-row-label">
              {label}
            </span>
          ))}
          {team}
        </span>
        {(e.snippet || account || e.coming) && (
          <span className="mail-row-snippet" aria-busy={e.coming || undefined}>
            {account && <span className="mail-row-account">{accountLabel(account)}</span>}
            {e.snippet || (e.coming ? "\u00a0" : null)}
          </span>
        )}
        {unread && <span className="sr-only">{t(", ungelesen", ", unread")}</span>}
        {chosen && !selecting && <span className="sr-only">{t(", ausgewählt", ", selected")}</span>}
      </a>
    </li>
  );
}

function MailWorkspace({ place }: { place: MailPlace }) {
  const t = useT();
  const locale = useLocale();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [prefs, setPrefs] = useState<DevicePrefs>(() => devicePrefs(ctx.userId));
  const [compose, setCompose] = useState<ComposeDraft | null>(null);
  const [editing, setEditing] = useState<MailAccount | "new" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<boolean | "passkey">(false);
  const [link, setLink] = useState<{ action: MailLinkAction; envelope: ListedEnvelope; mail: ParsedMail } | null>(null);
  const [query, setQuery] = useState("");
  // `since`: how old the envelopes are (lib/mail-app/envelope-changes.ts);
  // `from`: the list they were searched in.
  const [results, setResults] = useState<{ query: string; envelopes: ListedEnvelope[]; from: string; since: number; done: boolean; error?: unknown; all?: { done: number; total: number } } | null>(null);
  // Search in every folder (components/mail/organise.ts searchAll).
  const [allFolders, setAllFolders] = useState(false);
  const searchRun = useRef(0);
  const keepSearch = useRef(false);
  const org = useOrganiser(runtime);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [sendLater, setSendLater] = useState<{ draft: ComposeDraft; message: OutgoingMessage; account: MailAccount; planned: () => void } | null>(null);
  const [snoozing, setSnoozing] = useState<ListedEnvelope[] | null>(null);
  // The open mail as last known, for when no row has it: `envelope` null when
  // it is not in its folder (any more) or, with `error`, could not be read.
  const [opened, setOpened] = useState<{ key: string; envelope: ListedEnvelope | null; since: number; error?: unknown } | null>(null);
  // A row's context menu, and the row link to focus again when it closes.
  // `ofChoice`: opened from the phone's selection, which its actions end.
  const [rowMenu, setRowMenu] = useState<{ row: ThreadRow; x: number; y: number; from: HTMLElement; ofChoice?: boolean } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const chosenBar = useToolbarKeys<HTMLDivElement>();
  const accounts = snapshot.accounts;
  const unified = place.account === UNIFIED;
  const known = unified || accounts.some((a) => a.id === place.account);
  const key = listKey(place.account, place.folder);
  const list = snapshot.lists[key];

  // The folder's list: from the cache at once, then synced.
  useEffect(() => {
    if (!known || !accounts.length) return;
    // Opening a hit of "Alle Ordner" in its folder keeps the hits, and so does
    // the way back on phones: it leads to the list they were searched in.
    if (keepSearch.current) keepSearch.current = false;
    else if (!(ctx.phone && results?.from === key)) {
      setResults(null);
      setQuery("");
    }
    void runtime.openList(place.account, place.folder).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtime, place.account, place.folder, known, accounts.length]);

  // A mail card clicked in a page (lib/mail-known.ts): found in my
  // mailboxes and opened, or a note that it is in someone else's.
  const [cardWaiting, setCardWaiting] = useState(() => !!pendingMailCardOpen());
  useEffect(() => subscribeMailKnown(() => setCardWaiting(!!pendingMailCardOpen())), []);
  useEffect(() => {
    if (!cardWaiting) return;
    const card = takeMailCardOpen();
    setCardWaiting(false);
    if (!card) return;
    void runtime
      .findCard(card)
      .then((found) => {
        if (found) ctx.navigate(mailHash({ account: found.account, folder: found.folder, uid: found.uid }));
        else showToast({ text: t("Diese Mail ist in keinem deiner Postfächer (mehr).", "This mail isn't in any of your mailboxes (any more)."), tone: "error" });
      })
      .catch((error) => showToast({ text: mailErrorText(error, t, ctx.boot), tone: "error" }));
  }, [cardWaiting, runtime, ctx, t]);

  // A discarded draft wanted back opens here, unless another mail is being written.
  const composing = useRef(false);
  composing.current = !!compose;
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const reopenDraft = (draft: ComposeDraft) => {
    if (!shown.current || composing.current) return false;
    setCompose(draft);
    return true;
  };

  // "Schreiben" on a record (#1439, lib/mail-known.ts): a new mail to its addresses.
  const [composeWaiting, setComposeWaiting] = useState(() => !!pendingMailCompose());
  useEffect(() => subscribeMailKnown(() => setComposeWaiting(!!pendingMailCompose())), []);
  useEffect(() => {
    if (!composeWaiting || !accounts.length) return;
    const request = takeMailCompose();
    setComposeWaiting(false);
    if (!request) return;
    const account = runtime.account(unified ? accounts[0]?.id ?? "" : place.account) ?? accounts[0] ?? null;
    setCompose({ ...blankDraft(account), to: request.to.join(", ") });
  }, [composeWaiting, runtime, unified, place.account, accounts]);

  // Asked for from the sidebar or a shortcut elsewhere.
  useEffect(() => {
    if (!snapshot.intent) return;
    const intent = runtime.takeIntent();
    const back = intent?.draft;
    if (back) setCompose({ ...back, unsaved: true });
    else if (intent?.kind === "compose") setCompose((c) => c ?? blankDraft(runtime.account(unified ? accounts[0]?.id ?? "" : place.account) ?? accounts[0] ?? null));
    else if (intent?.kind === "settings") setSettingsOpen(true);
    else if (intent?.kind === "passkey") setSettingsOpen("passkey");
  }, [snapshot.intent, runtime, unified, place.account, accounts]);

  // A draft back in the editor, also after leaving Mail. What is open there
  // is stored first (mail-compose.tsx).
  const openDraft = useCallback(
    (draft: ComposeDraft) => {
      runtime.request("compose", draft);
      if (!/^#mail(\/|$)/.test(location.hash)) ctx.navigate(mailHash());
    },
    [runtime, ctx],
  );
  // Sending: the undo toast, and the draft back on "Rückgängig" or failure –
  // offered while another one is being written, or on another page.
  useEffect(() => {
    const failed = (here: boolean) => (job: SendJob, error: unknown) => {
      const text = mailErrorText(error, t, ctx.boot);
      const draft = sendDrafts.get(job);
      if (draft && (!here || composing.current)) return offerDraft({ draft, text, open: openDraft });
      showToast({ text, tone: "error" });
      if (draft) openDraft(draft);
    };
    runtime.onSent = () => showToast({ text: t("Gesendet.", "Sent.") });
    runtime.onSendFailed = failed(true);
    // On another page the same is said: "Sending …" stood there as well.
    return () => {
      runtime.onSendFailed = failed(false);
    };
  }, [runtime, t, ctx.boot, openDraft]);
  // Notices of organising: sent later, back from snoozing, no answer.
  useEffect(() => {
    if (!org) return;
    org.onNotice = (notice) => showToast({ text: notice.text, tone: notice.kind === "sendFailed" ? "error" : "info", ...(notice.kind === "followUp" || notice.kind === "sendFailed" ? { action: { label: t("Ansehen", "View||action"), run: () => setScheduledOpen(true) } } : {}) });
    return () => {
      org.onNotice = null;
    };
  }, [org, t]);
  const schedule = async (at: number) => {
    if (!sendLater || !org) return;
    const { draft, message, account, planned } = sendLater;
    await org.schedule({ accountId: account.id, message, draft: draft.saved, answered: draft.answered, remindDays: draft.remindDays ?? 0 }, at);
    planned();
    setCompose(null);
    setSendLater(null);
    showToast({
      text: t(`Geplant für ${formatDateTime(at, LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}.`, `Scheduled for ${formatDateTime(at, LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}.`),
      action: { label: t("Ansehen", "View||action"), run: () => setScheduledOpen(true) },
    });
  };
  const onSend = (draft: ComposeDraft, message: OutgoingMessage, account: MailAccount, storing?: Promise<ComposeDraft["saved"]>) => {
    const job: SendJob = { accountId: account.id, message, draft: draft.saved, storing, answered: draft.answered, remindDays: draft.remindDays ?? 0 };
    sendDrafts.set(job, draft);
    void storing?.then((saved) => sendDrafts.set(job, { ...draft, saved }));
    setCompose(null);
    const seconds = snapshot.settings.undoSeconds;
    const id = runtime.send(job);
    if (seconds > 0)
      showToast({
        text: t("Wird gesendet …", "Sending …"),
        tone: "undo",
        duration: seconds * 1000,
        action: {
          label: t("Rückgängig", "Undo"),
          run: () => {
            const back = runtime.sendQueue.cancel(id);
            const draft = back && sendDrafts.get(back);
            if (draft) openDraft(draft);
          },
        },
      });
  };

  // The hits as they are now: flagged, read, moved or deleted since.
  const hits = useMemo(() => results && withChanges(results.envelopes, snapshot.changes, results.since), [results, snapshot.changes]);
  const rows = useMemo(() => threadRows(hits ?? list?.envelopes ?? [], { threads: prefs.threads && !hits }), [hits, list, prefs.threads]);
  // The team inbox (#1442): in a shared mailbox the views Meine, Offen …;
  // its rows (also in "Alle Posteingänge") show assignee and status.
  const teamShare = unified ? null : (snapshot.shares[place.account] ?? null);
  const anyShared = accounts.some((a) => !!snapshot.shares[a.id]);
  const convKeys = useConversationKeys(rows, anyShared);
  const teamView = teamShare && !results ? (snapshot.teamViews[place.account] ?? "all") : "all";
  const listRows = useMemo(
    () => (teamView === "all" ? rows : rows.filter((r) => inTeamView(teamView, teamItemOf(snapshot.teams[place.account]?.inbox, convKeys, r), r.latest.date, ctx.userId))),
    [rows, teamView, snapshot.teams, place.account, convKeys, ctx.userId],
  );
  // Several rows chosen (#1902): gone with another folder, search or view,
  // and what leaves the list leaves the choice.
  const [chosen, setChosen] = useState<Chosen>(NOTHING);
  const anchor = useRef<string | null>(null);
  const clearChosen = useCallback(() => {
    anchor.current = null;
    setChosen((c) => (c.size ? NOTHING : c));
  }, []);
  useEffect(clearChosen, [clearChosen, place.account, place.folder, results?.query, teamView]);
  useEffect(() => setChosen((c) => pruneChosen(listRows, c)), [listRows]);
  const picked = useMemo(() => chosenRows(listRows, chosen), [listRows, chosen]);
  // On a phone (#1902): taps select, and back ends the selection first.
  const selecting = ctx.phone && !place.uid && picked.length > 0;
  useBackLayer(selecting, clearChosen);
  // The bar takes room at the end of the list: the row just held stays in sight.
  useEffect(() => {
    if (selecting) listRef.current?.querySelector(".mail-row[data-chosen]")?.scrollIntoView({ block: "nearest" });
  }, [selecting]);
  // "Dir zugewiesen": said once per unlock for each shared mailbox.
  const announced = useRef(new Set<string>());
  useEffect(() => {
    for (const a of accounts) {
      const team = snapshot.teams[a.id];
      if (!team || announced.current.has(a.id)) continue;
      announced.current.add(a.id);
      const n = assignedTo(team.inbox, ctx.userId);
      if (n)
        showToast({
          text: n === 1 ? t(`1 Unterhaltung in „${accountLabel(a)}“ ist dir zugewiesen.`, `1 conversation in “${accountLabel(a)}” is assigned to you.`) : t(`${n} Unterhaltungen in „${accountLabel(a)}“ sind dir zugewiesen.`, `${n} conversations in “${accountLabel(a)}” are assigned to you.`),
          action: { label: t("Anzeigen", "Show"), run: () => {
            runtime.setTeamView(a.id, "mine");
            ctx.navigate(mailHash({ account: a.id, folder: INBOX }));
          } },
        });
    }
  }, [snapshot.teams, accounts, ctx, runtime, t]);
  const messageAccount = unified ? place.messageAccount : place.account;
  const selectedKey = place.uid && messageAccount ? envelopeKey({ account: messageAccount, folder: unified ? INBOX : place.folder, uid: place.uid }) : null;
  const selectedRow = rows.find((r) => r.messages.some((m) => envelopeKey(m) === selectedKey)) ?? null;
  const listed = selectedRow?.messages.find((m) => envelopeKey(m) === selectedKey) ?? null;
  const last = opened?.key === selectedKey ? opened : null;
  const selected = listed ?? (last?.envelope ? (withChanges([last.envelope], snapshot.changes, last.since)[0] ?? null) : null);

  // On a phone the list goes away under an open mail: back in it, it stands
  // where it was.
  const reading = ctx.phone && !!place.uid;
  const listPlace = `${key} ${results?.query ?? ""}`;
  const listTop = useRef({ place: "", top: 0 });
  useLayoutEffect(() => {
    if (!reading && listRef.current && listTop.current.place === listPlace) listRef.current.scrollTop = listTop.current.top;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reading]);
  // J and K: the list follows the open mail.
  const openKey = selectedRow?.key;
  const rowLink = (row: string) => listRef.current?.querySelector(`.mail-row[data-key="${CSS.escape(row)}"] > a`);
  useEffect(() => {
    if (openKey) rowLink(openKey)?.scrollIntoView({ block: "nearest" });
  }, [openKey]);
  // A mail that closes took the focus with it: on with its row, or the one
  // that is in its place when it was archived or deleted.
  const lastOpen = useRef<{ list: string; key: string; index: number } | null>(null);
  useEffect(() => {
    if (place.uid) {
      if (openKey) lastOpen.current = { list: key, key: openKey, index: listRows.findIndex((r) => r.key === openKey) };
      return;
    }
    const last = lastOpen.current;
    lastOpen.current = null;
    if (last?.list !== key) return;
    focusSoon(() => {
      const links = listRef.current?.querySelectorAll(".mail-row > a");
      return rowLink(last.key) ?? links?.[Math.min(Math.max(0, last.index), links.length - 1)];
    }, document.body);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place.uid, openKey]);

  // A message no row has (a link, an older one): its envelope alone. The open
  // one that leaves the rows (a search begins or ends, another device moved
  // it) stays as it was when it is still in its folder.
  useEffect(() => {
    if (!selectedKey || !place.uid || !messageAccount || !known) return;
    const since = snapshot.changes.seq;
    if (listed) return setOpened({ key: selectedKey, envelope: listed, since });
    let live = true;
    // Moved or deleted here: the cache may have it until the server has done it.
    const left = !selected && !!last?.envelope;
    const answer = (envelope: ListedEnvelope | null, error?: unknown) => {
      // The one shown knows more than the cache (a flag on its way to the server).
      if (!live || (selected && (envelope || error))) return;
      setOpened(left ? { key: selectedKey, envelope: null, since } : { key: selectedKey, envelope, since, error });
    };
    void runtime.envelope(messageAccount, unified ? INBOX : place.folder, place.uid).then(answer, (error) => answer(null, error));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtime, selectedKey, known, listed, !selected]);

  const open = useCallback(
    (e: ListedEnvelope | null) => {
      // A hit of "Alle Ordner" in another folder opens there, the hits stay.
      if (e && results?.all && (unified || e.folder !== place.folder || e.account !== place.account)) {
        keepSearch.current = true;
        ctx.navigate(mailHash({ account: e.account, folder: e.folder, uid: e.uid }));
        return;
      }
      ctx.navigate(e ? mailHash({ account: unified ? UNIFIED : e.account, folder: e.folder, uid: e.uid, messageAccount: unified ? e.account : null }) : mailHash({ account: place.account, folder: place.folder }));
    },
    [ctx, unified, place.account, place.folder, results?.all],
  );
  // On phones the top bar's arrow leads there (components/list-back.ts).
  const toList = ctx.phone ? undefined : () => open(null);

  const runSearch = (text: string, everywhere = allFolders) => {
    const q = text.trim();
    if (!q) return setResults(null);
    // Only the latest search writes: the one before may ask for the same words elsewhere.
    const run = ++searchRun.current;
    const update = (change: (r: NonNullable<typeof results>) => typeof results) => {
      if (run === searchRun.current) setResults((r) => (r && r.query === q ? change(r) : r));
    };
    const since = snapshot.changes.seq;
    if (everywhere && org) {
      setResults({ query: q, envelopes: [], from: key, since, done: false, all: { done: 0, total: 0 } });
      org
        .searchAll(place.account, q, (hits, done, total) => update((r) => ({ ...r, envelopes: hits, all: { done, total } })))
        .then((found) => update((r) => ({ ...r, envelopes: found, done: true })))
        .catch((error) => update((r) => ({ ...r, done: true, error })));
      return;
    }
    setResults({ query: q, envelopes: [], from: key, since, done: false });
    runtime
      .search(place.account, place.folder, q, (local) => update((r) => (r.done ? r : { ...r, envelopes: local })))
      .then((found) => update((r) => ({ ...r, envelopes: found, done: true })))
      .catch((error) => update((r) => ({ ...r, done: true, error })));
  };
  // "Rückgängig" brought a mail back as a new one of its folder: searched for again.
  useEffect(() => {
    if (snapshot.movedBack && results) runSearch(results.query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.movedBack]);

  const replyTo = (kind: ReplyKind, mail: ParsedMail, envelope: ListedEnvelope, aiText?: string) => {
    // A large message was opened without its attachments: forwarding takes the whole one.
    if (kind === "forward" && mail.omitted?.length) {
      void runtime
        .message(envelope.account, envelope.folder, envelope.uid, { full: true })
        .then((full) => setCompose(replyDraft(kind, full, envelope, runtime.account(envelope.account), runtime.ownAddresses(), t, locale, aiText)))
        .catch((error) => ctx.notifyError(mailErrorText(error, t, ctx.boot)));
      return;
    }
    setCompose(replyDraft(kind, mail, envelope, runtime.account(envelope.account), runtime.ownAddresses(), t, locale, aiText));
  };
  const reply = (kind: ReplyKind, mail: ParsedMail, aiText?: string) => {
    if (selected) replyTo(kind, mail, selected, aiText);
  };

  // A saved draft opens in the editor (flowplan#1409), as the whole message
  // (a large one was opened without its attachments), and leaves the reader:
  // the next save replaces it with a new copy.
  const draftish = (e: ListedEnvelope) => isEditableDraft(e, runtime.folderOf(e.account, "drafts")?.path);
  const editDraftOf = (envelope: ListedEnvelope) => {
    if (compose?.saved && compose.accountId === envelope.account && compose.saved.folder === envelope.folder && compose.saved.uid === envelope.uid) return;
    void runtime
      .message(envelope.account, envelope.folder, envelope.uid, { full: true })
      .then((full) => {
        setCompose(editDraft(full, envelope, runtime.account(envelope.account)));
        if (selected && envelopeKey(selected) === envelopeKey(envelope)) open(null);
      })
      .catch((error) => ctx.notifyError(mailErrorText(error, t, ctx.boot)));
  };
  const openRow = (e: ListedEnvelope) => (draftish(e) ? editDraftOf(e) : open(e));

  const onLink = (action: MailLinkAction, mail: ParsedMail) => {
    if (!selected) return;
    setLink({ action, envelope: selected, mail });
  };

  // The open mail's row left the folder: the next one, as in the reader;
  // back to the list for a mail open without its row.
  const closeRow = (row: ThreadRow | null) => {
    if (row?.key !== selectedRow?.key) return;
    if (!selectedRow) return open(null);
    const index = listRows.findIndex((r) => r === selectedRow);
    const next = listRows[index + 1] ?? listRows[index - 1];
    open(ctx.phone ? null : (next?.latest ?? null));
  };

  // ---- Several at once ----
  const choose = (row: ThreadRow, range: boolean) => {
    if (range) setChosen(chooseRange(listRows, chosen, anchor.current ?? selectedRow?.key ?? null, row));
    else setChosen(toggleRow(chosen, row));
    // A range grows from where it began.
    if (!range || !anchor.current) anchor.current = range ? (selectedRow?.key ?? row.key) : row.key;
  };
  // The bar's button went away with the choice: the focus goes back to the list.
  const focusList = (index: number) =>
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const links = listRef.current?.querySelectorAll<HTMLAnchorElement>(".mail-row > a");
      links?.[Math.min(index, links.length - 1)]?.focus({ preventScroll: true });
    });
  const dropChosen = () => {
    const index = listRows.findIndex((r) => rowChosen(r, chosen));
    clearChosen();
    focusList(Math.max(0, index));
  };
  // Deletes these rows, or without any the open mail: into the trash. What would go
  // for good – from the trash, or without one – is asked for first.
  const removing = useRef(false);
  const moveFailed = (err: unknown) => ctx.notifyError(mailErrorText(err, t, ctx.boot));
  const removeMails = async (gone: ThreadRow[] = picked) => {
    const messages = gone.length ? gone.flatMap((r) => r.messages) : selected ? [selected] : [];
    if (!messages.length || removing.current) return;
    const index = gone.length ? listRows.indexOf(gone[0]) : -1;
    const closes = !gone.length || (!!selectedRow && gone.includes(selectedRow));
    removing.current = true;
    try {
      const groups = mailGroups(messages);
      if (!(await confirmRemoval(runtime, groups, t))) return;
      if (closes) open(null);
      clearChosen();
      // The next deletion need not wait for the server.
      removing.current = false;
      const work = groups.map((g) => runtime.remove(g.account, g.folder, g.uids));
      if (index >= 0) focusList(index);
      await moving(runtime, work, t, moveFailed);
    } catch (err) {
      ctx.notifyError(mailErrorText(err, t, ctx.boot));
    } finally {
      removing.current = false;
    }
  };
  // The phone's "Verschieben": the chosen rows into one folder of their account.
  const movePicked = (folder: string) => {
    const index = listRows.indexOf(picked[0]);
    const groups = mailGroups(picked.flatMap((r) => r.messages));
    clearChosen();
    void moving(runtime, groups.map((g) => runtime.move(g.account, g.folder, g.uids, folder)), t, moveFailed).catch(moveFailed);
    focusList(Math.max(0, index));
  };
  const archiveRows = (gone: ThreadRow[]) => {
    const archiveOf = (account: string) => runtime.folderOf(account, "archive")?.path;
    const groups = mailGroups(gone.flatMap((r) => r.messages)).filter((g) => archiveOf(g.account) && archiveOf(g.account) !== g.folder);
    if (!groups.length) return;
    if (selectedRow && gone.includes(selectedRow)) open(null);
    const index = listRows.indexOf(gone[0]);
    clearChosen();
    focusList(Math.max(0, index));
    void moving(runtime, groups.map((g) => runtime.move(g.account, g.folder, g.uids, archiveOf(g.account)!)), t, moveFailed).catch(moveFailed);
  };
  // The menu of a row chosen together with others is the choice's.
  const menuChoice = rowMenu && picked.length > 1 && picked.includes(rowMenu.row) ? picked : undefined;
  // The bar ends the list: a message shown right now moves above it.
  const choosing = picked.length > 0;
  useLayoutEffect(() => void window.dispatchEvent(new Event("resize")), [choosing]);
  // The bar's button says what it does (once the folders are known).
  const pickedFinal = finalRemoval(picked.flatMap((r) => r.messages), snapshot.folders);

  // ---- Keyboard ----
  // What the handler below needs of the current render (it is registered once).
  const state = { rows: listRows, selected, selectedRow, busy: !!(compose || link || settingsOpen || rowMenu || snoozing || scheduledOpen || rulesOpen || sendLater || editing), replyTo, draftish, editDraftOf, picked, choose, dropChosen, removeMails, archiveRows };
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || singleKeyOff(event)) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (target?.closest('[role="dialog"],[role="menu"],[role="listbox"]')) return;
      // An attachment open over the mail (#1985), the focus on the page behind.
      if (document.querySelector(".pdf-viewer, .expand-viewer")) return;
      const s = stateRef.current;
      if (s.busy) return;
      const index = s.rows.findIndex((r) => s.selected && r.messages.some((m) => envelopeKey(m) === envelopeKey(s.selected!)));
      const e = s.selected;
      const act = (work: () => Promise<unknown>) => void work().catch((err) => ctx.notifyError(mailErrorText(err, t, ctx.boot)));
      // What a key acts on: the chosen rows, else the focused one with all
      // its mails (as its menu), else – no targets – the open mail.
      const focusedKey = target?.closest<HTMLElement>(".mail-row")?.dataset.key;
      const focused = (focusedKey && s.rows.find((r) => r.key === focusedKey)) || null;
      const other = focused && focused.key !== s.selectedRow?.key ? focused : null;
      const targets = s.picked.length ? s.picked : other ? [other] : [];
      const flag = (messages: ListedEnvelope[], name: "\\Seen" | "\\Flagged", on: boolean) => act(() => Promise.all(mailGroups(messages).map((g) => runtime.setFlag(g.account, g.folder, g.uids, name, on))));
      switch (event.key) {
        case "j":
        case "k": {
          const next = s.rows[event.key === "j" ? (index < 0 ? 0 : index + 1) : index - 1];
          if (next) {
            open(next.latest);
            // The focus does not stay behind on another row: the next key would act on that one.
            if (focused) listRef.current?.querySelector<HTMLElement>(`.mail-row[data-key="${CSS.escape(next.key)}"] > a`)?.focus();
          }
          break;
        }
        case "c":
          setCompose(blankDraft(runtime.account(e?.account ?? (unified ? accounts[0]?.id ?? "" : place.account)) ?? accounts[0] ?? null));
          break;
        case "/":
          search.current?.focus();
          break;
        case "r":
        case "a":
        case "f": {
          // One mail's content (parsed once, kept by the runtime): the focused row's newest or the open one.
          const one = other?.latest ?? e;
          if (one) {
            const kind = event.key === "r" ? "reply" : event.key === "a" ? "replyAll" : "forward";
            act(() => runtime.message(one.account, one.folder, one.uid).then((mail) => s.replyTo(kind, mail, one)));
          }
          break;
        }
        case "e": {
          // Held down it would take row after row: the focus goes to the next one.
          if (event.repeat) break;
          if (targets.length) {
            s.archiveRows(targets);
            break;
          }
          const archive = e && runtime.folderOf(e.account, "archive");
          if (e && archive && archive.path !== e.folder) {
            open(null);
            act(() => moving(runtime, [runtime.move(e.account, e.folder, [e.uid], archive.path)], t, (err) => ctx.notifyError(mailErrorText(err, t, ctx.boot))));
          }
          break;
        }
        // Choosing without the mouse: the focused row, else the open one.
        case "x":
        case "X": {
          const row = focused ?? s.selectedRow;
          if (row) s.choose(row, event.shiftKey);
          break;
        }
        // On a Mac the delete key is Backspace.
        case "Backspace":
        case "Delete":
        case "#":
          if (event.key === "Backspace" && !isMacPlatform()) return;
          // Not for a focused item of the sidebar, and once per press.
          if (event.key !== "#" && (event.shiftKey || (target && target !== document.body && !target.closest(".mail-screen")))) return;
          if (!event.repeat) void s.removeMails(targets);
          break;
        case "s":
          if (targets.length) flag(targets.flatMap((r) => r.messages), "\\Flagged", !targets.every((r) => r.flagged));
          else if (e) flag([e], "\\Flagged", !isFlagged(e));
          break;
        case "u": {
          // The newest mail of each row, as in the menu.
          const read = (targets.length ? targets.map((r) => r.latest) : e ? [e] : []).filter((m) => !isUnread(m));
          if (read.length) flag(read, "\\Seen", false);
          break;
        }
        case "Escape":
          if (s.picked.length) s.dropChosen();
          else if (e) open(null);
          break;
        case "Enter":
          // An open draft: continue writing it (a focused row or button does its own thing).
          if (!e || !s.draftish(e) || target?.closest("a,button,summary")) return;
          s.editDraftOf(e);
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, runtime, unified, place.account, accounts]);

  if (!accounts.length)
    return (
      <>
        <ScreenHeading title={t("Mail", "Mail")} />
        <EmptyState
          icon={<EnvelopeSimple />}
          title={t("Noch kein Mailkonto", "No mail account yet")}
          text={t("Füge ein Konto mit IMAP und SMTP hinzu – Passwort oder Anmeldung beim Anbieter.", "Add an account with IMAP and SMTP – a password or signing in with the provider.")}
          action={
            <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEditing("new")}>
              {t("Konto hinzufügen", "Add account")}
            </Button>
          }
        />
        {editing && <AccountDialog account={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      </>
    );

  if (!known)
    return (
      <EmptyState
        icon={<EnvelopeSimple />}
        title={t("Dieses Konto gibt es hier nicht", "This account isn't here")}
        text={t("Der Link gehört zu einem Konto, das in diesem Browser nicht eingerichtet ist.", "The link belongs to an account that isn't set up in this browser.")}
        action={<Button onClick={() => ctx.navigate("mail")}>{t("Zu allen Posteingängen", "To all inboxes")}</Button>}
      />
    );

  const folder = unified ? null : (snapshot.folders[place.account] ?? []).find((f) => f.path === place.folder);
  const title = unified ? (accounts.length > 1 ? t("Alle Posteingänge", "All inboxes") : t("Posteingang", "Inbox")) : folder ? folderName(folder, t) : place.folder;
  const account = unified ? null : runtime.account(place.account);
  const phoneReader = ctx.phone && !!place.uid;
  const loading = !!list?.loading;
  const listError = list?.error;
  // Website icons (#1903): the initials' column while an account shown here has them on.
  const avatars = ctx.boot.icons && (unified ? accounts.map((a) => a.id) : [place.account]).some((id) => snapshot.settings.iconAccounts.includes(id));
  const planned = snapshot.organise;
  const plannedCount = planned.scheduled.length + planned.snoozed.length + planned.followUps.filter((f) => f.fired).length;
  // Above the open conversation; on phones below it.
  const teamPanel =
    selected && selectedRow && snapshot.shares[selected.account] ? (
      <Suspense fallback={null}>
        <TeamPanel key={envelopeKey(selectedRow.messages[0])} accountId={selected.account} row={selectedRow} convKey={convKeys.get(selectedRow.key) ?? null} />
      </Suspense>
    ) : null;

  return (
    <div className="mail-workspace" data-reader={place.uid ? "" : undefined}>
      {phoneReader && <ScreenHeading title={title} />}
      {!phoneReader && (
        <section className="mail-list-pane" aria-label={title}>
          <div className="mail-list-head">
            <div className="mail-list-title">
              <h1>{title}</h1>
              {account && accounts.length > 1 && <span className="muted">{accountLabel(account)}</span>}
            </div>
            <div className="mail-list-tools">
              <IconButton label={t("Aktualisieren", "Refresh")} icon={<ArrowClockwise size={18} className={loading ? "spin" : undefined} />} onClick={() => void runtime.refresh(place.account, place.folder).catch(() => undefined)} />
              {plannedCount > 0 ? (
                <Button size="sm" variant="ghost" icon={<ClockCountdown size={18} />} aria-label={t(`Geplant: ${plannedCount}`, `Scheduled: ${plannedCount}`)} onClick={() => setScheduledOpen(true)}>
                  {plannedCount}
                </Button>
              ) : (
                <IconButton label={t("Geplant", "Scheduled")} icon={<ClockCountdown size={18} />} onClick={() => setScheduledOpen(true)} />
              )}
              <IconButton label={t("Mail-Einstellungen", "Mail settings")} icon={<GearSix size={18} />} onClick={() => setSettingsOpen(true)} />
              <Button variant="primary" size="sm" icon={<NotePencil size={16} />} onClick={() => setCompose(blankDraft(account ?? accounts[0]))}>
                {t("Verfassen", "Compose")}
              </Button>
            </div>
          </div>
          <form
            role="search"
            className="mail-search"
            onSubmit={(e) => {
              e.preventDefault();
              runSearch(query);
            }}
          >
            <MagnifyingGlass size={16} aria-hidden="true" />
            <input
              ref={search}
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (!e.target.value) setResults(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQuery("");
                  setResults(null);
                  (e.target as HTMLInputElement).blur();
                }
              }}
              placeholder={t(`In „${title}“ suchen`, `Search in “${title}”`)}
              aria-label={t(`In „${title}“ suchen`, `Search in “${title}”`)}
            />
            {results && (
              <IconButton
                size="sm"
                label={t("Suche beenden", "Clear search")}
                icon={<X size={14} />}
                onClick={() => {
                  setQuery("");
                  setResults(null);
                }}
              />
            )}
          </form>
          <label className="checkbox-label mail-check mail-search-scope">
            <input
              type="checkbox"
              checked={allFolders}
              onChange={(e) => {
                setAllFolders(e.target.checked);
                if (results) runSearch(results.query, e.target.checked);
              }}
            />
            {t("In allen Ordnern suchen", "Search all folders")}
          </label>
          <SendingRows queue={runtime.sendQueue} />
          {org && <Suspense fallback={null}><OverdueBar org={org} /></Suspense>}
          {results && hits && (
            <p className="mail-list-note muted" role="status">
              {results.error
                ? mailErrorText(results.error, t, ctx.boot)
                : !results.done && results.all
                  ? t(`Suche in allen Ordnern … (${results.all.done} von ${results.all.total}, ${hits.length} gefunden)`, `Searching all folders … (${results.all.done} of ${results.all.total}, ${hits.length} found)`)
                  : !results.done
                  ? t(`Suche auf dem Server … (${hits.length} hier gefunden)`, `Searching the server … (${hits.length} found here)`)
                  : hits.length === 1
                    ? t("1 Treffer", "1 result")
                    : t(`${hits.length} Treffer`, `${hits.length} results`)}
            </p>
          )}
          {listError && !results ? (
            <p className="mail-list-note form-error" role="alert">
              {mailErrorText(listError, t, ctx.boot)}{" "}
              <button type="button" className="text-button" onClick={() => void runtime.openList(place.account, place.folder).catch(() => undefined)}>
                {t("Erneut versuchen", "Try again")}
              </button>
            </p>
          ) : null}
          {teamShare && !results && (
            <TeamViews view={teamView} rows={rows} inbox={snapshot.teams[place.account]?.inbox} keys={convKeys} me={ctx.userId} onView={(v) => runtime.setTeamView(place.account, v)} />
          )}
          {listRows.length === 0 && !loading && !listError ? (
            <EmptyState
              size="sm"
              icon={<EnvelopeSimple />}
              title={results ? t("Nichts gefunden", "Nothing found") : teamView !== "all" ? t("Keine Unterhaltungen in dieser Ansicht", "No conversations in this view") : t("Keine Mails", "No mail")}
              text={teamView !== "all" && list?.more ? t("Gezählt werden die geladenen Mails.", "Only the loaded mail counts.") : undefined}
            />
          ) : rows.length === 0 && loading && !results ? (
            <div className="mail-loading">
              <ListSkeleton rows={8} avatar={avatars} label={t("Mails werden geladen …", "Loading mail …")} />
            </div>
          ) : (
            <ul className="mail-list" ref={listRef} aria-busy={loading || undefined} onScroll={(e) => (listTop.current = { place: listPlace, top: e.currentTarget.scrollTop })}>
              {listRows.map((row) => (
                <MessageRow
                  key={row.key}
                  row={row}
                  unified={unified}
                  accounts={accounts}
                  team={
                    snapshot.shares[row.latest.account] ? (
                      <TeamBadge item={teamItemOf(snapshot.teams[row.latest.account]?.inbox, convKeys, row)} latest={row.latest.date} members={snapshot.shares[row.latest.account].members} me={ctx.userId} />
                    ) : undefined
                  }
                  selected={!!selectedRow && row.key === selectedRow.key}
                  chosen={rowChosen(row, chosen)}
                  phone={ctx.phone}
                  selecting={selecting}
                  avatar={avatars}
                  onOpen={(m) => {
                    clearChosen();
                    anchor.current = row.key;
                    openRow(m);
                  }}
                  onChoose={choose}
                  onMenu={(r, x, y, from) => setRowMenu({ row: r, x, y, from })}
                />
              ))}
            </ul>
          )}
          {list?.more && !results && (
            <div className="mail-list-more">
              <Button size="sm" loading={loading} onClick={() => void runtime.loadMore(place.account, place.folder)}>
                {t("Ältere laden", "Load older")}
              </Button>
            </div>
          )}
          <p className="sr-only" role="status">
            {picked.length > 0 && t(`${picked.length} ausgewählt`, `${picked.length} selected`)}
          </p>
          {selecting ? (
            <MailSelectBar
              rows={picked}
              final={pickedFinal}
              onClear={dropChosen}
              onRemove={() => {
                haptic("warning");
                void removeMails();
              }}
              onMove={movePicked}
              onRowMenu={(row, at) => setRowMenu({ row, ...at, ofChoice: true })}
            />
          ) : picked.length > 0 && (
            <div ref={chosenBar} className="mail-chosen" data-toast-above role="toolbar" aria-label={t("Ausgewählte Mails", "Selected mail")}>
              <span className="mail-chosen-count">{t(`${picked.length} ausgewählt`, `${picked.length} selected`)}</span>
              <Button size="sm" variant="ghost" onClick={dropChosen}>
                {t("Auswahl aufheben", "Clear selection")}
              </Button>
              <Button size="sm" variant={pickedFinal ? "danger" : "secondary"} icon={<Trash size={16} />} onClick={() => void removeMails()}>
                {removeText(t, pickedFinal)}
              </Button>
            </div>
          )}
        </section>
      )}
      {(!ctx.phone || phoneReader) && (
        <section className="mail-reader-pane" aria-label={t("Mail", "Mail")}>
          {!ctx.phone && teamPanel}
          {selected && selectedRow && selectedRow.messages.length > 1 ? (
            <Suspense
              fallback={
                <div className="mail-loading">
                  <ListSkeleton rows={4} />
                </div>
              }
            >
              <MailConversation
                key={envelopeKey(selectedRow.messages[0])}
                row={selectedRow}
                selected={selected}
                onBack={toList}
                onReply={(kind, mail, envelope, aiText) => replyTo(kind, mail, envelope, aiText)}
                onLink={(action, mail, envelope) => setLink({ action, envelope, mail })}
                onOpen={open}
                onClosed={() => closeRow(selectedRow)}
                onSnooze={org ? (messages) => setSnoozing(messages) : undefined}
                editDraft={(m) => (draftish(m) ? () => editDraftOf(m) : undefined)}
              />
            </Suspense>
          ) : selected ? (
            <MailReader
              key={envelopeKey(selected)}
              envelope={selected}
              onBack={toList}
              onReply={reply}
              onLink={onLink}
              onClosed={() => closeRow(selectedRow)}
              onSnooze={org ? (messages) => setSnoozing(messages) : undefined}
              onEdit={draftish(selected) ? () => editDraftOf(selected) : undefined}
            />
          ) : last && !last.envelope ? (
            <EmptyState
              size="sm"
              role="alert"
              icon={<EnvelopeSimple />}
              title={t("Die Mail lässt sich nicht laden", "The mail can't be loaded")}
              text={last.error ? mailErrorText(last.error, t, ctx.boot) : t("Diese E-Mail ist nicht mehr in der Liste.", "This e-mail is no longer in the list.")}
              action={!ctx.phone && <Button onClick={() => open(null)}>{t("Zurück zur Liste", "Back to the list")}</Button>}
            />
          ) : place.uid ? (
            <div className="mail-loading">
              <ListSkeleton rows={4} />
            </div>
          ) : (
            <EmptyState size="sm" icon={<EnvelopeSimple />} title={t("Keine Mail ausgewählt", "No mail selected")} text={t("J und K gehen durch die Liste, C schreibt eine neue.", "J and K go through the list, C writes a new one.")} />
          )}
          {ctx.phone && teamPanel}
        </section>
      )}
      {rowMenu && (
        <MailRowMenu
          row={rowMenu.row}
          x={rowMenu.x}
          y={rowMenu.y}
          onClose={() => {
            const from = rowMenu.from;
            setRowMenu(null);
            if (from.isConnected) from.focus({ preventScroll: true });
          }}
          onOpen={openRow}
          onReply={replyTo}
          onLink={(action, mail, envelope) => setLink({ action, envelope, mail })}
          chosen={menuChoice}
          onLeaves={() => {
            if (!menuChoice) return closeRow(rowMenu.row);
            if (selectedRow && menuChoice.includes(selectedRow)) open(null);
            dropChosen();
          }}
          onDone={rowMenu.ofChoice ? clearChosen : undefined}
          onSnooze={org ? (messages) => setSnoozing(messages) : undefined}
        />
      )}
      {compose && (
        <MailCompose
          key={compose.key}
          initial={compose}
          onClose={() => setCompose(null)}
          onLost={(draft, error) =>
            offerDraft({ draft, text: t("Entwurf konnte nicht gespeichert werden.", "The draft could not be saved."), detail: error ? mailErrorText(error, t, ctx.boot) : undefined, open: openDraft })
          }
          onReopen={reopenDraft}
          onSend={onSend}
          onSchedule={org ? (draft, message, account, planned) => setSendLater({ draft, message, account, planned }) : undefined}
        />
      )}
      {link && link.action === "card" && <MailCardDialog envelope={link.envelope} mail={link.mail} onClose={() => setLink(null)} />}
      {link && link.action !== "card" && <MailLinkDialog action={link.action} envelope={link.envelope} mail={link.mail} onClose={() => setLink(null)} />}
      {settingsOpen && (
        <MailSettingsDialog
          focus={settingsOpen === "passkey" ? "passkey" : undefined}
          onClose={() => setSettingsOpen(false)}
          onPrefs={setPrefs}
          onRules={() => {
            setSettingsOpen(false);
            setRulesOpen(true);
          }}
        />
      )}
      {org && (
        <Suspense fallback={null}>
          {scheduledOpen && <ScheduledDialog org={org} onClose={() => setScheduledOpen(false)} />}
          {rulesOpen && <RulesDialog org={org} onClose={() => setRulesOpen(false)} />}
          {sendLater && <SendLaterDialog onPick={schedule} onClose={() => setSendLater(null)} />}
          {snoozing && (
            <SnoozeDialog
              org={org}
              messages={snoozing}
              onDone={() => {
                const row = rows.find((r) => r.messages.some((m) => snoozing.some((s) => envelopeKey(s) === envelopeKey(m))));
                if (row || snoozing.some((s) => envelopeKey(s) === selectedKey)) closeRow(row ?? null);
              }}
              onClose={() => setSnoozing(null)}
            />
          )}
        </Suspense>
      )}
      {editing && <AccountDialog account={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}


