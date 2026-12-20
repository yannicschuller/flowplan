// Finding mail servers (modules/mail/autoconfig.ts): the built-in providers,
// Thunderbird's autoconfig XML (placeholders, entities, only settings the
// relay reaches, never plain text), the lookup order, guesses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { autoconfigUrls, builtinSettings, discoverSettings, parseAutoconfig, parseXml, splitAddress } from "../modules/mail/autoconfig";

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<!-- an ISPDB entry -->
<clientConfig version="1.1">
  <emailProvider id="example.de">
    <domain>example.de</domain>
    <domain>example-mail.de</domain>
    <displayName>Example &amp; Co</displayName>
    <incomingServer type="imap">
      <hostname>imap.%EMAILDOMAIN%</hostname>
      <port>143</port>
      <socketType>STARTTLS</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-cleartext</authentication>
    </incomingServer>
    <incomingServer type="imap">
      <hostname>imap.%EMAILDOMAIN%</hostname>
      <port>993</port>
      <socketType>SSL</socketType>
      <username>%EMAILLOCALPART%</username>
      <authentication>password-cleartext</authentication>
      <authentication>OAuth2</authentication>
    </incomingServer>
    <incomingServer type="pop3">
      <hostname>pop.example.de</hostname><port>995</port><socketType>SSL</socketType>
      <username>%EMAILADDRESS%</username><authentication>password-cleartext</authentication>
    </incomingServer>
    <outgoingServer type="smtp">
      <hostname>smtp.example.de</hostname>
      <port>25</port>
      <socketType>plain</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-cleartext</authentication>
    </outgoingServer>
    <outgoingServer type="smtp">
      <hostname><![CDATA[smtp.example.de]]></hostname>
      <port>587</port>
      <socketType>STARTTLS</socketType>
      <username>%EMAILADDRESS%</username>
      <authentication>password-encrypted</authentication>
      <authentication>password-cleartext</authentication>
    </outgoingServer>
  </emailProvider>
</clientConfig>`;

test("autoconfig XML: placeholders resolved, only TLS settings the relay reaches", () => {
  const settings = parseAutoconfig(XML, "max@example.de");
  assert.ok(settings);
  assert.equal(settings.provider, "Example & Co");
  assert.deepEqual(settings.imap, [{ host: "imap.example.de", port: 993, socket: "SSL", username: "max", auth: ["password", "oauth2"] }]);
  assert.deepEqual(settings.smtp, [{ host: "smtp.example.de", port: 587, socket: "STARTTLS", username: "max@example.de", auth: ["password"] }]);
});

test("autoconfig XML without usable servers, or broken, gives nothing", () => {
  assert.equal(parseAutoconfig(XML.replace(/993/g, "143"), "max@example.de"), null);
  assert.equal(parseAutoconfig("<html><body>Not found</body></html>", "max@example.de"), null);
  assert.equal(parseAutoconfig("", "max@example.de"), null);
  assert.equal(parseAutoconfig(XML.replace("imap.%EMAILDOMAIN%</hostname>\n      <port>993", "evil host!</hostname>\n      <port>993"), "max@example.de"), null);
  assert.ok(parseXml("<a><b>unclosed</a>"));
});

test("built-in providers", () => {
  const gmail = builtinSettings("someone@gmail.com");
  assert.equal(gmail?.oauth, "google");
  assert.deepEqual(gmail?.imap[0], { host: "imap.gmail.com", port: 993, socket: "SSL", username: "someone@gmail.com", auth: ["oauth2", "password"] });
  assert.equal(builtinSettings("x@outlook.de")?.smtp[0].socket, "STARTTLS");
  assert.equal(builtinSettings("x@posteo.de")?.imap[0].host, "posteo.de");
  for (const address of ["a@icloud.com", "a@mailbox.org", "a@fastmail.com", "a@gmx.de", "a@web.de", "a@t-online.de", "a@yahoo.com"]) assert.ok(builtinSettings(address), address);
  assert.equal(builtinSettings("a@unknown.example"), null);
});

test("lookup order: built-in first; else the domain's file, then ISPDB, then guesses", async () => {
  const asked: string[] = [];
  const fetchText = async (url: string) => {
    asked.push(url);
    return url.startsWith("https://autoconfig.thunderbird.net/") ? XML : null;
  };
  const found = await discoverSettings("max@example.de", fetchText);
  assert.deepEqual(asked, ["https://autoconfig.example.de/mail/config-v1.1.xml?emailaddress=max%40example.de", "https://autoconfig.thunderbird.net/v1.1/example.de"]);
  assert.deepEqual(found.map((s) => s.source), ["ispdb", "guess"]);
  assert.equal(found[1].imap[0].host, "imap.example.de");

  asked.length = 0;
  const gmail = await discoverSettings("me@gmail.com", fetchText);
  assert.deepEqual(gmail.map((s) => s.source), ["builtin"]);
  assert.deepEqual(asked, [], "known providers are not looked up");

  assert.deepEqual(await discoverSettings("not an address", fetchText), []);
  assert.deepEqual(await discoverSettings("x@evil/../domain", fetchText), []);
});

test("addresses and URLs", () => {
  assert.deepEqual(splitAddress(" Max.Muster@Example.DE "), { local: "Max.Muster", domain: "example.de" });
  assert.equal(splitAddress("a@127.0.0.1"), null);
  assert.equal(autoconfigUrls("x@y")[0], undefined);
});
