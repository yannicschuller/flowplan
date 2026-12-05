// A page shaped like a long English Wikipedia article (#913): the skin's
// header, sidebar and footer, an infobox, 35 sections of prose with
// reference marks, figures with srcset, wide tables, 350 citations and
// navboxes – about the size of "Amazon Prime Video". Deterministic, no
// network.
const words =
  "streaming service launched original programming subscribers worldwide content library licensing agreement studio television film exclusive rights distribution platform devices availability markets regional catalogue advertising tier pricing announced acquisition production budget season premiere critics reception awards nominations".split(
    " ",
  );
const sentence = (n: number) => {
  const out: string[] = [];
  for (let i = 0; i < 18 + (n % 9); i++) out.push(words[(n * 7 + i * 3) % words.length]);
  out[0] = out[0][0].toUpperCase() + out[0].slice(1);
  return `${out.join(" ")}, ${words[n % words.length]} and ${words[(n + 5) % words.length]}.`;
};
const ref = (n: number) =>
  `<sup id="cite_ref-${n}" class="reference"><a href="#cite_note-${n}"><span class="cite-bracket">[</span>${n}<span class="cite-bracket">]</span></a></sup>`;
const wiki = (title: string) => `<a href="/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}" title="${title}">${title}</a>`;
const paragraph = (n: number) =>
  `<p>${[0, 1, 2].map((i) => sentence(n * 3 + i) + (i % 2 ? ref(((n * 3 + i) % 350) + 1) : "")).join(" ")} See also ${wiki(`Topic ${n}`)} and ${wiki(`Series ${n + 1}`)}.</p>`;
const figure = (n: number) =>
  `<figure class="mw-default-size" typeof="mw:File/Thumb"><a href="/wiki/File:Image_${n}.png" class="mw-file-description"><img alt="" src="//upload.wikimedia.org/wikipedia/commons/thumb/a/a${n % 10}/Image_${n}.png/250px-Image_${n}.png" decoding="async" width="250" height="141" class="mw-file-element" srcset="//upload.wikimedia.org/wikipedia/commons/thumb/a/a${n % 10}/Image_${n}.png/375px-Image_${n}.png 1.5x, //upload.wikimedia.org/wikipedia/commons/thumb/a/a${n % 10}/Image_${n}.png/500px-Image_${n}.png 2x" data-file-width="1920" data-file-height="1080"></a><figcaption>${sentence(n + 900)}</figcaption></figure>`;
const table = (n: number) =>
  `<table class="wikitable sortable"><tbody><tr><th>Country</th><th>Launch</th><th>Price</th><th>Notes</th></tr>${Array.from(
    { length: 30 },
    (_, r) => `<tr><td>${wiki(`Country ${n}-${r}`)}</td><td>${2006 + (r % 18)}</td><td>${(r % 9) + 3}.99</td><td>${sentence(n * 31 + r)}${ref(((n + r) % 350) + 1)}</td></tr>`,
  ).join("")}</tbody></table>`;
const citation = (n: number) =>
  `<li id="cite_note-${n}"><span class="mw-cite-backlink"><b><a href="#cite_ref-${n}">^</a></b></span> <span class="reference-text"><cite id="CITEREF${n}" class="citation web cs1">Author, Example (${2010 + (n % 15)}). <a rel="nofollow" class="external text" href="https://news.example/${2010 + (n % 15)}/article-${n}.html">"${sentence(n + 2000).slice(0, 80)}"</a>. <i>${wiki(`Newspaper ${n % 40}`)}</i>. Retrieved <span class="nowrap">March ${(n % 28) + 1}, 2024</span>.</cite><span title="ctx_ver=Z39.88-2004" class="Z3988"></span></span></li>`;

export function wikipediaArticle(title = "Amazon Prime Video", sectionCount = 35) {
  const sections: string[] = [];
  for (let s = 0; s < sectionCount; s++) {
    sections.push(
      `<div class="mw-heading mw-heading2"><h2 id="Section_${s}">Section ${s}</h2><span class="mw-editsection"><span class="mw-editsection-bracket">[</span><a href="/w/index.php?title=X&amp;action=edit&amp;section=${s}">edit</a><span class="mw-editsection-bracket">]</span></span></div>`,
      ...[0, 1, 2, 3].map((p) => paragraph(s * 4 + p)),
      s % 3 === 0 ? figure(s) : "",
      s % 9 === 4 ? table(s) : "",
    );
  }
  const navbox = `<div role="navigation" class="navbox" aria-labelledby="nav"><table class="nowraplinks"><tbody>${Array.from(
    { length: 20 },
    (_, r) => `<tr><th>Group ${r}</th><td>${Array.from({ length: 15 }, (_, c) => wiki(`Nav ${r} ${c}`)).join(" · ")}</td></tr>`,
  ).join("")}</tbody></table></div>`;
  return `<!DOCTYPE html><html class="client-js" lang="en" dir="ltr"><head><meta charset="UTF-8"><title>${title} - Wikipedia</title>
<meta property="og:title" content="${title} - Wikipedia"><meta property="og:type" content="website">
<link rel="icon" href="/static/favicon/wikipedia.ico"><link rel="canonical" href="https://en.wikipedia.org/wiki/${title.replace(/ /g, "_")}">
<script>document.documentElement.className="client-js";</script><style>.mw-body{margin:0}</style></head>
<body class="skin-vector skin-vector-2022 mediawiki">
<a class="mw-jump-link" href="#bodyContent">Jump to content</a>
<div class="vector-header-container"><header class="vector-header mw-header"><nav class="vector-main-menu-landmark" aria-label="Site">${Array.from({ length: 30 }, (_, i) => wiki(`Portal ${i}`)).join("")}</nav><div id="p-search"><form action="/w/index.php"><input name="search"></form></div></header></div>
<div class="mw-page-container"><div class="mw-page-container-inner">
<div class="vector-column-start"><nav id="mw-panel-toc" class="vector-toc"><ul>${Array.from({ length: sectionCount }, (_, s) => `<li><a href="#Section_${s}">Section ${s}</a></li>`).join("")}</ul></nav></div>
<div class="mw-content-container"><main id="content" class="mw-body">
<header class="mw-body-header vector-page-titlebar"><h1 id="firstHeading" class="firstHeading mw-first-heading"><span class="mw-page-title-main">${title}</span></h1></header>
<div id="bodyContent" class="vector-body"><div id="siteSub" class="noprint">From Wikipedia, the free encyclopedia</div>
<div id="mw-content-text" class="mw-body-content"><div class="mw-content-ltr mw-parser-output" lang="en" dir="ltr">
<div class="shortdescription nomobile noexcerpt noprint searchaux">Video on demand service</div>
<table class="infobox vevent"><tbody><tr><th colspan="2" class="infobox-above">${title}</th></tr>${Array.from(
    { length: 16 },
    (_, r) => `<tr><th class="infobox-label">Field ${r}</th><td class="infobox-data">${sentence(r + 500)}${ref(r + 1)}</td></tr>`,
  ).join("")}</tbody></table>
${sections.join("\n")}
<div class="mw-heading mw-heading2"><h2 id="References">References</h2></div>
<div class="reflist reflist-columns references-column-width"><ol class="references">${Array.from({ length: 350 }, (_, n) => citation(n + 1)).join("")}</ol></div>
${navbox}${navbox}
<div id="catlinks" class="catlinks">${Array.from({ length: 25 }, (_, i) => wiki(`Category:Thing ${i}`)).join("")}</div>
</div></div></div></main></div></div></div>
<footer id="footer" class="mw-footer"><ul><li>This page was last edited on 1 December 2026.</li><li>Text is available under the Creative Commons Attribution-ShareAlike 4.0 License.</li></ul></footer>
</body></html>`;
}
