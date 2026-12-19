import { extractDocxComments } from "../docx/extract.js";
import { looksLikeZip } from "../docx/zip.js";
import type { Progress } from "../host/progress.js";
import { extractAnnotations } from "../pdf/extract.js";
import type { RawAnnotation } from "./types.js";

/**
 * Where a reviewer's marks come from: an annotated PDF, or a Word document
 * with comments. Everything after extraction — mapping, anchors, the sidecar —
 * is the same for both, because both yield {@link RawAnnotation}s.
 */
export type ReviewedFormat = "pdf" | "docx";

/** File extensions a reviewed document may have, for pickers and argument checks. */
export const REVIEWED_EXTENSIONS: readonly string[] = ["pdf", "docx"];

/** True when a path names a file Eddie Doc can read marks from. */
export function isReviewedDocumentPath(p: string): boolean {
  return /\.(pdf|docx)$/i.test(p);
}

/** True when a path names a Word document. */
export function isDocxPath(p: string): boolean {
  return /\.docx$/i.test(p);
}

/**
 * Tell a PDF from a Word document by its bytes, not its name: a download can
 * lose its extension, and a renamed file should not fail obscurely.
 */
export function sniffReviewedFormat(data: Uint8Array): ReviewedFormat | undefined {
  if (looksLikeZip(data)) return "docx";
  // `%PDF` may follow a little junk; readers accept it within the first KiB.
  const head = data.subarray(0, Math.min(data.length, 1024));
  for (let i = 0; i + 4 <= head.length; i++) {
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46) {
      return "pdf";
    }
  }
  return undefined;
}

/**
 * Extract the reviewer's marks from a reviewed document, whatever its format.
 * Unknown bytes are handed to the PDF reader, whose error says what is wrong.
 */
export async function extractMarks(
  data: Uint8Array,
  progress?: Progress
): Promise<RawAnnotation[]> {
  if (sniffReviewedFormat(data) === "docx") {
    const marks = extractDocxComments(data);
    progress?.report?.(1, 1, "page");
    return marks;
  }
  return extractAnnotations(data, progress);
}
