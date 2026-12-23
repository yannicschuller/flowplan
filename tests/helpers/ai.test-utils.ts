// A local Ollama-compatible provider for tests: /api/chat answers with what
// `answer` returns (as an NDJSON stream), /api/embed with `vector`. Every
// request is recorded, so tests can check what reached the "model".
import { z } from "zod";
import { createServer } from "node:http";
import { tcpAddress } from "./tcp-address";

export type ChatRequest = { model: string; system: string; messages: { role: string; content: string; images?: string[] }[]; prompt: string };
export type OllamaMock = {
  base: string;
  chats: ChatRequest[];
  embeds: string[][];
  answer: (request: ChatRequest, index: number) => string;
  // The provider refuses /api/chat with this status and message.
  fail?: () => { status: number; error: string };
  vector: (text: string) => number[];
  close: () => Promise<void>;
};

export async function startOllamaMock(): Promise<OllamaMock> {
  const mock: OllamaMock = {
    base: "",
    chats: [],
    embeds: [],
    answer: () => "OK",
    vector: (text) => [text.length % 7, 1, 0],
    close: async () => {},
  };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      if (req.url === "/api/chat") {
        const messages = z.array(z.looseObject({ role: z.string(), content: z.string(), images: z.array(z.string()).optional() })).parse((body.messages || []));
        const request: ChatRequest = {
          model: body.model,
          system: messages.find((m) => m.role === "system")?.content || "",
          messages: messages.filter((m) => m.role !== "system"),
          prompt: messages.map((m) => m.content).join("\n"),
        };
        mock.chats.push(request);
        const failure = mock.fail?.();
        if (failure) {
          res.writeHead(failure.status, { "content-type": "application/json" });
          return res.end(JSON.stringify({ error: failure.error }));
        }
        const text = mock.answer(request, mock.chats.length - 1);
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        res.write(JSON.stringify({ message: { role: "assistant", content: text }, done: false }) + "\n");
        res.end(JSON.stringify({ done: true }) + "\n");
        return;
      }
      if (req.url === "/api/embed") {
        const input = z.array(z.string()).parse(body.input);
        mock.embeds.push(input);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ embeddings: input.map((t) => mock.vector(t)) }));
        return;
      }
      if (req.url === "/api/tags") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ models: [{ name: "chat" }, { name: "embed" }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  mock.base = `http://127.0.0.1:${tcpAddress(server.address()).port}`;
  mock.close = () => new Promise((resolve) => server.close(() => resolve()));
  return mock;
}
