"use client";
// The visitor's own link (#1655, /book/m/<token>): confirming what is held,
// moving or cancelling what is booked. Opening it changes nothing – mail
// filters open links too –, every change is a click.
import { useCallback, useId, useRef, useState } from "react";
import type { PublicBooking } from "@/modules/appointments/book";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { errorText } from "@/modules/platform/error-message";
import { formatWhen } from "@/modules/ui/ui/meeting-format";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { AfterBooking } from "./after-booking";
import { ask, AskError } from "./ask";
import { BookingHead } from "./booking-head";
import { SlotPicker } from "./slot-picker";
import { ACTIONS, BOOKING_COLUMNS, BOOKING_FORM, BOOKING_HEADING, BOOKING_INPUT, BOOKING_MAIN, BOOKING_QUIET, BOOKING_SIDE, BOOKING_TEXT, BOOKING_TITLE, FIELD, FIELD_LABEL, PROBLEM } from "./styles";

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
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const open = useCallback((signal: AbortSignal) => ask<PublicBooking>(`booking?t=${encodeURIComponent(token)}`, undefined, signal), [token]);
  useAbortableTask(open, {
    onSuccess: (booking) => {
      setB(booking);
      setZone(booking.timeZone);
    },
    onError: (e) => setError(e.message),
  });
  const load = useCallback(async (from: number, to: number, signal?: AbortSignal) => (await ask<{ starts: number[] }>(`move-slots?t=${encodeURIComponent(token)}&from=${from}&to=${to}`, undefined, signal)).starts, [token]);
  const change = async (path: "confirm" | "move" | "cancel", body: { start?: number | null; reason?: string }, text: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setB(await ask<PublicBooking>(path, { t: token, ...body }));
      setDone(text);
      setMode("view");
      setStart(null);
      setReason("");
      heading.current?.focus();
    } catch (e) {
      setError(errorText(e));
      if (e instanceof AskError && e.status === 409 && path === "move") {
        setStart(null);
        setRound((n) => n + 1);
      }
      if (e instanceof AskError && e.status === 410) setB((x) => (x ? { ...x, state: "expired" } : x));
    } finally {
      setBusy(false);
    }
  };
  if (!b)
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <h1 className={BOOKING_TITLE}>{t("Dein Termin", "Your appointment")}</h1>
        <p role={error ? "alert" : "status"} className={error ? PROBLEM : BOOKING_QUIET}>
          {error ?? t("Lädt …", "Loading …")}
        </p>
      </div>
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
  const off = b.state === "cancelled" || b.state === "expired";
  const reasonField = (
    <div className={FIELD}>
      <label htmlFor={`${id}-reason`} className={FIELD_LABEL}>
        {t("Grund", "Reason||appointment")} <small className="font-normal text-muted-foreground">{t("(freiwillig)", "(optional)")}</small>
      </label>
      <textarea id={`${id}-reason`} className={BOOKING_INPUT} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
    </div>
  );
  return (
    <div className={BOOKING_COLUMNS}>
      <div className={BOOKING_SIDE}>
        <BookingHead host={b.host} title={b.type} color={b.color} duration={minutes} place={b.place} />
      </div>
      <div className={BOOKING_MAIN}>
        <section className="booking-state flex min-w-0 flex-col gap-2">
          <h2 ref={heading} tabIndex={-1} className={BOOKING_HEADING}>
            {title}
          </h2>
          <p className={BOOKING_TEXT}>
            <strong className={off ? "line-through" : undefined}>{formatWhen(b.start, minutes, zone, LOCALE_TAG)}</strong> <span className="text-muted-foreground">{zone.replaceAll("_", " ")}</span>
          </p>
          {b.state === "expired" && <p className={BOOKING_TEXT}>{t("Nach 15 Minuten ohne Bestätigung ist sie wieder für alle frei. Wähle einfach noch einmal.", "After 15 minutes without a confirmation it is free for everyone again. Just choose once more.")}</p>}
        </section>
        {done && (
          <p role="status" className={BOOKING_TEXT}>
            {done}
          </p>
        )}
        {b.after && b.state === "confirmed" && mode === "view" && <AfterBooking after={b.after} />}
        {error && (
          <p role="alert" className={PROBLEM}>
            {error}
          </p>
        )}
        {b.state === "held" && (
          <div className={ACTIONS}>
            <button type="button" className="button primary min-h-11" disabled={busy} onClick={() => change("confirm", {}, t("Alles Weitere steht in der E-Mail, die du gleich bekommst.", "Everything else is in the e-mail you are about to get."))}>
              {t("Termin bestätigen", "Confirm appointment")}
            </button>
            <button type="button" className="button min-h-11" disabled={busy} onClick={() => change("cancel", {}, t("Die Zeit ist wieder frei.", "The time is free again."))}>
              {t("Doch nicht", "Never mind")}
            </button>
          </div>
        )}
        {b.state === "confirmed" && mode === "view" && (
          <div className={ACTIONS}>
            {b.canMove && (
              <button type="button" className="button hover-none:min-h-11" onClick={() => setMode("move")}>
                {t("Verschieben", "Move||appointment")}
              </button>
            )}
            <button type="button" className="button hover-none:min-h-11" onClick={() => setMode("cancel")}>
              {t("Absagen", "Cancel appointment")}
            </button>
          </div>
        )}
        {b.state === "confirmed" && mode === "cancel" && (
          <div className={BOOKING_FORM}>
            <h3 className="m-0 text-md font-semibold">{t("Termin wirklich absagen?", "Really cancel the appointment?")}</h3>
            {reasonField}
            <div className={ACTIONS}>
              <button type="button" className="button danger-solid hover-none:min-h-11" disabled={busy} onClick={() => change("cancel", { reason }, t(`${b.host} bekommt Bescheid.`, `${b.host} will be told.`))}>
                {t("Ja, absagen", "Yes, cancel it")}
              </button>
              <button type="button" className="button hover-none:min-h-11" onClick={() => setMode("view")}>
                {t("Behalten", "Keep it")}
              </button>
            </div>
          </div>
        )}
        {b.state === "confirmed" && mode === "move" && (
          <>
            <SlotPicker key={round} load={load} zone={zone} onZone={setZone} lastDay={b.lastDay} start={start} onPick={setStart} />
            <div className={BOOKING_FORM}>
              {start !== null && (
                <>
                  <p role="status" className={BOOKING_TEXT}>
                    {t(`Neue Zeit: ${newTime}`, `New time: ${newTime}`)}
                  </p>
                  {reasonField}
                </>
              )}
              <div className={ACTIONS}>
                <button type="button" className="button primary hover-none:min-h-11" disabled={busy || start === null} onClick={() => change("move", { start, reason }, t(`Verschoben. ${b.host} bekommt Bescheid, du bekommst eine E-Mail.`, `Moved. ${b.host} will be told, and you will get an e-mail.`))}>
                  {t("Auf diese Zeit verschieben", "Move to this time")}
                </button>
                <button type="button" className="button hover-none:min-h-11" onClick={() => setMode("view")}>
                  {t("Zurück", "Back")}
                </button>
              </div>
            </div>
          </>
        )}
        {b.again && (off || b.state === "over") && (
          <div className={ACTIONS}>
            <a className="button primary hover-none:min-h-11" href={`/book/${b.again.page}/${b.again.type}`}>
              {t("Neuen Termin buchen", "Book another time")}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
