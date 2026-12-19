/**
 * Raw DEFLATE decompression (RFC 1951), synchronous and dependency-free.
 *
 * A `.docx` is a ZIP of deflated XML parts. Node's `zlib` does not exist on
 * mobile, and `DecompressionStream("deflate-raw")` is promise-only and missing
 * from older runtimes (the Node inside some VS Code builds among them), so the
 * core carries its own decoder — the same reasoning as `util/sha256.ts`.
 *
 * This follows the classic canonical-Huffman design (as in zlib's `puff.c`):
 * correct and small rather than fast. Word documents are a few hundred
 * kilobytes, which this decodes in milliseconds.
 */

/** A canonical Huffman decoding table: symbol counts per length, symbols in order. */
interface Huffman {
  counts: Uint16Array;
  symbols: Uint16Array;
}

const MAX_BITS = 15;

/** Base lengths and extra bits for length codes 257..285. */
const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
  83, 99, 115, 131, 163, 195, 227, 258,
];
const LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
  5, 5, 0,
];
/** Base distances and extra bits for distance codes 0..29. */
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513,
  769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
  11, 12, 12, 13, 13,
];
/** Order in which code-length code lengths are stored in a dynamic block. */
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function buildHuffman(lengths: ArrayLike<number>, n: number): Huffman {
  const counts = new Uint16Array(MAX_BITS + 1);
  for (let s = 0; s < n; s++) counts[lengths[s]]++;
  const offs = new Uint16Array(MAX_BITS + 1);
  for (let len = 1; len < MAX_BITS; len++) offs[len + 1] = offs[len] + counts[len];
  const symbols = new Uint16Array(n);
  for (let s = 0; s < n; s++) if (lengths[s]) symbols[offs[lengths[s]]++] = s;
  counts[0] = 0;
  return { counts, symbols };
}

let fixedLit: Huffman | undefined;
let fixedDist: Huffman | undefined;

function fixedTables(): [Huffman, Huffman] {
  if (!fixedLit || !fixedDist) {
    const l = new Uint8Array(288);
    l.fill(8, 0, 144);
    l.fill(9, 144, 256);
    l.fill(7, 256, 280);
    l.fill(8, 280, 288);
    fixedLit = buildHuffman(l, 288);
    fixedDist = buildHuffman(new Uint8Array(30).fill(5), 30);
  }
  return [fixedLit, fixedDist];
}

/** Growable output buffer. */
class Out {
  buf: Uint8Array;
  len = 0;
  constructor(hint: number) {
    this.buf = new Uint8Array(Math.max(1024, hint));
  }
  ensure(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  push(b: number): void {
    this.ensure(1);
    this.buf[this.len++] = b;
  }
}

class Inflater {
  private pos = 0;
  private bitBuf = 0;
  private bitCnt = 0;
  readonly out: Out;

  constructor(private readonly src: Uint8Array, sizeHint: number) {
    this.out = new Out(sizeHint);
  }

  private bits(need: number): number {
    let val = this.bitBuf;
    while (this.bitCnt < need) {
      if (this.pos >= this.src.length) throw new Error("inflate: unexpected end of data");
      val |= this.src[this.pos++] << this.bitCnt;
      this.bitCnt += 8;
    }
    this.bitBuf = val >>> need;
    this.bitCnt -= need;
    return val & ((1 << need) - 1);
  }

  private decode(h: Huffman): number {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= MAX_BITS; len++) {
      code |= this.bits(1);
      const count = h.counts[len];
      if (code - count < first) return h.symbols[index + (code - first)];
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error("inflate: invalid Huffman code");
  }

  private stored(): void {
    this.bitBuf = 0;
    this.bitCnt = 0;
    if (this.pos + 4 > this.src.length) throw new Error("inflate: truncated stored block");
    const len = this.src[this.pos] | (this.src[this.pos + 1] << 8);
    const nlen = this.src[this.pos + 2] | (this.src[this.pos + 3] << 8);
    if (len !== (~nlen & 0xffff)) throw new Error("inflate: corrupt stored block");
    this.pos += 4;
    if (this.pos + len > this.src.length) throw new Error("inflate: truncated stored block");
    this.out.ensure(len);
    this.out.buf.set(this.src.subarray(this.pos, this.pos + len), this.out.len);
    this.out.len += len;
    this.pos += len;
  }

  private codes(lit: Huffman, dist: Huffman): void {
    const out = this.out;
    for (;;) {
      const sym = this.decode(lit);
      if (sym < 256) {
        out.push(sym);
        continue;
      }
      if (sym === 256) return;
      const li = sym - 257;
      if (li >= 29) throw new Error("inflate: invalid length code");
      const len = LEN_BASE[li] + this.bits(LEN_EXTRA[li]);
      const di = this.decode(dist);
      if (di >= 30) throw new Error("inflate: invalid distance code");
      const d = DIST_BASE[di] + this.bits(DIST_EXTRA[di]);
      if (d > out.len) throw new Error("inflate: distance too far back");
      out.ensure(len);
      // Byte by byte: an overlapping copy (d < len) repeats a run on purpose.
      for (let i = 0; i < len; i++) {
        out.buf[out.len] = out.buf[out.len - d];
        out.len++;
      }
    }
  }

  private dynamic(): void {
    const nlen = this.bits(5) + 257;
    const ndist = this.bits(5) + 1;
    const ncode = this.bits(4) + 4;
    if (nlen > 286 || ndist > 30) throw new Error("inflate: bad dynamic block counts");
    const clLens = new Uint8Array(19);
    for (let i = 0; i < ncode; i++) clLens[CL_ORDER[i]] = this.bits(3);
    const cl = buildHuffman(clLens, 19);

    const lengths = new Uint8Array(nlen + ndist);
    let i = 0;
    while (i < nlen + ndist) {
      const sym = this.decode(cl);
      if (sym < 16) {
        lengths[i++] = sym;
        continue;
      }
      let rep: number;
      let val = 0;
      if (sym === 16) {
        if (i === 0) throw new Error("inflate: repeat with no previous length");
        val = lengths[i - 1];
        rep = 3 + this.bits(2);
      } else if (sym === 17) {
        rep = 3 + this.bits(3);
      } else {
        rep = 11 + this.bits(7);
      }
      if (i + rep > nlen + ndist) throw new Error("inflate: too many lengths");
      while (rep--) lengths[i++] = val;
    }
    if (lengths[256] === 0) throw new Error("inflate: no end-of-block code");
    const lit = buildHuffman(lengths.subarray(0, nlen), nlen);
    const dist = buildHuffman(lengths.subarray(nlen), ndist);
    this.codes(lit, dist);
  }

  run(): Uint8Array {
    let last: number;
    do {
      last = this.bits(1);
      const type = this.bits(2);
      if (type === 0) this.stored();
      else if (type === 1) {
        const [lit, dist] = fixedTables();
        this.codes(lit, dist);
      } else if (type === 2) this.dynamic();
      else throw new Error("inflate: invalid block type");
    } while (!last);
    return this.out.buf.slice(0, this.out.len);
  }
}

/**
 * Decompress a raw DEFLATE stream (no zlib or gzip header). `sizeHint`, when
 * known (a ZIP entry records it), sizes the output buffer once.
 */
export function inflateRaw(data: Uint8Array, sizeHint = 0): Uint8Array {
  return new Inflater(data, sizeHint || data.length * 4).run();
}
