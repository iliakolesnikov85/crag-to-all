import type { AscentView } from '@crag-to-all/shared-crag';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAscent, deleteAscent, updateAscent } from '../../api/ascents';
import { createAppQueryClient, queryKeys } from '../../api/queryClient';
import { signInTestUser } from '../../test/authAccount';
import { chooseConfirm, withQueryClient } from '../../test/helpers';
import AscentModal from './AscentModal';

vi.mock('../../api/ascents', () => ({
  listMyAscents: vi.fn(async () => []),
  createAscent: vi.fn(),
  updateAscent: vi.fn(),
  deleteAscent: vi.fn(),
}));

const TODAY = '2026-12-21';

const boulder = { id: 'r1', name: 'Ocelot', grade: '6B+', type: 'Boulder' as const };

const ascent: AscentView = {
  id: '0123456789abcdef01234567',
  date: '2026-11-28',
  type: 'redpoint',
  tries: 4,
  gradeOpinion: '6C',
  rating: 2,
  comment: 'Hard top',
  createdAt: '2026-11-28T18:00:00.000Z',
  updatedAt: '2026-11-28T18:00:00.000Z',
  route: {
    id: 'r1',
    name: 'Ocelot',
    grade: '6B+',
    type: 'Boulder',
    sectorId: 's1',
    sectorName: 'Main Wall',
    cragId: 'shulaveri',
    cragName: 'Shulaveri',
  },
};

function renderModal(
  overrides: Partial<ComponentProps<typeof AscentModal>> = {},
  logbook: AscentView[] = [],
) {
  const onClose = vi.fn();
  // The checkmark has loaded the logbook before the modal opens.
  const client = createAppQueryClient();
  client.setQueryData(queryKeys.myAscents('test-user'), logbook);
  render(withQueryClient(<AscentModal route={boulder} ascent={null} onClose={onClose} {...overrides} />, client));
  return { onClose };
}

function dialog(name: string): HTMLElement {
  return screen.getByRole('dialog', { name });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 21, 12, 0));
  act(() => {
    signInTestUser();
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(createAscent).mockReset();
  vi.mocked(updateAscent).mockReset();
  vi.mocked(deleteAscent).mockReset();
});

describe('AscentModal new ascent', () => {
  it('starts today as a redpoint with no grade, with no onsight on a boulder', () => {
    renderModal();

    const modal = dialog('Log ascent');
    expect(within(modal).getByText('Ocelot')).toBeInTheDocument();
    expect(within(modal).getByLabelText('Date')).toHaveValue(TODAY);
    expect(within(modal).getByLabelText('Date')).toHaveAttribute('max', TODAY);
    const types = within(modal).getByRole('group', { name: 'Ascent type' });
    expect(within(types).getAllByRole('button').map((button) => button.textContent)).toEqual(['Flash', 'Red point']);
    expect(within(types).getByRole('button', { name: 'Red point' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(modal).getByLabelText('Your grade')).toHaveValue('?');
    expect(within(modal).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('offers no grade first, then grades of the scale', () => {
    renderModal();

    const options = within(screen.getByLabelText('Your grade')).getAllByRole('option');
    expect(options[0]).toHaveTextContent('?');
    expect(options.map((option) => option.textContent)).toContain('6B+');
    expect(screen.queryByRole('option', { name: 'Not sure' })).not.toBeInTheDocument();
  });

  it('sends no grade when the climber picks none, also the route\'s grade picked and then undone', async () => {
    vi.mocked(createAscent).mockResolvedValueOnce(ascent);
    const { onClose } = renderModal();
    const grade = screen.getByLabelText('Your grade');
    fireEvent.change(grade, { target: { value: '6B+' } });
    fireEvent.change(grade, { target: { value: '?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(vi.mocked(createAscent).mock.calls[0]![1]).not.toHaveProperty('gradeOpinion');
  });

  it('sends the route\'s grade when the climber picks it', async () => {
    vi.mocked(createAscent).mockResolvedValueOnce(ascent);
    const { onClose } = renderModal();
    fireEvent.change(screen.getByLabelText('Your grade'), { target: { value: '6B+' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(vi.mocked(createAscent).mock.calls[0]![1]).toMatchObject({ gradeOpinion: '6B+' });
  });

  it('offers an onsight on a sport route', () => {
    renderModal({ route: { ...boulder, type: 'Sport' } });

    expect(screen.getByRole('button', { name: 'Onsight' })).toBeInTheDocument();
  });

  it('asks for tries only for a redpoint', () => {
    renderModal();

    expect(screen.getByLabelText('Tries')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Flash' }));
    expect(screen.queryByLabelText('Tries')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Flash' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('saves what the climber filled in, then closes', async () => {
    vi.mocked(createAscent).mockResolvedValueOnce(ascent);
    const { onClose } = renderModal();

    fireEvent.change(screen.getByLabelText('Tries'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Your grade'), { target: { value: '6C' } });
    fireEvent.click(screen.getByRole('button', { name: '2 stars' }));
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: ' Nice moves ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(createAscent).toHaveBeenCalledWith('r1', {
      date: TODAY,
      type: 'redpoint',
      tries: 3,
      gradeOpinion: '6C',
      rating: 2,
      comment: 'Nice moves',
    });
  });

  it('refuses a second ascent of the route on the same day', () => {
    renderModal({}, [{ ...ascent, date: TODAY }, { ...ascent, id: 'other-route', date: '2026-12-20', route: { ...ascent.route, id: 'r2' } }]);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByText('You already logged this route on this day.')).toBeInTheDocument();
    expect(screen.getByLabelText('Date')).toHaveAttribute('aria-invalid', 'true');
    expect(createAscent).not.toHaveBeenCalled();
  });

  it('shows what to fix and sends nothing', () => {
    const { onClose } = renderModal();

    fireEvent.change(screen.getByLabelText('Tries'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByText(/Tries must be a whole number from 2/)).toBeInTheDocument();
    expect(screen.getByText('The day cannot be in the future.')).toBeInTheDocument();
    expect(screen.getByLabelText('Tries')).toHaveAttribute('aria-invalid', 'true');
    expect(createAscent).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the API error and stays open', async () => {
    vi.mocked(createAscent).mockRejectedValueOnce(new Error('type: flash is not possible'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { onClose } = renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('type: flash is not possible');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('closes at once when nothing changed', () => {
    const { onClose } = renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Leave this ascent?' })).not.toBeInTheDocument();
  });

  it('asks before dropping a changed form', async () => {
    const { onClose } = renderModal();
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'x' } });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    chooseConfirm('Leave this ascent?', 'Leave');

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});

describe('AscentModal edit', () => {
  it('starts from the ascent and saves it in place', async () => {
    vi.mocked(updateAscent).mockResolvedValueOnce({ ...ascent, comment: 'Topped it' });
    const { onClose } = renderModal({ ascent });

    const modal = dialog('Edit ascent');
    expect(within(modal).getByLabelText('Date')).toHaveValue('2026-11-28');
    expect(within(modal).getByLabelText('Tries')).toHaveValue('4');
    expect(within(modal).getByLabelText('Your grade')).toHaveValue('6C');
    expect(within(modal).getByRole('button', { name: '2 stars' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(within(modal).getByLabelText('Comment'), { target: { value: 'Topped it' } });
    fireEvent.click(within(modal).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(updateAscent).toHaveBeenCalledWith(ascent.id, {
      date: '2026-11-28',
      type: 'redpoint',
      tries: 4,
      gradeOpinion: '6C',
      rating: 2,
      comment: 'Topped it',
    });
  });

  it('clears a grade, a rating, and a comment the climber removed', async () => {
    vi.mocked(updateAscent).mockResolvedValueOnce(ascent);
    renderModal({ ascent });

    fireEvent.change(screen.getByLabelText('Your grade'), { target: { value: '?' } });
    fireEvent.click(screen.getByRole('button', { name: '2 stars' }));
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(updateAscent).toHaveBeenCalledTimes(1));
    expect(vi.mocked(updateAscent).mock.calls[0]![1]).toEqual({
      date: '2026-11-28',
      type: 'redpoint',
      tries: 4,
    });
  });

  it('deletes the ascent after a confirm', async () => {
    vi.mocked(deleteAscent).mockResolvedValueOnce(undefined);
    const { onClose } = renderModal({ ascent });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(deleteAscent).not.toHaveBeenCalled();
    chooseConfirm('Delete ascent', 'Delete');

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(deleteAscent).toHaveBeenCalledWith(ascent.id);
  });

  it('refuses the day of another ascent of the route, but keeps its own day', async () => {
    vi.mocked(updateAscent).mockResolvedValueOnce(ascent);
    const other = { ...ascent, id: 'fedcba9876543210fedcba98', date: '2026-12-01' };
    const { onClose } = renderModal({ ascent }, [other, ascent]);

    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByText('You already logged this route on this day.')).toBeInTheDocument();
    expect(updateAscent).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Date'), { target: { value: ascent.date } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(vi.mocked(updateAscent).mock.calls[0]![1]).toMatchObject({ date: ascent.date });
  });

  it('offers to log another ascent of the route', () => {
    const onLogAnother = vi.fn();
    renderModal({ ascent, onLogAnother });

    expect(screen.getByText(/Logged on 2026-11-28/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log another ascent' }));

    expect(onLogAnother).toHaveBeenCalledTimes(1);
  });
});
