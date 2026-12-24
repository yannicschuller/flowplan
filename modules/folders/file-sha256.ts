// SHA-256 of a file in the browser, piece by piece (#1660): whether a file
// of a folder has already arrived. crypto.subtle takes whole buffers only
// and is missing on plain http, so larger files – and those instances – are
// hashed here, without holding more than one piece.
const K = new Uint32Array(64);
const START = new Uint32Array(8);
{
  // The first 32 bits of the fractional parts of the square and cube roots
  // of the first primes.
  let n = 0;
  for (let candidate = 2; n < 64; candidate++) {
    let prime = true;
    for (let d = 2; d * d <= candidate; d++) if (candidate % d === 0) prime = false;
    if (!prime) continue;
    if (n < 8) START[n] = Math.floor((Math.sqrt(candidate) % 1) * 2 ** 32);
    K[n++] = Math.floor((Math.cbrt(candidate) % 1) * 2 ** 32);
  }
}

export function sha256Stream() {
  const h = START.slice();
  const w = new Uint32Array(64);
  const rest = new Uint8Array(128);
  let held = 0,
    length = 0;
  const block = (bytes: Uint8Array, at: number) => {
    for (let i = 0; i < 16; i++, at += 4) w[i] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15],
        y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h[0],
      b = h[1],
      c = h[2],
      d = h[3],
      e = h[4],
      f = h[5],
      g = h[6],
      last = h[7];
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (last + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      last = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += last;
  };
  return {
    update(bytes: Uint8Array) {
      length += bytes.length;
      let at = 0;
      if (held) {
        at = Math.min(64 - held, bytes.length);
        rest.set(bytes.subarray(0, at), held);
        held += at;
        if (held < 64) return;
        block(rest, 0);
        held = 0;
      }
      for (; at + 64 <= bytes.length; at += 64) block(bytes, at);
      held = bytes.length - at;
      rest.set(bytes.subarray(at));
    },
    hex() {
      const end = held < 56 ? 64 : 128;
      rest.fill(0, held);
      rest[held] = 0x80;
      const view = new DataView(rest.buffer);
      view.setUint32(end - 8, Math.floor(length / 2 ** 29));
      view.setUint32(end - 4, (length * 8) >>> 0);
      block(rest, 0);
      if (end === 128) block(rest, 64);
      return [...h].map((n) => n.toString(16).padStart(8, "0")).join("");
    },
  };
}

// Up to this size at once, where the browser can.
const WHOLE = 32 * 1024 * 1024;
export async function fileSha256(file: Blob, { signal, onRead }: { signal?: AbortSignal; onRead?: (bytes: number) => void } = {}): Promise<string> {
  if (file.size <= WHOLE && globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    signal?.throwIfAborted();
    onRead?.(file.size);
    return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const hash = sha256Stream();
  const reader = file.stream().getReader();
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) return hash.hex();
      hash.update(value);
      onRead?.(value.length);
    }
  } finally {
    reader.cancel().catch(() => console.debug("The file was already closed"));
  }
}
