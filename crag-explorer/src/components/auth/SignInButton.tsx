import { useState } from 'react';
import { isAuthEnabled } from '../../auth/config';
import { useAuthSession } from '../../auth/useAuthSession';
import Button from '../ui/Button';
import AuthDialog from './AuthDialog';
import './SignInButton.scss';

function SignInButton() {
  const account = useAuthSession();
  const [open, setOpen] = useState(false);

  // Sign-in hides this dialog without clearing `open`. Clear it while signed in
  // so signing out does not show the dialog again.
  if (account && open) setOpen(false);

  if (!isAuthEnabled()) return null;

  // Signed in: the account menu in HeaderOptions shows who is signed in.
  if (account) return null;

  return (
    <div className="sign-in-button">
      <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Sign in
      </Button>
      {open ? <AuthDialog onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

export default SignInButton;
