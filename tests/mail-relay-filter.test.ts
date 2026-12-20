// Where the mail relay may connect (modules/instance/mail-relay-filter.ts,
// docs/specs/mail.md): public unicast only, the mail ports only, and the
// administrators' deny and allow lists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blockedAddress, hostRule, ipv6Bytes, isMailRelayPort, judgeHost, localName, mappedIPv4, mailRelayHostEntry, normalHost, publicAddress, rulesOf } from "../modules/instance/mail-relay-filter";

test("IPv4: private, loopback, link-local, CGNAT, multicast and reserved are refused", () => {
  for (const ip of [
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "127.8.9.10",
    "169.254.169.254",
    "169.254.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.0.2.10",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.19.255.255",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "239.255.255.250",
    "240.0.0.1",
    "255.255.255.255",
  ])
    assert.equal(blockedAddress(ip), true, ip);
});

test("IPv4: public addresses pass, also next to the blocked ranges", () => {
  for (const ip of ["1.1.1.1", "8.8.8.8", "9.255.255.255", "11.0.0.1", "100.63.255.255", "100.128.0.1", "126.255.255.255", "128.0.0.1", "169.253.1.1", "172.15.255.255", "172.32.0.1", "192.167.1.1", "192.169.0.1", "198.17.255.255", "198.20.0.1", "223.255.255.255", "212.227.15.183"])
    assert.equal(publicAddress(ip), ip, ip);
});

test("IPv6: only global unicast without special blocks", () => {
  for (const ip of [
    "::",
    "::1",
    "0:0:0:0:0:0:0:1",
    "fe80::1",
    "fe80::1%eth0",
    "febf::1",
    "fec0::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "ff02::1",
    "ff05::2",
    "100::1",
    "64:ff9b::7f00:1",
    "64:ff9b:1::1",
    "2001::1",
    "2001:0:4136:e378:8000:63bf:3fff:fdd2",
    "2001:10::1",
    "2001:db8::1",
    "2001:db8:ffff::1",
    "2002:7f00:1::1",
    "2002:c0a8:101::1",
    "3fff::1",
    "::127.0.0.1",
    "::10.0.0.1",
    "4000::1",
    "e000::1",
    "not-an-ip",
    "",
  ])
    assert.equal(blockedAddress(ip), true, ip);
  for (const ip of ["2a00:1450:4001:80b::200a", "2606:4700:4700::1111", "2001:4860:4860::8888", "2620:fe::fe", "2001:1c00::1", "3ffe::1"]) assert.ok(publicAddress(ip), ip);
});

test("IPv4-mapped IPv6 is judged by its IPv4 address and connects as IPv4", () => {
  for (const ip of ["::ffff:127.0.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:7f00:0001", "::ffff:169.254.169.254", "::ffff:10.1.2.3", "::ffff:0.0.0.0", "::FFFF:192.168.0.1", "::ffff:100.64.1.1"])
    assert.equal(blockedAddress(ip), true, ip);
  assert.equal(mappedIPv4("::ffff:7f00:1"), "127.0.0.1");
  assert.equal(publicAddress("::ffff:8.8.8.8"), "8.8.8.8");
  assert.equal(publicAddress("::ffff:808:808"), "8.8.8.8");
  assert.equal(mappedIPv4("2001:db8::1"), null);
});

test("IPv6 parsing", () => {
  assert.deepEqual([...ipv6Bytes("::1")!], [...Array(15).fill(0), 1]);
  assert.deepEqual([...ipv6Bytes("1:2:3:4:5:6:1.2.3.4")!].slice(12), [1, 2, 3, 4]);
  assert.equal(ipv6Bytes("1::2::3"), null);
  assert.equal(ipv6Bytes("12345::"), null);
  assert.equal(ipv6Bytes("1.2.3.4"), null);
  assert.equal(ipv6Bytes("fe80::1%lo"), null);
});

test("ports: IMAP over TLS and SMTP submission only", () => {
  for (const p of [993, 465, 587]) assert.equal(isMailRelayPort(p), true);
  for (const p of [25, 143, 110, 995, 80, 443, 22, 0, -1, 993.5]) assert.equal(isMailRelayPort(p), false, String(p));
});

test("host names", () => {
  assert.equal(normalHost("IMAP.Example.org."), "imap.example.org");
  assert.equal(normalHost("[2001:db8::1]"), "2001:db8::1");
  assert.equal(normalHost("1.2.3.4"), "1.2.3.4");
  for (const bad of ["", "localhost", "example", "a..b", "-a.example.org", "a-.example.org", "exa mple.org", "a/b.org", "x".repeat(64) + ".org", "1.2.3.999", "fe80::1%eth0", "user@example.org", "example.org:993"])
    assert.equal(normalHost(bad), null, String(bad));
  for (const local of ["localhost", "mail.localhost", "printer.local", "db.internal", "nas.home.arpa", "x.lan"]) assert.equal(localName(local), true, local);
  assert.equal(localName("imap.gmail.com"), false);
  assert.equal(localName("127.0.0.1"), false);
});

test("deny and allow lists by name, subdomain, address and range", () => {
  for (const ok of ["example.org", "*.example.org", "203.0.113.5", "203.0.113.0/24", "2001:db8::/32", "::1", "0.0.0.0/0"]) assert.equal(mailRelayHostEntry(ok), true, ok);
  for (const bad of ["", "*", "http://example.org", "example.org:993", "1.2.3.4/33", "1.2.3.4/x", "2001:db8::/129", "*.*.org", "a b"]) assert.equal(mailRelayHostEntry(bad), false, bad);
  const pub = ["212.227.15.183"];
  const none = { deny: [], allow: [] };
  assert.deepEqual(judgeHost("imap.example.org", pub, none), { ok: true, addresses: pub });
  // Deny: a name covers its subdomains, "*." only the subdomains.
  assert.deepEqual(judgeHost("imap.example.org", pub, { deny: rulesOf(["example.org"]), allow: [] }), { ok: false, code: "host_denied" });
  assert.deepEqual(judgeHost("example.org", pub, { deny: rulesOf(["*.example.org"]), allow: [] }).ok, true);
  assert.deepEqual(judgeHost("imap.example.org", pub, { deny: rulesOf(["*.example.org"]), allow: [] }).ok, false);
  assert.deepEqual(judgeHost("imap.notexample.org", pub, { deny: rulesOf(["example.org"]), allow: [] }).ok, true);
  // By the resolved address.
  assert.deepEqual(judgeHost("imap.other.org", pub, { deny: rulesOf(["212.227.0.0/16"]), allow: [] }), { ok: false, code: "host_denied" });
  // Allow: only what is listed.
  const allow = { deny: [], allow: rulesOf(["gmail.com", "outlook.office365.com"]) };
  assert.equal(judgeHost("imap.gmail.com", pub, allow).ok, true);
  assert.equal(judgeHost("outlook.office365.com", pub, allow).ok, true);
  assert.deepEqual(judgeHost("imap.example.org", pub, allow), { ok: false, code: "host_denied" });
  // Deny wins over allow.
  assert.equal(judgeHost("imap.gmail.com", pub, { deny: rulesOf(["imap.gmail.com"]), allow: allow.allow }).ok, false);
  // Allowed by a range only: the relay reaches the addresses inside it, not the name's others.
  const range = { deny: [], allow: rulesOf(["212.227.0.0/16"]) };
  assert.deepEqual(judgeHost("mail.example.org", ["212.227.15.183", "8.8.8.8"], range), { ok: true, addresses: ["212.227.15.183"] });
  assert.deepEqual(judgeHost("mail.example.org", ["8.8.8.8"], range), { ok: false, code: "host_denied" });
  // Allowed by name: every public address of it.
  assert.deepEqual(judgeHost("imap.gmail.com", ["212.227.15.183", "8.8.8.8"], allow), { ok: true, addresses: ["212.227.15.183", "8.8.8.8"] });
  // The allow list never opens internal addresses.
  assert.deepEqual(judgeHost("mail.corp.example", ["10.0.0.5"], { deny: [], allow: rulesOf(["10.0.0.0/8"]) }), { ok: false, code: "address_blocked" });
  // Every address must be public: one internal address refuses the host.
  assert.deepEqual(judgeHost("rebind.example.org", ["8.8.8.8", "127.0.0.1"], none), { ok: false, code: "address_blocked" });
  assert.deepEqual(judgeHost("rebind.example.org", ["8.8.8.8", "::ffff:127.0.0.1"], none), { ok: false, code: "address_blocked" });
  assert.deepEqual(judgeHost("empty.example.org", [], none), { ok: false, code: "address_blocked" });
  // IPv4-mapped addresses connect as IPv4, duplicates once.
  assert.deepEqual(judgeHost("x.example.org", ["::ffff:8.8.8.8", "8.8.8.8"], none), { ok: true, addresses: ["8.8.8.8"] });
  // Loopback only with the test option.
  assert.equal(judgeHost("127.0.0.1", ["127.0.0.1"], none).ok, false);
  assert.equal(judgeHost("127.0.0.1", ["127.0.0.1"], none, { allowLoopback: true }).ok, true);
  assert.equal(judgeHost("10.0.0.1", ["10.0.0.1"], none, { allowLoopback: true }).ok, false);
  assert.equal(hostRule("*.Example.ORG")?.kind, "name");
});
