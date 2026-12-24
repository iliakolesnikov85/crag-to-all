import type { ActivityAscent, ActivityComment, ActivityPage as ActivityPageBody } from '@crag-to-all/shared-crag';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/apiError';
import { deleteAscent } from '../api/ascents';
import { blockUser, listActivity, unblockUser } from '../api/moderation';
import { deleteRouteComment } from '../api/routeFeed';
import { setAuthAccount, setAuthPending, type AuthAccount } from '../auth/session';
import { AppOnlineProvider } from '../context/AppOnlineContext';
import { chooseConfirm, setNavigatorOnLine, withQueryClient } from '../test/helpers';
import ActivityPage from './ActivityPage';

vi.mock('../api/moderation', async (importOriginal) => ({
  ...await importOriginal<typeof import('../api/moderation')>(),
  listActivity: vi.fn(),
  blockUser: vi.fn(),
  unblockUser: vi.fn(),
}));

vi.mock('../api/routeFeed', () => ({
  deleteRouteComment: vi.fn(),
}));

vi.mock('../api/ascents', () => ({
  listMyAscents: vi.fn(async () => []),
  deleteAscent: vi.fn(),
}));

const SPAMMER = { uid: 'spammer', name: 'Spam Bot', email: 'bot@spam.example', blocked: false };

function comment(id: string, text: string, fields: Partial<ActivityComment> = {}): ActivityComment {
  return {
    kind: 'comment',
    id,
    createdAt: '2026-12-15T12:00:00.000Z',
    updatedAt: '2026-12-15T12:00:00.000Z',
    author: SPAMMER,
    route: { id: 'r1', name: 'Classic', sectorName: 'Main Wall', cragId: 'roshka', cragName: 'Roshka' },
    comment: text,
    ...fields,
  };
}

const ascent: ActivityAscent = {
  kind: 'ascent',
  id: 'a1',
  createdAt: '2026-12-14T18:00:00.000Z',
  updatedAt: '2026-12-14T18:00:00.000Z',
  author: { uid: 'clara', name: 'Clara', email: 'clara@example.com', blocked: false },
  route: { id: null, name: 'Old Route', sectorName: 'Old Wall', cragId: 'roshka', cragName: 'Roshka' },
  date: '2026-12-14',
  type: 'redpoint',
  tries: 3,
  comment: 'Pumpy',
};

function page(items: ActivityPageBody['items'], fields: Partial<ActivityPageBody> = {}): ActivityPageBody {
  return { items, nextCursor: null, ...fields };
}

function signIn(fields: Partial<AuthAccount> = {}): void {
  setAuthAccount({
    uid: 'boss',
    email: 'boss@example.com',
    superadmin: true,
    roles: {},
    getIdToken: async () => 'token',
    ...fields,
  });
}

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
}

function renderPage(path = '/admin/activity') {
  return render(withQueryClient(
    <AppOnlineProvider>
      <MemoryRouter initialEntries={[path]}>
        <ActivityPage />
        <LocationProbe />
      </MemoryRouter>
    </AppOnlineProvider>,
  ));
}

function entryOf(text: string): HTMLElement {
  const entry = screen.getByText(text).closest('li');
  if (!entry) throw new Error(`no activity entry with ${text}`);
  return entry;
}

describe('ActivityPage', () => {
  beforeEach(() => {
    vi.mocked(listActivity).mockResolvedValue(page([comment('c1', 'Buy cheap pills'), ascent]));
  });

  afterEach(() => {
    vi.mocked(listActivity).mockReset();
    vi.mocked(blockUser).mockReset();
    vi.mocked(unblockUser).mockReset();
    vi.mocked(deleteRouteComment).mockReset();
    vi.mocked(deleteAscent).mockReset();
    setNavigatorOnLine(true);
  });

  it('is not found for a user who is not a superadmin', async () => {
    signIn({ superadmin: false });
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Page Not Found' })).toBeInTheDocument();
    expect(listActivity).not.toHaveBeenCalled();
  });

  it('waits for sign-in before it decides', async () => {
    signIn();
    act(() => setAuthPending());
    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent('Loading...');
    expect(screen.queryByRole('heading', { name: 'Page Not Found' })).not.toBeInTheDocument();

    act(() => signIn({ uid: 'boss-2' }));

    expect(await screen.findByText('Buy cheap pills')).toBeInTheDocument();
  });

  it('lists everyone\'s comments and ascents with their authors and routes', async () => {
    signIn();
    renderPage();

    await screen.findByText('Buy cheap pills');
    const spam = entryOf('Buy cheap pills');
    expect(listActivity).toHaveBeenCalledWith({}, null, expect.anything());
    expect(within(spam).getByRole('link', { name: 'Spam Bot' })).toHaveAttribute('href', '/admin/activity?uid=spammer');
    expect(spam).toHaveTextContent('bot@spam.example');
    expect(within(spam).getByRole('link', { name: 'Classic' }))
      .toHaveAttribute('href', '/roshka/sector/main%20wall/classic');

    const climb = entryOf('Pumpy');
    expect(climb).toHaveTextContent('Ascent of');
    expect(climb).toHaveTextContent('Old Wall / Old Route (removed)');
    expect(climb).toHaveTextContent('3 tries');
  });

  it('opens one author\'s posts with a card, and blocks them after a confirm', async () => {
    signIn();
    vi.mocked(listActivity).mockResolvedValue(page([comment('c1', 'Buy cheap pills')], {
      author: { ...SPAMMER, commentCount: 40, ascentCount: 1 },
    }));
    vi.mocked(blockUser).mockResolvedValue({
      uid: 'spammer',
      deletedComments: 40,
      deletedAscents: 1,
      accountDisabled: true,
    });
    renderPage('/admin/activity?uid=spammer');

    const card = await screen.findByRole('region', { name: 'About Spam Bot' });
    expect(listActivity).toHaveBeenCalledWith({ uid: 'spammer' }, null, expect.anything());
    expect(card).toHaveTextContent('40 comments and 1 ascent');
    expect(within(entryOf('Buy cheap pills')).queryByRole('link', { name: 'Spam Bot' })).not.toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Block and delete all posts' }));
    expect(screen.getByRole('dialog', { name: 'Block user' }))
      .toHaveTextContent('This deletes their 40 comments and 1 ascent and disables their account.');
    vi.mocked(listActivity).mockResolvedValue(page([], {
      author: { ...SPAMMER, blocked: true, blockedAt: '2026-12-23T10:00:00.000Z', commentCount: 0, ascentCount: 0 },
    }));
    chooseConfirm('Block user', 'Block');

    await waitFor(() => expect(blockUser).toHaveBeenCalledWith('spammer'));
    expect(await within(card).findByRole('button', { name: 'Unblock' })).toBeInTheDocument();
    expect(card).toHaveTextContent('Blocked on');
    expect(screen.getByText('This user has written nothing.')).toBeInTheDocument();
  });

  it('says when the account could not be disabled, and retries with Disable account', async () => {
    signIn();
    const blockedAuthor = { ...SPAMMER, blocked: true, commentCount: 0, ascentCount: 0 };
    vi.mocked(listActivity).mockResolvedValue(page([], { author: { ...SPAMMER, commentCount: 0, ascentCount: 0 } }));
    vi.mocked(blockUser).mockResolvedValue({ uid: 'spammer', deletedComments: 0, deletedAscents: 0, accountDisabled: false });
    renderPage('/admin/activity?uid=spammer');

    fireEvent.click(await screen.findByRole('button', { name: 'Block and delete all posts' }));
    vi.mocked(listActivity).mockResolvedValue(page([], { author: { ...blockedAuthor, accountDisabled: false } }));
    chooseConfirm('Block user', 'Block');

    const card = await screen.findByRole('region', { name: 'About Spam Bot' });
    expect(await within(card).findByText(/the account could not be disabled/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Unblock' })).toBeInTheDocument();

    vi.mocked(blockUser).mockResolvedValue({ uid: 'spammer', deletedComments: 0, deletedAscents: 0, accountDisabled: true });
    vi.mocked(listActivity).mockResolvedValue(page([], { author: { ...blockedAuthor, accountDisabled: true } }));
    fireEvent.click(within(card).getByRole('button', { name: 'Disable account' }));

    await waitFor(() => expect(blockUser).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(card).queryByRole('button', { name: 'Disable account' })).not.toBeInTheDocument());
    expect(within(card).queryByText(/the account could not be disabled/)).not.toBeInTheDocument();
  });

  it('offers Disable account on a blocked author whose account is still enabled when the page opens', async () => {
    signIn();
    vi.mocked(listActivity).mockResolvedValue(page([], {
      author: { ...SPAMMER, blocked: true, commentCount: 0, ascentCount: 0, accountDisabled: false },
    }));
    renderPage('/admin/activity?uid=spammer');

    expect(await screen.findByRole('button', { name: 'Disable account' })).toBeInTheDocument();
    expect(screen.getByText(/the account could not be disabled/)).toBeInTheDocument();
  });

  it('shows an edited post with the time of its last edit', async () => {
    signIn();
    vi.mocked(listActivity).mockResolvedValue(page([
      comment('c1', 'Buy cheap pills', { createdAt: '2026-12-01T12:00:00.000Z', updatedAt: '2026-12-15T12:00:00.000Z' }),
    ]));
    renderPage();

    await screen.findByText('Buy cheap pills');
    const time = entryOf('Buy cheap pills').querySelector('time');
    expect(time).toHaveAttribute('dateTime', '2026-12-15T12:00:00.000Z');
    expect(time).toHaveTextContent('(edited)');
    expect(time?.getAttribute('title')).toMatch(/^Written /);
  });

  it('unblocks a blocked author after a confirm', async () => {
    signIn();
    vi.mocked(listActivity).mockResolvedValue(page([], {
      author: { ...SPAMMER, blocked: true, commentCount: 0, ascentCount: 0 },
    }));
    vi.mocked(unblockUser).mockResolvedValue(undefined);
    renderPage('/admin/activity?uid=spammer');

    fireEvent.click(await screen.findByRole('button', { name: 'Unblock' }));
    chooseConfirm('Unblock user', 'Unblock');

    await waitFor(() => expect(unblockUser).toHaveBeenCalledWith('spammer'));
  });

  it('offers no Block on the superadmin\'s own card', async () => {
    signIn();
    vi.mocked(listActivity).mockResolvedValue(page([], {
      author: { uid: 'boss', name: 'Boss', email: 'boss@example.com', blocked: false, commentCount: 0, ascentCount: 0 },
    }));
    renderPage('/admin/activity?uid=boss');

    await screen.findByRole('region', { name: 'About Boss' });
    expect(screen.queryByRole('button', { name: 'Block and delete all posts' })).not.toBeInTheDocument();
  });

  it('deletes a comment after a confirm and loads the list again', async () => {
    signIn();
    vi.mocked(deleteRouteComment).mockResolvedValue(undefined);
    renderPage();
    await screen.findByText('Buy cheap pills');

    fireEvent.click(within(entryOf('Buy cheap pills')).getByRole('button', { name: 'Options for the comment by Spam Bot' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    vi.mocked(listActivity).mockResolvedValue(page([ascent]));
    chooseConfirm('Delete comment', 'Delete');

    await waitFor(() => expect(deleteRouteComment).toHaveBeenCalledWith('c1'));
    await waitFor(() => expect(screen.queryByText('Buy cheap pills')).not.toBeInTheDocument());
  });

  it('deletes an ascent with the ascent API', async () => {
    signIn();
    vi.mocked(deleteAscent).mockResolvedValue(undefined);
    renderPage();
    await screen.findByText('Pumpy');

    fireEvent.click(within(entryOf('Pumpy')).getByRole('button', { name: 'Options for the ascent by Clara' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    chooseConfirm('Delete ascent', 'Delete');

    await waitFor(() => expect(deleteAscent).toHaveBeenCalledWith('a1'));
  });

  it('loads the next page from the cursor', async () => {
    signIn();
    vi.mocked(listActivity)
      .mockResolvedValueOnce(page([comment('c1', 'First page')], { nextCursor: 'next-1' }))
      .mockResolvedValueOnce(page([comment('c2', 'Second page')]));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));

    expect(await screen.findByText('Second page')).toBeInTheDocument();
    expect(listActivity).toHaveBeenLastCalledWith({}, 'next-1', expect.anything());
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('lists one day from the date field, and keeps it in the URL', async () => {
    signIn();
    renderPage();
    await screen.findByText('Buy cheap pills');
    vi.mocked(listActivity).mockResolvedValue(page([]));

    fireEvent.change(screen.getByLabelText('Written on'), { target: { value: '2026-12-15' } });

    expect(await screen.findByText('Nothing written on that day.')).toBeInTheDocument();
    expect(listActivity).toHaveBeenLastCalledWith({ day: '2026-12-15' }, null, expect.anything());
    expect(screen.getByTestId('location')).toHaveTextContent('/admin/activity?day=2026-12-15');
  });

  it('searches an author by email in place of the one picked, keeping the day', async () => {
    signIn();
    vi.mocked(listActivity).mockResolvedValue(page([], {
      author: { ...SPAMMER, commentCount: 0, ascentCount: 0 },
    }));
    renderPage('/admin/activity?uid=clara&day=2026-12-15');
    await screen.findByRole('region', { name: 'About Spam Bot' });

    const email = screen.getByRole('searchbox', { name: "Author's email" });
    fireEvent.change(email, { target: { value: ' Bot@Spam.example ' } });
    fireEvent.submit(email.closest('form') as HTMLFormElement);

    await waitFor(() => expect(listActivity)
      .toHaveBeenLastCalledWith({ email: 'Bot@Spam.example', day: '2026-12-15' }, null, expect.anything()));
    expect(screen.getByTestId('location'))
      .toHaveTextContent('/admin/activity?email=Bot%40Spam.example&day=2026-12-15');
    expect(await screen.findByText('This user wrote nothing on that day.')).toBeInTheDocument();
  });

  it('shows the email of an author picked by name, and drops them when it is cleared', async () => {
    signIn();
    vi.mocked(listActivity).mockResolvedValue(page([comment('c1', 'Buy cheap pills')], {
      author: { ...SPAMMER, commentCount: 1, ascentCount: 0 },
    }));
    renderPage('/admin/activity?uid=spammer&day=2026-12-15');

    const email = screen.getByRole('searchbox', { name: "Author's email" });
    await waitFor(() => expect(email).toHaveValue('bot@spam.example'));
    fireEvent.blur(email);
    expect(screen.getByTestId('location')).toHaveTextContent('/admin/activity?uid=spammer&day=2026-12-15');

    vi.mocked(listActivity).mockResolvedValue(page([comment('c1', 'Buy cheap pills')]));
    fireEvent.click(screen.getByRole('button', { name: 'Clear email' }));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/admin\/activity\?day=2026-12-15$/);
    expect(email).toHaveValue('');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'About Spam Bot' })).not.toBeInTheDocument());
  });

  it('says when no account uses the email', async () => {
    signIn();
    vi.mocked(listActivity).mockRejectedValue(new ApiError('No account uses that email', 404, null, 'not_found'));
    renderPage('/admin/activity?email=bot');

    expect(await screen.findByText('No account uses bot. The search needs the whole address.')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: "Author's email" })).toHaveValue('bot');
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('clears every filter at once', async () => {
    signIn();
    renderPage('/admin/activity?email=bot%40spam.example&day=2026-12-15');
    await screen.findByText('Buy cheap pills');

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/admin\/activity$/);
    expect(screen.getByRole('searchbox', { name: "Author's email" })).toHaveValue('');
    expect(screen.getByLabelText('Written on')).toHaveValue('');
    await waitFor(() => expect(listActivity).toHaveBeenLastCalledWith({}, null, expect.anything()));
  });

  it('loads nothing offline and says why', () => {
    setNavigatorOnLine(false);
    signIn();
    renderPage();

    expect(screen.getByText('The activity loads when you are online.')).toBeInTheDocument();
    expect(listActivity).not.toHaveBeenCalled();
  });
});
