// Rights matrix, addresses without a session: the secret in the address (or a
// token of its own kind) is the key. A wrong one opens nothing and says
// nothing, to nobody. And a right one opens what it was made for, no more.
import { hidden, open } from "./world";
import { EVERYONE } from "./matrix";
import { gate, type LinkCase, type Routes } from "./routes-common";

const CLIENT = "3f2b1c9e-5d47-4a7e-9c11-2f6a8b0d4e21";
const WRONG = "wrong".padEnd(32, "0");
const wrong = (more: Partial<LinkCase> = {}): LinkCase => ({ link: 404, ...more });
const form = (fields: Record<string, string>) => () => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  data.set("file", new File(["text"], "text.txt", { type: "text/plain" }));
  return data;
};
// The link of `site`, which holds nothing but that page, asked for others.
const other = (more: Partial<LinkCase> = {}): LinkCase => ({ name: "another page of the space through a link", link: 404, ...more });

const NO_FORM = "there is no such form";

export const linkRoutes: Routes = {
  [`GET share/${WRONG}`]: wrong(),
  "GET share/[link]": [
    { name: "what it was made for", link: 200, says: /Shown (published|for everyone|link)/g },
    other({ query: "pageId=[doc]" }),
    other({ name: "a private page through a link", query: `pageId=${hidden.doc}` }),
    other({ name: "a record through a link", query: "pageId=[db]&rowId=[row]" }),
  ],
  [`POST share/${WRONG}`]: wrong({ body: { action: "comment", pageId: "[doc]", rowId: null, name: "x", body: "x" }, link: 400 }),
  [`GET share/${WRONG}/board`]: wrong({ query: `pageId=${open.board}&client=${CLIENT}` }),
  "GET share/[link]/board": other({ query: `pageId=${open.board}&client=${CLIENT}` }),
  [`POST share/${WRONG}/board`]: wrong({ body: { action: "x" }, link: 400 }),
  [`GET share/${WRONG}/files/[file]`]: wrong(),
  "GET share/[link]/files/[file]": other(),
  [`POST share/${WRONG}/files`]: wrong({ body: form({ pageId: open.doc }) }),
  [`GET share/${WRONG}/files/[html]/html`]: wrong(),
  "GET share/[link]/files/[html]/html": other(),
  [`GET share/${WRONG}/files/[pdf]/ink`]: wrong(),
  "GET share/[link]/files/[pdf]/ink": other(),
  [`GET share/${WRONG}/files/[file]/office`]: wrong(),
  "GET share/[link]/files/[file]/office": other(),
  [`GET share/${WRONG}/files/[file]/office/image`]: wrong({ query: "name=a.png" }),
  [`GET share/${WRONG}/files/[file]/sheet`]: wrong(),
  "GET share/[link]/files/[file]/sheet": other(),
  [`GET share/${WRONG}/fonts/[file]`]: wrong(),
  [`GET share/${WRONG}/ink`]: wrong({ query: `page=${open.notebook}&block=${open.sheet}` }),
  "GET share/[link]/ink": other({ query: `page=${open.notebook}&block=${open.sheet}` }),
  [`GET share/${WRONG}/live`]: wrong({ query: `pageId=${open.doc}&client=${CLIENT}` }),
  "GET share/[link]/live": other({ query: `pageId=${open.doc}&client=${CLIENT}` }),
  [`GET share/${WRONG}/nextcloud/[file]`]: wrong(),
  [`POST share/${WRONG}/nextcloud`]: wrong({ body: { pageId: "[doc]", url: "https://cloud.example.test/s/x" } }),
  [`GET share/${WRONG}/notebook`]: wrong({ query: "pageId=[notebook]&surface=[sheet]" }),
  "GET share/[link]/notebook": other({ query: "pageId=[notebook]&surface=[sheet]" }),
  [`POST share/${WRONG}/notebook`]: wrong({ query: "pageId=[notebook]&surface=[sheet]", body: { base: 0, doc: {} } }),
  [`GET share/${WRONG}/search`]: wrong({ query: "q=document" }),
  "GET share/[link]/search": { link: 404, query: "q=document" },
  [`GET share/${WRONG}/share-image/[doc]`]: wrong(),
  [`POST share/${WRONG}/unlock`]: wrong({ counts: true, body: { password: "wrong password" } }),
  [`GET share/${WRONG}/plugins/[file]`]: wrong(),
  [`GET share/${WRONG}/folders/[folder]/zip`]: wrong(),
  "GET share/[link]/folders/[folder]/zip": other(),
  [`POST forms/${WRONG}`]: wrong({ body: {} }),
  // Drafts and suggestions are for people who are signed in.
  [`GET forms/${WRONG}`]: gate(EVERYONE, 404, NO_FORM),
  [`PUT forms/${WRONG}`]: gate(EVERYONE, 404, NO_FORM, { body: { values: {} } }),
  [`DELETE forms/${WRONG}`]: gate(EVERYONE, 404, NO_FORM),
  [`GET forms/${WRONG}/suggestions`]: gate(EVERYONE, 404, NO_FORM, { query: "field=who&q=ow" }),
  [`GET forms/${WRONG}/fonts/[file]`]: wrong(),
  [`GET forms/${WRONG}/challenge`]: wrong(),
  [`GET book/${WRONG}`]: wrong(),
  [`POST book/${WRONG}`]: wrong({ body: {} }),
  // One answer for a wrong, an ended and a full link.
  [`GET collect/${WRONG}/challenge`]: wrong({ link: 410 }),
  [`POST collect/${WRONG}/visit`]: wrong({ link: 410, body: { name: "x", email: "x@example.test" } }),
  [`PUT collect/${WRONG}/files/[file]`]: wrong({ link: 410, body: {} }),
  [`DELETE collect/${WRONG}/files/[file]`]: wrong({ link: 410 }),
  [`POST tickets/${WRONG}`]: wrong({ body: { body: "x" } }),
  "GET meet/invite": wrong({ query: `t=${WRONG}` }),
  "POST meet/guest/knock": wrong({ body: { t: WRONG, name: "x" } }),
  [`GET print/${WRONG}`]: wrong(),
  "GET public-templates/[template]/files/[file]": wrong(),
  [`GET calendar/${WRONG}.ics`]: wrong(),
  "GET emergency/deny": wrong({ link: 410, query: `token=${WRONG}` }),
  "POST emergency/deny": wrong({ link: 410, body: form({ token: WRONG }) }),
  "GET deadman/here": wrong({ link: 410, query: `token=${WRONG}` }),
  "POST deadman/here": wrong({ link: 410, body: form({ token: WRONG }) }),
  "GET domains/allowed": wrong({ query: "domain=pages.example.test" }),
  "GET domains/sitemap": wrong(),
  "GET domains/robots": wrong(),
  "POST mail/unsubscribe": wrong({ body: { token: WRONG } }),
  // Messages of other services, with the token of what they were set up for.
  [`POST git/${WRONG}`]: wrong({ body: {} }),
  [`POST issue-sync/hook/${WRONG}`]: wrong({ body: {} }),
  [`POST inbound-mail/${WRONG}`]: wrong({ body: {} }),
  [`POST chat/webhooks/${WRONG}`]: wrong({ link: 403, body: { content: "x" } }),
  "POST webhooks/slack/[doc]": wrong({ body: {} }),
  "POST webhooks/livekit": wrong({ body: {} }),
  [`POST workflow-hooks/${WRONG}`]: wrong({ body: {} }),
  // Other clients than the browser: a session is no key here.
  "POST mcp": wrong({ link: 401, body: { jsonrpc: "2.0", id: 1, method: "tools/list" } }),
  "GET mcp": wrong({ link: 405 }),
  "DELETE mcp": wrong({ link: 405 }),
  [`PUT mcp/upload/${WRONG}`]: wrong({ body: {} }),
  "GET wopi/files/[file]": wrong({ query: `access_token=${WRONG}` }),
  "POST wopi/files/[file]": wrong({ query: `access_token=${WRONG}`, body: {} }),
  "POST oauth/token": wrong({ link: 400, body: () => new URLSearchParams({ grant_type: "refresh_token", client_id: WRONG, refresh_token: WRONG }) }),
  "POST oauth/revoke": gate(EVERYONE, 200, "a token of nobody is given back all the same (RFC 7009); tried by tests/oauth.test.ts", { signedOut: true, body: () => new URLSearchParams({ client_id: WRONG, token: WRONG }) }),
  "POST oauth/register": gate(EVERYONE, 400, "any app may register, before anybody signs in; tried by tests/oauth.test.ts", { signedOut: true, body: {} }),
  "GET webdav": wrong(),
  "POST webdav": wrong({ body: {} }),
  "PUT webdav/file.txt": wrong({ body: {} }),
  "DELETE webdav/file.txt": wrong(),
  "GET scim/v2/Users": wrong({ link: 401 }),
  "POST scim/v2/Users": wrong({ link: 401, body: {} }),
  "PUT scim/v2/Users/[user:owner]": wrong({ link: 401, body: {} }),
  "PATCH scim/v2/Users/[user:owner]": wrong({ link: 401, body: {} }),
  "DELETE scim/v2/Users/[user:owner]": wrong({ link: 401 }),
  "GET display/state": wrong({ link: 401 }),
  "GET display/content/[doc]": wrong({ link: 401 }),
  "POST display/present/step": wrong({ link: 401, body: {} }),
  "DELETE display/state": wrong({ link: 401 }),
  "GET move/manifest": wrong({ once: true, link: 401 }),
  "GET move/database": wrong({ once: true, link: 401 }),
  "GET move/file/[file]": wrong({ once: true, link: 401 }),
  "GET move/env": wrong({ once: true, link: 401 }),
  "POST move/freeze": wrong({ once: true, link: 401, body: {} }),
  // The instance is set up: nobody restores over it from here.
  "GET setup/restore": wrong({ link: 403 }),
  "POST setup/restore": wrong({ link: 403, body: {} }),
  // What anybody may know, before signing in.
  "GET site-info": { link: 200 },
  "GET health": { link: 200 },
  "GET health/live": { link: 200 },
  "GET health/ready": { link: 200 },
  // Off until an administrator turns it on, with a token of its own.
  "GET metrics": wrong(),
  "GET server-errors": wrong(),
  "GET branding/instance/logo": wrong(),
  "POST report": wrong({ link: 400, body: {} }),
};
