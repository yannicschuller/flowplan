"use client";
// The mail screen (docs/specs/mail.md, part 3): #mail and #mail/<account>/
// <folder>[/<uid>]. Setup and unlock first; then the message list of a
// folder or the unified inbox (newest first, conversations, paged, synced
// on open and kept current with IDLE) next to the reader – on phones one
// after the other – the editor, search (cache at once, then the server),
// and the keyboard shortcuts j/k, r, a, f, e, #, s, u, c, / and Enter (a
// draft: back into the editor, flowplan#1409). Loaded on
// demand (modules/app-shell/ui/workspace-app.tsx), with everything of the mail
// client in this chunk.
import { lazy, Suspense, useCallback, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowClockwise, ClockCountdown, EnvelopeSimple, GearSix, MagnifyingGlass, NotePencil, Paperclip, Flag, Plus, X } from "@phosphor-icons/react";
import type { OutgoingMessage, ParsedMail } from "@/modules/mail/mime";
import { accountLabel, type MailAccount } from "@/modules/mail/mail-app/accounts";
import { envelopeKey, isFlagged, isUnread, threadRows, type ListedEnvelope, type ThreadRow } from "@/modules/mail/mail-app/inbox";
import { INBOX, mailHash, UNIFIED, type MailPlace } from "@/modules/shared/mail-app-route";
import type { DevicePrefs } from "@/modules/mail/mail-app/prefs";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { showToast } from "@/modules/ui/ui/toast";
import { Button, EmptyState, IconButton } from "@/modules/ui/ui/ui-kit";
import { AccountDialog } from "./account-dialog";
import { devicePrefs, installMailBackground } from "./background";
import { folderName } from "./folder-icon";
import { blankDraft, editDraft, MailCompose, replyDraft, type ComposeDraft } from "./mail-compose";
import { isEditableDraft } from "@/modules/mail/mail-app/draft";
import { MailCardDialog, MailLinkDialog, type MailLinkAction } from "./mail-actions";
import { subscribeMailKnown, takeMailCardOpen, takeMailCompose } from "@/modules/mail/mail-known";
import { MailReader, type ReplyKind } from "./mail-reader";
import { MailRowMenu } from "./mail-row-menu";
import { haptic } from "@/modules/ui/haptics";
import { MailSettingsDialog } from "./mail-settings";
import { listKey, type MailRuntime, type SendJob } from "./runtime";
import type { Organiser } from "./organise";
import { labelsOf } from "@/modules/mail/mail-app/organise";
import { MailCtx, mailErrorText, useMail, useMailContext, type MailContext } from "./use-mail";
import { MailLoadFailed, MailSetup, MailUnlock } from "./vault-screens";
import { PasskeyOffer } from "./passkey-offer";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { displayDate } from "@/modules/shared/display-date";
import { TeamBadge, TeamViews, teamItemOf, useConversationKeys } from "./team-views";
import { assignedTo, inTeamView } from "@/modules/mail/mail-app/team-inbox";
import "@/modules/mail/ui/mail.css";

// The runtime's send callbacks for as long as the workspace shows; the
// returned cleanup puts back the toast-only failure handler.
type SendFailed = NonNullable<MailRuntime["onSendFailed"]>;
function bindSendHandlers(runtime: MailRuntime, onSent: () => void, onSendFailed: SendFailed, afterwards: SendFailed) {
  runtime.onSent = onSent;
  runtime.onSendFailed = onSendFailed;
  return () => {
    runtime.onSent = null;
    runtime.onSendFailed = afterwards;
  };
}
// The same for the notices of organising (./organise.ts).
function bindNotices(org: Organiser, onNotice: NonNullable<Organiser["onNotice"]>) {
  org.onNotice = onNotice;
  return () => {
    org.onNotice = null;
  };
}

// A conversation of several mails (./mail-thread.tsx), loaded when the first opens.
const MailConversation = lazy(() => import("./mail-thread"));
// Organising (modules/mail/ui/organise.ts, organise-ui.tsx): loaded with
// the screen, its dialogs only when one opens.
const ScheduledDialog = lazy(() => import("./organise-ui").then((m) => ({ default: m.ScheduledDialog })));
const RulesDialog = lazy(() => import("./organise-ui").then((m) => ({ default: m.RulesDialog })));
const SendLaterDialog = lazy(() => import("./organise-ui").then((m) => ({ default: m.SendLaterDialog })));
const SnoozeDialog = lazy(() => import("./organise-ui").then((m) => ({ default: m.SnoozeDialog })));
const OverdueBar = lazy(() => import("./organise-ui").then((m) => ({ default: m.OverdueBar })));
function useOrganiser(runtime: MailRuntime): Organiser | null {
  const [org, setOrg] = useState<Organiser | null>(null);
  const load = useCallback(async () => (await import("./organise")).organiser(runtime), [runtime]);
  useAbortableTask(load, {
    onSuccess: setOrg,
    onError: (cause) => {
      console.warn("Mail: organising not loaded", cause);
    },
  });
  return org;
}
// The team inbox of a conversation in a shared mailbox (./team-inbox.tsx).
const TeamPanel = lazy(() => import("./team-inbox"));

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
  // Once per runtime (it keeps a set of the runtimes it set up).
  installMailBackground(runtime);
  // Sending later, snoozing, reminders and rules work while unlocked.
  useOrganiser(runtime);
  let content;
  if (snapshot.phase === "loading")
    content = (
      <p className="muted mail-gate" role="status">
        {t("Wird geladen …", "Loading …")}
      </p>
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
      {content}
    </div>
  );
}


function useDateFormat() {
  return useMemo(() => {
    const tag = LOCALE_TAG;
    const time = new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit" });
    // K-Note writes dates as YYYY-MM-DD (modules/shared/display-date.ts).
    return (ms: number) => {
      const date = new Date(ms);
      if (date.toDateString() === new Date().toDateString()) return time.format(date);
      return displayDate(date);
    };
  }, []);
}

// A finger held still this long on a row opens its menu.
const LONG_PRESS_MS = 480;

function MessageRow({
  row,
  selected,
  unified,
  accounts,
  team,
  onOpen,
  onMenu,
}: {
  row: ThreadRow;
  selected: boolean;
  unified: boolean;
  accounts: MailAccount[];
  // A shared mailbox's team inbox: to whom it is assigned, its status.
  team?: ReactNode;
  onOpen: (e: ListedEnvelope) => void;
  onMenu: (row: ThreadRow, x: number, y: number, from: HTMLElement) => void;
}) {
  const t = useT();
  const format = useDateFormat();
  // A long press by a finger (iOS sends no contextmenu for it); the click
  // that ends it, and Android's contextmenu after it, do nothing more.
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout>; opened: boolean } | null>(null);
  const releasePress = useCallback(() => () => clearTimeout(press.current?.timer), []);
  const e = row.latest;
  const unread = row.unread > 0;
  const account = unified && accounts.length > 1 ? accounts.find((a) => a.id === e.account) : null;
  const href = `#${mailHash({ account: unified ? UNIFIED : e.account, folder: e.folder, uid: e.uid, messageAccount: unified ? e.account : null })}`;
  return (
    <li className="mail-row" data-unread={unread ? "" : undefined} data-selected={selected ? "" : undefined}>
      <a
        ref={releasePress}
        href={href}
        aria-current={selected ? "true" : undefined}
        aria-haspopup="menu"
        onClick={(event) => {
          if (press.current?.opened) {
            event.preventDefault();
            press.current = null;
            return;
          }
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          onOpen(e);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          if (press.current?.opened) return;
          onMenu(row, event.clientX, event.clientY, event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          const box = event.currentTarget.getBoundingClientRect();
          onMenu(row, box.left + 24, box.top + box.height / 2, event.currentTarget);
        }}
        onPointerDown={(event) => {
          clearTimeout(press.current?.timer);
          press.current = null;
          if (event.pointerType === "mouse" || !event.isPrimary) return;
          const target = event.currentTarget;
          const at = { x: event.clientX, y: event.clientY };
          press.current = {
            ...at,
            opened: false,
            timer: setTimeout(() => {
              if (!press.current) return;
              press.current.opened = true;
              haptic("light");
              onMenu(row, at.x, at.y, target);
            }, LONG_PRESS_MS),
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
        {(e.snippet || account) && (
          <span className="mail-row-snippet">
            {account && <span className="mail-row-account">{accountLabel(account)}</span>}
            {e.snippet}
          </span>
        )}
        {unread && <span className="sr-only">{t(", ungelesen", ", unread")}</span>}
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
  const [results, setResults] = useState<{ query: string; envelopes: ListedEnvelope[]; done: boolean; error?: unknown; all?: { done: number; total: number } } | null>(null);
  // Search in every folder (modules/mail/ui/organise.ts searchAll).
  const [allFolders, setAllFolders] = useState(false);
  const keepSearch = useRef(false);
  const org = useOrganiser(runtime);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [sendLater, setSendLater] = useState<{ draft: ComposeDraft; message: OutgoingMessage; account: MailAccount } | null>(null);
  const [snoozing, setSnoozing] = useState<ListedEnvelope[] | null>(null);
  const [extra, setExtra] = useState<ListedEnvelope | null>(null);
  // A row's context menu, and the row link to focus again when it closes.
  const [rowMenu, setRowMenu] = useState<{ row: ThreadRow; x: number; y: number; from: HTMLElement } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const accounts = snapshot.accounts;
  const unified = place.account === UNIFIED;
  const known = unified || accounts.some((a) => a.id === place.account);
  const key = listKey(place.account, place.folder);
  const list = snapshot.lists[key];

  // The folder's list: from the cache at once, then synced.
  const openShown = known && accounts.length > 0;
  const openFolder = useCallback(
    async () => {
      if (openShown) await runtime.openList(place.account, place.folder);
    },
    [runtime, place.account, place.folder, openShown],
  );
  useAbortableTask(openFolder, {
    onStart: () => {
      if (!openShown) return;
      // Opening a hit of "Alle Ordner" in its folder keeps the hits.
      if (keepSearch.current) {
        keepSearch.current = false;
        return;
      }
      setResults(null);
      setQuery("");
    },
    onError: (cause) => {
      console.warn("Mail: folder list not opened", cause);
    },
  });

  // A mail card clicked in a page (modules/mail/mail-known.ts): found in my
  // mailboxes and opened, or a note that it is in someone else's.
  useSubscription(() => {
    const openCard = () => {
      const card = takeMailCardOpen();
      if (!card) return;
      runtime
        .findCard(card)
        .then((found) => {
          if (found) ctx.navigate(mailHash({ account: found.account, folder: found.folder, uid: found.uid }));
          else showToast({ text: t("Diese Mail ist in keinem deiner Postfächer (mehr).", "This mail isn't in any of your mailboxes (any more)."), tone: "error" });
        })
        .catch((error) => showToast({ text: mailErrorText(error, t, ctx.boot), tone: "error" }));
    };
    openCard();
    return subscribeMailKnown(openCard);
  }, [runtime, ctx, t]);

  // "Schreiben" on a record (#1439, modules/mail/mail-known.ts): a new mail to its addresses.
  // It waits until a mailbox is there.
  useSubscription(() => {
    const write = () => {
      const request = accounts.length ? takeMailCompose() : null;
      if (!request) return;
      const account = runtime.account(unified ? accounts[0]?.id ?? "" : place.account) ?? accounts[0] ?? null;
      setCompose({ ...blankDraft(account), to: request.to.join(", ") });
    };
    write();
    return subscribeMailKnown(write);
  }, [runtime, unified, place.account, accounts]);

  // Asked for from the sidebar or a shortcut elsewhere.
  const takeIntent = useEffectEvent(() => {
    if (!runtime.getSnapshot().intent) return;
    const intent = runtime.takeIntent();
    if (intent?.kind === "compose") setCompose((c) => c ?? blankDraft(runtime.account(unified ? accounts[0]?.id ?? "" : place.account) ?? accounts[0] ?? null));
    else if (intent?.kind === "settings") setSettingsOpen(true);
    else if (intent?.kind === "passkey") setSettingsOpen("passkey");
  });
  useSubscription(() => {
    takeIntent();
    return runtime.subscribe(() => takeIntent());
  }, [runtime]);

  // Sending: the undo toast, and the draft back on "Rückgängig" or failure.
  const sendDrafts = useRef(new WeakMap<SendJob, ComposeDraft>());
  useSubscription(
    () =>
      bindSendHandlers(
        runtime,
        () => showToast({ text: t("Gesendet.", "Sent.") }),
        (job, error) => {
          showToast({ text: mailErrorText(error, t, ctx.boot), tone: "error" });
          const draft = sendDrafts.current.get(job);
          if (draft) setCompose(draft);
        },
        (_job, error) => showToast({ text: mailErrorText(error, t, ctx.boot), tone: "error" }),
      ),
    [runtime, t, ctx.boot],
  );
  // Notices of organising: sent later, back from snoozing, no answer.
  useSubscription(() => {
    if (!org) return () => {};
    return bindNotices(org, (notice) => showToast({ text: notice.text, tone: notice.kind === "sendFailed" ? "error" : "info", ...((notice.kind === "followUp" || notice.kind === "sendFailed") && { action: { label: t("Ansehen", "View||action"), run: () => setScheduledOpen(true) } }) }));
  }, [org, t]);
  const schedule = async (at: number) => {
    if (!sendLater || !org) return;
    const { draft, message, account } = sendLater;
    await org.schedule({ accountId: account.id, message, draft: draft.saved, answered: draft.answered, remindDays: draft.remindDays ?? 0 }, at);
    setCompose(null);
    setSendLater(null);
    showToast({
      text: t(`Geplant für ${new Date(at).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}.`, `Scheduled for ${new Date(at).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}.`),
      action: { label: t("Ansehen", "View||action"), run: () => setScheduledOpen(true) },
    });
  };
  const onSend = (draft: ComposeDraft, message: OutgoingMessage, account: MailAccount) => {
    const job: SendJob = { accountId: account.id, message, draft: draft.saved, answered: draft.answered, remindDays: draft.remindDays ?? 0 };
    sendDrafts.current.set(job, draft);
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
            if (back) setCompose(sendDrafts.current.get(back) ?? null);
          },
        },
      });
    else showToast({ text: t("Wird gesendet …", "Sending …") });
  };

  const rows = useMemo(() => threadRows(results ? results.envelopes : (list?.envelopes ?? []), { threads: prefs.threads && !results }), [results, list, prefs.threads]);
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
  // "Dir zugewiesen": said once per unlock for each shared mailbox.
  const announced = useRef(new Set<string>());
  const announceAssigned = useEffectEvent(() => {
    const now = runtime.getSnapshot();
    for (const a of now.accounts) {
      const team = now.teams[a.id];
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
  });
  useSubscription(() => {
    announceAssigned();
    return runtime.subscribe(() => announceAssigned());
  }, [runtime]);
  const messageAccount = unified ? place.messageAccount : place.account;
  const selectedKey = place.uid && messageAccount ? envelopeKey({ account: messageAccount, folder: unified ? INBOX : place.folder, uid: place.uid }) : null;
  const selectedRow = rows.find((r) => r.messages.some((m) => envelopeKey(m) === selectedKey)) ?? null;
  const selected = selectedRow?.messages.find((m) => envelopeKey(m) === selectedKey) ?? (extra && envelopeKey(extra) === selectedKey ? extra : null);

  // A message not in the list (a link, an older one): its envelope alone.
  useSubscription(() => {
    let live = true;
    const loadExtra = () => {
      if (!place.uid || !messageAccount || selected || !known) return;
      runtime
        .envelope(messageAccount, unified ? INBOX : place.folder, place.uid)
        .then((e) => {
          if (live) setExtra(e);
        })
        .catch((cause) => {
          console.warn("Mail: envelope not loaded", cause);
        });
    };
    loadExtra();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place.uid, messageAccount, place.folder, known]);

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

  const runSearch = (text: string) => {
    const q = text.trim();
    if (!q) return setResults(null);
    if (allFolders && org) {
      setResults({ query: q, envelopes: [], done: false, all: { done: 0, total: 0 } });
      org
        .searchAll(place.account, q, (hits, done, total) => setResults((r) => (r && r.query === q ? { ...r, envelopes: hits, all: { done, total } } : r)))
        .then((found) => setResults((r) => (r && r.query === q ? { ...r, envelopes: found, done: true } : r)))
        .catch((error) => setResults((r) => (r && r.query === q ? { ...r, done: true, error } : r)));
      return;
    }
    setResults({ query: q, envelopes: [], done: false });
    runtime
      .search(place.account, place.folder, q, (local) => setResults((r) => (r && r.query === q && !r.done ? { ...r, envelopes: local } : r)))
      .then((found) => setResults((r) => (r && r.query === q ? { query: q, envelopes: found, done: true } : r)))
      .catch((error) => setResults((r) => (r && r.query === q ? { ...r, done: true, error } : r)));
  };

  const replyTo = (kind: ReplyKind, mail: ParsedMail, envelope: ListedEnvelope, aiText?: string) => {
    // A large message was opened without its attachments: forwarding takes the whole one.
    if (kind === "forward" && mail.omitted?.length) {
      runtime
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
    runtime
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

  // The open mail's row left the folder: the next one, as in the reader.
  const closeRow = (row: ThreadRow) => {
    if (!selectedRow || row.key !== selectedRow.key) return;
    const index = listRows.findIndex((r) => r === selectedRow);
    const next = listRows[index + 1] ?? listRows[index - 1];
    open(ctx.phone ? null : (next?.latest ?? null));
  };

  // ---- Keyboard ----
  // Reads the current render; the listener below is registered once.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target && ((target instanceof HTMLElement && target.isContentEditable) || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    if (target?.closest('[role="dialog"],[role="menu"],[role="listbox"]')) return;
    const s = { rows: listRows, selected, compose, link, settingsOpen, reply };
    if (s.compose || s.link || s.settingsOpen) return;
    const index = s.rows.findIndex((r) => s.selected && r.messages.some((m) => envelopeKey(m) === envelopeKey(s.selected!)));
    const e = s.selected;
    const act = <T,>(work: () => Promise<T>) => {
      work().catch((err) => ctx.notifyError(mailErrorText(err, t, ctx.boot)));
    };
    switch (event.key) {
      case "j":
      case "k": {
        const next = s.rows[event.key === "j" ? (index < 0 ? 0 : index + 1) : index - 1];
        if (next) open(next.latest);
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
      case "f":
        // The open mail's content (parsed once, kept by the runtime).
        if (e) {
          const kind = event.key === "r" ? "reply" : event.key === "a" ? "replyAll" : "forward";
          act(() => runtime.message(e.account, e.folder, e.uid).then((mail) => s.reply(kind, mail)));
        }
        break;
      case "e": {
        const archive = e && runtime.folderOf(e.account, "archive");
        if (e && archive && archive.path !== e.folder) {
          open(null);
          act(() => runtime.move(e.account, e.folder, [e.uid], archive.path));
        }
        break;
      }
      case "#":
        if (e) {
          open(null);
          act(() => runtime.remove(e.account, e.folder, [e.uid]));
        }
        break;
      case "s":
        if (e) act(() => runtime.setFlag(e.account, e.folder, [e.uid], "\\Flagged", !isFlagged(e)));
        break;
      case "u":
        if (e && !isUnread(e)) act(() => runtime.setFlag(e.account, e.folder, [e.uid], "\\Seen", false));
        break;
      case "Escape":
        if (e) open(null);
        break;
      case "Enter":
        // An open draft: continue writing it (a focused row or button does its own thing).
        if (!e || !draftish(e) || target?.closest("a,button,summary")) return;
        editDraftOf(e);
        break;
      default:
        return;
    }
    event.preventDefault();
  });
  useSubscription(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  if (!accounts.length)
    return (
      <>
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
  const planned = snapshot.organise;
  const plannedCount = planned.scheduled.length + planned.snoozed.length + planned.followUps.filter((f) => f.fired).length;
  // Above the open conversation; on phones below it (the back button stays on top).
  const teamPanel =
    selected && selectedRow && snapshot.shares[selected.account] ? (
      <Suspense fallback={null}>
        <TeamPanel key={envelopeKey(selectedRow.messages[0])} accountId={selected.account} row={selectedRow} convKey={convKeys.get(selectedRow.key) ?? null} />
      </Suspense>
    ) : null;

  return (
    <div className="mail-workspace" data-reader={place.uid ? "" : undefined}>
      {!phoneReader && (
        <section className="mail-list-pane" aria-label={title}>
          <div className="mail-list-head">
            <div className="mail-list-title">
              <h1>{title}</h1>
              {account && accounts.length > 1 && <span className="muted">{accountLabel(account)}</span>}
            </div>
            <div className="mail-list-tools">
              <IconButton label={t("Aktualisieren", "Refresh")} icon={<ArrowClockwise size={18} className={loading ? "spin" : undefined} />} onClick={() => {
                  runtime.refresh(place.account, place.folder).catch((cause) => {
                    console.warn("Mail: refresh failed", cause);
                  });
                }}
              />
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
                  e.currentTarget.blur();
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
            <input type="checkbox" checked={allFolders} onChange={(e) => setAllFolders(e.target.checked)} />
            {t("In allen Ordnern suchen", "Search all folders")}
          </label>
          {org && <Suspense fallback={null}><OverdueBar org={org} /></Suspense>}
          {results && (
            <p className="mail-list-note muted" role="status">
              {results.error
                ? mailErrorText(results.error, t, ctx.boot)
                : !results.done && results.all
                  ? t(`Suche in allen Ordnern … (${results.all.done} von ${results.all.total}, ${results.envelopes.length} gefunden)`, `Searching all folders … (${results.all.done} of ${results.all.total}, ${results.envelopes.length} found)`)
                  : !results.done
                  ? t(`Suche auf dem Server … (${results.envelopes.length} hier gefunden)`, `Searching the server … (${results.envelopes.length} found here)`)
                  : results.envelopes.length === 1
                    ? t("1 Treffer", "1 result")
                    : t(`${results.envelopes.length} Treffer`, `${results.envelopes.length} results`)}
            </p>
          )}
          {listError && !results ? (
            <p className="mail-list-note form-error text-danger text-md wrap-anywhere" role="alert">
              {mailErrorText(listError, t, ctx.boot)}{" "}
              <button type="button" className="text-button" onClick={() => {
                  runtime.openList(place.account, place.folder).catch((cause) => {
                    console.warn("Mail: folder list not opened", cause);
                  });
                }}
              >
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
          ) : (
            <ul className="mail-list" ref={listRef} aria-busy={loading || undefined}>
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
                  onOpen={openRow}
                  onMenu={(r, x, y, from) => setRowMenu({ row: r, x, y, from })}
                />
              ))}
            </ul>
          )}
          {rows.length === 0 && loading && (
            <p className="mail-list-note muted" role="status">
              {t("Mails werden geladen …", "Loading mail …")}
            </p>
          )}
          {list?.more && !results && (
            <div className="mail-list-more">
              <Button size="sm" loading={loading} onClick={() => {
                  runtime.loadMore(place.account, place.folder).catch((cause) => {
                    console.warn("Mail: older mail not loaded", cause);
                  });
                }}
              >
                {t("Ältere laden", "Load older")}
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
                <p className="muted mail-reader-loading" role="status">
                  {t("Wird geladen …", "Loading …")}
                </p>
              }
            >
              <MailConversation
                key={envelopeKey(selectedRow.messages[0])}
                row={selectedRow}
                selected={selected}
                onBack={ctx.phone ? () => open(null) : undefined}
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
              onBack={ctx.phone ? () => open(null) : undefined}
              onReply={reply}
              onLink={onLink}
              onClosed={() => selectedRow && closeRow(selectedRow)}
              onSnooze={org ? (messages) => setSnoozing(messages) : undefined}
              onEdit={draftish(selected) ? () => editDraftOf(selected) : undefined}
            />
          ) : place.uid ? (
            <p className="muted mail-reader-loading" role="status">
              {t("Wird geladen …", "Loading …")}
            </p>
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
          onLeaves={() => closeRow(rowMenu.row)}
          onSnooze={org ? (messages) => setSnoozing(messages) : undefined}
        />
      )}
      {compose && <MailCompose key={compose.key} initial={compose} onClose={() => setCompose(null)} onSend={onSend} onSchedule={org ? (draft, message, account) => setSendLater({ draft, message, account }) : undefined} />}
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
                if (row) closeRow(row);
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


