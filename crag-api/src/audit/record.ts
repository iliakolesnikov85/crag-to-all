import type {
  AuditAction,
  AuditChange,
  AuditEntry,
  AuditOmittedValue,
  AuditTarget,
  AuditValueChange,
} from '@crag-to-all/shared-crag';
import type { Db } from '@crag-to-all/shared-firebase';
import type { Request, Response } from 'express';
import { currentRequestContext, logError } from '../log/logger';
import { insertAuditEntry } from '../store';
import type { AuthCaller } from '../types';
import { byteSize, capAuditValue, diffForAudit, isFields } from './diff';
import { subChangesFromDiff, subChangesFromState } from './subChanges';

/** Larger entries keep field names and replace values with their sizes, so `audit_log` stays small. */
const MAX_AUDIT_ENTRY_BYTES = 256 * 1024;

function isOmitted(value: unknown): value is AuditOmittedValue {
  return typeof value === 'object' && value !== null && (value as AuditOmittedValue).omitted === true;
}

function omitValue(value: unknown): unknown {
  return isOmitted(value) ? value : capAuditValue(value, 0);
}

function omitValueChange(change: AuditValueChange): AuditValueChange {
  return {
    ...('before' in change ? { before: omitValue(change.before) } : {}),
    ...('after' in change ? { after: omitValue(change.after) } : {}),
  };
}

function omitChangeValues(change: AuditChange): AuditChange {
  switch (change.op) {
    case 'set':
      return { op: 'set', field: change.field, ...omitValueChange(change) };
    case 'added':
    case 'removed':
      return { ...change, value: omitValue(change.value) };
    case 'changed':
      return {
        ...change,
        fields: Object.fromEntries(
          Object.entries(change.fields).map(([name, value]) => [name, omitValueChange(value)]),
        ),
      };
    case 'reordered':
      return change;
  }
}

/**
 * Caps each top-level field at `maxBytes`, so a deleted crag keeps its small
 * fields when its trails are huge. With 0, only the names and sizes stay.
 */
function capSnapshotFields(snapshot: unknown, maxBytes?: number): unknown {
  if (!isFields(snapshot)) return omitValue(snapshot);
  return Object.fromEntries(
    Object.entries(snapshot).map(([field, value]) => [field, capAuditValue(value, maxBytes)]),
  );
}

/**
 * `entry`, or a smaller copy marked `truncated` when it is over
 * `MAX_AUDIT_ENTRY_BYTES`. Field names always stay. Changes keep only names
 * and sizes, which fit: a sector holds a few dozen routes at most, and a crag
 * at most `MAX_CRAG_IMAGES` photos. A snapshot keeps its small fields when
 * they fit, and otherwise only the names and sizes of its fields. Sub-changes
 * stay whole: they hold only route ids and names, and the filters need them.
 */
function fitEntry(entry: AuditEntry): AuditEntry {
  if (byteSize(entry) <= MAX_AUDIT_ENTRY_BYTES) return entry;
  const smaller: AuditEntry = {
    ...entry,
    truncated: true,
    ...(entry.changes ? { changes: entry.changes.map(omitChangeValues) } : {}),
    ...('snapshot' in entry ? { snapshot: capSnapshotFields(entry.snapshot) } : {}),
  };
  if (!('snapshot' in entry) || byteSize(smaller) <= MAX_AUDIT_ENTRY_BYTES) return smaller;
  return { ...smaller, snapshot: capSnapshotFields(entry.snapshot, 0) };
}

function versionOf(state: object | undefined): number | undefined {
  const version = (state as { version?: unknown } | undefined)?.version;
  return typeof version === 'number' ? version : undefined;
}

function buildEntry(caller: AuthCaller, input: AuditInput, requestId: string | undefined): AuditEntry {
  const { action, cragId, target, before, after, meta } = input;
  const versionBefore = versionOf(before);
  const versionAfter = versionOf(after);
  const hasVersions = versionBefore !== undefined || versionAfter !== undefined;
  const snapshot = before && after ? undefined : (after ?? before);
  const changes = before && after ? diffForAudit(before, after) : undefined;
  const subChanges = changes ? subChangesFromDiff(changes) : subChangesFromState(action, snapshot);
  // Lowercase, so the email filter matches it exactly and uses its index.
  const email = caller.email?.toLowerCase() ?? null;
  return {
    ts: new Date(),
    action,
    actor: { type: 'user', uid: caller.uid, email, superadmin: caller.superadmin },
    ...(cragId ? { cragId } : {}),
    target,
    ...(hasVersions ? {
      versions: {
        ...(versionBefore !== undefined ? { before: versionBefore } : {}),
        ...(versionAfter !== undefined ? { after: versionAfter } : {}),
      },
    } : {}),
    ...(changes ? { changes } : {}),
    ...(subChanges.length > 0 ? { subChanges } : {}),
    ...(snapshot ? { snapshot } : {}),
    ...(meta ? { meta } : {}),
    ...(requestId ? { requestId } : {}),
  };
}

/**
 * What a route changed. Give `before` and `after` for an update, only `after`
 * for a create, and only `before` for a delete, in the shapes the API returns.
 */
export interface AuditInput {
  action: AuditAction;
  cragId?: string;
  target: AuditTarget;
  before?: object;
  after?: object;
  meta?: Record<string, unknown>;
}

/**
 * Writes one `audit_log` entry for a change the caller just saved. Await it
 * before sending the response: Cloud Run throttles CPU once the response is
 * out. A failed write is logged as an error and never fails the request, since
 * the change is already saved.
 */
export async function recordAudit(
  db: Db,
  req: Request,
  res: Response,
  input: AuditInput,
): Promise<void> {
  res.locals.auditRecorded = true;
  const fields = { action: input.action, cragId: input.cragId, targetId: input.target.id };
  if (!req.caller) {
    logError('Could not write an audit entry for a request with no caller', fields);
    return;
  }
  try {
    const entry = fitEntry(buildEntry(req.caller, input, currentRequestContext()?.requestId));
    await insertAuditEntry(db, entry);
  } catch (error) {
    logError('Failed to write an audit entry', fields, error);
  }
}
