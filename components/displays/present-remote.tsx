"use client";
// The remote of a presentation that runs on a display (#1479): the slide
// the display shows, the next one, the speaker notes and the time, large
// buttons for back and next, a pointer and zoom. The same on a computer
// (over the app, or in a window of its own) and on a phone (/remote/<id>,
// opened with the QR code). Steps and moves go through the person's own
// session; the slides are the display's own models, so the pointer lands
// where it is seen.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Cursor, DeviceMobile, MagnifyingGlassMinus, MagnifyingGlassPlus, Monitor, Stop, Timer } from "@phosphor-icons/react";
import type { RemoteSlide, RemoteState } from "@/lib/displays/present";
import { classifyError } from "@/lib/error-kinds";
import { loadFailure } from "@/lib/load-failure";
import { QR_QUIET_ZONE, qrModules, qrPath } from "@/lib/qr";
import { useT } from "../i18n";
import { LoadState } from "../load-state";
import { useToolbarKeys } from "../toolbar-keys";
import { api, ApiError, Modal, reportError } from "../ui";
import { ALIVE_MS, isEnded } from "./present-alive";
import { Blocks } from "./render-blocks";
import { keepPresentation } from "./show-on-display";
import "@/app/present-remote.css";

type Point = { x: number; y: number };
type Zoom = Point & { scale: number };
const MOVE_MS = 70;
const SCALES = [1, 1.5, 2, 3, 4];
// A step of one's own comes back over the stream: not taken for a new one.
const ECHO_MS = 800;
// What components/toolbar-keys.ts takes.
const BAR_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

// `onClose`: it is over. `onLeave`: back to the app while it goes on.
export function PresentRemote({ id, onClose, onLeave }: { id: string; onClose: () => void; onLeave: () => void }) {
  const t = useT();
  const base = `/api/displays/present/${id}`;
  const [info, setInfo] = useState<RemoteState | null>(null),
    [index, setIndex] = useState(0),
    [ended, setEnded] = useState(false),
    // What the last request said while it failed.
    [failed, setFailed] = useState<unknown>(null),
    [slides, setSlides] = useState<Record<number, RemoteSlide>>({}),
    [pointer, setPointer] = useState<Point | null>(null),
    [zoom, setZoom] = useState<Zoom>({ x: 0.5, y: 0.5, scale: 1 }),
    [stopping, setStopping] = useState(false),
    [phone, setPhone] = useState(false),
    [now, setNow] = useState(0);
  const live = useRef({ index: 0, count: 1, pointer: null as Point | null, zoom, moved: 0, ended: false });
  live.current.count = info?.count ?? 1;
  const finish = useCallback(() => {
    live.current.ended = true;
    keepPresentation(null);
    setEnded(true);
  }, []);

  /* ---------- What runs ---------- */

  const alive = useCallback(async () => {
    if (live.current.ended) return;
    try {
      const next = await api<RemoteState>(`${base}/alive`, {});
      setFailed(null);
      setInfo(next);
      if (Date.now() - live.current.moved > ECHO_MS) {
        live.current.index = next.index;
        setIndex(next.index);
      }
    } catch (e) {
      if (isEnded(e)) finish();
      else setFailed(e);
    }
  }, [base, finish]);
  useEffect(() => {
    void alive();
    const timer = setInterval(() => void alive(), ALIVE_MS);
    const back = () => document.visibilityState === "visible" && void alive();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, [alive]);
  // Another remote, the phone's or the display's, moved on.
  useEffect(() => {
    if (ended) return;
    const source = new EventSource(`${base}/events`);
    source.addEventListener("present", (event) => {
      const moved = JSON.parse((event as MessageEvent<string>).data) as { index: number };
      if (moved.index === live.current.index || Date.now() - live.current.moved < ECHO_MS) return;
      live.current = { ...live.current, index: moved.index, pointer: null, zoom: { x: 0.5, y: 0.5, scale: 1 } };
      setIndex(moved.index);
      setPointer(null);
      setZoom(live.current.zoom);
    });
    // Closed for good: it ended, or this device is signed out.
    source.onerror = () => source.readyState === EventSource.CLOSED && void alive();
    return () => source.close();
  }, [base, ended, alive]);
  // The screen of a phone stays on while it is the remote.
  useEffect(() => {
    if (ended) return;
    const lock = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
    let held: { release(): Promise<void> } | null = null;
    let gone = false;
    const hold = async () => {
      if (!lock || document.visibilityState !== "visible") return;
      try {
        held = await lock.request("screen");
        if (gone) await held.release();
      } catch {}
    };
    void hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", hold);
      void held?.release().catch(() => {});
    };
  }, [ended]);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  /* ---------- Slides ---------- */

  const count = info?.count;
  useEffect(() => {
    if (ended || count === undefined) return;
    let on = true;
    void (async () => {
      for (const i of [index, index + 1])
        if (i < count)
          try {
            const slide = await api<RemoteSlide>(`${base}/slides/${i}`);
            if (!on) return;
            // Only what is around: a long deck stays small.
            setSlides((all) => ({ ...Object.fromEntries(Object.entries(all).filter(([n]) => Math.abs(Number(n) - i) < 4)), [i]: slide }));
          } catch (e) {
            if (on && isEnded(e)) void alive();
          }
    })();
    return () => {
      on = false;
    };
  }, [base, index, count, ended, alive]);

  /* ---------- Moves ---------- */

  // One request at a time, always with the latest: a slow connection skips
  // positions of the pointer, never the last one.
  const sending = useRef<{ busy: boolean; again: boolean }>({ busy: false, again: false });
  const send = useCallback(async () => {
    const s = sending.current;
    if (s.busy) return void (s.again = true);
    s.busy = true;
    try {
      do {
        s.again = false;
        const { index: at, pointer: point, zoom: seen } = live.current;
        const started = Date.now();
        await api(base, { index: at, ...(point ? { pointer: point } : {}), ...(seen.scale > 1 ? { zoom: seen } : {}) });
        setFailed(null);
        await new Promise((done) => setTimeout(done, Math.max(0, MOVE_MS - (Date.now() - started))));
      } while (s.again && !live.current.ended);
    } catch (e) {
      if (isEnded(e)) finish();
      else setFailed(e);
    } finally {
      s.busy = false;
    }
  }, [base, finish]);
  const go = useCallback(
    (to: number) => {
      const next = Math.max(0, Math.min(live.current.count - 1, to));
      if (next === live.current.index || live.current.ended) return;
      live.current = { ...live.current, index: next, pointer: null, zoom: { x: 0.5, y: 0.5, scale: 1 }, moved: Date.now() };
      setIndex(next);
      setPointer(null);
      setZoom(live.current.zoom);
      void send();
    },
    [send],
  );
  const point = useCallback(
    (to: Point | null) => {
      if (live.current.ended || (!to && !live.current.pointer)) return;
      live.current.pointer = to;
      setPointer(to);
      void send();
    },
    [send],
  );
  const zoomTo = (scale: number) => {
    const at = live.current.pointer ?? live.current.zoom;
    live.current.zoom = scale > 1 ? { x: at.x, y: at.y, scale } : { x: 0.5, y: 0.5, scale: 1 };
    setZoom(live.current.zoom);
    void send();
  };
  // While zoomed in, the enlarged part follows the finger or the mouse.
  const follow = (at: Point | null) => {
    if (at && live.current.zoom.scale > 1) {
      live.current.zoom = { ...live.current.zoom, ...at };
      setZoom(live.current.zoom);
    }
    point(at);
  };
  const goRef = useRef(go);
  goRef.current = go;
  // The arrows turn the slides, also after a click on a button of the bar.
  // Who came into the bar with Tab moves between its buttons with Left,
  // Right, Home and End; the other keys turn the slides there as well.
  const bar = useToolbarKeys<HTMLDivElement>();
  const byTab = useRef(false);
  useEffect(() => {
    const press = () => void (byTab.current = false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Tab") byTab.current = true;
      if (byTab.current && BAR_KEYS.has(e.key) && (e.target as HTMLElement | null)?.closest?.("[role=toolbar]")) return;
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("[role=dialog]:not(.present-remote-overlay), [role=alertdialog]")) return;
      const at = live.current.index;
      const step: Record<string, number> = {
        ArrowRight: at + 1,
        ArrowDown: at + 1,
        PageDown: at + 1,
        " ": e.shiftKey ? at - 1 : at + 1,
        ArrowLeft: at - 1,
        ArrowUp: at - 1,
        PageUp: at - 1,
        Home: 0,
        End: live.current.count - 1,
      };
      if (!(e.key in step) || (e.key === " " && (e.target as HTMLElement | null)?.closest?.("button, a"))) return;
      e.preventDefault();
      e.stopPropagation();
      goRef.current(step[e.key]);
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", press, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", press, true);
    };
  }, []);
  const stop = async () => {
    setStopping(true);
    try {
      const r = await fetch(base, { method: "DELETE" });
      if (!r.ok && r.status !== 410) throw new ApiError(t("Beenden hat nicht geklappt. Bitte erneut versuchen.", "Couldn't stop. Try again."), r.status);
      live.current.ended = true;
      onClose();
    } catch (e) {
      reportError(e);
      setStopping(false);
    }
  };

  const back = (
    <button type="button" className="icon-button present-remote-leave" onClick={onLeave} aria-label={t("Zurück zu Flowplan", "Back to Flowplan")} title={t("Zurück zu Flowplan", "Back to Flowplan")}>
      <ArrowLeft size={20} />
    </button>
  );
  if (ended)
    return (
      <div className="present-remote present-remote-ended">
        <p role="status">{t("Die Präsentation auf dem Bildschirm ist beendet. Vielleicht präsentiert dort jetzt jemand anderes.", "The presentation on the display has ended. Maybe somebody else presents there now.")}</p>
        <button type="button" className="button primary" onClick={onClose}>
          {t("Schließen", "Close")}
        </button>
      </div>
    );
  if (!info)
    return (
      <div className="present-remote present-remote-ended">
        {back}
        <LoadState
          error={failed}
          onRetry={() => {
            setFailed(null);
            void alive();
          }}
        >
          <p role="status">{t("Wird geladen …", "Loading …")}</p>
        </LoadState>
      </div>
    );
  const slide = slides[index],
    next = slides[index + 1];
  const elapsed = now ? Math.max(0, Math.floor((now - info.startedAt) / 1000)) : 0;
  const clock = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
  const at = SCALES.findIndex((s) => s >= zoom.scale);
  return (
    <div className="present-remote">
      <header className="present-remote-header">
        {back}
        <h1>{info.title || t("Ohne Titel", "Untitled")}</h1>
        <span className="present-remote-where">
          <Monitor size={16} aria-hidden="true" />
          {info.display}
        </span>
        <span className="presenter-time" role="timer" aria-label={t("Verstrichene Zeit", "Elapsed time")}>
          <Timer size={16} aria-hidden="true" />
          {clock}
        </span>
        <span className="present-remote-actions">
          <button type="button" className="button compact present-remote-phone" onClick={() => setPhone(true)}>
            <DeviceMobile size={16} />
            {t("Mit dem Handy steuern", "Control with a phone")}
          </button>
          <button type="button" className="button danger compact" onClick={() => void stop()} disabled={stopping}>
            <Stop size={16} />
            {t("Beenden", "Stop||presenting")}
          </button>
        </span>
      </header>
      {!!failed && (
        <p className="present-remote-offline" role="status">
          {classifyError(failed).kind === "offline"
            ? t("Keine Verbindung. Der Bildschirm zeigt weiter diese Folie, nach zwei Minuten endet die Präsentation.", "No connection. The display keeps showing this slide; after two minutes the presentation ends.")
            : loadFailure(failed, false, t).advice}
        </p>
      )}
      <section className="present-remote-current" aria-label={t("Aktuelle Folie", "Current slide")}>
        <SlideStage slide={slide} pointer={pointer} zoom={zoom} onPoint={follow} />
      </section>
      {/* Not "disabled" at their ends: the focus would go on to the button
          beside it, and the next Enter would zoom in front of the room. */}
      <div ref={bar} className="present-remote-tools" role="toolbar" aria-label={t("Präsentation steuern", "Control the presentation")}>
        <button type="button" className="button present-remote-back" onClick={() => go(index - 1)} aria-disabled={index === 0 || undefined}>
          <ArrowLeft size={20} />
          {t("Zurück", "Back")}
        </button>
        <span className="present-remote-counter" aria-live="polite">
          {t(`Folie ${index + 1} von ${info.count}`, `Slide ${index + 1} of ${info.count}`)}
        </span>
        <button type="button" className="icon-button" onClick={() => zoom.scale > 1 && zoomTo(SCALES[Math.max(0, at - 1)])} aria-disabled={zoom.scale <= 1 || undefined} aria-label={t("Verkleinern", "Zoom out")} title={t("Verkleinern", "Zoom out")}>
          <MagnifyingGlassMinus size={20} />
        </button>
        <button type="button" className="icon-button" onClick={() => at < SCALES.length - 1 && zoomTo(SCALES[at + 1])} aria-disabled={at >= SCALES.length - 1 || undefined} aria-label={t("Vergrößern", "Zoom in")} title={t("Vergrößern", "Zoom in")}>
          <MagnifyingGlassPlus size={20} />
        </button>
        <button type="button" className="button primary present-remote-forward" onClick={() => go(index + 1)} aria-disabled={index >= info.count - 1 || undefined}>
          {t("Weiter", "Next")}
          <ArrowRight size={20} />
        </button>
      </div>
      <p className="present-remote-hint">
        <Cursor size={14} aria-hidden="true" />
        {t("Zeiger: mit der Maus oder dem Finger über die Folie fahren.", "Pointer: move the mouse or a finger over the slide.")}
      </p>
      <section className="present-remote-next" aria-label={t("Nächste Folie", "Next slide")}>
        <h2>{t("Als Nächstes", "Up next")}</h2>
        {next ? <SlideStage slide={next} /> : <p className="muted">{index >= info.count - 1 ? t("Ende der Präsentation", "End of the presentation") : t("Wird geladen …", "Loading …")}</p>}
      </section>
      <section className="present-remote-notes" aria-label={t("Notizen", "Notes")}>
        <h2>{t("Notizen", "Notes")}</h2>
        {slide?.notes.length ? (
          <div className="document-editor presenter-notes-text">
            <Blocks blocks={slide.notes} />
          </div>
        ) : (
          <p className="muted">{t("Keine Notizen für diese Folie. Auf dem Bildschirm sind Notizen nie zu sehen.", "No notes for this slide. Notes never show on the display.")}</p>
        )}
      </section>
      {phone && <PhoneCode id={id} onClose={() => setPhone(false)} />}
    </div>
  );
}

const WIDTH = 960,
  HEIGHT = 540;
// A slide in the shape of a television. A picture is as large as it fits;
// text is laid out at a fixed width and scaled down until all of it shows.
// Pointer and zoom count in 0…1 of the picture, or of the whole slide.
function SlideStage({ slide, pointer = null, zoom, onPoint }: { slide?: RemoteSlide; pointer?: Point | null; zoom?: Zoom; onPoint?: (at: Point | null) => void }) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null),
    area = useRef<HTMLDivElement>(null),
    text = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, text: 1 });
  useEffect(() => {
    const outer = stage.current;
    if (!outer) return;
    const fit = () => {
      const inner = text.current;
      const scale = outer.clientWidth / WIDTH;
      setSize({
        width: outer.clientWidth,
        height: outer.clientHeight,
        text: inner && inner.offsetHeight ? Math.min(scale * 1.4, (outer.clientHeight * 0.92) / inner.offsetHeight, (outer.clientWidth * 0.94) / inner.offsetWidth) : scale,
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    if (text.current) observer.observe(text.current);
    return () => observer.disconnect();
  }, [slide]);
  const picture = slide?.type === "picture" ? slide : null;
  const ratio = picture ? picture.width / picture.height : WIDTH / HEIGHT;
  const width = Math.min(size.width, size.height * ratio);
  const where = (e: React.PointerEvent): Point | null => {
    // The place on the slide as it is, not as it is enlarged here.
    const box = area.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return null;
    const x = (e.clientX - box.left) / box.width,
      y = (e.clientY - box.top) / box.height;
    return x < 0 || y < 0 || x > 1 || y > 1 ? null : { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
  };
  const scale = zoom?.scale ?? 1;
  // As on the display: the enlarged point in the middle, without a gap at
  // the edges.
  const shift = (at: number) => Math.min(0, Math.max(1 - scale, 0.5 - at * scale)) * 100;
  return (
    <div className="present-remote-stage" ref={stage}>
      <div
        className="present-remote-area"
        ref={area}
        style={{ width, height: width / ratio }}
        {...(onPoint
          ? {
              onPointerDown: (e: React.PointerEvent) => {
                if (e.pointerType !== "mouse") e.currentTarget.setPointerCapture(e.pointerId);
                onPoint(where(e));
              },
              onPointerMove: (e: React.PointerEvent) => onPoint(where(e)),
              onPointerUp: (e: React.PointerEvent) => e.pointerType !== "mouse" && onPoint(null),
              onPointerCancel: () => onPoint(null),
              onPointerLeave: () => onPoint(null),
            }
          : {})}
      >
        <div className="present-remote-zoomed" style={{ transform: scale > 1 && zoom ? `translate(${shift(zoom.x)}%, ${shift(zoom.y)}%) scale(${scale})` : undefined }}>
          {picture ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`${picture.imageUrl}?w=${onPoint ? 1920 : 960}`} alt={t("Rahmen des Whiteboards", "Frame of the whiteboard")} draggable={false} />
          ) : slide?.type === "slide" ? (
            <div className="presentation-slide" ref={text} style={{ transform: `translate(-50%, -50%) scale(${size.text})` }}>
              <div className="document-editor presentation-document">
                <Blocks blocks={slide.blocks} />
              </div>
            </div>
          ) : null}
        </div>
        {pointer && <span className="present-remote-pointer" style={{ left: `${pointer.x * 100}%`, top: `${pointer.y * 100}%` }} aria-hidden="true" />}
      </div>
    </div>
  );
}

// The phone opens the same remote; nothing to type.
function PhoneCode({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT();
  const modules = qrModules(`${location.origin}/remote/${id}`);
  const side = modules.length + 2 * QR_QUIET_ZONE;
  return (
    <Modal open onClose={onClose} title={t("Mit dem Handy steuern", "Control with a phone")} className="present-remote-code">
      <p>{t("Scanne den Code mit dem Handy, auf dem du in Flowplan angemeldet bist. Weiter, Zurück, Zeiger und Zoom gehen dann von dort.", "Scan the code with the phone you are signed in to Flowplan on. Next, back, pointer and zoom then work from there.")}</p>
      <svg role="img" aria-label={t("QR-Code der Fernbedienung", "QR code of the remote")} viewBox={`${-QR_QUIET_ZONE} ${-QR_QUIET_ZONE} ${side} ${side}`} shapeRendering="crispEdges">
        <rect x={-QR_QUIET_ZONE} y={-QR_QUIET_ZONE} width={side} height={side} fill="#fff" />
        <path d={qrPath(modules)} fill="#000" />
      </svg>
      <p className="muted">{t("Der Code gilt nur für dich und nur für diese Präsentation.", "The code works only for you and only for this presentation.")}</p>
    </Modal>
  );
}
