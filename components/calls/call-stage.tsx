"use client";
// What the call screen shows of the call (calls package, B1; before in
// components/calls/call-panel.tsx): the people and the shared screens in
// the speaker view (one large, the others as a strip) or the gallery (an
// even grid) – lib/calls/layout.ts decides. Each tile can be pinned for
// oneself, spotlit for everyone (moderators, the call's state), and shown
// in the browser's full screen (double-click or its button). A shared
// screen: zoom with two fingers or the tile's buttons, then drag or the
// arrow keys move it (lib/calls/screen-zoom.ts); pointers and fading strokes of the
// others once the sharer lets them ("Andere dürfen zeigen"). With the
// media server only the cameras on screen are received (#954); a
// webinar shows its stage, the audience as a number. No inline styles:
// positions and sizes go through CSS custom properties set from script.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, type SetStateAction } from "react";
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
  MagnifyingGlassPlus,
  MicrophoneSlash,
  PushPin,
  PushPinSlash,
  Star,
  WarningCircle,
} from "@phosphor-icons/react";
import { videoAllowed } from "@/lib/calls/limits";
import { chooseLayout, galleryColumns, isScreenKey, screenPeer } from "@/lib/calls/layout";
import type { LinkQuality } from "@/lib/calls/quality";
import { arrowZoom, clampZoom, MAX_ZOOM, NO_ZOOM, stepZoom, type ScreenZoom } from "@/lib/calls/screen-zoom";
import type { Participant } from "@/lib/calls/store";
import { useT } from "../i18n";
import { Avatar } from "../ui";
import { devicePeers, screenShares, type CallSession, type PointerShown, type ScreenShare, type SessionView } from "./call-session";
import { toggleFullscreen, togglePin, useCallViewState } from "./call-view-state";
import type { RemoteMedia } from "./transport";
import "@/app/call-view.css";

type Self = { id: string; name: string };
export const TILES_PER_PAGE = 12;
// How long a pointer and a stroke stay on a shared screen.
export const POINT_SHOWN_MS = 2500;
export const MARK_SHOWN_MS = 4000;

export function Video({ stream, mirrored = false, className = "", label }: { stream: MediaStream; mirrored?: boolean; className?: string; label?: string }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => {});
  }, [stream]);
  return <video ref={ref} className={`call-video${mirrored ? " mirrored" : ""} ${className}`.trim()} aria-label={label} autoPlay playsInline muted />;
}

// Whether the others may point on a share (the sharer's "Andere dürfen zeigen").
function pointersAllowed(view: SessionView, share: ScreenShare) {
  if (share.mine) return view.pointersAllowed;
  return !!devicePeers(view.call?.people ?? [], view.peer).find((d) => d.id === share.peer)?.media.pointers;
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
  const lastSpeaker = useRef<string | null>(null);
  const speaking = view.speaking.find((id) => people.some((p) => p.id === id));
  if (speaking) lastSpeaker.current = speaking;
  const layout = chooseLayout({
    layout: prefs.layout,
    people: people.map((p) => p.id),
    screens: shares.map((s) => s.peer),
    pinned: prefs.pinned,
    spotlight: view.call?.spotlight ?? null,
    speaking: lastSpeaker.current,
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
  const visibleKey = visible.join(",");
  useEffect(() => {
    session.setVisible(visibleKey ? visibleKey.split(",") : [], large);
  }, [session, visibleKey, large]);

  // The gallery's columns from its box.
  const grid = useRef<HTMLUListElement | null>(null);
  const count = layout.stage.length ? 0 : current.length;
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const fit = () => {
      const width = el.clientWidth;
      const box = el.closest(".call-full") ? el.parentElement?.clientHeight || window.innerHeight : width * 1.4;
      el.style.setProperty("--call-cols", String(galleryColumns(count, width, box)));
    };
    fit();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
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
        <ScreenFrame key={key} tileKey={key} size={size} view={view} session={session} spotlit={spotlight === key} pinned={prefs.pinned === key} share={share} />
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
      className="call-view"
      data-layout={prefs.layout}
      data-stage={layout.stage.length ? (layout.stage.some(isScreenKey) ? "screen" : "person") : "none"}
      aria-label={t("Im Anruf", "In the call")}
    >
      {!video && allShares.length > 0 && view.audioOnly && (
        <p className="call-hint subtle">{t("Nur Ton: geteilte Bildschirme werden nicht empfangen.", "Audio only: shared screens are not received.")}</p>
      )}
      {layout.stage.length > 0 && (
        <ul className="call-view-stage" data-count={layout.stage.length} aria-label={layout.reason === "screens" ? t("Geteilte Bildschirme", "Shared screens") : t("Groß", "Large")}>
          {layout.stage.map((k) => tile(k, "stage"))}
        </ul>
      )}
      {layout.reason === "spotlight" && (
        <p className="call-hint subtle call-view-why">
          <Star size={14} weight="fill" aria-hidden /> {t("Für alle hervorgehoben", "Spotlit for everyone")}
        </p>
      )}
      {current.length > 0 && (
        <ul
          ref={layout.stage.length ? undefined : grid}
          className={layout.stage.length ? "call-view-strip" : `call-view-grid${current.length > 4 ? " many" : ""}`}
          data-count={current.length}
          aria-label={layout.stage.length ? t("Weitere im Anruf", "Others in the call") : t("Alle im Anruf", "Everyone in the call")}
        >
          {current.map((k) => tile(k, layout.stage.length ? "small" : "grid"))}
        </ul>
      )}
      {pages > 1 && (
        <div className="call-pages" role="group" aria-label={t("Seiten", "Pages")}>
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
      {audience > 0 && <p className="call-hint subtle">{t(`${audience} im Publikum`, `${audience} in the audience`)}</p>}
    </section>
  );
}

type FrameProps = {
  tileKey: string;
  size: "stage" | "small" | "grid";
  view: SessionView;
  session: CallSession;
  spotlit: boolean;
  pinned: boolean;
};

// The tile of a shared screen: with the zoom among its actions while it is
// large, and the arrow keys moving the enlarged picture from anywhere in it.
function ScreenFrame({ share, ...frame }: FrameProps & { share: ScreenShare }) {
  const t = useT();
  const stage = frame.size === "stage";
  const box = useRef<HTMLDivElement | null>(null);
  const zoomIn = useRef<HTMLButtonElement | null>(null);
  const [zoom, setZoom] = useState(NO_ZOOM);
  const size = () => box.current?.getBoundingClientRect() ?? { width: 0, height: 0 };
  // At the end of the range a button stays focusable and does nothing.
  const step = (direction: 1 | -1, end: boolean) => (
    <button
      ref={direction > 0 ? zoomIn : undefined}
      type="button"
      className="call-tile-action"
      aria-disabled={end || undefined}
      title={direction > 0 ? t("Vergrößern", "Zoom in") : t("Verkleinern", "Zoom out")}
      aria-label={direction > 0 ? t("Vergrößern", "Zoom in") : t("Verkleinern", "Zoom out")}
      onClick={() => setZoom((z) => stepZoom(z, direction, size()))}
    >
      {direction > 0 ? <MagnifyingGlassPlus size={14} /> : <MagnifyingGlassMinus size={14} />}
    </button>
  );
  return (
    <TileFrame
      {...frame}
      label={t(`Bildschirm von ${share.name}`, `${share.name}'s screen`)}
      actions={
        stage && (
          <>
            {step(1, zoom.scale >= MAX_ZOOM)}
            {step(-1, zoom.scale <= 1)}
          </>
        )
      }
      onKeyDown={(e) => {
        const moved = e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ? null : arrowZoom(zoom, e.key, size());
        if (!moved) return;
        e.preventDefault();
        e.stopPropagation();
        setZoom(moved);
      }}
    >
      <ScreenTile view={frame.view} session={frame.session} share={share} stage={stage} box={box} zoom={zoom} setZoom={setZoom} onReset={() => zoomIn.current?.focus()} />
    </TileFrame>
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
  actions,
  onKeyDown,
  children,
}: FrameProps & {
  label: string;
  // Further actions, before the full screen.
  actions?: ReactNode;
  onKeyDown?: (event: KeyboardEvent<HTMLLIElement>) => void;
  children: ReactNode;
}) {
  const t = useT();
  const ref = useRef<HTMLLIElement | null>(null);
  const screen = isScreenKey(tileKey);
  return (
    <li
      ref={ref}
      className={`call-frame ${size}${screen ? " screen" : ""}${pinned ? " pinned" : ""}${spotlit ? " spotlit" : ""}`}
      data-tile={tileKey}
      onKeyDown={onKeyDown}
      onDoubleClick={(e) => (e.target as Element).closest?.("button, input, label") || void toggleFullscreen(ref.current)}
    >
      {children}
      <span className="call-tile-actions" role="group" aria-label={t(`Aktionen für ${label}`, `Actions for ${label}`)}>
        <button
          type="button"
          className={`call-tile-action${pinned ? " on" : ""}`}
          title={pinned ? t("Nicht mehr anheften", "Unpin") : t("Für dich anheften", "Pin for yourself")}
          aria-label={pinned ? t(`${label} nicht mehr anheften`, `Unpin ${label}`) : t(`${label} für dich anheften`, `Pin ${label} for yourself`)}
          onClick={() => togglePin(tileKey)}
        >
          {pinned ? <PushPinSlash size={14} /> : <PushPin size={14} />}
        </button>
        {view.moderator && (
          <button
            type="button"
            className={`call-tile-action${spotlit ? " on" : ""}`}
            title={spotlit ? t("Hervorheben beenden", "End the spotlight") : t("Für alle hervorheben", "Spotlight for everyone")}
            aria-label={spotlit ? t(`Hervorheben von ${label} beenden`, `End the spotlight on ${label}`) : t(`${label} für alle hervorheben`, `Spotlight ${label} for everyone`)}
            onClick={() => void session.spotlight(spotlit ? null : tileKey)}
          >
            <Star size={14} weight={spotlit ? "fill" : "regular"} />
          </button>
        )}
        {actions}
        <button
          type="button"
          className="call-tile-action"
          title={t("Vollbild (Doppelklick)", "Full screen (double-click)")}
          aria-label={t(`${label} im Vollbild`, `${label} in full screen`)}
          onClick={() => void toggleFullscreen(ref.current)}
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
    <span className={`call-badge call-quality ${quality}`} title={label} data-quality={quality}>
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
  const connecting = !me && person.speaker && (view.mediaLost || (remote && remote.state !== "connected"));
  // No connection after a while (#1020): say so instead of "connecting …" forever.
  const stalled = connecting && !!remote && view.stalled.includes(remote.userId);
  const devices = 1 + (person.devices?.length ?? 0);
  const mic = person.media.mic || !!person.devices?.some((d) => d.media.mic);
  const hand = !!person.hand || !!person.devices?.some((d) => d.hand);
  const name = me ? t(`${person.name} (du)`, `${person.name} (you)`) : person.name;
  return (
    <div className={`call-tile${camera ? " has-video" : ""}${me ? " me" : ""}${speaking ? " speaking" : ""}`} data-devices={devices}>
      {camera && videoAllowed(view.mode) ? <Video stream={camera} mirrored={own} /> : <Avatar name={person.name} userId={person.id} />}
      <span className="call-tile-name" title={name}>
        {person.speaker && !mic && (
          <span className="call-badge muted" title={t("Stummgeschaltet", "Muted||microphone")}>
            <MicrophoneSlash size={12} weight="bold" aria-label={t("Stummgeschaltet", "Muted||microphone")} />
          </span>
        )}
        <span className="call-tile-label">{name}</span>
        {stalled ? (
          <span className="call-badge call-stalled" title={stalledText(t, view.turn)}>
            <WarningCircle size={12} weight="bold" aria-label={stalledText(t, view.turn)} />
          </span>
        ) : connecting ? (
          <span className="call-badge subtle call-connecting" title={t("verbindet …", "connecting …")}>
            <CircleNotch size={12} weight="bold" aria-label={t("verbindet …", "connecting …")} />
          </span>
        ) : (
          <QualityMark quality={quality} />
        )}
        {devices > 1 && person.kind !== "room" && (
          <span className="call-badge call-devices" title={t(`Auf ${devices} Geräten im Anruf`, `In the call on ${devices} devices`)}>
            <Devices size={12} aria-label={t(`Auf ${devices} Geräten im Anruf`, `In the call on ${devices} devices`)} />
            <small aria-hidden>{devices}</small>
          </span>
        )}
        {!person.speaker && (
          <span className="call-badge" title={t("Hört zu", "Listening")}>
            <Ear size={12} aria-label={t("Hört zu", "Listening")} />
          </span>
        )}
        {hand && (
          <span className="call-badge hand" title={t("Hand gehoben", "Hand raised")}>
            <HandPalm size={12} weight="fill" aria-label={t("Hand gehoben", "Hand raised")} />
          </span>
        )}
      </span>
    </div>
  );
}

// A shared screen: large with its caption (and, for the sharer, "Andere
// dürfen zeigen"), small in the strip.
function ScreenTile({ view, session, share, stage, ...zoom }: { view: SessionView; session: CallSession; share: ScreenShare; stage: boolean } & ZoomProps) {
  const t = useT();
  const allowed = pointersAllowed(view, share);
  const canMark = view.speaker && (share.mine || allowed);
  const now = Date.now();
  const pointers = view.pointers.filter((p) => (!p.screen || p.screen === share.peer) && p.at > now - (p.mark ? MARK_SHOWN_MS : POINT_SHOWN_MS));
  const label = t(`Bildschirm von ${share.name}`, `${share.name}'s screen`);
  return (
    <figure className="call-stage" data-screen={share.peer} data-pointers={allowed ? "on" : "off"}>
      <ScreenView stream={share.stream} sharer={share.peer} pointers={pointers} canMark={canMark && stage} onPoint={session.point} label={label} {...zoom} />
      {stage ? (
        <figcaption>
          {share.mine ? (
            <>
              <span>{share.audio ? t("Du teilst deinen Bildschirm mit Ton.", "You are sharing your screen with sound.") : t("Du teilst deinen Bildschirm.", "You are sharing your screen.")}</span>
              <label className="call-check call-pointers-switch">
                <input type="checkbox" checked={view.pointersAllowed} onChange={(e) => void session.allowPointers(e.target.checked)} /> {t("Andere dürfen zeigen", "Others may point")}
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
        <figcaption className="call-frame-name">{share.mine ? t("Dein Bildschirm", "Your screen") : label}</figcaption>
      )}
    </figure>
  );
}

// The picture of a shared screen with the pointers and strokes on it.
// Pinch (two fingers) or the tile's buttons zoom in, one finger then moves
// the picture; a mouse or a single finger points (held: draws) where that is
// allowed, otherwise dragging with the mouse moves the enlarged picture too.
type ZoomProps = {
  box: RefObject<HTMLDivElement | null>;
  zoom: ScreenZoom;
  setZoom: Dispatch<SetStateAction<ScreenZoom>>;
  // Reset with the keyboard: the button is gone, the focus needs a place.
  onReset: () => void;
};
export function ScreenView({
  stream,
  sharer,
  pointers,
  canMark,
  onPoint,
  label,
  box,
  zoom,
  setZoom,
  onReset,
}: ZoomProps & {
  stream: MediaStream;
  sharer: string;
  pointers: PointerShown[];
  canMark: boolean;
  onPoint: CallSession["point"];
  label: string;
}) {
  const t = useT();
  const inner = useRef<HTMLDivElement | null>(null);
  const held = useRef(false);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    distance: number;
    zoom: number;
    mid: { x: number; y: number };
    pan: { x: number; y: number };
  } | null>(null);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    el.style.setProperty("--call-zoom", String(zoom.scale));
    el.style.setProperty("--call-pan-x", `${zoom.x}px`);
    el.style.setProperty("--call-pan-y", `${zoom.y}px`);
  }, [zoom]);
  const clampPan = (scale: number, x: number, y: number) => {
    const rect = box.current?.getBoundingClientRect();
    return rect ? clampZoom({ scale, x, y }, rect) : { scale, x, y };
  };
  // A smaller box (out of full screen): the picture stays in it.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => setZoom((z) => (z.scale > 1 ? clampZoom(z, el.getBoundingClientRect()) : z)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [box, setZoom]);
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
      className={`call-screen${canMark ? " can-mark" : ""}${zoom.scale > 1 ? " zoomed" : ""}`}
      // Enlarged it takes the focus, so the arrow keys move it after a drag.
      role={zoom.scale > 1 ? "group" : undefined}
      aria-label={zoom.scale > 1 ? label : undefined}
      tabIndex={zoom.scale > 1 ? 0 : undefined}
      onPointerDown={(e) => {
        if ((e.target as Element).closest("button")) return;
        const drags = e.pointerType !== "touch" && !canMark && zoom.scale > 1 && e.button === 0;
        if (drags) e.currentTarget.setPointerCapture?.(e.pointerId);
        if (e.pointerType === "touch" || drags) {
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
        if (touches.current.has(e.pointerId)) {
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
      <div ref={inner} className="call-screen-inner">
        <Video stream={stream} className="call-screen-video" label={label} />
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
          className="call-tile-action call-zoom-reset"
          title={t("Zoom zurücksetzen", "Reset the zoom")}
          aria-label={t("Zoom zurücksetzen", "Reset the zoom")}
          onClick={(e) => {
            setZoom(NO_ZOOM);
            if (!e.detail) onReset();
          }}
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
    <svg className="call-strokes" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden>
      {pieces.map(({ key, from, to }) => (
        <line key={key} x1={from.x * 1000} y1={from.y * 1000} x2={to.x * 1000} y2={to.y * 1000} className="call-stroke" data-avatar-tint={(to.name.charCodeAt(0) || 0) % 4} />
      ))}
    </svg>
  );
}
function PointerDot({ pointer }: { pointer: PointerShown }) {
  const ref = useCallback(
    (el: HTMLSpanElement | null) => {
      if (!el) return;
      el.style.setProperty("--call-pointer-x", `${(pointer.x * 100).toFixed(2)}%`);
      el.style.setProperty("--call-pointer-y", `${(pointer.y * 100).toFixed(2)}%`);
    },
    [pointer.x, pointer.y],
  );
  return (
    <span ref={ref} className="call-pointer" aria-hidden data-avatar-tint={(pointer.name.charCodeAt(0) || 0) % 4}>
      <span className="call-pointer-name">{pointer.name}</span>
    </span>
  );
}
