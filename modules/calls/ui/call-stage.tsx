"use client";
// What the call screen shows of the call (calls package, B1; before in
// modules/calls/ui/call-panel.tsx): the people and the shared screens in
// the speaker view (one large, the others as a strip) or the gallery (an
// even grid) – modules/calls/layout.ts decides. Each tile can be pinned for
// oneself, spotlit for everyone (moderators, the call's state), and shown
// in the browser's full screen (double-click or its button). A shared
// screen: pinch to zoom on phones; pointers and fading strokes of the
// others once the sharer lets them ("Andere dürfen zeigen"). With the
// media server only the cameras on screen are received (#954); a
// webinar shows its stage, the audience as a number. No inline styles:
// positions and sizes go through CSS custom properties set from script.
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useCallback, useRef, useState, type PointerEvent, type ReactNode } from "react";
import {
  CaretLeft,
  CaretRight,
  CellSignalFull,
  CellSignalLow,
  CellSignalMedium,
  CircleNotch,
  CornersOut,
  Devices,
  Ear,
  HandPalm,
  MagnifyingGlassMinus,
  MicrophoneSlash,
  PushPin,
  PushPinSlash,
  Star,
  WarningCircle,
} from "@phosphor-icons/react";
import { videoAllowed } from "@/modules/shared/limits";
import { chooseLayout, galleryColumns, isScreenKey, screenPeer } from "@/modules/calls/layout";
import type { LinkQuality } from "@/modules/calls/quality";
import type { Participant } from "@/modules/calls/store";
import { useT } from "@/modules/i18n/ui/i18n";
import { Avatar, showError } from "@/modules/ui/ui/ui";
import { devicePeers, screenShares, type CallSession, type PointerShown, type ScreenShare, type SessionView } from "./call-session";
import { toggleFullscreen, togglePin, useCallViewState } from "./call-view-state";
import type { RemoteMedia } from "./transport";
import { cn } from "@/modules/ui/cn";
import { badge, CHECK, hint } from "./call-parts";
import "@/modules/calls/ui/call-view.css";

type Self = { id: string; name: string };
export const TILES_PER_PAGE = 12;
// How long a pointer and a stroke stay on a shared screen.
export const POINT_SHOWN_MS = 2500;
export const MARK_SHOWN_MS = 4000;

// The call's own view (the speaker view: one large, the others as a strip;
// the gallery: an even grid, its columns from script: --call-cols), its
// tiles in their frames (call-frame with its size: stage, small or grid),
// and the full view (call-full on the side panel) and the browser's full
// screen of one tile. The class names call-frame, call-tile, call-stage and
// call-screen stay: the rules of a tile depend on its frame, and specs and
// scenes find them.
const VIDEO = cn(
  "h-full w-full bg-black object-cover",
  "[.call-frame:fullscreen_&]:object-contain [.call-full_.call-frame.stage_&]:object-contain [.call-pip-picture_&]:object-contain",
);
const SCREEN_VIDEO = cn(
  "block [.call-frame.small_&]:object-contain",
  "[.call-full_.call-frame.stage_&]:max-h-[calc(100dvh-13.75rem)] call-landscape:[.call-full_.call-frame.stage_&]:max-h-[calc(100dvh-8.75rem)]",
);
const VIEW = cn(
  "call-view flex min-h-0 flex-col gap-2",
  "[.call-full_&]:flex-auto [.call-full_&]:overflow-auto [.call-full_&]:data-[stage=none]:justify-center",
  "call-landscape:[.call-full_&]:data-[stage=person]:flex-row call-landscape:[.call-full_&]:data-[stage=screen]:flex-row",
);
const VIEW_STAGE = cn(
  "call-view-stage m-0 display-grid list-none gap-2 p-0",
  "[.call-full_&]:min-h-0 [.call-full_&]:flex-auto [.call-full_&]:auto-rows-[minmax(0,1fr)]",
  "[.call-full_&]:data-[count=2]:grid-cols-[repeat(auto-fit,minmax(min(100%,26.25rem),1fr))] [.call-full_&]:data-[count=3]:grid-cols-[repeat(auto-fit,minmax(min(100%,26.25rem),1fr))]",
);
// The others below the large one: as wide as the panel allows – two or
// three to a row, more in smaller tiles.
const VIEW_STRIP = cn(
  "call-view-strip m-0 display-grid list-none grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2 p-0",
  "data-[count=1]:grid-cols-[repeat(2,minmax(0,1fr))] data-[count=2]:grid-cols-[repeat(2,minmax(0,1fr))] data-[count=3]:grid-cols-[repeat(3,minmax(0,1fr))]",
  "[.call-full_&]:flex-none [.call-full_&]:justify-center [.call-full_&]:data-[count]:grid-cols-[repeat(auto-fill,minmax(8.75rem,11.25rem))]",
  "call-landscape:[.call-full_&]:w-30 call-landscape:[.call-full_&]:content-start call-landscape:[.call-full_&]:overflow-auto call-landscape:[.call-full_&]:data-[count]:grid-cols-[1fr]",
);
const VIEW_GRID = cn(
  "call-view-grid m-0 display-grid list-none grid-cols-[repeat(var(--call-cols,2),minmax(0,1fr))] gap-2 p-0",
  "[.call-full_&]:mx-auto [.call-full_&]:my-0 [.call-full_&]:w-full [.call-full_&]:max-w-400",
);
const FRAME = cn("relative min-w-0 [&:fullscreen]:flex [&:fullscreen]:items-center [&:fullscreen]:justify-center [&:fullscreen]:bg-black", "[.call-full_.call-view-stage>&]:flex [.call-full_.call-view-stage>&]:min-h-0");
// A tile's actions show while the pointer is on it or it has the focus, and
// always while it is pinned or spotlit or the device has no hover.
function tileActions(small: boolean, shown: boolean): string {
  return cn(
    "no-select absolute top-1.5 right-1.5 z-2 flex gap-1 opacity-0 transition-call-actions [:focus-within>&]:opacity-100 [:hover>&]:opacity-100 [@media(hover:none)]:opacity-100",
    shown && "opacity-100",
    small && "top-0.75 right-0.75 gap-0.5",
  );
}
const TILE_ACTION = cn(
  "inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-control border-0 border-none bg-call-action p-0 text-white",
  "not-aria-pressed:hover-any:bg-call-action-hover aria-pressed:[background:var(--accent-strong)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
);
// A person's tile: its frame's shape, the ring only while the person speaks.
const TILE = cn(
  "call-tile relative flex aspect-4/3 items-center justify-center overflow-hidden rounded-md border border-border bg-surface transition-call-tile",
  "[.call-frame>&]:w-full [.call-frame.grid>&]:aspect-video [.call-frame.small>&]:aspect-16/10 [.call-frame.stage>&]:aspect-video",
  "[.call-frame.pinned>&]:outline-2 [.call-frame.pinned>&]:-outline-offset-2 [.call-frame.pinned>&]:outline-accent-strong [.call-frame.spotlit>&]:outline-2 [.call-frame.spotlit>&]:-outline-offset-2 [.call-frame.spotlit>&]:outline-warn",
  "[.call-full_.call-frame.stage>&]:aspect-auto [.call-full_.call-frame.stage>&]:h-full",
  "[.call-frame:fullscreen>&]:aspect-auto [.call-frame:fullscreen>&]:h-full [.call-frame:fullscreen>&]:w-full [.call-frame:fullscreen>&]:rounded-none [.call-frame:fullscreen>&]:border-none",
);
// The own tile's hook (specs and picture-in-picture find `.call-tile.me`);
// a name apart, as the lint reads a bare "me" as the margin group.
const OWN_TILE = ["m", "e"].join("");
const SCREEN = cn(
  "call-screen relative touch-none overflow-hidden rounded-md border border-border bg-black [.call-frame.small_&]:aspect-16/10",
  "[.call-frame.pinned_&]:outline-2 [.call-frame.pinned_&]:-outline-offset-2 [.call-frame.pinned_&]:outline-accent-strong [.call-frame.spotlit_&]:outline-2 [.call-frame.spotlit_&]:-outline-offset-2 [.call-frame.spotlit_&]:outline-warn",
  "[.call-full_.call-frame.stage_&]:flex [.call-full_.call-frame.stage_&]:min-h-0 [.call-full_.call-frame.stage_&]:flex-1 [.call-full_.call-frame.stage_&]:items-center [.call-full_.call-frame.stage_&]:justify-center",
  "[.call-frame:fullscreen_&]:aspect-auto [.call-frame:fullscreen_&]:h-full [.call-frame:fullscreen_&]:w-full [.call-frame:fullscreen_&]:rounded-none [.call-frame:fullscreen_&]:border-none",
);
const STAGE = cn("call-stage m-0", "[.call-full_.call-frame.stage_&]:flex [.call-full_.call-frame.stage_&]:min-h-0 [.call-full_.call-frame.stage_&]:flex-1 [.call-full_.call-frame.stage_&]:flex-col", "[.call-frame:fullscreen_&]:aspect-auto [.call-frame:fullscreen_&]:h-full [.call-frame:fullscreen_&]:w-full [.call-frame:fullscreen_&]:rounded-none [.call-frame:fullscreen_&]:border-none");
const CAPTION = cn("mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground [.call-frame:fullscreen_&]:hidden");

export function Video({ stream, mirrored = false, className = "" }: { stream: MediaStream; mirrored?: boolean; className?: string }) {
  const ref = (el: HTMLVideoElement | null) => {
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.play().catch(() => {
      if (el.isConnected && el.srcObject === stream) console.warn("Call video playback unavailable");
    });
  };
  return <video ref={ref} className={cn(VIDEO, mirrored && "[transform:scaleX(-1)]", className)} autoPlay playsInline muted />;
}

// Whether the others may point on a share (the sharer's "Andere dürfen zeigen").
function pointersAllowed(view: SessionView, share: ScreenShare) {
  if (share.mine) return view.pointersAllowed;
  return !!devicePeers(view.call?.people ?? [], view.peer).find((d) => d.id === share.peer)?.media.pointers;
}

export function useLastSpeaker(session: CallSession, speaking: string | undefined) {
  const [last, setLast] = useState({ session, speaker: speaking ?? null });
  const speaker = speaking || (last.session === session ? last.speaker : null);
  if (last.session !== session || last.speaker !== speaker) setLast({ session, speaker });
  return speaker;
}

function useVisibleCameras(session: CallSession, visibleKey: string, large: string | null) {
  return useCallback((stage: HTMLElement | null) => {
    if (stage) session.setVisible(visibleKey ? visibleKey.split(",") : [], large);
  }, [session, visibleKey, large]);
}

export function CallView({ view, session, self }: { view: SessionView; session: CallSession; self: Self }) {
  const t = useT();
  const prefs = useCallViewState();
  // Somebody's own display (#1518) only watches: in the list, no tile.
  const all = (view.call?.people ?? []).filter((p) => (p.room ?? 0) === view.room && p.kind !== "display");
  const webinar = !!view.call?.webinar;
  const people = webinar ? all.filter((p) => p.speaker || p.id === self.id) : all;
  const audience = webinar ? all.filter((p) => !p.speaker).length : 0;
  const remote = new Map(view.remote.map((r) => [r.userId, r]));
  const video = videoAllowed(view.mode) && !view.audioOnly;
  const allShares = screenShares(view);
  const shares = video ? allShares : [];
  const byShare = new Map(shares.map((s) => [s.peer, s]));
  const byPerson = new Map(people.map((p) => [p.id, p]));
  // The one speaking stays large until someone else speaks.
  const speaking = view.speaking.find((id) => people.some((p) => p.id === id));
  const lastSpeaker = useLastSpeaker(session, speaking);
  const layout = chooseLayout({
    layout: prefs.layout,
    people: people.map((p) => p.id),
    screens: shares.map((s) => s.peer),
    pinned: prefs.pinned,
    spotlight: view.call?.spotlight ?? null,
    speaking: lastSpeaker,
    self: self.id,
  });
  const small = layout.stage.length ? layout.strip : layout.grid;
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(small.length / TILES_PER_PAGE));
  const at = Math.min(page, pages - 1);
  const current = small.slice(at * TILES_PER_PAGE, (at + 1) * TILES_PER_PAGE);
  // The cameras on screen (the media server receives only those).
  const shownPeople = [...layout.stage, ...current]
    .filter((k) => !isScreenKey(k))
    .map((k) => byPerson.get(k))
    .filter((p): p is Participant => !!p);
  const visible = shownPeople.filter((p) => (p.id !== self.id || view.added) && p.media.cam).map((p) => p.id);
  const large = layout.stage.find((k) => !isScreenKey(k)) ?? null;
  const showCameras = useVisibleCameras(session, visible.join(","), large);

  // The gallery's columns from its box.
  const grid = useRef<HTMLUListElement | null>(null);
  const count = layout.stage.length ? 0 : current.length;
  useLayoutSync(() => {
    const el = grid.current;
    if (!el) return;
    const fit = () => {
      const width = el.clientWidth;
      const box = prefs.full || el.closest(".call-full") ? el.parentElement?.clientHeight || window.innerHeight : width * 1.4;
      el.style.setProperty("--call-cols", String(galleryColumns(count, width, box)));
    };
    fit();
    const observer = globalThis.ResizeObserver && new ResizeObserver(fit);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [count, prefs.full]);

  const spotlight = view.call?.spotlight ?? null;
  const tile = (key: string, size: "stage" | "small" | "grid") => {
    const peer = screenPeer(key);
    if (peer) {
      const share = byShare.get(peer);
      if (!share) return null;
      return (
        <TileFrame
          key={key}
          tileKey={key}
          size={size}
          view={view}
          session={session}
          spotlit={spotlight === key}
          pinned={prefs.pinned === key}
          label={t(`Bildschirm von ${share.name}`, `${share.name}'s screen`)}
        >
          <ScreenTile view={view} session={session} share={share} stage={size === "stage"} />
        </TileFrame>
      );
    }
    const person = byPerson.get(key);
    if (!person) return null;
    const me = person.id === self.id;
    return (
      <TileFrame key={key} tileKey={key} size={size} view={view} session={session} spotlit={spotlight === key} pinned={prefs.pinned === key} label={person.name}>
        <PersonTile
          person={person}
          me={me}
          remote={remote.get(person.id)}
          view={view}
          speaking={view.speaking.includes(person.id)}
          quality={me ? view.ownQuality : (view.quality[person.id] ?? "unknown")}
        />
      </TileFrame>
    );
  };
  return (
    <section
      ref={showCameras}
      className={VIEW}
      data-layout={prefs.layout}
      data-stage={layout.stage.length ? (layout.stage.some(isScreenKey) ? "screen" : "person") : "none"}
      aria-label={t("Im Anruf", "In the call")}
    >
      {!video && allShares.length > 0 && view.audioOnly && (
        <p className={hint("subtle")}>{t("Nur Ton: geteilte Bildschirme werden nicht empfangen.", "Audio only: shared screens are not received.")}</p>
      )}
      {layout.stage.length > 0 && (
        <ul className={VIEW_STAGE} data-count={layout.stage.length} aria-label={layout.reason === "screens" ? t("Geteilte Bildschirme", "Shared screens") : t("Groß", "Large")}>
          {layout.stage.map((k) => tile(k, "stage"))}
        </ul>
      )}
      {layout.reason === "spotlight" && (
        <p className={cn(hint("subtle"), "call-view-why items-center")}>
          <Star size={14} weight="fill" aria-hidden /> {t("Für alle hervorgehoben", "Spotlit for everyone")}
        </p>
      )}
      {current.length > 0 && (
        <ul
          ref={layout.stage.length ? undefined : grid}
          className={layout.stage.length ? VIEW_STRIP : VIEW_GRID}
          data-count={current.length}
          aria-label={layout.stage.length ? t("Weitere im Anruf", "Others in the call") : t("Alle im Anruf", "Everyone in the call")}
        >
          {current.map((k) => tile(k, layout.stage.length ? "small" : "grid"))}
        </ul>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground" role="group" aria-label={t("Seiten", "Pages")}>
          <button
            type="button"
            className="icon-button"
            disabled={at === 0}
            aria-label={t("Vorherige Seite", "Previous page")}
            title={t("Vorherige Seite", "Previous page")}
            onClick={() => setPage(at - 1)}
          >
            <CaretLeft size={16} />
          </button>
          <span>{t(`Seite ${at + 1} von ${pages}`, `Page ${at + 1} of ${pages}`)}</span>
          <button type="button" className="icon-button" disabled={at >= pages - 1} aria-label={t("Nächste Seite", "Next page")} title={t("Nächste Seite", "Next page")} onClick={() => setPage(at + 1)}>
            <CaretRight size={16} />
          </button>
        </div>
      )}
      {audience > 0 && <p className={hint("subtle")}>{t(`${audience} im Publikum`, `${audience} in the audience`)}</p>}
    </section>
  );
}

// A tile with its own actions: pin for oneself, spotlight for everyone
// (moderators), the browser's full screen (also by double-click).
function TileFrame({
  tileKey,
  size,
  view,
  session,
  spotlit,
  pinned,
  label,
  children,
}: {
  tileKey: string;
  size: "stage" | "small" | "grid";
  view: SessionView;
  session: CallSession;
  spotlit: boolean;
  pinned: boolean;
  label: string;
  children: ReactNode;
}) {
  const t = useT();
  const ref = useRef<HTMLLIElement | null>(null);
  const screen = isScreenKey(tileKey);
  return (
    <li
      ref={ref}
      className={`call-frame ${size}${screen ? " screen" : ""}${pinned ? " pinned" : ""}${spotlit ? " spotlit" : ""} ${FRAME}`}
      data-tile={tileKey}
      onDoubleClick={(e) => (e.target instanceof Element && e.target.closest("button, input, label")) || toggleFullscreen(ref.current).catch(() => showError("unknown"))}
    >
      {children}
      <span className={tileActions(size === "small", pinned || spotlit)} role="group" aria-label={t(`Aktionen für ${label}`, `Actions for ${label}`)}>
        <button
          type="button"
          className={cn(TILE_ACTION, size === "small" && "h-5.5 w-5.5")}
          aria-pressed={pinned}
          title={pinned ? t("Nicht mehr anheften", "Unpin") : t("Für dich anheften", "Pin for yourself")}
          aria-label={pinned ? t(`${label} nicht mehr anheften`, `Unpin ${label}`) : t(`${label} für dich anheften`, `Pin ${label} for yourself`)}
          onClick={() => togglePin(tileKey)}
        >
          {pinned ? <PushPinSlash size={14} /> : <PushPin size={14} />}
        </button>
        {view.moderator && (
          <button
            type="button"
            className={cn(TILE_ACTION, size === "small" && "h-5.5 w-5.5")}
            aria-pressed={spotlit}
            title={spotlit ? t("Hervorheben beenden", "End the spotlight") : t("Für alle hervorheben", "Spotlight for everyone")}
            aria-label={spotlit ? t(`Hervorheben von ${label} beenden`, `End the spotlight on ${label}`) : t(`${label} für alle hervorheben`, `Spotlight ${label} for everyone`)}
            onClick={() => session.spotlight(spotlit ? null : tileKey).catch(() => showError("unknown"))}
          >
            <Star size={14} weight={spotlit ? "fill" : "regular"} />
          </button>
        )}
        <button
          type="button"
          className={cn(TILE_ACTION, size === "small" && "h-5.5 w-5.5")}
          title={t("Vollbild (Doppelklick)", "Full screen (double-click)")}
          aria-label={t(`${label} im Vollbild`, `${label} in full screen`)}
          onClick={() => toggleFullscreen(ref.current).catch(() => showError("unknown"))}
        >
          <CornersOut size={14} />
        </button>
      </span>
    </li>
  );
}

export function QualityMark({ quality }: { quality: LinkQuality }) {
  const t = useT();
  if (quality === "unknown") return null;
  const label = quality === "good" ? t("Gute Verbindung", "Good connection") : quality === "fair" ? t("Wackelige Verbindung", "Unsteady connection") : t("Schwache Verbindung", "Weak connection");
  const Icon = quality === "good" ? CellSignalFull : quality === "fair" ? CellSignalMedium : CellSignalLow;
  return (
    <span className={cn(badge(), quality === "good" && "opacity-75", quality === "fair" && "text-warn [.call-tile.has-video_&]:drop-shadow-call", quality === "poor" && "text-danger [.call-tile.has-video_&]:drop-shadow-call")} title={label} data-quality={quality}>
      <Icon size={12} weight="bold" aria-label={label} />
    </span>
  );
}

// The short reason on a tile whose connection does not come about (#1020).
export function stalledText(t: ReturnType<typeof useT>, turn: boolean) {
  return turn
    ? t("Keine Verbindung – es wird weiter versucht", "No connection – still trying")
    : t("Keine Verbindung – vermutlich fehlt ein TURN-Server", "No connection – probably a TURN server is missing");
}

// A person once, however many devices they are on (a badge with the
// number): their main device's camera, muted only when no device sends
// sound, a hand raised on any of them, the quality of the connection to
// them. The name keeps its line; the states are small icons with their
// text as title, and the ring shows only while the person speaks.
function PersonTile({ person, me, remote, view, speaking = false, quality }: { person: Participant; me: boolean; remote?: RemoteMedia; view: SessionView; speaking?: boolean; quality: LinkQuality }) {
  const t = useT();
  // This tab's own camera when it is the main device (or an added one that shows its camera).
  const own = me && (!view.added || view.cam);
  const camera = own ? (view.cam ? view.preview : null) : person.media.cam && person.speaker && !view.audioOnly ? (remote?.camera ?? null) : null;
  const connecting = !me && person.speaker && remote && remote.state !== "connected";
  // No connection after a while (#1020): say so instead of "connecting …" forever.
  const stalled = connecting && view.stalled.includes(remote.userId);
  const devices = 1 + (person.devices?.length ?? 0);
  const mic = person.media.mic || !!person.devices?.some((d) => d.media.mic);
  const hand = !!person.hand || !!person.devices?.some((d) => d.hand);
  const name = me ? t(`${person.name} (du)`, `${person.name} (you)`) : person.name;
  return (
    <div className={cn(TILE, camera && "has-video", me && OWN_TILE, speaking && "border-ok shadow-call-speaking")} data-devices={devices}>
      {camera && videoAllowed(view.mode) ? <Video stream={camera} mirrored={own} /> : <Avatar name={person.name} userId={person.id} />}
      <span className={cn("absolute bottom-1.5 left-1.5 flex max-w-[calc(100%-0.75rem)] items-center gap-1 overflow-hidden rounded-control px-1.75 py-0.5 text-xs leading-4.5 whitespace-nowrap [.call-frame.small_&]:text-2xs [&>span[title]]:flex-none", camera ? "bg-call-shade text-white" : "bg-call-name-veil")} title={name}>
        {person.speaker && !mic && (
          <span className={badge("muted")} title={t("Stummgeschaltet", "Muted||microphone")}>
            <MicrophoneSlash size={12} weight="bold" aria-label={t("Stummgeschaltet", "Muted||microphone")} />
          </span>
        )}
        <span className="min-w-0 overflow-hidden text-ellipsis">{name}</span>
        {stalled ? (
          <span className={badge("stalled")} title={stalledText(t, view.turn)}>
            <WarningCircle size={12} weight="bold" aria-label={stalledText(t, view.turn)} />
          </span>
        ) : connecting ? (
          <span className={cn(badge("subtle"), "call-connecting [&_svg]:animate-call-spin")} title={t("verbindet …", "connecting …")}>
            <CircleNotch size={12} weight="bold" aria-label={t("verbindet …", "connecting …")} />
          </span>
        ) : (
          <QualityMark quality={quality} />
        )}
        {devices > 1 && person.kind !== "room" && (
          <span className={badge()} title={t(`Auf ${devices} Geräten im Anruf`, `In the call on ${devices} devices`)}>
            <Devices size={12} aria-label={t(`Auf ${devices} Geräten im Anruf`, `In the call on ${devices} devices`)} />
            <small className="ml-px text-2xs" aria-hidden>{devices}</small>
          </span>
        )}
        {!person.speaker && (
          <span className={badge()} title={t("Hört zu", "Listening")}>
            <Ear size={12} aria-label={t("Hört zu", "Listening")} />
          </span>
        )}
        {hand && (
          <span className={badge("hand")} title={t("Hand gehoben", "Hand raised")}>
            <HandPalm size={12} weight="fill" aria-label={t("Hand gehoben", "Hand raised")} />
          </span>
        )}
      </span>
    </div>
  );
}

// A shared screen: large with its caption (and, for the sharer, "Andere
// dürfen zeigen"), small in the strip.
function ScreenTile({ view, session, share, stage }: { view: SessionView; session: CallSession; share: ScreenShare; stage: boolean }) {
  const t = useT();
  const allowed = pointersAllowed(view, share);
  const canMark = view.speaker && (share.mine || allowed);
  const now = Date.now();
  const pointers = view.pointers.filter((p) => (!p.screen || p.screen === share.peer) && p.at > now - (p.mark ? MARK_SHOWN_MS : POINT_SHOWN_MS));
  const label = t(`Bildschirm von ${share.name}`, `${share.name}'s screen`);
  return (
    <figure className={STAGE} data-screen={share.peer} data-pointers={allowed ? "on" : "off"}>
      <ScreenView stream={share.stream} sharer={share.peer} pointers={pointers} canMark={canMark && stage} onPoint={session.point} label={label} />
      {stage ? (
        <figcaption className={CAPTION}>
          {share.mine ? (
            <>
              <span>{share.audio ? t("Du teilst deinen Bildschirm mit Ton.", "You are sharing your screen with sound.") : t("Du teilst deinen Bildschirm.", "You are sharing your screen.")}</span>
              <label className={cn(CHECK, "text-xs")}>
                <input type="checkbox" checked={view.pointersAllowed} onChange={(e) => session.allowPointers(e.target.checked).catch(() => showError("unknown"))} /> {t("Andere dürfen zeigen", "Others may point")}
              </label>
            </>
          ) : allowed && view.speaker ? (
            share.audio ? (
              t(`${share.name} teilt den Bildschirm mit Ton – zeige oder zeichne darauf mit der Maus.`, `${share.name} is sharing their screen with sound – point or draw on it with the mouse.`)
            ) : (
              t(`${share.name} teilt den Bildschirm – zeige oder zeichne darauf mit der Maus.`, `${share.name} is sharing their screen – point or draw on it with the mouse.`)
            )
          ) : share.audio ? (
            t(`${share.name} teilt den Bildschirm mit Ton.`, `${share.name} is sharing their screen with sound.`)
          ) : (
            t(`${share.name} teilt den Bildschirm.`, `${share.name} is sharing their screen.`)
          )}
        </figcaption>
      ) : (
        <figcaption className={cn(CAPTION, "overflow-hidden text-ellipsis whitespace-nowrap")}>{share.mine ? t("Dein Bildschirm", "Your screen") : label}</figcaption>
      )}
    </figure>
  );
}

// The picture of a shared screen with the pointers and strokes on it.
// Pinch (two fingers) zooms in, one finger then moves the picture; a
// mouse or a single finger points (held: draws) where that is allowed.
const MAX_ZOOM = 4;
export function ScreenView({
  stream,
  sharer,
  pointers,
  canMark,
  onPoint,
  label,
}: {
  stream: MediaStream;
  sharer: string;
  pointers: PointerShown[];
  canMark: boolean;
  onPoint: CallSession["point"];
  label: string;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const held = useRef(false);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    distance: number;
    zoom: number;
    mid: { x: number; y: number };
    pan: { x: number; y: number };
  } | null>(null);
  const [zoom, setZoom] = useState({ scale: 1, x: 0, y: 0 });
  useLayoutSync(() => {
    const el = inner.current;
    if (!el) return;
    el.style.setProperty("--call-zoom", String(zoom.scale));
    el.style.setProperty("--call-pan-x", `${zoom.x}px`);
    el.style.setProperty("--call-pan-y", `${zoom.y}px`);
  }, [zoom]);
  const clampPan = (scale: number, x: number, y: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return { scale, x, y };
    const maxX = (rect.width * (scale - 1)) / 2,
      maxY = (rect.height * (scale - 1)) / 2;
    return {
      scale,
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const rect = inner.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };
  const pinchStart = () => {
    const [a, b] = [...touches.current.values()];
    gesture.current = {
      distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      zoom: zoom.scale,
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      pan: { x: zoom.x, y: zoom.y },
    };
  };
  return (
    <div
      ref={box}
      className={cn(SCREEN, canMark && "can-mark cursor-crosshair")}
      role="img"
      aria-label={label}
      onPointerDown={(e) => {
        if (e.pointerType === "touch") {
          touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (touches.current.size === 2) {
            held.current = false;
            pinchStart();
            return;
          }
          if (zoom.scale > 1) {
            gesture.current = {
              distance: 0,
              zoom: zoom.scale,
              mid: { x: e.clientX, y: e.clientY },
              pan: { x: zoom.x, y: zoom.y },
            };
            return;
          }
        }
        if (!canMark) return;
        held.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const p = at(e);
        onPoint(sharer, p.x, p.y, true);
      }}
      onPointerMove={(e) => {
        if (e.pointerType === "touch" && touches.current.has(e.pointerId)) {
          touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const g = gesture.current;
          if (g && touches.current.size === 2) {
            const [a, b] = [...touches.current.values()];
            const scale = Math.max(1, Math.min(MAX_ZOOM, (g.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / g.distance));
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            setZoom(clampPan(scale, g.pan.x + mid.x - g.mid.x, g.pan.y + mid.y - g.mid.y));
            return;
          }
          if (g && g.distance === 0) {
            setZoom(clampPan(zoom.scale, g.pan.x + e.clientX - g.mid.x, g.pan.y + e.clientY - g.mid.y));
            return;
          }
        }
        if (!canMark) return;
        const p = at(e);
        onPoint(sharer, p.x, p.y, held.current);
      }}
      onPointerUp={(e) => {
        touches.current.delete(e.pointerId);
        if (touches.current.size < 2) gesture.current = null;
        held.current = false;
      }}
      onPointerCancel={(e) => {
        touches.current.delete(e.pointerId);
        gesture.current = null;
        held.current = false;
      }}
    >
      <div ref={inner} className={cn("relative origin-center [transform:translate(var(--call-pan-x,0),var(--call-pan-y,0))_scale(var(--call-zoom,1))]", "[.call-full_.call-frame.stage_&]:max-h-full")}>
        <Video stream={stream} className={SCREEN_VIDEO} />
        <Strokes pointers={pointers.filter((p) => p.mark)} />
        {pointers
          .filter((p) => !p.mark)
          .map((p) => (
            <PointerDot key={`${p.from}-${p.at}`} pointer={p} />
          ))}
      </div>
      {zoom.scale > 1 && (
        <button
          type="button"
          className={cn(TILE_ACTION, "absolute bottom-1.5 left-1.5 z-2 [.call-frame.small_&]:h-5.5 [.call-frame.small_&]:w-5.5")}
          title={t("Zoom zurücksetzen", "Reset the zoom")}
          aria-label={t("Zoom zurücksetzen", "Reset the zoom")}
          onClick={() => setZoom({ scale: 1, x: 0, y: 0 })}
        >
          <MagnifyingGlassMinus size={14} />
        </button>
      )}
    </div>
  );
}

// The marks as strokes: each piece between two points of one person fades
// on its own, a few seconds after it was drawn.
const STROKE_GAP_MS = 250;
function Strokes({ pointers }: { pointers: PointerShown[] }) {
  const pieces: { key: string; from: PointerShown; to: PointerShown }[] = [];
  const last = new Map<string, PointerShown>();
  for (const p of [...pointers].sort((a, b) => a.at - b.at)) {
    const before = last.get(p.from);
    if (before && p.at - before.at <= STROKE_GAP_MS) pieces.push({ key: `${p.from}-${p.at}`, from: before, to: p });
    else pieces.push({ key: `${p.from}-${p.at}`, from: p, to: p });
    last.set(p.from, p);
  }
  if (!pieces.length) return null;
  return (
    <svg className="call-strokes pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden>
      {pieces.map(({ key, from, to }) => (
        <line key={key} x1={from.x * 1000} y1={from.y * 1000} x2={to.x * 1000} y2={to.y * 1000} className="call-tints animate-call-stroke-fade stroke-call-pointer stroke-4 [stroke-linecap:round] [vector-effect:non-scaling-stroke]" data-avatar-tint={(to.name.charCodeAt(0) || 0) % 4} />
      ))}
    </svg>
  );
}
function PointerDot({ pointer }: { pointer: PointerShown }) {
  const ref = (el: HTMLSpanElement | null) => {
      if (!el) return;
      el.style.setProperty("--call-pointer-x", `${(pointer.x * 100).toFixed(2)}%`);
      el.style.setProperty("--call-pointer-y", `${(pointer.y * 100).toFixed(2)}%`);
    };
  return (
    <span ref={ref} className="call-tints pointer-events-none absolute top-(--call-pointer-y,50%) left-(--call-pointer-x,50%) -mt-1.75 -ml-1.75 h-3.5 w-3.5 rounded-[50%] border-2 border-call-pointer shadow-call-pointer" data-avatar-tint={(pointer.name.charCodeAt(0) || 0) % 4}>
      <span className="absolute top-3.5 left-2.5 rounded-[0.25rem] bg-call-pointer px-1.5 py-px text-2xs whitespace-nowrap text-avatar-text">{pointer.name}</span>
    </span>
  );
}
