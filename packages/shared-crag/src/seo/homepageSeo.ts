import { countryByCode } from '../model/countries';
import type { PageHeadTags } from './headTags';
import {
  DESCRIPTION_MAX,
  SITE_NAME,
  buildCragSeo,
  cragDiscipline,
  cragKeywords,
  dominantType,
  trimToWord,
  type PageSeoText,
} from './pageSeo';
import { gradeSpanText } from '../routes/routeStats';
import { cragGalleryThumbPath } from '../storage/storagePath';
import type { StorageUrl } from '../storage/storageUrl';
import type { Crag, CragRouteStats, RouteType } from '../model/types';

const TITLE_NAME_LIMIT = 3;

const DESCRIPTION_PREFIX = 'Free climbing guidebooks';
const DESCRIPTION_TAIL = 'Topos, GPS, grades and seasons.';

/** The site's preview image, served from `crag-explorer/public`. */
const IMAGE_PATH = '/header-bg.png';

function normalizeOrigin(origin: string): string {
  const trimmed = origin.trim().replace(/\/+$/, '');
  return trimmed || 'http://localhost';
}

/**
 * Title wording from each crag's dominant type. A crag with no dominant
 * type, or any type other than Boulder and Sport, makes it plain "Climbing".
 */
function sitePhrase(types: ReadonlyArray<RouteType | undefined>): string {
  const set = new Set(types);
  const onlyKnown = [...set].every((type) => type === 'Boulder' || type === 'Sport');
  if (set.size === 0 || !onlyKnown) return 'Climbing';
  if (set.size === 2) return 'Bouldering and Sport Climbing';
  return set.has('Boulder') ? 'Bouldering' : 'Sport Climbing';
}

function singleCountry(crags: readonly Crag[]): { code: string; name: string } | undefined {
  if (crags.length === 0) return undefined;
  const code = crags[0].country;
  if (!code) return undefined;
  if (crags.some((crag) => crag.country !== code)) return undefined;
  const country = countryByCode(code);
  if (!country) return undefined;
  return { code: country.code, name: country.name };
}

function buildTitle(
  crags: readonly Crag[],
  phrase: string,
  countryName: string | undefined,
): string {
  if (crags.length === 0) return SITE_NAME;
  const names = crags.slice(0, TITLE_NAME_LIMIT).map((crag) => crag.cragName).join(', ');
  if (countryName) return `Climbing in ${countryName} - Free ${phrase} Guides | ${names}`;
  return `Free ${phrase} Guidebooks | ${names}`;
}

function describeCrag(crag: Crag): string {
  const bits = [cragDiscipline(crag.routeStats)];
  if (crag.country) {
    const country = countryByCode(crag.country);
    if (country) bits.push(country.name);
  }
  if (crag.routeStats) bits.push(`${crag.routeStats.routeCount} routes`);
  return `${crag.cragName} (${bits.join(', ')})`;
}

function describeList(parts: readonly string[], more: boolean): string {
  return `${DESCRIPTION_PREFIX}: ${parts.join(', ')}${more ? ', and more' : ''}. ${DESCRIPTION_TAIL}`;
}

/** Lists as many crags as fit. A single crag too long to fit is cut. */
function buildDescription(crags: readonly Crag[]): string {
  if (crags.length === 0) return SITE_DESCRIPTION;
  const parts = crags.map(describeCrag);
  for (let count = parts.length; count >= 1; count -= 1) {
    const text = describeList(parts.slice(0, count), count < parts.length);
    if (text.length <= DESCRIPTION_MAX) return text;
  }
  return trimToWord(describeList(parts.slice(0, 1), false), DESCRIPTION_MAX);
}

function feature(name: string, value: string): Record<string, unknown> {
  return { '@type': 'LocationFeatureSpecification', name, value };
}

function sentenceCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** One feature per route type, such as "Boulder Grade Range: 6A to 7B". */
function gradeFeatures(stats: CragRouteStats | undefined): Record<string, unknown>[] {
  return (stats?.gradeRanges ?? []).map((range) => feature(
    range.type ? `${range.type} Grade Range` : 'Grade Range',
    gradeSpanText(range),
  ));
}

function attraction(crag: Crag, origin: string): Record<string, unknown> {
  const stats = crag.routeStats;
  const discipline = cragDiscipline(stats);
  const country = crag.country ? countryByCode(crag.country) : undefined;
  const fallback = country
    ? `${crag.cragName} - ${discipline} in ${country.name}.`
    : `${crag.cragName} - ${discipline}.`;
  const amenities = [
    feature('Climbing Type', sentenceCase(discipline)),
    ...gradeFeatures(stats),
  ];
  if (stats?.season) amenities.push(feature('Season', stats.season));
  if (stats?.altitude) amenities.push(feature('Altitude', stats.altitude));

  const item: Record<string, unknown> = {
    '@type': 'TouristAttraction',
    name: crag.cragName,
    description: crag.description?.trim() || fallback,
    url: `${origin}${cragPagePath(crag.id)}`,
    amenityFeature: amenities,
  };
  if (country) {
    item.address = { '@type': 'PostalAddress', addressCountry: country.code };
  }
  if (stats && stats.latitude !== undefined && stats.longitude !== undefined) {
    item.geo = {
      '@type': 'GeoCoordinates',
      latitude: stats.latitude,
      longitude: stats.longitude,
    };
  }
  if (stats) {
    item.additionalProperty = [
      { '@type': 'PropertyValue', name: 'Route Count', value: stats.routeCount },
    ];
  }
  return item;
}

function buildJsonLd(
  crags: readonly Crag[],
  origin: string,
  description: string,
): Record<string, unknown>[] {
  const website: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: `${origin}/`,
    description,
    inLanguage: 'en',
  };
  if (crags.length === 0) return [website];
  return [
    website,
    {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: HOMEPAGE_HEADING,
      description,
      url: `${origin}/`,
      numberOfItems: crags.length,
      itemListElement: crags.map((crag, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        item: attraction(crag, origin),
      })),
    },
  ];
}

/**
 * The preview image of a crag's pages: the thumbnail of its gallery cover, or
 * the site image when it has none. The thumbnail is at most 800 px on its
 * longer side, large enough for a link card. The full-size copy goes up to
 * 2048 px, and some apps, such as WhatsApp, show no image for a file that heavy.
 */
function cragImageUrl(
  crag: Pick<Crag, 'id' | 'titleImage'>,
  origin: string,
  storageUrl: StorageUrl,
): string {
  return crag.titleImage
    ? storageUrl(cragGalleryThumbPath(crag.id, crag.titleImage))
    : siteImageUrl(origin);
}

/** The homepage h1, and the name of the crag list in its JSON-LD. */
export const HOMEPAGE_HEADING = 'Free Climbing Guidebooks';

/** Describes the site without naming a crag: the homepage with no crags, or a page with no head of its own. */
export const SITE_DESCRIPTION = `${DESCRIPTION_PREFIX}. ${DESCRIPTION_TAIL}`;

/**
 * The site's social preview image. The homepage uses it, and so does any page
 * with no image of its own, such as a crag with no cover.
 */
export function siteImageUrl(origin: string): string {
  return `${normalizeOrigin(origin)}${IMAGE_PATH}`;
}

/** A crag with no published flag counts as published. */
export function isPublishedCrag(crag: Pick<Crag, 'published'>): boolean {
  return crag.published !== false;
}

/** The path of a crag's main page, such as `/roshka`. */
export function cragPagePath(id: string): string {
  return `/${encodeURIComponent(id)}`;
}

/**
 * JSON-LD for the pages of one crag: the same place the homepage list holds,
 * with its location, grades, season, and altitude.
 */
export function cragJsonLd(crag: Crag, origin: string): Record<string, unknown> {
  return { '@context': 'https://schema.org', ...attraction(crag, normalizeOrigin(origin)) };
}

/**
 * The head of a page of one crag. The app writes it for each crag page, and
 * the patch script writes it into the crag's pre-rendered page, so both carry
 * the same tags, as long as both pass the same `storageUrl`. The preview image
 * is the crag's cover, or the site image when it has none. `text` defaults to
 * the crag's own title and description; a sector or route page passes its own.
 */
export function cragPageHead(
  crag: Crag,
  origin: string,
  storageUrl: StorageUrl,
  text: PageSeoText = buildCragSeo(crag),
): PageHeadTags {
  return {
    title: text.title,
    description: text.description,
    keywords: cragKeywords(crag),
    image: cragImageUrl(crag, origin, storageUrl),
    jsonLd: [cragJsonLd(crag, origin)],
  };
}

/**
 * Homepage title, description, keywords, and JSON-LD for the published crags.
 * Keywords hold the search phrases of every published crag, such as "Roshka bouldering".
 * The preview image is always the site image, never a crag's cover.
 */
export function buildHomepageSeo(crags: readonly Crag[], origin: string): PageHeadTags {
  const published = crags.filter(isPublishedCrag);
  const siteOrigin = normalizeOrigin(origin);
  const country = singleCountry(published);
  const phrase = sitePhrase(published.map((crag) => dominantType(crag.routeStats)));
  const description = buildDescription(published);
  return {
    title: buildTitle(published, phrase, country?.name),
    description,
    image: siteImageUrl(siteOrigin),
    keywords: [...new Set(published.flatMap(cragKeywords))],
    jsonLd: buildJsonLd(published, siteOrigin, description),
  };
}
