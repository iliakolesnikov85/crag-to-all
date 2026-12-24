import { useState } from 'react';
import {
  MdCheckCircleOutline,
  MdHistory,
  MdLogout,
  MdOutlineForum,
  MdOutlineManageAccounts,
  MdOutlineTerrain,
  MdPerson,
} from 'react-icons/md';
import { useNavigate } from 'react-router';
import { signOutCurrentUser } from '../../auth/firebaseAuth';
import { useAuthSession, useCanViewAudit } from '../../auth/useAuthSession';
import { accountInitials, accountLabel } from '../auth/accountLabel';
import ProfileDialog from '../auth/ProfileDialog';
import OptionsMenu, { type OptionsMenuItem } from '../ui/OptionsMenu';
import './HeaderOptions.scss';

function HeaderOptions() {
  const account = useAuthSession();
  const canViewAudit = useCanViewAudit();
  const navigate = useNavigate();
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const signOut = async () => {
    if (signingOut) return;
    setSignOutError(null);
    setSigningOut(true);
    try {
      await signOutCurrentUser();
    } catch (error) {
      console.error('Sign-out failed:', error);
      setSignOutError('Could not sign out. Try again.');
    } finally {
      setSigningOut(false);
    }
  };

  // This component stays mounted after sign-out. Drop the open Profile flag
  // so the next sign-in does not show the dialog on its own.
  if (!account && profileOpen) setProfileOpen(false);
  if (!account) return null;

  const label = accountLabel(account);
  const initials = accountInitials(account);
  const adminItems: OptionsMenuItem[] = [
    ...(account.superadmin === true
      ? [{ label: 'Manage Crags', icon: <MdOutlineTerrain />, onSelect: () => navigate('/admin/crag-manage') }]
      : []),
    ...(canViewAudit
      ? [{ label: 'Audit Log', icon: <MdHistory />, onSelect: () => navigate('/admin/audit') }]
      : []),
    ...(account.superadmin === true
      ? [{ label: 'Activity', icon: <MdOutlineForum />, onSelect: () => navigate('/admin/activity') }]
      : []),
  ];

  return (
    <div className="header-options">
      <OptionsMenu
        label="Account menu"
        overlay
        header={<span title={label}>{label}</span>}
        items={[
          { label: 'Profile Settings', icon: <MdOutlineManageAccounts />, onSelect: () => setProfileOpen(true) },
          { label: 'My Ascents', icon: <MdCheckCircleOutline />, onSelect: () => navigate('/me/ascents') },
          // A separator keeps the admin tools apart from the user's own pages.
          ...adminItems.map((item, index) => (index === 0 ? { ...item, separatorBefore: true } : item)),
          { label: 'Sign out', icon: <MdLogout />, onSelect: () => void signOut(), separatorBefore: true },
        ]}
        renderButton={({ open, ...buttonProps }) => (
          // The title names the account to screen readers and on hover, since the
          // initials alone do not.
          <button
            type="button"
            className={`header-options__button${open ? ' is-open' : ''}`}
            title={label}
            {...buttonProps}
          >
            {initials ? (
              <span className="header-options__initials" aria-hidden="true">
                {initials}
              </span>
            ) : (
              <MdPerson aria-hidden="true" />
            )}
          </button>
        )}
      />
      {signOutError ? (
        <p className="header-options__error" role="alert">
          {signOutError}
        </p>
      ) : null}
      {profileOpen ? <ProfileDialog onClose={() => setProfileOpen(false)} /> : null}
    </div>
  );
}

export default HeaderOptions;
