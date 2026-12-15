import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { guessLanguage, summaryLanguage } from "../modules/ai/prompts";
import { deviceSummaryLanguage, deviceSummaryMarkdown, deviceSummaryPrompt } from "../modules/ai/device-prompts";
import GlobalError from "../app/global-error";

// Japanese content and a Japanese interface keep Japanese along the paths
// that guess or fall back to a language.

const KANJI_HEAVY = "東京都の新製品開発会議、次回は金曜日。予算は百万円。";

test("kanji with a few kana is not Chinese; with the Japanese interface it stays Japanese", () => {
  assert.notEqual(guessLanguage(KANJI_HEAVY), "zh");
  assert.equal(summaryLanguage(KANJI_HEAVY, "ja"), "ja");
  // Kanji only (a headline): Chinese elsewhere, ambiguous with the Japanese interface.
  const headline = "新製品開発会議、予算百万円、決定事項確認";
  assert.equal(guessLanguage(headline, "en"), "zh");
  assert.equal(guessLanguage(headline, "ja"), null);
  assert.equal(summaryLanguage(headline, "ja"), "ja");
  // Real Japanese still is Japanese; Chinese without kana still Chinese.
  assert.equal(guessLanguage("明日の会議では、新しい予算について、話し合います。"), "ja");
  assert.equal(guessLanguage("我们明天开会，讨论新的预算，和项目计划安排。"), "zh");
});

test("kana-free text with Chinese-only characters is Chinese, also under the Japanese interface", () => {
  const chinese = "明天我们将发布新版本。请阅读发布说明。欢迎提供反馈。";
  assert.equal(guessLanguage(chinese, "ja"), "zh");
  assert.equal(summaryLanguage(chinese, "ja"), "zh");
  // Japanese stays Japanese.
  assert.equal(summaryLanguage(KANJI_HEAVY, "ja"), "ja");
  assert.equal(guessLanguage("新製品開発会議、予算百万円、決定事項確認", "ja"), null);
});

test("middle dots and long marks are not kana: a Chinese list stays Chinese", () => {
  const list = "参会人员：张伟・李娜・王芳・刘洋・陈静・赵磊，会议讨论预算和项目计划安排。";
  assert.equal(guessLanguage(list), "zh");
});

test("an on-device summary of Japanese content asks for Japanese and uses Japanese headings", () => {
  const content = "明日の会議では新しい予算について話し合います。田中さんが資料を準備します。";
  assert.equal(deviceSummaryLanguage(content, "ja"), "ja");
  assert.match(deviceSummaryPrompt(content, "ja").instructions, /Japanese/);
  assert.doesNotMatch(deviceSummaryPrompt(content, "ja").instructions, /in English/);
  const markdown = deviceSummaryMarkdown({ summary: "予算の話", points: ["資料"], tasks: [] }, deviceSummaryLanguage(content, "ja"));
  assert.match(markdown, /^## 要約/);
  assert.match(markdown, /## 未完了のタスク\n- なし/);
});

test("the root error page follows the browser's ordered languages, as the app does", () => {
  const browser = { language: "fr-FR", languages: ["fr-FR", "en-US"], onLine: true };
  const html = renderToStaticMarkup(createElement(GlobalError, { error: new Error("x"), retry: () => {}, reset: () => {}, browser }));
  assert.match(html, /<html lang="en-US">/);
  assert.match(html, /Something went wrong\./);
});

test("the root error page in Japanese reads Japanese", () => {
  const browser = { language: "ja-JP", languages: [], onLine: true };
  const html = renderToStaticMarkup(createElement(GlobalError, { error: new Error("x"), retry: () => {}, reset: () => {}, browser }));
  assert.match(html, /<html lang="ja">/);
  assert.match(html, /問題が発生しました。/);
  assert.match(html, /再試行/);
  assert.doesNotMatch(html, /Something went wrong|Try again/);
});
