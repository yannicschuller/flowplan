"use client";
// "Gastlink für diesen Anruf" (#974, lib/scheduling/call-guest-link.ts): a
// moderator of a running call on a page, a whiteboard or in the chat makes
// a guest link, copies or shares it, picks a page shared through a share
// link for the guests, revokes it – and lets in (or refuses) who waits.
// Shown only to the call's moderators, with guest links switched on; a
// meeting's call has its meeting's link instead. The waiting room is asked
// for every few seconds while a link exists (nothing is pushed for it).
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Copy, ShareNetwork, UserCirclePlus } from "@phosphor-icons/react";
import type { CallGuestLinkView } from "@/lib/scheduling/call-guest-link";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { CopyButton } from "../confirm-button";
import { useT } from "../i18n";
import { api } from "../ui";
import { showToast } from "../toast";
import { confirmAsk, confirmDanger } from "../confirm-dialog";
import type { SessionView } from "./call-session";
import { WaitingBanner, useMeetingWaiting, useWaitingNotice, type WaitingGuest } from "./waiting-room";

const POLL_LINK_MS = 4000;
const POLL_IDLE_MS = 20_000;

// One shared state per call for both parts (the tools and the waiting room).
type Entry = { link: CallGuestLinkView | null; error: string | null; listeners: Set<() => void>; timer: number | null; users: number };
const entries = new Map<string, Entry>();
const entryOf = (callId: string) => {
  let e = entries.get(callId);
  if (!e) entries.set(callId, (e = { link: null, error: null, listeners: new Set(), timer: null, users: 0 }));
  return e;
};
function publish(callId: string, link: CallGuestLinkView | null, error: string | null = null) {
  const e = entryOf(callId);
  e.link = link;
  e.error = error;
  for (const listener of [...e.listeners]) listener();
}
async function load(callId: string) {
  try {
    publish(callId, await api<CallGuestLinkView>(`/api/calls/guest-link?call=${encodeURIComponent(callId)}`));
  } catch {
    // Not (or no longer) moderating, the call over: nothing to show.
    publish(callId, null);
  }
}
function schedule(callId: string) {
  const e = entryOf(callId);
  if (e.timer !== null) window.clearTimeout(e.timer);
  if (!e.users) return void (e.timer = null);
  e.timer = window.setTimeout(
    () => void load(callId).then(() => schedule(callId)),
    e.link?.url ? POLL_LINK_MS : POLL_IDLE_MS,
  );
}
async function act(callId: string, path: "guest-link" | "guest-admit", body: Record<string, unknown>) {
  try {
    publish(callId, await api<CallGuestLinkView>(`/api/calls/${path}`, { call: callId, ...body }));
    schedule(callId);
    return true;
  } catch (e) {
    publish(callId, entryOf(callId).link, (e as Error).message);
    return false;
  }
}

function useGuestLink(callId: string | null, on: boolean) {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!callId) return () => {};
      const e = entryOf(callId);
      e.listeners.add(listener);
      return () => void e.listeners.delete(listener);
    },
    [callId],
  );
  const link = useSyncExternalStore(subscribe, () => (callId ? entryOf(callId).link : null), () => null);
  const error = useSyncExternalStore(subscribe, () => (callId ? entryOf(callId).error : null), () => null);
  useEffect(() => {
    if (!callId || !on) return;
    const e = entryOf(callId);
    e.users++;
    void load(callId).then(() => schedule(callId));
    return () => {
      e.users--;
      if (!e.users) {
        if (e.timer !== null) window.clearTimeout(e.timer);
        entries.delete(callId);
      }
    };
  }, [callId, on]);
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
  const { link, error } = useGuestLink(callId, offered);
  const [share, setShare] = useState("");
  if (!offered || !callId || !link?.available) return null;
  const url = link.url;
  // Guests let in or in the call: a moderator sends them out here (who
  // waits shows in the banner at the top of the call).
  const inCall = link.guests.filter((g) => g.state === "incall" || g.state === "admitted");
  return (
    <fieldset className="call-tool call-guest-link">
      <legend>
        <UserCirclePlus size={14} aria-hidden /> {t("Gastlink für diesen Anruf", "Guest link for this call")}
      </legend>
      {!url ? (
        <>
          <p className="call-hint subtle">{t("Menschen ohne Konto kommen über den Link in den Warteraum; du lässt sie herein. Gäste hören, sehen und teilen nur den Anruf. Der Link endet mit dem Anruf.", "People without an account get into the waiting room through the link; you let them in. Guests only hear, see and share in the call. The link ends with the call.")}</p>
          <button type="button" className="button compact" onClick={() => void act(callId, "guest-link", { mode: "on" })}>
            {t("Gastlink erstellen", "Create a guest link")}
          </button>
        </>
      ) : (
        <>
          <p className="call-guest-url">{url}</p>
          <div className="call-tool-row">
            <CopyButton className="button compact" icon={<Copy size={14} aria-hidden />} value={url} />
            {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
              <button type="button" className="button compact" onClick={() => void navigator.share({ url }).catch(() => {})}>
                <ShareNetwork size={14} aria-hidden /> {t("Teilen", "Share")}
              </button>
            )}
            <button
              type="button"
              className="button compact"
              onClick={async () => {
                if (!(await confirmDanger(t("Gastlink aufheben? Wer ihn hat, kommt damit nicht mehr herein, und Gäste im Anruf sind nicht mehr dabei.", "Withdraw the guest link? Whoever has it can't get in with it any more, and guests in the call are no longer in."), t("Link aufheben", "Withdraw link")))) return;
                if (await act(callId, "guest-link", { mode: "off" })) showToast({ text: t("Gastlink aufgehoben – Gäste sind nicht mehr dabei.", "Guest link withdrawn – guests are no longer in.") });
              }}
            >
              {t("Link aufheben", "Withdraw link")}
            </button>
          </div>
          <form
            className="call-tool-row"
            onSubmit={(e) => {
              e.preventDefault();
              const token = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(share)?.[1] ?? null;
              void act(callId, "guest-link", { mode: "on", share: token }).then(
                (ok) => ok && showToast({ text: token ? t("Gäste sehen diese geteilte Seite.", "Guests see this shared page.") : t("Gäste sehen keine Seite.", "Guests see no page.") }),
              );
            }}
          >
            <input
              type="text"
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
            <ul className="call-people">
              {inCall.map((g) => (
                <li key={g.id}>
                  <span className="call-hands-name">{g.name}</span>
                  <button
                    type="button"
                    className="button compact"
                    aria-label={`${t("Entfernen", "Remove")}: ${g.name}`}
                    onClick={async () => {
                      if (await confirmAsk(t(`${g.name} entfernen? Über den Gastlink geht es dann nur zurück in den Warteraum.`, `Remove ${g.name}? The guest link then only leads back to the waiting room.`), t("Entfernen", "Remove"))) void act(callId, "guest-admit", { guest: g.id, allow: false });
                    }}
                  >
                    {t("Entfernen", "Remove")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {error && (
        <p className="call-hint warn" role="alert">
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
  const { link } = useGuestLink(callId, !!callId);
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
  return <WaitingBanner guests={room.guests} onDecide={room.decide} onAll={room.all} className="call-waiting-banner" />;
}
// The notice when someone starts waiting (mounted with the call screen,
// docked or as the small bar).
export function CallWaitingNotice({ room }: { room: ReturnType<typeof useCallWaitingRoom> }) {
  useWaitingNotice(room.guests, room.on, (id) => room.decide(id, true), room.all);
  return null;
}
