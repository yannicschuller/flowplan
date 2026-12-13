"use client";
// "Gastlink für diesen Anruf" (#974, modules/calls/call-guest-link.ts): a
// moderator of a running call on a page, a whiteboard or in the chat makes
// a guest link, copies or shares it, picks a page shared through a share
// link for the guests, revokes it – and lets in (or refuses) who waits.
// Shown only to the call's moderators, with guest links switched on; a
// meeting's call has its meeting's link instead. The waiting room is asked
// for every few seconds while a link exists (nothing is pushed for it).
import { useCallback, useState, useSyncExternalStore } from "react";
import { Copy, ShareNetwork, UserCirclePlus } from "@phosphor-icons/react";
import type { CallGuestLinkView } from "@/modules/calls/call-guest-link";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { useT } from "@/modules/i18n/ui/i18n";
import { classifyError } from "@/modules/shared/error-kinds";
import { api, errorView, showError } from "@/modules/ui/ui/ui";
import { showToast } from "@/modules/ui/ui/toast";
import { FIELD, hint, ONE_LINE, ROW, TOOL } from "./call-parts";
import type { SessionView } from "./call-session";
import { WaitingBanner, useMeetingWaiting, useWaitingNotice, type WaitingGuest } from "./waiting-room";

const POLL_LINK_MS = 4000;
const POLL_IDLE_MS = 20_000;

// One shared state per call for both parts (the tools and the waiting room).
type Entry = { link: CallGuestLinkView | null; error: string | null; listeners: Set<() => void>; timer: number | null };
const entries = new Map<string, Entry>();
const entryOf = (callId: string) => {
  let e = entries.get(callId);
  if (!e) entries.set(callId, (e = { link: null, error: null, listeners: new Set(), timer: null }));
  return e;
};
function publish(callId: string, link: CallGuestLinkView | null, error: string | null = null) {
  const e = entryOf(callId);
  e.link = link;
  e.error = error;
  const listeners = [...e.listeners];
  for (const listener of listeners) listener();
}
function load(callId: string) {
  const entry = entries.get(callId);
  if (!entry?.listeners.size) return;
  const previous = entry.link;
  api<CallGuestLinkView>(`/api/calls/guest-link?call=${encodeURIComponent(callId)}`)
    .then((link) => {
      if (entry.listeners.size && entry.link === previous) publish(callId, link);
    })
    .catch(() => {
      if (entry.listeners.size && entry.link === previous) publish(callId, null);
    })
    .finally(() => {
      if (entry.listeners.size) schedule(callId);
    })
    .catch(() => console.warn("Guest link refresh unavailable"));
}
function schedule(callId: string) {
  const e = entryOf(callId);
  if (e.timer !== null) window.clearTimeout(e.timer);
  if (!e.listeners.size) {
    e.timer = null;
    return;
  }
  e.timer = window.setTimeout(
    () => load(callId),
    e.link?.url ? POLL_LINK_MS : POLL_IDLE_MS,
  );
}
async function act(callId: string, path: "guest-link" | "guest-admit", body: { mode: "on" | "off"; share?: string | null } | { guest: string; allow: boolean }) {
  const entry = entries.get(callId);
  if (!entry?.listeners.size) return false;
  try {
    const link = await api<CallGuestLinkView>(`/api/calls/${path}`, { call: callId, ...body });
    if (!entry.listeners.size) return false;
    publish(callId, link);
    schedule(callId);
    return true;
  } catch (e) {
    if (entry.listeners.size) publish(callId, entry.link, errorView(classifyError(e).kind).title);
    return false;
  }
}

function useGuestLink(callId: string | null) {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!callId) return () => {};
      const e = entryOf(callId);
      e.listeners.add(listener);
      if (e.listeners.size === 1) load(callId);
      return () => {
        e.listeners.delete(listener);
        if (!e.listeners.size) {
          if (e.timer !== null) window.clearTimeout(e.timer);
          entries.delete(callId);
        }
      };
    },
    [callId],
  );
  const link = useSyncExternalStore(subscribe, () => (callId ? entries.get(callId)?.link ?? null : null), () => null);
  const error = useSyncExternalStore(subscribe, () => (callId ? entries.get(callId)?.error ?? null : null), () => null);
  return { link, error };
}

// Whether this tab may offer the link: moderating a call that is not a
// meeting's, with guest links shown in the workspace.
function useOffered(view: SessionView) {
  const hidden = useHiddenModules();
  return view.moderator && view.context.kind !== "meeting" && moduleShownIn(hidden, "guestlinks") && !!view.call;
}

// The tool: create, copy, share, a page for the guests, revoke.
export function CallGuestLinkTool({ view }: { view: SessionView }) {
  const t = useT();
  const offered = useOffered(view);
  const callId = view.call?.id ?? null;
  const { link, error } = useGuestLink(offered ? callId : null);
  const [share, setShare] = useState("");
  if (!offered || !callId || !link?.available) return null;
  const url = link.url;
  // Guests let in or in the call: a moderator sends them out here (who
  // waits shows in the banner at the top of the call).
  const inCall = link.guests.filter((g) => g.state === "incall" || g.state === "admitted");
  const copy = () => {
    if (!url || !navigator.clipboard) return showError("unknown");
    navigator.clipboard.writeText(url)
      .then(() => showToast({ text: t("Link kopiert.", "Link copied.") }))
      .catch(() => showError("unknown"));
  };
  return (
    <fieldset className={TOOL}>
      <legend>
        <UserCirclePlus size={14} aria-hidden /> {t("Gastlink für diesen Anruf", "Guest link for this call")}
      </legend>
      {!url ? (
        <>
          <p className={hint("subtle")}>{t("Menschen ohne Konto kommen über den Link in den Warteraum; du lässt sie herein. Gäste hören, sehen und teilen nur den Anruf. Der Link endet mit dem Anruf.", "People without an account get into the waiting room through the link; you let them in. Guests only hear, see and share in the call. The link ends with the call.")}</p>
          <button type="button" className="button compact" onClick={() => act(callId, "guest-link", { mode: "on" }).catch(() => showError("unknown"))}>
            {t("Gastlink erstellen", "Create a guest link")}
          </button>
        </>
      ) : (
        <>
          <p className="m-0 rounded-md bg-hover px-2 py-1.5 font-code text-xs wrap-anywhere select-all">{url}</p>
          <div className={ROW}>
            <button type="button" className="button compact" onClick={copy}>
              <Copy size={14} aria-hidden /> {t("Kopieren", "Copy")}
            </button>
            {!!globalThis.navigator?.share && (
              <button type="button" className="button compact" onClick={() => navigator.share({ url }).catch((error) => {
                if (error?.name !== "AbortError") showError("unknown");
              })}>
                <ShareNetwork size={14} aria-hidden /> {t("Teilen", "Share")}
              </button>
            )}
            <button type="button" className="button compact" onClick={() => act(callId, "guest-link", { mode: "off" }).then((ok) => ok && showToast({ text: t("Gastlink aufgehoben – Gäste sind nicht mehr dabei.", "Guest link withdrawn – guests are no longer in.") })).catch(() => showError("unknown"))}>
              {t("Link aufheben", "Withdraw link")}
            </button>
          </div>
          <form
            className={ROW}
            onSubmit={(e) => {
              e.preventDefault();
              const token = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(share)?.[1] ?? null;
              act(callId, "guest-link", { mode: "on", share: token }).then(
                (ok) => ok && showToast({ text: token ? t("Gäste sehen diese geteilte Seite.", "Guests see this shared page.") : t("Gäste sehen keine Seite.", "Guests see no page.") }),
              ).catch(() => showError("unknown"));
            }}
          >
            <input
              type="text"
              className={FIELD}
              value={share}
              onChange={(e) => setShare(e.target.value)}
              placeholder={link.share ? t("Eine geteilte Seite ist gewählt", "A shared page is chosen") : t("Freigabelink einer Seite (optional)", "Share link of a page (optional)")}
              aria-label={t("Freigabelink einer Seite für Gäste", "Share link of a page for guests")}
            />
            <button type="submit" className="button compact">
              {t("Für Gäste zeigen", "Show to guests")}
            </button>
          </form>
          {inCall.length > 0 && (
            <ul className="m-0 flex max-h-60 list-none flex-col gap-1 overflow-auto p-0">
              {inCall.map((g) => (
                <li key={g.id} className="flex items-center gap-1.5 text-sm">
                  <span className={ONE_LINE}>{g.name}</span>
                  <button type="button" className="button compact" onClick={() => act(callId, "guest-admit", { guest: g.id, allow: false }).catch(() => showError("unknown"))}>
                    {t("Entfernen", "Remove")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {error && (
        <p className={hint("warn")} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}

// The waiting room of the call this tab moderates – a meeting's (its guest
// link, ./waiting-room.tsx) or the call's own guest link – for the banner
// at the top of the call and the notice (also with the call as the small
// bar). `on`: this tab moderates and guest links are shown.
export function useCallWaitingRoom(view: SessionView | null) {
  const hidden = useHiddenModules();
  const shown = !!view && view.status === "joined" && view.moderator && moduleShownIn(hidden, "guestlinks") && !!view.call;
  const meetingId = shown && view.context.kind === "meeting" ? view.context.id : null;
  const callId = shown && view.context.kind !== "meeting" ? (view.call?.id ?? null) : null;
  const meeting = useMeetingWaiting(meetingId);
  const { link } = useGuestLink(callId);
  const guests: readonly WaitingGuest[] = meetingId ? meeting.guests : (link?.guests ?? NO_GUESTS);
  const decide = useCallback(
    (guestId: string, allow: boolean) => (meetingId ? meeting.decide(guestId, allow) : callId ? act(callId, "guest-admit", { guest: guestId, allow }) : false),
    [meetingId, callId, meeting],
  );
  const all = useCallback(async () => {
    for (const g of guests.filter((x) => x.state === "waiting")) await decide(g.id, true);
  }, [guests, decide]);
  return { on: shown, guests, decide, all };
}
const NO_GUESTS: WaitingGuest[] = [];

// The banner at the top of the call.
export function CallWaitingGuests({ room }: { room: ReturnType<typeof useCallWaitingRoom> }) {
  if (!room.on) return null;
  return <WaitingBanner guests={room.guests} onDecide={room.decide} onAll={room.all} />;
}
// The notice when someone starts waiting (mounted with the call screen,
// docked or as the small bar).
export function CallWaitingNotice({ room }: { room: ReturnType<typeof useCallWaitingRoom> }) {
  useWaitingNotice(room.guests, room.on, (id) => room.decide(id, true), room.all);
  return null;
}
