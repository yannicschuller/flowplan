"use client";
// Booking an appointment (#1655, /book/<page>/<type>): a free time, then
// who one is and the member's questions, then what happens next. The time
// is only held here; the click in the e-mail makes it firm (unless the
// type does without). No account, no cookie.
import { useCallback, useId, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { CalendarCheck, CaretLeft, EnvelopeSimple } from "@phosphor-icons/react";
import { z } from "zod";
import type { PublicOffer } from "@/modules/appointments/book";
import type { EmbedView } from "@/modules/appointments/embed";
import type { Question } from "@/modules/appointments/config";
import { prefillOf } from "@/modules/appointments/prefill";
import { PHONE_QUESTION, type AfterBooking as After } from "@/modules/appointments/shared";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { FormHoneypot, useFormProof } from "@/modules/forms/ui/form-proof";
import { useT } from "@/modules/i18n/ui/i18n";
import { errorText } from "@/modules/platform/error-message";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { Select } from "@/modules/ui/ui/select";
import { browserZone, formatWhen } from "@/modules/ui/ui/meeting-format";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { AfterBooking } from "./after-booking";
import { ask, AskError } from "./ask";
import { BookingHead } from "./booking-head";
import { BookingPeople } from "./booking-people";
import { SlotPicker } from "./slot-picker";
import { BOOKING_COLUMNS, BOOKING_FORM, BOOKING_HEADING, BOOKING_INPUT, BOOKING_MAIN, BOOKING_QUIET, BOOKING_SIDE, BOOKING_TEXT, FIELD, FIELD_LABEL, PROBLEM } from "./styles";

// The browser's zone, known once the page runs there.
const never = () => () => {};
const unknownZone = () => null;
// The history entry of the form (toForm).
const formEntry = z.object({ bookingForm: z.literal(true) });

// `link`: the token of a one-time link (#1667) the visitor came with.
// `embed`: shown on another website (#1657), maybe this type alone.
export function BookingClient({ offer, link, embed }: { offer: PublicOffer; link?: string; embed?: EmbedView | null }) {
  const t = useT();
  const id = useId();
  const query = link ? `link=${encodeURIComponent(link)}` : `page=${encodeURIComponent(offer.page.slug)}&type=${encodeURIComponent(offer.type.slug)}`;
  const spam = useFormProof(query, true, `/api/book/challenge?${query}`);
  const ownZone = useSyncExternalStore(never, browserZone, unknownZone);
  const [chosenZone, setZone] = useState<string | null>(null);
  const zone = chosenZone ?? ownZone;
  const [start, setStart] = useState<number | null>(null);
  // The time as the history's listener sees it.
  const picked = useLiveRef(start);
  const [step, setStep] = useState<"time" | "details" | "held" | "confirmed">("time");
  const [round, setRound] = useState(0);
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [answers, setAnswers] = useState<Record<string, string>>({});
  const [after, setAfter] = useState<After>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const honeypot = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Filled in by the link (#1667), always shown and editable in the form. The
  // address goes on without it: nothing of it stays in the history.
  const readLink = useCallback(async () => (window.location.hash ? prefillOf(window.location.hash, offer) : null), [offer]);
  useAbortableTask(readLink, {
    onSuccess: (given) => {
      if (!given) return;
      setName((x) => x || given.name);
      setEmail((x) => x || given.email);
      setAnswers((x) => ({ ...given.answers, ...x }));
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    },
    onError: console.error,
  });
  // The form is a step of its own in the browser's history: "Back" returns
  // to the times instead of leaving the page. The router's own state of the
  // entry is kept.
  const inForm = useRef(false);
  useSubscription(() => {
    const moved = (e: PopStateEvent) => {
      inForm.current = formEntry.safeParse(e.state).success;
      setStep((now) => (now === "held" || now === "confirmed" ? now : inForm.current && picked.current !== null ? "details" : "time"));
    };
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, [picked]);
  const toForm = () => {
    if (!inForm.current) window.history.pushState({ ...window.history.state, bookingForm: true }, "");
    inForm.current = true;
    setStep("details");
  };
  const toTimes = () => (inForm.current ? window.history.back() : setStep("time"));
  // A new step is read out from its heading.
  useLayoutSync(() => {
    if (step !== "time") heading.current?.focus();
  }, [step]);
  const load = useCallback(async (from: number, to: number, signal?: AbortSignal) => (await ask<{ starts: number[] }>(`slots?${query}&from=${from}&to=${to}`, undefined, signal)).starts, [query]);
  const when = start !== null && zone ? formatWhen(start, offer.type.duration, zone, LOCALE_TAG) : "";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (start === null || !zone || busy) return;
    setBusy(true);
    setError(null);
    try {
      const proof = await spam.proof();
      const where = link ? { link } : { page: offer.page.slug, type: offer.type.slug };
      const made = await ask<{ state: "held" | "confirmed"; after?: After }>("request", { ...where, start, name, email, timeZone: zone, answers, proof, website: honeypot.current?.value ?? "" });
      spam.done(proof);
      setAfter(made.after ?? null);
      setStep(made.state);
    } catch (x) {
      setError(errorText(x));
      // Taken meanwhile: the times again, what was typed stays.
      if (x instanceof AskError && x.status === 409) {
        setStart(null);
        toTimes();
        setRound((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  };
  const set = (key: string) => (value: string) => setAnswers((a) => ({ ...a, [key]: value }));
  const chosen = step === "held" || step === "confirmed";
  return (
    <div className={BOOKING_COLUMNS}>
      <div className={BOOKING_SIDE}>
        <BookingHead
          host={offer.page.name}
          title={offer.type.name}
          color={offer.type.color}
          duration={offer.type.duration}
          place={offer.type.place}
          back={
            step === "time" && !link && !embed?.one ? (
              <a className="inline-flex min-h-7 items-center gap-1 text-md text-muted-foreground hover-none:min-h-11 hover-hover:hover:text-foreground" href={`/book/${offer.page.slug}${embed?.query ?? ""}`}>
                <CaretLeft size={14} aria-hidden /> {t("Alle Termine", "All appointments")}
              </a>
            ) : undefined
          }
        />
        {step === "time" && offer.type.description && <p className={BOOKING_TEXT}>{offer.type.description}</p>}
        {/* A team's members, where its page shows them (#1656). */}
        {!chosen && offer.people && <BookingPeople page={offer.page.slug} title={offer.together ? t("Mit dabei sind", "It is with") : t("Mit einer dieser Personen", "With one of these people")} people={offer.people} />}
      </div>
      <div className={BOOKING_MAIN}>
        {chosen && (
          <section className="flex max-w-120 min-w-0 flex-col gap-3">
            {step === "held" ? <EnvelopeSimple size={28} className="text-muted-foreground" aria-hidden /> : <CalendarCheck size={28} className="text-muted-foreground" aria-hidden />}
            <h2 ref={heading} tabIndex={-1} className={BOOKING_HEADING}>
              {step === "held" ? t("Fast fertig: Bestätige deinen Termin", "Almost done: confirm your appointment") : t("Dein Termin ist gebucht", "Your appointment is booked")}
            </h2>
            <p className={BOOKING_TEXT}>
              <strong>{when}</strong>
            </p>
            <p className={BOOKING_TEXT}>
              {step === "held"
                ? t(`Wir haben dir eine E-Mail an ${email} geschickt. Öffne den Link darin und bestätige. Die Zeit ist 15 Minuten für dich reserviert.`, `We sent an e-mail to ${email}. Open the link in it and confirm. The time is held for you for 15 minutes.`)
                : t(`Die Einzelheiten stehen in der E-Mail an ${email}. Dort kannst du den Termin auch verschieben oder absagen.`, `The details are in the e-mail to ${email}. You can also move or cancel the appointment there.`)}
            </p>
            <AfterBooking after={after} />
          </section>
        )}
        {error && (
          <p role="alert" className={PROBLEM}>
            {error}
          </p>
        )}
        {step === "time" && !zone && (
          <p role="status" className={BOOKING_QUIET}>
            {t("Freie Zeiten werden geladen …", "Loading free times …")}
          </p>
        )}
        {step === "time" && zone && (
          <SlotPicker
            key={round}
            load={load}
            zone={zone}
            onZone={setZone}
            lastDay={offer.lastDay}
            start={start}
            onPick={(ms) => {
              setStart(ms);
              setError(null);
              toForm();
            }}
          />
        )}
        {step === "details" && (
          <form className={BOOKING_FORM} onSubmit={submit}>
            <div className="flex min-w-0 flex-col items-start">
              <h2 ref={heading} tabIndex={-1} className={BOOKING_HEADING}>
                {when}
              </h2>
              <button type="button" className="text-button hover-none:min-h-11" onClick={toTimes}>
                {t("Andere Zeit wählen", "Choose another time")}
              </button>
            </div>
            <Field id={`${id}-name`} label={t("Dein Name", "Your name")} required>
              <input id={`${id}-name`} className={BOOKING_INPUT} required maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field id={`${id}-email`} label={t("Deine E-Mail-Adresse", "Your e-mail address")} required>
              <input id={`${id}-email`} className={BOOKING_INPUT} type="email" required maxLength={254} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            {offer.asksPhone && <QuestionField id={`${id}-phone`} question={{ id: PHONE_QUESTION, label: t("Unter welcher Nummer erreichen wir dich?", "Which number can we reach you on?"), kind: "phone", required: true, options: [] }} value={answers[PHONE_QUESTION] ?? ""} onChange={set(PHONE_QUESTION)} />}
            {offer.questions.map((q) => (
              <QuestionField key={q.id} id={`${id}-q-${q.id}`} question={q} value={answers[q.id] ?? ""} onChange={set(q.id)} />
            ))}
            <FormHoneypot inputRef={honeypot} />
            <button type="submit" className="button primary min-h-11 w-full" disabled={busy}>
              {busy ? t("Wird gesendet …", "Sending …") : offer.confirm ? t("Termin anfragen", "Request appointment") : t("Termin buchen", "Book appointment")}
            </button>
            <p className="m-0 text-sm leading-normal text-muted-foreground">
              {offer.together === undefined
                ? t("Deine Antworten sieht nur, wer den Termin mit dir hat. Deinen Namen und deine E-Mail-Adresse sieht auch das Team dahinter.", "Only the person you meet sees your answers. Their team may also see your name and e-mail address.")
                : t("Deine Antworten sieht, wer den Termin mit dir hat oder diese Buchungsseite verwaltet. Deinen Namen und deine E-Mail-Adresse sieht auch das Team dahinter.", "Those you meet and those who manage this booking page see your answers. Their team may also see your name and e-mail address.")}{" "}
              {offer.kept
                ? t("30 Tage nach dem Termin werden deine Antworten gelöscht. Name, E-Mail-Adresse und Telefonnummer werden als Kontakt gespeichert und bleiben.", "Your answers are deleted 30 days after the appointment. Your name, e-mail address and phone number are saved as a contact and stay.")
                : t("30 Tage nach dem Termin wird alles gelöscht.", "Everything is deleted 30 days after the appointment.")}
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

function Field({ id, label, required, children }: { id: string; label: string; required?: boolean; children: ReactNode }) {
  const t = useT();
  return (
    <div className={FIELD}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
        {!required && <small className="font-normal text-muted-foreground"> {t("(freiwillig)", "(optional)")}</small>}
      </label>
      {children}
    </div>
  );
}
function QuestionField({ id, question: q, value, onChange }: { id: string; question: Question; value: string; onChange: (value: string) => void }) {
  const t = useT();
  const common = { id, required: q.required, value, className: BOOKING_INPUT };
  return (
    <Field id={id} label={q.label} required={q.required}>
      {q.kind === "long" ? (
        <textarea {...common} rows={4} maxLength={2000} onChange={(e) => onChange(e.target.value)} />
      ) : q.kind === "choice" ? (
        <Select {...common} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t("Bitte wählen", "Please choose")}</option>
          {q.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      ) : (
        <input {...common} type={q.kind === "phone" ? "tel" : "text"} autoComplete={q.kind === "phone" ? "tel" : undefined} maxLength={q.kind === "phone" ? 40 : 300} onChange={(e) => onChange(e.target.value)} />
      )}
    </Field>
  );
}
