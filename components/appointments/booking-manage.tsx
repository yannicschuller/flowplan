"use client";
// The visitor's own link (#1655, /book/m/<token>): confirming what is held,
// moving or cancelling what is booked. Opening it changes nothing – mail
// filters open links too –, every change is a click.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { PublicBooking } from "@/lib/appointments/book";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "../i18n";
import { LoadState } from "../load-state";
import { formatWhen } from "../scheduling/meeting-format";
import { AfterBooking } from "./after-booking";
import { ask, AskError } from "./ask";
import { BookingHead } from "./booking-head";
import { SlotPicker } from "./slot-picker";

export function BookingManage({ token }: { token: string }) {
  const t = useT();
  const id = useId();
  const [b, setB] = useState<PublicBooking | null>(null);
  const [zone, setZone] = useState("UTC");
  const [mode, setMode] = useState<"view" | "move" | "cancel">("view");
  const [start, setStart] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);
  // The time that was taken meanwhile: the picker opens on its day again.
  const [taken, setTaken] = useState<number | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Moving and cancelling take the place of the buttons: the new part starts
  // at its heading, and "Zurück" or "Behalten" at the button that opened it.
  const part = useRef<HTMLHeadingElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const before = useRef(mode);
  useEffect(() => {
    const was = before.current;
    before.current = mode;
    if (was === mode) return;
    if (mode !== "view") part.current?.focus();
    else if (document.activeElement === document.body) actions.current?.querySelector<HTMLElement>(`[data-opens="${was}"]`)?.focus();
  }, [mode]);
  const open = useCallback(() => {
    setFailed(null);
    ask<PublicBooking>(`booking?t=${encodeURIComponent(token)}`)
      .then((booking) => {
        setB(booking);
        setZone(booking.timeZone);
      })
      .catch(setFailed);
  }, [token]);
  useEffect(open, [open]);
  const load = useCallback(async (from: number, to: number) => (await ask<{ starts: number[] }>(`move-slots?t=${encodeURIComponent(token)}&from=${from}&to=${to}`)).starts, [token]);
  const change = async (path: "confirm" | "move" | "cancel", body: Record<string, unknown>, text: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setB(await ask<PublicBooking>(path, { t: token, ...body }));
      setDone(text);
      setMode("view");
      setStart(null);
      setTaken(null);
      setReason("");
      heading.current?.focus();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof AskError && e.status === 409 && path === "move") {
        setTaken(start);
        setStart(null);
        setRound((n) => n + 1);
        part.current?.focus();
      }
      if (e instanceof AskError && e.status === 410) {
        setB((x) => (x ? { ...x, state: "expired" } : x));
        heading.current?.focus();
      }
    } finally {
      setBusy(false);
    }
  };
  if (!b)
    return (
      <>
        <h1>{t("Dein Termin", "Your appointment")}</h1>
        <LoadState size="sm" error={failed} onRetry={open}>
          <p role="status">{t("Wird geladen …", "Loading …")}</p>
        </LoadState>
      </>
    );
  const minutes = Math.round((b.end - b.start) / 60_000);
  const title = {
    held: t("Bestätige deinen Termin", "Confirm your appointment"),
    expired: t("Die Zeit ist nicht mehr reserviert", "The time is no longer held"),
    confirmed: t("Dein Termin ist gebucht", "Your appointment is booked"),
    cancelled: t("Dieser Termin ist abgesagt", "This appointment is cancelled"),
    over: t("Dieser Termin ist vorbei", "This appointment is over"),
  }[b.state];
  const newTime = start === null ? "" : formatWhen(start, minutes, zone, LOCALE_TAG);
  const reasonField = (
    <div className="booking-field">
      <label htmlFor={`${id}-reason`}>
        {t("Grund", "Reason||appointment")} <small>{t("(freiwillig)", "(optional)")}</small>
      </label>
      <textarea id={`${id}-reason`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
    </div>
  );
  return (
    <>
      <BookingHead host={b.host} title={b.type} color={b.color} duration={minutes} place={b.place} />
      <section className="booking-state">
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <p data-off={b.state === "cancelled" || b.state === "expired" || undefined}>
          <strong>{formatWhen(b.start, minutes, zone, LOCALE_TAG)}</strong> <span className="muted">{zone.replaceAll("_", " ")}</span>
        </p>
        {b.state === "expired" && <p>{t("Nach 15 Minuten ohne Bestätigung ist sie wieder für alle frei. Wähle einfach noch einmal.", "After 15 minutes without a confirmation it is free for everyone again. Just choose once more.")}</p>}
      </section>
      {done && <p role="status">{done}</p>}
      {b.after && b.state === "confirmed" && mode === "view" && <AfterBooking after={b.after} />}
      {error && (
        <p role="alert" className="booking-error">
          {error}
        </p>
      )}
      {b.state === "held" && (
        <div className="booking-actions">
          <button type="button" className="button primary booking-submit" disabled={busy} onClick={() => void change("confirm", {}, t("Alles Weitere steht in der E-Mail, die du gleich bekommst.", "Everything else is in the e-mail you are about to get."))}>
            {t("Termin bestätigen", "Confirm appointment")}
          </button>
          <button type="button" className="button" disabled={busy} onClick={() => void change("cancel", {}, t("Die Zeit ist wieder frei.", "The time is free again."))}>
            {t("Doch nicht", "Never mind")}
          </button>
        </div>
      )}
      {b.state === "confirmed" && mode === "view" && (
        <div className="booking-actions" ref={actions}>
          {b.canMove && (
            <button type="button" className="button" data-opens="move" onClick={() => setMode("move")}>
              {t("Verschieben", "Move||appointment")}
            </button>
          )}
          <button type="button" className="button" data-opens="cancel" onClick={() => setMode("cancel")}>
            {t("Absagen", "Cancel appointment")}
          </button>
        </div>
      )}
      {b.state === "confirmed" && mode === "cancel" && (
        <div className="booking-form">
          <h3 ref={part} tabIndex={-1}>{t("Termin wirklich absagen?", "Really cancel the appointment?")}</h3>
          {reasonField}
          <div className="booking-actions">
            <button type="button" className="button danger-solid" disabled={busy} onClick={() => void change("cancel", { reason }, t(`${b.host} bekommt Bescheid.`, `${b.host} will be told.`))}>
              {t("Ja, absagen", "Yes, cancel it")}
            </button>
            <button type="button" className="button" onClick={() => setMode("view")}>
              {t("Behalten", "Keep it")}
            </button>
          </div>
        </div>
      )}
      {b.state === "confirmed" && mode === "move" && (
        <>
          <h3 ref={part} tabIndex={-1} className="sr-only">
            {t("Neue Zeit wählen", "Choose a new time")}
          </h3>
          <SlotPicker key={round} load={load} zone={zone} onZone={setZone} lastDay={b.lastDay} start={start} back={start ?? taken} onPick={setStart} />
          <div className="booking-form">
            {start !== null && (
              <>
                <p role="status">{t(`Neue Zeit: ${newTime}`, `New time: ${newTime}`)}</p>
                {reasonField}
              </>
            )}
            <div className="booking-actions">
              <button type="button" className="button primary" disabled={busy || start === null} onClick={() => void change("move", { start, reason }, t(`Verschoben. ${b.host} bekommt Bescheid, du bekommst eine E-Mail.`, `Moved. ${b.host} will be told, and you will get an e-mail.`))}>
                {t("Auf diese Zeit verschieben", "Move to this time")}
              </button>
              <button type="button" className="button" onClick={() => setMode("view")}>
                {t("Zurück", "Back")}
              </button>
            </div>
          </div>
        </>
      )}
      {b.again && (b.state === "expired" || b.state === "cancelled" || b.state === "over") && (
        <div className="booking-actions">
          <a className="button primary" href={`/book/${b.again.page}/${b.again.type}`}>
            {t("Neuen Termin buchen", "Book another time")}
          </a>
        </div>
      )}
    </>
  );
}
