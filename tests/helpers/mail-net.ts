// Test helpers for the browser mail client (modules/mail): a throwaway test CA
// made with openssl at runtime (nothing is committed), and a ByteStream over
// a local TCP socket, to run modules/mail/tls.ts against Node's own TLS server on
// localhost. Never reaches the network.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, type Socket } from "node:net";
import type { ByteStream } from "../../modules/mail/transport";

export const hasOpenssl = spawnSync("openssl", ["version"]).status === 0;

export interface TestPki {
  caPem: string;
  key: string;
  cert: string;
  /** A second, untrusted CA's certificate for the same host. */
  rogueKey: string;
  rogueCert: string;
  /** Trusted CA, but the certificate names another host. */
  otherHostKey: string;
  otherHostCert: string;
}

function openssl(dir: string, args: string[]) {
  const result = spawnSync("openssl", args, { cwd: dir, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`openssl ${args.join(" ")}: ${result.stderr}`);
}

function makeCa(dir: string, name: string) {
  openssl(dir, ["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", `${name}.key`]);
  writeFileSync(
    join(dir, `${name}.cnf`),
    `[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=${name}\n[ext]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign,digitalSignature\nsubjectKeyIdentifier=hash\n`,
  );
  openssl(dir, ["req", "-x509", "-new", "-key", `${name}.key`, "-sha256", "-days", "2", "-config", `${name}.cnf`, "-extensions", "ext", "-out", `${name}.pem`]);
}

function makeLeaf(dir: string, ca: string, name: string, host: string) {
  openssl(dir, ["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", `${name}.key`]);
  writeFileSync(
    join(dir, `${name}.cnf`),
    `[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=${host}\n[ext]\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${host}\nauthorityKeyIdentifier=keyid\n`,
  );
  openssl(dir, ["req", "-new", "-key", `${name}.key`, "-config", `${name}.cnf`, "-out", `${name}.csr`]);
  openssl(dir, ["x509", "-req", "-in", `${name}.csr`, "-CA", `${ca}.pem`, "-CAkey", `${ca}.key`, "-CAcreateserial", "-sha256", "-days", "1", "-extfile", `${name}.cnf`, "-extensions", "ext", "-out", `${name}.pem`]);
}

export function makeTestPki(host: string): TestPki {
  const dir = mkdtempSync(join(tmpdir(), "mail-pki-"));
  makeCa(dir, "testca");
  makeCa(dir, "rogueca");
  makeLeaf(dir, "testca", "leaf", host);
  makeLeaf(dir, "rogueca", "rogue", host);
  makeLeaf(dir, "testca", "other", `other.${host}`);
  const read = (name: string) => readFileSync(join(dir, name), "utf8");
  const pki = {
    caPem: read("testca.pem"),
    key: read("leaf.key"),
    cert: read("leaf.pem"),
    rogueKey: read("rogue.key"),
    rogueCert: read("rogue.pem"),
    otherHostKey: read("other.key"),
    otherHostCert: read("other.pem"),
  };
  rmSync(dir, { recursive: true, force: true });
  return pki;
}

/** A ByteStream over a Node socket (localhost in tests). */
export function socketStream(socket: Socket): ByteStream {
  const chunks: Uint8Array[] = [];
  let waiting: ((value: Uint8Array | null) => void) | null = null;
  let ended = false;
  socket.on("data", (data: Buffer) => {
    const chunk = new Uint8Array(data);
    if (waiting) {
      const resolve = waiting;
      waiting = null;
      resolve(chunk);
    } else chunks.push(chunk);
  });
  const end = () => {
    ended = true;
    if (waiting) {
      const resolve = waiting;
      waiting = null;
      resolve(null);
    }
  };
  socket.on("end", end);
  socket.on("close", end);
  socket.on("error", end);
  return {
    read: () => {
      const chunk = chunks.shift();
      if (chunk) return Promise.resolve(chunk);
      if (ended) return Promise.resolve(null);
      return new Promise((resolve) => (waiting = resolve));
    },
    write: (bytes) => new Promise((resolve, reject) => socket.write(bytes, (error) => (error ? reject(error) : resolve()))),
    close: () => socket.destroy(),
  };
}

export function connectLocal(port: number): Promise<ByteStream> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port }, () => resolve(socketStream(socket)));
    socket.once("error", reject);
  });
}
