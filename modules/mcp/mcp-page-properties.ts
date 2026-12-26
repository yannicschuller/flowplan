// Tags and properties of pages through MCP (#1749): the tool
// set_page_properties and the frontmatter of create_page and update_page
// (modules/mcp/mcp.ts). Both send the command the property bar of a page sends
// ("page.properties"), so the same checks apply. Properties are never
// created here: the answer names the ones there are, so an assistant does
// not fill a workspace with near duplicates. New tags are created where the
// person may create tags, as in the app.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { frontmatterAliases } from "@/modules/shared/aliases";
import { HttpError } from "@/modules/platform/http-error";
import { registeredCommandRunner, type CommandRunner } from "@/modules/platform/command-runner";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { orm } from "@/modules/platform/orm";
import { changeablePage } from "./mcp-page-access";
import { splitFrontmatter, toFrontmatter, type Frontmatter } from "@/modules/shared/frontmatter";
import { englishMessage } from "@/modules/i18n/i18n-errors";
import { cleanTagName, isComputedProperty, type PagePropertyDef } from "@/modules/shared/page-properties";
import { foldName } from "@/modules/shared/fold-name";
import { canCreateTags, contextProperties, contextTags, frontmatterMeta, memberByName, metaFrontmatter, pageTagNames, parsePropertyValue } from "@/modules/documents/page-properties-server";
import type { Identity, Page } from "@/modules/shared/types";

type Place = Pick<Page, "id" | "workspace_id" | "space_id" | "title">;

// The properties a page can have, as an assistant names them.
const available = (defs: PagePropertyDef[]) =>
  defs.map((d) => ({
    name: d.name,
    type: d.type,
    ...(!!d.options.length && { options: d.options }),
    ...(isComputedProperty(d.type) && { automatic: true }),
  }));
const nameList = (defs: PagePropertyDef[]) => {
  const names = defs.filter((d) => !isComputedProperty(d.type)).map((d) => `${d.name} (${d.type})`);
  return names.length ? names.join(", ") : "(none)";
};
// Why a value was refused, with the options where there are some.
const reason = (def: PagePropertyDef, message: string) =>
  `${englishMessage(message)}${def.options.length ? ` Options: ${def.options.join(", ")}.` : ""}`;

const members = async (workspaceId: string) =>
  await orm
    .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email })
    .from(usersTable)
    .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
    .where(eq(membersTable.workspace_id, workspaceId));

async function pageMetaAnswer(page: Place) {
  const people = new Map((await members(page.workspace_id)).map((m) => [m.id, m.name]));
  const { tags: _tags, ...properties } = await metaFrontmatter(page.id, (id) => people.get(id));
  return { tags: await pageTagNames(page.id), properties };
}

// ---- set_page_properties ----

const tagNames = z.array(z.string().trim().min(1).max(200)).max(50);
export const pagePropertiesInput = {
  tags: tagNames.optional().describe("The page's tags by name: replaces all it has; [] removes them"),
  addTags: tagNames.optional().describe("Tags to add; the others stay"),
  removeTags: tagNames.optional().describe("Tags to take off the page; the others stay"),
  properties: z
    .record(z.string().max(200), z.unknown())
    .optional()
    .describe("Values by property name: text, number, true/false, YYYY-MM-DD, an option's name, a list of options, a person by e-mail or name; null clears it. Properties not named stay as they are"),
};
type PropertiesInput = z.infer<z.ZodObject<typeof pagePropertiesInput>>;
type PropertyValues = NonNullable<PropertiesInput["properties"]>;

export async function setPageProperties(
  user: Identity,
  args: { pageId: string } & PropertiesInput,
) {
  const page = await changeablePage(user, args.pageId);
  const defs = await contextProperties(page.workspace_id, page.space_id);
  if (!args.tags && !args.addTags && !args.removeTags && !args.properties)
    throw new HttpError(400, `Nothing to change: pass tags, addTags, removeTags or properties. Properties of this page: ${nameList(defs)}.`);
  const values: PropertyValues = {};
  for (const [key, raw] of Object.entries(args.properties ?? {})) {
    const def = defs.find((d) => d.id === key) ?? defs.find((d) => foldName(d.name) === foldName(key));
    if (!def)
      throw new HttpError(400, `Unknown property: ${key}. Nothing was changed. Properties of this page: ${nameList(defs)}. New properties are created in K-Note.`);
    let value = raw;
    const person = def.type === "person" ? z.string().safeParse(raw).data : undefined;
    if (person) {
      const wanted = person.trim().toLocaleLowerCase();
      const found = (await members(page.workspace_id)).filter(
        (m) => m.id === person || m.email.toLocaleLowerCase() === wanted || m.name.toLocaleLowerCase() === wanted,
      );
      if (found.length !== 1) throw new HttpError(400, `${def.name}: ${found.length ? "several members have this name, use the e-mail address" : "no member with this name or e-mail address"}. Nothing was changed.`);
      value = found[0].id;
    }
    try {
      await parsePropertyValue(def, value, page.workspace_id);
    } catch (e) {
      if (e instanceof HttpError) throw new HttpError(e.status, `${reason(def, e.message)} Nothing was changed.`);
      throw e;
    }
    values[def.id] = value ?? null;
  }
  await registeredCommandRunner()(user, {
    action: "page.properties",
    pageId: page.id,
    ...(!!args.tags && { tags: args.tags }),
    ...(!!args.addTags && { addTags: args.addTags }),
    ...(!!args.removeTags && { removeTags: args.removeTags }),
    ...(!!args.properties && { values }),
  });
  return { ok: true, pageId: page.id, ...(await pageMetaAnswer(page)), availableProperties: available(defs) };
}

// ---- Frontmatter of a whole text (create_page, update_page) ----

export type FrontmatterPlan = { body: string; tags?: string[]; aliases?: string[]; values: PropertyValues; notes: string[] };

// What a text's frontmatter sets on the page. What cannot be set stays at
// the top of the text as a readable YAML block, as the Markdown import
// leaves it, and is named in the answer's warning: nothing gets lost.
export async function frontmatterPlan(user: Identity, page: Place, markdown: string): Promise<FrontmatterPlan> {
  const { data, body } = splitFrontmatter(markdown);
  const plan: FrontmatterPlan = { body: markdown, values: {}, notes: [] };
  const keys = Object.keys(data);
  if (!keys.length) return plan;
  const defs = await contextProperties(page.workspace_id, page.space_id);
  const people = await memberByName(page.workspace_id);
  const left: Frontmatter = {};
  const unknown: string[] = [];
  for (const [key, raw] of Object.entries(data)) {
    const folded = foldName(key);
    if (folded === "tags" || folded === "tag") {
      const { meta } = await frontmatterMeta({ [key]: raw }, page.workspace_id, people, { spaceId: page.space_id });
      plan.tags = [...(plan.tags ?? []), ...(meta.tags ?? []).map((t) => t.name)];
      continue;
    }
    if (folded === "aliases" || folded === "alias") {
      plan.aliases = frontmatterAliases(data);
      continue;
    }
    // read_page's own facts about the page, and its title once more.
    if (folded === "flowplan" || (folded === "title" && String(raw).trim() === page.title)) continue;
    // "Name (id)" as read_page writes a name that clashes with a key.
    const name = key.replace(/ \([0-9a-f-]{36}\)$/i, "");
    const def = defs.find((d) => foldName(d.name) === foldName(name));
    if (!def) {
      left[key] = raw;
      unknown.push(key);
      continue;
    }
    if (isComputedProperty(def.type)) continue;
    if (raw === null) {
      plan.values[def.id] = null;
      continue;
    }
    const { meta } = await frontmatterMeta({ [key]: raw }, page.workspace_id, people, { spaceId: page.space_id, ownNames: true });
    const value = meta.properties?.[0]?.value;
    try {
      if (value === undefined) throw new HttpError(400, `${def.name}: ${def.type === "person" ? "no member with this name" : "invalid value"}.`);
      await parsePropertyValue(def, value, page.workspace_id);
      plan.values[def.id] = value;
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      left[key] = raw;
      plan.notes.push(reason(def, e.message));
    }
  }
  if (plan.tags?.length && !(await canCreateTags(user, page.workspace_id, page.space_id))) {
    const known = new Set((await contextTags(page.workspace_id, page.space_id)).map((t) => foldName(t.name)));
    const missing = plan.tags.filter((name) => !known.has(foldName(cleanTagName(name))));
    if (missing.length) {
      plan.tags = plan.tags.filter((name) => !missing.includes(name));
      left.tags = missing;
      plan.notes.push(`These tags do not exist and you may not create tags here: ${missing.join(", ")}.`);
    }
  }
  if (unknown.length)
    plan.notes.unshift(`Unknown properties: ${unknown.join(", ")}. They were not created. Properties of this page: ${nameList(defs)}.`);
  const rest = Object.keys(left).length;
  if (!rest) plan.body = body.replace(/^(?:[ \t]*\r?\n)+/, "");
  else {
    // Nothing taken: the block as it was written, comments and all.
    const block = rest === keys.length && !plan.tags ? markdown.replace(/^\uFEFF/, "").slice(0, markdown.replace(/^\uFEFF/, "").length - body.length) : toFrontmatter(left);
    const yaml = block.trimEnd().split(/\r?\n/).slice(1, -1).join("\n");
    const fence = "`".repeat(Math.max(3, ...[...yaml.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    plan.body = `${fence}yaml\n${yaml}\n${fence}\n\n${body}`;
  }
  return plan;
}
// Sets it, after the text is written. Returns the warning, if any.
export async function applyFrontmatter(user: Identity, page: Place, plan: FrontmatterPlan): Promise<string | undefined> {
  const notes = [...plan.notes];
  const send = async (what: string, input: Parameters<CommandRunner>[1]) => {
    try {
      await registeredCommandRunner()(user, { pageId: page.id, ...input });
    } catch (e) {
      // The text is written already: say what is missing instead of failing.
      if (!(e instanceof HttpError)) throw e;
      notes.push(`The ${what} of the frontmatter could not be set: ${englishMessage(e.message)}`);
    }
  };
  if (plan.tags) await send("tags", { action: "page.properties", tags: plan.tags });
  if (Object.keys(plan.values).length) await send("properties", { action: "page.properties", values: plan.values });
  if (plan.aliases) await send("aliases", { action: "page.aliases", aliases: plan.aliases });
  return notes.length ? `${notes.join(" ")} What could not be set stands as a YAML block at the top of the text; use set_page_properties to set it.` : undefined;
}
