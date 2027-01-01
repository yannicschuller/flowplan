// Polls in a call (calls package). Moderators start them – single or
// multiple choice, optionally anonymous; everyone in the call votes,
// guests too, and changes their vote while it runs; everyone sees the
// result live. A moderator ends a poll; whatever still runs ends with the
// call. Then the result goes where the call belongs:
//
//   meeting            into the meeting's minutes page (lib/calls/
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
import { HttpError } from "../auth";
import { all, id as newId, one, run } from "../db";
import type { Identity } from "../types";
import { announce, participant, type CallRow } from "./store";

import { POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_QUESTION_MAX } from "./feature-rules";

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

export type PollOptionView = { text: string; votes: number; voters?: string[] };
export type PollView = {
  id: string;
  question: string;
  options: PollOptionView[];
  multiple: boolean;
  anonymous: boolean;
  closed: boolean;
  by: string | null;
  // How many voted (a person counts once, whatever they chose).
  voters: number;
  at: number;
};
type PollRow = { id: string; call_id: string; question: string; options: string; multiple: number; anonymous: number; closed: number; created_by: string | null; created_at: number; closed_at: number | null };

export const pollInput = z.object({
  question: z.string().trim().min(1).max(POLL_QUESTION_MAX),
  options: z.array(z.string().trim().min(1).max(POLL_OPTION_MAX)).min(2).max(POLL_OPTIONS_MAX),
  multiple: z.boolean().default(false),
  anonymous: z.boolean().default(false),
});

const optionsOf = (row: Pick<PollRow, "options">): string[] => {
  try {
    const list = JSON.parse(row.options) as unknown;
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
};
const choicesOf = (value: string): number[] => {
  try {
    const list = JSON.parse(value) as unknown;
    return Array.isArray(list) ? list.filter((n): n is number => Number.isInteger(n)) : [];
  } catch {
    return [];
  }
};
// The key a vote is kept under: the voter's id, or for an anonymous poll a
// hash that cannot be read back to them.
export const voterKey = (poll: Pick<PollRow, "id" | "anonymous">, voterId: string) =>
  poll.anonymous ? `h:${createHash("sha256").update(`${poll.id}\0${voterId}`).digest("base64url")}` : voterId;

// The tally of a poll, pure (tests): votes per option, names only where
// the poll is not anonymous.
export function tally(options: string[], votes: { choices: number[]; name: string | null }[], anonymous: boolean): { options: PollOptionView[]; voters: number } {
  const out: PollOptionView[] = options.map((text) => ({ text, votes: 0, ...(anonymous ? {} : { voters: [] as string[] }) }));
  for (const v of votes)
    for (const c of new Set(v.choices)) {
      const o = out[c];
      if (!o) continue;
      o.votes++;
      if (!anonymous && v.name) o.voters!.push(v.name);
    }
  return { options: out, voters: votes.length };
}

export async function pollsView(callId: string): Promise<PollView[]> {
  const polls = await all<PollRow & { by_name: string | null }>(
    "SELECT p.*,u.name by_name FROM call_polls p LEFT JOIN users u ON u.id=p.created_by WHERE p.call_id=? ORDER BY p.created_at,p.id",
    callId,
  );
  const out: PollView[] = [];
  for (const p of polls) {
    const votes = await all<{ choices: string; name: string | null }>("SELECT choices,name FROM call_poll_votes WHERE poll_id=? ORDER BY at", p.id);
    const t = tally(
      optionsOf(p),
      votes.map((v) => ({ choices: choicesOf(v.choices), name: v.name })),
      !!p.anonymous,
    );
    out.push({ id: p.id, question: p.question, options: t.options, multiple: !!p.multiple, anonymous: !!p.anonymous, closed: !!p.closed, by: p.by_name?.slice(0, 200) ?? null, voters: t.voters, at: p.created_at });
  }
  return out;
}

async function moderator(user: Identity, callId: string, clientId: string) {
  const p = await participant(user, callId, clientId);
  if (!p.member.moderator || p.right !== "speak") throw new HttpError(403, POLL_TEXTS.moderators);
  return p;
}

export async function startPoll(user: Identity, callId: string, clientId: string, body: unknown, now = Date.now()) {
  const b = pollInput.parse(body);
  const { row } = await moderator(user, callId, clientId);
  const counts = await one<{ n: number; open: number }>("SELECT COUNT(*) n,SUM(CASE WHEN closed=0 THEN 1 ELSE 0 END) open FROM call_polls WHERE call_id=?", callId);
  if (Number(counts?.n) >= POLLS_MAX) throw new HttpError(429, POLL_TEXTS.tooMany);
  if (Number(counts?.open) >= POLLS_OPEN_MAX) throw new HttpError(409, POLL_TEXTS.tooManyOpen);
  const pollId = newId();
  await run(
    "INSERT INTO call_polls(id,call_id,question,options,multiple,anonymous,closed,created_by,created_at) VALUES(?,?,?,?,?,?,0,?,?)",
    pollId,
    callId,
    b.question,
    JSON.stringify(b.options),
    b.multiple ? 1 : 0,
    b.anonymous ? 1 : 0,
    user.id,
    now,
  );
  await announce(row);
  return { id: pollId };
}

// A vote of someone in the call (`voter`: an account or a guest – the
// caller checked they are in it). Voting again replaces the earlier vote.
export async function castVote(row: CallRow, voter: { id: string; name: string }, pollId: unknown, choices: unknown, now = Date.now()) {
  const poll = await one<PollRow>("SELECT * FROM call_polls WHERE id=? AND call_id=?", z.uuid().parse(pollId), row.id);
  if (!poll) throw new HttpError(404, POLL_TEXTS.gone);
  if (poll.closed) throw new HttpError(409, POLL_TEXTS.closed);
  const count = optionsOf(poll).length;
  const picked = [...new Set(z.array(z.number().int().min(0).max(count - 1)).max(POLL_OPTIONS_MAX).parse(choices))].sort((a, b) => a - b);
  if (!picked.length || (!poll.multiple && picked.length !== 1)) throw new HttpError(400, POLL_TEXTS.choice);
  await run(
    "INSERT INTO call_poll_votes(poll_id,voter,name,choices,at) VALUES(?,?,?,?,?) ON CONFLICT(poll_id,voter) DO UPDATE SET name=excluded.name,choices=excluded.choices,at=excluded.at",
    poll.id,
    voterKey(poll, voter.id),
    poll.anonymous ? null : voter.name.slice(0, 200),
    JSON.stringify(picked),
    now,
  );
  await announce(row);
  return { ok: true, choices: picked };
}
export async function votePoll(user: Identity, callId: string, clientId: string, pollId: unknown, choices: unknown) {
  // Everyone in the call votes – listeners of a webinar too.
  const { row } = await participant(user, callId, clientId);
  return await castVote(row, { id: user.id, name: user.name }, pollId, choices);
}

export async function closePoll(user: Identity, callId: string, clientId: string, pollId: unknown, now = Date.now()) {
  const { row } = await moderator(user, callId, clientId);
  const poll = await one<PollRow>("SELECT * FROM call_polls WHERE id=? AND call_id=?", z.uuid().parse(pollId), callId);
  if (!poll) throw new HttpError(404, POLL_TEXTS.gone);
  if (!poll.closed) {
    await run("UPDATE call_polls SET closed=1,closed_at=? WHERE id=? AND closed=0", now, poll.id);
    await publishResult(row, poll.id);
  }
  await announce(row);
  return { ok: true };
}

// The call ended: what still runs ends, its result goes out; the call's
// polls are removed (results that went out are kept where they went).
export async function finishPolls(row: CallRow, now = Date.now()) {
  const open = await all<{ id: string }>("SELECT id FROM call_polls WHERE call_id=? AND closed=0", row.id);
  for (const p of open) {
    await run("UPDATE call_polls SET closed=1,closed_at=? WHERE id=?", now, p.id);
    await publishResult(row, p.id);
  }
  await run("DELETE FROM call_polls WHERE call_id=?", row.id);
}

// The result as text, in the content's language (pure, tests).
export function resultLines(poll: Pick<PollView, "question" | "options" | "voters" | "anonymous" | "multiple">, ct: (de: string, en: string) => string) {
  const lines = poll.options.map((o) => {
    const share = poll.voters ? Math.round((o.votes / poll.voters) * 100) : 0;
    const names = !poll.anonymous && o.voters?.length ? ` (${o.voters.join(", ")})` : "";
    return `${o.text}: ${o.votes} (${share} %)${names}`;
  });
  const what = [poll.anonymous ? ct("anonym", "anonymous") : "", poll.multiple ? ct("Mehrfachauswahl", "multiple choice") : ""].filter(Boolean).join(", ");
  const head = `${ct("Umfrage", "Poll")}: ${poll.question}`;
  const votes = poll.voters === 1 ? ct("1 Stimme", "1 vote") : ct(`${poll.voters} Stimmen`, `${poll.voters} votes`);
  const foot = [votes, what].filter(Boolean).join(" · ");
  return { head, lines, foot };
}

// The person who started the poll, as an identity of their own (they may
// have left the call).
async function starterOf(pollId: string): Promise<Identity | null> {
  const p = await one<{ created_by: string | null }>("SELECT created_by FROM call_polls WHERE id=?", pollId);
  if (!p?.created_by) return null;
  const u = await one<{ id: string; name: string; email: string | null; disabled: number }>("SELECT id,name,email,disabled FROM users WHERE id=?", p.created_by);
  if (!u || u.disabled) return null;
  return { id: u.id, name: u.name, email: u.email ?? "", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}

// Into the minutes (meetings) or the conversation (channels, direct
// messages); never failing the call's change.
async function publishResult(row: CallRow, pollId: string) {
  try {
    const poll = (await pollsView(row.id)).find((p) => p.id === pollId);
    const user = await starterOf(pollId);
    if (!poll || !user) return;
    const { ct } = await import("../content-locale");
    const r = resultLines(poll, ct);
    if (row.context_kind === "meeting") {
      const { minutesPage } = await import("./recording");
      const { isEncryptedPage } = await import("../e2ee-server");
      const pageId = await minutesPage(row.context_id, row.started_at, user);
      const page = await one<{ space_id: string; kind: string }>("SELECT space_id,kind FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
      if (!page || page.kind !== "document" || (await isEncryptedPage(page))) return;
      const esc = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      const { appendHtml } = await import("../ai/actions");
      await appendHtml(user, pageId, `<h3>${esc(r.head)}</h3><ul>${r.lines.map((l) => `<li><p>${esc(l)}</p></li>`).join("")}</ul><p>${esc(r.foot)}</p>`);
    } else if (row.context_kind === "channel" || row.context_kind === "direct") {
      const { sendMessage } = await import("../chat");
      await sendMessage(user, { channelId: row.context_id, text: [`**${r.head}**`, ...r.lines.map((l) => `- ${l}`), `_${r.foot}_`].join("\n") });
    }
  } catch (error) {
    console.error("Call poll result", (error as Error)?.message || error);
  }
}

