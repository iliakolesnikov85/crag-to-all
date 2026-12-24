import { useMutation, useQueryClient } from '@tanstack/react-query';
import { deleteMyAccount } from '../api/profile';
import { queryKeys } from '../api/queryClient';
import { isCurrentUser, signOutCurrentUser } from './firebaseAuth';

async function deleteAccount(uid: string): Promise<void> {
  // Right before the request, which reads the token of whoever is signed in now.
  if (!isCurrentUser(uid)) {
    throw new AccountDeleteError(
      'account_changed',
      'You are no longer signed in to this account. Nothing was deleted.',
    );
  }
  await deleteMyAccount();
  // Another tab signed in to a different account meanwhile. Leave that one alone.
  if (!isCurrentUser(uid)) return;
  try {
    await signOutCurrentUser();
  } catch (error) {
    console.error('Failed to sign out after deleting the account:', error);
    throw new AccountDeleteError('sign_out_failed', 'Your account was deleted, but you were not signed out. Sign out from the menu.');
  }
}

/** A failure outside crag-api. The message is for the user. */
export class AccountDeleteError extends Error {
  readonly code: 'account_changed' | 'sign_out_failed';

  constructor(code: AccountDeleteError['code'], message: string) {
    super(message);
    this.name = 'AccountDeleteError';
    this.code = code;
  }
}

/**
 * Deletes the signed-in user's account and signs out. Takes the uid the user
 * confirmed, and deletes nothing when another account is signed in by then.
 * A failure can come after crag-api deleted the data, so it refreshes the
 * caches too. The caches are cleaned here and not by the caller,
 * since the sign-out closes the dialog that asked for the delete.
 */
export function useDeleteAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['account-delete'],
    mutationFn: deleteAccount,
    onSuccess: (_result, uid) => {
      queryClient.removeQueries({ queryKey: queryKeys.myAscents(uid) });
    },
    onError: (error, uid) => {
      console.error('Failed to delete the account:', error);
      void queryClient.invalidateQueries({ queryKey: queryKeys.myAscents(uid) });
    },
    onSettled: () => {
      // Feeds showed the user's comments and ascents, and crags counted the ascents.
      void queryClient.invalidateQueries({ queryKey: queryKeys.routeFeeds });
      void queryClient.invalidateQueries({ queryKey: queryKeys.cragDetails });
    },
  });
}
