// A stand-in for an OpenAI-compatible AI provider on 127.0.0.1, for the
// AI demo (scripts/feature-media/demos.ts): it streams a fixed answer piece
// by piece, so the demo shows a real answer arriving without any network
// or model. The same protocol the browser specs' mock speaks
// (tests/browser/ai-ask-panel.spec.ts).
import { createServer } from "node:http";

export async function startDemoAi() {
  let pieces: string[] = ["OK"];
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", async () => {
      if (req.url?.endsWith("/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "demo-model" }] }));
        return;
      }
      if (!req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const piece of pieces) {
        if (res.destroyed) return;
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
        await new Promise((r) => setTimeout(r, 45));
      }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  const address = server.address();
  if (!address || !(address instanceof Object)) throw new Error("No TCP listener for demo AI");
  return {
    base: `http://127.0.0.1:${address.port}/v1`,
    answer: (next: string[]) => {
      pieces = next;
    },
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}
