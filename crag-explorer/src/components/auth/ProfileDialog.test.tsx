import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/apiError';
import { deleteMyAccount } from '../../api/profile';
import { createAppQueryClient, queryKeys } from '../../api/queryClient';
import { isCurrentUser, signOutCurrentUser } from '../../auth/firebaseAuth';
import { saveDisplayName } from '../../auth/profileName';
import { signInTestUser } from '../../test/authAccount';
import { chooseConfirm, setNavigatorOnLine, withQueryClient } from '../../test/helpers';
import ProfileDialog from './ProfileDialog';

vi.mock('../../api/profile', () => ({
  deleteMyAccount: vi.fn(),
}));

vi.mock('../../auth/profileName', () => ({
  saveDisplayName: vi.fn(),
}));

vi.mock('../../auth/firebaseAuth', () => ({
  isCurrentUser: vi.fn(() => true),
  sendPasswordReset: vi.fn(),
  signOutCurrentUser: vi.fn(),
}));

function saveName(name: string): void {
  // The label holds the Save button too, so the box is the dialog's only textbox.
  fireEvent.change(screen.getByRole('textbox'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
}

describe('ProfileDialog', () => {
  afterEach(() => {
    vi.mocked(saveDisplayName).mockReset();
    vi.mocked(deleteMyAccount).mockReset();
    vi.mocked(signOutCurrentUser).mockReset();
    vi.mocked(isCurrentUser).mockReset().mockReturnValue(true);
    setNavigatorOnLine(true);
  });

  it.each([
    ['rate_limited', 429, 'Too many name changes. Try again in 12 minutes.'],
    ['blocked', 403, 'This account is blocked'],
  ])('shows the API\'s message for %s', async (code, status, message) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    signInTestUser();
    vi.mocked(saveDisplayName).mockRejectedValue(new ApiError(message, status, 'req-1', code));
    render(withQueryClient(<ProfileDialog onClose={() => undefined} />));

    saveName('Clara');

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('keeps its own message for any other failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    signInTestUser();
    vi.mocked(saveDisplayName).mockRejectedValue(new ApiError('Could not save the name', 502, 'req-1', 'accounts_failed'));
    render(withQueryClient(<ProfileDialog onClose={() => undefined} />));

    saveName('Clara');

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the name. Try again.');
  });

  it('deletes the account after a confirm, signs out, and drops the cached logbook', async () => {
    signInTestUser();
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.myAscents('test-user'), []);
    client.setQueryData(queryKeys.routeFeed('r1', 'all'), { pages: [], pageParams: [] });
    const onClose = vi.fn();
    render(withQueryClient(<ProfileDialog onClose={onClose} />, client));

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(deleteMyAccount).not.toHaveBeenCalled();
    chooseConfirm('Delete account', 'Delete account');

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(deleteMyAccount).toHaveBeenCalledTimes(1);
    expect(signOutCurrentUser).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(queryKeys.myAscents('test-user'))).toBeUndefined();
    expect(client.getQueryState(queryKeys.routeFeed('r1', 'all'))?.isInvalidated).toBe(true);
  });

  it('deletes nothing when the confirm is cancelled', async () => {
    signInTestUser();
    render(withQueryClient(<ProfileDialog onClose={() => undefined} />));

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    await act(async () => chooseConfirm('Delete account', 'Cancel'));

    expect(deleteMyAccount).not.toHaveBeenCalled();
  });

  it.each([
    ['superadmin_account', 409, 'A superadmin account cannot be deleted here'],
    ['account_not_deleted', 502, 'Your data was deleted, but the account was not. Try again.'],
  ])('stays signed in and shows an error for %s', async (code, status, message) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    signInTestUser();
    vi.mocked(deleteMyAccount).mockRejectedValue(new ApiError(message, status, 'req-1', code));
    render(withQueryClient(<ProfileDialog onClose={() => undefined} />));

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    chooseConfirm('Delete account', 'Delete account');

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(signOutCurrentUser).not.toHaveBeenCalled();
  });

  it('refreshes the cached logbook and feeds after a failure, since the data may be gone', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    signInTestUser();
    vi.mocked(deleteMyAccount).mockRejectedValue(new ApiError('Not deleted', 502, 'req-1', 'account_not_deleted'));
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.myAscents('test-user'), []);
    client.setQueryData(queryKeys.routeFeed('r1', 'all'), { pages: [], pageParams: [] });
    render(withQueryClient(<ProfileDialog onClose={() => undefined} />, client));

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    chooseConfirm('Delete account', 'Delete account');

    await screen.findByRole('alert');
    expect(client.getQueryState(queryKeys.myAscents('test-user'))?.isInvalidated).toBe(true);
    expect(client.getQueryState(queryKeys.routeFeed('r1', 'all'))?.isInvalidated).toBe(true);
  });

  it('deletes nothing when another account signed in during the confirm', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    signInTestUser();
    render(withQueryClient(<ProfileDialog onClose={() => undefined} />));

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    vi.mocked(isCurrentUser).mockReturnValue(false);
    chooseConfirm('Delete account', 'Delete account');

    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was deleted.');
    expect(isCurrentUser).toHaveBeenCalledWith('test-user');
    expect(deleteMyAccount).not.toHaveBeenCalled();
    expect(signOutCurrentUser).not.toHaveBeenCalled();
  });

  it('says the account is gone when only the sign-out failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    signInTestUser();
    vi.mocked(signOutCurrentUser).mockRejectedValue(new Error('No storage'));
    render(withQueryClient(<ProfileDialog onClose={() => undefined} />));

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    chooseConfirm('Delete account', 'Delete account');

    expect(await screen.findByRole('alert')).toHaveTextContent('Your account was deleted');
  });

  it('cannot delete the account offline', () => {
    setNavigatorOnLine(false);
    signInTestUser();
    render(withQueryClient(<ProfileDialog onClose={() => undefined} />));

    expect(screen.getByRole('button', { name: 'Delete account' })).toBeDisabled();
  });
});
