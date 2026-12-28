"use client";
// The presenter's window beside a running presentation of a pptx: this slide
// and the next one, the notes, the time. It holds nothing itself; everything
// comes from the presentation (presenter-link.ts), and what is pressed here
// happens there.
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { ArrowCounterClockwise, CaretLeft, CaretRight, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { type Ask, type PresenterMessage, type Shown, presenterChannel } from "./presenter-link";
import { type Frame, Pictures, SlideView, css } from "./view";
import "@/modules/office/ui/office-slides.css";

const KEYS = new Map<string, Ask>([["ArrowRight", "next"], ["ArrowDown", "next"], ["PageDown", "next"], [" ", "next"], ["Enter", "next"], ["ArrowLeft", "back"], ["ArrowUp", "back"], ["PageUp", "back"], ["Backspace", "back"], ["Home", "first"], ["End", "last"], ["Escape", "end"]]);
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
  useSubscription(() => {
    const el = room.current!;
    const watch = new ResizeObserver(() => setScale(Math.min(el.clientWidth / w, el.clientHeight / h)));
    watch.observe(el);
    return () => watch.disconnect();
  }, [w, h]);
  const frame = useMemo((): Frame => ({ deck: { w, h }, pt: shown.pt, mode: "view", number: page?.number ?? 1 }), [w, h, shown.pt, page?.number]);
  return (
    <div className="display-grid min-h-0 min-w-0 flex-1 place-content-center overflow-hidden text-secondary-text" ref={room}>
      {page ? (
        <div className="os-screen relative overflow-hidden ring-1 ring-border" aria-hidden inert ref={css({ width: w * scale, height: h * scale })}>
          <div className="absolute top-0 left-0 block origin-top-left" ref={css({ transform: `scale(${scale})` })}>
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
  useSubscription(() => {
    if (!id || typeof BroadcastChannel === "undefined") return () => {};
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
  useSubscription(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const ask = useCallback((what: Ask) => channel.current?.postMessage({ type: "ask", ask: what } satisfies PresenterMessage), []);
  const atEnd = !!shown?.ended;
  useSubscription(() => {
    const key = (event: KeyboardEvent) => {
      const what = KEYS.get(event.key);
      if (!what || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.key === " " || event.key === "Enter") && event.target instanceof Element && event.target.closest("button")) return;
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
      <main className="display-grid h-dvh place-content-center bg-background p-4 text-center text-secondary-text">
        <p role="status">
          {over ? t("Die Präsentation ist zu Ende. Du kannst dieses Fenster schließen.", "The presentation has ended. You can close this window.") : t("Warte auf die Präsentation …", "Waiting for the presentation …")}
        </p>
      </main>
    );
  const { at, count, next, ended } = shown;
  const notes = shown.now.slide.notes.trim();
  return (
    <Pictures.Provider value={picture}>
      <main className="flex h-dvh flex-col gap-3 bg-background p-4 text-foreground max-phone:h-auto max-phone:min-h-dvh" aria-label={t("Referentenansicht", "Presenter view")}>
        <header className="flex items-center gap-2">
          <span className="text-xl font-semibold tabular-nums" role="timer" aria-label={t("Verstrichene Zeit", "Elapsed time")}>
            {elapsed(now - shown.startedAt)}
          </span>
          <IconButton label={t("Zeit zurücksetzen", "Reset the time")} icon={<ArrowCounterClockwise aria-hidden />} className="pointer-coarse:size-11" onClick={() => ask("reset")} />
          <time className="ms-auto me-4 text-xl text-secondary-text tabular-nums" aria-label={t("Uhrzeit", "Time of day")}>
            {clock.format(now)}
          </time>
          <Button icon={<X aria-hidden />} className="pointer-coarse:h-11" onClick={() => ask("end")}>
            {t("Beenden", "End||stop showing")}
          </Button>
        </header>
        {!shown.full && <p className="m-0 rounded-(--radius-md) bg-blue-light px-3 py-2 text-md">{t("Zieh das Fenster mit den Folien auf den Bildschirm für dein Publikum und drück dort F für Vollbild.", "Drag the window with the slides to your audience's screen and press F there for full screen.")}</p>}
        <div className="flex min-h-0 flex-1 gap-4 max-phone:flex-none max-phone:flex-col max-phone:gap-3">
          <div className="flex min-h-0 min-w-0 flex-3 flex-col gap-3 max-phone:flex-none">
            <section className="flex min-h-0 flex-1 max-phone:h-64 max-phone:flex-none" aria-label={t("Aktuelle Folie", "Current slide")}>
              <Fit shown={shown} page={ended ? null : shown.now}>
                <p>{t("Ende der Präsentation", "End of the presentation")}</p>
              </Fit>
            </section>
            <nav className="flex items-center justify-center gap-4" aria-label={t("Folien", "Slides")}>
              <Button size="lg" icon={<CaretLeft aria-hidden />} className="h-11 min-w-30" onClick={() => ask("back")} disabled={!at && !ended}>
                {t("Zurück", "Back")}
              </Button>
              <span className="min-w-27.5 text-center tabular-nums" aria-live="polite">
                {t(`Folie ${at + 1} von ${count}`, `Slide ${at + 1} of ${count}`)}
              </span>
              <Button size="lg" variant="primary" className="h-11 min-w-30" onClick={() => ask("next")} disabled={ended}>
                <span className="inline-flex items-center gap-2">
                  {t("Weiter", "Next")}
                  <CaretRight size={18} aria-hidden />
                </span>
              </Button>
            </nav>
          </div>
          {/* In a narrow window the notes come before the next slide. */}
          <div className="flex min-h-0 min-w-0 flex-2 flex-col gap-3 max-phone:flex-none max-phone:flex-col-reverse">
            <section className="flex min-h-0 flex-4 flex-col max-phone:h-42 max-phone:flex-none" aria-label={t("Nächste Folie", "Next slide")}>
              <h2 className="m-0 mb-2 text-md font-semibold text-secondary-text">{t("Als Nächstes", "Up next")}</h2>
              <Fit shown={shown} page={ended ? null : next}>
                <p>{t("Ende der Präsentation", "End of the presentation")}</p>
              </Fit>
            </section>
            <div role="region" className="min-h-0 flex-5 overflow-y-auto border-t border-border pt-3 focus-visible:outline-2 focus-visible:outline-primary max-phone:flex-none" aria-label={t("Notizen", "Speaker notes")} tabIndex={0}>
              <h2 className="m-0 mb-2 text-md font-semibold text-secondary-text">{t("Notizen", "Speaker notes")}</h2>
              <p className="m-0 text-xl leading-normal wrap-anywhere whitespace-pre-wrap data-empty:opacity-65" data-empty={!notes || undefined}>{notes || t("Zu dieser Folie gibt es keine Notizen.", "This slide has no speaker notes.")}</p>
            </div>
          </div>
        </div>
      </main>
    </Pictures.Provider>
  );
}
