import type { RouteFeedAscent, RouteFeedComment, RouteFeedPage } from '@crag-to-all/shared-crag';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteAscent } from '../../api/ascents';
import { createRouteComment, deleteRouteComment, getRouteFeed, updateRouteComment } from '../../api/routeFeed';
import { setAuthAccount, type AuthAccount } from '../../auth/session';
import { signInTestUser } from '../../test/authAccount';
import { chooseConfirm, setNavigatorOnLine, withQueryClient } from '../../test/helpers';
import RouteFeed from './RouteFeed';

vi.mock('../../api/routeFeed', () => ({
  getRouteFeed: vi.fn(),
  createRouteComment: vi.fn(),
  updateRouteComment: vi.fn(),
  deleteRouteComment: vi.fn(),
}));

vi.mock('../../api/ascents', () => ({
  listMyAscents: vi.fn(async () => []),
  createAscent: vi.fn(),
  updateAscent: vi.fn(),
  deleteAscent: vi.fn(),
}));

vi.mock('../../auth/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../auth/config')>()),
  isAuthEnabled: () => true,
}));

vi.mock('../auth/SignInButton', () => ({
  default: () => <button type="button">Sign in</button>,
}));

const CRAG_ID = 'roshka';

function comment(id: string, text: string, uid = 'other', name: string | null = 'Oscar Other'): RouteFeedComment {
  return {
    kind: 'comment',
    id,
    routeId: 'r1',
    comment: text,
    createdAt: '2026-12-15T12:00:00.000Z',
    updatedAt: '2026-12-15T12:00:00.000Z',
    author: { uid, name },
  };
}

const ascent: RouteFeedAscent = {
  kind: 'ascent',
  id: 'a1',
  date: '2026-12-14',
  type: 'redpoint',
  tries: 3,
  gradeOpinion: '7a',
  rating: 2,
  comment: 'Pumpy',
  createdAt: '2026-12-14T18:00:00.000Z',
  updatedAt: '2026-12-14T18:00:00.000Z',
  author: { uid: 'quiet', name: null },
};

function page(items: RouteFeedPage['items'], nextCursor: string | null = null): RouteFeedPage {
  return { items, nextCursor };
}

function signInAs(fields: Partial<AuthAccount>): void {
  setAuthAccount({
    uid: 'climber',
    email: 'climber@example.com',
    superadmin: false,
    roles: null,
    getIdToken: () => Promise.resolve('token'),
    ...fields,
  });
}

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
}

function renderFeed() {
  return render(withQueryClient(
    <MemoryRouter initialEntries={['/roshka/sector/main/r1']}>
      <RouteFeed routeId="r1" cragId={CRAG_ID} />
      <LocationProbe />
    </MemoryRouter>,
  ));
}

function entryOf(text: string): HTMLElement {
  const entry = screen.getByText(text).closest('li');
  if (!entry) throw new Error(`no feed entry with ${text}`);
  return entry;
}

beforeEach(() => {
  vi.mocked(getRouteFeed).mockResolvedValue(page([comment('c1', 'Loose block'), ascent]));
});

afterEach(() => {
  vi.mocked(getRouteFeed).mockReset();
  vi.mocked(createRouteComment).mockReset();
  vi.mocked(updateRouteComment).mockReset();
  vi.mocked(deleteRouteComment).mockReset();
  vi.mocked(deleteAscent).mockReset();
  setNavigatorOnLine(true);
});

describe('RouteFeed', () => {
  it('shows comments first, with authors, days, and what each ascent was', async () => {
    renderFeed();

    await screen.findByText('Loose block');
    const first = entryOf('Loose block');
    expect(within(first).getByText('Oscar Other')).toBeInTheDocument();
    expect(within(first).getByText('2026-12-15')).toBeInTheDocument();
    const climb = entryOf('Pumpy');
    expect(within(climb).getByText('Climber')).toBeInTheDocument();
    expect(within(climb).getByText('2026-12-14')).toBeInTheDocument();
    expect(within(climb).getByText('Red point')).toBeInTheDocument();
    expect(within(climb).getByText('3 tries')).toBeInTheDocument();
    expect(within(climb).getByText('Felt 7a')).toBeInTheDocument();
    expect(within(climb).getByRole('img', { name: 'Rating 2 out of 3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Comments' })).toHaveAttribute('aria-pressed', 'true');
    expect(getRouteFeed).toHaveBeenCalledWith('r1', 'comments', null, expect.anything());
  });

  it('names the felt grade whenever the climber gave one, also the route\'s own', async () => {
    vi.mocked(getRouteFeed).mockResolvedValue(page([
      { ...ascent, id: 'a2', gradeOpinion: '6b', comment: 'Route grade' },
      { ...ascent, id: 'a3', gradeOpinion: undefined, comment: 'No opinion' },
    ]));
    renderFeed();

    await screen.findByText('Route grade');
    expect(within(entryOf('Route grade')).getByText('Felt 6b')).toBeInTheDocument();
    expect(within(entryOf('No opinion')).queryByText(/^Felt/)).not.toBeInTheDocument();
  });

  it('shows every ascent with All Ascents', async () => {
    renderFeed();
    await screen.findByText('Loose block');
    vi.mocked(getRouteFeed).mockResolvedValue(page([{ ...ascent, id: 'a2', comment: undefined }]));

    fireEvent.click(screen.getByRole('button', { name: 'All Ascents' }));

    expect(await screen.findByText('Red point')).toBeInTheDocument();
    expect(screen.queryByText('Loose block')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All Ascents' })).toHaveAttribute('aria-pressed', 'true');
    expect(getRouteFeed).toHaveBeenLastCalledWith('r1', 'all', null, expect.anything());
  });

  it('loads the next page from the cursor, and hides Show more on the last page', async () => {
    vi.mocked(getRouteFeed)
      .mockResolvedValueOnce(page([comment('c1', 'First page')], 'cursor-1'))
      .mockResolvedValueOnce(page([comment('c2', 'Second page')]));
    renderFeed();

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));

    expect(await screen.findByText('Second page')).toBeInTheDocument();
    expect(screen.getByText('First page')).toBeInTheDocument();
    expect(getRouteFeed).toHaveBeenLastCalledWith('r1', 'comments', 'cursor-1', expect.anything());
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('says when there is nothing yet', async () => {
    vi.mocked(getRouteFeed).mockResolvedValue(page([]));
    renderFeed();

    expect(await screen.findByText('No comments yet.')).toBeInTheDocument();
  });

  it('asks a signed-out visitor to sign in, and has no comment box', async () => {
    renderFeed();

    expect(await screen.findByText('Sign in to comment.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('posts a comment, empties the box, and loads the feed again', async () => {
    signInTestUser();
    vi.mocked(createRouteComment).mockResolvedValue({ ...comment('c9', 'Dry today'), routeId: 'r1' });
    renderFeed();
    await screen.findByText('Loose block');
    const box = screen.getByRole('textbox', { name: 'Add a comment' });
    expect(screen.getByRole('button', { name: 'Post' })).toBeDisabled();

    fireEvent.change(box, { target: { value: '  Dry today  ' } });
    vi.mocked(getRouteFeed).mockResolvedValue(page([comment('c9', 'Dry today', 'test-user', 'Tess'), comment('c1', 'Loose block')]));
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));

    expect(await screen.findByText('Dry today')).toBeInTheDocument();
    expect(createRouteComment).toHaveBeenCalledWith('r1', 'Dry today');
    await waitFor(() => expect(box).toHaveValue(''));
  });

  it('posts once when Post is clicked twice before the form turns busy', async () => {
    signInTestUser();
    vi.mocked(createRouteComment).mockResolvedValue({ ...comment('c9', 'Dry today'), routeId: 'r1' });
    renderFeed();
    await screen.findByText('Loose block');
    const box = screen.getByRole('textbox', { name: 'Add a comment' });

    fireEvent.change(box, { target: { value: 'Dry today' } });
    const post = screen.getByRole('button', { name: 'Post' });
    fireEvent.click(post);
    fireEvent.click(post);

    await waitFor(() => expect(box).toHaveValue(''));
    expect(createRouteComment).toHaveBeenCalledTimes(1);
  });

  it('says when the feed could not load a posted comment, keeps the list, and loads it on Retry', async () => {
    signInTestUser();
    vi.mocked(createRouteComment).mockResolvedValue({ ...comment('c9', 'Dry today'), routeId: 'r1' });
    renderFeed();
    await screen.findByText('Loose block');
    const box = screen.getByRole('textbox', { name: 'Add a comment' });

    fireEvent.change(box, { target: { value: 'Dry today' } });
    vi.mocked(getRouteFeed).mockRejectedValue(new Error('Network down'));
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be refreshed');
    expect(screen.getByText('Loose block')).toBeInTheDocument();
    expect(box).toHaveValue('');

    vi.mocked(getRouteFeed).mockResolvedValue(page([comment('c9', 'Dry today'), comment('c1', 'Loose block')]));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Dry today')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the text and shows why when a post fails', async () => {
    signInTestUser();
    vi.mocked(createRouteComment).mockRejectedValue(new Error('Too long'));
    renderFeed();
    await screen.findByText('Loose block');

    fireEvent.change(screen.getByRole('textbox', { name: 'Add a comment' }), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Too long');
    expect(screen.getByRole('textbox', { name: 'Add a comment' })).toHaveValue('Hello');
  });

  it('lets the author edit and delete their own comment', async () => {
    signInAs({ uid: 'climber' });
    vi.mocked(getRouteFeed).mockResolvedValue(page([comment('c1', 'Mine', 'climber', 'Clara')]));
    vi.mocked(updateRouteComment).mockResolvedValue(comment('c1', 'Mine, edited', 'climber', 'Clara'));
    vi.mocked(deleteRouteComment).mockResolvedValue(undefined);
    renderFeed();
    await screen.findByText('Mine');

    fireEvent.click(screen.getByRole('button', { name: 'Options for your comment of 2026-12-15' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    const box = screen.getByRole('textbox', { name: 'Edit your comment' });
    expect(box).toHaveValue('Mine');
    fireEvent.change(box, { target: { value: 'Mine, edited' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateRouteComment).toHaveBeenCalledWith('c1', 'Mine, edited'));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit your comment' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Options for your comment of 2026-12-15' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    chooseConfirm('Delete comment', 'Delete');
    await waitFor(() => expect(deleteRouteComment).toHaveBeenCalledWith('c1'));
  });

  it('drops a failed delete\'s message once the author edits the comment', async () => {
    signInAs({ uid: 'climber' });
    vi.mocked(getRouteFeed).mockResolvedValue(page([comment('c1', 'Mine', 'climber', 'Clara')]));
    vi.mocked(deleteRouteComment).mockRejectedValue(new Error('Network down'));
    renderFeed();
    await screen.findByText('Mine');
    const options = () => screen.getByRole('button', { name: 'Options for your comment of 2026-12-15' });

    fireEvent.click(options());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    chooseConfirm('Delete comment', 'Delete');
    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');

    fireEvent.click(options());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(screen.getByRole('textbox', { name: 'Edit your comment' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers no menu on another user\'s comment or ascent, and only Delete to a crag admin', async () => {
    signInAs({ uid: 'climber' });
    const { unmount } = renderFeed();
    await screen.findByText('Loose block');
    expect(screen.queryByRole('button', { name: /^Options for/ })).not.toBeInTheDocument();
    unmount();

    signInAs({ uid: 'climber', roles: { [CRAG_ID]: 'admin' } });
    renderFeed();
    fireEvent.click(await screen.findByRole('button', { name: 'Options for the comment by Oscar Other' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Delete']);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    // No Edit on an ascent: climbers edit theirs from the checkmark and the logbook.
    fireEvent.click(within(entryOf('Pumpy')).getByRole('button', { name: 'Options for the ascent by Climber' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Delete']);
  });

  it('gives a superadmin Author\'s activity, which opens the author\'s posts', async () => {
    signInAs({ uid: 'boss', superadmin: true });
    renderFeed();

    fireEvent.click(await screen.findByRole('button', { name: 'Options for the comment by Oscar Other' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Delete', 'Author\'s activity']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Author\'s activity' }));

    expect(screen.getByTestId('location')).toHaveTextContent('/admin/activity?uid=other');
  });

  it('lets a crag admin delete someone\'s ascent after a confirm', async () => {
    signInAs({ uid: 'climber', roles: { [CRAG_ID]: 'admin' } });
    vi.mocked(deleteAscent).mockResolvedValue(undefined);
    renderFeed();
    await screen.findByText('Pumpy');

    fireEvent.click(within(entryOf('Pumpy')).getByRole('button', { name: 'Options for the ascent by Climber' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(screen.getByRole('dialog', { name: 'Delete ascent' })).toHaveTextContent('Delete the ascent by Climber?');
    vi.mocked(getRouteFeed).mockResolvedValue(page([comment('c1', 'Loose block')]));
    chooseConfirm('Delete ascent', 'Delete');

    await waitFor(() => expect(deleteAscent).toHaveBeenCalledWith('a1'));
    await waitFor(() => expect(screen.queryByText('Pumpy')).not.toBeInTheDocument());
  });

  it('loads nothing offline and says why', () => {
    setNavigatorOnLine(false);
    signInTestUser();
    renderFeed();

    expect(screen.getByText('Comments and ascents load when you are online.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(getRouteFeed).not.toHaveBeenCalled();
  });
});
