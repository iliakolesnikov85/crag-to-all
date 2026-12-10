import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportError } from './errorReporter';
import { createAppQueryClient } from './queryClient';

vi.mock('./errorReporter', () => ({ reportError: vi.fn() }));

describe('query client error reports', () => {
  afterEach(() => {
    vi.mocked(reportError).mockReset();
  });

  it('passes a failed query to the reporter with its key', async () => {
    const client = createAppQueryClient();
    const error = new Error('Crag members returned an unexpected response');

    await expect(client.fetchQuery({
      queryKey: ['crag-members', 'roshka'],
      queryFn: () => Promise.reject(error),
    })).rejects.toBe(error);

    expect(reportError).toHaveBeenCalledWith(error, 'query', { context: { queryKey: 'crag-members' } });
  });

  it('passes a failed mutation to the reporter', async () => {
    const client = createAppQueryClient();
    const error = new Error('Crag save returned an unexpected response');
    const mutation = client.getMutationCache().build(client, {
      mutationKey: ['save-crag'],
      mutationFn: () => Promise.reject(error),
    });

    await expect(mutation.execute(undefined)).rejects.toBe(error);

    expect(reportError).toHaveBeenCalledWith(error, 'mutation', { context: { mutationKey: 'save-crag' } });
  });
});
