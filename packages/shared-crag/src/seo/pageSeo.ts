import { countryByCode } from '../model/countries';
import { foldRouteStats, gradeSpanText } from '../routes/routeStats';
import {
  ROUTE_TYPES,
  type Crag,
  type CragRouteStats,
  type Route,
  type RouteType,
  type Sector,
} from '../model/types';

/**
 * A page description goes past DESCRIPTION_MAX rather than cut a sentence in
 * half. Only text longer than this is cut.
 */
const DESCRIPTION_HARD_MAX = 300;

const DOMINANT_SHARE = 0.8;

const ROUTE_NOUNS: Record<NounKey, { one: string; many: string }> = {
  Boulder: { one: 'boulder problem', many: 'boulder problems' },
  Sport: { one: 'sport route', many: 'sport routes' },
  'Ice or Mixed': { one: 'ice or mixed route', many: 'ice or mixed routes' },
  DWS: { one: 'deep-water solo', many: 'deep-water solos' },
  none: { one: 'route', many: 'routes' },
};

const DISCIPLINE_BY_TYPE: Record<RouteType, string> = {
  Boulder: 'bouldering',
  Sport: 'sport climbing',
  'Ice or Mixed': 'ice and mixed climbing',
  DWS: 'deep-water soloing',
};

const SENTENCE_END = /[.!?…]["')\]]?$/;

/**
 * An end mark and the space after it, with the mark captured. `endsSentence`
 * decides whether it ends a sentence.
 * No lookbehind: Safari before 16.4 cannot parse one, and esbuild turns it into
 * `new RegExp(...)`, which throws there when called.
 */
const END_MARK = /([.!?…]["')\]]?) /;

/** The start of a sentence: a capital, a letter of a script with no case, a digit, a quote, or a bracket. */
const SENTENCE_START = /^[\p{Lu}\p{Lt}\p{Lo}\p{N}"'(]/u;

/** A word before a `.` that never ends a sentence: "Mt. Kazbek", "approx. 20 min", "e.g. the". */
const ABBREVIATION = /(?:^|[\s(])(?:mts?|st|ste|dr|mrs?|ms|nr|approx|ca|cf|vs|incl|e\.g|i\.e)$/i;

/**
 * "No" before a `.`. It is short for "number" only when a number follows, as in
 * "No. 5". Anywhere else it is the word, and ends a sentence: "Water: no. Camp by the lake."
 */
const NUMBER_SIGN = /(?:^|[\s(])no$/i;

/** A number or capital letter that is all of the sentence so far: "1. Park", "A. Walk". */
const LIST_MARKER = /^(?:\d{1,2}|\p{Lu})$/u;

/**
 * A capital letter after "by", "FA", a colon, or another initial:
 * "Bolted by J. Smith", "FA: J. R. Smith". A capital letter anywhere else
 * ends a sentence, as in "The best problems are in sector A. The approach".
 * No `i` flag: with it, `\p{Lu}` also matches lower-case letters.
 */
const INITIAL = /(?:^|[\s(])(?:[Bb]y|F?FA|\S*:|\p{Lu}\.) \p{Lu}$/u;

type NounKey = RouteType | 'none';

type CragSeoInput = Pick<Crag, 'cragName' | 'country' | 'description' | 'routeStats'>;
type SectorSeoInput = Pick<Sector, 'name' | 'routes' | 'altitude' | 'season'>;

/** Joins the sentences that have text, with single spaces. */
function sentences(...parts: ReadonlyArray<string | undefined>): string {
  return parts.filter((part): part is string => Boolean(part)).join(' ');
}

/**
 * Whether `mark` ends the sentence `current`, given the `next` text after it.
 * When `strict`, a sentence ends only before the start of another. A loose
 * split also ends one before a lower-case word, for text written all in lower
 * case ("nice crimps. sit start.") or in Georgian, whose letters have no
 * capitals in running text.
 */
function endsSentence(current: string, mark: string, next: string, strict: boolean): boolean {
  if (strict && !SENTENCE_START.test(next)) return false;
  if (mark !== '.') return true;
  if (NUMBER_SIGN.test(current)) return !/^\p{N}/u.test(next);
  return !ABBREVIATION.test(current) && !LIST_MARKER.test(current) && !INITIAL.test(current);
}

/**
 * Ends a sentence with a full stop when it has no end mark. A trailing comma,
 * colon, semicolon, or dash goes first. A piece with no letter or digit is
 * dropped.
 */
function finishSentence(piece: string): string | undefined {
  const text = piece.replace(/[\s,;:\-–—]+$/, '');
  if (!/[\p{L}\p{N}]/u.test(text)) return undefined;
  return SENTENCE_END.test(text) ? text : `${text}.`;
}

/** Splits at every end mark that ends a sentence. `text` has single spaces only. */
function splitAt(text: string, strict: boolean): string[] {
  // The capture group puts each end mark in its own item: text, mark, text, mark, ..., text.
  const parts = text.split(END_MARK);
  const result: string[] = [];
  let current = '';
  for (let i = 0; i < parts.length; i += 2) {
    current += parts[i];
    const mark = parts[i + 1];
    // A split always leaves text after a captured mark, so `parts[i + 2]` is set whenever `mark` is.
    if (mark !== undefined && !endsSentence(current, mark, parts[i + 2], strict)) {
      current += `${mark} `;
      continue;
    }
    const sentence = finishSentence(current + (mark ?? ''));
    if (sentence) result.push(sentence);
    current = '';
  }
  return result;
}

/**
 * Splits free text into sentences. `text` has single spaces only.
 * A sentence ends at `.`, `!`, `?` or `…` followed by a capital letter, a letter
 * with no case, or a digit. A `.` after an abbreviation, a list marker, or an
 * initial does not end one, so "Mt. Kazbek", "1. Start" and "by J. Smith" stay
 * whole. A sentence that does not fit is split again at any end mark, whatever
 * word follows it: the first one when it is longer than `firstRoom`, any other
 * one when it is longer than DESCRIPTION_MAX. So in text with no capitals, only
 * the first real sentence has to go in.
 */
function splitSentences(text: string, firstRoom: number): string[] {
  return splitAt(text, true).flatMap((sentence, i) => (
    sentence.length > (i === 0 ? firstRoom : DESCRIPTION_MAX)
      ? splitAt(sentence, false)
      : [sentence]
  ));
}

/**
 * Builds a description from whole sentences and never cuts one in half.
 * `lead` and the first sentence of `free` always go in. Then each other
 * sentence of `free` and each of `extras` goes in, in order, while the text
 * stays within DESCRIPTION_MAX. The first one that does not fit ends the text.
 * Only text past DESCRIPTION_HARD_MAX is cut.
 */
function description(
  lead: ReadonlyArray<string | undefined>,
  free?: string,
  extras: ReadonlyArray<string | undefined> = [],
): string {
  const leadText = sentences(...lead);
  const clean = free?.replace(/\s+/g, ' ').trim();
  const room = DESCRIPTION_MAX - leadText.length - 1;
  const [first, ...rest] = clean ? splitSentences(clean, room) : [];
  let text = sentences(leadText, first);
  for (const sentence of [...rest, ...extras]) {
    if (!sentence) continue;
    const next = sentences(text, sentence);
    if (next.length > DESCRIPTION_MAX) break;
    text = next;
  }
  return trimToWord(text, DESCRIPTION_HARD_MAX);
}

function countNoun(n: number, type: NounKey): string {
  const noun = ROUTE_NOUNS[type];
  return `${n} ${n === 1 ? noun.one : noun.many}`;
}

/** "12 boulder problems and 3 sport routes", with untyped routes as "other". */
function routeCountText(total: number, typeCounts: Partial<Record<RouteType, number>>): string {
  const parts: string[] = [];
  let typed = 0;
  for (const type of ROUTE_TYPES) {
    const n = typeCounts[type] ?? 0;
    if (n === 0) continue;
    parts.push(countNoun(n, type));
    typed += n;
  }
  if (parts.length === 0) return countNoun(total, 'none');
  const untyped = total - typed;
  if (untyped > 0) parts.push(`${untyped} other ${untyped === 1 ? 'route' : 'routes'}`);
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** "Grades: boulder problems 4 to 7C, sport routes 6b." */
function gradesText(stats: CragRouteStats): string | undefined {
  const ranges = stats.gradeRanges ?? [];
  if (ranges.length === 0) return undefined;
  const items = ranges.map((range) => (range.type
    ? `${ROUTE_NOUNS[range.type].many} ${gradeSpanText(range)}`
    : gradeSpanText(range)));
  return `Grades: ${items.join(', ')}.`;
}

/** The count and grade sentences. Nothing for a place with no routes. */
function statSentences(stats: CragRouteStats | undefined): Array<string | undefined> {
  if (!stats || stats.routeCount === 0) return [];
  return [`${routeCountText(stats.routeCount, stats.typeCounts)}.`, gradesText(stats)];
}

/** "an 8A boulder problem", "a 6A sport route", "an ice or mixed route". */
function withArticle(phrase: string): string {
  return `${/^(8|11|18|[aeiou])/i.test(phrase) ? 'an' : 'a'} ${phrase}`;
}

/** The route types that have routes, the most common first. A tie keeps ROUTE_TYPES order. */
function typesByCount(counts: Partial<Record<RouteType, number>>): RouteType[] {
  const count = (type: RouteType) => counts[type] ?? 0;
  return ROUTE_TYPES.filter((type) => count(type) > 0).sort((a, b) => count(b) - count(a));
}

/** The site's own name. No page or catalog changes it. */
export const SITE_NAME = 'Crag Explorer';

/** Search results cut a meta description at about this length. */
export const DESCRIPTION_MAX = 160;

export interface PageSeoText {
  title: string;
  description: string;
}

/**
 * Cuts at a word boundary and ends with an ellipsis, so the reader can see the
 * text goes on. The result fits `max`.
 */
export function trimToWord(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, max - 1);
  // The slice counts UTF-16 units, so it can split an emoji or other astral character.
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  const space = cut.lastIndexOf(' ');
  const base = (space > 40 ? cut.slice(0, space) : cut).replace(/[,;:\s.]+$/, '');
  return `${base}…`;
}

/** The route type with at least 80% of the crag's typed routes, if any. */
export function dominantType(stats: CragRouteStats | undefined): RouteType | undefined {
  const counts = stats?.typeCounts ?? {};
  const [top, ...others] = typesByCount(counts);
  if (!top) return undefined;
  const topCount = counts[top] ?? 0;
  const total = others.reduce((sum, type) => sum + (counts[type] ?? 0), topCount);
  return topCount / total >= DOMINANT_SHARE ? top : undefined;
}

/** "bouldering" for a crag that is mostly boulders. "climbing" when it has no clear type. */
export function cragDiscipline(stats: CragRouteStats | undefined): string {
  const type = dominantType(stats);
  return type ? DISCIPLINE_BY_TYPE[type] : 'climbing';
}

/**
 * Search phrases for one crag: one per route type it has, the most common type
 * first, then "<name> climbing" and "<name> guidebook".
 * For example "Roshka bouldering, Roshka climbing, Roshka guidebook".
 */
export function cragKeywords(crag: Pick<Crag, 'cragName' | 'routeStats'>): string[] {
  const types = typesByCount(crag.routeStats?.typeCounts ?? {});
  return [
    ...types.map((type) => `${crag.cragName} ${DISCIPLINE_BY_TYPE[type]}`),
    `${crag.cragName} climbing`,
    `${crag.cragName} guidebook`,
  ];
}

/**
 * Title and description for any page of a crag that has no sector or route of
 * its own. The description always keeps the first whole sentence of the crag's
 * own text, and adds more of it only while it fits.
 */
export function buildCragSeo(crag: CragSeoInput): PageSeoText {
  const country = crag.country ? countryByCode(crag.country) : undefined;
  const lead = [
    `Free climbing guide for ${crag.cragName}${country ? `, ${country.name}` : ''}.`,
    ...statSentences(crag.routeStats),
  ];
  return {
    title: `${crag.cragName} Climbing Guide`,
    description: description(lead, crag.description),
  };
}

export function buildSectorSeo(cragName: string, sector: SectorSeoInput): PageSeoText {
  const stats = foldRouteStats([{ geo: null, routes: sector.routes }]);
  return {
    title: `${sector.name} Sector - ${cragName} Climbing Guide`,
    description: description(
      [`${sector.name} sector at ${cragName}.`, ...statSentences(stats)],
      undefined,
      [
        sector.altitude ? `Located at ${sector.altitude} altitude.` : undefined,
        sector.season ? `Best season: ${sector.season}.` : undefined,
      ],
    ),
  };
}

export function buildRouteSeo(
  cragName: string,
  sector: Pick<Sector, 'name'>,
  route: Pick<Route, 'name' | 'grade' | 'type' | 'description' | 'tags'>,
): PageSeoText {
  const grade = route.grade.trim();
  const noun = ROUTE_NOUNS[route.type ?? 'none'].one;
  const kind = grade && grade !== '?' ? `${grade} ${noun}` : noun;
  const lead = `${route.name} is ${withArticle(kind)} at ${sector.name}, ${cragName}.`;
  return {
    title: `${route.name} - ${sector.name} | ${cragName} Climbing`,
    description: description(
      [lead],
      route.description,
      [route.tags?.length ? `Features: ${route.tags.join(', ')}.` : undefined],
    ),
  };
}
