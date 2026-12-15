import { createServer } from "node:http";
import { Window } from "happy-dom";
import { tcpAddress } from "./tcp-address";

export async function pageOrigin(answer: (path: string) => Response | Promise<Response>) {
  const server = createServer(async (req, res) => {
    try {
      const response = await answer(req.url ?? "/");
      const body = Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status, { ...Object.fromEntries(response.headers), "cache-control": "no-store" });
      res.end(body);
    } catch (error) {
      res.destroy(error instanceof Error ? error : new Error(String(error)));
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const win = new Window({ url: `http://127.0.0.1:${tcpAddress(server.address()).port}/` });
  return {
    fetch: win.fetch.bind(win),
    async close() {
      await win.happyDOM.close();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
