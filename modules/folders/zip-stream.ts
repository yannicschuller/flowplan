// A ZIP written while it is sent (#1660, modules/folders/folder-zip.ts): entry after
// entry, stored as they are (photos, videos and documents are compressed
// already), nothing held but one chunk – the caller pulls, so a slow
// download reads slowly. The sizes stand behind each file (data
// descriptor) and in the directory at the end; files, offsets and counts
// beyond the old limits are written as ZIP64. Names are UTF-8 and used as
// given: modules/folders/folder-paths.ts makes them safe.
import { crc32 } from "node:zlib";

export type ZipFileEntry = { path: string; date: Date; size: number; content: AsyncIterable<Uint8Array> | Iterable<Uint8Array> };
export type ZipFolderEntry = { path: string; date: Date; folder: true };
export type ZipStreamEntry = ZipFileEntry | ZipFolderEntry;

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const UTF8 = 1 << 11,
  SIZES_FOLLOW = 1 << 3;

// `limit32`/`limit16`: where ZIP64 begins (lower in the tests).
export async function* zipStream(entries: AsyncIterable<ZipStreamEntry> | Iterable<ZipStreamEntry>, { limit32 = MAX32, limit16 = MAX16 } = {}): AsyncGenerator<Uint8Array, void, void> {
  // The directory at the end: about 100 bytes per entry.
  const directory: Buffer[] = [];
  let offset = 0,
    count = 0,
    directorySize = 0;
  const send = (bytes: Uint8Array) => {
    offset += bytes.length;
    return bytes;
  };
  for await (const entry of entries) {
    const folder = "folder" in entry;
    const name = Buffer.from(folder ? `${entry.path}/` : entry.path, "utf8");
    if (name.length > MAX16) throw new Error("ZIP entry name too long");
    const { time, date } = dosTime(entry.date);
    const start = offset;
    const large = !folder && entry.size >= limit32;
    const flags = UTF8 | (folder ? 0 : SIZES_FOLLOW);
    // A large file is announced by its ZIP64 field: the sizes behind it then
    // have 8 bytes instead of 4.
    const announce = large ? zip64Field([0, 0]) : Buffer.alloc(0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(large ? 45 : 20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(large ? MAX32 : 0, 18);
    local.writeUInt32LE(large ? MAX32 : 0, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(announce.length, 28);
    yield send(Buffer.concat([local, name, announce]));
    let crc = 0,
      size = 0;
    if (!folder) {
      for await (const chunk of entry.content) {
        if (!chunk.length) continue;
        crc = crc32(chunk, crc);
        size += chunk.length;
        yield send(chunk);
      }
      // Never a file that only looks complete.
      if (size !== entry.size) throw new Error("ZIP entry ended early");
      const sizes = Buffer.alloc(large ? 24 : 16);
      sizes.writeUInt32LE(0x08074b50, 0);
      sizes.writeUInt32LE(crc, 4);
      if (large) {
        sizes.writeBigUInt64LE(BigInt(size), 8);
        sizes.writeBigUInt64LE(BigInt(size), 16);
      } else {
        sizes.writeUInt32LE(size, 8);
        sizes.writeUInt32LE(size, 12);
      }
      yield send(sizes);
    }
    const zip64 = large || start >= limit32;
    const extra = Buffer.concat([utcField(entry.date), zip64 ? zip64Field([size, size, start]) : Buffer.alloc(0)]);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    // Made on Unix (for the file's mode), by version 6.3 of the format.
    central.writeUInt16LE((3 << 8) | 63, 4);
    central.writeUInt16LE(zip64 ? 45 : 20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(zip64 ? MAX32 : size, 20);
    central.writeUInt32LE(zip64 ? MAX32 : size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(extra.length, 30);
    // drwxr-xr-x or -rw-r--r--, and the old attribute of a folder.
    central.writeUInt32LE(folder ? ((0o40755 << 16) | 0x10) >>> 0 : (0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(zip64 ? MAX32 : start, 42);
    const record = Buffer.concat([central, name, extra]);
    directory.push(record);
    directorySize += record.length;
    count++;
  }
  const directoryStart = offset;
  // In pieces: the directory of many files is a few MB.
  for (let i = 0; i < directory.length; i += 500) yield send(Buffer.concat(directory.slice(i, i + 500)));
  if (count >= limit16 || directorySize >= limit32 || directoryStart >= limit32) {
    const end = Buffer.alloc(56 + 20);
    end.writeUInt32LE(0x06064b50, 0);
    end.writeBigUInt64LE(44n, 4);
    end.writeUInt16LE((3 << 8) | 63, 12);
    end.writeUInt16LE(45, 14);
    end.writeBigUInt64LE(BigInt(count), 24);
    end.writeBigUInt64LE(BigInt(count), 32);
    end.writeBigUInt64LE(BigInt(directorySize), 40);
    end.writeBigUInt64LE(BigInt(directoryStart), 48);
    end.writeUInt32LE(0x07064b50, 56);
    end.writeBigUInt64LE(BigInt(offset), 64);
    end.writeUInt32LE(1, 72);
    yield send(end);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  const entriesHere = count >= limit16 ? MAX16 : count;
  end.writeUInt16LE(entriesHere, 8);
  end.writeUInt16LE(entriesHere, 10);
  end.writeUInt32LE(directorySize >= limit32 ? MAX32 : directorySize, 12);
  end.writeUInt32LE(directoryStart >= limit32 ? MAX32 : directoryStart, 16);
  yield send(end);
}

function zip64Field(values: number[]) {
  const field = Buffer.alloc(4 + values.length * 8);
  field.writeUInt16LE(0x0001, 0);
  field.writeUInt16LE(values.length * 8, 2);
  values.forEach((value, i) => field.writeBigUInt64LE(BigInt(value), 4 + i * 8));
  return field;
}
// The exact time in UTC (Info-ZIP's "UT"); without it a program takes the
// time below for its own time zone.
function utcField(date: Date) {
  const field = Buffer.alloc(9);
  field.writeUInt16LE(0x5455, 0);
  field.writeUInt16LE(5, 2);
  field.writeUInt8(1, 4);
  field.writeInt32LE(Math.max(-0x80000000, Math.min(0x7fffffff, Math.floor(date.getTime() / 1000))), 5);
  return field;
}
// ZIP's own time: in the server's time zone (TZ), steps of two seconds,
// from 1980 on.
function dosTime(value: Date) {
  const date = value.getFullYear() < 1980 ? new Date(1980, 0, 1) : value.getFullYear() > 2107 ? new Date(2107, 11, 31, 23, 59, 58) : value;
  return {
    date: date.getDate() | ((date.getMonth() + 1) << 5) | ((date.getFullYear() - 1980) << 9),
    time: (date.getSeconds() >> 1) | (date.getMinutes() << 5) | (date.getHours() << 11),
  };
}
