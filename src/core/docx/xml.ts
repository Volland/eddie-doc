/**
 * A forward-only XML token scanner, enough for WordprocessingML parts.
 *
 * The core cannot rely on `DOMParser` (absent in Node) and does not need a tree:
 * the extractor walks the document once, reacting to open/close tags and text.
 * Processing instructions, comments and the doctype are skipped.
 */

export type XmlToken =
  | { type: "open"; name: string; attrs: Record<string, string>; selfClosing: boolean }
  | { type: "close"; name: string }
  | { type: "text"; text: string };

const TOKEN =
  /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<(\/?)([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
const ATTR = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Resolve the five predefined entities and numeric character references. */
export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (m, e: string) => {
    switch (e) {
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "amp":
        return "&";
      case "quot":
        return '"';
      case "apos":
        return "'";
    }
    const code = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : m;
  });
}

function parseAttrs(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!src) return out;
  ATTR.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR.exec(src))) out[m[1]] = decodeEntities(m[2] ?? m[3] ?? "");
  return out;
}

/** Yield the tokens of an XML document in order. */
export function* scanXml(xml: string): Generator<XmlToken> {
  const re = new RegExp(TOKEN.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[1] !== undefined) {
      yield { type: "text", text: m[1] };
    } else if (m[3] !== undefined) {
      if (m[2] === "/") yield { type: "close", name: m[3] };
      else {
        yield {
          type: "open",
          name: m[3],
          attrs: parseAttrs(m[4]),
          selfClosing: m[5] === "/",
        };
      }
    } else if (m[6] !== undefined) {
      yield { type: "text", text: decodeEntities(m[6]) };
    }
    // Declarations, PIs and comments carry nothing we read.
  }
}
