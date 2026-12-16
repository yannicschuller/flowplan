// An S3 stand-in for tests: path-style objects in memory, ListObjectsV2
// (prefix, delimiter, Size, LastModified, max-keys and continuation
// tokens), HeadObject (Content-Length), CopyObject, DeleteObjects (POST
// ?delete), multipart uploads (POST ?uploads, PUT ?partNumber&uploadId,
// POST ?uploadId to complete, DELETE ?uploadId to abort; parts other than
// the last must be at least 5 MB, as in S3), and failures on demand. Signed requests only (AWS4-HMAC-SHA256), like the real thing.
//
//   const s3 = await startFakeS3();
//   process.env.S3_ENDPOINT = s3.endpoint; process.env.S3_BUCKET = "bucket";
//   s3.objects.get("/bucket/flowplan/uploads/<id>")
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { tcpAddress } from "./tcp-address";
import { z } from "zod";

export type FakeS3 = {
  endpoint: string;
  objects: Map<string, { body: Buffer; at: number }>;
  requests: string[];
  // Requests whose path contains one of these answer 500.
  failing: Set<string>;
  // All requests answer 503 while set (the bucket is away).
  down: { value: boolean };
  // DeleteObjects answers 501 while set (a provider without it).
  noBatchDelete: { value: boolean };
  // Multipart uploads under way (uploadId → parts), and the largest body
  // of a single request seen.
  multipart: Map<string, { path: string; parts: Map<number, Buffer> }>;
  largestBody: { value: number };
  events: EventEmitter;
  close: () => Promise<void>;
};

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export async function startFakeS3(): Promise<FakeS3> {
  const objects = new Map<string, { body: Buffer; at: number }>();
  const requests: string[] = [];
  const failing = new Set<string>();
  const down = { value: false };
  const noBatchDelete = { value: false };
  const multipart = new Map<string, { path: string; parts: Map<number, Buffer> }>();
  const largestBody = { value: 0 };
  let uploads = 0;
  const events = new EventEmitter();
  const server = createServer((req, res) => {
    res.on("finish", () => events.emit("answered"));
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url || "", "http://x");
      const path = decodeURIComponent(url.pathname);
      requests.push(`${req.method} ${path}${url.search}`);
      if (!String(req.headers.authorization).startsWith("AWS4-HMAC-SHA256 ")) {
        res.writeHead(403).end();
        return undefined;
      }
      if (down.value) {
        res.writeHead(503).end();
        return undefined;
      }
      if ([...failing].some((key) => path.includes(key) || url.search.includes(key))) {
        res.writeHead(500).end();
        return undefined;
      }
      const bucket = path.split("/")[1];
      largestBody.value = Math.max(largestBody.value, chunks.reduce((n, c) => n + c.length, 0));
      if (req.method === "POST" && url.searchParams.has("uploads")) {
        const id = `upload-${++uploads}`;
        multipart.set(id, { path, parts: new Map() });
        res.writeHead(200).end(`<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
        return undefined;
      }
      const uploadId = url.searchParams.get("uploadId");
      if (uploadId) {
        const upload = multipart.get(uploadId);
        if (!upload || upload.path !== path) {
          res.writeHead(404).end("<Error><Code>NoSuchUpload</Code></Error>");
          return undefined;
        }
        if (req.method === "PUT") {
          const n = Number(url.searchParams.get("partNumber"));
          upload.parts.set(n, Buffer.concat(chunks));
          res.writeHead(200, { ETag: `"etag-${n}"` }).end();
          return undefined;
        }
        if (req.method === "DELETE") {
          multipart.delete(uploadId);
          res.writeHead(204).end();
          return undefined;
        }
        if (req.method === "POST") {
          const listed = [...Buffer.concat(chunks).toString().matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>&quot;etag-(\d+)&quot;<\/ETag>/g)].map((m) => Number(m[1]));
          const numbers = [...upload.parts.keys()].sort((a, b) => a - b);
          if (listed.join() !== numbers.join() || numbers.some((n, i) => n !== i + 1)) {
            res.writeHead(400).end("<Error><Code>InvalidPart</Code></Error>");
            return undefined;
          }
          if (numbers.slice(0, -1).some((n) => upload.parts.get(n)!.length < 5 * 1024 * 1024)) {
            res.writeHead(400).end("<Error><Code>EntityTooSmall</Code></Error>");
            return undefined;
          }
          objects.set(path, { body: Buffer.concat(numbers.map((n) => upload.parts.get(n)!)), at: Date.now() });
          multipart.delete(uploadId);
          res.writeHead(200).end("<CompleteMultipartUploadResult/>");
          return undefined;
        }
      }
      if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
        const prefix = url.searchParams.get("prefix") || "";
        const delimiter = url.searchParams.get("delimiter");
        const maxKeys = Math.min(1000, Number(url.searchParams.get("max-keys")) || 1000);
        const after = url.searchParams.get("continuation-token") ? Buffer.from(url.searchParams.get("continuation-token")!, "base64url").toString() : "";
        let truncated = false;
        let last = "";
        const contents: string[] = [];
        const common = new Set<string>();
        for (const [key, value] of [...objects.entries()].sort(([a], [b]) => a.localeCompare(b))) {
          if (!key.startsWith(`/${bucket}/`)) continue;
          const name = key.slice(bucket.length + 2);
          if (!name.startsWith(prefix)) continue;
          if (after && name <= after) continue;
          if (contents.length + common.size >= maxKeys) {
            truncated = true;
            break;
          }
          last = name;
          const rest = name.slice(prefix.length);
          if (delimiter && rest.includes(delimiter)) {
            common.add(prefix + rest.slice(0, rest.indexOf(delimiter) + 1));
            continue;
          }
          contents.push(`<Contents><Key>${xml(name)}</Key><LastModified>${new Date(value.at).toISOString()}</LastModified><Size>${value.body.length}</Size></Contents>`);
        }
        const prefixes = [...common].map((p) => `<CommonPrefixes><Prefix>${xml(p)}</Prefix></CommonPrefixes>`);
        const next = truncated ? `<NextContinuationToken>${Buffer.from(last).toString("base64url")}</NextContinuationToken>` : "";
        res.writeHead(200).end(`<ListBucketResult><IsTruncated>${truncated}</IsTruncated>${next}${contents.join("")}${prefixes.join("")}</ListBucketResult>`);
        return undefined;
      }
      if (req.method === "POST" && url.searchParams.has("delete")) {
        if (noBatchDelete.value) {
          res.writeHead(501).end();
          return undefined;
        }
        if (!req.headers["content-md5"]) {
          res.writeHead(400).end("<Error><Code>MissingContentMD5</Code></Error>");
          return undefined;
        }
        const body = Buffer.concat(chunks).toString();
        const keys = [...body.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
        for (const key of keys) objects.delete(`/${bucket}/${key}`);
        res.writeHead(200).end(`<DeleteResult>${/<Quiet>true<\/Quiet>/.test(body) ? "" : keys.map((k) => `<Deleted><Key>${xml(k)}</Key></Deleted>`).join("")}</DeleteResult>`);
        return undefined;
      }
      const source = z.string().safeParse(req.headers["x-amz-copy-source"]).data;
      if (req.method === "PUT" && source !== undefined) {
        const body = objects.get(decodeURIComponent(source));
        if (!body) {
          res.writeHead(404).end();
          return undefined;
        }
        objects.set(path, { body: body.body, at: Date.now() });
        res.writeHead(200).end("<CopyObjectResult/>");
        return undefined;
      }
      if (req.method === "PUT") {
        objects.set(path, { body: Buffer.concat(chunks), at: Date.now() });
        res.writeHead(200).end();
        return undefined;
      }
      if (req.method === "DELETE") {
        objects.delete(path);
        res.writeHead(204).end();
        return undefined;
      }
      if (req.method === "HEAD") {
        const object = objects.get(path);
        if (!object) {
          res.writeHead(404).end();
          return undefined;
        }
        res.writeHead(200, { "Content-Length": object.body.length }).end();
        return undefined;
      }
      if (req.method === "GET") {
        const object = objects.get(path);
        if (!object) {
          res.writeHead(404).end();
          return undefined;
        }
        res.writeHead(200).end(object.body);
        return undefined;
      }
      res.writeHead(200).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  const port = tcpAddress(server.address()).port;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    objects,
    requests,
    failing,
    down,
    noBatchDelete,
    multipart,
    largestBody,
    events,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}
