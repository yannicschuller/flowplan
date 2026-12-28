// Name, e-mail address and answers filled in by the link (#1667):
//
//   /book/anna/introduction#name=Eva&email=eva@example.com&phone=…&q1=…&q2=…
//
// After the "#", so they never leave the browser: no server, proxy or log
// sees them before the visitor sends the form. q1 is the first question. A
// value the field would not take is left out; the form checks what is sent
// like anything typed. Pure (tests/appointments-extras.test.ts).
import { validPhone, type Question } from "./config";
import { APPOINTMENT_LIMITS, PHONE_QUESTION } from "./shared";

// What the form would take: a wrong address stays out like a wrong number.
const emailOf = (value: string) => (/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(value) ? value : "");

export type Prefill = { name: string; email: string; answers: Record<string, string> };
// One line, without control characters.
const line = (value: string | null, max: number) =>
  (value ?? "")
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim()
    .slice(0, max);
export function prefillOf(hash: string, offer: { questions: Question[]; asksPhone: boolean }): Prefill {
  const given = new URLSearchParams(hash.replace(/^#/, ""));
  const answers: Record<string, string> = {};
  const phone = line(given.get("phone"), 40);
  if (offer.asksPhone && validPhone(phone)) answers[PHONE_QUESTION] = phone;
  offer.questions.forEach((q, i) => {
    const raw = given.get(`q${i + 1}`);
    if (!raw) return;
    const value = q.kind === "long" ? raw.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n]/gu, "").trim().slice(0, APPOINTMENT_LIMITS.answer) : line(raw, q.kind === "phone" ? 40 : 300);
    if (value && (q.kind !== "choice" || q.options.includes(value)) && (q.kind !== "phone" || validPhone(value))) answers[q.id] = value;
  });
  return { name: line(given.get("name"), 120), email: emailOf(line(given.get("email"), 254)), answers };
}
