/** Domain model shared by the PDF-extraction, matching, and UI layers. */

/** Normalized annotation kinds we care about, derived from PDF subtypes. */
export type AnnotationKind =
  | "highlight"
  | "strikeout"
  | "underline"
  | "comment" // sticky note / popup text
  | "insert" // caret: proposed insertion
  | "replace" // strike + inserted text
  | "other";

/** A raw annotation as pulled from the PDF, before mapping to source. */
export interface RawAnnotation {
  /** Stable id, derived from page + geometry so re-runs keep the same ids. */
  id: string;
  kind: AnnotationKind;
  /** 1-based page number in the PDF. */
  page: number;
  /** The editor's comment body, if any. */
  comment: string;
  /** Text physically under the markup (highlight/strikeout/underline). */
  anchoredText: string;
  /**
   * The tightly-bounded text actually inside the markup quads — narrower than
   * `anchoredText`, which over-captures a full line for robust matching. Used
   * for character-level edits (precise delete / replace).
   */
  markedText?: string;
  /**
   * For caret/insert marks: the text on the same line to the LEFT of the caret,
   * used to place an insertion at the exact character offset.
   */
  beforeText?: string;
  /**
   * The exact text the reviewer's tool recorded as the replacement (for
   * `replace`) or the insertion (for `insert`) — a Word tracked change, say.
   * When present it is used as written; otherwise a suggestion is guessed from
   * the comment (see `suggestionFor` in `edits/plan.ts`).
   */
  suggestedText?: string;
  /** Author, if the PDF records it. */
  author?: string;
  /** Annotation rectangle [x1,y1,x2,y2] in PDF points (bottom-left origin). */
  rect: [number, number, number, number];
}

/**
 * How a match was produced, in descending order of trust.
 *
 * The first three are *deterministic* — they resolve an identity that was
 * recorded in the source, so they are not similarity scores at all and always
 * beat the searching tiers below them:
 * - `marker`      — an `// eddie:<id>` comment line was found in the source.
 * - `blockId`     — the enclosing `[#id]` AsciiDoc block was found.
 * - `fingerprint` — the enclosing block hashed to the value recorded at map time.
 *
 * The rest search for similar text and can be wrong:
 * - `fuzzy`    — token/bigram window match.
 * - `semantic` — embedding similarity (opt-in, needs Ollama).
 * - `lexical`  — character-trigram containment.
 */
export type MatchMethod =
  | "marker"
  | "blockId"
  | "fingerprint"
  | "fuzzy"
  | "semantic"
  | "lexical";

/** Methods that resolve a recorded identity rather than guessing by similarity. */
export const DETERMINISTIC_METHODS: readonly MatchMethod[] = [
  "marker",
  "blockId",
  "fingerprint",
];

/** True when `method` resolved a recorded identity, so its score is not a guess. */
export function isDeterministic(method: MatchMethod | undefined): boolean {
  return method !== undefined && DETERMINISTIC_METHODS.includes(method);
}

/** Result of matching a raw annotation against the AsciiDoc source. */
export interface Match {
  /** 0-based start line in the source document. */
  startLine: number;
  /** 0-based end line (inclusive). */
  endLine: number;
  /** 0-1 similarity of the best matched span. 1 for deterministic methods. */
  score: number;
  /** The source text span that matched (for display / debugging). */
  sourceExcerpt: string;
  /** How the match was produced. See {@link MatchMethod}. */
  method?: MatchMethod;
}

/** One entry in an item's reply thread — the author answering the editor. */
export interface Reply {
  /** Stable id so an edit or delete addresses exactly one reply. */
  id: string;
  /** Display name of the replier. */
  author: string;
  /** ISO-8601 creation timestamp. */
  createdAt: string;
  /** The reply text. */
  body: string;
}

/**
 * A durable, edit-resistant binding of an item to a place in the source.
 *
 * Line numbers go stale the moment someone edits outside the extension, and
 * matching the editor's (now-outdated) PDF text against rewritten prose is
 * unreliable — it is what produces sub-0.7 scores and wrong anchors. This block
 * records identities that *travel with the text itself*, so re-mapping can
 * resolve them instead of searching. Populated by the anchor command; every
 * field is optional because an un-anchored session has none of them.
 */
/**
 * A span identified by what it says and what surrounds it — the W3C
 * `TextQuoteSelector` (`docs/FORMAT.md` names that alignment).
 *
 * A marker says which paragraph; this says which words inside it. Storing the
 * words rather than an offset is what makes it durable: an offset is invalid
 * after the first edit on the line, while the words survive everything except
 * rewriting the words.
 */
export interface QuoteSelector {
  /** The text the mark is actually about. */
  exact: string;
  /** A short run of text immediately before it, to settle repeated wording. */
  prefix?: string;
  /** A short run of text immediately after it. */
  suffix?: string;
}

export interface SourceAnchor {
  /** Id of the `// eddie:<id>` marker comment injected into the source. */
  marker?: string;
  /** Id of the enclosing AsciiDoc block (`[#ch04-figure-anatomy]`), if any. */
  blockId?: string;
  /** Truncated SHA-256 of the normalized enclosing block text at anchor time. */
  blockFingerprint?: string;
  /** A few normalized words before the anchored block, for last-ditch matching. */
  contextBefore?: string;
  /** A few normalized words after the anchored block. */
  contextAfter?: string;
  /**
   * The span within the block the mark is actually about.
   *
   * The tiers above find the paragraph; this finds the sentence inside it. The
   * split matters: matching a phrase against a whole chapter is the search that
   * produces confident wrong answers, while matching it against one paragraph
   * that is already known to be the right one is a small, bounded problem.
   */
  selector?: QuoteSelector;
}

/** A fully-resolved review item: annotation + where it lives in source + state. */
export interface ReviewItem extends RawAnnotation {
  match: Match | null;
  resolved: boolean;
  /** Set when the user manually re-links; overrides the fuzzy match. */
  manualLine?: number;
  /**
   * User has vouched for this link (manual re-select, or accepted a low-
   * confidence/semantic auto-match). Keeps it out of the "Needs review" group.
   */
  confirmed?: boolean;
  /**
   * The text this item was linked to is no longer recognisable: its anchor no
   * longer resolves, or re-matching now scores materially worse than when the
   * link was made. The item keeps its last known position — moving it on a
   * degraded match is how a mark ends up confidently pointing at the wrong
   * paragraph — and is routed to "Needs review" for a human to judge, with the
   * editor's original words beside it. Vouching for it (Confirm Match) or
   * re-linking it by hand clears the flag; it is a conclusion about the current
   * text, so every re-map re-decides it.
   */
  stale?: boolean;
  note?: string;
  /** The author's reply thread under this annotation, oldest first. */
  replies?: Reply[];
  /** Durable source binding that survives edits made outside the extension. */
  anchor?: SourceAnchor;
  /**
   * This remark's number within its mapping, `3` in `#3 VP`. Assigned once and
   * kept: it is how the remark is quoted, so it never moves (`model/numbering.ts`).
   */
  number?: number;
  /** Initials of whoever made the mark, `VP` in `#3 VP`. */
  initials?: string;
  /**
   * Which of the mapping's added PDFs this mark came from, by
   * {@link PdfSource.id}. Absent for marks from the mapping's own PDF.
   */
  pdfId?: string;
}

/**
 * A further PDF whose marks were added to an existing mapping — a second
 * editor's copy, or the same editor's copy sent again with more marks on it.
 * Its items carry this id in {@link ReviewItem.pdfId}.
 */
export interface PdfSource {
  /** `pdf-2`, `pdf-3`… Unique within the mapping; the primary PDF is implicitly first. */
  id: string;
  /** Absolute path in memory; stored relative to the sidecar. */
  path: string;
  role: PdfRole;
  imported?: boolean;
  importedFrom?: string;
  /** SHA-256 of the PDF when its marks were added — how a re-add is recognised. */
  sha256?: string;
  annotationCount?: number;
  /** ISO-8601 time the PDF was added to the mapping. */
  addedAt?: string;
  /** Where these marks came from, when it differs from the mapping's. */
  origin?: string;
  /** The person who made these marks, when the PDF does not say. */
  reviewer?: string;
}

/**
 * What kind of PDF a mapping was built from. The editorial round-trip involves
 * several PDFs of the same chapter and they are not interchangeable: only an
 * `annotated` one carries marks to map, a `clean` render is what gets stamped,
 * and a `stamped` one is output. Recording it stops a later round from being
 * mapped against the wrong artifact.
 */
export type PdfRole =
  | "annotated" // came back from an editor with marks on it
  | "proof" // a proofing copy, marks optional
  | "clean" // a fresh render with no review markup
  | "stamped" // an Eddie Doc output carrying marks + replies
  | "other";

/** How a mapping file was produced — what kind of mapping this sidecar is. */
export type MappingKind =
  | "annotations" // PDF annotations extracted and mapped onto the source
  | "manual" // links made by hand, no annotation source
  | "other";

/** The editorial pass a mapping represents. Free metadata, set by the author. */
export type ReviewType =
  | "copyedit"
  | "proofread"
  | "developmental"
  | "technical"
  | "legal"
  | "other";

export const PDF_ROLE_LABEL: Record<PdfRole, string> = {
  annotated: "Annotated",
  proof: "Proof",
  clean: "Clean render",
  stamped: "Stamped",
  other: "Other",
};

export const REVIEW_TYPE_LABEL: Record<ReviewType, string> = {
  copyedit: "Copyedit",
  proofread: "Proofread",
  developmental: "Developmental",
  technical: "Technical review",
  legal: "Legal read",
  other: "Review",
};

/**
 * One round of editing. A revision groups every mapping that came back from the
 * same pass over the manuscript, however many editors contributed to it.
 */
export interface RevisionInfo {
  /** Folder id, `rev-<ordinal>`. Unique per document. */
  id: string;
  /** 1-based round number, as authors count them. */
  ordinal: number;
  /** Human label for the round ("Copyedit round 2"). */
  label?: string;
  /** ISO-8601 date the round came back. */
  receivedAt?: string;
  /** Free-form note about the round. */
  note?: string;
}

/**
 * One annotated PDF mapped onto the source — the unit a sidecar file records.
 * Several mappings can share a revision when the round came back from more than
 * one place.
 */
export interface MappingInfo {
  /** File-name stem of the sidecar; unique within its revision. */
  id: string;
  /** How this mapping was produced. */
  kind: MappingKind;
  /** Human label ("Acme copyedit"). Falls back to the id in the UI. */
  label?: string;
  /** Where the marks came from — the publisher, agency or site. */
  origin?: string;
  /** The person who made the marks, when known apart from the origin. */
  reviewer?: string;
  /** The editorial pass this mapping represents. */
  reviewType?: ReviewType;
  createdAt?: string;
}

/** Metadata about the PDF a mapping was built from. */
export interface PdfInfo {
  /** What kind of PDF this is. */
  role: PdfRole;
  /** True when the PDF was copied into the review folder for self-containment. */
  imported?: boolean;
  /** Where an imported PDF was copied from, for provenance. */
  importedFrom?: string;
}

/** Kinds of file a mapping produces alongside its sidecar. */
export type ArtifactKind =
  | "report" // exported Markdown review report
  | "stampedPdf" // a fresh render with the review written back into it
  | "importedPdf" // the annotated PDF, copied in beside the mapping
  | "extractedAdoc" // annotations dumped as standalone AsciiDoc
  | "other";

/** A file this mapping produced, recorded so the round stays self-describing. */
export interface Artifact {
  kind: ArtifactKind;
  /** Absolute in memory; stored relative to the sidecar. */
  path: string;
  createdAt?: string;
  note?: string;
}

/**
 * Content fingerprints of the inputs a session was built from. Cached in memory
 * when the files are read (load / re-map) and written into the sidecar so a
 * consumer can detect that the source or PDF changed since mapping ran. All
 * fields are optional: a freshly-migrated v1 session has none until it re-maps.
 */
export interface SessionIntegrity {
  /** SHA-256 (hex) of the source `.adoc` bytes at map time. */
  sourceSha256?: string;
  /** Size of the source `.adoc` in bytes at map time. */
  sourceBytes?: number;
  /** SHA-256 (hex) of the annotated PDF bytes at map time. */
  pdfSha256?: string;
  /** Number of annotations extracted from the PDF. */
  pdfAnnotationCount?: number;
}

/**
 * One mapping in memory: an annotated PDF, where its marks land in the source,
 * and the review state over them. This is the domain model the UI, matching and
 * store operate on — paths are absolute and items are flat. It is serialized to
 * / from the portable on-disk standard by `model/format.ts`; the sidecar file
 * itself is NOT this shape (see `docs/FORMAT.md`).
 *
 * A document has one session per mapping: several per revision when a round came
 * back from several editors, and a fresh set for each new round. The sidecar
 * path is the session's identity — an `.adoc` no longer maps to exactly one.
 */
export interface ReviewSession {
  /** On-disk format version this session most recently round-tripped through. */
  version: 1 | 2 | 3;
  /** Absolute path of this session's sidecar file — its unique identity. */
  sidecarPath: string;
  /** Absolute path to the source .adoc. */
  adocPath: string;
  /** Absolute path to the annotated PDF this session was built from. */
  pdfPath: string;
  /** The editing round this mapping belongs to. */
  revision: RevisionInfo;
  /** What this mapping is and where it came from. */
  mapping: MappingInfo;
  /** What kind of PDF was mapped. */
  pdf: PdfInfo;
  createdAt: string;
  updatedAt: string;
  /** Fingerprints of the inputs, when known. */
  integrity?: SessionIntegrity;
  /** Files produced from this mapping (reports, stamped PDFs…). */
  artifacts?: Artifact[];
  /** PDFs added to this mapping after its own, oldest first. */
  extraPdfs?: PdfSource[];
  items: ReviewItem[];
}

/** The PDF an item's page and geometry refer to. */
export function itemPdfPath(session: ReviewSession, item: ReviewItem): string {
  if (!item.pdfId) return session.pdfPath;
  return session.extraPdfs?.find((p) => p.id === item.pdfId)?.path ?? session.pdfPath;
}

/** Every PDF a mapping draws marks from, its own first. */
export function allPdfPaths(session: ReviewSession): string[] {
  return [
    ...(session.pdfPath ? [session.pdfPath] : []),
    ...(session.extraPdfs ?? []).map((p) => p.path),
  ];
}

/**
 * Who made the marks of one item's PDF when the PDF itself names nobody: the
 * added PDF's own reviewer or origin, else the mapping's.
 */
export function markSourceName(
  session: ReviewSession,
  item: ReviewItem
): string | undefined {
  const extra = item.pdfId
    ? session.extraPdfs?.find((p) => p.id === item.pdfId)
    : undefined;
  return (
    extra?.reviewer ||
    extra?.origin ||
    session.mapping.reviewer ||
    session.mapping.origin ||
    undefined
  );
}

/** Display name for a mapping: its label, else its origin, else its id. */
export function mappingLabel(session: ReviewSession): string {
  return (
    session.mapping.label ||
    session.mapping.origin ||
    session.mapping.id ||
    "review"
  );
}

/** Display name for a revision: "Revision 2 — Copyedit" or just "Revision 2". */
export function revisionLabel(rev: RevisionInfo): string {
  const base = `Revision ${rev.ordinal}`;
  return rev.label ? `${base} — ${rev.label}` : base;
}

export const KIND_LABEL: Record<AnnotationKind, string> = {
  highlight: "Highlight",
  strikeout: "Delete",
  underline: "Underline",
  comment: "Comment",
  insert: "Insert",
  replace: "Replace",
  other: "Note",
};

export const KIND_ICON: Record<AnnotationKind, string> = {
  highlight: "symbol-color",
  strikeout: "trash",
  underline: "text-size",
  comment: "comment",
  insert: "add",
  replace: "replace",
  other: "note",
};
