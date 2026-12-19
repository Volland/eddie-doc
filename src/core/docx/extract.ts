import {
  commentLineFlags,
  isStructuralLine,
  stripLeadMarkers,
} from "../matching/normalize.js";
import type { RawAnnotation } from "../model/types.js";
import { scanXml } from "./xml.js";
import { ZipReader } from "./zip.js";

/**
 * Review comments from a Word document (`.docx`).
 *
 * A reviewer who works in Word, or in anything that saves to it (Google Docs,
 * LibreOffice, Pages), leaves comments anchored to a range of text. The
 * document they commented is one of two things, and both map back onto the
 * AsciiDoc source the same way a PDF does:
 *
 * - **Raw AsciiDoc**: the source itself, pasted or opened in Word, one source
 *   line per paragraph. A comment quotes markup (`== Title`, `*bold*`,
 *   `[source,java]`), so the quoted lines are cleaned the way the matcher
 *   tokenizes source lines, and a comment sitting on a line with no prose (a
 *   block attribute, a delimiter) anchors to the next line that has some.
 * - **Rendered text**: the output of the AsciiDoc toolchain (through DocBook
 *   and pandoc, or exported from an HTML render). A comment quotes prose, as a
 *   PDF highlight does, and is anchored by the sentence it sits in.
 *
 * Which one it is gets detected from the document's own lines.
 *
 * Tracked changes are read as the text the reviewer started from: deletions are
 * kept and insertions dropped, because the source still says what was deleted
 * and never said what was inserted.
 */

/** What a Word document yields, before mapping. */
export interface DocxReview {
  /** One raw annotation per top-level comment, in document order. */
  annotations: RawAnnotation[];
  /** True when the document's paragraphs are AsciiDoc source, not rendered text. */
  rawAsciidoc: boolean;
}

/** A position in the document's flattened text, with the page it fell on. */
interface Pos {
  offset: number;
  /** Page counted from Word's last-render page breaks. */
  rendered: number;
  /** Page counted from explicit page breaks only. */
  explicit: number;
}

interface WordComment {
  id: string;
  author?: string;
  body: string;
  /** `w14:paraId` of the comment's last paragraph: how replies point at it. */
  paraId?: string;
}

/**
 * One tracked change. A deletion covers `from..to` of the document text, which
 * still holds the deleted words; an insertion sits at `from` and its words are
 * kept apart, in `text`, because the source never had them.
 */
interface Revision {
  kind: "del" | "ins";
  id: string;
  author?: string;
  from: number;
  to: number;
  text: string;
  pos: Pos;
}

interface Body {
  /** The whole document as text, as it was before any tracked change: paragraphs and line breaks are `\n`. */
  text: string;
  starts: Map<string, Pos>;
  ends: Map<string, Pos>;
  refs: Map<string, Pos>;
  /** Tracked changes, in document order. */
  revisions: Revision[];
  /** Did Word record where pages broke the last time it laid the file out? */
  hasRenderedBreaks: boolean;
}

// ── package parts ────────────────────────────────────────────────────────────

function dirOf(part: string): string {
  const i = part.lastIndexOf("/");
  return i < 0 ? "" : part.slice(0, i + 1);
}

function resolvePart(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (dirOf(base) + target).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p && p !== ".") out.push(p);
  }
  return out.join("/");
}

/** Relationship targets of `part`, keyed by the last segment of their type. */
function relationships(zip: ZipReader, part: string): Map<string, string> {
  const relsPath = `${dirOf(part)}_rels/${part.slice(dirOf(part).length)}.rels`;
  const xml = zip.readText(relsPath);
  const out = new Map<string, string>();
  if (!xml) return out;
  for (const t of scanXml(xml)) {
    if (t.type !== "open" || t.name !== "Relationship") continue;
    const type = (t.attrs.Type ?? "").split("/").pop() ?? "";
    if (t.attrs.TargetMode === "External" || !t.attrs.Target) continue;
    if (!out.has(type)) out.set(type, resolvePart(part, t.attrs.Target));
  }
  return out;
}

function mainPart(zip: ZipReader): string {
  const rels = relationships(zip, "");
  const main = rels.get("officeDocument");
  if (main && zip.has(main)) return main;
  if (zip.has("word/document.xml")) return "word/document.xml";
  throw new Error("not a Word document: no word/document.xml in the package");
}

// ── document body ────────────────────────────────────────────────────────────

function readBody(xml: string): Body {
  let text = "";
  let rendered = 1;
  let explicit = 1;
  let hasRenderedBreaks = false;
  let inText = false;
  let runDepth = 0;
  const starts = new Map<string, Pos>();
  const ends = new Map<string, Pos>();
  const refs = new Map<string, Pos>();
  const revisions: Revision[] = [];
  /** Open insertions (or moves-to), innermost last: their text is the source's future, not its past. */
  const inserting: Revision[] = [];
  /** Open deletions (or moves-from): their text stays in `text`, as the source still has it. */
  const deleting: Revision[] = [];
  const here = (): Pos => ({ offset: text.length, rendered, explicit });
  const emit = (s: string) => {
    // Inserted and then deleted (or the reverse): in neither the source nor the revision.
    if (inserting.length && deleting.length) return;
    if (inserting.length) inserting[inserting.length - 1].text += s;
    else text += s;
  };
  const open = (kind: Revision["kind"], attrs: Record<string, string>): Revision => ({
    kind,
    id: attrs["w:id"] ?? String(revisions.length),
    author: attrs["w:author"]?.trim() || undefined,
    from: text.length,
    to: text.length,
    text: "",
    pos: here(),
  });

  for (const t of scanXml(xml)) {
    if (t.type === "text") {
      if (inText) emit(t.text);
      continue;
    }
    if (t.type === "close") {
      switch (t.name) {
        case "w:t":
        case "w:delText":
          inText = false;
          break;
        case "w:r":
          runDepth = Math.max(0, runDepth - 1);
          break;
        case "w:ins":
        case "w:moveTo": {
          const r = inserting.pop();
          // Content inserted inside a deletion was never in the source either way.
          if (r && !deleting.length) revisions.push(r);
          break;
        }
        case "w:del":
        case "w:moveFrom": {
          const r = deleting.pop();
          if (r && !inserting.length) {
            r.to = text.length;
            r.text = text.slice(r.from, r.to);
            revisions.push(r);
          }
          break;
        }
        case "w:p":
          text += "\n";
          break;
      }
      continue;
    }
    const { name, attrs, selfClosing } = t;
    switch (name) {
      case "w:t":
      case "w:delText":
        inText = !selfClosing;
        break;
      case "w:r":
        if (!selfClosing) runDepth++;
        break;
      // A self-closing w:ins or w:del is a revision mark on a paragraph mark
      // (a paragraph split or joined), not a container of changed text.
      case "w:ins":
      case "w:moveTo":
        if (!selfClosing) inserting.push(open("ins", attrs));
        break;
      case "w:del":
      case "w:moveFrom":
        if (!selfClosing) deleting.push(open("del", attrs));
        break;
      case "w:tab":
        // Outside a run, w:tab is a tab-stop definition in paragraph properties.
        if (runDepth > 0) emit("\t");
        break;
      case "w:br":
        if (runDepth === 0) break;
        if (attrs["w:type"] === "page") explicit++;
        else if (attrs["w:type"] !== "column") emit("\n");
        break;
      case "w:cr":
        if (runDepth > 0) emit("\n");
        break;
      case "w:noBreakHyphen":
        if (runDepth > 0) emit("-");
        break;
      case "w:pageBreakBefore":
        if (attrs["w:val"] !== "0" && attrs["w:val"] !== "false") explicit++;
        break;
      case "w:lastRenderedPageBreak":
        rendered++;
        hasRenderedBreaks = true;
        break;
      case "w:commentRangeStart":
        if (attrs["w:id"] != null) starts.set(attrs["w:id"], here());
        break;
      case "w:commentRangeEnd":
        if (attrs["w:id"] != null) ends.set(attrs["w:id"], here());
        break;
      case "w:commentReference":
        if (attrs["w:id"] != null) refs.set(attrs["w:id"], here());
        break;
    }
  }
  revisions.sort((a, b) => a.from - b.from);
  return { text, starts, ends, refs, revisions, hasRenderedBreaks };
}

// ── comments part ────────────────────────────────────────────────────────────

function readComments(xml: string): WordComment[] {
  const out: WordComment[] = [];
  let cur: (WordComment & { paras: string[] }) | undefined;
  let para: string | undefined;
  let inText = false;
  for (const t of scanXml(xml)) {
    if (t.type === "text") {
      if (cur && para !== undefined && inText) para += t.text;
      continue;
    }
    if (t.type === "open") {
      if (t.name === "w:comment" && !t.selfClosing) {
        cur = {
          id: t.attrs["w:id"] ?? String(out.length),
          author: t.attrs["w:author"]?.trim() || undefined,
          body: "",
          paras: [],
        };
      } else if (cur && t.name === "w:p" && !t.selfClosing) {
        para = "";
        cur.paraId = t.attrs["w14:paraId"] ?? cur.paraId;
      } else if (cur && t.name === "w:t") {
        inText = !t.selfClosing;
      } else if (cur && para !== undefined && (t.name === "w:tab" || t.name === "w:br")) {
        para += " ";
      }
      continue;
    }
    if (t.name === "w:t") inText = false;
    else if (t.name === "w:p" && cur && para !== undefined) {
      cur.paras.push(para.trim());
      para = undefined;
    } else if (t.name === "w:comment" && cur) {
      const { paras, ...c } = cur;
      out.push({ ...c, body: paras.filter(Boolean).join("\n").trim() });
      cur = undefined;
    }
  }
  return out;
}

/** paraId → the paraId it replies to, from `commentsExtended.xml`. */
function readReplyParents(xml: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!xml) return out;
  for (const t of scanXml(xml)) {
    if (t.type !== "open" || t.name !== "w15:commentEx") continue;
    const id = t.attrs["w15:paraId"];
    const parent = t.attrs["w15:paraIdParent"];
    if (id && parent) out.set(id, parent);
  }
  return out;
}

// ── raw AsciiDoc detection ───────────────────────────────────────────────────

/** Lines only AsciiDoc source has: a rendered document never shows them. */
const ADOC_SIGNALS: RegExp[] = [
  /^={1,6} \S/, // section title
  /^\[[^\]]*\]$/, // block attribute line
  /^(-{4,}|={4,}|\.{4,}|\*{4,}|_{4,}|\+{4,}|\/{4,})$/, // block delimiter
  /^:[\w-]+!?:( |$)/, // attribute entry
  /^(include|image|ifdef|ifndef|endif|video|audio)::/, // block macro
  /^(NOTE|TIP|IMPORTANT|WARNING|CAUTION): /, // admonition paragraph
  /^\|===$/, // table delimiter
  /\bxref:\S*\[|<<[\w#:.-]+(,[^>]*)?>>|\blink:\S+\[/, // cross references
];

/**
 * Does this text read as AsciiDoc source? Two or more unmistakable source
 * lines, making up at least one in twenty, is the bar: a rendered document has
 * none, while a pasted chapter has a title, attributes and delimiters.
 */
export function looksLikeAsciidoc(lines: string[]): boolean {
  let signals = 0;
  let nonEmpty = 0;
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    nonEmpty++;
    if (ADOC_SIGNALS.some((re) => re.test(l))) signals++;
  }
  return signals >= 2 && signals / Math.max(1, nonEmpty) >= 0.05;
}

// ── anchoring ────────────────────────────────────────────────────────────────

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
const wordCount = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;

/** Minimum words a rendered-text anchor should carry to match reliably. */
const MIN_ANCHOR_WORDS = 8;

class Lines {
  readonly lines: string[];
  /** Offset in the flattened text where each line starts. */
  readonly starts: number[];

  constructor(text: string) {
    this.lines = text.split("\n");
    this.starts = [];
    let off = 0;
    for (const l of this.lines) {
      this.starts.push(off);
      off += l.length + 1;
    }
  }

  /** Index of the line holding `offset`. */
  at(offset: number): number {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}

/**
 * The sentence(s) of `line` covering columns `a..b`, widened by neighbouring
 * sentences until there are enough words to match on. Rendered paragraphs can
 * run to hundreds of words; the sentence around a comment is what a PDF
 * highlight's line would have given, and it matches one-sentence-per-line
 * sources exactly.
 */
function sentenceWindow(line: string, a: number, b: number): string {
  const bounds = [0];
  const re = /[.!?…]+["'”’»)\]]*\s+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) bounds.push(m.index + m[0].length);
  bounds.push(line.length);
  let s = 0;
  let e = bounds.length - 1;
  for (let i = 0; i < bounds.length; i++) if (bounds[i] <= a) s = i;
  for (let i = bounds.length - 1; i >= 0; i--) if (bounds[i] >= b) e = i;
  if (e <= s) e = Math.min(bounds.length - 1, s + 1);
  while (wordCount(line.slice(bounds[s], bounds[e])) < MIN_ANCHOR_WORDS) {
    if (e < bounds.length - 1) e++;
    else if (s > 0) s--;
    else break;
  }
  return collapse(line.slice(bounds[s], bounds[e]));
}

class Anchorer {
  private readonly ls: Lines;
  private readonly commentFlags: boolean[];

  constructor(text: string, private readonly raw: boolean) {
    this.ls = new Lines(text);
    this.commentFlags = raw ? commentLineFlags(this.ls.lines) : [];
  }

  /** The nearest line above `offset`'s line that has words in it, as anchor text. */
  previousLine(offset: number): string {
    for (let i = this.ls.at(offset) - 1; i >= 0; i--) {
      const p = this.raw ? this.prose(i) : collapse(this.ls.lines[i]);
      if (wordCount(p) > 0) return p;
    }
    return "";
  }

  /** The prose a raw-AsciiDoc line contributes to matching, or "" for none. */
  private prose(i: number): string {
    const line = this.ls.lines[i];
    if (this.commentFlags[i] || isStructuralLine(line)) return "";
    return collapse(stripLeadMarkers(line));
  }

  /**
   * Anchor text for the range `from..to`. A point (`from === to`) is taken to
   * follow the sentence it is about, as a comment's reference mark does, unless
   * `atPoint` says it sits inside the text, as an insertion does.
   */
  anchor(from: number, to: number, atPoint = false): string {
    const first = this.ls.at(from);
    // A range ending exactly at the start of a line does not include that line.
    const last = Math.max(first, this.ls.at(to > from ? to - 1 : to));
    if (this.raw) {
      const pieces: string[] = [];
      for (let i = first; i <= last; i++) {
        const p = this.prose(i);
        if (p) pieces.push(p);
      }
      if (pieces.length) return pieces.join(" ");
      // A comment on `[source,java]` or `----` is about the block it opens.
      for (let i = last + 1; i < Math.min(this.ls.lines.length, last + 12); i++) {
        const p = this.prose(i);
        if (p) return p;
      }
      return collapse(this.ls.lines.slice(first, last + 1).join(" "));
    }
    if (first !== last) {
      return collapse(this.ls.lines.slice(first, last + 1).join(" "));
    }
    const line = this.ls.lines[first];
    const col = (o: number) => Math.max(0, Math.min(line.length, o - this.ls.starts[first]));
    // A point comment's reference usually follows the sentence it is about.
    const a = to > from || atPoint ? col(from) : Math.max(0, col(from) - 1);
    const b = to > from ? col(to) : a;
    return sentenceWindow(line, a, b);
  }
}

// ── tracked changes ──────────────────────────────────────────────────────────

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
const hasWords = (s: string) => /[\p{L}\p{N}]/u.test(s);

/**
 * Words immediately left of `offset`, at most `n`, from its own sentence on its
 * own line: the sentence is what the mark is anchored by, so these words are
 * found in the source lines the mark lands on.
 */
function wordsBefore(text: string, offset: number, n: number): string {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  let left = text.slice(lineStart, offset);
  const re = /[.!?…]+["'”’»)\]]*\s+/g;
  let cut = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(left))) cut = m.index + m[0].length;
  left = left.slice(cut);
  const words = left.trim().split(/\s+/).filter(Boolean);
  return hasWords(left) ? words.slice(-n).join(" ") : "";
}

/** Move `i` left over word characters on the same line. */
function wordStart(text: string, i: number): number {
  while (i > 0 && isWordChar(text[i - 1])) i--;
  return i;
}

/** Move `i` right over word characters on the same line. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWordChar(text[i])) i++;
  return i;
}

/** A tracked change, classified, before it becomes a raw annotation. */
interface ChangeMark {
  kind: "strikeout" | "insert" | "replace" | "comment";
  id: string;
  author?: string;
  pos: Pos;
  /** Where it is in the document text, for anchoring and order. */
  from: number;
  to: number;
  markedText?: string;
  beforeText?: string;
  suggestedText?: string;
  comment: string;
  /** Anchor to the paragraph before rather than the change's own place. */
  anchorBefore?: boolean;
}

/**
 * Group contiguous tracked changes by one author and classify each group as the
 * simplest mark that is safe to apply to the source.
 *
 * Edits are located in the source by their words, so every mark is cut on word
 * boundaries: a change inside a word ("facts" → "fact"), or one that only adds
 * or removes punctuation, becomes a replacement of the whole word, never a
 * search for a lone "s" or ",". A deletion of whole words is a strikeout; an
 * insertion after a word is an insert placed by the words before it; anything
 * else, a deletion next to an insertion included, is a replacement.
 *
 * An inserted paragraph of its own cannot be placed by words on its line, and a
 * bulk insert would join it to the paragraph above, so it is reported as a note
 * on that paragraph for the author to place by hand.
 */
function classifyRevisions(text: string, revisions: Revision[]): ChangeMark[] {
  const groups: Revision[][] = [];
  for (const r of revisions) {
    const g = groups[groups.length - 1];
    const last = g?.[g.length - 1];
    const end = last ? (last.kind === "del" ? last.to : last.from) : -1;
    if (g && last && r.from === end && r.author === last.author) g.push(r);
    else groups.push([r]);
  }

  const out: ChangeMark[] = [];
  for (const g of groups) {
    const from = g[0].from;
    const to = Math.max(...g.map((r) => (r.kind === "del" ? r.to : r.from)));
    const original = text.slice(from, to);
    const revised = g.map((r) => (r.kind === "ins" ? r.text : "")).join("");
    if (original === revised) continue;
    // Paragraph splits and joins carry no words to edit.
    if (!hasWords(original) && !hasWords(revised) && /\n/.test(original + revised)) continue;

    const base = {
      id: `docx-${g[0].kind}${g[0].id}`,
      author: g[0].author,
      pos: g[0].pos,
      from,
      to,
    };
    const lineStart = text.lastIndexOf("\n", from - 1) + 1;
    const lineEnd = text.indexOf("\n", to) < 0 ? text.length : text.indexOf("\n", to);
    const lineText = text.slice(lineStart, lineEnd);

    // A whole new paragraph: nothing on its line to place it by.
    if (!original && !lineText.trim() && revised.trim()) {
      out.push({
        ...base,
        kind: "comment",
        comment: `Insert a new paragraph after this one: “${collapse(revised)}”`,
        anchorBefore: true,
      });
      continue;
    }

    // Cut the change on word boundaries: a change touching a word with no
    // space between ("fact|s", "well-|structured", "it|,") takes the word.
    const solid = (c: string | undefined) => c !== undefined && !/\s/.test(c);
    let s = from;
    let e = to;
    if (isWordChar(text[from - 1]) && (solid(original[0]) || solid(revised[0]))) {
      s = wordStart(text, from);
    }
    if (
      isWordChar(text[to]) &&
      (solid(original[original.length - 1]) || solid(revised[revised.length - 1]))
    ) {
      e = wordEnd(text, to);
    }

    // A plain insertion between words: placed by the words before it.
    if (s === from && e === to && !original && hasWords(revised)) {
      const before = wordsBefore(text, from, 6);
      if (before) {
        const value = collapse(revised);
        out.push({
          ...base,
          kind: "insert",
          beforeText: before,
          suggestedText: value,
          comment: `Insert “${value}”`,
        });
        continue;
      }
    }

    // The source is searched by words, and a search drops punctuation at the
    // edges (`it,` is found as `it`). Widen until both edges are words, so the
    // punctuation being changed lies inside the range that gets replaced.
    const lead = (i: number) => {
      while (i > lineStart && /[^\S\n]/.test(text[i - 1])) i--;
      return i;
    };
    const trail = (i: number) => {
      while (i < lineEnd && /[^\S\n]/.test(text[i])) i++;
      return i;
    };
    if (s === e || !isWordChar(text.slice(s, e).trimStart()[0])) {
      const p = lead(s);
      if (isWordChar(text[p - 1])) s = wordStart(text, p);
      else if (s === e) {
        const n = trail(e);
        if (isWordChar(text[n])) e = wordEnd(text, n);
      }
    }
    if (s < e && !isWordChar(text.slice(s, e).trimEnd().slice(-1))) {
      const n = trail(e);
      if (isWordChar(text[n])) e = wordEnd(text, n);
    }

    const marked = collapse(text.slice(s, from) + original + text.slice(to, e));
    const value = collapse(text.slice(s, from) + revised + text.slice(to, e));
    if (!hasWords(marked) || marked === value) continue;
    if (!value) {
      out.push({ ...base, kind: "strikeout", markedText: marked, comment: "", from: s, to: e });
      continue;
    }
    out.push({
      ...base,
      kind: "replace",
      markedText: marked,
      suggestedText: value,
      comment: `Replace with “${value}”`,
      from: s,
      to: e,
    });
  }
  return out;
}

// ── entry points ─────────────────────────────────────────────────────────────

/**
 * Read a Word document's comments, each with the text it was anchored to, and
 * whether the document is AsciiDoc source or rendered text.
 */
export function readDocxReview(data: Uint8Array): DocxReview {
  const zip = new ZipReader(data);
  const main = mainPart(zip);
  const docXml = zip.readText(main);
  if (docXml == null) throw new Error(`not a Word document: ${main} is missing`);
  const rels = relationships(zip, main);
  const commentsPart = rels.get("comments") ?? resolvePart(main, "comments.xml");
  const extendedPart =
    rels.get("commentsExtended") ?? resolvePart(main, "commentsExtended.xml");

  const body = readBody(docXml);
  const rawAsciidoc = looksLikeAsciidoc(body.text.split("\n"));
  const commentsXml = zip.readText(commentsPart);
  const comments = commentsXml ? readComments(commentsXml) : [];
  const parents = readReplyParents(zip.readText(extendedPart));

  // Fold replies into the comment that opened the thread: the PDF path drops
  // reply annotations, but a Word thread is the reviewer's own discussion and
  // reads as part of the remark.
  const byParaId = new Map<string, WordComment>();
  for (const c of comments) if (c.paraId) byParaId.set(c.paraId, c);
  const rootOf = (c: WordComment): WordComment => {
    let cur = c;
    for (let hops = 0; hops < 32; hops++) {
      const parentId = cur.paraId ? parents.get(cur.paraId) : undefined;
      const parent = parentId ? byParaId.get(parentId) : undefined;
      if (!parent || parent === cur) break;
      cur = parent;
    }
    return cur;
  };
  const replies = new Map<WordComment, WordComment[]>();
  const roots: WordComment[] = [];
  for (const c of comments) {
    const root = rootOf(c);
    if (root === c) roots.push(c);
    else replies.set(root, [...(replies.get(root) ?? []), c]);
  }

  const anchorer = new Anchorer(body.text, rawAsciidoc);
  const page = (p: Pos | undefined) =>
    p ? (body.hasRenderedBreaks ? p.rendered : p.explicit) : 1;

  const out: Array<{ a: RawAnnotation; order: number }> = [];

  for (const c of classifyRevisions(body.text, body.revisions)) {
    const anchoredText = c.anchorBefore
      ? anchorer.previousLine(c.from)
      : anchorer.anchor(c.from, c.to, true);
    if (!anchoredText && !c.comment) continue;
    out.push({
      order: c.from,
      a: {
        id: c.id,
        kind: c.kind,
        page: page(c.pos),
        comment: c.comment,
        anchoredText,
        markedText: c.markedText,
        beforeText: c.beforeText,
        suggestedText: c.suggestedText,
        author: c.author,
        rect: [c.from, 0, c.from, 0],
      },
    });
  }
  for (const c of roots) {
    const start = body.starts.get(c.id);
    const end = body.ends.get(c.id);
    const ref = body.refs.get(c.id);
    const at = start ?? ref;

    let anchoredText = "";
    let markedText: string | undefined;
    if (at) {
      const from = at.offset;
      const to = start && end && end.offset > start.offset ? end.offset : from;
      anchoredText = anchorer.anchor(from, to);
      if (to > from) markedText = collapse(body.text.slice(from, to)) || undefined;
    }

    const thread = (replies.get(c) ?? [])
      .filter((r) => r.body)
      .map((r) => `${r.author ?? "Reply"}: ${r.body}`);
    const comment = [c.body, ...thread].filter(Boolean).join("\n\n");
    if (!anchoredText && !comment) continue;

    const offset = at?.offset ?? body.text.length;
    out.push({
      order: offset,
      a: {
      id: `docx-c${c.id}`,
      kind: "comment",
      page: page(at),
      comment,
      anchoredText,
      markedText,
      author: c.author,
      // A Word document has no page geometry. The rectangle carries the
      // comment's character offset so reading order (page, then rect) is
      // document order; a zero-area box is never drawn as a PDF region.
      rect: [offset, 0, offset, 0],
      },
    });
  }
  out.sort((x, y) => x.order - y.order);
  return { annotations: out.map((x) => x.a), rawAsciidoc };
}

/** Extract a Word document's review comments as raw annotations. */
export function extractDocxComments(data: Uint8Array): RawAnnotation[] {
  return readDocxReview(data).annotations;
}
