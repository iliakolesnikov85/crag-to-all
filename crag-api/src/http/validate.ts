import { randomUUID } from 'node:crypto';
import {
  ACTIVITY_PAGE_MAX,
  ACTIVITY_PAGE_SIZE,
  ASCENT_COMMENT_MAX_LENGTH,
  ASCENT_RATING_MAX,
  ASCENT_TRIES_MAX,
  ASCENT_TRIES_MIN,
  ASCENT_TYPES,
  AUDIT_ACTIONS,
  AUDIT_SUB_ACTIONS,
  CLIENT_ERROR_MAX_MESSAGE,
  CLIENT_ERROR_MAX_NAME,
  CLIENT_ERROR_MAX_PATH,
  CLIENT_ERROR_MAX_STACK,
  CRAG_EXTERNAL_ID_FORBIDDEN_MESSAGE,
  CRAG_EXTERNAL_ID_REQUIRED_MESSAGE,
  CRAG_ID_MAX_LENGTH,
  CRAG_IMAGE_FILE_PATTERN,
  CRAG_IMAGE_TYPES,
  CRAG_MAP_MARKER_TYPES,
  CRAG_SOURCES,
  DEFAULT_CRAG_COUNTRY,
  MAX_CRAG_IMAGES,
  PROFILE_NAME_MAX_LENGTH,
  ROUTE_COMMENT_MAX_LENGTH,
  ROUTE_FEED_FILTERS,
  ROUTE_FEED_PAGE_MAX,
  ROUTE_FEED_PAGE_SIZE,
  ROUTE_TYPES,
  sanitizeDescriptionHtml,
  validateCragCountry,
  validateCragExternalId,
  validateCragId,
  validateCragName,
  validateNewCragId,
  type AscentWrite,
  type ClientErrorReport,
  type CragFieldCheck,
  type CragMemberRole,
  type MyProfile,
  type Route,
  type RouteCommentWrite,
} from '@crag-to-all/shared-crag';
import { BSON } from '@crag-to-all/shared-firebase';
import { z, ZodError } from 'zod';
import {
  ACTIVITY_CURSOR_PATTERN,
  AUDIT_CURSOR_PATTERN,
  ROUTE_FEED_CURSOR_PATTERN,
  type ActivityQuery,
  type AuditQuery,
  type RouteFeedQuery,
} from '../store';
import type {
  CragContentPatchInput,
  CragCreateInput,
  CragSettingsPatchInput,
  SectorPatch,
  SectorWriteInput,
} from '../types';
import { badRequest } from './errors';

const MAX_NAME_LENGTH = 200;
const MAX_TEXT_LENGTH = 2000;
/** One HTML document per description section, same cap as a route description. */
const MAX_DESCRIPTION_HTML_LENGTH = 20_000;
/** Longest route id a write accepts, and so the longest `routeId` audit filter. */
const MAX_ROUTE_ID_LENGTH = 128;
/** A route grade, and the grade a climber gives it. */
const MAX_GRADE_LENGTH = 32;
/** An ObjectId as the API writes it: 24 lowercase hex digits. */
const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/;
const EARLIEST_ASCENT_DATE = '1900-01-01';
const AUDIT_PAGE_DEFAULT = 50;
const AUDIT_PAGE_MAX = 100;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const CLIENT_ERROR_MAX_SHORT_TEXT = 200;
const CLIENT_ERROR_MAX_CONTEXT_KEYS = 20;
const CLIENT_ERROR_MAX_CONTEXT_TEXT = 500;

const cragIdSchema = z
  .string()
  .trim()
  .min(1, 'cragId is required')
  .max(CRAG_ID_MAX_LENGTH)
  .transform((value) => value.toLowerCase())
  .refine((value) => validateCragId(value).ok, {
    message: 'cragId must be a lowercase slug (letters, digits, hyphens)',
  });

/** Create body `id`. Unlike a URL cragId, this is not lowercased for the caller. */
const createCragIdSchema = cragString(validateNewCragId);

const sectorIdSchema = z.string().trim().min(1, 'sectorId is required');

const routeIdSchema = nonemptyString(MAX_ROUTE_ID_LENGTH);

/** The id of an ascent or a comment, as the API returned it. */
const objectIdSchema = z.string().regex(OBJECT_ID_PATTERN, 'must be an id the API returned');

const memberUserIdSchema = z.string().trim().min(1, 'userId is required').max(128);

const memberRoleBodySchema = z.object({
  role: z.enum(['owner', 'admin']),
});

const accountEmailSchema = z
  .string()
  .min(1, 'email is required')
  .max(320, 'email is too long')
  .refine((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), {
    message: 'email must be an email address',
  });

const versionSchema = z.number().int().min(1);

const latLngSchema = z.object({
  lat: z.number().finite().gte(-90).lte(90),
  lon: z.number().finite().gte(-180).lte(180),
});

const linePointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

const imageSchema = z.object({
  imageFile: nonemptyString(MAX_TEXT_LENGTH),
});

/** A gallery photo. Only names the gallery upload gives are accepted, so a name is never a path. */
const cragImageSchema = z.strictObject({
  imageFile: z.string().regex(CRAG_IMAGE_FILE_PATTERN, 'must be a name returned by the gallery upload'),
  type: z.enum(CRAG_IMAGE_TYPES).optional(),
});

const cragImagesSchema = z
  .array(cragImageSchema)
  .max(MAX_CRAG_IMAGES)
  .refine(
    (images) => new Set(images.map((image) => image.imageFile)).size === images.length,
    { message: 'each image may appear only once' },
  )
  .refine(
    (images) => images.filter((image) => image.type === 'title').length <= 1,
    { message: 'only one image may be the title image' },
  );

const routeImageSchema = z.object({
  imageFile: nonemptyString(MAX_TEXT_LENGTH),
  routeIndex: z.number().int().min(0),
  line: z.array(linePointSchema).optional(),
});

const routeVideoSchema = z.object({
  url: nonemptyString(MAX_TEXT_LENGTH),
  addedBy: nonemptyString(MAX_NAME_LENGTH),
});

const routeSchema = z.object({
  id: nonemptyString(MAX_ROUTE_ID_LENGTH).optional(),
  name: nonemptyString(MAX_NAME_LENGTH),
  /** Scraped routes can omit a grade. An empty grade must not reject the rest of the patch. */
  grade: z.string().trim().max(MAX_GRADE_LENGTH).default(''),
  sectorName: nonemptyString(MAX_NAME_LENGTH).optional(),
  description: z.string().max(20_000).default(''),
  tags: z.array(nonemptyString(MAX_TEXT_LENGTH)).default([]),
  /** Blank or null means the route has no discipline. */
  type: z
    .union([z.enum(ROUTE_TYPES), z.string().trim().pipe(z.literal('')), z.null()])
    .optional()
    .transform((value) => (value ? value : undefined)),
  rating: z.number().finite().optional(),
  ratingVotes: nonemptyString(32).optional(),
  height: z.number().finite().positive().max(999).optional(),
  images: z.array(routeImageSchema).default([]),
  videos: z.array(routeVideoSchema).optional(),
});

/** A sector's routes. Other data, such as an audit entry, names a route by its id. */
const routesSchema = z.array(routeSchema).refine(
  (routes) => {
    const ids = routes.flatMap((route) => (route.id ? [route.id] : []));
    return new Set(ids).size === ids.length;
  },
  { message: 'each route id may appear only once' },
);

/**
 * Every visitor's browser renders this HTML, so only safe formatting is
 * stored. The cap applies again after sanitizing, because escaping `<` makes
 * the text longer.
 */
const descriptionHtmlSchema = nonemptyString(MAX_DESCRIPTION_HTML_LENGTH)
  .transform(sanitizeDescriptionHtml)
  .pipe(z.string().max(MAX_DESCRIPTION_HTML_LENGTH));

const descriptionSchema = z.object({
  subheader: nonemptyString(MAX_NAME_LENGTH),
  /** A paragraph that sanitizing leaves empty, such as a lone script, is dropped. */
  paragraphs: z
    .array(descriptionHtmlSchema)
    .transform((paragraphs) => paragraphs.filter((paragraph) => paragraph.trim().length > 0)),
});

const trailSchema = z.object({
  name: nonemptyString(MAX_NAME_LENGTH),
  color: nonemptyString(32),
  points: z.array(latLngSchema),
});

const markerSchema = z.object({
  type: z.enum(CRAG_MAP_MARKER_TYPES),
  info: z.string().trim().max(MAX_TEXT_LENGTH).default(''),
  geo: latLngSchema,
});

const countryCodeSchema = z.string().superRefine((value, ctx) => {
  const result = validateCragCountry(value);
  if (!result.ok) ctx.addIssue(result.error);
}).transform((value) => {
  const result = validateCragCountry(value);
  return result.ok ? result.value : value.trim().toUpperCase();
});

const createCragBodySchema = z
  .strictObject({
    id: createCragIdSchema,
    name: cragString(validateCragName),
    source: z.enum(CRAG_SOURCES).default('explorer'),
    country: countryCodeSchema.default(DEFAULT_CRAG_COUNTRY),
    externalId: cragString(validateCragExternalId).optional(),
  })
  .refine(
    (body) => body.source !== 'external' || body.externalId !== undefined,
    { message: CRAG_EXTERNAL_ID_REQUIRED_MESSAGE, path: ['externalId'] },
  )
  .refine(
    (body) => body.source === 'external' || body.externalId === undefined,
    { message: CRAG_EXTERNAL_ID_FORBIDDEN_MESSAGE, path: ['externalId'] },
  );

const cragContentPatchSchema = z
  .strictObject({
    version: versionSchema,
    description: z.array(descriptionSchema).optional(),
    trails: z.array(trailSchema).optional(),
    markers: z.array(markerSchema).optional(),
    images: cragImagesSchema.optional(),
  })
  .refine(
    (patch) =>
      patch.description !== undefined ||
      patch.trails !== undefined ||
      patch.markers !== undefined ||
      patch.images !== undefined,
    { message: 'PATCH body must include description, trails, markers, or images' },
  );

const cragSettingsPatchSchema = z
  .strictObject({
    version: versionSchema,
    name: cragString(validateCragName).optional(),
    published: z.boolean().optional(),
    country: countryCodeSchema.optional(),
  })
  .refine(
    (patch) => (
      patch.name !== undefined
      || patch.published !== undefined
      || patch.country !== undefined
    ),
    { message: 'PATCH body must include name, published, or country' },
  );

const sectorBodySchema = z.object({
  name: nonemptyString(MAX_NAME_LENGTH),
  geo: latLngSchema.nullable().optional(),
  season: nonemptyString(MAX_TEXT_LENGTH).optional(),
  approachTime: nonemptyString(MAX_TEXT_LENGTH).optional(),
  altitude: nonemptyString(MAX_TEXT_LENGTH).optional(),
  orientation: nonemptyString(MAX_TEXT_LENGTH).optional(),
  timeInSun: nonemptyString(MAX_TEXT_LENGTH).optional(),
  routes: routesSchema.default([]),
  images: z.array(imageSchema).default([]),
});

const replaceSectorBodySchema = sectorBodySchema.extend({
  version: versionSchema,
});

const clearableText = nonemptyString(MAX_TEXT_LENGTH).nullable().optional();

const sectorGeoPatchSchema = z
  .object({
    version: versionSchema,
    geo: latLngSchema.optional(),
    name: nonemptyString(MAX_NAME_LENGTH).optional(),
    season: clearableText,
    approachTime: clearableText,
    altitude: clearableText,
    orientation: clearableText,
    timeInSun: clearableText,
    routes: routesSchema.optional(),
    images: z.array(imageSchema).optional(),
  })
  .refine(
    (patch) =>
      patch.geo !== undefined ||
      patch.name !== undefined ||
      patch.season !== undefined ||
      patch.approachTime !== undefined ||
      patch.altitude !== undefined ||
      patch.orientation !== undefined ||
      patch.timeInSun !== undefined ||
      patch.routes !== undefined ||
      patch.images !== undefined,
    { message: 'PATCH body must include at least one sector field besides version' },
  );

/** Query string of `DELETE …/sectors/:sectorId`: the sector version the caller last read. */
const sectorDeleteQuerySchema = z.object({
  version: z.coerce.number().pipe(versionSchema),
});

/** A date or date-time string, such as `2026-12-01` or `2026-12-01T08:00:00Z`. A date alone is in UTC. */
const auditDateSchema = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), 'must be a date');

/** Query string of `GET /api/audit`. Unknown parameters are rejected, so a typo never drops a filter. */
const auditQuerySchema = z.strictObject({
  cragId: nonemptyString(CRAG_ID_MAX_LENGTH).optional(),
  uid: nonemptyString(128).optional(),
  email: nonemptyString(320).transform((value) => value.toLowerCase()).optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  subAction: z.enum(AUDIT_SUB_ACTIONS).optional(),
  routeId: nonemptyString(MAX_ROUTE_ID_LENGTH).optional(),
  targetId: nonemptyString(500).optional(),
  from: auditDateSchema.transform((value) => new Date(value)).optional(),
  to: auditDateSchema.transform(auditEndDate).optional(),
  cursor: z.string().regex(AUDIT_CURSOR_PATTERN, 'is not a cursor from a previous page').optional(),
  limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_MAX).default(AUDIT_PAGE_DEFAULT),
});

/** Query string of `GET /api/routes/:routeId/feed`. Unknown parameters are rejected. */
const routeFeedQuerySchema = z.strictObject({
  filter: z.enum(ROUTE_FEED_FILTERS).default('comments'),
  cursor: z.string().regex(ROUTE_FEED_CURSOR_PATTERN, 'is not a cursor from a previous page').optional(),
  limit: z.coerce.number().int().min(1).max(ROUTE_FEED_PAGE_MAX).default(ROUTE_FEED_PAGE_SIZE),
});

/** A Firebase Auth uid in a path or a query. */
const uidSchema = nonemptyString(128);

/**
 * Query string of `GET /api/admin/activity`. Unknown parameters are rejected.
 * `uid` and `email` both name the author, so only one may be given.
 */
const activityQuerySchema = z
  .strictObject({
    uid: uidSchema.optional(),
    email: nonemptyString(320).transform((value) => value.toLowerCase()).optional(),
    from: auditDateSchema.transform((value) => new Date(value)).optional(),
    to: auditDateSchema.transform(auditEndDate).optional(),
    cursor: z.string().regex(ACTIVITY_CURSOR_PATTERN, 'is not a cursor from a previous page').optional(),
    limit: z.coerce.number().int().min(1).max(ACTIVITY_PAGE_MAX).default(ACTIVITY_PAGE_SIZE),
  })
  .refine((query) => query.uid === undefined || query.email === undefined, {
    message: 'give uid or email, not both',
    path: ['email'],
  });

/**
 * A calendar day, from 1900 to tomorrow in UTC: east of Greenwich the
 * climber's today can already be tomorrow there.
 */
const ascentDateSchema = z
  .string()
  .trim()
  .regex(DATE_ONLY_PATTERN, 'must be a date as YYYY-MM-DD')
  .refine(isCalendarDay, 'must be a real date')
  .refine((value) => value >= EARLIEST_ASCENT_DATE, `must be ${EARLIEST_ASCENT_DATE} or later`)
  .refine((value) => value <= latestAscentDay(), 'must not be in the future');

/** Body of an ascent create or replace. Null, like a field left out, means not given. */
const ascentWriteSchema = z
  .strictObject({
    date: ascentDateSchema,
    type: z.enum(ASCENT_TYPES),
    tries: z.number().int().min(ASCENT_TRIES_MIN).max(ASCENT_TRIES_MAX).nullish(),
    gradeOpinion: optionalText(MAX_GRADE_LENGTH),
    rating: z.number().int().min(0).max(ASCENT_RATING_MAX).nullish(),
    comment: optionalText(ASCENT_COMMENT_MAX_LENGTH),
  })
  .refine((body) => body.type === 'redpoint' || body.tries == null, {
    message: 'only a redpoint has tries: an onsight or a flash is the first try',
    path: ['tries'],
  });

/** Plain text. The explorer renders it as text, never as HTML. */
const routeCommentWriteSchema = z.strictObject({
  comment: nonemptyString(ROUTE_COMMENT_MAX_LENGTH),
});

/** Body of `PUT /api/me/profile`. Blank or null clears the name. */
const profileWriteSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .max(PROFILE_NAME_MAX_LENGTH)
    .nullable()
    .transform((value) => value || null),
});

const clientErrorContextSchema = z
  .record(
    z.string().max(64),
    z.union([clippedString(CLIENT_ERROR_MAX_CONTEXT_TEXT), z.number(), z.boolean(), z.null()]),
  )
  .refine(
    (context) => Object.keys(context).length <= CLIENT_ERROR_MAX_CONTEXT_KEYS,
    `must have at most ${CLIENT_ERROR_MAX_CONTEXT_KEYS} keys`,
  );

/**
 * Body of `POST /api/client-errors`. Long text is trimmed, not rejected, so a
 * report is never lost for being a little too long. Unknown fields are dropped,
 * so an older server accepts a newer client's report.
 */
const clientErrorSchema = z.object({
  kind: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'must be a short lowercase name'),
  name: clippedString(CLIENT_ERROR_MAX_NAME).optional(),
  message: clippedString(CLIENT_ERROR_MAX_MESSAGE),
  stack: clippedString(CLIENT_ERROR_MAX_STACK).optional(),
  componentStack: clippedString(CLIENT_ERROR_MAX_STACK).optional(),
  path: clippedString(CLIENT_ERROR_MAX_PATH).optional(),
  cragId: clippedString(CLIENT_ERROR_MAX_SHORT_TEXT).optional(),
  release: clippedString(64).optional(),
  online: z.boolean().optional(),
  standalone: z.boolean().optional(),
  requestId: clippedString(64).optional(),
  occurredAt: clippedString(40).optional(),
  context: clientErrorContextSchema.optional(),
});

// The schemas above call these at load time. Function declarations are hoisted.
function nonemptyString(max: number) {
  return z.string().trim().min(1).max(max);
}

function clippedString(max: number) {
  return z.string().transform((value) => value.slice(0, max));
}

/** Blank, null, or left out: not given. */
function optionalText(max: number) {
  return z.string().trim().max(max).nullish().transform((value) => value || undefined);
}

/** False for a day that does not exist, such as 2026-02-31. */
function isCalendarDay(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Tomorrow in UTC, `YYYY-MM-DD`. */
function latestAscentDay(): string {
  return new Date(Date.now() + DAY_MS).toISOString().slice(0, 10);
}

/** `to` is inclusive, so a date alone stands for that whole day: its last millisecond. */
function auditEndDate(value: string): Date {
  const date = new Date(value);
  return DATE_ONLY_PATTERN.test(value) ? new Date(date.getTime() + DAY_MS - 1) : date;
}

function formatIssue(error: ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid request';
  const path = issue.path.join('.');
  return path ? `${path}: ${issue.message}` : issue.message;
}

function parseWith<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw badRequest(formatIssue(result.error));
  }
  return result.data;
}

function cragString(validate: (value: string) => CragFieldCheck) {
  return z.string().superRefine((value, ctx) => {
    const result = validate(value);
    if (!result.ok) ctx.addIssue(result.error);
  }).transform((value) => value.trim());
}

function normalizeRoutes(routes: z.infer<typeof routeSchema>[]): Route[] {
  return routes.map((route) => {
    const normalized: Route = {
      id: route.id ?? randomUUID(),
      name: route.name,
      grade: route.grade,
      sectorName: route.sectorName ?? '',
      description: route.description,
      tags: route.tags,
      images: route.images,
    };
    if (route.rating !== undefined) normalized.rating = route.rating;
    if (route.ratingVotes !== undefined) normalized.ratingVotes = route.ratingVotes;
    if (route.type !== undefined) normalized.type = route.type;
    if (route.height !== undefined) normalized.height = route.height;
    if (route.videos !== undefined) normalized.videos = route.videos;
    return normalized;
  });
}

function toSectorWrite(body: z.infer<typeof sectorBodySchema>): SectorWriteInput {
  const sector: SectorWriteInput = {
    name: body.name,
    geo: body.geo ?? null,
    routes: normalizeRoutes(body.routes).map((route) => ({
      ...route,
      sectorName: body.name,
    })),
    images: body.images,
  };
  if (body.season !== undefined) sector.season = body.season;
  if (body.approachTime !== undefined) sector.approachTime = body.approachTime;
  if (body.altitude !== undefined) sector.altitude = body.altitude;
  if (body.orientation !== undefined) sector.orientation = body.orientation;
  if (body.timeInSun !== undefined) sector.timeInSun = body.timeInSun;
  return sector;
}

function parseCragId(value: unknown): string {
  return parseWith(cragIdSchema, value);
}

function parseSectorId(value: unknown): string {
  return parseWith(sectorIdSchema, value);
}

function parseRouteId(value: unknown): string {
  return parseWith(routeIdSchema, value);
}

function parseObjectId(value: unknown): BSON.ObjectId {
  return new BSON.ObjectId(parseWith(objectIdSchema, value));
}

function parseMemberUserId(value: unknown): string {
  return parseWith(memberUserIdSchema, value);
}

function parseMemberRole(body: unknown): CragMemberRole {
  return parseWith(memberRoleBodySchema, body).role;
}

function parseAccountEmail(value: unknown): string {
  if (typeof value !== 'string') {
    throw badRequest('email is required');
  }
  return parseWith(accountEmailSchema, value.trim().toLowerCase());
}

function parseCreateCrag(body: unknown): CragCreateInput {
  const parsed = parseWith(createCragBodySchema, body);
  const input: CragCreateInput = {
    name: parsed.name,
    cragId: parsed.id,
    source: parsed.source,
    country: parsed.country,
  };
  if (parsed.externalId !== undefined) input.externalId = parsed.externalId;
  return input;
}

function parseCragContentPatch(body: unknown): CragContentPatchInput {
  return parseWith(cragContentPatchSchema, body);
}

function parseCragSettingsPatch(body: unknown): CragSettingsPatchInput {
  return parseWith(cragSettingsPatchSchema, body);
}

function parseSectorWrite(body: unknown): SectorWriteInput {
  return toSectorWrite(parseWith(sectorBodySchema, body));
}

function parseSectorPatch(body: unknown): SectorPatch & { version: number } {
  const parsed = parseWith(sectorGeoPatchSchema, body);
  const patch: SectorPatch & { version: number } = { version: parsed.version };
  if (parsed.geo !== undefined) patch.geo = parsed.geo;
  if (parsed.name !== undefined) patch.name = parsed.name;
  if (parsed.season !== undefined) patch.season = parsed.season;
  if (parsed.approachTime !== undefined) patch.approachTime = parsed.approachTime;
  if (parsed.altitude !== undefined) patch.altitude = parsed.altitude;
  if (parsed.orientation !== undefined) patch.orientation = parsed.orientation;
  if (parsed.timeInSun !== undefined) patch.timeInSun = parsed.timeInSun;
  if (parsed.routes !== undefined) patch.routes = normalizeRoutes(parsed.routes);
  if (parsed.images !== undefined) patch.images = parsed.images;
  return patch;
}

function parseReplaceSector(body: unknown): { version: number; sector: SectorWriteInput } {
  const parsed = parseWith(replaceSectorBodySchema, body);
  const { version, ...sectorBody } = parsed;
  return { version, sector: toSectorWrite(sectorBody) };
}

function parseSectorDeleteVersion(query: unknown): number {
  return parseWith(sectorDeleteQuerySchema, query).version;
}

function parseAuditQuery(query: unknown): AuditQuery {
  return parseWith(auditQuerySchema, query);
}

/** `email` is for the route to look up: the store filters by `uid` only. */
function parseActivityQuery(query: unknown): ActivityQuery & { email?: string } {
  return parseWith(activityQuerySchema, query);
}

function parseUserId(value: unknown): string {
  return parseWith(uidSchema, value);
}

function parseRouteFeedQuery(query: unknown): RouteFeedQuery {
  return parseWith(routeFeedQuerySchema, query);
}

function parseClientErrorReport(body: unknown): ClientErrorReport {
  return parseWith(clientErrorSchema, body);
}

function parseAscentWrite(body: unknown): AscentWrite {
  const parsed = parseWith(ascentWriteSchema, body);
  const input: AscentWrite = { date: parsed.date, type: parsed.type };
  if (parsed.tries != null) input.tries = parsed.tries;
  if (parsed.gradeOpinion !== undefined) input.gradeOpinion = parsed.gradeOpinion;
  if (parsed.rating != null) input.rating = parsed.rating;
  if (parsed.comment !== undefined) input.comment = parsed.comment;
  return input;
}

function parseRouteCommentWrite(body: unknown): RouteCommentWrite {
  return parseWith(routeCommentWriteSchema, body);
}

function parseProfileWrite(body: unknown): MyProfile {
  return parseWith(profileWriteSchema, body);
}

export {
  parseActivityQuery,
  parseAscentWrite,
  parseAuditQuery,
  parseClientErrorReport,
  parseCragContentPatch,
  parseCragId,
  parseCragSettingsPatch,
  parseCreateCrag,
  parseAccountEmail,
  parseMemberRole,
  parseMemberUserId,
  parseObjectId,
  parseProfileWrite,
  parseReplaceSector,
  parseRouteCommentWrite,
  parseRouteFeedQuery,
  parseRouteId,
  parseSectorDeleteVersion,
  parseSectorPatch,
  parseSectorId,
  parseSectorWrite,
  parseUserId,
};
