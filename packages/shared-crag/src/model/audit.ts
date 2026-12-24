/** One action per crag-api route that changes something. */
export const AUDIT_ACTIONS = [
  'crag.create',
  'crag.update',
  'crag.settings',
  'crag.delete',
  'sector.create',
  'sector.replace',
  'sector.update',
  'sector.delete',
  'member.upsert',
  'member.delete',
  'image.upload',
  'gallery.upload',
  'ascent.delete',
  'comment.delete',
  'user.block',
  'user.unblock',
] as const;

/**
 * What an entry did to an element inside its target, such as a route of a
 * sector. Routes have no routes of their own in the API: a sector write
 * changes them.
 */
export const AUDIT_SUB_ACTIONS = ['route.create', 'route.update', 'route.delete'] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditSubAction = (typeof AUDIT_SUB_ACTIONS)[number];

export type AuditTargetType = 'crag' | 'sector' | 'member' | 'image' | 'ascent' | 'comment' | 'user';

/** A signed-in account, as its verified ID token named it at the time. */
export interface AuditUserActor {
  type: 'user';
  uid: string;
  email: string | null;
  superadmin: boolean;
}

/** A script or scheduled job, such as a restore or the extract. */
export interface AuditSystemActor {
  type: 'system';
  name: string;
  runUrl?: string;
  triggeredBy?: string;
}

export type AuditActor = AuditUserActor | AuditSystemActor;

export interface AuditTarget {
  type: AuditTargetType;
  /** Crag id, sector id, member uid, image file name, ascent id, comment id, or a blocked user's uid. */
  id: string;
  /** Name at the time of the change, so a deleted sector still reads well. */
  label?: string;
}

/** Stands in for a value too large to keep in an entry. */
export interface AuditOmittedValue {
  omitted: true;
  bytes: number;
}

/** A missing side means the field was absent then. */
export interface AuditValueChange {
  before?: unknown;
  after?: unknown;
}

/**
 * One difference between the before and after state.
 * `set`: a field got a new value. `added`, `removed`, `changed`: one element of
 * an array whose elements have an `id` or `imageFile`, such as routes or images.
 * `reordered`: the same elements in another order.
 */
export type AuditChange =
  | ({ op: 'set'; field: string } & AuditValueChange)
  | { op: 'added' | 'removed'; field: string; key: string; label?: string; value: unknown }
  | {
    op: 'changed';
    field: string;
    key: string;
    label?: string;
    fields: Record<string, AuditValueChange>;
  }
  | { op: 'reordered'; field: string };

/** One element an entry added, changed, or removed inside its target, such as a route of a sector. */
export interface AuditSubChange {
  action: AuditSubAction;
  /** The route id. */
  id: string;
  /** Name at the time of the change. */
  label?: string;
}

/** One `audit_log` document, without its `_id`. */
export interface AuditEntry {
  ts: Date;
  action: AuditAction;
  actor: AuditActor;
  cragId?: string;
  target: AuditTarget;
  versions?: { before?: number; after?: number };
  /** For an update: what changed. */
  changes?: AuditChange[];
  /**
   * Routes the change added, edited, or removed, including those a sector
   * create or delete brought or took with it. Absent when there are none.
   */
  subChanges?: AuditSubChange[];
  /** For a create or a delete: the whole created or deleted state. */
  snapshot?: unknown;
  meta?: Record<string, unknown>;
  /** Values were dropped to keep the entry small. Field names are kept. */
  truncated?: boolean;
  /** Matches the `requestId` of the request's log lines. */
  requestId?: string;
}

/** An entry as `GET /api/audit` returns it. */
export interface AuditEntryView extends Omit<AuditEntry, 'ts'> {
  id: string;
  ts: string;
  /** The actor's current Auth profile. Null for a system actor, or when it could not be read. */
  actorAccount: { email: string | null; name: string | null } | null;
}

export interface AuditPage {
  entries: AuditEntryView[];
  /** Pass as `cursor` for the next, older page. Null on the last page. */
  nextCursor: string | null;
}
