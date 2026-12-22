import type { AscentView } from '@crag-to-all/shared-crag';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAscent, listMyAscents } from '../../api/ascents';
import { signInTestUser } from '../../test/authAccount';
import { AppOnlineProvider } from '../../context/AppOnlineContext';
import { setNavigatorOnLine, withQueryClient } from '../../test/helpers';
import SendRouteButton from './SendRouteButton';

vi.mock('../../api/ascents', () => ({
  listMyAscents: vi.fn(async () => []),
  createAscent: vi.fn(),
  updateAscent: vi.fn(),
  deleteAscent: vi.fn(),
}));

const route = { id: 'r1', name: 'Ocelot', grade: '6B+', type: 'Boulder' as const };

function ascentOf(routeId: string | null, id: string, date: string): AscentView {
  return {
    id,
    date,
    type: 'flash',
    gradeOpinion: '6B+',
    createdAt: `${date}T18:00:00.000Z`,
    updatedAt: `${date}T18:00:00.000Z`,
    route: {
      id: routeId,
      name: 'Ocelot',
      grade: '6B+',
      type: 'Boulder',
      sectorId: 's1',
      sectorName: 'Main Wall',
      cragId: 'shulaveri',
      cragName: 'Shulaveri',
    },
  };
}

function renderButton(onParentClick = vi.fn()) {
  render(
    withQueryClient(
      <AppOnlineProvider>
        {/* The sector page's route rows toggle a highlight on click. */}
        <div onClick={onParentClick}>
          <SendRouteButton size="sm" route={route} />
        </div>
      </AppOnlineProvider>,
    ),
  );
  return { onParentClick };
}

beforeEach(() => {
  vi.mocked(listMyAscents).mockResolvedValue([]);
});

afterEach(() => {
  vi.mocked(listMyAscents).mockReset();
  vi.mocked(createAscent).mockReset();
});

describe('SendRouteButton', () => {
  it('is hidden for a signed-out visitor', () => {
    renderButton();

    expect(screen.queryByRole('button', { name: /ascent of Ocelot/ })).not.toBeInTheDocument();
    expect(listMyAscents).not.toHaveBeenCalled();
  });

  it('is hidden offline', () => {
    setNavigatorOnLine(false);
    act(() => {
      signInTestUser();
    });
    renderButton();

    expect(screen.queryByRole('button', { name: /ascent of Ocelot/ })).not.toBeInTheDocument();
    expect(listMyAscents).not.toHaveBeenCalled();
  });

  it('stays off when the logbook fails to load, so it cannot log a second ascent', async () => {
    vi.mocked(listMyAscents).mockRejectedValue(new Error('Request failed with status 500'));
    act(() => {
      signInTestUser();
    });
    renderButton();

    const button = await screen.findByRole('button', { name: 'Your ascents of Ocelot did not load' });
    expect(button).toBeDisabled();
    expect(button).not.toHaveClass('is-sent');
  });

  it('keeps an open modal and its draft when the network drops', async () => {
    act(() => {
      signInTestUser();
    });
    renderButton();

    const button = screen.getByRole('button', { name: 'Log an ascent of Ocelot' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Wet holds' } });

    act(() => {
      setNavigatorOnLine(false);
      window.dispatchEvent(new Event('offline'));
    });

    expect(screen.queryByRole('button', { name: /ascent of Ocelot/ })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Log ascent' })).toBeInTheDocument();
    expect(screen.getByLabelText('Comment')).toHaveValue('Wet holds');
  });

  it('is grey before the route is logged, and opens a new ascent', async () => {
    act(() => {
      signInTestUser();
    });
    const { onParentClick } = renderButton();

    const button = screen.getByRole('button', { name: 'Log an ascent of Ocelot' });
    await waitFor(() => expect(button).toBeEnabled());
    expect(button).not.toHaveClass('is-sent');
    expect(button).toHaveClass('send-route__button--sm');

    fireEvent.click(button);

    expect(screen.getByRole('dialog', { name: 'Log ascent' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Flash' }));
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it('ignores ascents of other routes', async () => {
    vi.mocked(listMyAscents).mockResolvedValue([ascentOf('r2', 'a1', '2026-12-01'), ascentOf(null, 'a2', '2026-11-01')]);
    act(() => {
      signInTestUser();
    });
    renderButton();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Log an ascent of Ocelot' })).toBeEnabled());
  });

  it('is green once the route is logged, and edits the newest ascent', async () => {
    vi.mocked(listMyAscents).mockResolvedValue([
      ascentOf('r1', 'newest', '2026-12-01'),
      ascentOf('r1', 'older', '2026-11-01'),
    ]);
    act(() => {
      signInTestUser();
    });
    renderButton();

    const button = await screen.findByRole('button', { name: 'Edit your ascent of Ocelot' });
    expect(button).toHaveClass('is-sent');
    fireEvent.click(button);

    const edit = screen.getByRole('dialog', { name: 'Edit ascent' });
    expect(within(edit).getByLabelText('Date')).toHaveValue('2026-12-01');

    fireEvent.click(within(edit).getByRole('button', { name: 'Log another ascent' }));

    expect(screen.queryByRole('dialog', { name: 'Edit ascent' })).not.toBeInTheDocument();
    const add = screen.getByRole('dialog', { name: 'Log ascent' });
    expect(within(add).getByRole('button', { name: 'Red point' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('turns green after a saved ascent, with no reload', async () => {
    vi.mocked(createAscent).mockResolvedValueOnce(ascentOf('r1', 'new', '2026-12-20'));
    act(() => {
      signInTestUser();
    });
    renderButton();

    const button = screen.getByRole('button', { name: 'Log an ascent of Ocelot' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Log ascent' })).getByRole('button', { name: 'Save' }));

    const sent = await screen.findByRole('button', { name: 'Edit your ascent of Ocelot' });
    expect(sent).toHaveClass('is-sent');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(listMyAscents).toHaveBeenCalledTimes(1);
  });
});
