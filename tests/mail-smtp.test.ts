// The browser mail client's SMTP (lib/mail/smtp.ts) against an in-process
// fake server: dot-stuffing, EHLO and sign-in, sending with refused
// recipients, STARTTLS on port 587 (required, nothing in the clear after
// "220", EHLO again), and error mapping.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeSmtp } from "./helpers/mail-fakes";
import { dotStuff, SmtpClient, SmtpError } from "../lib/mail/smtp";
import type { ByteStream } from "../lib/mail/transport";

const enc = new TextEncoder();
const dec = new TextDecoder();

test("dot-stuffing doubles leading dots, makes line ends CRLF and ends with CRLF.CRLF", () => {
  const out = dec.decode(dotStuff(enc.encode(".hidden\nline\r\n..two\rlast.")));
  assert.equal(out, "..hidden\r\nline\r\n...two\r\nlast.\r\n.\r\n");
  assert.equal(dec.decode(dotStuff(enc.encode("a\r\n.\r\n"))), "a\r\n..\r\n.\r\n");
  assert.equal(dec.decode(dotStuff(enc.encode(""))), ".\r\n");
});

const EHLO = "250-mail.example.org\r\n250-PIPELINING\r\n250-SIZE 1000\r\n250-8BITMIME\r\n250-AUTH PLAIN LOGIN XOAUTH2\r\n250 ENHANCEDSTATUSCODES\r\n";

function server(handler?: (line: string) => string | undefined) {
  return fakeSmtp("220 mail.example.org ESMTP\r\n", (line) => {
    const custom = handler?.(line);
    if (custom !== undefined) return custom;
    if (/^EHLO /.test(line)) return EHLO;
    if (/^AUTH PLAIN /.test(line)) return "235 2.7.0 Authentication successful\r\n";
    if (/^MAIL FROM:/.test(line)) return "250 2.1.0 Ok\r\n";
    if (/^RCPT TO:<nobody@/.test(line)) return "550 5.1.1 <nobody@example.org>: Recipient address rejected\r\n";
    if (/^RCPT TO:/.test(line)) return "250 2.1.5 Ok\r\n";
    if (/^QUIT/.test(line)) return "221 2.0.0 Bye\r\n";
    return "502 5.5.2 Error: command not recognized\r\n";
  });
}

test("on a TLS connection: EHLO, AUTH PLAIN, send; a refused recipient is reported", async () => {
  const fake = server();
  const smtp = await SmtpClient.connect(fake.client, { host: "mail.example.org", secure: true });
  assert.equal(smtp.maxSize, 1000);
  assert.deepEqual(smtp.authMechanisms, ["PLAIN", "LOGIN", "XOAUTH2"]);
  assert.equal(fake.server.log[0], "EHLO [127.0.0.1]", "the EHLO name says nothing about the device");
  await smtp.login("me@example.org", "secret");
  assert.equal(Buffer.from(fake.server.log[1].slice("AUTH PLAIN ".length), "base64").toString(), "\u0000me@example.org\u0000secret");

  const data = enc.encode("Subject: hi\r\n\r\n.leading dot\r\nok\r\n");
  const result = await smtp.send("me@example.org", ["you@example.org", "nobody@example.org"], data);
  assert.deepEqual(result.accepted, ["you@example.org"]);
  assert.equal(result.rejected[0].code, 550);
  assert.match(result.response, /queued as 42/);
  assert.equal(fake.server.log[2], `MAIL FROM:<me@example.org> SIZE=${data.length}`);
  assert.equal(dec.decode(fake.messages[0]), "Subject: hi\r\n\r\n..leading dot\r\nok\r\n");
  await smtp.quit();
});

test("a large message goes out in pieces, whole, and says how far it is", async () => {
  const fake = server();
  const smtp = await SmtpClient.connect(fake.client, { host: "mail.example.org", secure: true });
  smtp.extensions.delete("SIZE");
  // Lines that start with a dot, so pieces end inside what is stuffed too.
  const data = enc.encode(`Subject: big\r\n\r\n${".dots and text\r\n".repeat(50_000)}`);
  const said: number[] = [];
  await smtp.send("me@example.org", ["you@example.org"], data, (written, total) => said.push(written / total));
  assert.ok(said.length > 2);
  assert.deepEqual([said.at(-1), said], [1, [...said].sort((a, b) => a - b)]);
  assert.equal(dec.decode(fake.messages[0]), dec.decode(data).replace(/^\./gm, ".."));
  await smtp.quit();
});

test("too large, no accepted recipient, and line breaks in addresses are refused", async () => {
  const fake = server();
  const smtp = await SmtpClient.connect(fake.client, { host: "mail.example.org", secure: true });
  await assert.rejects(smtp.send("me@example.org", ["a@b.c"], new Uint8Array(2000)), (e: unknown) => e instanceof SmtpError && e.kind === "size");
  await assert.rejects(smtp.send("me@example.org", ["nobody@example.org"], enc.encode("x")), (e: unknown) => e instanceof SmtpError && e.kind === "recipient");
  await assert.rejects(smtp.send("me@example.org", ["a@b.c>\r\nRCPT TO:<evil@x.y"], enc.encode("x")), /Not an e-mail address/);
  await assert.rejects(smtp.send("me@example.org", ["jürgen@bücher.de"], enc.encode("x")), /non-ASCII/);
  smtp.close();
});

test("a wrong password is an authentication error with its codes", async () => {
  const fake = server((line) => (/^AUTH LOGIN$/.test(line) ? "334 VXNlcm5hbWU6\r\n" : /^AUTH/.test(line) ? "535 5.7.8 Error: authentication failed: bad credentials\r\n" : undefined));
  const smtp = await SmtpClient.connect(fake.client, { host: "mail.example.org", secure: true });
  const error = await smtp.authPlain("me", "wrong").catch((e: unknown) => e);
  assert.ok(error instanceof SmtpError);
  assert.equal(error.kind, "auth");
  assert.equal(error.code, 535);
  assert.equal(error.enhanced, "5.7.8");
  assert.match(error.message, /bad credentials/);
  smtp.close();
});

test("AUTH LOGIN sends user and password after the server's prompts", async () => {
  const fake = server((line) => {
    if (/^AUTH LOGIN$/.test(line)) return "334 VXNlcm5hbWU6\r\n";
    if (line === Buffer.from("me").toString("base64")) return "334 UGFzc3dvcmQ6\r\n";
    if (line === Buffer.from("pw").toString("base64")) return "235 2.7.0 ok\r\n";
    return undefined;
  });
  const smtp = await SmtpClient.connect(fake.client, { host: "mail.example.org", secure: true });
  await smtp.authLogin("me", "pw");
  smtp.close();
});

/** A stand-in for TLS: the same pipe, marked as upgraded. */
const fakeUpgrade = (upgraded: string[]) => async (stream: ByteStream, host: string) => {
  upgraded.push(host);
  return stream;
};

test("port 587: STARTTLS first, then EHLO again, then sign-in", async () => {
  let tls = false;
  const fake = fakeSmtp("220 hi\r\n", (line) => {
    if (/^EHLO/.test(line)) return tls ? EHLO : "250-hi\r\n250-STARTTLS\r\n250 SIZE 10\r\n";
    if (line === "STARTTLS") {
      tls = true;
      return "220 2.0.0 Ready to start TLS\r\n";
    }
    if (/^AUTH PLAIN/.test(line)) return tls ? "235 ok\r\n" : "530 must issue STARTTLS first\r\n";
    return "250 ok\r\n";
  });
  const upgraded: string[] = [];
  const smtp = await SmtpClient.connect(fake.client, { host: "smtp.example.org", secure: false, upgrade: fakeUpgrade(upgraded) });
  assert.deepEqual(upgraded, ["smtp.example.org"]);
  assert.deepEqual(fake.server.log, ["EHLO [127.0.0.1]", "STARTTLS", "EHLO [127.0.0.1]"]);
  assert.equal(smtp.isSecure, true);
  assert.equal(smtp.maxSize, 1000, "the capabilities from before TLS are forgotten");
  await smtp.login("me", "pw");
  smtp.close();
});

test("port 587 without STARTTLS is refused before any credentials", async () => {
  const fake = fakeSmtp("220 hi\r\n", (line) => (/^EHLO/.test(line) ? "250-hi\r\n250 AUTH PLAIN\r\n" : "250 ok\r\n"));
  await assert.rejects(SmtpClient.connect(fake.client, { host: "smtp.example.org", secure: false, upgrade: fakeUpgrade([]) }), (e: unknown) => e instanceof SmtpError && e.kind === "tls");
  assert.deepEqual(fake.server.log, ["EHLO [127.0.0.1]"]);
});

test("bytes after the STARTTLS go-ahead (command injection) end the connection", async () => {
  const fake = fakeSmtp("220 hi\r\n", (line) => {
    if (/^EHLO/.test(line)) return "250-hi\r\n250 STARTTLS\r\n";
    if (line === "STARTTLS") return "220 go ahead\r\n250-injected\r\n250 AUTH PLAIN\r\n";
    return "250 ok\r\n";
  });
  const upgraded: string[] = [];
  await assert.rejects(SmtpClient.connect(fake.client, { host: "smtp.example.org", secure: false, upgrade: fakeUpgrade(upgraded) }), /after agreeing to start TLS/);
  assert.deepEqual(upgraded, []);
});

test("an unencrypted client never sends credentials", async () => {
  // Reaching an insecure client needs a server that skips STARTTLS checks: build one by hand.
  const fake = server();
  const smtp = await SmtpClient.connect(fake.client, { host: "mail.example.org", secure: true });
  (smtp as unknown as { secure: boolean }).secure = false;
  await assert.rejects(smtp.authPlain("me", "pw"), (e: unknown) => e instanceof SmtpError && e.kind === "tls");
  await assert.rejects(smtp.send("me@example.org", ["a@b.c"], enc.encode("x")), (e: unknown) => e instanceof SmtpError && e.kind === "tls");
  assert.ok(!fake.server.log.some((line) => line.startsWith("AUTH")));
  smtp.close();
});

test("multi-line replies and a refused greeting", async () => {
  const fake = fakeSmtp("554-mail.example.org\r\n554 5.7.1 No SMTP service here\r\n", () => "250 ok\r\n");
  await assert.rejects(SmtpClient.connect(fake.client, { host: "mail.example.org", secure: true }), (e: unknown) => e instanceof SmtpError && e.code === 554 && /mail\.example\.org No SMTP/.test(e.message));
});
