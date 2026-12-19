import * as assert from "node:assert";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import * as nodePath from "node:path";
import { constants, deflateRawSync } from "node:zlib";
import { looksLikeAsciidoc, readDocxReview } from "../core/docx/extract.js";
import { inflateRaw } from "../core/docx/inflate.js";
import { applyEdits, planAllConfident, suggestionFor } from "../core/edits/plan.js";
import { ZipReader } from "../core/docx/zip.js";
import { MemoryStorage } from "../core/host/memoryStorage.js";
import { mapAnnotations } from "../core/matching/mapper.js";
import { extractMarks, sniffReviewedFormat } from "../core/model/marks.js";
import { ReviewStore } from "../core/model/store.js";
import { testHost } from "./testHost.js";

// ── a minimal .docx writer, for fixtures ─────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Build a ZIP; `store` names entries written uncompressed. */
function zip(files: Record<string, string | Uint8Array>, store: string[] = []): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
    const stored = store.includes(name);
    const body = stored ? raw : deflateRawSync(raw);
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, body);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A piece of a paragraph: text, a comment boundary, a revision or a break. */
type Seg =
  | string
  | { start: number }
  | { end: number }
  | { ref: number }
  | { ins: string }
  | { del: string }
  | { rendered: true }
  | { br: true }
  | { insDel: string };

const run = (t: string) => `<w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;

function para(...segs: Seg[]): string {
  const inner = segs
    .map((s) => {
      if (typeof s === "string") return run(s);
      if ("start" in s) return `<w:commentRangeStart w:id="${s.start}"/>`;
      if ("end" in s) return `<w:commentRangeEnd w:id="${s.end}"/>`;
      if ("ref" in s)
        return `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${s.ref}"/></w:r>`;
      if ("ins" in s) return `<w:ins w:id="90" w:author="R"><w:r><w:t>${esc(s.ins)}</w:t></w:r></w:ins>`;
      if ("del" in s) return `<w:del w:id="91" w:author="R"><w:r><w:delText>${esc(s.del)}</w:delText></w:r></w:del>`;
      if ("rendered" in s) return `<w:r><w:lastRenderedPageBreak/><w:t></w:t></w:r>`;
      if ("insDel" in s)
        return `<w:ins w:id="92" w:author="R"><w:del w:id="93" w:author="S"><w:r><w:delText>${esc(s.insDel)}</w:delText></w:r></w:del></w:ins>`;
      return `<w:r><w:br/></w:r>`;
    })
    .join("");
  return `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>${inner}</w:p>`;
}

/** A paragraph Word records as inserted whole: its mark and its text are both tracked. */
function insertedPara(text: string): string {
  return `<w:p><w:pPr><w:rPr><w:ins w:id="94" w:author="R"/></w:rPr></w:pPr><w:ins w:id="95" w:author="R"><w:r><w:t>${esc(text)}</w:t></w:r></w:ins></w:p>`;
}

interface FixtureComment {
  id: number;
  author?: string;
  text: string;
  paraId?: string;
  parent?: string;
}

function docx(paragraphs: string[], comments: FixtureComment[] = []): Uint8Array {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const files: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    "_rels/.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?>\n<w:document ${W}>\n  <w:body>\n    ${paragraphs.join("\n    ")}\n  </w:body>\n</w:document>`,
  };
  if (comments.length) {
    files["word/_rels/document.xml.rels"] = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/><Relationship Id="rId10" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/></Relationships>`;
    files["word/comments.xml"] = `<?xml version="1.0"?><w:comments ${W} xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">${comments
      .map(
        (c) =>
          `<w:comment w:id="${c.id}" w:author="${esc(c.author ?? "Ann Editor")}" w:initials="AE"><w:p w14:paraId="${c.paraId ?? `P${c.id}`}"><w:r><w:annotationRef/></w:r>${run(c.text)}</w:p></w:comment>`
      )
      .join("")}</w:comments>`;
    files["word/commentsExtended.xml"] = `<?xml version="1.0"?><w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">${comments
      .map(
        (c) =>
          `<w15:commentEx w15:paraId="${c.paraId ?? `P${c.id}`}"${c.parent ? ` w15:paraIdParent="${c.parent}"` : ""} w15:done="0"/>`
      )
      .join("")}</w15:commentsEx>`;
  }
  return zip(files, ["[Content_Types].xml"]);
}

// ── fixtures ─────────────────────────────────────────────────────────────────

const SOURCE = [
  "= Memory Systems",
  ":toc:",
  "",
  "== Introduction",
  "",
  "Agents forget everything between sessions.",
  "A memory layer gives them continuity across conversations and tasks.",
  "Without it, every request starts from zero.",
  "",
  "== Retrieval",
  "",
  "Retrieval picks the few facts that *matter* for the current step.",
  "",
  "[source,python]",
  "----",
  "store.recall(query, limit=5)",
  "----",
].join("\n");

/** The chapter as a rendered document: no markup, paragraphs reflowed. */
function renderedDocx(): Uint8Array {
  return docx(
    [
      para("Memory Systems"),
      para("Introduction"),
      para(
        "Agents forget everything between sessions. A memory layer gives them ",
        { start: 0 },
        "continuity",
        { end: 0 },
        { ref: 0 },
        " across conversations and tasks. Without it, every request starts from zero."
      ),
      para({ rendered: true }, "Retrieval"),
      para(
        "Retrieval picks the few ",
        { del: "facts" },
        { ins: "pieces" },
        " that matter for the current step.",
        { ref: 1 }
      ),
    ],
    [
      { id: 0, text: "Is “continuity” the right word & does it fit?" },
      { id: 1, text: "Cite the benchmark here." },
      { id: 2, author: "Author", text: "Agreed, will add.", parent: "P1" },
    ]
  );
}

/** The chapter's source pasted into Word, one line per paragraph. */
function rawDocx(): Uint8Array {
  const lines = SOURCE.split("\n");
  const marked = (i: number, id: number) =>
    para({ start: id }, lines[i], { end: id }, { ref: id });
  return docx(
    lines.map((l, i) =>
      i === 3 ? marked(i, 0) : i === 11 ? marked(i, 1) : i === 13 ? marked(i, 2) : para(l)
    ),
    [
      { id: 0, text: "Rename this section." },
      { id: 1, text: "Too vague." },
      { id: 2, text: "Show the return type." },
    ]
  );
}

// ── tests ────────────────────────────────────────────────────────────────────

// @lat: [[tests#Word documents#Inflate and ZIP reading]]
describe("docx: inflate and zip", () => {
  it("decompresses what zlib compresses, at every level and strategy", () => {
    const inputs = [
      new Uint8Array(0),
      Buffer.from("a"),
      Buffer.from("hello hello hello hello hello hello"),
      Buffer.from("<w:p><w:r><w:t>x</w:t></w:r></w:p>".repeat(5000)),
      randomBytes(70000),
    ];
    for (const input of inputs) {
      for (const level of [0, 1, 6, 9]) {
        for (const strategy of [constants.Z_DEFAULT_STRATEGY, constants.Z_FIXED, constants.Z_HUFFMAN_ONLY]) {
          const packed = deflateRawSync(input, { level, strategy });
          assert.deepStrictEqual(
            Buffer.from(inflateRaw(new Uint8Array(packed), input.length)),
            Buffer.from(input),
            `level ${level} strategy ${strategy} size ${input.length}`
          );
        }
      }
    }
  });

  it("rejects corrupt deflate data instead of returning garbage", () => {
    assert.throws(() => inflateRaw(new Uint8Array([0xff, 0xff, 0xff])));
  });

  it("reads stored and deflated entries by name", () => {
    const z = new ZipReader(zip({ "a.txt": "stored", "dir/b.xml": "<x/>".repeat(100) }, ["a.txt"]));
    assert.deepStrictEqual(z.names(), ["a.txt", "dir/b.xml"]);
    assert.strictEqual(z.readText("a.txt"), "stored");
    assert.strictEqual(z.readText("dir/b.xml"), "<x/>".repeat(100));
    assert.strictEqual(z.read("missing"), undefined);
  });

  it("tells a Word document from a PDF by its bytes", () => {
    assert.strictEqual(sniffReviewedFormat(renderedDocx()), "docx");
    assert.strictEqual(sniffReviewedFormat(new TextEncoder().encode("%PDF-1.7\n")), "pdf");
    assert.strictEqual(sniffReviewedFormat(new TextEncoder().encode("plain")), undefined);
    assert.throws(() => readDocxReview(zip({ "x.txt": "no word here" })), /not a Word document/);
  });
});

// @lat: [[tests#Word documents#Comments on rendered text]]
describe("docx: comments on rendered text", () => {
  it("reads each comment with its sentence, the exact range and the thread", () => {
    const { annotations: all, rawAsciidoc } = readDocxReview(renderedDocx());
    assert.strictEqual(rawAsciidoc, false);
    const annotations = all.filter((a) => a.kind === "comment");
    assert.strictEqual(annotations.length, 2, "the reply is folded into its comment");

    const [a, b] = annotations;
    assert.strictEqual(a.kind, "comment");
    assert.strictEqual(a.author, "Ann Editor");
    assert.strictEqual(a.comment, "Is “continuity” the right word & does it fit?");
    assert.strictEqual(a.markedText, "continuity");
    assert.strictEqual(
      a.anchoredText,
      "A memory layer gives them continuity across conversations and tasks."
    );
    assert.strictEqual(a.page, 1);

    // A point comment anchors to the sentence it follows; tracked changes read
    // as the original: the deletion stays, the insertion is dropped.
    assert.strictEqual(b.markedText, undefined);
    assert.strictEqual(b.anchoredText, "Retrieval picks the few facts that matter for the current step.");
    assert.strictEqual(b.comment, "Cite the benchmark here.\n\nAuthor: Agreed, will add.");
    assert.strictEqual(b.page, 2, "Word's last rendered page break moves to page 2");
    assert.ok(a.rect[0] < b.rect[0], "reading order follows the document");
  });

  it("maps rendered-text comments onto the AsciiDoc source", async () => {
    const marks = (await extractMarks(renderedDocx())).filter((a) => a.kind === "comment");
    const items = mapAnnotations(marks, SOURCE, { threshold: 0.5 });
    assert.strictEqual(items[0].match?.startLine, 6);
    assert.strictEqual(items[1].match?.startLine, 11);
  });
});

// @lat: [[tests#Word documents#Comments on raw AsciiDoc]]
describe("docx: comments on raw AsciiDoc", () => {
  it("detects source pasted into Word and cleans quoted markup", () => {
    const { annotations, rawAsciidoc } = readDocxReview(rawDocx());
    assert.strictEqual(rawAsciidoc, true);
    const [title, vague, code] = annotations;
    assert.strictEqual(title.anchoredText, "Introduction");
    assert.strictEqual(title.markedText, "== Introduction");
    assert.strictEqual(vague.anchoredText, "Retrieval picks the few facts that *matter* for the current step.");
    assert.strictEqual(
      code.anchoredText,
      "store.recall(query, limit=5)",
      "a comment on a block attribute anchors to the block's first content line"
    );
  });

  it("maps raw-source comments to the lines they quote", () => {
    const items = mapAnnotations(readDocxReview(rawDocx()).annotations, SOURCE, { threshold: 0.5 });
    assert.deepStrictEqual(
      items.map((i) => i.match?.startLine),
      [3, 11, 15]
    );
  });

  it("does not mistake prose for source", () => {
    assert.strictEqual(looksLikeAsciidoc(["Intro", "Some prose. More prose.", "", "Ending."]), false);
    assert.strictEqual(looksLikeAsciidoc(["= T", ":toc:", "Text", "----", "x", "----"]), true);
  });
});

/** The chapter rendered, with a reviewer's tracked changes in it. */
function trackedDocx(): Uint8Array {
  return docx([
    para("Memory Systems"),
    para("Introduction"),
    para(
      "Agents forget ",
      { del: "everything " },
      "between sessions. A ",
      { ins: "long-" },
      "memory layer gives them",
      { ins: " long-term" },
      " continuity across conversations and tasks. Without it",
      { del: "," },
      " every request starts from zero.",
      { insDel: "second thoughts" }
    ),
    insertedPara("Persistence is the subject of chapter two."),
    para("Retrieval"),
    para("Retrieval picks the few fact", { del: "s" }, " that matter for the current step."),
  ]);
}

// @lat: [[tests#Word documents#Tracked changes]]
describe("docx: tracked changes", () => {
  it("turns each change into the simplest mark that can be applied", () => {
    const { annotations } = readDocxReview(trackedDocx());
    const brief = annotations.map((a) => ({
      kind: a.kind,
      marked: a.markedText,
      before: a.beforeText,
      value: a.suggestedText,
    }));
    assert.deepStrictEqual(brief, [
      { kind: "strikeout", marked: "everything", before: undefined, value: undefined },
      // Glued to the next word by a hyphen: the word is replaced, not spaced apart.
      { kind: "replace", marked: "memory", before: undefined, value: "long-memory" },
      { kind: "insert", marked: undefined, before: "A memory layer gives them", value: "long-term" },
      // A lone comma cannot be searched for: the words around it carry it.
      { kind: "replace", marked: "it, every", before: undefined, value: "it every" },
      { kind: "comment", marked: undefined, before: undefined, value: undefined },
      // Inside a word, the whole word is replaced.
      { kind: "replace", marked: "facts", before: undefined, value: "fact" },
    ]);
    const note = annotations[4];
    assert.match(note.comment, /new paragraph.*Persistence is the subject of chapter two/);
    assert.ok(note.anchoredText.startsWith("Agents forget everything"), "a new paragraph is noted on the one before it");
    assert.ok(annotations.every((a) => a.author === "R"));
    assert.ok(!annotations.some((a) => /second thoughts/.test(JSON.stringify(a))), "inserted-then-deleted text is nobody's");
  });

  it("applies every change to the source as the reviewer made it", () => {
    const items = mapAnnotations(readDocxReview(trackedDocx()).annotations, SOURCE, { threshold: 0.5 });
    assert.ok(items.every((i) => i.match), "every change found its line");
    const plan = planAllConfident(SOURCE, items, () => true);
    assert.strictEqual(plan.length, 5, "the paragraph note is left to the author");
    const after = applyEdits(SOURCE, plan.map((p) => p.edit)).replace(/ {2,}/g, " ");
    assert.ok(after.includes("Agents forget between sessions."));
    assert.ok(after.includes("A long-memory layer gives them long-term continuity across conversations and tasks."));
    assert.ok(after.includes("Without it every request starts from zero."));
    assert.ok(after.includes("Retrieval picks the few fact that *matter* for the current step."));
  });

  it("replaces through AsciiDoc markup when the source was pasted into Word", () => {
    const lines = SOURCE.split("\n");
    const doc = docx(
      lines.map((l, i) =>
        i === 11
          ? para("Retrieval picks the few facts that ", { del: "*matter*" }, { ins: "*count*" }, " for the current step.")
          : para(l)
      )
    );
    const { annotations, rawAsciidoc } = readDocxReview(doc);
    assert.strictEqual(rawAsciidoc, true);
    assert.deepStrictEqual(
      annotations.map((a) => [a.kind, a.markedText, a.suggestedText]),
      [["replace", "that *matter* for", "that *count* for"]]
    );
    const items = mapAnnotations(annotations, SOURCE, { threshold: 0.5 });
    const after = applyEdits(SOURCE, planAllConfident(SOURCE, items, () => true).map((p) => p.edit));
    assert.strictEqual(after.split("\n")[11], "Retrieval picks the few facts that *count* for the current step.");
  });

  it("prefers the recorded text over a suggestion guessed from the note", () => {
    assert.strictEqual(suggestionFor({ suggestedText: "user data", comment: "Replace with “user data”" }), "user data");
    assert.strictEqual(suggestionFor({ comment: "use: data" }), "data");
  });
});

// @lat: [[tests#Word documents#Mapping a Word document]]
describe("docx: mapping through the review store", function () {
  this.timeout(30000);

  it("maps a .docx like a PDF and keeps its extension when imported", async () => {
    const storage = new MemoryStorage();
    await storage.writeText("ch.adoc", SOURCE);
    await storage.writeBytes("Inbox/ch-review.docx", renderedDocx());
    const { host } = testHost({ storage, settings: { reviewFolder: "Eddie Reviews" } });
    const store = new ReviewStore(host);
    store.configure({ workspaceRoot: "", reviewFolder: "Eddie Reviews" });
    const s = await store.loadReview("ch.adoc", "Inbox/ch-review.docx", {
      threshold: 0.5,
      revision: { id: "rev-1", ordinal: 1 },
      importPdf: true,
    });
    await store.flush();

    assert.strictEqual(s.items.length, 3, "two comments and one tracked change");
    assert.ok(s.items.every((i) => i.match), "every mark found its line");
    const replace = s.items.find((i) => i.kind === "replace");
    assert.strictEqual(replace?.suggestedText, "pieces");

    // Read back from the sidecar alone: the exact suggestion is stored, not re-guessed.
    const again = new ReviewStore(host);
    again.configure({ workspaceRoot: "", reviewFolder: "Eddie Reviews" });
    await again.tryLoadSidecar("ch.adoc");
    const reread = again.get("ch.adoc")?.items.find((i) => i.kind === "replace");
    assert.strictEqual(reread?.suggestedText, "pieces", "the sidecar keeps the exact suggestion");
    assert.strictEqual(reread?.markedText, "facts");
    assert.strictEqual(s.mapping.id, "ch-review", "the extension is not part of the mapping's name");
    assert.match(s.pdfPath, /\.docx$/);
    assert.ok(await storage.exists(s.pdfPath));
  });

  it("still reads the sample PDF through the same entry point", async () => {
    const pdf = new Uint8Array(readFileSync(nodePath.resolve("sample/chapter-01.annotated.pdf")));
    assert.ok((await extractMarks(pdf)).length >= 2);
  });
});
