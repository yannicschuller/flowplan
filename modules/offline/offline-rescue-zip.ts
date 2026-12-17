// The ZIP of "Export the offline copy" (#795, modules/offline/offline-rescue-plan.ts),
// written as it is produced: entries go in one at a time and every chunk
// fflate makes is handed to the sink (a file on disk, or the parts of a
// Blob) before the next entry is read, so the whole copy never sits in
// memory twice. Text is deflated; files (pictures, PDFs, Yjs updates) are
// stored as they are.
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";

export type ZipSink = (chunk: Uint8Array) => Promise<void>;

export class RescueZip {
  private readonly zip: Zip;
  private chunks: Uint8Array[] = [];
  private failure: Error | null = null;
  private readonly sink: ZipSink;
  bytes = 0;

  constructor(sink: ZipSink) {
    this.sink = sink;
    this.zip = new Zip((error, chunk) => {
      if (error) this.failure = error;
      else this.chunks.push(chunk);
    });
  }

  private async drain() {
    if (this.failure) throw this.failure;
    const ready = this.chunks;
    this.chunks = [];
    for (const chunk of ready) {
      this.bytes += chunk.length;
      await this.sink(chunk);
    }
  }

  async add(path: string, data: Uint8Array, compress: boolean) {
    const file = compress ? new ZipDeflate(path, { level: 6 }) : new ZipPassThrough(path);
    this.zip.add(file);
    file.push(data, true);
    await this.drain();
  }

  async end() {
    this.zip.end();
    await this.drain();
  }
}
