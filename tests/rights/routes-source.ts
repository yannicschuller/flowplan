// The addresses of the API, read from the source: the patterns with a handler
// of their own (app/api/[...path]/route.ts) and the branches of the general
// handler, each with the conditions on `path` that lead to it. Which branch
// answers an address is asked by evaluating these conditions.
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { parse } from "@babel/parser";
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
type Node = { type: string; start: number; end: number } & Record<string, unknown>;
const source = read("[...path]/handler.ts");
const program = parse(source, { sourceType: "module", plugins: ["typescript"] }).program as unknown as { body: Node[] };
const isNode = (v: unknown): v is Node => !!v && typeof v === "object" && typeof (v as Node).type === "string";
// The nodes directly below one, in the order of the source, without names that
// only look like variables (a property after a dot).
const below = (node: Node) =>
  Object.entries(node)
    .filter(([key]) => !(key === "property" && node.type.endsWith("MemberExpression") && !node.computed) && !(key === "key" && !node.computed))
    .flatMap(([, v]) => [v].flat())
    .filter(isNode);
const textOf = (node: Node) => source.slice(node.start, node.end);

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
  if (node.type === "LogicalExpression" && node.operator === "&&") return [...pathConditions(node.left as Node), ...pathConditions(node.right as Node)];
  return onlyPath(node) ? [node] : [];
}
// Whether the statement answers the request itself, outside the branches in it.
function returns(node: Node): boolean {
  if (/Function/.test(node.type)) return false;
  if (node.type === "ReturnStatement") return !textOf(node).includes("handleUserGET(");
  if (node.type === "IfStatement" && pathConditions(node.test as Node).length) return false;
  return below(node).some(returns);
}
function branchesOf(name: string, method: string): Branch[] {
  const found: Branch[] = [];
  const walk = (node: Node, above: Node[]) => {
    if (node.type !== "IfStatement") return below(node).forEach((n) => walk(n, above));
    // "Everything but this is refused": the branch is what is left.
    const not = node.test as Node;
    const rest = not.type === "UnaryExpression" && not.operator === "!" && pathConditions(not.argument as Node).length > 0;
    const own = pathConditions(rest ? (not.argument as Node) : not);
    const all = [...above, ...own];
    // The branches inside first: they answer before the rest of this one.
    walk(node.consequent as Node, all);
    if (own.length && (rest || returns(node.consequent as Node))) {
      const text = all.map((c) => (c.type === "LogicalExpression" ? `(${textOf(c)})` : textOf(c))).join(" && ");
      const answers = new Function("path", `${stripTypeScriptTypes(`const answer = !!(${text});`)} return answer;`) as (path: string[]) => boolean;
      found.push({ method, label: `${method} ${text}`, certain: onlyPath(rest ? (not.argument as Node) : not), answers });
    }
    if (isNode(node.alternate)) walk(node.alternate, above);
  };
  const start = program.body.find((n) => n.type === "FunctionDeclaration" && (n.id as Node).name === name);
  if (!start) throw new Error(`${name} is not in the general handler any more: change tests/rights/routes-source.ts with it.`);
  walk(start.body as Node, []);
  return found;
}
export const branches = [...branchesOf("handleGET", "GET"), ...branchesOf("handleUserGET", "GET"), ...branchesOf("handlePOST", "POST"), ...branchesOf("handleDELETE", "DELETE")];

const table = apiRoutes(patterns.map(({ pattern }) => [pattern, {} as RouteModule]));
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
