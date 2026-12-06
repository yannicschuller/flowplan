// LZ-String's compressToBase64 (lz-string 1.5, MIT), as the Obsidian
// Excalidraw plugin writes its ```compressed-json blocks – for building
// fixtures at runtime (#935). The importer only decompresses
// (lib/excalidraw-markdown.ts).
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";

export function lzCompressToBase64(input: string) {
  const out: string[] = [];
  let val = 0,
    position = 0;
  // `bits` bits of `value`, the lowest first, six per character.
  const put = (value: number, bits: number) => {
    for (let i = 0; i < bits; i++) {
      val = (val << 1) | (value & 1);
      if (position === 5) {
        position = 0;
        out.push(ALPHABET[val]);
        val = 0;
      } else position++;
      value >>= 1;
    }
  };
  const dictionary = new Map<string, number>();
  const toCreate = new Set<string>();
  let w = "",
    enlargeIn = 2,
    dictSize = 3,
    numBits = 2;
  const grow = () => {
    if (--enlargeIn === 0) enlargeIn = 2 ** numBits++;
  };
  const emit = () => {
    if (toCreate.has(w)) {
      const code = w.charCodeAt(0);
      put(code < 256 ? 0 : 1, numBits);
      put(code, code < 256 ? 8 : 16);
      grow();
      toCreate.delete(w);
    } else put(dictionary.get(w)!, numBits);
    grow();
  };
  for (const c of input.split("")) {
    if (!dictionary.has(c)) {
      dictionary.set(c, dictSize++);
      toCreate.add(c);
    }
    const wc = w + c;
    if (dictionary.has(wc)) w = wc;
    else {
      emit();
      dictionary.set(wc, dictSize++);
      w = c;
    }
  }
  if (w) emit();
  put(2, numBits);
  for (;;) {
    val <<= 1;
    if (position === 5) {
      out.push(ALPHABET[val]);
      break;
    }
    position++;
  }
  const result = out.join("");
  return result + "===".slice(0, (4 - (result.length % 4)) % 4);
}
