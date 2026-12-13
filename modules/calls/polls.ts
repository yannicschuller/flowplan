// Polls in a call (calls package). Moderators start them – single or
// multiple choice, optionally anonymous; everyone in the call votes,
// guests too, and changes their vote while it runs; everyone sees the
// result live. A moderator ends a poll; whatever still runs ends with the
// call. Then the result goes where the call belongs:
//
//   meeting            into the meeting's minutes page (modules/calls/
//                      recording.ts minutesPage – for a series the page of
//                      the occurrence), as a short section
//   channel / direct   as a chat message of the person who started it
//   page               nowhere – shown in the call only
//
// An anonymous poll stores no names: a vote is kept under a hash of the
// poll and the voter (so it can be changed, never read back to a person),
// and its result names nobody. The polls of a call are removed when it
// ends (after their results went out).
import { createHash } from "node:crypto";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, sql } from "drizzle-orm";
import { id as newId } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { callPollVotesTable } from "./db-schema/call-poll-votes";
import { callPollsTable } from "./db-schema/call-polls";
import type { Identity } from "@/modules/shared/types";
import { requireModerator, announce, participant, type CallRow } from "./store";
import { POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_QUESTION_MAX } from "./feature-rules";
import { type PollRow, optionsOf, publishResult } from "./poll-results";
export { type PollOptionView, type PollView, tally, pollsView, finishPolls, resultLines } from "./poll-results";

export { POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_QUESTION_MAX };
export const POLLS_MAX = 20;
export const POLLS_OPEN_MAX = 3;
export const POLL_TEXTS = {
  moderators: "Umfragen startet und beendet, wer diesen Anruf moderiert.",
  gone: "Diese Umfrage gibt es nicht mehr.",
  closed: "Diese Umfrage ist beendet.",
  tooMany: "In diesem Anruf gibt es schon viele Umfragen.",
  tooManyOpen: "Beende zuerst eine der laufenden Umfragen.",
  choice: "Wähle eine der Antworten.",
} as const;

const pollIdInput = z.uuid();
const choicesInput = (count: number) => z.array(z.number().int().min(0).max(count - 1)).max(POLL_OPTIONS_MAX);
export const pollInput = z.object({
  question: z.string().trim().min(1).max(POLL_QUESTION_MAX),
  options: z.array(z.string().trim().min(1).max(POLL_OPTION_MAX)).min(2).max(POLL_OPTIONS_MAX),
  multiple: z.boolean().default(false),
  anonymous: z.boolean().default(false),
});

// The key a vote is kept under: the voter's id, or for an anonymous poll a
// hash that cannot be read back to them.
export const voterKey = (poll: Pick<PollRow, "id" | "anonymous">, voterId: string) =>
  poll.anonymous ? `h:${createHash("sha256").update(`${poll.id}\0${voterId}`).digest("base64url")}` : voterId;

// One poll of a call.
const pollOf = async (pollId: string, callId: string): Promise<PollRow | undefined> =>
  (await orm.select().from(callPollsTable).where(and(eq(callPollsTable.id, pollId), eq(callPollsTable.call_id, callId))).limit(1))[0];

export async function startPoll(user: Identity, callId: string, clientId: string, body: Parameters<typeof pollInput.parse>[0], now = Date.now()) {
  const b = pollInput.parse(body);
  const { row } = await requireModerator(user, callId, clientId, POLL_TEXTS.moderators);
  const [counts] = await orm
    .select({ n: sql<number>`count(*)`, open: sql<number>`sum(case when ${callPollsTable.closed} = 0 then 1 else 0 end)` })
    .from(callPollsTable)
    .where(eq(callPollsTable.call_id, callId));
  if (Number(counts?.n) >= POLLS_MAX) throw new HttpError(429, POLL_TEXTS.tooMany);
  if (Number(counts?.open) >= POLLS_OPEN_MAX) throw new HttpError(409, POLL_TEXTS.tooManyOpen);
  const pollId = newId();
  await orm.insert(callPollsTable).values({
    id: pollId,
    call_id: callId,
    question: b.question,
    options: JSON.stringify(b.options),
    multiple: b.multiple ? 1 : 0,
    anonymous: b.anonymous ? 1 : 0,
    closed: 0,
    created_by: user.id,
    created_at: now,
  });
  await announce(row);
  return { id: pollId };
}

// A vote of someone in the call (`voter`: an account or a guest – the
// caller checked they are in it). Voting again replaces the earlier vote.
export async function castVote(row: CallRow, voter: { id: string; name: string }, pollId: Parameters<typeof pollIdInput.parse>[0], choices: Parameters<ReturnType<typeof choicesInput>["parse"]>[0], now = Date.now()) {
  const poll = await pollOf(pollIdInput.parse(pollId), row.id);
  if (!poll) throw new HttpError(404, POLL_TEXTS.gone);
  if (poll.closed) throw new HttpError(409, POLL_TEXTS.closed);
  const count = optionsOf(poll).length;
  const picked = [...new Set(choicesInput(count).parse(choices))].sort((a, b) => a - b);
  if (!picked.length || (!poll.multiple && picked.length !== 1)) throw new HttpError(400, POLL_TEXTS.choice);
  await orm
    .insert(callPollVotesTable)
    .values({ poll_id: poll.id, voter: voterKey(poll, voter.id), name: poll.anonymous ? null : voter.name.slice(0, 200), choices: JSON.stringify(picked), at: now })
    .onConflictDoUpdate({
      target: [callPollVotesTable.poll_id, callPollVotesTable.voter],
      set: { name: sql`excluded.name`, choices: sql`excluded.choices`, at: sql`excluded.at` },
    });
  await announce(row);
  return { ok: true, choices: picked };
}
export async function votePoll(user: Identity, callId: string, clientId: string, pollId: Parameters<typeof castVote>[2], choices: Parameters<typeof castVote>[3]) {
  // Everyone in the call votes – listeners of a webinar too.
  const { row } = await participant(user, callId, clientId);
  return await castVote(row, { id: user.id, name: user.name }, pollId, choices);
}

export async function closePoll(user: Identity, callId: string, clientId: string, pollId: Parameters<typeof pollIdInput.parse>[0], now = Date.now()) {
  const { row } = await requireModerator(user, callId, clientId, POLL_TEXTS.moderators);
  const poll = await pollOf(pollIdInput.parse(pollId), callId);
  if (!poll) throw new HttpError(404, POLL_TEXTS.gone);
  if (!poll.closed) {
    await orm.update(callPollsTable).set({ closed: 1, closed_at: now }).where(and(eq(callPollsTable.id, poll.id), eq(callPollsTable.closed, 0)));
    await publishResult(row, poll.id);
  }
  await announce(row);
  return { ok: true };
}
