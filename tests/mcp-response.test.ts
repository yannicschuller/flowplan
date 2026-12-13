import assert from "node:assert/strict";
import { test } from "node:test";
import { databaseQuery, documentFacts, mcpError, mcpJson, mcpResult, toolList, toolResult } from "./helpers/mcp-response";

const envelope = { jsonrpc: "2.0", id: 7 };
const content = [{ type: "text", text: "first" }, { type: "text", text: "second" }];
const success = { ...envelope, result: { content, extra: "preserved" } };
const refusal = { ...envelope, result: { isError: true, content: [{ type: "text", text: "denied" }] } };
const failure = { ...envelope, error: { code: -32602, message: "invalid parameters" } };
const invalidResult = { name: "TypeError", message: "Invalid MCP result" };
const invalidError = { name: "TypeError", message: "Invalid MCP error" };

test("MCP checks preserve the original result, refusal and RPC error", () => {
  assert.equal(mcpResult(success, 7, toolResult), success.result);
  assert.equal(mcpResult(refusal, 7, toolResult), refusal.result);
  assert.equal(mcpError(failure, 7), failure.error);
  assert.throws(() => mcpResult(failure, 7, toolResult), invalidResult);
  assert.throws(() => mcpError(refusal, 7), invalidError);
});

test("MCP checks reject missing, mixed and unrelated replies", () => {
  for (const reply of [null, envelope, { ...success, ...failure }, { ...success, jsonrpc: "1.0" }, { ...success, id: 8 }])
    assert.throws(() => mcpResult(reply, 7, toolResult), invalidResult);
  for (const reply of [null, envelope, { ...success, ...failure }, { ...failure, jsonrpc: "1.0" }, { ...failure, id: 8 },
    { ...envelope, error: { code: "private", message: "private" } }, { ...envelope, error: { code: -32602 } }])
    assert.throws(() => mcpError(reply, 7), invalidError);
});

test("invalid MCP content cannot count as success or an expected refusal", () => {
  for (const result of [
    {}, { content: [] }, { content, isError: "false" }, { content: [{ text: "private" }] },
    { content: [content[0], { type: "text", text: 1 }] }, { content: [{ type: "image", text: "private" }] },
    { isError: true, content: [{ type: "text", text: "" }] },
  ]) {
    const reply = { ...envelope, result };
    assert.throws(() => mcpResult(reply, 7, toolResult), invalidResult);
  }
});

test("tools/list validates every annotation and property enum", () => {
  const annotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
  const inputSchema = { type: "object", properties: { type: { enum: ["table"] } } };
  const tool = { name: "test", description: "Test", annotations, inputSchema };
  const result = { tools: [tool] };
  const reply = { ...envelope, result };
  assert.equal(mcpResult(reply, 7, toolList), result);
  for (const invalid of [
    { ...tool, annotations: { ...annotations, readOnlyHint: 0 } },
    { ...tool, inputSchema: { ...inputSchema, properties: { type: { enum: [1] } } } },
  ]) {
    const malformed = { ...envelope, result: { tools: [tool, invalid] } };
    assert.throws(() => mcpResult(malformed, 7, toolList), invalidResult);
  }
});

test("MCP JSON checks require success and validate the selected part without disclosing its contents", () => {
  const query = { fields: [{ name: "Title" }], records: [{ properties: { Title: "Original" } }], total: 1 };
  const parts = [JSON.stringify(query)];
  assert.deepEqual(mcpJson({ error: false, parts }, databaseQuery), query);
  const missing = { name: "TypeError", message: "Expected successful MCP content" };
  assert.throws(() => mcpJson({ error: true, parts }, databaseQuery), missing);
  assert.throws(() => mcpJson({ error: false, parts }, documentFacts, 1), missing);
  assert.throws(() => mcpJson({ error: false, parts: ["private"] }, databaseQuery), { name: "TypeError", message: "Invalid MCP JSON" });
  const facts = { revision: "abc", headings: [], tasks: [{ index: 0, key: "x", text: "private", done: "false" }] };
  assert.throws(() => mcpJson({ error: false, parts: ["markdown", JSON.stringify(facts)] }, documentFacts, 1), {
    name: "TypeError", message: "Invalid MCP payload",
  });
});
