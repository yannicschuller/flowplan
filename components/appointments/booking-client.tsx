"use client";
// Booking an appointment (#1655, /book/<page>/<type>): a free time, then
// who one is and the member's questions, then what happens next. The time
// is only held here; the click in the e-mail makes it firm (unless the
// type does without). No account, no cookie.
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CalendarCheck, CaretLeft, EnvelopeSimple } from "@phosphor-icons/react";
import type { PublicOffer } from "@/lib/appointments/book";
import type { EmbedView } from "@/lib/appointments/embed";
import type { Question } from "@/lib/appointments/config";
import { prefillOf } from "@/lib/appointments/prefill";
import { PHONE_QUESTION, type AfterBooking as After } from "@/lib/appointments/shared";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { FormHoneypot, useFormProof } from "../form-proof";
import { useT } from "../i18n";
import { Select } from "../select";
import { browserZone, formatWhen } from "../scheduling/meeting-format";
import { AfterBooking } from "./after-booking";
import { ask, AskError } from "./ask";
import { BookingHead } from "./booking-head";
import { BookingPeople } from "./booking-people";
import { SlotPicker } from "./slot-picker";

// `link`: the token of a one-time link (#1667) the visitor came with.
// `embed`: shown on another website (#1657), maybe this type alone.
export function BookingClient({ offer, link, embed }: { offer: PublicOffer; link?: string; embed?: EmbedView | null }) {
  const t = useT();
  const id = useId();
  const query = link ? `link=${encodeURIComponent(link)}` : `page=${encodeURIComponent(offer.page.slug)}&type=${encodeURIComponent(offer.type.slug)}`;
  const spam = useFormProof(query, true, `/api/book/challenge?${query}`);
  const [zone, setZone] = useState<string | null>(null);
  const [start, setStart] = useState<number | null>(null);
  // The time as the history's listener sees it.
  const picked = useRef(start);
  picked.current = start;
  // The time chosen last, also when it was taken meanwhile.
  const [chosen, setChosen] = useState<number | null>(null);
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
  // The browser's zone, known once the page runs there.
  useEffect(() => setZone(browserZone()), []);
  // Filled in by the link (#1667), always shown and editable in the form. The
  // address goes on without it: nothing of it stays in the history.
  useEffect(() => {
    if (!window.location.hash) return;
    const given = prefillOf(window.location.hash, offer);
    setName((x) => x || given.name);
    setEmail((x) => x || given.email);
    setAnswers((x) => ({ ...given.answers, ...x }));
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, [offer]);
  // The form is a step of its own in the browser's history: "Back" returns
  // to the times instead of leaving the page. Next's own state of the entry
  // is kept.
  const inForm = useRef(false);
  useEffect(() => {
    const moved = (e: PopStateEvent) => {
      inForm.current = !!(e.state as { bookingForm?: boolean } | null)?.bookingForm;
      setStep((now) => (now === "held" || now === "confirmed" ? now : inForm.current && picked.current !== null ? "details" : "time"));
    };
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, []);
  const toForm = () => {
    if (!inForm.current) window.history.pushState({ ...window.history.state, bookingForm: true }, "");
    inForm.current = true;
    setStep("details");
  };
  const toTimes = () => (inForm.current ? window.history.back() : setStep("time"));
  // A new step is read out from its heading; back at the times it is the
  // picker's, once they are loaded.
  useEffect(() => {
    if (step !== "time") heading.current?.focus();
  }, [step]);
  const load = useCallback(async (from: number, to: number) => (await ask<{ starts: number[] }>(`slots?${query}&from=${from}&to=${to}`)).starts, [query]);
  const when = start !== null && zone ? formatWhen(start, offer.type.duration, zone, LOCALE_TAG) : "";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (start === null || !zone || busy) return;
    setBusy(true);
    setError(null);
    try {
      const proof = await spam.proof();
      const { state, after } = await ask<{ state: "held" | "confirmed"; after?: After }>("request", { ...(link ? { link } : { page: offer.page.slug, type: offer.type.slug }), start, name, email, timeZone: zone, answers, proof, website: honeypot.current?.value ?? "" });
      spam.done(proof);
      setAfter(after ?? null);
      setStep(state);
    } catch (x) {
      setError((x as Error).message);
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
  const head = (
    <BookingHead
      host={offer.page.name}
      title={offer.type.name}
      color={offer.type.color}
      duration={offer.type.duration}
      place={offer.type.place}
      back={
        step === "time" && !link && !embed?.one ? (
          <a className="booking-back" href={`/book/${offer.page.slug}${embed?.query ?? ""}`}>
            <CaretLeft size={14} aria-hidden /> {t("Alle Termine", "All appointments")}
          </a>
        ) : undefined
      }
    />
  );
  // A team's members, where its page shows them (#1656).
  const people = offer.people && <BookingPeople page={offer.page.slug} title={offer.together ? t("Mit dabei sind", "It is with") : t("Mit einer dieser Personen", "With one of these people")} people={offer.people} />;
  if (step === "held" || step === "confirmed")
    return (
      <>
        {head}
        <section className="booking-done">
          {step === "held" ? <EnvelopeSimple size={32} aria-hidden /> : <CalendarCheck size={32} aria-hidden />}
          <h2 ref={heading} tabIndex={-1}>
            {step === "held" ? t("Fast fertig: Bestätige deinen Termin", "Almost done: confirm your appointment") : t("Dein Termin ist gebucht", "Your appointment is booked")}
          </h2>
          <p>
            <strong>{when}</strong>
          </p>
          <p>
            {step === "held"
              ? t(`Wir haben dir eine E-Mail an ${email} geschickt. Öffne den Link darin und bestätige. Die Zeit ist 15 Minuten für dich reserviert.`, `We sent an e-mail to ${email}. Open the link in it and confirm. The time is held for you for 15 minutes.`)
              : t(`Die Einzelheiten stehen in der E-Mail an ${email}. Dort kannst du den Termin auch verschieben oder absagen.`, `The details are in the e-mail to ${email}. You can also move or cancel the appointment there.`)}
          </p>
          <AfterBooking after={after} />
        </section>
      </>
    );
  return (
    <>
      {head}
      {step === "time" && offer.type.description && <p className="booking-text">{offer.type.description}</p>}
      {step === "time" && people}
      {error && (
        <p role="alert" className="booking-error">
          {error}
        </p>
      )}
      {step === "time" ? (
        zone ? (
          <SlotPicker
            key={round}
            load={load}
            zone={zone}
            onZone={setZone}
            lastDay={offer.lastDay}
            start={start}
            back={chosen}
            onPick={(ms) => {
              setStart(ms);
              setChosen(ms);
              setError(null);
              toForm();
            }}
          />
        ) : (
          <p role="status">{t("Freie Zeiten werden geladen …", "Loading free times …")}</p>
        )
      ) : (
        <form className="booking-form" onSubmit={(e) => void submit(e)}>
          <h2 ref={heading} tabIndex={-1}>
            {when}
          </h2>
          <button type="button" className="text-button booking-change" onClick={toTimes}>
            {t("Andere Zeit wählen", "Choose another time")}
          </button>
          <Field id={`${id}-name`} label={t("Dein Name", "Your name")} required>
            <input id={`${id}-name`} required maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field id={`${id}-email`} label={t("Deine E-Mail-Adresse", "Your e-mail address")} required>
            <input id={`${id}-email`} type="email" required maxLength={254} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {offer.asksPhone && <QuestionField id={`${id}-phone`} question={{ id: PHONE_QUESTION, label: t("Unter welcher Nummer erreichen wir dich?", "Which number can we reach you on?"), kind: "phone", required: true, options: [] }} value={answers[PHONE_QUESTION] ?? ""} onChange={set(PHONE_QUESTION)} />}
          {offer.questions.map((q) => (
            <QuestionField key={q.id} id={`${id}-q-${q.id}`} question={q} value={answers[q.id] ?? ""} onChange={set(q.id)} />
          ))}
          <FormHoneypot inputRef={honeypot} />
          <p className="booking-note">
            {offer.together === undefined
              ? t("Deine Antworten sieht nur, wer den Termin mit dir hat. Deinen Namen und deine E-Mail-Adresse sieht auch das Team dahinter.", "Only the person you meet sees your answers. Their team may also see your name and e-mail address.")
              : t("Deine Antworten sieht, wer den Termin mit dir hat oder diese Buchungsseite verwaltet. Deinen Namen und deine E-Mail-Adresse sieht auch das Team dahinter.", "Those you meet and those who manage this booking page see your answers. Their team may also see your name and e-mail address.")}{" "}
            {offer.kept
              ? t("30 Tage nach dem Termin werden deine Antworten gelöscht. Name, E-Mail-Adresse und Telefonnummer werden als Kontakt gespeichert und bleiben.", "Your answers are deleted 30 days after the appointment. Your name, e-mail address and phone number are saved as a contact and stay.")
              : t("30 Tage nach dem Termin wird alles gelöscht.", "Everything is deleted 30 days after the appointment.")}
          </p>
          <button type="submit" className="button primary booking-submit" disabled={busy}>
            {busy ? t("Wird gesendet …", "Sending …") : offer.confirm ? t("Termin anfragen", "Request appointment") : t("Termin buchen", "Book appointment")}
          </button>
        </form>
      )}
    </>
  );
}

function Field({ id, label, required, children }: { id: string; label: string; required?: boolean; children: ReactNode }) {
  const t = useT();
  return (
    <div className="booking-field">
      <label htmlFor={id}>
        {label}
        {!required && <small> {t("(freiwillig)", "(optional)")}</small>}
      </label>
      {children}
    </div>
  );
}
function QuestionField({ id, question: q, value, onChange }: { id: string; question: Question; value: string; onChange: (value: string) => void }) {
  const t = useT();
  const common = { id, required: q.required, value };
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
