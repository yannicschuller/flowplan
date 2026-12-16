// Google Drive, Docs and Maps embeds (#1095, #1220, modules/document-model/embed-providers.ts): pasted
// addresses become Google's preview players, only of the exact shape; they
// load only after a click (modules/document-model/embed-consent.ts) or with the person's
// "always load" (modules/shared/google-embeds-pref.ts), never on published pages; the
// administrators' switch (googleEmbeds) refuses them, makes existing ones
// link cards and drops Google from the Content Security Policy.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-google-embeds-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { commandActionNames } = await import("../modules/api/openapi");
const { embedAllowed, embedFrameOrigins, embedFromUrl, embedOpenUrl, embedProvider, embedHosts } = await import("../modules/document-model/embed-providers");
const { consentView, markEmbedLoaded, setEmbedConsent, embedConsentState } = await import("../modules/document-model/embed-consent");
const { googleEmbedsAutoOf } = await import("../modules/shared/google-embeds-pref");
const { cleanHtml } = await import("../modules/document-model/document-server");
const { instanceSettings, saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { contentSecurityPolicy } = await import("../proxy");
const { generateHTML, generateJSON } = await import("@tiptap/html/server");
const { documentExtensions } = await import("../modules/document-model/document-schema");

const DOC = "1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-ab";

test("pasted Google addresses become the official preview players", () => {
  const cases: [string, string, string][] = [
    [`https://drive.google.com/file/d/${DOC}/view?usp=sharing`, `https://drive.google.com/file/d/${DOC}/preview`, "Google Drive"],
    [`https://drive.google.com/file/d/${DOC}/preview`, `https://drive.google.com/file/d/${DOC}/preview`, "Google Drive"],
    [`https://drive.google.com/file/u/1/d/${DOC}/view`, `https://drive.google.com/file/d/${DOC}/preview`, "Google Drive"],
    [`https://drive.google.com/open?id=${DOC}`, `https://drive.google.com/file/d/${DOC}/preview`, "Google Drive"],
    [`https://docs.google.com/document/d/${DOC}/edit?usp=sharing#heading=h.1`, `https://docs.google.com/document/d/${DOC}/preview`, "Google Docs"],
    [`https://docs.google.com/document/u/0/d/${DOC}/edit`, `https://docs.google.com/document/d/${DOC}/preview`, "Google Docs"],
    [`https://docs.google.com/spreadsheets/d/${DOC}/edit#gid=0`, `https://docs.google.com/spreadsheets/d/${DOC}/preview`, "Google Sheets"],
    [`https://docs.google.com/presentation/d/${DOC}/edit#slide=id.p`, `https://docs.google.com/presentation/d/${DOC}/embed`, "Google Slides"],
    [`https://docs.google.com/presentation/d/${DOC}`, `https://docs.google.com/presentation/d/${DOC}/embed`, "Google Slides"],
    [`https://docs.google.com/forms/d/e/${DOC}/viewform?usp=sf_link`, `https://docs.google.com/forms/d/e/${DOC}/viewform?embedded=true`, "Google Forms"],
  ];
  for (const [input, src, provider] of cases) {
    assert.deepEqual(embedFromUrl(input, { google: true }), { src, provider }, input);
    assert.equal(embedProvider(src)?.name, provider, src);
    assert.ok(embedProvider(src)?.consent, "click-to-load");
  }
  assert.equal(embedOpenUrl(`https://docs.google.com/document/d/${DOC}/preview`), `https://docs.google.com/document/d/${DOC}/edit`);
  assert.equal(embedOpenUrl(`https://docs.google.com/presentation/d/${DOC}/embed`), `https://docs.google.com/presentation/d/${DOC}/edit`);
  assert.equal(embedOpenUrl(`https://drive.google.com/file/d/${DOC}/preview`), `https://drive.google.com/file/d/${DOC}/view`);
  assert.equal(embedOpenUrl(`https://docs.google.com/forms/d/e/${DOC}/viewform?embedded=true`), `https://docs.google.com/forms/d/e/${DOC}/viewform`);
});

test("other Google addresses and junk are refused", () => {
  for (const junk of [
    "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp",
    "https://drive.google.com/file/d/short/view",
    `https://drive.google.com/file/d/${DOC}/view/../../evil`,
    `https://drive.google.evil.example/file/d/${DOC}/view`,
    `https://evil.example/document/d/${DOC}/edit`,
    `https://docs.google.com.evil.example/document/d/${DOC}/edit`,
    `https://docs.google.com/document/d/e/2PACX-1vAbCdEfGhIjKlMnOp/pub`,
    `https://docs.google.com/forms/d/${DOC}/edit`,
    `https://docs.google.com/drawings/d/${DOC}/edit`,
    `https://docs.google.com/document/d/${"x".repeat(201)}/edit`,
    `https://docs.google.com/document/d/${DOC.slice(0, 20)}%3Cscript%3E/edit`,
    `javascript:alert(1)//docs.google.com/document/d/${DOC}`,
    "not a url",
  ])
    assert.equal(embedFromUrl(junk, { google: true }), null, junk);
});

test("stored players match only the exact shape, with no other parameters", () => {
  for (const ok of [
    `https://drive.google.com/file/d/${DOC}/preview`,
    `https://docs.google.com/document/d/${DOC}/preview`,
    `https://docs.google.com/spreadsheets/d/${DOC}/preview`,
    `https://docs.google.com/presentation/d/${DOC}/embed`,
    `https://docs.google.com/forms/d/e/${DOC}/viewform?embedded=true`,
  ])
    assert.ok(embedProvider(ok), ok);
  for (const bad of [
    `https://drive.google.com/file/d/${DOC}/preview?usp=x`,
    `https://drive.google.com/file/d/${DOC}/view`,
    `http://docs.google.com/document/d/${DOC}/preview`,
    `https://docs.google.com/document/d/${DOC}/edit`,
    `https://docs.google.com/document/d/${DOC}/preview#x`,
    `https://docs.google.com/presentation/d/${DOC}/embed?start=true`,
    `https://docs.google.com/forms/d/e/${DOC}/viewform?embedded=true&x=1`,
    `https://docs.google.com/document/d/abc/preview`,
    `https://docs.google.com/document/d/${DOC}/preview/../x`,
  ])
    assert.equal(embedProvider(bad), undefined, bad);
});

test("the switch refuses Google's providers and keeps the others", () => {
  const url = `https://docs.google.com/document/d/${DOC}/edit`;
  assert.equal(embedFromUrl(url, { google: false }), null);
  assert.ok(embedFromUrl("https://vimeo.com/76979871", { google: false }));
  assert.equal(embedAllowed(embedProvider(`https://docs.google.com/document/d/${DOC}/preview`)!, { google: false }), false);
  // The browser's policy follows the bootstrap.
  setEmbedConsent({ google: false });
  assert.equal(embedFromUrl(url), null);
  setEmbedConsent({ google: true });
  assert.ok(embedFromUrl(url));
});

test("the Content Security Policy frames Google only while allowed", () => {
  const frames = (policy: string) => policy.split("; ").find((part) => part.startsWith("frame-src"))!;
  const on = frames(contentSecurityPolicy("n", false, [], true, [], { google: true }));
  assert.match(on, / https:\/\/drive\.google\.com( |$)/);
  assert.match(on, / https:\/\/docs\.google\.com( |$)/);
  assert.equal(on.match(/docs\.google\.com/g)?.length, 1, "each origin once");
  assert.match(on, / https:\/\/www\.google\.com( |$)/, "Google Maps (#1220)");
  assert.equal(on.match(/www\.google\.com/g)?.length, 1, "Maps and My Maps share one origin");
  assert.match(on, /www\.youtube-nocookie\.com/);
  assert.match(frames(contentSecurityPolicy("n", false)), /docs\.google\.com/, "on by default");
  const off = frames(contentSecurityPolicy("n", false, [], true, [], { google: false }));
  assert.doesNotMatch(off, /google/);
  assert.match(off, /player\.vimeo\.com/);
  assert.deepEqual(embedFrameOrigins({ google: false }).filter((o) => o.includes("google")), []);
  const hosts = new Set(embedHosts);
  assert.ok(hosts.has("docs.google.com") && hosts.size === embedHosts.length);
  assert.ok(hosts.has("www.google.com"));
});

// Google Maps and My Maps (#1220): "Share → Embed a map" and My Maps' links.
const PB = "!1m18!1m12!1m3!1d2427.9!2d13.3755!3d52.5163!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x47a851c655f20989%3A0x26bbfb4e84674c63!2sBrandenburger%20Tor!5e0!3m2!1sde!2sde!4v1700000000000!5m2!1sde!2sde";
const MAP = `https://www.google.com/maps/embed?pb=${PB}`;
const MID = "1AbCdEfGhIjKlMnOpQrStUvWx";
const MY_MAP = `https://www.google.com/maps/d/embed?mid=${MID}`;

test("Google Maps: the embed address and My Maps' links become one strict player each", () => {
  const cases: [string, string, string][] = [
    [MAP, MAP, "Google Maps"],
    [`https://google.com/maps/embed?pb=${PB}`, MAP, "Google Maps"],
    [`<iframe src="${MAP}" width="600" height="450" style="border:0;" allowfullscreen="" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>`, MAP, "Google Maps"],
    // ' ( ) * are kept percent-encoded.
    [`https://www.google.com/maps/embed?pb=!1m2!2sMcDonald's%20(Mitte)*!5e0`, "https://www.google.com/maps/embed?pb=!1m2!2sMcDonald%27s%20%28Mitte%29%2A!5e0", "Google Maps"],
    [`https://www.google.com/maps/d/embed?mid=${MID}&ehbc=2E312F`, MY_MAP, "Google My Maps"],
    [`https://www.google.com/maps/d/viewer?mid=${MID}&ll=52.5%2C13.4&z=12`, MY_MAP, "Google My Maps"],
    [`https://www.google.com/maps/d/u/0/edit?mid=${MID}&usp=sharing`, MY_MAP, "Google My Maps"],
  ];
  for (const [input, src, provider] of cases) {
    assert.deepEqual(embedFromUrl(input, { google: true }), { src, provider }, input);
    assert.equal(embedProvider(src)?.name, provider, src);
    assert.equal(embedProvider(src)?.consent, true);
  }
  // Quotes and brackets never reach the stored address unescaped.
  assert.doesNotMatch(embedFromUrl(`${MAP}"<x>'`, { google: true })!.src, /["'<>]/);
  assert.equal(embedOpenUrl(MAP), "https://www.google.com/maps/search/?api=1&query=52.5163%2C13.3755");
  assert.equal(embedOpenUrl("https://www.google.com/maps/embed?pb=!1m2!2sMcDonald%27s%20%28Mitte%29%2A!5e0"), "https://www.google.com/maps");
  assert.equal(embedOpenUrl(MY_MAP), `https://www.google.com/maps/d/viewer?mid=${MID}`);
  for (const junk of [
    "https://www.google.com/maps/place/Brandenburger+Tor/@52.5163,13.3777,17z",
    "https://www.google.com/maps/@52.5163,13.3777,15z",
    "https://maps.app.goo.gl/AbCdEfGhIjKlMnOp",
    "https://www.google.com/search?q=maps",
    "https://www.google.com/maps/embed/v1/place?key=x&q=Berlin",
    `https://www.google.com/maps/embed?q=Berlin`,
    `https://www.google.com/maps/embed?pb=${PB}&pb=${PB}`,
    `https://www.google.com/maps/embed?pb=1m18${PB}`,
    `https://www.google.com/maps/embed?pb=!1m2`,
    `https://www.google.com/maps/embed?pb=${PB}%2`,
    `https://www.google.com/maps/embed?pb=!${"1".repeat(3000)}`,
    `https://www.google.com/maps/embed?pb=!1${"%20".repeat(1000)}`,
    `https://www.google.de/maps/embed?pb=${PB}`,
    `https://www.google.com.evil.example/maps/embed?pb=${PB}`,
    `https://maps.google.com/maps/embed?pb=${PB}`,
    `https://www.google.com/maps/embed/x?pb=${PB}`,
    `https://www.google.com/maps/d/embed?mid=short`,
    `https://www.google.com/maps/d/embed?mid=${MID}%3Cx`,
    `https://www.google.com/maps/d/embed?mid=${MID}&mid=${MID}`,
    `https://www.google.com/maps/d/embed?mid=${"a".repeat(101)}`,
    `https://www.google.com/maps/d/kml?mid=${MID}`,
    `https://www.google.com/maps/d/u/0/?mid=${MID}`,
    `<iframe src="javascript:alert(1)//www.google.com/maps/embed?pb=${PB}"></iframe>`,
    `<script src="${MAP}"></script>`,
  ])
    assert.equal(embedFromUrl(junk, { google: true }), null, junk);
  for (const bad of [
    `${MAP}&x=1`,
    `${MAP}#x`,
    `http://www.google.com/maps/embed?pb=${PB}`,
    `https://google.com/maps/embed?pb=${PB}`,
    `https://www.google.com/maps/embed?pb=!1m2!2sMcDonald's!5e0`,
    `https://www.google.com/maps/embed?pb=${PB}"onload="x`,
    `${MY_MAP}&ehbc=2E312F`,
    `https://www.google.com/maps/d/viewer?mid=${MID}`,
    `https://www.google.com/maps/d/u/0/embed?mid=${MID}`,
  ])
    assert.equal(embedProvider(bad), undefined, bad);
  // A pasted frame in stored HTML becomes the click-to-load card.
  const cleaned = cleanHtml(`<iframe src="${MAP}" width="600"></iframe><iframe src="https://www.google.com/search?q=x"></iframe>`);
  assert.doesNotMatch(cleaned, /<iframe[^>]*google/);
  assert.match(cleaned, /data-consent-embed="https:\/\/www\.google\.com\/maps\/embed\?pb=!1m18/);
  assert.match(cleaned, /href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=52\.5163%2C13\.3755"/);
  // Governed by the administrators' switch.
  assert.equal(embedFromUrl(MAP, { google: false }), null);
  assert.equal(embedFromUrl(`https://www.google.com/maps/d/viewer?mid=${MID}`, { google: false }), null);
  assert.equal(embedAllowed(embedProvider(MAP)!, { google: false }), false);
});

test("consent: a card first, the frame after a click or with always-load, never on published pages", () => {
  const src = `https://docs.google.com/spreadsheets/d/${DOC}/preview`;
  const provider = embedProvider(src)!;
  const vimeo = embedProvider("https://player.vimeo.com/video/76979871")!;
  const signedIn = { google: true, always: false, account: true };
  assert.equal(consentView(provider, src, signedIn), "card");
  assert.equal(consentView(vimeo, "https://player.vimeo.com/video/76979871", signedIn), "frame", "only consent providers");
  assert.equal(consentView(provider, src, { ...signedIn, always: true }), "frame");
  assert.equal(consentView(provider, src, { ...signedIn, always: true }, true), "card", "published: never on its own");
  assert.equal(consentView(provider, src, { google: true, always: true, account: false }), "card", "without an account");
  assert.equal(consentView(provider, src, { ...signedIn, google: false, always: true }), "off");
  setEmbedConsent(signedIn);
  assert.equal(consentView(provider, src), "card");
  markEmbedLoaded(src);
  assert.equal(consentView(provider, src), "frame", "after the click");
  assert.equal(consentView(provider, src, embedConsentState(), true), "frame", "a click also loads on a published page");
  assert.equal(consentView(provider, src, { ...signedIn, google: false }), "off", "the switch wins");
});

test("documents store a card with the original's link, never a Google frame", () => {
  const src = `https://docs.google.com/document/d/${DOC}/preview`;
  const html = generateHTML({ type: "doc", content: [{ type: "media", attrs: { src, kind: "embed", title: "" } }] }, documentExtensions);
  assert.match(html, /<div[^>]*data-consent-embed="https:\/\/docs\.google\.com\/document\/d\/[^"]+\/preview"/);
  assert.match(html, /href="https:\/\/docs\.google\.com\/document\/d\/[^"]+\/edit"/);
  assert.doesNotMatch(html, /<iframe/);
  // Read back as the same embed (the card and a pasted frame alike).
  for (const stored of [html, `<iframe src="${src}"></iframe>`]) {
    const json = z.looseObject({ content: z.array(z.looseObject({ type: z.string(), attrs: z.looseObject({ src: z.string(), kind: z.string() }) })) }).parse(generateJSON(stored, documentExtensions));
    assert.equal(json.content[0].type, "media");
    assert.deepEqual([json.content[0].attrs.src, json.content[0].attrs.kind], [src, "embed"]);
  }
  // Through the server's cleaning: the card stays, a pasted frame becomes one.
  const cleaned = cleanHtml(`${html}<iframe src="${src}"></iframe><div class="consent-embed" data-consent-embed="https://evil.example/x"><a href="https://evil.example/x">x</a></div><iframe src="https://player.vimeo.com/video/76979871"></iframe>`);
  assert.doesNotMatch(cleaned, /<iframe[^>]*google/);
  assert.equal(cleaned.match(/data-consent-embed="https:\/\/docs\.google\.com/g)?.length, 2);
  assert.doesNotMatch(cleaned, /data-consent-embed="https:\/\/evil/);
  assert.match(cleaned, /<iframe[^>]*player\.vimeo\.com/);
});

async function account(name: string, isAdmin = false) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" } satisfies Identity;
}

test("always-load is saved per person and comes with the bootstrap", async () => {
  for (const value of [1, true, "1"]) assert.equal(googleEmbedsAutoOf(value), true);
  for (const value of [0, false, null, undefined, "", 2]) assert.equal(googleEmbedsAutoOf(value), false);
  assert.ok(commandActionNames.includes("profile.googleEmbedsAuto"));
  const anna = await account("google-anna"),
    ben = await account("google-ben");
  const wid = await createWorkspace(anna.id, "Google");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.equal((await bootstrap(anna, wid)).googleEmbedsAuto, false, "never chosen: a card first");
  assert.deepEqual(await command(anna, { action: "profile.googleEmbedsAuto", googleEmbedsAuto: true }), { googleEmbedsAuto: true });
  assert.equal((await bootstrap(anna, wid)).googleEmbedsAuto, true);
  assert.equal((await bootstrap(ben, wid)).googleEmbedsAuto, false, "only for that person");
  assert.equal((await one<{ google_embeds: number }>("SELECT google_embeds FROM users WHERE id=?", anna.id))?.google_embeds, 1);
  for (const bad of ["on", 1, null, undefined])
    await assert.rejects(() => command(anna, { action: "profile.googleEmbedsAuto", googleEmbedsAuto: bad }));
  assert.equal((await bootstrap(anna, wid)).googleEmbedsAuto, true, "a rejected value changes nothing");
});

test("the administrators' switch is on by default and reaches the bootstrap", async () => {
  assert.equal((await instanceSettings()).googleEmbeds, true);
  const admin = await account("google-admin", true);
  const wid = await createWorkspace(admin.id, "Admin");
  assert.equal((await bootstrap(admin, wid)).instance.googleEmbeds, true);
  await saveInstanceSettings({ googleEmbeds: false });
  assert.equal((await instanceSettings()).googleEmbeds, false);
  assert.equal((await bootstrap(admin, wid)).instance.googleEmbeds, false);
  await saveInstanceSettings({ googleEmbeds: true });
  // A known player is answered without asking any other server.
  const { resolveEmbed } = await import("../modules/document-model/oembed");
  assert.deepEqual(await resolveEmbed(`https://docs.google.com/document/d/${DOC}/edit`), {
    kind: "player",
    src: `https://docs.google.com/document/d/${DOC}/preview`,
    provider: "Google Docs",
  });
});
