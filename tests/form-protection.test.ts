// Spam protection of anonymous public forms (#847, modules/forms/form-protection.ts,
// modules/forms/form-pow.ts): the challenge (signature, validity, the form it is for,
// difficulty, single use), the honeypot, the minimum time, the limits per
// sender (keyed hashes only) and per hour, the counters of blocked answers
// and that forms for members or with a sign-in are not affected.
import { test } from "node:test";
import type { z } from "zod";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-form-protection-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.FLOWPLAN_TRUSTED_PROXIES;
const { all, id, one, run, SCHEMA_VERSION, tableColumns } = await import("../modules/platform/db");
const { command, bootstrap, database, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { formSettings } = await import("../modules/forms/forms");
const { formConfigSchema } = await import("../modules/database-model/form-settings");
const { sha256, leadingZeroBits, solveSlice } = await import("../modules/forms/form-pow");
const protection = await import("../modules/forms/form-protection");
const { englishMessage } = await import("../modules/i18n/i18n-errors");
const { solveChallenge, solvedProof } = await import("./helpers/form-proof");
const route = await import("../app/api/forms/[token]/handler");
const challengeRoute = await import("../app/api/forms/[token]/challenge/handler");
const {
  blockedAnswers,
  checkAnonymousAnswer,
  FORM_POW_BITS,
  issueChallenge,
  MIN_ANSWER_MS,
  CHALLENGE_TTL_MS,
  POW_FAILED,
  readChallenge,
  recordBlocked,
  SENDER_LIMIT,
  solves,
  sweepFormProtection,
  TOO_FAST,
  FORM_BUSY,
  withBlockedAnswers,
} = protection;

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
async function account(name: string) {
  const uid = id(),
    cookie = randomUUID();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", sha(cookie), uid, "[]", Date.now() + 3600_000);
  const user: Identity = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  return { user, cookie: `flowplan_session=${cookie}` };
}
const owner = await account("spam-owner"),
  stranger = await account("spam-stranger");
const wid = await createWorkspace(owner.user.id, "Spam");
const sid = (await bootstrap(owner.user, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner.user, body);
async function newForm(title: string, sharing: { internal: boolean; anonymous: boolean }) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title })).id;
  const d = await database(pageId);
  await act({ action: "database.update", pageId, version: d.version, fields: [...d.fields, { id: "note", name: "Notiz", type: "text" }, { id: "att", name: "Anhang", type: "files" }], views: d.views });
  await act({ action: "form.update", pageId, enabled: true, ...sharing });
  return { pageId, token: (await formSettings(pageId))!.token };
}
const origin = "https://flowplan.example.test";
const post = (token: string, body: Record<string, z.JSONType>, headers: Record<string, string> = {}) => {
  const text = JSON.stringify(body);
  return route.POST(
    new Request(`${origin}/api/forms/${token}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json", "content-length": String(Buffer.byteLength(text)), ...headers },
      body: text,
    }),
    { params: Promise.resolve({ token }) },
  );
};
const rowCount = async (pageId: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", pageId))!.n);
const errorOf = async (response: Response) => {
  const body: { error?: string } = await response.json();
  return body.error;
};

/* ---------- SHA-256 and the solver of the browser ---------- */

test("the browser's SHA-256 matches node:crypto, across block boundaries and for any text", () => {
  for (const text of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(63), "a".repeat(64), "a".repeat(65), "x".repeat(1000), "Grüße 中文 😀"]) {
    const bytes = new TextEncoder().encode(text);
    assert.equal(Buffer.from(sha256(bytes)).toString("hex"), createHash("sha256").update(bytes).digest("hex"), text.slice(0, 20));
  }
  assert.equal(leadingZeroBits(new Uint8Array([0, 0, 0x80])), 16);
  assert.equal(leadingZeroBits(new Uint8Array([0, 0x01])), 15);
  assert.equal(leadingZeroBits(new Uint8Array([0xff])), 0);
  assert.equal(leadingZeroBits(new Uint8Array(4)), 32);
});

test("the browser's solver finds a nonce the server accepts", () => {
  const { challenge, difficulty } = issueChallenge("solver-form", Date.now() - 5000);
  assert.equal(difficulty, FORM_POW_BITS);
  let nonce: string | null = null;
  for (let from = 0; nonce === null; from += 50_000) nonce = solveSlice(challenge, difficulty, from, 50_000);
  assert.ok(solves(challenge, nonce, difficulty));
  assert.equal(nonce, solveChallenge(challenge, difficulty), "the first solution, the same as node:crypto finds");
});

/* ---------- Challenges ---------- */

test("a challenge is signed, bound to its form, valid ten minutes and as hard as asked", () => {
  const now = Date.now();
  const { challenge, expiresAt, expiresIn, minDelay } = issueChallenge("form-a", now);
  assert.equal(expiresAt, now + CHALLENGE_TTL_MS);
  assert.equal(expiresIn, 10 * 60_000);
  assert.equal(minDelay, MIN_ANSWER_MS);
  const read = readChallenge(challenge, "form-a", now + 1000);
  assert.ok(read);
  assert.equal(read.f, "form-a");
  assert.equal(read.t, now);
  assert.equal(read.d, FORM_POW_BITS);
  // Another form, expired, issued in the future.
  assert.equal(readChallenge(challenge, "form-b", now), null);
  assert.equal(readChallenge(challenge, "form-a", now + CHALLENGE_TTL_MS + 1), null);
  assert.ok(readChallenge(challenge, "form-a", now + CHALLENGE_TTL_MS));
  assert.equal(readChallenge(issueChallenge("form-a", now + 120_000).challenge, "form-a", now), null);
  // Changed content or signature, a made-up one, other types.
  const [body, signature] = challenge.split(".");
  const payload = JSON.parse(Buffer.from(body, "base64url").toString());
  const forged = Buffer.from(JSON.stringify({ ...payload, f: "form-b" })).toString("base64url");
  assert.equal(readChallenge(`${forged}.${signature}`, "form-b", now), null);
  assert.equal(readChallenge(`${body}.${signature.slice(0, -2)}xx`, "form-a", now), null);
  assert.equal(readChallenge(`${body}`, "form-a", now), null);
  assert.equal(readChallenge(`${body}.${signature}.x`, "form-a", now), null);
  assert.equal(readChallenge(42, "form-a", now), null);
  assert.equal(readChallenge("x".repeat(500), "form-a", now), null);
  // Signed by this server but easier than asked now: refused.
  assert.equal(readChallenge(issueChallenge("form-a", now, FORM_POW_BITS - 4).challenge, "form-a", now), null);
});

test("only a nonce that gives enough zero bits solves it", () => {
  const { challenge } = issueChallenge("form-n");
  const nonce = solveChallenge(challenge, FORM_POW_BITS);
  assert.ok(solves(challenge, nonce, FORM_POW_BITS));
  // A nonce with a few zero bits but fewer than asked is refused.
  let weak = 0;
  const bitsOf = (n: number) => leadingZeroBits(createHash("sha256").update(`${challenge}:${n.toString(36)}`).digest());
  while (bitsOf(weak) < 4 || bitsOf(weak) >= FORM_POW_BITS) weak++;
  assert.ok(solves(challenge, weak.toString(36), 4));
  assert.equal(solves(challenge, weak.toString(36), FORM_POW_BITS), false);
  assert.equal(solves(challenge, "", FORM_POW_BITS), false);
  assert.equal(solves(challenge, "NOT-BASE36", FORM_POW_BITS), false);
  assert.equal(solves(challenge, "1".repeat(17), FORM_POW_BITS), false);
  assert.equal(solves(challenge, 12, FORM_POW_BITS), false);
});

test("the challenge endpoint answers anonymous public forms only", async () => {
  const open = await newForm("Offen", { internal: false, anonymous: true });
  const signIn = await newForm("Mit Anmeldung", { internal: false, anonymous: false });
  const members = await newForm("Mitglieder anonym", { internal: true, anonymous: true });
  const get = (token: string, headers: Record<string, string> = {}) =>
    challengeRoute.GET(new Request(`${origin}/api/forms/${token}/challenge`, { headers }), { params: Promise.resolve({ token }) });
  const response = await get(open.token);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const issued: { challenge: string; difficulty: number } = await response.json();
  assert.ok(readChallenge(issued.challenge, open.token));
  assert.equal(issued.difficulty, FORM_POW_BITS);
  assert.deepEqual(await (await get(signIn.token, { cookie: stranger.cookie })).json(), { challenge: null });
  assert.deepEqual(await (await get(members.token, { cookie: owner.cookie })).json(), { challenge: null });
  assert.equal((await get(members.token)).status, 401);
  assert.equal((await get("no-such-form")).status, 404);
  // Disabled: no challenge.
  await act({ action: "form.update", pageId: open.pageId, enabled: false });
  assert.equal((await get(open.token)).status, 404);
});

/* ---------- Answers ---------- */

test("an anonymous answer without a valid solution is refused and counted", async () => {
  const form = await newForm("Ohne Lösung", { internal: false, anonymous: true });
  const before = await rowCount(form.pageId);
  const none = await post(form.token, { cells: { title: "ohne" } });
  assert.equal(none.status, 400);
  assert.equal(await errorOf(none), POW_FAILED);
  const other = await newForm("Andere", { internal: false, anonymous: true });
  // A solution for another form, a wrong nonce, junk.
  assert.equal((await post(form.token, { cells: { title: "fremd" }, proof: await solvedProof(other.token) })).status, 400);
  const own = await solvedProof(form.token);
  assert.equal((await post(form.token, { cells: { title: "falsch" }, proof: { ...own, nonce: own.nonce === "0" ? "1" : "0" } })).status, 400);
  assert.equal((await post(form.token, { cells: { title: "Müll" }, proof: "abc" })).status, 400);
  assert.equal(await rowCount(form.pageId), before);
  assert.equal((await blockedAnswers(form.token)).pow, 4);
  // The same with a valid one: stored, anonymously.
  const ok = await post(form.token, { cells: { title: "mit" }, proof: own });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true });
  assert.equal(await rowCount(form.pageId), before + 1);
  assert.equal((await one<{ created_by: string | null }>("SELECT created_by FROM rows WHERE page_id=?", form.pageId))!.created_by, null);
});

test("each challenge is taken once; an answer refused for its content keeps it", async () => {
  const form = await newForm("Einmal", { internal: false, anonymous: true });
  await act({ action: "form.update", pageId: form.pageId, config: formConfigSchema.parse({ requiredFields: ["note"] }) });
  const proof = await solvedProof(form.token);
  // Refused for a missing answer: nothing stored, the challenge still free.
  const missing = await post(form.token, { cells: { title: "ohne Notiz" }, proof });
  assert.equal(missing.status, 400);
  assert.notEqual(await errorOf(missing), POW_FAILED);
  assert.equal(await rowCount(form.pageId), 0);
  assert.equal((await post(form.token, { cells: { title: "mit Notiz", note: "da" }, proof })).status, 200);
  // Sent again: refused, as is a parallel second use.
  const again = await post(form.token, { cells: { title: "nochmal", note: "da" }, proof });
  assert.equal(again.status, 400);
  assert.equal(await errorOf(again), POW_FAILED);
  const twin = await solvedProof(form.token);
  const both = await Promise.all([post(form.token, { cells: { title: "A", note: "x" }, proof: twin }), post(form.token, { cells: { title: "B", note: "x" }, proof: twin })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.equal(await rowCount(form.pageId), 2);
  // A used challenge is remembered until its validity ends: a sweep at that
  // moment keeps it, so it is still refused.
  for (const c of [proof, twin].map((p) => readChallenge(p.challenge, form.token)!)) {
    await sweepFormProtection(c.t + CHALLENGE_TTL_MS);
    await assert.rejects(protection.takeAnonymousAnswer(form.token, { challenge: c, sender: "" }), (e: { reason?: string }) => e.reason === "pow");
  }
});

test("multipart answers carry the solution in their payload", async () => {
  const form = await newForm("Mit Datei", { internal: false, anonymous: true });
  const send = async (payload: { cells: { title: string }; proof?: Awaited<ReturnType<typeof solvedProof>> }) => {
    const data = new FormData();
    data.set("payload", JSON.stringify(payload));
    data.append("file:att", new File([Buffer.from("hallo")], "notiz.txt", { type: "text/plain" }));
    const encoded = new Response(data),
      body = Buffer.from(await encoded.arrayBuffer());
    return route.POST(
      new Request(`${origin}/api/forms/${form.token}`, { method: "POST", headers: { origin, "content-type": encoded.headers.get("content-type")!, "content-length": String(body.length) }, body }),
      { params: Promise.resolve({ token: form.token }) },
    );
  };
  assert.equal((await send({ cells: { title: "ohne" } })).status, 400);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE page_id=?", form.pageId))!.n), 0);
  assert.equal((await send({ cells: { title: "mit" }, proof: await solvedProof(form.token) })).status, 200);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE page_id=?", form.pageId))!.n), 1);
});

test("a filled honeypot drops the answer with the normal success response", async () => {
  const form = await newForm("Honigtopf", { internal: false, anonymous: true });
  const proof = await solvedProof(form.token);
  const response = await post(form.token, { cells: { title: "Bot" }, proof, honeypot: "https://spam.example" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(await rowCount(form.pageId), 0);
  assert.equal((await blockedAnswers(form.token)).honeypot, 1);
  // Even without a solution (a bot that fills every field), and the
  // challenge is not taken: an empty honeypot with it is stored.
  assert.equal((await post(form.token, { cells: { title: "Bot 2" }, honeypot: "x" })).status, 200);
  assert.equal((await blockedAnswers(form.token)).honeypot, 2);
  assert.equal((await post(form.token, { cells: { title: "Mensch" }, proof, honeypot: "  " })).status, 200);
  assert.equal(await rowCount(form.pageId), 1);
});

test("an answer sent less than three seconds after its challenge is refused, and may be sent again later", async () => {
  const form = await newForm("Zu schnell", { internal: false, anonymous: true });
  // Issued "half a minute ahead" (a clock up to a minute ahead still counts):
  // however long solving and sending take on a slow machine, it stays too
  // early – 1 s ago turned into more than 3 s by the time it arrived.
  const quick = await solvedProof(form.token, -30_000);
  const response = await post(form.token, { cells: { title: "schnell" }, proof: quick });
  assert.equal(response.status, 429);
  assert.equal(await errorOf(response), TOO_FAST);
  assert.equal(TOO_FAST, "Bitte warte einen Moment und sende noch einmal.");
  assert.equal(await rowCount(form.pageId), 0);
  assert.equal((await blockedAnswers(form.token)).fast, 1);
  // The challenge was not used up: the same one counts once the time passed.
  const challenge = readChallenge(quick.challenge, form.token)!;
  const guard = await checkAnonymousAnswer({ token: form.token, proof: quick, honeypot: "", address: "", perSender: 5, now: challenge.t + MIN_ANSWER_MS });
  assert.ok(guard);
  await assert.rejects(
    checkAnonymousAnswer({ token: form.token, proof: quick, honeypot: "", address: "", perSender: 5, now: challenge.t + MIN_ANSWER_MS - 1 }),
    (e: { reason?: string; status?: number }) => e.reason === "fast" && e.status === 429,
  );
  assert.equal((await post(form.token, { cells: { title: "Teste" }, proof: await solvedProof(form.token, MIN_ANSWER_MS + 50) })).status, 200);
});

test("per sender: five answers per form and ten minutes by default, as keyed hashes only", async () => {
  const form = await newForm("Pro Person", { internal: false, anonymous: true });
  const ip = "203.0.113.7",
    other = "198.51.100.23";
  for (let i = 0; i < 5; i++) assert.equal((await post(form.token, { cells: { title: `A${i}` }, proof: await solvedProof(form.token) }, { "x-forwarded-for": ip })).status, 200, `answer ${i}`);
  const sixth = await post(form.token, { cells: { title: "A6" }, proof: await solvedProof(form.token) }, { "x-forwarded-for": ip });
  assert.equal(sixth.status, 429);
  assert.equal(await errorOf(sixth), SENDER_LIMIT);
  assert.equal((await blockedAnswers(form.token)).rate, 1);
  // Another address, or the same in another form, is not affected.
  assert.equal((await post(form.token, { cells: { title: "B" }, proof: await solvedProof(form.token) }, { "x-forwarded-for": other })).status, 200);
  const second = await newForm("Pro Person 2", { internal: false, anonymous: true });
  assert.equal((await post(second.token, { cells: { title: "C" }, proof: await solvedProof(second.token) }, { "x-forwarded-for": ip })).status, 200);
  // Without a known address (no proxy header) nobody is counted.
  for (let i = 0; i < 6; i++) assert.equal((await post(second.token, { cells: { title: `D${i}` }, proof: await solvedProof(second.token) })).status, 200);
  // What is stored: a 32-digit keyed hash per answer, never the address,
  // and not a plain hash of it either.
  const senders = await all<{ form_token: string; sender: string; at: number }>("SELECT * FROM form_senders WHERE form_token=?", form.token);
  assert.equal(senders.length, 6);
  assert.deepEqual(new Set(senders.map((s) => s.sender)).size, 2);
  for (const s of senders) {
    assert.match(s.sender, /^[0-9a-f]{32}$/);
    assert.ok(!s.sender.includes(ip) && !s.sender.includes(other));
    assert.ok(![ip, other].some((a) => sha(a).startsWith(s.sender) || sha(`${form.token}|${a}`).startsWith(s.sender)));
  }
  assert.deepEqual(Object.keys(senders[0]).sort(), ["at", "form_token", "sender"]);
  // No table of the protection holds an address.
  for (const table of ["form_senders", "form_challenges", "form_blocked"]) {
    const dump = JSON.stringify(await all(`SELECT * FROM ${table}`));
    assert.ok(!dump.includes(ip) && !dump.includes(other), table);
  }
  // Ten minutes later the sender may answer again.
  const sender = senders[0].sender;
  await run("UPDATE form_senders SET at=at-? WHERE form_token=?", 10 * 60_000 + 1, form.token);
  assert.equal(await protection.senderAnswers(form.token, sender), 0);
  assert.equal((await post(form.token, { cells: { title: "A7" }, proof: await solvedProof(form.token) }, { "x-forwarded-for": ip })).status, 200);
  // The old rows went with that answer.
  assert.equal((await all("SELECT 1 FROM form_senders WHERE form_token=?", form.token)).length, 1);
});

test("the owner changes the limit per sender", async () => {
  const form = await newForm("Zwei pro Person", { internal: false, anonymous: true });
  await act({ action: "form.update", pageId: form.pageId, config: formConfigSchema.parse({ answerLimits: { perSender: 2 } }) });
  const ip = "192.0.2.44";
  for (let i = 0; i < 2; i++) assert.equal((await post(form.token, { cells: { title: `E${i}` }, proof: await solvedProof(form.token) }, { "x-forwarded-for": ip })).status, 200);
  assert.equal((await post(form.token, { cells: { title: "E2" }, proof: await solvedProof(form.token) }, { "x-forwarded-for": ip })).status, 429);
});

test("per hour: 200 answers for anonymous forms by default, up to 1000 per form; other forms keep 1000", async () => {
  const form = await newForm("Pro Stunde", { internal: false, anonymous: true });
  const fill = async (token: string, n: number) => {
    for (let i = 0; i < n; i++) await run("INSERT INTO form_submissions VALUES(?,?,?,?)", id(), token, `fp${i}`, Date.now());
  };
  await fill(form.token, 199);
  assert.equal((await post(form.token, { cells: { title: "200." }, proof: await solvedProof(form.token) })).status, 200);
  const full = await post(form.token, { cells: { title: "201." }, proof: await solvedProof(form.token) });
  assert.equal(full.status, 429);
  assert.equal(await errorOf(full), FORM_BUSY);
  assert.equal((await blockedAnswers(form.token)).rate, 1);
  // The refused answer used no challenge: the same proof goes through once
  // the owner raises the limit.
  const proof = await solvedProof(form.token);
  assert.equal((await post(form.token, { cells: { title: "x" }, proof })).status, 429);
  await act({ action: "form.update", pageId: form.pageId, config: formConfigSchema.parse({ answerLimits: { perHour: 1000 } }) });
  assert.equal((await post(form.token, { cells: { title: "x" }, proof })).status, 200);
  // A public form with a sign-in: 1000 as before, no proof, not counted.
  const signIn = await newForm("Mit Anmeldung", { internal: false, anonymous: false });
  await fill(signIn.token, 500);
  const response = await post(signIn.token, { cells: { title: "angemeldet" } }, { cookie: stranger.cookie });
  assert.equal(response.status, 200);
  await fill(signIn.token, 500);
  assert.equal((await post(signIn.token, { cells: { title: "zu viel" } }, { cookie: stranger.cookie })).status, 429);
  assert.equal((await blockedAnswers(signIn.token)).total, 0);
});

test("forms for members only are not affected, anonymous or not", async () => {
  for (const anonymous of [true, false]) {
    const form = await newForm(`Intern ${anonymous}`, { internal: true, anonymous });
    const response = await post(form.token, { cells: { title: "Mitglied" }, honeypot: "ignored" }, { cookie: owner.cookie });
    assert.equal(response.status, 200);
    assert.equal(await rowCount(form.pageId), 1, "stored without a proof; the honeypot is not looked at");
    assert.equal((await blockedAnswers(form.token)).total, 0);
    assert.equal((await all("SELECT 1 FROM form_senders WHERE form_token=?", form.token)).length, 0);
  }
  // A public form with a sign-in neither.
  const signIn = await newForm("Öffentlich angemeldet", { internal: false, anonymous: false });
  assert.equal((await post(signIn.token, { cells: { title: "x" } }, { cookie: stranger.cookie })).status, 200);
  assert.equal((await post(signIn.token, { cells: { title: "y" } })).status, 401);
});

/* ---------- Counters and sweeping ---------- */

test("blocked answers are counted per reason for the last seven days and swept after", async () => {
  const token = "counted-form",
    now = Date.parse("2026-12-03T12:00:00Z"),
    day = 86_400_000;
  await recordBlocked(token, "pow", now);
  await recordBlocked(token, "pow", now);
  await recordBlocked(token, "fast", now - day);
  await recordBlocked(token, "rate", now - 6 * day);
  await recordBlocked(token, "honeypot", now - 7 * day);
  await recordBlocked("other-form", "pow", now);
  assert.deepEqual(await blockedAnswers(token, now), { pow: 2, honeypot: 0, fast: 1, rate: 1, total: 4 });
  assert.deepEqual(await all("SELECT day,n FROM form_blocked WHERE form_token=? AND reason='pow'", token), [{ day: "2026-12-03", n: 2 }]);
  await run("INSERT INTO form_challenges(id,expires) VALUES(?,?),(?,?)", "old-challenge", now - 1, "new-challenge", now + 1);
  await run("INSERT INTO form_senders(form_token,sender,at) VALUES(?,?,?),(?,?,?)", token, "a".repeat(32), now - 11 * 60_000, token, "b".repeat(32), now - 60_000);
  await recordBlocked(token, "pow", now - 9 * day);
  await sweepFormProtection(now);
  assert.deepEqual((await all<{ id: string }>("SELECT id FROM form_challenges WHERE id LIKE '%-challenge'")).map((r) => r.id), ["new-challenge"]);
  assert.deepEqual((await all<{ sender: string }>("SELECT sender FROM form_senders WHERE form_token=?", token)).map((r) => r.sender), ["b".repeat(32)]);
  assert.deepEqual((await all<{ day: string }>("SELECT DISTINCT day FROM form_blocked WHERE form_token=? ORDER BY day", token)).map((r) => r.day), ["2026-11-26", "2026-11-27", "2026-12-02", "2026-12-03"]);
});

test("owners and editors see the blocked answers with the form's settings, viewers do not", async () => {
  const form = await newForm("Zähler", { internal: false, anonymous: true });
  await post(form.token, { cells: { title: "ohne" } });
  const settings = await formSettings(form.pageId);
  assert.deepEqual((await withBlockedAnswers(settings, "owner"))?.blocked, { pow: 1, honeypot: 0, fast: 0, rate: 0, total: 1 });
  assert.equal((await withBlockedAnswers(settings, "editor"))?.blocked?.total, 1);
  assert.equal((await withBlockedAnswers(settings, "viewer"))?.blocked, undefined);
  assert.equal(await withBlockedAnswers(null, "owner"), null);
  // The page's data carries them.
  const page = await pageData(owner.user, form.pageId);
  assert.ok("form" in page);
  assert.equal(page.form?.blocked?.total, 1);
  // Members-only forms have none.
  const members = await newForm("Intern", { internal: true, anonymous: true });
  assert.equal((await withBlockedAnswers(await formSettings(members.pageId), "owner"))?.blocked, undefined);
});

/* ---------- Settings and schema ---------- */

test("the form settings keep the limits: defaults, bounds, saving and a round trip", async () => {
  // Settings saved before #847 get the defaults.
  assert.deepEqual(formConfigSchema.parse({}).answerLimits, { perSender: 5, perHour: 200 });
  assert.deepEqual(formConfigSchema.parse({ answerLimits: { perHour: 50 } }).answerLimits, { perSender: 5, perHour: 50 });
  for (const bad of [{ perSender: 0 }, { perSender: 101 }, { perHour: 0 }, { perHour: 1001 }, { perHour: 2.5 }, { perSender: "3" }])
    assert.equal(formConfigSchema.safeParse({ answerLimits: bad }).success, false, JSON.stringify(bad));
  const config = formConfigSchema.parse({ title: "Feedback", answerLimits: { perSender: 3, perHour: 1000 } });
  assert.deepEqual(formConfigSchema.parse(JSON.parse(JSON.stringify(config))), config);
  // Saved with the form and kept when other settings change.
  const form = await newForm("Einstellungen", { internal: false, anonymous: true });
  await act({ action: "form.update", pageId: form.pageId, config });
  assert.deepEqual((await formSettings(form.pageId))!.config.answerLimits, { perSender: 3, perHour: 1000 });
  await act({ action: "form.update", pageId: form.pageId, internal: false });
  assert.deepEqual((await formSettings(form.pageId))!.config.answerLimits, { perSender: 3, perHour: 1000 });
  await assert.rejects(act({ action: "form.update", pageId: form.pageId, config: { answerLimits: { perHour: 5000 } } }));
  // Stored as JSON in the form's row.
  const raw = JSON.parse((await one<{ config: string }>("SELECT config FROM forms WHERE page_id=?", form.pageId))!.config);
  assert.deepEqual(raw.answerLimits, { perSender: 3, perHour: 1000 });
});

test("schema 158 adds the three tables, without any column for accounts or addresses", async () => {
  assert.ok(SCHEMA_VERSION >= 158);
  // Both databases (tableColumns, not PRAGMA).
  const columns = async (table: string) => [...(await tableColumns(table))].sort();
  assert.deepEqual(await columns("form_challenges"), ["expires", "id"]);
  assert.deepEqual(await columns("form_senders"), ["at", "form_token", "sender"]);
  assert.deepEqual(await columns("form_blocked"), ["day", "form_token", "n", "reason"]);
  const schema = JSON.parse(await import("node:fs").then((fs) => fs.readFileSync(new URL("../modules/platform/db-driver/postgres-schema.json", import.meta.url), "utf8")));
  for (const table of ["form_challenges", "form_senders", "form_blocked"]) assert.ok(schema.tables.some((t: { name: string }) => t.name === table), table);
});

test("refusal messages have English texts", () => {
  assert.equal(englishMessage(TOO_FAST), "Please wait a moment and send again.");
  for (const message of [POW_FAILED, SENDER_LIMIT, FORM_BUSY]) assert.notEqual(englishMessage(message), message, message);
});
