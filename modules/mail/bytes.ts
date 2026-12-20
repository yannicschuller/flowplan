// Bytes as WebCrypto and WebSocket.send take them: a view of an ArrayBuffer.
// The same view when the bytes already sit in one, a copy only for shared
// memory (SharedArrayBuffer).
export function ownBuffer(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const { buffer } = bytes;
  return buffer instanceof ArrayBuffer ? new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
}
