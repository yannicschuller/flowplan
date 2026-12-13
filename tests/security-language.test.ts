// #1016: Threats & incidents (Settings → Instance → Security) in English
// showed German. Every text of the section – rule titles, reasons,
// playbooks, event names, details stored at detection time, the incident
// notices and the server's refusals – is collected here for every rule and
// event kind, in English and in French, and must carry no German.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "@babel/parser";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-security-language-"));
const { run } = await import("../modules/platform/db");
const { openIncident, noteRefusal, SECURITY_THRESHOLDS } = await import("../modules/auth/security-detect");
const { securityIncident, securityOverview } = await import("../modules/auth/security-admin");
const { securityKinds, securityRules, securityDetail, probingDetail } = await import("../modules/i18n/security-kinds");
const { securityPlaybooks } = await import("../modules/auth/security-playbooks");
const { englishMessage, localizedMessage } = await import("../modules/i18n/i18n-errors");
const { translate } = await import("../modules/i18n/i18n");
const { registerCatalog } = await import("../modules/i18n/i18n-catalogs");
const { notificationLine } = await import("../modules/notifications/notification-display");
const rules = Object.keys(securityRules);
if (!rules.every((rule): rule is keyof typeof securityRules => Object.hasOwn(securityRules, rule))) throw new Error("Invalid security rule");
type Note = Parameters<typeof notificationLine>[0];

registerCatalog("fr", JSON.parse(readFileSync(new URL("../locales/fr.json", import.meta.url), "utf8")));
const en = translate("en-US");
const fr = translate("fr");

// German that English or French must not contain: umlauts and ß, German
// quotes, and common short words.
const GERMAN = /[äöüßÄÖÜ„]|\b(?:und|oder|nicht|der|die|das|dem|den|mit|von|für|bei|ist|sind|wird|unter|eine?|insgesamt|verschiedene|Anfragen|Anmeldung|Konto|Einstellungen|Sicherheit|Vorfall|bis|z\. B\.)\b/;
const noGerman = (text: string, where: string) => assert.doesNotMatch(text, GERMAN, `${where}: ${text}`);

// What noteRefusal really records for a probing address, and the details
// written in German before #1016 (still in the database for a year).
async function probingRecorded(address: string) {
  let recorded = "";
  for (let i = 0; i < SECURITY_THRESHOLDS.probes; i++) await noteRefusal(address, 404, `/api/pages/${i}`, 9_000_000 + i, (d) => (recorded = d));
  return recorded;
}
const LEGACY = [
  "60 verschiedene Anfragen mit 401/403/404 (73 insgesamt), z. B. 404 /api/pages/1",
  "60 × 401/403/404, z. B. 403 /api/ai/block",
  "41 × 401/403/404",
];

test("the probing detail is stored without words and worded in the reader's language", async () => {
  const recorded = await probingRecorded("192.0.2.77");
  assert.match(recorded, /^probing 60\/\d+ 404 \/api\/pages\/0$/);
  noGerman(recorded, "stored");
  assert.equal(securityDetail(probingDetail(60, 73, "404 /api/x"), en), "60 different requests answered with 401/403/404 (73 in total), e.g. 404 /api/x");
  assert.equal(
    securityDetail(probingDetail(60, 73, "404 /api/x"), (de) => de),
    "60 verschiedene Anfragen mit 401/403/404 (73 insgesamt), z. B. 404 /api/x",
  );
  for (const detail of [recorded, ...LEGACY, `m1 ${LEGACY[1]}`]) {
    noGerman(securityDetail(detail, en), "English");
    noGerman(securityDetail(detail, fr), "French");
  }
  // German readers see the old rows as they were.
  for (const detail of LEGACY) assert.equal(securityDetail(detail, (de) => de), detail);
  assert.equal(securityDetail(`m1 ${LEGACY[1]}`, en), "m1 60 × 401/403/404, for example 403 /api/ai/block");
  // An instance move's token and a workflow that paused itself.
  assert.equal(securityDetail("prepare bis 2026-12-10T10:00:00.000Z", en), "prepare until 2026-12-10T10:00:00.000Z");
  const paused = "0b9f2c1e-0000-4000-8000-000000000001: 10 Läufe in Folge fehlgeschlagen.";
  assert.equal(securityDetail(paused, en, "workflow.auto_paused", englishMessage), "0b9f2c1e-0000-4000-8000-000000000001: 10 runs in a row failed.");
  // Technical details pass as they are.
  assert.equal(securityDetail("all sessions of x", en), "all sessions of x");
});

test("names of every event kind and rule, and every playbook, in English and French", () => {
  for (const [kind, k] of Object.entries(securityKinds)) {
    noGerman(en(k.de, k.en), kind);
    noGerman(fr(k.de, k.en), `fr ${kind}`);
  }
  for (const rule of rules) {
    const r = securityRules[rule];
    noGerman(en(r.de, r.en), rule);
    noGerman(fr(r.de, r.en), `fr ${rule}`);
    const p = securityPlaybooks[rule];
    assert.ok(p, `playbook of ${rule}`);
    for (const text of [p.meaning, p.harmless, ...p.steps, ...p.steps.flatMap((s) => (s.link ? [s.link] : []))]) {
      noGerman(en(text.de, text.en), `${rule} playbook`);
      noGerman(fr(text.de, text.en), `fr ${rule} playbook`);
    }
  }
});

test("an incident of every rule: its page, its notice and its inbox line in English and French", async () => {
  const probing = await probingRecorded("192.0.2.78");
  const at = Date.now();
  for (const rule of rules) {
    const detail = rule === "probing" ? probing : rule === "injection_attempts" ? "5: page import" : "ida@example.test: 10";
    const incident = await openIncident(rule, `language:${rule}`, { at, actorId: null, network: "203.0.113.0/24", addressKey: "" }, detail);
    const page = await securityIncident(incident);
    for (const t of [en, fr]) {
      noGerman(t(page.reason.de, page.reason.en), `${rule} reason`);
      noGerman(securityDetail(page.incident.detail, t), `${rule} detail`);
      for (const e of page.events) noGerman(securityDetail(e.detail, t, e.kind), `${rule} event`);
    }
    // The notice of the administrators (inbox body, e-mail, push, chat apps).
    const r = securityRules[rule];
    const body = `${r.severity === "critical" ? "Kritischer Sicherheitsvorfall" : "Sicherheitsvorfall"}: ${r.de} – ${securityDetail(detail, (de) => de)}. Details unter Einstellungen → Instanz → Sicherheit.`;
    noGerman(localizedMessage(body, "en"), `${rule} notice`);
    noGerman(localizedMessage(body, "en-US"), `${rule} notice`);
    const french = localizedMessage(body, "fr");
    noGerman(french, `${rule} notice fr`);
    assert.match(french, /^Incident de sécurité|^Incident de sécurité critique|^Critical security incident/, french);
    const note: Note = {
      id: rule, body, kind: "incident", subtype: "incident", severity: r.severity, params: JSON.stringify({ rule, detail }),
      row_id: null, thread_id: null, page_id: null, read_at: null, created_at: "",
    };
    for (const t of [en, fr]) {
      const line = notificationLine(note, t);
      noGerman(`${line.title} ${line.detail ?? ""}`, `${rule} inbox`);
    }
  }
  // Old notices of a probing incident, written in German.
  for (const legacy of LEGACY) {
    const body = `Sicherheitsvorfall: Abtasten von Adressen und IDs – ${legacy}. Details unter Administration → Sicherheit.`;
    noGerman(localizedMessage(body, "en"), "old notice");
    noGerman(localizedMessage(body, "fr"), "old notice fr");
  }
  // The overview: the incidents' details and the events.
  const overview = await securityOverview();
  for (const i of overview.incidents.items) noGerman(securityDetail(i.detail, en), "overview incident");
  for (const e of overview.events.events) noGerman(securityDetail(e.detail, en, e.kind), "overview event");
  await run("DELETE FROM security_incidents");
});

test("a sign-in from a new device reaches the person in their language", () => {
  const body =
    "Neue Anmeldung bei deinem Konto: Firefox auf Linux, 203.0.113.0/24, DE. Warst du das nicht? Ändere dein Passwort und melde unter Einstellungen → Konto → Geräte alle anderen Geräte ab.";
  assert.equal(localizedMessage(body, "de"), body);
  const english = localizedMessage(body, "en");
  assert.match(english, /^New sign-in to your account: Firefox auf Linux/);
  noGerman(english.replace("Firefox auf Linux", ""), "new device");
  const french = localizedMessage(body, "fr");
  assert.match(french, /^Nouvelle connexion/);
  noGerman(french.replace("Firefox auf Linux", ""), "new device fr");
});

test("every refusal of the security section has an English text", () => {
  const sources = ["modules/auth/security-admin.ts", "modules/auth/security-detect.ts", "modules/auth/security-events.ts", "app/api/admin/security/handler.ts"].map((f) =>
    readFileSync(new URL(`../${f}`, import.meta.url), "utf8"),
  );
  const messages = sources.flatMap((s) => [...s.matchAll(/HttpError\(\d+, "([^"]+)"\)|error: "([^"]+)"|: "(Aktion fehlgeschlagen\.)"/g)].map((m) => m[1] || m[2] || m[3]));
  assert.ok(messages.length >= 10, `${messages.length} messages`);
  for (const message of messages) {
    assert.notEqual(englishMessage(message), message, `no English for “${message}”`);
    noGerman(englishMessage(message), message);
  }
});

test("every t(German, English) of the section has English in its English half", () => {
  const files = ["modules/settings/ui/admin/security-center.tsx", "modules/auth/security-admin.ts", "modules/i18n/security-kinds.ts", "modules/auth/security-playbooks.ts", "modules/notifications/notification-display.ts"];
  let pairs = 0;
  for (const file of files) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const ast = parse(source, { sourceType: "module", plugins: ["typescript", ...(file.endsWith(".tsx") ? (["jsx"] as const) : [])] });
    interface SyntaxNode {
      type?: string;
      callee?: { type: string; name?: string };
      arguments?: SyntaxNode[];
      elements?: (SyntaxNode | null)[];
      value?: string;
      quasis?: { value: { cooked: string | null } }[];
    }
    const text = (node: SyntaxNode | null | undefined) =>
      node?.type === "StringLiteral" ? node.value! : node?.type === "TemplateLiteral" ? node.quasis!.map((q) => q.value.cooked).join("{}") : null;
    const walk = (n: SyntaxNode): void => {
      if (n.type === "CallExpression" && n.callee?.type === "Identifier" && ["t", "ct", "tr"].includes(n.callee.name!) && n.arguments?.length === 2) {
        const english = text(n.arguments[1]);
        if (english !== null) {
          pairs++;
          noGerman(english, file);
        }
      }
      // [German, English] pairs of ruleReason.
      if (n.type === "ArrayExpression" && n.elements) {
        const elements = n.elements;
        const de = text(elements[0]), english = text(elements[1]);
        if (elements.length === 2 && de && english && /[äöüß]/.test(de)) {
          pairs++;
          noGerman(english, file);
        }
      }
      for (const [key, value] of Object.entries(n)) {
        if (key === "loc") continue;
        for (const child of Array.isArray(value) ? value : [value]) {
          if (z.util.isObject(child)) walk(child);
        }
      }
    };
    walk(ast.program);
  }
  assert.ok(pairs > 200, `${pairs} pairs`);
});
