import test from "node:test";
import assert from "node:assert/strict";
import nodemailer from "nodemailer";
import { senderAddress, senderSetting, type MailConfig } from "../lib/mail";

// What people write into SMTP_FROM still sends, from the right address.
const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });

test("SMTP_FROM: quotes around the whole value and an @ in the name do not stop the mail", async () => {
  for (const [value, name] of [
    ["Flowplan <a@example.org>", "Flowplan"],
    ['"Flowplan <a@example.org>"', "Flowplan"],
    ["'Flowplan <a@example.org>'", "Flowplan"],
    [' "Flowplan" <a@example.org> ', "Flowplan"],
    ['"Flow, Plan" <a@example.org>', "Flow, Plan"],
    ["O'Brien's Flowplan <a@example.org>", "O'Brien's Flowplan"],
    ["Team @ Work <a@example.org>", "Team @ Work"],
    ["'Team @ Work <a@example.org>'", "Team @ Work"],
    ['"Team @ Work" <a@example.org>', "Team @ Work"],
    ["a@example.org", ""],
    ['"a@example.org"', ""],
    ["<a@example.org>", ""],
  ]) {
    const from = senderSetting(value);
    assert.equal(senderAddress({ from } as MailConfig).replace(/^<|>$/g, ""), "a@example.org", value);
    const sent = await transport.sendMail({ from, to: "b@example.org", subject: "x", text: "x" });
    assert.deepEqual(sent.envelope, { from: "a@example.org", to: ["b@example.org"] }, value);
    const header = /^From: (.*?)\r?$/m.exec(String(sent.message))![1];
    assert.equal(header.replace(/<?a@example\.org>?/, "").replace(/"/g, "").trim(), name, value);
  }
  assert.equal(senderSetting(undefined), "");
  assert.equal(senderSetting("  "), "");
});
