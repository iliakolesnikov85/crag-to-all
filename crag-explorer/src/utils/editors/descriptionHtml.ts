import { sanitizeDescriptionHtml } from '@crag-to-all/shared-crag';

const BLOCK_HTML = /^<(p|ul|ol|div|blockquote|h[1-6])\b/i;

function visibleText(html: string): string {
  // A parsed document is inert: its scripts, handlers, and images never run or load.
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  return (body.textContent ?? '').replace(/\u00a0/g, ' ').trim();
}

export const DESCRIPTION_NAME_MAX_LENGTH = 200;

/** Matches the description paragraph limit in crag-api. */
export const DESCRIPTION_HTML_MAX_LENGTH = 20_000;

export function isEmptyHtml(html: string): boolean {
  return visibleText(html).length === 0;
}

/**
 * Join stored paragraphs into one HTML document for the editor and the page.
 * Each paragraph is sanitized, because a saved offline pack or an older save
 * can hold HTML that crag-api did not clean.
 */
export function paragraphsToHtml(paragraphs: string[]): string {
  return paragraphs
    .map((paragraph) => {
      const trimmed = sanitizeDescriptionHtml(paragraph).trim();
      if (!trimmed) return '';
      if (BLOCK_HTML.test(trimmed)) return trimmed;
      return `<p>${trimmed}</p>`;
    })
    .filter((paragraph) => paragraph.length > 0)
    .join('');
}

/**
 * Store one editor HTML string as the section's only paragraph, sanitized the
 * same way crag-api will store it.
 */
export function sectionHtmlToParagraphs(html: string): string[] {
  const trimmed = sanitizeDescriptionHtml(html).trim();
  if (isEmptyHtml(trimmed)) {
    throw new Error('Enter the section contents.');
  }
  if (trimmed.length > DESCRIPTION_HTML_MAX_LENGTH) {
    throw new Error(
      `Section contents must be ${DESCRIPTION_HTML_MAX_LENGTH} characters or fewer.`,
    );
  }
  return [trimmed];
}
