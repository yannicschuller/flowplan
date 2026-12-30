import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { chatTextToHtml, listsFromWordHtml, looksLikeChatText, plainLines } from "../lib/chat-paste";

const sample = `Grundlagen: Was ist ein Vektor?
Ein Vektor beschreibt eine Richtung und eine Länge.
\\[
\\vec{v}=
\\begin{pmatrix}
3\\\\
2
\\end{pmatrix}
\\]
Das bedeutet:
- 3 Einheiten in x-Richtung
- 2 Einheiten in y-Richtung
Setzen wir \\(t=0\\) ein.
Zeichen\tBedeutung
\\(g\\)\tName der Geraden
\\(t\\)\tParameter
☐ Habe ich einen Stützpunkt?
☐ Habe ich einen Richtungsvektor?
Fertig.`;

test("answers from chat assistants: formulas, lists, tables, checklists, paragraphs", () => {
  assert.equal(looksLikeChatText(sample), true);
  assert.equal(looksLikeChatText("Einfach ein Satz.\nUnd noch einer."), false);
  const html = chatTextToHtml(sample);
  // Display formula as a block with the LaTeX untouched.
  assert.match(html, /<div data-math="\\vec\{v\}=\n\\begin\{pmatrix\}\n3\\\\\n2\n\\end\{pmatrix\}"><\/div>/);
  // Inline formula inside a paragraph.
  assert.match(html, /<p>Setzen wir <span data-math="t=0"><\/span> ein\.<\/p>/);
  // Each line its own paragraph; list items stay one list.
  assert.match(html, /<p>Grundlagen: Was ist ein Vektor\?<\/p>\s*<p>Ein Vektor beschreibt/);
  assert.match(html, /<ul>\s*<li>3 Einheiten in x-Richtung<\/li>\s*<li>2 Einheiten in y-Richtung<\/li>\s*<\/ul>/);
  // Tab-separated lines: a table with formulas in the cells.
  assert.match(html, /<table>[\s\S]*<th>Zeichen<\/th>[\s\S]*<td><span data-math="g"><\/span><\/td>\s*<td>Name der Geraden<\/td>/);
  // Checklist.
  assert.match(html, /<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Habe ich einen Stützpunkt\?<\/p><\/li>/);
});

test("Markdown from the copy button and dollar formulas", () => {
  const html = chatTextToHtml("### Formel\n**Wichtig:** $$a^2+b^2=c^2$$\nPreis 5 $ und 6 $, aber $x^2$ ist Mathe.");
  assert.match(html, /<h3>Formel<\/h3>/);
  assert.match(html, /<strong>Wichtig:<\/strong>/);
  assert.match(html, /<div data-math="a\^2\+b\^2=c\^2"><\/div>/);
  assert.match(html, /Preis 5 \$ und 6 \$, aber <span data-math="x\^2"><\/span> ist Mathe\./);
  // Raw HTML is shown, never interpreted.
  assert.match(chatTextToHtml("**a**\n<img src=x onerror=alert(1)>"), /&lt;img/);
});

test("copied table cells keep backslashes and pipes", () => {
  const html = chatTextToHtml("Pfad\tZeichen\nC:\\Daten\\\ta\\|b\nx\ty");
  assert.match(html, /<td>C:\\Daten\\<\/td>\s*<td>a\\\|b<\/td>/);
  assert.equal(html.match(/<td>/g)?.length, 4);
});

test("nested checklists stay one task list with subtasks", () => {
  const html = chatTextToHtml("**Plan**\n- [ ] buy\n  - [x] milk\n- [ ] call");
  assert.equal(
    html.replace(/\n/g, ""),
    '<p><strong>Plan</strong></p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>buy</p>' +
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>milk</p></li></ul></li>' +
      '<li data-type="taskItem" data-checked="false"><p>call</p></li></ul>',
  );
});

test("ordinary text is not taken for formulas or link definitions", () => {
  // Shell lines with \( \) or $$ are pasted as they are.
  assert.equal(looksLikeChatText("sed 's/\\(foo\\)bar/\\1/' file.txt"), false);
  assert.equal(looksLikeChatText("echo $$ > run.pid; kill $$"), false);
  assert.equal(looksLikeChatText("Path is C:\\[tmp]\\new and D:\\[x]\\old"), false);
  // A formula on a single line still is one.
  assert.equal(looksLikeChatText("Setzen wir \\(t=0\\) ein."), true);
  assert.equal(looksLikeChatText("$$\\frac{a}{b}$$"), true);
  // "[1]: https://…" lines stay text instead of vanishing as link definitions.
  const html = chatTextToHtml("**Sources**\n[1]: https://example.test/a\n[2]: https://example.test/b");
  assert.match(html, /<p>\[1\]: <a href="https:\/\/example\.test\/a">https:\/\/example\.test\/a<\/a><\/p>/);
  assert.match(html, /<p>\[2\]: <a href="https:\/\/example\.test\/b">/);
});

test("clipboard HTML that only wraps the lines still converts its Markdown", () => {
  // Text editors put one <div> or <p> per line on the clipboard.
  assert.equal(plainLines('<meta charset="utf-8"><div>| a | b |</div><div>|---|---|</div><div><br></div><div>$x^2$</div>'), true);
  assert.equal(plainLines("<p><span>## Titel</span></p><p>Text</p>"), true);
  // Real formatting goes the usual way.
  assert.equal(plainLines("<table><tr><td>a</td></tr></table>"), false);
  assert.equal(plainLines("<p><strong>fett</strong></p>"), false);
  assert.equal(plainLines('<p><a href="https://example.test">x</a></p>'), false);
  assert.equal(plainLines('<span class="katex">x</span>'), false);
  assert.equal(plainLines('<p><span style="font-weight:700">x</span></p>'), false);
  assert.equal(plainLines(""), false);
});

test("lists written as plain text become lists, sentences do not", () => {
  assert.equal(looksLikeChatText("- eins\n- zwei\n- drei"), true);
  assert.equal(looksLikeChatText("Einkauf:\r\n\r\n• Milch\r\n• Brot"), true);
  assert.equal(looksLikeChatText("1. a\n2. b"), true);
  assert.match(chatTextToHtml("1. a\n2. b"), /<ol>\s*<li>a<\/li>\s*<li>b<\/li>\s*<\/ol>/);
  // A signature, one dash, dates and numbers that do not count on.
  assert.equal(looksLikeChatText("Grüße\n- Anna"), false);
  assert.equal(looksLikeChatText("24. Dezember\n31. Dezember"), false);
  assert.equal(looksLikeChatText("-5\n-3"), false);
});

test("lists copied from Word become lists with their levels", () => {
  // Without the conditional comments around the marker; chat-paste.spec.ts has them.
  const item = (level: number, marker: string, text: string) =>
    `<p class=MsoListParagraph style='margin-left:18pt;mso-list:l0 level${level} lfo1'><span style='mso-list:Ignore'>${marker}<span>&nbsp;&nbsp;</span></span>${text}</p>`;
  const window = new Window();
  const before = globalThis.DOMParser;
  globalThis.DOMParser = window.DOMParser as unknown as typeof DOMParser;
  try {
    const plain = (html: string) => listsFromWordHtml(html).replace(/\s+/g, " ").trim();
    assert.equal(
      plain(`<p>Vorher</p>${item(1, "·", "<b>eins</b>")}${item(2, "o", "innen")}${item(1, "·", "zwei")}<p>Nachher</p>${item(1, "3.", "drei")}${item(1, "4.", "vier")}`),
      '<p>Vorher</p><ul><li><p><b>eins</b></p><ul><li><p>innen</p></li></ul></li><li><p>zwei</p></li></ul><p>Nachher</p><ol start="3"><li><p>drei</p></li><li><p>vier</p></li></ol>',
    );
    assert.equal(listsFromWordHtml("<p>ohne Liste</p>"), "<p>ohne Liste</p>");
  } finally {
    globalThis.DOMParser = before;
  }
});
