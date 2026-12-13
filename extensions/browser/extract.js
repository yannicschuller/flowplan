// Flowplan web clipper – reading the page. Injected into the active tab on
// demand (never on every page), and loaded by the Node tests with a DOM
// (tests/clipper-extension.test.ts, tests/clipper-extract.test.ts). A plain
// script without imports so it runs as a content script in Chromium and
// Firefox alike; the result is sanitised again by the server
// (lib/clipper.ts).
(function (root) {
  "use strict";
  // Never part of an article. Forms and buttons are handled apart: some
  // sites wrap the whole page in a form, and images in lightbox buttons.
  const REMOVE =
    "script,style,noscript,iframe,frame,input,select,textarea,svg,canvas,nav,aside,footer,template,object,embed,dialog,link,meta,flowplan-clipper-toast";
  const NEGATIVE =
    /(^|[\s_-])(comment|comments|meta|footer|footnote|sidebar|sponsor|share|sharing|social|related|recommended|recommendations|trending|recirculation|promo|advert|ads?|banner|cookie|consent|nav|navbar|navbox|menu|breadcrumbs?|subscribe|newsletter|popup|modal|toolbar|masthead|widget|outbrain|taboola|byline-tools|editsection|catlinks|hatnote|noprint|printfooter|ambox|sistersitebox)([\s_-]|$)/i;
  const POSITIVE = /(^|[\s_-])(article|body|content|entry|main|page|post|text|blog|story|prose|markdown)([\s_-]|$)/i;
  // Lists of sources and footnotes stay in the article but give it no
  // points: on Wikipedia hundreds of citations full of commas outscored the
  // text, and only the references were saved (#990).
  const NO_SCORE = /(^|[\s_-])(references?|reflist|refbegin|citations?|footnotes?|endnotes?|bibliography|sources)([\s_-]|$)/i;
  // Blocks whose text counts. A div or section counts when it holds text
  // rather than other blocks (articles written without <p>); a list item
  // only with plain prose (link lists and citations are list items).
  const SCORED = /^(P|PRE|TD|BLOCKQUOTE|DD|DIV|SECTION|LI)$/;
  const BLOCKY = /^(P|DIV|SECTION|ARTICLE|MAIN|UL|OL|DL|TABLE|PRE|BLOCKQUOTE|H[1-6]|FIGURE|HEADER|FOOTER|ASIDE|FORM|NAV|HR)$/;
  // Attributes lazy loaders keep the real address in.
  const LAZY = ["data-src", "data-lazy-src", "data-original", "data-lazy", "data-url", "data-hi-res-src", "data-full-src", "data-actualsrc", "data-echo", "data-img-src", "data-orig-src"];
  const LAZY_SET = ["data-srcset", "data-lazy-srcset", "srcset"];
  // A stand-in shown until the real picture loads.
  const PLACEHOLDER = /^(data|blob|about):|(^|[/_.-])(blank|spacer|placeholder|transparent|pixel|lazy|loading|loader|1x1|empty)([/_.-]|$)[^/]*$/i;

  const textOf = (el) => (el.textContent || "").replace(/\s+/g, " ").trim();
  const absolute = (value, base) => {
    try {
      return new URL(value, base).toString();
    } catch {
      return "";
    }
  };
  const metaContent = (doc, names) => {
    for (const name of names) {
      const el = doc.querySelector(`meta[property="${name}"],meta[name="${name}"]`);
      const value = el && el.getAttribute("content");
      if (value && value.trim()) return value.trim();
    }
    return "";
  };
  const namesOf = (el) => `${el.getAttribute("class") || ""} ${el.getAttribute("id") || ""}`;

  // Title, description, favicon and address of the page.
  function meta(doc) {
    const url = doc.URL || (doc.location && doc.location.href) || "";
    const base = doc.baseURI || url;
    const icon = doc.querySelector('link[rel~="icon"],link[rel="shortcut icon"],link[rel="apple-touch-icon"]');
    let favicon = icon ? absolute(icon.getAttribute("href") || "", base) : "";
    if (!favicon && /^https?:/.test(url)) favicon = absolute("/favicon.ico", url);
    return {
      url,
      title: (metaContent(doc, ["og:title", "twitter:title"]) || doc.title || "").trim().slice(0, 300),
      description: metaContent(doc, ["description", "og:description", "twitter:description"]).slice(0, 2000),
      favicon: /^https:/.test(favicon) ? favicon : "",
      site: metaContent(doc, ["og:site_name"]),
    };
  }

  // Text and link text of every element, in one pass: computing them per
  // candidate (textContent and all links again for each) took seconds on
  // long pages.
  function measure(rootEl) {
    const stats = new Map();
    const walk = (el) => {
      let text = 0,
        links = 0;
      for (const node of el.childNodes) {
        if (node.nodeType === 3) {
          const t = node.data.replace(/\s+/g, " ");
          if (t.trim()) text += t.length;
        } else if (node.nodeType === 1) {
          const s = walk(node);
          text += s.text;
          links += s.links;
        }
      }
      if (el.tagName === "A") links = text;
      const s = { text, links };
      stats.set(el, s);
      return s;
    };
    walk(rootEl);
    return stats;
  }
  const density = (stats, el) => {
    const s = stats.get(el);
    return s && s.text ? s.links / s.text : 0;
  };
  const classWeight = (el) => {
    const names = namesOf(el);
    let weight = 0;
    if (NEGATIVE.test(names)) weight -= 25;
    if (POSITIVE.test(names)) weight += 25;
    return weight;
  };
  const tagWeight = (el) => {
    if (/(^|\s)articleBody(\s|$)/.test(el.getAttribute("itemprop") || "")) return 40;
    const tag = el.tagName;
    if (tag === "ARTICLE" || tag === "MAIN") return 30;
    if (tag === "DIV" || tag === "SECTION") return 5;
    if (/^(PRE|TD|BLOCKQUOTE)$/.test(tag)) return 3;
    if (/^(OL|UL|DL|DD|DT|LI|FORM)$/.test(tag)) return -3;
    if (/^(H[1-6]|TH)$/.test(tag)) return -5;
    return 0;
  };

  // ---- Images ----

  // The candidates of a srcset (URLs may hold commas, as on image CDNs).
  function srcsetCandidates(value) {
    const s = String(value || "");
    const out = [];
    let i = 0;
    while (i < s.length) {
      while (i < s.length && /[\s,]/.test(s[i])) i++;
      let j = i;
      while (j < s.length && !/\s/.test(s[j])) j++;
      let url = s.slice(i, j);
      i = j;
      let descriptor = "";
      if (/,+$/.test(url)) url = url.replace(/,+$/, "");
      else {
        let k = i;
        while (k < s.length && s[k] !== ",") k++;
        descriptor = s.slice(i, k).trim();
        i = k;
      }
      if (url) out.push({ url, size: parseFloat(descriptor) || 1, unit: /w$/i.test(descriptor) ? "w" : "x" });
    }
    return out;
  }
  // The largest picture of a srcset up to 2000 pixels wide (or 3x).
  function fromSrcset(value) {
    const list = srcsetCandidates(value).filter((c) => !/^(data|blob|about):/i.test(c.url));
    if (!list.length) return "";
    const fitting = list.filter((c) => (c.unit === "w" ? c.size <= 2000 : c.size <= 3));
    const pool = fitting.length ? fitting : list;
    return pool.reduce((a, b) => (b.size > a.size ? b : a)).url;
  }
  // Where an image really comes from: lazy loaders keep the address in
  // data-src and the like (with a placeholder or nothing in src), responsive
  // pictures in srcset or in the <source> of a <picture>; the browser knows
  // the one it loaded (recorded as data-flowplan-current before cloning).
  function imageSource(img) {
    const src = (img.getAttribute("src") || "").trim();
    const lazy = LAZY.map((a) => (img.getAttribute(a) || "").trim()).find((v) => v && !/^(data|blob|about):/i.test(v));
    const current = img.getAttribute("data-flowplan-current") || "";
    const set = LAZY_SET.map((a) => fromSrcset(img.getAttribute(a))).find(Boolean);
    const parent = img.parentElement;
    const picture =
      parent && parent.tagName === "PICTURE"
        ? [...parent.querySelectorAll("source")].map((s) => fromSrcset(s.getAttribute("srcset") || s.getAttribute("data-srcset"))).find(Boolean)
        : "";
    const real = src && !PLACEHOLDER.test(src) ? src : "";
    return [lazy, current, real, set, picture, /^(data|blob|about):/i.test(src) ? "" : src].find(Boolean) || "";
  }
  // Pictures that only exist in a <noscript> (the fallback of lazy loaders)
  // or as a placeholder element (Wikipedia's mobile pages) become images.
  function revealImages(container) {
    const doc = container.ownerDocument;
    for (const span of [...container.querySelectorAll(".lazy-image-placeholder[data-src]")]) {
      const img = doc.createElement("img");
      img.setAttribute("src", span.getAttribute("data-src"));
      if (span.getAttribute("data-srcset")) img.setAttribute("srcset", span.getAttribute("data-srcset"));
      img.setAttribute("alt", span.getAttribute("data-alt") || "");
      span.replaceWith(img);
    }
    for (const noscript of [...container.querySelectorAll("noscript")]) {
      let found = noscript.querySelector("img");
      if (!found && /<img/i.test(noscript.textContent || "")) {
        // With scripts on, a noscript's content is text: read it inertly
        // (DOMParser runs no scripts and loads nothing; no innerHTML, which
        // addons.mozilla.org's linter flags).
        const Parser = globalThis.DOMParser || doc.defaultView.DOMParser;
        found = new Parser().parseFromString(noscript.textContent, "text/html").querySelector("img");
      }
      if (!found) continue;
      const fallback = doc.createElement("img");
      for (const name of ["src", "srcset", "alt"]) if (found.getAttribute(name)) fallback.setAttribute(name, found.getAttribute(name));
      if (!imageSource(fallback)) continue;
      // The lazy image next to it, if it has no address of its own.
      let previous = noscript.previousElementSibling;
      if (previous && previous.tagName !== "IMG") previous = previous.querySelector ? previous.querySelector("img") : null;
      if (previous && previous.tagName === "IMG") {
        if (!imageSource(previous) || PLACEHOLDER.test(imageSource(previous))) previous.replaceWith(fallback);
        noscript.remove();
      } else if (!noscript.parentElement || !noscript.parentElement.querySelector("img")) noscript.replaceWith(fallback);
    }
  }

  // Links and images relative to the page become absolute; lazy images get
  // their real source; tracking pixels and pictures without one go.
  function absolutize(container, base) {
    for (const a of container.querySelectorAll("a[href]")) {
      const href = a.getAttribute("href") || "";
      if (href.startsWith("#") || /^javascript:/i.test(href)) a.removeAttribute("href");
      else a.setAttribute("href", absolute(href, base));
    }
    for (const img of [...container.querySelectorAll("img")]) {
      const chosen = imageSource(img);
      const tiny = Number(img.getAttribute("width")) > 0 && Number(img.getAttribute("width")) <= 2 && Number(img.getAttribute("height")) <= 2;
      const url = chosen && !tiny ? absolute(chosen, base) : "";
      if (!/^https?:/i.test(url)) {
        img.remove();
        continue;
      }
      img.setAttribute("src", url);
      for (const name of ["srcset", "sizes", "loading", "data-flowplan-current", ...LAZY, ...LAZY_SET]) img.removeAttribute(name);
    }
    for (const source of [...container.querySelectorAll("picture source")]) source.remove();
    return container;
  }

  // Removes what is never part of an article: scripts, navigation, hidden
  // elements and boxes whose class names say they are clutter.
  function clean(container) {
    revealImages(container);
    // A button around a picture (a lightbox) keeps the picture.
    for (const button of [...container.querySelectorAll("button")]) {
      const pictures = [...button.querySelectorAll("picture,img")].filter((el) => !el.parentElement || el.parentElement.tagName !== "PICTURE");
      if (pictures.length) button.replaceWith(...pictures);
      else button.remove();
    }
    // A form around the page (ASP.NET and others) keeps its content.
    for (const form of [...container.querySelectorAll("form")]) {
      if (!container.contains(form)) continue;
      if (form.querySelector("article,main,p") && textOf(form).length > 500) form.replaceWith(...form.childNodes);
      else form.remove();
    }
    for (const el of [...container.querySelectorAll(REMOVE)]) el.remove();
    for (const el of [...container.querySelectorAll('[hidden],[aria-hidden="true"],[role="navigation"],[role="banner"],[role="complementary"],[role="dialog"]')])
      el.remove();
    for (const el of [...container.querySelectorAll("div,section,ul,ol,table,header,span,p,figure,sup")]) {
      if (!container.contains(el)) continue;
      const names = namesOf(el);
      if (NEGATIVE.test(names) && !POSITIVE.test(names) && !el.querySelector("article,main")) el.remove();
    }
    return container;
  }

  // The element the page marks as its article: schema.org's articleBody,
  // MediaWiki's content, the one <article> or <main> – when it holds text.
  function marked(body, stats) {
    const prose = (el) => {
      const s = stats.get(el);
      return s ? s.text - s.links : 0;
    };
    const candidates = [
      body.querySelector('[itemprop~="articleBody"]'),
      body.querySelector("#mw-content-text"),
      (() => {
        const articles = [...body.querySelectorAll("article")].filter((a) => prose(a) >= 500);
        return articles.length === 1 ? articles[0] : null;
      })(),
      body.querySelector('main,[role="main"]'),
    ];
    return candidates.find((el) => el && prose(el) >= 200) || null;
  }

  // Readability-style: blocks of text give points to their parent, half to
  // the grandparent and a sixth to the next; the best container, weighted
  // by how little of it is links, is the article. Siblings that score well
  // or read like text are kept with it.
  function extractArticle(doc) {
    const info = meta(doc);
    if (!doc.body) return { ...info, html: "", text: "" };
    // The address each image was really loaded from, before cloning.
    const live = [...doc.body.querySelectorAll("img")];
    const copy = doc.body.cloneNode(true);
    [...copy.querySelectorAll("img")].forEach((img, i) => {
      const current = live[i] && live[i].currentSrc;
      if (current && /^https?:/i.test(current)) img.setAttribute("data-flowplan-current", current);
    });
    const body = clean(copy);
    const stats = measure(body);
    // Inside a list of sources (memoised per element).
    const unscored = new Map();
    const noScore = (el) => {
      if (!el || el === body) return false;
      if (unscored.has(el)) return unscored.get(el);
      const value = NO_SCORE.test(namesOf(el)) || noScore(el.parentElement);
      unscored.set(el, value);
      return value;
    };
    const scores = new Map();
    const add = (el, points) => {
      if (!el || el === body.parentNode) return;
      if (!scores.has(el)) scores.set(el, classWeight(el) + tagWeight(el));
      scores.set(el, scores.get(el) + points);
    };
    for (const block of body.querySelectorAll("p,pre,td,blockquote,dd,div,section,li")) {
      if (!SCORED.test(block.tagName)) continue;
      if ((block.tagName === "DIV" || block.tagName === "SECTION" || block.tagName === "LI") && [...block.children].some((c) => BLOCKY.test(c.tagName))) continue;
      const s = stats.get(block);
      if (!s || s.text < 25 || noScore(block)) continue;
      if (block.tagName === "LI" && (s.text < 80 || density(stats, block) > 0.2)) continue;
      if (density(stats, block) > 0.5) continue;
      const text = textOf(block);
      let points = 1 + Math.min(8, (text.match(/[,،、，]/g) || []).length) + Math.min(3, Math.floor(text.length / 100));
      if (block.tagName === "LI") points /= 2;
      let el = block.parentElement;
      for (const divider of [1, 2, 6]) {
        if (!el || el === body.parentNode) break;
        add(el, points / divider);
        el = el.parentElement;
      }
    }
    const ranked = [...scores]
      .map(([el, score]) => ({ el, final: score * (1 - density(stats, el)) }))
      .filter((c) => c.final > 0)
      .sort((a, b) => b.final - a.final);
    let best = ranked.length ? ranked[0].el : null;
    let bestScore = ranked.length ? ranked[0].final : 0;
    // Several candidates close to the best in one ancestor (the sections of
    // one article): the ancestor.
    if (best) {
      const close = ranked.slice(1, 5).filter((c) => c.final >= bestScore * 0.75);
      if (close.length >= 2) {
        for (let ancestor = best.parentElement; ancestor && ancestor !== body.parentNode; ancestor = ancestor.parentElement) {
          if (close.filter((c) => ancestor.contains(c.el)).length >= 2) {
            best = ancestor;
            bestScore = Math.max(bestScore, (scores.get(ancestor) || 0) * (1 - density(stats, ancestor)));
            break;
          }
        }
      }
    }
    // The page's own article wins over anything outside it (a grid of
    // icons with captions, a teaser list): its best part, or all of it.
    const article = marked(body, stats);
    if (article && best && !article.contains(best) && !best.contains(article)) {
      const inside = ranked.find((c) => article.contains(c.el));
      best = inside ? inside.el : article;
      bestScore = inside ? inside.final : 0;
    }
    if (!best) best = article || body.querySelector("article") || body.querySelector("main") || body;
    // An only child says nothing more than its parent.
    while (best !== body && best.parentElement && best.parentElement !== body && best.parentElement.children.length === 1) best = best.parentElement;
    // Siblings: well-scored ones and plain long paragraphs.
    // Nothing from outside the page's own article joins it.
    const parts = [];
    const parent = best.parentElement;
    if (parent && best !== body && !(article && article.contains(best))) {
      const threshold = Math.max(10, bestScore * 0.2);
      for (const sibling of parent.children) {
        const s = stats.get(sibling) || { text: 0, links: 0 };
        if (sibling === best) parts.push(sibling);
        else if ((scores.get(sibling) || 0) * (1 - density(stats, sibling)) >= threshold) parts.push(sibling);
        else if (sibling.tagName === "P" && s.text > 80 && density(stats, sibling) < 0.25) parts.push(sibling);
      }
    } else parts.push(best);
    const container = doc.createElement("div");
    for (const part of parts) container.appendChild(part.cloneNode(true));
    // Leftovers inside the article: short link lists and empty boxes.
    const inner = measure(container);
    for (const el of [...container.querySelectorAll("ul,ol,div,section")]) {
      if (!container.contains(el)) continue;
      const s = inner.get(el) || { text: 0, links: 0 };
      if (!s.text && !el.querySelector("img,video,picture")) el.remove();
      else if (s.text < 200 && s.links / (s.text || 1) > 0.5 && !el.querySelector("img")) el.remove();
    }
    absolutize(container, doc.baseURI || info.url);
    // The heading that repeats the title is left out.
    const first = container.querySelector("h1");
    if (first && textOf(first).toLowerCase() === info.title.toLowerCase()) first.remove();
    // At most what the server reads (lib/clipper.ts): the text is only a
    // fallback, and a long article's full text made Flowplan 0.13.1 refuse
    // the whole clip as "Invalid input" (#913).
    return { ...info, html: container.innerHTML.trim().slice(0, 2000000), text: textOf(container).slice(0, 20000) };
  }

  // The selected part of the page as HTML (all ranges) and as text.
  function selection(win) {
    const doc = win.document;
    const sel = win.getSelection && win.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return { html: "", text: "" };
    const container = doc.createElement("div");
    for (let i = 0; i < sel.rangeCount; i++) container.appendChild(sel.getRangeAt(i).cloneContents());
    revealImages(container);
    for (const el of [...container.querySelectorAll(REMOVE)]) el.remove();
    absolutize(container, doc.baseURI || doc.URL);
    return { html: container.innerHTML.trim(), text: String(sel.toString()).trim().slice(0, 20000) };
  }

  // What the popup or the context menu needs for a mode. The extension
  // injects at once (not when the page has finished loading, #990): a page
  // still being parsed is read once its document is complete.
  function collect(mode, win) {
    const w = win || root;
    const doc = w.document;
    if (mode === "page") {
      if (doc.readyState === "loading")
        return new Promise((resolve) => doc.addEventListener("DOMContentLoaded", () => resolve(extractArticle(doc)), { once: true }));
      return extractArticle(doc);
    }
    if (mode === "selection" || mode === "highlight") return { ...meta(doc), ...selection(w) };
    return meta(doc);
  }

  root.FlowplanExtract = { meta, extractArticle, selection, collect, absolutize, imageSource, srcsetCandidates };
})(globalThis);
