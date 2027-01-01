// The pages opened without the app (sign-in, booking, form, shared page) load
// only their own texts of a language before the first paint
// (lib/public-texts.ts); everything else gets the whole catalogue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

process.env.DATABASE_PATH ||= ":memory:";
registerHooks({ load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)) });
const { catalogScript, SERVER_CATALOGS } = await import("../lib/i18n-catalogs-server");
const { registerCatalog } = await import("../lib/i18n-catalogs");
const { markPublicTexts, PUBLIC_TEXTS_HEADER } = await import("../lib/public-texts");
const publicTexts = JSON.parse(readFileSync("locales/generated/public-texts.json", "utf8")) as string[];

const KB = 1024;
test("a public page's language file is a fraction of the catalogue and names the whole one", async () => {
  for (const locale of SERVER_CATALOGS) {
    const [whole, part] = [(await catalogScript(locale))!, (await catalogScript(locale, true))!];
    if (locale === "en-US") {
      assert.equal(part.src, whole.src, "the American spellings are few");
      continue;
    }
    const size = gzipSync(part.body).length;
    assert.ok(size < 90 * KB, `${locale}: ${Math.round(size / KB)} KB compressed. What made the public pages load so many texts?`);
    assert.ok(part.body.includes(JSON.stringify(whole.src)), `${locale}: where the rest is`);
    assert.notEqual(part.version, whole.version);
  }
});

test("both files come under their own address, kept for a year", async () => {
  const { GET } = await import("../app/i18n/[locale]/route");
  for (const publicOnly of [true, false]) {
    const script = (await catalogScript("fr", publicOnly))!;
    const answer = await GET(new Request(`https://flowplan.test${script.src}`), { params: Promise.resolve({ locale: "fr" }) });
    assert.equal(await answer.text(), script.body);
    assert.match(answer.headers.get("Cache-Control")!, /immutable/);
  }
});

test("only pages without the app get the small file; with a session the start page is the app", async () => {
  const { cookieName } = await import("../lib/auth");
  const marked = (path: string, cookie = "") => {
    const headers = new Headers({ cookie, [PUBLIC_TEXTS_HEADER]: "forged" });
    markPublicTexts(headers, path);
    return headers.get(PUBLIC_TEXTS_HEADER) === "1";
  };
  for (const path of ["/", "/login", "/register", "/reset", "/book/team/intro", "/book/m/abc", "/forms/abc", "/ticket/abc", "/collect/abc", "/share/abc", "/share/abc/def"]) assert.ok(marked(path), path);
  for (const path of ["/office/abc", "/welcome", "/presenter", "/meet/abc", "/shared", "/login/other"]) assert.ok(!marked(path), path);
  assert.ok(!marked("/", `a=b; ${cookieName}=abc`), "signed in");
  assert.ok(marked("/", `${cookieName}=`), "signed out");
  assert.ok(marked("/share/abc", `${cookieName}=abc`), "a shared page is one for members too");
});

test("the sign-in and a share link read the same with the small file as with the whole one", async () => {
  const { LocaleProvider } = await import("../components/i18n");
  const { default: Login } = await import("../components/login");
  const { SharedInteractions } = await import("../components/shared-interactions");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const data = { pageId: "p", role: "editor", locked: false, title: "Plan", html: "", version: "1", canEditContent: true, titleField: "title", fields: [], cells: {}, comments: [{ id: "c", name: "Mia", body: "Ja", resolved: 1 }] };
  const shown = [
    h(Login, { localLogin: true, signupOpen: true, mail: true, demo: true } as never),
    h(Login, { localLogin: true, signupOpen: true, mode: "register" } as never),
    h(Login, { localLogin: true, mail: true, mode: "forgot" } as never),
    h(SharedInteractions, { token: "t", initial: data } as never),
  ];
  const draw = () => shown.map((element) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: {} as never }, h(LocaleProvider, { locale: "fr", children: element }))));
  const whole = JSON.parse(readFileSync("locales/fr.json", "utf8")) as Record<string, string>;
  registerCatalog("fr", Object.fromEntries(publicTexts.map((key) => [key, whole[key]])));
  const small = draw();
  registerCatalog("fr", whole);
  const full = draw();
  assert.match(full[0], /Se connecter/);
  assert.match(full[3], /Commentaires/);
  assert.deepEqual(small, full);
  // Without any: proof that the texts come from there.
  registerCatalog("fr", {});
  assert.notDeepEqual(draw(), full);
});
