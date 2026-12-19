import { inflateRaw } from "./inflate.js";

/**
 * Just enough of the ZIP format to read the parts of an Office document.
 *
 * Entries are found through the central directory (the authoritative list,
 * which also carries the sizes a streaming writer leaves out of local headers)
 * and decoded on demand. Only "stored" and "deflate" are supported, which is
 * every method Word, LibreOffice, Google Docs and pandoc write. No ZIP64, no
 * encryption: an Office file needing either is not something a reviewer sends.
 */

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

interface Entry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

/** True when the bytes begin like a ZIP archive (`PK\x03\x04`). */
export function looksLikeZip(data: Uint8Array): boolean {
  return (
    data.length >= 4 &&
    data[0] === 0x50 &&
    data[1] === 0x4b &&
    data[2] === 0x03 &&
    data[3] === 0x04
  );
}

export class ZipReader {
  private readonly entries = new Map<string, Entry>();
  private readonly view: DataView;

  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.readDirectory();
  }

  /** Names of every entry, in directory order. */
  names(): string[] {
    return [...this.entries.keys()];
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** An entry's bytes, or undefined when the archive has no such entry. */
  read(name: string): Uint8Array | undefined {
    const e = this.entries.get(name);
    if (!e) return undefined;
    const v = this.view;
    if (v.getUint32(e.localOffset, true) !== LOC_SIG) {
      throw new Error(`zip: bad local header for ${name}`);
    }
    const nameLen = v.getUint16(e.localOffset + 26, true);
    const extraLen = v.getUint16(e.localOffset + 28, true);
    const start = e.localOffset + 30 + nameLen + extraLen;
    const body = this.data.subarray(start, start + e.compressedSize);
    if (e.method === 0) return body.slice();
    if (e.method === 8) return inflateRaw(body, e.size);
    throw new Error(`zip: unsupported compression method ${e.method} for ${name}`);
  }

  /** An entry decoded as UTF-8 text, or undefined when absent. */
  readText(name: string): string | undefined {
    const bytes = this.read(name);
    return bytes ? new TextDecoder("utf-8").decode(bytes) : undefined;
  }

  private readDirectory(): void {
    const v = this.view;
    const n = this.data.length;
    // The end-of-central-directory record sits in the last 22 bytes, plus a
    // comment of up to 64 KiB; scan back for its signature.
    let eocd = -1;
    for (let i = n - 22; i >= Math.max(0, n - 22 - 0xffff); i--) {
      if (v.getUint32(i, true) === EOCD_SIG) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("zip: no end of central directory — not a ZIP file");
    const count = v.getUint16(eocd + 10, true);
    let p = v.getUint32(eocd + 16, true);
    const decoder = new TextDecoder("utf-8");
    for (let k = 0; k < count; k++) {
      if (p + 46 > n || v.getUint32(p, true) !== CEN_SIG) {
        throw new Error("zip: corrupt central directory");
      }
      const method = v.getUint16(p + 10, true);
      const compressedSize = v.getUint32(p + 20, true);
      const size = v.getUint32(p + 24, true);
      const nameLen = v.getUint16(p + 28, true);
      const extraLen = v.getUint16(p + 30, true);
      const commentLen = v.getUint16(p + 32, true);
      const localOffset = v.getUint32(p + 42, true);
      const name = decoder.decode(this.data.subarray(p + 46, p + 46 + nameLen));
      this.entries.set(name, { name, method, compressedSize, size, localOffset });
      p += 46 + nameLen + extraLen + commentLen;
    }
  }
}
