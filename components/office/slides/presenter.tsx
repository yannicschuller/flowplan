"use client";
// The presenter's window beside a running presentation of a pptx: this slide
// and the next one, the notes, the time. It holds nothing itself; everything
// comes from the presentation (presenter-link.ts), and what is pressed here
// happens there.
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowCounterClockwise, CaretLeft, CaretRight, X } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { type Ask, type PresenterMessage, type Shown, presenterChannel } from "./presenter-link";
import { type Frame, Pictures, SlideView, css } from "./view";
import "@/app/office-slides.css";

const KEYS: Record<string, Ask> = { ArrowRight: "next", ArrowDown: "next", PageDown: "next", " ": "next", Enter: "next", ArrowLeft: "back", ArrowUp: "back", PageUp: "back", Backspace: "back", Home: "first", End: "last", Escape: "end" };
const two = (n: number) => String(n).padStart(2, "0");
export const elapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ""}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};

// A slide as large as there is room for.
function Fit({ shown, page, children }: { shown: Shown; page: Shown["next"]; children?: ReactNode }) {
  const room = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const { w, h } = shown.deck;
  useEffect(() => {
    const el = room.current!;
    const watch = new ResizeObserver(() => setScale(Math.min(el.clientWidth / w, el.clientHeight / h)));
    watch.observe(el);
    return () => watch.disconnect();
  }, [w, h]);
  const frame = useMemo((): Frame => ({ deck: { w, h }, pt: shown.pt, mode: "view", number: page?.number ?? 1 }), [w, h, shown.pt, page?.number]);
  return (
    <div className="osp-room" ref={room}>
      {page ? (
        <div className="os-screen" aria-hidden inert ref={css({ width: w * scale, height: h * scale })}>
          <div className="os-scaled" ref={css({ transform: `scale(${scale})` })}>
            <SlideView slide={page.slide} layout={page.layout} frame={frame} />
          </div>
        </div>
      ) : (
        children
      )}
    </div>
  );
}

export default function SlidesPresenter({ id }: { id: string }) {
  const t = useT();
  const [shown, setShown] = useState<Shown | null>(null),
    [over, setOver] = useState(false),
    [now, setNow] = useState(() => Date.now());
  const channel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (!id || typeof BroadcastChannel === "undefined") return;
    const bc = new BroadcastChannel(presenterChannel(id));
    const say = (said: PresenterMessage) => bc.postMessage(said);
    const faces: FontFace[] = [];
    let heard = false;
    channel.current = bc;
    bc.onmessage = ({ data }: MessageEvent<PresenterMessage>) => {
      if (data.type === "show") {
        heard = true;
        setShown(data.shown);
        setOver(false);
        setNow(Date.now());
      } else if (data.type === "fonts")
        for (const f of data.fonts) {
          const face = new FontFace(f.family, `url("${f.src}")`, { weight: String(f.weight ?? 400), style: f.italic ? "italic" : "normal" });
          document.fonts.add(face);
          faces.push(face);
          face.load().catch(() => document.fonts.delete(face));
        }
      else if (data.type === "bye") {
        setOver(true);
        window.close();
      }
    };
    say({ type: "hello" });
    // The presentation may start listening a moment later.
    const again = setInterval(() => (heard ? clearInterval(again) : say({ type: "hello" })), 700);
    const gone = () => say({ type: "gone" });
    window.addEventListener("pagehide", gone);
    return () => {
      clearInterval(again);
      window.removeEventListener("pagehide", gone);
      bc.close();
      channel.current = null;
      for (const face of faces) document.fonts.delete(face);
    };
  }, [id]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const ask = useCallback((what: Ask) => channel.current?.postMessage({ type: "ask", ask: what } satisfies PresenterMessage), []);
  const atEnd = !!shown?.ended;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const what = KEYS[event.key];
      if (!what || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.key === " " || event.key === "Enter") && (event.target as HTMLElement).closest?.("button")) return;
      event.preventDefault();
      // After the last slide only "end" ends it.
      if (!(what === "next" && atEnd)) ask(what);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [ask, atEnd]);
  const pictures = shown?.pictures;
  const picture = useCallback((key: string) => pictures?.[key], [pictures]);
  const clock = useMemo(() => new Intl.DateTimeFormat(LOCALE_TAG, { hour: "2-digit", minute: "2-digit" }), []);
  if (!shown || over)
    return (
      <main className="osp osp-empty">
        <p role="status">
          {over ? t("Die Präsentation ist zu Ende. Du kannst dieses Fenster schließen.", "The presentation has ended. You can close this window.") : t("Warte auf die Präsentation …", "Waiting for the presentation …")}
        </p>
      </main>
    );
  const { at, count, next, ended } = shown;
  const notes = shown.now.slide.notes.trim();
  return (
    <Pictures.Provider value={picture}>
      <main className="osp" aria-label={t("Referentenansicht", "Presenter view")}>
        <h1 className="sr-only">{t("Referentenansicht", "Presenter view")}</h1>
        <header className="osp-head">
          <span className="osp-time" role="timer" aria-label={t("Verstrichene Zeit", "Elapsed time")}>
            {elapsed(now - shown.startedAt)}
          </span>
          <button type="button" className="icon-button" onClick={() => ask("reset")} aria-label={t("Zeit zurücksetzen", "Reset the time")} title={t("Zeit zurücksetzen", "Reset the time")}>
            <ArrowCounterClockwise size={18} aria-hidden />
          </button>
          <time className="osp-clock" aria-label={t("Uhrzeit", "Time of day")}>
            {clock.format(now)}
          </time>
          <button type="button" className="button compact" onClick={() => ask("end")}>
            <X size={16} aria-hidden />
            {t("Beenden", "End||stop showing")}
          </button>
        </header>
        {!shown.full && <p className="osp-hint">{t("Zieh das Fenster mit den Folien auf den Bildschirm für dein Publikum und schalte es dort auf Vollbild.", "Drag the window with the slides to your audience's screen and switch it to full screen there.")}</p>}
        <section className="osp-now" aria-label={t("Aktuelle Folie", "Current slide")}>
          <Fit shown={shown} page={ended ? null : shown.now}>
            <p>{t("Ende der Präsentation", "End of the presentation")}</p>
          </Fit>
        </section>
        <nav className="osp-steps" aria-label={t("Folien", "Slides")}>
          {/* Not disabled at the ends: the focus would be lost, and the next press go on. */}
          <button type="button" className="button" onClick={() => ask("back")} aria-disabled={(!at && !ended) || undefined}>
            <CaretLeft size={16} aria-hidden />
            {t("Zurück", "Back")}
          </button>
          <span className="osp-count" aria-live="polite">
            {t(`Folie ${at + 1} von ${count}`, `Slide ${at + 1} of ${count}`)}
          </span>
          <button type="button" className="button primary" onClick={() => !ended && ask("next")} aria-disabled={ended || undefined}>
            {t("Weiter", "Next")}
            <CaretRight size={16} aria-hidden />
          </button>
        </nav>
        <section className="osp-next" aria-label={t("Nächste Folie", "Next slide")}>
          <h2>{t("Als Nächstes", "Up next")}</h2>
          <Fit shown={shown} page={ended ? null : next}>
            <p>{t("Ende der Präsentation", "End of the presentation")}</p>
          </Fit>
        </section>
        <section className="osp-notes" aria-label={t("Notizen", "Speaker notes")} tabIndex={0}>
          <h2>{t("Notizen", "Speaker notes")}</h2>
          <p data-empty={!notes || undefined}>{notes || t("Zu dieser Folie gibt es keine Notizen.", "This slide has no speaker notes.")}</p>
        </section>
      </main>
    </Pictures.Provider>
  );
}
