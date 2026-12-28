// The addresses of the API, read from the source: the patterns with a handler
// of their own (app/api/[...path]/route.ts) and the branches of the general
// handler, each with the conditions on `path` that lead to it. Which branch
// answers an address is asked by evaluating these conditions.
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { compileFunction } from "node:vm";
import { parse } from "@babel/parser";
import type { Node } from "@babel/types";
import { z } from "zod";
import { apiRoutes, matchApiRoute, type RouteModule } from "../../modules/platform/api-routes";

const read = (file: string) => readFileSync(new URL(`../../app/api/${file}`, import.meta.url), "utf8");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

// "[param]/…" of the table, with the methods the handler exports.
export type Pattern = { pattern: string; methods: string[] };
export const patterns: Pattern[] = [...read("[...path]/route.ts").matchAll(/^\s+\["([^"]+)", \w+\],$/gm)].map(([, pattern]) => {
  const source = read(`${pattern}/handler.ts`);
  const exported = (m: string) => new RegExp(`^export (const|async function|function) ${m}\\b|^export (const )?\\{[^}]*\\b${m}\\b[^}]*\\}`, "m").test(source);
  return { pattern, methods: METHODS.filter(exported) };
});

// `certain`: nothing but the path is asked, so no branch below is reached.
type Branch = { method: string; label: string; certain: boolean; answers: (path: string[]) => boolean };
const source = read("[...path]/handler.ts");
const program = parse(source, { sourceType: "module", plugins: ["typescript"] }).program;
const typed = z.object({ type: z.string() });
const node = z.custom<Node>((v) => typed.safeParse(v).success);
// The nodes directly below one, in the order of the source, without names that
// only look like variables (a property after a dot).
const below = (parent: Node) =>
  Object.entries(parent)
    .filter(([key]) => !((key === "property" && parent.type.endsWith("MemberExpression") || key === "key") && !("computed" in parent && parent.computed)))
    .flatMap(([, v]) => [v].flat())
    .flatMap((v) => node.safeParse(v).data ?? []);
const textOf = (node: Node) => source.slice(node.start!, node.end!);

function onlyPath(node: Node): boolean {
  let only = true;
  let asked = false;
  const look = (n: Node) => {
    if (n.type === "Identifier" && n.name === "path") asked = true;
    else if (n.type === "Identifier" || n.type === "AwaitExpression") only = false;
    below(n).forEach(look);
  };
  look(node);
  return only && asked;
}
// The parts of `a && b && c` that ask nothing but `path`.
function pathConditions(node: Node): Node[] {
  if (node.type === "LogicalExpression" && node.operator === "&&") return [...pathConditions(node.left), ...pathConditions(node.right)];
  return onlyPath(node) ? [node] : [];
}
// Whether the statement answers the request itself, outside the branches in it.
function returns(node: Node): boolean {
  if (/Function/.test(node.type)) return false;
  if (node.type === "ReturnStatement") return !textOf(node).includes("handleUserGET(");
  if (node.type === "IfStatement" && pathConditions(node.test).length) return false;
  return below(node).some(returns);
}
function branchesOf(name: string, method: string): Branch[] {
  const found: Branch[] = [];
  const walk = (node: Node, above: Node[]) => {
    if (node.type !== "IfStatement") return below(node).forEach((n) => walk(n, above));
    // "Everything but this is refused": the branch is what is left.
    const not = node.test;
    const rest = not.type === "UnaryExpression" && not.operator === "!" && pathConditions(not.argument).length > 0 ? not.argument : null;
    const own = pathConditions(rest ?? not);
    const all = [...above, ...own];
    // The branches inside first: they answer before the rest of this one.
    walk(node.consequent, all);
    if (own.length && (rest || returns(node.consequent))) {
      const text = all.map((c) => (c.type === "LogicalExpression" ? `(${textOf(c)})` : textOf(c))).join(" && ");
      const asked = compileFunction(`${stripTypeScriptTypes(`const answer = !!(${text});`)} return answer;`, ["path"]);
      const answers = (path: string[]): boolean => asked(path);
      found.push({ method, label: `${method} ${text}`, certain: onlyPath(rest ?? not), answers });
    }
    if (node.alternate) walk(node.alternate, above);
  };
  const start = program.body.find((n) => n.type === "FunctionDeclaration" && n.id?.name === name);
  if (start?.type !== "FunctionDeclaration") throw new Error(`${name} is not in the general handler any more: change tests/rights/routes-source.ts with it.`);
  walk(node.parse(start.body), []);
  return found;
}
export const branches = [...branchesOf("handleGET", "GET"), ...branchesOf("handleUserGET", "GET"), ...branchesOf("handlePOST", "POST"), ...branchesOf("handleDELETE", "DELETE")];

const unasked: RouteModule = {};
const table = apiRoutes(patterns.map(({ pattern }) => [pattern, unasked]));
// The pattern that answers "GET pages/x/preview", or the branches that do: the
// first one that asks nothing but the path, and those before it that match too
// but ask more (a page that is gone, a kind of page).
export function answeredBy(key: string): string[] {
  const [method, address] = key.split(" ");
  const path = address.split("/");
  const own = matchApiRoute(table, path);
  if (own) return [`${method} ${own.route.pattern}`];
  const matching = branches.filter((b) => b.method === method && b.answers(path));
  const certain = matching.findIndex((b) => b.certain);
  return matching.slice(0, certain < 0 ? undefined : certain + 1).map((b) => b.label);
}
