// Read poll totals and publish the result when the poll or its call ends.
import { errorMessage } from "@/modules/platform/error-message";
import type { PollOptionView, PollView } from "@/modules/document-model/call-view";
export type { PollOptionView, PollView } from "@/modules/document-model/call-view";
import { and, asc, eq, getTableColumns, isNull } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { usersTable } from "@/modules/platform/db-schema/users";
import { callPollVotesTable } from "./db-schema/call-poll-votes";
import { callPollsTable } from "./db-schema/call-polls";
import type { Identity } from "@/modules/shared/types";
import type { CallRow } from "@/modules/calls/call-row-types";
import { registeredCallConversation } from "./call-context-registry";

export type PollRow = { id: string; call_id: string; question: string; options: string; multiple: number; anonymous: number; closed: number; created_by: string | null; created_at: number; closed_at: number | null };

export const optionsOf = (row: Pick<PollRow, "options">): string[] => {
  try {
    const list: unknown = JSON.parse(row.options);
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
};

const choicesOf = (value: string): number[] => {
  try {
    const list: unknown = JSON.parse(value);
    return Array.isArray(list) ? list.filter((n): n is number => Number.isInteger(n)) : [];
  } catch {
    return [];
  }
};

// The tally of a poll, pure (tests): votes per option, names only where
// the poll is not anonymous.
export function tally(options: string[], votes: { choices: number[]; name: string | null }[], anonymous: boolean) {
  const out: PollOptionView[] = options.map((text) => ({ text, votes: 0, ...(!anonymous && { voters: [] }) }));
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
  const polls = await orm
    .select({ ...getTableColumns(callPollsTable), by_name: usersTable.name })
    .from(callPollsTable)
    .leftJoin(usersTable, eq(usersTable.id, callPollsTable.created_by))
    .where(eq(callPollsTable.call_id, callId))
    .orderBy(asc(callPollsTable.created_at), asc(callPollsTable.id));
  const out: PollView[] = [];
  for (const p of polls) {
    const votes = await orm
      .select({ choices: callPollVotesTable.choices, name: callPollVotesTable.name })
      .from(callPollVotesTable)
      .where(eq(callPollVotesTable.poll_id, p.id))
      .orderBy(asc(callPollVotesTable.at));
    const t = tally(
      optionsOf(p),
      votes.map((v) => ({ choices: choicesOf(v.choices), name: v.name })),
      !!p.anonymous,
    );
    out.push({ id: p.id, question: p.question, options: t.options, multiple: !!p.multiple, anonymous: !!p.anonymous, closed: !!p.closed, by: p.by_name?.slice(0, 200) ?? null, voters: t.voters, at: p.created_at });
  }
  return out;
}

// The call ended: what still runs ends, its result goes out; the call's
// polls are removed (results that went out are kept where they went).
export async function finishPolls(row: CallRow, now = Date.now()) {
  const open = await orm.select({ id: callPollsTable.id }).from(callPollsTable).where(and(eq(callPollsTable.call_id, row.id), eq(callPollsTable.closed, 0)));
  for (const p of open) {
    await orm.update(callPollsTable).set({ closed: 1, closed_at: now }).where(eq(callPollsTable.id, p.id));
    await publishResult(row, p.id);
  }
  await orm.delete(callPollsTable).where(eq(callPollsTable.call_id, row.id));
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
  const foot = ct(`${poll.voters} Stimme(n)${what ? ` · ${what}` : ""}`, `${poll.voters} vote(s)${what ? ` · ${what}` : ""}`);
  return { head, lines, foot };
}

// The person who started the poll, as an identity of their own (they may
// have left the call).
async function starterOf(pollId: string): Promise<Identity | null> {
  const [p] = await orm.select({ created_by: callPollsTable.created_by }).from(callPollsTable).where(eq(callPollsTable.id, pollId)).limit(1);
  if (!p?.created_by) return null;
  const [u] = await orm
    .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, disabled: usersTable.disabled })
    .from(usersTable)
    .where(eq(usersTable.id, p.created_by))
    .limit(1);
  if (!u || u.disabled) return null;
  return { id: u.id, name: u.name, email: u.email ?? "", groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

// Into the minutes (meetings) or the conversation (channels, direct
// messages); never failing the call's change.
export async function publishResult(row: CallRow, pollId: string) {
  try {
    const poll = (await pollsView(row.id)).find((p) => p.id === pollId);
    const user = await starterOf(pollId);
    if (!poll || !user) return;
    const { ct } = await import("@/modules/platform/content-locale");
    const r = resultLines(poll, ct);
    if (row.context_kind === "meeting") {
      const { minutesPage } = await import("./recording-minutes");
      const { encryptedSpace } = await import("@/modules/auth/e2ee-server");
      const pageId = await minutesPage(row.context_id, row.started_at, user);
      const [page] = await orm
        .select({ space_id: pagesTable.space_id, kind: pagesTable.kind })
        .from(pagesTable)
        .where(and(eq(pagesTable.id, pageId), isNull(pagesTable.deleted_at)))
        .limit(1);
      if (!page || page.kind !== "document" || (await encryptedSpace(page.space_id))) return;
      const esc = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      const { appendHtml } = await import("@/modules/ai/actions");
      await appendHtml(user, pageId, `<h3>${esc(r.head)}</h3><ul>${r.lines.map((l) => `<li><p>${esc(l)}</p></li>`).join("")}</ul><p>${esc(r.foot)}</p>`);
    } else if (row.context_kind === "channel" || row.context_kind === "direct") {
      await registeredCallConversation().post(user, row.context_id, [`**${r.head}**`, ...r.lines.map((l) => `- ${l}`), `_${r.foot}_`].join("\n"));
    }
  } catch (error) {
    console.error("Call poll result", errorMessage(error) || "Unknown error");
  }
}
