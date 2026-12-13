import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { contentLabelsCss, cssString } = await import("../modules/documents/content-labels");
const { translate } = await import("../modules/i18n/i18n");
const { ensureCatalog } = await import("../modules/i18n/i18n-catalogs-server");

// #695: the labels the style sheets draw come from the translations, one
// root rule per language – no :lang() rule with a fixed text any more.
test("page break and callout labels in every language", async () => {
  const expected = [
    { locale: "de", pageBreak: "Seitenumbruch", caution: "Achtung" },
    { locale: "en", pageBreak: "Page break", caution: "Caution" },
    { locale: "fr", pageBreak: "Saut de page", caution: "Attention" },
    { locale: "pl", pageBreak: "Podział strony", caution: "Przestroga" },
    { locale: "pt", pageBreak: "Quebra de página", caution: "Cuidado" },
    { locale: "ru", pageBreak: "Разрыв страницы", caution: "Осторожно" },
    { locale: "zh", pageBreak: "分页符", caution: "谨慎" },
  ] as const;
  for (const labels of expected) {
    const { locale } = labels;
    await ensureCatalog(locale);
    const css = contentLabelsCss(translate(locale));
    assert.ok(css.startsWith(":root{"), locale);
    assert.ok(css.includes(`--page-break-label:"${labels.pageBreak}"`), `${locale}: ${css}`);
    assert.ok(css.includes(`--callout-label-caution:"${labels.caution}"`), `${locale}: ${css}`);
    for (const kind of ["note", "tip", "important", "warning", "caution"]) assert.match(css, new RegExp(`--callout-label-${kind}:"[^"]+"`));
    // Five distinct titles: no two kinds read the same.
    const titles = [...css.matchAll(/--callout-label-\w+:"([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(titles).size, 5, `${locale}: ${titles.join(",")}`);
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
