import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/apiError';
import { saveDisplayName } from '../../auth/profileName';
import { signInTestUser } from '../../test/authAccount';
import { withQueryClient } from '../../test/helpers';
import ProfileDialog from './ProfileDialog';

vi.mock('../../auth/profileName', () => ({
  saveDisplayName: vi.fn(),
}));

vi.mock('../../auth/firebaseAuth', () => ({
  sendPasswordReset: vi.fn(),
}));

function saveName(name: string): void {
  // The label holds the Save button too, so the box is the dialog's only textbox.
  fireEvent.change(screen.getByRole('textbox'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
}

describe('ProfileDialog', () => {
  afterEach(() => {
    vi.mocked(saveDisplayName).mockReset();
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
});
