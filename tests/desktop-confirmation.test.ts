import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-desktop-confirmation-"));
process.env.APP_URL = "https://flowplan.example.test";
const { id, run } = await import("../modules/platform/db");
const { cookieName, createSession } = await import("../modules/auth/auth");
const { securityWritesSettled } = await import("../modules/auth/security-events");
const { inRequestScope } = await import("./helpers/next-request");
const { GET } = await import("../app/api/auth/[action]/handler");

test("the desktop confirmation form keeps the POST origin without sharing the challenge URL", async () => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Sam", "sam@example.test");
  const { token } = await createSession(uid, [], undefined, {}, new Headers());
  await securityWritesSettled();

  async function desktop(challenge: string) {
    const req = new Request(`${process.env.APP_URL}/api/auth/desktop?challenge=${challenge}`, {
      headers: { cookie: `${cookieName}=${token}` },
    });
    const { value, settled } = await inRequestScope(req, () => GET(req, { params: Promise.resolve({ action: "desktop" }) }));
    await settled;
    return value;
  }

  const confirmation = await desktop("a".repeat(43));
  assert.equal(confirmation.status, 200);
  assert.match(await confirmation.text(), /<form method="post" action="\/api\/auth\/desktop"/);
  assert.equal(confirmation.headers.get("Referrer-Policy"), "strict-origin");
  const invalid = await desktop("invalid");
  assert.equal(invalid.headers.get("Referrer-Policy"), "no-referrer");
});
