// Universal Links (iOS) and App Links (Android) for an instance whose app
// build claims its address (#972) – the hosted app.flowplan.org, for which
// flowplan-app declares applinks:app.flowplan.org and an Android intent
// filter with autoVerify. A link to a page of the instance then opens in the
// app on a phone that has it, in the browser otherwise. The operating
// systems only believe it when the address itself confirms the app:
//
//   /.well-known/apple-app-site-association  APP_LINKS_IOS_APP_ID
//     "TEAMID.bundle.id" (several separated by commas)
//   /.well-known/assetlinks.json  APP_LINKS_ANDROID_PACKAGE (default
//     app.flowplan.mobile) and APP_LINKS_ANDROID_SHA256 – the SHA-256
//     fingerprint(s) of the certificate the APK is signed with, "AA:BB:…"
//     (several separated by commas, e.g. while a key is rotated)
//
// Without these variables both addresses answer 404, as before: a
// self-hosted instance needs nothing of it (the apps reach it through
// "In der App öffnen", lib/open-in-app.ts). Both are public, without
// sign-in, and name nothing but the apps.
//
// Which addresses open in the app: the workspace ("/" with any #page=…,
// ?query) – every page, record and thread lives there, also the links of
// calendar feeds and notifications. Everything else stays in the browser:
// the API and these files, sign-in, registration and password pages (they
// belong to a browser session), and what guests open – forms, shares,
// published pages, templates, meeting guest links (/meet) – who mostly have
// no app, and in the app would land in somebody's profile.
export const APP_LINK_PATHS = ["/"] as const;

const IOS_APP_ID = /^[A-Z0-9]{10}\.[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const ANDROID_PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const SHA256 = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
export const DEFAULT_ANDROID_PACKAGE = "app.flowplan.mobile";

const list = (value: string | undefined) =>
  (value || "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

type Env = Record<string, string | undefined>;

// The iOS app ids and Android fingerprints, checked; a malformed one is
// left out, so a typo never serves a broken file.
export function iosAppIds(env: Env = process.env) {
  return list(env.APP_LINKS_IOS_APP_ID).filter((id) => IOS_APP_ID.test(id));
}
export function androidTargets(env: Env = process.env) {
  const pkg = (env.APP_LINKS_ANDROID_PACKAGE || DEFAULT_ANDROID_PACKAGE).trim();
  const prints = list(env.APP_LINKS_ANDROID_SHA256)
    .map((p) => p.toUpperCase())
    .filter((p) => SHA256.test(p));
  return ANDROID_PACKAGE.test(pkg) && prints.length ? { package: pkg, fingerprints: prints } : null;
}

// apple-app-site-association: the newer "components" form (iOS 13+).
export function appleAppSiteAssociation(env: Env = process.env) {
  const ids = iosAppIds(env);
  if (!ids.length) return null;
  return {
    applinks: {
      details: [
        {
          appIDs: ids,
          components: APP_LINK_PATHS.map((path) => ({ "/": path, comment: "The workspace: pages, records and threads (#page=…)" })),
        },
      ],
    },
  };
}

export function assetLinks(env: Env = process.env) {
  const target = androidTargets(env);
  if (!target) return null;
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: target.package, sha256_cert_fingerprints: target.fingerprints },
    },
  ];
}

const HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "public, max-age=3600",
  "X-Content-Type-Options": "nosniff",
};
const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

// The answers of the two addresses (app/.well-known/…/route.ts).
export function appleAppSiteAssociationResponse(env: Env = process.env) {
  const body = appleAppSiteAssociation(env);
  return body ? new Response(JSON.stringify(body), { headers: HEADERS }) : notFound();
}
export function assetLinksResponse(env: Env = process.env) {
  const body = assetLinks(env);
  return body ? new Response(JSON.stringify(body), { headers: HEADERS }) : notFound();
}
