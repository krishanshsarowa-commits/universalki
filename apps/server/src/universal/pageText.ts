// Converts untrusted page HTML to readable text in one linear pass. Lazy regular
// expressions re-read the rest of the page for every unmatched opening tag, so a
// crafted page at the 2 MiB reader limit could stall the server's event loop.

const DROPPED_ELEMENTS = new Set([
  "script",
  "style",
  "noscript",
  "nav",
  "header",
  "footer",
  "aside",
  "form",
  "svg",
  "iframe",
]);
const BLOCK_ELEMENTS = new Set([
  "p",
  "div",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "tr",
  "section",
  "article",
  "blockquote",
  "pre",
]);

/** Lowercases ASCII only, so every index still refers to the original string. */
const asciiLower = (value: string) => value.replace(/[A-Z]+/g, (run) => run.toLowerCase());

const isTagNameChar = (code: number) =>
  (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 45;

function tagNameAt(lower: string, start: number): string {
  let end = start;
  while (end < lower.length && isTagNameChar(lower.charCodeAt(end))) end++;
  return lower.slice(start, end);
}

/** Browsers read `<` as text unless a tag, end tag, comment or declaration follows. */
const startsMarkup = (code: number) =>
  (code >= 97 && code <= 122) || code === 47 || code === 33 || code === 63;

function readTitle(html: string, lower: string): string {
  let open = lower.indexOf("<title");
  while (open >= 0 && isTagNameChar(lower.charCodeAt(open + 6))) {
    open = lower.indexOf("<title", open + 6);
  }
  if (open < 0) return "";
  const contentStart = lower.indexOf(">", open + 6);
  // Later openings cannot find a closing tag that the first one did not.
  const close = contentStart < 0 ? -1 : lower.indexOf("</title>", contentStart + 1);
  return close < 0 ? "" : decodeEntities(html.slice(contentStart + 1, close).trim());
}

function stripMarkup(html: string, lower: string): string {
  const parts: string[] = [];
  // Each search below either consumes the text it scanned or, after one failed
  // search to the end, is never repeated. That keeps the whole pass linear.
  const unclosed = new Set<string>();
  let commentsCanClose = true;
  let cursor = 0;
  while (cursor < html.length) {
    const open = html.indexOf("<", cursor);
    if (open < 0) break;
    if (!startsMarkup(lower.charCodeAt(open + 1))) {
      parts.push(html.slice(cursor, open + 1));
      cursor = open + 1;
      continue;
    }
    parts.push(html.slice(cursor, open));
    cursor = open;
    if (commentsCanClose && lower.startsWith("<!--", open)) {
      const end = lower.indexOf("-->", open + 4);
      if (end >= 0) {
        parts.push(" ");
        cursor = end + 3;
        continue;
      }
      commentsCanClose = false;
    }
    const closing = lower.charCodeAt(open + 1) === 47;
    const name = tagNameAt(lower, open + (closing ? 2 : 1));
    if (!closing && DROPPED_ELEMENTS.has(name) && !unclosed.has(name)) {
      const end = lower.indexOf(`</${name}>`, open + 1 + name.length);
      if (end >= 0) {
        parts.push(" ");
        cursor = end + name.length + 3;
        continue;
      }
      unclosed.add(name);
    }
    const end = html.indexOf(">", open + 1);
    // Without a later `>`, no remaining tag can close; keep the rest as text.
    if (end < 0) break;
    parts.push((closing && BLOCK_ELEMENTS.has(name)) || (!closing && name === "br") ? "\n" : " ");
    cursor = end + 1;
  }
  parts.push(html.slice(cursor));
  return parts.join("");
}

export function htmlToText(html: string): { title: string; text: string } {
  const lower = asciiLower(html);
  const text = decodeEntities(stripMarkup(html, lower))
    .replace(/[ \t]+/g, " ")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title: readTitle(html, lower), text };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = parseInt(n, 10);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    });
}
