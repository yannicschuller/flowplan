// flowlet check: the server's own rules (dist/rules.mjs), and hints about
// what the frame's policy will block.
import { FLOWLET_SDK_VERSION, checkBundle, english, isNetworkGrant, networkOrigin } from "../dist/rules.mjs";
import { readFiles } from "./files.mjs";

const text = (bytes) => bytes.toString("utf8");
const SDK = `/ext/sdk/${FLOWLET_SDK_VERSION}/`;

// Each part after a "<!--" counts from its "-->"; an open comment takes the rest.
const withoutComments = (html) =>
  html
    .split("<!--")
    .map((part, i) => (i === 0 ? part : part.includes("-->") ? part.slice(part.indexOf("-->") + 3) : ""))
    .join(" ");

export function check(dir) {
  const { files, skipped } = readFiles(dir);
  const { problems, manifest, size } = checkBundle(files);
  const errors = problems.map((p) => english(p.message) + (p.detail ? `: ${english(p.detail)}` : ""));
  const warnings = skipped.map((path) => `${path}: a link or special file is left out.`);
  const scripts = [];
  for (const [path, bytes] of files) {
    if (/\.html?$/i.test(path)) {
      const html = withoutComments(text(bytes));
      for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)) if (!/\bsrc\s*=/i.test(attributes) && body.trim()) warnings.push(`${path}: an inline <script> is blocked. Put it into a .js file.`);
      if (/<style\b/i.test(html)) warnings.push(`${path}: an inline <style> is blocked. Put it into a .css file.`);
      if (/<[a-z][^>]*\sstyle\s*=/i.test(html)) warnings.push(`${path}: style attributes are blocked. Use classes, or element.style in a script.`);
      if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(html)) warnings.push(`${path}: event attributes such as onclick are blocked. Use addEventListener.`);
      for (const [, url] of html.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)\s*=\s*["']?((?:https?:)?\/\/[^"'\s>]+)/gi)) warnings.push(`${path}: ${url} is blocked. Bundle the file.`);
      for (const [, url] of html.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)\s*=\s*["']?(\/(?!\/)[^"'\s>]*)/gi)) if (!url.startsWith(SDK)) warnings.push(`${path}: ${url} does not exist in Flowplan. Use a relative path.`);
    } else if (/\.m?js$/i.test(path)) scripts.push([path, text(bytes)]);
  }
  if (manifest) {
    const code = scripts.map(([, source]) => source).join("\n");
    for (const [path, source] of scripts) {
      if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(source)) warnings.push(`${path}: eval and new Function are blocked.`);
      for (const [, event] of source.matchAll(/\bflowlet\.emit\(\s*["']([^"']+)["']/g)) if (!Object.hasOwn(manifest.events, event)) warnings.push(`${path}: the event "${event}" is not in the manifest.`);
      if (/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|\bdocument\.cookie\b/.test(source)) warnings.push(`${path}: browser storage does not exist in the frame. Use flowlet.state.`);
    }
    const uses = { "records.update": /\brecords\.update\(/, "records.create": /\brecords\.create\(/, "records.subscribe": /\brecords\.subscribe\(/, "workflow.trigger": /\bflowlet\.emit\(/ };
    for (const [grant, pattern] of Object.entries(uses)) if (pattern.test(code) && !manifest.grants.includes(grant)) warnings.push(`The code calls ${grant}, but the manifest does not ask for it.`);
    const network = manifest.grants.filter(isNetworkGrant).map(networkOrigin);
    if (network.length) warnings.push(`Requests to ${network.join(", ")} work only where the instance's administrators allow them.`);
  }
  return { errors, warnings: [...new Set(warnings)], manifest, files, size };
}
