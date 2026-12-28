// A queued e-mail goes out in a moment, not only with the worker's next
// round a minute later – also when it was queued in a transaction, and only
// where the worker runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setInterval } from "node:timers/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mail-soon-"));
process.env.SMTP_HOST = "127.0.0.1";
process.env.SMTP_PORT = "9";
const { transaction } = await import("../modules/platform/db");
const { queueMail, setMailSender, startMailWorker } = await import("../modules/notifications/mail");

const sent: string[] = [];
setMailSender(async (m) => { sent.push(m.subject); });
const until = async (n: number, tries = 50) => {
  if (sent.length >= n) return;
  let rounds = 0;
  for await (const _ of setInterval(100)) if (sent.length >= n || ++rounds === tries) return;
};

test("queued mail is sent by itself within seconds, each once", async () => {
  await queueMail("eva@example.org", "Before the worker", "x", "x");
  // A mail goes out a second after it was queued: this one must not.
  await until(1, 13);
  assert.deepEqual(sent, []);
  startMailWorker(async () => 0);
  await transaction(async () => { await queueMail("eva@example.org", "In a transaction", "x", "x"); });
  await queueMail("eva@example.org", "Right after", "x", "x");
  await until(3);
  assert.deepEqual([...sent].sort(), ["Before the worker", "In a transaction", "Right after"]);
  await queueMail("eva@example.org", "Later", "x", "x");
  await until(4);
  assert.equal(sent.at(-1), "Later");
});
