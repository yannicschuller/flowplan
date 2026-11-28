import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { contentLabelsCss, cssString } = await import("../lib/content-labels");
const { translate } = await import("../lib/i18n");
const { ensureCatalog } = await import("../lib/i18n-catalogs-server");

// #695: the labels the style sheets draw come from the translations, one
// root rule per language – no :lang() rule with a fixed text any more.
test("page break and callout labels in every language", async () => {
  const expected: Record<string, { pageBreak: string; caution: string }> = {
    de: { pageBreak: "Seitenumbruch", caution: "Achtung" },
    en: { pageBreak: "Page break", caution: "Caution" },
    fr: { pageBreak: "Saut de page", caution: "Attention" },
    pl: { pageBreak: "Podział strony", caution: "Przestroga" },
    pt: { pageBreak: "Quebra de página", caution: "Cuidado" },
    ru: { pageBreak: "Разрыв страницы", caution: "Осторожно" },
    zh: { pageBreak: "分页符", caution: "谨慎" },
  };
  for (const [locale, labels] of Object.entries(expected)) {
    await ensureCatalog(locale);
    const css = contentLabelsCss(translate(locale as never));
    assert.ok(css.startsWith(":root{"), locale);
    assert.ok(css.includes(`--page-break-label:"${labels.pageBreak}"`), `${locale}: ${css}`);
    assert.ok(css.includes(`--callout-label-caution:"${labels.caution}"`), `${locale}: ${css}`);
    for (const kind of ["note", "tip", "important", "warning", "caution"]) assert.match(css, new RegExp(`--callout-label-${kind}:"[^"]+"`));
    // Five distinct titles: no two kinds read the same.
    const titles = [...css.matchAll(/--callout-label-\w+:"([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(titles).size, 5, `${locale}: ${titles}`);
  }
});

test("a label cannot end the style element or the string", () => {
  assert.equal(cssString('a"b\\c'), '"a\\"b\\\\c"');
  assert.ok(!cssString("</style><script>").includes("<"));
  assert.ok(!cssString("one\ntwo").includes("\n"));
});

test("the style sheets keep no fixed texts per language", () => {
  for (const file of ["../app/globals.css", "../app/print-options.css"]) {
    const css = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(css, /:lang\([a-z]+\)\s*(\.page-break|\[data-callout)/, file);
  }
});
