import { useId, useState, type FormEvent } from 'react';
import { PROFILE_NAME_MAX_LENGTH } from '@crag-to-all/shared-crag';
import { useMutation } from '@tanstack/react-query';
import { sendPasswordReset } from '../../auth/firebaseAuth';
import { saveDisplayName } from '../../auth/profileName';
import { useAuthSession } from '../../auth/useAuthSession';
import { useDeleteAccount } from '../../auth/useDeleteAccount';
import { confirm } from '../../context/ConfirmContext';
import { useOnlineStatus } from '../../utils/browser/useOnlineStatus';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import './ProfileDialog.scss';

/** Codes whose message tells the user what to do, such as when to try again. */
const SHOWN_CODES: ReadonlySet<unknown> = new Set([
  // From crag-api.
  'rate_limited',
  'blocked',
  'superadmin_account',
  'account_deleted',
  'account_not_deleted',
  // From useDeleteAccount.
  'account_changed',
  'sign_out_failed',
]);

interface ProfileDialogProps {
  onClose: () => void;
}

function actionError(error: unknown, fallback: string): string {
  const code = error && typeof error === 'object' && 'code' in error
    ? (error as { code: unknown }).code
    : '';
  if (SHOWN_CODES.has(code) && error instanceof Error) {
    return error.message;
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many emails were sent. Wait a few minutes and try again.';
  }
  if (code === 'auth/requires-recent-login') {
    return 'Sign in again, then try once more.';
  }
  if (code === 'auth/network-request-failed') {
    return 'A network error occurred. Check your connection and try again.';
  }
  return fallback;
}

function ProfileDialog({ onClose }: ProfileDialogProps) {
  const account = useAuthSession();
  const online = useOnlineStatus();
  const nameId = useId();
  const [name, setName] = useState(account?.displayName ?? '');
  const saveName = useMutation({
    mutationFn: (nextName: string) => saveDisplayName(nextName),
    onError: (error) => {
      console.error('Failed to save the profile name:', error);
    },
  });
  const sendReset = useMutation({
    mutationFn: (address: string) => sendPasswordReset(address),
    onError: (error) => {
      console.error('Failed to send the password reset:', error);
    },
  });

  const deleteAccount = useDeleteAccount();

  const busy = saveName.isPending || sendReset.isPending || deleteAccount.isPending;
  const email = account?.email?.trim() ?? '';
  // Saving the name it already has is allowed: when crag-api saved it to
  // Firebase Auth but not to the profile, saving again puts both in step.
  // A name over the limit can come from sign-up or from Google.
  const nameTooLong = name.trim().length > PROFILE_NAME_MAX_LENGTH;

  const close = () => {
    if (busy) return;
    onClose();
  };

  const submitName = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || nameTooLong) return;
    saveName.mutate(name);
  };

  const requestReset = () => {
    if (busy || !email) return;
    sendReset.mutate(email);
  };

  const requestDelete = async () => {
    if (busy || !online || !account) return;
    const confirmed = await confirm({
      title: 'Delete account',
      message: 'Delete your account, with your ascents, comments, and crag roles? This cannot be undone.',
      confirmLabel: 'Delete account',
      destructive: true,
    });
    if (confirmed) deleteAccount.mutate(account.uid, { onSuccess: onClose });
  };

  return (
    <Modal
      open
      compact
      title="Profile"
      closeOnBackdrop={!busy}
      onClose={close}
    >
      <form className="profile-dialog" onSubmit={submitName}>
        <p className="profile-dialog__email">
          <span className="profile-dialog__label">Email</span>
          <span>{email || 'No email on this account.'}</span>
        </p>
        <label className="profile-dialog__field" htmlFor={nameId}>
          <span className="profile-dialog__label">Name</span>
          <span className="profile-dialog__name-row">
            <input
              id={nameId}
              className="profile-dialog__input"
              type="text"
              autoComplete="nickname"
              maxLength={PROFILE_NAME_MAX_LENGTH}
              value={name}
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                saveName.reset();
              }}
            />
            <Button type="submit" disabled={busy || nameTooLong}>
              {saveName.isPending ? 'Saving...' : 'Save name'}
            </Button>
          </span>
        </label>
        {nameTooLong ? (
          <p className="profile-dialog__error" role="alert">
            {`A name can have at most ${PROFILE_NAME_MAX_LENGTH} characters.`}
          </p>
        ) : null}
        {saveName.isSuccess ? (
          <p className="profile-dialog__notice" role="status">
            Name saved.
          </p>
        ) : null}
        {saveName.isError ? (
          <p className="profile-dialog__error" role="alert">
            {actionError(saveName.error, 'Could not save the name. Try again.')}
          </p>
        ) : null}
        <div className="profile-dialog__action">
          <Button
            type="button"
            variant="secondary"
            disabled={busy || !email}
            onClick={requestReset}
          >
            {sendReset.isPending ? 'Sending...' : 'Reset password'}
          </Button>
          {sendReset.isSuccess ? (
            <p className="profile-dialog__notice" role="status">
              Check your email for a link to reset your password.
            </p>
          ) : null}
          {sendReset.isError ? (
            <p className="profile-dialog__error" role="alert">
              {actionError(sendReset.error, 'Could not send the password reset. Try again.')}
            </p>
          ) : null}
        </div>
        <div className="profile-dialog__action profile-dialog__action--delete">
          <Button
            type="button"
            variant="danger"
            disabled={busy || !online}
            onClick={() => void requestDelete()}
          >
            {deleteAccount.isPending ? 'Deleting...' : 'Delete account'}
          </Button>
          {!online ? (
            <p className="profile-dialog__hint">Connect to the internet to delete your account.</p>
          ) : null}
          {deleteAccount.isError ? (
            <p className="profile-dialog__error" role="alert">
              {actionError(deleteAccount.error, 'Could not delete the account. Try again.')}
            </p>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}

export default ProfileDialog;
