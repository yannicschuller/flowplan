// Flowplan web clipper – shared by the popup and the background script:
// the stored connection (instance address and API token), requests to the
// two clipper endpoints and reading the active tab.
(function (root) {
  "use strict";
  const ext = root.browser || root.chrome;
  const msg = (key, substitutions) => (ext.i18n && ext.i18n.getMessage(key, substitutions)) || key;

  async function connection() {
    const stored = await ext.storage.local.get(["instance", "token"]);
    return stored.instance && stored.token ? { instance: stored.instance, token: stored.token } : null;
  }

  // https only, except for an instance on this computer.
  function normalizeInstance(input) {
    let value = String(input || "").trim();
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    let url;
    try {
      url = new URL(value);
    } catch {
      throw new Error(msg("errorAddress"));
    }
    if (url.protocol !== "https:" && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)) throw new Error(msg("errorHttps"));
    return url.origin;
  }

  async function request(path, options = {}, override) {
    const conn = override || (await connection());
    if (!conn) throw new Error(msg("errorNotConnected"));
    let response;
    try {
      response = await fetch(conn.instance + path, {
        method: options.body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${conn.token}`, ...(options.body ? { "Content-Type": "application/json" } : {}) },
        body: options.body ? JSON.stringify(options.body) : undefined,
        // The token is the only credential; cookies of the instance stay out.
        credentials: "omit",
        cache: "no-store",
      });
    } catch {
      throw new Error(msg("errorNetwork"));
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      // The message is in the instance's language; callers decide by the
      // status (#903).
      const error = new Error(data.error || `HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  // Runs in the tab at once: without injectImmediately the browser waits
  // until the page is idle – a page still loading held back reading it and
  // the message after saving (#990). Browsers that do not know the option
  // run it as before.
  async function inject(details) {
    try {
      return await ext.scripting.executeScript({ ...details, injectImmediately: true });
    } catch (error) {
      if (!/injectImmediately/i.test(String(error && error.message))) throw error;
      return await ext.scripting.executeScript(details);
    }
  }

  // Reads the tab with extract.js (injected only now, thanks to activeTab).
  async function collect(tab, mode) {
    try {
      await inject({ target: { tabId: tab.id }, files: ["extract.js"] });
      const [result] = await inject({
        target: { tabId: tab.id },
        func: (m) => globalThis.FlowplanExtract.collect(m),
        args: [mode],
      });
      if (result && result.result) return result.result;
    } catch {
      // Browser pages and the web store cannot be read.
    }
    if (mode === "bookmark") return { url: tab.url || "", title: tab.title || "", description: "", favicon: /^https:/.test(tab.favIconUrl || "") ? tab.favIconUrl : "" };
    throw new Error(msg("errorUnreadable"));
  }

  // The target and the tags chosen last in the popup: the context menu and
  // the keyboard shortcut save with them too (#913).
  async function choice() {
    const { target = null, tags = "" } = await ext.storage.local.get(["target", "tags"]);
    return { target, tags: parseTags(tags) };
  }
  function parseTags(value) {
    return String(value || "")
      .split(",")
      .map((t) => t.trim().replace(/^#/, ""))
      .filter(Boolean)
      .slice(0, 20);
  }

  // What a save means for the person: highlighted, already highlighted,
  // saved or saved shortened (#913).
  function savedText(mode, result) {
    if (result && result.duplicate) return msg("alreadyHighlighted");
    if (result && result.truncated) return msg("savedShortened");
    return msg(mode === "highlight" ? "highlighted" : "saved");
  }

  // A short message in the page itself (#913): the toolbar icon – and so
  // its badge – may be hidden (not pinned, Vivaldi's panels …). Injected
  // only now, through activeTab, as a self-contained function (no remote
  // code); a closed shadow root keeps the page's styles and scripts out,
  // the address of the instance included. Hides itself after a few seconds.
  // kind "busy": "Saving …" right away, replaced by the result (#990).
  function pageToast(text, kind, linkText, link, closeText) {
    const TAG = "flowplan-clipper-toast";
    for (const old of document.querySelectorAll(TAG)) old.remove();
    const host = document.createElement(TAG);
    const shadow = host.attachShadow({ mode: "closed" });
    const css = `:host{all:initial;position:fixed;z-index:2147483647;top:16px;right:16px;max-width:min(380px,calc(100vw - 32px))}
.toast{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:8px;border-left:4px solid #2f855a;background:#fff;color:#1f2328;
font:13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.22)}
.toast.error{border-left-color:#c53030}.toast.busy{border-left-color:#646b73}.text{flex:1;min-width:0}strong{display:block;font-weight:600}
a{color:#3b5bdb;text-decoration:underline;margin-top:4px;display:inline-block}
button{all:unset;cursor:pointer;font-size:16px;line-height:1;padding:2px 4px;color:#646b73}button:focus-visible{outline:2px solid #3b5bdb}
@media (prefers-color-scheme:dark){.toast{background:#1c1d20;color:#e8e9eb}a{color:#7b93f0}button{color:#a0a5ab}}`;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      shadow.adoptedStyleSheets = [sheet];
    } catch {
      const style = document.createElement("style");
      style.textContent = css;
      shadow.append(style);
    }
    const box = document.createElement("div");
    box.className = kind === "error" ? "toast error" : kind === "busy" ? "toast busy" : "toast";
    box.setAttribute("role", kind === "error" ? "alert" : "status");
    const body = document.createElement("div");
    body.className = "text";
    const title = document.createElement("strong");
    title.textContent = "Flowplan";
    const message = document.createElement("div");
    message.textContent = text;
    body.append(title, message);
    if (link) {
      const a = document.createElement("a");
      a.href = link;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = linkText;
      body.append(a);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", closeText);
    close.addEventListener("click", () => host.remove());
    box.append(body, close);
    shadow.append(box);
    (document.body || document.documentElement).append(host);
    // "Saving …" stays until the result replaces it (at most a minute), a
    // link long enough to reach it with the keyboard. Under the pointer or
    // with the focus in it, it stays.
    const wait = kind === "error" ? 9000 : kind === "busy" ? 60000 : link ? 10000 : 4500;
    const held = { mouse: false, focus: false };
    let timer = 0;
    const hold = (what, on) => {
      held[what] = on;
      clearTimeout(timer);
      if (!held.mouse && !held.focus) timer = setTimeout(() => host.remove(), wait);
    };
    hold("mouse", false);
    box.addEventListener("mouseenter", () => hold("mouse", true));
    box.addEventListener("mouseleave", () => hold("mouse", false));
    box.addEventListener("focusin", () => hold("focus", true));
    box.addEventListener("focusout", () => hold("focus", false));
    box.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      host.remove();
    });
  }
  // Shows it in the tab; false where the browser keeps extensions out
  // (its own pages, the web stores).
  async function toast(tab, text, kind = "ok", link = "") {
    if (!tab || tab.id === undefined) return false;
    try {
      await inject({
        target: { tabId: tab.id },
        func: pageToast,
        args: [String(text || ""), kind, msg("openSaved"), link || "", msg("close")],
      });
      return true;
    } catch {
      return false;
    }
  }

  // Query parameters that only say where a visit came from (as
  // clipUrlKey in lib/clipper.ts on the server).
  const TRACKING =
    /^(utm_[a-z_]+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|yclid|twclid|ttclid|li_fat_id|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|igshid|igsh|vero_id|oly_anon_id|oly_enc_id|rb_clickid|s_cid|wt_mc|ref_src|cmpid|ocid|ncid|srsltid|_ga|_gl)$/i;
  // The same web page under every address it is reached by: http or https,
  // with or without www., a trailing slash, tracking parameters or a
  // fragment (except a web app's #/route).
  function urlKey(raw) {
    let url;
    try {
      url = new URL(String(raw || "").trim());
    } catch {
      return String(raw || "").trim();
    }
    const query = url.search
      .slice(1)
      .split("&")
      .filter((part) => {
        if (!part) return false;
        let name = part.split("=")[0];
        try {
          name = decodeURIComponent(name.replace(/\+/g, " "));
        } catch {
          // Kept as it is.
        }
        return !TRACKING.test(name);
      });
    const hash = /^#!?\//.test(url.hash) ? url.hash : "";
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "";
    return `${url.host.replace(/^www\./, "")}${path}${query.length ? `?${query.join("&")}` : ""}${hash}`;
  }

  // Highlights of a web page saved into a space go to the page saved for it
  // – the whole page, the selection or earlier highlights (#990) – per
  // space. The server looks that page up as well (pages saved from another
  // browser); remembering it here also serves servers before 0.13.5.
  const sourceKey = (target, url) => `${target.workspaceId}|${target.spaceId}|${urlKey(url)}`;
  async function highlightPage(target, url) {
    const { highlightPages = {} } = await ext.storage.local.get("highlightPages");
    return highlightPages[sourceKey(target, url)] || null;
  }
  async function rememberHighlightPage(target, url, pageId) {
    const { highlightPages = {} } = await ext.storage.local.get("highlightPages");
    const key = sourceKey(target, url);
    delete highlightPages[key];
    highlightPages[key] = pageId;
    const keys = Object.keys(highlightPages);
    for (const key of keys.slice(0, Math.max(0, keys.length - 200))) delete highlightPages[key];
    await ext.storage.local.set({ highlightPages });
  }

  // Saves a clip to the remembered target.
  async function save(mode, data, target, extra = {}) {
    if (!target) throw new Error(msg("errorNoTarget"));
    let chosen = { workspaceId: target.workspaceId, ...(target.pageId ? { pageId: target.pageId } : { spaceId: target.spaceId }) };
    if (mode === "highlight" && !target.pageId) {
      const page = await highlightPage(target, data.url);
      if (page) chosen = { workspaceId: target.workspaceId, pageId: page };
    }
    const body = {
      mode,
      target: chosen,
      url: data.url,
      // Within the limits of every server version (#913).
      title: String(extra.title || data.title || "").slice(0, 300),
      description: String(data.description || "").slice(0, 2000),
      favicon: String(data.favicon || "").length <= 2000 ? data.favicon || "" : "",
      html: data.html || "",
      text: String(data.text || "").slice(0, 20000),
      tags: (extra.tags || []).map((t) => String(t).slice(0, 60)),
    };
    let result;
    try {
      result = await request("/api/clipper/save", { body });
    } catch (error) {
      // The page for this source's highlights may be gone: start a new one.
      if (mode !== "highlight" || chosen.spaceId || target.pageId) throw error;
      body.target = { workspaceId: target.workspaceId, spaceId: target.spaceId };
      result = await request("/api/clipper/save", { body });
    }
    // A page written into a space: where the next highlight of this web
    // page goes.
    if (mode !== "bookmark" && !target.pageId && result && result.pageId && !result.rowId) await rememberHighlightPage(target, data.url, result.pageId);
    return result;
  }

  root.FlowplanApi = { ext, msg, connection, normalizeInstance, request, collect, save, choice, parseTags, savedText, toast, pageToast, urlKey };
})(globalThis);
