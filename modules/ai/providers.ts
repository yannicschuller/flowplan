// The four provider formats behind one interface:
//   streamChat(config, input)  → AsyncIterable<string>  text as it arrives
//   complete(config, input)    → Promise<string>        the same, collected
//   embed(config, texts)       → number[][] | null      null: not supported/configured
//   listModels(config)         → string[]
//   testConnection(config)     → { models, reply, ms }
//   pullModel(config, model)   → progress of an Ollama download
// Configs come only from resolveAi (modules/ai/resolve.ts) or, for the
// administration's tests, from the stored settings. Errors are AiError
// (HttpError) with a German message that never contains the key.
import { errorMessage } from "@/modules/platform/error-message";
import { z } from "zod";
import { AI_DEFAULTS, reasoningEffortValue, type AiProviderKind } from "@/modules/shared/features";
import { redactSecrets } from "@/modules/platform/redact";
import { estimateTokens, noteAiCall } from "@/modules/platform/metrics";
import { AI_MESSAGES, AiError, aiFetch, lines, sseEvents, type AiResponse } from "./transport";

export type AiConfig = {
  kind: AiProviderKind;
  baseUrl: string;
  model: string;
  embeddingModel?: string;
  // OpenAI-compatible only (#1048): sent as `reasoning_effort` when set.
  reasoningEffort?: string;
  apiKey?: string;
  // Set by an administrator (may reach private addresses, may use http).
  trusted: boolean;
};
// Pictures go with a user message to models that understand images
// (handwriting recognition, modules/ai/handwriting.ts); the shapes are in modules/shared/ai-run-types.ts.
import type { ChatMessage } from "@/modules/shared/ai-run-types";
export type { ChatImage, ChatMessage } from "@/modules/shared/ai-run-types";
export type ChatInput = {
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  // Filled with the tokens the provider reports (where it does) – for the
  // usage statistics (modules/platform/metrics.ts).
  usage?: TokenUsage;
};
export type TokenUsage = { input?: number; output?: number };

// Upper bounds for what comes back.
export const MAX_OUTPUT_CHARS = 200_000;
const MAX_STREAM_BYTES = 20_000_000;
const MAX_EMBED_TEXTS = 256;
const MAX_EMBED_CHARS = 32_000;

const base = (config: AiConfig) => (config.baseUrl || AI_DEFAULTS[config.kind].baseUrl).trim().replace(/\/+$/, "");
const geminiModel = (model: string) => encodeURIComponent(model.replace(/^models\//, ""));

type ProviderHeaders = {
  "x-api-key"?: string;
  "anthropic-version"?: string;
  "x-goog-api-key"?: string;
  authorization?: string;
};
function headers(config: AiConfig): ProviderHeaders {
  const key = config.apiKey?.trim();
  if (config.kind === "anthropic") return { ...(!!key && { "x-api-key": key }), "anthropic-version": "2023-06-01" };
  if (config.kind === "gemini") return key ? { "x-goog-api-key": key } : {};
  return key ? { authorization: `Bearer ${key}` } : {};
}

type ProviderValue = z.JSONType | undefined;
const isText = (value: ProviderValue): value is string => z.util.getParsedType(value) === "string";
const isNumber = (value: ProviderValue): value is number => z.util.getParsedType(value) === "number";
const fields = (value: ProviderValue): Record<string, z.JSONType> => z.util.isObject(value) ? value : {};
const first = (value: ProviderValue) => fields(Array.isArray(value) ? value[0] : fields(value)[0]);
function providerMessage(error: ProviderValue) {
  const message = isText(error) ? error : fields(error).message;
  return isText(message) ? message : "";
}

// A failed response as a message without secrets.
async function failure(config: AiConfig, response: AiResponse): Promise<never> {
  let detail = "";
  try {
    const text = await response.text(64_000);
    try {
      const data = fields(JSON.parse(text));
      detail = providerMessage(data.error ?? data.message ?? data.detail);
    } catch {
      detail = /<html/i.test(text) ? "" : text;
    }
  } catch {}
  detail = redactSecrets(detail, [config.apiKey]).replace(/\s+/g, " ").trim().slice(0, 300);
  const status = response.status;
  if (status === 401 || status === 403)
    throw new AiError(502, "Der KI-Anbieter lehnt den Zugang ab – API-Schlüssel fehlt oder ist ungültig.", base(config));
  if (status === 429) throw new AiError(429, "Der KI-Anbieter meldet zu viele Anfragen. Bitte später erneut versuchen.");
  if (detail) throw new AiError(502, `Der KI-Anbieter meldet: ${detail}`, base(config));
  if (status === 404) throw new AiError(502, "Modell oder Adresse beim KI-Anbieter nicht gefunden.", base(config));
  throw new AiError(502, `Der KI-Anbieter meldet einen Fehler (HTTP ${status}).`, base(config));
}
function streamError(config: AiConfig, error: ProviderValue): never {
  const message = providerMessage(error);
  const clean = redactSecrets(message, [config.apiKey]).replace(/\s+/g, " ").trim().slice(0, 300);
  throw new AiError(502, clean ? `Der KI-Anbieter meldet: ${clean}` : AI_MESSAGES.garbled, base(config));
}
const parse = (config: AiConfig, text: string): z.JSONType => {
  try {
    return JSON.parse(text);
  } catch {
    throw new AiError(502, AI_MESSAGES.garbled, base(config));
  }
};

// Claude models that think on every request (adaptive thinking by default).
const THINKING_CLAUDE = /^claude-(opus-5|sonnet-5-5|haiku-5|fable|mythos)/;

function chatRequest(config: AiConfig, input: ChatInput) {
  const maxTokens = Math.max(1, Math.min(16_384, Math.round(input.maxTokens ?? 1024)));
  const temperature = input.temperature === undefined ? undefined : Math.max(0, Math.min(config.kind === "anthropic" ? 1 : 2, input.temperature));
  const messages = input.messages.map((m) => ({ role: m.role, content: m.content }));
  const pictures = (m: ChatMessage) => (m.role === "user" && m.images?.length ? m.images : null);
  switch (config.kind) {
    case "ollama": {
      const withImages = input.messages.map((m, i) => {
        const images = pictures(m);
        return images ? { ...messages[i], images: images.map((img) => img.data) } : messages[i];
      });
      return {
        url: `${base(config)}/api/chat`,
        body: {
          model: config.model,
          stream: true,
          messages: input.system ? [{ role: "system", content: input.system }, ...withImages] : withImages,
          options: { num_predict: maxTokens, ...(temperature !== undefined && { temperature }) },
        },
      };
    }
    case "openai": {
      const withImages = input.messages.map((m, i) => {
        const images = pictures(m);
        if (!images) return messages[i];
        return {
          role: m.role,
          content: [{ type: "text", text: m.content }, ...images.map((img) => ({ type: "image_url", image_url: { url: `data:${img.mime};base64,${img.data}` } }))],
        };
      });
      // api.openai.com wants max_completion_tokens; compatible servers max_tokens.
      const official = /^https:\/\/([^/]+\.)?openai\.com(\/|$)/i.test(base(config));
      // Only when the administration (or the person, for their own
      // provider) set one: otherwise the request stays as it was (#1048).
      const effort = reasoningEffortValue(config.reasoningEffort);
      return {
        url: `${base(config)}/chat/completions`,
        body: {
          model: config.model,
          stream: true,
          messages: input.system ? [{ role: "system", content: input.system }, ...withImages] : withImages,
          ...(official ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
          ...(temperature !== undefined && { temperature }),
          ...(!!effort && { reasoning_effort: effort }),
        },
      };
    }
    case "anthropic": {
      const withImages = input.messages.map((m, i) => {
        const images = pictures(m);
        if (!images) return messages[i];
        return {
          role: m.role,
          content: [...images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mime, data: img.data } })), { type: "text", text: m.content }],
        };
      });
      return {
        url: `${base(config)}/v1/messages`,
        body: {
          model: config.model,
          stream: true,
          // Models that always think count their thinking in max_tokens:
          // room for it, so the answer is not cut off (only what is
          // written is billed).
          max_tokens: THINKING_CLAUDE.test(config.model) ? maxTokens + 16_000 : maxTokens,
          ...(!!input.system && { system: input.system }),
          messages: withImages,
          // Current Claude models refuse sampling settings (HTTP 400), and
          // the API drops them for every model: never sent.
        },
      };
    }
    case "gemini":
      return {
        url: `${base(config)}/v1beta/models/${geminiModel(config.model)}:streamGenerateContent?alt=sse`,
        body: {
          contents: input.messages.map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [...(pictures(m) || []).map((img) => ({ inline_data: { mime_type: img.mime, data: img.data } })), { text: m.content }],
          })),
          ...(!!input.system && { systemInstruction: { parts: [{ text: input.system }] } }),
          generationConfig: { maxOutputTokens: maxTokens, ...(temperature !== undefined && { temperature }) },
        },
      };
  }
}

const tokens = (n: ProviderValue) => (isNumber(n) && Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined);

function ollamaEvent(config: AiConfig, line: string) {
  const event = parse(config, line);
  if (event === null) throw new TypeError("Cannot read properties of null (reading 'error')");
  return fields(event);
}

// The text pieces of one provider's stream; the token counts it reports go
// into `usage`.
async function* pieces(config: AiConfig, body: AsyncIterable<Buffer>, usage: TokenUsage = {}): AsyncGenerator<string> {
  if (config.kind === "ollama") {
    for await (const line of lines(body, MAX_STREAM_BYTES)) {
      if (!line.trim()) continue;
      const data = ollamaEvent(config, line);
      if (data.error) streamError(config, data.error);
      const content = fields(data.message).content;
      if (isText(content)) yield content;
      if (data.done) {
        usage.input = tokens(data.prompt_eval_count) ?? usage.input;
        usage.output = tokens(data.eval_count) ?? usage.output;
        return;
      }
    }
    return;
  }
  for await (const { event, data: raw } of sseEvents(body, MAX_STREAM_BYTES)) {
    if (raw === "[DONE]") return;
    const payload = parse(config, raw);
    const data = fields(payload);
    if (data.error || event === "error") streamError(config, data.error ?? payload);
    if (config.kind === "openai") {
      const text = fields(first(data.choices).delta).content;
      if (isText(text)) yield text;
      if (data.usage) {
        const reported = fields(data.usage);
        usage.input = tokens(reported.prompt_tokens) ?? usage.input;
        usage.output = tokens(reported.completion_tokens) ?? usage.output;
      }
    } else if (config.kind === "anthropic") {
      const delta = fields(data.delta);
      if (data.type === "content_block_delta" && delta.type === "text_delta" && isText(delta.text)) yield delta.text;
      if (data.type === "message_start") usage.input = tokens(fields(fields(data.message).usage).input_tokens) ?? usage.input;
      if (data.type === "message_delta") usage.output = tokens(fields(data.usage).output_tokens) ?? usage.output;
      if (data.type === "message_stop") return;
    } else {
      const parts = fields(first(data.candidates).content).parts || [];
      if (!Array.isArray(parts) && !isText(parts)) {
        const kind = z.util.getParsedType(parts);
        const description = kind === "object" ? kind : `${kind} ${String(parts)}`;
        throw new TypeError(`${description} is not iterable (cannot read property Symbol(Symbol.iterator))`);
      }
      for (const item of parts) {
        const part = fields(item);
        if (isText(part.text) && !part.thought) yield part.text;
      }
      if (data.usageMetadata) {
        const reported = fields(data.usageMetadata);
        usage.input = tokens(reported.promptTokenCount) ?? usage.input;
        usage.output = tokens(reported.candidatesTokenCount) ?? usage.output;
      }
    }
  }
}

// Models that accept only their default temperature (OpenAI's reasoning
// models such as o3 or GPT-5/6 answer HTTP 400 "Unsupported value:
// 'temperature' …"). Known names never get one; any other model that
// refuses it is remembered per address and model, and the request is
// sent once more without it.
const FIXED_TEMPERATURE = /^(o\d|gpt-(5|6|7|8|9))/i;
const noTemperature = new Set<string>();
const temperatureKey = (config: AiConfig) => `${base(config)}\n${config.model}`;
export const sendsTemperature = (config: AiConfig) =>
  !(config.kind === "openai" && (FIXED_TEMPERATURE.test(config.model.replace(/^.*\//, "")) || noTemperature.has(temperatureKey(config))));
const refusesTemperature = (text: string) => /temperature/i.test(text) && /unsupported|not support|only the default|does not support|invalid/i.test(text);

export async function* streamChat(config: AiConfig, input: ChatInput): AsyncGenerator<string> {
  if (!config.model?.trim()) throw new AiError(400, "Für den KI-Anbieter ist kein Modell eingetragen.");
  const send = (chat: ChatInput) => {
    const { url, body } = chatRequest(config, chat);
    return aiFetch(url, {
      method: "POST",
      headers: { ...headers(config), accept: config.kind === "ollama" ? "application/x-ndjson" : "text/event-stream" },
      body: JSON.stringify(body),
      signal: input.signal,
      trusted: config.trusted,
      // A local model may first have to be loaded.
      headersTimeout: config.kind === "ollama" ? 300_000 : 120_000,
      idleTimeout: 120_000,
    });
  };
  const withTemperature = input.temperature !== undefined && sendsTemperature(config);
  let response = await send(withTemperature ? input : { ...input, temperature: undefined });
  if (withTemperature && config.kind === "openai" && response.status === 400) {
    const text = await response.text(64_000).catch(() => "");
    if (!refusesTemperature(text)) await failure(config, { ...response, text: async () => text });
    noTemperature.add(temperatureKey(config));
    response = await send({ ...input, temperature: undefined });
  }
  if (response.status < 200 || response.status >= 300) await failure(config, response);
  let size = 0;
  for await (const piece of pieces(config, response.body, input.usage)) {
    if (input.signal?.aborted) throw new AiError(499, AI_MESSAGES.aborted);
    if (!piece) continue;
    size += piece.length;
    if (size > MAX_OUTPUT_CHARS) throw new AiError(502, AI_MESSAGES.tooLarge);
    yield piece;
  }
}

export async function complete(config: AiConfig, input: ChatInput): Promise<string> {
  let text = "";
  for await (const piece of streamChat(config, input)) text += piece;
  return text;
}

async function getJson(config: AiConfig, url: string, signal?: AbortSignal) {
  const response = await aiFetch(url, { method: "GET", headers: headers(config), trusted: config.trusted, signal, headersTimeout: 30_000, idleTimeout: 30_000 });
  if (response.status < 200 || response.status >= 300) await failure(config, response);
  return fields(parse(config, await response.text(5_000_000)));
}
type EmbeddingRequest = { model: string; input: string[] } | { requests: { model: string; content: { parts: { text: string }[] } }[] };
async function postJson(config: AiConfig, url: string, body: EmbeddingRequest, signal?: AbortSignal) {
  const response = await aiFetch(url, { method: "POST", headers: headers(config), body: JSON.stringify(body), trusted: config.trusted, signal, headersTimeout: 120_000, idleTimeout: 120_000 });
  if (response.status < 200 || response.status >= 300) await failure(config, response);
  return fields(parse(config, await response.text(MAX_STREAM_BYTES)));
}

// Vectors for texts, or null when the provider has none (Anthropic) or no
// embedding model is set.
export async function embed(config: AiConfig, texts: string[], signal?: AbortSignal): Promise<number[][] | null> {
  const model = config.embeddingModel?.trim();
  if (!model || config.kind === "anthropic") return null;
  if (texts.length > MAX_EMBED_TEXTS) throw new AiError(413, "Zu viele Texte auf einmal.");
  const input = texts.map((t) => t.slice(0, MAX_EMBED_CHARS));
  if (!input.length) return [];
  // The instance's provider: the search index counts towards the
  // instance's AI quota (#382) and stops once it is used up.
  const tokens = estimateTokens(input.reduce((sum, t) => sum + t.length, 0));
  const quota = config.trusted ? await (await import("./quota")).requireInstanceQuota({ model, tokensIn: tokens }) : null;
  try {
    let vectors: ProviderValue;
    if (config.kind === "ollama") vectors = (await postJson(config, `${base(config)}/api/embed`, { model, input }, signal))?.embeddings;
    else if (config.kind === "openai") {
      const data = (await postJson(config, `${base(config)}/embeddings`, { model, input }, signal))?.data;
      vectors = Array.isArray(data) ? data.map(fields).sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0)).map((d) => d.embedding) : null;
    } else {
      const name = model.replace(/^models\//, "");
      const data = await postJson(
        config,
        `${base(config)}/v1beta/models/${geminiModel(name)}:batchEmbedContents`,
        { requests: input.map((text) => ({ model: `models/${name}`, content: { parts: [{ text }] } })) },
        signal,
      );
      vectors = Array.isArray(data?.embeddings) ? data.embeddings.map((e) => fields(e).values) : null;
    }
    if (!Array.isArray(vectors) || vectors.length !== input.length || !vectors.every((v): v is number[] => Array.isArray(v) && v.every(isNumber)))
      throw new AiError(502, AI_MESSAGES.garbled);
    noteAiCall({ feature: "embeddings", tokensIn: tokens, tokensOut: 0, answered: true, model, source: config.trusted ? "instance" : "user" });
    if (config.trusted) await (await import("./quota")).recordQuotaUsage({ kind: "system", model, tokensIn: tokens, tokensOut: 0 });
    return vectors;
  } finally {
    quota?.();
  }
}

export async function listModels(config: AiConfig, signal?: AbortSignal): Promise<string[]> {
  const endpoint = {
    ollama: "/api/tags",
    openai: "/models",
    anthropic: "/v1/models?limit=100",
    gemini: "/v1beta/models?pageSize=200",
  }[config.kind];
  const data = await getJson(config, base(config) + endpoint, signal);
  const byName = config.kind === "ollama" || config.kind === "gemini";
  const models = (byName ? data.models : data.data) || [];
  if (!Array.isArray(models)) throw new TypeError("((intermediate value) || []).map is not a function");
  const names = models.map((entry) => {
    const model = fields(entry);
    const name = byName ? model.name : model.id;
    return config.kind === "gemini" && isText(name) ? name.replace(/^models\//, "") : name;
  });
  return [...new Set(names.filter((n): n is string => isText(n) && n.length > 0 && n.length < 200))].sort().slice(0, 500);
}

// Lists the models and, with a model set, asks for a word – so address,
// key and model are all checked.
export async function testConnection(config: AiConfig, signal?: AbortSignal) {
  const started = Date.now();
  let models: string[] = [];
  let listError = "";
  try {
    models = await listModels(config, signal);
  } catch (error) {
    // Some OpenAI-compatible servers have no model list; the reply decides.
    listError = errorMessage(error) || AI_MESSAGES.unreachable;
    if (!config.model || z.object({ status: z.literal(429) }).safeParse(error).success || /Zugang ab/.test(listError)) throw error;
  }
  let reply = "";
  if (config.model) reply = (await complete(config, { messages: [{ role: "user", content: "Reply with the single word: OK" }], maxTokens: 16, signal })).trim().slice(0, 100);
  return { ok: true as const, models, reply, ms: Date.now() - started, modelListed: !models.length || models.includes(config.model), listError };
}

// Ollama only: downloads a model, reporting progress.
export async function* pullModel(config: AiConfig, model: string, signal?: AbortSignal): AsyncGenerator<{ status: string; completed?: number; total?: number }> {
  if (config.kind !== "ollama") throw new AiError(400, "Modelle lassen sich nur bei Ollama herunterladen.");
  const response = await aiFetch(`${base(config)}/api/pull`, {
    method: "POST",
    headers: headers(config),
    body: JSON.stringify({ model, stream: true }),
    trusted: config.trusted,
    signal,
    headersTimeout: 60_000,
    idleTimeout: 600_000,
  });
  if (response.status < 200 || response.status >= 300) await failure(config, response);
  for await (const line of lines(response.body, 50_000_000)) {
    if (!line.trim()) continue;
    const data = ollamaEvent(config, line);
    if (data.error) streamError(config, data.error);
    yield {
      status: String(data.status || "").slice(0, 200),
      ...(isNumber(data.completed) && { completed: data.completed }),
      ...(isNumber(data.total) && { total: data.total }),
    };
  }
}
