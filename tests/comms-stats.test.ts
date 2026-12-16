// Statistics of chat and calls (modules/admin/comms-stats.ts, Administration →
// Überwachung → Chat & Anrufe): counting when calls end and messages are
// sent, the per-minute sample, the year's retention, the buckets of the
// day / week / month views, the TURN report, the administrators-only
// answer – and that it carries nothing personal.
import { parsedJson } from "../modules/shared/json-value";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { tcpAddress } from "./helpers/tcp-address";
import type { JsonValue } from "../modules/shared/json-value";
import { z } from "zod";
import { anyNumber } from "../modules/shared/stored-object";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-comms-stats-"));
delete process.env.FLOWPLAN_METRICS;
for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "WHISPER_URL", "WHISPER_API_KEY", "CALLS_WHISPER_URL", "TURN_URLS", "TURN_SECRET", "STUN_URLS"]) delete process.env[key];

// A local Whisper service (never the network).
const whisper: Server = createServer((_req, res) => {
  res.statusCode = 200;
  res.end("ok");
});
await new Promise<void>((resolve) => whisper.listen(0, "127.0.0.1", resolve));
after(() => whisper.close());

const { all, id, one, run, tableColumns } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const store = await import("../modules/calls/store");
const metrics = await import("../modules/platform/metrics");
const comms = await import("../modules/admin/comms-stats");

const DAY = 86_400_000;
async function account(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(as: Identity, input: Input) => z.record(z.string(), parsedJson.optional()).parse(await api.command(as, input));
const dayRow = async (day: string) => await one<Record<string, number>>("SELECT * FROM metrics_comms_day WHERE day=?", day);
const today = () => metrics.localDay(Date.now());

const olga = await account("Olga Secretname", true),
  ed = await account("Ed Hiddenperson");
const wid = await createWorkspace(olga.id, "Geheimfirma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat", "calls"] });
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
const room = createdResult(await act(olga, { action: "page.create", workspaceId: wid, spaceId: team, title: "Vertrauliche Runde" })).id;

test("schema 192: the day table, the open calls and the index of messages by time", async () => {
  const day = await tableColumns("metrics_comms_day");
  for (const c of ["day", "calls", "call_seconds", "call_people", "peak_calls", "peak_people", "recordings", "recording_bytes", "transcribed_seconds", "chat_messages", "active_channels", "calls_relay", "last_relay_at"]) assert.ok(day.includes(c), c);
  // Nothing that could name anyone or anything.
  for (const c of day) assert.doesNotMatch(c, /user|name|workspace|channel_id|call_id|text|title/);
  const open = await tableColumns("metrics_calls_open");
  assert.deepEqual(open.sort(), ["call_id", "captions", "ice", "media_server", "peak_guests", "peak_people", "relay", "seen_at", "started_at"].sort());
  const pg = readFileSync(join(import.meta.dirname, "../modules/platform/db-driver/postgres-schema.json"), "utf8");
  assert.match(pg, /metrics_comms_day/);
  assert.match(pg, /chat_messages_created/);
});

test("chat: every message counts, a conversation once a day", async () => {
  await metrics.clearMetrics();
  const channel = createdResult(await act(olga, { action: "chat.channel.create", spaceId: team, name: "planung" })).id;
  await act(olga, { action: "chat.send", channelId: channel, text: "Streng geheim: Übernahme am Montag" });
  await act(ed, { action: "chat.send", channelId: channel, text: "Verstanden" });
  let row = await dayRow(today());
  assert.equal(Number(row?.chat_messages), 2);
  assert.equal(Number(row?.active_channels), 1);
  // The conversation's last message was yesterday: active again today.
  const now = Date.now();
  await comms.noteChatMessage(now - DAY, now);
  await comms.noteChatMessage(null, now);
  await comms.noteChatMessage(now - 60_000, now);
  row = await dayRow(today());
  assert.equal(Number(row?.chat_messages), 5);
  assert.equal(Number(row?.active_channels), 3);
  const live = await comms.commsLive();
  assert.equal(live.chatLastHour, 2, "the two real messages of the last hour");
  assert.ok(live.activeChannelsToday >= 1);
});

test("a call is counted once when it ends: minutes, largest size, transport, captions, relay", async () => {
  await metrics.clearMetrics();
  const oc = id(),
    ec = id();
  const { call } = await store.joinCall(olga, { kind: "page", id: room }, oc);
  await store.joinCall(ed, { kind: "page", id: room }, ec);
  let open = await one<Record<string, number>>("SELECT * FROM metrics_calls_open WHERE call_id=?", call.id);
  assert.equal(Number(open?.peak_people), 2);
  assert.equal(open?.media_server, null, "no report yet");
  // Running now: one call, two people, peer to peer (no media server here).
  let live = await comms.commsLive();
  assert.equal(live.calls, 1);
  assert.equal(live.people, 2);
  assert.equal(live.peerToPeer, 1);
  assert.equal(live.mediaServer, 0);
  // The browser reports a relayed connection (a boolean only).
  assert.equal(await comms.noteIceReport(call.id, { relay: true, transport: "mesh" }), true);
  open = await one<Record<string, number>>("SELECT * FROM metrics_calls_open WHERE call_id=?", call.id);
  assert.equal(Number(open?.relay), 1);
  assert.equal(Number(open?.media_server), 0);
  // Started an hour ago (for the minutes).
  await run("UPDATE metrics_calls_open SET started_at=? WHERE call_id=?", Date.now() - 3_600_000, call.id);
  // The per-minute sample: the peaks of the day.
  await comms.sampleComms();
  let row = await dayRow(today());
  assert.equal(Number(row?.peak_calls), 1);
  assert.equal(Number(row?.peak_people), 2);
  assert.equal(Number(row?.calls || 0), 0, "not counted while it runs");
  await store.leaveCall(ed, call.id, ec);
  await store.leaveCall(olga, call.id, oc);
  row = await dayRow(today());
  assert.equal(Number(row?.calls), 1);
  assert.ok(Number(row?.call_seconds) >= 3590 && Number(row?.call_seconds) <= 3700, String(row?.call_seconds));
  assert.equal(Number(row?.call_people), 2, "its largest size");
  assert.equal(Number(row?.calls_media_server), 0);
  assert.equal(Number(row?.calls_ice), 1);
  assert.equal(Number(row?.calls_relay), 1);
  assert.ok(Number(row?.last_relay_at) > 0);
  assert.equal(await one("SELECT 1 x FROM metrics_calls_open WHERE call_id=?", call.id), undefined, "the open row goes");
  // Counted once: a second end (or the sample) adds nothing.
  assert.equal(await comms.finishCall(call.id), false);
  await comms.sampleComms();
  assert.equal(Number((await dayRow(today()))?.calls), 1);
  live = await comms.commsLive();
  assert.equal(live.calls, 0);
});

test("a call whose end nobody announced is counted by the sample, at its last change", async () => {
  await metrics.clearMetrics();
  const lastChange = Date.now() - 10 * 60_000;
  await run("INSERT INTO metrics_calls_open(call_id,started_at,seen_at,peak_people,peak_guests,media_server,captions) VALUES(?,?,?,?,?,?,?)", id(), lastChange - 30 * 60_000, lastChange, 5, 2, 1, 1);
  await comms.sampleComms();
  const row = await dayRow(metrics.localDay(lastChange));
  assert.equal(Number(row?.calls), 1);
  assert.equal(Number(row?.call_seconds), 30 * 60);
  assert.equal(Number(row?.call_people), 5);
  assert.equal(Number(row?.call_guests), 2);
  assert.equal(Number(row?.calls_media_server), 1);
  assert.equal(Number(row?.calls_captions), 1);
});

test("transcription seconds per day; nothing is counted with the statistics off", async () => {
  await metrics.clearMetrics();
  await comms.noteTranscriptionSeconds(90);
  assert.equal(Number((await dayRow(today()))?.transcribed_seconds), 90);
  await metrics.saveMetricsSetting(false);
  try {
    await comms.noteTranscriptionSeconds(60);
    await comms.noteChatMessage(null);
    const oc = id();
    const { call } = await store.joinCall(olga, { kind: "page", id: room }, oc);
    assert.equal(await one("SELECT 1 x FROM metrics_calls_open WHERE call_id=?", call.id), undefined);
    assert.equal(await comms.noteIceReport(call.id, { relay: true, transport: "mesh" }), false);
    await store.leaveCall(olga, call.id, oc);
    const row = await dayRow(today());
    assert.equal(Number(row?.transcribed_seconds), 90);
    assert.equal(Number(row?.chat_messages || 0), 0);
    assert.equal(Number(row?.calls || 0), 0);
  } finally {
    await metrics.saveMetricsSetting(true);
  }
  // Deleting the statistics deletes these too.
  await metrics.clearMetrics();
  assert.equal(await one("SELECT 1 x FROM metrics_comms_day"), undefined);
});

test("one year is kept, then the rows go", async () => {
  await metrics.clearMetrics();
  const now = Date.now();
  const old = metrics.localDay(now - (comms.COMMS_KEEP_DAYS + 3) * DAY),
    kept = metrics.localDay(now - (comms.COMMS_KEEP_DAYS - 3) * DAY);
  for (const day of [old, kept]) await run("INSERT INTO metrics_comms_day(day,calls,chat_messages) VALUES(?,?,?)", day, 4, 10);
  await comms.sweepComms(now);
  const days = (await all<{ day: string }>("SELECT day FROM metrics_comms_day ORDER BY day")).map((r) => r.day);
  assert.deepEqual(days, [kept]);
});

test("the views: 30 days, 26 weeks from Monday, 12 months – sums, maxima and shares", async () => {
  await metrics.clearMetrics();
  // A fixed Wednesday at noon (local time).
  const now = new Date(2026, 9, 14, 12).getTime();
  const d = (offset: number) => metrics.localDay(now - offset * DAY);
  const rows: [string, number, number, number, number, number, number, number, number][] = [
    // day, calls, seconds, people, media server, peak people, messages, active, relay
    [d(0), 2, 1200, 6, 1, 5, 30, 4, 1],
    [d(1), 1, 600, 2, 0, 9, 10, 7, 0],
    [d(9), 3, 1800, 9, 3, 4, 5, 2, 0],
    [d(200), 4, 2400, 8, 0, 3, 1, 1, 0],
  ];
  for (const [day, calls, seconds, people, server, peak, messages, active, relay] of rows)
    await run(
      "INSERT INTO metrics_comms_day(day,calls,call_seconds,call_people,calls_media_server,peak_people,chat_messages,active_channels,calls_ice,calls_relay) VALUES(?,?,?,?,?,?,?,?,?,?)",
      day,
      calls,
      seconds,
      people,
      server,
      peak,
      messages,
      active,
      calls,
      relay,
    );
  const days = await comms.commsHistory("day", now);
  assert.equal(days.buckets.length, 30);
  assert.equal(days.buckets.at(-1)!.key, d(0));
  assert.equal(days.buckets.at(-1)!.calls, 2);
  assert.equal(days.buckets.at(-1)!.minutes, 20);
  assert.equal(days.buckets.at(-1)!.avgSize, 3);
  assert.equal(days.buckets.at(-1)!.mediaServerShare, 0.5);
  assert.equal(days.buckets.at(-1)!.relayShare, 0.5);
  assert.equal(days.buckets[0].avgSize, null, "no call: no average");
  assert.equal(days.total.calls, 6, "the 200 days old row is outside 30 days");
  const weeks = await comms.commsHistory("week", now);
  assert.equal(weeks.buckets.length, 26);
  // The current week starts on Monday 12 October 2026.
  assert.equal(weeks.buckets.at(-1)!.key, "2026-10-12");
  assert.equal(weeks.buckets.at(-1)!.calls, 3);
  assert.equal(weeks.buckets.at(-1)!.peakPeople, 9, "the highest day");
  assert.equal(weeks.buckets.at(-1)!.activeChannels, 7, "the highest day, not a sum");
  assert.equal(weeks.buckets.at(-2)!.calls, 3);
  const months = await comms.commsHistory("month", now);
  assert.equal(months.buckets.length, 12);
  assert.equal(months.buckets.at(-1)!.key, "2026-10");
  assert.equal(months.total.calls, 10);
  assert.equal(months.total.chatMessages, 46);
  assert.equal(months.since, d(200));
});

test("the answer: administrators only, numbers only", async () => {
  await assert.rejects(() => comms.commsStatsFor(ed), (e: { status?: number }) => e.status === 403);
  await assert.rejects(() => comms.commsStatsFor({ ...olga, apiScope: "read" }), (e: { status?: number }) => e.status === 403);
  await metrics.clearMetrics();
  // Something to show: a running call, a message, a day of history.
  const oc = id();
  const { call } = await store.joinCall(olga, { kind: "page", id: room }, oc);
  const channel = createdResult(await act(olga, { action: "chat.channel.create", spaceId: team, name: "vertraulich" })).id;
  await act(olga, { action: "chat.send", channelId: channel, text: "Kennwort ist Pinguin42" });
  process.env.CALLS_WHISPER_URL = `http://127.0.0.1:${tcpAddress(whisper.address()).port}`;
  try {
    for (const range of comms.COMMS_RANGES) {
      const answer = await comms.commsStatsFor(olga, range);
      assert.equal(answer.live.calls, 1);
      assert.equal(answer.health.whisper.configured, true);
      assert.equal(answer.health.whisper.reachable, true);
      assert.equal(answer.health.turn.configured, false);
      assert.equal(answer.health.livekit.configured, false);
      const text = JSON.stringify(answer);
      for (const secret of [olga.id, ed.id, olga.name, ed.name, olga.email, wid, "Geheimfirma", team, room, "Vertrauliche Runde", call.id, channel, "vertraulich", "Pinguin42", "127.0.0.1"])
        assert.ok(!text.includes(secret), `the answer must not contain ${secret}`);
      // Every value is a number, a boolean, null, a day or a fixed word.
      const walk = (v: JsonValue | undefined, path: string): void => {
        if (v === null || v === true || v === false || anyNumber.safeParse(v).success) return;
        const text = z.string().safeParse(v);
        if (text.success) return assert.match(text.data, /^(\d{4}-\d{2}(-\d{2})?|total|day|week|month|none|google|own|off|local|external|\d+\.\d+\.\d+)$/, `${path}: ${text.data}`);
        if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[${i}]`));
        for (const [k, x] of Object.entries(z.record(z.string(), parsedJson.optional()).parse(v))) walk(x, `${path}.${k}`);
      };
      walk(answer, "answer");
    }
  } finally {
    delete process.env.CALLS_WHISPER_URL;
    await store.leaveCall(olga, call.id, oc);
  }
});

test("the admin route answers view=comms and the calls route takes the ICE report", () => {
  const admin = readFileSync(join(import.meta.dirname, "../app/api/admin/monitoring/handler.ts"), "utf8");
  assert.match(admin, /view === "comms"/);
  assert.match(admin, /commsStatsFor\(user,/);
  const calls = readFileSync(join(import.meta.dirname, "../app/api/calls/[...path]/handler.ts"), "utf8");
  assert.match(calls, /case "ice":[\s\S]*?relay: z\.boolean\(\), transport: z\.enum\(\["mesh", "livekit"\]\)[\s\S]*?await participant\(user, b\.call, b\.client\)/);
});

test("Prometheus: the same numbers with Flowplan's names", async () => {
  const families = await comms.commsPrometheus();
  const names = families.map((f) => f.name);
  for (const n of ["calls_running", "call_participants", "call_recordings_running", "chat_messages_last_hour", "calls_today", "calls_turn_configured"]) assert.ok(names.includes(n), n);
  for (const f of families) assert.match(f.name, /^[a-z_]+$/);
  const { prometheusMetrics } = await import("../modules/admin/instance-ops");
  const text = await prometheusMetrics();
  assert.match(text, /# TYPE flowplan_calls_running gauge/);
  assert.match(text, /flowplan_calls_running\{transport="p2p"\} \d+/);
});
