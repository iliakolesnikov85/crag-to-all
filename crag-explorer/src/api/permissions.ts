import { getAuthAccount } from '../auth/session';
import type { CragSource } from '../types';

/**
 * A superadmin manages every crag. An owner or admin manages a crag in the
 * membership list loaded at sign-in. Managing covers what the app owns on
 * every crag, extracted ones included: the gallery and the members list.
 */
export function canManageCrag(cragId: string): boolean {
  const account = getAuthAccount();
  if (!account) return false;
  if (account.superadmin) return true;
  const role = account.roles?.[cragId];
  return role === 'owner' || role === 'admin';
}

/**
 * Content edits (description, map, sectors, routes). Extracted crags keep the
 * extract's content, so they stay read-only here for every signed-in user,
 * including a superadmin.
 */
export function canEditCrag(crag: { id: string; source?: CragSource }): boolean {
  return crag.source !== 'external' && canManageCrag(crag.id);
}

/**
 * The audit log: a superadmin reads every crag's entries, an owner or admin
 * those of their own crags. Roles not loaded yet, as on the basic account a
 * slow sign-in opens with, read as no crags.
 */
export function canViewAudit(): boolean {
  const account = getAuthAccount();
  if (!account) return false;
  if (account.superadmin) return true;
  return Object.values(account.roles ?? {}).some((role) => role === 'owner' || role === 'admin');
}

/** A superadmin or an owner of this crag may add, change, and remove members. */
export function canManageMembers(cragId: string): boolean {
  const account = getAuthAccount();
  if (!account) return false;
  if (account.superadmin) return true;
  return account.roles?.[cragId] === 'owner';
}
