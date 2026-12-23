import type { RouteFeedFilter } from '@crag-to-all/shared-crag';
import {
  BSON,
  type AscentDocument,
  type Db,
  type Document,
  type RouteCommentDocument,
  type WithId,
} from '@crag-to-all/shared-firebase';
import { ascentsCol, routeCommentsCol } from './collections';
import { routeRefFilter, type ResolvedRoute } from './routeRefs';

interface FeedCursor {
  day: string;
  createdAt: Date;
  id: BSON.ObjectId;
}

function encodeCursor(doc: RouteFeedDocument): string {
  return `${doc.day}_${doc.createdAt.getTime()}_${doc._id.toHexString()}`;
}

function decodeCursor(cursor: string): FeedCursor | null {
  const match = ROUTE_FEED_CURSOR_PATTERN.exec(cursor);
  if (!match) return null;
  return {
    day: match[1],
    createdAt: new Date(Number(match[2])),
    id: new BSON.ObjectId(match[3]),
  };
}

/**
 * Ascents the `comments` filter keeps: those with a comment, and those with a
 * grade the climber gave, which the feed shows as "Felt".
 */
function ascentsWithOpinion(found: ResolvedRoute): Document {
  return {
    $and: [
      routeRefFilter<AscentDocument>(found),
      {
        $or: [
          { comment: { $type: 'string', $ne: '' } },
          { gradeOpinion: { $exists: true } },
        ],
      },
    ],
  };
}

/** Items after the cursor's item in feed order. */
function afterCursor(after: FeedCursor): Document {
  return {
    $or: [
      { day: { $lt: after.day } },
      { day: after.day, createdAt: { $lt: after.createdAt } },
      { day: after.day, createdAt: after.createdAt, _id: { $lt: after.id } },
    ],
  };
}

/** `<day>_<createdAt in ms>_<_id hex>`. `parseRouteFeedQuery` checks a cursor against it. */
export const ROUTE_FEED_CURSOR_PATTERN = /^(\d{4}-\d{2}-\d{2})_(\d{1,15})_([0-9a-f]{24})$/;

/**
 * An ascent or a comment as the feed reads it. `day` orders the feed: an
 * ascent's `date`, or the UTC day a comment was written.
 */
export type RouteFeedDocument =
  | (WithId<AscentDocument> & { kind: 'ascent'; day: string })
  | (WithId<RouteCommentDocument> & { kind: 'comment'; day: string });

export interface RouteFeedQuery {
  filter: RouteFeedFilter;
  /** `nextCursor` of the previous page. */
  cursor?: string;
  limit: number;
}

export interface StoredRouteFeedPage {
  items: RouteFeedDocument[];
  nextCursor: string | null;
}

/**
 * A route's comments and ascents in one list, newest day first, and the
 * latest saved first within a day. With `comments`, only ascents with a
 * comment or a grade of the climber's own. A route has few of them, so the
 * cursor is matched after the union.
 */
export async function listRouteFeed(
  db: Db,
  found: ResolvedRoute,
  query: RouteFeedQuery,
): Promise<StoredRouteFeedPage> {
  const ascentMatch = query.filter === 'comments'
    ? ascentsWithOpinion(found)
    : routeRefFilter<AscentDocument>(found);
  const after = query.cursor ? decodeCursor(query.cursor) : null;
  const pipeline: Document[] = [
    { $match: ascentMatch },
    { $addFields: { kind: { $literal: 'ascent' }, day: '$date' } },
    {
      $unionWith: {
        coll: routeCommentsCol(db).collectionName,
        pipeline: [
          { $match: routeRefFilter<RouteCommentDocument>(found) },
          {
            $addFields: {
              kind: { $literal: 'comment' },
              day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            },
          },
        ],
      },
    },
    ...(after ? [{ $match: afterCursor(after) }] : []),
    { $sort: { day: -1, createdAt: -1, _id: -1 } },
    { $limit: query.limit + 1 },
  ];
  const docs = await ascentsCol(db).aggregate<RouteFeedDocument>(pipeline).toArray();
  const items = docs.slice(0, query.limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: docs.length > query.limit && last ? encodeCursor(last) : null,
  };
}
