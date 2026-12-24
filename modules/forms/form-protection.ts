// Spam protection of anonymous public forms (#847) – forms anyone with the
// link can answer without an account. Forms for members only, and public
// forms that ask for a sign-in, are not affected.
//
//   proof-of-work   the form page fetches a challenge (GET
//                   /api/forms/<token>/challenge): signed with a key of
//                   this instance (modules/platform/secret-box.ts), bound to the form,
//                   valid ten minutes. The browser solves it while the
//                   person fills in the form (modules/forms/form-pow.ts); the answer
//                   carries the solution. Each challenge is taken once
//                   (form_challenges, in the database so every instance
//                   of a cluster knows it).
//   honeypot        a field people never see; answers with it filled are
//                   dropped, with the normal success response.
//   minimum time    an answer sent less than three seconds after its
//                   challenge was issued is refused (the form page waits
//                   out the rest itself, so only scripts see the refusal).
//   per sender      a few answers per form and ten minutes from one
//                   address (ANSWER_LIMITS in
//                   modules/database-model/form-settings.ts). Kept as
//                   keyed hashes (ipKey()) for the ten minutes, never the
//                   address itself.
//   per hour        answers per form and hour: ANSWER_LIMITS instead of
//                   the FORM_ANSWERS_PER_HOUR of other forms.
//
// Refused answers are counted per form, reason and day (form_blocked, kept
// eight days); the form's share settings show the last seven days.
import { isCellText } from "@/modules/database-model/empty-value";
import { isOneOf } from "@/modules/shared/is-one-of";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, count, eq, gt, gte, lt, lte, sql } from "drizzle-orm";
import { changes, orm } from "@/modules/platform/orm";
import { signValue, validSignature } from "@/modules/platform/secret-box";
import { ipKey } from "@/modules/auth/security-events";
import { leadingZeroBits, NONCE_PATTERN, powInput } from "./form-pow";
import { formBlockedTable } from "./db-schema/form-blocked";
import { formChallengesTable } from "./db-schema/form-challenges";
import { formSendersTable } from "./db-schema/form-senders";
import { protectedForm } from "@/modules/database-model/form-settings";

export const FORM_POW_BITS = 16;
export const CHALLENGE_TTL_MS = 10 * 60_000;
export const MIN_ANSWER_MS = 3_000;
const SENDER_WINDOW_MS = 10 * 60_000;
const BLOCKED_DAYS = 7;
const DAY = 86_400_000;

export const blockReasons = ["pow", "honeypot", "fast", "rate"] as const;
export type BlockReason = (typeof blockReasons)[number];

// A refusal that counts for the form's blocked answers.
export class BlockedAnswer extends HttpError {
  constructor(
    public reason: BlockReason,
    status: number,
    message: string,
  ) {
    super(status, message);
  }
}
export const POW_FAILED = "Die Sicherheitsprüfung des Formulars ist fehlgeschlagen. Bitte lade die Seite neu und sende noch einmal.";
export const TOO_FAST = "Bitte warte einen Moment und sende noch einmal.";
export const SENDER_LIMIT = "Du hast diesem Formular gerade mehrere Antworten geschickt. Bitte versuche es in ein paar Minuten noch einmal.";
export const FORM_BUSY = "Dieses Formular hat gerade viele Antworten erhalten. Bitte später erneut versuchen.";
const refused = (reason: BlockReason, status: number, message: string) => new BlockedAnswer(reason, status, message);

/* ---------- Challenges ---------- */

const PURPOSE = "form-challenge";
const payloadSchema = z.object({
  i: z.string().regex(/^[A-Za-z0-9_-]{16,32}$/),
  f: z.string().min(1).max(100),
  d: z.number().int().min(1).max(32),
  t: z.number().int().positive(),
});
export type Challenge = z.infer<typeof payloadSchema>;

// "<payload>.<signature>", both base64url.
export function issueChallenge(token: string, now = Date.now(), bits = FORM_POW_BITS) {
  const payload: Challenge = { i: randomBytes(16).toString("base64url"), f: token, d: bits, t: now };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return {
    challenge: `${body}.${signValue(PURPOSE, body)}`,
    difficulty: bits,
    expiresAt: now + CHALLENGE_TTL_MS,
    // The same as a duration, for browsers whose clock is off.
    expiresIn: CHALLENGE_TTL_MS,
    // How long the page waits at least before sending (ms).
    minDelay: MIN_ANSWER_MS,
  };
}

// The challenge's content when it is ours, for this form, not expired and
// at least as hard as asked now; otherwise null.
export function readChallenge(challenge: Parameters<typeof isCellText>[0], token: string, now = Date.now()): Challenge | null {
  if (!isCellText(challenge) || challenge.length > 400) return null;
  const [body, signature, ...rest] = challenge.split(".");
  if (!body || !signature || rest.length || !validSignature(PURPOSE, body, signature)) return null;
  let payload: Challenge;
  try {
    payload = payloadSchema.parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
  } catch {
    return null;
  }
  if (payload.f !== token || payload.d < FORM_POW_BITS) return null;
  // Issued in the future (clock of another instance) by more than a little
  // or past its validity.
  if (payload.t > now + 60_000 || now - payload.t > CHALLENGE_TTL_MS) return null;
  return payload;
}

export function solves(challenge: string, nonce: Parameters<typeof isCellText>[0], bits: number) {
  if (!isCellText(nonce) || !NONCE_PATTERN.test(nonce)) return false;
  return leadingZeroBits(createHash("sha256").update(powInput(challenge, nonce), "utf8").digest()) >= bits;
}

/* ---------- The checks of an answer ---------- */

export const proofSchema = z.object({ challenge: z.string().max(400), nonce: z.string().max(16) });
export type AnswerGuard = { challenge: Challenge; sender: string };

type AnonymousAnswer = {
  token: string;
  proof: unknown;
  honeypot: unknown;
  address: string;
  perSender: number;
  now?: number;
};

export const honeypotFilled = (value: AnonymousAnswer["honeypot"]) => isCellText(value) ? !!value.trim() : !!value;

// Before the answer is stored. Returns null when the honeypot is filled
// (drop the answer, answer as if it was stored); throws BlockedAnswer.
export async function checkAnonymousAnswer(input: AnonymousAnswer): Promise<AnswerGuard | null> {
  const now = input.now ?? Date.now();
  if (honeypotFilled(input.honeypot)) {
    await recordBlocked(input.token, "honeypot", now);
    return null;
  }
  const proof = proofSchema.safeParse(input.proof);
  const challenge = proof.success ? readChallenge(proof.data.challenge, input.token, now) : null;
  if (!proof.success || !challenge || !solves(proof.data.challenge, proof.data.nonce, challenge.d))
    throw refused("pow", 400, POW_FAILED);
  if (now - challenge.t < MIN_ANSWER_MS) throw refused("fast", 429, TOO_FAST);
  const sender = await ipKey(`form-sender:${input.token}`, input.address);
  if (sender && (await senderAnswers(input.token, sender, now)) >= input.perSender) throw refused("rate", 429, SENDER_LIMIT);
  return { challenge, sender };
}

export async function senderAnswers(token: string, sender: string, now = Date.now()) {
  const [row] = await orm
    .select({ n: count() })
    .from(formSendersTable)
    .where(and(eq(formSendersTable.form_token, token), eq(formSendersTable.sender, sender), gt(formSendersTable.at, now - SENDER_WINDOW_MS)));
  return Number(row?.n || 0);
}

// Uses a challenge up; false: it was used before. Inside the transaction that
// stores what it was solved for, so it is undone when storing fails.
export async function takeChallenge(challenge: Pick<AnswerGuard["challenge"], "i" | "t">): Promise<boolean> {
  return !!(await changes(
    orm
      .insert(formChallengesTable)
      .values({ id: challenge.i, expires: challenge.t + CHALLENGE_TTL_MS })
      .onConflictDoNothing({ target: formChallengesTable.id }),
  ));
}
// Inside the transaction that stores the answer: the challenge is used up
// and the sender counted – both undone when storing fails.
export async function takeAnonymousAnswer(token: string, guard: AnswerGuard, now = Date.now()) {
  if (!(await takeChallenge(guard.challenge))) throw refused("pow", 400, POW_FAILED);
  if (guard.sender) {
    await orm.delete(formSendersTable).where(and(eq(formSendersTable.form_token, token), lte(formSendersTable.at, now - SENDER_WINDOW_MS)));
    await orm.insert(formSendersTable).values({ form_token: token, sender: guard.sender, at: now });
  }
}

/* ---------- Counters ---------- */

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

export async function recordBlocked(token: string, reason: BlockReason, now = Date.now()) {
  await orm
    .insert(formBlockedTable)
    .values({ form_token: token, day: dayOf(now), reason, n: 1 })
    .onConflictDoUpdate({
      target: [formBlockedTable.form_token, formBlockedTable.day, formBlockedTable.reason],
      set: { n: sql`${formBlockedTable.n} + 1` },
    });
}

export type BlockedAnswers = Awaited<ReturnType<typeof blockedAnswers>>;
// Blocked answers of the last seven days (today included), per reason.
export async function blockedAnswers(token: string, now = Date.now()) {
  const counts = { pow: 0, honeypot: 0, fast: 0, rate: 0 } satisfies Record<BlockReason, number>;
  const rows = await orm
    .select({ reason: formBlockedTable.reason, n: sql<number | string | null>`sum(${formBlockedTable.n})` })
    .from(formBlockedTable)
    .where(and(eq(formBlockedTable.form_token, token), gte(formBlockedTable.day, dayOf(now - (BLOCKED_DAYS - 1) * DAY))))
    .groupBy(formBlockedTable.reason);
  for (const row of rows) if (isOneOf(blockReasons, row.reason)) counts[row.reason] = Number(row.n);
  return { ...counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}

// The leader's sweep (modules/admin/admin-ops.ts): used challenges past their
// validity, senders past their window, counters past their week.
export async function sweepFormProtection(now = Date.now()) {
  await orm.delete(formChallengesTable).where(lt(formChallengesTable.expires, now));
  await orm.delete(formSendersTable).where(lte(formSendersTable.at, now - SENDER_WINDOW_MS));
  await orm.delete(formBlockedTable).where(lt(formBlockedTable.day, dayOf(now - BLOCKED_DAYS * DAY)));
}

// The form's settings as the database page sends them: with the blocked
// answers for those who may change the form (owners and editors), when it
// is protected.
export async function withBlockedAnswers<T extends { token: string; anonymous: number; internal: number }>(
  form: T | null,
  role: string | null | undefined,
): Promise<(T & { blocked?: BlockedAnswers }) | null> {
  if (!form || !role || role === "viewer" || !protectedForm(form)) return form;
  return { ...form, blocked: await blockedAnswers(form.token) };
}
