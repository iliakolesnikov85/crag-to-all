import type { ActivityAuthor } from '@crag-to-all/shared-crag';
import { useState } from 'react';
import { useBlockUser, useUnblockUser } from '../../api/useActivity';
import { confirm } from '../../context/ConfirmContext';
import { formatDateTime } from '../../utils/common/formatDate';
import Button from '../ui/Button';

const UNNAMED_AUTHOR = 'Climber';
const ACCOUNT_STILL_ENABLED =
  'Blocked, and their posts are deleted, but the account could not be disabled, so they can still sign in.';

interface AuthorCardProps {
  author: ActivityAuthor;
  /** The signed-in superadmin, who cannot block their own account. */
  viewerUid: string;
  /** Blocking needs the network. */
  online: boolean;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * The author an activity list is filtered by: who they are, what they wrote,
 * and Block or Unblock. A blocked author whose account is still enabled gets
 * Disable account, which blocks again: crag-api retries the disable then.
 */
function AuthorCard({ author, viewerUid, online }: AuthorCardProps) {
  const block = useBlockUser();
  const unblock = useUnblockUser();
  // What the last block answered, for when the loaded author does not say.
  const [disableFailed, setDisableFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const name = author.name ?? UNNAMED_AUTHOR;
  const posts = `${plural(author.commentCount, 'comment')} and ${plural(author.ascentCount, 'ascent')}`;
  const busy = block.isPending || unblock.isPending;
  // Auth's answer when crag-api could read it, which also holds after a reload.
  const accountStillEnabled = author.blocked && author.accountDisabled !== undefined
    ? !author.accountDisabled
    : disableFailed;

  const runBlock = async () => {
    setActionError(null);
    try {
      const result = await block.mutateAsync(author.uid);
      setDisableFailed(!result.accountDisabled);
    } catch (error) {
      console.error('The user could not be blocked:', error);
      setActionError(errorText(error, 'The user could not be blocked.'));
    }
  };

  const handleBlock = async () => {
    const confirmed = await confirm({
      title: 'Block user',
      message: `Block ${name}? This deletes their ${posts} and disables their account. Deleted posts do not come back.`,
      confirmLabel: 'Block',
      destructive: true,
    });
    if (confirmed) await runBlock();
  };

  const handleUnblock = async () => {
    const confirmed = await confirm({
      title: 'Unblock user',
      message: `Unblock ${name}? They can sign in and write again. Their deleted posts do not come back.`,
      confirmLabel: 'Unblock',
    });
    if (!confirmed) return;
    setActionError(null);
    try {
      await unblock.mutateAsync(author.uid);
      setDisableFailed(false);
    } catch (error) {
      console.error('The user could not be unblocked:', error);
      setActionError(errorText(error, 'The user could not be unblocked.'));
    }
  };

  return (
    <section className="activity-author" aria-label={`About ${name}`}>
      <div className="activity-author__who">
        <h2 className="activity-author__name">{name}</h2>
        {author.email ? <span className="activity-author__email">{author.email}</span> : null}
        <span className="activity-author__uid">{author.uid}</span>
      </div>
      <p className="activity-author__counts">{posts}</p>
      {author.blocked ? (
        <p className="activity-author__status">
          Blocked{author.blockedAt ? ` on ${formatDateTime(author.blockedAt)}` : ''}
        </p>
      ) : null}
      {online && author.uid !== viewerUid ? (
        <div className="activity-author__actions">
          {author.blocked ? (
            <>
              {accountStillEnabled ? (
                <Button variant="danger" size="sm" disabled={busy} onClick={() => void runBlock()}>
                  {block.isPending ? 'Disabling...' : 'Disable account'}
                </Button>
              ) : null}
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void handleUnblock()}>
                {unblock.isPending ? 'Unblocking...' : 'Unblock'}
              </Button>
            </>
          ) : (
            <Button variant="danger" size="sm" disabled={busy} onClick={() => void handleBlock()}>
              {block.isPending ? 'Blocking...' : 'Block and delete all posts'}
            </Button>
          )}
        </div>
      ) : null}
      {accountStillEnabled ? <p className="activity-author__notice" role="status">{ACCOUNT_STILL_ENABLED}</p> : null}
      {actionError ? <p className="activity-author__error" role="alert">{actionError}</p> : null}
    </section>
  );
}

export default AuthorCard;
