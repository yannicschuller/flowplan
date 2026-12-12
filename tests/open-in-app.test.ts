import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-open-in-app-"));
const { run, id } = await import("../modules/platform/db");
const { appUsage } = await import("../modules/mobile/app-usage");
const links = await import("../modules/mobile/open-in-app");
const site = await import("../modules/mobile/app-site-links");
const { flowplanAppHost } = await import("../modules/ui/native-app");

const { openInAppLink, openInAppOffer, appKindFor, parsePref, nextPref, appKindOfAgent, CLOSED_FOR_MS } = links;
const PAGE = "https://app.flowplan.org/#page=0b6f9f43-3d34-4c5e-9a43-2f1f0c1e8a11&row=4d1c0d55-8d43-4a59-9c8b-0f3a5d3b2e01";
const ANDROID_APP = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 FlowplanMobile/1.3.0";
const DESKTOP_APP = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130.0 Electron/33.0 Safari/537.36 FlowplanDesktop/1.4.4";
const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";

test("the link to the app: flowplan://open?url= with the https address of a workspace page only", () => {
  const link = openInAppLink(PAGE);
  assert.ok(link);
  const parsed = new URL(link);
  assert.equal(parsed.protocol, "flowplan:");
  assert.equal(parsed.hostname, "open");
  assert.equal(parsed.searchParams.get("url"), PAGE, "the address, hash and all, survives the round trip");
  assert.equal(openInAppLink("https://flowplan.example.com/?workspace=x#inbox"), `flowplan://open?url=${encodeURIComponent("https://flowplan.example.com/?workspace=x#inbox")}`);
  for (const bad of [
    "http://flowplan.example.com/#page=x", // plain http: the apps refuse it
    "https://u:p@flowplan.example.com/",
    "https://flowplan.example.com/api/export/x",
    "https://flowplan.example.com/meet/abc",
    "https://flowplan.example.com/login",
    "javascript:alert(1)",
    "not a url",
  ])
    assert.equal(openInAppLink(bad), null, bad);
});

test("which app: the phone app on phones and tablets, the desktop app on computers", () => {
  for (const os of ["ios", "ipados", "android"] as const) assert.equal(appKindFor(os), "mobile");
  for (const os of ["macos", "windows", "linux"] as const) assert.equal(appKindFor(os), "desktop");
  assert.equal(appKindFor("chromeos"), null);
  assert.equal(appKindFor("unknown"), null);
  assert.equal(appKindOfAgent(ANDROID_APP), "mobile");
  assert.equal(appKindOfAgent(DESKTOP_APP), "desktop");
  assert.equal(appKindOfAgent(BROWSER), null);
  assert.equal(appKindOfAgent(null), null);
});

test("the offer: a banner only with a hint, the automatic opening only after “always”, never inside an app", () => {
  const now = Date.UTC(2026, 11, 7);
  const base = { inApp: false, kind: "mobile" as const, href: PAGE, pref: {}, usage: null, tabDone: false, now };
  assert.equal(openInAppOffer(base), "none", "no hint: nothing");
  assert.equal(openInAppOffer({ ...base, usage: { mobile: false, desktop: true } }), "none", "the desktop app says nothing about the phone");
  assert.equal(openInAppOffer({ ...base, usage: { mobile: true, desktop: false } }), "banner");
  assert.equal(openInAppOffer({ ...base, kind: "desktop", usage: { mobile: false, desktop: true } }), "banner");
  assert.equal(openInAppOffer({ ...base, pref: { used: true } }), "banner", "opened in the app from here once");
  assert.equal(openInAppOffer({ ...base, pref: { used: true, closedAt: now - 1000 } }), "none", "closed: away for a while");
  assert.equal(openInAppOffer({ ...base, pref: { used: true, closedAt: now - CLOSED_FOR_MS - 1 } }), "banner", "and back after it");
  assert.equal(openInAppOffer({ ...base, pref: { always: true } }), "redirect");
  assert.equal(openInAppOffer({ ...base, pref: { always: true }, tabDone: true }), "none", "once per tab: a reload does not loop");
  // Never inside the apps' web views or the desktop app, never without an app for the device, never for other addresses.
  assert.equal(openInAppOffer({ ...base, inApp: true, pref: { always: true } }), "none");
  assert.equal(openInAppOffer({ ...base, inApp: true, usage: { mobile: true, desktop: true } }), "none");
  assert.equal(openInAppOffer({ ...base, kind: null, pref: { always: true } }), "none");
  assert.equal(openInAppOffer({ ...base, href: "http://nas.local/#page=x", pref: { always: true } }), "none");
  assert.equal(openInAppOffer({ ...base, href: "https://app.flowplan.org/login", pref: { always: true } }), "none");
});

test("the app's own web views and the desktop app are told apart by bridge and user agent", () => {
  assert.equal(flowplanAppHost({}, ANDROID_APP), true);
  assert.equal(flowplanAppHost({}, DESKTOP_APP), true);
  assert.equal(flowplanAppHost({ FlowplanApp: {} }, BROWSER), true);
  assert.equal(flowplanAppHost({ FlowplanDesktop: {} }, BROWSER), true);
  assert.equal(flowplanAppHost({}, BROWSER), false);
});

test("what the browser remembers: checked when read, changed only by a choice", () => {
  assert.deepEqual(parsePref(null), {});
  assert.deepEqual(parsePref("{"), {});
  assert.deepEqual(parsePref("[1]"), {});
  assert.deepEqual(parsePref(JSON.stringify({ used: true, always: "yes", closedAt: "x", other: 1 })), { used: true });
  assert.deepEqual(parsePref(JSON.stringify({ always: true, closedAt: 5 })), { always: true, closedAt: 5 });
  assert.deepEqual(nextPref({}, "open", 1), { used: true });
  assert.deepEqual(nextPref({ closedAt: 1 }, "always", 2), { used: true, always: true });
  assert.deepEqual(nextPref({ used: true, always: true }, "not-always", 3), { used: true, closedAt: 3 });
  assert.deepEqual(nextPref({ used: true }, "close", 4), { used: true, closedAt: 4 });
});

test("the instance's hint: live app sessions of the account, nothing else", async () => {
  const user = async () => {
    const uid = id();
    await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Mara", `${uid}@example.test`);
    return uid;
  };
  const session = (uid: string, agent: string, app: number, expires: number) =>
    run("INSERT INTO sessions(token,user_id,groups_json,expires,app,agent) VALUES(?,?,?,?,?,?)", id(), uid, "[]", expires, app, agent);
  const now = Date.now();
  const a = await user();
  assert.deepEqual(await appUsage({ id: a }), { mobile: false, desktop: false });
  await session(a, BROWSER, 0, now + 3_600_000);
  await session(a, ANDROID_APP, 0, now + 3_600_000); // the user agent alone is no app session
  await session(a, DESKTOP_APP, 1, now - 1000); // ended
  assert.deepEqual(await appUsage({ id: a }), { mobile: false, desktop: false });
  await session(a, ANDROID_APP, 1, now + 3_600_000);
  assert.deepEqual(await appUsage({ id: a }), { mobile: true, desktop: false });
  await session(a, DESKTOP_APP, 1, now + 3_600_000);
  assert.deepEqual(await appUsage({ id: a }), { mobile: true, desktop: true });
  assert.deepEqual(await appUsage({ id: a, apiScope: "read" }), { mobile: false, desktop: false }, "not for API tokens");
  const b = await user();
  assert.deepEqual(await appUsage({ id: b }), { mobile: false, desktop: false }, "only one's own sessions");
});

test("the API route answers the two yes/no values", () => {
  const source = readFileSync(join(import.meta.dirname, "..", "app/api/[...path]/handler.ts"), "utf8");
  assert.match(source, /path\[0\] === "app-usage"\)\s*\n\s*return Response\.json\(await appUsage\(user\)/);
});

const IOS = "ABCDE12345.app.flowplan.mobile";
const PRINT = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, "0").toUpperCase()).join(":");

test("the well-known files exist only when configured", async () => {
  assert.equal(site.appleAppSiteAssociation({}), null);
  assert.equal(site.assetLinks({}), null);
  assert.equal(site.appleAppSiteAssociationResponse({}).status, 404);
  assert.equal(site.assetLinksResponse({}).status, 404);
  // Malformed values serve nothing rather than a broken file.
  assert.equal(site.appleAppSiteAssociation({ APP_LINKS_IOS_APP_ID: "app.flowplan.mobile" }), null);
  assert.equal(site.assetLinks({ APP_LINKS_ANDROID_SHA256: "AB:CD" }), null);
  assert.equal(site.assetLinks({ APP_LINKS_ANDROID_SHA256: PRINT, APP_LINKS_ANDROID_PACKAGE: "not a package" }), null);
  // The route files only hand over to modules/mobile/app-site-links.ts.
  const saved = { ios: process.env.APP_LINKS_IOS_APP_ID, android: process.env.APP_LINKS_ANDROID_SHA256 };
  delete process.env.APP_LINKS_IOS_APP_ID;
  delete process.env.APP_LINKS_ANDROID_SHA256;
  try {
    const aasa = await import("../app/.well-known/apple-app-site-association/route");
    const assets = await import("../app/.well-known/assetlinks.json/route");
    assert.equal(aasa.GET().status, 404);
    assert.equal(assets.GET().status, 404);
    process.env.APP_LINKS_IOS_APP_ID = IOS;
    process.env.APP_LINKS_ANDROID_SHA256 = PRINT.toLowerCase();
    assert.equal(aasa.GET().status, 200);
    assert.equal(assets.GET().status, 200);
  } finally {
    if (saved.ios === undefined) delete process.env.APP_LINKS_IOS_APP_ID;
    else process.env.APP_LINKS_IOS_APP_ID = saved.ios;
    if (saved.android === undefined) delete process.env.APP_LINKS_ANDROID_SHA256;
    else process.env.APP_LINKS_ANDROID_SHA256 = saved.android;
  }
});

test("apple-app-site-association: the app ids and the workspace path, as JSON", async () => {
  const response = site.appleAppSiteAssociationResponse({ APP_LINKS_IOS_APP_ID: `${IOS}, XYZ9876543.app.flowplan.mobile.beta, wrong` });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  const body = await response.json();
  assert.deepEqual(body.applinks.details[0].appIDs, [IOS, "XYZ9876543.app.flowplan.mobile.beta"]);
  assert.deepEqual(
    body.applinks.details[0].components.map((c: Record<string, string>) => c["/"]),
    ["/"],
    "only the workspace: sign-in, forms, shares, meeting guest links and the API stay in the browser",
  );
});

test("assetlinks.json: the package and the signing certificate's fingerprints", async () => {
  const response = site.assetLinksResponse({ APP_LINKS_ANDROID_SHA256: `${PRINT.toLowerCase()},bad` });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.deepEqual(await response.json(), [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: "app.flowplan.mobile", sha256_cert_fingerprints: [PRINT] },
    },
  ]);
  const other = site.assetLinks({ APP_LINKS_ANDROID_SHA256: PRINT, APP_LINKS_ANDROID_PACKAGE: "org.example.flowplan" });
  assert.equal(other?.[0].target.package_name, "org.example.flowplan");
});

test("the env example names the variables", () => {
  const example = readFileSync(join(import.meta.dirname, "..", ".env.example"), "utf8");
  for (const name of ["APP_LINKS_IOS_APP_ID", "APP_LINKS_ANDROID_SHA256", "APP_LINKS_ANDROID_PACKAGE"]) assert.match(example, new RegExp(`^${name}=`, "m"));
});
