// LDAP sign-in and group sync (modules/auth/ldap.ts, modules/auth/ldap-auth.ts) against a
// small fake directory speaking the BER subset over TCP.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Socket } from "node:net";
import type { Identity } from "../modules/shared/types";
import { tcpAddress } from "./helpers/tcp-address";
const dir = mkdtempSync(join(tmpdir(), "flowplan-ldap-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { run, id, one } = await import("../modules/platform/db");
const ldap = await import("../modules/auth/ldap");
const { ber, tlv, readTlv, children, readInt, decodeFilter, encodeFilter, parseLdapFilter, escapeFilterValue, escapeDnValue, firstRdnValue, userFilter } = ldap;
type LdapFilter = import("../modules/auth/ldap").LdapFilter;

// ---- The fake directory ----

type Person = { password?: string; attrs: Record<string, string[]> };
const BASE = "dc=example,dc=org";
const directory = new Map<string, Person>();
const SERVICE = "cn=flowplan,ou=services,dc=example,dc=org";
const NEEDS_TLS = "cn=needs-tls,ou=services,dc=example,dc=org";
function person(uid: string, extra: Record<string, string[]> = {}, password = "secret-pw") {
  directory.set(`uid=${uid},ou=people,${BASE}`, {
    password,
    attrs: { objectClass: ["inetOrgPerson"], uid: [uid], cn: [`${uid[0].toUpperCase()}${uid.slice(1)} Example`], mail: [`${uid}@example.org`], ...extra },
  });
}
directory.set(BASE, { attrs: { objectClass: ["domain"], dc: ["example"] } });
directory.set(SERVICE, { password: "service-pw", attrs: { objectClass: ["person"], cn: ["flowplan"] } });
person("alice", { memberOf: [`cn=staff,ou=groups,${BASE}`, `cn=Team\\2C Blue,ou=groups,${BASE}`] });
person("bob");
person("locked", { nsAccountLock: ["true"] });
person("eve");
type Received = { filters: string[]; binds: { dn: string; password: string }[] };
const received: Received = { filters: [], binds: [] };

const show = (f: LdapFilter): string => {
  switch (f.type) {
    case "and":
      return `(&${f.filters.map(show).join("")})`;
    case "or":
      return `(|${f.filters.map(show).join("")})`;
    case "not":
      return `(!${show(f.filter)})`;
    case "present":
      return `(${f.attr}=*)`;
    case "substrings":
      return `(${f.attr}=${[f.initial, ...f.any, f.final].map((b) => (b ? escapeFilterValue(b.toString()) : "")).join("*")})`;
    case "extensible":
      return `(${f.attr || ""}${f.dnAttributes ? ":dn" : ""}${f.rule ? `:${f.rule}` : ""}:=${escapeFilterValue(f.value.toString())})`;
    default:
      return `(${f.attr}=${escapeFilterValue(f.value.toString())})`;
  }
};
function evaluate(f: LdapFilter, attrs: Record<string, string[]>): boolean {
  const values = (name: string) => Object.entries(attrs).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] || [];
  switch (f.type) {
    case "and":
      return f.filters.every((x) => evaluate(x, attrs));
    case "or":
      return f.filters.some((x) => evaluate(x, attrs));
    case "not":
      return !evaluate(f.filter, attrs);
    case "present":
      return values(f.attr).length > 0;
    case "substrings":
      return values(f.attr).some((v) => {
        const s = v.toLowerCase();
        let at = 0;
        if (f.initial && !s.startsWith(f.initial.toString().toLowerCase())) return false;
        at = f.initial ? f.initial.length : 0;
        for (const a of f.any) {
          const i = s.indexOf(a.toString().toLowerCase(), at);
          if (i < 0) return false;
          at = i + a.length;
        }
        return !f.final || s.slice(at).endsWith(f.final.toString().toLowerCase());
      });
    // Equality; also for extensible matches (memberOf lists the nested groups here).
    default:
      return values(f.attr || "").some((v) => v.toLowerCase() === f.value.toString().toLowerCase());
  }
}
const result = (tag: number, code: number) => ber.seq(tag, ber.enumerated(code), ber.str(""), ber.str(""));
function serve(socket: Socket) {
  let buffer = Buffer.alloc(0);
  let bound = "";
  const send = (messageId: number, op: Buffer) => socket.write(ber.seq(0x30, ber.int(messageId), op));
  socket.on("error", () => {});
  socket.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (let message = readTlv(buffer); message; message = readTlv(buffer)) {
      buffer = buffer.subarray(message.size);
      const [idTlv, op] = children(message.value);
      const messageId = readInt(idTlv.value);
      if (op.tag === 0x60) {
        const [, name, auth] = children(op.value);
        const dn = name.value.toString(),
          password = auth.value.toString();
        received.binds.push({ dn, password });
        const entry = [...directory.entries()].find(([k]) => k.toLowerCase() === dn.toLowerCase())?.[1];
        const ok = !!entry?.password && entry.password === password;
        bound = ok ? dn : "";
        // A bind as NEEDS_TLS answers like Active Directory without LDAPS: strongerAuthRequired.
        send(messageId, result(0x61, dn === NEEDS_TLS ? 8 : ok ? 0 : 49));
      } else if (op.tag === 0x63) {
        const [base, scope, , , , , filterTlv, attrList] = children(op.value);
        const filter = decodeFilter(filterTlv);
        received.filters.push(show(filter));
        if (!bound) {
          send(messageId, result(0x65, 50));
          continue;
        }
        const baseDn = base.value.toString().toLowerCase();
        if (![...directory.keys()].some((k) => k.toLowerCase() === baseDn)) {
          send(messageId, result(0x65, 32));
          continue;
        }
        const wanted = children(attrList.value).map((a) => a.value.toString().toLowerCase());
        for (const [dn, entry] of directory) {
          const lower = dn.toLowerCase();
          const inScope = readInt(scope.value) === 0 ? lower === baseDn : lower.endsWith(`,${baseDn}`);
          if (!inScope || !evaluate(filter, entry.attrs)) continue;
          const attrs = Object.entries(entry.attrs).filter(([k]) => wanted.includes(k.toLowerCase()));
          send(
            messageId,
            ber.seq(
              0x64,
              ber.str(dn),
              ber.seq(0x30, ...attrs.map(([k, vs]) => ber.seq(0x30, ber.str(k), ber.seq(0x31, ...vs.map((v) => ber.str(v)))))),
            ),
          );
        }
        send(messageId, result(0x65, 0));
      } else if (op.tag === 0x42) socket.end();
      else send(messageId, result(0x78, 2));
    }
  });
}
const server = createServer(serve);
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
// Not closed in an after() hook: node:test may run a top-level hook while
// the file still awaits between tests, and later tests would find the
// server gone. unref() lets the process end without it.
server.unref();
const port = tcpAddress(server.address()).port;
process.env.LDAP_URL = `ldap://127.0.0.1:${port}`;
process.env.LDAP_BASE_DN = BASE;
process.env.LDAP_BIND_DN = SERVICE;
process.env.LDAP_BIND_PASSWORD = "service-pw";
process.env.LDAP_TIMEOUT_MS = "15000";

const { ldapPasswordLogin, directoryPasswordLogin, syncLdapAccounts, testLdapConnection, ldapStatus } = await import("../modules/auth/ldap-auth");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { afterPassword, pendingToken } = await import("../modules/auth/two-factor");
const { twoFactorRequired } = await import("../modules/auth/two-factor-policy");
const { hashPassword } = await import("../modules/auth/local-auth");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

// ---- BER and filters ----

test("BER: the LDAPMessage of a simple bind, lengths and integers", () => {
  const bind = ber.seq(0x30, ber.int(1), ber.seq(0x60, ber.int(3), ber.str("cn=a"), ber.str("p", 0x80)));
  assert.equal(bind.toString("hex"), "3011020101600c0201030404636e3d61800170");
  assert.equal(tlv(0x04, Buffer.alloc(300)).subarray(0, 4).toString("hex"), "0482012c");
  assert.equal(ber.int(128).toString("hex"), "02020080");
  assert.equal(readInt(Buffer.from([0xff])), -1);
  assert.equal(readInt(Buffer.from([0x01, 0x00])), 256);
  assert.equal(readTlv(Buffer.from("3005020101", "hex")), null);
  assert.throws(() => readTlv(Buffer.from("3080", "hex")), /Indefinite/);
  assert.throws(() => readTlv(Buffer.from("3084ffffffff", "hex")), /too large/);
});

test("RFC 4515 filters parse, encode and decode", () => {
  for (const f of [
    "(cn=Babs Jensen)",
    "(!(cn=Tim Howes))",
    "(&(objectClass=Person)(|(sn=Jensen)(cn=Babs J*)))",
    "(o=univ*of*mich*)",
    "(cn=*)",
    "(o=Parens R Us \\28for all your parenthetical needs\\29)",
    "(cn=\\2a)",
    "(filename=C:\\5cMyFile)",
  ]) {
    const parsed = parseLdapFilter(f);
    const encoded = encodeFilter(parsed);
    assert.deepEqual(decodeFilter(readTlv(encoded)!), parsed, f);
  }
  const parens = parseLdapFilter("(o=Parens R Us \\28for all your parenthetical needs\\29)");
  assert.equal(parens.type === "equal" && parens.value.toString(), "Parens R Us (for all your parenthetical needs)");
  assert.equal(parseLdapFilter("(cn=\\2a)").type, "equal");
  assert.equal(parseLdapFilter("(o=univ*of*mich*)").type, "substrings");
  for (const bad of ["(cn=a", "(cn=a))", "(=a)", "(cn=\\zz)", "((cn=a))"]) assert.throws(() => parseLdapFilter(bad), bad);
});

test("escaping: sign-in names never change a filter, DN values stay values", () => {
  const attack = "*)(uid=*))(|(uid=*";
  assert.equal(escapeFilterValue(attack), "\\2a\\29\\28uid=\\2a\\29\\29\\28|\\28uid=\\2a");
  const f = userFilter("(|(uid={user})(mail={user}))", attack);
  assert.equal(f.type, "or");
  if (f.type === "or") {
    assert.equal(f.filters.length, 2);
    for (const item of f.filters) assert.ok(item.type === "equal" && item.value.toString() === attack);
  }
  assert.equal(escapeFilterValue("a\\b\0"), "a\\5cb\\00");
  assert.equal(escapeDnValue("Smith, John+Jr <x>;=\"y\""), "Smith\\, John\\+Jr \\<x\\>\\;\\=\\\"y\\\"");
  assert.equal(escapeDnValue(" #lead trail "), "\\ #lead trail\\ ");
  assert.equal(firstRdnValue("cn=Team\\2C Blue,ou=groups,dc=x"), "Team, Blue");
  assert.equal(firstRdnValue("CN=Admins\\, Global,OU=x"), "Admins, Global");
  assert.equal(firstRdnValue("plain-name"), null);
});

// ---- The client against the fake directory ----

test("bind: right password, wrong password, unknown and empty", async () => {
  const entry = await ldap.ldapAuthenticate("alice", "secret-pw");
  assert.equal(entry.dn, `uid=alice,ou=people,${BASE}`);
  assert.equal(ldap.first(entry, "mail"), "alice@example.org");
  await assert.rejects(ldap.ldapAuthenticate("alice", "wrong"), (e: InstanceType<typeof ldap.LdapError>) => e.invalidCredentials);
  await assert.rejects(ldap.ldapAuthenticate("nobody", "secret-pw"), (e: InstanceType<typeof ldap.LdapError>) => e.invalidCredentials);
  // By e-mail address through the default filter.
  assert.equal((await ldap.ldapAuthenticate("bob@example.org", "secret-pw")).dn, `uid=bob,ou=people,${BASE}`);
  // An empty password would be an unauthenticated bind: never sent.
  const before = received.binds.length;
  await assert.rejects(ldap.ldapAuthenticate("alice", ""), (e: InstanceType<typeof ldap.LdapError>) => e.invalidCredentials);
  assert.equal(received.binds.length, before);
  assert.ok(!received.binds.some((b) => b.password === ""));
});

test("filter injection finds nobody", async () => {
  const attack = "*)(uid=*))(|(uid=*";
  await assert.rejects(ldap.ldapAuthenticate(attack, "secret-pw"), (e: InstanceType<typeof ldap.LdapError>) => e.invalidCredentials);
  assert.equal(received.filters.at(-1), `(|(uid=${escapeFilterValue(attack)})(mail=${escapeFilterValue(attack)}))`);
  // A bare wildcard is a literal star, not "anyone".
  await assert.rejects(ldap.ldapAuthenticate("*", "secret-pw"), (e: InstanceType<typeof ldap.LdapError>) => e.invalidCredentials);
});

// ---- Extensible matches and configuration errors (#793) ----

const AD_IN_CHAIN = "1.2.840.113556.1.4.1941";
const isLdapError = (e: Error): e is InstanceType<typeof ldap.LdapError> => e instanceof ldap.LdapError;

test("extensible matches (RFC 4515): Active Directory's in-chain rule, :dn:, rule only – parsed, encoded, decoded", () => {
  const group = "CN=Flowplan,OU=Groups,DC=example,DC=com";
  const nested = parseLdapFilter(`(memberOf:${AD_IN_CHAIN}:=${group})`);
  assert.deepEqual(nested, { type: "extensible", attr: "memberOf", rule: AD_IN_CHAIN, dnAttributes: false, value: Buffer.from(group) });
  // MatchingRuleAssertion [9]: matchingRule [1], type [2], matchValue [3]; dnAttributes [4] only when TRUE.
  const part = (tag: number, s: string) => Buffer.concat([Buffer.from([tag, Buffer.byteLength(s)]), Buffer.from(s)]);
  const body = Buffer.concat([part(0x81, AD_IN_CHAIN), part(0x82, "memberOf"), part(0x83, group)]);
  assert.deepEqual(encodeFilter(nested), Buffer.concat([Buffer.from([0xa9, body.length]), body]));
  const dn = encodeFilter(parseLdapFilter("(o:dn:=Ace Industry)"));
  const dnBody = Buffer.concat([part(0x82, "o"), part(0x83, "Ace Industry"), Buffer.from([0x84, 0x01, 0xff])]);
  assert.deepEqual(dn, Buffer.concat([Buffer.from([0xa9, dnBody.length]), dnBody]));
  // The examples of RFC 4515 section 4, inside and/or/not too.
  for (const f of [
    "(cn:caseExactMatch:=Fred Flintstone)",
    "(cn:=Betty Rubble)",
    "(sn:dn:2.4.6.8.10:=Barney Rubble)",
    "(o:dn:=Ace Industry)",
    "(:1.2.3:=Wilma Flintstone)",
    "(:DN:2.4.6.8.10:=Dino)",
    `(&(objectClass=user)(!(userAccountControl:1.2.840.113556.1.4.803:=2))(memberOf:${AD_IN_CHAIN}:=${group}))`,
  ]) {
    const parsed = parseLdapFilter(f);
    assert.deepEqual(decodeFilter(readTlv(encodeFilter(parsed))!), parsed, f);
  }
  assert.deepEqual(parseLdapFilter("(:DN:2.4.6.8.10:=Dino)"), { type: "extensible", rule: "2.4.6.8.10", dnAttributes: true, value: Buffer.from("Dino") });
  // Escapes as in every other item.
  const escaped = parseLdapFilter(`(memberOf:${AD_IN_CHAIN}:=CN=Team\\2C Blue \\28EU\\29,DC=x)`);
  assert.equal(escaped.type === "extensible" && escaped.value.toString(), "CN=Team, Blue (EU),DC=x");
  for (const bad of [
    "(memberOf:1.2.3)",
    "(memberOf::=x)",
    "(:dn:=x)",
    "(:=x)",
    "(memberOf:dn:dn:=x)",
    "(memberOf:1.2..3:=x)",
    "(memberOf:1.:=x)",
    "(memberOf:1.2:3.4:=x)",
    "(memberOf:1.2.3:=a*b)",
    "(memberOf:1.2.3:=*)",
    "(memberOf:1.2.3:~=x)",
    "(member Of:1.2.3:=x)",
    "(memberOf:1.2.3:=x\\zz)",
    "(memberOf:1.2.3:=x",
  ])
    assert.throws(() => parseLdapFilter(bad), isLdapError, bad);
});

test("LDAP_USER_FILTER: checked with {user}, a sign-in name never changes an extensible filter", () => {
  const template = `(&(objectClass=user)(sAMAccountName={user})(memberOf:${AD_IN_CHAIN}:=CN=Flowplan,OU=Groups,DC=example,DC=com))`;
  assert.equal(ldap.userFilterProblem(template), null);
  assert.equal(ldap.userFilterProblem("(|(uid={user})(mail={user}))"), null);
  const attack = "*)(uid=*))(|(uid=*";
  const f = userFilter(template, attack);
  assert.ok(f.type === "and" && f.filters.length === 3 && f.filters[1].type === "equal" && f.filters[1].value.toString() === attack);
  assert.match(ldap.userFilterProblem("(&(uid={user})(memberOf:1.2.3))")!, /^LDAP_USER_FILTER is invalid: Invalid LDAP filter item$/);
  assert.match(ldap.userFilterProblem("(uid=alice)")!, /does not contain \{user\}/);
  assert.throws(() => userFilter("(uid={user}", "x"), (e: Error) => isLdapError(e) && e.problem === "filter" && !e.invalidCredentials);
});

test("an extensible filter restricts sign-in to a (nested) group", async () => {
  process.env.LDAP_USER_FILTER = `(&(uid={user})(memberOf:${AD_IN_CHAIN}:=cn=staff,ou=groups,${BASE}))`;
  try {
    assert.equal((await ldap.ldapAuthenticate("alice", "secret-pw")).dn, `uid=alice,ou=people,${BASE}`);
    assert.equal(received.filters.at(-1), `(&(uid=alice)(memberOf:${AD_IN_CHAIN}:=cn=staff,ou=groups,${BASE}))`);
    // Bob is not in the group: unknown, i.e. a wrong password for him.
    await assert.rejects(ldap.ldapAuthenticate("bob", "secret-pw"), (e: Error) => isLdapError(e) && e.invalidCredentials);
  } finally {
    delete process.env.LDAP_USER_FILTER;
  }
});

test("a broken LDAP_USER_FILTER: logged, a configuration message at sign-in, reported by Test connection", async (t) => {
  const { withContentLocale } = await import("../modules/platform/content-locale");
  const log = t.mock.method(console, "error", () => {});
  process.env.LDAP_USER_FILTER = `(&(uid={user})(memberOf:1.2.3))`;
  try {
    const binds = received.binds.length;
    await assert.rejects(ldapPasswordLogin("alice", "secret-pw", "203.0.113.40", "de"), (e: { status?: number; message: string }) => {
      assert.equal(e.status, 500);
      assert.match(e.message, /^Die Anmeldung über das Verzeichnis \(LDAP\) ist falsch eingerichtet/);
      return true;
    });
    await assert.rejects(ldapPasswordLogin("alice", "secret-pw", "203.0.113.40", "en"), /Sign-in through the directory \(LDAP\) is set up incorrectly/);
    // Not "unreachable", not a wrong password – and nothing was sent to the server.
    assert.equal(received.binds.length, binds);
    const lines = log.mock.calls.map((c) => c.arguments.join(" "));
    assert.equal(lines.filter((l) => l.startsWith("LDAP_USER_FILTER is invalid: Invalid LDAP filter item – nobody can sign in")).length, 1, "logged once");
    assert.ok(lines.some((l) => /configuration error – LDAP_USER_FILTER is invalid/.test(l)));
    // The connection itself works; the test still fails because of the filter.
    const de = await ldap.ldapTest();
    assert.equal(de.ok, false);
    assert.equal(de.error, "LDAP_USER_FILTER ist ungültig: Invalid LDAP filter item");
    const en = await withContentLocale("en", () => ldap.ldapTest());
    assert.equal(en.error, "LDAP_USER_FILTER is invalid: Invalid LDAP filter item");
    // Without {user}.
    process.env.LDAP_USER_FILTER = "(objectClass=person)";
    assert.match((await withContentLocale("en", () => ldap.ldapTest())).error, /placeholder \{user\} for the sign-in name is missing/);
    // The contacts base has a filter of its own: not checked there.
    assert.equal((await ldap.ldapTest(ldap.ldapConfig()!, { userFilter: false })).ok, true);
    // Connection and filter both broken: both reported.
    const both = await withContentLocale("en", () => ldap.ldapTest({ ...ldap.ldapConfig()!, baseDn: "dc=nowhere" }));
    assert.match(both.error, /not found \(noSuchObject\) .* · LDAP_USER_FILTER is invalid/);
  } finally {
    delete process.env.LDAP_USER_FILTER;
  }
});

test("a refused search account is a configuration error, not a wrong password", async (t) => {
  const { withContentLocale } = await import("../modules/platform/content-locale");
  const log = t.mock.method(console, "error", () => {});
  process.env.LDAP_BIND_PASSWORD = "not-the-service-pw";
  try {
    await assert.rejects(ldap.ldapAuthenticate("alice", "secret-pw"), (e: Error) => {
      assert.ok(isLdapError(e) && e.problem === "searchAccount" && e.code === 49 && !e.invalidCredentials);
      assert.equal(e.message, "LDAP search account rejected (LDAP_BIND_DN/LDAP_BIND_PASSWORD): invalidCredentials");
      return true;
    });
    await assert.rejects(ldapPasswordLogin("alice", "secret-pw", "203.0.113.41", "de"), (e: { status?: number; message: string }) => {
      assert.equal(e.status, 500);
      assert.doesNotMatch(e.message, /stimmt nicht|nicht erreichbar/);
      assert.match(e.message, /falsch eingerichtet/);
      return true;
    });
    assert.ok(log.mock.calls.some((c) => /LDAP search account rejected \(LDAP_BIND_DN\/LDAP_BIND_PASSWORD\)/.test(c.arguments.join(" "))));
    const test = await withContentLocale("en", () => ldap.ldapTest());
    assert.equal(test.error, "The directory refuses the search account (invalidCredentials) – check LDAP_BIND_DN and LDAP_BIND_PASSWORD.");
    assert.match((await ldap.ldapTest()).error, /lehnt das Suchkonto ab/);
    process.env.LDAP_BIND_PASSWORD = "";
    assert.equal((await withContentLocale("en", () => ldap.ldapTest())).error, "LDAP_BIND_DN is set but LDAP_BIND_PASSWORD is empty.");
  } finally {
    process.env.LDAP_BIND_PASSWORD = "service-pw";
  }
  // The person's own wrong password stays a wrong password.
  await assert.rejects(ldapPasswordLogin("alice", "wrong", "203.0.113.42", "de"), /stimmt nicht/);
});

test("Test connection names the cause: TLS required, anonymous search, base DN, refused, timeout", async () => {
  const { withContentLocale } = await import("../modules/platform/content-locale");
  const config = ldap.ldapConfig()!;
  const en = (c: Parameters<typeof ldap.ldapTest>[0]) => withContentLocale("en", () => ldap.ldapTest(c));
  assert.match((await en({ ...config, bindDn: NEEDS_TLS, bindPassword: "x" })).error, /requires an encrypted connection \(strongerAuthRequired\) – use ldaps:\/\/ in LDAP_URL or LDAP_STARTTLS=true/);
  // The fake directory refuses searches without a bind (insufficientAccessRights).
  assert.match((await en({ ...config, bindDn: "" })).error, /does not allow anonymous searches – set a search account in LDAP_BIND_DN/);
  assert.equal((await en({ ...config, baseDn: "dc=nowhere" })).error, "The base DN “dc=nowhere” was not found (noSuchObject) – check its spelling and that the search account may read it.");
  assert.match((await en({ ...config, url: "ldap://127.0.0.1:1", timeoutMs: 1000 })).error, /^No LDAP server answers at the host and port in LDAP_URL \(connection refused\)/);
  // A server that accepts the connection and never answers.
  const silent = createServer((socket) => socket.on("error", () => {}));
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  try {
    const url = `ldap://127.0.0.1:${tcpAddress(silent.address()).port}`;
    assert.match((await en({ ...config, url, timeoutMs: 1000 })).error, /^The LDAP server did not answer in time – check host and port in LDAP_URL/);
  } finally {
    silent.close();
  }
  // The mapping on its own (codes the fake directory does not produce).
  const message = (e: Error, c: Partial<typeof config> = {}) => withContentLocale("en", () => ldap.ldapTestMessage(e, { ...config, ...c }));
  assert.match(message(new ldap.LdapError("LDAP bind failed: confidentialityRequired", 13)), /encrypted connection \(confidentialityRequired\)/);
  assert.match(message(new ldap.LdapError("LDAP search failed: insufficientAccessRights", 50)), /search account may not read the base DN/);
  assert.match(message(new ldap.LdapError("LDAP search failed: operationsError", 1), { bindDn: "" }), /anonymous searches/);
  assert.match(message(new ldap.LdapError("LDAP search failed: sizeLimitExceeded", 4)), /limits the number of results \(sizeLimitExceeded\)/);
  assert.match(message(new ldap.LdapError("LDAP connection failed: getaddrinfo ENOTFOUND ldap.invalid")), /cannot be resolved \(DNS\)/);
  // Certificate errors keep their message with the hint where the CA goes.
  const cert = "LDAP connection failed: unable to verify the first certificate – set LDAP_TLS_CA to the CA certificate of the LDAP server";
  assert.equal(message(new ldap.LdapError(cert)), cert);
  assert.equal(message(new Error("something else")), "something else");
  // German outside a request.
  assert.match(ldap.ldapTestMessage(new ldap.LdapError("LDAP server did not answer in time"), config), /^Der LDAP-Server hat nicht rechtzeitig geantwortet/);
});

test("unreachable server and connection test", async () => {
  const ok = await testLdapConnection();
  assert.equal(ok.ok, true);
  assert.equal((await ldapStatus()).lastTest?.ok, true);
  const down = await ldap.ldapTest({ ...ldap.ldapConfig()!, url: "ldap://127.0.0.1:1", timeoutMs: 1000 });
  assert.equal(down.ok, false);
  const wrongBase = await ldap.ldapTest({ ...ldap.ldapConfig()!, baseDn: "dc=nowhere" });
  assert.equal(wrongBase.ok, false);
  await assert.rejects(ldap.LdapConnection.open({ url: "http://x", startTls: false, timeoutMs: 1000 }), /ldap/);
});

// ---- Flowplan accounts ----

const admin = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", admin, `local:${admin}`, "Admin", "admin@example.org");
await run("INSERT INTO local_accounts(user_id,email,password_hash,is_admin,created_at) VALUES(?,?,?,1,?)", admin, "admin@example.org", await hashPassword("local-password"), Date.now());
const owner: Identity = { id: admin, name: "Admin", email: "admin@example.org", groups: [], isAdmin: true, disabled: 0, created_at: "" };
const wid = await createWorkspace(admin, "Firma");
await command(owner, { action: "sso.mapping.add", workspaceId: wid, ssoGroup: "staff", role: "editor" });
await command(owner, { action: "sso.mapping.add", workspaceId: wid, ssoGroup: "Team, Blue", role: "viewer" });
await command(owner, { action: "sso.mapping.add", workspaceId: wid, ssoGroup: `cn=ops,ou=groups,${BASE}`, role: "owner" });
const role = async (userId: string) => (await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", wid, userId))?.role ?? null;
const disabled = async (userId: string) => (await one<{ disabled: number }>("SELECT disabled FROM users WHERE id=?", userId))!.disabled;

test("LDAP sign-in creates a directory account; its groups feed the SSO mappings", async () => {
  const { userId, groups } = await ldapPasswordLogin("alice", "secret-pw", "203.0.113.5", "de");
  assert.ok(groups.includes("staff") && groups.includes("Team, Blue") && groups.includes(`cn=staff,ou=groups,${BASE}`));
  const user = (await one<{ subject: string; name: string; email: string }>("SELECT subject,name,email FROM users WHERE id=?", userId))!;
  assert.equal(user.subject, `ldap:uid=alice,ou=people,${BASE}`);
  assert.equal(user.email, "alice@example.org");
  // The route syncs memberships at sign-in; the directory groups alone do it too.
  const { syncSsoMemberships } = await import("../modules/auth/sso-mappings");
  await syncSsoMemberships(userId, []);
  assert.equal(await role(userId), "editor");
  // The same person again: the same account.
  assert.equal((await ldapPasswordLogin("alice@example.org", "secret-pw", "203.0.113.5", "de")).userId, userId);
  await assert.rejects(ldapPasswordLogin("alice", "wrong", "203.0.113.5", "de"), /stimmt nicht/);
});

test("local accounts keep their password; others go to the directory", async () => {
  const local = await directoryPasswordLogin({ email: "admin@example.org", password: "local-password" }, "203.0.113.6", "de");
  assert.equal(local.userId, admin);
  await assert.rejects(directoryPasswordLogin({ email: "admin@example.org", password: "secret-pw" }, "203.0.113.6", "de"), /stimmt nicht/);
  const viaLdap = await directoryPasswordLogin({ email: "bob", password: "secret-pw" }, "203.0.113.6", "de");
  assert.ok(await one("SELECT 1 FROM ldap_accounts WHERE user_id=?", viaLdap.userId));
  // A directory entry with the address of a local account never takes it over.
  person("admin2", { mail: ["admin@example.org"] });
  await assert.rejects(ldapPasswordLogin("admin2", "secret-pw", "203.0.113.6", "de"), /Konto mit Passwort/);
  directory.delete(`uid=admin2,ou=people,${BASE}`);
});

test("an existing SSO account with the same, confirmed address is linked – an unconfirmed one is not", async () => {
  // Audit F2: an address the provider did not vouch for is no proof – someone
  // else could have registered it to catch the directory sign-in.
  const unconfirmed = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,0)", unconfirmed, `https://idp|${unconfirmed}`, "Eve?", "eve@example.org");
  const first = (await ldapPasswordLogin("eve", "secret-pw", "203.0.113.7", "de")).userId;
  assert.notEqual(first, unconfirmed);
  await run("DELETE FROM ldap_accounts WHERE user_id=?", first);
  await run("DELETE FROM users WHERE id IN (?,?)", first, unconfirmed);
  const sso = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", sso, `https://idp|${sso}`, "Eve", "eve@example.org");
  assert.equal((await ldapPasswordLogin("eve", "secret-pw", "203.0.113.7", "de")).userId, sso);
});

test("disabled in the directory: no sign-in; an admin's disable stays", async () => {
  await assert.rejects(ldapPasswordLogin("locked", "secret-pw", "203.0.113.8", "de"), /deaktiviert/);
  const bob = (await one<{ user_id: string }>("SELECT user_id FROM ldap_accounts WHERE dn=?", `uid=bob,ou=people,${BASE}`))!.user_id;
  await run("UPDATE users SET disabled=1 WHERE id=?", bob);
  await assert.rejects(ldapPasswordLogin("bob", "secret-pw", "203.0.113.8", "de"), /deaktiviert/);
  await run("UPDATE users SET disabled=0 WHERE id=?", bob);
});

test("too many wrong passwords are limited", async () => {
  for (let i = 0; i < 8; i++) await assert.rejects(ldapPasswordLogin("eve", `wrong-${i}`, "198.51.100.1", "de"));
  await assert.rejects(ldapPasswordLogin("eve", "secret-pw", "198.51.100.1", "de"), /Zu viele/);
  // Wrong passwords from one address do not lock eve out elsewhere.
  assert.ok((await ldapPasswordLogin("eve", "secret-pw", "198.51.100.2", "de")).userId);
});

test("the hourly sync updates groups, disables and enables again", async () => {
  const alice = (await one<{ user_id: string }>("SELECT user_id FROM ldap_accounts WHERE dn=?", `uid=alice,ou=people,${BASE}`))!.user_id;
  const bob = (await one<{ user_id: string }>("SELECT user_id FROM ldap_accounts WHERE dn=?", `uid=bob,ou=people,${BASE}`))!.user_id;
  await run(
    "INSERT INTO sessions(token,user_id,groups_json,expires,created_at,sso) VALUES(?,?,?,?,?,1)",
    id(),
    alice,
    JSON.stringify(["staff"]),
    Date.now() + 3600_000,
    Date.now(),
  );
  // Alice moves from staff to ops.
  directory.get(`uid=alice,ou=people,${BASE}`)!.attrs.memberOf = [`cn=ops,ou=groups,${BASE}`, "cn=flowplan-admins,ou=groups,dc=example,dc=org"];
  // Bob leaves.
  const bobEntry = directory.get(`uid=bob,ou=people,${BASE}`)!;
  directory.delete(`uid=bob,ou=people,${BASE}`);
  const first = await syncLdapAccounts();
  assert.equal(first.ok, true, first.error || "");
  assert.equal(first.disabled, 1);
  assert.equal(await role(alice), "owner");
  assert.deepEqual(JSON.parse((await one<{ groups_json: string }>("SELECT groups_json FROM sessions WHERE user_id=?", alice))!.groups_json).includes("flowplan-admins"), true);
  assert.equal((await one<{ is_admin: number }>("SELECT is_admin FROM ldap_accounts WHERE user_id=?", alice))!.is_admin, 1);
  assert.equal(await disabled(bob), 1);
  assert.equal((await ldapStatus()).lastSync?.disabled, 1);
  // Back in the directory: enabled again by the next sync.
  directory.set(`uid=bob,ou=people,${BASE}`, bobEntry);
  const second = await syncLdapAccounts();
  assert.equal(second.enabled, 1);
  assert.equal(await disabled(bob), 0);
  // Locked in the directory.
  bobEntry.attrs.pwdAccountLockedTime = ["000001010000Z"];
  await syncLdapAccounts();
  assert.equal(await disabled(bob), 1);
  delete bobEntry.attrs.pwdAccountLockedTime;
  // A wrong base DN is an error, not "everyone left".
  process.env.LDAP_BASE_DN = "dc=nowhere";
  const broken = await syncLdapAccounts();
  assert.equal(broken.ok, false);
  assert.equal(await disabled(alice), 0);
  process.env.LDAP_BASE_DN = BASE;
  // Sign-in after the directory unlocked: enabled again.
  await ldapPasswordLogin("bob", "secret-pw", "203.0.113.9", "de");
  assert.equal(await disabled(bob), 0);
});

test("the two-factor policy applies to LDAP accounts as to passwords", async () => {
  const alice = (await one<{ user_id: string }>("SELECT user_id FROM ldap_accounts WHERE dn=?", `uid=alice,ou=people,${BASE}`))!.user_id;
  const bob = (await one<{ user_id: string }>("SELECT user_id FROM ldap_accounts WHERE dn=?", `uid=bob,ou=people,${BASE}`))!.user_id;
  const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
  await saveInstanceSettings({ twoFactor: "admins" });
  // Alice is in the admin group, Bob is not.
  assert.equal(await twoFactorRequired(alice), true);
  assert.equal(await twoFactorRequired(bob), false);
  await saveInstanceSettings({ twoFactor: "off" });
  await run("INSERT INTO user_totp(user_id,secret,enabled,created_at) VALUES(?,?,1,?)", alice, "sealed", Date.now());
  const next = await afterPassword(alice, false, "de");
  assert.ok("pending" in next);
  assert.ok((await pendingToken(alice, false)).split(".").length === 5);
});

test("a changed directory address drops the confirmation of the old one", async () => {
  // users-email/changed-without-resetting-email-verified
  person("frank");
  const frank = (await ldapPasswordLogin("frank", "secret-pw", "203.0.113.20", "de")).userId;
  await run("UPDATE users SET email_verified=1 WHERE id=?", frank);
  const row = async () => ({ ...(await one<{ email: string; email_verified: number }>("SELECT email,email_verified FROM users WHERE id=?", frank))! });
  await syncLdapAccounts();
  assert.deepEqual(await row(), { email: "frank@example.org", email_verified: 1 });
  directory.get(`uid=frank,ou=people,${BASE}`)!.attrs.mail = ["victim@example.org"];
  await syncLdapAccounts();
  assert.deepEqual(await row(), { email: "victim@example.org", email_verified: 0 });
});

test("a directory group given by hand (#451) survives the LDAP sync; the LDAP membership itself cannot be removed by hand", async () => {
  const { personGroupKeys } = await import("../modules/auth/person-groups");
  const { personDirectoryGroups } = await import("../modules/auth/directory-groups");
  const adminId = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", adminId, `test:${adminId}`, "Admin", "ldap-admin@example.test");
  const admin: Identity = { id: adminId, name: "Admin", email: "ldap-admin@example.test", groups: [], isAdmin: true, disabled: 0, created_at: "" };
  person("grace", { memberOf: [`cn=design,ou=groups,${BASE}`] });
  person("henry", { memberOf: [`cn=research,ou=groups,${BASE}`] });
  const grace = (await ldapPasswordLogin("grace", "secret-pw", "203.0.113.30", "de")).userId;
  await ldapPasswordLogin("henry", "secret-pw", "203.0.113.31", "de");
  // "research" is an LDAP group (Henry's): Grace's hand-made membership is kept apart, not as a SCIM group.
  assert.deepEqual(await command(admin, { action: "admin.directoryGroupAdd", userId: grace, name: "research" }), { name: "research", stored: "manual", created: false, already: false });
  assert.equal(await one("SELECT 1 FROM scim_groups WHERE display_name='research'"), undefined);
  await syncLdapAccounts();
  const keys = await personGroupKeys(grace);
  assert.ok(keys.includes("dir:research"), "survives the sync");
  assert.ok(keys.includes("dir:design"));
  // (Each LDAP group by its DN and its CN.)
  assert.deepEqual((await personDirectoryGroups(grace)).filter((g) => !g.name.includes("=")).map((g) => [g.name, g.sources, g.byHand, g.removable]), [
    ["design", ["ldap"], false, false],
    ["research", [], true, true],
  ]);
  // From LDAP: refused, it would come back with the next sync.
  await assert.rejects(command(admin, { action: "admin.directoryGroupRemove", userId: grace, name: "design" }), /kommt aus LDAP – dort ändern/);
  assert.ok((await personGroupKeys(grace)).includes("dir:design"));
  await command(admin, { action: "admin.directoryGroupRemove", userId: grace, name: "research" });
  await syncLdapAccounts();
  assert.ok(!(await personGroupKeys(grace)).includes("dir:research"));
});
