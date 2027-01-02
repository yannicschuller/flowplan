// The size of an answer's body, so that a download shows how much is left and
// a loading bar fills up. Next.js drops the Content-Length of every route
// handler (next/dist/server/send-response.js, FORBIDDEN_HEADERS: a body it
// has unpacked would not match) and sends the body in chunks instead. So the
// size goes along under a name of its own, and the HTTP server writes the
// header when the answer starts – not for one that is compressed on the way.
// Like lib/webdav-install.ts, and as small: instrumentation.ts loads nothing
// else for it.
export const BODY_LENGTH_HEADER = "x-flowplan-body-length";
// For the headers of a Response whose body has exactly this many bytes.
export const bodyLength = (bytes: number) => ({ "Content-Length": String(bytes), [BODY_LENGTH_HEADER]: String(bytes) });

const INSTALLED = Symbol.for("flowplan.bodyLength");
type Answer = {
  getHeader(name: string): unknown;
  hasHeader(name: string): boolean;
  setHeader(name: string, value: string): unknown;
  removeHeader(name: string): void;
};
export function installBodyLength(response: { prototype: unknown }) {
  const g = globalThis as { [INSTALLED]?: boolean };
  if (g[INSTALLED]) return;
  const proto = response.prototype as { writeHead: (this: Answer, ...args: unknown[]) => unknown };
  const writeHead = proto.writeHead;
  proto.writeHead = function (this: Answer, ...args: unknown[]) {
    const length = this.getHeader(BODY_LENGTH_HEADER);
    if (length !== undefined) {
      this.removeHeader(BODY_LENGTH_HEADER);
      if (!this.hasHeader("content-encoding") && !this.hasHeader("content-length") && !this.hasHeader("transfer-encoding")) this.setHeader("Content-Length", String(length));
    }
    return writeHead.apply(this, args);
  };
  g[INSTALLED] = true;
}
