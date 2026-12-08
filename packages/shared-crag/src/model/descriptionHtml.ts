/**
 * Formatting a crag description section may keep. The explorer's rich text
 * editor writes these tags, and the extract copies them from the source site.
 */
const ALLOWED_TAGS = new Set([
  'a', 'b', 'blockquote', 'br', 'div', 'em', 'h3', 'h4', 'h5', 'h6', 'i', 'li',
  'ol', 'p', 's', 'span', 'strong', 'sub', 'sup', 'u', 'ul',
]);
const VOID_TAGS = new Set(['br']);
/** Elements whose contents are code or markup, not text for a reader. */
const DROPPED_WITH_CONTENTS =
  /<(script|style|template|textarea|title|noscript|noembed|noframes|iframe|object|xmp|svg|math)\b[^<>]*>[\s\S]*?<\/\1\s*>/gi;
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
/** `<!doctype>`, `<![CDATA[`, `<?xml ?>` and the like. */
const DECLARATION = /<[!?][^<>]*>/g;
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^<>]*)>/g;
const HREF = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+))/i;
const SAFE_LINK = /^(?:https?:\/\/|mailto:)[^\s"<>\u0000-\u001f\u007f]*$/i;

function escapeText(text: string): string {
  return text.replace(/</g, '&lt;');
}

function sanitizeTag(closing: string, name: string, attributes: string): string {
  const tag = name.toLowerCase();
  if (!ALLOWED_TAGS.has(tag)) return '';
  if (VOID_TAGS.has(tag)) return closing ? '' : `<${tag}>`;
  if (closing) return `</${tag}>`;
  if (tag !== 'a') return `<${tag}>`;
  const match = HREF.exec(attributes);
  const href = match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
  return isSafeDescriptionLink(href) ? `<a href="${href}">` : '';
}

/**
 * True for an http, https, or mailto URL that can sit inside a double-quoted
 * `href` as it is.
 */
export function isSafeDescriptionLink(url: string): boolean {
  return SAFE_LINK.test(url);
}

/**
 * Keeps only the allowed tags of a description section, with no attributes
 * except a safe `href` on links. Any other `<` becomes `&lt;`, so the browser
 * reads no tag this function did not write, whatever the input is. Unknown
 * tags are removed and their text kept, except the contents of script, style,
 * and similar elements.
 *
 * Owners and admins write description HTML and every visitor sees it, so
 * crag-api runs this on save and the explorer on render. Running it twice
 * gives the same result as running it once.
 */
export function sanitizeDescriptionHtml(html: string): string {
  const source = html
    .replace(COMMENT, '')
    .replace(DROPPED_WITH_CONTENTS, '')
    .replace(DECLARATION, '');
  let output = '';
  let last = 0;
  for (const match of source.matchAll(TAG)) {
    const start = match.index ?? 0;
    output += escapeText(source.slice(last, start));
    output += sanitizeTag(match[1], match[2], match[3]);
    last = start + match[0].length;
  }
  return output + escapeText(source.slice(last));
}
