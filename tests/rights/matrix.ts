// The rights matrix: every action of the API is tried by every role.
//
//   tests/rights/<area>.ts      who may do what: one or more cases per action
//   tests/rights-<area>.test.ts runs them
//   tests/rights-coverage.test.ts  fails for an action no area names
//
// For each case the runner checks, every time in a transaction it undoes:
//   1. `as` can do it, everybody else is refused (401, 403, 404).
//   2. The same with content of the owner's private space: only the owner.
//   3. Slipped-in ids: an editor names one private thing among things they
//      may use (a private record on a page they can edit). Refused, or at
//      least nothing private changes and nothing private is answered.
//   4. No answer and no error message contains a word of the private space.
import { test } from "node:test";
import assert from "node:assert/strict";
import { as, people, ROLES, SECRET, open, hidden, type Content, type Who } from "./world";
import type { CommandAnswer } from "../../modules/shared/command-answer";
import type { Identity } from "../../modules/shared/types";
import type { JsonMembers } from "../../modules/shared/json-value";
const { all, transaction } = await import("../../modules/platform/db");
const { onPostgres } = await import("../helpers/backend");
const { HttpError } = await import("../../modules/platform/http-error");

export type Case<Body = JsonMembers> = {
  name?: string;
  // Who may. Everybody else has to be refused.
  as: readonly Who[];
  // The input without `action`. `c` is the content it names, `me` who asks.
  body: (c: Content, me: Identity) => Body | Promise<Body>;
  // Prepares the case, in the same transaction.
  before?: (c: Content, me: Identity) => Promise<CommandAnswer>;
  // Who may with private content; default: the owner, if they are in `as`.
  hidden?: readonly Who[];
  // Leaves out check 2 or 3 – with the reason.
  noHidden?: string;
  noMixed?: string;
  // Another refusal than 401, 403, 404 that is right here, with the reason.
  refusal?: { status: number; why: string };
  // An action that leaves out what the person may not change and answers
  // without an error: `is` recognises the answer of having done nothing.
  // Accepted from those who may not, never from those who may.
  nothing?: { is: (answer: any) => boolean; why: string };
};
export type Area = Record<string, Case | Case[]>;
export const MEMBERS: readonly Who[] = ["owner", "editor", "viewer", "guest"];
export const EDITORS: readonly Who[] = ["owner", "editor"];
export const EVERYONE: readonly Who[] = ROLES;

class Undo extends Error {}
// Runs `fn` and undoes what it wrote.
export async function undone<T>(fn: () => Promise<T>): Promise<T> {
  let value: { is: T } | undefined;
  await transaction(async () => {
    value = { is: await fn() };
    throw new Undo();
  }).catch((error) => {
    if (!(error instanceof Undo)) throw error;
  });
  return value!.is;
}
type Outcome = { ok: true; answer: string } | { ok: false; status: number | null; message: string };
export async function attempt<T>(fn: () => Promise<T>): Promise<Outcome> {
  try {
    return { ok: true, answer: JSON.stringify((await fn()) ?? null) };
  } catch (error) {
    return { ok: false, status: error instanceof HttpError ? error.status : null, message: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

// For a `before`: whoever may not prepare it is refused, which is no failure.
export function refused(cause: unknown) {
  if (!(cause instanceof HttpError)) throw cause;
  return null;
}

// Every stored row that names something of the private space – without the
// logs, which note an attempt.
const LOGS = /^(audit|security_events|page_views|recent_|metrics|ops_|sqlite_|.*_fts)/;
let tables: string[] | undefined;
async function privateRows() {
  tables ??= (await all<{ name: string }>(
    onPostgres ? "SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema()" : "SELECT name FROM sqlite_master WHERE type='table'",
  )).map((t) => t.name).filter((n) => !LOGS.test(n));
  const ids = Object.values(hidden).filter((v) => /^[0-9a-f-]{36}$/.test(v));
  const found: string[] = [];
  for (const table of tables)
    for (const row of await all(`SELECT * FROM "${table}"`)) {
      const text = JSON.stringify(row);
      if (ids.some((i) => text.includes(i))) found.push(`${table} ${text}`);
    }
  return found.sort();
}

// Which entries of the content a body names.
async function named<Body>(item: Case<Body>, me: Identity) {
  const used = new Set<string>();
  const watch = new Proxy(open, {
    get: (target, key) => {
      const name = String(key);
      if (name in target && name !== "word") used.add(name);
      return target[name];
    },
  });
  await undone(async () => {
    await item.before?.(open, me);
    await item.body(watch, me);
  });
  return [...used];
}
const tell = (o: Outcome) => (o.ok ? `allowed: ${o.answer.slice(0, 300)}` : `${o.status ?? "no HttpError"}: ${o.message.slice(0, 300)}`);
const clean = (o: Outcome) => !(o.ok ? o.answer : o.message).includes(SECRET);

export type Call<Body = JsonMembers> = (user: Identity, action: string, body: Body) => Promise<CommandAnswer | string>;
const send: Call = (user, action, body) => as(user, { action, ...body });

export async function check<Body>(action: string, item: Case<Body>, call: Call<Body>) {
  const tryIt = (who: Who, content: Content): Promise<Outcome> =>
    undone(async (): Promise<Outcome> => {
      await item.before?.(content, people[who]);
      const body = await item.body(content, people[who]);
      return await attempt(() => call(people[who], action, body));
    });
  const expect = async (who: Who, content: Content, may: boolean, where: string): Promise<void> => {
    const outcome = await tryIt(who, content);
    const nothing = outcome.ok && !!item.nothing?.is(JSON.parse(outcome.answer));
    if (may) assert.ok(!nothing, `${who} should be able to (${where}), but nothing happened: ${tell(outcome)}`);
    if (may) assert.ok(outcome.ok, `${who} should be able to (${where}), but: ${tell(outcome)}`);
    else if (!nothing) {
      assert.ok(!outcome.ok, `${who} must be refused (${where}), but ${tell(outcome)}`);
      assert.ok([401, 403, 404, item.refusal?.status].includes(outcome.status ?? -1), `${who} was refused for another reason (${where}): ${tell(outcome)}`);
    }
    if (who !== "owner") assert.ok(clean(outcome), `${who} reads something private (${where}): ${tell(outcome)}`);
  };
  for (const who of ROLES) await expect(who, open, item.as.includes(who), "open content");
  const used = await named(item, people.owner);
  if (!used.length) return;
  const may = item.hidden ?? item.as.filter((w) => w === "owner");
  if (!item.noHidden) for (const who of ROLES) await expect(who, hidden, may.includes(who), "private content");
  const intruder = (["editor", "viewer"] as const).find((w) => item.as.includes(w));
  if (item.noMixed || used.length < 2 || !intruder) return;
  for (const key of used) {
    let before: string[] = [];
    let after: string[] = [];
    const mixed: Content = { ...open, [key]: hidden[key] };
    const outcome: Outcome = await undone(async (): Promise<Outcome> => {
      await item.before?.(open, people[intruder]);
      const body = await item.body(mixed, people[intruder]);
      before = await privateRows();
      const result: Outcome = await attempt(() => call(people[intruder], action, body));
      after = await privateRows();
      return result;
    });
    assert.ok(clean(outcome), `${intruder} reads something private with a private ${key}: ${tell(outcome)}`);
    assert.deepEqual(after, before, `${intruder} changes something private with a private ${key}: ${tell(outcome)}`);
  }
}

export async function runArea(area: Area, call: Call = send) {
  for (const [action, cases] of Object.entries(area))
    for (const item of [cases].flat()) await test(item.name ? `${action}, ${item.name}` : action, () => check(action, item, call));
}
