// The SMTP test e-mail (#793): the "sending failed" prefix follows the
// reader's language, and a refused login gets advice next to the
// certificate hint (lib/mail.ts smtpAuthHint). The SMTP connection is
// replaced by a function that fails like nodemailer does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-smtp-hint-"));
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "flowplan@example.test";
const { sendTestMail, setMailSender, smtpAuthHint, smtpHint } = await import("../lib/mail");
const { withContentLocale } = await import("../lib/content-locale");
const en = <T>(fn: () => T) => withContentLocale("en", fn);

const METHOD = "Invalid login: 504 5.7.4 Unrecognized authentication type [AM0PR01CA0001.eurprd01.prod.exchangelabs.com]";
const PASSWORD = "Invalid login: 535 5.7.3 Authentication unsuccessful [BN9PR03CA0001.namprd03.prod.outlook.com]";
const M365_OFF = "Invalid login: 535 5.7.139 Authentication unsuccessful, SmtpClientAuthentication is disabled for the Tenant.";

test("a refused login method or password gets advice; other errors none", () => {
  assert.match(en(() => smtpAuthHint(METHOD)), /^ – the server rejects the login method: use port 587 with STARTTLS .*enable SMTP AUTH for the mailbox \(Microsoft 365\) or leave SMTP_USER empty/);
  assert.match(smtpAuthHint(METHOD), /^ – der Server lehnt die Anmeldeart ab: nutze Port 587 mit STARTTLS/);
  // Microsoft 365 with SMTP AUTH switched off for the tenant: the method, not the password.
  assert.match(en(() => smtpAuthHint(M365_OFF)), /rejects the login method/);
  assert.match(en(() => smtpAuthHint(PASSWORD)), /^ – the server rejects the user name or password: check SMTP_USER and SMTP_PASSWORD/);
  assert.match(en(() => smtpAuthHint("Invalid login: 535 Incorrect authentication data")), /user name or password/);
  for (const other of ["connect ECONNREFUSED 127.0.0.1:587", "Greeting never received", "Message failed: 550 5.7.1 Relaying denied", "Port 5354 closed"])
    assert.equal(smtpAuthHint(other), "", other);
  // A certificate error keeps its own hint.
  assert.match(en(() => smtpHint("self-signed certificate in certificate chain")), /SMTP_TLS_CA/);
  assert.match(en(() => smtpHint(PASSWORD)), /SMTP_PASSWORD/);
});

test("the test e-mail: the prefix in the reader's language, the server's answer and the advice", async () => {
  setMailSender(async () => {
    throw new Error(METHOD);
  });
  try {
    await assert.rejects(
      en(() => sendTestMail("admin@example.test")),
      (e: { status?: number; message: string }) => {
        assert.equal(e.status, 502);
        assert.ok(e.message.startsWith(`Sending failed: ${METHOD} – the server rejects the login method`), e.message);
        return true;
      },
    );
    await assert.rejects(sendTestMail("admin@example.test"), (e: { message: string }) => e.message.startsWith(`Senden fehlgeschlagen: ${METHOD} – der Server lehnt die Anmeldeart ab`));
    setMailSender(async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:587");
    });
    await assert.rejects(en(() => sendTestMail("admin@example.test")), (e: { message: string }) => e.message === "Sending failed: connect ECONNREFUSED 127.0.0.1:587");
  } finally {
    setMailSender(undefined);
  }
});
