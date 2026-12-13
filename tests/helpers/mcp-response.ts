import { z } from "zod";
import type { handleMcpMessage } from "../../modules/mcp/mcp";
import type { Identity } from "../../modules/shared/types";

export type McpArguments = Record<string, z.JSONType>;

type McpReply = Awaited<ReturnType<typeof handleMcpMessage>>;
const failure = z.object({ code: z.int(), message: z.string().min(1) });
export const toolResult = z.object({
  content: z.array(z.object({ type: z.literal("text"), text: z.string() })).min(1),
  isError: z.boolean().optional(),
}).refine((result) => !result.isError || result.content[0]?.text.length > 0);
export const toolList = z.object({
  tools: z.array(z.object({
    name: z.string().min(1),
    description: z.string(),
    annotations: z.object({ readOnlyHint: z.boolean(), destructiveHint: z.boolean(), openWorldHint: z.boolean() }),
    inputSchema: z.object({
      type: z.literal("object"),
      properties: z.record(z.string(), z.object({ enum: z.array(z.string()).optional() })),
    }),
  })),
});

function hasResult<S extends z.ZodObject>(reply: McpReply, schema: S): reply is NonNullable<McpReply> & { result: z.input<S> } {
  return !!reply && "result" in reply && !("error" in reply) && schema.safeParse(reply.result).success;
}

export function mcpResult<S extends z.ZodObject>(reply: McpReply, id: number, schema: S) {
  if (reply?.jsonrpc !== "2.0" || reply.id !== id || !hasResult(reply, schema)) throw new TypeError("Invalid MCP result");
  return reply.result;
}

function hasError(reply: McpReply): reply is NonNullable<McpReply> & { error: z.input<typeof failure> } {
  return !!reply && "error" in reply && !("result" in reply) && failure.safeParse(reply.error).success;
}

export function mcpError(reply: McpReply, id: number) {
  if (reply?.jsonrpc !== "2.0" || reply.id !== id || !hasError(reply)) throw new TypeError("Invalid MCP error");
  return reply.error;
}

export function mcpClient(handle: typeof handleMcpMessage) {
  let seq = 0;
  async function rpc<S extends z.ZodObject>(user: Identity, method: string, schema: S, params: McpArguments = {}) {
    const id = ++seq;
    return mcpResult(await handle(user, { jsonrpc: "2.0", id, method, params }), id, schema);
  }
  async function rpcError(user: Identity, method: string, params: McpArguments = {}) {
    const id = ++seq;
    return mcpError(await handle(user, { jsonrpc: "2.0", id, method, params }), id);
  }
  async function call(user: Identity, name: string, args: McpArguments = {}) {
    const result = await rpc(user, "tools/call", toolResult, { name, arguments: args });
    const parts = result.content.map((part) => part.text);
    return { result, error: result.isError === true, text: parts[0], parts };
  }
  const list = async (user: Identity) => (await rpc(user, "tools/list", toolList)).tools;
  return { rpc, rpcError, call, list };
}

function isPayload<S extends z.ZodObject>(value: z.JSONType, schema: S): value is z.JSONType & z.input<S> {
  return schema.safeParse(value).success;
}

export function mcpJson<S extends z.ZodObject>(answer: { error: boolean; parts: string[] }, schema: S, index = 0): z.input<S> {
  if (answer.error || !answer.parts[index]) throw new TypeError("Expected successful MCP content");
  let value: z.JSONType;
  try {
    value = JSON.parse(answer.parts[index]);
  } catch {
    throw new TypeError("Invalid MCP JSON");
  }
  if (!isPayload(value, schema)) throw new TypeError("Invalid MCP payload");
  return value;
}

export const documentFacts = z.object({
  revision: z.string(),
  headings: z.array(z.object({ level: z.number(), text: z.string() })),
  tasks: z.array(z.object({
    index: z.number(), key: z.string(), text: z.string(), done: z.boolean(),
    due: z.string().optional(), assignees: z.array(z.string()).optional(),
  })),
});

export const databaseQuery = z.object({
  fields: z.array(z.object({ name: z.string() })).min(1),
  records: z.array(z.object({ properties: z.record(z.string(), z.json()) })),
});
