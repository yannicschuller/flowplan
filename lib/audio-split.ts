// Length and parts of a recording for the transcription service (#817,
// lib/transcribe.ts): how long it is (to reserve the minutes before it is
// sent and to check the longest recording), and – for services with an
// upload limit (WHISPER_UPLOAD_MAX_MB, OpenAI: 25 MB) – parts under that
// limit that each decode on their own:
//
// - WebM (MediaRecorder): the header (EBML, Segment, Info, Tracks) followed
//   by whole clusters (lib/webm.ts, as the live windows of meetings do).
// - Ogg (Opus, Vorbis): the header pages (granule position 0) followed by
//   whole pages, split only before a page that starts a new packet.
// - WAV (PCM): a new RIFF header per part, the samples cut on whole frames.
//
// Other formats (MP4/M4A, MP3, AAC …) are not split: a recording larger than
// the limit is refused with a clear message. Each part's `start` is where it
// begins in the recording (seconds); the service's times in a part count
// from the part's start and are shifted by it.
//
// Durations: WebM from the last block's time, Ogg from the last granule
// position, WAV from the data size, M4A from the movie header (mvhd), MP3
// from the first frame's bit rate (constant bit rate assumed); null when
// unknown. No server imports.
import { webmHeader } from "./webm";

export type AudioFormat = "webm" | "ogg" | "wav" | "mp4" | "mp3" | "other";
export type AudioPart = { blob: Blob; start: number };

const ascii = (b: Uint8Array, pos: number, text: string) => [...text].every((c, i) => b[pos + i] === c.charCodeAt(0));
const u32le = (b: Uint8Array, pos: number) => (b[pos] | (b[pos + 1] << 8) | (b[pos + 2] << 16)) + b[pos + 3] * 0x1000000;
const u16le = (b: Uint8Array, pos: number) => b[pos] | (b[pos + 1] << 8);
const u32be = (b: Uint8Array, pos: number) => b[pos] * 0x1000000 + ((b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3]);

export function audioFormat(bytes: Uint8Array, type = ""): AudioFormat {
  if (ascii(bytes, 0, "\x1a\x45\xdf\xa3")) return "webm";
  if (ascii(bytes, 0, "OggS")) return "ogg";
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WAVE")) return "wav";
  if (ascii(bytes, 4, "ftyp")) return "mp4";
  if (ascii(bytes, 0, "ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && /mpeg|mp3/.test(type))) return "mp3";
  return "other";
}

// ---- WebM ----

// An EBML element at `pos`: its id (with the marker bits), the size of its
// data (null: unknown) and where the data starts.
function element(b: Uint8Array, pos: number): { id: number; size: number | null; data: number } | null {
  const first = b[pos];
  if (first === undefined || first === 0) return null;
  let idLength = 1;
  while (idLength <= 4 && !(first & (0x80 >> (idLength - 1)))) idLength++;
  if (idLength > 4 || pos + idLength >= b.length) return null;
  let id = 0;
  for (let i = 0; i < idLength; i++) id = id * 256 + b[pos + i];
  const s = pos + idLength;
  const lead = b[s];
  if (!lead) return null;
  let sizeLength = 1;
  while (sizeLength <= 8 && !(lead & (0x80 >> (sizeLength - 1)))) sizeLength++;
  if (sizeLength > 8 || s + sizeLength > b.length) return null;
  let size = lead & (0xff >> sizeLength);
  let unknown = size === 0xff >> sizeLength;
  for (let i = 1; i < sizeLength; i++) {
    size = size * 256 + b[s + i];
    if (b[s + i] !== 0xff) unknown = false;
  }
  return { id, size: unknown ? null : size, data: s + sizeLength };
}
const CLUSTER_ID = 0x1f43b675;
// The time of the last block in the cluster at `offset` (ticks), from its
// SimpleBlocks (A3) and Blocks in BlockGroups (A0 → A1).
function lastBlockTime(b: Uint8Array, offset: number, clusterTime: number) {
  const cluster = element(b, offset);
  if (!cluster) return clusterTime;
  const end = cluster.size === null ? b.length : Math.min(b.length, cluster.data + cluster.size);
  let last = clusterTime;
  const block = (pos: number) => {
    // Track number (a vint), then the time relative to the cluster (int16).
    const lead = b[pos];
    if (!lead) return;
    let n = 1;
    while (n <= 8 && !(lead & (0x80 >> (n - 1)))) n++;
    if (pos + n + 2 > b.length) return;
    const rel = (b[pos + n] << 8) | b[pos + n + 1];
    last = Math.max(last, clusterTime + (rel & 0x8000 ? rel - 0x10000 : rel));
  };
  for (let pos = cluster.data; pos < end; ) {
    const e = element(b, pos);
    if (!e || e.id === CLUSTER_ID) break;
    if (e.id === 0xa3) block(e.data);
    else if (e.id === 0xa0 && e.size !== null) {
      for (let p = e.data; p < e.data + e.size; ) {
        const c = element(b, p);
        if (!c || c.size === null) break;
        if (c.id === 0xa1) block(c.data);
        p = c.data + c.size;
      }
    }
    if (e.size === null) break;
    pos = e.data + e.size;
  }
  return last;
}
function webmInfo(b: Uint8Array) {
  const head = webmHeader(b);
  if (!head) return null;
  const lastCluster = head.clusters[head.clusters.length - 1];
  // An Opus frame lasts 20 ms: the end is a little after the last block. A
  // window of a longer recording (live meetings) counts from its first cluster.
  return { head, duration: (lastBlockTime(b, lastCluster.offset, lastCluster.time) - head.clusters[0].time) * head.tick + 0.02 };
}

// ---- Ogg ----

type OggPage = { offset: number; length: number; granule: number; continued: boolean };
function oggPages(b: Uint8Array): OggPage[] {
  const pages: OggPage[] = [];
  for (let pos = 0; pos + 27 <= b.length && ascii(b, pos, "OggS"); ) {
    const segments = b[pos + 26];
    if (pos + 27 + segments > b.length) break;
    let body = 0;
    for (let i = 0; i < segments; i++) body += b[pos + 27 + i];
    const length = 27 + segments + body;
    if (pos + length > b.length) break;
    // The granule position (64 bit, little-endian); -1: no packet ends here.
    const low = u32le(b, pos + 6),
      high = u32le(b, pos + 10);
    const granule = high === 0xffffffff && low === 0xffffffff ? -1 : high * 0x100000000 + low;
    pages.push({ offset: pos, length, granule, continued: !!(b[pos + 5] & 1) });
    pos += length;
  }
  return pages;
}
function oggInfo(b: Uint8Array) {
  const pages = oggPages(b);
  if (!pages.length) return null;
  // The first packet: OpusHead (48 kHz, pre-skip) or Vorbis' identification.
  const first = 27 + b[26];
  let rate = 48_000,
    preSkip = 0;
  if (ascii(b, first, "OpusHead")) preSkip = u16le(b, first + 10);
  else if (b[first] === 1 && ascii(b, first + 1, "vorbis")) rate = u32le(b, first + 12) || 48_000;
  else return null;
  let headers = 0;
  while (headers < pages.length && pages[headers].granule === 0) headers++;
  if (headers === 0 || headers >= pages.length) return null;
  const last = [...pages].reverse().find((p) => p.granule > 0);
  const time = (granule: number) => Math.max(0, (granule - preSkip) / rate);
  return { pages, headers, time, duration: last ? time(last.granule) : 0 };
}

// ---- WAV ----

function wavInfo(b: Uint8Array) {
  let byteRate = 0,
    blockAlign = 0;
  for (let pos = 12; pos + 8 <= b.length; ) {
    const size = u32le(b, pos + 4);
    if (ascii(b, pos, "fmt ")) {
      byteRate = u32le(b, pos + 16);
      blockAlign = u16le(b, pos + 20);
    } else if (ascii(b, pos, "data")) {
      if (!byteRate || !blockAlign) return null;
      const dataSize = Math.min(size, b.length - pos - 8);
      return { header: b.subarray(0, pos), dataStart: pos + 8, dataSize, byteRate, blockAlign, duration: dataSize / byteRate };
    }
    pos += 8 + size + (size % 2);
  }
  return null;
}
function wavPart(header: Uint8Array, data: Uint8Array) {
  const head = new Uint8Array(header.length + 8);
  head.set(header);
  const view = new DataView(head.buffer);
  view.setUint32(4, header.length + 8 + data.length - 8, true);
  head.set([0x64, 0x61, 0x74, 0x61], header.length);
  view.setUint32(header.length + 4, data.length, true);
  return new Blob([head, data] as BlobPart[], { type: "audio/wav" });
}

// ---- MP4 / MP3 ----

function mp4Duration(b: Uint8Array) {
  for (let pos = 0; pos + 32 < b.length; pos++) {
    if (b[pos] !== 0x6d || !ascii(b, pos, "mvhd")) continue;
    const v = b[pos + 4];
    const timescale = u32be(b, pos + (v === 1 ? 24 : 16));
    const duration = v === 1 ? u32be(b, pos + 28) * 0x100000000 + u32be(b, pos + 32) : u32be(b, pos + 20);
    return timescale ? duration / timescale : null;
  }
  return null;
}
const MP3_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MP3_KBPS_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
function mp3Duration(b: Uint8Array) {
  let pos = 0;
  // An ID3v2 tag: its size is synchsafe.
  if (ascii(b, 0, "ID3")) pos = 10 + ((b[6] & 0x7f) << 21) + ((b[7] & 0x7f) << 14) + ((b[8] & 0x7f) << 7) + (b[9] & 0x7f);
  for (; pos + 4 < b.length && pos < 64 * 1024; pos++) {
    if (b[pos] !== 0xff || (b[pos + 1] & 0xe0) !== 0xe0) continue;
    const version = (b[pos + 1] >> 3) & 3; // 3 = MPEG-1
    const layer = (b[pos + 1] >> 1) & 3; // 1 = layer III
    const index = b[pos + 2] >> 4;
    if (layer !== 1 || index === 0 || index === 15 || version === 1) continue;
    const kbps = (version === 3 ? MP3_KBPS : MP3_KBPS_V2)[index];
    return ((b.length - pos) * 8) / (kbps * 1000);
  }
  return null;
}

// ---- Together ----

export async function audioBytes(audio: Blob) {
  return new Uint8Array(await audio.arrayBuffer());
}
// How long the recording is, in seconds; null when unknown.
export function audioDuration(bytes: Uint8Array, type = ""): number | null {
  try {
    const format = audioFormat(bytes, type);
    const d =
      format === "webm" ? (webmInfo(bytes)?.duration ?? null)
      : format === "ogg" ? (oggInfo(bytes)?.duration ?? null)
      : format === "wav" ? (wavInfo(bytes)?.duration ?? null)
      : format === "mp4" ? mp4Duration(bytes)
      : format === "mp3" ? mp3Duration(bytes)
      : null;
    return d !== null && Number.isFinite(d) && d >= 0 ? d : null;
  } catch {
    return null;
  }
}

// The lengths above come from the file's own header – which whoever made
// the file writes. For the minutes reserved before a request (#817) they
// count only when the bytes fit them: a recording never has more bytes per
// second than its format allows (MP3 at most 320 kbit/s, Opus and Vorbis
// about 510 kbit/s; M4A may carry lossless ALAC, WAV up to 192 kHz, 32 bit,
// stereo). A header that claims less time than the bytes need is no length.
const MAX_BYTES_PER_SECOND: Record<AudioFormat, number> = {
  webm: 200_000,
  ogg: 200_000,
  wav: 1_536_000,
  mp4: 400_000,
  mp3: 40_000,
  other: 0,
};
export function plausibleAudioDuration(bytes: Uint8Array, type = ""): number | null {
  const duration = audioDuration(bytes, type);
  if (duration === null) return null;
  return duration * MAX_BYTES_PER_SECOND[audioFormat(bytes, type)] >= bytes.length ? duration : null;
}
// The longest a recording of `size` bytes is taken to be when its length is
// not known: at 8 kbit/s, the low end of speech codecs (AMR, Opus and AAC
// for voice) – whatever the file claims or the browser says.
export const MIN_BYTES_PER_SECOND = 1000;
export const audioLengthBound = (size: number, max: number) => Math.min(max, Math.ceil(size / MIN_BYTES_PER_SECOND));

export class AudioSplitError extends Error {}

// Parts of at most `maxBytes` each (one part when the recording fits).
// Throws AudioSplitError when it cannot be split safely.
export function splitAudio(bytes: Uint8Array, type: string, maxBytes: number): AudioPart[] {
  if (bytes.length <= maxBytes) return [{ blob: new Blob([bytes] as BlobPart[], { type }), start: 0 }];
  const format = audioFormat(bytes, type);
  const tooBig = () => new AudioSplitError("a single unit is larger than the upload limit");
  if (format === "webm") {
    const info = webmInfo(bytes);
    if (!info) throw new AudioSplitError("no WebM header");
    const { head } = info;
    const clusters = head.clusters;
    const parts: AudioPart[] = [];
    let from = 0;
    while (from < clusters.length) {
      let to = from;
      const endOf = (i: number) => (i + 1 < clusters.length ? clusters[i + 1].offset : bytes.length);
      if (head.header.length + endOf(from) - clusters[from].offset > maxBytes) throw tooBig();
      while (to + 1 < clusters.length && head.header.length + endOf(to + 1) - clusters[from].offset <= maxBytes) to++;
      const body = bytes.subarray(clusters[from].offset, endOf(to));
      parts.push({ blob: new Blob([head.header, body] as BlobPart[], { type: "audio/webm" }), start: clusters[from].time * head.tick });
      from = to + 1;
    }
    return parts;
  }
  if (format === "ogg") {
    const info = oggInfo(bytes);
    if (!info) throw new AudioSplitError("no Opus or Vorbis in Ogg");
    const { pages, headers, time } = info;
    const header = bytes.subarray(0, pages[headers].offset);
    const parts: AudioPart[] = [];
    let from = headers;
    while (from < pages.length) {
      let to = from;
      let size = header.length + pages[from].length;
      if (size > maxBytes) throw tooBig();
      // Grow while the next page fits; never end a part before a page that
      // continues a packet.
      while (to + 1 < pages.length && size + pages[to + 1].length <= maxBytes) {
        to++;
        size += pages[to].length;
      }
      while (to + 1 < pages.length && pages[to + 1].continued && to > from) to--;
      if (to + 1 < pages.length && pages[to + 1].continued) throw new AudioSplitError("a packet spans more than the upload limit");
      const body = bytes.subarray(pages[from].offset, pages[to].offset + pages[to].length);
      // The part starts where the page before it ended.
      const before = [...pages.slice(headers, from)].reverse().find((p) => p.granule > 0);
      parts.push({ blob: new Blob([header, body] as BlobPart[], { type: type || "audio/ogg" }), start: before ? time(before.granule) : 0 });
      from = to + 1;
    }
    return parts;
  }
  if (format === "wav") {
    const info = wavInfo(bytes);
    if (!info) throw new AudioSplitError("no PCM data in the WAV file");
    const room = Math.floor((maxBytes - info.header.length - 8) / info.blockAlign) * info.blockAlign;
    if (room <= 0) throw tooBig();
    const parts: AudioPart[] = [];
    for (let at = 0; at < info.dataSize; at += room) {
      const data = bytes.subarray(info.dataStart + at, info.dataStart + Math.min(info.dataSize, at + room));
      parts.push({ blob: wavPart(info.header, data), start: at / info.byteRate });
    }
    return parts;
  }
  throw new AudioSplitError(`${format} recordings cannot be split`);
}
