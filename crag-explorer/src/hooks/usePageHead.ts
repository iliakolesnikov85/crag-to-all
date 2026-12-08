import { useEffect, useMemo, type DependencyList } from 'react';
import { useLocation } from 'react-router';
import {
  MANAGED_HEAD_SELECTOR,
  renderHeadTags,
  SITE_DESCRIPTION,
  SITE_NAME,
  siteImageUrl,
  type PageHeadTags,
} from '@crag-to-all/shared-crag';
import { siteOrigin } from '../utils/browser/siteUrl';

/** The head of a page that has none of its own, or whose own head could not be built. */
const SITE_HEAD: PageHead = { title: SITE_NAME, description: SITE_DESCRIPTION };

const CANONICAL_SELECTOR = 'link[rel="canonical"]';

/**
 * Marks the robots tag the app writes for a noindex page, so it is never
 * mistaken for a robots tag the shell carries. The shell's tag stays.
 */
const NOINDEX_ATTRIBUTE = 'data-page-noindex';
const NOINDEX_SELECTOR = `meta[name="robots"][${NOINDEX_ATTRIBUTE}]`;

/** Every head the app writes has a canonical link or its own noindex tag. */
const WRITTEN_HEAD_SELECTOR = `${CANONICAL_SELECTOR}, ${NOINDEX_SELECTOR}`;

type BuiltHead<T> = { head: T; html: string } | { error: unknown };

function renderPageHead(head: PageHead): string {
  return renderHeadTags({
    title: head.title,
    description: head.description,
    keywords: head.keywords ?? [],
    image: head.image ?? siteImageUrl(siteOrigin()),
    jsonLd: head.jsonLd ?? [],
  }).join('');
}

/** Drops the tags the last page or the patched shell wrote, then writes these. */
function replaceHeadTags(html: string): void {
  for (const element of document.head.querySelectorAll(MANAGED_HEAD_SELECTOR)) {
    element.remove();
  }
  const template = document.createElement('template');
  template.innerHTML = html;
  document.head.append(template.content);
}

/** The shell has no canonical link, because it is served for every path. */
function setCanonical(url: string): void {
  document.head.querySelector(NOINDEX_SELECTOR)?.remove();
  let link = document.head.querySelector<HTMLLinkElement>(CANONICAL_SELECTOR);
  if (!link) {
    link = document.createElement('link');
    link.rel = 'canonical';
    document.head.appendChild(link);
  }
  link.href = url;
}

/** Drops the canonical link and writes the app's robots noindex tag. */
function setNoindex(): void {
  document.head.querySelector(CANONICAL_SELECTOR)?.remove();
  if (document.head.querySelector(NOINDEX_SELECTOR)) return;
  const meta = document.createElement('meta');
  meta.name = 'robots';
  meta.content = 'noindex';
  meta.setAttribute(NOINDEX_ATTRIBUTE, '');
  document.head.appendChild(meta);
}

function writeHead(html: string, pathname: string, noindex = false): void {
  replaceHeadTags(html);
  if (noindex) {
    setNoindex();
  } else {
    setCanonical(`${siteOrigin()}${pathname}`);
  }
}

/**
 * For a page with no head of its own. On the first page of a visit the head
 * still holds the patched shell's tags and no canonical. Those tags describe
 * the site with its crags, which beats a generic head, so they stay, and no
 * canonical names this path. After another page has written its head, which
 * always sets the canonical or a noindex tag, this writes the site head, so
 * none of that page's tags stay.
 */
function writeSiteHead(pathname: string): void {
  if (!document.head.querySelector(WRITTEN_HEAD_SELECTOR)) return;
  writeHead(renderPageHead(SITE_HEAD), pathname);
}

function buildHead<T extends PageHead>(build: () => T): BuiltHead<T> {
  try {
    const head = build();
    return { head, html: renderPageHead(head) };
  } catch (error) {
    return { error };
  }
}

export interface PageHead {
  title: string;
  description: string;
  keywords?: PageHeadTags['keywords'];
  /** Absolute URL of the social preview image. Defaults to the site image. */
  image?: PageHeadTags['image'];
  jsonLd?: PageHeadTags['jsonLd'];
  /**
   * For a page search engines should not index, such as not found, which
   * hosting serves with status 200 like every other path. Such a page gets a
   * robots noindex tag and no canonical link, so it never names itself as the
   * URL to index.
   */
  noindex?: boolean;
}

/**
 * Writes the page's head tags with the renderer the patch script uses for the
 * homepage, so every page carries the same set of tags. It also points the
 * canonical link at the current path, which the patched shell leaves out, or,
 * for a head with `noindex`, drops the canonical and writes a robots noindex tag.
 *
 * `build` runs again only when a value in `deps` changes, as with `useMemo`.
 *
 * Head tags are for search engines and link previews, so an error in them
 * never takes the page down. When `build` or the renderer throws, the error is
 * logged, the head is handled as for `useSiteHead`, and the hook returns
 * undefined. Otherwise it returns what `build` returned.
 */
export function usePageHead<T extends PageHead>(build: () => T, deps: DependencyList): T | undefined {
  const { pathname } = useLocation();
  // The caller's deps cover everything `build` reads. ESLint checks them at each
  // call site (`additionalHooks` in .eslintrc.cjs), so it can skip them here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const built = useMemo(() => buildHead(build), deps);
  useEffect(() => {
    try {
      if ('html' in built) {
        writeHead(built.html, pathname, built.head.noindex === true);
      } else {
        console.error('Could not build the page head tags; writing the site head instead.', built.error);
        writeSiteHead(pathname);
      }
    } catch (error) {
      console.error('Could not write the page head tags.', error);
    }
  }, [built, pathname]);
  return 'head' in built ? built.head : undefined;
}

/**
 * The head of a page with nothing of its own to describe, such as an error.
 * The first page of a visit keeps the patched shell's tags. After another
 * page, this writes the site's name and description, with no keywords or
 * JSON-LD, so none of that page's tags stay.
 */
export function useSiteHead(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    try {
      writeSiteHead(pathname);
    } catch (error) {
      console.error('Could not write the page head tags.', error);
    }
  }, [pathname]);
}
